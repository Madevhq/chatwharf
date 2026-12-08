// PDF page previews inside a file-reading tool step are not files and not images.
import { describe, expect, it } from 'vitest'
import type { ApiConversation } from './types'
import { assetRefs } from './assets'
import { assetsOf } from './manifest'
import { isPagePreview, normalizeConversation } from './normalize'

const FILE = 'file_000000005e4482108481062096baab80'
const preview = (n: number) => ({ content_type: 'image_asset_pointer', asset_pointer: `sediment://89d096459c892c${n}#${FILE}#p_${n}.6886cedb79.jpg`, width: 1, height: 1 })
const conv: ApiConversation = {
  conversation_id: '00000000-0000-4000-8000-0000000000f1',
  title: 'PDF chat',
  create_time: 1_800_000_000,
  update_time: 1_800_000_100,
  current_node: 'a1',
  mapping: {
    root: { id: 'root', parent: null, children: ['u1'], message: null },
    u1: {
      id: 'u1', parent: 'root', children: ['t1'],
      message: { id: 'u1', author: { role: 'user' }, create_time: 1_800_000_001, content: { content_type: 'text', parts: ['Summarise the PDF'] }, recipient: 'all',
        metadata: { attachments: [{ id: FILE, name: 'policy.pdf', mime_type: 'application/pdf', size: 1000 }] } },
    },
    t1: {
      id: 't1', parent: 'u1', children: ['a1'],
      message: { id: 't1', author: { role: 'tool', name: 'file_search' }, create_time: 1_800_000_002, recipient: 'all',
        content: { content_type: 'multimodal_text', parts: ['[L1] <PARSED TEXT FOR PAGE: 1 / 39>\nSeite 1 von 39', preview(0), '[L9] <PARSED TEXT FOR PAGE: 2 / 39>', preview(1)] },
        metadata: { is_visually_hidden_from_conversation: false } },
    },
    a1: {
      id: 'a1', parent: 't1', children: [],
      message: { id: 'a1', author: { role: 'assistant' }, create_time: 1_800_000_003, content: { content_type: 'text', parts: ['It is a legal insurance policy.'] }, recipient: 'all', metadata: { model_slug: 'gpt-test' } },
    },
  },
} as unknown as ApiConversation

describe('PDF page previews', () => {
  it('recognises page-preview pointers only', () => {
    expect(isPagePreview(`sediment://abc#${FILE}#p_3.1a2b.jpg`)).toBe(true)
    expect(isPagePreview(`sediment://${FILE}`)).toBe(false)
    expect(isPagePreview(null)).toBe(false)
  })

  it('are neither images nor files: only the uploaded PDF remains', () => {
    const { conversation: c } = normalizeConversation(conv, { includeToolSteps: true })
    expect(assetRefs(c)).toEqual([{ fileId: FILE, kind: 'file', name: 'policy.pdf', mimeType: 'application/pdf' }])
    expect(assetsOf(c).map((a) => a.id)).toEqual([FILE])
    expect(c.messages.flatMap((m) => m.blocks).some((b) => b.type === 'image')).toBe(false)
  })

  it('with tool steps on, the reading step is one short line, not the parsed text', () => {
    const { conversation: c } = normalizeConversation(conv, { includeToolSteps: true })
    const tools = c.messages.flatMap((m) => m.blocks).filter((b) => b.type === 'tool')
    expect(tools).toEqual([{ type: 'tool', label: 'Result: file_search', text: 'Read 39 pages of the uploaded file (parsed text not exported).' }])
    expect(JSON.stringify(c)).not.toContain('Seite 1 von 39')
  })

  it('with tool steps off, the reading step disappears', () => {
    const { conversation: c } = normalizeConversation(conv, { includeToolSteps: false })
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
  })
})
