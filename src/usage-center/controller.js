import { createKapUsageSource } from './kap-source.js';
import { createLedgerStore } from './ledger-store.js';
import { createPriceClassifier } from './pricing.js';
import { createFileState, ingestChunk, mergeSummaries } from './wire-ledger.js';

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

function isAbort(error, signal) {
  return signal?.aborted === true || error?.name === 'AbortError' || error?.name === 'TimeoutError';
}

function sameSessionIdText(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (!left || !right) return false;
  if (left === right) return true;
  return left.replace(/^session_/, '') === right.replace(/^session_/, '');
}

function sameSession(record, sessionId) {
  return sameSessionIdText(record?.sessionId, sessionId);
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

export function createUsageCenterController(options = {}) {
  const source = options.source || createKapUsageSource(options.sourceOptions || {});
  const store = options.store || createLedgerStore();
  const classifyUsageFactory = options.classifyUsageFactory || createPriceClassifier;
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};
  const concurrency = Math.max(1, Math.floor(options.concurrency || 8));
  const chunkBytes = Math.max(1, Math.floor(options.chunkBytes || 4 * 1024 * 1024));
  const timeSliceMs = Math.max(1, Number(options.timeSliceMs) || 16);
  const dashboardRefreshMs = Math.max(1, Number(options.dashboardRefreshMs) || 30000);
  const tailFallbackMs = Math.max(1, Number(options.tailFallbackMs) || 5_000);
  const tailDebounceMs = Math.max(0, Number(options.tailDebounceMs) || 700);
  const idleTailStopMs = Math.max(1, Number(options.idleTailStopMs) || 300_000);
  const timers = {
    setTimeout: options.timers?.setTimeout || globalThis.setTimeout.bind(globalThis),
    clearTimeout: options.timers?.clearTimeout || globalThis.clearTimeout.bind(globalThis),
    setInterval: options.timers?.setInterval || globalThis.setInterval.bind(globalThis),
    clearInterval: options.timers?.clearInterval || globalThis.clearInterval.bind(globalThis)
  };
  const now = options.now || (() => Date.now());
  const nowMono = options.nowMono || (() => globalThis.performance?.now?.() ?? Date.now());
  const yieldTurn = options.yieldTurn || (() => new Promise(resolve => {
    if (globalThis.scheduler?.yield) globalThis.scheduler.yield().then(resolve);
    else timers.setTimeout(resolve, 0);
  }));
  const isVisible = options.isVisible || (() => true);

  const recordsMap = new Map();
  const knownFiles = new Map();
  const pendingDirty = new Map();
  const pendingDeletes = new Set();
  const knownSessionIds = new Set();
  const fileQueues = new Map();
  const intervals = new Set();
  const timeouts = new Set();
  const controllers = new Set();
  let classifier = createPriceClassifier({ modelMap: {}, providerMap: {} });
  let modelMapSnapshot = {};
  let defaultModelSnapshot = '';
  let loopControl = null;
  let activationAt = 0;
  let routeMapsReady = false;
  let routeFingerprint = '';
  let routeMapsRequestId = 0;
  let loaded = false;
  let initPromise = null;
  let generation = 0;
  let destroyed = false;
  let dashboardController = null;
  let dashboardInterval = null;
  let tailInterval = null;
  let dashboardLoopRunning = false;
  let tailLoopRunning = false;
  let tailDebounceTimer = null;
  let tailDebounceSession = '';
  let activeSessionId = '';
  let lastActivityAtMs = 0;
  let status = 'idle';
  let error = '';
  let progress = { doneFiles: 0, totalFiles: 0 };
  let failedCount = 0;
  let lastRefreshAt = 0;
  let updatedAt = 0;
  let isLoading = false;
  let lastProgressEmitAt = 0;
  let lastProgressEmitDone = 0;

  function validRun(runGen, signal) {
    return !destroyed && !signal?.aborted && (runGen === null || runGen === generation);
  }

  function getSnapshot() {
    return {
      status,
      progress: { ...progress },
      failedCount,
      fileCount: recordsMap.size,
      lastRefreshAt,
      updatedAt,
      routeMapsReady,
      isLoading,
      error
    };
  }

  function emit(force = false) {
    if (destroyed) return;
    const current = now();
    if (!force && current - lastProgressEmitAt < 100 && progress.doneFiles - lastProgressEmitDone < 8) return;
    lastProgressEmitAt = current;
    lastProgressEmitDone = progress.doneFiles;
    onChange(getSnapshot());
  }

  function makeController() {
    const controller = new AbortController();
    controllers.add(controller);
    return controller;
  }

  function releaseController(controller) {
    controllers.delete(controller);
  }

  function routeMapsFingerprintOf(maps) {
    const normalize = (value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
      return Object.keys(value).sort().map((key) => [key, value[key]]);
    };
    try {
      return JSON.stringify({ modelMap: normalize(maps?.modelMap), providerMap: normalize(maps?.providerMap) });
    } catch {
      return '';
    }
  }

  async function refreshRouteMaps() {
    const requestId = ++routeMapsRequestId;
    try {
      const maps = await source.fetchRouteMaps();
      if (destroyed || requestId !== routeMapsRequestId) return;
      classifier = classifyUsageFactory(maps || { modelMap: {}, providerMap: {} });
      if (maps?.modelMap && typeof maps.modelMap === 'object' && !Array.isArray(maps.modelMap)) modelMapSnapshot = maps.modelMap;
      if (typeof maps?.defaultModel === 'string' && maps.defaultModel) defaultModelSnapshot = maps.defaultModel;
      loopControl = maps?.loopControl || null;
      routeMapsReady = true;
      routeFingerprint = routeMapsFingerprintOf(maps);
    } catch {
      if (destroyed || requestId !== routeMapsRequestId) return;
      if (!classifier) classifier = classifyUsageFactory({ modelMap: {}, providerMap: {} });
    }
  }

  function init() {
    if (destroyed) return Promise.resolve();
    if (loaded) return Promise.resolve();
    if (initPromise) return initPromise;
    initPromise = (async () => {
      activationAt = await store.getOrCreateActivationAt();
      if (destroyed) return;
      await refreshRouteMaps();
      if (destroyed) return;
      const stored = await store.loadAllFiles();
      if (destroyed) return;
      recordsMap.clear();
      knownFiles.clear();
      for (const record of Array.isArray(stored) ? stored : []) {
        if (record?.fileKey && record?.state?.summary) {
          recordsMap.set(record.fileKey, record);
          knownFiles.set(record.fileKey, recordMeta(record));
        }
      }
      loaded = true;
    })().catch(errorValue => {
      initPromise = null;
      throw errorValue;
    });
    return initPromise;
  }

  async function withFileLock(fileKey, fn) {
    const previous = fileQueues.get(fileKey) || Promise.resolve();
    const task = previous.catch(() => {}).then(fn);
    fileQueues.set(fileKey, task);
    try {
      return await task;
    } finally {
      if (fileQueues.get(fileKey) === task) fileQueues.delete(fileKey);
    }
  }

  async function flushDirty(context, runGen, signal) {
    if (!validRun(runGen, signal)) return;
    const batchMap = new Map();
    for (const [fileKey, record] of pendingDirty) {
      if (recordsMap.get(fileKey) === record) batchMap.set(fileKey, record);
      else pendingDirty.delete(fileKey);
    }
    for (const record of context.dirty.splice(0)) {
      if (recordsMap.get(record.fileKey) === record) batchMap.set(record.fileKey, record);
    }
    const batch = [...batchMap.values()];
    if (!batch.length) return;
    try {
      await store.putFiles(batch);
      for (const record of batch) {
        if (pendingDirty.get(record.fileKey) === record) pendingDirty.delete(record.fileKey);
      }
    } catch {
      context.failed += 1;
      for (const record of batch) {
        if (recordsMap.get(record.fileKey) === record) pendingDirty.set(record.fileKey, record);
      }
    }
  }

  async function flushDeletes(context, runGen, signal) {
    if (!validRun(runGen, signal)) return;
    for (const fileKey of context.deleted.splice(0)) pendingDeletes.add(fileKey);
    for (const fileKey of [...pendingDeletes]) {
      if (recordsMap.has(fileKey)) pendingDeletes.delete(fileKey);
    }
    const batch = [...pendingDeletes];
    if (!batch.length) return;
    try {
      await store.deleteFiles(batch);
      for (const fileKey of batch) {
        if (!recordsMap.has(fileKey)) pendingDeletes.delete(fileKey);
      }
    } catch {
      context.failed += 1;
    }
  }

  async function processOneFile(meta, signal, runGen, context) {
    if (!meta?.fileKey || !meta?.path || !validRun(runGen, signal)) return { committed: false };
    return withFileLock(meta.fileKey, async () => {
      if (!validRun(runGen, signal)) return { committed: false };
      const oldRecord = recordsMap.get(meta.fileKey) || null;
      try {
        const stat = await source.statWire(meta.path, signal);
        if (!validRun(runGen, signal)) return { committed: false };
        if (stat === null) {
          knownFiles.delete(meta.fileKey);
          if (oldRecord) {
            recordsMap.delete(meta.fileKey);
            context.deleted.push(meta.fileKey);
          }
          const sid = String(meta.sessionId || oldRecord?.sessionId || '');
          if (sid) {
            const stillHasRecord = [...recordsMap.values()].some((r) => r.sessionId === sid);
            if (!stillHasRecord) knownSessionIds.delete(sid);
          }
          return { committed: false, deleted: Boolean(oldRecord) };
        }
        const prevSize = Number.isFinite(oldRecord?.size) ? oldRecord.size : (oldRecord?.state?.offset ?? 0);
        const mtimeChanged = Boolean(oldRecord && Number(oldRecord.mtimeMs || 0) !== Number(stat.mtimeMs || 0));
        const baseTruncated = Boolean(oldRecord && (stat.size < prevSize || (stat.size === prevSize && mtimeChanged)));
        let scanResult = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          // 单文件扫描期间固定 classifier 与指纹：若中途 reloadRouteMaps 改变了映射，丢弃本轮重扫，避免新旧计价器混算
          const scanClassifier = classifier;
          const scanFingerprint = routeFingerprint;
          const routeStale = Boolean(oldRecord && oldRecord.routeFingerprint !== scanFingerprint);
          if (attempt === 0 && oldRecord && stat.size === prevSize && oldRecord.state.offset === prevSize && !mtimeChanged && !routeStale) return { committed: false, skipped: true };
          // 与 cli-usage.js 同尺寸启发式对齐：物理 size 比上次观测变小、或「同尺寸但 mtime 改变」都按重写从 0 扫
          // （与游标 state.offset 解耦：上次停在半行时 state.offset 小于物理 size）；路由映射变化后也全量重扫重算费用
          const truncated = baseTruncated || routeStale;
          const workState = oldRecord && !truncated
            ? cloneState(oldRecord.state)
            : createFileState({ isMain: meta.isMain, agentName: meta.agentName, sessionId: meta.sessionId });
          let totalConsumed = 0;
          let readWindow = chunkBytes;
          while (workState.offset < stat.size) {
            if (!validRun(runGen, signal)) return { committed: false };
            const start = workState.offset;
            const end = Math.min(start + readWindow, stat.size);
            const bytes = await source.readRange(meta.path, start, end, signal);
            if (!validRun(runGen, signal)) return { committed: false };
            const result = ingestChunk(workState, bytes, { classifyUsage: scanClassifier.classifyUsage, activationAt });
            totalConsumed += result.bytesConsumed;
            if (result.bytesConsumed === 0) {
              if (end >= stat.size) break;
              // 单行长度超过 chunkBytes 时窗口内无换行：倍增窗口继续读到完整行，避免游标永久卡死
              readWindow = Math.min(stat.size - start, readWindow * 2);
              continue;
            }
            readWindow = chunkBytes;
          }
          if (!validRun(runGen, signal)) return { committed: false };
          if (scanFingerprint !== routeFingerprint) {
            scanResult = { retry: true };
            continue;
          }
          scanResult = { retry: false, workState, totalConsumed, truncated, scanFingerprint };
          break;
        }
        if (!scanResult || scanResult.retry) return { committed: false };
        const { workState, totalConsumed, truncated, scanFingerprint } = scanResult;
        if (totalConsumed === 0 && !truncated && oldRecord && !mtimeChanged && stat.size === prevSize) return { committed: false, skipped: true };
        const committed = {
          ...(oldRecord || {}),
          path: meta.path,
          fileKey: meta.fileKey,
          sessionId: meta.sessionId,
          agentName: meta.agentName,
          isMain: meta.isMain === true,
          cwdName: typeof meta.cwdName === 'string' ? meta.cwdName : (oldRecord?.cwdName || ''),
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          routeFingerprint: scanFingerprint,
          state: workState,
          updatedAt: now()
        };
        recordsMap.set(meta.fileKey, committed);
        if (committed.sessionId) knownSessionIds.add(String(committed.sessionId));
        context.dirty.push(committed);
        if (context.dirty.length >= 16) await flushDirty(context, runGen, signal);
        return { committed: true };
      } catch (errorValue) {
        if (isAbort(errorValue, signal) || !validRun(runGen, signal)) return { committed: false };
        context.failed += 1;
        failedCount += 1;
        return { committed: false, failed: true };
      }
    });
  }

  function recordMeta(record) {
    return {
      path: record.path,
      fileKey: record.fileKey,
      sessionId: record.sessionId,
      agentName: record.agentName,
      isMain: record.isMain,
      cwdName: record.cwdName
    };
  }

  async function refreshDashboard(refreshOptions = {}) {
    if (destroyed) return getSnapshot();
    generation += 1;
    const runGen = generation;
    dashboardController?.abort();
    const controller = makeController();
    dashboardController = controller;
    const signal = controller.signal;
    const context = { dirty: [], deleted: [], failed: 0 };
    let discoveredFailure = false;
    isLoading = true;
    status = 'loading';
    error = '';
    failedCount = 0;
    progress = { doneFiles: 0, totalFiles: 0 };
    lastProgressEmitAt = 0;
    lastProgressEmitDone = 0;
    emit(true);
    try {
      await init();
      if (!validRun(runGen, signal)) return getSnapshot();
      if (!routeMapsReady || refreshOptions.force) {
        await refreshRouteMaps();
        if (!validRun(runGen, signal)) return getSnapshot();
      }
      const candidates = new Map();
      for (const meta of knownFiles.values()) candidates.set(meta.fileKey, { ...meta });
      for (const record of recordsMap.values()) candidates.set(record.fileKey, recordMeta(record));
      if (refreshOptions.discoverNew === true || recordsMap.size === 0) {
        try {
          const discovered = await source.listAllWirePaths(signal);
          if (!validRun(runGen, signal)) return getSnapshot();
          for (const file of discovered?.files || []) {
            if (file?.fileKey && file?.path) candidates.set(file.fileKey, file);
          }
          if (discovered?.failedDirs > 0) {
            context.failed += discovered.failedDirs;
            failedCount += discovered.failedDirs;
            discoveredFailure = true;
          }
        } catch (errorValue) {
          if (isAbort(errorValue, signal) || !validRun(runGen, signal)) return getSnapshot();
          discoveredFailure = true;
          context.failed += 1;
          failedCount += 1;
          error = String(errorValue?.message || '读取会话目录失败').slice(0, 160);
        }
      }
      for (const file of Array.isArray(refreshOptions.extraFiles) ? refreshOptions.extraFiles : []) {
        if (file?.fileKey && file?.path) candidates.set(file.fileKey, file);
      }
      for (const [key, meta] of candidates) knownFiles.set(key, meta);
      const items = [...candidates.values()];
      if (discoveredFailure && items.length === 0 && recordsMap.size === 0) {
        status = 'error';
        isLoading = false;
        updatedAt = now();
        emit(true);
        return getSnapshot();
      }
      for (const item of items) {
        if (item?.sessionId) knownSessionIds.add(String(item.sessionId));
      }
      progress.totalFiles = items.length;
      emit(true);
      let sliceStart = nowMono();
      await mapPool(items, concurrency, async item => {
        await processOneFile(item, signal, runGen, context);
        if (!validRun(runGen, signal)) return;
        progress.doneFiles += 1;
        emit(false);
        if (nowMono() - sliceStart >= timeSliceMs) {
          await yieldTurn();
          sliceStart = nowMono();
        }
      });
      if (!validRun(runGen, signal)) return getSnapshot();
      await flushDirty(context, runGen, signal);
      await flushDeletes(context, runGen, signal);
      if (!validRun(runGen, signal)) return getSnapshot();
      isLoading = false;
      lastRefreshAt = now();
      updatedAt = lastRefreshAt;
      status = context.failed > 0 || discoveredFailure ? 'partial' : 'ready';
      failedCount = context.failed;
      emit(true);
      return getSnapshot();
    } catch (errorValue) {
      if (!validRun(runGen, signal)) return getSnapshot();
      isLoading = false;
      status = recordsMap.size ? 'partial' : 'error';
      error = String(errorValue?.message || '刷新失败').slice(0, 160);
      updatedAt = now();
      emit(true);
      return getSnapshot();
    } finally {
      if (dashboardController === controller) dashboardController = null;
      releaseController(controller);
    }
  }

  async function refreshActiveSession(sessionId) {
    if (!sessionId || destroyed) return;
    const controller = makeController();
    const signal = controller.signal;
    try {
      await init();
      if (destroyed || signal.aborted) return;
      const existing = [...recordsMap.values()].find(record => record.isMain && sameSession(record, sessionId));
      const meta = existing || await source.resolveSessionWirePath(sessionId, 'main', signal);
      if (!meta || destroyed || signal.aborted) return;
      if (meta.sessionId) knownSessionIds.add(String(meta.sessionId));
      const context = { dirty: [], deleted: [], failed: 0 };
      const result = await processOneFile(meta, signal, null, context);
      if (destroyed || signal.aborted) return;
      await flushDirty(context, null, signal);
      await flushDeletes(context, null, signal);
      if (destroyed || signal.aborted) return;
      if (result.committed || result.deleted) updatedAt = now();
      emit(true);
    } catch (errorValue) {
      if (!isAbort(errorValue, signal) && !destroyed) emit(true);
    } finally {
      releaseController(controller);
    }
  }

  function trackInterval(callback, delay) {
    const handle = timers.setInterval(callback, delay);
    intervals.add(handle);
    return handle;
  }

  function clearTrackedInterval(handle) {
    if (handle === null) return;
    timers.clearInterval(handle);
    intervals.delete(handle);
  }

  function startDashboardLoop() {
    if (destroyed || dashboardLoopRunning) return;
    dashboardLoopRunning = true;
    dashboardInterval = trackInterval(() => {
      if (!isVisible() || isLoading || destroyed) return;
      void refreshDashboard({ discoverNew: false });
    }, dashboardRefreshMs);
  }

  function stopDashboardLoop() {
    dashboardLoopRunning = false;
    clearTrackedInterval(dashboardInterval);
    dashboardInterval = null;
    generation += 1;
    dashboardController?.abort();
    isLoading = false;
    if (status === 'loading') status = recordsMap.size ? 'partial' : 'idle';
  }

  function clearTailDebounce() {
    if (tailDebounceTimer !== null) {
      timers.clearTimeout(tailDebounceTimer);
      timeouts.delete(tailDebounceTimer);
      tailDebounceTimer = null;
    }
  }

  function setActiveSession(sessionId) {
    activeSessionId = typeof sessionId === 'string' ? sessionId : '';
    lastActivityAtMs = now();
  }

  function notifyActivity(sessionId) {
    if (destroyed || typeof sessionId !== 'string' || !sessionId) return;
    if (activeSessionId && !sameSessionIdText(activeSessionId, sessionId)) return;
    lastActivityAtMs = now();
    if (!tailLoopRunning) return;
    tailDebounceSession = activeSessionId || sessionId;
    if (tailDebounceTimer !== null) return;
    const handle = timers.setTimeout(() => {
      timeouts.delete(handle);
      tailDebounceTimer = null;
      const target = tailDebounceSession;
      tailDebounceSession = '';
      if (!destroyed && tailLoopRunning && isVisible() && target) void refreshActiveSession(target);
    }, tailDebounceMs);
    tailDebounceTimer = handle;
    timeouts.add(handle);
  }

  function startTailLoop() {
    if (destroyed || tailLoopRunning) return;
    tailLoopRunning = true;
    tailInterval = trackInterval(() => {
      if (!isVisible() || destroyed || !activeSessionId) return;
      if (now() - lastActivityAtMs >= idleTailStopMs) return;
      void refreshActiveSession(activeSessionId);
    }, tailFallbackMs);
  }

  function stopTailLoop() {
    tailLoopRunning = false;
    clearTrackedInterval(tailInterval);
    tailInterval = null;
    clearTailDebounce();
    tailDebounceSession = '';
  }

  async function rebuildIndex() {
    if (destroyed) return;
    stopDashboardLoop();
    await store.clearAll();
    if (destroyed) return;
    recordsMap.clear();
    knownFiles.clear();
    knownSessionIds.clear();
    pendingDirty.clear();
    pendingDeletes.clear();
    loaded = false;
    initPromise = null;
    routeMapsReady = false;
    await init();
    if (destroyed) return;
    await refreshDashboard({ discoverNew: true, force: true });
  }

  function getStats() {
    return {
      activeIntervals: intervals.size,
      activeTimers: timeouts.size,
      isDashboardLoopRunning: dashboardLoopRunning,
      isTailLoopRunning: tailLoopRunning,
      destroyed,
      status
    };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    generation += 1;
    stopDashboardLoop();
    stopTailLoop();
    for (const controller of controllers) controller.abort();
    controllers.clear();
    for (const handle of intervals) timers.clearInterval(handle);
    intervals.clear();
    for (const handle of timeouts) timers.clearTimeout(handle);
    timeouts.clear();
    fileQueues.clear();
    pendingDirty.clear();
    pendingDeletes.clear();
    store.close?.();
  }

  return {
    init,
    getSnapshot,
    getRecords: () => [...recordsMap.values()],
    getMainSummaryForSession(sessionId) {
      return [...recordsMap.values()].find(record => record.isMain && sameSession(record, sessionId))?.state?.summary || null;
    },
    getMainLiveTurn(sessionId) {
      const record = [...recordsMap.values()].find(r => r.isMain && sameSession(r, sessionId));
      const openTurns = record?.state?.openTurns;
      if (!openTurns || typeof openTurns !== 'object') return null;
      const keys = Object.keys(openTurns);
      if (!keys.length) return null;
      keys.sort((a, b) => Number(b) - Number(a));
      const open = openTurns[keys[0]];
      if (!open) return null;
      return {
        turnId: String(keys[0]),
        b: [...(open.b || [0, 0, 0, 0])],
        costNano: Number(open.costNano) || 0,
        steps: Number(open.steps) || 0,
        models: Array.isArray(open.models) ? [...open.models] : [],
        hasSubscription: Boolean(open.hasSubscription),
        kind: open.lastModel ? (classifier?.modelKindOf?.(open.lastModel) || 'unpriced') : 'subscription',
        lastUsageTime: Number(open.lastUsageTime) || 0
      };
    },
    getLoopControl: () => loopControl,
    getModelKind(modelAlias) {
      if (!modelAlias) return 'unpriced';
      return classifier?.modelKindOf?.(modelAlias) || 'unpriced';
    },
    listModelAliases() {
      return Object.keys(modelMapSnapshot || {});
    },
    getDefaultModel: () => defaultModelSnapshot,
    reloadRouteMaps: async () => {
      await refreshRouteMaps();
      return defaultModelSnapshot;
    },
    getModelLabel(modelAlias) {
      return classifier?.displayLabelOf?.(modelAlias) || modelAlias || '';
    },
    getModelBaseId(modelAlias) {
      return classifier?.baseModelIdOf?.(modelAlias) || modelAlias || '';
    },
    findAliasByModelLabel(label) {
      return classifier?.findAliasByModelLabel?.(label) || '';
    },
    getMaxContextSize(modelAlias) {
      if (!modelAlias) return null;
      return classifier?.maxContextSizeOf?.(modelAlias) ?? null;
    },
    getActivationAt: () => activationAt,
    getMerged: (mergeOptions = {}) => mergeSummaries([...recordsMap.values()], {
      ...mergeOptions,
      discoveredSessionIds: [...knownSessionIds, ...(Array.isArray(mergeOptions.discoveredSessionIds) ? mergeOptions.discoveredSessionIds : [])]
    }),
    refreshDashboard,
    refreshActiveSession,
    startDashboardLoop,
    stopDashboardLoop,
    startTailLoop,
    stopTailLoop,
    setActiveSession,
    notifyActivity,
    rebuildIndex,
    destroy,
    getStats
  };
}
