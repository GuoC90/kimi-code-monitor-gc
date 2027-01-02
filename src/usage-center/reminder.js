import { monthWindowMs, readBillingAnchorDay } from './quota-pace.js';

export const NATIVE_COMPACT_DEFAULTS = Object.freeze({
  triggerRatio: 0.85,
  reservedTokens: 50_000
});

// 本机 120 个主会话实测经验区间（Kimi 托管订阅渠道，非开放 API 5m TTL，亦不适用 DeepSeek）
export const KIMI_CACHE_WARMTH = Object.freeze({
  edgeStartMs: 25 * 60 * 1000,
  cliffStartMs: 30 * 60 * 1000
});

// 冷缓存重开临界点：实测新会话底座+交接稿+重探索约 13 万 token（Kimi 132,038 / DeepSeek 134,866）
export const COLD_HANDOFF_MIN_TOKENS = 130_000;

function positiveNum(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function finiteNonNegative(value) {
  const n = toFiniteNumber(value);
  return n !== null && n >= 0 ? n : null;
}

export function computeCompactionBudget({ tokensUsed, maxTokens, loopControl } = {}) {
  const max = positiveNum(maxTokens);
  const usedRaw = toFiniteNumber(tokensUsed);
  if (max === null || usedRaw === null) return null;
  const lc = loopControl && typeof loopControl === 'object' ? loopControl : {};
  const rawRatio = toFiniteNumber(lc.compaction_trigger_ratio ?? lc.compactionTriggerRatio);
  const ratio = rawRatio !== null && rawRatio >= 0.5 && rawRatio <= 0.99 ? rawRatio : NATIVE_COMPACT_DEFAULTS.triggerRatio;
  const rawReserved = toFiniteNumber(lc.reserved_context_size ?? lc.reservedContextSize);
  const reserved = rawReserved !== null && rawReserved >= 0 ? Math.floor(rawReserved) : NATIVE_COMPACT_DEFAULTS.reservedTokens;
  const byRatio = Math.ceil(max * ratio);
  const byReserve = reserved > 0 && reserved < max ? max - reserved : max;
  const triggerTokens = Math.min(byRatio, byReserve);
  const used = Math.max(0, usedRaw);
  return {
    used,
    max,
    triggerTokens,
    freeSpace: Math.max(0, triggerTokens - used),
    autoCompactBuffer: Math.max(0, max - triggerTokens)
  };
}

export function computeStepGrowthMedian(recentStepDeltas) {
  const list = (Array.isArray(recentStepDeltas) ? recentStepDeltas : [])
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .slice(-8)
    .sort((a, b) => a - b);
  if (list.length < 2) return null;
  const mid = list.length >> 1;
  return list.length % 2 === 1 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

function cacheWarmthThresholds(profile) {
  const edgeMs = positiveNum(profile?.edgeStartMs);
  const cliffRaw = Number(profile?.cliffStartMs);
  const hasProfile = edgeMs !== null && Number.isFinite(cliffRaw) && cliffRaw >= edgeMs;
  return {
    hasProfile,
    edgeThreshold: hasProfile ? edgeMs : KIMI_CACHE_WARMTH.edgeStartMs,
    cliffThreshold: hasProfile ? Math.max(edgeMs, cliffRaw) : KIMI_CACHE_WARMTH.cliffStartMs
  };
}

export function computeCacheWarmth({ modelKind, lastRequestAt, lastCacheHitRatio, now, profile = null } = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const { hasProfile, edgeThreshold, cliffThreshold } = cacheWarmthThresholds(profile);
  if (modelKind !== 'subscription' && !hasProfile) return { state: 'na', idleMs: null, lastCacheHitRatio: null };
  const last = positiveNum(lastRequestAt);
  if (last === null) return { state: 'na', idleMs: null, lastCacheHitRatio: null };
  const idleMs = Math.max(0, nowMs - last);
  const state = idleMs < edgeThreshold ? 'warm' : idleMs < cliffThreshold ? 'edge' : 'cool';
  const hit = toFiniteNumber(lastCacheHitRatio);
  return {
    state,
    idleMs,
    lastCacheHitRatio: hit !== null && hit >= 0 && hit <= 1 ? hit : null
  };
}

export function resolveContextTokens(contextSummary) {
  if (!contextSummary || typeof contextSummary !== 'object') return null;
  const candidates = [
    ['measured', contextSummary.measuredTokens, contextSummary.measuredAt, 0],
    ['turn_recorded', contextSummary.turnRecordedTokens, contextSummary.turnRecordedAt, 1],
    ['compaction', contextSummary.compactionTokensAfter, contextSummary.compactionAt, 2],
    ['last_input', contextSummary.lastInputTokens, contextSummary.lastInputAt, 3]
  ].filter(([, tokens, time]) => Number.isSafeInteger(tokens) && tokens >= 0 && Number.isFinite(time) && time > 0);
  // 排除 tokens<=0 的历史无意义候选（与原口径一致 tokens > 0）
  const positive = candidates.filter(([, tokens]) => tokens > 0);
  if (!positive.length) return null;
  positive.sort((a, b) => b[2] - a[2] || a[3] - b[3]);
  const [source, tokens, time] = positive[0];
  return { tokens, source, time };
}

export function decideCompactDraftAction(currentDraftText, compactPrompt) {
  const existing = typeof currentDraftText === 'string' ? currentDraftText : String(currentDraftText ?? '');
  if (existing.trim().length > 0) return { mode: 'clipboard', text: compactPrompt };
  return { mode: 'insert', text: compactPrompt };
}

function buildCompactPromptZhBase() {
  return '/compact 保留当前任务目标、已修改文件与验证结论、未完成的下一步';
}

function buildCompactPromptEnBase() {
  return '/compact Preserve current goal, modified files, verified results and remaining next steps';
}

export function buildCompactDraft(input = {}, localeInput) {
  const isObj = input && typeof input === 'object';
  const locale = typeof input === 'string' ? input : (localeInput || input?.locale || 'zh');
  const isEn = String(locale || 'zh').toLowerCase().startsWith('en');
  const goal = isObj ? String(input.goal || '').slice(0, 80).trim() : '';
  const files = isObj ? (Array.isArray(input.editedFiles) ? input.editedFiles : []).map((f) => String(f || '').slice(0, 160)).filter(Boolean).slice(0, 6) : [];
  const cons = isObj ? (Array.isArray(input.constraints) ? input.constraints : []).map((c) => String(c || '').slice(0, 60)).filter(Boolean).slice(0, 2) : [];

  if (isEn) {
    const parts = [
      buildCompactPromptEnBase() + ' (concise checkpoint: single-line bullets, 1,500–2,500 words max):',
      'Keep only unresolved or unanswered user requests and active next steps; drop requests already answered or superseded by newer facts, and drop already-resolved intermediate errors.',
      'State git workflow state (uncommitted / committed / pushed) and exact verification outcomes; keep exact file paths, commands, error strings and identifiers verbatim; do not restate AGENTS.md or system-reminder content (they reload separately). List only files essential to the next step, not every file read.'
    ];
    if (goal) parts.push(`Current task focus: ${goal}`);
    if (files.length) parts.push('Key modified files to check: ' + files.join(', '));
    if (cons.length) parts.push('User constraints to keep: ' + cons.join(' | '));
    parts.push('Prioritize: ');
    return parts.join(' ');
  }

  const parts = [
    buildCompactPromptZhBase() + '（精简 checkpoint 格式：单行短 bullet，总长控制在 1500–2500 字以内）：',
    '1) 只保留当前目标中仍未解决或未完成的下一步、未回答的用户请求与已核实的验证结论；已回答/已解决的用户要求、已被新结论推翻的旧结论与已解决的中间报错请直接省略，不要重复带入。',
    '2) 写明代码改动当前的 git 状态（未提交/已提交/已推送）与真实验证结果（未验证的明确标未验证）；文件路径、命令、报错字符串与标识符保持精确原文。',
    '3) 不要复述 AGENTS.md 或系统提醒内容（下一轮会自动加载最新版本）；只保留与下一步直接相关的少量关键文件，不要罗列所有读过的文件。'
  ];
  if (goal) parts.push('当前围绕任务：' + goal + '。');
  if (files.length) parts.push('近期修改的关键文件供核对：' + files.join('、') + '。');
  if (cons.length) parts.push('需继续遵守的用户约束：' + cons.join('；') + '。');
  parts.push('重点保留：');
  return parts.join(' ');
}

export const CONTINUATION_POLICIES = Object.freeze({
  steady: Object.freeze({
    compactionCountThreshold: 3,
    boundaryMinRatio: 0.60,
    boundaryScoreThreshold: 3,
    defaultLeadTokens: 18_000,
    p5cPreferCompactWhenCool: true
  }),
  balanced: Object.freeze({
    compactionCountThreshold: 2,
    boundaryMinRatio: 0.45,
    boundaryScoreThreshold: 3,
    defaultLeadTokens: 24_000,
    p5cPreferCompactWhenCool: false
  }),
  saving: Object.freeze({
    compactionCountThreshold: 1,
    boundaryMinRatio: 0.35,
    boundaryScoreThreshold: 3,
    defaultLeadTokens: 32_000,
    p5cPreferCompactWhenCool: false
  })
});

const ACTION_SET = new Set(['none', 'quota_only', 'prepare_handoff', 'compact_focused', 'handoff_new']);

function finiteNumber(value) {
  return toFiniteNumber(value);
}

const MIN_MS = 60_000;

function positiveNumber(value) {
  const n = finiteNumber(value);
  return n !== null && n > 0 ? n : null;
}

export function normalizePolicyMode(value) {
  return value === 'steady' || value === 'saving' ? value : 'balanced';
}

export const WARM_HIT_MIN_RATIO = 0.5;

export function computeCacheWarmthState({
  modelKind, lastRequestAt, lastCacheHitRatio, now, profile = null,
  lastTurnPromptAt = 0, lastTurnPromptGapMs = null, active = false
} = {}) {
  const base = computeCacheWarmth({ modelKind, lastRequestAt, lastCacheHitRatio, now, profile });
  const hit = base.lastCacheHitRatio;
  if (base.state !== 'na' && active === true) {
    const { cliffThreshold } = cacheWarmthThresholds(profile);
    const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const promptAt = Number(lastTurnPromptAt);
    const gapMs = Number(lastTurnPromptGapMs);
    const lastReq = Number(lastRequestAt);
    if (promptAt > 0 && lastTurnPromptGapMs !== null && Number.isFinite(gapMs)
      && gapMs >= cliffThreshold && nowMs - promptAt < cliffThreshold) {
      if (!Number.isFinite(lastReq) || lastReq <= 0 || lastReq < promptAt) return 'warming';
      if (hit !== null && hit < WARM_HIT_MIN_RATIO && nowMs - lastReq < cliffThreshold) return 'warming';
    }
  }
  if (base.state === 'warm' && hit !== null && hit < WARM_HIT_MIN_RATIO) return 'broken';
  return base.state;
}

const WARMTH_ANCHORS = Object.freeze({
  warmStart: Object.freeze({ light: '#ea580c', dark: '#f97316' }),
  edge: Object.freeze({ light: '#ca8a04', dark: '#eab308' }),
  cool: Object.freeze({ light: '#0284c7', dark: '#38bdf8' }),
  broken: Object.freeze({ light: '#dc2626', dark: '#f87171' }),
  na: Object.freeze({ light: '#6b7280', dark: '#9ca3af' })
});

function hexRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function mixHex(a, b, t) {
  const pa = hexRgb(a);
  const pb = hexRgb(b);
  const ratio = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * ratio).toString(16).padStart(2, '0')).join('');
}

function mixAnchor(a, b, t) {
  return { light: mixHex(a.light, b.light, t), dark: mixHex(a.dark, b.dark, t) };
}

export function cacheWarmthColorPair({ cacheWarmthState, idleMs, edgeStartMs = 25 * 60_000, cliffStartMs = 30 * 60_000 } = {}) {
  const idle = Number.isFinite(Number(idleMs)) ? Math.max(0, Number(idleMs)) : 0;
  const edgeMs = Number(edgeStartMs) > 0 ? Number(edgeStartMs) : 25 * 60_000;
  const cliffMs = Number(cliffStartMs);
  if (cacheWarmthState === 'warming') {
    return { light: WARMTH_ANCHORS.warmStart.light, dark: WARMTH_ANCHORS.warmStart.dark };
  }
  if (cacheWarmthState === 'warm') {
    return mixAnchor(WARMTH_ANCHORS.warmStart, WARMTH_ANCHORS.edge, idle / edgeMs);
  }
  if (cacheWarmthState === 'edge') {
    const span = cliffMs - edgeMs;
    return mixAnchor(WARMTH_ANCHORS.edge, WARMTH_ANCHORS.cool, span > 0 ? (idle - edgeMs) / span : 1);
  }
  if (cacheWarmthState === 'cool') {
    return { light: WARMTH_ANCHORS.cool.light, dark: WARMTH_ANCHORS.cool.dark };
  }
  if (cacheWarmthState === 'broken') {
    return { light: WARMTH_ANCHORS.broken.light, dark: WARMTH_ANCHORS.broken.dark };
  }
  return { light: WARMTH_ANCHORS.na.light, dark: WARMTH_ANCHORS.na.dark };
}

export function compactionStatusColorPair({ compactionCount, actionable = true } = {}) {
  if (!Number.isFinite(compactionCount)) return { light: '#16a34a', dark: '#4ade80' };
  if (compactionCount >= 2) {
    return actionable === false
      ? { light: '#6b7280', dark: '#9ca3af' }
      : { light: '#dc2626', dark: '#f87171' };
  }
  if (compactionCount >= 1) return { light: '#ca8a04', dark: '#eab308' };
  return { light: '#16a34a', dark: '#4ade80' };
}

export function computeP90(values) {
  const list = (Array.isArray(values) ? values : [])
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .sort((a, b) => a - b);
  if (list.length < 5) return null;
  const idx = Math.min(list.length - 1, Math.ceil(0.9 * list.length) - 1);
  return list[idx];
}

export function computeLeadTokens({ stepDeltas, max, policy = CONTINUATION_POLICIES.balanced } = {}) {
  const capMax = positiveNumber(max) || 0;
  const clean = Array.isArray(stepDeltas)
    ? stepDeltas.filter((n) => Number.isSafeInteger(n) && n > 0)
    : [];
  if (clean.length >= 5 && capMax > 0) {
    const p90 = computeP90(clean);
    const raw = Math.min(Math.max(Math.round(p90 * 2), 16_000), 40_000);
    return Math.min(raw, Math.round(capMax * 0.05));
  }
  const def = Number(policy?.defaultLeadTokens) || 24_000;
  return capMax > 0 ? Math.min(def, Math.round(capMax * 0.06)) : def;
}

export function computeQuotaHigh5h({ fiveHourPct, pace, now } = {}) {
  const nowMs = finiteNumber(now) ?? Date.now();
  const pct = finiteNumber(fiveHourPct);
  const paceKnown = pace?.paceKnown === true;
  const paceRisk = pace?.risk === true;
  const rawExhaust = pace ? pace.projectedExhaustMs : null;
  const projectedExhaustInMs = (typeof rawExhaust === 'number' && Number.isFinite(rawExhaust))
    ? rawExhaust - nowMs
    : null;
  return (pct !== null && pct >= 80) || (
    paceKnown && paceRisk && projectedExhaustInMs !== null
    && projectedExhaustInMs >= 0 && projectedExhaustInMs <= 2_700_000
    && pct !== null && pct >= 50
  );
}

function monthSpanMsLocal(resetMs) {
  if (!Number.isFinite(resetMs)) return 30 * 86_400_000;
  return monthWindowMs(resetMs, Date.now(), readBillingAnchorDay());
}

export function computeMonthQuotaRisk({ monthPct, monthResetMs, now, minElapsedDays = 1, pctCeiling = 105 } = {}) {
  const pct = finiteNumber(monthPct);
  const resetMs = finiteNumber(monthResetMs);
  const nowMs = finiteNumber(now) ?? Date.now();
  if (pct === null || resetMs === null || resetMs <= nowMs) {
    return { monthHigh: false, reason: null, daysLeft: null, avgDailyPct: null, projectedAtResetPct: null };
  }
  const spanMs = monthSpanMsLocal(resetMs);
  const daysLeft = (resetMs - nowMs) / 86_400_000;
  const elapsedDays = Math.max(0, (nowMs - (resetMs - spanMs)) / 86_400_000);
  if (elapsedDays < minElapsedDays || pct <= 0) {
    return { monthHigh: false, reason: null, daysLeft, avgDailyPct: pct <= 0 ? 0 : null, projectedAtResetPct: null };
  }
  const avgDailyPct = pct / elapsedDays;
  const projectedAtResetPct = pct + avgDailyPct * daysLeft;
  const monthHigh = projectedAtResetPct > pctCeiling;
  return {
    monthHigh,
    reason: monthHigh ? 'projected_over_quota' : null,
    daysLeft,
    avgDailyPct,
    projectedAtResetPct
  };
}

export function computeInCooldown({ lastCompactionAt, used, triggerTokens, now } = {}) {
  const compAt = positiveNumber(lastCompactionAt);
  const nowMs = finiteNumber(now) ?? Date.now();
  const u = finiteNumber(used);
  const trig = positiveNumber(triggerTokens);
  if (compAt === null || u === null || u < 0 || trig === null) return false;
  const elapsed = nowMs - compAt;
  return elapsed >= 0 && elapsed < 1_800_000 && u < 0.45 * trig;
}

export function matchQuotaRowExact(rows, modelAlias) {
  const list = Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : [];
  const provider = String(modelAlias || '').split('/')[0].trim().toLowerCase();
  if (!list.length || !provider) return null;

  const norm = (row) => {
    const idLow = String(row.id || '').trim().toLowerCase();
    return {
      idLow,
      strippedId: idLow.replace(/^provider:/, ''),
      provId: String(row.providerId || '').trim().toLowerCase(),
      labelLow: String(row.label || '').trim().toLowerCase()
    };
  };

  if (provider === 'kimi-code' || provider === 'managed:kimi-code') {
    const main = list.find((r) => norm(r).idLow === 'kimi-current');
    if (main) return main;
  }
  for (const row of list) {
    const n = norm(row);
    if (n.provId && n.provId === provider) return row;
    if (n.strippedId && n.strippedId === provider) {
      if (n.strippedId === 'kimi-current' && provider !== 'kimi-code' && provider !== 'managed:kimi-code') continue;
      return row;
    }
  }
  for (const row of list) {
    const lbl = norm(row).labelLow;
    if (!lbl) continue;
    if (lbl === provider) return row;
    if (lbl.length >= 3 && provider.startsWith(lbl)) {
      const nextCh = provider[lbl.length];
      if (nextCh !== undefined && !/[a-z0-9]/.test(nextCh)) return row;
    }
  }
  return null;
}

export function computeTaskBoundaryScore({ agentBusy, lastEndedAt, lastRequestAt, now, verificationSignal } = {}) {
  if (agentBusy === true) return 0;
  const nowMs = finiteNumber(now) ?? Date.now();
  const ended = finiteNumber(lastEndedAt) || 0;
  const lastReq = finiteNumber(lastRequestAt) || 0;
  let score = 0;
  if (ended > 0) score += 1;
  if (verificationSignal === true) score += 2;
  const lastActive = Math.max(ended, lastReq);
  if (lastActive > 0 && nowMs - lastActive >= 25 * MIN_MS) score += 1;
  return score;
}

export function computeCacheProfileForModel({ modelKind, modelAlias, cacheProfiles } = {}) {
  if (modelKind === 'subscription') {
    return {
      edgeStartMs: KIMI_CACHE_WARMTH.edgeStartMs,
      cliffStartMs: KIMI_CACHE_WARMTH.cliffStartMs,
      source: 'subscription'
    };
  }
  const alias = String(modelAlias || '');
  const saved = cacheProfiles && typeof cacheProfiles === 'object' && alias
    ? cacheProfiles[alias]
    : null;
  const edgeMs = saved ? positiveNum(saved.edgeStartMs) : null;
  const cliffRaw = Number(saved?.cliffStartMs);
  if (edgeMs !== null && Number.isFinite(cliffRaw) && cliffRaw >= edgeMs) {
    return {
      edgeStartMs: edgeMs,
      cliffStartMs: cliffRaw,
      source: 'measured',
      measuredAt: Number.isFinite(Number(saved.measuredAt)) ? Number(saved.measuredAt) : null
    };
  }
  const lower = alias.toLowerCase();
  if (lower.startsWith('deepseek/') || (modelKind === 'priced' && lower.includes('/deepseek'))) {
    return { edgeStartMs: 30 * MIN_MS, cliffStartMs: 60 * MIN_MS, source: 'deepseek-default' };
  }
  return null;
}

function makeResult(primary, secondary, reasonCodes, metrics) {
  const p = ACTION_SET.has(primary) ? primary : 'none';
  const s = secondary === null || ACTION_SET.has(secondary) ? secondary : null;
  return { action: p, primary: p, secondary: s, reasonCodes: Array.isArray(reasonCodes) ? reasonCodes : [], metrics };
}

export function decideContinuation(rawInput = {}, now = Date.now(), policy = CONTINUATION_POLICIES.balanced) {
  const nowMs = finiteNumber(now) ?? Date.now();
  const pol = policy && typeof policy === 'object' ? policy : CONTINUATION_POLICIES.balanced;
  const ctx = rawInput.contextSummary && typeof rawInput.contextSummary === 'object' ? rawInput.contextSummary : {};
  const compAtRaw = finiteNumber(ctx.compactionAt);
  const lastCompactionAt = compAtRaw !== null && compAtRaw > 0 ? compAtRaw : null;

  const candidates = [];
  const nc = rawInput.nativeContext;
  const nativeUsed = finiteNonNegative(nc?.tokens?.used);
  if (nativeUsed !== null) {
    candidates.push({ used: nativeUsed, time: finiteNumber(rawInput.nativeSampleAt) });
  }
  const lr = rawInput.liveRingUsage;
  const ringUsed = finiteNonNegative(lr?.used);
  if (ringUsed !== null) {
    candidates.push({ used: ringUsed, time: finiteNumber(rawInput.ringSampleAt) });
  }
  const inputTokensUsed = finiteNonNegative(rawInput.tokensUsed);
  if (inputTokensUsed !== null) {
    candidates.push({ used: inputTokensUsed, time: finiteNumber(rawInput.tokensSampleAt) });
  }
  const resolved = resolveContextTokens(ctx);
  if (resolved) candidates.push({ used: resolved.tokens, time: finiteNumber(resolved.time) });

  let used = null;
  let tokenSampleAt = null;
  for (const c of candidates) {
    if (lastCompactionAt === null) {
      used = c.used;
      tokenSampleAt = c.time;
      break;
    }
    if (c.time !== null && c.time >= lastCompactionAt) {
      used = c.used;
      tokenSampleAt = c.time;
      break;
    }
  }
  if (used === null && lastCompactionAt !== null) {
    const after = Number(ctx.compactionTokensAfter);
    if (Number.isSafeInteger(after) && after >= 0 && after > 0) {
      used = after;
      tokenSampleAt = lastCompactionAt;
    }
  }

  const maxCandidates = [
    positiveNumber(nc?.tokens?.max),
    positiveNumber(rawInput.maxTokens),
    positiveNumber(rawInput.maxContextSize),
    lr ? positiveNumber(lr.max) : null
  ];
  const max = maxCandidates.find((v) => typeof v === 'number' && Number.isFinite(v) && v > 0) || null;
  const budget = (max !== null && used !== null)
    ? computeCompactionBudget({ tokensUsed: used, maxTokens: max, loopControl: rawInput.loopControl || null })
    : null;

  const freeSpace = budget ? budget.freeSpace : null;
  const leadTokens = budget ? computeLeadTokens({ stepDeltas: ctx.turnInputDeltasAll, max, policy: pol }) : null;
  const nearTrigger = Boolean(budget && freeSpace <= leadTokens);
  const triggerTokens = budget?.triggerTokens ?? null;
  const inCooldown = computeInCooldown({ lastCompactionAt, used, triggerTokens, now: nowMs });
  const modelKind = rawInput.modelKind || 'subscription';
  const lastEndedAt = rawInput.lastEndedAt ?? rawInput.sessionMain?.lastEndedAt ?? null;
  const lastTurnPromptAt = finiteNumber(ctx.lastTurnPromptAt) || 0;
  const busyStates = ['thinking', 'executing', 'subagent'];
  const agentBusy = rawInput.agentBusy === true || busyStates.includes(rawInput.agentBusy)
    || busyStates.includes(rawInput.agentStatus)
    || (lastTurnPromptAt > 0 && lastTurnPromptAt > (finiteNumber(lastEndedAt) || 0));
  const cacheWarmthState = computeCacheWarmthState({
    modelKind,
    lastRequestAt: rawInput.lastRequestAt ?? ctx.lastRequestAt ?? null,
    lastCacheHitRatio: rawInput.lastCacheHitRatio ?? ctx.lastCacheHitRatio ?? null,
    now: nowMs,
    profile: modelKind !== 'subscription' ? rawInput.cacheProfile || null : null,
    lastTurnPromptAt,
    lastTurnPromptGapMs: ctx.lastTurnPromptGapMs ?? null,
    active: agentBusy
  });
  const fiveHourPct = finiteNumber(rawInput.fiveHourPct);
  const quotaHigh5h = computeQuotaHigh5h({ fiveHourPct, pace: rawInput.pace || null, now: nowMs });
  const monthPct = finiteNumber(rawInput.monthPct);
  const lastRequestAtRaw = rawInput.lastRequestAt ?? ctx.lastRequestAt ?? null;
  const lastRequestAt = positiveNumber(lastRequestAtRaw);
  const monthRisk = modelKind === 'subscription'
    ? computeMonthQuotaRisk({ monthPct, monthResetMs: rawInput.monthResetMs, now: nowMs })
    : { monthHigh: false, projectedAtResetPct: null };
  const compactionBusy = rawInput.compactionPhase === 'compacting'
    || rawInput.compactionPhase === 'queued'
    || rawInput.pendingCompactInstructionQueued === true;
  const taskBoundaryScore = computeTaskBoundaryScore({
    agentBusy, lastEndedAt, lastRequestAt: ctx.lastRequestAt ?? rawInput.lastRequestAt ?? null, now: nowMs, verificationSignal: rawInput.verificationSignal === true
  });
  const rawCompactionCount = finiteNumber(ctx.compactionCount);
  const compactionCount = rawCompactionCount !== null && Number.isSafeInteger(rawCompactionCount) && rawCompactionCount >= 0 ? rawCompactionCount : 0;

  const contextPercent = (max && used !== null)
    ? Math.min(100, Math.round(Math.max(0, used) / max * 1000) / 10)
    : null;
  const lastActiveMs = Math.max(finiteNumber(lastEndedAt) || 0, finiteNumber(ctx.lastRequestAt ?? rawInput.lastRequestAt) || 0);
  const metrics = {
    contextTokens: used,
    tokenSampleAt,
    contextWindow: max,
    contextPercent,
    triggerTokens,
    freeSpace,
    autoCompactBuffer: budget?.autoCompactBuffer ?? null,
    leadTokens,
    nearTrigger,
    compactionCount,
    inCooldown,
    quotaHigh5h,
    cacheWarmthState,
    compactionBusy,
    fiveHourPct,
    monthPct,
    monthHigh: monthRisk.monthHigh,
    projectedMonthPct: monthRisk.projectedAtResetPct,
    lastRequestAt,
    taskBoundaryScore,
    verificationSignal: rawInput.verificationSignal === true,
    idleMs: lastActiveMs > 0 ? Math.max(0, nowMs - lastActiveMs) : null,
    unprofiledModel: modelKind !== 'subscription' && !rawInput.cacheProfile
  };

  const bMinRatio = finiteNumber(pol.boundaryMinRatio) ?? 0.35;
  const bScoreThresh = Number.isFinite(pol.boundaryScoreThreshold) ? pol.boundaryScoreThreshold : 2;
  const cCountThresh = Number.isFinite(pol.compactionCountThreshold) ? pol.compactionCountThreshold : 2;

  if (compactionBusy || used === null || !budget || max === null) {
    return makeResult('none', null, ['suppressed'], metrics);
  }
  if (modelKind === 'subscription' && (quotaHigh5h || monthRisk.monthHigh) && !nearTrigger) {
    const sec = (taskBoundaryScore >= bScoreThresh && used >= bMinRatio * max) ? 'handoff_new' : 'quota_only';
    const reason = !quotaHigh5h && monthRisk.monthHigh ? 'month_high_prep_handoff' : 'quota_high_prep_handoff';
    return makeResult('prepare_handoff', sec, [reason], metrics);
  }
  if (modelKind === 'subscription' && (quotaHigh5h || monthRisk.monthHigh) && nearTrigger) {
    const reason = !quotaHigh5h && monthRisk.monthHigh ? 'month_high_near_trigger_prep_handoff' : 'quota_high_near_trigger_prep_handoff';
    return makeResult('prepare_handoff', 'handoff_new', [reason], metrics);
  }
  if (inCooldown) {
    return makeResult('none', null, ['suppressed'], metrics);
  }
  if (compactionCount >= cCountThresh && nearTrigger) {
    return makeResult('handoff_new', 'compact_focused', ['multi_compaction_handoff'], metrics);
  }
  const edgeLongIdle = cacheWarmthState === 'edge'
    && lastRequestAt !== null
    && nowMs - lastRequestAt >= 30 * MIN_MS;
  if (!agentBusy && used >= COLD_HANDOFF_MIN_TOKENS
    && (cacheWarmthState === 'cool' || cacheWarmthState === 'broken' || edgeLongIdle)) {
    return makeResult('handoff_new', 'compact_focused', ['cold_cache_context_handoff'], metrics);
  }
  if (!agentBusy && compactionCount >= cCountThresh && used >= bMinRatio * max) {
    return makeResult('handoff_new', 'compact_focused', ['multi_compaction_carry_handoff'], metrics);
  }
  if (cacheWarmthState !== 'warm' && cacheWarmthState !== 'na' && cacheWarmthState !== 'warming' && taskBoundaryScore >= bScoreThresh && used >= bMinRatio * max) {
    return makeResult('handoff_new', 'none', ['task_boundary_handoff'], metrics);
  }
  if (nearTrigger && cacheWarmthState === 'warm') {
    return makeResult('compact_focused', 'handoff_new', ['warm_cache_compact'], metrics);
  }
  if (nearTrigger && cacheWarmthState !== 'warm' && cacheWarmthState !== 'warming' && compactionCount === 0) {
    return makeResult('compact_focused', 'handoff_new', ['first_cold_compact_cost_note'], metrics);
  }
  if (nearTrigger && cacheWarmthState !== 'warm' && cacheWarmthState !== 'warming' && compactionCount >= 1) {
    const preferCompact = pol.p5cPreferCompactWhenCool === true;
    return makeResult(
      preferCompact ? 'compact_focused' : 'handoff_new',
      preferCompact ? 'handoff_new' : 'compact_focused',
      ['second_cold_branch'],
      metrics
    );
  }
  return makeResult('none', null, ['not_near_trigger'], metrics);
}
