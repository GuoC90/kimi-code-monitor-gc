import test from 'node:test';
import assert from 'node:assert/strict';
import { createFileState, ingestChunk } from '../src/usage-center/wire-ledger.js';
import { createUsageCenterController } from '../src/usage-center/controller.js';
import { createKapUsageSource } from '../src/usage-center/kap-source.js';

const T1 = new Date('2026-12-24T10:00:00').getTime();
const DAY = '2026-12-24';
const encoder = new TextEncoder();
const line = (value) => `${JSON.stringify(value)}\n`;

function stepLine(turnId, time = T1, { agentId = 'main', model = 'kimi/k3' } = {}) {
  return line({
    type: 'context.append_loop_event',
    agentId,
    time,
    event: { type: 'step.begin', turnId, step: 1, model, time }
  });
}

function usageLine(patch = {}) {
  return line({
    type: 'usage.record',
    agentId: 'main',
    model: 'kimi/k3',
    usageScope: 'turn',
    time: T1,
    usage: { inputOther: 10, inputCacheRead: 0, inputCacheCreation: 0, output: 5 },
    ...patch
  });
}

const subscriptionClassify = () => ({ kind: 'subscription', costNano: 0, pricedTokens: 0 });

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

test('audit：主文件内非主代理 turn/step 事件不得生成伪回合或劫持主代理 openStep/turnPrompt', () => {
  const state = createFileState();
  const text = stepLine(7, T1)
    + usageLine({ time: T1 + 100 })
    + line({ type: 'turn.ended', agentId: 'agent-1', turnId: 8, time: T1 + 200, reason: 'done' })
    + line({ type: 'turn.prompt', agentId: 'agent-1', turnId: 9, time: T1 + 250 })
    + stepLine(11, T1 + 300, { agentId: 'agent-1' })
    + usageLine({ time: T1 + 400, usage: { inputOther: 20, inputCacheRead: 0, inputCacheCreation: 0, output: 5 } })
    + line({ type: 'turn.ended', agentId: 'main', turnId: 7, time: T1 + 500, reason: 'done' });
  ingestChunk(state, text, { classifyUsage: subscriptionClassify });

  assert.deepEqual(state.summary.turnOrder, ['7'], '非主代理 turn.ended 不得生成伪回合抢走最新轮');
  assert.equal(state.summary.turns['8'], undefined);
  assert.equal(state.summary.turns['11'], undefined);
  assert.equal(state.summary.sessionMain.settledTurnCount, 1);
  assert.equal(state.summary.turns['7'].implicitClosed, false, '非主代理 turn.prompt 不得隐式关闭主代理轮');
  assert.equal(state.summary.turns['7'].reason, 'done');
  assert.deepEqual(state.summary.turns['7'].b, [30, 0, 0, 10], '非主代理 step.begin 不得劫持主代理 usage 归属');
  assert.equal(state.summary.context.lastTurnPromptAt, 0);
  assert.equal(state.openStep?.turnId, '7', '非主代理 step.begin 不得覆盖主代理 openStep');
});

test('audit：乱序更旧的主代理 usage 不得回退 lastRequestAt/lastCacheHitRatio/lastInputTokens 与步增基线', () => {
  const state = createFileState();
  ingestChunk(state, stepLine(2, T1)
    + usageLine({ time: T1 + 2000, usage: { inputOther: 100, inputCacheRead: 100, inputCacheCreation: 0, output: 5 } })
    + usageLine({ time: T1 + 1000, usage: { inputOther: 90, inputCacheRead: 10, inputCacheCreation: 0, output: 5 } }),
  { classifyUsage: subscriptionClassify });

  let ctx = state.summary.context;
  assert.equal(ctx.lastRequestAt, T1 + 2000, '更旧的 usage 不得把 lastRequestAt 指针拨回过去');
  assert.equal(ctx.lastCacheHitRatio, null, '新会话首条主请求不写命中率，更旧记录也不得补写为旧命中率');
  assert.equal(ctx.lastInputAt, T1 + 2000);
  assert.equal(ctx.lastInputTokens, 200);
  assert.equal(state.summary.daily[DAY].requests, 2, '乱序不影响日账累计');

  ingestChunk(state, usageLine({
    time: T1 + 3000,
    usage: { inputOther: 150, inputCacheRead: 100, inputCacheCreation: 0, output: 5 }
  }), { classifyUsage: subscriptionClassify });
  ctx = state.summary.context;
  assert.equal(ctx.lastRequestAt, T1 + 3000);
  assert.equal(ctx.lastCacheHitRatio, 100 / 250);
  assert.equal(ctx.lastInputAt, T1 + 3000);
  assert.equal(ctx.lastInputTokens, 250);
  assert.deepEqual(ctx.recentStepDeltas, [50], '步增基线不得被旧记录重置为 100');
  assert.deepEqual(ctx.turnInputDeltasAll, [50]);
});

function routeMaps(model, defaultModel, ratio) {
  return {
    modelMap: { [model]: { provider: 'ds', model: 'deepseek-v4-flash', maxContextSize: 256000 } },
    providerMap: { ds: { type: 'openai', base_url: 'https://api.deepseek.com' } },
    defaultModel,
    loopControl: { compaction_trigger_ratio: ratio }
  };
}

function makeControllerHarness(source, store) {
  return createUsageCenterController({
    source,
    store,
    timers: {
      setInterval: () => 1,
      clearInterval: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {}
    },
    now: () => 1000,
    nowMono: () => 0,
    yieldTurn: async () => {}
  });
}

test('audit：并发 reloadRouteMaps 时更晚发起的映射生效，旧响应后到不得覆盖', async () => {
  const pending = [];
  let initial = true;
  const source = {
    async fetchRouteMaps() {
      if (initial) {
        initial = false;
        return routeMaps('initmodel', 'init-default', 0.85);
      }
      return new Promise((resolve) => pending.push(resolve));
    },
    async listAllWirePaths() { return { files: [], failedDirs: 0 }; },
    async statWire() { return null; },
    async readRange() { return new Uint8Array(0); },
    async resolveSessionWirePath() { return null; }
  };
  const store = {
    async getOrCreateActivationAt() { return 1; },
    async loadAllFiles() { return []; },
    async putFiles() {},
    async deleteFiles() {},
    async clearAll() {},
    close() {}
  };
  const controller = makeControllerHarness(source, store);
  try {
    await controller.init();
    assert.equal(controller.getModelKind('initmodel'), 'priced');
    const first = controller.reloadRouteMaps();
    const second = controller.reloadRouteMaps();
    assert.equal(pending.length, 2);
    pending[1](routeMaps('newmodel', 'new-default', 0.8));
    await new Promise((resolve) => setTimeout(resolve, 0));
    pending[0](routeMaps('oldmodel', 'old-default', 0.5));
    await Promise.all([first, second]);

    assert.equal(controller.getModelKind('newmodel'), 'priced', '更晚发起的映射必须保持生效');
    assert.equal(controller.getModelKind('oldmodel'), 'unpriced', '旧响应不得覆盖新映射');
    assert.equal(controller.getDefaultModel(), 'new-default');
    assert.deepEqual(controller.getLoopControl(), { compaction_trigger_ratio: 0.8 });
  } finally {
    controller.destroy();
  }
});

function hangingBodyResponse(init) {
  return {
    ok: true,
    status: 206,
    headers: new Headers(),
    arrayBuffer() {
      return new Promise((resolve, reject) => {
        const signal = init.signal;
        const rejectAbort = () => reject(signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (signal.aborted) rejectAbort();
        else signal.addEventListener('abort', rejectAbort, { once: true });
      });
    }
  };
}

test('audit：kap 响应体读取阶段仍受超时与外部 abort 约束', async () => {
  const signals = [];
  const source = createKapUsageSource({
    baseUrl: 'http://127.0.0.1:12345',
    timeoutMs: 30,
    fetchImpl: async (url, init) => {
      signals.push(init.signal);
      return hangingBodyResponse(init);
    }
  });
  const timeoutResult = await Promise.race([
    source.readRange('/tmp/wire', 0, 8).then(() => 'resolved', (error) => error?.name || 'error'),
    new Promise((resolve) => setTimeout(() => resolve('hung'), 250))
  ]);
  assert.notEqual(timeoutResult, 'hung', '响应头返回后响应体挂起仍必须触发超时');
  assert.equal(timeoutResult, 'TimeoutError');
  assert.equal(signals[0].aborted, true);

  const abortSignals = [];
  const source2 = createKapUsageSource({
    baseUrl: 'http://127.0.0.1:12345',
    timeoutMs: 5000,
    fetchImpl: async (url, init) => {
      abortSignals.push(init.signal);
      return hangingBodyResponse(init);
    }
  });
  const external = new AbortController();
  const pendingRead = source2.readRange('/tmp/wire', 0, 8, external.signal);
  await new Promise((resolve) => setTimeout(resolve, 10));
  external.abort();
  const abortResult = await Promise.race([
    pendingRead.then(() => 'resolved', (error) => error?.name || 'error'),
    new Promise((resolve) => setTimeout(() => resolve('hung'), 200))
  ]);
  assert.notEqual(abortResult, 'hung', '响应头返回后外部 abort 仍必须中止读取');
  assert.equal(abortResult, 'AbortError');
  assert.equal(abortSignals[0].aborted, true);
});

test('audit：readRange 206 若带 Content-Range 必须与请求区间一致且合法', async () => {
  const full = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);
  let header = 'bytes 0-3/8';
  let body = full.slice(0, 4);
  const source = createKapUsageSource({
    baseUrl: 'http://127.0.0.1:12345',
    fetchImpl: async () => new Response(body, {
      status: 206,
      headers: { 'content-range': header }
    })
  });
  await assert.rejects(source.readRange('/tmp/wire', 2, 6), /Content-Range|区间|Range/i);

  header = 'bytes abc';
  await assert.rejects(source.readRange('/tmp/wire', 2, 6), /Content-Range|区间|Range/i);

  header = 'bytes 2-5/8';
  body = full.slice(2, 6);
  assert.deepEqual([...await source.readRange('/tmp/wire', 2, 6)], [2, 3, 4, 5]);

  const noHeader = createKapUsageSource({
    baseUrl: 'http://127.0.0.1:12345',
    fetchImpl: async () => new Response(full.slice(2, 6), { status: 206 })
  });
  assert.deepEqual([...await noHeader.readRange('/tmp/wire', 2, 6)], [2, 3, 4, 5], '无 Content-Range 保持既有兼容');
});

function createMemorySource(meta, text) {
  const bytes = new Map([[meta.path, encoder.encode(text)]]);
  const metas = new Map([[meta.fileKey, { ...meta }]]);
  const calls = { read: 0 };
  return {
    metas,
    bytes,
    calls,
    async fetchRouteMaps() { return { modelMap: {}, providerMap: {} }; },
    async listAllWirePaths() { return { files: [...metas.values()].map(clone), failedDirs: 0 }; },
    async resolveSessionWirePath() { return null; },
    async statWire(path) {
      const content = bytes.get(path);
      return content ? { size: content.length, mtimeMs: 123 } : null;
    },
    async readRange(path, start, end) {
      calls.read += 1;
      const content = bytes.get(path);
      if (!content) throw new Error('missing');
      if (content.length < end) throw new Error('Range 响应不完整');
      return content.slice(start, end);
    },
    remove(target) {
      bytes.delete(target.path);
      metas.delete(target.fileKey);
    }
  };
}

test('audit：store 写入/删除失败后下次刷新重试，不丢失内存游标对应的持久化状态', async () => {
  const meta = {
    path: '/sessions/ws/session_audit/agents/main/wire.jsonl',
    fileKey: 'ws/session_audit/agents/main/wire.jsonl',
    sessionId: 'session_audit',
    agentName: 'main',
    isMain: true,
    cwdName: 'audit-project'
  };
  const source = createMemorySource(meta, stepLine(1, T1) + usageLine({ time: T1 + 10 }));
  const files = new Map();
  let failPuts = 1;
  let failDeletes = 1;
  const store = {
    get files() { return files; },
    async getOrCreateActivationAt() { return 1000; },
    async loadAllFiles() { return [...files.values()].map(clone); },
    async putFiles(records) {
      if (failPuts > 0) {
        failPuts -= 1;
        throw new Error('transaction abort');
      }
      for (const record of records) files.set(record.fileKey, clone(record));
    },
    async deleteFiles(keys) {
      if (failDeletes > 0) {
        failDeletes -= 1;
        throw new Error('transaction abort');
      }
      for (const key of keys) files.delete(key);
    },
    async clearAll() { files.clear(); },
    close() {}
  };
  const controller = makeControllerHarness(source, store);
  try {
    const first = await controller.refreshDashboard({ discoverNew: true });
    assert.equal(first.status, 'partial', '写入失败应标记 partial');
    assert.equal(files.size, 0);

    const readsAfterFirst = source.calls.read;
    const second = await controller.refreshDashboard({ discoverNew: false });
    assert.equal(second.status, 'ready');
    assert.equal(files.size, 1, '文件无变化跳过重读时仍须重试落盘');
    assert.equal(source.calls.read, readsAfterFirst);
    const persisted = [...files.values()][0];
    assert.equal(persisted.state.offset, encoder.encode(stepLine(1, T1) + usageLine({ time: T1 + 10 })).length);

    source.remove(meta);
    const third = await controller.refreshDashboard({ discoverNew: false });
    assert.equal(third.status, 'partial', '删除失败应标记 partial');
    assert.equal(files.size, 1);

    const fourth = await controller.refreshDashboard({ discoverNew: false });
    assert.equal(fourth.status, 'ready');
    assert.equal(files.size, 0, '文件 404 后的删除失败须在下次刷新重试');
  } finally {
    controller.destroy();
  }
});
