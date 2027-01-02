#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMainModule } from './lib/is-main.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');

export function toOfficialSemver(kcmVersion) {
  const m = String(kcmVersion || '').match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  return m ? `${m[1]}.${m[2]}.${m[3]}+${m[4]}` : String(kcmVersion || '');
}

const DENY_NAMES = new Set(['.git', 'node_modules', '.DS_Store', 'build', 'dist', '__pycache__']);
const SECRET_RE = /(?:sk-[A-Za-z0-9]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{24,})/;

function listFiles(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (DENY_NAMES.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full);
    if (entry.isSymbolicLink()) throw new Error(`官方插件目录不允许软链接：${rel}`);
    if (entry.isDirectory()) listFiles(full, base, out);
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

export function stageOfficialPlugin({ sourceDir = path.join(REPO_ROOT, 'official-plugin'), stagingDir, pkgVersion } = {}) {
  const rootPkg = pkgVersion || JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version;
  const manifestPath = path.join(sourceDir, 'kimi.plugin.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!manifest.name || manifest.version !== toOfficialSemver(rootPkg)) {
    throw new Error(`official-plugin 版本 ${manifest.version} 与根 package.json ${rootPkg}（官方 SemVer ${toOfficialSemver(rootPkg)}）不一致`);
  }
  const files = listFiles(sourceDir).filter((rel) => !/\.(log|key|pem)$/i.test(rel) && !path.basename(rel).startsWith('.env'));
  for (const rel of files) {
    const buf = fs.readFileSync(path.join(sourceDir, rel));
    if (SECRET_RE.test(buf.toString('utf8'))) throw new Error(`文件疑似含密钥，拒绝打包：${rel}`);
  }
  const outDir = stagingDir || fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-official-plugin-stage-'));
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const rel of files) {
    const dst = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(sourceDir, rel), dst);
  }
  return { stagingDir: outDir, files, manifest };
}

export function readOfficialRegistration(homeDir, pluginId = 'kcm-usage') {
  const home = homeDir || process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code');
  const installedPath = path.join(home, 'plugins', 'installed.json');
  const data = JSON.parse(fs.readFileSync(installedPath, 'utf8'));
  const entry = (data.plugins || []).find((p) => p && p.id === pluginId);
  if (!entry) return { registered: false, entry: null, manifest: null };
  let managedManifest = null;
  try {
    managedManifest = JSON.parse(fs.readFileSync(path.join(entry.root, 'kimi.plugin.json'), 'utf8'));
  } catch { /* managed manifest 缺失 */ }
  return { registered: true, entry, manifest: managedManifest };
}

export function runOfficialInstall({ sourceDir, homeDir, installPluginScript, spawnImpl = spawnSync } = {}) {
  const home = homeDir || process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code');
  const script = installPluginScript || path.join(home, 'plugins', 'managed', 'kimi-plugin-kit', 'scripts', 'install-plugin.py');
  if (!fs.existsSync(script)) {
    return { ok: false, code: 127, message: `未找到官方安装辅助脚本：${script}` };
  }
  const staged = stageOfficialPlugin({ sourceDir, stagingDir: fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-opkg-src-')) });
  try {
    const res = spawnImpl('python3', [script, '--install', '--source-dir', staged.stagingDir, '--kimi-home', home], { stdio: 'inherit' });
    if (res.status !== 0) return { ok: false, code: res.status ?? 1, message: '官方安装器返回非零退出码' };
    const reg = readOfficialRegistration(home, staged.manifest.name);
    if (!reg.registered) return { ok: false, code: 1, message: '官方 installed.json 未出现插件记录' };
    if (path.basename(path.dirname(reg.entry.root)) !== 'managed' || !String(reg.entry.root).startsWith(path.join(home, 'plugins', 'managed'))) {
      return { ok: false, code: 1, message: `官方 root 不在 managed 目录内：${reg.entry.root}` };
    }
    if (reg.manifest?.version !== staged.manifest.version) {
      return { ok: false, code: 1, message: `managed 内版本 ${reg.manifest?.version} 与预期 ${staged.manifest.version} 不一致` };
    }
    return { ok: true, code: 0, registered: reg };
  } finally {
    try { fs.rmSync(staged.stagingDir, { recursive: true, force: true }); } catch { /* 忽略 */ }
  }
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args.includes('--stage')) {
      const outIdx = args.indexOf('--out');
      const { stagingDir, files } = stageOfficialPlugin({ stagingDir: outIdx >= 0 ? path.resolve(args[outIdx + 1]) : undefined });
      console.log(`[official-plugin] staged ${files.length} files → ${stagingDir}`);
    } else {
      const result = runOfficialInstall();
      if (!result.ok) {
        console.error(`[official-plugin] 自动安装未完成（${result.message}）。请改用官方界面：设置 → 插件 → 自定义 → 安装自定义插件，选择仓库 official-plugin/ 目录。`);
        process.exit(result.code || 1);
      }
      console.log(`[official-plugin] 官方注册核验通过：id=${result.registered.entry.id} version=${result.registered.manifest.version}`);
      console.log('[official-plugin] 提示：若桌面客户端此前已在运行，其主进程内存中的插件列表不会自动重读外部 TUI 写入——请在桌面「设置 → 插件 → 我的插件 → 安装自定义插件」用本目录再执行一次官方安装（幂等并立即入主进程内存），或重启桌面客户端。');
    }
  } catch (err) {
    console.error(`[official-plugin] 失败：${err?.message || err}`);
    process.exit(1);
  }
}
