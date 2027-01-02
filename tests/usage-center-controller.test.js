import test from 'node:test';
import assert from 'node:assert/strict';
import { createUsageCenterController } from '../src/usage-center/controller.js';

const encoder = new TextEncoder();
const TIME = new Date(2026, 11, 24, 12, 0, 0).getTime();
const MERGE = {
  fromDay: '2026-12-24', toDay: '2026-12-24',
  prevFromDay: '2026-12-23', prevToDay: '2026-12-23', todayKey: '2026-12-24'
};

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function createStore() {
  const files = new Map();
  let activationAt = 0;
  const putBatches = [];
  const deleted = [];
  let clearCount = 0;
  let closeCount = 0;
  return {
    putBatches,
    deleted,
    get clearCount() { return clearCount; },
    get closeCount() { return closeCount; },
    async getOrCreateActivationAt() {
      if (!activationAt) activationAt = 1000;
      return activationAt;
    },
    async loadAllFiles() { return [...files.values()].map(clone); },
    async putFiles(records) {
      putBatches.push(clone(records));
      for (const record of records) files.set(record.fileKey, clone(record));
    },
    async deleteFiles(keys) {
      deleted.push(...keys);
      for (const key of keys) files.delete(key);
    },
    async clearAll() { clearCount += 1; files.clear(); },
    close() { closeCount += 1; }
  };
}

function metaFor(index = 0) {
  return {
    path: `/sessions/ws/session_${index}/agents/main/wire.jsonl`,
    fileKey: `ws/session_${index}/agents/main/wire.jsonl`,
    sessionId: `session_${index}`,
    agentName: 'main',
    isMain: true,
    cwdName: `project-${index}`
  };
}

function createSource(initial = []) {
  const bytes = new Map();
  const metas = new Map();
  for (const [meta, text] of initial) {
    metas.set(meta.fileKey, { ...meta });
    bytes.set(meta.path, typeof text === 'string' ? encoder.encode(text) : new Uint8Array(text));
  }
  const calls = { stat: 0, read: 0, list: 0, resolve: 0, routes: 0 };
  let activeStat = 0;
  let peakStat = 0;
  let statDelayMs = 0;
  let readGate = null;
  const source = {
    calls,
    metas,
    bytes,
    failRead: false,
    failRoutes: false,
    failedDirs: 0,
    routeMaps: {
      modelMap: {
        fast: { provider: 'ds', model: 'deepseek-v4-flash', maxContextSize: 256000 }
      },
      providerMap: { ds: { type: 'openai', base_url: 'https://api.deepseek.com' } }
    },
    mtimeMs: 1234,
    setMtime(ms) { source.mtimeMs = ms; },
    setText(meta, text) {
      metas.set(meta.fileKey, { ...meta });
      bytes.set(meta.path, typeof text === 'string' ? encoder.encode(text) : new Uint8Array(text));
    },
    append(meta, text) {
      const old = bytes.get(meta.path) || new Uint8Array(0);
      const suffix = encoder.encode(text);
      const next = new Uint8Array(old.length + suffix.length);
      next.set(old);
      next.set(suffix, old.length);
      bytes.set(meta.path, next);
    },
    remove(meta) { bytes.delete(meta.path); },
    setStatDelay(ms) { statDelayMs = ms; },
    get peakStat() { return peakStat; },
    holdReads() {
      const pending = [];
      readGate = { pending };
      return pending;
    },
    releaseReads() {
      if (!readGate) return;
      for (const item of readGate.pending.splice(0)) item.release();
      readGate = null;
    },
    async fetchRouteMaps() {
      calls.routes += 1;
      if (source.failRoutes) throw new Error('HTTP 401');
      return clone(source.routeMaps);
    },
    async listAllWirePaths() {
      calls.list += 1;
      return { files: [...metas.values()].map(clone), failedDirs: source.failedDirs };
    },
    async resolveSessionWirePath(sessionId, agentName = 'main') {
      calls.resolve += 1;
      return [...metas.values()].find(item => item.sessionId === sessionId && item.agentName === agentName) || null;
    },
    async statWire(path, signal) {
      calls.stat += 1;
      activeStat += 1;
      peakStat = Math.max(peakStat, activeStat);
      try {
        if (statDelayMs) await new Promise(resolve => setTimeout(resolve, statDelayMs));
        if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        const content = bytes.get(path);
        if (!content) return null;
        return { size: content.length, mtimeMs: source.mtimeMs };
      } finally {
        activeStat -= 1;
      }
    },
    async readRange(path, start, end, signal) {
      calls.read += 1;
      if (source.failRead) throw new Error('HTTP 500');
      if (readGate) {
        await new Promise((resolve, reject) => {
          const release = () => resolve();
          readGate.pending.push({ release, reject });
          signal?.addEventListener('abort', () => reject(signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
        });
      }
      if (signal?.aborted) throw signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' });
      const content = bytes.get(path);
      if (!content || content.length < end) throw new Error('Range 响应不完整');
      return content.slice(start, end);
    }
  };
  return source;
}

function createTimers() {
  let nextId = 1;
  const intervals = new Map();
  const timeouts = new Map();
  return {
    intervals,
    timeouts,
    setInterval(fn) { const id = nextId++; intervals.set(id, fn); return id; },
    clearInterval(id) { intervals.delete(id); },
    setTimeout(fn) { const id = nextId++; timeouts.set(id, fn); return id; },
    clearTimeout(id) { timeouts.delete(id); },
    fireIntervals() { for (const fn of [...intervals.values()]) fn(); },
    fireLatestInterval() { [...intervals.values()].at(-1)?.(); },
    fireTimeouts() {
      const pending = [...timeouts.values()];
      timeouts.clear();
      for (const fn of pending) fn();
    }
  };
}

function makeController(source, store = createStore(), options = {}) {
  const timers = options.timers || createTimers();
  let clock = options.clock || TIME;
  const changes = [];
  const controller = createUsageCenterController({
    source,
    store,
    timers,
    now: () => clock,
    nowMono: () => clock,
    yieldTurn: async () => {},
    onChange: snapshot => changes.push(snapshot),
    ...options,
    timers,
    now: () => clock
  });
  return {
    controller, store, timers, changes,
    setClock(value) { clock = value; },
    getClock() { return clock; }
  };
}

function usageLine({ turnId = 1, time = TIME, buckets = [100, 200, 0, 30], scope = 'turn', model = 'fast' } = {}) {
  return JSON.stringify({
    type: 'usage.record', time, turnId, usageScope: scope, model,
    usage: { inputOther: buckets[0], inputCacheRead: buckets[1], inputCacheCreation: buckets[2], output: buckets[3] }
  });
}

function wireWithUsage(overrides = {}) {
  const usage = usageLine(overrides);
  const obj = JSON.parse(usage);
  return [
    JSON.stringify({ type: 'config.update', modelAlias: 'fast', time: TIME - 30 }),
    JSON.stringify({ type: 'turn.prompt', turnId: 1, text: '中文正文不应进入统计字段', time: TIME - 20 }),
    JSON.stringify({ type: 'context.append_loop_event', event: { type: 'step.begin', turnId: 1, step: 0, model: 'fast', time: TIME - 10 } }),
    usage,
    JSON.stringify({ type: 'turn.ended', turnId: 1, time: obj.time + 10 })
  ].join('\n') + '\n';
}

async function flushMicrotasks() {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

async function waitFor(predicate) {
  for (let index = 0; index < 100; index += 1) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw new Error('等待条件超时');
}

test('半行追加后只消费完整行，增量结果与全新全扫 deepEqual', async () => {
  const meta = metaFor();
  const initial = wireWithUsage();
  const source = createSource([[meta, initial]]);
  const { controller, changes } = makeController(source);
  await controller.refreshDashboard({ discoverNew: true });
  assert.equal(changes.at(-1).status, 'ready');
  let merged = controller.getMerged(MERGE);
  assert.deepEqual(merged.rangeKpis.b, [100, 200, 0, 30]);
  assert.equal(merged.rangeKpis.requests, 1);
  assert.equal(controller.getMainSummaryForSession('0').sessionMain.settledTurnCount, 1);
  assert.equal(controller.getRecords()[0].state.offset, encoder.encode(initial).length);

  const second = usageLine({ turnId: 2, buckets: [10, 20, 0, 3], time: TIME + 100 });
  source.append(meta, second.slice(0, Math.floor(second.length / 2)));
  const readsBeforeHalf = source.calls.read;
  await controller.refreshDashboard();
  assert.deepEqual(controller.getMerged(MERGE), merged);
  assert.equal(source.calls.read, readsBeforeHalf + 1);

  const third = usageLine({ turnId: 3, buckets: [1, 2, 0, 4], time: TIME + 200 });
  source.append(meta, second.slice(Math.floor(second.length / 2)) + '\n' + third + '\n');
  await controller.refreshDashboard();
  merged = controller.getMerged(MERGE);
  assert.deepEqual(merged.rangeKpis.b, [111, 222, 0, 37]);
  assert.equal(merged.rangeKpis.requests, 3);

  const freshSource = createSource([[meta, source.bytes.get(meta.path)]]);
  const fresh = makeController(freshSource).controller;
  await fresh.refreshDashboard({ discoverNew: true });
  assert.deepEqual(controller.getMerged(MERGE), fresh.getMerged(MERGE));
  assert.deepEqual(controller.getRecords()[0].state, fresh.getRecords()[0].state);
  controller.destroy();
  fresh.destroy();
});

test('同文件并发 tail 与 dashboard 通过串行锁只计一次', async () => {
  const meta = metaFor(7);
  const source = createSource([[meta, wireWithUsage()]]);
  const { controller } = makeController(source);
  await Promise.all([
    controller.refreshActiveSession('session_7'),
    controller.refreshActiveSession('7'),
    controller.refreshActiveSession('session_7')
  ]);
  const once = controller.getRecords()[0];
  assert.deepEqual(once.state.summary.sessionMain.totalB, [100, 200, 0, 30]);
  assert.equal(once.state.summary.sessionMain.settledTurnCount, 1);
  assert.equal(once.state.summary.daily['2026-12-24'].requests, 1);

  source.append(meta, usageLine({ turnId: 2, buckets: [5, 6, 0, 7] }) + '\n');
  await Promise.all([
    controller.refreshDashboard(),
    controller.refreshActiveSession('session_7')
  ]);
  assert.equal(controller.getRecords()[0].state.summary.daily['2026-12-24'].requests, 2);
  assert.deepEqual(controller.getRecords()[0].state.summary.daily['2026-12-24'].b, [105, 206, 0, 37]);
  controller.destroy();
});

test('截断变小会重置状态，结果等于对替换内容全新全扫', async () => {
  const meta = metaFor();
  const source = createSource([[meta, wireWithUsage({ buckets: [1000, 2000, 0, 300] })]]);
  const { controller } = makeController(source);
  await controller.refreshDashboard({ discoverNew: true });
  const replacement = wireWithUsage({ buckets: [2, 3, 0, 4], time: TIME + 1000 });
  source.setText(meta, replacement);
  await controller.refreshDashboard();
  const freshSource = createSource([[meta, replacement]]);
  const fresh = makeController(freshSource).controller;
  await fresh.refreshDashboard({ discoverNew: true });
  assert.deepEqual(controller.getMerged(MERGE), fresh.getMerged(MERGE));
  assert.deepEqual(controller.getRecords()[0].state.summary, fresh.getRecords()[0].state.summary);
  controller.destroy();
  fresh.destroy();
});

test('无字节变化时第二次刷新只 HEAD，不重读也不写 store', async () => {
  const meta = metaFor();
  const source = createSource([[meta, wireWithUsage()]]);
  const { controller, store } = makeController(source);
  await controller.refreshDashboard({ discoverNew: true });
  const reads = source.calls.read;
  const writes = store.putBatches.length;
  await controller.refreshDashboard();
  assert.equal(source.calls.read, reads);
  assert.equal(store.putBatches.length, writes);
  controller.destroy();
});

test('destroy 后在途旧结果不落盘、不写内存且不再 onChange', async () => {
  const meta = metaFor();
  const source = createSource([[meta, wireWithUsage()]]);
  const pending = source.holdReads();
  const { controller, store, changes } = makeController(source);
  const run = controller.refreshDashboard({ discoverNew: true });
  await waitFor(() => pending.length === 1);
  controller.destroy();
  const writes = store.putBatches.length;
  const emitted = changes.length;
  source.releaseReads();
  await run;
  assert.equal(store.putBatches.length, writes);
  assert.equal(store.putBatches.length, 0);
  assert.equal(changes.length, emitted);
  assert.equal(controller.getRecords().length, 0);
  assert.equal(controller.getStats().destroyed, true);
  assert.equal(controller.getStats().activeIntervals, 0);
  assert.equal(controller.getStats().activeTimers, 0);
  controller.destroy();
});

test('循环启停精确清理 interval/timeout，空闲 tail 自动停止并可被活动唤醒', async () => {
  const meta = metaFor(9);
  const source = createSource([[meta, wireWithUsage()]]);
  const harness = makeController(source);
  const { controller, timers } = harness;
  controller.setActiveSession('session_9');
  controller.startDashboardLoop();
  controller.startTailLoop();
  controller.notifyActivity('session_9');
  assert.equal(controller.getStats().activeIntervals, 2);
  timers.fireTimeouts();
  await flushMicrotasks();
  await waitFor(() => source.calls.stat >= 1);
  const activeReads = source.calls.stat;

  harness.setClock(TIME + 301_000);
  timers.fireLatestInterval();
  timers.fireLatestInterval();
  await flushMicrotasks();
  assert.equal(source.calls.stat, activeReads);

  controller.notifyActivity('session_9');
  timers.fireTimeouts();
  await flushMicrotasks();
  timers.fireLatestInterval();
  await waitFor(() => source.calls.stat > activeReads);
  controller.stopDashboardLoop();
  controller.stopTailLoop();
  assert.deepEqual(controller.getStats(), {
    activeIntervals: 0,
    activeTimers: 0,
    isDashboardLoopRunning: false,
    isTailLoopRunning: false,
    destroyed: false,
    status: controller.getSnapshot().status
  });
  const stopped = source.calls.stat;
  timers.fireIntervals();
  timers.fireTimeouts();
  assert.equal(source.calls.stat, stopped);
  controller.destroy();
});

test('页面不可见时 dashboard 与 tail interval 都不发请求', async () => {
  const meta = metaFor();
  const source = createSource([[meta, wireWithUsage()]]);
  let visible = false;
  const { controller, timers } = makeController(source, createStore(), { isVisible: () => visible });
  controller.setActiveSession('session_0');
  controller.notifyActivity('session_0');
  controller.startDashboardLoop();
  controller.startTailLoop();
  timers.fireIntervals();
  timers.fireTimeouts();
  await flushMicrotasks();
  assert.equal(source.calls.stat, 0);
  assert.equal(source.calls.list, 0);
  controller.destroy();
});

test('读取失败标 partial 并保留旧数据，404 文件则正确移除', async () => {
  const meta = metaFor();
  const source = createSource([[meta, wireWithUsage()]]);
  const { controller } = makeController(source);
  await controller.refreshDashboard({ discoverNew: true });
  const before = controller.getMerged(MERGE);
  source.append(meta, usageLine({ turnId: 2 }) + '\n');
  source.failRead = true;
  const partial = await controller.refreshDashboard();
  assert.equal(partial.status, 'partial');
  assert.deepEqual(controller.getMerged(MERGE), before);
  source.failRead = false;
  source.remove(meta);
  const ready = await controller.refreshDashboard();
  assert.equal(ready.status, 'ready');
  assert.equal(controller.getRecords().length, 0);
  assert.equal(controller.getMerged(MERGE).rangeKpis.requests, 0);
  controller.destroy();
});

test('rebuildIndex 清派生缓存并重新发现，activationAt 保持不变', async () => {
  const meta = metaFor();
  const source = createSource([[meta, wireWithUsage()]]);
  const { controller, store } = makeController(source);
  await controller.refreshDashboard({ discoverNew: true });
  const activationAt = controller.getActivationAt();
  await controller.rebuildIndex();
  assert.equal(store.clearCount, 1);
  assert.equal(controller.getActivationAt(), activationAt);
  assert.equal(controller.getRecords().length, 1);
  assert.equal(source.calls.list, 2);
  controller.destroy();
});

test('worker 池峰值不超过 concurrency，批量落盘次数远小于文件数', async () => {
  const initial = Array.from({ length: 24 }, (_, index) => [metaFor(index), wireWithUsage({ time: TIME + index })]);
  const source = createSource(initial);
  source.setStatDelay(3);
  const { controller, store } = makeController(source, createStore(), { concurrency: 3 });
  await controller.refreshDashboard({ discoverNew: true });
  assert.ok(source.peakStat <= 3, `峰值 ${source.peakStat}`);
  assert.ok(store.putBatches.length <= 3, `写批次数 ${store.putBatches.length}`);
  assert.equal(store.putBatches.flat().length, 24);
  controller.destroy();
});

test('路由地图失败不阻断账本，成功时提供 maxContextSize', async () => {
  const meta = metaFor();
  const source = createSource([[meta, wireWithUsage()]]);
  const { controller } = makeController(source);
  await controller.init();
  assert.equal(controller.getSnapshot().routeMapsReady, true);
  assert.equal(controller.getMaxContextSize('fast'), 256000);
  assert.equal(controller.getMaxContextSize(''), null);
  controller.destroy();

  const failedSource = createSource([[metaFor(1), wireWithUsage()]]);
  failedSource.failRoutes = true;
  const fallback = makeController(failedSource).controller;
  const snapshot = await fallback.refreshDashboard({ discoverNew: true });
  assert.equal(snapshot.routeMapsReady, false);
  assert.equal(fallback.getMerged(MERGE).rangeKpis.totalTokens, 330);
  assert.equal(fallback.getMerged(MERGE).todayDeepseek.costNano, 0);
  fallback.destroy();
});

test('controller：同尺寸替换但 mtime 变化时必须重扫且与全新全扫深等，下一轮不再重复 GET', async () => {
  const meta = metaFor(77);
  const makeLine = (inputOther) => JSON.stringify({
    type: 'usage.record', time: TIME, model: 'fast', usageScope: 'turn',
    usage: { inputOther, inputCacheRead: 5, inputCacheCreation: 0, output: 2 }
  }) + '\n';
  const textA = makeLine(10);
  const textB = makeLine(77);
  assert.equal(Buffer.byteLength(textA), Buffer.byteLength(textB), '构造严格同字节长度的两个版本');

  const source = createSource([[meta, textA]]);
  const store = createStore();
  const { controller: ctrl } = makeController(source, store, { timers: createTimers() });
  await ctrl.init();
  await ctrl.refreshDashboard({ discoverNew: true });
  const firstTokens = ctrl.getMerged(MERGE).rangeKpis.totalTokens;
  assert.ok(firstTokens > 0);

  source.setText(meta, textB);
  source.setMtime(56789);
  await ctrl.refreshDashboard({ discoverNew: false });

  const freshSource = createSource([[meta, textB]]);
  freshSource.setMtime(56789);
  const { controller: freshCtrl } = makeController(freshSource, createStore(), { timers: createTimers() });
  await freshCtrl.init();
  await freshCtrl.refreshDashboard({ discoverNew: true });

  assert.deepEqual(ctrl.getMerged(MERGE), freshCtrl.getMerged(MERGE), '同尺寸 mtime 变化后结果必须等于全新全扫');
  const readsAfterRewrite = source.calls.read;
  await ctrl.refreshDashboard({ discoverNew: false });
  assert.equal(source.calls.read, readsAfterRewrite, 'mtime 已提交后下一轮无变化不再重读');
  ctrl.destroy();
  freshCtrl.destroy();
});

test('controller：首次部分会话读取失败时 getMerged 的 Top 5 计数体现失败会话', async () => {
  const m1 = metaFor(101);
  const m2 = metaFor(102);
  const line = (out) => JSON.stringify({ type: 'usage.record', time: TIME, model: 'fast', usageScope: 'turn', usage: { inputOther: 10, inputCacheRead: 5, inputCacheCreation: 0, output: out } }) + '\n';
  const source = createSource([[m1, line(20)], [m2, line(30)]]);
  const store = createStore();
  const { controller: ctrl } = makeController(source, store, { timers: createTimers() });
  await ctrl.init();
  await ctrl.refreshDashboard({ discoverNew: true });
  assert.equal(ctrl.getMerged(MERGE).topSessions.readSessions, 2);

  // 第二轮新增两个会话但让它们读失败，使发现会话 4 个、成功摘要仍 2 个
  const m3 = metaFor(103);
  const m4 = metaFor(104);
  source.setText(m3, line(40));
  source.setText(m4, line(50));
  source.failRead = true;
  await ctrl.refreshDashboard({ discoverNew: true });

  const merged = ctrl.getMerged(MERGE);
  assert.equal(merged.topSessions.totalSessions, 4, 'totalSessions 应包含本轮新发现但读取失败的会话');
  assert.equal(merged.topSessions.readSessions, 2, 'readSessions 是成功有摘要的会话数');
  assert.ok(merged.topSessions.excludedCount >= 2, '未计入计数包含失败会话');
  assert.equal(merged.topSessions.totalSessions - merged.topSessions.readSessions, 2);
  ctrl.destroy();
});

test('controller：上次停在半行后等长替换、或缩小但仍大于旧游标时均重置本文件状态', async () => {
  const makeFullLine = (inputOther, padLen = 0) => JSON.stringify({
    type: 'usage.record', time: TIME, model: 'fast', usageScope: 'turn',
    note: 'x'.repeat(padLen),
    usage: { inputOther, inputCacheRead: 5, inputCacheCreation: 0, output: 2 }
  }) + '\n';

  // Case A：完整行 line1A + ASCII 半行 tailA；替换为等长、以换行结尾且内容不同的 lineB
  const line1A = makeFullLine(10, 20);
  const L1 = Buffer.byteLength(line1A);
  const buildLineB = (n) => JSON.stringify({
    type: 'usage.record', time: TIME, model: 'fast', usageScope: 'turn',
    usage: { inputOther: 99, inputCacheRead: 0, inputCacheCreation: 0, output: 3 },
    filler: 'y'.repeat(n)
  }) + '\n';
  const textB = buildLineB(260);
  const targetSize = Buffer.byteLength(textB);
  const tailLen = targetSize - L1;
  assert.ok(tailLen >= 30, 'Case A 尾部半行长度充足');
  const tailA = ('{"type":"content.part","pad":"' + 'a'.repeat(tailLen)).slice(0, tailLen);
  const textA = line1A + tailA;
  assert.equal(Buffer.byteLength(textA), targetSize, 'Case A 严格等长');
  const rawB = new TextEncoder().encode(textB);

  {
    const meta = metaFor(201);
    const source = createSource([[meta, textA]]);
    source.setMtime(1000);
    const { controller: ctrl } = makeController(source, createStore(), { timers: createTimers() });
    await ctrl.init();
    await ctrl.refreshDashboard({ discoverNew: true });
    const recBefore = ctrl.getRecords().find((r) => r.fileKey === meta.fileKey);
    assert.equal(recBefore.state.offset, L1, '前置条件：游标停在半行前');
    assert.equal(recBefore.size, targetSize);

    source.setText(meta, rawB);
    source.setMtime(2000);
    await ctrl.refreshDashboard({ discoverNew: false });

    const freshSource = createSource([[meta, rawB]]);
    freshSource.setMtime(2000);
    const { controller: freshCtrl } = makeController(freshSource, createStore(), { timers: createTimers() });
    await freshCtrl.init();
    await freshCtrl.refreshDashboard({ discoverNew: true });
    assert.deepEqual(ctrl.getMerged(MERGE), freshCtrl.getMerged(MERGE), 'Case A 半行后等长替换必须与全扫一致');
    ctrl.destroy();
    freshCtrl.destroy();
  }

  // Case B：旧物理大小 L1+200，游标在 L1；新物理大小 L1+100（大于旧游标但小于旧物理大小）
  {
    const meta = metaFor(202);
    const line1B = makeFullLine(11, 30);
    const lb1 = Buffer.byteLength(line1B);
    const oldText = line1B + 'a'.repeat(200); // 纯 ASCII 半行尾部 200B
    const oldSize = lb1 + 200;
    const newSize = lb1 + 100; // > 游标 lb1 且 < 旧物理大小 oldSize
    const newText = makeFullLine(88, 5).slice(0, Math.min(newSize, 120)).padEnd(newSize, 'b').slice(0, newSize);
    assert.equal(Buffer.byteLength(newText), newSize);

    const source = createSource([[meta, oldText]]);
    source.setMtime(3000);
    const { controller: ctrl } = makeController(source, createStore(), { timers: createTimers() });
    await ctrl.init();
    await ctrl.refreshDashboard({ discoverNew: true });
    const recBefore = ctrl.getRecords().find((r) => r.fileKey === meta.fileKey);
    assert.equal(recBefore.state.offset, lb1);
    assert.equal(recBefore.size, oldSize);
    assert.ok(newSize > recBefore.state.offset && newSize < oldSize);

    source.setText(meta, newText);
    source.setMtime(4000);
    await ctrl.refreshDashboard({ discoverNew: false });

    const freshSource = createSource([[meta, newText]]);
    freshSource.setMtime(4000);
    const { controller: freshCtrl } = makeController(freshSource, createStore(), { timers: createTimers() });
    await freshCtrl.init();
    await freshCtrl.refreshDashboard({ discoverNew: true });
    assert.deepEqual(ctrl.getMerged(MERGE), freshCtrl.getMerged(MERGE), 'Case B 缩小但大于旧游标也必须全扫等价');
    ctrl.destroy();
    freshCtrl.destroy();
  }
});

test('controller：会话文件 404 删除后从 Top 5 totalSessions/failedSessions 移除，不留幽灵失败计数', async () => {
  const m1 = metaFor(301);
  const m2 = metaFor(302);
  const m3 = metaFor(303);
  const line = (out) => JSON.stringify({ type: 'usage.record', time: TIME, model: 'fast', usageScope: 'turn', usage: { inputOther: 10, inputCacheRead: 5, inputCacheCreation: 0, output: out } }) + '\n';
  const source = createSource([[m1, line(20)], [m2, line(30)]]);
  const { controller: ctrl } = makeController(source, createStore(), { timers: createTimers() });
  await ctrl.init();
  await ctrl.refreshDashboard({ discoverNew: true });
  assert.equal(ctrl.getMerged(MERGE).topSessions.totalSessions, 2);

  source.setText(m3, line(40));
  source.failRead = true;
  await ctrl.refreshDashboard({ discoverNew: true });
  const mid = ctrl.getMerged(MERGE).topSessions;
  assert.equal(mid.totalSessions, 3);
  assert.equal(mid.failedSessions, 1);

  source.failRead = false;
  source.remove(m3);
  await ctrl.refreshDashboard({ discoverNew: false });

  const after = ctrl.getMerged(MERGE).topSessions;
  assert.equal(after.totalSessions, 2, '404 删除后会话不再计入 totalSessions');
  assert.equal(after.readSessions, 2);
  assert.equal(after.failedSessions, 0, '404 删除后幽灵失败会话计数清零');
  ctrl.destroy();
});

test('listModelAliases：fetchRouteMaps 后返回配置的模型 alias 列表副本', async () => {
  const source = createSource([]);
  const { controller } = makeController(source);
  try {
    assert.deepEqual(controller.listModelAliases(), []);
    await controller.init();
    const aliases = controller.listModelAliases();
    assert.ok(aliases.includes('fast'));
    aliases.push('mutated');
    assert.ok(!controller.listModelAliases().includes('mutated'), '返回副本不可污染内部 modelMap');
  } finally {
    controller.destroy();
  }
});

test('defaultModelSnapshot：init / reloadRouteMaps 更新 getDefaultModel，降级空串与拉取失败保留旧值', async () => {
  const source = createSource([]);
  source.routeMaps.defaultModel = 'Kimi For Coding/k3.2-flash';
  const { controller } = makeController(source);
  try {
    assert.equal(controller.getDefaultModel(), '');
    await controller.init();
    assert.equal(controller.getDefaultModel(), 'Kimi For Coding/k3.2-flash');

    source.routeMaps.defaultModel = 'kimi-code/k3.2-flash';
    const reloaded = await controller.reloadRouteMaps();
    assert.equal(reloaded, 'kimi-code/k3.2-flash');
    assert.equal(controller.getDefaultModel(), 'kimi-code/k3.2-flash');

    source.routeMaps.defaultModel = '';
    await controller.reloadRouteMaps();
    assert.equal(controller.getDefaultModel(), 'kimi-code/k3.2-flash', '降级返回空串不得清空已确认 defaultModel');

    source.failRoutes = true;
    source.routeMaps.defaultModel = 'other/model';
    await controller.reloadRouteMaps();
    assert.equal(controller.getDefaultModel(), 'kimi-code/k3.2-flash', '拉取失败保留旧 defaultModel 且不抛错');
  } finally {
    controller.destroy();
  }
});

test('controller：单行超过 chunkBytes 时倍增窗口消费完整行，后续追加仍入账且 rebuildIndex 可恢复', async () => {
  const meta = metaFor(401);
  const bigLine = JSON.stringify({ type: 'context.append_message', time: TIME, role: 'user', text: 'x'.repeat(4000) });
  const u1 = usageLine({ turnId: 1, time: TIME, buckets: [10, 20, 0, 5] });
  const u2 = usageLine({ turnId: 2, time: TIME + 1, buckets: [100, 0, 0, 50] });
  const source = createSource([[meta, `${u1}\n${bigLine}\n`]]);
  const { controller } = makeController(source, createStore(), { timers: createTimers(), chunkBytes: 64 });
  await controller.init();
  await controller.refreshDashboard({ discoverNew: true });
  assert.equal(controller.getMerged(MERGE).rangeKpis.requests, 1);
  source.append(meta, `${u2}\n`);
  await controller.refreshDashboard({ discoverNew: true });
  assert.equal(controller.getMerged(MERGE).rangeKpis.requests, 2, '大行之后的追加用量必须正常入账');
  await controller.rebuildIndex();
  assert.equal(controller.getMerged(MERGE).rangeKpis.requests, 2, 'rebuildIndex 同样能跨越大行恢复');
  controller.destroy();
});

test('controller：route maps 从失败恢复后历史费用自动重算（无需手动重建索引）', async () => {
  const meta = metaFor(402);
  const line = `${usageLine({ turnId: 1, time: TIME, buckets: [1000, 0, 0, 100], model: 'fast' })}\n`;
  const source = createSource([[meta, line]]);
  source.failRoutes = true;
  const { controller } = makeController(source, createStore(), { timers: createTimers() });
  await controller.init();
  await controller.refreshDashboard({ discoverNew: true });
  assert.equal(controller.getMerged(MERGE).rangeKpis.costNano, 0, '无路由时先按 unpriced 入账');
  source.failRoutes = false;
  await controller.refreshDashboard({ force: true, discoverNew: false });
  assert.ok(controller.getMerged(MERGE).rangeKpis.costNano > 0, '路由恢复后历史费用必须重算');
  controller.destroy();
});

test('controller：扫描期间 route maps 变化会丢弃本轮重扫，不混用新旧计价器', async () => {
  const meta = metaFor(403);
  const line = `${usageLine({ turnId: 1, time: TIME, buckets: [100, 200, 0, 30], model: 'fast' })}\n`;
  const source = createSource([[meta, line]]);
  source.routeMaps = {
    modelMap: { fast: { provider: 'ds', model: 'deepseek-v4-pro', maxContextSize: 256000 } },
    providerMap: { ds: { type: 'openai', base_url: 'https://api.deepseek.com' } }
  };
  const held = source.holdReads();
  const { controller } = makeController(source, createStore(), { timers: createTimers() });
  await controller.init();
  const pending = controller.refreshDashboard({ discoverNew: true });
  while (!held.length) await new Promise((r) => setTimeout(r, 1));
  source.routeMaps = {
    modelMap: { fast: { provider: 'ds', model: 'deepseek-v4-flash', maxContextSize: 256000 } },
    providerMap: { ds: { type: 'openai', base_url: 'https://api.deepseek.com' } }
  };
  await controller.reloadRouteMaps();
  source.releaseReads();
  await pending;
  const got = controller.getMerged(MERGE).rangeKpis.costNano;

  const refSource = createSource([[meta, line]]);
  refSource.routeMaps = clone(source.routeMaps);
  const ref = makeController(refSource, createStore(), { timers: createTimers() });
  await ref.controller.init();
  await ref.controller.refreshDashboard({ discoverNew: true });
  const expected = ref.controller.getMerged(MERGE).rangeKpis.costNano;
  assert.ok(expected > 0);
  assert.equal(got, expected, '中途切路由必须重扫并采用新计价器，不得混算');
  controller.destroy();
  ref.controller.destroy();
});
