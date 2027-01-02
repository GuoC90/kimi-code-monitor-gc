import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { createChannelQuota } from '../src/panel-app/quota-channels.js';
import {
  QUOTA_LABEL_ALIASES_KEY,
  readQuotaLabelAliases,
  writeQuotaLabelAlias,
  quotaRowLabelWithAlias
} from '../src/panel-app/quota-labels.js';

function makeMemoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _dump: () => Object.fromEntries(map.entries())
  };
}

test('quota-labels：读写、trim、空值删键恢复默认与非法 JSON 容错', () => {
  const storage = makeMemoryStorage({ broken: '{bad' });
  assert.deepEqual(readQuotaLabelAliases(storage), {});

  let map = writeQuotaLabelAlias(storage, 'provider:KFC', '  小号  ');
  assert.deepEqual(map, { 'provider:KFC': '小号' });
  assert.equal(JSON.parse(storage.getItem(QUOTA_LABEL_ALIASES_KEY))['provider:KFC'], '小号');
  assert.equal(quotaRowLabelWithAlias('provider:KFC', 'Kimi For Coding', map), '小号');
  assert.equal(quotaRowLabelWithAlias('kimi-current', '主', map), '主');

  map = writeQuotaLabelAlias(storage, 'provider:KFC', '   ');
  assert.deepEqual(map, {}, '空白别名删除键恢复默认');
  assert.equal(quotaRowLabelWithAlias('provider:KFC', 'Kimi For Coding', map), 'Kimi For Coding');

  storage.setItem(QUOTA_LABEL_ALIASES_KEY, '{bad json');
  assert.deepEqual(readQuotaLabelAliases(storage), {}, '损坏 JSON 不抛错回落空映射');
  storage.setItem(QUOTA_LABEL_ALIASES_KEY, JSON.stringify({ a: 123, b: '  ', c: ' 有效 ' }));
  assert.deepEqual(readQuotaLabelAliases(storage), { c: '有效' }, '非字符串与空白值被过滤');
});

test('quota-labels：拒绝原型污染键、超长截断到 24 字、storage 写失败不崩溃', () => {
  const storage = makeMemoryStorage();
  let map = writeQuotaLabelAlias(storage, '__proto__', 'evil');
  assert.deepEqual(map, {});
  map = writeQuotaLabelAlias(storage, 'constructor', 'evil');
  assert.deepEqual(map, {});
  map = writeQuotaLabelAlias(storage, 'provider:x', 'a'.repeat(40));
  assert.equal(map['provider:x'].length, 24, '别名截断到 24 字');

  const throwingStorage = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('denied'); }
  };
  assert.deepEqual(readQuotaLabelAliases(throwingStorage), {});
  assert.doesNotThrow(() => writeQuotaLabelAlias(throwingStorage, 'provider:x', '小号'));

  const polluted = JSON.parse('{"__proto__":"bad"}');
  assert.equal(quotaRowLabelWithAlias('toString', '原标签', { toString: 'orig' }), 'orig', '普通同名键可正常查');
  assert.equal(quotaRowLabelWithAlias('__proto__', '原标签', polluted), '原标签', '原型链上的值不算别名');
});

test('createChannelQuota：按 row.id 应用显示别名并暴露 getLabelTargets', () => {
  const rowsByPrefix = {};
  let aliasStore = { 'provider:KFC': '小号' };
  const panel = {
    lastQuotaPct: { '5h': 20, week: 30, month: 60 },
    quotaResetAt: { '5h': 100, week: 200, month: 300 },
    quotaFetchedAt: Date.now(),
    lastWallet: null
  };
  const domain = createChannelQuota({
    panel,
    t: (s) => s,
    getLabelAliases: () => aliasStore,
    renderQuotaAccounts: (prefix, rows) => { rowsByPrefix[prefix] = rows; },
    updateBalanceAccounts: () => {},
    updateBalance: () => {}
  });
  domain.push({
    accounts: [{
      id: 'provider:KFC', label: 'Kimi For Coding',
      pct5h: 10, reset5hMs: 101, pctWeek: 20, resetWeekMs: 102, pctMonth: 30, resetMonthMs: 103,
      needsReauth: false, fetchedAt: Date.now()
    }]
  });
  assert.equal(rowsByPrefix['5h'][0].label, '主');
  assert.equal(rowsByPrefix['5h'][1].label, '小号', '5h 行标签用别名');
  assert.equal(rowsByPrefix.month[1].label, '小号', 'month 行标签同步用别名');

  const targets = domain.getLabelTargets();
  assert.deepEqual(targets.map((x) => x.id), ['kimi-current', 'provider:KFC']);
  assert.equal(targets[0].defaultLabel, '主');
  assert.equal(targets[1].defaultLabel, 'Kimi For Coding');
  assert.equal(targets[1].alias, '小号');

  aliasStore = {};
  domain.renderCombined();
  assert.equal(rowsByPrefix['5h'][1].label, 'Kimi For Coding', '清除别名后恢复默认渠道名');
});

function installDom() {
  const html = '<!doctype html><html><head></head><body><aside class="side"><div class="col"><div class="sidebar-actions"><button class="btn-new-chat">新建会话</button></div><div id="ksb-host"></div><div class="side-footer"></div></div></aside></body></html>';
  const dom = new JSDOM(html, { url: 'http://localhost/sessions/session_ring', pretendToBeVisual: true });
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: dom.window.localStorage, configurable: true, writable: true });
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 16);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.chrome = {
    storage: { local: { get: async () => ({}), set: async () => {} } },
    runtime: { sendMessage: async () => ({}), getURL: (p) => `http://localhost/${p}` }
  };
}

test('圆环行 DOM：桌面 standalone 左环右字替换横条，非 standalone 保留原横条', async (t) => {
  installDom();
  const metricsMod = await import('../src/metrics.js');
  const ws = await import('../src/content/widget-structure.js');
  const renderMod = await import('../src/content/render.js');
  const panelMod = await import('../src/content/panel-state.js');
  const panel = panelMod.panel;

  panel.standaloneMode = true;
  ws.initWidgetStructure({
    isDisposed: () => false,
    manualRefresh() {}, beginOAuth() {}, fetchQuota() {}, fetchExternalProviders() {},
    openUsageCenter: null
  });
  ws.mountWidget(document.getElementById('ksb-host'));
  ws.applyWidgetConfig(metricsMod.normalizeWidgetConfig({
    version: 8,
    modules: {
      quota5h: { show: 'full', span: 1 },
      quotaMonth: { show: 'full', span: 1 }
    },
    orderFull: ['quota5h', 'quotaMonth'],
    orderMini: [],
    orderHidden: []
  }), { persist: false });
  t.after(() => {
    panel.standaloneMode = false;
    renderMod.renderQuotaAccounts('5h', []);
    document.getElementById('ksb-widget')?.remove();
  });

  const now = new Date('2026-12-26T12:00:00+08:00').getTime();
  t.mock.method(Date, 'now', () => now);
  renderMod.renderQuotaAccounts('5h', [
    { id: 'kimi-current', label: '主', pct: 41, resetMs: now + 2.5 * 3_600_000 },
    { id: 'provider:KFC', label: 'Kimi For Coding', pct: 85, resetMs: now + 3.5 * 3_600_000 }
  ]);

  const rows = [...document.querySelectorAll('#ksb-5h-rows > .ksb-quota-row')];
  assert.equal(rows.length, 2);
  for (const row of rows) assert.ok(row.classList.contains('ksb-quota-ring-row'), '桌面多账号行带圆环行类');

  assert.equal(rows[0].querySelector('.ksb-progress'), null, '圆环行不再渲染线性进度条');
  const arc0 = rows[0].querySelector('circle.ksb-quota-ring-arc');
  assert.ok(arc0, '圆环有弧线 circle');
  assert.equal(arc0.getAttribute('pathLength'), '100');
  assert.equal(arc0.getAttribute('stroke-dasharray'), '41 100');
  assert.ok(arc0.classList.contains('ksb-low'), '41% 弧为低占用绿');
  assert.ok(rows[0].querySelector('circle.ksb-quota-ring-track'), '圆环有轨道 circle');
  assert.ok(rows[0].querySelector('circle.ksb-quota-pace-dot'), '可计算匀速时有圆环外圈刻度点');

  const pct0 = rows[0].querySelector('.ksb-quota-pct');
  assert.equal(pct0.textContent, '41%', '环心百分比仍由 .ksb-quota-pct 承载');
  assert.ok(pct0.closest('.ksb-quota-ring'), '百分比元素位于圆环内居中位置');
  assert.ok(!pct0.classList.contains('ksb-high'));

  const label0 = rows[0].querySelector('.ksb-quota-row-meta > .ksb-quota-row-label');
  assert.ok(label0, '右侧元信息第一行是账号标签');
  assert.equal(label0.textContent, '主');
  assert.ok(rows[0].querySelector('.ksb-quota-row-meta .ksb-quota-row-sub .ksb-reset'), '右侧第二行是重置倒计时');
  assert.match(rows[0].title, /^主 · 2小时30分钟后重置（\d{2}-\d{2} \d{2}:\d{2}）$/, '悬停含完整标签与精确到分钟的倒计时和重置时刻');
  assert.equal(rows[0].querySelector('.ksb-reset-full').textContent, '2h30m', 'full 倒计时文本保留分钟');
  assert.equal(rows[0].querySelector('.ksb-reset-short').textContent, '2h', 'short 槽位供极窄降级保留');

  const arc1 = rows[1].querySelector('circle.ksb-quota-ring-arc');
  assert.equal(arc1.getAttribute('stroke-dasharray'), '85 100');
  assert.ok(arc1.classList.contains('ksb-high'), '85% 弧为高危红');
  assert.ok(rows[1].querySelector('.ksb-quota-pct').classList.contains('ksb-high'), '高危行环心数字带告警类');
  assert.ok(rows[1].title.includes('Kimi For Coding'), '长标签截断时悬停含完整标签');

  panel.standaloneMode = false;
  renderMod.renderQuotaAccounts('5h', [
    { id: 'a', label: '基线A', pct: 30, resetMs: now + 3_600_000 },
    { id: 'b', label: '基线B', pct: 40, resetMs: now + 3_600_000 }
  ]);
  const baseRow = document.querySelector('#ksb-5h-rows > .ksb-quota-row');
  assert.ok(!baseRow.classList.contains('ksb-quota-ring-row'), '非 standalone 不加圆环类');
  assert.ok(baseRow.querySelector('.ksb-progress .ksb-progress-fill'), '非 standalone 保留原线性进度条');
});

test('圆环 CSS：新样式集中在 .ksb-standalone 圆环作用域，数字默认主色仅高危变色，基线规则不动', () => {
  const css = fs.readFileSync(new URL('../content.css', import.meta.url), 'utf8');
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-row \{[^}]*display:\s*flex;[^}]*align-items:\s*center;/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring \{[^}]*width:\s*32px;[^}]*height:\s*32px;/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-track \{[^}]*fill:\s*none;/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-arc \{[^}]*fill:\s*none;/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-arc\.ksb-low \{[^}]*stroke:\s*var\(--ksb-green\)/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-arc\.ksb-mid \{[^}]*stroke:\s*var\(--ksb-orange\)/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-arc\.ksb-high \{[^}]*stroke:\s*var\(--ksb-danger\)/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-pct \{[^}]*color:\s*var\(--color-text/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-pct\.ksb-mid \{[^}]*color:\s*var\(--color-text/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-pct\.ksb-high \{[^}]*color:\s*var\(--ksb-danger\)/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-row-meta \{[^}]*flex-direction:\s*column/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-row \.ksb-quota-row-label \{[^}]*text-overflow:\s*ellipsis;/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-row \.ksb-reset-full \{[^}]*display:\s*inline;/);
  assert.match(css, /\.ksb-standalone \.ksb-quota-ring-row \.ksb-reset-short \{[^}]*display:\s*none;/);
  const shortOverrideIdx = css.indexOf('.ksb-standalone .ksb-quota-ring-row .ksb-reset-full');
  const narrowSwitchIdx = css.indexOf('@container ksb-quota (max-width: 150px)');
  assert.ok(narrowSwitchIdx > 0 && shortOverrideIdx > narrowSwitchIdx, '圆环行分钟倒计时覆盖规则在 150px 短格式断点之后生效');
  assert.match(css, /^\.ksb-quota-row \.ksb-progress\s*\{[^}]*flex-shrink:\s*0/m, '非圆环基线进度条规则保留');
});
