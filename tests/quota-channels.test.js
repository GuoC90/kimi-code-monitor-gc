import test from 'node:test';
import assert from 'node:assert/strict';
import { createChannelQuota } from '../src/panel-app/quota-channels.js';

const FRESH_FETCH_AT = Date.now() - 30_000;
const OLD_FETCH_AT = Date.now() - 10 * 60_000;

function makeHarness() {
  const panel = {
    lastQuotaPct: { '5h': 11, week: 22, month: 50 },
    quotaResetAt: { '5h': 1001, week: 2002, month: 3003 },
    quotaFetchedAt: FRESH_FETCH_AT,
    lastWallet: null
  };
  const calls = [];
  const lastByPrefix = {};
  const domain = createChannelQuota({
    panel,
    t: (s) => s,
    renderQuotaAccounts: (prefix, rows) => {
      calls.push({ prefix, rows });
      lastByPrefix[prefix] = rows;
    },
    updateBalanceAccounts: () => {},
    updateBalance: () => {}
  });
  return { panel, calls, lastByPrefix, domain };
}

const secondary = {
  id: 'provider:KFC',
  label: 'Kimi For Coding',
  pct5h: 1, reset5hMs: 5001,
  pctWeek: 12, resetWeekMs: 12002,
  pctMonth: 66.5, resetMonthMs: 66003,
  needsReauth: false,
  fetchedAt: FRESH_FETCH_AT
};

test('createChannelQuota：有副渠道时 5h/week/month 都组装主+副两行，month 用 pctMonth/resetMonthMs', () => {
  const { lastByPrefix, domain } = makeHarness();
  domain.push({ accounts: [secondary] });

  assert.equal(lastByPrefix['5h'].length, 2);
  assert.equal(lastByPrefix.week.length, 2);
  assert.ok(Array.isArray(lastByPrefix.month), 'month 必须渲染多账号行');
  assert.equal(lastByPrefix.month.length, 2);
  assert.equal(lastByPrefix.month[0].id, 'kimi-current');
  assert.equal(lastByPrefix.month[0].pct, 50);
  assert.equal(lastByPrefix.month[0].resetMs, 3003);
  assert.equal(lastByPrefix.month[0].stale, false, '5 分钟内的主行读数为新鲜 stale=false');
  assert.deepEqual(lastByPrefix.month[1], {
    id: 'provider:KFC',
    label: 'Kimi For Coding',
    pct: 66.5,
    resetMs: 66003,
    needsReauth: false,
    fetchedAt: FRESH_FETCH_AT,
    stale: false
  });
});

test('createChannelQuota：副渠道清空时三组额度都还原空数组（单账号视图）', () => {
  const { lastByPrefix, domain } = makeHarness();
  domain.push({ accounts: [secondary] });
  domain.push({ accounts: [] });

  assert.deepEqual(lastByPrefix['5h'], []);
  assert.deepEqual(lastByPrefix.week, []);
  assert.deepEqual(lastByPrefix.month, []);
});

test('createChannelQuota：副行缺月字段时 pct/resetMs 为 null；onMainQuotaUpdated 同步刷新 month 主行', () => {
  const { panel, lastByPrefix, domain } = makeHarness();
  domain.push({ accounts: [{ id: 'p', label: '副', pct5h: 1 }] });
  assert.equal(lastByPrefix.month[1].pct, null);
  assert.equal(lastByPrefix.month[1].resetMs, null);

  panel.lastQuotaPct.month = 58;
  panel.quotaResetAt.month = 3333;
  domain.onMainQuotaUpdated();
  assert.equal(lastByPrefix.month[0].pct, 58);
  assert.equal(lastByPrefix.month[0].resetMs, 3333);
});

test('createChannelQuota：stale 标记与 bridge-feed 同口径（>5 分钟未更新或需重授权标 stale=true，主行 quotaFetchedAt 缺失亦标 stale）', () => {
  const { panel, lastByPrefix, domain } = makeHarness();
  domain.push({ accounts: [{ ...secondary, fetchedAt: OLD_FETCH_AT }] });
  assert.equal(lastByPrefix['5h'][1].stale, true, '超过 5 分钟未更新的副渠道行 stale=true');
  assert.equal(lastByPrefix['5h'][0].stale, false, '主行新鲜时 stale=false');

  domain.push({ accounts: [{ ...secondary, needsReauth: true }] });
  assert.equal(lastByPrefix.month[1].stale, true, 'needsReauth=true 副行 stale=true');

  panel.quotaFetchedAt = null;
  domain.onMainQuotaUpdated();
  assert.equal(lastByPrefix['5h'][0].stale, true, '主行 quotaFetchedAt 为 null 时 stale=true');
});
