import { describe, expect, it } from 'vitest'
import { SYNTHETIC } from '../../test/fixtures/synthetic'
import { activePath, normalizeConversation } from './normalize'
import type { Block, Message } from './model'

const texts = (m: Message): string => m.blocks.filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text').map((b) => b.markdown).join('\n')

describe('activePath', () => {
  it('follows current_node to the root and ignores other branches', () => {
    const ids = activePath(SYNTHETIC).map((n) => n.id)
    expect(ids[0]).toBe('root')
    expect(ids).toContain('u2')
    expect(ids).not.toContain('u2-old')
    expect(ids[ids.length - 1]).toBe('a5-new')
  })
  it('falls back to the newest leaf without current_node', () => {
    const ids = activePath({ ...SYNTHETIC, current_node: null }).map((n) => n.id)
    expect(ids[ids.length - 1]).toBe('a5-new')
  })
  it('survives a parent cycle', () => {
    const m = structuredClone(SYNTHETIC.mapping)
    m['root']!.parent = 'a5-new'
    expect(activePath({ ...SYNTHETIC, mapping: m }).length).toBeLessThanOrEqual(Object.keys(m).length)
  })
})

describe('normalizeConversation (defaults)', () => {
  const { conversation: c, warnings } = normalizeConversation(SYNTHETIC, { projectName: 'Synthetic Project' })

  it('keeps conversation metadata', () => {
    expect(c.id).toBe('00000000-0000-4000-8000-000000000001')
    expect(c.projectId).toBe('g-p-test0000000000000000000000000001')
    expect(c.projectName).toBe('Synthetic Project')
    expect(c.createdAt).toBe(1_800_000_000.5)
    expect(c.updatedAt).toBe(Date.parse('2027-01-15T08:01:03.000Z') / 1000) // ISO strings normalized
    expect(c.models).toEqual(['gpt-test', 'gpt-test-thinking'])
  })

  it('orders by the tree, not by time, and skips system/context/hidden nodes', () => {
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'assistant', 'assistant'])
    expect(c.messages[1]!.createdAt).toBeLessThan(c.messages[0]!.createdAt!)
  })

  it('maps library uploads with unknown size and lists other attachments', () => {
    const [img, doc, text] = c.messages[0]!.blocks
    expect(img).toMatchObject({ type: 'image', origin: 'upload', name: 'photo.png', mimeType: 'image/png', width: null, height: null })
    expect(doc).toMatchObject({ type: 'attachment', name: 'notes.pdf' })
    expect(text).toMatchObject({ type: 'text', plain: true })
  })

  it('hides reasoning, tool calls, tool results and progress messages by default', () => {
    const all = c.messages.flatMap((m) => m.blocks.map((b) => b.type))
    expect(all).not.toContain('thinking')
    expect(all).not.toContain('tool')
    expect(JSON.stringify(c)).not.toContain('Looking up the forecast')
  })

  it('uses fallbackMarkdown instead of widget markup and resolves markers', () => {
    const t = texts(c.messages[3]!)
    expect(t).not.toContain('<box>')
    expect(t).toContain('sunny in Lisbon today.') // entity marker → plain name
    expect(t).toContain('(<https://weather.example/lisbon>)') // utm stripped
    expect(t).toContain('[the forecast page](<https://weather.example/lisbon>)') // url marker with ref id
    expect(t).toContain('[the docs](<https://docs.example/page>)') // url marker with direct URL
    expect(t).toContain('It is sunny') // whitespace-only footnote did not delete spaces
    expect(c.messages[3]!.sources.map((s) => s.title)).toEqual(['Lisbon forecast (search)', 'Lisbon news', 'the docs'])
    expect(warnings).toContain('unknown-marker:image_group')
  })

  it('shows generated images from an opaque tool', () => {
    expect(c.messages[5]!.blocks).toEqual([
      { type: 'image', origin: 'generated', fileId: 'file_gen1', name: null, mimeType: 'image/png', width: 1024, height: 768, title: 'Sleepy cat' },
    ])
  })

  it('splits writing blocks and merges continuations', () => {
    const m = c.messages[7]!
    expect(m.blocks.map((b) => b.type)).toEqual(['text', 'writing', 'text', 'text'])
    expect(m.blocks[1]).toEqual({ type: 'writing', content: 'Roses hum,\nservers glow.', variant: 'email', subject: 'Greetings' })
    expect(m.blocks[3]).toMatchObject({ type: 'text', markdown: 'and it continues here.' })
  })

  it('never merges scheduled-task runs and marks unknown content', () => {
    expect(texts(c.messages[9]!)).toBe('Run 1')
    expect(texts(c.messages[10]!)).toBe('Run 2')
    expect(c.messages[11]!.blocks).toEqual([{ type: 'unsupported', contentType: 'hologram_v9' }])
    expect(warnings).toContain('unsupported-content:hologram_v9')
  })

  it('never copies top-level safe_urls into the model', () => {
    expect(JSON.stringify(c)).not.toContain('mailto:')
  })
})

describe('normalizeConversation (switches on)', () => {
  const { conversation: c } = normalizeConversation(SYNTHETIC, { includeReasoning: true, includeToolSteps: true, stripTracking: false })
  it('adds thinking and tool blocks in order', () => {
    expect(c.messages[1]!.blocks[0]).toEqual({ type: 'thinking', text: 'Thought for 2 seconds' })
    expect(c.messages[3]!.blocks.map((b) => b.type)).toEqual(['tool', 'tool', 'thinking', 'tool', 'text'])
    expect(c.messages[5]!.blocks.map((b) => b.type)).toEqual(['tool', 'image'])
  })
  it('keeps tracking parameters when asked', () => {
    expect(texts(c.messages[3]!)).toContain('utm_source=chatgpt.com')
  })
})
