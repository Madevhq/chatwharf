/**
 * Run summary: one content-free log line whenever a run ends, finished, paused or
 * stopped, with its duration and counters. A long export can then be read from the log without counting events.
 * Event `run-summary`, `message` = outcome, `errorName` = the stop reason, numbers in `stats` (core/logger).
 */
import type { LogFields } from '../core/logger'
import type { RunStats } from './runner'
import { jobCounts, type Job } from './types'

export type RunOutcome = 'finished' | 'paused' | 'stopped'

/** Waits ChatGPT asked for during the run (the panel counts them from the API's wait callback). */
export interface WaitStats {
  rateLimited: number
  retries: number
  waitedMs: number
}

export const newWaitStats = (): WaitStats => ({ rateLimited: 0, retries: 0, waitedMs: 0 })

export function runSummary(
  outcome: RunOutcome,
  p: { startedMs: number; endedMs: number; job: Job | null; stats: RunStats; waits: WaitStats; errorName?: string },
): LogFields {
  const c = p.job ? jobCounts(p.job) : null
  const fields: LogFields = {
    message: outcome,
    stats: {
      durationS: Math.max(0, (p.endedMs - p.startedMs) / 1000),
      ...(c ? { total: c.total, done: c.done } : {}),
      fetched: p.stats.fetched,
      cached: p.stats.cached,
      failed: p.stats.failed,
      filesSaved: p.stats.filesSaved,
      filesMissing: p.stats.filesMissing,
      rateLimited: p.waits.rateLimited,
      retries: p.waits.retries,
      waitedS: p.waits.waitedMs / 1000,
      pausedS: p.stats.pausedMs / 1000,
    },
  }
  if (outcome === 'stopped' && p.errorName) fields.errorName = p.errorName
  return fields
}
