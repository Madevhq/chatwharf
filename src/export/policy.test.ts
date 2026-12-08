import { describe, expect, it } from 'vitest'
import type { GetResponse } from '../shared/messages'
import { ExportError, withRetry, type Sleep } from './policy'

const ok = (data: unknown): GetResponse => ({ ok: true, status: 200, data, fingerprint: 'acct_x' })
const fail = (status: number, error: 'http' | 'network' | 'not-logged-in' | 'not-allowed' | 'bad-json' = 'http', retryAfterMs: number | null = null): GetResponse => ({
  ok: false,
  status,
  error,
  retryAfterMs,
  fingerprint: null,
})

function scripted(responses: GetResponse[]) {
  const waits: number[] = []
  const sleep: Sleep = async (ms) => {
    waits.push(ms)
  }
  let i = 0
  const call = async (): Promise<GetResponse> => responses[Math.min(i++, responses.length - 1)]!
  return { waits, sleep, call, calls: () => i }
}

describe('withRetry', () => {
  it('honors Retry-After on 429, then succeeds', async () => {
    const t = scripted([fail(429, 'http', 12_000), ok(1)])
    await expect(withRetry(t.call, { sleep: t.sleep })).resolves.toEqual({ data: 1, fingerprint: 'acct_x' })
    expect(t.waits).toEqual([12_000])
  })
  it('backs off 60 s doubling to 5 min on 429 without Retry-After, and keeps waiting', async () => {
    const t = scripted([fail(429), fail(429), fail(429), fail(429), fail(429), ok(2)])
    await withRetry(t.call, { sleep: t.sleep })
    expect(t.waits).toEqual([60_000, 120_000, 240_000, 300_000, 300_000])
  })
  it('retries 5xx and network errors 3 times, then gives up', async () => {
    const t = scripted([fail(502), fail(503), fail(500), ok(3)])
    await expect(withRetry(t.call, { sleep: t.sleep })).resolves.toMatchObject({ data: 3 })
    expect(t.waits).toEqual([2000, 4000, 8000])
    const n = scripted([fail(0, 'network')])
    await expect(withRetry(n.call, { sleep: n.sleep })).rejects.toMatchObject({ code: 'network' })
    expect(n.calls()).toBe(4)
  })
  it.each([
    [fail(401, 'not-logged-in'), 'login'],
    [fail(403), 'login'],
    [fail(404), 'not-found'],
    [fail(400), 'http'],
    [fail(0, 'not-allowed'), 'not-allowed'],
  ])('maps %j to %s without retrying', async (r, code) => {
    const t = scripted([r])
    await expect(withRetry(t.call, { sleep: t.sleep })).rejects.toMatchObject({ code })
    expect(t.calls()).toBe(1)
  })
  it('stops when aborted', async () => {
    const c = new AbortController()
    c.abort()
    const t = scripted([ok(1)])
    await expect(withRetry(t.call, { sleep: t.sleep, signal: c.signal })).rejects.toBeInstanceOf(ExportError)
  })
})
