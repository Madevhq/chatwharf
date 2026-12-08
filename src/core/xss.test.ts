// XSS test: hostile content in every field the renderers write. The exported HTML must not
// contain anything that can run (scripts, event handlers, javascript:/data:/vbscript: links, frames, SVG) and keeps
// its CSP; Markdown must not carry clickable script links; the Open WebUI file is JSON (text only).
import { describe, expect, it } from 'vitest'
import type { AssetView } from './assets'
import { renderHtml } from './html'
import { renderMarkdown } from './markdown'
import type { Conversation } from './model'
import { toOpenWebUI } from './openwebui'

const EVIL = `<script>alert(1)</script><img src=x onerror=alert(2)><svg onload=alert(3)></svg><iframe src="javascript:alert(4)"></iframe><a href="javascript:alert(5)">a</a><style>body{background:url(javascript:alert(6))}</style><object data="x.swf"></object><math><mi xlink:href="javascript:alert(7)">m</mi></math>`
const LINKS = [
  '[l1](javascript:alert(11))',
  '[l2](JaVaScRiPt:alert(12))',
  '[l3]( javascript:alert(13))',
  '[l4](<javascript:alert(14)>)',
  '[l5](data:text/html;base64,PHNjcmlwdD5hbGVydCgxNSk8L3NjcmlwdD4=)',
  '[l6](vbscript:msgbox(16))',
  '[l7](&#106;avascript:alert(17))',
  '[l8](java\tscript:alert(18))',
  '![i1](javascript:alert(19))',
  '![i2](https://evil.example/track.png)',
  '[ok](https://example.com/?q="><script>alert(20)</script>)',
  '<https://example.com/"onmouseover="alert(21)>',
  '[ref][r1]\n\n[r1]: javascript:alert(22)',
  '[file](file:///etc/passwd)',
].join('\n\n')
const CODE = '```html\n</code></pre><script>alert(30)</script>\n```\n\n`</code><img src=x onerror=alert(31)>`'

const conv: Conversation = {
  id: '00000000-0000-4000-8000-0000000000x1',
  title: `"><script>alert(40)</script>`,
  createdAt: 1_800_000_000,
  updatedAt: 1_800_000_100,
  projectId: 'g-p-test0000000000000000000000000001',
  projectName: `</title><script>alert(41)</script>`,
  models: ['gpt-test"><script>alert(42)</script>'],
  messages: [
    {
      id: 'u1',
      role: 'user',
      createdAt: 1_800_000_001,
      model: null,
      blocks: [
        { type: 'text', markdown: EVIL, plain: true },
        { type: 'attachment', fileId: 'file_00000000aaaa1111bbbb2222cccc3333', name: `"><img src=x onerror=alert(50)>.pdf`, mimeType: 'application/pdf', size: 10 },
        { type: 'image', origin: 'upload', fileId: 'file_00000000aaaa1111bbbb2222cccc4444', name: `"><svg onload=alert(51)>.png`, mimeType: 'image/png', width: 10, height: 10, title: null },
        { type: 'image', origin: 'upload', fileId: 'file_00000000aaaa1111bbbb2222cccc5555', name: 'svg-as-png.png', mimeType: 'image/svg+xml', width: 10, height: 10, title: null },
      ],
      sources: [],
    },
    {
      id: 'a1',
      role: 'assistant',
      createdAt: 1_800_000_002,
      model: 'gpt-test"><script>alert(60)</script>',
      blocks: [
        { type: 'text', markdown: `${EVIL}\n\n${LINKS}\n\n${CODE}`, plain: false },
        { type: 'thinking', text: EVIL },
        { type: 'tool', label: `<script>alert(61)</script>`, text: EVIL },
        { type: 'writing', content: EVIL, variant: '<b>v</b>', subject: '<script>alert(62)</script>' },
        { type: 'canvas', action: 'created', title: '<script>alert(63)</script>', docType: 'document', content: EVIL },
        { type: 'canvas', action: 'created', title: 'code', docType: 'code/html', content: EVIL },
        { type: 'unsupported', contentType: '<script>alert(64)</script>' },
      ],
      sources: [
        { url: 'javascript:alert(70)', title: '<script>alert(71)</script>', site: '<b>s</b>' },
        { url: 'https://example.com/" onclick="alert(72)', title: 'ok', site: 'example.com' },
        { url: 'data:text/html,<script>alert(73)</script>', title: 'data', site: 'x' },
      ],
    },
  ],
}

// A hostile "image" whose bytes are not an image, and one whose data URI tries to break out of the attribute.
const views: Record<string, AssetView> = {
  'file_00000000aaaa1111bbbb2222cccc3333': { status: 'ok', path: 'assets/"><img src=x onerror=alert(80)>.pdf', exportPath: 'P/assets/x.pdf', mimeType: 'application/pdf', bytes: 10 },
  'file_00000000aaaa1111bbbb2222cccc4444': { status: 'ok', path: null, exportPath: null, mimeType: 'image/png', bytes: 10, dataUri: 'data:image/png;base64,AAAA" onerror="alert(81)' },
  'file_00000000aaaa1111bbbb2222cccc5555': { status: 'ok', path: null, exportPath: null, mimeType: 'image/svg+xml', bytes: 10, dataUri: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoODIpPjwvc3ZnPg==' },
}
const ctx = { accountFingerprint: 'acct_0123456789abcdef', exportedAt: '2026-12-03T10:00:00.000Z', assets: (id: string | null) => (id ? (views[id] ?? null) : null) }

/** Every tag of an HTML string with its attributes (simple scanner; the renderer emits well-formed markup). */
function tags(html: string): { name: string; attrs: Record<string, string> }[] {
  const out: { name: string; attrs: Record<string, string> }[] = []
  for (const m of html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g)) {
    const attrs: Record<string, string> = {}
    for (const a of m[2]!.matchAll(/([^\s=>/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g)) attrs[a[1]!.toLowerCase()] = (a[2] ?? '').replace(/^["']|["']$/g, '')
    out.push({ name: m[1]!.toLowerCase(), attrs })
  }
  return out
}
const decode = (s: string) => s.replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

describe('HTML export under attack', () => {
  const html = renderHtml(conv, ctx)
  const all = tags(html)

  it('keeps the strict CSP and the no-referrer policy', () => {
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">`)
    expect(html).toContain('<meta name="referrer" content="no-referrer">')
  })

  it('contains no element that can run code or load content', () => {
    const banned = ['script', 'iframe', 'frame', 'object', 'embed', 'svg', 'math', 'link', 'base', 'form', 'input', 'button', 'video', 'audio', 'source', 'meta[refresh]']
    const names = all.map((t) => t.name)
    for (const b of banned) expect(names, b).not.toContain(b)
    expect(all.filter((t) => t.name === 'style')).toHaveLength(1) // our own stylesheet in <head>
    expect(all.filter((t) => t.name === 'meta').every((t) => t.attrs['http-equiv'] !== 'refresh')).toBe(true)
  })

  it('has no event-handler or style attribute anywhere', () => {
    for (const t of all) for (const a of Object.keys(t.attrs)) expect(/^on|^style$|^formaction$|^srcdoc$/.test(a), `${t.name} ${a}`).toBe(false)
  })

  it('every link goes to http(s), mailto, an in-page anchor or a relative assets/ path', () => {
    const hrefs = all.filter((t) => 'href' in t.attrs).map((t) => decode(t.attrs['href']!).trim())
    expect(hrefs.length).toBeGreaterThan(0)
    for (const h of hrefs) expect(/^(https?:\/\/|mailto:|#|assets\/)/i.test(h), h).toBe(true)
    for (const h of hrefs) expect(/^\s*(javascript|vbscript|data|file):/i.test(h), h).toBe(false)
  })

  it('images come only from our own raster data: URIs (never SVG, never remote)', () => {
    const srcs = all.filter((t) => 'src' in t.attrs).map((t) => t.attrs['src']!)
    for (const s of srcs) expect(s, s).toMatch(/^data:image\/(png|jpeg|gif|webp|avif|bmp);base64,[A-Za-z0-9+/]+=*$/)
    expect(html).not.toMatch(/src="data:image\/svg/i)
    expect(html).not.toMatch(/<img[^>]*evil\.example/) // a remote image becomes a plain link, never an <img>
  })

  it('hostile text appears only as visible, escaped text', () => {
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toMatch(/<script/i)
  })
})

describe('Markdown export under attack', () => {
  const md = renderMarkdown(conv, ctx)
  it('has no clickable script, data, vbscript or file links (inline, angle-bracket or reference style)', () => {
    for (const m of md.matchAll(/\]\(\s*<?\s*([^)\s>]*)/g)) expect(/^(javascript|vbscript|data|file):/i.test(m[1]!), m[1]).toBe(false)
    for (const m of md.matchAll(/^\s*\[[^\]]+\]:\s*<?(\S+)/gm)) expect(/^(javascript|vbscript|data|file):/i.test(m[1]!), m[1]).toBe(false)
  })
  it('shows raw HTML as text (escaped opening brackets), outside code blocks', () => {
    // front matter is YAML (values JSON-quoted, checked below), not rendered as Markdown
    const body = md.replace(/^---\n[\s\S]*?\n---\n/, '')
    const prose = body.replace(/(`{3,})[\s\S]*?\1/g, '').replace(/`[^`\n]*`/g, '')
    // `\<` is a Markdown escape: shown as a literal "<", never parsed as HTML
    expect(prose.match(/(^|[^\\])<(script|img|svg|iframe|object|style|math|a)\b.{0,40}/im)?.[0]).toBeUndefined()
  })
  it('front matter values stay quoted (no YAML injection)', () => {
    const front = md.split('\n---\n')[0]!
    for (const line of front.split('\n').filter((l) => /^(title|project_name):/.test(l))) expect(line).toMatch(/^[a-z_]+: ".*"$/)
  })
})

describe('Open WebUI export under attack', () => {
  it('message text outside code blocks carries no raw HTML and no script links', () => {
    const e = toOpenWebUI(conv, ctx)
    for (const m of e.chat.messages) {
      const prose = m.content.replace(/(`{3,})[\s\S]*?\1/g, '').replace(/`[^`\n]*`/g, '')
      expect(prose.match(/(^|[^\\])<(script|img|svg|iframe|object|style|math|a)\b.{0,40}/im)?.[0]).toBeUndefined()
      for (const d of prose.matchAll(/\]\(\s*<?([^)>]*)/g)) expect(/^(javascript|vbscript|data|file):/i.test(d[1]!.trim()), d[1]).toBe(false)
    }
  })
})
