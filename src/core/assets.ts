/**
 * Images and uploaded files: which files a conversation references, how they are named
 * inside the export, and what the renderers know about each one (downloaded, missing or skipped).
 * Pure TypeScript: downloading happens in the export runner, rendering in the renderers.
 */
import { cleanName } from './filename'
import type { Conversation } from './model'

export type AssetKind = 'image' | 'file'

export interface AssetRef {
  fileId: string
  kind: AssetKind
  name: string | null
  mimeType: string | null
}

/** File ids as they appear in pointers: `file_…` (sediment) or `file-…` (file-service). */
const FILE_ID = /^file[-_][A-Za-z0-9_-]{4,80}$/
export const isFileId = (id: string | null | undefined): id is string => typeof id === 'string' && FILE_ID.test(id)

/** Largest file the extension downloads (bigger ones are marked "too-large"). */
export const MAX_ASSET_BYTES = 25 * 1024 * 1024
/** Images up to this size are embedded into the HTML file; bigger ones are linked. */
export const MAX_EMBED_BYTES = 10 * 1024 * 1024

/** Every downloadable file of a conversation, once per file id, in order of appearance. */
export function assetRefs(c: Conversation): AssetRef[] {
  const seen = new Map<string, AssetRef>()
  for (const m of c.messages) {
    for (const b of m.blocks) {
      if (b.type !== 'image' && b.type !== 'attachment') continue
      if (!isFileId(b.fileId) || seen.has(b.fileId)) continue
      seen.set(b.fileId, { fileId: b.fileId, kind: b.type === 'image' ? 'image' : 'file', name: b.type === 'image' ? (b.name ?? b.title) : b.name, mimeType: b.mimeType })
    }
  }
  return [...seen.values()]
}

/** What a renderer knows about one file. `null` from the lookup means "not part of this export run" (plain placeholder). */
export type AssetView =
  | {
      status: 'ok'
      /** Path relative to the chat file (`assets/…`), or null when the image only lives inside the HTML file. */
      path: string | null
      /** Path relative to the export root, for notes in the Open WebUI file. */
      exportPath: string | null
      mimeType: string | null
      bytes: number
      /** `data:` URI for the HTML renderer (embeddable images only). */
      dataUri?: string
    }
  | { status: 'absent'; reason: string }
  | { status: 'skipped'; reason: string }

export type AssetLookup = (fileId: string | null) => AssetView | null

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/heic': 'heic',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'application/json': 'json',
  'application/zip': 'zip',
  'application/x-yaml': 'yaml',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'text/html': 'html',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'video/mp4': 'mp4',
}

const baseMime = (mime: string | null | undefined): string | null => {
  const m = (mime ?? '').split(';')[0]!.trim().toLowerCase()
  return m || null
}

/** File extension: from the original name when it has one, else from the MIME type, else "bin". */
export function assetExt(name: string | null, mime: string | null): string {
  const m = name ? /\.([A-Za-z0-9]{1,8})$/.exec(name) : null
  if (m) return m[1]!.toLowerCase()
  const b = baseMime(mime)
  return (b && MIME_EXT[b]) ?? 'bin'
}

/**
 * Name inside `assets/`: cleaned original name + the end of the file id (unique, stable), e.g. `photo (c494177a).png`.
 * The name part stays within 60 UTF-16 units, so `assets/<name>` is no longer than a chat file name.
 */
export function assetFileName(ref: Pick<AssetRef, 'fileId' | 'kind' | 'name'>, mime: string | null, asciiOnly = false): string {
  const ext = assetExt(ref.name, mime)
  const stem = (ref.name ?? '').replace(/\.[A-Za-z0-9]{1,8}$/, '')
  const clean = cleanName(stem, { asciiOnly, maxBytes: 80, maxUnits: 60 }) || (ref.kind === 'image' ? 'image' : 'file')
  const tail = ref.fileId.replace(/[^A-Za-z0-9]/g, '').slice(-8)
  return `${clean} (${tail}).${ext}`
}

/** Real image type from the first bytes (the server's Content-Type is only a hint). */
export function sniffImageMime(data: Uint8Array): string | null {
  const at = (i: number): number => data[i] ?? -1
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png'
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg'
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return 'image/gif'
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp'
  if (at(4) === 0x66 && at(5) === 0x74 && at(6) === 0x79 && at(7) === 0x70 && at(8) === 0x61 && at(9) === 0x76 && at(10) === 0x69 && at(11) === 0x66) return 'image/avif'
  if (at(0) === 0x42 && at(1) === 0x4d) return 'image/bmp'
  return null
}

/** Raster images that are safe to embed as `data:` URIs (no SVG: it can carry markup). */
const EMBEDDABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'])
export const isEmbeddable = (mime: string | null): boolean => EMBEDDABLE.has(baseMime(mime) ?? '')

/** Already-compressed types are stored in the zip without deflate (saves time, no size gain anyway). */
export function isCompressedMime(mime: string | null): boolean {
  const b = baseMime(mime) ?? ''
  if (/^(image\/(png|jpeg|gif|webp|avif|heic)|audio\/|video\/)/.test(b)) return true
  return /^application\/(zip|pdf|gzip|x-7z-compressed|vnd\.openxmlformats-officedocument\.)/.test(b)
}

/** Already-compressed file types by extension (Office and OpenDocument files are zip containers). */
const COMPRESSED_EXT = /\.(docx|docm|dotx|xlsx|xlsm|xltx|pptx|pptm|ppsx|potx|odt|ods|odp|odg|epub|zip|gz|tgz|7z|rar|jar|apk|pdf|heic|heif|avif|jpe?g|png|gif|webp|mp3|m4a|aac|ogg|oga|opus|flac|mp4|m4v|mov|webm|mkv|avi)$/i

/**
 * Store in the zip as is (no deflate): already-compressed types, and by extension when the service sends no usable
 * type (some files, e.g. Office documents and HEIC photos, come as plain bytes).
 */
export function isCompressedFile(mime: string | null, name: string): boolean {
  if (isCompressedMime(mime)) return true
  const b = baseMime(mime)
  return (!b || b === 'application/octet-stream') && COMPRESSED_EXT.test(name)
}

/** Base64 of bytes (chunked: String.fromCharCode has an argument limit). */
export function toBase64(data: Uint8Array): string {
  let s = ''
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(s)
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** Relative link target: every path segment percent-encoded, parentheses too (safe in Markdown and HTML). */
export const encodePath = (path: string): string =>
  path
    .split('/')
    .map((seg) => encodeURIComponent(seg).replace(/\(/g, '%28').replace(/\)/g, '%29'))
    .join('/')

/** Human-readable reason for a missing file. */
export function reasonText(reason: string): string {
  const known: Record<string, string> = {
    'not-found': 'no longer stored by ChatGPT',
    unavailable: 'no longer available',
    'too-large': `larger than ${MAX_ASSET_BYTES / 1024 / 1024} MB`,
    forbidden: 'access denied',
    network: 'network error',
    'not-downloaded': 'not downloaded',
    'unsupported-host': 'stored outside chatgpt.com',
    'invalid-id': 'unknown file reference',
    'option-off': 'downloads switched off',
  }
  const http = /^http-(\d{3})$/.exec(reason)
  return known[reason] ?? (http ? `HTTP ${http[1]}` : reason)
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
