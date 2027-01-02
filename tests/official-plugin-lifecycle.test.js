import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const LOADER_JS = fs.readFileSync(path.join(ROOT, 'src/panel-app/patch/loader.js'), 'utf8');
const PANEL_BUNDLE = path.join(ROOT, 'dist', 'panel-app.js');

const PAGE_HTML = '<!DOCTYPE html><html><head></head><body>'
  + '<aside class="side"><div class="col"><div class="side-footer"></div></div></aside>'
  + '</body></html>';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function jsonResponse(payload) {
  return Promise.resolve({ ok: true, json: () => Promise.resolve(payload) });
}

function makeLoaderWindow(t, { fetchImpl, seedStorage } = {}) {
  const dom = new JSDOM(PAGE_HTML, { url: 'http://localhost:3000/sessions/test', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  if (seedStorage) {
    for (const [k, v] of Object.entries(seedStorage)) window.localStorage.setItem(k, v);
  }
  if (fetchImpl) window.fetch = (...args) => fetchImpl(...args);
  window.eval(LOADER_JS);
  t.after(() => { try { window.close(); } catch { /* ignore */ } });
  return window;
}

const riveScript = (w) => [...w.document.head.querySelectorAll('script')].find((s) => s.src.includes('/kcm/rive/rive.js'));
const panelAppScript = (w) => [...w.document.head.querySelectorAll('script')].find((s) => s.src.includes('/kcm/panel-app.js'));

test('loader 异步首包门控：官方已注册且 enabled=false 时不注入 rive/panel-app，写 false 缓存并置隐藏兜底', async (t) => {
  const w = makeLoaderWindow(t, {
    fetchImpl: () => jsonResponse({ plugin: 'kcm-usage', registered: true, enabled: false })
  });
  await tick(30);
  assert.equal(riveScript(w), undefined, '禁用时不应注入 rive.js');
  assert.equal(panelAppScript(w), undefined, '禁用时不应注入 panel-app.js');
  assert.equal(w.__kcmOfficialDisabled, true);
  assert.equal(w.document.documentElement.classList.contains('kcm-official-disabled'), true);
  assert.ok(w.document.getElementById('kcm-official-gate-css'), '兜底隐藏 style 存在');
  assert.equal(w.localStorage.getItem('kcm.officialPluginEnabled'), 'false');
});

test('loader 门控：未注册官方插件（registered=false）时即使本地残留 false 缓存也正常挂载并改写为 true', async (t) => {
  const w = makeLoaderWindow(t, {
    seedStorage: { 'kcm.officialPluginEnabled': 'false' },
    fetchImpl: () => jsonResponse({ plugin: 'kcm-usage', registered: false, enabled: true })
  });
  await tick(30);
  assert.ok(riveScript(w), '未注册官方插件时补丁面板照常挂载');
  assert.equal(w.__kcmOfficialDisabled, false);
  assert.equal(w.localStorage.getItem('kcm.officialPluginEnabled'), 'true');
});

test('loader 门控：端点不可达（unknown）时按缓存 false 禁用、无缓存默认启用', async (t) => {
  const w1 = makeLoaderWindow(t, {
    seedStorage: { 'kcm.officialPluginEnabled': 'false' },
    fetchImpl: () => Promise.reject(new Error('conn refused'))
  });
  await tick(30);
  assert.equal(panelAppScript(w1), undefined);
  assert.equal(w1.__kcmOfficialDisabled, true);

  const w2 = makeLoaderWindow(t, {
    fetchImpl: () => Promise.reject(new Error('conn refused'))
  });
  await tick(30);
  assert.ok(riveScript(w2), '首次未安装官方插件且端点暂不可达时不误杀面板');
  assert.equal(w2.__kcmOfficialDisabled, false);
});

test('loader 运行期开关：已挂载后官方关闭触发一次完整 teardown 并阻止看门狗；再开启触发一次页面刷新恢复', async (t) => {
  let currentEnabled = true;
  let reloadCount = 0;
  let teardownCount = 0;
  const dom = new JSDOM(PAGE_HTML, { url: 'http://localhost:3000/sessions/test', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.fetch = () => jsonResponse({ plugin: 'kcm-usage', registered: true, enabled: currentEnabled });
  window.__kcmReloadPage = () => { reloadCount += 1; };
  window.eval(LOADER_JS);
  t.after(() => { try { window.close(); } catch { /* ignore */ } });

  await tick(30);
  const rive = riveScript(window);
  assert.ok(rive, '初始启用时已注入 rive');
  rive.dispatchEvent(new window.Event('load'));
  assert.ok(panelAppScript(window), 'rive load 后注入 panel-app.js');
  window.__kcmTeardownAll = () => { teardownCount += 1; return true; };

  currentEnabled = false;
  window.dispatchEvent(new window.Event('focus'));
  await tick(30);
  assert.equal(window.__kcmOfficialDisabled, true, '收到 enabled=false 后进入禁用态');
  assert.equal(teardownCount, 1, '从挂载态切到禁用时调用一次完整卸载');
  window.dispatchEvent(new window.Event('focus'));
  await tick(30);
  assert.equal(teardownCount, 1, '已处于禁用态时不重复卸载');

  currentEnabled = true;
  window.dispatchEvent(new window.Event('focus'));
  await tick(30);
  assert.equal(reloadCount, 1, '已从内存卸载过面板后重新开启，执行一次页面刷新干净恢复');
  assert.equal(window.__kcmOfficialDisabled, false);
});

test('loader 恢复：初始禁用但从未加载 panel-app.js 时，开启后直接走 boot 注入而不刷新页面', async (t) => {
  let currentEnabled = false;
  let reloadCount = 0;
  const w = makeLoaderWindow(t, {
    fetchImpl: () => jsonResponse({ plugin: 'kcm-usage', registered: true, enabled: currentEnabled })
  });
  w.__kcmReloadPage = () => { reloadCount += 1; };
  await tick(30);
  assert.equal(riveScript(w), undefined);
  currentEnabled = true;
  w.dispatchEvent(new w.Event('focus'));
  await tick(30);
  assert.ok(riveScript(w), '恢复启用后直接走 boot 注入 rive');
  assert.equal(reloadCount, 0, '本页尚未注入过 panel-app.js，无需刷新页面');
});

test('panel-app __kcmTeardownAll：卸载面板与全部 KCM 节点/样式且幂等', async (t) => {
  const dom = new JSDOM(PAGE_HTML, { url: 'http://localhost:3000/panel/index.html', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  t.after(() => { try { window.close(); } catch { /* ignore */ } });

  const link = window.document.createElement('link');
  link.id = 'kcm-panel-css';
  link.rel = 'stylesheet';
  link.href = '/kcm/content.css';
  window.document.head.appendChild(link);
  const style = window.document.createElement('style');
  style.setAttribute('data-kcm-uc-widget', '1');
  window.document.head.appendChild(style);

  const script = window.document.createElement('script');
  script.textContent = fs.readFileSync(PANEL_BUNDLE, 'utf8');
  window.document.body.appendChild(script);
  await new Promise((resolve) => window.addEventListener('kcm:panel-ready', resolve, { once: true }));
  await tick(20);

  assert.ok(window.document.getElementById('ksb-panel-host'), '初始面板已挂载');
  const extra = window.document.createElement('div');
  extra.setAttribute('data-kcm-uc-owner', '999');
  window.document.body.appendChild(extra);

  assert.equal(typeof window.__kcmTeardownAll, 'function', '暴露 __kcmTeardownAll');
  window.__kcmTeardownAll();
  window.__kcmTeardownAll();

  assert.equal(window.document.getElementById('ksb-panel-host'), null);
  assert.equal(window.document.getElementById('kcm-uc-entry'), null);
  assert.equal(window.document.getElementById('kcm-uc-overlay'), null);
  assert.equal(window.document.getElementById('kcm-panel-css'), null);
  assert.equal(window.document.querySelector('style[data-kcm-uc-widget]'), null);
  assert.equal(window.document.querySelector('[data-kcm-uc-owner="999"]'), null);
});

test('loader 竞态1：enable 注入 rive 后未加载完时 OFF，禁用期 rive 完成，再 ON 无需刷新且只注入一次 panel-app', async (t) => {
  let enabled = true;
  let reloadCount = 0;
  const dom = new JSDOM(PAGE_HTML, { url: 'http://localhost:3000/sessions/race1', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.fetch = () => jsonResponse({ plugin: 'kcm-usage', registered: true, enabled });
  window.__kcmReloadPage = () => { reloadCount += 1; };
  window.eval(LOADER_JS);
  t.after(() => { try { window.close(); } catch { /* ignore */ } });

  await tick(20);
  const rive = riveScript(window);
  assert.ok(rive, '初始启用已注入 rive');

  enabled = false;
  window.dispatchEvent(new window.Event('focus'));
  await tick(20);
  assert.equal(window.__kcmOfficialDisabled, true);

  rive.dispatchEvent(new window.Event('load'));
  await tick(10);
  assert.equal(panelAppScript(window), undefined, '禁用期 rive 完成不得注入 panel-app.js');

  enabled = true;
  window.dispatchEvent(new window.Event('focus'));
  await tick(20);
  assert.equal(reloadCount, 0, 'panel-app 从未注入过，不应刷新页面');
  const apps = [...window.document.head.querySelectorAll('script')].filter((s) => s.src.includes('/kcm/panel-app.js'));
  assert.equal(apps.length, 1, '重新开启后必须续跑加载 panel-app.js 且只注入一次');

  rive.dispatchEvent(new window.Event('load'));
  await tick(10);
  const appsAfter = [...window.document.head.querySelectorAll('script')].filter((s) => s.src.includes('/kcm/panel-app.js'));
  assert.equal(appsAfter.length, 1, '重复 load 事件也不重复注入');
});

test('loader 竞态2：panel-app.js 已插入但未执行（无 teardown 函数）时 OFF，函数就绪后下一拍仍补做完整卸载', async (t) => {
  let enabled = true;
  const dom = new JSDOM(PAGE_HTML, { url: 'http://localhost:3000/sessions/race2', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.fetch = () => jsonResponse({ plugin: 'kcm-usage', registered: true, enabled });
  window.eval(LOADER_JS);
  t.after(() => { try { window.close(); } catch { /* ignore */ } });

  await tick(20);
  riveScript(window).dispatchEvent(new window.Event('load'));
  assert.ok(panelAppScript(window), 'panel-app 脚本标签已插入但未执行（未定义 __kcmTeardownAll）');
  assert.equal(typeof window.__kcmTeardownAll, 'undefined');

  enabled = false;
  window.dispatchEvent(new window.Event('focus'));
  await tick(20);
  assert.equal(window.__kcmOfficialDisabled, true);

  let teardownCalls = 0;
  window.__kcmTeardownAll = () => { teardownCalls += 1; return true; };
  window.dispatchEvent(new window.Event('focus'));
  await tick(20);
  assert.equal(teardownCalls, 1, 'teardown 函数就绪后下一次状态同步仍须执行一次卸载');
});

test('panel-app 延迟执行守卫：脚本在 __kcmOfficialDisabled=true 时才执行也不挂载 DOM 或启动直连', async (t) => {
  const dom = new JSDOM(PAGE_HTML, { url: 'http://localhost:3000/sessions/late-exec', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.__kcmOfficialDisabled = true;
  t.after(() => { try { window.close(); } catch { /* ignore */ } });

  const script = window.document.createElement('script');
  script.textContent = fs.readFileSync(PANEL_BUNDLE, 'utf8');
  window.document.body.appendChild(script);
  await tick(50);

  assert.equal(window.document.getElementById('ksb-panel-host'), null, '已禁用态迟到执行不得挂载面板宿主');
  assert.equal(window.document.getElementById('ksb-widget'), null, '不得挂载面板 widget');
  assert.equal(typeof window.__kcmTeardownAll, 'function', '仍暴露 __kcmTeardownAll 供后续幂等调用');
  window.__kcmTeardownAll();
});

test('完整卸载计时器清零：正常加载后 __kcmTeardownAll 清掉全部 setInterval（含状态 ticker）', async (t) => {
  const dom = new JSDOM(PAGE_HTML, { url: 'http://localhost:3000/sessions/timers', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  const activeIntervals = new Set();
  const rawSetInterval = window.setInterval.bind(window);
  const rawClearInterval = window.clearInterval.bind(window);
  window.setInterval = (fn, ms, ...rest) => {
    const id = rawSetInterval(fn, ms, ...rest);
    activeIntervals.add(id);
    return id;
  };
  window.clearInterval = (id) => {
    activeIntervals.delete(id);
    return rawClearInterval(id);
  };
  t.after(() => {
    for (const id of activeIntervals) rawClearInterval(id);
    try { window.close(); } catch { /* ignore */ }
  });

  const script = window.document.createElement('script');
  script.textContent = fs.readFileSync(PANEL_BUNDLE, 'utf8');
  window.document.body.appendChild(script);
  await new Promise((resolve) => window.addEventListener('kcm:panel-ready', resolve, { once: true }));
  await tick(30);
  assert.ok(activeIntervals.size > 0, '正常运行期确有后台 interval 在跑');

  window.__kcmTeardownAll();
  assert.equal(activeIntervals.size, 0, `卸载后不应残留任何 setInterval（残留 ${activeIntervals.size} 个）`);
});
