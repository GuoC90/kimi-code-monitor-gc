import test from 'node:test';
import assert from 'node:assert/strict';
import { createLedgerStore, UC_STORES } from '../src/usage-center/ledger-store.js';
import { UC_DB_NAME, UC_SCHEMA_VERSION } from '../src/usage-center/contracts.js';

test('ledger-store：Node 无 indexedDB 自动降级内存且 CRUD 完整', async (t) => {
  const store = createLedgerStore({ indexedDB: null });
  t.after(() => store.close());
  await store.open();
  assert.equal(store.isPersistent(), false);
  assert.equal(await store.getMeta('missing'), null);
  await store.setMeta('hello', { a: 1 });
  assert.deepEqual(await store.getMeta('hello'), { a: 1 });
  assert.equal(await store.getOrCreateActivationAt(1234), 1234);
  assert.equal(await store.getOrCreateActivationAt(9999), 1234);

  await store.putFiles([]);
  await store.putFiles([
    { fileKey: 'a', state: { offset: 1 } },
    { fileKey: 'b', state: { offset: 2 } }
  ]);
  assert.deepEqual((await store.loadAllFiles()).map((rec) => rec.fileKey).sort(), ['a', 'b']);
  assert.equal((await store.loadAllFiles())[0].schemaVersion, UC_SCHEMA_VERSION);
  await store.deleteFiles(['a', 'not-there']);
  assert.deepEqual((await store.loadAllFiles()).map((rec) => rec.fileKey), ['b']);
  await store.clearAll();
  assert.deepEqual(await store.loadAllFiles(), []);
  assert.equal(await store.getMeta('hello'), null);
  assert.equal(await store.getOrCreateActivationAt(5555), 1234, 'clearAll 保留 activationAt');
});

test('ledger-store：indexedDB.open 抛错和异步拒绝均透明降级', async () => {
  const throwing = createLedgerStore({ indexedDB: { open() { throw new Error('denied'); } } });
  await throwing.open();
  assert.equal(throwing.isPersistent(), false);
  await throwing.setMeta('x', 1);
  assert.equal(await throwing.getMeta('x'), 1);
  throwing.close();

  const rejecting = createLedgerStore({ indexedDB: { open() {
    const request = {};
    queueMicrotask(() => request.onerror?.());
    return request;
  } } });
  await rejecting.open();
  assert.equal(rejecting.isPersistent(), false);
  assert.equal(await rejecting.getOrCreateActivationAt(42), 42);
  rejecting.close();
});

function fakeIndexedDB() {
  const stores = { files: new Map(), meta: new Map() };
  const db = {
    objectStoreNames: { contains: (name) => Object.hasOwn(stores, name) },
    createObjectStore(name) { stores[name] = new Map(); },
    transaction(names) {
      const list = Array.isArray(names) ? names : [names];
      const tx = {
        objectStore(name) {
          if (!list.includes(name)) throw new Error('store not in transaction');
          return {
            get(key) { return request(() => stores[name].get(key)); },
            getAll() { return request(() => [...stores[name].values()]); },
            put(value) { stores[name].set(value.fileKey ?? value.key, value); return request(() => undefined); },
            delete(key) { stores[name].delete(key); return request(() => undefined); },
            clear() { stores[name].clear(); return request(() => undefined); }
          };
        }
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
    close() { db.closed = true; }
  };
  return {
    db,
    open(name, version) {
      assert.equal(name, UC_DB_NAME);
      assert.equal(version, 1);
      const req = {};
      queueMicrotask(() => {
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    }
  };
}

function request(read) {
  const req = {};
  queueMicrotask(() => {
    try { req.result = read(); req.onsuccess?.(); }
    catch (error) { req.error = error; req.onerror?.(); }
  });
  return req;
}

test('ledger-store：fake IndexedDB 路径批量写入、过滤与清理', async (t) => {
  const idb = fakeIndexedDB();
  const store = createLedgerStore({ indexedDB: idb });
  t.after(() => store.close());
  await store.open();
  assert.equal(store.isPersistent(), true);
  assert.deepEqual(UC_STORES, { FILES: 'files', META: 'meta' });
  await store.setMeta('activationAt', 100);
  await store.setMeta('other', 1);
  await store.putFiles([{ fileKey: 'a' }, { fileKey: 'b' }]);
  idb.db.transaction('files').objectStore('files').put({ fileKey: 'old', schemaVersion: UC_SCHEMA_VERSION - 1 });
  assert.equal((await store.loadAllFiles()).length, 2);
  await store.deleteFiles(['a']);
  assert.deepEqual((await store.loadAllFiles()).map((rec) => rec.fileKey), ['b']);
  await store.clearAll();
  assert.equal(await store.getMeta('activationAt'), 100);
  assert.equal(await store.getMeta('other'), null);
  assert.deepEqual(await store.loadAllFiles(), []);
  store.close();
  assert.equal(idb.db.closed, true);
});
