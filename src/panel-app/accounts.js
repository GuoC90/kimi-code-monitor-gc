/**
 * 桌面端副 Kimi 账号（一主多副）：管理视图（额度行显示别名内联编辑 + OAuth 只读列表 + 账单日设置）
 *
 * 为什么不直接在这里拉额度：api.kimi.com 的额度接口不下发 CORS 头（预检 404），
 * 桌面客户端渲染进程（app://）的 fetch 会被同源策略拦截——副账号的授权、
 * token 刷新与额度拉取全部在 Node 侧工具里（patch/accounts.mjs，无同源限制），
 * 额度快照写回 desktop-dist/kcm/quota-accounts.js，由 loader 轮询经 bridge 的
 * quotaAccounts 消息送达。本文件负责：
 *
 * - 管理视图（额度模块 ≡ 菜单「Kimi 账号 · 账号管理…」打开）：
 *   顶部「额度行显示名」内联编辑本机显示别名（改 5h/week/month 渠道行标签，不改渠道配置）；
 *   下方列出 OAuth 账号记录 oauthAccounts（只读，不占额度区行）、
 *   添加/移除的命令指引（复制即用）、旧版本地授权的迁移提示
 * - 账单日设置——消耗量模块「账期」范围的锚点（与扩展 popup 同存储键
 *   kimiBillingAnchorDay，经 shims 的 chrome.storage.local 落 localStorage）
 * - 跨窗口同步：原生 storage 事件（他窗改账单日本窗跟随重绘）
 */

import { BILLING_ANCHOR_STORAGE_KEY } from '../metrics.js';
import { panel } from '../content/panel-state.js';
import { renderChart } from '../content/render.js';
import { t } from '../i18n.js';
import { getOAuthAccounts, getQuotaLabelTargets, refreshQuotaChannels } from './bridge.js';
import { QUOTA_LABEL_ALIASES_KEY, writeQuotaLabelAlias } from './quota-labels.js';

// 旧版（v3.5.2.2~3.5.2.5）面板内授权的存储键：其 token 因接口跨域限制已无可用
// 通路，检测到即提示用新工具重新添加，然后清掉
const LEGACY_ACCOUNTS_KEY = 'kcm.kimiAccounts';
// 添加账号的命令（install.mjs 已把工具落到 ~/.kimi-code/kcm/）
const ADD_COMMAND = 'bash ~/.kimi-code/kcm/accounts.sh add';

let viewEl = null;
let listEl = null;

/* ---------- shims 存储直读（与 handlePetStorageChanged 同款约定） ---------- */

function readJSON(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}


/* ---------- 管理视图 ---------- */

function ensureView() {
  if (viewEl) return viewEl;
  const widget = document.getElementById('ksb-widget');
  if (!widget) return null;
  viewEl = document.createElement('div');
  viewEl.id = 'ksb-accounts';
  viewEl.hidden = true;
  // 视图内的点击/长按不外溢：不触发卡片的编辑模式长按与整卡点击
  viewEl.addEventListener('pointerdown', (event) => event.stopPropagation());
  viewEl.addEventListener('click', (event) => {
    event.stopPropagation();
    handleViewClick(event);
  });
  widget.appendChild(viewEl);
  return viewEl;
}

function accountRow(account) {
  const row = document.createElement('div');
  row.className = 'ksb-account-row';
  const name = document.createElement('span');
  name.className = 'ksb-account-label';
  name.textContent = account.label || t('账号');
  row.append(name);
  if (account.needsReauth) {
    const state = document.createElement('span');
    state.className = 'ksb-account-state';
    state.textContent = t('需重新授权');
    row.append(state);
  }
  return row;
}

function renderAccountsView() {
  if (!viewEl || viewEl.hidden) return;
  const accounts = getOAuthAccounts();

  const parts = [];
  // 头部
  parts.push(`<div class="ksb-accounts-head"><span class="ksb-accounts-title">${t('Kimi 账号')}</span><span class="ksb-accounts-close" role="button" title="${t('收起')}">×</span></div>`);
  parts.push(`<div class="ksb-accounts-guide">${t('额度区的多行跟随客户端里的 Kimi 模型渠道自动增减（同一账号自动合并）。下方列表仅为命令行授权的独立 OAuth 账号记录，不单独占用额度区行。')}</div>`);
  parts.push('<div class="ksb-accounts-list"></div>');
  // 命令指引
  parts.push(`<div class="ksb-accounts-guide">${t('OAuth 账号记录由本机命令行工具维护（接口跨域限制页面不能直连）：')}</div>`);
  parts.push(`<div class="ksb-accounts-cmd-row"><code class="ksb-accounts-cmd">${ADD_COMMAND}</code><span class="ksb-menu-opt" data-act="copy-add">${t('复制')}</span></div>`);
  parts.push(`<div class="ksb-accounts-guide">${t('按提示在浏览器完成授权即可，重复执行 add 可再添加一个副账号；移除或改名用 remove / rename 子命令（list 查看序号）。')}</div>`);
  // 旧版迁移提示
  const legacy = readJSON(LEGACY_ACCOUNTS_KEY, []);
  if (Array.isArray(legacy) && legacy.length) {
    parts.push(`<div class="ksb-accounts-guide ksb-accounts-legacy">${t('检测到旧版面板内授权的账号：因接口跨域限制已停用，请用上方命令重新添加。')}</div>`);
  }
  // 账单日（账期统计锚点）
  parts.push(`<div class="ksb-accounts-billing"><span class="ksb-accounts-billing-label">${t('账单日')}</span><input type="number" class="ksb-accounts-billing-input" min="1" max="31" step="1" placeholder="1–31" aria-label="${t('账单日')}"></div>`);
  viewEl.innerHTML = parts.join('');
  renderChannelAliasSection();

  listEl = viewEl.querySelector('.ksb-accounts-list');
  if (!accounts.length) {
    const empty = document.createElement('div');
    empty.className = 'ksb-accounts-empty';
    empty.textContent = t('尚未添加副账号');
    listEl.append(empty);
  } else {
    for (const account of accounts) listEl.append(accountRow(account));
  }
  const input = viewEl.querySelector('.ksb-accounts-billing-input');
  input.value = panel.billingAnchorDay ?? '';
  input.addEventListener('change', () => saveBillingAnchor(input));
}

function renderChannelAliasSection() {
  if (!viewEl) return;
  const head = viewEl.querySelector('.ksb-accounts-head');
  const section = document.createElement('div');
  section.className = 'ksb-channel-alias-section';

  const title = document.createElement('div');
  title.className = 'ksb-channel-alias-title';
  title.textContent = t('额度行显示名');
  const guide = document.createElement('div');
  guide.className = 'ksb-accounts-guide';
  guide.textContent = t('改 5h / 本月 额度行显示的短名（仅本机面板显示，不改客户端渠道配置）；留空恢复默认名。');

  const list = document.createElement('div');
  list.className = 'ksb-channel-alias-list';
  for (const target of getQuotaLabelTargets()) {
    const row = document.createElement('div');
    row.className = 'ksb-channel-alias-row';
    row.dataset.rowId = target.id;

    const origin = document.createElement('span');
    origin.className = 'ksb-channel-alias-origin';
    origin.textContent = target.defaultLabel;
    origin.title = `${t('默认名')}：${target.defaultLabel}`;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ksb-channel-alias-input';
    input.maxLength = 24;
    input.dataset.rowId = target.id;
    input.placeholder = target.defaultLabel;
    input.value = target.alias || '';
    input.setAttribute('aria-label', `${t('额度行显示名')} · ${target.defaultLabel}`);

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ksb-channel-alias-reset';
    resetBtn.textContent = t('恢复');
    resetBtn.dataset.act = 'reset-alias';
    resetBtn.dataset.rowId = target.id;
    resetBtn.hidden = !target.alias;

    input.addEventListener('change', () => {
      const next = writeQuotaLabelAlias(window.localStorage, row.dataset.rowId, input.value);
      const saved = Object.prototype.hasOwnProperty.call(next, row.dataset.rowId) ? next[row.dataset.rowId] : '';
      input.value = saved;
      resetBtn.hidden = !saved;
      refreshQuotaChannels();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        input.blur();
      }
      e.stopPropagation();
    });

    row.append(origin, input, resetBtn);
    list.append(row);
  }

  section.append(title, guide, list);
  if (head?.nextSibling) viewEl.insertBefore(section, head.nextSibling);
  else viewEl.prepend(section);
}

function handleViewClick(event) {
  if (event.target.closest('.ksb-accounts-close')) {
    viewEl.hidden = true;
    return;
  }
  const actEl = event.target.closest('[data-act]');
  if (!actEl) return;
  if (actEl.dataset.act === 'reset-alias') {
    writeQuotaLabelAlias(window.localStorage, actEl.dataset.rowId || '', '');
    refreshQuotaChannels();
    renderAccountsView();
    return;
  }
  if (actEl.dataset.act === 'copy-add') {
    navigator.clipboard?.writeText(ADD_COMMAND).catch(() => {});
    actEl.textContent = t('已复制');
    setTimeout(() => {
      if (actEl.isConnected) actEl.textContent = t('复制');
    }, 1500);
  }
}

export function openAccountsManager() {
  if (!ensureView()) return;
  viewEl.hidden = false;
  renderAccountsView();
}

// 额度行内「需重新授权」小字（render.js buildQuotaAccountRow 构建）的点击入口：
// 捕获阶段委托在 widget 上，先于 mini 区域整面点击（toggleMini）拦下，
// 点开账号管理视图查看重新授权命令
function installQuotaRowReauthHook() {
  const widget = document.getElementById('ksb-widget');
  if (!widget) return;
  widget.addEventListener('click', (event) => {
    if (!event.target.closest?.('.ksb-quota-row-reauth')) return;
    event.stopPropagation();
    openAccountsManager();
  }, true);
}

/* ---------- 账单日设置（消耗量模块「账期」范围的锚点） ---------- */

// 校验口径与 popup（usage.js）完全一致：1–31 整数，空/非法清除
function readAnchorDay(value) {
  const day = Math.floor(Number(value));
  return Number.isFinite(day) && day >= 1 && day <= 31 ? day : null;
}

async function loadBillingAnchor() {
  try {
    const stored = await chrome.storage.local.get(BILLING_ANCHOR_STORAGE_KEY);
    if (accountsDisposed) return;
    panel.billingAnchorDay = readAnchorDay(stored[BILLING_ANCHOR_STORAGE_KEY]);
  } catch {
    if (accountsDisposed) return;
    panel.billingAnchorDay = null;
  }
  renderChart();
}

function saveBillingAnchor(input) {
  const day = readAnchorDay(input.value);
  panel.billingAnchorDay = day;
  // 与扩展 popup 写同一键（shims 原样透传），content.js 的 onChanged 在桌面端
  // 是 noop，本窗直接跟进重绘；空值删键（与 popup 口径一致）
  const write = day == null
    ? chrome.storage.local.remove(BILLING_ANCHOR_STORAGE_KEY)
    : chrome.storage.local.set({ [BILLING_ANCHOR_STORAGE_KEY]: day });
  Promise.resolve(write).catch(() => {});
  renderChart();
}

// 他窗改动经 storage 事件同步（与 pets.js 的跨窗同步同款机制）
function handleStorageSync(event) {
  if (event.key === QUOTA_LABEL_ALIASES_KEY) {
    refreshQuotaChannels();
    return;
  }
  if (event.key !== BILLING_ANCHOR_STORAGE_KEY) return;
  const day = readAnchorDay(readJSON(BILLING_ANCHOR_STORAGE_KEY, null));
  panel.billingAnchorDay = day;
  const input = viewEl?.querySelector('.ksb-accounts-billing-input');
  if (input && document.activeElement !== input) input.value = day ?? '';
  renderChart();
}

/* ---------- 装配入口（panel-app.js 调用） ---------- */

let accountsDisposed = false;

export function disposeAccountsDomain() {
  accountsDisposed = true;
  window.removeEventListener('storage', handleStorageSync);
  try { viewEl?.remove?.(); } catch { /* 忽略 */ }
  viewEl = null;
}

export async function initAccountsDomain() {
  if (accountsDisposed) return;
  ensureView();
  await loadBillingAnchor();
  if (accountsDisposed) return;
  window.addEventListener('storage', handleStorageSync);
  installQuotaRowReauthHook();
}


