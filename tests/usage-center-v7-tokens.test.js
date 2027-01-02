import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { createUsageDashboardView } from '../src/usage-center/page-view.js';
import { PAGE_STYLES } from '../src/usage-center/page-styles.js';
import { WIDGET_STYLES } from '../src/usage-center/widget-styles.js';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';
import { formatCompactTokens, formatInt } from '../src/usage-center/format.js';
import { mountUsageCenterEntry } from '../src/usage-center/entry.js';

function makeModel(rangeOverride = {}) {
  const allB = [1000, 50000, 200, 800]; // total = 52000, new = 1000+200+800 = 2000
  const rangeB = [5, 5, 0, 5]; // 区间值故意很小且不同
  return {
    merged: {
      rangeKpis: { b: rangeB, effectiveTokens: 15, cacheHitPercent: 50, requests: 12 },
      prevRangeKpis: { b: rangeB, effectiveTokens: 10, requests: 10 },
      allTimeKpis: { b: allB, totalTokens: 52000, effectiveTokens: 2000, cacheHitPercent: (50000 / 51200) * 100, requests: 888 },
      bucketTotals: rangeB, // 区间 bucketTotals 故意不等于全历史 b
      dailySeries: [], hourlySeries: [], modelsTable: [], modelGroups: [], scopeTable: {},
      todayDeepseek: { costNano: 0 },
      topSessions: { items: [], totalSessions: 0, readSessions: 0 },
      topSubscriptionSessions: { items: [], totalSessions: 0, readSessions: 0 },
      todayKey: '2026-12-25'
    },
    sharedQuota: { kimiRows: [], deepseek: { total: 10 } },
    status: 'ready', rangePreset: '7d', trendDays: 7,
    settings: { ...DEFAULT_UC_SETTINGS },
    ...rangeOverride
  };
}

function createView() {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="host"></div></body></html>', { url: 'https://example.test' });
  const view = createUsageDashboardView({ doc: dom.window.document, callbacks: { onTrendDaysChange() {} } });
  view.mount(dom.window.document.getElementById('host'));
  view.update(makeModel());
  return { dom, doc: dom.window.document, view };
}

test('区间四统计卡与四桶色条跟随 rangeKpis 区间联动（v4.0.1.14 起替代旧全历史写死指标带）', (t) => {
  const { dom, doc, view } = createView();
  t.after(() => { view.destroy(); dom.window.close(); });

  const cards = doc.querySelectorAll('.kcm-uc-stat-card');
  assert.equal(cards.length, 4);
  assert.equal(cards[0].querySelector('.kcm-uc-stat-val').textContent, formatCompactTokens(15), '默认含重读主数字 = 区间四桶总和 15');
  assert.equal(cards[2].querySelector('.kcm-uc-stat-val').textContent, '50.0%', '区间缓存命中率 5/(5+5)=50%');

  const legend = doc.querySelector('.kcm-uc-bucket-legend');
  assert.ok(legend.textContent.includes('33.3%'), `色条占比按区间总和 15 计算：${legend.textContent}`);
  const statText = [...doc.querySelectorAll('.kcm-uc-stat-card')].map((el) => el.textContent).join(' ');
  assert.doesNotMatch(statText, /52k|52,000/);

  view.update(makeModel({ rangePreset: '30d', merged: { ...makeModel().merged, rangeKpis: { b: [200, 100, 0, 100], effectiveTokens: 400, cacheHitPercent: 20, requests: 77, costNano: 0 } } }));
  const cards2 = doc.querySelectorAll('.kcm-uc-stat-card');
  assert.equal(cards2[0].querySelector('.kcm-uc-stat-val').textContent, formatCompactTokens(400), '切区间后总 Token 卡随之更新');
  assert.equal(cards2[2].querySelector('.kcm-uc-stat-val').textContent, '20.0%', '切区间后缓存命中率随之更新');
});

test('顶栏去掉「返回会话」，设置按钮与弹窗标题统一叫「显示设置」', (t) => {
  const { dom, doc, view } = createView();
  t.after(() => { view.destroy(); dom.window.close(); });
  assert.equal(doc.querySelector('.kcm-uc-back'), null, '不再有返回会话按钮');
  const header = doc.querySelector('.kcm-uc-header');
  assert.ok(!header.textContent.includes('返回会话'), `顶栏不得含返回文案：${header.textContent}`);

  const settingsBtn = doc.querySelector('.kcm-uc-open-settings');
  assert.ok(settingsBtn);
  assert.equal(settingsBtn.textContent, '显示设置');
  settingsBtn.click();
  const modalTitle = doc.querySelector('.kcm-uc-modal h2');
  assert.ok(modalTitle);
  assert.equal(modalTitle.textContent, '显示设置');
});

test('看板与挂件样式全部用 --font-ui 与原生 --text-* 字号变量，无 Schibsted 和裸像素 font-size', () => {
  for (const [name, css] of [['PAGE_STYLES', PAGE_STYLES], ['WIDGET_STYLES', WIDGET_STYLES]]) {
    assert.ok(!css.includes('Schibsted'), `${name} 不得再强制 Schibsted 自选数字字体`);
    assert.ok(!css.includes('--uc-font-num'), `${name} 不得残留 --uc-font-num`);
    const decls = css.match(/font-size\s*:\s*[^;}]+/gi) || [];
    assert.ok(decls.length >= 5);
    for (const d of decls) {
      assert.ok(/font-size\s*:\s*var\(--text-/.test(d), `${name} 存在非原生变量字号：${d}`);
    }
  }
  for (const token of ['var(--text-xs', 'var(--text-sm', 'var(--text-lg']) {
    assert.ok(PAGE_STYLES.includes(token), `PAGE_STYLES 应使用原生字号变量 ${token}`);
  }
});

test('左栏旧「今日单卡」与 pet-today 小字样式已彻底清理，不污染原生模块样式', () => {
  const css = fs.readFileSync(new URL('../content.css', import.meta.url), 'utf8');
  assert.equal(css.includes('ksb-today-mode'), false);
  assert.equal(css.includes('ksb-pet-today'), false);
});

test('顶栏无 back 按钮后，entry 打开看板初始焦点仍落在覆盖层内部', async (t) => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <aside class="side"><div class="col"><div class="sidebar-actions"><button class="btn-new-chat">新</button><button class="search">搜</button></div></div></aside>
  </body></html>`, { url: 'http://localhost/sessions/session_a', pretendToBeVisual: true });
  const { window } = dom;
  const controller = {
    init: async () => {}, getActivationAt: () => 0, getMaxContextSize: () => 1_000_000,
    getModelKind: () => 'subscription', getModelLabel: (m) => m, getModelBaseId: (m) => m,
    getMainSummaryForSession: () => null, getRecords: () => [],
    getSnapshot: () => ({ status: 'ready', lastRefreshAt: Date.now(), routeMapsReady: true }),
    getMerged: () => ({ range: {}, rangeKpis: { b: [0, 0, 0, 0] }, allTimeKpis: { b: [0, 0, 0, 0] }, modelsTable: [], dailySeries: [], hourlySeries: [], topSessions: { items: [] }, topSubscriptionSessions: { items: [] } }),
    refreshDashboard: async () => ({ status: 'ready', lastRefreshAt: Date.now() }),
    refreshActiveSession: async () => {},
    startDashboardLoop() {}, stopDashboardLoop() {}, setActiveSession() {}, startTailLoop() {}, stopTailLoop() {}, notifyActivity() {}, rebuildIndex: async () => {}, destroy() {}
  };
  const bridgeFeed = { getFocusedSessionId: () => '', getMainModelAlias: () => '', getSharedQuotaSnapshot: () => ({ kimiRows: [] }), subscribe: () => () => {}, dispose() {} };
  const widgets = { update() {}, setSettings: (s) => s, getSettings: () => ({}), dispose() {}, getStats: () => ({}) };
  const instance = mountUsageCenterEntry({
    doc: window.document, windowObj: window, bridgeFeed, widgets, controller,
    store: { getMeta: async () => null, setMeta: async () => {} },
    source: {}, housekeepingMs: 999_999,
    factories: { ensurePageStyles: () => {} }
  });
  t.after(() => { instance.teardown(); dom.window.close(); });
  await instance.ready;
  instance.open();
  await instance.whenSettled();
  await new Promise((r) => setTimeout(r, 60));
  const ov = window.document.getElementById('kcm-uc-overlay');
  assert.ok(ov, '覆盖层存在');
  assert.ok(!ov.querySelector('.kcm-uc-back'));
  assert.ok(ov.contains(window.document.activeElement), `初始焦点应在覆盖层内，实际 ${window.document.activeElement?.className}`);
});
