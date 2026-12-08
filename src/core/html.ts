/**
 * HTML renderer: one self-contained file, no scripts, strict CSP, sanitized output.
 * Markdown → HTML with `marked`; raw HTML in chat text is shown as text, unsafe link schemes are dropped,
 * and Markdown images are turned into links so opening the file never loads remote content.
 */
import { Marked, type RendererThis, type Tokens } from 'marked'
import { encodePath, isEmbeddable, sizeText, type AssetLookup, type AssetView } from './assets'
import { isCodeCanvas } from './canvas'
import type { Block, Conversation, Message } from './model'
import { attachmentPlaceholder, CANVAS_UNREPLAYED, canvasLabel, formatWhen, imageKind, imageName, imagePlaceholder, roleLabel, sourceUrl, type RenderContext } from './render-common'
import { toIso } from './time'

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const SAFE_HREF = /^(https?:|mailto:)/i

function safeHref(href: string): string | null {
  const h = href.trim()
  return SAFE_HREF.test(h) ? h : null
}

const md = new Marked({ gfm: true, breaks: false, async: false })
md.use({
  renderer: {
    html(token: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(token.text)
    },
    link(this: RendererThis, token: Tokens.Link) {
      const inner = this.parser.parseInline(token.tokens)
      const href = safeHref(token.href)
      return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer nofollow">${inner}</a>` : inner
    },
    image(token: Tokens.Image) {
      const href = safeHref(token.href)
      const label = escapeHtml(`[image: ${token.text || 'untitled'}]`)
      return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer nofollow">${label}</a>` : label
    },
  },
})

export const markdownToHtml = (markdown: string): string => md.parse(markdown) as string

const view = (assets: AssetLookup | undefined, fileId: string | null): AssetView | null => (assets ? assets(fileId) : null)

/** Only our own data: URIs of sniffed raster images ever reach an img src (CSP allows img-src data: only). */
const SAFE_DATA_URI = /^data:image\/(png|jpeg|gif|webp|avif|bmp);base64,[A-Za-z0-9+/]+=*$/

function imageHtml(b: Extract<Block, { type: 'image' }>, v: AssetView | null): string {
  if (v?.status !== 'ok') return `<p class="placeholder">${escapeHtml(imagePlaceholder(b, v))}</p>`
  const label = `${imageKind(b)}: ${imageName(b)}`
  if (v.dataUri && isEmbeddable(v.mimeType) && SAFE_DATA_URI.test(v.dataUri)) {
    const size = b.width && b.height ? ` width="${b.width}" height="${b.height}"` : ''
    const caption = b.title || b.name ? `<figcaption>${escapeHtml(label)}</figcaption>` : ''
    return `<figure class="image"><img src="${v.dataUri}" alt="${escapeHtml(label)}"${size}>${caption}</figure>`
  }
  if (v.path) return `<p class="file">🖼 <a href="${escapeHtml(encodePath(v.path))}">${escapeHtml(label)}</a> <span class="site">(${escapeHtml(sizeText(v.bytes))})</span></p>`
  return `<p class="placeholder">${escapeHtml(imagePlaceholder(b))}</p>`
}

function attachmentHtml(b: Extract<Block, { type: 'attachment' }>, v: AssetView | null): string {
  if (v?.status !== 'ok' || !v.path) return `<p class="placeholder">${escapeHtml(attachmentPlaceholder(b, v))}</p>`
  const details = [v.mimeType, sizeText(v.bytes)].filter(Boolean).join(', ')
  return `<p class="file">📎 <a href="${escapeHtml(encodePath(v.path))}">${escapeHtml(b.name)}</a> <span class="site">(${escapeHtml(details)})</span></p>`
}

function canvasHtml(b: Extract<Block, { type: 'canvas' }>): string {
  const body =
    b.content === null
      ? `<p class="placeholder">${escapeHtml(CANVAS_UNREPLAYED)}</p>`
      : isCodeCanvas(b.docType)
        ? `<pre><code>${escapeHtml(b.content)}</code></pre>`
        : `<div class="md">${markdownToHtml(b.content)}</div>`
  if (b.action === 'edited') return `<details class="canvas" dir="auto"><summary>${escapeHtml(canvasLabel(b))}</summary>${body}</details>`
  return `<section class="canvas" dir="auto"><div class="label">${escapeHtml(canvasLabel(b))}</div>${body}</section>`
}

function blockHtml(b: Block, assets?: AssetLookup): string {
  switch (b.type) {
    case 'text':
      return b.plain ? `<div class="plain" dir="auto">${escapeHtml(b.markdown)}</div>` : `<div class="md" dir="auto">${markdownToHtml(b.markdown)}</div>`
    case 'image':
      return imageHtml(b, view(assets, b.fileId))
    case 'attachment':
      return attachmentHtml(b, view(assets, b.fileId))
    case 'canvas':
      return canvasHtml(b)
    case 'writing':
      return `<section class="writing" dir="auto"><div class="label">Writing${b.subject ? `: ${escapeHtml(b.subject)}` : ''}</div><div class="plain">${escapeHtml(b.content)}</div></section>`
    case 'thinking':
      return `<details class="aside"><summary>Thinking</summary><div class="md" dir="auto">${markdownToHtml(b.text)}</div></details>`
    case 'tool':
      return `<details class="aside"><summary>${escapeHtml(b.label)}</summary><pre>${escapeHtml(b.text)}</pre></details>`
    case 'unsupported':
      return `<p class="placeholder">${escapeHtml(`[unsupported content: ${b.contentType}]`)}</p>`
  }
}

function messageHtml(m: Message, assets?: AssetLookup): string {
  const sources = m.sources.length
    ? `<div class="sources"><div class="label">Sources</div><ol>${m.sources
        .map((s) => {
          const href = safeHref(s.url)
          const title = escapeHtml(s.title)
          return `<li>${href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer nofollow">${title}</a>` : title}${s.site && s.site !== s.title ? ` <span class="site">· ${escapeHtml(s.site)}</span>` : ''}</li>`
        })
        .join('')}</ol></div>`
    : ''
  const when = formatWhen(m.createdAt)
  return `<article class="msg ${m.role}"><header><span class="who">${escapeHtml(roleLabel(m))}</span>${when ? `<time>${escapeHtml(when)}</time>` : ''}</header>${m.blocks.map((b) => blockHtml(b, assets)).join('')}${sources}</article>`
}

const CSS = `:root{color-scheme:light dark;--bg:#fff;--fg:#1f2328;--muted:#6b7280;--user:#f3f4f6;--border:#e5e7eb;--code:#f6f8fa;--accent:#2563eb}
@media (prefers-color-scheme:dark){:root{--bg:#111316;--fg:#e6e6e6;--muted:#9ca3af;--user:#1e2227;--border:#2d333b;--code:#1a1e23;--accent:#60a5fa}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans","Noto Sans Arabic",sans-serif}
main{max-width:860px;margin:0 auto;padding:2rem 1rem}h1{font-size:1.6rem;margin:0 0 .25rem}.meta{color:var(--muted);font-size:.85rem;margin-bottom:2rem}
.msg{border:1px solid var(--border);border-radius:12px;padding:1rem 1.25rem;margin:1rem 0}.msg.user{background:var(--user)}
.msg header{display:flex;justify-content:space-between;gap:1rem;font-size:.85rem;color:var(--muted);margin-bottom:.5rem}.who{font-weight:600}
.plain{white-space:pre-wrap;overflow-wrap:anywhere}pre{background:var(--code);padding:.75rem;border-radius:8px;overflow:auto}code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em}
table{border-collapse:collapse;display:block;overflow:auto}th,td{border:1px solid var(--border);padding:.3rem .6rem}a{color:var(--accent)}
.writing{border-left:4px solid var(--accent);padding:.5rem 1rem;margin:.75rem 0;background:var(--code);border-radius:0 8px 8px 0}.label{font-weight:600;font-size:.85rem;color:var(--muted);margin-bottom:.25rem}
.placeholder{color:var(--muted);font-style:italic}.aside{margin:.5rem 0;color:var(--muted)}.sources{margin-top:1rem;font-size:.9rem}.site{color:var(--muted)}
.image{margin:.75rem 0}.image img{max-width:100%;height:auto;border-radius:8px;border:1px solid var(--border)}.image figcaption{color:var(--muted);font-size:.85rem}
.canvas{border:1px solid var(--border);border-radius:8px;padding:.5rem 1rem;margin:.75rem 0}.canvas summary{cursor:pointer;color:var(--muted);font-weight:600}`

export function renderHtml(c: Conversation, ctx: RenderContext = {}): string {
  const metaTags: [string, string | null | undefined][] = [
    ['chatgpt:conversation_id', c.id],
    ['chatgpt:project_id', c.projectId],
    ['chatgpt:project_name', c.projectName],
    ['chatgpt:account_fingerprint', ctx.accountFingerprint],
    ['chatgpt:account_label', ctx.accountLabel],
    ['chatgpt:created', toIso(c.createdAt)],
    ['chatgpt:updated', toIso(c.updatedAt)],
    ['chatgpt:models', c.models.join(',')],
    ['chatgpt:source_url', sourceUrl(c)],
    ['chatgpt:exported_at', ctx.exportedAt],
  ]
  const metaHtml = metaTags
    .filter((t): t is [string, string] => typeof t[1] === 'string' && t[1] !== '')
    .map(([k, v]) => `<meta name="${escapeHtml(k)}" content="${escapeHtml(v)}">`)
    .join('\n')
  const sub = [c.projectName ? `Project: ${c.projectName}` : null, formatWhen(c.createdAt) ? `Created ${formatWhen(c.createdAt)}` : null, c.models.length ? `Models: ${c.models.join(', ')}` : null]
    .filter(Boolean)
    .join(' · ')
  return `<!doctype html>
<html lang="und">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="chatwharf">
${metaHtml}
<title>${escapeHtml(c.title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1 dir="auto">${escapeHtml(c.title)}</h1>
<div class="meta">${escapeHtml(sub)}</div>
${c.messages.map((m) => messageHtml(m, ctx.assets)).join('\n')}
</main>
</body>
</html>
`
}
