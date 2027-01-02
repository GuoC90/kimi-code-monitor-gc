#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_SRC = path.resolve(HERE, '../../src');
const PATCH_SOURCE = path.join(REPO_SRC, 'panel-app/patch');
const DIST_PATCH = path.resolve(HERE, '../../dist-patch');
const LOADER_SRC = '/kcm/loader.js';
const BACKUP_NAME = 'index.html.bak-kcm';
const SNAPSHOT_VERSION = 1;
const SNAPSHOT_TARGETS = ['kcm', BACKUP_NAME, 'index.html'];
const EXTRA_TOOL_FILES = [
  'accounts.sh', 'accounts.mjs', 'pet-install.sh', 'pet-install.mjs',
  'refresh-stats.sh', 'refresh-stats.mjs', 'redeploy.sh', 'redeploy.mjs',
];
const EXTRA_STATE_FILES = [
  'redeploy-disabled', 'automation-paused', 'redeploy-app',
  'redeploy-version', 'redeploy-retry-after', 'local-managed-meta.json',
];

function kcmHomeDir() {
  return process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code');
}

function extraSnapshotPaths() {
  const home = kcmHomeDir();
  return {
    home,
    config: path.join(home, 'config.toml'),
    toolDir: path.join(home, 'kcm'),
  };
}

async function importLocal(candidates) {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return import(pathToFileURL(candidate).href);
  }
  throw new Error(`缺少运行模块：${candidates.join(' 或 ')}`);
}

const { findClientApp, distDirOf, readPanelVersion } = await importLocal([
  path.join(HERE, 'client-app.mjs'),
  path.join(REPO_SRC, 'client-app.mjs'),
]);
const { stripLoaderTagLines, injectLoaderTag, replaceIndex } = await importLocal([
  path.join(HERE, 'html.js'),
  path.join(PATCH_SOURCE, 'html.js'),
]);

function appAndDist(app) {
  const root = findClientApp({ app });
  if (!root) throw new Error('未找到 Kimi Code 客户端');
  return { root, dist: distDirOf(root) };
}

function resolveInstaller() {
  const packaged = path.join(HERE, 'install.mjs');
  if (fs.existsSync(packaged) && fs.existsSync(path.join(HERE, 'kcm', 'loader.js'))) {
    return { command: packaged, staged: '' };
  }
  const sourceInstaller = path.join(PATCH_SOURCE, 'install.mjs');
  if (fs.existsSync(sourceInstaller) && fs.existsSync(path.join(PATCH_SOURCE, 'kcm', 'loader.js'))) {
    return { command: sourceInstaller, staged: '' };
  }
  if (fs.existsSync(sourceInstaller) && fs.existsSync(path.join(DIST_PATCH, 'kcm', 'loader.js'))) {
    const staged = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-panel-adapter-'));
    try {
      // dist-patch 已是 stagePanelPayload 构建的完整平面载荷（含打包工具、install 依赖与 local-packages）
      fs.cpSync(DIST_PATCH, staged, { recursive: true });
    } catch (error) {
      fs.rmSync(staged, { recursive: true, force: true });
      throw error;
    }
    return { command: path.join(staged, 'install.mjs'), staged };
  }
  throw new Error('缺少面板安装载荷（kcm/loader.js）：源码目录请先运行 npm run pack:desktop，或使用打包后的面板组件');
}

function runInstaller(extraArgs) {
  const { command, staged } = resolveInstaller();
  try {
    execFileSync(process.execPath, [command, ...extraArgs], { stdio: ['ignore', 'inherit', 'inherit'] });
  } finally {
    if (staged) fs.rmSync(staged, { recursive: true, force: true });
  }
}

function install(app) {
  runInstaller(app ? ['--app', app] : []);
}

function disable(app) {
  runInstaller(['--lifecycle', 'disable', ...(app ? ['--app', app] : [])]);
}

function uninstall(app) {
  runInstaller(['--lifecycle', 'uninstall', ...(app ? ['--app', app] : [])]);
}

function status(app) {
  const root = findClientApp({ app });
  if (!root) return { ok: true, installed: false, enabled: false, status: 'not-installed' };
  const dist = distDirOf(root);
  const payload = path.join(dist, 'kcm');
  const version = readPanelVersion(root);
  const html = fs.existsSync(path.join(dist, 'index.html')) ? fs.readFileSync(path.join(dist, 'index.html'), 'utf8') : '';
  const enabled = html.includes(LOADER_SRC);
  const installed = fs.existsSync(payload);
  return {
    ok: version.status !== 'unknown' && (!enabled || installed),
    installed,
    enabled,
    status: !installed ? 'not-installed' : enabled ? 'enabled' : 'disabled',
    version: version.version,
    app: root,
  };
}

function snapshot(app, directory) {
  if (!directory) throw new Error('缺少 --snapshot 目录');
  const { dist } = appAndDist(app);
  fs.mkdirSync(directory, { recursive: true });
  try { fs.chmodSync(directory, 0o700); } catch { /* Windows 忽略 */ }
  fs.rmSync(path.join(directory, 'snapshot.json'), { force: true });
  const targets = {};
  for (const name of SNAPSHOT_TARGETS) {
    const source = path.join(dist, name);
    const destination = path.join(directory, name);
    fs.rmSync(destination, { recursive: true, force: true });
    targets[name] = fs.existsSync(source);
    if (targets[name]) fs.cpSync(source, destination, { recursive: true });
  }
  // 安装器还会改 config.toml hooks 与 home/kcm 工具脚本：一并入快照，失败回滚时才能完整还原
  const extraDir = path.join(directory, 'extra');
  const toolsDir = path.join(extraDir, 'tools');
  const stateDir = path.join(extraDir, 'state');
  fs.rmSync(extraDir, { recursive: true, force: true });
  fs.mkdirSync(toolsDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const extraPaths = extraSnapshotPaths();
  const extra = { config: false, tools: {}, state: {} };
  if (fs.existsSync(extraPaths.config) && fs.statSync(extraPaths.config).isFile()) {
    fs.copyFileSync(extraPaths.config, path.join(extraDir, 'config.toml'));
    try { fs.chmodSync(path.join(extraDir, 'config.toml'), 0o600); } catch { /* 忽略 */ }
    extra.config = true;
  }
  for (const name of EXTRA_TOOL_FILES) {
    const source = path.join(extraPaths.toolDir, name);
    const existed = fs.existsSync(source) && fs.statSync(source).isFile();
    extra.tools[name] = existed;
    if (existed) {
      fs.copyFileSync(source, path.join(toolsDir, name));
      try { fs.chmodSync(path.join(toolsDir, name), fs.statSync(source).mode & 0o777); } catch { /* 忽略 */ }
    }
  }
  for (const name of EXTRA_STATE_FILES) {
    const source = path.join(extraPaths.toolDir, name);
    const existed = fs.existsSync(source) && fs.statSync(source).isFile();
    extra.state[name] = existed;
    if (existed) {
      fs.copyFileSync(source, path.join(stateDir, name));
      try { fs.chmodSync(path.join(stateDir, name), 0o600); } catch { /* 忽略 */ }
    }
  }
  const temporary = path.join(directory, `.snapshot-${process.pid}.json`);
  fs.writeFileSync(temporary, `${JSON.stringify({ version: SNAPSHOT_VERSION, component: 'panel', targets, extra }, null, 2)}\n`);
  fs.renameSync(temporary, path.join(directory, 'snapshot.json'));
}

function readSnapshot(directory) {
  if (!directory) throw new Error('缺少 --snapshot 目录');
  const file = path.join(directory, 'snapshot.json');
  if (!fs.existsSync(file)) throw new Error(`无效快照：缺少 snapshot.json（${directory}），拒绝改动当前文件`);
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`无效快照：snapshot.json 损坏（${error.message}）`);
  }
  if (meta?.version !== SNAPSHOT_VERSION || meta?.component !== 'panel' || !meta.targets || typeof meta.targets !== 'object') {
    throw new Error('无效快照：不是面板组件的有效快照');
  }
  for (const name of SNAPSHOT_TARGETS) {
    if (typeof meta.targets[name] !== 'boolean') throw new Error(`无效快照：缺少目标 ${name} 的存在性记录`);
    if (meta.targets[name] && !fs.existsSync(path.join(directory, name))) {
      throw new Error(`无效快照：备份目标 ${name} 缺失`);
    }
  }
  return meta;
}

function restorePath(source, destination, existed) {
  if (!existed) {
    fs.rmSync(destination, { recursive: true, force: true });
    return;
  }
  const staged = `${destination}.restore-${process.pid}`;
  fs.rmSync(staged, { recursive: true, force: true });
  try {
    fs.cpSync(source, staged, { recursive: true });
    fs.rmSync(destination, { recursive: true, force: true });
    fs.renameSync(staged, destination);
  } finally {
    fs.rmSync(staged, { recursive: true, force: true });
  }
}

function restore(app, directory) {
  const meta = readSnapshot(directory);
  const { dist } = appAndDist(app);
  for (const name of SNAPSHOT_TARGETS) {
    restorePath(path.join(directory, name), path.join(dist, name), meta.targets[name]);
  }
  const extra = meta.extra && typeof meta.extra === 'object' ? meta.extra : null;
  if (extra) {
    const extraDir = path.join(directory, 'extra');
    const extraPaths = extraSnapshotPaths();
    if (extra.config === true) {
      restorePath(path.join(extraDir, 'config.toml'), extraPaths.config, true);
      try { fs.chmodSync(extraPaths.config, 0o600); } catch { /* 忽略 */ }
    } else if (extra.config === false) {
      // 安装前不存在 config.toml：回滚时移除安装器新建的配置（仅当确认它是新建的）
      fs.rmSync(extraPaths.config, { force: true });
    }
    const tools = extra.tools && typeof extra.tools === 'object' ? extra.tools : null;
    if (tools) {
      fs.mkdirSync(extraPaths.toolDir, { recursive: true });
      for (const name of EXTRA_TOOL_FILES) {
        if (!Object.hasOwn(tools, name)) continue;
        const existed = tools[name] === true;
        restorePath(path.join(extraDir, 'tools', name), path.join(extraPaths.toolDir, name), existed);
      }
    }
    const state = extra.state && typeof extra.state === 'object' ? extra.state : null;
    if (state) {
      fs.mkdirSync(extraPaths.toolDir, { recursive: true });
      for (const name of EXTRA_STATE_FILES) {
        if (!Object.hasOwn(state, name)) continue;
        const existed = state[name] === true;
        restorePath(path.join(extraDir, 'state', name), path.join(extraPaths.toolDir, name), existed);
      }
    }
  }
}

function askQuestion(rl, query) {
  return new Promise((resolve, reject) => {
    let settled = false;
    rl.once('close', () => {
      if (!settled) {
        settled = true;
        reject(new Error('输入已关闭，已取消卸载'));
      }
    });
    rl.question(query, (answer) => {
      settled = true;
      resolve(answer);
    });
  });
}

async function confirmDirectUninstall(args) {
  if (args.includes('--yes') || args.includes('--force')) return;
  if (!process.stdin.isTTY || !process.stdout.isTTY) return;
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await askQuestion(rl, '确认卸载面板补丁？将删除客户端 kcm 目录（含宠物运行副本）并移除面板注入 [y/N] ');
    if (!/^(?:y|yes)$/i.test(answer.trim())) throw new Error('已取消卸载');
  } finally {
    rl.close();
  }
}

function optionValue(args, name) {
  const index = args.indexOf(name);
  if (index >= 0) return args[index + 1] || '';
  const prefix = `${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : '';
}

async function main() {
  const args = process.argv.slice(2);
  const action = args[0] || 'status';
  const app = optionValue(args, '--app');
  const snapshotDir = optionValue(args, '--snapshot');
  let result;
  if (action === 'status') result = status(app);
  else if (action === 'install' || action === 'enable' || action === 'repair') {
    install(app);
    result = status(app);
  } else if (action === 'disable') {
    disable(app);
    result = status(app);
  } else if (action === 'uninstall') {
    await confirmDirectUninstall(args);
    uninstall(app);
    result = { ok: true, installed: false, enabled: false };
  } else if (action === 'snapshot') {
    snapshot(app, snapshotDir);
    result = { ok: true };
  } else if (action === 'restore') {
    restore(app, snapshotDir);
    result = status(app);
  } else throw new Error(`未知面板动作：${action}`);
  console.log(JSON.stringify(result));
}

main().catch((error) => {
  console.error(`FAIL  ${error.message}`);
  process.exitCode = 1;
});
