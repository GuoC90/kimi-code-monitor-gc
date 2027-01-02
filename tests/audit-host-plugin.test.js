// host-patch-plugin 审查回归测试：
// - accounts.mjs 并发 OAuth 刷新写回 CAS（旧 refresh_token 失败不覆盖新轮换 token）
// - runQuotaWatcher 长轮询锁心跳（防 ensureQuotaWatcher 误判锁过期双开 watcher / 17891 拒连窗口）
// - loader.js /plugin-state 冒名 plugin 校验、document.hidden 跳过、wallet.js 缺失不再无限 404
// - transcript.js protocol3 agent 帧 compacting 缺失不伪造 false
// - install.mjs hooks 复杂 TOML 幂等/卸载与旧格式 hook 清理
// - session-files.js 路径穿越白名单拒绝
// - accounts.mjs readOfficialPluginState 降级契约与 EADDRINUSE 不误报端口成功
// - scan.mjs 损坏 JSON 行容错与输出 0600
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { JSDOM } from 'jsdom';

import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const LOADER_JS = fs.readFileSync(path.join(ROOT, 'src/panel-app/patch/loader.js'), 'utf8');

const PAGE_HTML = '<!DOCTYPE html><html><head></head><body>'
  + '<aside class="side"><div class="col"><div class="side-footer"></div></div></aside>'
  + '</body></html>';

function makeTempDir(t, prefix = 'kcm-audit-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function jsonResponse(status, data) {
  return { ok: status >= 200 && status < 300, status, json: async () => data };
}

async function waitUntil(predicate, timeoutMs = 1000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil timeout');
    await tick(2);
  }
}

/* ---------- accounts.mjs：并发刷新 CAS ---------- */

function usagesBody({ fiveHourUsed = 40 } = {}) {
  return {
    usage: { limit: 100, used: 25, remaining: 75, resetTime: '2026-10-13T09:45:31Z' },
    limits: [{
      window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' },
      detail: { limit: 100, used: fiveHourUsed, resetTime: '2026-10-06T12:45:31Z' }
    }],
    booster_wallet: { status: 'STATUS_ACTIVE', balance: { amountLeft: 500_000_000 } }
  };
}

test('accounts 并发刷新：旧 refresh_token 失败结果不得覆盖已轮换新 token 或重标 needsReauth', async (t) => {
  const accounts = await import('../src/panel-app/patch/accounts.mjs');
  const home = makeTempDir(t, 'kcm-race-');
  const statePath = path.join(home, 'kcm', 'accounts.json');
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify({
    version: 1,
    deviceId: 'dev-test',
    accounts: [{
      id: 'acc-1', label: '副', access_token: 'at-old', refresh_token: 'rt-old',
      expires_at: Math.floor(Date.now() / 1000) - 10, needsReauth: false
    }]
  }));

  let releaseFirst = null;
  let releaseSecond = null;
  let tokenRequests = 0;
  accounts.setFetchImpl(async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/api/oauth/token')) {
      tokenRequests += 1;
      const n = tokenRequests;
      if (n === 1) {
        return new Promise((resolve) => {
          releaseFirst = () => resolve(jsonResponse(200, {
            access_token: 'at-new', refresh_token: 'rt-new', expires_in: 3600
          }));
        });
      }
      return new Promise((resolve) => {
        releaseSecond = () => resolve(jsonResponse(400, { error: 'invalid_grant' }));
      });
    }
    if (u.includes('/coding/v1/usages')) {
      if (options.headers?.Authorization === 'Bearer at-new') return jsonResponse(200, usagesBody({ fiveHourUsed: 40 }));
      return jsonResponse(401, {});
    }
    throw new Error('unexpected fetch: ' + u);
  });
  t.after(() => accounts.setFetchImpl((...args) => fetch(...args)));

  const firstPoll = accounts.pollAccounts({ home, out: '' });
  const secondPoll = accounts.pollAccounts({ home, out: '' });
  await waitUntil(() => Boolean(releaseFirst && releaseSecond));
  assert.equal(tokenRequests, 2, '两个并发 poll 都应先尝试用旧 refresh_token 刷新');

  releaseFirst();
  const firstResult = await firstPoll;
  assert.equal(firstResult.oauthEntries[0].needsReauth, false);
  const mid = JSON.parse(fs.readFileSync(statePath, 'utf8')).accounts[0];
  assert.equal(mid.refresh_token, 'rt-new', '先完成的新 token 应已落盘');

  // 旧请求的失败结果迟到：不得把新 token 清空或把账号标成需重新授权
  releaseSecond();
  const secondResult = await secondPoll;
  const final = JSON.parse(fs.readFileSync(statePath, 'utf8')).accounts[0];
  assert.equal(final.refresh_token, 'rt-new', '已轮换的 refresh_token 必须保留');
  assert.equal(final.access_token, 'at-new', '已刷新的 access_token 必须保留');
  assert.notEqual(final.needsReauth, true, '旧 token 的失败不得重标 needsReauth');
  assert.equal(secondResult.oauthEntries[0].needsReauth, false, '冲突后应基于最新 token 重取该账号，而非输出失效行');
  assert.equal(secondResult.oauthEntries[0].pct5h, 40);
});

/* ---------- accounts.mjs：watcher 锁心跳与 /plugin-state ---------- */

test('runQuotaWatcher 长轮询期间刷新锁心跳，ensureQuotaWatcher 不得误判陈旧并双开', async (t) => {
  const { runQuotaWatcher, ensureQuotaWatcher } = await import('../src/panel-app/patch/accounts.mjs');
  const home = makeTempDir(t, 'kcm-watch-');
  fs.mkdirSync(path.join(home, 'server', 'instances'), { recursive: true });
  fs.writeFileSync(path.join(home, 'server', 'instances', 'i.json'), JSON.stringify({
    pid: 777, port: 60001, heartbeat_at: 1
  }));
  const lockPath = path.join(home, 'kcm', 'quota-watch.lock');
  let fakeNow = 1_000_000;
  let ensureResult = null;
  let lockDuringPoll = null;
  const spawned = [];

  await runQuotaWatcher({
    home,
    out: '',
    now: () => fakeNow,
    isPidAlive: () => true,
    pluginStatePort: false,
    heartbeatMs: 5,
    pollImpl: async () => {
      if (ensureResult !== null) return;
      // 模拟一轮 OAuth 刷新/额度请求卡住 70s（超过 60s 锁新鲜度阈值）
      fakeNow += 70_000;
      await tick(30);
      ensureResult = ensureQuotaWatcher({
        home,
        now: fakeNow,
        isPidAlive: () => true,
        spawnImpl: (...args) => { spawned.push(args); return { unref() {} }; }
      });
      lockDuringPoll = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      fs.writeFileSync(path.join(home, 'kcm', 'redeploy-disabled'), '');
    },
    sleepImpl: async (ms) => { fakeNow += ms; }
  });

  assert.equal(ensureResult, false, '长轮询期间锁心跳应保持新鲜，ensureQuotaWatcher 不得拉起第二个 watcher');
  assert.equal(spawned.length, 0, '不得 spawn 重复 watcher');
  assert.equal(lockDuringPoll.pid, process.pid, '锁仍属于存活的原 watcher');
  assert.ok(lockDuringPoll.updatedAt >= 1_070_000, `锁 updatedAt 应在轮询期间刷新，实际 ${lockDuringPoll.updatedAt}`);
});

test('runQuotaWatcher：/plugin-state 端口被占（EADDRINUSE）时 onPluginStatePort 不得被误报为已监听', async (t) => {
  const { runQuotaWatcher } = await import('../src/panel-app/patch/accounts.mjs');
  const blocker = http.createServer(() => {});
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => blocker.close(resolve)));
  const occupiedPort = blocker.address().port;

  const home = makeTempDir(t, 'kcm-eaddr-');
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  const lockFile = path.join(home, 'kcm', 'quota-watch.lock');
  fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, token: 'tok', updatedAt: Date.now() }));
  let callbacks = 0;
  let polls = 0;
  const done = runQuotaWatcher({
    home,
    out: '',
    intervalMs: 20,
    watchToken: 'tok',
    pollImpl: async () => { polls += 1; },
    pluginStatePort: occupiedPort,
    installedJsonPath: path.join(home, 'installed.json'),
    onPluginStatePort: () => { callbacks += 1; }
  });
  await tick(120);
  assert.equal(callbacks, 0, '监听失败不得回调端口成功');
  assert.ok(polls >= 1, '端口占用不影响轮询主循环');
  fs.rmSync(lockFile, { force: true });
  await done;
});

test('readOfficialPluginState：仅显式 enabled:false 关闭；未注册/损坏文件 fail-open 为启用', async (t) => {
  const { readOfficialPluginState } = await import('../src/panel-app/patch/accounts.mjs');
  const dir = makeTempDir(t, 'kcm-state-');
  const file = path.join(dir, 'installed.json');
  fs.writeFileSync(file, JSON.stringify({ plugins: [{ id: 'kcm-usage', enabled: false }] }));
  assert.deepEqual(readOfficialPluginState(file), { registered: true, enabled: false });
  fs.writeFileSync(file, JSON.stringify({ plugins: [{ id: 'kcm-usage', enabled: 'false' }] }));
  assert.deepEqual(readOfficialPluginState(file), { registered: true, enabled: true }, '非布尔 enabled 不误关面板');
  fs.writeFileSync(file, JSON.stringify({ plugins: [{ id: 'other', enabled: false }] }));
  assert.deepEqual(readOfficialPluginState(file), { registered: false, enabled: true });
  fs.writeFileSync(file, '{broken json');
  assert.deepEqual(readOfficialPluginState(file), { registered: false, enabled: true }, '损坏文件降级为未注册恒启用');
  assert.deepEqual(readOfficialPluginState(path.join(dir, 'missing.json')), { registered: false, enabled: true });
});

/* ---------- loader.js：plugin-state 校验 / hidden 跳过 / wallet 404 ---------- */

function loaderWindow(t, { fetchImpl, seedLocalStorage, pretendToBeVisual = true } = {}) {
  const dom = new JSDOM(PAGE_HTML, {
    url: 'http://localhost:3000/',
    runScripts: 'dangerously',
    pretendToBeVisual
  });
  const { window } = dom;
  t.after(() => { try { window.close(); } catch { /* ignore */ } });
  if (seedLocalStorage) {
    for (const [k, v] of Object.entries(seedLocalStorage)) window.localStorage.setItem(k, v);
  }
  if (fetchImpl) window.fetch = (...args) => fetchImpl(...args);
  const script = window.document.createElement('script');
  script.textContent = LOADER_JS;
  window.document.body.appendChild(script);
  return window;
}

const riveScript = (w) => [...w.document.head.querySelectorAll('script')].find((s) => s.src.includes('/kcm/rive/rive.js'));

test('loader 门控：17891 被冒名进程占用返回其它 plugin id 时不得当成本插件状态', async (t) => {
  const w1 = loaderWindow(t, {
    fetchImpl: () => Promise.resolve(jsonResponse(200, {
      plugin: 'other-plugin', registered: true, enabled: false
    }))
  });
  await tick(30);
  assert.ok(riveScript(w1), '冒名进程返回 enabled:false 不得禁用面板');
  assert.equal(w1.__kcmOfficialDisabled === true, false);
  assert.equal(w1.localStorage.getItem('kcm.officialPluginEnabled'), null, '冒名响应不得写入缓存');

  const w2 = loaderWindow(t, {
    seedLocalStorage: { 'kcm.officialPluginEnabled': 'false' },
    fetchImpl: () => Promise.resolve(jsonResponse(200, {
      plugin: 'other-plugin', registered: true, enabled: true
    }))
  });
  await tick(30);
  assert.equal(riveScript(w2), undefined, '冒名响应 enabled:true 不得绕过已缓存禁用态');
  assert.equal(w2.__kcmOfficialDisabled, true);
  assert.equal(w2.localStorage.getItem('kcm.officialPluginEnabled'), 'false');
});

test('loader plugin-state 轮询：首次必查，document.hidden 时跳过定时轮询，恢复可见继续查', async (t) => {
  const dom = new JSDOM(PAGE_HTML, {
    url: 'http://localhost:3000/',
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  const { window } = dom;
  t.after(() => { try { window.close(); } catch { /* ignore */ } });
  let hidden = false;
  Object.defineProperty(window.document, 'hidden', { configurable: true, get: () => hidden });
  let fetchCalls = 0;
  window.fetch = () => {
    fetchCalls += 1;
    return Promise.resolve(jsonResponse(200, { plugin: 'kcm-usage', registered: false, enabled: true }));
  };
  let gateInterval = null;
  window.setInterval = (fn, ms = 0) => {
    if (ms === 4000) gateInterval = fn;
    return 1;
  };
  window.eval(LOADER_JS);
  await tick(20);
  assert.equal(fetchCalls, 1, '首次进入即使隐藏也必须查询一次');
  assert.equal(typeof gateInterval, 'function');

  hidden = true;
  gateInterval();
  await tick(20);
  assert.equal(fetchCalls, 1, 'document.hidden 时定时轮询应跳过');

  hidden = false;
  gateInterval();
  await tick(20);
  assert.equal(fetchCalls, 2, '恢复可见后继续轮询');

  hidden = true;
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  await tick(20);
  assert.equal(fetchCalls, 2, '隐藏态 visibilitychange 不请求');
  hidden = false;
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  await tick(20);
  assert.equal(fetchCalls, 3, '变为可见时 visibilitychange 触发查询');
});

test('loader wallet.js 缺失：首次加载失败后停止自动重试，手动 __kcmRefreshWallet 可恢复并续轮询', async (t) => {
  const dom = new JSDOM(PAGE_HTML, {
    url: 'http://localhost:3000/',
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  const { window } = dom;
  t.after(() => { try { window.close(); } catch { /* ignore */ } });
  let fakeNow = 1_000_000;
  window.Date.now = () => fakeNow;
  const timers = new Map();
  let seq = 1;
  window.setTimeout = (fn, ms = 0) => { const id = seq++; timers.set(id, { fn, at: fakeNow + Number(ms) }); return id; };
  window.clearTimeout = (id) => { timers.delete(id); };
  window.setInterval = () => 0;
  const advance = async (ms) => {
    fakeNow += ms;
    for (let guard = 0; guard < 500; guard += 1) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= fakeNow).sort((a, b) => a[1].at - b[1].at);
      if (!due.length) break;
      for (const [id, t] of due) { if (timers.has(id)) { timers.delete(id); t.fn(); } }
      await Promise.resolve();
    }
    await Promise.resolve();
  };
  let walletRequests = 0;
  const pushed = [];
  window.__kcm = { push: (msg) => pushed.push(msg) };
  window.fetch = () => Promise.resolve(jsonResponse(200, {
    plugin: 'kcm-usage', registered: false, enabled: true
  }));
  const append = window.document.head.appendChild.bind(window.document.head);
  window.document.head.appendChild = (node) => {
    if (node.tagName !== 'SCRIPT') return append(node);
    const src = node.src || '';
    if (src.includes('/kcm/wallet.js')) {
      walletRequests += 1;
      if (window.__kcmWallet) node.onload?.();
      else node.onerror?.();
      return node;
    }
    if (src.includes('/kcm/rive/rive.js')) { node.onload?.(); return node; }
    if (src.includes('/kcm/panel-app.js')) return node;
    if (src.includes('/kcm/')) { node.onerror?.(); return node; }
    return append(node);
  };

  window.eval(LOADER_JS);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(walletRequests, 1, '初始加载尝试一次 wallet.js');
  await advance(10 * 60_000);
  assert.equal(walletRequests, 1, '文件缺失不得每 5 分钟无限 404 重试');

  window.__kcmWallet = { wallet: { status: 'STATUS_ACTIVE', balance: { amountLeft: 123 } }, fetchedAt: '2026-12-29T00:00:00.000Z' };
  window.__kcmRefreshWallet();
  await Promise.resolve();
  assert.equal(walletRequests, 2, '手动刷新应重读 wallet.js');
  const quotaMsg = pushed.filter((m) => m.type === 'quota').pop();
  assert.ok(quotaMsg && quotaMsg.quota.wallet.balance.amountLeft === 123, '手动刷新成功应推送钱包数据');
  assert.equal(quotaMsg.walletFetchedAt, '2026-12-29T00:00:00.000Z');

  await advance(60_000);
  assert.equal(walletRequests, 3, '成功后恢复基础节奏轮询');
});

/* ---------- transcript.js：compacting 缺失边界 ---------- */

test('transcript 协议3 agent 帧：缺失 compacting 不得伪造 false；camelCase pendingCompaction 归一', async () => {
  const { createProtocol3Transcript } = await import('../src/transcript.js');
  const transcript = createProtocol3Transcript();
  const [noField] = transcript.events({
    type: 'agent', session_id: 's1', agent_id: 'main', status: 'running', model: 'k3'
  });
  assert.equal(noField.type, 'agent.status.updated');
  assert.equal(Object.hasOwn(noField.payload, 'compacting'), false, '缺失 compacting 不应被归一成 false 误清 queued 状态');

  const [explicit] = transcript.events({
    type: 'agent', session_id: 's1', agent_id: 'main', status: 'running', model: 'k3',
    compacting: false, pendingCompaction: { prompt_id: 'p1' }
  });
  assert.equal(explicit.payload.compacting, false);
  assert.deepEqual(explicit.payload.pending_compaction, { prompt_id: 'p1' });
});

/* ---------- install.mjs：hooks 复杂 TOML 与旧格式清理 ---------- */

function assertTomlLite(text, label) {
  const lines = text.split('\n');
  let ml = '';
  for (const raw of lines) {
    const line = raw;
    if (ml) {
      if (line.includes(ml)) ml = '';
      continue;
    }
    const trim = line.trim();
    if (!trim || trim.startsWith('#')) continue;
    if (/^\[\[?[^\]]+\]\]?$/.test(trim)) continue;
    const m = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(trim);
    assert.ok(m, `${label}: 非法 TOML 行 ${JSON.stringify(raw)}`);
    const val = m[2].trim();
    if (val.startsWith('"""') || val.startsWith("'''")) {
      const delim = val.slice(0, 3);
      if (!val.slice(3).includes(delim)) ml = delim;
      continue;
    }
    if (val.startsWith('"')) {
      JSON.parse(val);
      continue;
    }
    if (val.startsWith("'")) {
      assert.ok(val.endsWith("'"), `${label}: 单引号字符串未闭合 ${JSON.stringify(val)}`);
      continue;
    }
    assert.match(val, /^(?:true|false|\d+(?:\.\d+)?)\s*(?:#.*)?$/, `${label}: 非法值 ${JSON.stringify(val)}`);
  }
  assert.equal(ml, '', `${label}: 多行字符串未闭合`);
}

test('hooks：复杂 config.toml（deja hooks + [experimental]/[status_line] + 多行字符串伪 hook）幂等注入并逐字节还原', async (t) => {
  const { installHooks, removeHooks } = await import('../src/panel-app/patch/install.mjs');
  const home = makeTempDir(t, 'kcm-hooks-');
  const configPath = path.join(home, 'config.toml');
  const seed = [
    '# 用户注释',
    '[model]',
    'default = "k3"',
    '',
    '[experimental]',
    'feature = true',
    '',
    '[status_line]',
    'enabled = true',
    '',
    'instructions = """',
    'line1',
    '[[hooks]]',
    'command = "bash \\"' + path.join(home, 'kcm', 'accounts.sh').replace(/\\/g, '\\\\') + '\\" poll"',
    '# >>> kimi-code-monitor',
    '"""',
    '',
    '[[hooks]]',
    'event = "SessionHeartbeat"',
    'command = "python3 /Users/test/.config/deja/bin/deja-hook hook-tool-after"',
    'timeout = 5',
    '',
    '[[hooks]]',
    'event = "PreToolUse"',
    'matcher = "^Bash$"',
    'command = "node /Users/test/.config/deja/bin/deja-hook hook-tool-after"',
    '',
    '[tail]',
    'x = 1',
    ''
  ].join('\n');
  fs.writeFileSync(configPath, seed);
  assertTomlLite(seed, 'seed');

  assert.equal(installHooks(configPath, home, 'darwin'), true);
  assert.equal(installHooks(configPath, home, 'darwin'), false, '重复注入幂等');
  const installed = fs.readFileSync(configPath, 'utf8');
  assertTomlLite(installed, 'installed');
  assert.equal((installed.match(/\[\[hooks\]\]/g) || []).length, 9, '用户 2 个 hook + 多行字符串伪 hook + KCM 6 个');
  assert.equal((installed.match(/accounts\.sh/g) || []).length, 3, '多行字符串伪 hook 保留 + KCM 一对');
  assert.equal((installed.match(/refresh-stats\.sh/g) || []).length, 2);
  assert.equal((installed.match(/redeploy\.sh/g) || []).length, 2);
  assert.equal((installed.match(/# >>> kimi-code-monitor/g) || []).length, 2, '伪标记保留在字符串内，真实块 1 个');
  assert.ok(installed.includes(seed.split('\n').slice(0, 12).join('\n')), '用户前段配置原样保留');
  assert.equal((installed.match(/deja-hook/g) || []).length, 2, '外部 deja hook 保留');

  assert.equal(removeHooks(configPath), true);
  assert.equal(fs.readFileSync(configPath, 'utf8'), seed, 'install→remove 逐字节还原');
  assert.equal(removeHooks(configPath), false, '二次卸载幂等');
});

test('hooks：旧格式块外 KCM hook（accounts.mjs poll / accounts.sh / refresh-stats.sh / redeploy.sh）卸载完整清除', async (t) => {
  const { installHooks, removeHooks } = await import('../src/panel-app/patch/install.mjs');
  const home = makeTempDir(t, 'kcm-hooks-legacy-');
  const configPath = path.join(home, 'config.toml');
  const kcmBlock = (ev, cmd, timeout = 20) => `[[hooks]]\nevent = ${JSON.stringify(ev)}\ncommand = ${JSON.stringify(cmd)}\ntimeout = ${timeout}\n`;
  const seed = '# 用户配置\n[model]\ndefault = "k3"\n\n'
    + kcmBlock('SessionStart', 'node "' + path.join(home, 'kcm', 'accounts.mjs') + '" poll')
    + kcmBlock('SessionHeartbeat', 'bash "' + path.join(home, 'kcm', 'accounts.sh') + '" poll')
    + kcmBlock('SessionStart', 'bash "' + path.join(home, 'kcm', 'refresh-stats.sh') + '"', 180)
    + kcmBlock('SessionHeartbeat', 'bash "' + path.join(home, 'kcm', 'redeploy.sh') + '"', 180)
    + '[[hooks]]\nevent = "SessionHeartbeat"\ncommand = "python3 /x/deja-hook"\ntimeout = 5\n\n'
    + '[experimental]\nfeature = true\n';
  fs.writeFileSync(configPath, seed);

  assert.equal(installHooks(configPath, home, 'darwin'), true);
  const installed = fs.readFileSync(configPath, 'utf8');
  assertTomlLite(installed, 'installed-legacy');
  assert.equal((installed.match(/accounts\.mjs/g) || []).length, 0, '旧 accounts.mjs hook 应被清理');
  assert.equal((installed.match(/accounts\.sh/g) || []).length, 2);
  assert.equal((installed.match(/refresh-stats\.sh/g) || []).length, 2);
  assert.equal((installed.match(/redeploy\.sh/g) || []).length, 2);
  assert.equal((installed.match(/deja-hook/g) || []).length, 1);

  assert.equal(removeHooks(configPath), true);
  const removed = fs.readFileSync(configPath, 'utf8');
  assertTomlLite(removed, 'removed-legacy');
  assert.equal((removed.match(/accounts\.(mjs|sh)|refresh-stats\.sh|redeploy\.sh/g) || []).length, 0, '卸载后不残留任何 KCM hook');
  assert.match(removed, /deja-hook/);
  assert.match(removed, /\[experimental\]/);
});

/* ---------- session-files.js：路径穿越拒绝 ---------- */

test('session-files：目录名/相对路径白名单拒绝斜杠与 .. 段', async () => {
  const { isSessionDirName, parseWirePath } = await import('../src/session-files.js');
  assert.equal(isSessionDirName('session_abc'), true);
  assert.equal(isSessionDirName('session_a/b'), false, '含斜杠不得视为会话目录');
  assert.equal(isSessionDirName('session_a\\b'), false, '含反斜杠不得视为会话目录');
  assert.equal(isSessionDirName('not_a_session'), false);
  assert.deepEqual(parseWirePath('wd/session_x/agents/main/wire.jsonl'), {
    sessionId: 'session_x', agentName: 'main'
  });
  assert.equal(parseWirePath('wd/session_x/agents/../wire.jsonl'), null, '.. 代理段拒绝');
  assert.equal(parseWirePath('../session_x/agents/main/wire.jsonl'), null, '.. 工作区段拒绝');
  assert.equal(parseWirePath('wd/session_x/agents/./wire.jsonl'), null, '. 代理段拒绝');
});

/* ---------- scan.mjs：损坏行容错与 0600 ---------- */

test('scan：同文件损坏 JSON 行不拖垮其余有效记录，输出原子写 0600', async (t) => {
  const { scanSessions } = await import('../src/panel-app/patch/scan.mjs');
  const home = makeTempDir(t, 'kcm-scan-audit-');
  const wireDir = path.join(home, 'sessions', 'wd_test', 'session_ok', 'agents', 'main');
  fs.mkdirSync(wireDir, { recursive: true });
  const now = Date.now();
  const validLine = (output) => JSON.stringify({
    type: 'usage.record', usage: { inputOther: 10, inputCacheRead: 0, inputCacheCreation: 0, output }, time: now
  });
  fs.writeFileSync(path.join(wireDir, 'wire.jsonl'), [
    validLine(5),
    '{"type":"usage.record","usage":{broken json',
    validLine(7)
  ].join('\n') + '\n');

  const result = scanSessions(path.join(home, 'sessions'));
  assert.deepEqual(result.failures, [], '损坏行属数据噪音，不标整文件失败');
  assert.equal(result.recordCount, 2, '有效 usage.record 全部计入');
  assert.equal(Object.values(result.daily).reduce((sum, d) => sum + d.output, 0), 12);

  const out = path.join(home, 'out', 'usage-daily.js');
  const { execFileSync } = await import('node:child_process');
  const scriptPath = path.join(ROOT, 'src/panel-app/patch/scan.mjs');
  execFileSync(process.execPath, [scriptPath, '--sessions', path.join(home, 'sessions'), '--out', out], { stdio: 'pipe' });
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(out).mode & 0o777, 0o600, 'usage-daily.js 落盘权限应为 0600');
  }
});
