/**
 * The extension's estimate of ChatGPT's allowance for chat requests. Measured over several long exports
 * (3-5 Dec 2026): about 200 requests when rested, refilling by about 1 per minute.
 * ChatGPT does not publish it, so this is only an estimate. The panel keeps it per account in
 * chrome.storage.local, so a resume knows how much has refilled since the last run.
 */
export const QUOTA_MAX = 200
export const REFILL_PER_MINUTE = 1
/** Chats kept in reserve: below this the export slows down to the refill rate. */
export const QUOTA_MARGIN = 10

export interface QuotaState {
  /** Requests left at `at`. */
  tokens: number
  /** Epoch milliseconds. */
  at: number
}

export function isQuotaState(v: unknown): v is QuotaState {
  if (!v || typeof v !== 'object') return false
  const q = v as Record<string, unknown>
  return typeof q.tokens === 'number' && Number.isFinite(q.tokens) && q.tokens >= 0 && typeof q.at === 'number' && Number.isFinite(q.at)
}

/** Requests left now. No stored estimate = a rested account. A clock that went back refills nothing. */
export function quotaLeft(s: QuotaState | null, nowMs: number): number {
  if (!s) return QUOTA_MAX
  const refill = (Math.max(0, nowMs - s.at) / 60_000) * REFILL_PER_MINUTE
  return Math.min(QUOTA_MAX, Math.max(0, s.tokens) + refill)
}

/** After `n` requests. */
export const spend = (s: QuotaState | null, nowMs: number, n = 1): QuotaState => ({ tokens: Math.max(0, quotaLeft(s, nowMs) - n), at: nowMs })

/** After ChatGPT asked to slow down: nothing left. */
export const emptied = (nowMs: number): QuotaState => ({ tokens: 0, at: nowMs })
