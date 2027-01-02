import { usageDayKey } from '../metrics.js';

export function buildTodayOverviewFromMerged(merged, dayKey, { now = Date.now() } = {}) {
  const b = Array.isArray(merged?.rangeKpis?.b) ? merged.rangeKpis.b : [0, 0, 0, 0];
  const b0 = Number(b[0]) || 0;
  const b1 = Number(b[1]) || 0;
  const b2 = Number(b[2]) || 0;
  const b3 = Number(b[3]) || 0;
  const ds = merged?.todayDeepseek || {};
  return {
    dayKey,
    totalTokens: b0 + b1 + b2 + b3,
    newTokens: b0 + b2 + b3,
    uncachedInput: b0,
    cacheRead: b1,
    cacheWrite: b2,
    output: b3,
    dsCostNano: Number(ds.costNano) || 0,
    dsCalls: Number(ds.calls) || 0,
    loading: false,
    updatedAt: now
  };
}

export function computeTodayOverview(controller, now = Date.now(), loading = false) {
  const dayKey = usageDayKey(new Date(now));
  if (loading || !controller || typeof controller.getMerged !== 'function') {
    return {
      dayKey,
      totalTokens: 0,
      newTokens: 0,
      uncachedInput: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      dsCostNano: 0,
      dsCalls: 0,
      loading: true,
      updatedAt: now
    };
  }
  const merged = controller.getMerged({ fromDay: dayKey, toDay: dayKey, todayKey: dayKey });
  return buildTodayOverviewFromMerged(merged, dayKey, { now });
}

export function resolveTodayOverviewSnapshot(nextOverview, prevOverview) {
  if (nextOverview?.loading === true
      && prevOverview && prevOverview.loading !== true
      && prevOverview.dayKey === nextOverview.dayKey) {
    return prevOverview;
  }
  return nextOverview;
}
