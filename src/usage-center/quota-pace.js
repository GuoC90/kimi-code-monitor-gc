/**
 * Kimi 额度窗口配速（5h 滚动窗口与月总额）纯函数。
 * 只学习 CodexBar「围绕重置规划 + 均用参考线 + 近期快照燃尽速率」思想，不含任何第三方代码。
 * 不碰 DOM、不发请求、不读密钥。
 */

export const MIN_FIVE_HOUR_MS = 5 * 60 * 60 * 1000;
export const MONTH_FALLBACK_MS = 30 * 24 * 60 * 60 * 1000;

const RECENT_SAMPLE_WINDOW_MS = 2 * 60 * 60 * 1000;
const MIN_SAMPLE_SPAN_MS = 10 * 60 * 1000;

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

export function readBillingAnchorDay(storage) {
  try {
    const src = storage !== undefined ? storage : globalThis.localStorage;
    const raw = src?.getItem?.('kimiBillingAnchorDay');
    if (raw === null || raw === undefined || raw === '') return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
  } catch {
    return null;
  }
}

export function monthWindowMs(resetMs, now = Date.now(), anchorDay = null) {
  void now;
  const reset = finite(resetMs);
  if (reset === null || reset <= 0) return MONTH_FALLBACK_MS;
  const prev = new Date(reset);
  if (!Number.isFinite(prev.getTime())) return MONTH_FALLBACK_MS;
  const anchorDayOfReset = prev.getDate();
  prev.setDate(1);
  prev.setMonth(prev.getMonth() - 1);
  const lastDay = new Date(prev.getFullYear(), prev.getMonth() + 1, 0).getDate();
  const explicit = Number(anchorDay);
  const targetDay = Number.isInteger(explicit) && explicit >= 1 && explicit <= 31
    ? Math.min(explicit, lastDay)
    : Math.min(anchorDayOfReset, lastDay);
  prev.setDate(targetDay);
  const span = reset - prev.getTime();
  return Number.isFinite(span) && span > 0 ? span : MONTH_FALLBACK_MS;
}

function recentBurnRatePerMs(samples, nowMs) {
  const clean = (Array.isArray(samples) ? samples : [])
    .map((s) => ({ t: finite(s?.t), pct: finite(s?.pct) }))
    .filter((s) => s.t !== null && s.pct !== null && s.t >= nowMs - RECENT_SAMPLE_WINDOW_MS && s.t <= nowMs + 60_000 && s.pct >= 0 && s.pct <= 100)
    .sort((a, b) => a.t - b.t);
  if (clean.length < 2) return 0;

  // 从最新样本向前取连续非下降后缀，剔除窗口重置导致的百分比跌落段
  let startIdx = clean.length - 1;
  while (startIdx > 0 && clean[startIdx - 1].pct <= clean[startIdx].pct + 1e-9) {
    startIdx -= 1;
  }
  const first = clean[startIdx];
  const last = clean[clean.length - 1];
  const spanMs = last.t - first.t;
  const deltaPct = last.pct - first.pct;
  if (spanMs < MIN_SAMPLE_SPAN_MS || deltaPct <= 0) return 0;
  return deltaPct / spanMs;
}

export function computeWindowPace(input = {}) {
  const nowMs = finite(input.now) ?? Date.now();
  const resetMs = finite(input.resetMs);
  const windowMs = finite(input.windowMs);
  const usedRaw = finite(input.usedPct);
  const minRiskUsedPct = finite(input.minRiskUsedPct) ?? 50;

  if (usedRaw === null || resetMs === null || windowMs === null || windowMs <= 0) {
    const clamped = usedRaw === null ? null : Math.min(100, Math.max(0, usedRaw));
    return {
      usedPct: clamped,
      elapsedRatio: null,
      resetInMs: resetMs !== null ? Math.max(0, resetMs - nowMs) : null,
      paceRatio: null,
      paceKnown: false,
      risk: false,
      projectedExhaustMs: null,
      projectedAtResetPct: null,
      remainingPct: clamped !== null ? Math.max(0, 100 - clamped) : null
    };
  }

  const usedPct = Math.min(100, Math.max(0, usedRaw));
  const elapsedRatio = clamp01((nowMs - (resetMs - windowMs)) / windowMs);
  const resetInMs = Math.max(0, resetMs - nowMs);
  const remainingPct = Math.max(0, 100 - usedPct);

  let pctPerMs = recentBurnRatePerMs(input.samples, nowMs);
  if (pctPerMs <= 0 && elapsedRatio >= 0.02 && usedPct > 0) {
    pctPerMs = usedPct / (elapsedRatio * windowMs);
  }

  const paceKnown = pctPerMs > 0;
  const projectedExhaustMs = paceKnown
    ? (remainingPct <= 0 ? nowMs : nowMs + remainingPct / pctPerMs)
    : null;
  const projectedAtResetPct = paceKnown
    ? Math.min(999, usedPct + pctPerMs * resetInMs)
    : null;
  const risk = paceKnown
    && usedPct >= minRiskUsedPct
    && projectedExhaustMs !== null
    && projectedExhaustMs < resetMs - 5 * 60 * 1000;

  return {
    usedPct,
    elapsedRatio,
    resetInMs,
    paceRatio: elapsedRatio > 0 ? usedPct / (elapsedRatio * 100) : null,
    paceKnown,
    risk,
    projectedExhaustMs,
    projectedAtResetPct,
    remainingPct
  };
}
