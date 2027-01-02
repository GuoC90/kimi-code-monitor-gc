import {
  getOwnKey,
  listDayKeysBetween,
  modelKeyOf,
  normalizeUsage,
  setOwnKey,
  usageDayKey
} from '../metrics.js';
import { MAX_TURN_WINDOW } from './contracts.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

// 预编译为纯数字数组（含首尾双引号 34），在引号跳跃匹配时与原 Uint8Array 子串匹配集合完全等价
const toCodes = (s) => Array.from(s, (ch) => ch.charCodeAt(0));
const WORD_USAGE = toCodes('"usage.record"');
const WORD_STEP_BEGIN = toCodes('"step.begin"');
const WORD_STEP_END = toCodes('"step.end"');
const WORD_TURN_ENDED = toCodes('"turn.ended"');
const WORD_TURN_PROMPT = toCodes('"turn.prompt"');
const WORD_MEASURED = toCodes('"token_counting.measured"');
const WORD_TURN_RECORDED = toCodes('"token_counting.turn_recorded"');
const WORD_COMPACTION = toCodes('"context.apply_compaction"');
const WORD_COMPACTION_BEGIN = toCodes('"full_compaction.begin"');
const WORD_COMPACTION_CANCEL = toCodes('"full_compaction.cancel"');
const WORD_CONTEXT_CLEAR = toCodes('"context.clear"');
const WORD_CONFIG = toCodes('"config.update"');
const WORD_PROFILE_BIND = toCodes('"profile.bind"');
const WORD_MODEL_ALIAS = toCodes('"modelAlias"');
const WORD_TOOL_CALL_KEY = toCodes('"toolCallId":"');
const MAX_ID_TURN_KEYS = 3000;
const SCOPES = ['turnMain', 'turnSub', 'session', 'prediction', 'unassigned'];

function emptyDay() {
  return {
    b: [0, 0, 0, 0],
    subB: [0, 0, 0, 0],
    hours: {},
    models: {},
    modelCostNano: {},
    requests: 0,
    scopes: { turnMain: 0, turnSub: 0, session: 0, prediction: 0, unassigned: 0 },
    pricedTokens: 0,
    unpricedCount: 0,
    unreadableCount: 0,
    subTokens: 0,
    costNano: 0,
    api: {
      costNano: 0,
      pricedTokens: 0,
      bucketAmountsNano: { inputOther: 0, cacheRead: 0, output: 0 },
      models: [],
      calls: 0,
      unpricedCount: 0,
      unreadableCount: 0,
      cacheSavedNano: 0,
      peakCostNano: 0,
      offPeakCostNano: 0
    }
  };
}

function emptyCostByDay() {
  return {
    pricedNano: 0,
    groupNano: { mainTurn: 0, subagent: 0, background: 0 },
    pricedTokens: 0,
    hasUnpricedOrUnreadable: false
  };
}

function emptyTurn(turnId, startedAt = 0) {
  return {
    turnId,
    steps: 0,
    b: [0, 0, 0, 0],
    costNano: 0,
    unpricedCount: 0,
    unreadableCount: 0,
    pricedTokens: 0,
    hasSubscription: false,
    models: [],
    lastUsageTime: 0,
    startedAt
  };
}

export function createFileState({ isMain = true, agentName = 'main', sessionId = '' } = {}) {
  return {
    isMain: isMain === true,
    agentName,
    sessionId,
    offset: 0,
    openStep: null,
    lastConfigModelAlias: '',
    lastStepModelAlias: '',
    openTurns: {},
    settledTurnIds: {},
    idKeyOrder: [],
    lastStepKey: '',
    lastMainReqInput: null,
    lastMainReqTurnId: '',
    lastCompBegin: null,
    lastTurnMainTotalInput: null,
    summary: {
      daily: {},
      modelsTotal: {},
      sessionMain: {
        totalB: [0, 0, 0, 0],
        costNano: 0,
        preActivationCostNano: 0,
        unpricedCount: 0,
        unreadableCount: 0,
        settledTurnCount: 0,
        startedAt: null,
        lastEndedAt: null
      },
      turns: {},
      turnOrder: [],
      costByDay: {},
      idToTurn: {},
      context: {
        measuredTokens: null,
        measuredAt: 0,
        turnRecordedTokens: null,
        turnRecordedAt: 0,
        lastInputTokens: null,
        lastInputAt: 0,
        compactionTokensAfter: null,
        compactionAt: 0,
        compactionTokensBefore: null,
        lastRequestAt: 0,
        lastTurnPromptGapMs: null,
        lastCacheHitRatio: null,
        recentStepDeltas: [],
        lastModelAlias: '',
        lastModelAliasAt: 0,
        compactionCount: 0,
        totalCompactions: 0,
        lastCompactionSource: '',
        lastCompactionHadInstruction: false,
        lastCompactionDurationMs: null,
        lastKeptUserMessageCount: null,
        lastSummaryOutTokens: null,
        recentCompactions: [],
        turnInputDeltasAll: [],
        lastTurnPromptAt: 0
      },
      lastActivityAt: 0,
      unassignedCount: 0,
      corruptLineCount: 0
    }
  };
}

function wordAt(bytes, pos, end, word) {
  const n = word.length;
  if (pos + n > end) return false;
  for (let i = 1; i < n; i += 1) {
    if (bytes[pos + i] !== word[i]) return false;
  }
  return true;
}

function lastNewline(bytes) {
  return bytes.lastIndexOf(10);
}

function findToolCallId(bytes, start, end) {
  const keyLen = WORD_TOOL_CALL_KEY.length;
  let pos = start;
  while (pos < end) {
    const q = bytes.indexOf(34, pos);
    if (q < 0 || q + keyLen > end) break;
    if (wordAt(bytes, q, end, WORD_TOOL_CALL_KEY)) {
      const vStart = q + keyLen;
      const vEnd = bytes.indexOf(34, vStart);
      if (vEnd > vStart && vEnd - vStart <= 128) return decoder.decode(bytes.subarray(vStart, vEnd));
      return '';
    }
    pos = q + 1;
  }
  return '';
}

function recordIdTurn(state, key, turnId) {
  if (!state.isMain || !key || !turnId) return;
  if (!Array.isArray(state.idKeyOrder)) state.idKeyOrder = [];
  const map = state.summary.idToTurn && typeof state.summary.idToTurn === 'object' ? state.summary.idToTurn : (state.summary.idToTurn = {});
  if (!Object.hasOwn(map, key)) {
    state.idKeyOrder.push(key);
    while (state.idKeyOrder.length > MAX_ID_TURN_KEYS) {
      const oldest = state.idKeyOrder.shift();
      delete map[oldest];
    }
  }
  setOwnKey(map, key, String(turnId));
}

function isTargetLine(bytes, start, end) {
  let pos = start;
  let hasConfig = false;
  let hasModelAlias = false;
  while (pos < end) {
    const q = bytes.indexOf(34, pos);
    if (q < 0 || q >= end) break;
    if (q + 2 > end) break;
    const c = bytes[q + 1];
    if (c === 117) { // 'u' -> usage.record
      if (wordAt(bytes, q, end, WORD_USAGE)) return true;
    } else if (c === 115) { // 's' -> step.begin / step.end
      if (wordAt(bytes, q, end, WORD_STEP_BEGIN) || wordAt(bytes, q, end, WORD_STEP_END)) return true;
    } else if (c === 116) { // 't' -> turn.ended / turn.prompt / token_counting.*
      if (wordAt(bytes, q, end, WORD_TURN_ENDED) || wordAt(bytes, q, end, WORD_TURN_PROMPT)
        || wordAt(bytes, q, end, WORD_MEASURED) || wordAt(bytes, q, end, WORD_TURN_RECORDED)) return true;
    } else if (c === 99) { // 'c' -> context.apply_compaction / context.clear / config.update
      if (wordAt(bytes, q, end, WORD_COMPACTION) || wordAt(bytes, q, end, WORD_CONTEXT_CLEAR)) return true;
      if (wordAt(bytes, q, end, WORD_CONFIG)) hasConfig = true;
    } else if (c === 102) { // 'f' -> full_compaction.begin / full_compaction.cancel
      if (wordAt(bytes, q, end, WORD_COMPACTION_BEGIN) || wordAt(bytes, q, end, WORD_COMPACTION_CANCEL)) return true;
    } else if (c === 109) { // 'm' -> modelAlias
      if (wordAt(bytes, q, end, WORD_MODEL_ALIAS)) hasModelAlias = true;
    } else if (c === 112) { // 'p' -> profile.bind（含大 systemPrompt 需 JSON.parse 提取 modelAlias）
      if (wordAt(bytes, q, end, WORD_PROFILE_BIND)) return true;
    }
    if (hasConfig && hasModelAlias) return true;
    pos = q + 1;
  }
  return false;
}

function finiteTime(value) {
  const time = Number(value);
  return Number.isFinite(time) && time > 0 ? time : null;
}

function isMainAgentEvent(obj) {
  return !(obj.agentId != null && obj.agentId !== 'main');
}

function nonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function addFour(target, source) {
  for (let index = 0; index < 4; index += 1) target[index] += source[index];
}

function totalFour(buckets) {
  return buckets[0] + buckets[1] + buckets[2] + buckets[3];
}

function addModel(models, modelKey, buckets) {
  let target = getOwnKey(models, modelKey);
  if (!target) target = setOwnKey(models, modelKey, [0, 0, 0, 0]);
  addFour(target, buckets);
}

function dayOf(summary, day) {
  let target = getOwnKey(summary.daily, day);
  if (!target) target = setOwnKey(summary.daily, day, emptyDay());
  return target;
}

function costDayOf(summary, day) {
  let target = getOwnKey(summary.costByDay, day);
  if (!target) target = setOwnKey(summary.costByDay, day, emptyCostByDay());
  return target;
}

function validEndedAt(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function addTurnUsage(turn, buckets, cost, modelKey, time) {
  if (!(Number(turn.steps) > 0)) turn.steps = 1;
  turn.lastModel = modelKey;
  addFour(turn.b, buckets);
  turn.costNano += cost.kind === 'priced' ? cost.costNano : 0;
  turn.pricedTokens += cost.kind === 'priced' ? cost.pricedTokens : 0;
  if (cost.kind === 'unpriced') turn.unpricedCount += 1;
  if (cost.kind === 'unreadable') turn.unreadableCount += 1;
  if (cost.kind === 'subscription') turn.hasSubscription = true;
  if (!turn.models.includes(modelKey)) turn.models.push(modelKey);
  if (time > (Number(turn.lastUsageTime) || 0)) turn.lastUsageTime = time;
}

function addLateTurnUsage(state, turnId, buckets, cost, modelKey, time, activationAt) {
  const main = state.summary.sessionMain;
  addFour(main.totalB, buckets);
  if (cost.kind === 'priced') {
    main.costNano += cost.costNano;
    if (time < activationAt) main.preActivationCostNano += cost.costNano;
  }
  if (cost.kind === 'unpriced') main.unpricedCount += 1;
  if (cost.kind === 'unreadable') main.unreadableCount += 1;
  const turn = getOwnKey(state.summary.turns, turnId);
  if (turn) {
    addFour(turn.b, buckets);
    if (cost.kind === 'priced') {
      turn.costNano += cost.costNano;
      turn.pricedTokens += cost.pricedTokens;
    }
    if (cost.kind === 'unpriced') turn.unpricedCount += 1;
    if (cost.kind === 'unreadable') turn.unreadableCount += 1;
    if (cost.kind === 'subscription') turn.hasSubscription = true;
    if (!turn.models.includes(modelKey)) turn.models.push(modelKey);
  }
}

function settleTurn(state, turnId, endedAtValue, reason = '', implicitClosed = false, ctx = {}) {
  if (getOwnKey(state.settledTurnIds, turnId) === 1) return;
  setOwnKey(state.settledTurnIds, turnId, 1);
  const open = getOwnKey(state.openTurns, turnId) || emptyTurn(turnId);
  const endedAt = validEndedAt(endedAtValue);
  const turn = {
    turnId,
    settled: true,
    implicitClosed: implicitClosed === true,
    reason: typeof reason === 'string' ? reason : '',
    endedAt,
    steps: Number(open.steps) || 0,
    b: [...open.b],
    costNano: open.costNano,
    unpricedCount: open.unpricedCount,
    unreadableCount: open.unreadableCount,
    pricedTokens: open.pricedTokens,
    hasSubscription: open.hasSubscription,
    models: [...open.models]
  };
  if (state.isMain) {
    setOwnKey(state.summary.turns, turnId, turn);
    state.summary.turnOrder.push(turnId);
    const main = state.summary.sessionMain;
    main.settledTurnCount += 1;
    addFour(main.totalB, turn.b);
    main.costNano += turn.costNano;
    const activationAt = Number.isFinite(ctx.activationAt) ? ctx.activationAt : 0;
    if (endedAt !== null && endedAt < activationAt) main.preActivationCostNano += turn.costNano;
    main.unpricedCount += turn.unpricedCount;
    main.unreadableCount += turn.unreadableCount;
    if (endedAt !== null && (main.lastEndedAt === null || endedAt > main.lastEndedAt)) main.lastEndedAt = endedAt;
    while (state.summary.turnOrder.length > MAX_TURN_WINDOW) {
      const oldest = state.summary.turnOrder.shift();
      delete state.summary.turns[oldest];
    }
  }
  delete state.openTurns[turnId];
}

function implicitlyCloseOlderTurns(state, nextTurnId, time, ctx) {
  const nextNumber = Number(nextTurnId);
  if (!Number.isFinite(nextNumber)) return;
  for (const turnId of Object.keys(state.openTurns)) {
    const number = Number(turnId);
    if (!Number.isFinite(number) || number >= nextNumber) continue;
    const open = getOwnKey(state.openTurns, turnId);
    settleTurn(state, turnId, open?.lastUsageTime || time, '', true, ctx);
  }
}

function handleStep(state, obj, ctx) {
  const event = obj?.event;
  if (!event || typeof event !== 'object') return;
  const type = event.type;
  if (type !== 'step.begin' && type !== 'step.end') return;
  if (event.turnId === null || event.turnId === undefined) return;
  if (state.isMain && !isMainAgentEvent(obj)) return;
  const turnId = String(event.turnId);
  const time = finiteTime(event.time) || finiteTime(obj.time) || 0;
  if (typeof event.model === 'string' && event.model) state.lastStepModelAlias = event.model;
  if (type === 'step.begin') {
    implicitlyCloseOlderTurns(state, turnId, time, ctx);
    const stepNumber = Number(event.step) || 0;
    const stepKey = `${turnId}:${stepNumber}`;
    state.openStep = { turnId, step: stepNumber, startedAt: time };
    recordIdTurn(state, typeof event.uuid === 'string' ? event.uuid : '', turnId);
    if (state.lastStepKey !== stepKey) {
      state.lastStepKey = stepKey;
      if (!getOwnKey(state.settledTurnIds, turnId)) {
        let open = getOwnKey(state.openTurns, turnId);
        if (!open) open = setOwnKey(state.openTurns, turnId, emptyTurn(turnId, time));
        open.steps = (Number(open.steps) || 0) + 1;
      }
    }
    if (state.isMain) {
      const main = state.summary.sessionMain;
      if (time > 0 && (main.startedAt === null || time < main.startedAt)) main.startedAt = time;
    }
  } else if (state.openStep && state.openStep.turnId === turnId) {
    state.openStep = null;
  }
}

const USAGE_VALUE_KEYS = [
  'inputOther', 'input_other', 'input_tokens', 'prompt_tokens', 'inputTokens',
  'output', 'output_tokens', 'completion_tokens', 'outputTokens',
  'inputCacheRead', 'input_cache_read', 'cache_read_input_tokens', 'cache_read_tokens', 'cacheReadTokens',
  'inputCacheCreation', 'input_cache_creation', 'cache_creation_input_tokens', 'cache_creation_tokens', 'cacheCreationTokens'
];

function rawBucketsAreInvalid(usage) {
  // 非数值/NaN/非整数才判不可读；服务端缓存抵扣造成的负整数（如 Kimi 的负 inputOther）由 metrics.normalizeUsage
  // 统一按单桶钳 0、保留其余缓存/输出桶，与 KCM 既有日统计同口径，不再整条清零丢真实桶。
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return false;
  return USAGE_VALUE_KEYS.some((key) => {
    if (!Object.hasOwn(usage, key)) return false;
    const value = usage[key];
    return typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value);
  });
}

function handleUsage(state, obj, ctx) {
  const time = finiteTime(obj.time);
  if (time === null) {
    state.summary.corruptLineCount += 1;
    return;
  }
  const rawInvalid = rawBucketsAreInvalid(obj.usage);
  const normalized = normalizeUsage(obj.usage);
  const buckets = rawInvalid
    ? [NaN, NaN, NaN, NaN]
    : [normalized.inputTokens, normalized.cacheReadTokens, normalized.cacheCreationTokens, normalized.outputTokens];
  const rawModel = typeof obj.model === 'string' ? obj.model : '';
  const modelKey = modelKeyOf(rawModel, state.lastConfigModelAlias || state.lastStepModelAlias) || 'unknown';
  const classify = typeof ctx.classifyUsage === 'function'
    ? ctx.classifyUsage
    : () => ({ kind: 'unreadable', costNano: 0, pricedTokens: 0 });
  // 原始桶非法（非数值/非整数）一律按 unreadable 记，不得被订阅分类器提前返回 subscription 绕过
  const cost = rawInvalid
    ? { kind: 'unreadable', costNano: 0, pricedTokens: 0 }
    : (classify(modelKey, buckets, time) || { kind: 'unreadable', costNano: 0, pricedTokens: 0 });
  const isMainAgent = obj.agentId ? obj.agentId === 'main' : state.isMain;
  const requestedScope = obj.usageScope;
  let scopeKey;
  let turnId = '';
  if (requestedScope === 'session') scopeKey = 'session';
  else if (requestedScope === 'prediction') scopeKey = 'prediction';
  else if (state.openStep) {
    turnId = String(state.openStep.turnId);
    scopeKey = isMainAgent ? 'turnMain' : 'turnSub';
  } else {
    scopeKey = 'unassigned';
    state.summary.unassignedCount += 1;
  }

  const dayKey = usageDayKey(new Date(time));
  const day = dayOf(state.summary, dayKey);
  const validBuckets = buckets.every((value) => Number.isSafeInteger(value) && value >= 0);
  const countedBuckets = validBuckets ? buckets : [0, 0, 0, 0];
  addFour(day.b, countedBuckets);
  day.requests += 1;
  day.scopes[scopeKey] += 1;
  addModel(day.models, modelKey, countedBuckets);
  addModel(state.summary.modelsTotal, modelKey, countedBuckets);
  if (!Array.isArray(day.subB)) day.subB = [0, 0, 0, 0];
  if (!day.hours || typeof day.hours !== 'object') day.hours = {};
  if (!day.modelCostNano || typeof day.modelCostNano !== 'object') day.modelCostNano = {};
  const hourKey = String(new Date(time).getHours());
  if (!getOwnKey(day.hours, hourKey)) setOwnKey(day.hours, hourKey, { b: [0, 0, 0, 0], costNano: 0 });
  addFour(day.hours[hourKey].b, countedBuckets);
  if (!isMainAgent) day.subTokens += totalFour(countedBuckets);
  const costDay = costDayOf(state.summary, dayKey);
  if (cost.kind === 'priced') {
    day.costNano += cost.costNano;
    day.pricedTokens += cost.pricedTokens;
    day.api.costNano += cost.costNano;
    day.api.pricedTokens += cost.pricedTokens;
    day.api.calls += 1;
    day.api.cacheSavedNano = (Number(day.api.cacheSavedNano) || 0) + (Number(cost.cacheSavedNano) || 0);
    if (cost.isPeak) day.api.peakCostNano = (Number(day.api.peakCostNano) || 0) + cost.costNano;
    else day.api.offPeakCostNano = (Number(day.api.offPeakCostNano) || 0) + cost.costNano;
    day.hours[hourKey].costNano += cost.costNano;
    setOwnKey(day.modelCostNano, modelKey, (Number(getOwnKey(day.modelCostNano, modelKey)) || 0) + cost.costNano);
    day.api.bucketAmountsNano.inputOther += cost.bucketCostNano?.inputOther || 0;
    day.api.bucketAmountsNano.cacheRead += cost.bucketCostNano?.cacheRead || 0;
    day.api.bucketAmountsNano.output += cost.bucketCostNano?.output || 0;
    if (!day.api.models.includes(modelKey)) day.api.models.push(modelKey);
    costDay.pricedNano += cost.costNano;
    costDay.pricedTokens += cost.pricedTokens;
    const group = scopeKey === 'turnMain' ? 'mainTurn' : scopeKey === 'turnSub' ? 'subagent' : 'background';
    costDay.groupNano[group] += cost.costNano;
  } else if (cost.kind === 'unpriced') {
    day.unpricedCount += 1;
    day.api.unpricedCount += 1;
    costDay.hasUnpricedOrUnreadable = true;
  } else if (cost.kind === 'unreadable') {
    day.unreadableCount += 1;
    day.api.unreadableCount += 1;
    costDay.hasUnpricedOrUnreadable = true;
  } else if (cost.kind === 'subscription') {
    addFour(day.subB, countedBuckets);
  }
  state.summary.lastActivityAt = Math.max(state.summary.lastActivityAt, time);

  if (scopeKey === 'turnMain') {
    const ctxSummary = state.summary.context;
    const reqIn = countedBuckets[0] + countedBuckets[1] + countedBuckets[2];
    const isNewerRequest = time >= (Number(ctxSummary.lastRequestAt) || 0);
    if (validBuckets && reqIn > 0 && isNewerRequest) {
      const hadPrevMainRequest = Number(ctxSummary.lastRequestAt) > 0;
      ctxSummary.lastRequestAt = time;
      ctxSummary.lastCacheHitRatio = hadPrevMainRequest ? countedBuckets[1] / reqIn : null;
      const prevReqIn = Number(state.lastMainReqInput);
      if (state.lastMainReqTurnId === turnId && Number.isFinite(prevReqIn) && prevReqIn > 0 && reqIn > prevReqIn) {
        const deltas = Array.isArray(ctxSummary.recentStepDeltas) ? ctxSummary.recentStepDeltas : [];
        deltas.push(reqIn - prevReqIn);
        while (deltas.length > 30) deltas.shift();
        ctxSummary.recentStepDeltas = deltas;
      }
      state.lastMainReqInput = reqIn;
      state.lastMainReqTurnId = turnId;
      if (state.lastTurnMainTotalInput !== null && reqIn > state.lastTurnMainTotalInput) {
        const allDeltas = Array.isArray(ctxSummary.turnInputDeltasAll) ? ctxSummary.turnInputDeltasAll : [];
        allDeltas.push(reqIn - state.lastTurnMainTotalInput);
        while (allDeltas.length > 30) allDeltas.shift();
        ctxSummary.turnInputDeltasAll = allDeltas;
      }
      state.lastTurnMainTotalInput = reqIn;
      if (modelKey && modelKey !== '__secondary__' && time >= (Number(ctxSummary.lastModelAliasAt) || 0)) {
        ctxSummary.lastModelAlias = modelKey;
        ctxSummary.lastModelAliasAt = time;
      }
    }
  }

  if (requestedScope !== 'session' && requestedScope !== 'prediction' && isMainAgent) {
    const ctxSummary = state.summary.context;
    if (validBuckets && time >= (Number(ctxSummary.lastInputAt) || 0)) {
      ctxSummary.lastInputTokens = buckets[0] + buckets[1] + buckets[2];
      ctxSummary.lastInputAt = time;
    }
    const main = state.summary.sessionMain;
    if (main.startedAt === null || time < main.startedAt) main.startedAt = time;
  }

  if (turnId && isMainAgent) {
    if (getOwnKey(state.settledTurnIds, turnId) === 1) {
      const activationAt = Number.isFinite(ctx.activationAt) ? ctx.activationAt : 0;
      addLateTurnUsage(state, turnId, countedBuckets, cost, modelKey, time, activationAt);
    } else {
      let turn = getOwnKey(state.openTurns, turnId);
      if (!turn) turn = setOwnKey(state.openTurns, turnId, emptyTurn(turnId, time));
      addTurnUsage(turn, countedBuckets, cost, modelKey, time);
    }
  }
}

function handleContext(state, obj) {
  const time = finiteTime(obj.time) || 0;
  const context = state.summary.context;
  const isMainEvent = state.isMain && isMainAgentEvent(obj);
  if (obj.type === 'token_counting.measured') {
    if (isMainEvent) {
      const tokens = nonNegativeInteger(obj.tokens ?? obj.measuredTokens);
      if (tokens !== null) {
        context.measuredTokens = tokens;
        context.measuredAt = time;
      }
    }
  } else if (obj.type === 'token_counting.turn_recorded') {
    if (isMainEvent) {
      const tokens = nonNegativeInteger(obj.tokens ?? obj.turnRecordedTokens);
      if (tokens !== null) {
        context.turnRecordedTokens = tokens;
        context.turnRecordedAt = time;
      }
    }
  } else if (obj.type === 'full_compaction.begin') {
    if (isMainEvent) {
      state.lastCompBegin = {
        at: time,
        source: typeof obj.source === 'string' ? obj.source : '',
        hasInstr: Boolean(typeof obj.instruction === 'string' && obj.instruction.trim())
      };
    }
  } else if (obj.type === 'full_compaction.cancel') {
    if (isMainEvent) state.lastCompBegin = null;
  } else if (obj.type === 'context.clear') {
    if (isMainEvent) {
      context.compactionCount = 0;
      context.compactionAt = 0;
      context.measuredTokens = null;
      context.measuredAt = 0;
      context.turnRecordedTokens = null;
      context.turnRecordedAt = 0;
      context.lastInputTokens = null;
      context.lastInputAt = 0;
      context.compactionTokensAfter = null;
      context.compactionTokensBefore = null;
      context.recentStepDeltas = [];
      context.turnInputDeltasAll = [];
      context.lastRequestAt = 0;
      context.lastTurnPromptGapMs = null;
      context.lastCacheHitRatio = null;
      context.lastTurnPromptAt = 0;
      context.lastCompactionSource = '';
      context.lastCompactionHadInstruction = false;
      context.lastCompactionDurationMs = null;
      context.lastKeptUserMessageCount = null;
      context.lastSummaryOutTokens = null;
      state.lastTurnMainTotalInput = null;
      state.lastCompBegin = null;
    }
  } else if (obj.type === 'context.apply_compaction') {
    if (isMainEvent) {
      const tokens = nonNegativeInteger(obj.tokensAfter);
      if (tokens !== null) {
        context.compactionTokensAfter = tokens;
        context.compactionAt = time;
      }
      const before = nonNegativeInteger(obj.tokensBefore);
      if (before !== null) context.compactionTokensBefore = before;
      context.compactionCount = (Number(context.compactionCount) || 0) + 1;
      context.totalCompactions = (Number(context.totalCompactions) || 0) + 1;
      context.lastKeptUserMessageCount = nonNegativeInteger(obj.keptUserMessageCount);
      context.lastSummaryOutTokens = nonNegativeInteger(obj.summaryOutputTokens);
      const begin = state.lastCompBegin;
      let durationMs = null;
      if (begin && begin.at > 0 && time >= begin.at && time - begin.at <= 1_200_000) {
        durationMs = Math.round(time - begin.at);
        context.lastCompactionSource = begin.source || 'unknown';
        context.lastCompactionHadInstruction = begin.hasInstr === true;
      } else {
        context.lastCompactionSource = 'unknown';
        context.lastCompactionHadInstruction = false;
      }
      context.lastCompactionDurationMs = durationMs;
      const recent = Array.isArray(context.recentCompactions) ? context.recentCompactions : [];
      recent.push({
        time,
        tokensBefore: before ?? null,
        tokensAfter: tokens ?? null,
        keptUsers: context.lastKeptUserMessageCount,
        source: context.lastCompactionSource,
        durationMs
      });
      while (recent.length > 12) recent.shift();
      context.recentCompactions = recent;
      state.lastCompBegin = null;
    }
  }
}

function processObject(state, obj, ctx) {
  if (!obj || typeof obj !== 'object') return;
  if (obj.type === 'context.append_loop_event') {
    handleStep(state, obj, ctx);
  } else if (obj.type === 'usage.record' && obj.usage && typeof obj.usage === 'object') {
    handleUsage(state, obj, ctx);
  } else if (obj.type === 'turn.ended' && obj.turnId !== null && obj.turnId !== undefined) {
    if (!state.isMain || isMainAgentEvent(obj)) {
      settleTurn(state, String(obj.turnId), obj.time, obj.reason || '', false, ctx);
    }
  } else if (obj.type === 'turn.prompt' && obj.turnId !== null && obj.turnId !== undefined) {
    if (!state.isMain || isMainAgentEvent(obj)) {
      implicitlyCloseOlderTurns(state, String(obj.turnId), finiteTime(obj.time) || 0, ctx);
      if (state.isMain) {
        const t = finiteTime(obj.time) || 0;
        const ctxSummary = state.summary.context;
        const prevPromptAt = Number(ctxSummary.lastTurnPromptAt) || 0;
        if (t > 0 && t > prevPromptAt) {
          const prevReqAt = Number(ctxSummary.lastRequestAt) || 0;
          ctxSummary.lastTurnPromptGapMs = prevReqAt > 0 ? Math.max(0, t - prevReqAt) : null;
          ctxSummary.lastTurnPromptAt = Math.max(prevPromptAt, t);
        }
      }
    }
  } else if (obj.type === 'config.update') {
    if ((!state.isMain || isMainAgentEvent(obj)) && typeof obj.modelAlias === 'string' && obj.modelAlias) {
      state.lastConfigModelAlias = obj.modelAlias;
      if (state.isMain) {
        state.summary.context.lastModelAlias = obj.modelAlias;
        state.summary.context.lastModelAliasAt = Math.max(
          Number(state.summary.context.lastModelAliasAt) || 0,
          finiteTime(obj.time) || 0
        );
      }
    }
  } else if (obj.type === 'profile.bind') {
    if (state.isMain && isMainAgentEvent(obj) && typeof obj.modelAlias === 'string' && obj.modelAlias) {
      state.lastConfigModelAlias = obj.modelAlias;
      const t = finiteTime(obj.time) || 0;
      const prevAt = Number(state.summary.context.lastModelAliasAt) || 0;
      if (!state.summary.context.lastModelAlias || (t > 0 && t >= prevAt)) {
        state.summary.context.lastModelAlias = obj.modelAlias;
        state.summary.context.lastModelAliasAt = t > 0 ? t : prevAt;
      }
    }
  } else {
    handleContext(state, obj);
  }
}

export function ingestChunk(state, chunk, ctx = {}) {
  const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
  if (!(bytes instanceof Uint8Array)) return { state, bytesConsumed: 0 };
  const newline = lastNewline(bytes);
  if (newline < 0) return { state, bytesConsumed: 0 };
  const completeEnd = newline + 1;
  let start = 0;
  for (let index = bytes.indexOf(10, start); index >= 0 && index < completeEnd; index = bytes.indexOf(10, index + 1)) {
    if (isTargetLine(bytes, start, index)) {
      try {
        const text = decoder.decode(bytes.subarray(start, index));
        processObject(state, JSON.parse(text), ctx);
      } catch {
        state.summary.corruptLineCount += 1;
      }
    } else if (state.isMain && state.openStep) {
      // tool.call 参数体不 JSON.parse，仅字节抽取 toolCallId 建气泡锚点映射
      const tcid = findToolCallId(bytes, start, index);
      if (tcid) recordIdTurn(state, tcid, state.openStep.turnId);
    }
    start = index + 1;
  }
  state.offset += completeEnd;
  return { state, bytesConsumed: completeEnd };
}

function emptyKpis() {
  return { b: [0, 0, 0, 0], totalTokens: 0, effectiveTokens: 0, costNano: 0, cacheSavedNano: 0, requests: 0, cacheHitPercent: null, avgTokensPerRequest: null, subagentTokens: 0, mainSessionTokens: 0, unpricedCount: 0, unreadableCount: 0 };
}

function finalizeKpis(kpis) {
  kpis.totalTokens = totalFour(kpis.b);
  kpis.effectiveTokens = kpis.b[0] + kpis.b[2] + kpis.b[3];
  const input = kpis.b[0] + kpis.b[1] + kpis.b[2];
  kpis.cacheHitPercent = input > 0 ? (kpis.b[1] / input) * 100 : null;
  kpis.avgTokensPerRequest = kpis.requests > 0 ? kpis.totalTokens / kpis.requests : null;
  kpis.mainSessionTokens = Math.max(0, kpis.totalTokens - (Number(kpis.subagentTokens) || 0));
  return kpis;
}

function addDayToKpis(kpis, day) {
  addFour(kpis.b, day?.b || [0, 0, 0, 0]);
  kpis.subagentTokens = (Number(kpis.subagentTokens) || 0) + (Number(day?.subTokens) || 0);
  kpis.requests += Number(day?.requests) || 0;
  kpis.costNano += Number(day?.costNano) || 0;
  kpis.cacheSavedNano = (Number(kpis.cacheSavedNano) || 0) + (Number(day?.api?.cacheSavedNano) || 0);
  kpis.unpricedCount = (Number(kpis.unpricedCount) || 0) + (Number(day?.unpricedCount) || 0);
  kpis.unreadableCount = (Number(kpis.unreadableCount) || 0) + (Number(day?.unreadableCount) || 0);
}

function inRange(day, fromDay, toDay) {
  return (!fromDay || day >= fromDay) && (!toDay || day <= toDay);
}

function emptyHero() {
  return {
    costNano: 0,
    pricedTokens: 0,
    bucketAmountsNano: { inputOther: 0, cacheRead: 0, output: 0 },
    models: [],
    calls: 0,
    unpricedCount: 0,
    unreadableCount: 0,
    cacheSavedNano: 0,
    peakCostNano: 0,
    offPeakCostNano: 0
  };
}

function recentDayKeysEndingAt(endDay, limit, floorDay) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(endDay || ''));
  if (!match) return [];
  const endUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const keys = [];
  for (let i = 0; i < limit; i += 1) {
    const date = new Date(endUtc - i * 86_400_000);
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    if (floorDay && key < floorDay) break;
    keys.push(key);
  }
  return keys.reverse();
}

function emptySessionCost() {
  return {
    costNano: 0,
    pricedTokens: 0,
    partial: false,
    subB: [0, 0, 0, 0],
    groupNano: { mainTurn: 0, subagent: 0, background: 0 },
    active: false,
    cwdName: ''
  };
}

export function mergeSummaries(inputRecords, options = {}) {
  const records = Array.isArray(inputRecords) ? inputRecords : [];
  const summaries = records.map((record) => ({
    record,
    summary: record?.summary || record?.state?.summary || null
  })).filter((entry) => entry.summary && typeof entry.summary === 'object');
  const allDays = [...new Set(summaries.flatMap(({ summary }) => Object.keys(summary.daily || {})))].sort();
  const todayKey = typeof options.todayKey === 'string' && options.todayKey
    ? options.todayKey
    : usageDayKey(new Date());
  const fromDay = options.fromDay || allDays[0] || todayKey;
  const toDay = options.toDay || allDays[allDays.length - 1] || todayKey;
  const range = fromDay <= toDay ? { fromDay, toDay } : { fromDay: toDay, toDay: fromDay };
  const rangeKpis = emptyKpis();
  const prevRangeKpis = emptyKpis();
  const allTimeKpis = emptyKpis();
  const hasPrevious = options.prevFromDay != null && options.prevToDay != null;
  const todayDeepseek = emptyHero();
  const models = new Map();
  const modelCosts = new Map();
  const hourBuckets = Array.from({ length: 24 }, () => ({ b: [0, 0, 0, 0], costNano: 0 }));
  const scopeTable = { turnMain: 0, turnSub: 0, session: 0, prediction: 0, unassigned: 0 };
  const sessions = new Map();
  const allSessionIds = new Set();
  const readSessionIds = new Set();

  for (const { record } of summaries) {
    const sessionId = String(record?.sessionId || '');
    if (sessionId) readSessionIds.add(sessionId);
  }
  for (const record of records) {
    const sid = String(record?.sessionId || record?.state?.sessionId || '');
    if (sid) allSessionIds.add(sid);
  }
  if (Array.isArray(options.discoveredSessionIds)) {
    for (const sid of options.discoveredSessionIds) {
      const text = String(sid || '');
      if (text) allSessionIds.add(text);
    }
  }

  for (const { record, summary } of summaries) {
    const sessionId = String(record?.sessionId || '');
    let session = sessions.get(sessionId);
    if (!session) {
      session = emptySessionCost();
      session.cwdName = typeof record?.cwdName === 'string' ? record.cwdName : '';
      sessions.set(sessionId, session);
    }
    for (const [dayKey, day] of Object.entries(summary.daily || {})) {
      addDayToKpis(allTimeKpis, day);
      const selected = inRange(dayKey, range.fromDay, range.toDay);
      if (selected) {
        addDayToKpis(rangeKpis, day);
        for (const scope of SCOPES) scopeTable[scope] += Number(day?.scopes?.[scope]) || 0;
        for (const [model, buckets] of Object.entries(day.models || {})) {
          if (!models.has(model)) models.set(model, [0, 0, 0, 0]);
          addFour(models.get(model), buckets);
        }
        for (const [model, nano] of Object.entries(day.modelCostNano || {})) {
          modelCosts.set(model, (modelCosts.get(model) || 0) + (Number(nano) || 0));
        }
        for (const [hourStr, cell] of Object.entries(day.hours || {})) {
          const hour = Number(hourStr);
          if (!Number.isInteger(hour) || hour < 0 || hour >= 24 || !cell) continue;
          addFour(hourBuckets[hour].b, cell.b || [0, 0, 0, 0]);
          hourBuckets[hour].costNano += Number(cell.costNano) || 0;
        }
        if (Array.isArray(day.subB)) addFour(session.subB, day.subB);
        if ((Number(day?.requests) || 0) > 0) session.active = true;
      }
      if (hasPrevious && inRange(dayKey, options.prevFromDay, options.prevToDay)) addDayToKpis(prevRangeKpis, day);
    }
    for (const [dayKey, cost] of Object.entries(summary.costByDay || {})) {
      if (!inRange(dayKey, range.fromDay, range.toDay)) continue;
      session.active = true;
      session.groupNano.mainTurn += Number(cost?.groupNano?.mainTurn) || 0;
      session.groupNano.subagent += Number(cost?.groupNano?.subagent) || 0;
      session.groupNano.background += Number(cost?.groupNano?.background) || 0;
      session.pricedTokens += Number(cost?.pricedTokens) || 0;
      session.partial ||= cost?.hasUnpricedOrUnreadable === true;
    }
    const api = getOwnKey(summary.daily || {}, todayKey)?.api;
    if (api) {
      todayDeepseek.costNano += Number(api.costNano) || 0;
      todayDeepseek.pricedTokens += Number(api.pricedTokens) || 0;
      todayDeepseek.calls += Number(api.calls) || 0;
      todayDeepseek.unpricedCount += Number(api.unpricedCount) || 0;
      todayDeepseek.unreadableCount += Number(api.unreadableCount) || 0;
      todayDeepseek.cacheSavedNano += Number(api.cacheSavedNano) || 0;
      todayDeepseek.peakCostNano += Number(api.peakCostNano) || 0;
      todayDeepseek.offPeakCostNano += Number(api.offPeakCostNano) || 0;
      for (const key of ['inputOther', 'cacheRead', 'output']) {
        todayDeepseek.bucketAmountsNano[key] += Number(api.bucketAmountsNano?.[key]) || 0;
      }
      for (const model of Array.isArray(api.models) ? api.models : []) {
        if (!todayDeepseek.models.includes(model)) todayDeepseek.models.push(model);
      }
    }
  }
  todayDeepseek.models.sort();
  finalizeKpis(rangeKpis);
  finalizeKpis(prevRangeKpis);
  finalizeKpis(allTimeKpis);

  const selectedDays = allDays.filter((day) => inRange(day, range.fromDay, range.toDay));
  let dayKeys = listDayKeysBetween(range.fromDay, range.toDay);
  if (dayKeys.length === 0) {
    // 超长区间（>366 天）：从区间末尾向前生成连续 366 个公历日（缺失日补零），不退回活跃日列表
    dayKeys = recentDayKeysEndingAt(range.toDay, 366, range.fromDay);
  } else if (!options.fromDay && !options.toDay && allDays.length > dayKeys.length) {
    dayKeys = selectedDays.length > 366 ? selectedDays.slice(-366) : dayKeys;
  }
  const dailySeries = dayKeys.map((dayKey) => {
    const kpis = emptyKpis();
    const dayModels = new Map();
    for (const { summary } of summaries) {
      const day = getOwnKey(summary.daily || {}, dayKey);
      if (!day) continue;
      addDayToKpis(kpis, day);
      for (const [model, buckets] of Object.entries(day.models || {})) {
        if (!dayModels.has(model)) dayModels.set(model, [0, 0, 0, 0]);
        addFour(dayModels.get(model), buckets);
      }
    }
    finalizeKpis(kpis);
    return {
      day: dayKey,
      b: kpis.b,
      totalTokens: kpis.totalTokens,
      effectiveTokens: kpis.effectiveTokens,
      costNano: kpis.costNano,
      requests: kpis.requests,
      cacheHitPercent: kpis.cacheHitPercent,
      avgTokens: kpis.avgTokensPerRequest,
      hasData: kpis.requests > 0,
      models: [...dayModels].map(([model, b]) => ({ model, totalTokens: totalFour(b), b }))
        .sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model))
    };
  });

  const modelsTable = [...models].map(([model, b]) => ({ model, b, totalTokens: totalFour(b), costNano: modelCosts.get(model) || 0 }))
    .sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model));
  const topLimit = Number.isInteger(options.topLimit) && options.topLimit > 0 ? options.topLimit : 5;
  const candidates = [];
  let excludedCount = 0;
  for (const [sessionId, session] of sessions) {
    session.costNano = session.groupNano.mainTurn + session.groupNano.subagent + session.groupNano.background;
    if (session.costNano > 0) {
      candidates.push({ sessionId, ...session });
    } else if (session.active && session.partial) {
      excludedCount += 1;
    }
  }
  candidates.sort((a, b) => b.costNano - a.costNano || (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0));
  const items = candidates.slice(0, topLimit).map((session) => ({
    sessionId: session.sessionId,
    shortId: (session.sessionId.startsWith('session_') ? session.sessionId.slice(8) : session.sessionId).slice(0, 8),
    cwdName: session.cwdName,
    costNano: session.costNano,
    pricedTokens: session.pricedTokens,
    partial: session.partial,
    groupNano: { ...session.groupNano }
  }));

  const subItems = [...sessions.entries()]
    .map(([sessionId, s]) => ({ sessionId, session: s, subTokens: totalFour(s.subB) }))
    .filter((entry) => entry.subTokens > 0)
    .sort((a, b) => b.subTokens - a.subTokens || a.sessionId.localeCompare(b.sessionId))
    .slice(0, topLimit)
    .map(({ sessionId, session, subTokens }) => ({
      sessionId,
      shortId: (sessionId.startsWith('session_') ? sessionId.slice(8) : sessionId).slice(0, 8),
      cwdName: session.cwdName,
      subTokens,
      subEffectiveTokens: session.subB[0] + session.subB[2] + session.subB[3],
      subB: [...session.subB]
    }));

  const hourlySeries = hourBuckets.map((cell, hour) => ({
    hour,
    b: cell.b,
    totalTokens: totalFour(cell.b),
    effectiveTokens: cell.b[0] + cell.b[2] + cell.b[3],
    costNano: cell.costNano,
    hasData: totalFour(cell.b) > 0
  }));

  return {
    todayKey,
    range,
    hasData: rangeKpis.requests > 0,
    rangeKpis,
    prevRangeKpis,
    allTimeKpis,
    bucketTotals: [...rangeKpis.b],
    dailySeries,
    hourlySeries,
    todayDeepseek,
    modelsTable,
    scopeTable,
    topSubscriptionSessions: { items: subItems },
    topSessions: {
      items,
      totalSessions: allSessionIds.size,
      readSessions: readSessionIds.size,
      // 失败未读取会话与已读取但因未计价未入榜会话互不相交，未计入总数为两者之和
      excludedCount: excludedCount + Math.max(0, allSessionIds.size - readSessionIds.size),
      failedSessions: Math.max(0, allSessionIds.size - readSessionIds.size)
    }
  };
}
