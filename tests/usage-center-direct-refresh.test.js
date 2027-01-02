import test from 'node:test';
import assert from 'node:assert/strict';

test('refreshExternalNow 复用单一定时器链与单在途请求，隐藏 external 模块时手动刷新仍生效', async () => {
  const orig = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    fetch: globalThis.fetch,
    WebSocket: globalThis.WebSocket,
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    kcm: globalThis.__kcm,
    kapOrigin: globalThis.__kcmKapOrigin,
    ResizeObserver: globalThis.ResizeObserver,
    chrome: globalThis.chrome
  };

  let nextId = 1;
  const timeouts = new Map();
  const pushed = [];
  let balanceCalls = 0;
  let slowBalance = null;

  try {
    globalThis.setTimeout = (fn, ms) => {
      const id = nextId++;
      timeouts.set(id, { fn, ms, cleared: false });
      return id;
    };
    globalThis.clearTimeout = (id) => {
      const item = timeouts.get(id);
      if (item) item.cleared = true;
    };
    globalThis.setInterval = () => nextId++;
    globalThis.clearInterval = () => {};

    globalThis.window = { __kcmKapOrigin: 'http://127.0.0.1:56189', addEventListener() {} };
    globalThis.location = { pathname: '/sessions/session_a' };
    globalThis.document = { addEventListener() {}, hidden: false };
    globalThis.WebSocket = class { close() {} send() {} };
    globalThis.__kcm = { push: (msg) => pushed.push(msg) };
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    globalThis.chrome = globalThis.chrome || { runtime: { getURL: (v) => String(v) } };

    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/api/v1/providers?') || u.endsWith('/api/v1/providers')) {
        return { ok: true, status: 200, json: async () => ({ data: { items: [{ id: 'DeepSeek', type: 'openai', base_url: 'https://api.deepseek.com', has_api_key: true }] } }) };
      }
      if (u.includes('/api/v1/providers/')) {
        return { ok: true, status: 200, json: async () => ({ data: { api_key: 'sk-test-fake-key-9999' } }) };
      }
      if (u.includes('api.deepseek.com/user/balance')) {
        balanceCalls += 1;
        if (slowBalance) {
          const pending = slowBalance;
          slowBalance = null;
          return { ok: true, status: 200, json: () => pending };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ balance_infos: [{ currency: 'CNY', total_balance: '99.5', granted_balance: '10', topped_up_balance: '89.5' }] })
        };
      }
      throw new Error('unexpected fetch ' + u);
    };

    const { panel } = await import('../src/content/panel-state.js');
    panel.widgetConfig.modules.external = { ...(panel.widgetConfig.modules.external || {}), show: 'full' };

    const { startDirectMode, refreshExternalNow } = await import('../src/panel-app/direct.js');
    startDirectMode();

    const activeLongTimers = () => [...timeouts.values()].filter((t) => !t.cleared && t.ms === 60_000);
    assert.equal(activeLongTimers().length, 0, '初始 5s 首次延迟，尚无 60s 周期 timer');

    await refreshExternalNow();
    assert.equal(balanceCalls, 1, '手动刷新执行一次真实余额抓取');
    assert.equal(activeLongTimers().length, 1, '手动刷新后只有 1 条 60s 待触发定时器');

    const extMsg = [...pushed].reverse().find((m) => m.type === 'external');
    assert.ok(extMsg, '外部账户结果已推入 __kcm.push');
    assert.equal(extMsg.providers[0].provider, 'deepseek');
    assert.equal(extMsg.providers[0].total, 99.5);
    assert.equal(extMsg.providers[0].paid, 89.5);

    await refreshExternalNow();
    await refreshExternalNow();
    assert.equal(balanceCalls, 3);
    assert.equal(activeLongTimers().length, 1, '连续手动刷新不会叠加多条 60s 定时器链');

    // 在途单飞复用：慢请求未回来时连点两次只发一次余额请求
    let releaseSlow;
    slowBalance = new Promise((resolve) => { releaseSlow = resolve; });
    const beforeSlow = balanceCalls;
    const p1 = refreshExternalNow();
    const p2 = refreshExternalNow();
    assert.equal(p1, p2, '并发手动刷新返回同一在途 Promise');
    releaseSlow({ balance_infos: [{ currency: 'CNY', total_balance: '100.1', granted_balance: '10', topped_up_balance: '90.1' }] });
    await Promise.all([p1, p2]);
    assert.equal(balanceCalls, beforeSlow + 1, '在途期间第二次手动刷新不重复发请求');
    assert.equal(activeLongTimers().length, 1);

    // external 模块被用户隐藏时周期轮询跳过，手动刷新仍应抓取一次
    panel.widgetConfig.modules.external.show = 'hidden';
    await refreshExternalNow();
    assert.equal(balanceCalls, beforeSlow + 2, '隐藏模块时手动 force 刷新仍执行一次');
    assert.equal(activeLongTimers().length, 1);

    // 隐藏状态下手动定时器 tick 不发起外部抓取
    const timerToRun = activeLongTimers()[0];
    timerToRun.cleared = true;
    timerToRun.fn();
    await new Promise((resolve) => orig.setTimeout(resolve, 20));
    assert.equal(balanceCalls, beforeSlow + 2, '隐藏模块时周期触发不抓外部接口');
    assert.equal(activeLongTimers().length, 1, '隐藏跳过后仍只维持一条周期链');
  } finally {
    globalThis.setTimeout = orig.setTimeout;
    globalThis.clearTimeout = orig.clearTimeout;
    globalThis.setInterval = orig.setInterval;
    globalThis.clearInterval = orig.clearInterval;
    globalThis.fetch = orig.fetch;
    globalThis.WebSocket = orig.WebSocket;
    if (orig.window === undefined) delete globalThis.window; else globalThis.window = orig.window;
    if (orig.document === undefined) delete globalThis.document; else globalThis.document = orig.document;
    if (orig.location === undefined) delete globalThis.location; else globalThis.location = orig.location;
    if (orig.kcm === undefined) delete globalThis.__kcm; else globalThis.__kcm = orig.kcm;
    if (orig.ResizeObserver === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = orig.ResizeObserver;
    if (orig.chrome === undefined) delete globalThis.chrome; else globalThis.chrome = orig.chrome;
  }
});
