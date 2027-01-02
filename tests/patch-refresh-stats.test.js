import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { REFRESH_INTERVAL_MS, refreshStats } from '../src/panel-app/patch/refresh-stats.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REFRESH_MJS = path.join(ROOT, 'src', 'panel-app', 'patch', 'refresh-stats.mjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-refresh-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const sessions = path.join(home, 'sessions');
  const appRoot = path.join(root, 'app');
  const dist = process.platform === 'win32'
    ? path.join(appRoot, 'resources', 'desktop-dist')
    : path.join(appRoot, 'Contents', 'Resources', 'desktop-dist');
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  fs.mkdirSync(path.join(dist, 'kcm'), { recursive: true });
  fs.writeFileSync(path.join(home, 'kcm', 'redeploy-app'), `${appRoot}\n`);
  return { root, home, sessions, appRoot, dist, out: path.join(dist, 'kcm', 'usage-daily.js') };
}

function usageLine(model, time, output) {
  return `${JSON.stringify({
    type: 'usage.record',
    model,
    usage: { inputOther: output * 10, inputCacheRead: 0, inputCacheCreation: 0, output },
    usageScope: 'turn',
    time
  })}\n`;
}

function appendRecord(sessions, sessionId, model, time, output) {
  const dir = path.join(sessions, 'ws_test', sessionId, 'agents', 'main');
  fs.mkdirSync(dir, { recursive: true });
  const wire = path.join(dir, 'wire.jsonl');
  fs.appendFileSync(wire, usageLine(model, time, output));
  return wire;
}

function readUsageDaily(file) {
  const window = {};
  new Function('window', fs.readFileSync(file, 'utf8'))(window);
  return window.__kcmUsageDaily;
}

function run(files, options = {}) {
  return refreshStats({
    home: files.home,
    sessions: files.sessions,
    out: files.out,
    ...options
  });
}

test('旧快照后追加 DeepSeek 与 Kimi：冷却跳过，到期全量重扫三个模型与新会话', (t) => {
  const files = fixture(t);
  const oldTime = Date.now() - 2 * 86_400_000;
  appendRecord(files.sessions, 'session_deepseek', 'deepseek/deepseek-chat', oldTime, 10);
  appendRecord(files.sessions, 'session_kimi', 'kimi-code/k3', oldTime + 1000, 20);
  appendRecord(files.sessions, 'session_third', 'third/model', oldTime + 2000, 30);
  let now = Date.now();

  const first = run(files, { now: () => now });
  assert.equal(first.status, 'refreshed');
  assert.equal(first.recordCount, 3);
  const initial = readUsageDaily(files.out);
  assert.equal(initial.sessions.session_deepseek.agents.main.models['deepseek/deepseek-chat'].output, 10);
  assert.equal(initial.sessions.session_kimi.agents.main.models['kimi-code/k3'].output, 20);
  assert.equal(initial.sessions.session_third.agents.main.models['third/model'].output, 30);

  appendRecord(files.sessions, 'session_deepseek', 'deepseek/deepseek-chat', Date.now(), 11);
  appendRecord(files.sessions, 'session_recent', 'kimi-code/k3', Date.now(), 21);
  const beforeCooldown = fs.readFileSync(files.out, 'utf8');
  now += 1000;
  assert.equal(run(files, { now: () => now }).status, 'cooldown');
  assert.equal(fs.readFileSync(files.out, 'utf8'), beforeCooldown, '冷却内不得重写旧快照');

  now += REFRESH_INTERVAL_MS;
  const second = run(files, { now: () => now });
  assert.equal(second.status, 'refreshed');
  assert.equal(second.recordCount, 5);
  const updated = readUsageDaily(files.out);
  assert.equal(updated.sessions.session_deepseek.agents.main.models['deepseek/deepseek-chat'].output, 21);
  assert.equal(updated.sessions.session_recent.agents.main.models['kimi-code/k3'].output, 21);
  assert.ok(Object.keys(updated.daily).length > Object.keys(initial.daily).length, '追加记录的新日期进入日桶');
  assert.ok(Object.keys(updated.hourly).length > Object.keys(initial.hourly).length, '追加记录的新小时进入小时桶');

  now += REFRESH_INTERVAL_MS;
  const unchangedAt = fs.statSync(files.out).mtimeMs;
  assert.equal(run(files, { now: () => now }).status, 'unchanged');
  assert.equal(fs.statSync(files.out).mtimeMs, unchangedAt, '日志未变化不得重写统计文件');

  const forced = run(files, { force: true, now: () => now });
  assert.equal(forced.status, 'refreshed', '手动 --force 对应立即全量刷新');
  assert.equal(forced.recordCount, 5);
});

test('无状态旧安装：最新日志不新于统计文件时不读取日志内容', (t) => {
  const files = fixture(t);
  const wire = appendRecord(files.sessions, 'session_old', 'kimi-code/k3', Date.now(), 10);
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(wire, old, old);
  fs.writeFileSync(files.out, 'window.__kcmUsageDaily = { daily: {}, hourly: {}, sessions: {} };\n');
  let scans = 0;
  const result = run(files, {
    scan: () => {
      scans += 1;
      throw new Error('unchanged 不应扫描');
    }
  });
  assert.equal(result.status, 'unchanged');
  assert.equal(scans, 0);
});

test('共享 redeploy.lock 被占用：本轮跳过且保留旧文件，强制刷新也不抢锁', (t) => {
  const files = fixture(t);
  appendRecord(files.sessions, 'session_locked', 'deepseek/deepseek-chat', Date.now(), 10);
  fs.writeFileSync(files.out, 'old snapshot\n');
  const lock = path.join(files.home, 'kcm', 'redeploy.lock');
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'pid'), String(process.pid));
  let scans = 0;
  const result = run(files, {
    force: true,
    scan: () => { scans += 1; }
  });
  assert.equal(result.status, 'locked');
  assert.equal(scans, 0);
  assert.equal(fs.readFileSync(files.out, 'utf8'), 'old snapshot\n');
});

test('扫描失败：记录冷却、保留旧文件，不留下暂存输出', (t) => {
  const files = fixture(t);
  appendRecord(files.sessions, 'session_failure', 'third/model', Date.now(), 10);
  fs.writeFileSync(files.out, 'old snapshot\n');
  let now = Date.now();
  let scans = 0;
  const scan = () => {
    scans += 1;
    return { failures: ['fixture read failure'] };
  };
  const failed = run(files, { force: true, now: () => now, scan });
  assert.equal(failed.status, 'failed');
  assert.equal(scans, 1);
  assert.equal(fs.readFileSync(files.out, 'utf8'), 'old snapshot\n');
  assert.deepEqual(fs.readdirSync(path.dirname(files.out)).filter((name) => name.includes('tmp')), []);
  now += 1000;
  assert.equal(run(files, { now: () => now, scan }).status, 'cooldown');
  assert.equal(scans, 1, '失败后的冷却内不得形成重试风暴');
});

test('并发自动刷新：多个真实进程只执行一次全量扫描', async (t) => {
  const files = fixture(t);
  const time = Date.now();
  appendRecord(files.sessions, 'session_deepseek', 'deepseek/deepseek-chat', time, 10);
  appendRecord(files.sessions, 'session_kimi', 'kimi-code/k3', time, 20);
  appendRecord(files.sessions, 'session_third', 'third/model', time, 30);
  const env = { PATH: process.env.PATH || '', KIMI_CODE_HOME: files.home };
  const results = await Promise.all(Array.from({ length: 4 }, () => execFileAsync(
    process.execPath,
    [REFRESH_MJS],
    { env, encoding: 'utf8' }
  )));
  const refreshed = results.filter(({ stderr }) => String(stderr).includes('本地统计已刷新'));
  assert.equal(refreshed.length, 1, results.map(({ stderr }) => String(stderr)).join('\n'));
  const payload = readUsageDaily(files.out);
  assert.equal(Object.keys(payload.sessions).length, 3);
  assert.equal(payload.sessions.session_deepseek.agents.main.models['deepseek/deepseek-chat'].records, 1);
});
