import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTurnFooterIndex,
  resolveTurnFooterText,
  formatSubscriptionFooter
} from '../src/usage-center/turn-footer.js';

function makeTurn(overrides = {}) {
  return {
    turnId: '0',
    settled: true,
    endedAt: 100,
    b: [0, 0, 0, 0],
    costNano: 0,
    unpricedCount: 0,
    unreadableCount: 0,
    pricedTokens: 0,
    hasSubscription: false,
    models: [],
    ...overrides
  };
}

function makeSummary(turns, turnOrder, sessionOverrides = {}) {
  return {
    turns,
    turnOrder,
    sessionMain: {
      totalB: [0, 0, 0, 0],
      costNano: 45_600_000,
      preActivationCostNano: 0,
      unpricedCount: 0,
      unreadableCount: 0,
      settledTurnCount: turnOrder.length,
      startedAt: 1,
      lastEndedAt: 100,
      ...sessionOverrides
    }
  };
}

test('尾栏索引保留会话复合键并容忍空摘要', () => {
  const summary = makeSummary({ 3: makeTurn({ turnId: '3' }) }, ['3']);
  const index = buildTurnFooterIndex(summary, 'session_a');
  assert.equal(index.sessionId, 'session_a');
  assert.equal(index.latestSettledTurnId, '3');
  assert.equal(index.turns, summary.turns);
  assert.deepEqual(buildTurnFooterIndex(null), {
    sessionId: '', turns: {}, idToTurn: {}, turnOrder: [], latestSettledTurnId: null, sessionMain: null, liveTurn: null
  });
});

test('纯订阅轮新口径：步数/缓存率/输出，不再用虚高累计 tok 误导上下文大小', () => {
  const b = [900, 41_000, 0, 200];
  assert.equal(formatSubscriptionFooter(b, 'zh', 4), '本轮 4 步 · 缓存 98% · 输出 200');
  assert.equal(formatSubscriptionFooter([0, 0, 0, 100], 'zh', 0), '本轮 输出 100');

  const summary = makeSummary({ 0: makeTurn({ b, steps: 4, hasSubscription: true }) }, ['0'], { costNano: 0 });
  const index = buildTurnFooterIndex(summary, 'session_a');
  const res = resolveTurnFooterText(index, 'session_a', 0, { activationAt: 9999 });
  assert.equal(res.kind, 'subscription');
  assert.equal(res.text, '本轮 4 步 · 缓存 98% · 输出 200');
  assert.match(res.title, /未缓存输入 900 · 缓存读 41,000 · 缓存写 0 · 输出 200 tok/);
  assert.match(res.title, /多步工具循环/);
  assert.equal(resolveTurnFooterText(index, 'session_a', '0', {
    settings: { footerSubTokensEnabled: false }
  }), null);
});

test('订阅尾栏默认只显示最新完成轮（footerSubLatestOnly=true），关闭后可每轮显示', () => {
  const summary = makeSummary({
    0: makeTurn({ turnId: '0', b: [100, 900, 0, 50], steps: 2, hasSubscription: true }),
    1: makeTurn({ turnId: '1', b: [200, 800, 0, 80], steps: 3, hasSubscription: true })
  }, ['0', '1'], { costNano: 0 });
  const idx = buildTurnFooterIndex(summary, 's');
  assert.equal(resolveTurnFooterText(idx, 's', '0'), null, '非最新订阅轮默认不渲染');
  assert.ok(resolveTurnFooterText(idx, 's', '1'), '最新订阅轮渲染');
  assert.ok(resolveTurnFooterText(idx, 's', '0', { settings: { footerSubLatestOnly: false } }), '开关关闭限制后每轮都显示');
});

test('进行中订阅轮通过 idToTurn 映射显示轻量实时尾注，按量进行中不显示估算金额', () => {
  const base = makeSummary({ 0: makeTurn({ turnId: '0', b: [0, 1000, 0, 100], steps: 1, hasSubscription: true }) }, ['0'], { costNano: 0 });
  const summary = {
    ...base,
    idToTurn: { 'uuid-live:0': '1', 'uuid-live': '1' },
    liveTurn: { turnId: '1', b: [1000, 99000, 0, 300], steps: 3, kind: 'subscription', hasSubscription: true }
  };
  const idx = buildTurnFooterIndex(summary, 's');
  const liveRes = resolveTurnFooterText(idx, 's', 'uuid-live:0');
  assert.equal(liveRes.kind, 'subscription-live');
  assert.equal(liveRes.text, '进行中 · 3 步 · 缓存 99%');
  const pricedIdx = buildTurnFooterIndex({ ...summary, liveTurn: { ...summary.liveTurn, kind: 'priced' } }, 's');
  assert.equal(resolveTurnFooterText(pricedIdx, 's', 'uuid-live:0'), null);
});

test('按量非最后轮显示单值，最后已结束轮显示本轮与会话双值', () => {
  const summary = makeSummary({
    0: makeTurn({ turnId: '0', costNano: 12_300_000, pricedTokens: 1000 }),
    1: makeTurn({ turnId: '1', endedAt: 200, costNano: 33_300_000, pricedTokens: 2000 })
  }, ['0', '1']);
  const index = buildTurnFooterIndex(summary, 'session_a');
  assert.equal(resolveTurnFooterText(index, 'session_a', '0').text, '约 ¥0.0123');
  assert.equal(
    resolveTurnFooterText(index, 'session_a', 1).text,
    '本轮 约 ¥0.0333 · 本会话 约 ¥0.0456'
  );

  const oneTurn = makeSummary({
    0: makeTurn({ costNano: 12_300_000, pricedTokens: 1000 })
  }, ['0']);
  assert.equal(
    resolveTurnFooterText(buildTurnFooterIndex(oneTurn, 'session_a'), 'session_a', '0').text,
    '本轮 约 ¥0.0123 · 本会话 约 ¥0.0456'
  );
});

test('不同会话不串尾栏，未结束轮永不改写生成中尾栏', () => {
  const summary = makeSummary({
    0: makeTurn({ costNano: 12_300_000, pricedTokens: 1000 }),
    1: makeTurn({ turnId: '1', settled: false, costNano: 12_300_000, pricedTokens: 1000 })
  }, ['0']);
  const index = buildTurnFooterIndex(summary, 'session_a');
  assert.equal(resolveTurnFooterText(index, 'session_b', '0'), null);
  assert.equal(resolveTurnFooterText(index, 'session_a', '1'), null);
  assert.equal(resolveTurnFooterText(index, 'session_a', 'missing'), null);
});

test('启用前旧轮默认隐藏金额，历史开关与启用前差额 tooltip 可对账', () => {
  const summary = makeSummary({
    0: makeTurn({ turnId: '0', endedAt: 900, costNano: 12_300_000, pricedTokens: 1000 }),
    1: makeTurn({ turnId: '1', endedAt: 1100, costNano: 33_300_000, pricedTokens: 2000 })
  }, ['0', '1'], { preActivationCostNano: 12_300_000 });
  const index = buildTurnFooterIndex(summary, 'session_a');
  assert.equal(resolveTurnFooterText(index, 'session_a', '0', { activationAt: 1000 }), null);
  assert.equal(resolveTurnFooterText(index, 'session_a', '0', {
    activationAt: 1000,
    includeHistoryCost: true
  }).text, '约 ¥0.0123');
  const latest = resolveTurnFooterText(index, 'session_a', '1', { activationAt: 1000 });
  assert.equal(latest.text, '本轮 约 ¥0.0333 · 本会话 约 ¥0.0456');
  assert.match(latest.title, /启用前已结束轮合计 约 ¥0\.0123/);

  const subscriptionOld = makeSummary({
    0: makeTurn({ endedAt: 900, b: [100, 0, 0, 0], hasSubscription: true })
  }, ['0'], { costNano: 0 });
  assert.equal(resolveTurnFooterText(
    buildTurnFooterIndex(subscriptionOld, 'session_a'), 'session_a', '0', { activationAt: 1000 }
  ).kind, 'subscription');
});

test('部分计价、混合口径与纯未定价/不可读状态使用各自文案', () => {
  const partial = makeSummary({
    0: makeTurn({ costNano: 12_300_000, pricedTokens: 1000, unpricedCount: 1 })
  }, ['0']);
  const partialResult = resolveTurnFooterText(buildTurnFooterIndex(partial, 's'), 's', '0');
  assert.equal(partialResult.kind, 'partial');
  assert.match(partialResult.text, /约 ¥0\.0123 · 含未计价/);

  const mixed = makeSummary({
    0: makeTurn({ costNano: 12_300_000, pricedTokens: 1000, hasSubscription: true })
  }, ['0']);
  const mixedResult = resolveTurnFooterText(buildTurnFooterIndex(mixed, 's'), 's', '0');
  assert.equal(mixedResult.kind, 'partial');
  assert.match(mixedResult.text, /含其他口径/);
  assert.match(mixedResult.title, /按公开峰谷价估算/);

  const unpriced = makeSummary({ 0: makeTurn({ unpricedCount: 1 }) }, ['0']);
  assert.equal(
    resolveTurnFooterText(buildTurnFooterIndex(unpriced, 's'), 's', '0').text,
    '未定价 · 本会话 约 ¥0.0456'
  );
  const unreadable = makeSummary({ 0: makeTurn({ unreadableCount: 1 }) }, ['0']);
  assert.equal(
    resolveTurnFooterText(buildTurnFooterIndex(unreadable, 's'), 's', '0').text,
    '费用暂不可读 · 本会话 约 ¥0.0456'
  );
});

test('费用总开关关闭时隐藏按量状态，tooltip 保留四桶模型与隐式收口说明', () => {
  const summary = makeSummary({
    0: makeTurn({
      b: [1, 2, 3, 4],
      costNano: 12_300_000,
      pricedTokens: 10,
      models: ['deepseek-v4-flash'],
      implicitClosed: true
    })
  }, ['0']);
  const index = buildTurnFooterIndex(summary, 's');
  assert.equal(resolveTurnFooterText(index, 's', '0', {
    settings: { footerCostEnabled: false }
  }), null);
  const result = resolveTurnFooterText(index, 's', '0');
  assert.match(result.title, /未缓存输入 1 · 缓存读 2 · 缓存写 3 · 输出 4 tok/);
  assert.match(result.title, /deepseek-v4-flash/);
  assert.match(result.title, /未正常收到结束事件/);

  const unpriced = makeSummary({ 0: makeTurn({ unpricedCount: 1 }) }, ['0']);
  assert.equal(resolveTurnFooterText(buildTurnFooterIndex(unpriced, 's'), 's', '0', {
    settings: { footerCostEnabled: false }
  }), null);
});

test('尾栏支持宿主真实 DOM data-turn-id（item_id = stepUuid:partIdx 或 toolCallId）映射回 wire turnId', () => {
  const summary = {
    turnOrder: ['0', '1'],
    turns: {
      '0': { turnId: '0', settled: true, endedAt: 2000, b: [1000, 500, 0, 100], costNano: 123000000, unpricedCount: 0, unreadableCount: 0, pricedTokens: 1600, hasSubscription: false, models: ['DeepSeek/deepseek-flash'] },
      '1': { turnId: '1', settled: true, endedAt: 3000, b: [2000, 18000, 0, 500], costNano: 0, unpricedCount: 0, unreadableCount: 0, pricedTokens: 0, hasSubscription: true, models: ['kimi-code/k3.2-flash'] }
    },
    sessionMain: { totalB: [3000, 18500, 0, 600], costNano: 123000000, preActivationCostNano: 0, unpricedCount: 0, unreadableCount: 0, settledTurnCount: 2, startedAt: 1000, lastEndedAt: 3000 },
    idToTurn: {
      'step-uuid-0': '0',
      'step-uuid-1': '1',
      'tool_abc123': '1'
    }
  };
  const idx = buildTurnFooterIndex(summary, 'session_x');
  const opts = { activationAt: 0, includeHistoryCost: true, locale: 'zh' };

  // reasoning/assistant item_id 形如 `${stepUuid}:0`：冒号前前缀映射到 turnId '1'（订阅尾栏）
  const f1 = resolveTurnFooterText(idx, 'session_x', 'step-uuid-1:1', opts);
  assert.ok(f1, 'stepUuid:partIdx 形式的 data-turn-id 能映射到订阅轮');
  assert.equal(f1.kind, 'subscription');
  assert.match(f1.text, /缓存 90% · 输出 500/);

  // tool_call item_id 直接作为气泡 id：映射到最后完成轮 turnId '1'（这里是订阅所以单订阅文案）
  const fTool = resolveTurnFooterText(idx, 'session_x', 'tool_abc123', opts);
  assert.ok(fTool && fTool.kind === 'subscription');

  // turn 0 的气泡（非最后已结束轮）只显示单值不拼本会话
  const f0 = resolveTurnFooterText(idx, 'session_x', 'step-uuid-0:0', opts);
  assert.ok(f0 && f0.kind === 'estimated');
  assert.ok(!f0.text.includes('本会话'), `非最后轮单值：${f0.text}`);

  // 最后已结束轮若是按量轮，验证通过 idToTurn 也能显示「本轮 ... 本会话 ...」双数字
  const summary2 = JSON.parse(JSON.stringify(summary));
  summary2.turnOrder = ['1', '0'];
  summary2.latestSettled = undefined;
  summary2.turns['0'].endedAt = 5000;
  summary2.idToTurn['bubble-last-uuid'] = '0';
  summary2.idToTurn['step-uuid-0'] = '0';
  const idx2 = buildTurnFooterIndex(summary2, 'session_x');
  const lastF = resolveTurnFooterText(idx2, 'session_x', 'bubble-last-uuid:0', opts);
  assert.ok(lastF.text.includes('本轮 ') && lastF.text.includes('本会话'), `idToTurn 映射后最新轮双数字：${lastF.text}`);

  // 未命中 id 返回 null，不串轮
  assert.equal(resolveTurnFooterText(idx, 'session_x', 'unknown-item-id:0', opts), null);
});
