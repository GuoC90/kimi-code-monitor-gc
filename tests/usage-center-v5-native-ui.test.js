import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';
import { createSessionWidgets } from '../src/usage-center/session-widgets.js';
import { PAGE_STYLES } from '../src/usage-center/page-styles.js';
import { WIDGET_STYLES } from '../src/usage-center/widget-styles.js';
import { getMessages } from '../src/usage-center/messages.js';

const NOW = 10_000_000;

function createStorage() {
  const values = new Map();
  return {
    getItem: (k) => (values.has(k) ? values.get(k) : null),
    setItem: (k, v) => values.set(k, String(v)),
    removeItem: (k) => values.delete(k)
  };
}

function createDom() {
  return new JSDOM(`<!doctype html><html><head></head><body>
    <main>
      <div class="composer-card">
        <textarea class="composer-text"></textarea>
        <div class="toolbar">
          <div class="toolbar-left"><button type="button" class="plus">+</button></div>
          <div class="toolbar-right">
            <button type="button" class="ctx-group ctx-trigger" aria-label="已用 30% · 剩余 700k / 1M (30%)"></button>
            <button type="button" class="model-select">K3.2 Flash</button>
          </div>
        </div>
      </div>
    </main>
  </body></html>`, { url: 'https://example.test/sessions/session_a' });
}

function makeInput(usedTokens, overrides = {}) {
  return {
    sessionId: 'session_a',
    mainSummary: {
      turns: {}, turnOrder: [],
      sessionMain: { totalB: [0, 0, 0, 0], costNano: 0 },
      context: { lastRequestAt: NOW - 60_000, lastCacheHitRatio: 0.99, recentStepDeltas: [] }
    },
    liveTurn: null,
    nativeContext: { tokens: { used: usedTokens, max: 1_000_000 } },
    liveRingUsage: null,
    loopControl: null,
    compactionPhase: 'idle',
    sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 10, fiveHourResetMs: NOW + 4 * 3_600_000 }], deepseek: { total: 100 } },
    currentModelAlias: 'kimi-code/k3.2-flash',
    currentModelKind: 'subscription',
    modelMaxContextSize: 1_000_000,
    activationAt: 0,
    now: NOW,
    ...overrides
  };
}

function mountWidgets(t, overridesSettings = {}) {
  const dom = createDom();
  const doc = dom.window.document;
  const widgets = createSessionWidgets({
    doc,
    storage: createStorage(),
    getLocale: () => 'zh',
    initialSettings: { ...DEFAULT_UC_SETTINGS, ...overridesSettings }
  });
  t.after(() => widgets.dispose());
  return { dom, doc, widgets };
}

test('常态 level 0：工具栏无压缩药丸、下方常驻行仅显示缓存与压缩信息且无按钮', (t) => {
  const { doc, widgets } = mountWidgets(t);
  widgets.update(makeInput(300_000));
  assert.equal(doc.querySelector('.kcm-uc-toolbar-pill'), null, '常态不应挂工具栏药丸');
  const bar = doc.querySelector('.kcm-uc-inline-bar');
  assert.ok(bar, '下方常驻信息行保留');
  assert.equal(bar.dataset.mode, 'idle');
  assert.equal(bar.querySelectorAll('button').length, 0);
});

test('接近自动压缩只在下方出告警提示行，回落常态后保留常驻中性行；工具栏永久零 KCM 节点', (t) => {
  const { doc, widgets } = mountWidgets(t);
  widgets.update(makeInput(845_000));
  const bar = doc.querySelector('.kcm-uc-inline-bar');
  assert.ok(bar, '下方出现告警提示行');
  assert.equal(bar.dataset.kind, 'compact_focused');
  assert.equal(doc.querySelector('.composer-card').nextSibling, bar);
  assert.equal(doc.querySelector('.toolbar-right').children.length, 2, '工具栏原有 2 个按钮原样保留');
  assert.equal(doc.querySelector('.toolbar-right [data-kcm-uc-owner]'), null);

  widgets.update(makeInput(300_000));
  assert.equal(doc.querySelector('.kcm-uc-inline-bar')?.dataset.mode, 'idle', '回落常态后常驻行转中性模式无告警按钮');
  assert.equal(doc.querySelector('.kcm-uc-inline-bar').querySelectorAll('button').length, 0);
});

test('点击下方定向压缩按钮只把 /compact 填入草稿：不自动发送，非空草稿转复制保护', async (t) => {
  const { dom, doc } = (() => {
    const dom0 = createDom();
    const doc0 = dom0.window.document;
    return { dom: dom0, doc: doc0 };
  })();
  let submits = 0;
  doc.querySelector('.composer-card').addEventListener('submit', () => { submits += 1; });
  const copies = [];
  const widgets = createSessionWidgets({
    doc, storage: createStorage(), getLocale: () => 'zh',
    initialSettings: { ...DEFAULT_UC_SETTINGS },
    clipboardWrite: async (text) => { copies.push(text); return true; },
    getHandoffFacts: async () => ({ goal: '目标X', editedFiles: ['a.js'], constraints: [], commands: [], assistantNotes: [] })
  });
  t.after(() => { widgets.dispose(); dom.window.close(); });
  widgets.update(makeInput(845_000));
  doc.querySelector('.kcm-uc-compact-draft-btn').click();
  await new Promise((r) => setTimeout(r, 30));
  const ta = doc.querySelector('textarea.composer-text');
  assert.ok(ta.value.startsWith('/compact'), '输入框草稿以 /compact 开头');
  assert.equal(submits, 0, '绝不自动 submit');

  ta.value = '老板正在手写的草稿';
  ta.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  doc.querySelector('.kcm-uc-compact-draft-btn').click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(ta.value, '老板正在手写的草稿', '非空草稿绝不能被覆盖');
  assert.equal(copies.length, 1, '非空草稿保护转复制一次');
});

test('composerDockEnabled=false：下方也不出提示行（输入框区域零 KCM 提示节点）', (t) => {
  const { doc, widgets } = mountWidgets(t, { composerDockEnabled: false, reminderEnabled: true });
  widgets.update(makeInput(845_000));
  assert.equal(doc.querySelector('.kcm-uc-inline-bar'), null);
  assert.equal(doc.querySelector('.toolbar-right [data-kcm-uc-owner]'), null);
});

test('5h 额度高危：下方告警行只主推生成交接稿（附渠道与百分比），不推压缩也无查看配速', (t) => {
  const { doc, widgets } = mountWidgets(t);
  widgets.update(makeInput(100_000, {
    sharedQuota: { kimiRows: [{ id: 'kimi-current', label: '主', fiveHourPct: 90, fiveHourResetMs: NOW + 4 * 3_600_000 }], deepseek: { total: 100 } },
    nativeContext: { tokens: { used: 100_000, max: 1_000_000 } }
  }));
  const bar = doc.querySelector('.kcm-uc-inline-bar');
  assert.ok(bar, '额度高危应在下方出现告警行');
  assert.equal(bar.dataset.kind, 'prepare_handoff');
  assert.ok(bar.querySelector('.kcm-uc-prepare-handoff-btn'));
  assert.equal(bar.querySelector('.kcm-uc-prepare-handoff-btn').textContent, '生成交接稿');
  assert.equal(bar.querySelector('.kcm-uc-compact-draft-btn'), null);
  assert.equal(bar.querySelectorAll('button').length, 1);
  assert.ok(!bar.textContent.includes('查看配速'));
});

test('看板与挂件样式对齐原生 CSS 变量与整数字号，不再使用不存在的变量', () => {
  for (const [name, css] of [['PAGE_STYLES', PAGE_STYLES], ['WIDGET_STYLES', WIDGET_STYLES]]) {
    for (const badVar of ['--color-primary', '--color-bg-elevated', '--color-surface-secondary']) {
      assert.ok(!css.includes(badVar), `${name} 不得引用原生不存在的 ${badVar}`);
    }
    const sizeDecls = css.match(/font-size\s*:\s*[^;}]+/gi) || [];
    for (const d of sizeDecls) {
      assert.ok(/var\(--text-/.test(d), `${name} 字号须用原生 --text-* 变量：${d}`);
    }
  }
  assert.ok(PAGE_STYLES.includes('--uc-surface: var(--color-surface'), '--uc-surface 应映射原生 --color-surface');
  const tokenRule = PAGE_STYLES.match(/([^{}]+)\{[^{}]*--uc-surface:\s*var\(--color-surface/);
  assert.ok(tokenRule, '应存在定义 --uc-surface 的主题变量规则');
  assert.ok(tokenRule[1].includes('.kcm-uc-root'), '主题变量应覆盖 .kcm-uc-root');
  assert.ok(tokenRule[1].includes('.kcm-uc-modal-backdrop'), '设置弹窗挂在 body 下，主题变量须同时覆盖 .kcm-uc-modal-backdrop');
  assert.ok(!WIDGET_STYLES.includes('.kcm-uc-toolbar-pill') && !WIDGET_STYLES.includes('.kcm-uc-toolbar-rings'), '旧工具栏药丸与双环样式已删除');

  const zh = getMessages('zh');
  const en = getMessages('en');
  assert.ok(!/工具栏|toolbar/i.test(zh['settings.composerDock']), '中文 composerDock 文案不再提工具栏');
  assert.ok(!/工具栏|toolbar/i.test(en['settings.composerDock']), '英文 composerDock 文案不再提 toolbar');
  assert.ok(zh['settings.policyMode'] && en['settings.policyMode'], 'policyMode 设置文案存在');
  assert.equal(zh['settings.policyMode.steady'] && en['settings.policyMode.steady'] && zh['settings.policyMode.balanced'] && en['settings.policyMode.balanced'] && zh['settings.policyMode.saving'] && en['settings.policyMode.saving'] ? true : false, true);
});

