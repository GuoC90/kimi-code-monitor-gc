import test from 'node:test';
import assert from 'node:assert/strict';
import { formatYuanFromNano, formatCompactTokens, formatInt } from '../src/usage-center/format.js';

test('formatYuanFromNano 用整数精确格式化纳元金额，浮点无漂移', () => {
  assert.equal(formatYuanFromNano(0, { minDigits: 2 }), '0.00');
  assert.equal(formatYuanFromNano(12_340_000_000, { minDigits: 2 }), '12.34');
  assert.equal(formatYuanFromNano(12_340_000_000), '12.34');
  // 0.0123456 元 = 12_345_600 纳元，默认 maxDigits=6 半进位到 6 位小数
  assert.equal(formatYuanFromNano(12_345_600), '0.012346');
  // 123.4567 元 = 123_456_700_000 纳元，4 位小数 ≤ maxDigits 原样保留
  assert.equal(formatYuanFromNano(123_456_700_000), '123.4567');
  assert.equal(formatYuanFromNano(-5_000_000_000, { minDigits: 2 }), '0.00');
  assert.equal(formatYuanFromNano(Number.NaN, { minDigits: 2 }), '0.00');
});

test('formatYuanFromNano 极小正数在 maxDigits 范围内精确表达避免假 0，半进位正确', () => {
  // 20 纳元 = 0.00000002 元（8 位小数），maxDigits=8 时精确表达不抹零
  assert.equal(formatYuanFromNano(20, { minDigits: 4, maxDigits: 8 }), '0.00000002');
  assert.equal(formatYuanFromNano(1, { minDigits: 4, maxDigits: 8 }), '0.000000001');
  assert.equal(formatYuanFromNano(1), '0.000000001');
  // 0.00005 元 = 50_000 纳元，限定 4 位小数半进位为 0.0001
  assert.equal(formatYuanFromNano(50_000, { minDigits: 4, maxDigits: 4 }), '0.0001');
  // 0.0015 元 = 1_500_000 纳元
  assert.equal(formatYuanFromNano(1_500_000, { minDigits: 4, maxDigits: 4 }), '0.0015');
});

test('formatYuanFromNano 支持 BigInt 纳元输入不丢精度', () => {
  const big = 9007199254740993n * 1_000_000_000n;
  const s = formatYuanFromNano(big, { minDigits: 2, maxDigits: 2 });
  assert.equal(s, '9007199254740993.00');
});

test('formatCompactTokens 千位以上一位小数 k、百万位 M、不足千整数', () => {
  assert.equal(formatCompactTokens(0), '0');
  assert.equal(formatCompactTokens(842), '842');
  assert.equal(formatCompactTokens(42100), '42.1k');
  assert.equal(formatCompactTokens(1000), '1k');
  assert.equal(formatCompactTokens(1250000), '1.25M');
  assert.equal(formatCompactTokens(1000000), '1M');
});

test('formatInt 输出千分位整数并安全处理非法值', () => {
  assert.equal(formatInt(1234567), '1,234,567');
  assert.equal(formatInt(0), '0');
  assert.equal(formatInt(-1), '0');
});


test('formatCompactTokens 百万级大数带千分位逗号', () => {
  assert.equal(formatCompactTokens(10924000000), '10,924M');
  assert.equal(formatCompactTokens(1360400000), '1,360.4M');
});

