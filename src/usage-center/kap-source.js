import { isSessionDirName, wirePathOf } from '../session-files.js';
import { normalizeModelMaps } from './pricing.js';

function joinPath(dir, name) {
  return `${String(dir || '').replace(/[/\\]+$/, '')}/${String(name || '').replace(/^[/\\]+/, '')}`;
}

function normalizeBaseUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('本地服务地址格式无效');
  }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.search || url.hash || (url.pathname && url.pathname !== '/')) {
    throw new Error('本地服务地址必须是无路径的回环 http 地址');
  }
  return url.origin;
}

function unwrapData(body) {
  return body && typeof body === 'object' && 'data' in body ? body.data : body;
}

function absoluteEntryPath(dirPath, entry) {
  return typeof entry.path === 'string' && /^(?:\/|[A-Za-z]:)/.test(entry.path)
    ? entry.path
    : joinPath(dirPath, entry.name);
}

export function cwdNameOf(workspaceName) {
  const raw = String(workspaceName || '');
  // 桌面宿主的工作区目录名为 wm_<uuid>（或短哈希），不是项目名；真实项目目录在 state.json 的 cwd 字段
  if (/^wm_/i.test(raw)) return '';
  const stripped = raw.replace(/^wd_/, '').replace(/_[0-9a-f]{8,}$/i, '');
  return stripped && !/^wm_/i.test(stripped) ? stripped : '';
}

function isAbort(error, signal) {
  return signal?.aborted === true || error?.name === 'AbortError' || error?.name === 'TimeoutError';
}

async function mapPool(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

export function createKapUsageSource(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('当前环境不支持 fetch');
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const defaultTimeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 15000;
  const sessionDirCache = new Map();
  const sessionSearches = new Map();
  let homeDir = typeof options.homeDir === 'string' && options.homeDir.trim() ? options.homeDir.trim() : '';
  let homeDirPromise = null;
  let workspaceListingPromise = null;
  let rangeUnsupported = false;

  async function withRequest(pathOrUrl, requestOptions = {}, handler) {
    const controller = new AbortController();
    const externalSignal = requestOptions.signal;
    const timeoutMs = requestOptions.timeoutMs || defaultTimeoutMs;
    let timeout = null;
    const forwardAbort = () => controller.abort(externalSignal?.reason);
    if (externalSignal?.aborted) forwardAbort();
    else externalSignal?.addEventListener('abort', forwardAbort, { once: true });
    timeout = setTimeout(() => {
      const error = new Error('请求超时');
      error.name = 'TimeoutError';
      controller.abort(error);
    }, timeoutMs);
    const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${baseUrl}${pathOrUrl}`;
    try {
      const response = await fetchImpl(url, {
        method: requestOptions.method || 'GET',
        headers: { Accept: 'application/json', ...(requestOptions.headers || {}) },
        signal: controller.signal
      });
      return await handler(response);
    } finally {
      clearTimeout(timeout);
      externalSignal?.removeEventListener('abort', forwardAbort);
    }
  }

  async function fetchJson(path, signal) {
    return withRequest(path, { signal }, async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      if (body && body.code !== undefined && body.code !== 0) throw new Error(`kap code ${body.code}`);
      return unwrapData(body);
    });
  }

  function resolveHomeDir() {
    if (homeDir) return Promise.resolve(homeDir);
    if (homeDirPromise) return homeDirPromise;
    homeDirPromise = (async () => {
      try {
        const data = await fetchJson('/api/v1/meta');
        if (typeof data?.home_dir === 'string' && data.home_dir.trim()) {
          homeDir = data.home_dir.trim();
          return homeDir;
        }
      } catch {
        // 继续走无密钥 fs:home 接口。
      }
      const data = await fetchJson('/api/v1/fs:home');
      if (typeof data?.home !== 'string' || !data.home.trim()) throw new Error('本地服务未返回用户主目录');
      homeDir = joinPath(data.home.trim(), '.kimi-code');
      return homeDir;
    })().catch(error => {
      homeDirPromise = null;
      throw error;
    });
    return homeDirPromise;
  }

  function pickLoopControl(config) {
    const raw = config?.loop_control ?? config?.loopControl;
    if (!raw || typeof raw !== 'object') return null;
    const out = {};
    for (const key of ['compaction_trigger_ratio', 'reserved_context_size']) {
      const n = Number(raw[key]);
      if (Number.isFinite(n)) out[key] = n;
    }
    return Object.keys(out).length ? out : null;
  }

  async function fetchRouteMaps() {
    let lastError;
    try {
      const data = await fetchJson('/api/v1/config');
      const rawDefault = data?.default_model ?? data?.defaultModel;
      const defaultModel = typeof rawDefault === 'string' ? rawDefault.trim() : '';
      return { ...normalizeModelMaps(data || {}), loopControl: pickLoopControl(data), defaultModel };
    } catch (error) {
      lastError = error;
    }
    try {
      const [providersData, modelsData] = await Promise.all([
        fetchJson('/api/v1/providers'),
        fetchJson('/api/v1/models')
      ]);
      return {
        ...normalizeModelMaps({
          providersList: Array.isArray(providersData) ? providersData : (providersData?.items || []),
          modelsList: modelsData?.items || []
        }),
        defaultModel: ''
      };
    } catch (error) {
      lastError = error;
    }
    throw lastError;
  }

  async function listDirectories(dirPath, signal) {
    const data = await fetchJson(`/api/v1/fs:browse?path=${encodeURIComponent(dirPath)}`, signal);
    return (Array.isArray(data?.entries) ? data.entries : [])
      .filter(entry => entry && entry.is_dir === true && typeof entry.name === 'string')
      .map(entry => ({ name: entry.name, path: absoluteEntryPath(dirPath, entry) }));
  }

  async function listWorkspaces(signal) {
    if (!workspaceListingPromise) {
      workspaceListingPromise = (async () => listDirectories(joinPath(await resolveHomeDir(), 'sessions'), signal))()
        .finally(() => {
          workspaceListingPromise = null;
        });
    }
    return workspaceListingPromise;
  }

  function cacheSession(workspace, session) {
    sessionDirCache.set(session.name, {
      sessionDirPath: session.path,
      cwdName: cwdNameOf(workspace.name),
      workspaceName: workspace.name
    });
  }

  function describeWire(sessionId, agentName) {
    const cached = sessionDirCache.get(sessionId);
    if (!cached) return null;
    const agentPath = joinPath(joinPath(cached.sessionDirPath, 'agents'), agentName);
    return {
      path: joinPath(agentPath, 'wire.jsonl'),
      fileKey: wirePathOf(cached.workspaceName, sessionId, agentName),
      sessionId,
      agentName,
      isMain: agentName === 'main',
      cwdName: cached.cwdName
    };
  }

  async function listAllWirePaths(signal) {
    const files = [];
    let failedDirs = 0;
    let workspaces;
    try {
      workspaces = await listWorkspaces(signal);
    } catch (error) {
      if (isAbort(error, signal)) throw error;
      return { files, failedDirs: 1 };
    }
    const sessions = [];
    await mapPool(workspaces, 8, async workspace => {
      let entries;
      try {
        entries = await listDirectories(workspace.path, signal);
      } catch (error) {
        if (isAbort(error, signal)) throw error;
        failedDirs += 1;
        return;
      }
      for (const session of entries) {
        if (!isSessionDirName(session.name)) continue;
        cacheSession(workspace, session);
        sessions.push({ workspace, session });
      }
    });
    await mapPool(sessions, 8, async ({ session }) => {
      let agents;
      try {
        agents = await listDirectories(joinPath(session.path, 'agents'), signal);
      } catch (error) {
        if (isAbort(error, signal)) throw error;
        failedDirs += 1;
        return;
      }
      for (const agent of agents) {
        files.push({
          path: joinPath(agent.path, 'wire.jsonl'),
          fileKey: wirePathOf(sessionDirCache.get(session.name).workspaceName, session.name, agent.name),
          sessionId: session.name,
          agentName: agent.name,
          isMain: agent.name === 'main',
          cwdName: sessionDirCache.get(session.name).cwdName
        });
      }
    });
    return { files, failedDirs };
  }

  function resolveSessionWirePath(sessionId, agentName = 'main', signal) {
    if (typeof sessionId !== 'string' || !sessionId || /[/\\]|\.\./.test(sessionId)
      || typeof agentName !== 'string' || !agentName || /[/\\]|\.\./.test(agentName)) return Promise.resolve(null);
    const cached = describeWire(sessionId, agentName);
    if (cached) return Promise.resolve(cached);
    if (sessionSearches.has(sessionId)) {
      return sessionSearches.get(sessionId).then(() => describeWire(sessionId, agentName));
    }
    const search = (async () => {
      let workspaces;
      try {
        workspaces = await listWorkspaces(signal);
      } catch (error) {
        if (isAbort(error, signal)) throw error;
        return null;
      }
      let found = false;
      await mapPool(workspaces, 8, async workspace => {
        if (found) return;
        let sessions;
        try {
          sessions = await listDirectories(workspace.path, signal);
        } catch (error) {
          if (isAbort(error, signal)) throw error;
          return;
        }
        for (const session of sessions) {
          if (!isSessionDirName(session.name)) continue;
          cacheSession(workspace, session);
          if (session.name === sessionId) found = true;
        }
      });
      return describeWire(sessionId, agentName);
    })().finally(() => {
      sessionSearches.delete(sessionId);
    });
    sessionSearches.set(sessionId, search);
    return search;
  }

  async function statWire(absPath, signal) {
    return withRequest(`/api/v1/fs:content?path=${encodeURIComponent(absPath)}`, { method: 'HEAD', signal }, async (response) => {
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const rawSize = response.headers.get('content-length');
      const size = Number(rawSize);
      if (rawSize === null || !Number.isFinite(size) || size < 0) throw new Error('缺少文件大小 content-length');
      const parsed = Date.parse(response.headers.get('last-modified') || '');
      return { size, mtimeMs: Number.isFinite(parsed) ? parsed : 0 };
    });
  }

  function validateContentRange(value, start, endExclusive) {
    if (value === null || value === undefined || value === '') return;
    const match = /^\s*bytes\s+(\d+)-(\d+)\/(\d+|\*)\s*$/i.exec(String(value));
    if (!match) throw new Error('Range Content-Range 非法');
    const from = Number(match[1]);
    const to = Number(match[2]);
    const total = match[3] === '*' ? null : Number(match[3]);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)
      || (total !== null && !Number.isSafeInteger(total))) {
      throw new Error('Range Content-Range 非法');
    }
    if (from !== start || to !== endExclusive - 1) throw new Error('Range Content-Range 区间不一致');
    if (total !== null && total < endExclusive) throw new Error('Range Content-Range 总长不足');
  }

  async function readRange(absPath, start, endExclusive, signal) {
    if (!Number.isInteger(start) || !Number.isInteger(endExclusive) || start < 0 || endExclusive < start) {
      throw new Error('Range 参数必须是有效非负整数区间');
    }
    if (endExclusive === start) return new Uint8Array(0);
    const expected = endExclusive - start;
    return withRequest(`/api/v1/fs:content?path=${encodeURIComponent(absPath)}`, {
      headers: { Range: `bytes=${start}-${endExclusive - 1}`, Accept: '*/*' },
      signal
    }, async (response) => {
      if (response.status !== 200 && response.status !== 206) throw new Error(`HTTP ${response.status}`);
      if (response.status === 206) {
        validateContentRange(response.headers?.get?.('content-range') ?? null, start, endExclusive);
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength !== expected) throw new Error('Range 响应长度不一致');
        return new Uint8Array(buffer);
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength < endExclusive) throw new Error('Range 响应不完整');
      rangeUnsupported = true;
      return new Uint8Array(buffer.slice(start, endExclusive));
    });
  }

  async function readSessionCwd(sessionId, signal) {
    try {
      const wire = await resolveSessionWirePath(sessionId, 'main', signal);
      if (!wire) return null;
      const sessionDir = sessionDirCache.get(sessionId)?.sessionDirPath;
      if (!sessionDir) return null;
      let notFound = false;
      const data = await withRequest(`/api/v1/fs:content?path=${encodeURIComponent(joinPath(sessionDir, 'state.json'))}`, { signal }, async (response) => {
        if (!response.ok) {
          notFound = true;
          return null;
        }
        return unwrapData(await response.json());
      });
      if (notFound) return null;
      const cwd = typeof data?.cwd === 'string' ? data.cwd : '';
      const segments = cwd.split(/[/\\]+/).filter(Boolean);
      const createdAt = Number(data?.createdAt);
      return {
        cwdName: segments.length ? segments[segments.length - 1] : '',
        title: typeof data?.title === 'string' ? data.title.trim().slice(0, 200) : '',
        createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : null
      };
    } catch (error) {
      if (isAbort(error, signal)) return null;
      return null;
    }
  }

  async function readContextSummary(sessionId, signal) {
    if (typeof sessionId !== 'string' || !sessionId || /[/\\]|\.\./.test(sessionId)) return null;
    try {
      const data = await fetchJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/context/summary?agent_id=main`, signal);
      const usedRaw = data?.tokens?.used;
      const maxRaw = data?.tokens?.max;
      const used = usedRaw === null || usedRaw === undefined || usedRaw === '' ? NaN : Number(usedRaw);
      const max = maxRaw === null || maxRaw === undefined || maxRaw === '' ? NaN : Number(maxRaw);
      if (!Number.isFinite(used) || !Number.isFinite(max) || max <= 0) return null;
      const groups = [];
      for (const item of Array.isArray(data?.groups) ? data.groups : []) {
        const tokens = Number(item?.tokens);
        const count = Number(item?.count);
        if (typeof item?.role === 'string' && /^[a-z_]{1,32}$/.test(item.role) && Number.isFinite(tokens) && tokens >= 0) {
          groups.push({ role: item.role, tokens, count: Number.isFinite(count) && count >= 0 ? count : 0 });
        }
      }
      return { tokens: { used, max }, groups };
    } catch (error) {
      if (isAbort(error, signal)) throw error;
      return null;
    }
  }

  return {
    resolveHomeDir,
    getHomeDirSync: () => homeDir,
    fetchRouteMaps,
    readContextSummary,
    listAllWirePaths,
    resolveSessionWirePath,
    statWire,
    readRange,
    readSessionCwd,
    isRangeUnsupported: () => rangeUnsupported
  };
}
