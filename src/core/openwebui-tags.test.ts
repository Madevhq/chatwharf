// Project names with surrounding spaces made ugly Open WebUI tags.
import { describe, expect, it } from 'vitest'
import { SYNTHETIC } from '../../test/fixtures/synthetic'
import { normalizeConversation } from './normalize'
import { toOpenWebUI } from './openwebui'

const entry = (projectName: string) => toOpenWebUI(normalizeConversation(SYNTHETIC, { projectName }).conversation)

describe('Open WebUI project tag', () => {
  it('trims and collapses spaces in the tag, keeps the exact name in meta.chatgpt', () => {
    const e = entry('  Travel   Notes ')
    expect(e.meta.tags).toEqual(['Travel Notes', 'chatgpt-import'])
    expect(e.meta.chatgpt.projectName).toBe('  Travel   Notes ')
  })
  it('a project name of only spaces gives no project tag', () => {
    expect(entry('   ').meta.tags).toEqual(['chatgpt-import'])
  })
})
