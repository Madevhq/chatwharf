import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, it } from 'vitest'
import { SYNTHETIC } from '../../test/fixtures/synthetic'
import { buildManifest, manifestEntry } from './manifest'
import { normalizeConversation } from './normalize'

const schema = JSON.parse(readFileSync(resolve(import.meta.dirname, 'manifest.v1.schema.json'), 'utf8'))
const validate = new Ajv2020({ strict: true, allErrors: true, validateFormats: false }).compile(schema)

const { conversation } = normalizeConversation(SYNTHETIC, { projectName: 'Synthetic Project' })
const manifest = buildManifest({
  version: '0.0.1',
  exportedAt: '2027-01-15T09:00:00.000Z',
  accountFingerprint: 'acct_0123456789abcdef',
  accountLabel: 'Personal',
  options: { formats: ['html', 'md', 'openwebui', 'raw'], includeReasoning: false, includeToolSteps: false, stripTracking: true },
  projects: [{ id: 'g-p-test0000000000000000000000000001', name: 'Synthetic Project', parentId: null, dir: 'Synthetic Project' }],
  conversations: [manifestEntry(conversation, { html: 'Synthetic Project/x.html', md: 'Synthetic Project/x.md', raw: `raw/${conversation.id}.json` })],
})

describe('manifest.json v1', () => {
  it('validates against the JSON Schema', () => {
    const ok = validate(manifest)
    expect(validate.errors ?? []).toEqual([])
    expect(ok).toBe(true)
  })
  it('lists referenced files as skipped when nothing was downloaded', () => {
    expect(manifest.conversations[0]!.assets).toEqual([
      { id: 'file_lib1', kind: 'image', name: 'photo.png', status: 'skipped', path: null, reason: 'not-downloaded' },
      { id: 'file_doc1', kind: 'file', name: 'notes.pdf', status: 'skipped', path: null, reason: 'not-downloaded' },
      { id: 'file_gen1', kind: 'image', name: 'Sleepy cat', status: 'skipped', path: null, reason: 'not-downloaded' },
    ])
  })
  it('rejects a malformed manifest', () => {
    expect(validate({ ...manifest, source: { ...manifest.source, accountFingerprint: 'me@example.com' } })).toBe(false)
    expect(validate({ ...manifest, extra: 1 })).toBe(false)
  })
})
