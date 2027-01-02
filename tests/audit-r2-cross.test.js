import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function makeFakeApp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-r2-app-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, 'Client.app');
  const dist = path.join(app, 'Contents', 'Resources', 'desktop-dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><html><head></head><body>app</body></html>\n');
  return { dir, app, dist };
}

/* ================= usage-center：page-view 4 项 + composer-draft 1 项 ================= */

async function mountUcView(t, { callbacks = {}, mergedPatch = {}, modelPatch = {} } = {}) {
  const { createUsageDashboardView } = await import('../src/usage-center/page-view.js');
  const { DEFAULT_UC_SETTINGS } = await import('../src/usage-center/contracts.js');
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="host"></div></body></html>', { url: 'https://example.test/' });
  const doc = dom.window.document;
  const view = createUsageDashboardView({ doc, getLocale: () => 'zh', callbacks });
  t.after(() => { try { view.destroy(); } catch {} dom.window.close(); });
  view.mount(doc.getElementById('host'));
  const b = [100, 900, 0, 50];
  const model = {
    status: 'ready',
    lastRefreshAt: Date.now(),
    progress: { doneFiles: 1, totalFiles: 1 },
    rangePreset: '7d',
    trendDays: 7,
    activeChannelId: 'ch1',
    settings: { ...DEFAULT_UC_SETTINGS },
    sharedQuota: { kimiRows: [], deepseek: null },
    todayOverview: { dayKey: '2026-12-24', totalTokens: 1050, cacheHitPercent: 90 },
    heatmapOverview: { dayCount: 0, activeDays: 0 },
    merged: {
      todayKey: '2026-12-24',
      range: { fromDay: '2026-12-18', toDay: '2026-12-24' },
      rangeKpis: { b, totalTokens: 1050, effectiveTokens: 950, requests: 10, cacheHitPercent: 90, costNano: 0, cacheSavedNano: 0 },
      dailySeries: [],
      rangeDailySeries: [],
      hourlySeries: [],
      modelsTable: [],
      modelGroups: [],
      scopeTable: { turnMain: 0, turnSub: 0, session: 0, prediction: 0, unassigned: 0 },
      topSubscriptionSessions: { items: [] },
      topSessions: { items: [], totalSessions: 0, readSessions: 0, excludedCount: 0, failedSessions: 0 },
      ...mergedPatch
    },
    ...modelPatch
  };
  view.update(model);
  return { dom, doc, win: dom.window, view, model };
}

test('R2C-1 逐日明细只显示所选区间内日期，不混入 15 天趋势拉宽部分', async (t) => {
  const mkDay = (day) => ({ day, b: [10, 20, 0, 5], totalTokens: 35, requests: 2, hasData: true, costNano: 0 });
  const series15 = [];
  for (let d = 10; d <= 24; d += 1) series15.push(mkDay(`2026-12-${String(d).padStart(2, '0')}`));
  const series7 = series15.filter((d) => d.day >= '2026-12-18');
  const { doc, view, model } = await mountUcView(t, { mergedPatch: { dailySeries: series15, rangeDailySeries: series7 } });
  const details = doc.querySelector('.kcm-uc-details');
  details.open = true;
  view.update(model);
  const cells = [...details.querySelectorAll('tbody tr td:first-child')].map((td) => td.textContent.trim()).filter((t) => /^2026-12-/.test(t));
  assert.ok(cells.length > 0, '逐日明细有数据行');
  assert.ok(cells.every((d) => d >= '2026-12-18' && d <= '2026-12-24'), `逐日明细不得包含区间外日期，实际：${cells.join(', ')}`);
});

test('R2C-2 小时柱数据无 requests 字段时 tooltip 不伪造「请求次数 0」', async (t) => {
  const hourlySeries = [{ hour: 14, b: [10, 20, 0, 5], totalTokens: 35, effectiveTokens: 15, costNano: 1000, hasData: true }];
  const { doc, win } = await mountUcView(t, { mergedPatch: { hourlySeries, rangeHourlySeries: hourlySeries } });
  let bar = doc.querySelector('.kcm-uc-bar[data-day="hour-14"]');
  if (!bar) {
    const hourlyBtn = [...doc.querySelectorAll('button')].find((el) => /小时/.test(el.textContent));
    hourlyBtn?.click();
    bar = doc.querySelector('.kcm-uc-bar[data-day="hour-14"]');
  }
  assert.ok(bar, '存在 hour-14 小时柱');
  bar.dispatchEvent(new win.MouseEvent('mouseenter', { bubbles: false }));
  const tip = doc.querySelector('.kcm-uc-chart-tip');
  assert.ok(tip && !tip.hidden, 'tooltip 已显示');
  assert.ok(!/请求次数\s*0/.test(tip.textContent) && !/Requests\s*0/.test(tip.textContent), `tooltip 不得伪造请求次数 0：${tip.textContent}`);
});

test('R2C-3 模型效率表 kind=unpriced 的金额列显示「未计价」而非「订阅额度」', async (t) => {
  const { doc } = await mountUcView(t, {
    mergedPatch: { modelGroups: [{ model: 'MysteryX', label: 'MysteryX', kind: 'unpriced', b: [150, 0, 0, 10], totalTokens: 160, costNano: 0 }] }
  });
  const tr = [...doc.querySelectorAll('tr')].find((row) => row.textContent.includes('MysteryX') && row.querySelectorAll('td').length >= 4);
  assert.ok(tr, '找到 unpriced 模型行');
  const last = tr.lastElementChild.textContent.trim();
  assert.equal(last, '未计价');
});

test('R2C-4 writeClipboard 在 native writeText reject 时降级 execCommand 复制', async () => {
  const { writeClipboard } = await import('../src/usage-center/composer-draft.js');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.test/' });
  let execCalls = 0;
  dom.window.document.execCommand = (cmd) => { if (cmd === 'copy') execCalls += 1; return true; };
  Object.defineProperty(dom.window.navigator, 'clipboard', {
    value: { writeText: async () => { throw new Error('NotAllowedError'); } },
    configurable: true
  });
  const ok = await writeClipboard(dom.window.document, dom.window, '交接全文');
  assert.equal(ok, true);
  assert.equal(execCalls, 1);
  dom.window.close();
});

test('R2C-5 缓存探针启动在 Promise 返回前禁用启动按钮并防重复并发启动', async (t) => {
  let resolveFirst;
  const first = new Promise((r) => { resolveFirst = r; });
  let startCalls = 0;
  const { doc, view } = await mountUcView(t, {
    callbacks: {
      getCacheProbeState: () => ({ models: [{ model: 'DeepSeek/deepseek-flash', label: 'Flash' }], jobs: {}, profiles: {} }),
      onStartCacheProbe: () => {
        startCalls += 1;
        if (startCalls === 1) return first;
        return Promise.resolve({ ok: false, error: '已有模型正在测试，请等待完成或先取消' });
      }
    }
  });
  view.openSettings();
  let startBtn = doc.querySelector('.kcm-uc-probe-start-btn');
  assert.ok(startBtn, '设置弹窗已显示缓存探针启动按钮');
  startBtn.click();
  startBtn = doc.querySelector('.kcm-uc-probe-start-btn');
  assert.equal(startBtn?.disabled, true, '启动 Promise 未完成时启动按钮应保持禁用');
  startBtn?.click();
  assert.equal(startCalls, 1, 'pending 期间重复点击不得再次调用 onStartCacheProbe');
  resolveFirst({ ok: true });
  await new Promise((r) => setTimeout(r, 10));
});

/* ================= render.js / panel-state.js：5 项 ================= */

const domGlobals = new JSDOM('<!doctype html><html><body><aside class="side"><div class="col"><div class="sidebar-actions"><button class="btn-new-chat">新建会话</button></div><div class="session-list"></div><div id="ksb-host"></div><div class="side-footer"></div></div></aside></body></html>', { url: 'http://localhost/sessions/session_a', pretendToBeVisual: true });
Object.defineProperty(globalThis, 'window', { value: domGlobals.window, configurable: true, writable: true });
Object.defineProperty(globalThis, 'document', { value: domGlobals.window.document, configurable: true, writable: true });
Object.defineProperty(globalThis, 'localStorage', { value: domGlobals.window.localStorage, configurable: true, writable: true });
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.chrome = globalThis.chrome || {
  storage: { local: { get: async () => ({}), set: async () => {} } },
  runtime: { sendMessage: async () => ({}), getURL: (p) => `http://localhost/${p}` }
};

const ws = await import('../src/content/widget-structure.js');
const renderMod = await import('../src/content/render.js');
const panelMod = await import('../src/content/panel-state.js');
const { panel, subagentModelGroups, resetSessionAgents, seedSessionAgent } = panelMod;

function mountContent(t) {
  panel.standaloneMode = true;
  panel.todayOverview = null;
  panel.cliUsageConnected = true;
  panel.quotaAuthRequired = false;
  ws.initWidgetStructure({
    isDisposed: () => false, manualRefresh() {}, beginOAuth() {}, fetchQuota() {}, fetchExternalProviders() {}, openUsageCenter: null
  });
  ws.mountWidget(document.getElementById('ksb-host'));
  t.after(() => {
    try { panel.standaloneMode = false; } catch {}
    document.getElementById('ksb-widget')?.remove();
    panel.els = null;
  });
}

test('R2C-6 setAgentStatus 节流窗口内回切到当前显示状态时取消过期 pending 定时器', async (t) => {
  mountContent(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  renderMod.resetAgentStatusThrottle();
  renderMod.initRender({ isDisposed: () => false, petUpdateStatus: () => {}, roamPetSetStatus: () => {} });
  t.after(() => { renderMod.resetAgentStatusThrottle(); renderMod.initRender({ isDisposed: () => false }); });

  const baseline = renderMod.getDisplayedAgentStatus() === 'idle' ? 'thinking' : 'idle';
  renderMod.setAgentStatus(baseline);
  assert.equal(renderMod.getDisplayedAgentStatus(), baseline);
  renderMod.setAgentStatus('executing');
  renderMod.setAgentStatus(baseline);
  t.mock.timers.tick(3000);
  assert.equal(renderMod.getDisplayedAgentStatus(), baseline, '回切后过期定时器不得把界面改回旧 pending 状态');
});

test('R2C-7 renderQuotaAccounts 对 resetMs=null 的行不武装 15s 补拉定时器', async (t) => {
  mountContent(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let resetCalls = 0;
  renderMod.initRender({ isDisposed: () => false, onQuotaReset: () => { resetCalls += 1; } });
  t.after(() => { renderMod.initRender({ isDisposed: () => false, onQuotaReset: null }); });

  renderMod.renderQuotaAccounts('5h', [{ id: 'a', label: 'A', pct: 10, resetMs: null }]);
  t.mock.timers.tick(20000);
  assert.equal(resetCalls, 0, '缺失 resetMs 的行不得触发 15s 补拉');

  const past = Date.now() - 1000;
  renderMod.renderQuotaAccounts('5h', [{ id: 'b', label: 'B', pct: 10, resetMs: past }]);
  t.mock.timers.tick(20000);
  assert.equal(resetCalls, 1, '真实已到期的 resetMs 仍应正常触发一次 15s 补拉');
});

test('R2C-8 subagentModelGroups 同一 agent 同 label 多条模型写法只计入一次成员', () => {
  resetSessionAgents();
  try {
  seedSessionAgent('agent-1', {
    'kimi-for-coding': { input: 1000, output: 10, cacheRead: 0, records: 1 },
    'kimi-code/kimi-for-coding': { input: 2000, output: 20, cacheRead: 0, records: 2 }
  });
  const groups = subagentModelGroups([]);
  const group = groups.find((g) => g.label === 'for-coding');
  assert.ok(group, '存在 for-coding 合并组');
  assert.deepEqual(group.agents, ['agent-1'], `同一子代理成员不得重复计入：${JSON.stringify(group.agents)}`);
  } finally { resetSessionAgents(); }
});

test('R2C-9 月度额度匀速窗口在月末重置日（3月31日）按短月钳制而非 setMonth 溢出', async () => {
  const { paceWindowMs } = await import('../src/content/render.js');
  const resetMs = Date.UTC(2026, 2, 31, 12, 0, 0);
  const expectedPrevMonthStart = Date.UTC(2026, 1, 28, 12, 0, 0); // 2026-02-28 12:00 UTC（2月仅28天钳到28日）
  assert.equal(paceWindowMs('month', resetMs), resetMs - expectedPrevMonthStart, '3月31日重置的月度窗口应回退到2月28日共31天，而非 setMonth(-1) 溢出成3月3日仅28天');
});

/* ================= search service.py：ensure_token 空文件鉴权绕过（P1） ================= */

test('R2C-10 search ensure_token 对空 token 文件生成非空 token，且 server.token 为空时接口仍拒绝访问', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-search-tok-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const py = [
    'import sys, json, threading, urllib.request, urllib.error',
    `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'components', 'search'))})`,
    'from pathlib import Path',
    'import service',
    `p = Path(${JSON.stringify(path.join(dir, 'service.token'))})`,
    'p.write_text("", encoding="utf-8")',
    'tok = service.ensure_token(p)',
    'assert isinstance(tok, str) and len(tok) > 10, f"ensure_token returned invalid token: {tok!r}"',
    'srv = service.ThreadingHTTPServer(("127.0.0.1", 0), service.SearchHandler)',
    'srv.token = ""',
    'srv.index_path = p.parent / "index.sqlite3"',
    'srv.sessions_root = Path("/nonexistent/sessions")',
    'srv.last_request = 0',
    'srv.index_lock = threading.Lock()',
    'threading.Thread(target=srv.serve_forever, daemon=True).start()',
    'code = 0',
    'try:',
    '    r = urllib.request.urlopen(f"http://127.0.0.1:{srv.server_port}/health", timeout=3)',
    '    code = r.status',
    'except urllib.error.HTTPError as e:',
    '    code = e.code',
    'finally:',
    '    srv.shutdown(); srv.server_close()',
    'assert code == 401, f"empty server.token must reject unauthenticated requests, got {code}"',
    'print("OK", len(tok))'
  ].join('\n');
  const res = spawnSync('python3', ['-c', py], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(res.status, 0, `Python token 安全测试失败：${res.stderr || res.stdout}`);
});

/* ================= kcmctl install pet 回滚与 check-update 本地托管 ================= */

test('R2C-11 kcmctl install pet 失败回滚不得删除用户已存在的宠物素材库', async (t) => {
  const { stagePet } = await import('../scripts/lib/component-stages.mjs');
  const { zipDirectory } = await import('../scripts/lib/zip.mjs');
  const { app, dist, dir: baseDir } = makeFakeApp(t);
  void baseDir;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-pet-rollback-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  // 用户已有宠物素材库，但 installed.json 无 pet 记录
  const petsDir = path.join(home, 'kcm', 'pets');
  fs.mkdirSync(path.join(petsDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(petsDir, 'pets.json'), JSON.stringify([{ id: 'p1', name: 'Lucky', file: 'p1.webp' }]));
  fs.writeFileSync(path.join(petsDir, 'config.json'), JSON.stringify({ enabled: true, activeId: 'p1' }));
  const assetContent = Buffer.from('WEBP-DATA-BELONGING-TO-USER');
  fs.writeFileSync(path.join(petsDir, 'assets', 'p1.webp'), assetContent);
  fs.writeFileSync(path.join(home, 'kcm', 'installed.json'), JSON.stringify({
    schemaVersion: 2,
    components: { panel: { version: '4.0.1.30', status: 'enabled' } }
  }));

  // stage 真实 pet 组件包并打 zip
  const pkgStage = path.join(home, 'pet-stage');
  await stagePet({ root: ROOT, destination: pkgStage });
  const pkgRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-pet-pkgroot-'));
  t.after(() => fs.rmSync(pkgRoot, { recursive: true, force: true }));
  fs.mkdirSync(path.join(pkgRoot, 'releases', 'pet'), { recursive: true });
  const petCurrentV = JSON.parse(fs.readFileSync(path.join(ROOT, 'components', 'pet', 'component.json'), 'utf8')).version;
  const zipFile = path.join(pkgRoot, 'releases', 'pet', `kcm-pet-v${petCurrentV}.zip`);
  zipDirectory(pkgStage, zipFile);
  const zipSha = sha256(fs.readFileSync(zipFile));
  const regFile = path.join(home, 'registry.json');
  const petReg = JSON.parse(fs.readFileSync(path.join(ROOT, 'releases', 'registry.json'), 'utf8'));
  petReg.components = { pet: { ...petReg.components.pet, version: petCurrentV } };
  // repo 原始字段是 github 仓库 URL 还是 raw 前缀由真实 registry 决定：沿用真实 pet url 前缀替换文件名
  const realUrl = JSON.parse(fs.readFileSync(path.join(ROOT, 'releases', 'registry.json'), 'utf8')).components.pet.url;
  petReg.components.pet.url = realUrl.replace(/kcm-pet-v[^/]+\.zip$/, `kcm-pet-v${petCurrentV}.zip`).replace(/v\d+(?:\.\d+)*\/kcm-pet/, `v${petCurrentV}/kcm-pet`);
  petReg.components.pet.sha256 = zipSha;
  fs.writeFileSync(regFile, JSON.stringify(petReg));

  // 假 app 的 desktop-dist 故意不含 kcm/loader.js：让 pet adapter install 的 publishPet 失败
  assert.ok(!fs.existsSync(path.join(dist, 'kcm', 'loader.js')));
  const res = spawnSync(process.execPath, [path.join(ROOT, 'skill', 'scripts', 'kcmctl.mjs'), 'install', 'pet', '--app', app, '--json'], {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, KIMI_CODE_HOME: home, HOME: home, KCM_REGISTRY_FILE: regFile, KCM_PACKAGE_ROOT: pkgRoot, KCM_DISABLE_WATCHER_SPAWN: '1' }
  });
  assert.notEqual(res.status, 0, `前置：pet install 应当失败，实际 stdout=${res.stdout}`);
  assert.match(res.stdout + res.stderr, /面板补丁|宠物|install|安装失败/, `前置：失败原因应来自 pet adapter install 而非 registry 预检：${res.stdout} ${res.stderr}`);
  assert.ok(fs.existsSync(path.join(petsDir, 'assets', 'p1.webp')), `install pet 失败回滚不得删除已有宠物素材文件！stderr=${res.stderr}`);
  assert.deepEqual(fs.readFileSync(path.join(petsDir, 'assets', 'p1.webp')), assetContent);
  assert.ok(fs.existsSync(path.join(petsDir, 'pets.json')), '宠物清单 pets.json 不应被回滚删除');
});

test('R2C-12 check-update.mjs 对本地托管 skill/panel 应用本地 meta 版本（不随上游报可更新）', async (t) => {
  const { app } = makeFakeApp(t);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-chkupd-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  fs.writeFileSync(path.join(home, 'kcm', 'installed.json'), JSON.stringify({
    schemaVersion: 2,
    components: {
      skill: { version: '15.1.4', status: 'enabled' },
      panel: { version: '4.0.1.30', status: 'enabled' }
    }
  }));
  const regFile = path.join(home, 'upstream-registry.json');
  const upReg = JSON.parse(fs.readFileSync(path.join(ROOT, 'releases', 'registry.json'), 'utf8'));
  upReg.components.skill = { ...upReg.components.skill, version: '15.2', sha256: 'a'.repeat(64) };
  upReg.components.panel = { ...upReg.components.panel, version: '4.0.2', sha256: 'b'.repeat(64) };
  upReg.components.skill.url = upReg.components.skill.url.replace(/kcm-skill-v[^/]+\.zip$/, 'kcm-skill-v15.2.zip').replace(/v\d+(?:\.\d+)*\/kcm-skill/, 'v15.2/kcm-skill');
  upReg.components.panel.url = upReg.components.panel.url.replace(/kcm-panel-v[^/]+\.zip$/, 'kcm-panel-v4.0.2.zip').replace(/v\d+(?:\.\d+)*\/kcm-panel/, 'v4.0.2/kcm-panel');
  fs.writeFileSync(regFile, JSON.stringify(upReg));
  fs.writeFileSync(path.join(home, 'kcm', 'local-managed-meta.json'), JSON.stringify({
    schemaVersion: 1,
    skill: { version: '15.1.4', sha256: 'c'.repeat(64), zipFile: path.join(home, 'local-skill.zip') },
    panel: { version: '4.0.1.30', sha256: 'd'.repeat(64), zipFile: path.join(home, 'local-panel.zip') }
  }));
  const res = spawnSync(process.execPath, [path.join(ROOT, 'skill', 'scripts', 'check-update.mjs'), '--app', app, '--json'], {
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, KIMI_CODE_HOME: home, HOME: home, KCM_REGISTRY_FILE: regFile }
  });
  assert.equal(res.status, 0, `check-update 执行失败：${res.stderr}`);
  const out = JSON.parse(res.stdout.slice(res.stdout.indexOf('{')));
  assert.notEqual(out.components.skill?.status, 'update', `本地托管 skill 不应报上游可更新：${JSON.stringify(out.components.skill)}`);
  assert.notEqual(out.components.panel?.status, 'update', `本地托管 panel 不应报上游可更新：${JSON.stringify(out.components.panel)}`);
});

/* ================= preview adapter install 回滚不误删旧 target ================= */

test('R2C-13 preview adapter install 在交换前失败时保留原有 dist/kfp 旧版本目录', async (t) => {
  const { app, dist } = makeFakeApp(t);
  const pkgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-preview-pkg-'));
  t.after(() => fs.rmSync(pkgDir, { recursive: true, force: true }));
  fs.copyFileSync(path.join(ROOT, 'components', 'preview', 'adapter.mjs'), path.join(pkgDir, 'adapter.mjs'));
  fs.copyFileSync(path.join(ROOT, 'components', 'preview', 'component.json'), path.join(pkgDir, 'component.json'));
  fs.copyFileSync(path.join(ROOT, 'src', 'client-app.mjs'), path.join(pkgDir, 'client-app.mjs'));
  // kfp.js 做成目录让 try 内 copyFileSync 抛错（install 前置 existsSync(source) 为 true）
  fs.mkdirSync(path.join(pkgDir, 'kfp.js'), { recursive: true });

  fs.mkdirSync(path.join(dist, 'kfp'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'kfp', 'VERSION'), '0.1.0-old\n');
  fs.writeFileSync(path.join(dist, 'index.html'), `<!doctype html><html><head></head><body><script src="/kfp/kfp.js?v=old123"></script></body></html>\n`);

  const res = spawnSync(process.execPath, [path.join(pkgDir, 'adapter.mjs'), 'install', '--app', app], { encoding: 'utf8', timeout: 20_000 });
  assert.notEqual(res.status, 0, `前置：install 应失败，stdout=${res.stdout}`);
  assert.ok(fs.existsSync(path.join(dist, 'kfp', 'VERSION')), '交换目录前失败不得删除原有 dist/kfp/VERSION');
  assert.equal(fs.readFileSync(path.join(dist, 'kfp', 'VERSION'), 'utf8'), '0.1.0-old\n');
});

test('R2C-14 pet-manager：publish 失败不落盘 config；素材缺失时 disable 仍可成功关闭并清理运行素材', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-pm-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const petsDir = path.join(dir, 'home', 'kcm', 'pets');
  fs.mkdirSync(path.join(petsDir, 'assets'), { recursive: true });
  const petRec = { id: 'pet-lucky1', name: 'Lucky', assetExt: 'webp' };
  fs.writeFileSync(path.join(petsDir, 'pets.json'), JSON.stringify([petRec]));
  fs.writeFileSync(path.join(petsDir, 'config.json'), JSON.stringify({ enabled: true, activeId: 'pet-lucky1', scale: 100, revision: 1 }));

  const appDir = path.join(dir, 'Client.app');
  const dist = path.join(appDir, 'Contents', 'Resources', 'desktop-dist');
  fs.mkdirSync(path.join(dist, 'kcm'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), '<html><body></body></html>\n');
  fs.writeFileSync(path.join(dist, 'kcm', 'loader.js'), '// loader');

  const bundleFile = path.join(dir, 'pet-manager.bundle.mjs');
  const { build } = await import('esbuild');
  await build({ entryPoints: [path.join(ROOT, 'components', 'pet', 'pet-manager.mjs')], bundle: true, format: 'esm', platform: 'node', outfile: bundleFile, logLevel: 'silent' });
  const pm = await import(pathToFileURL(bundleFile).href);

  let disableErr = null;
  try { await pm.managePet('disable', '', { home: petsDir, app: appDir }); } catch (e) { disableErr = e; }
  assert.equal(disableErr, null, `素材缺失时 disable 不应失败：${disableErr?.message}`);
  const cfgAfterDisable = JSON.parse(fs.readFileSync(path.join(petsDir, 'config.json'), 'utf8'));
  assert.equal(cfgAfterDisable.enabled, false);

  fs.rmSync(path.join(dist, 'kcm', 'loader.js'), { force: true });
  fs.writeFileSync(path.join(petsDir, 'assets', 'pet-lucky1.webp'), 'webp-bytes');
  let enableErr = null;
  try { await pm.managePet('enable', '', { home: petsDir, app: appDir }); } catch (e) { enableErr = e; }
  assert.ok(enableErr, '无面板 loader 时 enable 应报错');
  const cfgAfterFailEnable = JSON.parse(fs.readFileSync(path.join(petsDir, 'config.json'), 'utf8'));
  assert.equal(cfgAfterFailEnable.enabled, false, 'publish 失败不得把 enabled=true 落盘到 config.json');
});

test('R2C-15a 探针启动未 settle 时关闭重开弹窗，旧 Promise resolve 失败后当前弹窗按钮恢复可点且不写旧错误', async (t) => {
  let resolveFirst;
  const first = new Promise((r) => { resolveFirst = r; });
  const { doc, view } = await mountUcView(t, {
    callbacks: {
      getCacheProbeState: () => ({ models: [{ model: 'DeepSeek/deepseek-flash', label: 'Flash' }], jobs: {}, profiles: {} }),
      onStartCacheProbe: () => first
    }
  });
  view.openSettings();
  doc.querySelector('.kcm-uc-probe-start-btn').click();
  view.closeSettings();
  view.openSettings();
  assert.equal(doc.querySelector('.kcm-uc-probe-start-btn')?.disabled, true, '重开时旧启动仍在途，按钮短暂禁用合理');
  resolveFirst({ ok: false, error: 'STALE_FAIL_REASON_OLD_GEN' });
  await new Promise((r) => setTimeout(r, 20));
  const btnAfter = doc.querySelector('.kcm-uc-probe-start-btn');
  assert.equal(btnAfter?.disabled, false, '旧 Promise settle 后当前弹窗按钮必须恢复可点击，不得永久卡 disabled');
  const box = doc.querySelector('.kcm-uc-cache-probe-box');
  assert.ok(!box.textContent.includes('STALE_FAIL_REASON_OLD_GEN'), '旧代际失败不应写入当前弹窗错误条');
});

test('R2C-15b 探针启动未 settle 时关闭重开弹窗，旧 Promise reject 后当前弹窗按钮恢复可点', async (t) => {
  let rejectFirst;
  const first = new Promise((_, rej) => { rejectFirst = rej; });
  const { doc, view } = await mountUcView(t, {
    callbacks: {
      getCacheProbeState: () => ({ models: [{ model: 'DeepSeek/deepseek-flash', label: 'Flash' }], jobs: {}, profiles: {} }),
      onStartCacheProbe: () => first
    }
  });
  view.openSettings();
  doc.querySelector('.kcm-uc-probe-start-btn').click();
  view.closeSettings();
  view.openSettings();
  rejectFirst(new Error('STALE_REJECT_OLD_GEN'));
  await new Promise((r) => setTimeout(r, 20));
  const btnAfter = doc.querySelector('.kcm-uc-probe-start-btn');
  assert.equal(btnAfter?.disabled, false, '旧 Promise reject 后当前弹窗按钮必须恢复可点击');
  const boxText = doc.querySelector('.kcm-uc-cache-probe-box').textContent;
  assert.ok(!boxText.includes('STALE_REJECT_OLD_GEN') && !boxText.includes('启动测试失败，请稍后重试'), '旧代际 reject 不得给新弹窗写入泛化失败文案');
});

test('R2C-16 两个独立进程同时对空 token 文件调用 ensure_token 返回相同非空 token 且与文件一致', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-tok-race-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const p = path.join(dir, 'service.token');
  fs.writeFileSync(p, '');
  const code = `import sys; from pathlib import Path; sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'components', 'search'))}); import service; sys.stdout.write(service.ensure_token(Path(sys.argv[1])))`;
  const { spawn } = await import('node:child_process');
  const runOne = () => new Promise((resolve, reject) => {
    const ch = spawn('python3', ['-c', code, p], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    ch.stdout.on('data', (d) => { out += d; });
    ch.stderr.on('data', (d) => { err += d; });
    ch.on('close', (c) => c === 0 ? resolve(out) : reject(new Error(err || `exit ${c}`)));
  });
  const [t1, t2] = await Promise.all([runOne(), runOne()]);
  assert.ok(t1 && t1.length > 10, `token 非空：${t1}`);
  assert.equal(t1, t2, '两个并发进程返回的 token 必须完全一致');
  assert.equal(t1, fs.readFileSync(p, 'utf8').trim(), '返回值必须与最终落盘 token 一致');
});

test('R2C-17 Windows 无 fcntl 时 ensure_token 通过 msvcrt.locking 加解锁且读写位于临界区内', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-tok-win-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const py = [
    'import sys, types',
    `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'components', 'search'))})`,
    'import service',
    'calls = []',
    'fake = types.ModuleType("msvcrt")',
    'fake.LK_LOCK = 1; fake.LK_NBLCK = 2; fake.LK_UNLCK = 3; fake.LK_RLCK = 4',
    'def locking(fd, mode, n): calls.append((mode, n, service.os.fstat(fd).st_size))',
    'fake.locking = locking',
    'sys.modules["msvcrt"] = fake',
    'service.fcntl = None',
    `p = service.Path(${JSON.stringify(path.join(dir, 'service.token'))})`,
    'tok = service.ensure_token(p)',
    'assert len(tok) > 10, "token non-empty"',
    'modes = [m for m, _, _ in calls]',
    'assert all(c[2] == 0 for c in calls), "lock must be acquired directly on EOF byte without pre-writing"',
    'assert any(m in (1, 2, 4) for m in modes), f"must acquire msvcrt.locking on Windows path, calls={calls}"',
    'assert any(m == 3 for m in modes), f"must release msvcrt.locking on Windows path, calls={calls}"',
    'print("OK", calls)'
  ].join('\n');
  const res = spawnSync('python3', ['-c', py], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(res.status, 0, `Windows msvcrt 分支测试失败：${res.stderr || res.stdout}`);
});
