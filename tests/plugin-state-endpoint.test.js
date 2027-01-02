import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';

import { runQuotaWatcher } from '../src/panel-app/patch/accounts.mjs';

function getJson(port, reqPath = '/plugin-state') {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath, timeout: 1000, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(body); } catch { /* ignore */ }
        resolve({ status: res.statusCode, headers: res.headers, body, json });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
  });
}

async function startTestWatcher(t, { installedPath, port = 0 } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-watcher-test-'));
  t.after(() => { try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* ignore */ } });
  fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
  let polls = 0;
  let actualPort = null;
  const lockFile = path.join(home, 'kcm', 'quota-watch.lock');
  fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, token: 'test-token', updatedAt: Date.now() }));
  const done = runQuotaWatcher({
    home,
    out: path.join(home, 'kcm', 'out.js'),
    intervalMs: 30,
    watchToken: 'test-token',
    pollImpl: async () => { polls += 1; },
    pluginStatePort: port,
    installedJsonPath: installedPath,
    onPluginStatePort: (p) => { actualPort = p; }
  });
  for (let i = 0; i < 100 && actualPort === null; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  return {
    getPort: () => actualPort,
    polls: () => polls,
    stop: async () => {
      try { fs.rmSync(lockFile, { force: true }); } catch { /* ignore */ }
      await done;
    }
  };
}

test('内嵌 /plugin-state 端点：未注册/开关切换实时反映，CORS/no-store/404 与随 watcher 关闭', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-inst-test-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const installedPath = path.join(dir, 'installed.json');
  fs.writeFileSync(installedPath, JSON.stringify({ version: 1, plugins: [] }));

  const w = await startTestWatcher(t, { installedPath });
  t.after(() => w.stop());
  const port = w.getPort();
  assert.ok(port > 0, 'watcher 应回调内嵌服务实际监听端口');

  const unreg = await getJson(port);
  assert.equal(unreg.status, 200);
  assert.equal(unreg.headers['access-control-allow-origin'], '*');
  assert.equal(unreg.headers['cache-control'], 'no-store');
  assert.equal(unreg.json.plugin, 'kcm-usage');
  assert.equal(unreg.json.registered, false);
  assert.equal(unreg.json.enabled, true, '未安装官方插件时 enabled 必须为 true，不误关补丁面板');
  assert.equal(typeof unreg.json.version, 'string');
  assert.equal(unreg.body.includes(dir), false, '响应不泄露绝对路径');

  const notFound = await getJson(port, '/other-path');
  assert.equal(notFound.status, 404);
  assert.equal(notFound.body.includes(dir), false);

  fs.writeFileSync(installedPath, JSON.stringify({ version: 1, plugins: [{ id: 'kcm-usage', enabled: true }] }));
  const onRes = await getJson(port);
  assert.deepEqual([onRes.json.registered, onRes.json.enabled], [true, true]);

  fs.writeFileSync(installedPath, JSON.stringify({ version: 1, plugins: [{ id: 'kcm-usage', enabled: false }] }));
  const offRes = await getJson(port);
  assert.deepEqual([offRes.json.registered, offRes.json.enabled], [true, false], '官方关闭后无需任何会话 hook 即实时读到 false');

  await w.stop();
  await assert.rejects(() => getJson(port), 'watcher 退出后内嵌端点随之关闭');
});

test('内嵌 /plugin-state 端口被占用（EADDRINUSE）时不影响 watcher 轮询主循环', async (t) => {
  const blocker = http.createServer(() => {});
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((r) => blocker.close(r)));
  const occupiedPort = blocker.address().port;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-inst-eaddr-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const installedPath = path.join(dir, 'installed.json');
  fs.writeFileSync(installedPath, JSON.stringify({ plugins: [] }));

  const w = await startTestWatcher(t, { installedPath, port: occupiedPort });
  t.after(() => w.stop());
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(w.polls() >= 1, 'EADDRINUSE 时 watcher 的 pollOnce 仍持续执行不中断');
  await w.stop();
});
