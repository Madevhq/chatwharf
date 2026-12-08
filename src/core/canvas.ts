/**
 * Canvas documents. The model writes a canvas through tool calls whose arguments are JSON:
 * - `…create_textdoc` {name, type, content}: a new document (type "document" or "code/<language>");
 * - `…update_textdoc` {updates: [{pattern, multiple, replacement}]}: Python-regex edits of the current document;
 * - `…comment_textdoc` {comments: [...]}: review comments, no content change.
 * The chat only stores these calls, so the document text is rebuilt by replaying them in order.
 * An edit that cannot be replayed yields `content: null` (shown as a note; the raw JSON keeps the call).
 */
import type { Block } from './model'

export type CanvasCall = 'create' | 'update' | 'comment'

interface Doc {
  title: string | null
  docType: string | null
  content: string | null
}

export interface CanvasState {
  current: Doc | null
}

export const newCanvasState = (): CanvasState => ({ current: null })

/** Tool name → canvas action. Matches the suffix only: tool namespaces can be renamed or opaque. */
export function canvasCall(recipient: string | null | undefined): CanvasCall | null {
  const m = /(?:^|\.)(create|update|comment)_textdoc$/.exec(recipient ?? '')
  return m ? (m[1] as CanvasCall) : null
}

const parseObject = (text: string): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/** Python `re` syntax → JavaScript RegExp source (the parts canvas edits use). */
export function pythonToJsRegex(pattern: string): string {
  return pattern
    .replace(/\(\?P<([A-Za-z_][A-Za-z0-9_]*)>/g, '(?<$1>')
    .replace(/\(\?P=([A-Za-z_][A-Za-z0-9_]*)\)/g, '\\k<$1>')
    .replace(/\\A/g, '^')
    .replace(/\\Z/g, '$')
}

/**
 * Apply one canvas edit. The replacement is inserted literally (never as a `$1` template),
 * so code containing `$` or backslashes stays intact. Returns null when the pattern is invalid or does not match.
 */
export function applyCanvasUpdate(content: string, update: { pattern: string; multiple: boolean; replacement: string }): string | null {
  if (update.pattern === '.*' || update.pattern === '(?s).*' || update.pattern === '^.*$') return update.replacement
  let re: RegExp
  try {
    re = new RegExp(pythonToJsRegex(update.pattern.replace(/^\(\?s\)/, '')), update.multiple ? 'gs' : 's')
  } catch {
    return null
  }
  if (!re.test(content)) return null
  re.lastIndex = 0
  return content.replace(re, () => update.replacement)
}

/**
 * One canvas tool call → a canvas block, or null when the call carries nothing to show
 * (comments, unreadable arguments). Updates the running state for later edits.
 */
export function canvasBlock(state: CanvasState, call: CanvasCall, argumentsText: string): Extract<Block, { type: 'canvas' }> | null {
  const args = parseObject(argumentsText)
  if (!args || call === 'comment') return null
  if (call === 'create') {
    const content = str(args.content)
    if (content === null) return null
    const doc: Doc = { title: str(args.name), docType: str(args.type), content }
    state.current = doc
    return { type: 'canvas', action: 'created', title: doc.title, docType: doc.docType, content }
  }
  const updates = Array.isArray(args.updates) ? args.updates : []
  const doc = state.current ?? { title: null, docType: null, content: null }
  let content = doc.content
  for (const u of updates) {
    const o = u && typeof u === 'object' ? (u as Record<string, unknown>) : {}
    const pattern = str(o.pattern)
    const replacement = str(o.replacement)
    if (pattern === null || replacement === null) {
      content = null
      break
    }
    content = content === null ? (pattern === '.*' ? replacement : null) : applyCanvasUpdate(content, { pattern, multiple: o.multiple === true, replacement })
    if (content === null) break
  }
  if (!updates.length) content = null
  state.current = { ...doc, content }
  return { type: 'canvas', action: 'edited', title: doc.title, docType: doc.docType, content }
}

/** Fenced-code language from a canvas type such as "code/python". */
export const canvasLanguage = (docType: string | null): string | null => {
  const m = /^code\/([A-Za-z0-9+#._-]{1,30})$/.exec(docType ?? '')
  return m ? m[1]! : null
}

export const isCodeCanvas = (docType: string | null): boolean => (docType ?? '').startsWith('code')
