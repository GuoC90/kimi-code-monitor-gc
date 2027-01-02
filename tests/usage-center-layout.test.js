import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createUsageDashboardView } from '../src/usage-center/page-view.js';
import { PAGE_STYLES } from '../src/usage-center/page-styles.js';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';
import { messagesZh, messagesEn } from '../src/usage-center/messages.js';
import { mountUsageCenterEntry } from '../src/usage-center/entry.js';
import {
  UC_LAYOUT_KEY,
  FIXED_MODULE_IDS,
  DEFAULT_MODULE_SPANS,
  defaultModuleOrder,
  defaultSpanOf,
  normalizeLayoutConfig,
  reorderVisibleOrder,
  hideModule,
  showModule,
  setModuleSpan,
  resetLayoutConfig,
  resolveSpan,
  readLayoutConfig,
  writeLayoutConfig
} from '../src/usage-center/layout-config.js';

function sum(b) { return b.reduce((a, v) => a + v, 0); }

function makeModel(overrides = {}) {
  const b = [20000, 80000, 2000, 4000];
  const ds = Array.from({ length: 10 }, (_, i) => {
    const day = `2026-12-${String(11 + i).padStart(2, '0')}`;
    return {
      day, b, totalTokens: sum(b), effectiveTokens: b[0] + b[2] + b[3], costNano: 500_000_000, requests: 4,
      models: [{ model: 'kimi-code/k3.2-flash', label: 'K3.2 Flash', totalTokens: sum(b), b }]
    };
  });
  return {
    status: 'ready',
    lastRefreshAt: Date.now(),
    progress: { doneFiles: 1, totalFiles: 1 },
    rangePreset: '7d',
    trendDays: 7,
    activeChannelId: 'ch2',
    settings: { ...DEFAULT_UC_SETTINGS },
    sharedQuota: {
      kimiRows: [
        { id: 'ch1', label: '主账号', fiveHourPct: 32, monthPct: 40, fiveHourResetMs: Date.now() + 3600_000, monthResetMs: Date.now() + 10 * 86400_000 },
        { id: 'ch2', label: '二号账号', fiveHourPct: 66, monthPct: 72, fiveHourResetMs: Date.now() + 3600_000, monthResetMs: Date.now() + 10 * 86400_000 }
      ],
      deepseek: { total: 294.42, granted: 10, paid: 284.42 }
    },
    quotaSamplesByChannel: { ch1: [{ t: 1, pct: 10 }, { t: 2, pct: 32 }], ch2: [{ t: 1, pct: 60 }, { t: 2, pct: 66 }] },
    todayOverview: { dayKey: '2026-12-20', totalTokens: 999999, newTokens: 11111, cacheRead: 988888, uncachedInput: 10000, cacheWrite: 0, cacheHitPercent: 98.8, dsCostNano: 3_100_000_000, dsCalls: 3 },
    heatmapOverview: {
      dayCount: 140, startKey: '2026-08-03', endKey: '2026-12-20',
      dailyInput: { '2026-12-20': { input: 900, output: 100 } },
      activeDays: 42, totalTokens: 12345678, activeDailyAvgTokens: 293944, mainSessionTokens: 11000000, subagentTokens: 1345678,
      peakDay: '2026-12-18', peakTokens: 500000
    },
    merged: {
      todayKey: '2026-12-20',
      range: { fromDay: '2026-12-14', toDay: '2026-12-20' },
      rangeKpis: { b, totalTokens: sum(b), effectiveTokens: b[0] + b[2] + b[3], requests: 120, cacheHitPercent: 80, costNano: 12_000_000_000, cacheSavedNano: 3_400_000_000 },
      prevRangeKpis: { b: [10000, 40000, 1000, 2000], totalTokens: 53000, effectiveTokens: 13000, requests: 60, cacheHitPercent: 78, costNano: 8_000_000_000 },
      allTimeKpis: { b: [999999, 999999, 999999, 999999], cacheSavedNano: 9_000_000_000 },
      dailySeries: ds,
      hourlySeries: Array.from({ length: 24 }, (_, h) => ({ hour: h, b: h === 20 ? [100, 200, 0, 50] : [10, 20, 0, 5], costNano: 1000, requests: 2 })),
      modelsTable: [],
      modelGroups: [
        { model: 'mA', label: '模型A', kind: 'subscription', b: [500, 9500, 0, 500], totalTokens: 10500, costNano: 0 },
        { model: 'mB', label: '模型B', kind: 'priced', b: [4000, 100, 0, 900], totalTokens: 5000, costNano: 8_800_000_000 }
      ],
      scopeTable: { turnMain: 80, turnSub: 30, session: 5, prediction: 5, unassigned: 0 },
      topSubscriptionSessions: {
        items: [
          { sessionId: 'session_s1', shortId: 's1', cwdName: 'projA', sessionTitle: '会话甲', subTokens: 8000, subEffectiveTokens: 2000, subB: [1000, 6000, 0, 1000] }
        ]
      },
      topSessions: {
        items: [
          { sessionId: 'session_c1', shortId: 'c1', cwdName: 'projC', sessionTitle: '付费会话', costNano: 9_000_000_000, pricedTokens: 5000, partial: false, groupNano: { mainTurn: 5_000_000_000, subagent: 3_000_000_000, background: 1_000_000_000 } }
        ],
        totalSessions: 1, readSessions: 1, excludedCount: 0, failedSessions: 0
      },
      ...overrides.merged
    },
    ...overrides
  };
}

function mountView(modelOverrides = {}, options = {}) {
  const dom = options.dom || new JSDOM('<!doctype html><html><head></head><body><div id="host"></div></body></html>', { url: 'https://example.test/' });
  const doc = dom.window.document;
  const calls = { refreshQuota: 0 };
  const view = createUsageDashboardView({
    doc,
    getLocale: () => 'zh',
    callbacks: { onRefreshQuota: () => { calls.refreshQuota += 1; } }
  });
  view.mount(doc.getElementById('host'));
  const model = makeModel(modelOverrides);
  view.update(model);
  return { dom, doc, view, model, calls };
}

const EXPECTED_DEFAULT_IDS = [
  'quota:ch1', 'quota:ch2', 'today',
  'statTotal', 'statInput', 'statCacheHit', 'statCost',
  'buckets', 'scope', 'trendTokens', 'trendCost', 'trendHourly',
  'heatmap', 'rangeSummary', 'models', 'sessions', 'details'
];

function moduleIds(doc) {
  return [...doc.querySelector('.kcm-uc-modules').children]
    .filter((el) => el.classList.contains('kcm-uc-module'))
    .map((el) => el.dataset.moduleId);
}

test('layout-config：默认顺序、默认宽度与 quota 动态模块 id', () => {
  assert.deepEqual(defaultModuleOrder([]), ['quota:empty', ...FIXED_MODULE_IDS]);
  assert.deepEqual(defaultModuleOrder(['ch1', 'ch2']), ['quota:ch1', 'quota:ch2', ...FIXED_MODULE_IDS]);
  assert.equal(defaultSpanOf('quota:ch1'), 6);
  assert.equal(defaultSpanOf('quota:empty'), 12);
  assert.equal(defaultSpanOf('statTotal'), 3);
  assert.equal(defaultSpanOf('heatmap'), 7);
  assert.equal(defaultSpanOf('rangeSummary'), 5);
  assert.equal(defaultSpanOf('models'), 12);
  assert.equal(defaultSpanOf('unknown'), 12);
  assert.equal(DEFAULT_MODULE_SPANS.statTotal, 3);
  assert.equal(resolveSpan('statTotal', 'default'), 3);
  assert.equal(resolveSpan('statTotal', 'half'), 6);
  assert.equal(resolveSpan('statTotal', 'full'), 12);
  assert.equal(resolveSpan('quota:ch1', 'default'), 6);
});

test('layout-config：归一化过滤非法字段、补齐缺失模块并保留 quota 历史项', () => {
  const normalized = normalizeLayoutConfig({
    version: 99,
    order: ['models', 'today', 'models', 'bogus', 'quota:gone'],
    hidden: ['today', 'today', 'bogus', 123],
    spans: { statTotal: 'half', models: 'full', today: 'invalid', bogus: 'half', 'quota:gone': 'half' }
  }, { quotaIds: ['ch1', 'ch2'] });
  assert.equal(normalized.version, 1);
  assert.equal(new Set(normalized.order).size, normalized.order.length, 'order 无重复');
  assert.ok(!normalized.order.includes('bogus'));
  for (const id of [...FIXED_MODULE_IDS, 'quota:ch1', 'quota:ch2', 'quota:gone']) {
    assert.ok(normalized.order.includes(id), `补齐 ${id}`);
  }
  assert.deepEqual(normalized.hidden, ['today']);
  assert.deepEqual(normalized.spans, { statTotal: 'half', models: 'full', 'quota:gone': 'half' });
  assert.ok(normalized.order.indexOf('quota:ch1') < normalized.order.indexOf('quota:ch2'), '新 quota 按传入顺序插在前面');

  const fallback = normalizeLayoutConfig(null, { quotaIds: ['ch1'] });
  assert.deepEqual(fallback, { version: 1, order: defaultModuleOrder(['ch1']), hidden: [], spans: {} });
  assert.deepEqual(normalizeLayoutConfig('broken', { quotaIds: [] }), resetLayoutConfig());
  const withRows = normalizeLayoutConfig({ order: ['quota:empty', 'today'], hidden: ['quota:empty'] }, { quotaIds: ['ch1'] });
  assert.ok(!withRows.order.includes('quota:empty'), '有渠道行时清理占位 quota:empty');
  assert.ok(!withRows.hidden.includes('quota:empty'));
});

test('layout-config：隐藏保留相对位置、显示恢复、宽度切换与持久化容错', () => {
  let cfg = resetLayoutConfig({ quotaIds: ['ch1', 'ch2'] });
  cfg = hideModule(cfg, 'statInput');
  cfg = hideModule(cfg, 'statCost');
  assert.deepEqual(cfg.hidden, ['statInput', 'statCost']);
  const visible = cfg.order.filter((id) => !cfg.hidden.includes(id));
  const reversed = [...visible].reverse();
  const reordered = reorderVisibleOrder(cfg.order, cfg.hidden, reversed);
  assert.deepEqual(reordered.filter((id) => !cfg.hidden.includes(id)), reversed, '可见模块按新顺序排列');
  assert.equal(reordered[cfg.order.indexOf('statInput')], 'statInput', '隐藏模块保留原 order 槽位');
  assert.equal(reordered[cfg.order.indexOf('statCost')], 'statCost');
  assert.deepEqual(reorderVisibleOrder(['today', 'quota:gone', 'models'], [], ['models', 'today']), ['models', 'quota:gone', 'today'], '不在当前网格中的模块保留原槽位');

  cfg = { ...cfg, order: reordered };
  cfg = setModuleSpan(cfg, 'statTotal', 'half');
  assert.equal(cfg.spans.statTotal, 'half');
  assert.equal(resolveSpan('statTotal', cfg.spans.statTotal), 6);
  cfg = setModuleSpan(cfg, 'statTotal', 'default');
  assert.ok(!('statTotal' in cfg.spans));
  cfg = showModule(cfg, 'statInput');
  assert.deepEqual(cfg.hidden, ['statCost']);
  cfg = hideModule(cfg, 'not-a-module');
  assert.deepEqual(cfg.hidden, ['statCost']);

  const store = new Map();
  const fakeStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, v); } };
  writeLayoutConfig(fakeStorage, cfg);
  assert.ok(store.has(UC_LAYOUT_KEY));
  assert.deepEqual(readLayoutConfig(fakeStorage, { quotaIds: ['ch1', 'ch2'] }), cfg);
  assert.deepEqual(readLayoutConfig({ getItem: () => '{bad json' }, { quotaIds: [] }), resetLayoutConfig());
  assert.deepEqual(readLayoutConfig(null, { quotaIds: [] }), resetLayoutConfig());
});

test('视图：卡片级模块默认顺序、默认 12 栏宽度与固定联动控件条', () => {
  const { dom, doc, view } = mountView();
  try {
    assert.deepEqual(moduleIds(doc), EXPECTED_DEFAULT_IDS);
    assert.equal(doc.querySelector('.kcm-uc-anchor-bar'), null, '旧锚点栏被联动控件条取代');
    const bar = doc.querySelector('.kcm-uc-control-bar');
    assert.ok(bar, '固定联动控件条存在');
    assert.equal(bar.querySelector('.kcm-uc-range-title')?.textContent, '近 7 天概览');
    assert.ok(bar.querySelector('.kcm-uc-basis-seg [data-basis="fresh"]'), '新处理/含重读在控件条');
    assert.equal(bar.querySelectorAll('.kcm-uc-trend-btn').length, 2, '7天/15天在控件条');
    assert.ok(bar.querySelector('.kcm-uc-trend-total'), '趋势窗口合计在控件条');
    assert.ok(bar.querySelector('.kcm-uc-quota-refresh'), '刷新额度在控件条');
    assert.ok(bar.querySelector('.kcm-uc-source-tag').textContent.includes('官方读数'));
    assert.ok(doc.querySelector('.kcm-uc-layout-toggle'), '顶栏自定义布局按钮存在');
    assert.equal(doc.querySelector('.kcm-uc-layout-toggle').textContent, '自定义布局');

    const spans = {
      'quota:ch1': '6', today: '12', statTotal: '3', statInput: '3', statCacheHit: '3', statCost: '3',
      buckets: '12', scope: '12', trendTokens: '4', trendCost: '4', trendHourly: '4',
      heatmap: '7', rangeSummary: '5', models: '12', sessions: '12', details: '12'
    };
    for (const [id, span] of Object.entries(spans)) {
      const el = doc.querySelector(`.kcm-uc-module[data-module-id="${id}"]`);
      assert.ok(el, `模块 ${id} 存在`);
      assert.equal(el.style.getPropertyValue('--kcm-span'), span, `${id} 默认跨度 ${span}`);
      assert.equal(el.dataset.span, Number(span) <= 6 ? 'half' : 'full');
    }
    assert.equal(doc.querySelectorAll('.kcm-uc-stat-card').length, 4);
    assert.equal(doc.querySelectorAll('.kcm-uc-trend-card svg').length, 3);
    assert.ok(doc.querySelector('[data-module-id="today"] .kcm-uc-today-strip'));
    assert.ok(doc.querySelector('[data-module-id="today"] .kcm-uc-module-head'), '今日速览标题移入卡片');
    assert.ok(doc.querySelector('[data-module-id="quota:ch1"] .kcm-uc-channel-card'));
    assert.ok(doc.querySelector('[data-module-id="heatmap"] .kcm-uc-heatmap-card'));
    assert.ok(doc.querySelector('[data-module-id="rangeSummary"] .kcm-uc-range-summary-card'));
    assert.ok(doc.querySelector('[data-module-id="models"] .kcm-uc-models-eff'));
    assert.ok(doc.querySelector('[data-module-id="sessions"] .kcm-uc-top-sessions'));
    assert.ok(doc.querySelector('[data-module-id="details"] .kcm-uc-details'));
    assert.ok(doc.querySelector('.kcm-uc-module .kcm-uc-module-badge'), '每个模块带 ≡ 角标');
    assert.equal(doc.querySelector('.kcm-uc-layout-editbar').hidden, true);
  } finally { view.destroy(); dom.window.close(); }
});

test('视图：自定义布局编辑态、≡ 菜单切换宽度/隐藏/显示并持久化', () => {
  let ctx = mountView();
  const dom = ctx.dom; const doc = ctx.doc;
  try {
    const root = doc.querySelector('.kcm-uc-root');
    const toggle = doc.querySelector('.kcm-uc-layout-toggle');
    toggle.click();
    assert.ok(root.classList.contains('is-layout-editing'));
    assert.equal(toggle.textContent, '完成');
    assert.equal(doc.querySelector('.kcm-uc-layout-editbar').hidden, false);
    assert.ok(doc.querySelector('.kcm-uc-layout-reset'));
    assert.ok(doc.querySelector('.kcm-uc-hidden-tray'));

    const stat = doc.querySelector('.kcm-uc-module[data-module-id="statTotal"]');
    stat.querySelector('.kcm-uc-module-badge').click();
    let menu = stat.querySelector('.kcm-uc-module-menu');
    assert.ok(menu && menu.hidden === false, '点 ≡ 打开模块菜单');
    assert.equal(menu.querySelectorAll('[data-layout-action="span"]').length, 3);
    assert.equal(menu.querySelector('[data-layout-action="span"][data-value="default"]').getAttribute('aria-pressed'), 'true');
    menu.querySelector('[data-layout-action="span"][data-value="half"]').click();
    assert.equal(stat.style.getPropertyValue('--kcm-span'), '6');
    assert.equal(stat.dataset.span, 'half');
    assert.equal(JSON.parse(dom.window.localStorage.getItem(UC_LAYOUT_KEY)).spans.statTotal, 'half');
    assert.equal(stat.querySelector('.kcm-uc-module-menu').hidden, true, '选完关闭菜单');

    stat.querySelector('.kcm-uc-module-badge').click();
    menu = stat.querySelector('.kcm-uc-module-menu');
    menu.querySelector('[data-layout-action="hide"]').click();
    assert.equal(stat.hidden, true, '隐藏模块从网格移除');
    const trayItem = doc.querySelector(`.kcm-uc-hidden-tray [data-hidden-module-id="statTotal"]`);
    assert.ok(trayItem, '已隐藏模块列表中可见');
    trayItem.querySelector('[data-layout-action="show"]').click();
    assert.equal(stat.hidden, false, '点显示恢复');
    assert.equal(moduleIds(doc).indexOf('statTotal'), EXPECTED_DEFAULT_IDS.indexOf('statTotal'), '恢复回原相对位置');

    // 修改宽度并隐藏，再退出/重挂载验证持久化
    const inputMod = doc.querySelector('.kcm-uc-module[data-module-id="statInput"]');
    inputMod.querySelector('.kcm-uc-module-badge').click();
    inputMod.querySelector('.kcm-uc-module-menu [data-layout-action="span"][data-value="full"]').click();
    const modelsMod = doc.querySelector('.kcm-uc-module[data-module-id="models"]');
    modelsMod.querySelector('.kcm-uc-module-badge').click();
    modelsMod.querySelector('.kcm-uc-module-menu [data-layout-action="hide"]').click();
    toggle.click();
    assert.ok(!root.classList.contains('is-layout-editing'));
    assert.equal(toggle.textContent, '自定义布局');

    ctx.view.destroy();
    const next = mountView({}, { dom });
    try {
      const doc2 = next.doc;
      assert.equal(doc2.querySelector('.kcm-uc-module[data-module-id="statInput"]').style.getPropertyValue('--kcm-span'), '12', '重挂载后宽度保持');
      assert.equal(doc2.querySelector('.kcm-uc-module[data-module-id="models"]').hidden, true, '重挂载后隐藏保持');
      assert.deepEqual(moduleIds(doc2), EXPECTED_DEFAULT_IDS.filter((id) => id !== 'models'), '重挂载后可见顺序保持');
      // 恢复默认布局
      doc2.querySelector('.kcm-uc-layout-toggle').click();
      doc2.querySelector('.kcm-uc-layout-reset').click();
      assert.deepEqual(moduleIds(doc2), EXPECTED_DEFAULT_IDS, '恢复默认顺序');
      assert.equal(doc2.querySelector('.kcm-uc-module[data-module-id="statInput"]').style.getPropertyValue('--kcm-span'), '3');
      assert.equal(doc2.querySelector('.kcm-uc-module[data-module-id="models"]').hidden, false);
      assert.deepEqual(JSON.parse(dom.window.localStorage.getItem(UC_LAYOUT_KEY)), resetLayoutConfig({ quotaIds: ['ch1', 'ch2'] }));
    } finally { next.view.destroy(); }
  } finally {
    if (ctx.view) ctx.view.destroy();
    dom.window.close();
  }
});

test('视图：编辑态拖拽重排并持久化，交互元素不触发拖拽', () => {
  const { dom, doc, view } = mountView();
  try {
    doc.querySelector('.kcm-uc-layout-toggle').click();
    const grid = doc.querySelector('.kcm-uc-modules');
    const visible = () => [...grid.children].filter((el) => el.classList.contains('kcm-uc-module') && el.dataset.moduleId);
    for (const mod of visible()) {
      mod.getBoundingClientRect = () => {
        const idx = visible().indexOf(mod);
        const top = idx * 100;
        return { left: 0, right: 600, top, bottom: top + 80, width: 600, height: 80, x: 0, y: top };
      };
    }
    const ev = (type, x, y) => new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
    const from = doc.querySelector('.kcm-uc-module[data-module-id="statInput"]');
    from.dispatchEvent(ev('pointerdown', 500, 520));
    doc.dispatchEvent(ev('pointermove', 500, 420));
    assert.ok(from.classList.contains('is-dragging'), '移动超过 5px 进入拖拽');
    doc.dispatchEvent(ev('pointerup', 300, 10));
    assert.ok(!from.classList.contains('is-dragging'));
    assert.equal(moduleIds(doc)[0], 'statInput', '拖到顶部后排在首位');
    assert.equal(JSON.parse(dom.window.localStorage.getItem(UC_LAYOUT_KEY)).order[0], 'statInput', '拖拽顺序已持久化');

    const btn = doc.querySelector('.kcm-uc-module[data-module-id="models"] .kcm-uc-module-badge');
    btn.dispatchEvent(ev('pointerdown', 10, 10));
    assert.ok(!btn.closest('.kcm-uc-module').classList.contains('is-dragging'), '点 ≡ 角标不进入拖拽');
  } finally { view.destroy(); dom.window.close(); }
});

test('视图：布局配置损坏回退默认、quota 动态增删保留既有布局与宽度、Esc 退出编辑', () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="host"></div></body></html>', { url: 'https://example.test/' });
  dom.window.localStorage.setItem(UC_LAYOUT_KEY, '{bad json');
  const ctx = mountView({}, { dom });
  try {
    const { doc, view } = ctx;
    assert.deepEqual(moduleIds(doc), EXPECTED_DEFAULT_IDS, '损坏配置回退默认');
    doc.querySelector('.kcm-uc-layout-toggle').click();
    const heat = doc.querySelector('.kcm-uc-module[data-module-id="heatmap"]');
    heat.querySelector('.kcm-uc-module-badge').click();
    heat.querySelector('.kcm-uc-module-menu [data-layout-action="span"][data-value="full"]').click();
    const ch2Mod = doc.querySelector('.kcm-uc-module[data-module-id="quota:ch2"]');
    ch2Mod.querySelector('.kcm-uc-module-badge').click();
    ch2Mod.querySelector('.kcm-uc-module-menu [data-layout-action="span"][data-value="full"]').click();
    assert.equal(ch2Mod.style.getPropertyValue('--kcm-span'), '12', 'ch2 预先改为整宽');
    const orderBefore = moduleIds(doc);
    // 渠道账号从 ch1/ch2 变为 ch2/ch3：保留 ch2 宽度/顺序，新增 ch3，移除 ch1
    view.update(makeModel({
      sharedQuota: {
        kimiRows: [
          { id: 'ch2', label: '二号账号', fiveHourPct: 66, monthPct: 72, fiveHourResetMs: Date.now() + 3600_000, monthResetMs: Date.now() + 10 * 86400_000 },
          { id: 'ch3', label: '三号账号', fiveHourPct: 20, monthPct: 30, fiveHourResetMs: Date.now() + 3600_000, monthResetMs: Date.now() + 10 * 86400_000 }
        ],
        deepseek: { total: 294.42, granted: 10, paid: 284.42 }
      }
    }));
    const ids = moduleIds(doc);
    assert.ok(!ids.includes('quota:ch1'));
    assert.deepEqual(ids, ['quota:ch2', 'quota:ch3', ...FIXED_MODULE_IDS], 'ch2 保留宽度与相对顺序，ch3 插在其后，ch1 移除');
    assert.equal(ch2Mod.style.getPropertyValue('--kcm-span'), '12', 'ch2 数据刷新不丢宽度');
    assert.equal(doc.querySelector('.kcm-uc-module[data-module-id="quota:ch3"]').style.getPropertyValue('--kcm-span'), '6', '新渠道 ch3 使用默认宽度');
    assert.equal(doc.querySelector('.kcm-uc-module[data-module-id="heatmap"]').style.getPropertyValue('--kcm-span'), '12', 'heatmap 刷新不丢宽度');
    assert.equal(JSON.parse(dom.window.localStorage.getItem(UC_LAYOUT_KEY)).spans['quota:ch2'], 'full', 'ch2 宽度已持久化');
    assert.deepEqual(orderBefore.filter((id) => !id.startsWith('quota:')), ids.filter((id) => !id.startsWith('quota:')), '固定模块相对顺序不变');
    assert.ok(doc.querySelector('.kcm-uc-root').classList.contains('is-layout-editing'), 'update 不退出编辑态');
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(!doc.querySelector('.kcm-uc-root').classList.contains('is-layout-editing'), 'Esc 退出编辑');
  } finally { ctx.view.destroy(); dom.window.close(); }
});

test('视图：pointer capture 桩（pointerId）与鼠标事件回退均可拖拽，取消/销毁成对释放', () => {
  const { dom, doc, view } = mountView();
  try {
    doc.querySelector('.kcm-uc-layout-toggle').click();
    const grid = doc.querySelector('.kcm-uc-modules');
    const visible = () => [...grid.children].filter((el) => el.classList.contains('kcm-uc-module') && el.dataset.moduleId);
    for (const mod of visible()) {
      mod.getBoundingClientRect = () => {
        const idx = visible().indexOf(mod);
        const top = idx * 100;
        return { left: 0, right: 600, top, bottom: top + 80, width: 600, height: 80, x: 0, y: top };
      };
    }
    const makeEv = (type, x, y, pointerId) => {
      const e = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
      if (pointerId !== undefined) Object.defineProperty(e, 'pointerId', { value: pointerId });
      return e;
    };
    const from = doc.querySelector('.kcm-uc-module[data-module-id="statInput"]');
    const captured = [];
    const released = [];
    from.setPointerCapture = (id) => captured.push(id);
    from.releasePointerCapture = (id) => released.push(id);
    from.dispatchEvent(makeEv('pointerdown', 500, 420, 7));
    assert.deepEqual(captured, [7], 'pointerdown 带 pointerId 时调用 setPointerCapture');
    doc.dispatchEvent(makeEv('pointermove', 500, 100, 8));
    assert.ok(!from.classList.contains('is-dragging'), '不匹配 pointerId 的 pointermove 被忽略');
    doc.dispatchEvent(makeEv('pointermove', 500, 420, 7));
    doc.dispatchEvent(makeEv('pointermove', 300, 10, 7));
    assert.ok(from.classList.contains('is-dragging'), '匹配 pointerId 后进入拖拽');
    const other = doc.querySelector('.kcm-uc-module[data-module-id="statCost"]');
    const otherCaptured = [];
    other.setPointerCapture = (id) => otherCaptured.push(id);
    other.dispatchEvent(makeEv('pointerdown', 500, 600, 8));
    assert.deepEqual(otherCaptured, [], '拖拽进行中忽略新的 pointerdown');
    doc.dispatchEvent(makeEv('pointerup', 10, 10, 8));
    assert.ok(from.classList.contains('is-dragging'), '不匹配 pointerId 的 pointerup 被忽略');
    doc.dispatchEvent(makeEv('pointerup', 300, 10, 7));
    assert.deepEqual(released, [7], 'pointerup 释放 pointer capture');
    assert.equal(moduleIds(doc)[0], 'statInput');

    const from2 = doc.querySelector('.kcm-uc-module[data-module-id="statCost"]');
    const idxCost = moduleIds(doc).indexOf('statCost');
    from2.dispatchEvent(makeEv('mousedown', 500, idxCost * 100 + 40));
    doc.dispatchEvent(makeEv('mousemove', 500, idxCost * 100 - 30));
    doc.dispatchEvent(makeEv('mousemove', 300, 10));
    assert.ok(from2.classList.contains('is-dragging'), 'mousedown 回退进入拖拽');
    doc.dispatchEvent(makeEv('mouseup', 300, 10));
    assert.equal(moduleIds(doc)[0], 'statCost', '鼠标事件回退完成落位');

    const from3 = doc.querySelector('.kcm-uc-module[data-module-id="models"]');
    const rel3 = [];
    from3.setPointerCapture = () => {};
    from3.releasePointerCapture = (id) => rel3.push(id);
    from3.dispatchEvent(makeEv('pointerdown', 10, 10, 9));
    doc.dispatchEvent(makeEv('pointermove', 10, 200, 9));
    doc.dispatchEvent(makeEv('pointercancel', 10, 200, 10));
    assert.deepEqual(rel3, [], '不匹配 pointerId 的 pointercancel 被忽略');
    assert.ok(from3.classList.contains('is-dragging'), '错误 pointercancel 不中断当前拖拽');
    doc.dispatchEvent(makeEv('pointercancel', 10, 200, 9));
    assert.deepEqual(rel3, [9], 'pointercancel 释放 pointer capture');
    assert.equal(moduleIds(doc)[0], 'statCost', 'pointercancel 不改变顺序');

    const from4 = doc.querySelector('.kcm-uc-module[data-module-id="sessions"]');
    const rel4 = [];
    from4.setPointerCapture = () => {};
    from4.releasePointerCapture = (id) => rel4.push(id);
    from4.dispatchEvent(makeEv('pointerdown', 10, 10, 11));
    doc.dispatchEvent(makeEv('pointermove', 10, 30, 11));
    view.destroy();
    assert.deepEqual(rel4, [11], 'destroy 释放进行中的 pointer capture');
  } finally { view.destroy(); dom.window.close(); }
});

test('视图：渠道消失与 scope 无数据期间拖拽，模块保留原槽位且恢复后不写用户隐藏', () => {
  const { dom, doc, view } = mountView();
  try {
    const base = makeModel();
    doc.querySelector('.kcm-uc-layout-toggle').click();
    view.update({
      ...base,
      sharedQuota: { kimiRows: [base.sharedQuota.kimiRows[1]], deepseek: base.sharedQuota.deepseek },
      merged: { ...base.merged, scopeTable: { turnMain: 0, turnSub: 0, session: 0, prediction: 0, unassigned: 0 } }
    });
    const grid = doc.querySelector('.kcm-uc-modules');
    assert.ok(!moduleIds(doc).includes('quota:ch1'), '消失渠道模块不在网格');
    assert.ok(!moduleIds(doc).includes('scope'), '无调用数据时 scope 自动停放');
    assert.ok(doc.querySelector('.kcm-uc-root').classList.contains('is-layout-editing'));
    const visible = () => [...grid.children].filter((el) => el.classList.contains('kcm-uc-module') && el.dataset.moduleId);
    for (const mod of visible()) {
      mod.getBoundingClientRect = () => {
        const idx = visible().indexOf(mod);
        const top = idx * 100;
        return { left: 0, right: 600, top, bottom: top + 80, width: 600, height: 80, x: 0, y: top };
      };
    }
    const ev = (type, x, y) => new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
    const today = doc.querySelector('.kcm-uc-module[data-module-id="today"]');
    today.dispatchEvent(ev('pointerdown', 300, 140));
    doc.dispatchEvent(ev('pointermove', 300, 10));
    doc.dispatchEvent(ev('pointerup', 300, 10));
    assert.equal(moduleIds(doc)[0], 'today');
    const expectedOrder = [
      'quota:ch1', 'today', 'quota:ch2', 'statTotal', 'statInput', 'statCacheHit', 'statCost',
      'buckets', 'scope', 'trendTokens', 'trendCost', 'trendHourly',
      'heatmap', 'rangeSummary', 'models', 'sessions', 'details'
    ];
    const stored = JSON.parse(dom.window.localStorage.getItem(UC_LAYOUT_KEY));
    assert.deepEqual(stored.order, expectedOrder, '缺失模块保留原槽位不被移动');
    assert.deepEqual(stored.hidden, [], 'scope 自动隐藏不写入用户 hidden');
    view.update(base);
    assert.deepEqual(moduleIds(doc), expectedOrder, '渠道与 scope 恢复后回到原相对位置');
    assert.ok(doc.querySelector('.kcm-uc-module[data-module-id="quota:ch1"]'));
    assert.ok(doc.querySelector('.kcm-uc-module[data-module-id="scope"]:not([hidden])'));
  } finally { view.destroy(); dom.window.close(); }
});

test('视图：同布局 update 不移动模块节点，pointercancel 取消拖拽不提交顺序', async () => {
  const { dom, doc, view } = mountView();
  try {
    const grid = doc.querySelector('.kcm-uc-modules');
    const before = [...grid.children];
    let mutations = 0;
    const observer = new dom.window.MutationObserver((records) => { mutations += records.length; });
    observer.observe(grid, { childList: true });
    view.update(makeModel());
    await Promise.resolve();
    observer.disconnect();
    assert.equal(mutations, 0, '同布局 update 不移动模块节点');
    assert.deepEqual([...grid.children], before, '模块节点与顺序保持不变');

    doc.querySelector('.kcm-uc-layout-toggle').click();
    const from = doc.querySelector('.kcm-uc-module[data-module-id="statInput"]');
    for (const mod of [...grid.children]) {
      mod.getBoundingClientRect = () => {
        const idx = [...grid.children].indexOf(mod);
        const top = idx * 100;
        return { left: 0, right: 600, top, bottom: top + 80, width: 600, height: 80, x: 0, y: top };
      };
    }
    const ev = (type, x, y) => new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
    from.dispatchEvent(ev('pointerdown', 500, 420));
    doc.dispatchEvent(ev('pointermove', 500, 20));
    assert.ok(from.classList.contains('is-dragging'));
    doc.dispatchEvent(ev('pointercancel', 300, 10));
    assert.ok(!from.classList.contains('is-dragging'));
    assert.equal(moduleIds(doc)[0], 'quota:ch1', '取消拖拽不改变顺序');
    assert.equal(dom.window.localStorage.getItem(UC_LAYOUT_KEY), null, '取消拖拽不写布局');
  } finally { view.destroy(); dom.window.close(); }
});

async function mountEntryWithRealView() {
  const dom = new JSDOM(`<!doctype html><html><body>
    <aside class="side"><div class="sidebar-actions"><button class="search">搜索</button></div></aside>
    <main><button id="bg-btn">背景按钮</button></main>
  </body></html>`, { url: 'http://localhost/sessions/session_a', pretendToBeVisual: true });
  globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.chrome = globalThis.chrome || { runtime: { getURL: (v) => String(v) } };
  const { window: win } = dom;
  const { document: doc } = win;
  const model = makeModel();
  const controller = {
    init: async () => {},
    getActivationAt: () => 0,
    getMaxContextSize: () => 1_000_000,
    getModelKind: (m) => (/deepseek/i.test(String(m)) ? 'priced' : 'subscription'),
    getModelLabel: (m) => String(m || ''),
    getModelBaseId: (m) => String(m || ''),
    findAliasByModelLabel: () => '',
    getMainSummaryForSession: () => null,
    getMainLiveTurn: () => null,
    getLoopControl: () => null,
    getMerged: () => model.merged,
    getSnapshot: () => ({ status: 'ready', progress: { doneFiles: 1, totalFiles: 1 }, failedCount: 0, lastRefreshAt: Date.now(), routeMapsReady: true }),
    getRecords: () => [],
    listModelAliases: () => [],
    getDefaultModel: () => '',
    reloadRouteMaps: async () => '',
    refreshDashboard: async () => controller.getSnapshot(),
    refreshActiveSession: async () => {},
    startDashboardLoop() {},
    stopDashboardLoop() {},
    startTailLoop() {},
    stopTailLoop() {},
    setActiveSession() {},
    notifyActivity() {},
    rebuildIndex: async () => {},
    destroy() {}
  };
  const store = { getMeta: async () => null, setMeta: async () => {} };
  const source = {
    readSessionCwd: async () => ({ cwdName: 'proj', createdAt: 1 }),
    readContextSummary: async () => ({ tokens: { used: 100, max: 1_000_000 }, groups: [] })
  };
  const bridgeFeed = {
    getFocusedSessionId: () => 'session_a',
    getMainModelAlias: () => '',
    getSharedQuotaSnapshot: () => model.sharedQuota,
    getQuotaSamples: () => [],
    getQuotaSamplesByChannel: () => model.quotaSamplesByChannel,
    subscribe: () => () => {},
    dispose() {}
  };
  const entry = mountUsageCenterEntry({
    doc, windowObj: win, bridgeFeed, source, store, controller, getLocale: () => 'zh', housekeepingMs: 999_999,
    factories: {
      ensurePageStyles: () => {},
      createView: (opts) => createUsageDashboardView(opts),
      createWidgets: () => ({ update() {}, setSettings: (s) => s, getSettings: () => ({}), dispose() {}, getStats: () => ({}) })
    }
  });
  await entry.ready;
  entry.open();
  await entry.whenSettled();
  await new Promise((resolve) => setTimeout(resolve, 80));
  return { dom, doc, win, entry };
}

function visibleFocusableNodes(overlay) {
  return [...overlay.querySelectorAll('button, input, select, textarea, summary, [tabindex]')].filter((el) =>
    !el.disabled &&
    el.getAttribute('aria-hidden') !== 'true' &&
    el.getAttribute('tabindex') !== '-1' &&
    !el.hidden &&
    !el.closest('[hidden]')
  );
}

test('真实入口集成：Tab 焦点陷阱忽略隐藏角标/菜单/停放模块并循环首尾', async () => {
  const ctx = await mountEntryWithRealView();
  try {
    const { doc, win, entry } = ctx;
    const overlay = doc.getElementById('kcm-uc-overlay');
    assert.ok(overlay, '看板覆盖层已打开');
    const badges = [...overlay.querySelectorAll('.kcm-uc-module-badge')];
    assert.ok(badges.length > 0);
    assert.ok(badges.every((b) => b.tabIndex === -1), '非编辑态角标不参与 Tab');
    const initialList = visibleFocusableNodes(overlay);
    assert.ok(initialList.length > 1);
    assert.ok(!initialList.some((el) => el.classList.contains('kcm-uc-module-badge')));
    assert.ok(!initialList.some((el) => el.closest('[hidden]')));
    const first = initialList[0];
    const last = initialList[initialList.length - 1];
    last.focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    assert.equal(doc.activeElement, first, '非编辑态最后一个可见控件 Tab 回绕到第一个');
    first.focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    assert.equal(doc.activeElement, last, '非编辑态 Shift+Tab 从第一个回绕到最后一个可见控件');

    overlay.querySelector('.kcm-uc-layout-toggle').click();
    const models = overlay.querySelector('.kcm-uc-module[data-module-id="models"]');
    models.querySelector('.kcm-uc-module-badge').click();
    const menu = models.querySelector('.kcm-uc-module-menu');
    assert.equal(menu.hidden, false);
    menu.querySelector('[data-layout-action="hide"]').click();
    assert.equal(models.hidden, true);
    assert.equal(overlay.querySelector('.kcm-uc-module-menu:not([hidden])'), null, '隐藏后菜单关闭');
    const editingList = visibleFocusableNodes(overlay);
    assert.ok(editingList.some((el) => el.classList.contains('kcm-uc-module-badge')), '编辑态角标可聚焦');
    assert.ok(!editingList.some((el) => el.closest('.kcm-uc-module[data-module-id="models"]')), '已隐藏模块内控件不在焦点序列');
    assert.ok(!editingList.some((el) => el.closest('.kcm-uc-module-parking')));
    const first2 = editingList[0];
    const last2 = editingList[editingList.length - 1];
    last2.focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    assert.equal(doc.activeElement, first2, '编辑态最后一个可见控件 Tab 回绕到第一个');
    first2.focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    assert.equal(doc.activeElement, last2, '编辑态 Shift+Tab 回绕到最后一个可见控件');
    void entry;
  } finally {
    try { ctx.entry.teardown(); } catch { /* 忽略 */ }
    ctx.dom.window.close();
  }
});

test('真实入口集成：Esc 逐级关菜单 → 退编辑 → 再按才关看板', async () => {
  const ctx = await mountEntryWithRealView();
  try {
    const { doc, win } = ctx;
    const overlay = doc.getElementById('kcm-uc-overlay');
    overlay.querySelector('.kcm-uc-layout-toggle').click();
    const root = overlay.querySelector('.kcm-uc-root');
    assert.ok(root.classList.contains('is-layout-editing'));
    const stat = overlay.querySelector('.kcm-uc-module[data-module-id="statTotal"]');
    stat.querySelector('.kcm-uc-module-badge').click();
    const menu = stat.querySelector('.kcm-uc-module-menu');
    assert.equal(menu.hidden, false);
    const pressEsc = () => doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    pressEsc();
    assert.equal(menu.hidden, true, '第一次 Esc 只关模块菜单');
    assert.ok(doc.getElementById('kcm-uc-overlay'), '第一次 Esc 后看板仍打开');
    assert.ok(root.classList.contains('is-layout-editing'), '第一次 Esc 后仍在编辑态');
    pressEsc();
    assert.ok(!root.classList.contains('is-layout-editing'), '第二次 Esc 退出编辑态');
    assert.ok(doc.getElementById('kcm-uc-overlay'), '第二次 Esc 后看板仍打开');
    pressEsc();
    assert.equal(doc.getElementById('kcm-uc-overlay'), null, '第三次 Esc 才关闭看板');
  } finally {
    try { ctx.entry.teardown(); } catch { /* 忽略 */ }
    ctx.dom.window.close();
  }
});

test('布局样式与文案：12 栏网格/编辑态/菜单/角标 CSS 与中英键对称', () => {
  assert.match(PAGE_STYLES, /\.kcm-uc-modules\s*\{[^}]*grid-template-columns:\s*repeat\(12/, '12 栏模块网格');
  assert.match(PAGE_STYLES, /\.kcm-uc-module\s*\{[^}]*grid-column:\s*span var\(--kcm-span/, '模块按 --kcm-span 占位');
  assert.match(PAGE_STYLES, /\.kcm-uc-control-bar\s*\{[^}]*position:\s*sticky/, '联动控件条吸顶');
  assert.match(PAGE_STYLES, /\.kcm-uc-module-badge\s*\{/, '模块 ≡ 角标样式');
  assert.match(PAGE_STYLES, /is-layout-editing[^{]*\.kcm-uc-module-badge|\.kcm-uc-root\.is-layout-editing\s+\.kcm-uc-module-badge/, '编辑态显示角标');
  assert.match(PAGE_STYLES, /is-layout-editing[^{]*\.kcm-uc-module\s*\{[^}]*user-select:\s*none/, '编辑态禁止文本选中干扰拖拽');
  assert.match(PAGE_STYLES, /\.kcm-uc-module-menu\s*\{/, '模块菜单样式');
  assert.match(PAGE_STYLES, /\.kcm-uc-hidden-tray\s*\{/, '已隐藏模块区域样式');
  assert.match(PAGE_STYLES, /\.kcm-uc-layout-editbar\s*\{/, '编辑提示条样式');
  for (const key of [
    'page.customizeLayout', 'page.doneLayout', 'layout.hint', 'layout.reset', 'layout.hiddenTitle',
    'layout.show', 'layout.hide', 'layout.width', 'layout.widthDefault', 'layout.widthHalf', 'layout.widthFull',
    'layout.moduleSettings', 'layout.module.buckets', 'layout.module.scope'
  ]) {
    assert.equal(typeof messagesZh[key], 'string', `zh ${key}`);
    assert.equal(typeof messagesEn[key], 'string', `en ${key}`);
  }
});
