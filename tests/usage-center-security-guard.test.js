import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UC_DIR = path.join(ROOT, 'src', 'usage-center');

export function findSecurityViolations(source, label = '') {
  const violations = [];
  const rules = [
    [/from\s+['"]node:(fs|child_process|os|path|http|net)['"]/, '浏览器模块禁止 node: 系统/子进程/fs 导入'],
    [/require\(\s*['"]node:/, '禁止 require node 系统模块'],
    [/from\s+['"](react|react-dom|zod|@deepseek-ai\/[^'"]*|@deepseek\/[^'"]*|cordis)['"]/, '禁止引入 React/zod/DSH 宿主/cordis 依赖'],
    [/server\.token/, '禁止引用 server.token 文件路径或文件名'],
    [/Authorization\s*:/, '禁止手动拼 Authorization 请求头（由 Electron 主进程注入）'],
    [/api_key\s*:\s*[^,}\s]/, '返回对象/字面量不得写 api_key 字段'],
    [/fetch\s*\([^)]*config\.toml/, '禁止在页面 fetch config.toml'],
    [/UserPromptSubmit|PreToolUse|SessionHeartbeat/, '页面中心模块不得注册或涉及全局 hook 事件'],
    [/innerHTML\s*=/, '禁止 innerHTML 赋值（防 XSS 与 scoped 污染）'],
    [/['"`][^'"`]*职能路由[^'"`]*['"`]/, 'UI 字符串字面量中不得包含职能路由入口或逻辑文案']
  ];
  for (const [re, msg] of rules) {
    if (re.test(source)) violations.push(`${label}: ${msg}`);
  }
  return violations;
}

test('安全守卫规则器自校验：干净代码不误报，违规代码能识别', () => {
  assert.deepEqual(findSecurityViolations("export const a = 1; fetch(url, { headers: { Range: 'bytes=0-1' } });"), []);
  assert.ok(findSecurityViolations("import fs from 'node:fs'").length > 0);
  assert.ok(findSecurityViolations("import { z } from 'zod'").length > 0);
  assert.ok(findSecurityViolations("read('server.token')").length > 0);
  assert.ok(findSecurityViolations("headers: { Authorization: 'Bearer x' }").length > 0);
  assert.ok(findSecurityViolations("el.innerHTML = userText").length > 0);
  assert.ok(findSecurityViolations("label: '职能路由'").length > 0);
});

test('src/usage-center 全部源文件通过安全与依赖守卫', () => {
  const files = fs.readdirSync(UC_DIR).filter((f) => f.endsWith('.js')).sort();
  assert.ok(files.length >= 12);
  const allViolations = [];
  for (const file of files) {
    const src = fs.readFileSync(path.join(UC_DIR, file), 'utf8');
    allViolations.push(...findSecurityViolations(src, file));
  }
  assert.deepEqual(allViolations, []);
});

test('package.json 零新增运行时依赖与构建依赖', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies, undefined, '不新增 dependencies');
  assert.deepEqual(Object.keys(pkg.devDependencies || {}).sort(), ['esbuild', 'eslint', 'jsdom']);
});

test('上游 panel-app.js 薄挂载顺序：先派发 kcm:panel-ready 与 startDirectMode，再挂载用量中心，且挂载带 try/catch 隔离', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'panel-app.js'), 'utf8');
  const iDirect = src.indexOf('startDirectMode()');
  const iReady = src.indexOf("new Event('kcm:panel-ready')");
  const iMount = src.indexOf('mountUsageCenterEntry()');
  assert.ok(iDirect > 0 && iReady > iDirect && iMount > iReady, '挂载顺序必须位于直连与就绪信号之后');
  const mountBlock = src.slice(iMount - 120, iMount + 220);
  assert.ok(mountBlock.includes('try {'), '薄挂载必须 try 包裹');
  assert.ok(mountBlock.includes('catch'), '薄挂载必须有 catch 兜底');
  // 上游入口除 import 与末尾薄挂载外，不出现 usage-center 内部实现细节
  const occurrences = src.split('usage-center').length - 1;
  assert.ok(occurrences <= 2, `上游入口引用用量中心应仅 import + 调用（实际 ${occurrences} 处字符串出现）`);
});

test('Node 扫描工具不改 config.toml，只写 usage-daily 与自身缓存文件', () => {
  const scan = fs.readFileSync(path.join(ROOT, 'src', 'panel-app', 'patch', 'scan.mjs'), 'utf8');
  assert.ok(!/writeFile\w*\([^)]*config\.toml/.test(scan));
  assert.match(scan, /scan-index-cache\.json/);
  const refresh = fs.readFileSync(path.join(ROOT, 'src', 'panel-app', 'patch', 'refresh-stats.mjs'), 'utf8');
  assert.match(refresh, /REFRESH_INTERVAL_MS\s*=\s*5\s*\*\s*60_000/);
});


test('page-styles 不使用宿主不存在的 --color-text-2 变量', () => {
  const css = fs.readFileSync(path.join(UC_DIR, 'page-styles.js'), 'utf8');
  assert.ok(!css.includes('--color-text-2'), 'page-styles 不应引用宿主不存在的 --color-text-2');
  assert.ok(css.includes('--color-text-muted'), 'page-styles 应使用宿主存在的 --color-text-muted');
});

