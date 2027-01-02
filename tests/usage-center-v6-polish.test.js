import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createUsageDashboardView } from '../src/usage-center/page-view.js';
import { mergeSummaries } from '../src/usage-center/wire-ledger.js';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';
import { createSessionWidgets } from '../src/usage-center/session-widgets.js';
import { formatCompactTokens } from '../src/usage-center/format.js';
import { createKapUsageSource } from '../src/usage-center/kap-source.js';
import { mountUsageCenterEntry } from '../src/usage-center/entry.js';

const NOW = 10_000_000;

function daySummary(index, day) {
  const b = [1000 + index, 5000 + index * 10, 20 + index, 300 + index];
  return {
    day,
    summary: {
      b, subB: [...b],
      hours: { '9': { b: [...b], costNano: 1000000 }, '14': { b: [2000, 30000, 10, 400], costNano: 2000000 } },
      requests: 3, scopes: { turnMain: 2, turnSub: 1, session: 0, prediction: 0, unassigned: 0 },
      pricedTokens: 400, unpricedCount: 0, unreadableCount: 0, subTokens: 0,
      models: {}, modelCostNano: {}, costNano: 1_000_000 * index,
      api: { costNano: 1_000_000 * index, pricedTokens: 400, bucketAmountsNano: {}, models: [], calls: 1, unpricedCount: 0, unreadableCount: 0, cacheSavedNano: 0, peakCostNano: 0, offPeakCostNano: 0 }
    }
  };
}

function makeMerged() {
  const daily = {};
  const costByDay = {};
  for (let i = 5; i <= 24; i += 1) {
    const day = `2026-12-${String(i).padStart(2, '0')}`;
    const item = daySummary(i, day);
    daily[day] = item.summary;
    costByDay[day] = { pricedNano: item.summary.costNano, groupNano: { mainTurn: 1, subagent: 0, background: 0 }, pricedTokens: 400, hasUnpricedOrUnreadable: false };
  }
  const merged = mergeSummaries([{ sessionId: 'session_base', cwdName: 'proj', state: { summary: { daily, costByDay } } }], {
    fromDay: '2026-12-05', toDay: '2026-12-24', todayKey: '2026-12-24', topLimit: 20
  });
  return merged;
}

function createView() {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="host"></div></body></html>', { url: 'https://example.test' });
  const view = createUsageDashboardView({
    doc: dom.window.document,
    callbacks: { onTrendDaysChange() {} }
  });
  view.mount(dom.window.document.getElementById('host'));
  const model = {
    merged: makeMerged(),
    sharedQuota: { kimiRows: [], deepseek: { total: 100 } },
    status: 'ready',
    rangePreset: '7d', trendDays: 7,
    settings: { ...DEFAULT_UC_SETTINGS }
  };
  view.update(model);
  return { dom, doc: dom.window.document, view, model };
}

test('趋势区：取消 Token/按量成本/按小时模式切换，三图同屏并排，零柱顶撞字', (t) => {
  const { dom, doc, view } = createView();
  t.after(() => { view.destroy(); dom.window.close(); });
  assert.equal(doc.querySelectorAll('.kcm-uc-mode-btn').length, 0, '不得再有 Token/按量成本/按小时切换按钮');
  assert.equal(doc.querySelectorAll('.kcm-uc-trend-card svg').length, 3, '三张小图同屏并排渲染');
  assert.equal(doc.querySelectorAll('[data-chart="tokens"] .kcm-uc-bar').length, 7);
  assert.ok(doc.querySelectorAll('[data-chart="cost"] .kcm-uc-bar').length > 0, '按量成本图直接可见不需切换');
  assert.equal(doc.querySelectorAll('[data-chart="hourly"] .kcm-uc-bar').length, 24, '24 小时分布直接可见不需切换');
  assert.equal(doc.querySelectorAll('.kcm-uc-bar-top').length, 0, '柱顶不得再堆会重叠的数字标签');

  // 时间范围切换（7/15 天）只改日趋势天数，不切换图种
  doc.querySelector('.kcm-uc-trend-btn[data-days="15"]')?.click();
  assert.equal(doc.querySelectorAll('[data-chart="tokens"] .kcm-uc-bar').length, 15, '点 15 天必须真的显示 15 根柱');
  assert.equal(doc.querySelectorAll('[data-chart="cost"] .kcm-uc-bar').length, 15);
  assert.equal(doc.querySelectorAll('.kcm-uc-trend-card svg').length, 3, '切天数后仍是三图同屏');
});

test('趋势三图各自悬停/键盘显示对应浮层（按量图含 ¥），Esc 关闭', (t) => {
  const { dom, doc, view } = createView();
  t.after(() => { view.destroy(); dom.window.close(); });
  const hourlyBar = doc.querySelectorAll('[data-chart="hourly"] .kcm-uc-bar')[14];
  assert.ok(hourlyBar);
  hourlyBar.dispatchEvent(new dom.window.MouseEvent('mouseenter'));
  const tip = doc.querySelector('.kcm-uc-chart-tip');
  assert.equal(tip.hidden, false);
  assert.ok(tip.textContent.length > 0);

  const costBar = doc.querySelector('[data-chart="cost"] .kcm-uc-bar');
  costBar.dispatchEvent(new dom.window.MouseEvent('mouseenter'));
  assert.match(tip.textContent, /¥/, '成本图 tooltip 应含金额');

  hourlyBar.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(tip.hidden, true);
});

test('消耗去向：主文案显示会话标题、副行显示项目名，不再用会话短哈希打头', (t) => {
  const { dom, doc, view, model } = createView();
  t.after(() => { view.destroy(); dom.window.close(); });
  const item = {
    sessionId: 'session_3bdb91e9-38d6', shortId: '3bdb91e9', cwdName: 'kimi-code-monitor-gc',
    sessionTitle: 'dsh token看板插件升级计划',
    subTokens: 10000, subEffectiveTokens: 3000, costNano: 50000000, pricedTokens: 100,
    groupNano: { mainTurn: 1, subagent: 0, background: 0 }
  };
  view.update({
    ...model,
    merged: {
      ...model.merged,
      topSessions: { items: [item], totalSessions: 1, readSessions: 1 },
      topSubscriptionSessions: { items: [item], totalSessions: 1, readSessions: 1 }
    }
  });
  const top = doc.querySelector('.kcm-uc-top-sessions');
  const titleNode = top.querySelector('.kcm-uc-session-title');
  assert.ok(titleNode, '会话单元格应渲染标题节点');
  assert.equal(titleNode.textContent, 'dsh token看板插件升级计划');
  assert.equal(top.querySelector('.kcm-uc-session-sub').textContent, 'kimi-code-monitor-gc');
  assert.equal(titleNode.parentElement.textContent.includes('3bdb91e9'), false, '主显示不得再拿哈希短号当标题');
});

test('kap-source readSessionCwd：同源 state.json 带出会话 title，绝不带出 lastPrompt 正文', async () => {
  const sessionsRoot = '/home/test/.kimi-code/sessions';
  const ws = `${sessionsRoot}/wd_x_abcd`;
  const sp = `${ws}/session_alpha`;
  const ap = `${sp}/agents`;
  const jsonRes = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const dir = (name, path) => ({ name, path, is_dir: true });
  const fetchImpl = async (url) => {
    const u = new URL(String(url), 'http://127.0.0.1:63970');
    if (u.pathname === '/api/v1/meta') return jsonRes({ data: { home_dir: '/home/test/.kimi-code' } });
    if (u.pathname === '/api/v1/fs:browse') {
      const p = u.searchParams.get('path');
      const wrap = (arr) => jsonRes({ code: 0, data: { entries: arr } });
      if (p === sessionsRoot) return wrap([dir('wd_x_abcd', ws)]);
      if (p === ws) return wrap([dir('session_alpha', sp)]);
      if (p === ap) return wrap([dir('main', `${ap}/main`), { name: 'wire.jsonl', path: `${ap}/wire.jsonl`, is_dir: false }]);
      return wrap([]);
    }
    if (u.pathname === '/api/v1/fs:content') {
      return jsonRes({ code: 0, data: { cwd: '/code/kimi-code-monitor-gc', createdAt: 123456, title: 'dsh token看板插件升级计划', lastPrompt: '秘密提问正文' } });
    }
    return jsonRes({}, 404);
  };
  const source = createKapUsageSource({ fetchImpl, baseUrl: 'http://127.0.0.1:63970/' });
  const res = await source.readSessionCwd('session_alpha');
  assert.ok(res, 'readSessionCwd 应返回结果');
  assert.equal(res.cwdName, 'kimi-code-monitor-gc');
  assert.equal(res.title, 'dsh token看板插件升级计划', '应带出会话标题');
  assert.equal(JSON.stringify(res).includes('秘密提问正文'), false, '绝不带出提问正文');
});

function createStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

function makeToolDom() {
  return new JSDOM(`<!doctype html><html><body><main><div class="composer-card"><textarea class="composer-text"></textarea>
    <div class="toolbar"><div class="toolbar-left"><button type="button">+</button></div>
    <div class="toolbar-right"><button type="button" class="ctx-trigger"></button><button type="button" class="model-select">K3.2 Flash</button></div>
    </div></div></main></body></html>`, { url: 'https://example.test/sessions/s' });
}

function toolInput(used = 300_000, overrides = {}) {
  return {
    sessionId: 's', settings: { ...DEFAULT_UC_SETTINGS },
    mainSummary: { turns: {}, turnOrder: [], sessionMain: { totalB: [3000, 197000, 0, 3200], costNano: 860_000_000 }, context: { lastRequestAt: NOW - 3 * 60_000, lastCacheHitRatio: 0.98, recentStepDeltas: [] } },
    nativeContext: { tokens: { used, max: 1_000_000 } },
    currentModelKind: 'subscription', currentModelAlias: 'kimi-code/k3.2-flash', modelMaxContextSize: 1_000_000,
    now: NOW, ...overrides
  };
}

function mountTool(t, initialSettings = {}) {
  const dom = makeToolDom();
  const widgets = createSessionWidgets({ doc: dom.window.document, storage: createStorage(), getLocale: () => 'zh', initialSettings: { ...DEFAULT_UC_SETTINGS, ...initialSettings } });
  t.after(() => widgets.dispose());
  return { dom, doc: dom.window.document, widgets };
}

function makeRingsQuota(kimiRows, dsTotal = 290.31) {
  return { kimiRows, deepseek: { total: dsTotal, granted: 10, paid: Math.max(0, dsTotal - 10) } };
}

test('输入框工具栏永久零注入：订阅/DeepSeek/切渠道均不出现双环、DS 徽章或药丸，下方仅中性常驻行', (t) => {
  const { doc, widgets } = mountTool(t);
  widgets.update(toolInput(300_000, {
    sharedQuota: makeRingsQuota([
      { id: 'kimi-current', label: '主', fiveHourPct: 53, monthPct: 46, fiveHourResetMs: NOW + 3_600_000, monthResetMs: NOW + 5 * 86_400_000 },
      { id: 'provider:Kimi For Coding', label: 'Kimi For Coding', fiveHourPct: 72, monthPct: 91 }
    ])
  }));
  assert.equal(doc.querySelector('.toolbar-right .kcm-uc-toolbar-rings'), null);
  assert.equal(doc.querySelector('.kcm-uc-toolbar-slot'), null);
  assert.equal(doc.querySelector('.kcm-uc-toolbar-pill'), null);
  assert.equal(doc.querySelector('.toolbar-right [data-kcm-uc-owner]'), null);
  assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', '下方为中性常驻信息行无按钮');
  assert.equal(doc.querySelector('.kcm-uc-inline-bar').querySelectorAll('button').length, 0);
  assert.equal(doc.querySelector('.model-select').textContent, 'K3.2 Flash', '模型选择器不受干扰');

  widgets.update(toolInput(300_000, { currentModelAlias: 'Kimi For Coding/k3.2-flash', sharedQuota: makeRingsQuota([{ id: 'provider:Kimi For Coding', label: 'Kimi For Coding', fiveHourPct: 88, monthPct: 65 }]) }));
  assert.equal(doc.querySelector('.kcm-uc-toolbar-rings'), null, '切渠道也不出工具栏双环');

  widgets.update(toolInput(300_000, { currentModelAlias: 'DeepSeek/deepseek-flash', currentModelKind: 'priced', sharedQuota: makeRingsQuota([], 290.31) }));
  assert.equal(doc.querySelector('.kcm-uc-ds-balance-badge'), null, '切 DeepSeek 不再出工具栏余额徽章');
  assert.equal(doc.querySelector('.toolbar-right [data-kcm-uc-owner]'), null);
});

test('composerDockEnabled=false 移除行；reminderEnabled=false 仅保留中性常驻行；工具栏始终无注入', (t) => {
  const { doc, widgets } = mountTool(t);
  widgets.update(toolInput(845_000, { sharedQuota: makeRingsQuota([{ id: 'kimi-current', fiveHourPct: 30, monthPct: 20 }]) }));
  assert.ok(doc.querySelector('.kcm-uc-inline-bar'), '默认开启时近触发线出下方提示行');
  assert.equal(doc.querySelector('.kcm-uc-toolbar-pill'), null);
  assert.equal(doc.querySelector('.toolbar-right [data-kcm-uc-owner]'), null);

  widgets.setSettings({ composerDockEnabled: false });
  assert.equal(doc.querySelector('.kcm-uc-inline-bar'), null, 'composerDockEnabled=false 时下方提示行也移除');
  assert.equal(doc.querySelector('.toolbar-right [data-kcm-uc-owner]'), null);

  widgets.update(toolInput(845_000, { settings: { ...DEFAULT_UC_SETTINGS, composerDockEnabled: true, reminderEnabled: false } }));
  assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle');
  assert.equal(doc.querySelector('.kcm-uc-inline-bar').querySelectorAll('button').length, 0);
});

test('entry：旧缓存只有项目名没有 title 时自动补拉一次，且补拉完成后看板立即刷新出 sessionTitle', async (t) => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <aside class="side"><div class="col"><div class="sidebar-actions"><button class="btn-new-chat">新</button><button class="search">搜</button></div></div></aside>
  </body></html>`, { url: 'http://localhost/sessions/session_a', pretendToBeVisual: true });
  const { window } = dom;
  const item = { sessionId: 'session_a', shortId: '3bdb91e9', cwdName: '', costNano: 1, pricedTokens: 10, subTokens: 10, subEffectiveTokens: 5, groupNano: { mainTurn: 1, subagent: 0, background: 0 } };
  const vms = [];
  let cwdCalls = 0;
  let controllerOnChange = null;
  const controller = {
    init: async () => {}, getActivationAt: () => 0, getMaxContextSize: () => 1_000_000, getLoopControl: () => null,
    getModelKind: () => 'subscription', getModelLabel: (m) => m, getModelBaseId: (m) => m,
    getMainSummaryForSession: () => null, getMainLiveTurn: () => null,
    getSnapshot: () => ({ status: 'ready', lastRefreshAt: Date.now(), routeMapsReady: true }),
    getMerged: () => ({
      range: { fromDay: '2026-12-18', toDay: '2026-12-24' }, rangeKpis: { b: [0, 0, 0, 0] },
      modelsTable: [], modelGroups: [], scopeTable: {}, bucketTotals: [0, 0, 0, 0],
      todayDeepseek: { costNano: 0 }, dailySeries: [], hourlySeries: [],
      topSessions: { items: [item], totalSessions: 1, readSessions: 1 },
      topSubscriptionSessions: { items: [item], totalSessions: 1, readSessions: 1 }
    }),
    refreshDashboard: async () => ({ status: 'ready', lastRefreshAt: Date.now() }),
    refreshActiveSession: async () => { controllerOnChange?.({ status: 'idle' }); },
    startDashboardLoop() {}, stopDashboardLoop() {}, setActiveSession() {}, startTailLoop() {}, stopTailLoop() {}, notifyActivity() {}, rebuildIndex: async () => {}, destroy() {}
  };
  const store = {
    getMeta: async (k) => (k === 'cwdCache' ? { 'session_a': { name: 'proj', createdAt: 1 } } : null),
    setMeta: async () => {}
  };
  const source = {
    readSessionCwd: async (sid) => { cwdCalls += 1; return { cwdName: 'kimi-code-monitor-gc', title: 'dsh token看板插件升级计划', createdAt: 1 }; }
  };
  const bridgeFeed = { getFocusedSessionId: () => 'session_a', getMainModelAlias: () => 'k', getSharedQuotaSnapshot: () => ({ kimiRows: [] }), getQuotaSamples: () => [], subscribe: () => () => {}, dispose() {} };
  const widgets = { update() {}, setSettings: (s) => s, getSettings: () => ({}), dispose() {}, getStats: () => ({}) };

  const instance = mountUsageCenterEntry({
    doc: window.document, windowObj: window, bridgeFeed, widgets, store, source,
    housekeepingMs: 999_999, getLocale: () => 'zh',
    factories: {
      createController: ({ onChange }) => { controllerOnChange = onChange; return controller; },
      ensurePageStyles: () => {},
      createView: () => ({ mount() {}, update: (vm) => vms.push(vm), destroy() {}, getStats: () => ({}) })
    }
  });
  t.after(() => { instance.teardown(); dom.window.close(); });

  await instance.ready;
  instance.open();
  await instance.whenSettled();
  await new Promise((r) => setTimeout(r, 120));

  assert.ok(cwdCalls >= 1, '旧缓存无 title 字段应触发一次补拉而非永远跳过');
  const withTitle = [...vms].reverse().find((vm) => vm.merged?.topSubscriptionSessions?.items?.[0]?.sessionTitle);
  assert.ok(withTitle, `最后一次刷新 vm 应带 sessionTitle，实际：${JSON.stringify(vms.at(-1)?.merged?.topSubscriptionSessions?.items?.[0])}`);
  assert.equal(withTitle.merged.topSubscriptionSessions.items[0].sessionTitle, 'dsh token看板插件升级计划');
});


test('终审R1-B1：entry 在默认 7d 范围下点 15 天，Token/成本柱数严格变 15 且首屏 KPI 不被拉宽污染', async (t) => {
  const { usageDayKey } = await import('../src/metrics.js');
  const dom = new JSDOM(`<!doctype html><html><body>
    <aside class="side"><div class="col"><div class="sidebar-actions"><button class="btn-new-chat">新</button><button class="search">搜</button></div></div></aside>
  </body></html>`, { url: 'http://localhost/sessions/session_a', pretendToBeVisual: true });
  const { window } = dom;
  const doc = window.document;
  const todayKey = usageDayKey(new Date());
  const allDays = [];
  for (let i = 29; i >= 0; i -= 1) {
    const d = new Date(`${todayKey}T12:00:00`);
    d.setDate(d.getDate() - i);
    allDays.push({ day: usageDayKey(d), b: [10, 100, 1, 5], costNano: 1_000_000_000, requests: 3, models: [] });
  }
  const inRange = (day, from, to) => (!from || day >= from) && (!to || day <= to);

  const controller = {
    init: async () => {}, getActivationAt: () => 0, getMaxContextSize: () => 1_000_000, getLoopControl: () => null,
    getModelKind: () => 'subscription', getModelLabel: (m) => m, getModelBaseId: (m) => m,
    getMainSummaryForSession: () => null, getMainLiveTurn: () => null, getRecords: () => [],
    getSnapshot: () => ({ status: 'ready', lastRefreshAt: Date.now(), routeMapsReady: true }),
    getMerged: (opts = {}) => {
      const filtered = allDays.filter((d) => inRange(d.day, opts.fromDay, opts.toDay));
      const b = [0, 0, 0, 0];
      for (const d of filtered) for (let i = 0; i < 4; i += 1) b[i] += d.b[i];
      return {
        range: { fromDay: opts.fromDay, toDay: opts.toDay }, rangeKpis: { b }, todayKey,
        modelsTable: [], scopeTable: {}, bucketTotals: b, dailySeries: filtered, hourlySeries: [],
        todayDeepseek: { costNano: 0 },
        topSessions: { items: [], totalSessions: 0, readSessions: 0 },
        topSubscriptionSessions: { items: [], totalSessions: 0, readSessions: 0 }
      };
    },
    refreshDashboard: async () => ({ status: 'ready', lastRefreshAt: Date.now() }),
    refreshActiveSession: async () => {},
    startDashboardLoop() {}, stopDashboardLoop() {}, setActiveSession() {}, startTailLoop() {}, stopTailLoop() {}, notifyActivity() {}, rebuildIndex: async () => {}, destroy() {}
  };
  const bridgeFeed = { getFocusedSessionId: () => '', getMainModelAlias: () => 'k', getSharedQuotaSnapshot: () => ({ kimiRows: [], deepseek: null }), getQuotaSamples: () => [], subscribe: () => () => {}, dispose() {} };
  const widgets = { update() {}, setSettings: (s) => s, getSettings: () => ({}), dispose() {}, getStats: () => ({}) };

  const instance = mountUsageCenterEntry({
    doc, windowObj: window, bridgeFeed, widgets, controller,
    store: { getMeta: async () => null, setMeta: async () => {} },
    source: { readSessionCwd: async () => null },
    housekeepingMs: 999_999, getLocale: () => 'zh',
    factories: { ensurePageStyles: () => {} }
  });
  t.after(() => { instance.teardown(); dom.window.close(); });

  await instance.ready;
  instance.open();
  await instance.whenSettled();
  await new Promise((r) => setTimeout(r, 200));

  const overlay = doc.getElementById('kcm-uc-overlay');
  assert.ok(overlay, '覆盖层已挂载');
  const bars7 = overlay.querySelectorAll('[data-chart="tokens"] .kcm-uc-bar').length;
  assert.equal(bars7, 7, `默认 7d 应为 7 根柱，实际 ${bars7}`);
  const kpiBefore = overlay.querySelector('.kcm-uc-stat-card .kcm-uc-stat-val')?.textContent;
  assert.ok(kpiBefore, '切趋势天数前首屏区间统计卡有真实数值');

  overlay.querySelector('.kcm-uc-trend-btn[data-days="15"]').click();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(overlay.querySelectorAll('[data-chart="tokens"] .kcm-uc-bar').length, 15, '点 15 天后 Token 趋势必须真实为 15 根');
  assert.equal(overlay.querySelectorAll('[data-chart="cost"] .kcm-uc-bar').length, 15, '按量成本趋势同步为 15 根');
  assert.equal(overlay.querySelector('.kcm-uc-stat-card .kcm-uc-stat-val')?.textContent, kpiBefore, '切趋势天数不得污染首屏 7 天区间 KPI');
});

test('宿主整体替换 .toolbar-right 后重绘，工具栏依然零 KCM 节点且提示行幂等唯一', (t) => {
  const { doc, widgets } = mountTool(t);
  widgets.update(toolInput(845_000, { sharedQuota: makeRingsQuota([{ id: 'kimi-current', fiveHourPct: 40, monthPct: 30 }]) }));
  const oldBar = doc.querySelector('.toolbar-right');
  assert.equal(oldBar.querySelectorAll('[data-kcm-uc-owner]').length, 0);

  const newBar = doc.createElement('div');
  newBar.className = 'toolbar-right';
  newBar.innerHTML = '<button type="button" class="ctx-trigger"></button><button type="button" class="model-select">K3.2 Flash</button>';
  oldBar.replaceWith(newBar);

  widgets.update(toolInput(845_000, { sharedQuota: makeRingsQuota([{ id: 'kimi-current', fiveHourPct: 40, monthPct: 30 }]) }));
  assert.equal(newBar.querySelectorAll('[data-kcm-uc-owner]').length, 0, '新工具栏零注入');
  assert.equal(doc.querySelectorAll('.kcm-uc-toolbar-slot').length, 0);
  assert.equal(doc.querySelectorAll('.kcm-uc-inline-bar').length, 1, '下方提示行最多一条不重复');
});

test('终审R1-B3：非焦点会话补拉途中关闭看板，v2 title 缓存仍持久化到 store（重启不必重拉）', async (t) => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <aside class="side"><div class="col"><div class="sidebar-actions"><button class="btn-new-chat">新</button><button class="search">搜</button></div></div></aside>
  </body></html>`, { url: 'http://localhost/sessions/session_a', pretendToBeVisual: true });
  const { window } = dom;
  const itemB = { sessionId: 'session_b_nonfocus', shortId: 'b123', cwdName: '', subTokens: 10, subEffectiveTokens: 5, costNano: 1, pricedTokens: 10, groupNano: {} };
  const metaWrites = [];
  const store = {
    getMeta: async (k) => (k === 'cwdCache' ? { session_a: { v: 2, name: 'pa', title: '会话A' } } : null),
    setMeta: async (k, v) => { metaWrites.push({ k, v }); }
  };
  const controller = {
    init: async () => {}, getActivationAt: () => 0, getMaxContextSize: () => 1_000_000, getLoopControl: () => null,
    getModelKind: () => 'subscription', getModelLabel: (m) => m, getModelBaseId: (m) => m,
    getMainSummaryForSession: () => null, getMainLiveTurn: () => null, getRecords: () => [],
    getSnapshot: () => ({ status: 'ready', lastRefreshAt: Date.now(), routeMapsReady: true }),
    getMerged: () => ({
      range: {}, rangeKpis: { b: [0, 0, 0, 0] }, modelsTable: [], scopeTable: {}, bucketTotals: [0, 0, 0, 0],
      todayDeepseek: { costNano: 0 }, dailySeries: [], hourlySeries: [],
      topSessions: { items: [itemB], totalSessions: 1, readSessions: 1 },
      topSubscriptionSessions: { items: [itemB], totalSessions: 1, readSessions: 1 }
    }),
    refreshDashboard: async () => ({ status: 'ready', lastRefreshAt: Date.now() }),
    refreshActiveSession: async () => {},
    startDashboardLoop() {}, stopDashboardLoop() {}, setActiveSession() {}, startTailLoop() {}, stopTailLoop() {}, notifyActivity() {}, rebuildIndex: async () => {}, destroy() {}
  };
  const source = {
    readSessionCwd: async () => {
      await new Promise((r) => setTimeout(r, 60));
      return { cwdName: 'proj-b', title: '会话B标题', createdAt: 1 };
    }
  };
  const bridgeFeed = { getFocusedSessionId: () => 'session_a', getMainModelAlias: () => 'k', getSharedQuotaSnapshot: () => ({ kimiRows: [], deepseek: null }), getQuotaSamples: () => [], subscribe: () => () => {}, dispose() {} };
  const widgets = { update() {}, setSettings: (s) => s, getSettings: () => ({}), dispose() {}, getStats: () => ({}) };

  const instance = mountUsageCenterEntry({
    doc: window.document, windowObj: window, bridgeFeed, widgets, controller, store, source,
    housekeepingMs: 999_999, getLocale: () => 'zh',
    factories: { ensurePageStyles: () => {}, createView: () => ({ mount() {}, update() {}, destroy() {}, getStats: () => ({}) }) }
  });
  t.after(() => { instance.teardown(); dom.window.close(); });

  await instance.ready;
  instance.open();
  await instance.whenSettled();
  // 初始渲染已触发非焦点会话的延迟补拉（60ms），但在其返回前关闭看板
  instance.close();
  await new Promise((r) => setTimeout(r, 150));

  const writeForB = metaWrites.find((w) => w.k === 'cwdCache' && w.v.session_b_nonfocus?.title === '会话B标题' && w.v.session_b_nonfocus?.v === 2);
  assert.ok(writeForB, `关闭看板后仍应持久化非焦点会话的 v2 title 缓存，实际 writes=${metaWrites.length}`);
});
