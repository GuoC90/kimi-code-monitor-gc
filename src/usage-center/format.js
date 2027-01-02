/**
 * 纯显示格式化工具：内部金额全程整数纳元，仅在显示边界格式化为字符串。
 * 无 DOM、无第三方依赖。
 */

const NANO_PER_YUAN = 1_000_000_000n;

/**
 * 把整数纳元格式化为元字符串：四舍五入到 maxDigits 位小数，去尾零但不低于 minDigits 位。
 * 默认 minDigits=2、maxDigits=6（页内常规金额展示）；尾栏按量可传 { minDigits: 4, maxDigits: 8 }。
 */
export function formatYuanFromNano(nano, options = {}) {
  const minDigits = clampInt(options?.minDigits, 2, 0, 10);
  const maxDigits = clampInt(options?.maxDigits, 6, minDigits, 10);

  let n = null;
  try {
    if (typeof nano === 'bigint') n = nano;
    else if (typeof nano === 'number' && Number.isFinite(nano)) n = BigInt(Math.round(nano));
  } catch {
    n = null;
  }
  if (n === null || n <= 0n) return trimZeros('0', minDigits);

  const abs = n;
  const whole = abs / NANO_PER_YUAN;
  const rem = abs % NANO_PER_YUAN; // 0 .. 999_999_999（9 位小数）

  // 将 9 位小数四舍五入到 maxDigits 位
  const dropDigits = 9 - maxDigits;
  const divisor = 10n ** BigInt(dropDigits);
  let scaled = rem / divisor;
  const remainder = rem % divisor;
  if (remainder * 2n >= divisor) scaled += 1n;
  const scale = 10n ** BigInt(maxDigits);
  let wholeOut = whole;
  if (scaled >= scale) {
    wholeOut += scaled / scale;
    scaled %= scale;
  }
  if (wholeOut === 0n && scaled === 0n && abs > 0n) {
    const exact = rem.toString().padStart(9, '0').replace(/0+$/, '');
    return `0.${exact}`;
  }
  const fixed = scaled.toString().padStart(maxDigits, '0');
  return trimZeros(`${wholeOut.toString()}.${fixed}`, minDigits);
}

function trimZeros(fixed, minDigits) {
  if (!fixed.includes('.')) {
    return minDigits > 0 ? `${fixed}.${'0'.repeat(minDigits)}` : fixed;
  }
  const [whole, frac] = fixed.split('.');
  let trimmed = frac.replace(/0+$/, '');
  if (trimmed.length < minDigits) trimmed = trimmed.padEnd(minDigits, '0');
  return trimmed.length > 0 ? `${whole}.${trimmed}` : whole;
}

function clampInt(value, fallback, lo, hi) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.floor(n)));
}

/** Token 紧凑展示：不足千整数，千位以上一位小数 k（1k 去 .0），百万位两位有效小数 M。 */
export function formatCompactTokens(value) {
  const n = Math.max(0, Number(value) || 0);
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) {
    const s = (n / 1000).toFixed(1);
    return `${s.endsWith('.0') ? s.slice(0, -2) : s}k`;
  }
  const m = (n / 1_000_000).toFixed(n < 10_000_000 ? 2 : 1);
  const trimmed = m.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
  return `${addCommas(trimmed)}M`;
}

function addCommas(numStr) {
  const [whole, frac] = String(numStr).split('.');
  const w = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${w}.${frac}` : w;
}

export function formatInt(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  return n.toLocaleString('en-US');
}

/** 余量紧凑格式（与原生上下文可用空间形态对齐：十万级以上 k 取整，M 两位内去尾零）。 */
export function formatBudgetTokens(value) {
  const n = Math.max(0, Number(value) || 0);
  if (n >= 1_000_000) {
    const m = Math.round(n / 1_000_000 * 10) / 10;
    return `${m}M`;
  }
  if (n >= 100_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) {
    const s = (n / 1000).toFixed(1);
    return `${s.endsWith('.0') ? s.slice(0, -2) : s}k`;
  }
  return String(Math.round(n));
}

function parseScaledToken(numStr, unit) {
  const n = Number(String(numStr || '').replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) return null;
  const u = String(unit || '').toLowerCase();
  const mult = u === 'k' ? 1_000 : u === 'm' ? 1_000_000 : 1;
  return Math.round(n * mult);
}

/** 解析原生上下文圆环 aria-label：「已用 [~]X · 剩余 [~]Y / [~]Z (P%)」或英文对应格式。 */
export function parseNativeRingUsage(labelText) {
  const s = String(labelText || '');
  let m = s.match(/已用\s*~?([0-9.,]+)\s*([kKmM]?)\s*·\s*剩余\s*~?([0-9.,]+)\s*([kKmM]?)\s*\/\s*~?([0-9.,]+)\s*([kKmM]?)\s*\(/);
  if (!m) {
    m = s.match(/Used\s*~?([0-9.,]+)\s*([kKmM]?)\s*·\s*~?([0-9.,]+)\s*([kKmM]?)\s*left of\s*~?([0-9.,]+)\s*([kKmM]?)\s*\(/i);
  }
  if (!m) return null;
  const used = parseScaledToken(m[1], m[2]);
  const remaining = parseScaledToken(m[3], m[4]);
  const max = parseScaledToken(m[5], m[6]);
  if (used === null || remaining === null || max === null || max <= 0) return null;
  return { used, remaining, max };
}
