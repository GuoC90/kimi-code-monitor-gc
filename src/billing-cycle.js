// 会员月度账期纯函数（本地 fork 特性，独立模块降低上游合并冲突）。
// 口径：本地时区自然日；账单日 1–31，短月钳制到当月最后一天；今天=账单日时今天即新账期第一天。

function localDayKey(d) {
  const y = String(d.getFullYear()).padStart(4, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function billingCycleRange(anchorDay, now = new Date()) {
  const day = Math.floor(Number(anchorDay));
  if (!Number.isFinite(day) || day < 1 || day > 31) return null;
  const DAY_MS = 86_400_000;
  const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
  const anchorDate = (y, m) => new Date(y, m, Math.min(day, daysInMonth(y, m)));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let y = now.getFullYear();
  let m = now.getMonth();
  let start = anchorDate(y, m);
  if (start > today) {
    const prev = new Date(y, m - 1, 1);
    y = prev.getFullYear();
    m = prev.getMonth();
    start = anchorDate(y, m);
  }
  const nextMonth = new Date(y, m + 1, 1);
  const reset = anchorDate(nextMonth.getFullYear(), nextMonth.getMonth());
  const resetPrevDay = new Date(reset.getFullYear(), reset.getMonth(), reset.getDate() - 1);
  return {
    startKey: localDayKey(start),
    endKey: localDayKey(resetPrevDay),
    nextResetKey: localDayKey(reset),
    daysLeft: Math.round((reset.getTime() - today.getTime()) / DAY_MS)
  };
}
