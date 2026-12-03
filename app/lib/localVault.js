// app/lib/localVault.js
/**
 * Bóveda local asíncrona sobre IndexedDB para borradores pesados de catálogo (CSV/XML/Chat > 250 KB).
 * Evita el límite síncrono de 5 MB (QuotaExceededError) de localStorage/sessionStorage
 * y permite manejar 10+ catálogos grandes por usuario sin congelar la interfaz.
 */

const DB_NAME = 'servex_catalog_vault_v1';
const STORE_NAME = 'artifacts';
const DB_VERSION = 1;

let _dbPromise = null;

function openVaultDb() {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.resolve(null);
  }
  if (_dbPromise) return _dbPromise;

  _dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
  return _dbPromise;
}

export async function vaultSet(key, value) {
  if (!key) return false;
  try {
    const db = await openVaultDb();
    if (!db) return false;
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({ value, updatedAt: Date.now() }, String(key));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  } catch (_) {
    return false;
  }
}

export async function vaultGet(key) {
  if (!key) return null;
  try {
    const db = await openVaultDb();
    if (!db) return null;
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(String(key));
        req.onsuccess = () => resolve(req.result ? req.result.value : null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  } catch (_) {
    return null;
  }
}

export async function vaultDelete(key) {
  if (!key) return false;
  try {
    const db = await openVaultDb();
    if (!db) return false;
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(String(key));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  } catch (_) {
    return false;
  }
}
