/**
 * 独立面板页入口（桌面补丁注入模式专用）
 *
 * 由补丁 loader 注入 Kimi Code 桌面端页面（desktop-dist/index.html 的
 * script 标签）：不注入自己的页面、不碰 chrome.* 真实 API（shims 兜底）、
 * 数据由 direct.js 直连同机 kap-server（WS 事件流 + REST 轮询 + 外部账户
 * 直连抓取）与 loader 的落盘快照（usage-daily / wallet），经
 * window.__kcm.push 进入渲染层。
 * 面板本体（widget-structure）、渲染（render）、状态（panel-state）、
 * 宠物（pet-panel）、i18n 与 content.js 完全共用，样式用 content.css 原样引用。
 *
 * 装配顺序：shims（chrome.* 替代）→ push 总线（bridge.js）→ 共享模块 →
 * 挂载 widget → 读配置 → 总线就绪 → 直连启动 → 就绪事件。
 * 新手引导 / 会话快照 / WS 连接管理不搬（连接与游标在 direct.js 侧）。
 */

import './panel-app/shims.js';
import { installBridge, markBridgeReady, getSessionId, installStatusTicker, disposeBridge } from './panel-app/bridge.js';
import { startDirectMode, pollQuotaNow, stopDirectMode } from './panel-app/direct.js';
import { initAccountsDomain, openAccountsManager, disposeAccountsDomain } from './panel-app/accounts.js';
import { initPetsDomain, openPetsManager, fetchActivePetAsset, disposePetsDomain } from './panel-app/pets.js';
import {
  applyWidgetConfig,
  initWidgetStructure,
  loadWidgetConfig,
  mountWidget,
  renderWidgetStructure,
  cancelLongPress,
  clearDrag,
  exitEditMode,
  isEditing,
  CONFIG_STORAGE_KEY
} from './content/widget-structure.js';
import { initRender, renderAll, disposeRender } from './content/render.js';
import { defaultDesktopPanelWidgetConfig } from './metrics.js';
import { initPet, petUpdateStatus, panelPetLoadConfig, roamPetSetStatus, disposePet } from './content/pet-panel.js';
import { panel, resetMetrics } from './content/panel-state.js';
import { initCacheHint, disposeCacheHint } from './content/cache-hint.js';
import { syncLocaleFromPage } from './i18n.js';
import { mountUsageCenterEntry, openUsageCenterOverlay } from './usage-center/entry.js';
import { disposeUsageDaily } from './content/usage-daily.js';
import { UC_ENTRY_BUTTON_ID, UC_OVERLAY_ROOT_ID } from './usage-center/contracts.js';

// 独立面板标记：渲染层据此切换状态短词（扩展里对应位置显示「需连接」）
panel.standaloneMode = true;
let panelDisposed = Boolean(globalThis.__kcmOfficialDisabled);
let ucEntryInstance = null;

// 面板页首次启动默认布局与 v7 恢复迁移共用同一构建函数（原生独立模块自由组合）
const PANEL_WIDGET_CONFIG = defaultDesktopPanelWidgetConfig();

/* ---------- 装配（官方开关禁用下迟到执行不挂载） ---------- */

if (!panelDisposed) {
  initWidgetStructure({
    isDisposed: () => panelDisposed,
    // 标题行点击：本地数值与折线样本清空重计（额度/统计由 direct.js 轮询与
    // loader 快照在下一周期自动补齐，无需额外请求）
    manualRefresh: () => {
      resetMetrics();
      panel.sessionSamples.length = 0;
      panel.turnDurations.length = 0;
      renderAll();
    },
    // 余额口径的刷新小图标：让 loader 立刻重读一次 wallet.js 快照；
    // direct.js 提供的活余额未到位或快照更新时由它兜底
    refreshBalance: () => globalThis.__kcmRefreshWallet?.(),
    // 授权 / 额度 / 外部账户的数据都由 direct.js 直连提供，这里只留空桩
    // （widget-structure 与扩展共用，注入模式无对应动作）
    beginOAuth: () => {},
    fetchQuota: () => {},
    fetchExternalProviders: () => {},
    // 额度模块 ≡ 菜单的「账号管理…」入口：打开 accounts.js 的账号管理小视图
    openAccountsManager: () => openAccountsManager(),
    openUsageCenter: () => openUsageCenterOverlay(),
    // 宠物模块 ≡ 菜单的「面板宠物…」入口：打开 pets.js 的宠物配置小视图
    openPetsManager: () => openPetsManager(),
    // 无「连接本地 CLI」目录授权动作：锁位由 widget-structure 改述为统计积累中
    cliLockAccumulate: true
  });

  initPet({
    isDisposed: () => panelDisposed,
    getSessionId,
    // 素材直读通道：页面与 IndexedDB 素材库同源（app://），不走 background 中转
    fetchActivePetAsset
  });

  initRender({
    isDisposed: () => panelDisposed,
    petUpdateStatus,
    // 额度行到点补拉：某行 resetMs 过时触发 kap 主额度补拉
    onQuotaReset: () => pollQuotaNow(),
    roamPetSetStatus
  });

  installBridge();

  // 宿主挂载：注入器（loader）提供挂载点（aside.side > .col 里 side-footer 之前）；
  // 挂载点缺失时退化为页面级浮动面板（jsdom 测试走这条）
  const host = document.createElement('div');
  host.id = 'ksb-panel-host';
  if (typeof globalThis.__kcmMountInto === 'function') {
    globalThis.__kcmMountInto(host);
  } else {
    document.body.appendChild(host);
  }
  mountWidget(host);
  // 缓存提醒：桌面端专属（事件时间来自 bridge，种子来自 direct 的会话快照）
  initCacheHint();
  window.addEventListener('pagehide', disposeCacheHint, { once: true });
}

// 语言跟随 kimi-locale；loader 的看门狗每秒调用，变化时只重建面板结构。
// 缺省时保持 i18n 模块默认的中文，不跟系统语言走
window.__kcmSyncLocale = () => {
  if (panelDisposed) return;
  try {
    if (localStorage.getItem('kimi-locale') && syncLocaleFromPage()) renderWidgetStructure();
  } catch (error) {
    // localStorage 不可用时保持当前语言
  }
};
if (!panelDisposed) window.__kcmSyncLocale();

function removeKcmDomAndStyles() {
  const ids = ['ksb-panel-host', UC_ENTRY_BUTTON_ID, UC_OVERLAY_ROOT_ID, 'kcm-data-status', 'kcm-panel-css'];
  for (const id of ids) {
    try { document.getElementById(id)?.remove(); } catch (error) { /* 忽略 */ }
  }
  const selectors = ['[data-kcm-uc-owner]', '.kcm-uc-modal-backdrop', '.kcm-uc-inline-bar', 'style[data-kcm-uc-widget]', 'style[data-kcm-uc-page]'];
  for (const sel of selectors) {
    try { document.querySelectorAll(sel).forEach((el) => el.remove()); } catch (error) { /* 忽略 */ }
  }
  document.documentElement.classList.remove('ksb-sidebar-tidy');
  document.body?.classList.remove('ksb-sidebar-tidy');
  panel.els = null;
}

window.__kcmTeardownAll = () => {
  const first = !panelDisposed;
  panelDisposed = true;
  if (first) {
    try { cancelLongPress(); clearDrag(); if (isEditing()) exitEditMode(); } catch (error) { /* 忽略 */ }
    try { ucEntryInstance?.teardown?.(); } catch (error) { /* 忽略 */ }
    ucEntryInstance = null;
    try { disposeBridge(); } catch (error) { /* 忽略 */ }
    try { disposeAccountsDomain(); } catch (error) { /* 忽略 */ }
    try { disposePetsDomain(); } catch (error) { /* 忽略 */ }
    try { disposeCacheHint(); } catch (error) { /* 忽略 */ }
    try { disposePet(); } catch (error) { /* 忽略 */ }
    try { disposeRender(); } catch (error) { /* 忽略 */ }
    try { disposeUsageDaily(); } catch (error) { /* 忽略 */ }
    try { stopDirectMode(); } catch (error) { /* 忽略 */ }
  }
  removeKcmDomAndStyles();
  return true;
};

async function bootstrap() {
  if (panelDisposed || globalThis.__kcmOfficialDisabled) { panelDisposed = true; return; }
  try {
    const stored = await chrome.storage.local.get(CONFIG_STORAGE_KEY);
    if (stored[CONFIG_STORAGE_KEY] == null) {
      await chrome.storage.local.set({ [CONFIG_STORAGE_KEY]: PANEL_WIDGET_CONFIG }).catch(() => {
        // 存储不可用时仅本次会话生效，不影响渲染
      });
    }
    await loadWidgetConfig();
  } catch (error) {
    console.warn('[Kimi Status] 面板配置加载失败', error);
    applyWidgetConfig(PANEL_WIDGET_CONFIG);
  }
  if (panelDisposed) return;
  markBridgeReady();
  // 状态文案 ticker：锁位句子 + 渲染层短词的数据源
  installStatusTicker();
  // 副 Kimi 账号域：读 localStorage 里的已授权账号并启动 60s 额度轮询；
  // 无账号时完全静默（单账号渲染路径不受影响）
  try {
    await initAccountsDomain();
  } catch (error) {
    console.warn('[Kimi Status] 账号域初始化失败', error);
  }
  if (panelDisposed) return;
  // 面板宠物：读开关/大小/当前素材（无素材回退 Rive 蓝球）并装配管理视图
  // 与跨窗口 storage 同步；失败不拖垮面板（宠物是装饰域）
  try {
    await panelPetLoadConfig();
    if (panelDisposed) return;
    initPetsDomain();
  } catch (error) {
    console.warn('[Kimi Status] 面板宠物初始化失败', error);
  }
  if (panelDisposed) return;
  // 直连同机 kap-server（WS 事件流 + REST 轮询）。直连启动失败不拖垮面板：
  // 就绪信号必须照常派发（loader 靠它补推数据）
  try {
    startDirectMode();
  } catch (error) {
    console.error('[Kimi Status] 直连模式启动失败', error);
  }
  if (panelDisposed) return;
  // loader 的就绪信号：补推直连启动前到达的 usage-daily / wallet 快照
  window.dispatchEvent(new Event('kcm:panel-ready'));
  // 用量与额度中心薄挂载（自管生命周期，异常不影响原面板）
  try {
    ucEntryInstance = mountUsageCenterEntry();
  } catch (error) {
    console.warn('[Kimi Status] 用量与额度中心挂载失败', error);
  }
}

bootstrap();
