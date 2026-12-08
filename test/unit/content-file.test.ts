// Content script file download against a fake chatgpt.com: allowlist, size cap,
// same-origin rule, fallback form, token handling. The smoke test mocks the content script away, so this covers it.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { FileResponse, GetResponse, HelloResponse } from '../../src/shared/messages'

const ORIGIN = 'https://chatgpt.com'
const CID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7])

type Handler = (message: unknown, sender: { id: string }, send: (r: unknown) => void) => boolean
let handler: Handler
const requests: { url: string; auth: string | null }[] = []
let routes: Record<string, () => Response> = {}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } })
const send = <T>(message: unknown): Promise<T> =>
  new Promise((resolve) => {
    expect(handler(message, { id: 'ext-id' }, (r) => resolve(r as T))).toBe(true)
  })
const meta = (id: string, form: 'post' | 'cid' = 'post') => `/backend-api/files/download/${id}?${form === 'post' ? 'post_id=' : `conversation_id=${CID}`}&inline=false`

beforeAll(async () => {
  vi.stubGlobal('location', { origin: ORIGIN, pathname: `/c/${CID}` })
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'ext-id',
      getManifest: () => ({ version: '9.9.9' }),
      onMessage: { addListener: (fn: Handler) => (handler = fn) },
    },
  })
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input, ORIGIN)
    const key = url.origin === ORIGIN ? url.pathname + url.search : url.href
    requests.push({ url: key, auth: new Headers(init?.headers).get('authorization') })
    if (key === '/api/auth/session') return json({ accessToken: 'tok-123', user: { id: 'user-1' }, sessionToken: 'secret' })
    const r = routes[key]
    return r ? r() : new Response('not found', { status: 404 })
  })
  // Loaded by path at runtime: the content script is type-checked with the DOM types (tsconfig.json), not here.
  const contentScript = '../../src/content/index'
  await import(/* @vite-ignore */ contentScript)
})

const reset = (r: Record<string, () => Response>): void => {
  routes = r
  requests.length = 0
}

describe('content script: hello', () => {
  it('reports its version so the panel can detect an outdated tab', async () => {
    reset({})
    const r = await send<HelloResponse>({ type: 'cce:hello' })
    expect(r).toMatchObject({ ok: true, version: '9.9.9', currentChatId: CID })
  })
})

describe('content script: cce:file', () => {
  it('fetches metadata, then the bytes from the signed same-origin link; the token goes only to chatgpt.com', async () => {
    reset({
      [meta('file_abcd1234')]: () => json({ status: 'success', download_url: '/backend-api/estuary/content?id=file_abcd1234&sig=x', file_name: 'a.png', mime_type: 'image/png', file_size_bytes: PNG.length }),
      '/backend-api/estuary/content?id=file_abcd1234&sig=x': () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } }),
    })
    const r = await send<FileResponse>({ type: 'cce:file', fileId: 'file_abcd1234', conversationId: CID, maxBytes: 1000 })
    expect(r).toMatchObject({ ok: true, size: PNG.length, mimeType: 'image/png', name: 'a.png' })
    expect(r.ok && Uint8Array.from(atob(r.b64), (c) => c.charCodeAt(0))).toEqual(PNG)
    expect(JSON.stringify(r)).not.toContain('tok-123')
    expect(JSON.stringify(r)).not.toContain('sig=')
    expect(requests.filter((q) => q.url !== '/api/auth/session').map((q) => q.auth)).toEqual(['Bearer tok-123', 'Bearer tok-123'])
  })

  it('tries the conversation_id form once when the first is refused', async () => {
    reset({
      [meta('file_abcd1234')]: () => json({ detail: 'nope' }, 422),
      [meta('file_abcd1234', 'cid')]: () => json({ status: 'success', download_url: `${ORIGIN}/backend-api/estuary/content?id=2`, file_size_bytes: 3 }),
      '/backend-api/estuary/content?id=2': () => new Response(Uint8Array.from([1, 2, 3]), { status: 200 }),
    })
    const r = await send<FileResponse>({ type: 'cce:file', fileId: 'file_abcd1234', conversationId: CID, maxBytes: 1000 })
    expect(r).toMatchObject({ ok: true, size: 3 })
    expect(requests.map((q) => q.url)).toEqual([meta('file_abcd1234'), meta('file_abcd1234', 'cid'), '/backend-api/estuary/content?id=2'])
  })

  it('answers "unavailable" when ChatGPT has no link in either form, and 404 stays 404', async () => {
    reset({
      [meta('file_gone0001')]: () => json({ status: 'error', error_code: 'file_not_found' }),
      [meta('file_gone0001', 'cid')]: () => json({ status: 'error' }),
    })
    expect(await send<FileResponse>({ type: 'cce:file', fileId: 'file_gone0001', conversationId: CID, maxBytes: 1000 })).toMatchObject({ ok: false, error: 'unavailable' })
    reset({})
    expect(await send<FileResponse>({ type: 'cce:file', fileId: 'file_gone0002', conversationId: null, maxBytes: 1000 })).toMatchObject({ ok: false, status: 404, error: 'http' })
  })

  it('never follows a link to another host', async () => {
    reset({ [meta('file_abcd1234')]: () => json({ status: 'success', download_url: 'https://files.example.net/x.png', file_size_bytes: 3 }) })
    const r = await send<FileResponse>({ type: 'cce:file', fileId: 'file_abcd1234', conversationId: CID, maxBytes: 1000 })
    expect(r).toMatchObject({ ok: false, error: 'foreign-host' })
    expect(requests.some((q) => q.url.includes('example.net'))).toBe(false)
  })

  it('refuses files over the cap, from the metadata or while reading the body', async () => {
    reset({ [meta('file_big00001')]: () => json({ status: 'success', download_url: '/backend-api/estuary/content?id=big', file_size_bytes: 5000 }) })
    expect(await send<FileResponse>({ type: 'cce:file', fileId: 'file_big00001', conversationId: null, maxBytes: 1000 })).toMatchObject({ ok: false, error: 'too-large' })
    expect(requests.some((q) => q.url.includes('id=big'))).toBe(false)
    reset({
      [meta('file_big00002')]: () => json({ status: 'success', download_url: '/backend-api/estuary/content?id=big2' }),
      '/backend-api/estuary/content?id=big2': () => new Response(new Uint8Array(5000), { status: 200 }),
    })
    expect(await send<FileResponse>({ type: 'cce:file', fileId: 'file_big00002', conversationId: null, maxBytes: 1000 })).toMatchObject({ ok: false, error: 'too-large' })
  })

  it('passes a 429 back with Retry-After instead of trying the other form', async () => {
    reset({ [meta('file_abcd1234')]: () => json({}, 429, { 'retry-after': '30' }) })
    expect(await send<FileResponse>({ type: 'cce:file', fileId: 'file_abcd1234', conversationId: CID, maxBytes: 1000 })).toMatchObject({ ok: false, status: 429, retryAfterMs: 30_000 })
    expect(requests.map((q) => q.url)).toEqual([meta('file_abcd1234')])
  })

  it('rejects invalid file ids without any request', async () => {
    reset({})
    for (const fileId of ['../../me', 'file_x', 'https://evil.example/file_abcd', 42]) {
      expect(await send<FileResponse>({ type: 'cce:file', fileId, conversationId: CID, maxBytes: 1000 })).toMatchObject({ ok: false, error: 'not-allowed' })
    }
    expect(requests).toEqual([])
  })

  it('cce:get cannot be used to read signed file links', async () => {
    reset({ [meta('file_abcd1234')]: () => json({ status: 'success', download_url: '/x' }) })
    expect(await send<GetResponse>({ type: 'cce:get', path: meta('file_abcd1234') })).toMatchObject({ ok: false, error: 'not-allowed' })
    expect(requests).toEqual([])
  })
})
