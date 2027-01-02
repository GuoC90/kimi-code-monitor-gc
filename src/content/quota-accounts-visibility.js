import { panel } from './panel-state.js';
import { t } from '../i18n.js';

export const QUOTA_ACCOUNTS_EXPANDED_STORAGE_KEY = 'kimi-statusbar.quota-accounts-expanded';

let toggleSeq = 0;

export function isQuotaAccountsExpanded() {
  return panel.quotaAccountsExpanded === true;
}

export function loadQuotaAccountsExpanded() {
  if (panel.quotaAccountsExpandedLoaded) return Promise.resolve(isQuotaAccountsExpanded());
  panel.quotaAccountsExpandedLoaded = true;
  const storage = globalThis.chrome?.storage?.local;
  if (!storage || typeof storage.get !== 'function') return Promise.resolve(isQuotaAccountsExpanded());
  const seqAtStart = toggleSeq;
  return Promise.resolve()
    .then(() => storage.get({ [QUOTA_ACCOUNTS_EXPANDED_STORAGE_KEY]: false }))
    .then((res) => {
      if (toggleSeq === seqAtStart) {
        panel.quotaAccountsExpanded = res?.[QUOTA_ACCOUNTS_EXPANDED_STORAGE_KEY] === true;
      }
      syncQuotaAccountsVisibility();
    })
    .catch(() => {
      syncQuotaAccountsVisibility();
    });
}

export function toggleQuotaAccountsExpanded() {
  toggleSeq += 1;
  const next = !isQuotaAccountsExpanded();
  panel.quotaAccountsExpanded = next;
  panel.quotaAccountsExpandedLoaded = true;
  try {
    const storage = globalThis.chrome?.storage?.local;
    if (storage && typeof storage.set === 'function') {
      Promise.resolve(storage.set({ [QUOTA_ACCOUNTS_EXPANDED_STORAGE_KEY]: next })).catch(() => {});
    }
  } catch {
    // 存储不可用时仅本次会话内存生效
  }
  syncQuotaAccountsVisibility();
  return next;
}

export function syncQuotaAccountsVisibility(scope = panel.els?.widget) {
  if (panel.standaloneMode !== true || !scope?.querySelectorAll) return;
  if (!panel.quotaAccountsExpandedLoaded) void loadQuotaAccountsExpanded();

  const expanded = isQuotaAccountsExpanded();
  const actionText = expanded ? t('收起账号列表') : t('展开全部账号');
  const activeId = panel.activeQuotaChannelId != null && panel.activeQuotaChannelId !== ''
    ? String(panel.activeQuotaChannelId)
    : '';

  for (const container of scope.querySelectorAll('.ksb-quota-rows')) {
    const head = container.parentElement?.querySelector?.('.ksb-quota-multihead');
    if (head) {
      const ariaExpanded = expanded ? 'true' : 'false';
      if (head.getAttribute('aria-expanded') !== ariaExpanded) head.setAttribute('aria-expanded', ariaExpanded);
      if (head.getAttribute('title') !== actionText) head.setAttribute('title', actionText);
      const labelText = head.querySelector('.ksb-quota-label')?.textContent || '';
      const ariaLabel = labelText ? `${labelText} · ${actionText}` : actionText;
      if (head.getAttribute('aria-label') !== ariaLabel) head.setAttribute('aria-label', ariaLabel);
    }

    const rows = Array.from(container.querySelectorAll('.ksb-quota-row'));
    let keep = null;
    if (!expanded && rows.length >= 2) {
      keep = activeId ? rows.find((row) => String(row.dataset?.qrowId || '') === activeId) || null : null;
      if (!keep) keep = rows.find((row) => String(row.dataset?.qrowId || '') === 'kimi-current') || null;
      if (!keep) keep = rows[0];
    }
    for (const row of rows) {
      const shouldHide = expanded || rows.length < 2 ? false : row !== keep;
      if (row.hidden !== shouldHide) row.hidden = shouldHide;
    }
  }
}
