import { UC_CACHE_PROFILES_KEY, UC_CACHE_PROBE_JOBS_KEY } from './contracts.js';

export const PROBE_GAP_MINUTES = Object.freeze([5, 15, 25, 35, 50, 70, 100, 140, 190, 260, 360, 480, 600, 720, 960, 1200, 1440]);
export const CACHE_PROBE_TIMING = Object.freeze({ warmHitMin: 0.7, coldHitMax: 0.3, maxGapMin: 1440 });

const MIN_MS = 60_000;
const MAX_SAVED_PROFILES = 50;
const PREFIX_WORDS = 2200;
const WORD_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

function positiveFinite(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function getDefaultStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

function setOwnProp(obj, key, value) {
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
}

function isUnsafeKey(key) {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

export function loadCacheProfiles(storage = getDefaultStorage()) {
  try {
    const raw = storage?.getItem(UC_CACHE_PROFILES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (isUnsafeKey(k)) continue;
      const edge = positiveFinite(v?.edgeStartMs);
      const cliff = Number(v?.cliffStartMs);
      if (edge !== null && Number.isFinite(cliff) && cliff >= edge) setOwnProp(out, k, v);
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCacheProfile(modelAlias, profile, storage = getDefaultStorage()) {
  if (!modelAlias || !profile || isUnsafeKey(String(modelAlias))) return;
  const edge = positiveFinite(profile.edgeStartMs);
  const cliff = Number(profile.cliffStartMs);
  if (edge === null || !Number.isFinite(cliff) || cliff < edge) return;
  try {
    const all = loadCacheProfiles(storage);
    setOwnProp(all, modelAlias, {
      edgeStartMs: edge,
      cliffStartMs: cliff,
      measuredAt: Number.isFinite(Number(profile.measuredAt)) ? Number(profile.measuredAt) : Date.now(),
      source: 'probe'
    });
    const keys = Object.keys(all);
    if (keys.length > MAX_SAVED_PROFILES) {
      for (const k of keys.slice(0, keys.length - MAX_SAVED_PROFILES)) delete all[k];
    }
    storage?.setItem(UC_CACHE_PROFILES_KEY, JSON.stringify(all));
  } catch { /* 存储不可用时不阻塞 */ }
}

function hashSeed(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(a) {
  let t = a >>> 0;
  return () => {
    t = (t + 0x6D2B79F5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildPrefixText(seed) {
  const rand = mulberry32(hashSeed(String(seed)));
  const words = new Array(PREFIX_WORDS);
  for (let i = 0; i < PREFIX_WORDS; i += 1) {
    const len = 4 + Math.floor(rand() * 3);
    let w = '';
    for (let j = 0; j < len; j += 1) w += WORD_CHARS[Math.floor(rand() * WORD_CHARS.length)];
    words[i] = w;
  }
  return words.join(' ');
}

export function buildProbePrefixes(nowMs, randFn = Math.random) {
  const base = Number(nowMs) || 0;
  return PROBE_GAP_MINUTES.map((gapMin, index) => {
    const r1 = Math.floor(Number(randFn()) * 0xffffffff).toString(36);
    const r2 = Math.floor(Number(randFn()) * 0xffffffff).toString(36);
    return {
      index,
      gapMin,
      seed: `${index}-${r1}-${r2}`,
      dueAt: base + gapMin * MIN_MS,
      baselineDone: false,
      status: 'pending',
      actualGapMs: null,
      hitRatio: null,
      hitTokens: null,
      missTokens: null,
      measuredAt: null,
      error: ''
    };
  });
}

export function deriveProfileFromProbe(job) {
  const pts = (Array.isArray(job?.prefixes) ? job.prefixes : [])
    .filter((p) => p && p.status === 'done' && positiveFinite(p.actualGapMs) !== null
      && Number.isFinite(p.hitRatio) && p.hitRatio >= 0 && p.hitRatio <= 1)
    .slice()
    .sort((a, b) => a.actualGapMs - b.actualGapMs);
  if (pts.length < 2) return null;

  let edgeStartMs = Math.floor(pts[0].actualGapMs);
  for (let i = 0; i < pts.length && pts[i].hitRatio >= CACHE_PROBE_TIMING.warmHitMin; i += 1) {
    edgeStartMs = Math.floor(pts[i].actualGapMs);
  }

  let cliffStartMs;
  if (job.reachedCold === true) {
    let startIdx = pts.length - 1;
    while (startIdx - 1 >= 0 && pts[startIdx - 1].hitRatio < CACHE_PROBE_TIMING.coldHitMax) startIdx -= 1;
    cliffStartMs = Math.floor(pts[startIdx].actualGapMs);
  } else {
    cliffStartMs = Math.max(CACHE_PROBE_TIMING.maxGapMin * MIN_MS, Math.floor(pts[pts.length - 1].actualGapMs));
  }
  cliffStartMs = Math.max(edgeStartMs, cliffStartMs);
  return {
    edgeStartMs,
    cliffStartMs,
    reachedCold: job.reachedCold === true,
    maxTestedGapMin: Math.round(pts[pts.length - 1].actualGapMs / MIN_MS)
  };
}

function shortError(error) {
  return String(error?.message || error || '请求失败')
    .replace(/sk-[A-Za-z0-9_-]{6,}/g, '<REDACTED>')
    .slice(0, 120);
}

function readJobsMap(storage) {
  try {
    const raw = storage?.getItem(UC_CACHE_PROBE_JOBS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (isUnsafeKey(k)) continue;
      setOwnProp(out, k, v);
    }
    return out;
  } catch {
    return {};
  }
}

export function createCacheProbeController(options = {}) {
  const transport = options.transport;
  if (!transport || typeof transport.resolveProviderInfo !== 'function' || typeof transport.sendProbeChat !== 'function') {
    throw new Error('createCacheProbeController 需要有效的 transport');
  }
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
  const randFn = typeof options.randFn === 'function' ? options.randFn : Math.random;
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};

  const jobsByModel = readJobsMap(storage);
  let disposed = false;
  let measuringInFlight = false;
  const backgroundTasks = new Set();
  const jobAborts = new WeakMap();

  function signalFor(job) {
    if (!job || typeof job !== 'object' || typeof AbortController !== 'function') return undefined;
    let ctrl = jobAborts.get(job);
    if (!ctrl) {
      ctrl = new AbortController();
      jobAborts.set(job, ctrl);
    }
    return ctrl.signal;
  }

  function persistJobs() {
    try {
      storage?.setItem(UC_CACHE_PROBE_JOBS_KEY, JSON.stringify(jobsByModel));
    } catch { /* 忽略 */ }
  }

  function notifyChange() {
    try { onChange(getSnapshot()); } catch { /* 忽略 */ }
  }

  function trackTask(promise) {
    backgroundTasks.add(promise);
    const done = () => { backgroundTasks.delete(promise); };
    promise.then(done, done);
    return promise;
  }

  let initChanged = false;
  for (const job of Object.values(jobsByModel)) {
    if (!job || typeof job !== 'object') continue;
    if (job.status === 'warming' || job.status === 'measuring') {
      job.status = 'error';
      job.error = '基线预热被中断，请重新测试';
      for (const p of Array.isArray(job.prefixes) ? job.prefixes : []) {
        if (!p || typeof p !== 'object') continue;
        if (p.status === 'pending' || p.status === 'measuring') p.status = 'skipped';
      }
      initChanged = true;
    } else if (job.status === 'running' && !Array.isArray(job.prefixes)) {
      job.status = 'error';
      job.error = '任务状态异常，请重新测试';
      initChanged = true;
    } else if (Array.isArray(job.prefixes)) {
      for (const p of job.prefixes) {
        if (!p || typeof p !== 'object') continue;
        if (p.status === 'measuring') {
          p.status = 'error';
          p.error = '测量请求在途时中断，未重发';
          initChanged = true;
        }
      }
    }
  }
  if (initChanged) persistJobs();

  async function warmOne(job, p) {
    try {
      const res = await transport.sendProbeChat({
        providerId: job.providerId,
        modelId: job.modelId,
        promptText: `${buildPrefixText(p.seed)}\n\n请只回复 OK`,
        maxTokens: 16,
        signal: signalFor(job)
      });
      if (disposed || jobsByModel[job.modelAlias] !== job || job.status !== 'warming') return;
      if (res && Number.isFinite(res.hitRatio)) {
        p.baselineDone = true;
      } else {
        p.status = 'error';
        p.error = '基线响应缺少命中率';
      }
    } catch (err) {
      if (disposed || jobsByModel[job.modelAlias] !== job || job.status !== 'warming') return;
      p.status = 'error';
      p.error = shortError(err);
    }
  }

  async function warmBaselines(job) {
    const list = job.prefixes;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(3, list.length) }, async () => {
      while (cursor < list.length) {
        if (disposed || jobsByModel[job.modelAlias] !== job || job.status !== 'warming') return;
        const idx = cursor;
        cursor += 1;
        await warmOne(job, list[idx]);
      }
    });
    await Promise.all(workers);
    if (disposed || jobsByModel[job.modelAlias] !== job || job.status !== 'warming') return;
    const warmed = job.prefixes.filter((p) => p.baselineDone === true).length;
    if (warmed === 0) {
      job.status = 'error';
      job.error = '基线预热全部失败，请检查网络或 Key';
    } else {
      job.status = 'running';
    }
    persistJobs();
    notifyChange();
  }

  function runningJob() {
    return Object.values(jobsByModel).find((j) => j && (j.status === 'warming' || j.status === 'running')) || null;
  }

  async function startProbe(modelAlias, opts = {}) {
    const alias = String(modelAlias || '');
    if (disposed) return { ok: false, error: '控制器已销毁' };
    if (!alias.includes('/')) return { ok: false, error: '模型 alias 缺少 provider 前缀，无法定位 API 凭证' };
    if (runningJob()) return { ok: false, error: '已有模型正在测试，请等待完成或先取消' };
    const providerPrefix = alias.slice(0, alias.indexOf('/'));
    const modelId = String(opts.modelId || alias.slice(alias.indexOf('/') + 1));

    let info = null;
    try { info = await transport.resolveProviderInfo(providerPrefix); } catch { info = null; }
    if (disposed) return { ok: false, error: '控制器已销毁' };
    if (runningJob()) return { ok: false, error: '已有模型正在测试，请等待完成或先取消' };
    if (!info || !info.hasApiKey) return { ok: false, error: '未找到该 provider 或读取 API Key 失败' };
    if (info.type === 'anthropic') return { ok: false, error: 'anthropic 协议暂不支持自动缓存探针测试' };

    const t0 = nowFn();
    const job = {
      id: `${t0}-${alias}`,
      modelAlias: alias,
      providerId: String(info.id || providerPrefix),
      modelId,
      providerType: String(info.type || ''),
      status: 'warming',
      startedAt: t0,
      reachedCold: false,
      error: '',
      prefixes: buildProbePrefixes(t0, randFn)
    };
    jobsByModel[alias] = job;
    if (typeof AbortController === 'function') jobAborts.set(job, new AbortController());
    persistJobs();
    notifyChange();
    trackTask(warmBaselines(job));
    return { ok: true };
  }

  function isColdStop(job) {
    const done = (Array.isArray(job?.prefixes) ? job.prefixes : [])
      .map((p, idx) => ({ p, idx }))
      .filter(({ p }) => p && p.status === 'done' && Number.isFinite(p.hitRatio) && Number.isFinite(p.actualGapMs))
      .sort((a, b) => ((Number(a.p.measuredAt) || 0) - (Number(b.p.measuredAt) || 0)) || a.idx - b.idx)
      .map(({ p }) => p);
    if (done.length < 2) return false;
    return done[done.length - 1].hitRatio < CACHE_PROBE_TIMING.coldHitMax
      && done[done.length - 2].hitRatio < CACHE_PROBE_TIMING.coldHitMax;
  }

  function finalizeJob(job) {
    job.status = 'done';
    const profile = deriveProfileFromProbe(job);
    if (profile) {
      job.profile = profile;
      saveCacheProfile(job.modelAlias, profile, storage);
    } else {
      job.error = '有效测量点不足 2 个，未生成标定参数';
    }
  }

  async function tick() {
    if (disposed || measuringInFlight) return;
    const job = Object.values(jobsByModel).find((j) => j && j.status === 'running');
    if (!job) return;
    measuringInFlight = true;
    try {
      if (!Array.isArray(job.prefixes)) {
        job.status = 'error';
        job.error = '任务状态异常，请重新测试';
        return;
      }
      while (!disposed && job.status === 'running' && jobsByModel[job.modelAlias] === job) {
        const now = nowFn();
        const due = job.prefixes
          .filter((p) => p.status === 'pending' && p.dueAt <= now)
          .sort((a, b) => a.dueAt - b.dueAt)[0];
        if (!due) break;

        const dispatchedAt = nowFn();
        due.status = 'measuring';
        due.dispatchedAt = dispatchedAt;
        due.actualGapMs = Math.max(1, dispatchedAt - job.startedAt);
        persistJobs();
        try {
          const res = await transport.sendProbeChat({
            providerId: job.providerId,
            modelId: job.modelId,
            promptText: `${buildPrefixText(due.seed)}\n\n请只回复 OK`,
            maxTokens: 16,
            signal: signalFor(job)
          });
          if (disposed || job.status !== 'running' || jobsByModel[job.modelAlias] !== job) break;
          if (res && Number.isFinite(res.hitRatio)) {
            due.status = 'done';
            due.measuredAt = dispatchedAt;
            due.actualGapMs = Math.max(1, dispatchedAt - job.startedAt);
            due.hitRatio = Math.min(1, Math.max(0, res.hitRatio));
            due.hitTokens = Number.isFinite(res.hitTokens) ? res.hitTokens : null;
            due.missTokens = Number.isFinite(res.missTokens) ? res.missTokens : null;
          } else {
            due.status = 'error';
            due.error = '响应缺少命中率';
          }
        } catch (err) {
          if (disposed || job.status !== 'running' || jobsByModel[job.modelAlias] !== job) break;
          due.status = 'error';
          due.error = shortError(err);
        }
        persistJobs();

        if (isColdStop(job)) {
          job.reachedCold = true;
          for (const p of job.prefixes) {
            if (p.status === 'pending' || p.status === 'measuring') p.status = 'skipped';
          }
          finalizeJob(job);
          break;
        }
      }
      if (!disposed && job.status === 'running' && jobsByModel[job.modelAlias] === job && !job.prefixes.some((p) => p.status === 'pending')) {
        job.reachedCold = false;
        finalizeJob(job);
      }
    } finally {
      measuringInFlight = false;
      if (!disposed && jobsByModel[job.modelAlias] === job) {
        persistJobs();
        notifyChange();
      }
    }
  }

  function cancelProbe(modelAlias) {
    const job = jobsByModel[modelAlias];
    if (!job || (job.status !== 'warming' && job.status !== 'running')) return false;
    for (const p of job.prefixes || []) {
      if (p.status === 'pending' || p.status === 'measuring') p.status = 'skipped';
    }
    job.status = 'cancelled';
    try { jobAborts.get(job)?.abort(); } catch { /* 忽略 */ }
    persistJobs();
    notifyChange();
    return true;
  }

  function dispose() {
    disposed = true;
    for (const job of Object.values(jobsByModel)) {
      if (job && (job.status === 'warming' || job.status === 'running')) {
        try { jobAborts.get(job)?.abort(); } catch { /* 忽略 */ }
      }
    }
  }

  function getSnapshot() {
    return {
      runningModel: runningJob()?.modelAlias || null,
      jobs: jobsByModel,
      profiles: loadCacheProfiles(storage)
    };
  }

  async function whenIdle() {
    while (backgroundTasks.size > 0) {
      await Promise.all(Array.from(backgroundTasks));
    }
  }

  return { startProbe, tick, cancelProbe, dispose, getSnapshot, whenIdle };
}
