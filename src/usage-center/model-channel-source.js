/**
 * 官方模型下拉框精确渠道 alias 纯函数解析（只读 DOM data-row-key / aria-checked，不改宿主状态）。
 * data-row-key 实测契约：provider:<完整alias> / recent:<完整alias> / search:<完整alias>；
 * action:* 与 option:* 为下拉功能行，不属于模型选择。
 */
import { SELECTORS } from './contracts.js';

export const MODEL_ROW_PREFIXES = Object.freeze(['provider:', 'recent:', 'search:']);

const OPEN_CHECK_PRIORITY = Object.freeze(['provider:', 'recent:']);

export function aliasFromDropdownRowKey(rowKey) {
  if (typeof rowKey !== 'string' || !rowKey) return '';
  for (const prefix of MODEL_ROW_PREFIXES) {
    if (rowKey.startsWith(prefix)) {
      const rest = rowKey.slice(prefix.length);
      return rest.length ? rest : '';
    }
  }
  return '';
}

export function isValidChannelAlias(alias, knownAliases) {
  if (typeof alias !== 'string' || !alias || /[\u0000-\u001f\u007f]/.test(alias)) return false;
  const slash = alias.indexOf('/');
  if (slash <= 0 || slash === alias.length - 1) return false;
  if (Array.isArray(knownAliases) && knownAliases.length > 0) return knownAliases.includes(alias);
  return true;
}

export function readOpenDropdownAlias(doc, { isKnown } = {}) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return '';
  const rows = Array.from(doc.querySelectorAll(SELECTORS.modelDropdownChecked) || []);
  const check = typeof isKnown === 'function' ? isKnown : () => true;
  for (const prefix of OPEN_CHECK_PRIORITY) {
    for (const row of rows) {
      const key = row?.getAttribute?.('data-row-key');
      if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
      const alias = aliasFromDropdownRowKey(key);
      if (alias && check(alias)) return alias;
    }
  }
  return '';
}
