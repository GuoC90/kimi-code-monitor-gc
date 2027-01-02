// panel-app/http.js 单元测试：fetchWithTimeout 的超时中止与正常透传
// （direct.js 的 kap 轮询与 accounts.js 的 OAuth/额度请求共用这一个实现）。
import test from 'node:test';
import assert from 'node:assert/strict';

import { fetchWithTimeout } from '../src/panel-app/http.js';

function withFetchStub(impl, fn) {
  const saved = globalThis.fetch;
  globalThis.fetch = impl;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (saved === undefined) delete globalThis.fetch;
      else globalThis.fetch = saved;
    });
}

test('fetchWithTimeout：正常响应透传，请求带 AbortSignal', async () => {
  let seenSignal = null;
  await withFetchStub(async (url, options) => {
    seenSignal = options?.signal;
    return { ok: true, status: 200 };
  }, async () => {
    const res = await fetchWithTimeout('http://127.0.0.1:9/api/v1/oauth/usage');
    assert.equal(res.ok, true);
    assert.ok(seenSignal && typeof seenSignal.aborted === 'boolean', '请求应携带 AbortSignal');
    assert.equal(seenSignal.aborted, false, '正常完成不应触发中止');
  });
});

test('fetchWithTimeout：挂起的请求超时后被 abort（拒绝而非永远挂着）', async () => {
  await withFetchStub((url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('This operation was aborted')));
  }), async () => {
    const started = Date.now();
    await assert.rejects(() => fetchWithTimeout('http://127.0.0.1:9/slow', {}, 30), /abort/i);
    assert.ok(Date.now() - started < 5_000, '应在超时窗口内拒绝');
  });
});

test('fetchWithTimeout：fetch 自身拒绝时错误原样抛出', async () => {
  await withFetchStub(async () => {
    throw new TypeError('fetch failed');
  }, async () => {
    await assert.rejects(() => fetchWithTimeout('http://127.0.0.1:9/x', {}, 50), /fetch failed/);
  });
});
