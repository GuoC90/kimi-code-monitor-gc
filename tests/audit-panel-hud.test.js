// Audit regressions for panel-data-hud owned modules (CLI HUD, quota worker, panel data helpers).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { render, cellWidth, terminalWidth, readActivity, readQuota } from '../src/cli-hud/hud.mjs';
import { refreshQuota } from '../src/cli-hud/quota-worker.mjs';
import * as KimiCliUsage from '../src/cli-usage.js';
import * as KimiMetrics from '../src/metrics.js';
import { mergeDaily, resetAccumulatedCache } from '../src/panel-app/accumulate.js';
import { createChannelQuota } from '../src/panel-app/quota-channels.js';
import { fetchWithTimeout } from '../src/panel-app/http.js';
import { PROVIDERS } from '../src/providers.js';
import { configure, restore } from '../scripts/install-cli-hud.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HUD_URL = pathToFileURL(path.join(ROOT, 'src/cli-hud/hud.mjs')).href;
const WORKER_URL = pathToFileURL(path.join(ROOT, 'src/cli-hud/quota-worker.mjs')).href;
const MAX_TAIL_BYTES = 512 * 1024;

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeHudEntry(dir) {
  const file = path.join(dir, 'hud-entry.mjs');
  fs.writeFileSync(file, `import { main } from ${JSON.stringify(HUD_URL)};\ntry { main(); } catch { process.exitCode = 1; }\n`);
  return file;
}

function runNode(file, args, { env = {}, input = '', destroyStdout = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env }
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(new Error('child process timed out'));
    }, 8000);
    if (destroyStdout) {
      child.stdout.removeAllListeners('data');
      child.stdout.destroy();
      child.stdin.on('error', () => {});
    }
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

async function waitForFile(file, timeoutMs = 2000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (fs.existsSync(file)) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

const SAMPLE_PAYLOAD = {
  model: 'DeepSeek V4.1 Flash',
  cwd: '/tmp/中文项目',
  gitBranch: 'feature/long-branch',
  permissionMode: 'manual',
  contextTokens: 52300,
  maxContextTokens: 262144
};

test('HUD：stdout EPIPE 安静退出，畸形输入仍保持非零退出码语义', async () => {
  const dir = tempDir('kcm-audit-epipe-');
  try {
    const entry = writeHudEntry(dir);
    const env = { KIMI_CODE_HOME: dir, KIMI_CODE_STATUS_LINE: '', NO_COLOR: '1' };
    const epipe = await runNode(entry, ['--no-wire', '--plain'], {
      env,
      input: JSON.stringify({ model: 'Kimi', permissionMode: 'manual' }),
      destroyStdout: true
    });
    assert.equal(epipe.code, 0, epipe.stderr);
    assert.equal(epipe.stderr, '', 'EPIPE 不得刷未捕获异常栈到 stderr');

    const malformed = await runNode(entry, ['--no-wire', '--plain'], { env, input: 'bad json' });
    assert.equal(malformed.code, 1, '普通异常仍须非零退出');
    assert.equal(malformed.stdout, '');
    assert.equal(malformed.stderr, '');

    const workerEntry = path.join(dir, 'worker-entry.mjs');
    fs.writeFileSync(workerEntry, `import { quotaMain } from ${JSON.stringify(WORKER_URL)};\nvoid quotaMain();\n`);
    const worker = await runNode(workerEntry, ['--home', dir], {
      env: { KIMI_CODE_HOME: dir },
      destroyStdout: true
    });
    assert.equal(worker.code, 0, worker.stderr);
    assert.equal(worker.stderr, '', 'quota-worker 输出遇到 EPIPE 也应安静退出');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HUD readQuota：时钟回拨的未来时间戳不得被当作永久新鲜', (t) => {
  const now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const home = tempDir('kcm-audit-clock-');
  const dir = path.join(home, 'hud', 'kimi-code-monitor');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'quota.json');
  const savedStatus = process.env.KIMI_CODE_STATUS_LINE;
  process.env.KIMI_CODE_STATUS_LINE = '';
  try {
    fs.writeFileSync(file, JSON.stringify({
      quota: { fiveHour: { percent: 25 } }, fetchedAt: now + 600_000, updatedAt: now, status: 'ok'
    }));
    assert.equal(readQuota(home), null, '未来 fetchedAt 应判定过期');

    fs.writeFileSync(file, JSON.stringify({ quota: null, updatedAt: now + 600_000, status: 'no_quota' }));
    assert.equal(readQuota(home), null, '未来 updatedAt 的 no_quota 不应无限期缓存');

    fs.writeFileSync(file, JSON.stringify({ quota: null, updatedAt: now + 600_000, status: 'auth_required' }));
    assert.equal(readQuota(home), null, '未来 updatedAt 的 auth_required 不应无限期缓存');

    fs.writeFileSync(file, JSON.stringify({
      quota: { fiveHour: { percent: 25 } }, fetchedAt: now - 10_000, updatedAt: now - 10_000, status: 'ok'
    }));
    assert.deepEqual(readQuota(home), { fiveHour: { percent: 25 }, stale: false }, '正常新鲜缓存保持可用');
  } finally {
    if (savedStatus === undefined) delete process.env.KIMI_CODE_STATUS_LINE;
    else process.env.KIMI_CODE_STATUS_LINE = savedStatus;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('quota-worker refreshQuota：离线保留不认未来 fetchedAt，正常旧值仍保留', async () => {
  const home = tempDir('kcm-audit-keep-');
  const dir = path.join(home, 'hud', 'kimi-code-monitor');
  fs.mkdirSync(path.join(home, 'credentials'), { recursive: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(home, 'credentials', 'kimi-code.json'), JSON.stringify({ access_token: 'fixture' }));
  const savedFetch = globalThis.fetch;
  const savedBase = process.env.KIMI_CODE_BASE_URL;
  delete process.env.KIMI_CODE_BASE_URL;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    const now = Date.now();
    const file = path.join(dir, 'quota.json');
    fs.writeFileSync(file, JSON.stringify({
      quota: { fiveHour: { percent: 25 } }, fetchedAt: now + 3_600_000, updatedAt: now, status: 'ok'
    }));
    const expired = await refreshQuota(home);
    assert.equal(expired.status, 'offline');
    assert.equal(expired.quota, null, '未来 fetchedAt 不应被离线保留');
    assert.equal(expired.fetchedAt, null);

    fs.writeFileSync(file, JSON.stringify({
      quota: { fiveHour: { percent: 25 } }, fetchedAt: now - 60_000, updatedAt: now, status: 'ok'
    }));
    const kept = await refreshQuota(home);
    assert.equal(kept.status, 'offline');
    assert.deepEqual(kept.quota, { fiveHour: { percent: 25 } });
    assert.equal(kept.fetchedAt, now - 60_000);
  } finally {
    globalThis.fetch = savedFetch;
    if (savedBase === undefined) delete process.env.KIMI_CODE_BASE_URL;
    else process.env.KIMI_CODE_BASE_URL = savedBase;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('quota-worker refreshQuota：仅释放自己 token 的 quota-refresh.lock，不误删他人锁', async () => {
  const home = tempDir('kcm-audit-lock-');
  const dir = path.join(home, 'hud', 'kimi-code-monitor');
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'quota-refresh.lock');
  try {
    fs.writeFileSync(lock, JSON.stringify({ token: 'worker-b-token', createdAt: Date.now() }));
    await refreshQuota(home);
    assert.equal(fs.existsSync(lock), true, '无 token 的手动刷新不得删锁');

    await refreshQuota(home, { lockToken: 'worker-a-token' });
    assert.equal(fs.existsSync(lock), true, 'token 不匹配不得删锁');
    assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).token, 'worker-b-token');

    await refreshQuota(home, { lockToken: 'worker-b-token' });
    assert.equal(fs.existsSync(lock), false, '归属匹配时正常释放锁');

    fs.writeFileSync(lock, String(Date.now()));
    await refreshQuota(home, { lockToken: 'worker-b-token' });
    assert.equal(fs.existsSync(lock), true, '旧格式时间戳锁无归属信息，不越权删除');

    fs.writeFileSync(lock, 'worker-c-token');
    await refreshQuota(home, 'worker-c-token');
    assert.equal(fs.existsSync(lock), false, '纯 token 锁同样按归属释放');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('HUD readQuota：锁携带 token 并传给后台 worker', async () => {
  const dir = tempDir('kcm-audit-hud-lock-');
  const home = path.join(dir, 'home');
  const cache = path.join(home, 'hud', 'kimi-code-monitor');
  fs.mkdirSync(cache, { recursive: true });
  const now = Date.now();
  fs.writeFileSync(path.join(cache, 'quota.json'), JSON.stringify({
    quota: { fiveHour: { percent: 1 } }, fetchedAt: now - 60_000, updatedAt: 0, status: 'ok'
  }));
  const marker = path.join(dir, 'worker-argv.json');
  const workerScript = path.join(dir, 'worker.mjs');
  fs.writeFileSync(workerScript, `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify(process.argv.slice(2)));\n`);
  fs.writeFileSync(path.join(dir, 'quota-worker.json'), JSON.stringify({ node: process.execPath, script: workerScript }));
  try {
    const entry = writeHudEntry(dir);
    const result = await runNode(entry, ['--no-wire', '--plain'], {
      env: { KIMI_CODE_HOME: home, KIMI_CODE_STATUS_LINE: '1', NO_COLOR: '1' },
      input: JSON.stringify({ model: 'Kimi', permissionMode: 'manual' })
    });
    assert.equal(result.code, 0, result.stderr);
    assert.ok(await waitForFile(marker), 'quota worker should start');
    const argv = JSON.parse(fs.readFileSync(marker, 'utf8'));
    const lock = JSON.parse(fs.readFileSync(path.join(cache, 'quota-refresh.lock'), 'utf8'));
    assert.equal(typeof lock.token, 'string');
    assert.ok(lock.token.length > 0);
    const tokenIndex = argv.indexOf('--lock-token');
    assert.ok(tokenIndex >= 0, 'worker 应收到 --lock-token');
    assert.equal(argv[tokenIndex + 1], lock.token);
    assert.equal(argv[argv.indexOf('--home') + 1], home);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HUD 宽度：NaN/负值/COLUMNS 边界不越界且保留两个额度', async () => {
  const activity = {
    status: 'thinking',
    usage: { input: 1234, output: 567, cacheRead: 800 },
    quota: { fiveHour: { percent: 25 }, week: { percent: 75 } }
  };
  for (const [width, max] of [[NaN, 120], ['NaN', 120], [-5, 20], [0, 20], [Infinity, 300]]) {
    const line = render(SAMPLE_PAYLOAD, activity, width, false);
    assert.ok(Number.isFinite(cellWidth(line)), `${width}: finite width`);
    assert.ok(cellWidth(line) <= max, `${width}: visible ${cellWidth(line)} > ${max}: ${line}`);
    assert.match(line, /25%.*75%/, `${width}: 两个额度必须保留`);
    assert.doesNotMatch(line, /NaN/);
  }
  const colored = render(SAMPLE_PAYLOAD, activity, 40, true);
  assert.ok(cellWidth(colored) <= 40, 'ANSI 颜色不得计入可见宽度');
  assert.match(colored, /\x1b\[/);
  for (const maximum of [0, -5, NaN, 500]) {
    const width = terminalWidth(maximum);
    assert.ok(Number.isFinite(width), `terminalWidth(${maximum}) finite`);
    assert.ok(width >= 20 && width <= 300, `terminalWidth(${maximum})=${width}`);
  }

  const dir = tempDir('kcm-audit-width-');
  try {
    const entry = writeHudEntry(dir);
    for (const [columns, max] of [['0', 20], ['-5', 20], ['NaN', 120]]) {
      const result = await runNode(entry, ['--no-wire', '--plain'], {
        env: { KIMI_CODE_HOME: dir, COLUMNS: columns, NO_COLOR: '1', KIMI_CODE_STATUS_LINE: '' },
        input: JSON.stringify(SAMPLE_PAYLOAD)
      });
      assert.equal(result.code, 0, `COLUMNS=${columns}: ${result.stderr}`);
      const lines = result.stdout.trim().split('\n');
      assert.equal(lines.length, 1);
      assert.ok(cellWidth(lines[0]) <= max, `COLUMNS=${columns}: ${lines[0]}`);
      assert.doesNotMatch(lines[0], /NaN/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HUD readActivity：512KiB 尾窗恰好从行首开始时保留首条完整记录', () => {
  const home = tempDir('kcm-audit-tail-');
  try {
    const file = path.join(home, 'sessions', 'wd_demo', 'session_demo', 'agents', 'main', 'wire.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const prefix = Buffer.from('x'.repeat(999) + '\n', 'utf8');
    const target = Buffer.from(JSON.stringify({ type: 'turn.ended', reason: 'completed', durationMs: 4242 }) + '\n', 'utf8');
    const padBytes = MAX_TAIL_BYTES - target.length;
    let pad = '';
    const filler = JSON.stringify({ type: 'noop' }) + '\n';
    while (Buffer.byteLength(pad) + Buffer.byteLength(filler) <= padBytes) pad += filler;
    const remaining = padBytes - Buffer.byteLength(pad);
    if (remaining > 0) pad += remaining === 1 ? '\n' : `${'z'.repeat(remaining - 1)}\n`;
    assert.equal(Buffer.byteLength(pad), padBytes);
    const content = Buffer.concat([prefix, target, Buffer.from(pad, 'utf8')]);
    assert.equal(content.length, MAX_TAIL_BYTES + prefix.length);
    fs.writeFileSync(file, content);
    const activity = readActivity(home, 'session_demo');
    assert.equal(activity.durationMs, 4242);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('cli-usage scanFile：超长单行读取窗口倍增，避免二次方重复读取', async () => {
  const baseTime = Date.now() - 86_400_000;
  const line = JSON.stringify({
    type: 'usage.record',
    model: 'kimi-code/test',
    usage: { inputOther: 10 },
    usageScope: 'turn',
    time: baseTime,
    pad: 'a'.repeat(4 * 1024 * 1024)
  });
  const bytes = Buffer.from(`${line}\n`, 'utf8');
  let totalRead = 0;
  const file = {
    size: bytes.length,
    lastModified: 1000,
    slice(start, end) {
      totalRead += end - start;
      const sub = bytes.subarray(start, end);
      return {
        async arrayBuffer() {
          return sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength);
        }
      };
    }
  };
  const result = await KimiCliUsage.scanFile(file, null);
  assert.equal(result.usageRecords, 1);
  assert.ok(totalRead < bytes.length * 2, `重复读取过多：${totalRead} bytes for ${bytes.length}`);
  const dayKey = KimiMetrics.usageDayKey(new Date(baseTime));
  assert.equal(result.daily[dayKey].input, 10);
});

test('quota-channels：余额行应用别名、null/未来 fetchedAt 标 stale、省略 oauthAccounts 不清空', (t) => {
  const now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const panel = {
    lastQuotaPct: { '5h': 10, week: 20, month: 30 },
    quotaResetAt: { '5h': 1, week: 2, month: 3 },
    quotaFetchedAt: now - 10_000,
    lastWallet: null
  };
  const rows = {};
  let balanceAccounts = [];
  const domain = createChannelQuota({
    panel,
    t: (s) => s,
    getLabelAliases: () => ({ 'kimi-current': '我主号', 'provider:KFC': '小号' }),
    renderQuotaAccounts: (prefix, list) => { rows[prefix] = list; },
    updateBalanceAccounts: (entries) => { balanceAccounts = entries; },
    updateBalance: () => {}
  });
  const accounts = [
    { id: 'provider:KFC', label: 'Kimi For Coding', pct5h: 1, fetchedAt: now - 10_000, needsReauth: false },
    { id: 'provider:KFC2', label: 'Kimi For Coding2', pct5h: 2, fetchedAt: null, needsReauth: false },
    { id: 'provider:KFC3', label: 'Kimi For Coding3', pct5h: 3, fetchedAt: now + 3_600_000, needsReauth: false }
  ];
  domain.push({ accounts, oauthAccounts: [{ id: 'oauth-1', label: 'OAuth 1' }] });

  assert.equal(rows['5h'][0].label, '我主号', '主行应用别名');
  assert.equal(rows['5h'][1].label, '小号', '副行应用别名');
  assert.equal(rows['5h'][2].stale, true, 'fetchedAt 缺失应标 stale');
  assert.equal(rows['5h'][3].stale, true, '未来 fetchedAt 应标 stale');
  assert.deepEqual(
    balanceAccounts.map((entry) => [entry.id, entry.label]),
    [
      ['kimi-current', '我主号'],
      ['provider:KFC', '小号'],
      ['provider:KFC2', 'Kimi For Coding2'],
      ['provider:KFC3', 'Kimi For Coding3']
    ],
    '余额区逐账号标签应与额度行别名一致'
  );

  domain.push({ accounts: [] });
  assert.deepEqual(domain.getOAuthAccounts(), [{ id: 'oauth-1', label: 'OAuth 1' }], '未携带 oauthAccounts 的更新不应清空管理视图记录');
});

test('accumulate mergeDaily：__proto__ 日键不改变返回对象原型', () => {
  const savedStorage = globalThis.localStorage;
  const map = new Map();
  globalThis.localStorage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key)
  };
  resetAccumulatedCache();
  try {
    const hostile = JSON.parse('{"__proto__":{"input":999,"output":1,"cacheRead":0}}');
    const merged = mergeDaily(hostile);
    assert.equal(Object.getPrototypeOf(merged), Object.prototype);
    assert.equal(Object.prototype.input, undefined);
    assert.equal(Object.hasOwn(merged, '__proto__'), true);
    assert.deepEqual(Object.getOwnPropertyDescriptor(merged, '__proto__').value, { input: 999, output: 1, cacheRead: 0 });
  } finally {
    resetAccumulatedCache();
    if (savedStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = savedStorage;
  }
});

test('bridge handleQuota：仅含 wallet 的快照不清空也不刷新额度状态', async (t) => {
  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    chrome: globalThis.chrome,
    location: globalThis.location,
    localStorage: globalThis.localStorage,
    ResizeObserver: globalThis.ResizeObserver,
    __kcm: globalThis.__kcm
  };
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.document = { querySelectorAll: () => [], querySelector: () => null, getElementById: () => null };
  globalThis.location = { protocol: 'http:', hostname: 'localhost', port: '58627', pathname: '/sessions/session_ext' };
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.chrome = {
    runtime: { id: 'audit', getURL: (value) => value, sendMessage: async () => ({}) },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } }
  };
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key];
      else Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    }
  });

  const { panel } = await import('../src/content/panel-state.js');
  const bridge = await import('../src/panel-app/bridge.js');
  globalThis.__kcmDebug = {};
  panel.els = null;
  panel.lastQuotaPct = { '5h': null, week: null, month: null };
  panel.quotaResetAt = { '5h': null, week: null, month: null };
  panel.quotaFetchedAt = 0;
  panel.hasWeeklyQuota = null;
  panel.lastMonthQuota = null;
  panel.lastWallet = null;
  panel.lastWalletAccounts = [];
  panel.widgetConfig.modules.external.show = 'hidden';
  bridge.installBridge();
  bridge.markBridgeReady();

  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const resetAt = new Date(now + 3_600_000).toISOString();
  globalThis.__kcm.push({
    v: 1,
    type: 'quota',
    quota: {
      limit5h: { usedRatio: 0.2, resetAt },
      limit7d: { usedRatio: 0.4, resetAt },
      monthTotal: { usedRatio: 0.5, resetAt }
    }
  });
  assert.equal(panel.quotaFetchedAt, now);
  assert.equal(panel.lastQuotaPct['5h'], 20);
  assert.equal(panel.hasWeeklyQuota, true);
  assert.equal(panel.lastMonthQuota?.usedRatio, 0.5);
  assert.equal(panel.lastQuotaPct.month, 50);

  const quotaAt = now;
  now += 120_000;
  globalThis.__kcm.push({
    v: 1,
    type: 'quota',
    quota: { wallet: { status: 'STATUS_ACTIVE', balance: { amountLeft: 123456789 } } },
    walletFetchedAt: new Date(now - 1000).toISOString()
  });
  assert.equal(globalThis.__kcmDebug?.dispatchError, undefined);
  assert.equal(panel.quotaFetchedAt, quotaAt, 'wallet 快照不得刷新额度时间戳');
  assert.equal(panel.hasWeeklyQuota, true, 'wallet 快照不得关闭周额度');
  assert.equal(panel.lastMonthQuota?.usedRatio, 0.5, 'wallet 快照不得清空月额度');
  assert.equal(panel.lastQuotaPct.month, 50, 'wallet 快照不得清空月额度百分比');
  assert.equal(panel.lastWallet?.balance?.amountLeft, 123456789, 'wallet 余额本身仍要更新');
});

test('install-cli-hud：空 tui.toml 新建 status_line 段后可逐字节还原', () => {
  const next = configure('', 'cmd');
  assert.equal(next.text.startsWith('[status_line]'), true, '空配置不应产生前导空行');
  assert.equal(restore(next.text, next), '', '卸载应还原为空文件');
});

test('http/providers：携带凭据的请求默认拒绝重定向', async () => {
  const savedFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), redirect: init?.redirect });
    if (String(url).includes('/user/balance')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ balance_infos: [{ currency: 'CNY', total_balance: '1', granted_balance: '0', topped_up_balance: '1' }] })
      };
    }
    return { ok: true, status: 200, json: async () => ({ plan_credit_rate_limit: { subscription_credit_left_rate: 0.8 } }) };
  };
  try {
    await fetchWithTimeout('http://127.0.0.1:9/api/v1/meta');
    await PROVIDERS.deepseek.fetch('sk-test');
    await PROVIDERS.stepfunplan.fetch('Oasis-Token=abc');
    assert.deepEqual(seen.map((entry) => entry.redirect), ['error', 'error', 'error']);
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('direct startDirectMode：重复启动不叠加并发 WS 连接或定时器', async (t) => {
  const dom = new JSDOM('<!doctype html><html><body><aside class="side"><div class="col"></div></aside></body></html>', {
    url: 'http://localhost:3000/'
  });
  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    sessionStorage: globalThis.sessionStorage,
    navigator: globalThis.navigator,
    localStorage: globalThis.localStorage,
    chrome: globalThis.chrome,
    WebSocket: globalThis.WebSocket,
    fetch: globalThis.fetch,
    __kcm: globalThis.__kcm,
    __kcmKapOrigin: globalThis.__kcmKapOrigin,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    ResizeObserver: globalThis.ResizeObserver
  };
  const sockets = [];
  const activeTimeouts = new Set();
  const activeIntervals = new Set();
  let nextId = 1;
  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    location: dom.window.location,
    sessionStorage: dom.window.sessionStorage,
    navigator: dom.window.navigator,
    localStorage: dom.window.localStorage
  })) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.setTimeout = () => { const id = nextId++; activeTimeouts.add(id); return id; };
  globalThis.clearTimeout = (id) => { activeTimeouts.delete(id); };
  globalThis.setInterval = () => { const id = nextId++; activeIntervals.add(id); return id; };
  globalThis.clearInterval = (id) => { activeIntervals.delete(id); };
  globalThis.WebSocket = class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.closed = false; sockets.push(this); }
    send() {}
    close() {
      if (this.closed) return;
      this.closed = true;
      this.readyState = 3;
      this.onclose?.({});
    }
  };
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ data: { quota: { usages: {} }, items: [] } }) });
  globalThis.__kcm = { push() {} };
  globalThis.__kcmKapOrigin = 'http://127.0.0.1:59999';
  let direct;
  try {
    await import('../src/panel-app/shims.js');
    direct = await import('../src/panel-app/direct.js');
    direct.startDirectMode();
    const singleIntervals = activeIntervals.size;
    assert.ok(singleIntervals > 0, '启动后应创建定时器');
    direct.startDirectMode();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(activeIntervals.size, singleIntervals, '重复启动不得叠加 interval 定时器');
    assert.equal(sockets.filter((socket) => !socket.closed).length, 1, '重复启动后只保留一个活跃 WS 连接');
    direct.stopDirectMode();
    assert.equal(activeIntervals.size, 0, '停止后 interval 应清零');
    assert.ok(sockets.every((socket) => socket.closed), '停止后所有 WS 应关闭');
  } finally {
    try { direct?.stopDirectMode?.(); } catch { /* ignore */ }
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key];
      else Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    }
    try { dom.window.close(); } catch { /* ignore */ }
  }
});
