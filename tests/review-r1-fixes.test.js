import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stagePanel, stagePanelPayload } from '../scripts/lib/component-stages.mjs';
import { buildLocalManagedZipBundle } from '../scripts/lib/local-managed.mjs';
import { zipDirectory } from '../scripts/lib/zip.mjs';
import { distDirOf } from '../src/client-app.mjs';
import { boosterBalanceYuan } from '../src/metrics.js';
import { runDeviceFlow, setFetchImpl, ensureQuotaWatcher, runQuotaWatcher } from '../src/panel-app/patch/accounts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGINAL_HTML = '<!DOCTYPE html><html><head></head><body>app</body></html>\n';
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function tmp(t, prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  return d;
}

function makeClient(dir) {
  const app = path.join(dir, 'Client.app');
  const dist = distDirOf(app);
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), ORIGINAL_HTML);
  return { app, dist, index: path.join(dist, 'index.html') };
}

async function buildLocalMetaAndZips(dir, home) {
  const stage = path.join(dir, 'p-stage');
  await stagePanel({ root: ROOT, destination: stage });
  const zipFile = path.join(dir, 'panel-local.zip');
  zipDirectory(stage, zipFile);
  const panelBytes = fs.readFileSync(zipFile);

  const skillStage = path.join(dir, 's-stage');
  await (await import('../scripts/lib/skill-package.mjs')).stageSkill({ root: ROOT, stageDir: skillStage });
  const skillZip = path.join(dir, 'skill-local.zip');
  zipDirectory(skillStage, skillZip, { prefix: '' });
  const skillBytes = fs.readFileSync(skillZip);
  const skillVersion = JSON.parse(fs.readFileSync(path.join(skillStage, 'kimi-code-monitor', 'component.json'), 'utf8')).version;

  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  const panelVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'components', 'panel', 'component.json'), 'utf8')).version;
  fs.writeFileSync(path.join(home, 'kcm', 'local-managed-meta.json'), JSON.stringify({
    schemaVersion: 1,
    panel: { version: panelVersion, sha256: sha256(panelBytes), zipFile },
    skill: { version: skillVersion, sha256: sha256(skillBytes), zipFile: skillZip },
    // 故意不写 remoteRegistryCache（生产旧缓存可能没有）
  }));
  return zipFile;
}

test('审查1：DIST_PATCH 暂存分支装入完整 bundle 工具、刷新本地包缓存且 hooks 目标真实存在', async (t) => {
  const dir = tmp(t, 'kcm-distpatch-branch-');
  const repo = path.join(dir, 'repo');
  const cPanel = path.join(repo, 'components', 'panel');
  fs.mkdirSync(cPanel, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'components', 'panel', 'adapter.mjs'), path.join(cPanel, 'adapter.mjs'));
  fs.copyFileSync(path.join(ROOT, 'components', 'panel', 'component.json'), path.join(cPanel, 'component.json'));

  // 源目录无 kcm/loader.js，逼迫 adapter 走 DIST_PATCH 暂存分支
  const pPatch = path.join(repo, 'src', 'panel-app', 'patch');
  fs.mkdirSync(pPatch, { recursive: true });
  for (const f of ['install.mjs', 'install-lock.mjs', 'html.js', 'payload.js', 'client-app.mjs']) {
    fs.copyFileSync(path.join(ROOT, 'src', 'panel-app', 'patch', f), path.join(pPatch, f));
  }
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'src', 'client-app.mjs'), path.join(repo, 'src', 'client-app.mjs'));

  // 预建 dist-patch（含打包工具与 local-packages）
  const dp = path.join(repo, 'dist-patch');
  await stagePanelPayload({ root: ROOT, destination: dp });
  await buildLocalManagedZipBundle({ root: ROOT, outDir: path.join(dp, 'local-packages') });

  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  const { app, index } = makeClient(dir);
  const env = { ...process.env, KIMI_CODE_HOME: home, KCM_DISABLE_WATCHER_SPAWN: '1' };
  execFileSync(process.execPath, [path.join(cPanel, 'adapter.mjs'), 'install', '--app', app], { env, stdio: 'pipe' });

  assert.ok(fs.readFileSync(index, 'utf8').includes('/kcm/loader.js'));
  assert.ok(fs.existsSync(path.join(home, 'kcm', 'accounts.sh')), '账户薄壳落位');
  assert.match(fs.readFileSync(path.join(home, 'kcm', 'accounts.mjs'), 'utf8'), /providerId/, '装入的是打包后的渠道额度工具');
  assert.ok(fs.existsSync(path.join(home, 'kcm', 'refresh-stats.mjs')), '统计刷新工具落位');
  assert.ok(fs.existsSync(path.join(home, 'kcm', 'local-managed-meta.json')), '本地组件 meta 已刷新');
  const meta = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'local-managed-meta.json'), 'utf8'));
  assert.ok(fs.existsSync(meta.panel.zipFile), 'meta 指向的本地 panel zip 真实存在');
  assert.ok(fs.readFileSync(path.join(home, 'config.toml'), 'utf8').includes('accounts.sh'));
});

test('审查2：kcmctl 真离线（registry URL 不可达且无 remoteRegistryCache）仍可 install/update/缺失适配器 repair 本地包，preview 明确报在线不可用', async (t) => {
  const dir = tmp(t, 'kcm-offline-local-');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  await buildLocalMetaAndZips(dir, home);
  const { app, index } = makeClient(dir);

  // 借用临时 repo 跑源码 kcmctl（避免 SKILL_ROOT 碰真实技能目录）
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'src'), path.join(repo, 'src'), 'dir');
  fs.cpSync(path.join(ROOT, 'skill'), path.join(repo, 'skill'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(repo, 'node_modules'), 'dir');
  const ctl = path.join(repo, 'skill', 'scripts', 'kcmctl.mjs');

  const env = {
    ...process.env,
    KIMI_CODE_HOME: home,
    HOME: home,
    KCM_DISABLE_WATCHER_SPAWN: '1',
    KCM_REGISTRY_URL: 'http://127.0.0.1:1/kcm-offline-registry.json',
  };
  delete env.KCM_REGISTRY_FILE;
  const run = (args) => spawnSync(process.execPath, [ctl, ...args, '--json'], { env, encoding: 'utf8', timeout: 15_000 });

  const rInstall = run(['install', 'panel', '--app', app]);
  assert.equal(rInstall.status, 0, `离线 install panel 应成功：${rInstall.stderr}`);
  assert.ok(fs.readFileSync(index, 'utf8').includes('/kcm/loader.js'));

  fs.rmSync(path.join(home, 'kcm', 'panel', 'adapter'), { recursive: true, force: true });
  const rRepair = run(['repair', 'panel', '--app', app]);
  assert.equal(rRepair.status, 0, `离线且缺缓存适配器 repair 应成功：${rRepair.stderr}`);

  const rUpdate = run(['update', 'panel', '--app', app]);
  assert.equal(rUpdate.status, 0, `离线 update 本地包应成功：${rUpdate.stderr}`);

  const rPrev = run(['install', 'preview', '--app', app]);
  assert.notEqual(rPrev.status, 0, 'preview 属在线插件，离线安装须明确失败');
  assert.match(rPrev.stderr, /离线|在线|网络|不可用/, `错误应说明在线源不可用而非其他莫名错误：${rPrev.stderr}`);
});

test('审查3a：disable 与 redeploy.lock 互斥，锁占用时失败且不做半清理', async (t) => {
  const dir = tmp(t, 'kcm-lock-excl-');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  const pkg = path.join(dir, 'pkg');
  await stagePanel({ root: ROOT, destination: pkg });
  const { app, index } = makeClient(dir);
  const env = { ...process.env, KIMI_CODE_HOME: home, KCM_DISABLE_WATCHER_SPAWN: '1' };
  execFileSync(process.execPath, [path.join(pkg, 'adapter.mjs'), 'install', '--app', app], { env, stdio: 'pipe' });

  const lockDir = path.join(home, 'kcm', 'redeploy.lock');
  fs.mkdirSync(lockDir);
  fs.writeFileSync(path.join(lockDir, 'pid'), String(process.pid));
  try {
    const r = spawnSync(process.execPath, [path.join(pkg, 'adapter.mjs'), 'disable', '--app', app], {
      env: { ...env, KCM_LOCK_WAIT_MS: '300' }, encoding: 'utf8', timeout: 10_000,
    });
    assert.notEqual(r.status, 0, 'redeploy.lock 被占用时 disable 必须失败');
    assert.ok(fs.readFileSync(index, 'utf8').includes('/kcm/loader.js'), '失败时 loader 标签不被摘掉（无半清理）');
  } finally {
    fs.rmSync(lockDir, { recursive: true, force: true });
  }
});

test('审查3b：disable 清理失败时 kcmctl 报错且 installed.json 不改成 disabled', async (t) => {
  const dir = tmp(t, 'kcm-fail-propagate-');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  await buildLocalMetaAndZips(dir, home);
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'src'), path.join(repo, 'src'), 'dir');
  fs.cpSync(path.join(ROOT, 'skill'), path.join(repo, 'skill'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(repo, 'node_modules'), 'dir');
  const ctl = path.join(repo, 'skill', 'scripts', 'kcmctl.mjs');
  const { app } = makeClient(dir);
  const env = { ...process.env, KIMI_CODE_HOME: home, HOME: home, KCM_DISABLE_WATCHER_SPAWN: '1' };
  delete env.KCM_REGISTRY_FILE;

  execFileSync(process.execPath, [ctl, 'install', 'panel', '--app', app, '--json'], { env, stdio: 'pipe' });
  const cfgPath = path.join(home, 'config.toml');
  fs.rmSync(cfgPath, { force: true });
  fs.mkdirSync(cfgPath); // 让 removeHooks 读目录报错 EISDIR

  const r = spawnSync(process.execPath, [ctl, 'disable', 'panel', '--app', app, '--json'], { env, encoding: 'utf8', timeout: 20_000 });
  assert.notEqual(r.status, 0, '清理失败时 kcmctl disable 必须失败');
  const inst = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'installed.json'), 'utf8'));
  assert.equal(inst.components.panel.status, 'enabled', '失败后 installed.json 不谎报已关闭');
});

test('审查3c：disable/enable 与卸载后手动重装闭环（tombstone/pause 清理、完整卸载保留 accounts.json）', async (t) => {
  const dir = tmp(t, 'kcm-cycle-');
  const home = path.join(dir, 'home');
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  fs.writeFileSync(path.join(home, 'kcm', 'accounts.json'), JSON.stringify({ version: 1, accounts: [{ id: 'a1', label: '副' }] }));
  const pkg = path.join(dir, 'pkg');
  await stagePanel({ root: ROOT, destination: pkg });
  const { app, dist, index } = makeClient(dir);
  const adapter = path.join(pkg, 'adapter.mjs');
  const env = { ...process.env, KIMI_CODE_HOME: home, KCM_DISABLE_WATCHER_SPAWN: '1' };
  const run = (args) => execFileSync(process.execPath, [args[0], ...args.slice(1)], { env, stdio: 'pipe' });

  run([adapter, 'install', '--app', app]);
  assert.ok(fs.existsSync(path.join(home, 'kcm', 'accounts.mjs')));
  assert.ok(fs.existsSync(path.join(home, 'kcm', 'desktop-patch')), '安装后建立自动重装缓存');

  run([adapter, 'disable', '--app', app]);
  assert.ok(!fs.readFileSync(index, 'utf8').includes('/kcm/loader.js'));
  assert.ok(!fs.existsSync(path.join(dist, 'kcm', 'loader.js')) === false, 'disable 保留 kcm 目录');
  const kcmState = path.join(home, 'kcm');
  assert.ok(!fs.existsSync(path.join(kcmState, 'quota-watch.lock')));
  assert.ok(fs.existsSync(path.join(kcmState, 'redeploy-disabled')), 'disable 写 tombstone 防自动装回');

  run([adapter, 'enable', '--app', app]);
  assert.ok(fs.readFileSync(index, 'utf8').includes('/kcm/loader.js'), 'enable 恢复面板注入');
  assert.ok(!fs.existsSync(path.join(kcmState, 'redeploy-disabled')), 'enable 清除 disable 的 tombstone');

  run([adapter, 'uninstall', '--yes', '--app', app]);
  assert.equal(fs.existsSync(path.join(dist, 'kcm')), false);
  assert.ok(!fs.existsSync(path.join(kcmState, 'desktop-patch')), 'uninstall 清理 desktop-patch 缓存');
  assert.ok(!fs.existsSync(path.join(kcmState, 'accounts.mjs')), 'uninstall 清理工具脚本');
  assert.ok(fs.existsSync(path.join(kcmState, 'accounts.json')), 'accounts.json 用户数据保留');
  assert.ok(!fs.existsSync(path.join(home, 'config.toml')) || !fs.readFileSync(path.join(home, 'config.toml'), 'utf8').includes('accounts.sh'));

  // 手动重装（客户端无 Info.plist，版本为 '?'）：tombstone 仍须清除
  run([path.join(pkg, 'install.mjs'), '--app', app]);
  assert.ok(fs.existsSync(path.join(dist, 'kcm', 'loader.js')));
  assert.ok(!fs.existsSync(path.join(kcmState, 'redeploy-disabled')), "版本为 '?' 时手动重装也清除 tombstone");
});

test('审查3d：在途 poll 之后无法重拉 watcher（ensureQuotaWatcher 暂停闸门 + watch 循环监听暂停标记）', async (t) => {
  const home = tmp(t, 'kcm-pause-gate-');
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  fs.writeFileSync(path.join(home, 'kcm', 'automation-paused'), '');
  const spawned = [];
  const ret = ensureQuotaWatcher({ home, now: Date.now(), spawnImpl: (...a) => { spawned.push(a); return { unref() {} }; } });
  assert.equal(ret, false, '暂停期间 ensureQuotaWatcher 拒绝拉起');
  assert.equal(spawned.length, 0);

  fs.rmSync(path.join(home, 'kcm', 'automation-paused'), { force: true });
  let ticks = 0;
  let fakeNow = 1000;
  await runQuotaWatcher({
    home, now: () => fakeNow,
    isPidAlive: () => true,
    pollImpl: async () => {
      ticks += 1;
      fs.writeFileSync(path.join(home, 'kcm', 'automation-paused'), '');
      fs.rmSync(path.join(home, 'kcm', 'quota-watch.lock'), { force: true });
    },
    sleepImpl: async (ms) => { fakeNow += ms; },
  });
  assert.equal(ticks, 1, 'poll 在途写入暂停标记后 watch 当轮即退出');
  assert.ok(!fs.existsSync(path.join(home, 'kcm', 'quota-watch.lock')), '暂停后锁不被重建残留');
});

test('审查4：boosterBalanceYuan 对 amountLeft null/空串/缺省返回 null（--），不当成 0', () => {
  for (const bad of [null, '', undefined, NaN]) {
    assert.equal(boosterBalanceYuan({ status: 'STATUS_ACTIVE', balance: { amountLeft: bad } }), null, `amountLeft=${String(bad)} 应为 null`);
  }
  assert.equal(boosterBalanceYuan({ status: 'STATUS_ACTIVE', balance: { amountLeft: '500000000' } }), 5);
});

test('审查5：桌面 OAuth 设备流授权页拒绝内嵌凭据与非默认端口，放行双官方域默认端口', async () => {
  const badUrls = [
    'https://user:pass@www.kimi.com/code/authorize_device',
    'https://www.kimi.com:8443/code/authorize_device',
    'http://www.kimi.com/code/authorize_device',
  ];
  try {
    for (const bad of badUrls) {
      setFetchImpl(async (url) => ({
        status: 200,
        json: async () => String(url).includes('device_authorization')
          ? { device_code: 'd', user_code: 'U', expires_in: 60, interval: 1, verification_uri_complete: bad }
          : { access_token: 'tok', refresh_token: 'r', expires_in: 60 },
      }));
      await assert.rejects(runDeviceFlow({ deviceId: 'dev', sleep: async () => {} }), /不受信任/, bad);
    }
    let prompted = '';
    setFetchImpl(async (url) => ({
      status: 200,
      json: async () => String(url).includes('device_authorization')
        ? { device_code: 'd', user_code: 'U', expires_in: 60, interval: 1, verification_uri_complete: 'https://www.kimi.com/code/authorize_device?user_code=OK' }
        : { access_token: 'tok', refresh_token: 'r', expires_in: 60 },
    }));
    const ok = await runDeviceFlow({ deviceId: 'dev', onPrompt: (p) => { prompted = p.verificationUri; }, sleep: async () => {} });
    assert.equal(ok.access_token, 'tok');
    assert.ok(prompted.startsWith('https://www.kimi.com/'));
  } finally {
    setFetchImpl((...args) => fetch(...args));
  }
});

test('审查7：doctor 正确处理无末尾换行/手动安装 VERSION、缺适配器报错、skill 版本一致性与不一致', () => {
  const doctor = path.join(ROOT, 'skill', 'scripts', 'doctor.mjs');
  for (const mode of ['manual', 'consistent', 'missing-adapter', 'skill-mismatch']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `kcm-doc-chk-${mode}-`));
    try {
      const home = path.join(dir, 'home');
      const kcmState = path.join(home, 'kcm');
      fs.mkdirSync(kcmState, { recursive: true });
      const { app, dist } = makeClient(dir);
      const vib = path.join(dist, 'kcm');
      fs.mkdirSync(vib, { recursive: true });
      fs.mkdirSync(path.join(vib, 'rive'), { recursive: true });
      for (const f of ['loader.js', 'panel-app.js', 'content.css', 'rive/rive.js', 'rive/rive.wasm']) fs.writeFileSync(path.join(vib, f), 'x');
      fs.writeFileSync(path.join(vib, 'VERSION'), '4.0.1.1\n');
      fs.writeFileSync(path.join(dist, 'index.html'), ORIGINAL_HTML.replace('</head>', '<script src="/kcm/loader.js?v=abcdef12"></script></head>'));
      fs.writeFileSync(path.join(home, 'config.toml'), '');

      if (mode !== 'manual') {
        fs.writeFileSync(path.join(kcmState, 'installed.json'), JSON.stringify({
          components: { panel: { version: '4.0.1.1', status: 'enabled' }, skill: { version: mode === 'skill-mismatch' ? '99.0' : '15.1.1', status: 'enabled' } },
        }));
        if (mode !== 'missing-adapter') {
          fs.mkdirSync(path.join(kcmState, 'panel', 'adapter'), { recursive: true });
          fs.writeFileSync(path.join(kcmState, 'panel', 'adapter', 'component.json'), JSON.stringify({ version: '4.0.1.1' }));
        }
        fs.mkdirSync(path.join(home, 'skills', 'kimi-code-monitor'), { recursive: true });
        fs.writeFileSync(path.join(home, 'skills', 'kimi-code-monitor', 'component.json'), JSON.stringify({ version: '15.1.1' }));
      }

      const r = spawnSync(process.execPath, [doctor, '--app', app], {
        env: { ...process.env, KIMI_CODE_HOME: home }, encoding: 'utf8', timeout: 20_000,
      });
      const out = r.stdout;
      if (mode === 'manual') {
        assert.ok(out.includes('PASS  补丁版本：4.0.1.1') || out.includes('PASS 补丁版本：4.0.1.1'), out.slice(0, 600));
        assert.ok(!out.includes('补丁无版本标记'), '有 VERSION 的手动安装不得误报无版本标记');
      } else if (mode === 'consistent') {
        assert.ok(out.split('\n').some((l) => l.startsWith('PASS') && l.includes('面板') && l.includes('一致')), out);
        assert.ok(out.split('\n').some((l) => l.startsWith('PASS') && l.includes('技能') && l.includes('一致')), out);
      } else if (mode === 'missing-adapter') {
        assert.ok(out.split('\n').some((l) => l.startsWith('FAIL') && l.includes('适配器')), '缺适配器必须 FAIL：\n' + out);
      } else {
        assert.ok(out.split('\n').some((l) => l.startsWith('FAIL') && l.includes('技能') && l.includes('不一致')), '技能版本不一致必须 FAIL：\n' + out);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('终审R2-1：不禁用真实 spawn 时，disable 后 enable 与 uninstall 后手动重装都会立即拉起存活 watcher（测试尾自动清理）', async (t) => {
  const watchers = new Set();
  let home = '';
  t.after(async () => {
    for (const pid of watchers) { try { process.kill(pid, 'SIGKILL'); } catch { /* 已退出 */ } }
    const me = process.pid;
    for (const line of execFileSync('ps', ['-eo', 'pid,args'], { encoding: 'utf8' }).split('\n')) {
      const parts = line.trim().split(/\s+/);
      const pid = Number(parts[0]);
      if (!pid || pid === me || pid === process.ppid) continue;
      if (parts[2]?.endsWith('/accounts.mjs') && parts[3] === 'watch' && home && line.includes(`--home ${home}`)) {
        watchers.add(pid);
        try { process.kill(pid, 'SIGKILL'); } catch { /* 已退出 */ }
      }
    }
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const alive = [...watchers].filter((pid) => {
        try { process.kill(pid, 0); return true; } catch { return false; }
      });
      if (!alive.length) break;
      await new Promise((r) => setTimeout(r, 50));
    }
  });
  const dir = tmp(t, 'kcm-real-watcher-cycle-');
  home = path.join(dir, 'home');
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  // 写一个以当前测试进程为存活 pid 的假客户端实例，watcher 每轮探针打本机不可达端口快速失败但存活判断为真
  const instDir = path.join(home, 'server', 'instances');
  fs.mkdirSync(instDir, { recursive: true });
  fs.writeFileSync(path.join(instDir, 'inst.json'), JSON.stringify({ pid: process.pid, port: 1, heartbeat_at: Date.now() }));
  fs.writeFileSync(path.join(home, 'server.token'), 'dummy-token');

  const pkg = path.join(dir, 'pkg');
  await stagePanel({ root: ROOT, destination: pkg });
  const { app } = makeClient(dir);
  const lockFile = path.join(home, 'kcm', 'quota-watch.lock');
  const recordWatcher = () => {
    try {
      const pid = JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid;
      if (pid > 0 && pid !== process.pid) watchers.add(pid);
    } catch { /* 尚未写入 */ }
  };

  const env = { ...process.env, KIMI_CODE_HOME: home }; // 故意不设 KCM_DISABLE_WATCHER_SPAWN，走真实拉起
  const adapter = path.join(pkg, 'adapter.mjs');

  // 预置暂停与 tombstone 模拟 disable 状态
  execFileSync(process.execPath, [adapter, 'install', '--app', app], { env: { ...env, KCM_DISABLE_WATCHER_SPAWN: '1' }, stdio: 'pipe' });
  execFileSync(process.execPath, [adapter, 'disable', '--app', app], { env: { ...env, KCM_DISABLE_WATCHER_SPAWN: '1' }, stdio: 'pipe' });
  fs.rmSync(lockFile, { force: true });

  // 1) enable（真实 spawn）：首刷时就应无暂停标记，安装完成后 lock 已生成且 pid 存活
  execFileSync(process.execPath, [adapter, 'enable', '--app', app], { env, stdio: 'pipe' });
  assert.ok(fs.existsSync(lockFile), 'enable 完成后 watcher lock 应已生成（首刷即拉起）');
  recordWatcher();
  const wp1 = JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid;
  process.kill(wp1, 0);
  assert.ok(!fs.existsSync(path.join(home, 'kcm', 'automation-paused')));
  assert.ok(!fs.existsSync(path.join(home, 'kcm', 'redeploy-disabled')));

  // 2) uninstall 后手动 install（真实 spawn）
  execFileSync(process.execPath, [adapter, 'uninstall', '--yes', '--app', app], { env: { ...env, KCM_DISABLE_WATCHER_SPAWN: '1' }, stdio: 'pipe' });
  fs.rmSync(lockFile, { force: true });
  execFileSync(process.execPath, [path.join(pkg, 'install.mjs'), '--app', app], { env, stdio: 'pipe' });
  assert.ok(fs.existsSync(lockFile), '手动重装完成后 watcher lock 应已生成');
  recordWatcher();
  const wp2 = JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid;
  process.kill(wp2, 0);
});

test('终审R2-2：uninstall 清理异常时不删页面/载荷且失败传播、登记不变、tombstone 先行，redeploy.lock 由锁主释放不被删', async (t) => {
  const dir = tmp(t, 'kcm-uninstall-strict-');
  const home = path.join(dir, 'home');
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  await buildLocalMetaAndZips(dir, home);
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'src'), path.join(repo, 'src'), 'dir');
  fs.cpSync(path.join(ROOT, 'skill'), path.join(repo, 'skill'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(repo, 'node_modules'), 'dir');
  const ctl = path.join(repo, 'skill', 'scripts', 'kcmctl.mjs');
  const { app, dist, index } = makeClient(dir);
  const env = { ...process.env, KIMI_CODE_HOME: home, HOME: home, KCM_DISABLE_WATCHER_SPAWN: '1' };
  delete env.KCM_REGISTRY_FILE;

  execFileSync(process.execPath, [ctl, 'install', 'panel', '--app', app, '--json'], { env, stdio: 'pipe' });
  // 让 removeHooks 抛 EISDIR
  const cfgPath = path.join(home, 'config.toml');
  fs.rmSync(cfgPath, { force: true });
  fs.mkdirSync(cfgPath);

  const r = spawnSync(process.execPath, [ctl, 'uninstall', 'panel', '--app', app, '--json'], { env, encoding: 'utf8', timeout: 20_000 });
  assert.notEqual(r.status, 0, 'uninstall 清理失败必须非零退出');
  const inst = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'installed.json'), 'utf8'));
  assert.ok(inst.components.panel, '失败后 installed.json 不删除登记');
  assert.ok(fs.existsSync(path.join(home, 'kcm', 'redeploy-disabled')), 'tombstone 在破坏性步骤前已写入防自动装回');
  assert.ok(fs.existsSync(path.join(dist, 'kcm')), '运行时清理失败时载荷目录不被删');
  assert.ok(fs.readFileSync(index, 'utf8').includes('/kcm/loader.js'), '运行时清理失败时页面不被改');

  // 源码守卫：removeRedeployTool 不再删除 redeploy.lock 目录
  const src = fs.readFileSync(path.join(ROOT, 'src', 'panel-app', 'patch', 'install.mjs'), 'utf8');
  const m = src.match(/function removeRedeployTool[\s\S]*?\n\}/);
  assert.ok(m && !m[0].includes("'redeploy.lock'"), 'removeRedeployTool 不得删除当前进程持有的 redeploy.lock');

  // 恢复正常 config.toml 后成功卸载：退出时锁目录由锁主释放
  fs.rmSync(cfgPath, { recursive: true, force: true });
  fs.writeFileSync(cfgPath, '');
  const r2 = spawnSync(process.execPath, [ctl, 'uninstall', 'panel', '--app', app, '--json'], { env, encoding: 'utf8', timeout: 20_000 });
  assert.equal(r2.status, 0, `修复后 uninstall 应成功：${r2.stderr}`);
  assert.ok(!fs.existsSync(path.join(home, 'kcm', 'redeploy.lock')), '进程退出后 redeploy.lock 已正常释放清理');
});
