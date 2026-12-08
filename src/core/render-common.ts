/** Shared helpers for the renderers. */
import { encodePath, reasonText, sizeText, type AssetLookup, type AssetView } from './assets'
import { canvasLanguage, isCodeCanvas } from './canvas'
import type { Block, Conversation, Message, Source } from './model'
import { toIso } from './time'

export interface RenderContext {
  accountFingerprint?: string | null
  accountLabel?: string | null
  /** ISO time of the export (manifest + headers). */
  exportedAt?: string
  /** Downloaded / missing files of this conversation. Without it, images and files are plain placeholders. */
  assets?: AssetLookup
}

/** Markdown flavour: `md` links to files in `assets/`; `openwebui` only notes where they are (its UI cannot open them). */
export type MarkdownTarget = 'md' | 'openwebui'

export const sourceUrl = (c: Conversation): string =>
  c.projectId ? `https://chatgpt.com/g/${c.projectId}/c/${c.id}` : `https://chatgpt.com/c/${c.id}`

export const roleLabel = (m: Message): string => (m.role === 'user' ? 'You' : m.model ? `ChatGPT (${m.model})` : 'ChatGPT')

export const formatWhen = (seconds: number | null): string => {
  const iso = toIso(seconds)
  return iso ? iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC') : ''
}

function sizeLabel(b: { width: number | null; height: number | null; mimeType: string | null }): string {
  return [b.width && b.height ? `${b.width}×${b.height}` : null, b.mimeType].filter(Boolean).join(', ')
}

type ImageBlock = Extract<Block, { type: 'image' }>
type AttachmentBlock = Extract<Block, { type: 'attachment' }>
type CanvasBlock = Extract<Block, { type: 'canvas' }>

export const imageKind = (b: ImageBlock): string => (b.origin === 'generated' ? 'Generated image' : b.origin === 'code' ? 'Chart' : 'Image')
export const imageName = (b: ImageBlock): string => b.title || b.name || b.fileId || 'unnamed'

/** Image without a downloaded file: not part of this export, or missing (absent marker). */
export function imagePlaceholder(b: ImageBlock, view: AssetView | null = null): string {
  const details = sizeLabel(b)
  if (view?.status === 'absent') return `[${imageKind(b)} not available: ${imageName(b)} (${reasonText(view.reason)})]`
  return `[${imageKind(b)}: ${imageName(b)}${details ? ` (${details})` : ''}. Not included in this export]`
}

export function attachmentPlaceholder(b: AttachmentBlock, view: AssetView | null = null): string {
  if (view?.status === 'absent') return `[Attachment not available: ${b.name} (${reasonText(view.reason)})]`
  return `[Attachment: ${b.name}${b.mimeType ? ` (${b.mimeType})` : ''}]`
}

export const canvasLabel = (b: CanvasBlock): string => `Canvas${b.action === 'edited' ? ' edited' : ''}: ${b.title || 'Untitled'}`
export const CANVAS_UNREPLAYED = 'This edit could not be rebuilt from the chat; the raw JSON keeps it.'

const lookup = (assets: AssetLookup | undefined, fileId: string | null): AssetView | null => (assets ? assets(fileId) : null)

const fenceFor = (text: string): string => '`'.repeat(Math.max(3, 1 + Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length))))
const mdLabel = (s: string): string => s.replace(/([[\]\\*_`<>])/g, '\\$1')

function imageMarkdown(b: ImageBlock, view: AssetView | null, target: MarkdownTarget): string {
  if (view?.status !== 'ok') return `*${imagePlaceholder(b, view)}*`
  const details = [b.width && b.height ? `${b.width}×${b.height}` : null, view.mimeType, sizeText(view.bytes)].filter(Boolean).join(', ')
  if (target === 'openwebui' || !view.path) {
    const where = view.exportPath ? `saved in the export as \`${view.exportPath}\`` : 'embedded in the HTML file of this chat'
    return `*[${imageKind(b)}: ${mdLabel(imageName(b))} (${details}), ${where}]*`
  }
  return `![${mdLabel(`${imageKind(b)}: ${imageName(b)}`)}](${encodePath(view.path)})`
}

function attachmentMarkdown(b: AttachmentBlock, view: AssetView | null, target: MarkdownTarget): string {
  if (view?.status !== 'ok' || !view.path) return `*${attachmentPlaceholder(b, view)}*`
  const details = [view.mimeType, sizeText(view.bytes)].filter(Boolean).join(', ')
  if (target === 'openwebui') return `*[Attachment: ${mdLabel(b.name)} (${details}), saved in the export as \`${view.exportPath}\`]*`
  return `📎 [${mdLabel(b.name)}](${encodePath(view.path)}) (${details})`
}

function canvasMarkdown(b: CanvasBlock): string {
  let body: string
  if (b.content === null) body = `*${CANVAS_UNREPLAYED}*`
  else if (isCodeCanvas(b.docType)) {
    const fence = fenceFor(b.content)
    body = `${fence}${canvasLanguage(b.docType) ?? ''}\n${b.content}\n${fence}`
  } else body = mdSafe(b.content)
  const label = `Canvas${b.action === 'edited' ? ' edited' : ''}: ${b.title ? mdSafe(b.title) : 'Untitled'}`
  if (b.action === 'edited') return `<details>\n<summary>${label.replace(/[<>&]/g, '')}</summary>\n\n${body}\n\n</details>`
  return quote(`**${label}**\n\n${body}`)
}

/**
 * Make chat text safe for Markdown viewers that render raw HTML (Obsidian, Open WebUI, GitHub):
 * HTML tags in prose are shown literally (as ChatGPT shows them), script-like link targets are removed,
 * and Markdown images become links (opening the file never loads remote content).
 * Code spans and fenced code blocks are left untouched.
 */
/**
 * Our own links use an angle-bracket destination, [text](<https://…>). Escaping that `<` broke
 * every inline source link in Markdown and Open WebUI (href became "%3Chttps…"). Only a complete,
 * valid destination (http/https, no spaces or angle brackets, closed by `>)`) keeps its `<`, so
 * it can never turn into raw HTML.
 */
const keepAngle = (offset: number, whole: string): boolean =>
  whole.slice(offset - 2, offset) === '](' && /^<https?:\/\/[^<>\s]*>\)/i.test(whole.slice(offset))

/** HTML entities a Markdown viewer would decode inside a link target (`&#106;avascript:`). */
const NAMED_ENTITIES: Record<string, string> = { colon: ':', tab: '\t', newline: '\n', lpar: '(', rpar: ')', sol: '/', period: '.', excl: '!', amp: '&' }
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m: string, e: string) => {
    if (e[0] !== '#') return NAMED_ENTITIES[e.toLowerCase()] ?? m
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
}
/** A link target that could run code or load local/inline content, also when entity-encoded or split by spaces. */
export function isUnsafeLinkTarget(dest: string): boolean {
  // eslint-disable-next-line no-control-regex -- browsers ignore control characters and spaces inside a scheme
  return /^(javascript|vbscript|data|file):/i.test(decodeEntities(dest).replace(/[\u0000-\u0020\u007f<>]/g, ''))
}

export function mdSafe(text: string): string {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            // Unsafe link targets first, so the angle-bracket form [x](<javascript:…>) is caught too.
            .replace(/\]\(\s*<?\s*(?:javascript|vbscript|data|file):(?:[^()\s]|\([^()]*\))*\)/gi, '](#unsafe-link-removed)')
            // Entity-encoded or space-split schemes, e.g. [x](&#106;avascript:…), and reference definitions.
            .replace(/\]\(((?:[^()]|\([^()]*\))*)\)/g, (m: string, dest: string) => (isUnsafeLinkTarget(dest) ? '](#unsafe-link-removed)' : m))
            .replace(/^( {0,3}\[[^\]\n]+\]:[ \t]*)(\S+)/gm, (m: string, head: string, dest: string) => (isUnsafeLinkTarget(dest) ? `${head}#unsafe-link-removed` : m))
            .replace(/<(?=[A-Za-z/!?])/g, (m: string, offset: number, whole: string) => (keepAngle(offset, whole) ? m : '&lt;'))
            .replace(/!\[([^\]]*)\]\(/g, '[image: $1]('),
    )
    .join('')
}

export const quote = (text: string): string => text.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n')

/** Markdown for one block (used by the Markdown and Open WebUI renderers). */
export function blockToMarkdown(b: Block, assets?: AssetLookup, target: MarkdownTarget = 'md'): string {
  switch (b.type) {
    case 'text':
      return mdSafe(b.markdown)
    case 'image':
      return imageMarkdown(b, lookup(assets, b.fileId), target)
    case 'attachment':
      return attachmentMarkdown(b, lookup(assets, b.fileId), target)
    case 'canvas':
      return canvasMarkdown(b)
    case 'writing':
      return quote(`**Writing${b.subject ? `: ${mdSafe(b.subject)}` : ''}**\n\n${mdSafe(b.content)}`)
    case 'thinking':
      return `<details>\n<summary>Thinking</summary>\n\n${mdSafe(b.text)}\n\n</details>`
    case 'tool': {
      const longest = Math.max(0, ...(b.text.match(/`+/g) ?? []).map((r) => r.length))
      const fence = '`'.repeat(Math.max(3, longest + 1))
      return `<details>\n<summary>${b.label.replace(/[<>&]/g, '')}</summary>\n\n${fence}\n${b.text}\n${fence}\n\n</details>`
    }
    case 'unsupported':
      return `*[unsupported content: ${b.contentType.replace(/[<>&*[\]`]/g, '')}]*`
  }
}

/**
 * Sources list. Only http(s) and mailto addresses become links (characters that would end the
 * angle-bracket destination are percent-encoded); title and site are shown as text, never as HTML.
 */
export function sourcesMarkdown(sources: Source[]): string {
  if (!sources.length) return ''
  const text = (s: string) => mdSafe(s.replace(/([[\]\\])/g, '\\$1'))
  const line = (s: Source, i: number): string => {
    const url = s.url.trim()
    const safe = /^(https?:\/\/|mailto:)/i.test(url) && !isUnsafeLinkTarget(url)
    const title = text(s.title || url)
    const head = safe ? `[${title}](<${url.replace(/[<>\s]/g, (c) => encodeURIComponent(c))}>)` : `${title} (link removed: not a web address)`
    return `${i + 1}. ${head}${s.site && s.site !== s.title ? ` · ${text(s.site)}` : ''}`
  }
  return '**Sources**\n\n' + sources.map(line).join('\n')
}

export function messageMarkdown(m: Message, assets?: AssetLookup, target: MarkdownTarget = 'md'): string {
  const parts = m.blocks.map((b) => blockToMarkdown(b, assets, target)).filter((s) => s.trim() !== '')
  const src = sourcesMarkdown(m.sources)
  if (src) parts.push(src)
  return parts.join('\n\n')
}
