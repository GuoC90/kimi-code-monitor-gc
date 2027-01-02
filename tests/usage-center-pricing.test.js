import test from 'node:test';
import assert from 'node:assert/strict';
import {
  API_PRICE_BOOK,
  compilePeakLookup,
  createPriceClassifier,
  isPeakShanghai,
  normalizeModelMaps
} from '../src/usage-center/pricing.js';
import { PRICE_BOOK_VERSION } from '../src/usage-center/contracts.js';

const shanghai = (day, hour, minute = 0) => Date.UTC(2026, 11, day, hour - 8, minute);
const maps = normalizeModelMaps({
  models: {
    flash: { provider: 'deepseek', model: 'deepseek-flash', maxContextSize: 128000 },
    oldFlash: { provider: 'deepseek', model: 'deepseek-v4-flash', maxContextSize: '64000' },
    pro: { provider: 'deepseek', model: 'deepseek-v4-pro', maxContextSize: -1 },
    kimi: { provider: 'managed:kimi-code', model: 'k3' },
    relay: { provider: 'relay', model: 'deepseek-flash' }
  },
  providers: {
    deepseek: { type: 'openai', base_url: 'https://api.deepseek.com/v1', api_key: 'sk-secret-test' },
    'managed:kimi-code': { type: 'kimi', base_url: 'https://api.kimi.com/v1' },
    relay: { type: 'openai', base_url: 'https://relay.example.com/v1' }
  }
});

test('pricing：价格册版本与北京峰谷边界（含周末）', () => {
  assert.equal(API_PRICE_BOOK.version, PRICE_BOOK_VERSION);
  assert.equal(API_PRICE_BOOK.effectiveDate, '2026-12-24');
  assert.equal(isPeakShanghai(shanghai(21, 8, 59)), false);
  assert.equal(isPeakShanghai(shanghai(21, 9)), true);
  assert.equal(isPeakShanghai(shanghai(21, 12)), false);
  assert.equal(isPeakShanghai(shanghai(21, 14)), true);
  assert.equal(isPeakShanghai(shanghai(21, 18)), false);
  assert.equal(isPeakShanghai(shanghai(26, 10)), false);
  assert.equal(isPeakShanghai(NaN), false);
  assert.equal(isPeakShanghai('bad'), false);
});

test('pricing：通用峰谷查找表支持跨午夜与工作日过滤', () => {
  const lookup = compilePeakLookup([
    { days: [1], start: '22:00', end: '02:00' }
  ]);
  assert.equal(lookup.isPeak(shanghai(21, 23)), true);
  assert.equal(lookup.isPeak(shanghai(22, 1, 59)), true);
  assert.equal(lookup.isPeak(shanghai(22, 2)), false);
  assert.equal(lookup.isPeak(shanghai(25, 23)), false);
  assert.equal(lookup.isPeak(shanghai(26, 1)), false);
});

test('pricing：配置与列表兜底合并且只保留白名单字段', () => {
  const merged = normalizeModelMaps({
    models: { a: { provider: 'p', model: 'm', maxContextSize: 100, api_key: 'sk-secret-test' } },
    providers: { p: { type: 'openai', base_url: 'https://api.deepseek.com', token: 'sk-secret-test' } },
    providersList: [{ id: 'p2', type: 'kimi', base_url: 'https://api.kimi.ai', secret: 'sk-secret-test' }],
    modelsList: [{ provider: 'p2', model: 'k2', max_context_size: 32000 }]
  });
  assert.deepEqual(merged.modelMap.a, { provider: 'p', model: 'm', maxContextSize: 100 });
  assert.deepEqual(merged.modelMap.k2, { provider: 'p2', model: 'k2', maxContextSize: 32000 });
  assert.deepEqual(merged.providerMap.p, { type: 'openai', base_url: 'https://api.deepseek.com' });
  assert.deepEqual(merged.providerMap.p2, { type: 'kimi', base_url: 'https://api.kimi.ai' });
  assert.equal(JSON.stringify(merged).includes('sk-secret-test'), false);
  assert.equal('api_key' in merged.providerMap.p, false);
});

test('pricing：订阅、官方 DeepSeek、第三方中转和模型精确匹配', () => {
  const classifier = createPriceClassifier(maps);
  assert.equal(classifier.classifyModel('kimi').kind, 'subscription');
  assert.equal(classifier.classifyModel('x/y').kind, 'unpriced');
  assert.equal(classifier.classifyModel('flash').kind, 'priced-model');
  assert.equal(classifier.classifyModel('oldFlash').kind, 'priced-model');
  assert.equal(classifier.classifyModel('relay').kind, 'unpriced');
  assert.equal(classifier.classifyModel('deepseek/deepseek-flash-extra').kind, 'unpriced');
  assert.equal(classifier.classifyModel('deepseek/deepseek-flash').kind, 'priced-model');
  assert.equal(classifier.classifyModel('flash').host, 'api.deepseek.com');
  assert.equal(classifier.maxContextSizeOf('flash'), 128000);
  assert.equal(classifier.maxContextSizeOf('oldFlash'), 64000);
  assert.equal(classifier.maxContextSizeOf('pro'), null);

  const kimiHost = createPriceClassifier({
    modelMap: { k: { provider: 'p', model: 'k3' } },
    providerMap: { p: { type: 'openai', base_url: 'https://api.kimi.com' } }
  });
  assert.equal(kimiHost.classifyModel('k').kind, 'subscription');
});

test('pricing：峰谷费率转整数纳元且小数价无浮点误差', () => {
  const { classifyUsage } = createPriceClassifier(maps);
  assert.deepEqual(classifyUsage('flash', [1, 1, 0, 1], shanghai(21, 10)), {
    kind: 'priced', costNano: 10040, pricedTokens: 3,
    bucketCostNano: { inputOther: 2000, cacheRead: 40, cacheWrite: 0, output: 8000 },
    isPeak: true, cacheSavedNano: 1960,
    modelKey: 'flash'
  });
  assert.equal(classifyUsage('flash', [1, 1, 0, 1], shanghai(21, 10)).costNano, 2000 + 40 + 8000);
  assert.equal(classifyUsage('flash', [1, 1, 0, 1], shanghai(21, 8)).costNano, 1000 + 20 + 4000);
  assert.equal(classifyUsage('pro', [1, 1, 0, 1], shanghai(21, 8)).costNano, 4500 + 150 + 13500);
  assert.equal(classifyUsage('pro', [1, 1, 0, 1], shanghai(21, 10)).costNano, 9000 + 300 + 27000);
});

test('pricing：缓存写、非法桶、未计价和不可读结果严格分流', () => {
  const { classifyUsage } = createPriceClassifier(maps);
  assert.deepEqual(classifyUsage('flash', [1, 0, 1, 1], shanghai(21, 10)), {
    kind: 'unpriced', costNano: 0, pricedTokens: 0
  });
  for (const buckets of [null, [1, 2, 3], [1, 2, 3, 4, 5], [-1, 0, 0, 0], [1.5, 0, 0, 0], [NaN, 0, 0, 0]]) {
    assert.deepEqual(classifyUsage('flash', buckets, shanghai(21, 10)), {
      kind: 'unreadable', costNano: 0, pricedTokens: 0
    });
  }
  assert.deepEqual(classifyUsage('kimi', [1, 2, 0, 3], shanghai(21, 10)), {
    kind: 'subscription', costNano: 0, pricedTokens: 0
  });
  assert.deepEqual(classifyUsage('relay', [1, 2, 0, 3], shanghai(21, 10)), {
    kind: 'unpriced', costNano: 0, pricedTokens: 0
  });
});

test('pricing：大额安全整数金额使用精确兜底', () => {
  const { classifyUsage } = createPriceClassifier(maps);
  const result = classifyUsage('flash', [Number.MAX_SAFE_INTEGER, 0, 0, 0], shanghai(21, 10));
  assert.equal(result.costNano, Number(BigInt(Number.MAX_SAFE_INTEGER) * 2000n));
  assert.ok(Number.isSafeInteger(result.costNano) === false);
});

test('pricing：10 万次峰谷判断仅创建一个 Intl.DateTimeFormat', async () => {
  const Original = Intl.DateTimeFormat;
  let instances = 0;
  class CountingDateTimeFormat extends Original {
    constructor(...args) {
      super(...args);
      instances += 1;
    }
  }
  Intl.DateTimeFormat = CountingDateTimeFormat;
  try {
    const fresh = await import(`../src/usage-center/pricing.js?singleton-test=${Date.now()}`);
    for (let i = 0; i < 100000; i += 1) fresh.isPeakShanghai(shanghai(21, 8) + i * 60000);
    assert.equal(instances, 1);
  } finally {
    Intl.DateTimeFormat = Original;
  }
});


test('subscription 分类优先于桶异常且不计金额', () => {
  const cls = createPriceClassifier({
    modelMap: { 'kimi/k': { provider: 'k', model: 'k', maxContextSize: 1000 } },
    providerMap: { k: { type: 'kimi', base_url: 'https://api.kimi.com/coding/v1' } }
  });
  const r = cls.classifyUsage('kimi/k', [NaN, 0, 0, 0], Date.now());
  assert.equal(r.kind, 'subscription');
  assert.equal(r.costNano, 0);
});

