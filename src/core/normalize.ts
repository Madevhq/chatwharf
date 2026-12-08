/**
 * ChatGPT conversation → normalized model.
 */
import { canvasBlock, canvasCall, newCanvasState, type CanvasState } from './canvas'
import { buildRefMap, plainMarkers, resolveCitations } from './citations'
import type { Block, Conversation, Message, NormalizeOptions, NormalizeResult, Source } from './model'
import { toEpochSeconds } from './time'
import type { ApiAttachment, ApiConversation, ApiImagePart, ApiMessage, ApiNode } from './types'
import { splitWritingBlocks } from './writing'

/**
 * Active branch: current_node → root via `parent`, reversed (order by the tree only, never by time).
 * Falls back to the newest leaf when current_node is missing.
 */
export function activePath(raw: ApiConversation): ApiNode[] {
  const nodes = raw.mapping ?? {}
  let start = raw.current_node && nodes[raw.current_node] ? raw.current_node : undefined
  if (!start) {
    const leaves = Object.values(nodes).filter((n) => !n.children || n.children.length === 0)
    leaves.sort((a, b) => (toEpochSeconds(b.message?.create_time) ?? 0) - (toEpochSeconds(a.message?.create_time) ?? 0))
    start = leaves[0]?.id
  }
  const path: ApiNode[] = []
  const seen = new Set<string>()
  let id: string | null | undefined = start
  while (id && nodes[id] && !seen.has(id)) {
    seen.add(id)
    path.push(nodes[id]!)
    id = nodes[id]!.parent
  }
  return path.reverse()
}

const isImagePart = (p: unknown): p is ApiImagePart =>
  typeof p === 'object' && p !== null && (p as { content_type?: unknown }).content_type === 'image_asset_pointer'

const fileIdOf = (pointer: string | undefined): string | null => (pointer ? pointer.replace(/^[a-z-]+:\/\//, '') : null)

/**
 * When ChatGPT reads an uploaded PDF, its tool step carries one preview image per page
 * (`sediment://<hash>#file_…#p_<n>.<hash>.jpg`). They are not files of their own and cannot be downloaded.
 */
const PAGE_PREVIEW = /#file[-_][A-Za-z0-9_-]+#p_\d+/
export const isPagePreview = (pointer: string | null | undefined): boolean => typeof pointer === 'string' && PAGE_PREVIEW.test(pointer)
const isPreviewPart = (p: unknown): boolean => isImagePart(p) && isPagePreview(p.asset_pointer)

function imageBlocks(msg: ApiMessage, origin: 'upload' | 'generated' | 'code'): Block[] {
  const attachments = new Map<string, ApiAttachment>()
  for (const a of msg.metadata?.attachments ?? []) if (a.id) attachments.set(a.id, a)
  const parts = (msg.content.parts ?? []).filter(isImagePart).filter((p) => !isPagePreview(p.asset_pointer))
  return parts.map((p) => {
    const fileId = fileIdOf(p.asset_pointer)
    const att = fileId ? attachments.get(fileId) : undefined
    // Library uploads report 1x1; prefer attachment dimensions, else treat 1x1 as unknown.
    const w = att?.width ?? (p.width && p.width > 1 ? p.width : null)
    const h = att?.height ?? (p.height && p.height > 1 ? p.height : null)
    const generated = origin === 'generated' || !!p.metadata?.generation || !!p.metadata?.dalle
    return {
      type: 'image',
      origin: origin === 'code' ? 'code' : generated ? 'generated' : 'upload',
      fileId,
      name: att?.name ?? null,
      mimeType: att?.mime_type ?? p.mime_type ?? null,
      width: w,
      height: h,
      title: generated ? (msg.metadata?.image_gen_title ?? null) : null,
    } satisfies Block
  })
}

/** Chart images of a code-interpreter run live in metadata.aggregate_result, not in `parts`. */
function codeImages(msg: ApiMessage): Block[] {
  return (msg.metadata?.aggregate_result?.messages ?? [])
    .filter((m) => m.message_type === 'image' && typeof m.image_url === 'string')
    .map((m) => ({
      type: 'image',
      origin: 'code',
      fileId: fileIdOf(m.image_url),
      name: null,
      mimeType: null,
      width: typeof m.width === 'number' && m.width > 1 ? m.width : null,
      height: typeof m.height === 'number' && m.height > 1 ? m.height : null,
      title: null,
    }) satisfies Block)
}

function nonImageAttachments(msg: ApiMessage): Block[] {
  const imageIds = new Set((msg.content.parts ?? []).filter(isImagePart).map((p) => fileIdOf(p.asset_pointer)))
  return (msg.metadata?.attachments ?? [])
    .filter((a) => a.id && !imageIds.has(a.id))
    .map((a) => ({ type: 'attachment', fileId: a.id ?? null, name: a.name ?? 'file', mimeType: a.mime_type ?? null, size: a.size ?? null }) satisfies Block)
}

const stringParts = (msg: ApiMessage): string[] =>
  (msg.content.parts ?? []).flatMap((p) => {
    if (typeof p === 'string') return [p]
    if (typeof p === 'object' && p !== null && (p as { content_type?: unknown }).content_type === 'audio_transcription') {
      const t = (p as { text?: unknown }).text
      return typeof t === 'string' ? [t] : []
    }
    return []
  })

interface Item {
  side: 'user' | 'assistant'
  nodeId: string
  createdAt: number | null
  model: string | null
  automationId: string | null
  channel: string | null
  blocks: Block[]
  sources: Source[]
  /** A plain visible assistant text node (eligible for continuation merging). */
  mergeableText: boolean
}

const TOOL_CONTENT = new Set(['code', 'execution_output', 'tether_browsing_display', 'tether_browsing_code', 'tether_quote', 'system_error'])

/** Classify one message. Returns null when nothing should be exported. */
function classify(
  msg: ApiMessage,
  ctx: { opts: Required<Omit<NormalizeOptions, 'projectName'>>; refs: ReturnType<typeof buildRefMap>; warnings: string[]; canvas: CanvasState },
): Item | null {
  const md = msg.metadata ?? {}
  const role = msg.author.role
  const ct = msg.content.content_type
  const base = {
    nodeId: msg.id,
    createdAt: toEpochSeconds(msg.create_time),
    model: md.model_slug ?? null,
    automationId: md.automation_id ?? null,
    channel: msg.channel ?? null,
    sources: [] as Source[],
    mergeableText: false,
  }
  if (role === 'system') return null
  if (ct === 'user_editable_context' || ct === 'model_editable_context') return null // custom instructions / memory: privacy
  if (md.is_visually_hidden_from_conversation || md.is_thinking_preamble_message) return null

  if (role === 'user') {
    const text = stringParts(msg).join('\n').trim()
    const blocks: Block[] = []
    blocks.push(...imageBlocks(msg, 'upload'))
    blocks.push(...nonImageAttachments(msg))
    if (text) blocks.push({ type: 'text', markdown: text, plain: true })
    return blocks.length ? { ...base, side: 'user', model: null, blocks } : null
  }

  // A file-reading step with page previews becomes one short line instead of the previews and the parsed
  // text (ChatGPT's own copy of the uploaded file, up to 200k+ characters; the file itself is exported separately).
  if (role === 'tool' && (msg.content.parts ?? []).some(isPreviewPart)) {
    if (!ctx.opts.includeToolSteps) return null
    const pages = /<PARSED TEXT FOR PAGE: \d+ \/ (\d+)>/.exec(stringParts(msg).join('\n'))?.[1]
    const text = pages ? `Read ${pages} page${pages === '1' ? '' : 's'} of the uploaded file (parsed text not exported).` : 'Read the uploaded file (parsed text not exported).'
    return { ...base, side: 'assistant', blocks: [{ type: 'tool', label: `Result: ${msg.author.name ?? 'tool'}`, text }] }
  }

  // Images produced by a tool (opaque tool name) are always visible. Python output is a chart.
  const images = imageBlocks(msg, role === 'tool' ? (msg.author.name === 'python' ? 'code' : 'generated') : 'upload')
  if (images.length) return { ...base, side: 'assistant', blocks: images }

  const tool = (label: string, text: string): Item | null => {
    if (!ctx.opts.includeToolSteps) return null
    const t = plainMarkers(text).trim()
    return { ...base, side: 'assistant', blocks: [{ type: 'tool', label, text: t || '(no output)' }] }
  }
  const recipient = msg.recipient ?? 'all'

  // A canvas is shown to the user, so its document is always exported (the call itself is a tool step).
  const canvas = canvasCall(recipient)
  if (canvas) {
    const block = canvasBlock(ctx.canvas, canvas, msg.content.text ?? stringParts(msg).join('\n'))
    if (block) return { ...base, side: 'assistant', blocks: [block] }
  }

  // Chart images of a code-interpreter run are always visible; the run's text output stays a tool step.
  if (ct === 'execution_output') {
    const charts = codeImages(msg)
    if (charts.length) {
      const step = tool(`Result: ${msg.author.name ?? 'python'}`, msg.content.text ?? '')
      return { ...base, side: 'assistant', blocks: [...(step?.blocks ?? []), ...charts] }
    }
  }

  if (ct === 'thoughts') {
    if (!ctx.opts.includeReasoning) return null
    const text = (msg.content.thoughts ?? []).map((t) => [t.summary, t.content].filter(Boolean).join('\n\n')).filter(Boolean).join('\n\n')
    return text ? { ...base, side: 'assistant', blocks: [{ type: 'thinking', text: plainMarkers(text) }] } : null
  }
  if (ct === 'reasoning_recap') {
    if (!ctx.opts.includeReasoning) return null
    return { ...base, side: 'assistant', blocks: [{ type: 'thinking', text: plainMarkers(msg.content.content ?? 'Thought') }] }
  }
  if (recipient !== 'all') return tool(`Call: ${recipient}`, msg.content.text ?? stringParts(msg).join('\n'))
  if (role === 'tool') {
    const results = (md.search_result_groups ?? []).reduce((n, g) => n + (g.entries?.length ?? 0), 0)
    const text = msg.content.text ?? msg.content.result ?? stringParts(msg).join('\n')
    return tool(`Result: ${msg.author.name ?? 'tool'}`, text.trim() || (results ? `${results} search results` : ''))
  }
  if (TOOL_CONTENT.has(ct)) return tool(ct, msg.content.text ?? msg.content.result ?? '')
  if (ct === 'text' || ct === 'multimodal_text') {
    // Rich answers keep widget markup in `parts`; ChatGPT stores a Markdown version next to it.
    const fallback = md.model_dil_v2?.fallbackMarkdown
    const useFallback = typeof fallback === 'string' && fallback.trim() !== ''
    const raw = useFallback ? fallback : stringParts(msg).join('\n')
    if (!raw.trim()) return null
    if (msg.channel === 'commentary') return tool('Progress', raw)
    const resolved = resolveCitations(raw, md, ctx.refs, ctx.opts.stripTracking, useFallback)
    for (const k of resolved.unknownMarkers) ctx.warnings.push(`unknown-marker:${k}`)
    const blocks = splitWritingBlocks(resolved.text, md)
    if (!blocks.length) return null
    return { ...base, side: 'assistant', blocks, sources: resolved.sources, mergeableText: blocks.length === 1 && blocks[0]!.type === 'text' }
  }
  ctx.warnings.push(`unsupported-content:${ct}`)
  return { ...base, side: 'assistant', blocks: [{ type: 'unsupported', contentType: ct }] }
}

/** Main entry point: raw API conversation → normalized conversation. */
export function normalizeConversation(raw: ApiConversation, options: NormalizeOptions = {}): NormalizeResult {
  const opts = {
    includeReasoning: options.includeReasoning ?? false,
    includeToolSteps: options.includeToolSteps ?? false,
    stripTracking: options.stripTracking ?? true,
  }
  const warnings: string[] = []
  const refs = buildRefMap(raw)
  const canvas = newCanvasState()
  const messages: Message[] = []
  let lastItem: Item | null = null

  for (const node of activePath(raw)) {
    if (!node.message) continue
    const item = classify(node.message, { opts, refs, warnings, canvas })
    if (!item) continue
    const prev = messages[messages.length - 1]
    const sameTurn = item.side === 'assistant' && prev?.role === 'assistant' && lastItem?.side === 'assistant' && lastItem.automationId === item.automationId
    if (sameTurn && prev) {
      // Continuation merge: consecutive plain answer texts on the same channel join without a separator.
      const lastBlock = prev.blocks[prev.blocks.length - 1]
      if (item.mergeableText && lastItem?.mergeableText && lastBlock?.type === 'text' && item.blocks[0]?.type === 'text') {
        const sep = lastItem.channel === item.channel ? '' : '\n\n'
        lastBlock.markdown += sep + item.blocks[0].markdown
      } else {
        prev.blocks.push(...item.blocks)
      }
      for (const s of item.sources) if (!prev.sources.some((x) => x.url === s.url)) prev.sources.push(s)
      if (!prev.model && item.model) prev.model = item.model
    } else {
      messages.push({ id: item.nodeId, role: item.side, createdAt: item.createdAt, model: item.model, blocks: [...item.blocks], sources: [...item.sources] })
    }
    lastItem = item
  }

  const models = [...new Set(messages.map((m) => m.model).filter((m): m is string => !!m))]
  if (!models.length && raw.default_model_slug) models.push(raw.default_model_slug)
  const gizmo = typeof raw.gizmo_id === 'string' && raw.gizmo_id.startsWith('g-p-') ? raw.gizmo_id : null
  const conversation: Conversation = {
    id: raw.conversation_id ?? raw.id ?? '',
    title: (raw.title ?? '').trim() || 'Untitled',
    createdAt: toEpochSeconds(raw.create_time),
    updatedAt: toEpochSeconds(raw.update_time),
    projectId: gizmo,
    projectName: gizmo ? (options.projectName ?? null) : null,
    models,
    messages,
  }
  return { conversation, warnings: [...new Set(warnings)] }
}
