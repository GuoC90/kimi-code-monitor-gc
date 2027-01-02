import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createUsageDashboardView } from '../src/usage-center/page-view.js';
import { createSessionWidgets } from '../src/usage-center/session-widgets.js';
import { mountUsageCenterEntry } from '../src/usage-center/entry.js';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('终审 BLOCKING-1：真实项目名 wm_cli / wm-tools 不被误删，而 wm_<hex uuid> 工作区哈希仍被过滤', () => {
  const dom = new JSDOM('<!doctype html><body><div id="h"></div></body>', { url: 'http://localhost/' });
  const view = createUsageDashboardView({ doc: dom.window.document });
  view.mount(dom.window.document.querySelector('#h'));
  view.update({
    status: 'ready', trendDays: 7, rangePreset: '7d', settings: { ...DEFAULT_UC_SETTINGS },
    sharedQuota: { kimiRows: [], deepseek: null },
    merged: {
      modelsTable: [], dailySeries: [], hourlySeries: [],
      topSubscriptionSessions: {
        items: [
          { sessionId: 's1', shortId: 's1aaaa', cwdName: 'wm_cli', subTokens: 1000, subEffectiveTokens: 500, subB: [100, 900, 0, 0] },
          { sessionId: 's2', shortId: 's2bbbb', cwdName: 'wm_66666666-7777-8888-9999-000000000000', subTokens: 800, subEffectiveTokens: 400, subB: [80, 700, 0, 0] }
        ]
      },
      topSessions: { items: [], totalSessions: 2, readSessions: 2, excludedCount: 0 }
    }
  });
  const top = dom.window.document.querySelector('.kcm-uc-top-sessions');
  assert.match(top.textContent, /wm_cli/, '真实项目目录名 wm_cli（wm_ 下划线但非哈希）必须正常显示');
  assert.doesNotMatch(top.textContent, /wm_fd5693da/, 'wm_<uuid> 工作区哈希仍不得显示');
  view.destroy();
  dom.window.close();
});

test('终审 BLOCKING-2：设置弹窗内 Tab 首尾循环、Shift+Tab 不逃出弹窗、外部焦点拉回、关闭后焦点归还', () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="h"></div></body></html>', { url: 'http://localhost/' });
  const doc = dom.window.document;
  const win = dom.window;
  const view = createUsageDashboardView({ doc });
  view.mount(doc.querySelector('#h'));
  view.update({
    status: 'ready', trendDays: 7, rangePreset: '7d', settings: { ...DEFAULT_UC_SETTINGS },
    sharedQuota: { kimiRows: [], deepseek: null },
    merged: { modelsTable: [], topSessions: { items: [] }, topSubscriptionSessions: { items: [] } }
  });
  doc.querySelector('.kcm-uc-open-settings').click();
  assert.equal(view.isSettingsOpen(), true);
  const modal = doc.querySelector('.kcm-uc-modal-backdrop [role="dialog"]');
  const focusables = [...modal.querySelectorAll('button, input, select, textarea, [tabindex]')].filter(el => !el.disabled && el.getAttribute('tabindex') !== '-1');
  const first = focusables[0];
  const last = focusables[focusables.length - 1];

  first.focus();
  first.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(doc.activeElement, last, '在首个开关上按 Shift+Tab 应循环到弹窗最后一个按钮');

  last.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', shiftKey: false, bubbles: true, cancelable: true }));
  assert.equal(doc.activeElement, first, '在最后一个按钮上按 Tab 应循环回首个开关');

  const outside = doc.querySelector('.kcm-uc-refresh');
  outside.focus();
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.ok(modal.contains(doc.activeElement), '焦点在弹窗外按 Tab 必须拉回弹窗内');

  view.closeSettings();
  assert.equal(doc.activeElement, doc.querySelector('.kcm-uc-open-settings'), '关闭弹窗后焦点恢复到「显示设置」按钮');
  view.destroy();
  dom.window.close();
});

test('终审 BLOCKING-3：双榜 cwd 异步补齐在途去重，慢返回期间多次重建只读一次同一 SID', async () => {
  const dom = new JSDOM('<!doctype html><html><body><aside class="side"><div class="sidebar-actions"><button class="search">s</button></div></aside></body></html>', { url: 'http://localhost/sessions/session_cur' });
  let cwdReadsForTarget = 0;
  const vmUpdates = [];
  const controller = {
    init: async () => {}, getActivationAt: () => 0, getMaxContextSize: () => 1_000_000,
    getMainSummaryForSession: () => null, getMerged: () => ({
      todayKey: '2026-12-24', range: { fromDay: '2026-12-18', toDay: '2026-12-24' },
      rangeKpis: { b: [0, 0, 0, 0] }, prevRangeKpis: { b: [0, 0, 0, 0] }, bucketTotals: [0, 0, 0, 0],
      dailySeries: [], modelsTable: [], topSessions: { items: [] },
      topSubscriptionSessions: {
        items: [{ sessionId: 'session_target_cwd', shortId: 'tgt123', cwdName: '', subTokens: 100, subEffectiveTokens: 50, subB: [50, 50, 0, 0] }]
      }
    }),
    getSnapshot: () => ({ status: 'ready', progress: {} }), getRecords: () => [],
    refreshDashboard: async () => ({}), refreshActiveSession: async () => {},
    startDashboardLoop() {}, stopDashboardLoop() {}, startTailLoop() {}, stopTailLoop() {}, setActiveSession() {}, notifyActivity() {}, destroy() {}
  };
  const store = { getMeta: async () => null, setMeta: async () => {} };
  const source = {
    readSessionCwd: async (sid) => {
      if (sid === 'session_target_cwd') {
        cwdReadsForTarget += 1;
        await sleep(80);
      }
      return { cwdName: 'wm-tools', createdAt: 1 };
    },
    readContextSummary: async () => null
  };
  const bridgeFeed = {
    getFocusedSessionId: () => 'session_cur', getMainModelAlias: () => '',
    getSharedQuotaSnapshot: () => ({ kimiRows: [], deepseek: null }),
    subscribe: () => () => {}, dispose() {}
  };
  const entry = mountUsageCenterEntry({
    doc: dom.window.document, windowObj: dom.window, bridgeFeed, source, store, controller,
    getLocale: () => 'zh', housekeepingMs: 999_999,
    factories: {
      ensurePageStyles: () => {},
      createWidgets: () => ({ update() {}, setSettings: s => s, getSettings: () => ({}), dispose() {}, getStats: () => ({}) }),
      createView: () => ({ mount() {}, update: (vm) => vmUpdates.push(vm), isSettingsOpen: () => false, focusQuota() {}, destroy() {} })
    }
  });
  try {
    await entry.ready;
    entry.open();
    await entry.whenSettled();
    // 首个慢请求尚未返回期间重复触发同步（打开流程已并行多次触发 buildViewModel）
    await sleep(10);
    entry.housekeepingTick();
    await sleep(10);
    entry.housekeepingTick();
    await sleep(150);
    assert.equal(cwdReadsForTarget, 1, `同一 SID 在慢请求未完成期间重复触发，应只读 1 次，实际读了 ${cwdReadsForTarget} 次`);
    const lastVm = vmUpdates[vmUpdates.length - 1];
    assert.equal(lastVm.merged.topSubscriptionSessions.items[0].cwdName, 'wm-tools');
  } finally {
    entry.teardown();
    dom.window.close();
  }
});

test('提醒文案自洽：近触发线提示行不显示「还够 N 步」大数字矛盾，可见区不显「上下文余」且无旧弹层按钮', () => {
  const now = Date.now();
  const dom = new JSDOM('<!doctype html><body><div class="composer-card"><textarea></textarea></div></body>', { url: 'http://localhost/' });
  const widgets = createSessionWidgets({ doc: dom.window.document, storage: null, getLocale: () => 'zh' });
  try {
    widgets.update({
      sessionId: 's', settings: { ...DEFAULT_UC_SETTINGS },
      mainSummary: { turns: {}, turnOrder: [], context: { lastRequestAt: now - 60_000, lastCacheHitRatio: 0.99, recentStepDeltas: [2500, 2500, 2500] } },
      nativeContext: { tokens: { used: 840_000, max: 1_000_000 }, groups: [] },
      nativeSampleAt: now,
      currentModelKind: 'subscription', modelMaxContextSize: 1_000_000, now
    });
    const bar = dom.window.document.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar);
    assert.doesNotMatch(bar.textContent, /还够 \d+ 步/, `不应把步数写进警告造成自相矛盾：${bar.textContent}`);
    assert.ok(!bar.textContent.includes('上下文余'), bar.textContent);
    assert.equal(bar.querySelector('.kcm-uc-budget-btn'), null);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});
