/**
 * 渲染层
 *
 * 职责边界：
 * - 把 panel-state 的状态画到面板 DOM（panel.els）上，不产生业务数据。
 * - 跨域动作通过 initRender 注入的钩子回调（宠物状态联动、额度到点补拉），
 *   其余状态全部直接读 panel-state.js。
 */

import {
  billingCycleRange,
  boosterBalanceYuan,
  cacheReadPercentage,
  formatPercentage,
  aggregateSpeed,
  formatTokenCount,
  getOwnKey,
  hasOwnKey,
  listDayKeysBetween,
  resolveHeaderDataLink,
  statusAppearance,
  sumUsageBetween,
  toNonNegativeInteger,
  totalInputTokens,
  usageDayKey,
  usageHourKey
} from '../metrics.js';
import { panel, agentDisplayName, agentModelRows, modelDisplayName, registerSessionSwitchHooks, subagentModelGroups } from './panel-state.js';
import { syncQuotaAccountsVisibility } from './quota-accounts-visibility.js';
import { STATUS_SHORT } from '../panel-app/status-copy.js';
import {
  escapeHtml,
  fmtDuration,
  parseResetTime,
  progressClass,
  PET_ANSWER_STATUSES
} from './utils.js';
import { t, statusText, getLocale } from '../i18n.js';

const STATUS_MIN_DISPLAY_MS = 1_500;
const CHART_RANGE_DAYS = { day: 1, week: 7, month: 30 };
// 存原始键，渲染时 t()——模块加载期 t() 会被当时语言冻结，切换语言后不更新
const CHART_RANGE_LABELS = { today: '今日消耗', day: '24h消耗', week: '7d消耗', month: '30d消耗', cycle: '本账期' };

// 账期日期内联格式：中文「9月3日」，英文沿用 MM-DD
function fmtCycleDate(key) {
  if (getLocale() !== 'zh') return String(key).slice(5);
  const [, m, d] = String(key).split('-');
  return `${Number(m)}月${Number(d)}日`;
}

// 窗口时长：5h 与 API 的 window.duration=300（分钟）一致；本周按 7 天
const QUOTA_WINDOW_MS = { '5h': 300 * 60_000, week: 7 * 24 * 3_600_000 };
// 月度周期按 expireTime 回退一个日历月动态计算（28~31 天随月份变化，不写死 30 天）
export function paceWindowMs(prefix, resetMs) {
  if (prefix === 'month' && Number.isFinite(resetMs)) {
    const start = new Date(resetMs);
    const day = start.getDate();
    start.setDate(1);
    start.setMonth(start.getMonth() - 1);
    const daysInPrevMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    start.setDate(Math.min(day, daysInPrevMonth));
    return resetMs - start.getTime();
  }
  return QUOTA_WINDOW_MS[prefix];
}
const PACE_MODULE_IDS = { '5h': 'quota5h', week: 'quotaWeek', month: 'quotaMonth' };

// 本地引用稳定身份的共享状态（数组/对象在页面生命周期内不会被整体替换）
const {
  metrics,
  sessionSamples,
  turnDurations,
  activeSubagents
} = panel;

// 跨域钩子（由 content.js 在装配时注入）
let hooks = {
  isDisposed: () => false,
  petUpdateStatus: null,
  roamPetSetStatus: null,
  onQuotaReset: null
};

export function initRender(nextHooks) {
  hooks = { ...hooks, ...nextHooks };
}

/* ---------- 数值与状态 ---------- */

function currentSpeed() {
  return aggregateSpeed(sessionSamples);
}

export function updateProgress(prefix, percentage) {
  const clamped = Math.max(0, Math.min(100, percentage));
  // 额度 API 的 limit 恒为 100、used 是整数百分比（实测响应），
  // 没有更细的精度，整数显示即可（一位小数只会恒为 .0）
  const displayPercentage = formatPercentage(clamped, 0);
  panel.lastQuotaPct[prefix] = clamped;
  const target = panel.els?.quota[prefix];
  if (!target) return;
  const color = progressClass(clamped);
  if (target.fill) {
    target.fill.style.width = `${clamped}%`;
    target.fill.className = `ksb-progress-fill ${color}`;
  }
  if (target.pct) {
    target.pct.textContent = `${displayPercentage}%`;
    target.pct.className = `ksb-quota-pct ${color}`;
  }
}

export function clearProgress(prefix) {
  panel.lastQuotaPct[prefix] = null;
  const target = panel.els?.quota[prefix];
  if (target?.fill) {
    target.fill.style.width = '0%';
    target.fill.className = 'ksb-progress-fill ksb-low';
  }
  if (target?.pct) {
    target.pct.textContent = '--';
    target.pct.className = 'ksb-quota-pct';
  }
  updateResetText(prefix, null);
}

export function renderMonthlyQuota() {
  const entry = panel.lastMonthQuota;
  if (!entry) {
    clearProgress('month');
    return;
  }
  updateProgress('month', entry.usedRatio * 100);
  updateResetText('month', parseResetTime(entry.resetAt));
}

export function updateBalance(wallet, fetchedAt) {
  // undefined 表示“用缓存值重绘”（结构重建后），null/对象则更新缓存。
  // fetchedAt 是快照的写入时间（桌面端余额的唯一时间戳），存下来给悬停提示用。
  if (wallet !== undefined) panel.lastWallet = wallet;
  if (fetchedAt) panel.lastWalletFetchedAt = fetchedAt;
  // 余额现在是两个数据位的一种口径（标题行 / 宠物模块），不占独立元素了
  renderStatSlots();
}

// 余额数值槽的挂载点：标题行数据位文本 span 里的 #ksb-balance。
// 非余额口径会直接写外层 textContent（内层 span 被清掉），回到余额口径时补回
function balanceSlotEl() {
  const outer = panel.els?.headerStatText;
  if (!outer) return null;
  let el = panel.els.balance;
  if (!el || el.parentElement !== outer) {
    el = document.createElement('span');
    el.className = 'ksb-balance';
    el.id = 'ksb-balance';
    outer.replaceChildren(el);
    panel.els.balance = el;
  }
  return el;
}

// 余额口径的数值槽：单账号单行数值；≥2 个账号逐账号分行（备注名 + 加油包余额）。
// 所有重绘（renderStatSlots / 结构重建）统一走这里，分行不会被单行覆盖打回
function paintBalanceSlot() {
  const element = balanceSlotEl();
  if (!element) return;
  if (panel.lastWalletAccounts.length >= 2) {
    element.replaceChildren();
    for (const entry of panel.lastWalletAccounts) {
      const yuan = boosterBalanceYuan(entry.wallet);
      const line = document.createElement('span');
      line.className = 'ksb-balance-line';
      const name = document.createElement('span');
      name.className = 'ksb-balance-name';
      name.textContent = entry.label;
      line.append(name, document.createTextNode(yuan != null ? `¥${yuan.toFixed(2)}` : '--'));
      element.append(line);
    }
    return;
  }
  element.textContent = STAT_DEFS.balance.value();
}

// 多账号余额：标题行余额位逐账号一行（备注名 + 加油包余额）。
// 只更新缓存并在标题行停在余额口径时重绘；其他口径不动 DOM（数据位正显示别的口径）
export function updateBalanceAccounts(entries) {
  panel.lastWalletAccounts = Array.isArray(entries) ? entries : [];
  if ((panel.widgetConfig.modules.header?.stat || 'balance') === 'balance') paintBalanceSlot();
}

export function updateTokenDisplay() {
  if (!panel.els) return;
  if (panel.els.inputTokens) panel.els.inputTokens.textContent = formatTokenCount(totalInputTokens(metrics));
  if (panel.els.outputTokens) panel.els.outputTokens.textContent = formatTokenCount(metrics.outputTokens);
}

export function updateCacheDisplay() {
  if (!panel.els?.cachePct) return;
  const percentage = cacheReadPercentage(metrics);
  panel.els.cachePct.textContent = percentage != null
    ? `${formatPercentage(percentage)}%`
    : '--';
}

export function updatePerfDisplay() {
  if (!panel.els) return;
  if (panel.els.speedVal) {
    const speed = currentSpeed();
    const hint = speed > 0
      ? t('最近有效步骤的加权输出速度')
      : sessionSamples.length
        ? t('当前会话暂无可用于计算速度的耗时样本')
        : t('等待有效耗时样本');
    panel.els.speedVal.textContent = speed > 0 ? `${speed}tok/s` : '--';
    panel.els.speedVal.title = hint;
    panel.els.speedVal.setAttribute('aria-label', `${panel.els.speedVal.textContent}，${hint}`);
  }
  if (panel.els.durationSub && panel.els.durationVal) {
    if (metrics.lastDuration > 0) {
      panel.els.durationVal.textContent = fmtDuration(metrics.lastDuration);
      panel.els.durationSub.hidden = false;
    } else {
      panel.els.durationSub.hidden = true;
    }
  }
  // 独立的「上轮耗时」模块
  if (panel.els.durationValue) {
    panel.els.durationValue.textContent = metrics.lastDuration > 0 ? fmtDuration(metrics.lastDuration) : '--';
  }
}

// 状态最短显示时长：任何状态至少停留 1.5 秒，避免思考/回复/调用高速
// 交替时文字一闪而过。挂起期间来的新状态覆盖待生效槽，到点播最新的一个。
let displayedAgentStatus = '';
let statusMinUntil = 0;
let pendingDisplayStatus = null;
let pendingStatusTimer = null;

export function paintAgentStatus(display) {
  if (!panel.els) return;
  // 灯点与宠物球共用同一份外观映射（statusAppearance）：标题行是宠物模块的精简版，
  // 两边永远同色同义，不会各自漂移
  if (panel.els.statusDot) panel.els.statusDot.className = `ksb-status-dot ksb-dot-${statusAppearance(display)}`;
  if (panel.els.agentStatus) panel.els.agentStatus.textContent = statusText(display);
  hooks.petUpdateStatus?.(display);
  hooks.roamPetSetStatus?.(display);
}

export function getDisplayedAgentStatus() {
  return displayedAgentStatus;
}

// 会话切换时放行节流：上一会话挂起的状态不带入新会话
export function resetAgentStatusThrottle() {
  if (pendingStatusTimer) clearTimeout(pendingStatusTimer);
  pendingStatusTimer = null;
  pendingDisplayStatus = null;
  statusMinUntil = 0;
}

// 切会话复位包（panel-state.js）的渲染属主回调：模块加载即注册
registerSessionSwitchHooks({ resetAgentStatusThrottle });

export function setAgentStatus(status) {
  metrics.agentStatus = status;
  if (!panel.els) return;
  // 未授权时状态灯恒红（除非 WS 已断开，优先显示未连接）
  const display = panel.quotaAuthRequired && status !== 'offline' ? 'unauthorized' : status;
  // 同状态重绘（如 DOM 重建后）不受最短时长限制；同时取消尚未到期的旧 pending 定时器防状态回跳
  if (display === displayedAgentStatus) {
    pendingDisplayStatus = null;
    if (pendingStatusTimer) {
      clearTimeout(pendingStatusTimer);
      pendingStatusTimer = null;
    }
    paintAgentStatus(display);
    return;
  }
  const wait = statusMinUntil - Date.now();
  if (wait <= 0) {
    displayedAgentStatus = display;
    statusMinUntil = Date.now() + STATUS_MIN_DISPLAY_MS;
    paintAgentStatus(display);
    return;
  }
  pendingDisplayStatus = display;
  if (!pendingStatusTimer) {
    pendingStatusTimer = setTimeout(() => {
      pendingStatusTimer = null;
      if (hooks.isDisposed()) return;
      const next = pendingDisplayStatus;
      pendingDisplayStatus = null;
      if (next == null || next === displayedAgentStatus) return;
      displayedAgentStatus = next;
      statusMinUntil = Date.now() + STATUS_MIN_DISPLAY_MS;
      paintAgentStatus(next);
    }, wait);
  }
}

export function renderAll() {
  updateTokenDisplay();
  updateCacheDisplay();
  updatePerfDisplay();
  setAgentStatus(metrics.agentStatus);
  renderSparks();
  renderAgents();
  renderExternal();
  renderStatSlots();
}

/* ---------- 会话折线（整宽统计模块） ---------- */

const SPARK_DEFS = {
  input: { values: () => sessionSamples.map((s) => s.input), fmt: (v) => formatTokenCount(v), marks: () => sessionSamples.map((s) => s.turnEnd === true) },
  output: { values: () => sessionSamples.map((s) => s.output), fmt: (v) => formatTokenCount(v), marks: () => sessionSamples.map((s) => s.turnEnd === true) },
  cache: { values: () => sessionSamples.map((s) => s.cachePct), fmt: (v) => `${formatPercentage(v)}%`, marks: () => sessionSamples.map((s) => s.turnEnd === true) },
  speed: { values: () => sessionSamples.map((s) => s.speed), fmt: (v) => `${v}tok/s`, marks: () => sessionSamples.map((s) => s.turnEnd === true) },
  duration: { values: () => turnDurations, fmt: (v) => fmtDuration(v) }
};

export function renderSparks() {
  if (!panel.els?.sparks) return;
  for (const [id, def] of Object.entries(SPARK_DEFS)) {
    const svg = panel.els.sparks[id];
    renderSpark(svg, def.values(), def.fmt, def.marks?.());
  }
}

// 侧栏拖拽改变面板宽度后，圆点反缩放参数（渲染时按当时宽度计算）会过期；
// 监听面板尺寸变化重绘折线，任何宽度下圆点保持正圆
let sparkResizeRaf = 0;
export const sparkResizeObserver = new ResizeObserver(() => {
  if (sparkResizeRaf) return;
  sparkResizeRaf = requestAnimationFrame(() => {
    sparkResizeRaf = 0;
    renderSparks();
  });
});

// 100×28 viewBox 的迷你折线：面积淡填充（两端渐隐）+ 折线 + 末点；基线恒含 0。
// preserveAspectRatio="none" 横向拉伸 viewBox，直接画圆会变成扁椭圆；
// 所有圆点用 transform 反缩放，r 按屏幕像素给，任何宽度下都是正圆。
function renderSpark(svg, values, fmt, marks) {
  if (!svg) return;
  const pairs = values
    .map((v, i) => ({ v, turn: marks?.[i] === true }))
    .filter((p) => Number.isFinite(p.v));
  if (!pairs.length) {
    svg.replaceChildren();
    return;
  }
  const pts = pairs.map((p) => p.v);
  const max = Math.max(...pts);
  const min = Math.min(0, ...pts);
  const range = max - min || 1;
  const W = 100;
  const H = 28;
  const P = 2;
  const n = pts.length;
  const coords = pts.map((v, i) => {
    const x = n === 1 ? W / 2 : P + (i / (n - 1)) * (W - 2 * P);
    const y = H - P - ((v - min) / range) * (H - 2 * P);
    return [x, y];
  });
  // 每次渲染直接量测：renderSparks 每轮必重画，缓存没有命中场景
  const rect = svg.getBoundingClientRect();
  const kx = rect.width > 0 ? rect.width / W : 1;
  const ky = rect.height > 0 ? rect.height / H : 1;
  const dot = (x, y, r, cls) =>
    `<circle class="${cls}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(1 / kx).toFixed(4)} ${(1 / ky).toFixed(4)})" r="${r}"/>`;
  const linePoints = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [lastX, lastY] = coords[n - 1];
  const areaPoints = `${P},${H - P} ${linePoints} ${lastX.toFixed(1)},${H - P}`;
  // 每个样本一组悬浮命中区：整条竖带（对不准点也能触发），悬停显示竖线（上下渐隐）+ 节点圆点 + tooltip
  const spacing = n === 1 ? W - 2 * P : (W - 2 * P) / (n - 1);
  const hits = coords
    .map(([x, y], i) => {
      const fx = x.toFixed(1);
      const rx = Math.max(0, Math.min(W, x - spacing / 2));
      const rw = Math.max(1, Math.min(W, x + spacing / 2) - rx);
      const label = pairs[i].turn ? t('第{n}步 · 本轮结束', { n: i + 1 }) : t('第{n}步', { n: i + 1 });
      return `<g class="ksb-spark-pt"><line class="ksb-spark-pt-line" x1="${fx}" y1="1" x2="${fx}" y2="27" stroke="url(#${svg.id}-linefade)"/>${dot(x, y, 2.6, 'ksb-spark-pt-dot')}<rect class="ksb-spark-hit" x="${rx.toFixed(1)}" y="0" width="${rw.toFixed(1)}" height="28" fill="transparent"><title>${escapeHtml(label)} · ${escapeHtml(fmt(pts[i]))}</title></rect></g>`;
    })
    .join('');
  // 整轮对话结束的步加常驻大节点，与最新点同款；最后一个点常与轮末重叠，画两次无视觉差异
  const turnDots = coords
    .map(([x, y], i) => (pairs[i].turn ? dot(x, y, 2.2, 'ksb-spark-dot') : ''))
    .join('');
  svg.innerHTML = `
    <defs>
      <linearGradient id="${svg.id}-vfade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="currentColor" stop-opacity="1"/>
        <stop offset="1" stop-color="currentColor" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="${svg.id}-linefade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="currentColor" stop-opacity="0"/>
        <stop offset="0.15" stop-color="currentColor" stop-opacity="1"/>
        <stop offset="0.85" stop-color="currentColor" stop-opacity="1"/>
        <stop offset="1" stop-color="currentColor" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="${svg.id}-xfade" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#ffffff" stop-opacity="0"/>
        <stop offset="0.06" stop-color="#ffffff" stop-opacity="1"/>
        <stop offset="0.94" stop-color="#ffffff" stop-opacity="1"/>
        <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
      </linearGradient>
      <mask id="${svg.id}-xmask">
        <rect x="0" y="0" width="100" height="28" fill="url(#${svg.id}-xfade)"/>
      </mask>
    </defs>
    <g mask="url(#${svg.id}-xmask)">
      <polygon class="ksb-spark-area" points="${areaPoints}" fill="url(#${svg.id}-vfade)"/>
      <polyline class="ksb-spark-line" points="${linePoints}"/>
    </g>
    ${turnDots}
    ${dot(lastX, lastY, 2.2, 'ksb-spark-dot')}
    ${hits}`;
}

/* ---------- 消耗量图表模块 ---------- */

function paintChartColumns(columns, maxTokens) {
  panel.els.chartBars.replaceChildren();
  for (const { label, tokens, subTokens } of columns) {
    const mainTokens = tokens - subTokens;
    const col = document.createElement('span');
    col.className = 'ksb-chart-col';
    col.title = subTokens > 0
      ? t('{date} · 主 {main} · 子 {sub}', { date: label, main: formatTokenCount(mainTokens), sub: formatTokenCount(subTokens) })
      : `${label} · ${formatTokenCount(tokens)}`;
    const stack = document.createElement('span');
    stack.className = 'ksb-chart-stack';
    if (subTokens > 0 && maxTokens > 0) {
      const subBar = document.createElement('span');
      subBar.className = 'ksb-chart-bar sub';
      subBar.style.height = `${(subTokens / maxTokens) * 100}%`;
      stack.append(subBar);
    }
    const mainBar = document.createElement('span');
    mainBar.className = subTokens > 0 ? 'ksb-chart-bar flat' : 'ksb-chart-bar';
    mainBar.style.height = `${Math.max(8, maxTokens > 0 ? (mainTokens / maxTokens) * 100 : 8)}%`;
    stack.append(mainBar);
    col.append(stack);
    panel.els.chartBars.append(col);
  }
}

function paintChartHitText(hitPct) {
  const fullText = hitPct ? t('缓存命中 {pct}', { pct: hitPct }) : '';
  if (panel.els.chartHitFull) panel.els.chartHitFull.textContent = fullText;
  if (panel.els.chartHitShort) panel.els.chartHitShort.textContent = hitPct || '';
  const box = panel.els.chartHit || panel.els.chartHitFull?.closest?.('.ksb-chart-hit');
  if (box) {
    if (fullText) {
      box.title = fullText;
      box.setAttribute('aria-label', fullText);
    } else {
      box.title = '';
      box.removeAttribute('aria-label');
    }
  }
}

export function renderChart() {
  if (!panel.els?.chartBars || !panel.els.chartTotal) return;
  const module = panel.els.chartBars.closest('.ksb-module');
  const range = panel.widgetConfig.modules.usageChart?.chartRange || 'week';
  if (range === 'today') {
    module?.classList.toggle('ksb-cli-required', false);
    if (panel.els.cliLock) panel.els.cliLock.hidden = true;
    if (panel.els.chartRange) panel.els.chartRange.textContent = '';
    if (panel.els.chartLabel) {
      panel.els.chartLabel.textContent = t(CHART_RANGE_LABELS.today);
      panel.els.chartLabel.title = '';
    }
    const now = new Date();
    const columns = [];
    let hourInput = 0;
    let hourCacheRead = 0;
    let hourTokens = 0;
    for (let h = 0; h <= now.getHours(); h += 1) {
      const d = new Date(now);
      d.setHours(h, 0, 0, 0);
      const bucket = getOwnKey(panel.usageHourlyCache, usageHourKey(d));
      const tokens = bucket ? toNonNegativeInteger(bucket.input) + toNonNegativeInteger(bucket.output) : 0;
      columns.push({
        label: `${String(h).padStart(2, '0')}:00`,
        tokens,
        subTokens: bucket?.sub ? toNonNegativeInteger(bucket.sub.input) + toNonNegativeInteger(bucket.sub.output) : 0
      });
      hourInput += toNonNegativeInteger(bucket?.input);
      hourCacheRead += toNonNegativeInteger(bucket?.cacheRead);
      hourTokens += tokens;
    }
    const o = panel.todayOverview;
    const hasOverview = Boolean(o && o.loading !== true);
    panel.els.chartTotal.textContent = hasOverview
      ? formatTokenCount(Number(o.totalTokens) || 0)
      : (hourTokens > 0 ? formatTokenCount(hourTokens) : '--');
    let hitRate = null;
    if (hasOverview) {
      const totalIn = (Number(o.uncachedInput) || 0) + (Number(o.cacheRead) || 0) + (Number(o.cacheWrite) || 0);
      hitRate = totalIn > 0 ? (Number(o.cacheRead) || 0) / totalIn * 100 : null;
    } else if (hourInput > 0) {
      hitRate = hourCacheRead / hourInput * 100;
    }
    const hitPct = hitRate != null ? `${formatPercentage(hitRate)}%` : '';
    paintChartHitText(hitPct);
    const maxTokens = Math.max(0, ...columns.map((c) => c.tokens));
    paintChartColumns(columns, maxTokens);
    return;
  }
  module?.classList.toggle('ksb-cli-required', !panel.cliUsageConnected);
  if (panel.els.cliLock) panel.els.cliLock.hidden = panel.cliUsageConnected;
  if (panel.els.chartRange) panel.els.chartRange.textContent = '';
  if (!panel.cliUsageConnected) {
    // 独立面板：窄位显示状态短词（统计中/连接中/异常）；扩展保持原「需连接」
    panel.els.chartTotal.textContent = panel.standaloneMode
      ? t(STATUS_SHORT[panel.statusLevel] || STATUS_SHORT.loading)
      : t('需连接');
    paintChartHitText('');
    panel.els.chartBars.replaceChildren();
    return;
  }
  const endKey = usageDayKey(new Date());
  let startKey;
  let cycleTitle = '';
  if (range === 'cycle') {
    // 本账期：会员月度套餐周期（账单日在扩展弹窗设置），未设置时提示
    const cycle = panel.billingAnchorDay
      ? billingCycleRange(panel.billingAnchorDay, new Date())
      : null;
    if (!cycle) {
      if (panel.els.chartLabel) panel.els.chartLabel.textContent = t(CHART_RANGE_LABELS.cycle);
      panel.els.chartTotal.textContent = t('需设置账单日');
      paintChartHitText('');
      panel.els.chartBars.replaceChildren();
      return;
    }
    startKey = cycle.startKey;
    cycleTitle = `${cycle.startKey} ~ ${cycle.endKey} · ${t('剩 {n} 天', { n: cycle.daysLeft })}`;
    // 标题后内联显示账期日期（账期起始日 到 下个账单日），如「9月3日到10月3日」
    if (panel.els.chartRange) {
      panel.els.chartRange.textContent = t('{start}到{end}', {
        start: fmtCycleDate(cycle.startKey),
        end: fmtCycleDate(cycle.nextResetKey)
      });
    }
  } else {
    const days = CHART_RANGE_DAYS[range] || 7;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - (days - 1));
    startKey = usageDayKey(startDate);
  }
  if (panel.els.chartLabel) {
    panel.els.chartLabel.textContent = t(CHART_RANGE_LABELS[range] || CHART_RANGE_LABELS.week);
    panel.els.chartLabel.title = cycleTitle;
  }
  panel.els.chartBars.replaceChildren();
  let sum;
  let columns;
  if (range === 'day') {
    // 24h = 滚动窗口：当前小时钉在最右，往前共 24 个小时（跨昨天，小时桶保留 2 天够用）
    columns = [];
    sum = { totalTokens: 0, cacheHitRate: null };
    let input = 0;
    let cacheRead = 0;
    for (let i = 23; i >= 0; i -= 1) {
      const key = usageHourKey(new Date(Date.now() - i * 3_600_000));
      const bucket = getOwnKey(panel.usageHourlyCache, key);
      const tokens = bucket ? toNonNegativeInteger(bucket.input) + toNonNegativeInteger(bucket.output) : 0;
      columns.push({
        label: `${key.slice(5, 10)} ${key.slice(11)}:00`,
        tokens,
        subTokens: bucket?.sub ? toNonNegativeInteger(bucket.sub.input) + toNonNegativeInteger(bucket.sub.output) : 0
      });
      input += toNonNegativeInteger(bucket?.input);
      cacheRead += toNonNegativeInteger(bucket?.cacheRead);
      sum.totalTokens += tokens;
    }
    sum.cacheHitRate = input > 0 ? cacheRead / input : null;
  } else {
    // 7d/30d 按本地自然日分柱
    sum = sumUsageBetween(panel.usageDailyCache, startKey, endKey);
    columns = listDayKeysBetween(startKey, endKey).map((key) => {
      const bucket = getOwnKey(panel.usageDailyCache, key);
      return {
        label: key.slice(5),
        tokens: bucket ? toNonNegativeInteger(bucket.input) + toNonNegativeInteger(bucket.output) : 0,
        subTokens: bucket?.sub ? toNonNegativeInteger(bucket.sub.input) + toNonNegativeInteger(bucket.sub.output) : 0
      };
    });
  }
  panel.els.chartTotal.textContent = sum.totalTokens > 0 ? formatTokenCount(sum.totalTokens) : '--';
  const hitPct = sum.cacheHitRate != null ? `${formatPercentage(sum.cacheHitRate * 100)}%` : '';
  paintChartHitText(hitPct);
  const maxTokens = Math.max(0, ...columns.map((c) => c.tokens));
  paintChartColumns(columns, maxTokens);
}

// 子代理总览模块：主代理一行一个模型置顶；子代理按模型分组（同模型合并为一行，
// 多实例标注 ×N）。徽标常态灰色，对应代理工作时点亮（主淡蓝、子淡绿）
export function renderAgents() {
  if (!panel.els?.agentsList) return;
  const hiddenAgents = panel.widgetConfig.modules.agents?.hiddenAgents || [];
  const mainWorking = panel.petTurnActive || PET_ANSWER_STATUSES.includes(metrics.agentStatus);

  const rows = [];
  const pushRow = ({ isMain, totals, working, badge, name, title }) => {
    const hasUsage = totalInputTokens(totals) > 0 || totals.outputTokens > 0;
    // 无用量的行只在「工作中」时占位；主代理始终显示
    if (!hasUsage && !working && !isMain) return;
    const hit = cacheReadPercentage(totals);
    rows.push(`
      <div class="ksb-agent-row${isMain ? ' main' : ''}" title="${escapeHtml(title)}">
        <span class="ksb-agent-id">${badge}</span>
        <span class="ksb-agent-model">${escapeHtml(name)}</span>
        <span class="ksb-agent-metric m-in">${formatTokenCount(totalInputTokens(totals))}</span>
        <span class="ksb-agent-metric m-out">${formatTokenCount(totals.outputTokens)}</span>
        <span class="ksb-agent-metric m-hit">${hit != null ? `${formatPercentage(hit)}%` : '--'}</span>
      </div>`);
  };

  // 主代理置顶：一行 = 一个模型（同一个代理中途换过模型就是多行，各自显示
  // 各自用过的模型），一律带「主」章
  if (!hiddenAgents.includes('main')) {
    for (const { model, totals } of agentModelRows('main')) {
      // 模型名缺失（未授权 CLI、实时事件不带模型）时兜底为代理名，避免空白单元格
      const label = modelDisplayName(model) || t('主代理');
      pushRow({
        isMain: true,
        totals,
        working: mainWorking,
        badge: `<span class="ksb-agent-badge main${mainWorking ? ' on' : ''}">${t('主')}</span>`,
        name: label,
        title: `${agentDisplayName('main')} · ${label}`
      });
    }
  }

  // 子代理按模型合并：同一个模型的多个实例合成一行，名称后标 ×N。
  // 数据层仍是逐「代理 × 模型」（panel.agentModels，一行都不合并），这里只做
  // 展示聚合——否则同模型开 200 个子代理就是 200 行，模型维度什么都看不出来。
  // 悬停列成员代理（上限 8 个 + 「等 N 个」），具体实例的用量仍可按 id 在
  // 编辑模式 ≡ 菜单里单独隐藏
  for (const group of subagentModelGroups(hiddenAgents)) {
    const working = group.agents.some((id) => activeSubagents.has(id));
    // group.label 已是显示名（分组键）；空串（归不到模型）兜底「子代理」
    const label = group.label || t('子代理');
    const name = group.agents.length > 1 ? `${label}×${group.agents.length}` : label;
    const titleLines = group.agents.slice(0, 8).map((id) => `${agentDisplayName(id)} · ${label}`);
    if (group.agents.length > 8) titleLines.push(t('…等 {count} 个', { count: group.agents.length }));
    pushRow({
      isMain: false,
      totals: group.totals,
      working,
      badge: `<span class="ksb-agent-badge sub${working ? ' on' : ''}">${t('子')}</span>`,
      name,
      title: titleLines.join('\n')
    });
  }
  panel.els.agentsList.innerHTML = rows.join('');
}

/* ---------- 外部账户模块（DeepSeek / Kimi API / 智谱 / MiniMax） ---------- */

// 格式化单个账户的主数值与子数值：余额类「API余额 ¥4.46」；
// 套餐类「5h 40.0% · 7d 12.0%」；半宽只取主数值 + 次要窗口做下角标
function formatExternalValue(provider) {
  // 失败沿用上次成功的数字：余额变化慢，旧的真数字比空白有用。
  // 副位/悬停里给出这串数字的年龄与失败原因；从未成功过才显示「获取失败」
  if (provider.error) {
    const age = externalAgeText(provider.fetchedAt);
    if (!age) return { main: t('获取失败'), sub: '', note: provider.error };
    const ok = formatExternalValue({ ...provider, error: '' });
    return {
      main: ok.main,
      sub: ok.sub || age,
      note: [age, provider.error].filter(Boolean).join(' · ')
    };
  }
  if (provider.kind === 'balance') {
    const main = `${provider.currency}${provider.total.toFixed(2)}`;
    return {
      main,
      sub: '',
      note: t('赠送 {granted} · 充值 {paid}', { granted: `${provider.currency}${provider.granted.toFixed(2)}`, paid: `${provider.currency}${provider.paid.toFixed(2)}` })
    };
  }
  if (provider.windows?.length) {
    const [first, second] = provider.windows;
    const reset = provider.windows.find((w) => w.resetAt)?.resetAt;
    return {
      main: `${formatPercentage(first.pct)}%`,
      sub: second ? `${second.label} ${formatPercentage(second.pct)}%` : '',
      note: [provider.plan, reset ? t('重置 {time}', { time: new Date(reset).toLocaleString() }) : '']
        .filter(Boolean)
        .join(' · ')
    };
  }
  return { main: provider.plan || t('已启用'), sub: '', note: '' };
}

// 数据新鲜度：外部账户是面板每 60 秒直连厂商接口抓的，用户需要一眼看出
// "这是刚抓的还是十分钟前的"。超过一天只报天，避免"1234 分钟前"这种废话。
function externalAgeText(at) {
  const ms = Date.now() - Number(at || 0);
  if (!Number.isFinite(ms) || ms < 0 || !at) return '';
  if (ms < 60_000) return t('刚刚');
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return t('{count} 分钟前', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('{count} 小时前', { count: hours });
  return t('{count} 天前', { count: Math.floor(hours / 24) });
}

// 重置时间：今天只给时分，跨天给「月-日 时:分」。绝对时间放悬停里，
// 面板上常驻的是短时间（窄面板里长日期会挤掉账户名）
function formatResetTime(resetAt) {
  const date = new Date(Number(resetAt));
  if (!Number.isFinite(date.getTime())) return '';
  const hhmm = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const now = new Date();
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  return sameDay ? hhmm : `${date.getMonth() + 1}-${date.getDate()} ${hhmm}`;
}

// 各额度窗口的重置时间串：「5h 重置 18:06 · 7d 重置 10-23 18:06」
function externalResetText(provider) {
  if (!provider.windows?.length) return '';
  return provider.windows
    .filter((w) => w.resetAt)
    .map((w) => `${w.label} ${t('重置 {time}', { time: formatResetTime(w.resetAt) })}`)
    .join(' · ');
}

function paintExternalHalfStat(visible) {
  if (!panel.els?.externalTitle) return;
  if (panel.widgetConfig.modules.external?.stat === 'dsDaily') {
    panel.els.externalTitle.textContent = t(STAT_DEFS.dsDaily.display || STAT_DEFS.dsDaily.label);
    panel.els.externalValue.textContent = STAT_DEFS.dsDaily.value();
    if (panel.els.externalSub) panel.els.externalSub.hidden = true;
    return;
  }
  // 半宽：标题换成第一个选中账户的名称，大数字是它的余额/用量百分比
  const first = visible[0];
  panel.els.externalTitle.textContent = first ? first.name : t('外部账户');
  if (!first) {
    panel.els.externalValue.textContent = '--';
    panel.els.externalSub.hidden = true;
  } else {
    const formatted = formatExternalValue(first);
    panel.els.externalValue.textContent = formatted.main;
    panel.els.externalSub.textContent = formatted.sub;
    panel.els.externalSub.hidden = !formatted.sub;
  }
}

export function renderExternal() {
  const hiddenAccounts = panel.widgetConfig.modules.external?.hiddenAccounts || [];
  const visible = panel.externalProviders.filter((p) => !hiddenAccounts.includes(p.id));

  paintExternalHalfStat(visible);
  if (panel.widgetConfig.modules.header?.stat === 'dsBalance') renderHeaderStat();

  // 整宽：一行一个账户，名称在左、格式化数值在右。
  // 数值的类型前缀（API余额 / 5小时 等）单独成 span，窄面板时整体隐藏只留数字
  if (!panel.els?.externalList) return;
  if (!visible.length) {
    // 账户来自客户端自己的供应商配置，面板不再要求在这里填 key。
    // 有未适配的供应商时点明"看到了但查不到"，否则指向客户端里的配置位置。
    const unsupportedCount = panel.externalUnsupported.length;
    const emptyText = panel.standaloneMode
      ? (unsupportedCount
        ? t('已配置 {count} 个供应商，暂不支持余额查询（见本模块设置）', { count: unsupportedCount })
        : t('在客户端里添加供应商后自动显示余额'))
      : t('在扩展弹窗中配置 API Key');
    panel.els.externalList.innerHTML = `<div class="ksb-external-empty">${emptyText}</div>`;
    return;
  }
  // 同一 provider 多个账户时，用 key 尾号区分；供应商名来自外部配置，用无原型字典计数
  const nameCounts = Object.create(null);
  for (const p of visible) {
    const name = typeof p?.name === 'string' ? p.name : '';
    nameCounts[name] = (getOwnKey(nameCounts, name) || 0) + 1;
  }
  const valueHtml = (provider) => {
    // 失败沿用上次成功的数字：类型前缀位置换成这串数字的年龄（如「3 分钟前 ¥6.70」），
    // 失败原因在悬停里；从未成功过才显示「获取失败」
    const age = externalAgeText(provider.fetchedAt);
    if (provider.error && !age) return t('获取失败');
    // 类型前缀与数字分两个 span：过窄时 CSS 先把前缀压没、再省略账户名，
    // 数字与单位（ksb-external-amount）永不移动
    if (provider.kind === 'balance') {
      const kind = provider.error ? age : t('API余额');
      return `<span class="ksb-external-kind">${escapeHtml(kind)}</span><span class="ksb-external-amount">${escapeHtml(provider.currency)}${provider.total.toFixed(2)}</span>`;
    }
    if (provider.windows?.length) {
      return provider.windows
        .map((w) => `<span class="ksb-external-kind">${escapeHtml(w.label)}</span><span class="ksb-external-amount">${formatPercentage(w.pct)}%</span>`)
        .join('<span class="ksb-external-sep"> · </span>');
    }
    return provider.plan ? escapeHtml(provider.plan) : t('已启用');
  };
  panel.els.externalList.innerHTML = visible
    .map((provider) => {
      const label = getOwnKey(nameCounts, provider.name) > 1
        ? `${escapeHtml(provider.name)} ·${escapeHtml(provider.keyTail)}`
        : escapeHtml(provider.name);
      const formatted = formatExternalValue(provider);
      const resetText = externalResetText(provider);
      return `
        <div class="ksb-external-item">
          <div class="ksb-external-row" title="${label}${formatted.note ? ` · ${escapeHtml(formatted.note)}` : ''}">
            <span class="ksb-external-name">${label}</span>
            <span class="ksb-external-value${provider.error ? ' err' : ''}">${valueHtml(provider)}</span>
          </div>
          ${resetText ? `<div class="ksb-external-reset">${escapeHtml(resetText)}</div>` : ''}
        </div>`;
    })
    .join('');
}

// 右侧数据口径：标题行与宠物模块**共用同一份**定义（标题行 = 精简版宠物模块，
// ≡ 菜单里能选的口径完全一致）。标签与数值联动；
//   label   = ≡ 菜单里的完整名称（如「加油包余额」）
//   display = 面板里的简称（如「余额」），缺省与 label 相同
// refreshable 的口径额外挂一个手动刷新小图标（余额是唯一可刷新的：客户端活的
// 加油包余额只能来自这条通路）。
function findDeepSeekExternalProvider() {
  const list = Array.isArray(panel.externalProviders) ? panel.externalProviders : [];
  const hidden = panel.widgetConfig.modules.external?.hiddenAccounts || [];
  const isDs = (p) => Boolean(p) && p.provider === 'deepseek';
  return list.find((p) => isDs(p) && !hidden.includes(p.id)) || list.find(isDs) || null;
}

export const STAT_DEFS = {
  daily: {
    label: '今日消耗',
    value: () => {
      if (!panel.cliUsageConnected) {
        return panel.standaloneMode
          ? t(STATUS_SHORT[panel.statusLevel] || STATUS_SHORT.loading)
          : t('需连接 CLI');
      }
      const bucket = getOwnKey(panel.usageDailyCache, usageDayKey(new Date()));
      const total = bucket ? toNonNegativeInteger(bucket.input) + toNonNegativeInteger(bucket.output) : 0;
      return total > 0 ? formatTokenCount(total) : '--';
    }
  },
  dsDaily: {
    label: 'DeepSeek 今日',
    display: 'DS 今日',
    value: () => {
      const o = panel.todayOverview;
      if (!o || o.loading === true) return '--';
      const yuan = (Number(o.dsCostNano) || 0) / 1e9;
      return `${getLocale() === 'en' ? '~' : '约'}¥${yuan.toFixed(2)}`;
    }
  },
  dsBalance: {
    label: 'DeepSeek 余额',
    display: 'DS 余额',
    value: () => {
      const ds = findDeepSeekExternalProvider();
      return ds ? formatExternalValue(ds).main : '--';
    }
  },
  input: { label: '输入', value: () => formatTokenCount(totalInputTokens(metrics)) },
  output: { label: '输出', value: () => formatTokenCount(metrics.outputTokens) },
  cache: {
    label: '缓存命中',
    value: () => {
      const pct = cacheReadPercentage(metrics);
      return pct != null ? `${formatPercentage(pct)}%` : '--';
    }
  },
  speed: {
    label: '速度',
    value: () => {
      const speed = currentSpeed();
      return speed > 0 ? `${speed}tok/s` : '--';
    }
  },
  balance: {
    label: '加油包余额',
    display: '余额',
    refreshable: true,
    value: () => {
      const yuan = boosterBalanceYuan(panel.lastWallet);
      return yuan != null ? `¥${yuan.toFixed(2)}` : t('余额 --');
    }
  }
};

/** ≡ 菜单用的选项表（两个模块共用一份，菜单永远一致）；
 *  可刷新的口径在菜单里点名「（手动刷新）」，其余口径都是自动更新 */
export function statMenuOptions() {
  return Object.entries(STAT_DEFS)
    .filter(([key]) => panel.standaloneMode || (key !== 'dsDaily' && key !== 'dsBalance'))
    .map(([value, def]) => [
      value,
      def.refreshable ? `${t(def.label)}（${t('手动刷新')}）` : t(def.label)
    ]);
}

/** 「点击跳转」的目标选项：标题行数据位与宠物小球共用一份（出口 utils.openDataLink） */
export function dataLinkOptions() {
  return [['none', t('无跳转')], ['console', t('控制台')], ['subscription', t('充值页')], ['deepseek', t('DeepSeek 余额页')]];
}

/** 两个数据位（标题行 + 宠物模块）的**唯一刷新入口**。
 *  它们共用 STAT_DEFS，凡是数据/状态到达的路径都必须调它——以前各调各的
 *  renderPetStats，标题行漏刷过一次（数据到了还停在首帧的「统计中」，
 *  进编辑模式碰巧重建才对）。别再新增只刷一个的调用点。 */
export function renderTodayOverview() {
  if (!panel.els || !panel.standaloneMode) return;
  renderHeaderStat();
  renderPetStats();
  renderChart();
  if (panel.widgetConfig.modules.external?.stat === 'dsDaily') paintExternalHalfStat([]);
}

panel.todayOverviewListener = renderTodayOverview;

export function renderStatSlots() {
  renderHeaderStat();
  renderPetStats();
  renderTodayOverview();
}

/** 10-18 13:50 这样的短时间戳（数据时间提示用，跨平台手写避免时区歧义） */
function formatClockTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 悬停提示：字段名（药丸里不显示）+ 跳转说明 + 余额口径的数据时间 */
function balanceTooltip(def) {
  const parts = [t(def.label)];
  const link = resolveHeaderDataLink(panel.widgetConfig.modules.header?.stat, panel.widgetConfig.modules.header?.dataLink);
  if (link === 'console') parts.push(t('打开 Kimi Code 控制台'));
  else if (link === 'subscription') parts.push(t('查看 / 充值额度'));
  else if (link === 'deepseek') parts.push(t('打开 DeepSeek 余额页'));
  const at = panel.lastWalletFetchedAt;
  // 桌面端余额是快照：数据时间必须标出来，别让人以为是实时数
  if (def.refreshable && at) parts.push(`${t('数据时间')} ${formatClockTime(at)}（${t('快照')}）`);
  return parts.join(' · ');
}

/** 数据位的数值槽：文本 + （可刷新口径的）刷新图标；两处口径共用这套渲染。
 *  刷新图标只有「加油包余额」口径才出现（其他口径本来就会自动更新） */
function paintStatValue(textEl, def, refreshBtn) {
  if (textEl) textEl.textContent = def.value();
  if (refreshBtn) refreshBtn.hidden = !def.refreshable;
}

export function renderPetStats() {
  if (!panel.els?.petTotal) return;
  // 缓存提醒接管四槽时不要用「今日消耗 / 数字」覆盖
  if (panel.cacheHint?.painted) return;
  const def = (hasOwnKey(STAT_DEFS, panel.widgetConfig.modules.pet?.stat)
    ? STAT_DEFS[panel.widgetConfig.modules.pet?.stat]
    : null) || STAT_DEFS.daily;
  if (panel.els.petLabel) panel.els.petLabel.textContent = t(def.display || def.label);
  paintStatValue(panel.els.petTotalText || panel.els.petTotal, def, panel.els.petRefresh);
}

/** 标题行右侧数据位：与宠物模块同一套口径（≡ 菜单各自选，互不影响）。
 *  药丸里是「字段名 + 数额」——宽度够时都显示，面板窄了先丢字段名（CSS 容器查询）。 */
export function renderHeaderStat() {
  if (!panel.els?.headerStatValue) return;
  const key = panel.widgetConfig.modules.header?.stat || 'balance';
  const def = (hasOwnKey(STAT_DEFS, key) ? STAT_DEFS[key] : null) || STAT_DEFS.balance;
  if (panel.els.headerStatLabel) panel.els.headerStatLabel.textContent = t(def.display || def.label);
  // 可点标记跟着「点击数据跳转」的设置走（与宠物小球同一套语义）：
  // 配了 none 就不可点，配了目标就整颗药丸可点
  const linkable = resolveHeaderDataLink(key, panel.widgetConfig.modules.header?.dataLink) !== 'none';
  if (panel.els.headerStat) {
    panel.els.headerStat.dataset.link = linkable ? '1' : '';
    panel.els.headerStat.title = balanceTooltip(def);
  }
  if (key === 'balance') {
    // 余额口径走专用数值槽：单账号单行、≥2 个账号逐账号分行（重绘不打回单行）；
    // 刷新图标只在余额口径出现
    paintBalanceSlot();
    if (panel.els.headerRefresh) panel.els.headerRefresh.hidden = false;
  } else {
    paintStatValue(panel.els.headerStatText || panel.els.headerStatValue, def, panel.els.headerRefresh);
  }
}

/* ---------- 额度重置倒计时与参照线 ---------- */

// 紧凑格式（额度行内）：45m / 2h30m / 3d5h，与 macOS 菜单栏应用同精度
function fmtCountdown(diffMs) {
  const totalMin = Math.floor(diffMs / 60_000);
  if (totalMin < 1) return t('即将重置');
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  if (hours < 1) return `${totalMin}m`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  if (days >= 1) return `${days}d${restHours ? `${restHours}h` : ''}`;
  return `${hours}h${minutes ? `${minutes}m` : ''}`;
}

// 窄宽度下的单单位格式：45m / 2h / 3d
function fmtCountdownShort(diffMs) {
  const totalMin = Math.floor(diffMs / 60_000);
  if (totalMin < 1) return t('即将重置');
  const hours = Math.floor(totalMin / 60);
  if (hours < 1) return `${totalMin}m`;
  const days = Math.floor(hours / 24);
  if (days >= 1) return `${days}d`;
  return `${hours}h`;
}

// 完整格式（tooltip）：2小时30分钟后重置（07-23 15:00）
function fmtCountdownLong(diffMs, resetMs) {
  const totalMin = Math.floor(diffMs / 60_000);
  const date = new Date(resetMs);
  const abs = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (totalMin < 1) return `${t('即将重置')}（${abs}）`;
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  const days = Math.floor(hours / 24);
  const text = days >= 1
    ? t('{days}天{hours}小时后重置', { days, hours: hours % 24 })
    : hours >= 1
      ? t('{hours}小时{minutes}分钟后重置', { hours, minutes })
      : t('{totalMin}分钟后重置', { totalMin });
  return `${text}（${abs}）`;
}

// 具体时间格式（≡ 菜单可选）：当天只显示 HH:mm；跨天显示「周三17:45」，
// 窄宽度降级为「周三」，更窄由 CSS 整体隐藏（container ≤155px）
const RESET_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function fmtResetAbsolute(resetMs, { short = false } = {}) {
  const date = new Date(resetMs);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  if (sameDay) return time;
  const weekday = t(RESET_WEEKDAYS[date.getDay()]);
  return short ? weekday : `${weekday}${time}`;
}

/* ---------- 多账号额度行（≥2 个已授权账号时替代单账号视图） ---------- */

// 每账号一行：备注名 + 进度条 + 百分比 + 重置倒计时（full/short 双份，
// 窄宽度降级复用 ksb-quota 命名容器的现有断点）。rows 元素：{ id, label, pct, resetMs,
// needsReauth? }——needsReauth 时行内追加「需重新授权」小字（桌面面板副账号通路；
// 点击由 panel-app/accounts.js 委托处理，扩展侧行从不带该字段）
export function renderQuotaAccounts(prefix, rows) {
  panel.quotaAccountRows[prefix] = (Array.isArray(rows) ? rows : []).map((row) => row && typeof row === 'object'
    ? { ...row, pct: row.pct === '' || row.pct == null ? null : row.pct, resetMs: row.resetMs === '' || row.resetMs == null ? null : row.resetMs }
    : row);
  // 多账号行也保持「重置后 15s 补拉」：取这些行里最近到点的重置时间武装定时器
  const nowMs = Date.now();
  const dueResetMs = panel.quotaAccountRows[prefix]
    .map((row) => (row?.resetMs == null || row.resetMs === '' ? NaN : Number(row.resetMs)))
    .filter((ms) => Number.isFinite(ms) && ms <= nowMs);
  if (dueResetMs.length) armQuotaResetRefetch(Math.max(...dueResetMs));
  const container = panel.els?.quota[prefix]?.rows;
  if (!container) return;
  const single = container.parentElement?.querySelector('.ksb-quota-single');
  const multihead = panel.standaloneMode ? container.parentElement?.querySelector('.ksb-quota-multihead') : null;
  const multi = panel.quotaAccountRows[prefix].length >= 2;
  container.hidden = !multi;
  if (single) single.hidden = multi;
  if (multihead) multihead.hidden = !multi;
  container.replaceChildren();
  if (multi) {
    for (const [index, row] of panel.quotaAccountRows[prefix].entries()) {
      container.append(buildQuotaAccountRow(row, index, prefix));
    }
  }
  syncQuotaAccountsVisibility(container.parentElement);
}

const QUOTA_SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(QUOTA_SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function buildQuotaRing(pct, color, prefix, resetMs) {
  const wrap = document.createElement('span');
  wrap.className = 'ksb-quota-ring';
  const svg = svgEl('svg', { class: 'ksb-quota-ring-svg', viewBox: '0 0 32 32', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(
    svgEl('circle', { class: 'ksb-quota-ring-track', cx: 16, cy: 16, r: 13 })
  );
  const arc = svgEl('circle', {
    class: `ksb-quota-ring-arc ${color}`,
    cx: 16, cy: 16, r: 13,
    pathLength: 100,
    'stroke-dasharray': `${pct ?? 0} 100`,
    transform: 'rotate(-90 16 16)'
  });
  arc.style.opacity = pct !== null && pct > 0 ? '1' : '0';
  svg.append(arc);

  const pacePct = rowPacePct(prefix, resetMs);
  if (pacePct !== null) {
    svg.append(svgEl('circle', {
      class: 'ksb-quota-pace-dot',
      cx: 16, cy: 3, r: 2.1,
      transform: `rotate(${Math.round(pacePct * 3.6 * 100) / 100} 16 16)`
    }));
  }

  const pctEl = document.createElement('span');
  pctEl.className = `ksb-quota-ring-pct ksb-quota-pct ${color}`;
  pctEl.textContent = pct == null ? '--' : `${formatPercentage(pct, 0)}%`;
  wrap.append(svg, pctEl);
  return wrap;
}

function buildQuotaResetEl(diff) {
  const reset = document.createElement('span');
  reset.className = 'ksb-reset';
  const full = document.createElement('span');
  full.className = 'ksb-reset-full';
  full.textContent = Number.isFinite(diff) ? (diff > 0 ? fmtCountdown(diff) : t('即将重置')) : '';
  const short = document.createElement('span');
  short.className = 'ksb-reset-short';
  short.textContent = Number.isFinite(diff) ? (diff > 0 ? fmtCountdownShort(diff) : t('即将重置')) : '';
  reset.append(full, short);
  return reset;
}

function buildQuotaClockIcon() {
  const svg = svgEl('svg', {
    class: 'ksb-quota-clock-icon', viewBox: '0 0 16 16',
    fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'
  });
  svg.append(svgEl('circle', { cx: 8, cy: 8, r: 6 }), svgEl('path', { d: 'M8 4.8V8l2.1 1.4' }));
  return svg;
}

function buildQuotaAccountRow(row, index, prefix = '5h') {
  const el = document.createElement('div');
  const isActiveRow = row.active === true
    || (Boolean(panel.activeQuotaChannelId) && String(row.id || '') === String(panel.activeQuotaChannelId));
  el.className = isActiveRow ? 'ksb-quota-row ksb-quota-row-active' : 'ksb-quota-row';
  if (row.id !== undefined && row.id !== null) el.dataset.qrowId = String(row.id);

  // 无备注名的账号在渲染时现算兜底标签（而非拉取时烘焙），语言热切换才能跟上
  const labelText = row.label || t('账户 {n}', { n: index + 1 });
  const displayLabel = row.stale === true ? `~${labelText}` : labelText;

  const rawPct = row.pct == null || row.pct === '' ? NaN : Number(row.pct);
  const pct = Number.isFinite(rawPct) ? Math.max(0, Math.min(100, rawPct)) : null;
  const color = pct == null ? 'ksb-low' : progressClass(pct);
  // 无数据的行（resetMs null）不能 Number(null)=0 被判成「1970 已过期」→ 误显示「即将重置」
  const resetMs = row.resetMs == null ? NaN : Number(row.resetMs);
  const diff = Number.isFinite(resetMs) ? resetMs - Date.now() : NaN;

  if (panel.standaloneMode) {
    el.classList.add('ksb-quota-ring-row');
    const meta = document.createElement('div');
    meta.className = 'ksb-quota-row-meta';
    const label = document.createElement('span');
    label.className = 'ksb-quota-row-label';
    label.textContent = displayLabel;
    const sub = document.createElement('span');
    sub.className = 'ksb-quota-row-sub';
    sub.append(buildQuotaClockIcon(), buildQuotaResetEl(diff));
    meta.append(label, sub);
    el.append(buildQuotaRing(pct, color, prefix, resetMs), meta);
  } else {
    const label = document.createElement('span');
    label.className = 'ksb-quota-row-label';
    label.textContent = displayLabel;
    el.append(label);

    const progress = document.createElement('span');
    progress.className = 'ksb-progress';
    const fill = document.createElement('div');
    fill.className = `ksb-progress-fill ${color}`;
    fill.style.width = `${pct ?? 0}%`;
    progress.append(fill);
    const pacePct = rowPacePct(prefix, resetMs);
    if (pacePct !== null) {
      const tick = document.createElement('span');
      tick.className = 'ksb-pace';
      tick.style.left = `${pacePct}%`;
      tick.hidden = false;
      progress.append(tick);
    }
    el.append(progress);

    const pctEl = document.createElement('span');
    pctEl.className = `ksb-quota-pct ${color}`;
    pctEl.textContent = pct == null ? '--' : `${formatPercentage(pct, 0)}%`;
    el.append(pctEl, buildQuotaResetEl(diff));
  }

  // 失效账号的行内小字提示（样式对齐管理视图的 ksb-account-state 橙色小字）
  if (row.needsReauth === true) {
    const hint = document.createElement('span');
    hint.className = 'ksb-quota-row-reauth';
    hint.textContent = t('需重新授权');
    el.append(hint);
  }

  el.title = row.needsReauth === true
    ? `${labelText} · ${t('需重新授权')}`
    : Number.isFinite(resetMs)
      ? `${labelText} · ${fmtCountdownLong(Math.max(diff, 0), resetMs)}${quotaRowAgeSuffix(row)}`
      : labelText;
  return el;
}

// 多账号行匀速时间刻度：复用原生 .ksb-pace 竖线，与单卡 updatePaceTick 同窗口同公式
function rowPacePct(prefix, resetMs) {
  const windowMs = paceWindowMs(prefix, resetMs);
  const diff = Number.isFinite(resetMs) ? resetMs - Date.now() : NaN;
  if (!Number.isFinite(diff) || !Number.isFinite(windowMs) || diff > windowMs) return null;
  return Math.max(0, Math.min(1, 1 - diff / windowMs)) * 100;
}

// 行 tooltip 的数据年龄后缀（桌面端行带 fetchedAt；扩展端不带则不显示）
function quotaRowAgeSuffix(row) {
  const age = row.fetchedAt ? externalAgeText(row.fetchedAt) : '';
  return age ? ` · ${t('（{age}更新）', { age }).trim()}` : '';
}

// 到点重置后额度必然变化，提前补一次拉取
const QUOTA_RESET_REFETCH_DELAY_MS = 15_000;
let resetRefetchTimer = null;

// 任一额度窗口到点（resetMs 已过时）即武装一次性补拉定时器；单账号路径由
// updateResetText 调用，多账号路径由 renderQuotaAccounts 按行调用
export function armQuotaResetRefetch(resetMs) {
  if (resetRefetchTimer) return;
  const diff = Number(resetMs) - Date.now();
  if (!Number.isFinite(diff) || diff > 0) return;
  resetRefetchTimer = setTimeout(() => {
    resetRefetchTimer = null;
    hooks.onQuotaReset?.();
  }, QUOTA_RESET_REFETCH_DELAY_MS);
}

export function updateResetText(prefix, resetMs) {
  panel.quotaResetAt[prefix] = resetMs;
  updatePaceTick(prefix);
  const element = panel.els?.quota[prefix]?.reset;
  if (!element) return;
  const full = element.querySelector('.ksb-reset-full');
  const short = element.querySelector('.ksb-reset-short');
  // ≡ 菜单「重置时间显示」：倒计时（默认）或具体时间；tooltip 始终保留完整倒计时。
  // 具体时间更宽，挂 ksb-abs 让 CSS 降级断点提前（见 content.css 命名容器 ksb-quota）
  const useAbsolute = panel.widgetConfig.modules[PACE_MODULE_IDS[prefix]]?.resetFormat === 'absolute';
  element.classList.toggle('ksb-abs', useAbsolute);
  if (!Number.isFinite(resetMs)) {
    if (full) full.textContent = '';
    if (short) short.textContent = '';
    setResetTooltip(prefix, '');
    return;
  }
  const diff = resetMs - Date.now();
  if (full) {
    full.textContent = diff > 0
      ? (useAbsolute ? fmtResetAbsolute(resetMs) : fmtCountdown(diff))
      : t('即将重置');
  }
  if (short) {
    short.textContent = diff > 0
      ? (useAbsolute ? fmtResetAbsolute(resetMs, { short: true }) : fmtCountdownShort(diff))
      : t('即将重置');
  }
  setResetTooltip(prefix, fmtCountdownLong(Math.max(diff, 0), resetMs));
  armQuotaResetRefetch(resetMs);
}

// 匀速参照：按窗口已流逝比例移动深灰竖标；模块菜单可关闭，resetTime 缺失或剩余异常超过整个窗口时隐藏
export function updatePaceTick(prefix) {
  const tick = panel.els?.quota[prefix]?.pace;
  if (!tick) return;
  if (panel.widgetConfig.modules[PACE_MODULE_IDS[prefix]]?.pace === false) {
    tick.hidden = true;
    return;
  }
  const resetMs = panel.quotaResetAt[prefix];
  const windowMs = paceWindowMs(prefix, resetMs);
  const diff = Number.isFinite(resetMs) ? resetMs - Date.now() : NaN;
  if (!Number.isFinite(diff) || !Number.isFinite(windowMs) || diff > windowMs) {
    tick.hidden = true;
    return;
  }
  const elapsed = Math.max(0, Math.min(1, 1 - diff / windowMs));
  tick.style.left = `${elapsed * 100}%`;
  tick.hidden = false;
}

export function setResetTooltip(prefix, text) {
  const group = panel.els?.quota[prefix]?.pct?.closest('.ksb-quota-group');
  if (group) group.title = text;
}

// 页面销毁时清理渲染层持有的定时器与观察器（content.js dispose 调用）
export function disposeRender() {
  if (pendingStatusTimer) clearTimeout(pendingStatusTimer);
  pendingStatusTimer = null;
  pendingDisplayStatus = null;
  sparkResizeObserver.disconnect();
  if (sparkResizeRaf) cancelAnimationFrame(sparkResizeRaf);
  sparkResizeRaf = 0;
  if (resetRefetchTimer) clearTimeout(resetRefetchTimer);
  resetRefetchTimer = null;
}
