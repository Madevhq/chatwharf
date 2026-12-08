/**
 * Local, content-free logger. Never sent anywhere.
 * Only whitelisted fields are kept, and free-text messages are redacted (tokens, emails, URL queries, titles never logged).
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogFields {
  conversationId?: string
  projectId?: string
  endpoint?: string
  httpStatus?: number
  errorName?: string
  message?: string
  count?: number
  /** Host name only (e.g. a refused file host); never a URL. */
  host?: string
  /** Run summary counters: numbers only, keys from RUN_STAT_KEYS. */
  stats?: Partial<Record<RunStatKey, number>>
}

/** The only keys a `stats` object may carry. Everything else is dropped. */
export const RUN_STAT_KEYS = [
  'durationS',
  'total',
  'done',
  'fetched',
  'cached',
  'failed',
  'filesSaved',
  'filesMissing',
  'rateLimited',
  'retries',
  'waitedS',
  'pausedS',
] as const
export type RunStatKey = (typeof RUN_STAT_KEYS)[number]

export interface LogEvent extends LogFields {
  ts: string
  level: LogLevel
  event: string
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

/** Remove anything that could be a secret or personal data from a free-text string. */
export function redact(text: string): string {
  return text
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[jwt]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, '$1')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[long-token]')
    .slice(0, 300)
}

/** Endpoint without query string, ids replaced by `:id`. */
export function redactEndpoint(endpoint: string): string {
  return endpoint.split(/[?#]/)[0]!.replace(UUID, ':id').replace(/g-p-[A-Za-z0-9]+/g, ':project').replace(/file[-_][A-Za-z0-9]+/g, ':file')
}

export class Logger {
  private buffer: LogEvent[] = []

  constructor(private readonly capacity = 2000, private readonly now: () => Date = () => new Date()) {}

  private build(level: LogLevel, event: string, fields: LogFields, ts: string): LogEvent {
    const e: LogEvent = { ts, level, event: redact(event).slice(0, 80) }
    if (fields.conversationId) e.conversationId = fields.conversationId.replace(/[^A-Za-z0-9-]/g, '').slice(0, 64)
    if (fields.projectId) e.projectId = fields.projectId.replace(/[^A-Za-z0-9-]/g, '').slice(0, 64)
    if (fields.endpoint) e.endpoint = redactEndpoint(fields.endpoint)
    if (typeof fields.httpStatus === 'number') e.httpStatus = fields.httpStatus
    if (fields.errorName) e.errorName = redact(fields.errorName).slice(0, 80)
    if (fields.message) e.message = redact(fields.message)
    if (typeof fields.count === 'number') e.count = fields.count
    if (fields.host) {
      const h = fields.host.toLowerCase().replace(/[^a-z0-9.-]/g, '').slice(0, 100)
      if (h) e.host = h
    }
    if (fields.stats && typeof fields.stats === 'object') {
      const st: Partial<Record<RunStatKey, number>> = {}
      for (const k of RUN_STAT_KEYS) {
        const v = (fields.stats as Record<string, unknown>)[k]
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) st[k] = Math.round(v * 10) / 10
      }
      if (Object.keys(st).length) e.stats = st
    }
    return e
  }

  private push(e: LogEvent): void {
    this.buffer.push(e)
    if (this.buffer.length > this.capacity) this.buffer.splice(0, this.buffer.length - this.capacity)
  }

  log(level: LogLevel, event: string, fields: LogFields = {}): LogEvent {
    const e = this.build(level, event, fields, this.now().toISOString())
    this.push(e)
    return e
  }

  /** Restore persisted events; every event goes through the same whitelist and redaction again. */
  restore(events: unknown): void {
    if (!Array.isArray(events)) return
    for (const raw of events.slice(-this.capacity)) {
      if (!raw || typeof raw !== 'object') continue
      const e = raw as Partial<Record<keyof LogEvent, unknown>>
      if (typeof e.ts !== 'string' || typeof e.event !== 'string' || Number.isNaN(Date.parse(e.ts))) continue
      const level: LogLevel = e.level === 'debug' || e.level === 'warn' || e.level === 'error' ? e.level : 'info'
      const fields: LogFields = {}
      if (typeof e.conversationId === 'string') fields.conversationId = e.conversationId
      if (typeof e.projectId === 'string') fields.projectId = e.projectId
      if (typeof e.endpoint === 'string') fields.endpoint = e.endpoint
      if (typeof e.httpStatus === 'number') fields.httpStatus = e.httpStatus
      if (typeof e.errorName === 'string') fields.errorName = e.errorName
      if (typeof e.message === 'string') fields.message = e.message
      if (typeof e.count === 'number') fields.count = e.count
      if (typeof e.host === 'string') fields.host = e.host
      if (e.stats && typeof e.stats === 'object') fields.stats = e.stats as Partial<Record<RunStatKey, number>>
      this.push(this.build(level, e.event, fields, new Date(e.ts).toISOString()))
    }
  }

  events(): readonly LogEvent[] {
    return this.buffer
  }

  toJsonl(): string {
    return this.buffer.map((e) => JSON.stringify(e)).join('\n') + (this.buffer.length ? '\n' : '')
  }

  clear(): void {
    this.buffer = []
  }
}
