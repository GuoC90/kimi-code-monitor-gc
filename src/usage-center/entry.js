/**
 * 用量与额度中心装配入口（桌面补丁 panel-app 上下文薄挂载）。
 *
 * - 左栏入口按钮按官方 left-entry 视觉（单色 currentColor SVG、宿主 CSS 变量、点击 toggle 进出）。
 * - 覆盖层看板全量轮询只在覆盖层打开时运行；桌面左下「今日概览」卡复用现有 2s housekeepingTick
 *   驱动可见时每 60s 一次的增量刷新（启动 ≥4s 首扫、跨午夜补扫），零新增定时器。
 * - 三件套 tail 当前焦点会话 main/wire.jsonl，后台循环随开关与空闲/不可见状态收敛。
 */

import { UC_ENTRY_BUTTON_ID, UC_OVERLAY_ROOT_ID, UC_SETTINGS_KEY, normalizeUcSettings, SELECTORS } from './contracts.js';
import { getMessages } from './messages.js';
import { createSessionWidgets, loadUcSettings } from './session-widgets.js';
import { ensureWidgetStyles } from './widget-styles.js';
import { usageDayKey } from '../metrics.js';
import { getLocale as getKcmLocale } from '../i18n.js';
import { parseNativeRingUsage } from './format.js';
import { groupModelsForDisplay } from './pricing.js';
import { panel as widgetPanel } from '../content/panel-state.js';
import { syncQuotaAccountsVisibility } from '../content/quota-accounts-visibility.js';
import { computeTodayOverview, resolveTodayOverviewSnapshot } from './today-summary.js';
import { matchQuotaRowExact } from './reminder.js';
import { aliasFromDropdownRowKey, isValidChannelAlias, readOpenDropdownAlias } from './model-channel-source.js';
import { extractTailHandoffFacts, computeTurnVerificationSignal, MAX_EXTRACT_BYTES, DEEP_HANDOFF_MAX_BYTES } from './handoff-draft.js';
import { normalizeHandoffEvidence, parseHeadText, parseGitDirFile, resolvePosixPath, findHashInPackedRefs } from './handoff-card.js';
import { createCacheProbeController, loadCacheProfiles } from './cache-probe.js';
import { createCacheProbeTransport } from '../panel-app/cache-probe-http.js';

let activeOpenOverlay = null;

export function openUsageCenterOverlay(section = null) {
  if (typeof activeOpenOverlay !== 'function') return false;
  activeOpenOverlay(section);
  return true;
}

export function sessionNavPath(sid) {
  const s = String(sid || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(s)) return null;
  return `/sessions/${encodeURIComponent(s)}`;
}

const HOUSEKEEPING_DEFAULT_MS = 2_000;

function sameSid(a, b) {
  const left = String(a || '').replace(/^session_/, '');
  const right = String(b || '').replace(/^session_/, '');
  return Boolean(left && right && left === right);
}

function isEditableTarget(target) {
  if (!target || !target.tagName) return false;
  const tag = String(target.tagName).toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable === true;
}

function shiftDayKey(dayKey, deltaDays) {
  const d = new Date(`${dayKey}T12:00:00`);
  d.setDate(d.getDate() + deltaDays);
  return usageDayKey(d);
}

function computeRangeMergeOptions(rangeState) {
  const todayKey = usageDayKey(new Date());
  if (rangeState.type === 'all') {
    return { fromDay: null, toDay: null, prevFromDay: null, prevToDay: null, todayKey };
  }
  if (rangeState.type === 'custom') {
    return {
      fromDay: rangeState.fromDay,
      toDay: rangeState.toDay,
      prevFromDay: rangeState.prevFromDay,
      prevToDay: rangeState.prevToDay,
      todayKey
    };
  }
  const days = rangeState.type === '30d' ? 30 : 7;
  const fromDay = shiftDayKey(todayKey, -(days - 1));
  return {
    fromDay,
    toDay: todayKey,
    prevFromDay: shiftDayKey(fromDay, -days),
    prevToDay: shiftDayKey(fromDay, -1),
    todayKey
  };
}

function normalizeRangeState(next) {
  if (!next || typeof next !== 'object') return { type: '7d' };
  if (next.type === '7d' || next.type === '30d' || next.type === 'all') return { type: next.type };
  if (next.type === 'custom') {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    let fromDay = typeof next.fromDay === 'string' && re.test(next.fromDay) ? next.fromDay : '';
    let toDay = typeof next.toDay === 'string' && re.test(next.toDay) ? next.toDay : '';
    if (!fromDay || !toDay) return { type: '7d' };
    if (fromDay > toDay) [fromDay, toDay] = [toDay, fromDay];
    const span = Math.max(1, Math.round((Date.parse(`${toDay}T00:00:00`) - Date.parse(`${fromDay}T00:00:00`)) / 86_400_000) + 1);
    return {
      type: 'custom',
      fromDay,
      toDay,
      prevFromDay: shiftDayKey(fromDay, -span),
      prevToDay: shiftDayKey(fromDay, -1)
    };
  }
  return { type: '7d' };
}

const ENTRY_CSS = `
.kcm-uc-side-entry {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: var(--sb-gap, var(--space-2, 8px));
  width: 100%;
  min-width: 0;
  background: transparent;
  color: var(--color-text, rgba(0,0,0,0.9));
  font-family: var(--font-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: var(--text-sm, 13px);
  font-weight: var(--weight-medium, 500);
  line-height: var(--leading-tight, 1.25);
  cursor: pointer;
  text-align: left;
  padding: 8px calc(var(--sb-pad-x, 16px) - var(--sb-inset, 8px));
  border: none;
  border-radius: var(--radius-sm, 6px);
}
.kcm-uc-side-entry:hover { background: var(--sb-hover, var(--color-hover, rgba(0,0,0,0.04))); }
.kcm-uc-side-entry:focus-visible { outline: none; box-shadow: var(--p-focus-ring, 0 0 0 3px rgba(26,136,255,0.25)); }
.kcm-uc-side-entry.is-open { background: var(--sb-selected, var(--color-selected, rgba(0,0,0,0.06))); color: var(--color-text, rgba(0,0,0,0.9)); }
.kcm-uc-side-entry svg { flex: none; }
.kcm-uc-side-entry-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#kcm-uc-overlay {
  position: fixed; top: 0; right: 0; bottom: 0;
  z-index: var(--kpi-overlay-z, 1200);
  background: var(--color-bg, #ffffff);
  color: var(--color-text, rgba(0,0,0,0.88));
  display: flex; flex-direction: column;
  min-height: 0; overflow: hidden; box-sizing: border-box;
  border-left: var(--p-hairline, 0.5px) solid var(--color-line, rgba(0,0,0,0.12));
  -webkit-app-region: no-drag;
}
#kcm-uc-overlay .kcm-uc-overlay-loading { padding: 32px; font-size: var(--text-sm, 13px); color: var(--color-text-muted, rgba(0,0,0,0.6)); }
`;

export function mountUsageCenterEntry(options = {}) {
  const doc = options.doc || globalThis.document;
  const win = options.windowObj || doc?.defaultView || globalThis.window || globalThis;
  if (!doc) return createNoopInstance();

  const existing = win.__kcmUsageCenterEntry;
  if (existing && typeof existing.getStats === 'function' && !existing.getStats().destroyed) {
    return existing;
  }

  const timers = options.timers || {
    setTimeout: win.setTimeout ? win.setTimeout.bind(win) : setTimeout,
    clearTimeout: win.clearTimeout ? win.clearTimeout.bind(win) : clearTimeout,
    setInterval: win.setInterval ? win.setInterval.bind(win) : setInterval,
    clearInterval: win.clearInterval ? win.clearInterval.bind(win) : clearInterval
  };
  const getLocaleFn = options.getLocale || (() => getKcmLocale() || 'zh');
  const locale = () => String(getLocaleFn() || 'zh');
  const m = () => getMessages(locale());
  const intervalMs = Number.isFinite(options.housekeepingMs) ? options.housekeepingMs : HOUSEKEEPING_DEFAULT_MS;
  const liveTailDebounceMs = Number.isFinite(options.liveTailDebounceMs) ? Math.max(0, options.liveTailDebounceMs) : 400;
  const contextFetchDebounceMs = Number.isFinite(options.contextFetchDebounceMs) ? Math.max(0, options.contextFetchDebounceMs) : 800;
  const liveMinRefreshMs = Number.isFinite(options.liveMinRefreshMs) ? Math.max(0, options.liveMinRefreshMs) : 700;
  const factories = options.factories || {};

  let destroyed = false;
  let overlayOpen = false;
  let overlayEl = null;
  let openedPathname = '';
  let overlaySessionAtOpen = '';
  let view = null;
  let viewGen = 0;
  const storageRef = options.storage || safeStorage(win);
  let currentSettings = loadUcSettings(storageRef);
  let cacheProbe = null;
  let cacheProfilesCache = loadCacheProfiles(storageRef);
  let lastProbeTickAt = 0;
  let rangeState = { type: '7d' };
  let trendDays = 7;
  let entryButton = null;
  let entryStyleEl = null;
  let firstDashboardOpen = true;
  let entryTailLoopRunning = false;
  let dashboardLoopRunning = false;
  let syncTimer = null;
  let overlayReadyPromise = Promise.resolve();

  const oneShotTimers = new Set();
  const intervalTimers = new Set();
  const cwdCache = Object.create(null);
  const cwdInflight = new Map();
  let lastAutoBalanceFetchAt = 0;
  let nativeContext = null;
  let nativeContextSid = '';
  let nativeContextAt = 0;
  let ringSampleAt = 0;
  let lastRingLabelForSample = '';
  let contextSeq = 0;
  const contextFetches = new Map();
  const contextFetchAtByKey = new Map();
  let tailLiveTimer = null;
  let contextFetchTimer = null;
  let domModelOverride = null;
  let lastDomModelLabel = '';
  let composerModelPick = null;
  let lastDropdownOpen = false;
  let lastOpenCheckedAlias = '';
  let defaultModelRefreshInFlight = false;
  let lastDefaultModelRefreshAt = 0;
  let compactionPhase = 'idle';
  let lastFocusedSid = '';

  let bridgeFeed = options.bridgeFeed || null;
  let controller = options.controller || null;
  let widgets = options.widgets || null;
  let store = factories.store || options.store || null;
  let source = factories.source || options.source || null;
  let depsPromise = null;
  let bridgeUnsubscribe = null;

  function trackTimeout(fn, ms) {
    const id = timers.setTimeout(() => {
      oneShotTimers.delete(id);
      if (!destroyed) fn();
    }, ms);
    oneShotTimers.add(id);
    return id;
  }

  function clearTrackedTimeout(id) {
    if (id === null || id === undefined) return;
    timers.clearTimeout(id);
    oneShotTimers.delete(id);
  }

  function trackInterval(fn, ms) {
    const id = timers.setInterval(fn, ms);
    intervalTimers.add(id);
    return id;
  }

  function ensureEntryStyles() {
    if (entryStyleEl?.isConnected) return;
    entryStyleEl = doc.createElement('style');
    entryStyleEl.setAttribute('data-kcm-uc-entry', '1');
    entryStyleEl.textContent = ENTRY_CSS;
    (doc.head || doc.documentElement).appendChild(entryStyleEl);
  }

  function ensurePageStylesLoaded() {
    if (factories.ensurePageStyles) {
      factories.ensurePageStyles(doc);
      return Promise.resolve();
    }
    return import('./page-styles.js').then((mod) => mod.ensurePageStyles(doc)).catch(() => {});
  }

  function mountSidebarButton() {
    if (destroyed) return null;
    const current = doc.getElementById(UC_ENTRY_BUTTON_ID);
    if (current && current.isConnected) {
      entryButton = current;
      return entryButton;
    }
    ensureEntryStyles();
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.id = UC_ENTRY_BUTTON_ID;
    btn.className = 'side-entry kcm-uc-side-entry';
    btn.setAttribute('aria-pressed', String(overlayOpen));
    btn.title = m()['entry.title'];
    btn.setAttribute('aria-label', m()['entry.label']);

    const NS = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(NS, 'svg');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ['M2.5 13.5h11', 'M4.5 13.5V8.5', 'M8 13.5V4', 'M11.5 13.5V6.5']) {
      const path = doc.createElementNS(NS, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    }
    const label = doc.createElement('span');
    label.className = 'kcm-uc-side-entry-label';
    label.textContent = m()['entry.label'];
    btn.append(svg, label);

    btn.addEventListener('click', (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      toggleOverlay();
    });

    const searchBtn = doc.querySelector(`${SELECTORS.sidebarRoot} button.search, ${SELECTORS.sidebarActions} button.search`);
    if (searchBtn?.parentNode) {
      searchBtn.parentNode.insertBefore(btn, searchBtn.nextSibling);
    } else {
      const actions = doc.querySelector(SELECTORS.sidebarActions);
      const footer = doc.querySelector(`${SELECTORS.sidebarRoot} .side-footer`);
      if (actions) actions.appendChild(btn);
      else if (footer?.parentNode) footer.parentNode.insertBefore(btn, footer);
      else return null;
    }
    entryButton = btn;
    syncEntryButtonState();
    return entryButton;
  }

  function syncEntryButtonState() {
    const btn = doc.getElementById(UC_ENTRY_BUTTON_ID);
    if (!btn) return;
    btn.classList.toggle('is-open', overlayOpen);
    btn.setAttribute('aria-pressed', String(overlayOpen));
    const text = m()['entry.label'];
    const label = btn.querySelector('.kcm-uc-side-entry-label');
    if (label && label.textContent !== text) label.textContent = text;
    if (btn.title !== m()['entry.title']) btn.title = m()['entry.title'];
    if (btn.getAttribute('aria-label') !== text) btn.setAttribute('aria-label', text);
  }

  function dispatchStateEvent() {
    try {
      const CE = win.CustomEvent || globalThis.CustomEvent;
      if (typeof CE === 'function' && typeof win.dispatchEvent === 'function') {
        win.dispatchEvent(new CE('kcm-uc:state', { detail: { open: overlayOpen } }));
      }
    } catch { /* 事件广播失败不影响功能 */ }
  }

  function computeSidebarRight() {
    const side = doc.querySelector(SELECTORS.sidebarRoot);
    if (side && typeof side.getBoundingClientRect === 'function') {
      const r = side.getBoundingClientRect();
      if (r && Number.isFinite(r.right) && r.right > 0) return Math.round(r.right);
    }
    return 248;
  }

  function updateOverlayGeometry() {
    if (!overlayEl || !overlayOpen) return;
    overlayEl.style.left = `${computeSidebarRight()}px`;
  }

  function onDocClickWhileOpen(event) {
    if (!overlayOpen || destroyed) return;
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest(`#${UC_ENTRY_BUTTON_ID}`)) return;
    if (target.closest('#ksb-panel-host')) return;
    if (target.closest(SELECTORS.sidebarRoot)) closeOverlay('sidebar-nav');
  }

  function onResize() {
    updateOverlayGeometry();
  }

  function focusablesInOverlay() {
    if (!overlayEl?.querySelectorAll) return [];
    return [...overlayEl.querySelectorAll('button, input, select, textarea, summary, [tabindex]')]
      .filter((el) => {
        if (el.disabled || el.getAttribute('aria-hidden') === 'true' || el.getAttribute('tabindex') === '-1') return false;
        if (el.hidden || el.closest?.('[hidden]')) return false;
        try {
          const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
          if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
        } catch { /* 忽略计算样式不可用 */ }
        return true;
      });
  }

  function onKeydown(event) {
    if (!overlayOpen || destroyed) return;
    if (event.key === 'Tab' && !view?.isSettingsOpen?.()) {
      const list = focusablesInOverlay();
      if (!list.length) {
        event.preventDefault?.();
        overlayEl.focus?.({ preventScroll: true });
        return;
      }
      const active = doc.activeElement;
      const first = list[0];
      const last = list[list.length - 1];
      if (!overlayEl.contains(active)) {
        event.preventDefault?.();
        try { (event.shiftKey ? last : first).focus(); } catch { /* 忽略 */ }
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault?.();
        try { last.focus(); } catch { /* 忽略 */ }
      } else if (!event.shiftKey && active === last) {
        event.preventDefault?.();
        try { first.focus(); } catch { /* 忽略 */ }
      }
      return;
    }
    if (event.key !== 'Escape') return;
    if (view?.isSettingsOpen?.()) return;
    if (view?.isLayoutEditing?.()) return;
    if (isEditableTarget(event.target)) return;
    event.preventDefault?.();
    closeOverlay('esc');
  }

  function onCacheProbeWake() {
    if (destroyed || doc.hidden === true) return;
    try { void Promise.resolve(ensureCacheProbe().tick()).catch(() => {}); } catch { /* 忽略 */ }
  }

  function onStorage(event) {
    if (destroyed || !event || event.key !== UC_SETTINGS_KEY) return;
    currentSettings = loadUcSettings(options.storage || safeStorage(win));
    syncWidgets();
  }

  function ensureRuntimeDeps() {
    if (depsPromise) return depsPromise;
    const cleanupPartial = () => {
      try { widgets?.dispose?.(); } catch { /* 忽略 */ }
      try { controller?.destroy?.(); } catch { /* 忽略 */ }
    };
    const run = (async () => {
      if (destroyed) return false;
      if (!bridgeFeed) {
        const bfMod = await import('./bridge-feed.js');
        if (destroyed) return false;
        bridgeFeed = bfMod.createBridgeFeed();
      }
      if (destroyed) {
        try { bridgeFeed?.dispose?.(); } catch { /* 忽略 */ }
        return false;
      }
      attachBridgeFeed();

      if (!store) {
        if (factories.createStore) store = factories.createStore();
        else {
          const lsMod = await import('./ledger-store.js');
          if (destroyed) return false;
          store = lsMod.createLedgerStore();
        }
      }
      if (destroyed) return false;
      if (!source) {
        if (factories.createSource) source = factories.createSource();
        else {
          const ksMod = await import('./kap-source.js');
          if (destroyed) return false;
          const baseUrl = globalThis.__kcmKapOrigin || '';
          source = ksMod.createKapUsageSource({ baseUrl });
        }
      }
      if (destroyed) return false;
      if (!controller) {
        if (factories.createController) controller = factories.createController({ source, store, onChange });
        else {
          const cMod = await import('./controller.js');
          if (destroyed) return false;
          controller = cMod.createUsageCenterController({
            source, store, isVisible: () => !doc.hidden, onChange
          });
        }
      }
      if (destroyed) {
        try { controller?.destroy?.(); } catch { /* 忽略 */ }
        return false;
      }
      if (!widgets) {
        const getCwd = () => currentCwdForSession(bridgeFeed?.getFocusedSessionId?.() || '');
        if (factories.createWidgets) {
          widgets = factories.createWidgets({ doc, initialSettings: currentSettings, getCwd });
        } else {
          widgets = createSessionWidgets({
            doc,
            getLocale: () => locale(),
            initialSettings: currentSettings,
            onOpenDashboard: (section) => openOverlay(section),
            onRefreshQuota: () => refreshQuotaManual(),
            onRefreshBalance: () => refreshBalanceManual(),
            getCwd
          });
        }
      }
      if (destroyed) {
        cleanupPartial();
        return false;
      }
      await ensurePageStylesLoaded();
      if (destroyed) {
        cleanupPartial();
        return false;
      }
      if (controller?.init) await controller.init();
      if (destroyed) {
        cleanupPartial();
        return false;
      }
      return true;
    })();
    const tracked = run.catch((err) => {
      if (depsPromise === tracked) depsPromise = null;
      throw err;
    });
    depsPromise = tracked;
    return tracked;
  }

  function attachBridgeFeed() {
    if (destroyed || bridgeUnsubscribe || !bridgeFeed || typeof bridgeFeed.subscribe !== 'function') return;
    bridgeUnsubscribe = bridgeFeed.subscribe(onFeedEvent);
  }

  function handleFocusChange(nextSid) {
    const sid = nextSid || '';
    const changed = sid !== lastFocusedSid && !(sameSid(sid, lastFocusedSid) && Boolean(sid) === Boolean(lastFocusedSid));
    lastFocusedSid = sid;
    if (!changed) return false;
    nativeContext = null;
    nativeContextSid = '';
    nativeContextAt = 0;
    ringSampleAt = 0;
    lastRingLabelForSample = '';
    domModelOverride = null;
    lastDomModelLabel = '';
    composerModelPick = null;
    lastOpenCheckedAlias = '';
    lastDropdownOpen = false;
    compactionPhase = 'idle';
    contextSeq += 1;
    for (const [key, entry] of contextFetches) {
      if (key !== String(sid).replace(/^session_/, '')) {
        try { entry.ctrl?.abort(); } catch { /* 忽略 */ }
      }
    }
    controller?.setActiveSession?.(sid);
    return true;
  }

  function fetchNativeContextNow(sid, force = false) {
    if (destroyed || !sid || typeof source?.readContextSummary !== 'function') return Promise.resolve(null);
    const key = String(sid).replace(/^session_/, '');
    const existing = contextFetches.get(key);
    if (existing && !existing.ctrl.signal?.aborted) return existing.promise;

    const nowMs = Date.now();
    const lastAt = contextFetchAtByKey.get(key) || 0;
    if (!force && nowMs - lastAt < liveMinRefreshMs) return Promise.resolve(null);
    contextFetchAtByKey.set(key, nowMs);

    const mySeq = ++contextSeq;
    const ControllerCtor = win.AbortController || globalThis.AbortController;
    const ctrl = ControllerCtor ? new ControllerCtor() : { signal: {}, abort() {} };
    const record = { ctrl, promise: null };
    record.promise = (async () => {
      try {
        const data = await source.readContextSummary(sid, ctrl.signal);
        if (destroyed || ctrl.signal?.aborted || mySeq !== contextSeq) return null;
        if (sameSid(bridgeFeed?.getFocusedSessionId?.() || '', sid) && data?.tokens) {
          nativeContext = data;
          nativeContextSid = sid;
          nativeContextAt = Date.now();
        }
        return data || null;
      } catch {
        return null;
      } finally {
        if (contextFetches.get(key) === record) contextFetches.delete(key);
      }
    })();
    contextFetches.set(key, record);
    return record.promise;
  }

  function scheduleLiveRefresh(sid, debounceOverride = null) {
    if (destroyed || !controller) return;
    const targetSid = sid || bridgeFeed?.getFocusedSessionId?.() || '';
    if (!targetSid) return;
    if (tailLiveTimer !== null) clearTrackedTimeout(tailLiveTimer);
    tailLiveTimer = trackTimeout(() => {
      tailLiveTimer = null;
      if (destroyed) return;
      if (sameSid(targetSid, bridgeFeed?.getFocusedSessionId?.() || '')) {
        Promise.resolve(controller.refreshActiveSession?.(targetSid))
          .then(() => { if (!destroyed) syncWidgets(); })
          .catch(() => {});
      }
    }, debounceOverride !== null ? debounceOverride : liveTailDebounceMs);

    if (typeof source?.readContextSummary !== 'function') return;
    if (contextFetchTimer !== null) clearTrackedTimeout(contextFetchTimer);
    const runContextFetch = () => {
      contextFetchTimer = null;
      if (destroyed) return;
      const focusNow = bridgeFeed?.getFocusedSessionId?.() || targetSid;
      const focusKey = String(focusNow).replace(/^session_/, '');
      const wait = Math.max(0, liveMinRefreshMs - (Date.now() - (contextFetchAtByKey.get(focusKey) || 0)));
      if (wait > 20) {
        contextFetchTimer = trackTimeout(runContextFetch, wait);
        return;
      }
      fetchNativeContextNow(focusNow, false).then(() => {
        if (!destroyed) syncWidgets();
      }).catch(() => {});
    };
    contextFetchTimer = trackTimeout(runContextFetch, contextFetchDebounceMs);
  }

  function onFeedEvent(ev) {
    if (destroyed || !ev) return;
    if (ev.kind === 'quota') {
      syncWidgets();
      scheduleViewRefresh();
      return;
    }
    if (ev.kind === 'session') {
      const sid = bridgeFeed.getFocusedSessionId();
      handleFocusChange(sid);
      controller?.setActiveSession?.(sid);
      if (overlayOpen && sid !== overlaySessionAtOpen) closeOverlay('session-switch');
      syncWidgets();
      scheduleLiveRefresh(sid, 60);
      return;
    }
    const isActivity = ev.kind === 'activity'
      || ev.kind === 'turn.ended' || ev.kind === 'turn.step.completed' || ev.kind === 'turn.started' || ev.kind === 'turn.completed';
    if (isActivity) {
      const focusedSid = bridgeFeed.getFocusedSessionId() || '';
      const targetSid = ev.sessionId || focusedSid;
      const belongsToFocused = !ev.sessionId || !focusedSid || sameSid(targetSid, focusedSid);
      if (controller?.notifyActivity && targetSid) controller.notifyActivity(targetSid, ev.eventType || ev.kind);

      if (belongsToFocused && (!ev.agentId || ev.agentId === 'main')) {
        if (ev.eventType === 'full_compaction.begin' || ev.compacting === true) compactionPhase = 'compacting';
        else if (ev.eventType === 'full_compaction.complete' || ev.eventType === 'context.apply_compaction') {
          compactionPhase = ev.hasPendingCompaction === true ? 'queued' : 'idle';
        } else if (ev.compacting === false || ev.hasPendingCompaction !== undefined) {
          if (ev.hasPendingCompaction === true) compactionPhase = 'queued';
          else if (ev.compacting === false || compactionPhase === 'queued') compactionPhase = 'idle';
        }
        if (ev.eventType === 'config.update' && ev.modelAlias) {
          domModelOverride = { alias: ev.modelAlias, since: Date.now(), source: 'config' };
        }
      }
      syncWidgets();
      if (sameSid(targetSid, focusedSid) || !ev.sessionId) scheduleLiveRefresh(focusedSid);
    }
  }

  const todayMountAt = Date.now();
  let todayDayKey = usageDayKey(new Date(todayMountAt));
  let todayDataReady = false;
  let todayRefreshInFlight = false;
  let todayInitialAttemptAt = 0;
  let lastTodayRefreshAt = todayMountAt;
  let todayMidnightPending = false;
  let todayLastSig = '';

  function syncTodayOverview() {
    if (destroyed || !controller) return;
    const o = resolveTodayOverviewSnapshot(computeTodayOverview(controller, Date.now(), !todayDataReady), widgetPanel.todayOverview);
    const sig = JSON.stringify([
      o.dayKey, o.loading, o.totalTokens, o.newTokens, o.uncachedInput,
      o.cacheRead, o.cacheWrite, o.output, o.dsCostNano, o.dsCalls
    ]);
    if (sig === todayLastSig) return;
    todayLastSig = sig;
    widgetPanel.todayOverview = o;
    widgetPanel.todayOverviewListener?.();
  }

  function isCompletedTodaySnapshot(snap) {
    if (!snap || (snap.status !== 'ready' && snap.status !== 'partial')) return false;
    const at = Number(snap.lastRefreshAt);
    return Number.isFinite(at) && at > 0 && usageDayKey(new Date(at)) === todayDayKey;
  }

  function launchTodayRefresh(isInitial) {
    const now = Date.now();
    lastTodayRefreshAt = now;
    if (isInitial || !todayDataReady) todayInitialAttemptAt = now;
    todayRefreshInFlight = true;
    void Promise.resolve(controller.refreshDashboard({ discoverNew: true, force: false }))
      .then((snap) => {
        todayRefreshInFlight = false;
        if (destroyed) return;
        if (isCompletedTodaySnapshot(snap)) todayDataReady = true;
        syncTodayOverview();
      })
      .catch(() => {
        todayRefreshInFlight = false;
        if (destroyed) return;
        syncTodayOverview();
      });
  }

  function syncTodayFreshness() {
    if (destroyed || !controller) return;
    const now = Date.now();
    const dayKeyNow = usageDayKey(new Date(now));
    if (dayKeyNow !== todayDayKey) {
      todayDayKey = dayKeyNow;
      todayDataReady = false;
      todayMidnightPending = true;
      syncTodayOverview();
    }
    const canRun = doc.visibilityState !== 'hidden'
      && controller.getSnapshot().status !== 'loading'
      && !todayRefreshInFlight;
    if (todayMidnightPending && canRun) {
      todayMidnightPending = false;
      launchTodayRefresh(false);
      return;
    }
    if (!canRun) return;
    if (!todayDataReady) {
      if (now - todayMountAt >= 4_000 && now - todayInitialAttemptAt >= 10_000) launchTodayRefresh(true);
    } else if (now - lastTodayRefreshAt >= 60_000) {
      launchTodayRefresh(false);
    }
  }

  function onChange(snapshot) {
    if (destroyed) return;
    scheduleViewRefresh();
    if (snapshot && snapshot.status !== 'loading') {
      if (isCompletedTodaySnapshot(snapshot)) todayDataReady = true;
      syncWidgets();
      syncTodayOverview();
    }
  }

  function scheduleViewRefresh() {
    if (destroyed || syncTimer !== null) return;
    syncTimer = trackTimeout(() => {
      syncTimer = null;
      refreshViewModelNow();
    }, 120);
  }

  function resolveCurrentModelAlias(forChannel = false) {
    const sid = bridgeFeed?.getFocusedSessionId?.() || '';
    const mainSummary = sid && controller ? controller.getMainSummaryForSession(sid) : null;
    const ctx = mainSummary?.context || {};
    const wireAlias = ctx.lastModelAlias || '';
    const wireAliasAt = Number(ctx.lastModelAliasAt) || 0;
    const domLabel = doc.querySelector(SELECTORS.modelPillLabel)?.textContent?.trim() || '';
    const domMappedAlias = (domLabel && typeof controller?.findAliasByModelLabel === 'function')
      ? controller.findAliasByModelLabel(domLabel) : '';
    const fallbackAlias = bridgeFeed?.getMainModelAlias?.() || '';
    if (forChannel) {
      // 渠道高亮不采用 DOM 显示名猜测覆盖（跨渠道同名会把 kimi-code 误盖真实渠道）；
      // 只信显式 config.update 覆盖或 wire 真实模型记录，缺失时才用 DOM 映射兜底
      const configOverride = domModelOverride?.source === 'config' && domModelOverride.since > wireAliasAt
        ? domModelOverride.alias
        : '';
      return configOverride || wireAlias || domMappedAlias || fallbackAlias || '';
    }
    return (domModelOverride?.alias && domModelOverride.since > wireAliasAt)
      ? domModelOverride.alias
      : (wireAlias || domMappedAlias || fallbackAlias || '');
  }

  function channelRouteInfo() {
    const pathname = String(win.location?.pathname || '');
    const hash = String(win.location?.hash || '');
    return { routeKey: `${pathname}${hash}`, isSessionRoute: pathname.includes('/sessions/') || hash.includes('/sessions/') };
  }

  function isKnownChannelAlias(alias) {
    const known = controller?.listModelAliases?.();
    return isValidChannelAlias(alias, Array.isArray(known) ? known : null);
  }

  function defaultChannelModel() {
    const dm = controller?.getDefaultModel?.() || '';
    return isKnownChannelAlias(dm) ? dm : '';
  }

  function resolveChannelModelAlias(mainSummary = null) {
    const { routeKey, isSessionRoute } = channelRouteInfo();
    const currentDropdownEl = doc.querySelector(SELECTORS.modelDropdownList);
    const openAlias = readOpenDropdownAlias(doc, { isKnown: isKnownChannelAlias });

    if (composerModelPick) {
      if (
        composerModelPick.routeKey !== routeKey
        || (composerModelPick.dropdownEl && currentDropdownEl && currentDropdownEl !== composerModelPick.dropdownEl)
        || !isKnownChannelAlias(composerModelPick.alias)
      ) {
        composerModelPick = null;
      } else if (openAlias === composerModelPick.alias) {
        composerModelPick.domConfirmed = true;
      } else if (openAlias && (composerModelPick.domConfirmed || openAlias !== composerModelPick.priorOpenAlias)) {
        composerModelPick = null;
      }
    }

    const openFresh = Boolean(openAlias && (!composerModelPick || composerModelPick.domConfirmed));
    if (!isSessionRoute) {
      if (openFresh) return openAlias;
      if (composerModelPick) return composerModelPick.alias;
      return defaultChannelModel();
    }

    const summary = mainSummary || (controller && bridgeFeed?.getFocusedSessionId?.()
      ? controller.getMainSummaryForSession(bridgeFeed.getFocusedSessionId())
      : null);
    const ctx = summary?.context || {};
    const wireAlias = ctx.lastModelAlias || '';
    const wireAliasAt = Number(ctx.lastModelAliasAt) || 0;
    const pickFresh = composerModelPick && composerModelPick.since > wireAliasAt;
    const configOverride = domModelOverride?.source === 'config' && domModelOverride.since > wireAliasAt
      ? domModelOverride.alias
      : '';
    return (openFresh ? openAlias : '') || (pickFresh ? composerModelPick.alias : '')
      || configOverride || wireAlias || defaultChannelModel() || '';
  }

  function refreshDefaultModelSoon(force = false, minGapMs = 3_000) {
    if (destroyed || typeof controller?.reloadRouteMaps !== 'function') return;
    const nowMs = Date.now();
    if (!force && nowMs - lastDefaultModelRefreshAt < minGapMs) return;
    if (defaultModelRefreshInFlight) return;
    lastDefaultModelRefreshAt = nowMs;
    defaultModelRefreshInFlight = true;
    Promise.resolve(controller.reloadRouteMaps())
      .catch(() => {})
      .then(() => {
        defaultModelRefreshInFlight = false;
        if (!destroyed) syncWidgets();
      });
  }

  function onModelDropdownClick(ev) {
    if (destroyed) return;
    const row = ev?.target?.closest?.(SELECTORS.modelDropdownOption);
    if (!row) return;
    const alias = aliasFromDropdownRowKey(row.getAttribute('data-row-key'));
    if (!isKnownChannelAlias(alias)) return;
    const priorOpenAlias = readOpenDropdownAlias(doc, { isKnown: isKnownChannelAlias });
    const dropdownEl = row.closest?.(SELECTORS.modelDropdownList) || doc.querySelector(SELECTORS.modelDropdownList) || null;
    // 官方下拉根组件带 @click.stop，本监听挂 document 捕获阶段保证点击即达；只读不改事件流
    composerModelPick = {
      alias, since: Date.now(), routeKey: channelRouteInfo().routeKey, domConfirmed: false, priorOpenAlias, dropdownEl
    };
    syncWidgets();
    trackTimeout(() => { refreshDefaultModelSoon(true); }, 600);
  }

  function syncWidgets() {
    if (destroyed || !widgets || !bridgeFeed) return;
    const sid = bridgeFeed.getFocusedSessionId() || '';
    if (sid !== lastFocusedSid) handleFocusChange(sid);
    lastFocusedSid = sid;
    if (sid && source?.readSessionCwd) loadSessionCwdOnce(sid);
    const mainSummary = sid && controller ? controller.getMainSummaryForSession(sid) : null;
    if (widgetPanel.cacheHint) {
      const lastPromptAt = Number(mainSummary?.context?.lastTurnPromptAt) || 0;
      const lastEndedAt = Number(mainSummary?.sessionMain?.lastEndedAt) || 0;
      widgetPanel.cacheHint.turnOpen = Boolean(widgetPanel.petTurnActive || (lastPromptAt > 0 && lastPromptAt > lastEndedAt));
    }
    const alias = resolveCurrentModelAlias();
    const modelKind = alias
      ? (typeof controller?.getModelKind === 'function'
        ? controller.getModelKind(alias)
        : (/deepseek/i.test(alias) ? 'priced' : 'subscription'))
      : 'subscription';
    const channelAlias = resolveChannelModelAlias(mainSummary);
    const channelKind = channelAlias
      ? (typeof controller?.getModelKind === 'function'
        ? controller.getModelKind(channelAlias)
        : (/deepseek/i.test(channelAlias) ? 'priced' : 'subscription'))
      : 'subscription';
    const modelMaxContextSize = controller && alias ? controller.getMaxContextSize(alias) : null;
    const boundChannel = channelKind === 'subscription'
      ? matchQuotaRowExact(bridgeFeed.getSharedQuotaSnapshot?.()?.kimiRows, channelAlias)
      : null;
    const nextChannelId = boundChannel ? String(boundChannel.id || '') : '';
    const prevChannelId = widgetPanel.activeQuotaChannelId;
    widgetPanel.activeQuotaChannelId = nextChannelId;
    const qroot = widgetPanel.els?.widget;
    if (qroot?.querySelectorAll) {
      for (const rowEl of qroot.querySelectorAll('.ksb-quota-row')) {
        const shouldActive = Boolean(nextChannelId) && rowEl.dataset?.qrowId === nextChannelId;
        if (rowEl.classList.contains('ksb-quota-row-active') !== shouldActive) {
          rowEl.classList.toggle('ksb-quota-row-active', shouldActive);
        }
      }
      if (prevChannelId !== nextChannelId) syncQuotaAccountsVisibility(qroot);
    }
    const ringEl = doc.querySelector(SELECTORS.contextTrigger);
    const ringLabel = (ringEl && (ringEl.getAttribute('aria-label') || ringEl.getAttribute('title'))) || '';
    const liveRingUsage = ringLabel ? parseNativeRingUsage(ringLabel) : null;
    if (ringLabel !== lastRingLabelForSample) {
      lastRingLabelForSample = ringLabel;
      ringSampleAt = ringLabel ? Date.now() : 0;
    }
    const hasNative = Boolean(sid && nativeContext && sameSid(nativeContextSid, sid));
    widgets.update({
      sessionId: sid,
      settings: currentSettings,
      mainSummary,
      liveTurn: controller?.getMainLiveTurn?.(sid) || null,
      nativeContext: hasNative ? nativeContext : null,
      nativeSampleAt: hasNative ? nativeContextAt : 0,
      liveRingUsage,
      ringSampleAt: liveRingUsage ? ringSampleAt : 0,
      agentBusy: ['thinking', 'executing', 'subagent'].includes(widgetPanel.metrics?.agentStatus),
      getHandoffFacts: loadHandoffFactsForSession,
      loopControl: controller?.getLoopControl?.() || null,
      compactionPhase,
      sharedQuota: bridgeFeed.getSharedQuotaSnapshot(),
      quotaSamples: bridgeFeed.getQuotaSamples?.() || [],
      quotaSamplesByChannel: bridgeFeed.getQuotaSamplesByChannel?.() || null,
      currentModelAlias: alias,
      currentModelKind: modelKind,
      channelModelAlias: channelAlias,
      channelModelKind: channelKind,
      modelMaxContextSize,
      activationAt: controller?.getActivationAt?.() || 0,
      cacheProfiles: cacheProfilesCache,
      now: Date.now()
    });
  }

  function ensureCacheProbe() {
    if (cacheProbe) return cacheProbe;
    if (typeof factories.createCacheProbe === 'function') {
      cacheProbe = factories.createCacheProbe();
      return cacheProbe;
    }
    const transport = typeof factories.createCacheProbeTransport === 'function'
      ? factories.createCacheProbeTransport()
      : createCacheProbeTransport({ baseUrl: globalThis.__kcmKapOrigin || '' });
    cacheProbe = createCacheProbeController({
      transport,
      storage: storageRef,
      onChange: () => {
        cacheProfilesCache = loadCacheProfiles(storageRef);
        if (!destroyed) syncWidgets();
      }
    });
    return cacheProbe;
  }

  function resolveProbeModelId(alias) {
    const s = String(alias || '');
    const rawBase = String(controller?.getModelBaseId?.(s) || '');
    if (rawBase && !rawBase.includes('/')) return rawBase;
    return s.includes('/') ? s.slice(s.indexOf('/') + 1) : s;
  }

  function listNonSubscriptionModelsForProbe() {
    if (!controller) return [];
    const seen = new Set();
    const out = [];
    const candidates = [...(controller.listModelAliases?.() || [])];
    const current = resolveCurrentModelAlias();
    if (current) candidates.push(current);
    for (const alias of candidates) {
      const key = String(alias || '');
      if (!key || seen.has(key)) continue;
      if (controller.getModelKind?.(key) === 'subscription') continue;
      seen.add(key);
      out.push({ model: key, label: controller.getModelLabel?.(key) || key });
    }
    return out;
  }

  async function filterExistingHandoffFiles(facts, deep) {
    try {
      if (!facts || typeof source?.statWire !== 'function') return facts;
      const candidates = [];
      const seen = new Set();
      const rawPaths = [
        ...(Array.isArray(facts.codeFiles) ? facts.codeFiles : []),
        ...(Array.isArray(facts.editedFiles) ? facts.editedFiles : [])
      ];
      for (const p of rawPaths) {
        if (typeof p !== 'string' || seen.has(p)) continue;
        if (!p.startsWith('/') || p.startsWith('/tmp/') || p.startsWith('/private/tmp/')) continue;
        seen.add(p);
        candidates.push(p);
      }
      if (!candidates.length) return facts;
      const probeList = candidates.slice(0, deep ? 16 : 8);
      const headCtrl = typeof AbortController === 'function' ? new AbortController() : null;
      const headPromise = Promise.all(probeList.map((p) => Promise.resolve()
        .then(() => source.statWire(p, headCtrl?.signal))
        .then((r) => (r === null ? false : true))
        .catch(() => true)));
      let timer = null;
      const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), 250);
      });
      let results = null;
      try {
        results = await Promise.race([headPromise, timeoutPromise]);
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
      if (!results) {
        try { headCtrl?.abort(); } catch { /* 忽略 */ }
        return facts;
      }
      const missing = new Set();
      probeList.forEach((p, i) => {
        if (results[i] === false) missing.add(p);
      });
      if (!missing.size) return facts;
      const keep = (arr) => (Array.isArray(arr) ? arr.filter((p) => !missing.has(p)) : arr);
      return {
        ...facts,
        editedFiles: keep(facts.editedFiles),
        codeFiles: keep(facts.codeFiles),
        referenceDocs: keep(facts.referenceDocs)
      };
    } catch {
      return facts;
    }
  }

  async function enhanceLocalHandoffEvidence(facts, ctx = {}) {
    const baseEv = normalizeHandoffEvidence(facts && facts.handoffEvidence);
    const skippedEv = { ...baseEv, activePlan: null };
    const startedAtMs = Number(ctx.startedAtMs) || Date.now();
    const remainMs = Math.min(240, Math.floor(3300 - (Date.now() - startedAtMs)));
    const absPath = String(ctx.absPath || '');
    if (remainMs < 80 || ctx.outerSignal?.aborted || !absPath || typeof source?.readRange !== 'function') {
      return { ...facts, handoffEvidence: skippedEv };
    }

    const workEv = normalizeHandoffEvidence(baseEv);
    workEv.activePlan = baseEv.activePlan ? { ...baseEv.activePlan, existsChecked: false } : null;
    workEv.keyFiles = baseEv.keyFiles.map((k) => ({ ...k, existsChecked: false }));
    const enhCtrl = typeof AbortController === 'function' ? new AbortController() : null;
    const enhSignal = enhCtrl?.signal || undefined;
    const onOuterAbort = () => { try { enhCtrl?.abort(); } catch { /* 忽略 */ } };
    if (ctx.outerSignal && enhCtrl) {
      if (ctx.outerSignal.aborted) enhCtrl.abort();
      else ctx.outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }

    const tryRead = async (p, maxBytes) => {
      try {
        const st = await source.statWire(p, enhSignal);
        if (!st || !Number.isFinite(Number(st.size))) return null;
        const len = Math.min(Math.max(0, Math.floor(Number(st.size))), maxBytes);
        if (len === 0) return '';
        const bytes = await source.readRange(p, 0, len, enhSignal);
        if (!bytes) return null;
        if (bytes instanceof Uint8Array) return new TextDecoder().decode(bytes);
        if (bytes.buffer) return new TextDecoder().decode(new Uint8Array(bytes.buffer, bytes.byteOffset || 0, bytes.byteLength));
        return null;
      } catch {
        return null;
      }
    };

    const job = async () => {
      const statePath = absPath.replace(/\/agents\/[^/]+\/wire\.jsonl$/, '/state.json');
      const plansDir = absPath.replace(/\/wire\.jsonl$/, '/plans');
      if (statePath && statePath !== absPath) {
        const stTxt = await tryRead(statePath, 65536);
        if (stTxt) {
          try {
            const parsed = JSON.parse(stTxt);
            const cwdVal = String(parsed?.cwd || parsed?.data?.cwd || '').trim();
            if (/^(\/|[A-Za-z]:[\\/])/.test(cwdVal)) workEv.git.cwd = cwdVal;
          } catch { /* state.json 非 JSON 降级 */ }
        }
      }

      const planCands = [];
      if (workEv.activePlan?.planId) planCands.push(`${plansDir}/${workEv.activePlan.planId}.md`);
      if (workEv.activePlan?.path && workEv.activePlan.path.startsWith('/')) planCands.push(workEv.activePlan.path);
      for (const p of (Array.isArray(facts.referenceDocs) ? facts.referenceDocs : [])) {
        if (typeof p === 'string' && p.startsWith('/') && p.includes('/plans/') && p.endsWith('.md') && !p.startsWith('/tmp/')) planCands.push(p);
      }
      const uniqPlans = [...new Set(planCands)].slice(0, 5);
      if (uniqPlans.length) {
        const planHits = await Promise.all(uniqPlans.map(async (p) => {
          try { return (await source.statWire(p, enhSignal)) ? p : null; } catch { return null; }
        }));
        const foundPlan = planHits.find(Boolean) || null;
        workEv.activePlan = foundPlan
          ? { ...(workEv.activePlan || {}), path: foundPlan, planId: workEv.activePlan?.planId || '', toolCallId: workEv.activePlan?.toolCallId || '', time: workEv.activePlan?.time || 0, existsChecked: true }
          : null;
      } else {
        workEv.activePlan = null;
      }

      const kfHits = await Promise.all(workEv.keyFiles.map(async (kf) => {
        try { return (await source.statWire(kf.path, enhSignal)) ? { ...kf, existsChecked: true } : null; } catch { return null; }
      }));
      workEv.keyFiles = kfHits.filter(Boolean).slice(0, 3);

      const cwd = workEv.git.cwd;
      if (cwd) {
        workEv.git.root = cwd;
        let gitDir = '';
        let headTxt = await tryRead(`${cwd}/.git/HEAD`, 4096);
        if (headTxt !== null) {
          gitDir = `${cwd}/.git`;
        } else {
          const gf = await tryRead(`${cwd}/.git`, 4096);
          const gd = gf ? parseGitDirFile(gf) : null;
          if (gd) gitDir = resolvePosixPath(cwd, gd);
          if (gitDir) headTxt = await tryRead(`${gitDir}/HEAD`, 4096);
        }
        if (gitDir && headTxt !== null) {
          const parsed = parseHeadText(headTxt);
          if (parsed?.hash) {
            workEv.git.head = parsed.hash;
            workEv.git.headVerified = true;
          } else if (parsed?.ref) {
            workEv.git.branch = parsed.ref.startsWith('refs/heads/') ? parsed.ref.slice('refs/heads/'.length) : parsed.ref;
            const readRef = async (dir) => {
              const t = await tryRead(`${dir}/${parsed.ref}`, 4096);
              const v = t ? t.trim() : '';
              return /^[0-9a-f]{40,64}$/i.test(v) ? v.toLowerCase() : '';
            };
            const cdTxt = await tryRead(`${gitDir}/commondir`, 4096);
            const commonDir = cdTxt ? resolvePosixPath(gitDir, cdTxt.trim()) : '';
            let hash = await readRef(gitDir);
            if (!hash && commonDir) hash = await readRef(commonDir);
            if (!hash) {
              const pk = await tryRead(`${gitDir}/packed-refs`, 262144);
              if (pk) hash = findHashInPackedRefs(pk, parsed.ref);
            }
            if (!hash && commonDir) {
              const pk2 = await tryRead(`${commonDir}/packed-refs`, 262144);
              if (pk2) hash = findHashInPackedRefs(pk2, parsed.ref);
            }
            if (hash) {
              workEv.git.head = hash;
              workEv.git.headVerified = true;
            }
          }
        }
      }
      return normalizeHandoffEvidence(workEv);
    };

    let budgetTimer = null;
    try {
      const timeoutP = new Promise((resolve) => {
        budgetTimer = setTimeout(() => resolve(null), remainMs);
      });
      const done = await Promise.race([job().then((ev) => ({ ok: true, ev })).catch(() => ({ ok: false })), timeoutP.then(() => ({ ok: false }))]);
      return { ...facts, handoffEvidence: done && done.ok ? done.ev : skippedEv };
    } catch {
      return { ...facts, handoffEvidence: skippedEv };
    } finally {
      if (budgetTimer !== null) clearTimeout(budgetTimer);
      if (ctx.outerSignal && enhCtrl) {
        try { ctx.outerSignal.removeEventListener('abort', onOuterAbort); } catch { /* 忽略 */ }
      }
    }
  }

  async function loadHandoffFactsForSession(sessionId = '', options = {}) {
    const deep = Boolean(options && options.deep === true);
    const sid = String(sessionId || bridgeFeed?.getFocusedSessionId?.() || '');
    const emptyResult = (readFailed = true) => ({
      goal: '', initialGoal: '', unansweredLatestUser: '', constraints: [], decisions: [], doNotRepeat: [],
      editedFiles: [], referenceDocs: [], codeFiles: [], commands: [], assistantNotes: [], skippedBadLines: 0,
      openTodos: [], todoTotalCount: 0, hasTodoSnapshot: false,
      compactionSummary: '', compactionSummaryRaw: '', compactionAt: 0, compactionEventAt: 0,
      summarySections: { goal: '', done: '', next: '', todo: [] },
      lastVerifyFact: null, lastCodeEditAt: 0, lastTodoAt: 0, lastSubstantiveUserAt: 0,
      windowReachedHead: false, ledgerRuleLines: [], userRequirementLines: [],
      turnSummaries: [], skillsUsed: [], orientCommands: [],
      scanRangeText: '', wirePath: '', sessionTitle: '', verificationSignal: false, readFailed,
      handoffEvidence: normalizeHandoffEvidence(null)
    });
    if (!sid || !source
      || typeof source.resolveSessionWirePath !== 'function'
      || typeof source.statWire !== 'function'
      || typeof source.readRange !== 'function') return emptyResult(true);

    const startedAtMs = Date.now();
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const signal = ctrl?.signal;
    let timer = null;
    const timeoutMs = deep ? 3_000 : 2_200;
    const timeoutPromise = new Promise((resolve) => {
      timer = setTimeout(() => {
        try { ctrl?.abort(); } catch { /* 忽略 */ }
        resolve(null);
      }, timeoutMs);
    });

    const decodeRange = (bytes, startOffset) => {
      let from = 0;
      if (startOffset > 0) {
        const nl = bytes.indexOf(10);
        from = nl >= 0 ? nl + 1 : bytes.length;
      }
      return new TextDecoder().decode(bytes.subarray(from));
    };

    const work = (async () => {
      const desc = await source.resolveSessionWirePath(sid, 'main', signal);
      const absPath = desc && typeof desc === 'object' && typeof desc.path === 'string'
        ? desc.path
        : (typeof desc === 'string' ? desc : '');
      if (!absPath || !/^(?:\/|[A-Za-z]:)/.test(absPath)) return null;
      const st = await source.statWire(absPath, signal);
      if (!st || !Number.isFinite(Number(st.size)) || Number(st.size) < 0) return null;
      const size = Number(st.size);
      let facts = extractTailHandoffFacts('');
      let verificationSignal = false;
      let scanStart = size;
      if (size > 0) {
        if (!deep) {
          const start = Math.max(0, size - MAX_EXTRACT_BYTES);
          const bytes = await source.readRange(absPath, start, size, signal);
          if (!(bytes instanceof Uint8Array)) return null;
          const tailText = decodeRange(bytes, start);
          facts = extractTailHandoffFacts(tailText);
          verificationSignal = computeTurnVerificationSignal(tailText);
          scanStart = start;
        } else {
          const decoder = new TextDecoder();
          const concatBytes = (a, b) => {
            if (!a.length) return b;
            if (!b.length) return a;
            const out = new Uint8Array(a.length + b.length);
            out.set(a, 0);
            out.set(b, a.length);
            return out;
          };
          const hasCompactionAfterUserPrompt = (fullText) => {
            if (!fullText.includes('context.apply_compaction')) return false;
            let sawUserPrompt = false;
            for (const ln of fullText.split('\n')) {
              if (!ln || (!ln.includes('context.apply_compaction') && !ln.includes('turn.prompt'))) continue;
              let obj;
              try { obj = JSON.parse(ln); } catch { continue; }
              if (!obj || typeof obj !== 'object') continue;
              if (obj.type === 'turn.prompt') {
                const kind = obj.origin && typeof obj.origin === 'object' ? obj.origin.kind : undefined;
                if (kind === undefined || kind === null || kind === 'user') sawUserPrompt = true;
              } else if (obj.type === 'context.apply_compaction' && sawUserPrompt) {
                return true;
              }
            }
            return false;
          };
          let curStart = size;
          let carry = new Uint8Array(0);
          let text = '';
          for (let guard = 0; guard < 16; guard += 1) {
            const nextStart = Math.max(0, curStart - MAX_EXTRACT_BYTES);
            const bytes = await source.readRange(absPath, nextStart, curStart, signal);
            if (!(bytes instanceof Uint8Array)) return null;
            const merged = concatBytes(bytes, carry);
            const firstNl = merged.indexOf(10);
            carry = firstNl >= 0 ? merged.subarray(0, firstNl + 1) : merged;
            const from = nextStart > 0 ? (firstNl >= 0 ? firstNl + 1 : merged.length) : 0;
            const piece = from < merged.length ? decoder.decode(merged.subarray(from)) : '';
            text = piece + text;
            curStart = nextStart;
            if (hasCompactionAfterUserPrompt(text) || curStart <= 0 || (size - curStart) >= DEEP_HANDOFF_MAX_BYTES) break;
          }
          scanStart = curStart;
          facts = extractTailHandoffFacts(text);
          verificationSignal = computeTurnVerificationSignal(text);
        }
      }
      const mb = ((size - scanStart) / (1024 * 1024)).toFixed(1);
      const scanRangeText = scanStart > 0 ? `约末尾 ${mb} MB 至文件尾` : '全量日志（至文件头）';
      facts.scanRangeText = scanRangeText;
      let sessionTitle = (cwdCache[sid] && typeof cwdCache[sid].title === 'string') ? cwdCache[sid].title : '';
      if (!sessionTitle && typeof source.readSessionCwd === 'function') {
        try {
          const info = await source.readSessionCwd(sid, signal);
          if (info && typeof info.title === 'string') sessionTitle = info.title;
        } catch { /* 标题缺失不阻塞交接 */ }
      }
      return { facts, wirePath: absPath, sessionTitle, verificationSignal, windowReachedHead: scanStart === 0 };
    })().catch(() => null);

    try {
      const res = await Promise.race([work, timeoutPromise]);
      if (!res || signal?.aborted) return emptyResult(true);
      const prepared = { ...res.facts, windowReachedHead: res.windowReachedHead === true };
      const [filtered, enhFacts] = await Promise.all([
        filterExistingHandoffFiles(prepared, deep),
        enhanceLocalHandoffEvidence(prepared, { absPath: res.wirePath || '', startedAtMs, outerSignal: signal })
      ]);
      if (signal?.aborted) return emptyResult(true);
      const enhanced = { ...filtered, handoffEvidence: enhFacts.handoffEvidence };
      return { ...enhanced, wirePath: res.wirePath, sessionTitle: res.sessionTitle, verificationSignal: Boolean(res.verificationSignal), readFailed: false };
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  function widgetsNeedTail(settings = currentSettings) {
    return Boolean(settings.footerCostEnabled || settings.footerSubTokensEnabled || settings.reminderEnabled || settings.composerDockEnabled);
  }

  function syncTailLoopState() {
    if (!controller || destroyed) return;
    const needed = widgetsNeedTail();
    if (needed && !entryTailLoopRunning) {
      controller.startTailLoop?.();
      entryTailLoopRunning = true;
      const sid = bridgeFeed?.getFocusedSessionId?.() || '';
      controller.setActiveSession?.(sid);
    } else if (!needed && entryTailLoopRunning) {
      controller.stopTailLoop?.();
      entryTailLoopRunning = false;
    }
  }

  function applySettings(nextSettings) {
    currentSettings = normalizeUcSettings(nextSettings);
    widgets?.setSettings?.(currentSettings);
    syncTailLoopState();
    if (entryTailLoopRunning) {
      const sid = bridgeFeed?.getFocusedSessionId?.() || '';
      if (sid && controller?.refreshActiveSession) void controller.refreshActiveSession(sid).then(() => syncWidgets());
    }
    syncWidgets();
    refreshViewModelNow();
  }

  function safeCwdName(value) {
    const s = typeof value === 'string' ? value.trim() : '';
    return /^\s*wm_[0-9a-f-]{10,}$/i.test(s) ? '' : s;
  }

  function applyCwdToItems(items) {
    if (!Array.isArray(items)) return items;
    return items.map((item) => {
      const sid = String(item?.sessionId || '');
      const cached = cwdCache[sid];
      const cwdName = (cached && cached.name) || safeCwdName(item?.cwdName) || '';
      const sessionTitle = cached && typeof cached.title === 'string' ? cached.title : '';
      return { ...item, cwdName, sessionTitle };
    });
  }

  function buildViewModel() {
    const baseOpts = computeRangeMergeOptions(rangeState);
    const rawMerged = controller.getMerged({ ...baseOpts, topLimit: 20 });
    let trendDailySeries = Array.isArray(rawMerged?.dailySeries) ? rawMerged.dailySeries : [];
    if (rawMerged && baseOpts.fromDay && baseOpts.toDay) {
      const minTrendDays = Math.max(15, Number(trendDays) || 7);
      const trendFromDay = shiftDayKey(baseOpts.toDay, -(minTrendDays - 1));
      if (baseOpts.fromDay > trendFromDay) {
        // 内存聚合拉宽趋势日序列窗口（纯内存 O(会话数)），KPI 仍用 baseOpts 的所选区间结果，互不污染
        const wide = controller.getMerged({ ...baseOpts, fromDay: trendFromDay, prevFromDay: null, prevToDay: null });
        if (wide && Array.isArray(wide.dailySeries)) trendDailySeries = wide.dailySeries;
      }
    }
    const rawModels = Array.isArray(rawMerged?.modelsTable) ? rawMerged.modelsTable : [];
    const modelLabelOf = (m) => (typeof controller.getModelLabel === 'function' ? controller.getModelLabel(m) : m);
    const modelsTable = rawModels.map(item => ({
      ...item,
      label: modelLabelOf(item.model),
      kind: typeof controller.getModelKind === 'function'
        ? controller.getModelKind(item.model)
        : (item.model?.startsWith?.('DeepSeek') ? 'priced' : 'subscription')
    }));
    const modelIdOf = (m) => (typeof controller.getModelBaseId === 'function' ? controller.getModelBaseId(m) : m);
    const modelGroups = groupModelsForDisplay(modelsTable, {
      labelOf: (m) => modelLabelOf(m),
      modelIdOf,
      kindOf: (m) => (typeof controller.getModelKind === 'function' ? controller.getModelKind(m) : 'unpriced')
    });
    const groupLabelByKey = new Map(modelGroups.map((g) => [g.key, g.label]));
    const enrichDailyModels = (models) => {
      const byBase = new Map();
      for (const m of (Array.isArray(models) ? models : [])) {
        if (!m?.model) continue;
        const base = modelIdOf(m.model) || m.model;
        if (!byBase.has(base)) byBase.set(base, [0, 0, 0, 0]);
        const b = byBase.get(base);
        for (let i = 0; i < 4; i += 1) b[i] += Number(m.b?.[i]) || 0;
      }
      return [...byBase.entries()].map(([base, b]) => ({
        model: base,
        label: groupLabelByKey.get(base) || modelLabelOf(base),
        b,
        totalTokens: b[0] + b[1] + b[2] + b[3]
      })).sort((a, b) => b.totalTokens - a.totalTokens || a.label.localeCompare(b.label));
    };
    const enrichedDailySeries = trendDailySeries.map((d) => ({
      ...d,
      models: enrichDailyModels(d?.models)
    }));
    const enrichedRangeDailySeries = (Array.isArray(rawMerged?.dailySeries) ? rawMerged.dailySeries : []).map((d) => ({
      ...d,
      models: enrichDailyModels(d?.models)
    }));
    const merged = rawMerged ? {
      ...rawMerged,
      dailySeries: enrichedDailySeries,
      rangeDailySeries: enrichedRangeDailySeries,
      modelsTable,
      modelGroups,
      topSessions: rawMerged.topSessions
        ? { ...rawMerged.topSessions, items: applyCwdToItems(rawMerged.topSessions.items) }
        : { items: [] },
      topSubscriptionSessions: rawMerged.topSubscriptionSessions
        ? { ...rawMerged.topSubscriptionSessions, items: applyCwdToItems(rawMerged.topSubscriptionSessions.items) }
        : { items: [] }
    } : rawMerged;
    const snap = controller.getSnapshot();
    if (merged) {
      const combined = [...merged.topSessions.items, ...merged.topSubscriptionSessions.items];
      const seen = new Set();
      const uniqueTop = combined.filter((item) => {
        const id = item?.sessionId || '';
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      enrichTopCwdAsync(uniqueTop);
    }
    const now = Date.now();
    const todayKey = usageDayKey(new Date(now));
    const prevToday = widgetPanel.todayOverview && widgetPanel.todayOverview.dayKey === todayKey ? widgetPanel.todayOverview : null;
    const todayBase = resolveTodayOverviewSnapshot(computeTodayOverview(controller, now, !todayDataReady), prevToday);
    const todayInput = Number(todayBase.uncachedInput) + Number(todayBase.cacheRead) + Number(todayBase.cacheWrite);
    const todayOverview = {
      ...todayBase,
      loading: Boolean(todayBase.loading),
      cacheHitPercent: todayInput > 0 ? (Number(todayBase.cacheRead) / todayInput) * 100 : null
    };
    const heatFromKey = shiftDayKey(todayKey, -139);
    const heatMerged = controller.getMerged({ fromDay: heatFromKey, toDay: todayKey, prevFromDay: null, prevToDay: null });
    const dailyInput = {};
    let activeDays = 0;
    let peakDay = null;
    let peakTokens = 0;
    let dailySumTotal = 0;
    for (const item of (Array.isArray(heatMerged?.dailySeries) ? heatMerged.dailySeries : [])) {
      const day = String(item?.day || '');
      if (!day || day < heatFromKey || day > todayKey) continue;
      const b = Array.isArray(item.b) ? item.b : [0, 0, 0, 0];
      const input = (Number(b[0]) || 0) + (Number(b[1]) || 0) + (Number(b[2]) || 0);
      const output = Number(b[3]) || 0;
      dailyInput[day] = { input, output };
      const total = input + output;
      dailySumTotal += total;
      if (total > 0) activeDays += 1;
      if (total > peakTokens) { peakTokens = total; peakDay = day; }
    }
    const heatTotal = Number(heatMerged?.rangeKpis?.totalTokens) > 0
      ? Number(heatMerged.rangeKpis.totalTokens)
      : dailySumTotal;
    const heatSubTokens = Number(heatMerged?.rangeKpis?.subagentTokens) || 0;
    const heatMainTokens = Math.max(0, heatTotal - heatSubTokens);
    const heatmapOverview = {
      dayCount: 140,
      startKey: heatFromKey,
      endKey: todayKey,
      dailyInput,
      activeDays,
      totalTokens: heatTotal,
      activeDailyAvgTokens: activeDays > 0 ? Math.round(heatTotal / activeDays) : 0,
      mainSessionTokens: heatMainTokens,
      subagentTokens: heatSubTokens,
      peakDay,
      peakTokens,
      maxTotal: peakTokens
    };
    const curAlias = resolveChannelModelAlias();
    const curKind = curAlias
      ? (typeof controller.getModelKind === 'function' ? controller.getModelKind(curAlias) : (/deepseek/i.test(curAlias) ? 'priced' : 'subscription'))
      : '';
    const boundRow = curKind === 'subscription'
      ? matchQuotaRowExact(bridgeFeed.getSharedQuotaSnapshot?.()?.kimiRows, curAlias)
      : null;
    const activeChannelId = boundRow ? String(boundRow.id || '') : '';
    return {
      status: snap.status,
      progress: snap.progress,
      failedCount: snap.failedCount || 0,
      lastRefreshAt: snap.lastRefreshAt || 0,
      routeMapsReady: snap.routeMapsReady !== false,
      rangePreset: rangeState.type,
      range: merged.range,
      settings: currentSettings,
      trendDays,
      todayOverview,
      heatmapOverview,
      activeChannelId,
      merged,
      sharedQuota: bridgeFeed.getSharedQuotaSnapshot(),
      quotaSamples: bridgeFeed.getQuotaSamples?.() || [],
      quotaSamplesByChannel: bridgeFeed.getQuotaSamplesByChannel?.() || null,
      activationAt: controller.getActivationAt?.() || 0
    };
  }

  function hasFreshCwdCache(sid) {
    return Boolean(cwdCache[sid] && cwdCache[sid].v === 2);
  }

  function loadCwdShared(sid) {
    if (hasFreshCwdCache(sid)) return Promise.resolve(cwdCache[sid]);
    if (cwdInflight.has(sid)) return cwdInflight.get(sid);
    const promise = Promise.resolve()
      .then(() => source.readSessionCwd(sid))
      .then((info) => {
        const rec = {
          v: 2,
          name: typeof info?.cwdName === 'string' ? info.cwdName : '',
          title: typeof info?.title === 'string' ? info.title : '',
          createdAt: info?.createdAt || null
        };
        cwdCache[sid] = rec;
        return rec;
      })
      .catch(() => {
        cwdCache[sid] = { v: 2, name: '', title: '', createdAt: null };
        return cwdCache[sid];
      })
      .finally(() => {
        cwdInflight.delete(sid);
      });
    cwdInflight.set(sid, promise);
    return promise;
  }

  function loadSessionCwdOnce(sid) {
    if (!sid || hasFreshCwdCache(sid) || typeof source?.readSessionCwd !== 'function') return;
    loadCwdShared(sid).then(() => {
      if (destroyed) return;
      if (store?.setMeta) void Promise.resolve(store.setMeta('cwdCache', { ...cwdCache })).catch(() => {});
      if (bridgeFeed?.getFocusedSessionId?.() === sid) syncWidgets();
      if (overlayOpen) scheduleViewRefresh();
    });
  }

  function currentCwdForSession(sid) {
    if (!sid) return '';
    const rec = controller?.getRecords?.().find((r) => r?.sessionId === sid && r.cwdName);
    const fallbackName = rec?.cwdName || '';
    if (!hasFreshCwdCache(sid) && source?.readSessionCwd) loadSessionCwdOnce(sid);
    const cached = cwdCache[sid];
    return (cached && cached.name) || fallbackName || '';
  }

  function enrichTopCwdAsync(items) {
    if (!source?.readSessionCwd || !Array.isArray(items)) return;
    const sids = [...new Set(items.slice(0, 20).map((it) => it?.sessionId).filter(Boolean))]
      .filter((sid) => !hasFreshCwdCache(sid));
    if (!sids.length) return;
    const genAtStart = viewGen;
    // loadCwdShared 按 SID 共享在途 Promise：即使已有请求在途也等它完成后统一刷新视图
    Promise.all(sids.map((sid) => loadCwdShared(sid))).then(() => {
      if (destroyed) return;
      // 先持久化补拉到的 v2 缓存：即使用户中途关闭看板或代际变化，下次启动也不必重拉
      if (store?.setMeta) void Promise.resolve(store.setMeta('cwdCache', { ...cwdCache })).catch(() => {});
      if (!overlayOpen || genAtStart !== viewGen) return;
      scheduleViewRefresh();
    }).catch(() => {});
  }

  function refreshViewModelNow() {
    if (destroyed || !overlayOpen || !view || !controller) return;
    view.update(buildViewModel());
  }

  function viewCallbacks() {
    return {
      onClose: () => closeOverlay('back'),
      onRefresh: () => {
        if (controller?.refreshDashboard) void controller.refreshDashboard({ discoverNew: false, force: true });
      },
      onDiscoverNew: () => {
        if (controller?.refreshDashboard) void controller.refreshDashboard({ discoverNew: true, force: true });
      },
      onRebuildIndex: () => {
        if (!controller?.rebuildIndex) return Promise.resolve();
        const myGen = viewGen;
        const resumeLoopIfOpen = () => {
          if (destroyed || !overlayOpen || myGen !== viewGen) return;
          controller?.startDashboardLoop?.();
          dashboardLoopRunning = controller?.getStats ? Boolean(controller.getStats().isDashboardLoopRunning) : true;
          refreshViewModelNow();
        };
        return Promise.resolve().then(() => controller.rebuildIndex()).then(resumeLoopIfOpen, resumeLoopIfOpen);
      },
      onRangeChange: (next) => {
        rangeState = normalizeRangeState(next);
        refreshViewModelNow();
      },
      onTrendDaysChange: (days) => {
        trendDays = Number(days) === 15 ? 15 : 7;
        refreshViewModelNow();
      },
      onSettingsChange: (nextSettings) => applySettings(nextSettings),
      onRefreshQuota: () => refreshQuotaManual(),
      onRefreshBalance: () => refreshBalanceManual(),
      onOpenSession: (sid) => {
        const path = sessionNavPath(sid);
        if (!path) return;
        closeOverlay('open-session');
        win.location?.assign?.(path);
      },
      getCacheProbeState: () => ({
        ...ensureCacheProbe().getSnapshot(),
        models: listNonSubscriptionModelsForProbe()
      }),
      onStartCacheProbe: (modelAlias) => ensureCacheProbe().startProbe(modelAlias, { modelId: resolveProbeModelId(modelAlias) }),
      onCancelCacheProbe: (modelAlias) => ensureCacheProbe().cancelProbe(modelAlias)
    };
  }

  function refreshQuotaManual() {
    if (typeof options.onRefreshQuota === 'function') {
      options.onRefreshQuota();
    } else {
      void import('../panel-app/direct.js').then((mod) => mod.pollQuotaNow()).catch(() => {});
    }
    refreshViewModelNow();
    trackTimeout(() => {
      syncWidgets();
      refreshViewModelNow();
    }, 1_000);
  }

  function triggerBalanceFetch() {
    if (typeof options.onRefreshBalance === 'function') {
      options.onRefreshBalance();
      return Promise.resolve();
    }
    return import('../panel-app/direct.js')
      .then((mod) => mod.refreshExternalNow())
      .catch(() => {});
  }

  function refreshBalanceManual() {
    void triggerBalanceFetch().finally(() => {
      if (destroyed) return;
      syncWidgets();
      refreshViewModelNow();
    });
  }

  // 余额从未拉取到（例如侧栏外部账户模块被隐藏时无内存快照）时按需单发补一次；
  // 60 秒节流且已有真实值即不触发，绝不建立额外周期轮询。
  function ensureDeepSeekBalanceFill() {
    if (destroyed) return;
    const ds = bridgeFeed?.getSharedQuotaSnapshot?.()?.deepseek;
    if (ds && Number.isFinite(Number(ds.total))) return;
    const nowMs = Date.now();
    if (nowMs - lastAutoBalanceFetchAt < 60_000) return;
    lastAutoBalanceFetchAt = nowMs;
    void triggerBalanceFetch().finally(() => {
      if (destroyed) return;
      syncWidgets();
      refreshViewModelNow();
    });
  }

  function openOverlay(sectionTarget = null) {
    if (destroyed || overlayOpen) {
      if (overlayOpen && sectionTarget === 'quota') view?.focusQuota?.();
      return;
    }
    mountSidebarButton();
    overlayOpen = true;
    overlaySessionAtOpen = bridgeFeed?.getFocusedSessionId?.() || '';
    openedPathname = win.location?.pathname || '';

    overlayEl = doc.createElement('div');
    overlayEl.id = UC_OVERLAY_ROOT_ID;
    overlayEl.setAttribute('role', 'region');
    overlayEl.setAttribute('aria-label', m()['page.title']);
    overlayEl.tabIndex = -1;
    const loading = doc.createElement('div');
    loading.className = 'kcm-uc-overlay-loading';
    loading.textContent = m()['status.loading'];
    overlayEl.appendChild(loading);
    updateOverlayGeometryOnCreate(overlayEl);
    doc.body.appendChild(overlayEl);
    syncHostColorScheme();

    win.addEventListener?.('resize', onResize);
    doc.addEventListener?.('click', onDocClickWhileOpen, true);
    syncEntryButtonState();
    dispatchStateEvent();

    viewGen += 1;
    const myGen = viewGen;
    overlayReadyPromise = (async () => {
      await ensureRuntimeDeps();
      if (destroyed || !overlayOpen || myGen !== viewGen) return;
      attachBridgeFeed();
      if (store?.getMeta) {
        try {
          const cachedCwd = await store.getMeta('cwdCache');
          if (cachedCwd && typeof cachedCwd === 'object') Object.assign(cwdCache, cachedCwd);
        } catch { /* 忽略缓存读失败 */ }
      }
      if (destroyed || !overlayOpen || myGen !== viewGen) return;

      syncTailLoopState();

      if (!view) {
        if (factories.createView) {
          view = factories.createView({ doc, getLocale: () => locale(), callbacks: viewCallbacks() });
        } else {
          const vMod = await import('./page-view.js');
          view = vMod.createUsageDashboardView({ doc, getLocale: () => locale(), callbacks: viewCallbacks() });
        }
        if (destroyed || !overlayOpen || myGen !== viewGen) {
          view?.destroy?.();
          view = null;
          return;
        }
        overlayEl.textContent = '';
        view.mount(overlayEl);
        syncHostColorScheme();
        refreshViewModelNow();
        const initialFocus = overlayEl.querySelector('.kcm-uc-refresh') || overlayEl;
        try { initialFocus.focus({ preventScroll: true }); } catch { initialFocus.focus?.(); }
        if (sectionTarget === 'quota') view.focusQuota?.();
      }

      controller.startDashboardLoop?.();
      dashboardLoopRunning = true;
      await controller.refreshDashboard({ discoverNew: firstDashboardOpen, force: false });
      firstDashboardOpen = false;
      if (!destroyed && overlayOpen && myGen === viewGen) refreshViewModelNow();
    })().catch((error) => {
      if (!destroyed && overlayEl && overlayOpen) {
        const note = doc.createElement('div');
        note.className = 'kcm-uc-overlay-loading';
        note.textContent = `${m()['status.stale']} (${String(error?.message || error).slice(0, 120)})`;
        overlayEl.replaceChildren(note);
      }
    });
  }

  function updateOverlayGeometryOnCreate(el) {
    el.style.left = `${computeSidebarRight()}px`;
  }

  function detectHostColorScheme() {
    try {
      const candidates = [
        win.getComputedStyle?.(doc.body)?.backgroundColor || '',
        win.getComputedStyle?.(doc.documentElement)?.backgroundColor || ''
      ];
      for (const bg of candidates) {
        const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/.exec(bg);
        if (!m) continue;
        if (m[4] !== undefined && Number(m[4]) === 0) continue;
        const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
        return lum < 128 ? 'dark' : 'light';
      }
    } catch { /* 忽略 */ }
    try { return win.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light'; } catch { /* 忽略 */ }
    return '';
  }

  function syncHostColorScheme() {
    if (!overlayOpen || !overlayEl) return;
    const scheme = detectHostColorScheme();
    if (!scheme) return;
    overlayEl.style.colorScheme = scheme;
    const rootEl = overlayEl.querySelector?.('.kcm-uc-root');
    if (rootEl) rootEl.style.colorScheme = scheme;
  }

  function closeOverlay(reason = '') {
    if (!overlayOpen && !view && !overlayEl) return;
    overlayOpen = false;
    viewGen += 1;
    dashboardLoopRunning = false;
    if (controller?.stopDashboardLoop) controller.stopDashboardLoop();

    clearTrackedTimeout(syncTimer);
    syncTimer = null;
    if (view) {
      view.destroy?.();
      view = null;
    }
    if (overlayEl) {
      overlayEl.remove();
      overlayEl = null;
    }
    win.removeEventListener?.('resize', onResize);
    doc.removeEventListener?.('click', onDocClickWhileOpen, true);
    syncEntryButtonState();
    if (reason !== 'teardown') dispatchStateEvent();

    syncTailLoopState();
  }

  function toggleOverlay() {
    if (overlayOpen) closeOverlay('toggle');
    else openOverlay();
  }

  function housekeepingTick() {
    if (destroyed) return;
    const btn = doc.getElementById(UC_ENTRY_BUTTON_ID);
    if (!btn || !btn.isConnected) mountSidebarButton();
    syncEntryButtonState();
    if (overlayOpen) {
      updateOverlayGeometry();
      syncHostColorScheme();
      const currentPath = win.location?.pathname || '';
      if (currentPath !== openedPathname) closeOverlay('pathname-change');
    }

    const sidNow = bridgeFeed?.getFocusedSessionId?.() || '';
    let changed = handleFocusChange(sidNow);
    const label = doc.querySelector(SELECTORS.modelPillLabel)?.textContent?.trim() || '';
    if (label !== lastDomModelLabel) {
      lastDomModelLabel = label;
      if (label && typeof controller?.findAliasByModelLabel === 'function') {
        const mapped = controller.findAliasByModelLabel(label);
        if (mapped) {
          domModelOverride = { alias: mapped, since: Date.now(), source: 'dom' };
          changed = true;
        }
      }
    }
    const ddOpen = Boolean(doc.querySelector(SELECTORS.modelDropdownList));
    const checkedNow = ddOpen ? readOpenDropdownAlias(doc, { isKnown: isKnownChannelAlias }) : '';
    if (checkedNow !== lastOpenCheckedAlias) {
      lastOpenCheckedAlias = checkedNow;
      changed = true;
    }
    if (lastDropdownOpen && !ddOpen) refreshDefaultModelSoon(true);
    lastDropdownOpen = ddOpen;
    if (changed) {
      syncWidgets();
      if (sidNow) scheduleLiveRefresh(sidNow, 40);
    }
    const nowMs = Date.now();
    if (nowMs - lastProbeTickAt >= 30_000) {
      lastProbeTickAt = nowMs;
      try { void Promise.resolve(ensureCacheProbe().tick()).catch(() => {}); } catch { /* 忽略 */ }
    }
    syncTodayFreshness();
  }

  function teardown() {
    if (destroyed) return;
    closeOverlay('teardown');
    destroyed = true;
    contextSeq += 1;
    for (const entry of contextFetches.values()) {
      try { entry.ctrl?.abort(); } catch { /* 忽略 */ }
    }
    contextFetches.clear();
    contextFetchAtByKey.clear();
    tailLiveTimer = null;
    contextFetchTimer = null;
    cwdInflight.clear();

    for (const id of [...oneShotTimers]) timers.clearTimeout(id);
    oneShotTimers.clear();
    for (const id of [...intervalTimers]) timers.clearInterval(id);
    intervalTimers.clear();

    if (bridgeUnsubscribe) {
      try { bridgeUnsubscribe(); } catch { /* 忽略 */ }
      bridgeUnsubscribe = null;
    }
    if (widgetPanel.cacheHint) widgetPanel.cacheHint.turnOpen = false;
    try { widgets?.dispose?.(); } catch { /* 忽略 */ }
    try { cacheProbe?.dispose?.(); } catch { /* 忽略 */ }
    try { controller?.destroy?.(); } catch { /* 忽略 */ }
    try { bridgeFeed?.dispose?.(); } catch { /* 忽略 */ }

    doc.removeEventListener?.('keydown', onKeydown);
    doc.removeEventListener?.('click', onDocClickWhileOpen, true);
    doc.removeEventListener?.('click', onModelDropdownClick, true);
    win.removeEventListener?.('storage', onStorage);
    win.removeEventListener?.('focus', onCacheProbeWake);
    doc.removeEventListener?.('visibilitychange', onCacheProbeWake);
    win.removeEventListener?.('resize', onResize);

    const btn = doc.getElementById(UC_ENTRY_BUTTON_ID);
    if (btn) btn.remove();
    if (entryStyleEl) entryStyleEl.remove();
    if (win.__kcmUsageCenterEntry === instance) win.__kcmUsageCenterEntry = null;
    if (activeOpenOverlay === openOverlay) activeOpenOverlay = null;
  }

  // 同步部分：按钮、样式、桥订阅（若已注入）、入口监听与低频维护定时器立即就绪
  mountSidebarButton();
  ensureWidgetStyles(doc);
  doc.addEventListener?.('click', onModelDropdownClick, true);
  doc.addEventListener?.('keydown', onKeydown);
  win.addEventListener?.('storage', onStorage);
  win.addEventListener?.('focus', onCacheProbeWake);
  doc.addEventListener?.('visibilitychange', onCacheProbeWake);
  if (bridgeFeed) attachBridgeFeed();
  try { ensureCacheProbe(); } catch { /* 初始化失败不影响其它模块 */ }
  trackInterval(housekeepingTick, intervalMs);

  const instance = {
    open: openOverlay,
    close: () => closeOverlay('api'),
    toggle: toggleOverlay,
    isOpen: () => overlayOpen,
    teardown,
    housekeepingTick,
    refreshActiveSessionNow: async () => {
      if (destroyed || !controller || !bridgeFeed) return;
      const sid = bridgeFeed.getFocusedSessionId() || '';
      if (!sid) return;
      await Promise.all([
        Promise.resolve(controller.refreshActiveSession?.(sid)).catch(() => {}),
        fetchNativeContextNow(sid, true)
      ]);
      if (!destroyed) syncWidgets();
    },
    whenSettled: () => overlayReadyPromise,
    getStats: () => ({
      destroyed,
      overlayOpen,
      entryButtonMounted: Boolean(doc.getElementById(UC_ENTRY_BUTTON_ID)?.isConnected),
      viewMounted: Boolean(view),
      dashboardLoopRunning: controller?.getStats ? Boolean(controller.getStats().isDashboardLoopRunning) : dashboardLoopRunning,
      tailLoopRunning: entryTailLoopRunning,
      entryActiveTimers: oneShotTimers.size + intervalTimers.size,
      widgetStats: widgets?.getStats?.() || null,
      controllerStats: controller?.getStats?.() || null
    })
  };

  win.__kcmUsageCenterEntry = instance;
  activeOpenOverlay = openOverlay;
  syncTodayOverview();

  // 后台异步初始化：加载计价与账本依赖、初始化挂件与当前会话轻量 tail（不跑全量历史扫描）
  instance.ready = ensureRuntimeDeps().then(async () => {
    if (destroyed) return;
    attachBridgeFeed();
    currentSettings = widgets.getSettings ? normalizeUcSettings({ ...currentSettings, ...widgets.getSettings() }) : currentSettings;
    if (store?.getMeta) {
      store.getMeta('cwdCache').then((c) => {
        if (c && typeof c === 'object') Object.assign(cwdCache, c);
      }).catch(() => {});
    }
    syncTailLoopState();
    syncWidgets();
    ensureDeepSeekBalanceFill();
    const sid = bridgeFeed?.getFocusedSessionId?.() || '';
    lastFocusedSid = sid;
    if (sid && controller) controller.setActiveSession?.(sid);
    if (sid && controller?.refreshActiveSession) {
      await Promise.all([
        controller.refreshActiveSession(sid).catch(() => {}),
        fetchNativeContextNow(sid, true)
      ]);
      if (!destroyed) syncWidgets();
    }
  }).catch((error) => {
    try {
      globalThis.__kcmDebug = { ...globalThis.__kcmDebug, usageCenterError: String(error?.message || error).slice(0, 160) };
    } catch { /* 诊断写失败忽略 */ }
  });

  return instance;
}

function createNoopInstance() {
  return {
    open() {}, close() {}, toggle() {}, isOpen: () => false, teardown() {}, housekeepingTick() {},
    whenSettled: () => Promise.resolve(), getStats: () => ({ destroyed: true, entryActiveTimers: 0 })
  };
}

function safeStorage(win) {
  try { return win.localStorage || null; } catch { return null; }
}
