import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const PID_GRACE_MS = 5000;

function readPid(lockDir) {
  try {
    const pid = Number(fs.readFileSync(path.join(lockDir, 'pid'), 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : 0;
  } catch {
    return 0;
  }
}

function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

function safeKill(child) {
  try {
    if (child && Number.isInteger(child.pid) && child.pid > 0) child.kill('SIGKILL');
  } catch { /* 忽略 */ }
}

function sleep(ms) {
  const buffer = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buffer), 0, 0, ms);
}

function acquireDirLockLegacy(lockDir, { now = () => Date.now(), waitMs = 0, pidGraceMs = PID_GRACE_MS } = {}) {
  fs.mkdirSync(path.dirname(lockDir), { recursive: true });
  const started = now();
  while (true) {
    try {
      fs.mkdirSync(lockDir);
      fs.writeFileSync(path.join(lockDir, 'pid'), String(process.pid));
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (readPid(lockDir) === process.pid) fs.rmSync(lockDir, { recursive: true, force: true });
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = readPid(lockDir);
      let age = 0;
      try { age = Math.max(0, now() - fs.statSync(lockDir).mtimeMs); } catch { age = 0; }
      const held = pid ? alive(pid) : age < pidGraceMs;
      if (!held) {
        const staleDir = `${lockDir}.stale-${process.pid}-${Math.random().toString(16).slice(2)}`;
        try {
          fs.renameSync(lockDir, staleDir);
          fs.rmSync(staleDir, { recursive: true, force: true });
        } catch { /* 已被其他进程抢走或清理 */ }
        continue;
      }
      if (now() - started >= waitMs) return null;
      sleep(Math.min(50, Math.max(1, waitMs)));
    }
  }
}

// POSIX 内核 flock 持锁子进程：内核负责互斥并在持有进程死亡时放锁，消除陈旧目录 rename 接管的 TOCTOU。
// 释放与心跳均走文件系统（不依赖 Node libuv 事件循环，兼容同步 Atomics.wait 调用场景）；
// legacy lockDir 目录外壳与 pid 文件在 flock 内维护，跨语言与 Python fcntl.flock 互认，锁文件本身永不删除。
const LOCK_HELPER_PY = [
  'import os, sys, fcntl, time, shutil',
  'lock_dir, flock_file, owner_pid_s, wait_ms_s, grace_ms_s, ready_file, fail_file, stop_file, done_file = sys.argv[1:10]',
  'owner_pid = int(owner_pid_s); wait_ms = int(wait_ms_s); grace_ms = int(grace_ms_s)',
  'os.makedirs(os.path.dirname(flock_file), exist_ok=True)',
  'fd = os.open(flock_file, os.O_CREAT | os.O_RDWR, 0o600)',
  'def write_marker(p):',
  '    t = p + ".tmp"',
  '    with open(t, "w", encoding="utf-8") as f: f.write("1")',
  '    os.replace(t, p)',
  'def pid_alive(p):',
  '    if p <= 0: return False',
  '    try: os.kill(p, 0); return True',
  '    except ProcessLookupError: return False',
  '    except PermissionError: return True',
  '    except OSError: return False',
  'def clean_markers():',
  '    for m in (ready_file, fail_file, stop_file):',
  '        try: os.unlink(m)',
  '        except Exception: pass',
  'deadline = time.monotonic() + max(0, wait_ms) / 1000.0',
  'got = False',
  'while True:',
  '    if os.path.exists(stop_file): clean_markers(); os._exit(4)',
  '    try:',
  '        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)',
  '        got = True; break',
  '    except OSError:',
  '        if time.monotonic() >= deadline: break',
  '        time.sleep(min(0.05, max(0.001, deadline - time.monotonic())))',
  'if not got:',
  '    write_marker(fail_file); os._exit(3)',
  'try:',
  '    st = os.stat(lock_dir)',
  '    pid = 0',
  '    try: pid = int(open(os.path.join(lock_dir, "pid")).read().strip())',
  '    except Exception: pid = 0',
  '    age_ms = (time.time() - st.st_mtime) * 1000.0',
  '    held = pid_alive(pid) if pid else age_ms < grace_ms',
  '    if held:',
  '        fcntl.flock(fd, fcntl.LOCK_UN); write_marker(fail_file); os._exit(3)',
  '    shutil.rmtree(lock_dir, ignore_errors=True)',
  'except FileNotFoundError:',
  '    pass',
  'os.makedirs(lock_dir, exist_ok=True)',
  'with open(os.path.join(lock_dir, "pid"), "w", encoding="utf-8") as f: f.write(str(owner_pid))',
  'write_marker(ready_file)',
  'try:',
  '    while True:',
  '        if os.path.exists(stop_file): break',
  '        if not pid_alive(owner_pid): break',
  '        time.sleep(0.03)',
  'finally:',
  '    try:',
  '        pfile = os.path.join(lock_dir, "pid")',
  '        if int(open(pfile).read().strip() or "0") == owner_pid: shutil.rmtree(lock_dir, ignore_errors=True)',
  '    except Exception: pass',
  '    try: fcntl.flock(fd, fcntl.LOCK_UN)',
  '    except Exception: pass',
  '    write_marker(done_file)',
  '    clean_markers()',
  'os._exit(0)',
].join('\n');

function sweepOrphanMarkers(flockFile) {
  const dir = path.dirname(flockFile);
  const prefix = `${path.basename(flockFile)}.`;
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(ready|fail|stop|done)-(\\d+)-[0-9a-f]{16}(\\.tmp)?$`);
  let entries;
  try { entries = fs.readdirSync(dir); } catch { return; }
  for (const name of entries) {
    const match = name.match(pattern);
    if (!match) continue;
    const pid = Number(match[2]);
    if (pid === process.pid || !pid) continue;
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error?.code === 'ESRCH') {
        try { fs.rmSync(path.join(dir, name), { force: true }); } catch { /* 忽略 */ }
      }
    }
  }
}

export function acquireInstallLock(lockDir, { now = () => Date.now(), staleMs = 240_000, waitMs = 0, pidGraceMs = PID_GRACE_MS } = {}) {
  void staleMs;
  if (process.platform === 'win32') return acquireDirLockLegacy(lockDir, { now, waitMs, pidGraceMs });

  const flockFile = `${lockDir}.flock`;
  sweepOrphanMarkers(flockFile);
  const suffix = crypto.randomBytes(8).toString('hex');
  const readyFile = `${flockFile}.ready-${process.pid}-${suffix}`;
  const failFile = `${flockFile}.fail-${process.pid}-${suffix}`;
  const stopFile = `${flockFile}.stop-${process.pid}-${suffix}`;
  const doneFile = `${flockFile}.done-${process.pid}-${suffix}`;
  const cleanupMarkers = () => {
    for (const f of [readyFile, failFile, stopFile, doneFile]) {
      try { fs.rmSync(f, { force: true }); } catch { /* 忽略 */ }
    }
  };

  let child;
  try {
    child = spawn(process.env.KCM_PYTHON || 'python3', [
      '-u', '-c', LOCK_HELPER_PY, lockDir, flockFile, String(process.pid), String(Math.max(0, waitMs)), String(pidGraceMs), readyFile, failFile, stopFile, doneFile
    ], { stdio: 'ignore' });
  } catch {
    cleanupMarkers();
    return acquireDirLockLegacy(lockDir, { now, waitMs, pidGraceMs });
  }
  child.on('error', () => { /* 防止 ENOENT 等异步 error 事件在回退后成为未处理异常 */ });
  if (!child || !child.pid) {
    safeKill(child);
    cleanupMarkers();
    return acquireDirLockLegacy(lockDir, { now, waitMs, pidGraceMs });
  }

  const hardDeadline = Date.now() + Math.max(0, waitMs) + 10_000;
  while (Date.now() < hardDeadline) {
    if (fs.existsSync(readyFile)) {
      try { fs.rmSync(readyFile, { force: true }); } catch { /* 忽略 */ }
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        process.removeListener('exit', onExit);
        try { fs.writeFileSync(stopFile, '1'); } catch { /* 忽略 */ }
        const end = Date.now() + 3000;
        while (Date.now() < end && fs.existsSync(lockDir)) sleep(5);
        if (fs.existsSync(lockDir)) safeKill(child);
        // 等子进程写完已释放 flock 的 done 标记，确保下一进程获取时 flock 已解锁
        const doneEnd = Date.now() + 3000;
        while (Date.now() < doneEnd && !fs.existsSync(doneFile)) sleep(3);
        cleanupMarkers();
        sweepOrphanMarkers(flockFile);
      };
      const onExit = () => { release(); };
      process.on('exit', onExit);
      return release;
    }
    if (fs.existsSync(failFile)) {
      safeKill(child);
      cleanupMarkers();
      return null;
    }
    sleep(5);
  }
  try { fs.writeFileSync(stopFile, '1'); } catch { /* 忽略 */ }
  safeKill(child);
  cleanupMarkers();
  return null;
}
