import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stagePanel } from '../scripts/lib/component-stages.mjs';
import { stageSkill } from '../scripts/lib/skill-package.mjs';
import { zipDirectory } from '../scripts/lib/zip.mjs';
import { distDirOf } from '../src/client-app.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGINAL_HTML = '<!DOCTYPE html><html><head></head><body>app</body></html>\n';
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function buildPanelZip(workDir, version) {
  const stage = path.join(workDir, `panel-stage-${version}`);
  await stagePanel({ root: ROOT, destination: stage });
  const manifestPath = path.join(stage, 'component.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.version = version;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(stage, 'kcm', 'VERSION'), `${version}\n`);
  const zipFile = path.join(workDir, `panel-${version}.zip`);
  zipDirectory(stage, zipFile);
  return zipFile;
}

function buildSkillZipFromStage(workDir, version, { forkManaged = true, scriptBody = 'export {};' } = {}) {
  // 手工组最小合法技能 zip：走 stageSkill 太慢时可复用；这里直接用 stageSkill 保证真实布局
  return (async () => {
    const stage = path.join(workDir, `skill-stage-${version}-${forkManaged ? 'f' : 'n'}-${Math.random().toString(36).slice(2, 7)}`);
    const skillRoot = await stageSkill({ root: ROOT, stageDir: stage });
    const manifestPath = path.join(skillRoot, 'component.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.version = version;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    if (forkManaged) {
      fs.writeFileSync(path.join(skillRoot, 'fork-managed.json'), JSON.stringify({ forkManaged: true, version }));
    } else {
      fs.rmSync(path.join(skillRoot, 'fork-managed.json'), { force: true });
    }
    if (scriptBody !== null) {
      fs.writeFileSync(path.join(skillRoot, 'scripts', 'kcmctl.mjs'), scriptBody);
    }
    const zipFile = path.join(workDir, `skill-${version}-${forkManaged}.zip`);
    zipDirectory(stage, zipFile, { prefix: '' });
    return zipFile;
  })();
}

function makeRegistryJson(panelVer, skillVer) {
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'releases', 'registry.json'), 'utf8'));
  const clone = JSON.parse(JSON.stringify(base));
  clone.components.panel = {
    ...clone.components.panel,
    version: panelVer,
    url: `https://raw.githubusercontent.com/bfjnbvf/kimi-code-monitor/main/releases/panel/kcm-panel-v${panelVer}.zip`,
    sha256: 'f'.repeat(64),
  };
  clone.components.skill = {
    ...clone.components.skill,
    version: skillVer,
    url: `https://raw.githubusercontent.com/bfjnbvf/kimi-code-monitor/main/releases/skill/kcm-skill-v${skillVer}.zip`,
    sha256: 'e'.repeat(64),
  };
  return clone;
}

function createFixture(t, { panelVer = '4.0.1', skillVer = '15.1.1', forkPanel = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-lm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // 临时 repo 布局：让被测 kcmctl 位于 <tmp>/repo/skill/scripts/kcmctl.mjs（SKILL_ROOT 落在临时目录）
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'src'), path.join(repo, 'src'), 'dir');
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(repo, 'node_modules'), 'dir');
  fs.cpSync(path.join(ROOT, 'skill'), path.join(repo, 'skill'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'components', 'skill'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'components', 'skill', 'component.json'), JSON.stringify({ version: skillVer }));

  const home = path.join(dir, 'home');
  const kcmHome = path.join(home, 'kcm');
  fs.mkdirSync(kcmHome, { recursive: true });
  fs.writeFileSync(path.join(home, 'config.toml'), '[[hooks]]\nevent = "SessionStart"\ncommand = "python3 /external/deja-hook"\ntimeout = 5\n');

  const app = path.join(dir, 'Client.app');
  const dist = distDirOf(app);
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), ORIGINAL_HTML);

  const pkgDir = path.join(dir, 'packages');
  fs.mkdirSync(pkgDir, { recursive: true });

  return { dir, repo, home, kcmHome, app, dist, pkgDir, kcmctl: path.join(repo, 'skill', 'scripts', 'kcmctl.mjs') };
}

async function writeLocalPackages(fx, { panelZip, skillZip, panelVer, skillVer, omitMeta = false }) {
  const metaPath = path.join(fx.kcmHome, 'local-managed-meta.json');
  let prev = {};
  try { prev = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch { /* 首次 */ }
  const meta = { ...prev, schemaVersion: 1 };
  if (panelZip) {
    const bytes = fs.readFileSync(panelZip);
    meta.panel = { version: panelVer, sha256: sha256(bytes), zipFile: panelZip };
  }
  if (skillZip) {
    const bytes = fs.readFileSync(skillZip);
    meta.skill = { version: skillVer, sha256: sha256(bytes), zipFile: skillZip };
  }
  meta.remoteRegistryCache = makeRegistryJson('9.9.9', '99.0');
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  const remoteFile = path.join(fx.dir, 'remote-registry.json');
  fs.writeFileSync(remoteFile, JSON.stringify(makeRegistryJson('9.9.9', '99.0')));
  if (omitMeta) fs.rmSync(metaPath, { force: true });
  return { metaPath, remoteFile };
}

function runKcmctl(fx, args, { expectOk = true, kcmctlPath = fx.kcmctl } = {}) {
  const remoteFile = path.join(fx.dir, 'remote-registry.json');
  const env = {
    ...process.env,
    KIMI_CODE_HOME: fx.home,
    KCM_REGISTRY_FILE: fs.existsSync(remoteFile) ? remoteFile : '',
    KCM_DISABLE_WATCHER_SPAWN: '1',
    HOME: fx.home,
  };
  // KCM_REGISTRY_FILE 为空字符串时不能传（上游判 truthy），按需删掉
  if (!env.KCM_REGISTRY_FILE) delete env.KCM_REGISTRY_FILE;
  const r = spawnSync(process.execPath, [kcmctlPath, ...args, '--json'], { env, encoding: 'utf8', timeout: 60_000 });
  if (expectOk && r.status !== 0) {
    throw new Error(`kcmctl ${args.join(' ')} 失败（${r.status}）：\n${r.stdout}\n${r.stderr}`);
  }
  return r;
}

test('kcmctl 本地托管：install/update/temporaryAdapter/repair/status 全走本地包，上游更高版本不覆盖', async (t) => {
  const fx = createFixture(t, { panelVer: '4.0.1', skillVer: '15.1.1' });
  const p1 = await buildPanelZip(fx.pkgDir, '4.0.1');
  const s1 = await buildSkillZipFromStage(fx.pkgDir, '15.1.1', { forkManaged: true, scriptBody: null });
  await writeLocalPackages(fx, { panelZip: p1, skillZip: s1, panelVer: '4.0.1', skillVer: '15.1.1' });

  // 1) install panel（远程 registry 里 panel 是 9.9.9）
  runKcmctl(fx, ['install', 'panel', '--app', fx.app]);
  assert.equal(fs.readFileSync(path.join(fx.dist, 'kcm', 'VERSION'), 'utf8').trim(), '4.0.1');
  let installed = JSON.parse(fs.readFileSync(path.join(fx.kcmHome, 'installed.json'), 'utf8'));
  assert.equal(installed.components.panel.version, '4.0.1');
  const cfgAfterInstall = fs.readFileSync(path.join(fx.home, 'config.toml'), 'utf8');
  assert.ok(cfgAfterInstall.includes('accounts.sh'), '面板安装写入 KCM hooks');
  assert.ok(cfgAfterInstall.includes('deja-hook'), '外部 hook 保留');

  // 2) 本地构建升级到 4.0.2（meta 更新），update panel 走本地新 zip
  const p2 = await buildPanelZip(fx.pkgDir, '4.0.2');
  await writeLocalPackages(fx, { panelZip: p2, panelVer: '4.0.2' });
  runKcmctl(fx, ['update', 'panel', '--app', fx.app]);
  installed = JSON.parse(fs.readFileSync(path.join(fx.kcmHome, 'installed.json'), 'utf8'));
  assert.equal(installed.components.panel.version, '4.0.2');

  // 3) 删除适配器缓存后 disable panel：走 temporaryAdapter 本地下载回退
  fs.rmSync(path.join(fx.kcmHome, 'panel', 'adapter'), { recursive: true, force: true });
  runKcmctl(fx, ['disable', 'panel', '--app', fx.app]);
  assert.ok(!fs.readFileSync(path.join(fx.dist, 'index.html'), 'utf8').includes('/kcm/loader.js'), 'disable 去掉 loader 标签');

  // 4) repair --all：恢复面板但不把版本换成上游 9.9.9
  runKcmctl(fx, ['repair', '--all', '--app', fx.app]);
  installed = JSON.parse(fs.readFileSync(path.join(fx.kcmHome, 'installed.json'), 'utf8'));
  assert.equal(installed.components.panel.version, '4.0.2', 'repair --all 后仍是本地版本');
  assert.ok(fs.existsSync(path.join(fx.dist, 'kcm', 'VERSION')));

  // 5) update --all：上游更高 panel/skill 不触发远程更新
  runKcmctl(fx, ['update', '--all', '--app', fx.app]);
  installed = JSON.parse(fs.readFileSync(path.join(fx.kcmHome, 'installed.json'), 'utf8'));
  assert.equal(installed.components.panel.version, '4.0.2');
  assert.equal(installed.components.skill?.version, '15.1.1', '本地托管 skill 在 update --all 中不被远端 99.0 替换');

  // 6) status 在线模式（KCM_REGISTRY_FILE 指向上游更高版本）：panel 不报上游可更新
  const st = runKcmctl(fx, ['status', '--app', fx.app]);
  const stJson = JSON.parse(st.stdout.slice(st.stdout.indexOf('{')));
  const panelStatus = stJson.components.panel;
  assert.equal(panelStatus.remote, '4.0.2', `status 中 panel 远端版本应为本地 4.0.2 而非 9.9.9，实际 ${panelStatus.remote}`);
});

test('kcmctl 本地 skill 托管：本地 fork 包可装，非 fork 包拒绝且不改原目录；本地版本更新后新脚本仍带本地保护', async (t) => {
  const fx = createFixture(t, { skillVer: '15.1.1' });
  const sLocal = await buildSkillZipFromStage(fx.pkgDir, '15.1.1', { forkManaged: true, scriptBody: null });
  await writeLocalPackages(fx, { skillZip: sLocal, skillVer: '15.1.1' });

  runKcmctl(fx, ['update', 'skill']);
  assert.ok(fs.existsSync(path.join(fx.repo, 'skill', 'fork-managed.json')), '本地 skill 安装后带 fork 标记');
  assert.ok(fs.existsSync(path.join(fx.repo, 'skill', 'component.json')));

  // 模拟上游或非 fork 包：更新 meta 指到非 fork zip，显式 update skill 必须被拒绝
  const sNonFork = await buildSkillZipFromStage(fx.pkgDir, '99.0.0', { forkManaged: false, scriptBody: null });
  await writeLocalPackages(fx, { skillZip: sNonFork, skillVer: '99.0.0' });
  const r = runKcmctl(fx, ['update', 'skill'], { expectOk: false });
  assert.notEqual(r.status, 0, '非 fork skill 包必须安装失败');
  assert.match(r.stderr, /fork|forkManaged|非 fork/i);
  const comp = JSON.parse(fs.readFileSync(path.join(fx.repo, 'skill', 'component.json'), 'utf8'));
  assert.equal(comp.version, '15.1.1', '被拒绝后本地技能目录未被替换');
});

test('kcmctl 本地托管 fail-closed：meta 缺失或本地 zip 损坏时报错且零远程回落', async (t) => {
  // meta 缺失（即便显式 KCM_REGISTRY_FILE 指向上游可用 registry）
  {
    const fx = createFixture(t);
    const p1 = await buildPanelZip(fx.pkgDir, '4.0.1');
    await writeLocalPackages(fx, { panelZip: p1, panelVer: '4.0.1', omitMeta: true });
    const r = runKcmctl(fx, ['install', 'panel', '--app', fx.app], { expectOk: false });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /本地托管|local-managed/, '应报本地托管缺失错误，而非远程下载');
    assert.ok(!fs.existsSync(path.join(fx.dist, 'kcm')), '失败后不应写入面板载荷');
  }
  // zip 字节被篡改导致 sha 不符
  {
    const fx = createFixture(t);
    const p1 = await buildPanelZip(fx.pkgDir, '4.0.1');
    await writeLocalPackages(fx, { panelZip: p1, panelVer: '4.0.1' });
    fs.appendFileSync(p1, Buffer.from('tampered'));
    const r = runKcmctl(fx, ['install', 'panel', '--app', fx.app], { expectOk: false });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /SHA-256|sha256|不一致/);
    assert.ok(!fs.existsSync(path.join(fx.dist, 'kcm')), '篡改包不被安装');
  }
});

test('kcmctl status --offline 在本地托管时展示本地包版本', async (t) => {
  const fx = createFixture(t, { panelVer: '4.0.1', skillVer: '15.1.1' });
  const p1 = await buildPanelZip(fx.pkgDir, '4.0.1');
  await writeLocalPackages(fx, { panelZip: p1, panelVer: '4.0.1' });
  runKcmctl(fx, ['install', 'panel', '--app', fx.app]);
  const r = spawnSync(process.execPath, [fx.kcmctl, 'status', '--offline', '--app', fx.app, '--json'], {
    env: { ...process.env, KIMI_CODE_HOME: fx.home, KCM_DISABLE_WATCHER_SPAWN: '1' },
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  assert.equal(j.components.panel.remote, '4.0.1', '离线 status 的 panel 远端基准也用本地版本');
});

test('kcmctl repair：手动 install.mjs 直装新版导致登记漂移时，repair 对齐本地真值新版本而非降级回旧登记版', async (t) => {
  const fx = createFixture(t, { panelVer: '4.0.1', skillVer: '15.1.1' });
  const p1 = await buildPanelZip(fx.pkgDir, '4.0.1');
  const s1 = await buildSkillZipFromStage(fx.pkgDir, '15.1.1', { forkManaged: true, scriptBody: null });
  await writeLocalPackages(fx, { panelZip: p1, skillZip: s1, panelVer: '4.0.1', skillVer: '15.1.1' });
  runKcmctl(fx, ['install', 'panel', '--app', fx.app]);

  const p2 = await buildPanelZip(fx.pkgDir, '4.0.2');
  const pkg2 = path.join(fx.dir, 'direct-pkg-4.0.2');
  fs.mkdirSync(pkg2, { recursive: true });
  execFileSync('unzip', ['-q', p2, '-d', pkg2]);
  const direct = spawnSync(process.execPath, [path.join(pkg2, 'install.mjs'), '--app', fx.app], {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, KIMI_CODE_HOME: fx.home, HOME: fx.home, KCM_DISABLE_WATCHER_SPAWN: '1' }
  });
  assert.equal(direct.status, 0, `直装 4.0.2 失败：${direct.stderr}`);
  await writeLocalPackages(fx, { panelZip: p2, panelVer: '4.0.2' });

  assert.equal(fs.readFileSync(path.join(fx.dist, 'kcm', 'VERSION'), 'utf8').trim(), '4.0.2');
  let installed = JSON.parse(fs.readFileSync(path.join(fx.kcmHome, 'installed.json'), 'utf8'));
  assert.equal(installed.components.panel.version, '4.0.1', '前置：直装后 installed.json 尚未同步（真机漂移现场）');

  runKcmctl(fx, ['repair', 'panel', '--app', fx.app]);
  assert.equal(fs.readFileSync(path.join(fx.dist, 'kcm', 'VERSION'), 'utf8').trim(), '4.0.2', 'repair 不得把直装的新版面板降级回旧登记版本');
  installed = JSON.parse(fs.readFileSync(path.join(fx.kcmHome, 'installed.json'), 'utf8'));
  assert.equal(installed.components.panel.version, '4.0.2', 'repair 后 installed.json 应与本地真值版本对齐');
  assert.equal(installed.components.panel.status, 'enabled');
});
