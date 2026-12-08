// File download policy: missing files never stop the export; 429 is honored.
import { describe, expect, it } from 'vitest'
import { toBase64 } from '../core/assets'
import type { FileResponse } from '../shared/messages'
import { fetchFileWithPolicy } from './files'
import { ExportError, type Sleep } from './policy'

const FP = 'acct_0123456789abcdef'
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9])
const okFile = (data: Uint8Array, mimeType: string | null = 'application/octet-stream'): FileResponse => ({ ok: true, status: 200, b64: toBase64(data), size: data.length, mimeType, name: 'x.bin', fingerprint: FP })
const fail = (status: number, error: Extract<FileResponse, { ok: false }>['error'], retryAfterMs: number | null = null): FileResponse => ({ ok: false, status, error, retryAfterMs, fingerprint: FP })

function run(responses: FileResponse[]) {
  const waits: number[] = []
  const sleep: Sleep = async (ms) => {
    waits.push(ms)
  }
  let i = 0
  const call = async (): Promise<FileResponse> => responses[Math.min(i++, responses.length - 1)]!
  return { waits, calls: () => i, result: fetchFileWithPolicy(call, { sleep, retryBaseMs: 10 }) }
}

describe('fetchFileWithPolicy', () => {
  it('decodes the bytes and trusts the sniffed image type over the header', async () => {
    const { result } = run([okFile(PNG)])
    const { outcome, fingerprint } = await result
    expect(fingerprint).toBe(FP)
    expect(outcome).toEqual({ status: 'ok', data: PNG, mimeType: 'image/png', name: 'x.bin' })
  })
  it('waits on 429 (Retry-After) and then succeeds', async () => {
    const { result, waits } = run([fail(429, 'http', 1500), okFile(PNG)])
    expect((await result).outcome.status).toBe('ok')
    expect(waits).toEqual([1500])
  })
  it('retries network errors twice, then reports the file as temporarily missing', async () => {
    const { result, waits, calls } = run([fail(0, 'network')])
    expect((await result).outcome).toEqual({ status: 'absent', reason: 'network', permanent: false, httpStatus: 0 })
    expect(waits).toEqual([10, 20])
    expect(calls()).toBe(3)
  })
  it('maps permanent failures (remembered, never asked again)', async () => {
    expect((await run([fail(404, 'http')]).result).outcome).toMatchObject({ reason: 'not-found', permanent: true })
    expect((await run([fail(410, 'http')]).result).outcome).toMatchObject({ reason: 'not-found', permanent: true })
    expect((await run([fail(200, 'too-large')]).result).outcome).toMatchObject({ reason: 'too-large', permanent: true })
    expect((await run([fail(200, 'unavailable')]).result).outcome).toMatchObject({ reason: 'unavailable', permanent: true })
    expect((await run([fail(0, 'not-allowed')]).result).outcome).toMatchObject({ reason: 'invalid-id', permanent: true })
  })
  it('maps temporary failures (tried again on the next run)', async () => {
    expect((await run([fail(403, 'http')]).result).outcome).toMatchObject({ reason: 'forbidden', permanent: false })
    expect((await run([fail(200, 'foreign-host')]).result).outcome).toMatchObject({ reason: 'unsupported-host', permanent: false })
    expect((await run([fail(418, 'http')]).result).outcome).toMatchObject({ reason: 'http-418', permanent: false })
  })
  it('stops the export when the login is gone', async () => {
    await expect(run([fail(401, 'not-logged-in')]).result).rejects.toMatchObject({ code: 'login' })
  })
  it('reports only attempts it retries or that stop the export; the final failure is the outcome', async () => {
    const seen: number[] = []
    const go = (responses: FileResponse[]) => {
      let i = 0
      return fetchFileWithPolicy(async () => responses[Math.min(i++, responses.length - 1)]!, { sleep: async () => {}, retryBaseMs: 1, onError: (r) => seen.push(r.status) })
    }
    expect((await go([fail(404, 'http')])).outcome).toMatchObject({ reason: 'not-found' })
    expect(seen).toEqual([])
    expect((await go([fail(503, 'http'), okFile(PNG)])).outcome.status).toBe('ok')
    expect(seen).toEqual([503])
    seen.length = 0
    await go([fail(0, 'network')])
    expect(seen).toEqual([0, 0]) // two retried attempts; the third failure is the outcome
    seen.length = 0
    await go([fail(429, 'http', 5), okFile(PNG)])
    expect(seen).toEqual([429])
    seen.length = 0
    await expect(go([fail(401, 'not-logged-in')])).rejects.toMatchObject({ code: 'login' })
    expect(seen).toEqual([401])
  })
  it('stops when cancelled', async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(fetchFileWithPolicy(async () => okFile(PNG), { sleep: async () => {}, signal: ctrl.signal })).rejects.toBeInstanceOf(ExportError)
  })
})
