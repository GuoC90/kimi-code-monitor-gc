import test from 'node:test';
import assert from 'node:assert/strict';
import { UC_CACHE_PROFILES_KEY, UC_CACHE_PROBE_JOBS_KEY } from '../src/usage-center/contracts.js';
import {
  PROBE_GAP_MINUTES,
  loadCacheProfiles,
  saveCacheProfile,
  buildPrefixText,
  buildProbePrefixes,
  deriveProfileFromProbe,
  createCacheProbeController
} from '../src/usage-center/cache-probe.js';

const MIN = 60_000;
const M = (min) => min * MIN;

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map)
  };
}

function makeJob(points, reachedCold = true) {
  return {
    startedAt: 1000,
    reachedCold,
    prefixes: points.map(([actualMin, hitRatio, gapMin]) => ({
      gapMin: gapMin ?? actualMin,
      actualGapMs: actualMin * MIN + 123,
      status: 'done',
      hitRatio
    }))
  };
}

test('deriveProfileFromProbe：按 actualGapMs 横坐标、冷停/未冷/极短缓存/样本不足分支', () => {
  const p1 = deriveProfileFromProbe(makeJob([[5, 0.99, 5], [15, 0.99, 15], [35, 0.98, 35], [50, 0.2, 50], [70, 0.1, 70]]));
  assert.equal(p1.edgeStartMs, 35 * MIN + 123);
  assert.equal(p1.cliffStartMs, 50 * MIN + 123);
  assert.equal(p1.reachedCold, true);

  const pFirst = deriveProfileFromProbe(makeJob([[6, 0.2], [15, 0.1]]));
  assert.equal(pFirst.edgeStartMs, 6 * MIN + 123);
  assert.equal(pFirst.cliffStartMs, 6 * MIN + 123);

  const tiny = deriveProfileFromProbe(makeJob([[5, 0.2], [15, 0.1]]));
  assert.ok(tiny !== null);
  assert.equal(tiny.edgeStartMs, 5 * MIN + 123);
  assert.equal(tiny.cliffStartMs, tiny.edgeStartMs);

  const cap = deriveProfileFromProbe(makeJob([[5, 1], [1440, 1]], false));
  assert.equal(cap.reachedCold, false);
  assert.equal(cap.cliffStartMs, Math.max(1440 * MIN, Math.floor(1440 * MIN + 123)));
  assert.ok(cap.cliffStartMs >= cap.edgeStartMs);

  assert.equal(deriveProfileFromProbe(makeJob([[5, 0.9]])), null);
});

test('buildPrefixText 与 buildProbePrefixes：确定性、长度、dueAt 排布', () => {
  const a = buildPrefixText('seed-a');
  assert.equal(a, buildPrefixText('seed-a'));
  assert.notEqual(a, buildPrefixText('seed-b'));
  assert.ok(a.length > 8000);

  const prefixes = buildProbePrefixes(10_000, () => 0.42);
  assert.equal(prefixes.length, PROBE_GAP_MINUTES.length);
  assert.equal(prefixes[0].dueAt, 10_000 + PROBE_GAP_MINUTES[0] * MIN);
  assert.equal(prefixes[prefixes.length - 1].gapMin, 1440);
  assert.equal(new Set(prefixes.map((p) => p.seed)).size >= 1, true);
});

function setupController(overrides = {}) {
  const storage = overrides.storage || makeStorage();
  let now = overrides.startNow ?? 1_800_000_000_000;
  const calls = [];
  const hitQueue = [];
  const transport = {
    async resolveProviderInfo(prefix) {
      return overrides.providerInfo !== undefined
        ? overrides.providerInfo
        : { id: 'DeepSeek', type: 'openai', hasApiKey: true };
    },
    async sendProbeChat({ promptText }) {
      calls.push({ promptText, at: now });
      if (overrides.onSend) return overrides.onSend(calls.length, promptText);
      const hitRatio = hitQueue.length ? hitQueue.shift() : 0.99;
      return { hitRatio, hitTokens: Math.round(hitRatio * 4000), missTokens: 4000 - Math.round(hitRatio * 4000) };
    }
  };
  const ctrl = createCacheProbeController({
    transport,
    storage,
    nowFn: () => now,
    randFn: Math.random,
    ...overrides.controllerOpts
  });
  return {
    ctrl,
    storage,
    calls,
    hitQueue,
    setNow: (t) => { now = t; },
    advance: (ms) => { now += ms; },
    now: () => now
  };
}

test('控制器全流程：T0 独立基线、按时冷停归档、跳过点不再发请求且存储无 key', async () => {
  const env = setupController();
  const r = await env.ctrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  assert.equal(r.ok, true);
  await env.ctrl.whenIdle();

  assert.equal(env.calls.length, PROBE_GAP_MINUTES.length, '基线请求数等于梯度长度');
  assert.equal(new Set(env.calls.map((c) => c.promptText)).size, PROBE_GAP_MINUTES.length, '每个基线前缀文本独立不同');
  const baseFirst = env.calls[0].promptText;

  env.advance(M(5));
  await env.ctrl.tick();
  assert.equal(env.calls.length, PROBE_GAP_MINUTES.length + 1, '5m 只补发 1 个测量请求');
  assert.equal(env.calls[env.calls.length - 1].promptText, baseFirst, '5m 测量前缀与 T0 基线完全一致');

  env.advance(M(10));
  await env.ctrl.tick();
  env.hitQueue.push(0.2, 0.1);
  env.advance(M(10));
  await env.ctrl.tick();
  env.advance(M(10));
  await env.ctrl.tick();

  const snap = env.ctrl.getSnapshot();
  const job = snap.jobs['DeepSeek/deepseek-flash'];
  assert.equal(job.status, 'done');
  assert.equal(job.reachedCold, true);
  assert.equal(job.profile.edgeStartMs, M(15));
  assert.equal(job.profile.cliffStartMs, M(25));
  assert.equal(snap.profiles['DeepSeek/deepseek-flash'].edgeStartMs, M(15));

  const afterCount = env.calls.length;
  env.advance(M(1500));
  await env.ctrl.tick();
  assert.equal(env.calls.length, afterCount, '冷停后即使超过所有梯度也不再发请求');
  assert.ok(!JSON.stringify(env.storage.dump()).includes('apiKey'));
});

test('控制器休眠补测：用真实 actualGapMs 而非目标 gapMin 归档', async () => {
  const env = setupController();
  await env.ctrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  await env.ctrl.whenIdle();

  env.advance(M(5));
  await env.ctrl.tick();
  env.advance(M(10));
  await env.ctrl.tick();

  env.hitQueue.push(0.2, 0.1);
  env.advance(M(170)); // 距 T0 共 185m
  await env.ctrl.tick();

  const job = env.ctrl.getSnapshot().jobs['DeepSeek/deepseek-flash'];
  assert.equal(job.status, 'done');
  assert.equal(job.reachedCold, true);
  const donePts = job.prefixes.filter((p) => p.status === 'done');
  for (const p of donePts.slice(2)) assert.ok(p.actualGapMs >= M(180), `补测点 actualGapMs 应接近 185m，实际 ${p.actualGapMs}`);
  assert.equal(job.profile.edgeStartMs, M(15));
  assert.ok(job.profile.cliffStartMs >= M(180), `cliffStartMs 不应错标为 25m: ${job.profile.cliffStartMs}`);
});

test('控制器 24h 未冷兜底、持久化恢复、预热中断保护与手动取消/并发/协议限制', async () => {
  const env = setupController();
  await env.ctrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  await env.ctrl.whenIdle();
  const t0 = env.now();
  for (const g of PROBE_GAP_MINUTES) {
    env.setNow(t0 + M(g));
    await env.ctrl.tick();
  }
  const fullJob = env.ctrl.getSnapshot().jobs['DeepSeek/deepseek-flash'];
  assert.equal(fullJob.status, 'done');
  assert.equal(fullJob.reachedCold, false);
  assert.ok(fullJob.profile.cliffStartMs >= M(1440));
  assert.ok(fullJob.profile.cliffStartMs >= fullJob.profile.edgeStartMs);

  const env2 = setupController({
    controllerOpts: { storage: env.storage },
    onSend: async () => ({ hitRatio: 0.99 })
  });
  const snap2 = env2.ctrl.getSnapshot();
  assert.ok(snap2.profiles['DeepSeek/deepseek-flash'], '新控制器实例能读到已保存 profile');

  const runningEnv = setupController();
  await runningEnv.ctrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  await runningEnv.ctrl.whenIdle();
  runningEnv.advance(M(5));
  await runningEnv.ctrl.tick();
  const reloaded = setupController({ storage: runningEnv.storage, startNow: runningEnv.now() });
  const beforeCalls = reloaded.calls.length;
  await reloaded.ctrl.tick();
  assert.equal(reloaded.calls.length, beforeCalls + 0, '未到期点续跑不重发请求');
  reloaded.advance(M(10));
  await reloaded.ctrl.tick();
  assert.equal(reloaded.calls.length, beforeCalls + 1, '续跑只发新到期测量点不重跑基线');
  reloaded.ctrl.cancelProbe('DeepSeek/deepseek-flash');
  assert.equal(reloaded.ctrl.getSnapshot().jobs['DeepSeek/deepseek-flash'].status, 'cancelled');
  assert.equal(reloaded.ctrl.getSnapshot().profiles['DeepSeek/deepseek-flash'], undefined, '取消不写新 profile');

  const warmingStorage = makeStorage();
  const c1 = createCacheProbeController({
    transport: { resolveProviderInfo: async () => ({ id: 'DeepSeek', type: 'openai', hasApiKey: true }), sendProbeChat: () => new Promise(() => {}) },
    storage: warmingStorage,
    nowFn: () => 100_000
  });
  void c1.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(c1.getSnapshot().jobs['DeepSeek/deepseek-flash'].status, 'warming');
  const c2 = createCacheProbeController({
    transport: { resolveProviderInfo: async () => ({ id: 'DeepSeek', type: 'openai', hasApiKey: true }), sendProbeChat: async () => ({ hitRatio: 1 }) },
    storage: warmingStorage,
    nowFn: () => 200_000
  });
  assert.equal(c2.getSnapshot().jobs['DeepSeek/deepseek-flash'].status, 'error');
  c2.dispose();
  c1.dispose();
});

test('startProbe 前置拒绝：无斜杠、并发冲突、anthropic、无 key 均不落 job 不发探针', async () => {
  let sendCount = 0;
  const env = setupController({ onSend: async () => { sendCount += 1; return { hitRatio: 1 }; } });
  assert.equal((await env.ctrl.startProbe('NoSlash', { modelId: 'x' })).ok, false);

  const dsAnthropic = setupController({ providerInfo: { id: 'X', type: 'anthropic', hasApiKey: true } });
  assert.equal((await dsAnthropic.ctrl.startProbe('X/m', { modelId: 'm' })).ok, false);
  assert.equal(Object.keys(dsAnthropic.ctrl.getSnapshot().jobs).length, 0);

  const noKey = setupController({ providerInfo: { id: 'DeepSeek', type: 'openai', hasApiKey: false } });
  assert.equal((await noKey.ctrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'm' })).ok, false);

  await env.ctrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  const concurrent = await env.ctrl.startProbe('DeepSeek/deepseek-v4-pro', { modelId: 'deepseek-v4-pro' });
  assert.equal(concurrent.ok, false);
  env.ctrl.cancelProbe('DeepSeek/deepseek-flash');
  env.ctrl.dispose();
});

test('loadCacheProfiles：损坏 JSON 或非法数值安全返回空/过滤', () => {
  const s = makeStorage();
  s.setItem(UC_CACHE_PROFILES_KEY, '{bad');
  assert.deepEqual(loadCacheProfiles(s), {});
  s.setItem(UC_CACHE_PROFILES_KEY, JSON.stringify({
    ok: { edgeStartMs: 10, cliffStartMs: 20 },
    bad: { edgeStartMs: -1, cliffStartMs: 20 },
    inv: { edgeStartMs: 30, cliffStartMs: 20 }
  }));
  assert.deepEqual(Object.keys(loadCacheProfiles(s)), ['ok']);
  assert.ok(UC_CACHE_PROBE_JOBS_KEY.length > 5);
});

test('错误降级与 dispose：单点失败不影响后续点、dispose 后迟到回包不写新 profile', async () => {
  let phase = 'baseline';
  let measureIdx = 0;
  const env = setupController({
    onSend: async () => {
      if (phase === 'baseline') return { hitRatio: 0.99 };
      measureIdx += 1;
      if (measureIdx === 1) throw new Error('boom');
      return { hitRatio: 0.99 };
    }
  });
  await env.ctrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  await env.ctrl.whenIdle();
  phase = 'measure';

  env.advance(M(5));
  await env.ctrl.tick();
  env.advance(M(10));
  await env.ctrl.tick();
  const job = env.ctrl.getSnapshot().jobs['DeepSeek/deepseek-flash'];
  assert.equal(job.prefixes[0].status, 'error');
  assert.equal(job.prefixes[1].status, 'done');
  env.ctrl.dispose();
  assert.equal((await env.ctrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' })).ok, false);

  let resolveLate = null;
  const lateStorage = makeStorage();
  const lateCtrl = createCacheProbeController({
    transport: {
      async resolveProviderInfo() { return { id: 'DeepSeek', type: 'openai', hasApiKey: true }; },
      async sendProbeChat() {
        return new Promise((res) => { resolveLate = res; });
      }
    },
    storage: lateStorage,
    nowFn: () => 10_000
  });
  const pendingStart = lateCtrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  await new Promise((r) => setTimeout(r, 10));
  lateCtrl.dispose();
  for (let i = 0; i < 3; i += 1) resolveLate?.({ hitRatio: 1 });
  await pendingStart;
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(lateCtrl.getSnapshot().profiles, {}, 'dispose 后迟到回包不得写入新 profile');
});

test('在途测量刷新保护：发送前持久化 measuring，重载不重发同一 seed；dispose 后不落盘', async () => {
  const storage = makeStorage();
  let now = 1_800_000_000_000;
  const sentPrompts = [];
  let resolveInFlight = null;
  let mode = 'normal';
  const makeCtrl = () => createCacheProbeController({
    storage,
    nowFn: () => now,
    transport: {
      async resolveProviderInfo() { return { id: 'DeepSeek', type: 'openai', hasApiKey: true }; },
      async sendProbeChat({ promptText }) {
        sentPrompts.push(promptText);
        if (mode === 'hang') return new Promise((res) => { resolveInFlight = res; });
        return { hitRatio: 0.99 };
      }
    }
  });

  const c1 = makeCtrl();
  await c1.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  await c1.whenIdle();
  now += M(5);
  mode = 'hang';
  const inflightTick = c1.tick();
  await new Promise((r) => setTimeout(r, 10));

  const rawDuringFlight = JSON.parse(storage.getItem(UC_CACHE_PROBE_JOBS_KEY));
  const jobOnDisk = rawDuringFlight['DeepSeek/deepseek-flash'];
  assert.equal(jobOnDisk.prefixes[0].status, 'measuring', '发送请求前必须把 measuring 与派发时间落盘');

  mode = 'normal';
  const c2 = makeCtrl();
  const c2PromptsBefore = sentPrompts.length;
  await c2.tick();
  const recovered = c2.getSnapshot().jobs['DeepSeek/deepseek-flash'];
  assert.equal(recovered.prefixes[0].status, 'error', '重载后中断的 measuring 点标 error 而不重发');
  assert.equal(sentPrompts.length, c2PromptsBefore, '在途点未重新发送');

  // 先断言 c1 迟到回包不会覆盖 c2 已更新的存储快照（覆盖 stale finally 写回）
  const diskAfterC2 = storage.getItem(UC_CACHE_PROBE_JOBS_KEY);
  c1.dispose();
  resolveInFlight?.({ hitRatio: 0.99 });
  await inflightTick;
  assert.equal(storage.getItem(UC_CACHE_PROBE_JOBS_KEY), diskAfterC2, 'c1 dispose 后迟到回包不得覆盖新控制器已更新的存储');

  // 另起一个干净存储，基线正常完成进入 running 后再挂起测量并 dispose
  const s2 = makeStorage();
  let now2 = 6_000_000;
  let resolveLate = null;
  let measureStarted = false;
  let inMeasurePhase = false;
  const lateCtrl = createCacheProbeController({
    storage: s2,
    nowFn: () => now2,
    transport: {
      async resolveProviderInfo() { return { id: 'DeepSeek', type: 'openai', hasApiKey: true }; },
      async sendProbeChat() {
        if (!inMeasurePhase) return { hitRatio: 0.99 };
        measureStarted = true;
        return new Promise((res) => { resolveLate = res; });
      }
    }
  });
  await lateCtrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  await lateCtrl.whenIdle();
  assert.equal(lateCtrl.getSnapshot().jobs['DeepSeek/deepseek-flash'].status, 'running');
  inMeasurePhase = true;
  now2 += M(5);
  const lateTick = lateCtrl.tick();
  for (let i = 0; i < 30 && !measureStarted; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.equal(measureStarted, true, '测量请求已进入在途');
  const diskBeforeDispose = s2.getItem(UC_CACHE_PROBE_JOBS_KEY);
  assert.ok(diskBeforeDispose.includes('measuring'), '挂起期间磁盘已记录 measuring');
  lateCtrl.dispose();
  resolveLate?.({ hitRatio: 0.5 });
  await lateTick;
  assert.equal(s2.getItem(UC_CACHE_PROBE_JOBS_KEY), diskBeforeDispose, 'dispose 后 tick finally 不得改写存储');

  c1.dispose();
  c2.dispose();
  resolveInFlight?.({ hitRatio: 0.99 });
  await inflightTick;
});

test('控制器 shortError 脱敏：即使底层异常夹带 sk- 密钥也不写明文进 localStorage', async () => {
  const env = setupController({
    onSend: async () => { throw new Error('bad key sk-1234567890abcdef failed'); }
  });
  await env.ctrl.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  await env.ctrl.whenIdle();
  const raw = env.storage.getItem(UC_CACHE_PROBE_JOBS_KEY);
  assert.ok(!raw.includes('sk-1234567890abcdef'), '持久化内容不得含原始密钥');
});

test('cache-probe 原型键：loadCacheProfiles / saveCacheProfile 不污染 Object.prototype', () => {
  const storage = makeStorage();
  storage.setItem(UC_CACHE_PROFILES_KEY, JSON.stringify({
    __proto__: { edgeStartMs: 100, cliffStartMs: 200 },
    'ok/model': { edgeStartMs: 1000, cliffStartMs: 2000 }
  }));
  const profiles = loadCacheProfiles(storage);
  assert.equal(Object.getPrototypeOf(profiles), Object.prototype);
  assert.equal({}.edgeStartMs, undefined);
  assert.equal(Object.keys(profiles).includes('__proto__'), false);
  assert.ok(profiles['ok/model']);
  saveCacheProfile('__proto__', { edgeStartMs: 100, cliffStartMs: 200 }, storage);
  saveCacheProfile('constructor', { edgeStartMs: 100, cliffStartMs: 200 }, storage);
  const raw = JSON.parse(storage.getItem(UC_CACHE_PROFILES_KEY));
  assert.equal(Object.hasOwn(raw, '__proto__'), false);
  assert.equal(Object.hasOwn(raw, 'constructor'), false);
});

test('控制器冷停判据按测量先后而非 actualGapMs 排序：时钟回拨生成的乱序间隔不误判冷停', async () => {
  const base = 1_800_000_000_000;
  const storage = makeStorage();
  const mk = (gapMin, actualGapMs, status, hitRatio) => ({
    index: 0, gapMin, seed: `s-${gapMin}`, dueAt: base + gapMin * MIN, baselineDone: true,
    status, actualGapMs, hitRatio, hitTokens: null, missTokens: null, measuredAt: status === 'done' ? base : null, error: ''
  });
  const prefixes = [
    mk(100, 100 * MIN, 'done', 0.1),
    mk(50, 50 * MIN, 'done', 0.99),
    mk(35, null, 'pending', null),
    mk(140, null, 'pending', null)
  ];
  storage.setItem(UC_CACHE_PROBE_JOBS_KEY, JSON.stringify({
    'DeepSeek/deepseek-flash': { modelAlias: 'DeepSeek/deepseek-flash', modelId: 'deepseek-flash', startedAt: base, reachedCold: false, status: 'running', profile: null, error: '', prefixes }
  }));
  const env = setupController({ storage, startNow: base + 80 * MIN });
  env.hitQueue.push(0.1);
  await env.ctrl.tick();
  const job = env.ctrl.getSnapshot().jobs['DeepSeek/deepseek-flash'];
  assert.equal(job.status, 'running', '按测量先后最近两点是热→冷，不应冷停归档');
  assert.notEqual(job.reachedCold, true);
  const p140 = job.prefixes.find((p) => p.gapMin === 140);
  assert.equal(p140.status, 'pending', '后续梯度不应被误 skip');
});
