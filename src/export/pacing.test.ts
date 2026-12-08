// Pacing: an estimate of ChatGPT's allowance per account decides the pause.
import { describe, expect, it } from 'vitest'
import { RICH } from '../../test/fixtures/rich'
import { Logger } from '../core/logger'
import type { ApiConversation } from '../core/types'
import { PACE_LIMITS, pacing, parsePaceLimits, splitCached } from './eta'
import type { Sleep } from './policy'
import { emptied, isQuotaState, QUOTA_MARGIN, quotaLeft, spend } from './quota'
import { runJob, type ApiLike } from './runner'
import { MemoryStore } from './store'
import { newJob, type ChatRef, type JobOptions } from './types'

const FP = 'acct_0123456789abcdef'
const OPTIONS: JobOptions = { formats: ['md'], includeReasoning: false, includeToolSteps: false, stripTracking: true, asciiOnly: false, downloadImages: false, downloadFiles: false }
const sleep: Sleep = async () => {}
const conv = (id: string): ApiConversation => ({ ...structuredClone(RICH), conversation_id: id }) as ApiConversation
const ref = (id: string, updateTime: number | null): ChatRef => ({ id, title: id, projectId: null, updateTime })

describe('allowance estimate', () => {
  it('starts full, refills 1 per minute up to 200 and spends one per request', () => {
    expect(quotaLeft(null, 0)).toBe(200)
    const after = spend({ tokens: 1, at: 0 }, 0)
    expect(after).toEqual({ tokens: 0, at: 0 })
    // Measured: after 54 min of rest about 57 chats went through before the first "slow down"
    expect(quotaLeft(after, 54 * 60_000)).toBe(54)
    expect(quotaLeft(after, 1000 * 60_000)).toBe(200)
    expect(quotaLeft({ tokens: 5, at: 60_000 }, 0)).toBe(5) // clock went back: no refill, no loss
    expect(emptied(7)).toEqual({ tokens: 0, at: 7 })
  })

  it('accepts only well-formed stored estimates', () => {
    expect(isQuotaState({ tokens: 3, at: 1 })).toBe(true)
    expect(isQuotaState({ tokens: -1, at: 1 })).toBe(false)
    expect(isQuotaState({ tokens: 'x', at: 1 })).toBe(false)
    expect(isQuotaState(null)).toBe(false)
  })
})

describe('pacing', () => {
  it('keeps the user setting while the allowance lasts', () => {
    expect(pacing(0.5, 200, false)).toEqual({ seconds: 0.5, mode: 'normal' })
    expect(pacing(0.5, QUOTA_MARGIN + 1, false)).toEqual({ seconds: 0.5, mode: 'normal' })
  })

  it('waits for one chat to refill when the allowance is low, at most 60 s', () => {
    expect(pacing(0.5, QUOTA_MARGIN, false)).toEqual({ seconds: 60, mode: 'quota-low' })
    expect(pacing(0.5, QUOTA_MARGIN + 0.5, false)).toEqual({ seconds: 30, mode: 'quota-low' })
    expect(pacing(0.5, 0, false)).toEqual({ seconds: 60, mode: 'quota-low' })
  })

  it('waits 75 s before every chat for the rest of a run after ChatGPT asked to slow down', () => {
    expect(pacing(0.5, 200, true)).toEqual({ seconds: 75, mode: 'rate-limited' })
  })

  it('a higher user setting always wins', () => {
    expect(pacing(120, 0, false).seconds).toBe(120)
    expect(pacing(120, 200, true).seconds).toBe(120)
  })

  it('shorter limits only from a valid test object', () => {
    expect(parsePaceLimits(undefined)).toEqual(PACE_LIMITS)
    expect(parsePaceLimits({ slowSeconds: 1, afterRateLimitSeconds: 2 })).toEqual({ slowSeconds: 1, afterRateLimitSeconds: 2 })
    expect(parsePaceLimits({ slowSeconds: -1, afterRateLimitSeconds: 'x' })).toEqual(PACE_LIMITS)
    expect(pacing(0.5, 0, false, { slowSeconds: 1, afterRateLimitSeconds: 2 }).seconds).toBe(1)
  })
})

describe('runner and cache', () => {
  it('asks for a pause before every network request, also the first, and reports each request (cache hits do not count)', async () => {
    const items = ['00000000-0000-4000-8000-000000000000', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003'].map((id) => ref(id, 5))
    const store = new MemoryStore()
    await store.putConversation({ fingerprint: FP, id: items[0]!.id, updateTime: 5, fetchedAt: '', bytes: 1, raw: conv(items[0]!.id) })
    const seen: number[] = []
    let requests = 0
    const api: ApiLike = { listProjectChats: async () => [], getConversation: async (id) => ({ raw: conv(id), fingerprint: FP }) }
    const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: [], pendingProjects: [], items, now: new Date(0) })
    await runJob(job, { api, store, log: new Logger(), signal: new AbortController().signal, sleep, pacingMs: (f) => (seen.push(f), 0), onRequest: () => requests++ })
    expect(seen).toEqual([0, 1, 2])
    expect(requests).toBe(3)
  })

  it('tells cached, unchanged chats apart for the time estimate', async () => {
    const store = new MemoryStore()
    for (const [fp, id, t] of [[FP, 'a', 5], [FP, 'b', 5], [FP, 'n', null], ['acct_other', 'c', 9]] as const) {
      await store.putConversation({ fingerprint: fp, id, updateTime: t, fetchedAt: '', bytes: 1, raw: conv(id) })
    }
    const index = await store.cachedUpdateTimes(FP)
    expect([...index.entries()].sort()).toEqual([['a', 5], ['b', 5]])
    // a: unchanged; b: changed since; c: another account's cache; d: never cached
    expect(splitCached([ref('a', 5), ref('b', 7), ref('c', 9), ref('d', null)], index)).toEqual({ toFetch: 3, cached: 1 })
  })
})
