/** Filename cleanup. Titles stay unchanged inside the files; only names are cleaned. */
const ch = (code: number): string => String.fromCharCode(code)
const range = (a: number, b: number): string => ch(a) + '-' + ch(b)

/** Rule 3: control, bidi, zero-width, BOM and private-use characters. */
const INVISIBLE = new RegExp('[' + range(0x00, 0x1f) + range(0x7f, 0x9f) + range(0x200b, 0x200f) + range(0x202a, 0x202e) + range(0x2060, 0x2069) + ch(0xfeff) + range(0xe000, 0xf8ff) + ']', 'g')
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
export const MAX_NAME_BYTES = 150
/**
 * Windows counts path length in UTF-16 units, and Explorer's "Extract all" fails on paths over 260.
 * Chat file names stay within 80 units (duplicate suffix included, extension not), project folders within 60.
 */
export const MAX_FILE_UNITS = 80
export const MAX_DIR_UNITS = 60

const encoder = new TextEncoder()
const bytes = (s: string): number => encoder.encode(s).length

/** Cut on a code point boundary: at most `maxBytes` UTF-8 bytes and `maxUnits` UTF-16 units. */
function truncate(s: string, maxBytes: number, maxUnits = Number.POSITIVE_INFINITY): string {
  if (bytes(s) <= maxBytes && s.length <= maxUnits) return s
  let out = ''
  for (const c of s) {
    const next = out + c
    if (bytes(next) > maxBytes || next.length > maxUnits) break
    out = next
  }
  return out
}

/** `base` shortened so that `base + suffix` fits both caps; the suffix itself is never cut. */
export function fitName(base: string, suffix: string, maxUnits: number, maxBytes = MAX_NAME_BYTES): string {
  return truncate(base, maxBytes - bytes(suffix), maxUnits - suffix.length).replace(/[\s.]+$/g, '') + suffix
}

export interface CleanOptions {
  asciiOnly?: boolean
  maxBytes?: number
  /** Cap in UTF-16 units (what Windows counts in paths); none by default. */
  maxUnits?: number
}

/** Clean a title or project name into a safe file/folder name (no extension). Returns '' if nothing is left. */
export function cleanName(input: string, opts: CleanOptions = {}): string {
  let s = input.normalize('NFC') // 1
  s = s.replace(/[\t\n\r\f\v]+/g, ' ') // 2
  s = s.replace(INVISIBLE, '') // 3
  s = s.replace(/[<>:"/\\|?*]/g, ' ') // 4
  if (opts.asciiOnly) s = s.normalize('NFKD').replace(/[^\x20-\x7e]/g, '')
  s = s.replace(/\s+/g, ' ') // 5
  s = s.replace(/^[\s.]+|[\s.]+$/g, '') // 6
  if (RESERVED.test(s)) s += '_' // 7
  s = truncate(s, opts.maxBytes ?? MAX_NAME_BYTES, opts.maxUnits).replace(/[\s.]+$/g, '') // 8
  return s
}

/**
 * Allocates unique names per folder (rule 10): case-insensitive comparison,
 * collisions get " (YYYY-MM-DD)", then " (<first 6 chars of id>)", then a counter.
 */
export class NameAllocator {
  private readonly used = new Map<string, Set<string>>()

  allocate(folder: string, title: string, ext: string, opts: { id: string; createdAt: number | null } & CleanOptions): string {
    const taken = this.used.get(folder.toLowerCase()) ?? new Set<string>()
    this.used.set(folder.toLowerCase(), taken)
    const max = opts.maxUnits ?? MAX_FILE_UNITS
    const base = cleanName(title, opts) || 'Untitled'
    const date = opts.createdAt === null ? null : new Date(opts.createdAt * 1000).toISOString().slice(0, 10)
    const dated = date ? ` (${date})` : ''
    const suffixes = ['', ...(date ? [dated] : []), `${dated} (${opts.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 6)})`]
    // The suffix counts toward the cap: the title is shortened to make room, never the suffix.
    for (const sfx of suffixes) {
      const c = `${fitName(base, sfx, max)}.${ext}`
      if (!taken.has(c.toLowerCase())) {
        taken.add(c.toLowerCase())
        return c
      }
    }
    for (let n = 2; ; n++) {
      const c = `${fitName(base, `${suffixes[suffixes.length - 1]} ${n}`, max)}.${ext}`
      if (!taken.has(c.toLowerCase())) {
        taken.add(c.toLowerCase())
        return c
      }
    }
  }
}
