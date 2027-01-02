import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { createUsageDashboardView } from '../src/usage-center/page-view.js';
import { PAGE_STYLES } from '../src/usage-center/page-styles.js';
import { WIDGET_STYLES } from '../src/usage-center/widget-styles.js';
import { DEFAULT_UC_SETTINGS } from '../src/usage-center/contracts.js';
import { messagesZh, messagesEn, getMessages } from '../src/usage-center/messages.js';
import {
  UC_LAYOUT_KEY,
  defaultSpanOf,
  resolveSpan,
  normalizeLayoutConfig,
  reorderVisibleOrder,
  hideModule,
  showModule,
  setModuleSpan,
  resetLayoutConfig,
  readLayoutConfig,
  writeLayoutConfig
} from '../src/usage-center/layout-config.js';

function makeModel(overrides = {}) {
  const b = [20000, 80000, 2000, 4000];
  const ds = Array.from({ length: 7 }, (_, i) => {
    const day = `2026-12-${String(14 + i).padStart(2, '0')}`;
    return {
      day, b, totalTokens: sum(b), effectiveTokens: b[0] + b[2] + b[3], costNano: 500_000_000, requests: 4,
      models: [{ model: 'kimi-code/k3.2-flash', label: 'K3.2 Flash', totalTokens: sum(b), b }]
    };
  });
  return {
    status: 'ready',
    lastRefreshAt: Date.now(),
    progress: { doneFiles: 1, totalFiles: 1 },
    rangePreset: '7d',
    trendDays: 7,
    activeChannelId: 'ch1',
    settings: { ...DEFAULT_UC_SETTINGS },
    sharedQuota: {
      kimiRows: [
        { id: 'ch1', label: '主账号', fiveHourPct: 32, monthPct: 40, fiveHourResetMs: Date.now() + 3600_000, monthResetMs: Date.now() + 10 * 86400_000 },
        { id: 'ch2', label: '二号账号', fiveHourPct: 66, monthPct: 72, fiveHourResetMs: Date.now() + 3600_000, monthResetMs: Date.now() + 10 * 86400_000 }
      ],
      deepseek: { total: 294.42, granted: 10, paid: 284.42 }
    },
    quotaSamplesByChannel: { ch1: [{ t: 1, pct: 10 }, { t: 2, pct: 32 }] },
    todayOverview: { dayKey: '2026-12-20', totalTokens: 999999, newTokens: 11111, cacheRead: 988888, uncachedInput: 10000, cacheWrite: 0, cacheHitPercent: 98.8, dsCostNano: 3_100_000_000, dsCalls: 3 },
    heatmapOverview: {
      dayCount: 140, endKey: '2026-12-20',
      dailyInput: { '2026-12-20': { input: 900, output: 100 } },
      activeDays: 42, totalTokens: 12345678, activeDailyAvgTokens: 293944, mainSessionTokens: 11000000, subagentTokens: 1345678,
      peakDay: '2026-12-18', peakTokens: 500000
    },
    merged: {
      todayKey: '2026-12-20',
      range: { fromDay: '2026-12-14', toDay: '2026-12-20' },
      rangeKpis: { b, totalTokens: sum(b), effectiveTokens: b[0] + b[2] + b[3], requests: 120, cacheHitPercent: 80, costNano: 12_000_000_000, cacheSavedNano: 3_400_000_000 },
      dailySeries: ds,
      hourlySeries: Array.from({ length: 24 }, (_, h) => ({ hour: h, b: [10, 20, 0, 5], costNano: 1000, requests: 2 })),
      modelsTable: [],
      modelGroups: [
        { model: 'mA', label: '模型A', kind: 'subscription', b: [500, 9500, 0, 500], totalTokens: 10500, costNano: 0 }
      ],
      scopeTable: { turnMain: 80, turnSub: 30, session: 5, prediction: 5, unassigned: 0 },
      topSubscriptionSessions: {
        items: [
          { sessionId: 'session_s1', shortId: 's1', cwdName: 'projA', sessionTitle: '会话甲', subTokens: 8000, subEffectiveTokens: 2000, subB: [1000, 6000, 0, 1000] }
        ]
      },
      topSessions: {
        items: [
          { sessionId: 'session_c1', shortId: 'c1', cwdName: 'projC', sessionTitle: 'Paid', costNano: 9_000_000_000, pricedTokens: 5000, partial: false, groupNano: { mainTurn: 5_000_000_000, subagent: 3_000_000_000, background: 1_000_000_000 } }
        ],
        totalSessions: 5, readSessions: 5, excludedCount: 2, failedSessions: 0
      },
      ...overrides.merged
    },
    ...overrides
  };
}

function sum(b) { return (b || []).reduce((a, v) => a + (Number(v) || 0), 0); }

function mountView(t, { locale = 'zh', callbacks = {}, model = {} } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="host"></div></body></html>', { url: 'https://example.test/' });
  const doc = dom.window.document;
  const view = createUsageDashboardView({
    doc,
    getLocale: () => locale,
    callbacks
  });
  t.after(() => {
    try { view.destroy(); } catch { /* ignore */ }
    dom.window.close();
  });
  view.mount(doc.getElementById('host'));
  view.update(makeModel(model));
  return { dom, doc, win: dom.window, view };
}

function pointerEv(win, type, x, y, extra = {}) {
  const e = new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  if (extra.pointerId !== undefined) Object.defineProperty(e, 'pointerId', { value: extra.pointerId });
  if (extra.isPrimary !== undefined) Object.defineProperty(e, 'isPrimary', { value: extra.isPrimary });
  return e;
}

function stubGridRects(doc) {
  const grid = doc.querySelector('.kcm-uc-modules');
  const visible = () => [...grid.children].filter((el) => el.classList.contains('kcm-uc-module') && !el.hidden);
  for (const mod of visible()) {
    mod.setPointerCapture = () => {};
    mod.releasePointerCapture = () => {};
    mod.getBoundingClientRect = () => {
      const idx = visible().indexOf(mod);
      const top = idx * 100;
      return { left: 0, right: 600, top, bottom: top + 80, width: 600, height: 80, x: 0, y: top };
    };
  }
}

function moduleIds(doc) {
  return [...doc.querySelector('.kcm-uc-modules').children]
    .filter((el) => el.classList.contains('kcm-uc-module'))
    .map((el) => el.dataset.moduleId);
}

test('layout-config：defaultSpanOf/resolveSpan 不受原型链键污染', () => {
  assert.equal(defaultSpanOf('__proto__'), 12);
  assert.equal(defaultSpanOf('constructor'), 12);
  assert.equal(defaultSpanOf('toString'), 12);
  assert.equal(resolveSpan('toString', 'bogus'), 12);
  assert.equal(resolveSpan('valueOf', 'half'), 6);
});

test('layout-config：reorderVisibleOrder 遇到 visibleOrder 混入隐藏 id 或重复 baseOrder 不产生重复 id', () => {
  const out = reorderVisibleOrder(['today', 'statTotal', 'models'], ['statTotal'], ['statTotal', 'models', 'today']);
  assert.deepEqual(out, ['models', 'statTotal', 'today']);
  assert.equal(new Set(out).size, out.length);

  const dupBase = reorderVisibleOrder(['today', 'today', 'models'], [], ['models', 'today']);
  assert.equal(new Set(dupBase).size, dupBase.length, 'baseOrder 重复时输出也不重复');
  assert.deepEqual(dupBase, ['models', 'today']);
});

test('layout-config：hide/show/setSpan 对非数组 hidden、异常 spans 与 __proto__ 键安全', () => {
  const h1 = hideModule({ order: ['today'], hidden: 'today' }, 'today');
  assert.deepEqual(h1.hidden, ['today']);
  const h2 = hideModule({ order: ['today'], hidden: 123 }, 'today');
  assert.deepEqual(h2.hidden, ['today']);
  const h3 = hideModule({ order: ['today'], hidden: {} }, 'today');
  assert.deepEqual(h3.hidden, ['today']);

  const s1 = showModule({ order: ['today'], hidden: {} }, 'today');
  assert.deepEqual(s1.hidden, []);
  const s2 = setModuleSpan({ order: ['today'], hidden: 'x', spans: null }, 'today', 'half');
  assert.deepEqual(s2.hidden, []);
  assert.equal(s2.spans.today, 'half');

  const protoCfg = setModuleSpan({ order: ['today'], hidden: [], spans: {} }, '__proto__', 'half');
  assert.equal(Object.getPrototypeOf(protoCfg.spans), Object.prototype, 'spans 原型不被替换');
  assert.ok(Object.prototype.hasOwnProperty.call(protoCfg.spans, '__proto__'), '__proto__ 作为自有键写入');

  const dirty = normalizeLayoutConfig({
    order: ['__proto__', 'constructor', 'today', 1],
    hidden: '__proto__',
    spans: JSON.parse('{"__proto__": "half", "statTotal": 0, "statInput": "half"}')
  });
  assert.equal(dirty.hidden.length, 0);
  assert.deepEqual(dirty.spans, { statInput: 'half' });
  assert.ok(!dirty.order.includes('__proto__') && !dirty.order.includes('constructor'));
});

test('layout-config：损坏 storage、QuotaExceededError 与旧版本配置保留半宽不洗版', () => {
  assert.deepEqual(
    readLayoutConfig({ getItem() { throw new Error('SecurityError'); } }),
    resetLayoutConfig()
  );
  assert.doesNotThrow(() => writeLayoutConfig({ setItem() { throw new Error('QuotaExceededError'); } }, resetLayoutConfig()));

  const legacy = {
    version: 0,
    order: ['models', 'today', 'statTotal'],
    hidden: ['statInput'],
    spans: { statTotal: 'half', trendTokens: 'half', models: 'full' }
  };
  const norm = normalizeLayoutConfig(legacy);
  assert.equal(norm.version, 1);
  assert.deepEqual(norm.spans, { statTotal: 'half', trendTokens: 'half', models: 'full' }, '旧版本迁移不得洗掉半宽 span');
  assert.ok(norm.order.indexOf('models') < norm.order.indexOf('today'), '保留用户自定义相对顺序');
  assert.ok(norm.hidden.includes('statInput'));
  const stored = JSON.stringify(legacy);
  const fakeStorage = { getItem: () => stored };
  assert.deepEqual(readLayoutConfig(fakeStorage).spans, legacy.spans);
});

test('messages：中英键严格对称、值非空且 page-view 引用的字面量 key 全部存在', () => {
  assert.deepEqual(Object.keys(messagesZh).sort(), Object.keys(messagesEn).sort());
  for (const [k, v] of Object.entries(messagesZh)) {
    assert.equal(typeof v, 'string', `zh ${k} 为字符串`);
    assert.ok(v.trim().length > 0, `zh ${k} 非空`);
  }
  for (const [k, v] of Object.entries(messagesEn)) {
    assert.equal(typeof v, 'string', `en ${k} 为字符串`);
    assert.ok(v.trim().length > 0, `en ${k} 非空`);
  }
  const pvSrc = fs.readFileSync(new URL('../src/usage-center/page-view.js', import.meta.url), 'utf8');
  const referenced = new Set();
  for (const m of pvSrc.matchAll(/(?:msg|m\(\))\[['"]([^'"]+)['"]\]/g)) referenced.add(m[1]);
  for (const k of referenced) {
    assert.ok(Object.prototype.hasOwnProperty.call(messagesZh, k), `messagesZh 缺少被引用键 ${k}`);
    assert.ok(Object.prototype.hasOwnProperty.call(messagesEn, k), `messagesEn 缺少被引用键 ${k}`);
  }
  assert.equal(getMessages('fr'), messagesEn);
});

test('page-view：英文 locale 下会话成本 tooltip、小时 aria-label、排除计数与切换文案全部英文化', (t) => {
  const { doc } = mountView(t, { locale: 'en' });
  const costTab = doc.querySelector('[data-top-tab="cost"]');
  costTab.click();
  const costRow = doc.querySelector('.kcm-uc-session-row');
  assert.ok(costRow);
  assert.doesNotMatch(costRow.title, /对话轮|子代理|压缩与后台/, '英文 tooltip 不出现中文分组名');
  assert.match(costRow.title, /Main turns|Main/, `英文 tooltip 含主对话轮文案：${costRow.title}`);

  const hourBar = doc.querySelector('[data-chart="hourly"] .kcm-uc-bar');
  assert.ok(!hourBar.getAttribute('aria-label').includes('时'), `小时柱 aria-label 不带中文「时」：${hourBar.getAttribute('aria-label')}`);

  const info = doc.querySelector('.kcm-uc-top-info');
  assert.match(info.textContent, /excluded/i, `英文 top-info 包含未计入数量：${info.textContent}`);
  assert.equal(doc.querySelector('.kcm-uc-date-toggle').textContent, 'Dates');
  assert.equal(doc.querySelector('.kcm-uc-date-apply').textContent, 'Apply');

  const fr = mountView(t, { locale: 'fr' });
  assert.equal(fr.doc.querySelector('.kcm-uc-date-toggle').textContent, 'Dates', '非 zh locale 与 getMessages 一致走英文');
});

test('page-view：拖拽中触发 lostpointercapture 清理 class/transform 且不锁死后续拖拽', (t) => {
  const { dom, doc, view } = mountView(t);
  doc.querySelector('.kcm-uc-layout-toggle').click();
  stubGridRects(doc);
  const mod = doc.querySelector('.kcm-uc-module[data-module-id="statInput"]');
  const beforeOrder = moduleIds(doc);

  mod.dispatchEvent(pointerEv(dom.window, 'pointerdown', 50, 120, { pointerId: 5 }));
  doc.dispatchEvent(pointerEv(dom.window, 'pointermove', 120, 120, { pointerId: 5 }));
  assert.ok(mod.classList.contains('is-dragging'), '移动超过阈值进入拖拽');
  assert.notEqual(mod.style.transform, '');

  const lost = new dom.window.Event('lostpointercapture', { bubbles: true });
  Object.defineProperty(lost, 'pointerId', { value: 5 });
  mod.dispatchEvent(lost);

  assert.ok(!mod.classList.contains('is-dragging'), 'lostpointercapture 后清除 is-dragging');
  assert.equal(mod.style.transform, '', 'lostpointercapture 后清除 transform');
  assert.deepEqual(moduleIds(doc), beforeOrder, '捕获丢失取消拖拽不改顺序');
  assert.equal(dom.window.localStorage.getItem(UC_LAYOUT_KEY), null, '取消拖拽不持久化');

  mod.dispatchEvent(pointerEv(dom.window, 'pointerdown', 50, 120, { pointerId: 6 }));
  doc.dispatchEvent(pointerEv(dom.window, 'pointermove', 120, 120, { pointerId: 6 }));
  assert.ok(mod.classList.contains('is-dragging'), 'lostpointercapture 后可再次拖拽');
  doc.dispatchEvent(pointerEv(dom.window, 'pointercancel', 120, 120, { pointerId: 6 }));
  assert.ok(!mod.classList.contains('is-dragging'));
  view.destroy();
});

test('page-view：拖拽中窗口 blur 与 Esc 均清理拖拽状态，destroy 移除全部 document 监听（capture 一致）', () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', { url: 'https://example.test/' });
  const doc = dom.window.document;
  const activeDoc = new Map();
  const origAdd = doc.addEventListener.bind(doc);
  const origRemove = doc.removeEventListener.bind(doc);
  doc.addEventListener = (type, fn, opts) => {
    const cap = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    activeDoc.set(`${type}|${cap}|${String(fn)}`, { type, fn, cap, key: `${type}|${cap}` });
    activeDoc.get(`${type}|${cap}|${String(fn)}`).objKey = fn;
    origAdd(type, fn, opts);
  };
  doc.removeEventListener = (type, fn, opts) => {
    const cap = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    activeDoc.delete(`${type}|${cap}|${String(fn)}`);
    origRemove(type, fn, opts);
  };
  const view = createUsageDashboardView({ doc });
  try {
    view.mount(doc.getElementById('host'));
    view.update(makeModel());
    doc.querySelector('.kcm-uc-layout-toggle').click();
    stubGridRects(doc);

    const mod = doc.querySelector('.kcm-uc-module[data-module-id="statInput"]');
    mod.dispatchEvent(pointerEv(dom.window, 'pointerdown', 50, 120, { pointerId: 11 }));
    doc.dispatchEvent(pointerEv(dom.window, 'pointermove', 150, 120, { pointerId: 11 }));
    assert.ok(mod.classList.contains('is-dragging'));
    dom.window.dispatchEvent(new dom.window.Event('blur'));
    assert.ok(!mod.classList.contains('is-dragging'), '窗口 blur 取消拖拽并清除 class');
    assert.equal(mod.style.transform, '', '窗口 blur 后清除 transform');

    mod.dispatchEvent(pointerEv(dom.window, 'pointerdown', 50, 120, { pointerId: 12 }));
    doc.dispatchEvent(pointerEv(dom.window, 'pointermove', 150, 120, { pointerId: 12 }));
    assert.ok(mod.classList.contains('is-dragging'));
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(!mod.classList.contains('is-dragging'), 'Esc 清理拖拽态');
    assert.equal(mod.style.transform, '');

    view.openSettings();
    view.destroy();
    assert.equal(activeDoc.size, 0, `destroy 后 document 监听全部成对移除（剩余 ${activeDoc.size}）`);
  } finally {
    try { view.destroy(); } catch { /* ignore */ }
    dom.window.close();
  }
});

test('page-view：拖拽落点后紧跟的合成 click 被拦截一次，随后点击与未拖拽点击正常生效', (t) => {
  const { dom, doc } = mountView(t);
  doc.querySelector('.kcm-uc-layout-toggle').click();
  stubGridRects(doc);
  const mod = doc.querySelector('.kcm-uc-module[data-module-id="statInput"]');
  const badge = mod.querySelector('.kcm-uc-module-badge');

  mod.dispatchEvent(pointerEv(dom.window, 'pointerdown', 300, 520));
  doc.dispatchEvent(pointerEv(dom.window, 'pointermove', 300, 10));
  assert.ok(mod.classList.contains('is-dragging'));
  doc.dispatchEvent(pointerEv(dom.window, 'pointerup', 300, 10));
  assert.ok(!mod.classList.contains('is-dragging'));

  badge.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(Boolean(mod.querySelector('.kcm-uc-module-menu:not([hidden])')), false, '拖拽落点后紧跟的合成 click 不打开菜单');

  badge.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(Boolean(mod.querySelector('.kcm-uc-module-menu:not([hidden])')), true, '后续真实点击正常打开菜单');

  doc.querySelector('.kcm-uc-layout-toggle').click();
  doc.querySelector('.kcm-uc-layout-toggle').click();
  mod.dispatchEvent(pointerEv(dom.window, 'pointerdown', 300, 520));
  mod.dispatchEvent(pointerEv(dom.window, 'pointerup', 300, 520));
  badge.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(Boolean(mod.querySelector('.kcm-uc-module-menu:not([hidden])')), true, '未超过阈值的普通点击不被吞');
});

test('page-view：非左键与 isPrimary=false 的 pointerdown 不触发拖拽，多次 update 不叠加按钮监听', (t) => {
  let refreshCount = 0;
  const { dom, doc, view } = mountView(t, { callbacks: { onRefreshQuota: () => { refreshCount += 1; } } });
  for (let i = 0; i < 5; i += 1) view.update(makeModel());
  doc.querySelector('.kcm-uc-quota-refresh').click();
  assert.equal(refreshCount, 1, '连续 update 后点一次刷新只回调一次');

  doc.querySelector('.kcm-uc-layout-toggle').click();
  const mod = doc.querySelector('.kcm-uc-module[data-module-id="statTotal"]');
  const rightDown = pointerEv(dom.window, 'pointerdown', 50, 420, { pointerId: 21 });
  Object.defineProperty(rightDown, 'button', { value: 2 });
  mod.dispatchEvent(rightDown);
  doc.dispatchEvent(pointerEv(dom.window, 'pointermove', 200, 420, { pointerId: 21 }));
  assert.ok(!mod.classList.contains('is-dragging'), '右键不进入拖拽');

  mod.dispatchEvent(pointerEv(dom.window, 'pointerdown', 50, 420, { pointerId: 22, isPrimary: false }));
  doc.dispatchEvent(pointerEv(dom.window, 'pointermove', 200, 420, { pointerId: 22 }));
  assert.ok(!mod.classList.contains('is-dragging'), '非主指针不进入拖拽');
});

test('page-view：设置弹窗重开后忽略上一次缓存探针启动 Promise 的迟到失败', async () => {
  let rejectOrResolve;
  let resolvePromise;
  const deferred = new Promise((resolve) => { resolvePromise = resolve; });
  rejectOrResolve = resolvePromise;
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', { url: 'https://example.test/' });
  const view = createUsageDashboardView({
    doc: dom.window.document,
    callbacks: {
      getCacheProbeState: () => ({ models: [{ model: 'DeepSeek/deepseek-flash', label: 'Flash' }], jobs: {}, profiles: {} }),
      onStartCacheProbe: () => deferred
    }
  });
  try {
    view.mount(dom.window.document.getElementById('host'));
    view.openSettings();
    dom.window.document.querySelector('.kcm-uc-probe-start-btn').click();
    view.closeSettings();
    view.openSettings();
    rejectOrResolve({ ok: false, error: 'STALE_PROBE_FAILURE_998' });
    await new Promise((r) => setTimeout(r, 15));
    const box = dom.window.document.querySelector('.kcm-uc-cache-probe-box');
    assert.ok(!box.textContent.includes('STALE_PROBE_FAILURE_998'), `重开弹窗不得显示旧探针错误：${box.textContent}`);
  } finally {
    view.destroy();
    dom.window.close();
  }
});

test('CSS 契约：模块滚动避让吸顶控件条、窄容器 header 可收缩、交接卡高度溢出滚动、空 feedback 折叠', () => {
  const modRule = PAGE_STYLES.match(/\.kcm-uc-module\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(modRule, /scroll-margin-top\s*:\s*\d+px/, 'focusQuota scrollIntoView 不被吸顶控件条遮住卡片顶部');

  const headerRight = PAGE_STYLES.match(/\.kcm-uc-header-right\s*\{([^}]*)\}/)?.[1] || '';
  assert.doesNotMatch(headerRight, /flex\s*:\s*none/, '窄容器下 header-right 不应禁止收缩导致横向溢出');
  assert.match(headerRight, /min-width\s*:\s*0/, 'header-right min-width:0');

  const cardRule = WIDGET_STYLES.match(/\.kcm-uc-handoff-card\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(cardRule, /overflow-y\s*:\s*auto/, '短视口交接卡内容在卡片内滚动而非溢出按钮');
  assert.match(WIDGET_STYLES, /\.kcm-uc-inline-feedback:empty\s*\{\s*display\s*:\s*none/);
});

test('red-line 静态守卫：owns 源码无 innerHTML/insertAdjacentHTML/凭据拼接', () => {
  for (const rel of ['page-view.js', 'page-styles.js', 'layout-config.js', 'messages.js', 'widget-styles.js']) {
    const src = fs.readFileSync(new URL(`../src/usage-center/${rel}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /innerHTML\s*=|insertAdjacentHTML|Authorization\s*:|api_key\s*:|fetch\([^)]*config\.toml/, rel);
  }
});
