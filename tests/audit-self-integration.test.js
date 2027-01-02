import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountUsageCenterEntry } from '../src/usage-center/entry.js';

const bridgeDom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost/sessions/session_abc-1' });
for (const key of ['window', 'document', 'location', 'navigator', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'localStorage', 'sessionStorage', 'getComputedStyle']) {
  if (!globalThis[key] || key === 'location' || key === 'navigator') {
    try { globalThis[key] = bridgeDom.window[key]; } catch { /* 只读全局跳过 */ }
  }
}
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.chrome = globalThis.chrome || {
  runtime: { getURL: (value) => String(value), onMessage: { addListener() {} }, sendMessage: async () => ({}) },
  storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} }, session: { get: async () => ({}), set: async () => {} } }
};
const { createBridgeFeed } = await import('../src/usage-center/bridge-feed.js');

function createSelfHarness(overrides = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <aside class="side"><div class="col">
      <div class="sidebar-actions">
        <button class="btn-new-chat">新建会话</button>
        <button class="search">搜索</button>
      </div>
      <div class="side-footer"></div>
    </div></aside>
    <main class="main-area"></main>
  </body></html>`, { url: 'http://localhost/sessions/session_a' });
  const { window } = dom;
  const { document } = window;
  document.querySelector('aside.side').getBoundingClientRect = () => ({ right: 248, left: 0, top: 0, bottom: 800, width: 248, height: 800 });

  const calls = { init: 0, widgetsCreate: 0, widgetsDispose: 0, viewMount: 0, startLoop: 0, stopLoop: 0 };
  const state = { loopRunning: false };

  const bridgeFeed = {
    getFocusedSessionId: () => 'session_a',
    getMainModelAlias: () => 'kimi-code/k3.2-flash',
    getSharedQuotaSnapshot: () => ({ kimiRows: [], deepseek: null }),
    subscribe: () => () => {},
    dispose: () => {}
  };

  const controller = {
    init: async () => { calls.init += 1; },
    getActivationAt: () => 1,
    getMaxContextSize: () => 1048576,
    getMainSummaryForSession: () => ({ turns: {}, turnOrder: [], sessionMain: {}, context: {} }),
    getMerged: () => ({ hasData: false }),
    getSnapshot: () => ({ status: 'ready' }),
    getModelKind: () => 'subscription',
    refreshDashboard: async () => ({}),
    refreshActiveSession: async () => {},
    setActiveSession: () => {},
    startDashboardLoop: () => { calls.startLoop += 1; state.loopRunning = true; },
    stopDashboardLoop: () => { calls.stopLoop += 1; state.loopRunning = false; },
    getStats: () => ({ isDashboardLoopRunning: state.loopRunning, isTailLoopRunning: false, activeIntervals: state.loopRunning ? 1 : 0, activeTimers: 0, destroyed: false }),
    destroy: () => {}
  };
  if (overrides.controller) Object.assign(controller, overrides.controller);

  const widgets = {
    update: () => {},
    setSettings: (s) => s,
    getSettings: () => ({}),
    dispose: () => { calls.widgetsDispose += 1; },
    getStats: () => ({ activeTimers: 1, hasObserver: true })
  };
  const view = {
    mount: () => { calls.viewMount += 1; },
    update: () => {},
    destroy: () => {},
    getStats: () => ({ mounted: true })
  };
  const factories = {
    createController: () => controller,
    createWidgets: () => { calls.widgetsCreate += 1; return widgets; },
    createView: (opts) => { factories.viewCallbacks = opts.callbacks; return view; },
    ensurePageStyles: () => {},
    createCacheProbe: () => ({ tick: () => Promise.resolve(), dispose: () => {} }),
    source: {},
    store: { getMeta: async () => null }
  };
  if (overrides.factories) Object.assign(factories, overrides.factories);

  const instance = mountUsageCenterEntry({
    doc: document,
    windowObj: window,
    bridgeFeed,
    factories,
    getLocale: () => 'zh',
    housekeepingMs: 999999
  });
  return { dom, window, document, instance, controller, widgets, view, calls, state, factories };
}

test('entry：初始化瞬时拒绝不永久缓存 depsPromise，重开看板用同一批挂件/controller 重试成功', async (t) => {
  let failOnce = true;
  const h = createSelfHarness({
    controller: {
      init: async () => {
        h.calls.init += 1;
        if (failOnce) { failOnce = false; throw new Error('IDB transient failure'); }
      }
    }
  });
  t.after(() => { try { h.instance.teardown(); } catch {} h.dom.window.close(); });
  await h.instance.ready;

  h.instance.open();
  await h.instance.whenSettled();
  h.instance.close('test');
  h.instance.open();
  await h.instance.whenSettled();

  assert.ok(h.calls.init >= 2, `init 应在失败后重试，实际次数 ${h.calls.init}`);
  assert.equal(h.instance.getStats().viewMounted, true, '重开后 view 应成功挂载');
  assert.equal(h.calls.widgetsCreate, 1, '重试不得重复创建 widgets 实例');
});

test('entry：看板重建索引后按打开态恢复自动循环且 getStats 不自相矛盾（reject 亦恢复）', async (t) => {
  let shouldReject = false;
  const h = createSelfHarness({
    controller: {
      rebuildIndex: async function () {
        h.controller.stopDashboardLoop();
        if (shouldReject) throw new Error('clearAll failed');
      }
    }
  });
  t.after(() => { try { h.instance.teardown(); } catch {} h.dom.window.close(); });
  await h.instance.ready;
  h.instance.open();
  await h.instance.whenSettled();
  assert.equal(h.state.loopRunning, true);

  h.factories.viewCallbacks.onRebuildIndex();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.state.loopRunning, true, '重建索引后看板自动循环必须恢复');
  const stats = h.instance.getStats();
  assert.equal(stats.dashboardLoopRunning, stats.controllerStats.isDashboardLoopRunning, 'getStats 循环标志须与 controller 一致');

  shouldReject = true;
  h.factories.viewCallbacks.onRebuildIndex();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.state.loopRunning, true, '重建索引失败后仍打开看板应恢复自动循环');
  assert.equal(h.instance.getStats().dashboardLoopRunning, h.instance.getStats().controllerStats.isDashboardLoopRunning);
});

test('bridge-feed：主/副额度行 fetchedAt 为未来时间（时钟回拨超阈值）标 stale', () => {
  const now = 1_800_000_000_000;
  const feed = createBridgeFeed({
    panelState: {
      lastQuotaPct: { '5h': 20 },
      quotaResetAt: { '5h': now + 3600_000 },
      monthPct: 30,
      quotaFetchedAt: now + 10 * 60_000
    },
    getSessionIdFn: () => '',
    getSecondaryAccountsFn: () => [{ id: 'provider:A', label: 'A', pct5h: 5, pctMonth: 6, fetchedAt: now + 10 * 60_000, needsReauth: false }],
    subscribeFn: () => () => {},
    getPathname: () => '/',
    getHash: () => '',
    now: () => now,
    storage: null
  });
  const snap = feed.getSharedQuotaSnapshot();
  assert.equal(snap.kimiRows[0].stale, true, '主行未来 fetchedAt 不得视为新鲜');
  assert.equal(snap.kimiRows[1].stale, true, '副行未来 fetchedAt 不得视为新鲜');
  feed.dispose();
});

test('entry：cacheProbe tick 返回的 Promise 被接入拒绝处理（不产生游离 reject）', async (t) => {
  let handlerAttached = false;
  const thenableProbe = {
    tick: () => {
      const p = {
        then: (_onOk, onErr) => { if (typeof onErr === 'function') handlerAttached = true; return Promise.resolve({}); },
        catch: (onErr) => { if (typeof onErr === 'function') handlerAttached = true; return Promise.resolve({}); }
      };
      return p;
    },
    dispose: () => {}
  };
  const h = createSelfHarness({ factories: { createCacheProbe: () => thenableProbe } });
  t.after(() => { try { h.instance.teardown(); } catch {} h.dom.window.close(); });
  await h.instance.ready;
  handlerAttached = false;
  h.instance.housekeepingTick();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(handlerAttached, true, 'tick 返回的 Promise 必须接 .catch 处理');
});

test('release 内核文件锁：活锁拒绝并发、释放后立即可获取、持锁进程被 SIGKILL 后内核自动放锁', async (t) => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { spawn } = await import('node:child_process');
  const { pathToFileURL } = await import('node:url');
  const { acquireReleaseLock } = await import('../scripts/release.mjs');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-rel-flock-'));
  const held = [];
  t.after(async () => { for (const h of held) await h.release().catch(() => {}); fs.rmSync(tmpRoot, { recursive: true, force: true }); });

  const l1 = await acquireReleaseLock(tmpRoot);
  held.push(l1);
  await assert.rejects(() => acquireReleaseLock(tmpRoot), /正在运行/);
  await l1.release();
  const l1b = await acquireReleaseLock(tmpRoot);
  held.push(l1b);

  const modUrl = pathToFileURL(path.resolve('scripts/release.mjs')).href;
  const childCode = `import { acquireReleaseLock } from ${JSON.stringify(modUrl)}; const h = await acquireReleaseLock(${JSON.stringify(tmpRoot)}).catch(() => null); if (!h) process.exit(2); process.stdout.write('READY'); setInterval(() => {}, 10000);`;
  await l1b.release();
  const idx = held.indexOf(l1b); if (idx >= 0) held.splice(idx, 1);

  const child = spawn(process.execPath, ['--input-type=module', '-e', childCode], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('child ready timeout')), 8000);
    child.stdout.on('data', (d) => { if (String(d).includes('READY')) { clearTimeout(to); resolve(); } });
    child.on('exit', (code) => { clearTimeout(to); reject(new Error('child exited early ' + code)); });
  });
  child.kill('SIGKILL');
  await new Promise((resolve) => child.on('close', resolve));
  const l2 = await acquireReleaseLock(tmpRoot);
  held.push(l2);
  await l2.release();
  const idx2 = held.indexOf(l2); if (idx2 >= 0) held.splice(idx2, 1);
});

test('release 内核文件锁：真实多进程竞争下互斥计数零丢失', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { spawn } = await import('node:child_process');
  const { pathToFileURL } = await import('node:url');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-rel-flock-mp-'));
  const counterFile = path.join(tmpRoot, 'counter.txt');
  fs.writeFileSync(counterFile, '0');
  const modUrl = pathToFileURL(path.resolve('scripts/release.mjs')).href;
  const N = 10;
  try {
    const childCode = `
      import fs from 'node:fs';
      import { acquireReleaseLock } from ${JSON.stringify(modUrl)};
      const root = ${JSON.stringify(tmpRoot)};
      const counter = ${JSON.stringify(counterFile)};
      for (let i = 0; i < ${N}; i += 1) {
        const deadline = Date.now() + 20000;
        let h = null;
        while (!h && Date.now() < deadline) {
          try { h = await acquireReleaseLock(root); } catch (e) {}
          if (!h) await new Promise((r) => setTimeout(r, 10 + Math.floor(Math.random() * 15)));
        }
        if (!h) throw new Error('acquire timeout');
        const cur = Number(fs.readFileSync(counter, 'utf8'));
        const end = Date.now() + 3;
        while (Date.now() < end) {}
        fs.writeFileSync(counter, String(cur + 1));
        await h.release();
      }
    `;
    const runOne = () => new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ['--input-type=module', '-e', childCode], { stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      p.stderr.on('data', (d) => { err += d; });
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`child exit ${code}: ${err.slice(0, 400)}`))));
    });
    await Promise.all([runOne(), runOne(), runOne()]);
    assert.equal(fs.readFileSync(counterFile, 'utf8'), String(3 * N));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});



test('sprites.js：destroy 后外部 setStatus 不重启僵尸帧定时器', async () => {
  const { create } = await import('../src/pet/sprites.js');
  const dom = new JSDOM('<!DOCTYPE html><body></body>', { url: 'http://localhost/', pretendToBeVisual: true });
  const { window } = dom;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.Image = class {
    set src(_value) {
      this.width = 1536;
      this.height = 1872;
      setTimeout(() => this.onload?.(), 0);
    }
  };
  const prev = { window: globalThis.window, document: globalThis.document, Image: globalThis.Image };
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.Image = window.Image;
  const origSetTimeout = globalThis.setTimeout;
  let countAfterDestroy = 0;
  let destroyed = false;
  globalThis.setTimeout = function (...args) {
    if (destroyed) countAfterDestroy += 1;
    return origSetTimeout.apply(this, args);
  };
  try {
    const pet = await create({ imageUrl: 'data:image/webp;base64,demo', look: { enabled: false } });
    await new Promise((r) => origSetTimeout(r, 10));
    pet.destroy();
    destroyed = true;
    pet.setStatus('executing');
    pet.setStatus('thinking');
    assert.equal(countAfterDestroy, 0, 'destroy 后不得再排入帧定时器');
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    globalThis.Image = prev.Image;
    window.close();
  }
});

test('cache-probe：从持久化恢复的 running 任务取消时能 abort 在途请求的 signal', async () => {
  const { createCacheProbeController } = await import('../src/usage-center/cache-probe.js');
  const { UC_CACHE_PROBE_JOBS_KEY } = await import('../src/usage-center/contracts.js');
  const map = new Map();
  const storage = { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  let now = 1_800_000_000_000;
  const baseOpts = { nowFn: () => now, randFn: () => 0.42 };
  const c1 = createCacheProbeController({
    transport: {
      resolveProviderInfo: async () => ({ id: 'DeepSeek', type: 'openai', hasApiKey: true }),
      sendProbeChat: async () => ({ hitRatio: 0.99, hitTokens: 3960, missTokens: 40 })
    },
    storage,
    ...baseOpts
  });
  await c1.startProbe('DeepSeek/deepseek-flash', { modelId: 'deepseek-flash' });
  await c1.whenIdle();
  now += 10 * 60_000;
  assert.ok(JSON.parse(storage.getItem(UC_CACHE_PROBE_JOBS_KEY))['DeepSeek/deepseek-flash'], 'storage 已持久化 running 任务');
  c1.dispose();

  let capturedSignal;
  const c2 = createCacheProbeController({
    transport: {
      resolveProviderInfo: async () => ({ id: 'DeepSeek', type: 'openai', hasApiKey: true }),
      sendProbeChat: async (opts) => { capturedSignal = opts?.signal; return { hitRatio: 0.99, hitTokens: 3960, missTokens: 40 }; }
    },
    storage,
    ...baseOpts
  });
  const tickPromise = c2.tick();
  for (let i = 0; i < 50 && !capturedSignal; i += 1) await new Promise((r) => setTimeout(r, 5));
  c2.cancelProbe('DeepSeek/deepseek-flash');
  await tickPromise.catch(() => {});
  assert.ok(capturedSignal, '恢复任务发出的探针请求应携带 AbortSignal');
  assert.equal(capturedSignal.aborted, true, '取消恢复任务时须 abort 在途 signal');
  c2.dispose();
});

test('pet-panel：旧 storage 读取迟到 reject 不得关闭新配置并已挂载的宠物', async () => {
  const dom = new JSDOM('<!DOCTYPE html><body><div id="clip"></div></body>', { url: 'http://localhost/', pretendToBeVisual: true });
  const { window } = dom;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.Image = class {
    set src(_v) { this.width = 1536; this.height = 1872; setTimeout(() => this.onload?.(), 0); }
  };
  const prev = { window: globalThis.window, document: globalThis.document, Image: globalThis.Image, HTMLElement: globalThis.HTMLElement };
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.Image = window.Image;
  globalThis.HTMLElement = window.HTMLElement;

  const { initPet, panelPetLoadConfig, disposePet, petStart } = await import('../src/content/pet-panel.js');
  const { panel } = await import('../src/content/panel-state.js');
  const clip = window.document.getElementById('clip');
  panel.els = { petClip: clip, petCanvas: null };
  initPet({ isDisposed: () => false, fetchActivePetAsset: async () => 'data:image/webp;base64,asset', getSessionId: () => 'session_a' });

  let rejectFirst;
  let calls = 0;
  const prevGet = globalThis.chrome.storage.local.get;
  globalThis.chrome.storage.local.get = () => {
    calls += 1;
    if (calls === 1) return new Promise((_res, rej) => { rejectFirst = rej; });
    return Promise.resolve({ 'kimi-statusbar.roamPet': true });
  };
  try {
    const p1 = panelPetLoadConfig();
    await new Promise((r) => setTimeout(r, 5));
    await panelPetLoadConfig();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(clip.querySelector('.ksb-panel-pet'), '新配置成功后宠物图集已挂载');

    rejectFirst(new Error('stale storage read failure'));
    await p1;
    await new Promise((r) => setTimeout(r, 20));
    petStart();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(clip.querySelector('.ksb-panel-pet'), '旧请求迟到失败不得关掉新挂载的宠物');
  } finally {
    disposePet();
    globalThis.chrome.storage.local.get = prevGet;
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    globalThis.Image = prev.Image;
    globalThis.HTMLElement = prev.HTMLElement;
    window.close();
  }
});

test('redactSecrets：OAuth 复合键、下划线与 camelCase 密钥字段全部脱敏且不吞普通文本', async () => {
  const { redactSecrets } = await import('../src/usage-center/handoff-draft.js');
  const input = JSON.stringify({
    access_token: 'atsecretvalue123456',
    refresh_token: 'rtsecretvalue654321',
    client_secret: 'cssecretvalue999999',
    id_token: 'idsecretvalue111111',
    accessToken: 'atcamelcase22222222',
    clientSecret: 'cscamelcase33333333'
  });
  const out = redactSecrets(input);
  for (const s of ['atsecretvalue123456', 'rtsecretvalue654321', 'cssecretvalue999999', 'idsecretvalue111111', 'atcamelcase22222222', 'cscamelcase33333333']) {
    assert.ok(!out.includes(s), `密钥值必须被脱敏：${s} 仍在 ${out}`);
  }
  assert.ok(redactSecrets('{"access_token":"abcdef123456789"}').startsWith('{"access_token":"'), '脱敏保留原 JSON 键名前缀');
  assert.equal(redactSecrets('普通文本 tokenCount=123456789 与 tokenize'), '普通文本 tokenCount=123456789 与 tokenize', '不误伤 tokenCount 等非密钥字段');
});

test('跨语言安装互斥：Node acquireInstallLock 与 Python install.py _config_hooks_lock 在同一锁上互斥不丢计数', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { spawn } = await import('node:child_process');
  const { pathToFileURL } = await import('node:url');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-xlang-lock-'));
  const lockDir = path.join(home, 'kcm', 'config-hooks.lock');
  const counterFile = path.join(home, 'counter.txt');
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  fs.writeFileSync(counterFile, '0');

  const lockModUrl = pathToFileURL(path.resolve('src/panel-app/patch/install-lock.mjs')).href;
  const pyInstallDir = path.resolve('components/search');
  const N = 12;

  try {
    // 两轮：第一轮预置死 PID 陈旧锁让所有进程同时争抢接管，第二轮并发运行
    for (let round = 0; round < 2; round += 1) {
      fs.rmSync(lockDir, { recursive: true, force: true });
      fs.mkdirSync(lockDir, { recursive: true });
      fs.writeFileSync(path.join(lockDir, 'pid'), '99999997');
      const prev = Date.now() - 3600_000;
      const d = new Date(prev);
      fs.utimesSync(lockDir, d, d);

      const nodeCode = `
        import fs from 'node:fs';
        import { acquireInstallLock } from ${JSON.stringify(lockModUrl)};
        const lockDir = ${JSON.stringify(lockDir)};
        const counter = ${JSON.stringify(counterFile)};
        for (let i = 0; i < ${N}; i += 1) {
          const deadline = Date.now() + 25000;
          let rel = null;
          while (!rel && Date.now() < deadline) {
            rel = acquireInstallLock(lockDir, { waitMs: 0 });
            if (!rel) await new Promise((r) => setTimeout(r, 5));
          }
          if (!rel) throw new Error('node acquire timeout');
          const cur = Number(fs.readFileSync(counter, 'utf8'));
          const end = Date.now() + 5;
          while (Date.now() < end) {}
          fs.writeFileSync(counter, String(cur + 1));
          rel();
        }
      `;
      const pyCode = `
import sys, time
sys.path.insert(0, ${JSON.stringify(pyInstallDir)})
import install
counter = ${JSON.stringify(counterFile)}
for _ in range(${N}):
    with install._config_hooks_lock():
        cur = int(open(counter, encoding='utf-8').read())
        end = time.time() + 0.005
        while time.time() < end:
            pass
        open(counter, 'w', encoding='utf-8').write(str(cur + 1))
`;
      const runNode = () => new Promise((resolve, reject) => {
        const p = spawn(process.execPath, ['--input-type=module', '-e', nodeCode], { stdio: ['ignore', 'pipe', 'pipe'] });
        let err = '';
        p.stderr.on('data', (d) => { err += d; });
        p.on('close', (c) => (c === 0 ? resolve() : reject(new Error(`node child exit ${c}: ${err.slice(0, 300)}`))));
      });
      const runPy = () => new Promise((resolve, reject) => {
        const p = spawn('python3', ['-c', pyCode], { env: { ...process.env, KIMI_CODE_HOME: home, PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
        let err = '';
        p.stderr.on('data', (d) => { err += d; });
        p.on('close', (c) => (c === 0 ? resolve() : reject(new Error(`py child exit ${c}: ${err.slice(0, 300)}`))));
      });
      await Promise.all([runNode(), runNode(), runPy(), runPy()]);
      const cur = Number(fs.readFileSync(counterFile, 'utf8'));
      assert.equal(cur, (round + 1) * 4 * N, `第 ${round + 1} 轮跨语言并发后计数应累计 ${(round + 1) * 4 * N}，实得 ${cur}（发生临界区重叠丢更新）`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('install-lock：锁被占用时 contender 快速返回 null（不在 fail 标记上白等硬超时）', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { acquireInstallLock } = await import('../src/panel-app/patch/install-lock.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-fastbusy-'));
  const lockDir = path.join(dir, 'redeploy.lock');
  const h = acquireInstallLock(lockDir, { waitMs: 0 });
  try {
    assert.equal(typeof h, 'function');
    const t0 = Date.now();
    const contender = acquireInstallLock(lockDir, { waitMs: 0 });
    const dt = Date.now() - t0;
    assert.equal(contender, null);
    assert.ok(dt < 1500, `锁占用应在百毫秒级返回 null，实际耗时 ${dt}ms`);
  } finally {
    h();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('install-lock：KCM_PYTHON 指向不存在解释器时回退 legacy 目录锁且异步 error 事件不崩进程', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { acquireInstallLock } = await import('../src/panel-app/patch/install-lock.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-nopy-'));
  const lockDir = path.join(dir, 'redeploy.lock');
  const prevPy = process.env.KCM_PYTHON;
  process.env.KCM_PYTHON = '/nonexistent-python-path-kcm-audit-99999';
  const uncaught = [];
  const onErr = (e) => { uncaught.push(e); };
  process.on('uncaughtException', onErr);
  try {
    const h = acquireInstallLock(lockDir, { waitMs: 0 });
    assert.equal(typeof h, 'function', '解释器缺失应回退 legacy 目录锁');
    const c = acquireInstallLock(lockDir, { waitMs: 0 });
    assert.equal(c, null, 'legacy 回退锁仍互斥');
    h();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(uncaught.length, 0, '不得有未处理的 child error 事件抛出到 uncaughtException');
  } finally {
    process.removeListener('uncaughtException', onErr);
    if (prevPy === undefined) delete process.env.KCM_PYTHON;
    else process.env.KCM_PYTHON = prevPy;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('watcher 版本热更：旧版本或缺版本的新鲜锁触发 ensure 换新版，同版本锁不误重启', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { ensureQuotaWatcher } = await import('../src/panel-app/patch/accounts.mjs');
  const src = fs.readFileSync(path.resolve('src/panel-app/patch/accounts.mjs'), 'utf8');
  const kcmVersion = src.match(/const KCM_VERSION = '([^']+)'/)[1];
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-w-ver-'));
  try {
    const lockFile = path.join(home, 'kcm', 'quota-watch.lock');
    fs.mkdirSync(path.dirname(lockFile), { recursive: true });
    const now = Date.now();
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, token: 'oldtoken', version: '0.0.0.0', updatedAt: now }));
    const spawned = [];
    const spawnImpl = () => { spawned.push(1); return { unref() {} }; };
    const r1 = ensureQuotaWatcher({ home, now, isPidAlive: () => true, spawnImpl });
    assert.equal(r1, true, 'watcher 代码版本落后于当前补丁版本时应触发重拉');
    assert.equal(spawned.length, 1);
    const after = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    assert.notEqual(after.token, 'oldtoken', '旧锁 token 已替换');

    const freshLock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    fs.writeFileSync(lockFile, JSON.stringify({ ...freshLock, pid: process.pid, version: kcmVersion, updatedAt: now }));
    const r2 = ensureQuotaWatcher({ home, now, isPidAlive: () => true, spawnImpl });
    assert.equal(r2, false, '同版本且新鲜的 watcher 不应被反复重拉');
    assert.equal(spawned.length, 1);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('watcher plugin-state 端口暂被占用：不永久放弃，端口释放后自动绑定成功', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const net = await import('node:net');
  const { runQuotaWatcher } = await import('../src/panel-app/patch/accounts.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-w-port-'));
  const blocker = net.createServer();
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  const port = blocker.address().port;
  let boundPort = null;
  try {
    const wPromise = runQuotaWatcher({
      home,
      out: path.join(home, 'quota.js'),
      intervalMs: 30_000,
      pluginStatePort: port,
      pollImpl: async () => {},
      sleepImpl: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 30))),
      onPluginStatePort: (p) => { boundPort = p; }
    });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(boundPort, null, '端口被占时不应触发成功回调');
    await new Promise((r) => blocker.close(r));
    const deadline = Date.now() + 6000;
    while (!boundPort && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    assert.equal(boundPort, port, '占用解除后 watcher 应重试并成功绑定 17891 端口');

    fs.rmSync(path.join(home, 'kcm', 'quota-watch.lock'), { force: true });
    await wPromise;
  } finally {
    try { blocker.close(); } catch {}
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('kcmctl KCM_SKILL_TARGET_DIR：从仓库副本运行 update skill 写入指定安装目录而不覆盖源码目录', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-skill-target-'));
  const home = path.join(tmp, 'home');
  const fakeRepo = path.join(tmp, 'repo');
  try {
    fs.mkdirSync(path.join(fakeRepo, 'skill', 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(fakeRepo, 'src', 'pet'), { recursive: true });
    fs.mkdirSync(path.join(fakeRepo, 'components', 'skill'), { recursive: true });
    fs.cpSync(path.resolve('src/component-registry.mjs'), path.join(fakeRepo, 'src/component-registry.mjs'));
    fs.cpSync(path.resolve('src/client-app.mjs'), path.join(fakeRepo, 'src/client-app.mjs'));
    fs.cpSync(path.resolve('src/pet/install.js'), path.join(fakeRepo, 'src/pet/install.js'));
    fs.cpSync(path.resolve('skill/scripts/kcmctl.mjs'), path.join(fakeRepo, 'skill/scripts/kcmctl.mjs'));
    fs.cpSync(path.resolve('components/skill/component.json'), path.join(fakeRepo, 'components/skill/component.json'));
    fs.writeFileSync(path.join(fakeRepo, 'skill', 'SOURCE_MARKER'), 'source-tree');

    fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
    fs.writeFileSync(path.join(home, 'kcm', 'installed.json'), JSON.stringify({ schemaVersion: 2, components: { skill: { version: '15.1.1', status: 'enabled' } } }));
    const targetDir = path.join(home, 'skills', 'kimi-code-monitor');
    const skillVer = JSON.parse(fs.readFileSync(path.resolve('components/skill/component.json'), 'utf8')).version;
    const zipFile = path.resolve(`releases/skill/kcm-skill-v${skillVer}.zip`);
    const env = {
      ...process.env,
      KIMI_CODE_HOME: home,
      KCM_SKILL_TARGET_DIR: targetDir,
      KCM_LOCAL_SKILL_ZIP: zipFile,
      KCM_REGISTRY_FILE: path.resolve('releases/registry.json'),
      KCM_RUNTIME_EXE: process.execPath
    };
    const { stdout } = await run(process.execPath, [path.join(fakeRepo, 'skill', 'scripts', 'kcmctl.mjs'), 'update', 'skill'], { env });
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
    assert.equal(fs.readFileSync(path.join(fakeRepo, 'skill', 'SOURCE_MARKER'), 'utf8'), 'source-tree', '源码目录标记不得被替换掉');
    assert.equal(JSON.parse(fs.readFileSync(path.join(targetDir, 'component.json'), 'utf8')).version, skillVer, '指定目标目录必须升级为当前 skill 版本');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
