import { describe, expect, it } from 'vitest'
import { Logger, redact, redactEndpoint } from './logger'

describe('logger', () => {
  it('redacts tokens, emails, URL queries and long secrets', () => {
    const s = redact('Bearer abc.def eyJhbGciOi.eyJzdWIiOi.sig mail me@example.com https://x.example/a?token=1 ' + 'k'.repeat(40))
    expect(s).not.toContain('abc.def')
    expect(s).not.toContain('eyJhbGciOi')
    expect(s).not.toContain('me@example.com')
    expect(s).not.toContain('token=1')
    expect(s).not.toContain('k'.repeat(40))
  })
  it('replaces ids in endpoints and drops the query', () => {
    expect(redactEndpoint('/backend-api/conversation/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d?x=1')).toBe('/backend-api/conversation/:id')
    expect(redactEndpoint('/backend-api/gizmos/g-p-696fd91b/conversations?cursor=abc')).toBe('/backend-api/gizmos/:project/conversations')
    expect(redactEndpoint('/backend-api/files/download/file_00000000fc78')).toBe('/backend-api/files/download/:file')
  })
  it('keeps only whitelisted fields and writes JSONL', () => {
    const log = new Logger(10, () => new Date('2026-12-02T00:00:00Z'))
    log.log('error', 'fetch-failed', { conversationId: 'abc-1', httpStatus: 429, message: 'Bearer secret', ...({ title: 'Private title' } as object) })
    const line = log.toJsonl()
    expect(line).not.toContain('Private title')
    expect(line).not.toContain('secret')
    expect(JSON.parse(line)).toMatchObject({ ts: '2026-12-02T00:00:00.000Z', level: 'error', event: 'fetch-failed', conversationId: 'abc-1', httpStatus: 429 })
  })
  it('is a ring buffer', () => {
    const log = new Logger(3)
    for (let i = 0; i < 5; i++) log.log('info', `e${i}`)
    expect(log.events().map((e) => e.event)).toEqual(['e2', 'e3', 'e4'])
    log.clear()
    expect(log.toJsonl()).toBe('')
  })
})

describe('logger restore', () => {
  it('re-sanitizes persisted events and drops malformed ones', () => {
    const log = new Logger(5)
    log.restore([
      { ts: '2026-12-02T00:00:00.000Z', level: 'warn', event: 'x', message: 'Bearer abc', title: 'secret title' },
      { ts: 'not a date', event: 'y' },
      'junk',
      { ts: '2026-12-02T00:00:01.000Z', level: 'weird', event: 'z', httpStatus: 429 },
    ])
    expect(log.events()).toEqual([
      { ts: '2026-12-02T00:00:00.000Z', level: 'warn', event: 'x', message: 'Bearer [redacted]' },
      { ts: '2026-12-02T00:00:01.000Z', level: 'info', event: 'z', httpStatus: 429 },
    ])
    log.restore('nope')
    expect(log.events()).toHaveLength(2)
  })
})
