import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTER = path.join(ROOT, 'components', 'panel', 'adapter.mjs');

function runAdapter(args, home) {
  const res = spawnSync(process.execPath, [ADAPTER, ...args], {
    env: { ...process.env, KIMI_CODE_HOME: home },
    encoding: 'utf8'
  });
  assert.equal(res.status, 0, `adapter ${args[0]} 失败：${res.stderr || res.stdout}`);
}

test('panel adapter 快照/回滚：覆盖 dist、config.toml、home/kcm 工具与 redeploy 状态文件（禁用面板更新失败可还原）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-adapter-snap-'));
  const app = path.join(root, 'Kimi Code.app');
  const dist = path.join(app, 'Contents', 'Resources', 'desktop-dist');
  const home = path.join(root, 'home');
  const snap = path.join(root, 'snap');
  try {
    fs.mkdirSync(path.join(dist, 'kcm'), { recursive: true });
    fs.writeFileSync(path.join(dist, 'index.html'), '<html>旧 index</html>\n');
    fs.writeFileSync(path.join(dist, 'kcm', 'loader.js'), '// old loader\n');
    fs.mkdirSync(path.join(home, 'kcm'), { recursive: true });
    fs.writeFileSync(path.join(home, 'config.toml'), 'api_key = "secret"\n');
    fs.chmodSync(path.join(home, 'config.toml'), 0o600);
    fs.writeFileSync(path.join(home, 'kcm', 'accounts.sh'), '#!/bin/sh\necho old\n');
    fs.writeFileSync(path.join(home, 'kcm', 'redeploy-disabled'), '');
    fs.writeFileSync(path.join(home, 'kcm', 'redeploy-version'), '4.0.1.21\n');
    fs.writeFileSync(path.join(home, 'kcm', 'local-managed-meta.json'), '{"v":1}\n');

    runAdapter(['snapshot', '--app', app, '--snapshot', snap], home);

    // 模拟更新失败现场：安装器改了 config/工具/删了墓碑/加了新状态文件
    fs.writeFileSync(path.join(home, 'config.toml'), 'api_key = "changed"\n');
    fs.chmodSync(path.join(home, 'config.toml'), 0o644);
    fs.rmSync(path.join(home, 'kcm', 'redeploy-disabled'), { force: true });
    fs.rmSync(path.join(home, 'kcm', 'accounts.sh'), { force: true });
    fs.writeFileSync(path.join(home, 'kcm', 'automation-paused'), '');
    fs.writeFileSync(path.join(home, 'kcm', 'redeploy-app'), '/new/app\n');
    fs.rmSync(path.join(home, 'kcm', 'redeploy-version'), { force: true });
    fs.writeFileSync(path.join(home, 'kcm', 'local-managed-meta.json'), '{"v":2}\n');
    fs.writeFileSync(path.join(dist, 'index.html'), '<html>新 index</html>\n');
    fs.rmSync(path.join(dist, 'kcm'), { recursive: true, force: true });

    runAdapter(['restore', '--app', app, '--snapshot', snap], home);

    assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), '<html>旧 index</html>\n');
    assert.equal(fs.readFileSync(path.join(dist, 'kcm', 'loader.js'), 'utf8'), '// old loader\n');
    assert.equal(fs.readFileSync(path.join(home, 'config.toml'), 'utf8'), 'api_key = "secret"\n');
    assert.equal(fs.statSync(path.join(home, 'config.toml')).mode & 0o777, 0o600, 'config.toml 回滚后保持 0600');
    assert.equal(fs.readFileSync(path.join(home, 'kcm', 'accounts.sh'), 'utf8'), '#!/bin/sh\necho old\n');
    assert.equal(fs.existsSync(path.join(home, 'kcm', 'redeploy-disabled')), true, 'redeploy-disabled 墓碑必须还原');
    assert.equal(fs.existsSync(path.join(home, 'kcm', 'redeploy-version')), true);
    assert.equal(fs.readFileSync(path.join(home, 'kcm', 'redeploy-version'), 'utf8'), '4.0.1.21\n');
    assert.equal(fs.readFileSync(path.join(home, 'kcm', 'local-managed-meta.json'), 'utf8'), '{"v":1}\n');
    assert.equal(fs.existsSync(path.join(home, 'kcm', 'automation-paused')), false, '安装前不存在的状态文件回滚应删除');
    assert.equal(fs.existsSync(path.join(home, 'kcm', 'redeploy-app')), false, '安装前不存在的状态文件回滚应删除');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
