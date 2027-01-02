import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { mountUsageCenterEntry } from '../src/usage-center/entry.js';

function createHarness(options = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <aside class="side"><div class="col">
      <div class="sidebar-actions">
        <button class="btn-new-chat">新建会话</button>
        <button class="search">搜索</button>
      </div>
      <div class="session-list"><div class="session-item">会话项</div></div>
      <div id="ksb-panel-host"><button class="kcm-own-btn">KCM设置</button></div>
      <div class="side-footer"></div>
    </div></aside>
    <main class="main-area"></main>
  </body></html>`, { url: options.url || 'http://localhost/sessions/session_a' });

  const { window } = dom;
  const { document } = window;
  const aside = document.querySelector('aside.side');
  aside.getBoundingClientRect = () => ({ right: 248, left: 0, top: 0, bottom: 800, width: 248, height: 800, x: 0, y: 0 });

  const calls = {
    controllerInit: 0,
    startDashboardLoop: 0,
    stopDashboardLoop: 0,
    refreshDashboard: [],
    refreshActiveSession: [],
    notifyActivity: [],
    destroyController: 0,
    widgetsDispose: 0,
    widgetsUpdates: [],
    setSettings: [],
    viewCreate: 0,
    viewMount: 0,
    viewUpdate: [],
    viewDestroy: 0,
    viewCallbacks: null,
    bridgeDisposed: 0
  };

  let focusedSid = options.focusedSid !== undefined ? options.focusedSid : 'session_a';
  let sharedQuota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 12, monthPct: 20 }], deepseek: { total: 88.5, granted: 1, paid: 87.5 } };
  const feedListeners = new Set();

  const bridgeFeed = {
    getFocusedSessionId: () => focusedSid,
    getMainModelAlias: () => 'kimi-code/k3.2-flash',
    getSharedQuotaSnapshot: () => sharedQuota,
    subscribe: (fn) => { feedListeners.add(fn); return () => feedListeners.delete(fn); },
    dispose: () => { calls.bridgeDisposed += 1; feedListeners.clear(); }
  };

  const controller = {
    init: async () => { calls.controllerInit += 1; },
    getActivationAt: () => 1798000000000,
    getMaxContextSize: () => 1048576,
    getMainSummaryForSession: (sid) => (sid === 'session_a' ? { turns: {}, turnOrder: [], sessionMain: { costNano: 0, settledTurnCount: 1 }, context: {} } : null),
    getMerged: (opts) => ({
      todayKey: '2026-12-24', range: { fromDay: opts?.fromDay || '2026-12-18', toDay: opts?.toDay || '2026-12-24' },
      hasData: false,
      rangeKpis: { b: [0, 0, 0, 0], totalTokens: 0, requests: 0, cacheHitPercent: null, avgTokensPerRequest: null },
      prevRangeKpis: { b: [0, 0, 0, 0], totalTokens: 0, requests: 0, cacheHitPercent: null, avgTokensPerRequest: null },
      allTimeKpis: { b: [0, 0, 0, 0], totalTokens: 0, requests: 0, cacheHitPercent: null, avgTokensPerRequest: null },
      bucketTotals: [0, 0, 0, 0], dailySeries: [],
      todayDeepseek: { costNano: 0, pricedTokens: 0, bucketAmountsNano: { inputOther: 0, cacheRead: 0, output: 0 }, models: [], calls: 0, unpricedCount: 0, unreadableCount: 0 },
      modelsTable: [], scopeTable: { turnMain: 0, turnSub: 0, session: 0, prediction: 0, unassigned: 0 },
      topSessions: { items: [], totalSessions: 0, readSessions: 0, excludedCount: 0 }
    }),
    getSnapshot: () => ({ status: 'ready', progress: { doneFiles: 1, totalFiles: 1 }, failedCount: 0, lastRefreshAt: 1, routeMapsReady: true }),
    getRecords: () => [],
    refreshDashboard: async (opts) => { calls.refreshDashboard.push(opts); return controller.getSnapshot(); },
    refreshActiveSession: async (sid) => { calls.refreshActiveSession.push(sid); },
    listModelAliases: () => [],
    getDefaultModel: () => controller._defaultModel || '',
    reloadRouteMaps: async () => { calls.routeReloads = (calls.routeReloads || 0) + 1; return controller.getDefaultModel(); },
    startDashboardLoop: () => { calls.startDashboardLoop += 1; },
    stopDashboardLoop: () => { calls.stopDashboardLoop += 1; },
    setActiveSession: () => {},
    startTailLoop: () => {},
    stopTailLoop: () => {},
    notifyActivity: (...args) => { calls.notifyActivity.push(args); },
    rebuildIndex: async () => {},
    destroy: () => { calls.destroyController += 1; }
  };

  const widgets = {
    update: (input) => { calls.widgetsUpdates.push(input); },
    setSettings: (next) => { calls.setSettings.push(next); return next; },
    getSettings: () => ({}),
    dispose: () => { calls.widgetsDispose += 1; },
    getStats: () => ({ activeTimers: 0, hasObserver: false, footerNodes: 0 })
  };

  const view = {
    mount: () => { calls.viewMount += 1; },
    update: (vm) => { calls.viewUpdate.push(vm); },
    openSettings: () => { view._settingsOpen = true; },
    closeSettings: () => { view._settingsOpen = false; },
    isSettingsOpen: () => Boolean(view._settingsOpen),
    focusQuota: () => {},
    destroy: () => { calls.viewDestroy += 1; view._destroyed = true; },
    getStats: () => ({ mounted: !view._destroyed, activeTimers: 0 })
  };

  const factories = {
    createController: () => controller,
    widgetOptions: null,
    createWidgets: (opts) => { factories.widgetOptions = opts || {}; return widgets; },
    createView: (opts) => {
      calls.viewCreate += 1;
      calls.viewCallbacks = opts.callbacks;
      return view;
    },
    ensurePageStyles: () => {},
    source: { readSessionCwd: async () => ({ cwdName: 'proj', createdAt: 1 }) },
    store: { getMeta: async () => null, setMeta: async () => {} }
  };

  const instance = mountUsageCenterEntry({
    doc: document,
    windowObj: window,
    bridgeFeed,
    factories,
    getLocale: () => 'zh',
    housekeepingMs: 999999
  });

  return {
    dom, window, document, instance, calls, factories, controller, bridgeFeed,
    emitFeed: (ev) => [...feedListeners].forEach((fn) => fn(ev)),
    setSharedQuota: (q) => { sharedQuota = q; },
    setFocusedSid: (s) => { focusedSid = s; },
    setDefaultModel: (m) => { controller._defaultModel = m || ''; },
    click: (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })),
    pressEsc: (target = document.body) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  };
}

test('左栏入口按钮幂等、单色 SVG、位于 .sidebar-actions 内 search 后并支持点击 toggle', async () => {
  const h = createHarness();
  try {
    await h.instance.ready;
    const btn = h.document.getElementById('kcm-uc-entry');
    assert.ok(btn, '入口按钮已挂载');
    assert.equal(btn.tagName, 'BUTTON');
    assert.equal(btn.parentNode, h.document.querySelector('.sidebar-actions'));
    assert.equal(btn.previousSibling.getAttribute('class'), 'search');
    assert.equal(btn.getAttribute('aria-pressed'), 'false');
    const svg = btn.querySelector('svg');
    assert.ok(svg);
    assert.equal(svg.getAttribute('width'), '16');
    assert.equal(svg.getAttribute('height'), '16');
    assert.equal(svg.getAttribute('fill'), 'none');
    assert.equal(svg.getAttribute('stroke'), 'currentColor');
    assert.ok(!h.document.getElementById('kcm-uc-overlay'), '未点击前不建覆盖层');
    assert.equal(h.calls.refreshDashboard.length, 0, '未打开看板前绝不跑全量 refreshDashboard');
    assert.ok(h.calls.refreshActiveSession.includes('session_a'), '挂件开启时仅对当前会话做轻量 tail');

    // 再挂载一次应返回同实例，按钮仍只有一个
    const again = mountUsageCenterEntry({ doc: h.document, windowObj: h.window });
    assert.equal(again, h.instance);
    assert.equal(h.document.querySelectorAll('#kcm-uc-entry').length, 1);

    h.click(btn);
    assert.equal(h.instance.isOpen(), true);
    assert.equal(btn.getAttribute('aria-pressed'), 'true');
    assert.ok(h.document.getElementById('kcm-uc-overlay'), '点击一次打开覆盖层且不被冒泡点击监听立刻关闭');

    await h.instance.whenSettled();
    assert.equal(h.calls.startDashboardLoop, 1);
    assert.ok(h.calls.refreshDashboard.length >= 1, '打开看板后才触发全量刷新');

    h.click(btn);
    assert.equal(h.instance.isOpen(), false);
    assert.equal(h.document.getElementById('kcm-uc-overlay'), null);
    assert.equal(btn.getAttribute('aria-pressed'), 'false');
    assert.ok(h.calls.stopDashboardLoop >= 1);
  } finally {
    h.instance.teardown();
  }
});

test('覆盖层左缘对齐 aside.side 右缘、返回按钮/Esc/路由变化/左栏导航点击自动关闭规则正确', async () => {
  const h = createHarness();
  try {
    await h.instance.ready;
    h.instance.open();
    await h.instance.whenSettled();
    const overlay = h.document.getElementById('kcm-uc-overlay');
    assert.ok(overlay);
    assert.equal(overlay.style.left, '248px');
    assert.equal(overlay.getAttribute('role'), 'region');

    // 设置弹层开着时 Esc 不关整个覆盖层
    h.instance.openSettingsForTest?.();
    // 输入框聚焦时 Esc 不关覆盖层
    const input = h.document.createElement('input');
    h.document.body.appendChild(input);
    h.pressEsc(input);
    assert.equal(h.instance.isOpen(), true, '输入框内 Esc 不关闭看板');

    h.pressEsc(h.document.body);
    assert.equal(h.instance.isOpen(), false, '普通 Esc 关闭看板');

    // 覆盖层开着点 KCM 侧栏面板内部按钮不应误关
    h.instance.open();
    await h.instance.whenSettled();
    h.click(h.document.querySelector('.kcm-own-btn'));
    assert.equal(h.instance.isOpen(), true);

    // 点左栏会话项自动关闭
    h.click(h.document.querySelector('.session-item'));
    assert.equal(h.instance.isOpen(), false);

    // 点左栏新建会话/搜索按钮也自动关闭
    h.instance.open();
    h.click(h.document.querySelector('button.search'));
    assert.equal(h.instance.isOpen(), false);

    // history 路由变化（如后退/前进）自动关闭
    h.instance.open();
    h.window.history.pushState({}, '', '/sessions/session_b');
    h.instance.housekeepingTick();
    assert.equal(h.instance.isOpen(), false, 'pathname 变化自动关闭覆盖层');

    // 反馈桥收到其他会话焦点变化也关闭
    h.instance.open();
    h.setFocusedSid('session_b');
    h.emitFeed({ kind: 'session', sessionId: 'session_b' });
    assert.equal(h.instance.isOpen(), false);
  } finally {
    h.instance.teardown();
  }
});

test('额度/余额快照刷新与开关切换即时同步挂件和看板，WS 事件只触发 tail 调度', async () => {
  const h = createHarness();
  try {
    await h.instance.ready;
    const beforeCount = h.calls.widgetsUpdates.length;
    h.setSharedQuota({ kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 55, monthPct: 33 }], deepseek: { total: 100 } });
    h.emitFeed({ kind: 'quota' });
    assert.ok(h.calls.widgetsUpdates.length > beforeCount);
    const latestWidget = h.calls.widgetsUpdates[h.calls.widgetsUpdates.length - 1];
    assert.equal(latestWidget.sharedQuota.kimiRows[0].fiveHourPct, 55);
    assert.equal(latestWidget.activationAt, 1798000000000);

    h.emitFeed({ kind: 'turn.ended', sessionId: 'session_a', agentId: 'main' });
    assert.ok(h.calls.notifyActivity.some((a) => a[0] === 'session_a'));

    h.emitFeed({ kind: 'turn.step.completed', sessionId: 'session_x', agentId: 'agent-7' });
    assert.ok(h.calls.notifyActivity.some((a) => a[0] === 'session_x'));

    h.instance.open();
    await h.instance.whenSettled();
    assert.ok(h.calls.viewUpdate.length > 0);
    const viewUpdateCount = h.calls.viewUpdate.length;

    const settingsCb = h.calls.viewCallbacks.onSettingsChange;
    settingsCb({ reminderEnabled: false });
    assert.ok(h.calls.setSettings.length >= 1);
    assert.equal(h.calls.setSettings[h.calls.setSettings.length - 1].reminderEnabled, false);
    assert.ok(h.calls.viewUpdate.length > viewUpdateCount, '开关变化立即同步看板');

    // 手动刷新回调绑定可用
    h.calls.viewCallbacks.onRefresh();
    h.calls.viewCallbacks.onDiscoverNew();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(h.calls.refreshDashboard.some((o) => o?.force === true));
    assert.ok(h.calls.refreshDashboard.some((o) => o?.discoverNew === true));
  } finally {
    h.instance.teardown();
  }
});

test('teardown 完整清理按钮/覆盖层/监听/控制器/挂件并释放全局单例', async () => {
  const h = createHarness();
  try {
    await h.instance.ready;
    h.instance.open();
    await h.instance.whenSettled();
    h.instance.teardown();
    assert.equal(h.document.getElementById('kcm-uc-entry'), null);
    assert.equal(h.document.getElementById('kcm-uc-overlay'), null);
    assert.equal(h.calls.destroyController, 1);
    assert.equal(h.calls.widgetsDispose, 1);
    assert.equal(h.calls.bridgeDisposed, 1);
    assert.equal(h.instance.getStats().destroyed, true);
    assert.equal(h.instance.getStats().entryActiveTimers, 0);
    assert.equal(h.window.__kcmUsageCenterEntry, null);

    // teardown 后键盘 Esc / 点击不再产生效果
    h.pressEsc(h.document.body);
    assert.equal(h.document.getElementById('kcm-uc-overlay'), null);
  } finally {
    h.instance.teardown();
  }
});

test('entry：交接摘要 getCwd 严格按当前焦点会话解析，不受 Top 5 其他会话 cwd 影响', async () => {
  const h = createHarness();
  try {
    h.bridgeFeed.getFocusedSessionId = () => 'session_b';
    // Top 5 里有另一个会话 session_top1，当前会话 session_b 不在 Top 5
    h.controller.getMerged = () => ({
      ...h.instance.getStats() && {},
      todayKey: '2026-12-24', range: { fromDay: '2026-12-18', toDay: '2026-12-24' }, hasData: true,
      rangeKpis: { b: [1, 0, 0, 0], totalTokens: 1, requests: 1, cacheHitPercent: null, avgTokensPerRequest: null },
      prevRangeKpis: { b: [0, 0, 0, 0], totalTokens: 0, requests: 0, cacheHitPercent: null, avgTokensPerRequest: null },
      allTimeKpis: { b: [1, 0, 0, 0], totalTokens: 1, requests: 1, cacheHitPercent: null, avgTokensPerRequest: null },
      bucketTotals: [1, 0, 0, 0], dailySeries: [],
      todayDeepseek: { costNano: 0, pricedTokens: 0, bucketAmountsNano: { inputOther: 0, cacheRead: 0, output: 0 }, models: [], calls: 0, unpricedCount: 0, unreadableCount: 0 },
      modelsTable: [], scopeTable: { turnMain: 1, turnSub: 0, session: 0, prediction: 0, unassigned: 0 },
      topSessions: { items: [{ sessionId: 'session_top1', shortId: 'top1', cwdName: '', costNano: 999, pricedTokens: 99, partial: false, groupNano: { mainTurn: 999, subagent: 0, background: 0 } }], totalSessions: 2, readSessions: 2, excludedCount: 0 }
    });
    // 当前会话在 records 里有工作区 slug 'proj-beta-slug' 作为即时回退
    h.controller.getRecords = () => [{ sessionId: 'session_b', isMain: true, cwdName: 'proj-beta-slug' }];
    const readCwdCalls = [];
    h.factories.source.readSessionCwd = async (sid) => {
      readCwdCalls.push(sid);
      if (sid === 'session_top1') return { cwdName: 'proj-alpha-from-top5', createdAt: 100 };
      if (sid === 'session_b') return { cwdName: 'proj-beta-real', createdAt: 200 };
      return null;
    };

    await h.instance.ready;
    h.instance.open();
    await h.instance.whenSettled();
    await new Promise((r) => setTimeout(r, 50));

    const getCwd = h.factories.widgetOptions?.getCwd;
    assert.equal(typeof getCwd, 'function', 'createWidgets 应收到按当前会话求 cwd 的 getCwd 函数');
    const cwd = getCwd();
    assert.notEqual(cwd, 'proj-alpha-from-top5', '绝不能返回 Top 5 里其他项目的目录名');
    assert.ok(cwd === 'proj-beta-real' || cwd === 'proj-beta-slug', `cwd 应属于当前会话 B（实际 ${cwd}）`);
    assert.ok(readCwdCalls.includes('session_b'), '必要时为当前焦点会话单独读取 state.json cwd');
  } finally {
    h.instance.teardown();
  }
});


test('entry 默认 locale 使用 KCM i18n 且余额缺失时启动补拉一次', () => {
  const entrySrc = fs.readFileSync(fileURLToPath(new URL('../src/usage-center/entry.js', import.meta.url)), 'utf8');
  assert.ok(/from '\.\.\/i18n\.js'/.test(entrySrc), 'entry.js 应从 ../i18n.js 读取 KCM 语言 getLocale');
});

test('余额未拉到时初始化会按需补拉一次而不加轮询', async () => {
  const dom = new JSDOM('<!DOCTYPE html><html><body><aside class="side"><div class="sidebar-actions"><button class="search">s</button></div></aside></body></html>', { url: 'http://localhost/' });
  let balCalls = 0;
  const fakeStore = { getMeta: async () => null, setMeta: async () => {}, clearAll: async () => {} };
  const fakeSource = { readSessionCwd: async () => null };
  const fakeCtrl = {
    init: async () => {}, getActivationAt: () => 0, getMaxContextSize: () => null, getMainSummaryForSession: () => null,
    getMerged: () => ({ todayKey: '2026-12-24', range: { fromDay: '2026-12-18', toDay: '2026-12-24' }, rangeKpis: {}, prevRangeKpis: {}, allTimeKpis: {}, bucketTotals: [0,0,0,0], dailySeries: [], todayDeepseek: {}, modelsTable: [], scopeTable: {}, topSessions: { items: [] } }),
    getSnapshot: () => ({ status: 'idle', progress: { doneFiles: 0, totalFiles: 0 } }), getRecords: () => [],
    refreshDashboard: async () => ({}), refreshActiveSession: async () => {}, startDashboardLoop() {}, stopDashboardLoop() {},
    setActiveSession() {}, startTailLoop() {}, stopTailLoop() {}, notifyActivity() {}, destroy() {},
    getStats: () => ({ activeIntervals: 0, activeTimers: 0, destroyed: false })
  };
  const fakeBridge = { getFocusedSessionId: () => '', getMainModelAlias: () => '', getSharedQuotaSnapshot: () => ({ kimiRows: [], deepseek: null }), subscribe: () => () => {}, dispose() {} };
  const fakeWidgets = { update() {}, setSettings(s) { return s; }, getSettings: () => ({ footerCostEnabled: true, footerSubTokensEnabled: true, footerIncludeHistoryCost: false, composerDockEnabled: true, reminderEnabled: true }), dispose() {}, getStats: () => ({}) };
  const fakeView = { mount() {}, update() {}, isSettingsOpen: () => false, focusQuota() {}, destroy() {} };
  const inst = mountUsageCenterEntry({
    doc: dom.window.document, windowObj: dom.window, bridgeFeed: fakeBridge, store: fakeStore, source: fakeSource, controller: fakeCtrl, widgets: fakeWidgets,
    onRefreshBalance: () => { balCalls += 1; },
    factories: { createView: () => fakeView, ensurePageStyles: () => {}, store: fakeStore, source: fakeSource }
  });
  try {
    await inst.ready;
    await new Promise(r => setTimeout(r, 20));
    assert.equal(balCalls, 1, 'deepseek 余额为 null 时初始化补拉恰好 1 次');
  } finally {
    inst.teardown();
    dom.window.close();
  }
});


test('entry v4：widgets.update 下发 nativeSampleAt/ringSampleAt/agentBusy/getHandoffFacts，尾部 >1.5MB 字节切首行且支持 Windows 盘符路径', async () => {
  const h = createHarness();
  try {
    await h.instance.ready;
    const widgetsMockLast = () => h.calls.widgetsUpdates[h.calls.widgetsUpdates.length - 1];
    assert.equal(typeof widgetsMockLast().getHandoffFacts, 'function', 'widgets.update 收到 getHandoffFacts');
    assert.equal(typeof widgetsMockLast().nativeSampleAt, 'number');
    assert.equal(typeof widgetsMockLast().agentBusy, 'boolean');

    const enc = new TextEncoder();
    // 构造超过 1.5MB 的 wire 内容：头部一条干扰 prompt + 大量 padding + 尾部真实 tool.call/tool.result/turn.prompt
    const headLine = JSON.stringify({ type: 'turn.prompt', promptId: 'p-old', input: '旧目标不应出现在尾部窗口', origin: { kind: 'user' } }) + '\n';
    const padLine = JSON.stringify({ type: 'content.part', text: 'x'.repeat(2000) }) + '\n';
    const tailLines = [
      { type: 'turn.prompt', promptId: 'p-new', input: '真实尾部目标：修支付回调，不要动库存表', origin: { kind: 'user' } },
      { type: 'context.append_loop_event', event: { type: 'tool.call', toolCallId: 'tc1', name: 'Edit', args: { file_path: 'src/pay/callback.js' } } },
      { type: 'context.append_loop_event', event: { type: 'tool.call', toolCallId: 'tc2', name: 'Bash', args: { command: 'npm test' } } },
      { type: 'context.append_loop_event', event: { type: 'tool.result', toolCallId: 'tc2', result: { output: 'ok pass', isError: false } } }
    ].map((o) => JSON.stringify(o)).join('\n') + '\n';
    const fullText = headLine + padLine.repeat(900) + tailLines; // 900 * ~2KB ≈ 1.86MB > 1.5MB
    const fullBytes = enc.encode(fullText);
    const readRanges = [];
    h.factories.source.resolveSessionWirePath = async (sid) => ({ path: `C:\\Users\\test\\.kimi-code\\${sid}\\agents\\main\\wire.jsonl` });
    h.factories.source.statWire = async () => ({ size: fullBytes.byteLength, mtimeMs: 1 });
    h.factories.source.readRange = async (p, start, end) => {
      readRanges.push({ p, start, end });
      return fullBytes.slice(start, end);
    };
    h.factories.source.readSessionCwd = async () => ({ cwdName: 'proj', title: '支付修复会话', createdAt: 1 });

    const facts = await widgetsMockLast().getHandoffFacts('session_a');
    assert.equal(facts.goal, '真实尾部目标：修支付回调，不要动库存表');
    assert.deepEqual(facts.editedFiles, ['src/pay/callback.js']);
    assert.equal(facts.commands.length, 1);
    assert.equal(facts.commands[0].completed, true);
    assert.equal(facts.sessionTitle, '支付修复会话');
    assert.ok(facts.wirePath.startsWith('C:\\'), 'Windows 盘符路径被识别并接受');
    assert.equal(readRanges.length, 1, '只读一次尾部区间');
    assert.ok(readRanges[0].start > 0, '大文件不从 0 整读');
    assert.ok(readRanges[0].end - readRanges[0].start <= 1_500_000, 'readRange 只读尾部 ≤1.5MB');

    // 能力守卫：缺 resolveSessionWirePath 时返回空 fallback 不抛错
    const savedResolve = h.factories.source.resolveSessionWirePath;
    h.factories.source.resolveSessionWirePath = undefined;
    const fallbackFacts = await widgetsMockLast().getHandoffFacts('session_a');
    assert.equal(fallbackFacts.goal, '');
    assert.deepEqual(fallbackFacts.editedFiles, []);
    h.factories.source.resolveSessionWirePath = savedResolve;
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('entry v4：syncWidgets 精确解析渠道写 activeQuotaChannelId 并幂等高亮（精确 alias 驱动、无变化不重写 class）', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness();
  try {
    const box = h.document.createElement('div');
    box.innerHTML = '<div class="ksb-quota-row" data-qrow-id="kimi-current"><span class="ksb-quota-row-label">主</span></div><div class="ksb-quota-row" data-qrow-id="provider:Kimi For Coding"><span class="ksb-quota-row-label">Kimi For Coding</span></div>';
    widgetPanel.els = { ...(prevEls || {}), widget: box };
    h.controller.getModelKind = () => 'subscription';
    h.setDefaultModel('Kimi For Coding/k3.2-flash');
    const dd = h.document.createElement('div');
    dd.innerHTML = '<button class="mqs-row" data-row-key="provider:unknown-prov/k3"></button><button class="mqs-row" data-row-key="provider:kimi-code/k3.2-flash"></button>';
    h.document.body.appendChild(dd);
    h.setSharedQuota({
      kimiRows: [
        { id: 'kimi-current', label: '主', fiveHourPct: 20, monthPct: 30 },
        { id: 'provider:Kimi For Coding', label: 'Kimi For Coding', fiveHourPct: 40, monthPct: 50 }
      ],
      deepseek: null
    });
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();
    assert.equal(widgetPanel.activeQuotaChannelId, 'provider:Kimi For Coding');
    const rows = box.querySelectorAll('.ksb-quota-row');
    assert.equal(rows[0].classList.contains('ksb-quota-row-active'), false);
    assert.equal(rows[1].classList.contains('ksb-quota-row-active'), true);

    // 切到无法精确匹配渠道行的模型 alias → 置空且不高亮任何行（不回退第一行）
    h.click(dd.querySelectorAll('.mqs-row')[0]);
    assert.equal(widgetPanel.activeQuotaChannelId, '');
    assert.equal(box.querySelectorAll('.ksb-quota-row-active').length, 0);

    // 切回主渠道
    h.click(dd.querySelectorAll('.mqs-row')[1]);
    assert.equal(widgetPanel.activeQuotaChannelId, 'kimi-current');
    assert.equal(rows[0].classList.contains('ksb-quota-row-active'), true);

    // 无变化时重复 housekeepingTick 不重写 class
    let toggleCalls = 0;
    for (const row of rows) {
      const orig = row.classList.toggle.bind(row.classList);
      row.classList.toggle = (...args) => { toggleCalls += 1; return orig(...args); };
    }
    h.instance.housekeepingTick();
    h.instance.housekeepingTick();
    assert.equal(toggleCalls, 0, '渠道无变化时不得重复 toggle class');
    dd.remove();
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    h.dom.window.close();
  }
});

test('entry v4：收缩态下切模型原地同步可见圆环行（无匹配回退 kimi-current、不伪造高亮、节点不变、无变化幂等）', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const prevStandalone = widgetPanel.standaloneMode;
  const prevExpanded = widgetPanel.quotaAccountsExpanded;
  const prevExpandedLoaded = widgetPanel.quotaAccountsExpandedLoaded;
  const h = createHarness();
  try {
    const box = h.document.createElement('div');
    box.innerHTML = ['5h', 'month'].map((prefix) => `
      <div class="ksb-quota-group">
        <div class="ksb-quota-multihead" aria-expanded="false"><span class="ksb-quota-label">${prefix}</span></div>
        <div class="ksb-quota-rows" id="ksb-${prefix}-rows">
          <div class="ksb-quota-row" data-qrow-id="kimi-current"></div>
          <div class="ksb-quota-row" data-qrow-id="provider:Kimi For Coding"></div>
        </div>
      </div>`).join('');
    widgetPanel.els = { ...(prevEls || {}), widget: box };
    widgetPanel.standaloneMode = true;
    widgetPanel.quotaAccountsExpanded = false;
    widgetPanel.quotaAccountsExpandedLoaded = true;
    widgetPanel.activeQuotaChannelId = '';

    const rowRefs = [...box.querySelectorAll('.ksb-quota-row')];
    const hiddenWrites = new Map(rowRefs.map((el) => [el, 0]));
    for (const el of rowRefs) {
      let val = false;
      Object.defineProperty(el, 'hidden', {
        configurable: true,
        get() { return val; },
        set(v) { hiddenWrites.set(el, hiddenWrites.get(el) + 1); val = Boolean(v); }
      });
    }

    const visibleIds = () => ['5h', 'month'].map((prefix) =>
      [...box.querySelectorAll(`#ksb-${prefix}-rows > .ksb-quota-row`)]
        .filter((el) => !el.hidden).map((el) => el.dataset.qrowId));

    h.controller.getModelKind = () => 'subscription';
    h.setDefaultModel('Kimi For Coding/k3.2-flash');
    const dd = h.document.createElement('div');
    dd.innerHTML = '<button class="mqs-row" data-row-key="provider:unknown-prov/k3"></button><button class="mqs-row" data-row-key="provider:kimi-code/k3.2-flash"></button>';
    h.document.body.appendChild(dd);
    h.setSharedQuota({
      kimiRows: [
        { id: 'kimi-current', label: '主', fiveHourPct: 20, monthPct: 30 },
        { id: 'provider:Kimi For Coding', label: 'Kimi For Coding', fiveHourPct: 40, monthPct: 50 }
      ],
      deepseek: null
    });
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();
    assert.equal(widgetPanel.activeQuotaChannelId, 'provider:Kimi For Coding');
    assert.deepEqual(visibleIds(), [['provider:Kimi For Coding'], ['provider:Kimi For Coding']], '收缩只留副渠道行');

    h.click(dd.querySelectorAll('.mqs-row')[0]);
    assert.equal(widgetPanel.activeQuotaChannelId, '');
    assert.deepEqual(visibleIds(), [['kimi-current'], ['kimi-current']], '无匹配渠道回退主账号行');
    assert.equal(box.querySelectorAll('.ksb-quota-row-active').length, 0, '回退主行不伪造高亮');

    h.click(dd.querySelectorAll('.mqs-row')[1]);
    assert.equal(widgetPanel.activeQuotaChannelId, 'kimi-current');
    assert.deepEqual(visibleIds(), [['kimi-current'], ['kimi-current']], '切回主渠道恢复可见行');

    const head = box.querySelector('.ksb-quota-multihead');
    assert.equal(head.getAttribute('aria-expanded'), 'false', '同步更新 multihead aria-expanded');
    widgetPanel.quotaAccountsExpanded = true;
    h.click(dd.querySelectorAll('.mqs-row')[0]);
    assert.equal(widgetPanel.activeQuotaChannelId, '');
    assert.deepEqual(visibleIds(), [['kimi-current', 'provider:Kimi For Coding'], ['kimi-current', 'provider:Kimi For Coding']], '展开态切渠道不改全显');

    widgetPanel.quotaAccountsExpanded = false;
    h.instance.housekeepingTick();
    const beforeWrites = rowRefs.map((el) => hiddenWrites.get(el));
    h.instance.housekeepingTick();
    h.instance.housekeepingTick();
    assert.deepEqual(rowRefs.map((el) => hiddenWrites.get(el)), beforeWrites, '渠道与状态不变时不重复写 hidden');

    for (const rowEl of box.querySelectorAll('.ksb-quota-row')) {
      const origToggle = rowEl.classList.toggle.bind(rowEl.classList);
      rowEl.classList.toggle = (...args) => { throw new Error('unexpected classList.toggle: ' + origToggle); };
    }
    assert.doesNotThrow(() => h.instance.housekeepingTick(), '无变化重复 tick 不重写 active class');
    for (const el of rowRefs) assert.ok(box.contains(el), '行 DOM 节点未被替换');
    dd.remove();
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.standaloneMode = prevStandalone;
    widgetPanel.quotaAccountsExpanded = prevExpanded;
    widgetPanel.quotaAccountsExpandedLoaded = prevExpandedLoaded;
    widgetPanel.els = prevEls;
    h.dom.window.close();
  }
});

test('entry 接线：getHandoffFacts 附带本轮验证信号、cacheProfiles 透传与设置弹窗缓存标定模型列表', async () => {
  const h = createHarness();
  try {
    await h.instance.ready;
    const promptTs = 1_800_000_000_000;
    const tail = [
      JSON.stringify({ type: 'turn.prompt', time: promptTs, input: '修一下' }),
      JSON.stringify({ type: 'context.append_loop_event', event: { type: 'tool.call', toolCallId: 't1', name: 'Bash', args: { command: 'npm test' } } }),
      JSON.stringify({ type: 'context.append_loop_event', event: { type: 'tool.result', toolCallId: 't1', result: { output: 'ok' } } })
    ].join('\n');
    const bytes = new TextEncoder().encode(tail);
    Object.assign(h.factories.source, {
      resolveSessionWirePath: async () => ({ path: '/tmp/wire.jsonl' }),
      statWire: async () => ({ size: bytes.length, mtimeMs: promptTs }),
      readRange: async () => bytes,
      readSessionCwd: async () => ({ cwdName: 'proj', title: '测试会话' })
    });
    Object.assign(h.controller, {
      listModelAliases: () => ['kimi-code/k3.2-flash', 'DeepSeek/deepseek-flash', 'Other/new-model'],
      getModelKind: (alias) => alias.startsWith('kimi-code/') ? 'subscription' : 'priced',
      getModelLabel: (alias) => alias,
      getModelBaseId: (alias) => alias.split('/')[1]
    });

    h.instance.open();
    await h.instance.whenSettled();
    const lastUpdate = h.calls.widgetsUpdates[h.calls.widgetsUpdates.length - 1];
    assert.ok(lastUpdate && typeof lastUpdate.getHandoffFacts === 'function');
    assert.ok(lastUpdate.cacheProfiles && typeof lastUpdate.cacheProfiles === 'object');
    const got = await lastUpdate.getHandoffFacts('session_a');
    assert.equal(got.verificationSignal, true, '本轮 npm test 成功时验证信号为 true');
    assert.equal(got.readFailed, false);
    const origStat = h.factories.source.statWire;
    h.factories.source.statWire = async () => { throw new Error('io error'); };
    const failedGot = await lastUpdate.getHandoffFacts('session_a');
    assert.equal(failedGot.readFailed, true, '生产读取异常必须带 readFailed 标记供挂件退避重试');
    assert.equal(failedGot.verificationSignal, false);
    h.factories.source.statWire = async () => ({ size: 0, mtimeMs: promptTs });
    const recoveredGot = await lastUpdate.getHandoffFacts('session_a');
    assert.equal(recoveredGot.readFailed, false);
    h.factories.source.statWire = origStat;

    assert.ok(typeof h.calls.viewCallbacks.getCacheProbeState === 'function');
    const snap = h.calls.viewCallbacks.getCacheProbeState();
    const models = snap.models.map((m) => m.model);
    assert.ok(models.includes('DeepSeek/deepseek-flash'));
    assert.ok(models.includes('Other/new-model'));
    assert.ok(!models.includes('kimi-code/k3.2-flash'), '订阅模型不进非订阅标定列表');
  } finally {
    h.instance.teardown();
    h.dom?.window?.close?.();
  }
});

test('entry 渠道绑定修复：wire 真实模型（Kimi For Coding）优先于输入框同名显示名猜测（kimi-code），不被空闲高亮成主', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const prevTurnOpen = widgetPanel.cacheHint?.turnOpen;
  const h = createHarness();
  const summary = {
    turns: {}, turnOrder: [],
    sessionMain: { costNano: 0, settledTurnCount: 1, lastEndedAt: 1000 },
    context: { lastModelAlias: 'Kimi For Coding/k3.2-flash', lastModelAliasAt: 1000, lastTurnPromptAt: 500 }
  };
  h.controller.getMainSummaryForSession = () => summary;
  h.controller.getModelKind = (alias) => (/deepseek/i.test(alias) ? 'priced' : 'subscription');
  h.controller.findAliasByModelLabel = (label) => (label.includes('K3.2 Flash') ? 'kimi-code/k3.2-flash' : '');
  const pill = h.document.createElement('button');
  pill.className = 'model-pill';
  pill.innerHTML = '<span class="mp-name">K3.2 Flash</span>';
  h.document.body.appendChild(pill);
  const box = h.document.createElement('div');
  box.innerHTML = '<div class="ksb-quota-row" data-qrow-id="kimi-current"><span class="ksb-quota-row-label">主</span></div><div class="ksb-quota-row" data-qrow-id="provider:Kimi For Coding"><span class="ksb-quota-row-label">Kimi For Coding</span></div>';
  h.document.body.appendChild(box);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota({
    kimiRows: [
      { id: 'kimi-current', label: '主', fiveHourPct: 20, monthPct: 30 },
      { id: 'provider:Kimi For Coding', label: 'Kimi For Coding', fiveHourPct: 40, monthPct: 50 }
    ],
    deepseek: null
  });
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();
    h.emitFeed({ kind: 'activity', eventType: 'turn.step.completed' });
    assert.equal(widgetPanel.activeQuotaChannelId, 'provider:Kimi For Coding', 'wire 模型为 Kimi For Coding 时高亮对应渠道而非主行');
    const rows = box.querySelectorAll('.ksb-quota-row');
    assert.equal(rows[0].classList.contains('ksb-quota-row-active'), false);
    assert.equal(rows[1].classList.contains('ksb-quota-row-active'), true);

    // 显式 wire config.update（手动切模型）更新晚于上次用量时仍立即生效
    summary.context.lastModelAliasAt = 1;
    h.emitFeed({ kind: 'activity', eventType: 'config.update', modelAlias: 'kimi-code/k3.2-flash' });
    assert.equal(widgetPanel.activeQuotaChannelId, 'kimi-current', '显式 config.update 切模型事件即时覆盖生效');

    // 轮次未结束判据：lastTurnPromptAt > lastEndedAt 时 cacheHint.turnOpen 为 true，结算后归 false
    summary.context.lastTurnPromptAt = 2000;
    summary.sessionMain.lastEndedAt = 1500;
    h.emitFeed({ kind: 'activity', eventType: 'turn.prompt' });
    assert.equal(widgetPanel.cacheHint.turnOpen, true, '最后 prompt 晚于 lastEndedAt 判定轮次未结束');
    summary.sessionMain.lastEndedAt = 3000;
    h.emitFeed({ kind: 'activity', eventType: 'turn.ended' });
    assert.equal(widgetPanel.cacheHint.turnOpen, false, 'turn.ended 更新 lastEndedAt 后轮次判空闲（非未结束）');
  } finally {
    pill.remove();
    box.remove();
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    if (widgetPanel.cacheHint) widgetPanel.cacheHint.turnOpen = prevTurnOpen || false;
  }
});

test('entry 渠道绑定切会话竞态：切入后旧 DOM 胶囊残影与晚到标签变化都不覆盖目标会话 wire 模型高亮', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness();
  const summaries = {
    session_a: {
      turns: {}, turnOrder: [], sessionMain: { costNano: 0, settledTurnCount: 1, lastEndedAt: 1000 },
      context: { lastModelAlias: 'kimi-code/k3.1-pro', lastModelAliasAt: 1000 }
    },
    session_b: {
      turns: {}, turnOrder: [], sessionMain: { costNano: 0, settledTurnCount: 1, lastEndedAt: 1000 },
      context: { lastModelAlias: 'Kimi For Coding/k3.2-flash', lastModelAliasAt: 1000 }
    }
  };
  h.controller.getMainSummaryForSession = (sid) => summaries[sid] || null;
  h.controller.getModelKind = (alias) => (/deepseek/i.test(alias) ? 'priced' : 'subscription');
  h.controller.findAliasByModelLabel = (label) => {
    if (label.includes('K3.1 Pro')) return 'kimi-code/k3.1-pro';
    if (label.includes('K3.2 Flash')) return 'kimi-code/k3.2-flash';
    return '';
  };
  const pill = h.document.createElement('button');
  pill.className = 'model-pill';
  pill.innerHTML = '<span class="mp-name">K3.1 Pro</span>';
  h.document.body.appendChild(pill);
  h.setSharedQuota({
    kimiRows: [
      { id: 'kimi-current', label: '主', fiveHourPct: 20, monthPct: 30 },
      { id: 'provider:Kimi For Coding', label: 'Kimi For Coding', fiveHourPct: 40, monthPct: 50 }
    ],
    deepseek: null
  });
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();

    // 切到 session_b：DOM 胶囊仍是上一会话旧标签 K3.1 Pro 残影
    h.setFocusedSid('session_b');
    h.instance.housekeepingTick();

    // 新会话 DOM 标签晚到变为 K3.2 Flash（首匹配猜成 kimi-code/k3.2-flash）
    pill.querySelector('.mp-name').textContent = 'K3.2 Flash';
    h.instance.housekeepingTick();
    assert.equal(widgetPanel.activeQuotaChannelId, 'provider:Kimi For Coding', '切会话后晚到的 DOM 标签变化不得写覆盖盖过目标会话真实 wire 模型');
  } finally {
    pill.remove();
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
  }
});

test('覆盖层切换兼容拦截冒泡的左栏插件按钮（如激活码）：捕获阶段关闭 KCM，兄弟按钮自身点击仍正常执行', async () => {
  const h = createHarness();
  let siblingClicks = 0;
  let siblingBtn = null;
  try {
    await h.instance.ready;
    siblingBtn = h.document.createElement('button');
    siblingBtn.type = 'button';
    siblingBtn.className = 'sibling-plugin-entry';
    siblingBtn.textContent = '激活码';
    h.document.querySelector('.sidebar-actions').appendChild(siblingBtn);
    siblingBtn.addEventListener('click', (ev) => {
      siblingClicks += 1;
      ev.stopPropagation(); // 模拟 tvmint onEntryClick：阻止冒泡到 document
    });

    h.instance.open();
    await h.instance.whenSettled();
    assert.equal(h.instance.isOpen(), true);
    h.click(siblingBtn);
    assert.equal(siblingClicks, 1, '兄弟插件按钮自身 click 处理器仍正常执行');
    assert.equal(h.instance.isOpen(), false, '对方按钮 stopPropagation 时 KCM 覆盖层也必须在捕获阶段已关闭');

    h.instance.open();
    await h.instance.whenSettled();
    assert.equal(h.instance.isOpen(), true);
    h.click(siblingBtn);
    assert.equal(siblingClicks, 2);
    assert.equal(h.instance.isOpen(), false, '二次开关后捕获监听仍正常，关闭后无残留误关');

    h.instance.teardown();
    assert.equal(siblingClicks, 2);
  } finally {
    siblingBtn?.remove();
    h.instance.teardown();
  }
});

function makeChannelRows(doc) {
  const box = doc.createElement('div');
  box.innerHTML = '<div class="ksb-quota-row" data-qrow-id="kimi-current"><span class="ksb-quota-row-label">主</span></div><div class="ksb-quota-row" data-qrow-id="provider:Kimi For Coding"><span class="ksb-quota-row-label">Kimi For Coding</span></div>';
  doc.body.appendChild(box);
  return box;
}

function assertChannelActive(widgetPanel, box, expectedId) {
  assert.equal(widgetPanel.activeQuotaChannelId, expectedId);
  const activeRows = [...box.querySelectorAll('.ksb-quota-row')].filter((r) => r.classList.contains('ksb-quota-row-active'));
  assert.equal(activeRows.length, expectedId ? 1 : 0, '高亮行数应与 expectedId 一致');
  if (expectedId) assert.equal(activeRows[0].dataset.qrowId, expectedId);
}

const TWO_KIMI_QUOTA = {
  kimiRows: [
    { id: 'kimi-current', label: '主', fiveHourPct: 74, monthPct: 71 },
    { id: 'provider:Kimi For Coding', providerId: 'Kimi For Coding', label: 'Kimi For Coding', fiveHourPct: 14, monthPct: 77 }
  ],
  deepseek: null
};

test('渠道判断修复 1：新建会话草稿页（非会话路由）选中 Kimi For Coding 时高亮副渠道而非「主」，不借同名显示名首匹配', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness({ url: 'http://localhost/', focusedSid: '' });
  const box = makeChannelRows(h.document);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota(TWO_KIMI_QUOTA);
  h.controller.findAliasByModelLabel = (label) => (label.includes('K3.2 Flash') ? 'kimi-code/k3.2-flash' : '');
  h.controller.getModelKind = () => 'subscription';
  h.setDefaultModel('Kimi For Coding/k3.2-flash');
  const pill = h.document.createElement('button');
  pill.className = 'model-pill';
  pill.innerHTML = '<span class="mp-name">K3.2 Flash</span>';
  h.document.body.appendChild(pill);
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove(); pill.remove();
    h.dom.window.close();
  }
});

test('渠道判断修复 2：精确来源全部缺失时不按显示名猜供应商（K3.2 Flash 不猜主行，置空）', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness({ url: 'http://localhost/', focusedSid: '' });
  const box = makeChannelRows(h.document);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota(TWO_KIMI_QUOTA);
  h.controller.findAliasByModelLabel = () => 'kimi-code/k3.2-flash';
  h.controller.getModelKind = () => 'subscription';
  h.setDefaultModel('');
  const pill = h.document.createElement('button');
  pill.className = 'model-pill';
  pill.innerHTML = '<span class="mp-name">K3.2 Flash</span>';
  h.document.body.appendChild(pill);
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();
    assertChannelActive(widgetPanel, box, '');
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove(); pill.remove();
    h.dom.window.close();
  }
});

test('渠道判断修复 3：非会话路由即使 bridge 回退旧 sid，也不拿旧会话 wireAlias 冒充当前选择', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness({ url: 'http://localhost/', focusedSid: 'session_a' });
  const box = makeChannelRows(h.document);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota(TWO_KIMI_QUOTA);
  h.controller.getMainSummaryForSession = () => ({ context: { lastModelAlias: 'kimi-code/k3.2-flash', lastModelAliasAt: Date.now() } });
  h.controller.getModelKind = () => 'subscription';
  h.setDefaultModel('Kimi For Coding/k3.2-flash');
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove();
    h.dom.window.close();
  }
});

test('渠道判断修复 4：同名跨供应商下拉点击即时切换（官方根 @click.stop 也收得到，事件仍正常到达原 handler 且不 preventDefault）', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness({ url: 'http://localhost/', focusedSid: '' });
  const box = makeChannelRows(h.document);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota(TWO_KIMI_QUOTA);
  h.controller.getModelKind = () => 'subscription';
  h.setDefaultModel('Kimi For Coding/k3.2-flash');

  const dropdownRoot = h.document.createElement('div');
  dropdownRoot.className = 'model-dropdown';
  dropdownRoot.addEventListener('click', (ev) => ev.stopPropagation()); // 复刻官方 wF 根节点 @click.stop
  dropdownRoot.innerHTML = '<button type="button" role="radio" aria-checked="true" class="mqs-row" data-row-key="provider:Kimi For Coding/k3.2-flash">K3.2 Flash</button><button type="button" role="radio" aria-checked="false" class="mqs-row" data-row-key="provider:kimi-code/k3.2-flash">K3.2 Flash</button>';
  h.document.body.appendChild(dropdownRoot);
  const rowButtons = dropdownRoot.querySelectorAll('button');
  let originalClicks = 0;
  rowButtons.forEach((b) => b.addEventListener('click', () => { originalClicks += 1; }));
  let docBubbleSaw = 0;
  const onDocBubble = () => { docBubbleSaw += 1; };
  h.document.addEventListener('click', onDocBubble);
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');

    // 静态 jsdom 中 aria-checked 仍停在第一行 true，但点击第二行必须立即以点击行生效
    const ev1 = new h.window.MouseEvent('click', { bubbles: true, cancelable: true });
    rowButtons[1].dispatchEvent(ev1);
    assert.equal(ev1.defaultPrevented, false);
    assertChannelActive(widgetPanel, box, 'kimi-current');

    h.click(rowButtons[0]);
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');
    assert.equal(originalClicks, 2, '官方自身按钮 click 处理器照常执行');
    assert.equal(docBubbleSaw, 0, '外部模拟的 @click.stop 气泡拦截照常生效');
  } finally {
    h.document.removeEventListener('click', onDocBubble);
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove(); dropdownRoot.remove();
    h.dom.window.close();
  }
});

test('渠道判断修复 5：会话页切下拉未发消息跟随当前选中模型，更新的 wire 用量到达后让位给真实 wire', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness(); // 默认 /sessions/session_a
  const box = makeChannelRows(h.document);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota(TWO_KIMI_QUOTA);
  const summary = { context: { lastModelAlias: 'Kimi For Coding/k3.2-flash', lastModelAliasAt: Date.now() - 10_000 } };
  h.controller.getMainSummaryForSession = () => summary;
  h.controller.getModelKind = () => 'subscription';

  const dd = h.document.createElement('div');
  dd.innerHTML = '<button type="button" class="mqs-row" data-row-key="provider:kimi-code/k3.2-flash">K3.2 Flash</button>';
  h.document.body.appendChild(dd);
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');

    h.click(dd.querySelector('button'));
    assertChannelActive(widgetPanel, box, 'kimi-current');

    // 模拟随后产生更晚的真实 usage.record（不同供应商），旧 pick 不得永久压过真实 wire
    summary.context.lastModelAlias = 'Kimi For Coding/k3.2-flash';
    summary.context.lastModelAliasAt = Date.now() + 10_000;
    h.emitFeed({ kind: 'activity', eventType: 'turn.step.completed', sessionId: 'session_a' });
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove(); dd.remove();
    h.dom.window.close();
  }
});

test('渠道判断修复 6：草稿页点击模型后切到另一会话，旧草稿 pick 不残留污染目标会话 wire 高亮', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness({ url: 'http://localhost/', focusedSid: '' });
  const box = makeChannelRows(h.document);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota(TWO_KIMI_QUOTA);
  h.controller.getModelKind = () => 'subscription';
  h.setDefaultModel('Kimi For Coding/k3.2-flash');
  h.controller.getMainSummaryForSession = (sid) => (sid === 'session_b'
    ? { context: { lastModelAlias: 'Kimi For Coding/k3.2-flash', lastModelAliasAt: 1 } } : null);

  const dd = h.document.createElement('button');
  dd.className = 'mqs-row';
  dd.dataset.rowKey = 'provider:kimi-code/k3.2-flash';
  dd.textContent = 'K3.2 Flash';
  h.document.body.appendChild(dd);
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.click(dd);
    assertChannelActive(widgetPanel, box, 'kimi-current');

    h.window.history.replaceState({}, '', '/sessions/session_b');
    h.setFocusedSid('session_b');
    h.instance.housekeepingTick();
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove(); dd.remove();
    h.dom.window.close();
  }
});

test('渠道判断修复 7：下拉 aria-checked 键盘变化驱动高亮，关下拉触发 reloadRouteMaps 并用新 defaultModel 刷新', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness({ url: 'http://localhost/', focusedSid: '' });
  const box = makeChannelRows(h.document);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota(TWO_KIMI_QUOTA);
  h.controller.getModelKind = () => 'subscription';
  h.setDefaultModel('');

  const list = h.document.createElement('div');
  list.className = 'mqs-list';
  list.setAttribute('role', 'radiogroup');
  list.innerHTML = '<button type="button" role="radio" aria-checked="false" class="mqs-row" data-row-key="provider:Kimi For Coding/k3.2-flash"></button><button type="button" role="radio" aria-checked="false" class="mqs-row" data-row-key="provider:kimi-code/k3.2-flash"></button>';
  h.document.body.appendChild(list);
  const opts = list.querySelectorAll('button');
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();

    opts[0].setAttribute('aria-checked', 'true');
    h.instance.housekeepingTick();
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');

    opts[0].setAttribute('aria-checked', 'false');
    opts[1].setAttribute('aria-checked', 'true');
    h.instance.housekeepingTick();
    assertChannelActive(widgetPanel, box, 'kimi-current');

    // 关下拉：列表卸载，defaultModel 已更新为 Kimi For Coding（模拟官方 saveModelSelection）
    h.setDefaultModel('Kimi For Coding/k3.2-flash');
    list.remove();
    h.instance.housekeepingTick();
    await new Promise((r) => setTimeout(r, 30));
    assert.ok((h.calls.routeReloads || 0) >= 1, '关下拉应触发 reloadRouteMaps 刷新配置缓存');
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove(); list.remove();
    h.dom.window.close();
  }
});

test('渠道判断修复 8：teardown 移除下拉点击监听且无悬挂一次性定时器', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness({ url: 'http://localhost/', focusedSid: '' });
  const box = makeChannelRows(h.document);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota(TWO_KIMI_QUOTA);
  h.controller.getModelKind = () => 'subscription';
  h.setDefaultModel('Kimi For Coding/k3.2-flash');

  const btn = h.document.createElement('button');
  btn.className = 'mqs-row';
  btn.dataset.rowKey = 'provider:kimi-code/k3.2-flash';
  h.document.body.appendChild(btn);
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.click(btn);
    assertChannelActive(widgetPanel, box, 'kimi-current');

    h.instance.teardown();
    assert.equal(h.instance.getStats().entryActiveTimers, 0, 'teardown 后 entry 一次性/周期定时器清零');
    btn.dataset.rowKey = 'provider:Kimi For Coding/k3.2-flash';
    h.click(btn);
    assertChannelActive(widgetPanel, box, 'kimi-current', 'teardown 后点击下拉不再改变高亮');
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove(); btn.remove();
    h.dom.window.close();
  }
});

test('终审 B1 回归：下拉已确认旧 pick 在关下拉后不得豁免 wire 时间比较，新真实模型记录优先', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness(); // /sessions/session_a
  const box = makeChannelRows(h.document);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota(TWO_KIMI_QUOTA);
  h.controller.getModelKind = () => 'subscription';
  const summary = { context: { lastModelAlias: 'Kimi For Coding/k3.2-flash', lastModelAliasAt: Date.now() - 20_000 } };
  h.controller.getMainSummaryForSession = () => summary;
  h.setDefaultModel('');

  const list = h.document.createElement('div');
  list.className = 'mqs-list';
  list.setAttribute('role', 'radiogroup');
  list.innerHTML = '<button type="button" role="radio" aria-checked="true" class="mqs-row" data-row-key="provider:kimi-code/k3.2-flash">K3.2 Flash</button><button type="button" role="radio" aria-checked="false" class="mqs-row" data-row-key="provider:Kimi For Coding/k3.2-flash">K3.2 Flash</button>';
  h.document.body.appendChild(list);
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();

    // 点击已勾选的主订阅行：openAlias === pick.alias，立即 domConfirmed=true
    h.click(list.querySelector('button'));
    assertChannelActive(widgetPanel, box, 'kimi-current');

    // 关闭下拉，随后 wire 到达时间更新的 Kimi For Coding 真实模型记录
    list.remove();
    summary.context.lastModelAlias = 'Kimi For Coding/k3.2-flash';
    summary.context.lastModelAliasAt = Date.now() + 20_000;
    h.instance.housekeepingTick();
    await new Promise((r) => setTimeout(r, 30));
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove(); list.remove();
    h.dom.window.close();
  }
});

test('终审 B2 回归：未确认旧 pick 在关下拉再重开后，不阻挡后续键盘改选出的新 aria-checked 勾选', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness({ url: 'http://localhost/', focusedSid: '' });
  const box = makeChannelRows(h.document);
  const extraRow = h.document.createElement('div');
  extraRow.innerHTML = '<div class="ksb-quota-row" data-qrow-id="provider:KC2"><span class="ksb-quota-row-label">KC2</span></div>';
  while (extraRow.firstChild) box.appendChild(extraRow.firstChild);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota({
    kimiRows: [
      { id: 'kimi-current', label: '主' },
      { id: 'provider:Kimi For Coding', label: 'Kimi For Coding' },
      { id: 'provider:KC2', providerId: 'KC2', label: 'KC2' }
    ],
    deepseek: null
  });
  h.controller.getModelKind = () => 'subscription';
  h.setDefaultModel('');

  const list1 = h.document.createElement('div');
  list1.className = 'mqs-list';
  list1.setAttribute('role', 'radiogroup');
  list1.innerHTML = '<button type="button" role="radio" aria-checked="true" class="mqs-row" data-row-key="provider:kimi-code/k3.2-flash">A</button><button type="button" role="radio" aria-checked="false" class="mqs-row" data-row-key="provider:Kimi For Coding/k3.2-flash">B</button>';
  h.document.body.appendChild(list1);
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();

    // 原勾选 A（kimi-code），点击 B（Kimi For Coding）后立即关闭下拉（静态 DOM 未先改 aria-checked，pick 未确认）
    h.click(list1.querySelectorAll('button')[1]);
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');
    list1.remove();
    h.instance.housekeepingTick();

    // 重开下拉并已用键盘改选为 C（KC2，与旧勾选 A 和旧 pick B 都不同）
    const list2 = h.document.createElement('div');
    list2.className = 'mqs-list';
    list2.setAttribute('role', 'radiogroup');
    list2.innerHTML = '<button type="button" role="radio" aria-checked="true" class="mqs-row" data-row-key="provider:KC2/k3.2-flash">C</button>';
    h.document.body.appendChild(list2);
    h.instance.housekeepingTick();
    assertChannelActive(widgetPanel, box, 'provider:KC2');
    list2.remove();
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove(); list1.remove();
    h.dom.window.close();
  }
});

test('终审 B2 补充回归：A→点 B→关→重开初始为 B→键盘改回 A，新下拉 DOM 代次使旧 pick 不再误拦截 A', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const prevChId = widgetPanel.activeQuotaChannelId;
  const prevEls = widgetPanel.els;
  const h = createHarness({ url: 'http://localhost/', focusedSid: '' });
  const box = makeChannelRows(h.document);
  widgetPanel.els = { ...(prevEls || {}), widget: box };
  h.setSharedQuota(TWO_KIMI_QUOTA);
  h.controller.getModelKind = () => 'subscription';
  h.setDefaultModel('Kimi For Coding/k3.2-flash');

  const list1 = h.document.createElement('div');
  list1.className = 'mqs-list';
  list1.setAttribute('role', 'radiogroup');
  list1.innerHTML = '<button type="button" role="radio" aria-checked="true" class="mqs-row" data-row-key="provider:kimi-code/k3.2-flash">A</button><button type="button" role="radio" aria-checked="false" class="mqs-row" data-row-key="provider:Kimi For Coding/k3.2-flash">B</button>';
  h.document.body.appendChild(list1);
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();

    h.click(list1.querySelectorAll('button')[1]);
    assertChannelActive(widgetPanel, box, 'provider:Kimi For Coding');
    list1.remove();
    h.instance.housekeepingTick();

    // 重开：官方 v-if 新建不同 DOM 节点，初始勾选 B；首次巡检前键盘改回 A
    const list2 = h.document.createElement('div');
    list2.className = 'mqs-list';
    list2.setAttribute('role', 'radiogroup');
    list2.innerHTML = '<button type="button" role="radio" aria-checked="false" class="mqs-row" data-row-key="provider:kimi-code/k3.2-flash">A</button><button type="button" role="radio" aria-checked="true" class="mqs-row" data-row-key="provider:Kimi For Coding/k3.2-flash">B</button>';
    h.document.body.appendChild(list2);
    list2.querySelectorAll('button')[1].setAttribute('aria-checked', 'false');
    list2.querySelectorAll('button')[0].setAttribute('aria-checked', 'true');

    h.instance.housekeepingTick();
    assertChannelActive(widgetPanel, box, 'kimi-current');
    h.instance.housekeepingTick();
    assertChannelActive(widgetPanel, box, 'kimi-current', '后续巡检也不反弹回旧 pick');
    list2.remove();
  } finally {
    h.instance.teardown();
    widgetPanel.activeQuotaChannelId = prevChId;
    widgetPanel.els = prevEls;
    box.remove(); list1.remove();
    h.dom.window.close();
  }
});

test('渠道同源专修：widgets.update 的 channelModelAlias/channelModelKind 与左栏精确渠道一致，不被 label override 改错', async () => {
  const h = createHarness();
  h.controller.getMainSummaryForSession = () => ({
    turns: {}, turnOrder: [], sessionMain: { lastEndedAt: 1000 },
    context: { lastModelAlias: 'Kimi For Coding/k3.2-flash', lastModelAliasAt: 1, lastTurnPromptAt: 500 }
  });
  h.controller.getModelKind = (alias) => (String(alias).startsWith('DeepSeek') ? 'priced' : 'subscription');
  h.controller.findAliasByModelLabel = (label) => (label.includes('K3.2 Flash') ? 'kimi-code/k3.2-flash' : '');

  const pill = h.document.createElement('button');
  pill.className = 'model-pill';
  pill.innerHTML = '<span class="mp-name">K3.2 Flash</span>';
  h.document.body.appendChild(pill);
  try {
    await h.instance.ready;
    await new Promise((r) => setTimeout(r, 20));
    h.instance.housekeepingTick();
    let lastUpd = h.calls.widgetsUpdates.at(-1);
    assert.equal(lastUpd.channelModelAlias, 'Kimi For Coding/k3.2-flash', '提示条渠道 alias 必须用精确渠道 alias，不能被 DOM label 猜成主渠道');
    assert.equal(lastUpd.channelModelKind, 'subscription');

    // DeepSeek wire 模型在 label override 下也保持 priced 与自身 alias
    h.controller.getMainSummaryForSession = () => ({
      turns: {}, turnOrder: [], sessionMain: { lastEndedAt: 1000 },
      context: { lastModelAlias: 'DeepSeek/deepseek-flash', lastModelAliasAt: 1, lastTurnPromptAt: 500 }
    });
    h.emitFeed({ kind: 'activity', eventType: 'turn.step.completed', sessionId: 'session_a' });
    lastUpd = h.calls.widgetsUpdates.at(-1);
    assert.equal(lastUpd.channelModelAlias, 'DeepSeek/deepseek-flash');
    assert.equal(lastUpd.channelModelKind, 'priced');

    // 整页看板 activeChannelId 与左栏精确渠道一致
    h.controller.getMainSummaryForSession = () => ({
      turns: {}, turnOrder: [], sessionMain: { lastEndedAt: 1000 },
      context: { lastModelAlias: 'Kimi For Coding/k3.2-flash', lastModelAliasAt: 1 }
    });
    h.setSharedQuota({
      kimiRows: [
        { id: 'kimi-current', label: '主', fiveHourPct: 90, monthPct: 40 },
        { id: 'provider:Kimi For Coding', label: 'Kimi For Coding', fiveHourPct: 35, monthPct: 70 }
      ],
      deepseek: null
    });
    h.instance.open();
    await h.instance.whenSettled();
    await new Promise((r) => setTimeout(r, 250));
    const vm = h.calls.viewUpdate.at(-1);
    assert.equal(vm?.activeChannelId, 'provider:Kimi For Coding', '整页当前渠道药丸也应与左栏同源');
  } finally {
    pill.remove();
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('交接深读通道：非 deep 仍读尾部 1.5MB，deep 模式向前分段读并在找到前部压缩摘要后停止', async () => {
  const h = createHarness();
  const fillerLine = '{"type":"context.append_loop_event","event":{"type":"tool.call","name":"Read","toolCallId":"x","args":{"path":"/repo/noise.ts"}}}\n';
  const fillerBytes = Buffer.from(fillerLine.repeat(Math.ceil((1.8 * 1024 * 1024) / fillerLine.length)));
  const tailBytes = fillerBytes.subarray(0, Math.floor(1.8 * 1024 * 1024));
  const headLine = Buffer.from('{"type":"context.apply_compaction","time":10,"summary":"## 当前任务\\n早期前部压缩目标Zeta"}\n{"type":"turn.prompt","promptId":"u-early","origin":{"kind":"user"},"input":"早期主任务目标Alpha"}\n');
  const fullBuf = Buffer.concat([headLine, tailBytes]);
  const ranges = [];
  Object.assign(h.factories.source, {
    resolveSessionWirePath: async () => ({ path: '/tmp/fake-wire.jsonl' }),
    statWire: async () => ({ size: fullBuf.length, mtimeMs: 1 }),
    readRange: async (p, start, end) => { ranges.push([start, end]); return new Uint8Array(fullBuf.subarray(start, end)); }
  });
  try {
    await h.instance.ready;
    const getter = h.calls.widgetsUpdates.at(-1)?.getHandoffFacts;
    assert.equal(typeof getter, 'function');
    const normal = await getter('session_a');
    assert.ok(!normal.compactionSummary.includes('早期前部压缩目标Zeta'), `非 deep 不应读到前部压缩摘要：${normal.compactionSummary}`);
    const rangesAfterNormal = ranges.length;

    const deep = await getter('session_a', { deep: true });
    assert.ok(deep.compactionSummary.includes('早期前部压缩目标Zeta'), `deep 读取应拿到前部压缩摘要：${deep.compactionSummary}`);
    assert.ok(ranges.length > rangesAfterNormal, 'deep 应发起更多向前读取');
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('终审 BLOCKING 回归：agentBusy 仅由真实工作态驱动，offline/ratelimit 不算忙碌', async () => {
  const { panel: widgetPanel } = await import('../src/content/panel-state.js');
  const h = createHarness();
  const prevStatus = widgetPanel.metrics.agentStatus;
  try {
    const readBusyFor = (status) => {
      widgetPanel.metrics.agentStatus = status;
      h.emitFeed({ kind: 'activity', eventType: 'agent.status.updated', sessionId: 'session_a' });
      return h.calls.widgetsUpdates[h.calls.widgetsUpdates.length - 1]?.agentBusy;
    };
    assert.equal(readBusyFor('offline'), false, 'offline 离线态不得当成进行中');
    assert.equal(readBusyFor('ratelimit'), false, 'ratelimit 暂停态不得当成进行中');
    assert.equal(readBusyFor('idle'), false);
    assert.equal(readBusyFor('thinking'), true, 'thinking 工作态应为 busy');
    assert.equal(readBusyFor('executing'), true, 'executing 工作态应为 busy');
    assert.equal(readBusyFor('subagent'), true, 'subagent 工作态应为 busy');
  } finally {
    widgetPanel.metrics.agentStatus = prevStatus;
    h.instance.teardown();
  }
});


test('T7 交接文件存在性过滤：仅探 POSIX 绝对路径、严格 null 剔除、403/超时保守保留且不拖成 readFailed', async () => {
  const h = createHarness();
  try {
    await h.instance.ready;
    const getter = h.calls.widgetsUpdates.at(-1)?.getHandoffFacts;
    assert.equal(typeof getter, 'function');
    const edits = [
      ['pA', '/repo/abs/a.js'],
      ['pB', '/repo/abs/b.js'],
      ['pC', '/repo/abs/c.js'],
      ['pRel', 'src/relative.js'],
      ['pWin', 'C:\\repo\\win.js']
    ];
    const wire = edits.map(([id, p], i) => JSON.stringify({
      type: 'context.append_loop_event', time: 100 + i,
      event: { type: 'tool.call', toolCallId: id, name: 'Edit', args: { file_path: p } }
    })).join('\n') + '\n';
    const bytes = new TextEncoder().encode(wire);
    const probed = [];
    Object.assign(h.factories.source, {
      resolveSessionWirePath: async () => ({ path: '/tmp/wire.jsonl' }),
      statWire: async (p) => {
        if (p === '/tmp/wire.jsonl') return { size: bytes.length, mtimeMs: 1 };
        probed.push(p);
        if (p.endsWith('/a.js')) return null;
        if (p.endsWith('/b.js')) return { size: 1 };
        if (p.endsWith('/c.js')) throw new Error('HTTP 403');
        return { size: 1 };
      },
      readRange: async () => bytes,
      readSessionCwd: async () => ({ cwdName: 'proj', title: '存在性测试' })
    });
    const facts = await getter('session_a');
    assert.equal(facts.readFailed, false);
    assert.equal(facts.windowReachedHead, true, '小文件全量读取达文件头');
    assert.ok(!facts.codeFiles.includes('/repo/abs/a.js'), '404 严格 null 必须剔除');
    assert.ok(facts.codeFiles.includes('/repo/abs/b.js'), '存在文件保留');
    assert.ok(facts.codeFiles.includes('/repo/abs/c.js'), '403 异常保守保留');
    assert.deepEqual([...new Set(probed)].sort(), ['/repo/abs/a.js', '/repo/abs/b.js', '/repo/abs/c.js'], '相对路径与 Windows 盘符不探测');
    assert.ok(!probed.includes('src/relative.js') && !probed.includes('C:\\repo\\win.js'));

    // statWire 永不 resolve：≤250ms race 超时后保留全部候选、readFailed 仍 false
    const slowWire = JSON.stringify({
      type: 'context.append_loop_event', time: 1,
      event: { type: 'tool.call', toolCallId: 'slow', name: 'Edit', args: { file_path: '/repo/abs/slow.js' } }
    }) + '\n';
    const slowBytes = new TextEncoder().encode(slowWire);
    h.factories.source.statWire = async (p) => {
      if (p === '/tmp/wire.jsonl') return { size: slowBytes.length, mtimeMs: 1 };
      return new Promise(() => {});
    };
    h.factories.source.readRange = async () => slowBytes;
    const t0 = Date.now();
    const slowFacts = await getter('session_a', { deep: true });
    const elapsed = Date.now() - t0;
    assert.equal(slowFacts.readFailed, false, 'HEAD 超时绝不触发 emptyResult(true)');
    assert.ok(slowFacts.codeFiles.includes('/repo/abs/slow.js'), '超时原样保留全部候选');
    assert.ok(elapsed < 400, `HEAD 独立限时 250ms，总耗时 ${elapsed}ms`);
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('T12 entry 深读 windowReachedHead 与 emptyResult 新字段默认值', async () => {
  const h = createHarness();
  try {
    await h.instance.ready;
    const getter = h.calls.widgetsUpdates.at(-1)?.getHandoffFacts;
    const smallWire = JSON.stringify({ type: 'turn.prompt', promptId: 'p1', origin: { kind: 'user' }, input: '小文件目标', time: 1 }) + '\n';
    const smallBytes = new TextEncoder().encode(smallWire);
    Object.assign(h.factories.source, {
      resolveSessionWirePath: async () => ({ path: '/tmp/w.jsonl' }),
      statWire: async () => ({ size: smallBytes.length, mtimeMs: 1 }),
      readRange: async () => smallBytes,
      readSessionCwd: async () => ({ cwdName: 'proj', title: 't' })
    });
    const small = await getter('session_a', { deep: true });
    assert.equal(small.windowReachedHead, true);
    assert.deepEqual(small.summarySections, { goal: '', done: '', next: '', todo: [] });
    assert.equal(small.compactionSummaryRaw, '');
    assert.equal(small.compactionEventAt, 0);
    assert.deepEqual(small.ledgerRuleLines, []);
    assert.deepEqual(small.userRequirementLines, []);
    assert.equal(small.lastVerifyFact, null);
    assert.equal(small.lastCodeEditAt, 0);
    assert.equal(small.lastTodoAt, 0);
    assert.equal(small.lastSubstantiveUserAt, 1);

    // 6.3MB 无压缩事件：deep 最多读 6MB 未达文件头 → windowReachedHead=false
    const big = Buffer.alloc(6_300_000, 'x');
    h.factories.source.statWire = async (p) => (p === '/tmp/w.jsonl' ? { size: big.length, mtimeMs: 1 } : { size: 1 });
    h.factories.source.readRange = async (p, start, end) => new Uint8Array(big.subarray(start, end));
    const bigFacts = await getter('session_a', { deep: true });
    assert.equal(bigFacts.readFailed, false);
    assert.equal(bigFacts.windowReachedHead, false, '未扫到文件头时 windowReachedHead 必须为 false');

    // emptyResult fallback 补齐新字段默认值
    const savedResolve = h.factories.source.resolveSessionWirePath;
    h.factories.source.resolveSessionWirePath = undefined;
    const failed = await getter('session_a');
    assert.equal(failed.readFailed, true);
    assert.equal(failed.windowReachedHead, false);
    assert.deepEqual(failed.ledgerRuleLines, []);
    assert.deepEqual(failed.userRequirementLines, []);
    assert.equal(failed.compactionEventAt, 0);
    assert.equal(failed.lastVerifyFact, null);
    h.factories.source.resolveSessionWirePath = savedResolve;
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('T13 entry 深读按行识别真实压缩事件、忽略文本提及且 O(n) 分块向前读取', async () => {
  const h = createHarness();
  try {
    await h.instance.ready;
    const getter = h.calls.widgetsUpdates.at(-1)?.getHandoffFacts;
    const parts = [];
    let bytesLen = 0;
    const pushRaw = (s) => {
      parts.push(s);
      bytesLen += Buffer.byteLength(s, 'utf8');
    };
    const padTo = (target) => {
      while (bytesLen < target) {
        const base = '{"type":"llm.request","pad":""}';
        const need = target - bytesLen - Buffer.byteLength(base) - 1;
        if (need <= 0) break;
        pushRaw(`${JSON.stringify({ type: 'llm.request', pad: 'x'.repeat(need) })}\n`);
      }
    };
    pushRaw(JSON.stringify({ type: 'turn.prompt', promptId: 'p0', origin: { kind: 'user' }, input: '起点真实目标：重做缓存压缩信息分区', time: 10 }) + '\n');
    pushRaw(JSON.stringify({
      type: 'context.append_loop_event', time: 20,
      event: { type: 'tool.call', toolCallId: 'aq1', name: 'AskUserQuestion', args: { questions: [{ header: '布局方向', question: '底部条怎么排？', options: [{ label: '单行分区合并' }] }] } }
    }) + '\n');
    pushRaw(JSON.stringify({
      type: 'context.append_loop_event', time: 21,
      event: { type: 'tool.result', toolCallId: 'aq1', result: { output: JSON.stringify({ answers: { '底部条怎么排？': '单行分区合并' } }) } }
    }) + '\n');
    padTo(1_400_000);
    pushRaw(JSON.stringify({ type: 'turn.prompt', promptId: 'pMid', origin: { kind: 'user' }, input: '窗口中段的用户补充要求，不应冒充会话起点目标', time: 40 }) + '\n');
    pushRaw(JSON.stringify({ type: 'turn.ended', turnId: 'tm', reason: 'completed', time: 41 }) + '\n');
    padTo(1_500_000);
    pushRaw(JSON.stringify({
      type: 'context.append_loop_event', time: 50,
      event: { type: 'content.part', uuid: 'think-mention', turnId: '2', step: 1, part: { type: 'think', text: '排查时看到 context.apply_compaction 与 turn.prompt kind user 字样，但这里只是思考文本提及，不是真实压缩事件。' } }
    }) + '\n');
    pushRaw(JSON.stringify({ type: 'turn.prompt', promptId: 'p1', origin: { kind: 'user' }, input: '后续最新要求：保持单行分区', time: 60 }) + '\n');
    pushRaw(JSON.stringify({ type: 'turn.ended', turnId: 't2', reason: 'completed', time: 61 }) + '\n');
    padTo(3_800_000);

    const buf = new TextEncoder().encode(parts.join(''));
    assert.ok(buf.length >= 3_790_000 && buf.length <= 3_800_000, `夹具大小应约 3.8MB，实际 ${buf.length}`);

    const ranges = [];
    Object.assign(h.factories.source, {
      resolveSessionWirePath: async () => ({ path: '/tmp/w.jsonl' }),
      statWire: async () => ({ size: buf.length, mtimeMs: 1 }),
      readRange: async (p, start, end) => {
        ranges.push([start, end]);
        return new Uint8Array(buf.subarray(start, end));
      },
      readSessionCwd: async () => ({ cwdName: 'proj', title: 't' })
    });
    const facts = await getter('session_a', { deep: true });
    assert.equal(facts.readFailed, false);
    assert.equal(facts.windowReachedHead, true, '思考文本提及 context.apply_compaction 不得触发提前 break');
    assert.equal(facts.scanRangeText, '全量日志（至文件头）');
    assert.equal(facts.compactionEventAt, 0, '文本提及不得被识别为压缩事件');
    assert.equal(facts.initialGoal, '起点真实目标：重做缓存压缩信息分区');
    assert.ok(facts.decisions.some((d) => d.includes('布局方向') && d.includes('单行分区合并')), `跨块前部拍板应保留：${JSON.stringify(facts.decisions)}`);
    const totalRead = ranges.reduce((sum, [s, e]) => sum + (e - s), 0);
    assert.ok(totalRead <= buf.length + 1_500_000, `深读必须按区间向前读（O(n)），不得重复读到文件尾：totalRead=${totalRead}, size=${buf.length}`);
    assert.ok(ranges.every(([s, e]) => e - s <= 1_500_000), '单次 readRange 不超过 1.5MB');
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('T14 entry 深读遇到真实压缩事件且前方有真实用户 prompt 时正向提前停止', async () => {
  const h = createHarness();
  try {
    await h.instance.ready;
    const getter = h.calls.widgetsUpdates.at(-1)?.getHandoffFacts;
    const parts = [];
    let bytesLen = 0;
    const pushRaw = (s) => { parts.push(s); bytesLen += Buffer.byteLength(s, 'utf8'); };
    const padTo = (target) => {
      while (bytesLen < target) {
        const base = '{"type":"llm.request","pad":""}';
        const need = target - bytesLen - Buffer.byteLength(base) - 1;
        if (need <= 0) break;
        pushRaw(`${JSON.stringify({ type: 'llm.request', pad: 'x'.repeat(need) })}\n`);
      }
    };
    pushRaw(JSON.stringify({ type: 'turn.prompt', promptId: 'pre', origin: { kind: 'user' }, input: '压缩前更早历史目标不应纳入窗口', time: 5 }) + '\n');
    padTo(1_700_000);
    pushRaw(JSON.stringify({ type: 'turn.prompt', promptId: 'pu', origin: { kind: 'user' }, input: '压缩前最近目标', time: 100 }) + '\n');
    padTo(2_000_000);
    pushRaw(JSON.stringify({ type: 'context.apply_compaction', time: 999, summary: '## 当前主任务与最高约束\n压缩摘要主线：继续交接优化' }) + '\n');
    padTo(4_500_000);

    const buf = new TextEncoder().encode(parts.join(''));
    const ranges = [];
    Object.assign(h.factories.source, {
      resolveSessionWirePath: async () => ({ path: '/tmp/w.jsonl' }),
      statWire: async () => ({ size: buf.length, mtimeMs: 1 }),
      readRange: async (p, start, end) => {
        ranges.push([start, end]);
        return new Uint8Array(buf.subarray(start, end));
      },
      readSessionCwd: async () => ({ cwdName: 'proj', title: 't' })
    });
    const facts = await getter('session_a', { deep: true });
    assert.equal(facts.readFailed, false);
    assert.equal(facts.windowReachedHead, false, '找到压缩边界后应停在压缩点所在块起点，不再向更早历史深读');
    assert.equal(facts.compactionEventAt, 999);
    assert.ok(facts.compactionSummaryRaw.includes('压缩摘要主线：继续交接优化'));
    assert.equal(ranges.length, 2, `第二块已同时含用户 prompt 与真实压缩事件，应读 2 块即停，实际 ${ranges.length} 块`);
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('V2 交接桥接：loadHandoffFactsForSession 附加 state.json cwd 与 .git HEAD、唯一存在计划与存在性过滤后的 keyFiles', async () => {
  const h = createHarness();
  const wirePath = '/fake/sessions/session_a/agents/main/wire.jsonl';
  const planPath = '/fake/sessions/session_a/agents/main/plans/plan-current.md';
  const sha = 'c'.repeat(40);
  const wireText = [
    JSON.stringify({ type: 'turn.prompt', promptId: 'msg_1', origin: { kind: 'user' }, input: [{ type: 'text', text: '修现场交接卡' }], time: 10 }) + '\n',
    JSON.stringify({ type: 'plan_mode.enter', agentId: 'main', id: 'plan-current', time: 15 }) + '\n',
    JSON.stringify({ type: 'context.append_loop_event', time: 20, event: { type: 'tool.call', toolCallId: 't1', name: 'Bash', args: { command: 'npm test' } } }) + '\n',
    JSON.stringify({ type: 'context.append_loop_event', time: 21, event: { type: 'tool.result', toolCallId: 't1', result: { output: 'pass 88 fail 0' } } }) + '\n',
    JSON.stringify({ type: 'context.append_loop_event', time: 30, event: { type: 'tool.call', toolCallId: 'e1', name: 'Edit', args: { path: '/repo/worktree-x/src/ok.js' } } }) + '\n',
    JSON.stringify({ type: 'context.append_loop_event', time: 31, event: { type: 'tool.call', toolCallId: 'e2', name: 'Edit', args: { path: '/repo/worktree-x/src/missing.js' } } }) + '\n'
  ].join('');
  const wireBuf = Buffer.from(wireText);
  const files = new Map([
    [wirePath, wireBuf],
    ['/fake/sessions/session_a/state.json', Buffer.from(JSON.stringify({ cwd: '/repo/worktree-x' }))],
    ['/repo/worktree-x/.git/HEAD', Buffer.from('ref: refs/heads/main\n')],
    ['/repo/worktree-x/.git/refs/heads/main', Buffer.from(sha + '\n')],
    [planPath, Buffer.from('# current plan')],
    ['/repo/worktree-x/src/ok.js', Buffer.from('code')]
  ]);
  Object.assign(h.factories.source, {
    resolveSessionWirePath: async () => ({ path: wirePath }),
    statWire: async (p) => (files.has(p) ? { size: files.get(p).length, mtimeMs: 1 } : null),
    readRange: async (p, start, end) => {
      const b = files.get(p);
      if (!b) throw new Error('HTTP 404');
      return new Uint8Array(b.subarray(start, end));
    }
  });
  try {
    await h.instance.ready;
    const getter = h.calls.widgetsUpdates.at(-1)?.getHandoffFacts;
    const facts = await getter('session_a', { deep: true });
    assert.equal(facts.readFailed, false);
    assert.ok(facts.lastVerifyFact, '主验证事实完好');
    assert.ok(facts.handoffEvidence && typeof facts.handoffEvidence === 'object', '返回带 handoffEvidence');
    assert.equal(facts.handoffEvidence.git.cwd, '/repo/worktree-x');
    assert.equal(facts.handoffEvidence.git.branch, 'main');
    assert.equal(facts.handoffEvidence.git.head, sha);
    assert.equal(facts.handoffEvidence.git.headVerified, true);
    assert.equal(facts.handoffEvidence.activePlan?.path, planPath);
    assert.equal(facts.handoffEvidence.activePlan?.existsChecked, true);
    assert.ok(facts.handoffEvidence.keyFiles.every((k) => k.existsChecked === true));
    assert.ok(facts.handoffEvidence.keyFiles.some((k) => k.path === '/repo/worktree-x/src/ok.js'));
    assert.ok(!facts.handoffEvidence.keyFiles.some((k) => k.path === '/repo/worktree-x/src/missing.js'));
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('V2 交接桥接：.git 与 state.json 失败降级不拖垮主 facts，慢增强受独立预算约束不超 3.6s，emptyResult 带默认字段', async () => {
  const h = createHarness();
  const wirePath = '/fake/sessions/session_a/agents/main/wire.jsonl';
  const wireBuf = Buffer.from(
    JSON.stringify({ type: 'turn.prompt', promptId: 'msg_1', origin: { kind: 'user' }, input: [{ type: 'text', text: '主目标不能丢' }], time: 10 }) + '\n' +
    JSON.stringify({ type: 'context.append_loop_event', time: 20, event: { type: 'tool.call', toolCallId: 't1', name: 'Bash', args: { command: 'npm test' } } }) + '\n' +
    JSON.stringify({ type: 'context.append_loop_event', time: 21, event: { type: 'tool.result', toolCallId: 't1', result: { output: 'pass 12 fail 0' } } }) + '\n'
  );
  Object.assign(h.factories.source, {
    resolveSessionWirePath: async () => ({ path: wirePath }),
    statWire: async (p) => (p === wirePath ? { size: wireBuf.length, mtimeMs: 1 } : { size: 100, mtimeMs: 1 }),
    readRange: async (p, start, end) => {
      if (p === wirePath) return new Uint8Array(wireBuf.subarray(start, end));
      if (p.endsWith('/state.json')) return new Uint8Array(Buffer.from(JSON.stringify({ cwd: '/repo/wt' })));
      if (p.includes('/.git')) {
        await new Promise((r) => setTimeout(r, 600));
        return new Uint8Array(Buffer.from('ref: refs/heads/slow\n'));
      }
      throw new Error('state.json read failed');
    }
  });
  try {
    await h.instance.ready;
    const getter = h.calls.widgetsUpdates.at(-1)?.getHandoffFacts;
    const t0 = Date.now();
    const facts = await getter('session_a', { deep: true });
    const elapsed = Date.now() - t0;
    assert.equal(facts.readFailed, false, '慢增强不得把主 facts 变成 emptyResult');
    assert.ok(facts.goal.includes('主目标不能丢'));
    assert.ok(facts.lastVerifyFact && facts.lastVerifyFact.passCount === 12);
    assert.ok(elapsed < 3000, `增强须在剩余预算内快速回退，实际总耗时 ${elapsed}ms`);
    assert.ok(facts.handoffEvidence && facts.handoffEvidence.git.headVerified === false);

    h.factories.source.resolveSessionWirePath = async () => null;
    const failed = await getter('session_a', { deep: true });
    assert.equal(failed.readFailed, true);
    assert.ok(failed.handoffEvidence && 'git' in failed.handoffEvidence && 'latestUser' in failed.handoffEvidence, 'emptyResult 也带完整 handoffEvidence 默认结构');
  } finally {
    h.instance.teardown();
    h.dom.window.close();
  }
});

test('entry：真实项目名 wm_cli 不被误当工作区哈希过滤（仅过滤 wm_<10+ hex>）', async () => {
  const h = createHarness();
  try {
    h.controller.getMerged = () => ({
      todayKey: '2026-12-24', range: { fromDay: '2026-12-18', toDay: '2026-12-24' }, hasData: true,
      rangeKpis: { b: [1, 0, 0, 0], totalTokens: 1, requests: 1, cacheHitPercent: null, avgTokensPerRequest: null },
      prevRangeKpis: { b: [0, 0, 0, 0], totalTokens: 0, requests: 0, cacheHitPercent: null, avgTokensPerRequest: null },
      allTimeKpis: { b: [1, 0, 0, 0], totalTokens: 1, requests: 1, cacheHitPercent: null, avgTokensPerRequest: null },
      bucketTotals: [1, 0, 0, 0], dailySeries: [],
      todayDeepseek: { costNano: 0, pricedTokens: 0, bucketAmountsNano: { inputOther: 0, cacheRead: 0, output: 0 }, models: [], calls: 0, unpricedCount: 0, unreadableCount: 0 },
      modelsTable: [], scopeTable: { turnMain: 1, turnSub: 0, session: 0, prediction: 0, unassigned: 0 },
      topSessions: { items: [{ sessionId: 'session_top1', shortId: 'top1', cwdName: 'wm_cli', costNano: 1, pricedTokens: 1, partial: false, groupNano: { mainTurn: 1, subagent: 0, background: 0 } }], totalSessions: 1, readSessions: 1, excludedCount: 0 }
    });
    h.factories.source.readSessionCwd = async () => null;
    await h.instance.ready;
    h.instance.open();
    await h.instance.whenSettled();
    await new Promise((r) => setTimeout(r, 30));
    const lastVm = h.calls.viewUpdate[h.calls.viewUpdate.length - 1];
    assert.ok(lastVm, '打开看板后应下发视图模型');
    assert.equal(lastVm.merged.topSessions.items[0].cwdName, 'wm_cli', '真实项目名 wm_cli 必须保留');
  } finally {
    h.instance.teardown();
  }
});

test('entry：异步初始化期间 teardown 不泄漏 controller/widgets', async () => {
  const h = createHarness();
  h.instance.teardown();
  await h.instance.ready;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.instance.isOpen(), false);
  assert.equal(h.calls.startDashboardLoop, 0);
  assert.equal(h.calls.viewUpdate.length, 0);
});
