import { describe, expect, it } from 'vitest'
import { splitWritingBlocks } from './writing'

describe('splitWritingBlocks', () => {
  it('returns plain text unchanged', () => {
    expect(splitWritingBlocks('just text', null)).toEqual([{ type: 'text', markdown: 'just text', plain: false }])
  })
  it('handles a directive-only answer', () => {
    expect(splitWritingBlocks(':::writing{variant="standard" id="58321"}\nline 1\nline 2\n:::', null)).toEqual([
      { type: 'writing', content: 'line 1\nline 2', variant: 'standard', subject: null },
    ])
  })
  it('keeps several blocks in order', () => {
    const r = splitWritingBlocks('A\n\n:::writing{id="1"}\nx\n:::\n\nB\n\n:::writing{id="2"}\ny\n:::', null)
    expect(r.map((b) => b.type)).toEqual(['text', 'writing', 'text', 'writing'])
  })
})
