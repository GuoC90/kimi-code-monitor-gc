import test from 'node:test';
import assert from 'node:assert/strict';
import { createPriceClassifier, normalizeModelMaps } from '../src/usage-center/pricing.js';
import { createFileState, ingestChunk, mergeSummaries } from '../src/usage-center/wire-ledger.js';
import { createKapUsageSource } from '../src/usage-center/kap-source.js';

function shanghai(monthDayHour) {
  // 2026-12-21 是周一；格式 [day, hour]
  const [day, hour] = monthDayHour;
  return Date.UTC(2026, 11, day, hour - 8, 0, 0);
}

const maps = normalizeModelMaps({
  providers: {
    'managed:kimi-code': { type: 'kimi', base_url: 'https://api.kimi.com/coding/v1' },
    DeepSeek: { type: 'openai', base_url: 'https://api.deepseek.com' },
    relay: { type: 'openai', base_url: 'https://relay.example.com/v1' }
  },
  models: {
    'kimi-code/k3.2-flash': { provider: 'managed:kimi-code', model: 'k3.2-flash', maxContextSize: 1048576, displayName: 'K3.2 Flash' },
    'DeepSeek/deepseek-flash': { provider: 'DeepSeek', model: 'deepseek-flash', maxContextSize: 128000 },
    'relay/mystery': { provider: 'relay', model: 'mystery' }
  }
});

test('pricing：priced 结果附带 isPeak 与 cacheSavedNano，modelKindOf 与 displayName 标签映射准确', () => {
  const cls = createPriceClassifier(maps);
  const peak = cls.classifyUsage('DeepSeek/deepseek-flash', [1, 1, 0, 1], shanghai([21, 10]));
  assert.equal(peak.isPeak, true);
  assert.equal(peak.cacheSavedNano, 2000 - 40);
  const off = cls.classifyUsage('DeepSeek/deepseek-flash', [1, 2, 0, 1], shanghai([21, 20]));
  assert.equal(off.isPeak, false);
  assert.equal(off.cacheSavedNano, 2 * (1000 - 20));

  assert.equal(cls.modelKindOf('kimi-code/k3.2-flash'), 'subscription');
  assert.equal(cls.modelKindOf('DeepSeek/deepseek-flash'), 'priced');
  assert.equal(cls.modelKindOf('relay/mystery'), 'unpriced');

  assert.equal(maps.modelMap['kimi-code/k3.2-flash'].label, 'K3.2 Flash');
  const labelsOnly = normalizeModelMaps({ models: { a: { provider: 'p', model: 'm' } } });
  assert.ok(!('label' in labelsOnly.modelMap.a), '无 displayName 时不新增 label 字段以免破坏旧契约');
});

test('账本 v2：轮步数、缓存节省与峰谷金额、小时桶、订阅日四桶与上下文增长/保温真值（排除压缩与预测污染）', () => {
  const t0 = shanghai([21, 10]); // 周一 10:00 高峰
  const tOff = shanghai([21, 20]); // 周一 20:00 低谷
  const lines = [
    { type: 'config.update', modelAlias: 'DeepSeek/deepseek-flash', time: t0 - 1000 },
    { type: 'context.append_loop_event', time: t0, event: { type: 'step.begin', turnId: 0, step: 1, uuid: 'u-0-1', time: t0 } },
    { type: 'usage.record', agentId: 'main', model: 'DeepSeek/deepseek-flash', usageScope: 'turn', time: t0 + 100, usage: { inputOther: 6000, inputCacheRead: 4000, inputCacheCreation: 0, output: 500 } },
    { type: 'context.append_loop_event', time: t0 + 2000, event: { type: 'step.begin', turnId: 0, step: 2, uuid: 'u-0-2', time: t0 + 2000 } },
    { type: 'usage.record', agentId: 'main', model: 'DeepSeek/deepseek-flash', usageScope: 'turn', time: t0 + 2100, usage: { inputOther: 2000, inputCacheRead: 12000, inputCacheCreation: 0, output: 600 } },
    { type: 'turn.ended', agentId: 'main', turnId: 0, time: t0 + 3000 },
    // 下一轮订阅调用（低谷）
    { type: 'context.append_loop_event', time: tOff, event: { type: 'step.begin', turnId: 1, step: 1, uuid: 'u-1-1', time: tOff } },
    { type: 'usage.record', agentId: 'main', model: 'kimi-code/k3.2-flash', usageScope: 'turn', time: tOff + 100, usage: { inputOther: 1000, inputCacheRead: 19000, inputCacheCreation: 0, output: 300 } },
    // 压缩摘要调用（usageScope=session）时间更晚，不能污染主会话 lastRequestAt / lastCacheHitRatio
    { type: 'usage.record', agentId: 'main', model: 'kimi-code/k3.2-flash', usageScope: 'session', time: tOff + 5000, usage: { inputOther: 50000, inputCacheRead: 0, inputCacheCreation: 0, output: 2000 } },
    { type: 'usage.record', agentId: 'main', model: 'kimi-code/k3.2-flash', usageScope: 'prediction', time: tOff + 8000, usage: { inputOther: 800, inputCacheRead: 0, inputCacheCreation: 0, output: 50 } }
  ];
  const state = createFileState({ isMain: true, agentName: 'main', sessionId: 'session_v2' });
  ingestChunk(state, JSON.stringify(lines[0]) + '\n' + lines.slice(1).map(o => JSON.stringify(o)).join('\n') + '\n', {
    classifyUsage: createPriceClassifier(maps).classifyUsage
  });
  const s = state.summary;
  assert.equal(s.turns['0'].steps, 2);
  assert.equal(state.openTurns['1'].steps, 1, '未发 turn.ended 的轮 1 仍在 openTurns 且步数已计数');

  const dayKey = new Date(t0).getFullYear() + '-' + String(new Date(t0).getMonth() + 1).padStart(2, '0') + '-' + String(new Date(t0).getDate()).padStart(2, '0');
  const day = s.daily[dayKey];
  const expectedPeakCost = (6000 * 2000 + 4000 * 40 + 500 * 8000) + (2000 * 2000 + 12000 * 40 + 600 * 8000);
  assert.equal(day.api.peakCostNano, expectedPeakCost);
  assert.equal(day.api.offPeakCostNano, 0, 'day.api 按 priced 调用峰谷时刻分别累加');
  assert.ok(day.api.cacheSavedNano > 0);
  const localHourT0 = String(new Date(t0).getHours());
  assert.ok(day.hours[localHourT0], 'day.hours 按本地小时记录');
  assert.equal(day.hours[localHourT0].costNano >= (6000 * 2000 + 4000 * 40 + 500 * 8000), true);
  assert.ok(day.subB[1] >= 19000, 'day.subB 记录订阅四桶（含缓存读 19000）');

  assert.equal(s.context.lastRequestAt, tOff + 100, 'lastRequestAt 只取主会话 usageScope=turn 请求，不被压缩/预测覆盖');
  assert.ok(Math.abs(s.context.lastCacheHitRatio - 19000 / 20000) < 1e-9);
  // 只统计同轮内相邻请求的步增：turn 0 第一步总输入 10000 → 第二步 14000（+4000）；
  // turn 1 新用户轮跨轮从 14000 跳到 20000 属用户消息注入峰值，不混入步增长样本
  assert.deepEqual(s.context.recentStepDeltas, [4000]);
  assert.equal(s.context.lastModelAlias, 'kimi-code/k3.2-flash');

  const merged = mergeSummaries([{ sessionId: 'session_v2', cwdName: 'proj', isMain: true, state }], {
    todayKey: dayKey, topLimit: 20
  });
  assert.equal(merged.rangeKpis.costNano > 0, true);
  assert.equal(merged.rangeKpis.effectiveTokens, merged.rangeKpis.b[0] + merged.rangeKpis.b[2] + merged.rangeKpis.b[3]);
  assert.ok(merged.dailySeries[0].costNano > 0 && 'effectiveTokens' in merged.dailySeries[0]);
  assert.ok(merged.todayDeepseek.cacheSavedNano > 0);
  assert.equal(merged.hourlySeries.length, 24);
  assert.equal(merged.hourlySeries[Number(localHourT0)].costNano, day.hours[localHourT0].costNano);
  const dsModel = merged.modelsTable.find(m => m.model === 'DeepSeek/deepseek-flash');
  assert.ok(dsModel && dsModel.costNano > 0);
  assert.ok(merged.topSubscriptionSessions.items.length >= 1);
  assert.ok(merged.topSubscriptionSessions.items[0].subTokens > 0);

  // topLimit 默认仍为 5（旧契约兼容），传 20 时返回更多
  const manyRecords = Array.from({ length: 8 }, (_, i) => {
    const st = createFileState({ isMain: true, sessionId: `s${i}` });
    ingestChunk(st, JSON.stringify({ type: 'usage.record', agentId: 'main', model: 'DeepSeek/deepseek-flash', usageScope: 'turn', time: t0 + i, usage: { inputOther: 100 * (i + 1), inputCacheRead: 0, inputCacheCreation: 0, output: 10 } }) + '\n', { classifyUsage: createPriceClassifier(maps).classifyUsage });
    return { sessionId: `s${i}`, isMain: true, state: st };
  });
  assert.equal(mergeSummaries(manyRecords).topSessions.items.length, 5);
  assert.equal(mergeSummaries(manyRecords, { topLimit: 20 }).topSessions.items.length, 8);
});

test('kap-source：fetchRouteMaps 白名单提取 loopControl，readContextSummary 白名单归一且不带密钥/正文', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    if (String(url).endsWith('/api/v1/config')) {
      return {
        ok: true, status: 200,
        json: async () => ({ code: 0, data: { ...mapsRaw(), loop_control: { compaction_trigger_ratio: 0.88, reserved_context_size: 70000, secret_token: 'sk-leak' } } })
      };
    }
    if (String(url).includes('/context/summary')) {
      return {
        ok: true, status: 200,
        json: async () => ({ code: 0, data: { tokens: { used: 610000, max: 1048576, raw: 'drop' }, groups: [{ role: 'system', tokens: 10400, count: 1, text: 'secret prompt body' }, { role: 'tool', tokens: 'bad' }], api_key: 'sk-leak' } })
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const source = createKapUsageSource({ fetchImpl, baseUrl: 'http://127.0.0.1:63970' });
  const routeMaps = await source.fetchRouteMaps();
  assert.deepEqual(routeMaps.loopControl, { compaction_trigger_ratio: 0.88, reserved_context_size: 70000 });
  assert.equal(JSON.stringify(routeMaps).includes('sk-leak'), false);

  const ctx = await source.readContextSummary('session_a');
  assert.deepEqual(ctx, { tokens: { used: 610000, max: 1048576 }, groups: [{ role: 'system', tokens: 10400, count: 1 }] });
  assert.ok(urls.some(u => u.includes('/api/v1/sessions/session_a/context/summary?agent_id=main')));
  assert.equal(JSON.stringify(ctx).includes('secret'), false);

  function mapsRaw() {
    return {
      providers: { DeepSeek: { type: 'openai', base_url: 'https://api.deepseek.com' } },
      models: { 'DeepSeek/deepseek-flash': { provider: 'DeepSeek', model: 'deepseek-flash' } }
    };
  }
});

test('bridge-feed v2：hash 路由支持但主页不读旧 sid；activity 扩展事件转发且跳过 replay/正文；额度样本节流落盘', async () => {
  const dom = (await import('jsdom')).JSDOM;
  const jsdomInst = new dom('<!doctype html><body></body>', { url: 'http://localhost/' });
  globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.chrome = globalThis.chrome || {
    runtime: { getURL: (v) => String(v), onMessage: { addListener() {} }, sendMessage: async () => ({}) },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } }
  };
  globalThis.document = globalThis.document || jsdomInst.window.document;
  globalThis.window = globalThis.window || jsdomInst.window;
  globalThis.HTMLElement = globalThis.HTMLElement || jsdomInst.window.HTMLElement;
  globalThis.Element = globalThis.Element || jsdomInst.window.Element;
  const { createBridgeFeed } = await import('../src/usage-center/bridge-feed.js');
  const values = new Map();
  const storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)) };
  const listeners = new Set();
  let nowMs = 1798100000000;
  const panelState = {
    lastQuotaPct: { '5h': 30 },
    quotaResetAt: { '5h': nowMs + 3600_000 },
    quotaFetchedAt: nowMs,
    lastMonthQuota: { usedRatio: 0.2, resetAt: null },
    externalProviders: []
  };
  const feed = createBridgeFeed({
    panelState,
    getSessionIdFn: () => 'session_stale_bridge',
    getSecondaryAccountsFn: () => [],
    subscribeFn: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    getPathname: () => '/',
    getHash: () => '',
    storage,
    now: () => nowMs
  });
  assert.equal(feed.getFocusedSessionId(), '', '主页空 hash 不读旧 bridge sid 防串会话');

  feed.getHash = undefined;
  const feedHash = createBridgeFeed({
    panelState, getSessionIdFn: () => 'session_stale_bridge', getSecondaryAccountsFn: () => [],
    subscribeFn: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    getPathname: () => '/', getHash: () => '#/sessions/session_hash-1', storage, now: () => nowMs
  });
  assert.equal(feedHash.getFocusedSessionId(), 'session_hash-1');
  feedHash.dispose();

  const got = [];
  feed.subscribe(e => got.push(e));
  const emit = (msg) => listeners.forEach(fn => fn(msg));
  emit({ type: 'event', event: { type: 'tool.result', session_id: 'session_a', agent_id: 'main', payload: { result: 'secret tool body' } } });
  emit({ type: 'event', event: { type: 'turn.step.started', session_id: 'session_a', agent_id: 'main', payload: { turnId: 3 } } });
  emit({ type: 'event', event: { type: 'config.update', session_id: 'session_a', payload: { modelAlias: 'DeepSeek/deepseek-flash' } } });
  emit({ type: 'event', event: { type: 'turn.ended', session_id: 'session_a', kcmReplay: true, payload: { turnId: 2 } } });
  emit({ type: 'event', event: { type: 'assistant.delta', session_id: 'session_a', payload: { text: 'delta secret' } } });

  assert.equal(got.length, 3, 'tool.result/step.started/config.update 转发，replay 与非关注事件不转发');
  assert.ok(got.every(g => g.kind === 'activity'));
  assert.equal(got[2].eventType, 'config.update');
  assert.equal(JSON.stringify(got).includes('secret'), false, '不转发工具结果或正文文本');

  emit({ type: 'quota' });
  nowMs += 5_000;
  emit({ type: 'quota' }); // 5 秒内不重复记样本
  nowMs += 45_000;
  emit({ type: 'quota' });
  const samples = feed.getQuotaSamples();
  assert.equal(samples.length, 2);
  assert.deepEqual(Object.keys(samples[0]).sort(), ['pct', 't']);
  assert.ok(values.has('kcm.uc.quotaSamples'));
  feed.dispose();
});
