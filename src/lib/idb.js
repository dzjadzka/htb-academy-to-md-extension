const DB_NAME = "htb-academy-md-db";
const DB_VERSION = 1;
const STORE_NAME = "blobs";

/**
 * Open (and initialize if needed) the shared IndexedDB database.
 * @returns {Promise<IDBDatabase>}
 */
function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Failed to open IndexedDB"));
  });
}

/**
 * Store a Blob by key in IndexedDB.
 * @param {string} id
 * @param {Blob} blob
 * @returns {Promise<void>}
 */
export async function putBlob(id, blob) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(blob, id);
      tx.oncomplete = () => resolve(undefined);
      tx.onerror = () => reject(tx.error || new Error("Failed to store blob"));
      tx.onabort = () => reject(tx.error || new Error("Blob store transaction aborted"));
    });
  } finally {
    db.close();
  }
}

/**
 * Retrieve a Blob by key from IndexedDB.
 * @param {string} id
 * @returns {Promise<Blob | undefined>}
 */
export async function getBlob(id) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Failed to read blob"));
    });
  } finally {
    db.close();
  }
}

/**
 * Delete a Blob by key from IndexedDB.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deleteBlob(id) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve(undefined);
      tx.onerror = () => reject(tx.error || new Error("Failed to delete blob"));
      tx.onabort = () => reject(tx.error || new Error("Blob delete transaction aborted"));
    });
  } finally {
    db.close();
  }
}
