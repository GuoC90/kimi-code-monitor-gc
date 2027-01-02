import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createUsageDashboardView } from '../src/usage-center/page-view.js';
import { createSessionWidgets } from '../src/usage-center/session-widgets.js';
import { mountUsageCenterEntry } from '../src/usage-center/entry.js';
import { createPriceClassifier } from '../src/usage-center/pricing.js';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('P0 项目名清洗：wm_<uuid> 桌面工作区目录名不再被当成项目名，wd_ 与真实目录名保持正常', async () => {
  const { cwdNameOf } = await import('../src/usage-center/kap-source.js');
  assert.equal(typeof cwdNameOf, 'function');
  assert.equal(cwdNameOf('wm_11111111-2222-3333-4444-555555555555'), '');
  assert.equal(cwdNameOf('wm_abc123'), '');
  assert.equal(cwdNameOf('wd_proj-alpha_1234567890ab'), 'proj-alpha');
  assert.equal(cwdNameOf('kimi-plugin-kit'), 'kimi-plugin-kit');
});

test('P0 模型合并显示：同底层模型跨 provider 前缀合并为一行，友好名显示且桶求和、命中率按总桶重算', async () => {
  const { groupModelsForDisplay } = await import('../src/usage-center/pricing.js');
  assert.equal(typeof groupModelsForDisplay, 'function');
  const cls = createPriceClassifier({
    modelMap: {
      'kimi-code/k3.2-flash': { provider: 'managed:kimi-code', model: 'k3.2-flash', label: 'K3.2 Flash' },
      'Kimi For Coding/k3.2-flash': { provider: 'Kimi For Coding', model: 'k3.2-flash', label: 'K3.2 Flash' },
      'DeepSeek/deepseek-flash': { provider: 'DeepSeek', model: 'deepseek-flash' }
    },
    providerMap: {
      'managed:kimi-code': { type: 'kimi', base_url: 'https://api.kimi.com/coding/v1' },
      'Kimi For Coding': { type: 'kimi', base_url: 'https://api.kimi.com/coding/v1' },
      DeepSeek: { type: 'openai', base_url: 'https://api.deepseek.com' }
    }
  });
  assert.equal(cls.displayLabelOf('Kimi For Coding/k3.2-flash'), 'K3.2 Flash');
  assert.equal(typeof cls.baseModelIdOf, 'function');
  assert.equal(cls.baseModelIdOf('Kimi For Coding/k3.2-flash'), 'k3.2-flash');

  const rows = [
    { model: 'kimi-code/k3.2-flash', b: [100, 900, 0, 50], totalTokens: 1050, costNano: 0 },
    { model: 'Kimi For Coding/k3.2-flash', b: [50, 150, 0, 20], totalTokens: 220, costNano: 0 },
    { model: 'DeepSeek/deepseek-flash', b: [1000, 0, 0, 200], totalTokens: 1200, costNano: 5_000_000 }
  ];
  const grouped = groupModelsForDisplay(rows, {
    labelOf: (m) => cls.displayLabelOf(m),
    modelIdOf: (m) => cls.baseModelIdOf(m),
    kindOf: (m) => cls.modelKindOf(m)
  });
  assert.equal(grouped.length, 2, '同底层模型 k3.2-flash 合并后只剩 2 组');
  const k = grouped.find(g => g.label === 'K3.2 Flash');
  assert.ok(k);
  assert.deepEqual(k.b, [150, 1050, 0, 70]);
  assert.equal(k.kind, 'subscription');
  assert.ok(Math.abs(k.hitPercent - (1050 / 1200 * 100)) < 1e-6);
  assert.equal(Math.round(grouped.reduce((s, g) => s + g.sharePercent, 0)), 100);
});

test('formatBudgetTokens 与原生上下文标签解析：数字形态与原生圆环一致', async () => {
  const fmt = await import('../src/usage-center/format.js');
  assert.equal(typeof fmt.formatBudgetTokens, 'function');
  assert.equal(typeof fmt.parseNativeRingUsage, 'function');
  assert.equal(fmt.formatBudgetTokens(157_200), '157k');
  assert.equal(fmt.formatBudgetTokens(10_400), '10.4k');
  assert.equal(fmt.formatBudgetTokens(1_048_576), '1M');

  assert.deepEqual(fmt.parseNativeRingUsage('已用 691k · 剩余 333k / 1M (68%)'), { used: 691_000, remaining: 333_000, max: 1_000_000 });
  assert.deepEqual(fmt.parseNativeRingUsage('已用 ~691k · 剩余 ~333k / ~1M (68%)'), { used: 691_000, remaining: 333_000, max: 1_000_000 });
  const en = fmt.parseNativeRingUsage('Used 691k · 333k left of 1M (68%)');
  assert.ok(en && en.used === 691_000 && en.remaining === 333_000);
  assert.equal(fmt.parseNativeRingUsage('别的文本'), null);
});

test('P0/P1 下方按需提示行：可见区不显上下文余短注，余量精度在 title 保留（同源接口 used/max 优先、圆环兜底），常态无提示行且工具栏零注入', () => {
  const now = Date.now();
  const dom = new JSDOM('<!doctype html><body><div class="composer-card"><div class="toolbar-right"><button class="ctx-trigger"></button></div><textarea></textarea></div></body>', { url: 'http://localhost/' });
  const widgets = createSessionWidgets({ doc: dom.window.document, storage: null, getLocale: () => 'zh' });
  try {
    widgets.update({
      sessionId: 's',
      mainSummary: { turns: {}, turnOrder: [], context: { lastCacheHitRatio: 0.99, lastRequestAt: now - 3 * 60_000, recentStepDeltas: [] } },
      nativeContext: { tokens: { used: 300_000, max: 1_048_576 }, groups: [] },
      nativeSampleAt: now,
      liveRingUsage: { used: 880_000, max: 1_000_000 },
      ringSampleAt: now,
      currentModelKind: 'subscription', currentModelAlias: 'kimi-code/k3.2-flash', modelMaxContextSize: 1_048_576,
      now
    });
    assert.equal(dom.window.document.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', '常态（接口快照 300k）出中性常驻行不出告警按钮，即使圆环标签报 880k');
    assert.equal(dom.window.document.querySelector('.kcm-uc-inline-bar').querySelectorAll('button').length, 0);
    assert.equal(dom.window.document.querySelector('.kcm-uc-toolbar-pill'), null);

    widgets.update({
      sessionId: 's',
      mainSummary: { turns: {}, turnOrder: [], context: { lastCacheHitRatio: 0.99, lastRequestAt: now - 3 * 60_000, recentStepDeltas: [] } },
      nativeContext: { tokens: { used: 880_000, max: 1_048_576 }, groups: [] },
      nativeSampleAt: now,
      liveRingUsage: { used: 999_000, max: 1_000_000 },
      ringSampleAt: now,
      currentModelKind: 'subscription', currentModelAlias: 'kimi-code/k3.2-flash', modelMaxContextSize: 1_048_576,
      now
    });
    const bar = dom.window.document.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar, '接近触发线出下方提示行');
    assert.equal(bar.dataset.kind, 'compact_focused');
    assert.equal(bar.querySelector('.kcm-uc-inline-space').textContent, '', '可见区不显示上下文余短注');
    assert.ok(!bar.textContent.includes('上下文余'), bar.textContent);
    assert.ok(bar.title.includes('11.3k'), `同源接口 used=880000 优先于取整标签 999000 → title 余量 11.3k，实际 title=${bar.title}`);
    assert.equal(dom.window.document.querySelector('.toolbar-right [data-kcm-uc-owner]'), null);

    // 无接口快照时圆环标签兜底（modelMaxContextSize 空则用圆环 max 1_048_576，触发线 891290，ring used 880000 → 11.3k）
    widgets.update({
      sessionId: 's',
      mainSummary: { turns: {}, turnOrder: [], context: { lastCacheHitRatio: 0.99, lastRequestAt: now - 3 * 60_000, recentStepDeltas: [] } },
      nativeContext: null, liveRingUsage: { used: 880_000, max: 1_048_576 }, ringSampleAt: now,
      currentModelKind: 'subscription', currentModelAlias: 'kimi-code/k3.2-flash', modelMaxContextSize: null,
      now
    });
    const bar2 = dom.window.document.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar2);
    assert.equal(bar2.querySelector('.kcm-uc-inline-space').textContent, '');
    assert.ok(bar2.title.includes('11.3k'), `接口快照缺失时圆环实时读数兜底进 title，实际 title=${bar2.title}`);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('P0/P1/P2 看板集成：双榜 cwd 真实项目名、模型合并友好名、指标带 4 项、钱数集中右卡、图表刻度日期与今日标识', async () => {
  const dom = new JSDOM('<!doctype html><html><body><aside class="side"><div class="sidebar-actions"><button class="search">s</button></div></aside></body></html>', { url: 'http://localhost/sessions/session_x' });
  const readCwdSessions = [];
  const vmUpdates = [];
  const wmHash = 'wm_66666666-7777-8888-9999-000000000000';
  const series = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'].map((d, i) => ({
    day: d, b: [i * 1000, 5000, 0, 200], totalTokens: i * 1000 + 5200, effectiveTokens: i * 1000 + 200, costNano: 1_000_000 * i, requests: 3, hasData: true, models: []
  }));
  const summaryA = { turns: {}, turnOrder: [], context: { lastModelAlias: 'kimi-code/k3.2-flash', lastModelAliasAt: 10 }, daily: {} };
  const controller = {
    init: async () => {}, getActivationAt: () => 0, getMaxContextSize: () => 1_048_576,
    getModelKind: (m) => (m.startsWith('DeepSeek') ? 'priced' : 'subscription'),
    getModelLabel: (m) => (m.includes('k3.2-flash') ? 'K3.2 Flash' : 'deepseek-flash'),
    getModelBaseId: (m) => (m.includes('k3.2-flash') ? 'k3.2-flash' : 'deepseek-flash'),
    findAliasByModelLabel: () => 'kimi-code/k3.2-flash',
    getMainSummaryForSession: () => summaryA, getMainLiveTurn: () => null, getLoopControl: () => null,
    getMerged: () => ({
      todayKey: '2026-12-24', range: { fromDay: '2026-12-18', toDay: '2026-12-24' },
      rangeKpis: { b: [1000, 9000, 0, 500], effectiveTokens: 1500, costNano: 9_680_000_000, requests: 100, cacheHitPercent: 90 },
      prevRangeKpis: { b: [1, 1, 0, 1], requests: 5 }, allTimeKpis: {}, bucketTotals: [1000, 9000, 0, 500],
      dailySeries: series, hourlySeries: [],
      todayDeepseek: { costNano: 1_490_000_000, pricedTokens: 1000, calls: 5, cacheSavedNano: 50_000_000, peakCostNano: 10_000_000, offPeakCostNano: 20_000_000, models: [], unpricedCount: 0, unreadableCount: 0 },
      modelsTable: [
        { model: 'kimi-code/k3.2-flash', b: [100, 900, 0, 50], totalTokens: 1050, costNano: 0 },
        { model: 'Kimi For Coding/k3.2-flash', b: [50, 150, 0, 20], totalTokens: 220, costNano: 0 },
        { model: 'DeepSeek/deepseek-flash', b: [1000, 0, 0, 200], totalTokens: 1200, costNano: 968_000_000 }
      ],
      topSessions: { items: [{ sessionId: 'session_s1', shortId: 's1aaaa', cwdName: wmHash, costNano: 9e8, pricedTokens: 100, partial: false, groupNano: { mainTurn: 9e8, subagent: 0, background: 0 } }], totalSessions: 1, readSessions: 1, excludedCount: 0, failedSessions: 0 },
      topSubscriptionSessions: { items: [{ sessionId: 'session_s1', shortId: 's1aaaa', cwdName: wmHash, subTokens: 1000, subEffectiveTokens: 500, subB: [100, 900, 0, 0] }] }
    }),
    getSnapshot: () => ({ status: 'ready', progress: {}, failedCount: 0 }), getRecords: () => [],
    refreshDashboard: async () => ({}), refreshActiveSession: async () => {},
    startDashboardLoop() {}, stopDashboardLoop() {}, startTailLoop() {}, stopTailLoop() {}, setActiveSession() {}, notifyActivity() {}, destroy() {}
  };
  const store = { getMeta: async () => null, setMeta: async () => {} };
  const source = {
    readSessionCwd: async (sid) => { readCwdSessions.push(sid); return { cwdName: 'kimi-plugin-kit', createdAt: 1 }; },
    readContextSummary: async () => ({ tokens: { used: 500_000, max: 1_048_576 }, groups: [] })
  };
  const bridgeFeed = {
    getFocusedSessionId: () => 'session_x', getMainModelAlias: () => '',
    getSharedQuotaSnapshot: () => ({ kimiRows: [{ id: 'k', label: '主', fiveHourPct: 12, monthPct: 43 }], deepseek: { total: 290.87, granted: 0, paid: 290.87 } }),
    getQuotaSamples: () => [], getQuotaSamplesByChannel: () => ({}),
    subscribe: () => () => {}, dispose() {}
  };
  const entry = mountUsageCenterEntry({
    doc: dom.window.document, windowObj: dom.window, bridgeFeed, source, store, controller,
    getLocale: () => 'zh', housekeepingMs: 999_999,
    factories: {
      ensurePageStyles: () => {},
      createWidgets: () => ({ update() {}, setSettings: s => s, getSettings: () => ({}), dispose() {}, getStats: () => ({}) }),
      createView: () => ({
        mount() {}, update: (vm) => { vmUpdates.push(vm); },
        isSettingsOpen: () => false, focusQuota() {}, destroy() {}
      })
    }
  });
  const host = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(host);
  const realView = createUsageDashboardView({ doc: dom.window.document });
  try {
    await entry.ready;
    entry.open();
    await entry.whenSettled();
    await sleep(150);

    const renderLatest = () => {
      const vm = vmUpdates[vmUpdates.length - 1];
      realView.update({ ...vm, rangePreset: '7d', trendDays: 7, settings: { ...DEFAULT_UC_SETTINGS }, todayOverview: { ...vm.todayOverview, loading: false }, sharedQuota: bridgeFeed.getSharedQuotaSnapshot() });
      return vm;
    };
    realView.mount(host);
    const vmFirst = renderLatest();

    const top = host.querySelector('.kcm-uc-top-sessions');
    assert.ok(top);
    assert.doesNotMatch(top.textContent, /wm_[0-9a-f]/, '页面中绝不出现 wm_ 哈希目录名');
    assert.match(top.textContent, /kimi-plugin-kit/, '订阅榜显示真实项目名 kimi-plugin-kit');
    assert.ok(top.querySelectorAll('tbody tr td:last-child').length >= 1);

    top.querySelector('[data-top-tab="cost"]').click();
    assert.match(top.textContent, /kimi-plugin-kit/, '按量榜也显示真实项目名');
    assert.doesNotMatch(top.textContent, /wm_[0-9a-f]/);

    const models = host.querySelector('.kcm-uc-models-eff');
    const modelCells = [...models.querySelectorAll('tbody tr td:first-child')].map(td => td.textContent);
    assert.equal(modelCells.filter(t => t.includes('K3.2 Flash')).length, 1, `k3.2-flash 应合并为一行 K3.2 Flash，实际 ${JSON.stringify(modelCells)}`);
    assert.equal(models.querySelector('tbody tr td:first-child .kcm-uc-model-kind'), null, '模型名单元格不再重复挂类型小标签');

    assert.equal(host.querySelectorAll('.kcm-uc-stat-card').length, 4, '区间概览为 4 张统计卡');
    const todayDsText = host.querySelector('.kcm-uc-today-ds').textContent;
    const costStatText = host.querySelector('.kcm-uc-stat-card[data-stat="cost"]').textContent;
    assert.ok(todayDsText.includes('1.49'), `今日速览 DS 花费为今日 1.49：${todayDsText}`);
    assert.ok(costStatText.includes('9.68'), `区间按量卡显示所选区间 9.68 并标区间口径：${costStatText}`);

    const svg2 = host.querySelector('.kcm-uc-module[data-module-id="trendTokens"] svg');
    const yLabels = [...svg2.querySelectorAll('text')].filter(n => n.classList.contains('kcm-uc-y-tick')).map(n => n.textContent);
    assert.ok(yLabels.length >= 3 && yLabels.some(t => t !== '0'), `Y 轴应有数值刻度标签，实际 ${JSON.stringify(yLabels)}`);
    const xTexts = [...svg2.querySelectorAll('text')].map(n => n.textContent).join(' ');
    assert.ok(xTexts.includes('12-19') || xTexts.includes('12-20'), `横轴应包含中间日期，实际 ${xTexts}`);
    const bars = [...svg2.querySelectorAll('.kcm-uc-bar')];
    assert.equal(bars.length, 7);
    assert.ok(bars[bars.length - 1].classList.contains('is-today'), '最后一根（今天）带 is-today 标识区分未完结日');

    assert.ok(readCwdSessions.includes('session_s1'), '异步读取了该会话 state.json cwd');
    void vmFirst;
  } finally {
    realView.destroy();
    entry.teardown();
    dom.window.close();
  }
});

test('P1 打开看板后 Tab 焦点留在看板内部不穿透到底层侧栏按钮', async () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <aside class="side"><div class="sidebar-actions"><button class="search">搜索</button></div></aside>
    <main><button id="bg-btn">背景按钮</button></main>
  </body></html>`, { url: 'http://localhost/sessions/s1' });
  const doc = dom.window.document;
  const win = dom.window;
  const bgBtn = doc.getElementById('bg-btn');
  bgBtn.focus();
  const controller = {
    init: async () => {}, getActivationAt: () => 0, getMaxContextSize: () => null,
    getMainSummaryForSession: () => null, getMerged: () => ({ modelsTable: [], topSessions: { items: [] } }),
    getSnapshot: () => ({ status: 'ready', progress: {} }), getRecords: () => [],
    refreshDashboard: async () => ({}), refreshActiveSession: async () => {},
    startDashboardLoop() {}, stopDashboardLoop() {}, startTailLoop() {}, stopTailLoop() {}, setActiveSession() {}, notifyActivity() {}, destroy() {}
  };
  const store = { getMeta: async () => null, setMeta: async () => {} };
  const source = { readSessionCwd: async () => null };
  const bridgeFeed = {
    getFocusedSessionId: () => 's1', getSharedQuotaSnapshot: () => ({ kimiRows: [], deepseek: null }),
    subscribe: () => () => {}, dispose() {}
  };
  const viewMock = { mount() {}, update() {}, isSettingsOpen: () => false, focusQuota() {}, destroy() {} };
  const entry = mountUsageCenterEntry({
    doc, windowObj: win, bridgeFeed, source, store, controller, getLocale: () => 'zh', housekeepingMs: 999_999,
    factories: {
      ensurePageStyles: () => {},
      createWidgets: () => ({ update() {}, setSettings: s => s, getSettings: () => ({}), dispose() {}, getStats: () => ({}) }),
      createView: () => viewMock
    }
  });
  try {
    entry.open();
    await entry.whenSettled();
    bgBtn.focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    const overlay = doc.getElementById('kcm-uc-overlay');
    assert.ok(overlay && overlay.contains(doc.activeElement), `Tab 后焦点必须在看板内部，实际 activeElement=${doc.activeElement?.outerHTML}`);
  } finally {
    entry.teardown();
    dom.window.close();
  }
});

test('P1 刷新按钮使用内联 SVG 线条图标而非 Unicode 文本字符', () => {
  const dom = new JSDOM('<!doctype html><body><div id="h"></div></body>', { url: 'http://localhost/' });
  const view = createUsageDashboardView({ doc: dom.window.document });
  view.mount(dom.window.document.querySelector('#h'));
  view.update({
    status: 'ready', trendDays: 7, rangePreset: '7d', settings: { ...DEFAULT_UC_SETTINGS },
    sharedQuota: { kimiRows: [], deepseek: { total: 10 } },
    merged: { modelsTable: [], topSessions: { items: [] }, topSubscriptionSessions: { items: [] } }
  });
  const doc = dom.window.document;
  assert.ok(doc.querySelector('.kcm-uc-refresh svg'), '顶栏刷新按钮内嵌 SVG');
  assert.ok(doc.querySelector('.kcm-uc-balance-refresh svg'), '余额刷新按钮内嵌 SVG');
  view.destroy();
  dom.window.close();
});
