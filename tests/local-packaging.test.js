import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stagePanel, stagePanelPayload, PATCH_STAGE_SOURCE_FILES } from '../scripts/lib/component-stages.mjs';
import { buildPatch } from '../scripts/build-patch.mjs';
import { readZip } from '../scripts/lib/zip.mjs';
import { extractPackage } from '../src/component-registry.mjs';
import { distDirOf } from '../src/client-app.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGINAL_HTML = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>app</body></html>\n';

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('stagePanelPayload 打包全部本地工具与 install 依赖，且不含自嵌套 local-packages', async (t) => {
  const dir = tmpDir(t, 'kcm-stage-');
  const dest = path.join(dir, 'stage');
  await stagePanelPayload({ root: ROOT, destination: dest });
  const required = [
    'install.mjs', 'install-lock.mjs', 'html.js', 'payload.js', 'client-app.mjs',
    'scan.mjs', 'fetch-wallet.mjs', 'refresh-stats.mjs', 'accounts.mjs', 'pet-install.mjs',
    'redeploy.mjs', 'redeploy.sh', 'install.sh', 'install.cmd',
  ];
  for (const name of required) assert.ok(fs.existsSync(path.join(dest, name)), `缺打包文件：${name}`);
  assert.ok(!fs.existsSync(path.join(dest, 'local-packages')), '基础载荷不得含 local-packages（防 zip 自嵌套）');
  assert.ok(PATCH_STAGE_SOURCE_FILES.includes('install-lock.mjs'), '共享清单应包含 install-lock.mjs');

  for (const tool of ['accounts.mjs', 'refresh-stats.mjs']) {
    const code = fs.readFileSync(path.join(dest, tool), 'utf8');
    assert.doesNotMatch(code, /\bfrom\s*['"]\.\.\//, `${tool} 应为零相对依赖单文件 bundle`);
  }
  assert.match(fs.readFileSync(path.join(dest, 'accounts.mjs'), 'utf8'), /providerId/, 'accounts.mjs 应包含渠道额度逻辑');
});

test('buildPatch 桌面 zip 附本地组件 zip 与 meta，且 panel 组件 zip 自包含 adapter 与完整载荷', async (t) => {
  const dir = tmpDir(t, 'kcm-buildpatch-');
  const out = path.join(dir, 'desktop.zip');
  await buildPatch({ root: ROOT, outFile: out, updateChecksums: false });
  const entries = readZip(fs.readFileSync(out));
  assert.ok(entries.has('local-packages/bundle-meta.json'), '桌面 zip 根带 local-packages/bundle-meta.json');
  const dataOf = (e) => e.data || e;
  const meta = JSON.parse(new TextDecoder().decode(dataOf(entries.get('local-packages/bundle-meta.json'))));
  for (const id of ['panel', 'skill']) {
    assert.ok(meta[id]?.file && meta[id]?.sha256 && meta[id]?.version);
    const zipEntryName = `local-packages/${meta[id].file}`;
    assert.ok(entries.has(zipEntryName), `桌面 zip 含组件包 ${zipEntryName}`);
    if (id === 'panel') {
      const pkgDir = path.join(dir, 'pkg');
      const manifest = await extractPackage(dataOf(entries.get(zipEntryName)), pkgDir);
      assert.equal(manifest.id, 'panel');
      assert.equal(manifest.version, meta.panel.version);
      assert.ok(fs.existsSync(path.join(pkgDir, 'adapter.mjs')), '组件包含 adapter.mjs');
      assert.ok(fs.existsSync(path.join(pkgDir, 'install-lock.mjs')), '组件包含 install-lock.mjs');
      assert.ok(!dataOf(entries.get(zipEntryName)).includes(Buffer.from('local-packages/')), '组件 zip 内部不再嵌套 local-packages');
    } else {
      const pkgDir = path.join(dir, 'skill-pkg');
      const manifest = await extractPackage(dataOf(entries.get(zipEntryName)), pkgDir);
      assert.equal(manifest.id, 'skill');
      assert.ok(fs.existsSync(path.join(pkgDir, 'fork-managed.json')), 'skill zip 解包根带 fork-managed.json');
    }
  }
});

test('install.mjs --cleanup-runtime 清理 KCM hooks 与 watcher 锁并保留外部 hook 与用户数据', (t) => {
  for (const mode of ['disable', 'uninstall']) {
    const dir = tmpDir(t, `kcm-clean-${mode}-`);
    const home = path.join(dir, 'home');
    const kcmDir = path.join(home, 'kcm');
    fs.mkdirSync(kcmDir, { recursive: true });
    const extHook = '[[hooks]]\nevent = "SessionStart"\ncommand = "python3 /external/deja-hook"\ntimeout = 5\n';
    const kcmHook = `[[hooks]]\nevent = "SessionStart"\ncommand = "bash \\"${kcmDir}/accounts.sh\\" poll"\ntimeout = 20\n`;
    fs.writeFileSync(path.join(home, 'config.toml'), `${extHook}\n${kcmHook}`);
    fs.writeFileSync(path.join(kcmDir, 'quota-watch.lock'), JSON.stringify({ pid: 99999999, updatedAt: Date.now() }));

    // 用源码目录直接跑 install.mjs 需静态依赖同目录：复制必要文件到临时目录
    const pkg = path.join(dir, 'pkg');
    fs.mkdirSync(pkg, { recursive: true });
    for (const name of ['install.mjs', 'install-lock.mjs', 'html.js', 'payload.js']) {
      fs.copyFileSync(path.join(ROOT, 'src', 'panel-app', 'patch', name), path.join(pkg, name));
    }
    fs.copyFileSync(path.join(ROOT, 'src', 'client-app.mjs'), path.join(pkg, 'client-app.mjs'));
    const args = [path.join(pkg, 'install.mjs'), '--cleanup-runtime', ...(mode === 'disable' ? ['--disable'] : [])];
    execFileSync(process.execPath, args, { env: { ...process.env, KIMI_CODE_HOME: home }, stdio: 'pipe' });

    const configText = fs.readFileSync(path.join(home, 'config.toml'), 'utf8');
    assert.ok(configText.includes('deja-hook'), '外部 hook 保留');
    assert.ok(!configText.includes('accounts.sh'), 'KCM hook 移除');
    assert.ok(!fs.existsSync(path.join(kcmDir, 'quota-watch.lock')), 'watcher 锁移除');
    assert.ok(fs.existsSync(path.join(kcmDir, 'redeploy-disabled')), 'disable 与完整清理均写 tombstone 阻止 redeploy 自动装回（enable 时清除）');
  }
});

test('panel adapter 的 disable/uninstall 触发本地 hooks 与 watcher 清理且不破坏页面还原', async (t) => {
  const dir = tmpDir(t, 'kcm-adapter-lifecycle-');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  const app = path.join(dir, 'Client.app');
  const dist = distDirOf(app);
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), ORIGINAL_HTML);

  const pkg = path.join(dir, 'panel-pkg');
  await stagePanel({ root: ROOT, destination: pkg });
  const env = { ...process.env, KIMI_CODE_HOME: home, KCM_DISABLE_WATCHER_SPAWN: '1' };
  const adapter = path.join(pkg, 'adapter.mjs');

  execFileSync(process.execPath, [adapter, 'install', '--app', app], { env, stdio: 'pipe' });
  assert.ok(fs.readFileSync(path.join(dist, 'index.html'), 'utf8').includes('/kcm/loader.js'));
  const configPath = path.join(home, 'config.toml');
  const cfgText = () => (fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '');
  assert.ok(cfgText().includes('accounts.sh'), '安装后写入 KCM hooks');

  execFileSync(process.execPath, [adapter, 'disable', '--app', app], { env, stdio: 'pipe' });
  assert.ok(!fs.readFileSync(path.join(dist, 'index.html'), 'utf8').includes('/kcm/loader.js'), 'disable 去掉注入标签');
  assert.ok(fs.existsSync(path.join(dist, 'kcm', 'loader.js')), 'disable 保留载荷目录');
  assert.ok(!cfgText().includes('accounts.sh'), 'disable 同时移除 KCM hooks');

  execFileSync(process.execPath, [adapter, 'enable', '--app', app], { env, stdio: 'pipe' });
  assert.ok(cfgText().includes('accounts.sh'), 'enable 重新装上 KCM hooks');

  execFileSync(process.execPath, [adapter, 'uninstall', '--yes', '--app', app], { env, stdio: 'pipe' });
  assert.equal(fs.existsSync(path.join(dist, 'kcm')), false, 'uninstall 删除载荷目录');
  assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), ORIGINAL_HTML, '页面逐字节还原');
  assert.ok(!cfgText().includes('accounts.sh'), 'uninstall 清理 KCM hooks');
});
