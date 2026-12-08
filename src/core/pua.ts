/**
 * ChatGPT marks citations, links and entities with private-use characters (U+E200 to U+E206).
 * Built with fromCharCode so the source file contains no invisible characters.
 */
const ch = (code: number): string => String.fromCharCode(code)

export const PUA_START = ch(0xe200)
export const PUA_END = ch(0xe201)
export const PUA_SEP = ch(0xe202)

/** Every private-use marker character ChatGPT emits (for final stripping). */
export const PUA_ANY = new RegExp('[' + ch(0xe200) + '-' + ch(0xe206) + ']', 'g')

/** A complete marker: START kind (SEP field)* END. Group 1 = kind, group 2 = fields incl. leading SEP. */
export function markerRegex(): RegExp {
  const notSpecial = '[^' + PUA_START + PUA_END + PUA_SEP + ']*'
  return new RegExp(PUA_START + '([a-z_]+)((?:' + PUA_SEP + notSpecial + ')*)' + PUA_END, 'g')
}

export function splitFields(raw: string): string[] {
  return raw.split(PUA_SEP).slice(1)
}
