import { createPriceClassifier } from '../src/usage-center/pricing.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFileState, ingestChunk, mergeSummaries } from '../src/usage-center/wire-ledger.js';
import { usageDayKey } from '../src/metrics.js';

const DAY = '2026-12-24';
const T1 = new Date('2026-12-24T10:00:00').getTime();
const T2 = new Date('2026-12-25T10:00:00').getTime();
const encoder = new TextEncoder();
const line = (value) => `${JSON.stringify(value)}\n`;
const step = (type, turnId, time = T1, model = 'deepseek/deepseek-flash') => line({
  type: 'context.append_loop_event', time,
  event: { type, turnId, step: 1, model, time }
});
const usage = (patch = {}) => line({
  type: 'usage.record', time: T1, model: 'deepseek/deepseek-flash', usageScope: 'turn',
  usage: { inputOther: 10, inputCacheRead: 20, inputCacheCreation: 0, output: 5 },
  ...patch
});
const priced = (modelKey, b) => ({
  kind: 'priced', costNano: b[0] * 100 + b[1] * 10 + b[3], pricedTokens: b.reduce((a, n) => a + n, 0),
  bucketCostNano: { inputOther: b[0] * 100, cacheRead: b[1] * 10, cacheWrite: 0, output: b[3] },
  modelKey
});
const classifyUsage = (modelKey, b) => {
  if (modelKey.startsWith('kimi')) return { kind: 'subscription', costNano: 0, pricedTokens: 0 };
  if (modelKey.startsWith('other')) return { kind: 'unpriced', costNano: 0, pricedTokens: 0 };
  if (b.some((n) => !Number.isSafeInteger(n) || n < 0)) return { kind: 'unreadable', costNano: 0, pricedTokens: 0 };
  return priced(modelKey, b);
};

test('ledger：createFileState 提供全新可序列化状态，半行不消费', () => {
  const state = createFileState();
  assert.equal(state.offset, 0);
  assert.deepEqual(state.summary.sessionMain.totalB, [0, 0, 0, 0]);
  const partial = usage().slice(0, 30);
  assert.deepEqual(ingestChunk(state, partial, { classifyUsage }), { state, bytesConsumed: 0 });
  assert.equal(state.offset, 0);
  assert.deepEqual(state.summary.daily, {});
  const rest = usage().slice(30);
  const result = ingestChunk(state, partial + rest, { classifyUsage });
  assert.equal(result.bytesConsumed, encoder.encode(usage()).length);
  assert.equal(state.offset, result.bytesConsumed);
  assert.equal(state.summary.daily[DAY].requests, 1);
});

test('ledger：四种 scope、unassigned、主子代理与畸形原始桶分流', () => {
  const state = createFileState();
  const text = step('step.begin', 7)
    + usage({ agentId: 'main' })
    + usage({ usageScope: 'session', agentId: 'main' })
    + usage({ usageScope: 'prediction', agentId: 'main' })
    + usage({ usageScope: 'turn', agentId: 'worker' })
    + step('step.end', 7)
    + usage({ usageScope: 'turn', agentId: 'main' })
    + usage({ model: 'other/x', usageScope: 'session' })
    + usage({ usage: { inputOther: 'bad-non-number', inputCacheRead: 0, inputCacheCreation: 0, output: 2 } });
  ingestChunk(state, text, { classifyUsage });
  const day = state.summary.daily[DAY];
  assert.deepEqual(day.scopes, { turnMain: 1, turnSub: 1, session: 2, prediction: 1, unassigned: 2 });
  assert.equal(day.requests, 7);
  assert.equal(day.subTokens, 35);
  assert.equal(day.unpricedCount, 1);
  assert.equal(day.unreadableCount, 1);
  assert.equal(state.summary.unassignedCount, 2);
  assert.equal(state.summary.costByDay[DAY].groupNano.mainTurn, 1205);
  assert.equal(state.summary.costByDay[DAY].groupNano.subagent, 1205);
  assert.equal(state.summary.costByDay[DAY].groupNano.background, 3 * 1205);
  assert.equal(state.summary.costByDay[DAY].hasUnpricedOrUnreadable, true);
  assert.equal(state.summary.context.lastInputTokens, 30);
});

test('ledger：缺计价器默认不可读，但合法 Token 仍计总账', () => {
  const state = createFileState();
  ingestChunk(state, usage({ usageScope: 'session' }));
  const day = state.summary.daily[DAY];
  assert.equal(day.b[0], 10);
  assert.equal(day.unreadableCount, 1);
  assert.equal(day.costNano, 0);
});

test('ledger：字节预筛不让正文和工具行进入 JSON.parse', () => {
  const original = JSON.parse;
  let calls = 0;
  JSON.parse = (...args) => { calls += 1; return original(...args); };
  try {
    const state = createFileState();
    ingestChunk(state, line({ type: 'content.part', text: '中文正文与 emoji 😀' })
      + line({ type: 'tool.call', args: { huge: 'x'.repeat(10000) } })
      + line({ type: 'tool.result', result: 'ok' })
      + usage({ usageScope: 'session' }), { classifyUsage });
    assert.equal(calls, 1);
  } finally {
    JSON.parse = original;
  }
});

test('ledger：任意字节切分与整块结果完全相等，offset 为总字节数', () => {
  const text = line({ type: 'content.part', text: '中文😀'.repeat(200) })
    + step('step.begin', 1)
    + usage({ agentId: 'main' })
    + line({ type: 'config.update', modelAlias: 'deepseek/deepseek-v4-pro' })
    + usage({ model: '__secondary__', agentId: 'worker' })
    + step('step.end', 1)
    + line({ type: 'turn.ended', turnId: 1, time: T1 + 10, reason: 'done' });
  const bytes = encoder.encode(text);
  const whole = createFileState();
  ingestChunk(whole, bytes, { classifyUsage, activationAt: T1 - 1 });
  for (const size of [1, 7, 1000, 4 * 1024 * 1024]) {
    const split = createFileState();
    let start = 0;
    let end = 0;
    while (end < bytes.length) {
      end = Math.min(bytes.length, end + size);
      const result = ingestChunk(split, bytes.subarray(start, end), { classifyUsage, activationAt: T1 - 1 });
      start += result.bytesConsumed;
    }
    assert.deepEqual(split.summary, whole.summary, `chunk=${size}`);
    assert.equal(split.offset, bytes.length);
  }
});

test('ledger：config.update 不被 thinkingEffort 清空，__secondary__ 回填', () => {
  const state = createFileState();
  ingestChunk(state, line({ type: 'config.update', modelAlias: 'deepseek/deepseek-v4-pro' })
    + line({ type: 'config.update', thinkingEffort: 'high' })
    + usage({ model: '__secondary__', usageScope: 'session' }), { classifyUsage });
  assert.equal(state.lastConfigModelAlias, 'deepseek/deepseek-v4-pro');
  assert.deepEqual(state.summary.daily[DAY].models['deepseek/deepseek-v4-pro'], [10, 20, 0, 5]);
});

test('ledger：turn.ended 数字键归一且幂等，后续更大轮隐式闭合', () => {
  const state = createFileState();
  ingestChunk(state, step('step.begin', 1) + usage()
    + line({ type: 'turn.ended', turnId: 1, time: T1 + 100, reason: 'done' })
    + line({ type: 'turn.ended', turnId: '1', time: T1 + 200, reason: 'duplicate' })
    + step('step.begin', 2) + usage({ time: T1 + 300 })
    + step('step.begin', 4, T1 + 400) + usage({ time: T1 + 500 })
    + step('step.begin', 5, T1 + 600), { classifyUsage, activationAt: T1 + 50 });
  assert.equal(state.summary.sessionMain.settledTurnCount, 3);
  assert.equal(state.summary.turnOrder.length, 3);
  assert.equal(state.summary.turns['1'].endedAt, T1 + 100);
  assert.equal(state.summary.turns['1'].reason, 'done');
  assert.equal(state.summary.turns['2'].implicitClosed, true);
  assert.equal(state.summary.sessionMain.costNano, 3615);
  assert.equal(state.summary.sessionMain.preActivationCostNano, 0);
  assert.equal(state.summary.sessionMain.startedAt, T1);
});

test('ledger：settled 后迟到同轮 usage 不丢金额且不双计轮数', () => {
  const state = createFileState();
  const text = step('step.begin', 1) + usage()
    + line({ type: 'turn.ended', turnId: 1, time: T1 + 10 })
    + step('step.begin', 1, T1 + 20) + usage({ time: T1 + 30 });
  ingestChunk(state, text, { classifyUsage, activationAt: T1 + 25 });
  assert.equal(state.summary.sessionMain.settledTurnCount, 1);
  assert.equal(state.summary.sessionMain.costNano, 2410);
  assert.equal(state.summary.sessionMain.preActivationCostNano, 1205);
  assert.equal(state.summary.turns['1'].costNano, 2410);
  assert.deepEqual(state.summary.sessionMain.totalB, [20, 40, 0, 10]);
});

test('ledger：超过 100 轮 LRU 后 sessionMain 保留全部轮合计', () => {
  const state = createFileState();
  let text = '';
  for (let turn = 1; turn <= 101; turn += 1) {
    text += step('step.begin', turn, T1 + turn) + usage({ time: T1 + turn })
      + line({ type: 'turn.ended', turnId: turn, time: T1 + turn + 1 });
  }
  ingestChunk(state, text, { classifyUsage });
  assert.equal(Object.keys(state.summary.turns).length, 100);
  assert.equal(state.summary.turnOrder.length, 100);
  assert.equal(state.summary.turns['1'], undefined);
  assert.equal(state.summary.sessionMain.settledTurnCount, 101);
  assert.equal(state.summary.sessionMain.costNano, 101 * 1205);
  assert.deepEqual(state.summary.sessionMain.totalB, [1010, 2020, 0, 505]);
});

test('ledger：损坏行、非法时间与 context 指标更新', () => {
  const state = createFileState();
  const text = '{"type":"usage.record"\n'
    + usage({ time: 0 })
    + line({ type: 'token_counting.measured', time: T1, tokens: 123 })
    + line({ type: 'token_counting.turn_recorded', time: T1 + 1, tokens: 100 })
    + line({ type: 'context.apply_compaction', time: T1 + 2, tokensAfter: 80 });
  ingestChunk(state, text);
  assert.equal(state.summary.corruptLineCount, 2);
  const expectedCtx = {
    measuredTokens: 123, measuredAt: T1,
    turnRecordedTokens: 100, turnRecordedAt: T1 + 1,
    lastInputTokens: null, lastInputAt: 0,
    compactionTokensAfter: 80, compactionAt: T1 + 2,
    compactionTokensBefore: null,
    lastRequestAt: 0, lastCacheHitRatio: null,
    recentStepDeltas: [], lastModelAlias: '', lastModelAliasAt: 0
  };
  for (const [k, v] of Object.entries(expectedCtx)) assert.deepEqual(state.summary.context[k], v);
});

test('ledger：__proto__ 模型键不污染原型且正常入账', () => {
  const state = createFileState();
  ingestChunk(state, usage({ model: '__proto__', usageScope: 'session' }), { classifyUsage });
  assert.equal(Object.prototype.inputOther, undefined);
  assert.equal(Object.hasOwn(state.summary.daily[DAY].models, '__proto__'), true);
  assert.deepEqual(state.summary.daily[DAY].models.__proto__, [10, 20, 0, 5]);
});

test('mergeSummaries：范围/环比/全日期、日序列与模型和 scope 汇总', () => {
  const a = createFileState();
  ingestChunk(a, usage({ usageScope: 'session', time: T1 }) + usage({ usageScope: 'session', time: T2, model: 'other/m' }), { classifyUsage });
  const b = createFileState({ isMain: false, agentName: 'agent-1' });
  ingestChunk(b, usage({ usageScope: 'prediction', time: T2, usage: { inputOther: 1, inputCacheRead: 2, inputCacheCreation: 0, output: 3 } }), { classifyUsage });
  const records = [
    { sessionId: 'session_a', agentName: 'main', isMain: true, cwdName: 'alpha', summary: a.summary },
    { sessionId: 'session_a', agentName: 'agent-1', isMain: false, cwdName: 'alpha', state: b }
  ];
  const merged = mergeSummaries(records, {
    fromDay: '2026-12-23', toDay: DAY, prevFromDay: '2026-12-25', prevToDay: '2026-12-25', todayKey: DAY
  });
  assert.equal(merged.todayKey, DAY);
  assert.deepEqual(merged.range, { fromDay: '2026-12-23', toDay: DAY });
  assert.equal(merged.hasData, true);
  assert.deepEqual(merged.rangeKpis.b, [10, 20, 0, 5]);
  assert.equal(merged.rangeKpis.cacheHitPercent, (20 / 30) * 100);
  assert.equal(merged.rangeKpis.avgTokensPerRequest, 35);
  assert.deepEqual(merged.prevRangeKpis.b, [11, 22, 0, 8]);
  assert.deepEqual(merged.allTimeKpis.b, [21, 42, 0, 13]);
  assert.deepEqual(merged.bucketTotals, [10, 20, 0, 5]);
  assert.equal(merged.dailySeries.length, 2);
  assert.equal(merged.dailySeries[0].hasData, false);
  assert.equal(merged.dailySeries[0].cacheHitPercent, null);
  assert.equal(merged.dailySeries[1].avgTokens, 35);
  assert.deepEqual(merged.modelsTable.map((row) => row.model), ['deepseek/deepseek-flash']);
  assert.deepEqual(merged.scopeTable, { turnMain: 0, turnSub: 0, session: 1, prediction: 0, unassigned: 0 });
  const all = mergeSummaries(records, { todayKey: DAY });
  assert.deepEqual(all.range, { fromDay: DAY, toDay: '2026-12-25' });
  assert.equal(all.dailySeries.length, 2);
});

test('mergeSummaries：今日 DeepSeek Hero 真零与 Top5 对账/排除计数', () => {
  const records = [];
  for (let i = 0; i < 7; i += 1) {
    const state = createFileState();
    ingestChunk(state, usage({ usageScope: i % 2 ? 'session' : 'prediction', time: T1,
      usage: { inputOther: i + 1, inputCacheRead: 0, inputCacheCreation: 0, output: 0 } }), { classifyUsage });
    records.push({ sessionId: `session_${i}`, cwdName: `p${i}`, summary: state.summary });
  }
  const zero = createFileState();
  ingestChunk(zero, usage({ model: 'other/x', usageScope: 'session' }), { classifyUsage });
  records.push({ sessionId: 'session_zero', summary: zero.summary });
  const empty = createFileState();
  records.push({ sessionId: 'session_empty', summary: empty.summary });
  const merged = mergeSummaries(records, { fromDay: DAY, toDay: DAY, todayKey: DAY });
  assert.equal(merged.todayDeepseek.costNano, 100 * (1 + 2 + 3 + 4 + 5 + 6 + 7));
  assert.equal(merged.todayDeepseek.pricedTokens, 28);
  assert.equal(merged.todayDeepseek.calls, 7);
  assert.deepEqual(merged.todayDeepseek.bucketAmountsNano, { inputOther: 2800, cacheRead: 0, output: 0 });
  assert.equal(merged.todayDeepseek.unpricedCount, 1);
  assert.equal(merged.topSessions.items.length, 5);
  assert.equal(merged.topSessions.items[0].sessionId, 'session_6');
  assert.equal(merged.topSessions.totalSessions, 9);
  assert.equal(merged.topSessions.readSessions, 9);
  assert.equal(merged.topSessions.excludedCount, 1);
  const sum = merged.topSessions.items[0].groupNano;
  assert.equal(merged.topSessions.items[0].costNano, sum.mainTurn + sum.subagent + sum.background);
  assert.equal(merged.topSessions.items[0].shortId, '6');

  const emptyView = mergeSummaries([], { todayKey: DAY });
  assert.equal(emptyView.hasData, false);
  assert.deepEqual(emptyView.todayDeepseek, {
    costNano: 0, pricedTokens: 0,
    bucketAmountsNano: { inputOther: 0, cacheRead: 0, output: 0 },
    models: [], calls: 0, unpricedCount: 0, unreadableCount: 0,
    cacheSavedNano: 0, peakCostNano: 0, offPeakCostNano: 0
  });
  assert.equal(emptyView.rangeKpis.cacheHitPercent, null);
});


test('订阅模型负 inputOther 抵扣保留其他三桶且不污染按量 Hero', () => {
  const state = createFileState({ isMain: true, agentName: 'main', sessionId: 'session_neg' });
  const usageLines = [
    { type: 'usage.record', agentId: 'main', model: 'kimi-code/k3.1-pro', usageScope: 'turn', time: 1700000001000,
      usage: { inputOther: -8, inputCacheRead: 127725, inputCacheCreation: 5120, output: 431 } },
    { type: 'usage.record', agentId: 'main', model: 'kimi-code/k3.1-pro', usageScope: 'turn', time: 1700000002000,
      usage: { inputOther: -4, inputCacheRead: 1000, inputCacheCreation: 0, output: 10 } }
  ].map(o => JSON.stringify(o)).join('\n') + '\n';
  // 只提供订阅分类器（与 pricing.js createPriceClassifier 一致行为）
  const classifier = createPriceClassifier({
    modelMap: { 'kimi-code/k3.1-pro': { provider: 'managed:kimi-code', model: 'k3.1-pro', maxContextSize: 1000000 } },
    providerMap: { 'managed:kimi-code': { type: 'kimi', base_url: 'https://api.kimi.com/coding/v1' } }
  });
  const res = ingestChunk(state, usageLines, { classifyUsage: classifier.classifyUsage, activationAt: 0 });
  const s = res.state.summary;
  const day = Object.keys(s.daily)[0];
  assert.deepEqual(s.daily[day].b, [0, 128725, 5120, 441], '负 inputOther 单桶钳 0，缓存读/写/输出桶必须保留不归零');
  assert.equal(s.daily[day].unreadableCount, 0, '服务端抵扣负值不按不可读整条丢弃');
  assert.equal(s.daily[day].api.unreadableCount, 0, '订阅抵扣不产生按量 Hero 的不可读未计入提示');
  assert.equal(s.daily[day].api.calls, 0, '订阅调用不计入按量 Hero 调用');
});

test('ledger：构建 idToTurn 映射（step.begin uuid 与 toolCallId）且 tool.call 大参数不进 JSON.parse', () => {
  const state = createFileState({ isMain: true, agentName: 'main', sessionId: 'session_ids' });
  const lines = [
    { type: 'context.append_loop_event', agentId: 'main', time: 1700000000000, event: { type: 'step.begin', turnId: 5, step: 1, uuid: 'step-uuid-abc', time: 1700000000000 } },
    { type: 'context.append_loop_event', agentId: 'main', time: 1700000000100, event: { type: 'tool.call', turnId: 5, step: 1, toolCallId: 'call_tool_xyz_1', uuid: 'call-ev-1', args: { content: '正文'.repeat(20000) }, time: 1700000000100 } },
    { type: 'context.append_loop_event', agentId: 'main', time: 1700000000200, event: { type: 'tool.call', turnId: 5, step: 1, toolCallId: 'call_tool_xyz_2', uuid: 'call-ev-2', args: { big: 'z'.repeat(50000) }, time: 1700000000200 } },
    { type: 'usage.record', agentId: 'main', model: 'DeepSeek/deepseek-flash', usageScope: 'turn', time: 1700000000300, usage: { inputOther: 100, inputCacheRead: 0, inputCacheCreation: 0, output: 10 } },
    { type: 'turn.ended', agentId: 'main', turnId: 5, reason: 'completed', time: 1700000000400 }
  ];
  const text = lines.map(l => JSON.stringify(l)).join('\n') + '\n';
  const origParse = JSON.parse;
  let toolCallParsed = 0;
  JSON.parse = (...args) => {
    const sArg = String(args[0]);
    if (sArg.includes('"tool.call"') && sArg.includes('"args"')) toolCallParsed += 1;
    return origParse(...args);
  };
  try {
    ingestChunk(state, text, { classifyUsage: createPriceClassifier({
      modelMap: { 'DeepSeek/deepseek-flash': { provider: 'DeepSeek', model: 'deepseek-flash' } },
      providerMap: { 'DeepSeek': { type: 'openai', base_url: 'https://api.deepseek.com' } }
    }).classifyUsage, activationAt: 0 });
  } finally {
    JSON.parse = origParse;
  }
  assert.equal(toolCallParsed, 0, 'tool.call 行参数体绝不进入 JSON.parse');
  assert.equal(state.summary.idToTurn['step-uuid-abc'], '5');
  assert.equal(state.summary.idToTurn['call_tool_xyz_1'], '5');
  assert.equal(state.summary.idToTurn['call_tool_xyz_2'], '5');
  assert.ok(state.summary.turns['5'] && state.summary.turns['5'].settled === true);
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(state)), '包含 idToTurn 的状态可 JSON 序列化');
});


test('ledger v4：压缩次数/代际字段累计、begin/cancel 预筛与 durationMs 配对', () => {
  const state = createFileState({ isMain: true, agentName: 'main', sessionId: 's-v4' });
  const beginOnly = line({ type: 'full_compaction.begin', time: T1, source: 'auto' });
  ingestChunk(state, beginOnly, { classifyUsage });
  assert.deepEqual(state.lastCompBegin, { at: T1, source: 'auto', hasInstr: false }, '只含 full_compaction.begin 的行必须通过字节预筛');

  const apply1 = line({
    type: 'context.apply_compaction', agentId: 'main', time: T1 + 98_000,
    tokensBefore: 892_000, tokensAfter: 41_000, keptUserMessageCount: 6, summaryOutputTokens: 4500
  });
  ingestChunk(state, apply1, { classifyUsage });
  let ctx = state.summary.context;
  assert.equal(ctx.compactionCount, 1);
  assert.equal(ctx.totalCompactions, 1);
  assert.equal(ctx.compactionAt, T1 + 98_000);
  assert.equal(ctx.lastCompactionSource, 'auto');
  assert.equal(ctx.lastCompactionDurationMs, 98_000);
  assert.equal(ctx.lastKeptUserMessageCount, 6);
  assert.equal(ctx.lastSummaryOutTokens, 4500);
  assert.equal(ctx.recentCompactions.length, 1);
  assert.equal(state.lastCompBegin, null);

  // cancel 单独一行也须穿预筛并清理 begin
  ingestChunk(state, line({ type: 'full_compaction.begin', time: T1 + 200_000, source: 'manual', instruction: '重点' }) + line({ type: 'full_compaction.cancel', time: T1 + 210_000 }), { classifyUsage });
  assert.equal(state.lastCompBegin, null, 'cancel 行须穿预筛清掉 lastCompBegin');

  ingestChunk(state, line({ type: 'full_compaction.begin', time: T1 + 300_000, source: 'manual', instruction: '保留登录' }) + line({
    type: 'context.apply_compaction', agentId: 'main', time: T1 + 350_000,
    tokensBefore: 893_000, tokensAfter: 44_500, keptUserMessageCount: 12, summaryOutputTokens: 5200
  }), { classifyUsage });
  ctx = state.summary.context;
  assert.equal(ctx.compactionCount, 2);
  assert.equal(ctx.totalCompactions, 2);
  assert.equal(ctx.lastCompactionSource, 'manual');
  assert.equal(ctx.lastCompactionHadInstruction, true);
  assert.equal(ctx.recentCompactions.length, 2);
  assert.equal(ctx.recentCompactions[1].durationMs, 50_000);
});

test('ledger v4：agentId 守卫、turnInputDeltasAll 游标回落更新与 context.clear 完整清理', () => {
  const state = createFileState({ isMain: true, agentName: 'main', sessionId: 's-clear' });
  let text = '';
  // 序列 [100, 80, 110] 总输入（inputOther 给值，其余 0），须在有 openStep 下记为 turnMain
  const inputs = [100, 80, 110];
  inputs.forEach((inp, idx) => {
    const t = T1 + idx * 60_000;
    text += step('step.begin', idx + 1, t, 'kimi/k3');
    text += usage({ agentId: 'main', model: 'kimi/k3', time: t, usage: { inputOther: inp, inputCacheRead: 0, inputCacheCreation: 0, output: 5 } });
  });
  // 压缩与一次非 main agentId 的压缩（不应计入主链）
  text += line({ type: 'context.apply_compaction', agentId: 'worker', time: T1 + 200_000, tokensBefore: 900_000, tokensAfter: 1, keptUserMessageCount: 99 });
  ingestChunk(state, text, { classifyUsage });
  assert.equal(state.summary.context.compactionCount, 0, '非 main agentId 的压缩不计入主链');

  text = '';
  // 补齐两条主压缩，中间穿插一次 openStep 模型请求
  text += line({ type: 'context.apply_compaction', agentId: 'main', time: T1 + 300_000, tokensBefore: 892_000, tokensAfter: 40_000, keptUserMessageCount: 5 });
  // 回落到 50 输入的 turn 请求（lastTurnMainTotalInput 更新为新值 50，不 push 负差）
  text += step('step.begin', 20, T1 + 350_000, 'kimi/k3') + usage({ agentId: 'main', model: 'kimi/k3', time: T1 + 350_000, usage: { inputOther: 50, inputCacheRead: 0, inputCacheCreation: 0, output: 2 } });
  text += step('step.begin', 21, T1 + 360_000, 'kimi/k3') + usage({ agentId: 'main', model: 'kimi/k3', time: T1 + 360_000, usage: { inputOther: 90, inputCacheRead: 0, inputCacheCreation: 0, output: 2 } });
  ingestChunk(state, text, { classifyUsage });
  assert.equal(state.summary.context.compactionCount, 1);
  const deltasBeforeClear = state.summary.context.turnInputDeltasAll.slice(-2);
  assert.deepEqual(deltasBeforeClear, [30, 40], '早期 [100,80,110] 只产生 30，回落后新基线 50 → 90 再产生 40');

  ingestChunk(state, line({ type: 'context.clear', agentId: 'main', time: T1 + 400_000 }), { classifyUsage });
  const ctx = state.summary.context;
  assert.equal(ctx.compactionCount, 0);
  assert.equal(ctx.totalCompactions, 1, 'totalCompactions 保留历史累计');
  assert.equal(ctx.compactionAt, 0);
  assert.equal(ctx.measuredTokens, null);
  assert.equal(ctx.lastInputTokens, null);
  assert.equal(ctx.compactionTokensAfter, null);
  assert.deepEqual(ctx.turnInputDeltasAll, []);
  assert.equal(state.lastTurnMainTotalInput, null);
});

test('ledger v4：任意字节切分 ingestChunk 与整读在压缩新字段上完全一致', () => {
  const payload = line({ type: 'full_compaction.begin', time: T1, source: 'auto' })
    + line({ type: 'context.apply_compaction', agentId: 'main', time: T1 + 10_000, tokensBefore: 800_000, tokensAfter: 38_000, keptUserMessageCount: 4, summaryOutputTokens: 3000 })
    + step('step.begin', 1, T1 + 20_000, 'kimi/k3')
    + usage({ agentId: 'main', model: 'kimi/k3', time: T1 + 21_000, usage: { inputOther: 10_000, inputCacheRead: 30_000, inputCacheCreation: 0, output: 500 } });
  const whole = createFileState({ isMain: true, agentName: 'main', sessionId: 's-split' });
  ingestChunk(whole, payload, { classifyUsage });
  const split = createFileState({ isMain: true, agentName: 'main', sessionId: 's-split' });
  const bytes = encoder.encode(payload);
  for (const size of [1, 7, 65]) {
    const s2 = createFileState({ isMain: true, agentName: 'main', sessionId: 's-split' });
    let start = 0;
    let end = 0;
    while (end < bytes.length) {
      end = Math.min(bytes.length, end + size);
      const r = ingestChunk(s2, bytes.subarray(start, end), { classifyUsage });
      start += r.bytesConsumed;
    }
    assert.deepEqual(s2.summary, whole.summary, `chunk=${size}`);
    assert.equal(s2.offset, bytes.length, `chunk=${size}`);
  }
  let splitStart = 0;
  let splitEnd = 0;
  while (splitEnd < bytes.length) {
    splitEnd = Math.min(bytes.length, splitEnd + 11);
    const r = ingestChunk(split, bytes.subarray(splitStart, splitEnd), { classifyUsage });
    splitStart += r.bytesConsumed;
  }
  assert.deepEqual(split.summary, whole.summary);
  assert.equal(split.offset, bytes.length);
});

test('ledger 终审 B1/S1：worker 压缩绝不污染主链压缩字段与后续决策；begin 超 20 分钟或倒序配对写 unknown/false', async () => {
  const { decideContinuation } = await import('../src/usage-center/reminder.js');
  const state = createFileState({ isMain: true, agentName: 'main', sessionId: 's-worker-comp' });
  // 主链上下文 200k，随后 worker 子代理压缩（before 900k → after 1）落盘
  let text = line({ type: 'token_counting.measured', time: T1, tokens: 200_000 })
    + line({ type: 'context.apply_compaction', agentId: 'worker', time: T1 + 1_000, tokensBefore: 900_000, tokensAfter: 1, keptUserMessageCount: 99 });
  ingestChunk(state, text, { classifyUsage });
  const ctx = state.summary.context;
  assert.equal(ctx.compactionAt, 0, 'worker 压缩不得写主链 compactionAt');
  assert.equal(ctx.compactionTokensAfter, null, 'worker 压缩不得写主链 compactionTokensAfter');
  assert.equal(ctx.compactionTokensBefore, null, 'worker 压缩不得写主链 compactionTokensBefore');
  assert.equal(ctx.compactionCount, 0);

  // 决策回归：worker 压缩后若主链 5h 高危，不得因 worker 的 1 token 进入冷却而压掉 5h 交接建议
  const decision = decideContinuation({
    contextSummary: ctx,
    nativeContext: { tokens: { used: 600_000, max: 1_000_000 } },
    nativeSampleAt: T1 + 2_000,
    modelKind: 'subscription',
    fiveHourPct: 90,
    agentBusy: false
  }, T1 + 2_000);
  assert.equal(decision.primary, 'prepare_handoff', '主链 5h 高危仍应推准备交接，不被 worker 压缩冷却吞掉');

  // 先有主链压缩基线后，worker 再压缩也不能覆盖主链字段
  ingestChunk(state, line({ type: 'context.apply_compaction', agentId: 'main', time: T1 + 10_000, tokensBefore: 500_000, tokensAfter: 45_000 }) , { classifyUsage });
  const beforeWorker2 = {
    at: state.summary.context.compactionAt,
    after: state.summary.context.compactionTokensAfter,
    before: state.summary.context.compactionTokensBefore
  };
  ingestChunk(state, line({ type: 'context.apply_compaction', agentId: 'agent-2', time: T1 + 20_000, tokensBefore: 800_000, tokensAfter: 3 }), { classifyUsage });
  assert.equal(state.summary.context.compactionAt, beforeWorker2.at);
  assert.equal(state.summary.context.compactionTokensAfter, beforeWorker2.after);
  assert.equal(state.summary.context.compactionTokensBefore, beforeWorker2.before);

  // begin 超 1_200_000ms（1_200_001ms）配对失效 → source='unknown'、hasInstr=false、durationMs=null
  const s2 = createFileState({ isMain: true, agentName: 'main', sessionId: 's-stale-begin' });
  ingestChunk(s2, line({ type: 'full_compaction.begin', time: T1, source: 'manual', instruction: '保留登录' })
    + line({ type: 'context.apply_compaction', agentId: 'main', time: T1 + 1_200_001, tokensBefore: 800_000, tokensAfter: 40_000 }), { classifyUsage });
  assert.equal(s2.summary.context.lastCompactionSource, 'unknown', '超窗旧 begin 不得冒充本次 source');
  assert.equal(s2.summary.context.lastCompactionHadInstruction, false, '超窗旧 begin 不得沿用 hasInstr');
  assert.equal(s2.summary.context.lastCompactionDurationMs, null);

  // 时间倒序（apply 早于 begin）同样失效
  const s3 = createFileState({ isMain: true, agentName: 'main', sessionId: 's-rev-begin' });
  ingestChunk(s3, line({ type: 'full_compaction.begin', time: T1 + 50_000, source: 'auto' })
    + line({ type: 'context.apply_compaction', agentId: 'main', time: T1 + 10_000, tokensBefore: 800_000, tokensAfter: 40_000 }), { classifyUsage });
  assert.equal(s3.summary.context.lastCompactionSource, 'unknown');
  assert.equal(s3.summary.context.lastCompactionHadInstruction, false);
  assert.equal(s3.summary.context.lastCompactionDurationMs, null);
});

test('ledger：profile.bind 写入主会话 lastModelAlias（大行预筛放行），后续 usage 覆盖且无 time 旧 bind 不冲掉新模型', () => {
  const state = createFileState();
  const bindLine = (alias, time, withTime = true) => line({
    type: 'profile.bind', agentId: 'main', modelAlias: alias,
    ...(withTime ? { time } : {}),
    systemPrompt: 'S'.repeat(50000)
  });
  const r1 = ingestChunk(state, bindLine('Kimi For Coding/k3.2-flash', T1), { classifyUsage });
  assert.ok(r1.bytesConsumed > 0, 'profile.bind 行应被行预筛放行消费');
  assert.equal(state.summary.context.lastModelAlias, 'Kimi For Coding/k3.2-flash', 'profile.bind 模型写入 lastModelAlias');

  ingestChunk(state, step('step.begin', 'turn-pb-1', T1 + 30_000), { classifyUsage });
  ingestChunk(state, usage({ model: 'Kimi For Coding/k3.2-flash', time: T1 + 60_000 }), { classifyUsage });
  assert.equal(state.summary.context.lastModelAliasAt, T1 + 60_000, 'usage.record 时间戳更新 lastModelAliasAt');

  ingestChunk(state, bindLine('kimi-code/k3.2-flash', T1 - 50_000, false), { classifyUsage });
  assert.equal(state.summary.context.lastModelAlias, 'Kimi For Coding/k3.2-flash', '无 time 的旧 profile.bind 不覆盖已有更新的模型记录');

  ingestChunk(state, bindLine('Kimi For Coding/k3.1-pro', T1 + 120_000, true), { classifyUsage });
  assert.equal(state.summary.context.lastModelAlias, 'Kimi For Coding/k3.1-pro', '带更晚时间的 profile.bind 切换模型可更新');
  assert.equal(state.summary.context.lastModelAliasAt, T1 + 120_000);
});

test('ledger：新会话首条主请求不写缓存命中率，第二条起按实际写入，context.clear 后同样重置', () => {
  const state = createFileState();
  // 1) 新会话第一条主 turn usage（低命中率）：只写 lastRequestAt，ratio 保持 null
  ingestChunk(state, step('step.begin', 1)
    + usage({ usage: { inputOther: 90, inputCacheRead: 10, inputCacheCreation: 0, output: 5 } }), { classifyUsage });
  const ctx = state.summary.context;
  assert.equal(ctx.lastRequestAt, T1);
  assert.equal(ctx.lastCacheHitRatio, null, '首条主请求不写命中率，避免误报缓存失效');

  // 2) 第二条主 turn usage（同轮第二步）：写入真实比例 0.75
  ingestChunk(state, usage({ time: T1 + 100, usage: { inputOther: 25, inputCacheRead: 75, inputCacheCreation: 0, output: 5 } }), { classifyUsage });
  assert.equal(ctx.lastRequestAt, T1 + 100);
  assert.equal(ctx.lastCacheHitRatio, 0.75);

  // 3) context.clear 重置后：下一条主 turn usage 仍不写 ratio，再下一条才写真实比例
  ingestChunk(state, line({ type: 'context.clear', agentId: 'main', time: T1 + 200 }), { classifyUsage });
  assert.equal(ctx.lastRequestAt, 0);
  assert.equal(ctx.lastCacheHitRatio, null);
  ingestChunk(state, step('step.begin', 2, T1 + 300)
    + usage({ time: T1 + 300, usage: { inputOther: 90, inputCacheRead: 10, inputCacheCreation: 0, output: 5 } }), { classifyUsage });
  assert.equal(ctx.lastRequestAt, T1 + 300);
  assert.equal(ctx.lastCacheHitRatio, null, 'clear 后的首条主请求同样不写命中率');
  ingestChunk(state, usage({ time: T1 + 400, usage: { inputOther: 50, inputCacheRead: 50, inputCacheCreation: 0, output: 5 } }), { classifyUsage });
  assert.equal(ctx.lastRequestAt, T1 + 400);
  assert.equal(ctx.lastCacheHitRatio, 0.5);
});

test('ledger：token_counting.measured/turn_recorded 非主代理事件不覆盖主链', () => {
  const state = createFileState({ isMain: true });
  const classify = () => ({ kind: 'unreadable', costNano: 0, pricedTokens: 0 });
  ingestChunk(state,
    line({ type: 'token_counting.measured', agentId: 'main', tokens: 200000, time: T1 })
    + line({ type: 'token_counting.measured', agentId: 'worker', tokens: 5000, time: T2 })
    + line({ type: 'token_counting.turn_recorded', agentId: 'main', tokens: 120000, time: T1 })
    + line({ type: 'token_counting.turn_recorded', agentId: 'worker', tokens: 6000, time: T2 }),
    { classifyUsage: classify });
  assert.equal(state.summary.context.measuredTokens, 200000);
  assert.equal(state.summary.context.turnRecordedTokens, 120000);
});

test('ledger：非整数与别名键非法值计 unreadable，不静默当 0 入账', () => {
  const state = createFileState({ isMain: true });
  ingestChunk(state,
    usage({ usage: { inputOther: 1.9, inputCacheRead: 0, inputCacheCreation: 0, output: 1 } })
    + usage({ usage: { input_other: 'oops', output: 2 } }),
    { classifyUsage });
  const day = state.summary.daily[DAY];
  assert.equal(day.unreadableCount, 2);
  assert.equal(day.costNano, 0);
  assert.deepEqual(day.b, [0, 0, 0, 0]);
});

test('mergeSummaries：>366 天区间 dailySeries 为连续 366 个公历日（缺失日补零）', () => {
  const lines = [];
  for (const [iso, out] of [['2025-01-01', 1], ['2025-06-01', 2], ['2026-05-20', 3]]) {
    lines.push(usage({ time: new Date(`${iso}T10:00:00`).getTime(), usageScope: 'session', usage: { inputOther: 10, inputCacheRead: 0, inputCacheCreation: 0, output: out } }));
  }
  const state = createFileState();
  ingestChunk(state, lines.join(''), { classifyUsage });
  const merged = mergeSummaries([{ sessionId: 's1', summary: state.summary }], { fromDay: '2025-01-01', toDay: '2026-05-20' });
  assert.equal(merged.dailySeries.length, 366);
  assert.equal(merged.dailySeries[merged.dailySeries.length - 1].day, '2026-05-20');
  for (let i = 1; i < merged.dailySeries.length; i += 1) {
    const diff = Date.parse(`${merged.dailySeries[i].day}T00:00:00Z`) - Date.parse(`${merged.dailySeries[i - 1].day}T00:00:00Z`);
    assert.equal(diff, 86_400_000, '日序列必须连续');
  }
  const activeDays = merged.dailySeries.filter((d) => d.requests > 0).map((d) => d.day);
  assert.deepEqual(activeDays, ['2025-06-01', '2026-05-20']);
});

test('ledger：真实订阅分类器下非法原始桶仍计 unreadable（不被 subscription 提前返回绕过）', () => {
  const classifier = createPriceClassifier({
    modelMap: { kimi: { provider: 'kc', model: 'k3.2-flash' } },
    providerMap: { kc: { type: 'kimi', base_url: 'https://api.kimi.com/coding/v1' } }
  });
  const state = createFileState({ isMain: true });
  ingestChunk(state, usage({ model: 'kimi', usage: { inputOther: 1.9, inputCacheRead: 0, inputCacheCreation: 0, output: 1 } }), { classifyUsage: classifier.classifyUsage });
  const day = state.summary.daily[DAY];
  assert.equal(day.requests, 1);
  assert.equal(day.unreadableCount, 1);
  assert.deepEqual(day.b, [0, 0, 0, 0]);
  assert.deepEqual(day.subB, [0, 0, 0, 0]);
  assert.equal(day.costNano, 0);
});

test('ledger：lastTurnPromptGapMs 记录新提问距上次主请求回包间隔、防重复覆盖并随 context.clear 重置', () => {
  const state = createFileState({ isMain: true, agentName: 'main', sessionId: 's-gap' });
  assert.equal(state.summary.context.lastTurnPromptGapMs, null);

  ingestChunk(state, line({ type: 'turn.prompt', turnId: '1', agentId: 'main', time: T1 + 1_000 }), { classifyUsage });
  assert.equal(state.summary.context.lastTurnPromptAt, T1 + 1_000);
  assert.equal(state.summary.context.lastTurnPromptGapMs, null, '首次提问前无主请求，间隔为 null');

  ingestChunk(state,
    step('step.begin', 1, T1 + 2_000, 'kimi/k3')
    + usage({ agentId: 'main', model: 'kimi/k3', time: T1 + 10_000 })
    + line({ type: 'turn.ended', turnId: '1', agentId: 'main', reason: 'completed', time: T1 + 11_000 }),
  { classifyUsage });
  assert.equal(state.summary.context.lastRequestAt, T1 + 10_000);

  const prompt2At = T1 + 10_000 + 40 * 60_000;
  ingestChunk(state, line({ type: 'turn.prompt', turnId: '2', agentId: 'main', time: prompt2At }), { classifyUsage });
  assert.equal(state.summary.context.lastTurnPromptGapMs, 40 * 60_000);
  assert.equal(state.summary.context.lastTurnPromptAt, prompt2At);

  ingestChunk(state,
    line({ type: 'turn.prompt', turnId: '2', agentId: 'main', time: prompt2At })
    + line({ type: 'turn.prompt', turnId: '0', agentId: 'main', time: T1 + 500 }),
  { classifyUsage });
  assert.equal(state.summary.context.lastTurnPromptGapMs, 40 * 60_000, '重复/更旧 turn.prompt 不覆盖间隔');
  assert.equal(state.summary.context.lastTurnPromptAt, prompt2At);

  ingestChunk(state, line({ type: 'turn.prompt', turnId: '3', agentId: 'worker', time: prompt2At + 60_000 }), { classifyUsage });
  assert.equal(state.summary.context.lastTurnPromptAt, prompt2At, '非主会话 turn.prompt 不影响主间隔');

  ingestChunk(state, line({ type: 'context.clear', agentId: 'main', time: prompt2At + 120_000 }), { classifyUsage });
  assert.equal(state.summary.context.lastTurnPromptGapMs, null, 'context.clear 重置间隔');
});
