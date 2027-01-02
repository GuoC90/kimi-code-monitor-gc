import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createSessionWidgets } from '../src/usage-center/session-widgets.js';
import { createUsageDashboardView } from '../src/usage-center/page-view.js';
import { createUsageCenterController } from '../src/usage-center/controller.js';
import { createLedgerStore } from '../src/usage-center/ledger-store.js';
import { mountUsageCenterEntry } from '../src/usage-center/entry.js';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';

// 提前装好上游 render.js 模块级依赖的全局桩，避免任何动态 import 在测试中途首次拉起模块链时报错并被 ESM 缓存失败
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
globalThis.chrome = globalThis.chrome || {
  runtime: { getURL: (v) => String(v), onMessage: { addListener() {}, removeListener() {} }, sendMessage: async () => ({}) },
  storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} }, session: { get: async () => ({}), set: async () => {} } }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeEntryMocks(options = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <aside class="side"><div class="sidebar-actions"><button class="search">s</button></div></aside>
    <main><div class="composer-card"><button class="model-pill"><span class="mp-name">K3.2 Flash</span></button></div></main>
  </body></html>`, { url: options.url || 'http://localhost/sessions/session_a' });
  const { window } = dom;
  const document = window.document;
  const listeners = new Set();
  let currentSid = options.sid || 'session_a';
  const calls = { refreshActiveSession: [], contextReads: [], widgetModels: [] };
  const controller = {
    init: async () => {}, getActivationAt: () => 0, getMaxContextSize: () => 1_000_000,
    getModelKind: (a) => (a.startsWith('DeepSeek') ? 'priced' : 'subscription'),
    findAliasByModelLabel: (l) => (l.includes('DeepSeek') ? 'DeepSeek/deepseek-flash' : 'kimi-code/k3.2-flash'),
    getMainSummaryForSession: () => ({ turns: {}, turnOrder: [], sessionMain: {}, context: { lastModelAlias: 'kimi-code/k3.2-flash', lastModelAliasAt: 10 } }),
    getMainLiveTurn: () => null, getLoopControl: () => null,
    getMerged: () => ({ modelsTable: [], topSessions: { items: [] }, topSubscriptionSessions: { items: [] } }),
    getSnapshot: () => ({ status: 'ready', progress: {} }), getRecords: () => [],
    refreshDashboard: async () => ({}),
    refreshActiveSession: async (sid) => { calls.refreshActiveSession.push(sid); },
    startDashboardLoop() {}, stopDashboardLoop() {}, startTailLoop() {}, stopTailLoop() {},
    setActiveSession() {}, notifyActivity() {}, destroy() {}
  };
  const pendingContext = [];
  let deferContext = false;
  const source = {
    readSessionCwd: async () => ({ cwdName: 'p', createdAt: 1 }),
    readContextSummary: (sid) => {
      calls.contextReads.push(sid);
      if (!deferContext) return Promise.resolve({ tokens: { used: 100_000, max: 1_000_000 }, groups: [] });
      return new Promise((resolve) => { pendingContext.push({ sid, resolve }); });
    }
  };
  const store = { getMeta: async () => null, setMeta: async () => {} };
  const bridgeFeed = {
    getFocusedSessionId: () => currentSid,
    getSharedQuotaSnapshot: () => ({ kimiRows: [], deepseek: null }),
    getQuotaSamples: () => [],
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() {}
  };
  const instance = mountUsageCenterEntry({
    doc: document, windowObj: window, bridgeFeed, source, store, controller,
    getLocale: () => 'zh', housekeepingMs: 999_999,
    liveTailDebounceMs: 10, contextFetchDebounceMs: 10, liveMinRefreshMs: 0,
    factories: {
      ensurePageStyles: () => {},
      createWidgets: () => ({
        update: (m) => { calls.widgetModels.push(m); },
        setSettings: (s) => s, getSettings: () => ({}), dispose() {}, getStats: () => ({})
      }),
      createView: () => ({ mount() {}, update() {}, isSettingsOpen: () => false, focusQuota() {}, destroy() {} })
    }
  });
  return {
    dom, document, instance, calls, pendingContext,
    setDeferContext: (v) => { deferContext = v; },
    setSid: (s) => { currentSid = s; },
    emit: (ev) => [...listeners].forEach((fn) => fn(ev))
  };
}

test('BLOCKING-1a：跨会话 in-flight context 请求互不串用，旧会话迟到/未完成请求不阻塞新会话拉取', async () => {
  const h = makeEntryMocks();
  try {
    await h.instance.ready;
    h.setDeferContext(true);
    // 在 A 上触发一次慢 context 请求（挂在 pendingContext）
    h.emit({ kind: 'activity', eventType: 'tool.result', sessionId: 'session_a' });
    await sleep(40);
    assert.ok(h.pendingContext.some(p => p.sid === 'session_a'), 'A 的慢请求已进入在途');

    // 切到 B，B 的 context 拉取也必须真正发出（不能复用 A 的 Promise）
    h.setSid('session_b');
    h.emit({ kind: 'session', sessionId: 'session_b' });
    await sleep(50);
    const bReq = h.pendingContext.find(p => p.sid === 'session_b');
    assert.ok(bReq, 'B 在 A 请求未完成时也必须发出自己的 context/summary 请求');

    // 先完成 B，再让迟到的 A 返回（A 若复活覆盖即失败）
    bReq.resolve({ tokens: { used: 222_222, max: 1_000_000 }, groups: [] });
    await sleep(20);
    const aReqs = h.pendingContext.filter(p => p.sid === 'session_a');
    for (const r of aReqs) r.resolve({ tokens: { used: 111_111, max: 1_000_000 }, groups: [] });
    await sleep(30);

    const last = h.calls.widgetModels[h.calls.widgetModels.length - 1];
    assert.equal(last.sessionId, 'session_b');
    assert.equal(last.nativeContext.tokens.used, 222_222, '最终展示 B 的 context，绝不被 A 迟到响应覆盖');
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('BLOCKING-1b：看板打开时收到 session 焦点切换关闭看板后，仍为新会话调度 tail 与 context 拉取', async () => {
  const h = makeEntryMocks();
  try {
    await h.instance.ready;
    h.instance.open();
    await h.instance.whenSettled();
    assert.equal(h.instance.isOpen(), true);
    h.setSid('session_b');
    h.emit({ kind: 'session', sessionId: 'session_b' });
    assert.equal(h.instance.isOpen(), false, '看板打开时切会话自动关闭覆盖层');
    await sleep(80);
    assert.ok(h.calls.refreshActiveSession.includes('session_b'), '关闭覆盖层后仍为 B 调度了 tail');
    assert.ok(h.calls.contextReads.includes('session_b'), '关闭覆盖层后仍为 B 拉取 context summary');
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('BLOCKING-2：其它会话的迟到 config.update / 压缩事件不污染当前焦点会话的模型与压缩状态', async () => {
  const h = makeEntryMocks();
  try {
    await h.instance.ready;
    await sleep(20);
    h.emit({ kind: 'activity', eventType: 'config.update', sessionId: 'session_other_b', modelAlias: 'DeepSeek/deepseek-flash' });
    h.emit({ kind: 'activity', eventType: 'full_compaction.begin', sessionId: 'session_other_b' });
    await sleep(30);
    const last = h.calls.widgetModels[h.calls.widgetModels.length - 1];
    assert.equal(last.sessionId, 'session_a');
    assert.equal(last.currentModelAlias, 'kimi-code/k3.2-flash', '后台会话模型变更不改当前会话模型');
    assert.equal(last.compactionPhase, 'idle', '后台会话压缩不改当前会话压缩阶段');
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('BLOCKING-3（新契约）：交接预览卡打开后无 MutationObserver 自触发循环，内部 textarea 焦点与用户编辑不被普通刷新销毁', async () => {
  const dom = new JSDOM(`<!doctype html><body><main>
    <div class="composer-card"><textarea></textarea></div>
  </main></body>`, { url: 'http://localhost/sessions/s1', pretendToBeVisual: true });
  const doc = dom.window.document;
  const widgets = createSessionWidgets({
    doc, storage: null, getLocale: () => 'zh',
    initialSettings: { ...DEFAULT_UC_SETTINGS },
    clipboardWrite: async () => true,
    getHandoffFacts: async () => ({ goal: '目标A', constraints: [], editedFiles: ['x.js'], commands: [], assistantNotes: [], wirePath: '/tmp/wire.jsonl' })
  });
  try {
    const quota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: Date.now() + 3600_000 }], deepseek: null };
    const input = {
      sessionId: 's1', settings: { ...DEFAULT_UC_SETTINGS },
      mainSummary: { turns: {}, turnOrder: [], sessionMain: {}, context: { lastCacheHitRatio: 0.98, lastRequestAt: Date.now() - 60_000 } },
      nativeContext: { tokens: { used: 100_000, max: 1_000_000 } },
      nativeSampleAt: Date.now(),
      currentModelKind: 'subscription', currentModelAlias: 'kimi-code/k3.2-flash', modelMaxContextSize: 1_000_000,
      sharedQuota: quota, now: Date.now()
    };
    widgets.update(input);
    doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
    await sleep(60);
    const card = doc.querySelector('.kcm-uc-handoff-card');
    assert.ok(card, '交接预览卡已打开');
    const ta = card.querySelector('textarea');
    ta.focus();
    ta.value = card.querySelector('textarea').value + ' 用户追加';
    assert.equal(doc.activeElement, ta);

    let mutations = 0;
    const observer = new dom.window.MutationObserver((records) => { mutations += records.length; });
    observer.observe(card, { childList: true, subtree: true, characterData: true, attributes: true });

    widgets.update({ ...input, nativeContext: { tokens: { used: 120_000, max: 1_000_000 } }, nativeSampleAt: Date.now() });
    await sleep(250);
    mutations = 0;
    await sleep(400);
    assert.equal(mutations, 0, `静置后预览卡不应自触发 DOM 变更（实测 ${mutations} 次）`);
    assert.equal(doc.activeElement, ta, '预览卡内焦点不被刷新销毁');
    assert.ok(ta.value.endsWith('用户追加'), '用户编辑内容不被覆盖');
    observer.disconnect();
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('BLOCKING-4：半行后文件物理截断到恰等于旧游标 offset 且 mtime 未变时仍触发重扫而非误判无变化', async () => {
  const enc = new TextEncoder();
  const line1 = JSON.stringify({
    type: 'usage.record', agentId: 'main', model: 'DeepSeek/deepseek-flash', usageScope: 'session', time: 1_800_000_000_000,
    usage: { inputOther: 12345, inputCacheRead: 678, inputCacheCreation: 0, output: 90 }
  }) + '\n';
  const half = '{"type":"usage.record","usage":{"inputOther":999';
  let fileBytes = enc.encode(line1 + half);
  const fullLine1Bytes = enc.encode(line1).byteLength;
  const mtimeFixed = 1_800_000_000_000;

  const store = createLedgerStore({ indexedDB: null });
  const source = {
    fetchRouteMaps: async () => ({ modelMap: {}, providerMap: {}, loopControl: null }),
    resolveSessionWirePath: async (sid) => ({ fileKey: 'w/s/agents/main/wire.jsonl', path: '/v/wire.jsonl', sessionId: sid, agentName: 'main', isMain: true, cwdName: 'p' }),
    statWire: async () => ({ size: fileBytes.length, mtimeMs: mtimeFixed }),
    readRange: async (_p, start, end) => fileBytes.slice(start, end),
    putFiles: async () => {}
  };
  const controller = createUsageCenterController({ source, store });
  await controller.init();
  await controller.refreshActiveSession('session_r2');
  const rec1 = controller.getRecords().find(r => r.isMain);
  assert.ok(rec1);
  assert.equal(rec1.state.offset, fullLine1Bytes, '第一次读停在半行前游标');
  assert.ok(rec1.state.size || rec1.size > fullLine1Bytes, '物理 size 大于游标');

  // 新内容：恰好为 fullLine1Bytes 字节的另一条完整 JSONL 行（前面补空格对齐字节数）
  const line2Obj = JSON.stringify({
    type: 'usage.record', agentId: 'main', model: 'DeepSeek/deepseek-flash', usageScope: 'session', time: 1_800_000_100_000,
    usage: { inputOther: 7, inputCacheRead: 0, inputCacheCreation: 0, output: 1 }
  });
  const padCount = fullLine1Bytes - line2Obj.length - 1;
  assert.ok(padCount >= 0, `line2 基础长度 ${line2Obj.length} 需小于旧游标 ${fullLine1Bytes}`);
  const line2 = line2Obj + ' '.repeat(padCount) + '\n';
  fileBytes = enc.encode(line2);
  assert.equal(fileBytes.length, fullLine1Bytes, '新物理大小恰好等于旧 state.offset 且小于旧物理 size');

  await controller.refreshActiveSession('session_r2');
  const rec2 = controller.getRecords().find(r => r.isMain);
  const dayEntry = Object.values(rec2.state.summary.daily).find(d => d.requests > 0);
  assert.ok(dayEntry);
  assert.equal(dayEntry.b[0], 7, '截断到旧游标处必须重扫为新内容 inputOther=7（不得保留旧 12345）');
  controller.destroy();
});

test('BLOCKING-5：quotaSamples 按渠道隔离，副渠道配速绝不借用主渠道燃尽斜率', async () => {
  const gdom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
  globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.chrome = globalThis.chrome || {
    runtime: { getURL: (v) => String(v), onMessage: { addListener() {} }, sendMessage: async () => ({}) },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } }
  };
  globalThis.document = globalThis.document || gdom.window.document;
  globalThis.window = globalThis.window || gdom.window;
  globalThis.HTMLElement = globalThis.HTMLElement || gdom.window.HTMLElement;
  globalThis.Element = globalThis.Element || gdom.window.Element;
  const { createBridgeFeed } = await import('../src/usage-center/bridge-feed.js');
  const values = new Map();
  const storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)) };
  let nowMs = 1_800_000_000_000;
  const panelState = { lastQuotaPct: { '5h': 10 }, quotaResetAt: { '5h': nowMs + 3600_000 } };
  let secondary = [{ id: 'subB', label: '副B', pct5h: 50 }];
  let handler = null;
  const feed = createBridgeFeed({
    panelState,
    getSessionIdFn: () => '',
    getSecondaryAccountsFn: () => secondary,
    subscribeFn: (fn) => { handler = fn; return () => {}; },
    getPathname: () => '/',
    storage,
    now: () => nowMs
  });
  feed.subscribe(() => {});
  handler({ type: 'quota' });
  nowMs += 20 * 60_000;
  panelState.lastQuotaPct['5h'] = 45;
  panelState.quotaResetAt['5h'] = nowMs + 3600_000;
  secondary = [{ id: 'subB', label: '副B', pct5h: 51 }];
  handler({ type: 'quota' });

  const byCh = feed.getQuotaSamplesByChannel();
  assert.ok(byCh['kimi-current'], '含主渠道样本序列');
  assert.ok(byCh.subB, '含副渠道独立样本序列');
  assert.deepEqual(byCh.subB.map(s => s.pct), [50, 51], '副渠道样本只记录副渠道自己的 5h 百分比，不混入主渠道 10→45');
  assert.ok(byCh['kimi-current'].some(s => s.pct === 45));
  feed.dispose();

  // page-view 选中副渠道时即使 model.quotaSamples 是主渠道样本，也不得使用主渠道斜率报警
  const dom = new JSDOM('<!doctype html><body><div id="h"></div></body>', { url: 'http://localhost/' });
  const view = createUsageDashboardView({ doc: dom.window.document });
  view.mount(dom.window.document.querySelector('#h'));
  const fastMainSamples = [{ t: Date.now() - 20 * 60_000, pct: 10 }, { t: Date.now(), pct: 45 }];
  view.update({
    status: 'ready', trendDays: 7, rangePreset: '7d', settings: { ...DEFAULT_UC_SETTINGS },
    sharedQuota: {
      kimiRows: [
        { id: 'kimi-current', label: '主', fiveHourPct: 45, fiveHourResetMs: Date.now() + 3600_000 },
        { id: 'subB', label: '副B', fiveHourPct: 20, fiveHourResetMs: Date.now() + 4 * 3600_000 }
      ],
      deepseek: null
    },
    quotaSamples: fastMainSamples,
    quotaSamplesByChannel: { 'kimi-current': fastMainSamples, subB: [] },
    merged: { modelsTable: [], topSessions: { items: [] }, topSubscriptionSessions: { items: [] } }
  });
  const doc = dom.window.document;
  const subCard = doc.querySelector('.kcm-uc-channel-card[data-channel-id="subB"]');
  assert.ok(subCard, '副B 渠道卡片在全渠道并排中直接渲染');
  assert.doesNotMatch(subCard.textContent, /可能提前触限|用速偏快/, '副B 已用 20% 且无副B斜率样本，不得因主渠道暴涨样本被误判触限或用速偏快');
  assert.match(subCard.textContent, /20%/, '副B 卡片显示副B 自己的 20% 读数');
  view.destroy();
  dom.window.close();
});

test('BLOCKING-6：订阅榜为空但按量榜非空时不隐藏整个「消耗去向」卡且可切到按量榜查看', () => {
  const dom = new JSDOM('<!doctype html><body><div id="h"></div></body>', { url: 'http://localhost/' });
  const view = createUsageDashboardView({ doc: dom.window.document });
  view.mount(dom.window.document.querySelector('#h'));
  view.update({
    status: 'ready', trendDays: 7, rangePreset: '7d', settings: { ...DEFAULT_UC_SETTINGS },
    sharedQuota: { kimiRows: [], deepseek: { total: 50 } },
    merged: {
      modelsTable: [], hourlySeries: [], dailySeries: [],
      topSubscriptionSessions: { items: [] },
      topSessions: {
        items: [{ sessionId: 's1', shortId: 's1abcd', cwdName: 'api-proj', costNano: 50_000_000, pricedTokens: 100, partial: false, groupNano: { mainTurn: 50_000_000, subagent: 0, background: 0 } }],
        totalSessions: 1, readSessions: 1, excludedCount: 0, failedSessions: 0
      }
    }
  });
  const doc = dom.window.document;
  const top = doc.querySelector('.kcm-uc-top-sessions');
  assert.equal(top.hidden, false, '按量榜有数据时整个卡片不可隐藏');
  top.querySelector('[data-top-tab="cost"]').click();
  assert.equal(top.querySelectorAll('tbody tr').length, 1);
  assert.match(top.textContent, /api-proj/);
  view.destroy();
  dom.window.close();
});

test('BLOCKING-7：tooltip 的 Esc 阻止冒泡不关整个看板，滚动与趋势重绘主动隐藏 tooltip', () => {
  const dom = new JSDOM('<!doctype html><body><div id="h"></div></body>', { url: 'http://localhost/' });
  const { document, MouseEvent, KeyboardEvent, Event } = dom.window;
  const docSpy = [];
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') docSpy.push(e); });
  const view = createUsageDashboardView({ doc: document });
  view.mount(document.querySelector('#h'));
  const dailySeries = Array.from({ length: 8 }, (_, i) => ({
    day: `2026-12-${10 + i}`, b: [100, 200, 0, 30], costNano: 1000, requests: 2, hasData: true, models: []
  }));
  const model = {
    status: 'ready', trendDays: 7, rangePreset: '7d', settings: { ...DEFAULT_UC_SETTINGS },
    sharedQuota: { kimiRows: [], deepseek: null },
    merged: { dailySeries, modelsTable: [], topSessions: { items: [] }, topSubscriptionSessions: { items: [] } }
  };
  view.update(model);

  let bar = document.querySelector('.kcm-uc-bar');
  bar.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
  const tip = document.querySelector('.kcm-uc-chart-tip');
  assert.equal(tip.hidden, false);
  bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(tip.hidden, true);
  assert.equal(docSpy.length, 0, 'tooltip 消费的 Esc 不得冒泡到 document 触发关闭整页看板');

  bar.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
  assert.equal(tip.hidden, false);
  document.querySelector('.kcm-uc-root').dispatchEvent(new Event('scroll'));
  assert.equal(tip.hidden, true, '看板滚动时关闭悬浮 tooltip');

  bar.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
  assert.equal(tip.hidden, false);
  document.querySelector('.kcm-uc-trend-btn[data-days="15"]').click();
  assert.equal(tip.hidden, true, '趋势图重绘前隐藏旧 tooltip');
  view.destroy();
  dom.window.close();
});

test('终审第 2 轮 BLOCKING：半行追加 mtime 未变（提交物理 size）后，同尺寸重写 mtime 改变必须从 0 重扫与全扫一致', async () => {
  const enc = new TextEncoder();
  const line1 = JSON.stringify({
    type: 'usage.record', agentId: 'main', model: 'DeepSeek/deepseek-flash', usageScope: 'session', time: 1_800_000_000_000,
    usage: { inputOther: 1000, inputCacheRead: 5000, inputCacheCreation: 0, output: 50 }
  }) + '\n';
  let mtimeNow = 1_800_000_000_000;
  let fileBytes = enc.encode(line1);

  const store = createLedgerStore({ indexedDB: null });
  const source = {
    fetchRouteMaps: async () => ({ modelMap: {}, providerMap: {}, loopControl: null }),
    resolveSessionWirePath: async (sid) => ({ fileKey: 'w/s/agents/main/wire.jsonl', path: '/v/wire.jsonl', sessionId: sid, agentName: 'main', isMain: true, cwdName: 'p' }),
    statWire: async () => ({ size: fileBytes.length, mtimeMs: mtimeNow }),
    readRange: async (_p, start, end) => fileBytes.slice(start, end)
  };
  const controller = createUsageCenterController({ source, store });
  await controller.init();
  await controller.refreshActiveSession('session_edge');
  const L = fileBytes.length;
  assert.equal(controller.getRecords()[0].state.offset, L);

  // 第 2 步：追加无换行半行到物理大小 S>L，mtime 秒级未变
  const halfBytes = enc.encode('{"type":"usage.record","usage":{"inputOther":88888');
  const S = L + halfBytes.length;
  const grown = new Uint8Array(S);
  grown.set(fileBytes, 0);
  grown.set(halfBytes, L);
  fileBytes = grown; // mtimeNow 保持 M 不变
  await controller.refreshActiveSession('session_edge');
  const afterHalf = controller.getRecords()[0];
  assert.equal(afterHalf.size, S, '半行增长后记录应保存最新物理 size=S（否则后续同尺寸重写判不出 prevSize=S）');
  assert.equal(afterHalf.state.offset, L, '逻辑消费游标仍在最后换行处');

  // 第 3 步：整文件重写为恰好 S 字节的新完整内容，mtime 变为 M2
  const newLineObj = JSON.stringify({
    type: 'usage.record', agentId: 'main', model: 'DeepSeek/deepseek-flash', usageScope: 'session', time: 1_800_000_050_000,
    usage: { inputOther: 42, inputCacheRead: 7, inputCacheCreation: 0, output: 3 }
  });
  const pad = S - newLineObj.length - 1;
  assert.ok(pad >= 0);
  fileBytes = enc.encode(newLineObj + ' '.repeat(pad) + '\n');
  assert.equal(fileBytes.length, S);
  mtimeNow = mtimeNow + 2_000;
  await controller.refreshActiveSession('session_edge');

  // 与全新 controller 从 0 全扫对比
  const freshStore = createLedgerStore({ indexedDB: null });
  const freshSource = { ...source };
  const fresh = createUsageCenterController({ source: freshSource, store: freshStore });
  await fresh.init();
  await fresh.refreshActiveSession('session_edge');

  const recUpdated = controller.getRecords().find(r => r.isMain);
  const recFresh = fresh.getRecords().find(r => r.isMain);
  assert.deepEqual(recUpdated.state.summary.daily, recFresh.state.summary.daily, '同尺寸重写后日桶必须与全扫完全相等');
  assert.equal(Object.values(recUpdated.state.summary.daily)[0].b[0], 42);
  controller.destroy();
  fresh.destroy();
});
