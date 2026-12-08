// Rich content: charts, canvas, voice in the model; images/files/absent markers in every format.
import { describe, expect, it } from 'vitest'
import { RICH, RICH_IDS } from '../../test/fixtures/rich'
import { toBase64, type AssetLookup, type AssetView } from './assets'
import { renderHtml } from './html'
import { assetsOf } from './manifest'
import { renderMarkdown } from './markdown'
import type { Block, Message } from './model'
import { normalizeConversation } from './normalize'
import { toOpenWebUI } from './openwebui'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const types = (m: Message): string[] => m.blocks.map((b) => (b.type === 'image' ? `image:${b.origin}` : b.type === 'canvas' ? `canvas:${b.action}` : b.type))

describe('normalize: rich content (defaults)', () => {
  const { conversation: c, warnings } = normalizeConversation(RICH)

  it('produces no warnings and keeps turns in order', () => {
    expect(warnings).toEqual([])
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant'])
  })
  it('keeps the upload with its real name and size, plus both attachments', () => {
    expect(types(c.messages[0]!)).toEqual(['image:upload', 'attachment', 'attachment', 'text'])
    expect(c.messages[0]!.blocks[0]).toMatchObject({ fileId: RICH_IDS.upload, name: 'holiday photo.jpg', width: 800, height: 600 })
  })
  it('shows the generated image with its title', () => {
    expect(c.messages[3]!.blocks).toEqual([expect.objectContaining({ type: 'image', origin: 'generated', fileId: RICH_IDS.generated, title: 'Beach painting' })])
  })
  it('shows code-interpreter charts (from aggregate_result and from python image parts) without tool steps', () => {
    expect(types(c.messages[5]!)).toEqual(['image:code', 'image:code', 'text'])
    expect(c.messages[5]!.blocks[0]).toMatchObject({ fileId: RICH_IDS.chart, width: 989, height: 440 })
    expect(c.messages[5]!.blocks[1]).toMatchObject({ fileId: RICH_IDS.pythonPart })
  })
  it('shows the canvas document when created and after each edit; comments stay hidden', () => {
    expect(types(c.messages[7]!)).toEqual(['canvas:created', 'text'])
    expect(c.messages[7]!.blocks[0]).toMatchObject({ title: 'Trip plan', docType: 'document' })
    expect(types(c.messages[9]!)).toEqual(['canvas:edited', 'text'])
    expect((c.messages[9]!.blocks[0] as Extract<Block, { type: 'canvas' }>).content).toBe('# Trip plan\n\n- Day 1: beach\n- Day 2: <b>museum</b>\n- Day 3: hike ($20)')
  })
  it('voice turns export their transcription', () => {
    expect(c.messages[10]!.blocks).toEqual([{ type: 'text', markdown: 'Thanks, that sounds great', plain: true }])
    expect(c.messages[11]!.blocks).toEqual([expect.objectContaining({ type: 'text', markdown: 'You are welcome!' })])
  })
  it('with tool steps on, the code run output appears too, before the chart', () => {
    const full = normalizeConversation(RICH, { includeToolSteps: true }).conversation
    const turn = full.messages[5]!
    expect(types(turn)).toEqual(['tool', 'tool', 'image:code', 'image:code', 'text'])
  })
})

describe('renderers with downloaded and missing files', () => {
  const { conversation: c } = normalizeConversation(RICH)
  const dataUri = `data:image/png;base64,${toBase64(PNG)}`
  const views: Record<string, AssetView> = {
    [RICH_IDS.upload]: { status: 'ok', path: 'assets/holiday photo (cccc3333).jpg', exportPath: '_No project/assets/holiday photo (cccc3333).jpg', mimeType: 'image/png', bytes: PNG.length, dataUri },
    [RICH_IDS.doc]: { status: 'ok', path: 'assets/report (00000001).pdf', exportPath: '_No project/assets/report (00000001).pdf', mimeType: 'application/pdf', bytes: 2048 },
    [RICH_IDS.gone]: { status: 'absent', reason: 'not-found' },
    [RICH_IDS.generated]: { status: 'ok', path: null, exportPath: null, mimeType: 'image/png', bytes: PNG.length, dataUri },
    [RICH_IDS.chart]: { status: 'absent', reason: 'not-downloaded' },
    [RICH_IDS.pythonPart]: { status: 'skipped', reason: 'option-off' },
  }
  const assets: AssetLookup = (id) => (id ? (views[id] ?? null) : null)
  const html = renderHtml(c, { assets })
  const md = renderMarkdown(c, { assets })
  const owui = JSON.stringify(toOpenWebUI(c, { assets }))

  it('HTML embeds images as data: URIs and links files next to it', () => {
    expect(html).toContain(`<img src="${dataUri}" alt="Image: holiday photo.jpg" width="800" height="600">`)
    expect(html).toContain('<figcaption>Generated image: Beach painting</figcaption>')
    expect(html).toContain('<a href="assets/report%20%2800000001%29.pdf">report.pdf</a>')
    expect(html).toContain('[Attachment not available: old notes.docx (no longer stored by ChatGPT)]')
    expect(html).toContain('[Chart not available: file_00000000c4a7000000000000000c4a7 (not downloaded)]')
    expect(html).toContain('[Chart: file-Py00000000000000000001 (600×400). Not included in this export]')
  })
  it('HTML renders the canvas safely (document as Markdown, raw HTML shown as text)', () => {
    expect(html).toContain('<section class="canvas" dir="auto"><div class="label">Canvas: Trip plan</div>')
    expect(html).toContain('<details class="canvas" dir="auto"><summary>Canvas edited: Trip plan</summary>')
    expect(html).toContain('&lt;b&gt;museum&lt;/b&gt;')
    expect(html).not.toContain('<b>museum</b>')
    expect(html).toContain('Day 3: hike ($20)')
  })
  it('HTML never lets a foreign data: URI or SVG into an img src', () => {
    const evil: AssetLookup = () => ({ status: 'ok', path: 'assets/x.svg', exportPath: 'x/assets/x.svg', mimeType: 'image/svg+xml', bytes: 10, dataUri: 'data:image/svg+xml;base64,PHN2Zz4=' })
    const h = renderHtml(c, { assets: evil })
    expect(h).not.toContain('data:image/svg')
    expect(h).toContain('<a href="assets/x.svg">')
    const quoteBreak: AssetLookup = () => ({ status: 'ok', path: null, exportPath: null, mimeType: 'image/png', bytes: 1, dataUri: 'data:image/png;base64,AAAA" onerror="alert(1)' })
    expect(renderHtml(c, { assets: quoteBreak })).not.toContain('onerror')
  })
  it('Markdown links images and files in assets/ (percent-encoded) and marks missing ones', () => {
    expect(md).toContain('![Image: holiday photo.jpg](assets/holiday%20photo%20%28cccc3333%29.jpg)')
    expect(md).toContain('📎 [report.pdf](assets/report%20%2800000001%29.pdf) (application/pdf, 2 KB)')
    expect(md).toContain('*[Attachment not available: old notes.docx (no longer stored by ChatGPT)]*')
    expect(md).toContain('*[Generated image: Beach painting (1024×1024, image/png, 11 B), embedded in the HTML file of this chat]*')
    expect(md).toContain('> **Canvas: Trip plan**')
    expect(md).toContain('<summary>Canvas edited: Trip plan</summary>')
  })
  it('Open WebUI gets notes with the export path, never links it cannot open', () => {
    expect(owui).toContain('saved in the export as `_No project/assets/holiday photo (cccc3333).jpg`')
    expect(owui).toContain('saved in the export as `_No project/assets/report (00000001).pdf`')
    expect(owui).not.toContain('](assets/')
    expect(owui).not.toContain('data:image')
  })
  it('Open WebUI lists the files per message for the importer (only files that exist in the export)', () => {
    const entry = toOpenWebUI(c, { assets })
    expect(entry.meta.chatgpt.assets).toEqual([
      { messageId: 'u1', role: 'user', fileId: RICH_IDS.upload, kind: 'image', name: 'holiday photo.jpg', mimeType: 'image/png', bytes: PNG.length, path: '_No project/assets/holiday photo (cccc3333).jpg' },
      { messageId: 'u1', role: 'user', fileId: RICH_IDS.doc, kind: 'file', name: 'report.pdf', mimeType: 'application/pdf', bytes: 2048, path: '_No project/assets/report (00000001).pdf' },
    ])
    expect(entry.chat.history.messages['u1']).toBeDefined()
    expect('assets' in toOpenWebUI(c).meta.chatgpt).toBe(false) // plain conversion: no key at all
  })
  it('the manifest lists every file once with its status', () => {
    expect(assetsOf(c, assets)).toEqual([
      { id: RICH_IDS.upload, kind: 'image', name: 'holiday photo.jpg', status: 'ok', path: '_No project/assets/holiday photo (cccc3333).jpg', reason: null, mimeType: 'image/png', bytes: PNG.length },
      { id: RICH_IDS.doc, kind: 'file', name: 'report.pdf', status: 'ok', path: '_No project/assets/report (00000001).pdf', reason: null, mimeType: 'application/pdf', bytes: 2048 },
      { id: RICH_IDS.gone, kind: 'file', name: 'old notes.docx', status: 'absent', path: null, reason: 'not-found' },
      { id: RICH_IDS.generated, kind: 'image', name: 'Beach painting', status: 'ok', path: null, reason: 'embedded-in-html', mimeType: 'image/png', bytes: PNG.length },
      { id: RICH_IDS.chart, kind: 'image', name: null, status: 'absent', path: null, reason: 'not-downloaded' },
      { id: RICH_IDS.pythonPart, kind: 'image', name: null, status: 'skipped', path: null, reason: 'option-off' },
    ])
  })
  it('without a lookup, the plain converter output is unchanged (placeholders)', () => {
    const plain = renderMarkdown(c)
    expect(plain).toContain('*[Image: holiday photo.jpg (800×600, image/jpeg). Not included in this export]*')
    expect(plain).toContain('*[Attachment: report.pdf (application/pdf)]*')
  })
})
