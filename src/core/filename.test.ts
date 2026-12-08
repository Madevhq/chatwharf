import { describe, expect, it } from 'vitest'
import { cleanName, fitName, MAX_FILE_UNITS, MAX_NAME_BYTES, NameAllocator } from './filename'

const ch = String.fromCharCode
const bytes = (s: string): number => new TextEncoder().encode(s).length

describe('cleanName', () => {
  it.each([
    ['How to fix: "Docker" / Swarm? <again>', 'How to fix Docker Swarm again'],
    ['  ...  ', ''],
    ['CON', 'CON_'],
    ['nul', 'nul_'],
    ['اختبار التصدير 🧪 test/1: "mixed"', 'اختبار التصدير 🧪 test 1 mixed'],
    ['اختبار 🧪.', 'اختبار 🧪'],
    [`invoice${ch(0x202e)}lmth.exe`, 'invoicelmth.exe'],
    [`x${ch(0x200b)}y\tz\nw`, 'xy z w'],
    ['Re: what*is|this', 'Re what is this'],
    [`tab${ch(0xe200)}marker`, 'tabmarker'],
  ])('%j → %j', (input, expected) => {
    expect(cleanName(input)).toBe(expected)
  })
  it('caps at 150 UTF-8 bytes on a character boundary', () => {
    expect(bytes(cleanName('a'.repeat(300)))).toBe(MAX_NAME_BYTES)
    const arabic = cleanName('ع'.repeat(120))
    expect(bytes(arabic)).toBeLessThanOrEqual(MAX_NAME_BYTES)
    expect(arabic).toBe('ع'.repeat(75))
    expect(bytes(cleanName('🧪'.repeat(60)))).toBe(148) // 4-byte emoji never split
  })
  it('ASCII-only option', () => {
    expect(cleanName('Café ☕ مرحبا', { asciiOnly: true })).toBe('Cafe')
  })
})

describe('NameAllocator', () => {
  it('resolves case-insensitive duplicates per folder: date, then id prefix, then counter', () => {
    const a = new NameAllocator()
    const t = Date.UTC(2026, 11, 2) / 1000
    expect(a.allocate('P', 'Notes', 'html', { id: 'abc-111', createdAt: t })).toBe('Notes.html')
    expect(a.allocate('P', 'notes', 'html', { id: 'abc-222', createdAt: t })).toBe('notes (2026-12-02).html')
    expect(a.allocate('p', 'NOTES', 'html', { id: 'def-333', createdAt: t })).toBe('NOTES (2026-12-02) (def333).html')
    expect(a.allocate('P', 'Notes', 'html', { id: 'def-333', createdAt: t })).toBe('Notes (2026-12-02) (def333) 2.html')
    expect(a.allocate('Other', 'Notes', 'html', { id: 'x', createdAt: t })).toBe('Notes.html')
    expect(a.allocate('P', 'Notes', 'md', { id: 'abc-111', createdAt: t })).toBe('Notes.md')
  })
  it('names empty titles Untitled', () => {
    expect(new NameAllocator().allocate('P', '???', 'md', { id: 'x', createdAt: null })).toBe('Untitled.md')
  })
})

describe('Windows path caps', () => {
  const t = Date.UTC(2026, 11, 8) / 1000
  it('chat file names stay within 80 UTF-16 units, duplicate suffix included', () => {
    const a = new NameAllocator()
    const names = ['abc-111', 'abc-222', 'def-333', 'def-333'].map((id) => a.allocate('P', 'x'.repeat(200), 'html', { id, createdAt: t }))
    for (const n of names) expect(n.length - '.html'.length, n).toBeLessThanOrEqual(MAX_FILE_UNITS)
    expect(names[0]).toBe('x'.repeat(80) + '.html')
    expect(names[1]).toBe('x'.repeat(67) + ' (2026-12-08).html')
    expect(names[2]).toBe('x'.repeat(58) + ' (2026-12-08) (def333).html')
    expect(names[3]).toBe('x'.repeat(56) + ' (2026-12-08) (def333) 2.html')
  })
  it('the byte cap still applies: Arabic keeps 75 letters, emoji are never split', () => {
    expect(new NameAllocator().allocate('P', 'ع'.repeat(120), 'md', { id: 'x', createdAt: null })).toBe('ع'.repeat(75) + '.md')
    expect(new NameAllocator().allocate('P', '🧪'.repeat(60), 'md', { id: 'x', createdAt: null })).toBe('🧪'.repeat(37) + '.md')
  })
  it('fitName counts an emoji as 2 units, trims before the suffix and never cuts the suffix', () => {
    expect(fitName('🧪'.repeat(60), '', 9, 1000)).toBe('🧪'.repeat(4))
    expect(fitName('abc def', ' (x)', 8)).toBe('abc (x)')
    expect(cleanName('a'.repeat(100), { maxUnits: 60 })).toHaveLength(60)
  })
})
