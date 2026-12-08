import { describe, expect, it } from 'vitest'
import { Logger } from '../core/logger'
import { newRunStats } from './runner'
import { newWaitStats, runSummary } from './run-summary'
import { newJob } from './types'

const OPTIONS = { formats: ['md' as const], includeReasoning: false, includeToolSteps: false, stripTracking: true, asciiOnly: false }
const job = newJob({
  fingerprint: 'acct_0123456789abcdef',
  accountLabel: null,
  options: OPTIONS,
  projects: [],
  pendingProjects: [],
  items: [
    { id: 'a', title: 'Private title', projectId: null, updateTime: 1 },
    { id: 'b', title: 'Other title', projectId: null, updateTime: 2 },
  ],
  now: new Date(0),
})
job.state['a'] = { status: 'done' }

describe('run summary', () => {
  it('writes one content-free line with the duration and the counters', () => {
    const log = new Logger(10, () => new Date('2026-12-08T12:00:00Z'))
    const stats = { ...newRunStats(), fetched: 210, cached: 5, pausedMs: 123456 }
    const waits = { rateLimited: 3, retries: 1, waitedMs: 141500 }
    log.log('info', 'run-summary', runSummary('paused', { startedMs: 0, endedMs: 4_000_000, job, stats, waits }))
    const line = log.toJsonl()
    expect(JSON.parse(line)).toEqual({
      ts: '2026-12-08T12:00:00.000Z',
      level: 'info',
      event: 'run-summary',
      message: 'paused',
      stats: { durationS: 4000, total: 2, done: 1, fetched: 210, cached: 5, failed: 0, filesSaved: 0, filesMissing: 0, rateLimited: 3, retries: 1, waitedS: 141.5, pausedS: 123.5 },
    })
    expect(line).not.toContain('Private title')
  })

  it('names the stop reason only when the run stopped', () => {
    const base = { startedMs: 0, endedMs: 1000, job: null, stats: newRunStats(), waits: newWaitStats(), errorName: 'login' }
    expect(runSummary('stopped', base).errorName).toBe('login')
    expect(runSummary('paused', base).errorName).toBeUndefined()
    expect(runSummary('finished', base).stats).not.toHaveProperty('total')
  })

  it('keeps only known numeric stats, also when the log is restored', () => {
    const log = new Logger(10)
    log.log('info', 'run-summary', { stats: { fetched: 3, durationS: -1, waitedS: Number.NaN, ...({ title: 5, secret: 'x' } as object) } })
    expect(log.events()[0]!.stats).toEqual({ fetched: 3 })
    const restored = new Logger(10)
    restored.restore([{ ts: '2026-12-08T12:00:00.000Z', event: 'run-summary', stats: { fetched: 7, cached: 'x', other: 9 } }])
    expect(restored.events()[0]!.stats).toEqual({ fetched: 7 })
  })
})
