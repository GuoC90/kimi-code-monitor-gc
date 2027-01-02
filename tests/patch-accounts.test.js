// Node 侧副账号工具（src/panel-app/patch/accounts.mjs）的行为测试。
// 背景：api.kimi.com 无 CORS，桌面面板无法直连额度接口，授权/刷新/拉取全在
// Node 侧，面板只读 quota-accounts.js 快照——这里守住这条链路的口径。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  runDeviceFlow,
  pollAccounts,
  quotaPct,
  renderQuotaAccountsJs,
  nextDefaultLabel,
  setFetchImpl,
  setInspectListenerForTest
} from '../src/panel-app/patch/accounts.mjs';

function makeHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-accounts-'));
}

function jsonResponse(status, data) {
  return { ok: status >= 200 && status < 300, status, json: async () => data };
}

// 按 URL 子串路由的 fetch 替身（/api/v1/meta 默认回 seedKap 的 server_id=s1，可被显式路由覆盖）
function makeFetch(routes) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    for (const [match, responder] of routes) {
      if (!String(url).includes(match)) continue;
      return typeof responder === 'function' ? responder(options, String(url)) : responder;
    }
    if (String(url).endsWith('/api/v1/meta')) {
      return jsonResponse(200, { code: 0, data: { server_id: 's1' } });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  impl.calls = calls;
  impl.callsTo = (match) => calls.filter((call) => call.url.includes(match));
  return impl;
}

function grantType(options) {
  return new URLSearchParams(options.body || '').get('grant_type');
}

// 与真实 API 响应一致：裸顶层键（无 data 包装，2026-10-06 实测）
function usagesBody({ fiveHourUsed = 40, weekUsed = 25 } = {}) {
  return {
    usage: { limit: 100, used: weekUsed, remaining: 100 - weekUsed, resetTime: '2026-10-13T09:45:31Z' },
    limits: [{
      window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' },
      detail: { limit: 100, used: fiveHourUsed, resetTime: '2026-10-06T12:45:31Z' }
    }],
    booster_wallet: { status: 'STATUS_ACTIVE', balance: { amountLeft: 500_000_000 } }
  };
}

function seedAccount(home, patch = {}) {
  const dir = path.join(home, 'kcm');
  fs.mkdirSync(dir, { recursive: true });
  const state = {
    version: 1,
    deviceId: 'dev-test',
    accounts: [{
      id: 'kimi-test-1',
      label: '副',
      access_token: 'at-old',
      refresh_token: 'rt-old',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      needsReauth: false,
      ...patch
    }]
  };
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify(state));
  return state;
}

function readSnapshot(out) {
  const js = fs.readFileSync(out, 'utf8');
  const fakeWindow = {};
  new Function('window', js)(fakeWindow);
  return fakeWindow.__kcmQuotaAccounts;
}

test('设备流：pending 一轮后成功；prompt 带出授权码与白名单校验后的授权页', async () => {
  let tokenCalls = 0;
  const fetchMock = makeFetch([
    ['device_authorization', jsonResponse(200, {
      device_code: 'dev-1', user_code: 'ABCD-EFGH',
      verification_uri_complete: 'https://auth.kimi.com/device?code=ABCD-EFGH',
      expires_in: 900, interval: 0
    })],
    ['/api/oauth/token', (options) => {
      tokenCalls += 1;
      assert.equal(grantType(options), 'urn:ietf:params:oauth:grant-type:device_code');
      return tokenCalls === 1
        ? jsonResponse(400, { error: 'authorization_pending' })
        : jsonResponse(200, { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600 });
    }]
  ]);
  setFetchImpl(fetchMock);
  const prompts = [];
  const token = await runDeviceFlow({
    deviceId: 'dev-test',
    onPrompt: (p) => prompts.push(p),
    sleep: async () => {}
  });
  assert.equal(token.access_token, 'at-1');
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].userCode, 'ABCD-EFGH');
  assert.equal(tokenCalls, 2, 'pending 后继续轮询');
});

test('设备流：slow_down 间隔 +5s；expired_token 映射为超时', async () => {
  let tokenCalls = 0;
  const fetchMock = makeFetch([
    ['device_authorization', jsonResponse(200, {
      device_code: 'dev-1', user_code: 'X', expires_in: 900, interval: 0,
      verification_uri_complete: 'https://auth.kimi.com/device'
    })],
    ['/api/oauth/token', () => {
      tokenCalls += 1;
      if (tokenCalls === 1) return jsonResponse(400, { error: 'slow_down' });
      return jsonResponse(400, { error: 'expired_token' });
    }]
  ]);
  setFetchImpl(fetchMock);
  const intervals = [];
  await assert.rejects(
    () => runDeviceFlow({ deviceId: 'dev-test', sleep: async (ms) => { intervals.push(ms); } }),
    /授权已超时/
  );
  assert.deepEqual(intervals, [5000, 10000], 'interval 缺省 5s，slow_down 后 +5s');
});

test('设备流：授权页地址非白名单域名直接拒绝', async () => {
  const fetchMock = makeFetch([
    ['device_authorization', jsonResponse(200, {
      device_code: 'dev-1', user_code: 'X', expires_in: 900, interval: 0,
      verification_uri_complete: 'https://evil.example.com/device'
    })]
  ]);
  setFetchImpl(fetchMock);
  await assert.rejects(() => runDeviceFlow({ deviceId: 'dev-test' }), /不受信任/);
  assert.equal(fetchMock.callsTo('/api/oauth/token').length, 0, '不应进入轮询');
});

test('poll：临期先刷新（refresh_token 滚动保留）再拉额度，快照字段口径正确', async () => {
  const home = makeHome();
  const out = path.join(home, 'quota-accounts.js');
  // expires_at 已临近 → 必走刷新
  seedAccount(home, { expires_at: Math.floor(Date.now() / 1000) + 60 });
  const fetchMock = makeFetch([
    ['/api/oauth/token', (options) => {
      assert.equal(grantType(options), 'refresh_token');
      return jsonResponse(200, { access_token: 'at-new', expires_in: 3600 }); // 不发新 refresh_token
    }],
    ['/coding/v1/usages', (options) => {
      assert.equal(options.headers.Authorization, 'Bearer at-new');
      return jsonResponse(200, usagesBody());
    }]
  ]);
  setFetchImpl(fetchMock);
  const { oauthEntries: entries, errors } = await pollAccounts({ home, out });
  assert.deepEqual(errors, []);
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(entry.label, '副');
  assert.equal(entry.pct5h, 40);
  assert.equal(entry.pctWeek, 25);
  assert.equal(entry.reset5hMs, Date.parse('2026-10-06T12:45:31Z'));
  assert.equal(entry.wallet.status, 'STATUS_ACTIVE');
  assert.ok(entry.fetchedAt > 0);
  // 快照文件可直接执行且形状一致
  const snapshot = readSnapshot(out);
  assert.equal(snapshot.oauthAccounts[0].pct5h, 40);
  // refresh_token 滚动保留：state 里仍是旧的 rt
  const state = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'accounts.json'), 'utf8'));
  assert.equal(state.accounts[0].refresh_token, 'rt-old');
  assert.equal(state.accounts[0].access_token, 'at-new');
  // 0600 权限（posix）
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(home, 'kcm', 'accounts.json')).mode & 0o777, 0o600);
  }
});

test('poll：刷新被拒（invalid_grant）→ needsReauth 落盘、token 清空、行降级', async () => {
  const home = makeHome();
  const out = path.join(home, 'quota-accounts.js');
  seedAccount(home, { expires_at: Math.floor(Date.now() / 1000) - 10 });
  const fetchMock = makeFetch([
    ['/api/oauth/token', jsonResponse(400, { error: 'invalid_grant' })]
  ]);
  setFetchImpl(fetchMock);
  const { oauthEntries: entries } = await pollAccounts({ home, out });
  assert.equal(entries[0].needsReauth, true);
  assert.equal(entries[0].pct5h, null);
  const state = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'accounts.json'), 'utf8'));
  assert.equal(state.accounts[0].needsReauth, true);
  assert.equal(state.accounts[0].refresh_token, '', '失效 refresh_token 应清除');
});

test('poll：额度 401 → needsReauth；单账号失败不拖垮其他账号', async () => {
  const home = makeHome();
  const out = path.join(home, 'quota-accounts.js');
  seedAccount(home, {});
  // 第二个账号：健康
  const statePath = path.join(home, 'kcm', 'accounts.json');
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  state.accounts.push({
    id: 'kimi-test-2', label: '账户 2', access_token: 'at-2', refresh_token: 'rt-2',
    expires_at: Math.floor(Date.now() / 1000) + 3600, needsReauth: false
  });
  fs.writeFileSync(statePath, JSON.stringify(state));
  const fetchMock = makeFetch([
    ['/coding/v1/usages', (options) => options.headers.Authorization === 'Bearer at-old'
      ? jsonResponse(401, {})
      : jsonResponse(200, usagesBody({ fiveHourUsed: 10 }))]
  ]);
  setFetchImpl(fetchMock);
  const { oauthEntries: entries, errors } = await pollAccounts({ home, out });
  assert.deepEqual(errors, []);
  assert.equal(entries[0].needsReauth, true, '401 的账号标失效');
  assert.equal(entries[1].pct5h, 10, '第二个账号正常出数');
});

test('poll：网络错误不标 needsReauth（瞬时失败账号行给空值，保留重试）', async () => {
  const home = makeHome();
  const out = path.join(home, 'quota-accounts.js');
  seedAccount(home, {});
  setFetchImpl(makeFetch([['/coding/v1/usages', () => { throw new Error('network down'); }]]));
  const { oauthEntries: entries, errors } = await pollAccounts({ home, out });
  assert.equal(errors.length, 1);
  assert.equal(entries[0].needsReauth, false, '网络错误不应误标失效');
  assert.equal(entries[0].pct5h, null);
});

test('默认标签：副 → 副2 → 副3 递增，不再退化成「账户 1」', () => {
  assert.equal(nextDefaultLabel([]), '副');
  assert.equal(nextDefaultLabel([{ label: '自定义名' }]), '副', '自定义名不占用默认名');
  assert.equal(nextDefaultLabel([{ label: '副' }]), '副2');
  assert.equal(nextDefaultLabel([{ label: '副' }, { label: '副2' }]), '副3');
  assert.equal(nextDefaultLabel([{ label: '副' }, { label: '副2' }, { label: '副3' }]), '副4');
  assert.equal(nextDefaultLabel([{ label: '副' }, { label: '副3' }]), '副2', '中间空位可复用');
  assert.equal(nextDefaultLabel([{ label: '副' }, { label: '副2' }, { label: '副2' }]), '副3', '重名按占用处理');
});

test('poll：三个账号按顺序全量出数，中间账号网络失败不拖垮其他账号', async () => {
  const home = makeHome();
  const out = path.join(home, 'quota-accounts.js');
  const dir = path.join(home, 'kcm');
  fs.mkdirSync(dir, { recursive: true });
  const account = (n, label) => ({
    id: `kimi-test-${n}`, label, access_token: `at-${n}`, refresh_token: `rt-${n}`,
    expires_at: Math.floor(Date.now() / 1000) + 3600, needsReauth: false
  });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({
    version: 1, deviceId: 'dev-test',
    accounts: [account(1, '副'), account(2, '副2'), account(3, '副3')]
  }));
  const fetchMock = makeFetch([
    ['/coding/v1/usages', (options) => {
      const token = options.headers.Authorization;
      if (token === 'Bearer at-2') throw new Error('network down');
      return jsonResponse(200, usagesBody({ fiveHourUsed: token === 'Bearer at-1' ? 10 : 70 }));
    }]
  ]);
  setFetchImpl(fetchMock);
  const { oauthEntries: entries, errors } = await pollAccounts({ home, out });
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.map((e) => e.label), ['副', '副2', '副3']);
  assert.equal(entries[0].pct5h, 10);
  assert.equal(entries[1].pct5h, null, '失败账号行给空值');
  assert.equal(entries[1].needsReauth, false, '网络错误不标失效');
  assert.equal(entries[2].pct5h, 70, '排在失败账号后面的账号照常出数');
  assert.equal(errors.length, 1);
  assert.equal(readSnapshot(out).oauthAccounts.length, 3);
});

test('quotaPct：used 缺省时用 limit - remaining（与扩展同口径）', () => {
  assert.equal(quotaPct({ limit: '100', used: '20' }), 20);
  assert.equal(quotaPct({ limit: '100', remaining: '80' }), 20);
  assert.equal(quotaPct({ limit: '0', used: '0' }), null);
  assert.equal(quotaPct(null), null);
});

test('renderQuotaAccountsJs：产出可直接执行的全局赋值脚本', () => {
  const js = renderQuotaAccountsJs([{ id: 'a', label: '副', pct5h: 1 }]);
  assert.ok(js.startsWith('window.__kcmQuotaAccounts = '));
  const fakeWindow = {};
  new Function('window', js)(fakeWindow);
  assert.equal(fakeWindow.__kcmQuotaAccounts.accounts[0].label, '副');
});

test('poll：兼容 { data } 包装形状（与裸顶层键同结果）', async () => {
  const home = makeHome();
  const out = path.join(home, 'quota-accounts.js');
  seedAccount(home, {});
  setFetchImpl(makeFetch([
    ['/coding/v1/usages', jsonResponse(200, { data: usagesBody({ fiveHourUsed: 33 }) })]
  ]));
  const { oauthEntries: entries } = await pollAccounts({ home, out });
  assert.equal(entries[0].pct5h, 33);
});

test('poll：快照写入失败不阻断（权限问题只警告），账号状态照常落盘', async () => {
  const home = makeHome();
  seedAccount(home, {});
  setFetchImpl(makeFetch([['/coding/v1/usages', jsonResponse(200, usagesBody())]]));
  // out 指向不存在的目录且无权限创建的路径
  const { oauthEntries: entries } = await pollAccounts({ home, out: '/dev/null/impossible/quota-accounts.js' });
  assert.equal(entries[0].pct5h, 40, '拉取结果不受快照写入失败影响');
});

test('poll：搬运宠物安装暂存产物到 desktop-dist（App 管理权限过桥）', async () => {
  const home = makeHome();
  // 假的客户端目录结构
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-app-'));
  const kcmDir = path.join(app, 'Contents', 'Resources', 'desktop-dist', 'kcm');
  fs.mkdirSync(kcmDir, { recursive: true });
  process.env.KIMI_CODE_APP_DIR = app;
  // home 暂存里有待搬运的宠物产物
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  fs.writeFileSync(path.join(home, 'kcm', 'pending-pet.js'), 'window.__kcmPendingPet = {"name":"T"};\n');
  try {
    const { bridgePendingPet } = await import('../src/panel-app/patch/accounts.mjs');
    bridgePendingPet(home);
    const target = path.join(kcmDir, 'pending-pet.js');
    assert.ok(fs.existsSync(target), '应搬进 desktop-dist/kcm/');
    assert.ok(fs.readFileSync(target, 'utf8').includes('__kcmPendingPet'));
    // 内容相同不重复写（mtime 不变）
    const mtime = fs.statSync(target).mtimeMs;
    bridgePendingPet(home);
    assert.equal(fs.statSync(target).mtimeMs, mtime);
  } finally {
    delete process.env.KIMI_CODE_APP_DIR;
    fs.rmSync(app, { recursive: true, force: true });
  }
});

function seedKap(home, port = 61234) {
  const dir = path.join(home, "server", "instances");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "inst1.json"), JSON.stringify({
    server_id: "s1", pid: process.pid, host: "127.0.0.1", port, started_at: Date.now(), heartbeat_at: Date.now()
  }));
  fs.writeFileSync(path.join(home, "server.token"), "kap-secret-token\n");
}

function kfcProvider(id = "Kimi For Coding") {
  return { id, type: "kimi", base_url: "https://api.kimi.com/coding/v1", has_api_key: true, status: "connected" };
}

test("poll provider 渠道：只给 Kimi provider 出额度行、用各自 api_key、与 OAuth 同 userId 不重复且不落 key", async () => {
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  seedKap(home);
  seedAccount(home, {}); // OAuth 「副」token at-old，userId 与 KFC key 相同
  const fetchMock = makeFetch([
    ["/api/v1/providers/Kimi%20For%20Coding", jsonResponse(200, { code: 0, data: { id: "Kimi For Coding", api_key: "kfc-secret-key" } })],
    ["/api/v1/providers", jsonResponse(200, { code: 0, data: { items: [
      { id: "managed:kimi-code", type: "kimi", base_url: "https://api.kimi.com/coding/v1" },
      kfcProvider(),
      { id: "DeepSeek", type: "openai", base_url: "https://api.deepseek.com", has_api_key: true }
    ] } })],
    ["/api/v1/oauth/userinfo", (options, url) => {
      assert.ok(!url.includes("provider="), "主账号 userinfo 不带 provider 参数");
      return jsonResponse(200, { code: 0, data: { kind: "ok", userInfo: { userId: "main-user" } } });
    }],
    ["/coding/v1/usages", (options) => {
      const auth = options.headers.Authorization;
      assert.notEqual(auth, "Bearer kap-secret-token", "上游 usages 不得用 kap token");
      if (auth === "Bearer kfc-secret-key") {
        const body = usagesBody({ fiveHourUsed: 12, weekUsed: 34 });
        body.booster_wallet.userId = "kfc-user";
        return jsonResponse(200, body);
      }
      if (auth === "Bearer at-old") {
        const body = usagesBody({ fiveHourUsed: 88, weekUsed: 99 });
        body.booster_wallet.userId = "kfc-user";
        return jsonResponse(200, body);
      }
      throw new Error("unexpected auth: " + auth);
    }]
  ]);
  setFetchImpl(fetchMock);
  const { entries } = await pollAccounts({ home, out });
  assert.equal(entries.length, 1, "只有 Kimi For Coding 一个 provider 额度行");
  assert.equal(entries[0].label, "Kimi For Coding");
  assert.equal(entries[0].id, "provider:Kimi For Coding");
  assert.equal(entries[0].pct5h, 12);
  assert.equal(entries[0].pctWeek, 34);
  assert.equal(entries[0].reset5hMs, Date.parse("2026-10-06T12:45:31Z"));
  assert.equal(entries[0].userId, "kfc-user");
  const snapshot = readSnapshot(out);
  assert.equal(snapshot.accounts.length, 1, "快照 accounts 是 provider 额度行");
  assert.equal(snapshot.oauthAccounts.length, 1, "快照 oauthAccounts 保留 OAuth 记录");
  assert.equal(snapshot.oauthAccounts[0].label, "副");
  assert.ok(!fetchMock.calls.some((c) => c.url.includes("api.deepseek.com")), "DeepSeek 不拉额度也不进额度区");

  const snapshotText = fs.readFileSync(out, "utf8");
  assert.ok(!snapshotText.includes("kfc-secret-key"), "快照不落 api_key");
  assert.ok(!snapshotText.includes("kap-secret-token"), "快照不落 kap token");
  const cacheFile = path.join(home, "kcm", "provider-quota-cache.json");
  assert.ok(!fs.existsSync(cacheFile) || !fs.readFileSync(cacheFile, "utf8").includes("kfc-secret-key"), "缓存不落 api_key");
});

test("poll provider 渠道：按 userId 去重、跳过与主账号同 userId 的 provider、无 api_key 走 kap oauth 通路", async () => {
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  seedKap(home);
  const fetchMock = makeFetch([
    ["/api/v1/providers/P1", jsonResponse(200, { data: { id: "P1", api_key: "key-p1" } })],
    ["/api/v1/providers/P2", jsonResponse(200, { data: { id: "P2", api_key: "key-p2" } })],
    ["/api/v1/providers", jsonResponse(200, { data: { items: [
      kfcProvider("P1"), kfcProvider("P2"), { id: "POauth", type: "kimi", base_url: "https://api.kimi.com/coding/v1", has_api_key: false }
    ] } })],
    ["/api/v1/oauth/userinfo", (options, url) => {
      if (url.includes("provider=POauth")) return jsonResponse(200, { data: { userInfo: { userId: "main-user" } } });
      return jsonResponse(200, { data: { userInfo: { userId: "main-user" } } });
    }],
    ["/api/v1/oauth/usage", (options, url) => {
      assert.ok(url.includes("provider=POauth"), "OAuth provider 走 kap usage 且带 provider 参数");
      return jsonResponse(200, { data: { kind: "ok", quota: { usages: {
        limit5h: { usedRatio: 0.5, resetAt: "2026-12-23T06:00:00Z" },
        limit7d: { usedRatio: 0.25, resetAt: "2026-12-29T06:00:00Z" }
      } } } });
    }],
    ["/coding/v1/usages", (options) => {
      const body = usagesBody({ fiveHourUsed: 10, weekUsed: 20 });
      body.booster_wallet.userId = options.headers.Authorization === "Bearer key-p1" ? "dup-user" : (options.headers.Authorization === "Bearer key-p2" ? "dup-user" : "main-user");
      return jsonResponse(200, body);
    }]
  ]);
  setFetchImpl(fetchMock);
  const { entries } = await pollAccounts({ home, out });
  assert.equal(entries.length, 1, "同 userId 合并成一行，与主账号同 userId 的 OAuth provider 被剔除");
  assert.equal(entries[0].label, "P1");
});

test("poll provider 渠道：删 provider 立即消失；kap 不可达保留旧行；401 标 needsReauth", async () => {
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  seedKap(home);
  let items = [kfcProvider()];
  let listFails = false;
  let keyStatus = 200;
  const fetchMock = makeFetch([
    ["/api/v1/providers/Kimi%20For%20Coding", jsonResponse(200, { data: { id: "Kimi For Coding", api_key: "key-kfc" } })],
    ["/api/v1/providers", () => {
      if (listFails) throw new Error("kap restarting");
      return jsonResponse(200, { data: { items } });
    }],
    ["/api/v1/oauth/userinfo", jsonResponse(200, { data: { userInfo: { userId: "main-user" } } })],
    ["/coding/v1/usages", () => keyStatus === 200 ? jsonResponse(200, { ...usagesBody(), booster_wallet: { userId: "u-kfc" } }) : jsonResponse(keyStatus, {})]
  ]);
  setFetchImpl(fetchMock);

  let res = await pollAccounts({ home, out });
  assert.equal(res.entries.length, 1);

  items = [];
  res = await pollAccounts({ home, out });
  assert.equal(res.entries.length, 0, "客户端删掉 provider 后快照立即移除该行");
  assert.equal(readSnapshot(out).accounts.length, 0);

  items = [kfcProvider()];
  res = await pollAccounts({ home, out });
  assert.equal(res.entries.length, 1, "客户端新增 provider 后下一轮自动出现");

  listFails = true;
  res = await pollAccounts({ home, out });
  assert.equal(res.entries.length, 1, "kap 短暂不可达时保留已有 provider 行，不清空");
  assert.equal(res.entries[0].pct5h, 40);

  listFails = false;
  keyStatus = 401;
  res = await pollAccounts({ home, out });
  assert.equal(res.entries.length, 1);
  assert.equal(res.entries[0].needsReauth, true, "provider key 失效标需重新授权");
  assert.equal(res.entries[0].pctMonth, null, "需重新授权行不伪造月额度");
  assert.equal(res.entries[0].resetMonthMs, null);
});

test("provider apiKey 分支提取月总额度 limit_month_total（used_ratio/reset_time），缺失时给 null", async () => {
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  seedKap(home);
  let includeMonth = true;
  const monthReset = "2027-01-05T00:00:00Z";
  const fetchMock = makeFetch([
    ["/api/v1/providers/Kimi%20For%20Coding", jsonResponse(200, { data: { id: "Kimi For Coding", api_key: "key-m" } })],
    ["/api/v1/providers", jsonResponse(200, { data: { items: [kfcProvider()] } })],
    ["/api/v1/oauth/userinfo", jsonResponse(200, { data: { userInfo: { userId: "main-user" } } })],
    ["/coding/v1/usages", () => {
      const body = {
        ...usagesBody({ fiveHourUsed: 11, weekUsed: 22 }),
        booster_wallet: { userId: "u-month" }
      };
      if (includeMonth) {
        body.usages = { limit_month_total: { used_ratio: 0.665, reset_time: monthReset }, limit_month_code: { used_ratio: 0.1 } };
      }
      return jsonResponse(200, body);
    }]
  ]);
  setFetchImpl(fetchMock);

  let res = await pollAccounts({ home, out });
  assert.equal(res.entries.length, 1);
  assert.ok(Math.abs(res.entries[0].pctMonth - 66.5) < 1e-9, `pctMonth 应取 limit_month_total 66.5，实得 ${res.entries[0].pctMonth}`);
  assert.equal(res.entries[0].resetMonthMs, Date.parse(monthReset));
  assert.equal(readSnapshot(out).accounts[0].resetMonthMs, Date.parse(monthReset));

  includeMonth = false;
  res = await pollAccounts({ home, out });
  assert.equal(res.entries[0].pctMonth, null, "接口未返回月额度时 pctMonth 为 null");
  assert.equal(res.entries[0].resetMonthMs, null);
});

test("provider 无 api_key 走 kap 分支时提取驼峰 monthTotal（usedRatio/resetAt）", async () => {
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  seedKap(home);
  const monthReset = "2027-01-06T08:00:00Z";
  const fetchMock = makeFetch([
    ["/api/v1/providers", jsonResponse(200, { data: { items: [
      { id: "POauth", type: "kimi", base_url: "https://api.kimi.com/coding/v1", has_api_key: false }
    ] } })],
    ["/api/v1/oauth/userinfo", (options, url) => url.includes("provider=POauth")
      ? jsonResponse(200, { data: { userInfo: { userId: "u-oauth-prov" } } })
      : jsonResponse(200, { data: { userInfo: { userId: "main-user" } } })],
    ["/api/v1/oauth/usage", jsonResponse(200, { data: { kind: "ok", quota: { usages: {
      limit5h: { usedRatio: 0.2, resetAt: "2026-12-23T18:00:00Z" },
      limit7d: { usedRatio: 0.3, resetAt: "2026-12-29T06:00:00Z" },
      monthTotal: { usedRatio: 0.42, resetAt: monthReset },
      monthCode: { usedRatio: 0.01, resetAt: monthReset }
    } } } })]
  ]);
  setFetchImpl(fetchMock);
  const { entries } = await pollAccounts({ home, out });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].pctMonth, 42, "kap 分支取 monthTotal.usedRatio×100");
  assert.equal(entries[0].resetMonthMs, Date.parse(monthReset));
});

test("OAuth fetchAccountEntry 快照 oauthAccounts 带月额度字段，needsReauth 行为 null", async () => {
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  const monthReset = "2027-01-05T00:00:00Z";
  seedAccount(home, { id: "a1", label: "副" });
  const fetchMock = makeFetch([
    ["/coding/v1/usages", jsonResponse(200, {
      ...usagesBody({ fiveHourUsed: 5, weekUsed: 10 }),
      usages: { limit_month_total: { used_ratio: 0.665, reset_time: monthReset } }
    })]
  ]);
  setFetchImpl(fetchMock);
  const { oauthEntries } = await pollAccounts({ home, out });
  assert.ok(Math.abs(oauthEntries[0].pctMonth - 66.5) < 1e-9);
  assert.equal(oauthEntries[0].resetMonthMs, Date.parse(monthReset));

  const home2 = makeHome();
  const out2 = path.join(home2, "quota-accounts.js");
  seedAccount(home2, { id: "a2", label: "副2", needsReauth: true });
  setFetchImpl(makeFetch([]));
  const res2 = await pollAccounts({ home: home2, out: out2 });
  assert.equal(res2.oauthEntries[0].needsReauth, true);
  assert.equal(res2.oauthEntries[0].pctMonth, null);
  assert.equal(res2.oauthEntries[0].resetMonthMs, null);
});

test("watch 单实例锁判定：存活且心跳新鲜不重复拉起，过期/死进程可拉起", async () => {
  const { isQuotaWatchLockFresh, KCM_VERSION } = await import("../src/panel-app/patch/accounts.mjs");
  const now = 1_000_000;
  assert.equal(isQuotaWatchLockFresh({ pid: 123, updatedAt: now - 10_000 }, now, () => true), true);
  assert.equal(isQuotaWatchLockFresh({ pid: 123, updatedAt: now - 130_000 }, now, () => true), false, "锁超时不再信任");
  assert.equal(isQuotaWatchLockFresh({ pid: 123, updatedAt: now - 10_000 }, now, () => false), false, "死进程锁不生效");
  assert.equal(isQuotaWatchLockFresh(null, now, () => true), false);

  const { ensureQuotaWatcher } = await import("../src/panel-app/patch/accounts.mjs");
  const home = makeHome();
  const spawned = [];
  const spawnImpl = (cmd, args, opts) => { spawned.push({ cmd, args, opts }); return { unref() {} }; };
  fs.mkdirSync(path.join(home, "kcm"), { recursive: true });
  assert.equal(ensureQuotaWatcher({ home, spawnImpl, now: Date.now() }), true, "无锁时拉起 watcher");
  assert.equal(spawned.length, 1);
  assert.ok(spawned[0].args.includes("watch"));
  assert.equal(spawned[0].opts.detached, true);
  fs.writeFileSync(path.join(home, "kcm", "quota-watch.lock"), JSON.stringify({ pid: 4242, version: KCM_VERSION, updatedAt: Date.now() }));
  assert.equal(ensureQuotaWatcher({ home, spawnImpl, now: Date.now(), isPidAlive: () => true }), false, "已有活跃 watcher 不重复拉起");
  assert.equal(spawned.length, 1);
});

test('并发安全：poll 在途网络等待时 remove/rename 不被旧快照覆盖，副2不复活', async () => {
  const { updateAccountsState } = await import('../src/panel-app/patch/accounts.mjs');
  const home = makeHome();
  const out = path.join(home, 'quota-accounts.js');
  seedAccount(home, {});
  const stPath = path.join(home, 'kcm', 'accounts.json');
  const st = JSON.parse(fs.readFileSync(stPath, 'utf8'));
  st.accounts.push({ id: 'acc-fu2', label: '副2', access_token: 'at-2', refresh_token: 'rt-2', expires_at: Math.floor(Date.now() / 1000) + 3600, needsReauth: false });
  fs.writeFileSync(stPath, JSON.stringify(st));

  let enteredNetwork;
  const entered = new Promise((r) => { enteredNetwork = r; });
  let releaseNetwork;
  const gate = new Promise((r) => { releaseNetwork = r; });
  setFetchImpl(async (url, options = {}) => {
    if (String(url).includes('/coding/v1/usages')) {
      if (options.headers.Authorization === 'Bearer at-old') {
        enteredNetwork();
        await gate;
      }
      return jsonResponse(200, usagesBody({ fiveHourUsed: 15 }));
    }
    throw new Error('unexpected fetch ' + url);
  });

  const polling = pollAccounts({ home, out });
  await entered;
  // poll 卡在 usages 请求期间，另一个进程执行 remove 2 + rename 1
  await updateAccountsState(home, (s) => {
    s.accounts = s.accounts.filter((a) => a.id !== 'acc-fu2');
    s.accounts.find((a) => a.id === 'kimi-test-1').label = '改名后的副';
  });
  releaseNetwork();
  await polling;
  const after = JSON.parse(fs.readFileSync(stPath, 'utf8'));
  assert.equal(after.accounts.length, 1, '并发 remove 的账号绝不因 poll 写回而复活');
  assert.equal(after.accounts[0].label, '改名后的副', '并发 rename 不被旧 label 覆盖');
});

test('watcher 并发预留原子性：连续两次 ensure 只拉起一个子进程，过期预留可替换', async () => {
  const { ensureQuotaWatcher } = await import('../src/panel-app/patch/accounts.mjs');
  const home = makeHome();
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  let realNow = Date.now();
  const spawned = [];
  const spawnImpl = (cmd, args) => { spawned.push(args); return { unref() {} }; };
  assert.equal(ensureQuotaWatcher({ home, spawnImpl, now: realNow }), true);
  assert.equal(ensureQuotaWatcher({ home, spawnImpl, now: realNow }), false, '第二次调用看到原子预留直接放弃');
  assert.equal(spawned.length, 1);
  // 模拟预留未成活（pid=0 且超时）→ 允许下一次替换拉起
  realNow += 60_000;
  assert.equal(ensureQuotaWatcher({ home, spawnImpl, now: realNow }), true, '孤儿预留超时可替换');
  assert.equal(spawned.length, 2);
});

test('runQuotaWatcher 行为：默认间隔串行无重叠、客户端消失自停并清锁、24h 上限、卸载 tombstone 不重建锁', async () => {
  const { runQuotaWatcher } = await import('../src/panel-app/patch/accounts.mjs');
  const mkClientHome = () => {
    const home = makeHome();
    fs.mkdirSync(path.join(home, 'server', 'instances'), { recursive: true });
    fs.writeFileSync(path.join(home, 'server', 'instances', 'i.json'), JSON.stringify({ pid: 777, port: 60001, heartbeat_at: 1 }));
    return home;
  };

  // 1) 客户端先存活后消失：默认间隔（15s）下开始时间间隔 >= 15s 且无重叠，消失 120s 后退出清锁
  {
    const home = mkClientHome();
    let fakeNow = 1_000_000;
    let alive = true;
    const starts = [];
    let active = 0;
    let maxActive = 0;
    await runQuotaWatcher({
      home, out: '',
      now: () => fakeNow,
      isPidAlive: () => alive,
      pollImpl: async () => {
        active += 1; maxActive = Math.max(maxActive, active);
        starts.push(fakeNow);
        fakeNow += 2_000; // 模拟 2s 请求耗时
        active -= 1;
      },
      sleepImpl: async (ms) => { fakeNow += ms; if (fakeNow - starts[0] > 50_000) alive = false; }
    });
    assert.equal(maxActive, 1, '绝不重叠拉取');
    assert.ok(starts.length >= 2);
    for (let i = 1; i < starts.length; i += 1) assert.ok(starts[i] - starts[i - 1] >= 15_000, '默认开始间隔 >= 15s，实际 ' + (starts[i] - starts[i - 1]));
    assert.equal(fs.existsSync(path.join(home, 'kcm', 'quota-watch.lock')), false, '退出清理锁文件');
  }

  // 2) 24h 上限
  {
    const home = mkClientHome();
    let fakeNow = 0;
    let ticks = 0;
    await runQuotaWatcher({
      home, now: () => fakeNow, isPidAlive: () => true,
      pollImpl: async () => { ticks += 1; },
      sleepImpl: async (ms) => { fakeNow += ms; }
    });
    assert.ok(fakeNow >= 24 * 3600 * 1000, '跑满 24h 自停');
    assert.ok(ticks > 1000 && ticks < 7000);
    assert.equal(fs.existsSync(path.join(home, 'kcm', 'quota-watch.lock')), false);
  }

  // 3) poll 在途发生卸载（tombstone + 删锁）：watcher 退出且不把锁重新留在盘上
  {
    const home = mkClientHome();
    let fakeNow = 0;
    let ticks = 0;
    await runQuotaWatcher({
      home, now: () => fakeNow, isPidAlive: () => true,
      pollImpl: async () => {
        ticks += 1;
        fs.writeFileSync(path.join(home, 'kcm', 'redeploy-disabled'), '');
        fs.rmSync(path.join(home, 'kcm', 'quota-watch.lock'), { force: true });
      },
      sleepImpl: async (ms) => { fakeNow += ms; }
    });
    assert.equal(ticks, 1, '卸载后不再继续拉取');
    assert.equal(fs.existsSync(path.join(home, 'kcm', 'quota-watch.lock')), false, '卸载后锁不被重建残留');
  }
});

test('refresh 成功但 usages 网络失败时，新轮换 token 仍持久化到 accounts.json', async () => {
  const home = makeHome();
  const out = path.join(home, 'quota-accounts.js');
  seedAccount(home, { expires_at: Math.floor(Date.now() / 1000) - 10 });
  const fetchMock = makeFetch([
    ['/api/oauth/token', jsonResponse(200, { access_token: 'at-refreshed', refresh_token: 'rt-rotated', expires_in: 3600 })],
    ['/coding/v1/usages', () => { throw new Error('network down after refresh'); }]
  ]);
  setFetchImpl(fetchMock);
  await pollAccounts({ home, out });
  const st = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'accounts.json'), 'utf8'));
  assert.equal(st.accounts[0].access_token, 'at-refreshed', 'usages 失败不丢已刷新的 access_token');
  assert.equal(st.accounts[0].refresh_token, 'rt-rotated', 'usages 失败不丢已轮换的 refresh_token');
  assert.notEqual(st.accounts[0].needsReauth, true);
});

test('ensureQuotaWatcher 陈旧锁替换在互斥锁内完成且不留锁目录，新预留只 spawn 一次', async () => {
  const { ensureQuotaWatcher } = await import('../src/panel-app/patch/accounts.mjs');
  const home = makeHome();
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  const nowMs = Date.now();
  fs.writeFileSync(path.join(home, 'kcm', 'quota-watch.lock'), JSON.stringify({ pid: 0, token: 'stale-token', updatedAt: nowMs - 60_000 }));
  const spawned = [];
  const spawnImpl = (cmd, args) => { spawned.push(args); return { unref() {} }; };
  assert.equal(ensureQuotaWatcher({ home, spawnImpl, now: nowMs }), true);
  assert.equal(ensureQuotaWatcher({ home, spawnImpl, now: nowMs }), false);
  assert.equal(spawned.length, 1);
  assert.equal(fs.existsSync(path.join(home, 'kcm', 'quota-watch-ensure.lock')), false, '互斥锁目录已释放');
  const lock = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'quota-watch.lock'), 'utf8'));
  const tokenIdx = spawned[0].indexOf('--watch-token');
  assert.ok(tokenIdx > 0 && spawned[0][tokenIdx + 1] === lock.token, '子进程拿到锁内同一 watch-token');
});

test("kap 令牌安全：meta server_id 不匹配或心跳过期时不发送 token、不拉 provider 额度", async () => {
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  seedKap(home);
  const fetchMock = makeFetch([
    ["/api/v1/meta", jsonResponse(200, { code: 0, data: { server_id: "SPOOFED" } })],
    ["/api/v1/providers", jsonResponse(200, { code: 0, data: { items: [kfcProvider()] } })]
  ]);
  setFetchImpl(fetchMock);
  let { entries } = await pollAccounts({ home, out });
  assert.equal(entries.length, 0, "server_id 不匹配不得带 token 拉 provider 额度");
  assert.ok(fetchMock.calls.every((c) => !c.options?.headers?.Authorization), "未验证通过前不得发 Authorization");

  const dir = path.join(home, "server", "instances");
  fs.writeFileSync(path.join(dir, "inst1.json"), JSON.stringify({
    server_id: "s1", pid: process.pid, host: "127.0.0.1", port: 61299,
    started_at: Date.now() - 300_000, heartbeat_at: Date.now() - 300_000
  }));
  const fetchMock2 = makeFetch([["/api/v1/providers", jsonResponse(200, { code: 0, data: { items: [kfcProvider()] } })]]);
  setFetchImpl(fetchMock2);
  ({ entries } = await pollAccounts({ home, out }));
  assert.equal(entries.length, 0, "过期心跳实例不得使用");
  assert.ok(!fetchMock2.calls.some((c) => c.url.includes("/api/v1/meta")), "过期心跳实例不应探 meta");
});

const restoreAccountsTestHooks = () => {
  setFetchImpl((...args) => fetch(...args));
  setInspectListenerForTest(null);
};

test("poll provider 渠道：kap /api/v1/meta 无 token 返回 40101 时，经端口属主与 SPA 外壳确认后带 token 复核 server_id 并恢复渠道行", async (t) => {
  t.after(restoreAccountsTestHooks);
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  seedKap(home);
  setInspectListenerForTest((port, pid) => ({ ok: port === 61234 && pid === process.pid, pid }));
  const calls = [];
  setFetchImpl(async (url, options = {}) => {
    const u = String(url);
    const auth = options.headers?.Authorization || '';
    calls.push({ url: u, auth });
    if (u === "http://127.0.0.1:61234/api/v1/meta") {
      return auth === "Bearer kap-secret-token"
        ? jsonResponse(200, { code: 0, data: { server_id: "s1" } })
        : { ok: false, status: 401, json: async () => ({ code: 40101, msg: "Unauthorized" }) };
    }
    if (u === "http://127.0.0.1:61234/") {
      return {
        ok: true, status: 200,
        text: async () => '<!doctype html><html><head><title>Kimi Code</title></head><body><script src="/boot.js"></script></body></html>'
      };
    }
    if (u.startsWith("http://127.0.0.1:61234/")) assert.equal(auth, "Bearer kap-secret-token", `本机 kap 请求必须携带 kap token：${u}`);
    if (u.endsWith("/api/v1/providers")) return jsonResponse(200, { code: 0, data: { items: [kfcProvider("KFC2")] } });
    if (u.includes("/api/v1/providers/KFC2")) return jsonResponse(200, { code: 0, data: { id: "KFC2", api_key: "key-kfc2" } });
    if (u.includes("/api/v1/oauth/userinfo")) return jsonResponse(200, { code: 0, data: { kind: "ok", userInfo: { userId: "main-user" } } });
    if (u.includes("/coding/v1/usages")) {
      assert.equal(auth, "Bearer key-kfc2", "上游 usages 使用 provider api_key");
      const body = usagesBody({ fiveHourUsed: 66, weekUsed: 6 });
      body.booster_wallet.userId = "user-kfc2";
      return jsonResponse(200, body);
    }
    throw new Error("unexpected fetch: " + u);
  });
  const { entries } = await pollAccounts({ home, out });
  assert.equal(entries.length, 1, "40101 鉴权实例应恢复拉取 provider 渠道行，而非回退空缓存");
  assert.equal(entries[0].label, "KFC2");
  assert.equal(entries[0].pct5h, 66);
  assert.deepEqual(calls.slice(0, 3).map((c) => [c.url, c.auth]), [
    ["http://127.0.0.1:61234/api/v1/meta", ""],
    ["http://127.0.0.1:61234/", ""],
    ["http://127.0.0.1:61234/api/v1/meta", "Bearer kap-secret-token"]
  ], "前置验证必须严格按 无token meta → 无token SPA → 带token meta 顺序执行");
});

test("poll provider 渠道：伪造完整 40101 + SPA 外壳但端口属主 PID 不符时绝不发送 kap token", async (t) => {
  t.after(restoreAccountsTestHooks);
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  seedKap(home);
  setInspectListenerForTest(() => ({ ok: false, reason: 'listener pid mismatch' }));
  const authedCalls = [];
  let providerCalls = 0;
  setFetchImpl(async (url, options = {}) => {
    const u = String(url);
    const auth = options.headers?.Authorization || '';
    if (auth) authedCalls.push({ url: u, auth });
    if (u.endsWith("/api/v1/meta")) {
      return { ok: false, status: 401, json: async () => ({ code: 40101, msg: "Unauthorized" }) };
    }
    if (u === "http://127.0.0.1:61234/") {
      return { ok: true, status: 200, text: async () => '<html><head><title>Kimi Code</title></head><body><script src="/boot.js"></script></body></html>' };
    }
    providerCalls += 1;
    return jsonResponse(200, { code: 0, data: { items: [kfcProvider()] } });
  });
  const { entries } = await pollAccounts({ home, out });
  assert.equal(entries.length, 0);
  assert.deepEqual(authedCalls, [], "端口监听属主不是实例 PID 时任何请求都不得携带 server.token");
  assert.equal(providerCalls, 0, "端口属主校验失败不得拉取 providers");
});

test("poll provider 渠道：40101 但 SPA 外壳不符时绝不发送 kap token", async (t) => {
  t.after(restoreAccountsTestHooks);
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  seedKap(home);
  setInspectListenerForTest(() => ({ ok: true, pid: process.pid }));
  const authedCalls = [];
  setFetchImpl(async (url, options = {}) => {
    const u = String(url);
    const auth = options.headers?.Authorization || '';
    if (auth) authedCalls.push({ url: u, auth });
    if (u.endsWith("/api/v1/meta")) {
      return { ok: false, status: 401, json: async () => ({ code: 40101, msg: "Unauthorized" }) };
    }
    if (u === "http://127.0.0.1:61234/") {
      return { ok: true, status: 200, text: async () => '<html><head><title>Fake Panel</title></head></html>' };
    }
    return jsonResponse(200, { code: 0, data: { items: [kfcProvider()] } });
  });
  const { entries } = await pollAccounts({ home, out });
  assert.equal(entries.length, 0);
  assert.deepEqual(authedCalls, [], "SPA 外壳未确认前任何请求都不得携带 server.token");
});

test("poll provider 渠道：40101 带 token meta 复核 server_id 不符时不拉 providers", async (t) => {
  t.after(restoreAccountsTestHooks);
  const home = makeHome();
  const out = path.join(home, "quota-accounts.js");
  seedKap(home);
  setInspectListenerForTest(() => ({ ok: true, pid: process.pid }));
  let providerCalls = 0;
  setFetchImpl(async (url, options = {}) => {
    const u = String(url);
    const auth = options.headers?.Authorization || '';
    if (u.endsWith("/api/v1/meta")) {
      return auth
        ? jsonResponse(200, { code: 0, data: { server_id: "SPOOFED" } })
        : { ok: false, status: 401, json: async () => ({ code: 40101, msg: "Unauthorized" }) };
    }
    if (u.endsWith("/")) {
      return { ok: true, status: 200, text: async () => '<html><head><title>Kimi Code</title></head><script src="/boot.js"></script></html>' };
    }
    providerCalls += 1;
    return jsonResponse(200, { code: 0, data: { items: [kfcProvider()] } });
  });
  const { entries } = await pollAccounts({ home, out });
  assert.equal(entries.length, 0);
  assert.equal(providerCalls, 0, "带 token 复核 server_id 不符时不得拉取 providers");
});
