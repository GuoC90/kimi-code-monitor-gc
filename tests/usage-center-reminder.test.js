import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NATIVE_COMPACT_DEFAULTS,
  KIMI_CACHE_WARMTH,
  CONTINUATION_POLICIES,
  computeCompactionBudget,
  computeStepGrowthMedian,
  computeCacheWarmth,
  resolveContextTokens,
  decideCompactDraftAction,
  normalizePolicyMode,
  computeCacheWarmthState,
  computeP90,
  computeLeadTokens,
  computeQuotaHigh5h,
  computeMonthQuotaRisk,
  computeInCooldown,
  matchQuotaRowExact,
  computeTaskBoundaryScore,
  computeCacheProfileForModel,
  COLD_HANDOFF_MIN_TOKENS,
  decideContinuation,
  buildCompactDraft,
  compactionStatusColorPair
} from '../src/usage-center/reminder.js';

const MIN = 60 * 1000;

test('reminder 基础常量与 computeCompactionBudget 严格复刻原生公式', () => {
  assert.equal(NATIVE_COMPACT_DEFAULTS.triggerRatio, 0.85);
  assert.equal(NATIVE_COMPACT_DEFAULTS.reservedTokens, 50_000);
  assert.equal(KIMI_CACHE_WARMTH.cliffStartMs, 30 * MIN);
  const b = computeCompactionBudget({ tokensUsed: 610_000, maxTokens: 1_048_576, loopControl: null });
  assert.deepEqual(b, {
    used: 610_000,
    max: 1_048_576,
    triggerTokens: 891_290,
    freeSpace: 281_290,
    autoCompactBuffer: 157_286
  });
  const reserveWins = computeCompactionBudget({
    tokensUsed: 80_000,
    maxTokens: 200_000,
    loopControl: { compaction_trigger_ratio: 0.9, reserved_context_size: 100_000 }
  });
  assert.equal(reserveWins.triggerTokens, 100_000);
  assert.equal(reserveWins.freeSpace, 20_000);
  assert.equal(computeCompactionBudget({ tokensUsed: 1, maxTokens: 0 }), null);
});

test('computeStepGrowthMedian 与 computeCacheWarmth 基础边界', () => {
  assert.equal(computeStepGrowthMedian([]), null);
  assert.equal(computeStepGrowthMedian([1000, 2000, 3000, 100000]), 2500);
  const now = 10_000_000;
  assert.equal(computeCacheWarmth({ modelKind: 'subscription', lastRequestAt: now - 5 * MIN, now }).state, 'warm');
  assert.equal(computeCacheWarmth({ modelKind: 'subscription', lastRequestAt: now - 25 * MIN, now }).state, 'edge');
  assert.equal(computeCacheWarmth({ modelKind: 'subscription', lastRequestAt: now - 31 * MIN, now }).state, 'cool');
  assert.equal(computeCacheWarmth({ modelKind: 'priced', lastRequestAt: now - 5 * MIN, now }).state, 'na');
});

test('resolveContextTokens 按时间戳取实测/记录值，clear 后全空返回 null', () => {
  assert.equal(resolveContextTokens({}), null);
  assert.equal(resolveContextTokens(null), null);
  assert.deepEqual(resolveContextTokens({
    measuredTokens: 220_000, measuredAt: 300,
    lastInputTokens: 180_000, lastInputAt: 200
  }), { tokens: 220_000, source: 'measured', time: 300 });
  assert.equal(resolveContextTokens({
    measuredTokens: null, turnRecordedTokens: null, lastInputTokens: null, compactionTokensAfter: null
  }), null);
});

test('decideCompactDraftAction 非空用户草稿保护转剪贴板', () => {
  assert.deepEqual(decideCompactDraftAction('  已有文字  ', '/compact abc'), { mode: 'clipboard', text: '/compact abc' });
  assert.deepEqual(decideCompactDraftAction('   ', '/compact abc'), { mode: 'insert', text: '/compact abc' });
  assert.deepEqual(decideCompactDraftAction('', '/compact abc'), { mode: 'insert', text: '/compact abc' });
});

const NOW = 1_800_000_000_000;
const MAX = 1_048_576;
const TRIGGER = 891_290;
const ACTIONS = ['none', 'quota_only', 'prepare_handoff', 'compact_focused', 'handoff_new'];

const baseInput = (patch = {}) => ({
  contextSummary: {
    compactionCount: 0,
    compactionAt: 0,
    compactionTokensAfter: null,
    lastRequestAt: NOW - 60_000,
    lastCacheHitRatio: 0.99,
    turnInputDeltasAll: []
  },
  nativeContext: { tokens: { used: 640_000, max: MAX } },
  nativeSampleAt: NOW - 5_000,
  loopControl: null,
  compactionPhase: 'idle',
  modelKind: 'subscription',
  fiveHourPct: 40,
  pace: null,
  agentBusy: false,
  lastEndedAt: NOW - 2 * MIN,
  ...patch
});

test('normalizePolicyMode 与三档参数冻结且默认 balanced', () => {
  assert.equal(normalizePolicyMode('steady'), 'steady');
  assert.equal(normalizePolicyMode('saving'), 'saving');
  assert.equal(normalizePolicyMode('bogus'), 'balanced');
  assert.equal(normalizePolicyMode(undefined), 'balanced');
  assert.equal(CONTINUATION_POLICIES.balanced.compactionCountThreshold, 2);
  assert.equal(CONTINUATION_POLICIES.steady.compactionCountThreshold, 3);
  assert.equal(CONTINUATION_POLICIES.saving.compactionCountThreshold, 1);
  assert.equal(CONTINUATION_POLICIES.balanced.boundaryScoreThreshold, 3);
  assert.equal(CONTINUATION_POLICIES.steady.boundaryScoreThreshold, 3);
  assert.equal(CONTINUATION_POLICIES.saving.boundaryScoreThreshold, 3);
  assert.equal(CONTINUATION_POLICIES.steady.boundaryMinRatio, 0.60);
  assert.equal(CONTINUATION_POLICIES.balanced.boundaryMinRatio, 0.45);
  assert.equal(CONTINUATION_POLICIES.saving.boundaryMinRatio, 0.35);
  assert.ok(Object.isFrozen(CONTINUATION_POLICIES.balanced));
});

test('computeCacheWarmthState：warm/edge/cool/na 与低命中率 broken 校正', () => {
  assert.equal(computeCacheWarmthState({ modelKind: 'subscription', lastRequestAt: NOW - 5 * MIN, lastCacheHitRatio: 0.99, now: NOW }), 'warm');
  assert.equal(computeCacheWarmthState({ modelKind: 'subscription', lastRequestAt: NOW - 5 * MIN, lastCacheHitRatio: 0.2, now: NOW }), 'broken');
  assert.equal(computeCacheWarmthState({ modelKind: 'subscription', lastRequestAt: NOW - 26 * MIN, lastCacheHitRatio: 0.99, now: NOW }), 'edge');
  assert.equal(computeCacheWarmthState({ modelKind: 'subscription', lastRequestAt: NOW - 31 * MIN, lastCacheHitRatio: 0.99, now: NOW }), 'cool');
  assert.equal(computeCacheWarmthState({ modelKind: 'priced', lastRequestAt: NOW - 5 * MIN, lastCacheHitRatio: 0.99, now: NOW }), 'na');
});

test('computeP90 与 computeLeadTokens：收紧提前量（样本不足按收紧默认、样本充足按 p90*2 夹取）', () => {
  assert.equal(computeP90([10_000]), null);
  assert.equal(computeP90([10_000, 10_000, 10_000, 10_000, 50_000]), 50_000);
  assert.equal(CONTINUATION_POLICIES.steady.defaultLeadTokens, 18_000);
  assert.equal(CONTINUATION_POLICIES.balanced.defaultLeadTokens, 24_000);
  assert.equal(CONTINUATION_POLICIES.saving.defaultLeadTokens, 32_000);
  assert.equal(computeLeadTokens({ stepDeltas: [10_000], max: MAX, policy: CONTINUATION_POLICIES.balanced }), 24_000);
  assert.equal(computeLeadTokens({ stepDeltas: [5_000, 5_000, 5_000, 5_000, 5_000], max: MAX, policy: CONTINUATION_POLICIES.balanced }), 16_000);
  assert.equal(computeLeadTokens({ stepDeltas: [10_000, 20_000, 30_000, 40_000, 10_000], max: MAX, policy: CONTINUATION_POLICIES.balanced }), 40_000);
});

test('computeQuotaHigh5h：80% 阈值与配速预计 45 分钟内触限分支及异常值守卫', () => {
  assert.equal(computeQuotaHigh5h({ fiveHourPct: 88, pace: null, now: NOW }), true);
  assert.equal(computeQuotaHigh5h({
    fiveHourPct: 65,
    pace: { paceKnown: true, risk: true, projectedExhaustMs: NOW + 20 * MIN },
    now: NOW
  }), true);
  assert.equal(computeQuotaHigh5h({
    fiveHourPct: 65,
    pace: { paceKnown: true, risk: true, projectedExhaustMs: NOW + 50 * MIN },
    now: NOW
  }), false);
  assert.equal(computeQuotaHigh5h({
    fiveHourPct: 65,
    pace: { paceKnown: true, risk: true, projectedExhaustMs: Infinity },
    now: NOW
  }), false);
  assert.equal(computeQuotaHigh5h({
    fiveHourPct: null,
    pace: { paceKnown: true, risk: true, projectedExhaustMs: NOW + 10 * MIN },
    now: NOW
  }), false);
});

test('computeInCooldown：30 分钟 AND 低于触发线 45% 精确边界', () => {
  assert.equal(computeInCooldown({ lastCompactionAt: NOW - 20_000, used: 42_000, triggerTokens: TRIGGER, now: NOW }), true);
  assert.equal(computeInCooldown({ lastCompactionAt: NOW - 10 * MIN, used: 846_726, triggerTokens: TRIGGER, now: NOW }), false);
  assert.equal(computeInCooldown({ lastCompactionAt: NOW - 31 * MIN, used: 42_000, triggerTokens: TRIGGER, now: NOW }), false);
  assert.equal(computeInCooldown({ lastCompactionAt: null, used: 42_000, triggerTokens: TRIGGER, now: NOW }), false);
});

test('decideContinuation：常规 61% 上下文且无高危时返回 none 且 metrics 完整', () => {
  const r = decideContinuation(baseInput(), NOW);
  assert.equal(r.primary, 'none');
  assert.equal(r.action, 'none');
  assert.equal(r.secondary, null);
  assert.ok(r.metrics.triggerTokens > 0);
  assert.equal(r.metrics.nearTrigger, false);
});

test('decideContinuation：5h 高危两场景均主推 prepare_handoff 且推荐位零压缩', () => {
  const nonNear = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 450_000, max: MAX } },
    fiveHourPct: 88
  }), NOW);
  assert.equal(nonNear.primary, 'prepare_handoff');
  assert.equal(nonNear.secondary, 'quota_only');
  assert.ok(!nonNear.primary.includes('compact') || nonNear.primary === 'prepare_handoff');
  assert.notEqual(nonNear.secondary, 'compact_focused');

  const score2 = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 450_000, max: MAX } },
    fiveHourPct: 88,
    contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - 30 * MIN },
    lastEndedAt: NOW - 30 * MIN
  }), NOW);
  assert.equal(score2.metrics.taskBoundaryScore, 2);
  assert.equal(score2.primary, 'prepare_handoff');
  assert.equal(score2.secondary, 'quota_only');

  const scoreVerified = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 540_000, max: MAX } },
    fiveHourPct: 88,
    contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - 30 * MIN },
    lastEndedAt: NOW - 30 * MIN,
    verificationSignal: true
  }), NOW);
  assert.equal(scoreVerified.metrics.taskBoundaryScore, 4);
  assert.equal(scoreVerified.primary, 'prepare_handoff');
  assert.equal(scoreVerified.secondary, 'handoff_new');

  const near = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 875_000, max: MAX } },
    fiveHourPct: 85
  }), NOW);
  assert.equal(near.metrics.nearTrigger, true);
  assert.equal(near.primary, 'prepare_handoff');
  assert.equal(near.secondary, 'handoff_new');
  assert.notEqual(near.secondary, 'compact_focused');
});

test('decideContinuation：P0 冷却、90 秒陈旧守卫数据与新鲜用量优先', () => {
  const cooling = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 42_000, max: MAX } },
    nativeSampleAt: NOW - 10_000,
    contextSummary: { ...baseInput().contextSummary, compactionAt: NOW - 20_000, compactionTokensAfter: 42_000, compactionCount: 1 }
  }), NOW);
  assert.equal(cooling.metrics.inCooldown, true);
  assert.equal(cooling.primary, 'none');

  const freshAfterComp = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 50_000, max: MAX } },
    nativeSampleAt: NOW - 10_000,
    tokensUsed: 891_000,
    tokensSampleAt: NOW - 60_000,
    contextSummary: {
      ...baseInput().contextSummary, compactionAt: NOW - 40 * MIN,
      compactionTokensAfter: 40_000, compactionCount: 1,
      measuredTokens: 49_000, measuredAt: NOW - 6_000
    }
  }), NOW);
  assert.equal(freshAfterComp.metrics.contextTokens, 50_000, '压缩后新鲜 nativeContext 必须被采用而非旧的 compactionTokensAfter');

  const noNativeTime = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 50_000, max: MAX } },
    nativeSampleAt: null,
    contextSummary: {
      ...baseInput().contextSummary, compactionAt: NOW - 40 * MIN,
      compactionTokensAfter: 40_000, compactionCount: 1,
      measuredTokens: 48_000, measuredAt: NOW - 5_000
    }
  }), NOW);
  assert.equal(noNativeTime.metrics.contextTokens, 48_000, 'native 缺时间时继续尝试有压缩后时间戳的 ledger 候选');

  const fallbackAfter = decideContinuation(baseInput({
    nativeContext: null,
    liveRingUsage: null,
    contextSummary: {
      ...baseInput().contextSummary, compactionAt: NOW - 40 * MIN,
      compactionTokensAfter: 41_500, compactionCount: 1,
      measuredTokens: 300_000, measuredAt: NOW - 50 * MIN
    }
  }), NOW);
  assert.equal(fallbackAfter.metrics.contextTokens, 41_500, '全部候选早于压缩时间时回退 compactionTokensAfter');
  assert.equal(fallbackAfter.metrics.tokenSampleAt, NOW - 40 * MIN);
});

test('decideContinuation：压缩冷却只短路非额度提醒，月/5h 额度高危仍主推 prepare_handoff', () => {
  const coolingBase = {
    nativeContext: { tokens: { used: 42_000, max: MAX } },
    nativeSampleAt: NOW - 10_000,
    contextSummary: {
      ...baseInput().contextSummary,
      compactionAt: NOW - 10 * MIN,
      compactionTokensAfter: 42_000,
      compactionCount: 1
    }
  };
  const monthHighCooling = decideContinuation(baseInput({
    ...coolingBase,
    monthPct: 90,
    monthResetMs: NOW + 10 * 86_400_000
  }), NOW);
  assert.equal(monthHighCooling.metrics.inCooldown, true);
  assert.equal(monthHighCooling.metrics.monthHigh, true);
  assert.equal(monthHighCooling.primary, 'prepare_handoff');
  assert.notEqual(monthHighCooling.secondary, 'compact_focused');

  const fiveHourCooling = decideContinuation(baseInput({
    ...coolingBase,
    fiveHourPct: 88
  }), NOW);
  assert.equal(fiveHourCooling.metrics.inCooldown, true);
  assert.equal(fiveHourCooling.metrics.quotaHigh5h, true);
  assert.equal(fiveHourCooling.primary, 'prepare_handoff');

  const fiveHourPaceCooling = decideContinuation(baseInput({
    ...coolingBase,
    fiveHourPct: 60,
    pace: { paceKnown: true, risk: true, projectedExhaustMs: NOW + 30 * MIN }
  }), NOW);
  assert.equal(fiveHourPaceCooling.metrics.inCooldown, true);
  assert.equal(fiveHourPaceCooling.primary, 'prepare_handoff');

  const nonQuotaCooling = decideContinuation(baseInput({
    ...coolingBase,
    contextSummary: {
      ...coolingBase.contextSummary,
      compactionCount: 3,
      lastRequestAt: NOW - 40 * MIN
    },
    lastEndedAt: NOW - 40 * MIN,
    verificationSignal: true
  }), NOW);
  assert.equal(nonQuotaCooling.metrics.inCooldown, true);
  assert.equal(nonQuotaCooling.primary, 'none');
  assert.equal(nonQuotaCooling.secondary, null);
  assert.ok(nonQuotaCooling.reasonCodes.includes('suppressed'));

  const p4CandidateBase = baseInput({
    nativeContext: { tokens: { used: 380_000, max: MAX } },
    nativeSampleAt: NOW - 10_000,
    contextSummary: {
      ...baseInput().contextSummary,
      compactionAt: NOW - 10 * MIN,
      compactionTokensAfter: 380_000,
      compactionCount: 0,
      lastRequestAt: NOW - 26 * MIN
    },
    lastEndedAt: NOW - 26 * MIN,
    verificationSignal: true,
    fiveHourPct: 40,
    pace: null
  });
  const savingWithoutCooldown = decideContinuation({
    ...p4CandidateBase,
    contextSummary: { ...p4CandidateBase.contextSummary, compactionAt: 0 }
  }, NOW, CONTINUATION_POLICIES.saving);
  assert.equal(savingWithoutCooldown.metrics.inCooldown, false);
  assert.equal(savingWithoutCooldown.metrics.cacheWarmthState, 'edge');
  assert.ok(savingWithoutCooldown.metrics.contextTokens >= 0.35 * MAX && savingWithoutCooldown.metrics.contextTokens < 0.45 * savingWithoutCooldown.metrics.triggerTokens);
  assert.equal(savingWithoutCooldown.primary, 'handoff_new');
  assert.ok(savingWithoutCooldown.reasonCodes.includes('task_boundary_handoff'));

  const p4InCooldown = decideContinuation(p4CandidateBase, NOW, CONTINUATION_POLICIES.saving);
  assert.equal(p4InCooldown.metrics.inCooldown, true);
  assert.equal(p4InCooldown.primary, 'none');
  assert.equal(p4InCooldown.secondary, null);
  assert.ok(p4InCooldown.reasonCodes.includes('suppressed'));

  const busyMonthHigh = decideContinuation(baseInput({
    ...coolingBase,
    compactionPhase: 'compacting',
    monthPct: 90,
    monthResetMs: NOW + 10 * 86_400_000
  }), NOW);
  assert.equal(busyMonthHigh.primary, 'none');
  assert.ok(busyMonthHigh.reasonCodes.includes('suppressed'));
});

test('decideContinuation：P3 多代压缩、P4 阶段收口可达性与 busy 抑制', () => {
  const p3 = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 875_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 2, compactionAt: 0 }
  }), NOW);
  assert.equal(p3.primary, 'handoff_new');
  assert.equal(p3.secondary, 'compact_focused');
  assert.ok(p3.reasonCodes.includes('multi_compaction_handoff'));

  const p4Input = () => baseInput({
    nativeContext: { tokens: { used: 540_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - 26 * MIN },
    lastEndedAt: NOW - 26 * MIN,
    verificationSignal: true
  });
  const p4 = decideContinuation(p4Input(), NOW);
  assert.equal(p4.metrics.taskBoundaryScore, 4);
  assert.equal(p4.primary, 'handoff_new');
  assert.equal(p4.secondary, 'none');
  assert.ok(p4.reasonCodes.includes('task_boundary_handoff'));

  const silenceOnly = decideContinuation({ ...p4Input(), verificationSignal: false }, NOW);
  assert.equal(silenceOnly.metrics.taskBoundaryScore, 2);
  assert.equal(silenceOnly.primary, 'none');

  const busy = decideContinuation({ ...p4Input(), agentBusy: true }, NOW);
  assert.equal(busy.metrics.taskBoundaryScore, 0);
  assert.equal(busy.primary, 'none');
});

test('decideContinuation：P4 复现截图误报场景与缓存热保护、三档用量下限', () => {
  const shotLike = baseInput({
    nativeContext: { tokens: { used: 512_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - 28 * MIN, lastCacheHitRatio: 0.97 },
    lastEndedAt: NOW - 28 * MIN,
    verificationSignal: false
  });
  assert.equal(decideContinuation(shotLike, NOW).primary, 'none');

  const warmVerified = baseInput({
    nativeContext: { tokens: { used: 540_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - 5 * MIN, lastCacheHitRatio: 0.99 },
    lastEndedAt: NOW - 5 * MIN,
    verificationSignal: true
  });
  const warmRes = decideContinuation(warmVerified, NOW);
  assert.equal(warmRes.metrics.cacheWarmthState, 'warm');
  assert.equal(warmRes.metrics.taskBoundaryScore, 3);
  assert.equal(warmRes.primary, 'none', '缓存 warm 且未近线时即使验证通过也不强推新开');

  const edgeCase = baseInput({
    nativeContext: { tokens: { used: 524_288, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - 26 * MIN },
    lastEndedAt: NOW - 26 * MIN,
    verificationSignal: true
  });
  const edgeRes = decideContinuation(edgeCase, NOW);
  assert.equal(edgeRes.metrics.cacheWarmthState, 'edge');
  assert.equal(edgeRes.primary, 'handoff_new');
  assert.ok(edgeRes.reasonCodes.includes('task_boundary_handoff'));
  assert.equal(edgeRes.metrics.idleMs, 26 * MIN);
  assert.equal(edgeRes.metrics.verificationSignal, true);

  const brokenWarmTime = baseInput({
    nativeContext: { tokens: { used: 524_288, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - 5 * MIN, lastCacheHitRatio: 0.2 },
    lastEndedAt: NOW - 5 * MIN,
    verificationSignal: true
  });
  const brokenRes = decideContinuation(brokenWarmTime, NOW);
  assert.equal(brokenRes.metrics.cacheWarmthState, 'broken');
  assert.equal(brokenRes.primary, 'handoff_new');

  for (const [mode, lo, hi] of [['balanced', 0.40, 0.46], ['steady', 0.50, 0.61], ['saving', 0.30, 0.36]]) {
    const mk = (ratio) => baseInput({
      nativeContext: { tokens: { used: Math.round(MAX * ratio), max: MAX } },
      contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - 26 * MIN },
      lastEndedAt: NOW - 26 * MIN,
      verificationSignal: true
    });
    assert.equal(decideContinuation(mk(lo), NOW, CONTINUATION_POLICIES[mode]).primary, 'none', `${mode} ${lo} 不应触发`);
    assert.equal(decideContinuation(mk(hi), NOW, CONTINUATION_POLICIES[mode]).primary, 'handoff_new', `${mode} ${hi} 应触发`);
  }
});

test('computeTaskBoundaryScore 与 computeCacheProfileForModel：非订阅温度与 profile 解析', () => {
  assert.equal(computeTaskBoundaryScore({ agentBusy: true, lastEndedAt: NOW - MIN, now: NOW }), 0);
  assert.equal(computeTaskBoundaryScore({ agentBusy: false, lastEndedAt: NOW - 24 * MIN, lastRequestAt: NOW - 24 * MIN, now: NOW }), 1);
  assert.equal(computeTaskBoundaryScore({ agentBusy: false, lastEndedAt: NOW - 25 * MIN, lastRequestAt: NOW - 25 * MIN, now: NOW }), 2);
  assert.equal(computeTaskBoundaryScore({ agentBusy: false, lastEndedAt: NOW - 25 * MIN, lastRequestAt: NOW - 25 * MIN, now: NOW, verificationSignal: true }), 4);
  assert.equal(computeTaskBoundaryScore({ agentBusy: false, lastEndedAt: NOW - 5 * MIN, lastRequestAt: NOW - 5 * MIN, now: NOW, verificationSignal: true }), 3);

  const subProf = computeCacheProfileForModel({ modelKind: 'subscription', modelAlias: 'kimi-code/k3' });
  assert.equal(subProf.source, 'subscription');
  assert.equal(subProf.edgeStartMs, 25 * MIN);
  assert.equal(subProf.cliffStartMs, 30 * MIN);

  const dsProf = computeCacheProfileForModel({ modelKind: 'priced', modelAlias: 'DeepSeek/deepseek-flash' });
  assert.equal(dsProf.source, 'deepseek-default');
  assert.equal(dsProf.edgeStartMs, 30 * MIN);
  assert.equal(dsProf.cliffStartMs, 60 * MIN);

  const custom = { 'DeepSeek/deepseek-flash': { edgeStartMs: 20 * MIN, cliffStartMs: 45 * MIN, measuredAt: 123 } };
  const customProf = computeCacheProfileForModel({ modelKind: 'priced', modelAlias: 'DeepSeek/deepseek-flash', cacheProfiles: custom });
  assert.equal(customProf.source, 'measured');
  assert.equal(customProf.edgeStartMs, 20 * MIN);
  assert.equal(customProf.cliffStartMs, 45 * MIN);

  assert.equal(computeCacheProfileForModel({ modelKind: 'priced', modelAlias: 'Other/m1' }), null);
  assert.equal(computeCacheProfileForModel({ modelKind: 'priced', modelAlias: 'DS/deepseek-flash' })?.source, 'deepseek-default');
  assert.equal(computeCacheProfileForModel({ modelKind: 'priced', modelAlias: 'mydeepseek/other' }), null);

  const unprofiled = decideContinuation(baseInput({
    modelKind: 'priced',
    currentModelAlias: 'Other/m1',
    nativeContext: { tokens: { used: 540_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - 30 * MIN },
    lastEndedAt: NOW - 30 * MIN,
    verificationSignal: true
  }), NOW);
  assert.equal(unprofiled.metrics.cacheWarmthState, 'na');
  assert.equal(unprofiled.metrics.unprofiledModel, true);

  for (const [idleMin, expectedState] of [[10, 'warm'], [40, 'edge'], [70, 'cool']]) {
    const ds = decideContinuation(baseInput({
      modelKind: 'priced',
      nativeContext: { tokens: { used: 540_000, max: MAX } },
      contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - idleMin * MIN, lastCacheHitRatio: 0.98 },
      lastEndedAt: NOW - idleMin * MIN,
      cacheProfile: computeCacheProfileForModel({ modelKind: 'priced', modelAlias: 'DeepSeek/deepseek-flash' }),
      verificationSignal: true
    }), NOW);
    assert.equal(ds.metrics.cacheWarmthState, expectedState);
    assert.equal(ds.metrics.unprofiledModel, false);
    if (expectedState === 'warm') assert.equal(ds.primary, 'none', '非订阅缓存 warm 也不推新开');
    if (expectedState === 'cool') assert.equal(ds.primary, 'handoff_new');
  }

  assert.equal(computeCacheWarmth({ modelKind: 'priced', lastRequestAt: NOW - 40 * MIN, now: NOW }).state, 'na');
  assert.equal(computeCacheWarmthState({
    modelKind: 'priced', lastRequestAt: NOW - 10 * MIN, lastCacheHitRatio: 0.3, now: NOW, profile: dsProf
  }), 'broken');
});

test('decideContinuation：P3b 热缓存多次压缩且上下文重新累积（≥45% 窗口、非忙碌）建议新开', () => {
  const threshold = Math.ceil(MAX * 0.45);
  const carry = decideContinuation(baseInput({
    nativeContext: { tokens: { used: threshold, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 2, compactionAt: 0 }
  }), NOW, CONTINUATION_POLICIES.balanced);
  assert.equal(carry.metrics.cacheWarmthState, 'warm');
  assert.equal(carry.metrics.nearTrigger, false);
  assert.equal(carry.primary, 'handoff_new');
  assert.equal(carry.secondary, 'compact_focused');
  assert.deepEqual(carry.reasonCodes, ['multi_compaction_carry_handoff']);

  const below = decideContinuation(baseInput({
    nativeContext: { tokens: { used: threshold - 1, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 2, compactionAt: 0 }
  }), NOW, CONTINUATION_POLICIES.balanced);
  assert.equal(below.primary, 'none');

  const busy = decideContinuation(baseInput({
    nativeContext: { tokens: { used: threshold, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 2, compactionAt: 0 },
    agentBusy: true
  }), NOW, CONTINUATION_POLICIES.balanced);
  assert.equal(busy.primary, 'none');

  const countOne = decideContinuation(baseInput({
    nativeContext: { tokens: { used: threshold, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 1, compactionAt: 0 }
  }), NOW, CONTINUATION_POLICIES.balanced);
  assert.equal(countOne.primary, 'none');

  const savingOne = decideContinuation(baseInput({
    nativeContext: { tokens: { used: threshold, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 1, compactionAt: 0 }
  }), NOW, CONTINUATION_POLICIES.saving);
  assert.equal(savingOne.primary, 'handoff_new');
  assert.ok(savingOne.reasonCodes.includes('multi_compaction_carry_handoff'));
});

test('decideContinuation：P3c 冷/将冷长空闲且上下文≥13万建议新开（不限压缩次数；短 edge/na 不触发）', () => {
  assert.equal(COLD_HANDOFF_MIN_TOKENS, 130_000);
  const cool0 = decideContinuation(baseInput({
    nativeContext: { tokens: { used: COLD_HANDOFF_MIN_TOKENS, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 0, compactionAt: 0, lastRequestAt: NOW - 40 * MIN }
  }), NOW);
  assert.equal(cool0.metrics.cacheWarmthState, 'cool');
  assert.equal(cool0.primary, 'handoff_new');
  assert.equal(cool0.secondary, 'compact_focused');
  assert.deepEqual(cool0.reasonCodes, ['cold_cache_context_handoff']);

  const below = decideContinuation(baseInput({
    nativeContext: { tokens: { used: COLD_HANDOFF_MIN_TOKENS - 1, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 0, compactionAt: 0, lastRequestAt: NOW - 40 * MIN }
  }), NOW);
  assert.equal(below.primary, 'none');

  const broken = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 200_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 0, compactionAt: 0, lastRequestAt: NOW - 5 * MIN, lastCacheHitRatio: 0.2 }
  }), NOW);
  assert.equal(broken.metrics.cacheWarmthState, 'broken');
  assert.equal(broken.primary, 'handoff_new');
  assert.deepEqual(broken.reasonCodes, ['cold_cache_context_handoff']);

  const shortEdge = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 512_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 0, compactionAt: 0, lastRequestAt: NOW - 28 * MIN },
    lastEndedAt: NOW - 28 * MIN
  }), NOW);
  assert.equal(shortEdge.metrics.cacheWarmthState, 'edge');
  assert.equal(shortEdge.primary, 'none', '28 分钟短 edge 仍热，不得复现 12-25 误报');

  const longEdge = decideContinuation(baseInput({
    modelKind: 'priced',
    nativeContext: { tokens: { used: 200_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 0, compactionAt: 0, lastRequestAt: NOW - 45 * MIN },
    cacheProfile: { edgeStartMs: 30 * MIN, cliffStartMs: 60 * MIN }
  }), NOW);
  assert.equal(longEdge.metrics.cacheWarmthState, 'edge');
  assert.equal(longEdge.primary, 'handoff_new');
  assert.deepEqual(longEdge.reasonCodes, ['cold_cache_context_handoff']);

  const na = decideContinuation(baseInput({
    modelKind: 'priced',
    nativeContext: { tokens: { used: 300_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 0, compactionAt: 0, lastRequestAt: NOW - 60 * MIN },
    cacheProfile: null
  }), NOW);
  assert.equal(na.metrics.cacheWarmthState, 'na');
  assert.equal(na.primary, 'none');

  const coolNear = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 875_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 0, compactionAt: 0, lastRequestAt: NOW - 40 * MIN }
  }), NOW);
  assert.equal(coolNear.primary, 'handoff_new');
  assert.deepEqual(coolNear.reasonCodes, ['cold_cache_context_handoff'], '冷缓存大上下文优先于 P5b');

  const cooldown = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 200_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 0, compactionAt: NOW - 10 * MIN, lastRequestAt: NOW - 40 * MIN }
  }), NOW);
  assert.equal(cooldown.metrics.inCooldown, true);
  assert.equal(cooldown.primary, 'none');
  assert.ok(cooldown.reasonCodes.includes('suppressed'));
});

test('decideContinuation：截图会话（热缓存 3 次压缩 + 512,753/1M + 闲 606 分）命中 P3b 建议新开', () => {
  const r = decideContinuation(baseInput({
    modelKind: 'priced',
    nativeContext: { tokens: { used: 512_753, max: 1_048_576 } },
    contextSummary: {
      ...baseInput().contextSummary,
      compactionCount: 3, compactionAt: 0, compactionTokensAfter: 75_360,
      lastRequestAt: NOW - 606 * MIN, lastCacheHitRatio: 0.999
    },
    cacheProfile: { edgeStartMs: 86_415_268, cliffStartMs: 86_415_268 },
    agentBusy: false,
    lastEndedAt: NOW - 606 * MIN,
    fiveHourPct: 30,
    monthPct: 30
  }), NOW);
  assert.equal(r.metrics.cacheWarmthState, 'warm');
  assert.equal(r.metrics.nearTrigger, false);
  assert.equal(r.primary, 'handoff_new');
  assert.equal(r.secondary, 'compact_focused');
  assert.deepEqual(r.reasonCodes, ['multi_compaction_carry_handoff']);
});

test('decideContinuation：P5a/P5b/P5c 分支与三档切换', () => {
  const warm = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 875_000, max: MAX } }
  }), NOW);
  assert.equal(warm.metrics.cacheWarmthState, 'warm');
  assert.equal(warm.primary, 'compact_focused');
  assert.equal(warm.secondary, 'handoff_new');

  const p5b = decideContinuation(baseInput({
    nativeContext: { tokens: { used: 875_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, lastRequestAt: NOW - 26 * MIN }
  }), NOW);
  assert.equal(p5b.metrics.cacheWarmthState, 'edge');
  assert.equal(p5b.metrics.compactionCount, 0);
  assert.equal(p5b.primary, 'compact_focused');

  const baseC = baseInput({
    nativeContext: { tokens: { used: 875_000, max: MAX } },
    contextSummary: { ...baseInput().contextSummary, compactionCount: 1, compactionAt: 0, lastRequestAt: NOW - 26 * MIN }
  });
  const cBalanced = decideContinuation(baseC, NOW, CONTINUATION_POLICIES.balanced);
  assert.equal(cBalanced.primary, 'handoff_new');
  assert.equal(cBalanced.secondary, 'compact_focused');
  const cSteady = decideContinuation(baseC, NOW, CONTINUATION_POLICIES.steady);
  assert.equal(cSteady.primary, 'compact_focused');
  const cSaving = decideContinuation(baseC, NOW, CONTINUATION_POLICIES.saving);
  assert.ok(cSaving.reasonCodes.includes('multi_compaction_handoff'), 'saving 档 threshold=1 时 count=1 走 P3');
});

test('decideContinuation：compactionBusy 抑制与 10,000 组随机输入完备性属性', () => {
  for (const phase of ['compacting', 'queued']) {
    assert.equal(decideContinuation(baseInput({ compactionPhase: phase }), NOW).primary, 'none');
  }
  let seed = 123456789;
  const rand = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  for (let i = 0; i < 10_000; i += 1) {
    const max = [MAX, 200_000, 500_000, 1_048_576][rand(4)];
    const used = rand(Math.floor(max * 1.1));
    const compAt = rand(3) === 0 ? 0 : NOW - rand(50 * MIN);
    const policy = CONTINUATION_POLICIES[['steady', 'balanced', 'saving'][rand(3)]];
    const r = decideContinuation(baseInput({
      nativeContext: { tokens: { used, max } },
      nativeSampleAt: NOW - rand(60_000),
      compactionPhase: ['idle', 'idle', 'compacting', 'queued'][rand(4)],
      modelKind: ['subscription', 'priced', 'unpriced'][rand(3)],
      fiveHourPct: [null, 10, 40, 65, 85, 95][rand(6)],
      agentBusy: rand(3) === 0,
      contextSummary: {
        ...baseInput().contextSummary,
        compactionCount: rand(5),
        compactionAt: compAt,
        compactionTokensAfter: rand(4) === 0 ? 40_000 : null,
        lastRequestAt: NOW - rand(40 * MIN),
        lastCacheHitRatio: rand(5) === 0 ? 0.2 : 0.98
      }
    }), NOW, policy);
    assert.equal(r.primary, r.action);
    assert.ok(ACTIONS.includes(r.primary), `非法 primary: ${r.primary}`);
    assert.ok(r.secondary === null || ACTIONS.includes(r.secondary), `非法 secondary: ${r.secondary}`);
  }
});

test('decideContinuation：5h 高危全局不变量（非 P0 抑制时推荐位零 compact_focused）', () => {
  let seed = 987654321;
  const rand = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  for (let i = 0; i < 3_000; i += 1) {
    const used = 50_000 + rand(830_000);
    const r = decideContinuation(baseInput({
      nativeContext: { tokens: { used, max: MAX } },
      fiveHourPct: 80 + rand(20),
      compactionPhase: ['idle', 'idle', 'idle', 'compacting'][rand(4)],
      contextSummary: {
        ...baseInput().contextSummary,
        compactionAt: rand(3) === 0 ? 0 : NOW - rand(40 * MIN),
        compactionTokensAfter: 40_000,
        compactionCount: rand(4)
      }
    }), NOW);
    if (r.primary !== 'none') {
      assert.equal(r.primary, 'prepare_handoff');
      assert.ok(!([r.primary, r.secondary].includes('compact_focused')));
    }
  }
});

test('matchQuotaRowExact：provider: 前缀剥离、精确边界防数字串号、显式 providerId 与 null 回退', () => {
  const rows = [
    { id: 'kimi-current', label: '主' },
    { id: 'provider:Kimi For Coding', label: 'Kimi For Coding' },
    { id: 'provider:KC2', label: 'Kimi For Coding2' },
    { id: 'provider:my-alt', providerId: 'my-alt', label: '我的副号' },
    { id: 'provider:kc-b', label: '另一个显示名' }
  ];
  assert.equal(matchQuotaRowExact(rows, 'kimi-code/k3.1-pro').id, 'kimi-current');
  assert.equal(matchQuotaRowExact(rows, 'Kimi For Coding/k3.1-pro').id, 'provider:Kimi For Coding');
  assert.equal(matchQuotaRowExact(rows, 'Kimi For Coding2/k3').id, 'provider:KC2');
  assert.equal(matchQuotaRowExact(rows, 'my-alt/k3').id, 'provider:my-alt');
  assert.equal(matchQuotaRowExact(rows, 'kc-b/k3').id, 'provider:kc-b');
  assert.equal(matchQuotaRowExact([{ id: 'provider:Kimi For Coding', label: 'Kimi For Coding' }], 'Kimi For Coding2/k3'), null,
    '无分隔符数字后缀不允许前缀误配');
  assert.equal(matchQuotaRowExact([{ id: 'provider:Kimi For Coding', label: 'Kimi For Coding' }], 'Kimi For Coding (副)/k3').id, 'provider:Kimi For Coding');
  assert.equal(matchQuotaRowExact(rows, 'totally-unknown/k3'), null);
  assert.equal(matchQuotaRowExact(rows, ''), null);
  assert.equal(matchQuotaRowExact([], 'kimi-code/k3'), null);
});


test('buildCompactDraft（原模块原函数改造）：支持字符串 locale 兼容、真实锚点与反膨胀规则、空锚点诚实降级且以原光标句收尾', () => {
  const withAnchors = buildCompactDraft({
    goal: '修复登录超时 bug',
    editedFiles: Array.from({ length: 8 }, (_, i) => `/repo/f${i}.js`),
    constraints: ['不要改支付接口', '保留向后兼容'],
    locale: 'zh'
  });
  assert.ok(withAnchors.startsWith('/compact '));
  assert.ok(withAnchors.includes('修复登录超时 bug'));
  assert.ok(withAnchors.includes('/repo/f0.js'));
  assert.ok(!withAnchors.includes('/repo/f6.js'), '文件锚点最多列前 6 个');
  assert.ok(withAnchors.includes('不要改支付接口'));
  assert.ok(/未(解决|完成)|未回答/.test(withAnchors) && withAnchors.includes('AGENTS.md'));
  assert.ok(!withAnchors.includes('['));
  assert.ok(withAnchors.endsWith('：'), '保留原版「重点保留：」光标引导结尾');
  assert.equal(decideCompactDraftAction('我已经写的草稿', withAnchors).mode, 'clipboard');

  const enPrompt = buildCompactDraft({ goal: 'Fix auth', editedFiles: ['a.ts'], locale: 'en' });
  assert.ok(enPrompt.startsWith('/compact ') && enPrompt.includes('AGENTS.md'));
  const legacyEn = buildCompactDraft('en');
  assert.ok(legacyEn.startsWith('/compact ') && legacyEn.endsWith('Prioritize: '));

  const empty = buildCompactDraft({ goal: '', editedFiles: [], constraints: [], locale: 'zh' });
  assert.ok(empty.startsWith('/compact '));
  assert.ok(!empty.includes('undefined'));
  assert.ok(!empty.includes('/repo/'));
  assert.ok(empty.includes('AGENTS.md') && empty.endsWith('：'));
});

test('matchQuotaRowExact：managed:kimi-code 归主行且副行有自定义 label 时靠 providerId 命中', () => {
  const rows = [
    { id: 'kimi-current', label: '主' },
    { id: 'provider:Kimi For Coding', providerId: 'Kimi For Coding', label: '自定义备注' }
  ];
  assert.equal(matchQuotaRowExact(rows, 'managed:kimi-code/k3.2-flash')?.id, 'kimi-current');
  assert.equal(matchQuotaRowExact(rows, 'kimi-code/k3.2-flash')?.id, 'kimi-current');
  assert.equal(matchQuotaRowExact(rows, 'Kimi For Coding/k3.2-flash')?.id, 'provider:Kimi For Coding');
});

const MONTH_RESET = Date.UTC(2026, 4, 15);
const MONTH_START = MONTH_RESET - 30 * 86_400_000;
const dayAt = (days) => MONTH_START + days * 86_400_000;

test('computeMonthQuotaRisk：唯一月底预测公式 pct + (pct/已过天数)*daysLeft > 105（无固定 85 独立线、无 48h 硬线）', () => {
  assert.equal(computeMonthQuotaRisk({ monthPct: 85, monthResetMs: MONTH_RESET, now: dayAt(20) }).monthHigh, true);
  assert.equal(computeMonthQuotaRisk({ monthPct: 85, monthResetMs: MONTH_RESET, now: dayAt(20) }).reason, 'projected_over_quota');
  const r85d20 = computeMonthQuotaRisk({ monthPct: 85, monthResetMs: MONTH_RESET, now: dayAt(20) });
  assert.ok(Math.abs(r85d20.projectedAtResetPct - 127.5) < 1e-9);

  // 高水位但日均低/临近重置，撑得到 → 不报
  assert.equal(computeMonthQuotaRisk({ monthPct: 84, monthResetMs: MONTH_RESET, now: dayAt(28) }).monthHigh, false);
  assert.equal(computeMonthQuotaRisk({ monthPct: 85, monthResetMs: MONTH_RESET, now: dayAt(28.5) }).monthHigh, false);
  // 低水位猛烧 → 报
  assert.equal(computeMonthQuotaRisk({ monthPct: 60, monthResetMs: MONTH_RESET, now: dayAt(15) }).monthHigh, true);
  // 精确边界 ≤105 不报
  assert.equal(computeMonthQuotaRisk({ monthPct: 68, monthResetMs: MONTH_RESET, now: dayAt(20) }).monthHigh, false);
  // 月初 <1 天保护；第 1 天整启用
  assert.equal(computeMonthQuotaRisk({ monthPct: 20, monthResetMs: MONTH_RESET, now: dayAt(0.5) }).monthHigh, false);
  assert.equal(computeMonthQuotaRisk({ monthPct: 4, monthResetMs: MONTH_RESET, now: dayAt(1) }).monthHigh, true);
  assert.equal(computeMonthQuotaRisk({ monthPct: 0, monthResetMs: MONTH_RESET, now: dayAt(10) }).monthHigh, false);
  assert.equal(computeMonthQuotaRisk({ monthPct: 50, monthResetMs: MONTH_RESET, now: MONTH_RESET + 1 }).monthHigh, false);
});

test('decideContinuation 月高危并入与 P4 排除 na：仅订阅触发月高危、月与 5h 推荐位零压缩', () => {
  const base = {
    contextSummary: { lastInputTokens: 200_000, lastInputAt: dayAt(20) - 1000, lastRequestAt: dayAt(20) - 5 * MIN, compactionCount: 0, compactionAt: 0 },
    nativeContext: { tokens: { used: 200_000, max: 1_000_000 } }, nativeSampleAt: dayAt(20) - 1000,
    maxTokens: 1_000_000, maxContextSize: 1_000_000, modelKind: 'subscription',
    fiveHourPct: 30, agentBusy: false, lastEndedAt: dayAt(20) - 60_000, verificationSignal: false
  };
  const now = dayAt(20);
  const mHigh = decideContinuation({ ...base, monthPct: 80, monthResetMs: MONTH_RESET }, now);
  assert.equal(mHigh.metrics.monthHigh, true);
  assert.equal(mHigh.primary, 'prepare_handoff');
  assert.equal(mHigh.reasonCodes[0], 'month_high_prep_handoff');
  assert.ok(!String(mHigh.secondary).includes('compact_focused'), '月高危推荐位零压缩');

  const mOk = decideContinuation({ ...base, monthPct: 68, monthResetMs: MONTH_RESET }, now);
  assert.equal(mOk.metrics.monthHigh, false);
  assert.equal(mOk.primary, 'none');

  const nearReset = decideContinuation({
    ...base, monthPct: 59, monthResetMs: MONTH_RESET,
    contextSummary: { ...base.contextSummary, lastInputAt: dayAt(29.5) - 1000 }
  }, dayAt(29.5));
  assert.equal(nearReset.metrics.monthHigh, false);

  const pricedMonth = decideContinuation({ ...base, modelKind: 'priced', monthPct: 95, monthResetMs: MONTH_RESET }, now);
  assert.equal(pricedMonth.metrics.monthHigh, false);
  assert.notEqual(pricedMonth.primary, 'prepare_handoff');

  // P4 排除 na：未标定非订阅模型 used 60% 非近线即使验证信号 true 也不推新开
  const naP4 = decideContinuation({
    contextSummary: { lastInputTokens: 600_000, lastInputAt: now - 50_000, lastRequestAt: now - 60_000, compactionCount: 0, compactionAt: 0 },
    maxTokens: 1_000_000, maxContextSize: 1_000_000, modelKind: 'priced', cacheProfile: null,
    lastRequestAt: now - 60_000, fiveHourPct: null, agentBusy: false, lastEndedAt: now - 50_000, verificationSignal: true
  }, now);
  assert.equal(naP4.metrics.cacheWarmthState, 'na');
  assert.equal(naP4.primary, 'none', 'na 缓存未知不得当非热触发 P4 新开');

  for (const kind of ['edge', 'cool', 'broken']) {
    const minutes = kind === 'edge' ? 26 : kind === 'cool' ? 31 : 5;
    const ratio = kind === 'broken' ? 0.2 : 0.99;
    const r = decideContinuation({
      contextSummary: { lastInputTokens: 600_000, lastInputAt: now - 50_000, lastRequestAt: now - minutes * MIN, lastCacheHitRatio: ratio, compactionCount: 0, compactionAt: 0 },
      maxTokens: 1_000_000, maxContextSize: 1_000_000, modelKind: 'priced',
      cacheProfile: { edgeStartMs: 20 * MIN, cliffStartMs: 30 * MIN },
      lastRequestAt: now - minutes * MIN, lastCacheHitRatio: ratio, fiveHourPct: null, agentBusy: false, lastEndedAt: now - 50_000, verificationSignal: true
    }, now);
    assert.equal(r.metrics.cacheWarmthState, kind);
    assert.equal(r.primary, 'handoff_new', `${kind} 仍应触发 P4`);
  }
});

test('cacheWarmthColorPair：暖橙→琥珀→冰蓝连续插值、深浅双色锚点与 broken/na 固定色', async () => {
  const { cacheWarmthColorPair } = await import('../src/usage-center/reminder.js');
  const E = 25 * 60_000;
  const C = 30 * 60_000;
  const hexRe = /^#[0-9a-f]{6}$/;
  const hexLerp = (a, b, t) => {
    const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
    const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
    return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
  };

  const start = cacheWarmthColorPair({ cacheWarmthState: 'warm', idleMs: 0, edgeStartMs: E, cliffStartMs: C });
  assert.deepEqual(start, { light: '#ea580c', dark: '#f97316' });
  const edge = cacheWarmthColorPair({ cacheWarmthState: 'edge', idleMs: E, edgeStartMs: E, cliffStartMs: C });
  assert.deepEqual(edge, { light: '#ca8a04', dark: '#eab308' });
  const cold = cacheWarmthColorPair({ cacheWarmthState: 'cool', idleMs: C, edgeStartMs: E, cliffStartMs: C });
  assert.deepEqual(cold, { light: '#0284c7', dark: '#38bdf8' });
  assert.deepEqual(cacheWarmthColorPair({ cacheWarmthState: 'warm', idleMs: E, edgeStartMs: E, cliffStartMs: C }), edge, 'warm 到边界颜色连续贴合 edge 锚点');

  for (const t of [0.25, 0.5, 0.75]) {
    const got = cacheWarmthColorPair({ cacheWarmthState: 'warm', idleMs: E * t, edgeStartMs: E, cliffStartMs: C });
    assert.deepEqual(got, { light: hexLerp('#ea580c', '#ca8a04', t), dark: hexLerp('#f97316', '#eab308', t) }, `warm t=${t} 线性插值`);
  }
  const midEdge = cacheWarmthColorPair({ cacheWarmthState: 'edge', idleMs: (E + C) / 2, edgeStartMs: E, cliffStartMs: C });
  assert.deepEqual(midEdge, { light: hexLerp('#ca8a04', '#0284c7', 0.5), dark: hexLerp('#eab308', '#38bdf8', 0.5) }, 'edge 半程插值');
  assert.notEqual(cacheWarmthColorPair({ cacheWarmthState: 'warm', idleMs: E * 0.2 }).light,
    cacheWarmthColorPair({ cacheWarmthState: 'warm', idleMs: E * 0.8 }).light, '不同分钟颜色确实不同');

  const brokenA = cacheWarmthColorPair({ cacheWarmthState: 'broken', idleMs: 0 });
  const brokenB = cacheWarmthColorPair({ cacheWarmthState: 'broken', idleMs: 99_999_999 });
  assert.deepEqual(brokenA, { light: '#dc2626', dark: '#f87171' });
  assert.deepEqual(brokenA, brokenB, 'broken 不随时间插值');
  const na = cacheWarmthColorPair({ cacheWarmthState: 'na', idleMs: 120_000 });
  assert.deepEqual(na, { light: '#6b7280', dark: '#9ca3af' });
  for (const pair of [start, edge, cold, brokenA, na]) {
    assert.match(pair.light, hexRe);
    assert.match(pair.dark, hexRe);
  }
  const custom = cacheWarmthColorPair({ cacheWarmthState: 'edge', idleMs: 15 * 60_000, edgeStartMs: 10 * 60_000, cliffStartMs: 20 * 60_000 });
  assert.deepEqual(custom, { light: hexLerp('#ca8a04', '#0284c7', 0.5), dark: hexLerp('#eab308', '#38bdf8', 0.5) }, '自定义 profile 阈值生效');
});

test('compactionStatusColorPair：0 绿、1 琥珀、>=2 红（非告警 actionable=false 中性灰），负数/非有限/非法值回退绿', () => {
  const green = { light: '#16a34a', dark: '#4ade80' };
  const amber = { light: '#ca8a04', dark: '#eab308' };
  const red = { light: '#dc2626', dark: '#f87171' };
  const neutral = { light: '#6b7280', dark: '#9ca3af' };
  const hexRe = /^#[0-9a-f]{6}$/;

  assert.deepEqual(compactionStatusColorPair({ compactionCount: 0 }), green);
  assert.deepEqual(compactionStatusColorPair({ compactionCount: 1 }), amber);
  assert.deepEqual(compactionStatusColorPair({ compactionCount: 2 }), red);
  assert.deepEqual(compactionStatusColorPair({ compactionCount: 3 }), red);
  assert.deepEqual(compactionStatusColorPair({ compactionCount: 2, actionable: false }), neutral);
  assert.deepEqual(compactionStatusColorPair({ compactionCount: 3, actionable: false }), neutral);
  assert.deepEqual(compactionStatusColorPair({ compactionCount: 1, actionable: false }), amber);
  assert.deepEqual(compactionStatusColorPair({ compactionCount: 0, actionable: false }), green);
  for (const bad of [-1, -0.5, NaN, Infinity, -Infinity, undefined, null, 'abc', '', 'not-a-number']) {
    assert.deepEqual(compactionStatusColorPair({ compactionCount: bad }), green, `非法值 ${String(bad)} 回退绿`);
  }
  assert.deepEqual(compactionStatusColorPair(), green);
  assert.deepEqual(compactionStatusColorPair({}), green);
  for (const pair of [green, amber, red]) {
    assert.match(pair.light, hexRe);
    assert.match(pair.dark, hexRe);
  }
});

test('decideContinuation：nativeContext/liveRing 的 used 为 null 或空串时不当作 0 抢占真实上下文', () => {
  const now = new Date('2026-12-24T10:00:00').getTime();
  const ctx = { lastInputTokens: 500_000, lastInputAt: now, compactionAt: 0 };
  const base = {
    modelKind: 'subscription',
    contextSummary: ctx,
    nativeSampleAt: now,
    liveRingUsage: null,
    maxTokens: 1_000_000,
    lastRequestAt: now,
    now
  };
  const rNull = decideContinuation({ ...base, nativeContext: { tokens: { used: null, max: 1_000_000 } } }, now, CONTINUATION_POLICIES.balanced);
  assert.equal(rNull.metrics.contextTokens, 500_000, 'null used 不得变 0 抢占真实候选');
  const rEmpty = decideContinuation({ ...base, nativeContext: { tokens: { used: '', max: 1_000_000 } } }, now, CONTINUATION_POLICIES.balanced);
  assert.equal(rEmpty.metrics.contextTokens, 500_000, '空串 used 不得变 0 抢占');
  const rRing = decideContinuation({ ...base, liveRingUsage: { used: null, max: 1_000_000 } }, now, CONTINUATION_POLICIES.balanced);
  assert.equal(rRing.metrics.contextTokens, 500_000, 'liveRing used=null 不得变 0 抢占');
});

test('computeMonthQuotaRisk：3/31 类月末锚点回推不溢出（应为 2/28 而非 3/3）', () => {
  const reset = new Date(2026, 2, 31, 0, 0, 0).getTime();
  const now = new Date(2026, 2, 1, 12, 0, 0).getTime();
  const r = computeMonthQuotaRisk({ monthPct: 90, monthResetMs: reset, now });
  assert.equal(r.monthHigh, true, '真起点 2/28 已过 1.5 天，90% 预测必超 105%');
  assert.ok(r.projectedAtResetPct > 105);
});

test('computeCacheWarmthState：冷会话续上后先 warming，命中率达 0.5 再转 warm，热会话续聊不闪 warming', () => {
  const T = 100_000_000;
  const phase1 = {
    modelKind: 'subscription',
    lastRequestAt: T - 45 * MIN,
    lastCacheHitRatio: 0.9,
    lastTurnPromptAt: T - 2 * MIN,
    lastTurnPromptGapMs: 43 * MIN,
    active: true,
    now: T
  };
  assert.equal(computeCacheWarmthState(phase1), 'warming', '冷会话新提问回包前显示 warming 而非缓存冷');
  assert.equal(computeCacheWarmthState({ ...phase1, active: false }), 'cool', '非活跃时不强行 warming，落回 cool');

  const phase2 = {
    ...phase1,
    lastTurnPromptAt: T - 5 * MIN,
    lastTurnPromptGapMs: 38 * MIN,
    lastRequestAt: T - 1 * MIN,
    lastCacheHitRatio: 0.15
  };
  assert.equal(computeCacheWarmthState(phase2), 'warming', '冷续首轮回包低命中仍 warming');
  assert.equal(computeCacheWarmthState({ ...phase2, lastCacheHitRatio: 0.5 }), 'warm', '命中率达 0.5 门槛即转 warm');
  assert.equal(computeCacheWarmthState({ ...phase2, lastCacheHitRatio: 0.96 }), 'warm', '高命中回包后转 warm');

  assert.equal(computeCacheWarmthState({ ...phase1, lastRequestAt: T - 5 * MIN, lastTurnPromptAt: T - 3 * MIN, lastTurnPromptGapMs: 5 * MIN }), 'warm', '热会话正常续聊保持 warm');
  assert.equal(computeCacheWarmthState({ ...phase1, lastTurnPromptAt: T - 35 * MIN, lastRequestAt: T - 80 * MIN, lastTurnPromptGapMs: 45 * MIN }), 'cool', '提问后超 cliff 未回包不再滞留 warming');
  assert.equal(computeCacheWarmthState({ ...phase2, lastTurnPromptAt: T - 60 * MIN, lastTurnPromptGapMs: 65 * MIN, lastRequestAt: T - 32 * MIN }), 'cool', '低命中超 cliff 兜底退出 warming');

  const profile = { edgeStartMs: 30 * MIN, cliffStartMs: 60 * MIN };
  const pricedBase = { modelKind: 'priced', profile, lastRequestAt: T - 40 * MIN, lastCacheHitRatio: 0.9, lastTurnPromptAt: T - 5 * MIN, active: true, now: T };
  assert.equal(computeCacheWarmthState({ ...pricedBase, lastTurnPromptGapMs: 35 * MIN }), 'edge', '非订阅按 profile 60m 冷线判断，35m 间隔不算冷起步');
  assert.equal(computeCacheWarmthState({ ...pricedBase, lastTurnPromptGapMs: 65 * MIN, lastRequestAt: T - 70 * MIN }), 'warming', '非订阅超 60m 冷起步同样进入 warming');
  assert.equal(computeCacheWarmthState({ modelKind: 'priced', lastRequestAt: T - 40 * MIN, lastTurnPromptAt: T - 5 * MIN, lastTurnPromptGapMs: 35 * MIN, active: true, now: T }), 'na', '非订阅无 profile 仍为 na');
});

test('decideContinuation 与 cacheWarmthColorPair：warming 期间不推冷交接/冷压缩并给暖橙色', async () => {
  const { cacheWarmthColorPair } = await import('../src/usage-center/reminder.js');
  const promptAt = NOW - 2 * MIN;
  const ctxFor = (patch = {}) => ({
    ...baseInput().contextSummary,
    lastRequestAt: NOW - 45 * MIN,
    lastCacheHitRatio: 0.9,
    lastTurnPromptAt: promptAt,
    lastTurnPromptGapMs: 43 * MIN,
    compactionCount: 0,
    compactionAt: 0,
    ...patch
  });
  for (const compactionCount of [0, 1]) {
    const res = decideContinuation(baseInput({
      agentBusy: true,
      lastEndedAt: NOW - 10 * MIN,
      nativeContext: { tokens: { used: 900_000, max: MAX } },
      contextSummary: ctxFor({ compactionCount })
    }), NOW, CONTINUATION_POLICIES.balanced);
    assert.equal(res.metrics.cacheWarmthState, 'warming');
    assert.equal(res.primary, 'none');
    assert.ok(!res.reasonCodes.some((c) => ['cold_cache_context_handoff', 'first_cold_compact_cost_note', 'second_cold_branch', 'task_boundary_handoff'].includes(c)));
  }

  const warmResume = decideContinuation(baseInput({
    contextSummary: ctxFor({ lastRequestAt: NOW - 1 * MIN, lastCacheHitRatio: 0.97, lastTurnPromptAt: NOW - 5 * MIN, lastTurnPromptGapMs: 38 * MIN })
  }), NOW, CONTINUATION_POLICIES.balanced);
  assert.equal(warmResume.metrics.cacheWarmthState, 'warm');

  assert.deepEqual(cacheWarmthColorPair({ cacheWarmthState: 'warming' }), { light: '#ea580c', dark: '#f97316' });
});
