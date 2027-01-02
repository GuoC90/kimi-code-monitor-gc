import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mergeSummaries } from '../src/usage-center/wire-ledger.js';
import { UC_SCHEMA_VERSION } from '../src/usage-center/contracts.js';
import { mountUsageCenterEntry, sessionNavPath } from '../src/usage-center/entry.js';
import { usageDayKey } from '../src/metrics.js';
import { panel as widgetPanel } from '../src/content/panel-state.js';
import { buildHeatmapData } from '../src/metrics.js';

function dayOffsetKey(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return usageDayKey(d);
}

function makeDay(overrides = {}) {
  return {
    b: [100, 900, 20, 30], requests: 5, costNano: 1_000_000, cost: { kind: 'subscription' },
    api: { cacheSavedNano: 0, unpricedCount: 0, unreadableCount: 0, peakCostNano: 0, offPeakCostNano: 0 },
    models: {}, modelCostNano: {}, scopes: { turnMain: 4, turnSub: 1 }, subB: [40, 300, 0, 10], subTokens: 260,
    ...overrides
  };
}

test('wire-ledger：rangeKpis 汇总 day.subTokens 子代理量（绝不误用订阅桶 subB），订阅榜口径不受影响，schema 仍为 4', () => {
  assert.equal(UC_SCHEMA_VERSION, 4);
  const today = dayOffsetKey(0);
  const summary = {
    schemaVersion: UC_SCHEMA_VERSION,
    offset: 100,
    daily: {
      [today]: makeDay()
    },
    turns: {},
    sessionMain: { costNano: 0 },
    context: {}
  };
  const merged = mergeSummaries([{ sessionId: 'session_a', isMain: true, summary }], {
    fromDay: today, toDay: today, prevFromDay: null, prevToDay: null, todayKey: today, topLimit: 5
  });
  assert.equal(merged.rangeKpis.subagentTokens, 260, '子代理取 day.subTokens 而非订阅桶 subB(350)');
  assert.equal(merged.rangeKpis.mainSessionTokens, 1050 - 260);
  assert.equal(merged.rangeKpis.subTokens, undefined, '不在 KPI 上写歧义 subTokens');
  assert.equal(merged.topSubscriptionSessions.items[0].subTokens, 350, '订阅用量榜继续按订阅桶 subB 统计');
  assert.equal(merged.rangeKpis.totalTokens, 1050);
  assert.equal(merged.rangeKpis.effectiveTokens, 150);
  assert.ok(Math.abs(merged.rangeKpis.cacheHitPercent - (900 / 1020) * 100) < 1e-9);
});

test('entry 纯函数 sessionNavPath：白名单会话 ID 生成路径，非法路径字符拒绝', () => {
  assert.equal(typeof sessionNavPath, 'function');
  assert.equal(sessionNavPath('session_3bdb91e9-abcd'), '/sessions/session_3bdb91e9-abcd');
  assert.equal(sessionNavPath('3bdb91e9-38d6-4df2'), '/sessions/3bdb91e9-38d6-4df2');
  assert.equal(sessionNavPath('../escape'), null);
  assert.equal(sessionNavPath('a/b'), null);
  assert.equal(sessionNavPath(''), null);
  assert.equal(sessionNavPath('a b'), null);
  assert.equal(sessionNavPath('x'.repeat(81)), null);
});

async function mountForViewModel(options = {}) {
  widgetPanel.todayOverview = null;
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <aside class="side"><div class="col">
      <div class="sidebar-actions"><button class="btn-new-chat">新建会话</button><button class="search">搜索</button></div>
      <div class="session-list"></div>
    </div></aside><main class="main-area"></main></body></html>`, { url: 'http://localhost/sessions/session_cur' });
  const { window } = dom;
  const { document } = window;
  const today = dayOffsetKey(0);
  const d1 = dayOffsetKey(-1);
  const d139 = dayOffsetKey(-139);

  const mergedDefault = {
    todayKey: today,
    range: { fromDay: d1, toDay: today },
    rangeKpis: { b: [200, 800, 0, 50], totalTokens: 1050, effectiveTokens: 250, requests: 10, cacheHitPercent: 80, costNano: 0, subB: [50, 100, 0, 20], subTokens: 170, subEffectiveTokens: 70 },
    prevRangeKpis: { b: [100, 400, 0, 25], totalTokens: 525, effectiveTokens: 125, requests: 5, cacheHitPercent: 80, costNano: 0 },
    allTimeKpis: { b: [999, 999, 0, 999], totalTokens: 2897, effectiveTokens: 1998, requests: 99 },
    bucketTotals: [200, 800, 0, 50],
    dailySeries: [
      { day: d1, b: [100, 400, 0, 25], totalTokens: 525, effectiveTokens: 125, costNano: 0, requests: 5, models: options.multiAlias
        ? [{ model: 'kimi-code/k3.2-flash', totalTokens: 525, b: [100, 400, 0, 25] }, { model: 'Kimi For Coding/k3.2-flash', totalTokens: 1050, b: [200, 800, 0, 50] }]
        : [{ model: 'kimi-code/k3.2-flash', totalTokens: 525, b: [100, 400, 0, 25] }] },
      { day: today, b: [100, 400, 0, 25], totalTokens: 525, effectiveTokens: 125, costNano: 0, requests: 5, models: [{ model: 'deepseek/deepseek-flash', totalTokens: 525, b: [100, 400, 0, 25] }] }
    ],
    todayDeepseek: { costNano: 123_000_000, pricedTokens: 1000, cacheSavedNano: 50_000_000, calls: 2, unpricedCount: 0, unreadableCount: 0 },
    modelsTable: [{ model: 'kimi-code/k3.2-flash', b: [100, 400, 0, 25], totalTokens: 525, costNano: 0 }],
    scopeTable: { turnMain: 8, turnSub: 2, session: 0, prediction: 0, unassigned: 0 },
    topSessions: { items: [], totalSessions: 1, readSessions: 1, excludedCount: 0, failedSessions: 0 },
    topSubscriptionSessions: { items: [] }
  };

  const heatDaily = [];
  for (let i = -139; i <= 0; i += 1) {
    const key = dayOffsetKey(i);
    const total = i === -20 ? 5_000 : i % 10 === 0 ? 1_000 : 0;
    const b0 = Math.round(total * 0.1);
    const b1 = Math.round(total * 0.8);
    const b3 = total - b0 - b1;
    heatDaily.push({
      day: key, b: [b0, b1, 0, b3],
      totalTokens: total, effectiveTokens: b0 + b3, costNano: 0, requests: total ? 2 : 0,
      models: []
    });
  }

  const getMergedCalls = [];
  let ctrlOnChange = null;
  const controller = {
    init: async () => {},
    getActivationAt: () => 1,
    getMaxContextSize: () => 1048576,
    getModelKind: (m) => (/deepseek/i.test(m) ? 'priced' : 'subscription'),
    getModelLabel: (m) => (m.includes('k3.2-flash') ? 'K3.2 Flash' : m),
    getModelBaseId: (m) => m.split('/').pop(),
    getMainSummaryForSession: () => null,
    getDefaultModel: () => options.alias || 'kimi-code/k3.2-flash',
    listModelAliases: () => [],
    getMerged: (opts = {}) => {
      getMergedCalls.push(opts);
      if (opts.fromDay === d139 && opts.toDay === today) {
        return {
          ...mergedDefault,
          dailySeries: heatDaily,
          rangeKpis: { b: [10000, 90000, 0, 5000], totalTokens: 105000, effectiveTokens: 15000, requests: 40, subagentTokens: 11000, mainSessionTokens: 94000 }
        };
      }
      return mergedDefault;
    },
    getSnapshot: () => ({ status: 'ready', progress: { doneFiles: 1, totalFiles: 1 }, failedCount: 0, lastRefreshAt: options.staleSnapshot ? 1700000000000 : Date.now(), routeMapsReady: true }),
    getRecords: () => [],
    refreshDashboard: async () => { const snap = controller.getSnapshot(); ctrlOnChange?.(snap); return snap; },
    refreshActiveSession: async () => {},
    startDashboardLoop: () => {}, stopDashboardLoop: () => {},
    setActiveSession: () => {}, startTailLoop: () => {}, stopTailLoop: () => {}, notifyActivity: () => {},
    destroy: () => {}
  };
  const lastViews = [];
  let capturedCallbacks = null;
  const instance = mountUsageCenterEntry({
    doc: document,
    windowObj: window,
    getLocale: () => 'zh',
    housekeepingMs: 999999,
    bridgeFeed: {
      getFocusedSessionId: () => 'session_cur',
      getMainModelAlias: () => options.alias || 'kimi-code/k3.2-flash',
      getSharedQuotaSnapshot: () => ({ kimiRows: [{ id: 'kimi-current', label: 'Kimi For Coding', fiveHourPct: 12 }], deepseek: { total: 88 } }),
      getQuotaSamplesByChannel: () => ({ 'kimi-current': [{ t: 1, pct: 10 }] }),
      subscribe: () => () => {},
      dispose: () => {}
    },
    factories: {
      createController: (opts) => { ctrlOnChange = opts?.onChange || null; return controller; },
      createWidgets: () => ({ update: () => {}, dispose: () => {} }),
      createView: (opts = {}) => { capturedCallbacks = opts.callbacks || null; return { mount: () => {}, update: (vm) => lastViews.push(vm), openSettings: () => {}, closeSettings: () => {}, isSettingsOpen: () => false, focusQuota: () => {}, destroy: () => {} }; },
      source: { readSessionCwd: async () => null },
      store: { getMeta: async () => null, setMeta: async () => {} }
    }
  });
  await instance.ready;
  instance.open();
  await instance.whenSettled();
  await controller.refreshDashboard();
  await new Promise((r) => setTimeout(r, 150));
  const vm = lastViews[lastViews.length - 1];
  return { vm, instance, getMergedCalls, callbacks: capturedCallbacks, document };
}

test('entry buildViewModel：下发 todayOverview（含命中率）、activeChannelId、140 天 heatmapOverview 与模型短名 label', async () => {
  const { vm, instance } = await mountForViewModel();
  try {
    assert.ok(vm, '应至少下发一次 view model');
    assert.ok(vm.todayOverview && vm.todayOverview.dayKey === dayOffsetKey(0));
    assert.ok(Math.abs(vm.todayOverview.cacheHitPercent - 80) < 1e-6, '今日缓存命中率应按四桶计算为 80%');
    assert.equal(vm.activeChannelId, 'kimi-current');

    const hm = vm.heatmapOverview;
    assert.ok(hm, '应下发 heatmapOverview');
    assert.equal(hm.dayCount, 140);
    assert.equal(hm.endKey, dayOffsetKey(0));
    assert.equal(hm.startKey, dayOffsetKey(-139));
    assert.equal(hm.dailyInput[hm.endKey].input + hm.dailyInput[hm.endKey].output, 1000, '当日 dailyInput 的 input+output 应等于当日四桶总和');
    assert.equal(hm.subagentTokens, 11000);
    assert.equal(hm.mainSessionTokens, 105000 - 11000);
    assert.ok(hm.activeDays >= 2);
    assert.equal(hm.peakDay, dayOffsetKey(-20));
    const data = buildHeatmapData(hm.dailyInput, hm.endKey, 140);
    assert.ok(data.weeks.length >= 20);

    assert.equal(vm.merged.modelsTable[0].label, 'K3.2 Flash');
    assert.equal(vm.merged.dailySeries[0].models[0].label, 'K3.2 Flash');
    // 同基础模型跨 provider 前缀合并：验证 models 合并后 label 唯一
    assert.ok(vm.merged.dailySeries.every((d) => new Set(d.models.map((m) => m.model)).size === d.models.length), '每日模型键唯一不重复');
  } finally {
    instance.teardown();
  }
});

test('entry dailySeries.models 跨 provider alias 按 baseId 合并（图例与堆叠色段一模型一项）', async () => {
  const h = await mountForViewModel({ multiAlias: true });
  try {
    const models = h.vm.merged.dailySeries[0].models;
    assert.equal(models.length, 1, '同一 base 模型的两个 provider 前缀应合并为一项');
    assert.deepEqual(models[0].b, [300, 1200, 0, 75], '合并后四桶逐项相加');
    assert.equal(models[0].totalTokens, 1575);
    assert.equal(models[0].label, 'K3.2 Flash');
  } finally {
    h.instance.teardown();
  }
});

test('entry onOpenSession 回调：合法 sid 关闭看板，非法 sid 不关闭不跳转', async () => {
  const h = await mountForViewModel();
  try {
    assert.equal(typeof h.callbacks?.onOpenSession, 'function');
    h.callbacks.onOpenSession('../evil');
    assert.equal(h.instance.isOpen(), true, '非法 sid 不得关闭看板');
    h.callbacks.onOpenSession('session_abc-123');
    assert.equal(h.instance.isOpen(), false, '合法 sid 应关闭看板');
  } finally {
    h.instance.teardown();
  }
});

test('终审B1：buildViewModel 必须下发 sharedQuota 真实额度与余额快照（不只靠调用方 fixture）', async () => {
  const { vm, instance } = await mountForViewModel();
  try {
    assert.ok(vm.sharedQuota && Array.isArray(vm.sharedQuota.kimiRows), 'VM 必须携带 sharedQuota.kimiRows');
    assert.equal(vm.sharedQuota.kimiRows[0].id, 'kimi-current');
    assert.equal(vm.sharedQuota.deepseek.total, 88);
  } finally {
    instance.teardown();
  }
});

test('终审B4：rangeKpis 聚合并暴露未计价/不可读次数供按量卡提示', () => {
  const today = dayOffsetKey(0);
  const summary = {
    schemaVersion: UC_SCHEMA_VERSION, offset: 100,
    daily: { [today]: makeDay({ unpricedCount: 3, unreadableCount: 2 }) },
    turns: {}, sessionMain: { costNano: 0 }, context: {}
  };
  const merged = mergeSummaries([{ sessionId: 'session_a', isMain: true, summary }], {
    fromDay: today, toDay: today, prevFromDay: null, prevToDay: null, todayKey: today, topLimit: 5
  });
  assert.equal(merged.rangeKpis.unpricedCount, 3);
  assert.equal(merged.rangeKpis.unreadableCount, 2);
});

test('终审B3-entry：冷启动首扫未完成（快照非当日）时 VM todayOverview.loading=true，不用占位 0 冒充真 0', async () => {
  const { vm, instance } = await mountForViewModel({ staleSnapshot: true });
  try {
    assert.equal(vm.todayOverview.loading, true);
  } finally {
    instance.teardown();
  }
});
