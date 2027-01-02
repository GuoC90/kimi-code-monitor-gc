#!/usr/bin/env node
/**
 * 持久统计刷新工具（macOS / Windows，Node ≥16）。
 * SessionStart / SessionHeartbeat 调自动模式；--force 手动立即全量刷新。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { listWireFiles, renderUsageDailyJs, scanSessions } from './scan.mjs';
import { kimiHome as envKimiHome, writeFileAtomic } from './atomic-write.mjs';
import { acquireInstallLock } from './install-lock.mjs';

export const REFRESH_INTERVAL_MS = 5 * 60_000;
const APP_NAME = 'Kimi Code';

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

function readState(file) {
  try {
    const state = JSON.parse(readText(file));
    return state && typeof state === 'object' && !Array.isArray(state) ? state : {};
  } catch {
    return {};
  }
}

function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, `${JSON.stringify(state)}\n`);
}

function errorMessage(error) {
  return String(error?.message || error || 'unknown error').slice(0, 500);
}

function distDirOf(appRoot, platform) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (p.basename(appRoot) === 'desktop-dist') return appRoot;
  return platform === 'win32'
    ? p.join(appRoot, 'resources', 'desktop-dist')
    : p.join(appRoot, 'Contents', 'Resources', 'desktop-dist');
}

function appRootCandidates(env, home, platform) {
  const out = [];
  if (env.KIMI_CODE_APP_DIR) out.push(env.KIMI_CODE_APP_DIR);
  if (platform === 'win32') {
    if (env.LOCALAPPDATA) out.push(path.win32.join(env.LOCALAPPDATA, 'Programs', APP_NAME));
    out.push(path.win32.join('C:\\Program Files', APP_NAME));
    out.push(path.win32.join('D:\\kimi_code', APP_NAME));
  } else {
    out.push(path.posix.join('/Applications', `${APP_NAME}.app`));
    out.push(path.posix.join(home, 'Applications', `${APP_NAME}.app`));
  }
  return out;
}

function defaultOutput(home, appRoot, platform, env) {
  const savedApp = readText(path.join(home, 'kcm', 'redeploy-app')).trim();
  const root = appRoot || savedApp || appRootCandidates(env, os.homedir(), platform)
    .find((candidate) => fs.existsSync(path.join(distDirOf(candidate, platform), 'kcm')));
  return root ? path.join(distDirOf(root, platform), 'kcm', 'usage-daily.js') : '';
}

function inCooldown(state, now, intervalMs) {
  const lastAttemptAt = Number(state.lastAttemptAt);
  return Number.isFinite(lastAttemptAt) && lastAttemptAt > 0 && now() - lastAttemptAt < intervalMs;
}

function wireMetadata(files) {
  const entries = files.map((entry) => {
    const stat = fs.statSync(entry.path);
    return { key: entry.key, size: stat.size, mtimeMs: stat.mtimeMs };
  }).sort((a, b) => a.key.localeCompare(b.key));
  const hash = crypto.createHash('sha256');
  let latestMtimeMs = 0;
  for (const entry of entries) {
    hash.update(`${entry.key}\0${entry.size}\0${entry.mtimeMs}\n`);
    latestMtimeMs = Math.max(latestMtimeMs, entry.mtimeMs);
  }
  return { signature: hash.digest('hex'), latestMtimeMs };
}

function logsChanged(state, metadata, out) {
  if (!fs.existsSync(out)) return true;
  if (state.wireSignature) return state.wireSignature !== metadata.signature;
  return metadata.latestMtimeMs > fs.statSync(out).mtimeMs;
}

export function refreshStats(options = {}) {
  const home = options.home || envKimiHome();
  const sessions = options.sessions || path.join(home, 'sessions');
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const out = options.out ? path.resolve(options.out) : defaultOutput(home, options.appRoot, platform, env);
  const stateFile = options.stateFile || path.join(home, 'kcm', 'refresh-stats-state.json');
  const lockFile = options.lockFile || path.join(home, 'kcm', 'redeploy.lock');
  const force = options.force === true;
  const now = options.now || (() => Date.now());
  const intervalMs = options.intervalMs ?? REFRESH_INTERVAL_MS;
  const listFiles = options.listFiles || listWireFiles;
  const scan = options.scan || scanSessions;
  const render = options.render || renderUsageDailyJs;
  const write = options.write || writeFileAtomic;
  const acquireLock = options.acquireLock || acquireInstallLock;

  if (!fs.existsSync(sessions)) return { status: 'no-sessions', sessions };
  if (!out) return { status: 'no-app' };
  if (!force && inCooldown(readState(stateFile), now, intervalMs)) return { status: 'cooldown' };

  const release = acquireLock(lockFile, { now });
  if (!release) return { status: 'locked' };
  try {
    const state = readState(stateFile);
    if (!force && inCooldown(state, now, intervalMs)) return { status: 'cooldown' };

    let metadata;
    try {
      metadata = wireMetadata(listFiles(sessions));
      if (!force && !logsChanged(state, metadata, out)) return { status: 'unchanged' };
    } catch (error) {
      return { status: 'failed', error: errorMessage(error) };
    }

    const attemptedAt = now();
    try {
      writeState(stateFile, { ...state, lastAttemptAt: attemptedAt });
      const result = scan(sessions, { cacheFile: path.join(home, 'kcm', 'scan-index-cache.json') });
      if (!result || result.failures?.length) {
        throw new Error(`扫描未能完整读取会话日志（失败 ${result?.failures?.length || 1} 项）`);
      }
      const js = render(result);
      const outputChanged = !fs.existsSync(out) || readText(out) !== js;
      if (outputChanged) {
        fs.mkdirSync(path.dirname(out), { recursive: true });
        write(out, js);
      }
      try {
        writeState(stateFile, {
          ...state,
          lastAttemptAt: attemptedAt,
          lastSuccessAt: now(),
          wireSignature: metadata.signature
        });
      } catch {
        // 状态写失败时，下次仍按已持久化的尝试时间节流。
      }
      return {
        status: outputChanged || force ? 'refreshed' : 'unchanged',
        out,
        fileCount: result.fileCount || 0,
        recordCount: result.recordCount || 0
      };
    } catch (error) {
      return { status: 'failed', error: errorMessage(error) };
    }
  } finally {
    release();
  }
}

function parseArgs(argv) {
  const args = { force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force') args.force = true;
    else if (arg === '--sessions') args.sessions = argv[(i += 1)];
    else if (arg === '--out') args.out = argv[(i += 1)];
    else if (arg === '--app') args.appRoot = argv[(i += 1)];
    else if (arg.startsWith('--app=')) args.appRoot = arg.slice('--app='.length);
  }
  return args;
}

function main() {
  const result = refreshStats(parseArgs(process.argv.slice(2)));
  if (result.status === 'refreshed') {
    console.error(`[refresh] 本地统计已刷新（文件 ${result.fileCount} · 记录 ${result.recordCount}），面板最多 30 秒后自动跟上`);
  } else if (result.status === 'cooldown') {
    console.error('[refresh] 5 分钟冷却内，本轮跳过');
  } else if (result.status === 'unchanged') {
    console.error('[refresh] 会话日志未变化，本轮跳过');
  } else if (result.status === 'locked') {
    console.error('[refresh] 安装/卸载或自动巡检进行中，本轮跳过');
  } else if (result.status === 'no-sessions') {
    console.error('[refresh] 没有会话日志目录（本机还没跑过 Kimi Code？）');
    process.exitCode = 2;
  } else if (result.status === 'no-app') {
    console.error('[refresh] 未找到已装补丁的客户端；请用 --app <客户端目录> 指定');
    process.exitCode = 1;
  } else {
    console.error(`[refresh] 扫描失败，本地统计保持原样（${result.error}）`);
    process.exitCode = 1;
  }
}

// 打包刷新工具时，构建脚本只关闭 scan.mjs 的同名入口；本入口保留。
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main();
}
