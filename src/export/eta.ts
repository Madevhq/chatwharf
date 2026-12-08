/**
 * Pacing and time estimate. ChatGPT's allowance for chat requests (measured over several long exports,
 * 3-5 Dec 2026): about 200 requests when rested, then about 1 per minute.
 * export/quota.ts keeps the extension's estimate of what is left, per account.
 */
import { QUOTA_MARGIN, REFILL_PER_MINUTE } from './quota'
import type { ChatRef } from './types'

/** Request time (about 1.4 s) plus the average jitter (0.3 s), measured 2026-12-02. */
export const PER_CHAT_OVERHEAD = 1.7
export const JITTER_MS = 600

export interface PaceLimits {
  /** Longest pause while waiting for the allowance to refill one chat. */
  slowSeconds: number
  /** Pause before every chat for the rest of a run once ChatGPT asked to slow down anyway. */
  afterRateLimitSeconds: number
}

export const PACE_LIMITS: PaceLimits = { slowSeconds: 60, afterRateLimitSeconds: 75 }

export type PaceMode = 'normal' | 'quota-low' | 'rate-limited'

/**
 * Pause before the next chat request (a fixed 10 s pause after 200 chats proved too short):
 * - allowance above the margin: the user's setting;
 * - allowance low: wait until one chat has refilled (at most `slowSeconds`), so the export runs at
 *   ChatGPT's refill rate, about 1 per minute, without "slow down" answers;
 * - ChatGPT asked to slow down in this run anyway: `afterRateLimitSeconds` for the rest of the run.
 * A higher user setting always wins.
 */
export function pacing(userSeconds: number, quota: number, rateLimitedThisRun: boolean, limits: PaceLimits = PACE_LIMITS): { seconds: number; mode: PaceMode } {
  const user = Math.max(0, userSeconds)
  if (rateLimitedThisRun) return { seconds: Math.max(user, limits.afterRateLimitSeconds), mode: 'rate-limited' }
  const missing = QUOTA_MARGIN + 1 - quota
  if (missing <= 0) return { seconds: user, mode: 'normal' }
  return { seconds: Math.max(user, Math.min(limits.slowSeconds, (missing * 60) / REFILL_PER_MINUTE)), mode: 'quota-low' }
}

/** Shorter limits for the smoke test only (chrome.storage.local `pacingTest`). Anything invalid gives the defaults. */
export function parsePaceLimits(v: unknown): PaceLimits {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 600
  return {
    slowSeconds: ok(o.slowSeconds) ? o.slowSeconds : PACE_LIMITS.slowSeconds,
    afterRateLimitSeconds: ok(o.afterRateLimitSeconds) ? o.afterRateLimitSeconds : PACE_LIMITS.afterRateLimitSeconds,
  }
}

/** Our pause before a chat request: the given seconds plus up to 0.6 s of random jitter. */
export function pauseMs(delaySeconds: number, rand: () => number = Math.random): number {
  return Math.round(Math.max(0, delaySeconds) * 1000 + rand() * JITTER_MS)
}

export interface FetchPlan {
  seconds: number
  /** Chats fetched at the user's pace while the allowance lasts. */
  fast: number
  /** Chats fetched at the refill rate (or after a "slow down"). */
  slow: number
}

/**
 * Time to fetch `toFetch` chats from ChatGPT (cached chats cost nothing, see splitCached): first at the user's
 * pace while the allowance lasts (it refills during that phase too), then at the refill rate.
 * `rateLimitedPauseSeconds`: ChatGPT already asked to slow down in this run, so every chat waits that long.
 */
export function planFetch(toFetch: number, userSeconds: number, quota: number, rateLimitedPauseSeconds: number | null = null): FetchPlan {
  const n = Math.max(0, Math.floor(toFetch))
  const user = Math.max(0, userSeconds)
  if (rateLimitedPauseSeconds !== null) {
    return { seconds: Math.round(n * (Math.max(user, rateLimitedPauseSeconds) + PER_CHAT_OVERHEAD)), fast: 0, slow: n }
  }
  const fastPer = user + PER_CHAT_OVERHEAD
  const slowPer = Math.max(60 / REFILL_PER_MINUTE, fastPer)
  if (fastPer >= slowPer) return { seconds: Math.round(n * fastPer), fast: n, slow: 0 }
  const spare = Math.max(0, quota - QUOTA_MARGIN)
  const fast = Math.min(n, Math.floor(spare / (1 - (fastPer * REFILL_PER_MINUTE) / 60)))
  return { seconds: Math.round(fast * fastPer + (n - fast) * slowPer), fast, slow: n - fast }
}

/** Chats the cache already has unchanged (same rule as the runner) versus chats to fetch. */
export function splitCached(chats: readonly ChatRef[], cached: ReadonlyMap<string, number>): { toFetch: number; cached: number } {
  let hit = 0
  for (const c of chats) {
    const t = cached.get(c.id)
    if (t !== undefined && c.updateTime !== null && t >= c.updateTime) hit++
  }
  return { toFetch: chats.length - hit, cached: hit }
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return s <= 5 ? 'a few seconds' : `about ${s} s`
  const min = Math.round(s / 60)
  if (min < 60) return `about ${min} min`
  const h = Math.floor(min / 60)
  const rest = min % 60
  return rest ? `about ${h} h ${rest} min` : `about ${h} h`
}
