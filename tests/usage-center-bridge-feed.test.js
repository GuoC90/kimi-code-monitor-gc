import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost/sessions/session_abc-1' });
for (const key of ['window', 'document', 'location', 'navigator', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'localStorage', 'sessionStorage', 'getComputedStyle']) {
  if (!globalThis[key] || key === 'location' || key === 'navigator') {
    try { globalThis[key] = dom.window[key]; } catch { /* 只读全局跳过 */ }
  }
}
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.chrome = globalThis.chrome || {
  runtime: { getURL: (value) => String(value), onMessage: { addListener() {} }, sendMessage: async () => ({}) },
  storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} }, session: { get: async () => ({}), set: async () => {} } }
};

const { createBridgeFeed } = await import('../src/usage-center/bridge-feed.js');

function makeFeed(overrides = {}) {
  const listeners = new Set();
  const panelState = {
    lastQuotaPct: { '5h': 17.2, week: 30, month: 22.5 },
    quotaResetAt: { '5h': 1800000000000, week: 1800600000000, month: null },
    quotaFetchedAt: 1798100000000 - 10_000,
    lastMonthQuota: { usedRatio: 0.225, resetAt: '2026-12-31T16:00:00.000Z' },
    externalProviders: [
      { id: 'ext-1', provider: 'deepseek', total: 294.42, granted: 10, paid: 284.42, currency: '¥', fetchedAt: 1798100000000 - 5000, error: '' },
      { id: 'ext-2', provider: 'kimi-api', total: 50, currency: '¥' }
    ],
    agentModelHint: { main: 'kimi-code/k3.2-flash' },
    ...overrides.panelState
  };
  let bridgeSid = 'session_bridge-default';
  const secondary = overrides.secondary || [];
  const feed = createBridgeFeed({
    panelState,
    getSessionIdFn: () => bridgeSid,
    getSecondaryAccountsFn: () => secondary,
    subscribeFn: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    getPathname: () => overrides.pathname !== undefined ? overrides.pathname : '/sessions/session_abc-1',
    now: () => 1798100000000
  });
  return { feed, listeners, emit: (msg) => listeners.forEach((fn) => fn(msg)), setBridgeSid: (s) => { bridgeSid = s; } };
}

test('getSharedQuotaSnapshot 只产出 5h 与月总额和 DeepSeek 余额，不带周/月度代码', () => {
  const { feed } = makeFeed();
  const snap = feed.getSharedQuotaSnapshot();
  assert.equal(snap.kimiRows.length, 1);
  assert.equal(snap.kimiRows[0].fiveHourPct, 17.2);
  assert.equal(snap.kimiRows[0].monthPct, 22.5);
  assert.equal(snap.kimiRows[0].fiveHourResetMs, 1800000000000);
  assert.ok(snap.kimiRows[0].monthResetMs > 0);
  assert.equal(snap.kimiRows[0].stale, false);
  assert.ok(!('weekPct' in snap.kimiRows[0]));
  assert.equal(snap.deepseek.total, 294.42);
  assert.equal(snap.deepseek.granted, 10);
  assert.equal(snap.deepseek.paid, 284.42);
  assert.ok(!('keyTail' in snap.deepseek));
});

test('渠道副账号合并进 kimiRows，key 不在 deepseek 快照泄露且过滤非 DeepSeek 外部账户', () => {
  const { feed } = makeFeed({
    secondary: [
      { id: 'provider:Kimi For Coding', label: 'Kimi For Coding', pct5h: 40, reset5hMs: 1800000100000, pctMonth: 55.5, resetMonthMs: 1800000200000, fetchedAt: 1798100000000 - 1000 },
      { id: 'provider:KC2', label: 'Kimi For Coding2', pct5h: null, reset5hMs: null, pctMonth: 12, resetMonthMs: 1800000300000, needsReauth: true }
    ]
  });
  const snap = feed.getSharedQuotaSnapshot();
  assert.equal(snap.kimiRows.length, 3);
  assert.equal(snap.kimiRows[1].label, 'Kimi For Coding');
  assert.equal(snap.kimiRows[1].monthPct, 55.5);
  assert.equal(snap.kimiRows[2].stale, true);
  assert.equal(snap.deepseek.total, 294.42);
});

test('stale 判定：旧成功值或失败标记不抹掉数值只标 stale', () => {
  const { feed } = makeFeed({
    panelState: {
      quotaFetchedAt: 1798100000000 - 10 * 60_000,
      externalProviders: [{ id: 'ext-1', provider: 'deepseek', total: 6.7, granted: 1, paid: 5.7, fetchedAt: 1798100000000 - 20_000, error: 'HTTP 503' }]
    }
  });
  const snap = feed.getSharedQuotaSnapshot();
  assert.equal(snap.kimiRows[0].stale, true);
  assert.equal(snap.deepseek.total, 6.7);
  assert.equal(snap.deepseek.stale, true);
  assert.equal(snap.deepseek.error, 'HTTP 503');
});

test('getFocusedSessionId 优先实时路由，主页/非会话路由返回空不读旧 bridge sid', () => {
  const onSession = makeFeed({ pathname: '/sessions/session_xyz-9' });
  assert.equal(onSession.feed.getFocusedSessionId(), 'session_xyz-9');
  const onHome = makeFeed({ pathname: '/' });
  assert.equal(onHome.feed.getFocusedSessionId(), '');
  const badPath = makeFeed({ pathname: '/sessions/..%2Fbad' });
  assert.equal(badPath.feed.getFocusedSessionId(), '');
});

test('bridge-feed：quota 样本通过订阅消息节流记录并持久化到 localStorage', () => {
  const map = new Map();
  const storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) };
  let bridgeHandler = null;
  let nowMs = 1_000_000;
  const panelState = { lastQuotaPct: { '5h': 20 } };
  const f = createBridgeFeed({
    panelState,
    getSessionIdFn: () => '',
    getSecondaryAccountsFn: () => [],
    subscribeFn: (fn) => { bridgeHandler = fn; return () => {}; },
    getPathname: () => '/',
    storage,
    now: () => nowMs
  });
  f.subscribe(() => {});
  bridgeHandler({ type: 'quota' });
  nowMs += 5_000;
  bridgeHandler({ type: 'quota' });
  nowMs += 40_000;
  bridgeHandler({ type: 'quota' });
  assert.deepEqual(f.getQuotaSamples().map(s => s.pct), [20, 20]);
  assert.ok(map.get('kcm.uc.quotaSamples').includes('"pct":20'));
  f.dispose();
});

test('bridge-feed 转发 compacting 与 hasPendingCompaction（payload 与顶层兼容，不透传指令文本）', () => {
  const f = makeFeed();
  const got = [];
  const unsub = f.feed.subscribe((e) => got.push(e));
  f.emit({ type: 'event', event: { type: 'agent.status.updated', session_id: 'session_abc-1', agent_id: 'main', payload: { status: 'running', compacting: false, pending_compaction: { prompt_id: 'p1', instruction: 'SECRET_INSTR_TEXT' } } } });
  f.emit({ type: 'event', event: { type: 'agent.status.updated', session_id: 'session_abc-1', agent_id: 'main', payload: { status: 'running', compacting: false, pending_compaction: null } } });
  f.emit({ type: 'event', event: { type: 'agent.status.updated', session_id: 'session_abc-1', agent_id: 'main', compacting: true, pending_compaction: { prompt_id: 'p2' }, payload: {} } });
  unsub();
  f.feed.dispose?.();

  assert.equal(got.length, 3);
  assert.equal(got[0].hasPendingCompaction, true);
  assert.equal(got[0].compacting, false);
  assert.equal(got[1].hasPendingCompaction, false);
  assert.equal(got[1].compacting, false);
  assert.equal(got[2].hasPendingCompaction, true);
  assert.equal(got[2].compacting, true);
  assert.equal(JSON.stringify(got).includes('SECRET_INSTR_TEXT'), false, '不转发压缩指令正文');
});

test('端到端接缝：kap type:"agent" 原始帧经 protocol3Transcript 转换后被 bridge-feed 正确识别排队/压缩状态', async () => {
  const { createProtocol3Transcript } = await import('../src/transcript.js');
  const transcript = createProtocol3Transcript();
  const f = makeFeed();
  const got = [];
  const unsub = f.feed.subscribe((e) => got.push(e));

  const rawQueued = { type: 'agent', session_id: 'session_abc-1', agent_id: 'main', status: 'running', model: 'k3', compacting: false, pending_compaction: { prompt_id: 'pc1', instruction: '勿外泄指令' } };
  for (const ev of transcript.events(rawQueued)) f.emit({ type: 'event', event: ev });
  const rawIdle = { type: 'agent', session_id: 'session_abc-1', agent_id: 'main', status: 'idle', compacting: false, pending_compaction: null };
  for (const ev of transcript.events(rawIdle)) f.emit({ type: 'event', event: ev });
  const rawCompacting = { type: 'agent', session_id: 'session_abc-1', agent_id: 'main', status: 'running', compacting: true, pending_compaction: null };
  for (const ev of transcript.events(rawCompacting)) f.emit({ type: 'event', event: ev });
  unsub();
  f.feed.dispose?.();

  assert.equal(got.length, 3);
  assert.deepEqual(got.map((e) => [e.hasPendingCompaction, e.compacting]), [[true, false], [false, false], [false, true]]);
  assert.equal(JSON.stringify(got).includes('勿外泄指令'), false);
});

test('subscribe 只转发有意义事件且主/子代理归属可辨，dispose 后不再回调', () => {
  const f = makeFeed();
  const got = [];
  const unsub = f.feed.subscribe((e) => got.push(e));
  f.emit({ type: 'quota', quota: {} });
  f.emit({ type: 'external', providers: [] });
  f.emit({ type: 'session', sid: 'session_new-1' });
  f.emit({ type: 'event', event: { type: 'turn.step.completed', session_id: 'session_new-1', agent_id: 'main', payload: { turnId: '3' } } });
  f.emit({ type: 'event', event: { type: 'turn.ended', session_id: 'session_new-1', agent_id: 'main', payload: { turnId: '3' } } });
  f.emit({ type: 'event', event: { type: 'assistant.delta', session_id: 'session_new-1', agent_id: 'main', payload: { text: 'secret body' } } });
  f.emit({ type: 'petConfig', config: {} });

  assert.deepEqual(got.map((g) => g.kind), ['quota', 'quota', 'session', 'activity', 'activity']);
  assert.equal(got[2].sessionId, 'session_new-1');
  assert.equal(got[3].agentId, 'main');
  assert.equal(got[3].eventType, 'turn.step.completed');
  assert.equal(got[4].eventType, 'turn.ended');
  assert.equal(JSON.stringify(got).includes('secret body'), false, '不转发对话正文到挂件链路');

  unsub();
  f.emit({ type: 'quota', quota: {} });
  assert.equal(got.length, 5);

  const unsub2 = f.feed.subscribe((e) => got.push(e));
  f.feed.dispose();
  f.emit({ type: 'quota', quota: {} });
  assert.equal(got.length, 5, 'dispose 释放全部底层订阅');
  unsub2();
});

test('getMainModelAlias 返回主代理当前模型提示', () => {
  const { feed } = makeFeed();
  assert.equal(feed.getMainModelAlias(), 'kimi-code/k3.2-flash');
});

test('getSharedQuotaSnapshot 副行透传 providerId（无 providerId 时安全置空）', () => {
  const { feed } = makeFeed({
    secondary: [
      { id: 'provider:Kimi For Coding', providerId: 'Kimi For Coding', label: '副号显示名', pct5h: 40 },
      { id: 'provider:no-prov', label: '无 providerId', pct5h: 10 }
    ]
  });
  const snap = feed.getSharedQuotaSnapshot();
  assert.equal(snap.kimiRows[1].providerId, 'Kimi For Coding');
  assert.equal(snap.kimiRows[2].providerId, '');
});

test('副账号 fetchedAt=null 标 stale（按过期处理）且保留读数', () => {
  const { feed } = makeFeed({
    secondary: [{ id: 'provider:kc', label: 'KC', pct5h: 95, reset5hMs: 1800000100000, pctMonth: 40, resetMonthMs: 1800000200000, fetchedAt: null }]
  });
  const row = feed.getSharedQuotaSnapshot().kimiRows[1];
  assert.equal(row.fiveHourPct, 95);
  assert.equal(row.stale, true, 'fetchedAt 为 null 不能当作新鲜');
});
