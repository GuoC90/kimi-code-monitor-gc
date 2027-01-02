import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { distDirOf } from '../src/client-app.mjs';
import {
  compareVersions,
  extractPackage,
  parseRegistry,
} from '../src/component-registry.mjs';
import { payloadHash as installPayloadHash } from '../src/panel-app/patch/install.mjs';
import { payloadHash as doctorPayloadHash } from '../skill/scripts/doctor.mjs';
import { acquireKcmctlLock } from '../skill/scripts/kcmctl.mjs';
import { zipDirectory } from '../scripts/lib/zip.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KCMCTL = path.join(ROOT, 'skill', 'scripts', 'kcmctl.mjs');
const REFRESH_SKILL = path.join(ROOT, 'skill', 'scripts', 'refresh-stats.mjs');
const PYTHON = process.env.KCM_PYTHON || 'python3';
const HAS_PYTHON = spawnSync(PYTHON, ['-c', "import sqlite3; db=sqlite3.connect(':memory:'); db.execute(\"CREATE VIRTUAL TABLE t USING fts5(text, tokenize='trigram')\")"], { encoding: 'utf8' }).status === 0;

function tempDir(t, prefix = 'kcm-ext-lifecycle-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeApp(t, root) {
  const app = path.join(root, 'Client.app');
  const dist = distDirOf(app);
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), '<!DOCTYPE html><html><head></head><body></body></html>\n');
  return { app, dist };
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function writeNodeAdapter(dir, id, source, version = '1.0.0') {
  fs.mkdirSync(dir, { recursive: true });
  writeJson(path.join(dir, 'component.json'), { id, version, adapter: { runtime: 'node', entry: 'adapter.mjs' } });
  fs.writeFileSync(path.join(dir, 'adapter.mjs'), source);
  return dir;
}

function runCtl(env, args) {
  const result = spawnSync(process.execPath, [KCMCTL, ...args], {
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...env },
    encoding: 'utf8',
    timeout: 20_000,
  });
  return result;
}

function runPython(code, env = {}) {
  return execFileSync(PYTHON, ['-c', code], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...env },
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeout = 2000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = fn();
    if (value) return value;
    await sleep(25);
  }
  return null;
}

test('kcmctl uninstall panel 面板卸载失败时宠物已清理须同步落盘，不留悬空开启登记', (t) => {
  const root = tempDir(t, 'kcm-panel-uninstall-cascade-');
  const home = path.join(root, 'home');
  const { app } = makeApp(t, root);
  fs.mkdirSync(path.join(home, 'kcm', 'pets'), { recursive: true });
  fs.writeFileSync(path.join(home, 'kcm', 'pets', 'config.json'), JSON.stringify({ enabled: true }));
  writeJson(path.join(home, 'kcm', 'installed.json'), {
    schemaVersion: 2,
    components: {
      panel: { version: '1.0.0', status: 'enabled' },
      pet: { version: '1.0.0', status: 'enabled' },
    },
  });
  writeNodeAdapter(path.join(home, 'kcm', 'pet', 'adapter'), 'pet', `
import fs from 'node:fs'; import path from 'node:path';
if (process.argv[2] === 'uninstall') fs.rmSync(path.join(process.env.KIMI_CODE_HOME, 'kcm', 'pets'), { recursive: true, force: true });
console.log(JSON.stringify({ ok: true, installed: false, enabled: false, status: 'not-installed' }));
`);
  writeNodeAdapter(path.join(home, 'kcm', 'panel', 'adapter'), 'panel', `
console.error('simulated panel uninstall failure');
process.exit(1);
`);

  const result = runCtl({ KIMI_CODE_HOME: home }, ['uninstall', 'panel', '--app', app, '--json']);
  assert.notEqual(result.status, 0, '面板卸载失败必须非零退出');
  assert.equal(fs.existsSync(path.join(home, 'kcm', 'pets')), false, '前置宠物清理已执行');
  const onDisk = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'installed.json'), 'utf8'));
  assert.equal(onDisk.components.pet, undefined, '宠物已被卸载并从素材库删除，登记不得仍保留 enabled');
  assert.deepEqual(onDisk.components.panel, { version: '1.0.0', status: 'enabled' }, '面板未卸载成功，登记保留');
});

test('kcmctl 对 declined 组件 uninstall 不下载/执行适配器，且保留 declined 记录避免重复打扰', (t) => {
  const root = tempDir(t, 'kcm-uninstall-declined-');
  const home = path.join(root, 'home');
  const { app } = makeApp(t, root);
  const pkgDir = path.join(root, 'pkg', 'preview');
  const marker = path.join(root, 'adapter-executed.txt');
  writeNodeAdapter(pkgDir, 'preview', `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'ran'); console.log('{"ok":true}');`, '0.1.0');
  const packageRoot = path.join(root, 'packages');
  const zipRel = 'releases/preview/kcm-preview-v0.1.0.zip';
  fs.mkdirSync(path.dirname(path.join(packageRoot, zipRel)), { recursive: true });
  zipDirectory(path.dirname(pkgDir), path.join(packageRoot, zipRel));
  const zipBytes = fs.readFileSync(path.join(packageRoot, zipRel));
  const registry = {
    schemaVersion: 1,
    repo: 'https://github.com/bfjnbvf/kimi-code-monitor',
    components: {
      preview: {
        version: '0.1.0',
        url: 'https://raw.githubusercontent.com/bfjnbvf/kimi-code-monitor/main/releases/preview/kcm-preview-v0.1.0.zip',
        sha256: crypto.createHash('sha256').update(zipBytes).digest('hex'),
        changelog: '# preview',
      },
    },
  };
  const registryFile = path.join(root, 'registry.json');
  writeJson(registryFile, registry);
  writeJson(path.join(home, 'kcm', 'installed.json'), {
    schemaVersion: 2,
    components: { preview: { version: '0.1.0', status: 'declined' } },
  });

  const result = runCtl({
    KIMI_CODE_HOME: home,
    KCM_REGISTRY_FILE: registryFile,
    KCM_PACKAGE_ROOT: packageRoot,
  }, ['uninstall', 'preview', '--app', app, '--json']);

  assert.equal(result.status, 0, `uninstall 未安装/declined 组件应本地完成，不报错：${result.stderr}`);
  assert.equal(fs.existsSync(marker), false, '不得联网/本地包下载并执行 declined 组件的适配器');
  const onDisk = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'installed.json'), 'utf8'));
  assert.deepEqual(onDisk.components.preview, { version: '0.1.0', status: 'declined' }, 'declined 记录不得被抹掉导致后续重复提示安装');
});

test('kcmctl repair 中途失败按快照回滚实际开关与文件状态，不改 installed.json', (t) => {
  const root = tempDir(t, 'kcm-repair-rollback-');
  const home = path.join(root, 'home');
  const { app } = makeApp(t, root);
  writeJson(path.join(home, 'kcm', 'installed.json'), {
    schemaVersion: 2,
    components: { demo: { version: '1.0.0', status: 'disabled' } },
  });
  const srcRoot = path.join(root, 'components-src');
  writeNodeAdapter(path.join(srcRoot, 'demo'), 'demo', `
import fs from 'node:fs'; import path from 'node:path';
const action = process.argv[2];
const stateFile = path.join(process.env.KIMI_CODE_HOME, 'kcm', 'demo-state.json');
const snapIdx = process.argv.indexOf('--snapshot');
const snapDir = snapIdx >= 0 ? process.argv[snapIdx + 1] : '';
const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const print = (s) => console.log(JSON.stringify({ ok: true, version: '1.0.0', ...s, status: s.installed ? (s.enabled ? 'enabled' : 'disabled') : 'not-installed' }));
if (action === 'snapshot') { fs.mkdirSync(snapDir, { recursive: true }); fs.copyFileSync(stateFile, path.join(snapDir, 'state.json')); print(readState()); }
else if (action === 'restore') { fs.copyFileSync(path.join(snapDir, 'state.json'), stateFile); print(readState()); }
else if (action === 'install') { fs.writeFileSync(stateFile, JSON.stringify({ installed: true, enabled: true })); print(readState()); }
else if (action === 'disable') { console.error('forced disable failure'); process.exit(1); }
else if (action === 'status') { print(readState()); }
`);
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  fs.writeFileSync(path.join(home, 'kcm', 'demo-state.json'), JSON.stringify({ installed: true, enabled: false }));

  const result = runCtl({ KIMI_CODE_HOME: home, KCM_COMPONENTS_SRC: srcRoot }, ['repair', 'demo', '--app', app, '--json']);
  assert.notEqual(result.status, 0, 'disable 失败应使 repair 失败');
  const state = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'demo-state.json'), 'utf8'));
  assert.equal(state.enabled, false, 'repair 失败后应恢复快照，不得残留半开启状态');
  const onDisk = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'installed.json'), 'utf8'));
  assert.equal(onDisk.components.demo.status, 'disabled');
});

test('kcmctl 生命周期处理适配器退出码 0 但返回 ok:false 的失败协议，不篡改 installed.json', (t) => {
  const root = tempDir(t, 'kcm-toggle-verify-');
  const home = path.join(root, 'home');
  const { app } = makeApp(t, root);
  writeJson(path.join(home, 'kcm', 'installed.json'), {
    schemaVersion: 2,
    components: { demo: { version: '1.0.0', status: 'disabled' } },
  });
  const srcRoot = path.join(root, 'components-src');
  writeNodeAdapter(path.join(srcRoot, 'demo'), 'demo', `
const action = process.argv[2];
if (action === 'enable') console.log(JSON.stringify({ ok: false, error: 'forced enable rejected', enabled: false, status: 'disabled' }));
else if (action === 'uninstall') console.log(JSON.stringify({ ok: false, error: 'forced uninstall failed' }));
else console.log(JSON.stringify({ ok: false, error: 'forced action failure', enabled: true, status: 'enabled' }));
`);
  const env = { KIMI_CODE_HOME: home, KCM_COMPONENTS_SRC: srcRoot };

  const enable = runCtl(env, ['enable', 'demo', '--app', app, '--json']);
  assert.notEqual(enable.status, 0, '适配器返回 ok:false（即使退出码 0）时 enable 必须失败');
  let onDisk = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'installed.json'), 'utf8'));
  assert.equal(onDisk.components.demo.status, 'disabled');

  const disable = runCtl(env, ['disable', 'demo', '--app', app, '--json']);
  assert.notEqual(disable.status, 0, '适配器返回 ok:false 时 disable 必须失败');
  onDisk = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'installed.json'), 'utf8'));
  assert.equal(onDisk.components.demo.status, 'disabled');

  const uninstall = runCtl(env, ['uninstall', 'demo', '--app', app, '--json']);
  assert.notEqual(uninstall.status, 0, '适配器返回 ok:false 时 uninstall 必须失败');
  onDisk = JSON.parse(fs.readFileSync(path.join(home, 'kcm', 'installed.json'), 'utf8'));
  assert.deepEqual(onDisk.components.demo, { version: '1.0.0', status: 'disabled' }, '卸载失败不得删除组件登记');
});

test('kcmctl 互斥锁接管死 PID 残留锁且不抢占存活 PID 长持锁', (t) => {
  const home = tempDir(t, 'kcm-ctl-lock-home-');
  const previous = process.env.KIMI_CODE_HOME;
  process.env.KIMI_CODE_HOME = home;
  try {
    const lockDir = path.join(home, 'kcm', 'kcmctl.lock');
    fs.mkdirSync(lockDir, { recursive: true });
    fs.writeFileSync(path.join(lockDir, 'pid'), '99999999');
    const release = acquireKcmctlLock({ waitMs: 500 });
    assert.equal(typeof release, 'function', '死 PID 残留锁应被接管');
    release();
    assert.equal(fs.existsSync(lockDir), false);

    fs.mkdirSync(lockDir);
    fs.writeFileSync(path.join(lockDir, 'pid'), String(process.pid));
    const old = new Date(Date.now() - 3600_000);
    fs.utimesSync(lockDir, old, old);
    assert.throws(() => acquireKcmctlLock({ waitMs: 200 }), /占用/);
    assert.equal(fs.existsSync(lockDir), true, '存活 PID 持锁不得被强删');
  } finally {
    if (previous === undefined) delete process.env.KIMI_CODE_HOME;
    else process.env.KIMI_CODE_HOME = previous;
  }
});

test('doctor 与 install 的 payloadHash / EXCLUDED_FROM_HASH 完全一致（含 pet/ 与运行时快照）', (t) => {
  const root = tempDir(t, 'kcm-payload-hash-');
  const vib = path.join(root, 'kcm');
  fs.mkdirSync(path.join(vib, 'pet'), { recursive: true });
  fs.writeFileSync(path.join(vib, 'loader.js'), 'loader-v1');
  fs.writeFileSync(path.join(vib, 'panel-app.js'), 'panel-v1');
  for (const name of ['usage-daily.js', 'usage-daily-version.js', 'wallet.js', 'quota-accounts.js', 'pending-pet.js', 'fetch-wallet.mjs']) {
    fs.writeFileSync(path.join(vib, name), `${name}-v1`);
  }
  fs.writeFileSync(path.join(vib, 'pet', 'active.webp'), 'pet-v1');
  fs.writeFileSync(path.join(vib, '.staging-hidden'), 'tmp');

  const doctorSource = fs.readFileSync(path.join(ROOT, 'skill', 'scripts', 'doctor.mjs'), 'utf8');
  const installSource = fs.readFileSync(path.join(ROOT, 'src', 'panel-app', 'patch', 'install.mjs'), 'utf8');
  const extractSet = (src) => JSON.parse(src.match(/EXCLUDED_FROM_HASH = new Set\((\[[^\]]*\])\)/)[1].replace(/'/g, '"'));
  assert.deepEqual(extractSet(doctorSource), extractSet(installSource), 'EXCLUDED_FROM_HASH 集合逐项一致');

  assert.equal(doctorPayloadHash(vib), installPayloadHash(vib));
  const before = installPayloadHash(vib);
  fs.writeFileSync(path.join(vib, 'quota-accounts.js'), 'quota-v2');
  fs.writeFileSync(path.join(vib, 'pending-pet.js'), 'pending-v2');
  fs.writeFileSync(path.join(vib, 'pet', 'active.webp'), 'pet-v2');
  assert.equal(doctorPayloadHash(vib), before, '运行时快照与宠物运行副本变化不应误报缓存参数过期');
  assert.equal(doctorPayloadHash(vib), installPayloadHash(vib));
  fs.writeFileSync(path.join(vib, 'loader.js'), 'loader-v2');
  assert.notEqual(doctorPayloadHash(vib), before, '载荷本体变化必须改变哈希');
  assert.equal(doctorPayloadHash(vib), installPayloadHash(vib));
});

test('component-registry URL 白名单 / sha256 / 版本分段比较与 extractPackage Zip Slip 防护', async (t) => {
  const root = tempDir(t, 'kcm-registry-guard-');
  assert.ok(compareVersions('15.1.9', '15.1.10') < 0);
  assert.ok(compareVersions('1.0.0', '1.0.0.1') < 0);
  assert.equal(compareVersions('1.0.0.0', '1.0.0'), 0);

  const baseComponent = {
    version: '1.0.0',
    url: 'https://raw.githubusercontent.com/bfjnbvf/kimi-code-monitor/main/releases/preview/kcm-preview-v1.0.0.zip',
    sha256: 'a'.repeat(64),
    changelog: '# 1.0.0',
  };
  const valid = { schemaVersion: 1, repo: 'https://github.com/bfjnbvf/kimi-code-monitor', components: { preview: baseComponent } };
  assert.doesNotThrow(() => parseRegistry(JSON.stringify(valid)));
  const badUrls = [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'http://raw.githubusercontent.com/bfjnbvf/kimi-code-monitor/main/releases/preview/a.zip',
    'https://evil.example/bfjnbvf/kimi-code-monitor/main/releases/preview/a.zip',
    'https://raw.githubusercontent.com/bfjnbvf/kimi-code-monitor/main/releases/../secret.zip',
    'https://raw.githubusercontent.com/bfjnbvf/other-repo/main/releases/preview/a.zip',
    'https://raw.githubusercontent.com/bfjnbvf/kimi-code-monitor/main/releases/preview/a.zip?x=1',
  ];
  for (const url of badUrls) {
    assert.throws(() => parseRegistry(JSON.stringify({ ...valid, components: { preview: { ...baseComponent, url } } })), undefined, url);
  }
  for (const badSha of ['A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64)]) {
    assert.throws(() => parseRegistry(JSON.stringify({ ...valid, components: { preview: { ...baseComponent, sha256: badSha } } })), /sha256/);
  }

  // 用 Python zipfile 构造带恶意条目与软链接条目的 zip，验证 extractPackage 拒绝越界写入
  const zipPy = path.join(root, 'evil.zip');
  const outsideMarker = path.join(root, 'escaped.txt');
  runPython(`
import zipfile, stat
with zipfile.ZipFile(${JSON.stringify(zipPy)}, 'w') as z:
    z.writestr('component.json', '{"id":"preview","version":"1.0.0","adapter":{"entry":"adapter.mjs"}}')
    z.writestr('adapter.mjs', 'console.log(1)')
    z.writestr('../escaped.txt', 'evil')
`, {});
  await assert.rejects(extractPackage(fs.readFileSync(zipPy), path.join(root, 'out1')), /路径/);
  assert.equal(fs.existsSync(outsideMarker), false);

  const absZip = path.join(root, 'abs.zip');
  runPython(`
import zipfile
with zipfile.ZipFile(${JSON.stringify(absZip)}, 'w') as z:
    z.writestr('component.json', '{"id":"preview","version":"1.0.0","adapter":{"entry":"adapter.mjs"}}')
    z.writestr('/abs-escaped.txt', 'evil')
`);
  await assert.rejects(extractPackage(fs.readFileSync(absZip), path.join(root, 'out2')), /路径/);

  const goodZip = path.join(root, 'good.zip');
  runPython(`
import zipfile
with zipfile.ZipFile(${JSON.stringify(goodZip)}, 'w') as z:
    z.writestr('component.json', '{"id":"preview","version":"1.0.0","adapter":{"entry":"scripts/adapter.mjs"}}')
    z.writestr('scripts/adapter.mjs', 'console.log(1)')
`);
  const manifest = await extractPackage(fs.readFileSync(goodZip), path.join(root, 'out3'));
  assert.equal(manifest.id, 'preview');
  assert.equal(fs.existsSync(path.join(root, 'out3', 'scripts', 'adapter.mjs')), true);
});

test('技能手动 refresh-stats.mjs 立即刷新不受 5 分钟节流影响，扫描失败保留旧文件与 mtime', (t) => {
  const root = tempDir(t, 'kcm-skill-refresh-');
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
  const { app, dist } = makeApp(t, root);
  const kcmDir = path.join(dist, 'kcm');
  fs.mkdirSync(kcmDir, { recursive: true });
  const counterFile = path.join(root, 'count.txt');
  fs.writeFileSync(counterFile, '0');
  fs.writeFileSync(path.join(kcmDir, 'scan.mjs'), `
import fs from 'node:fs';
const out = process.argv[process.argv.indexOf('--out') + 1];
if (fs.existsSync(${JSON.stringify(path.join(root, 'fail-marker'))})) { console.error('forced scan failure'); process.exit(1); }
const n = Number(fs.readFileSync(${JSON.stringify(counterFile)}, 'utf8')) + 1;
fs.writeFileSync(${JSON.stringify(counterFile)}, String(n));
fs.writeFileSync(out, 'window.__kcmUsageDaily = { n: ' + n + ' };\\n');
`);

  const env = { KIMI_CODE_HOME: home, HOME: home };
  const first = spawnSync(process.execPath, [REFRESH_SKILL, '--app', app], { env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(first.status, 0, first.stderr);
  const out = path.join(kcmDir, 'usage-daily.js');
  const content1 = fs.readFileSync(out, 'utf8');
  const second = spawnSync(process.execPath, [REFRESH_SKILL, '--app', app], { env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(second.status, 0, second.stderr);
  const content2 = fs.readFileSync(out, 'utf8');
  assert.notEqual(content2, content1, '手动刷新不得被 5 分钟节流拦截');

  fs.utimesSync(out, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  const mtimeBefore = fs.statSync(out).mtimeMs;
  fs.writeFileSync(path.join(root, 'fail-marker'), '1');
  const failed = spawnSync(process.execPath, [REFRESH_SKILL, '--app', app], { env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(failed.status, 1);
  assert.equal(fs.readFileSync(out, 'utf8'), content2, '扫描失败保留旧统计内容');
  assert.equal(fs.statSync(out).mtimeMs, mtimeBefore, '扫描失败保留旧 mtime');
});

test('搜索 FTS5 与随机端口 HTTP 服务：token/CORS 防护完备，引号/布尔/NUL 查询不抛错', { skip: HAS_PYTHON ? false : '需要 Python FTS5' }, (t) => {
  const home = tempDir(t, 'kcm-search-svc-audit-');
  const code = `
import json, threading, urllib.request, urllib.error, urllib.parse
from pathlib import Path
import sys
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'components', 'search'))})
import service
import search_sessions_probe as probe

home = Path(${JSON.stringify(home)})
s = home / 'sessions' / 'ws' / 'session_nul'
(s / 'agents' / 'main').mkdir(parents=True)
import time
now = time.time()
(s / 'state.json').write_text(json.dumps({'title': 'alpha 标题', 'cwd': '/tmp/ws', 'updatedAt': now * 1000, 'archived': False}), encoding='utf-8')
(s / 'agents' / 'main' / 'wire.jsonl').write_text(json.dumps({'type': 'turn.prompt', 'time': now, 'input': 'alpha beta abcd 中文测试'}) + '\\n', encoding='utf-8')
index_path = home / 'kcm' / 'search' / 'data' / 'sessions.sqlite3'
db = probe.open_db(index_path)
probe.index_files(db, home / 'sessions', None)

direct_errors = []
for q in ['"', 'AND', 'OR', 'NOT', '*', '(', ')', 'ab\\x00cd', 'a"b', 'a:b', 'alpha beta']:
    try:
        probe.search_page(db, q, 10, None, 'all', None)
    except Exception as e:
        direct_errors.append([q, type(e).__name__, str(e)])
db.close()

from http.server import ThreadingHTTPServer
server = ThreadingHTTPServer(('127.0.0.1', 0), service.SearchHandler)
server.token = 'unit-test-token'
server.index_path = index_path
server.sessions_root = home / 'sessions'
server.last_request = time.time()
server.index_lock = threading.Lock()
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
origin = f'http://127.0.0.1:{server.server_port}'

def call(path, token=None, req_origin=None):
    headers = {}
    if token is not None:
        headers['X-Search-Token'] = token
    if req_origin is not None:
        headers['Origin'] = req_origin
    req = urllib.request.Request(origin + path, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=5) as res:
            return res.status, dict(res.headers), json.loads(res.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), json.loads(e.read().decode('utf-8'))

try:
    results = {
        'noToken': call('/search?q=alpha')[0],
        'wrongToken': call('/search?q=alpha', 'wrong')[0],
        'reindexNoToken': call('/reindex')[0],
        'evilOriginHeaders': next((v for k, v in call('/search?q=alpha', 'unit-test-token', 'http://evil.example')[1].items() if k.lower() == 'access-control-allow-origin'), None),
        'appOriginHeaders': next((v for k, v in call('/search?q=alpha', 'unit-test-token', 'app://renderer')[1].items() if k.lower() == 'access-control-allow-origin'), None),
        'nulHttp': call('/search?q=' + urllib.parse.quote('ab\\x00cd'), 'unit-test-token'),
        'quotesHttpStatus': call('/search?q=' + urllib.parse.quote('"alpha" AND (beta)'), 'unit-test-token')[0],
    }
    print(json.dumps({'direct_errors': direct_errors, 'results': results}))
finally:
    server.shutdown()
    server.server_close()
`;
  const parsed = JSON.parse(runPython(code, { KIMI_CODE_HOME: home }).trim());
  assert.deepEqual(parsed.direct_errors, [], 'FTS 查询函数不应抛出异常');
  const r = parsed.results;
  assert.equal(r.noToken, 401);
  assert.equal(r.wrongToken, 401);
  assert.equal(r.reindexNoToken, 401);
  assert.equal(r.evilOriginHeaders, null, '恶意 Origin 不得获得 ACAO 头');
  assert.equal(r.appOriginHeaders, 'app://renderer');
  assert.equal(r.nulHttp[0], 200, `含 NUL 查询应返回 200 而不是 503：${JSON.stringify(r.nulHttp[2])}`);
  assert.equal(r.nulHttp[2].ok, true);
  assert.equal(r.quotesHttpStatus, 200);
});

test('搜索前端搜索失败的重试入口可重新发起请求并渲染结果（无 ReferenceError）', async () => {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <div class="sd-body">
      <div class="sd-search"><input value="alpha"></div>
      <div class="sd-list"><button class="native-result">原生结果</button></div>
      <div class="sd-foot"></div>
    </div>
  </body></html>`, { url: 'http://127.0.0.1:58627/sessions/s1', runScripts: 'outside-only' });
  const { window } = dom;
  window.HTMLCanvasElement.prototype.getContext = () => ({ measureText: (text) => ({ width: String(text).length * 7 }) });
  window.__KCS_CONFIG = { origin: 'http://127.0.0.1:17893', controlOrigin: 'http://127.0.0.1:17894', token: 'tok' };
  const errors = [];
  window.addEventListener('error', (event) => {
    errors.push(String(event.error?.message || event.message));
    event.preventDefault();
  });
  let searchCalls = 0;
  window.fetch = async (url) => {
    const text = String(url);
    if (text.endsWith('/reindex')) return { ok: true, status: 200, json: async () => ({ ok: true, result: {} }) };
    if (text.endsWith('/health')) return { ok: true, status: 200, json: async () => ({ ok: true, stats: { sessions: 1, last_indexed_at: 1766030400 } }) };
    if (text.endsWith('/wake')) return { ok: true, status: 200, json: async () => ({ ok: true, origin: 'http://127.0.0.1:17893', token: 'tok' }) };
    if (text.includes('/search?')) {
      searchCalls += 1;
      if (searchCalls <= 3) return { ok: false, status: 503, json: async () => ({ error: 'forced down' }) };
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, total: 1, results: [{ session_id: 's1', title: 'alpha result', workspace: 'ws', role: 'user', ts: 1766030400, archived: false, snippet: 'alpha', other_matches: 0 }] }),
      };
    }
    throw new Error(`unexpected ${text}`);
  };
  window.eval(fs.readFileSync(path.join(ROOT, 'components', 'search', 'frontend', 'loader.js'), 'utf8'));
  const check = await waitFor(() => window.document.querySelector('.kcs-check'), 2000);
  assert.ok(check, '复选框应挂载');
  check.click();
  const failedBox = await waitFor(() => {
    const el = window.document.querySelector('.kcs-results .kcs-empty');
    return el && el.textContent.includes('连接失败') ? el : null;
  }, 2500);
  assert.ok(failedBox, `应进入连接失败态（searchCalls=${searchCalls}）`);
  failedBox.click();
  const row = await waitFor(() => window.document.querySelector('.kcs-results .sd-row'), 1500);
  assert.deepEqual(errors, [], `重试回调不得抛未捕获异常：${errors.join('; ')}`);
  assert.ok(row, '点击重试后应重新请求并渲染搜索结果');
  assert.match(row.textContent, /alpha result/);
  dom.window.close();
});

test('search install.py hook 写入遵循共享 config-hooks.lock、原子保留权限并可干净移除', (t) => {
  const home = tempDir(t, 'kcm-search-hook-');
  const code = `
import json, os, stat
from pathlib import Path
import sys
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'components', 'search'))})
import install as core

cfg = core.CONFIG_TOML
cfg.parent.mkdir(parents=True, exist_ok=True)
original = 'base = 1\\n\\n\\n[providers.x]\\nkey = "dummy-value"\\n'
cfg.write_text(original, encoding='utf-8')
cfg.chmod(0o600)
lock_dir = cfg.parent / 'kcm' / 'config-hooks.lock'
lock_dir.mkdir(parents=True, exist_ok=True)
(lock_dir / 'pid').write_text(str(os.getpid()), encoding='utf-8')

core._HOOK_LOCK_TIMEOUT = 0.3
core.ensure_hook()
held_lock_untouched = cfg.read_text(encoding='utf-8') == original and lock_dir.exists()
import shutil
shutil.rmtree(lock_dir)

# 死 PID 残留锁应可接管
lock_dir.mkdir()
(lock_dir / 'pid').write_text('99999999', encoding='utf-8')
os.utime(lock_dir, (1, 1))
core.ensure_hook()
after_add = cfg.read_text(encoding='utf-8')
mode_after_add = stat.S_IMODE(cfg.stat().st_mode)
stale_lock_released = not lock_dir.exists()

core.remove_hook()
after_remove = cfg.read_text(encoding='utf-8')
mode_after_remove = stat.S_IMODE(cfg.stat().st_mode)
core.remove_hook()
after_remove_twice = cfg.read_text(encoding='utf-8')

print(json.dumps({
    'held_lock_untouched': held_lock_untouched,
    'mode_after_add': mode_after_add,
    'mode_after_remove': mode_after_remove,
    'stale_lock_released': stale_lock_released,
    'hook_added': core.HOOK_BEGIN in after_add and 'dummy-value' in after_add,
    'hook_removed': core.HOOK_BEGIN not in after_remove and core.HOOK_END not in after_remove and 'dummy-value' in after_remove and 'key = "dummy-value"' in after_remove,
    'idempotent': after_remove == after_remove_twice,
    'preserved_exact': after_remove == original,
}))
`;
  const result = JSON.parse(runPython(code, { KIMI_CODE_HOME: home }).trim());
  assert.equal(result.held_lock_untouched, true, '其他进程持活 config-hooks.lock 时不得并发改写 config.toml');
  assert.equal(result.stale_lock_released, true, '死 PID 残留 hook 锁应接管并释放');
  assert.equal(result.mode_after_add, 0o600, 'config.toml 权限保持 0600');
  assert.equal(result.mode_after_remove, 0o600);
  assert.equal(result.hook_added, true);
  assert.equal(result.hook_removed, true);
  assert.equal(result.idempotent, true);
  assert.equal(result.preserved_exact, true, '安装再移除 hook 应逐字节还原原 config.toml');
});

test('Python 源码兼容系统 Python 3.9（可编译且无未保护的运行时 3.10 注解联合类型 / tomllib）', () => {
  const files = ['service.py', 'supervisor.py', 'adapter.py', 'ensure.py', 'install.py', 'process_utils.py', 'search_sessions_probe.py'];
  const pyList = files.map((f) => path.join(ROOT, 'components', 'search', f));
  const out = runPython(`
import ast, json, sys
files = json.loads(${JSON.stringify(JSON.stringify(pyList))})
issues = []
for f in files:
    src = open(f, encoding='utf-8').read()
    compile(src, f, 'exec')
    tree = ast.parse(src, filename=f)
    has_future_annotations = any(
        isinstance(n, ast.ImportFrom) and n.module == '__future__' and any(a.name == 'annotations' for a in n.names)
        for n in tree.body
    )
    def check_annotation(ann, f=f):
        if ann is None:
            return
        if isinstance(ann, ast.BinOp) and isinstance(ann.op, ast.BitOr) and not has_future_annotations:
            issues.append((f, 'runtime union annotation'))
        for child in ast.iter_child_nodes(ann):
            check_annotation(child, f)
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            check_annotation(node.returns)
            for a in list(node.args.posonlyargs) + list(node.args.args) + list(node.args.kwonlyargs):
                check_annotation(a.annotation)
            check_annotation(node.args.vararg.annotation if node.args.vararg else None)
            check_annotation(node.args.kwarg.annotation if node.args.kwarg else None)
        elif isinstance(node, ast.AnnAssign):
            check_annotation(node.annotation)
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == 'tomllib':
                    issues.append((f, 'bare tomllib import'))
        elif isinstance(node, ast.ImportFrom) and node.module == 'tomllib':
            issues.append((f, 'bare tomllib import'))
print(json.dumps({'count': len(files), 'issues': issues}))
`);
  const result = JSON.parse(out.trim());
  assert.equal(result.count, files.length);
  assert.deepEqual(result.issues, []);
});
