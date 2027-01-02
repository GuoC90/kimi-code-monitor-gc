import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UC_SCHEMA_VERSION,
  UC_DB_NAME,
  UC_SETTINGS_KEY,
  B,
  BUCKET_KEYS,
  SCOPES,
  DEFAULT_UC_SETTINGS,
  MAX_TURN_WINDOW,
  PRICE_BOOK_VERSION,
  SELECTORS,
  normalizeUcSettings
} from '../src/usage-center/contracts.js';
import { getMessages, messagesZh, messagesEn } from '../src/usage-center/messages.js';

test('契约常量满足冻结值与存储隔离要求', () => {
  assert.equal(UC_SCHEMA_VERSION, 4);
  assert.equal(UC_DB_NAME, 'kcm-usage-center');
  assert.notEqual(UC_DB_NAME, 'kimi-code-monitor', '使用独立 IndexedDB 库名，避免触发既有库版本升级冲突');
  assert.equal(typeof UC_SETTINGS_KEY, 'string');
  assert.deepEqual(BUCKET_KEYS, ['inputOther', 'inputCacheRead', 'inputCacheCreation', 'output']);
  assert.deepEqual(B, { INPUT_OTHER: 0, CACHE_READ: 1, CACHE_WRITE: 2, OUTPUT: 3 });
  assert.deepEqual(Object.keys(SCOPES).sort(), ['PREDICTION', 'SESSION', 'TURN_MAIN', 'TURN_SUB', 'UNASSIGNED']);
  assert.equal(MAX_TURN_WINDOW, 100);
  assert.equal(PRICE_BOOK_VERSION, 'deepseek-public-cny-2026-12-24');
});

test('默认设置符合已批准口径，normalizeUcSettings 拒绝非法值并补齐默认（含 policyMode 枚举）', () => {
  assert.deepEqual(DEFAULT_UC_SETTINGS, {
    footerCostEnabled: true,
    footerSubTokensEnabled: true,
    footerSubLatestOnly: true,
    footerIncludeHistoryCost: false,
    composerDockEnabled: true,
    reminderEnabled: true,
    policyMode: 'balanced'
  });
  assert.deepEqual(normalizeUcSettings(null), DEFAULT_UC_SETTINGS);
  assert.deepEqual(normalizeUcSettings({
    footerIncludeHistoryCost: true, reminderEnabled: 'yes', hack: 1, policyMode: 'weird'
  }), {
    ...DEFAULT_UC_SETTINGS,
    footerIncludeHistoryCost: true
  });
  assert.equal(normalizeUcSettings({ policyMode: 'steady' }).policyMode, 'steady');
  assert.equal(normalizeUcSettings({ policyMode: 'saving' }).policyMode, 'saving');
  assert.equal(normalizeUcSettings({ policyMode: 123 }).policyMode, 'balanced');
});

test('桌面宿主选择器基于已核实的类名', () => {
  assert.equal(SELECTORS.sidebarRoot, 'aside.side');
  assert.equal(SELECTORS.sidebarActions, '.sidebar-actions');
  assert.equal(SELECTORS.turnAnchor, '.a-msg.turn-anchor[data-turn-id]');
  assert.equal(SELECTORS.turnFooter, '.a-msg-ft');
  assert.equal(SELECTORS.composerCard, '.composer-card');
});

test('中英消息字典 key 完全对称且不含职能路由入口文案', () => {
  const zhKeys = Object.keys(messagesZh).sort();
  const enKeys = Object.keys(messagesEn).sort();
  assert.deepEqual(zhKeys, enKeys);
  assert.ok(zhKeys.length >= 40);
  const allZh = Object.values(messagesZh).join(' ');
  assert.ok(!allZh.includes('职能路由'));
  assert.equal(getMessages('zh'), messagesZh);
  assert.equal(getMessages('en'), messagesEn);
  assert.equal(getMessages('en-US'), messagesEn);
});
