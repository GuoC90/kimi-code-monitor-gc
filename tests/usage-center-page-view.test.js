import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createUsageDashboardView } from '../src/usage-center/page-view.js';
import { ensurePageStyles, PAGE_STYLES } from '../src/usage-center/page-styles.js';
import { mergeSummaries } from '../src/usage-center/wire-ledger.js';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';
import { formatInt } from '../src/usage-center/format.js';

function daySummary(index, day) {
  const b = [1000 + index, 2000 + index * 2, 10 + index, 300 + index];
  const requests = 2 + (index % 3);
  const costNano = 1_000_000 + index * 1000;
  return {
    day,
    summary: {
      b, subB: [...b], hours: { '10': { b: [...b], costNano }, '20': { b: [10, 20, 0, 5], costNano: 500 } },
      requests,
      scopes: { turnMain: 1, turnSub: 0, session: 0, prediction: 0, unassigned: requests - 1 },
      pricedTokens: b.reduce((a, n) => a + n, 0),
      unpricedCount: 0, unreadableCount: 0, subTokens: 0,
      models: { 'kimi-code/k3.2-flash': [...b], 'DeepSeek/deepseek-flash': [100, 200, 0, 30] },
      modelCostNano: { 'DeepSeek/deepseek-flash': costNano },
      costNano,
      api: {
        costNano, pricedTokens: 300, bucketAmountsNano: { inputOther: 500000, cacheRead: 200000, output: 300000 },
        models: ['DeepSeek/deepseek-flash'], calls: 1, unpricedCount: 0, unreadableCount: 0,
        cacheSavedNano: 860_000_000, peakCostNano: 380_000, offPeakCostNano: 620_000
      }
    }
  };
}

function createMerged(opts = {}) {
  const records = [];
  const daily = {};
  const costByDay = {};
  for (let index = 1; index <= 20; index += 1) {
    const day = `2026-12-${String(index).padStart(2, '0')}`;
    const item = daySummary(index, day);
    daily[day] = item.summary;
    costByDay[day] = { pricedNano: item.summary.costNano, groupNano: { mainTurn: 400000, subagent: 300000, background: 300000 }, pricedTokens: 300, hasUnpricedOrUnreadable: false };
  }
  const today = daySummary(24, '2026-12-24');
  daily['2026-12-24'] = today.summary;
  costByDay['2026-12-24'] = { pricedNano: today.summary.costNano, groupNano: { mainTurn: 400000, subagent: 300000, background: 324000 }, pricedTokens: 300, hasUnpricedOrUnreadable: true };
  records.push({ sessionId: 'session_primary', cwdName: 'alpha', title: '机密标题', state: { summary: { daily, costByDay } } });
  for (let index = 1; index <= 8; index += 1) {
    const item = daySummary(index, '2026-12-24');
    records.push({
      sessionId: `session_${index}`, cwdName: `project-${index}`,
      state: {
        summary: {
          daily: { '2026-12-24': item.summary },
          costByDay: { '2026-12-24': { pricedNano: item.summary.costNano, groupNano: { mainTurn: 500000 + index, subagent: 300000, background: 200000 }, pricedTokens: 300, hasUnpricedOrUnreadable: false } }
        }
      }
    });
  }
  const merged = mergeSummaries(records, {
    fromDay: '2026-12-01', toDay: '2026-12-24',
    prevFromDay: opts.noPrev ? null : '2026-11-01', prevToDay: opts.noPrev ? null : '2026-11-24',
    todayKey: '2026-12-24', topLimit: 20
  });
  merged.modelsTable = merged.modelsTable.map((m) => ({ ...m, kind: m.model.startsWith('DeepSeek') ? 'priced' : 'subscription' }));
  return merged;
}

function quotaFixture() {
  return {
    kimiRows: [
      { id: 'normal', label: '主渠道', fiveHourPct: 61, monthPct: 41, fiveHourResetMs: Date.now() + 54 * 60_000, monthResetMs: Date.now() + 14 * 86400_000 },
      {
        id: 'poison', label: '高危字段渠道', fiveHourPct: 85, monthPct: 20, stale: true,
        weekPct: 88, monthCodePct: 77, pctWeek: 66, limit_7d: { pct: 99 }, monthCode: '绝不显示'
      }
    ],
    deepseek: { total: 294.42, granted: 10, paid: 284.42, stale: false }
  };
}

function createView(options = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="sibling">保留我</div><div id="host"></div></body></html>', { url: 'https://example.test' });
  const calls = { close: 0, refresh: 0, discover: 0, rebuild: 0, quota: 0, balance: 0, ranges: [], trendDays: [], settings: [] };
  const view = createUsageDashboardView({
    doc: dom.window.document,
    callbacks: {
      onClose: () => { calls.close += 1; },
      onRefresh: () => { calls.refresh += 1; },
      onDiscoverNew: () => { calls.discover += 1; },
      onRebuildIndex: () => { calls.rebuild += 1; },
      onRangeChange: (next) => calls.ranges.push(next),
      onTrendDaysChange: (days) => calls.trendDays.push(days),
      onSettingsChange: (next) => calls.settings.push(next),
      onRefreshQuota: () => { calls.quota += 1; },
      onRefreshBalance: () => { calls.balance += 1; }
    },
    ...options
  });
  const container = dom.window.document.querySelector('#host');
  view.mount(container);
  const merged = options.merged || createMerged();
  const model = {
    merged, sharedQuota: quotaFixture(), status: 'ready', progress: { doneFiles: 9, totalFiles: 9 },
    rangePreset: '7d', trendDays: 7, settings: { ...DEFAULT_UC_SETTINGS }, ...options.model
  };
  view.update(model);
  return { dom, doc: dom.window.document, container, view, calls, merged, model };
}

function cleanup(context) {
  context.view.destroy();
  context.dom.window.close();
}

test('首屏订阅多账号并排主卡（浅底无深蓝 Hero），今日带含 DeepSeek 今日花费与可用余额', () => {
  const context = createView();
  const { doc } = context;
  try {
    const root = doc.querySelector('.kcm-uc-root');
    assert.ok(root);
    assert.equal(root.querySelector('.kcm-uc-hero'), null, '深蓝渐变 Hero 已彻底移除');
    const quotaMods = [...root.querySelectorAll('.kcm-uc-modules > .kcm-uc-module[data-module-id^="quota:"]')];
    assert.equal(quotaMods.length, 2, '订阅配速双账号模块存在');
    const cards = quotaMods.map((el) => el.querySelector('.kcm-uc-channel-card'));
    assert.ok(cards.every(Boolean), '每个配额模块内含渠道卡');
    assert.equal(cards.length, 2, '全渠道并排同时展示不用 tab 藏账号');
    assert.match(cards[0].textContent, /61%/);
    assert.match(cards[0].textContent, /41%/);
    assert.match(cards[1].textContent, /85%/);
    const quotaText = quotaMods.map((el) => el.textContent).join(' ');
    assert.doesNotMatch(quotaText, /88|77|66|week|limit_7d|monthCode|月度代码|周|--/);

    const today = root.querySelector('.kcm-uc-today-strip');
    assert.ok(today, '今日速览固定带存在');
    assert.match(today.querySelector('.kcm-uc-ds-cost').textContent, /约 ¥/);
    assert.match(today.querySelector('.kcm-uc-ds-balance').textContent, /¥294\.42/);
    assert.ok(today.textContent.includes('缓存已省'), `今日带含缓存节省：${today.textContent}`);

    assert.equal(quotaMods[0].querySelector('.kcm-uc-scope-breakdown'), null, '配额区不再混入本地账本构成条');
    assert.equal(root.querySelectorAll('.kcm-uc-stat-card').length, 4);
    assert.ok(root.querySelector('.kcm-uc-scope-breakdown'), '区间区含调用类型构成条');
    const statText = [...root.querySelectorAll('.kcm-uc-stat-card')].map((el) => el.textContent).join(' ');
    assert.doesNotMatch(statText, /--/);
    assert.equal(root.querySelectorAll('.kcm-uc-four-bar [data-bucket]').length, 4);
  } finally { cleanup(context); }
});

test('主趋势三图同屏（Token/按量成本/按小时并排不切换）与 7/15 天切换、tooltip 与键盘焦点可用', () => {
  const context = createView();
  const { dom, doc, view, calls } = context;
  try {
    assert.equal(doc.querySelectorAll('.kcm-uc-trend-card svg').length, 3, '三张独立趋势图同屏并排');
    assert.equal(doc.querySelectorAll('.kcm-uc-mode-btn').length, 0, '无模式切换按钮');
    assert.equal(doc.querySelectorAll('[data-chart="tokens"] .kcm-uc-bar').length, 7);
    assert.equal(doc.querySelectorAll('[data-chart="cost"] .kcm-uc-bar').length, 7);
    assert.equal(doc.querySelectorAll('[data-chart="hourly"] .kcm-uc-bar').length, 24);

    doc.querySelector('.kcm-uc-trend-btn[data-days="15"]').click();
    assert.deepEqual(calls.trendDays, [15]);
    assert.equal(doc.querySelectorAll('[data-chart="tokens"] .kcm-uc-bar').length, 15);
    assert.equal(doc.querySelectorAll('[data-chart="cost"] .kcm-uc-bar').length, 15);

    const bar = doc.querySelector('[data-chart="tokens"] .kcm-uc-bar');
    bar.dispatchEvent(new dom.window.MouseEvent('mouseenter'));
    const tooltip = doc.querySelector('.kcm-uc-chart-tip');
    assert.equal(tooltip.hidden, false);
    bar.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(tooltip.hidden, true);

    assert.equal(Number(bar.getAttribute('tabindex')), 0);
    const next = bar.nextElementSibling;
    bar.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(doc.activeElement, next);
    assert.equal(Number(next.getAttribute('tabindex')), 0);
    assert.equal(Number(bar.getAttribute('tabindex')), -1);
    assert.equal(view.getStats().activeTimers, 0);
  } finally { cleanup(context); }
});

test('模型效率表区分订阅/按量，消耗去向默认订阅榜且可切按量榜与展开前 20', () => {
  const context = createView();
  const { doc, view, model } = context;
  try {
    const models = doc.querySelector('.kcm-uc-models-eff');
    assert.ok(models.textContent.includes('订阅') && models.textContent.includes('按量'));

    const top = doc.querySelector('.kcm-uc-top-sessions');
    assert.equal(top.closest('details'), null);
    const subTab = top.querySelector('[data-top-tab="sub"]');
    assert.equal(subTab.getAttribute('aria-pressed'), 'true', '默认显示订阅用量榜');
    assert.ok(top.querySelectorAll('tbody tr').length >= 5);
    assert.ok(top.textContent.includes('project-'), '显示项目目录名不显示标题');

    top.querySelector('[data-top-tab="cost"]').click();
    assert.equal(top.querySelector('[data-top-tab="cost"]').getAttribute('aria-pressed'), 'true');
    assert.ok(top.querySelectorAll('tbody tr').length === 5, '费用榜默认显示前 5');
    const row = top.querySelector('tbody tr');
    assert.match(row.title, /对话轮/);

    top.querySelector('.kcm-uc-top-expand').click();
    assert.ok(top.querySelectorAll('tbody tr').length > 5, '展开后显示超过 5 行（最多 20）');
    assert.equal(doc.querySelector('.kcm-uc-details').open, false);
    assert.ok(!doc.querySelector('.kcm-uc-details').querySelector('.kcm-uc-top-sessions'));

    view.update({ ...model, merged: { ...model.merged, modelsTable: [] } });
    assert.ok(models);
  } finally { cleanup(context); }
});

test('顶栏精简：日期默认收起、单刷新同时刷新与查找新会话、自定义日期应用生效', () => {
  const context = createView();
  const { doc, calls, view } = context;
  try {
    assert.equal(doc.querySelector('.kcm-uc-back'), null, '顶栏已移除返回会话按钮');
    const refreshBtn = doc.querySelector('.kcm-uc-refresh');
    refreshBtn.click();
    assert.equal(calls.discover, 1, '刷新一次合并触发查找新会话');
    assert.equal(calls.refresh, 0, '不再额外触发第二次 refreshDashboard（onDiscoverNew 已含强制刷新）');

    const dateBar = doc.querySelector('.kcm-uc-date-bar');
    assert.equal(dateBar.hidden, true, '日期输入默认收起不塞满顶栏');
    doc.querySelector('.kcm-uc-date-toggle').click();
    assert.equal(dateBar.hidden, false);
    doc.querySelector('.kcm-uc-date-from').value = '2026-12-01';
    doc.querySelector('.kcm-uc-date-to').value = '2026-12-10';
    doc.querySelector('.kcm-uc-date-apply').click();
    assert.deepEqual(calls.ranges.at(-1), { type: 'custom', fromDay: '2026-12-01', toDay: '2026-12-10' });

    doc.querySelector('[data-range="30d"]').click();
    assert.deepEqual(calls.ranges.at(-1), { type: '30d' });

    doc.querySelector('.kcm-uc-module[data-module-id="quota:normal"]').scrollIntoView = () => { context.focusedQuota = true; };
    view.focusQuota();
    assert.equal(context.focusedQuota, true);
  } finally { cleanup(context); }
});

test('设置弹层 6 开关实时回调、update 不销毁弹层、Esc 关闭，样式无全局裸标签与深蓝渐变', () => {
  const context = createView();
  const { dom, doc, view, model, calls } = context;
  try {
    doc.querySelector('.kcm-uc-open-settings').click();
    assert.equal(view.isSettingsOpen(), true);
    const backdrop = doc.querySelector('.kcm-uc-modal-backdrop');
    const modal = backdrop.querySelector('[role="dialog"]');
    assert.equal(modal.getAttribute('aria-modal'), 'true');
    const boxes = modal.querySelectorAll('input[type="checkbox"][data-setting]');
    assert.equal(boxes.length, 6);

    const subLatest = modal.querySelector('[data-setting="footerSubLatestOnly"]');
    subLatest.checked = false;
    subLatest.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(calls.settings.length, 1);
    assert.equal(calls.settings[0].footerSubLatestOnly, false);
    assert.deepEqual(Object.keys(calls.settings[0]).sort(), Object.keys(DEFAULT_UC_SETTINGS).sort());

    const policySelect = modal.querySelector('select[data-setting="policyMode"]');
    assert.ok(policySelect, '设置弹窗含 policyMode 下拉框');
    assert.deepEqual([...policySelect.querySelectorAll('option')].map(o => o.value), ['steady', 'balanced', 'saving']);
    assert.equal(policySelect.value, 'balanced', '默认均衡档');
    policySelect.value = 'saving';
    policySelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(calls.settings[calls.settings.length - 1].policyMode, 'saving', '切换 policyMode 触发 onSettingsChange');
    policySelect.value = 'not-a-mode';
    policySelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(calls.settings[calls.settings.length - 1].policyMode, 'balanced', '非法 policyMode 经 normalizeUcSettings 回退 balanced');

    modal.querySelector('.kcm-uc-rebuild-index').click();
    assert.equal(calls.rebuild, 1);
    view.update({ ...model, status: 'partial' });
    assert.equal(view.isSettingsOpen(), true);
    assert.equal(doc.querySelector('.kcm-uc-modal-backdrop'), backdrop);

    view.update({ ...model, status: 'loading', progress: { doneFiles: 2, totalFiles: 9 } });
    assert.match(doc.querySelector('.kcm-uc-status').textContent, /已处理 2 \/ 9 个文件/);

    backdrop.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(view.isSettingsOpen(), false);

    const s1 = ensurePageStyles(doc);
    assert.equal(s1, ensurePageStyles(doc));
    assert.doesNotMatch(PAGE_STYLES, /linear-gradient\([^)]*#(1|2)[0-9a-f]{2}[0-9a-f]{3}/i, '不再使用深蓝渐变 Hero 背景');
    assert.doesNotMatch(PAGE_STYLES, /--color-text-2/);
    assert.doesNotMatch(PAGE_STYLES, /(?:^|\n)\s*(?:table|button)\s*\{/);

    const root = doc.querySelector('.kcm-uc-root');
    view.destroy();
    assert.equal(root.isConnected, false);
    assert.equal(doc.querySelector('#sibling').textContent, '保留我');
  } finally { cleanup(context); }
});

test('设置弹窗缓存标定区：状态展示、启动错误回显、并发禁用与关闭/销毁清理 5s 定时器', async () => {
  const intervals = new Map();
  const cleared = [];
  let nextId = 1;
  const timers = {
    setInterval: (fn) => { const id = nextId++; intervals.set(id, fn); return id; },
    clearInterval: (id) => { cleared.push(id); intervals.delete(id); }
  };
  let state = {
    runningModel: null,
    jobs: {},
    profiles: {},
    models: [
      { model: 'DeepSeek/deepseek-flash', label: 'DeepSeek Flash' },
      { model: 'Other/new-model', label: 'New Model' }
    ]
  };
  const started = [];
  let cancelCalled = '';
  const context = createView({
    timers,
    callbacks: {
      onClose: () => {},
      onRefresh: () => {},
      onDiscoverNew: () => {},
      onRebuildIndex: () => {},
      onRangeChange: () => {},
      onTrendDaysChange: () => {},
      onSettingsChange: () => {},
      onRefreshQuota: () => {},
      onRefreshBalance: () => {},
      getCacheProbeState: () => state,
      onStartCacheProbe: async (m) => { started.push(m); return { ok: false, error: '模拟启动失败原因' }; },
      onCancelCacheProbe: (m) => { cancelCalled = m; }
    }
  });
  try {
    const { doc, view } = context;
    view.openSettings();
    const box = doc.querySelector('.kcm-uc-cache-probe-box');
    assert.ok(box, '设置弹窗含缓存标定区');
    assert.match(box.textContent, /内置历史初值/);
    assert.match(box.textContent, /未标定缓存参数，建议测试/);
    assert.equal(view.getStats().activeTimers, 1);

    box.querySelector('.kcm-uc-probe-start-btn').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(started, ['DeepSeek/deepseek-flash']);
    assert.match(box.querySelector('.kcm-uc-cache-probe-error').textContent, /模拟启动失败原因/);

    state = { ...state, runningModel: 'Other/new-model', jobs: { 'Other/new-model': { status: 'running', prefixes: [{ status: 'done' }] } } };
    for (const fn of [...intervals.values()]) fn();
    const dsStartBtn = box.querySelector('[data-probe-model="DeepSeek/deepseek-flash"] .kcm-uc-probe-start-btn');
    assert.equal(dsStartBtn.disabled, true, '其它模型测试中时禁用启动按钮');
    const cancelBtn = box.querySelector('.kcm-uc-probe-cancel-btn');
    assert.ok(cancelBtn, '运行中模型显示取消按钮');
    cancelBtn.click();
    assert.equal(cancelCalled, 'Other/new-model');

    view.closeSettings();
    assert.equal(view.getStats().activeTimers, 0);
    assert.ok(cleared.length >= 1);

    view.openSettings();
    assert.equal(view.getStats().activeTimers, 1);
    view.destroy();
    assert.equal(intervals.size, 0, '销毁后定时器全部清理');
  } finally {
    context.dom.window.close();
  }
});
