#!/usr/bin/env node
/**
 * Kimi Code 桌面端监控面板补丁 · 安装器（跨平台：macOS / Windows，Node ≥16）
 *
 * 用法：
 *   node install.mjs               安装/更新补丁（幂等，可反复执行）
 *   node install.mjs --uninstall   完整卸载（还原 index.html、删除补丁目录与自动巡检构件）
 *   node install.mjs --app <路径>  指定客户端位置（也接受裸路径参数）
 *   node install.mjs --from-redeploy 自动巡检专用：跳过即时联网快照
 *
 * 平台关系：应用发现与目录推导复用共享 client-app 模块；客户端版本读取
 * 留在本文件的平台差异区，公共安装流程零分支。
 * 旧版 bash 安装器（install.sh）过渡期内随包保留，行为与本文件一致。
 *
 * 行为：
 *   1. 备份 desktop-dist/index.html 为 index.html.bak-kcm（仅在备份
 *      不存在时创建，重装永远保留最早的原始版本）
 *   2. 把补丁包里的 kcm/ 目录整体同步进 desktop-dist/，并把包内的工具脚本
 *      （fetch-wallet.mjs 抓余额、scan.mjs 扫历史）一并进驻载荷；持久统计刷新
 *      工具与运行时薄壳另装进 ~/.kimi-code/kcm/，由 SessionStart/Heartbeat 驱动
 *   3. 有 sessions 目录时全量扫描 ~/.kimi-code/sessions 生成 usage-daily.js
 *      （历史统计预填；KIMI_CODE_HOME 可改根目录）；没有则跳过
 *   4. 有本机凭据时抓加油包余额快照 wallet.js（尽力而为，失败只降级余额显示）
 *   5. 在 index.html 的 </head> 前注入 <script src="/kcm/loader.js?v=哈希">
 *      （哈希取自载荷内容，客户端更新缓存自动失效）
 *   6. 把完整补丁缓存到 ~/.kimi-code/kcm/desktop-patch/，并落位 redeploy.sh；
 *      macOS 增加自动重装 hook；macOS / Windows 均增加独立统计刷新 hook
 *      （--from-redeploy 时跳过即时联网快照）
 *
 * 客户端自动更新会整体替换 desktop-dist（补丁随之消失，属预期）：
 * redeploy.sh 可按版本变化自动恢复，也可重新执行本脚本手动重装；历史统计
 * 会重新扫描补齐，页内积累的数据存在客户端用户数据里，不受更新影响。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { acquireInstallLock } from './install-lock.mjs';
import { stripLoaderTagLines, injectLoaderTag, replaceIndex } from './html.js';
import { syncPayload as syncPayloadTransaction } from './payload.js';
import { appRootCandidates as sharedAppRootCandidates, distDirOf as sharedDistDirOf } from './client-app.mjs';

export { stripLoaderTagLines, injectLoaderTag } from './html.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOADER_SRC = '/kcm/loader.js';
const PAYLOAD_DIR = 'kcm';
const BACKUP_SUFFIX = '.bak-kcm';
const EXCLUDED_FROM_HASH = new Set(['usage-daily.js', 'usage-daily-version.js', 'wallet.js', 'quota-accounts.js', 'pending-pet.js', 'fetch-wallet.mjs']);
const RUNTIME_SNAPSHOTS = ['usage-daily.js', 'usage-daily-version.js', 'wallet.js', 'quota-accounts.js', 'pending-pet.js'];

/* ---------- 平台差异区（仅此区读 process.platform / env） ---------- */

// 保留安装器既有参数顺序，平台规则只在共享模块维护。
export function appRootCandidates(env = process.env, home = os.homedir(), platform = process.platform) {
  return sharedAppRootCandidates({ env, home, platform });
}

export function distDirOf(appRoot, platform = process.platform) {
  return sharedDistDirOf(appRoot, platform);
}

/** 客户端版本（仅信息展示，取不到返回 '?'，不阻断安装）。 */
export function readClientVersion(appRoot, platform = process.platform) {
  try {
    if (platform === 'darwin') {
      const plist = fs.readFileSync(path.join(appRoot, 'Contents', 'Info.plist'), 'utf8');
      const m = plist.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
      return m?.[1]?.trim() || '?';
    }
    if (platform === 'win32') {
      // electron-builder：exe 在安装根目录，与 resources/ 并列
      const exe = fs.readdirSync(appRoot).find((f) => f.toLowerCase().endsWith('.exe'));
      if (!exe) return '?';
      const exePath = path.join(appRoot, exe).replace(/'/g, "''");
      const out = execFileSync(
        'powershell',
        ['-NoProfile', '-Command', `(Get-Item '${exePath}').VersionInfo.ProductVersion`],
        { timeout: 8000, windowsHide: true }
      );
      return String(out).trim() || '?';
    }
  } catch (error) {
    // 版本读取失败不影响安装
  }
  return '?';
}

function reloadKey(platform = process.platform) {
  return platform === 'win32' ? 'Ctrl+R' : 'Cmd+R';
}

/* ---------- 副账号额度：工具落位 + 定时刷新（平台差异区） ---------- */

// 定时任务标识（launchd Label / Windows 任务名）
const SCHEDULER_NAME = 'com.kimi-code-monitor.accounts';

// 账号额度为什么走 Node 侧定时任务：api.kimi.com 不下发 CORS 头，面板渲染
// 进程的 fetch 被同源策略拦截；额度拉取只能在无同源限制的 Node 里跑，
// 快照写回 desktop-dist/kcm/quota-accounts.js 由面板 loader 轮询。

/** 工具启动器内容（accounts / pet-install / refresh-stats 共用模板）：借客户端
 *  自带 Node（ELECTRON_RUN_AS_NODE），系统 node 兜底 */
function toolShContent(scriptName) {
  return `#!/bin/bash
# kimi-code-monitor 工具启动器（install.mjs 生成，勿手改——重装会被覆盖）
set -euo pipefail
DIR="$(cd "$(dirname "$\{BASH_SOURCE[0]}")" && pwd)"
RUNTIME="\${KCM_RUNTIME_EXE:-}"
if [ -z "$RUNTIME" ]; then
  for candidate in \\
    "/Applications/Kimi Code.app/Contents/MacOS/Kimi Code" \\
    "$HOME/Applications/Kimi Code.app/Contents/MacOS/Kimi Code"; do
    if [ -x "$candidate" ]; then RUNTIME="$candidate"; break; fi
  done
fi
if [ -n "$RUNTIME" ] && [ -x "$RUNTIME" ]; then
  exec env ELECTRON_RUN_AS_NODE=1 "$RUNTIME" "$DIR/${scriptName}" "$@"
fi
if command -v node >/dev/null 2>&1; then
  exec node "$DIR/${scriptName}" "$@"
fi
echo "未找到可用 Node 运行时" >&2
exit 1
`;
}

/* ---------- Kimi Code hook 刷新（SessionHeartbeat/SessionStart） ---------- */

// 额度与统计刷新通道：写入 ~/.kimi-code/config.toml 的 hook 块。
// SessionHeartbeat 在任一会话存活期间每 60s 由引擎触发一次（SessionStart 补
// 启动时刻）——引擎内执行、不依赖 launchd/计划任务（launchd 注册项曾被 macOS
// BTM 回收导致静默停更）；客户端全关则停刷（没人看面板，无害）。
// 历史上的 launchd 版本（<=3.5.2.8）由 legacyCleanupAccountsScheduler 清理。
const HOOK_BLOCK_BEGIN = '# >>> kimi-code-monitor（第二账号额度自动刷新，卸载补丁时整段移除）';
const HOOK_BLOCK_END = '# <<< kimi-code-monitor';
const HOOK_SEP_META_PREFIX = '# kimi-code-monitor:hooks-sep-';

function hookBlock(home, platform) {
  const cmd = `bash "${path.join(home, 'kcm', 'accounts.sh')}" poll`;
  const statsCmd = `bash "${path.join(home, 'kcm', 'refresh-stats.sh')}"`;
  const redeployCmd = `bash "${path.join(home, 'kcm', 'redeploy.sh')}"`;
  const stats = `
[[hooks]]
event = "SessionHeartbeat"
command = ${JSON.stringify(statsCmd)}
timeout = 180

[[hooks]]
event = "SessionStart"
command = ${JSON.stringify(statsCmd)}
timeout = 180
`;
  const redeploy = platform === 'darwin' ? `
[[hooks]]
event = "SessionHeartbeat"
command = ${JSON.stringify(redeployCmd)}
timeout = 180

[[hooks]]
event = "SessionStart"
command = ${JSON.stringify(redeployCmd)}
timeout = 180
` : '';
  return `${HOOK_BLOCK_BEGIN}
[[hooks]]
event = "SessionHeartbeat"
command = ${JSON.stringify(cmd)}
timeout = 20

[[hooks]]
event = "SessionStart"
command = ${JSON.stringify(cmd)}
timeout = 20
${stats}${redeploy}${HOOK_BLOCK_END}
`;
}

function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const staged = `${file}.kcm-${process.pid}-${Math.random().toString(16).slice(2)}.tmp`;
  let targetMode = null;
  try {
    targetMode = fs.statSync(file).mode & 0o777;
  } catch { /* 新文件用默认权限 */ }
  const mode = targetMode === null ? 0o600 : targetMode;
  try {
    fs.writeFileSync(staged, text, { mode });
    try { fs.chmodSync(staged, mode); } catch { /* Windows 无 chmod 语义 */ }
    fs.renameSync(staged, file);
  } catch (error) {
    fs.rmSync(staged, { force: true });
    throw error;
  }
}

function commandValuesOf(blockText) {
  const values = [];
  const re = /^command\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')/gm;
  let m;
  while ((m = re.exec(blockText)) !== null) {
    const lit = m[1];
    if (lit.startsWith('"')) {
      try { values.push(String(JSON.parse(lit))); } catch { /* 非法转义跳过 */ }
    } else {
      values.push(lit.slice(1, -1));
    }
  }
  return values;
}

function isBoundaryChar(ch) {
  return ch === '' || ch === ' ' || ch === '\t' || ch === '"' || ch === "'";
}

// 要求脚本路径整词匹配（.sh 后不能紧跟 .backup 等后缀），accounts.sh 额外要求 poll 参数
function commandInvokesScript(cmd, scriptPosix, needPoll) {
  const norm = cmd.replace(/\\/g, '/');
  let from = 0;
  for (;;) {
    const idx = norm.indexOf(scriptPosix, from);
    if (idx < 0) return false;
    const before = idx === 0 ? '' : norm[idx - 1];
    const afterIdx = idx + scriptPosix.length;
    const after = norm[afterIdx] || '';
    if (isBoundaryChar(before) && isBoundaryChar(after)) {
      if (!needPoll) return true;
      const rest = norm.slice(afterIdx).replace(/^[\s'"]+/, '');
      if (/^poll(?:\s|$)/.test(rest)) return true;
    }
    from = idx + scriptPosix.length;
  }
}

function isKcmHookBlock(blockText, home) {
  const kcmDir = path.join(home, 'kcm').replace(/\\/g, '/').replace(/\/+$/, '');
  return commandValuesOf(blockText).some((cmd) => (
    commandInvokesScript(cmd, `${kcmDir}/accounts.sh`, true)
    || commandInvokesScript(cmd, `${kcmDir}/accounts.mjs`, true)
    || commandInvokesScript(cmd, `${kcmDir}/refresh-stats.sh`, false)
    || commandInvokesScript(cmd, `${kcmDir}/redeploy.sh`, false)
  ));
}

// 标记每行开头是否位于 TOML 多行字符串（""" / '''）内部，防止字符串里的伪 hook/标记被删
function multilineStarts(lines) {
  const starts = new Array(lines.length).fill(false);
  let ml = '';
  for (let i = 0; i < lines.length; i += 1) {
    starts[i] = Boolean(ml);
    let rest = lines[i];
    for (;;) {
      if (ml) {
        const idx = rest.indexOf(ml);
        if (idx < 0) break;
        rest = rest.slice(idx + 3);
        ml = '';
        continue;
      }
      const i1 = rest.indexOf('"""');
      const i2 = rest.indexOf("'''");
      if (i1 < 0 && i2 < 0) break;
      const useBasic = i1 >= 0 && (i2 < 0 || i1 < i2);
      const delim = useBasic ? '"""' : "'''";
      const after = rest.slice((useBasic ? i1 : i2) + 3);
      const closeIdx = after.indexOf(delim);
      if (closeIdx < 0) { ml = delim; break; }
      rest = after.slice(closeIdx + 3);
    }
  }
  return starts;
}

// 外部 TOML 工具重写 config.toml 时会把 [[hooks]] 重排到一起、使 KCM hook 脱离
// 标记注释。按表块 + 整词脚本路径剥离所有位置的 KCM hook；最后一段保留块逐字节保留。
function stripKcmHooks(text, home) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) || [];
  if (!lines.length) return text;
  const inMl = multilineStarts(lines);
  const offsets = new Array(lines.length);
  let pos = 0;
  for (let i = 0; i < lines.length; i += 1) { offsets[i] = pos; pos += lines[i].length; }

  const drop = new Array(lines.length).fill(false);
  const sepMeta = new Array(lines.length).fill('');
  let removedAny = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (inMl[i]) continue;
    const trimmed = lines[i].trim();
    if (trimmed === HOOK_BLOCK_BEGIN || trimmed === HOOK_BLOCK_END) {
      drop[i] = true;
      removedAny = true;
      continue;
    }
    if (trimmed.startsWith(HOOK_SEP_META_PREFIX)) {
      drop[i] = true;
      sepMeta[i] = trimmed.endsWith('-1') ? '1' : '0';
      removedAny = true;
      continue;
    }
    if (trimmed !== '[[hooks]]') continue;
    let end = i + 1;
    while (end < lines.length && !( !inMl[end] && lines[end].trim().startsWith('[') )) end += 1;
    const blockText = lines.slice(i, end).join('');
    if (isKcmHookBlock(blockText, home)) {
      let cutEnd = end;
      while (cutEnd < lines.length && !inMl[cutEnd] && lines[cutEnd].trim() === '') cutEnd += 1;
      for (let j = i; j < cutEnd; j += 1) drop[j] = true;
      removedAny = true;
      i = cutEnd - 1;
    }
  }
  if (!removedAny) return text;

  // 合并只隔着空行的相邻删除区间
  const runs = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!drop[i]) continue;
    let j = i + 1;
    while (j < lines.length && drop[j]) j += 1;
    runs.push([i, j]);
    i = j - 1;
  }
  const merged = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last) {
      let onlyBlank = true;
      for (let k = last[1]; k < run[0]; k += 1) if (lines[k].trim() !== '') { onlyBlank = false; break; }
      if (onlyBlank) { last[1] = run[1]; continue; }
    }
    merged.push([...run]);
  }
  const startChars = merged.map((run) => {
    let a = run[0];
    // 找本 run 内首个非 meta 行来判 addNl：meta 行直接给出是否需剥掉它前面的 1 个换行
    for (let k = run[0]; k < run[1]; k += 1) {
      if (sepMeta[k] !== '') {
        return offsets[k] - (sepMeta[k] === '1' ? 1 : 0);
      }
    }
    if (a > 0 && !inMl[a - 1] && lines[a - 1].trim() === '') a -= 1;
    return offsets[a];
  });

  const pieces = [];
  let cursor = 0;
  for (let r = 0; r < merged.length; r += 1) {
    const b = merged[r][1];
    const startChar = startChars[r];
    const seg = text.slice(cursor, startChar);
    if (seg.trim()) pieces.push({ text: seg, last: false });
    cursor = b < lines.length ? offsets[b] : text.length;
  }
  const tail = text.slice(cursor);
  if (tail.trim()) pieces.push({ text: tail, last: true });
  if (!pieces.length) return '';
  for (let i = 0; i < pieces.length - 1; i += 1) {
    pieces[i].text = `${pieces[i].text.replace(/\n+$/, '')}\n`;
  }
  return pieces.map((p) => p.text).join('\n');
}

function withHooksLock(configPath, fn) {
  const lockDir = path.join(path.dirname(configPath), 'kcm', 'config-hooks.lock');
  const release = acquireInstallLock(lockDir, { waitMs: 10_000 });
  if (!release) throw new Error('config.toml hook 写入锁获取超时');
  try {
    return fn();
  } finally {
    release();
  }
}

/** 注入 hook 配置（幂等：清掉所有位置旧 KCM hook 后写一份标准块；返回是否有变更） */
export function installHooks(configPath, home, platform = process.platform) {
  return withHooksLock(configPath, () => {
    const existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
    const stripped = stripKcmHooks(existing, home);
    const block = hookBlock(home, platform);
    const addNl = stripped.endsWith('\n') ? 0 : 1;
    const next = stripped.trim()
      ? `${stripped}${addNl ? '\n' : ''}${HOOK_SEP_META_PREFIX}${addNl}\n${block}`
      : block;
    if (next === existing) return false;
    writeTextAtomic(configPath, next);
    return true;
  });
}

/** 移除 hook 配置（卸载路径；清掉全部 KCM hook；整个文件只有我们的块时连文件一起删） */
export function removeHooks(configPath, home = path.dirname(path.resolve(configPath))) {
  if (!fs.existsSync(configPath)) return false;
  return withHooksLock(configPath, () => {
    if (!fs.existsSync(configPath)) return false;
    const existing = fs.readFileSync(configPath, 'utf8');
    const stripped = stripKcmHooks(existing, home);
    if (stripped === existing) return false;
    if (stripped.trim()) writeTextAtomic(configPath, stripped);
    else fs.rmSync(configPath, { force: true });
    return true;
  });
}

/** 历史遗留清理（<=3.5.2.8 的 launchd/计划任务版定时刷新，已换 hook 方案） */
function legacyCleanupAccountsScheduler(deps = {}) {
  const platform = deps.platform || process.platform;
  const home = deps.home || os.homedir();
  const execFile = deps.execFile || execFileSync;
  try {
    if (platform === 'darwin') {
      const plist = path.join(home, 'Library', 'LaunchAgents', `${SCHEDULER_NAME}.plist`);
      try {
        execFile('launchctl', ['bootout', `gui/${process.getuid()}`, plist], { stdio: 'ignore' });
      } catch { /* 未注册过 */ }
      fs.rmSync(plist, { force: true });
      return;
    }
    if (platform === 'win32') {
      execFile('schtasks', ['/Delete', '/F', '/TN', SCHEDULER_NAME], { stdio: 'ignore', windowsHide: true });
    }
  } catch { /* 尽力而为 */ }
}

/** 账号、统计刷新与自动重装工具落位到 ~/.kimi-code/kcm/（客户端升级不丢） */
function setupAccountsTool(dist, deps = {}) {
  const dir = path.join(kimiHome(), 'kcm');
  fs.mkdirSync(dir, { recursive: true });
  // 账号额度 + 宠物终端安装器 + 持久统计刷新工具
  for (const [tool, sh] of [
    ['accounts.mjs', 'accounts.sh'],
    ['pet-install.mjs', 'pet-install.sh'],
    ['refresh-stats.mjs', 'refresh-stats.sh']
  ]) {
    const src = path.join(HERE, tool);
    if (!fs.existsSync(src)) continue;
    fs.copyFileSync(src, path.join(dir, tool));
    fs.writeFileSync(path.join(dir, sh), toolShContent(tool));
    try { fs.chmodSync(path.join(dir, sh), 0o755); } catch { /* Windows */ }
  }
  const redeploySh = path.join(HERE, 'redeploy.sh');
  if (fs.existsSync(redeploySh)) {
    fs.copyFileSync(redeploySh, path.join(dir, 'redeploy.sh'));
    try { fs.chmodSync(path.join(dir, 'redeploy.sh'), 0o755); } catch { /* Windows */ }
  }
  // 手动安装立刻刷一轮（无 OAuth 账号也要刷客户端 provider 渠道行）；自动重装由现有心跳补刷
  if (!deps.skipPoll) {
    try {
      execFileSync(process.execPath, [path.join(dir, 'accounts.mjs'), 'poll', '--home', kimiHome(), '--out', path.join(dist, PAYLOAD_DIR, 'quota-accounts.js')], { stdio: 'inherit' });
    } catch {
      console.error('[install] 账号额度首刷未成功（心跳会重试）');
    }
  }
  // hook 刷新配置（幂等）+ 旧 launchd 清理
  const configPath = path.join(kimiHome(), 'config.toml');
  try {
    const changed = installHooks(configPath, kimiHome());
    console.error(changed
      ? '[install] 额度与统计自动刷新已配置（SessionStart/SessionHeartbeat hook）'
      : '[install] 额度与统计自动刷新 hook 已在配置中（跳过）');
  } catch (error) {
    console.error(`[install] hook 配置写入失败（可手动加 [[hooks]]，见文档）：${error?.message || error}`);
  }
  legacyCleanupAccountsScheduler(deps);
}

/** 卸载清理：移除 hook、统计工具与状态 + 历史 launchd；账号数据保留 */
function removeAccountsTool(deps = {}) {
  try {
    removeHooks(path.join(kimiHome(), 'config.toml'));
  } catch (error) {
    if (deps.strict) throw error;
  }
  for (const name of [
    'refresh-stats.mjs', 'refresh-stats.sh', 'refresh-stats-state.json',
    'quota-watch.lock', 'provider-quota-cache.json',
    'accounts.mjs', 'accounts.sh', 'pet-install.mjs', 'pet-install.sh',
    'accounts-state.lock', 'automation-paused'
  ]) {
    fs.rmSync(path.join(kimiHome(), 'kcm', name), { recursive: true, force: true });
  }
  legacyCleanupAccountsScheduler(deps);
}

export { legacyCleanupAccountsScheduler };


/* ---------- 公共流程（零平台分支） ---------- */

function copyDirSync(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirSync(from, to);
    else fs.copyFileSync(from, to); // 载荷内无符号链接；万一有，复制指向内容
  }
}

function realpathIfExists(file) {
  try { return fs.realpathSync(file); } catch { return path.resolve(file); }
}

export function syncRedeployCache(home = kimiHome()) {
  const target = path.join(home, 'kcm', 'desktop-patch');
  const sourceReal = realpathIfExists(HERE);
  const targetReal = realpathIfExists(target);
  if (sourceReal === targetReal) return false;
  if (targetReal.startsWith(`${sourceReal}${path.sep}`)) {
    throw new Error('自动重装缓存不能位于补丁源目录内部');
  }
  const staged = `${target}.new-${process.pid}`;
  fs.rmSync(staged, { recursive: true, force: true });
  try {
    copyDirSync(HERE, staged);
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(staged, target);
    return true;
  } catch (error) {
    fs.rmSync(staged, { recursive: true, force: true });
    throw error;
  }
}

function removeRedeployTool(home = kimiHome()) {
  // 注意：绝不删除 redeploy.lock（调用方可能正持有该锁，锁由 finally/release 释放）
  for (const name of [
    'redeploy.sh', 'redeploy-version', 'redeploy-retry-after', 'redeploy-state.json',
    'redeploy.log', 'redeploy-app', 'desktop-patch'
  ]) {
    fs.rmSync(path.join(home, 'kcm', name), { recursive: true, force: true });
  }
}

/** 载荷内容哈希：与旧 bash 管线（find|shasum|sort|shasum）逐字节兼容，
 *  排除机器快照、工具文件与隐藏临时文件（与 doctor 的排除项保持一致）。 */
export function payloadHash(root) {
  const files = [];
  const walk = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), relPath);
      else if (!EXCLUDED_FROM_HASH.has(entry.name) && relPath !== 'pet' && !relPath.startsWith('pet/')) files.push(relPath);
    }
  };
  walk(root, '');
  const lines = files
    .map((rel) => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex')}  ./${rel}`)
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const text = lines.map((line) => `${line}\n`).join('');
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 8);
}

function kimiHome() {
  return process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code');
}

function sessionsDir() {
  return path.join(kimiHome(), 'sessions');
}

/** 历史统计预填：跑 scan.mjs 生成 usage-daily.js。失败不阻断安装。 */
function prescanHistory(dist) {
  const scanMjs = path.join(HERE, 'scan.mjs');
  const sessions = sessionsDir();
  if (!fs.existsSync(scanMjs)) {
    console.error('[install] 跳过历史预填（补丁包缺 scan.mjs），面板从安装时刻开始积累');
    return;
  }
  if (!fs.existsSync(sessions)) {
    console.error('[install] 跳过历史预填（无 sessions 目录），面板从安装时刻开始积累');
    return;
  }
  const out = path.join(dist, PAYLOAD_DIR, 'usage-daily.js');
  const hadSnapshot = fs.existsSync(out);
  try {
    execFileSync(process.execPath, [scanMjs, '--sessions', sessions, '--out', out], { stdio: 'inherit' });
    if (!fs.existsSync(out) || fs.statSync(out).size === 0) throw new Error('输出为空');
    console.error('[install] 历史统计已预填');
  } catch (error) {
    if (!hadSnapshot) fs.rmSync(out, { force: true });
    console.error(hadSnapshot
      ? '[install] 历史预填未生效，沿用已有统计快照'
      : '[install] 历史预填未生效（不影响安装，面板从安装时刻开始积累）');
  }
}

/** 加油包余额快照：跑 fetch-wallet.mjs 生成 wallet.js。尽力而为，失败只降级余额显示。 */
function fetchWalletSnapshot(dist) {
  const tool = path.join(HERE, 'fetch-wallet.mjs');
  const credentials = path.join(kimiHome(), 'credentials', 'kimi-code.json');
  if (!fs.existsSync(tool) || !fs.existsSync(credentials)) return;
  const out = path.join(dist, PAYLOAD_DIR, 'wallet.js');
  const hadSnapshot = fs.existsSync(out);
  try {
    execFileSync(process.execPath, [tool, '--out', out], { stdio: 'inherit' });
    if (!fs.existsSync(out) || fs.statSync(out).size === 0) throw new Error('输出为空');
    console.error('[install] 余额快照已获取');
  } catch (error) {
    if (!hadSnapshot) fs.rmSync(out, { force: true });
    console.error(hadSnapshot
      ? '[install] 余额快照未生效，沿用已有快照'
      : '[install] 余额快照未生效（不影响安装，可稍后用技能刷新）');
  }
}

/** 在 payload.js 的可回滚切换上保留运行时快照；提交前旧载荷仍在 previous。 */
export function syncPayload(dist, renameSync = fs.renameSync, sourceDir = HERE) {
  const transaction = syncPayloadTransaction(dist, renameSync, sourceDir);
  const previous = path.join(dist, `${PAYLOAD_DIR}.old-${process.pid}`);
  const payload = path.join(dist, PAYLOAD_DIR);
  try {
    for (const name of RUNTIME_SNAPSHOTS) {
      const snapshot = path.join(previous, name);
      if (fs.existsSync(snapshot)) fs.copyFileSync(snapshot, path.join(payload, name));
    }
  } catch (error) {
    try { transaction.rollback(); } catch (rollbackError) {
      throw new Error(`${error.message}；旧载荷恢复失败：${rollbackError.message}`);
    }
    throw error;
  }
  return transaction;
}

function install(appRoot, dist, { fromRedeploy = false } = {}) {
  if (!fs.existsSync(path.join(HERE, PAYLOAD_DIR, 'loader.js'))) {
    console.error(`[install] 补丁载荷不完整：缺 ${PAYLOAD_DIR}/loader.js（请确认解压了完整补丁包）`);
    process.exit(1);
  }
  const index = path.join(dist, 'index.html');
  if (!fs.existsSync(index)) {
    console.error(`[install] 未找到 ${index}——请确认 --app 指向的是客户端安装目录`);
    process.exit(1);
  }

  // 可写性预检：在动手之前实测目标目录能不能写。不能直接用
  // fs.accessSync(dir, W_OK)——Windows 上它对目录的判断不可靠（只看只读属性），
  // 写一个探针文件再删掉才是真实答案。失败时给人话指引，不抛裸堆栈
  // （真实案例：客户端装在 C:\Program Files 且未提权，备份一步直接 EPERM）。
  try {
    const probe = path.join(dist, `.kcm-probe-${process.pid}`);
    fs.writeFileSync(probe, '');
    fs.rmSync(probe, { force: true });
  } catch (error) {
    console.error(`[install] 客户端目录不可写：${dist}（${error?.code || error?.message || error}）`);
    console.error('[install] 常见原因与处置：');
    console.error('[install]  Windows：客户端装在系统目录（如 C:\\Program Files）→ 请以管理员身份打开 cmd 后重跑安装入口');
    console.error('[install]  macOS：目录受「App 管理」保护 → 系统设置 → 隐私与安全性 → App 管理，允许你的终端后重试');
    process.exit(1);
  }

  const backup = index + BACKUP_SUFFIX;
  const html = fs.readFileSync(index, 'utf8');
  try {
    if (!fs.existsSync(backup) || !html.includes(LOADER_SRC)) {
      const original = stripLoaderTagLines(html);
      if (!fs.existsSync(backup) || fs.readFileSync(backup, 'utf8') !== original) {
        replaceIndex(backup, original);
        console.error('[install] 已备份当前原始 index.html');
      } else {
        console.error('[install] 备份已存在且与当前原始页面一致');
      }
    } else if (fs.readFileSync(backup, 'utf8').includes(LOADER_SRC)) {
      replaceIndex(backup, stripLoaderTagLines(fs.readFileSync(backup, 'utf8')));
      console.error('[install] 已清理备份中的旧注入标签');
    } else {
      console.error('[install] 备份已存在，保留原始版本');
    }
  } catch (error) {
    console.error(`[install] 备份失败：${error?.message || error}`);
    console.error('[install] 已中止：index.html 未改动，请按上方权限指引处理后重试');
    process.exit(1);
  }

  let payloadSync;
  try {
    payloadSync = syncPayload(dist, fs.renameSync, HERE);
  } catch (error) {
    console.error(`[install] 载荷写入失败：${error?.message || error}`);
    console.error('[install] 已中止：原有载荷与 index.html 都未改动');
    process.exit(1);
  }
  console.error('[install] 载荷已同步');

  let hash;
  try {
    if (!fromRedeploy) {
      // 必须在首刷 poll（内部会 ensureQuotaWatcher）之前清除暂停与墓碑，确保 enable/重装立即恢复 watcher
      fs.rmSync(path.join(kimiHome(), 'kcm', 'redeploy-disabled'), { force: true });
      fs.rmSync(path.join(kimiHome(), 'kcm', 'automation-paused'), { force: true });
    }
    prescanHistory(dist);
    if (!fromRedeploy) fetchWalletSnapshot(dist);
    setupAccountsTool(dist, { skipPoll: fromRedeploy });
    hash = payloadHash(path.join(dist, PAYLOAD_DIR));
    const injected = injectLoaderTag(stripLoaderTagLines(html), hash);
    if (injected === null) throw new Error('index.html 结构与预期不符（可能客户端大版本更新）');
    replaceIndex(index, injected);
    if (!fs.readFileSync(index, 'utf8').includes(`${LOADER_SRC}?v=${hash}`)) {
      throw new Error('注入后的 index.html 校验失败');
    }
    try { payloadSync.commit(); } catch (error) {
      console.error(`[install] 旧载荷清理未完成（不影响本次安装）：${error?.message || error}`);
    }
  } catch (error) {
    let rollbackMessage = '';
    try { replaceIndex(index, html); } catch (rollbackError) { rollbackMessage += `；页面恢复失败：${rollbackError.message}`; }
    try { payloadSync.rollback(); } catch (rollbackError) { rollbackMessage += `；旧载荷恢复失败：${rollbackError.message}`; }
    console.error(`[install] 安装失败：${error?.message || error}${rollbackMessage}`);
    process.exit(1);
  }

  try {
    try { refreshLocalManagedBundle(kimiHome()); } catch (e) { console.error(`[install] 本地组件包缓存刷新跳过：${e?.message || e}`); }
    syncRedeployCache();
    const dir = path.join(kimiHome(), 'kcm');
    writeTextAtomic(path.join(dir, 'redeploy-app'), `${appRoot}\n`);
    if (!fromRedeploy) {
      fs.rmSync(path.join(dir, 'redeploy-disabled'), { force: true });
      fs.rmSync(path.join(dir, 'automation-paused'), { force: true });
      const version = readClientVersion(appRoot);
      if (version !== '?') {
        writeTextAtomic(path.join(dir, 'redeploy-version'), `${version}\n`);
        fs.rmSync(path.join(dir, 'redeploy-retry-after'), { force: true });
      }
    }
  } catch (error) {
    console.error(`[install] 自动重装缓存写入失败：${error?.message || error}`);
    process.exit(1);
  }
  console.error(`[install] 完成（载荷 v=${hash}）`);
  console.error(`[install] 请重载 Kimi Code 客户端（${reloadKey()}）或重启客户端，面板将出现在会话侧栏底部`);
  console.error('[install] 注：客户端大版本更新会清除面板文件（属预期）；届时重新执行本安装即可恢复，历史统计自动重新扫描补齐，已积累数据不受影响');
}

function uninstall(dist) {
  const index = path.join(dist, 'index.html');
  const backup = index + BACKUP_SUFFIX;
  if (fs.existsSync(backup)) {
    try {
      replaceIndex(index, stripLoaderTagLines(fs.readFileSync(backup, 'utf8')));
    } catch (error) {
      console.error(`[install] 还原 index.html 失败：${error?.message || error}`);
      console.error('[install] 备份仍在（index.html.bak-kcm），处理后重跑 --uninstall 即可');
      process.exit(1);
    }
    fs.rmSync(backup);
    console.error('[install] 已还原原始 index.html');
  } else if (fs.existsSync(index)) {
    try {
      replaceIndex(index, stripLoaderTagLines(fs.readFileSync(index, 'utf8')));
    } catch (error) {
      console.error(`[install] 清除注入行失败：${error?.message || error}`);
      console.error('[install] 已中止：index.html 未改动，请处理后重跑 --uninstall');
      process.exit(1);
    }
    console.error('[install] 未找到备份，已移除注入行');
  }
  fs.rmSync(path.join(dist, PAYLOAD_DIR), { recursive: true, force: true });
  removeAccountsTool();
  removeRedeployTool();
  console.error('[install] 补丁目录已删除，卸载完成（重载客户端生效）');
  console.error('[install] 注：面板写在页面 localStorage 的少量键（布局配置/按天积累）保留在客户端用户数据里，不影响运行；重装时会按新语义继续使用');
}

function writeBinaryAtomic(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const staged = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(staged, buf);
    fs.renameSync(staged, file);
  } finally {
    fs.rmSync(staged, { force: true });
  }
}

function refreshLocalManagedBundle(home = kimiHome()) {
  const bundleDir = path.join(HERE, 'local-packages');
  const metaFile = path.join(bundleDir, 'bundle-meta.json');
  if (!fs.existsSync(metaFile)) return false;
  const bundleMeta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const verified = {};
  for (const id of ['panel', 'skill']) {
    const entry = bundleMeta?.[id];
    if (!entry?.file || !entry?.version || !entry?.sha256) throw new Error(`bundle-meta 缺 ${id} 有效项`);
    const buf = fs.readFileSync(path.join(bundleDir, entry.file));
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
    if (actualSha !== entry.sha256) throw new Error(`本地组件包 ${id} SHA-256 校验失败`);
    verified[id] = { file: entry.file, version: entry.version, sha256: entry.sha256, buf };
  }
  const homePkgDir = path.join(home, 'kcm', 'local-packages');
  fs.mkdirSync(homePkgDir, { recursive: true });
  const outMeta = { schemaVersion: 1 };
  for (const id of ['panel', 'skill']) {
    const v = verified[id];
    const dst = path.join(homePkgDir, v.file);
    const existingSha = fs.existsSync(dst) ? crypto.createHash('sha256').update(fs.readFileSync(dst)).digest('hex') : '';
    if (existingSha !== v.sha256) writeBinaryAtomic(dst, v.buf);
    outMeta[id] = { version: v.version, sha256: v.sha256, zipFile: dst };
  }
  try {
    const prevMeta = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'local-managed-meta.json'), 'utf8'));
    if (prevMeta?.remoteRegistryCache) outMeta.remoteRegistryCache = prevMeta.remoteRegistryCache;
  } catch { /* 无旧缓存 */ }
  writeTextAtomic(path.join(home, 'kcm', 'local-managed-meta.json'), `${JSON.stringify(outMeta, null, 2)}\n`);
  return true;
}

function injectedHash(html, src) {
  const escaped = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(`<script\\b[^>]*\\bsrc=(["'])${escaped}\\?v=([^"']*)\\1[^>]*><\\/script>`));
  return match ? match[2] : '';
}

// 运行时状态清理（不碰 index.html 与载荷目录；由调用方在 redeploy.lock 内调用）
function cleanLocalRuntimeState({ disable }) {
  const home = kimiHome();
  // 先落暂停与墓碑标记：后续任何清理失败都不会让 watcher 或自动巡检继续拉起
  writeTextAtomic(path.join(home, 'kcm', 'automation-paused'), '');
  writeTextAtomic(path.join(home, 'kcm', 'redeploy-disabled'), '');
  removeHooks(path.join(home, 'config.toml'));
  fs.rmSync(path.join(home, 'kcm', 'quota-watch.lock'), { force: true });
  if (disable) fs.rmSync(path.join(home, 'kcm', 'provider-quota-cache.json'), { force: true });
}

// 生命周期开关/卸载：与 install 互斥于同一 redeploy.lock（在 main 加锁后调用）
function lifecycleDisable(dist) {
  const index = path.join(dist, 'index.html');
  if (fs.existsSync(index)) replaceIndex(index, stripLoaderTagLines(fs.readFileSync(index, 'utf8')));
  cleanLocalRuntimeState({ disable: true });
}

function lifecycleUninstall(dist) {
  const kcmState = path.join(kimiHome(), 'kcm');
  writeTextAtomic(path.join(kcmState, 'redeploy-disabled'), '');
  writeTextAtomic(path.join(kcmState, 'automation-paused'), '');
  // 严格先清 hooks 与工具：任一失败直接抛出（main 捕获 exit 1，锁由 finally 释放），页面与载荷尚未被破坏
  removeAccountsTool({ strict: true });
  fs.rmSync(path.join(kcmState, 'accounts-state.lock'), { recursive: true, force: true });
  const index = path.join(dist, 'index.html');
  const backup = index + BACKUP_SUFFIX;
  if (fs.existsSync(index)) {
    const current = fs.readFileSync(index, 'utf8');
    const stripped = stripLoaderTagLines(current);
    let next = stripped;
    if (fs.existsSync(backup)) {
      const backupHtml = fs.readFileSync(backup, 'utf8');
      const hash = injectedHash(current, LOADER_SRC);
      const reconstructed = hash ? injectLoaderTag(backupHtml, hash) : null;
      if (reconstructed === current || stripped === backupHtml) next = backupHtml;
    }
    if (next !== current) replaceIndex(index, next);
  }
  fs.rmSync(backup, { force: true });
  fs.rmSync(path.join(dist, PAYLOAD_DIR), { recursive: true, force: true });
  removeRedeployTool();
  writeTextAtomic(path.join(kimiHome(), 'kcm', 'redeploy-disabled'), '');
}

function main() {
  const args = process.argv.slice(2);
  let action = 'install';
  let lifecycle = '';
  let fromRedeploy = false;
  let appArg = '';
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--uninstall') action = 'uninstall';
    else if (arg === '--lifecycle') lifecycle = args[(i += 1)] || '';
    else if (arg.startsWith('--lifecycle=')) lifecycle = arg.slice('--lifecycle='.length);
    else if (arg === '--from-redeploy') fromRedeploy = true;
    else if (arg === '--app') appArg = args[(i += 1)] || '';
    else if (arg.startsWith('--app=')) appArg = arg.slice('--app='.length);
    else if (!arg.startsWith('-')) appArg = arg;
  }
  if (args.includes('--cleanup-runtime')) lifecycle = args.includes('--disable') ? 'runtime-disable' : 'runtime-uninstall';

  const isRuntimeOnly = lifecycle === 'runtime-disable' || lifecycle === 'runtime-uninstall';
  const dir = path.join(kimiHome(), 'kcm');
  fs.mkdirSync(dir, { recursive: true });
  const lockWaitMs = Number(process.env.KCM_LOCK_WAIT_MS) > 0 ? Number(process.env.KCM_LOCK_WAIT_MS) : 190_000;

  if (isRuntimeOnly) {
    const release = acquireInstallLock(path.join(dir, 'redeploy.lock'), { waitMs: lockWaitMs });
    if (!release) {
      console.error('[install] 另一项安装/卸载或自动重装仍在进行，清理取消');
      process.exit(1);
    }
    try {
      cleanLocalRuntimeState({ disable: lifecycle === 'runtime-disable' });
    } catch (error) {
      console.error(`[install] 本地运行时清理失败：${error?.message || error}`);
      release();
      process.exit(1);
    }
    release();
    console.error('[install] 本地运行时清理完成');
    return;
  }

  let appRoot = appArg ? path.resolve(appArg) : null;
  if (!appRoot) {
    appRoot = appRootCandidates().find((c) => fs.existsSync(path.join(distDirOf(c), 'index.html'))) || null;
  }
  if (!appRoot) {
    console.error('[install] 未找到 Kimi Code 桌面客户端（需要含 desktop-dist 的应用包）');
    console.error('[install] 若客户端装在其他位置：node install.mjs --app <客户端目录>，或设环境变量 KIMI_CODE_APP_DIR');
    process.exit(1);
  }
  const release = fromRedeploy ? null : acquireInstallLock(path.join(dir, 'redeploy.lock'), { waitMs: lockWaitMs });
  if (!fromRedeploy && !release) {
    console.error('[install] 另一项安装/卸载或自动重装仍在进行，请稍后重试');
    process.exit(1);
  }
  let failure = null;
  try {
    const dist = distDirOf(appRoot);
    console.error(`[install] 客户端：${appRoot}（v${readClientVersion(appRoot)}）`);
    if (lifecycle === 'disable') lifecycleDisable(dist);
    else if (lifecycle === 'uninstall') lifecycleUninstall(dist);
    else if (action === 'uninstall') {
      writeTextAtomic(path.join(dir, 'redeploy-disabled'), '');
      uninstall(dist);
    } else install(appRoot, dist, { fromRedeploy });
  } catch (error) {
    failure = error;
  } finally {
    if (release) release();
  }
  if (failure) {
    console.error(`[install] 生命周期操作失败：${failure?.message || failure}`);
    process.exit(1);
  }
}

// 直接执行时跑 CLI（被 import 时不跑；esbuild 打包后依然成立）。
// 必须先 realpath：macOS 的 /tmp 是 /private/tmp 的符号链接，Node 会把主模块
// 解析成真实路径写进 import.meta.url，argv[1] 却保留调用时的符号链接路径，
// 不对齐的话经符号链接调用（智能体常在 /tmp 解压执行）会静默不执行 main。
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main();
}
