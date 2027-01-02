import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { isPeakShanghai } from '../src/usage-center/pricing.js';
import { formatYuanFromNano } from '../src/usage-center/format.js';

function flashCostNano(b, timeMs) {
  const peak = isPeakShanghai(timeMs);
  const rates = peak ? [2000, 40, 8000] : [1000, 20, 4000];
  return b[0] * rates[0] + b[1] * rates[1] + b[3] * rates[2];
}

function buildVirtualWorld() {
  const homeDir = '/virtual/.kimi-code';
  const sessionsRoot = `${homeDir}/sessions`;
  const files = new Map();
  const now = Date.now();
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const base = Math.max(dayStart.getTime() + 5 * 60_000, now - 20 * 60_000);

  const ws = 'wd_proj-alpha_1234567890ab';
  const sid = 'session_e2e-alpha';
  const sessionDir = `${sessionsRoot}/${ws}/${sid}`;
  const mainLines = [];
  const pushStep = (turnId, step, model, usage, scope, tBase) => {
    mainLines.push({ type: 'context.append_loop_event', agentId: 'main', time: tBase, event: { type: 'step.begin', turnId, step, uuid: `step-uuid-turn-${turnId}`, time: tBase } });
    mainLines.push({ type: 'usage.record', agentId: 'main', model, usageScope: scope || 'turn', time: tBase + 100, usage });
    mainLines.push({ type: 'context.append_loop_event', agentId: 'main', time: tBase + 200, event: { type: 'step.end', turnId, step, finishReason: 'completed', model, usage, time: tBase + 200 } });
  };

  pushStep(0, 0, 'DeepSeek/deepseek-flash', { inputOther: 1000, inputCacheRead: 4000, inputCacheCreation: 0, output: 200 }, 'turn', base);
  mainLines.push({ type: 'turn.ended', agentId: 'main', turnId: 0, reason: 'completed', time: base + 300 });

  pushStep(1, 0, 'kimi-code/k3.2-flash', { inputOther: 2000, inputCacheRead: 18000, inputCacheCreation: 0, output: 500 }, 'turn', base + 10_000);
  mainLines.push({ type: 'turn.ended', agentId: 'main', turnId: 1, reason: 'completed', time: base + 10_300 });

  pushStep(2, 0, 'DeepSeek/deepseek-flash', { inputOther: 3000, inputCacheRead: 2000, inputCacheCreation: 0, output: 400 }, 'turn', base + 20_000);
  mainLines.push({ type: 'turn.ended', agentId: 'main', turnId: 2, reason: 'completed', time: base + 20_300 });

  // 最后一轮 turn 3 为订阅模型（默认仅最新订阅轮显示尾栏规则直接可见）
  pushStep(3, 0, 'kimi-code/k3.2-flash', { inputOther: 1000, inputCacheRead: 99000, inputCacheCreation: 0, output: 1200 }, 'turn', base + 25_000);
  mainLines.push({ type: 'turn.ended', agentId: 'main', turnId: 3, reason: 'completed', time: base + 25_300 });

  mainLines.push({ type: 'usage.record', agentId: 'main', model: 'DeepSeek/deepseek-flash', usageScope: 'session', time: base + 30_000, usage: { inputOther: 5000, inputCacheRead: 50000, inputCacheCreation: 0, output: 1000 } });
  mainLines.push({ type: 'token_counting.measured', agentId: 'main', length: 40, tokens: 600000, time: base + 32_000 });

  const mainWirePath = `${sessionDir}/agents/main/wire.jsonl`;
  files.set(mainWirePath, new TextEncoder().encode(mainLines.map((o) => JSON.stringify(o)).join('\n') + '\n'));

  const subUsage = { inputOther: 5000, inputCacheRead: 10000, inputCacheCreation: 0, output: 800 };
  const subLines = [
    { type: 'context.append_loop_event', agentId: 'agent-1', time: base + 15_000, event: { type: 'step.begin', turnId: 0, step: 0, time: base + 15_000 } },
    { type: 'usage.record', agentId: 'agent-1', model: 'DeepSeek/deepseek-flash', usageScope: 'turn', time: base + 15_100, usage: subUsage },
    { type: 'turn.ended', agentId: 'agent-1', turnId: 0, reason: 'completed', time: base + 15_300 }
  ];
  files.set(`${sessionDir}/agents/agent-1/wire.jsonl`, new TextEncoder().encode(subLines.map((o) => JSON.stringify(o)).join('\n') + '\n'));
  files.set(`${sessionDir}/state.json`, new TextEncoder().encode(JSON.stringify({ id: sid, cwd: '/Users/test/proj-alpha', createdAt: base, title: '内部标题不得展示' })));

  const sid2 = 'session_e2e-beta';
  const betaUsage = { inputOther: 100, inputCacheRead: 100, inputCacheCreation: 0, output: 50 };
  const betaLines = [
    { type: 'usage.record', agentId: 'main', model: 'DeepSeek/deepseek-flash', usageScope: 'turn', time: base + 40_000, usage: betaUsage }
  ];
  files.set(`${sessionsRoot}/wd_proj-beta_abcdef123456/${sid2}/agents/main/wire.jsonl`, new TextEncoder().encode(betaLines.map((o) => JSON.stringify(o)).join('\n') + '\n'));
  files.set(`${sessionsRoot}/wd_proj-beta_abcdef123456/${sid2}/state.json`, new TextEncoder().encode(JSON.stringify({ id: sid2, cwd: '/Users/test/proj-beta', createdAt: base })));

  const configData = {
    providers: {
      'managed:kimi-code': { type: 'kimi', base_url: 'https://api.kimi.com/coding/v1' },
      DeepSeek: { type: 'openai', base_url: 'https://api.deepseek.com' }
    },
    models: {
      'kimi-code/k3.2-flash': { provider: 'managed:kimi-code', model: 'k3.2-flash', maxContextSize: 1048576, displayName: 'K3.2 Flash' },
      'DeepSeek/deepseek-flash': { provider: 'DeepSeek', model: 'deepseek-flash', maxContextSize: 1048576, displayName: 'DeepSeek V4.1 Flash' }
    }
  };
  const expected = {
    turn0Cost: flashCostNano([1000, 4000, 0, 200], base + 100),
    turn2Cost: flashCostNano([3000, 2000, 0, 400], base + 20_100),
    subCost: flashCostNano([5000, 10000, 0, 800], base + 15_100),
    compactionCost: flashCostNano([5000, 50000, 0, 1000], base + 30_000),
    betaCost: flashCostNano([100, 100, 0, 50], base + 40_100)
  };
  return { homeDir, sessionsRoot, files, configData, expected, base, sid, mainWirePath };
}

function createMockKapFetch(world, stateRef) {
  const calls = [];
  const enc = new TextEncoder();
  const headersObj = (entries) => ({ get: (name) => { const k = String(name).toLowerCase(); for (const [hk, hv] of Object.entries(entries)) if (hk.toLowerCase() === k) return hv; return null; } });
  const responseOf = (status, bodyText, extraHeaders = {}) => {
    const bytes = typeof bodyText === 'string' ? enc.encode(bodyText) : bodyText;
    return {
      ok: status >= 200 && status < 300, status,
      headers: headersObj({ 'content-length': String(bytes.byteLength), ...extraHeaders }),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      json: async () => JSON.parse(typeof bodyText === 'string' ? bodyText : new TextDecoder().decode(bytes))
    };
  };
  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const u = new URL(String(url), 'http://127.0.0.1:56189');
    const hdrs = init.headers || {};
    calls.push({ method, path: u.pathname, hasAuth: Boolean(hdrs.Authorization || hdrs.authorization) });
    if (u.pathname === '/api/v1/meta') return responseOf(200, JSON.stringify({ code: 0, data: { home_dir: world.homeDir } }));
    if (u.pathname === '/api/v1/config') return responseOf(200, JSON.stringify({ code: 0, data: world.configData }));
    if (u.pathname.endsWith('/context/summary')) {
      return responseOf(200, JSON.stringify({ code: 0, data: { tokens: { used: stateRef.contextUsed, max: 1_048_576 }, groups: [{ role: 'system', tokens: 10400, count: 1 }] } }));
    }
    if (u.pathname === '/api/v1/fs:browse') {
      const dir = u.searchParams.get('path') || '';
      const prefix = dir.endsWith('/') ? dir : `${dir}/`;
      const children = new Map();
      let isDir = false;
      for (const p of world.files.keys()) {
        if (!p.startsWith(prefix)) continue;
        isDir = true;
        const rest = p.slice(prefix.length);
        const slash = rest.indexOf('/');
        if (slash < 0) { if (!children.has(rest)) children.set(rest, { name: rest, path: p, is_dir: false }); }
        else { const sub = rest.slice(0, slash); children.set(sub, { name: sub, path: `${prefix}${sub}`, is_dir: true }); }
      }
      if (!isDir) return responseOf(404, '{}');
      return responseOf(200, JSON.stringify({ code: 0, data: { entries: [...children.values()] } }));
    }
    if (u.pathname === '/api/v1/fs:content') {
      const p = u.searchParams.get('path') || '';
      const data = world.files.get(p);
      if (!data) return responseOf(404, '{}');
      if (method === 'HEAD') return responseOf(200, new Uint8Array(0), { 'content-length': String(data.byteLength), 'last-modified': new Date().toUTCString() });
      const m = /^bytes=(\d+)-(\d+)$/.exec(hdrs.Range || '');
      if (!m) return responseOf(200, data);
      const start = Number(m[1]); const endInc = Number(m[2]);
      if (start >= data.byteLength || endInc >= data.byteLength) return responseOf(416, '{}');
      return responseOf(206, data.subarray(start, endInc + 1), { 'content-range': `bytes ${start}-${endInc}/${data.byteLength}` });
    }
    return responseOf(404, '{}');
  };
  return { fetchImpl, calls };
}

test('v2 全真实模块端到端：最新订阅尾栏、单行状态条、原生 context summary 驱动提醒、/compact 草稿与看板新结构', async (t) => {
  const world = buildVirtualWorld();
  const stateRef = { contextUsed: 640_000 };
  const { fetchImpl, calls } = createMockKapFetch(world, stateRef);

  const dom = new JSDOM(`<!DOCTYPE html><html><head></head><body>
    <aside class="side"><div class="col"><div class="sidebar-actions"><button class="search">搜索</button></div></div></aside>
    <main>
      <div class="a-msg turn-anchor" data-turn-id="step-uuid-turn-0:1"><div class="a-msg-ft"><button class="kbm-star">★</button></div></div>
      <div class="a-msg turn-anchor" data-turn-id="step-uuid-turn-1:1"><div class="a-msg-ft"></div></div>
      <div class="a-msg turn-anchor" data-turn-id="step-uuid-turn-2:1"><div class="a-msg-ft"></div></div>
      <div class="a-msg turn-anchor" data-turn-id="step-uuid-turn-3:1"><div class="a-msg-ft"></div></div>
      <div class="composer-card"><button class="model-pill"><span class="mp-name">K3.2 Flash</span></button><textarea></textarea><div class="toolbar-right"><button class="ctx-trigger" aria-expanded="false">官方上下文</button></div></div>
    </main>
  </body></html>`, { url: `http://localhost/sessions/${world.sid}`, pretendToBeVisual: true });

  globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.chrome = globalThis.chrome || { runtime: { getURL: (v) => String(v) } };
  const { createKapUsageSource } = await import('../src/usage-center/kap-source.js');
  const { createLedgerStore } = await import('../src/usage-center/ledger-store.js');
  const { mountUsageCenterEntry } = await import('../src/usage-center/entry.js');
  const { createBridgeFeed } = await import('../src/usage-center/bridge-feed.js');

  const source = createKapUsageSource({ fetchImpl, baseUrl: 'http://127.0.0.1:56189', homeDir: world.homeDir });
  const store = createLedgerStore({ indexedDB: null });
  let currentSid = world.sid;
  const bridgeFeed = {
    getFocusedSessionId: () => currentSid,
    getMainModelAlias: () => 'kimi-code/k3.2-flash',
    getQuotaSamples: () => [],
    getSharedQuotaSnapshot: () => ({
      kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 18, fiveHourResetMs: Date.now() + 3600_000, monthPct: 24, monthResetMs: Date.now() + 86400_000, stale: false }],
      deepseek: { total: 294.42, granted: 10, paid: 284.42, currency: '¥', fetchedAt: Date.now(), stale: false, error: '' }
    }),
    subscribe: () => () => {},
    dispose: () => {}
  };
  void createBridgeFeed;

  const entry = mountUsageCenterEntry({
    doc: dom.window.document, windowObj: dom.window, source, store, bridgeFeed,
    getLocale: () => 'zh', housekeepingMs: 999_999,
    liveTailDebounceMs: 20, contextFetchDebounceMs: 30, liveMinRefreshMs: 0,
    factories: { ensurePageStyles: () => {}, source, store }
  });
  t.after(() => { try { entry.teardown(); } catch {} dom.window.close(); });
  await entry.ready;
  await new Promise((r) => setTimeout(r, 60));

  const doc = dom.window.document;
  // 1. 最新订阅轮 turn 3 尾栏按新口径显示，老订阅轮 turn 1 默认不常驻，原生星标保留
  const f3 = doc.querySelector('.a-msg[data-turn-id="step-uuid-turn-3:1"] .a-msg-ft .kcm-uc-turn');
  assert.ok(f3, '最新订阅轮尾栏渲染');
  assert.equal(f3.textContent, '本轮 1 步 · 缓存 99% · 输出 1.2k');
  assert.equal(doc.querySelector('.a-msg[data-turn-id="step-uuid-turn-1:1"] .kcm-uc-turn'), null);
  assert.ok(doc.querySelector('.kbm-star'));

  // 2. 常态 61% 上下文：工具栏无药丸、下方仅常驻中性信息行（无告警按钮）
  assert.equal(doc.querySelector('.kcm-uc-toolbar-pill'), null, '常态不挂压缩药丸');
  assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', '常态下方常驻行处于中性模式');
  assert.equal(doc.querySelector('.kcm-uc-inline-bar').querySelectorAll('button').length, 0);

  // 3. 打开看板：订阅配速主卡 + DeepSeek 副卡 + 默认订阅榜 tab + 明细默认收起
  entry.open();
  await entry.whenSettled();
  await new Promise((r) => setTimeout(r, 100));
  const overlay = doc.getElementById('kcm-uc-overlay');
  const quotaModule = overlay.querySelector('.kcm-uc-module[data-module-id="quota:kimi-current"]');
  assert.ok(quotaModule?.querySelector('.kcm-uc-channel-card'), '订阅配速主卡在首屏');
  assert.ok(overlay.querySelector('.kcm-uc-today-ds'), '今日速览含 DeepSeek 今日花费格');
  assert.equal(overlay.querySelector('.kcm-uc-hero'), null, '旧深蓝 Hero 已移除');
  const dsCostText = overlay.querySelector('.kcm-uc-ds-cost').textContent;
  assert.match(dsCostText, /约 ¥/);
  assert.match(quotaModule.textContent, /18%/, '真实入口看板配额卡渲染 bridgeFeed 的 5h 18%');
  assert.match(quotaModule.textContent, /24%/, '真实入口看板配额卡渲染月总额 24%');
  assert.match(overlay.querySelector('.kcm-uc-ds-balance').textContent, /294\.42/, '真实入口看板渲染 DS 余额 ¥294.42');
  assert.ok([...overlay.querySelectorAll('.kcm-uc-session-title')].some(n => n.textContent.includes('内部标题不得展示')), '消耗去向应展示会话标题');

  // 4. 设置弹层：6 开关齐全，开启「仅最新订阅轮」关闭与「显示历史轮费用」实时生效
  overlay.querySelector('.kcm-uc-open-settings').click();
  const boxes = doc.querySelectorAll('input[type="checkbox"][data-setting]');
  assert.equal(boxes.length, 6);
  const subLatestBox = doc.querySelector('input[data-setting="footerSubLatestOnly"]');
  subLatestBox.checked = false;
  subLatestBox.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  const historyBox = doc.querySelector('input[data-setting="footerIncludeHistoryCost"]');
  historyBox.checked = true;
  historyBox.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 30));
  doc.querySelector('.kcm-uc-close-settings').click();

  const f1 = doc.querySelector('.a-msg[data-turn-id="step-uuid-turn-1:1"] .a-msg-ft .kcm-uc-turn');
  assert.ok(f1, '关闭仅最新订阅轮限制后 turn 1 显示尾栏');
  const f0 = doc.querySelector('.a-msg[data-turn-id="step-uuid-turn-0:1"] .a-msg-ft .kcm-uc-turn');
  assert.ok(f0 && f0.textContent.includes('¥'), '开启历史轮费用后按量 turn 0 显示估算金额');

  // 5. 模拟接近自动压缩（official context summary max=1Mi 触发线 891,290，used=880k 时 freeSpace≈11.3k）→ 下方按需提示行定向压缩，工具栏零注入
  stateRef.contextUsed = 880_000;
  entry.open(); // 已打开无副作用
  await entry.refreshActiveSessionNow();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(doc.querySelector('.kcm-uc-toolbar-pill'), null, '工具栏不再出现压缩药丸');
  assert.equal(doc.querySelector('.toolbar-right [data-kcm-uc-owner]'), null, '工具栏零 KCM 注入');
  const barAfter = doc.querySelector('.kcm-uc-inline-bar');
  assert.ok(barAfter, '临近触发线应出现下方按需提示行');
  assert.equal(barAfter.dataset.kind, 'compact_focused', `临近触发线应推定向压缩，实际 ${barAfter?.dataset.kind} 文本 ${barAfter?.textContent}`);
  assert.equal(doc.querySelectorAll('.kcm-uc-inline-bar').length, 1, '提示行最多一行');
  barAfter.querySelector('.kcm-uc-compact-draft-btn').click();
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(doc.querySelector('textarea').value.startsWith('/compact'), '点击后指令进入输入框草稿而非自动发送');

  entry.teardown();
  assert.equal(doc.querySelectorAll('.kcm-uc-inline-bar, .kcm-uc-turn, .kcm-uc-popover, .kcm-uc-handoff-card, .kcm-uc-toolbar-pill').length, 0, 'teardown 清空全部注入节点');
  assert.ok(calls.every((c) => !c.hasAuth), '全程页面未手动拼 Authorization 头');
});
