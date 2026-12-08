/** IndexedDB implementation of ExportStore (extension-private storage). */
import type { CachedAsset, CachedConversation, CacheStats, ExportStore } from '../export/store'
import type { Job } from '../export/types'

// Kept from the first version, so caches of existing installs stay valid.
const DB_NAME = 'chatgpt-conversation-exporter'
/**
 * v1: conversations + jobs. v2: assets (images and uploaded files). v3: index on
 * [fingerprint, updateTime], so the time estimate can tell which chats are cached without loading them.
 */
const DB_VERSION = 3
const CONVERSATIONS = 'conversations'
const BY_UPDATE_TIME = 'byFingerprintUpdateTime'
const JOBS = 'jobs'
const ASSETS = 'assets'

/** Stored form of an asset: bytes as a Blob, so listing the cache never loads file contents. */
type StoredAsset = Omit<CachedAsset, 'data'> & { blob: Blob | null }

const request = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

const completed = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })

export class IdbStore implements ExportStore {
  private db: Promise<IDBDatabase> | null = null

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, DB_VERSION)
      r.onupgradeneeded = () => {
        const db = r.result
        // Additive upgrade: existing chats and the resumable job stay.
        if (!db.objectStoreNames.contains(CONVERSATIONS)) db.createObjectStore(CONVERSATIONS, { keyPath: ['fingerprint', 'id'] })
        if (!db.objectStoreNames.contains(JOBS)) db.createObjectStore(JOBS, { keyPath: 'fingerprint' })
        if (!db.objectStoreNames.contains(ASSETS)) db.createObjectStore(ASSETS, { keyPath: ['fingerprint', 'fileId'] })
        // Chats without an update time are not indexed (null is not a valid key); they are never reused anyway.
        const conv = r.transaction!.objectStore(CONVERSATIONS)
        if (!conv.indexNames.contains(BY_UPDATE_TIME)) conv.createIndex(BY_UPDATE_TIME, ['fingerprint', 'updateTime'])
      }
      r.onsuccess = () => {
        // A newer panel (after an extension update) may need to upgrade: let it.
        r.result.onversionchange = () => r.result.close()
        resolve(r.result)
      }
      r.onerror = () => reject(r.error)
    })
    return this.db
  }

  private async write(store: string | string[], fn: (tx: IDBTransaction) => void): Promise<void> {
    const tx = (await this.open()).transaction(store, 'readwrite')
    fn(tx)
    await completed(tx)
  }

  async getConversation(fingerprint: string, id: string): Promise<CachedConversation | null> {
    const db = await this.open()
    return ((await request(db.transaction(CONVERSATIONS).objectStore(CONVERSATIONS).get([fingerprint, id]))) as CachedConversation | undefined) ?? null
  }
  putConversation(c: CachedConversation): Promise<void> {
    return this.write(CONVERSATIONS, (tx) => tx.objectStore(CONVERSATIONS).put(c))
  }
  async getAsset(fingerprint: string, fileId: string, withData = true): Promise<CachedAsset | null> {
    const db = await this.open()
    const stored = (await request(db.transaction(ASSETS).objectStore(ASSETS).get([fingerprint, fileId]))) as StoredAsset | undefined
    if (!stored) return null
    const { blob, ...meta } = stored
    return { ...meta, data: withData && blob ? new Uint8Array(await blob.arrayBuffer()) : null }
  }
  putAsset(a: CachedAsset): Promise<void> {
    const { data, ...meta } = a
    const stored: StoredAsset = { ...meta, blob: data ? new Blob([data as BlobPart], { type: a.mimeType ?? 'application/octet-stream' }) : null }
    return this.write(ASSETS, (tx) => tx.objectStore(ASSETS).put(stored))
  }
  async getJob(fingerprint: string): Promise<Job | null> {
    const db = await this.open()
    return ((await request(db.transaction(JOBS).objectStore(JOBS).get(fingerprint))) as Job | undefined) ?? null
  }
  putJob(job: Job): Promise<void> {
    return this.write(JOBS, (tx) => tx.objectStore(JOBS).put(job))
  }
  deleteJob(fingerprint: string): Promise<void> {
    return this.write(JOBS, (tx) => tx.objectStore(JOBS).delete(fingerprint))
  }
  clearConversations(): Promise<void> {
    return this.write([CONVERSATIONS, ASSETS], (tx) => {
      tx.objectStore(CONVERSATIONS).clear()
      tx.objectStore(ASSETS).clear()
    })
  }

  private async sum<T>(store: string, add: (value: T) => number): Promise<{ count: number; bytes: number }> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      let count = 0
      let bytes = 0
      const cursor = db.transaction(store).objectStore(store).openCursor()
      cursor.onsuccess = () => {
        const c = cursor.result
        if (!c) {
          resolve({ count, bytes })
          return
        }
        count++
        bytes += add(c.value as T) || 0
        c.continue()
      }
      cursor.onerror = () => reject(cursor.error)
    })
  }

  async cachedUpdateTimes(fingerprint: string): Promise<Map<string, number>> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const out = new Map<string, number>()
      const range = IDBKeyRange.bound([fingerprint, -Infinity], [fingerprint, Infinity])
      // Key cursor: reads the index only, never the chats themselves.
      const cursor = db.transaction(CONVERSATIONS).objectStore(CONVERSATIONS).index(BY_UPDATE_TIME).openKeyCursor(range)
      cursor.onsuccess = () => {
        const c = cursor.result
        if (!c) {
          resolve(out)
          return
        }
        const [, updateTime] = c.key as [string, number]
        const [, id] = c.primaryKey as [string, string]
        out.set(id, updateTime)
        c.continue()
      }
      cursor.onerror = () => reject(cursor.error)
    })
  }

  async stats(): Promise<CacheStats> {
    const chats = await this.sum<CachedConversation>(CONVERSATIONS, (c) => c.bytes)
    const files = await this.sum<StoredAsset>(ASSETS, (a) => (a.status === 'ok' ? a.size : 0))
    return { conversations: chats.count, bytes: chats.bytes, assets: files.count, assetBytes: files.bytes }
  }
}
