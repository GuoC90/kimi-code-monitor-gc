import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scanSessions } from '../src/panel-app/patch/scan.mjs';
import { refreshStats } from '../src/panel-app/patch/refresh-stats.mjs';

const fields = ['daily', 'hourly', 'sessions', 'secondaryModel', 'fileCount', 'recordCount', 'failures'];
const time = new Date('2026-12-24T10:00:00').getTime();
const usage = (patch = {}) => JSON.stringify({
  type: 'usage.record', time, model: 'deepseek/deepseek-flash', usageScope: 'turn',
  usage: { inputOther: 10, inputCacheRead: 2, inputCacheCreation: 0, output: 3 }, ...patch
});
const config = (alias) => JSON.stringify({ type: 'config.update', ...(alias ? { modelAlias: alias } : { thinkingEffort: 'high' }) });

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-uc-node-scan-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sessions = path.join(root, 'sessions');
  const mainDir = path.join(sessions, 'wd_test_1', 'session_aaa', 'agents', 'main');
  const subDir = path.join(sessions, 'wd_test_1', 'session_aaa', 'agents', 'agent-1');
  fs.mkdirSync(mainDir, { recursive: true });
  fs.mkdirSync(subDir, { recursive: true });
  const main = path.join(mainDir, 'wire.jsonl');
  const sub = path.join(subDir, 'wire.jsonl');
  fs.writeFileSync(main, [
    config('deepseek/deepseek-flash'), config(''),
    JSON.stringify({ type: 'content.part', text: '中文正文😀' }),
    usage({ agentId: 'main', usageScope: 'turn' }),
    usage({ agentId: 'main', usageScope: 'session', time: time + 1000 }),
    usage({ agentId: 'main', usageScope: 'prediction', time: time + 2000 })
  ].join('\n') + '\n');
  fs.writeFileSync(sub, config('deepseek/deepseek-v4-pro') + '\n'
    + usage({ agentId: 'agent-1', model: '__secondary__', time: time + 3000 }) + '\n');
  return { root, sessions, main, sub, cacheFile: path.join(root, 'cache', 'scan.json') };
}

function assertSame(sessions, cacheFile) {
  const full = scanSessions(sessions);
  const cached = scanSessions(sessions, { cacheFile });
  for (const field of fields) assert.deepEqual(cached[field], full[field], field);
  return { full, cached };
}

test('node-scan：缓存与全扫在建索引/无变化/追加/半行/截断/删文件逐轮深等', (t) => {
  const f = fixture(t);
  assertSame(f.sessions, f.cacheFile);
  assertSame(f.sessions, f.cacheFile);
  fs.appendFileSync(f.main, usage({ output: 9, time: time + 4000 }) + '\n');
  const appended = assertSame(f.sessions, f.cacheFile);
  assert.equal(appended.cached.recordCount, 5);

  const partial = usage({ output: 12, time: time + 5000 }).slice(0, 80);
  fs.appendFileSync(f.main, partial);
  assertSame(f.sessions, f.cacheFile);
  fs.appendFileSync(f.main, usage({ output: 12, time: time + 5000 }).slice(80) + '\n');
  assertSame(f.sessions, f.cacheFile);

  fs.writeFileSync(f.main, config('deepseek/deepseek-v4-flash') + '\n'
    + usage({ output: 99, time: time + 6000 }) + '\n');
  assertSame(f.sessions, f.cacheFile);
  fs.rmSync(f.sub);
  const removed = assertSame(f.sessions, f.cacheFile);
  assert.equal(removed.cached.fileCount, 1);
  const cache = JSON.parse(fs.readFileSync(f.cacheFile, 'utf8'));
  assert.equal(Object.keys(cache.files).length, 1);
});

test('node-scan：多字节中文跨 4MiB chunk 与缓存损坏回退', (t) => {
  const f = fixture(t);
  fs.appendFileSync(f.main, JSON.stringify({ type: 'content.part', text: '汉'.repeat(4 * 1024 * 1024) }) + '\n'
    + usage({ output: 7, time: time + 7000 }) + '\n');
  assertSame(f.sessions, f.cacheFile);
  fs.writeFileSync(f.cacheFile, '{bad json');
  assertSame(f.sessions, f.cacheFile);
  fs.writeFileSync(f.cacheFile, JSON.stringify({ version: 999, files: {} }));
  assertSame(f.sessions, f.cacheFile);
});

test('node-scan CLI：内容不变不重写 usage-daily.js 与版本文件', (t) => {
  const f = fixture(t);
  const out = path.join(f.root, 'out', 'usage-daily.js');
  const version = path.join(f.root, 'out', 'usage-daily-version.js');
  const script = new URL('../src/panel-app/patch/scan.mjs', import.meta.url).pathname;
  const args = [script, '--sessions', f.sessions, '--out', out, '--cache-file', f.cacheFile];
  execFileSync(process.execPath, args);
  const past = new Date(Date.now() - 60000);
  fs.utimesSync(out, past, past);
  fs.utimesSync(version, past, past);
  const before = [fs.statSync(out).mtimeMs, fs.statSync(version).mtimeMs];
  execFileSync(process.execPath, args);
  assert.deepEqual([fs.statSync(out).mtimeMs, fs.statSync(version).mtimeMs], before);
  fs.appendFileSync(f.main, usage({
    time: time + 8000,
    usage: { inputOther: 10, inputCacheRead: 2, inputCacheCreation: 0, output: 22 }
  }) + '\n');
  execFileSync(process.execPath, args);
  assert.notEqual(fs.statSync(out).mtimeMs, before[0]);
  const window = {};
  new Function('window', fs.readFileSync(out, 'utf8'))(window);
  assert.equal(Object.values(window.__kcmUsageDaily.daily)[0].output, 34);
});

test('refreshStats：真实扫描接收缓存路径，渲染相同则 unchanged 且保留 mtime', (t) => {
  const f = fixture(t);
  const out = path.join(f.root, 'usage-daily.js');
  const stateFile = path.join(f.root, 'state.json');
  const lockFile = path.join(f.root, 'lock');
  let now = Date.now();
  const options = {
    home: f.root, sessions: f.sessions, out, stateFile, lockFile, now: () => now
  };
  const first = refreshStats(options);
  assert.equal(first.status, 'refreshed');
  const mtime = fs.statSync(out).mtimeMs;
  fs.appendFileSync(f.main, JSON.stringify({ type: 'content.part', text: '只改变日志签名' }) + '\n');
  now += 400000;
  const second = refreshStats(options);
  assert.equal(second.status, 'unchanged');
  assert.equal(fs.statSync(out).mtimeMs, mtime);
  assert.ok(fs.existsSync(path.join(f.root, 'kcm', 'scan-index-cache.json')));
  assert.ok(JSON.parse(fs.readFileSync(stateFile, 'utf8')).lastSuccessAt >= now);
});

test('refreshStats：注入 scan 的旧签名仍兼容并收到可选第二参数', (t) => {
  const f = fixture(t);
  const out = path.join(f.root, 'usage-daily.js');
  let args;
  const result = refreshStats({
    home: f.root, sessions: f.sessions, out,
    stateFile: path.join(f.root, 'state.json'), lockFile: path.join(f.root, 'lock'), force: true,
    scan: (...received) => {
      args = received;
      return { daily: {}, hourly: {}, sessions: {}, fileCount: 0, recordCount: 0, failures: [] };
    }
  });
  assert.equal(result.status, 'refreshed');
  assert.equal(args[0], f.sessions);
  assert.equal(args[1].cacheFile, path.join(f.root, 'kcm', 'scan-index-cache.json'));
});

test('node-scan：同尺寸替换但 mtime 改变时缓存不得沿用旧摘要（与 cli-usage 同尺寸回退一致）', (t) => {
  const f = fixture(t);
  assertSame(f.sessions, f.cacheFile);

  const st1 = fs.statSync(f.main);
  const oldText = fs.readFileSync(f.main, 'utf8');
  // 构造同字节数的新内容：把一条 usage 的 inputOther 从 10 换成 88（均 2 位数）
  assert.ok(oldText.includes('"inputOther":10'), '夹具含 inputOther 10');
  const newText = oldText.replace('"inputOther":10', '"inputOther":88');
  assert.equal(Buffer.byteLength(newText), Buffer.byteLength(oldText));
  fs.writeFileSync(f.main, newText);
  // 明确推进 mtime 至少 +5 秒，避免文件系统粒度内相同
  const future = new Date(st1.mtimeMs + 10_000);
  fs.utimesSync(f.main, future, future);

  assertSame(f.sessions, f.cacheFile);
  const round = scanSessions(f.sessions, { cacheFile: f.cacheFile });
  const noCache = scanSessions(f.sessions);
  assert.equal(round.daily['2026-12-24'].input, noCache.daily['2026-12-24'].input);
});
