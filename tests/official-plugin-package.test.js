import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_DIR = path.join(ROOT, 'official-plugin');
const pkgVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

test('官方插件 manifest 极简契约：id/版本/命令/locales 合规，无 hooks 无 skills 无注入', async () => {
  const mf = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'kimi.plugin.json'), 'utf8'));
  assert.equal(mf.name, 'kcm-usage');
  assert.equal(mf.version, (await import('../scripts/install-official-plugin.mjs')).toOfficialSemver(pkgVersion));
  assert.equal(mf.license, 'MIT');
  assert.equal(typeof mf.description, 'string');
  assert.equal(mf.commands, './commands/');
  assert.equal(mf.hooks, undefined, '不声明插件 hooks（状态端点内嵌现有配额 watcher）');
  assert.equal(mf.skills, undefined, '不声明 skills，避免与现有管理技能重复');
  assert.equal(fs.existsSync(path.join(PLUGIN_DIR, 'skills')), false, '不存在 skills/ 目录');
  assert.equal(mf.systemPrompt, undefined);
  assert.equal(mf.systemPromptPath, undefined);
  assert.equal(mf.sessionStart, undefined);
  assert.equal(mf.mcpServers, undefined);
  assert.equal(mf.interface?.displayName, 'KCM 用量监控');
  assert.equal(typeof mf.interface.shortDescription, 'string');
  assert.ok(mf.interface.shortDescription.length >= 6);
  assert.equal(typeof mf.interface.longDescription, 'string');
  assert.equal(mf.interface.defaultLocale, 'zh-CN');
  assert.equal(mf.interface.locales, './locales/');

  for (const loc of ['zh-CN', 'en-US']) {
    const data = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', `${loc}.json`), 'utf8'));
    assert.equal(typeof data.displayName, 'string');
    assert.equal(typeof data.shortDescription, 'string');
  }
});

test('官方插件命令文件与 LICENSE 版权保留', () => {
  for (const name of ['open.md', 'status.md']) {
    const text = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', name), 'utf8');
    assert.match(text, /^---\n[\s\S]*description:/, `${name} 需含 frontmatter description`);
  }
  const lic = fs.readFileSync(path.join(PLUGIN_DIR, 'LICENSE'), 'utf8');
  assert.ok(lic.includes('Copyright (c) 2026 十叶'));
  assert.equal(fs.existsSync(path.join(PLUGIN_DIR, 'hooks')), false, '不建插件 hooks/ 目录');
});

test('官方安装 staging：版本不一致拒绝、密钥拒绝、denylist 生效、绝不写 installed.json', async () => {
  const os = await import('node:os');
  const { stageOfficialPlugin } = await import('../scripts/install-official-plugin.mjs');
  assert.throws(() => stageOfficialPlugin({ pkgVersion: '0.0.0.1' }), /不一致/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-opkg-'));
  try {
    const src = path.join(tmp, 'src');
    fs.cpSync(PLUGIN_DIR, src, { recursive: true });
    fs.writeFileSync(path.join(src, 'notes.log'), 'log should be excluded');
    fs.writeFileSync(path.join(src, '.env'), 'SECRET=1');
    const out = path.join(tmp, 'out');
    const staged = stageOfficialPlugin({ sourceDir: src, stagingDir: out });
    assert.equal(staged.files.includes('notes.log'), false);
    assert.equal(staged.files.includes('.env'), false);
    assert.equal(fs.existsSync(path.join(out, 'notes.log')), false);

    fs.writeFileSync(path.join(src, 'commands', 'leak.md'), 'token = "sk-1234567890abcdefghijklmnop"');
    assert.throws(() => stageOfficialPlugin({ sourceDir: src, stagingDir: out }), /疑似含密钥/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('安装文档中的官方插件 SemVer 与面板迭代版本同步（防止文档漂移）', () => {
  const mf = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'kimi.plugin.json'), 'utf8'));
  const doc = fs.readFileSync(path.resolve(PLUGIN_DIR, '..', 'docs', 'DESKTOP-PATCH.md'), 'utf8');
  assert.ok(doc.includes(`\`${mf.version}\``), `DESKTOP-PATCH.md 应标注当前官方插件 SemVer ${mf.version}`);
  const pkgV = mf.version.replace('+', '.');
  assert.ok(doc.includes(pkgV), `DESKTOP-PATCH.md 应包含对应迭代版本 ${pkgV}`);
});
