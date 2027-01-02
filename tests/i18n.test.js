import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { t, statusText, getLocale, syncLocaleFromPage, LOCALE_MIRROR_STORAGE_KEY } from '../src/i18n.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const i18nSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'i18n.js'), 'utf8');

// 测试在 node 环境跑：无 localStorage/navigator，syncLocaleFromPage 回退默认为 zh
//（navigator 存在时为 en-US，需注意顺序）

test('默认中文：t() 原样返回中文键', () => {
  // 前一个测试可能切到英文，先重置回中文
  globalThis.localStorage = { getItem: () => 'zh' };
  syncLocaleFromPage();
  assert.equal(getLocale(), 'zh');
  assert.equal(t('输入'), '输入');
  assert.equal(statusText('idle'), '空闲');
});

test('英文：t() 查 EN 表，缺失键回退中文原文', () => {
  globalThis.localStorage = { getItem: () => 'en' };
  const changed = syncLocaleFromPage();
  assert.equal(changed, true);
  assert.equal(getLocale(), 'en');
  assert.equal(t('输入'), 'Input');
  assert.equal(t('缓存命中'), 'Cache hit');
  assert.equal(statusText('thinking'), 'Thinking');
  assert.equal(t('没有翻译的键'), '没有翻译的键');
});

test('占位符替换：两种语言都生效', () => {
  globalThis.localStorage = { getItem: () => 'en' };
  syncLocaleFromPage();
  assert.equal(t('{totalMin}分钟后重置', { totalMin: 45 }), 'Resets in 45m');
  globalThis.localStorage = { getItem: () => 'zh' };
  syncLocaleFromPage();
  assert.equal(t('{totalMin}分钟后重置', { totalMin: 45 }), '45分钟后重置');
});

test('kimi-locale 缺失时回退浏览器语言；切回中文', () => {
  globalThis.localStorage = { getItem: () => null };
  syncLocaleFromPage();
  // node 的 navigator.language 为 en-US → en；jsdom 测试显式锁定 zh 不受影响
  const expected = globalThis.navigator?.language?.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  assert.equal(getLocale(), expected);
  globalThis.localStorage = { getItem: () => 'zh' };
  syncLocaleFromPage();
  assert.equal(getLocale(), 'zh');
});

test('语言变化时镜像到 chrome.storage', () => {
  // 镜像键名与写入逻辑
  assert.equal(LOCALE_MIRROR_STORAGE_KEY, 'kimi-statusbar.locale');
  assert.match(i18nSource, /chrome\.storage\.local\.set\(\{ \[LOCALE_MIRROR_STORAGE_KEY\]: next \}\)/);
  // 读取的是 Kimi Web 的语言设置键
  assert.match(i18nSource, /getItem\(PAGE_LOCALE_KEY\)/);
  assert.match(i18nSource, /PAGE_LOCALE_KEY = 'kimi-locale'/);
});

test('面板字符串迁移到位：render/widget 均走 t()', () => {
  const render = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'render.js'), 'utf8');
  const widget = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'widget-structure.js'), 'utf8');
  assert.match(render, /import \{ t, statusText, getLocale \} from '\.\.\/i18n\.js'/);
  assert.match(widget, /import \{ t \} from '\.\.\/i18n\.js'/);
  // MODULE_HTML 惰性化（热切换语言时重建结构能取到新语言）
  assert.match(widget, /input: \(\) => `/);
  assert.match(widget, /MODULE_HTML\[id\]\(\)/);
});

test('上下文消歧：[close]关闭 英文 Close，开关态 关闭 英文 Off，中文都显示 关闭', () => {
  globalThis.localStorage = { getItem: () => 'zh' };
  syncLocaleFromPage();
  assert.equal(t('[close]关闭'), '关闭');
  assert.equal(t('关闭'), '关闭');
  globalThis.localStorage = { getItem: () => 'en' };
  syncLocaleFromPage();
  assert.equal(t('[close]关闭'), 'Close');
  assert.equal(t('关闭'), 'Off');
  globalThis.localStorage = { getItem: () => 'zh' };
  syncLocaleFromPage();
});
