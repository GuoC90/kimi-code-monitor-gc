import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  MODEL_ROW_PREFIXES,
  aliasFromDropdownRowKey,
  isValidChannelAlias,
  readOpenDropdownAlias
} from '../src/usage-center/model-channel-source.js';

test('aliasFromDropdownRowKey：只剥首个合法前缀，保留含空格与前缀的完整模型 alias，拒绝功能行', () => {
  assert.deepEqual(MODEL_ROW_PREFIXES, ['provider:', 'recent:', 'search:']);
  assert.equal(aliasFromDropdownRowKey('provider:Kimi For Coding/k3.2-flash'), 'Kimi For Coding/k3.2-flash');
  assert.equal(aliasFromDropdownRowKey('recent:kimi-code/k3.2-flash'), 'kimi-code/k3.2-flash');
  assert.equal(aliasFromDropdownRowKey('search:DeepSeek/deepseek-flash'), 'DeepSeek/deepseek-flash');
  assert.equal(aliasFromDropdownRowKey('recent:provider:weird/model'), 'provider:weird/model');
  assert.equal(aliasFromDropdownRowKey('action:provider'), '');
  assert.equal(aliasFromDropdownRowKey('option:foo'), '');
  assert.equal(aliasFromDropdownRowKey('provider:'), '');
  assert.equal(aliasFromDropdownRowKey(''), '');
  assert.equal(aliasFromDropdownRowKey(null), '');
  assert.equal(aliasFromDropdownRowKey(undefined), '');
});

test('isValidChannelAlias：要求含 / 的非空 alias，knownAliases 非空时必须在列表内', () => {
  assert.equal(isValidChannelAlias('Kimi For Coding/k3.2-flash', ['Kimi For Coding/k3.2-flash']), true);
  assert.equal(isValidChannelAlias('kimi-code/k3.2-flash', []), true);
  assert.equal(isValidChannelAlias('kimi-code/k3.2-flash', null), true);
  assert.equal(isValidChannelAlias('other/k3', ['kimi-code/k3.2-flash']), false);
  assert.equal(isValidChannelAlias('K3.2 Flash', []), false);
  assert.equal(isValidChannelAlias('bad\n/model', []), false);
  assert.equal(isValidChannelAlias('', []), false);
  assert.equal(isValidChannelAlias(null, []), false);
});

test('readOpenDropdownAlias：provider 行优先于 recent，只认 aria-checked=true，跳过未知 alias 与键盘焦点行', () => {
  const dom = new JSDOM(`<!DOCTYPE html><body>
    <div class="mqs-list" role="radiogroup">
      <button class="mqs-row is-active" role="radio" aria-checked="false" data-row-key="provider:other/wrong"></button>
      <button class="mqs-row" role="radio" aria-checked="true" data-row-key="action:provider"></button>
      <button class="mqs-row" role="radio" aria-checked="true" data-row-key="recent:kimi-code/k3.2-flash"></button>
      <button class="mqs-row" role="radio" aria-checked="true" data-row-key="provider:Kimi For Coding/k3.2-flash"></button>
    </div>
    <button class="mqs-row" role="radio" aria-checked="true" data-provider-id="DeepSeek"></button>
  </body>`);
  const doc = dom.window.document;
  const isKnown = (a) => isValidChannelAlias(a, ['kimi-code/k3.2-flash', 'Kimi For Coding/k3.2-flash']);
  assert.equal(readOpenDropdownAlias(doc, { isKnown }), 'Kimi For Coding/k3.2-flash');

  doc.querySelector('[data-row-key="provider:Kimi For Coding/k3.2-flash"]').setAttribute('aria-checked', 'false');
  assert.equal(readOpenDropdownAlias(doc, { isKnown }), 'kimi-code/k3.2-flash');

  doc.querySelector('[data-row-key="recent:kimi-code/k3.2-flash"]').setAttribute('aria-checked', 'false');
  assert.equal(readOpenDropdownAlias(doc, { isKnown }), '');

  const onlyUnknown = new JSDOM('<button class="mqs-row" role="radio" aria-checked="true" data-row-key="provider:unknown/x"></button>').window.document;
  assert.equal(readOpenDropdownAlias(onlyUnknown, { isKnown }), '');
});
