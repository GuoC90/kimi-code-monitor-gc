import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { payloadHash } from '../src/panel-app/patch/install.mjs';
import { runRedeploy, isPatchHealthy, RETRY_MS } from '../src/panel-app/patch/redeploy.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REDEPLOY_SH = path.join(ROOT, 'src/panel-app/patch/redeploy.sh');

function fixture(t, version = '1.1.4') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-redeploy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  const appRoot = path.join(root, 'app');
  const dist = path.join(appRoot, 'Contents', 'Resources', 'desktop-dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.mkdirSync(path.join(appRoot, 'Contents'), { recursive: true });
  const plist = path.join(appRoot, 'Contents', 'Info.plist');
  const writeVersion = (value) => fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${value}</string></dict></plist>`);
  writeVersion(version);
  return { root, home, appRoot, dist, plist, writeVersion };
}

function makePatch(dist) {
  const kcm = path.join(dist, 'kcm');
  fs.rmSync(kcm, { recursive: true, force: true });
  fs.mkdirSync(kcm, { recursive: true });
  for (const name of ['loader.js', 'panel-app.js', 'content.css']) {
    fs.writeFileSync(path.join(kcm, name), `/* ${name} */\n`);
  }
  fs.writeFileSync(path.join(kcm, 'VERSION'), 'test\n');
  const tag = `<script src="/kcm/loader.js?v=${payloadHash(kcm)}"></script>`;
  fs.writeFileSync(path.join(dist, 'index.html'), `<html><head>${tag}</head><body></body></html>`);
}

function statePath(home) {
  return path.join(home, 'kcm', 'redeploy-state.json');
}

function run(home, appRoot, options = {}) {
  return runRedeploy({
    home,
    appRoot,
    platform: 'darwin',
    settle: async () => {},
    install: () => { throw new Error('测试必须显式注入 install'); },
    reload: () => {},
    notify: () => {},
    ...options
  });
}

test('健康且无基线：只建立基线，不安装也不重载', async (t) => {
  const { home, appRoot, dist } = fixture(t);
  makePatch(dist);
  let installs = 0;
  let reloads = 0;
  const result = await run(home, appRoot, {
    install: () => { installs += 1; },
    reload: () => { reloads += 1; }
  });
  assert.equal(result.status, 'baseline');
  assert.equal(installs, 0);
  assert.equal(reloads, 0);
  assert.equal(fs.readFileSync(path.join(home, 'kcm', 'redeploy-version'), 'utf8').trim(), '1.1.4');
  assert.equal(isPatchHealthy(dist), true);
});

test('健康且版本一致：稳态不安装、不写诊断状态', async (t) => {
  const { home, appRoot, dist } = fixture(t);
  makePatch(dist);
  fs.writeFileSync(path.join(home, 'kcm', 'redeploy-version'), '1.1.4\n');
  let installs = 0;
  const result = await run(home, appRoot, { install: () => { installs += 1; } });
  assert.equal(result.status, 'healthy');
  assert.equal(installs, 0);
  assert.equal(fs.existsSync(statePath(home)), false);
});

test('版本变化：安装并重载各一次，随后进入健康稳态', async (t) => {
  const { home, appRoot, dist } = fixture(t);
  makePatch(dist);
  fs.writeFileSync(path.join(home, 'kcm', 'redeploy-version'), '1.1.3\n');
  let installs = 0;
  let reloads = 0;
  const options = {
    install: () => { installs += 1; },
    reload: () => { reloads += 1; }
  };
  const first = await run(home, appRoot, options);
  assert.equal(first.status, 'reloaded');
  const second = await run(home, appRoot, options);
  assert.equal(second.status, 'healthy');
  assert.equal(installs, 1);
  assert.equal(reloads, 1);
  assert.equal(fs.readFileSync(path.join(home, 'kcm', 'redeploy-version'), 'utf8').trim(), '1.1.4');
});

test('同版本补丁缺失：自动修复后才重载', async (t) => {
  const { home, appRoot, dist } = fixture(t);
  fs.writeFileSync(path.join(home, 'kcm', 'redeploy-version'), '1.1.4\n');
  let installs = 0;
  const result = await run(home, appRoot, {
    install: () => { installs += 1; makePatch(dist); },
    reload: () => {}
  });
  assert.equal(result.status, 'reloaded');
  assert.equal(installs, 1);
  assert.equal(isPatchHealthy(dist), true);
});

test('版本不可读：跳过且不写基线、不安装', async (t) => {
  const { home, appRoot, dist, writeVersion } = fixture(t);
  makePatch(dist);
  writeVersion('?');
  let installs = 0;
  const result = await run(home, appRoot, { install: () => { installs += 1; } });
  assert.equal(result.status, 'skip-version');
  assert.equal(installs, 0);
  assert.equal(fs.existsSync(path.join(home, 'kcm', 'redeploy-version')), false);
});

test('安装尝试开始即写退避；失败与进行中都不形成重试风暴', async (t) => {
  const { home, appRoot, dist } = fixture(t);
  makePatch(dist);
  fs.writeFileSync(path.join(home, 'kcm', 'redeploy-version'), '1.1.3\n');
  const now = Date.now();
  let installs = 0;
  let attemptState;
  const options = {
    now: () => now,
    install: () => {
      installs += 1;
      attemptState = JSON.parse(fs.readFileSync(statePath(home), 'utf8'));
      assert.ok(Number(fs.readFileSync(path.join(home, 'kcm', 'redeploy-retry-after'), 'utf8')) > now);
      throw new Error('install boom');
    }
  };
  const failed = await run(home, appRoot, options);
  assert.equal(failed.status, 'install-failed');
  assert.equal(attemptState.lastInstallError, 'running');
  const retry = await run(home, appRoot, options);
  assert.equal(retry.status, 'backoff');
  assert.equal(installs, 1);
  const state = JSON.parse(fs.readFileSync(statePath(home), 'utf8'));
  assert.match(state.lastInstallError, /install boom/);
});

test('活跃锁阻止并发安装，死锁可以恢复', async (t) => {
  const { home, appRoot, dist } = fixture(t);
  makePatch(dist);
  fs.writeFileSync(path.join(home, 'kcm', 'redeploy-version'), '1.1.3\n');
  const lock = path.join(home, 'kcm', 'redeploy.lock');
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'pid'), String(process.pid));
  let installs = 0;
  const options = { install: () => { installs += 1; makePatch(dist); } };
  const locked = await run(home, appRoot, options);
  assert.equal(locked.status, 'locked');
  assert.equal(installs, 0);

  fs.rmSync(lock, { recursive: true, force: true });
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'pid'), '999999');
  const recovered = await run(home, appRoot, options);
  assert.equal(recovered.status, 'reloaded');
  assert.equal(installs, 1);
});

test('重载失败：保留成功基线，不重装也不循环刷新', async (t) => {
  const { home, appRoot, dist } = fixture(t);
  makePatch(dist);
  fs.writeFileSync(path.join(home, 'kcm', 'redeploy-version'), '1.1.3\n');
  let installs = 0;
  let reloads = 0;
  const options = {
    install: () => { installs += 1; },
    reload: () => { reloads += 1; throw new Error('reload denied'); }
  };
  const failed = await run(home, appRoot, options);
  assert.equal(failed.status, 'reload-failed');
  const second = await run(home, appRoot, options);
  assert.equal(second.status, 'healthy');
  assert.equal(installs, 1);
  assert.equal(reloads, 1);
  const state = JSON.parse(fs.readFileSync(statePath(home), 'utf8'));
  assert.match(state.lastReloadError, /reload denied/);
});

test('shell 快路径：健康与退避期零 Node，版本变化才调用运行时', (t) => {
  if (process.platform === 'win32') {
    t.skip('shell 快路径仅面向 macOS');
    return;
  }
  const { root, home, dist } = fixture(t);
  const kcmHome = path.join(home, 'kcm');
  fs.mkdirSync(path.join(kcmHome, 'desktop-patch'), { recursive: true });
  fs.writeFileSync(path.join(kcmHome, 'desktop-patch', 'redeploy.mjs'), '// fixture\n');
  makePatch(dist);
  fs.writeFileSync(path.join(kcmHome, 'redeploy-version'), '1.1.4\n');
  const marker = path.join(root, 'node-called');
  const runtime = path.join(root, 'runtime.sh');
  fs.writeFileSync(runtime, '#!/bin/bash\nprintf called > "$MARKER"\n');
  fs.chmodSync(runtime, 0o755);
  const env = {
    ...process.env,
    KCM_DIR: kcmHome,
    KCM_DESKTOP_DIST: dist,
    KCM_CLIENT_VERSION: '1.1.4',
    KCM_RUNTIME_EXE: runtime,
    MARKER: marker
  };
  execFileSync('bash', [REDEPLOY_SH], { env });
  assert.equal(fs.existsSync(marker), false, '健康稳态不得启动 Node');

  fs.rmSync(path.join(dist, 'index.html'));
  fs.writeFileSync(path.join(kcmHome, 'redeploy-retry-after'), String(Date.now() + 60_000));
  execFileSync('bash', [REDEPLOY_SH], { env });
  assert.equal(fs.existsSync(marker), false, '退避期不得启动 Node');

  fs.rmSync(path.join(kcmHome, 'redeploy-retry-after'));
  execFileSync('bash', [REDEPLOY_SH], { env });
  assert.equal(fs.existsSync(marker), true, '补丁异常时应进入 Node 巡检');

  makePatch(dist);
  fs.rmSync(path.join(dist, 'kcm', 'content.css'));
  fs.rmSync(marker);
  execFileSync('bash', [REDEPLOY_SH], { env });
  assert.equal(fs.existsSync(marker), true, 'content.css 缺失也必须进入 Node 巡检');

  makePatch(dist);
  fs.rmSync(marker);
  fs.writeFileSync(path.join(kcmHome, 'redeploy-disabled'), '');
  execFileSync('bash', [REDEPLOY_SH], { env });
  assert.equal(fs.existsSync(marker), false, '卸载 tombstone 应阻止 shell 启动 Node');
});

test('版本字符串带空白：建立基线后保持稳态，不重复安装', async (t) => {
  const { home, appRoot, dist, writeVersion } = fixture(t);
  makePatch(dist);
  writeVersion('\n 1.1.4 \n');
  let installs = 0;
  const options = { install: () => { installs += 1; } };
  assert.equal((await run(home, appRoot, options)).status, 'baseline');
  assert.equal((await run(home, appRoot, options)).status, 'healthy');
  assert.equal(installs, 0);
});

test('刚创建但尚无 pid 的锁目录视为持有，不得抢锁', async (t) => {
  const { home, appRoot, dist } = fixture(t);
  makePatch(dist);
  fs.writeFileSync(path.join(home, 'kcm', 'redeploy-version'), '1.1.3\n');
  fs.mkdirSync(path.join(home, 'kcm', 'redeploy.lock'));
  let installs = 0;
  const result = await run(home, appRoot, { install: () => { installs += 1; } });
  assert.equal(result.status, 'locked');
  assert.equal(installs, 0);
});

test('并发巡检：只安装并重载一次', async (t) => {
  const { home, appRoot, dist } = fixture(t);
  makePatch(dist);
  fs.writeFileSync(path.join(home, 'kcm', 'redeploy-version'), '1.1.3\n');
  let installs = 0;
  let reloads = 0;
  const options = {
    settle: () => new Promise((resolve) => setTimeout(resolve, 25)),
    install: async () => { installs += 1; await new Promise((resolve) => setTimeout(resolve, 10)); },
    reload: () => { reloads += 1; }
  };
  await Promise.all([run(home, appRoot, options), run(home, appRoot, options)]);
  assert.equal(installs, 1);
  assert.equal(reloads, 1);
});

test('卸载 tombstone：启动、安装准备与安装结束都禁止自动恢复', async (t) => {
  const { home, appRoot, dist } = fixture(t);
  makePatch(dist);
  fs.writeFileSync(path.join(home, 'kcm', 'redeploy-version'), '1.1.3\n');
  const disabled = path.join(home, 'kcm', 'redeploy-disabled');
  fs.writeFileSync(disabled, '');
  let installs = 0;
  let reloads = 0;
  const options = { install: () => { installs += 1; }, reload: () => { reloads += 1; } };
  assert.equal((await run(home, appRoot, options)).status, 'disabled');

  fs.rmSync(disabled);
  assert.equal((await run(home, appRoot, {
    ...options,
    settle: async () => { fs.writeFileSync(disabled, ''); }
  })).status, 'disabled');
  assert.equal(installs, 0);

  fs.rmSync(disabled);
  fs.rmSync(path.join(home, 'kcm', 'redeploy-retry-after'));
  assert.equal((await run(home, appRoot, {
    ...options,
    install: () => { installs += 1; fs.writeFileSync(disabled, ''); }
  })).status, 'disabled');
  assert.equal(installs, 1);
  assert.equal(reloads, 0);
});

test('shell 使用持久化 app 路径定位客户端与运行时', (t) => {
  if (process.platform !== 'darwin') {
    t.skip('defaults 路径仅 macOS 可用');
    return;
  }
  const { root, home, appRoot, dist } = fixture(t);
  const kcmHome = path.join(home, 'kcm');
  fs.mkdirSync(path.join(kcmHome, 'desktop-patch'), { recursive: true });
  fs.writeFileSync(path.join(kcmHome, 'desktop-patch', 'redeploy.mjs'), '// fixture\n');
  fs.writeFileSync(path.join(kcmHome, 'redeploy-app'), `${appRoot}\n`);
  fs.writeFileSync(path.join(kcmHome, 'redeploy-version'), '1.1.3\n');
  makePatch(dist);
  const marker = path.join(root, 'node-called');
  const runtime = path.join(root, 'runtime.sh');
  fs.writeFileSync(runtime, '#!/bin/bash\nprintf called > "$MARKER"\n');
  fs.chmodSync(runtime, 0o755);
  execFileSync('bash', [REDEPLOY_SH], {
    env: { ...process.env, KCM_DIR: kcmHome, KCM_RUNTIME_EXE: runtime, MARKER: marker }
  });
  assert.equal(fs.existsSync(marker), true);
});
