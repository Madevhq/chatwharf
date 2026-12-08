// Build with files: assets/ layout, embedding, absent markers, manifest, zip storage.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Ajv2020 from 'ajv/dist/2020'
import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { RICH, RICH_IDS } from '../../test/fixtures/rich'
import type { ApiConversation } from '../core/types'
import { buildExport, exportRootName, NO_PROJECT_DIR, type ExportFile } from './build'
import { MemoryStore } from './store'
import { newJob, type JobOptions } from './types'
import { ZipWriter } from './zip'

const FP = 'acct_0123456789abcdef'
const P1 = 'g-p-test0000000000000000000000000001'
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const PDF = new TextEncoder().encode('%PDF-1.7 fake')
const OPTIONS: JobOptions = { formats: ['html', 'md', 'openwebui', 'raw'], includeReasoning: false, includeToolSteps: false, stripTracking: true, asciiOnly: false, downloadImages: true, downloadFiles: true }
const when = new Date(2026, 11, 3, 9, 15)
const root = exportRootName(when)

/** Two copies of the rich chat in one project (they share files) + one outside. */
async function setup(options: JobOptions = OPTIONS) {
  const store = new MemoryStore()
  const chats: ApiConversation[] = [
    { ...structuredClone(RICH), conversation_id: '00000000-0000-4000-8000-0000000000a1', title: 'First', gizmo_id: P1 },
    { ...structuredClone(RICH), conversation_id: '00000000-0000-4000-8000-0000000000a2', title: 'Second', gizmo_id: P1 },
    { ...structuredClone(RICH), conversation_id: '00000000-0000-4000-8000-0000000000a3', title: 'Loose', gizmo_id: null },
  ]
  for (const c of chats) await store.putConversation({ fingerprint: FP, id: c.conversation_id!, updateTime: null, fetchedAt: '', bytes: 1, raw: c })
  const ok = (fileId: string, data: Uint8Array, mimeType: string, name: string | null = null) =>
    store.putAsset({ fingerprint: FP, fileId, status: 'ok', mimeType, name, size: data.length, data, reason: null, fetchedAt: '' })
  await ok(RICH_IDS.upload, PNG, 'image/png')
  await ok(RICH_IDS.doc, PDF, 'application/pdf')
  await ok(RICH_IDS.generated, PNG, 'image/png')
  await ok(RICH_IDS.pythonPart, PNG, 'image/png', 'plot.png')
  await store.putAsset({ fingerprint: FP, fileId: RICH_IDS.gone, status: 'absent', mimeType: null, name: null, size: 0, data: null, reason: 'not-found', fetchedAt: '' })
  // RICH_IDS.chart: never downloaded (e.g. a temporary failure)
  const job = newJob({ fingerprint: FP, accountLabel: null, options, projects: [{ id: P1, name: 'Holidays' }], pendingProjects: [], items: chats.map((c) => ({ id: c.conversation_id!, title: c.title!, projectId: c.gizmo_id ?? null, updateTime: null })), now: new Date(0) })
  for (const c of chats) job.state[c.conversation_id!] = { status: 'done', assets: 'done' }
  return { store, job }
}

async function build(options: JobOptions = OPTIONS) {
  const { store, job } = await setup(options)
  const files: ExportFile[] = []
  const zip = new ZipWriter(1)
  const result = await buildExport(job, store, { exportedAt: when, version: '0.0.7', logJsonl: '' }, (f) => {
    files.push(f)
    zip.add(f.path, f.data, when, f.store === true)
  })
  const unzipped = unzipSync(new Uint8Array(Buffer.concat(await zip.finish())))
  return { files, result, unzipped, text: (p: string) => strFromU8(unzipped[`${root}/${p}`]!) }
}

describe('buildExport with files', async () => {
  const { files, result, unzipped, text } = await build()

  it('writes each file once per folder into assets/, with stable unique names', () => {
    const assets = Object.keys(unzipped).filter((p) => p.includes('/assets/')).sort()
    expect(assets).toEqual(
      [
        `${root}/Holidays/assets/holiday photo (cccc3333).jpg`,
        `${root}/Holidays/assets/report (00000001).pdf`,
        `${root}/Holidays/assets/Beach painting (00000001).png`,
        `${root}/Holidays/assets/plot (00000001).png`,
        `${root}/${NO_PROJECT_DIR}/assets/holiday photo (cccc3333).jpg`,
        `${root}/${NO_PROJECT_DIR}/assets/report (00000001).pdf`,
        `${root}/${NO_PROJECT_DIR}/assets/Beach painting (00000001).png`,
        `${root}/${NO_PROJECT_DIR}/assets/plot (00000001).png`,
      ].sort(),
    )
    expect(unzipped[`${root}/Holidays/assets/report (00000001).pdf`]).toEqual(PDF)
    expect(files.filter((f) => f.binary).every((f) => f.store === true)).toBe(true) // png/pdf are stored, not deflated
  })

  it('HTML embeds the images and links the PDF; Markdown links both', () => {
    const html = text('Holidays/First.html')
    expect(html).toContain('<img src="data:image/png;base64,')
    expect(html).toContain('<a href="assets/report%20%2800000001%29.pdf">report.pdf</a>')
    const md = text('Holidays/First.md')
    expect(md).toContain('![Image: holiday photo.jpg](assets/holiday%20photo%20%28cccc3333%29.jpg)')
    expect(md).toContain('[Chart not available: file_00000000c4a7000000000000000c4a7 (not downloaded)]')
    expect(md).toContain('[Attachment not available: old notes.docx (no longer stored by ChatGPT)]')
  })

  it('marks chats with missing files as partial and explains it in errors.txt', () => {
    expect(result.counts).toEqual({ ok: 0, partial: 3, failed: 0 })
    expect(text('errors.txt')).toContain('PARTIAL  First (00000000-0000-4000-8000-0000000000a1): 2 files not available (no longer stored by ChatGPT, not downloaded)')
  })

  it('writes a manifest that validates, with every file status and path', () => {
    const manifest = JSON.parse(text('manifest.json'))
    const schema = JSON.parse(readFileSync(resolve(import.meta.dirname, '../core/manifest.v1.schema.json'), 'utf8'))
    const validate = new Ajv2020({ strict: true, validateFormats: false }).compile(schema)
    expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true)
    expect(manifest.options).toMatchObject({ downloadImages: true, downloadFiles: true })
    const first = manifest.conversations[0]
    expect(first.status).toBe('partial')
    expect(first.assets.map((a: { status: string; path: string | null }) => `${a.status}:${a.path}`)).toEqual([
      'ok:Holidays/assets/holiday photo (cccc3333).jpg',
      'ok:Holidays/assets/report (00000001).pdf',
      'absent:null',
      'ok:Holidays/assets/Beach painting (00000001).png',
      'absent:null',
      'ok:Holidays/assets/plot (00000001).png',
    ])
  })

  it('HTML-only exports keep embedded images inside the HTML (no duplicate in assets/), files still go to assets/', async () => {
    const only = await build({ ...OPTIONS, formats: ['html'] })
    const assets = Object.keys(only.unzipped).filter((p) => p.includes('/assets/'))
    expect(assets.every((p) => p.endsWith('.pdf'))).toBe(true)
    expect(assets).toHaveLength(2)
  })

  it('with the Open WebUI file, images are written to assets/ too and listed per message for the importer', async () => {
    const owui = await build({ ...OPTIONS, formats: ['html', 'openwebui'] })
    const assets = Object.keys(owui.unzipped).filter((p) => p.includes('/assets/'))
    expect(assets).toHaveLength(8)
    const entries = JSON.parse(owui.text('openwebui-import.json'))
    const first = entries[0].meta.chatgpt.assets
    expect(first.map((a: { messageId: string; path: string }) => `${a.messageId}:${a.path}`)).toEqual([
      'u1:Holidays/assets/holiday photo (cccc3333).jpg',
      'u1:Holidays/assets/report (00000001).pdf',
      'a2-img:Holidays/assets/Beach painting (00000001).png',
      'a3-out:Holidays/assets/plot (00000001).png',
    ])
    for (const a of first) expect(owui.unzipped[`${root}/${a.path}`]?.length).toBe(a.bytes)
    // every listed message exists in the chat
    for (const a of first) expect(entries[0].chat.history.messages[a.messageId]).toBeDefined()
  })

  it('downloads switched off: files are "skipped", chats stay ok-or-partial only because of warnings', async () => {
    const off = await build({ ...OPTIONS, downloadImages: false, downloadFiles: false })
    expect(Object.keys(off.unzipped).some((p) => p.includes('/assets/'))).toBe(false)
    expect(off.result.counts).toEqual({ ok: 3, partial: 0, failed: 0 })
    const manifest = JSON.parse(off.text('manifest.json'))
    expect(new Set(manifest.conversations[0].assets.map((a: { status: string; reason: string }) => `${a.status}:${a.reason}`))).toEqual(new Set(['skipped:option-off']))
    expect(off.text('Holidays/First.md')).toContain('Not included in this export')
  })
})
