/** Writing blocks: `:::writing{variant="…" id="…"}\n…\n:::` directives in fallbackMarkdown. */
import type { Block } from './model'
import type { ApiMessageMetadata } from './types'

const DIRECTIVE = /:::writing\{([^}\n]*)\}\n([\s\S]*?)\n:::(?=\n|$)/g

function attrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of raw.matchAll(/([A-Za-z_]+)="([^"]*)"/g)) out[m[1]!] = m[2]!
  return out
}

/** Split text into text and writing blocks, in order. */
export function splitWritingBlocks(text: string, meta: ApiMessageMetadata | null | undefined): Block[] {
  const subjects = new Map<string, string>()
  for (const r of meta?.content_references ?? []) {
    if (r.data?.widget_type === 'writing_block' && r.data.id && r.data.subject) subjects.set(r.data.id, r.data.subject)
  }
  const blocks: Block[] = []
  let last = 0
  for (const m of text.matchAll(DIRECTIVE)) {
    const before = text.slice(last, m.index).trim()
    if (before) blocks.push({ type: 'text', markdown: before, plain: false })
    const a = attrs(m[1] ?? '')
    blocks.push({ type: 'writing', content: m[2] ?? '', variant: a.variant ?? null, subject: (a.id && subjects.get(a.id)) || a.subject || null })
    last = (m.index ?? 0) + m[0].length
  }
  const rest = text.slice(last).trim()
  if (rest) blocks.push({ type: 'text', markdown: rest, plain: false })
  return blocks
}
