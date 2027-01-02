import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

function makeChromeStorageMock(initial = {}) {
  const store = new Map(Object.entries(initial));
  const calls = { get: [], set: [] };
  const behavior = { getError: null, setError: null, setThrowsSync: false };
  return {
    store, calls, behavior,
    api: {
      get: async (defaults) => {
        calls.get.push(defaults);
        if (behavior.getError) throw behavior.getError;
        const out = {};
        for (const [k, def] of Object.entries(defaults || {})) {
          out[k] = store.has(k) ? store.get(k) : def;
        }
        return out;
      },
      set: async (items) => {
        calls.set.push(items);
        if (behavior.setThrowsSync) throw new Error('sync set fail');
        if (behavior.setError) throw behavior.setError;
        for (const [k, v] of Object.entries(items || {})) store.set(k, v);
      }
    }
  };
}

const storageMock = makeChromeStorageMock();
globalThis.chrome = {
  storage: { local: storageMock.api },
  runtime: { sendMessage: async () => ({}), getURL: (p) => `http://localhost/${p}` }
};

window.localStorage.setItem('kimi-statusbar.onboarded', '1');

const metricsMod = await import('../src/metrics.js');
const ws = await import('../src/content/widget-structure.js');
const renderMod = await import('../src/content/render.js');
const petMod = await import('../src/content/pet-panel.js');
const { panel } = await import('../src/content/panel-state.js');
const vis = await import('../src/content/quota-accounts-visibility.js');

const KEY = 'kimi-statusbar.quota-accounts-expanded';
const TWO_ROWS = [
  { id: 'kimi-current', label: '主', pct: 40, resetMs: Date.now() + 3600_000 },
  { id: 'provider:KFC', label: 'KFC', pct: 60, resetMs: Date.now() + 7200_000 }
];

function makeLayoutConfig() {
  return metricsMod.normalizeWidgetConfig({
    version: 9,
    modules: {
      quota5h: { show: 'mini', span: 2 },
      quotaMonth: { show: 'mini', span: 2 },
      quotaWeek: { show: 'full', span: 2 },
      pet: { show: 'mini', span: 2 }
    },
    orderFull: ['quotaWeek'],
    orderMini: ['pet', 'quota5h', 'quotaMonth'],
    orderHidden: []
  });
}

function mountPanel(t, { activeId = 'provider:KFC', expanded = false, storageValue } = {}) {
  if (storageValue !== undefined) storageMock.store.set(KEY, storageValue);
  else storageMock.store.delete(KEY);
  storageMock.behavior.getError = null;
  storageMock.behavior.setError = null;
  storageMock.behavior.setThrowsSync = false;

  panel.standaloneMode = true;
  panel.quotaAuthRequired = false;
  panel.quotaReauthAccounts = [];
  panel.activeQuotaChannelId = activeId;
  panel.quotaAccountsExpanded = expanded;
  panel.quotaAccountsExpandedLoaded = storageValue === undefined;

  ws.initWidgetStructure({
    isDisposed: () => false,
    manualRefresh() {},
    beginOAuth() {},
    fetchQuota() {},
    fetchExternalProviders() {},
    openUsageCenter: null
  });
  ws.mountWidget(document.getElementById('ksb-host'));
  ws.applyWidgetConfig(makeLayoutConfig(), { persist: false });
  for (const prefix of ['5h', 'week', 'month']) renderMod.renderQuotaAccounts(prefix, TWO_ROWS.map((r) => ({ ...r })));

  t.after(() => {
    try { ws.exitEditMode(); } catch {}
    petMod.disposePet();
    panel.standaloneMode = false;
    panel.quotaAuthRequired = false;
    panel.quotaReauthAccounts = [];
    panel.activeQuotaChannelId = null;
    panel.quotaAccountsExpanded = false;
    panel.quotaAccountsExpandedLoaded = false;
    for (const prefix of ['5h', 'week', 'month']) renderMod.renderQuotaAccounts(prefix, []);
    document.getElementById('ksb-widget')?.remove();
    storageMock.store.clear();
    storageMock.behavior.getError = null;
    storageMock.behavior.setError = null;
    storageMock.behavior.setThrowsSync = false;
  });
  return document.getElementById('ksb-widget');
}

function visibleRowIds(prefix) {
  return [...document.querySelectorAll(`#ksb-${prefix}-rows > .ksb-quota-row`)]
    .filter((el) => el.hidden !== true)
    .map((el) => el.dataset.qrowId);
}

test('首次无存储记录默认收缩，只显示当前模型账号圆环行；三组共享同一状态', (t) => {
  mountPanel(t, { activeId: 'provider:KFC' });
  assert.equal(vis.isQuotaAccountsExpanded(), false);
  for (const prefix of ['5h', 'week', 'month']) {
    assert.deepEqual(visibleRowIds(prefix), ['provider:KFC'], `${prefix} 收缩只显示当前模型账号`);
    const head = document.querySelector(`#ksb-${prefix}-rows`).parentElement.querySelector('.ksb-quota-multihead');
    assert.equal(head.getAttribute('aria-expanded'), 'false');
    assert.equal(head.getAttribute('title'), '展开全部账号');
  }
});

test('loadQuotaAccountsExpanded 走 chrome.storage.local 布尔值恢复展开或默认收缩，非法值与异常容错', async (t) => {
  mountPanel(t);
  storageMock.store.set(KEY, true);
  panel.quotaAccountsExpandedLoaded = false;
  panel.quotaAccountsExpanded = false;
  await vis.loadQuotaAccountsExpanded();
  assert.equal(vis.isQuotaAccountsExpanded(), true, '存储布尔 true 恢复展开');
  assert.deepEqual(visibleRowIds('5h'), ['kimi-current', 'provider:KFC']);

  storageMock.store.set(KEY, 'yes');
  panel.quotaAccountsExpandedLoaded = false;
  panel.quotaAccountsExpanded = false;
  await vis.loadQuotaAccountsExpanded();
  assert.equal(vis.isQuotaAccountsExpanded(), false, '非布尔值不当作展开');

  storageMock.behavior.getError = new Error('denied');
  panel.quotaAccountsExpandedLoaded = false;
  panel.quotaAccountsExpanded = false;
  await vis.loadQuotaAccountsExpanded();
  assert.equal(vis.isQuotaAccountsExpanded(), false, '读取异常保持默认收缩');
});

test('toggle 三组联动切换并写布尔到 chrome.storage.local，不写裸 localStorage，multihead 为原生按钮带箭头', (t) => {
  mountPanel(t, { activeId: 'provider:KFC', expanded: false });
  for (const prefix of ['5h', 'week', 'month']) {
    const head = document.querySelector(`#ksb-${prefix}-rows`).parentElement.querySelector('.ksb-quota-multihead');
    assert.equal(head.tagName, 'BUTTON');
    assert.equal(head.getAttribute('type'), 'button');
    assert.equal(head.getAttribute('aria-controls'), `ksb-${prefix}-rows`);
    assert.ok(head.querySelector('.ksb-quota-multihead-arrow'), '标题按钮含小箭头');
  }

  storageMock.calls.set.length = 0;
  const next1 = vis.toggleQuotaAccountsExpanded();
  assert.equal(next1, true);
  assert.equal(vis.isQuotaAccountsExpanded(), true);
  assert.deepEqual(storageMock.calls.set.at(-1), { [KEY]: true });
  assert.equal(typeof storageMock.calls.set.at(-1)[KEY], 'boolean', '存布尔值而非字符串');
  assert.equal(window.localStorage.getItem(KEY), null, '不绕过 chrome.storage.local 直接写 localStorage');
  for (const prefix of ['5h', 'week', 'month']) {
    assert.deepEqual(visibleRowIds(prefix), ['kimi-current', 'provider:KFC'], `${prefix} 展开显示全部`);
    const head = document.querySelector(`#ksb-${prefix}-rows`).parentElement.querySelector('.ksb-quota-multihead');
    assert.equal(head.getAttribute('aria-expanded'), 'true');
    assert.equal(head.getAttribute('title'), '收起账号列表');
  }

  vis.toggleQuotaAccountsExpanded();
  assert.deepEqual(storageMock.calls.set.at(-1), { [KEY]: false });
  for (const prefix of ['5h', 'week', 'month']) {
    assert.deepEqual(visibleRowIds(prefix), ['provider:KFC'], `${prefix} 再切回收缩`);
  }
});

test('收缩无匹配回退主账号且不伪造高亮，切回匹配恢复且行节点不变', (t) => {
  mountPanel(t, { activeId: 'provider:KFC', expanded: false });
  const mainRow = document.querySelector('#ksb-5h-rows [data-qrow-id="kimi-current"]');
  const kfcRow = document.querySelector('#ksb-5h-rows [data-qrow-id="provider:KFC"]');

  panel.activeQuotaChannelId = '';
  kfcRow.classList.remove('ksb-quota-row-active');
  vis.syncQuotaAccountsVisibility();
  assert.deepEqual(visibleRowIds('5h'), ['kimi-current'], '空 activeQuotaChannelId 回退主账号');
  assert.equal(mainRow.classList.contains('ksb-quota-row-active'), false, '兜底主行不伪造高亮类');

  panel.activeQuotaChannelId = 'provider:NOT_PRESENT';
  vis.syncQuotaAccountsVisibility();
  assert.deepEqual(visibleRowIds('5h'), ['kimi-current'], '未知渠道 id 同样回退主账号');

  panel.activeQuotaChannelId = 'provider:KFC';
  vis.syncQuotaAccountsVisibility();
  assert.deepEqual(visibleRowIds('5h'), ['provider:KFC'], '切回匹配渠道恢复');
  assert.strictEqual(document.querySelector('#ksb-5h-rows [data-qrow-id="kimi-current"]'), mainRow, '行节点未重建');
  assert.strictEqual(document.querySelector('#ksb-5h-rows [data-qrow-id="provider:KFC"]'), kfcRow);

  panel.quotaAccountsExpanded = true;
  panel.activeQuotaChannelId = '';
  vis.syncQuotaAccountsVisibility();
  assert.deepEqual(visibleRowIds('5h'), ['kimi-current', 'provider:KFC'], '展开态切到无匹配模型仍显示全部');
});

test('单账号恢复 single 视图且偏好保留，恢复多账号按偏好重现；非 standalone 不受影响', (t) => {
  mountPanel(t, { activeId: 'provider:KFC', expanded: false });
  renderMod.renderQuotaAccounts('5h', [TWO_ROWS[0]]);
  assert.equal(document.getElementById('ksb-5h-rows').hidden, true, '不足两账号时 rows 容器隐藏');
  assert.equal(panel.quotaAccountsExpanded, false, '偏好不丢');
  renderMod.renderQuotaAccounts('5h', TWO_ROWS);
  assert.deepEqual(visibleRowIds('5h'), ['provider:KFC'], '恢复多账号后仍按收缩偏好');

  panel.standaloneMode = false;
  ws.renderWidgetStructure();
  assert.equal(document.querySelector('.ksb-quota-multihead'), null, '非 standalone 无 multihead');
  const rows = [...document.querySelectorAll('#ksb-5h-rows > .ksb-quota-row')];
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.hidden, false, '非 standalone 不受收缩隐藏');
    assert.equal(row.classList.contains('ksb-quota-ring-row'), false);
  }
});

test('chrome.storage.local.set 失败或同步抛错不影响本次内存与 DOM 切换', async (t) => {
  mountPanel(t, { expanded: false });
  storageMock.behavior.setError = new Error('quota full');
  assert.doesNotThrow(() => vis.toggleQuotaAccountsExpanded());
  assert.equal(vis.isQuotaAccountsExpanded(), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(visibleRowIds('5h'), ['kimi-current', 'provider:KFC']);

  storageMock.behavior.setError = null;
  storageMock.behavior.setThrowsSync = true;
  assert.doesNotThrow(() => vis.toggleQuotaAccountsExpanded());
  assert.equal(vis.isQuotaAccountsExpanded(), false);
  assert.deepEqual(visibleRowIds('5h'), ['provider:KFC']);
});

test('授权分支顺序契约：multihead 分支位于待授权与重新授权横幅之后（授权恒 false 分支以顺序契约兜底，编辑守卫另由下方真实点击行为测试覆盖）', () => {
  const src = fs.readFileSync(new URL('../src/content/widget-structure.js', import.meta.url), 'utf8');
  const handlerStart = src.indexOf('function handleWidgetClick(event)');
  const handlerEnd = src.indexOf('\nfunction cacheElements()', handlerStart);
  const body = src.slice(handlerStart, handlerEnd);
  const branchIdx = body.indexOf("event.target.closest?.('.ksb-quota-multihead')");
  const authIdx = body.indexOf('if (panel.quotaAuthRequired)');
  const reauthIdx = body.indexOf("event.target.closest('.ksb-auth-banner')");
  assert.ok(handlerStart > 0 && branchIdx > authIdx && branchIdx > reauthIdx, 'multihead 分支位于授权与重新授权横幅之后');
});

test('代际保护：异步加载记忆未完成期间发生手动 toggle，不用旧存储值覆盖新状态', async (t) => {
  mountPanel(t, { activeId: 'provider:KFC', expanded: false });
  let resolveGet = null;
  const origGet = storageMock.api.get;
  storageMock.api.get = () => new Promise((resolve) => { resolveGet = resolve; });
  t.after(() => { storageMock.api.get = origGet; });

  panel.quotaAccountsExpandedLoaded = false;
  panel.quotaAccountsExpanded = false;
  const pendingLoad = vis.loadQuotaAccountsExpanded();
  for (let i = 0; i < 10 && !resolveGet; i += 1) await Promise.resolve();
  assert.ok(resolveGet, 'storage.get 已发起且尚未返回');

  vis.toggleQuotaAccountsExpanded();
  assert.equal(vis.isQuotaAccountsExpanded(), true, '加载未完成时用户手动切为展开');

  resolveGet({ [KEY]: false });
  await pendingLoad;
  assert.equal(vis.isQuotaAccountsExpanded(), true, '迟到的旧存储 false 不得覆盖手动展开状态');
  assert.deepEqual(visibleRowIds('5h'), ['kimi-current', 'provider:KFC'], 'DOM 行显隐与用户手动展开一致');
});

test('自动加载：loaded=false 且存储为空时由 syncQuotaAccountsVisibility 触发单次读取并保持收缩', async (t) => {
  mountPanel(t, { activeId: 'provider:KFC', expanded: false });
  storageMock.store.delete(KEY);
  storageMock.calls.get.length = 0;
  panel.quotaAccountsExpandedLoaded = false;
  panel.quotaAccountsExpanded = false;

  vis.syncQuotaAccountsVisibility();
  assert.equal(panel.quotaAccountsExpandedLoaded, true, '同步函数立即触发一次加载并置已加载标记');
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(storageMock.calls.get.length, 1, '自动触发只发起一次 storage.get');
  assert.deepEqual(storageMock.calls.get[0], { [KEY]: false }, '读取时传入默认值 false');
  assert.equal(vis.isQuotaAccountsExpanded(), false, '存储为空保持默认收缩');
  assert.deepEqual(visibleRowIds('5h'), ['provider:KFC'], '收缩只显示当前模型账号行');

  vis.syncQuotaAccountsVisibility();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(storageMock.calls.get.length, 1, '后续同步不重复读存储');
});

test('桌面打包脚本集成：默认收缩、Mini 区点击切三组不串 Mini、localStorage 记忆并在下次启动恢复', async () => {
  const layout = {
    version: 9,
    modules: {
      header: { show: 'hidden', span: 2 }, input: { show: 'hidden', span: 1 }, cache: { show: 'hidden', span: 1 },
      output: { show: 'hidden', span: 1 }, speed: { show: 'hidden', span: 1 }, duration: { show: 'hidden', span: 1 },
      usageChart: { show: 'hidden', span: 2 }, agents: { show: 'hidden', span: 2 }, external: { show: 'hidden', span: 1 },
      pet: { show: 'mini', span: 2, stat: 'daily' },
      quota5h: { show: 'mini', span: 2 }, quotaMonth: { show: 'mini', span: 2 }, quotaWeek: { show: 'full', span: 2 }
    },
    orderFull: ['quotaWeek'],
    orderMini: ['pet', 'quota5h', 'quotaMonth'],
    orderHidden: ['header', 'input', 'cache', 'output', 'speed', 'duration', 'usageChart', 'agents', 'external']
  };

  async function bootWindow(expandedSeed) {
    const d = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
      url: 'http://localhost:3000/panel/index.html',
      runScripts: 'dangerously',
      pretendToBeVisual: true
    });
    const w = d.window;
    w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    w.localStorage.setItem('kimi-statusbar.config', JSON.stringify(layout));
    if (expandedSeed !== undefined) w.localStorage.setItem(KEY, JSON.stringify(expandedSeed));
    const script = w.document.createElement('script');
    const source = fs.readFileSync(new URL('../dist/panel-app.js', import.meta.url), 'utf8');
    script.textContent = source.replace(/event\w*\?\.isTrusted === true/g, 'true').replace(/event\w*\?\.isTrusted !== true/g, 'false');
    w.document.body.appendChild(script);
    await new Promise((resolve) => {
      w.addEventListener('kcm:panel-ready', resolve, { once: true });
      setTimeout(resolve, 2000);
    });
    const tick = (ms) => new Promise((r) => w.setTimeout(r, ms));
    w.__kcm.push({ v: 1, type: 'quota', quota: {
      limit5h: { usedRatio: 0.3, resetAt: new Date(Date.now() + 2 * 3600e3).toISOString() },
      limit7d: { usedRatio: 0.5, resetAt: new Date(Date.now() + 4 * 86400e3).toISOString() }
    } });
    w.__kcm.push({ v: 1, type: 'quotaAccounts', accounts: [{
      id: 'kimi-b1', label: '副', needsReauth: false,
      pct5h: 40, reset5hMs: Date.now() + 2 * 3600e3,
      pctWeek: 25, resetWeekMs: Date.now() + 3 * 86400e3,
      pctMonth: 33, resetMonthMs: Date.now() + 10 * 86400e3,
      wallet: null, fetchedAt: Date.now()
    }] });
    await tick(80);
    return { dom: d, window: w, doc: w.document, tick };
  }

  function stateOf(doc, win) {
    const widget = doc.getElementById('ksb-widget');
    return {
      isMini: widget.classList.contains('ksb-mini'),
      groups: ['5h', 'week', 'month'].map((prefix) => {
        const rows = doc.getElementById(`ksb-${prefix}-rows`);
        const head = rows.parentElement.querySelector('.ksb-quota-multihead');
        const items = [...rows.querySelectorAll('.ksb-quota-row')];
        return {
          prefix,
          aria: head?.getAttribute('aria-expanded'),
          headTag: head?.tagName,
          total: items.length,
          visible: items.filter((el) => !el.hidden).length
        };
      }),
      stored: win.localStorage.getItem(KEY)
    };
  }

  const first = await bootWindow(undefined);
  try {
    const s0 = stateOf(first.doc, first.window);
    assert.ok(s0.groups.every((g) => g.headTag === 'BUTTON' && g.total === 2 && g.visible === 1 && g.aria === 'false'), `首次默认每组收缩为 1 行：${JSON.stringify(s0.groups)}`);

    const head5hMini = first.doc.querySelector('.ksb-region-mini .ksb-module[data-module="quota5h"] .ksb-quota-multihead');
    head5hMini.dispatchEvent(new first.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    const s1 = stateOf(first.doc, first.window);
    assert.equal(s1.isMini, s0.isMini, 'Mini 区内点标题未切换面板整体 Mini');
    assert.ok(s1.groups.every((g) => g.visible === 2 && g.aria === 'true'), '点击后三组同时展开全部账号');
    assert.equal(s1.stored, 'true', 'shims 将布尔 true 以 JSON 形式持久化到 localStorage');

    const headWeekFull = first.doc.querySelector('.ksb-region-full .ksb-module[data-module="quotaWeek"] .ksb-quota-multihead');
    headWeekFull.dispatchEvent(new first.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    const s2 = stateOf(first.doc, first.window);
    assert.ok(s2.groups.every((g) => g.visible === 1 && g.aria === 'false'), '再点另一组标题三组同时收缩');
    assert.equal(s2.stored, 'false');

    const lpTarget = first.doc.querySelector('.ksb-region-full .ksb-module[data-module="quotaWeek"] .ksb-quota-multihead');
    lpTarget.dispatchEvent(new first.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 20, clientY: 20 }));
    await first.tick(560);
    lpTarget.dispatchEvent(new first.window.MouseEvent('pointerup', { bubbles: true, cancelable: true, button: 0, clientX: 20, clientY: 20 }));
    const widgetInEdit = first.doc.getElementById('ksb-widget');
    assert.equal(widgetInEdit.classList.contains('ksb-editing'), true, '真实长按 500ms 已进入编辑模式');

    const headInEdit = widgetInEdit.querySelector('.ksb-module[data-module="quotaWeek"] .ksb-quota-multihead');
    const beforeEditClicks = stateOf(first.doc, first.window);
    headInEdit.dispatchEvent(new first.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    headInEdit.dispatchEvent(new first.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    const afterEditClicks = stateOf(first.doc, first.window);
    assert.ok(afterEditClicks.groups.every((g, i) => g.aria === 'false' && g.visible === beforeEditClicks.groups[i].visible), '编辑模式下点击 multihead 不改变展开状态与可见行');

    first.doc.dispatchEvent(new first.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(first.doc.getElementById('ksb-widget').classList.contains('ksb-editing'), false, 'Esc 退出编辑模式');
  } finally {
    first.dom.window.close();
  }

  const second = await bootWindow(true);
  try {
    const s3 = stateOf(second.doc, second.window);
    assert.ok(s3.groups.every((g) => g.visible === 2 && g.aria === 'true'), '预置已存展开 true 时重开面板恢复展开全部');
  } finally {
    second.dom.window.close();
  }
});

test('CSS 契约：圆环行 [hidden] 覆盖 flex，multihead 箭头随 aria-expanded 旋转且按钮有焦点样式', () => {
  const css = fs.readFileSync(new URL('../content.css', import.meta.url), 'utf8');
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-row\[hidden\]\s*\{[^}]*display:\s*none;/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-multihead\[aria-expanded="true"\]\s+\.ksb-quota-multihead-arrow\s*\{[^}]*transform:\s*rotate\(90deg\)/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-multihead:focus-visible\s*\{/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-multihead\s*\{[^}]*cursor:\s*pointer;/);
});
