export const UC_LAYOUT_KEY = 'kcm.uc.layout';

export const FIXED_MODULE_IDS = [
  'today',
  'statTotal',
  'statInput',
  'statCacheHit',
  'statCost',
  'buckets',
  'scope',
  'trendTokens',
  'trendCost',
  'trendHourly',
  'heatmap',
  'rangeSummary',
  'models',
  'sessions',
  'details'
];

export const DEFAULT_MODULE_SPANS = {
  today: 12,
  statTotal: 3,
  statInput: 3,
  statCacheHit: 3,
  statCost: 3,
  buckets: 12,
  scope: 12,
  trendTokens: 4,
  trendCost: 4,
  trendHourly: 4,
  heatmap: 7,
  rangeSummary: 5,
  models: 12,
  sessions: 12,
  details: 12
};

const FIXED_ID_SET = new Set(FIXED_MODULE_IDS);

function isValidModuleId(id) {
  return typeof id === 'string' && (FIXED_ID_SET.has(id) || /^quota:.+$/.test(id));
}

function uniqueStrings(values, predicate = () => true) {
  const out = [];
  if (!Array.isArray(values)) return out;
  for (const value of values) {
    if (predicate(value) && !out.includes(value)) out.push(value);
  }
  return out;
}

export function defaultSpanOf(id) {
  if (id === 'quota:empty') return 12;
  if (typeof id === 'string' && id.startsWith('quota:')) return 6;
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(DEFAULT_MODULE_SPANS, id)
    ? DEFAULT_MODULE_SPANS[id]
    : 12;
}

export function defaultModuleOrder(quotaIds = []) {
  const ids = uniqueStrings(
    Array.isArray(quotaIds) ? quotaIds.map((id) => String(id ?? '')) : [],
    (id) => id.length > 0
  );
  const quotaOrder = ids.length ? ids.map((id) => `quota:${id}`) : ['quota:empty'];
  return [...quotaOrder, ...FIXED_MODULE_IDS];
}

export function resetLayoutConfig({ quotaIds = [] } = {}) {
  return {
    version: 1,
    order: defaultModuleOrder(quotaIds),
    hidden: [],
    spans: {}
  };
}

export function normalizeLayoutConfig(raw, { quotaIds = [] } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return resetLayoutConfig({ quotaIds });
  }

  const quotaIdList = uniqueStrings(
    Array.isArray(quotaIds) ? quotaIds.map((id) => String(id ?? '')) : [],
    (id) => id.length > 0
  );
  const hasQuotaRows = quotaIdList.length > 0;
  const keepId = (id) => isValidModuleId(id) && !(hasQuotaRows && id === 'quota:empty');
  const order = uniqueStrings(raw.order, keepId);
  const hidden = uniqueStrings(raw.hidden, keepId);
  for (const id of hidden) {
    if (!order.includes(id)) order.push(id);
  }

  const spans = {};
  if (raw.spans && typeof raw.spans === 'object' && !Array.isArray(raw.spans)) {
    for (const [id, value] of Object.entries(raw.spans)) {
      if (keepId(id) && (value === 'half' || value === 'full')) spans[id] = value;
    }
  }

  const defaults = defaultModuleOrder(quotaIdList);
  for (let i = 0; i < defaults.length; i += 1) {
    const id = defaults[i];
    if (order.includes(id)) continue;
    let insertAt = 0;
    for (let j = i - 1; j >= 0; j -= 1) {
      const prevIndex = order.indexOf(defaults[j]);
      if (prevIndex !== -1) {
        insertAt = prevIndex + 1;
        break;
      }
    }
    order.splice(insertAt, 0, id);
  }

  return { version: 1, order, hidden, spans };
}

export function reorderVisibleOrder(order, hidden, visibleOrder) {
  const baseOrder = uniqueStrings(order, (id) => typeof id === 'string');
  const hiddenSet = new Set(Array.isArray(hidden) ? hidden : []);
  const present = new Set(baseOrder);
  const queue = uniqueStrings(visibleOrder, (id) => present.has(id) && !hiddenSet.has(id));
  const visibleSet = new Set(queue);
  const reserved = new Set(baseOrder.filter((id) => hiddenSet.has(id) || !visibleSet.has(id)));
  const used = new Set();
  const result = [];
  let queueIdx = 0;

  for (const id of baseOrder) {
    if (reserved.has(id)) {
      result.push(id);
      continue;
    }
    while (queueIdx < queue.length && used.has(queue[queueIdx])) queueIdx += 1;
    if (queueIdx < queue.length) {
      const next = queue[queueIdx++];
      used.add(next);
      result.push(next);
    } else {
      result.push(id);
    }
  }

  const inResult = new Set(result);
  for (const id of queue) {
    if (!inResult.has(id)) {
      inResult.add(id);
      result.push(id);
    }
  }
  return result;
}

function safeObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function hideModule(config, id) {
  if (!config || !Array.isArray(config.order) || !config.order.includes(id)) return config;
  const prevHidden = Array.isArray(config.hidden) ? config.hidden : [];
  return {
    ...config,
    order: [...config.order],
    hidden: uniqueStrings([...prevHidden, id], (item) => typeof item === 'string'),
    spans: { ...safeObject(config.spans) }
  };
}

export function showModule(config, id) {
  if (!config) return config;
  const prevHidden = Array.isArray(config.hidden) ? config.hidden : [];
  return {
    ...config,
    order: Array.isArray(config.order) ? [...config.order] : [],
    hidden: prevHidden.filter((item) => item !== id),
    spans: { ...safeObject(config.spans) }
  };
}

export function setModuleSpan(config, id, span) {
  if (!config || typeof id !== 'string' || !id || !['half', 'full', 'default'].includes(span)) return config;
  const prevSpans = { ...safeObject(config.spans) };
  const nextHidden = Array.isArray(config.hidden) ? [...config.hidden] : [];
  const nextOrder = Array.isArray(config.order) ? [...config.order] : [];
  if (span === 'default') {
    delete prevSpans[id];
    return { ...config, order: nextOrder, hidden: nextHidden, spans: prevSpans };
  }
  return {
    ...config,
    order: nextOrder,
    hidden: nextHidden,
    spans: { ...prevSpans, [id]: span }
  };
}

export function resolveSpan(id, storedSpan) {
  if (storedSpan === 'half') return 6;
  if (storedSpan === 'full') return 12;
  return defaultSpanOf(id);
}

export function readLayoutConfig(storage, { quotaIds = [] } = {}) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return resetLayoutConfig({ quotaIds });
    const raw = storage.getItem(UC_LAYOUT_KEY);
    if (raw === null || raw === undefined || raw === '') return resetLayoutConfig({ quotaIds });
    return normalizeLayoutConfig(JSON.parse(raw), { quotaIds });
  } catch {
    return resetLayoutConfig({ quotaIds });
  }
}

export function writeLayoutConfig(storage, config) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return;
    storage.setItem(UC_LAYOUT_KEY, JSON.stringify(config));
  } catch { /* storage unavailable */ }
}
