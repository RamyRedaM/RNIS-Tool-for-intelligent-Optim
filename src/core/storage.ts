/**
 * IndexedDB working cache for autosave / crash recovery (Section 4.1 & 12).
 * Uses a unique DB name so other local file:// apps never collide.
 * The .rnisproj file remains the source of truth.
 */

const DB_NAME = 'rnis_offline_studio_v2_cache';
const DB_VERSION = 1;
const STORE_AUTOSAVE = 'autosave';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_AUTOSAVE)) {
        db.createObjectStore(STORE_AUTOSAVE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

export async function saveAutosave(key: string, payload: unknown): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_AUTOSAVE, 'readwrite');
      tx.objectStore(STORE_AUTOSAVE).put({ savedAt: new Date().toISOString(), payload }, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Working cache is optional; never block the user on eviction/quota issues
  }
}

export async function loadAutosave<T>(key: string): Promise<{ savedAt: string; payload: T } | null> {
  try {
    const db = await openDb();
    const res = await new Promise<{ savedAt: string; payload: T } | null>((resolve, reject) => {
      const tx = db.transaction(STORE_AUTOSAVE, 'readonly');
      const req = tx.objectStore(STORE_AUTOSAVE).get(key);
      req.onsuccess = () => resolve((req.result as { savedAt: string; payload: T }) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

export async function clearAutosave(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_AUTOSAVE, 'readwrite');
      tx.objectStore(STORE_AUTOSAVE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}
