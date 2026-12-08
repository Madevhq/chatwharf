// Windows Explorer's "Extract all" refused a real test export ("path too long") at about 263
// characters. Explorer extracts into a folder named after the zip, so the export root appears twice. Worst cases must
// stay at or below 259 characters (MAX_PATH 260 minus the terminating NUL) under C:\Users\<20 letters>\Downloads\.
import { describe, expect, it } from 'vitest'
import { assetFileName } from '../core/assets'
import { NameAllocator } from '../core/filename'
import { DirAllocator, exportRootName } from './build'

const root = exportRootName(new Date(2026, 11, 8, 16, 9))
const target = `C:\\Users\\${'u'.repeat(20)}\\Downloads\\${root}\\${root}\\`
const WINDOWS_MAX = 259
const t = Date.UTC(2026, 11, 8) / 1000

describe('Windows path length after Explorer "Extract all"', () => {
  it('worst case: colliding 50-character project names, colliding very long titles, long attachment names', () => {
    const dirs = new DirAllocator()
    dirs.dirFor('g-p-aaaaaa111111', 'P'.repeat(50), false)
    dirs.dirFor('g-p-bbbbbb222222', 'P'.repeat(50), false)
    const dir = dirs.dirFor('g-p-bbbbbb333333', 'P'.repeat(50), false)
    expect(dir).toBe('P'.repeat(49) + ' (bbbbbb) 2')
    const files = new NameAllocator()
    const names = ['abc-111', 'abc-222', 'def-333', 'def-333'].map((id) => files.allocate(dir, 'x'.repeat(300), 'html', { id, createdAt: t }))
    const asset = assetFileName({ fileId: 'file-' + 'z'.repeat(30), kind: 'file', name: 'n'.repeat(200) + '.markdown' }, null)
    expect(asset).toBe('n'.repeat(60) + ' (zzzzzzzz).markdown')
    const paths = [...names.map((n) => `${target}${dir}\\${n}`), `${target}${dir}\\assets\\${asset}`]
    for (const p of paths) expect(p.length, p).toBeLessThanOrEqual(WINDOWS_MAX)
  })

  it('a long Arabic title with emoji (124 characters) fits; without the caps it was about 263', () => {
    const dir = new DirAllocator().dirFor('g-p-test00000000', 'Windows unzip test long project مرحبا بالعالم 🚀', false)
    const title = 'مرحبا بكم 🌍 Windows unzip test, long chaooot titlephpohمرحبا بكndows unzip test, long chaooot titlephpohمرحبا بكم 🌍p TEiiiiE'
    const file = new NameAllocator().allocate(dir, title, 'html', { id: 'x', createdAt: t })
    expect(file.length - '.html'.length).toBeLessThanOrEqual(80)
    expect(`${target}${dir}\\${file}`.length).toBeLessThanOrEqual(WINDOWS_MAX)
  })
})
