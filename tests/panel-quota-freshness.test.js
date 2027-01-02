// 桌面端额度行「数据新鲜度」回归测试（v3.5.2.6）：
// - 额度行 tooltip 带数据年龄（fetchedAt 贯通：kap 账号 A 与快照账号 B 都有）
// - 额度窗口到点补拉接线：render.js armQuotaResetRefetch → onQuotaReset →
//   direct.js pollQuotaNow（账号 A；账号 B 的快照刷新由 Node 侧定时任务承担）
// - 宠物视图画廊直达链接 window.open
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PAGE_HTML = '<!DOCTYPE html><html><head></head><body></body></html>';

const VISIBLE_CONFIG = {
  version: 5,
  modules: {
    header: { show: 'full', span: 2, showBalance: true, balanceLink: 'subscription' },
    input: { show: 'full', span: 1 }, cache: { show: 'full', span: 1 },
    output: { show: 'full', span: 1 }, speed: { show: 'full', span: 1 },
    duration: { show: 'full', span: 1 },
    quota5h: { show: 'mini', span: 1, pace: true, resetFormat: 'countdown' },
    quotaWeek: { show: 'mini', span: 1, pace: true, resetFormat: 'countdown' },
    usageChart: { show: 'full', span: 2, chartRange: 'week' },
    pet: { show: 'mini', span: 2, stat: 'daily', sidebarTidy: true, ballLink: 'none' },
    agents: { show: 'full', span: 2, hiddenAgents: [] },
    external: { show: 'full', span: 1, hiddenAccounts: [] }
  },
  orderFull: ['header', 'input', 'cache', 'output', 'speed', 'duration', 'usageChart', 'agents', 'external'],
  orderMini: ['pet', 'quota5h', 'quotaWeek'],
  orderHidden: []
};

function createPage() {
  const dom = new JSDOM(PAGE_HTML, {
    url: 'http://localhost:3000/panel/index.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  const opened = [];
  window.open = (url) => { opened.push(url); return null; };
  window.localStorage.setItem('kimi-statusbar.config', JSON.stringify(VISIBLE_CONFIG));
  return { dom, window, opened };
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

test('额度行 tooltip 带数据年龄（账号 A 经 kap、账号 B 经快照，均有 fetchedAt）', async () => {
  const { dom, window } = createPage();
  try {
    await boot(window);
    window.__kcm.push({ v: 1, type: 'quota', quota: {
      limit5h: { usedRatio: 0.3, resetAt: new Date(Date.now() + 2.5 * 3600e3).toISOString() },
      limit7d: { usedRatio: 0.5, resetAt: new Date(Date.now() + 4 * 86400e3).toISOString() }
    } });
    window.__kcm.push({ v: 1, type: 'quotaAccounts', accounts: [{
      id: 'kimi-b1', label: '副', needsReauth: false,
      pct5h: 40, reset5hMs: Date.now() + 2 * 3600e3,
      pctWeek: 25, resetWeekMs: Date.now() + 3 * 86400e3,
      wallet: null, fetchedAt: Date.now()
    }] });
    await tick(window, 30);
    const rows = [...window.document.querySelectorAll('#ksb-5h-rows .ksb-quota-row')];
    assert.equal(rows.length, 2, '主/副两行');
    for (const row of rows) {
      assert.match(row.title, /刚刚更新|分钟前更新/, `行 tooltip 应带数据年龄：${row.title}`);
    }
  } finally {
    window.close();
  }
});

test('onQuotaReset 接线：到点补拉 direct.js 的 kap 轮询（源码守卫）', () => {
  const panelAppSource = fs.readFileSync(path.join(ROOT, 'src', 'panel-app.js'), 'utf8');
  const directSource = fs.readFileSync(path.join(ROOT, 'src', 'panel-app', 'direct.js'), 'utf8');
  const renderSource = fs.readFileSync(path.join(ROOT, 'src', 'content', 'render.js'), 'utf8');
  assert.match(panelAppSource, /onQuotaReset:\s*\(\)\s*=>\s*pollQuotaNow\(\)/);
  assert.match(directSource, /export function pollQuotaNow/);
  assert.match(renderSource, /hooks\.onQuotaReset\?\.\(\)/);
});

test('宠物视图画廊直达链接：点击 window.open 对应画廊', async () => {
  const { dom, window, opened } = createPage();
  try {
    await boot(window);
    const widget = window.document.getElementById('ksb-widget');
    widget.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    await tick(window, 600);
    widget.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, button: 0 }));
    const badge = widget.querySelector('.ksb-module[data-module="pet"] .ksb-module-badge');
    assert.ok(badge, '宠物模块应有 ≡ 角标');
    badge.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    const opt = window.document.querySelector('.ksb-edit-menu .ksb-menu-opt[data-kind="panelPets"]');
    assert.ok(opt, '宠物模块菜单应有「面板宠物…」入口');
    opt.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    const view = window.document.getElementById('ksb-pets');
    assert.ok(view && !view.hidden, '宠物视图应打开');
    view.querySelector('[data-act="gallery-codexpet"]')
      .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    view.querySelector('[data-act="gallery-petdex"]')
      .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.deepEqual(opened, ['https://codexpet.top/zh', 'https://petdex.dev']);
    // 视图里的异步重绘（素材库读取等）先落地再关窗，避免测试结束后仍有异步活动
    await tick(window, 100);
  } finally {
    window.close();
  }
});
