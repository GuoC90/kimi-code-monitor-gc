import { UC_DB_NAME, UC_SCHEMA_VERSION } from './contracts.js';

export const UC_STORES = Object.freeze({ FILES: 'files', META: 'meta' });

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
  });
}

export function createLedgerStore({ indexedDB = globalThis.indexedDB, schemaVersion = UC_SCHEMA_VERSION } = {}) {
  const memoryFiles = new Map();
  const memoryMeta = new Map();
  let db = null;
  let persistent = false;
  let openPromise = null;
  let openGeneration = 0;

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!indexedDB || typeof indexedDB.open !== 'function') {
        resolve(null);
        return;
      }
      let request;
      try {
        request = indexedDB.open(UC_DB_NAME, 1);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(UC_STORES.FILES)) {
          database.createObjectStore(UC_STORES.FILES, { keyPath: 'fileKey' });
        }
        if (!database.objectStoreNames.contains(UC_STORES.META)) {
          database.createObjectStore(UC_STORES.META, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Unable to open usage-center IndexedDB'));
    });
  }

  function open() {
    if (!openPromise) {
      const gen = openGeneration;
      openPromise = openDatabase().then((database) => {
        if (gen !== openGeneration) {
          try { database?.close(); } catch { /* 忽略 */ }
          return null;
        }
        db = database;
        persistent = Boolean(database);
        return database;
      }).catch(() => {
        if (gen !== openGeneration) return null;
        db = null;
        persistent = false;
        return null;
      });
    }
    return openPromise;
  }

  async function getMeta(key) {
    const database = await open();
    if (!database) return memoryMeta.has(key) ? memoryMeta.get(key) : null;
    const record = await requestResult(database.transaction(UC_STORES.META, 'readonly')
      .objectStore(UC_STORES.META).get(key));
    return record ? record.value : null;
  }

  async function setMeta(key, value) {
    const database = await open();
    if (!database) {
      memoryMeta.set(key, value);
      return;
    }
    await requestResult(database.transaction(UC_STORES.META, 'readwrite')
      .objectStore(UC_STORES.META).put({ key, value }));
  }

  async function getOrCreateActivationAt(now = Date.now()) {
    const existing = await getMeta('activationAt');
    if (existing !== null && Number.isFinite(Number(existing))) return Number(existing);
    await setMeta('activationAt', now);
    return now;
  }

  async function loadAllFiles() {
    const database = await open();
    const records = database
      ? await requestResult(database.transaction(UC_STORES.FILES, 'readonly').objectStore(UC_STORES.FILES).getAll())
      : [...memoryFiles.values()];
    return (records || []).filter((record) => record?.schemaVersion === schemaVersion);
  }

  async function putFiles(records) {
    if (!Array.isArray(records) || records.length === 0) return;
    const database = await open();
    if (!database) {
      for (const record of records) memoryFiles.set(record.fileKey, { ...record, schemaVersion });
      return;
    }
    const store = database.transaction(UC_STORES.FILES, 'readwrite').objectStore(UC_STORES.FILES);
    for (const record of records) await requestResult(store.put({ ...record, schemaVersion }));
  }

  async function deleteFiles(fileKeys) {
    if (!Array.isArray(fileKeys) || fileKeys.length === 0) return;
    const database = await open();
    if (!database) {
      for (const key of fileKeys) memoryFiles.delete(key);
      return;
    }
    const store = database.transaction(UC_STORES.FILES, 'readwrite').objectStore(UC_STORES.FILES);
    for (const key of fileKeys) await requestResult(store.delete(key));
  }

  async function clearAll() {
    const database = await open();
    if (!database) {
      memoryFiles.clear();
      for (const key of memoryMeta.keys()) {
        // 保留首次启用边界，重建索引后尾栏历史/启用后口径不跳变。
        if (key !== 'activationAt') memoryMeta.delete(key);
      }
      return;
    }
    await requestResult(database.transaction(UC_STORES.FILES, 'readwrite').objectStore(UC_STORES.FILES).clear());
    const store = database.transaction(UC_STORES.META, 'readwrite').objectStore(UC_STORES.META);
    const records = await requestResult(store.getAll());
    for (const record of records || []) {
      // 同上：activationAt 是用户口径边界，不属于可重建扫描索引。
      if (record.key !== 'activationAt') await requestResult(store.delete(record.key));
    }
  }

  function close() {
    openGeneration += 1;
    db?.close();
    db = null;
    persistent = false;
    openPromise = null;
  }

  return {
    open,
    getMeta,
    setMeta,
    getOrCreateActivationAt,
    loadAllFiles,
    putFiles,
    deleteFiles,
    clearAll,
    close,
    isPersistent: () => persistent
  };
}
