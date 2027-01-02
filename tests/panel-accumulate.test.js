// accumulate.js 单元测试：按天自积累（localStorage 桩）+ 与安装器文件的按天取大合并。
// 模块级内存缓存靠 resetAccumulatedCache() 复位，用例之间不共享状态。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';

import {
  noteStepUsage,
  mergeDaily,
  hasAccumulated,
  resetAccumulatedCache,
  flushAccumulated,
  syncAccumulatedFromStorage,
  accumulatedRevision
} from '../src/panel-app/accumulate.js';

function freshStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
  resetAccumulatedCache();
  return map;
}

// 用例可能挂起 2s 写盘防抖，收尾统一清掉，避免进程多等
after(() => resetAccumulatedCache());

test('noteStepUsage：增量入今日桶，input 记全部输入（与文件扫描同口径）', () => {
  freshStorage();
  // 归一化后的两种入参形态：扩展侧 inputTokens，wire 侧 inputOther
  noteStepUsage({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 50 });
  noteStepUsage({ inputOther: 30, output: 5, inputCacheRead: 20, inputCacheCreation: 4 });
  const merged = mergeDaily({});
  const today = Object.keys(merged)[0];
  assert.equal(Object.keys(merged).length, 1);
  // input = 100+50（含缓存读）+ 30+20+4（含缓存读与缓存创建）；cacheRead 单列
  assert.deepEqual(merged[today], { input: 204, output: 15, cacheRead: 70 });
  assert.ok(hasAccumulated());
});

test('noteStepUsage：全零记录不留空桶', () => {
  freshStorage();
  noteStepUsage({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 });
  noteStepUsage(null);
  assert.equal(hasAccumulated(), false);
  assert.deepEqual(mergeDaily({}), {});
});

test('积累版本只在有效增量到达时推进', () => {
  freshStorage();
  const initial = accumulatedRevision();
  noteStepUsage({ inputTokens: 0, outputTokens: 0 });
  assert.equal(accumulatedRevision(), initial);
  noteStepUsage({ inputTokens: 100, outputTokens: 10 });
  assert.equal(accumulatedRevision(), initial + 1);
});

test('回归：积累桶与文件桶同口径，缓存命中率不会超过 100%', () => {
  freshStorage();
  // 非缓存 1000 + 缓存读 5000：v1 口径下 input 只记 1000，图表会算出 500%
  noteStepUsage({ inputTokens: 1000, outputTokens: 200, cacheReadTokens: 5000 });
  const bucket = mergeDaily({})[Object.keys(mergeDaily({}))[0]];
  assert.equal(bucket.input, 6000);
  assert.ok(bucket.cacheRead / bucket.input <= 1, '缓存命中率不应越界');
});

test('mergeDaily：文件缺席的天由积累补，冲突的天取大者', () => {
  freshStorage();
  noteStepUsage({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 50 }); // 今日 150
  const today = Object.keys(mergeDaily({}))[0];
  const file = {
    '2026-09-01': { input: 1000, output: 100, cacheRead: 500 }, // 文件独有
    [today]: { input: 5000, output: 200, cacheRead: 1000 }      // 比积累大 → 文件赢
  };
  const merged = mergeDaily(file);
  assert.deepEqual(merged['2026-09-01'], file['2026-09-01']); // 积累没有 → 文件补上
  assert.equal(merged[today].input, 5000);                    // 文件更大 → 文件赢
  const merged2 = mergeDaily({ [today]: { input: 1, output: 0, cacheRead: 0 } });
  assert.equal(merged2[today].input, 150);                    // 积累更大 → 积累赢
});

test('mergeDaily：文件侧脏数据不引入（null / 非对象桶）', () => {
  freshStorage();
  assert.deepEqual(mergeDaily(null), {});
  assert.deepEqual(mergeDaily({ 'bad-day': null }), {});
  assert.deepEqual(mergeDaily({ 'bad-day': 'nope' }), {});
});

test('迁移：v1 桶（input 只含非缓存）按 cacheRead 补齐后读入 v2', () => {
  freshStorage({ 'kcm.daily.v1': JSON.stringify({ '2026-09-01': { input: 100, output: 10, cacheRead: 900 } }) });
  const merged = mergeDaily({});
  assert.deepEqual(merged['2026-09-01'], { input: 1000, output: 10, cacheRead: 900 });
});

/* ---------- 跨窗口写合并与立即落盘（多窗各积累各的，防写覆盖/防抖丢增量） ---------- */

test('flushAccumulated：立即落盘不等防抖，且与他窗已写内容按天取大合并', () => {
  const map = freshStorage();
  noteStepUsage({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 50 }); // 今日 150
  const today = Object.keys(mergeDaily({}))[0];
  // 他窗抢先落盘：同一天更大的值 + 一个本地没有的昨天
  const yesterday = new Date(Date.now() - 86400e3);
  const pad = (n) => String(n).padStart(2, '0');
  const yesterdayKey = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`;
  map.set('kcm.daily.v2', JSON.stringify({
    [today]: { input: 5000, output: 200, cacheRead: 1000 },
    [yesterdayKey]: { input: 300, output: 30, cacheRead: 60 }
  }));

  flushAccumulated(); // 不等 2s 防抖，立即写

  const written = JSON.parse(map.get('kcm.daily.v2'));
  assert.equal(written[today].input, 5000, '同一天的桶取大：他窗的大值不被本窗的小值覆盖');
  assert.equal(written[yesterdayKey].input, 300, '他窗独有的天不丢');
  assert.ok(map.has('kcm.daily.v2'), '落盘已发生（不等防抖）');
  // 本地 mem 也已合并：本窗后续积累在他窗的大值之上继续加
  assert.equal(mergeDaily({})[today].input, 5000);
});

test('syncAccumulatedFromStorage：他窗写入时本地 mem 重读合并（按天取大）', () => {
  freshStorage();
  noteStepUsage({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 50 }); // 今日 150
  const today = Object.keys(mergeDaily({}))[0];

  // 他窗写入（storage 事件的 newValue 直传）：当天更大值
  syncAccumulatedFromStorage(JSON.stringify({ [today]: { input: 800, output: 80, cacheRead: 400 } }));
  assert.equal(mergeDaily({})[today].input, 800, '他窗大值并入本地 mem');

  // 他窗写回一个更小的旧快照：本地大值不被压掉
  syncAccumulatedFromStorage(JSON.stringify({ [today]: { input: 10, output: 1, cacheRead: 0 } }));
  assert.equal(mergeDaily({})[today].input, 800, '他窗小值不覆盖本地大值');

  // 脏数据不炸，维持现状
  syncAccumulatedFromStorage('{broken');
  assert.equal(mergeDaily({})[today].input, 800);
});

test('事件挂钩：storage 事件触发合并、pagehide 立即落盘（query 参数加载独立模块实例）', async () => {
  // 主模块实例在文件顶部已 import（挂钩注册时无 addEventListener，自动跳过）；
  // 带 query 的动态 import 得到一个独立模块实例，用它验证事件挂钩的注册与行为
  const handlers = new Map();
  const saved = {
    addEventListener: globalThis.addEventListener,
    localStorage: globalThis.localStorage
  };
  globalThis.addEventListener = (type, fn) => handlers.set(type, fn);
  try {
    const mod = await import('../src/panel-app/accumulate.js?events=1');
    const map = new Map();
    globalThis.localStorage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k)
    };
    try {
      assert.equal(typeof handlers.get('storage'), 'function', '应注册 storage 监听');
      assert.equal(typeof handlers.get('pagehide'), 'function', '应注册 pagehide 监听');

      mod.noteStepUsage({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 50 });
      const today = Object.keys(mod.mergeDaily({}))[0];

      // 他窗写入 → storage 事件 → 本地 mem 合并
      map.set('kcm.daily.v2', JSON.stringify({ [today]: { input: 900, output: 90, cacheRead: 450 } }));
      handlers.get('storage')({ key: 'kcm.daily.v2', newValue: map.get('kcm.daily.v2') });
      assert.equal(mod.mergeDaily({})[today].input, 900, 'storage 事件应触发按天取大合并');

      // 无关键的事件不动积累
      handlers.get('storage')({ key: 'kcm.kimiAccounts', newValue: '[]' });
      assert.equal(mod.mergeDaily({})[today].input, 900);

      // pagehide：不等防抖立即写回存储
      map.delete('kcm.daily.v2');
      mod.noteStepUsage({ inputTokens: 7, outputTokens: 1, cacheReadTokens: 0 });
      handlers.get('pagehide')();
      assert.ok(map.has('kcm.daily.v2'), 'pagehide 应立即落盘');
      assert.equal(JSON.parse(map.get('kcm.daily.v2'))[today].input, 907, '落盘内容是合并后的累计');
    } finally {
      mod.resetAccumulatedCache();
    }
  } finally {
    if (saved.addEventListener === undefined) delete globalThis.addEventListener;
    else globalThis.addEventListener = saved.addEventListener;
    if (saved.localStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = saved.localStorage;
  }
});


test('mergeDaily：逐字段取大并保留文件侧子代理桶', () => {
  const day = '2026-10-01';
  freshStorage({
    'kcm.daily.v2': JSON.stringify({ [day]: { input: 500, output: 5, cacheRead: 100 } })
  });
  const merged = mergeDaily({
    [day]: {
      input: 100,
      output: 50,
      cacheRead: 500,
      sub: { input: 80, output: 30, cacheRead: 40 }
    }
  });
  assert.deepEqual(merged[day], {
    input: 500,
    output: 50,
    cacheRead: 500,
    sub: { input: 80, output: 30, cacheRead: 40 }
  });
});

test('noteStepUsage：实时子代理同时进入总桶与子桶', () => {
  freshStorage();
  noteStepUsage({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 40 }, true);
  const today = Object.keys(mergeDaily({}))[0];
  const bucket = mergeDaily({})[today];
  assert.equal(bucket.input, 140);
  assert.deepEqual(bucket.sub, { input: 140, output: 20, cacheRead: 40 });
});
