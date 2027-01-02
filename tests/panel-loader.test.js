// 补丁 loader.js 测试（jsdom 内联执行）：
// - rive.js 加载失败（onerror）也要照样注入 panel-app.js（宠物位有缺席兜底）；
// - kimi_origin URL 参数只接受 http(s)://127.0.0.1:<port> 白名单（与 direct.js 同款）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const LOADER_JS = fs.readFileSync(path.join(ROOT, 'src/panel-app/patch/loader.js'), 'utf8');

// boot() 需要 aside.side > .col 挂载点
const PAGE_HTML = '<!DOCTYPE html><html><head></head><body>'
  + '<aside class="side"><div class="col"><div class="side-footer"></div></div></aside>'
  + '</body></html>';

function createLoaderPage(url) {
  const dom = new JSDOM(PAGE_HTML, { url, runScripts: 'dangerously' });
  const { window } = dom;
  window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ plugin: 'kcm-usage', registered: false, enabled: true }) });
  const script = window.document.createElement('script');
  script.textContent = LOADER_JS;
  window.document.body.appendChild(script);
  return { dom, window };
}

function riveScript(window) {
  return [...window.document.head.querySelectorAll('script')]
    .find((s) => s.src.includes('/kcm/rive/rive.js'));
}

function panelAppScript(window) {
  return [...window.document.head.querySelectorAll('script')]
    .find((s) => s.src.includes('/kcm/panel-app.js'));
}

test('loader：rive.js 加载失败（error）照样注入 panel-app.js', async () => {
  const { window } = createLoaderPage('http://localhost:3000/');
  try {
    await new Promise((r) => window.setTimeout(r, 10));
    const rive = riveScript(window);
    assert.ok(rive, 'rive.js 脚本应已注入');
    assert.ok(!panelAppScript(window), 'error 前 panel-app.js 尚未注入');
    rive.dispatchEvent(new window.Event('error'));
    assert.ok(panelAppScript(window), 'rive 加载失败也应注入 panel-app.js（宠物缺席有兜底）');
    // onload 再触发（防御重复注入）
    rive.dispatchEvent(new window.Event('load'));
    assert.equal(
      [...window.document.head.querySelectorAll('script')]
        .filter((s) => s.src.includes('/kcm/panel-app.js')).length,
      1,
      'panel-app.js 不得重复注入'
    );
  } finally {
    window.close();
  }
});

test('loader：rive.js 正常加载（load）后注入 panel-app.js', async () => {
  const { window } = createLoaderPage('http://localhost:3000/');
  try {
    await new Promise((r) => window.setTimeout(r, 10));
    riveScript(window).dispatchEvent(new window.Event('load'));
    assert.ok(panelAppScript(window), 'rive 加载成功后应注入 panel-app.js');
  } finally {
    window.close();
  }
});

test('loader：kimi_origin 白名单——只接受本机回环地址', () => {
  const evil = createLoaderPage('http://localhost:3000/?kimi_origin=' + encodeURIComponent('http://evil.example.com:9'));
  try {
    assert.equal(evil.window.__kcmKapOrigin, '', '第三方 origin 不得采纳');
    assert.equal(evil.window.localStorage.getItem('kcm.kapOrigin'), null, '第三方 origin 不得落缓存');
  } finally {
    evil.window.close();
  }

  const good = createLoaderPage('http://localhost:3000/?kimi_origin=' + encodeURIComponent('http://127.0.0.1:56189'));
  try {
    assert.equal(good.window.__kcmKapOrigin, 'http://127.0.0.1:56189', '回环 origin 应采纳');
    assert.equal(good.window.localStorage.getItem('kcm.kapOrigin'), 'http://127.0.0.1:56189');
  } finally {
    good.window.close();
  }
});

test("loader：quota-accounts 快照透传 accounts 与 oauthAccounts，窗口 focus 节流补拉", async () => {
  const dom = new JSDOM(PAGE_HTML, { url: "http://localhost:3000/", runScripts: "dangerously", pretendToBeVisual: true });
  const { window } = dom;
  try {
    const pushed = [];
    window.__kcm = { push: (m) => pushed.push(m) };
    window.eval(LOADER_JS);
    window.dispatchEvent(new window.Event("kcm:panel-ready"));
    const accountScripts = () => [...window.document.head.querySelectorAll("script")].filter((s) => s.src.includes("/kcm/quota-accounts.js"));
    await new Promise((r) => window.setTimeout(r, 5));
    const first = accountScripts();
    assert.ok(first.length >= 1, "panel-ready 后应拉取额度快照");
    window.__kcmQuotaAccounts = {
      accounts: [{ id: "provider:K", label: "K", pct5h: 10 }],
      oauthAccounts: [{ id: "oauth-1", label: "副", pct5h: 20 }]
    };
    for (const s of first) s.dispatchEvent(new window.Event("load"));
    assert.equal(accountScripts().length, 0, "所有在途快照脚本加载后移除");
    const msg = pushed.filter((m) => m.type === "quotaAccounts").pop();
    assert.ok(msg, "收到 quotaAccounts 消息");
    assert.equal(msg.accounts[0].label, "K");
    assert.equal(msg.oauthAccounts[0].label, "副");

    // 紧接上次 push 立即 focus：5s 节流内不应再注入新 script
    window.dispatchEvent(new window.Event("focus"));
    await new Promise((r) => window.setTimeout(r, 5));
    assert.equal(accountScripts().length, 0, "5s 节流窗口内的 focus 不重复拉脚本");
  } finally {
    window.close();
  }
});

test('loader：10s 定时轮询无需 focus 即可把 provider 行增删推给面板', async () => {
  const dom = new JSDOM(PAGE_HTML, { url: 'http://localhost:3000/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  try {
    let fakeNow = 1_000_000;
    window.Date.now = () => fakeNow;
    const timers = new Map();
    let seq = 1;
    window.setTimeout = (fn, ms = 0) => { const id = seq++; timers.set(id, { fn, at: fakeNow + Number(ms) }); return id; };
    window.clearTimeout = (id) => { timers.delete(id); };
    const advance = async (ms) => {
      fakeNow += ms;
      for (let guard = 0; guard < 50; guard += 1) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= fakeNow).sort((a, b) => a[1].at - b[1].at);
        if (!due.length) break;
        for (const [id, t] of due) { if (timers.has(id)) { timers.delete(id); t.fn(); } }
      }
      await Promise.resolve();
    };

    const pushed = [];
    window.__kcm = { push: (m) => pushed.push(m) };
    window.eval(LOADER_JS);
    const accountScripts = () => [...window.document.head.querySelectorAll('script')].filter((s) => s.src.includes('/kcm/quota-accounts.js'));
    const loadAll = (payload) => {
      window.__kcmQuotaAccounts = payload;
      for (const s of accountScripts()) s.dispatchEvent(new window.Event('load'));
    };
    window.dispatchEvent(new window.Event('kcm:panel-ready'));
    loadAll({ accounts: [], oauthAccounts: [] });
    assert.equal(accountScripts().length, 0);

    // 10s 到点自动拉取（无 focus、无 panel-ready）
    await advance(10_000);
    assert.ok(accountScripts().length >= 1, '10s 定时器触发快照重拉');
    loadAll({ accounts: [{ id: 'provider:New', label: 'NewCh', pct5h: 5 }], oauthAccounts: [] });
    assert.equal(pushed.filter((m) => m.type === 'quotaAccounts').pop().accounts[0].label, 'NewCh');

    // 再过 10s 自动拉取删除
    await advance(10_000);
    assert.ok(accountScripts().length >= 1, '下一轮 10s 定时器再次触发');
    loadAll({ accounts: [], oauthAccounts: [] });
    assert.equal(pushed.filter((m) => m.type === 'quotaAccounts').pop().accounts.length, 0);
  } finally {
    window.close();
  }
});
