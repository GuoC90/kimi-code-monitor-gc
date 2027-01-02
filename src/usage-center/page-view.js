import { normalizeUcSettings } from './contracts.js';
import { formatCompactTokens, formatInt, formatYuanFromNano } from './format.js';
import { getMessages } from './messages.js';
import { computeWindowPace, monthWindowMs, readBillingAnchorDay, MIN_FIVE_HOUR_MS } from './quota-pace.js';
import { computeCacheProfileForModel } from './reminder.js';
import { groupModelsForDisplay } from './pricing.js';
import { buildHeatmapData } from '../metrics.js';
import { ensurePageStyles } from './page-styles.js';
import {
  FIXED_MODULE_IDS,
  normalizeLayoutConfig,
  reorderVisibleOrder,
  hideModule,
  showModule,
  setModuleSpan,
  resetLayoutConfig,
  resolveSpan,
  readLayoutConfig,
  writeLayoutConfig
} from './layout-config.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const BUCKET_COLORS = ['rgba(96, 148, 232, 0.88)', 'rgba(92, 168, 172, 0.62)', 'rgba(150, 124, 208, 0.78)', 'rgba(214, 158, 92, 0.88)'];
const BUCKET_KEYS = ['inputOther', 'cacheRead', 'cacheWrite', 'output'];
const SCOPE_KEYS = ['turnMain', 'turnSub', 'session', 'prediction', 'unassigned'];
const MODEL_STACK_COLORS = ['#4c8dff', '#3fb68b', '#d29922', '#a678de', '#e06c75'];
const OTHER_MODEL_COLOR = '#7a8494';
const HEATMAP_DAYS = 140;

const FIXED_MODULE_KINDS = {
  today: 'today',
  statTotal: 'stat',
  statInput: 'stat',
  statCacheHit: 'stat',
  statCost: 'stat',
  buckets: 'buckets',
  scope: 'scope',
  trendTokens: 'trend',
  trendCost: 'trend',
  trendHourly: 'trend',
  heatmap: 'heatmap',
  rangeSummary: 'summary',
  models: 'models',
  sessions: 'sessions',
  details: 'details'
};

const MODULE_LABEL_KEYS = {
  today: 'sec.todayTitle',
  statTotal: 'stat.totalToken',
  statInput: 'stat.uncachedInput',
  statCacheHit: 'stat.cacheHit',
  statCost: 'stat.rangeCost',
  buckets: 'layout.module.buckets',
  scope: 'layout.module.scope',
  trendTokens: 'trend.tokenDay',
  trendCost: 'trend.costDay',
  trendHourly: 'trend.hourlyDist',
  heatmap: 'heat.title',
  rangeSummary: 'heat.summaryTitle',
  models: 'sec.modelsTitle',
  sessions: 'sec.topTitle',
  details: 'detail.summary'
};

const SETTING_GROUPS = [
  {
    titleKey: 'settings.group.footer',
    items: [
      ['footerCostEnabled', 'settings.short.footerCost', 'settings.footerCost'],
      ['footerSubTokensEnabled', 'settings.short.footerSub', 'settings.footerSub'],
      ['footerSubLatestOnly', 'settings.short.footerSubLatest', 'settings.footerSubLatest'],
      ['footerIncludeHistoryCost', 'settings.short.footerHistory', 'settings.footerHistory']
    ]
  },
  {
    titleKey: 'settings.group.composer',
    items: [
      ['composerDockEnabled', 'settings.short.composerDock', 'settings.composerDock'],
      ['reminderEnabled', 'settings.short.reminder', 'settings.reminder']
    ],
    withPolicy: true
  }
];

let sparkGradientSeq = 0;

export function sparklineSvgPaths(values, { width = 300, height = 64, pad = 4, zeroBase = true } = {}) {
  const arr = (Array.isArray(values) ? values : []).map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0));
  if (!arr.length) return { linePoints: '', areaPath: '', endX: null, endY: null };
  const series = arr.length === 1 ? [arr[0], arr[0]] : arr;
  const hi = Math.max(...series);
  const lo = zeroBase ? Math.min(0, ...series) : Math.min(...series);
  const span = hi - lo;
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  const baseline = height - pad;
  const coords = series.map((v, i) => {
    const x = pad + (series.length > 1 ? (i / (series.length - 1)) * innerW : innerW / 2);
    const ratio = span > 0 ? (v - lo) / span : 0.5;
    const y = baseline - ratio * innerH;
    return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
  });
  const linePoints = coords.map(([x, y]) => `${x},${y}`).join(' ');
  const areaPath = `M ${coords[0][0]} ${baseline} ` +
    coords.map(([x, y]) => `L ${x} ${y}`).join(' ') +
    ` L ${coords[coords.length - 1][0]} ${baseline} Z`;
  const [endX, endY] = coords[coords.length - 1];
  return { linePoints, areaPath, endX, endY };
}

export function buildModelStackData(items, topN = 5, otherLabel = 'Other') {
  const list = Array.isArray(items) ? items : [];
  const totals = new Map();
  for (const item of list) {
    for (const m of (Array.isArray(item?.models) ? item.models : [])) {
      const key = String(m?.model || '');
      if (!key) continue;
      const tokens = Number(m.totalTokens) || sum4(m.b);
      totals.set(key, (totals.get(key) || 0) + tokens);
    }
  }
  const topModels = [...totals.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, topN))
    .map(([model], idx) => ({ model, color: MODEL_STACK_COLORS[idx % MODEL_STACK_COLORS.length] }));
  const topSet = new Set(topModels.map((t) => t.model));
  const hasOther = [...totals.keys()].some((k) => !topSet.has(k));
  const labelMap = new Map();
  for (const item of list) {
    for (const m of (Array.isArray(item?.models) ? item.models : [])) {
      if (m?.model && !labelMap.has(m.model)) labelMap.set(m.model, m.label || m.model);
    }
  }
  const legend = topModels.map((t) => ({ key: t.model, label: String(labelMap.get(t.model) || t.model), color: t.color }));
  if (hasOther) legend.push({ key: '__other__', label: otherLabel, color: OTHER_MODEL_COLOR });
  const rows = list.map((item) => {
    const models = Array.isArray(item?.models) ? item.models : [];
    const byKey = new Map();
    for (const m of models) {
      const key = String(m?.model || '');
      byKey.set(key, (byKey.get(key) || 0) + (Number(m.totalTokens) || sum4(m.b)));
    }
    const segments = [];
    let used = 0;
    for (const t of topModels) {
      const v = byKey.get(t.model) || 0;
      segments.push({ key: t.model, color: t.color, value: v });
      used += v;
    }
    if (hasOther) segments.push({ key: '__other__', color: OTHER_MODEL_COLOR, value: Math.max(0, sum4(item?.b) - used) });
    return { item, segments };
  });
  return { legend, rows };
}

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(doc, className, text) {
  const node = element(doc, 'button', className, text);
  node.type = 'button';
  return node;
}

function svgElement(doc, tag, attributes = {}) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function makeRefreshBtn(doc, className, label, onClick) {
  const btn = button(doc, className, '');
  btn.title = label;
  btn.setAttribute('aria-label', label);
  const svg = svgElement(doc, 'svg', {
    width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': 'true', class: 'kcm-uc-icon-refresh'
  });
  svg.appendChild(svgElement(doc, 'path', { d: 'M13.2 8a5.2 5.2 0 1 1-1.5-3.65' }));
  svg.appendChild(svgElement(doc, 'path', { d: 'M11.4 1.9v2.7h2.7' }));
  btn.appendChild(svg);
  btn.addEventListener('click', onClick);
  return btn;
}

function costTickLabel(nano) {
  const yuan = (Number(nano) || 0) / 1e9;
  if (yuan === 0) return '¥0';
  if (yuan < 1) return `¥${yuan.toFixed(2)}`;
  if (yuan < 10) return `¥${yuan.toFixed(1)}`;
  return `¥${Math.round(yuan)}`;
}

function setText(node, value) {
  const text = String(value ?? '');
  if (node && node.textContent !== text) node.textContent = text;
}

function validNumber(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

function sum4(b) {
  return Array.isArray(b) ? b.reduce((acc, v) => acc + (Number(v) || 0), 0) : 0;
}

function moneyShort(nano, digits = 2) {
  return formatYuanFromNano(Number(nano) || 0, { minDigits: digits, maxDigits: digits });
}

function shortDay(dayKey) {
  const s = String(dayKey || '');
  return s.length >= 10 ? s.slice(5, 10) : s;
}

function dotDay(dayKey) {
  return shortDay(dayKey).replace('-', '.');
}

export function createUsageDashboardView(options = {}) {
  const doc = options.doc || globalThis.document;
  const getLocale = options.getLocale || (() => 'zh');
  const callbacks = Object.fromEntries([
    'onClose', 'onRefresh', 'onDiscoverNew', 'onRebuildIndex', 'onRangeChange',
    'onTrendDaysChange', 'onSettingsChange', 'onRefreshQuota', 'onRefreshBalance',
    'onOpenSession',
    'getCacheProbeState', 'onStartCacheProbe', 'onCancelCacheProbe'
  ].map(name => [name, typeof options.callbacks?.[name] === 'function' ? options.callbacks[name] : () => {}]));
  const timers = options.timers || {
    setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
    clearInterval: (id) => globalThis.clearInterval(id)
  };

  let root = null;
  let inner = null;
  let tooltip = null;
  let backdrop = null;
  let modalKeydownHandler = null;
  let probeBoxEl = null;
  let probeBoxTimer = null;
  let probeBoxError = '';
  let probeBoxSig = '';
  const hasProbeCallbacks = typeof options.callbacks?.getCacheProbeState === 'function';
  let mounted = false;
  let destroyed = false;
  let lastModel = null;
  let lastSettings = normalizeUcSettings();
  let rangePreset = '7d';
  let customFromDay = '';
  let customToDay = '';
  let trendDays = 7;
  let lastPropTrendDays = null;
  let topTab = 'sub';
  let topExpanded = false;
  let tokenBasis = readStoredTokenBasis();
  let stackMode = 'model';
  let modelSortKey = 'total';
  let modelSortDir = 'desc';
  let modelsExpanded = false;
  const expandedSessionIds = new Set();
  const refs = {};
  const moduleWrappers = new Map();
  const moduleContents = new Map();
  const moduleMenus = new Map();
  const quotaWrappers = new Map();
  let layoutConfig = resetLayoutConfig();
  let currentQuotaIds = [];
  let layoutEditing = false;
  let openMenuId = null;
  let scopeUnavailable = false;
  let dragState = null;
  let clickSuppressCleanup = null;
  let probeBoxGen = 0;
  let probeStartInFlight = 0;

  const isZh = () => String(getLocale() || 'zh').toLowerCase().startsWith('zh');
  const m = () => getMessages(getLocale());

  function formatDurationMs(ms) {
    const totalMin = Math.max(0, Math.round(Number(ms) / 60_000));
    if (totalMin < 60) return m()['duration.minute'].replace('{n}', String(Math.max(1, totalMin)));
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    const days = Math.floor(hours / 24);
    const remH = hours % 24;
    return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
  }

  function makeSegButton(label, pressed, onClick, extraClass = '') {
    const btn = button(doc, `kcm-uc-seg-btn ${extraClass}`.trim(), label);
    btn.setAttribute('aria-pressed', String(Boolean(pressed)));
    btn.addEventListener('click', onClick);
    return btn;
  }

  function readStoredTokenBasis() {
    try {
      const raw = doc.defaultView?.localStorage?.getItem('kcm.ucenter.tokenBasis');
      return raw === 'fresh' ? 'fresh' : 'gross';
    } catch {
      return 'gross';
    }
  }

  function writeStoredTokenBasis(value) {
    try { doc.defaultView?.localStorage?.setItem('kcm.ucenter.tokenBasis', value); } catch { /* 忽略 */ }
  }

  function syncBasisButtons() {
    if (!refs.basisFreshBtn || !refs.basisGrossBtn) return;
    refs.basisFreshBtn.setAttribute('aria-pressed', String(tokenBasis === 'fresh'));
    refs.basisGrossBtn.setAttribute('aria-pressed', String(tokenBasis === 'gross'));
  }

  function setTokenBasis(next) {
    tokenBasis = next === 'fresh' ? 'fresh' : 'gross';
    writeStoredTokenBasis(tokenBasis);
    syncBasisButtons();
    if (lastModel) renderRangeOverview(lastModel);
  }

  function makeSourceTag(key, extraClass = '') {
    return element(doc, 'span', `kcm-uc-source-tag ${extraClass}`.trim(), m()[key]);
  }

  function rangeTitleText(model) {
    const msg = m();
    const preset = model?.rangePreset || rangePreset;
    if (preset === '30d') return msg['sec.rangeTitle30d'];
    if (preset === 'all') return msg['sec.rangeTitleAll'];
    if (preset === 'custom') {
      const from = model?.range?.fromDay || model?.rangeFromDay || '';
      const to = model?.range?.toDay || model?.rangeToDay || '';
      const suffix = from && to ? `（${shortDay(from)} ~ ${shortDay(to)}）` : '';
      return `${msg['sec.rangeTitleCustom']}${suffix}`;
    }
    return msg['sec.rangeTitle7d'];
  }

  function moduleKindOf(id) {
    if (id.startsWith('quota:')) return 'quota';
    return FIXED_MODULE_KINDS[id] || 'module';
  }

  function moduleLabel(id) {
    const msg = m();
    if (MODULE_LABEL_KEYS[id]) return msg[MODULE_LABEL_KEYS[id]] || id;
    if (id === 'quota:empty') return msg['sec.quotaTitle'];
    if (id.startsWith('quota:')) {
      const channelId = id.slice('quota:'.length);
      const rows = Array.isArray(lastModel?.sharedQuota?.kimiRows) ? lastModel.sharedQuota.kimiRows : [];
      const row = rows.find((item) => item && String(item.id ?? item.label ?? '') === channelId);
      return String(row?.label || row?.id || channelId);
    }
    return id;
  }

  function layoutStorage() {
    try { return doc.defaultView?.localStorage || null; } catch { return null; }
  }

  function persistLayout() {
    writeLayoutConfig(layoutStorage(), layoutConfig);
  }

  function ensureModuleWrapper(id) {
    let wrapper = moduleWrappers.get(id);
    if (wrapper) return wrapper;
    wrapper = element(doc, 'div', 'kcm-uc-module');
    wrapper.dataset.moduleId = id;
    wrapper.dataset.kind = moduleKindOf(id);
    const content = element(doc, 'div', 'kcm-uc-module-content');
    const badge = button(doc, 'kcm-uc-module-badge', '≡');
    badge.title = m()['layout.moduleSettings'];
    badge.setAttribute('aria-label', m()['layout.moduleSettings']);
    badge.setAttribute('aria-expanded', 'false');
    badge.tabIndex = layoutEditing ? 0 : -1;
    badge.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!layoutEditing) return;
      toggleModuleMenu(id);
    });
    wrapper.append(content, badge);
    moduleWrappers.set(id, wrapper);
    moduleContents.set(id, content);
    if (id.startsWith('quota:')) quotaWrappers.set(id, wrapper);
    return wrapper;
  }

  function removeModuleWrapper(id) {
    const wrapper = moduleWrappers.get(id);
    if (!wrapper) return;
    if (dragState?.wrapper === wrapper) cleanupDrag();
    if (openMenuId === id) closeAllMenus();
    wrapper.remove();
    moduleWrappers.delete(id);
    moduleContents.delete(id);
    quotaWrappers.delete(id);
    const menu = moduleMenus.get(id);
    if (menu) {
      menu.remove();
      moduleMenus.delete(id);
    }
  }

  function applyLayoutState() {
    const grid = refs.modulesGrid;
    const parking = refs.parking;
    if (!grid || !parking) return;
    const hiddenSet = new Set(layoutConfig.hidden);
    const desired = [];
    for (const id of layoutConfig.order) {
      const wrapper = moduleWrappers.get(id);
      if (!wrapper) continue;
      const isHidden = hiddenSet.has(id) || (id === 'scope' && scopeUnavailable);
      const span = resolveSpan(id, layoutConfig.spans[id]);
      wrapper.style.setProperty('--kcm-span', String(span));
      wrapper.dataset.span = span <= 6 ? 'half' : 'full';
      wrapper.hidden = isHidden;
      const badge = wrapper.querySelector('.kcm-uc-module-badge');
      if (badge) badge.title = m()['layout.moduleSettings'];
      if (isHidden) {
        if (wrapper.parentNode !== parking) parking.appendChild(wrapper);
      } else {
        desired.push(wrapper);
      }
    }
    let cursor = grid.firstElementChild;
    for (const wrapper of desired) {
      if (wrapper === cursor) {
        cursor = cursor.nextElementSibling;
        continue;
      }
      grid.insertBefore(wrapper, cursor);
    }
    for (const child of [...grid.children]) {
      if (child.classList?.contains('kcm-uc-module') && !desired.includes(child)) parking.appendChild(child);
    }
    if (layoutEditing) renderHiddenTray();
  }

  function buildSkeleton() {
    const msg = m();
    layoutConfig = readLayoutConfig(layoutStorage(), { quotaIds: [] });
    root = element(doc, 'div', 'kcm-uc-root');
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', msg['entry.label']);
    inner = element(doc, 'div', 'kcm-uc-inner');
    root.appendChild(inner);

    const header = element(doc, 'div', 'kcm-uc-header');
    const left = element(doc, 'div', 'kcm-uc-header-left');
    const titleWrap = element(doc, 'div');
    refs.title = element(doc, 'h1', 'kcm-uc-title', msg['entry.label']);
    refs.subtitle = element(doc, 'div', 'kcm-uc-subtitle', msg['head.subtitle']);
    titleWrap.append(refs.title, refs.subtitle);
    left.appendChild(titleWrap);

    const right = element(doc, 'div', 'kcm-uc-header-right');
    const rangeSeg = element(doc, 'div', 'kcm-uc-seg kcm-uc-range-seg');
    for (const key of ['7d', '30d', 'all']) {
      const label = key === '7d' ? msg['range.7d'] : key === '30d' ? msg['range.30d'] : msg['range.all'];
      const btn = makeSegButton(label, key === rangePreset, () => {
        rangePreset = key;
        syncRangeButtons();
        callbacks.onRangeChange({ type: key });
      });
      btn.dataset.range = key;
      rangeSeg.appendChild(btn);
    }
    refs.rangeSeg = rangeSeg;
    refs.dateToggle = button(doc, 'kcm-uc-btn kcm-uc-date-toggle', msg['range.date']);
    refs.dateToggle.setAttribute('aria-expanded', 'false');
    refs.dateToggle.addEventListener('click', () => {
      const willOpen = refs.dateBar.hidden;
      if (willOpen) {
        const bounds = lastModel?.range || lastModel?.merged?.range || {};
        if (refs.dateFrom && !refs.dateFrom.value && bounds.fromDay) refs.dateFrom.value = bounds.fromDay;
        if (refs.dateTo && !refs.dateTo.value && bounds.toDay) refs.dateTo.value = bounds.toDay;
      }
      refs.dateBar.hidden = !willOpen;
      refs.dateToggle.classList.toggle('is-open', willOpen);
      refs.dateToggle.setAttribute('aria-expanded', String(willOpen));
    });
    const refresh = makeRefreshBtn(doc, 'kcm-uc-btn kcm-uc-refresh', msg['page.refresh'], () => {
      callbacks.onDiscoverNew();
    });
    refresh.classList.add('kcm-uc-refresh-labeled');
    refresh.appendChild(element(doc, 'span', '', msg['page.refresh']));
    refs.refreshBtn = refresh;
    refs.settingsBtn = button(doc, 'kcm-uc-btn kcm-uc-open-settings', msg['page.settings']);
    refs.settingsBtn.addEventListener('click', openSettings);
    refs.layoutToggle = button(doc, 'kcm-uc-btn kcm-uc-layout-toggle', msg['page.customizeLayout']);
    refs.layoutToggle.addEventListener('click', () => setLayoutEditing(!layoutEditing));
    right.append(rangeSeg, refs.dateToggle, refresh, refs.settingsBtn, refs.layoutToggle);
    header.append(left, right);
    inner.appendChild(header);

    const controlBar = element(doc, 'div', 'kcm-uc-control-bar');
    refs.rangeTitle = element(doc, 'h2', 'kcm-uc-h2 kcm-uc-range-title', rangeTitleText({ rangePreset: '7d' }));
    const basisSeg = element(doc, 'div', 'kcm-uc-seg kcm-uc-basis-seg');
    basisSeg.setAttribute('role', 'group');
    basisSeg.setAttribute('aria-label', msg['basis.group']);
    refs.basisFreshBtn = makeSegButton(msg['basis.fresh'], tokenBasis === 'fresh', () => setTokenBasis('fresh'), 'kcm-uc-basis-btn');
    refs.basisFreshBtn.dataset.basis = 'fresh';
    refs.basisGrossBtn = makeSegButton(msg['basis.gross'], tokenBasis === 'gross', () => setTokenBasis('gross'), 'kcm-uc-basis-btn');
    refs.basisGrossBtn.dataset.basis = 'gross';
    basisSeg.append(refs.basisFreshBtn, refs.basisGrossBtn);
    refs.daysSeg = element(doc, 'div', 'kcm-uc-seg kcm-uc-trend-days');
    refs.trendDayBtns = [];
    for (const days of [7, 15]) {
      const btn = makeSegButton(msg['trend.daysShort'].replace('{n}', String(days)), days === trendDays, () => {
        trendDays = days;
        syncDaysButtons();
        if (lastModel) renderTrend(lastModel);
        callbacks.onTrendDaysChange(days);
      }, 'kcm-uc-trend-btn');
      btn.dataset.days = String(days);
      refs.daysSeg.appendChild(btn);
      refs.trendDayBtns.push([days, btn]);
    }
    refs.trendTotal = element(doc, 'span', 'kcm-uc-trend-total', msg['trend.rangeTotal']);
    refs.controlBar = controlBar;
    const controlRight = element(doc, 'div', 'kcm-uc-control-right');
    const qRefresh = button(doc, 'kcm-uc-btn-plain kcm-uc-quota-refresh', msg['quota.refresh']);
    qRefresh.addEventListener('click', () => callbacks.onRefreshQuota?.());
    controlRight.append(makeSourceTag('source.official'), qRefresh);
    controlBar.append(refs.rangeTitle, basisSeg, refs.daysSeg, refs.trendTotal, controlRight);
    inner.appendChild(controlBar);

    refs.status = element(doc, 'div', 'kcm-uc-status');
    inner.appendChild(refs.status);

    refs.dateBar = element(doc, 'div', 'kcm-uc-date-bar');
    refs.dateBar.hidden = true;
    const from = element(doc, 'input');
    from.type = 'date';
    from.className = 'kcm-uc-date-from';
    from.setAttribute('aria-label', msg['range.from']);
    const to = element(doc, 'input');
    to.type = 'date';
    to.className = 'kcm-uc-date-to';
    to.setAttribute('aria-label', msg['range.to']);
    const applyDate = button(doc, 'kcm-uc-btn kcm-uc-date-apply', msg['range.apply']);
    refs.dateApply = applyDate;
    applyDate.addEventListener('click', () => {
      if (!from.value || !to.value) return;
      rangePreset = 'custom';
      customFromDay = from.value;
      customToDay = to.value;
      syncRangeButtons();
      callbacks.onRangeChange({ type: 'custom', fromDay: from.value, toDay: to.value });
    });
    refs.dateFrom = from;
    refs.dateTo = to;
    refs.dateBar.append(from, to, applyDate);
    inner.appendChild(refs.dateBar);

    refs.layoutEditBar = element(doc, 'div', 'kcm-uc-layout-editbar');
    refs.layoutEditBar.hidden = true;
    refs.layoutEditHint = element(doc, 'span', 'kcm-uc-layout-hint', msg['layout.hint']);
    refs.layoutReset = button(doc, 'kcm-uc-btn kcm-uc-layout-reset', msg['layout.reset']);
    refs.layoutReset.addEventListener('click', () => {
      closeAllMenus();
      layoutConfig = resetLayoutConfig({ quotaIds: currentQuotaIds });
      persistLayout();
      applyLayoutState();
    });
    refs.layoutEditBar.append(refs.layoutEditHint, refs.layoutReset);
    inner.appendChild(refs.layoutEditBar);

    refs.hiddenTray = element(doc, 'div', 'kcm-uc-hidden-tray');
    refs.hiddenTray.hidden = true;
    inner.appendChild(refs.hiddenTray);

    refs.modulesGrid = element(doc, 'div', 'kcm-uc-modules');
    refs.parking = element(doc, 'div', 'kcm-uc-module-parking');
    refs.parking.hidden = true;
    for (const id of FIXED_MODULE_IDS) {
      refs.modulesGrid.appendChild(ensureModuleWrapper(id));
    }

    const todayCard = element(doc, 'div', 'kcm-uc-today-card');
    const todayHead = element(doc, 'div', 'kcm-uc-module-head');
    const todayLeft = element(doc, 'div', 'kcm-uc-panel-head-left');
    refs.todayTitle = element(doc, 'h3', 'kcm-uc-h2', msg['sec.todayTitle']);
    refs.todayHint = element(doc, 'span', 'kcm-uc-hint', msg['sec.todayFixedHint']);
    todayLeft.append(refs.todayTitle, refs.todayHint);
    todayHead.append(todayLeft, makeSourceTag('source.ledger'));
    refs.todayStrip = element(doc, 'div', 'kcm-uc-today-strip');
    todayCard.append(todayHead, refs.todayStrip);
    moduleContents.get('today').appendChild(todayCard);

    refs.buckets = element(doc, 'div', 'kcm-uc-buckets');
    const fourBar = element(doc, 'div', 'kcm-uc-four-bar');
    for (const key of BUCKET_KEYS) {
      const seg = element(doc, 'span');
      seg.dataset.bucket = key;
      fourBar.appendChild(seg);
    }
    refs.fourBar = fourBar;
    refs.bucketLegend = element(doc, 'div', 'kcm-uc-bucket-legend');
    refs.buckets.append(fourBar, refs.bucketLegend);
    moduleContents.get('buckets').appendChild(refs.buckets);

    refs.scopeBox = element(doc, 'div', 'kcm-uc-scope-breakdown');
    moduleContents.get('scope').appendChild(refs.scopeBox);

    refs.modelsEff = element(doc, 'section', 'kcm-uc-models-eff kcm-uc-panel-card');
    refs.modelsEff.id = 'kcm-uc-anchor-models';
    moduleContents.get('models').appendChild(refs.modelsEff);

    refs.top = element(doc, 'section', 'kcm-uc-top-sessions kcm-uc-panel-card');
    refs.top.id = 'kcm-uc-anchor-sessions';
    moduleContents.get('sessions').appendChild(refs.top);

    refs.details = element(doc, 'details', 'kcm-uc-details');
    refs.detailsSummary = element(doc, 'summary', '', msg['detail.summary']);
    refs.detailsBody = element(doc, 'div');
    refs.details.append(refs.detailsSummary, refs.detailsBody);
    moduleContents.get('details').appendChild(refs.details);

    refs.paceFoot = element(doc, 'div', 'kcm-uc-pace-foot', msg['quota.paceFoot']);
    inner.append(refs.modulesGrid, refs.parking, refs.paceFoot);

    tooltip = element(doc, 'div', 'kcm-uc-chart-tip');
    tooltip.hidden = true;
    root.appendChild(tooltip);

    applyLayoutState();
    syncRangeButtons();
    syncDaysButtons();
    syncBasisButtons();
  }

  function ensureModuleMenu(id) {
    let menu = moduleMenus.get(id);
    if (menu) return menu;
    const wrapper = moduleWrappers.get(id);
    if (!wrapper) return null;
    const msg = m();
    menu = element(doc, 'div', 'kcm-uc-module-menu');
    menu.hidden = true;
    menu.setAttribute('role', 'menu');
    menu.addEventListener('click', (event) => event.stopPropagation());
    menu.appendChild(element(doc, 'div', 'kcm-uc-module-menu-title', msg['layout.moduleSettings']));
    menu.appendChild(element(doc, 'div', 'kcm-uc-module-menu-label', msg['layout.width']));
    for (const [value, labelKey] of [['default', 'layout.widthDefault'], ['half', 'layout.widthHalf'], ['full', 'layout.widthFull']]) {
      const option = button(doc, 'kcm-uc-module-menu-item', msg[labelKey]);
      option.dataset.layoutAction = 'span';
      option.dataset.value = value;
      option.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!layoutEditing) return;
        layoutConfig = setModuleSpan(layoutConfig, id, value);
        persistLayout();
        closeAllMenus();
        applyLayoutState();
      });
      menu.appendChild(option);
    }
    menu.appendChild(element(doc, 'div', 'kcm-uc-module-menu-sep'));
    const hideBtn = button(doc, 'kcm-uc-module-menu-item', msg['layout.hide']);
    hideBtn.dataset.layoutAction = 'hide';
    hideBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!layoutEditing) return;
      layoutConfig = hideModule(layoutConfig, id);
      persistLayout();
      closeAllMenus();
      applyLayoutState();
    });
    menu.appendChild(hideBtn);
    wrapper.appendChild(menu);
    moduleMenus.set(id, menu);
    return menu;
  }

  function syncMenuPressed(id, menu) {
    const current = layoutConfig.spans[id] || 'default';
    for (const option of menu.querySelectorAll('[data-layout-action="span"]')) {
      option.setAttribute('aria-pressed', String(option.dataset.value === current));
    }
  }

  function toggleModuleMenu(id) {
    const wrapper = moduleWrappers.get(id);
    if (!wrapper) return;
    const menu = ensureModuleMenu(id);
    if (!menu) return;
    if (openMenuId === id && !menu.hidden) {
      closeAllMenus();
      return;
    }
    closeAllMenus();
    syncMenuPressed(id, menu);
    menu.hidden = false;
    openMenuId = id;
    wrapper.querySelector('.kcm-uc-module-badge')?.setAttribute('aria-expanded', 'true');
  }

  function closeAllMenus() {
    for (const menu of moduleMenus.values()) menu.hidden = true;
    for (const wrapper of moduleWrappers.values()) {
      wrapper.querySelector('.kcm-uc-module-badge')?.setAttribute('aria-expanded', 'false');
    }
    openMenuId = null;
  }

  function renderHiddenTray() {
    const tray = refs.hiddenTray;
    if (!tray) return;
    tray.replaceChildren();
    tray.hidden = !layoutEditing;
    if (!layoutEditing) return;
    const msg = m();
    tray.appendChild(element(doc, 'div', 'kcm-uc-hidden-title', msg['layout.hiddenTitle']));
    if (!layoutConfig.hidden.length) {
      tray.appendChild(element(doc, 'div', 'kcm-uc-hidden-empty', msg['layout.noHidden']));
      return;
    }
    for (const id of layoutConfig.hidden) {
      const item = element(doc, 'div', 'kcm-uc-hidden-item');
      item.dataset.hiddenModuleId = id;
      item.appendChild(element(doc, 'span', 'kcm-uc-hidden-label', moduleLabel(id)));
      const showBtn = button(doc, 'kcm-uc-btn-plain kcm-uc-hidden-show', msg['layout.show']);
      showBtn.dataset.layoutAction = 'show';
      showBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        layoutConfig = showModule(layoutConfig, id);
        persistLayout();
        applyLayoutState();
      });
      item.appendChild(showBtn);
      tray.appendChild(item);
    }
  }

  function setLayoutEditing(next) {
    layoutEditing = Boolean(next);
    root?.classList.toggle('is-layout-editing', layoutEditing);
    if (refs.layoutToggle) {
      setText(refs.layoutToggle, layoutEditing ? m()['page.doneLayout'] : m()['page.customizeLayout']);
      refs.layoutToggle.classList.toggle('is-active', layoutEditing);
    }
    if (refs.layoutEditBar) refs.layoutEditBar.hidden = !layoutEditing;
    for (const wrapper of moduleWrappers.values()) {
      const badge = wrapper.querySelector('.kcm-uc-module-badge');
      if (badge) badge.tabIndex = layoutEditing ? 0 : -1;
    }
    if (!layoutEditing) {
      closeAllMenus();
      cleanupDrag();
    }
    renderHiddenTray();
  }

  function beginModuleDrag(event) {
    if (!layoutEditing || event.button !== 0 || event.isPrimary === false) return;
    if (dragState) return;
    const target = event.target;
    if (target?.closest?.('button,input,select,textarea,a,summary,label,.kcm-uc-module-menu')) return;
    const wrapper = target?.closest?.('.kcm-uc-module');
    if (!wrapper || !moduleWrappers.has(wrapper.dataset?.moduleId)) return;
    event.preventDefault?.();
    const fromMouse = event.type === 'mousedown';
    const pointerId = !fromMouse && Number.isFinite(Number(event.pointerId)) ? Number(event.pointerId) : null;
    if (pointerId !== null) {
      try { wrapper.setPointerCapture?.(pointerId); } catch { /* 忽略 */ }
    }
    dragState = {
      wrapper,
      pointerId,
      fromMouse,
      startX: Number(event.clientX) || 0,
      startY: Number(event.clientY) || 0,
      lastX: Number(event.clientX) || 0,
      lastY: Number(event.clientY) || 0,
      active: false
    };
  }

  function placeDraggedModule(grid, wrapper, x, y) {
    const candidates = [...grid.children].filter((el) =>
      el !== wrapper &&
      el.classList?.contains('kcm-uc-module') &&
      !el.hidden &&
      !layoutConfig.hidden.includes(el.dataset.moduleId)
    );
    if (!candidates.length) {
      grid.appendChild(wrapper);
      return;
    }
    const measure = (el) => {
      const r = el.getBoundingClientRect();
      const left = Number(r.left) || 0;
      const top = Number(r.top) || 0;
      const width = Number(r.width) || (Number(r.right) - left) || 0;
      const height = Number(r.height) || (Number(r.bottom) - top) || 0;
      const right = Number.isFinite(Number(r.right)) ? Number(r.right) : left + width;
      const bottom = Number.isFinite(Number(r.bottom)) ? Number(r.bottom) : top + height;
      return { left, top, width, height, right, bottom };
    };
    let target = null;
    let rect = null;
    for (const candidate of candidates) {
      const r = measure(candidate);
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        target = candidate;
        rect = r;
        break;
      }
    }
    if (!target) {
      let best = Infinity;
      for (const candidate of candidates) {
        const r = measure(candidate);
        const distance = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
        if (distance < best) {
          best = distance;
          target = candidate;
          rect = r;
        }
      }
    }
    const insideY = y >= rect.top && y <= rect.bottom;
    const before = insideY ? x <= rect.left + rect.width / 2 : y <= rect.top + rect.height / 2;
    const reference = before ? target : target.nextSibling;
    if (reference !== wrapper) grid.insertBefore(wrapper, reference || null);
  }

  function layoutPointerMatches(event) {
    if (!dragState) return false;
    const isPointer = typeof event.type === 'string' && event.type.startsWith('pointer');
    if (dragState.fromMouse) return !isPointer;
    if (!isPointer) return true;
    if (dragState.pointerId === null) return true;
    return Number(event.pointerId) === dragState.pointerId;
  }

  function handleLayoutPointerMove(event) {
    if (!layoutPointerMatches(event)) return;
    const x = Number(event.clientX) || 0;
    const y = Number(event.clientY) || 0;
    dragState.lastX = x;
    dragState.lastY = y;
    if (!dragState.active) {
      if (Math.hypot(x - dragState.startX, y - dragState.startY) < 5) return;
      dragState.active = true;
      closeAllMenus();
      dragState.wrapper.classList.add('is-dragging');
    }
    dragState.wrapper.style.transform = `translate(${x - dragState.startX}px, ${y - dragState.startY}px)`;
  }

  function handleLayoutPointerEnd(event) {
    if (!layoutPointerMatches(event)) return;
    const state = dragState;
    const wasActive = state.active;
    cleanupDrag();
    if (wasActive) armClickSuppression();
    if (!wasActive || !layoutEditing || !refs.modulesGrid) return;
    const x = Number.isFinite(Number(event?.clientX)) ? Number(event.clientX) : state.lastX;
    const y = Number.isFinite(Number(event?.clientY)) ? Number(event.clientY) : state.lastY;
    const grid = refs.modulesGrid;
    placeDraggedModule(grid, state.wrapper, x, y);
    const visibleIds = [...grid.children]
      .filter((el) => el.classList?.contains('kcm-uc-module') && !el.hidden)
      .map((el) => el.dataset.moduleId);
    layoutConfig = {
      ...layoutConfig,
      order: reorderVisibleOrder(layoutConfig.order, layoutConfig.hidden, visibleIds)
    };
    persistLayout();
    applyLayoutState();
  }

  function disarmClickSuppression() {
    if (!clickSuppressCleanup) return;
    const cleanup = clickSuppressCleanup;
    clickSuppressCleanup = null;
    cleanup();
  }

  function armClickSuppression() {
    disarmClickSuppression();
    if (!doc?.addEventListener) return;
    const onClick = (ev) => {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      disarmClickSuppression();
    };
    const onNextDown = () => disarmClickSuppression();
    doc.addEventListener('click', onClick, true);
    doc.addEventListener('pointerdown', onNextDown, true);
    doc.addEventListener('mousedown', onNextDown, true);
    clickSuppressCleanup = () => {
      doc.removeEventListener('click', onClick, true);
      doc.removeEventListener('pointerdown', onNextDown, true);
      doc.removeEventListener('mousedown', onNextDown, true);
    };
  }

  function cleanupDrag() {
    const state = dragState;
    if (!state) return;
    dragState = null;
    if (state.pointerId !== null) {
      try { state.wrapper.releasePointerCapture?.(state.pointerId); } catch { /* 忽略 */ }
    }
    state.wrapper.classList.remove('is-dragging');
    state.wrapper.style.transform = '';
  }

  function handleLayoutPointerCancel(event) {
    if (!layoutPointerMatches(event)) return;
    cleanupDrag();
  }

  function handleLayoutLostPointerCapture(event) {
    if (!dragState || dragState.fromMouse || dragState.pointerId === null) return;
    if (event.target && event.target !== dragState.wrapper) return;
    if (event.pointerId !== undefined && Number(event.pointerId) !== dragState.pointerId) return;
    cleanupDrag();
  }

  function handleWindowBlur() {
    if (dragState) cleanupDrag();
  }

  function handleLayoutDocClick() {
    if (openMenuId !== null) closeAllMenus();
  }

  function handleLayoutKeydown(event) {
    if (event.key !== 'Escape' || backdrop) return;
    if (openMenuId !== null) {
      closeAllMenus();
      event.stopPropagation();
      return;
    }
    if (layoutEditing) setLayoutEditing(false);
  }

  function syncRangeButtons() {
    if (!refs.rangeSeg) return;
    for (const btn of refs.rangeSeg.querySelectorAll('[data-range]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.range === rangePreset));
    }
    if (refs.dateToggle) {
      const showCustom = rangePreset === 'custom' && Boolean(customFromDay && customToDay);
      refs.dateToggle.classList.toggle('is-active', rangePreset === 'custom');
      setText(refs.dateToggle, showCustom
        ? `${shortDay(customFromDay)}~${shortDay(customToDay)}`
        : m()['range.date']);
    }
  }

  function syncDaysButtons() {
    if (!refs.trendDayBtns) return;
    for (const [days, btn] of refs.trendDayBtns) btn.setAttribute('aria-pressed', String(Number(days) === Number(trendDays)));
  }

  function paceTag(pace, isMonth) {
    const msg = m();
    if (!pace.paceKnown) return null;
    if (pace.risk) return { text: msg['quota.tagRisk'], tone: 'danger' };
    if (!isMonth && pace.paceRatio !== null && pace.paceRatio > 1.2) return { text: msg['quota.tagFast'], tone: 'warn' };
    return { text: msg['quota.tagOk'], tone: 'ok' };
  }

  function renderPaceWindow(parent, title, kind, usedPct, resetMs, pace, isMonth) {
    const msg = m();
    const block = element(doc, 'div', `kcm-uc-pace-window kcm-uc-win-${kind}`);
    const top = element(doc, 'div', 'kcm-uc-pace-top');
    const labelGroup = element(doc, 'div', 'kcm-uc-pace-label-group');
    labelGroup.appendChild(element(doc, 'span', 'kcm-uc-pace-label', title));
    const tag = paceTag(pace, isMonth);
    if (tag) {
      const tagNode = element(doc, 'span', 'kcm-uc-pace-tag', tag.text);
      tagNode.dataset.tone = tag.tone;
      labelGroup.appendChild(tagNode);
    }
    top.appendChild(labelGroup);
    const right = element(doc, 'div', 'kcm-uc-pace-right');
    if (validNumber(usedPct)) right.appendChild(element(doc, 'span', 'kcm-uc-pace-used-tag', msg['quota.used']));
    right.appendChild(element(doc, 'strong', 'kcm-uc-pace-value', validNumber(usedPct) ? `${Math.round(Number(usedPct))}%` : msg['today.noInput']));
    top.appendChild(right);
    block.appendChild(top);

    if (pace.elapsedRatio !== null) {
      const barWrap = element(doc, 'div', 'kcm-uc-pace-bar');
      const fill = element(doc, 'span', 'kcm-uc-pace-fill');
      fill.dataset.tone = tag?.tone || 'ok';
      fill.style.width = `${Math.max(0, Math.min(100, Number(usedPct) || 0))}%`;
      const marker = element(doc, 'span', 'kcm-uc-pace-marker');
      marker.style.left = `${(pace.elapsedRatio * 100).toFixed(2)}%`;
      barWrap.append(fill, marker);
      block.appendChild(barWrap);

      const meta = element(doc, 'div', 'kcm-uc-pace-meta');
      meta.appendChild(element(doc, 'span', '', `${msg['quota.timeElapsed']} ${Math.round(pace.elapsedRatio * 100)}%`));
      meta.appendChild(element(doc, 'span', '', validNumber(resetMs) && Number(resetMs) > 0
        ? `${formatDurationMs(pace.resetInMs)} ${msg['quota.afterReset']}` : ''));
      block.appendChild(meta);

      if (pace.paceKnown && tag && tag.tone !== 'ok') {
        let desc = msg['quota.slightlyFaster'];
        if (pace.projectedExhaustMs !== null && validNumber(resetMs) && pace.projectedExhaustMs < Number(resetMs) - 5 * 60_000) {
          desc = msg['quota.projectedExhaust'].replace('{dur}', formatDurationMs(Math.max(0, pace.projectedExhaustMs - Date.now())));
        }
        block.appendChild(element(doc, 'div', 'kcm-uc-pace-desc', desc));
      }
    } else if (validNumber(resetMs) && Number(resetMs) > 0) {
      block.appendChild(element(doc, 'div', 'kcm-uc-pace-meta', `${msg['quota.resetAt']} ${new Date(Number(resetMs)).toLocaleString()}`));
    }
    parent.appendChild(block);
  }

  function renderSparklineInto(container, values, color, { zeroBase = true, height = 56, viewWidth = 300, viewHeight = 64, withFill = true } = {}) {
    const { linePoints, areaPath, endX, endY } = sparklineSvgPaths(values, { width: viewWidth, height: viewHeight, pad: 4, zeroBase });
    const svg = svgElement(doc, 'svg', {
      viewBox: `0 0 ${viewWidth} ${viewHeight}`,
      class: withFill ? 'kcm-uc-sparkline' : 'kcm-uc-trace-sparkline',
      preserveAspectRatio: 'none',
      'aria-hidden': 'true'
    });
    if (withFill && areaPath) {
      sparkGradientSeq += 1;
      const gid = `kcm-uc-spark-g-${sparkGradientSeq}`;
      const defs = svgElement(doc, 'defs');
      const grad = svgElement(doc, 'linearGradient', { id: gid, x1: '0', y1: '0', x2: '0', y2: '1' });
      grad.appendChild(svgElement(doc, 'stop', { offset: '0%', 'stop-color': color, 'stop-opacity': '0.22' }));
      grad.appendChild(svgElement(doc, 'stop', { offset: '100%', 'stop-color': color, 'stop-opacity': '0.02' }));
      defs.appendChild(grad);
      svg.appendChild(defs);
      svg.appendChild(svgElement(doc, 'path', { d: areaPath, fill: `url(#${gid})`, stroke: 'none' }));
    }
    if (linePoints) {
      svg.appendChild(svgElement(doc, 'polyline', {
        points: linePoints, fill: 'none', stroke: color, 'stroke-width': withFill ? 1.8 : 1.6,
        'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke'
      }));
      if (endX !== null) {
        svg.appendChild(svgElement(doc, 'circle', { cx: endX, cy: endY, r: withFill ? 2.8 : 2.4, fill: color }));
      }
    }
    container.appendChild(svg);
    void height;
  }

  function renderQuotaPace(model) {
    const msg = m();
    const rows = Array.isArray(model.sharedQuota?.kimiRows) ? model.sharedQuota.kimiRows.filter(Boolean) : [];
    const rowMap = new Map();
    for (const row of rows) {
      const id = String(row.id ?? row.label ?? '');
      if (id && !rowMap.has(id)) rowMap.set(id, row);
    }
    currentQuotaIds = [...rowMap.keys()];

    if (!currentQuotaIds.length) {
      for (const id of [...quotaWrappers.keys()]) {
        if (id !== 'quota:empty') removeModuleWrapper(id);
      }
      const wrapper = ensureModuleWrapper('quota:empty');
      const content = moduleContents.get('quota:empty');
      content.replaceChildren();
      const emptyCard = element(doc, 'div', 'kcm-uc-quota-head-card');
      emptyCard.appendChild(element(doc, 'p', 'kcm-uc-muted', msg['quota.empty']));
      content.appendChild(emptyCard);
      wrapper.dataset.kind = 'quota';
    } else {
      for (const id of [...quotaWrappers.keys()]) {
        if (!id.startsWith('quota:') || id === 'quota:empty') removeModuleWrapper(id);
        else if (!rowMap.has(id.slice('quota:'.length))) removeModuleWrapper(id);
      }
      const now = Date.now();
      const byCh = model.quotaSamplesByChannel;
      for (const [id, row] of rowMap) {
        const isActive = model.activeChannelId ? id === String(model.activeChannelId) : row.active === true;
        const card = element(doc, 'div', `kcm-uc-channel-card${isActive ? ' is-active' : ''}`);
        card.dataset.channelId = id;

        const cHead = element(doc, 'div', 'kcm-uc-channel-head');
        const titleText = row.stale ? `~${row.label || row.id || 'Kimi'}` : String(row.label || row.id || 'Kimi');
        cHead.appendChild(element(doc, 'span', 'kcm-uc-channel-title', titleText));
        const badgeRow = element(doc, 'div', 'kcm-uc-channel-badge-row');
        if (row.stale) badgeRow.appendChild(element(doc, 'span', 'kcm-uc-stale-note', msg['quota.stale']));
        if (isActive) badgeRow.appendChild(element(doc, 'span', 'kcm-uc-current-pill', msg['quota.currentChannel']));
        cHead.appendChild(badgeRow);
        card.appendChild(cHead);

        const samples = byCh && Array.isArray(byCh[id]) ? byCh[id] : (row.id === 'kimi-current' && Array.isArray(model.quotaSamples) ? model.quotaSamples : []);
        const cleanSamples = samples.filter((s) => s && Number.isFinite(Number(s.t)) && Number.isFinite(Number(s.pct)));
        const p5 = computeWindowPace({
          usedPct: row.fiveHourPct,
          resetMs: row.fiveHourResetMs,
          windowMs: MIN_FIVE_HOUR_MS,
          now,
          samples: cleanSamples
        });
        renderPaceWindow(card, msg['quota.window5h'], '5h', row.fiveHourPct, row.fiveHourResetMs, p5, false);

        if (validNumber(row.monthPct)) {
          const pm = computeWindowPace({
            usedPct: row.monthPct,
            resetMs: row.monthResetMs,
            windowMs: monthWindowMs(Number(row.monthResetMs), now, readBillingAnchorDay()),
            now,
            minRiskUsedPct: 80,
            samples: []
          });
          renderPaceWindow(card, msg['quota.windowMonth'], 'month', row.monthPct, row.monthResetMs, pm, true);
        }

        const sparkRow = element(doc, 'div', 'kcm-uc-channel-spark');
        sparkRow.appendChild(element(doc, 'span', '', cleanSamples.length >= 2 ? msg['quota.spark6h'] : msg['quota.sampleCollecting']));
        if (cleanSamples.length >= 2) {
          renderSparklineInto(sparkRow, cleanSamples.map((s) => Number(s.pct)), 'var(--uc-accent)', { withFill: false, viewWidth: 120, viewHeight: 26 });
        }
        card.appendChild(sparkRow);
        ensureModuleWrapper(`quota:${id}`);
        moduleContents.get(`quota:${id}`)?.replaceChildren(card);
      }
    }
    layoutConfig = normalizeLayoutConfig(layoutConfig, { quotaIds: currentQuotaIds });
    applyLayoutState();
  }

  function resolveTodayViewData(model) {
    if (model.todayOverview && typeof model.todayOverview === 'object') {
      const t = model.todayOverview;
      const input = (Number(t.uncachedInput) || 0) + (Number(t.cacheRead) || 0) + (Number(t.cacheWrite) || 0);
      return {
        loading: Boolean(t.loading),
        totalTokens: Number(t.totalTokens) || 0,
        newTokens: Number(t.newTokens) || 0,
        cacheRead: Number(t.cacheRead) || 0,
        cacheHitPercent: t.cacheHitPercent !== undefined && t.cacheHitPercent !== null && Number.isFinite(Number(t.cacheHitPercent))
          ? Number(t.cacheHitPercent)
          : (input > 0 ? (Number(t.cacheRead) || 0) / input * 100 : null)
      };
    }
    const merged = model.merged || {};
    const todayKey = merged.todayKey || '';
    const item = (Array.isArray(merged.dailySeries) ? merged.dailySeries : []).find((d) => d.day === todayKey);
    const b = item?.b || [0, 0, 0, 0];
    const input = (Number(b[0]) || 0) + (Number(b[1]) || 0) + (Number(b[2]) || 0);
    return {
      loading: false,
      totalTokens: sum4(b),
      newTokens: (Number(b[0]) || 0) + (Number(b[2]) || 0) + (Number(b[3]) || 0),
      cacheRead: Number(b[1]) || 0,
      cacheHitPercent: input > 0 ? (Number(b[1]) || 0) / input * 100 : null
    };
  }

  function renderTodayStrip(model) {
    const strip = refs.todayStrip;
    strip.replaceChildren();
    const msg = m();
    const t = resolveTodayViewData(model);
    const ds = model.merged?.todayDeepseek || {};
    const wallet = model.sharedQuota?.deepseek;

    const loadingToday = t.loading === true;
    const makeCell = (labelText, extraClass = '') => {
      const cell = element(doc, 'div', `kcm-uc-today-cell ${extraClass}`.trim());
      cell.appendChild(element(doc, 'div', 'kcm-uc-today-label', labelText));
      return cell;
    };

    const c1 = makeCell(msg['today.tokenLabel']);
    c1.appendChild(element(doc, 'div', 'kcm-uc-today-val', loadingToday ? msg['today.loading'] : formatCompactTokens(t.totalTokens)));
    c1.appendChild(element(doc, 'div', 'kcm-uc-today-sub', loadingToday ? msg['status.loading'] : msg['today.newSub'].replace('{v}', formatCompactTokens(t.newTokens))));

    const c2 = makeCell(msg['today.hitLabel']);
    c2.appendChild(element(doc, 'div', 'kcm-uc-today-val', loadingToday ? msg['today.loading'] : (t.cacheHitPercent !== null ? `${t.cacheHitPercent.toFixed(1)}%` : msg['today.noInput'])));
    c2.appendChild(element(doc, 'div', 'kcm-uc-today-sub', loadingToday ? '' : msg['today.cacheReadSub'].replace('{v}', formatCompactTokens(t.cacheRead))));

    const c3 = makeCell(msg['today.dsCostLabel'], 'kcm-uc-today-ds');
    c3.appendChild(element(doc, 'div', 'kcm-uc-today-val kcm-uc-ds-cost', loadingToday ? msg['today.loading'] : `${msg['footer.approx']} ¥${moneyShort(ds.costNano, 2)}`));
    const sub3 = element(doc, 'div', 'kcm-uc-today-sub');
    const dsCalls = Number(ds.calls) || 0;
    const dsCost = Number(ds.costNano) || 0;
    if (loadingToday) {
      sub3.textContent = msg['status.loading'];
    } else if (dsCalls === 0 && dsCost === 0 && model.status !== 'loading') {
      sub3.textContent = msg['today.dsZeroHint'];
    } else {
      sub3.textContent = msg['today.cacheSavedSub'].replace('{v}', moneyShort(ds.cacheSavedNano, 2));
      const pk = (Number(ds.peakCostNano) || 0) + (Number(ds.offPeakCostNano) || 0);
      if (pk > 0) {
        sub3.textContent += ` · ${msg['today.offPeakSub'].replace('{p}', String(Math.round(((Number(ds.offPeakCostNano) || 0) / pk) * 100)))}`;
      }
    }
    c3.appendChild(sub3);

    const c4 = makeCell(msg['today.dsBalanceLabel'], 'kcm-uc-today-balance');
    c4.appendChild(element(doc, 'div', 'kcm-uc-today-val kcm-uc-ds-balance', wallet && validNumber(wallet.total) ? `¥${Number(wallet.total).toFixed(2)}` : msg['today.balanceMissing']));
    const sub4 = element(doc, 'div', 'kcm-uc-today-sub');
    if (wallet && validNumber(wallet.granted) && validNumber(wallet.paid)) {
      sub4.textContent = msg['today.balanceBreakdown'].replace('{g}', Number(wallet.granted).toFixed(2)).replace('{p}', Number(wallet.paid).toFixed(2));
    }
    const balRefresh = makeRefreshBtn(doc, 'kcm-uc-btn-plain kcm-uc-balance-refresh', msg['today.refreshBalance'], () => callbacks.onRefreshBalance());
    sub4.appendChild(balRefresh);
    c4.appendChild(sub4);

    strip.append(c1, c2, c3, c4);
  }

  function renderRangeOverview(model) {
    const msg = m();
    const merged = model.merged || {};
    setText(refs.rangeTitle, rangeTitleText(model));
    renderRangeCards(model, merged, msg);
    renderBuckets(model, merged);
    renderScopeBreakdown(merged, msg);
    applyLayoutState();
  }

  function deltaText(cur, prev, isPercentPoint = false) {
    if (!validNumber(cur) || !validNumber(prev) || Number(prev) <= 0) return '';
    if (isPercentPoint) {
      const diff = Number(cur) - Number(prev);
      if (!Number.isFinite(diff)) return '';
      const sign = diff > 0 ? '↑' : diff < 0 ? '↓' : '';
      return m()['stat.deltaPctPoint'].replace('{sign}', sign ? `${sign} ` : '').replace('{v}', Math.abs(diff).toFixed(1));
    }
    const ratio = ((Number(cur) - Number(prev)) / Number(prev)) * 100;
    if (!Number.isFinite(ratio)) return '';
    const sign = ratio > 0.05 ? '↑' : ratio < -0.05 ? '↓' : '';
    return m()['stat.deltaVsPrev'].replace('{sign}', sign ? `${sign} ` : '').replace('{v}', Math.abs(ratio).toFixed(1));
  }

  function renderRangeCards(model, merged, msg) {
    const targets = [
      moduleContents.get('statTotal'),
      moduleContents.get('statInput'),
      moduleContents.get('statCacheHit'),
      moduleContents.get('statCost')
    ];
    targets.forEach((target) => target?.replaceChildren());
    const k = merged.rangeKpis || { b: merged.bucketTotals || [0, 0, 0, 0], totalTokens: sum4(merged.bucketTotals), effectiveTokens: 0, requests: 0, costNano: 0, cacheSavedNano: 0 };
    const prev = merged.prevRangeKpis || {};
    const hasPrev = model.rangePreset !== 'all' && Number(prev.requests) > 0;
    const b = Array.isArray(k.b) ? k.b : [0, 0, 0, 0];
    const total = sum4(b);
    const eff = validNumber(k.effectiveTokens) ? Number(k.effectiveTokens) : b[0] + b[2] + b[3];
    const cacheShare = total > 0 ? `${((Number(b[1]) || 0) / total * 100).toFixed(1)}%` : '0.0%';

    const daily = Array.isArray(merged.rangeDailySeries) ? merged.rangeDailySeries : (Array.isArray(merged.dailySeries) ? merged.dailySeries : []);
    const bounds = model.range || merged.range || {};
    const inRangeDaily = daily.filter((it) => (!bounds.fromDay || it.day >= bounds.fromDay) && (!bounds.toDay || it.day <= bounds.toDay));
    const daysLimit = model.rangePreset === '7d' ? 7 : model.rangePreset === '30d' ? 30 : inRangeDaily.length || 1;
    const slice = model.rangePreset === 'custom' ? inRangeDaily : (inRangeDaily.length ? inRangeDaily.slice(-daysLimit) : []);
    const startDate = slice.length ? dotDay(slice[0].day) : '';
    const endDate = slice.length ? dotDay(slice[slice.length - 1].day) : '';

    const makeCard = (labelText, sourceKey, target) => {
      const card = element(doc, 'div', 'kcm-uc-stat-card');
      const top = element(doc, 'div', 'kcm-uc-stat-top');
      top.appendChild(element(doc, 'span', 'kcm-uc-stat-label', labelText));
      if (sourceKey) top.appendChild(makeSourceTag(sourceKey));
      card.appendChild(top);
      const sparkWrap = element(doc, 'div', 'kcm-uc-stat-spark');
      const dates = element(doc, 'div', 'kcm-uc-spark-dates');
      dates.append(element(doc, 'span', '', startDate), element(doc, 'span', '', endDate));
      card.append(sparkWrap, dates);
      target?.appendChild(card);
      return { card, top, sparkWrap };
    };

    const c1 = makeCard(msg['stat.totalToken'], '', targets[0]);
    c1.card.dataset.stat = 'total';
    const pair = element(doc, 'div', 'kcm-uc-dual-vals');
    const primaryIsFresh = tokenBasis === 'fresh';
    const mkNum = (tagText, valText, isPrimary) => {
      const item = element(doc, 'div', `kcm-uc-dual-item${isPrimary ? ' is-primary' : ''}`);
      item.appendChild(element(doc, 'span', 'kcm-uc-dual-tag', tagText));
      item.appendChild(element(doc, 'span', `kcm-uc-dual-num${isPrimary ? ' kcm-uc-stat-val' : ''}`, valText));
      return item;
    };
    const grossNode = mkNum(msg['stat.inclCache'], formatCompactTokens(total), !primaryIsFresh);
    const freshNode = mkNum(msg['stat.newToken'], formatCompactTokens(eff), primaryIsFresh);
    pair.append(...(primaryIsFresh ? [freshNode, grossNode] : [grossNode, freshNode]));
    c1.card.insertBefore(pair, c1.sparkWrap);
    c1.card.insertBefore(element(doc, 'div', 'kcm-uc-stat-sub',
      msg['stat.cacheShareSub'].replace('{p}', cacheShare)), c1.sparkWrap);
    if (hasPrev) {
      const dt = deltaText(primaryIsFresh ? eff : total, primaryIsFresh ? (Number(prev.effectiveTokens) || 0) : (Number(prev.totalTokens) || sum4(prev.b)));
      if (dt) c1.top.appendChild(element(doc, 'span', 'kcm-uc-stat-delta', dt));
    }
    renderSparklineInto(c1.sparkWrap, slice.map((it) => (primaryIsFresh ? Number(it.effectiveTokens) || (Number(it.b?.[0]) + Number(it.b?.[2]) + Number(it.b?.[3])) : sum4(it.b))), 'var(--uc-accent)');

    // 卡 2：未缓存输入
    const c2 = makeCard(msg['stat.uncachedInput'], '', targets[1]);
    c2.card.dataset.stat = 'inputOther';
    const v2 = element(doc, 'div', 'kcm-uc-stat-val kcm-uc-stat-single', formatCompactTokens(b[0]));
    c2.card.insertBefore(v2, c2.sparkWrap);
    c2.card.insertBefore(element(doc, 'div', 'kcm-uc-stat-sub',
      `${msg['stat.cacheReadLabel']} ${formatCompactTokens(b[1])} · ${msg['stat.cacheWriteLabel']} ${formatCompactTokens(b[2])}`), c2.sparkWrap);
    if (hasPrev) {
      const dt = deltaText(b[0], prev.b?.[0]);
      if (dt) c2.top.appendChild(element(doc, 'span', 'kcm-uc-stat-delta', dt));
    }
    renderSparklineInto(c2.sparkWrap, slice.map((it) => Number(it.b?.[0]) || 0), '#5b9bd5');

    // 卡 3：缓存命中率
    const c3 = makeCard(msg['stat.cacheHit'], '', targets[2]);
    c3.card.dataset.stat = 'cacheHit';
    c3.card.insertBefore(element(doc, 'div', 'kcm-uc-stat-val kcm-uc-stat-single',
      validNumber(k.cacheHitPercent) ? `${Number(k.cacheHitPercent).toFixed(1)}%` : msg['today.noInput']), c3.sparkWrap);
    c3.card.insertBefore(element(doc, 'div', 'kcm-uc-stat-sub', msg['today.cacheReadSub'].replace('{v}', formatCompactTokens(b[1]))), c3.sparkWrap);
    if (hasPrev && validNumber(prev.cacheHitPercent)) {
      const dt = deltaText(k.cacheHitPercent, prev.cacheHitPercent, true);
      if (dt) c3.top.appendChild(element(doc, 'span', 'kcm-uc-stat-delta', dt));
    }
    renderSparklineInto(c3.sparkWrap, slice.map((it) => {
      const bb = it.b || [0, 0, 0, 0];
      const input = (Number(bb[0]) || 0) + (Number(bb[1]) || 0) + (Number(bb[2]) || 0);
      return input > 0 ? (Number(bb[1]) / input) * 100 : 0;
    }), '#d29922', { zeroBase: false });

    // 卡 4：区间按量估算
    const c4 = makeCard(msg['stat.rangeCost'], 'source.estimate', targets[3]);
    c4.card.dataset.stat = 'cost';
    c4.card.insertBefore(element(doc, 'div', 'kcm-uc-stat-val kcm-uc-stat-single', `${msg['footer.approx']} ¥${moneyShort(k.costNano, 2)}`), c4.sparkWrap);
    let sub4 = msg['stat.costSub'].replace('{s}', moneyShort(Number(k.cacheSavedNano) || 0, 2)).replace('{n}', formatInt(Number(k.requests) || 0));
    const unpricedTotal = (Number(k.unpricedCount) || 0) + (Number(k.unreadableCount) || 0);
    if (unpricedTotal > 0) sub4 += ` · ${msg['stat.unpricedExtra'].replace('{n}', String(unpricedTotal))}`;
    c4.card.insertBefore(element(doc, 'div', 'kcm-uc-stat-sub', sub4), c4.sparkWrap);
    if (hasPrev) {
      const dt = deltaText(k.costNano, prev.costNano);
      if (dt) c4.top.appendChild(element(doc, 'span', 'kcm-uc-stat-delta', dt));
    }
    renderSparklineInto(c4.sparkWrap, slice.map((it) => Number(it.costNano) || 0), '#3fb68b');
  }

  function renderBuckets(model, merged) {
    const buckets = Array.isArray(merged?.rangeKpis?.b) ? merged.rangeKpis.b : (merged?.rangeKpis ? merged.rangeKpis.b : (model.merged?.bucketTotals || [0, 0, 0, 0]));
    const list = Array.isArray(buckets) ? buckets : [0, 0, 0, 0];
    const sum = sum4(list);
    refs.bucketLegend.replaceChildren();
    for (let i = 0; i < 4; i += 1) {
      const value = Number(list[i]) || 0;
      const sharePct = sum > 0 ? (value / sum) * 100 : 0;
      const seg = refs.fourBar.querySelector(`[data-bucket="${BUCKET_KEYS[i]}"]`);
      if (seg) {
        seg.style.width = `${sharePct}%`;
        seg.style.background = BUCKET_COLORS[i];
      }
      const item = element(doc, 'span', 'kcm-uc-bucket-legend-item');
      const swatch = element(doc, 'span', 'kcm-uc-bucket-key');
      swatch.style.background = BUCKET_COLORS[i];
      item.append(swatch, doc.createTextNode(`${m()['bucket.' + BUCKET_KEYS[i]]} ${formatCompactTokens(value)} · ${sharePct.toFixed(1)}%`));
      refs.bucketLegend.appendChild(item);
    }
  }

  function renderScopeBreakdown(merged, msg) {
    const node = refs.scopeBox;
    node.replaceChildren();
    const scopes = merged?.scopeTable || {};
    const mainN = Number(scopes.turnMain) || 0;
    const subAgentN = Number(scopes.turnSub) || 0;
    const otherN = (Number(scopes.session) || 0) + (Number(scopes.prediction) || 0) + (Number(scopes.unassigned) || 0);
    const totalCalls = mainN + subAgentN + otherN;
    scopeUnavailable = totalCalls <= 0;
    if (scopeUnavailable) {
      node.hidden = true;
      return;
    }
    node.hidden = false;
    const head = element(doc, 'div', 'kcm-uc-scope-head');
    head.append(element(doc, 'span', 'kcm-uc-scope-title', msg['scope.barTitle']), makeSourceTag('source.ledger'));
    const bar = element(doc, 'div', 'kcm-uc-scope-bar');
    const legend = element(doc, 'div', 'kcm-uc-scope-legend');
    const parts = [
      { name: msg['scope.mainTurns'], n: mainN, color: BUCKET_COLORS[0] },
      { name: msg['scope.subagents'], n: subAgentN, color: BUCKET_COLORS[1] },
      { name: msg['scope.compactBg'], n: otherN, color: BUCKET_COLORS[2] }
    ];
    for (const part of parts) {
      const pct = (part.n / totalCalls) * 100;
      if (part.n > 0) {
        const seg = element(doc, 'span');
        seg.style.width = `${pct}%`;
        seg.style.background = part.color;
        bar.appendChild(seg);
      }
      legend.appendChild(element(doc, 'span', '', `${part.name} ${pct.toFixed(1)}%`));
    }
    node.append(head, bar, legend);
  }

  function hideTooltip() {
    if (tooltip) tooltip.hidden = true;
  }

  function positionTooltip(anchorEl) {
    if (!tooltip) return;
    let rect;
    try { rect = anchorEl.getBoundingClientRect(); } catch { rect = { left: 0, right: 0, top: 0 }; }
    const viewWidth = doc.defaultView?.innerWidth || 1024;
    const width = tooltip.offsetWidth || 260;
    let left = (rect?.right || 0) + 12;
    if (left + width > viewWidth - 8) left = Math.max(8, (rect?.left || 0) - width - 12);
    tooltip.style.left = `${Math.max(8, left)}px`;
    tooltip.style.top = `${Math.max(8, rect?.top || 8)}px`;
  }

  function showTooltip(bar, item, mode) {
    const msg = m();
    const isHourly = mode === 'hourly';
    const isCost = mode === 'cost';
    if (!tooltip || destroyed) return;
    tooltip.replaceChildren();
    tooltip.appendChild(element(doc, 'div', 'kcm-uc-chart-tip-title', isHourly ? `${item.hour}:00–${item.hour}:59` : item.day));
    for (let i = 0; i < 4; i += 1) {
      tooltip.appendChild(element(doc, 'div', 'kcm-uc-chart-tip-line', `${msg['bucket.' + BUCKET_KEYS[i]]} ${formatInt(item.b?.[i])}`));
    }
    if (isHourly || isCost) {
      tooltip.appendChild(element(doc, 'div', 'kcm-uc-chart-tip-line', `${msg['footer.approx']} ¥${moneyShort(item.costNano, 4)}`));
      if (isHourly && Number.isFinite(item.requests)) tooltip.appendChild(element(doc, 'div', 'kcm-uc-chart-tip-line', `${msg['kpi.requests']} ${formatInt(item.requests)}`));
    } else {
      tooltip.appendChild(element(doc, 'div', 'kcm-uc-chart-tip-line', `${msg['kpi.requests']} ${formatInt(item.requests)} · ${msg['footer.approx']} ¥${moneyShort(item.costNano, 4)}`));
    }
    const models = Array.isArray(item.models) ? item.models.slice(0, 4) : [];
    for (const model of models) {
      const tokens = Number(model.totalTokens) || sum4(model.b);
      const pct = item.totalTokens > 0 ? ` ${((tokens / item.totalTokens) * 100).toFixed(1)}%` : '';
      tooltip.appendChild(element(doc, 'div', 'kcm-uc-chart-tip-line', `${model.label || model.model} ${formatCompactTokens(tokens)}${pct}`));
    }
    tooltip.hidden = false;
    positionTooltip(bar);
  }

  function showHeatTooltip(anchorEl, cell) {
    if (!tooltip || destroyed) return;
    tooltip.replaceChildren();
    tooltip.appendChild(element(doc, 'div', 'kcm-uc-chart-tip-title', cell.key));
    tooltip.appendChild(element(doc, 'div', 'kcm-uc-chart-tip-line',
      cell.total > 0 ? `${formatInt(cell.total)} Token` : m()['heat.noRecord']));
    tooltip.hidden = false;
    positionTooltip(anchorEl);
  }

  function moveBarFocus(bar, direction) {
    const svg = bar.closest('svg');
    const bars = [...(svg?.querySelectorAll('.kcm-uc-bar') || [])];
    const idx = bars.indexOf(bar);
    const next = bars[idx + direction];
    if (!next) return;
    for (const item of bars) item.setAttribute('tabindex', item === next ? '0' : '-1');
    try { next.focus(); } catch { /* 忽略无焦点环境 */ }
  }

  function renderTrend(model) {
    hideTooltip();
    syncDaysButtons();
    const targets = {
      tokens: moduleContents.get('trendTokens'),
      cost: moduleContents.get('trendCost'),
      hourly: moduleContents.get('trendHourly')
    };
    if (!targets.tokens || !targets.cost || !targets.hourly) return;
    Object.values(targets).forEach((target) => target.replaceChildren());

    const msg = m();
    const merged = model.merged || {};
    const series = Array.isArray(merged.dailySeries) ? merged.dailySeries : [];
    const dailyItems = series.slice(-Math.max(1, trendDays));
    const hourlySrc = Array.isArray(merged.hourlySeries) ? merged.hourlySeries : [];
    const hourlyItems = Array.from({ length: 24 }, (_, h) => hourlySrc[h] || { hour: h, b: [0, 0, 0, 0], costNano: 0, totalTokens: 0, requests: 0 });
    const todayKey = merged.todayKey || '';
    const windowTotal = dailyItems.reduce((acc, it) => acc + sum4(it.b), 0);
    setText(refs.trendTotal, `${msg['trend.rangeTotal']} · ${formatCompactTokens(windowTotal)}`);

    let peakHour = -1;
    let peakHourTokens = 0;
    for (const hItem of hourlyItems) {
      const t = sum4(hItem.b);
      if (t > peakHourTokens) { peakHourTokens = t; peakHour = Number(hItem.hour); }
    }
    const hourlyFoot = peakHourTokens > 0
      ? `${msg['trend.peakHour'].replace('{h}', String(peakHour)).replace('{next}', String((peakHour + 1) % 24))} · ${msg['trend.footHourlyRange']}`
      : msg['trend.footHourlyRange'];

    const specs = [
      { mode: 'tokens', title: msg['trend.tokenDay'], sub: msg['trend.subTokensDaily'].replace('{n}', String(trendDays)), items: dailyItems, foot: msg['trend.footTokens'] },
      { mode: 'cost', title: msg['trend.costDay'], sub: msg['trend.subCostDaily'].replace('{n}', String(trendDays)), items: dailyItems, foot: msg['trend.footCost'] },
      { mode: 'hourly', title: msg['trend.hourlyDist'], sub: msg['trend.subHourly'], items: hourlyItems, foot: hourlyFoot }
    ];

    for (const spec of specs) {
      const card = element(doc, 'div', 'kcm-uc-trend-card');
      const head = element(doc, 'div', 'kcm-uc-trend-card-head');
      head.appendChild(element(doc, 'div', 'kcm-uc-trend-card-title', spec.title));

      let modelStacks = null;
      if (spec.mode === 'tokens') {
        const rightHead = element(doc, 'div', 'kcm-uc-trend-controls');
        rightHead.appendChild(element(doc, 'span', 'kcm-uc-trend-card-sub', spec.sub));
        const stackSeg = element(doc, 'div', 'kcm-uc-seg kcm-uc-stack-mode');
        for (const [modeKey, labelKey] of [['model', 'trend.byModel'], ['bucket', 'trend.byBucket']]) {
          const btn = makeSegButton(msg[labelKey], stackMode === modeKey, () => {
            stackMode = modeKey;
            renderTrend(lastModel);
            try { targets.tokens.querySelector(`[data-stack="${stackMode}"]`)?.focus?.({ preventScroll: true }); } catch { /* 忽略 */ }
          }, 'kcm-uc-stack-btn');
          btn.dataset.stack = modeKey;
          stackSeg.appendChild(btn);
        }
        rightHead.appendChild(stackSeg);
        head.appendChild(rightHead);
        const hasModelData = spec.items.some((it) => Array.isArray(it.models) && it.models.length > 0);
        if (stackMode === 'model' && hasModelData) modelStacks = buildModelStackData(spec.items, 5, msg['trend.otherModels']);
      } else {
        head.appendChild(element(doc, 'span', 'kcm-uc-trend-card-sub', spec.sub));
      }
      card.appendChild(head);

      const isHourly = spec.mode === 'hourly';
      const isCost = spec.mode === 'cost';
      const items = spec.items;
      const svg = svgElement(doc, 'svg', { viewBox: '0 0 460 212', role: 'group', 'aria-label': spec.title, 'data-chart': spec.mode });
      const plotLeft = 52;
      const plotWidth = 394;
      const baseline = 168;
      const height = 108;
      const slot = items.length ? plotWidth / items.length : plotWidth;
      const barWidth = Math.max(3, slot * (isHourly ? 0.64 : 0.62));

      const valueOf = (it, idx) => {
        if (isCost) return Number(it.costNano) || 0;
        if (modelStacks) return modelStacks.rows[idx].segments.reduce((acc, seg) => acc + seg.value, 0);
        return sum4(it.b);
      };
      const maxValue = Math.max(0, ...items.map((it, idx) => valueOf(it, idx)));
      const scaleMax = Math.max(1, maxValue);
      const tickText = (v) => (isCost ? costTickLabel(v) : formatCompactTokens(v));

      for (const ratio of [0, 1 / 3, 2 / 3, 1]) {
        const y = Math.round((baseline - ratio * height) * 10) / 10;
        svg.appendChild(svgElement(doc, 'line', { x1: plotLeft, x2: plotLeft + plotWidth, y1: y, y2: y, class: 'kcm-uc-grid-line' }));
        const label = svgElement(doc, 'text', { x: plotLeft - 6, y: y + 3, class: 'kcm-uc-axis-text kcm-uc-y-tick', 'text-anchor': 'end' });
        label.textContent = tickText(Math.round(scaleMax * ratio));
        svg.appendChild(label);
      }

      items.forEach((item, index) => {
        const v = valueOf(item, index);
        const isToday = !isHourly && Boolean(item.day) && (todayKey ? item.day === todayKey : index === items.length - 1);
        const x = plotLeft + slot * index + (slot - barWidth) / 2;
        const group = svgElement(doc, 'g', {
          class: isToday ? 'kcm-uc-bar is-today' : 'kcm-uc-bar',
          'data-day': isHourly ? `hour-${item.hour}` : item.day,
          tabindex: index === 0 ? '0' : '-1',
          role: 'button',
          'aria-label': isHourly ? msg['trend.hourAria'].replace('{h}', String(item.hour)) : `${item.day}${isToday ? msg['trend.todayInProgress'] : ''}`
        });
        if (isCost) {
          const bh = height * ((Number(item.costNano) || 0) / scaleMax);
          if (v > 0) {
            group.appendChild(svgElement(doc, 'rect', { x, y: baseline - bh, width: barWidth, height: Math.max(1, bh), fill: 'var(--uc-accent)' }));
          } else {
            group.appendChild(svgElement(doc, 'rect', { x, y: baseline - 1.5, width: barWidth, height: 1.5, fill: 'rgba(128,128,128,0.28)' }));
          }
        } else if (modelStacks) {
          let yCursor = baseline;
          for (const seg of modelStacks.rows[index].segments) {
            const partH = height * (seg.value / scaleMax);
            yCursor -= partH;
            if (partH > 0.3) group.appendChild(svgElement(doc, 'rect', { x, y: yCursor, width: barWidth, height: partH, fill: seg.color }));
          }
          if (v <= 0) group.appendChild(svgElement(doc, 'rect', { x, y: baseline - 1.5, width: barWidth, height: 1.5, fill: 'rgba(128,128,128,0.28)' }));
        } else {
          let yCursor = baseline;
          for (let bIdx = 0; bIdx < 4; bIdx += 1) {
            const partH = height * ((Number(item.b?.[bIdx]) || 0) / scaleMax);
            yCursor -= partH;
            if (partH > 0.3) group.appendChild(svgElement(doc, 'rect', { x, y: yCursor, width: barWidth, height: partH, fill: BUCKET_COLORS[bIdx] }));
          }
          if (sum4(item.b) === 0) group.appendChild(svgElement(doc, 'rect', { x, y: baseline - 1.5, width: barWidth, height: 1.5, fill: 'rgba(128,128,128,0.28)' }));
        }
        group.addEventListener('mouseenter', () => showTooltip(group, item, spec.mode));
        group.addEventListener('focus', () => showTooltip(group, item, spec.mode));
        group.addEventListener('mouseleave', hideTooltip);
        group.addEventListener('blur', hideTooltip);
        group.addEventListener('keydown', (event) => {
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault();
            moveBarFocus(group, event.key === 'ArrowRight' ? 1 : -1);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            hideTooltip();
          }
        });
        svg.appendChild(group);
      });

      if (maxValue > 0 && !isHourly) {
        let peakIdx = 0;
        for (let i = 1; i < items.length; i += 1) {
          if (valueOf(items[i], i) > valueOf(items[peakIdx], peakIdx)) peakIdx = i;
        }
        const peakItem = items[peakIdx];
        const peakX = Math.max(plotLeft + 45, Math.min(plotLeft + plotWidth - 45, plotLeft + slot * peakIdx + slot / 2));
        const peakText = svgElement(doc, 'text', { x: peakX, y: 40, class: 'kcm-uc-peak-label', 'text-anchor': 'middle' });
        peakText.textContent = msg['trend.peak']
          .replace('{day}', shortDay(peakItem.day))
          .replace('{val}', isCost ? `¥${moneyShort(peakItem.costNano, 2)}` : formatCompactTokens(maxValue));
        svg.appendChild(peakText);
      }

      items.forEach((item, index) => {
        const show = isHourly ? item.hour % 6 === 0 : (items.length <= 8 || index % 2 === 0 || index === items.length - 1);
        if (!show) return;
        const cx = plotLeft + slot * index + slot / 2;
        const t = svgElement(doc, 'text', { x: cx, y: 190, class: 'kcm-uc-axis-text', 'text-anchor': 'middle' });
        t.textContent = isHourly ? msg['trend.hourTick'].replace('{h}', String(item.hour)) : shortDay(item.day);
        svg.appendChild(t);
      });

      card.appendChild(svg);
      if (spec.mode === 'tokens') {
        const legend = element(doc, 'div', 'kcm-uc-chart-legend');
        const entries = modelStacks
          ? modelStacks.legend
          : BUCKET_KEYS.map((key, i) => ({ key, label: msg[`bucket.${key}`], color: BUCKET_COLORS[i] }));
        for (const entry of entries) {
          const item = element(doc, 'span');
          const dot = element(doc, 'span', 'kcm-uc-bucket-key');
          dot.style.background = entry.color;
          item.append(dot, doc.createTextNode(entry.label));
          legend.appendChild(item);
        }
        card.appendChild(legend);
      }
      card.appendChild(element(doc, 'div', 'kcm-uc-trend-card-foot', spec.foot));
      targets[spec.mode].appendChild(card);
    }
  }

  function resolveHeatmapViewData(model) {
    if (model.heatmapOverview && typeof model.heatmapOverview === 'object' && model.heatmapOverview.dailyInput) {
      return model.heatmapOverview;
    }
    const merged = model.merged || {};
    const endKey = merged.todayKey || (Array.isArray(merged.dailySeries) && merged.dailySeries.length ? merged.dailySeries[merged.dailySeries.length - 1].day : '') || new Date().toISOString().slice(0, 10);
    const dailyInput = {};
    for (const item of (Array.isArray(merged.dailySeries) ? merged.dailySeries : [])) {
      if (!item?.day || item.day > endKey) continue;
      const b = item.b || [0, 0, 0, 0];
      dailyInput[item.day] = { input: (Number(b[0]) || 0) + (Number(b[1]) || 0) + (Number(b[2]) || 0), output: Number(b[3]) || 0 };
    }
    const data = buildHeatmapData(dailyInput, endKey, HEATMAP_DAYS);
    let activeDays = 0;
    let totalTokens = 0;
    let peakDay = null;
    let peakTokens = 0;
    for (const week of data.weeks) {
      for (const cell of week) {
        totalTokens += cell.total;
        if (cell.total > 0) activeDays += 1;
        if (cell.total > peakTokens) { peakTokens = cell.total; peakDay = cell.key; }
      }
    }
    const subTokens = Number(merged.rangeKpis?.subagentTokens) || 0;
    return {
      dayCount: HEATMAP_DAYS,
      endKey,
      dailyInput,
      activeDays,
      totalTokens,
      activeDailyAvgTokens: activeDays > 0 ? Math.round(totalTokens / activeDays) : 0,
      mainSessionTokens: Math.max(0, totalTokens - subTokens),
      subagentTokens: subTokens,
      peakDay,
      peakTokens
    };
  }

  function renderActivity(model) {
    const heatTarget = moduleContents.get('heatmap');
    const summaryTarget = moduleContents.get('rangeSummary');
    if (!heatTarget || !summaryTarget) return;
    heatTarget.replaceChildren();
    summaryTarget.replaceChildren();
    const msg = m();
    const hm = resolveHeatmapViewData(model);
    const { weeks } = buildHeatmapData(hm.dailyInput, hm.endKey, hm.dayCount || HEATMAP_DAYS);

    const left = element(doc, 'div', 'kcm-uc-heatmap-card');
    const lHead = element(doc, 'div', 'kcm-uc-panel-head');
    const lLeft = element(doc, 'div', 'kcm-uc-panel-head-left');
    lLeft.append(element(doc, 'h3', 'kcm-uc-h2', msg['heat.title']), makeSourceTag('source.ledger'));
    lHead.append(lLeft, element(doc, 'span', 'kcm-uc-trend-total', formatCompactTokens(hm.totalTokens || 0)));
    left.appendChild(lHead);

    const body = element(doc, 'div', 'kcm-uc-heat-body');
    body.style.setProperty('--heat-cols', String(weeks.length));
    const monthsRow = element(doc, 'div', 'kcm-uc-heat-months');
    const monthNames = String(msg['heat.monthNames'] || '').split(',');
    let lastMonth = 0;
    weeks.forEach((week, wi) => {
      const key = week?.[0]?.key || '';
      const month = key.length >= 7 ? Number(key.slice(5, 7)) : 0;
      if (month >= 1 && month <= 12 && month !== lastMonth) {
        const span = element(doc, 'span', '', monthNames[month - 1] || '');
        span.style.gridColumn = String(wi + 1);
        monthsRow.appendChild(span);
        lastMonth = month;
      }
    });
    const weekdays = element(doc, 'div', 'kcm-uc-weekday-col kcm-uc-heat-weekdays');
    const weekdayLabels = String(msg['heat.weekdayNames'] || '').split(',');
    for (const label of weekdayLabels) weekdays.appendChild(element(doc, 'span', '', label));

    const grid = element(doc, 'div', 'kcm-uc-heat-grid');
    grid.setAttribute('role', 'group');
    grid.tabIndex = 0;
    grid.setAttribute('aria-label', `${msg['heat.title']} ${formatInt(hm.totalTokens || 0)} Token`);
    const flatCells = [];
    weeks.forEach((week, wi) => {
      const padTop = wi === 0 ? 7 - week.length : 0;
      const padBottom = wi === weeks.length - 1 ? 7 - week.length : 0;
      for (let i = 0; i < padTop; i += 1) {
        const blank = element(doc, 'span', 'kcm-uc-heat-cell kcm-uc-heat-blank');
        blank.setAttribute('aria-hidden', 'true');
        grid.appendChild(blank);
      }
      for (const cell of week) {
        const el = element(doc, 'span', 'kcm-uc-heat-cell');
        el.dataset.level = String(cell.level);
        el.dataset.cellDate = cell.key;
        el.setAttribute('role', 'img');
        el.setAttribute('aria-label', cell.total > 0 ? `${cell.key} ${formatInt(cell.total)} Token` : `${cell.key} ${msg['heat.noRecord']}`);
        const entry = { key: cell.key, total: cell.total, level: cell.level, el };
        el.addEventListener('mouseenter', () => showHeatTooltip(el, entry));
        el.addEventListener('mouseleave', hideTooltip);
        flatCells.push(entry);
        grid.appendChild(el);
      }
      for (let i = 0; i < padBottom; i += 1) {
        const blank = element(doc, 'span', 'kcm-uc-heat-cell kcm-uc-heat-blank');
        blank.setAttribute('aria-hidden', 'true');
        grid.appendChild(blank);
      }
    });

    let focusIdx = Math.max(0, flatCells.length - 1);
    const paintFocus = (nextIdx, showTip) => {
      if (!flatCells.length) return;
      focusIdx = Math.max(0, Math.min(flatCells.length - 1, nextIdx));
      flatCells.forEach((entry, idx) => entry.el.classList.toggle('is-focus', idx === focusIdx));
      if (showTip) showHeatTooltip(flatCells[focusIdx].el, flatCells[focusIdx]);
    };
    grid.addEventListener('focus', () => { if (flatCells.length) paintFocus(focusIdx, true); });
    grid.addEventListener('blur', () => {
      flatCells.forEach((entry) => entry.el.classList.remove('is-focus'));
      hideTooltip();
    });
    grid.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); paintFocus(focusIdx + 7, true); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); paintFocus(focusIdx - 7, true); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); paintFocus(focusIdx + 1, true); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); paintFocus(focusIdx - 1, true); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hideTooltip(); }
    });

    body.append(monthsRow, weekdays, grid);
    left.appendChild(body);

    const foot = element(doc, 'div', 'kcm-uc-heat-foot');
    const firstDay = weeks[0]?.[0]?.key;
    const lastWeek = weeks[weeks.length - 1];
    const lastDay = lastWeek?.[lastWeek.length - 1]?.key;
    const rangeSuffix = firstDay && lastDay ? ` · ${shortDay(firstDay)} → ${shortDay(lastDay)}` : '';
    foot.appendChild(element(doc, 'span', '', `${msg['heat.independentNote']}${rangeSuffix}`));
    const scale = element(doc, 'span', 'kcm-uc-heat-scale');
    scale.appendChild(element(doc, 'span', '', msg['heat.less']));
    for (let lv = 0; lv <= 4; lv += 1) {
      const sw = element(doc, 'i');
      sw.dataset.level = String(lv);
      scale.appendChild(sw);
    }
    scale.appendChild(element(doc, 'span', '', msg['heat.more']));
    foot.appendChild(scale);
    left.appendChild(foot);

    const right = element(doc, 'div', 'kcm-uc-range-summary-card');
    const rHead = element(doc, 'div', 'kcm-uc-panel-head');
    rHead.append(element(doc, 'h3', 'kcm-uc-h2', msg['heat.summaryTitle']), makeSourceTag('source.ledger'));
    right.appendChild(rHead);
    const list = element(doc, 'div', 'kcm-uc-summary-list');
    const rows = [
      [msg['heat.activeDays'], msg['heat.activeDaysVal'].replace('{a}', String(Number(hm.activeDays) || 0)).replace('{t}', String(hm.dayCount || HEATMAP_DAYS))],
      [msg['heat.dailyAvg'], msg['heat.perDay'].replace('{v}', formatCompactTokens(Number(hm.activeDailyAvgTokens) || 0))],
      [msg['heat.mainAgent'], formatCompactTokens(Number(hm.mainSessionTokens) || 0)],
      [msg['heat.subAgent'], formatCompactTokens(Number(hm.subagentTokens) || 0)],
      [msg['heat.peakDay'], hm.peakDay && Number(hm.peakTokens) > 0 ? `${shortDay(hm.peakDay)} · ${formatCompactTokens(hm.peakTokens)}` : msg['heat.noPeak']]
    ];
    for (const [labelText, valText] of rows) {
      const row = element(doc, 'div', 'kcm-uc-summary-row');
      row.append(element(doc, 'span', 'kcm-uc-summary-label', labelText), element(doc, 'span', 'kcm-uc-summary-val', valText));
      list.appendChild(row);
    }
    right.appendChild(list);
    heatTarget.appendChild(left);
    summaryTarget.appendChild(right);
  }

  function makeTable(headers, widths = null, numericCols = [], sortKeys = null) {
    const wrap = element(doc, 'div', 'kcm-uc-table-wrap');
    const table = element(doc, 'table', widths ? 'kcm-uc-table kcm-uc-table-fixed' : 'kcm-uc-table');
    const thead = element(doc, 'thead');
    const headRow = element(doc, 'tr');
    headers.forEach((h, i) => {
      const th = element(doc, 'th', numericCols.includes(i) ? 'kcm-uc-num-cell' : '');
      if (widths?.[i]) th.style.width = widths[i];
      if (sortKeys?.[i]) {
        const sortBtn = button(doc, 'kcm-uc-th-sort', `${h}${modelSortKey === sortKeys[i] ? (modelSortDir === 'asc' ? ' ↑' : ' ↓') : ''}`);
        sortBtn.dataset.sortKey = sortKeys[i];
        sortBtn.setAttribute('aria-pressed', String(modelSortKey === sortKeys[i]));
        sortBtn.title = m()['models.sortHint'];
        sortBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (modelSortKey === sortKeys[i]) modelSortDir = modelSortDir === 'asc' ? 'desc' : 'asc';
          else {
            modelSortKey = sortKeys[i];
            modelSortDir = sortKeys[i] === 'name' ? 'asc' : 'desc';
          }
          if (lastModel) renderModelsEff(lastModel);
        });
        th.appendChild(sortBtn);
      } else {
        th.textContent = h;
      }
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    const body = element(doc, 'tbody');
    table.append(thead, body);
    wrap.appendChild(table);
    return { wrap, body };
  }

  function renderModelsEff(model) {
    const msg = m();
    const node = refs.modelsEff;
    node.replaceChildren();
    const head = element(doc, 'div', 'kcm-uc-panel-head');
    const left = element(doc, 'div', 'kcm-uc-panel-head-left');
    left.append(element(doc, 'h2', 'kcm-uc-h2', msg['sec.modelsTitle']), element(doc, 'span', 'kcm-uc-hint', rangeTitleText(model)));
    head.append(left, makeSourceTag('source.ledger'));
    node.appendChild(head);

    const groups = Array.isArray(model.merged?.modelGroups) && model.merged.modelGroups.length
      ? model.merged.modelGroups.slice()
      : groupModelsForDisplay(model.merged?.modelsTable || [], {
        kindOf: (_m, row) => row?.kind || 'unpriced'
      });
    const effOf = (item) => {
      const b = Array.isArray(item.b) ? item.b : [0, 0, 0, 0];
      return (Number(b[0]) || 0) + (Number(b[2]) || 0) + (Number(b[3]) || 0);
    };
    const hitOf = (item) => {
      const b = Array.isArray(item.b) ? item.b : [0, 0, 0, 0];
      const input = (Number(b[0]) || 0) + (Number(b[1]) || 0) + (Number(b[2]) || 0);
      return input > 0 ? ((Number(b[1]) || 0) / input) * 100 : -1;
    };
    const valOf = (item) => {
      if (modelSortKey === 'name') return String(item.label || item.model || '');
      if (modelSortKey === 'eff') return effOf(item);
      if (modelSortKey === 'hit') return hitOf(item);
      if (modelSortKey === 'cost') return Number(item.costNano) || 0;
      return sum4(item.b);
    };
    const sorted = groups.sort((a, b) => {
      const va = valOf(a);
      const vb = valOf(b);
      const cmp = typeof va === 'string' ? va.localeCompare(String(vb)) : va - vb;
      return modelSortDir === 'asc' ? cmp : -cmp;
    });
    const allTotal = groups.reduce((acc, item) => acc + sum4(item.b), 0);

    const { wrap, body } = makeTable(
      [msg['detail.colModel'], msg['models.newCol'], msg['models.composeCol'], msg['models.hitCol'], msg['models.shareOnlyCol'], msg['models.costCol']],
      ['25%', '15%', '22%', '14%', '11%', '13%'],
      [1, 3, 4, 5],
      ['name', 'eff', null, 'hit', null, 'cost']
    );

    for (const item of sorted.slice(0, modelsExpanded ? sorted.length : 8)) {
      const b = Array.isArray(item.b) ? item.b : [0, 0, 0, 0];
      const kind = item.kind || 'unpriced';
      const kindText = kind === 'subscription' ? msg['models.kindSub'] : kind === 'priced' ? msg['models.kindPriced'] : kind === 'mixed' ? msg['models.kindMixed'] : msg['models.kindOther'];
      const eff = effOf(item);
      const total = sum4(b);
      const freshRatio = total > 0 ? (eff / total) * 100 : 0;
      const input = (Number(b[0]) || 0) + (Number(b[1]) || 0) + (Number(b[2]) || 0);
      const hitPct = input > 0 ? (Number(b[1]) / input) * 100 : null;
      const sharePct = allTotal > 0 ? (total / allTotal) * 100 : 0;
      const lastText = (kind === 'priced' || kind === 'mixed')
        ? (Number(item.costNano) > 0 ? `${msg['footer.approx']} ¥${moneyShort(item.costNano, 2)}` : msg['models.unpriced'])
        : kind === 'unpriced' ? msg['models.unpriced'] : msg['models.subQuotaText'];

      const tr = element(doc, 'tr');
      const modelCell = element(doc, 'td');
      modelCell.appendChild(element(doc, 'span', 'kcm-uc-model-name', item.label || item.model));
      const kindPill = element(doc, 'span', 'kcm-uc-kind-pill', kindText);
      kindPill.dataset.kind = kind;
      modelCell.appendChild(kindPill);
      modelCell.title = Array.isArray(item.aliases) && item.aliases.length > 1 ? item.aliases.join('、') : String(item.model || '');

      const effCell = element(doc, 'td', 'kcm-uc-num-cell', formatCompactTokens(eff));
      effCell.title = `${msg['models.newCol']} ${formatInt(eff)}`;

      const compCell = element(doc, 'td');
      compCell.title = msg['models.freshShareTitle'];
      const meterRow = element(doc, 'div', 'kcm-uc-meter-row');
      const track = element(doc, 'div', 'kcm-uc-meter-track');
      const fill = element(doc, 'span', 'kcm-uc-meter-fill');
      fill.style.width = `${Math.max(0, Math.min(100, freshRatio)).toFixed(1)}%`;
      track.appendChild(fill);
      meterRow.append(track, element(doc, 'span', 'kcm-uc-meter-text', `${freshRatio.toFixed(0)}%`));
      compCell.appendChild(meterRow);

      const hitCell = element(doc, 'td', 'kcm-uc-num-cell', hitPct !== null ? `${hitPct.toFixed(1)}%` : msg['models.noInput']);
      tr.append(
        modelCell,
        effCell,
        compCell,
        hitCell,
        element(doc, 'td', 'kcm-uc-num-cell', `${sharePct.toFixed(1)}%`),
        element(doc, 'td', 'kcm-uc-num-cell', lastText)
      );
      body.appendChild(tr);
    }
    node.appendChild(wrap);

    if (sorted.length > 8) {
      const foot = element(doc, 'div', 'kcm-uc-top-foot');
      const btn = button(doc, 'kcm-uc-btn-plain kcm-uc-models-expand', modelsExpanded
        ? msg['models.collapse']
        : msg['models.expandAll'].replace('{n}', String(sorted.length)));
      btn.addEventListener('click', () => {
        modelsExpanded = !modelsExpanded;
        renderModelsEff(lastModel);
      });
      foot.appendChild(btn);
      node.appendChild(foot);
    }
  }

  function safeCwdLabel(value) {
    const s = typeof value === 'string' ? value.trim() : '';
    return /^\s*wm_[0-9a-f-]{10,}$/i.test(s) ? '' : s;
  }

  function toggleSessionExpanded(key) {
    if (expandedSessionIds.has(key)) expandedSessionIds.delete(key);
    else expandedSessionIds.add(key);
    if (lastModel) renderTop(lastModel);
  }

  function renderTop(model) {
    const section = refs.top;
    const msg = m();
    const merged = model.merged || {};
    const activeMergedList = topTab === 'sub'
      ? (merged.topSubscriptionSessions?.items || [])
      : (merged.topSessions?.items || []);
    const info = merged.topSessions || { totalSessions: 0, readSessions: 0, excludedCount: 0, failedSessions: 0 };
    const failed = Number(info.failedSessions) || 0;
    const excluded = Number(info.excludedCount) || 0;
    const total = Number(info.totalSessions) || 0;
    const read = Number(info.readSessions) || 0;
    const incomplete = model.status === 'partial' || excluded > 0 || failed > 0 || (total > 0 && read < total);

    const subCount = Array.isArray(merged.topSubscriptionSessions?.items) ? merged.topSubscriptionSessions.items.length : 0;
    const costCount = Array.isArray(merged.topSessions?.items) ? merged.topSessions.items.length : 0;
    const showEmptyHidden = model.status !== 'loading' && subCount === 0 && costCount === 0 && !incomplete;
    section.hidden = showEmptyHidden;
    section.replaceChildren();

    const headRow = element(doc, 'div', 'kcm-uc-panel-head');
    const left = element(doc, 'div', 'kcm-uc-panel-head-left');
    left.append(
      element(doc, 'h2', 'kcm-uc-h2', `${msg['sec.topTitle']}${incomplete ? msg['top.partialSuffix'] : ''}`),
      element(doc, 'span', 'kcm-uc-hint', rangeTitleText(model))
    );
    const rightHead = element(doc, 'div', 'kcm-uc-trend-controls');
    rightHead.appendChild(makeSourceTag('source.ledger'));
    const tabs = element(doc, 'div', 'kcm-uc-seg');
    for (const [key, label] of [['sub', msg['top.tabSub']], ['cost', msg['top.tabCost']]]) {
      const btn = makeSegButton(label, topTab === key, () => {
        topTab = key;
        renderTop(lastModel);
      });
      btn.dataset.topTab = key;
      tabs.appendChild(btn);
    }
    rightHead.appendChild(tabs);
    headRow.append(left, rightHead);
    section.appendChild(headRow);

    if (total > 0 || incomplete) {
      const excludedText = excluded > 0 ? msg['top.excludedSummary'].replace('{n}', String(excluded)) : '';
      section.appendChild(element(doc, 'div', 'kcm-uc-top-info',
        msg['top.readSummary'].replace('{read}', String(read)).replace('{total}', String(total)) + excludedText));
    }
    if (model.status === 'loading') {
      section.appendChild(element(doc, 'p', 'kcm-uc-muted', msg['top.loading']));
      return;
    }
    if (!activeMergedList.length) {
      section.appendChild(element(doc, 'p', 'kcm-uc-muted', topTab === 'sub' ? msg['top.emptySub'] : msg['top.emptyCost']));
      return;
    }

    const isSub = topTab === 'sub';
    const { wrap, body } = makeTable(
      isSub
        ? ['#', msg['top.colSession'], msg['top.colSubTokens'], msg['top.freshDetail'], msg['top.colActions']]
        : ['#', msg['top.colSession'], msg['top.colEstCost'], msg['top.colPricedTokens'], msg['top.colActions']],
      isSub ? ['6%', '50%', '16%', '14%', '14%'] : ['6%', '48%', '18%', '14%', '14%'],
      [2, 3, 4]
    );

    const limit = topExpanded ? 20 : 5;
    const shown = activeMergedList.slice(0, limit);
    const leadMetric = Math.max(1, ...shown.map((it) => isSub ? Number(it.subTokens) || 0 : Number(it.costNano) || 0));

    for (const [idx, item] of shown.entries()) {
      const sid = String(item.sessionId || '');
      const expandKey = `${topTab}:${sid}`;
      const expanded = expandedSessionIds.has(expandKey);
      const tr = element(doc, 'tr', 'kcm-uc-session-row');
      tr.dataset.sessionId = String(item.sessionId || '');
      const numCell = element(doc, 'td');
      const rankWrap = element(doc, 'div', 'kcm-uc-rank-cell');
      const toggleBtn = button(doc, 'kcm-uc-row-toggle', expanded ? '▾' : '▸');
      toggleBtn.setAttribute('aria-expanded', String(expanded));
      toggleBtn.setAttribute('aria-label', msg['top.expandDetail']);
      toggleBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleSessionExpanded(expandKey);
      });
      rankWrap.append(toggleBtn, doc.createTextNode(String(idx + 1)));
      numCell.appendChild(rankWrap);

      const rawCwd = safeCwdLabel(item.cwdName);
      const titleText = typeof item.sessionTitle === 'string' && item.sessionTitle.trim() ? item.sessionTitle.trim() : '';
      const mainText = titleText || rawCwd || String(item.shortId || item.sessionId || '').slice(0, 8);
      const sessionCell = element(doc, 'td', 'kcm-uc-session-cell');
      sessionCell.appendChild(element(doc, 'div', 'kcm-uc-session-title', mainText));
      if (rawCwd && rawCwd !== mainText) sessionCell.appendChild(element(doc, 'div', 'kcm-uc-session-sub', rawCwd));
      sessionCell.title = [titleText, rawCwd].filter(Boolean).join('\n');

      const opsCell = element(doc, 'td');
      const opsWrap = element(doc, 'div', 'kcm-uc-session-ops');
      const track = element(doc, 'div', 'kcm-uc-meter-track');
      track.style.width = '56px';
      const fill = element(doc, 'span', 'kcm-uc-meter-fill');
      const metric = isSub ? Number(item.subTokens) || 0 : Number(item.costNano) || 0;
      fill.style.width = `${Math.max(0, Math.min(100, (metric / leadMetric) * 100)).toFixed(1)}%`;
      track.appendChild(fill);
      const openBtn = button(doc, 'kcm-uc-btn-plain kcm-uc-open-session-btn', msg['top.openSession']);
      openBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        callbacks.onOpenSession(item.sessionId);
      });
      opsWrap.append(track, openBtn);
      opsCell.appendChild(opsWrap);

      tr.addEventListener('click', () => toggleSessionExpanded(expandKey));
      tr.setAttribute('aria-expanded', String(expanded));

      if (isSub) {
        tr.title = msg['top.rowExpandHint'];
        tr.append(
          numCell,
          sessionCell,
          element(doc, 'td', 'kcm-uc-num-cell', formatCompactTokens(item.subTokens)),
          element(doc, 'td', 'kcm-uc-num-cell', formatCompactTokens(item.subEffectiveTokens)),
          opsCell
        );
      } else {
        const g = item.groupNano || { mainTurn: 0, subagent: 0, background: 0 };
        tr.title = `${msg['top.mainTurnCost']} ¥${moneyShort(g.mainTurn, 4)} · ${msg['top.subagentCost']} ¥${moneyShort(g.subagent, 4)} · ${msg['top.bgCost']} ¥${moneyShort(g.background, 4)}`;
        const costCell = `${msg['footer.approx']} ¥${moneyShort(item.costNano, 2)}${item.partial ? ` · ${msg['top.partialFlag']}` : ''}`;
        tr.append(
          numCell,
          sessionCell,
          element(doc, 'td', 'kcm-uc-num-cell', costCell),
          element(doc, 'td', 'kcm-uc-num-cell', formatCompactTokens(item.pricedTokens)),
          opsCell
        );
      }
      body.appendChild(tr);

      if (expanded) {
        const detailTr = element(doc, 'tr', 'kcm-uc-session-detail-row');
        const td = element(doc, 'td');
        td.colSpan = 5;
        if (isSub) {
          const sb = Array.isArray(item.subB) ? item.subB : [0, 0, 0, 0];
          const effSub = (Number(sb[0]) || 0) + (Number(sb[2]) || 0) + (Number(sb[3]) || 0);
          const totalSub = sum4(sb);
          const gridB = element(doc, 'div', 'kcm-uc-detail-buckets');
          BUCKET_KEYS.forEach((key, bi) => {
            const box = element(doc, 'div', 'kcm-uc-detail-bucket');
            box.append(
              element(doc, 'span', 'kcm-uc-detail-bucket-label', msg[`bucket.${key}`]),
              element(doc, 'strong', '', formatInt(sb[bi]))
            );
            gridB.appendChild(box);
          });
          td.appendChild(gridB);
          const ratio = totalSub > 0 ? ((effSub / totalSub) * 100).toFixed(1) : '0.0';
          td.appendChild(element(doc, 'div', 'kcm-uc-detail-note-line', `${msg['top.freshDetail']} ${formatCompactTokens(effSub)}（${ratio}%）· ${msg['top.subNote']}`));
        } else {
          const g = item.groupNano || { mainTurn: 0, subagent: 0, background: 0 };
          const sumG = (Number(g.mainTurn) || 0) + (Number(g.subagent) || 0) + (Number(g.background) || 0);
          const split = element(doc, 'div', 'kcm-uc-cost-split');
          for (const [labelKey, nano, color] of [['top.mainTurnCost', g.mainTurn, BUCKET_COLORS[0]], ['top.subagentCost', g.subagent, BUCKET_COLORS[1]], ['top.bgCost', g.background, BUCKET_COLORS[2]]]) {
            const itemBox = element(doc, 'div', 'kcm-uc-cost-split-item');
            itemBox.appendChild(element(doc, 'span', 'kcm-uc-detail-bucket-label', msg[labelKey]));
            itemBox.appendChild(element(doc, 'strong', '', `${msg['footer.approx']} ¥${moneyShort(nano, 4)}`));
            const pct = sumG > 0 ? ((Number(nano) || 0) / sumG) * 100 : 0;
            const bar = element(doc, 'div', 'kcm-uc-cost-split-bar');
            bar.style.width = `${pct.toFixed(1)}%`;
            bar.style.background = color;
            itemBox.appendChild(bar);
            split.appendChild(itemBox);
          }
          td.appendChild(split);
          td.appendChild(element(doc, 'div', 'kcm-uc-detail-note-line',
            `${msg['top.pricedTokensLine']} ${formatInt(item.pricedTokens)}${item.partial ? ` · ${msg['top.partialDetailNote']}` : ''}`));
        }
        detailTr.appendChild(td);
        body.appendChild(detailTr);
      }
    }
    section.appendChild(wrap);

    if (activeMergedList.length > 5) {
      const foot = element(doc, 'div', 'kcm-uc-top-foot');
      const expandBtn = button(doc, 'kcm-uc-btn-plain kcm-uc-top-expand', topExpanded
        ? msg['models.collapse']
        : msg['top.expandFirst'].replace('{n}', String(Math.min(20, activeMergedList.length))));
      expandBtn.addEventListener('click', () => {
        topExpanded = !topExpanded;
        renderTop(lastModel);
      });
      foot.appendChild(expandBtn);
      section.appendChild(foot);
    }
  }

  function renderDetails(model) {
    const merged = model.merged || {};
    const msg = m();
    const body = refs.detailsBody;
    body.replaceChildren();

    const modelBlock = element(doc, 'div', 'kcm-uc-detail-block');
    modelBlock.appendChild(element(doc, 'h3', '', msg['detail.byModel']));
    const mt = makeTable([msg['detail.colModel'], msg['bucket.inputOther'], msg['bucket.cacheRead'], msg['bucket.cacheWrite'], msg['bucket.output']], null, [1, 2, 3, 4]);
    for (const item of merged.modelsTable || []) {
      const tr = element(doc, 'tr');
      tr.append(element(doc, 'td', '', item.label || item.model), ...[0, 1, 2, 3].map(i => element(doc, 'td', 'kcm-uc-num-cell', formatInt(item.b?.[i]))));
      mt.body.appendChild(tr);
    }
    modelBlock.appendChild(mt.wrap);
    body.appendChild(modelBlock);

    const dayBlock = element(doc, 'div', 'kcm-uc-detail-block');
    dayBlock.appendChild(element(doc, 'h3', '', msg['detail.byDay']));
    const dt = makeTable([msg['detail.colDay'], msg['detail.colFourBuckets'], msg['kpi.requests']], null, [2]);
    const detailDaily = Array.isArray(merged.rangeDailySeries) ? merged.rangeDailySeries : (Array.isArray(merged.dailySeries) ? merged.dailySeries : []);
    const detailBounds = model.range || merged.range || {};
    for (const d of detailDaily.slice().reverse()) {
      if (!d || (detailBounds.fromDay && d.day < detailBounds.fromDay) || (detailBounds.toDay && d.day > detailBounds.toDay)) continue;
      if (!d.hasData && !(Number(d.requests) > 0)) continue;
      const tr = element(doc, 'tr');
      tr.append(
        element(doc, 'td', '', d.day),
        element(doc, 'td', '', (d.b || []).map(formatInt).join(' / ')),
        element(doc, 'td', 'kcm-uc-num-cell', formatInt(d.requests))
      );
      dt.body.appendChild(tr);
    }
    dayBlock.appendChild(dt.wrap);
    body.appendChild(dayBlock);

    const scopeBlock = element(doc, 'div', 'kcm-uc-detail-block');
    scopeBlock.appendChild(element(doc, 'h3', '', msg['detail.scopeSplit']));
    const st = makeTable([msg['detail.scopeSplit'], msg['kpi.requests']], null, [1]);
    for (const key of SCOPE_KEYS) {
      const tr = element(doc, 'tr');
      tr.append(element(doc, 'td', '', msg['detail.scope.' + key]), element(doc, 'td', 'kcm-uc-num-cell', formatInt(merged.scopeTable?.[key])));
      st.body.appendChild(tr);
    }
    scopeBlock.appendChild(st.wrap);
    body.appendChild(scopeBlock);

    const savedAll = element(doc, 'p', 'kcm-uc-detail-note');
    savedAll.textContent = `${msg['detail.allTimeCacheSaved']}：${msg['footer.approx']} ¥${moneyShort(merged.allTimeKpis?.cacheSavedNano, 2)}`;
    body.appendChild(savedAll);
    body.appendChild(element(doc, 'p', 'kcm-uc-detail-note', msg['detail.priceNote']));
    body.appendChild(element(doc, 'p', 'kcm-uc-detail-note', msg['detail.methodology']));
  }

  function renderStatus(model) {
    refs.status.dataset.state = model.status || 'ready';
    if (model.status === 'loading') {
      const done = model.progress?.doneFiles ?? 0;
      const total = model.progress?.totalFiles ?? 0;
      setText(refs.status, `${m()['status.loading']} · ${m()['status.progress'].replace('{done}', done).replace('{total}', total)}`);
    } else if (model.status === 'partial') {
      setText(refs.status, m()['status.partial']);
    } else {
      const info = model.merged?.topSessions || {};
      const parts = [];
      if (Number(info.totalSessions) > 0) {
        parts.push(m()['status.readInfo'].replace('{read}', String(info.readSessions || 0)).replace('{total}', String(info.totalSessions)));
      }
      if (model.lastRefreshAt) {
        const d = new Date(Number(model.lastRefreshAt));
        if (Number.isFinite(d.getTime())) parts.push(m()['status.lastRefresh'].replace('{time}', d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
      }
      setText(refs.status, parts.join(' · '));
    }
  }

  function syncStaticTexts() {
    const msg = m();
    setText(refs.title, msg['entry.label']);
    setText(refs.subtitle, msg['head.subtitle']);
    setText(refs.settingsBtn, msg['page.settings']);
    setText(refs.layoutToggle, layoutEditing ? msg['page.doneLayout'] : msg['page.customizeLayout']);
    setText(refs.layoutEditHint, msg['layout.hint']);
    setText(refs.layoutReset, msg['layout.reset']);
    setText(refs.paceFoot, msg['quota.paceFoot']);
    setText(refs.basisFreshBtn, msg['basis.fresh']);
    setText(refs.basisGrossBtn, msg['basis.gross']);
    setText(refs.todayTitle, msg['sec.todayTitle']);
    setText(refs.todayHint, msg['sec.todayFixedHint']);
    if (refs.rangeSeg) {
      const map = { '7d': msg['range.7d'], '30d': msg['range.30d'], all: msg['range.all'] };
      for (const btn of refs.rangeSeg.querySelectorAll('[data-range]')) setText(btn, map[btn.dataset.range] || '');
    }
    if (refs.trendDayBtns) {
      for (const [days, btn] of refs.trendDayBtns) setText(btn, msg['trend.daysShort'].replace('{n}', String(days)));
    }
    setText(refs.dateApply, msg['range.apply']);
    if (refs.refreshBtn) {
      const labelSpan = refs.refreshBtn.querySelector('span');
      if (labelSpan) setText(labelSpan, msg['page.refresh']);
      refs.refreshBtn.title = msg['page.refresh'];
      refs.refreshBtn.setAttribute('aria-label', msg['page.refresh']);
    }
    setText(refs.detailsSummary, msg['detail.summary']);
    syncRangeButtons();
  }

  function updateSettingsInputs() {
    if (!backdrop) return;
    for (const input of backdrop.querySelectorAll('input[data-setting]')) {
      input.checked = Boolean(lastSettings[input.dataset.setting]);
    }
    const select = backdrop.querySelector('select[data-setting="policyMode"]');
    if (select) select.value = normalizeUcSettings(lastSettings).policyMode;
  }

  function cssAttrValue(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  function captureFocusSnapshot() {
    try {
      const active = doc?.activeElement;
      if (!active || active === doc.body || typeof active.closest !== 'function' || !root?.contains?.(active)) return null;
      if (active.dataset?.sortKey) return `.kcm-uc-th-sort[data-sort-key="${cssAttrValue(active.dataset.sortKey)}"]`;
      if (active.classList?.contains('kcm-uc-module-badge')) {
        const mid = active.closest('.kcm-uc-module')?.dataset?.moduleId || '';
        if (mid) return `.kcm-uc-module[data-module-id="${cssAttrValue(mid)}"] > .kcm-uc-module-badge`;
      }
      if (active.classList?.contains('kcm-uc-open-session-btn') || active.classList?.contains('kcm-uc-row-toggle')) {
        const sid = active.closest('.kcm-uc-session-row')?.dataset?.sessionId || '';
        if (sid) {
          const cls = active.classList.contains('kcm-uc-open-session-btn') ? '.kcm-uc-open-session-btn' : '.kcm-uc-row-toggle';
          return `.kcm-uc-session-row[data-session-id="${cssAttrValue(sid)}"] ${cls}`;
        }
      }
      if (active.dataset?.basis) return `.kcm-uc-seg-btn[data-basis="${cssAttrValue(active.dataset.basis)}"]`;
      if (active.dataset?.topTab) return `.kcm-uc-seg-btn[data-top-tab="${cssAttrValue(active.dataset.topTab)}"]`;
    } catch { /* 忽略 */ }
    return null;
  }

  function restoreFocusSnapshot(selector) {
    if (!selector) return;
    try {
      const active = doc?.activeElement;
      if (active && active !== doc.body && active.isConnected) return;
      const target = root?.querySelector?.(selector);
      if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
    } catch { /* 忽略 */ }
  }

  function update(model) {
    if (destroyed || !mounted || !model) return;
    const focusSnapshot = captureFocusSnapshot();
    lastModel = model;
    if (model.settings) lastSettings = normalizeUcSettings({ ...lastSettings, ...model.settings });
    if (model.rangePreset) {
      rangePreset = model.rangePreset;
      const bounds = model.range || model.merged?.range || {};
      if (rangePreset === 'custom') {
        customFromDay = bounds.fromDay || refs.dateFrom?.value || customFromDay;
        customToDay = bounds.toDay || refs.dateTo?.value || customToDay;
      }
      syncRangeButtons();
    }
    if (model.trendDays && Number(model.trendDays) !== lastPropTrendDays) {
      lastPropTrendDays = Number(model.trendDays);
      trendDays = lastPropTrendDays;
      syncDaysButtons();
    }
    syncStaticTexts();
    syncBasisButtons();
    renderStatus(model);
    renderQuotaPace(model);
    renderTodayStrip(model);
    renderRangeOverview(model);
    renderTrend(model);
    renderActivity(model);
    renderModelsEff(model);
    renderTop(model);
    renderDetails(model);
    applyLayoutState();
    updateSettingsInputs();
    restoreFocusSnapshot(focusSnapshot);
  }

  function mount(container) {
    if (destroyed || mounted || !container) return;
    ensurePageStyles(doc);
    buildSkeleton();
    root.addEventListener('scroll', hideTooltip, { passive: true });
    container.appendChild(root);
    doc.addEventListener('keydown', handleLayoutKeydown);
    doc.addEventListener('click', handleLayoutDocClick);
    doc.addEventListener('pointerdown', beginModuleDrag, true);
    doc.addEventListener('mousedown', beginModuleDrag, true);
    doc.addEventListener('pointermove', handleLayoutPointerMove, true);
    doc.addEventListener('mousemove', handleLayoutPointerMove, true);
    doc.addEventListener('pointerup', handleLayoutPointerEnd, true);
    doc.addEventListener('mouseup', handleLayoutPointerEnd, true);
    doc.addEventListener('pointercancel', handleLayoutPointerCancel, true);
    doc.addEventListener('lostpointercapture', handleLayoutLostPointerCapture, true);
    doc.defaultView?.addEventListener?.('blur', handleWindowBlur);
    mounted = true;
  }

  function clearProbeBoxTimer() {
    if (probeBoxTimer !== null) {
      timers.clearInterval(probeBoxTimer);
      probeBoxTimer = null;
    }
  }

  function renderProbeBox(force = false) {
    if (!probeBoxEl) return;
    const msg = m();
    const zh = isZh();
    const state = callbacks.getCacheProbeState?.() || {};
    const models = Array.isArray(state.models) ? state.models : [];
    const jobs = state.jobs && typeof state.jobs === 'object' ? state.jobs : {};
    const profiles = state.profiles && typeof state.profiles === 'object' ? state.profiles : {};
    const runningModel = String(state.runningModel || '');
    const sig = JSON.stringify({ models, jobs, profiles, runningModel, probeBoxError, probeStartInFlight, zh });
    if (!force && sig === probeBoxSig) return;
    probeBoxSig = sig;

    const title = element(doc, 'div', 'kcm-uc-cache-probe-title', msg['settings.cacheProbe.title']);
    const desc = element(doc, 'div', 'kcm-uc-cache-probe-desc', msg['settings.cacheProbe.desc']);
    probeBoxEl.replaceChildren(title, desc);
    if (probeBoxError) probeBoxEl.appendChild(element(doc, 'div', 'kcm-uc-cache-probe-error', probeBoxError));
    if (!models.length) {
      probeBoxEl.appendChild(element(doc, 'div', 'kcm-uc-cache-probe-desc', msg['settings.cacheProbe.empty']));
      return;
    }

    for (const row of models) {
      const modelAlias = String(row?.model || '');
      if (!modelAlias) continue;
      const job = jobs[modelAlias] || null;
      const prof = computeCacheProfileForModel({ modelKind: 'priced', modelAlias, cacheProfiles: profiles });
      let statusText = '';
      let actionKind = 'start';
      if (job?.status === 'warming') {
        statusText = msg['settings.cacheProbe.status.warming'];
        actionKind = 'cancel';
      } else if (job?.status === 'running') {
        const doneCount = (job.prefixes || []).filter((p) => p?.status === 'done').length;
        statusText = msg['settings.cacheProbe.status.running'].replace('{done}', String(doneCount));
        actionKind = 'cancel';
      } else if (prof?.source === 'measured') {
        statusText = msg['settings.cacheProbe.status.calibrated']
          .replace('{edge}', String(Math.round(prof.edgeStartMs / 60_000)))
          .replace('{cliff}', String(Math.round(prof.cliffStartMs / 60_000)));
        actionKind = 'retest';
      } else if (prof?.source === 'deepseek-default') {
        statusText = msg['settings.cacheProbe.status.default'];
        actionKind = 'test';
      } else {
        statusText = msg['settings.cacheProbe.status.unprofiled'];
        actionKind = 'start';
      }
      if (job && actionKind !== 'cancel') {
        if (job.status === 'error' && job.error) statusText += ` · ${String(job.error).slice(0, 80)}`;
        else if (job.status === 'done' && !job.profile) statusText += ` · ${msg['settings.cacheProbe.status.doneNoProfile']}`;
        else if (job.status === 'cancelled') statusText += ` · ${msg['settings.cacheProbe.status.cancelled']}`;
      }

      const line = element(doc, 'div', 'kcm-uc-cache-probe-row');
      line.dataset.probeModel = modelAlias;
      const nameEl = element(doc, 'span', 'kcm-uc-cache-probe-model', String(row?.label || modelAlias));
      const statusEl = element(doc, 'span', 'kcm-uc-cache-probe-status', statusText);
      const actionsEl = element(doc, 'div', 'kcm-uc-cache-probe-actions');

      if (actionKind === 'cancel') {
        const cancelBtn = button(doc, 'kcm-uc-btn kcm-uc-probe-cancel-btn', msg['settings.cacheProbe.cancel']);
        cancelBtn.addEventListener('click', (ev) => {
          ev?.stopPropagation?.();
          callbacks.onCancelCacheProbe(modelAlias);
          probeBoxError = '';
          renderProbeBox(true);
        });
        actionsEl.appendChild(cancelBtn);
      } else {
        const labelKey = actionKind === 'retest'
          ? 'settings.cacheProbe.retest'
          : actionKind === 'test' ? 'settings.cacheProbe.test' : 'settings.cacheProbe.start';
        const startBtn = button(doc, 'kcm-uc-btn kcm-uc-probe-start-btn', msg[labelKey]);
        startBtn.disabled = Boolean(runningModel) || probeStartInFlight > 0;
        startBtn.addEventListener('click', (ev) => {
          ev?.stopPropagation?.();
          if (probeStartInFlight > 0) return;
          probeBoxError = '';
          probeStartInFlight += 1;
          let res;
          try { res = callbacks.onStartCacheProbe(modelAlias); } catch (err) { probeStartInFlight = Math.max(0, probeStartInFlight - 1); res = { ok: false, error: String(err?.message || '') }; }
          const genAtStart = probeBoxGen;
          Promise.resolve(res).then((out) => {
            probeStartInFlight = Math.max(0, probeStartInFlight - 1);
            if (!probeBoxEl?.isConnected) return;
            if (genAtStart === probeBoxGen && out && out.ok === false) probeBoxError = String(out.error || msg['settings.cacheProbe.failed']);
            renderProbeBox(true);
          }).catch(() => {
            probeStartInFlight = Math.max(0, probeStartInFlight - 1);
            if (!probeBoxEl?.isConnected) return;
            if (genAtStart === probeBoxGen) probeBoxError = msg['settings.cacheProbe.failed'];
            renderProbeBox(true);
          });
          renderProbeBox(true);
        });
        actionsEl.appendChild(startBtn);
      }
      line.append(nameEl, statusEl, actionsEl);
      probeBoxEl.appendChild(line);
    }
  }

  function closeSettings() {
    probeBoxGen += 1;
    clearProbeBoxTimer();
    probeBoxEl = null;
    probeBoxSig = '';
    if (!backdrop) return;
    if (modalKeydownHandler) {
      doc.removeEventListener('keydown', modalKeydownHandler);
      modalKeydownHandler = null;
    }
    backdrop.remove();
    backdrop = null;
    if (refs.settingsBtn?.isConnected) {
      try { refs.settingsBtn.focus({ preventScroll: true }); } catch { refs.settingsBtn.focus?.(); }
    }
  }

  function appendCheckboxSetting(groupNode, [key, shortKey, descKey]) {
    const label = element(doc, 'label', 'kcm-uc-setting');
    const top = element(doc, 'div', 'kcm-uc-setting-top');
    const checkbox = element(doc, 'input');
    checkbox.type = 'checkbox';
    checkbox.dataset.setting = key;
    checkbox.checked = Boolean(lastSettings[key]);
    checkbox.addEventListener('change', () => {
      lastSettings = normalizeUcSettings({ ...lastSettings, [key]: checkbox.checked });
      callbacks.onSettingsChange({ ...lastSettings });
    });
    top.append(checkbox, element(doc, 'span', '', m()[shortKey]));
    label.append(top, element(doc, 'div', 'kcm-uc-setting-desc', m()[descKey]));
    groupNode.appendChild(label);
  }

  function openSettings() {
    if (destroyed || backdrop) return;
    probeBoxGen += 1;
    const msg = m();
    backdrop = element(doc, 'div', 'kcm-uc-modal-backdrop');
    try { backdrop.style.colorScheme = root?.style?.colorScheme || ''; } catch { /* 忽略 */ }
    const modal = element(doc, 'div', 'kcm-uc-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', msg['settings.title']);
    modal.appendChild(element(doc, 'h2', '', msg['settings.title']));

    for (const groupDef of SETTING_GROUPS) {
      const groupNode = element(doc, 'section', 'kcm-uc-setting-group');
      groupNode.appendChild(element(doc, 'h3', '', msg[groupDef.titleKey]));
      for (const def of groupDef.items) appendCheckboxSetting(groupNode, def);
      if (groupDef.withPolicy) {
        const policyLabel = element(doc, 'label', 'kcm-uc-setting kcm-uc-policy-setting');
        const policySelect = element(doc, 'select');
        policySelect.dataset.setting = 'policyMode';
        for (const mode of ['steady', 'balanced', 'saving']) {
          const opt = element(doc, 'option', '', msg[`settings.policyMode.${mode}`] || mode);
          opt.value = mode;
          policySelect.appendChild(opt);
        }
        policySelect.value = normalizeUcSettings(lastSettings).policyMode;
        policySelect.addEventListener('change', () => {
          lastSettings = normalizeUcSettings({ ...lastSettings, policyMode: policySelect.value });
          policySelect.value = lastSettings.policyMode;
          callbacks.onSettingsChange({ ...lastSettings });
        });
        policyLabel.append(element(doc, 'span', '', msg['settings.policyMode']), policySelect);
        groupNode.appendChild(policyLabel);
      }
      modal.appendChild(groupNode);
    }

    const probeGroup = element(doc, 'section', 'kcm-uc-setting-group kcm-uc-probe-group');
    if (!hasProbeCallbacks) probeGroup.appendChild(element(doc, 'h3', '', msg['settings.group.cacheProbe']));
    if (hasProbeCallbacks) {
      probeBoxEl = element(doc, 'div', 'kcm-uc-cache-probe-box');
      probeGroup.appendChild(probeBoxEl);
    }
    modal.appendChild(probeGroup);

    const ledgerGroup = element(doc, 'section', 'kcm-uc-setting-group');
    ledgerGroup.append(element(doc, 'h3', '', msg['settings.group.ledger']), element(doc, 'div', 'kcm-uc-setting-desc', msg['settings.rebuildDesc']));
    modal.appendChild(ledgerGroup);

    if (hasProbeCallbacks && probeBoxEl) {
      probeBoxError = '';
      probeBoxSig = '';
      renderProbeBox(true);
      clearProbeBoxTimer();
      probeBoxTimer = timers.setInterval(() => {
        if (!probeBoxEl || !probeBoxEl.isConnected) {
          clearProbeBoxTimer();
          return;
        }
        renderProbeBox(false);
      }, 5000);
    }
    const actions = element(doc, 'div', 'kcm-uc-modal-actions');
    const rebuild = button(doc, 'kcm-uc-btn kcm-uc-rebuild-index', msg['page.rebuildIndex']);
    rebuild.addEventListener('click', () => callbacks.onRebuildIndex());
    const close = button(doc, 'kcm-uc-btn kcm-uc-close-settings', msg['settings.close']);
    close.addEventListener('click', closeSettings);
    actions.append(rebuild, close);
    modal.appendChild(actions);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) closeSettings();
    });
    modalKeydownHandler = (event) => {
      if (!backdrop) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeSettings();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = [...modal.querySelectorAll('button, input, select, textarea, [tabindex]')]
        .filter((el) => !el.disabled && el.getAttribute('aria-hidden') !== 'true' && el.getAttribute('tabindex') !== '-1');
      if (!focusables.length) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = doc.activeElement;
      if (!modal.contains(active)) {
        event.preventDefault();
        try { (event.shiftKey ? last : first).focus(); } catch { /* 忽略 */ }
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        try { last.focus(); } catch { /* 忽略 */ }
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        try { first.focus(); } catch { /* 忽略 */ }
      }
    };
    doc.addEventListener('keydown', modalKeydownHandler);
    (doc.body || root).appendChild(backdrop);
    try { modal.querySelector('input[type="checkbox"]')?.focus(); } catch { /* 忽略无焦点环境 */ }
  }

  function focusQuota() {
    const target = [...(refs.modulesGrid?.children || [])].find((el) =>
      el.dataset?.moduleId?.startsWith('quota:') && !el.hidden
    );
    try { (target || refs.modulesGrid)?.scrollIntoView?.({ block: 'start' }); } catch { /* 忽略 */ }
  }

  function getStats() {
    return {
      mounted,
      activeTimers: probeBoxTimer !== null ? 1 : 0,
      settingsOpen: Boolean(backdrop),
      tooltipVisible: Boolean(tooltip && !tooltip.hidden)
    };
  }

  function destroy() {
    if (destroyed) return;
    cleanupDrag();
    disarmClickSuppression();
    closeAllMenus();
    closeSettings();
    hideTooltip();
    doc.removeEventListener('keydown', handleLayoutKeydown);
    doc.removeEventListener('click', handleLayoutDocClick);
    doc.removeEventListener('pointerdown', beginModuleDrag, true);
    doc.removeEventListener('mousedown', beginModuleDrag, true);
    doc.removeEventListener('pointermove', handleLayoutPointerMove, true);
    doc.removeEventListener('mousemove', handleLayoutPointerMove, true);
    doc.removeEventListener('pointerup', handleLayoutPointerEnd, true);
    doc.removeEventListener('mouseup', handleLayoutPointerEnd, true);
    doc.removeEventListener('pointercancel', handleLayoutPointerCancel, true);
    doc.removeEventListener('lostpointercapture', handleLayoutLostPointerCapture, true);
    doc.defaultView?.removeEventListener?.('blur', handleWindowBlur);
    if (root) root.removeEventListener('scroll', hideTooltip);
    root?.remove();
    root = null;
    tooltip = null;
    moduleWrappers.clear();
    moduleContents.clear();
    moduleMenus.clear();
    quotaWrappers.clear();
    mounted = false;
    destroyed = true;
    lastModel = null;
  }

  return {
    mount,
    update,
    openSettings,
    closeSettings,
    isSettingsOpen: () => Boolean(backdrop),
    isLayoutEditing: () => layoutEditing,
    focusQuota,
    destroy,
    getStats
  };
}
