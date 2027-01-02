import test from 'node:test';
import assert from 'node:assert/strict';
import { createKapUsageSource } from '../src/usage-center/kap-source.js';
import { wirePathOf } from '../src/session-files.js';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function requestHarness(handler) {
  const calls = [];
  let active = 0;
  let peak = 0;
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, signal: init.signal });
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 1));
    try {
      return await handler(String(url), init);
    } finally {
      active -= 1;
    }
  };
  return { fetchImpl, calls, peak: () => peak };
}

function pathOf(url) {
  return new URL(url, 'http://127.0.0.1:63970').searchParams.get('path');
}

function apiOf(url) {
  return new URL(url, 'http://127.0.0.1:63970').pathname;
}

function directoryResponse(entries) {
  return jsonResponse({ code: 0, data: { entries } });
}

function dir(name, path) {
  return { name, path, is_dir: true };
}

const sessionsRoot = '/home/test/.kimi-code/sessions';
const workspacePath = `${sessionsRoot}/wd_a-stock-bot_571cb7a75339`;
const sessionPath = `${workspacePath}/session_alpha`;
const agentsPath = `${sessionPath}/agents`;

function createTreeFetch(overrides = {}) {
  return requestHarness(url => {
    const api = apiOf(url);
    if (api === '/api/v1/meta') return jsonResponse({ data: { home_dir: '/home/test/.kimi-code' } });
    if (api !== '/api/v1/fs:browse') return jsonResponse({ error: 'unexpected' }, 500);
    const path = pathOf(url);
    if (overrides[path]) return overrides[path]();
    if (path === sessionsRoot) return directoryResponse([dir('wd_a-stock-bot_571cb7a75339', workspacePath)]);
    if (path === workspacePath) return directoryResponse([
      dir('session_alpha', sessionPath),
      dir('not-a-session', `${workspacePath}/not-a-session`)
    ]);
    if (path === agentsPath) return directoryResponse([
      dir('main', `${agentsPath}/main`),
      dir('agent-1', `${agentsPath}/agent-1`),
      { name: 'wire.jsonl', path: `${agentsPath}/wire.jsonl`, is_dir: false }
    ]);
    return jsonResponse({ error: 'missing' }, 404);
  });
}

test('kap 请求不注入 Authorization，并拒绝非回环 baseUrl', async () => {
  assert.throws(() => createKapUsageSource({ baseUrl: 'https://example.com' }), /回环|loopback/i);
  const tree = createTreeFetch();
  const source = createKapUsageSource({ fetchImpl: tree.fetchImpl, baseUrl: 'http://127.0.0.1:63970/' });
  assert.equal(await source.resolveHomeDir(), '/home/test/.kimi-code');
  assert.equal(source.getHomeDirSync(), '/home/test/.kimi-code');
  await source.resolveHomeDir();
  assert.equal(tree.calls.filter(call => apiOf(call.url) === '/api/v1/meta').length, 1);
  for (const call of tree.calls) {
    const names = Object.keys(call.headers).map(name => name.toLowerCase());
    assert.equal(names.includes('authorization'), false);
  }
});

test('resolveHomeDir 可从 fs:home 回退推导 .kimi-code', async () => {
  const harness = requestHarness(url => {
    if (apiOf(url) === '/api/v1/meta') return jsonResponse({ data: {} });
    if (apiOf(url) === '/api/v1/fs:home') return jsonResponse({ data: { home: '/Users/demo' } });
    return jsonResponse({}, 404);
  });
  const source = createKapUsageSource({ fetchImpl: harness.fetchImpl });
  assert.equal(await source.resolveHomeDir(), '/Users/demo/.kimi-code');
});

test('fetchRouteMaps 读取 config，且不会带出 api_key', async () => {
  const harness = requestHarness(url => {
    assert.equal(apiOf(url), '/api/v1/config');
    return jsonResponse({
      code: 0,
      data: {
        providers: { ds: { type: 'openai', base_url: 'https://api.deepseek.com', api_key: 'sk-leak-check-123' } },
        models: { fast: { provider: 'ds', model: 'deepseek-v4-flash', maxContextSize: 256000 } }
      }
    });
  });
  const source = createKapUsageSource({ fetchImpl: harness.fetchImpl, baseUrl: 'http://localhost:63970' });
  const maps = await source.fetchRouteMaps();
  assert.deepEqual(maps.modelMap.fast, { provider: 'ds', model: 'deepseek-v4-flash', maxContextSize: 256000 });
  assert.deepEqual(maps.providerMap.ds, { type: 'openai', base_url: 'https://api.deepseek.com' });
  assert.equal(JSON.stringify(maps).includes('sk-leak-check-123'), false);
});

test('fetchRouteMaps 在 config 失败后合并 providers 与 models', async () => {
  const requested = [];
  const harness = requestHarness(url => {
    const api = apiOf(url);
    requested.push(api);
    if (api === '/api/v1/config') return jsonResponse({ error: 'no' }, 500);
    if (api === '/api/v1/providers') {
      return jsonResponse({ data: [{ id: 'ds', type: 'openai', base_url: 'https://api.deepseek.com', has_api_key: true }] });
    }
    if (api === '/api/v1/models') {
      return jsonResponse({ data: { items: [{ provider: 'ds', model: 'deepseek-v4-pro', max_context_size: 512000 }] } });
    }
    return jsonResponse({}, 404);
  });
  const maps = await createKapUsageSource({ fetchImpl: harness.fetchImpl }).fetchRouteMaps();
  assert.deepEqual(maps.modelMap['deepseek-v4-pro'], {
    provider: 'ds', model: 'deepseek-v4-pro', maxContextSize: 512000
  });
  assert.deepEqual(requested.sort(), ['/api/v1/config', '/api/v1/models', '/api/v1/providers']);
});

test('listAllWirePaths 只列目录，推导 fileKey/cwdName，部分失败继续且并发不超过 8', async () => {
  const overrides = {
    [agentsPath]: () => jsonResponse({ error: 'temporary' }, 500)
  };
  const tree = createTreeFetch(overrides);
  const source = createKapUsageSource({ fetchImpl: tree.fetchImpl });
  const first = await source.listAllWirePaths();
  assert.equal(first.failedDirs, 1);
  assert.deepEqual(first.files, []);

  delete overrides[agentsPath];
  const result = await source.listAllWirePaths();
  assert.equal(result.failedDirs, 0);
  assert.equal(result.files.length, 2);
  assert.deepEqual(result.files[0], {
    path: `${agentsPath}/main/wire.jsonl`,
    fileKey: wirePathOf('wd_a-stock-bot_571cb7a75339', 'session_alpha', 'main'),
    sessionId: 'session_alpha',
    agentName: 'main',
    isMain: true,
    cwdName: 'a-stock-bot'
  });
  assert.equal(result.files[1].isMain, false);
  assert.ok(tree.peak() <= 8);
  assert.equal(tree.calls.some(call => apiOf(call.url) === '/api/v1/fs:content'), false);
});

test('resolveSessionWirePath 去重并发未命中，缓存命中零请求并拒绝路径穿越', async () => {
  const tree = createTreeFetch();
  const source = createKapUsageSource({ fetchImpl: tree.fetchImpl });
  assert.equal(await source.resolveSessionWirePath('../secret'), null);
  assert.equal(await source.resolveSessionWirePath('a/b'), null);
  assert.equal(tree.calls.length, 0);

  const results = await Promise.all(Array.from({ length: 5 }, () => source.resolveSessionWirePath('session_alpha')));
  for (const result of results) {
    assert.equal(result.path, `${agentsPath}/main/wire.jsonl`);
    assert.equal(result.fileKey, wirePathOf('wd_a-stock-bot_571cb7a75339', 'session_alpha', 'main'));
    assert.equal(result.cwdName, 'a-stock-bot');
  }
  const before = tree.calls.length;
  assert.ok(before <= 4, `并发未命中只应做一轮目录查找，实际 ${before} 次`);
  await source.resolveSessionWirePath('session_alpha', 'agent-1');
  assert.equal(tree.calls.length, before);
  assert.equal(await source.resolveSessionWirePath('session_missing'), null);
});

test('statWire 正确处理 404、大小与缺失 content-length', async () => {
  let mode = 'missing';
  const harness = requestHarness(() => {
    if (mode === 'missing') return new Response(null, { status: 404 });
    if (mode === 'empty') return new Response(null, { status: 200 });
    return new Response(null, {
      status: 200,
      headers: { 'content-length': '1234', 'last-modified': '2026-12-24T00:00:00.000Z' }
    });
  });
  const source = createKapUsageSource({ fetchImpl: harness.fetchImpl });
  assert.equal(await source.statWire('/tmp/wire.jsonl'), null);
  mode = 'ok';
  assert.deepEqual(await source.statWire('/tmp/wire.jsonl'), {
    size: 1234,
    mtimeMs: Date.parse('2026-12-24T00:00:00.000Z')
  });
  mode = 'empty';
  await assert.rejects(source.statWire('/tmp/wire.jsonl'), /文件大小|content-length/i);
});

test('readRange 验证 206 长度，兼容完整 200 切片且绝不接受短缓冲', async () => {
  const full = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);
  let responseFactory = () => new Response(full.slice(2, 6), { status: 206 });
  const harness = requestHarness(() => responseFactory());
  const source = createKapUsageSource({ fetchImpl: harness.fetchImpl });

  assert.deepEqual([...await source.readRange('/tmp/wire', 2, 6)], [2, 3, 4, 5]);
  assert.equal(harness.calls[0].headers.Range, 'bytes=2-5');

  responseFactory = () => new Response(full.slice(2, 5), { status: 206 });
  await assert.rejects(source.readRange('/tmp/wire', 2, 6), /长度不一致/);

  responseFactory = () => new Response(full, { status: 200 });
  assert.deepEqual([...await source.readRange('/tmp/wire', 2, 6)], [2, 3, 4, 5]);
  assert.equal(source.isRangeUnsupported(), true);

  responseFactory = () => new Response(full.slice(0, 5), { status: 200 });
  await assert.rejects(source.readRange('/tmp/wire', 2, 6), /不完整/);
  responseFactory = () => new Response('denied', { status: 401 });
  await assert.rejects(source.readRange('/tmp/wire', 2, 6), /HTTP 401/);

  const before = harness.calls.length;
  assert.deepEqual(await source.readRange('/tmp/wire', 4, 4), new Uint8Array(0));
  assert.equal(harness.calls.length, before);
  await assert.rejects(source.readRange('/tmp/wire', -1, 2), /整数|参数|Range/i);
});

test('readSessionCwd 同源返回目录名、会话标题与 createdAt，绝不带出提问正文', async () => {
  const tree = createTreeFetch();
  const browseFetch = tree.fetchImpl;
  let stateBody = null;
  const source = createKapUsageSource({
    fetchImpl(url, init) {
      if (apiOf(String(url)) === '/api/v1/fs:content') {
        assert.equal(pathOf(String(url)), `${sessionPath}/state.json`);
        return stateBody ? jsonResponse(stateBody) : jsonResponse({}, 404);
      }
      return browseFetch(url, init);
    }
  });
  assert.equal(await source.readSessionCwd('session_alpha'), null);
  stateBody = {
    cwd: '/tmp/projects/kimi-code-monitor-gc',
    createdAt: 123456,
    title: '机密标题',
    lastPrompt: '敏感正文'
  };
  const safe = await source.readSessionCwd('session_alpha');
  assert.deepEqual(safe, { cwdName: 'kimi-code-monitor-gc', title: '机密标题', createdAt: 123456 });
  assert.equal(JSON.stringify(safe).includes('敏感正文'), false, '绝不返回 lastPrompt 正文');
});

test('fetchRouteMaps 提取 defaultModel（snake_case 优先兼容 camelCase，降级接口置空）', async () => {
  const snake = requestHarness(url => {
    assert.equal(apiOf(url), '/api/v1/config');
    return jsonResponse({ code: 0, data: { default_model: ' Kimi For Coding/k3.2-flash ', models: {}, providers: {} } });
  });
  const maps1 = await createKapUsageSource({ fetchImpl: snake.fetchImpl, baseUrl: 'http://localhost:63970' }).fetchRouteMaps();
  assert.equal(maps1.defaultModel, 'Kimi For Coding/k3.2-flash');

  const camel = requestHarness(url => jsonResponse({ code: 0, data: { defaultModel: 'kimi-code/k3.2-flash' } }));
  const maps2 = await createKapUsageSource({ fetchImpl: camel.fetchImpl, baseUrl: 'http://localhost:63970' }).fetchRouteMaps();
  assert.equal(maps2.defaultModel, 'kimi-code/k3.2-flash');

  const fallback = requestHarness(url => {
    const api = apiOf(url);
    if (api === '/api/v1/config') return jsonResponse({ error: 'no' }, 500);
    if (api === '/api/v1/providers') return jsonResponse({ data: [] });
    if (api === '/api/v1/models') return jsonResponse({ data: { items: [] } });
    return jsonResponse({}, 404);
  });
  const maps3 = await createKapUsageSource({ fetchImpl: fallback.fetchImpl, baseUrl: 'http://localhost:63970' }).fetchRouteMaps();
  assert.equal(maps3.defaultModel, '');
});

test('readContextSummary：tokens.used 为 null 时返回 null 不伪造成 0', async () => {
  const harness = requestHarness(url => {
    if (apiOf(url).startsWith('/api/v1/sessions/')) {
      return jsonResponse({ code: 0, data: { tokens: { used: null, max: 1_048_576 }, groups: [] } });
    }
    if (apiOf(url) === '/api/v1/meta') return jsonResponse({ data: { home_dir: '/home/test/.kimi-code' } });
    return jsonResponse({ error: 'unexpected' }, 404);
  });
  const source = createKapUsageSource({ fetchImpl: harness.fetchImpl, baseUrl: 'http://127.0.0.1:63970' });
  assert.equal(await source.readContextSummary('session_ok'), null);
  const harness2 = requestHarness(url => {
    if (apiOf(url).startsWith('/api/v1/sessions/')) {
      return jsonResponse({ code: 0, data: { tokens: { used: '', max: 1_048_576 }, groups: [] } });
    }
    return jsonResponse({}, 404);
  });
  const source2 = createKapUsageSource({ fetchImpl: harness2.fetchImpl, baseUrl: 'http://127.0.0.1:63970' });
  assert.equal(await source2.readContextSummary('session_ok'), null);
});
