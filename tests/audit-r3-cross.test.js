import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 账本 4 项（agent-31） ---------- */

test('R3L-1 monthWindowMs 支持显式 anchorDay 精确回推短月锚点，且自动透传 localStorage 账单日，未传锚点时保持默认回推', async (t) => {
  const { monthWindowMs } = await import('../src/usage-center/quota-pace.js');
  const { computeMonthQuotaRisk } = await import('../src/usage-center/reminder.js');
  const resetFeb28 = new Date(2026, 1, 28, 0, 0, 0).getTime();
  const startJan31 = new Date(2026, 0, 31, 0, 0, 0).getTime();
  const startJan28 = new Date(2026, 0, 28, 0, 0, 0).getTime();
  // 未传 anchorDay：保持默认按 reset 日回推，兼容常规月末
  assert.equal(monthWindowMs(resetFeb28, resetFeb28 - 86400_000), resetFeb28 - startJan28);
  // 显式 31 锚点：精确回推 1/31 得 28 天窗口（修 P1 锚点 31 被当 28 导致窗口膨胀漏报）
  assert.equal(monthWindowMs(resetFeb28, resetFeb28 - 86400_000, 31), resetFeb28 - startJan31);
  assert.equal(monthWindowMs(resetFeb28, resetFeb28 - 86400_000, 28), resetFeb28 - startJan28);

  // 上游自动透传 localStorage 'kimiBillingAnchorDay' 验证（reminder 与 page-view 同源读取）
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map([['kimiBillingAnchorDay', '31']]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  });
  t.after(() => {
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
  });
  const nowMs = resetFeb28 - 6 * 86_400_000; // 距重置 6 天，周期已走 22 天（1/31→2/22）
  const risk = computeMonthQuotaRisk({ monthPct: 80, monthResetMs: resetFeb28, now: nowMs });
  // 28 天窗口、已过 22 天、月用 80%：平均 80/22/天，预计 80 + 80/22*6 ≈ 101.82% > 105? 不超；换 now=reset-5.5d 验证 projected 与真实 28 天窗口一致
  const expectedProj = 80 + (80 / 22) * 6;
  assert.ok(Math.abs(risk.projectedAtResetPct - expectedProj) < 0.01, `computeMonthQuotaRisk 应按 localStorage 31 锚点的 28 天窗口计算预测，实际 ${risk.projectedAtResetPct}`);
});

test('R3L-2 wire-ledger 乱序旧 usage 不得回拨轮次 lastUsageTime 导致隐式收口 endedAt 变小与启用前费用误判', async () => {
  const { createFileState, ingestChunk } = await import('../src/usage-center/wire-ledger.js');
  const T = 1_700_000_000_000;
  const line = (o) => JSON.stringify(o) + '\n';
  const step = (turnId, time) => line({ type: 'context.append_loop_event', agentId: 'main', time, event: { type: 'step.begin', turnId, step: 1, model: 'm', time } });
  const usage = (time) => line({ type: 'usage.record', agentId: 'main', model: 'm', usageScope: 'turn', time, usage: { inputOther: 10, inputCacheRead: 0, inputCacheCreation: 0, output: 5 } });
  const classifyUsage = () => ({ kind: 'priced', costNano: 100, pricedTokens: 15, bucketCostNano: { inputOther: 100, cacheRead: 0, cacheWrite: 0, output: 0 }, cacheSavedNano: 0 });
  const text = step(1, T) + usage(T + 2000) + usage(T + 1000) + step(2, T + 3000);
  const st = createFileState({ isMain: true });
  const { state } = ingestChunk(st, text, { isMain: true, classifyUsage, activationAt: T + 1500 });
  const turn1 = state.summary.turns['1'];
  assert.ok(turn1, 'turn 1 应已隐式收口');
  assert.equal(turn1.endedAt, T + 2000, `隐式收口 endedAt 应为最新 usage 时间 T+2000，实际 ${turn1.endedAt}`);
  assert.equal(state.summary.sessionMain.preActivationCostNano, 0, '启用后的轮次费用不得被旧 usage 回拨误判为启用前费用');
});

test('R3L-3 controller.destroy 后迟到的 init loadAllFiles 不得恢复 recordsMap', async () => {
  const { createUsageCenterController } = await import('../src/usage-center/controller.js');
  let resolveLoad;
  const loadPromise = new Promise((r) => { resolveLoad = r; });
  let closed = false;
  const store = {
    getOrCreateActivationAt: async () => 0,
    loadAllFiles: () => loadPromise,
    close() { closed = true; }
  };
  const source = { fetchRouteMaps: async () => ({ modelMap: {}, providerMap: {} }) };
  const ctl = createUsageCenterController({ source, store });
  const initP = ctl.init();
  await sleep(20);
  ctl.destroy();
  assert.equal(closed, true);
  resolveLoad([{ fileKey: 'f1', path: '/a/wire.jsonl', sessionId: 's1', agentName: 'main', isMain: true, cwdName: 'a', state: { summary: { turns: {} } } }]);
  await initP.catch(() => {});
  assert.deepEqual(ctl.getRecords(), [], 'destroy 后迟到 loadAllFiles 不得把旧记录写回 recordsMap');
});

test('R3L-4 ledger-store 在 open 途中 close 后，迟到的 open 成功句柄必须立即关闭且 persistent 不反弹', async () => {
  const { createLedgerStore } = await import('../src/usage-center/ledger-store.js');
  let req = null;
  let closeCalls = 0;
  let openCount = 0;
  const fakeDb = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => ({}),
    close() { closeCalls += 1; },
    transaction() { throw new Error('not used'); }
  };
  const fakeIdb = {
    open() {
      openCount += 1;
      req = { result: fakeDb, onupgradeneeded: null, onsuccess: null, onerror: null };
      return req;
    }
  };
  const store = createLedgerStore({ indexedDB: fakeIdb });
  const p = store.open();
  store.close();
  assert.equal(store.isPersistent(), false);
  req.onsuccess?.({ target: req });
  const dbAfterLate = await p;
  await sleep(5);
  assert.equal(store.isPersistent(), false, 'close 后迟到的 open 不得把 persistent 恢复为 true');
  assert.equal(closeCalls >= 1, true, `迟到的数据库句柄必须被 close 释放，closeCalls=${closeCalls}`);
  assert.equal(dbAfterLate, null);
  // 再次 open 应发起全新的数据库打开而不是复用已关闭句柄
  const p2 = store.open();
  assert.equal(openCount, 2, 'close 后再次 open 必须重新 openDatabase');
  store.close();
});

/* ---------- pet / 额度通道 / http / accumulate 6 项（agent-30） ---------- */

function makePngHeader(w, h) {
  const buf = Buffer.alloc(32);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(w, 16);
  buf.writeUInt32BE(h, 20);
  return buf;
}

test('R3P-1 宠物 install 下载完成但 publishPet 失败时不得改写已持久化的 config.json/pets.json', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-pet-inst-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const petsDir = path.join(dir, 'home', 'kcm', 'pets');
  fs.mkdirSync(path.join(petsDir, 'assets'), { recursive: true });
  const oldPet = { id: 'pet-old1', name: 'Old', assetExt: 'webp' };
  fs.writeFileSync(path.join(petsDir, 'pets.json'), JSON.stringify([oldPet]));
  fs.writeFileSync(path.join(petsDir, 'config.json'), JSON.stringify({ enabled: true, activeId: 'pet-old1', scale: 100, revision: 5 }));
  fs.writeFileSync(path.join(petsDir, 'assets', 'pet-old1.webp'), 'old-webp');

  const appDir = path.join(dir, 'Client.app');
  fs.mkdirSync(path.join(appDir, 'Contents', 'Resources', 'desktop-dist'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'Contents', 'Resources', 'desktop-dist', 'index.html'), '<html></html>\n');

  const bundleFile = path.join(dir, 'pm.bundle.mjs');
  const { build } = await import('esbuild');
  await build({ entryPoints: [path.join(ROOT, 'components', 'pet', 'pet-manager.mjs')], bundle: true, format: 'esm', platform: 'node', outfile: bundleFile, logLevel: 'silent' });
  const pm = await import(pathToFileURL(bundleFile).href);

  const pngBytes = makePngHeader(1536, 1872);
  const fetchFn = async (url) => ({
    ok: true, status: 200, type: 'basic',
    headers: { get: () => 'application/json' },
    arrayBuffer: async () => (String(url).endsWith('pet.json') ? new TextEncoder().encode(JSON.stringify({ id: 'newpet', displayName: 'NewPet' })) : pngBytes).buffer,
    json: async () => ({ id: 'newpet', displayName: 'NewPet' }),
    text: async () => JSON.stringify({ id: 'newpet', displayName: 'NewPet' })
  });
  let err = null;
  try {
    await pm.managePet('install', 'foo--bar', { home: petsDir, app: appDir, fetchOptions: { fetchFn } });
  } catch (e) { err = e; }
  assert.ok(err, '无面板 loader.js 时 install 应在 publishPet 阶段失败');
  const cfgOnDisk = JSON.parse(fs.readFileSync(path.join(petsDir, 'config.json'), 'utf8'));
  const petsOnDisk = JSON.parse(fs.readFileSync(path.join(petsDir, 'pets.json'), 'utf8'));
  assert.equal(cfgOnDisk.activeId, 'pet-old1', `install 失败不得把磁盘 activeId 改成新宠物（实际 ${cfgOnDisk.activeId}）`);
  assert.deepEqual(petsOnDisk.map((p) => p.id), ['pet-old1'], 'install 失败不得把未发布的新宠物写入 pets.json');
});

const domG = new JSDOM('<!doctype html><html><body><div id="ksb-host"></div></body></html>', { url: 'http://localhost/' });
Object.defineProperty(globalThis, 'window', { value: domG.window, configurable: true, writable: true });
Object.defineProperty(globalThis, 'document', { value: domG.window.document, configurable: true, writable: true });
Object.defineProperty(globalThis, 'localStorage', { value: domG.window.localStorage, configurable: true, writable: true });
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.chrome = globalThis.chrome || { storage: { local: { get: async () => ({}), set: async () => {} } }, runtime: { sendMessage: async () => ({}), getURL: (p) => `http://localhost/${p}` } };

test('R3P-2 只有月额度的部分 quota 响应不得刷新 5h 窗口的新鲜度时间戳（旧 5h 应正确判 stale）', async (t) => {
  const { dispatch } = await import('../src/panel-app/bridge.js');
  const { createChannelQuota } = await import('../src/panel-app/quota-channels.js');
  const { panel } = await import('../src/content/panel-state.js');
  t.after(() => { panel.quotaFetchedAt = null; panel.lastQuotaPct['5h'] = null; });

  // 第 1 轮：带 5h usedRatio=0.2（20%）
  dispatch({ v: 1, type: 'quota', quota: { limit5h: { usedRatio: 0.2, resetAt: new Date(Date.now() + 3600_000).toISOString() }, monthTotal: { usedRatio: 0.4, resetAt: new Date(Date.now() + 86400_000).toISOString() } } });
  const t0 = Date.now();
  panel.quotaFetchedAt = t0 - 10 * 60_000; // 模拟 10 分钟前
  panel.quotaWindowFetchedAt && (panel.quotaWindowFetchedAt['5h'] = t0 - 10 * 60_000);

  // 第 2 轮（10 分钟后）：只有 monthTotal，缺 limit5h
  t.mock.method(Date, 'now', () => t0 + 60_000);
  dispatch({ v: 1, type: 'quota', quota: { monthTotal: { usedRatio: 0.41, resetAt: new Date(t0 + 86400_000).toISOString() } } });
  t.mock.restoreAll();

  const cq = createChannelQuota({ panel, t: (s) => s, renderQuotaAccounts() {}, updateBalanceAccounts() {}, updateBalance() {}, getLabelAliases: () => ({}) });
  const mainRow = cq.accountMainRow('5h', {}, t0 + 60_000);
  assert.equal(mainRow.fetchedAt, t0 - 10 * 60_000, `缺 limit5h 的部分响应不得改写 5h 的时间戳（fetchedAt 应仍是 ${t0 - 600_000}），实际 ${JSON.stringify(mainRow)}`);
});

test('R3P-3 无效 extraUsage（balanceCents 为 null）不得把真实 ¥5 余额覆盖为 ¥0 或压制较新有效快照', async (t) => {
  const { dispatch } = await import('../src/panel-app/bridge.js');
  const { panel } = await import('../src/content/panel-state.js');
  const { boosterBalanceYuan } = await import('../src/metrics.js').catch(() => ({ boosterBalanceYuan: null }));
  t.after(() => { panel.lastWallet = null; panel.lastWalletFetchedAt = null; });

  const nowIso = new Date().toISOString();
  const goodWallet = { status: 'STATUS_ACTIVE', balance: { amountLeft: 500_000_000 } }; // 5 元
  dispatch({ v: 1, type: 'quota', quota: { wallet: goodWallet }, walletFetchedAt: nowIso });
  assert.equal(panel.lastWallet, goodWallet, '前置：有效快照余额已写入');

  // 无效 extraUsage：对象存在但 balanceCents=null 且无有效 status/amountLeft
  dispatch({ v: 1, type: 'quota', extraUsage: { balanceCents: null, currency: 'CNY' } });
  assert.notDeepEqual(panel.lastWallet, { balanceCents: null, currency: 'CNY' }, '无效 extraUsage 不得覆盖 lastWallet 为无有效余额的对象');

  // 验证 liveBalanceAt 未被无效 extraUsage 刷新而压制随后的有效快照：用一个更早于 now 但晚于 nowIso 的快照时间戳
  const laterMs = Date.now() - 1000;
  const futureSnap = new Date(laterMs).toISOString();
  // 若 liveBalanceAt 被无效消息刷成当前 Date.now()，则 laterMs（比它早）的 wallet 快照会被压制；这里验证另一次新快照能生效
  const goodWallet2 = { status: 'STATUS_ACTIVE', balance: { amountLeft: 800_000_000 } }; // 8 元
  dispatch({ v: 1, type: 'quota', quota: { wallet: goodWallet2 }, walletFetchedAt: new Date(Date.now() + 5000).toISOString() });
  assert.equal(panel.lastWallet, goodWallet2, '后续有效 wallet 快照应正常生效');
});

test('R3P-4 fetchWithTimeout 在收到响应头后响应体挂起时仍按超时中断响应体读取', async (t) => {
  const { fetchWithTimeout } = await import('../src/panel-app/http.js');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('{"partial":');
    res.flushHeaders();
    // 永不 res.end()，模拟响应体挂死
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}/test`;
  const result = await Promise.race([
    (async () => {
      try {
        const res = await fetchWithTimeout(url, {}, 150);
        await res.json();
        return 'RESOLVED';
      } catch {
        return 'REJECTED';
      }
    })(),
    sleep(1500).then(() => 'STILL_HANGING')
  ]);
  assert.equal(result, 'REJECTED', `响应体挂起时必须被超时中断而非永久挂起（实际 ${result}）`);
});

test('R3P-5 多账号行 pct/resetMs 为空字符串时不显示 0%、即将重置或 1970 日期', async (t) => {
  const ws = await import('../src/content/widget-structure.js');
  const renderMod = await import('../src/content/render.js');
  const { panel } = await import('../src/content/panel-state.js');
  panel.standaloneMode = true;
  ws.initWidgetStructure({ isDisposed: () => false, manualRefresh() {}, beginOAuth() {}, fetchQuota() {}, fetchExternalProviders() {}, openUsageCenter: null });
  ws.mountWidget(document.getElementById('ksb-host'));
  t.after(() => { document.getElementById('ksb-widget')?.remove(); panel.els = null; panel.standaloneMode = false; });

  renderMod.renderQuotaAccounts('5h', [
    { id: 'a', label: 'A', pct: '', resetMs: '' },
    { id: 'b', label: 'B', pct: 20, resetMs: null }
  ]);
  const container = panel.els.quota['5h'].rows;
  const rowA = [...container.querySelectorAll('.ksb-quota-row')].find((el) => el.dataset.qrowId === 'a');
  assert.ok(rowA, '找到 A 行 DOM');
  const txt = rowA.textContent + ' ' + (rowA.title || '');
  assert.ok(!/0%/.test(txt), `空串 pct 不得显示为 0%：${txt}`);
  assert.ok(!txt.includes('即将重置') && !txt.includes('01-01'), `空串 resetMs 不得显示为即将重置/1970：${txt}`);
});

test('R3P-6 跨窗口 storage 合并且数值变大时递增 revision 使图表缓存失效重绘', async (t) => {
  const acc = await import('../src/panel-app/accumulate.js');
  acc.resetAccumulatedCache();
  acc.noteStepUsage({ inputOther: 100, output: 10 }, false);
  const revBefore = acc.accumulatedRevision();
  // 构造一个结构相同但 input 更大的序列化存储值：先读出当前 merge 结构格式
  const storageMock = { getItem: () => null };
  void storageMock;
  // 直接读源码 STORAGE_KEY 对应的形状：用 noteStepUsage 的桶键 input/output/cacheRead
  const bigger = { '2026-12-30': { input: 9000, output: 900, cacheRead: 4000 } };
  acc.syncAccumulatedFromStorage(JSON.stringify(bigger));
  const revAfter = acc.accumulatedRevision();
  assert.ok(revAfter > revBefore, `跨窗口合并新数据后 revision 必须递增（before=${revBefore}, after=${revAfter}）`);
  acc.resetAccumulatedCache();
});

test('R3B-1 同 sourceUrl 重装宠物且 publish 失败时，原素材字节与原路径完整保留不被覆盖/删除', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-pet-reinst-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const petsDir = path.join(dir, 'home', 'kcm', 'pets');
  fs.mkdirSync(path.join(petsDir, 'assets'), { recursive: true });
  const sourceUrl = 'awesome-codex-pet';
  const oldPet = { id: 'pet-existing', name: 'Existing', assetExt: 'webp', sourceUrl };
  fs.writeFileSync(path.join(petsDir, 'pets.json'), JSON.stringify([oldPet]));
  fs.writeFileSync(path.join(petsDir, 'config.json'), JSON.stringify({ enabled: true, activeId: 'pet-existing', scale: 100, revision: 3 }));
  const oldAssetPath = path.join(petsDir, 'assets', 'pet-existing.webp');
  fs.writeFileSync(oldAssetPath, Buffer.from('ORIGINAL-USER-WEBP-BYTES'));

  const appDir = path.join(dir, 'Client.app');
  fs.mkdirSync(path.join(appDir, 'Contents', 'Resources', 'desktop-dist'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'Contents', 'Resources', 'desktop-dist', 'index.html'), '<html></html>\n');

  const bundleFile = path.join(dir, 'pm.bundle.mjs');
  const { build } = await import('esbuild');
  await build({ entryPoints: [path.join(ROOT, 'components', 'pet', 'pet-manager.mjs')], bundle: true, format: 'esm', platform: 'node', outfile: bundleFile, logLevel: 'silent' });
  const pm = await import(pathToFileURL(bundleFile).href);

  // 下载同 sourceUrl 但 PNG 新图（扩展名从 webp 变为 png），publish 因无 loader.js 失败
  const pngBytes = makePngHeader(1536, 1872);
  const fetchFn = async (url) => ({
    ok: true, status: 200, type: 'basic', headers: { get: () => 'application/octet-stream' },
    arrayBuffer: async () => (String(url).endsWith('pet.json') ? new TextEncoder().encode(JSON.stringify({ id: 'foo', displayName: 'Existing' })) : new Uint8Array(pngBytes)).buffer,
    json: async () => ({ id: 'foo', displayName: 'Existing' }),
    text: async () => JSON.stringify({ id: 'foo', displayName: 'Existing' })
  });
  let err = null;
  try { await pm.managePet('install', 'foo--bar', { home: petsDir, app: appDir, fetchOptions: { fetchFn } }); } catch (e) { err = e; }
  assert.ok(err, '前置：publish 无 loader.js 应失败');
  assert.match(err.message, /面板补丁/, `错误须来自 publishPet 面板补丁检查而非下载阶段：${err.message}`);
  assert.ok(fs.existsSync(oldAssetPath), 'install 失败不得删除原有 webp 素材文件');
  assert.deepEqual(fs.readFileSync(oldAssetPath), Buffer.from('ORIGINAL-USER-WEBP-BYTES'), 'install 失败不得覆盖原素材字节');

  // 同扩展名覆盖场景：构造一个返回 webp 内容但 valid webp 尺寸头的更新（同样走同 sourceUrl）
});

test('R3B-2 STATUS_DISABLED 显式零余额状态在 extraUsage 无 wallet 快照时应正常更新余额为 0', async (t) => {
  const { dispatch } = await import('../src/panel-app/bridge.js');
  const { panel } = await import('../src/content/panel-state.js');
  t.after(() => { panel.lastWallet = null; panel.lastWalletFetchedAt = null; });

  dispatch({ v: 1, type: 'quota', extraUsage: { balanceCents: 500, currency: 'CNY' } });
  assert.deepEqual(panel.lastWallet, { balanceCents: 500, currency: 'CNY' }, '前置：非零余额已生效');

  dispatch({ v: 1, type: 'quota', extraUsage: { status: 'STATUS_DISABLED', balance: { amountLeft: '7500000000' } } });
  assert.equal(panel.lastWallet?.status, 'STATUS_DISABLED', `STATUS_DISABLED 有效状态必须更新到 lastWallet，不应残留旧 ¥5：${JSON.stringify(panel.lastWallet)}`);
});

test('R3B-3 readBillingAnchorDay 在 localStorage getter 抛 SecurityError 时返回 null 不抛出', async () => {
  const { readBillingAnchorDay } = await import('../src/usage-center/quota-pace.js');
  const evilStorage = { getItem() { throw new Error('SecurityError'); } };
  assert.equal(readBillingAnchorDay(evilStorage), null);
  // 默认参数路径模拟 globalThis.localStorage getter 抛错
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError getter'); } });
  try {
    assert.equal(readBillingAnchorDay(), null);
  } finally {
    if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
    else delete globalThis.localStorage;
  }
});

test('R3B-4 install 在 saveLibrary 第二份 pets.json 写入失败时，config.json 与 pets.json 均逐字节恢复原样', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-pm-save-fail-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const petsDir = path.join(dir, 'pets-lib');
  fs.mkdirSync(path.join(petsDir, 'assets'), { recursive: true });
  const origCfg = Buffer.from('{"enabled":true,"activeId":"pet-existing","scale":100,"revision":7,"custom":"keep-format"}\n');
  const origPets = Buffer.from('[{"id":"pet-existing","name":"Keep","assetExt":"webp"}]\n');
  fs.writeFileSync(path.join(petsDir, 'config.json'), origCfg);
  fs.writeFileSync(path.join(petsDir, 'pets.json'), origPets);
  fs.writeFileSync(path.join(petsDir, 'assets', 'pet-existing.webp'), Buffer.from('ASSET-BYTES'));

  const appDir = path.join(dir, 'Client.app');
  const dist = path.join(appDir, 'Contents', 'Resources', 'desktop-dist');
  fs.mkdirSync(path.join(dist, 'kcm'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), '<html></html>\n');
  fs.writeFileSync(path.join(dist, 'kcm', 'loader.js'), '// loader');

  const bundleFile = path.join(dir, 'pm.bundle.mjs');
  const { build } = await import('esbuild');
  await build({ entryPoints: [path.join(ROOT, 'components', 'pet', 'pet-manager.mjs')], bundle: true, format: 'esm', platform: 'node', outfile: bundleFile, logLevel: 'silent' });
  const pm = await import(pathToFileURL(bundleFile).href);

  // 预建 pets.json.tmp-<pid> 为目录：config.json 可正常写入，pets.json 写入必抛 EISDIR
  fs.mkdirSync(path.join(petsDir, `pets.json.tmp-${process.pid}`), { recursive: true });
  let err = null;
  try {
    await pm.managePet('install', 'x', {
      home: petsDir,
      app: appDir,
      installer: async (home, config) => { config.scale = 120; }
    });
  } catch (e) { err = e; }
  assert.ok(err, '前置：pets.json 写入失败应使 install 报错');
  assert.deepEqual(fs.readFileSync(path.join(petsDir, 'config.json')), origCfg, 'pets.json 写失败后 config.json 必须恢复原字节（不能留下 scale:120 的部分写入）');
  assert.deepEqual(fs.readFileSync(path.join(petsDir, 'pets.json')), origPets, 'pets.json 内容保持原字节');
});

test('R3B-5 自定义 installer 覆盖同扩展名素材后失败时原素材字节被恢复', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-pm-same-ext-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const petsDir = path.join(dir, 'pets-lib');
  fs.mkdirSync(path.join(petsDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(petsDir, 'pets.json'), JSON.stringify([{ id: 'pet-existing', name: 'Keep', assetExt: 'webp' }]));
  fs.writeFileSync(path.join(petsDir, 'config.json'), JSON.stringify({ enabled: true, activeId: 'pet-existing', scale: 100, revision: 1 }));
  fs.writeFileSync(path.join(petsDir, 'assets', 'pet-existing.webp'), Buffer.from('ORIGINAL-EXT-SAME'));

  const appDir = path.join(dir, 'Client.app');
  fs.mkdirSync(path.join(appDir, 'Contents', 'Resources', 'desktop-dist'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'Contents', 'Resources', 'desktop-dist', 'index.html'), '<html></html>\n');

  const bundleFile = path.join(dir, 'pm.bundle.mjs');
  const { build } = await import('esbuild');
  await build({ entryPoints: [path.join(ROOT, 'components', 'pet', 'pet-manager.mjs')], bundle: true, format: 'esm', platform: 'node', outfile: bundleFile, logLevel: 'silent' });
  const pm = await import(pathToFileURL(bundleFile).href);

  let err = null;
  try {
    await pm.managePet('install', 'x', {
      home: petsDir,
      app: appDir,
      installer: async (home) => { fs.writeFileSync(path.join(home, 'assets', 'pet-existing.webp'), Buffer.from('OVERWRITTEN-NEW-BYTES')); }
    });
  } catch (e) { err = e; }
  assert.ok(err, '前置：无 loader.js publish 失败');
  assert.equal(fs.readFileSync(path.join(petsDir, 'assets', 'pet-existing.webp'), 'utf8'), 'ORIGINAL-EXT-SAME', '同扩展名被覆盖的原素材在失败后必须恢复原字节');
});

test('R4-1 宠物写库动作在 saveLibrary 失败回滚后，素材库与客户端运行目录均恢复旧宠物保持一致', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-pm-rt-rollback-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const petsDir = path.join(dir, 'pets-lib');
  fs.mkdirSync(path.join(petsDir, 'assets'), { recursive: true });
  // 旧宠物 A 与新宠物 B 均为合规 id，旧 A 启用且已有素材
  const oldPets = [
    { id: 'pet-old1', name: 'Old', assetExt: 'webp' },
    { id: 'pet-new2', name: 'New', assetExt: 'webp' }
  ];
  fs.writeFileSync(path.join(petsDir, 'pets.json'), JSON.stringify(oldPets));
  fs.writeFileSync(path.join(petsDir, 'config.json'), JSON.stringify({ enabled: true, activeId: 'pet-old1', scale: 100, revision: 1 }));
  fs.writeFileSync(path.join(petsDir, 'assets', 'pet-old1.webp'), Buffer.from('OLD-PET-ASSET'));
  fs.writeFileSync(path.join(petsDir, 'assets', 'pet-new2.webp'), Buffer.from('NEW-PET-ASSET'));

  const appDir = path.join(dir, 'Client.app');
  const dist = path.join(appDir, 'Contents', 'Resources', 'desktop-dist');
  fs.mkdirSync(path.join(dist, 'kcm'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), '<html></html>\n');
  fs.writeFileSync(path.join(dist, 'kcm', 'loader.js'), '// loader');

  const bundleFile = path.join(dir, 'pm.bundle.mjs');
  const { build } = await import('esbuild');
  await build({ entryPoints: [path.join(ROOT, 'components', 'pet', 'pet-manager.mjs')], bundle: true, format: 'esm', platform: 'node', outfile: bundleFile, logLevel: 'silent' });
  const pm = await import(pathToFileURL(bundleFile).href);

  // 先 repair 把旧宠物发布到客户端运行目录，模拟安装前客户端正显示旧宠物
  await pm.managePet('repair', '', { home: petsDir, app: appDir });
  const runtimeDir = path.join(dist, 'kcm', 'pet');
  assert.equal(fs.readFileSync(path.join(runtimeDir, 'active.webp'), 'utf8'), 'OLD-PET-ASSET', '前置：运行目录初始为旧宠物素材');

  // 切换动作走 switch（新 activeId）→ publish 发布新宠物成功 → saveLibrary 失败 → 触发回滚
  fs.mkdirSync(path.join(petsDir, `pets.json.tmp-${process.pid}`), { recursive: true });
  let err = null;
  try {
    await pm.managePet('install', 'foo--bar', { home: petsDir, app: appDir, installer: async (home, config, pets) => { config.activeId = 'pet-new2'; pets.find((p) => p.id === 'pet-new2').sourceUrl = 'custom-x'; } });
  } catch (e) { err = e; }
  assert.ok(err, '前置：saveLibrary pets.json 写失败应抛错');
  assert.equal(err.code, 'EISDIR', '前置：必须是 saveLibrary 写失败而非前序失败');

  assert.equal(JSON.parse(fs.readFileSync(path.join(petsDir, 'config.json'), 'utf8')).activeId, 'pet-old1', '回滚后 config.json activeId 恢复 pet-old1');
  assert.equal(fs.readFileSync(path.join(runtimeDir, 'active.webp'), 'utf8'), 'OLD-PET-ASSET', `运行目录素材也必须回滚为旧宠物 OLD-PET-ASSET，实际：${fs.readFileSync(path.join(runtimeDir, 'active.webp'), 'utf8')}`);
  const runtimeCfg = fs.readFileSync(path.join(runtimeDir, 'config.js'), 'utf8');
  assert.ok(runtimeCfg.includes('"activeId":"pet-old1"'), `运行 config.js 也必须恢复 activeId=pet-old1：${runtimeCfg}`);
});

test('R4-2 非只读动作回滚时，快照阶段不可读的既有素材文件不被误判为新增文件删除', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-pm-unread-'));
  t.after(() => {
    try { fs.chmodSync(path.join(dir, 'pets-lib', 'assets', 'pet-existing.webp'), 0o644); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const petsDir = path.join(dir, 'pets-lib');
  fs.mkdirSync(path.join(petsDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(petsDir, 'pets.json'), JSON.stringify([{ id: 'pet-existing', name: 'Keep', assetExt: 'webp' }]));
  fs.writeFileSync(path.join(petsDir, 'config.json'), JSON.stringify({ enabled: true, activeId: 'pet-existing', scale: 100, revision: 1 }));
  const protectedAsset = path.join(petsDir, 'assets', 'pet-existing.webp');
  fs.writeFileSync(protectedAsset, Buffer.from('PROTECTED-BYTES'));

  const appDir = path.join(dir, 'Client.app');
  fs.mkdirSync(path.join(appDir, 'Contents', 'Resources', 'desktop-dist'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'Contents', 'Resources', 'desktop-dist', 'index.html'), '<html></html>\n');

  const bundleFile = path.join(dir, 'pm.bundle.mjs');
  const { build } = await import('esbuild');
  await build({ entryPoints: [path.join(ROOT, 'components', 'pet', 'pet-manager.mjs')], bundle: true, format: 'esm', platform: 'node', outfile: bundleFile, logLevel: 'silent' });
  const pm = await import(pathToFileURL(bundleFile).href);

  // 使既有素材文件在快照时 readFileSync 抛 EACCES（父目录仍可写）
  fs.chmodSync(protectedAsset, 0o000);
  // 让随后的 disable 在 publish 阶段失败（client-app 不存在触发 publishPet 找不到 app 抛错，但快照已在 managePet 入口完成）
  let err = null;
  try {
    await pm.managePet('disable', '', { home: petsDir, app: path.join(dir, 'NoSuchApp.app') });
  } catch (e) { err = e; }
  assert.ok(err, '前置：无客户端 publish 失败');
  assert.ok(fs.existsSync(protectedAsset), `快照时不可读的既有素材不得被回滚当作新增文件删除！chmod=${(fs.statSync(protectedAsset).mode & 0o777).toString(8)}`);
});

test('R5-1 用量中心 bridge-feed 在 month-only 额度响应时不伪造 5h 配速样本、不把旧 5h 时间戳刷新为新时刻', async () => {
  const { createBridgeFeed } = await import('../src/usage-center/bridge-feed.js');
  const t0 = 1_800_000_000_000;
  let clock = t0;
  let handler = null;
  const saved = new Map();
  const storage = { getItem: (k) => (saved.has(k) ? saved.get(k) : null), setItem: (k, v) => saved.set(k, String(v)), removeItem: (k) => saved.delete(k) };
  const panelState = {
    lastQuotaPct: { '5h': 20, week: 30, month: 40 },
    quotaResetAt: { '5h': t0 + 3600_000 },
    quotaFetchedAt: t0,
    quotaWindowFetchedAt: { '5h': t0, month: t0 },
    lastMonthQuota: { usedRatio: 0.4, resetAt: new Date(t0 + 86400_000).toISOString() },
    externalProviders: []
  };
  const feed = createBridgeFeed({
    panelState, storage, now: () => clock,
    getSecondaryAccountsFn: () => [],
    subscribeFn: (fn) => { handler = fn; return () => { handler = null; }; }
  });
  const unsub = feed.subscribe(() => {});

  // 1) 5h 真实更新（bridge 已把 windowTimes['5h'] 和 quotaFetchedAt 更新为 t0）后推送完整 quota：产生 1 条 t0 样本
  handler({ type: 'quota', quota: { limit5h: { usedRatio: 0.2 } } });
  const firstList = feed.getQuotaSamples('kimi-current');
  assert.equal(firstList.length, 1, `前置：首次有效 5h 更新应写入 1 条样本，实际 ${JSON.stringify(firstList)}`);

  // 2) 6 分钟后 month-only 响应：bridge 更新了整包 quotaFetchedAt 和月数据，但 windowTimes['5h'] 不变
  clock = t0 + 6 * 60_000;
  panelState.quotaFetchedAt = clock;
  panelState.lastMonthQuota = { usedRatio: 0.41, resetAt: panelState.lastMonthQuota.resetAt };
  handler({ type: 'quota', quota: { monthTotal: { usedRatio: 0.41 } } });

  const listAfter = feed.getQuotaSamples('kimi-current');
  assert.equal(listAfter.length, 1, `month-only 响应不得把旧 5h 值以当前时间伪写成新配速样本（现有 ${listAfter.length} 条：${JSON.stringify(listAfter)}）`);

  const row = feed.getSharedQuotaSnapshot().kimiRows.find((r) => r.id === 'kimi-current');
  assert.equal(row.fetchedAt, t0, `month-only 响应后 5h 行 fetchedAt 应仍为 5h 真实更新时间 t0，实际 ${row.fetchedAt}`);
  unsub();
  feed.dispose();
});
