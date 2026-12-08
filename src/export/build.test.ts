import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Ajv2020 from 'ajv/dist/2020'
import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { SYNTHETIC } from '../../test/fixtures/synthetic'
import type { ApiConversation } from '../core/types'
import { buildExport, exportRootName, NO_PROJECT_DIR, type ExportFile } from './build'
import { MemoryStore } from './store'
import { newJob, type ChatRef } from './types'
import { ZipWriter } from './zip'

const FP = 'acct_0123456789abcdef'
const P1 = 'g-p-test0000000000000000000000000001'
const P2 = 'g-p-test0000000000000000000000000002'
const variant = (n: number, title: string, gizmo: string | null): ApiConversation => ({ ...structuredClone(SYNTHETIC), conversation_id: `00000000-0000-4000-8000-00000000000${n}`, title, gizmo_id: gizmo })
const ref = (c: ApiConversation): ChatRef => ({ id: c.conversation_id!, title: c.title ?? '', projectId: c.gizmo_id ?? null, updateTime: null })

async function setup() {
  const store = new MemoryStore()
  const chats = [
    variant(1, 'Same title', P1),
    variant(2, 'same TITLE', P1),
    variant(3, 'اختبار 🧪 test/1: "mixed"', null),
    variant(4, 'Second project chat', P2),
  ]
  for (const c of chats) await store.putConversation({ fingerprint: FP, id: c.conversation_id!, updateTime: null, fetchedAt: '', bytes: 1, raw: c })
  const job = newJob({
    fingerprint: FP,
    accountLabel: 'Personal',
    options: { formats: ['html', 'md', 'openwebui', 'raw'], includeReasoning: false, includeToolSteps: false, stripTracking: true, asciiOnly: false },
    projects: [
      { id: P1, name: 'Recherche: Été 2026' },
      { id: P2, name: 'recherche  Été 2026' },
    ],
    pendingProjects: [],
    items: [...chats.map(ref), { id: '00000000-0000-4000-8000-000000000009', title: 'Deleted chat', projectId: null, updateTime: null }, { id: '00000000-0000-4000-8000-000000000008', title: 'Not yet', projectId: null, updateTime: null }],
    now: new Date(0),
  })
  for (const c of chats) job.state[c.conversation_id!] = { status: 'done' }
  job.state['00000000-0000-4000-8000-000000000009'] = { status: 'failed', error: 'Chat not found (it may have been deleted).' }
  return { store, job }
}

describe('buildExport + ZipWriter', async () => {
  const { store, job } = await setup()
  const when = new Date(2026, 11, 2, 15, 30)
  const files: ExportFile[] = []
  const zip = new ZipWriter(1)
  const result = await buildExport(job, store, { exportedAt: when, version: '0.0.2', logJsonl: '{"event":"x"}\n' }, (f) => {
    files.push(f)
    zip.add(f.path, f.data, when)
  })
  const bytes = new Uint8Array(Buffer.concat(await zip.finish()))
  const unzipped = unzipSync(bytes)
  const root = exportRootName(when)

  it('lays out the export structure inside one root folder', () => {
    expect(root).toBe('chatgpt-export-2026-12-02_1530')
    const names = Object.keys(unzipped).sort()
    expect(names).toEqual(
      [
        `${root}/${NO_PROJECT_DIR}/اختبار 🧪 test 1 mixed.html`,
        `${root}/${NO_PROJECT_DIR}/اختبار 🧪 test 1 mixed.md`,
        `${root}/Recherche Été 2026/Same title.html`,
        `${root}/Recherche Été 2026/Same title.md`,
        `${root}/Recherche Été 2026/same TITLE (2027-01-15).html`,
        `${root}/Recherche Été 2026/same TITLE (2027-01-15).md`,
        `${root}/recherche Été 2026 (test00)/Second project chat.html`,
        `${root}/recherche Été 2026 (test00)/Second project chat.md`,
        `${root}/errors.txt`,
        `${root}/export-log.jsonl`,
        `${root}/manifest.json`,
        `${root}/openwebui-import.json`,
        `${root}/raw/00000000-0000-4000-8000-000000000001.json`,
        `${root}/raw/00000000-0000-4000-8000-000000000002.json`,
        `${root}/raw/00000000-0000-4000-8000-000000000003.json`,
        `${root}/raw/00000000-0000-4000-8000-000000000004.json`,
      ].sort(),
    )
    expect(files.length).toBe(names.length)
  })

  it('writes a manifest that validates and keeps exact project names', () => {
    const manifest = JSON.parse(strFromU8(unzipped[`${root}/manifest.json`]!))
    const schema = JSON.parse(readFileSync(resolve(import.meta.dirname, '../core/manifest.v1.schema.json'), 'utf8'))
    const validate = new Ajv2020({ strict: true, validateFormats: false }).compile(schema)
    expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true)
    expect(manifest.source).toEqual({ service: 'chatgpt', origin: 'https://chatgpt.com', accountFingerprint: FP, accountLabel: 'Personal' })
    expect(manifest.projects).toEqual([
      { id: P1, name: 'Recherche: Été 2026', parentId: null, dir: 'Recherche Été 2026' },
      { id: P2, name: 'recherche  Été 2026', parentId: null, dir: 'recherche Été 2026 (test00)' },
    ])
    const byId = Object.fromEntries(manifest.conversations.map((c: { id: string }) => [c.id, c]))
    expect(byId['00000000-0000-4000-8000-000000000009']).toMatchObject({ status: 'failed', error: 'Chat not found (it may have been deleted).' })
    expect(byId['00000000-0000-4000-8000-000000000008']).toMatchObject({ status: 'failed', error: 'not fetched yet (export incomplete)' })
    expect(byId['00000000-0000-4000-8000-000000000001']).toMatchObject({ status: 'partial', files: { html: 'Recherche Été 2026/Same title.html' } })
    expect(result.counts).toEqual({ ok: 0, partial: 4, failed: 2 })
  })

  it('writes one Open WebUI file with the account fingerprint and project names', () => {
    const owui = JSON.parse(strFromU8(unzipped[`${root}/openwebui-import.json`]!))
    expect(owui).toHaveLength(4)
    expect(owui.map((e: { meta: { chatgpt: { projectName: string | null } } }) => e.meta.chatgpt.projectName)).toEqual(['Recherche: Été 2026', 'Recherche: Été 2026', null, 'recherche  Été 2026'])
    expect(owui[0].meta.chatgpt.accountFingerprint).toBe(FP)
  })

  it('summarizes problems in errors.txt and includes the log', () => {
    const report = strFromU8(unzipped[`${root}/errors.txt`]!)
    expect(report).toContain('Chats: 6 (ok 0, partial 4, failed 2)')
    expect(report).toContain('FAILED   Deleted chat')
    expect(report).toContain('PARTIAL')
    expect(strFromU8(unzipped[`${root}/export-log.jsonl`]!)).toBe('{"event":"x"}\n')
  })

  it('omits formats that are switched off', async () => {
    const { store: s2, job: j2 } = await setup()
    j2.options.formats = ['md']
    const out: string[] = []
    await buildExport(j2, s2, { exportedAt: when, version: 'x', logJsonl: '' }, (f) => {
      out.push(f.path)
    })
    expect(out.some((p) => p.endsWith('.html') || p.includes('/raw/') || p.endsWith('openwebui-import.json'))).toBe(false)
    expect(out.filter((p) => p.endsWith('.md'))).toHaveLength(4)
  })
})
