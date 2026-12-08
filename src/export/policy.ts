/** Retry and rate-limit policy: honor 429/Retry-After, never work around limits. */
import type { GetResponse } from '../shared/messages'

export type ErrorCode = 'login' | 'not-found' | 'http' | 'network' | 'account-changed' | 'aborted' | 'not-allowed' | 'tab' | 'internal'

export class ExportError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status = 0,
  ) {
    super(message)
    this.name = 'ExportError'
  }
}

/** Errors that stop the whole export (resume later). Everything else fails only one chat. */
export const FATAL_CODES: ReadonlySet<ErrorCode> = new Set<ErrorCode>(['login', 'account-changed', 'aborted', 'not-allowed', 'network', 'tab', 'internal'])

export type Sleep = (ms: number, signal?: AbortSignal | undefined) => Promise<void>

export const abortableSleep: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ExportError('aborted', 'Export cancelled'))
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new ExportError('aborted', 'Export cancelled'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })

export interface RetryOptions {
  sleep: Sleep
  signal?: AbortSignal | undefined
  onWait?: ((ms: number, reason: 'rate-limit' | 'retry') => void) | undefined
  /** Retries for network errors and 5xx (default 3). 429 is retried until cancelled. */
  maxRetries?: number
  /** Pause after a 429 without Retry-After; doubles each time up to max429Ms. */
  base429Ms?: number
  max429Ms?: number
  retryBaseMs?: number
}

export const MESSAGES = {
  login: 'ChatGPT says you are not logged in. Log in again in the ChatGPT tab, then click Resume.',
  forbidden: 'ChatGPT refused the request (HTTP 403). Reload the ChatGPT tab, complete any check it shows, then click Resume.',
  notFound: 'Chat not found (it may have been deleted).',
  network: 'Network error. Check your connection, then click Resume.',
  notAllowed: 'Request blocked by the extension’s safety check.',
  badJson: 'ChatGPT sent an unreadable response.',
} as const

export async function withRetry(call: () => Promise<GetResponse>, opts: RetryOptions): Promise<{ data: unknown; fingerprint: string | null }> {
  let retries = 0
  let pause429 = opts.base429Ms ?? 60_000
  const max429 = opts.max429Ms ?? 300_000
  for (;;) {
    if (opts.signal?.aborted) throw new ExportError('aborted', 'Export cancelled')
    const r = await call()
    if (r.ok) return { data: r.data, fingerprint: r.fingerprint }
    if (r.error === 'not-allowed') throw new ExportError('not-allowed', MESSAGES.notAllowed)
    if (r.error === 'not-logged-in' || r.status === 401) throw new ExportError('login', MESSAGES.login, r.status)
    if (r.status === 403) throw new ExportError('login', MESSAGES.forbidden, 403)
    if (r.status === 404) throw new ExportError('not-found', MESSAGES.notFound, 404)
    if (r.status === 429) {
      const wait = r.retryAfterMs ?? pause429
      if (r.retryAfterMs === null) pause429 = Math.min(pause429 * 2, max429)
      opts.onWait?.(wait, 'rate-limit')
      await opts.sleep(wait, opts.signal)
      continue
    }
    const transient = r.error === 'network' || r.status === 0 || r.status >= 500 || r.error === 'bad-json'
    if (transient && retries < (opts.maxRetries ?? 3)) {
      const wait = (opts.retryBaseMs ?? 2000) * 2 ** retries
      retries++
      opts.onWait?.(wait, 'retry')
      await opts.sleep(wait, opts.signal)
      continue
    }
    if (r.error === 'network' || r.status === 0) throw new ExportError('network', MESSAGES.network)
    if (r.error === 'bad-json') throw new ExportError('http', MESSAGES.badJson, r.status)
    throw new ExportError('http', `ChatGPT returned HTTP ${r.status}.`, r.status)
  }
}
