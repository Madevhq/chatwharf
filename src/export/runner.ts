/**
 * Export runner: lists whole-project selections, then fetches each chat into the cache,
 * then its images and uploaded files. Checkpoints after every chat, skips chats unchanged since the
 * cached copy, stops on fatal errors (login, account switch, cancel) so the user can resume later.
 * A missing file never fails its chat: it is recorded and shown as "not available".
 */
import { assetRefs } from '../core/assets'
import type { Logger } from '../core/logger'
import { normalizeConversation } from '../core/normalize'
import { toEpochSeconds } from '../core/time'
import type { ApiConversation } from '../core/types'
import type { AssetOutcome } from './files'
import { ExportError, FATAL_CODES, type Sleep } from './policy'
import type { ExportStore } from './store'
import { addItem, jobCounts, UNKNOWN_ACCOUNT, type ChatRef, type Job } from './types'

export interface ApiLike {
  listProjectChats(projectId: string, signal?: AbortSignal): Promise<ChatRef[]>
  getConversation(id: string, signal?: AbortSignal): Promise<{ raw: ApiConversation; fingerprint: string | null }>
  /** One image or file. Optional so older fakes and tests keep working. */
  getFile?(fileId: string, conversationId: string | null, signal?: AbortSignal): Promise<{ outcome: AssetOutcome; fingerprint: string | null }>
}

export interface Progress {
  phase: 'resolving' | 'fetching' | 'finished'
  total: number
  done: number
  failed: number
  current: ChatRef | null
  fetchedThisRun: number
  /** Set while the files of `current` are downloaded. */
  file?: { index: number; total: number } | null
}

/** Counters of one run for the run summary in the log. The runner only adds to them. */
export interface RunStats {
  /** Chats requested from ChatGPT. */
  fetched: number
  /** Chats taken from the cache, unchanged since the cached copy. */
  cached: number
  /** Chats that failed (not fatal; Retry puts them back). */
  failed: number
  filesSaved: number
  filesMissing: number
  /** Our own pauses between chat requests that were completed. */
  pausedMs: number
}

export const newRunStats = (): RunStats => ({ fetched: 0, cached: 0, failed: 0, filesSaved: 0, filesMissing: 0, pausedMs: 0 })

export interface RunDeps {
  api: ApiLike
  store: ExportStore
  log: Logger
  signal: AbortSignal
  sleep: Sleep
  /**
   * Pause before a conversation request (ms), asked before every request, also the first of a run
   * (a resume right after a run must wait for ChatGPT's allowance). Gets the number of chats fetched from
   * ChatGPT in this run so far. 0 = no pause.
   */
  pacingMs?: (fetchedThisRun: number) => number
  /** Called right before each conversation request (spends one from the allowance estimate). */
  onRequest?: () => void
  /** Pause between two file downloads (ms). Default 500. */
  filePacingMs?: number
  now?: () => Date
  onProgress?: (p: Progress) => void
  /** Filled while the run goes on; read by the caller for the run summary. */
  stats?: RunStats
}

const asExportError = (e: unknown): ExportError =>
  e instanceof ExportError ? e : new ExportError('internal', e instanceof Error ? `${e.name}: ${e.message}` : 'Unexpected error')

/** Errors that stop the export even while downloading a file. Everything else only marks that file missing. */
const FILE_FATAL = new Set(['aborted', 'login', 'account-changed', 'tab'])

export async function runJob(job: Job, deps: RunDeps): Promise<Job> {
  const now = deps.now ?? (() => new Date())
  const stats = deps.stats ?? newRunStats()
  let fetched = 0
  let fileRequests = 0
  const report = (phase: Progress['phase'], current: ChatRef | null = null, file: Progress['file'] = null): void => {
    const c = jobCounts(job)
    deps.onProgress?.({ phase, total: c.total, done: c.done, failed: c.failed, current, fetchedThisRun: fetched, file })
  }
  const wantImages = job.options.downloadImages === true
  const wantFiles = job.options.downloadFiles === true
  const wantAssets = (wantImages || wantFiles) && typeof deps.api.getFile === 'function'

  const checkAccount = (fingerprint: string | null): void => {
    if (fingerprint && job.fingerprint !== UNKNOWN_ACCOUNT && fingerprint !== job.fingerprint) {
      throw new ExportError('account-changed', 'The ChatGPT tab is now logged in to a different account than this export. Switch back to that account, then click Resume.')
    }
  }

  /** Download the files of one cached chat. Sets state.assets; throws only fatal errors. */
  const downloadAssets = async (item: ChatRef, raw: ApiConversation): Promise<void> => {
    const state = job.state[item.id]!
    let refs: ReturnType<typeof assetRefs>
    try {
      refs = assetRefs(normalizeConversation(raw).conversation).filter((r) => (r.kind === 'image' ? wantImages : wantFiles))
    } catch {
      refs = [] // unreadable chat: the build step reports it
    }
    let missing = 0
    for (const [i, ref] of refs.entries()) {
      const have = await deps.store.getAsset(job.fingerprint, ref.fileId, false)
      if (have && !have.retry) continue // downloaded, or gone for good
      if (deps.signal.aborted) throw new ExportError('aborted', 'Export cancelled')
      report('fetching', item, { index: i + 1, total: refs.length })
      if (fileRequests > 0) await deps.sleep(deps.filePacingMs ?? 500, deps.signal)
      let outcome: AssetOutcome
      try {
        const r = await deps.api.getFile!(ref.fileId, item.id, deps.signal)
        fileRequests++
        checkAccount(r.fingerprint)
        outcome = r.outcome
      } catch (e) {
        const err = asExportError(e)
        if (FILE_FATAL.has(err.code)) throw err
        outcome = { status: 'absent', reason: err.code, permanent: false, httpStatus: err.status }
      }
      const fetchedAt = now().toISOString()
      if (outcome.status === 'ok') {
        await deps.store.putAsset({ fingerprint: job.fingerprint, fileId: ref.fileId, status: 'ok', mimeType: outcome.mimeType, name: outcome.name, size: outcome.data.length, data: outcome.data, reason: null, fetchedAt })
        deps.log.log('info', 'file-saved', { conversationId: item.id, count: outcome.data.length })
        stats.filesSaved++
      } else {
        // Temporary failures are stored too (retry: true), so the export shows the real reason.
        const retry = !outcome.permanent
        await deps.store.putAsset({ fingerprint: job.fingerprint, fileId: ref.fileId, status: 'absent', mimeType: null, name: null, size: 0, data: null, reason: outcome.reason, fetchedAt, ...(retry ? { retry } : {}) })
        if (retry) missing++
        // The only log line for a missing file; the download step logs only attempts it retried.
        deps.log.log('warn', 'file-missing', { conversationId: item.id, errorName: outcome.reason, httpStatus: outcome.httpStatus, ...(outcome.host ? { host: outcome.host } : {}) })
        stats.filesMissing++
      }
    }
    state.assets = missing ? 'missing' : 'done'
  }

  // 1. Whole-project selections → chat list (includes chats the sidebar never loaded).
  while (job.pendingProjects.length) {
    const projectId = job.pendingProjects[0]!
    report('resolving')
    let chats: ChatRef[]
    try {
      chats = await deps.api.listProjectChats(projectId, deps.signal)
    } catch (e) {
      const err = asExportError(e)
      deps.log.log('error', 'project-list-failed', { projectId, errorName: err.code, httpStatus: err.status })
      throw err
    }
    for (const c of chats) addItem(job, c)
    job.pendingProjects.shift()
    await deps.store.putJob(job)
    deps.log.log('info', 'project-listed', { projectId, count: chats.length })
  }

  // 2. Fetch every pending chat (cache hit when unchanged), then its files.
  for (const item of job.items) {
    const st = job.state[item.id]
    const chatDone = st?.status === 'done'
    if (chatDone && (!wantAssets || st?.assets === 'done')) continue
    if (deps.signal.aborted) throw new ExportError('aborted', 'Export cancelled')
    report('fetching', item)
    try {
      let raw: ApiConversation | null = null
      if (chatDone) {
        // Chat already saved in an earlier run; only its files are left.
        raw = (await deps.store.getConversation(job.fingerprint, item.id))?.raw ?? null
      } else {
        const cached = await deps.store.getConversation(job.fingerprint, item.id)
        if (cached && item.updateTime !== null && cached.updateTime !== null && cached.updateTime >= item.updateTime) {
          job.state[item.id] = { status: 'done', cached: true }
          stats.cached++
          raw = cached.raw
        } else {
          const pause = deps.pacingMs?.(fetched) ?? 0
          if (pause > 0) {
            await deps.sleep(pause, deps.signal)
            stats.pausedMs += pause
          }
          if (deps.signal.aborted) throw new ExportError('aborted', 'Export cancelled')
          deps.onRequest?.()
          const res = await deps.api.getConversation(item.id, deps.signal)
          fetched++
          stats.fetched++
          checkAccount(res.fingerprint)
          raw = res.raw
          if (!raw || typeof raw !== 'object' || typeof raw.mapping !== 'object' || raw.mapping === null) {
            throw new ExportError('http', 'ChatGPT returned a chat without messages.')
          }
          await deps.store.putConversation({
            fingerprint: job.fingerprint,
            id: item.id,
            updateTime: toEpochSeconds(raw.update_time) ?? item.updateTime,
            fetchedAt: now().toISOString(),
            bytes: JSON.stringify(raw).length,
            raw,
          })
          job.state[item.id] = { status: 'done' }
          deps.log.log('info', 'conversation-fetched', { conversationId: item.id })
        }
      }
      if (wantAssets) {
        // Save the chat first: a pause during its downloads must not lose it.
        await deps.store.putJob(job)
        if (raw) await downloadAssets(item, raw)
        else job.state[item.id]!.assets = 'done' // cache was cleared: the build step reports the chat
      }
    } catch (e) {
      const err = asExportError(e)
      if (FATAL_CODES.has(err.code)) {
        await deps.store.putJob(job)
        deps.log.log(err.code === 'aborted' ? 'info' : 'error', 'export-stopped', { conversationId: item.id, errorName: err.code, httpStatus: err.status })
        throw err
      }
      job.state[item.id] = { status: 'failed', error: err.message }
      stats.failed++
      deps.log.log('warn', 'conversation-failed', { conversationId: item.id, errorName: err.code, httpStatus: err.status })
    }
    await deps.store.putJob(job)
  }

  job.finishedAt = now().toISOString()
  await deps.store.putJob(job)
  report('finished')
  return job
}

