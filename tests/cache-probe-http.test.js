import test from 'node:test';
import assert from 'node:assert/strict';
import { createCacheProbeTransport } from '../src/panel-app/cache-probe-http.js';

const KAP = 'http://127.0.0.1:31234';
const KEY = 'sk-test-secret-key-1234567890';

function jsonRes(body, ok = true, status = 200) {
  return { ok, status, async json() { return body; } };
}

test('createCacheProbeTransport：拒绝非回环 KAP 地址', async () => {
  const t = createCacheProbeTransport({ baseUrl: 'https://evil.example', fetchImpl: async () => jsonRes({}) });
  await assert.rejects(() => t.resolveProviderInfo('DeepSeek'), /回环|本地服务地址/);
  await assert.rejects(() => t.sendProbeChat({ providerId: 'DeepSeek', modelId: 'm', promptText: 'hi' }), /回环|本地服务地址/);
});

test('resolveProviderInfo：从列表精确/大小写不敏感匹配真实 provider id', async () => {
  const seenUrls = [];
  const t = createCacheProbeTransport({
    baseUrl: KAP,
    fetchImpl: async (url) => {
      seenUrls.push(url);
      if (url.endsWith('/api/v1/providers')) {
        return jsonRes({ data: { items: [{ id: 'deepseek', has_api_key: true }, { id: 'Other', has_api_key: true }] } });
      }
      if (url.endsWith('/api/v1/providers/deepseek')) {
        return jsonRes({ data: { id: 'deepseek', type: 'openai', base_url: 'https://api.deepseek.com', api_key: KEY } });
      }
      throw new Error('unexpected url ' + url);
    }
  });
  const info = await t.resolveProviderInfo('DeepSeek');
  assert.equal(info.id, 'deepseek');
  assert.equal(info.hasApiKey, true);
  assert.equal(info.type, 'openai');
  assert.ok(seenUrls.includes(`${KAP}/api/v1/providers/deepseek`));
});

test('sendProbeChat：URL 拼接、Bearer 头、usage 两种格式解析与异常不泄 key', async () => {
  const requests = [];
  let mode = 'deepseek-fields';
  const t = createCacheProbeTransport({
    baseUrl: KAP,
    fetchImpl: async (url, opts = {}) => {
      if (url.startsWith(KAP)) {
        return jsonRes({ data: { id: 'DeepSeek', type: 'openai', base_url: 'https://api.deepseek.com/', api_key: KEY } });
      }
      requests.push({ url, opts });
      if (mode === 'http500') return jsonRes({ error: KEY }, false, 500);
      if (mode === 'neterr') throw new Error(`network failed with key ${KEY}`);
      if (mode === 'nousage') return jsonRes({ choices: [] });
      if (mode === 'badjson') return { ok: true, status: 200, async json() { throw new Error('bad json with ' + KEY); } };
      if (mode === 'openai-fields') {
        return jsonRes({ usage: { prompt_tokens: 4000, prompt_tokens_details: { cached_tokens: 3000 } } });
      }
      return jsonRes({ usage: { prompt_tokens: 4000, prompt_cache_hit_tokens: 1000, prompt_cache_miss_tokens: 3000 } });
    }
  });

  const r1 = await t.sendProbeChat({ providerId: 'DeepSeek', modelId: 'deepseek-flash', promptText: 'abc' });
  assert.equal(r1.hitRatio, 0.25);
  assert.equal(r1.hitTokens, 1000);
  assert.equal(r1.missTokens, 3000);
  const req = requests[0];
  assert.equal(req.url, 'https://api.deepseek.com/chat/completions');
  assert.match(req.opts.headers.Authorization, /^Bearer \S+/);
  assert.equal(req.opts.headers['Content-Type'], 'application/json');
  const body = JSON.parse(req.opts.body);
  assert.equal(body.model, 'deepseek-flash');
  assert.equal(body.stream, false);
  assert.equal(body.max_tokens, 16);
  assert.equal(body.messages[0].content, 'abc');

  mode = 'openai-fields';
  const r2 = await t.sendProbeChat({ providerId: 'DeepSeek', modelId: 'deepseek-flash', promptText: 'abc' });
  assert.equal(r2.hitRatio, 0.75);

  for (const m of ['http500', 'neterr', 'nousage', 'badjson']) {
    mode = m;
    await assert.rejects(
      () => t.sendProbeChat({ providerId: 'DeepSeek', modelId: 'deepseek-flash', promptText: 'abc' }),
      (err) => {
        assert.ok(!err.message.includes(KEY), `错误消息不得包含 key: ${err.message}`);
        return true;
      }
    );
  }

  const anthropicT = createCacheProbeTransport({
    baseUrl: KAP,
    fetchImpl: async () => jsonRes({ data: { id: 'A', type: 'anthropic', base_url: 'https://api.anthropic.com', api_key: KEY } })
  });
  await assert.rejects(() => anthropicT.sendProbeChat({ providerId: 'A', modelId: 'claude', promptText: 'hi' }), /anthropic/);
});
