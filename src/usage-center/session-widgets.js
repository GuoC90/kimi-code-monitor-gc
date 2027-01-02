import {
  DEFAULT_UC_SETTINGS,
  SELECTORS,
  UC_LAST_HANDOFF_KEY,
  UC_SETTINGS_KEY,
  normalizeUcSettings
} from './contracts.js';
import { formatBudgetTokens } from './format.js';
import { buildLocalHandoffCard, normalizeHandoffEvidence } from './handoff-card.js';
import {
  CONTINUATION_POLICIES,
  buildCompactDraft,
  computeCacheProfileForModel,
  cacheWarmthColorPair,
  compactionStatusColorPair,
  decideContinuation,
  matchQuotaRowExact,
  normalizePolicyMode
} from './reminder.js';
import { loadCacheProfiles } from './cache-probe.js';
import { computeWindowPace, MIN_FIVE_HOUR_MS } from './quota-pace.js';
import { buildTurnFooterIndex, resolveTurnFooterText } from './turn-footer.js';
import { insertCompactDraft, writeClipboard } from './composer-draft.js';
import { ensureWidgetStyles } from './widget-styles.js';

const FEEDBACK_CLEAR_MS = 2_500;
const JUST_COMPACTED_HIDE_MS = 90_000;
const FACTS_TIMEOUT_MS = 2_500;
const FACTS_TIMEOUT_MS_DEEP = 3_600;

export function resolveBarActions(primary, secondary) {
  const mapOne = (tag) => {
    if (tag === 'compact_focused') return 'compact';
    if (tag === 'prepare_handoff' || tag === 'handoff_new') return 'handoff';
    return null;
  };
  const out = [];
  for (const tag of [primary, secondary]) {
    const mapped = mapOne(tag);
    if (mapped && !out.includes(mapped)) out.push(mapped);
    if (out.length >= 2) break;
  }
  return out;
}
const HANDOFF_DOWNLOAD_BASENAME = 'kcm-handoff';

let nextOwnerId = 1;

export function loadUcSettings(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(UC_SETTINGS_KEY);
    return normalizeUcSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_UC_SETTINGS };
  }
}

export function saveUcSettings(settings, storage = globalThis.localStorage) {
  const normalized = normalizeUcSettings(settings);
  try {
    storage?.setItem(UC_SETTINGS_KEY, JSON.stringify(normalized));
  } catch {
    return normalized;
  }
  return normalized;
}

function setText(node, value) {
  const text = String(value);
  if (node && node.textContent !== text) node.textContent = text;
}

function makeElement(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeButton(doc, className, text) {
  const node = makeElement(doc, 'button', className, text);
  node.type = 'button';
  return node;
}

function validNumber(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

function emptyFacts() {
  return {
    goal: '', initialGoal: '', unansweredLatestUser: '', constraints: [], decisions: [], doNotRepeat: [],
    editedFiles: [], referenceDocs: [], codeFiles: [], commands: [],
    openTodos: [], todoTotalCount: 0, hasTodoSnapshot: false,
    compactionSummary: '', compactionSummaryRaw: '', compactionAt: 0, compactionEventAt: 0,
    summarySections: { goal: '', done: '', next: '', todo: [] },
    lastVerifyFact: null, lastCodeEditAt: 0, lastTodoAt: 0, lastSubstantiveUserAt: 0,
    windowReachedHead: false, ledgerRuleLines: [], userRequirementLines: [],
    turnSummaries: [], skillsUsed: [], orientCommands: [],
    scanRangeText: '', assistantNotes: [], skippedBadLines: 0,
    handoffEvidence: normalizeHandoffEvidence(null)
  };
}

export function createSessionWidgets(options = {}) {
  const doc = options.doc || globalThis.document;
  const getLocale = options.getLocale || (() => 'zh');

  const clipboardWrite = options.clipboardWrite;
  const nowFn = options.nowFn || (() => Date.now());
  const storage = options.storage || globalThis.localStorage;
  const ownerId = String(nextOwnerId++);
  const ownedSelector = `[data-kcm-uc-owner="${ownerId}"]`;

  let settings = normalizeUcSettings(options.initialSettings || loadUcSettings(storage));
  let lastInput = null;
  let disposed = false;
  let observer = null;
  let barEl = null;
  let barModeKey = '';
  let barRefs = null;
  let baseBarNodes = null;
  let feedbackText = '';
  const timers = { debounce: null, feedback: null };
  let boundaryVerifyCache = { key: '', signal: false, fetchedAt: 0, failed: false, inFlight: false };
  let boundaryFetchGen = 0;
  const pendingFlowTimers = new Set();

  let flowGen = 0;
  let handoffInFlight = false;
  let compactInFlight = false;
  let handoffCardEl = null;
  let handoffListenersOn = false;
  let handoffCardRefreshGen = 0;

  function isZh() {
    return !String(getLocale() || 'zh').toLowerCase().startsWith('en');
  }

  function anyEnabled() {
    return Boolean(settings.footerCostEnabled || settings.footerSubTokensEnabled
      || settings.composerDockEnabled || settings.reminderEnabled);
  }

  function clearTimer(name) {
    if (timers[name] !== null) {
      clearTimeout(timers[name]);
      timers[name] = null;
    }
  }

  function scheduleTimer(name, delay, callback) {
    clearTimer(name);
    timers[name] = setTimeout(() => {
      timers[name] = null;
      if (!disposed) callback();
    }, delay);
  }

  function clearAllTimers() {
    clearTimer('debounce');
    clearTimer('feedback');
    clearTimer('copyReset');
    for (const timer of pendingFlowTimers) clearTimeout(timer);
    pendingFlowTimers.clear();
  }

  function isOwnDomTarget(target) {
    if (!target || target.nodeType !== 1 || typeof target.closest !== 'function') return false;
    return Boolean(
      target.closest('[data-kcm-uc-owner]')
      || target.closest('style[data-kcm-uc-widget]')
    );
  }

  function removeBar() {
    barEl?.remove();
    barEl = null;
    barModeKey = '';
    barRefs = null;
    baseBarNodes = null;
  }

  function createBaseBarNodes() {
    const status = makeElement(doc, 'span', 'kcm-uc-inline-status');
    const warmth = makeElement(doc, 'span', 'kcm-uc-warmth-tag');
    const warmthBaseText = doc.createTextNode('');
    const warmthSuffix = makeElement(doc, 'span', 'kcm-uc-warmth-suffix');
    warmth.replaceChildren(warmthBaseText, warmthSuffix);
    const tail = makeElement(doc, 'span', 'kcm-uc-comp-tail');
    status.replaceChildren(warmth, tail);
    const feedback = makeElement(doc, 'span', 'kcm-uc-inline-feedback');
    baseBarNodes = { status, warmth, warmthBaseText, warmthSuffix, tail, feedback };
  }

  function ensureBar() {
    if (barEl && barEl.isConnected) {
      if (!baseBarNodes) createBaseBarNodes();
      return barEl;
    }
    barEl = makeElement(doc, 'div', 'kcm-uc-inline-bar');
    barEl.dataset.kcmUcOwner = ownerId;
    barEl.setAttribute('role', 'group');
    barModeKey = '';
    barRefs = null;
    createBaseBarNodes();
    return barEl;
  }

  function buildBarStructure(key) {
    if (barRefs && barModeKey === key && baseBarNodes) return;
    const zh = isZh();
    const bar = ensureBar();
    const { status, feedback } = baseBarNodes;

    if (key === 'idle') {
      bar.replaceChildren(status, feedback);
      barRefs = { ...baseBarNodes, right: null, dot: null, headline: null, space: null, buttons: [] };
    } else {
      const right = makeElement(doc, 'span', 'kcm-uc-inline-right');
      const dot = makeElement(doc, 'span', 'kcm-uc-inline-dot');
      dot.setAttribute('aria-hidden', 'true');
      const headline = makeElement(doc, 'span', 'kcm-uc-inline-headline');
      const space = makeElement(doc, 'span', 'kcm-uc-inline-space');
      const buttons = [];
      for (const act of key.split('|').filter(Boolean)) {
        if (act === 'compact') {
          const el = makeButton(doc, 'kcm-uc-inline-btn kcm-uc-compact-draft-btn', zh ? '定向压缩' : 'Focused /compact');
          buttons.push({ act, el });
        } else if (act === 'handoff') {
          const el = makeButton(doc, 'kcm-uc-inline-btn kcm-uc-prepare-handoff-btn', zh ? '生成交接稿' : 'Prepare handoff');
          buttons.push({ act, el });
        }
      }
      right.replaceChildren(dot, headline, space, ...buttons.map((b) => b.el));
      bar.replaceChildren(status, right, feedback);
      barRefs = { ...baseBarNodes, right, dot, headline, space, buttons };
    }
    barModeKey = key;
  }

  function computeAssessment(input, now) {
    const summary = input.mainSummary || {};
    const ctx = summary.context || {};
    const modelKind = input.channelModelKind || input.currentModelKind || 'subscription';
    const boundModelAlias = input.channelModelAlias ?? input.currentModelAlias ?? '';
    const rows = Array.isArray(input.sharedQuota?.kimiRows) ? input.sharedQuota.kimiRows : [];
    const boundRow = modelKind === 'subscription'
      ? matchQuotaRowExact(rows, boundModelAlias)
      : null;
    let fiveHourPct = null;
    let pace = null;
    let monthPct = null;
    let monthResetMs = null;
    if (boundRow) {
      fiveHourPct = validNumber(boundRow.fiveHourPct) ? Number(boundRow.fiveHourPct) : null;
      monthPct = validNumber(boundRow.monthPct) ? Number(boundRow.monthPct) : null;
      monthResetMs = validNumber(boundRow.monthResetMs) ? Number(boundRow.monthResetMs) : null;
      const byCh = input.quotaSamplesByChannel;
      const rowId = String(boundRow.id || 'kimi-current');
      const channelSamples = byCh && Array.isArray(byCh[rowId])
        ? byCh[rowId]
        : (!byCh && rowId === 'kimi-current' && Array.isArray(input.quotaSamples) ? input.quotaSamples : []);
      pace = computeWindowPace({
        usedPct: fiveHourPct,
        resetMs: Number(boundRow.fiveHourResetMs),
        windowMs: MIN_FIVE_HOUR_MS,
        now,
        samples: channelSamples
      });
    }
    const policy = CONTINUATION_POLICIES[normalizePolicyMode(settings.policyMode)];
    const cacheProfiles = input.cacheProfiles || loadCacheProfiles(storage) || {};
    const cacheProfile = computeCacheProfileForModel({
      modelKind,
      modelAlias: boundModelAlias,
      cacheProfiles
    });
    const assessment = decideContinuation({
      nativeContext: input.nativeContext || null,
      nativeSampleAt: input.nativeSampleAt,
      liveRingUsage: input.liveRingUsage || null,
      ringSampleAt: input.ringSampleAt,
      tokensUsed: input.tokensUsed,
      tokensSampleAt: input.tokensSampleAt,
      contextSummary: ctx,
      maxTokens: input.modelMaxContextSize || null,
      maxContextSize: input.modelMaxContextSize || null,
      modelKind,
      loopControl: input.loopControl || null,
      compactionPhase: input.compactionPhase || 'idle',
      pendingCompactInstructionQueued: input.pendingCompactInstructionQueued === true,
      lastRequestAt: ctx.lastRequestAt || null,
      lastCacheHitRatio: ctx.lastCacheHitRatio ?? null,
      fiveHourPct,
      monthPct,
      monthResetMs,
      pace,
      agentBusy: input.agentBusy === true || isWorkingSession(input),
      sessionMain: summary.sessionMain || null,
      lastEndedAt: summary.sessionMain?.lastEndedAt ?? null,
      verificationSignal: currentBoundarySignal(input),
      cacheProfile
    }, now, policy);
    return {
      assessment,
      quotaPaceModelKind: modelKind,
      quotaRisk: assessment.metrics?.quotaHigh5h === true || assessment.metrics?.monthHigh === true,
      channelLabel: boundRow ? String(boundRow.label || '') : '',
      edgeStartMs: cacheProfile?.edgeStartMs,
      cliffStartMs: cacheProfile?.cliffStartMs
    };
  }

  function boundaryKeyOf(input) {
    const summary = input?.mainSummary || {};
    const ctx = summary.context || {};
    return `${input?.sessionId || ''}|${Number(ctx.lastTurnPromptAt) || 0}|${Number(summary.sessionMain?.lastEndedAt) || 0}`;
  }

  function currentBoundarySignal(input) {
    return boundaryVerifyCache.key === boundaryKeyOf(input) && !boundaryVerifyCache.inFlight
      ? boundaryVerifyCache.signal
      : false;
  }

  function ensureBoundaryVerificationFetched(input, metrics) {
    const fetcher = input?.getHandoffFacts || options.getHandoffFacts;
    if (typeof fetcher !== 'function' || !metrics || input.agentBusy === true || isWorkingSession(input)) return;
    const lastEndedAt = Number(input.mainSummary?.sessionMain?.lastEndedAt) || 0;
    if (lastEndedAt <= 0 || metrics.inCooldown || metrics.cacheWarmthState === 'warm' || metrics.cacheWarmthState === 'na' || metrics.cacheWarmthState === 'warming') return;
    const policy = CONTINUATION_POLICIES[normalizePolicyMode(settings.policyMode)];
    if (metrics.contextTokens == null || !(Number(metrics.contextWindow) > 0)) return;
    if (Number(metrics.contextTokens) < policy.boundaryMinRatio * Number(metrics.contextWindow)) return;

    const key = boundaryKeyOf(input);
    const nowMs = nowFn();
    if (boundaryVerifyCache.key === key) {
      if (boundaryVerifyCache.inFlight) return;
      if (!boundaryVerifyCache.failed) return;
      if (nowMs - boundaryVerifyCache.fetchedAt < 60_000) return;
    }

    const gen = ++boundaryFetchGen;
    const sid = String(input.sessionId || '');
    boundaryVerifyCache = { key, signal: false, fetchedAt: nowMs, failed: false, inFlight: true };
    let timer = null;
    const timeoutPromise = new Promise((resolve) => {
      timer = setTimeout(() => {
        pendingFlowTimers.delete(timer);
        resolve(null);
      }, FACTS_TIMEOUT_MS);
      pendingFlowTimers.add(timer);
    });
    Promise.race([
      Promise.resolve().then(() => fetcher(sid)).catch(() => null),
      timeoutPromise
    ]).then((raw) => {
      if (timer !== null) {
        clearTimeout(timer);
        pendingFlowTimers.delete(timer);
      }
      if (disposed || gen !== boundaryFetchGen) return;
      const ok = Boolean(raw && typeof raw === 'object' && raw.readFailed !== true);
      boundaryVerifyCache = {
        key,
        signal: ok && raw.verificationSignal === true,
        fetchedAt: nowFn(),
        failed: !ok,
        inFlight: false
      };
      if (lastInput && String(lastInput.sessionId || '') === sid) renderDom(lastInput);
    });
  }

  function barHeadline(primary, metrics, reasonCodes, zh, channelLabel = '') {
    const rInt = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : '--');
    const prefix = channelLabel ? `${channelLabel} ` : '';
    if (primary === 'prepare_handoff') {
      if (metrics.quotaHigh5h && metrics.monthHigh) {
        return zh
          ? `${prefix}5h ${rInt(metrics.fiveHourPct)}% / 月 ${rInt(metrics.monthPct)}%（预计 ${rInt(metrics.projectedMonthPct)}%）偏紧`
          : `${prefix}5h ${rInt(metrics.fiveHourPct)}% / mo ${rInt(metrics.monthPct)}% (proj ${rInt(metrics.projectedMonthPct)}%) tight`;
      }
      if (metrics.quotaHigh5h) {
        return zh ? `${prefix}5h ${rInt(metrics.fiveHourPct)}% 偏紧` : `${prefix}5h ${rInt(metrics.fiveHourPct)}% quota tight`;
      }
      if (metrics.monthHigh) {
        return zh
          ? `本月额度预计超支（月 ${rInt(metrics.monthPct)}% → 预计 ${rInt(metrics.projectedMonthPct)}%）`
          : `Monthly quota projected over (${rInt(metrics.monthPct)}% → est. ${rInt(metrics.projectedMonthPct)}%)`;
      }
      return zh ? `${prefix}额度偏紧` : `${prefix}quota tight`;
    }
    if (primary === 'compact_focused') {
      return zh ? '临近自动压缩' : 'Near auto-compaction';
    }
    const n = Number(metrics.compactionCount) || 0;
    if (n > 0) {
      return zh
        ? `已压 ${n} 次，建议新开`
        : `${n} compactions: start fresh`;
    }
    if (reasonCodes.includes('cold_cache_context_handoff')) {
      const state = metrics.cacheWarmthState;
      if (zh) return state === 'broken' ? '缓存已失效，建议新开' : state === 'edge' ? '缓存将冷，建议新开' : '缓存已冷，建议新开';
      return state === 'broken' ? 'Cache broken: start fresh' : state === 'edge' ? 'Cache cooling: start fresh' : 'Cache cold: start fresh';
    }
    if (reasonCodes.includes('task_boundary_handoff')) {
      return zh ? '阶段已收口，建议新开' : 'Milestone done: start fresh';
    }
    return zh ? '临近压缩，建议新开' : 'Near limit: start fresh';
  }

  function compactBarHeadline(primary, metrics, reasonCodes, zh, channelLabel = '') {
    const rInt = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : '--');
    const chPrefix = channelLabel ? `${channelLabel} ` : '';
    if (primary === 'prepare_handoff') {
      if (metrics.quotaHigh5h && metrics.monthHigh) {
        if (validNumber(metrics.projectedMonthPct)) {
          return zh
            ? `${chPrefix}5h ${rInt(metrics.fiveHourPct)}% · 月→预计${rInt(metrics.projectedMonthPct)}%`
            : `${chPrefix}5h ${rInt(metrics.fiveHourPct)}% · mo→${rInt(metrics.projectedMonthPct)}%`;
        }
        return zh
          ? `${chPrefix}5h ${rInt(metrics.fiveHourPct)}% / 月 ${rInt(metrics.monthPct)}%`
          : `${chPrefix}5h ${rInt(metrics.fiveHourPct)}% / mo ${rInt(metrics.monthPct)}%`;
      }
      if (metrics.quotaHigh5h) {
        return zh ? `${chPrefix}5h ${rInt(metrics.fiveHourPct)}% 偏紧` : `${chPrefix}5h ${rInt(metrics.fiveHourPct)}% tight`;
      }
      if (metrics.monthHigh) {
        if (validNumber(metrics.projectedMonthPct)) {
          return zh
            ? `月 ${rInt(metrics.monthPct)}%→预计${rInt(metrics.projectedMonthPct)}%`
            : `mo ${rInt(metrics.monthPct)}%→proj ${rInt(metrics.projectedMonthPct)}%`;
        }
        return zh ? `月 ${rInt(metrics.monthPct)}% 偏高` : `mo ${rInt(metrics.monthPct)}% high`;
      }
      return zh ? '额度偏紧' : 'Quota tight';
    }
    if (primary === 'compact_focused') {
      return zh ? '临近自动压缩' : 'Near auto-compact';
    }
    const compCount = Number(metrics.compactionCount) || 0;
    if (compCount > 0) return zh ? '建议新开' : 'Start fresh';
    if (reasonCodes.includes('cold_cache_context_handoff')) return zh ? '建议新开' : 'Start fresh';
    if (reasonCodes.includes('task_boundary_handoff')) return zh ? '阶段已收口' : 'Milestone done';
    return zh ? '临近压缩' : 'Near limit';
  }

  function warmthParts(metrics, ctx, now, zh, working = false) {
    const lastReq = Number(ctx?.lastRequestAt) || Number(metrics?.lastRequestAt) || 0;
    if (!(lastReq > 0)) return { base: zh ? '缓存 —' : 'Cache —', suffix: '' };
    const idleMs = Math.max(0, now - lastReq);
    const idleMin = Math.max(1, Math.round(idleMs / 60000));
    const state = metrics.cacheWarmthState;
    if (state === 'warming') return { base: zh ? '缓存升温中' : 'cache warming', suffix: '' };
    if (working) {
      const activeSuffix = zh ? '（进行中）' : ' (active)';
      if (state === 'warm') return { base: zh ? '缓存热' : 'cache warm', suffix: activeSuffix };
      if (state === 'edge') return { base: zh ? '缓存将冷' : 'cache edge', suffix: activeSuffix };
      if (state === 'cool') return { base: zh ? '缓存冷' : 'cache cold', suffix: activeSuffix };
      if (state === 'broken') return { base: zh ? '缓存已失效' : 'cache broken', suffix: '' };
      return { base: zh ? '缓存未标定' : 'cache uncalibrated', suffix: '' };
    }
    if (state === 'warm') {
      const suffix = idleMs >= 60_000 ? (zh ? `（闲 ${idleMin}分）` : ` (idle ${idleMin}m)`) : '';
      return { base: zh ? '缓存热' : 'cache warm', suffix };
    }
    if (state === 'edge') return { base: zh ? '缓存将冷' : 'cache edge', suffix: zh ? `（闲 ${idleMin}分）` : ` (idle ${idleMin}m)` };
    if (state === 'cool') return { base: zh ? '缓存已冷' : 'cache cold', suffix: zh ? `（闲 ${idleMin}分）` : ` (idle ${idleMin}m)` };
    if (state === 'broken') return { base: zh ? '缓存已失效' : 'cache broken', suffix: '' };
    return { base: zh ? '缓存未标定' : 'cache uncalibrated', suffix: '' };
  }

  function isWorkingSession(input) {
    if (input?.agentBusy === true) return true;
    if (input?.compactionPhase === 'compacting' || input?.compactionPhase === 'queued') return true;
    const ctx = input?.mainSummary?.context || {};
    const lastPromptAt = Number(ctx.lastTurnPromptAt) || 0;
    const lastEndedAt = Number(input?.mainSummary?.sessionMain?.lastEndedAt) || 0;
    return lastPromptAt > 0 && lastPromptAt > lastEndedAt;
  }

  function renderInlineBar(input, now) {
    if (!settings.composerDockEnabled) {
      removeBar();
      return;
    }
    const { assessment, channelLabel, edgeStartMs, cliffStartMs } = computeAssessment(input, now);
    const metrics = assessment.metrics || {};
    if (!(Number(metrics.lastRequestAt) > 0)) { removeBar(); return; }

    const compactionAt = Number(input.mainSummary?.context?.compactionAt) || 0;
    const ctx = input.mainSummary?.context || {};
    const suppressByCompaction = input.compactionPhase === 'queued'
      || input.compactionPhase === 'compacting'
      || (compactionAt > 0 && now - compactionAt >= 0 && now - compactionAt < JUST_COMPACTED_HIDE_MS)
      || (compactionAt > 0 && validNumber(metrics.tokenSampleAt) && Number(metrics.tokenSampleAt) < compactionAt);
    const primary = assessment.primary || 'none';
    if (primary === 'none') ensureBoundaryVerificationFetched(input, metrics);
    const showAlert = settings.reminderEnabled === true && !suppressByCompaction && primary !== 'none' && primary !== 'quota_only';

    const zh = isZh();
    const card = doc.querySelector(SELECTORS.composerCard);
    if (!card?.parentNode) {
      removeBar();
      return;
    }
    const bar = ensureBar();
    if (bar.parentNode !== card.parentNode || card.nextSibling !== bar) {
      card.parentNode.insertBefore(bar, card.nextSibling);
    }

    const compCount = Number(metrics.compactionCount) || 0;
    const reasonCodes = assessment.reasonCodes || [];
    const idleMsForTip = Number(ctx.lastRequestAt) > 0 ? Math.max(0, now - Number(ctx.lastRequestAt)) : (Number(metrics.idleMs) || 0);
    const idleMinTip = Math.round(idleMsForTip / 60000);
    const warmthZh = { warm: '缓存热', edge: '缓存将冷', cool: '缓存冷', warming: '缓存升温中', broken: '缓存已失效', na: '缓存未标定' };
    const warmthEn = { warm: 'cache warm', edge: 'cache edge', cool: 'cache cool', warming: 'cache warming', broken: 'cache broken', na: 'cache uncalibrated' };
    const reasonZh = reasonCodes.includes('task_boundary_handoff')
      ? '本轮验证通过'
      : reasonCodes.includes('multi_compaction_handoff')
        ? `已多次压缩（${compCount} 次）`
        : reasonCodes.includes('multi_compaction_carry_handoff')
          ? '已多次压缩且上下文已重新累积'
          : reasonCodes.includes('cold_cache_context_handoff')
            ? '缓存非热且上下文较大'
            : metrics.monthHigh && !metrics.quotaHigh5h ? '本月额度预计超支' : metrics.quotaHigh5h ? '5h 额度偏紧' : (reasonCodes.includes('quota_high_prep_handoff') ? '额度偏紧' : '临近压缩触发线');
    const reasonEn = reasonCodes.includes('task_boundary_handoff')
      ? 'Verified this turn'
      : reasonCodes.includes('multi_compaction_handoff')
        ? `Compacted multiple times (${compCount})`
        : reasonCodes.includes('multi_compaction_carry_handoff')
          ? 'Compacted multiple times with rebuilt context'
          : reasonCodes.includes('cold_cache_context_handoff')
            ? 'Cache not warm with large context'
            : (metrics.monthHigh || metrics.quotaHigh5h) ? 'quota tight' : 'Near compaction trigger';

    const freeTxt = validNumber(metrics.freeSpace) ? formatBudgetTokens(Number(metrics.freeSpace)) : '--';
    const p5Txt = validNumber(metrics.fiveHourPct) ? `${Math.round(Number(metrics.fiveHourPct))}%` : '--';
    const pmTxt = validNumber(metrics.monthPct) ? `${Math.round(Number(metrics.monthPct))}%` : '--';
    const projTxt = metrics.monthHigh && validNumber(metrics.projectedMonthPct) ? `（预计月底 ${Math.round(Number(metrics.projectedMonthPct))}%）` : '';
    const projEn = metrics.monthHigh && validNumber(metrics.projectedMonthPct) ? ` (proj ${Math.round(Number(metrics.projectedMonthPct))}%)` : '';
    const quotaPrefix = channelLabel ? `${channelLabel} ` : '';
    const unprofiledZh = metrics.unprofiledModel || metrics.cacheWarmthState === 'na' ? ' · 缓存参数未标定，可在设置中测试' : '';
    const unprofiledEn = metrics.unprofiledModel || metrics.cacheWarmthState === 'na' ? ' · cache profile uncalibrated' : '';

    const working = isWorkingSession(input);
    const parts = warmthParts(metrics, ctx, now, zh, working);
    const compText = compCount > 0 ? (zh ? `已压 ${compCount} 次` : `${compCount}x compacted`) : (zh ? '未压缩' : 'Not compacted');
    const actions = showAlert ? resolveBarActions(primary, assessment.secondary || 'none') : [];
    buildBarStructure(showAlert ? (actions.join('|') || 'handoff') : 'idle');

    const r = barRefs;
    r.warmthBaseText.nodeValue = parts.base;
    setText(r.warmthSuffix, parts.suffix);
    setText(r.tail, ` · ${compText}`);
    bar.dataset.warmth = metrics.cacheWarmthState || 'na';
    const colors = cacheWarmthColorPair({
      cacheWarmthState: metrics.cacheWarmthState,
      idleMs: idleMsForTip,
      edgeStartMs,
      cliffStartMs
    });
    bar.style.setProperty('--kcm-warmth-light', colors.light);
    bar.style.setProperty('--kcm-warmth-dark', colors.dark);
    const compColors = compactionStatusColorPair({ compactionCount: compCount, actionable: showAlert });
    bar.style.setProperty('--kcm-comp-light', compColors.light);
    bar.style.setProperty('--kcm-comp-dark', compColors.dark);
    setText(r.feedback, feedbackText);
    r.feedback.style.display = feedbackText ? '' : 'none';

    if (!showAlert) {
      bar.dataset.mode = 'idle';
      bar.dataset.kind = 'idle';
      bar.dataset.level = '0';
      bar.title = zh
        ? `${warmthZh[metrics.cacheWarmthState] || '缓存 —'}（${working ? '进行中' : `空闲 ${idleMinTip} 分钟`}）· 已压 ${compCount} 次 · 上下文已用 ${metrics.contextPercent ?? '--'}%（距自动压缩触发线余 ${freeTxt}，非窗口物理剩余） · ${quotaPrefix}5h ${p5Txt} / 月 ${pmTxt}${unprofiledZh}`
        : `${warmthEn[metrics.cacheWarmthState] || 'cache —'} (${working ? 'active' : `idle ${idleMinTip}m`}) · ${compCount} compactions · context ${metrics.contextPercent ?? '--'}% (free to auto-compact ${freeTxt}) · ${quotaPrefix}5h ${p5Txt} / mo ${pmTxt}${unprofiledEn}`;
      return;
    }

    const level = metrics.nearTrigger || metrics.quotaHigh5h || metrics.monthHigh ? '2' : '1';
    bar.dataset.mode = 'alert';
    bar.dataset.level = level;
    bar.dataset.kind = primary;
    r.dot.dataset.tone = level === '2' ? 'danger' : 'warn';
    setText(r.headline, compactBarHeadline(primary, metrics, reasonCodes, zh, channelLabel));
    setText(r.space, '');
    const longHeadline = barHeadline(primary, metrics, reasonCodes, zh, channelLabel);
    bar.title = zh
      ? `${longHeadline} · ${reasonZh} · 上下文已用 ${metrics.contextPercent ?? '--'}%（距自动压缩触发线余 ${freeTxt}，非窗口物理剩余） · 已压 ${compCount} 次 · ${warmthZh[metrics.cacheWarmthState] || '缓存 —'}${working ? '（进行中）' : (idleMinTip > 0 ? `（空闲 ${idleMinTip} 分钟）` : '')} · ${quotaPrefix}5h ${p5Txt} / 月 ${pmTxt}${projTxt}${unprofiledZh}`
      : `${longHeadline} · ${reasonEn} · context ${metrics.contextPercent ?? '--'}% (free to auto-compact ${freeTxt}) · ${compCount} compactions · ${warmthEn[metrics.cacheWarmthState] || 'cache'}${working ? ' (active)' : (idleMinTip > 0 ? ` (idle ${idleMinTip}m)` : '')} · ${quotaPrefix}5h ${p5Txt} / mo ${pmTxt}${projEn}${unprofiledEn}`;

    for (const b of r.buttons) {
      b.el.onclick = null;
      b.el.disabled = false;
      if (b.act === 'compact') {
        b.el.disabled = compactInFlight;
        setText(b.el, compactInFlight
          ? (zh ? '正在生成…' : 'Preparing…')
          : (zh ? '定向压缩' : 'Focused /compact'));
        b.el.onclick = (ev) => { ev?.stopPropagation?.(); void compactFocusFlow(b.el).catch(() => {}); };
      } else {
        b.el.disabled = handoffInFlight;
        setText(b.el, handoffInFlight
          ? (zh ? '正在生成交接…' : 'Generating…')
          : (zh ? '生成交接稿' : 'Prepare handoff'));
        b.el.onclick = (ev) => { ev?.stopPropagation?.(); void prepareHandoffFlow('prepare', b.el).catch(() => {}); };
      }
    }

    setText(r.feedback, feedbackText);
    r.feedback.style.display = feedbackText ? '' : 'none';
  }

  function renderFooters() {
    const owned = `.kcm-uc-turn${ownedSelector}`;
    if (!settings.footerCostEnabled && !settings.footerSubTokensEnabled) {
      for (const node of doc.querySelectorAll(owned)) node.remove();
      return;
    }
    const sessionId = String(lastInput?.sessionId || '');
    if (!sessionId) {
      for (const node of doc.querySelectorAll(owned)) node.remove();
      return;
    }
    const source = lastInput.mainSummary
      ? { ...lastInput.mainSummary, liveTurn: lastInput.liveTurn || lastInput.mainSummary.liveTurn || null }
      : (lastInput.liveTurn ? { liveTurn: lastInput.liveTurn } : null);
    const index = buildTurnFooterIndex(source, sessionId);
    const locale = getLocale();
    for (const anchor of doc.querySelectorAll(SELECTORS.turnAnchor)) {
      const footer = anchor.querySelector(SELECTORS.turnFooter);
      if (!footer) continue;
      const turnId = String(anchor.getAttribute('data-turn-id') || anchor.dataset.turnId || '');
      let span = footer.querySelector(`:scope > ${owned}`);
      if (!turnId) {
        span?.remove();
        continue;
      }
      const result = resolveTurnFooterText(index, sessionId, turnId, {
        activationAt: validNumber(lastInput.activationAt) ? Number(lastInput.activationAt) : 0,
        includeHistoryCost: settings.footerIncludeHistoryCost,
        settings,
        locale
      });
      if (!result) {
        span?.remove();
        continue;
      }
      if (!span) {
        span = makeElement(doc, 'span', 'kcm-uc-turn');
        span.dataset.kcmUcOwner = ownerId;
        span.setAttribute('role', 'note');
        footer.appendChild(span);
      }
      const signature = JSON.stringify([result.text, result.title, result.kind]);
      if (span.dataset.kcmUcSig === signature) continue;
      setText(span, result.text);
      span.setAttribute('title', result.title);
      span.setAttribute('data-kind', result.kind);
      span.dataset.kcmUcSig = signature;
    }
  }

  async function getFactsWithFallback(deep = false, sessionIdOverride) {
    const startSessionId = String(sessionIdOverride !== undefined ? sessionIdOverride : (lastInput?.sessionId || ''));
    const fetcher = lastInput?.getHandoffFacts || options.getHandoffFacts;
    if (typeof fetcher !== 'function') {
      return { facts: emptyFacts(), wirePath: '', sessionTitle: '', usedFallback: true, readFailed: true, startSessionId };
    }
    let timeoutId = null;
    const timeoutMs = deep ? FACTS_TIMEOUT_MS_DEEP : FACTS_TIMEOUT_MS;
    const timeoutPromise = new Promise((resolve) => {
      timeoutId = setTimeout(() => resolve(null), timeoutMs);
    });
    try {
      const raw = await Promise.race([
        Promise.resolve().then(() => (deep ? fetcher(startSessionId, { deep: true }) : fetcher(startSessionId))).catch(() => null),
        timeoutPromise
      ]);
      if (!raw || typeof raw !== 'object') {
        return { facts: emptyFacts(), wirePath: '', sessionTitle: '', usedFallback: true, readFailed: true, startSessionId };
      }
      const factsObj = raw.facts && typeof raw.facts === 'object' ? raw.facts : raw;
      const str = (v) => (typeof v === 'string' ? v : '');
      const arrStr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
      const numOrNull = (v) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
      const lvf = factsObj.lastVerifyFact && typeof factsObj.lastVerifyFact === 'object' && !Array.isArray(factsObj.lastVerifyFact)
        ? factsObj.lastVerifyFact
        : null;
      const summarySec = factsObj.summarySections && typeof factsObj.summarySections === 'object' && !Array.isArray(factsObj.summarySections)
        ? factsObj.summarySections
        : {};
      const facts = {
        goal: str(factsObj.goal),
        initialGoal: str(factsObj.initialGoal),
        unansweredLatestUser: str(factsObj.unansweredLatestUser),
        constraints: arrStr(factsObj.constraints),
        decisions: arrStr(factsObj.decisions),
        doNotRepeat: arrStr(factsObj.doNotRepeat),
        editedFiles: Array.isArray(factsObj.editedFiles) ? factsObj.editedFiles : [],
        referenceDocs: Array.isArray(factsObj.referenceDocs) ? factsObj.referenceDocs : [],
        codeFiles: Array.isArray(factsObj.codeFiles) ? factsObj.codeFiles : [],
        commands: Array.isArray(factsObj.commands) ? factsObj.commands.map((c) => ({ ...(c && typeof c === 'object' ? c : {}) })) : [],
        openTodos: Array.isArray(factsObj.openTodos)
          ? factsObj.openTodos.map((t) => ({ title: str(t?.title), status: t?.status === 'in_progress' ? 'in_progress' : 'pending' }))
          : [],
        todoTotalCount: Number(factsObj.todoTotalCount) || 0,
        hasTodoSnapshot: factsObj.hasTodoSnapshot === true,
        compactionSummary: str(factsObj.compactionSummary),
        compactionSummaryRaw: str(factsObj.compactionSummaryRaw),
        compactionAt: Number(factsObj.compactionAt) || 0,
        compactionEventAt: Number(factsObj.compactionEventAt) || 0,
        summarySections: {
          goal: str(summarySec.goal),
          done: str(summarySec.done),
          next: str(summarySec.next),
          todo: arrStr(summarySec.todo)
        },
        lastVerifyFact: lvf ? {
          command: str(lvf.command),
          completed: lvf.completed === true,
          failed: lvf.failed === true,
          isVerify: lvf.isVerify === true,
          passCount: numOrNull(lvf.passCount),
          failCount: numOrNull(lvf.failCount),
          exitCode: Number.isInteger(lvf.exitCode) ? lvf.exitCode : null,
          time: Number(lvf.time) || 0,
          resultTime: Number(lvf.resultTime) || 0
        } : null,
        lastCodeEditAt: Number(factsObj.lastCodeEditAt) || 0,
        lastTodoAt: Number(factsObj.lastTodoAt) || 0,
        lastSubstantiveUserAt: Number(factsObj.lastSubstantiveUserAt) || 0,
        windowReachedHead: factsObj.windowReachedHead === true,
        ledgerRuleLines: arrStr(factsObj.ledgerRuleLines),
        userRequirementLines: arrStr(factsObj.userRequirementLines),
        turnSummaries: arrStr(factsObj.turnSummaries),
        skillsUsed: arrStr(factsObj.skillsUsed),
        orientCommands: arrStr(factsObj.orientCommands),
        scanRangeText: str(factsObj.scanRangeText || raw.scanRangeText),
        assistantNotes: Array.isArray(factsObj.assistantNotes) ? factsObj.assistantNotes : [],
        skippedBadLines: Number(factsObj.skippedBadLines) || 0,
        handoffEvidence: normalizeHandoffEvidence(factsObj.handoffEvidence)
      };
      const usedFallback = !facts.goal && !facts.editedFiles.length && !facts.commands.length;
      const readFailed = raw.readFailed === true || factsObj.readFailed === true;
      return {
        facts,
        wirePath: typeof raw.wirePath === 'string' ? raw.wirePath : '',
        sessionTitle: typeof raw.sessionTitle === 'string' ? raw.sessionTitle : '',
        usedFallback,
        readFailed,
        startSessionId
      };
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
  }

  async function copyText(text) {
    try {
      return Boolean(await writeClipboard(doc, doc?.defaultView || globalThis, text, clipboardWrite));
    } catch {
      return false;
    }
  }

  function saveLastHandoff(sessionId, text, mode) {
    try {
      storage?.setItem(UC_LAST_HANDOFF_KEY, JSON.stringify({
        sessionId: String(sessionId || ''), text: String(text || ''), mode: String(mode || ''), savedAt: nowFn()
      }));
    } catch { /* 存储失败不影响预览 */ }
  }

  function defaultDownloadText(text, filename) {
    const win = doc?.defaultView || globalThis;
    const BlobCtor = win.Blob || globalThis.Blob;
    const urlApi = win.URL || globalThis.URL;
    if (!BlobCtor || !urlApi?.createObjectURL) return;
    const blob = new BlobCtor([text], { type: 'text/markdown;charset=utf-8' });
    const url = urlApi.createObjectURL(blob);
    try {
      const a = doc.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      (doc.body || doc.documentElement).appendChild(a);
      a.click?.();
      a.remove?.();
    } finally {
      try { urlApi.revokeObjectURL?.(url); } catch { /* 忽略 */ }
    }
  }

  function onHandoffDocKeydown(event) {
    if (event.key === 'Escape') {
      event.stopPropagation?.();
      closeHandoffCard();
    }
  }

  function onHandoffDocPointerdown(event) {
    if (!handoffCardEl) return;
    if (handoffCardEl.contains(event.target)) return;
    closeHandoffCard();
  }

  function closeHandoffCard() {
    handoffCardRefreshGen += 1;
    if (doc && handoffListenersOn) {
      doc.removeEventListener('keydown', onHandoffDocKeydown, true);
      doc.removeEventListener('pointerdown', onHandoffDocPointerdown, true);
      handoffListenersOn = false;
    }
    handoffCardEl?.remove();
    handoffCardEl = null;
  }

  function openHandoffCard({ text, mode, copied, usedFallback, meta }) {
    if (handoffCardEl) closeHandoffCard();
    if (!doc?.body) return;
    const cardGen = ++handoffCardRefreshGen;
    const zh = isZh();
    const card = makeElement(doc, 'div', 'kcm-uc-handoff-card');
    card.dataset.kcmUcOwner = ownerId;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'false');
    card.setAttribute('aria-label', zh ? '交接文档预览' : 'Handoff document preview');

    const head = makeElement(doc, 'div', 'kcm-uc-handoff-head');
    const title = makeElement(doc, 'div', 'kcm-uc-handoff-title', zh ? '交接文档' : 'Handoff document');
    const closeBtn = makeButton(doc, 'kcm-uc-handoff-close', '×');
    closeBtn.setAttribute('aria-label', zh ? '关闭预览' : 'Close preview');
    closeBtn.onclick = () => closeHandoffCard();
    head.append(title, closeBtn);

    const guide = makeElement(doc, 'div', 'kcm-uc-handoff-guide');
    const updateGuide = (copiedNow, fallbackNow, state = 'initial') => {
      const parts = [];
      parts.push(zh
        ? '本地生成，未改输入框。可去新会话手动粘贴发送，或等额度恢复后再继续。'
        : 'Generated locally; composer untouched. Paste into a new session manually, or resume after quota resets.');
      if (state === 'refreshFailed') {
        parts.push(zh ? '读取日志失败，正文与存档保持不变。' : 'Log read failed — text and saved copy unchanged.');
      } else if (state === 'refreshed') {
        parts.push(zh ? '已刷新正文（未复制或下载）。' : 'Refreshed (not copied/downloaded).');
      } else if (state === 'copyOk' || (state === 'initial' && copiedNow)) {
        parts.push(zh ? '已复制到剪贴板。' : 'Copied to clipboard.');
      } else if (state === 'copyFail' || (state === 'initial' && !copiedNow)) {
        parts.push(zh ? '复制未成功：请点「复制全文」或「下载 .md」。' : 'Auto-copy failed: use Copy All or Download .md.');
      }
      if (fallbackNow) parts.push(zh ? '提示：未读到尾部细节锚点，当前为简版。' : 'Note: detail anchors unavailable, simplified draft.');
      setText(guide, parts.join(' '));
    };
    updateGuide(copied, usedFallback, 'initial');

    const ta = makeElement(doc, 'textarea', 'kcm-uc-handoff-text');
    ta.value = text;
    ta.spellcheck = false;

    const actions = makeElement(doc, 'div', 'kcm-uc-handoff-actions');
    const copyBtn = makeButton(doc, 'kcm-uc-handoff-btn kcm-uc-handoff-copy', zh ? '复制全文' : 'Copy all');
    const downloadBtn = makeButton(doc, 'kcm-uc-handoff-btn kcm-uc-handoff-download', zh ? '下载 .md' : 'Download .md');
    const refreshBtn = makeButton(doc, 'kcm-uc-handoff-btn kcm-uc-handoff-refresh', zh ? '刷新数据' : 'Refresh data');

    copyBtn.onclick = async () => {
      const ok = await copyText(ta.value);
      setText(copyBtn, ok ? (zh ? '已复制 ✓' : 'Copied ✓') : (zh ? '复制未成功' : 'Copy failed'));
      updateGuide(ok, usedFallback, ok ? 'copyOk' : 'copyFail');
      scheduleTimer('copyReset', FEEDBACK_CLEAR_MS, () => {
        if (copyBtn.isConnected) setText(copyBtn, zh ? '复制全文' : 'Copy all');
      });
    };
    downloadBtn.onclick = () => {
      const fn = typeof options.downloadText === 'function' ? options.downloadText : defaultDownloadText;
      const sidPart = String(meta?.sessionId || 'session').replace(/^session_/, '').slice(0, 12) || 'session';
      try { fn(ta.value, `${HANDOFF_DOWNLOAD_BASENAME}-${sidPart}.md`); } catch { /* 下载异常不崩页面 */ }
    };
    refreshBtn.onclick = async () => {
      if (refreshBtn.disabled || handoffCardEl !== card) return;
      const genAtClick = flowGen;
      const cardGenAtClick = cardGen;
      const sidAtClick = String(meta?.sessionId || '');
      if (!sidAtClick || String(lastInput?.sessionId || '') !== sidAtClick) return;
      refreshBtn.disabled = true;
      try {
        const got = await getFactsWithFallback(true, sidAtClick);
        if (disposed || genAtClick !== flowGen || cardGenAtClick !== handoffCardRefreshGen
          || handoffCardEl !== card || !card.isConnected
          || String(lastInput?.sessionId || '') !== sidAtClick) return;
        if (got.readFailed === true) {
          updateGuide(false, false, 'refreshFailed');
          return;
        }
        const newText = buildLocalHandoffCard({
          facts: got.facts,
          sessionTitle: got.sessionTitle || meta?.sessionTitle || '',
          sessionId: sidAtClick,
          wirePath: got.wirePath || meta?.wirePath || ''
        });
        ta.value = newText;
        saveLastHandoff(sidAtClick, newText, mode);
        updateGuide(false, got.usedFallback, 'refreshed');
      } catch {
        if (!disposed && handoffCardEl === card && card.isConnected) updateGuide(false, false, 'refreshFailed');
      } finally {
        if (refreshBtn.isConnected && handoffCardEl === card) refreshBtn.disabled = false;
      }
    };
    actions.append(refreshBtn, downloadBtn, copyBtn);
    card.append(head, guide, ta, actions);
    doc.body.appendChild(card);
    handoffCardEl = card;
    if (!handoffListenersOn && doc) {
      doc.addEventListener('keydown', onHandoffDocKeydown, true);
      doc.addEventListener('pointerdown', onHandoffDocPointerdown, true);
      handoffListenersOn = true;
    }
  }

  async function prepareHandoffFlow(mode = 'prepare', _triggerBtn = null) {
    if (disposed || handoffInFlight) return;
    const gen = flowGen;
    const startSessionId = String(lastInput?.sessionId || '');
    handoffInFlight = true;
    try {
      if (lastInput) renderDom(lastInput);
      const got = await getFactsWithFallback(true);
      if (disposed || gen !== flowGen) return;
      if (String(lastInput?.sessionId || '') !== startSessionId || got.startSessionId !== startSessionId) return;
      if (got.readFailed === true) {
        const zhFail = isZh();
        feedbackText = zhFail
          ? '读取日志失败，未改动剪贴板与交接稿'
          : 'Log read failed — clipboard and handoff untouched';
        scheduleTimer('feedback', FEEDBACK_CLEAR_MS, () => {
          feedbackText = '';
          if (lastInput) renderDom(lastInput);
        });
        return;
      }
      const sessionTitle = got.sessionTitle || lastInput?.sessionTitle || '';
      const text = buildLocalHandoffCard({
        facts: got.facts,
        sessionTitle,
        sessionId: startSessionId,
        wirePath: got.wirePath || ''
      });
      const copied = await copyText(text);
      if (disposed || gen !== flowGen || String(lastInput?.sessionId || '') !== startSessionId) return;
      saveLastHandoff(startSessionId, text, mode);
      const zh = isZh();
      if (copied) {
        feedbackText = zh
          ? (got.usedFallback ? '已生成简版交接并复制（未读到尾部细节锚点）' : '已生成并复制交接文档（未改输入框、未自动新开）')
          : (got.usedFallback ? 'Simplified handoff copied (detail anchors unavailable)' : 'Handoff doc generated & copied (composer untouched)');
      } else {
        feedbackText = zh
          ? '复制未成功，请点预览卡内「复制全文」或「下载 .md」'
          : 'Copy failed — use Copy all or Download .md in preview';
      }
      openHandoffCard({
        text,
        mode,
        copied,
        usedFallback: got.usedFallback,
        meta: { sessionId: startSessionId, sessionTitle, wirePath: got.wirePath || '' }
      });
      scheduleTimer('feedback', FEEDBACK_CLEAR_MS, () => {
        feedbackText = '';
        if (lastInput) renderDom(lastInput);
      });
    } finally {
      if (gen === flowGen) {
        handoffInFlight = false;
        if (!disposed && lastInput) renderDom(lastInput);
      }
    }
  }

  async function compactFocusFlow(_triggerBtn = null) {
    if (disposed || compactInFlight) return;
    const gen = flowGen;
    const startSessionId = String(lastInput?.sessionId || '');
    const composerAtStart = doc?.querySelector?.(SELECTORS.composerCard) || null;
    compactInFlight = true;
    try {
      if (lastInput) renderDom(lastInput);
      const got = await getFactsWithFallback(true);
      if (disposed || gen !== flowGen || String(lastInput?.sessionId || '') !== startSessionId) return;
      if (got.readFailed === true) {
        const zhFail = isZh();
        feedbackText = zhFail
          ? '读取日志失败，未填入压缩草稿'
          : 'Log read failed — no /compact draft inserted';
        scheduleTimer('feedback', FEEDBACK_CLEAR_MS, () => {
          feedbackText = '';
          if (lastInput) renderDom(lastInput);
        });
        return;
      }
      const prompt = buildCompactDraft({
        goal: got.facts.goal,
        editedFiles: got.facts.editedFiles,
        constraints: got.facts.constraints,
        locale: getLocale()
      });
      const composerChanged = composerAtStart
        && (!composerAtStart.isConnected || doc.querySelector(SELECTORS.composerCard) !== composerAtStart);
      let res;
      if (composerChanged) {
        let copied = false;
        try { copied = await writeClipboard(doc, doc?.defaultView || globalThis, prompt, clipboardWrite); } catch { copied = false; }
        res = { mode: 'clipboard', copied };
      } else {
        res = await insertCompactDraft({ doc, text: prompt, clipboardWrite });
      }
      if (disposed || gen !== flowGen || String(lastInput?.sessionId || '') !== startSessionId) return;
      const zh = isZh();
      if (res?.mode === 'insert') {
        feedbackText = zh
          ? (got.usedFallback ? '已填入基础压缩草稿（未读到细节锚点），确认后发送' : '已填入定向压缩草稿，确认后发送（不自动发送）')
          : (got.usedFallback ? 'Draft filled (anchors unavailable), review before sending' : 'Focused /compact draft filled — review and send');
      } else if (res?.mode === 'clipboard' && res?.copied !== false) {
        feedbackText = zh ? '原草稿已保留，定向压缩指令已复制' : 'Composer untouched — prompt copied';
      } else {
        feedbackText = zh ? '复制未成功，请手动输入 /compact' : 'Copy failed — type /compact manually';
      }
      scheduleTimer('feedback', FEEDBACK_CLEAR_MS, () => {
        feedbackText = '';
        if (lastInput) renderDom(lastInput);
      });
    } finally {
      if (gen === flowGen) {
        compactInFlight = false;
        if (!disposed && lastInput) renderDom(lastInput);
      }
    }
  }

  function renderDom(input) {
    if (disposed || !doc || !input || !anyEnabled()) return;
    ensureWidgetStyles(doc);
    renderFooters();
    const now = Number.isFinite(input.now) ? input.now : nowFn();
    renderInlineBar(input, now);
  }

  function invalidateAsyncFlows() {
    flowGen += 1;
    boundaryFetchGen += 1;
    for (const timer of pendingFlowTimers) clearTimeout(timer);
    pendingFlowTimers.clear();
    clearTimer('feedback');
    boundaryVerifyCache = { key: '', signal: false, fetchedAt: 0, failed: false, inFlight: false };
    handoffInFlight = false;
    compactInFlight = false;
    closeHandoffCard();
  }

  function syncObserver() {
    if (disposed || !doc) return;
    if (!anyEnabled()) {
      observer?.disconnect();
      observer = null;
      clearAllTimers();
      for (const node of doc.querySelectorAll(`.kcm-uc-turn${ownedSelector}`)) node.remove();
      removeBar();
      invalidateAsyncFlows();
      return;
    }
    if (observer) return;
    const MutationObserverClass = doc.defaultView?.MutationObserver || globalThis.MutationObserver;
    if (!MutationObserverClass) return;
    observer = new MutationObserverClass((records) => {
      if (disposed || !anyEnabled()) return;
      if (Array.isArray(records) && records.length > 0 && !records.some(rec => !isOwnDomTarget(rec?.target))) return;
      if (timers.debounce !== null) return;
      timers.debounce = setTimeout(() => {
        timers.debounce = null;
        if (!disposed && anyEnabled() && lastInput) renderDom(lastInput);
      }, 150);
    });
    const root = doc.body || doc.documentElement;
    if (root) observer.observe(root, { childList: true, subtree: true });
  }

  function update(input) {
    if (disposed || !input || typeof input !== 'object') return;
    if (lastInput && input.sessionId !== undefined
      && String(input.sessionId || '') !== String(lastInput.sessionId || '')) {
      invalidateAsyncFlows();
      feedbackText = '';
    }
    lastInput = { ...lastInput, ...input };
    if (input.settings) settings = normalizeUcSettings({ ...settings, ...input.settings });
    syncObserver();
    if (anyEnabled()) renderDom(lastInput);
  }

  function setSettings(next) {
    if (disposed) return { ...settings };
    settings = normalizeUcSettings({ ...settings, ...(next && typeof next === 'object' ? next : {}) });
    saveUcSettings(settings, storage);
    if (!anyEnabled()) clearAllTimers();
    syncObserver();
    if (anyEnabled() && lastInput) renderDom(lastInput);
    else if (!anyEnabled()) { removeBar(); invalidateAsyncFlows(); }
    return { ...settings };
  }

  function getSettings() {
    return { ...settings };
  }

  function getStats() {
    return {
      activeTimers: Object.values(timers).filter(timer => timer !== null).length,
      hasObserver: Boolean(observer),
      footerNodes: doc?.querySelectorAll(`.kcm-uc-turn${ownedSelector}`).length || 0,
      inlineBarMounted: Boolean(barEl?.isConnected),
      handoffCardOpen: Boolean(handoffCardEl?.isConnected),
      handoffInFlight: Boolean(handoffInFlight || compactInFlight)
    };
  }

  function dispose() {
    if (disposed) return;
    invalidateAsyncFlows();
    disposed = true;
    observer?.disconnect();
    observer = null;
    clearAllTimers();
    for (const node of doc?.querySelectorAll(`.kcm-uc-turn${ownedSelector}`) || []) node.remove();
    removeBar();
    lastInput = null;
  }

  syncObserver();

  return { update, setSettings, getSettings, dispose, getStats };
}
