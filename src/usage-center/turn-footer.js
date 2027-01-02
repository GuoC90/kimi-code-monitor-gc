import { normalizeUcSettings } from './contracts.js';
import { formatCompactTokens, formatInt, formatYuanFromNano } from './format.js';
import { getMessages } from './messages.js';

const COST_FORMAT = Object.freeze({ minDigits: 4, maxDigits: 8 });

function bucketValues(b) {
  return Array.isArray(b) ? [0, 1, 2, 3].map(index => Math.max(0, Number(b[index]) || 0)) : [0, 0, 0, 0];
}

function cachePercent(values) {
  const inputTotal = values[0] + values[1] + values[2];
  return inputTotal > 0 ? Math.round(values[1] / inputTotal * 100) : null;
}

function costText(nano, messages) {
  return `${messages['footer.approx']} ¥${formatYuanFromNano(nano, COST_FORMAT)}`;
}

export function buildTurnFooterIndex(mainSummary, sessionId) {
  const turnOrder = Array.isArray(mainSummary?.turnOrder) ? mainSummary.turnOrder : [];
  return {
    sessionId: sessionId || '',
    turns: mainSummary?.turns || {},
    idToTurn: mainSummary?.idToTurn && typeof mainSummary.idToTurn === 'object' ? mainSummary.idToTurn : {},
    turnOrder,
    latestSettledTurnId: turnOrder.length ? turnOrder[turnOrder.length - 1] : null,
    sessionMain: mainSummary?.sessionMain || null,
    liveTurn: mainSummary?.liveTurn && typeof mainSummary.liveTurn === 'object' ? mainSummary.liveTurn : null
  };
}

export function formatSubscriptionFooter(b, locale = 'zh', steps = null) {
  const zh = !String(locale || 'zh').toLowerCase().startsWith('en');
  const values = bucketValues(b);
  const pct = cachePercent(values);
  const nSteps = Number(steps);
  const prefix = Number.isFinite(nSteps) && nSteps > 0
    ? (zh ? `本轮 ${Math.round(nSteps)} 步 · ` : `${Math.round(nSteps)} steps · `)
    : (zh ? '本轮 ' : 'This turn · ');
  const segs = [];
  if (pct !== null) segs.push(zh ? `缓存 ${pct}%` : `${pct}% cached`);
  segs.push(zh ? `输出 ${formatCompactTokens(values[3])}` : `${formatCompactTokens(values[3])} out`);
  return `${prefix}${segs.join(' · ')}`;
}

/**
 * 宿主桌面 DOM 的 data-turn-id 是首个气泡块 item_id（形如 `${stepUuid}:${partIdx}` 或 toolCallId），
 * 不是 wire 的数字 turnId；同时保留数字 turnId 直接命中兼容。
 */
export function resolveTurnIdForDomAnchor(index, domTurnId) {
  const key = String(domTurnId ?? '');
  if (!index || !key) return '';
  const turns = index.turns || {};
  if (Object.prototype.hasOwnProperty.call(turns, key)) return key;
  const map = index.idToTurn || {};
  if (Object.prototype.hasOwnProperty.call(map, key)) return String(map[key]);
  const colon = key.indexOf(':');
  if (colon > 0) {
    const prefix = key.slice(0, colon);
    if (Object.prototype.hasOwnProperty.call(map, prefix)) return String(map[prefix]);
  }
  return '';
}

export function resolveTurnFooterText(index, sessionId, turnId, options = {}) {
  if (!index || String(index.sessionId || '') !== String(sessionId || '')) return null;
  const resolvedTurnId = resolveTurnIdForDomAnchor(index, turnId);
  const normalized = normalizeUcSettings(options.settings || {});
  const locale = options.locale || 'zh';
  const messages = getMessages(locale);

  const turn = resolvedTurnId ? index.turns?.[resolvedTurnId] : null;
  if (!turn || !turn.settled) {
    const live = index.liveTurn;
    if (!normalized.footerSubTokensEnabled || !live || !resolvedTurnId) return null;
    if (String(live.turnId) !== String(resolvedTurnId)) return null;
    if (live.kind === 'priced' || live.kind === 'unpriced') return null;
    const values = bucketValues(live.b);
    const pct = cachePercent(values);
    if (!values.some(v => v > 0) && !(Number(live.steps) > 0)) return null;
    const zh = !String(locale).toLowerCase().startsWith('en');
    const segs = [];
    if (Number(live.steps) > 0) segs.push(zh ? `${Math.round(Number(live.steps))} 步` : `${Math.round(Number(live.steps))} steps`);
    if (pct !== null) segs.push(zh ? `缓存 ${pct}%` : `${pct}% cached`);
    const prefix = zh ? '进行中' : 'Running';
    const titleLines = [
      zh
        ? `未缓存输入 ${formatInt(values[0])} · 缓存读 ${formatInt(values[1])} · 缓存写 ${formatInt(values[2])} · 输出 ${formatInt(values[3])} tok（进行中暂计，轮结束后结算）`
        : `Uncached ${formatInt(values[0])} · Cache read ${formatInt(values[1])} · Cache write ${formatInt(values[2])} · Output ${formatInt(values[3])} tok (running, settled at turn end)`
    ];
    return {
      text: segs.length ? `${prefix} · ${segs.join(' · ')}` : prefix,
      title: titleLines.join('\n'),
      kind: 'subscription-live'
    };
  }

  const { activationAt = 0, includeHistoryCost = false } = options;
  const values = bucketValues(turn.b);
  const isLatest = index.latestSettledTurnId !== null
    && String(resolvedTurnId) === String(index.latestSettledTurnId);
  const hasPriced = Number(turn.pricedTokens) > 0 || Number(turn.costNano) > 0;
  const hasUnpriced = Number(turn.unpricedCount) > 0;
  const hasUnreadable = Number(turn.unreadableCount) > 0;
  const endedAt = turn.endedAt;
  const activation = Number.isFinite(Number(activationAt)) ? Number(activationAt) : 0;
  const withinActivation = includeHistoryCost || (
    endedAt !== null && Number.isFinite(Number(endedAt)) && !(Number(endedAt) < activation)
  );
  const costVisible = normalized.footerCostEnabled && withinActivation;

  let sessionText = '';
  const sessionMain = index.sessionMain;
  if (normalized.footerCostEnabled && sessionMain && Number(sessionMain.costNano) > 0) {
    sessionText = `${messages['footer.session']} ${costText(sessionMain.costNano, messages)}`;
    if (Number(sessionMain.unpricedCount) > 0 || Number(sessionMain.unreadableCount) > 0) {
      sessionText += ` · ${messages['footer.withUnpriced']}`;
    }
  }

  const titleLines = [
    `${messages['footer.tipTurnBuckets']
      .replace('{input}', formatInt(values[0]))
      .replace('{cache}', formatInt(values[1]))
      .replace('{write}', formatInt(values[2]))
      .replace('{output}', formatInt(values[3]))} tok`
  ];
  if (!hasPriced && values[0] + values[1] + values[2] > 0) {
    titleLines.push(!String(locale).toLowerCase().startsWith('en')
      ? '注：累计输入含本轮多步工具循环的缓存重读，不等于上下文窗口大小；订阅按额度窗口计量。'
      : 'Note: cumulative input includes repeated context across tool steps (not context window size).');
  }
  if (hasPriced || hasUnpriced || hasUnreadable) titleLines.push(messages['footer.tipEstimate']);
  if (!includeHistoryCost && Number(sessionMain?.preActivationCostNano) > 0) {
    titleLines.push(messages['footer.tipPreActivation'].replace(
      '{amount}',
      costText(sessionMain.preActivationCostNano, messages)
    ));
  }
  if (Array.isArray(turn.models) && turn.models.length) titleLines.push(turn.models.join(', '));
  if (turn.implicitClosed) {
    titleLines.push(!String(locale).toLowerCase().startsWith('en')
      ? '该轮未正常收到结束事件，按已记录调用结算'
      : 'This turn had no normal end event; recorded calls were settled instead');
  }
  const title = titleLines.join('\n');

  if (hasPriced) {
    const mixed = Boolean(turn.hasSubscription) && Number(turn.pricedTokens) > 0;
    const kind = hasUnpriced || hasUnreadable || mixed ? 'partial' : 'estimated';
    if (!costVisible) {
      if (isLatest && sessionText) return { text: sessionText, title, kind };
      if (turn.hasSubscription && values.some(value => value > 0) && normalized.footerSubTokensEnabled
        && (!normalized.footerSubLatestOnly || isLatest)) {
        return { text: formatSubscriptionFooter(values, locale, turn.steps), title, kind: 'subscription' };
      }
      return null;
    }
    let text = costText(turn.costNano, messages);
    if (hasUnpriced || hasUnreadable) text += ` · ${messages['footer.withUnpriced']}`;
    else if (mixed) text += ` · ${messages['footer.withOther']}`;
    if (isLatest) {
      text = `${messages['footer.turn']} ${text}`;
      if (sessionText) text += ` · ${sessionText}`;
    }
    return { text, title, kind };
  }

  if (hasUnpriced || hasUnreadable) {
    if (!costVisible && !(isLatest && sessionText)) return null;
    const kind = hasUnreadable ? 'unreadable' : 'unpriced';
    let text = messages[hasUnreadable ? 'footer.unreadable' : 'footer.unpriced'];
    if (isLatest && sessionText) text += ` · ${sessionText}`;
    return { text, title, kind };
  }

  if (!normalized.footerSubTokensEnabled || (!turn.hasSubscription && !values.some(value => value > 0))) {
    return null;
  }
  if (normalized.footerSubLatestOnly && !isLatest) return null;
  return { text: formatSubscriptionFooter(values, locale, turn.steps), title, kind: 'subscription' };
}
