import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

function installDomGlobals() {
  const html = '<!doctype html><html><head></head><body><aside class="side"><div class="col"><div class="sidebar-actions"><button class="btn-new-chat">新建会话</button></div><div class="session-list"></div><div id="ksb-host"></div><div class="side-footer"></div></div></aside></body></html>';
  const dom = new JSDOM(html, { url: 'http://localhost/sessions/session_a', pretendToBeVisual: true });
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: dom.window.localStorage, configurable: true, writable: true });
  return dom;
}

installDomGlobals();
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

let storageSeed = {};
const storageWrites = [];
globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => ({ [key]: storageSeed }),
      set: async (obj) => { storageWrites.push(obj); }
    }
  },
  runtime: { sendMessage: async () => ({}), getURL: (p) => `http://localhost/${p}` }
};

const metricsMod = await import('../src/metrics.js');
const ws = await import('../src/content/widget-structure.js');
const renderMod = await import('../src/content/render.js');
const petMod = await import('../src/content/pet-panel.js');
const panelMod = await import('../src/content/panel-state.js');
const cacheHintMod = await import('../src/content/cache-hint.js');

const panel = panelMod.panel;

// 老板桌面主窗口 localStorage 里被 v5/v6 洗过的真实配置快照（取自 leveldb 003819.ldb）
function makeBossWashedV6Config() {
  return {
    version: 6,
    modules: {
      header: { show: 'hidden', span: 2, stat: 'balance', dataLink: 'subscription' },
      input: { show: 'hidden', span: 1 },
      cache: { show: 'hidden', span: 1 },
      output: { show: 'hidden', span: 1 },
      speed: { show: 'hidden', span: 2 },
      duration: { show: 'hidden', span: 1 },
      quota5h: { show: 'mini', span: 2, pace: true, resetFormat: 'countdown' },
      quotaWeek: { show: 'hidden', span: 1, pace: true, resetFormat: 'countdown' },
      quotaMonth: { show: 'mini', span: 2, pace: true, resetFormat: 'countdown' },
      usageChart: { show: 'hidden', span: 2, chartRange: 'cycle' },
      pet: { show: 'full', span: 2, stat: 'speed', sidebarTidy: false, ballLink: 'console', cacheHint: true },
      agents: { show: 'hidden', span: 2, hiddenAgents: [] },
      external: { show: 'hidden', span: 1, hiddenAccounts: [] }
    },
    orderFull: ['pet'],
    orderMini: ['quota5h', 'quotaMonth'],
    orderHidden: ['header', 'input', 'cache', 'output', 'speed', 'duration', 'quotaWeek', 'usageChart', 'agents', 'external']
  };
}

const EXPECTED_ORDER_FULL = [
  'header', 'usageChart', 'quota5h', 'quotaMonth',
  'speed', 'duration', 'external', 'agents', 'pet'
];

function mountDesktop(t, cfg = metricsMod.migrateDesktopLayoutRestoreConfig(makeBossWashedV6Config())) {
  installDomGlobals();
  panel.standaloneMode = true;
  panel.todayOverview = null;
  panel.cliUsageConnected = true;
  panel.usageDailyCache = {};
  panel.usageHourlyCache = {};
  panel.quotaAuthRequired = false;
  panel.metrics.agentStatus = 'idle';
  ws.initWidgetStructure({
    isDisposed: () => false,
    manualRefresh() {}, beginOAuth() {}, fetchQuota() {}, fetchExternalProviders() {},
    openUsageCenter: null
  });
  ws.mountWidget(document.getElementById('ksb-host'));
  if (cfg) ws.applyWidgetConfig(cfg, { persist: false });
  t.after(() => {
    try { if (ws.isEditing()) ws.exitEditMode(); } catch { /* ignore */ }
    cacheHintMod.disposeCacheHint();
    petMod.disposePet();
    panel.cacheHint.painted = false;
    panel.standaloneMode = false;
    panel.todayOverview = null;
    panel.usageHourlyCache = {};
    document.getElementById('ksb-widget')?.remove();
  });
}

function openModuleMenuDom(id) {
  assert.ok(document.querySelector(`.ksb-module[data-module="${id}"] .ksb-module-badge`), `${id} 模块应有 ≡ 角标`);
  const container = document.createElement('div');
  container.innerHTML = ws.moduleMenuHTML(id);
  return container;
}

test('v7 恢复迁移：从被洗过的 v6 恢复原生自由组合布局，保留老板个人偏好，且只执行一次', () => {
  const migrate = metricsMod.migrateDesktopLayoutRestoreConfig;
  assert.equal(typeof migrate, 'function', 'metrics.js 应导出 migrateDesktopLayoutRestoreConfig');

  const restored = migrate(makeBossWashedV6Config());
  assert.equal(restored.version, 9);
  assert.deepEqual(restored.orderFull, EXPECTED_ORDER_FULL);
  assert.deepEqual(restored.orderMini, [], '固定区不再硬塞全宽额度模块，全部回到可自由组合区域');
  for (const id of EXPECTED_ORDER_FULL) {
    assert.equal(restored.modules[id].show, 'full', `${id} 应在展开区可见`);
  }
  for (const id of ['header', 'usageChart', 'quota5h', 'quotaMonth', 'speed', 'agents', 'pet']) {
    assert.equal(restored.modules[id].span, 2, `${id} 全宽（保证渠道全名与倒计时完整）`);
  }
  for (const id of ['duration', 'external']) {
    assert.equal(restored.modules[id].span, 1, `${id} 半宽成对组合`);
  }
  assert.deepEqual([...restored.orderFull, ...restored.orderMini, ...restored.orderHidden].sort(), [...metricsMod.WIDGET_MODULE_IDS].sort(), '13 个原生模块不重不漏');

  assert.equal(restored.modules.pet.stat, 'speed', '保留老板宠物大字位「速度」设置');
  assert.equal(restored.modules.pet.cacheHint, true, '保留老板开启的「对话缓存提醒」');
  assert.equal(restored.modules.pet.ballLink, 'console', '保留老板小球跳控制台设置');
  assert.equal(restored.modules.usageChart.chartRange, 'today', '消耗量默认切到今日大字档');
  assert.equal(restored.modules.header.stat, 'dsBalance', '标题行药丸默认 DeepSeek 余额');
  assert.equal(restored.modules.external.stat, 'dsDaily', '外部账户半宽槽位默认显示 DS 今日');

  const edited = JSON.parse(JSON.stringify(restored));
  edited.modules.quota5h.show = 'hidden';
  edited.orderFull = edited.orderFull.filter((id) => id !== 'quota5h');
  edited.orderHidden.push('quota5h');
  edited.modules.usageChart.chartRange = 'cycle';
  const secondPass = migrate(edited);
  assert.equal(secondPass.modules.quota5h.show, 'hidden', 'v7 之后用户手动隐藏绝不二次恢复覆盖');
  assert.equal(secondPass.modules.usageChart.chartRange, 'cycle', 'v7 之后用户切回本账期不被覆盖');

  const webDefault = metricsMod.defaultWidgetConfig();
  assert.equal(webDefault.version, 4, 'Web 全局默认配置版本不变');
  assert.equal(webDefault.modules.pet.cacheHint, false, 'Web 默认缓存提醒仍关闭');
  assert.notEqual(webDefault.modules.header.stat, 'dsDaily', 'Web 默认标题行口径不变');
});

test('loadWidgetConfig：桌面 v6 存储一次性持久化恢复为 v7，Web 读同一存储不触发恢复', async (t) => {
  storageSeed = makeBossWashedV6Config();
  storageWrites.length = 0;
  mountDesktop(t, null);
  await ws.loadWidgetConfig();
  assert.equal(panel.widgetConfig.version, 9);
  assert.deepEqual(panel.widgetConfig.orderFull, EXPECTED_ORDER_FULL);
  const saved = storageWrites.filter((w) => w['kimi-statusbar.config']).pop()?.['kimi-statusbar.config'];
  assert.ok(saved && saved.version === 9, '桌面迁移结果写回存储 version=9');

  // Web 端不触发桌面恢复
  panel.standaloneMode = false;
  storageSeed = makeBossWashedV6Config();
  storageWrites.length = 0;
  await ws.loadWidgetConfig();
  assert.deepEqual(panel.widgetConfig.orderFull, ['pet'], 'Web 端保持原存储的 orderFull，不被桌面迁移改写');
  assert.equal(storageWrites.length, 0, 'Web 端不因桌面迁移写存储');
});

test('原生平级模块 + 单一 Pet 四槽模板：无任何自定义小字行/单卡节点，宠物大字位按原设置显示速度', (t) => {
  mountDesktop(t);
  panel.metrics.outputTokens = 0;
  const widget = document.getElementById('ksb-widget');
  assert.equal(widget.classList.contains('ksb-today-mode'), false);
  assert.equal(document.getElementById('ksb-pet-today'), null, '彻底删除 pet-today 小字行');
  assert.equal(document.getElementById('ksb-today-tokens'), null, '彻底删除单卡今日 Token 节点');
  assert.equal(document.getElementById('ksb-today-ds-cost'), null);
  assert.equal(document.getElementById('ksb-today-more'), null);

  for (const id of EXPECTED_ORDER_FULL) {
    const modEl = widget.querySelector(`.ksb-region-full > .ksb-module[data-module="${id}"]`);
    assert.ok(modEl, `${id} 直接平级挂在展开区`);
    assert.equal(modEl.querySelector('.ksb-module[data-module]'), null, `${id} 内部不嵌套其它模块`);
    assert.ok(modEl.querySelector('.ksb-module-badge'), `${id} 保留 ≡ 菜单`);
  }

  assert.ok(document.getElementById('ksb-pet-label'), 'pet 原生标签槽存在');
  assert.ok(document.getElementById('ksb-pet-total'), 'pet 原生大字槽存在');
  assert.ok(document.getElementById('ksb-pet-total-text'));
  assert.ok(document.getElementById('ksb-pet-status-text'), 'pet 原生状态槽存在');
  assert.ok(document.getElementById('ksb-pet-clock'), 'pet 原生日历/计时时钟槽存在');
  assert.ok(document.getElementById('ksb-pet-clock-num'));

  assert.equal(panel.els.petLabel.textContent, '速度', 'pet.stat=speed 保留，大字标签显示速度');
});

test('左栏缓存提醒已撤：即使配置 cacheHint=true 也不接管四槽，≡ 菜单不含缓存提醒开关', (t) => {
  mountDesktop(t);
  assert.equal(panel.widgetConfig.modules.pet.cacheHint, true);
  const origLabel = document.getElementById('ksb-pet-label').textContent;
  cacheHintMod.initCacheHint();
  globalThis.__kcmCacheHint.seed(Date.now() - 29.5 * 60_000);

  assert.equal(panel.cacheHint.painted, false, '左栏缓存提醒已停用，不得接管四槽');
  assert.equal(document.getElementById('ksb-pet-label').textContent, origLabel, '宠物标签保持常规内容');
  assert.equal(document.getElementById('ksb-pet-total-text').textContent === '即将过期', false);
  assert.ok(!document.getElementById('ksb-pet-canvas').classList.contains('ksb-cache-hot'));

  cacheHintMod.disposeCacheHint();

  const menu = openModuleMenuDom('pet');
  assert.equal(menu.querySelectorAll('.ksb-menu-opt[data-kind="cacheHint"]').length, 0, '桌面 Pet ≡ 菜单移除缓存提醒项');
  assert.ok(menu.querySelector('.ksb-menu-opt[data-kind="stat"][data-value="speed"]'), 'Pet 菜单数据位保留速度选项');

  const webMenu = (() => {
    panel.standaloneMode = false;
    try {
      const m = openModuleMenuDom('pet');
      return m.querySelectorAll('.ksb-menu-opt[data-kind="cacheHint"]').length;
    } finally {
      panel.standaloneMode = true;
    }
  })();
  assert.equal(webMenu, 0);
});

test('多账号额度圆环弧按百分比绘制并带色阶 class，不再渲染线性填充条', (t) => {
  mountDesktop(t);
  const now = Date.now();
  t.after(() => {
    renderMod.renderQuotaAccounts('5h', []);
    renderMod.renderQuotaAccounts('month', []);
  });
  renderMod.renderQuotaAccounts('5h', [
    { id: 'kimi-current', label: '主', pct: 41, resetMs: now + 3 * 3_600_000 },
    { id: 'provider:KFC', label: 'Kimi For Coding', pct: 68, resetMs: now + 3.5 * 3_600_000 }
  ]);
  const arcs = [...document.querySelectorAll('.ksb-module[data-module="quota5h"] .ksb-quota-row .ksb-quota-ring-arc')];
  assert.equal(arcs.length, 2, '多账号行改用圆环弧承载百分比');
  assert.equal(arcs[0].getAttribute('stroke-dasharray'), '41 100');
  assert.equal(arcs[1].getAttribute('stroke-dasharray'), '68 100');
  assert.ok(arcs[0].classList.contains('ksb-low'), '41% 弧为低占用色阶 ksb-low（绿色）');
  assert.ok(arcs[1].classList.contains('ksb-mid'), '68% 弧为中占用色阶 ksb-mid（橙色）');
  assert.equal(document.querySelector('.ksb-module[data-module="quota5h"] .ksb-quota-row .ksb-progress'), null, '桌面圆环行不再残留横条');
});

test('消耗量原生「今日」档：今日 Token 大字 + 缓存命中率 + 今日分时柱，桌面菜单可选且 Web 菜单不变', (t) => {
  mountDesktop(t);
  const now = new Date();
  const todayKey = metricsMod.usageDayKey(now);
  const yesterday = new Date(now.getTime() - 86_400_000);
  const yKey = metricsMod.usageDayKey(yesterday);
  panel.cliUsageConnected = true;
  panel.usageHourlyCache = {
    [`${todayKey}T00`]: { input: 1_000_000, output: 100_000, cacheRead: 800_000 },
    [`${todayKey}T01`]: { input: 2_000_000, output: 200_000, cacheRead: 1_500_000 },
    [`${yKey}T23`]: { input: 99_000_000, output: 9_000_000, cacheRead: 90_000_000 }
  };
  panel.todayOverview = {
    dayKey: todayKey, loading: false,
    totalTokens: 343_300_000, newTokens: 9_700_000,
    uncachedInput: 8_000_000, cacheRead: 333_000_000, cacheWrite: 600_000, output: 1_100_000,
    dsCostNano: 6_720_000_000, dsCalls: 12
  };
  renderMod.renderChart();

  assert.equal(document.getElementById('ksb-chart-label').textContent, '今日消耗');
  assert.equal(document.getElementById('ksb-chart-total').textContent, metricsMod.formatTokenCount(343_300_000), '大字显示今日 Token 而非小字');
  const expectedHit = (333_000_000 / (8_000_000 + 333_000_000 + 600_000)) * 100;
  assert.equal(document.getElementById('ksb-chart-hit-full').textContent, `缓存命中 ${metricsMod.formatPercentage(expectedHit)}%`, '显示今日缓存命中率');
  const cols = document.querySelectorAll('#ksb-chart-bars .ksb-chart-col');
  assert.equal(cols.length, now.getHours() + 1, '柱状图为今日 0 点到当前小时逐时分布（不混入昨天）');

  const deskMenu = openModuleMenuDom('usageChart');
  const deskRanges = [...deskMenu.querySelectorAll('.ksb-menu-opt[data-kind="chartRange"]')].map((el) => el.dataset.value);
  assert.ok(deskRanges.includes('today'), '桌面消耗量 ≡ 菜单含「今日」档');

  panel.standaloneMode = false;
  try {
    const webMenu = openModuleMenuDom('usageChart');
    const webRanges = [...webMenu.querySelectorAll('.ksb-menu-opt[data-kind="chartRange"]')].map((el) => el.dataset.value);
    assert.deepEqual(webRanges, ['day', 'week', 'month', 'cycle'], 'Web 消耗量 ≡ 菜单保持原 4 档不变');
  } finally {
    panel.standaloneMode = true;
  }
});

test('DeepSeek 今日口径与标题行药丸：数值正确、随 todayOverview 实时刷新，Web 菜单与 daily 口径零变化', (t) => {
  mountDesktop(t);
  const todayKey = metricsMod.usageDayKey(new Date());
  panel.todayOverview = {
    dayKey: todayKey, loading: false,
    totalTokens: 343_300_000, newTokens: 9_700_000,
    uncachedInput: 8_000_000, cacheRead: 333_000_000, cacheWrite: 600_000, output: 1_100_000,
    dsCostNano: 6_720_000_000, dsCalls: 12
  };
  assert.equal(renderMod.STAT_DEFS.dsDaily.value(), '约¥6.72');

  panel.widgetConfig.modules.header.stat = 'dsDaily';
  renderMod.renderStatSlots();
  assert.equal(document.getElementById('ksb-header-stat-label').textContent, 'DS 今日', '药丸用原生 display 简称避免挤压标题，菜单 label 仍为 DeepSeek 今日');
  const pill = document.getElementById('ksb-header-stat-value');
  assert.ok(pill.textContent.includes('6.72'), `标题行药丸显示今日 DS 花费，实际 ${pill.textContent}`);

  panel.todayOverview = { ...panel.todayOverview, dsCostNano: 12_500_000_000 };
  renderMod.renderTodayOverview();
  assert.ok(pill.textContent.includes('12.50'), 'todayOverview 更新回调自动刷新药丸花费，无需额外手动调用');

  const headerPill = document.getElementById('ksb-header-stat');
  assert.equal(headerPill.dataset.link, '1', 'DS 今日默认跳转可点');
  assert.ok(headerPill.title.includes('打开 DeepSeek 余额页'), `DS 今日提示指向 DeepSeek 余额页，实际 ${headerPill.title}`);
  const origDataLink = panel.widgetConfig.modules.header.dataLink;
  try {
    panel.widgetConfig.modules.header.dataLink = 'none';
    renderMod.renderHeaderStat();
    assert.equal(headerPill.dataset.link, '', '无跳转时 data-link 非 "1"，不匹配 CSS 指针/hover 规则');
    assert.ok(!headerPill.title.includes('打开 DeepSeek 余额页'), '无跳转时不提示跳转目标');
  } finally {
    panel.widgetConfig.modules.header.dataLink = origDataLink;
    renderMod.renderHeaderStat();
  }

  const deskHeaderMenu = openModuleMenuDom('header');
  const deskStats = [...deskHeaderMenu.querySelectorAll('.ksb-menu-opt[data-kind="stat"]')].map((el) => el.dataset.value);
  assert.ok(deskStats.includes('dsDaily'), '桌面标题行 ≡ 菜单含 DeepSeek 今日口径');
  const deskLinkOpts = [...deskHeaderMenu.querySelectorAll('.ksb-menu-opt[data-kind="dataLink"]')].map((el) => el.dataset.value);
  assert.ok(deskLinkOpts.includes('deepseek'), '标题行 ≡ 菜单含 DeepSeek 余额页跳转选项');

  panel.standaloneMode = false;
  try {
    const webHeaderMenu = openModuleMenuDom('header');
    const webStats = [...webHeaderMenu.querySelectorAll('.ksb-menu-opt[data-kind="stat"]')].map((el) => el.dataset.value);
    assert.deepEqual(webStats, ['daily', 'input', 'output', 'cache', 'speed', 'balance'], 'Web 标题行数据位菜单保持原 6 项');
  } finally {
    panel.standaloneMode = true;
  }

  panel.usageDailyCache = { [todayKey]: { input: 1_000, output: 200, cacheRead: 500 } };
  panel.todayOverview = { ...panel.todayOverview, totalTokens: 999_000_000 };
  assert.equal(renderMod.STAT_DEFS.daily.value(), metricsMod.formatTokenCount(1_200), 'STAT_DEFS.daily 恢复原生 usageDailyCache 口径，不被 todayOverview 覆盖');
});

test('CSS 清理：旧单卡与 pet-today 小字死样式移除，原生额度进度条颜色变量规则完好', () => {
  const css = readFileSync(new URL('../content.css', import.meta.url), 'utf8');
  assert.equal(css.includes('ksb-today-mode'), false, 'content.css 不再残留 ksb-today-mode 死样式');
  assert.equal(css.includes('ksb-pet-today'), false, 'content.css 不再残留 .ksb-pet-today 小字样式');
  assert.match(css, /\.ksb-progress-fill\.ksb-low\s*\{\s*background:\s*var\(--ksb-green\)/, '原生绿色进度条规则保留');
  assert.match(css, /\.ksb-progress-fill\.ksb-mid\s*\{\s*background:\s*var\(--ksb-orange\)/, '原生橙色进度条规则保留');
  assert.match(css, /\.ksb-progress-fill\.ksb-high\s*\{\s*background:\s*var\(--ksb-danger\)/, '原生红色进度条规则保留');
});

test('v8 中间态半宽精准恢复：仅修相邻半宽配额模块，用户后续自改与其它偏好不动', () => {
  const migrate = metricsMod.migrateDesktopLayoutRestoreConfig;
  assert.equal(metricsMod.LAYOUT_CONFIG_VERSION, 9);
  const base = migrate(makeBossWashedV6Config());
  const midV7 = {
    ...base,
    version: 7,
    modules: {
      ...base.modules,
      quota5h: { ...base.modules.quota5h, span: 1 },
      quotaMonth: { ...base.modules.quotaMonth, span: 1 },
      pet: { ...base.modules.pet, stat: 'speed', cacheHint: true },
      header: { ...base.modules.header, stat: 'dsDaily' }
    }
  };
  const fixed = migrate(midV7);
  assert.equal(fixed.version, 9);
  assert.equal(fixed.modules.quota5h.span, 2, '中间态半宽 quota5h 恢复全宽');
  assert.equal(fixed.modules.quotaMonth.span, 2, '中间态半宽 quotaMonth 恢复全宽');
  assert.deepEqual(fixed.orderFull, midV7.orderFull, '模块顺序不变');
  assert.equal(fixed.modules.pet.stat, 'speed');
  assert.equal(fixed.modules.pet.cacheHint, true);
  assert.equal(fixed.modules.header.stat, 'dsBalance');
  assert.equal(fixed.modules.external.stat, 'dsDaily');

  const userHalf = { ...fixed, modules: { ...fixed.modules, quota5h: { ...fixed.modules.quota5h, span: 1 } } };
  const afterManual = migrate(userHalf);
  assert.equal(afterManual.version, 9);
  assert.equal(afterManual.modules.quota5h.span, 1, 'version>=9 后用户手动改半宽不被覆盖');

  const nonAdj = { ...midV7, orderFull: ['quota5h', 'speed', 'quotaMonth', ...midV7.orderFull.filter((id) => !['quota5h', 'quotaMonth', 'speed'].includes(id))] };
  nonAdj.orderFull = ['header', 'quota5h', 'usageChart', 'quotaMonth', ...midV7.orderFull.filter((id) => !['header', 'quota5h', 'usageChart', 'quotaMonth'].includes(id))];
  const nonAdjRes = migrate(nonAdj);
  assert.equal(nonAdjRes.version, 9);
  assert.equal(nonAdjRes.modules.quota5h.span, 1, '非相邻的自定义 v7 半宽不改动');
  assert.equal(nonAdjRes.modules.quotaMonth.span, 1);

  const oneHalf = { ...midV7, modules: { ...midV7.modules, quotaMonth: { ...midV7.modules.quotaMonth, span: 2 } } };
  assert.equal(migrate(oneHalf).modules.quota5h.span, 1, '只有一个半宽时视为用户自定义，不强改');

  assert.equal(metricsMod.defaultDesktopPanelWidgetConfig().version, 9);
});

test('loadWidgetConfig：v7 半宽中间态持久化升级为 v8 全宽', async (t) => {
  const cleanV7 = metricsMod.migrateDesktopLayoutRestoreConfig(makeBossWashedV6Config());
  const seed = { ...cleanV7, version: 7, modules: { ...cleanV7.modules, quota5h: { ...cleanV7.modules.quota5h, span: 1 }, quotaMonth: { ...cleanV7.modules.quotaMonth, span: 1 } } };
  storageSeed = seed;
  storageWrites.length = 0;
  mountDesktop(t, null);
  await ws.loadWidgetConfig();
  assert.equal(panel.widgetConfig.version, 9);
  assert.equal(panel.widgetConfig.modules.quota5h.span, 2);
  assert.equal(panel.widgetConfig.modules.quotaMonth.span, 2);
  const saved = storageWrites.filter((w) => w['kimi-statusbar.config']).pop()?.['kimi-statusbar.config'];
  assert.ok(saved && saved.version === 9 && saved.modules.quota5h.span === 2, '桌面 v9 结果已写回存储');
});

test('右上 DS 余额药丸与右下 DS 今日半宽块：各自读取正确数据源并随刷新实时更新，今日消耗不动', (t) => {
  mountDesktop(t);
  const orderBefore = [...panel.widgetConfig.orderFull];
  assert.equal(panel.widgetConfig.modules.header.stat, 'dsBalance');
  assert.equal(panel.widgetConfig.modules.external.stat, 'dsDaily');

  panel.todayOverview = {
    dayKey: metricsMod.usageDayKey(new Date()), loading: false,
    totalTokens: 1_000_000, newTokens: 1_000, uncachedInput: 800_000, cacheRead: 0, cacheWrite: 0, output: 200_000,
    dsCostNano: 6_720_000_000, dsCalls: 3
  };
  panel.externalProviders = [
    { id: 'ext-other-1', provider: 'other', name: 'Other API', kind: 'balance', currency: '¥', total: 999, granted: 0, paid: 999, fetchedAt: Date.now(), error: '' },
    { id: 'ext-deepseek-1234', provider: 'deepseek', name: 'DeepSeek', kind: 'balance', currency: '¥', total: 279.96, granted: 0, paid: 279.96, fetchedAt: Date.now(), error: '' }
  ];
  renderMod.renderStatSlots();
  renderMod.renderExternal();

  const headerPill = document.getElementById('ksb-header-stat');
  assert.equal(document.getElementById('ksb-header-stat-label').textContent, 'DS 余额');
  assert.equal(document.getElementById('ksb-header-stat-text').textContent, '¥279.96');
  assert.ok(headerPill.title.includes('打开 DeepSeek 余额页'), `右上 DS 余额药丸悬停指向 DeepSeek 余额页，实际 ${headerPill.title}`);
  assert.equal(headerPill.dataset.link, '1');

  assert.equal(document.getElementById('ksb-external-title').textContent, 'DS 今日');
  assert.equal(document.getElementById('ksb-external-value').textContent, '约¥6.72');
  assert.deepEqual(panel.widgetConfig.orderFull, orderBefore, '模块网格顺序完全不变');
  assert.equal(panel.widgetConfig.modules.usageChart.chartRange, 'today', '今日消耗模块保持 today 口径不动');

  panel.externalProviders = [{ ...panel.externalProviders[1], total: 280.5 }];
  renderMod.renderExternal();
  assert.equal(document.getElementById('ksb-header-stat-text').textContent, '¥280.50', '外部余额推送后右上药丸同步更新');

  panel.todayOverview = { ...panel.todayOverview, dsCostNano: 1_500_000_000 };
  renderMod.renderTodayOverview();
  assert.equal(document.getElementById('ksb-external-value').textContent, '约¥1.50', 'todayOverview 刷新后右下 DS 今日同步更新');
});

test('render hooks：roamPetSetStatus 与 petUpdateStatus 在直接调用与 1.5s 延迟放行收到相同最终状态', (t) => {
  mountDesktop(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  renderMod.resetAgentStatusThrottle();
  const petCalls = [];
  const roamCalls = [];
  renderMod.initRender({
    isDisposed: () => false,
    petUpdateStatus: (s) => petCalls.push(s),
    roamPetSetStatus: (s) => roamCalls.push(s)
  });
  t.after(() => {
    renderMod.resetAgentStatusThrottle();
    renderMod.initRender({
      isDisposed: () => false,
      petUpdateStatus: null,
      roamPetSetStatus: null,
      onQuotaReset: null
    });
  });

  renderMod.paintAgentStatus('thinking');
  assert.deepEqual(petCalls, ['thinking']);
  assert.deepEqual(roamCalls, ['thinking']);

  const baseline = renderMod.getDisplayedAgentStatus() === 'idle' ? 'thinking' : 'idle';
  renderMod.setAgentStatus(baseline);
  const beforePendingPet = [...petCalls];
  const beforePendingRoam = [...roamCalls];
  renderMod.setAgentStatus('executing');
  assert.deepEqual(petCalls, beforePendingPet, '1.5s 最短停留内新状态暂挂起不立即下发');
  assert.deepEqual(roamCalls, beforePendingRoam, '漫游宠物同样不在节流期内提前下发');
  t.mock.timers.tick(1500);
  assert.equal(petCalls.at(-1), 'executing');
  assert.equal(roamCalls.at(-1), 'executing', '延迟放行后漫游宠物收到相同最终状态');
  assert.deepEqual(petCalls, roamCalls, '两个 hook 全程收到完全相同的状态序列');
});

test('v9 布局迁移边界：washed 指纹收紧、ver=8 不重建默认、pet.stat 缺省补 speed 且保留已有 speed', () => {
  const migrate = metricsMod.migrateDesktopLayoutRestoreConfig;

  const washedV8 = { ...makeBossWashedV6Config(), version: 8 };
  const migratedV8 = migrate(washedV8);
  assert.equal(migratedV8.version, 9);
  assert.deepEqual(migratedV8.orderFull, ['pet'], 'ver=8 即使命中 washed 指纹也保持仅 pet，不重建默认 9 模块');
  assert.equal(migratedV8.modules.pet.stat, 'speed');

  const emptyOrderV6 = { ...makeBossWashedV6Config(), orderFull: [] };
  assert.notDeepEqual(migrate(emptyOrderV6).orderFull, EXPECTED_ORDER_FULL, '空 orderFull 不触发默认布局恢复');

  const nonFullPet = makeBossWashedV6Config();
  nonFullPet.modules.pet = { ...nonFullPet.modules.pet, show: 'mini' };
  nonFullPet.orderMini = ['pet'];
  assert.notDeepEqual(migrate(nonFullPet).orderFull, EXPECTED_ORDER_FULL, 'pet 非 full 不触发默认布局恢复');

  const washedMissingStat = makeBossWashedV6Config();
  delete washedMissingStat.modules.pet.stat;
  const restoredDefaultStat = migrate(washedMissingStat);
  assert.equal(restoredDefaultStat.modules.pet.stat, 'speed', 'washed 恢复布局时 pet.stat 缺省补 speed');

  const washedWithSpeed = makeBossWashedV6Config();
  washedWithSpeed.modules.pet.stat = 'speed';
  assert.equal(migrate(washedWithSpeed).modules.pet.stat, 'speed', '已有 speed 偏好保留');

  assert.equal(metricsMod.defaultDesktopPanelWidgetConfig().modules.pet.stat, 'daily', '全新桌面默认配置仍沿用 daily，不被恢复迁移 speed 覆盖');
});

test('menuOpts：kind/value/label 转义 HTML 特殊字符，dataset.value 还原原串且选中 class 正确', () => {
  assert.equal(typeof ws.menuOpts, 'function', 'widget-structure 导出 menuOpts');
  const kind = `stat&<>"'`;
  const value = `v&<>"' onmouseover="alert(1)"`;
  const label = `标签&<>"'<img src=x onerror=alert(1)>`;
  const container = document.createElement('div');
  container.innerHTML = ws.menuOpts(kind, [[value, label], ['plain', '普通']], value);
  const opts = container.querySelectorAll('.ksb-menu-opts > span.ksb-menu-opt');
  assert.equal(opts.length, 2, '只生成预期的 2 个选项节点，不注入额外节点');
  assert.equal(opts[0].children.length, 0, 'label 内的尖括号作为纯文本不生成子元素');
  assert.equal(opts[0].dataset.kind, kind, 'dataset.kind 还原原字符串');
  assert.equal(opts[0].dataset.value, value, 'dataset.value 还原原字符串');
  assert.equal(opts[0].textContent, label, 'textContent 还原 label 原文');
  assert.equal(opts[0].classList.contains('ksb-on'), true, 'current 与原始 value 相等时带 ksb-on');
  assert.equal(opts[1].classList.contains('ksb-on'), false, '未选中项不带 ksb-on');

  container.innerHTML = ws.menuOpts(kind, [[value, label]], 'other');
  assert.equal(container.querySelector('.ksb-menu-opt').classList.contains('ksb-on'), false, '比较用原始值，不因转义误判');
});
