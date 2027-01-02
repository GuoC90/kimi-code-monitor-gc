// panel-app/shims.js 单元测试：chrome.storage.local 替代实现的入参语义
// （Node 环境无 localStorage，模块自动退化到内存存储——正好隔离测试）。
import test from 'node:test';
import assert from 'node:assert/strict';

import '../src/panel-app/shims.js';

test('shims storage.local：字符串/数组/对象默认值三种入参', async () => {
  await chrome.storage.local.set({ 'kimi-statusbar.test': 42 });
  assert.deepEqual(await chrome.storage.local.get('kimi-statusbar.test'), { 'kimi-statusbar.test': 42 });
  assert.deepEqual(await chrome.storage.local.get(['kimi-statusbar.test', 'missing']), { 'kimi-statusbar.test': 42 });
  // 对象形态：存在的键给值，缺席的键回填默认值（与 chrome.storage 语义一致）
  assert.deepEqual(
    await chrome.storage.local.get({ 'kimi-statusbar.test': 0, 'missing': 'fallback' }),
    { 'kimi-statusbar.test': 42, 'missing': 'fallback' },
    '对象入参的默认值应在键缺席时回填'
  );
});

test('shims storage.local.get(null)：只返回面板前缀键，不混入宿主数据', async () => {
  await chrome.storage.local.set({ 'kimi-statusbar.test2': 1, 'host.session.token': 'secret' });
  const all = await chrome.storage.local.get(null);
  assert.equal(all['kimi-statusbar.test2'], 1);
  assert.ok(Object.keys(all).every((k) => k.startsWith('kimi-statusbar.') || k.startsWith('kimiCli')));
  assert.deepEqual(await chrome.storage.local.get(), all, 'undefined 入参与 null 同口径');
});

test('shims storage.local.clear：有意的 noop（共享 localStorage，全清会误删宿主数据）', async () => {
  await chrome.storage.local.set({ 'kimi-statusbar.test3': 'keep' });
  await chrome.storage.local.clear();
  assert.deepEqual(
    await chrome.storage.local.get('kimi-statusbar.test3'),
    { 'kimi-statusbar.test3': 'keep' },
    'clear 不应删任何键'
  );
});

test('shims storage.local.remove：按名删除', async () => {
  await chrome.storage.local.set({ 'kimi-statusbar.test4': 'x' });
  await chrome.storage.local.remove('kimi-statusbar.test4');
  assert.deepEqual(await chrome.storage.local.get('kimi-statusbar.test4'), {});
});
