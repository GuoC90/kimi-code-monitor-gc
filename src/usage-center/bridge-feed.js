/**
 * KCM 面板状态与 kap WS 桥 → 用量中心只读数据/事件桥（薄适配层）。
 * 额度、外部余额直接读 KCM 已有内存快照；事件只传调度/模型所需最小字段，不传对话正文或工具参数。
 */

import { panel as defaultPanel } from '../content/panel-state.js';
import {
  getSessionId as defaultGetSessionId,
  getSecondaryAccounts as defaultGetSecondaryAccounts,
  subscribeBridgeFeed as defaultSubscribe
} from '../panel-app/bridge.js';
import { parseRouteSessionId } from '../panel-app/direct.js';
import { QUOTA_STALE_MS as STALE_QUOTA_MS } from '../metrics.js';
const STALE_EXTERNAL_MS = 5 * 60_000;
const MAX_FETCH_FUTURE_SKEW_MS = 30_000;
const QUOTA_SAMPLES_KEY = 'kcm.uc.quotaSamples';
const QUOTA_SAMPLE_MIN_GAP_MS = 30_000;
const QUOTA_SAMPLE_KEEP_MS = 6 * 60 * 60 * 1000;
const QUOTA_SAMPLE_LIMIT = 120;

const FORWARDED_EVENT_TYPES = new Set([
  'turn.started', 'turn.step.started', 'turn.step.completed',
  'turn.ended', 'turn.completed', 'tool.result',
  'agent.status.updated', 'config.update',
  'full_compaction.begin', 'full_compaction.complete', 'context.apply_compaction'
]);

function finiteOrNull(value) {
  const n = Number(value);
  return value !== null && value !== '' && Number.isFinite(n) ? n : null;
}

function parseResetMs(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value) {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function sanitizeSampleList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((s) => ({ t: finiteOrNull(s?.t), pct: finiteOrNull(s?.pct) }))
    .filter((s) => s.t !== null && s.pct !== null && s.pct >= 0 && s.pct <= 100)
    .slice(-QUOTA_SAMPLE_LIMIT);
}

function loadQuotaSamplesByChannel(storage) {
  const empty = Object.create(null);
  try {
    const raw = storage?.getItem(QUOTA_SAMPLES_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // 兼容早期扁平主渠道样本格式
      const mainList = sanitizeSampleList(parsed);
      if (mainList.length) empty['kimi-current'] = mainList;
      return empty;
    }
    if (parsed && typeof parsed === 'object') {
      for (const [key, list] of Object.entries(parsed)) {
        if (!key || typeof key !== 'string') continue;
        const clean = sanitizeSampleList(list);
        if (clean.length) Object.defineProperty(empty, key, { value: clean, enumerable: true, writable: true, configurable: true });
      }
    }
    return empty;
  } catch {
    return empty;
  }
}

export function createBridgeFeed(options = {}) {
  const panelState = options.panelState || defaultPanel;
  const getSessionIdFn = options.getSessionIdFn || defaultGetSessionId;
  const getSecondaryAccountsFn = options.getSecondaryAccountsFn || defaultGetSecondaryAccounts;
  const subscribeFn = options.subscribeFn || defaultSubscribe;
  const getPathname = options.getPathname || (() => globalThis.location?.pathname || '');
  const getHash = options.getHash || (() => globalThis.location?.hash || '');
  const nowFn = options.now || (() => Date.now());
  const storage = options.storage !== undefined ? options.storage : defaultStorage();

  const listeners = new Set();
  let unsubscribeBridge = null;
  let disposed = false;
  let samplesByChannel = loadQuotaSamplesByChannel(storage);

  function recordQuotaSample() {
    const nowMs = nowFn();
    const mainWindowT = finiteOrNull(panelState.quotaWindowFetchedAt?.['5h']);
    // 有窗口独立时间戳时用真实 5h 更新时间并在未前进时跳过；无该字段的兼容环境沿用消息到达时间与间隔节流
    const hasWindowClock = mainWindowT !== null;
    const candidates = [{ id: 'kimi-current', pct: finiteOrNull(panelState.lastQuotaPct?.['5h']), t: hasWindowClock ? mainWindowT : nowMs, skipUnchanged: hasWindowClock }];
    for (const a of getSecondaryAccountsFn() || []) {
      if (!a || typeof a !== 'object') continue;
      const id = String(a.id || a.label || '');
      if (id) {
        const at = finiteOrNull(a.fetchedAt);
        candidates.push({ id, pct: finiteOrNull(a.pct5h), t: at ?? nowMs, skipUnchanged: at !== null });
      }
    }
    let changed = false;
    for (const item of candidates) {
      if (!item.id || item.pct === null) continue;
      const sampleT = Number(item.t);
      if (!Number.isFinite(sampleT) || sampleT <= 0) continue;
      const oldList = Object.hasOwn(samplesByChannel, item.id) ? samplesByChannel[item.id] : [];
      const last = oldList[oldList.length - 1];
      if (last && (sampleT - last.t < QUOTA_SAMPLE_MIN_GAP_MS || (item.skipUnchanged && sampleT <= last.t))) continue;
      let next = oldList.filter((s) => nowMs - s.t <= QUOTA_SAMPLE_KEEP_MS);
      next.push({ t: sampleT, pct: item.pct });
      if (next.length > QUOTA_SAMPLE_LIMIT) next = next.slice(-QUOTA_SAMPLE_LIMIT);
      Object.defineProperty(samplesByChannel, item.id, { value: next, enumerable: true, writable: true, configurable: true });
      changed = true;
    }
    if (!changed) return;
    try {
      const plain = Object.fromEntries(Object.entries(samplesByChannel).map(([k, v]) => [k, [...v]]));
      storage?.setItem(QUOTA_SAMPLES_KEY, JSON.stringify(plain));
    } catch {
      // localStorage 配额或隐私模式失败不影响内存样本
    }
  }

  function ensureSubscribed() {
    if (unsubscribeBridge || disposed) return;
    unsubscribeBridge = subscribeFn((msg) => handleRawMessage(msg));
  }

  function forwardToListeners(event) {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // 单个订阅方异常不影响其他订阅方
      }
    }
  }

  function handleRawMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'quota' || msg.type === 'quotaAccounts' || msg.type === 'external') {
      if (msg.type !== 'external') recordQuotaSample();
      forwardToListeners({ kind: 'quota' });
      return;
    }
    if (msg.type === 'session') {
      forwardToListeners({ kind: 'session', sessionId: typeof msg.sid === 'string' ? msg.sid : '' });
      return;
    }
    if (msg.type === 'event') {
      const ev = msg.event;
      if (!ev || typeof ev !== 'object') return;
      if (ev.kcmReplay === true || ev.kcmReplayHistory === true || ev.replay === true) return;
      const type = ev.type;
      if (!FORWARDED_EVENT_TYPES.has(type)) return;
      const payload = ev.payload && typeof ev.payload === 'object' ? ev.payload : {};
      const agentId = String(ev.agent_id ?? ev.agentId ?? payload.agent_id ?? payload.agentId ?? 'main');
      const pendingValue = Object.hasOwn(payload, 'pending_compaction') ? payload.pending_compaction
        : Object.hasOwn(payload, 'pendingCompaction') ? payload.pendingCompaction
          : Object.hasOwn(ev, 'pending_compaction') ? ev.pending_compaction
            : Object.hasOwn(ev, 'pendingCompaction') ? ev.pendingCompaction : undefined;
      const compactingRaw = Object.hasOwn(payload, 'compacting') ? payload.compacting : ev.compacting;
      forwardToListeners({
        kind: 'activity',
        eventType: type,
        sessionId: typeof ev.session_id === 'string' ? ev.session_id
          : (typeof payload.session_id === 'string' ? payload.session_id : ''),
        agentId,
        busyPhase: type === 'agent.status.updated' ? (typeof payload.phase === 'string' ? payload.phase : '') : undefined,
        compacting: typeof compactingRaw === 'boolean' ? compactingRaw : undefined,
        hasPendingCompaction: pendingValue !== undefined ? Boolean(pendingValue) : undefined,
        modelAlias: type === 'config.update'
          ? (typeof payload.modelAlias === 'string' ? payload.modelAlias : '')
          : (typeof payload.model === 'string' ? payload.model : '')
      });
    }
  }

  function getFocusedSessionId() {
    const pathname = getPathname();
    if (typeof pathname === 'string' && pathname.includes('/sessions/')) {
      return parseRouteSessionId(pathname);
    }
    const hash = typeof getHash === 'function' ? getHash() : '';
    if (typeof hash === 'string' && hash.includes('/sessions/')) {
      return parseRouteSessionId(hash);
    }
    // 明确在主页/根路径时不回退旧 bridge sid，避免新建会话页误用上一会话上下文
    if (pathname === '/' || pathname === '' || pathname.endsWith('/index.html')) return '';
    const sid = getSessionIdFn();
    return typeof sid === 'string' && sid && sid !== 'panel' ? sid : '';
  }

  function getSharedQuotaSnapshot() {
    const now = nowFn();
    const kimiRows = [];

    const fiveHourPct = finiteOrNull(panelState.lastQuotaPct?.['5h']);
    const lastMonth = panelState.lastMonthQuota;
    let monthPct = null;
    if (lastMonth && lastMonth.usedRatio !== undefined && lastMonth.usedRatio !== null) {
      const ratio = Number(lastMonth.usedRatio);
      if (Number.isFinite(ratio)) monthPct = ratio * 100;
    }
    if (monthPct === null) monthPct = finiteOrNull(panelState.lastQuotaPct?.month);

    const monthResetMs = parseResetMs(lastMonth?.resetAt);
    const quotaFetchedAt = finiteOrNull(panelState.quotaFetchedAt);
    const fiveHourWindowT = finiteOrNull(panelState.quotaWindowFetchedAt?.['5h']);
    const rowFetchedAt = fiveHourPct !== null ? (fiveHourWindowT ?? quotaFetchedAt) : quotaFetchedAt;
    if (fiveHourPct !== null || monthPct !== null || quotaFetchedAt !== null) {
      kimiRows.push({
        id: 'kimi-current',
        label: '主',
        fiveHourPct,
        fiveHourResetMs: finiteOrNull(panelState.quotaResetAt?.['5h']),
        monthPct,
        monthResetMs,
        fetchedAt: rowFetchedAt,
        stale: rowFetchedAt === null || rowFetchedAt > now + MAX_FETCH_FUTURE_SKEW_MS || now - rowFetchedAt > STALE_QUOTA_MS
      });
    }

    for (const a of getSecondaryAccountsFn() || []) {
      if (!a || typeof a !== 'object') continue;
      const fetchedAt = finiteOrNull(a.fetchedAt);
      kimiRows.push({
        id: String(a.id || a.label || ''),
        label: String(a.label || a.id || ''),
        providerId: typeof a.providerId === 'string' ? a.providerId : '',
        fiveHourPct: finiteOrNull(a.pct5h),
        fiveHourResetMs: finiteOrNull(a.reset5hMs),
        monthPct: finiteOrNull(a.pctMonth),
        monthResetMs: finiteOrNull(a.resetMonthMs),
        fetchedAt,
        stale: a.needsReauth === true || fetchedAt === null || fetchedAt > now + MAX_FETCH_FUTURE_SKEW_MS || now - fetchedAt > STALE_QUOTA_MS
      });
    }

    let deepseek = null;
    const providers = Array.isArray(panelState.externalProviders) ? panelState.externalProviders : [];
    const ds = providers.find((p) => p && p.provider === 'deepseek');
    if (ds) {
      const fetchedAt = finiteOrNull(ds.fetchedAt);
      const error = typeof ds.error === 'string' ? ds.error : '';
      deepseek = {
        total: finiteOrNull(ds.total),
        granted: finiteOrNull(ds.granted),
        paid: finiteOrNull(ds.paid),
        currency: ds.currency || '¥',
        fetchedAt,
        stale: Boolean(error) || fetchedAt === null || fetchedAt > now + MAX_FETCH_FUTURE_SKEW_MS || now - fetchedAt > STALE_EXTERNAL_MS,
        error
      };
    }

    return { kimiRows, deepseek };
  }

  return {
    getSharedQuotaSnapshot,
    getQuotaSamples: (channelId = 'kimi-current') => {
      const list = Object.hasOwn(samplesByChannel, channelId) ? samplesByChannel[channelId] : [];
      return list.map((s) => ({ ...s }));
    },
    getQuotaSamplesByChannel: () => Object.fromEntries(
      Object.entries(samplesByChannel).map(([k, list]) => [k, list.map((s) => ({ ...s }))])
    ),
    getFocusedSessionId,
    // 注意：panelState.agentModelHint.main 在 KCM 内定义为「累计用量最大模型」，仅作 wire/DOM 模型源
    // 均未就绪时的最后一级瞬时回退；调用方优先使用 wire context.lastModelAlias 与 DOM 模型标签映射。
    getMainModelAlias: () => {
      const m = panelState.agentModelHint?.main;
      return typeof m === 'string' && m ? m : '';
    },
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      ensureSubscribed();
      return () => listeners.delete(listener);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (unsubscribeBridge) {
        try { unsubscribeBridge(); } catch { /* 忽略 */ }
        unsubscribeBridge = null;
      }
      listeners.clear();
    }
  };
}
