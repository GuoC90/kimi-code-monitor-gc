// 版本真源守卫（解耦后）：
// - Web 扩展：manifest.json 与 package.json / package-lock 两处一致，根 CHANGELOG 顶部条目对应它（Web 更新日志）。
// - 组件：5 个组件与 CLI HUD 各自读自己的 component.json / version.json，CHANGELOG 有对应版本条目，不与根版本互绑。
// - 桥接过渡兼容层（临时，见 docs/RELEASE.md 清理清单）：MAINTENANCE.md 顶部 4 个桥接字段与 release/bridge.json 一致。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), 'utf8'));
const pkg = readJson('package.json');
const lock = readJson('package-lock.json');
const bridge = readJson('release', 'bridge.json');
const maintenance = fs.readFileSync(path.join(ROOT, 'skill', 'MAINTENANCE.md'), 'utf8');
const changelog = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');

const maintenanceField = (name) => {
  const m = maintenance.match(new RegExp(`^${name}:\\s*(.+)$`, 'm'));
  assert.ok(m, `skill/MAINTENANCE.md 缺少字段 ${name}`);
  return m[1].trim();
};

const topUpdateEntry = () => {
  const m = maintenance.match(/^## ([\d.]+)（/m);
  assert.ok(m, 'skill/MAINTENANCE.md 缺少更新记录条目（## N（date））');
  return m[1];
};

const topPatchEntry = () => {
  const m = maintenance.match(/^## [\d.]+（[^\n]+）\n\n配套补丁 ([\d.]+)：/m);
  assert.ok(m, 'skill/MAINTENANCE.md 顶部条目缺少配套补丁版本');
  return m[1];
};

const topChangelogVersion = () => {
  const m = changelog.match(/^## (v[\d.]+)/m);
  assert.ok(m, 'CHANGELOG.md 缺少版本条目（## vX.Y.Z（date））');
  return m[1];
};

const escapeRe = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const assertChangelogHasVersion = (text, version, label) => {
  assert.ok(
    new RegExp(`^## v?${escapeRe(version)}(?:\\s|[（(])`, 'm').test(text),
    `${label} 缺少版本 ${version} 的更新记录条目`,
  );
};

const isOfficialReleaseDownload = (value) => {
  if (/\\|%2f|%5c|\.\.|%2e/i.test(value)) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  return url.protocol === 'https:' && url.host === 'github.com' && !url.username && !url.password &&
    /^\/bfjnbvf\/kimi-code-monitor\/releases\/download\/[^/]+\/[^/]+$/.test(url.pathname);
};

test('桌面版本守卫：package.json 与 package-lock 一致且无 manifest.json', () => {
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(fs.existsSync(path.join(ROOT, 'manifest.json')), false);
});

test('桌面版本守卫：根 CHANGELOG 顶部条目对应 package.json.version，且 npm release 脚本存在', () => {
  assert.equal(topChangelogVersion(), `v${pkg.version}`);
  assert.equal(pkg.scripts.release, 'node scripts/release.mjs');
});

test('组件与 CLI 版本守卫：各自 CHANGELOG 覆盖自己的版本真源，不要求彼此或根版本相等', () => {
  for (const id of ['skill', 'panel', 'pet', 'preview', 'search']) {
    const component = readJson('components', id, 'component.json');
    const componentChangelog = fs.readFileSync(path.join(ROOT, 'components', id, 'CHANGELOG.md'), 'utf8');
    assertChangelogHasVersion(componentChangelog, component.version, `components/${id}/CHANGELOG.md`);
  }
  const cliVersion = readJson('src', 'cli-hud', 'version.json').version;
  const cliChangelog = fs.readFileSync(path.join(ROOT, 'src', 'cli-hud', 'CHANGELOG.md'), 'utf8');
  assertChangelogHasVersion(cliChangelog, cliVersion, 'src/cli-hud/CHANGELOG.md');
});

test('桥接过渡守卫：MAINTENANCE.md 4 个桥接字段与 release/bridge.json 严格一致（临时）', () => {
  assert.equal(maintenanceField('skill-version'), bridge.skillVersion);
  assert.equal(maintenanceField('patch-version'), bridge.patchVersion);
  assert.equal(topUpdateEntry(), bridge.skillVersion);
  assert.equal(topPatchEntry(), bridge.patchVersion);
  const topEntry = maintenance.split(/^## /m)[1] || '';
  assert.ok(topEntry.includes(`配套面板 ${bridge.patchVersion}`));

  const expectedSkillUrl = `https://github.com/bfjnbvf/kimi-code-monitor/releases/download/${bridge.tag}/${bridge.skillAsset}`;
  const expectedPatchUrl = `https://github.com/bfjnbvf/kimi-code-monitor/releases/download/${bridge.tag}/${bridge.patchAsset}`;
  assert.equal(maintenanceField('skill-download'), expectedSkillUrl);
  assert.equal(maintenanceField('patch-download'), expectedPatchUrl);
});

test('桥接过渡守卫：下载地址属于本仓库官方 Release（临时）', () => {
  assert.ok(isOfficialReleaseDownload(maintenanceField('skill-download')));
  assert.ok(isOfficialReleaseDownload(maintenanceField('patch-download')));
});

test('下载地址安全校验拒绝路径穿越、编码路径与非官方来源', () => {
  for (const value of [
    'https://github.com/bfjnbvf/kimi-code-monitor/releases/download/../../archive/refs/heads/main.zip',
    'https://github.com/bfjnbvf/kimi-code-monitor/releases/download/v3.6.0/%2e%2e%2fmain.zip',
    'https://github.com/bfjnbvf/kimi-code-monitor/releases/download/v3.6.0/a%2fb.zip',
    'https://example.com/bfjnbvf/kimi-code-monitor/releases/download/v3.6.0/skill.zip',
  ]) assert.equal(isOfficialReleaseDownload(value), false, value);
});

test('fork 面板镜像守卫：package.json 与 panel component、KCM_VERSION 一致', () => {
  const panelComponent = readJson('components', 'panel', 'component.json');
  assert.equal(pkg.version, panelComponent.version);
  const accounts = fs.readFileSync(path.join(ROOT, 'src/panel-app/patch/accounts.mjs'), 'utf8');
  const m = accounts.match(/const KCM_VERSION = '([^']+)'/);
  assert.ok(m, 'src/panel-app/patch/accounts.mjs 缺少 KCM_VERSION 常量');
  assert.equal(m[1], pkg.version);
});

test('fork 本地托管守卫：本地托管组件集合仅包含 skill 与 panel（新插件仍可在线装）', () => {
  const kcmctl = fs.readFileSync(path.join(ROOT, 'skill', 'scripts', 'kcmctl.mjs'), 'utf8');
  assert.match(kcmctl, /LOCAL_MANAGED_COMPONENTS = new Set\(\['skill', 'panel'\]\)/);
  assert.ok(fs.existsSync(path.join(ROOT, 'skill', 'fork-managed.json')));
  assert.ok(!fs.existsSync(path.join(ROOT, 'skill', 'MAINTENANCE')));
});

test('桌面版本守卫：README 中英当前面板版本字段与 package.json.version 一致', () => {
  const zh = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const en = fs.readFileSync(path.join(ROOT, 'README.en.md'), 'utf8');
  assert.ok(zh.includes(`目前面板版本为 **\`${pkg.version}\`**`), 'README「目前面板版本为」必须与 package.json.version 同步');
  assert.ok(zh.includes(`独立演进到当前 \`${pkg.version}\``), 'README 演进历史当前版本字段必须同步');
  assert.ok(en.includes(`current desktop panel version is **\`${pkg.version}\`**`), 'README.en 当前版本字段必须同步');
  assert.ok(en.includes(`independently evolved to \`${pkg.version}\``), 'README.en 演进历史当前版本字段必须同步');
});
