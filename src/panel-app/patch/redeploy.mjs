#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { appRootCandidates, distDirOf, readClientVersion, payloadHash } from './install.mjs';
import { acquireInstallLock } from './install-lock.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RETRY_MS = 10 * 60_000;
const LOG_LIMIT = 256 * 1024;

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

function readJson(file) {
  try { return JSON.parse(readText(file) || '{}'); } catch { return {}; }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const staged = `${file}.new-${process.pid}-${Math.random().toString(16).slice(2)}`;
  try {
    fs.writeFileSync(staged, text);
    fs.renameSync(staged, file);
  } catch (error) {
    fs.rmSync(staged, { force: true });
    throw error;
  }
}

function writeJson(file, value) {
  writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}

function errorMessage(error) {
  return String(error?.message || error || 'unknown error').slice(0, 1000);
}

function appendLog(home, message) {
  const file = path.join(home, 'kcm', 'redeploy.log');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let existing = readText(file);
  if (existing.length > LOG_LIMIT) existing = existing.slice(-Math.floor(LOG_LIMIT / 2));
  fs.writeFileSync(file, `${existing}${new Date().toISOString()} ${message}\n`);
}

function paths(home) {
  const dir = path.join(home, 'kcm');
  return {
    dir,
    version: path.join(dir, 'redeploy-version'),
    retryAfter: path.join(dir, 'redeploy-retry-after'),
    state: path.join(dir, 'redeploy-state.json'),
    lock: path.join(dir, 'redeploy.lock'),
    disabled: path.join(dir, 'redeploy-disabled'),
    app: path.join(dir, 'redeploy-app')
  };
}

export function isPatchHealthy(dist) {
  const kcm = path.join(dist, 'kcm');
  for (const name of ['VERSION', 'loader.js', 'panel-app.js', 'content.css']) {
    if (!fs.existsSync(path.join(kcm, name)) || fs.statSync(path.join(kcm, name)).size === 0) return false;
  }
  const html = readText(path.join(dist, 'index.html'));
  const tags = html.match(/kcm\/loader\.js\?v=[a-f0-9]{8}/g) || [];
  if (tags.length !== 1) return false;
  try { return tags[0].split('v=')[1] === payloadHash(kcm); } catch { return false; }
}

function runCachedInstall({ appRoot, home }) {
  return execFileSync(process.execPath, [path.join(HERE, 'install.mjs'), '--from-redeploy', '--app', appRoot], {
    env: { ...process.env, KIMI_CODE_HOME: home },
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 120_000
  });
}

function reloadDesktop() {
  execFileSync('osascript', [
    '-e', 'tell application "Kimi Code" to activate',
    '-e', 'delay 0.2',
    '-e', 'tell application "System Events" to keystroke "r" using command down'
  ], { stdio: 'pipe', timeout: 10_000 });
}

function notifyDesktop(message) {
  const escaped = String(message).replace(/\\/g, '\\\\').replace(/"/g, '\\"').slice(0, 180);
  try {
    execFileSync('osascript', ['-e', `display notification "${escaped}" with title "KCM 自动重装"`], {
      stdio: 'ignore', timeout: 5000
    });
  } catch { /* 通知失败不放大原错误 */ }
}

export async function runRedeploy(options = {}) {
  const home = options.home || process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code');
  const platform = options.platform || process.platform;
  const now = options.now || (() => Date.now());
  const install = options.install || runCachedInstall;
  const reload = options.reload || reloadDesktop;
  const notify = options.notify || notifyDesktop;
  const settle = options.settle || (() => new Promise((resolve) => setTimeout(resolve, 1500)));
  const files = paths(home);
  if (fs.existsSync(files.disabled)) return { status: 'disabled' };
  const savedApp = readText(files.app).trim();
  const appRoot = options.appRoot || savedApp || appRootCandidates(process.env, os.homedir(), platform)
    .find((candidate) => fs.existsSync(path.join(distDirOf(candidate, platform), 'index.html')));
  if (!appRoot) return { status: 'no-app' };
  const dist = distDirOf(appRoot, platform);
  const currentVersion = () => String(readClientVersion(appRoot, platform)).trim() || '?';
  const version = currentVersion();
  if (!version || version === '?') return { status: 'skip-version' };

  const retryAfter = Number(readText(files.retryAfter).trim());
  if (Number.isFinite(retryAfter) && retryAfter > now()) return { status: 'backoff' };
  const baseline = readText(files.version).trim();
  const healthy = isPatchHealthy(dist);
  if (healthy && baseline === version) return { status: 'healthy' };
  if (healthy && !baseline) {
    writeAtomic(files.version, `${version}\n`);
    return { status: 'baseline' };
  }

  const release = acquireInstallLock(files.lock, { now });
  if (!release) return { status: 'locked' };
  let attemptStarted = false;
  try {
    const latestRetry = Number(readText(files.retryAfter).trim());
    if (Number.isFinite(latestRetry) && latestRetry > now()) return { status: 'backoff' };
    if (isPatchHealthy(dist) && readText(files.version).trim() === version) return { status: 'healthy' };

    const previous = readJson(files.state);
    writeAtomic(files.retryAfter, String(now() + RETRY_MS));
    writeJson(files.state, {
      ...previous,
      lastAttemptVersion: version,
      lastAttemptAt: new Date(now()).toISOString(),
      lastInstallError: 'running'
    });
    attemptStarted = true;
    appendLog(home, `开始自动重装（客户端 ${version}）`);

    await settle();
    if (fs.existsSync(files.disabled)) return { status: 'disabled' };
    const stableVersion = currentVersion();
    if (!stableVersion || stableVersion === '?' || stableVersion !== version) {
      throw new Error(`客户端版本在稳定窗口内变化（${stableVersion}）`);
    }
    await install({ appRoot, home, fromRedeploy: true });
    if (fs.existsSync(files.disabled)) return { status: 'disabled' };
    if (!isPatchHealthy(dist)) throw new Error('安装后补丁健康检查未通过');

    writeJson(files.state, {
      ...readJson(files.state),
      lastAttemptVersion: version,
      lastInstallError: null,
      lastReloadError: null
    });
    writeAtomic(files.version, `${version}\n`);
    fs.rmSync(files.retryAfter, { force: true });
    appendLog(home, `自动重装完成（客户端 ${version}）`);
  } catch (error) {
    const message = errorMessage(error);
    try {
      writeJson(files.state, {
        ...readJson(files.state),
        lastAttemptVersion: version,
        lastInstallError: message
      });
    } catch { /* 保留退避文件即可阻止重试风暴 */ }
    if (attemptStarted) {
      try { appendLog(home, `自动重装失败：${message}`); } catch { /* 日志失败不放大 */ }
      try { notify(`自动重装失败，请查看 redeploy.log`); } catch { /* 通知失败不放大 */ }
    }
    return { status: 'install-failed', error: message };
  } finally {
    release();
  }

  try {
    await reload();
    writeJson(files.state, { ...readJson(files.state), lastReloadError: null });
    return { status: 'reloaded' };
  } catch (error) {
    const message = errorMessage(error);
    try {
      writeJson(files.state, { ...readJson(files.state), lastReloadError: message });
      appendLog(home, `自动重载失败：${message}`);
    } catch { /* 基线已写入，不会因此重复安装 */ }
    try { notify('补丁已恢复，请手动 Cmd+R 完成加载'); } catch { /* 通知失败不放大 */ }
    return { status: 'reload-failed', error: message };
  }
}

async function main() {
  const args = process.argv.slice(2);
  let appRoot = '';
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--app') appRoot = args[(i += 1)] || '';
    else if (args[i].startsWith('--app=')) appRoot = args[i].slice(6);
  }
  const result = await runRedeploy({ appRoot });
  if (result.status.endsWith('failed')) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[redeploy] ${errorMessage(error)}`);
    process.exitCode = 1;
  });
}
