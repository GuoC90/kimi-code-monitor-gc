/**
 * 额度行显示别名（本机面板标签覆盖）：存 localStorage JSON 映射，不改客户端渠道配置与 OAuth 存档。
 * 纯函数、storage 可注入；读写全容错，拒绝原型污染键。
 */

export const QUOTA_LABEL_ALIASES_KEY = 'kcm.quotaLabelAliases';
export const QUOTA_LABEL_MAX_LEN = 24;

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_ROW_ID_LEN = 80;

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function isValidRowId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_ROW_ID_LEN && !BLOCKED_KEYS.has(id);
}

function cleanAliasText(value) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, QUOTA_LABEL_MAX_LEN).trim();
}

export function readQuotaLabelAliases(storage = defaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') return {};
  let raw = null;
  try {
    const text = storage.getItem(QUOTA_LABEL_ALIASES_KEY);
    if (!text) return {};
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!isValidRowId(k)) continue;
    const cleaned = cleanAliasText(v);
    if (cleaned) out[k] = cleaned;
  }
  return out;
}

export function writeQuotaLabelAlias(storage = defaultStorage(), rowId, rawLabel) {
  const current = readQuotaLabelAliases(storage);
  if (!isValidRowId(rowId)) return current;
  const next = { ...current };
  const cleaned = cleanAliasText(rawLabel);
  if (cleaned) next[rowId] = cleaned;
  else delete next[rowId];
  try {
    storage?.setItem?.(QUOTA_LABEL_ALIASES_KEY, JSON.stringify(next));
  } catch { /* localStorage 满或不可写时本次内存返回仍生效 */ }
  return next;
}

export function quotaRowLabelWithAlias(rowId, defaultLabel, aliases) {
  if (!isValidRowId(rowId) || !aliases || typeof aliases !== 'object') return defaultLabel;
  if (!Object.prototype.hasOwnProperty.call(aliases, rowId)) return defaultLabel;
  const alias = cleanAliasText(aliases[rowId]);
  return alias || defaultLabel;
}
