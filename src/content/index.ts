/**
 * Content script on chatgpt.com: the extension's only API client.
 * - Runs only when the side panel asks; it starts no requests on its own.
 * - Same-origin GET requests to an allowlist of read-only endpoints (shared/api-paths).
 * - The access token and the account id stay in this closure. The panel gets data,
 *   HTTP status and a one-way account fingerprint, never the token.
 * - Downloads one image/file per request. The signed download link stays here too;
 *   only links on chatgpt.com itself are followed, and the size is capped.
 */
import { accountFingerprint } from '../core/account'
import { isAllowedPath, isConversationId, isFileIdPath, isFileMetaPath, paths } from '../shared/api-paths'
import { parseRetryAfter } from '../shared/http'
import type { ContentRequest, FileError, FileResponse, GetResponse, HelloResponse } from '../shared/messages'

let token: string | null = null
let fingerprint: string | null = null
let pending: Promise<void> | null = null

/** Hard ceiling for one file (base64 grows it by a third; Chrome messages are limited to 64 MiB). */
const MAX_FILE_BYTES = 40 * 1024 * 1024

async function loadSession(): Promise<void> {
  token = null
  fingerprint = null
  const r = await fetch('/api/auth/session', { credentials: 'include', cache: 'no-store' })
  if (!r.ok) throw new Error('session-failed')
  const s = (await r.json()) as { accessToken?: unknown; user?: { id?: unknown } } | null
  // Keep only what we need; the rest of the session object (incl. sessionToken) is dropped here.
  const access = typeof s?.accessToken === 'string' && s.accessToken !== '' ? s.accessToken : null
  const userId = typeof s?.user?.id === 'string' ? s.user.id : ''
  if (!access) throw new Error('not-logged-in')
  token = access
  fingerprint = userId ? await accountFingerprint(userId) : null
}

function ensureSession(force: boolean): Promise<void> {
  if (token && !force) return Promise.resolve()
  pending ??= loadSession().finally(() => {
    pending = null
  })
  return pending
}

const currentChatId = (): string | null => location.pathname.match(/\/c\/([A-Za-z0-9-]{8,64})/)?.[1] ?? null

async function hello(): Promise<HelloResponse> {
  try {
    await ensureSession(true) // always re-read: detects an account switch
  } catch (e) {
    return { ok: false, error: (e as Error).message === 'not-logged-in' ? 'not-logged-in' : 'session-failed' }
  }
  return { ok: true, fingerprint, currentChatId: currentChatId(), version: chrome.runtime.getManifest().version }
}

/** GET a JSON endpoint. The caller has already checked `path` against its allowlist. */
async function getJson(path: string): Promise<GetResponse> {
  const fail = (status: number, error: 'http' | 'network' | 'not-allowed' | 'not-logged-in' | 'bad-json', retryAfterMs: number | null = null): GetResponse => ({
    ok: false,
    status,
    error,
    retryAfterMs,
    fingerprint,
  })
  try {
    await ensureSession(false)
  } catch {
    return fail(401, 'not-logged-in')
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    let r: Response
    try {
      r = await fetch(path, { method: 'GET', credentials: 'include', headers: { Authorization: `Bearer ${token ?? ''}` } })
    } catch {
      return fail(0, 'network')
    }
    if (r.status === 401 && attempt === 0) {
      try {
        await ensureSession(true) // token expired: refresh once
      } catch {
        return fail(401, 'not-logged-in')
      }
      continue
    }
    if (!r.ok) return fail(r.status, r.status === 401 ? 'not-logged-in' : 'http', parseRetryAfter(r.headers.get('retry-after')))
    try {
      return { ok: true, status: r.status, data: (await r.json()) as unknown, fingerprint }
    } catch {
      return fail(r.status, 'bad-json')
    }
  }
  return fail(401, 'not-logged-in')
}

const get = (path: string): Promise<GetResponse> =>
  isAllowedPath(path) ? getJson(path) : Promise.resolve({ ok: false, status: 0, error: 'not-allowed', retryAfterMs: null, fingerprint })

function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** Read a response body, stopping as soon as it exceeds `max` bytes. */
async function readCapped(r: Response, max: number): Promise<Uint8Array | null> {
  if (!r.body) {
    const buf = new Uint8Array(await r.arrayBuffer())
    return buf.length > max ? null : buf
  }
  const reader = r.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

interface FileMeta {
  status?: unknown
  download_url?: unknown
  file_name?: unknown
  mime_type?: unknown
  file_size_bytes?: unknown
}

/**
 * One image/file: metadata (signed link) → bytes. The `post_id` form was confirmed in the spike;
 * if it is refused with a 4xx or answers without a link, the `conversation_id` form is tried once.
 */
async function file(fileId: unknown, conversationId: unknown, maxBytes: unknown): Promise<FileResponse> {
  const fail = (status: number, error: FileError, retryAfterMs: number | null = null): Extract<FileResponse, { ok: false }> => ({ ok: false, status, error, retryAfterMs, fingerprint })
  // Host name only: the signed link (path + query) never leaves this closure.
  const foreign = (u: URL): FileResponse => ({ ...fail(200, 'foreign-host'), host: u.hostname.slice(0, 100) })
  if (typeof fileId !== 'string' || !isFileIdPath(fileId)) return fail(0, 'not-allowed')
  const cid = typeof conversationId === 'string' && isConversationId(conversationId) ? conversationId : null
  const cap = typeof maxBytes === 'number' && maxBytes > 0 ? Math.min(maxBytes, MAX_FILE_BYTES) : MAX_FILE_BYTES

  const forms = [paths.fileDownload(fileId), ...(cid ? [paths.fileDownload(fileId, cid)] : [])]
  let meta: FileMeta | null = null
  let refused: FileResponse | null = null
  for (const path of forms) {
    if (!isFileMetaPath(path)) return fail(0, 'not-allowed')
    const r = await getJson(path)
    if (r.ok) {
      const m = (r.data && typeof r.data === 'object' ? r.data : {}) as FileMeta
      if (m.status === 'success' && typeof m.download_url === 'string') {
        meta = m
        break
      }
      refused = fail(200, 'unavailable') // answered, but no link: try the other form
      continue
    }
    // Only a plain 4xx refusal is worth the second form; rate limits, login and server errors go back as they are.
    const retryable = r.error === 'http' && r.status >= 400 && r.status < 500 && r.status !== 401 && r.status !== 429
    if (!retryable) return fail(r.status, r.error, r.retryAfterMs)
    refused = fail(r.status, r.error, r.retryAfterMs)
  }
  if (!meta || typeof meta.download_url !== 'string') return refused ?? fail(200, 'unavailable')
  if (typeof meta.file_size_bytes === 'number' && meta.file_size_bytes > cap) return fail(200, 'too-large')

  let url: URL
  try {
    url = new URL(meta.download_url, location.origin)
  } catch {
    return fail(200, 'foreign-host')
  }
  if (url.origin !== location.origin) return foreign(url)

  let r: Response
  try {
    const headers: Record<string, string> = url.pathname.startsWith('/backend-api/') ? { Authorization: `Bearer ${token ?? ''}` } : {}
    r = await fetch(url.href, { method: 'GET', credentials: 'include', headers })
  } catch {
    return fail(0, 'network')
  }
  const final = new URL(r.url || url.href)
  if (final.origin !== location.origin) {
    await r.body?.cancel()
    return foreign(final)
  }
  if (!r.ok) return fail(r.status, r.status === 401 ? 'not-logged-in' : 'http', parseRetryAfter(r.headers.get('retry-after')))
  const length = Number(r.headers.get('content-length'))
  if (Number.isFinite(length) && length > cap) {
    await r.body?.cancel()
    return fail(r.status, 'too-large')
  }
  let bytes: Uint8Array | null
  try {
    bytes = await readCapped(r, cap)
  } catch {
    return fail(0, 'network')
  }
  if (!bytes) return fail(r.status, 'too-large')
  const mime = (r.headers.get('content-type') ?? (typeof meta.mime_type === 'string' ? meta.mime_type : '')).split(';')[0]!.trim() || null
  return {
    ok: true,
    status: r.status,
    b64: base64(bytes),
    size: bytes.length,
    mimeType: mime,
    name: typeof meta.file_name === 'string' ? meta.file_name.slice(0, 255) : null,
    fingerprint,
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (r: HelloResponse | GetResponse | FileResponse) => void) => {
  if (sender.id !== chrome.runtime.id) return false
  const req = message as ContentRequest | null
  if (req?.type === 'cce:hello') {
    void hello().then(sendResponse)
    return true
  }
  if (req?.type === 'cce:get' && typeof req.path === 'string') {
    void get(req.path).then(sendResponse)
    return true
  }
  if (req?.type === 'cce:file') {
    void file(req.fileId, req.conversationId, req.maxBytes).then(sendResponse)
    return true
  }
  return false
})
