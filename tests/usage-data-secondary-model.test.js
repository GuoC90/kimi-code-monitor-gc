import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { createIndexedDBMock } from './helpers/indexeddb-mock.js';
import * as KimiCliUsage from '../src/cli-usage.js';
import { usageDayKey } from '../src/metrics.js';

const storageData = new Map();
let runtimeSendMessage = async () => ({ ok: false });

globalThis.indexedDB = createIndexedDBMock();
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.location = { protocol: 'http:', hostname: 'localhost', port: '58627' };
globalThis.chrome = {
  runtime: {
    id: 'usage-data-secondary-model',
    getURL: (p) => `chrome-extension://test/${p}`,
    async openOptionsPage() {},
    async sendMessage(msg) { return runtimeSendMessage(msg); }
  },
  permissions: { onRemoved: { addListener() {} } },
  tabs: {
    async query() { return []; },
    async sendMessage() {}
  },
  storage: {
    local: {
      async get(keys) {
        if (keys == null) return Object.fromEntries(storageData);
        const list = Array.isArray(keys) ? keys : [keys];
        const out = {};
        for (const key of list) {
          if (storageData.has(key)) out[key] = storageData.get(key);
        }
        return out;
      },
      async set(items) {
        for (const [key, value] of Object.entries(items)) storageData.set(key, value);
      },
      async remove(keys) {
        for (const key of (Array.isArray(keys) ? keys : [keys])) storageData.delete(key);
      }
    }
  }
};

const { panel, noteAgentUsage, resetMetrics, resetSessionAgents } = await import('../src/content/panel-state.js');
const { loadUsageDaily, initUsageDaily } = await import('../src/content/usage-daily.js');
const { renderAgents } = await import('../src/content/render.js');
const { installBridge, markBridgeReady } = await import('../src/panel-app/bridge.js');

initUsageDaily({ isDisposed: () => false });

const SECONDARY_KEY = KimiCliUsage.SECONDARY_MODEL_STORAGE_KEY;
const TODAY = usageDayKey(new Date());

beforeEach(async () => {
  storageData.clear();
  runtimeSendMessage = async () => ({ ok: false });
  panel.els = null;
  resetMetrics();
  panel.usageDailyCache = {};
  panel.usageHourlyCache = {};
  panel.cliUsageConnected = false;
  panel.secondaryModelName = '';
  storageData.clear();
});

test('loadUsageDaily 仅在已连接时采用存储中的次级模型名', async () => {
  storageData.set(SECONDARY_KEY, 'stale-secondary');
  storageData.set(KimiCliUsage.DAILY_STORAGE_KEY, { [TODAY]: { input: 100, output: 10, cacheRead: 0 } });
  storageData.set(KimiCliUsage.HOURLY_STORAGE_KEY, {});

  runtimeSendMessage = async (msg) => msg?.type === 'cli.usage.status'
    ? { ok: true, connected: true, canRefresh: false }
    : { ok: false };
  await loadUsageDaily();
  assert.equal(panel.secondaryModelName, 'stale-secondary');
  assert.equal(panel.usageDailyCache[TODAY].input, 100);

  // 权限被撤销 / 已断开：即使存储里还有旧值也不采用
  runtimeSendMessage = async (msg) => msg?.type === 'cli.usage.status'
    ? { ok: true, connected: false, canRefresh: false }
    : { ok: false };
  await loadUsageDaily();
  assert.equal(panel.secondaryModelName, '');
  assert.deepEqual(panel.usageDailyCache, {});

  // 非本机敏感端口：直接清空
  panel.secondaryModelName = 'in-memory-secondary';
  globalThis.location = { protocol: 'https:', hostname: 'code-rc.kimi.com', port: '' };
  try {
    await loadUsageDaily();
    assert.equal(panel.secondaryModelName, '');
  } finally {
    globalThis.location = { protocol: 'http:', hostname: 'localhost', port: '58627' };
  }

  // 状态查询异常：同样清空
  panel.secondaryModelName = 'in-memory-secondary';
  runtimeSendMessage = async () => { throw new Error('SW unavailable'); };
  await loadUsageDaily();
  assert.equal(panel.secondaryModelName, '');
});

test('状态查询失败时清空次级模型状态并重绘代理行，DOM 不残留旧回退模型名', async () => {
  const agentsList = { innerHTML: '' };
  panel.els = { agentsList };
  try {
    noteAgentUsage('agent-1', '__secondary__', { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0 });
    panel.cliUsageConnected = true;
    panel.secondaryModelName = 'stale-secondary';
    renderAgents();
    assert.match(agentsList.innerHTML, /stale-secondary/);

    runtimeSendMessage = async () => { throw new Error('SW unavailable'); };
    await loadUsageDaily();

    assert.equal(panel.cliUsageConnected, false);
    assert.equal(panel.secondaryModelName, '');
    assert.doesNotMatch(agentsList.innerHTML, /stale-secondary/);
    assert.match(agentsList.innerHTML, /子代理/);
  } finally {
    panel.els = null;
    resetSessionAgents();
  }
});

test('bridge 的 usageDaily 消息仅在连接态设置次级模型名', () => {
  installBridge();
  markBridgeReady();
  try {
    globalThis.__kcm.push({ v: 1, type: 'usageDaily', daily: {}, connected: true, secondaryModel: 'step-5' });
    assert.equal(panel.secondaryModelName, 'step-5');

    globalThis.__kcm.push({ v: 1, type: 'usageDaily', daily: {}, connected: true });
    assert.equal(panel.secondaryModelName, '');

    globalThis.__kcm.push({ v: 1, type: 'usageDaily', daily: {}, connected: true, secondaryModel: 'step-5' });
    globalThis.__kcm.push({ v: 1, type: 'usageDaily', daily: {}, connected: false, secondaryModel: 'step-5' });
    assert.equal(panel.secondaryModelName, '');
  } finally {
    panel.cliUsageConnected = false;
    panel.secondaryModelName = '';
    panel.usageDailyCache = {};
    panel.usageHourlyCache = {};
  }
});
