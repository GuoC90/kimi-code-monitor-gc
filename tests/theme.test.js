import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(__dirname, '..', 'content.css'), 'utf8');

test('状态色保留原版色板，文字与容器底色对齐宿主侧栏原生 token', () => {
  assert.match(css, /--ksb-green:\s*#16c456/);
  assert.match(css, /--ksb-orange:\s*#ff9500/);
  assert.match(css, /--ksb-danger:\s*#ff3849/);
  assert.match(css, /html\[data-color-scheme="dark"\]\s+#ksb-widget/);
  assert.match(css, /html\[data-color-scheme="system"\]\s+#ksb-widget/);
  // 状态色（绿/橙/红）与选中色仍用 KCM 自身色板；文字、悬停、分隔线与浮层表面
  // 复用宿主 --color-text* / --color-hover / --color-line / --color-surface-raised，
  // 使面板在桌面左栏（含 macOS vibrancy）中原生融入并自动跟随宿主明暗主题。
  const widgetCss = css.slice(css.indexOf('===== Kimi Web Status Widget ====='));
  assert.doesNotMatch(widgetCss, /var\(--color-(?:success|warning|danger|selected)/);
});
