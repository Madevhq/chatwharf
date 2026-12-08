// Edge cases: odd titles and project names, duplicates, a very long chat,
// an empty chat, and the zip itself (unique, legal, UTF-8 flagged names).
import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import type { ApiConversation, ApiNode } from '../core/types'
import { buildExport, exportRootName, type ExportFile } from './build'
import { MemoryStore } from './store'
import { newJob, type JobOptions } from './types'
import { ZipWriter } from './zip'

const FP = 'acct_0123456789abcdef'
const OPTIONS: JobOptions = { formats: ['html', 'md', 'openwebui', 'raw'], includeReasoning: false, includeToolSteps: false, stripTracking: true, asciiOnly: false, downloadImages: false, downloadFiles: false }
const when = new Date(2026, 11, 3, 10, 15)
const root = exportRootName(when)
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ch = String.fromCharCode

/** A linear chat with `turns` user/assistant pairs (0 = only the root node). */
function chat(n: number, title: string, gizmo: string | null, turns = 1): ApiConversation {
  const mapping: Record<string, ApiNode> = { root: { id: 'root', parent: null, children: [], message: null } }
  let last = 'root'
  for (let i = 0; i < turns * 2; i++) {
    const mid = `m${i}`
    const role = i % 2 ? 'assistant' : 'user'
    mapping[mid] = {
      id: mid,
      parent: last,
      children: [],
      message: { id: mid, author: { role }, create_time: 1_800_000_000 + i, content: { content_type: 'text', parts: [`${role} message ${i}`] }, recipient: 'all', metadata: role === 'assistant' ? { model_slug: 'gpt-test' } : {} },
    } as ApiNode
    mapping[last]!.children!.push(mid)
    last = mid
  }
  return { conversation_id: id(n), title, create_time: 1_800_000_000, update_time: 1_800_000_100, current_node: last, mapping, gizmo_id: gizmo } as ApiConversation
}

const P = {
  trailing: 'g-p-edge000000000000000000000000001',
  slash: 'g-p-edge000000000000000000000000002',
  space: 'g-p-edge000000000000000000000000003',
  empty: 'g-p-edge000000000000000000000000004',
  con: 'g-p-edge000000000000000000000000005',
  arabic: 'g-p-edge000000000000000000000000006',
}
const PROJECTS = [
  { id: P.trailing, name: 'Travel Notes ' },
  { id: P.slash, name: 'A/B' },
  { id: P.space, name: 'a b' }, // cleans to the same folder name as "A/B" (case-insensitive)
  { id: P.empty, name: '   ' },
  { id: P.con, name: 'CON' },
  { id: P.arabic, name: 'مشروع البحث والتطوير' },
]
const TITLES: [string, string | null][] = [
  ['', P.trailing],
  ['   ', P.trailing],
  ['???', P.trailing],
  ['Notes', P.slash],
  ['notes', P.slash],
  ['NOTES', P.slash],
  ['a'.repeat(300), P.space],
  ['ع'.repeat(200), P.arabic],
  [`invoice${ch(0x202e)}lmth.exe`, P.empty],
  [`zero${ch(0x200b)}width${ch(0xfeff)}`, P.empty],
  ['<script>alert(1)</script> & "quotes"', P.con],
  ['Line 1\nLine 2: "quoted" # not a comment', P.con],
  ['CON', null],
  ['trailing dots...', null],
  ['🧪'.repeat(80), null],
  ['Recherche & Développement: Été 2026', null],
]

async function build(extra: ApiConversation[] = []) {
  const store = new MemoryStore()
  const chats = [...TITLES.map(([t, g], i) => chat(i + 1, t, g)), ...extra]
  for (const c of chats) await store.putConversation({ fingerprint: FP, id: c.conversation_id!, updateTime: null, fetchedAt: '', bytes: 1, raw: c })
  const job = newJob({ fingerprint: FP, accountLabel: null, options: OPTIONS, projects: PROJECTS, pendingProjects: [], items: chats.map((c) => ({ id: c.conversation_id!, title: c.title!, projectId: c.gizmo_id ?? null, updateTime: null })), now: new Date(0) })
  for (const c of chats) job.state[c.conversation_id!] = { status: 'done' }
  const files: ExportFile[] = []
  const zip = new ZipWriter(1)
  const result = await buildExport(job, store, { exportedAt: when, version: 'test', logJsonl: '' }, (f) => {
    files.push(f)
    zip.add(f.path, f.data, when, f.store === true)
  })
  const bytes = new Uint8Array(Buffer.concat(await zip.finish()))
  return { files, result, bytes, unzipped: unzipSync(bytes), chats }
}

/** Central directory entries of a zip: name bytes + general-purpose flags. */
function centralDirectory(zip: Uint8Array): { name: string; flags: number }[] {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let eocd = zip.length - 22
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--
  const count = dv.getUint16(eocd + 10, true)
  let at = dv.getUint32(eocd + 16, true)
  const out: { name: string; flags: number }[] = []
  for (let i = 0; i < count; i++) {
    expect(dv.getUint32(at, true)).toBe(0x02014b50)
    const flags = dv.getUint16(at + 8, true)
    const nameLen = dv.getUint16(at + 28, true)
    const extra = dv.getUint16(at + 30, true)
    const comment = dv.getUint16(at + 32, true)
    out.push({ name: new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen)), flags })
    at += 46 + nameLen + extra + comment
  }
  return out
}

const utf8 = (s: string) => new TextEncoder().encode(s).length
// eslint-disable-next-line no-control-regex -- control characters are exactly what this test looks for
const ILLEGAL = /[<>:"\\|?*\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/

describe('edge cases', async () => {
  const { files, result, bytes, unzipped } = await build()
  const paths = files.map((f) => f.path)

  it('every chat converts; none fails', () => {
    expect(result.counts.failed).toBe(0)
    expect(result.manifest.conversations).toHaveLength(TITLES.length)
  })

  it('every path is unique (case-insensitive), legal on Windows, and has no empty, "." or ".." segment', () => {
    expect(new Set(paths.map((p) => p.toLowerCase())).size).toBe(paths.length)
    for (const p of paths) {
      for (const seg of p.split('/')) {
        expect(seg, p).not.toBe('')
        expect(['.', '..']).not.toContain(seg)
        expect(ILLEGAL.test(seg), p).toBe(false)
        expect(seg, p).not.toMatch(/[ .]$/)
        expect(seg.split('.')[0]!.toLowerCase(), p).not.toMatch(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/)
      }
    }
  })

  it('names stay within the caps: 150 UTF-8 bytes, chat files 80 and folders 60 UTF-16 units, suffixes included', () => {
    for (const p of paths) {
      const segs = p.split('/')
      for (const seg of segs) expect(utf8(seg), p).toBeLessThanOrEqual(150 + '.json'.length)
      for (const seg of segs.slice(0, -1)) expect(seg.length, p).toBeLessThanOrEqual(60)
      expect(segs[segs.length - 1]!.replace(/\.[a-z]+$/, '').length, p).toBeLessThanOrEqual(80)
    }
  })

  it('project folders: trailing space trimmed, colliding names kept apart, empty and reserved names handled', () => {
    const dirs = new Map(result.manifest.projects.map((p) => [p.id, p.dir]))
    expect(dirs.get(P.trailing)).toBe('Travel Notes')
    expect(dirs.get(P.slash)!.toLowerCase()).not.toBe(dirs.get(P.space)!.toLowerCase())
    expect(dirs.get(P.empty)).toBe('Project edge00')
    expect(dirs.get(P.con)).toBe('CON_')
    expect(dirs.get(P.arabic)).toBe('مشروع البحث والتطوير')
    // the manifest keeps the exact names for the importer
    expect(result.manifest.projects.find((p) => p.id === P.trailing)!.name).toBe('Travel Notes ')
  })

  it('the original title is kept everywhere inside the files', () => {
    const owui = JSON.parse(strFromU8(unzipped[`${root}/openwebui-import.json`]!)) as { chat: { title: string } }[]
    for (const [i, [title]] of TITLES.entries()) {
      const m = result.manifest.conversations.find((c) => c.id === id(i + 1))!
      expect(m.title).toBe(title.trim() || 'Untitled') // trimmed (JS trim also drops a BOM); blank becomes Untitled
      expect(owui.some((o) => o.chat.title === m.title)).toBe(true)
      const md = strFromU8(unzipped[`${root}/${m.files.md}`]!)
      const front = /^title: (.*)$/m.exec(md)![1]!
      expect(JSON.parse(front)).toBe(m.title) // YAML double-quoted = JSON string: newlines, quotes and # survive
    }
  })

  it('HTML: a title with markup is escaped, never executed', () => {
    const m = result.manifest.conversations.find((c) => c.title.startsWith('<script>'))!
    const html = strFromU8(unzipped[`${root}/${m.files.html}`]!)
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;')
    expect(html).not.toMatch(/<script/i)
  })

  it('duplicate titles in one project get distinct, stable names', () => {
    const notes = result.manifest.conversations.filter((c) => c.title.toLowerCase() === 'notes').map((c) => c.files.html!.split('/')[1])
    expect(new Set(notes.map((n) => n!.toLowerCase())).size).toBe(3)
  })

  it('the zip flags non-ASCII names as UTF-8 (bit 11), so Windows shows Arabic and emoji names correctly', () => {
    const cd = centralDirectory(bytes)
    // eslint-disable-next-line no-control-regex -- ASCII range check
    const nonAscii = cd.filter((e) => /[^\x00-\x7f]/.test(e.name))
    expect(nonAscii.length).toBeGreaterThan(3)
    for (const e of nonAscii) expect(e.flags & 0x800, e.name).toBe(0x800)
  })

  it('every path fits Explorer "Extract all" into C:\\Users\\<20 letters>\\Downloads (259 characters, root twice)', () => {
    const base = `C:\\Users\\${'u'.repeat(20)}\\Downloads\\${root}\\`
    for (const p of paths) expect((base + (p.startsWith(`${root}/`) ? p : `${root}/${p}`)).length, p).toBeLessThanOrEqual(259)
  })
})

describe('size edge cases', () => {
  it('a very long chat (3,000 messages) converts completely and quickly', async () => {
    const started = Date.now()
    const { result, unzipped } = await build([chat(900, 'Very long chat', null, 1500)])
    const ms = Date.now() - started
    const m = result.manifest.conversations.find((c) => c.id === id(900))!
    expect(m.status).toBe('ok')
    const owui = JSON.parse(strFromU8(unzipped[`${root}/openwebui-import.json`]!)) as { chat: { title: string; messages: unknown[] } }[]
    expect(owui.find((o) => o.chat.title === 'Very long chat')!.chat.messages).toHaveLength(3000)
    expect(ms).toBeLessThan(15_000)
  })

  it('an empty chat (no messages at all) is exported as an empty chat, not as a failure', async () => {
    const { result } = await build([chat(901, 'Empty chat', null, 0)])
    const m = result.manifest.conversations.find((c) => c.id === id(901))!
    expect(m.status).not.toBe('failed')
  })
})
