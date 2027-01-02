import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createUsageDashboardView } from '../src/usage-center/page-view.js';
import { PAGE_STYLES } from '../src/usage-center/page-styles.js';
import { mergeSummaries } from '../src/usage-center/wire-ledger.js';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';
import { formatCompactTokens } from '../src/usage-center/format.js';

function makeFixture(dayList) {
  const daily = {};
  const costByDay = {};
  for (const d of dayList) {
    daily[d.day] = {
      b: [...d.b], subB: [...d.b], hours: {}, requests: d.requests || 10,
      scopes: { turnMain: 5, turnSub: 2, session: 1, prediction: 1, unassigned: 1 },
      pricedTokens: 3000, unpricedCount: 0, unreadableCount: 0, subTokens: 0,
      models: {}, modelCostNano: {}, costNano: d.costNano || 0,
      api: {
        costNano: d.costNano || 0, pricedTokens: 3000,
        bucketAmountsNano: { inputOther: 0, cacheRead: 0, output: 0 },
        models: [], calls: d.cacheSavedNano > 0 ? 2 : 0, unpricedCount: 0, unreadableCount: 0,
        cacheSavedNano: d.cacheSavedNano || 0, peakCostNano: 0, offPeakCostNano: 0
      }
    };
    costByDay[d.day] = { pricedNano: d.costNano || 0, groupNano: { mainTurn: 0, subagent: 0, background: 0 }, pricedTokens: 0, hasUnpricedOrUnreadable: false };
  }
  return mergeSummaries([{ sessionId: 's1', cwdName: 'proj', state: { summary: { daily, costByDay } } }], {
    fromDay: dayList[0].day, toDay: dayList[dayList.length - 1].day, todayKey: dayList[dayList.length - 1].day, topLimit: 20
  });
}

const TWO_DAYS = [
  { day: '2026-12-23', b: [500, 25000, 100, 400], cacheSavedNano: 500_000_000, costNano: 2_000_000_000 },
  { day: '2026-12-24', b: [500, 25000, 100, 400], cacheSavedNano: 360_000_000, costNano: 2_000_000_000 }
];

function mountView({ sharedStorageUrl = 'https://example.test', merged } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="host"></div></body></html>', { url: sharedStorageUrl });
  const view = createUsageDashboardView({ doc: dom.window.document, getLocale: () => 'zh' });
  const container = dom.window.document.getElementById('host');
  view.mount(container);
  const data = merged || makeFixture(TWO_DAYS);
  const model = {
    merged: data, sharedQuota: { kimiRows: [], deepseek: { total: 100 } }, status: 'ready',
    progress: { doneFiles: 1, totalFiles: 1 }, rangePreset: '7d', trendDays: 7,
    settings: { ...DEFAULT_UC_SETTINGS }
  };
  view.update(model);
  return { dom, view, model };
}

test('卡片级模块顺序、来源徽标与多账号卡片', () => {
  const { dom, view, model } = mountView();
  view.update({ ...model, sharedQuota: { ...model.sharedQuota, kimiRows: [{ id: 'k1', label: '主', fiveHourPct: 20 }] } });
  const root = dom.window.document.querySelector('.kcm-uc-root');
  assert.equal(root.querySelector('.kcm-uc-q-title'), null, '四问句标题已移除');
  const firstModule = root.querySelector('.kcm-uc-modules > .kcm-uc-module');
  assert.equal(firstModule?.dataset.moduleId, 'quota:k1', '配额模块排在首屏第一位');
  assert.ok(firstModule.querySelector('.kcm-uc-channel-card'), '配额卡以模块渲染');
  assert.equal(root.querySelector('.kcm-uc-anchor-bar'), null, '旧锚点栏已移除');
  const tags = [...root.querySelectorAll('.kcm-uc-source-tag')].map((el) => el.textContent);
  assert.ok(tags.some((t) => t.includes('官方读数')));
  assert.ok(tags.some((t) => t.includes('本地账本')));
  assert.ok(tags.some((t) => t.includes('刊例')), '按量金额带刊例估算标签');

  assert.match(PAGE_STYLES, /\.kcm-uc-modules\s*\{[^}]*grid-template-columns:\s*repeat\(12/, '模块 12 栏网格样式存在');
  assert.match(PAGE_STYLES, /\.kcm-uc-module\s*\{[^}]*grid-column:\s*span var\(--kcm-span/, '模块按配置跨度占位');
  assert.equal(root.querySelector('.kcm-uc-back'), null);
});

test('总 Token 卡含重读与新处理同级双数字，[新处理 | 含重读] 切换交换主位并持久化', () => {
  const merged = makeFixture([{ day: '2026-12-24', b: [1000, 50000, 200, 800], cacheSavedNano: 1_250_000_000 }]);
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="host"></div></body></html>', { url: 'https://basis.test/' });
  const doc = dom.window.document;

  const v1 = createUsageDashboardView({ doc, getLocale: () => 'zh' });
  v1.mount(doc.getElementById('host'));
  const model = {
    merged, sharedQuota: { kimiRows: [], deepseek: {} }, status: 'ready', progress: { doneFiles: 1, totalFiles: 1 },
    rangePreset: '7d', trendDays: 7, settings: { ...DEFAULT_UC_SETTINGS }
  };
  v1.update(model);

  const card1 = doc.querySelector('.kcm-uc-stat-card[data-stat="total"]');
  assert.ok(card1, '总 Token 统计卡存在');
  const nums = card1.querySelectorAll('.kcm-uc-dual-num');
  assert.equal(nums.length, 2, '含重读与新处理两个同级数字同时展示');
  assert.equal(nums[0].textContent, formatCompactTokens(52000), '默认含重读在前');
  assert.equal(nums[1].textContent, formatCompactTokens(2000), '新处理同级副显');
  assert.equal(card1.querySelector('.kcm-uc-stat-val').textContent, formatCompactTokens(52000));
  assert.ok(card1.querySelector('.kcm-uc-stat-sub').textContent.includes('96.2%'), '副标直接露出缓存重读占比');

  const grossBtn = doc.querySelector('[data-basis="gross"]');
  const freshBtn = doc.querySelector('[data-basis="fresh"]');
  assert.equal(grossBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(freshBtn.getAttribute('aria-pressed'), 'false');

  freshBtn.click();
  assert.equal(doc.querySelector('.kcm-uc-stat-card[data-stat="total"] .kcm-uc-stat-val').textContent, formatCompactTokens(2000), '切到新处理后主强调为新处理');
  assert.equal(freshBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(dom.window.localStorage.getItem('kcm.ucenter.tokenBasis'), 'fresh');

  const v2 = createUsageDashboardView({ doc, getLocale: () => 'zh' });
  const host2 = doc.createElement('div');
  doc.body.appendChild(host2);
  v2.mount(host2);
  v2.update(model);
  assert.equal(host2.querySelector('.kcm-uc-stat-card[data-stat="total"] .kcm-uc-stat-val').textContent, formatCompactTokens(2000), '重新挂载后记住 fresh 口径');
  v2.destroy();
  v1.destroy();
});

test('mergeSummaries 汇总 cacheSavedNano：allTimeKpis 全量、rangeKpis 区间，互不污染', () => {
  const merged = makeFixture(TWO_DAYS);
  assert.equal(merged.allTimeKpis.cacheSavedNano, 860_000_000);
  const rangeOnlyFirst = mergeSummaries(
    [{ sessionId: 's1', state: { summary: {
      daily: {
        '2026-12-23': { b: [10, 10, 0, 10], requests: 1, costNano: 0, api: { cacheSavedNano: 123_000_000 } },
        '2026-12-24': { b: [10, 10, 0, 10], requests: 1, costNano: 0, api: { cacheSavedNano: 456_000_000 } }
      }, costByDay: {}
    } } }],
    { fromDay: '2026-12-23', toDay: '2026-12-23', todayKey: '2026-12-24' }
  );
  assert.equal(rangeOnlyFirst.rangeKpis.cacheSavedNano, 123_000_000, '区间 KPI 只汇总所选范围');
  assert.equal(rangeOnlyFirst.allTimeKpis.cacheSavedNano, 579_000_000, '全历史 KPI 汇总全部日期');
  void merged;
});

test('订阅与零按量场景：区间按量卡显示约 ¥0.00 且不出现 NaN/--', () => {
  const subOnly = makeFixture([{ day: '2026-12-24', b: [1000, 5000, 0, 500], cacheSavedNano: 0, costNano: 0 }]);
  const { dom } = mountView({ merged: subOnly });
  const card4 = dom.window.document.querySelector('.kcm-uc-stat-card[data-stat="cost"]');
  assert.equal(card4.querySelector('.kcm-uc-stat-val').textContent, '约 ¥0.00');
  assert.doesNotMatch(card4.textContent, /NaN|--/);
});
