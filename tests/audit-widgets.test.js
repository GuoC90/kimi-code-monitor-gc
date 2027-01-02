import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import { createSessionWidgets } from '../src/usage-center/session-widgets.js';
import { insertCompactDraft } from '../src/usage-center/composer-draft.js';
import {
  computeCompactionBudget,
  computeCacheWarmth,
  computeQuotaHigh5h,
  decideContinuation,
  CONTINUATION_POLICIES
} from '../src/usage-center/reminder.js';
import { buildLocalHandoffCard } from '../src/usage-center/handoff-card.js';
import { extractTailHandoffFacts, redactSecrets, computeTurnVerificationSignal } from '../src/usage-center/handoff-draft.js';
import { createCacheProbeTransport } from '../src/panel-app/cache-probe-http.js';
import { createCacheProbeController } from '../src/usage-center/cache-probe.js';
import { UC_CACHE_PROBE_JOBS_KEY, UC_LAST_HANDOFF_KEY } from '../src/usage-center/contracts.js';
import { formatCacheRemaining, parseIdleMinutes } from '../src/cache-hint-rules.js';

const MIN = 60_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function waitFor(cond, timeoutMs = 1_000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout');
    await sleep(5);
  }
}

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-audit-widgets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeStorage(initial = {}, dir = null) {
  const file = dir ? path.join(dir, 'storage.json') : null;
  const map = new Map(Object.entries(initial));
  const persist = () => { if (file) fs.writeFileSync(file, JSON.stringify(Object.fromEntries(map))); };
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); persist(); },
    removeItem: (k) => { map.delete(k); persist(); }
  };
}

function createDom(extra = '') {
  const dom = new JSDOM(`<!doctype html><html><body><main><div class="composer-card"><textarea class="composer-text"></textarea></div></main>${extra}</body></html>`, { url: 'https://example.test/sessions/s_a' });
  return dom;
}

function baseSummary(now) {
  return {
    turns: {}, turnOrder: [],
    sessionMain: { lastEndedAt: now - 60_000, startedAt: now - 600_000 },
    context: {
      lastRequestAt: now - 2 * MIN, lastCacheHitRatio: 0.99,
      compactionAt: 0, compactionCount: 0, compactionTokensAfter: null,
      measuredTokens: 200_000, measuredAt: now - 30_000,
      lastInputTokens: 200_000, lastInputAt: now - 30_000,
      turnInputDeltasAll: []
    }
  };
}

function widgetInput(now, patch = {}) {
  return {
    sessionId: 's_a',
    now,
    mainSummary: baseSummary(now),
    nativeContext: { tokens: { used: 200_000, max: 1_000_000 } },
    nativeSampleAt: now - 10_000,
    modelMaxContextSize: 1_000_000,
    currentModelAlias: 'kimi-code/k3.2-flash',
    currentModelKind: 'subscription',
    sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 88, monthPct: 30, fiveHourResetMs: now + 120 * MIN }] },
    ...patch
  };
}

function factsFixture(goal) {
  return { goal, constraints: [], editedFiles: [], commands: [], handoffEvidence: null };
}

test('底部渠道绑定：显式 channelModelAlias 空串不回退借用 currentModelAlias，tooltip 标明绑定渠道', (t) => {
  const dom = createDom();
  t.after(() => dom.window.close());
  const storage = makeStorage();
  const widgets = createSessionWidgets({ doc: dom.window.document, storage, initialSettings: { composerDockEnabled: true, reminderEnabled: true } });
  t.after(() => widgets.dispose());
  const now = 1_800_000_000_000;
  const sharedQuota = { kimiRows: [
    { id: 'kimi-current', label: '主', fiveHourPct: 3, monthPct: 98, fiveHourResetMs: now + 60 * MIN },
    { id: 'provider:other-sub', label: '副B', fiveHourPct: 1, monthPct: 0, fiveHourResetMs: now + 60 * MIN }
  ] };

  widgets.update(widgetInput(now, {
    sharedQuota,
    channelModelAlias: '',
    channelModelKind: 'subscription',
    currentModelAlias: 'other-sub/k3.2-flash',
    currentModelKind: 'subscription'
  }));
  const bar = dom.window.document.querySelector('.kcm-uc-inline-bar');
  assert.ok(bar);
  assert.equal(bar.dataset.mode, 'idle');
  assert.ok(!bar.title.includes('5h 1%'), `显式空渠道不应借用副渠道读数：${bar.title}`);
  assert.ok(bar.title.includes('5h --'), `无精确绑定渠道应显示未知读数：${bar.title}`);

  widgets.update(widgetInput(now, {
    sharedQuota,
    channelModelAlias: 'other-sub/k3.2-flash',
    channelModelKind: 'subscription',
    currentModelAlias: 'other-sub/k3.2-flash'
  }));
  assert.ok(bar.title.includes('副B'), `绑定副渠道时 tooltip 应标出渠道名：${bar.title}`);
  assert.ok(bar.title.includes('5h 1%'), bar.title);
});

test('预览卡刷新数据：旧卡关闭并生成新卡后，旧刷新迟到回包不得覆盖新卡存档', async (t) => {
  const dir = makeTempDir(t);
  const storage = makeStorage({}, dir);
  const dom = createDom();
  t.after(() => dom.window.close());
  const slowRefresh = deferred();
  let call = 0;
  const widgets = createSessionWidgets({
    doc: dom.window.document,
    storage,
    initialSettings: { composerDockEnabled: true, reminderEnabled: true },
    clipboardWrite: async () => true,
    getHandoffFacts: () => {
      call += 1;
      if (call === 2) return slowRefresh.promise;
      return Promise.resolve(factsFixture(call === 1 ? '初次目标G1' : '新卡目标G3'));
    }
  });
  t.after(() => widgets.dispose());
  widgets.update(widgetInput(1_800_000_000_000));
  const doc = dom.window.document;

  doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
  await waitFor(() => Boolean(doc.querySelector('.kcm-uc-handoff-card')));
  doc.querySelector('.kcm-uc-handoff-refresh').click();
  await waitFor(() => call === 2);

  doc.querySelector('.kcm-uc-handoff-close').click();
  assert.equal(doc.querySelector('.kcm-uc-handoff-card'), null);
  doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
  await waitFor(() => doc.querySelector('.kcm-uc-handoff-text')?.value.includes('新卡目标G3'));
  const cardBText = doc.querySelector('.kcm-uc-handoff-text').value;

  slowRefresh.resolve(factsFixture('迟到旧刷新OLD'));
  await sleep(30);

  assert.ok(!doc.querySelector('.kcm-uc-handoff-text').value.includes('迟到旧刷新OLD'));
  const saved = JSON.parse(storage.getItem(UC_LAST_HANDOFF_KEY));
  assert.equal(saved.text, cardBText, '存档不得被已关闭旧卡的迟到刷新覆盖');
});

test('生成交接在剪贴板阶段被切会话打断：不写入失效交接存档、不弹卡', async (t) => {
  const dir = makeTempDir(t);
  const storage = makeStorage({ [UC_LAST_HANDOFF_KEY]: JSON.stringify({ sessionId: 'seed', text: 'SENTINEL' }) }, dir);
  const dom = createDom();
  t.after(() => dom.window.close());
  const clip = deferred();
  let clipCalled = false;
  const widgets = createSessionWidgets({
    doc: dom.window.document,
    storage,
    initialSettings: { composerDockEnabled: true, reminderEnabled: true },
    clipboardWrite: () => { clipCalled = true; return clip.promise; },
    getHandoffFacts: async () => factsFixture('旧会话交接目标')
  });
  t.after(() => widgets.dispose());
  widgets.update(widgetInput(1_800_000_000_000));
  const doc = dom.window.document;
  doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
  await waitFor(() => clipCalled);

  widgets.update(widgetInput(1_800_000_000_000, { sessionId: 's_b' }));
  clip.resolve(true);
  await sleep(30);

  assert.equal(JSON.parse(storage.getItem(UC_LAST_HANDOFF_KEY)).text, 'SENTINEL');
  assert.equal(doc.querySelector('.kcm-uc-handoff-card'), null);
});

test('composer-draft：ProseMirror 优先于普通 textarea，缺 composerCard 时不写页面其它输入框', async (t) => {
  const prompt = '/compact 保留目标与未完成步骤';
  const domA = new JSDOM('<!doctype html><div class="composer-card"><textarea class="measure-box"></textarea><div class="ProseMirror" contenteditable="true"></div></div>');
  t.after(() => domA.window.close());
  const resA = await insertCompactDraft({ doc: domA.window.document, text: prompt });
  assert.equal(resA.mode, 'insert');
  assert.equal(domA.window.document.querySelector('.measure-box').value, '', '普通前置 textarea 不应抢占 ProseMirror');
  assert.ok(domA.window.document.querySelector('.ProseMirror').textContent.includes('/compact'));

  const domB = new JSDOM('<!doctype html><textarea class="outside"></textarea>');
  t.after(() => domB.window.close());
  const copied = [];
  const resB = await insertCompactDraft({ doc: domB.window.document, text: prompt, clipboardWrite: async (txt) => { copied.push(txt); return true; } });
  assert.equal(domB.window.document.querySelector('.outside').value, '');
  assert.equal(resB.mode, 'clipboard');
  assert.deepEqual(copied, [prompt]);
});

test('composer-draft：只读/禁用输入框不写入转剪贴板；非 /compact 文本单次插入不重复复制', async (t) => {
  const prompt = '/compact 保留现场';
  const domRo = new JSDOM('<!doctype html><div class="composer-card"><textarea readonly></textarea></div>');
  t.after(() => domRo.window.close());
  const copiedRo = [];
  const resRo = await insertCompactDraft({ doc: domRo.window.document, text: prompt, clipboardWrite: async (x) => { copiedRo.push(x); return true; } });
  assert.equal(domRo.window.document.querySelector('textarea').value, '');
  assert.equal(resRo.mode, 'clipboard');
  assert.deepEqual(copiedRo, [prompt]);

  const domCe = new JSDOM('<!doctype html><div class="composer-card"><div class="ProseMirror" contenteditable="true"></div></div>');
  t.after(() => domCe.window.close());
  const copiedCe = [];
  const text = '保留现场检查点（非命令文本）';
  const resCe = await insertCompactDraft({ doc: domCe.window.document, text, clipboardWrite: async (x) => { copiedCe.push(x); return true; } });
  assert.equal(resCe.mode, 'insert');
  assert.equal(copiedCe.length, 0, '已成功写入编辑器时不应再重复复制剪贴板');
  assert.ok(domCe.window.document.querySelector('.ProseMirror').textContent.includes(text));
});

test('reminder 数值边界：tokensUsed/命中率 null 或空白不误算 0，数字字符串按契约识别', () => {
  assert.equal(computeCompactionBudget({ tokensUsed: null, maxTokens: 1_000_000 }), null);
  assert.equal(computeCompactionBudget({ tokensUsed: '', maxTokens: 1_000_000 }), null);
  assert.equal(computeCompactionBudget({ tokensUsed: '  ', maxTokens: 1_000_000 }), null);
  assert.equal(computeCompactionBudget({ tokensUsed: true, maxTokens: 1_000_000 }), null);
  assert.equal(computeCompactionBudget({ tokensUsed: 0, maxTokens: 1_000_000 }).used, 0);
  assert.equal(computeCacheWarmth({ modelKind: 'subscription', lastRequestAt: 1_000, now: 2_000, lastCacheHitRatio: null }).lastCacheHitRatio, null);

  assert.equal(computeQuotaHigh5h({ fiveHourPct: '85', pace: null, now: 10_000 }), true);
  assert.equal(computeQuotaHigh5h({ fiveHourPct: '  ', pace: null, now: 10_000 }), false);
  assert.equal(computeQuotaHigh5h({ fiveHourPct: null, pace: null, now: 10_000 }), false);

  const now = 1_800_000_000_000;
  const r = decideContinuation({
    modelKind: 'subscription',
    nativeContext: { tokens: { used: 500_000, max: 1_000_000 } },
    nativeSampleAt: now - 1_000,
    contextSummary: { compactionCount: '2', compactionAt: 0, lastRequestAt: now - 60_000, lastCacheHitRatio: 0.99 },
    lastEndedAt: now - 60_000,
    agentBusy: false
  }, now, CONTINUATION_POLICIES.balanced);
  assert.deepEqual(r.reasonCodes, ['multi_compaction_carry_handoff']);
});

test('decideContinuation：会话回合未结束或字符串工作态时抑制 P3b 新开建议', () => {
  const now = 1_800_000_000_000;
  const base = {
    modelKind: 'subscription',
    nativeContext: { tokens: { used: 500_000, max: 1_000_000 } },
    nativeSampleAt: now - 1_000,
    contextSummary: {
      compactionCount: 2, compactionAt: 0,
      lastRequestAt: now - 60_000, lastCacheHitRatio: 0.99,
      lastTurnPromptAt: now - 20_000
    },
    lastEndedAt: now - 60_000
  };
  const openTurn = decideContinuation({ ...base, agentBusy: false }, now, CONTINUATION_POLICIES.balanced);
  assert.equal(openTurn.primary, 'none', 'lastTurnPromptAt > lastEndedAt 表示回合进行中，不应建议新开');
  assert.equal(openTurn.metrics.taskBoundaryScore, 0);

  const thinking = decideContinuation({ ...base, contextSummary: { ...base.contextSummary, lastTurnPromptAt: 0 }, agentBusy: 'thinking' }, now, CONTINUATION_POLICIES.balanced);
  assert.equal(thinking.primary, 'none', '工作态白名单字符串 thinking 同样视为忙碌');
});

const promptLine = (id, text, t) => JSON.stringify({ type: 'turn.prompt', promptId: id, origin: { kind: 'user' }, input: [{ type: 'text', text }], time: t }) + '\n';
const callLine = (id, name, args, t) => JSON.stringify({ type: 'context.append_loop_event', time: t, event: { type: 'tool.call', toolCallId: id, name, args } }) + '\n';
const resultLine = (id, output, t, isError = false) => JSON.stringify({ type: 'context.append_loop_event', time: t, event: { type: 'tool.result', toolCallId: id, result: { output, isError } } }) + '\n';

test('交接卡验证时序：运行中改码不算验证后改码，后续结果晚于失败即算已恢复', () => {
  const wire = promptLine('p1', '跑测试', 10)
    + callLine('v1', 'Bash', { command: 'npm test' }, 100)
    + callLine('e1', 'Edit', { file_path: '/repo/src/a.js' }, 150)
    + resultLine('v1', 'pass 10\nfail 0', 200);
  const facts = extractTailHandoffFacts(wire);
  assert.equal(facts.lastVerifyFact?.resultTime, 200, 'lastVerifyFact 携带验证完成时间');
  const card = buildLocalHandoffCard({ facts, sessionId: 's', generatedAt: 1_000 });
  assert.ok(card.includes('其后无新的代码文件改动记录'), `验证完成于 200，150 的改码发生在验证完成前：${card}`);
  assert.ok(!card.includes('验证后又有代码文件改动'));

  const recoveredCard = buildLocalHandoffCard({
    sessionId: 's', generatedAt: 1_000,
    facts: {
      lastVerifyFact: null,
      lastCodeEditAt: 0,
      commands: [{ command: 'npm test', isVerify: true, completed: true, failed: false, time: 105, resultTime: 130, familyKeys: ['test-suite'] }],
      handoffEvidence: {
        commands: [{ toolCallId: 'f1', time: 100, resultTime: 120, command: 'npm test', isVerify: true, completed: true, failed: true, exitCode: 1, familyKeys: ['test-suite'], errorSnippet: 'AssertionError: boom' }]
      }
    }
  });
  assert.ok(!recoveredCard.includes('未恢复验证失败：'), `后续验证 130 才完成且通过，应按 resultTime 判定已恢复：${recoveredCard}`);
});

test('redactSecrets：JSON 引号包裹的 key 名同样脱敏', () => {
  const input = '{"api_key":"abcdef123456789","token": "tokvalue98765432","password": "pwsecret123456"}';
  const out = redactSecrets(input);
  for (const secret of ['abcdef123456789', 'tokvalue98765432', 'pwsecret123456']) {
    assert.ok(!out.includes(secret), `密钥未脱敏：${out}`);
  }
});

test('computeTurnVerificationSignal：context.append_message 的真实用户消息也重置验证信号', () => {
  const okTurn = [promptLine('p1', '修 bug', 10), callLine('c1', 'Bash', { command: 'npm test' }, 20), resultLine('c1', 'pass 5', 30)].join('\n');
  const userMsg = JSON.stringify({ type: 'context.append_message', time: 40, message: { role: 'user', origin: { kind: 'user' }, content: [{ type: 'text', text: '再改一处' }] } });
  const hookMsg = JSON.stringify({ type: 'context.append_message', time: 40, message: { role: 'user', origin: { kind: 'hook' }, content: [{ type: 'text', text: '系统钩子提示' }] } });
  assert.equal(computeTurnVerificationSignal(`${okTurn}\n${userMsg}`), false);
  assert.equal(computeTurnVerificationSignal(`${okTurn}\n${hookMsg}`), true);
});

test('cache-probe-http：响应头到达后 body 悬挂仍触发超时；外部 signal 监听成对清理', async () => {
  const KAP = 'http://127.0.0.1:31234';
  const t = createCacheProbeTransport({
    baseUrl: KAP,
    timeoutMs: 40,
    fetchImpl: async (url) => {
      if (url.startsWith(KAP)) return { ok: true, status: 200, async json() { return { id: 'DS', type: 'openai', base_url: 'https://api.deepseek.com', api_key: 'sk-abcdef1234567890' }; } };
      return { ok: true, status: 200, json: () => new Promise(() => {}) };
    }
  });
  const outcome = await Promise.race([
    t.sendProbeChat({ providerId: 'DS', modelId: 'm', promptText: 'hi' }).then(() => 'resolved', (err) => err.message),
    sleep(250).then(() => 'HUNG')
  ]);
  assert.notEqual(outcome, 'HUNG', 'body json 悬挂不得绕过探针超时');
  assert.match(outcome, /超时/);

  const ac = new AbortController();
  let added = 0;
  let removed = 0;
  const origAdd = ac.signal.addEventListener.bind(ac.signal);
  const origRemove = ac.signal.removeEventListener.bind(ac.signal);
  ac.signal.addEventListener = (type, fn, opts) => { if (type === 'abort') added += 1; return origAdd(type, fn, opts); };
  ac.signal.removeEventListener = (type, fn, opts) => { if (type === 'abort') removed += 1; return origRemove(type, fn, opts); };
  const tOk = createCacheProbeTransport({
    baseUrl: KAP,
    timeoutMs: 1_000,
    fetchImpl: async (url) => {
      if (url.startsWith(KAP)) return { ok: true, status: 200, async json() { return { id: 'DS', type: 'openai', base_url: 'https://api.deepseek.com', api_key: 'sk-abcdef1234567890' }; } };
      return { ok: true, status: 200, async json() { return { usage: { prompt_tokens: 100, prompt_cache_hit_tokens: 90 } }; } };
    }
  });
  await tOk.sendProbeChat({ providerId: 'DS', modelId: 'm', promptText: 'hi', signal: ac.signal });
  assert.ok(added >= 1, '外部 signal 应接入在途请求取消');
  assert.equal(removed, added, '请求完成后外部 abort 监听必须移除');
});

test('cache-probe controller：异常 measuring 任务恢复 error、按测量先后判冷停、损坏 prefixes 不抛出', async () => {
  const base = 1_800_000_000_000;
  const mkStorage = (obj) => makeStorage({ [UC_CACHE_PROBE_JOBS_KEY]: JSON.stringify(obj) });
  const s1 = mkStorage({
    'DS/m': { modelAlias: 'DS/m', modelId: 'm', providerId: 'DS', status: 'measuring', startedAt: base, prefixes: [{ seed: 'a', status: 'pending', dueAt: base }] }
  });
  const c1 = createCacheProbeController({ storage: s1, nowFn: () => base, transport: { resolveProviderInfo: async () => ({ id: 'DS', hasApiKey: true }), sendProbeChat: async () => ({ hitRatio: 1 }) } });
  assert.equal(c1.getSnapshot().jobs['DS/m'].status, 'error', '顶层 measuring 残留任务应恢复为 error');
  c1.dispose();

  const s2 = mkStorage({
    'DS/m': {
      modelAlias: 'DS/m', modelId: 'm', providerId: 'DS', status: 'running', startedAt: base - 200 * MIN, reachedCold: false,
      prefixes: [
        { gapMin: 35, seed: 'p35', dueAt: base + 35 * MIN, status: 'pending', baselineDone: true },
        { gapMin: 50, seed: 'p50', dueAt: base + 50 * MIN, status: 'done', baselineDone: true, hitRatio: 0.1, actualGapMs: 50 * MIN, measuredAt: base + 1 * MIN },
        { gapMin: 100, seed: 'p100', dueAt: base + 100 * MIN, status: 'done', baselineDone: true, hitRatio: 0.1, actualGapMs: 100 * MIN, measuredAt: base + 2 * MIN },
        { gapMin: 140, seed: 'p140', dueAt: base + 140 * MIN, status: 'pending', baselineDone: true }
      ]
    }
  });
  const c2 = createCacheProbeController({ storage: s2, nowFn: () => base + 40 * MIN, transport: { resolveProviderInfo: async () => ({ id: 'DS', hasApiKey: true }), sendProbeChat: async () => ({ hitRatio: 0.99 }) } });
  await c2.tick();
  assert.equal(c2.getSnapshot().jobs['DS/m'].status, 'running', '最新两次测量是 50m 冷、35m 热，不得因数组顺序误判两次连续冷');
  c2.dispose();

  const s3 = mkStorage({ 'DS/m': { modelAlias: 'DS/m', status: 'running', startedAt: base, prefixes: 'broken' } });
  const c3 = createCacheProbeController({ storage: s3, nowFn: () => base, transport: { resolveProviderInfo: async () => ({ id: 'DS', hasApiKey: true }), sendProbeChat: async () => ({ hitRatio: 1 }) } });
  await assert.doesNotReject(() => c3.tick());
  assert.equal(c3.getSnapshot().jobs['DS/m'].status, 'error');
  c3.dispose();
});

test('cache-hint-rules：非有限倒计时不输出 NaN/Infinity，带小时前缀文本不误判为分钟级空闲', () => {
  assert.equal(formatCacheRemaining(NaN), '0:00');
  assert.equal(formatCacheRemaining(Infinity), '0:00');
  assert.equal(formatCacheRemaining(undefined), '0:00');
  assert.equal(parseIdleMinutes('1h 27m'), null);
  assert.equal(parseIdleMinutes('2 小时 26 分'), null);
});

test('cache-probe controller：取消任务通过 AbortSignal 中止在途探针请求', async () => {
  let inFlightSignal = null;
  let abortedCount = 0;
  const releaseFns = [];
  const storage = makeStorage();
  const ctrl = createCacheProbeController({
    storage,
    nowFn: () => 1_800_000_000_000,
    transport: {
      resolveProviderInfo: async () => ({ id: 'DS', type: 'openai', hasApiKey: true }),
      sendProbeChat: ({ signal }) => new Promise((resolve, reject) => {
        releaseFns.push(() => resolve({ hitRatio: 1 }));
        if (!inFlightSignal) inFlightSignal = signal;
        signal?.addEventListener('abort', () => {
          abortedCount += 1;
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        }, { once: true });
      })
    }
  });
  try {
    await ctrl.startProbe('DS/m');
    await waitFor(() => releaseFns.length >= 3);
    ctrl.cancelProbe('DS/m');
    assert.equal(inFlightSignal?.aborted, true, 'cancelProbe 应 abort 在途探针的 signal');
    releaseFns.forEach((fn) => fn());
    await ctrl.whenIdle();
    assert.ok(abortedCount >= 1);
  } finally {
    releaseFns.forEach((fn) => fn());
    ctrl.dispose();
  }
});

test('cache-probe-http：外部 signal 中止悬挂 body 立即拒绝且不等 60s 超时', async () => {
  const KAP = 'http://127.0.0.1:31234';
  const ac = new AbortController();
  const t = createCacheProbeTransport({
    baseUrl: KAP,
    timeoutMs: 60_000,
    fetchImpl: async (url) => {
      if (url.startsWith(KAP)) return { ok: true, status: 200, async json() { return { id: 'DS', type: 'openai', base_url: 'https://api.deepseek.com', api_key: 'sk-abcdef1234567890' }; } };
      return { ok: true, status: 200, json: () => new Promise(() => {}) };
    }
  });
  const pending = t.sendProbeChat({ providerId: 'DS', modelId: 'm', promptText: 'hi', signal: ac.signal })
    .then(() => 'resolved', (err) => err.message);
  await sleep(20);
  ac.abort();
  const outcome = await Promise.race([pending, sleep(250).then(() => 'HUNG')]);
  assert.notEqual(outcome, 'HUNG', '外部 abort 后悬挂 body 应立即拒绝');
});

test('定向压缩读日志途中宿主替换 composer-card：绝不把旧流程写进替换后的新输入框', async (t) => {
  const dom = createDom();
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const copied = [];
  const slowFacts = deferred();
  const widgets = createSessionWidgets({
    doc,
    storage: makeStorage(),
    initialSettings: { composerDockEnabled: true, reminderEnabled: true },
    clipboardWrite: async (txt) => { copied.push(txt); return true; },
    getHandoffFacts: () => slowFacts.promise
  });
  t.after(() => widgets.dispose());
  widgets.update(widgetInput(1_800_000_000_000, {
    nativeContext: { tokens: { used: 880_000, max: 1_000_000 } },
    modelMaxContextSize: 1_000_000,
    sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 20, monthPct: 10, fiveHourResetMs: 1_800_000_000_000 + 120 * MIN }] }
  }));
  const btn = doc.querySelector('.kcm-uc-compact-draft-btn');
  assert.ok(btn);
  btn.click();
  await sleep(5);

  const newCard = doc.createElement('div');
  newCard.className = 'composer-card';
  const newTa = doc.createElement('textarea');
  newTa.className = 'composer-text';
  newCard.appendChild(newTa);
  doc.querySelector('.composer-card').replaceWith(newCard);
  slowFacts.resolve(factsFixture('旧回合压缩目标'));
  await waitFor(() => copied.length > 0 || newCard.querySelector('textarea').value !== '');
  assert.equal(newCard.querySelector('textarea').value, '', 'composer 根节点已替换时不得写入替换后的输入框');
  assert.equal(copied.length, 1, '降级为剪贴板且不覆盖新输入框');
});
