/**
 * 补丁（桌面端注入）模式的按天用量自积累：无 App 看门狗时的长期统计兜底。
 *
 * turn.step.completed 携带的增量用量按天攒进 localStorage；安装器写的
 * usageDaily（wire.jsonl 全量扫描）到达时按天取大合并——文件是全量真值
 * 但只覆盖到扫描那一刻，积累值补它之后的缺口。
 *
 * 桶口径必须与文件扫描完全一致（metrics.addUsageToBucket：input 记全部输入
 * ＝非缓存 + 缓存读 + 缓存创建），否则「按天取大」是拿两种口径互相压制：
 * 积累侧少算缓存时永远被文件侧顶掉，今日增量与缓存命中率都会失真。
 *
 * 格式版本与兼容约定（与扩展侧 cli-usage.js 的 INDEX_VERSION 同构）：
 * 桶结构或口径一变就把 BUCKET_VERSION 加一，只处置上一版、随即删除旧键，
 * 不做多版本兼容链。扩展侧对应的动作是 bump INDEX_VERSION 让索引整体作废
 * 重扫——那边真值在 wire.jsonl 可重建；这边的积累是页内实时增量、不可重建，
 * 所以选择一次性搬迁而不是丢弃。
 */

import { addUsageToBucket, emptyUsageBucket, getOwnKey, normalizeUsage, setOwnKey, totalInputTokens } from '../metrics.js';

const BUCKET_VERSION = 2;
const STORAGE_KEY = `kcm.daily.v${BUCKET_VERSION}`;
// v1 的 input 只记非缓存输入（口径与文件扫描不一致，且未记缓存创建），
// 只在 v2 键缺席时读一次，搬迁后连旧键一起删掉；v1 之外不新增兼容分支。
const LEGACY_STORAGE_KEY = `kcm.daily.v${BUCKET_VERSION - 1}`;
const MAX_DAYS = 90;
const WRITE_DEBOUNCE_MS = 2_000;

let mem = null; // 懒加载的内存缓存
let writeTimer = null;
let revision = 0;

function todayKey(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch (error) {
    return null;
  }
}

/** v1 桶 → v2 桶：把 cacheRead 并进 input（v2 的 input 是全部输入） */
function migrateV1(legacy) {
  const next = {};
  for (const [day, record] of Object.entries(legacy || {})) {
    if (!record || typeof record !== 'object') continue;
    const cacheRead = Number(record.cacheRead) || 0;
    next[day] = {
      input: (Number(record.input) || 0) + cacheRead,
      output: Number(record.output) || 0,
      cacheRead
    };
  }
  return next;
}

function load() {
  if (mem) return mem;
  mem = {};
  const s = storage();
  if (!s) return mem;
  try {
    const parsed = JSON.parse(s.getItem(STORAGE_KEY) || 'null');
    if (parsed && typeof parsed === 'object') {
      mem = parsed;
      return mem;
    }
  } catch (error) {
    // 解析失败按无积累处理，下面再试迁移
  }
  try {
    const legacy = JSON.parse(s.getItem(LEGACY_STORAGE_KEY) || 'null');
    if (legacy && typeof legacy === 'object') {
      mem = migrateV1(legacy);
      scheduleWrite(); // 迁移结果落盘，旧键在写入成功后清掉
    }
  } catch (error) {
    mem = {};
  }
  return mem;
}

function scheduleWrite() {
  if (writeTimer || !storage()) return;
  writeTimer = setTimeout(flush, WRITE_DEBOUNCE_MS);
}

/**
 * 落盘：先重读存储、与 mem 按天取大合并再写回——桌面端可开多窗，两个窗口
 * 各自积累各自会话的增量，直写会把他窗刚落的增量整份覆盖（mergeDaily 就是
 * 「按天取大」的现成实现，与文件合并同口径）。读/写失败只留内存态。
 */
function flush() {
  writeTimer = null;
  const s = storage();
  if (!s || !mem) return;
  try {
    const stored = JSON.parse(s.getItem(STORAGE_KEY) || 'null');
    if (stored && typeof stored === 'object') mem = mergeDaily(stored);
    s.setItem(STORAGE_KEY, JSON.stringify(mem));
    s.removeItem?.(LEGACY_STORAGE_KEY);
  } catch (error) {
    // 写不进（满/禁用）就只留内存态，面板行为不中断
  }
}

/** 立即落盘（防抖窗口内的增量不丢）：pagehide / 页面转隐藏 / 测试用 */
export function flushAccumulated() {
  if (writeTimer) clearTimeout(writeTimer);
  flush();
}

/** 他窗写入同一存储键：本地 mem 重读、按天取大合并（event.newValue 缺席时重读存储） */
export function syncAccumulatedFromStorage(newValue) {
  if (!mem) return; // 本地还没积累过：下次 load() 自然读到他窗的值
  try {
    const raw = typeof newValue === 'string' ? newValue : storage()?.getItem(STORAGE_KEY);
    const stored = JSON.parse(raw || 'null');
    if (stored && typeof stored === 'object') {
      mem = mergeDaily(stored);
      revision += 1;
    }
  } catch (error) {
    // 脏数据忽略，维持本地现状
  }
}

// 多窗口与生命周期挂钩（无 window 的环境——纯 Node 单测——自动跳过）：
// - storage：他窗写入时本地缓存重读合并（账号表同款通路，见 accounts.js）
// - pagehide / visibilitychange(hidden)：防抖窗口内页面就可能被卸载或隐藏，
//   立即落盘保住增量
try {
  globalThis.addEventListener?.('storage', (event) => {
    if (event.key && event.key !== STORAGE_KEY) return;
    syncAccumulatedFromStorage(event.newValue);
  });
  globalThis.addEventListener?.('pagehide', () => flushAccumulated());
  globalThis.document?.addEventListener?.('visibilitychange', () => {
    if (globalThis.document?.visibilityState === 'hidden') flushAccumulated();
  });
} catch (error) {
  // 无事件环境：不影响积累本身
}

/** 丢弃内存缓存，下次访问重新读存储（外部清空存储后同步 / 测试隔离用） */
export function resetAccumulatedCache() {
  mem = null;
  revision += 1;
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
}

export function accumulatedRevision() {
  return revision;
}

/** turn.step.completed 的增量用量入今日桶（口径见文件头：input 记全部输入） */
export function noteStepUsage(usage, isSubagent = false) {
  const normalized = normalizeUsage(usage);
  if (!totalInputTokens(normalized) && !normalized.outputTokens) return;
  const map = load();
  const key = todayKey();
  const bucket = map[key] || (map[key] = emptyUsageBucket());
  addUsageToBucket(bucket, normalized);
  if (isSubagent) addUsageToBucket(bucket.sub || (bucket.sub = emptyUsageBucket()), normalized);
  // 裁剪过旧天数
  const keys = Object.keys(map).sort();
  while (keys.length > MAX_DAYS) delete map[keys.shift()];
  revision += 1;
  scheduleWrite();
}

/**
 * 按天取大合并：文件（wire.jsonl 全量扫描）与页内积累谁大用谁。
 * 文件含 CLI 等全部本地会话但只到上次扫描时刻；积累只含桌面端会话但实时。
 * 取大消除双算，同时各补各的缺口（两侧同口径，比较才有意义）。
 */
export function mergeDaily(fileDaily) {
  const out = {};
  for (const [day, rec] of Object.entries(fileDaily || {})) {
    if (rec && typeof rec === 'object') setOwnKey(out, day, { ...rec });
  }
  for (const [day, rec] of Object.entries(load())) {
    if (!rec || typeof rec !== 'object') continue;
    const cur = getOwnKey(out, day) || emptyUsageBucket();
    const merged = {
      ...emptyUsageBucket(),
      ...cur,
      ...rec,
      input: Math.max(Number(cur.input) || 0, Number(rec.input) || 0),
      output: Math.max(Number(cur.output) || 0, Number(rec.output) || 0),
      cacheRead: Math.max(Number(cur.cacheRead) || 0, Number(rec.cacheRead) || 0)
    };
    if (cur.sub || rec.sub) {
      merged.sub = {
        ...emptyUsageBucket(),
        ...(cur.sub || {}),
        ...(rec.sub || {}),
        input: Math.max(Number(cur.sub?.input) || 0, Number(rec.sub?.input) || 0),
        output: Math.max(Number(cur.sub?.output) || 0, Number(rec.sub?.output) || 0),
        cacheRead: Math.max(Number(cur.sub?.cacheRead) || 0, Number(rec.sub?.cacheRead) || 0)
      };
    }
    setOwnKey(out, day, merged);
  }
  return out;
}

/** 页内是否已攒到任何数据 */
export function hasAccumulated() {
  return Object.keys(load()).length > 0;
}
