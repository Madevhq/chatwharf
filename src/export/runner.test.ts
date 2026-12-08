import { describe, expect, it } from 'vitest'
import { Logger } from '../core/logger'
import type { ApiConversation } from '../core/types'
import { ExportError, type Sleep } from './policy'
import { newRunStats, runJob, type ApiLike } from './runner'
import { MemoryStore } from './store'
import { jobCounts, newJob, resetFailed, type ChatRef } from './types'

const FP = 'acct_0123456789abcdef'
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ref = (n: number, projectId: string | null = null, updateTime: number | null = 1000 + n): ChatRef => ({ id: id(n), title: `Chat ${n}`, projectId, updateTime })
const raw = (n: number, updateTime = 1000 + n): ApiConversation => ({ conversation_id: id(n), title: `Chat ${n}`, update_time: updateTime, current_node: null, mapping: {} })
const OPTIONS = { formats: ['md' as const], includeReasoning: false, includeToolSteps: false, stripTracking: true, asciiOnly: false }

function fakeApi(opts: { project?: ChatRef[]; fail?: Record<string, ExportError>; fingerprint?: (n: number) => string | null } = {}) {
  const calls: string[] = []
  const api: ApiLike = {
    async listProjectChats(projectId) {
      calls.push(`list:${projectId}`)
      return opts.project ?? []
    },
    async getConversation(cid) {
      calls.push(`get:${cid}`)
      const n = Number(cid.slice(-12))
      const err = opts.fail?.[cid]
      if (err) throw err
      return { raw: raw(n), fingerprint: opts.fingerprint ? opts.fingerprint(n) : FP }
    },
  }
  return { api, calls }
}

const sleeps: number[] = []
const sleep: Sleep = async (ms) => {
  sleeps.push(ms)
}
const deps = (api: ApiLike, store: MemoryStore, signal = new AbortController().signal) => ({ api, store, log: new Logger(), signal, sleep, pacingMs: (n: number) => (n > 0 ? 500 : 0) })

describe('runJob', () => {
  it('lists whole projects, dedupes, fetches everything and checkpoints after each chat', async () => {
    const store = new MemoryStore()
    const { api, calls } = fakeApi({ project: [ref(2, 'g-p-a'), ref(3, 'g-p-a')] })
    const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: [], pendingProjects: ['g-p-a'], items: [ref(1), ref(2, 'g-p-a')], now: new Date(0) })
    const done = await runJob(job, deps(api, store))
    expect(done.items.map((i) => i.id)).toEqual([id(1), id(2), id(3)])
    expect(jobCounts(done)).toEqual({ total: 3, done: 3, failed: 0, pending: 0 })
    expect(calls).toEqual(['list:g-p-a', `get:${id(1)}`, `get:${id(2)}`, `get:${id(3)}`])
    expect(done.finishedAt).not.toBeNull()
    expect(store.jobWrites).toBeGreaterThanOrEqual(5)
    expect((await store.stats()).conversations).toBe(3)
  })

  it('reuses cached chats that did not change and refetches changed ones', async () => {
    const store = new MemoryStore()
    await store.putConversation({ fingerprint: FP, id: id(1), updateTime: 1001, fetchedAt: '', bytes: 10, raw: raw(1) })
    await store.putConversation({ fingerprint: FP, id: id(2), updateTime: 900, fetchedAt: '', bytes: 10, raw: raw(2, 900) })
    const { api, calls } = fakeApi()
    const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: [], pendingProjects: [], items: [ref(1), ref(2)], now: new Date(0) })
    const done = await runJob(job, deps(api, store))
    expect(calls).toEqual([`get:${id(2)}`])
    expect(done.state[id(1)]).toEqual({ status: 'done', cached: true })
  })

  it('marks a missing chat as failed and continues; retry puts it back in the queue', async () => {
    const store = new MemoryStore()
    const { api } = fakeApi({ fail: { [id(2)]: new ExportError('not-found', 'gone', 404) } })
    const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: [], pendingProjects: [], items: [ref(1), ref(2), ref(3)], now: new Date(0) })
    const done = await runJob(job, deps(api, store))
    expect(jobCounts(done)).toMatchObject({ done: 2, failed: 1 })
    expect(done.state[id(2)]).toEqual({ status: 'failed', error: 'gone' })
    expect(resetFailed(done)).toBe(1)
    expect(done.finishedAt).toBeNull()
  })

  it('stops on a login error, keeps progress, and resumes where it stopped', async () => {
    const store = new MemoryStore()
    const first = fakeApi({ fail: { [id(2)]: new ExportError('login', 'log in', 401) } })
    const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: [], pendingProjects: [], items: [ref(1), ref(2), ref(3)], now: new Date(0) })
    await expect(runJob(job, deps(first.api, store))).rejects.toMatchObject({ code: 'login' })
    const saved = (await store.getJob(FP))!
    expect(jobCounts(saved)).toMatchObject({ done: 1, pending: 2 })
    const second = fakeApi()
    const done = await runJob(saved, deps(second.api, store))
    expect(second.calls).toEqual([`get:${id(2)}`, `get:${id(3)}`])
    expect(jobCounts(done).done).toBe(3)
  })

  it('aborts when the tab switched to another account and does not store its data', async () => {
    const store = new MemoryStore()
    const { api } = fakeApi({ fingerprint: (n) => (n === 2 ? 'acct_ffffffffffffffff' : FP) })
    const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: [], pendingProjects: [], items: [ref(1), ref(2)], now: new Date(0) })
    await expect(runJob(job, deps(api, store))).rejects.toMatchObject({ code: 'account-changed' })
    expect(await store.getConversation(FP, id(2))).toBeNull()
  })

  it('honors cancel between chats', async () => {
    const store = new MemoryStore()
    const controller = new AbortController()
    const { api } = fakeApi()
    const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: [], pendingProjects: [], items: [ref(1), ref(2)], now: new Date(0) })
    const run = runJob(job, { ...deps(api, store, controller.signal), onProgress: (p) => p.done === 1 && controller.abort() })
    await expect(run).rejects.toMatchObject({ code: 'aborted' })
    expect(jobCounts((await store.getJob(FP))!).done).toBe(1)
  })

  it('counts fetched, cached and failed chats and the pauses for the run summary', async () => {
    const store = new MemoryStore()
    await store.putConversation({ fingerprint: FP, id: id(1), updateTime: 1001, fetchedAt: '', bytes: 10, raw: raw(1) })
    const { api } = fakeApi({ fail: { [id(3)]: new ExportError('not-found', 'gone', 404) } })
    const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: [], pendingProjects: [], items: [ref(1), ref(2), ref(3), ref(4)], now: new Date(0) })
    const stats = newRunStats()
    await runJob(job, { ...deps(api, store), stats })
    expect(stats).toEqual({ fetched: 2, cached: 1, failed: 1, filesSaved: 0, filesMissing: 0, pausedMs: 1000 })
  })

  it('treats unexpected errors (e.g. storage full) as fatal', async () => {
    const store = new MemoryStore()
    store.putConversation = async () => {
      throw new DOMException('quota', 'QuotaExceededError')
    }
    const { api } = fakeApi()
    const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: [], pendingProjects: [], items: [ref(1)], now: new Date(0) })
    await expect(runJob(job, deps(api, store))).rejects.toMatchObject({ code: 'internal' })
  })
})
