import test from "node:test";
import assert from "node:assert/strict";

import { putBlob, getBlob, deleteBlob } from "../src/lib/idb.js";

/**
 * Install a minimal in-memory IndexedDB mock on globalThis.
 * @param {{ failOpen?: boolean, failTx?: boolean }} [options]
 */
function createMockIndexedDB(options = {}) {
  /** @type {Map<string, Map<string, any>>} */
  const stores = new Map();
  let upgradeCalled = false;

  const mockDb = {
    objectStoreNames: {
      contains: (name) => stores.has(name),
    },
    createObjectStore: (name) => {
      stores.set(name, new Map());
    },
    close: () => {},
    transaction: (storeName, _mode) => {
      const tx = {
        error: null,
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => ({
          put: (value, key) => {
            queueMicrotask(() => {
              if (options.failTx) {
                tx.error = new Error("Transaction write failed");
                tx.onerror?.();
                return;
              }
              stores.get(storeName)?.set(key, value);
              tx.oncomplete?.();
            });
          },
          get: (key) => {
            const req = { result: undefined, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              if (options.failTx) {
                req.error = new Error("Transaction read failed");
                req.onerror?.();
                return;
              }
              req.result = stores.get(storeName)?.get(key);
              req.onsuccess?.();
            });
            return req;
          },
          delete: (key) => {
            queueMicrotask(() => {
              if (options.failTx) {
                tx.error = new Error("Transaction delete failed");
                tx.onerror?.();
                return;
              }
              stores.get(storeName)?.delete(key);
              tx.oncomplete?.();
            });
          },
        }),
      };
      return tx;
    },
  };

  return {
    wasUpgraded: () => upgradeCalled,
    indexedDB: {
      open: () => {
        const req = {
          result: mockDb,
          error: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => {
          if (options.failOpen) {
            req.error = new Error("IndexedDB open failed");
            req.onerror?.();
            return;
          }
          if (!stores.has("blobs")) {
            upgradeCalled = true;
            req.onupgradeneeded?.();
          }
          req.onsuccess?.();
        });
        return req;
      },
    },
  };
}

/**
 * @template T
 * @param {any} mock
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withMockIndexedDB(mock, fn) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", {
    value: mock.indexedDB,
    configurable: true,
    writable: true,
  });
  try {
    return await fn();
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, "indexedDB", prevDescriptor);
    } else {
      delete /** @type {any} */ (globalThis).indexedDB;
    }
  }
}

test("idb initializes object store on upgrade and supports put/get/delete round-trip", async () => {
  const mock = createMockIndexedDB();
  await withMockIndexedDB(mock, async () => {
    const sample = new Blob(["hello world"], { type: "text/plain" });
    await putBlob("key-1", sample);
    assert.equal(mock.wasUpgraded(), true);

    const loaded = await getBlob("key-1");
    assert.ok(loaded instanceof Blob);
    assert.equal(await loaded.text(), "hello world");

    const missing = await getBlob("does-not-exist");
    assert.equal(missing, undefined);

    await deleteBlob("key-1");
    assert.equal(await getBlob("key-1"), undefined);
  });
});

test("idb rejects cleanly on open and transaction failures", async () => {
  await withMockIndexedDB(createMockIndexedDB({ failOpen: true }), async () => {
    await assert.rejects(() => getBlob("any"), /IndexedDB open failed/);
  });

  await withMockIndexedDB(createMockIndexedDB({ failTx: true }), async () => {
    await assert.rejects(() => putBlob("k", new Blob(["x"])), /Transaction write failed/);
  });
});
