// 构建脚本：把桌面面板入口 src/panel-app.js 打成 iife bundle（桌面补丁使用）。
// 浏览器扩展端已于 v4.0.1.14 移除；CLI HUD 与桌面补丁包由各自构建脚本负责。
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

await build({
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  sourcemap: false,
  logLevel: 'info',
  entryPoints: [path.join(ROOT, 'src/panel-app.js')],
  outfile: path.join(ROOT, 'dist/panel-app.js')
});
