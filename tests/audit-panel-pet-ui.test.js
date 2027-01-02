import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { formatPercentage, normalizeWidgetConfig, usageDayKey, usageHourKey } from '../src/metrics.js';

/* ---------- 全局测试环境（不触碰真实 ~/.kimi-code、真实端口或构建脚本） ---------- */

const petRecords = new Map();
const petPutCalls = [];
let legacyDbPresent = false;
let legacyDbHasStore = false;

function fakeRequest(executor, resultFn) {
  const req = { onsuccess: null, onerror: null, result: undefined, error: null };
  queueMicrotask(() => {
    try {
      req.result = executor ? executor() : resultFn?.();
      req.onsuccess?.({ target: req });
    } catch (error) {
      req.error = error;
      req.onerror?.({ target: req });
    }
  });
  return req;
}

function makeFakeObjectStore() {
  return {
    put(record) {
      petPutCalls.push(record);
      return fakeRequest(() => {
        petRecords.set(record.id, record);
        return record.id;
      });
    },
    get(key) {
      return fakeRequest(() => petRecords.get(key));
    },
    getAll() {
      return fakeRequest(() => [...petRecords.values()]);
    },
    delete(key) {
      return fakeRequest(() => { petRecords.delete(key); return undefined; });
    },
    openCursor() {
      const entries = [...petRecords.values()];
      let index = 0;
      const req = { result: null, onsuccess: null, onerror: null };
      const step = () => {
        if (index < entries.length) {
          const value = entries[index++];
          req.result = { value, continue: step };
        } else {
          req.result = null;
        }
        queueMicrotask(() => req.onsuccess?.({ target: req }));
      };
      queueMicrotask(step);
      return req;
    }
  };
}

const fakeMainDb = {
  version: 1,
  objectStoreNames: { contains: (name) => name === 'pets' },
  transaction: () => ({ objectStore: makeFakeObjectStore }),
  close() {}
};

const fakeLegacyDb = {
  version: 1,
  closeCalls: 0,
  objectStoreNames: { contains: (name) => legacyDbHasStore && name === 'pets' },
  transaction: () => ({ objectStore: makeFakeObjectStore }),
  close() { this.closeCalls += 1; }
};

globalThis.indexedDB = {
  open(name) {
    const req = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null, error: null };
    queueMicrotask(() => {
      if (name === 'kimi-code-monitor') {
        req.result = fakeLegacyDb;
        req.onsuccess?.({ target: req });
        return;
      }
      req.result = fakeMainDb;
      req.onsuccess?.({ target: req });
    });
    return req;
  },
  databases: async () => (legacyDbPresent ? [{ name: 'kimi-code-monitor', version: 1 }] : [])
};

const chromeStore = new Map();
let chromeSetCalls = [];

globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.chrome = {
  runtime: {
    getURL: (p) => `http://127.0.0.1:58627/${p}`,
    sendMessage: async () => ({ ok: false })
  },
  storage: {
    local: {
      async get(keys) {
        if (keys == null) return Object.fromEntries(chromeStore);
        const list = typeof keys === 'string' ? [keys] : keys;
        const out = {};
        for (const k of list) if (chromeStore.has(k)) out[k] = chromeStore.get(k);
        return out;
      },
      async set(obj) {
        chromeSetCalls.push(obj);
        for (const [k, v] of Object.entries(obj || {})) chromeStore.set(k, v);
      },
      async remove(keys) {
        for (const k of (typeof keys === 'string' ? [keys] : keys)) chromeStore.delete(k);
      }
    }
  }
};

let imageSrcLog = [];
globalThis.Image = class {
  constructor() {
    this.width = 1536;
    this.height = 1872;
    this.onload = null;
    this.onerror = null;
    this._src = '';
  }
  set src(value) {
    this._src = value;
    imageSrcLog.push(value);
    queueMicrotask(() => this.onload?.());
  }
  get src() { return this._src; }
};

const baseDom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://127.0.0.1:58627/',
  pretendToBeVisual: true
});
for (const key of ['window', 'document', 'localStorage']) {
  Object.defineProperty(globalThis, key, { value: key === 'localStorage' ? baseDom.window.localStorage : baseDom.window[key], configurable: true, writable: true });
}
baseDom.window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });

const { panel } = await import('../src/content/panel-state.js');
const renderMod = await import('../src/content/render.js');
const wsMod = await import('../src/content/widget-structure.js');
const petMod = await import('../src/content/pet-panel.js');
const cacheHintMod = await import('../src/content/cache-hint.js');
const { openDataLink } = await import('../src/content/utils.js');
const i18nMod = await import('../src/i18n.js');
const petsDomain = await import('../src/panel-app/pets.js');
const storeMod = await import('../src/pet/store.js');
const { createPanelPet } = await import('../src/pet/panel-avatar-sprite.js');

function installFreshDom(t) {
  const dom = new JSDOM('<!doctype html><html><body><aside class="side"><div class="col"><div class="side-footer"></div></div></aside><div id="host"></div></body></html>', {
    url: 'http://127.0.0.1:58627/',
    pretendToBeVisual: true
  });
  for (const key of ['window', 'document', 'localStorage']) {
    Object.defineProperty(globalThis, key, { value: key === 'localStorage' ? dom.window.localStorage : dom.window[key], configurable: true, writable: true });
  }
  dom.window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  imageSrcLog = [];
  t.after(() => {
    try { petMod.disposePet(); } catch { /* ignore */ }
    try { renderMod.disposeRender(); } catch { /* ignore */ }
    try { cacheHintMod.disposeCacheHint(); } catch { /* ignore */ }
    dom.window.close();
  });
  return dom;
}

function resetPanelDefaults() {
  panel.standaloneMode = true;
  panel.widgetConfig = normalizeWidgetConfig({
    version: 9,
    modules: {
      usageChart: { show: 'full', span: 2, chartRange: 'today' },
      pet: { show: 'full', span: 2, stat: 'daily' },
      external: { show: 'hidden' }
    }
  });
  panel.metrics = { ...panel.metrics, agentStatus: 'idle', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
  panel.todayOverview = null;
  panel.usageDailyCache = {};
  panel.usageHourlyCache = {};
  panel.cliUsageConnected = true;
  panel.billingAnchorDay = null;
  panel.externalProviders = [];
  panel.externalUnsupported = [];
  panel.sessionAgentOrder = ['main'];
  panel.agentModels = { main: Object.create(null) };
  panel.agentTotals = { main: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 } };
  panel.activeSubagents = new Set();
  panel.petTurnActive = false;
  panel.quotaAuthRequired = false;
  panel.lastWalletAccounts = [];
  panel.lastWallet = null;
  panel.cacheHint = { stage: 'idle', lastTouchAt: 0, painted: false, turnOpen: false };
}

/* ---------- 1. 图表头行「缓存命中率」title / aria-label ---------- */

test('图表命中率：有值时外层 .ksb-chart-hit 带完整 title/aria-label，所有清空分支同步清除', (t) => {
  installFreshDom(t);
  resetPanelDefaults();
  const savedLocale = i18nMod.getLocale();
  t.after(() => { globalThis.localStorage = { getItem: () => savedLocale }; i18nMod.syncLocaleFromPage(); });
  globalThis.localStorage = { getItem: (k) => (k === 'kimi-locale' ? 'zh' : null) };
  i18nMod.syncLocaleFromPage();

  wsMod.mountWidget(document.getElementById('host'));
  const hitBox = document.querySelector('.ksb-chart-hit');
  assert.ok(hitBox, '图表头行存在 .ksb-chart-hit');

  // today 有命中率：98.5%
  panel.todayOverview = { loading: false, totalTokens: 1200, uncachedInput: 10, cacheRead: 985, cacheWrite: 5 };
  panel.widgetConfig.modules.usageChart.chartRange = 'today';
  renderMod.renderChart();
  assert.equal(document.getElementById('ksb-chart-hit-short').textContent, '98.5%');
  assert.equal(hitBox.title, '缓存命中 98.5%');
  assert.equal(hitBox.getAttribute('aria-label'), '缓存命中 98.5%');

  // 英文 locale 同步本地化
  globalThis.localStorage = { getItem: (k) => (k === 'kimi-locale' ? 'en' : null) };
  i18nMod.syncLocaleFromPage();
  renderMod.renderChart();
  assert.equal(hitBox.title, 'Cache hit 98.5%');
  assert.equal(hitBox.getAttribute('aria-label'), 'Cache hit 98.5%');
  globalThis.localStorage = { getItem: (k) => (k === 'kimi-locale' ? 'zh' : null) };
  i18nMod.syncLocaleFromPage();

  // 分支 1：today 无输入数据（hitRate 为 null）
  panel.todayOverview = null;
  panel.usageHourlyCache = {};
  renderMod.renderChart();
  assert.equal(hitBox.title || '', '');
  assert.equal(hitBox.getAttribute('aria-label'), null);

  // 分支 2：非 today 且 CLI 未连接
  panel.widgetConfig.modules.usageChart.chartRange = 'week';
  panel.cliUsageConnected = false;
  renderMod.renderChart();
  assert.equal(document.getElementById('ksb-chart-hit-short').textContent, '');
  assert.equal(hitBox.title || '', '');
  assert.equal(hitBox.getAttribute('aria-label'), null);

  // 分支 3：cycle 未设置账单日（先给一个有命中率的中间态验证确实清掉）
  panel.cliUsageConnected = true;
  const todayKey = usageDayKey(new Date());
  panel.usageDailyCache = { [todayKey]: { input: 100, output: 20, cacheRead: 90 } };
  panel.widgetConfig.modules.usageChart.chartRange = 'week';
  renderMod.renderChart();
  assert.ok(hitBox.title.includes('缓存命中'), 'week 有数据时也有完整 title');

  panel.widgetConfig.modules.usageChart.chartRange = 'cycle';
  panel.billingAnchorDay = null;
  renderMod.renderChart();
  assert.equal(document.getElementById('ksb-chart-total').textContent, '需设置账单日');
  assert.equal(hitBox.title || '', '');
  assert.equal(hitBox.getAttribute('aria-label'), null);

  // 恢复正常 week 渲染时重新出现 title/aria-label
  panel.widgetConfig.modules.usageChart.chartRange = 'week';
  renderMod.renderChart();
  assert.equal(hitBox.title, `缓存命中 ${formatPercentage(90)}%`);
  assert.equal(hitBox.getAttribute('aria-label'), `缓存命中 ${formatPercentage(90)}%`);
});

/* ---------- 2. 缓存提醒接管四槽后的残留恢复 ---------- */

test('缓存提醒恢复：restore 路径恢复四槽/时钟；initCacheHint 重初始化也不留提醒最后一帧', (t) => {
  installFreshDom(t);
  resetPanelDefaults();
  wsMod.mountWidget(document.getElementById('host'));

  const applyReminderResidue = () => {
    panel.cacheHint.painted = true;
    panel.els.petLabel.textContent = '预估剩余';
    panel.els.petTotalText.textContent = '3:00';
    panel.els.petStatusText.textContent = '将过期';
    panel.els.petRefresh.hidden = false;
    panel.els.petRefresh.classList.add('ksb-cache-hide-refresh');
    panel.els.petCanvas.classList.add('ksb-cache-hot');
    panel.els.petTotal.classList.add('ksb-cache-state', 'ksb-cache-warn');
    panel.els.petStatus.classList.add('ksb-cache-warn');
    panel.els.petAmpm.hidden = true;
  };

  panel.metrics.agentStatus = 'thinking';
  applyReminderResidue();
  cacheHintMod.cacheHintTouch(Date.now());
  assert.equal(panel.cacheHint.painted, false);
  assert.equal(panel.els.petLabel.textContent, '今日消耗');
  assert.notEqual(panel.els.petTotalText.textContent, '3:00');
  assert.notEqual(panel.els.petStatusText.textContent, '将过期');
  assert.equal(panel.els.petAmpm.hidden, false);
  assert.ok(!panel.els.petRefresh.classList.contains('ksb-cache-hide-refresh'));
  assert.ok(!panel.els.petCanvas.classList.contains('ksb-cache-hot'));

  // initCacheHint 重初始化时若此前遗留 painted=true，也应恢复 DOM 而不是只改标志位
  applyReminderResidue();
  cacheHintMod.initCacheHint();
  assert.equal(panel.cacheHint.painted, false);
  assert.equal(panel.els.petLabel.textContent, '今日消耗');
  assert.notEqual(panel.els.petTotalText.textContent, '3:00');
  assert.notEqual(panel.els.petStatusText.textContent, '将过期');
  assert.equal(panel.els.petAmpm.hidden, false);
  assert.ok(!panel.els.petRefresh.classList.contains('ksb-cache-hide-refresh'));
  assert.ok(!panel.els.petCanvas.classList.contains('ksb-cache-hot'));
});

/* ---------- 3. XSS 与 URL 白名单审计回归 ---------- */

test('模板注入审计：恶意模型名/外部账户名/keyTail/plan/window label/错误文本只渲染为纯文本', (t) => {
  installFreshDom(t);
  resetPanelDefaults();
  const payload = '"><img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
  panel.widgetConfig.modules.agents.show = 'full';
  panel.widgetConfig.modules.external.show = 'full';
  if (!panel.widgetConfig.orderFull.includes('agents')) panel.widgetConfig.orderFull.push('agents');
  if (!panel.widgetConfig.orderFull.includes('external')) panel.widgetConfig.orderFull.push('external');
  panel.sessionAgentOrder = ['main', 'agent-1'];
  panel.agentModels = {
    main: { [payload]: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheCreationTokens: 0 } },
    'agent-1': { [payload]: { inputTokens: 50, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0 } }
  };
  panel.agentTotals = {
    main: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheCreationTokens: 0 },
    'agent-1': { inputTokens: 50, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0 }
  };
  panel.externalProviders = [{
    id: 'p1',
    name: payload,
    keyTail: '"><script>bad()</script>',
    kind: 'plan',
    plan: '<img src=x onerror=alert(1)>',
    windows: [{ label: payload, pct: 12, resetAt: Date.now() + 60000 }],
    error: '',
    fetchedAt: Date.now()
  }];
  panel.externalUnsupported = [{ id: payload, reason: '"><img src=x>' }];

  wsMod.mountWidget(document.getElementById('host'));
  renderMod.renderAgents();
  renderMod.renderExternal();

  const agentsList = document.getElementById('ksb-agents-list');
  const externalList = document.getElementById('ksb-external-list');
  assert.equal(agentsList.querySelectorAll('img, script').length, 0, 'agents 列表无注入标签');
  assert.equal(externalList.querySelectorAll('img, script').length, 0, '外部账户列表无注入标签');
  assert.ok(agentsList.textContent.includes('<img src=x'), '模型名以纯文本保留');
  assert.ok(externalList.textContent.includes('<img src=x'), '账户名以纯文本保留');
  assert.equal(document.querySelectorAll('[onerror]').length, 0, '不存在 onerror 属性');

  const menuHtml = wsMod.moduleMenuHTML('agents') + wsMod.moduleMenuHTML('external');
  const menuDiv = document.createElement('div');
  menuDiv.innerHTML = menuHtml;
  assert.equal(menuDiv.querySelectorAll('img, script').length, 0, '≡ 菜单选项也无注入标签');

  const opened = [];
  const origOpen = window.open;
  window.open = (...args) => { opened.push(args); };
  try {
    openDataLink('javascript:window.__xss=1');
    openDataLink('https://evil.example/phish');
    assert.equal(opened.length, 0, '非白名单 dataLink 不触发跳转');
    openDataLink('console');
    assert.equal(opened.length, 1, '白名单 console 正常打开');
  } finally {
    window.open = origOpen;
  }
});

/* ---------- 4. 宠物异步竞态与生命周期 ---------- */

test('面板宠物切素材竞态：A→B 连续切换时 A 的迟到响应不得覆盖 B 的头像', async (t) => {
  installFreshDom(t);
  resetPanelDefaults();
  wsMod.mountWidget(document.getElementById('host'));

  const deferreds = [];
  petMod.initPet({
    isDisposed: () => false,
    getSessionId: () => 's1',
    fetchActivePetAsset: () => new Promise((resolve) => deferreds.push(resolve))
  });
  t.after(() => petMod.initPet({ isDisposed: () => true, fetchActivePetAsset: null }));

  const urlA = 'data:image/webp;base64,PET_ASSET_A';
  const urlB = 'data:image/webp;base64,PET_ASSET_B';
  petMod.handlePetStorageChanged({ 'kimi-statusbar.petActiveId': { newValue: 'pet-a' } });
  petMod.handlePetStorageChanged({ 'kimi-statusbar.petActiveId': { newValue: 'pet-b' } });
  assert.equal(deferreds.length, 2, '两次切换各自触发一次素材读取');

  // B 先返回并挂载，随后 A 才迟到返回
  deferreds[1](urlB);
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
  deferreds[0](urlA);
  for (let i = 0; i < 12; i += 1) await Promise.resolve();

  const lastA = imageSrcLog.lastIndexOf(urlA);
  const lastB = imageSrcLog.lastIndexOf(urlB);
  assert.ok(lastB !== -1, 'B 素材应被加载');
  assert.ok(lastA === -1 || lastA < lastB, `A 迟到响应不得在 B 之后重新挂载（A@${lastA}, B@${lastB}）`);
});

test('createPanelPet destroy 后不再因外部 setStatus/playChain/reset 重启定时器', async (t) => {
  installFreshDom(t);
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const inst = await createPanelPet({ imageUrl: 'data:image/webp;base64,DESTROY-GUARD', scale: 1 });
  inst.destroy();

  const realSetTimeout = globalThis.setTimeout;
  let scheduledAfterDestroy = 0;
  globalThis.setTimeout = () => {
    scheduledAfterDestroy += 1;
    return 0;
  };
  try {
    inst.setStatus('thinking');
    inst.playChain(['jumping']);
    inst.resetForSessionSwitch();
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.equal(scheduledAfterDestroy, 0, 'destroy 后不得再排入帧定时器');
  assert.equal(inst.el.isConnected, false);
});

/* ---------- 5. pets.js pending-pet 消费去重与容错 ---------- */

function setupPetsImportTest(t) {
  installFreshDom(t);
  resetPanelDefaults();
  petMod.initPet({ isDisposed: () => true, fetchActivePetAsset: null });
  chromeStore.clear();
  chromeSetCalls = [];
  return petsDomain;
}

test('pending-pet 入库：并发同快照只入库一次', async (t) => {
  const mod = setupPetsImportTest(t);
  assert.equal(typeof mod.importPendingPet, 'function', '导出 importPendingPet 以便直接验证消费逻辑');
  const pet = { name: 'RacePet', author: 'a', source: 's', dataUrl: `data:image/webp;base64,RACE_${Date.now()}_${Math.random()}`, installedAt: 1_700_000_000_000 };
  window.localStorage.removeItem('kcm.petInstallConsumedAt');

  const before = petPutCalls.filter((r) => r.dataUrl === pet.dataUrl).length;
  await Promise.all([mod.importPendingPet(pet), mod.importPendingPet({ ...pet })]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const after = petPutCalls.filter((r) => r.dataUrl === pet.dataUrl).length;
  assert.equal(after - before, 1, '并发推送同一 pending-pet 不得重复入库');
});

test('pending-pet 入库：localStorage 游标写失败仍切换新宠物，且后续同快照不重复入库', async (t) => {
  const mod = setupPetsImportTest(t);
  const pet = { name: 'QuotaPet', dataUrl: `data:image/webp;base64,QUOTA_${Date.now()}_${Math.random()}`, installedAt: 1_700_000_100_000 };
  const storageMap = new Map();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: (k) => storageMap.delete(k)
    }
  });

  await mod.importPendingPet(pet);
  const activeWrites = chromeSetCalls.filter((obj) => Object.prototype.hasOwnProperty.call(obj, 'kimi-statusbar.petActiveId'));
  assert.equal(activeWrites.length, 1, '游标 setItem 抛错不应阻断 ACTIVE_ID 切换');

  await mod.importPendingPet({ ...pet });
  const activeWritesAfter = chromeSetCalls.filter((obj) => Object.prototype.hasOwnProperty.call(obj, 'kimi-statusbar.petActiveId'));
  assert.equal(activeWritesAfter.length, 1, 'localStorage 不可写时内存游标仍防止重复消费');
});

/* ---------- 6. pet/store.js 旧库早退关闭连接 ---------- */

test('pet/store ensureMigrated：旧库无 pets store 早退时也 close 旧库连接', async () => {
  chromeStore.clear();
  legacyDbPresent = true;
  legacyDbHasStore = false;
  fakeLegacyDb.closeCalls = 0;
  try {
    await storeMod.ensureMigrated();
    assert.ok(fakeLegacyDb.closeCalls >= 1, `旧库无 pets store 时应关闭连接（closeCalls=${fakeLegacyDb.closeCalls}）`);
  } finally {
    legacyDbPresent = false;
    legacyDbHasStore = false;
  }
});

/* ---------- 7. i18n 覆盖与 locale 归一 ---------- */

test('i18n：图表「今日」菜单项有英译，zh-* / en-* locale 值按前缀正确归一', (t) => {
  installFreshDom(t);
  globalThis.localStorage = { getItem: (k) => (k === 'kimi-locale' ? 'en' : null) };
  i18nMod.syncLocaleFromPage();
  assert.equal(i18nMod.t('今日'), 'Today');
  assert.equal(i18nMod.t('今日消耗'), "Today's usage");

  globalThis.localStorage = { getItem: (k) => (k === 'kimi-locale' ? 'zh-CN' : null) };
  i18nMod.syncLocaleFromPage();
  assert.equal(i18nMod.getLocale(), 'zh', 'kimi-locale=zh-CN 应识别为中文');

  globalThis.localStorage = { getItem: (k) => (k === 'kimi-locale' ? 'zh-Hant-TW' : null) };
  i18nMod.syncLocaleFromPage();
  assert.equal(i18nMod.getLocale(), 'zh', 'kimi-locale=zh-Hant-TW 应识别为中文');

  globalThis.localStorage = { getItem: (k) => (k === 'kimi-locale' ? 'zh' : null) };
  i18nMod.syncLocaleFromPage();
});

/* ---------- 8. usage-daily / 图表消费数值健壮性（非负整数归一） ---------- */

test('图表与今日消耗：字符串/缺字段桶不引发字符串拼接或 NaN 污染总和与柱高', (t) => {
  installFreshDom(t);
  resetPanelDefaults();
  wsMod.mountWidget(document.getElementById('host'));

  const todayKey = usageDayKey(new Date());
  panel.usageDailyCache = { [todayKey]: { input: '100', output: 20, cacheRead: 50 } };
  assert.equal(renderMod.STAT_DEFS.daily.value(), '120', '字符串 input 不得与 output 做字符串拼接');

  panel.widgetConfig.modules.usageChart.chartRange = 'day';
  panel.todayOverview = null;
  const hourKey = usageHourKey(new Date());
  panel.usageHourlyCache = {
    [hourKey]: { input: 100, output: 20, cacheRead: 50 },
    [usageHourKey(new Date(Date.now() - 3_600_000))]: { input: 50 } // 缺 output 的桶：不应让 hourTokens / maxTokens 变 NaN
  };
  renderMod.renderChart();
  const totalText = document.getElementById('ksb-chart-total').textContent;
  assert.equal(totalText, '170', '部分桶缺字段时仍汇总有效桶数值');
  const barHeights = [...document.querySelectorAll('.ksb-chart-bar')].map((el) => parseFloat(el.style.height));
  assert.ok(barHeights.every((h) => Number.isFinite(h)), '柱高不出现 NaN');
  assert.ok(Math.max(...barHeights) > 8, '最大柱应按真实数值高度渲染而非退化为最小高度');
});
