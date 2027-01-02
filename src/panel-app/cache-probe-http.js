function normalizeKapOrigin(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('本地服务地址为空，无法读取模型凭证');
  let url;
  try { url = new URL(raw); } catch { throw new Error('本地服务地址格式无效'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.search || url.hash || (url.pathname && url.pathname !== '/')) {
    throw new Error('本地服务地址必须是无路径的回环 http 地址');
  }
  return url.origin;
}

function timeoutController(ms, externalSignal) {
  const ctrl = new AbortController();
  let timer = null;
  let rejectPromise = null;
  const promise = new Promise((_, reject) => {
    rejectPromise = reject;
    timer = setTimeout(() => {
      const timeoutError = new Error('请求超时');
      timeoutError.name = 'TimeoutError';
      try { ctrl.abort(timeoutError); } catch { /* 忽略 */ }
      reject(timeoutError);
    }, ms);
  });
  const onExternalAbort = () => {
    const abortError = new Error('请求已取消');
    abortError.name = 'AbortError';
    try { ctrl.abort(externalSignal?.reason || abortError); } catch { /* 忽略 */ }
    rejectPromise?.(abortError);
  };
  if (externalSignal) {
    if (externalSignal.aborted) onExternalAbort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    promise,
    clear: () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };
}

async function runWithTimeout(ms, externalSignal, task) {
  const t = timeoutController(ms, externalSignal);
  try {
    return await Promise.race([task(t.signal), t.promise]);
  } finally {
    t.clear();
  }
}

export function createCacheProbeTransport(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const defaultTimeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 60_000;
  const rawBase = options.baseUrl !== undefined ? options.baseUrl : (globalThis.__kcmKapOrigin || '');

  function kapOrigin() {
    return normalizeKapOrigin(rawBase);
  }

  async function kapJson(path) {
    const origin = kapOrigin();
    try {
      return await runWithTimeout(15_000, null, async (signal) => {
        const res = await fetchImpl(`${origin}${path}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal
        });
        if (!res || res.ok !== true) throw new Error('HTTP ' + (res?.status ?? 0));
        const body = await res.json();
        return body && typeof body === 'object' && 'data' in body ? body.data : body;
      });
    } catch (err) {
      const msg = String(err?.message || '');
      if (/^HTTP \d+$/.test(msg) || msg.startsWith('本地服务地址')) throw err;
      throw new Error('本地服务请求失败');
    }
  }

  async function readDetailById(id) {
    return kapJson('/api/v1/providers/' + encodeURIComponent(String(id)));
  }

  async function resolveProviderInfo(aliasPrefix) {
    const prefix = String(aliasPrefix || '').trim();
    if (!prefix) return null;
    kapOrigin();

    let realId = '';
    try {
      const listData = await kapJson('/api/v1/providers');
      const items = Array.isArray(listData) ? listData : (Array.isArray(listData?.items) ? listData.items : []);
      const exact = items.find((it) => String(it?.id || '') === prefix);
      const ci = exact || items.find((it) => String(it?.id || '').toLowerCase() === prefix.toLowerCase());
      if (ci) realId = String(ci.id);
    } catch { /* 列表失败走直接详情兜底 */ }

    let detail = null;
    if (realId) {
      try { detail = await readDetailById(realId); } catch { detail = null; }
    }
    if (!detail) {
      try { detail = await readDetailById(prefix); } catch { detail = null; }
    }
    if (!detail || typeof detail !== 'object') return null;
    const apiKey = typeof detail.api_key === 'string' ? detail.api_key : '';
    return {
      id: String(detail.id || realId || prefix),
      type: String(detail.type || ''),
      baseUrl: String(detail.base_url || ''),
      hasApiKey: detail.has_api_key !== false && apiKey.length > 0,
      apiKey
    };
  }

  async function sendProbeChat({ providerId, modelId, promptText, maxTokens = 16, signal: externalSignal } = {}) {
    if (!providerId || !modelId || !promptText) throw new Error('探针请求参数不完整');
    if (externalSignal?.aborted) throw new Error('探针请求已取消');
    const detail = await readDetailById(providerId);
    if (externalSignal?.aborted) throw new Error('探针请求已取消');
    const rawKey = typeof detail?.api_key === 'string' ? detail.api_key : '';
    if (!rawKey) throw new Error('未读取到该 provider 的 API Key');
    if (String(detail?.type || '') === 'anthropic') throw new Error('anthropic 协议暂不支持自动缓存探针');

    const baseUrl = String(detail?.base_url || '').trim();
    if (!/^https?:\/\//i.test(baseUrl)) throw new Error('provider base_url 无效');
    const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
    const safeKey = rawKey.replace(/[^\x21-\x7E]/g, '');

    try {
      return await runWithTimeout(defaultTimeoutMs, externalSignal, async (signal) => {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${safeKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({
            model: modelId,
            messages: [{ role: 'user', content: String(promptText) }],
            max_tokens: maxTokens,
            temperature: 0,
            stream: false
          }),
          signal
        });

        if (!res || res.ok !== true) throw new Error('HTTP ' + (res?.status ?? 0));
        let body;
        try { body = await res.json(); } catch (err) {
          if (signal.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') throw err;
          throw new Error('响应解析失败');
        }
        const u = body?.usage;
        const hitRaw = u?.prompt_cache_hit_tokens ?? u?.prompt_tokens_details?.cached_tokens ?? 0;
        const hit = Number(hitRaw);
        const total = Number(u?.prompt_tokens ?? 0);
        const miss = u?.prompt_cache_miss_tokens != null
          ? Number(u.prompt_cache_miss_tokens)
          : Math.max(0, (Number.isFinite(total) ? total : 0) - hit);
        const denom = (hit + miss > 0) ? hit + miss : total;
        if (!Number.isFinite(hit) || !(denom > 0)) throw new Error('响应缺少有效缓存命中统计');
        const hitRatio = Math.min(1, Math.max(0, hit / denom));
        return { hitRatio, hitTokens: hit, missTokens: Number.isFinite(miss) ? miss : 0 };
      });
    } catch (err) {
      if (externalSignal?.aborted && err?.name === 'AbortError') throw new Error('探针请求已取消');
      const isTimeout = err?.name === 'AbortError' || err?.name === 'TimeoutError';
      if (isTimeout) throw new Error('探针请求超时');
      const msg = String(err?.message || '');
      if (/^HTTP \d+$/.test(msg) || msg === '响应解析失败' || msg === '响应缺少有效缓存命中统计') throw err;
      throw new Error('网络请求失败');
    }
  }

  return { resolveProviderInfo, sendProbeChat };
}
