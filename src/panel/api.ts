/** High-level ChatGPT API for the panel: paging, retries, rate limits. */
import { MAX_ASSET_BYTES } from '../core/assets'
import type { Logger } from '../core/logger'
import type { ApiConversation } from '../core/types'
import { fetchFileWithPolicy, type AssetOutcome } from '../export/files'
import { parseListPage, parseProjectPage } from '../export/parse'
import { abortableSleep, ExportError, withRetry, type Sleep } from '../export/policy'
import type { ApiLike } from '../export/runner'
import type { ChatRef, ProjectRef } from '../export/types'
import { paths } from '../shared/api-paths'
import type { ContentBridge } from './bridge'

export type WaitListener = (ms: number, reason: 'rate-limit' | 'retry') => void

const MAX_PAGES = 500

export class ChatGptApi implements ApiLike {
  constructor(
    private readonly bridge: ContentBridge,
    private readonly log: Logger,
    private readonly onWait?: WaitListener,
    private readonly sleep: Sleep = abortableSleep,
    private readonly listPauseMs = 300,
  ) {}

  private async get(path: string, signal?: AbortSignal): Promise<{ data: unknown; fingerprint: string | null }> {
    return withRetry(
      async () => {
        let r
        try {
          r = await this.bridge.get(path)
        } catch (e) {
          throw new ExportError('tab', (e as Error).message)
        }
        if (!r.ok) this.log.log('warn', 'http-error', { endpoint: path, httpStatus: r.status, errorName: r.error })
        return r
      },
      {
        sleep: this.sleep,
        signal,
        onWait: (ms, reason) => {
          this.log.log('warn', reason === 'rate-limit' ? 'rate-limited' : 'retrying', { endpoint: path, count: Math.round(ms / 1000) })
          this.onWait?.(ms, reason)
        },
      },
    )
  }

  async listProjects(signal?: AbortSignal): Promise<ProjectRef[]> {
    const out: ProjectRef[] = []
    const seen = new Set<string>()
    let cursor: string | null = null
    for (let page = 0; page < MAX_PAGES; page++) {
      const { data } = await this.get(paths.projects(cursor), signal)
      const p = parseProjectPage(data)
      for (const project of p.projects) {
        if (!seen.has(project.id)) {
          seen.add(project.id)
          out.push(project)
        }
      }
      // A non-null cursor does not guarantee more data: stop on an empty page too.
      if (!p.rawCount || !p.cursor || p.cursor === cursor) break
      cursor = p.cursor
      await this.sleep(this.listPauseMs, signal)
    }
    return out
  }

  /** One page of the main list, without project chats (they are listed under their project). */
  async listChatsPage(offset: number, signal?: AbortSignal): Promise<{ items: ChatRef[]; more: boolean }> {
    const limit = 100
    const { data } = await this.get(paths.conversations(offset, limit), signal)
    const p = parseListPage(data)
    return { items: p.items.filter((c) => c.projectId === null), more: p.rawCount >= limit }
  }

  async listProjectChats(projectId: string, signal?: AbortSignal, onPage?: (items: ChatRef[]) => void): Promise<ChatRef[]> {
    const out: ChatRef[] = []
    const seen = new Set<string>()
    let cursor = '0'
    for (let page = 0; page < MAX_PAGES; page++) {
      const { data } = await this.get(paths.projectChats(projectId, cursor), signal)
      const p = parseListPage(data)
      const fresh = p.items.filter((c) => !seen.has(c.id)).map((c) => ({ ...c, projectId }))
      for (const c of fresh) seen.add(c.id)
      out.push(...fresh)
      onPage?.(fresh)
      if (!p.rawCount || !p.cursor || p.cursor === cursor) break
      cursor = p.cursor
      await this.sleep(this.listPauseMs, signal)
    }
    return out
  }

  async getConversation(id: string, signal?: AbortSignal): Promise<{ raw: ApiConversation; fingerprint: string | null }> {
    const { data, fingerprint } = await this.get(paths.conversation(id), signal)
    return { raw: data as ApiConversation, fingerprint }
  }

  /** One image or uploaded file. Missing files come back as `absent`, never as an error. */
  async getFile(fileId: string, conversationId: string | null, signal?: AbortSignal): Promise<{ outcome: AssetOutcome; fingerprint: string | null }> {
    const endpoint = '/backend-api/files/download/:file'
    return fetchFileWithPolicy(
      async () => {
        try {
          return await this.bridge.file(fileId, conversationId, MAX_ASSET_BYTES)
        } catch (e) {
          throw new ExportError('tab', (e as Error).message)
        }
      },
      {
        sleep: this.sleep,
        signal,
        onError: (r) => this.log.log('warn', 'file-error', { endpoint, httpStatus: r.status, errorName: r.error, ...(r.host ? { host: r.host } : {}) }),
        onWait: (ms, reason) => {
          this.log.log('warn', reason === 'rate-limit' ? 'rate-limited' : 'retrying', { endpoint, count: Math.round(ms / 1000) })
          this.onWait?.(ms, reason)
        },
      },
    )
  }
}
