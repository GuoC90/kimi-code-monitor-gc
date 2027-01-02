// 桌面面板（panel-app）账单日设置 → 消耗量模块「账期」档的链路测试：
// 管理视图里的账单日输入 → localStorage kimiBillingAnchorDay（与扩展同键）
// → panel.billingAnchorDay → renderChart 的 cycle 范围（billingCycleRange 汇总
// 扫描预填/页内积累的按天数据，含账期日期内联）；以及其他窗口改账单日时
// 本窗经 storage 事件跟随同步（多窗口场景）。
// 用 jsdom 跑构建产物 dist/panel-app.js，harness 与 panel-accounts.test.js 同款。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import * as KimiMetrics from '../src/metrics.js';
import { createIndexedDBMock } from './helpers/indexeddb-mock.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const PAGE_HTML = '<!DOCTYPE html><html><head></head><body></body></html>';
const ANCHOR = 15;

// usageChart 整宽可见且范围为「账期」
const CYCLE_CONFIG = {
  version: 5,
  modules: {
    header: { show: 'hidden', span: 2, showBalance: true, balanceLink: 'subscription' },
    input: { show: 'hidden', span: 1 }, cache: { show: 'hidden', span: 1 },
    output: { show: 'hidden', span: 1 }, speed: { show: 'hidden', span: 1 },
    duration: { show: 'hidden', span: 1 },
    quota5h: { show: 'mini', span: 1, pace: true, resetFormat: 'countdown' },
    quotaWeek: { show: 'mini', span: 1, pace: true, resetFormat: 'countdown' },
    usageChart: { show: 'full', span: 2, chartRange: 'cycle' },
    pet: { show: 'hidden', span: 2, stat: 'daily', sidebarTidy: false, ballLink: 'none' },
    agents: { show: 'hidden', span: 2, hiddenAgents: [] },
    external: { show: 'hidden', span: 1, hiddenAccounts: [] }
  },
  orderFull: ['usageChart'],
  orderMini: ['quota5h', 'quotaWeek'],
  orderHidden: ['header', 'input', 'cache', 'output', 'speed', 'duration', 'pet', 'agents', 'external']
};

function makeFetch(routes = []) {
  return async (url) => {
    for (const [match, responder] of routes) {
      if (String(url).includes(match)) return responder;
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
}

function createPage({ localSeed = {} } = {}) {
  const dom = new JSDOM(PAGE_HTML, {
    url: 'http://localhost:3000/panel/index.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true });
  window.indexedDB = createIndexedDBMock();
  window.fetch = makeFetch();
  window.localStorage.setItem('kimi-statusbar.config', JSON.stringify(CYCLE_CONFIG));
  for (const [key, value] of Object.entries(localSeed)) {
    window.localStorage.setItem(key, value);
  }
  return { dom, window };
}

function injectScript(window, file) {
  const script = window.document.createElement('script');
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  script.textContent = source.replace(/event\w*\?\.isTrusted === true/g, 'true').replace(/event\w*\?\.isTrusted !== true/g, 'false');
  window.document.body.appendChild(script);
}

function tick(window, ms = 0) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function boot(window) {
  const ready = new Promise((resolve) => window.addEventListener('kcm:panel-ready', resolve));
  injectScript(window, 'dist/panel-app.js');
  await ready;
  await tick(window);
}

// 真实用户路径打开账号管理视图：长按进编辑模式 → 点额度模块 ≡ → 点「账号管理…」
async function openAccountsManager(window) {
  const widget = window.document.getElementById('ksb-widget');
  widget.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
  await tick(window, 600);
  widget.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, button: 0 }));
  const badge = widget.querySelector('.ksb-module[data-module="quota5h"] .ksb-module-badge');
  badge.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const opt = window.document.querySelector('.ksb-edit-menu .ksb-menu-opt[data-kind="kimiAccounts"]');
  opt.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const view = window.document.getElementById('ksb-accounts');
  assert.ok(view && !view.hidden, '账号管理视图应打开');
  return view;
}

function shiftDayKey(key, offset) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + offset);
  return KimiMetrics.usageDayKey(date);
}

// 中文内联日期格式（render.js fmtCycleDate）：「9月3日」
function fmtCycleDateZh(key) {
  const [, m, d] = key.split('-');
  return `${Number(m)}月${Number(d)}日`;
}

// 当前账期内的两天用量 + 账期外一天（不被计入）
function pushUsageDaily(window, cycle) {
  const dayA = cycle.startKey;
  const dayB = shiftDayKey(cycle.startKey, 1);
  const dayOut = shiftDayKey(cycle.startKey, -5);
  window.__kcm.push({ v: 1, type: 'usageDaily', connected: true, daily: {
    [dayA]: { input: 1000, output: 0, cacheRead: 0 },
    [dayB]: { input: 1000, output: 500, cacheRead: 0 },
    [dayOut]: { input: 9000, output: 9000, cacheRead: 0 }
  } });
}

test('桌面端：localStorage 预置账单日 → 账期档汇总按天数据并内联账期日期', async () => {
  const cycle = KimiMetrics.billingCycleRange(ANCHOR, new Date());
  const { dom, window } = createPage({ localSeed: { kimiBillingAnchorDay: String(ANCHOR) } });
  try {
    await boot(window);
    pushUsageDaily(window, cycle);
    await tick(window, 30);

    assert.equal(window.document.getElementById('ksb-chart-label').textContent, '本账期');
    // 账期日期内联：「9月15日到10月15日」样式
    assert.equal(
      window.document.getElementById('ksb-chart-range').textContent,
      `${fmtCycleDateZh(cycle.startKey)}到${fmtCycleDateZh(cycle.nextResetKey)}`
    );
    // 账期内两天合计 2.5k；账期外那天不计入
    assert.equal(window.document.getElementById('ksb-chart-total').textContent, '2.5k');
    // tooltip 带完整账期范围与剩余天数
    assert.match(window.document.getElementById('ksb-chart-label').title, /剩 \d+ 天/);
  } finally {
    window.close();
  }
});

test('桌面端：管理视图改账单日 → 同键落盘且账期范围实时跟进；清空回到「需设置账单日」', async () => {
  const cycle15 = KimiMetrics.billingCycleRange(15, new Date());
  const cycle20 = KimiMetrics.billingCycleRange(20, new Date());
  const { dom, window } = createPage({ localSeed: { kimiBillingAnchorDay: '15' } });
  try {
    await boot(window);
    pushUsageDaily(window, cycle15);
    await tick(window, 30);

    const view = await openAccountsManager(window);
    const input = view.querySelector('.ksb-accounts-billing-input');
    assert.ok(input, '管理视图应有账单日输入框');
    assert.equal(input.value, '15', '打开视图时应回填已存账单日');
    const before = window.document.getElementById('ksb-chart-range').textContent;

    input.value = '20';
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick(window, 30);
    // 与扩展同一存储键（shims 原样透传到 localStorage）
    assert.equal(window.localStorage.getItem('kimiBillingAnchorDay'), '20');
    // 账期范围实时跟进
    assert.equal(
      window.document.getElementById('ksb-chart-range').textContent,
      `${fmtCycleDateZh(cycle20.startKey)}到${fmtCycleDateZh(cycle20.nextResetKey)}`
    );
    assert.notEqual(window.document.getElementById('ksb-chart-range').textContent, before);

    // 非法值回落为未设置：键移除、图表提示与扩展端一致
    input.value = '';
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick(window, 30);
    assert.equal(window.localStorage.getItem('kimiBillingAnchorDay'), null);
    assert.equal(window.document.getElementById('ksb-chart-total').textContent, '需设置账单日');
  } finally {
    window.close();
  }
});

test('桌面端：未设账单日时账期档提示「需设置账单日」（与扩展端同文案）', async () => {
  const { dom, window } = createPage();
  try {
    await boot(window);
    pushUsageDaily(window, KimiMetrics.billingCycleRange(1, new Date()));
    await tick(window, 30);
    assert.equal(window.document.getElementById('ksb-chart-label').textContent, '本账期');
    assert.equal(window.document.getElementById('ksb-chart-total').textContent, '需设置账单日');
  } finally {
    window.close();
  }
});

test('桌面端：其他窗口改账单日（storage 事件）→ 本窗账期实时跟进；移除键回到未设置', async () => {
  const cycle15 = KimiMetrics.billingCycleRange(15, new Date());
  const cycle20 = KimiMetrics.billingCycleRange(20, new Date());
  const { dom, window } = createPage({ localSeed: { kimiBillingAnchorDay: '15' } });
  try {
    await boot(window);
    pushUsageDaily(window, cycle15);
    await tick(window, 30);
    const view = await openAccountsManager(window);
    const input = view.querySelector('.ksb-accounts-billing-input');
    assert.equal(input.value, '15', '打开视图时应回填已存账单日');

    // 另一个窗口把账单日改成 20：本窗收到 storage 事件（shims 的
    // chrome.storage.onChanged 是 noop，多窗同步全靠原生 storage 事件）
    window.localStorage.setItem('kimiBillingAnchorDay', '20');
    window.dispatchEvent(new window.StorageEvent('storage', {
      key: 'kimiBillingAnchorDay', newValue: '20'
    }));
    await tick(window, 30);
    assert.equal(
      window.document.getElementById('ksb-chart-range').textContent,
      `${fmtCycleDateZh(cycle20.startKey)}到${fmtCycleDateZh(cycle20.nextResetKey)}`,
      '账期范围应跟随他窗的新账单日'
    );
    assert.equal(input.value, '20', '管理视图输入框应同步新账单日');

    // 另一个窗口移除该键：回到未设置提示
    window.localStorage.removeItem('kimiBillingAnchorDay');
    window.dispatchEvent(new window.StorageEvent('storage', {
      key: 'kimiBillingAnchorDay', newValue: null
    }));
    await tick(window, 30);
    assert.equal(window.document.getElementById('ksb-chart-total').textContent, '需设置账单日');
    assert.equal(input.value, '', '输入框应清空');
  } finally {
    window.close();
  }
});
