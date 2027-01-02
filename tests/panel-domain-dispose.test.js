import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000/sessions/s1' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.location = dom.window.location;
globalThis.sessionStorage = dom.window.sessionStorage;
globalThis.localStorage = dom.window.localStorage;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

await import('../src/panel-app/shims.js');
const { initAccountsDomain, disposeAccountsDomain } = await import('../src/panel-app/accounts.js');
const { initPetsDomain, disposePetsDomain } = await import('../src/panel-app/pets.js');

test('域初始化竞态：loadBillingAnchor 在途时 dispose，晚 resolve 后不再注册 storage 监听', async () => {
  const chromeObj = globalThis.chrome || dom.window.chrome;
  const origGet = chromeObj.storage.local.get;
  let release;
  chromeObj.storage.local.get = () => new Promise((resolve) => { release = resolve; });

  const addedStorageListeners = [];
  const origAdd = dom.window.addEventListener.bind(dom.window);
  dom.window.addEventListener = (type, fn, opts) => {
    if (type === 'storage') addedStorageListeners.push(fn);
    return origAdd(type, fn, opts);
  };

  try {
    const pendingInit = initAccountsDomain();
    await Promise.resolve();
    assert.equal(typeof release, 'function', '已进入 storage.get 等待');

    disposeAccountsDomain();
    disposeAccountsDomain();
    release({});
    await pendingInit;

    assert.equal(addedStorageListeners.length, 0, 'dispose 后晚到的 await 回调不得再注册 storage 监听');

    // 宠物域在已 dispose 页面也不得再挂载监听
    disposePetsDomain();
    initPetsDomain();
    assert.equal(addedStorageListeners.length, 0, '宠物域 dispose 后 init 不新增 storage 监听');
  } finally {
    dom.window.addEventListener = origAdd;
    chromeObj.storage.local.get = origGet;
  }
});
