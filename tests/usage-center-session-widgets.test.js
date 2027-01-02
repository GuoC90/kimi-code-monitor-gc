import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { UC_SETTINGS_KEY, DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';
import {
  loadUcSettings,
  saveUcSettings,
  createSessionWidgets,
  resolveBarActions
} from '../src/usage-center/session-widgets.js';
import { ensureWidgetStyles, WIDGET_STYLES } from '../src/usage-center/widget-styles.js';
import { formatCompactTokens } from '../src/usage-center/format.js';

const MIN = 60_000;

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
    values
  };
}

function createDom(extra = '') {
  return new JSDOM(`<!doctype html><html><head></head><body>
    <aside class="side"></aside>
    <main>
      <div class="a-msg turn-anchor" data-turn-id="0">
        <div class="a-msg-ft"><button class="kbm-star">star</button></div>
      </div>
      <div class="a-msg turn-anchor" data-turn-id="1"><div class="a-msg-ft"></div></div>
      <div class="composer-card"><textarea class="composer-text"></textarea><div class="native-stats">N 轮 N 步</div></div>
    </main>
    ${extra}
  </body></html>`, { url: 'https://example.test/sessions/session_a' });
}

function makeTurn(overrides = {}) {
  return {
    turnId: '0', settled: true, endedAt: 100, b: [1000, 99000, 0, 1200], steps: 2,
    costNano: 0, unpricedCount: 0, unreadableCount: 0, pricedTokens: 0,
    hasSubscription: true, models: ['kimi-code/k3.2-flash'], ...overrides
  };
}

function makeSummary(overrides = {}) {
  const now = 1_000_000;
  return {
    turns: { 0: makeTurn(), 1: makeTurn({ turnId: '1', steps: 3, b: [2000, 98000, 0, 2000] }) },
    turnOrder: ['0', '1'],
    sessionMain: {
      totalB: [3000, 197000, 0, 3200], costNano: 0, preActivationCostNano: 0,
      unpricedCount: 0, unreadableCount: 0, settledTurnCount: 2,
      startedAt: 10, lastEndedAt: 100
    },
    context: {
      measuredTokens: 610_000, measuredAt: now - 60_000,
      lastInputTokens: 600_000, lastInputAt: now - 60_000,
      compactionTokensAfter: null, compactionAt: 0,
      lastRequestAt: now - 3 * MIN, lastCacheHitRatio: 0.99, recentStepDeltas: []
    },
    ...overrides
  };
}

function baseInput(overrides = {}) {
  return {
    sessionId: 'session_a',
    settings: { ...DEFAULT_UC_SETTINGS },
    mainSummary: makeSummary(),
    liveTurn: null,
    nativeContext: { tokens: { used: 640_000, max: 1_048_576 }, groups: [{ role: 'system', tokens: 10400, count: 1 }] },
    nativeSampleAt: 1_000_000,
    loopControl: null,
    compactionPhase: 'idle',
    sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 61, monthPct: 41, fiveHourResetMs: 1_000_000 + 4 * MIN, stale: false }], deepseek: { total: 291.26, granted: 0, paid: 291.26 } },
    currentModelAlias: 'kimi-code/k3.2-flash',
    currentModelKind: 'subscription',
    modelMaxContextSize: 1_048_576,
    activationAt: 0,
    now: 1_000_000,
    ...overrides
  };
}

function mount(dom, options = {}) {
  return createSessionWidgets({
    doc: dom.window.document,
    storage: createStorage(),
    getLocale: () => 'zh',
    ...options
  });
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

test('订阅尾栏：最新轮显示步数/缓存/输出，老轮默认不常驻，切开关恢复；原星标与显隐不动', async () => {
  const dom = createDom();
  const widgets = mount(dom, { initialSettings: { ...DEFAULT_UC_SETTINGS, composerDockEnabled: false } });
  try {
    const doc = dom.window.document;
    const input = baseInput();
    widgets.update(input);
    const f0 = doc.querySelector('.a-msg[data-turn-id="0"] .a-msg-ft');
    const f1 = doc.querySelector('.a-msg[data-turn-id="1"] .a-msg-ft');
    f0.style.display = 'none';
    assert.equal(f0.querySelector('.kcm-uc-turn'), null, '非最新订阅轮默认不渲染');
    const latestSpan = f1.querySelector('.kcm-uc-turn');
    assert.ok(latestSpan);
    assert.equal(latestSpan.textContent, '本轮 3 步 · 缓存 98% · 输出 2k');
    assert.ok(f1.querySelector('.kbm-star') === null && f0.querySelector('.kbm-star'), '原有收藏按钮保留');
    assert.equal(f0.style.display, 'none');

    widgets.setSettings({ footerSubLatestOnly: false });
    assert.ok(f0.querySelector('.kcm-uc-turn'), '关闭仅最新轮限制后老轮显示');
    widgets.update(input);
    const spanRef = f1.querySelector('.kcm-uc-turn');
    dom.window.document.querySelector('main').appendChild(doc.createElement('div'));
    await sleep(220);
    assert.equal(f1.querySelectorAll(':scope > .kcm-uc-turn').length, 1, 'MutationObserver 幂等不重复插节点');
    assert.equal(f1.querySelector(':scope > .kcm-uc-turn'), spanRef);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

function nearTriggerInput(overrides = {}) {
  return baseInput({
    nativeContext: { tokens: { used: 840_000, max: 1_000_000 }, groups: [] },
    nativeSampleAt: 1_000_000,
    modelMaxContextSize: 1_000_000,
    ...overrides
  });
}

function handoffFactsFixture(overrides = {}) {
  return {
    goal: '修复登录页跳转', constraints: ['不要改公共 API'],
    editedFiles: ['src/auth/login.js'], commands: [{ command: 'npm test', completed: true, failed: false, exitCode: null }],
    assistantNotes: [], skippedBadLines: 0,
    wirePath: '/tmp/ws/session_a/agents/main/wire.jsonl', sessionTitle: '登录页修复',
    ...overrides
  };
}

test('工具栏永久零 KCM 注入：双环/药丸/DS 徽章不再出现；composerDockEnabled=false 或 reminderEnabled=false 时下方零提示行', () => {
  const dom = createDom('<div class="toolbar-right"><button class="ctx-trigger"></button></div>');
  const doc = dom.window.document;
  doc.querySelector('.composer-card').appendChild(doc.querySelector('.toolbar-right'));
  const widgets = mount(dom);
  try {
    widgets.update(nearTriggerInput());
    assert.equal(doc.querySelector('.kcm-uc-toolbar-pill'), null);
    assert.equal(doc.querySelector('.kcm-uc-toolbar-rings'), null);
    assert.equal(doc.querySelector('.kcm-uc-toolbar-slot'), null);
    assert.equal(doc.querySelector('.kcm-uc-ds-balance-badge'), null);
    assert.equal(doc.querySelector('.toolbar-right [data-kcm-uc-owner]'), null, '工具栏内绝不注入任何 KCM 节点');

    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar, '默认 composerDockEnabled=true + reminderEnabled=true 时近触发线出下方提示行');
    assert.equal(doc.querySelector('.composer-card').nextSibling, bar, '提示行插在 composer-card 后兄弟位置');
    assert.equal(bar.dataset.kind, 'compact_focused');
    assert.equal(bar.querySelector('.kcm-uc-budget-btn'), null, '旧余量弹层按钮已删除');

    widgets.setSettings({ composerDockEnabled: false });
    assert.equal(doc.querySelector('.kcm-uc-inline-bar'), null, 'composerDockEnabled=false 时输入框区域零提示节点');

    widgets.setSettings({ composerDockEnabled: true, reminderEnabled: false });
    const idleBar = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(idleBar, 'composerDockEnabled=true 且 reminderEnabled=false 时仍保留常驻中性行（A16）');
    assert.equal(idleBar.dataset.mode, 'idle');
    assert.equal(idleBar.querySelectorAll('button').length, 0, 'reminderEnabled=false 时不出风险动作按钮');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('刚压完 90 秒内与压缩前陈旧 token 采样时不出风险告警按钮（保留常驻中性行）；陈旧用量不二次推压缩', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  try {
    const compAt = 1_000_000 - 10_000;
    widgets.update(nearTriggerInput({
      mainSummary: { ...makeSummary(), context: { ...makeSummary().context, compactionAt: compAt, compactionTokensAfter: 30_000 } }
    }));
    assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', '压完仅 10 秒常驻行切中性模式不出风险按钮');
    assert.equal(doc.querySelector('.kcm-uc-compact-draft-btn'), null);

    // 超过 90 秒，但 nativeContext 采样时间早于压缩时间 → 只用压缩后基线 compactionTokensAfter，命中冷却不再二次压缩
    widgets.update(nearTriggerInput({
      nativeSampleAt: 1_000_000 - 210_000,
      mainSummary: {
        ...makeSummary(),
        context: {
          ...makeSummary().context, measuredTokens: 880_000, measuredAt: 1_000_000 - 215_000,
          lastInputTokens: 880_000, lastInputAt: 1_000_000 - 216_000,
          compactionAt: 1_000_000 - 200_000, compactionTokensAfter: 30_000, compactionCount: 1
        }
      }
    }));
    assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', '陈旧采样不推二次压缩，常驻行保持中性');
    assert.equal(doc.querySelector('.kcm-uc-compact-draft-btn'), null);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('定向压缩 compact_focused：填入带真实锚点与反膨胀规则的 /compact 草稿（不自动发送），非空草稿保护转剪贴板，空锚点诚实提示', async () => {
  const dom = createDom();
  const doc = dom.window.document;
  const ta = doc.querySelector('textarea');
  const copied = [];
  let submits = 0;
  doc.querySelector('.composer-card').addEventListener('submit', () => { submits += 1; });
  const widgets = mount(dom, {
    clipboardWrite: async (t) => { copied.push(t); return true; },
    getHandoffFacts: async () => handoffFactsFixture()
  });
  try {
    widgets.update(nearTriggerInput());
    const btn = doc.querySelector('.kcm-uc-compact-draft-btn');
    assert.ok(btn, 'compact_focused 提示行有定向压缩按钮');
    btn.click();
    await sleep(30);
    assert.ok(ta.value.startsWith('/compact'), `草稿以 /compact 开头，实际 ${ta.value.slice(0, 20)}`);
    assert.match(ta.value, /修复登录页跳转/);
    assert.match(ta.value, /src\/auth\/login\.js/);
    assert.equal(submits, 0, '绝不自动提交发送');

    ta.value = '老板正在写的草稿';
    doc.querySelector('.kcm-uc-compact-draft-btn').click();
    await sleep(30);
    assert.equal(ta.value, '老板正在写的草稿', '非空草稿绝不覆盖');
    assert.equal(copied.length, 1);
    assert.ok(copied[0].startsWith('/compact'));

    // 日志读取失败（readFailed / 异常）时中止：不填草稿、不写剪贴板，常驻条如实提示
    const dom2 = createDom();
    const copied2 = [];
    const w2 = mount(dom2, {
      clipboardWrite: async (t) => { copied2.push(t); return true; },
      getHandoffFacts: async () => { throw new Error('boom'); }
    });
    try {
      w2.update(nearTriggerInput());
      dom2.window.document.querySelector('.kcm-uc-compact-draft-btn').click();
      await sleep(30);
      assert.match(dom2.window.document.querySelector('.kcm-uc-inline-bar').textContent, /读取日志失败，未填入压缩草稿/);
      const filled = dom2.window.document.querySelector('textarea').value;
      assert.equal(filled, '', '日志读取失败不得填入空泛 /compact 草稿');
      assert.equal(copied2.length, 0);
    } finally {
      w2.dispose();
      dom2.window.close();
    }
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('5h 高危两场景（近触发线/不近触发线）：提示行主推准备交接文档、推荐位零压缩，点击生成本地交接不碰输入框不自动新开', async () => {
  for (const near of [false, true]) {
    const dom = createDom();
    const doc = dom.window.document;
    const copied = [];
    const downloads = [];
    const openedDash = [];
    const originalCreateObjectURL = dom.window.URL.createObjectURL;
    const widgets = mount(dom, {
      clipboardWrite: async (t) => { copied.push(t); return true; },
      downloadText: (text, filename) => { downloads.push({ text, filename }); },
      getHandoffFacts: async () => handoffFactsFixture(),
      onOpenDashboard: (s) => openedDash.push(s)
    });
    try {
      const quota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 88, fiveHourResetMs: 1_000_000 + 4 * 60 * MIN, monthPct: 30 }], deepseek: null };
      widgets.update(baseInput({
        now: 1_000_000,
        sharedQuota: quota,
        nativeContext: { tokens: { used: near ? 840_000 : 200_000, max: 1_000_000 }, groups: [] },
        modelMaxContextSize: 1_000_000,
        currentModelAlias: 'kimi-code/k3.2-flash',
        currentModelKind: 'subscription'
      }));
      assert.equal(doc.querySelector('.kcm-uc-toolbar-pill'), null);
      const bar = doc.querySelector('.kcm-uc-inline-bar');
      assert.ok(bar, `5h 高危（near=${near}）必须有下方提示行`);
      assert.equal(bar.dataset.kind, 'prepare_handoff');
      assert.ok(bar.querySelector('.kcm-uc-prepare-handoff-btn'), '主按钮为准备交接文档');
      assert.equal(bar.querySelector('.kcm-uc-compact-draft-btn'), null, '5h 高危推荐位绝不出现压缩按钮');
      assert.equal(doc.querySelectorAll('.kcm-uc-handoff-card').length, 0, '后台算法绝不自动弹出或生成文档');

      bar.querySelector('.kcm-uc-prepare-handoff-btn').click();
      await sleep(40);
      assert.equal(copied.length, 1, '点击后自动复制一次交接文档');
      assert.ok(copied[0].startsWith('# 工作交接卡（现场核验版）'));
      assert.match(copied[0], /修复登录页跳转/);
      assert.ok(copied[0].includes('登录页修复'));
      assert.ok(copied[0].includes('session_a'));
      assert.equal(doc.querySelector('textarea.composer-text').value, '', '准备交接绝不写输入框草稿');
      assert.equal(widgets.getStats().handoffCardOpen, true);
      assert.equal(widgets.getStats().handoffInFlight, false);

      const card = doc.querySelector('.kcm-uc-handoff-card');
      assert.ok(card);
      assert.ok(card.getAttribute('data-kcm-uc-owner'));
      const ta = card.querySelector('textarea');
      assert.equal(ta.value, copied[0]);

      // 用户编辑 textarea 后普通 update 不覆盖编辑内容；单卡幂等
      ta.value = ta.value + '\n用户手写补充一行';
      widgets.update(nearTriggerInput({ nativeContext: { tokens: { used: 210_000, max: 1_000_000 }, groups: [] } }));
      assert.equal(card.querySelector('textarea').value, ta.value, '普通刷新绝不覆盖用户正在编辑的交接稿');
      assert.equal(doc.querySelectorAll('.kcm-uc-handoff-card').length, 1, '始终最多一张交接预览卡');

      // 复制全文读取当前 textarea 内容
      ta.value = '用户改后的最终稿';
      card.querySelector('.kcm-uc-handoff-copy').click();
      await sleep(20);
      assert.equal(copied[copied.length - 1], '用户改后的最终稿');

      // 下载 .md 也读当前 textarea 内容且不自动改输入框
      card.querySelector('.kcm-uc-handoff-download').click();
      await sleep(20);
      assert.equal(downloads.length, 1);
      assert.equal(downloads[0].text, '用户改后的最终稿');
      assert.ok(downloads[0].filename.endsWith('.md'));

      // Esc 关闭预览卡
      doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.equal(doc.querySelector('.kcm-uc-handoff-card'), null, 'Esc 关闭交接预览卡');
      assert.equal(widgets.getStats().handoffCardOpen, false);
      void originalCreateObjectURL;
    } finally {
      widgets.dispose();
      dom.window.close();
    }
  }
});

test('复制未成功时交接反馈如实说明；切会话/dispose 触发 invalidateAsyncFlows 丢弃在途交接结果并关预览卡', async () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgetsFailCopy = mount(dom, {
    clipboardWrite: async () => false,
    getHandoffFacts: async () => handoffFactsFixture()
  });
  try {
    const quota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: 1_000_000 + 4 * 60 * MIN }], deepseek: null };
    widgetsFailCopy.update(baseInput({ sharedQuota: quota, nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] }, modelMaxContextSize: 1_000_000 }));
    doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
    await sleep(40);
    assert.match(doc.querySelector('.kcm-uc-inline-bar').textContent, /复制未成功/);
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  } finally {
    widgetsFailCopy.dispose();
  }

  // 慢 facts 途中切会话 → 在途结果被丢弃
  let releaseFacts;
  const slowWidgets = mount(dom, {
    clipboardWrite: async () => true,
    getHandoffFacts: () => new Promise((resolve) => { releaseFacts = () => resolve(handoffFactsFixture()); })
  });
  try {
    const quota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: 1_000_000 + 4 * 60 * MIN }], deepseek: null };
    slowWidgets.update(baseInput({ sessionId: 'session_old', sharedQuota: quota, nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] }, modelMaxContextSize: 1_000_000 }));
    doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
    await sleep(0);
    assert.equal(typeof releaseFacts, 'function', '慢 facts fetcher 已被调用并在途挂起');
    assert.equal(slowWidgets.getStats().handoffInFlight, true);
    slowWidgets.update(baseInput({ sessionId: 'session_new', sharedQuota: quota, nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] }, modelMaxContextSize: 1_000_000 }));
    assert.equal(slowWidgets.getStats().handoffInFlight, false, '切会话立即使旧在途交接失效');
    releaseFacts();
    await sleep(30);
    assert.equal(doc.querySelector('.kcm-uc-handoff-card'), null, '旧会话迟到的交接结果不得弹卡');
  } finally {
    slowWidgets.dispose();
    assert.equal(doc.querySelector('.kcm-uc-handoff-card'), null, 'dispose 清理交接预览卡');
    dom.window.close();
  }
});

test('5h 额度燃尽风险对精确绑定渠道生效（不借第一行冒充未绑定渠道），DeepSeek 按量模型不触发订阅 5h 高危（常驻行保留）', () => {
  const dom = createDom();
  const widgets = mount(dom);
  try {
    const doc = dom.window.document;
    const now = 1_000_000;
    const quota = {
      kimiRows: [
        { id: 'kimi-current', label: '主', fiveHourPct: 95, fiveHourResetMs: now + 4 * 60 * MIN, monthPct: 30 },
        { id: 'provider:other-sub', label: 'Other Sub', fiveHourPct: 20, fiveHourResetMs: now + 4 * 60 * MIN, monthPct: 10 }
      ],
      deepseek: null
    };
    // 当前模型绑定到副渠道 other-sub（仅 20%），绝不借用主渠道 95% 报 5h 高危
    widgets.update(baseInput({
      now, sharedQuota: quota, currentModelKind: 'subscription',
      currentModelAlias: 'other-sub/k3.2-flash',
      nativeContext: { tokens: { used: 100_000, max: 1_000_000 }, groups: [] }
    }));
    assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', '未绑定高危渠道不得借第一行 95% 报高危');
    assert.equal(doc.querySelector('.kcm-uc-prepare-handoff-btn'), null);

    // 切到未匹配任何渠道的模型 → 不借第一行冒充，fiveHourPct=null 不报 quotaHigh5h
    widgets.update(baseInput({
      now, sharedQuota: quota, currentModelKind: 'subscription',
      currentModelAlias: 'unknown-provider/k3',
      nativeContext: { tokens: { used: 100_000, max: 1_000_000 }, groups: [] }
    }));
    assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle');
    assert.equal(doc.querySelector('.kcm-uc-prepare-handoff-btn'), null);

    widgets.update(baseInput({
      now, sharedQuota: quota, currentModelKind: 'priced', currentModelAlias: 'DeepSeek/deepseek-flash',
      nativeContext: { tokens: { used: 100_000, max: 1_000_000 }, groups: [] }
    }));
    assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', 'DeepSeek 按量模型不触发 5h 高危');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('设置开关全关时断开 observer、清节点与 timer；dispose 幂等且样式安全', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom, { initialSettings: { ...DEFAULT_UC_SETTINGS } });
  try {
    widgets.update(nearTriggerInput());
    assert.ok(doc.querySelector('.kcm-uc-inline-bar'));
    widgets.setSettings({ footerCostEnabled: false, footerSubTokensEnabled: false, composerDockEnabled: false, reminderEnabled: false });
    assert.deepEqual(widgets.getStats(), {
      activeTimers: 0, hasObserver: false, footerNodes: 0,
      inlineBarMounted: false, handoffCardOpen: false, handoffInFlight: false
    });
    widgets.dispose();
    widgets.dispose();
    assert.deepEqual(widgets.getStats(), {
      activeTimers: 0, hasObserver: false, footerNodes: 0,
      inlineBarMounted: false, handoffCardOpen: false, handoffInFlight: false
    });
  } finally {
    widgets.dispose();
    dom.window.close();
  }

  const storage = createStorage();
  const saved = saveUcSettings({ footerSubLatestOnly: false, policyMode: 'saving' }, storage);
  assert.equal(saved.footerSubLatestOnly, false);
  assert.equal(saved.policyMode, 'saving');
  assert.deepEqual(loadUcSettings(storage), saved);
  const domStyle = createDom();
  const s1 = ensureWidgetStyles(domStyle.window.document);
  const s2 = ensureWidgetStyles(domStyle.window.document);
  assert.equal(s1, s2);
  assert.match(WIDGET_STYLES, /\.kcm-uc-inline-bar/);
  assert.match(WIDGET_STYLES, /\.kcm-uc-handoff-card/);
  assert.doesNotMatch(WIDGET_STYLES, /\.kcm-uc-dock|\.kcm-uc-reminder\b|\.kcm-uc-toolbar-pill|\.kcm-uc-toolbar-rings|\.kcm-uc-popover|\.kcm-uc-mini-ring|\.kcm-uc-ds-balance/);
  domStyle.window.close();
});

test('预览卡「刷新数据」只按最新 facts 重算更新 textarea 与 localStorage：不复制、不下载、不误报「复制未成功」', async () => {
  const dom = createDom();
  const doc = dom.window.document;
  const copied = [];
  const downloads = [];
  let tick = 0;
  const storage = createStorage();
  const widgets = mount(dom, {
    storage,
    clipboardWrite: async (t) => { copied.push(t); return true; },
    downloadText: (text, filename) => { downloads.push({ text, filename }); },
    getHandoffFacts: async () => {
      tick += 1;
      return handoffFactsFixture(tick === 1 ? {} : { goal: `第 ${tick} 次刷新的目标` });
    }
  });
  try {
    const quota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: 1_000_000 + 4 * 60 * MIN }], deepseek: null };
    widgets.update(baseInput({ sharedQuota: quota, nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] }, modelMaxContextSize: 1_000_000 }));
    doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
    await sleep(40);
    assert.equal(copied.length, 1, '首次生成交接自动复制一次');
    assert.equal(downloads.length, 0);

    const card = doc.querySelector('.kcm-uc-handoff-card');
    const refreshBtn = card.querySelector('.kcm-uc-handoff-refresh');
    assert.ok(refreshBtn, '预览卡有刷新数据按钮');
    refreshBtn.click();
    await sleep(40);

    assert.equal(copied.length, 1, '刷新数据绝不自动复制剪贴板');
    assert.equal(downloads.length, 0, '刷新数据绝不自动下载');
    const ta = card.querySelector('textarea');
    assert.ok(ta.value.includes('第 2 次刷新的目标'), 'textarea 已按最新 facts 更新');
    const saved = JSON.parse(storage.getItem('kcm.uc.lastHandoff'));
    assert.equal(saved.text, ta.value, 'localStorage 最新稿与刷新后 textarea 一致');
    const guide = card.querySelector('.kcm-uc-handoff-guide').textContent;
    assert.ok(!guide.includes('复制未成功'), `刷新未执行复制，不得误报复制未成功：${guide}`);
    assert.match(guide, /刷新/);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('官方排队 queued / 压缩中 compacting 时不出告警与压缩/交接按钮（保留常驻中性行）', () => {
  for (const phase of ['queued', 'compacting']) {
    const dom = createDom();
    const widgets = mount(dom);
    try {
      widgets.update(baseInput({
        compactionPhase: phase,
        nativeContext: { tokens: { used: 880_000, max: 1_048_576 }, groups: [] },
        modelMaxContextSize: 1_048_576,
        sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 95, fiveHourResetMs: 1_000_000 + 4 * MIN }], deepseek: null }
      }));
      assert.equal(dom.window.document.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', `${phase} 时不得显示风险按钮`);
      assert.equal(dom.window.document.querySelector('.kcm-uc-inline-bar').querySelectorAll('button').length, 0);
    } finally {
      widgets.dispose();
      dom.window.close();
    }
  }
});

test('提示行文案：告警带渠道与 5h 百分比、空间余量进 title、按钮只余定向压缩/生成交接稿并去重', async () => {
  const dom = createDom();
  const widgets = mount(dom);
  try {
    const doc = dom.window.document;
    const summary = makeSummary({
      context: { ...makeSummary().context, lastRequestAt: 1_000_000 - 2 * MIN, lastCacheHitRatio: 0.99 }
    });
    widgets.update(baseInput({
      agentBusy: true,
      mainSummary: summary,
      nativeContext: { tokens: { used: 875_000, max: 1_048_576 }, groups: [] },
      modelMaxContextSize: 1_048_576,
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 25, fiveHourResetMs: 1_000_000 + 4 * MIN }], deepseek: null }
    }));
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar, '近触发线且官方未排队时仍正常出定向压缩提示');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline').textContent, '临近自动压缩');
    assert.equal(bar.querySelector('.kcm-uc-inline-space').textContent, '', '可见区不显示重复上下文余短注');
    assert.ok(!bar.textContent.includes('上下文余'), bar.textContent);
    assert.match(bar.title, /距自动压缩触发线余/);
    assert.equal(bar.querySelector('.kcm-uc-compact-draft-btn').textContent, '定向压缩');
    assert.match(bar.title, /缓存热/);
    assert.ok(!bar.title.includes('缓存状态'));

    const T2 = 10_000_000;
    const sumB = makeSummary({
      sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T2 - 21 * MIN },
      context: { ...makeSummary().context, lastRequestAt: T2 - 21 * MIN }
    });
    widgets.update(baseInput({
      now: T2,
      agentBusy: false,
      mainSummary: sumB,
      nativeSampleAt: T2,
      nativeContext: { tokens: { used: 600_000, max: 1_000_000 }, groups: [] },
      modelMaxContextSize: 1_000_000,
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: T2 + 4 * MIN }], deepseek: null }
    }));
    const bar2 = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar2.querySelector('.kcm-uc-inline-headline').textContent, '主 5h 90% 偏紧');
    assert.equal(bar2.querySelector('.kcm-uc-quota-detail-btn'), null, '查看配速按钮已删除');
    assert.equal(bar2.querySelectorAll('button').length, 1, 'P1 只出一个动作按钮');
    assert.equal(bar2.querySelector('button').textContent, '生成交接稿');

    const sumC = makeSummary({
      sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T2 - 30 * MIN },
      context: { ...makeSummary().context, lastRequestAt: T2 - 30 * MIN }
    });
    widgets.update(baseInput({
      now: T2,
      agentBusy: false,
      mainSummary: sumC,
      nativeSampleAt: T2,
      nativeContext: { tokens: { used: 600_000, max: 1_000_000 }, groups: [] },
      modelMaxContextSize: 1_000_000,
      getHandoffFacts: async () => ({ verificationSignal: true }),
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: T2 + 4 * MIN }], deepseek: null }
    }));
    await sleep(40);
    assert.equal(doc.querySelector('.kcm-uc-new-guide-btn'), null, '新开接续说明按钮已删除');
    const btnsC = [...doc.querySelectorAll('.kcm-uc-inline-bar button')].map((b) => b.textContent);
    assert.deepEqual(btnsC, ['生成交接稿'], 'P1 handoff_new 副动作与主去重后仍只有 1 个生成交接稿');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('交接预览卡标题精简、初次复制成败如实提示、引导短句无冗长免责声明', async () => {
  for (const copiedOk of [true, false]) {
    const dom = createDom();
    const widgets = mount(dom, {
      clipboardWrite: async () => copiedOk,
      getHandoffFacts: async () => handoffFactsFixture()
    });
    try {
      const doc = dom.window.document;
      widgets.update(baseInput({
        nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] },
        modelMaxContextSize: 1_000_000,
        sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: 1_000_000 + 4 * MIN }], deepseek: null }
      }));
      doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
      await sleep(40);
      const card = doc.querySelector('.kcm-uc-handoff-card');
      assert.ok(card);
      assert.equal(card.querySelector('.kcm-uc-handoff-title').textContent, '交接文档');
      const guide = card.querySelector('.kcm-uc-handoff-guide').textContent;
      if (copiedOk) {
        assert.ok(guide.includes('已复制到剪贴板'), `初次复制成功须如实提示：${guide}`);
      } else {
        assert.ok(guide.includes('复制未成功'), `初次复制失败须如实提示：${guide}`);
      }
      assert.ok(guide.includes('本地生成，未改输入框'), `须保留极简边界说明：${guide}`);
      assert.ok(!guide.includes('不会自动压缩或新建会话'), `不得再写冗长免责声明：${guide}`);

      card.querySelector('.kcm-uc-handoff-close').click();

      const sum2 = makeSummary();
      sum2.context.compactionCount = 3;
      widgets.update(baseInput({
        mainSummary: sum2,
        nativeContext: { tokens: { used: 880_000, max: 1_048_576 }, groups: [] },
        modelMaxContextSize: 1_048_576,
        sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 25, fiveHourResetMs: 1_000_000 + 4 * MIN }], deepseek: null }
      }));
      const primary2 = doc.querySelector('.kcm-uc-inline-bar .kcm-uc-prepare-handoff-btn');
      assert.ok(primary2, '多次压缩近线场景主推交接（newSessionGuide 模式）');
      primary2.click();
      await sleep(40);
      const card2 = doc.querySelector('.kcm-uc-handoff-card');
      assert.ok(card2.querySelector('.kcm-uc-handoff-guide').textContent.includes('去新会话手动粘贴'));
    } finally {
      widgets.dispose();
      dom.window.close();
    }
  }
});

function boundaryWidgetInput(overrides = {}) {
  const T = 20_000_000;
  const base = makeSummary();
  return baseInput({
    now: T,
    nativeSampleAt: T,
    agentBusy: false,
    mainSummary: makeSummary({
      sessionMain: { ...base.sessionMain, lastEndedAt: T - 28 * MIN },
      context: { ...base.context, lastRequestAt: T - 28 * MIN, lastTurnPromptAt: T - 40 * MIN, compactionCount: overrides.compactionCount ?? 0, compactionAt: 0, lastCacheHitRatio: 0.95 }
    }),
    nativeContext: { tokens: { used: 520_000, max: 1_000_000 }, groups: [] },
    modelMaxContextSize: 1_000_000,
    sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 30, fiveHourResetMs: T + 4 * MIN }], deepseek: null },
    ...overrides
  });
}

test('P4 提示行：纯空闲不弹，验证信号按 key 只拉一次，推荐新开显示已压次数且无忽略按钮', async () => {
  const dom = createDom();
  let fetchCount = 0;
  let signalToReturn = false;
  const widgets = mount(dom, {
    getHandoffFacts: async () => { fetchCount += 1; return { verificationSignal: signalToReturn }; }
  });
  try {
    const doc = dom.window.document;
    widgets.update(boundaryWidgetInput({ compactionCount: 0 }));
    assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', '验证信号未返回前不出 P4 告警按钮');
    await sleep(40);
    assert.equal(fetchCount, 1, '候选态触发一次尾部拉取');
    assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', '本轮无验证信号时保持中性行');

    widgets.update(boundaryWidgetInput({ compactionCount: 0 }));
    widgets.update(boundaryWidgetInput({ compactionCount: 0 }));
    await sleep(20);
    assert.equal(fetchCount, 1, '相同 lastTurnPromptAt/lastEndedAt 重复刷新不重复读文件');

    signalToReturn = true;
    widgets.update(boundaryWidgetInput({
      compactionCount: 1,
      mainSummary: makeSummary({
        sessionMain: { ...makeSummary().sessionMain, lastEndedAt: 20_000_000 - 28 * MIN },
        context: { ...makeSummary().context, lastRequestAt: 20_000_000 - 28 * MIN, lastTurnPromptAt: 20_000_000 - 41 * MIN, compactionCount: 1, compactionAt: 0, lastCacheHitRatio: 0.9 }
      })
    }));
    await sleep(40);
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar, '验证通过且缓存非热、用量达标时 P4 提示出现');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline').textContent, '建议新开');
    assert.ok(bar.querySelector('.kcm-uc-inline-status')?.textContent.includes('已压 1 次'), '左段常驻已压次数');
    assert.ok(!bar.textContent.includes('忽略'), '按老板要求不渲染忽略按钮');
    assert.match(bar.title, /本轮验证通过/);
    assert.match(bar.title, /已压 1 次/);

    widgets.update(boundaryWidgetInput({
      compactionCount: 0,
      mainSummary: makeSummary({
        sessionMain: { ...makeSummary().sessionMain, lastEndedAt: 20_000_000 - 28 * MIN },
        context: { ...makeSummary().context, lastRequestAt: 20_000_000 - 28 * MIN, lastTurnPromptAt: 20_000_000 - 42 * MIN, compactionCount: 0, compactionAt: 0, lastCacheHitRatio: 0.9 }
      })
    }));
    await sleep(40);
    assert.equal(doc.querySelector('.kcm-uc-inline-bar .kcm-uc-inline-headline').textContent, '阶段已收口', '0 次压缩且阶段收口时右段显示阶段已收口');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('P3b 热缓存多压缩重累积：count≥2 且 used≥45% 立即告警不预拉 P4 facts；回合进行中抑制', async () => {
  const dom = createDom();
  let fetchCount = 0;
  const widgets = mount(dom, {
    getHandoffFacts: async () => { fetchCount += 1; return { verificationSignal: true }; }
  });
  try {
    const T = 20_000_000;
    const doc = dom.window.document;
    const mk = () => boundaryWidgetInput({
      compactionCount: 2,
      mainSummary: makeSummary({
        sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T - 28 * MIN },
        context: { ...makeSummary().context, lastRequestAt: T - 28 * MIN, lastTurnPromptAt: T - 40 * MIN, compactionCount: 2, compactionAt: 0, lastCacheHitRatio: 0.95 }
      })
    });
    widgets.update(mk());
    await sleep(40);
    let bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    assert.equal(bar.dataset.kind, 'handoff_new');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline').textContent, '建议新开');
    assert.ok(bar.querySelector('.kcm-uc-inline-status').textContent.includes('已压 2 次'));
    assert.match(bar.title, /已多次压缩且上下文已重新累积/);
    assert.equal(fetchCount, 0, 'P3b 已出告警时不再预拉 P4 facts');
    assert.deepEqual([...bar.querySelectorAll('button')].map((b) => b.textContent), ['生成交接稿', '定向压缩']);

    widgets.update(boundaryWidgetInput({
      compactionCount: 2,
      mainSummary: makeSummary({
        sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T - 28 * MIN },
        context: { ...makeSummary().context, lastRequestAt: T - 28 * MIN, lastTurnPromptAt: T - 2 * MIN, compactionCount: 2, compactionAt: 0, lastCacheHitRatio: 0.95 }
      })
    }));
    await sleep(40);
    bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'idle', '回合进行中（lastTurnPromptAt>lastEndedAt）不得告警');
    assert.equal(bar.querySelectorAll('button').length, 0);
    assert.equal(fetchCount, 0);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('P3c 冷/将冷长空闲上下文≥13万告警：cool/broken/长空闲 edge，短 edge 与 na 不触发', async () => {
  const dom = createDom();
  const widgets = mount(dom);
  const T = 20_000_000;
  const mkBoundary = (idleMin, extra = {}) => {
    const b = boundaryWidgetInput(extra);
    b.now = T;
    b.nativeSampleAt = T;
    b.mainSummary = makeSummary({
      sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T - idleMin * MIN },
      context: {
        ...makeSummary().context,
        lastRequestAt: T - idleMin * MIN,
        lastTurnPromptAt: T - (idleMin + 1) * MIN,
        compactionCount: extra.compactionCount ?? 0,
        compactionAt: 0,
        lastCacheHitRatio: extra.lastCacheHitRatio ?? 0.9
      }
    });
    return b;
  };
  try {
    const doc = dom.window.document;
    widgets.update(mkBoundary(40, { compactionCount: 0, nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] } }));
    let bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    assert.equal(bar.dataset.kind, 'handoff_new');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline').textContent, '建议新开');
    assert.match(bar.querySelector('.kcm-uc-inline-status').textContent, /缓存已冷/);
    assert.match(bar.title, /缓存已冷，建议新开/);
    assert.match(bar.title, /缓存非热且上下文较大/);
    assert.deepEqual([...bar.querySelectorAll('button')].map((b) => b.textContent), ['生成交接稿', '定向压缩']);

    widgets.update(mkBoundary(5, { compactionCount: 0, lastCacheHitRatio: 0.2, nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] } }));
    bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    assert.match(bar.querySelector('.kcm-uc-inline-status').textContent, /缓存已失效/);
    assert.match(bar.title, /缓存已失效，建议新开/);

    widgets.update(mkBoundary(45, {
      compactionCount: 0,
      currentModelKind: 'priced',
      currentModelAlias: 'DeepSeek/deepseek-flash',
      sharedQuota: { kimiRows: [], deepseek: { total: 1, granted: 0, paid: 1 } },
      nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] }
    }));
    bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    assert.match(bar.title, /缓存将冷，建议新开/);
    assert.match(bar.title, /缓存非热且上下文较大/);

    widgets.update(mkBoundary(28, { compactionCount: 0, nativeContext: { tokens: { used: 512_000, max: 1_000_000 }, groups: [] } }));
    bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'idle', '28 分钟短 edge 仍热，不复现 12-25 误报');

    widgets.update(mkBoundary(60, {
      compactionCount: 0,
      currentModelKind: 'priced',
      currentModelAlias: 'Other/m1',
      sharedQuota: { kimiRows: [], deepseek: null },
      nativeContext: { tokens: { used: 300_000, max: 1_000_000 }, groups: [] }
    }));
    bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'idle');
    assert.match(bar.textContent, /缓存未标定/);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('截图会话复现：3 次压缩 + 512,753/1,048,576 + 24h warm profile + 闲 606 分 → alert handoff_new', () => {
  const dom = createDom();
  const widgets = mount(dom);
  try {
    const T = 40_000_000;
    const doc = dom.window.document;
    widgets.update(baseInput({
      now: T, nativeSampleAt: T, agentBusy: false,
      currentModelKind: 'priced',
      currentModelAlias: 'DeepSeek/deepseek-flash',
      sharedQuota: { kimiRows: [], deepseek: { total: 1, granted: 0, paid: 1 } },
      nativeContext: { tokens: { used: 512_753, max: 1_048_576 }, groups: [] },
      modelMaxContextSize: 1_048_576,
      cacheProfiles: { 'DeepSeek/deepseek-flash': { edgeStartMs: 86_415_268, cliffStartMs: 86_415_268, measuredAt: 1 } },
      mainSummary: makeSummary({
        sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T - 606 * MIN },
        context: { ...makeSummary().context, lastRequestAt: T - 606 * MIN, lastTurnPromptAt: T - 607 * MIN, compactionCount: 3, compactionAt: 0, compactionTokensAfter: 75_360, lastCacheHitRatio: 0.999 }
      })
    }));
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    assert.equal(bar.dataset.kind, 'handoff_new');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline').textContent, '建议新开');
    assert.ok(bar.querySelector('.kcm-uc-inline-status').textContent.includes('缓存热'));
    assert.ok(bar.querySelector('.kcm-uc-inline-status').textContent.includes('已压 3 次'));
    assert.equal((bar.textContent.match(/已压 3 次/g) || []).length, 1);
    assert.match(bar.title, /已压 3 次，建议新开/);
    assert.match(bar.title, /已多次压缩且上下文已重新累积/);
    assert.deepEqual([...bar.querySelectorAll('button')].map((b) => b.textContent), ['生成交接稿', '定向压缩']);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('未标定非订阅缓存 na 不触发 P4 新开，常驻行显示缓存未标定与测试提示且不后台预拉', async () => {
  const dom = createDom();
  let fetchCount = 0;
  const widgets = mount(dom, { getHandoffFacts: async () => { fetchCount += 1; return { verificationSignal: true }; } });
  try {
    const doc = dom.window.document;
    widgets.update(boundaryWidgetInput({
      compactionCount: 1,
      currentModelKind: 'priced',
      currentModelAlias: 'Other/m1',
      mainSummary: makeSummary({
        context: { ...makeSummary().context, compactionCount: 1, compactionAt: 0, lastCacheHitRatio: null }
      })
    }));
    await sleep(40);
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar, '常驻行仍在');
    assert.equal(bar.dataset.mode, 'idle', 'na 不触发 P4 告警');
    assert.match(bar.textContent, /缓存未标定/);
    assert.match(bar.textContent, /已压 1 次/);
    assert.equal(bar.querySelectorAll('button').length, 0);
    assert.match(bar.title, /缓存未标定/);
    assert.match(bar.title, /缓存参数未标定，可在设置中测试/);
    assert.equal(fetchCount, 0, 'na 状态后台不预拉验证信号');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('P4 验证信号拉取失败（readFailed）走 60 秒退避重试而非当成功永久缓存', async () => {
  const dom = createDom();
  let clock = 30_000_000;
  let attempts = 0;
  const widgets = mount(dom, {
    nowFn: () => clock,
    getHandoffFacts: async () => {
      attempts += 1;
      if (attempts === 1) return { verificationSignal: false, readFailed: true };
      return { verificationSignal: true, readFailed: false };
    }
  });
  try {
    const doc = dom.window.document;
    const fixedEnd = 30_000_000 - 28 * MIN;
    const input = () => {
      const b = boundaryWidgetInput();
      b.now = clock;
      b.nativeSampleAt = clock;
      b.mainSummary = makeSummary({
        sessionMain: { ...makeSummary().sessionMain, lastEndedAt: fixedEnd },
        context: { ...makeSummary().context, lastRequestAt: fixedEnd, lastTurnPromptAt: fixedEnd - 12 * MIN, compactionCount: 0, compactionAt: 0, lastCacheHitRatio: 0.95 }
      });
      return b;
    };
    widgets.update(input());
    await sleep(40);
    assert.equal(attempts, 1);
    assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', '首次读取失败只显示中性行不出 P4 按钮');

    clock += 30_000;
    widgets.update(input());
    await sleep(30);
    assert.equal(attempts, 1, '60 秒退避窗口内不重试');

    clock += 31_000;
    widgets.update(input());
    await sleep(40);
    assert.equal(attempts, 2, '超过 60 秒后同 key 自动重试拉取');
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar, '退避后重试成功拿到验证信号并显示 P4');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('resolveBarActions 物理动作映射与去重：quota_only 无按钮、handoff 双枚举合一、最多两个不同动作', () => {
  assert.deepEqual(resolveBarActions('prepare_handoff', 'quota_only'), ['handoff']);
  assert.deepEqual(resolveBarActions('prepare_handoff', 'handoff_new'), ['handoff']);
  assert.deepEqual(resolveBarActions('handoff_new', 'none'), ['handoff']);
  assert.deepEqual(resolveBarActions('handoff_new', 'compact_focused'), ['handoff', 'compact']);
  assert.deepEqual(resolveBarActions('compact_focused', 'handoff_new'), ['compact', 'handoff']);
  assert.deepEqual(resolveBarActions('none', null), []);
});

test('常驻 idle 模式文案：只显示缓存冷热（含空闲分钟）与已压/未压缩，0 按钮且不重复摆额度/上下文数字', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  try {
    const T = 100_000_000;
    const summary = makeSummary({
      context: { ...makeSummary().context, measuredAt: T - 60_000, lastInputAt: T - 60_000, compactionCount: 2, lastRequestAt: T - 26 * MIN, lastCacheHitRatio: 0.97 }
    });
    const quota = { kimiRows: [{ id: 'provider:KFC', label: 'Kimi For Coding', fiveHourPct: 35, monthPct: 70 }], deepseek: null };
    widgets.update(baseInput({
      now: T, nativeSampleAt: T, mainSummary: summary,
      nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] },
      sharedQuota: quota, currentModelAlias: 'provider-less/KFC' // 不匹配也走 idle
    }));
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar, '常驻行挂载');
    assert.equal(bar.dataset.mode, 'idle');
    assert.equal(bar.querySelectorAll('button').length, 0, 'idle 模式 0 按钮');
    assert.ok(bar.textContent.includes('缓存将冷') && bar.textContent.includes('26') && bar.textContent.includes('已压 2 次'), `idle 文案：${bar.textContent}`);
    assert.ok(!bar.textContent.includes('35%') && !bar.textContent.includes('上下文余'));

    // 月高危（5h 正常）触发：标题写预计月底不费解，且只给生成交接稿（推荐零压缩）
    const mStart = Date.UTC(2026, 3, 15);
    const mNow = mStart + 20 * 86_400_000;
    widgets.update(baseInput({
      now: mNow, nativeSampleAt: mNow,
      nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] },
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 20, monthPct: 80, fiveHourResetMs: mNow + 4 * MIN, monthResetMs: mStart + 30 * 86_400_000 }] }
    }));
    const barM = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(barM.dataset.mode, 'alert', '月 80% 第 20 天日均 4% 预计月底 120% → 月高危告警');
    assert.match(barM.textContent, /预计.*120/, `月标题须含预计月底：${barM.textContent}`);
    assert.deepEqual([...barM.querySelectorAll('button')].map((b) => b.textContent), ['生成交接稿']);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('deep 超时分层：2.8s 深读不被外层 2.5s 丢弃（生成交接/刷新均传 deep），超 3.6s 才回退简版', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flushMicro = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
  const advance = async (ms) => { t.mock.timers.tick(ms); await flushMicro(); };
  const dom = createDom();
  const doc = dom.window.document;
  const calls = [];
  let delayMs = 2_800;
  let seq = 0;
  const widgets = mount(dom, {
    clipboardWrite: async () => true,
    getHandoffFacts: (sid, opts) => {
      calls.push([sid, opts]);
      seq += 1;
      const mySeq = seq;
      return new Promise((resolve) => {
        setTimeout(() => resolve(handoffFactsFixture({ goal: `第${mySeq}次目标` })), delayMs);
      });
    }
  });
  try {
    const quota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: 1_000_000 + 4 * 60 * MIN }], deepseek: null };
    widgets.update(baseInput({ sharedQuota: quota, nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] }, modelMaxContextSize: 1_000_000 }));
    doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
    await flushMicro();
    await advance(2_600);
    assert.equal(widgets.getStats().handoffCardOpen, false, '2.6s 时内层数据尚未返回，外层不得提前到 2.5s 超时');
    await advance(300);
    assert.equal(widgets.getStats().handoffCardOpen, true, '2.8s 深读返回后正常出预览卡');
    assert.ok(doc.querySelector('.kcm-uc-handoff-text').value.includes('第1次目标'), '采用真实返回的目标而非简版兜底');
    assert.deepEqual(calls[0][1], { deep: true });

    doc.querySelector('.kcm-uc-handoff-refresh').click();
    await flushMicro();
    await advance(2_800);
    assert.ok(doc.querySelector('.kcm-uc-handoff-text').value.includes('第2次目标'), '刷新数据按钮也走 deep 且不被 2.5s 截断');
    assert.deepEqual(calls[1][1], { deep: true });

    doc.querySelector('.kcm-uc-handoff-close').click();
    delayMs = 5_000;
    doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
    await flushMicro();
    await advance(3_600);
    assert.equal(widgets.getStats().handoffCardOpen, false, '超过外层 3.6s 超时后中止：不得用空 facts 出卡覆盖存档');
    assert.match(doc.querySelector('.kcm-uc-inline-bar').textContent, /读取日志失败，未改动剪贴板与交接稿/);
    assert.equal(widgets.getStats().handoffInFlight, false, '失败后 in-flight 复位');
    t.mock.timers.reset();
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('定向压缩入口也传 deep: true', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dom = createDom();
  const doc = dom.window.document;
  let lastOpts = null;
  const widgets = mount(dom, {
    clipboardWrite: async () => true,
    getHandoffFacts: (sid, opts) => {
      lastOpts = opts;
      return Promise.resolve(handoffFactsFixture());
    }
  });
  try {
    widgets.update(nearTriggerInput());
    doc.querySelector('.kcm-uc-compact-draft-btn').click();
    t.mock.timers.tick(20); for (let i = 0; i < 10; i += 1) await Promise.resolve();
    assert.deepEqual(lastOpts, { deep: true });
  } finally {
    t.mock.timers.reset();
    widgets.dispose();
    dom.window.close();
  }
});

test('忙闲措辞与冷暖连续渐变：回合未结束/agentBusy 时显示「进行中」无「闲 X分」，渐变变量随冷却进度变化，真闲恢复', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  try {
    const T = 100_000_000;
    const quota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 35, monthPct: 40 }], deepseek: null };
    const makeCtx = (idleMs, extra = {}) => ({
      ...makeSummary().context,
      lastRequestAt: T - idleMs,
      lastCacheHitRatio: 0.98,
      lastTurnPromptAt: T - idleMs - 30_000,
      compactionCount: 1,
      ...extra
    });
    const mkInput = (idleMs, { busy = true, turnOpen = true, ctxExtra = {}, extra = {} } = {}) => baseInput({
      now: T, nativeSampleAt: T,
      mainSummary: {
        ...makeSummary(),
        context: makeCtx(idleMs, ctxExtra),
        sessionMain: { ...makeSummary().sessionMain, lastEndedAt: turnOpen ? T - idleMs - 40_000 : T - 30_000 }
      },
      nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] },
      modelMaxContextSize: 1_000_000,
      agentBusy: busy,
      sharedQuota: quota,
      ...extra
    });

    // 1) 子代理/回合进行中（agentBusy true 且 lastTurnPromptAt > lastEndedAt），距上次请求 2 分钟
    widgets.update(mkInput(2 * MIN));
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'idle');
    assert.equal(bar.querySelectorAll('button').length, 0, 'idle 常驻仍 0 按钮');
    const tag = bar.querySelector('.kcm-uc-warmth-tag');
    assert.ok(tag, '温度短语有独立内层 span');
    assert.equal(tag.textContent, '缓存热（进行中）');
    assert.ok(!bar.textContent.includes('闲'), `忙碌时不得出现「闲」字：${bar.textContent}`);
    assert.equal(bar.querySelector('.kcm-uc-inline-status').textContent, '缓存热（进行中） · 已压 1 次');
    const tailSpan = bar.querySelector('.kcm-uc-comp-tail');
    assert.ok(tailSpan && tailSpan.textContent === ' · 已压 1 次', '已压次数段独立 span 供同步染色');
    assert.equal(bar.dataset.warmth, 'warm');
    assert.ok(bar.title.includes('进行中') && !bar.title.includes('空闲'), `tooltip 同步写进行中：${bar.title}`);
    const busyColor2m = bar.style.getPropertyValue('--kcm-warmth-light');
    assert.match(busyColor2m, /^#[0-9a-f]{6}$/);
    assert.ok(bar.style.getPropertyValue('--kcm-warmth-dark'), '深色变量也已写入');

    // 2) 同状态但冷却进度不同（接近 edge 21 分钟）→ 文案同档、颜色继续向琥珀推进
    widgets.update(mkInput(21 * MIN));
    const tag2 = bar.querySelector('.kcm-uc-warmth-tag');
    assert.equal(tag2.textContent, '缓存热（进行中）');
    assert.notEqual(bar.style.getPropertyValue('--kcm-warmth-light'), busyColor2m, '同 warm 档内随分钟颜色平滑变化');

    // 3) turn 已结束且 agentBusy=false → 真闲恢复「闲 X分」；超过 25m 变将冷（edge 色段）
    widgets.update(mkInput(26 * MIN, { busy: false, turnOpen: false }));
    assert.equal(bar.dataset.mode, 'idle');
    assert.ok(bar.textContent.includes('缓存将冷（闲 26分）') && bar.textContent.includes('已压 1 次'), `真空闲文案：${bar.textContent}`);
    assert.equal(bar.dataset.warmth, 'edge');
    assert.ok(bar.title.includes('空闲'), '真闲 tooltip 恢复空闲分钟');

    // 4) broken（热档但命中率 <0.5）固定红且不按分钟插值
    widgets.update(mkInput(3 * MIN, { busy: false, turnOpen: false, ctxExtra: { lastCacheHitRatio: 0.3 } }));
    const tagBroken = bar.querySelector('.kcm-uc-warmth-tag');
    assert.equal(tagBroken.textContent, '缓存已失效');
    assert.equal(bar.dataset.warmth, 'broken');
    assert.equal(bar.style.getPropertyValue('--kcm-warmth-light'), '#dc2626');

    // 5) 进入额度告警态 → 告警标题仍是纯文本、不残留 warmth span 污染 headline
    widgets.update(mkInput(3 * MIN, { extra: { sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 92, monthPct: 40 }] } } }));
    assert.equal(bar.dataset.mode, 'alert');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline').textContent, '主 5h 92% 偏紧');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline .kcm-uc-warmth-tag'), null, '右段提醒标题内不混排温度 span');
    assert.ok(bar.querySelector('.kcm-uc-inline-status .kcm-uc-warmth-tag')?.textContent, '提醒态左段保留缓存温度');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('终审 BLOCKING 回归：忙碌且额度告警时 tooltip 也写「进行中」不写「空闲 N 分钟」', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  try {
    const T = 100_000_000;
    widgets.update(baseInput({
      now: T, nativeSampleAt: T, agentBusy: true,
      mainSummary: {
        ...makeSummary(),
        context: { ...makeSummary().context, lastRequestAt: T - 2 * MIN, lastCacheHitRatio: 0.98 }
      },
      nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] },
      modelMaxContextSize: 1_000_000,
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 92, monthPct: 40 }], deepseek: null }
    }));
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    assert.ok(!bar.title.includes('空闲'), `忙碌告警 tooltip 不得写空闲：${bar.title}`);
    assert.ok(bar.title.includes('进行中'), `忙碌告警 tooltip 应写进行中：${bar.title}`);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('常驻行：主请求 lastRequestAt 缺失/为 0 时整行不渲染（含告警态与已有 bar 切空会话移除），有请求后恢复', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  const T = 1_000_000;
  const highQuota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 95, monthPct: 80, fiveHourResetMs: T + 4 * MIN, monthResetMs: T + 20 * 86_400_000 }], deepseek: null };
  const emptyInput = (sessionId) => baseInput({
    sessionId,
    now: T,
    nativeSampleAt: T,
    nativeContext: { tokens: { used: 950_000, max: 1_000_000 }, groups: [] },
    modelMaxContextSize: 1_000_000,
    sharedQuota: highQuota,
    mainSummary: makeSummary({
      context: { ...makeSummary().context, lastRequestAt: 0, lastCacheHitRatio: null, compactionCount: 0 }
    })
  });
  try {
    widgets.update(emptyInput('session_empty_fresh'));
    assert.equal(doc.querySelector('.kcm-uc-inline-bar'), null, '新会话尚无主请求时即使高额度/大上下文告警也不渲染');

    widgets.update(baseInput({ sessionId: 'session_has_bar', now: T }));
    assert.ok(doc.querySelector('.kcm-uc-inline-bar'), '有 lastRequestAt 时正常渲染常驻行');

    widgets.update(emptyInput('session_empty_after'));
    assert.equal(doc.querySelector('.kcm-uc-inline-bar'), null, '从有会话切到无主请求空会话时移除已挂载 bar');

    widgets.update(baseInput({ sessionId: 'session_resumed', now: T, mainSummary: makeSummary({
      context: { ...makeSummary().context, lastRequestAt: T - 2 * MIN, lastCacheHitRatio: null }
    }) }));
    assert.ok(doc.querySelector('.kcm-uc-inline-bar'), '随后有 lastRequestAt 输入 bar 恢复渲染');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('常驻行：有 lastRequestAt 但首轮 lastCacheHitRatio=null 时 idle 显示缓存热而非缓存已失效', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  const T = 100_000_000;
  try {
    widgets.update(baseInput({
      now: T, nativeSampleAt: T, agentBusy: false,
      mainSummary: makeSummary({
        sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T - 60_000 },
        context: { ...makeSummary().context, lastRequestAt: T - 30_000, lastTurnPromptAt: T - 90_000, lastCacheHitRatio: null, compactionCount: 0, compactionAt: 0 }
      }),
      nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] },
      modelMaxContextSize: 1_000_000
    }));
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar);
    assert.equal(bar.dataset.mode, 'idle');
    assert.ok(['缓存热', '缓存热（进行中）'].some((t) => bar.querySelector('.kcm-uc-warmth-tag').textContent === t));
    assert.ok(!bar.textContent.includes('缓存已失效'), `不得显示缓存已失效：${bar.textContent}`);
    assert.ok(bar.querySelector('.kcm-uc-inline-status').textContent.startsWith('缓存热 · 未压缩'));

    widgets.update(baseInput({
      now: T, nativeSampleAt: T, agentBusy: true,
      mainSummary: makeSummary({
        context: { ...makeSummary().context, lastRequestAt: T - 2 * MIN, lastTurnPromptAt: T - 2 * MIN - 10_000, lastCacheHitRatio: null, compactionCount: 0, compactionAt: 0 }
      })
    }));
    assert.equal(bar.dataset.mode, 'idle');
    assert.equal(bar.querySelector('.kcm-uc-warmth-tag').textContent, '缓存热（进行中）');
    assert.ok(!bar.textContent.includes('缓存已失效'));
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('常驻行 idle 压缩色独立于缓存冷暖色：compactionCount 0/1/2 写绿/琥珀/中性灰（非告警不染红）且两个 span 独立', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  const T = 100_000_000;
  const inputFor = (compactionCount) => baseInput({
    now: T, nativeSampleAt: T, agentBusy: false,
    mainSummary: makeSummary({
      sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T - 30_000 },
      context: { ...makeSummary().context, lastRequestAt: T - 2 * MIN, lastTurnPromptAt: T - 2 * MIN - 30_000, lastCacheHitRatio: 0.99, compactionCount, compactionAt: 0 }
    }),
    nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] },
    modelMaxContextSize: 1_000_000,
    sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 30, monthPct: 20, fiveHourResetMs: T + 4 * MIN }], deepseek: null }
  });
  try {
    const expectedLight = ['#16a34a', '#ca8a04', '#6b7280'];
    const expectedDark = ['#4ade80', '#eab308', '#9ca3af'];
    let warmthLightRef = null;
    for (const [i, count] of [0, 1, 2].entries()) {
      widgets.update(inputFor(count));
      const bar = doc.querySelector('.kcm-uc-inline-bar');
      assert.ok(bar);
      assert.equal(bar.dataset.mode, 'idle');
      assert.equal(bar.style.getPropertyValue('--kcm-comp-light'), expectedLight[i], `count=${count} 压缩浅色`);
      assert.equal(bar.style.getPropertyValue('--kcm-comp-dark'), expectedDark[i], `count=${count} 压缩深色`);
      const warmthLight = bar.style.getPropertyValue('--kcm-warmth-light');
      assert.match(warmthLight, /^#[0-9a-f]{6}$/);
      assert.ok(!expectedLight.includes(warmthLight), `warm 态冷暖色 ${warmthLight} 不应等于压缩状态色`);
      if (warmthLightRef === null) warmthLightRef = warmthLight;
      else assert.equal(warmthLight, warmthLightRef, '同一 warm 时间点冷暖色不随压缩次数变化');
      const tag = bar.querySelector('.kcm-uc-warmth-tag');
      const tail = bar.querySelector('.kcm-uc-comp-tail');
      assert.ok(tag && tail && tag !== tail, '温度 span 与压缩尾部 span 各自独立存在');
      assert.equal(tail.parentNode, bar.querySelector('.kcm-uc-inline-status'));
      assert.equal(tag.parentNode, bar.querySelector('.kcm-uc-inline-status'));
    }
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('WIDGET_STYLES 静态守卫：全模式温度与压缩独立分色、容器查询与分区骨架规则存在且无旧孤儿类', () => {
  assert.match(WIDGET_STYLES, /\.kcm-uc-inline-bar\s+\.kcm-uc-warmth-tag\s*\{[^}]*color\s*:\s*light-dark\([^}]*--kcm-warmth-light[^}]*--kcm-warmth-dark/);
  assert.match(WIDGET_STYLES, /\.kcm-uc-inline-bar\s+\.kcm-uc-comp-tail\s*\{[^}]*color\s*:\s*light-dark\([^}]*--kcm-comp-light[^}]*--kcm-comp-dark/);
  assert.doesNotMatch(WIDGET_STYLES, /\.kcm-uc-inline-bar\[data-mode="idle"\]\s+\.kcm-uc-warmth-tag/);
  assert.doesNotMatch(WIDGET_STYLES, /\.kcm-uc-inline-item|\.kcm-uc-inline-sep/);
  assert.match(WIDGET_STYLES, /\.kcm-uc-inline-bar\s*\{[^}]*container-type\s*:\s*inline-size/);
  assert.match(WIDGET_STYLES, /\.kcm-uc-inline-status\s*\{[^}]*white-space\s*:\s*nowrap/);
  assert.match(WIDGET_STYLES, /\.kcm-uc-inline-right\s*\{[^}]*flex-wrap\s*:\s*nowrap[^}]*flex\s*:\s*0\s+0\s+auto/);
  assert.match(WIDGET_STYLES, /@container\s*\(max-width:\s*540px\)\s*\{[^}]*\.kcm-uc-warmth-suffix\s*\{[^}]*display\s*:\s*none/);
  assert.match(WIDGET_STYLES, /@container\s*\(max-width:\s*360px\)\s*\{[^}]*\.kcm-uc-inline-right\s*\{[^}]*flex-wrap\s*:\s*wrap/);
});

function monthHighFixture({ monthPct = 81, projectedPct = 113 } = {}) {
  const resetMs = Date.UTC(2026, 3, 30);
  const prev = new Date(resetMs);
  prev.setMonth(prev.getMonth() - 1);
  const spanMs = resetMs - prev.getTime();
  const now = (resetMs - spanMs) + Math.round(spanMs * (monthPct / projectedPct));
  return { now, monthPct, monthResetMs: resetMs };
}

function monthAlertInput(overrides = {}) {
  const fx = monthHighFixture();
  return baseInput({
    now: fx.now,
    nativeSampleAt: fx.now,
    agentBusy: false,
    modelMaxContextSize: 1_000_000,
    nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] },
    mainSummary: makeSummary({
      context: { ...makeSummary().context, lastRequestAt: fx.now - 2 * MIN, lastCacheHitRatio: 0.99, compactionCount: 0, compactionAt: 0 }
    }),
    sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 20, monthPct: fx.monthPct, fiveHourResetMs: fx.now + 4 * MIN, monthResetMs: fx.monthResetMs }], deepseek: null },
    ...overrides
  });
}

test('分区合并：月额度超支提醒态左段常驻缓存与未压缩并独立着色，右段精简标签且不显示无关余量', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  try {
    widgets.update(monthAlertInput());
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar);
    assert.equal(bar.dataset.mode, 'alert');
    assert.equal(bar.dataset.kind, 'prepare_handoff');
    const status = bar.querySelector('.kcm-uc-inline-status');
    assert.ok(status, '提醒态存在独立左段容器');
    const tag = status.querySelector('.kcm-uc-warmth-tag');
    const tail = status.querySelector('.kcm-uc-comp-tail');
    assert.ok(tag && tail && tag.parentNode === status && tail.parentNode === status);
    assert.ok(tag.textContent.startsWith('缓存热'), `左段温度：${tag.textContent}`);
    assert.equal(tail.textContent, ' · 未压缩');
    const suffix = tag.querySelector('.kcm-uc-warmth-suffix');
    assert.ok(suffix && suffix.textContent === '（闲 2分）', `括号后缀独立 span：${suffix?.textContent}`);
    assert.equal(bar.style.getPropertyValue('--kcm-comp-light'), '#16a34a', '提醒态未压缩写绿');
    assert.ok(bar.style.getPropertyValue('--kcm-warmth-light'), '提醒态温度色变量已写入');
    assert.notEqual(bar.style.getPropertyValue('--kcm-warmth-light'), '#16a34a');

    assert.equal(bar.querySelector('.kcm-uc-inline-headline')?.textContent, '月 81%→预计113%');
    assert.equal(bar.querySelector('.kcm-uc-inline-space')?.textContent, '', '纯额度提醒不占可见上下文余');
    assert.match(bar.title, /本月额度预计超支（月 81% → 预计 113%）/, `tooltip 保留完整长句：${bar.title}`);
    assert.match(bar.title, /距自动压缩触发线余/);
    assert.deepEqual([...bar.querySelectorAll('button')].map((b) => b.textContent), ['生成交接稿']);
    assert.equal(bar.querySelector('.kcm-uc-inline-sep'), null);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('分区合并：双额度与 5h 短标签精简，纯额度均不显上下文余但左段保留', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  try {
    const base = monthAlertInput();
    widgets.update(baseInput({
      ...base,
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 92, monthPct: 81, fiveHourResetMs: base.now + 4 * MIN, monthResetMs: base.now + 10 * 86_400_000 }], deepseek: null }
    }));
    let bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    const dualHeadline = bar.querySelector('.kcm-uc-inline-headline').textContent;
    assert.match(dualHeadline, /^主 5h 92% · 月→预计\d+%$/);
    assert.ok(!dualHeadline.includes('/ 月 81%'), dualHeadline);
    assert.equal(bar.querySelector('.kcm-uc-inline-space').textContent, '');
    assert.ok(bar.querySelector('.kcm-uc-inline-status').textContent.includes('缓存热'));

    widgets.update(baseInput({
      ...base,
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, monthPct: 40, fiveHourResetMs: base.now + 4 * MIN, monthResetMs: base.now + 3 * 86_400_000 }], deepseek: null }
    }));
    bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline').textContent, '主 5h 90% 偏紧');
    assert.equal(bar.querySelector('.kcm-uc-inline-space').textContent, '');
    assert.ok(bar.querySelector('.kcm-uc-inline-status').textContent.includes('未压缩'));
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('分区合并：双额度短标签补回月底预测且去月当前值重复，覆盖渠道名/空标签/英文/回退', () => {
  const dom = createDom();
  const fx = monthHighFixture({ monthPct: 81, projectedPct: 113 });
  const widgets = mount(dom);
  try {
    const rowBase = { fiveHourResetMs: fx.now + 4 * MIN, monthPct: fx.monthPct, monthResetMs: fx.monthResetMs };
    widgets.update(monthAlertInput({
      now: fx.now,
      nativeSampleAt: fx.now,
      sharedQuota: { kimiRows: [{ ...rowBase, id: 'kimi-current', label: '主', fiveHourPct: 81 }], deepseek: null }
    }));
    const headlineOf = () => doc.querySelector('.kcm-uc-inline-headline')?.textContent ?? `NO_HEADLINE(${doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode || 'no-bar'}/${doc.querySelector('.kcm-uc-inline-bar')?.dataset.kind || '-'})`;
    const doc = dom.window.document;
    assert.equal(headlineOf(), '主 5h 81% · 月→预计113%');

    widgets.update(monthAlertInput({
      now: fx.now,
      nativeSampleAt: fx.now,
      channelModelAlias: 'kimi-for-coding/k3.2-flash',
      currentModelAlias: 'kimi-for-coding/k3.2-flash',
      sharedQuota: { kimiRows: [{ ...rowBase, id: 'prov-kfc', providerId: 'kimi-for-coding', label: 'Kimi For Coding', fiveHourPct: 81 }], deepseek: null }
    }));
    assert.equal(headlineOf(), 'Kimi For Coding 5h 81% · 月→预计113%');

    widgets.update(monthAlertInput({
      now: fx.now,
      nativeSampleAt: fx.now,
      channelModelAlias: 'kimi-code/k3.2-flash',
      currentModelAlias: 'kimi-code/k3.2-flash',
      sharedQuota: { kimiRows: [{ ...rowBase, id: 'kimi-current', label: '', fiveHourPct: 81 }], deepseek: null }
    }));
    assert.equal(headlineOf(), '5h 81% · 月→预计113%');

    widgets.update(monthAlertInput({
      now: fx.now,
      nativeSampleAt: fx.now,
      channelModelAlias: 'kimi-code/k3.2-flash',
      currentModelAlias: 'kimi-code/k3.2-flash',
      sharedQuota: { kimiRows: [{ ...rowBase, id: 'kimi-current', label: '主', fiveHourPct: 92, monthPct: 1.7e308, monthResetMs: fx.now + 20 * 86_400_000 }], deepseek: null }
    }));
    assert.equal(doc.querySelector('.kcm-uc-inline-bar').dataset.kind, 'prepare_handoff');
    assert.match(headlineOf(), /^主 5h 92% \/ 月 .+%$/, headlineOf());
  } finally {
    widgets.dispose();
    dom.window.close();
  }

  const domEn = createDom();
  const widgetsEn = mount(domEn, { getLocale: () => 'en' });
  try {
    widgetsEn.update(monthAlertInput({
      now: fx.now,
      nativeSampleAt: fx.now,
      channelModelAlias: 'kimi-for-coding/k3.2-flash',
      currentModelAlias: 'kimi-for-coding/k3.2-flash',
      sharedQuota: { kimiRows: [{ fiveHourResetMs: fx.now + 4 * MIN, monthPct: fx.monthPct, monthResetMs: fx.monthResetMs, id: 'prov-kfc', providerId: 'kimi-for-coding', label: 'Kimi For Coding', fiveHourPct: 81 }], deepseek: null }
    }));
    assert.equal(domEn.window.document.querySelector('.kcm-uc-inline-headline').textContent, 'Kimi For Coding 5h 81% · mo→113%');
  } finally {
    widgetsEn.dispose();
    domEn.window.close();
  }
});

test('分区合并：上下文余在 compact_focused 与额度高危近触发线均不在可见区显示，左段同时可见且余量留 title', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  try {
    widgets.update(nearTriggerInput({
      nativeContext: { tokens: { used: 875_000, max: 1_048_576 }, groups: [] },
      modelMaxContextSize: 1_048_576,
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 25, fiveHourResetMs: 1_000_000 + 4 * MIN }], deepseek: null }
    }));
    let bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    assert.equal(bar.dataset.kind, 'compact_focused');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline').textContent, '临近自动压缩');
    assert.equal(bar.querySelector('.kcm-uc-inline-space').textContent, '');
    assert.ok(!bar.textContent.includes('上下文余') && !bar.textContent.includes('Free ~'), bar.textContent);
    assert.match(bar.title, /距自动压缩触发线余/);
    assert.ok(bar.querySelector('.kcm-uc-inline-status').textContent.includes('缓存热'));

    widgets.update(nearTriggerInput({
      nativeContext: { tokens: { used: 875_000, max: 1_048_576 }, groups: [] },
      modelMaxContextSize: 1_048_576,
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: 1_000_000 + 4 * MIN }], deepseek: null }
    }));
    bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    assert.equal(bar.dataset.kind, 'prepare_handoff');
    assert.equal(bar.querySelector('.kcm-uc-inline-space').textContent, '', '额度高危但近触发线也不显可见余量短注');
    assert.ok(!bar.textContent.includes('上下文余'), bar.textContent);
    assert.ok(bar.querySelector('.kcm-uc-inline-status').textContent.length > 0);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('分区合并：P3 多次压缩近线双按钮顺序与精简标签不重复已压次数', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  try {
    const T = 5_000_000;
    widgets.update(baseInput({
      now: T, nativeSampleAt: T, agentBusy: false,
      modelMaxContextSize: 1_048_576,
      nativeContext: { tokens: { used: 875_000, max: 1_048_576 }, groups: [] },
      mainSummary: makeSummary({
        context: { ...makeSummary().context, lastRequestAt: T - 3 * MIN, lastCacheHitRatio: 0.98, compactionCount: 2, compactionAt: 0 }
      }),
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 25, fiveHourResetMs: T + 4 * MIN }], deepseek: null }
    }));
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    assert.equal(bar.dataset.kind, 'handoff_new');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline').textContent, '建议新开');
    assert.ok(bar.querySelector('.kcm-uc-inline-status').textContent.includes('已压 2 次'));
    assert.equal((bar.textContent.match(/已压 2 次/g) || []).length, 1, `整行只出现一次已压次数：${bar.textContent}`);
    assert.equal(bar.style.getPropertyValue('--kcm-comp-light'), '#dc2626', '已压 2 次为红');
    assert.deepEqual([...bar.querySelectorAll('button')].map((b) => b.textContent), ['生成交接稿', '定向压缩']);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('分区合并：括号后缀 span 与工作态切换、idle↔alert 往返左段节点稳定', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  try {
    const T = 100_000_000;
    const workingInput = (extra = {}) => baseInput({
      now: T, nativeSampleAt: T, agentBusy: true,
      mainSummary: makeSummary({
        sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T - 5 * MIN },
        context: { ...makeSummary().context, lastRequestAt: T - 2 * MIN, lastTurnPromptAt: T - 3 * MIN, lastCacheHitRatio: 0.99, compactionCount: 1, compactionAt: 0 }
      }),
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 30, monthPct: 20, fiveHourResetMs: T + 4 * MIN }], deepseek: null },
      ...extra
    });
    widgets.update(workingInput());
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'idle');
    const statusNode = bar.querySelector('.kcm-uc-inline-status');
    const warmthNode = bar.querySelector('.kcm-uc-warmth-tag');
    assert.equal(statusNode.textContent, '缓存热（进行中） · 已压 1 次');
    assert.equal(warmthNode.querySelector('.kcm-uc-warmth-suffix').textContent, '（进行中）');

    widgets.update(workingInput({
      agentBusy: false,
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 92, monthPct: 30, fiveHourResetMs: T + 4 * MIN }], deepseek: null },
      mainSummary: makeSummary({
        sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T - 60_000 },
        context: { ...makeSummary().context, lastRequestAt: T - 2 * MIN, lastTurnPromptAt: T - 3 * MIN, lastCacheHitRatio: 0.99, compactionCount: 1, compactionAt: 0 }
      })
    }));
    assert.equal(bar.dataset.mode, 'alert');
    assert.ok(bar.querySelector('.kcm-uc-inline-right'));
    assert.equal(bar.querySelectorAll('button').length, 1);
    assert.equal(bar.querySelector('.kcm-uc-inline-status'), statusNode, '切换提醒态左段容器节点身份不变');
    assert.equal(bar.querySelector('.kcm-uc-warmth-tag'), warmthNode, '温度节点未重建');

    widgets.update(workingInput());
    assert.equal(bar.dataset.mode, 'idle');
    assert.equal(bar.querySelector('.kcm-uc-inline-right'), null);
    assert.equal(bar.querySelectorAll('button').length, 0);
    assert.equal(bar.querySelector('.kcm-uc-warmth-tag'), warmthNode);
    assert.equal(doc.querySelectorAll('.kcm-uc-inline-bar').length, 1);
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('分区合并：英文 locale 下短标签与左段文案对称且无 undefined/NaN', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom, { getLocale: () => 'en' });
  try {
    widgets.update(monthAlertInput());
    const bar = doc.querySelector('.kcm-uc-inline-bar');
    assert.equal(bar.dataset.mode, 'alert');
    assert.equal(bar.querySelector('.kcm-uc-inline-headline').textContent, 'mo 81%→proj 113%');
    assert.ok(bar.querySelector('.kcm-uc-inline-status').textContent.includes('Not compacted'));
    assert.ok(!bar.textContent.includes('undefined') && !bar.textContent.includes('NaN'));
    assert.ok(!bar.title.includes('undefined') && !bar.title.includes('NaN'));
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});


test('终审建议回归：同结构键下宿主移除整根 bar 后重放输入完整恢复左右段与按钮（含 alert 与 idle）', () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom);
  try {
    const alertInput = monthAlertInput();
    widgets.update(alertInput);
    const bar1 = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar1 && bar1.dataset.mode === 'alert');
    assert.equal(bar1.querySelectorAll('button').length, 1);

    bar1.remove();
    assert.equal(bar1.isConnected, false, '模拟宿主外部移除整根 bar（内部缓存 barEl 引用尚未断开）');
    widgets.update(monthAlertInput());

    const bar2 = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar2 && bar2 !== bar1 && bar2.isConnected, '同结构键重放后创建新的挂载 bar 节点');
    assert.equal(doc.querySelectorAll('.kcm-uc-inline-bar').length, 1, '恢复后全文档仅一条 bar');
    assert.equal(doc.querySelector('.composer-card').nextSibling, bar2, '仍紧跟 composer-card 兄弟位置');
    assert.equal(bar2.dataset.mode, 'alert');
    assert.ok(bar2.querySelector('.kcm-uc-inline-status')?.textContent.includes('未压缩'), '恢复的 alert bar 左段保留压缩状态');
    assert.ok(bar2.querySelector('.kcm-uc-inline-status')?.textContent.includes('缓存热'), '恢复的 alert bar 左段保留缓存温度');
    assert.equal(bar2.querySelector('.kcm-uc-inline-headline')?.textContent, '月 81%→预计113%', '恢复的右段精简标题正确');
    const btn = bar2.querySelector('button');
    assert.ok(btn && btn.textContent === '生成交接稿' && typeof btn.onclick === 'function', '恢复的按钮文案与点击绑定均就绪');

    const idleInput = baseInput({
      now: alertInput.now, nativeSampleAt: alertInput.now,
      mainSummary: makeSummary({
        context: { ...makeSummary().context, lastRequestAt: alertInput.now - 2 * MIN, lastCacheHitRatio: 0.99, compactionCount: 0, compactionAt: 0 }
      }),
      sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 20, monthPct: 20, fiveHourResetMs: alertInput.now + 4 * MIN }], deepseek: null }
    });
    widgets.update(idleInput);
    assert.equal(bar2.dataset.mode, 'idle');
    assert.equal(bar2.querySelectorAll('button').length, 0);

    bar2.remove();
    widgets.update({ ...idleInput, mainSummary: { ...idleInput.mainSummary, context: { ...idleInput.mainSummary.context } } });
    const bar3 = doc.querySelector('.kcm-uc-inline-bar');
    assert.ok(bar3 && bar3 !== bar2 && bar3.isConnected, 'idle 同结构键移除后同样恢复新 bar 节点');
    assert.equal(doc.querySelectorAll('.kcm-uc-inline-bar').length, 1);
    assert.equal(bar3.dataset.mode, 'idle');
    assert.equal(bar3.querySelector('.kcm-uc-inline-status')?.textContent, '缓存热（闲 2分） · 未压缩');
    assert.equal(bar3.querySelectorAll('button').length, 0, 'idle 恢复后仍 0 按钮');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('终审建议回归：缓存温度文案表驱动覆盖 warm/edge/cool/broken/na 中英忙闲与后缀拆分', () => {
  const T = 100_000_000;
  const rows = [
    { name: 'zh warm working', locale: 'zh', working: true, idleMs: 2 * MIN, expectedBase: '缓存热', expectedSuffix: '（进行中）' },
    { name: 'zh warm idle >=1m', locale: 'zh', working: false, idleMs: 3 * MIN, expectedBase: '缓存热', expectedSuffix: '（闲 3分）' },
    { name: 'zh warm idle <1m 无后缀', locale: 'zh', working: false, idleMs: 20_000, expectedBase: '缓存热', expectedSuffix: '' },
    { name: 'zh edge working', locale: 'zh', working: true, idleMs: 26 * MIN, expectedBase: '缓存将冷', expectedSuffix: '（进行中）' },
    { name: 'zh cool idle（已冷）', locale: 'zh', working: false, idleMs: 35 * MIN, expectedBase: '缓存已冷', expectedSuffix: '（闲 35分）' },
    { name: 'zh cool working（冷）', locale: 'zh', working: true, idleMs: 35 * MIN, expectedBase: '缓存冷', expectedSuffix: '（进行中）' },
    { name: 'zh cool alert 左段同文案', locale: 'zh', working: false, idleMs: 35 * MIN, alert: true, expectedBase: '缓存已冷', expectedSuffix: '（闲 35分）' },
    { name: 'zh broken 无后缀', locale: 'zh', working: false, idleMs: 3 * MIN, hitRatio: 0.3, expectedBase: '缓存已失效', expectedSuffix: '' },
    { name: 'zh na 未标定无后缀', locale: 'zh', kind: 'priced', working: false, idleMs: 5 * MIN, hitRatio: null, expectedBase: '缓存未标定', expectedSuffix: '' },
    { name: 'en warm working', locale: 'en', working: true, idleMs: 2 * MIN, expectedBase: 'cache warm', expectedSuffix: ' (active)' },
    { name: 'en warm idle', locale: 'en', working: false, idleMs: 3 * MIN, expectedBase: 'cache warm', expectedSuffix: ' (idle 3m)' },
    { name: 'en cool working（cache cold (active)）', locale: 'en', working: true, idleMs: 35 * MIN, expectedBase: 'cache cold', expectedSuffix: ' (active)' },
    { name: 'en cool idle（cache cold）', locale: 'en', working: false, idleMs: 35 * MIN, expectedBase: 'cache cold', expectedSuffix: ' (idle 35m)' },
    { name: 'en broken 无后缀', locale: 'en', working: false, idleMs: 3 * MIN, hitRatio: 0.3, expectedBase: 'cache broken', expectedSuffix: '' },
    { name: 'en na uncalibrated 无后缀', locale: 'en', kind: 'priced', working: false, idleMs: 5 * MIN, hitRatio: null, expectedBase: 'cache uncalibrated', expectedSuffix: '' }
  ];

  for (const row of rows) {
    const dom = createDom();
    const doc = dom.window.document;
    const widgets = mount(dom, { getLocale: () => row.locale });
    try {
      const kind = row.kind || 'subscription';
      widgets.update(baseInput({
        now: T, nativeSampleAt: T, agentBusy: row.working === true,
        currentModelKind: kind,
        currentModelAlias: kind === 'subscription' ? 'kimi-code/k3.2-flash' : 'Other/m1',
        nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] },
        modelMaxContextSize: 1_000_000,
        mainSummary: makeSummary({
          sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T - Math.max(1_000, row.idleMs - 10_000) },
          context: {
            ...makeSummary().context,
            lastRequestAt: T - row.idleMs,
            lastTurnPromptAt: T - row.idleMs - 30_000,
            lastCacheHitRatio: row.hitRatio !== undefined ? row.hitRatio : 0.99,
            compactionCount: 0,
            compactionAt: 0
          }
        }),
        sharedQuota: {
          kimiRows: [{
            id: 'kimi-current', label: '主',
            fiveHourPct: row.alert ? 92 : 20, monthPct: 20,
            fiveHourResetMs: T + 4 * MIN
          }],
          deepseek: null
        }
      }));
      const bar = doc.querySelector('.kcm-uc-inline-bar');
      assert.ok(bar, `${row.name} bar 已挂载`);
      if (row.alert) assert.equal(bar.dataset.mode, 'alert', `${row.name} 进入提醒态验证左段同文案`);
      const tag = bar.querySelector('.kcm-uc-warmth-tag');
      const suffix = tag?.querySelector('.kcm-uc-warmth-suffix');
      assert.ok(tag && suffix, `${row.name} 温度与后缀 span 均存在`);
      const expectedTag = row.expectedBase + row.expectedSuffix;
      assert.equal(suffix.textContent, row.expectedSuffix, `${row.name} 后缀拆分正确`);
      assert.equal(tag.textContent, expectedTag, `${row.name} 温度完整文案`);
      const compText = row.locale === 'en' ? ' · Not compacted' : ' · 未压缩';
      assert.equal(bar.querySelector('.kcm-uc-inline-status').textContent, `${expectedTag}${compText}`, `${row.name} 左段整体文案`);
    } finally {
      widgets.dispose();
      dom.window.close();
    }
  }
});


test('T8 白名单透传：账本模式新字段经 getFactsWithFallback 进入交接预览正文', async () => {
  const dom = createDom();
  const doc = dom.window.document;
  const fixture = {
    goal: '完成交接稿修复',
    initialGoal: '实现账本模式',
    unansweredLatestUser: '',
    windowReachedHead: true,
    ledgerRuleLines: ['月公式：月底预计 >105% 判高危'],
    userRequirementLines: ['已压缩的次数也要显示颜色啊'],
    constraints: [], decisions: [], doNotRepeat: [],
    editedFiles: ['/repo/src/a.js'], codeFiles: ['/repo/src/a.js'], referenceDocs: [],
    openTodos: [{ title: '补齐测试', status: 'in_progress' }],
    todoTotalCount: 2, hasTodoSnapshot: true,
    lastTodoAt: 150, lastSubstantiveUserAt: 130,
    compactionSummary: '', compactionSummaryRaw: '', compactionAt: 0, compactionEventAt: 0,
    summarySections: { goal: '', done: '', next: '', todo: [] },
    lastVerifyFact: { command: 'npm test', completed: true, failed: false, isVerify: true, passCount: 949, failCount: 0, exitCode: null, time: 100 },
    lastCodeEditAt: 120,
    commands: [], turnSummaries: ['已完成账本模式主体并通过全部测试，字节核对无差异。'],
    skillsUsed: [], orientCommands: ['git status --short --branch'],
    scanRangeText: '全量日志（至文件头）', assistantNotes: [], skippedBadLines: 0,
    handoffEvidence: {
      latestUser: { text: '现场卡透传最新指令XYZ', promptId: 'msg_t8_p', time: 160, unanswered: false },
      userQuotes: [], commands: [], activePlan: null, keyFiles: [],
      git: { cwd: '/repo', root: '/repo', branch: 'master', head: '', headVerified: false, gitStatus: 'not-read' }
    }
  };
  const widgets = mount(dom, {
    clipboardWrite: async () => true,
    getHandoffFacts: async () => fixture
  });
  try {
    widgets.update(nearTriggerInput());
    const btn = doc.querySelector('.kcm-uc-prepare-handoff-btn');
    assert.ok(btn, '近触发线应出现生成交接稿按钮');
    btn.click();
    await sleep(40);
    const card = doc.querySelector('.kcm-uc-handoff-card');
    assert.ok(card);
    const text = card.querySelector('textarea').value;
    assert.ok(text.startsWith('# 工作交接卡（现场核验版）'), '默认预览输出新版现场卡');
    assert.ok(text.includes('现场卡透传最新指令XYZ'), 'handoffEvidence 经白名单透传到预览正文');
    assert.ok(text.includes('全量日志（至文件头）'), 'windowReachedHead/scanRangeText 透传到扫描范围');
    assert.ok(text.includes('Todo 快照'), 'hasTodoSnapshot/lastTodoAt 透传为快照提示');
    assert.ok(text.includes('验证后又有代码文件改动，需重跑确认'), 'lastCodeEditAt/lastVerifyFact 透传为验证后改动提示');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});


test('T8b 旧 fetcher 仅返回 compactionSummary：经 getFactsWithFallback 空 raw/空小节归一后仍走摘要模式', async () => {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = mount(dom, {
    clipboardWrite: async () => true,
    getHandoffFacts: async () => ({
      goal: '',
      initialGoal: '旧目标',
      compactionSummary: '## 当前主任务与最高约束\n旧摘要主线仍然有效',
      compactionAt: 50,
      commands: []
    })
  });
  try {
    widgets.update(nearTriggerInput());
    doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
    await sleep(40);
    const text = doc.querySelector('.kcm-uc-handoff-card textarea').value;
    assert.ok(text.includes('官方摘要主线') && text.includes('旧摘要主线仍然有效'), `旧摘要必须在 V2 摘要主线块中呈现：${text.slice(0, 600)}`);
    assert.ok(!text.includes('无官方压缩摘要'), '旧摘要不得误走账本模式');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('V2 现场交接卡接入：按钮首次生成与刷新默认输出 buildLocalHandoffCard 且 getFactsWithFallback 完整透传 handoffEvidence', async () => {
  const dom = createDom();
  const doc = dom.window.document;
  const copied = [];
  let tick = 0;
  const mkHandoff = (label) => ({
    ...handoffFactsFixture({ goal: label }),
    handoffEvidence: {
      latestUser: { text: label, promptId: `msg_v2_${tick}`, time: 1700000001000 + tick, unanswered: true },
      userQuotes: [],
      commands: [{ toolCallId: 'tool_v2_verify', time: 10, resultTime: 20, command: 'npm test', isVerify: true, completed: true, failed: false, exitCode: null, passCount: 77, failCount: 0, errorSnippet: '', grep: 'tool_v2_verify' }],
      activePlan: { path: '/repo/plans/v2-current.md', planId: 'v2-current', toolCallId: '', time: 15, existsChecked: true },
      keyFiles: [{ path: '/repo/src/live.js', toolCallId: 'e1', time: 30, existsChecked: true }],
      git: { cwd: '/repo', root: '/repo', branch: 'master', head: 'b'.repeat(40), headVerified: true, gitStatus: 'not-read' }
    }
  });
  const widgets = mount(dom, {
    clipboardWrite: async (t) => { copied.push(t); return true; },
    getHandoffFacts: async () => {
      tick += 1;
      return mkHandoff(tick === 1 ? '现场卡首次最新指令ABC' : '现场卡刷新后最新指令DEF');
    }
  });
  try {
    const quota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: 1_000_000 + 4 * 60 * MIN }], deepseek: null };
    widgets.update(baseInput({ sharedQuota: quota, nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] }, modelMaxContextSize: 1_000_000 }));
    doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
    await sleep(40);
    const ta = doc.querySelector('.kcm-uc-handoff-text');
    assert.ok(ta, '预览卡打开');
    assert.ok(ta.value.startsWith('# 工作交接卡（现场核验版）'), `按钮默认输出应为 V2 现场卡：${ta.value.slice(0, 80)}`);
    assert.ok(ta.value.includes('现场卡首次最新指令ABC'), `handoffEvidence.latestUser 经白名单透传未被丢弃：${ta.value.slice(0, 600)}`);
    assert.ok(ta.value.includes('/repo/plans/v2-current.md'));
    assert.ok(ta.value.includes('git status --short --branch'));
    assert.equal(copied[0], ta.value);

    doc.querySelector('.kcm-uc-handoff-refresh').click();
    await sleep(40);
    assert.ok(ta.value.startsWith('# 工作交接卡（现场核验版）'), '刷新数据也输出 V2 现场卡');
    assert.ok(ta.value.includes('现场卡刷新后最新指令DEF'), '刷新后使用新的 handoffEvidence');
  } finally {
    widgets.dispose();
    dom.window.close();
  }
});

test('预览卡「复制全文」复位用独立 timer，不吞常驻条 feedback 清空任务', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dom = createDom();
  const doc = dom.window.document;
  const copied = [];
  const widgets = mount(dom, {
    clipboardWrite: async (x) => { copied.push(x); return true; },
    getHandoffFacts: async () => handoffFactsFixture()
  });
  const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
  try {
    const quota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: 1_000_000 + 4 * 60 * MIN }], deepseek: null };
    widgets.update(baseInput({ sharedQuota: quota, nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] }, modelMaxContextSize: 1_000_000 }));
    doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
    await flush();
    assert.match(doc.querySelector('.kcm-uc-inline-bar').textContent, /已生成并复制交接文档/);
    const copyBtn = doc.querySelector('.kcm-uc-handoff-copy');
    copyBtn.click();
    await flush();
    assert.ok(copied.length >= 2);
    t.mock.timers.tick(2_500);
    await flush();
    assert.ok(!/已生成并复制交接文档/.test(doc.querySelector('.kcm-uc-inline-bar').textContent), '2500ms 后常驻条 feedback 必须清空（不得被复制按钮复位 timer 吞掉）');
    assert.equal(copyBtn.textContent, '复制全文', '复制按钮文案按时复位');
  } finally {
    t.mock.timers.reset();
    widgets.dispose();
    dom.window.close();
  }
});

test('预览卡「刷新数据」遇读取异常或超时保留正文与存档并提示', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
  const dom = createDom();
  const doc = dom.window.document;
  const storage = createStorage();
  let mode = 'ok';
  const widgets = mount(dom, {
    storage,
    clipboardWrite: async () => true,
    getHandoffFacts: async () => {
      if (mode === 'throw') throw new Error('boom');
      if (mode === 'timeout') return new Promise(() => {});
      return handoffFactsFixture({ goal: '初始目标' });
    }
  });
  try {
    const quota = { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: 1_000_000 + 4 * 60 * MIN }], deepseek: null };
    widgets.update(baseInput({ sharedQuota: quota, nativeContext: { tokens: { used: 200_000, max: 1_000_000 }, groups: [] }, modelMaxContextSize: 1_000_000 }));
    doc.querySelector('.kcm-uc-prepare-handoff-btn').click();
    await flush();
    const card = doc.querySelector('.kcm-uc-handoff-card');
    const ta = card.querySelector('textarea');
    const original = ta.value;
    const savedBefore = storage.getItem('kcm.uc.lastHandoff');
    assert.ok(original.includes('初始目标'));

    mode = 'throw';
    card.querySelector('.kcm-uc-handoff-refresh').click();
    await flush();
    assert.equal(ta.value, original, '刷新异常不得改动正文');
    assert.equal(storage.getItem('kcm.uc.lastHandoff'), savedBefore, '刷新异常不得覆盖存档');
    assert.match(card.querySelector('.kcm-uc-handoff-guide').textContent, /读取日志失败/);

    mode = 'timeout';
    card.querySelector('.kcm-uc-handoff-refresh').click();
    await flush();
    t.mock.timers.tick(3_600);
    await flush();
    assert.equal(ta.value, original, '刷新超时不得改动正文');
    assert.equal(storage.getItem('kcm.uc.lastHandoff'), savedBefore, '刷新超时不得覆盖存档');
    assert.match(card.querySelector('.kcm-uc-handoff-guide').textContent, /读取日志失败/);
  } finally {
    t.mock.timers.reset();
    widgets.dispose();
    dom.window.close();
  }
});

test('常驻行缓存升温中：冷续 warming 走真实决策显示「缓存升温中」/「cache warming」、无后缀且 tooltip 同步', () => {
  const T = 100_000_000;
  for (const row of [
    { name: 'zh 回包前', locale: 'zh', lastRequestAt: T - 45 * MIN, hit: 0.95, promptAt: T - 2 * MIN, gapMs: 43 * MIN, expected: '缓存升温中' },
    { name: 'zh 首轮回包低命中', locale: 'zh', lastRequestAt: T - 1 * MIN, hit: 0.15, promptAt: T - 5 * MIN, gapMs: 38 * MIN, expected: '缓存升温中' },
    { name: 'en 回包前', locale: 'en', lastRequestAt: T - 45 * MIN, hit: 0.95, promptAt: T - 2 * MIN, gapMs: 43 * MIN, expected: 'cache warming' }
  ]) {
    const dom = createDom();
    const doc = dom.window.document;
    const widgets = mount(dom, { getLocale: () => row.locale });
    try {
      widgets.update(baseInput({
        now: T, nativeSampleAt: T, agentBusy: true,
        mainSummary: makeSummary({
          sessionMain: { ...makeSummary().sessionMain, lastEndedAt: T - 50 * MIN },
          context: {
            ...makeSummary().context,
            lastRequestAt: row.lastRequestAt,
            lastCacheHitRatio: row.hit,
            lastTurnPromptAt: row.promptAt,
            lastTurnPromptGapMs: row.gapMs,
            compactionCount: 0,
            compactionAt: 0
          }
        })
      }));
      const bar = doc.querySelector('.kcm-uc-inline-bar');
      assert.ok(bar, `${row.name} bar 已挂载`);
      assert.equal(bar.dataset.warmth, 'warming', row.name);
      const tag = bar.querySelector('.kcm-uc-warmth-tag');
      assert.equal(tag.textContent, row.expected, row.name);
      assert.equal(tag.querySelector('.kcm-uc-warmth-suffix').textContent, '', `${row.name} 无后缀`);
      if (row.locale === 'zh') assert.match(bar.title, /缓存升温中/, `${row.name} tooltip 含缓存升温中`);
    } finally {
      widgets.dispose();
      dom.window.close();
    }
  }
});
