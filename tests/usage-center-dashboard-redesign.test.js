import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { createUsageDashboardView, sparklineSvgPaths, buildModelStackData } from '../src/usage-center/page-view.js';
import { PAGE_STYLES } from '../src/usage-center/page-styles.js';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';
import { formatCompactTokens } from '../src/usage-center/format.js';
import { messagesZh, messagesEn } from '../src/usage-center/messages.js';

function makeDailySeries(days = 20) {
  const arr = [];
  for (let i = 0; i < days; i += 1) {
    const day = `2026-12-${String(i + 1).padStart(2, '0')}`;
    const scale = i === days - 3 ? 10 : 1;
    const b = [1000 * scale, 4000 * scale, 100, 200];
    arr.push({
      day, b, totalTokens: sum(b), effectiveTokens: b[0] + b[2] + b[3], costNano: 500_000_000 * scale, requests: 4,
      models: [
        { model: 'kimi-code/k3.2-flash', label: 'K3.2 Flash', totalTokens: 3000 * scale, b: [500, 2300, 0, 200] },
        { model: 'deepseek/deepseek-flash', label: 'DS Flash', totalTokens: 2300 * scale, b: [500, 1700, 100, 0] }
      ]
    });
  }
  return arr;
}
function sum(b) { return b.reduce((a, v) => a + v, 0); }

function baseModel(overrides = {}) {
  const ds = makeDailySeries(20);
  const b = [20000, 80000, 2000, 4000];
  return {
    status: 'ready',
    lastRefreshAt: Date.now(),
    progress: { doneFiles: 3, totalFiles: 3 },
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
          { sessionId: 'session_s1', shortId: 's1', cwdName: 'projA', sessionTitle: '会话甲', subTokens: 8000, subEffectiveTokens: 2000, subB: [1000, 6000, 0, 1000] },
          { sessionId: 'session_s2', shortId: 's2', cwdName: 'projB', sessionTitle: '', subTokens: 4000, subEffectiveTokens: 1000, subB: [500, 3000, 0, 500] }
        ]
      },
      topSessions: {
        items: [
          { sessionId: 'session_c1', shortId: 'c1', cwdName: 'projC', sessionTitle: '付费会话', costNano: 9_000_000_000, pricedTokens: 5000, partial: false, groupNano: { mainTurn: 5_000_000_000, subagent: 3_000_000_000, background: 1_000_000_000 } }
        ],
        totalSessions: 2, readSessions: 2, excludedCount: 0, failedSessions: 0
      },
      ...overrides.merged
    },
    ...overrides
  };
}

function mountView(modelOverrides = {}, callbacksExtra = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="host"></div></body></html>', { url: 'https://example.test/' });
  const calls = { openSession: [] };
  const view = createUsageDashboardView({
    doc: dom.window.document,
    getLocale: () => 'zh',
    callbacks: {
      onOpenSession: (sid) => calls.openSession.push(sid),
      ...callbacksExtra
    }
  });
  view.mount(dom.window.document.getElementById('host'));
  const model = baseModel(modelOverrides);
  view.update(model);
  return { dom, doc: dom.window.document, view, model, calls };
}

test('messages 字典中英键严格对称', () => {
  assert.deepEqual(Object.keys(messagesZh).sort(), Object.keys(messagesEn).sort());
});

test('纯原语：sparklineSvgPaths 零值/单点/常规安全，buildModelStackData TopN+其他正确', () => {
  const empty = sparklineSvgPaths([]);
  assert.equal(empty.linePoints, '');
  const flat = sparklineSvgPaths([0, 0, 0]);
  assert.ok(flat.linePoints.includes(','));
  assert.ok(flat.areaPath.startsWith('M '));
  const data = buildModelStackData([
    { day: '2026-12-01', b: [50, 0, 0, 0], models: [{ model: 'a', label: 'A', totalTokens: 30 }, { model: 'b', label: 'B', totalTokens: 20 }] }
  ], 1, '其他');
  assert.equal(data.legend.length, 2);
  assert.equal(data.legend[1].key, '__other__');
  assert.equal(data.rows[0].segments[0].value, 30);
  assert.equal(data.rows[0].segments[1].value, 20);
});

test('骨架为卡片级模块网格、吸顶联动控件条（无 6 锚点）、无四问句标题、无 back 按钮', () => {
  const { doc, view } = mountView();
  try {
    const root = doc.querySelector('.kcm-uc-root');
    const order = [...root.querySelectorAll('.kcm-uc-modules > .kcm-uc-module')].map((el) => el.dataset.moduleId);
    assert.deepEqual(order, [
      'quota:ch1', 'quota:ch2', 'today',
      'statTotal', 'statInput', 'statCacheHit', 'statCost',
      'buckets', 'scope', 'trendTokens', 'trendCost', 'trendHourly',
      'heatmap', 'rangeSummary', 'models', 'sessions', 'details'
    ]);
    assert.equal(root.querySelector('.kcm-uc-anchor-bar'), null, '旧锚点栏已移除');
    assert.equal(root.querySelectorAll('.kcm-uc-anchor-btn').length, 0);
    assert.ok(root.querySelector('.kcm-uc-control-bar'), '固定联动控件条存在');
    assert.doesNotMatch(root.textContent, /额度够不够花|钱花哪了|哪个模型 \/ 会话最烧/);
    assert.equal(root.querySelector('.kcm-uc-back'), null);
    assert.equal(doc.querySelector('.kcm-uc-details').open, false);
  } finally { view.destroy(); }
});

test('多账号全渠道同屏并排（不藏 tab），当前绑定渠道高亮，配额卡不含账本 scope 条与毒周字段', () => {
  const { doc, view } = mountView();
  try {
    const cards = doc.querySelectorAll('.kcm-uc-channel-card');
    assert.equal(cards.length, 2, '两个渠道同时渲染');
    assert.equal(doc.querySelector('.kcm-uc-channel-tabs'), null);
    assert.equal(doc.querySelector('.kcm-uc-channel-btn'), null);
    assert.match(cards[0].textContent, /32%/);
    assert.match(cards[1].textContent, /66%/);
    assert.equal(cards[1].classList.contains('is-active'), true);
    assert.ok(cards[1].querySelector('.kcm-uc-current-pill'));
    assert.equal(doc.querySelectorAll('.kcm-uc-channel-spark svg').length, 2, '有样本渠道画 6h 轨迹线');
    const quotaModules = [...doc.querySelectorAll('.kcm-uc-module[data-kind="quota"]')];
    assert.equal(quotaModules.length, 2, '两个配额模块同时存在');
    assert.ok(quotaModules.every((mod) => mod.querySelector('.kcm-uc-scope-breakdown') === null), '配额模块纯官方读数不放账本条');
    assert.ok(doc.querySelector('#kcm-uc-anchor-sessions') || doc.querySelector('.kcm-uc-range-seg'));
    assert.ok(doc.querySelector('.kcm-uc-range .kcm-uc-scope-breakdown') || doc.querySelector('.kcm-uc-scope-breakdown'));
  } finally { view.destroy(); }
});

test('区间联动主分析而今日与热力图固定不动；总 Token 含重读与新处理同级并排且切换交换主位', () => {
  const { doc, view, model } = mountView();
  try {
    assert.equal(doc.querySelectorAll('.kcm-uc-stat-card').length, 4);
    assert.equal(doc.querySelectorAll('.kcm-uc-stat-card .kcm-uc-sparkline').length, 4, '四张卡各带迷你折线面积图');
    const todayBefore = doc.querySelector('.kcm-uc-today-strip').textContent;
    assert.ok(todayBefore.includes(formatCompactTokens(999999)));

    const pair = doc.querySelectorAll('.kcm-uc-stat-card[data-stat="total"] .kcm-uc-dual-num');
    assert.equal(pair.length, 2);
    assert.equal(pair[0].textContent, formatCompactTokens(106000), '默认含重读在前');
    assert.equal(doc.querySelector('.kcm-uc-stat-card[data-stat="total"] .kcm-uc-stat-val').textContent, formatCompactTokens(106000));

    doc.querySelector('[data-basis="fresh"]').click();
    assert.equal(doc.querySelector('.kcm-uc-stat-card[data-stat="total"] .kcm-uc-stat-val').textContent, formatCompactTokens(26000), '切新处理后主强调变为新处理');
    assert.equal(doc.defaultView.localStorage.getItem('kcm.ucenter.tokenBasis'), 'fresh');
    doc.querySelector('[data-basis="gross"]').click();

    const nextModel = {
      ...model,
      rangePreset: '30d',
      merged: {
        ...model.merged,
        rangeKpis: { ...model.merged.rangeKpis, b: [50000, 100000, 0, 50000], costNano: 88_000_000_000 },
        bucketTotals: [50000, 100000, 0, 50000]
      }
    };
    view.update(nextModel);
    assert.match(doc.querySelector('.kcm-uc-stat-card[data-stat="inputOther"]').textContent, new RegExp(formatCompactTokens(50000).replace(/\./g, '\\.')));
    assert.ok(doc.querySelector('.kcm-uc-stat-card[data-stat="cost"]').textContent.includes('88.00'));
    assert.equal(doc.querySelector('.kcm-uc-today-strip').textContent, todayBefore, '切区间后今日速览纹丝不动');

    view.update({ ...nextModel, rangePreset: 'all' });
    assert.equal(doc.querySelectorAll('.kcm-uc-stat-delta').length, 0, '全部日期不渲染环比');
    const statText = [...doc.querySelectorAll('.kcm-uc-stat-card')].map((el) => el.textContent).join(' ');
    assert.doesNotMatch(statText, /--/);
  } finally { view.destroy(); }
});

test('趋势三图同屏 + 默认按模型堆叠可切四桶 + 仅标一次峰值 + 方块热力图与汇总', () => {
  const { doc, view } = mountView();
  try {
    assert.equal(doc.querySelectorAll('.kcm-uc-trend-card svg').length, 3);
    assert.equal(doc.querySelectorAll('[data-chart="tokens"] .kcm-uc-bar').length, 7);
    assert.ok(doc.querySelector('[data-chart="tokens"] .kcm-uc-peak-label'), 'Token 图有峰值标注');
    const peakLabels = [...doc.querySelectorAll('.kcm-uc-peak-label')].map((n) => n.textContent);
    assert.equal(peakLabels.length, 2, 'Token 与成本两图各只标 1 个峰值');
    assert.ok(peakLabels.every((t) => t.includes('12-18')), `峰值应落在第 18 天（下标17最大）：${peakLabels}`);

    const firstSvgFillsBefore = [...doc.querySelectorAll('[data-chart="tokens"] .kcm-uc-bar:first-of-type rect, [data-chart="tokens"] .kcm-uc-bar rect')].map((r) => r.getAttribute('fill'));
    assert.ok(firstSvgFillsBefore.includes('#4c8dff'), '默认按模型堆叠含模型色板');
    doc.querySelector('[data-stack="bucket"]').click();
    assert.equal(doc.querySelectorAll('.kcm-uc-trend-card svg').length, 3);
    const fillsAfter = [...doc.querySelectorAll('[data-chart="tokens"] .kcm-uc-bar rect')].map((r) => r.getAttribute('fill'));
    assert.ok(fillsAfter.some((f) => f.startsWith('rgba(96, 148, 232')), '切四桶后变为四桶色');

    const heatCells = doc.querySelectorAll('.kcm-uc-heat-cell[data-cell-date]');
    assert.equal(heatCells.length, 140, '固定渲染近 140 天真实日期格');
    assert.equal(doc.querySelectorAll('.kcm-uc-summary-row').length, 5);
    assert.ok(doc.querySelector('.kcm-uc-range-summary-card').textContent.includes('42 / 140'));
    assert.ok(doc.querySelector('.kcm-uc-range-summary-card').textContent.includes('12-18'));
  } finally { view.destroy(); }
});

test('模型通栏 6 列与表头排序；会话原地展开明细且跨 update 保留，打开会话按钮不触发折叠', () => {
  const { doc, view, model, calls } = mountView();
  try {
    const models = doc.querySelector('.kcm-uc-models-eff');
    assert.equal(models.querySelectorAll('thead th').length, 6);
    let firstRowText = models.querySelector('tbody tr').textContent;
    assert.ok(firstRowText.includes('模型B') || firstRowText.includes('模型A'));
    models.querySelector('.kcm-uc-th-sort[data-sort-key="eff"]').click();
    const afterEffSort = models.querySelector('tbody tr').textContent;
    assert.ok(afterEffSort.includes('模型B'), '按新处理降序排第一应是新处理更大的模型B');

    const top = doc.querySelector('.kcm-uc-top-sessions');
    assert.equal(top.querySelector('[data-top-tab="sub"]').getAttribute('aria-pressed'), 'true');
    const firstRow = top.querySelector('tbody tr.kcm-uc-session-row');
    firstRow.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
    assert.ok(top.querySelector('.kcm-uc-session-detail-row'), '点击会话行原地展开明细行');
    assert.ok(top.querySelector('.kcm-uc-session-detail-row').textContent.includes('6,000'));

    view.update(model);
    assert.ok(top.querySelector('.kcm-uc-session-detail-row'), '数据刷新后展开状态保持');

    top.querySelector('.kcm-uc-open-session-btn').dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
    assert.deepEqual(calls.openSession, ['session_s1'], '点打开会话按钮触发 onOpenSession 且不影响原展开行');
    assert.ok(top.querySelector('.kcm-uc-session-detail-row'));

    top.querySelector('[data-top-tab="cost"]').click();
    const costRow = top.querySelector('tbody tr.kcm-uc-session-row');
    costRow.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
    assert.ok(top.querySelector('.kcm-uc-session-detail-row').textContent.includes('主对话轮'));
    assert.ok(top.querySelector('.kcm-uc-session-detail-row').textContent.includes('5.00'));
  } finally { view.destroy(); }
});

test('设置弹窗四组且完整保留缓存标定区与定时器清理', () => {
  const intervals = new Map();
  let nextId = 1;
  const timers = {
    setInterval: (fn, ms) => { const id = nextId++; intervals.set(id, { fn, ms }); return id; },
    clearInterval: (id) => intervals.delete(id)
  };
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', { url: 'https://example.test/' });
  const view = createUsageDashboardView({
    doc: dom.window.document,
    timers,
    callbacks: {
      getCacheProbeState: () => ({ models: [{ model: 'deepseek/deepseek-flash', label: 'DS Flash' }], jobs: {}, profiles: {}, runningModel: '' }),
      onStartCacheProbe: () => ({ ok: true })
    }
  });
  view.mount(dom.window.document.getElementById('host'));
  view.update(baseModel());
  try {
    const doc = dom.window.document;
    view.openSettings();
    assert.equal(view.getStats().activeTimers, 1);
    const groups = doc.querySelectorAll('.kcm-uc-modal .kcm-uc-setting-group');
    assert.equal(groups.length, 4);
    assert.equal(doc.querySelectorAll('input[data-setting]').length, 6);
    const probeGroup = groups[2];
    assert.ok(probeGroup.querySelector('.kcm-uc-cache-probe-box'));
    assert.ok(probeGroup.querySelector('[data-probe-model="deepseek/deepseek-flash"]'));
    assert.ok(probeGroup.querySelector('.kcm-uc-probe-start-btn'));
    view.closeSettings();
    assert.equal(view.getStats().activeTimers, 0);
    assert.equal(intervals.size, 0);
  } finally { view.destroy(); }
});

test('终审B2：短于 15 天的 custom 区间统计卡严格按所选区间取数，不混入趋势拉宽 15 天数据，日期按钮显示 MM-DD~MM-DD', () => {
  const base = baseModel();
  const inRange = [{ day: '2026-12-05', b: [10, 20, 0, 5], effectiveTokens: 15, costNano: 0, requests: 1, totalTokens: 35, models: [] }];
  const widened = Array.from({ length: 15 }, (_, i) => ({
    day: `2026-11-${String(16 + i).padStart(2, '0')}`, b: [5000, 9000, 0, 500], effectiveTokens: 5500, costNano: 0, requests: 5, totalTokens: 14500, models: []
  })).concat(inRange);
  const { doc, view } = mountView({
    rangePreset: 'custom',
    range: { fromDay: '2026-12-05', toDay: '2026-12-05' },
    merged: { ...base.merged, range: { fromDay: '2026-12-05', toDay: '2026-12-05' }, dailySeries: widened, rangeDailySeries: inRange }
  });
  try {
    const dates = [...doc.querySelectorAll('.kcm-uc-stat-card[data-stat="total"] .kcm-uc-spark-dates span')].map((s) => s.textContent);
    assert.deepEqual(dates, ['12.05', '12.05'], '1 天 custom 折线起止日期必须都是所选当天而非拉宽 15 天');
    assert.equal(doc.querySelector('.kcm-uc-date-toggle').textContent, '12-05~12-05');
  } finally { view.destroy(); }
});

test('终审B3：todayOverview.loading=true 时不把占位 0 当真实 0/0.0% 显示，loading=false 的真 0 如实显示 0', () => {
  const { doc, view } = mountView({
    todayOverview: { dayKey: '2026-12-20', totalTokens: 0, newTokens: 0, cacheRead: 0, uncachedInput: 0, cacheWrite: 0, cacheHitPercent: null, loading: true }
  });
  try {
    const today = doc.querySelector('.kcm-uc-today-strip');
    assert.ok(today.textContent.includes('汇总中'), `首扫加载中应显示汇总中：${today.textContent}`);
    assert.doesNotMatch(today.textContent, /99\.0%/);

    const realZero = baseModel({
      todayOverview: { dayKey: '2026-12-20', totalTokens: 0, newTokens: 0, cacheRead: 0, uncachedInput: 0, cacheWrite: 0, cacheHitPercent: null, loading: false }
    });
    view.update(realZero);
    assert.ok(!today.textContent.includes('汇总中'), '加载完成后真 0 正常显示');
  } finally { view.destroy(); }
});

test('终审B4：区间按量卡存在未计价/不可读次数时副标追加「另有 N 次未计入」', () => {
  const b = baseModel();
  const { doc, view } = mountView({
    merged: { ...b.merged, rangeKpis: { ...b.merged.rangeKpis, unpricedCount: 3, unreadableCount: 2 } }
  });
  try {
    const sub = doc.querySelector('.kcm-uc-stat-card[data-stat="cost"] .kcm-uc-stat-sub').textContent;
    assert.ok(sub.includes('另有 5 次未计入'), `副标应含未计入提示：${sub}`);
  } finally { view.destroy(); }
});

test('v4.0.1.16/v4.0.1.18 间距体系与表格/统计卡/顶栏 no-drag CSS 守卫', () => {
  assert.match(PAGE_STYLES, /\.kcm-uc-modules\s*\{[^}]*gap:\s*16px/, '卡片模块网格间距 16px');
  assert.match(PAGE_STYLES, /\.kcm-uc-sec-head,\s*\.kcm-uc-panel-head\s*\{[^}]*margin-bottom:\s*12px/, '标题下间距 12px');
  assert.match(PAGE_STYLES, /\.kcm-uc-models-eff,\s*\.kcm-uc-top-sessions\s*\{[^}]*margin-top:\s*0/, '模型分析/会话消耗卡间距由模块网格承担，内部 margin-top 归零');
  assert.match(PAGE_STYLES, /\.kcm-uc-stat-spark\s*\{[^}]*margin-top:\s*auto/, '统计卡折线区自动贴底');
  assert.match(PAGE_STYLES, /\.kcm-uc-table th\.kcm-uc-num-cell,\s*\.kcm-uc-table td\.kcm-uc-num-cell\s*\{[^}]*text-align:\s*right/, '数值列高优先级右对齐');
  assert.match(PAGE_STYLES, /\.kcm-uc-trend-card-foot\s*\{[^}]*margin-top:\s*8px/, '趋势卡脚注与图例间距 8px');
  assert.match(PAGE_STYLES, /\.kcm-uc-header[^{]*\{[^}]*-webkit-app-region:\s*no-drag/, '页头声明 no-drag');
  assert.match(PAGE_STYLES, /\.kcm-uc-heat-body\s*\{[^}]*display:\s*grid/, '热力图 body 改 grid 布局');
  assert.match(PAGE_STYLES, /\.kcm-uc-heat-months\s*\{/, '月份刻度行样式存在');
  assert.match(PAGE_STYLES, /--heat-cols/, '--heat-cols 变量参与热力图列宽');
  assert.match(PAGE_STYLES, /\.kcm-uc-heat-weekdays\s*\{[^}]*align-self:\s*stretch/, '星期标签列撑满网格高度');
  assert.match(PAGE_STYLES, /\.kcm-uc-range-summary-card\s*\{[^}]*display:\s*flex/, '范围汇总卡 flex 列');
  assert.match(PAGE_STYLES, /\.kcm-uc-btn\.is-active,\s*\.kcm-uc-btn\.is-open\s*\{[^}]*color:\s*var\(--uc-accent\)/, '日期按钮激活/展开态高亮');

  const entrySrc = fs.readFileSync(new URL('../src/usage-center/entry.js', import.meta.url), 'utf8');
  assert.match(entrySrc, /#kcm-uc-overlay\s*\{[^}]*-webkit-app-region:\s*no-drag/, '覆盖层根节点声明 no-drag 修复宿主拖拽区吞点击');
});

test('v4.0.1.17 顶栏刷新按钮单行图标+文字，与同排按钮同高对齐', () => {
  assert.match(PAGE_STYLES, /\.kcm-uc-btn\s*\{[^}]*display:\s*inline-flex/, 'kcm-uc-btn 使用 inline-flex 避免图标与文字换行');
  assert.match(PAGE_STYLES, /\.kcm-uc-btn\s*\{[^}]*align-items:\s*center/, '按钮内图标文字垂直居中');
  assert.match(PAGE_STYLES, /\.kcm-uc-btn\s*\{[^}]*gap:\s*6px/, '图标与文字间距 6px');
});

test('v4.0.1.16 热力图月份刻度、页脚起止日期、--heat-cols 与无记录日 level=0', () => {
  const { doc, view } = mountView();
  try {
    assert.equal(messagesZh['heat.monthNames'].split(',').length, 12, '中文月份字典 12 项');
    assert.equal(messagesEn['heat.monthNames'].split(',').length, 12, '英文月份字典 12 项');
    const body = doc.querySelector('.kcm-uc-heat-body');
    const months = doc.querySelector('.kcm-uc-heat-months');
    assert.ok(months, '月份刻度行存在');
    const labels = [...months.querySelectorAll('span')];
    assert.deepEqual(labels.map((n) => n.textContent), ['8月', '9月', '10月', '11月', '12月']);
    assert.deepEqual(labels.map((n) => n.style.gridColumn), ['1', '6', '10', '14', '19'], '月份标签落在对应周列');
    assert.equal(body.style.getPropertyValue('--heat-cols'), '20', '20 周列写入 --heat-cols');
    const foot = doc.querySelector('.kcm-uc-heat-foot').textContent;
    assert.ok(foot.includes('08-03') && foot.includes('12-20'), `页脚含起止日期：${foot}`);
    assert.equal(doc.querySelectorAll('.kcm-uc-heat-cell[data-cell-date]').length, 140, '140 天格子保持');
    const noRecord = doc.querySelector('.kcm-uc-heat-cell[data-cell-date="2026-12-19"]');
    assert.equal(noRecord?.dataset.level, '0', '无记录日仍渲染为 level 0');
    assert.equal(doc.querySelectorAll('.kcm-uc-summary-row').length, 5, '范围汇总仍 5 行');
  } finally { view.destroy(); }
});

test('v4.0.1.16 热力图英文月份标签与全无记录日', () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="host"></div></body></html>', { url: 'https://example.test/' });
  const doc = dom.window.document;
  const view = createUsageDashboardView({ doc, getLocale: () => 'en' });
  view.mount(doc.getElementById('host'));
  const model = baseModel({
    heatmapOverview: {
      dayCount: 140,
      startKey: '2026-08-03',
      endKey: '2026-12-20',
      dailyInput: {},
      activeDays: 0,
      totalTokens: 0,
      activeDailyAvgTokens: 0,
      mainSessionTokens: 0,
      subagentTokens: 0,
      peakDay: null,
      peakTokens: 0
    }
  });
  view.update(model);
  try {
    const labels = [...doc.querySelectorAll('.kcm-uc-heat-months span')].map((n) => n.textContent);
    assert.deepEqual(labels, ['Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
    const cells = doc.querySelectorAll('.kcm-uc-heat-cell[data-cell-date]');
    assert.equal(cells.length, 140);
    assert.ok([...cells].every((c) => c.dataset.level === '0'), '全无记录日所有格 level 0');
  } finally { view.destroy(); dom.window.close(); }
});

test('v4.0.1.16 表格右对齐/金额 2 位精度/日期按钮样式与日期栏预填展开态', () => {
  const { doc, view } = mountView();
  try {
    const top = doc.querySelector('.kcm-uc-top-sessions');
    const heads = top.querySelectorAll('thead th');
    assert.ok(heads[heads.length - 1].classList.contains('kcm-uc-num-cell'), '会话表「操作」表头右对齐');
    const modelRows = [...doc.querySelectorAll('.kcm-uc-models-eff tbody tr')];
    const pricedRow = modelRows.find((tr) => tr.textContent.includes('模型B'));
    assert.ok(pricedRow, '存在按量模型行');
    assert.ok(pricedRow.textContent.includes('约 ¥8.80'), `模型表主金额 2 位小数：${pricedRow.textContent}`);
    assert.doesNotMatch(pricedRow.textContent, /8\.8000/);

    const toggle = doc.querySelector('.kcm-uc-date-toggle');
    assert.ok(toggle.classList.contains('kcm-uc-btn'), '日期按钮使用同款 kcm-uc-btn');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    const bar = doc.querySelector('.kcm-uc-date-bar');
    assert.equal(bar.hidden, true);
    toggle.click();
    assert.equal(bar.hidden, false, '点击展开日期栏');
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.ok(toggle.classList.contains('is-open'), '展开态高亮类');
    assert.equal(doc.querySelector('.kcm-uc-date-from').value, '2026-12-14', '预填当前区间起始日');
    assert.equal(doc.querySelector('.kcm-uc-date-to').value, '2026-12-20', '预填当前区间结束日');
    toggle.click();
    assert.equal(bar.hidden, true, '再次点击收起');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.ok(!toggle.classList.contains('is-open'));
  } finally { view.destroy(); }
});
