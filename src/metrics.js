'use strict';

import { billingCycleRange } from './billing-cycle.js';
const MIN_SPEED_DURATION_MS = 100;

function toNonNegativeInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

/* ---------- 外部名称（模型 / 代理 / 会话 id）作键的安全字典读写 ---------- */

function hasOwnKey(object, key) {
  return object != null && Object.hasOwn(object, key);
}

function getOwnKey(object, key) {
  return hasOwnKey(object, key) ? object[key] : undefined;
}

// 普通对象上的 '__proto__' 赋值会走 Object.prototype 的 setter 改原型而非建自有键；
// 用 defineProperty 保证无论目标是 {} 还是 Object.create(null) 都落为自有数据属性。
function setOwnKey(object, key, value) {
  if (key === '__proto__') {
    Object.defineProperty(object, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true
    });
  } else {
    object[key] = value;
  }
  return value;
}

function firstDefined(source, keys) {
  for (const key of keys) {
    if (source?.[key] != null) return source[key];
  }
  return 0;
}

// 归一化：出参自己的字段名也列在候选里，于是 normalizeUsage 幂等——
// 已经归一化过的对象再传一次不会被清零（调用链上「谁该先归一化」不再脆弱）。
function normalizeUsage(raw) {
  const usage = raw && typeof raw === 'object' ? raw : {};
  return {
    inputTokens: toNonNegativeInteger(firstDefined(usage, [
      'inputOther', 'input_other', 'input_tokens', 'prompt_tokens', 'inputTokens'
    ])),
    outputTokens: toNonNegativeInteger(firstDefined(usage, [
      'output', 'output_tokens', 'completion_tokens', 'outputTokens'
    ])),
    cacheReadTokens: toNonNegativeInteger(firstDefined(usage, [
      'inputCacheRead', 'input_cache_read', 'cache_read_input_tokens', 'cache_read_tokens', 'cacheReadTokens'
    ])),
    cacheCreationTokens: toNonNegativeInteger(firstDefined(usage, [
      'inputCacheCreation', 'input_cache_creation', 'cache_creation_input_tokens', 'cache_creation_tokens', 'cacheCreationTokens'
    ]))
  };
}

// 入参可以是 wire 原始形状或归一化后的形状（幂等），非数字一律按 0 计
function totalInputTokens(usage) {
  return toNonNegativeInteger(usage?.inputTokens)
    + toNonNegativeInteger(usage?.cacheReadTokens)
    + toNonNegativeInteger(usage?.cacheCreationTokens);
}

/* ---------- 按天/按小时桶的唯一口径 ---------- */

// 桶里的 input 记「全部输入」＝非缓存 + 缓存读 + 缓存创建，cacheRead 单列
// 供缓存命中率用（hitRate = cacheRead / input，含缓存才是完整分母）。
// CLI 文件扫描（cli-usage.js）与桌面补丁的页内积累（accumulate.js）都走
// 这两个函数：两边各写一份口径迟早漂移，而「按天取大」的合并会拿两种
// 口径互相压制（页内积累的 input 若少算缓存，永远被文件侧顶掉）。
function emptyUsageBucket() {
  return { input: 0, output: 0, cacheRead: 0 };
}

/** 把一条 usage 累加进桶，返回该条记录的输入总量（子桶同口径再调一次）。
 *  入参形状不限（wire 原始 / 已归一化皆可，normalizeUsage 幂等）。 */
function addUsageToBucket(bucket, usage) {
  const normalized = normalizeUsage(usage);
  const input = totalInputTokens(normalized);
  bucket.input += input;
  bucket.output += normalized.outputTokens;
  bucket.cacheRead += normalized.cacheReadTokens;
  return input;
}

function cacheReadPercentage(usage) {
  const total = totalInputTokens(usage);
  return total > 0 ? (usage.cacheReadTokens / total) * 100 : null;
}

/* ---------- 按模型分桶的唯一口径 ---------- */

// 子代理的 usage.record 只写这个占位符：真实模型名在同一个文件的
// config.update（modelAlias）里，解析不到就保留占位符，由展示层兜底文案。
const SECONDARY_MODEL_PLACEHOLDER = '__secondary__';

/** 模型键归一：记录里是真名就用真名；是占位符（子代理记录只写 `__secondary__`）
 *  或干脆没写，就用该代理 config.update 里的 modelAlias；实在没有则保留原样
 *  （占位符留给展示层回落到配置里的次级模型名，空串表示「归不到具体模型」）。 */
function modelKeyOf(model, modelAlias = '') {
  const name = typeof model === 'string' ? model.trim() : '';
  if (name && name !== SECONDARY_MODEL_PLACEHOLDER) return name;
  const alias = typeof modelAlias === 'string' ? modelAlias.trim() : '';
  return alias || name;
}

/** 把一条 usage 累加进该代理的模型桶：models[模型名] = 桶 + 记录数。
 *  同一代理用过多个模型时各自成键、绝不合并——「按代理取一个主模型」会把
 *  中途换模型那段的用量算到别的模型头上。
 *  这里只按记录里的原始模型名落键（缺失记空串）：占位符的真名要等整个文件
 *  读完（config.update 可能在记录之后才出现），所以归一放在读取侧
 *  （mergeModelUsage 的 mapKey / modelKeyOf）。 */
function addModelUsage(models, model, usage) {
  const key = typeof model === 'string' && model.trim() ? model.trim() : '';
  let bucket = getOwnKey(models, key);
  if (!bucket || typeof bucket !== 'object') {
    bucket = setOwnKey(models, key, { ...emptyUsageBucket(), records: 0 });
  }
  addUsageToBucket(bucket, usage);
  bucket.records += 1;
  return key;
}

/** 合并两份模型桶（增量扫描沿用旧索引、或把占位符归一成真名时用）。
 *  mapKey 可选：把源键映射为目标键（同键自动相加）。 */
function mergeModelUsage(target, source, mapKey = null) {
  for (const [model, bucket] of Object.entries(source || {})) {
    const key = mapKey ? mapKey(model) : model;
    let into = getOwnKey(target, key);
    if (!into || typeof into !== 'object') {
      into = setOwnKey(target, key, { ...emptyUsageBucket(), records: 0 });
    }
    into.input += toNonNegativeInteger(bucket?.input);
    into.output += toNonNegativeInteger(bucket?.output);
    into.cacheRead += toNonNegativeInteger(bucket?.cacheRead);
    into.records += toNonNegativeInteger(bucket?.records);
  }
  return target;
}

/** 一个代理的模型桶求和 → 该代理的合计（与桶同口径：input 含缓存）。 */
function sumModelBuckets(models) {
  const total = emptyUsageBucket();
  for (const bucket of Object.values(models || {})) addUsageToBucket(total, bucket);
  return total;
}

/** 模型桶 → 展示行，一行一个模型，按用量（输入+输出）降序；
 *  空模型键排在最后（实时事件无法归属模型时的兜底行）。 */
function modelRows(models) {
  return Object.entries(models || {})
    .map(([model, bucket]) => ({
      model,
      input: toNonNegativeInteger(bucket?.input),
      output: toNonNegativeInteger(bucket?.output),
      cacheRead: toNonNegativeInteger(bucket?.cacheRead)
    }))
    .sort((a, b) => {
      if (!a.model !== !b.model) return a.model ? -1 : 1;
      const usageDiff = (b.input + b.output) - (a.input + a.output);
      return usageDiff !== 0 ? usageDiff : String(a.model).localeCompare(String(b.model));
    });
}

// 百分比统一显示一位小数，向下截断而非四舍五入：使用率类指标宁少算不多算，
// 99.95% 显示 99.9%，不会提前跳到 100.0%。显示上限仍为 100（超用不展示真实比例）。
function formatPercentage(value, decimals = 1) {
  if (value == null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const places = Math.max(0, Math.min(6, Math.floor(Number(decimals) || 0)));
  const factor = 10 ** places;
  const clamped = Math.max(0, Math.min(100, number));
  // 末位加 1e-6 仅抵消二进制浮点误差（如 79.999…→80），不会把真实末位进上去
  const truncated = Math.floor(clamped * factor + 1e-6) / factor;
  return truncated.toFixed(places);
}

/* ---------- 按天消耗量累计（popup 消耗量板块数据源） ---------- */

// 本地自然日的 'YYYY-MM-DD'，字典序即时间序，可直接字符串比较。
// 用本地时区而非 UTC：「今日消耗」以用户本地午夜为界，东八区清晨的用量不再算进昨天。
function usageDayKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const year = String(d.getFullYear()).padStart(4, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// 本地小时键 'YYYY-MM-DDTHH'：24h 图表按小时分柱；字典序即时间序
function usageHourKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${usageDayKey(d)}T${String(d.getHours()).padStart(2, '0')}`;
}

// 小时桶只保留最近 keepDays 个自然日（含今天），避免长期膨胀
function pruneHourlyUsage(hourly, keepDays = 2, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - (keepDays - 1));
  const cutoffKey = `${usageDayKey(cutoff)}T00`;
  const next = {};
  for (const [key, bucket] of Object.entries(hourly || {})) {
    if (key >= cutoffKey) setOwnKey(next, key, bucket);
  }
  return next;
}

// 只保留最近 keepDays 个自然日（含今天）的桶，防止存储无限膨胀
//（默认 140 对齐 popup 热力图窗口——留少了热力图左半永远空白）
function pruneDailyUsage(daily, keepDays = 140, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - (keepDays - 1));
  const cutoffKey = usageDayKey(cutoff);
  const next = {};
  for (const [key, bucket] of Object.entries(daily || {})) {
    if (key >= cutoffKey) setOwnKey(next, key, bucket);
  }
  return next;
}

// 任意日期范围求和（含端点）；startKey/endKey 传 null 表示不限
function sumUsageBetween(daily, startKey, endKey) {
  const total = { input: 0, output: 0, cacheRead: 0 };
  for (const [key, bucket] of Object.entries(daily || {})) {
    if (startKey && key < startKey) continue;
    if (endKey && key > endKey) continue;
    total.input += toNonNegativeInteger(bucket?.input);
    total.output += toNonNegativeInteger(bucket?.output);
    total.cacheRead += toNonNegativeInteger(bucket?.cacheRead);
  }
  total.totalTokens = total.input + total.output;
  total.cacheHitRate = total.input > 0 ? total.cacheRead / total.input : null;
  return total;
}

// 单次按天枚举的最大跨度（含端点）：覆盖完整闰年，超出即拒绝，
// 避免 '0001-01-01'..'9999-12-31' 这类极端范围逐日推进卡死页面
const MAX_DAY_RANGE = 366;
const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

// 构造公历日对应的 UTC 零点：setUTCFullYear 避免 Date.UTC 把 1–99 年映射到 1901–1999；
// 全程用 UTC 分量运算，不受本地时区 DST 或整日日界线跳变（如 Pacific/Apia 2011-12-30）影响。
function makeCivilDate(year, month, day) {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date;
}

function formatCivilDate(date) {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// 严格解析公历日 'YYYY-MM-DD'：拒绝非补零格式与 2 月 30 日等不存在的日期
function parseDayKey(key) {
  if (typeof key !== 'string') return null;
  const match = DAY_KEY_RE.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return makeCivilDate(year, month, day);
}

// 枚举范围内的每个公历日 key（含端点），无记录的日期也会列出，供图表补零。
// 非法格式、不存在的日期、start > end 或跨度超过 MAX_DAY_RANGE 时返回空数组。
function listDayKeysBetween(startKey, endKey) {
  const start = parseDayKey(startKey);
  const end = parseDayKey(endKey);
  if (!start || !end || end.getTime() - start.getTime() >= MAX_DAY_RANGE * MS_PER_DAY) return [];
  const keys = [];
  for (let ms = start.getTime(); ms <= end.getTime(); ms += MS_PER_DAY) {
    keys.push(formatCivilDate(new Date(ms)));
  }
  return keys;
}

// 会员月度账期纯函数已收口至 ./billing-cycle.js（此处 re-export 保持调用签名不变）

// 活跃热力图数据：固定窗口（默认最近 90 天，含 endKey 当天），按周一起头分列。
// 只依赖按天桶的 input/output，旧格式桶缺失字段按 0 处理。
function buildHeatmapData(daily, endKey, dayCount = 90) {
  const source = daily && typeof daily === 'object' ? daily : {};
  const requested = Number(dayCount);
  const count = Number.isFinite(requested) && requested > 0
    ? Math.min(MAX_DAY_RANGE, Math.floor(requested))
    : (requested === 0 ? 0 : 90);
  const end = parseDayKey(endKey);
  if (!end || count === 0) {
    return { weeks: [], maxTotal: 0, thresholds: [0, 0, 0, 0] };
  }
  const endMs = end.getTime();
  const cells = [];
  let maxTotal = 0;
  for (let i = count - 1; i >= 0; i -= 1) {
    const date = new Date(endMs - i * MS_PER_DAY);
    const key = formatCivilDate(date);
    const bucket = getOwnKey(source, key);
    const total = toNonNegativeInteger(bucket?.input) + toNonNegativeInteger(bucket?.output);
    if (total > maxTotal) maxTotal = total;
    // getUTCDay()：0=周日 … 6=周六；换算成周一起头的列内序号（周一=0）
    cells.push({ key, total, weekIndex: (date.getUTCDay() + 6) % 7 });
  }
  const thresholds = maxTotal > 0
    ? [0.2, 0.4, 0.6, 0.8].map((fraction) => maxTotal * fraction)
    : [0, 0, 0, 0];
  const levelOf = (total) => {
    if (total <= 0 || maxTotal <= 0) return 0;
    if (total <= thresholds[0]) return 1;
    if (total <= thresholds[1]) return 2;
    if (total <= thresholds[2]) return 3;
    return 4;
  };
  const weeks = [];
  for (const cell of cells) {
    // 周一（或首格）开新列；首尾列因窗口边界自然截断，不足 7 格
    if (weeks.length === 0 || cell.weekIndex === 0) weeks.push([]);
    weeks[weeks.length - 1].push({ key: cell.key, total: cell.total, level: levelOf(cell.total) });
  }
  return { weeks, maxTotal, thresholds };
}

// 与 widget 的 fmtNum 同款缩写：k / M
function formatTokenCount(value) {
  const number = toNonNegativeInteger(value);
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (number >= 1_000) return `${(number / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(number);
}

function decodeSpeed(outputTokens, durationMs) {
  const output = toNonNegativeInteger(outputTokens);
  const duration = Number(durationMs);
  if (!Number.isFinite(duration) || duration < MIN_SPEED_DURATION_MS || output === 0) return null;
  return Math.round(output / (duration / 1_000));
}

// 面板速度大数字：最近若干步的聚合速度（总输出 ÷ 总流式时长）。
// 单步时长过短的离群点（缓存秒回/高速模型）不会把显示值顶到不可能的高度
function aggregateSpeed(samples, maxSamples = 10, minDurationMs = MIN_SPEED_DURATION_MS) {
  let totalOut = 0;
  let totalMs = 0;
  let counted = 0;
  for (let i = samples.length - 1; i >= 0 && counted < maxSamples; i -= 1) {
    const sample = samples[i];
    const ms = Number(sample?.outMs);
    const output = Number(sample?.output);
    if (Number.isFinite(ms) && ms >= minDurationMs && Number.isFinite(output) && output > 0) {
      totalOut += output;
      totalMs += ms;
      counted += 1;
    }
  }
  return totalMs > 0 ? Math.round(totalOut / (totalMs / 1_000)) : 0;
}

function boosterBalanceYuan(wallet) {
  if (!wallet || typeof wallet !== 'object') return null;
  // kap 桌面端形状（kap-server managedQuotaSchema.extraUsage）：单位是**分**。
  // 桌面补丁的额度轮询直连 kap，拿到的就是它；与 web API 形状双读，
  // 两边都归一到「元」返回。extraUsage 缺席（老客户端）时走下面的 web 分支。
  if (wallet.balanceCents !== null && wallet.balanceCents !== undefined && wallet.balanceCents !== '' && Number.isFinite(Number(wallet.balanceCents))) {
    return Math.max(0, Number(wallet.balanceCents) / 100);
  }
  // web API 形状：{ status, balance: { amountLeft } }，amountLeft 单位 1e-8 元
  const status = String(wallet?.status || '').toUpperCase();
  if (status !== 'STATUS_ACTIVE' && status !== 'STATUS_ENABLED') return 0;
  // 只认 amountLeft（剩余）。2026-10 实测响应里的 balance.amount 是加油包面值
  // 而非剩余（用户对照控制台确认不符）——面值当余额会虚报，宁缺毋错
  const rawLeft = wallet?.balance?.amountLeft;
  if (rawLeft === null || rawLeft === undefined || rawLeft === '') return null;
  const amountLeft = Number(rawLeft);
  return Number.isFinite(amountLeft) ? Math.max(0, amountLeft / 100_000_000) : null;
}

/* ---------- Widget 模块配置（左下面板模块化） ---------- */

/** 状态 → 外观语义。**标题行灯点与宠物球共用这一份映射**——它们本来就是同一
 *  个底子的两种呈现（标题行 = 精简版宠物模块），映射唯一，两边永远同色同义。
 *  灯点直接拿 appearance 当类名（.ksb-dot-<appearance>）；宠物球素材只有
 *  灰/蓝/红三套外观，由 pet-panel 把 appearance 折进这三档（见 petApplyAppearance）。 */
function statusAppearance(status) {
  if (status === 'offline' || status === 'unauthorized') return 'off';
  if (status === 'ratelimit') return 'warn';
  if (status === 'subagent') return 'sub';
  if (status === 'idle') return 'idle';
  return 'work'; // thinking / executing / replying
}

// 模块 id 即排序默认值；header 是标题行（固定整宽，高度与其他模块不同）
const QUOTA_STALE_MS = 5 * 60_000;
const WIDGET_MODULE_IDS = [
  'header', 'input', 'cache', 'output', 'speed', 'duration',
  'quota5h', 'quotaWeek', 'quotaMonth', 'usageChart', 'pet', 'agents', 'external'
];
const WIDGET_SHOW_STATES = ['full', 'mini', 'hidden'];
// 消耗量模块统计范围：24h / 7d / 30d / 本账期（会员月度套餐周期，账单日在扩展弹窗设置）
const CHART_RANGES = ['today', 'day', 'week', 'month', 'cycle'];
// 数据位口径（标题行与宠物模块共用）：daily/dsDaily/dsBalance/input/output/cache/speed/balance（dsDaily、dsBalance 仅桌面菜单提供）
const WIDGET_STAT_KEYS = ['daily', 'dsDaily', 'dsBalance', 'input', 'output', 'cache', 'speed', 'balance'];
const BALL_LINKS = ['none', 'console', 'subscription', 'deepseek'];
// 「点击跳转」目标（标题行数据位与宠物小球共用一份）：none 不跳 / console / 充值页 / DeepSeek 余额页
const DATA_LINKS = ['none', 'console', 'subscription', 'deepseek'];

function resolveHeaderDataLink(stat, dataLink) {
  const link = DATA_LINKS.includes(dataLink) ? dataLink : 'subscription';
  if (link === 'none') return 'none';
  if (link === 'deepseek') return 'deepseek';
  if ((stat === 'dsDaily' || stat === 'dsBalance') && link === 'subscription') return 'deepseek';
  return link;
}
// 额度重置时间：countdown 倒计时（3d5h）/ absolute 具体时间（08-05 15:00）
const QUOTA_RESET_FORMATS = ['countdown', 'absolute'];
// 会员月度套餐的账单日（每月几号，1–31），popup 设置、面板消耗量模块「账期」范围读取
const BILLING_ANCHOR_STORAGE_KEY = 'kimiBillingAnchorDay';

function defaultWidgetConfig() {
  return {
    version: 4,
    modules: {
      header: { show: 'hidden', span: 2, stat: 'balance', dataLink: 'subscription' },
      input: { show: 'full', span: 1 },
      cache: { show: 'full', span: 1 },
      output: { show: 'full', span: 1 },
      speed: { show: 'full', span: 1 },
      duration: { show: 'hidden', span: 1 },
      quota5h: { show: 'mini', span: 1, pace: true, resetFormat: 'countdown' },
      quotaWeek: { show: 'mini', span: 1, pace: true, resetFormat: 'countdown' },
      quotaMonth: { show: 'mini', span: 2, pace: true, resetFormat: 'countdown' },
      usageChart: { show: 'full', span: 2, chartRange: 'week' },
      pet: { show: 'mini', span: 2, stat: 'daily', sidebarTidy: true, ballLink: 'none', cacheHint: false },
      agents: { show: 'hidden', span: 2, hiddenAgents: [] },
      external: { show: 'hidden', span: 1, hiddenAccounts: [] }
    },
    orderFull: ['input', 'cache', 'output', 'speed', 'usageChart'],
    orderMini: ['pet', 'quota5h', 'quotaWeek', 'quotaMonth'],
    orderHidden: ['header', 'duration', 'external', 'agents']
  };
}

// 任意来源（chrome.storage、旧版本、手动改坏的 JSON）都归一化成合法配置：
// 非法字段回落默认值，order 数组与模块显隐状态强制一致（mini 沉底、hidden 入隐藏区）
function normalizeWidgetConfig(raw) {
  const defaults = defaultWidgetConfig();
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawModules = source.modules && typeof source.modules === 'object' ? { ...source.modules } : {};

  // v1 结构迁移：标题行曾是独立的 header 配置 → 并入 modules.header
  const legacy = source.header && typeof source.header === 'object' ? source.header : null;
  if (legacy && !rawModules.header) {
    rawModules.header = {
      show: legacy.showInMini === true ? 'mini' : legacy.showInMini === false ? 'full' : undefined,
      showBalance: legacy.showBalance,
      dataLink: legacy.balanceLink || legacy.dataLink
    };
  }
  // v2 → v3：宠物默认从半宽改为全宽（仅迁移一次，之后的手动调整不受影响）
  if ((!Number.isFinite(Number(source.version)) || Number(source.version) < 3) && rawModules.pet) {
    rawModules.pet = { ...rawModules.pet, span: 2 };
  }
  // v3 → v4：一次性在固定区末尾补全宽月卡，忽略历史残留的旧 quotaMonth 开关
  const preMonthConfig = !Number.isFinite(Number(source.version)) || Number(source.version) < 4;

  const modules = {};
  for (const id of WIDGET_MODULE_IDS) {
    if (id === 'quotaMonth' && preMonthConfig) {
      modules[id] = { ...defaults.modules.quotaMonth };
      continue;
    }
    const fallback = defaults.modules[id];
    const entry = rawModules[id] && typeof rawModules[id] === 'object' ? rawModules[id] : {};
    const normalized = {
      show: WIDGET_SHOW_STATES.includes(entry.show) ? entry.show : fallback.show,
      span: entry.span === 2 ? 2 : 1
    };
    // 缺省时回落该模块的默认宽度（整宽模块不被误压成半宽）
    if (entry.span == null) normalized.span = fallback.span;
    if (id === 'header') {
      normalized.span = 2;
      // 右侧数据口径：与宠物模块同一套选项（标题栏 = 精简版宠物模块）。
      // 迁移：老配置只有 showBalance —— 显式关掉余额的用户落到「今日消耗」，
      // 其余（开着余额的，含没写过这个键的）保持余额不变
      normalized.stat = WIDGET_STAT_KEYS.includes(entry.stat)
        ? entry.stat
        : (entry.showBalance === false ? 'daily' : fallback.stat);
      // 迁移：老配置只有 balanceLink（当时只有充值页/控制台两档），沿用它
      normalized.dataLink = DATA_LINKS.includes(entry.dataLink)
        ? entry.dataLink
        : (DATA_LINKS.includes(entry.balanceLink) ? entry.balanceLink : fallback.dataLink);
    }
    if (id === 'usageChart') {
      normalized.chartRange = CHART_RANGES.includes(entry.chartRange)
        ? entry.chartRange
        : fallback.chartRange;
    }
    if (id === 'pet') {
      normalized.stat = WIDGET_STAT_KEYS.includes(entry.stat) ? entry.stat : fallback.stat;
      normalized.sidebarTidy = typeof entry.sidebarTidy === 'boolean'
        ? entry.sidebarTidy
        : fallback.sidebarTidy;
      normalized.ballLink = BALL_LINKS.includes(entry.ballLink) ? entry.ballLink : fallback.ballLink;
      normalized.cacheHint = typeof entry.cacheHint === 'boolean' ? entry.cacheHint : fallback.cacheHint;
    }
    if (id.startsWith('quota')) {
      normalized.pace = typeof entry.pace === 'boolean' ? entry.pace : fallback.pace;
      normalized.resetFormat = QUOTA_RESET_FORMATS.includes(entry.resetFormat)
        ? entry.resetFormat
        : fallback.resetFormat;
    }
    if (id === 'agents') {
      // 子代理列表需要多行高度，只允许整宽
      normalized.span = 2;
      normalized.hiddenAgents = Array.isArray(entry.hiddenAgents)
        ? entry.hiddenAgents.filter((v) => typeof v === 'string')
        : [];
    }
    if (id === 'external') {
      normalized.hiddenAccounts = Array.isArray(entry.hiddenAccounts)
        ? entry.hiddenAccounts.filter((v) => typeof v === 'string')
        : [];
      if (entry.stat === 'dsDaily') normalized.stat = 'dsDaily';
    }
    modules[id] = normalized;
  }

  const reconcile = (order, region, regionDefaults) => {
    const wanted = WIDGET_MODULE_IDS.filter((id) => modules[id].show === region);
    // 手动改坏 storage 可能留下重复 id，先去重，避免同一模块在面板上出现两次
    const stored = Array.isArray(order)
      ? [...new Set(order.filter((id) => wanted.includes(id)))]
      : [];
    // 存储顺序优先；缺漏的先按该区域默认顺序、再按模块默认顺序补在末尾
    for (const id of [...regionDefaults, ...WIDGET_MODULE_IDS]) {
      if (wanted.includes(id) && !stored.includes(id)) stored.push(id);
    }
    return stored;
  };

  const orderMini = reconcile(source.orderMini, 'mini', defaults.orderMini)
    .filter((id) => !preMonthConfig || id !== 'quotaMonth');
  if (preMonthConfig) orderMini.push('quotaMonth');
  return {
    version: Math.max(4, Math.floor(Number(source.version) || 4)),
    modules,
    orderFull: reconcile(source.orderFull, 'full', defaults.orderFull),
    orderMini,
    orderHidden: reconcile(source.orderHidden, 'hidden', defaults.orderHidden)
  };
}

// 额度使用率推导（content/background 共用）：used 缺省时用 limit - remaining
function quotaPercentage(detail) {
  const limit = Number(detail?.limit);
  if (!Number.isFinite(limit) || limit <= 0) return null;
  const explicitUsed = Number(detail?.used);
  const used = Number.isFinite(explicitUsed) && explicitUsed >= 0
    ? explicitUsed
    : Math.max(0, limit - (Number(detail?.remaining) || 0));
  return (used / limit) * 100;
}

// 旧版额度快照结构的顶层键是日期（YYYY-MM-DD），按账户分桶的新结构顶层键是账户 id
const LEGACY_SNAPSHOT_DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

function hasLegacyQuotaSnapshotDays(snapshots) {
  return Boolean(snapshots) && typeof snapshots === 'object' &&
    Object.keys(snapshots).some((key) => LEGACY_SNAPSHOT_DAY_KEY.test(key));
}

// 旧结构（顶层日期键）只读归一化：整体归到指定账户名下；已是按账户分桶的结构原样返回。
// background 写入迁移（recordQuotaSnapshot）与 popup 导出共用同一口径，保证两边一致
function normalizeLegacyQuotaSnapshots(snapshots, owner) {
  if (!snapshots || typeof snapshots !== 'object') return {};
  if (!hasLegacyQuotaSnapshotDays(snapshots)) return snapshots;
  return { [owner || 'default']: snapshots };
}

function migrateDesktopQuotaModulesConfig(raw) {
  if (Number(raw?.version) >= 6) return normalizeWidgetConfig(raw);
  const rawModules = raw && typeof raw.modules === 'object' && raw.modules ? raw.modules : {};
  const isShown = (id) => rawModules[id]?.show === 'full' || rawModules[id]?.show === 'mini';
  const bothQuotaHidden = !isShown('quota5h') && !isShown('quotaMonth');
  const modules = {};
  for (const id of WIDGET_MODULE_IDS) {
    const prev = rawModules[id] && typeof rawModules[id] === 'object' ? { ...rawModules[id] } : {};
    if (bothQuotaHidden && (id === 'quota5h' || id === 'quotaMonth')) {
      modules[id] = {
        ...prev,
        show: 'mini',
        span: 2,
        pace: typeof prev.pace === 'boolean' ? prev.pace : true,
        resetFormat: QUOTA_RESET_FORMATS.includes(prev.resetFormat) ? prev.resetFormat : 'countdown'
      };
    } else {
      modules[id] = prev;
    }
  }
  const base = normalizeWidgetConfig({
    version: 6,
    modules,
    orderFull: raw?.orderFull,
    orderMini: raw?.orderMini,
    orderHidden: raw?.orderHidden
  });
  if (!bothQuotaHidden) return { ...base, version: 6 };
  const restMini = base.orderMini.filter((id) => id !== 'quota5h' && id !== 'quotaMonth');
  return { ...base, version: 6, orderMini: ['quota5h', 'quotaMonth', ...restMini] };
}

const DESKTOP_RESTORE_ORDER_FULL = [
  'header', 'usageChart', 'quota5h', 'quotaMonth',
  'speed', 'duration', 'external', 'agents', 'pet'
];
const DESKTOP_RESTORE_ORDER_HIDDEN = ['quotaWeek', 'input', 'cache', 'output'];
const LAYOUT_CONFIG_VERSION = 9;

function isWashedTodayOnlyLayout(raw) {
  if (!raw || typeof raw !== 'object') return false;
  const mods = raw.modules && typeof raw.modules === 'object' ? raw.modules : {};
  const orderFull = Array.isArray(raw.orderFull) ? raw.orderFull : [];
  const coreHidden = ['input', 'cache', 'output', 'speed', 'usageChart', 'agents']
    .every((id) => mods[id]?.show === 'hidden');
  const fullOnlyPet = orderFull.length === 1 && orderFull[0] === 'pet';
  return coreHidden && fullOnlyPet && mods.pet?.show === 'full';
}

function buildDesktopLayoutRestoreV7(prevModules) {
  const source = prevModules && typeof prevModules === 'object' ? prevModules : {};
  const modules = {};
  for (const id of WIDGET_MODULE_IDS) {
    const prev = source[id] && typeof source[id] === 'object' ? source[id] : {};
    modules[id] = { ...prev };
  }

  Object.assign(modules.header, { show: 'full', span: 2, stat: 'dsDaily' });
  Object.assign(modules.usageChart, { show: 'full', span: 2, chartRange: 'today' });
  Object.assign(modules.quota5h, { show: 'full', span: 2 });
  Object.assign(modules.quotaMonth, { show: 'full', span: 2 });
  Object.assign(modules.speed, { show: 'full', span: 2 });
  Object.assign(modules.duration, { show: 'full', span: 1 });
  Object.assign(modules.external, { show: 'full', span: 1 });
  Object.assign(modules.agents, { show: 'full', span: 2 });
  Object.assign(modules.pet, {
    show: 'full',
    span: 2,
    stat: 'speed',
    cacheHint: typeof modules.pet.cacheHint === 'boolean' ? modules.pet.cacheHint : true,
    sidebarTidy: false
  });
  for (const id of DESKTOP_RESTORE_ORDER_HIDDEN) {
    modules[id] = { ...modules[id], show: 'hidden' };
  }

  return {
    ...normalizeWidgetConfig({
      version: LAYOUT_CONFIG_VERSION,
      modules,
      orderFull: [...DESKTOP_RESTORE_ORDER_FULL],
      orderMini: [],
      orderHidden: [...DESKTOP_RESTORE_ORDER_HIDDEN]
    }),
    version: LAYOUT_CONFIG_VERSION
  };
}

// v9 一次性内容位对调：右上药丸改 DeepSeek 余额（dsBalance），原外部账户半宽槽位改 DS 今日（dsDaily）；
// 只改这两处 stat，不动 orderFull 顺序、span 宽度或其它模块设置（今日消耗模块保持原样）
function applyDesktopDsSlotSwap(cfg) {
  const norm = normalizeWidgetConfig(cfg);
  const modules = { ...norm.modules };
  // 仅对药丸当前正显示 DS 今日的配置做原位内容对调；用户显式选了其它口径（如 Kimi 余额）保持不动
  if (norm.modules.header?.stat === 'dsDaily') {
    modules.header = { ...norm.modules.header, stat: 'dsBalance' };
    modules.external = { ...norm.modules.external, stat: 'dsDaily' };
  }
  return { ...normalizeWidgetConfig({ ...norm, modules }), version: LAYOUT_CONFIG_VERSION };
}

function defaultDesktopPanelWidgetConfig() {
  const cfg = applyDesktopDsSlotSwap(buildDesktopLayoutRestoreV7(null));
  // 全新桌面默认布局沿用 Web 的 pet.stat 默认 daily；pet.stat=speed 只用于一次性 washed 恢复迁移
  return { ...cfg, modules: { ...cfg.modules, pet: { ...cfg.modules.pet, stat: defaultWidgetConfig().modules.pet.stat } } };
}

function migrateDesktopLayoutRestoreConfig(raw) {
  const ver = Number(raw?.version) || 0;
  if (ver >= LAYOUT_CONFIG_VERSION) return { ...normalizeWidgetConfig(raw), version: LAYOUT_CONFIG_VERSION };
  if (ver === 7) {
    const norm = normalizeWidgetConfig(raw);
    const orderFull = Array.isArray(norm.orderFull) ? norm.orderFull : [];
    const i5 = orderFull.indexOf('quota5h');
    const iM = orderFull.indexOf('quotaMonth');
    const adjacent = i5 >= 0 && iM >= 0 && Math.abs(i5 - iM) === 1;
    const bothHalfVisible = norm.modules.quota5h?.show !== 'hidden' && norm.modules.quotaMonth?.show !== 'hidden'
      && norm.modules.quota5h?.span === 1 && norm.modules.quotaMonth?.span === 1;
    const modules = { ...norm.modules };
    if (adjacent && bothHalfVisible) {
      modules.quota5h = { ...modules.quota5h, span: 2 };
      modules.quotaMonth = { ...modules.quotaMonth, span: 2 };
    }
    return applyDesktopDsSlotSwap({ ...norm, modules });
  }
  if (ver < 7 && isWashedTodayOnlyLayout(raw)) {
    return applyDesktopDsSlotSwap(buildDesktopLayoutRestoreV7(raw.modules));
  }
  return applyDesktopDsSlotSwap({ ...normalizeWidgetConfig(raw), version: LAYOUT_CONFIG_VERSION });
}

function migrateDesktopTodayWidgetConfig(raw) {
  if (Number(raw?.version) >= 5) return normalizeWidgetConfig(raw);
  const sourceModules = raw && typeof raw.modules === 'object' && raw.modules ? raw.modules : {};
  const modules = {};
  for (const id of WIDGET_MODULE_IDS) {
    const prev = sourceModules[id] && typeof sourceModules[id] === 'object' ? sourceModules[id] : {};
    modules[id] = id === 'pet'
      ? { ...prev, show: 'full', span: 2, sidebarTidy: false }
      : { ...prev, show: 'hidden' };
  }
  const candidate = {
    version: 4,
    modules,
    orderFull: ['pet'],
    orderMini: [],
    orderHidden: WIDGET_MODULE_IDS.filter((id) => id !== 'pet')
  };
  return { ...normalizeWidgetConfig(candidate), version: 5 };
}

export {
  addModelUsage,
  addUsageToBucket,
  BILLING_ANCHOR_STORAGE_KEY,
  billingCycleRange,
  boosterBalanceYuan,
  buildHeatmapData,
  cacheReadPercentage,
  CHART_RANGES,
  aggregateSpeed,
  decodeSpeed,
  defaultWidgetConfig,
  emptyUsageBucket,
  formatTokenCount,
  formatPercentage,
  hasLegacyQuotaSnapshotDays,
  getOwnKey,
  hasOwnKey,
  listDayKeysBetween,
  MAX_DAY_RANGE,
  mergeModelUsage,
  migrateDesktopTodayWidgetConfig,
  migrateDesktopQuotaModulesConfig,
  migrateDesktopLayoutRestoreConfig,
  defaultDesktopPanelWidgetConfig,
  LAYOUT_CONFIG_VERSION,
  QUOTA_STALE_MS,
  modelKeyOf,
  modelRows,
  normalizeLegacyQuotaSnapshots,
  normalizeUsage,
  normalizeWidgetConfig,
  pruneDailyUsage,
  pruneHourlyUsage,
  quotaPercentage,
  resolveHeaderDataLink,
  SECONDARY_MODEL_PLACEHOLDER,
  setOwnKey,
  statusAppearance,
  sumModelBuckets,
  sumUsageBetween,
  toNonNegativeInteger,
  totalInputTokens,
  usageDayKey,
  usageHourKey,
  DATA_LINKS,
  WIDGET_MODULE_IDS,
  WIDGET_SHOW_STATES,
  WIDGET_STAT_KEYS
};
