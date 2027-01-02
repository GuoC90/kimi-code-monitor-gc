import test from 'node:test';
import assert from 'node:assert/strict';
import * as storeMod from '../src/pet/store.js';

const DB_NAME = 'kimi-code-monitor-pets';
const LEGACY_DB_NAME = 'kimi-code-monitor';
const STORE = 'pets';
const READY_KEY = 'kimi-statusbar.petStoreReady';

function autoRequest(result) {
  const r = { result, onsuccess: null, onerror: null };
  queueMicrotask(() => r.onsuccess?.({ target: r }));
  return r;
}

function createManualIDB() {
  const requests = [];
  const allDbs = [];
  let databasesList = [];
  const idb = {
    requests,
    allDbs,
    setDatabases(list) { databasesList = list; },
    databases: async () => databasesList,
    open(name, version) {
      const req = {
        name,
        version: version || null,
        result: null,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null
      };
      requests.push(req);
      return req;
    },
    makeDb(name, version, storeNames = [STORE], records = []) {
      const stores = new Set(storeNames);
      const recMap = new Map(records.map((r) => [r.id, r]));
      const db = {
        name,
        version,
        onversionchange: null,
        closeCalls: 0,
        closed: false,
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore(n) { stores.add(n); return {}; },
        deleteObjectStore(n) { stores.delete(n); },
        transaction() {
          return {
            objectStore: () => ({
              getAll: () => autoRequest([...recMap.values()]),
              get: (k) => autoRequest(recMap.get(k)),
              put: (rec) => { recMap.set(rec.id, rec); return autoRequest(rec.id); },
              delete: (k) => { recMap.delete(k); return autoRequest(undefined); }
            })
          };
        },
        close() {
          db.closeCalls += 1;
          db.closed = true;
        }
      };
      allDbs.push(db);
      return db;
    }
  };
  return idb;
}

function installChromeStorage(seed = {}) {
  const data = { ...seed };
  globalThis.chrome = {
    storage: {
      local: {
        get: async (keys) => {
          const list = Array.isArray(keys) ? keys : [keys];
          const out = {};
          for (const k of list) if (k in data) out[k] = data[k];
          return out;
        },
        set: async (obj) => { Object.assign(data, obj); },
        remove: async (keys) => { for (const k of [].concat(keys)) delete data[k]; }
      }
    }
  };
  return data;
}

async function flush(steps = 20) {
  for (let i = 0; i < steps; i++) await Promise.resolve();
}

function setupStore(t) {
  const prevIdb = globalThis.indexedDB;
  const prevChrome = globalThis.chrome;
  const idb = createManualIDB();
  globalThis.indexedDB = idb;
  const storageData = installChromeStorage();
  t.after(() => {
    for (const db of idb.allDbs) {
      if (!db.closed) db.close();
    }
    t.mock.timers.reset();
    globalThis.indexedDB = prevIdb;
    if (prevChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = prevChrome;
  });
  return { idb, storageData };
}

test('pet/store：主库首连挂 onversionchange 关闭并复用缓存；onversionchange 或 close 后清 dbPromise 可重开', async (t) => {
  const { idb } = setupStore(t);
  const p1 = storeMod.list();
  await flush(2);
  assert.equal(idb.requests.length, 1);
  const req1 = idb.requests[0];
  const db1 = idb.makeDb(DB_NAME, 1, []);
  req1.result = db1;
  req1.onupgradeneeded?.({ target: req1 });
  req1.onsuccess?.({ target: req1 });
  await p1;
  assert.equal(typeof db1.onversionchange, 'function', '首连成功挂 onversionchange');

  await storeMod.list();
  assert.equal(idb.requests.length, 1, '连接有效时复用缓存 dbPromise 不重复 open');

  db1.onversionchange();
  assert.equal(db1.closed, true, 'versionchange 主动关闭连接');
  const p2 = storeMod.list();
  await flush(2);
  assert.equal(idb.requests.length, 2, 'onversionchange 关闭后清空 dbPromise，下次操作重新 open');
  const db2 = idb.makeDb(DB_NAME, 1, [STORE]);
  idb.requests[1].result = db2;
  idb.requests[1].onsuccess?.({ target: idb.requests[1] });
  await p2;

  db2.close();
  const p3 = storeMod.list();
  await flush(2);
  assert.equal(idb.requests.length, 3, '直接 db.close() 同样清空对应 dbPromise');
  const db3 = idb.makeDb(DB_NAME, 1, [STORE]);
  idb.requests[2].result = db3;
  idb.requests[2].onsuccess?.({ target: idb.requests[2] });
  await p3;
});

test('pet/store：缺 store 补建成功后连接挂 onversionchange，中间连接关闭不误清最终缓存', async (t) => {
  const { idb } = setupStore(t);
  const p1 = storeMod.list();
  await flush(2);
  const req1 = idb.requests[0];
  const dbNoStore = idb.makeDb(DB_NAME, 1, []);
  req1.result = dbNoStore;
  req1.onsuccess?.({ target: req1 });
  await flush(2);

  assert.equal(dbNoStore.closed, true, '缺 store 时先关闭首连再升级补建');
  assert.equal(idb.requests.length, 2, '发起补建 open');
  assert.equal(idb.requests[1].version, dbNoStore.version + 1);

  const req2 = idb.requests[1];
  const dbUpgraded = idb.makeDb(DB_NAME, 2, [STORE]);
  req2.result = dbUpgraded;
  req2.onupgradeneeded?.({ target: req2 });
  req2.onsuccess?.({ target: req2 });
  await p1;
  assert.equal(typeof dbUpgraded.onversionchange, 'function', '补建成功连接挂 onversionchange');

  await storeMod.list();
  assert.equal(idb.requests.length, 2, '补建完成后 dbPromise 缓存有效，可继续复用');
});

test('pet/store：补建 req2 onblocked 统一 reject 并清缓存可重试；迟到 success 立即关闭', async (t) => {
  const { idb } = setupStore(t);
  const p1 = storeMod.list();
  await flush(2);
  const req1 = idb.requests[0];
  const dbNoStore = idb.makeDb(DB_NAME, 1, []);
  req1.result = dbNoStore;
  req1.onsuccess?.({ target: req1 });
  await flush(2);
  const req2 = idb.requests[1];

  req2.onblocked?.({ target: req2 });
  await assert.rejects(p1, 'onblocked 拒绝补建 promise');

  const lateDb = idb.makeDb(DB_NAME, 2, [STORE]);
  req2.result = lateDb;
  req2.onsuccess?.({ target: req2 });
  assert.equal(lateDb.closed, true, '已 settle（blocked reject）后迟到 success 立即关闭连接');

  const p2 = storeMod.list();
  await flush(2);
  assert.equal(idb.requests.length, 3, '失败后缓存已清，下次 list 重新 open 重试');
  const retryDb = idb.makeDb(DB_NAME, 2, [STORE]);
  idb.requests[2].result = retryDb;
  idb.requests[2].onsuccess?.({ target: idb.requests[2] });
  await p2;
});

test('pet/store：补建 req2 2 秒兜底超时 reject 并清 timer，超时后迟到 success 立即关闭连接', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clearSpy = t.mock.method(globalThis, 'clearTimeout');
  const { idb } = setupStore(t);
  const p1 = storeMod.list();
  await flush(2);
  const req1 = idb.requests[0];
  req1.result = idb.makeDb(DB_NAME, 1, []);
  req1.onsuccess?.({ target: req1 });
  await flush(2);
  const req2 = idb.requests[1];

  t.mock.timers.tick(2000);
  await assert.rejects(p1, /超时|阻塞|升级/);
  assert.ok(clearSpy.mock.callCount() >= 1, 'reject 路径调用 clearTimeout 清理超时 timer');

  const lateDb = idb.makeDb(DB_NAME, 2, [STORE]);
  req2.result = lateDb;
  req2.onsuccess?.({ target: req2 });
  assert.equal(lateDb.closeCalls, 1, '超时 reject 后迟到 success 的连接立即关闭');

  const p2 = storeMod.list();
  await flush(2);
  assert.equal(idb.requests.length, 3, '超时后缓存已清可重试');
  const okDb = idb.makeDb(DB_NAME, 2, [STORE]);
  idb.requests[2].result = okDb;
  idb.requests[2].onsuccess?.({ target: idb.requests[2] });
  await p2;
});

test('pet/store：req2 正常完成清理超时 timer，避免定时器残留', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clearSpy = t.mock.method(globalThis, 'clearTimeout');
  const { idb } = setupStore(t);
  const p1 = storeMod.list();
  await flush(2);
  const req1 = idb.requests[0];
  req1.result = idb.makeDb(DB_NAME, 1, []);
  req1.onsuccess?.({ target: req1 });
  await flush(2);
  const req2 = idb.requests[1];
  const db = idb.makeDb(DB_NAME, 2, [STORE]);
  req2.result = db;
  req2.onsuccess?.({ target: req2 });
  await p1;
  assert.ok(clearSpy.mock.callCount() >= 1, '成功后 clearTimeout 已清 timer');
  t.mock.timers.tick(10000);
  assert.equal(db.closed, false, '延迟触发旧定时器不会关闭正常连接');
});

async function prepareLegacyMigration(t, idb) {
  const p = storeMod.ensureMigrated();
  await flush(3);
  const legacyOpen = idb.requests.find((r) => r.name === LEGACY_DB_NAME && r.version === null);
  assert.ok(legacyOpen, '发起旧共享库只读 open');
  const legacyDb = idb.makeDb(LEGACY_DB_NAME, 3, [STORE]);
  legacyOpen.result = legacyDb;
  legacyOpen.onsuccess?.({ target: legacyOpen });
  await flush(10);
  return { p, legacyDb };
}

function resolveMainOpen(idb) {
  const mainOpen = idb.requests.find((r) => r.name === DB_NAME);
  assert.ok(mainOpen, '迁移过程中打开主库');
  const mainDb = idb.makeDb(DB_NAME, 1, [STORE]);
  mainOpen.result = mainDb;
  mainOpen.onsuccess?.({ target: mainOpen });
  return mainDb;
}

test('pet/store：旧库只读连接挂 onversionchange；清理升级 onblocked 放行不阻塞主流程且关闭连接', async (t) => {
  const { idb, storageData } = setupStore(t);
  idb.setDatabases([{ name: LEGACY_DB_NAME, version: 3 }]);
  const { p, legacyDb } = await prepareLegacyMigration(t, idb);
  assert.equal(typeof legacyDb.onversionchange, 'function', '旧库连接挂 onversionchange');

  resolveMainOpen(idb);
  await flush(15);
  const upgrade = idb.requests.find((r) => r.name === LEGACY_DB_NAME && r.version === 4);
  assert.ok(upgrade, '发起升版本删旧 store 请求');
  assert.ok(legacyDb.closed, '升级前旧库连接已关闭');
  upgrade.onblocked?.({ target: upgrade });
  await p;
  assert.equal(storageData[READY_KEY], true, 'onblocked 后迁移主流程照常完成并置 READY 标记');
});

test('pet/store：旧库清理升级 2 秒兜底 resolve 清 timer；超时后迟到 success 立即关闭连接', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clearSpy = t.mock.method(globalThis, 'clearTimeout');
  const { idb, storageData } = setupStore(t);
  idb.setDatabases([{ name: LEGACY_DB_NAME, version: 3 }]);
  const { p, legacyDb } = await prepareLegacyMigration(t, idb);
  resolveMainOpen(idb);
  await flush(15);
  const upgrade = idb.requests.find((r) => r.name === LEGACY_DB_NAME && r.version === 4);
  assert.ok(upgrade);

  t.mock.timers.tick(2000);
  await flush(30);
  await p;
  assert.equal(storageData[READY_KEY], true, '2 秒超时兜底后 ensureMigrated 正常完成');
  assert.ok(clearSpy.mock.callCount() >= 1, '超时 settle 路径 clearTimeout 已调用');

  const lateDb = idb.makeDb(LEGACY_DB_NAME, 4, []);
  upgrade.result = lateDb;
  upgrade.onsuccess?.({ target: upgrade });
  assert.equal(lateDb.closeCalls, 1, '超时兜底 resolve 后迟到 success 连接立即关闭');
  assert.ok(legacyDb.closed);
});


// 保留原有 ensureMigrated 去重迁移用例（合并自原文件，关闭 fake 连接清理 dbPromise 缓存）
function makeFakeIndexedDB() {
  const databases = new Map();
  const createdDbs = [];

  class FakeStore {
    constructor(name, opts = {}) {
      this.name = name;
      this.opts = opts;
      this.records = [];
    }
    _req(result) {
      const req = { result };
      setTimeout(() => {
        if (req.onsuccess) req.onsuccess({ target: req });
      }, 0);
      return req;
    }
    put(record) {
      const idx = this.records.findIndex((r) => r.id === record.id);
      if (idx >= 0) this.records[idx] = record;
      else this.records.push(record);
      return this._req(record.id);
    }
    getAll() {
      return this._req(this.records.slice());
    }
    get(id) {
      return this._req(this.records.find((r) => r.id === id));
    }
    delete(id) {
      this.records = this.records.filter((r) => r.id !== id);
      return this._req(undefined);
    }
  }

  class FakeDb {
    constructor(name, version) {
      this.name = name;
      this.version = version;
      this._storeMap = new Map();
      this.objectStoreNames = {
        contains: (n) => this._storeMap.has(n)
      };
    }
    createObjectStore(name, opts) {
      const store = new FakeStore(name, opts);
      this._storeMap.set(name, store);
      return store;
    }
    transaction(stores, _mode) {
      return {
        objectStore: (name) => this._storeMap.get(name)
      };
    }
    close() {}
  }

  return {
    open(name, version) {
      const req = {};
      setTimeout(() => {
        let db = databases.get(name);
        let upgraded = false;
        if (!db) {
          db = new FakeDb(name, version || 1);
          createdDbs.push(db);
          databases.set(name, db);
          upgraded = true;
        }
        if (version && version > db.version) {
          db.version = version;
          upgraded = true;
        }
        req.result = db;
        if (upgraded && req.onupgradeneeded) {
          req.onupgradeneeded({ target: req });
        }
        if (req.onsuccess) req.onsuccess({ target: req });
      }, 0);
      return req;
    },
    databases: async () => Array.from(databases.values()).map((d) => ({ name: d.name, version: d.version })),
    _clear: () => databases.clear(),
    _createdDbs: createdDbs
  };
}


const legacyStorage = {};
let fakeIndexedDB;
let originalIndexedDB;
let originalChrome;

function installMocks() {
  fakeIndexedDB = makeFakeIndexedDB();
  originalIndexedDB = globalThis.indexedDB;
  originalChrome = globalThis.chrome;
  globalThis.indexedDB = fakeIndexedDB;
  globalThis.chrome = {
    storage: {
      local: {
        get: async (keys) => {
          const result = {};
          for (const key of Array.isArray(keys) ? keys : [keys]) {
            if (Object.prototype.hasOwnProperty.call(legacyStorage, key)) result[key] = legacyStorage[key];
          }
          return result;
        },
        set: async (obj) => Object.assign(legacyStorage, obj),
        remove: async (keys) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) delete legacyStorage[key];
        }
      }
    }
  };
}

function restoreMocks() {
  globalThis.indexedDB = originalIndexedDB;
  globalThis.chrome = originalChrome;
}

test('ensureMigrated：按 dataUrl 去重，缺失时新增，并正确设置 activeId', async () => {
  installMocks();
  try {
    fakeIndexedDB._clear();
    for (const key of Object.keys(legacyStorage)) delete legacyStorage[key];

  // 首次迁移：storage 里有 legacy dataUrl A，DB 为空，应新增
  legacyStorage['kimi-statusbar.petData'] = 'data:image/webp;A';
  legacyStorage['kimi-statusbar.petInfo'] = { name: 'Legacy A', author: 'a', source: 'legacy' };

  await storeMod.ensureMigrated();

  let list = await storeMod.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Legacy A');
  const firstId = legacyStorage['kimi-statusbar.petActiveId'];
  assert.ok(firstId);

  // 模拟崩溃/未置位：READY_KEY 被清掉，再次遇到相同 dataUrl A，应跳过 add
  delete legacyStorage['kimi-statusbar.petStoreReady'];

  await storeMod.ensureMigrated();

  list = await storeMod.list();
  assert.equal(list.length, 1);
  assert.equal(legacyStorage['kimi-statusbar.petActiveId'], firstId);

  // 换成新的 dataUrl B，应再新增一条
  delete legacyStorage['kimi-statusbar.petStoreReady'];
  legacyStorage['kimi-statusbar.petData'] = 'data:image/webp;B';
  legacyStorage['kimi-statusbar.petInfo'] = { name: 'Legacy B', author: 'b', source: 'legacy' };

  await storeMod.ensureMigrated();

    list = await storeMod.list();
    assert.equal(list.length, 2);
    // activeId 已在首次迁移时设置，后续新增不应覆盖用户当前选择
    assert.equal(legacyStorage['kimi-statusbar.petActiveId'], firstId);
  } finally {
    for (const db of fakeIndexedDB._createdDbs) db.close();
    restoreMocks();
  }
});
