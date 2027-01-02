import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

function installDomGlobals() {
  const html = '<!doctype html><html><head></head><body><aside class="side"><div class="col"><div class="sidebar-actions"><button class="btn-new-chat">新建会话</button><button class="search">搜索</button></div><div class="session-list"></div><div id="ksb-host"></div><div class="side-footer"></div></div></aside></body></html>';
  const dom = new JSDOM(html, { url: 'http://localhost/sessions/session_a', pretendToBeVisual: true });
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: dom.window.localStorage, configurable: true, writable: true });
  return dom;
}

const dom = installDomGlobals();
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.chrome = {
  storage: {
    local: { get: async () => ({}), set: async () => {} }
  },
  runtime: { sendMessage: async () => ({}), getURL: (p) => `http://localhost/${p}` }
};

const metricsMod = await import('../src/metrics.js');
const ws = await import('../src/content/widget-structure.js');
const renderMod = await import('../src/content/render.js');
const petMod = await import('../src/content/pet-panel.js');
const panelMod = await import('../src/content/panel-state.js');
const { createChannelQuota } = await import('../src/panel-app/quota-channels.js');

const panel = panelMod.panel;

function makeFreeModuleV6Config() {
  return metricsMod.migrateDesktopQuotaModulesConfig({
    version: 5,
    modules: {
      pet: { show: 'full', span: 2, stat: 'daily' },
      quota5h: { show: 'hidden', span: 1 },
      quotaMonth: { show: 'hidden', span: 2 }
    },
    orderFull: ['pet'], orderMini: [], orderHidden: ['quota5h', 'quotaMonth']
  });
}

function mountFreeModules(t, openUsageCenter = null) {
  panel.standaloneMode = true;
  ws.initWidgetStructure({
    isDisposed: () => false,
    manualRefresh() {}, beginOAuth() {}, fetchQuota() {}, fetchExternalProviders() {},
    openUsageCenter
  });
  ws.mountWidget(document.getElementById('ksb-host'));
  ws.applyWidgetConfig(makeFreeModuleV6Config(), { persist: false });
  t.after(() => {
    panel.standaloneMode = false;
    panel.activeQuotaChannelId = null;
    petMod.disposePet();
    document.getElementById('ksb-widget')?.remove();
  });
}

test('左栏回归原生模块自由组合：5h、月、Pet 是三个平级独立 .ksb-module（各带 ≡ 菜单与拖拽绑定，不嵌套在同一模块内）', (t) => {
  mountFreeModules(t);
  const petModEl = document.querySelector('.ksb-module[data-module="pet"]');
  const q5ModEl = document.querySelector('.ksb-module[data-module="quota5h"]');
  const qmModEl = document.querySelector('.ksb-module[data-module="quotaMonth"]');
  assert.ok(petModEl && q5ModEl && qmModEl, '三个模块各自独立成卡');
  assert.equal(petModEl.closest('.ksb-module'), petModEl, 'pet 模块自身的最近模块祖先就是自身（不被其它模块包裹）');
  assert.equal(q5ModEl.closest('.ksb-module'), q5ModEl, '5h 模块不被其它模块包裹');
  assert.equal(qmModEl.closest('.ksb-module'), qmModEl, '月模块不被其它模块包裹');
  assert.equal(petModEl.contains(q5ModEl), false, '5h 不嵌在 Pet 模块里');
  assert.equal(q5ModEl.querySelector('.ksb-module[data-module]'), null, '模块内不再嵌套其它 .ksb-module');
  assert.ok(q5ModEl.querySelector('.ksb-module-badge'), '独立模块保留原 ≡ 设置菜单');
  assert.ok(q5ModEl.querySelector('.ksb-quota-group'), '独立模块内部为原生 quotaModuleHTML 结构');
  assert.equal(petModEl.querySelector('#ksb-quota-box'), null, 'Pet 模块无内嵌额度容器');
});

test('自由度实测：单独隐藏 5h 不影响月模块，单独改月模块半宽不影响 Pet/其它模块', (t) => {
  mountFreeModules(t);
  const cfg = panel.widgetConfig;
  const next = metricsMod.normalizeWidgetConfig({
    ...cfg,
    modules: {
      ...cfg.modules,
      quota5h: { ...cfg.modules.quota5h, show: 'hidden' },
      quotaMonth: { ...cfg.modules.quotaMonth, span: 1 }
    }
  });
  ws.applyWidgetConfig(next, { persist: false });
  assert.equal(document.querySelector('.ksb-module[data-module="quota5h"]'), null, '单独隐藏 5h 后其模块卡片移除');
  assert.ok(document.querySelector('.ksb-module[data-module="quotaMonth"]'), '月模块独立保留不受影响');
  assert.ok(document.querySelector('.ksb-module[data-module="pet"]'), 'Pet 模块独立保留');
  assert.equal(document.querySelector('.ksb-module[data-module="quotaMonth"]').classList.contains('ksb-span-2'), false, '月模块半宽生效且仅限自身');
});

test('原生多账号行美化增强：进度条色阶 + 原生 .ksb-pace 时间刻度 + 百分比 + 倒计时 + 过期 ~ + 当前渠道高亮', (t) => {
  mountFreeModules(t);
  const now = Date.now();
  panel.activeQuotaChannelId = 'provider:KFC';
  renderMod.renderQuotaAccounts('5h', [
    { id: 'kimi-current', label: '主', pct: 42, resetMs: now + 2 * 3_600_000 },
    { id: 'provider:KFC', label: 'Kimi For Coding', pct: 88, resetMs: now + 4 * 3_600_000, stale: true }
  ]);
  const rowsEl = panel.els.quota['5h'].rows;
  assert.equal(rowsEl.hidden, false);
  const rows = [...rowsEl.querySelectorAll(':scope > .ksb-quota-row')];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].querySelector('.ksb-quota-row-label').textContent, '主');
  assert.equal(rows[1].querySelector('.ksb-quota-row-label').textContent, '~Kimi For Coding', 'stale=true 行由生产字段驱动显示 ~');
  assert.equal(rows[1].querySelector('img'), null, 'label 纯 textContent 无 HTML 注入');
  assert.equal(rows[0].querySelector('.ksb-quota-ring-arc').getAttribute('stroke-dasharray'), '42 100');
  assert.equal(rows[1].querySelector('.ksb-quota-pct').textContent, '88%');
  assert.ok(rows[0].querySelector('.ksb-reset').textContent.length > 0);
  for (const r of rows) {
    const pace = r.querySelector('.ksb-quota-ring .ksb-quota-pace-dot');
    assert.ok(pace, '圆环行内含匀速时间刻度点节点');
    const m = pace.getAttribute('transform')?.match(/^rotate\(([\d.]+) 16 16\)$/);
    assert.ok(m, '刻度点用绕圆心的 rotate 变换定位');
    const deg = Number(m[1]);
    assert.ok(Number.isFinite(deg) && deg >= 0 && deg <= 360, '刻度角在 0–360 度内');
  }
  assert.equal(rows[0].classList.contains('ksb-quota-row-active'), false);
  assert.equal(rows[1].classList.contains('ksb-quota-row-active'), true, '当前模型渠道行带高亮类');
  assert.ok(document.querySelector('.ksb-module[data-module="quota5h"] #ksb-5h-rows'), '行直接渲染在原生 quota5h 模块容器内');
});

test('createChannelQuota 生产链 → 原生 renderQuotaAccounts → 独立 quota5h 模块 DOM 行带过期 ~ 与可见 .ksb-pace', (t) => {
  mountFreeModules(t);
  const now = Date.now();
  panel.lastQuotaPct = { ...panel.lastQuotaPct, '5h': 42, month: 18 };
  panel.quotaResetAt = { ...panel.quotaResetAt, '5h': now + 2 * 3_600_000, month: now + 10 * 86_400_000 };
  panel.quotaFetchedAt = now;

  const domain = createChannelQuota({
    panel,
    t: (s) => s,
    renderQuotaAccounts: renderMod.renderQuotaAccounts,
    updateBalanceAccounts: () => {},
    updateBalance: () => {}
  });
  t.after(() => {
    panel.quotaFetchedAt = null;
    renderMod.renderQuotaAccounts('5h', []);
    renderMod.renderQuotaAccounts('month', []);
  });
  domain.push({
    accounts: [{
      id: 'provider:KFC', label: 'Kimi For Coding',
      pct5h: 88, reset5hMs: now + 4 * 3_600_000,
      pctMonth: 65, resetMonthMs: now + 12 * 86_400_000,
      needsReauth: false, fetchedAt: now - 10 * 60_000
    }]
  });
  const rows5 = [...document.querySelectorAll('.ksb-module[data-module="quota5h"] .ksb-quota-rows > .ksb-quota-row')];
  assert.equal(rows5.length, 2);
  assert.equal(rows5[0].querySelector('.ksb-quota-row-label').textContent, '主');
  assert.equal(rows5[1].querySelector('.ksb-quota-row-label').textContent, '~Kimi For Coding');
  for (const r of rows5) {
    const pace = r.querySelector('.ksb-quota-ring .ksb-quota-pace-dot');
    assert.ok(pace, '圆环行保留匀速参考刻度点');
  }
});

test('原生额度模块多账号显示 5h / 本月 分组小标签且单账号自动隐藏', (t) => {
  mountFreeModules(t);
  const now = Date.now();
  t.after(() => {
    renderMod.renderQuotaAccounts('5h', []);
    renderMod.renderQuotaAccounts('month', []);
  });
  const two = [
    { id: 'kimi-current', label: '主', pct: 20, resetMs: now + 3 * 3_600_000 },
    { id: 'provider:KFC', label: 'Kimi For Coding', pct: 40, resetMs: now + 3.8 * 3_600_000 }
  ];
  renderMod.renderQuotaAccounts('5h', two);
  renderMod.renderQuotaAccounts('month', two.map((r) => ({ ...r, pct: r.pct + 20, resetMs: now + 14 * 86_400_000 })));

  assert.equal(document.getElementById('ksb-widget').classList.contains('ksb-standalone'), true, '桌面 standalone 模式带 ksb-standalone 作用域 class');
  const h5 = panel.els.quota['5h'].rows.parentElement.querySelector('.ksb-quota-multihead');
  const hm = panel.els.quota.month.rows.parentElement.querySelector('.ksb-quota-multihead');
  assert.ok(h5 && hm, '5h 与月模块多账号模式都有分组标题节点');
  assert.equal(h5.hidden, false);
  assert.equal(hm.hidden, false);
  assert.ok(h5.textContent.includes('5h'));
  assert.ok(hm.textContent.includes('本月'));

  renderMod.renderQuotaAccounts('5h', [two[0]]);
  assert.equal(h5.hidden, true, '回到单账号视图后多账号分组标题隐藏');
});

test('半宽多账号行让进度条可收缩且窄容器提前切短倒计时（仅桌面 standalone 覆盖，Web 基线规则原样保留）', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../content.css', import.meta.url), 'utf8');
  const webProgress = css.match(/^\.ksb-quota-row \.ksb-progress\s*\{[^}]*\}/m)?.[0] || '';
  assert.ok(webProgress, 'Web 基线 .ksb-quota-row .ksb-progress 规则存在');
  assert.match(webProgress, /flex-shrink:\s*0/, 'Web 基线进度条规则不得被改动');
  assert.match(webProgress, /min-width:\s*20px/, 'Web 基线进度条 min-width 不变');
  const webLabel = css.match(/^\.ksb-quota-row-label\s*\{[^}]*\}/m)?.[0] || '';
  assert.match(webLabel, /flex-shrink:\s*1/, 'Web 基线 label flex-shrink 规则不变');
  assert.doesNotMatch(webLabel, /flex:\s*0 1 auto/, 'Web 基线 label 不改成桌面 flex 简写');

  const deskRingRow = css.match(/^\.ksb-standalone \.ksb-quota-ring-row\s*\{[^}]*\}/m)?.[0] || '';
  assert.ok(deskRingRow, '存在 .ksb-standalone 圆环行布局规则');
  const deskLabel = css.match(/^\.ksb-standalone \.ksb-quota-ring-row \.ksb-quota-row-label\s*\{[^}]*\}/m)?.[0] || '';
  assert.match(deskLabel, /overflow:\s*hidden/, '桌面圆环行 label 干净截断规则存在');

  assert.match(css, /@container ksb-quota \(max-width:\s*150px\)/, '有 150px 多账号行短倒计时断点');
  const idx = css.indexOf('@container ksb-quota (max-width: 150px)');
  const slice = css.slice(idx, idx + 320);
  assert.ok(slice.includes('.ksb-standalone .ksb-quota-row .ksb-reset-full') && slice.includes('.ksb-standalone .ksb-quota-row .ksb-reset-short'), '倒计时降级也限定在 .ksb-standalone 内');
});

test('Web 隔离（standaloneMode=false）：无新增 Pet 今日副行/分组头节点/standalone class，Web 布局与数值口径保持基线', (t) => {
  panel.standaloneMode = false;
  ws.initWidgetStructure({
    isDisposed: () => false,
    manualRefresh() {}, beginOAuth() {}, fetchQuota() {}, fetchExternalProviders() {},
    openUsageCenter: null
  });
  ws.mountWidget(document.getElementById('ksb-host'));
  const cfg = metricsMod.normalizeWidgetConfig({
    version: 6,
    modules: {
      pet: { show: 'full', span: 2, stat: 'daily' },
      quota5h: { show: 'full', span: 2 },
      quotaMonth: { show: 'full', span: 2 }
    },
    orderFull: ['pet', 'quota5h', 'quotaMonth'],
    orderMini: []
  });
  ws.applyWidgetConfig(cfg, { persist: false });
  const prevOverview = panel.todayOverview;
  const prevCliConnected = panel.cliUsageConnected;
  t.after(() => {
    panel.todayOverview = prevOverview;
    panel.cliUsageConnected = prevCliConnected;
    panel.standaloneMode = false;
    renderMod.renderQuotaAccounts('5h', []);
    renderMod.renderQuotaAccounts('month', []);
    petMod.disposePet();
    document.getElementById('ksb-widget')?.remove();
  });

  assert.equal(document.getElementById('ksb-pet-today'), null, 'Web 不渲染 .ksb-pet-today 节点');
  assert.equal(document.getElementById('ksb-pet-today-tokens'), null);
  assert.equal(document.querySelector('.ksb-quota-multihead'), null, 'Web quotaModuleHTML 不输出 .ksb-quota-multihead 节点');
  assert.equal(document.getElementById('ksb-widget').classList.contains('ksb-standalone'), false, 'Web widget 无 ksb-standalone class');

  const now = Date.now();
  renderMod.renderQuotaAccounts('5h', [
    { id: 'a', label: '主号', pct: 40, resetMs: now + 3_600_000 },
    { id: 'b', label: '小号', pct: 80, resetMs: now + 7_200_000 }
  ]);
  assert.equal(document.getElementById('ksb-5h-rows').hidden, false, 'Web 多账号行仍按基线正常渲染');
  assert.equal(document.querySelector('.ksb-quota-multihead'), null);

  const petTotal = document.getElementById('ksb-pet-total');
  petTotal.title = 'web-original-title';
  panel.todayOverview = { dayKey: metricsMod.usageDayKey(new Date()), loading: false, totalTokens: 999_000_000, newTokens: 1, dsCostNano: 0 };
  panel.cliUsageConnected = false;
  renderMod.renderTodayOverview();
  renderMod.renderPetStats();
  assert.equal(petTotal.title, 'web-original-title', 'Web renderPetStats 不得改写 petTotal.title');
  assert.notEqual(renderMod.STAT_DEFS.daily.value(), metricsMod.formatTokenCount(999_000_000), 'Web STAT_DEFS.daily 不读 todayOverview');
});

test('桌面原生模块模板无 pet-today 重复小字行，DS 今日走 dsDaily 口径，进度条填充为块级元素', (t) => {
  mountFreeModules(t);
  const prevOverview = panel.todayOverview;
  t.after(() => { panel.todayOverview = prevOverview; });
  panel.todayOverview = {
    dayKey: metricsMod.usageDayKey(new Date()),
    loading: false,
    totalTokens: 343_300_000,
    newTokens: 9_700_000,
    uncachedInput: 8_000_000,
    cacheRead: 333_000_000,
    cacheWrite: 600_000,
    output: 1_100_000,
    dsCostNano: 6_720_000_000,
    dsCalls: 12
  };
  assert.equal(document.getElementById('ksb-pet-today'), null, '不再额外塞 10px 今日小字行');
  renderMod.renderTodayOverview();
  assert.equal(renderMod.STAT_DEFS.dsDaily.value(), '约¥6.72', 'dsDaily 原生口径读 DeepSeek 今日估算花费');

  renderMod.renderQuotaAccounts('5h', [
    { id: 'a', label: '主', pct: 42, resetMs: Date.now() + 3_600_000 },
    { id: 'b', label: '副', pct: 88, resetMs: Date.now() + 7_200_000 }
  ]);
  const arc = document.querySelector('.ksb-module[data-module="quota5h"] .ksb-quota-row .ksb-quota-ring-arc');
  assert.equal(arc.localName, 'circle', '圆环填充弧线为 SVG circle');
  assert.ok(arc.getAttribute('stroke-dasharray').endsWith(' 100'), 'pathLength=100 下 stroke-dasharray 直接表达百分比');
});
