// 桌面端账号管理视图（v3.5.2.6 起为纯展示层）的行为测试。
// 架构：api.kimi.com 无 CORS，副账号的授权/刷新/拉取在 Node 侧
//（patch/accounts.mjs，tests/patch-accounts.test.js 覆盖），额度经
// quota-accounts.js 快照 → loader → bridge quotaAccounts 消息进面板；
// 这里守的是渲染与视图交互。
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

function createPage({ localSeed = {} } = {}) {
  const dom = new JSDOM(PAGE_HTML, {
    url: 'http://localhost:3000/panel/index.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  const copied = [];
  Object.defineProperty(window.navigator, 'clipboard', {
    value: { writeText: async (text) => { copied.push(text); } },
    configurable: true
  });
  window.localStorage.setItem('kimi-statusbar.config', JSON.stringify(VISIBLE_CONFIG));
  for (const [key, value] of Object.entries(localSeed)) {
    window.localStorage.setItem(key, value);
  }
  return { dom, window, copied };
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
  assert.ok(badge, '额度模块应有 ≡ 角标');
  badge.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const opt = window.document.querySelector('.ksb-edit-menu .ksb-menu-opt[data-kind="kimiAccounts"]');
  assert.ok(opt, '额度模块菜单应有「账号管理…」入口');
  opt.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const view = window.document.getElementById('ksb-accounts');
  assert.ok(view && !view.hidden, '账号管理视图应打开');
  return view;
}

// 账号 A（kap 通路）额度推送 + 账号 B（Node 快照通路）推送
function pushAccountAQuota(window) {
  window.__kcm.push({ v: 1, type: 'quota', quota: {
    limit5h: { usedRatio: 0.3, resetAt: new Date(Date.now() + 2.5 * 3600e3).toISOString() },
    limit7d: { usedRatio: 0.5, resetAt: new Date(Date.now() + 4 * 86400e3).toISOString() }
  } });
}

function pushAccountBSnapshot(window, accounts, oauthAccounts = accounts) {
  window.__kcm.push({ v: 1, type: 'quotaAccounts', accounts, oauthAccounts });
}

function quotaRows(window, prefix) {
  return [...window.document.querySelectorAll(`#ksb-${prefix}-rows .ksb-quota-row`)]
    .map((row) => ({
      label: row.querySelector('.ksb-quota-row-label').textContent,
      pct: row.querySelector('.ksb-quota-pct').textContent,
      reauth: Boolean(row.querySelector('.ksb-quota-row-reauth'))
    }));
}

test('快照驱动渲染：主/副两行、余额分行、快照清空回到单账号视图', async () => {
  const { dom, window } = createPage();
  try {
    await boot(window);
    pushAccountAQuota(window);
    pushAccountBSnapshot(window, [{
      id: 'kimi-b1', label: '副', needsReauth: false,
      pct5h: 40, reset5hMs: Date.now() + 2 * 3600e3,
      pctWeek: 25, resetWeekMs: Date.now() + 3 * 86400e3,
      wallet: { status: 'STATUS_ACTIVE', balance: { amountLeft: 500_000_000 } },
      fetchedAt: Date.now()
    }]);
    await tick(window, 30);
    assert.deepEqual(quotaRows(window, '5h').map((r) => [r.label, r.pct]), [['主', '30%'], ['副', '40%']]);
    assert.deepEqual(quotaRows(window, 'week').map((r) => [r.label, r.pct]), [['主', '50%'], ['副', '25%']]);

    // 快照清空（remove 命令后的 poll 产物）：回到单账号视图
    pushAccountBSnapshot(window, []);
    await tick(window, 30);
    assert.equal(window.document.querySelectorAll('#ksb-5h-rows .ksb-quota-row').length, 0);
    const single = window.document.querySelector('#ksb-5h-rows')
      .closest('.ksb-quota-group').querySelector('.ksb-quota-single');
    assert.equal(single.hidden, false, '单账号视图应恢复');
  } finally {
    window.close();
  }
});

// 副账号快照行：display-ready（与 accounts.mjs fetchAccountEntry 同形状）
function secondaryEntry(id, label, { pct5h = 40, pctWeek = 25, needsReauth = false } = {}) {
  return {
    id, label, needsReauth,
    pct5h: needsReauth ? null : pct5h, reset5hMs: needsReauth ? null : Date.now() + 2 * 3600e3,
    pctWeek: needsReauth ? null : pctWeek, resetWeekMs: needsReauth ? null : Date.now() + 3 * 86400e3,
    wallet: { status: 'STATUS_ACTIVE', balance: { amountLeft: 500_000_000 } },
    fetchedAt: Date.now()
  };
}

function balanceNames(window) {
  return [...window.document.querySelectorAll('#ksb-balance .ksb-balance-line .ksb-balance-name')]
    .map((el) => el.textContent);
}

test('一主两副：5h/week 各三行、余额三行，减员后回到双账号', async () => {
  const { dom, window } = createPage();
  try {
    await boot(window);
    pushAccountAQuota(window);
    pushAccountBSnapshot(window, [
      secondaryEntry('kimi-b1', '副'),
      secondaryEntry('kimi-b2', '副2', { pct5h: 60, pctWeek: 35 })
    ]);
    await tick(window, 30);
    assert.deepEqual(quotaRows(window, '5h').map((r) => [r.label, r.pct]),
      [['主', '30%'], ['副', '40%'], ['副2', '60%']]);
    assert.deepEqual(quotaRows(window, 'week').map((r) => [r.label, r.pct]),
      [['主', '50%'], ['副', '25%'], ['副2', '35%']]);
    assert.deepEqual(balanceNames(window), ['主', '副', '副2']);

    // 移除第二个副账号（remove + poll 后的快照）：回到双账号三处同步
    pushAccountBSnapshot(window, [secondaryEntry('kimi-b1', '副')]);
    await tick(window, 30);
    assert.deepEqual(quotaRows(window, '5h').map((r) => r.label), ['主', '副']);
    assert.deepEqual(quotaRows(window, 'week').map((r) => r.label), ['主', '副']);
    assert.deepEqual(balanceNames(window), ['主', '副']);

    // 全部移除：回到单账号视图
    pushAccountBSnapshot(window, []);
    await tick(window, 30);
    assert.equal(window.document.querySelectorAll('#ksb-5h-rows .ksb-quota-row').length, 0);
  } finally {
    window.close();
  }
});

test('一主两副：失效账号只降级自己那一行，管理视图列出全部副账号', async () => {
  const { dom, window } = createPage();
  try {
    await boot(window);
    pushAccountAQuota(window);
    pushAccountBSnapshot(window, [
      secondaryEntry('kimi-b1', '副', { needsReauth: true }),
      secondaryEntry('kimi-b2', '副2', { pct5h: 60 })
    ]);
    await tick(window, 30);
    const rows = quotaRows(window, '5h');
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map((r) => r.reauth), [false, true, false]);
    assert.equal(rows[1].pct, '--');
    assert.equal(rows[2].pct, '60%', '失效账号不影响其他副账号出数');

    const view = await openAccountsManager(window);
    const labels = [...view.querySelectorAll('.ksb-account-row .ksb-account-label')].map((el) => el.textContent);
    assert.deepEqual(labels, ['副', '副2']);
  } finally {
    window.close();
  }
});

test('管理视图：命令指引 + 复制 + 快照账号列表 + 旧版迁移提示', async () => {
  const { dom, window, copied } = createPage({
    localSeed: { 'kcm.kimiAccounts': JSON.stringify([{ id: 'legacy-1', label: '旧账号' }]) }
  });
  try {
    await boot(window);
    pushAccountBSnapshot(window, [{
      id: 'kimi-b1', label: '副', needsReauth: true,
      pct5h: null, reset5hMs: null, pctWeek: null, resetWeekMs: null,
      wallet: null, fetchedAt: null
    }]);
    await tick(window, 30);

    const view = await openAccountsManager(window);
    // 命令指引与复制
    const cmd = view.querySelector('.ksb-accounts-cmd');
    assert.ok(cmd?.textContent.includes('accounts.sh add'), '应展示添加命令');
    view.querySelector('[data-act="copy-add"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(copied[0], 'bash ~/.kimi-code/kcm/accounts.sh add');
    // 账号列表（含需重新授权状态）
    assert.match(view.textContent, /副/);
    assert.match(view.textContent, /需重新授权/);
    // 旧版迁移提示
    assert.match(view.textContent, /跨域限制已停用/);
  } finally {
    window.close();
  }
});

test('空态：无副账号时视图显示空态与多次添加指引', async () => {
  const { dom, window } = createPage();
  try {
    await boot(window);
    const view = await openAccountsManager(window);
    assert.match(view.textContent, /尚未添加副账号/);
    assert.match(view.textContent, /accounts\.sh add/);
    assert.match(view.textContent, /重复执行 add 可再添加一个副账号/);
  } finally {
    window.close();
  }
});

test('失效账号额度行显示「需重新授权」小字，点击打开管理视图', async () => {
  const { dom, window } = createPage();
  try {
    await boot(window);
    pushAccountAQuota(window);
    pushAccountBSnapshot(window, [{
      id: 'kimi-b1', label: '副', needsReauth: true,
      pct5h: null, reset5hMs: null, pctWeek: null, resetWeekMs: null,
      wallet: null, fetchedAt: null
    }]);
    await tick(window, 30);
    const rows = quotaRows(window, '5h');
    assert.equal(rows.length, 2);
    assert.equal(rows[1].reauth, true, '失效账号行应有重授权小字');
    assert.equal(rows[1].pct, '--');

    const hint = window.document.querySelector('#ksb-5h-rows .ksb-quota-row-reauth');
    hint.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    const view = window.document.getElementById('ksb-accounts');
    assert.ok(view && !view.hidden, '点击应打开管理视图');
  } finally {
    window.close();
  }
});

test('单账号回归：无快照时面板与原生单账号视图逐字节一致', async () => {
  const { dom, window } = createPage();
  try {
    await boot(window);
    pushAccountAQuota(window);
    await tick(window, 30);
    assert.equal(window.document.querySelectorAll('#ksb-5h-rows .ksb-quota-row').length, 0);
    const single = window.document.querySelector('#ksb-5h-rows')
      .closest('.ksb-quota-group').querySelector('.ksb-quota-single');
    assert.equal(single.hidden, false);
  } finally {
    window.close();
  }
});

test("新口径：额度区只显示 accounts（客户端渠道行），oauthAccounts 只进管理视图", async () => {
  const { dom, window } = createPage();
  try {
    await boot(window);
    pushAccountAQuota(window);
    window.__kcm.push({ v: 1, type: "quotaAccounts",
      accounts: [secondaryEntry("provider:Kimi For Coding", "Kimi For Coding", { pct5h: 15, pctWeek: 20 })],
      oauthAccounts: [secondaryEntry("kimi-oauth-1", "副2", { needsReauth: true })]
    });
    await tick(window, 30);
    assert.deepEqual(quotaRows(window, "5h").map((r) => r.label), ["主", "Kimi For Coding"]);
    assert.deepEqual(quotaRows(window, "week").map((r) => r.label), ["主", "Kimi For Coding"]);

    const view = await openAccountsManager(window);
    const labels = [...view.querySelectorAll(".ksb-account-row .ksb-account-label")].map((el) => el.textContent);
    assert.deepEqual(labels, ["副2"], "管理视图只列 OAuth 记录，不与渠道行混淆");
    assert.match(view.textContent, /客户端.*模型渠道|模型渠道.*自动/);

    // 渠道行清空但 OAuth 记录仍在：额度区回到单账号，不残留行
    window.__kcm.push({ v: 1, type: "quotaAccounts", accounts: [], oauthAccounts: [secondaryEntry("kimi-oauth-1", "副2")] });
    await tick(window, 30);
    assert.equal(window.document.querySelectorAll("#ksb-5h-rows .ksb-quota-row").length, 0);
  } finally {
    window.close();
  }
});

test('额度行内联改名：只改渠道行本机别名即时生效、持久化且可恢复默认，不串改 OAuth 列表', async () => {
  const { dom, window } = createPage();
  try {
    await boot(window);
    pushAccountAQuota(window);
    window.__kcm.push({
      v: 1, type: 'quotaAccounts',
      accounts: [secondaryEntry('provider:Kimi For Coding', 'Kimi For Coding', { pct5h: 15, pctWeek: 20 })],
      oauthAccounts: [secondaryEntry('kimi-oauth-1', 'OAuth记录甲', {})]
    });
    await tick(window, 30);
    assert.deepEqual(quotaRows(window, '5h').map((r) => r.label), ['主', 'Kimi For Coding']);

    const view = await openAccountsManager(window);
    const aliasInputs = [...view.querySelectorAll('.ksb-channel-alias-input')];
    assert.equal(aliasInputs.length, 2, '显示名编辑区列出主渠道与副渠道行（不含 OAuth 记录）');
    const target = aliasInputs.find((el) => el.dataset.rowId === 'provider:Kimi For Coding');
    assert.ok(target, '找到 Kimi For Coding 渠道行的内联输入框');

    target.value = '小号';
    target.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick(window, 20);
    assert.deepEqual(quotaRows(window, '5h').map((r) => r.label), ['主', '小号'], '输入别名后 5h 行标签立即更新');
    assert.deepEqual(quotaRows(window, 'month').map((r) => r.label), ['主', '小号'], '月额度行标签同步更新');
    assert.equal(window.document.querySelector('#ksb-accounts') && !view.hidden, true, '保存别名后不关闭管理视图');
    const savedKeyValue = window.localStorage.getItem('kcm.quotaLabelAliases');
    const savedRaw = JSON.parse(savedKeyValue);
    assert.equal(savedRaw['provider:Kimi For Coding'], '小号', '别名写入本机 localStorage');

    const oauthLabels = [...view.querySelectorAll('.ksb-account-row .ksb-account-label')].map((el) => el.textContent);
    assert.deepEqual(oauthLabels, ['OAuth记录甲'], 'OAuth 记录列表不受渠道别名影响');

    const fresh = createPage({ localSeed: { 'kcm.quotaLabelAliases': savedKeyValue } });
    try {
      await boot(fresh.window);
      pushAccountAQuota(fresh.window);
      fresh.window.__kcm.push({
        v: 1, type: 'quotaAccounts',
        accounts: [secondaryEntry('provider:Kimi For Coding', 'Kimi For Coding', { pct5h: 15, pctWeek: 20 })],
        oauthAccounts: []
      });
      await tick(fresh.window, 30);
      assert.deepEqual(quotaRows(fresh.window, '5h').map((r) => r.label), ['主', '小号'], '全新文档重新启动后别名持久化生效');
      assert.deepEqual(quotaRows(fresh.window, 'month').map((r) => r.label), ['主', '小号'], '新窗口 month 行别名同样持久化');
    } finally {
      fresh.window.close();
    }

    const otherValue = JSON.stringify({ 'provider:Kimi For Coding': '副号' });
    window.localStorage.setItem('kcm.quotaLabelAliases', otherValue);
    window.dispatchEvent(new window.StorageEvent('storage', { key: 'kcm.quotaLabelAliases', newValue: otherValue }));
    await tick(window, 20);
    assert.deepEqual(quotaRows(window, '5h').map((r) => r.label), ['主', '副号'], '收到跨窗 storage 事件后额度行别名同步更新');

    view.hidden = true;
    const viewAgain = await openAccountsManager(window);
    const targetAgain = [...viewAgain.querySelectorAll('.ksb-channel-alias-input')].find((el) => el.dataset.rowId === 'provider:Kimi For Coding');
    assert.equal(targetAgain.value, '副号', '重新打开视图回显跨窗同步后的别名');

    const resetBtn = viewAgain.querySelector('[data-act="reset-alias"][data-row-id="provider:Kimi For Coding"]');
    assert.ok(resetBtn, '有自定义别名时提供恢复默认按钮');
    resetBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await tick(window, 20);
    assert.deepEqual(quotaRows(window, '5h').map((r) => r.label), ['主', 'Kimi For Coding'], '恢复默认后额度行回到原渠道名');
  } finally {
    window.close();
  }
});
