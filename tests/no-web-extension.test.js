import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function exists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

test('浏览器扩展端源码、配置与打包入口已彻底删除', () => {
  const forbidden = [
    'manifest.json', 'popup.html', 'popup.css', 'rules',
    'src/background.js', 'src/background', 'src/popup.js', 'src/popup', 'src/content.js',
    'src/content/bookmarks.js', 'src/content/bookmarks',
    'src/tidy-rules.js', 'src/share-card.js', 'src/cli-server-scan.js',
    'scripts/pack-web.mjs', 'scripts/pack-web.sh', 'releases/web'
  ];
  const present = forbidden.filter(exists);
  assert.deepEqual(present, [], `应删除的浏览器扩展文件仍存在：${present.join(', ')}`);
});

test('桌面入口与用量中心递归本地 import 闭包全部指向现存文件', () => {
  const seen = new Set();
  const stack = [path.join(ROOT, 'src', 'panel-app.js')];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    assert.ok(fs.existsSync(file), `依赖文件缺失：${file}`);
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](\.[^'"]+)['"]/g)) {
      const resolved = path.resolve(path.dirname(file), m[1]);
      stack.push(path.extname(resolved) ? resolved : `${resolved}.js`);
    }
  }
  assert.ok(seen.size >= 20, '桌面闭包模块数量合理');
});

test('package/build/release 脚本不再含 Web 扩展打包或发版分支', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['pack:web'], undefined);
  const buildSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'build.mjs'), 'utf8');
  assert.doesNotMatch(buildSrc, /src\/(content|background|popup)\.js/);
  const releaseSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'release.mjs'), 'utf8');
  assert.doesNotMatch(releaseSrc, /packWeb|pack-web|manifest\.json/);
});

test('桌面核心资源保留且 CI 与根 README 无浏览器扩展包名残留', () => {
  assert.ok(exists('content.css'), '桌面补丁注入的 content.css 必须保留');
  assert.ok(exists('src/metrics.js'));
  assert.ok(exists('src/cli-hud/hud.mjs'));
  for (const rel of ['.github/workflows/ci.yml', 'README.md', 'README.en.md']) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!txt.includes('kimi-code-monitor-web-'), `${rel} 不应再引用浏览器扩展 zip`);
    assert.ok(!txt.includes('pack:web'), `${rel} 不应再引用 pack:web`);
  }
});
