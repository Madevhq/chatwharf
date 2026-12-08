// Temporary file failures keep their real reason; refused hosts are logged by name only.
import { describe, expect, it } from 'vitest'
import { RICH, RICH_IDS } from '../../test/fixtures/rich'
import { Logger } from '../core/logger'
import type { ApiConversation } from '../core/types'
import { buildExport, type ExportFile } from './build'
import type { AssetOutcome } from './files'
import { fetchFileWithPolicy } from './files'
import type { Sleep } from './policy'
import { runJob, type ApiLike } from './runner'
import { MemoryStore } from './store'
import { newJob, type ChatRef, type JobOptions } from './types'

const FP = 'acct_0123456789abcdef'
const OPTIONS: JobOptions = { formats: ['md'], includeReasoning: false, includeToolSteps: false, stripTracking: true, asciiOnly: false, downloadImages: true, downloadFiles: true }
const sleep: Sleep = async () => {}

describe('temporary file failures keep their real reason', () => {
  it('a refused foreign host is stored as retry, shown as "stored outside chatgpt.com", and requested again on Resume', async () => {
    const chat = RICH.conversation_id!
    const store = new MemoryStore()
    const calls: string[] = []
    const outcomes: Record<string, AssetOutcome> = { [RICH_IDS.upload]: { status: 'absent', reason: 'unsupported-host', permanent: false, httpStatus: 200 } }
    const api: ApiLike = {
      listProjectChats: async () => [],
      getConversation: async () => ({ raw: structuredClone(RICH) as ApiConversation, fingerprint: FP }),
      getFile: async (fileId) => {
        calls.push(fileId)
        return { outcome: outcomes[fileId] ?? { status: 'ok', data: new Uint8Array([1]), mimeType: 'image/png', name: null }, fingerprint: FP }
      },
    }
    const ref: ChatRef = { id: chat, title: 'Rich', projectId: null, updateTime: 1 }
    const deps = { api, store, log: new Logger(), signal: new AbortController().signal, sleep, pacingMs: () => 0 }
    const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: [], pendingProjects: [], items: [ref], now: new Date(0) })
    const first = await runJob(job, deps)
    expect(first.state[chat]).toEqual({ status: 'done', assets: 'missing' })
    expect(await store.getAsset(FP, RICH_IDS.upload)).toMatchObject({ status: 'absent', reason: 'unsupported-host', retry: true })

    const files: ExportFile[] = []
    await buildExport(first, store, { exportedAt: new Date(2026, 11, 3), version: '0.0.8', logJsonl: '' }, async (f) => void files.push(f))
    const md = files.find((f) => f.path.endsWith('.md'))!.data as string
    expect(md).toContain('stored outside chatgpt.com')
    const errors = files.find((f) => f.path.endsWith('errors.txt'))!.data as string
    expect(errors).toContain('1 file not available (stored outside chatgpt.com)')

    calls.length = 0
    first.finishedAt = null
    delete outcomes[RICH_IDS.upload]
    const second = await runJob(first, deps)
    expect(calls).toEqual([RICH_IDS.upload]) // only the retry file
    expect(second.state[chat]).toEqual({ status: 'done', assets: 'done' })
    expect(await store.getAsset(FP, RICH_IDS.upload)).toMatchObject({ status: 'ok' })
  })

  it('maps a foreign-host answer to a temporary "unsupported-host" outcome', async () => {
    const r = await fetchFileWithPolicy(async () => ({ ok: false, status: 200, error: 'foreign-host', retryAfterMs: null, fingerprint: FP, host: 'files.example.net' }), { sleep })
    expect(r.outcome).toEqual({ status: 'absent', reason: 'unsupported-host', permanent: false, httpStatus: 200, host: 'files.example.net' })
  })
})

describe('logger host field', () => {
  it('keeps a host name only, lower-case, without anything that is not a host character', () => {
    const log = new Logger()
    const e = log.log('warn', 'file-error', { host: 'Files.Example.NET/path?sig=abc' })
    expect(e.host).toBe('files.example.netpathsigabc'.slice(0, 100).replace(/[^a-z0-9.-]/g, ''))
    const clean = log.log('warn', 'file-error', { host: 'sdmntpr.oaiusercontent.com' })
    expect(clean.host).toBe('sdmntpr.oaiusercontent.com')
    const copy = new Logger()
    copy.restore(log.events())
    expect(copy.events()[1]!.host).toBe('sdmntpr.oaiusercontent.com')
  })
})
