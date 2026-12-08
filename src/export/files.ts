/**
 * Download policy for images and uploaded files.
 * A missing file never stops the export: it becomes an `absent` outcome with a reason.
 * Only a lost login or a cancel stops it. 429 is honored exactly like for chats.
 */
import { fromBase64, sniffImageMime } from '../core/assets'
import type { FileResponse } from '../shared/messages'
import { ExportError, MESSAGES, type Sleep } from './policy'

export type AssetOutcome =
  | { status: 'ok'; data: Uint8Array; mimeType: string | null; name: string | null }
  /**
   * `permanent`: remembered in the cache and never requested again (deleted, too large, invalid id).
   * `host`: the refused download host (name only), logged with the runner's `file-missing` line.
   */
  | { status: 'absent'; reason: string; permanent: boolean; httpStatus: number; host?: string }

export interface FilePolicyOptions {
  sleep: Sleep
  signal?: AbortSignal | undefined
  onWait?: ((ms: number, reason: 'rate-limit' | 'retry') => void) | undefined
  /**
   * A failed attempt that is retried (429, network, 5xx) or that stops the export (login gone). The final failure
   * of a file is not reported here: it comes back as the `absent` outcome, which the runner logs once.
   */
  onError?: ((r: Extract<FileResponse, { ok: false }>) => void) | undefined
  /** Retries for network errors and 5xx (default 2). 429 is retried until cancelled. */
  maxRetries?: number
  base429Ms?: number
  max429Ms?: number
  retryBaseMs?: number
}

const absent = (reason: string, permanent: boolean, httpStatus: number): AssetOutcome => ({ status: 'absent', reason, permanent, httpStatus })

export async function fetchFileWithPolicy(call: () => Promise<FileResponse>, opts: FilePolicyOptions): Promise<{ outcome: AssetOutcome; fingerprint: string | null }> {
  let retries = 0
  let pause429 = opts.base429Ms ?? 60_000
  const max429 = opts.max429Ms ?? 300_000
  for (;;) {
    if (opts.signal?.aborted) throw new ExportError('aborted', 'Export cancelled')
    const r = await call()
    if (r.ok) {
      let data: Uint8Array
      try {
        data = fromBase64(r.b64)
      } catch {
        return { outcome: absent('bad-data', false, r.status), fingerprint: r.fingerprint }
      }
      return { outcome: { status: 'ok', data, mimeType: sniffImageMime(data) ?? r.mimeType, name: r.name }, fingerprint: r.fingerprint }
    }
    // The final failure carries the refused host (if any) in the outcome, not in a log line of its own.
    const done = (outcome: AssetOutcome) => ({
      outcome: r.host && outcome.status === 'absent' ? { ...outcome, host: r.host } : outcome,
      fingerprint: r.fingerprint,
    })
    if (r.error === 'not-logged-in' || r.status === 401) {
      opts.onError?.(r)
      throw new ExportError('login', MESSAGES.login, r.status)
    }
    if (r.status === 429) {
      opts.onError?.(r)
      const wait = r.retryAfterMs ?? pause429
      if (r.retryAfterMs === null) pause429 = Math.min(pause429 * 2, max429)
      opts.onWait?.(wait, 'rate-limit')
      await opts.sleep(wait, opts.signal)
      continue
    }
    const transient = r.error === 'network' || r.error === 'bad-json' || r.status === 0 || r.status >= 500
    if (transient && retries < (opts.maxRetries ?? 2)) {
      opts.onError?.(r)
      const wait = (opts.retryBaseMs ?? 2000) * 2 ** retries
      retries++
      opts.onWait?.(wait, 'retry')
      await opts.sleep(wait, opts.signal)
      continue
    }
    switch (r.error) {
      case 'not-allowed':
        return done(absent('invalid-id', true, r.status))
      case 'too-large':
        return done(absent('too-large', true, r.status))
      case 'unavailable':
        return done(absent('unavailable', true, r.status))
      case 'foreign-host':
        return done(absent('unsupported-host', false, r.status))
      case 'network':
        return done(absent('network', false, r.status))
      default:
        if (r.status === 404 || r.status === 410) return done(absent('not-found', true, r.status))
        if (r.status === 403) return done(absent('forbidden', false, r.status))
        return done(absent(r.status ? `http-${r.status}` : 'network', false, r.status))
    }
  }
}
