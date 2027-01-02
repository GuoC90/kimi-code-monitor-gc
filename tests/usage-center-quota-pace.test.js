import test from 'node:test';
import assert from 'node:assert/strict';
import { computeWindowPace, monthWindowMs, MIN_FIVE_HOUR_MS } from '../src/usage-center/quota-pace.js';

const MIN = 60_000;
const HOUR = 60 * MIN;

test('5h 窗口无样本时按时间已过比例与窗口均速估算，正常慢速不报警', () => {
  const now = 10_000_000_000;
  const windowMs = MIN_FIVE_HOUR_MS;
  const resetMs = now + 2 * HOUR; // 剩 2h → 已过 3h（60%）
  const p = computeWindowPace({ usedPct: 50, resetMs, windowMs, now });
  assert.equal(Math.round(p.elapsedRatio * 100), 60);
  assert.equal(p.paceKnown, true);
  assert.equal(p.risk, false);
  assert.equal(p.resetInMs, 2 * HOUR);
  assert.ok(Math.abs(p.projectedAtResetPct - 83.333) < 0.01, `预计重置时用量约 83.3%，实际 ${p.projectedAtResetPct}`);
  assert.ok(Math.abs(p.projectedExhaustMs - (now + 3 * HOUR)) < 2000);
});

test('5h 用量 70% 但时间才过 20% 时判定燃尽过快并早于重置，触发 risk', () => {
  const now = 20_000_000_000;
  const resetMs = now + 4 * HOUR; // 已过 20%
  const p = computeWindowPace({ usedPct: 70, resetMs, windowMs: MIN_FIVE_HOUR_MS, now });
  assert.equal(p.paceKnown, true);
  assert.equal(p.risk, true);
  assert.ok(p.projectedExhaustMs < resetMs - 30 * MIN);
});

test('近期快照斜率优先于窗口平均速率，且忽略窗口重置导致的下降段不产生负速率', () => {
  const now = 30_000_000_000;
  const resetMs = now + 3 * HOUR; // 已过 40%（2h）窗口平均 15% 很慢，但最近 20m 从 10% 涨到 40%
  const samples = [
    { t: now - 20 * MIN, pct: 20 },
    { t: now - 10 * MIN, pct: 35 },
    { t: now, pct: 50 }
  ];
  const fast = computeWindowPace({ usedPct: 50, resetMs, windowMs: MIN_FIVE_HOUR_MS, now, samples });
  assert.equal(fast.risk, true, '最近 20m 消耗 30% 的速度远快于窗口均速且已用 50%，应触发燃尽风险');
  assert.ok(fast.projectedExhaustMs < now + 35 * MIN, `剩余 50% 按 1.5%/min 应约 33 分钟内耗尽，实际 ${(fast.projectedExhaustMs - now) / MIN} 分钟`);

  const withResetDrop = computeWindowPace({
    usedPct: 15, resetMs: now + HOUR, windowMs: MIN_FIVE_HOUR_MS, now,
    samples: [
      { t: now - 30 * MIN, pct: 90 },
      { t: now - 20 * MIN, pct: 2 }, // 窗口中途重置跌落
      { t: now - 10 * MIN, pct: 8 },
      { t: now, pct: 14 }
    ]
  });
  assert.ok(Number.isFinite(withResetDrop.projectedExhaustMs) || withResetDrop.projectedExhaustMs === Infinity);
  assert.ok(!Number.isNaN(withResetDrop.paceRatio));
});

test('低基数时间窗（已过 <2%）无样本时不编配速结论；无效输入安全降级', () => {
  const now = 40_000_000_000;
  const early = computeWindowPace({ usedPct: 1, resetMs: now + MIN_FIVE_HOUR_MS - MIN, windowMs: MIN_FIVE_HOUR_MS, now });
  assert.equal(early.paceKnown, false);
  assert.equal(early.risk, false);
  const bad = computeWindowPace({ usedPct: null, resetMs: now, windowMs: MIN_FIVE_HOUR_MS, now });
  assert.equal(bad.paceKnown, false);
  assert.equal(bad.risk, false);
});

test('monthWindowMs 用真实日历月长度，月风险默认门槛 80%', () => {
  const resetMs = Date.UTC(2027, 0, 8, 17, 45, 31);
  const w = monthWindowMs(resetMs, Date.UTC(2026, 11, 24));
  const prev = new Date(resetMs);
  prev.setUTCMonth(prev.getUTCMonth() - 1);
  assert.equal(w, resetMs - prev.getTime());

  const now = 50_000_000_000;
  const monthReset = now + 20 * 24 * HOUR; // 30 天月已过约 1/3
  const windowMs = monthWindowMs(now + 20 * 24 * HOUR, now);
  const slow60 = computeWindowPace({ usedPct: 60, resetMs: monthReset, windowMs, now, minRiskUsedPct: 80 });
  assert.equal(slow60.risk, false);
  const fast85 = computeWindowPace({ usedPct: 85, resetMs: now + 5 * 24 * HOUR, windowMs, now, minRiskUsedPct: 80 });
  assert.equal(fast85.risk, true);
});

test('monthWindowMs：月末锚点 3/31 回推到 2/28 而非 3/3（短月钳制）', () => {
  const resetMar31 = new Date(2026, 2, 31, 0, 0, 0).getTime();
  const expected = resetMar31 - new Date(2026, 1, 28, 0, 0, 0).getTime();
  assert.equal(monthWindowMs(resetMar31), expected);
  const resetJan31 = new Date(2026, 0, 31, 0, 0, 0).getTime();
  assert.equal(monthWindowMs(resetJan31), resetJan31 - new Date(2025, 11, 31, 0, 0, 0).getTime());
});

test('computeWindowPace：无效输入提前返回也钳制 usedPct 与 remainingPct', () => {
  const low = computeWindowPace({ usedPct: -20, resetMs: null, windowMs: 1000, now: 0 });
  assert.equal(low.usedPct, 0);
  assert.equal(low.remainingPct, 100);
  const high = computeWindowPace({ usedPct: 140, resetMs: null, windowMs: 1000, now: 0 });
  assert.equal(high.usedPct, 100);
  assert.equal(high.remainingPct, 0);
});
