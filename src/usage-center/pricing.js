import { PRICE_BOOK_VERSION } from './contracts.js';
import { getOwnKey, setOwnKey } from '../metrics.js';
import { hostOf } from '../providers.js';

export const API_PRICE_BOOK = Object.freeze({
  version: PRICE_BOOK_VERSION,
  effectiveDate: '2026-12-24',
  sourceUrls: ['https://api-docs.deepseek.com/zh-cn/quick_start/pricing/'],
  bands: [
    { days: [1, 2, 3, 4, 5], start: '09:00', end: '12:00' },
    { days: [1, 2, 3, 4, 5], start: '14:00', end: '18:00' }
  ],
  timeZone: 'Asia/Shanghai',
  rules: [
    {
      id: 'deepseek-flash',
      models: ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'],
      rates: {
        offPeak: { uncachedInput: 1, cacheRead: 0.02, output: 4 },
        peak: { uncachedInput: 2, cacheRead: 0.04, output: 8 }
      }
    },
    {
      id: 'deepseek-v4-pro',
      models: ['deepseek-v4-pro'],
      rates: {
        offPeak: { uncachedInput: 4.5, cacheRead: 0.15, output: 13.5 },
        peak: { uncachedInput: 9, cacheRead: 0.3, output: 27 }
      }
    }
  ]
});

const DAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const MINUTES_PER_DAY = 1440;
const PEAK_CACHE_LIMIT = 1024;

function minuteOf(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour < 24 && minute >= 0 && minute < 60 ? hour * 60 + minute : null;
}

function createFormatter(timeZone) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });
}

export function compilePeakLookup(bands, timeZone = 'Asia/Shanghai') {
  const table = new Uint8Array(7 * MINUTES_PER_DAY);
  for (const band of Array.isArray(bands) ? bands : []) {
    const start = minuteOf(band?.start);
    const end = minuteOf(band?.end);
    if (start === null || end === null || start === end) continue;
    const days = Array.isArray(band?.days) ? band.days : [0, 1, 2, 3, 4, 5, 6];
    for (const rawDay of days) {
      const day = Number(rawDay);
      if (!Number.isInteger(day) || day < 0 || day > 6) continue;
      const length = end > start ? end - start : MINUTES_PER_DAY - start + end;
      for (let offset = 0; offset < length; offset += 1) {
        const absolute = (day * MINUTES_PER_DAY + start + offset) % table.length;
        table[absolute] = 1;
      }
    }
  }
  const formatter = createFormatter(timeZone);
  const cache = new Map();
  return {
    table,
    isPeak(tsMs) {
      if (typeof tsMs !== 'number' || !Number.isFinite(tsMs)) return false;
      const minuteKey = Math.floor(tsMs / 60000);
      const cached = cache.get(minuteKey);
      if (cached !== undefined) return cached;
      const parts = formatter.formatToParts(new Date(tsMs));
      let weekday = '';
      let hour = 0;
      let minute = 0;
      for (const part of parts) {
        if (part.type === 'weekday') weekday = part.value;
        else if (part.type === 'hour') hour = Number(part.value);
        else if (part.type === 'minute') minute = Number(part.value);
      }
      const day = getOwnKey(DAY_INDEX, weekday);
      const result = day === undefined ? false : table[day * MINUTES_PER_DAY + hour * 60 + minute] === 1;
      if (cache.size >= PEAK_CACHE_LIMIT) cache.clear();
      cache.set(minuteKey, result);
      return result;
    }
  };
}

const shanghaiPeak = compilePeakLookup(API_PRICE_BOOK.bands, API_PRICE_BOOK.timeZone);

export function isPeakShanghai(tsMs) {
  return shanghaiPeak.isPeak(tsMs);
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function normalizeModelMaps(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const modelMap = {};
  const providerMap = {};
  const addProvider = (key, entry) => {
    if (typeof key !== 'string' || !key || !entry || typeof entry !== 'object' || getOwnKey(providerMap, key)) return;
    setOwnKey(providerMap, key, {
      type: typeof entry.type === 'string' ? entry.type : '',
      base_url: typeof entry.base_url === 'string' ? entry.base_url : ''
    });
  };
  const addModel = (key, entry) => {
    if (typeof key !== 'string' || !key || !entry || typeof entry !== 'object' || getOwnKey(modelMap, key)) return;
    const normalized = {
      provider: typeof entry.provider === 'string' ? entry.provider : '',
      model: typeof entry.model === 'string' ? entry.model : ''
    };
    const maxContextSize = positiveInteger(entry.maxContextSize ?? entry.max_context_size);
    if (maxContextSize !== null) normalized.maxContextSize = maxContextSize;
    const rawLabel = entry.displayName || entry.display_name || entry.name;
    const label = typeof rawLabel === 'string' ? rawLabel.trim() : '';
    if (label) normalized.label = label;
    setOwnKey(modelMap, key, normalized);
  };
  for (const [key, entry] of Object.entries(source.providers || {})) addProvider(key, entry);
  for (const entry of Array.isArray(source.providersList) ? source.providersList : []) addProvider(entry?.id, entry);
  for (const [key, entry] of Object.entries(source.models || {})) addModel(key, entry);
  for (const entry of Array.isArray(source.modelsList) ? source.modelsList : []) {
    addModel(typeof entry?.alias === 'string' && entry.alias ? entry.alias : entry?.model, entry);
  }
  return { modelMap, providerMap };
}

function compileRates(priceBook) {
  const byModel = new Map();
  for (const rule of Array.isArray(priceBook?.rules) ? priceBook.rules : []) {
    const compiled = {
      rule,
      offPeak: compileRate(rule?.rates?.offPeak),
      peak: compileRate(rule?.rates?.peak)
    };
    for (const model of Array.isArray(rule?.models) ? rule.models : []) {
      if (typeof model === 'string' && !byModel.has(model)) byModel.set(model, compiled);
    }
  }
  return byModel;
}

function compileRate(rate) {
  return Object.freeze([
    Math.round(Number(rate?.uncachedInput || 0) * 1000),
    Math.round(Number(rate?.cacheRead || 0) * 1000),
    Math.round(Number(rate?.output || 0) * 1000)
  ]);
}

function validBuckets(buckets) {
  return Array.isArray(buckets) && buckets.length === 4 &&
    buckets.every((value) => Number.isSafeInteger(value) && value >= 0);
}

function multiply(tokens, rate) {
  if (tokens !== 0 && rate > Math.floor(Number.MAX_SAFE_INTEGER / tokens)) {
    return Number(BigInt(tokens) * BigInt(rate));
  }
  return tokens * rate;
}

/** 将跨 provider 前缀的同一底层模型合并为展示行（纯函数，桶逐项相加，命中率按合并桶重算）。 */
export function groupModelsForDisplay(rows, options = {}) {
  const labelOf = typeof options.labelOf === 'function' ? options.labelOf : (m) => String(m);
  const modelIdOf = typeof options.modelIdOf === 'function' ? options.modelIdOf : (m) => String(m);
  const kindOf = typeof options.kindOf === 'function' ? options.kindOf : (_m, row) => row?.kind || 'unpriced';
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row.model !== 'string') continue;
    const baseId = modelIdOf(row.model) || row.model;
    let g = groups.get(baseId);
    if (!g) {
      g = { key: baseId, label: labelOf(row.model), kinds: new Set(), b: [0, 0, 0, 0], costNano: 0, aliases: [] };
      groups.set(baseId, g);
    }
    const kind = kindOf(row.model, row);
    g.kinds.add(kind);
    for (let i = 0; i < 4; i += 1) g.b[i] += Number(row.b?.[i]) || 0;
    g.costNano += Number(row.costNano) || 0;
    if (!g.aliases.includes(row.model)) g.aliases.push(row.model);
  }
  const list = [...groups.values()].map((g) => {
    const b = g.b;
    const totalTokens = b[0] + b[1] + b[2] + b[3];
    const input = b[0] + b[1] + b[2];
    const kind = g.kinds.size === 1 ? [...g.kinds][0] : 'mixed';
    return {
      key: g.key,
      label: g.label || g.key,
      model: g.aliases[0] || g.key,
      kind,
      b,
      totalTokens,
      effectiveTokens: b[0] + b[2] + b[3],
      costNano: g.costNano,
      hitPercent: input > 0 ? (b[1] / input) * 100 : null,
      sharePercent: 0,
      aliases: g.aliases
    };
  }).sort((a, b) => b.totalTokens - a.totalTokens || a.label.localeCompare(b.label));

  const grandTotal = list.reduce((sum, g) => sum + g.totalTokens, 0);
  for (const g of list) g.sharePercent = grandTotal > 0 ? (g.totalTokens / grandTotal) * 100 : 0;
  return list;
}

export function createPriceClassifier({ modelMap = {}, providerMap = {}, priceBook = API_PRICE_BOOK } = {}) {
  const rulesByModel = compileRates(priceBook);
  const isPeak = priceBook === API_PRICE_BOOK
    ? isPeakShanghai
    : compilePeakLookup(priceBook?.bands || [], priceBook?.timeZone || 'Asia/Shanghai').isPeak;

  function classifyModel(modelAlias) {
    const alias = typeof modelAlias === 'string' ? modelAlias : String(modelAlias || '');
    const entry = getOwnKey(modelMap, alias);
    let providerKey = '';
    let modelName = alias;
    if (entry) {
      providerKey = entry.provider;
      modelName = entry.model;
    } else {
      const slash = alias.indexOf('/');
      if (slash >= 0) {
        providerKey = alias.slice(0, slash);
        modelName = alias.slice(slash + 1);
      }
    }
    const provider = getOwnKey(providerMap, providerKey);
    const type = typeof provider?.type === 'string' ? provider.type : '';
    const host = hostOf(provider?.base_url);
    const base = { modelName, providerKey, host };
    if (type === 'kimi' || host === 'api.kimi.com' || host === 'api.kimi.ai' || providerKey === 'managed:kimi-code') {
      return { kind: 'subscription', ...base };
    }
    const deepseekHost = host === 'api.deepseek.com' || (!provider && !host && providerKey.toLowerCase() === 'deepseek');
    const compiled = deepseekHost ? rulesByModel.get(modelName) : null;
    if (compiled) return { kind: 'priced-model', rule: compiled.rule, ...base };
    return { kind: 'unpriced', ...base };
  }

  function classifyUsage(modelAlias, buckets, timeMs) {
    const model = classifyModel(modelAlias);
    if (model.kind === 'subscription') return { kind: 'subscription', costNano: 0, pricedTokens: 0 };
    if (!validBuckets(buckets)) return { kind: 'unreadable', costNano: 0, pricedTokens: 0 };
    if (model.kind !== 'priced-model' || buckets[2] > 0) {
      return { kind: 'unpriced', costNano: 0, pricedTokens: 0 };
    }
    const compiled = rulesByModel.get(model.modelName);
    const peak = isPeak(timeMs);
    const rates = peak ? compiled.peak : compiled.offPeak;
    const inputOther = multiply(buckets[0], rates[0]);
    const cacheRead = multiply(buckets[1], rates[1]);
    const output = multiply(buckets[3], rates[2]);
    let costNano;
    if (inputOther > Number.MAX_SAFE_INTEGER - cacheRead || inputOther + cacheRead > Number.MAX_SAFE_INTEGER - output) {
      costNano = Number(BigInt(buckets[0]) * BigInt(rates[0]) + BigInt(buckets[1]) * BigInt(rates[1]) + BigInt(buckets[3]) * BigInt(rates[2]));
    } else {
      costNano = inputOther + cacheRead + output;
    }
    return {
      kind: 'priced',
      costNano,
      pricedTokens: buckets[0] + buckets[1] + buckets[2] + buckets[3],
      bucketCostNano: { inputOther, cacheRead, cacheWrite: 0, output },
      isPeak: peak,
      cacheSavedNano: multiply(buckets[1], Math.max(0, rates[0] - rates[1])),
      modelKey: modelAlias
    };
  }

  return {
    classifyUsage,
    classifyModel,
    modelKindOf(modelAlias) {
      const kind = classifyModel(modelAlias).kind;
      return kind === 'subscription' ? 'subscription' : kind === 'priced-model' ? 'priced' : 'unpriced';
    },
    displayLabelOf(modelAlias) {
      const alias = String(modelAlias || '');
      const entry = getOwnKey(modelMap, alias);
      if (entry?.label) return entry.label;
      const rawModel = entry?.model || alias.split('/').pop() || alias;
      return rawModel.split('-').filter(Boolean).map((seg) => {
        if (seg.toLowerCase() === 'deepseek') return 'DeepSeek';
        if (/^\d+[a-z]*$/.test(seg)) return seg;
        return seg.charAt(0).toUpperCase() + seg.slice(1);
      }).join(' ');
    },
    baseModelIdOf(modelAlias) {
      const alias = String(modelAlias || '');
      return getOwnKey(modelMap, alias)?.model || alias;
    },
    findAliasByModelLabel(label) {
      const text = typeof label === 'string' ? label.trim() : '';
      if (!text) return '';
      for (const [alias, entry] of Object.entries(modelMap)) {
        if (alias === text || entry.model === text || entry.label === text) return alias;
      }
      const lower = text.toLowerCase();
      for (const [alias, entry] of Object.entries(modelMap)) {
        if ((entry.label && entry.label.toLowerCase() === lower) || (entry.model && entry.model.toLowerCase() === lower)) return alias;
      }
      return '';
    },
    maxContextSizeOf(modelAlias) {
      return positiveInteger(getOwnKey(modelMap, modelAlias)?.maxContextSize);
    }
  };
}
