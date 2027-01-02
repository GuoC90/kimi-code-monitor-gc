import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
const bootDom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000/' });
globalThis.window = bootDom.window;
globalThis.document = bootDom.window.document;
globalThis.location = bootDom.window.location;
globalThis.sessionStorage = bootDom.window.sessionStorage;
globalThis.localStorage = bootDom.window.localStorage;
Object.defineProperty(globalThis, 'navigator', { value: bootDom.window.navigator, configurable: true });
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
await import('../src/panel-app/shims.js');
const { startDirectMode, stopDirectMode, refreshExternalNow } = await import('../src/panel-app/direct.js');

test('stopDirectMode：在途请求在停止后完成，不新增 timer、不再 push、不重连 WS', async (t) => {
  const w = bootDom.window;
  const saved = {
    window: globalThis.window, document: globalThis.document, location: globalThis.location,
    sessionStorage: globalThis.sessionStorage, navigator: globalThis.navigator,
    WebSocket: globalThis.WebSocket, fetch: globalThis.fetch, __kcm: globalThis.__kcm,
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval
  };
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k]; else Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    }
    try { w.close(); } catch { /* ignore */ }
  });

  for (const [k, v] of Object.entries({ window: w, document: w.document, location: w.location, sessionStorage: w.sessionStorage, navigator: w.navigator })) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }

  const liveIntervals = new Set();
  const allTimeouts = new Set();
  let timeoutsCreated = 0;
  globalThis.setInterval = (fn, ms, ...rest) => {
    const id = saved.setInterval(fn, ms, ...rest);
    liveIntervals.add(id);
    return id;
  };
  t.after(() => {
    for (const id of liveIntervals) saved.clearInterval(id);
    for (const id of allTimeouts) saved.clearTimeout(id);
  });
  globalThis.clearInterval = (id) => {
    liveIntervals.delete(id);
    return saved.clearInterval(id);
  };
  globalThis.setTimeout = (fn, ms, ...rest) => {
    timeoutsCreated += 1;
    const id = saved.setTimeout(fn, ms, ...rest);
    allTimeouts.add(id);
    return id;
  };

  const sockets = [];
  globalThis.WebSocket = class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.closed = false; sockets.push(this); }
    send() {}
    close() { this.closed = true; this.readyState = 3; this.onclose?.({}); }
  };

  const deferreds = [];
  globalThis.fetch = (url, opts) => new Promise((resolve, reject) => {
    const d = { url: String(url), opts, resolve: (body) => resolve({ ok: true, status: 200, json: async () => body }) };
    deferreds.push(d);
    opts?.signal?.addEventListener?.('abort', () => reject(new Error('aborted')), { once: true });
  });

  const pushed = [];
  globalThis.__kcm = { push: (m) => { pushed.push(m); } };
  globalThis.__kcmKapOrigin = 'http://127.0.0.1:59999';

  startDirectMode();
  void refreshExternalNow();
  assert.ok(deferreds.length >= 1, '启动后确有在途 fetch 请求');

  stopDirectMode();
  const pushesAtStop = pushed.length;
  const timeoutsAtStop = timeoutsCreated;
  assert.equal(liveIntervals.size, 0, '停止瞬间 interval 应清零');

  // 在途请求在停止之后才陆续返回（模拟慢网络晚回包）
  for (const d of deferreds) {
    d.resolve({
      data: {
        quota: { usages: { fiveHour: { used_ratio: 0.5 } } },
        items: [{ id: 'deepseek', has_api_key: true }]
      }
    });
  }
  for (let i = 0; i < 20; i++) await Promise.resolve();

  assert.equal(liveIntervals.size, 0, '停止后仍无 interval');
  assert.equal(timeoutsCreated, timeoutsAtStop, '在途请求 finally 不得在停止后重排新 timeout');
  assert.equal(pushed.length, pushesAtStop, '停止后不得再向 __kcm.push 分发消息');
  assert.ok(sockets.every((s) => s.closed), '已建立的 WebSocket 均已关闭');
});
