// 桌面面板渠道/多账号额度行合并域（本地 fork 薄挂载模块）。
// 数据来自 loader 轮询 quota-accounts.js 推送的 quotaAccounts 消息：
// accounts = 客户端 Kimi provider 渠道行（与主账号合并渲染到 5h/week），
// oauthAccounts = 命令行 OAuth 存档记录（仅账号管理视图读取，不进额度区）。
// 写 5h / week / month 三组行：month 用各账号月总额度（pctMonth/resetMonthMs）。
import { QUOTA_STALE_MS } from '../metrics.js';
import { readQuotaLabelAliases, quotaRowLabelWithAlias } from './quota-labels.js';

const MAX_FETCH_FUTURE_SKEW_MS = 30_000;

function isStaleFetchedAt(fetchedAt, now) {
  return fetchedAt === null || fetchedAt > now + MAX_FETCH_FUTURE_SKEW_MS || now - fetchedAt > QUOTA_STALE_MS;
}

function ownAlias(aliases, id) {
  if (!aliases || typeof aliases !== 'object' || !Object.prototype.hasOwnProperty.call(aliases, id)) return '';
  return typeof aliases[id] === 'string' ? aliases[id] : '';
}

export function createChannelQuota({ panel, t, renderQuotaAccounts, updateBalanceAccounts, updateBalance, getLabelAliases }) {
  const readAliases = typeof getLabelAliases === 'function' ? getLabelAliases : () => readQuotaLabelAliases();
  let secondaryAccounts = [];
  let oauthAccounts = [];

  function getSecondaryAccounts() {
    return secondaryAccounts;
  }

  function getOAuthAccounts() {
    return oauthAccounts;
  }

  function finiteOrNull(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function accountMainRow(prefix, aliases, now) {
    const fetchedAt = finiteOrNull(panel.quotaWindowFetchedAt?.[prefix]) ?? finiteOrNull(panel.quotaFetchedAt);
    return {
      id: 'kimi-current',
      label: quotaRowLabelWithAlias('kimi-current', t('主'), aliases),
      pct: panel.lastQuotaPct[prefix],
      resetMs: panel.quotaResetAt[prefix],
      fetchedAt,
      stale: isStaleFetchedAt(fetchedAt, now)
    };
  }

  function secondaryRow(a, pctKey, resetKey, now, aliases) {
    const fetchedAt = finiteOrNull(a.fetchedAt);
    return {
      id: a.id,
      label: quotaRowLabelWithAlias(a.id, a.label, aliases),
      pct: a[pctKey] ?? null,
      resetMs: a[resetKey] ?? null,
      needsReauth: a.needsReauth === true,
      fetchedAt,
      stale: a.needsReauth === true || isStaleFetchedAt(fetchedAt, now)
    };
  }

  function renderCombined() {
    if (!secondaryAccounts.length) {
      renderQuotaAccounts('5h', []);
      renderQuotaAccounts('week', []);
      renderQuotaAccounts('month', []);
      updateBalanceAccounts([]);
      updateBalance();
      return;
    }
    const now = Date.now();
    const aliases = readAliases() || {};
    renderQuotaAccounts('5h', [
      accountMainRow('5h', aliases, now),
      ...secondaryAccounts.map((a) => secondaryRow(a, 'pct5h', 'reset5hMs', now, aliases))
    ]);
    renderQuotaAccounts('week', [
      accountMainRow('week', aliases, now),
      ...secondaryAccounts.map((a) => secondaryRow(a, 'pctWeek', 'resetWeekMs', now, aliases))
    ]);
    renderQuotaAccounts('month', [
      accountMainRow('month', aliases, now),
      ...secondaryAccounts.map((a) => secondaryRow(a, 'pctMonth', 'resetMonthMs', now, aliases))
    ]);
    updateBalanceAccounts([
      { id: 'kimi-current', label: quotaRowLabelWithAlias('kimi-current', t('主'), aliases), wallet: panel.lastWallet },
      ...secondaryAccounts.map((a) => ({ id: a.id, label: quotaRowLabelWithAlias(a.id, a.label, aliases), wallet: a.wallet }))
    ]);
  }

  function getLabelTargets() {
    const aliases = readAliases() || {};
    return [
      { id: 'kimi-current', defaultLabel: t('主'), alias: ownAlias(aliases, 'kimi-current') },
      ...secondaryAccounts.map((a) => ({ id: a.id, defaultLabel: a.label, alias: ownAlias(aliases, a.id) }))
    ];
  }

  function push(msg) {
    const list = Array.isArray(msg?.accounts) ? msg.accounts : [];
    secondaryAccounts = list.filter((a) => a && typeof a.id === 'string' && typeof a.label === 'string');
    if (Array.isArray(msg?.oauthAccounts)) {
      oauthAccounts = msg.oauthAccounts.filter((a) => a && typeof a.id === 'string' && typeof a.label === 'string');
    }
    renderCombined();
  }

  function onMainQuotaUpdated() {
    if (secondaryAccounts.length) renderCombined();
  }

  return { getSecondaryAccounts, getOAuthAccounts, getLabelTargets, push, renderCombined, onMainQuotaUpdated, accountMainRow };
}
