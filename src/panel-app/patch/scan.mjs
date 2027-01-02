#!/usr/bin/env node
/**
 * usage-daily 生成器（安装器调用，Node ≥16）
 *
 * 全量扫描 ~/.kimi-code/sessions 下各会话 agents 目录里的 wire.jsonl，
 * 把每条 usage.record 按天/按小时聚合成补丁面板直接加载的 usage-daily.js，
 * 并生成小版本文件供 loader 探测，避免每轮重读完整统计。
 *
 * 行解析与按天/按小时聚合复用扩展的 cli-usage.js 纯函数——浏览器侧
 * （扩展统计）与本脚本（安装器预填）永远同口径，不会各算各的。
 * 全新环境没有 sessions 目录或没有 node 时安装器会跳过预填，
 * 面板从安装时刻开始积累（页内 accumulate.js 兜底）。
 *
 * 用法：
 *   node scan.mjs                     # 原地重写同目录的 usage-daily.js（技能刷新用）
 *   node scan.mjs --sessions ~/.kimi-code/sessions --out <path>/usage-daily.js
 *   node scan.mjs --stdout            # 结果打到标准输出
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  combineFileDaily,
  combineFileHourly,
  emptyScanMeta,
  parseUsageLines,
  summarizeSessions
} from '../../cli-usage.js';
import { isSessionDirName, isSubagentAgentName, wirePathOf } from '../../session-files.js';
import { pruneHourlyUsage } from '../../metrics.js';
import { kimiHome, writeFileAtomic } from './atomic-write.mjs';

const READ_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_LINE_CHARS = 16 * 1024 * 1024;
const SCAN_CACHE_VERSION = 2;

/** 枚举 sessions 下的 wire.jsonl（命名规则见 session-files.js，与扩展侧同一份）。
 *  返回 path（文件系统路径，读取用）与 key（跨会话汇总键，与扩展侧索引同形）。 */
export function listWireFiles(sessionsDir, failures = []) {
  const files = [];
  if (!fs.existsSync(sessionsDir)) return files;
  const root = fs.realpathSync(sessionsDir);
  const workspaces = fs.readdirSync(root, { withFileTypes: true });
  for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue;
    const workspaceDir = path.join(root, workspace.name);
    let sessions;
    try {
      sessions = fs.readdirSync(workspaceDir, { withFileTypes: true });
    } catch (error) {
      if (error?.code !== 'ENOENT') failures.push(`${workspaceDir}: ${error?.message || error}`);
      continue;
    }
    for (const session of sessions) {
      if (!session.isDirectory() || !isSessionDirName(session.name)) continue;
      const agentsDir = path.join(workspaceDir, session.name, 'agents');
      let agents;
      try {
        agents = fs.readdirSync(agentsDir, { withFileTypes: true });
      } catch (error) {
        if (error?.code !== 'ENOENT') failures.push(`${agentsDir}: ${error?.message || error}`);
        continue;
      }
      for (const agent of agents) {
        if (!agent.isDirectory()) continue;
        const wire = path.join(agentsDir, agent.name, 'wire.jsonl');
        if (!fs.existsSync(wire)) continue;
        try {
          const stat = fs.lstatSync(wire);
          if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('不是普通文件');
          const real = fs.realpathSync(wire);
          if (!real.startsWith(root + path.sep)) throw new Error('文件指向 sessions 目录之外');
          files.push({
            path: real,
            key: wirePathOf(workspace.name, session.name, agent.name),
            isSubagent: isSubagentAgentName(agent.name)
          });
        } catch (error) {
          failures.push(`${wire}: ${error?.message || error}`);
        }
      }
    }
  }
  return files;
}

/** 流式读单个文件：按完整行喂给 parseUsageLines，跨块的多字节字符由
 *  StringDecoder 兜住；末尾未写完的行（无换行符）跳过，下次重扫补齐 */
function scanFileStream(filePath, daily, hourly, isSubagent, meta) {
  const decoder = new StringDecoder('utf8');
  let carry = '';
  let records = 0;
  const buffer = Buffer.alloc(READ_CHUNK_BYTES);
  const fd = fs.openSync(filePath, 'r');
  try {
    let read;
    while ((read = fs.readSync(fd, buffer, 0, READ_CHUNK_BYTES, null)) > 0) {
      const text = carry + decoder.write(buffer.subarray(0, read));
      const lastNewline = text.lastIndexOf('\n');
      if (lastNewline < 0) {
        carry = text;
        if (carry.length > MAX_LINE_CHARS) throw new Error('单行超过 16 MiB 上限');
        continue;
      }
      const complete = text.slice(0, lastNewline + 1);
      if (complete.split('\n').some((line) => line.length > MAX_LINE_CHARS)) throw new Error('单行超过 16 MiB 上限');
      carry = text.slice(lastNewline + 1);
      records += parseUsageLines(complete, daily, hourly, isSubagent, meta);
    }
    const tail = carry + decoder.end();
    if (tail.includes('\n')) {
      const complete = tail.slice(0, tail.lastIndexOf('\n') + 1);
      if (complete.split('\n').some((line) => line.length > MAX_LINE_CHARS)) throw new Error('单行超过 16 MiB 上限');
      records += parseUsageLines(complete, daily, hourly, isSubagent, meta);
    }
  } finally {
    fs.closeSync(fd);
  }
  return records;
}

/** 与 cli-usage.js readSecondaryModelAlias 同正则：[secondary_model] 的 model 字段 */
function readSecondaryModel(kimiHome) {
  try {
    const text = fs.readFileSync(path.join(kimiHome, 'config.toml'), 'utf8');
    const match = text.match(/\[secondary_model\][\s\S]*?model\s*=\s*"([^"]+)"/);
    return match ? match[1] : '';
  } catch (error) {
    return '';
  }
}

/** 全量扫描：返回 { daily, hourly, sessions, secondaryModel, fileCount, recordCount, failures }
 *
 *  逐文件的 daily/hourly/meta 先落进索引，再交给扩展侧的合并函数——
 *  「按天/按小时」的合流与「按会话（代理 × 模型）」的汇总都只有一份实现，
 *  面板预填与扩展扫描永远同口径。 */
export function scanSessions(sessionsDir, options = {}) {
  if (options.cacheFile) return scanSessionsCached(sessionsDir, options);
  const files = {};
  const failures = [];
  let recordCount = 0;
  for (const entry of listWireFiles(sessionsDir, failures)) {
    const meta = emptyScanMeta();
    const fileDaily = {};
    const fileHourly = {};
    try {
      recordCount += scanFileStream(entry.path, fileDaily, fileHourly, entry.isSubagent, meta);
      files[entry.key] = { daily: fileDaily, hourly: fileHourly, meta };
    } catch (error) {
      failures.push(`${entry.path}: ${error?.message || error}`);
    }
  }
  return {
    daily: combineFileDaily(files),
    hourly: combineFileHourly(files),
    sessions: summarizeSessions(files),
    secondaryModel: readSecondaryModel(path.dirname(path.resolve(sessionsDir))),
    fileCount: Object.keys(files).length,
    recordCount,
    failures
  };
}

function scanFileStreamRange(filePath, start, size, daily, hourly, isSubagent, meta) {
  let offset = start;
  let records = 0;
  let pending = Buffer.alloc(0);
  if (offset >= size) return { records, offset };
  const buffer = Buffer.alloc(READ_CHUNK_BYTES);
  const fd = fs.openSync(filePath, 'r');
  try {
    while (offset + pending.length < size) {
      const position = offset + pending.length;
      const wanted = Math.min(READ_CHUNK_BYTES, size - position);
      const read = fs.readSync(fd, buffer, 0, wanted, position);
      if (read <= 0) break;
      const chunk = buffer.subarray(0, read);
      const combined = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      const newline = combined.lastIndexOf(10);
      if (newline < 0) {
        pending = Buffer.from(combined);
        if (pending.length > MAX_LINE_CHARS) throw new Error('单行超过 16 MiB 上限');
        continue;
      }
      const complete = combined.subarray(0, newline + 1);
      if (complete.toString('utf8').split('\n').some((line) => line.length > MAX_LINE_CHARS)) {
        throw new Error('单行超过 16 MiB 上限');
      }
      records += parseUsageLines(complete.toString('utf8'), daily, hourly, isSubagent, meta);
      offset += complete.length;
      pending = Buffer.from(combined.subarray(newline + 1));
    }
  } finally {
    fs.closeSync(fd);
  }
  return { records, offset };
}

function readScanCache(cacheFile) {
  try {
    const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    return cache?.version === SCAN_CACHE_VERSION && cache.files && typeof cache.files === 'object'
      ? cache.files
      : {};
  } catch {
    return {};
  }
}

function validCacheRecord(record) {
  return record && typeof record === 'object'
    && Number.isSafeInteger(record.size) && record.size >= 0
    && Number.isSafeInteger(record.offset) && record.offset >= 0
    && Number.isSafeInteger(record.count) && record.count >= 0
    && Number.isFinite(record.mtimeMs)
    && record.daily && typeof record.daily === 'object'
    && record.hourly && typeof record.hourly === 'object'
    && record.meta && typeof record.meta === 'object';
}

function scanSessionsCached(sessionsDir, options) {
  const previous = readScanCache(options.cacheFile);
  const nextCache = {};
  const files = {};
  const failures = [];
  const now = typeof options.now === 'function' ? options.now : () => new Date();
  let recordCount = 0;
  for (const entry of listWireFiles(sessionsDir, failures)) {
    try {
      const stat = fs.statSync(entry.path);
      const mtimeMs = Number(stat.mtimeMs) || 0;
      const cached = Object.hasOwn(previous, entry.key) && validCacheRecord(previous[entry.key])
        ? previous[entry.key]
        : null;
      // 同尺寸但 mtime 变化按重写处理（与 cli-usage.js scanStartOffset 对同尺寸改 mtime 回退 0 一致）
      const sameSizeMtimeChanged = Boolean(cached && stat.size === cached.size && Number(cached.mtimeMs || 0) !== mtimeMs);
      const unchanged = Boolean(cached && stat.size === cached.size && !sameSizeMtimeChanged);
      // 增量条件按「已消费字节 offset」而非文件长度：尾部半行（offset < size）在文件追大后仍可从 offset 续扫
      const append = Boolean(cached && !sameSizeMtimeChanged && stat.size >= cached.size && cached.offset <= stat.size);
      let rec;
      if (unchanged) {
        rec = cached;
      } else if (append) {
        rec = cached;
        const scanned = scanFileStreamRange(
          entry.path,
          rec.offset,
          stat.size,
          rec.daily,
          rec.hourly,
          entry.isSubagent,
          rec.meta
        );
        rec.count += scanned.records;
        rec.offset = scanned.offset;
        rec.size = stat.size;
        rec.mtimeMs = mtimeMs;
      } else {
        rec = {
          size: stat.size,
          offset: 0,
          count: 0,
          daily: {},
          hourly: {},
          meta: emptyScanMeta()
        };
        const scanned = scanFileStreamRange(
          entry.path,
          rec.offset,
          stat.size,
          rec.daily,
          rec.hourly,
          entry.isSubagent,
          rec.meta
        );
        rec.count += scanned.records;
        rec.offset = scanned.offset;
        rec.size = stat.size;
        rec.mtimeMs = mtimeMs;
      }
      rec.hourly = pruneHourlyUsage(rec.hourly, 3, now());
      nextCache[entry.key] = rec;
      files[entry.key] = { daily: rec.daily, hourly: rec.hourly, meta: rec.meta };
      recordCount += rec.count;
    } catch (error) {
      failures.push(`${entry.path}: ${error?.message || error}`);
    }
  }
  try {
    fs.mkdirSync(path.dirname(options.cacheFile), { recursive: true });
    writeFileAtomic(options.cacheFile, JSON.stringify({ version: SCAN_CACHE_VERSION, files: nextCache }));
  } catch (error) {
    console.error(`[scan] 缓存写入失败（统计结果不受影响）：${error?.message || error}`);
  }
  return {
    daily: combineFileDaily(files),
    hourly: combineFileHourly(files),
    sessions: summarizeSessions(files),
    secondaryModel: readSecondaryModel(path.dirname(path.resolve(sessionsDir))),
    fileCount: Object.keys(files).length,
    recordCount,
    failures
  };
}

/** 渲染成补丁页面加载的 usage-daily.js 内容 */
export function renderUsageDailyJs(data) {
  const payload = {
    daily: data.daily || {},
    hourly: data.hourly || {},
    // 按会话（代理 × 模型）汇总：切会话时做本地恢复底数，服务端不给历史时唯一的真值来源
    sessions: data.sessions || {},
    secondaryModel: typeof data.secondaryModel === 'string' ? data.secondaryModel : ''
  };
  return `window.__kcmUsageDaily = ${JSON.stringify(payload)};\n`;
}

export function renderUsageDailyVersionJs(js) {
  const version = crypto.createHash('sha256').update(js).digest('hex');
  return `window.__kcmUsageDailyVersion = ${JSON.stringify(version)};\n`;
}

function writeAtomic(out, content) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const staged = `${out}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(staged, content, { mode: 0o600 });
    fs.renameSync(staged, out);
  } catch (error) {
    fs.rmSync(staged, { force: true });
    throw error;
  }
}

function writeAtomicIfChanged(out, content) {
  try {
    if (fs.readFileSync(out, 'utf8') === content) return false;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  writeAtomic(out, content);
  return true;
}

/* ---------- CLI ---------- */

function parseArgs(argv) {
  const args = {
    // 默认扫描根：KIMI_CODE_HOME 可改根目录（与 install.mjs kimiHome() 口径一致）
    sessions: path.join(kimiHome(), 'sessions'),
    // 默认原地重写：脚本自己就在补丁载荷目录（desktop-dist/kcm/）里，
    // 技能「刷新本地统计」因此不需要知道任何路径
    out: path.join(path.dirname(fileURLToPath(import.meta.url)), 'usage-daily.js'),
    stdout: false,
    cacheFile: path.join(kimiHome(), 'kcm', 'scan-index-cache.json')
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--sessions') args.sessions = argv[(i += 1)];
    else if (argv[i] === '--out') args.out = argv[(i += 1)];
    else if (argv[i] === '--stdout') args.stdout = true;
    else if (argv[i] === '--cache-file') args.cacheFile = argv[(i += 1)];
    else if (argv[i] === '--no-cache') args.cacheFile = '';
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.sessions)) {
    console.error(`[scan] sessions 目录不存在：${args.sessions}（全新环境？无历史可预填）`);
    process.exit(2);
  }
  const startedAt = Date.now();
  const result = scanSessions(args.sessions, { cacheFile: args.cacheFile });
  if (result.failures.length) {
    for (const failure of result.failures.slice(0, 5)) console.error(`[scan]   ${failure}`);
    console.error('[scan] 存在读取失败，已保留旧统计文件');
    process.exit(1);
  }
  const js = renderUsageDailyJs(result);
  if (args.stdout) {
    process.stdout.write(js);
  } else {
    writeAtomicIfChanged(args.out, js);
    const versionOut = path.join(path.dirname(args.out), 'usage-daily-version.js');
    try {
      writeAtomicIfChanged(versionOut, renderUsageDailyVersionJs(js));
    } catch (error) {
      fs.rmSync(versionOut, { force: true });
      throw error;
    }
  }
  const days = Object.keys(result.daily).sort();
  console.error(
    `[scan] 文件 ${result.fileCount} · 记录 ${result.recordCount} · 天数 ${days.length}`
    + (days.length ? `（${days[0]} ~ ${days[days.length - 1]}）` : '')
    + ` · 会话 ${Object.keys(result.sessions).length}`
    + ` · 耗时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
    + (result.failures.length ? ` · 失败文件 ${result.failures.length}（已跳过）` : '')
  );
  for (const failure of result.failures.slice(0, 5)) console.error(`[scan]   ${failure}`);
}

// 直接执行时跑 CLI（被 import 时不跑；esbuild 打包后依然成立）。
// 必须先 realpath：macOS 的 /tmp 是 /private/tmp 的符号链接，Node 会把主模块
// 解析成真实路径写进 import.meta.url，argv[1] 却保留调用时的符号链接路径，
// 不对齐的话经符号链接调用（智能体常在 /tmp 解压执行）会静默不执行 main。
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main();
}
