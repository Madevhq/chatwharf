// Runner + files: downloads after each chat, cache reuse, missing files, resume.
import { describe, expect, it } from 'vitest'
import { RICH, RICH_IDS } from '../../test/fixtures/rich'
import { Logger } from '../core/logger'
import type { ApiConversation } from '../core/types'
import type { AssetOutcome } from './files'
import { ExportError, type Sleep } from './policy'
import { runJob, type ApiLike, type Progress } from './runner'
import { MemoryStore } from './store'
import { newJob, type ChatRef, type JobOptions } from './types'

const FP = 'acct_0123456789abcdef'
const CHAT = RICH.conversation_id!
const ref: ChatRef = { id: CHAT, title: 'Rich', projectId: null, updateTime: 1_800_000_061 }
const OPTIONS: JobOptions = { formats: ['md'], includeReasoning: false, includeToolSteps: false, stripTracking: true, asciiOnly: false, downloadImages: true, downloadFiles: true }
const ALL_FILES = [RICH_IDS.upload, RICH_IDS.doc, RICH_IDS.gone, RICH_IDS.generated, RICH_IDS.chart, RICH_IDS.pythonPart]
const IMAGES = [RICH_IDS.upload, RICH_IDS.generated, RICH_IDS.chart, RICH_IDS.pythonPart]

const bytes = (id: string): Uint8Array => new TextEncoder().encode(`bytes of ${id}`)

function fakeApi(files: Record<string, AssetOutcome | ExportError> = {}, fingerprint: string | null = FP) {
  const calls: string[] = []
  const api: ApiLike = {
    async listProjectChats() {
      return []
    },
    async getConversation(id) {
      calls.push(`get:${id.slice(-2)}`)
      return { raw: structuredClone(RICH) as ApiConversation, fingerprint: FP }
    },
    async getFile(fileId, conversationId) {
      calls.push(`file:${fileId}`)
      expect(conversationId).toBe(CHAT)
      const f = files[fileId]
      if (f instanceof ExportError) throw f
      return { outcome: f ?? { status: 'ok', data: bytes(fileId), mimeType: 'image/png', name: null }, fingerprint }
    },
  }
  return { api, calls }
}

const sleeps: number[] = []
const sleep: Sleep = async (ms) => {
  sleeps.push(ms)
}
const deps = (api: ApiLike, store: MemoryStore, extra: { signal?: AbortSignal; onProgress?: (p: Progress) => void } = {}) => ({
  api,
  store,
  log: new Logger(),
  signal: extra.signal ?? new AbortController().signal,
  sleep,
  pacingMs: () => 500,
  filePacingMs: 250,
  ...(extra.onProgress ? { onProgress: extra.onProgress } : {}),
})
const job = (options: JobOptions = OPTIONS) => newJob({ fingerprint: FP, accountLabel: null, options, projects: [], pendingProjects: [], items: [ref], now: new Date(0) })

describe('runJob with files', () => {
  it('downloads every image and file after the chat, pacing between files, and reports progress', async () => {
    const store = new MemoryStore()
    const { api, calls } = fakeApi({ [RICH_IDS.gone]: { status: 'absent', reason: 'not-found', permanent: true, httpStatus: 404 } })
    const progress: string[] = []
    const done = await runJob(job(), deps(api, store, { onProgress: (p) => p.file && progress.push(`${p.file.index}/${p.file.total}`) }))
    expect(calls).toEqual(['get:aa', ...ALL_FILES.map((f) => `file:${f}`)])
    expect(done.state[CHAT]).toEqual({ status: 'done', assets: 'done' })
    expect(progress).toEqual(['1/6', '2/6', '3/6', '4/6', '5/6', '6/6'])
    expect((await store.getAsset(FP, RICH_IDS.upload))?.data).toEqual(bytes(RICH_IDS.upload))
    expect(await store.getAsset(FP, RICH_IDS.gone)).toMatchObject({ status: 'absent', reason: 'not-found', data: null })
    expect((await store.stats()).assets).toBe(6)
  })

  it('never asks again for files it already has or that are gone for good', async () => {
    const store = new MemoryStore()
    await runJob(job(), deps(fakeApi({ [RICH_IDS.gone]: { status: 'absent', reason: 'not-found', permanent: true, httpStatus: 404 } }).api, store))
    const second = fakeApi()
    await runJob(job(), deps(second.api, store))
    expect(second.calls).toEqual([]) // chat unchanged (cache) and all files known
  })

  it('a temporary failure leaves the chat done but its files "missing"; the next run retries only that file', async () => {
    const store = new MemoryStore()
    const first = await runJob(job(), deps(fakeApi({ [RICH_IDS.doc]: { status: 'absent', reason: 'forbidden', permanent: false, httpStatus: 403 } }).api, store))
    expect(first.state[CHAT]).toEqual({ status: 'done', assets: 'missing' })
    // Stored with its real reason and `retry`, so the export can say why it is missing
    expect(await store.getAsset(FP, RICH_IDS.doc)).toMatchObject({ status: 'absent', reason: 'forbidden', retry: true, data: null })
    first.finishedAt = null
    const retry = fakeApi()
    const second = await runJob(first, deps(retry.api, store))
    expect(retry.calls).toEqual([`file:${RICH_IDS.doc}`])
    expect(second.state[CHAT]).toEqual({ status: 'done', assets: 'done' })
  })

  it('downloads only what the options ask for', async () => {
    const store = new MemoryStore()
    const images = fakeApi()
    await runJob(job({ ...OPTIONS, downloadFiles: false }), deps(images.api, store))
    expect(images.calls.filter((c) => c.startsWith('file:'))).toEqual(IMAGES.map((f) => `file:${f}`))
    const none = fakeApi()
    const s2 = new MemoryStore()
    await runJob(job({ ...OPTIONS, downloadImages: false, downloadFiles: false }), deps(none.api, s2))
    expect(none.calls).toEqual(['get:aa'])
  })

  it('jobs from older versions (no file options) download no files', async () => {
    const store = new MemoryStore()
    const { api, calls } = fakeApi()
    const old: JobOptions = { formats: ['md'], includeReasoning: false, includeToolSteps: false, stripTracking: true, asciiOnly: false }
    await runJob(job(old), deps(api, store))
    expect(calls).toEqual(['get:aa'])
  })

  it('a pause or a lost tab during the files stops the export; resume finishes the files without refetching the chat', async () => {
    const store = new MemoryStore()
    const j = job()
    await expect(runJob(j, deps(fakeApi({ [RICH_IDS.gone]: new ExportError('tab', 'tab asleep') }).api, store))).rejects.toMatchObject({ code: 'tab' })
    const saved = (await store.getJob(FP))!
    expect(saved.state[CHAT]?.status).toBe('done')
    expect(saved.state[CHAT]?.assets).toBeUndefined()
    const resume = fakeApi()
    const done = await runJob(saved, deps(resume.api, store))
    expect(resume.calls).toEqual([`file:${RICH_IDS.gone}`, `file:${RICH_IDS.generated}`, `file:${RICH_IDS.chart}`, `file:${RICH_IDS.pythonPart}`])
    expect(done.state[CHAT]).toEqual({ status: 'done', assets: 'done' })
  })

  it('other errors while downloading a file only mark that file missing', async () => {
    const store = new MemoryStore()
    const done = await runJob(job(), deps(fakeApi({ [RICH_IDS.doc]: new ExportError('http', 'boom', 500) }).api, store))
    expect(done.state[CHAT]).toEqual({ status: 'done', assets: 'missing' })
    expect((await store.stats()).assets).toBe(6) // the failed one is stored with retry: true
    expect(await store.getAsset(FP, RICH_IDS.doc)).toMatchObject({ status: 'absent', reason: 'http', retry: true })
  })

  it('logs a missing file once, as file-missing with its reason and the refused host', async () => {
    const outcome: AssetOutcome = { status: 'absent', reason: 'unsupported-host', permanent: false, httpStatus: 200, host: 'files.example.net' }
    const d = deps(fakeApi({ [RICH_IDS.doc]: outcome }).api, new MemoryStore())
    await runJob(job(), d)
    const missing = d.log.events().filter((e) => e.event === 'file-missing')
    expect(missing).toHaveLength(1)
    expect(missing[0]).toMatchObject({ level: 'warn', conversationId: CHAT, errorName: 'unsupported-host', httpStatus: 200, host: 'files.example.net' })
  })

  it('stops when the tab switched to another account during the files', async () => {
    const store = new MemoryStore()
    await expect(runJob(job(), deps(fakeApi({}, 'acct_ffffffffffffffff').api, store))).rejects.toMatchObject({ code: 'account-changed' })
    expect((await store.stats()).assets).toBe(0)
  })
})
