/**
 * The last copy of your data loaded from the cloud, kept on this device so Lara
 * still opens (read-only) when there's no signal.
 *
 * - Stored in this app's own IndexedDB storage (not shared with other sites/apps).
 * - Only one copy: the most recently signed-in account on this device.
 * - Deleted when you sign out, delete your account or stop using the cloud.
 * - Behind the Face ID lock like everything else.
 */
import type { SyncableState } from '@/data/changeSet'

export interface OfflineSnapshot {
  userId: string
  email: string | null
  /** When this data was loaded from the cloud (ISO). */
  savedAt: string
  data: SyncableState
}

const DB_NAME = 'lara-offline'
const STORE = 'snapshot'
const KEY = 'last'

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => {
        db.close()
        resolve(req ? (req.result as T) : null)
      }
      tx.onerror = tx.onabort = () => {
        db.close()
        resolve(null)
      }
    } catch {
      db.close()
      resolve(null)
    }
  })
}

export async function saveOfflineSnapshot(s: OfflineSnapshot): Promise<void> {
  await run('readwrite', (store) => store.put(s, KEY))
}

export async function loadOfflineSnapshot(): Promise<OfflineSnapshot | null> {
  const s = await run<OfflineSnapshot | undefined>('readonly', (store) => store.get(KEY))
  return s && s.userId && s.data ? s : null
}

export async function clearOfflineSnapshot(): Promise<void> {
  await run('readwrite', (store) => store.delete(KEY))
}

/** True when an error just means "couldn't reach the server" (no signal, airplane mode, …). */
export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  const e = err as { name?: string; message?: string; status?: number } | null
  if (!e) return false
  if (e.name === 'AuthRetryableFetchError' || e.name === 'FunctionsFetchError') return true
  if (e.status === 0) return true
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|the internet connection appears to be offline/i.test(e.message ?? '')
}
