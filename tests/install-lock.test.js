import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireInstallLock } from '../src/panel-app/patch/install-lock.mjs';
import { writeFileAtomic } from '../src/panel-app/patch/atomic-write.mjs';

test('install-lock：存活 PID 的长持锁不被目录年龄强删，死 PID 锁可原子接管', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-lock-'));
  const lockDir = path.join(dir, 'redeploy.lock');
  try {
    const release = acquireInstallLock(lockDir, { waitMs: 0 });
    assert.equal(typeof release, 'function');
    const past = new Date(Date.now() - 600_000);
    fs.utimesSync(lockDir, past, past);
    const contender = acquireInstallLock(lockDir, { waitMs: 0 });
    assert.equal(contender, null, '存活 PID 超过 staleMs 仍视为持有');
    release();

    fs.mkdirSync(lockDir);
    fs.writeFileSync(path.join(lockDir, 'pid'), '99999999');
    const takeover = acquireInstallLock(lockDir, { waitMs: 0 });
    assert.equal(typeof takeover, 'function', '死 PID 陈旧锁可接管');
    takeover();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('atomic-write：mode 选项让敏感文件从暂存起就是 0600（不出现 0644 窗口）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-atomic-'));
  const file = path.join(dir, 'accounts.json');
  try {
    writeFileAtomic(file, '{"a":1}', { mode: 0o600 });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    writeFileAtomic(file, '{"a":2}');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, '未传 mode 原子替换也不改已有文件权限');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('kcmctl 跨进程锁：活 PID 永不按年龄被抢，死 PID 锁可接管', async () => {
  const { acquireKcmctlLock } = await import('../skill/scripts/kcmctl.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-kcmctl-lock-'));
  const prevHome = process.env.KIMI_CODE_HOME;
  process.env.KIMI_CODE_HOME = home;
  try {
    const release = acquireKcmctlLock();
    const lockDir = path.join(home, 'kcm', 'kcmctl.lock');
    const ancient = new Date(Date.now() - 24 * 3600 * 1000);
    fs.utimesSync(lockDir, ancient, ancient);
    assert.throws(() => acquireKcmctlLock({ waitMs: 0 }), /占用/, '活 PID 持锁即使很旧也不得被抢占');
    release();
    fs.mkdirSync(lockDir);
    fs.writeFileSync(path.join(lockDir, 'pid'), '99999999');
    const takeover = acquireKcmctlLock({ waitMs: 0 });
    assert.equal(typeof takeover, 'function', '死 PID 锁可接管');
    takeover();
  } finally {
    if (prevHome === undefined) delete process.env.KIMI_CODE_HOME;
    else process.env.KIMI_CODE_HOME = prevHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('install-lock：持锁进程被 SIGKILL 硬杀未调 release 时，下次加锁自动回收孤儿 flock 标记', async () => {
  const { spawnSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-lock-orphan-'));
  const lockDir = path.join(dir, 'redeploy.lock');
  try {
    const script = `import { acquireInstallLock } from ${JSON.stringify(new URL('../src/panel-app/patch/install-lock.mjs', import.meta.url).href)};` +
      `const release = acquireInstallLock(${JSON.stringify(lockDir)}, { waitMs: 2000 });` +
      `if (!release) process.exit(2);` +
      `process.kill(process.pid, 'SIGKILL');`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 15_000 });
    assert.equal(child.signal, 'SIGKILL', `子进程应被 SIGKILL 杀死：status=${child.status} signal=${child.signal} stderr=${child.stderr}`);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const files = fs.readdirSync(dir).filter((f) => f.startsWith('redeploy.lock.flock.'));
      if (files.some((f) => f.includes('.done-'))) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const release = acquireInstallLock(lockDir, { waitMs: 2000 });
    assert.equal(typeof release, 'function');
    release();
    const leftover = fs.readdirSync(dir).filter((f) => /\.flock\.(done|ready|fail|stop)-/.test(f));
    assert.deepEqual(leftover, [], `猝死进程遗留的孤儿锁标记应被清扫，实际残留：${leftover.join(', ')}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('install.mjs 锁内业务失败先释放锁再退出非零码，不遗留孤儿 flock 标记', async () => {
  const { spawnSync } = await import('node:child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-install-fail-home-'));
  const appRoot = path.join(home, 'Fake.app');
  try {
    const dist = path.join(appRoot, 'Contents', 'Resources', 'desktop-dist');
    fs.mkdirSync(path.join(dist, 'index.html'), { recursive: true });
    const scriptPath = path.resolve('src/panel-app/patch/install.mjs');
    const res = spawnSync(process.execPath, [scriptPath, '--app', appRoot], {
      encoding: 'utf8',
      timeout: 30_000,
      env: { ...process.env, KIMI_CODE_HOME: home }
    });
    assert.equal(res.status, 1, `预期业务失败退出码 1，实际：status=${res.status} stderr=${res.stderr}`);
    await new Promise((r) => setTimeout(r, 500));
    const kcmDir = path.join(home, 'kcm');
    const leftover = fs.readdirSync(kcmDir).filter((f) => /\.flock\.(done|ready|fail|stop)-/.test(f));
    assert.deepEqual(leftover, [], `install.mjs 失败退出不应泄漏孤儿锁标记：${leftover.join(', ')}`);
    assert.equal(fs.existsSync(path.join(kcmDir, 'redeploy.lock')), false, '锁目录应已释放');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
