// 本地 fork 特色防降级守卫（合并上游后专门锁死容易被静默回退的口径与模块接线）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as KimiMetrics from '../src/metrics.js';
import { billingCycleRange } from '../src/billing-cycle.js';
import { payloadHash } from '../src/panel-app/patch/install.mjs';
import { payloadHash as doctorPayloadHash } from '../skill/scripts/doctor.mjs';

test('账期纯函数：本地时区锚点、短月钳制与非法值拒绝', () => {
  const midFeb = billingCycleRange(31, new Date(2026, 1, 15));
  assert.equal(midFeb.startKey, '2026-01-31', '2 月 15 日尚未到下月账点，当前期从 1 月 31 日起');
  assert.equal(midFeb.endKey, '2026-02-27');
  assert.equal(midFeb.nextResetKey, '2026-02-28', '2 月下期账点钳制到 28 号');
  const feb = billingCycleRange(31, new Date(2026, 1, 28));
  assert.equal(feb.startKey, '2026-02-28', '账单日当天进入新账期');
  assert.equal(feb.endKey, '2026-03-30');
  assert.equal(billingCycleRange(0, new Date()), null);
  assert.equal(billingCycleRange(32, new Date()), null);
  assert.equal(billingCycleRange('abc', new Date()), null);
});

test('上游算法吸收：公历日键区间按日连续（不受 DST 影响），日桶仍本地午夜', () => {
  assert.deepEqual(KimiMetrics.listDayKeysBetween('2026-03-07', '2026-03-10'), [
    '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10',
  ]);
  assert.deepEqual(KimiMetrics.listDayKeysBetween('2026-12-31', '2027-01-02'), [
    '2026-12-31', '2027-01-01', '2027-01-02',
  ]);
  assert.equal(KimiMetrics.usageDayKey(new Date(2026, 2, 8, 1, 30)).slice(0, 10), '2026-03-08', '本地凌晨日桶按本地日期');
});

test('上游算法吸收：模型桶聚合防 __proto__ 原型污染', () => {
  const models = {};
  KimiMetrics.addModelUsage(models, '__proto__', { inputOther: 10, output: 5 });
  KimiMetrics.addModelUsage(models, 'constructor', { inputOther: 3, output: 2 });
  assert.equal(Object.prototype.inputOther, undefined, 'Object.prototype 未被污染');
  assert.ok(Object.prototype.hasOwnProperty.call(models, '__proto__'));
  const rows = KimiMetrics.modelRows(models);
  assert.ok(rows.some((r) => (r.model || r[0]) === '__proto__'), '自有键 __proto__ 正常参与统计');
});

test('加油包口径：只认 amountLeft，面值 amount 不兜底；无加油包为 0', () => {
  assert.equal(KimiMetrics.boosterBalanceYuan({ status: 'STATUS_ACTIVE', balance: { amount: 70_000_000_000 } }), null, 'amount-only 不兜底面值');
  assert.equal(KimiMetrics.boosterBalanceYuan({ status: 'STATUS_DISABLED' }), 0);
  assert.equal(KimiMetrics.boosterBalanceYuan({ status: 'STATUS_ACTIVE', balance: { amountLeft: 500_000_000 } }), 5);
});

test('月卡恢复与布局保留：模块表含 quotaMonth，用户既有顺序不被打乱', () => {
  const raw = {
    version: 3,
    orderFull: ['header', 'quota5h', 'quotaWeek', 'usageChart'],
    orderMini: ['pet', 'quota5h', 'quotaWeek'],
  };
  const norm = KimiMetrics.normalizeWidgetConfig(raw);
  assert.ok(KimiMetrics.WIDGET_MODULE_IDS.includes('quotaMonth'));
  const allOrdered = [...norm.orderFull, ...norm.orderMini, ...norm.orderHidden];
  for (const id of ['header', 'quota5h', 'quotaWeek', 'usageChart']) assert.ok(allOrdered.includes(id), `原有模块 ${id} 不丢失`);
  const i0 = norm.orderMini.indexOf('pet');
  const i1 = norm.orderMini.indexOf('quota5h');
  const i2 = norm.orderMini.indexOf('quotaWeek');
  assert.ok(i0 >= 0 && i0 < i1 && i1 < i2, 'orderMini 既有模块相对顺序保留');
  assert.ok(norm.orderMini.includes('quotaMonth'), '月卡按规则补入');
});

test('载荷哈希排除：watcher 频繁改写 quota-accounts.js 不触发哈希漂移（安装器与 doctor 同口径）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-hash-guard-'));
  try {
    fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'loader.js'), 'console.log(1);\n');
    const h1 = payloadHash(dir);
    const dh1 = doctorPayloadHash(dir);
    fs.writeFileSync(path.join(dir, 'quota-accounts.js'), 'window.__kcmQuotaAccounts = {accounts:[{pct5h:1}]};\n');
    fs.writeFileSync(path.join(dir, 'pending-pet.js'), 'window.__kcmPendingPet = {installedAt:1};\n');
    assert.equal(payloadHash(dir), h1, 'install.mjs payloadHash 排除 quota-accounts.js 与 pending-pet.js');
    assert.equal(doctorPayloadHash(dir), dh1, 'doctor.mjs payloadHash 与安装器同口径');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loader 与 bridge 薄挂载：渠道额度快照 10s 轮询与 quotaAccounts 消息链存在', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const loader = fs.readFileSync(path.join(root, 'src', 'panel-app', 'patch', 'loader.js'), 'utf8');
  assert.match(loader, /\/kcm\/quota-accounts\.js[\s\S]{0,160}baseMs:\s*10_000/);
  const bridge = fs.readFileSync(path.join(root, 'src', 'panel-app', 'bridge.js'), 'utf8');
  assert.match(bridge, /createChannelQuota/);
});
