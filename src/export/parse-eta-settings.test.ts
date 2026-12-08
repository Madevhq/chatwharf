import { describe, expect, it } from 'vitest'
import { formatDuration, pauseMs, planFetch } from './eta'
import { parseListPage, parseProjectPage } from './parse'
import { clampDelay, DEFAULT_SETTINGS, mergeSettings, perChatFormats } from './settings-model'

describe('parsers of ChatGPT list responses', () => {
  it('parses list pages and keeps only valid items', () => {
    const p = parseListPage({
      items: [
        { id: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', title: 'A', update_time: '2026-12-02T17:04:09.259989Z', gizmo_id: 'g-p-abc' },
        { id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', title: 'B', update_time: 1796231000.5, gizmo_id: 'g-customgpt' },
        { id: '../evil', title: 'C' },
        'junk',
      ],
      total: 101,
      limit: 100,
      offset: 0,
    })
    expect(p.rawCount).toBe(4)
    expect(p.cursor).toBeNull()
    expect(p.items).toEqual([
      { id: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', title: 'A', projectId: 'g-p-abc', updateTime: Date.parse('2026-12-02T17:04:09.259989Z') / 1000 },
      { id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', title: 'B', projectId: null, updateTime: 1796231000.5 },
    ])
  })
  it('parses project pages (items[].gizmo.gizmo)', () => {
    const p = parseProjectPage({ items: [{ gizmo: { gizmo: { id: 'g-p-1a2b', display: { name: 'Recherche & Été' } } }, conversations: { items: [] } }, { gizmo: {} }], cursor: 'xyz' })
    expect(p).toEqual({ projects: [{ id: 'g-p-1a2b', name: 'Recherche & Été' }], rawCount: 2, cursor: 'xyz' })
  })
})

describe('ETA', () => {
  it('uses the allowance quickly, then 1 per minute (about 2.2 s per chat, then 1 per minute)', () => {
    expect(planFetch(10, 0.5, 200)).toEqual({ seconds: 22, fast: 10, slow: 0 })
    // A real account from an empty cache: about 200 quickly, the rest at 1 per minute
    const all = planFetch(1096, 0.5, 200)
    expect(all).toEqual({ seconds: 54373, fast: 197, slow: 899 })
    expect(formatDuration(all.seconds)).toBe('about 15 h 6 min')
    expect(formatDuration(3)).toBe('a few seconds')
  })
  it('knows how much has refilled since the last run', () => {
    expect(planFetch(5, 0.5, 0)).toEqual({ seconds: 300, fast: 0, slow: 5 }) // right after a long run
    expect(planFetch(5, 0.5, 54)).toEqual({ seconds: 11, fast: 5, slow: 0 }) // after 54 min of rest
  })
  it('accounts for a long pause setting and for a "slow down" in the current run', () => {
    expect(planFetch(100, 100, 200)).toEqual({ seconds: 10170, fast: 100, slow: 0 }) // slower than the limit
    expect(planFetch(3, 0.5, 200, 75)).toEqual({ seconds: 230, fast: 0, slow: 3 })
  })
  it('pauses the set delay plus up to 0.6 s jitter', () => {
    expect(pauseMs(0.5, () => 0)).toBe(500)
    expect(pauseMs(2, () => 0.999)).toBe(2599)
  })
})

describe('settings', () => {
  it('falls back to defaults and validates values', () => {
    expect(mergeSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    const s = mergeSettings({ formats: ['md', 'exe', 'raw'], includeReasoning: 'yes', asciiOnly: true, labels: { acct_0123456789abcdef: ' Work\u0000 ', bad: 'x' } })
    expect(s.formats).toEqual(['md', 'raw'])
    expect(s.includeReasoning).toBe(false)
    expect(s.asciiOnly).toBe(true)
    expect(s.labels).toEqual({ acct_0123456789abcdef: 'Work' })
    expect(perChatFormats(['openwebui', 'md', 'raw'])).toEqual(['md'])
  })
  it('keeps the pause between chats in range', () => {
    expect(mergeSettings({ delaySeconds: 7.3 }).delaySeconds).toBe(7.5)
    // Images and files download by default; a stored choice wins
    expect(DEFAULT_SETTINGS.downloadImages && DEFAULT_SETTINGS.downloadFiles).toBe(true)
    expect(mergeSettings({ downloadImages: false, downloadFiles: 'no' })).toMatchObject({ downloadImages: false, downloadFiles: true })
    expect(mergeSettings({ delaySeconds: 9999 }).delaySeconds).toBe(300)
    expect(mergeSettings({ delaySeconds: -1 }).delaySeconds).toBe(0.5)
    expect(mergeSettings({ delaySeconds: 'fast' }).delaySeconds).toBe(DEFAULT_SETTINGS.delaySeconds)
    expect(clampDelay(0)).toBe(0.5)
  })
})
