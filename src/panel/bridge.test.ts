import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContentBridge, NO_SCRIPT, TAB_TIMEOUT } from './bridge'

const g = globalThis as unknown as { chrome?: unknown }
const stubSend = (sendMessage: (tabId: number, req: unknown) => Promise<unknown>): void => {
  g.chrome = { tabs: { sendMessage } }
}

afterEach(() => {
  vi.useRealTimers()
  delete g.chrome
})

describe('ContentBridge', () => {
  it('returns the content script reply and leaves no timer behind', async () => {
    vi.useFakeTimers()
    stubSend(async () => ({ ok: true, status: 200, data: { a: 1 }, fingerprint: 'fp', retryAfterMs: null }))
    await expect(new ContentBridge(1).get('/backend-api/conversation/x')).resolves.toMatchObject({ ok: true, data: { a: 1 } })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gives up with a clear error when the tab never answers (frozen or asleep)', async () => {
    vi.useFakeTimers()
    stubSend(() => new Promise(() => undefined))
    const pending = new ContentBridge(1, 5_000).get('/backend-api/conversation/x')
    const check = expect(pending).rejects.toThrow(TAB_TIMEOUT)
    await vi.advanceTimersByTimeAsync(4_999)
    await vi.advanceTimersByTimeAsync(1)
    await check
  })

  it('uses the shorter timeout for the session check', async () => {
    vi.useFakeTimers()
    stubSend(() => new Promise(() => undefined))
    const pending = new ContentBridge(1, 60_000, 2_000).hello()
    const check = expect(pending).rejects.toThrow(TAB_TIMEOUT)
    await vi.advanceTimersByTimeAsync(2_000)
    await check
  })

  it('reports a missing content script', async () => {
    stubSend(async () => {
      throw new Error('Could not establish connection. Receiving end does not exist.')
    })
    await expect(new ContentBridge(1).hello()).rejects.toThrow(NO_SCRIPT)
    stubSend(async () => undefined)
    await expect(new ContentBridge(1).get('/x')).rejects.toThrow(NO_SCRIPT)
  })
})
