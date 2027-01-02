import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountUsageCenterEntry } from '../src/usage-center/entry.js';

function createLiveHarness(options = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <aside class="side"><div class="sidebar-actions"><button class="search">搜索</button></div></aside>
    <main>
      <div class="composer-card">
        <button class="model-pill"><span class="mp-name">K3.2 Flash</span></button>
      </div>
    </main>
  </body></html>`, { url: options.url || 'http://localhost/sessions/session_a' });
  const { window } = dom;
  const document = window.document;
  const listeners = new Set();
  let focusedSid = 'session_a';
  let nativeUsed = 500_000;
  const summaries = {
    session_a: { turns: {}, turnOrder: [], sessionMain: {}, context: { lastModelAlias: 'kimi-code/k3.2-flash', lastModelAliasAt: 1000, lastRequestAt: 1000, lastCacheHitRatio: 0.99 } },
    session_b: { turns: {}, turnOrder: [], sessionMain: {}, context: { lastModelAlias: 'kimi-code/k3.1-pro', lastModelAliasAt: 2000, lastRequestAt: 2000, lastCacheHitRatio: 0.95 } }
  };

  const calls = { refreshActiveSession: [], setActiveSession: [], notifyActivity: [], widgetModels: [], contextReads: [] };
  const controller = {
    init: async () => {},
    getActivationAt: () => 0,
    getMaxContextSize: (alias) => (alias.includes('flash') ? 1_048_576 : 262_144),
    getModelKind: (alias) => (alias.startsWith('DeepSeek') ? 'priced' : 'subscription'),
    findAliasByModelLabel: (label) => (label.includes('DeepSeek') ? 'DeepSeek/deepseek-flash' : label === 'K3.1 Pro' ? 'kimi-code/k3.1-pro' : label === 'K3.2 Flash' ? 'kimi-code/k3.2-flash' : ''),
    getMainSummaryForSession: (sid) => summaries[sid] || null,
    getMainLiveTurn: () => null,
    getLoopControl: () => ({ compaction_trigger_ratio: 0.85, reserved_context_size: 50_000 }),
    getMerged: () => ({ todayKey: '2026-12-24', range: {}, rangeKpis: { b: [0, 0, 0, 0] }, prevRangeKpis: { b: [0, 0, 0, 0] }, allTimeKpis: { b: [0, 0, 0, 0] }, modelsTable: [], topSessions: { items: [] }, topSubscriptionSessions: { items: [] }, todayDeepseek: {} }),
    getSnapshot: () => ({ status: 'ready', progress: {}, failedCount: 0 }),
    getRecords: () => [],
    refreshDashboard: async () => ({}),
    refreshActiveSession: async (sid) => { calls.refreshActiveSession.push(sid); },
    startDashboardLoop() {}, stopDashboardLoop() {},
    startTailLoop() { calls.startTailLoop = (calls.startTailLoop || 0) + 1; },
    stopTailLoop() {},
    setActiveSession: (sid) => { calls.setActiveSession.push(sid); },
    notifyActivity: (...args) => { calls.notifyActivity.push(args); },
    destroy() {}
  };
  const source = {
    readSessionCwd: async () => ({ cwdName: 'proj', createdAt: 1 }),
    readContextSummary: async (sid) => { calls.contextReads.push(sid); return { tokens: { used: nativeUsed, max: 1_048_576 }, groups: [] }; }
  };
  const store = { getOrCreateActivationAt: async () => 0, loadAllFiles: async () => [], putFiles: async () => {}, getMeta: async () => null, setMeta: async () => {} };
  const bridgeFeed = {
    getFocusedSessionId: () => focusedSid,
    getSharedQuotaSnapshot: () => ({ kimiRows: [], deepseek: { total: 100 } }),
    getQuotaSamples: () => [],
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() {}
  };

  const instance = mountUsageCenterEntry({
    doc: document,
    windowObj: window,
    bridgeFeed,
    source,
    store,
    controller,
    getLocale: () => 'zh',
    housekeepingMs: 999_999,
    liveTailDebounceMs: 15,
    contextFetchDebounceMs: 20,
    liveMinRefreshMs: 0,
    storage: options.storage,
    factories: {
      ensurePageStyles: () => {},
      createWidgets: () => ({
        update: (m) => { calls.widgetModels.push(m); },
        setSettings: (s) => s, getSettings: () => ({}), dispose() {}, getStats: () => ({})
      }),
      createView: () => ({ mount() {}, update() {}, isSettingsOpen: () => false, focusQuota() {}, destroy() {} })
    }
  });
  const lastModel = () => calls.widgetModels[calls.widgetModels.length - 1];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  return {
    dom, document, instance, calls, controller, source, lastModel, sleep,
    emit: (ev) => [...listeners].forEach((fn) => fn(ev)),
    setNativeUsed: (n) => { nativeUsed = n; },
    setSummary: (sid, summary) => { summaries[sid] = summary; },
    setFocusedSid: (sid) => { focusedSid = sid; },
    setModelLabel: (text) => { document.querySelector('.mp-name').textContent = text; }
  };
}

test('模型下拉切换（未发 turn.ended）经 housekeeping 检测即时更新底部模型与计费类型，不依赖历史最大模型 hint', async () => {
  const h = createLiveHarness();
  try {
    await h.instance.ready;
    await h.sleep(20);
    assert.equal(h.lastModel().currentModelAlias, 'kimi-code/k3.2-flash');
    assert.equal(h.lastModel().currentModelKind, 'subscription');

    h.setModelLabel('DeepSeek V4.1 Flash');
    h.instance.housekeepingTick();
    await h.sleep(60);
    assert.equal(h.lastModel().currentModelAlias, 'DeepSeek/deepseek-flash', 'DOM 模型标签变化后底部立即跟随新模型');
    assert.equal(h.lastModel().currentModelKind, 'priced');
    assert.ok(h.calls.refreshActiveSession.includes('session_a'), '切模型立即触发当前会话增量 tail');

    // wire tail 追上（更新 config.update 后最新模型）后保持一致
    h.setSummary('session_a', { ...h.lastModel().mainSummary, context: { ...h.lastModel().mainSummary?.context, lastModelAlias: 'DeepSeek/deepseek-flash', lastModelAliasAt: Date.now() + 10_000 } });
    h.instance.housekeepingTick();
    await h.sleep(20);
    assert.equal(h.lastModel().currentModelAlias, 'DeepSeek/deepseek-flash');
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('activity 工具步/配置/轮结束事件触发去抖 tail 与官方 context summary 拉取并刷新挂件', async () => {
  const h = createLiveHarness();
  try {
    await h.instance.ready;
    h.setNativeUsed(777_000);
    h.calls.refreshActiveSession.length = 0;
    h.calls.contextReads.length = 0;

    h.emit({ kind: 'activity', eventType: 'tool.result', sessionId: 'session_a', agentId: 'main' });
    h.emit({ kind: 'activity', eventType: 'turn.step.completed', sessionId: 'session_a', agentId: 'main' });
    assert.ok(h.calls.notifyActivity.length >= 2, '收到活动事件立即唤醒 controller tail 调度');
    await h.sleep(150);
    assert.ok(h.calls.refreshActiveSession.includes('session_a'), '去抖后读取焦点会话 wire 增量');
    assert.ok(h.calls.contextReads.includes('session_a'), '读取官方 context/summary 精确上下文');
    assert.equal(h.lastModel().nativeContext.tokens.used, 777_000, '挂件收到最新官方上下文快照');
    assert.equal(h.lastModel().nativeContext.tokens.used !== 500_000, true);
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('URL 切会话兜底：housekeeping 发现焦点 sid 改变时不把旧会话 nativeContext 带给新会话', async () => {
  const h = createLiveHarness();
  try {
    await h.instance.ready;
    await h.sleep(30);
    assert.equal(h.lastModel().sessionId, 'session_a');
    h.setFocusedSid('session_b');
    h.instance.housekeepingTick();
    assert.equal(h.lastModel().sessionId, 'session_b', 'housekeeping 检测到会话切换立即同步新 sessionId');
    // 新会话首次 context 返回前绝不残留 session_a 的 nativeContext；返回后也是新会话请求的数据
    await h.sleep(80);
    assert.equal(h.lastModel().sessionId, 'session_b');
    assert.ok(h.calls.contextReads.includes('session_b'));
    assert.ok(h.calls.setActiveSession.includes('session_b'));
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('legacy turn.ended 事件仍兼容触发 notifyActivity 与底部刷新', async () => {
  const h = createLiveHarness();
  try {
    await h.instance.ready;
    h.emit({ kind: 'turn.ended', sessionId: 'session_a', agentId: 'main' });
    assert.ok(h.calls.notifyActivity.some((a) => a[0] === 'session_a'));
    await h.sleep(100);
    assert.ok(h.calls.refreshActiveSession.includes('session_a'));
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('审查修复：仅开启 composerDockEnabled（尾栏与提醒全关）也必须启动 tail 保持底部状态条鲜活', async () => {
  const onlyBar = JSON.stringify({
    footerCostEnabled: false, footerSubTokensEnabled: false,
    reminderEnabled: false, composerDockEnabled: true
  });
  const storage = { getItem: (k) => (k === 'kcm.uc.settings' ? onlyBar : null), setItem() {} };
  const h = createLiveHarness({ storage });
  try {
    await h.instance.ready;
    assert.ok((h.calls.startTailLoop || 0) >= 1, '只开底部状态条开关时 tail loop 必须启动');
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});
