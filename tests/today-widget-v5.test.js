import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

function installDomGlobals(html = '<!doctype html><html><head></head><body><aside class="side"><div class="col"><div class="sidebar-actions"><button class="btn-new-chat">新建会话</button><button class="search">搜索</button></div><div class="session-list"></div><div id="ksb-host"></div><div class="side-footer"></div></div></aside></body></html>') {
  const dom = new JSDOM(html, { url: 'http://localhost/sessions/session_a', pretendToBeVisual: true });
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: dom.window.localStorage, configurable: true, writable: true });
  return dom;
}

installDomGlobals();
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
const storageWrites = [];
let storageSeed = {};
globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => ({ [key]: storageSeed }),
      set: async (obj) => { storageWrites.push(obj); }
    }
  },
  runtime: { sendMessage: async () => ({}), getURL: (p) => `http://localhost/${p}` }
};

const metricsMod = await import('../src/metrics.js');
const ws = await import('../src/content/widget-structure.js');
const renderMod = await import('../src/content/render.js');
const petMod = await import('../src/content/pet-panel.js');
const panelMod = await import('../src/content/panel-state.js');
const { mountUsageCenterEntry, openUsageCenterOverlay } = await import('../src/usage-center/entry.js');

const panel = panelMod.panel;

function mountSidebarWidget(t) {
  panel.standaloneMode = true;
  panel.todayOverview = null;
  ws.initWidgetStructure({
    isDisposed: () => false,
    manualRefresh() {}, beginOAuth() {}, fetchQuota() {}, fetchExternalProviders() {},
    openUsageCenter: null
  });
  ws.mountWidget(document.getElementById('ksb-host'));
  t.after(() => {
    panel.standaloneMode = false;
    panel.todayOverview = null;
    petMod.disposePet();
    document.getElementById('ksb-widget')?.remove();
  });
}

function makeRestoredV7Config() {
  const modules = {};
  for (const id of metricsMod.WIDGET_MODULE_IDS) {
    modules[id] = { show: id === 'pet' ? 'full' : 'hidden', span: 2 };
  }
  return metricsMod.migrateDesktopLayoutRestoreConfig({
    version: 6, modules, orderFull: ['pet'], orderMini: []
  });
}

test('桌面恢复为原生模块组合：宠物单模板四槽齐全、无今日小字行，Web 默认配置不变', () => {
  const restored = makeRestoredV7Config();
  assert.equal(restored.version, 9);
  assert.equal(restored.modules.pet.show, 'full');
  assert.equal(restored.modules.pet.span, 2);
  assert.equal(restored.modules.usageChart.show, 'full');
  assert.equal(restored.modules.usageChart.chartRange, 'today');
  assert.equal(restored.modules.header.show, 'full');
  assert.equal(restored.modules.header.stat, 'dsBalance');
  assert.equal(restored.modules.external.stat, 'dsDaily');
  assert.equal(metricsMod.defaultWidgetConfig().version, 4, 'Web 扩展全局默认配置保持 v4 不变');
});

test('loadWidgetConfig：桌面 v5 单卡遗留配置一次性恢复为 v8 原生组合，升级后手动隐藏不二次覆盖', async (t) => {
  installDomGlobals();
  storageSeed = {
    version: 5,
    modules: {
      pet: { show: 'full', span: 2, stat: 'speed', cacheHint: true },
      quota5h: { show: 'hidden', span: 1, pace: true },
      quotaMonth: { show: 'hidden', span: 2, pace: true }
    },
    orderFull: ['pet'], orderMini: [], orderHidden: ['quota5h', 'quotaMonth']
  };
  storageWrites.length = 0;
  mountSidebarWidget(t);
  await ws.loadWidgetConfig();
  assert.equal(panel.widgetConfig.version, 9);
  const lastSaved = storageWrites.filter((w) => w['kimi-statusbar.config']).pop()?.['kimi-statusbar.config'];
  assert.ok(lastSaved && lastSaved.version === 9);

  const edited = JSON.parse(JSON.stringify(lastSaved));
  edited.modules.quota5h.show = 'hidden';
  edited.orderFull = edited.orderFull.filter((id) => id !== 'quota5h');
  edited.orderHidden.push('quota5h');
  storageSeed = edited;
  await ws.loadWidgetConfig();
  assert.equal(panel.widgetConfig.modules.quota5h.show, 'hidden', 'v7 后用户手动隐藏不被二次覆盖');
});

test('renderTodayOverview：未就绪大字与药丸显示 --，就绪后更新今日 Token 大字与 DS 今日药丸', async (t) => {
  installDomGlobals();
  mountSidebarWidget(t);
  panel.cliUsageConnected = true;
  panel.usageHourlyCache = {};
  t.after(() => { panel.cliUsageConnected = false; });
  const cfg = makeRestoredV7Config();
  cfg.modules.header.stat = 'dsDaily';
  ws.applyWidgetConfig(cfg, { persist: false });

  panel.todayOverview = null;
  renderMod.renderTodayOverview();
  assert.equal(document.getElementById('ksb-chart-total').textContent, '--');
  assert.equal(document.getElementById('ksb-header-stat-value').textContent.trim().endsWith('--') || document.getElementById('ksb-header-stat-text').textContent.includes('--'), true);

  panel.todayOverview = { loading: true, totalTokens: 0, dsCostNano: 0 };
  renderMod.renderTodayOverview();
  assert.equal(document.getElementById('ksb-chart-total').textContent, '--', 'loading 态不得闪 0');

  panel.todayOverview = {
    dayKey: '2026-12-24', loading: false,
    totalTokens: 12_500_000, newTokens: 500_000,
    uncachedInput: 400_000, cacheRead: 11_500_000, cacheWrite: 100_000, output: 500_000,
    dsCostNano: 1_490_000_000, dsCalls: 12, updatedAt: Date.now()
  };
  renderMod.renderTodayOverview();
  assert.equal(document.getElementById('ksb-chart-total').textContent, metricsMod.formatTokenCount(12_500_000), '今日消耗大字更新为今日总量');
  assert.match(document.getElementById('ksb-header-stat-value').textContent, /1\.49/, '标题行药丸更新为 DS 今日花费');

  panel.todayOverview = { ...panel.todayOverview, totalTokens: 0, dsCostNano: 0 };
  renderMod.renderTodayOverview();
  assert.equal(document.getElementById('ksb-chart-total').textContent, metricsMod.formatTokenCount(0), '就绪且真为 0 时显示 0 格式');
});

test('today-summary 纯函数：totalTokens 含缓存读、newTokens 不含缓存读、DS 金额精确、loading 不调 getMerged', async () => {
  const ts = await import('../src/usage-center/today-summary.js');
  assert.equal(typeof ts.computeTodayOverview, 'function');
  let mergedCalls = 0;
  const controller = {
    getMerged: (opts) => {
      mergedCalls += 1;
      assert.equal(opts.fromDay, opts.toDay, '只合并当日范围');
      return {
        rangeKpis: { b: [100_000, 900_000, 50_000, 80_000] },
        todayDeepseek: { costNano: 1_490_000_000, calls: 12 }
      };
    }
  };
  const loadingRes = ts.computeTodayOverview(controller, Date.now(), true);
  assert.equal(loadingRes.loading, true);
  assert.equal(mergedCalls, 0, 'loading 骨架不触发 getMerged');
  assert.ok(!('updatedReady' in loadingRes));

  const o = ts.computeTodayOverview(controller, Date.now(), false);
  assert.equal(o.loading, false);
  assert.equal(o.totalTokens, 100_000 + 900_000 + 50_000 + 80_000);
  assert.equal(o.newTokens, 100_000 + 50_000 + 80_000);
  assert.equal(o.dsCostNano, 1_490_000_000);
  assert.ok(!('updatedReady' in o));
});

test('today-summary 后台刷新保留同日已完成快照（不闪 -- 不清零），跨午夜不沿用昨日数字', async () => {
  const ts = await import('../src/usage-center/today-summary.js');
  assert.equal(typeof ts.resolveTodayOverviewSnapshot, 'function');
  const prev = { dayKey: '2026-12-25', loading: false, totalTokens: 475_900_000, newTokens: 10_000_000, dsCostNano: 5e9 };
  const skeleton = { dayKey: '2026-12-25', loading: true, totalTokens: 0 };
  assert.equal(ts.resolveTodayOverviewSnapshot(skeleton, prev), prev, '同日后台刷新期间沿用已完成的今日快照');
  const nextDaySkeleton = { dayKey: '2026-12-26', loading: true, totalTokens: 0 };
  assert.equal(ts.resolveTodayOverviewSnapshot(nextDaySkeleton, prev), nextDaySkeleton, '跨午夜 dayKey 变化不得沿用昨日数据');
  const fresh = { ...prev, totalTokens: 480_000_000 };
  assert.equal(ts.resolveTodayOverviewSnapshot(fresh, prev), fresh, '新快照就绪后立即替换旧值');
});

function createFakeTimers() {
  let nextId = 1;
  const timeouts = new Map();
  const intervals = new Map();
  return {
    setTimeout: (fn, ms) => { const id = nextId++; timeouts.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => timeouts.delete(id),
    setInterval: (fn, ms) => { const id = nextId++; intervals.set(id, { fn, ms }); return id; },
    clearInterval: (id) => intervals.delete(id),
    counts: () => ({ timeouts: timeouts.size, intervals: intervals.size })
  };
}

function createFlush() {
  return async () => { await Promise.resolve(); await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
}

function setupEntryTodayHarness(t, overrides = {}) {
  installDomGlobals();
  panel.standaloneMode = true;
  panel.todayOverview = null;
  const flush = createFlush();

  // 挂载原生面板 DOM（消耗量「今日」档大字承接 todayOverview）
  mountSidebarWidget(t);
  panel.cliUsageConnected = true;
  panel.usageHourlyCache = {};
  t.after(() => { panel.cliUsageConnected = false; panel.usageHourlyCache = {}; });
  ws.applyWidgetConfig(makeRestoredV7Config(), { persist: false });

  const fakeTimers = createFakeTimers();
  const deferreds = [];
  const refreshCalls = [];
  const state = {
    now: new Date('2026-12-24T10:00:00').getTime(),
    status: 'idle',
    b: [100_000, 1_000_000, 10_000, 50_000],
    dsCostNano: 500_000_000,
    autoResolve: true,
    visibility: 'visible'
  };
  t.mock.method(Date, 'now', () => state.now);
  Object.defineProperty(document, 'visibilityState', { get: () => state.visibility, configurable: true });
  Object.defineProperty(document, 'hidden', { get: () => state.visibility === 'hidden', configurable: true });

  let controllerOnChange = null;
  const makeSnapshot = () => ({
    status: state.status, progress: { doneFiles: 1, totalFiles: 1 },
    failedCount: 0, lastRefreshAt: state.status === 'ready' || state.status === 'partial' ? state.now : 0,
    routeMapsReady: true
  });
  const controller = {
    init: async () => {},
    getActivationAt: () => 0,
    getMaxContextSize: () => 1_000_000,
    getLoopControl: () => null,
    getModelKind: () => 'subscription',
    getModelLabel: (m) => m,
    getModelBaseId: (m) => m,
    getMainSummaryForSession: () => null,
    getMainLiveTurn: () => null,
    getSnapshot: makeSnapshot,
    getMerged: (opts) => {
      // 按请求范围模拟合并：仅当 controller 已完成全量扫描时才代表全量账本（假账本由 state.b 直接给出）
      void opts;
      return {
        todayKey: overrides.todayKey || '2026-12-24',
        range: { fromDay: opts.fromDay, toDay: opts.toDay },
        rangeKpis: { b: [...state.b] },
        todayDeepseek: { costNano: state.dsCostNano, calls: 3 },
        modelsTable: [], topSessions: { items: [] }, topSubscriptionSessions: { items: [] }
      };
    },
    getRecords: () => [],
    refreshDashboard: (opts) => {
      refreshCalls.push(opts);
      state.status = 'loading';
      if (state.autoResolve) {
        state.status = 'ready';
        return Promise.resolve(makeSnapshot());
      }
      return new Promise((resolve) => { deferreds.push((snap) => resolve(snap)); });
    },
    refreshActiveSession: async () => {
      // 模拟真实生命周期：refreshActiveSession 以当前 status（初始 idle）emit
      controllerOnChange?.(makeSnapshot());
    },
    startDashboardLoop() {}, stopDashboardLoop() {}, setActiveSession() {},
    startTailLoop() {}, stopTailLoop() {}, notifyActivity() {}, rebuildIndex: async () => {}, destroy() {}
  };
  const bridgeFeed = {
    getFocusedSessionId: () => 'session_a',
    getMainModelAlias: () => 'kimi-code/k3.2-flash',
    getSharedQuotaSnapshot: () => ({ kimiRows: [], deepseek: null }),
    getQuotaSamples: () => [],
    subscribe: () => () => {},
    dispose() {}
  };
  const widgets = {
    update() {}, setSettings: (s) => s, getSettings: () => ({}), dispose() {}, getStats: () => ({})
  };

  const instance = mountUsageCenterEntry({
    doc: document,
    windowObj: window,
    bridgeFeed,
    widgets,
    timers: fakeTimers,
    store: { getMeta: async () => null, setMeta: async () => {} },
    source: { readSessionCwd: async () => ({ cwdName: 'proj' }) },
    housekeepingMs: 999_999,
    getLocale: () => 'zh',
    factories: {
      createController: ({ onChange }) => { controllerOnChange = onChange; return controller; },
      ensurePageStyles: () => {},
      createView: () => ({ mount() {}, update() {}, destroy() {}, getStats: () => ({}) })
    }
  });
  t.after(() => {
    instance.teardown();
    panel.standaloneMode = false;
    panel.todayOverview = null;
  });

  const tokText = () => document.getElementById('ksb-chart-total')?.textContent;
  return { state, refreshCalls, deferreds, controller, instance, fakeTimers, flush, tokText, emit: (s) => controllerOnChange?.(s) };
}

test('entry 今日新鲜度状态机：无抢跑、loading 延后、idle emit 不闪 0、首扫完成才出真值、周期 60s discoverNew:true', async (t) => {
  const h = setupEntryTodayHarness(t);
  const { state, refreshCalls, instance, flush } = h;

  await instance.ready;
  await flush();
  // mount 初始与 refreshActiveSession 的 idle emit 都不应把左卡置就绪
  assert.equal(h.tokText(), '--', `初始阶段应显示 --，实际 ${h.tokText()}`);
  assert.equal(refreshCalls.length, 0, '初始未 tick 不应直接发起 refreshDashboard');

  // 启动 2s tick：绝不能因 0 哨兵抢跑
  state.now += 2_000;
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 0, '启动后 2s tick 不得抢跑');
  assert.equal(h.tokText(), '--');

  // 到 4s：发起一次 discoverNew:true
  state.now += 2_000;
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 1, '4s 后应发起首次增量扫描');
  assert.equal(refreshCalls[0].discoverNew, true, '首次扫描必须 discoverNew:true');

  // 在途期间再 tick 不重叠发起
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 1, '首扫在途不得自重叠');

  // 首次扫描以 ready 完成后左卡才显示总 Token（含缓存读 = 1,160,000）
  await flush();
  assert.equal(h.tokText(), metricsMod.formatTokenCount(1_160_000));

  // 60s 周期：30s 不发起，满 60s 发起且 discoverNew:true；在途不闪回 --；模拟新会话用量进入
  state.now += 30_000;
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 1, '未满 60s 不周期发起');
  state.now += 30_000;
  state.b = [200_000, 2_000_000, 10_000, 50_000];
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 2, '满 60s 应发起一次周期增量刷新');
  assert.equal(refreshCalls[1].discoverNew, true, '60s 周期刷新也必须 discoverNew:true 以发现新会话/子代理');
  assert.equal(h.tokText(), metricsMod.formatTokenCount(1_160_000), '同日周期刷新在途绝不闪回 --');
  await flush();
  assert.equal(h.tokText(), metricsMod.formatTokenCount(2_260_000));

  // teardown 后推进再 tick 不再发起
  instance.teardown();
  state.now += 120_000;
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 2);
});

test('entry 状态机：t=4s 遇 loading 延后补扫；可见性隐藏不发起；跨午夜立即刷 -- 待可见后补扫', async (t) => {
  const h = setupEntryTodayHarness(t, { autoResolve: false });
  const { state, refreshCalls, deferreds, instance, flush } = h;
  state.autoResolve = false;

  await instance.ready;
  await flush();
  assert.equal(h.tokText(), '--');

  // t=4s 但手动刷新进行中（status=loading）→ 延后
  state.now += 4_000;
  state.status = 'loading';
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 0, '手动刷新 loading 期间不得抢发后台扫描');
  state.status = 'idle';
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 1, 'loading 结束后应自动补发首扫');
  assert.equal(refreshCalls[0].discoverNew, true);

  // 模拟首扫被打开看板 abort 接管：旧 Promise 返回 status:'loading' 快照，接管方仍在 loading
  const takeoverPromise = new Promise((resolve) => {
    state.takeoverResolve = resolve;
  });
  const oldCallResolve = deferreds[0];
  // 接管方先开始（loading），旧 Promise 以 loading 快照 resolve
  oldCallResolve({ status: 'loading', progress: { doneFiles: 0, totalFiles: 10 }, failedCount: 0, lastRefreshAt: 0 });
  void takeoverPromise;
  await flush();
  assert.equal(h.tokText(), '--', '被 abort 接管返回 loading 快照时左卡必须持续 --，绝不提前置 ready 闪 0');
  // 接管在途（status=loading）多次 tick 不另起扫描
  state.now += 10_000;
  instance.housekeepingTick();
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 1, '接管刷新 loading 期间绝不另起后台扫描');

  // 接管方以 error 收尾 → 仍保持 --；再经 10s 冷却且可见非 loading 后允许重试首扫
  state.status = 'error';
  h.emit({ status: 'error', lastRefreshAt: state.now });
  await flush();
  assert.equal(h.tokText(), '--', '接管失败（error）不得点亮 ready');

  // 隐藏时即使 10s 冷却到了也不重试
  state.visibility = 'hidden';
  state.now += 11_000;
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 1, '页面隐藏时不得重试扫描');
  // 恢复可见立即补扫
  state.visibility = 'visible';
  state.autoResolve = true;
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 2, '恢复可见且冷却后应立即补扫');
  await flush();
  assert.notEqual(h.tokText(), '--');

  // 跨午夜：隐藏时立刻切 -- 不残留昨日数；恢复可见下一 tick 立即补扫
  state.autoResolve = false;
  state.visibility = 'hidden';
  const nextDay = new Date(state.now);
  nextDay.setDate(nextDay.getDate() + 1);
  nextDay.setHours(0, 0, 1, 0);
  state.now = nextDay.getTime();
  instance.housekeepingTick();
  assert.equal(h.tokText(), '--', '跨午夜后不得继续把昨日总量显示为今日');
  const callsBeforeVisible = refreshCalls.length;
  state.visibility = 'visible';
  state.autoResolve = true;
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, callsBeforeVisible + 1, '跨午夜恢复可见后首个 tick 立即补扫（不等 60s）');
  assert.equal(refreshCalls[refreshCalls.length - 1].discoverNew, true);
  await flush();
});

test('openUsageCenterOverlay：挂载后委托到活动实例 openOverlay，teardown 后安全返回', async (t) => {
  const h = setupEntryTodayHarness(t);
  assert.equal(typeof openUsageCenterOverlay, 'function');
  assert.equal(openUsageCenterOverlay('quota'), true, '挂载后应能调起看板打开方法');
  assert.equal(h.instance.isOpen(), true);
  h.instance.close();
  assert.equal(h.instance.isOpen(), false);
  h.instance.teardown();
  assert.equal(openUsageCenterOverlay(), false, 'teardown 后无活动实例安全返回 false');
});


test('终审 BLOCKING-1：异常/中止返回的 partial（lastRefreshAt 为 0 或非今日）绝不点亮今日就绪', async (t) => {
  const h = setupEntryTodayHarness(t);
  const { state, refreshCalls, deferreds, instance, flush } = h;
  state.autoResolve = false;

  await instance.ready;
  await flush();
  assert.equal(h.tokText(), '--');

  // onChange 收到中止置的 partial 但 lastRefreshAt=0 → 不点亮
  state.status = 'partial';
  h.emit({ status: 'partial', lastRefreshAt: 0 });
  await flush();
  assert.equal(h.tokText(), '--', 'lastRefreshAt=0 的 partial 不得点亮 ready');

  // onChange 收到 partial 但 lastRefreshAt 属于昨日 → 不点亮
  h.emit({ status: 'partial', lastRefreshAt: state.now - 86_400_000 });
  await flush();
  assert.equal(h.tokText(), '--', '昨日时间戳的 partial 不得点亮今日 ready');

  // 首扫发出后异常提前收尾以 partial 快照 resolve，但 lastRefreshAt 未更新为今日完成时间 → 仍保持 --
  state.status = 'idle';
  state.now += 4_000;
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, 1);
  state.status = 'partial';
  deferreds[0]({ status: 'partial', lastRefreshAt: 0, progress: { doneFiles: 1, totalFiles: 3 } });
  await flush();
  assert.equal(h.tokText(), '--', '后台首扫 resolve 为未完成 partial 时左卡不得提前出旧账数值');
  state.autoResolve = true;
  state.status = 'idle';
  state.now += 12_000;
  instance.housekeepingTick();
  await flush();
  assert.notEqual(h.tokText(), '--', '后续真正完成的扫描后正常出数值');
});

test('终审 BLOCKING-2：跨午夜补扫失败后 2 秒不重发，满 10 秒冷却才重试', async (t) => {
  const h = setupEntryTodayHarness(t);
  const { state, refreshCalls, deferreds, instance, flush } = h;

  await instance.ready;
  await flush();
  state.now += 4_000;
  instance.housekeepingTick();
  await flush();
  assert.notEqual(h.tokText(), '--');
  const baseCalls = refreshCalls.length;

  // 跨午夜时先隐藏（记 todayMidnightPending、todayDataReady 归 false）
  state.visibility = 'hidden';
  const nextDay = new Date(state.now);
  nextDay.setDate(nextDay.getDate() + 1);
  nextDay.setHours(0, 0, 1, 0);
  state.now = nextDay.getTime();
  instance.housekeepingTick();

  // 恢复可见发起午夜补扫，但该次扫描失败以 error 收尾
  state.autoResolve = false;
  state.visibility = 'visible';
  state.status = 'idle';
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, baseCalls + 1, '午夜恢复可见后立即发起一次补扫');

  state.status = 'error';
  deferreds[deferreds.length - 1]({ status: 'error', lastRefreshAt: 0 });
  await flush();
  assert.equal(h.tokText(), '--');

  // 2 秒后 tick：仍在 10s 重试冷却内，不得再次发起
  state.now += 2_000;
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, baseCalls + 1, '午夜补扫失败后 2 秒不得立即重发');

  // 再推进 8.1s（距上次尝试满 10s）：允许重试一次
  state.now += 8_100;
  instance.housekeepingTick();
  assert.equal(refreshCalls.length, baseCalls + 2, '满 10 秒冷却后才允许重试');
  state.autoResolve = true;
  deferreds[deferreds.length - 1]?.({ status: 'error', lastRefreshAt: 0 });
  await flush();
});
