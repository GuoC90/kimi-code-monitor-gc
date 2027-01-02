import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyVersionSource } from '../scripts/release.mjs';

test('release panel 目标版本同步：component/package/lock/KCM_VERSION 一并更新（隔离临时根）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-release-panel-'));
  try {
    fs.mkdirSync(path.join(root, 'components', 'panel'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src', 'panel-app', 'patch'), { recursive: true });
    fs.mkdirSync(path.join(root, 'official-plugin'), { recursive: true });
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'components', 'panel', 'component.json'), JSON.stringify({ id: 'panel', version: '4.0.1.21' }, null, 2));
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'x', version: '4.0.1.21' }, null, 2));
    fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ name: 'x', version: '4.0.1.21', packages: { '': { name: 'x', version: '4.0.1.21' } } }, null, 2));
    fs.writeFileSync(path.join(root, 'src', 'panel-app', 'patch', 'accounts.mjs'), "export const KCM_VERSION = '4.0.1.21';\n");
    fs.writeFileSync(path.join(root, 'official-plugin', 'kimi.plugin.json'), JSON.stringify({ name: 'kcm-usage', version: '4.0.1+21' }, null, 2));
    fs.writeFileSync(path.join(root, 'docs', 'DESKTOP-PATCH.md'), '官方插件 `4.0.1+21`，对应 KCM 4.0.1.21 与 kimi-code-monitor-desktop-v4.0.1.21.zip\n');

    applyVersionSource(root, 'panel', '4.0.1.22');

    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'components', 'panel', 'component.json'), 'utf8')).version, '4.0.1.22');
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, '4.0.1.22');
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    assert.equal(lock.version, '4.0.1.22');
    assert.equal(lock.packages[''].version, '4.0.1.22');
    assert.match(fs.readFileSync(path.join(root, 'src', 'panel-app', 'patch', 'accounts.mjs'), 'utf8'), /KCM_VERSION = '4\.0\.1\.22'/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'official-plugin', 'kimi.plugin.json'), 'utf8')).version, '4.0.1+22');
    const doc = fs.readFileSync(path.join(root, 'docs', 'DESKTOP-PATCH.md'), 'utf8');
    assert.ok(doc.includes('`4.0.1+22`') && doc.includes('4.0.1.22'), 'DESKTOP-PATCH 同步 SemVer 与迭代版本');
    // 同版本重建（--allow-same 路径）幂等不误报
    assert.doesNotThrow(() => applyVersionSource(root, 'panel', '4.0.1.22'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('update-sha256sums --check 校验入库 releases/SHA256SUMS（无需根 SHA256SUMS）', async () => {
  const { spawnSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-release-verify-'));
  try {
    fs.mkdirSync(path.join(root, 'releases', 'foo'), { recursive: true });
    const payload = Buffer.from('fake-zip-bytes');
    fs.writeFileSync(path.join(root, 'releases', 'foo', 'a.zip'), payload);
    const hash = createHash('sha256').update(payload).digest('hex');
    fs.writeFileSync(path.join(root, 'releases', 'SHA256SUMS'), `${hash}  releases/foo/a.zip\n`);
    const script = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'scripts', 'update-sha256sums.mjs');
    const res = spawnSync(process.execPath, [script, '--check', '--root', root], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.match(res.stdout, /releases\/SHA256SUMS/);
    assert.equal(fs.existsSync(path.join(root, 'SHA256SUMS')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
