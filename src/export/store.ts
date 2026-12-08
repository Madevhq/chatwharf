/** Storage interface for cached conversations, downloaded files and the resumable job (IndexedDB in the panel, memory in tests). */
import type { ApiConversation } from '../core/types'
import type { Job } from './types'

export interface CachedConversation {
  fingerprint: string
  id: string
  /** Epoch seconds of the cached version (to skip unchanged chats). */
  updateTime: number | null
  fetchedAt: string
  bytes: number
  raw: ApiConversation
}

/**
 * One image or uploaded file. Downloaded files keep their bytes; files that are gone for good
 * (deleted, too large, …) are remembered as `absent` so they are not requested again.
 * Temporary failures are stored as `absent` with `retry: true`: the export shows the real reason,
 * and the next run (Resume) requests the file again.
 */
export interface CachedAsset {
  fingerprint: string
  fileId: string
  status: 'ok' | 'absent'
  mimeType: string | null
  /** File name reported by ChatGPT (may be null). */
  name: string | null
  size: number
  /** Bytes; null for absent files, or when read without data. */
  data: Uint8Array | null
  reason: string | null
  fetchedAt: string
  /** Temporary failure: request again on the next run. */
  retry?: boolean
}

export interface CacheStats {
  conversations: number
  bytes: number
  assets: number
  assetBytes: number
}

export interface ExportStore {
  getConversation(fingerprint: string, id: string): Promise<CachedConversation | null>
  putConversation(c: CachedConversation): Promise<void>
  /** `withData: false` skips loading the bytes (cheap existence check). */
  getAsset(fingerprint: string, fileId: string, withData?: boolean): Promise<CachedAsset | null>
  putAsset(a: CachedAsset): Promise<void>
  getJob(fingerprint: string): Promise<Job | null>
  putJob(job: Job): Promise<void>
  deleteJob(fingerprint: string): Promise<void>
  /** Clears the whole download cache: chats and files. */
  clearConversations(): Promise<void>
  stats(): Promise<CacheStats>
  /** Update time of every cached chat of one account, without loading the chats (time estimate). Chats without an update time are left out. */
  cachedUpdateTimes(fingerprint: string): Promise<Map<string, number>>
}

const clone = <T>(v: T): T => structuredClone(v)

export class MemoryStore implements ExportStore {
  readonly conversations = new Map<string, CachedConversation>()
  readonly assets = new Map<string, CachedAsset>()
  readonly jobs = new Map<string, Job>()
  jobWrites = 0

  async getConversation(fingerprint: string, id: string): Promise<CachedConversation | null> {
    const c = this.conversations.get(`${fingerprint}|${id}`)
    return c ? clone(c) : null
  }
  async putConversation(c: CachedConversation): Promise<void> {
    this.conversations.set(`${c.fingerprint}|${c.id}`, clone(c))
  }
  async getAsset(fingerprint: string, fileId: string, withData = true): Promise<CachedAsset | null> {
    const a = this.assets.get(`${fingerprint}|${fileId}`)
    if (!a) return null
    return clone(withData ? a : { ...a, data: null })
  }
  async putAsset(a: CachedAsset): Promise<void> {
    this.assets.set(`${a.fingerprint}|${a.fileId}`, clone(a))
  }
  async getJob(fingerprint: string): Promise<Job | null> {
    const j = this.jobs.get(fingerprint)
    return j ? clone(j) : null
  }
  async putJob(job: Job): Promise<void> {
    this.jobWrites++
    this.jobs.set(job.fingerprint, clone(job))
  }
  async deleteJob(fingerprint: string): Promise<void> {
    this.jobs.delete(fingerprint)
  }
  async clearConversations(): Promise<void> {
    this.conversations.clear()
    this.assets.clear()
  }
  async cachedUpdateTimes(fingerprint: string): Promise<Map<string, number>> {
    const out = new Map<string, number>()
    for (const c of this.conversations.values()) if (c.fingerprint === fingerprint && c.updateTime !== null) out.set(c.id, c.updateTime)
    return out
  }
  async stats(): Promise<CacheStats> {
    let bytes = 0
    for (const c of this.conversations.values()) bytes += c.bytes
    let assetBytes = 0
    for (const a of this.assets.values()) assetBytes += a.status === 'ok' ? a.size : 0
    return { conversations: this.conversations.size, bytes, assets: this.assets.size, assetBytes }
  }
}
