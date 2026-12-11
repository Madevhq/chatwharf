/**
 * Streaming zip writer (fflate). UTF-8 file names are flagged by fflate.
 *
 * Each file is compressed in one step and inflated again before it goes into the zip. It stays compressed only
 * when that gives back exactly the same bytes and saves space; otherwise it is stored as is. fflate's streaming
 * compressor up to 0.8.3 wrote invalid data for some binary files (upstream issues #260 and #282; seen with Office
 * files whose second internal header repeats the first one), and zip tools then refused those files. The check
 * keeps a compressor bug from ever corrupting an export.
 *
 * fflate 0.8.4 writes every local header with the data-descriptor flag (general purpose bit 3) but leaves it out of
 * the central directory (upstream issue #325); some readers, LibreOffice among them, refuse such zips. The writer
 * sets the flag in the central directory too, so both records agree, as they did up to fflate 0.8.3.
 */
import { type AsyncFlateStreamHandler, deflateSync, inflateSync, strToU8, Zip, type ZipInputFile, ZipPassThrough } from 'fflate'

export type ZipLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
export type Deflater = (data: Uint8Array, level: ZipLevel) => Uint8Array

/** How one file goes into the zip: deflated (`compression` 8) or stored as is (0). */
export interface PackedEntry {
  compression: 0 | 8
  data: Uint8Array
}

const oneStep: Deflater = (data, level) => deflateSync(data, { level })

const CENTRAL_SIG = 0x02014b50

/**
 * Sets the data-descriptor flag (bit 3) in every central directory record at the start of `tail` (the central
 * directory followed by the end records, as fflate's `Zip` emits them in one final chunk). Returns the number of
 * records marked. Stops at the first non-record signature.
 */
export function markDataDescriptors(tail: Uint8Array): number {
  const v = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  let p = 0
  let n = 0
  while (p + 46 <= tail.length && v.getUint32(p, true) === CENTRAL_SIG) {
    tail[p + 8] = tail[p + 8]! | 8
    p += 46 + v.getUint16(p + 28, true) + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
    n++
  }
  return n
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** Compress `raw`; keep the result only if it is smaller and inflates back to exactly `raw`. */
export function packEntry(raw: Uint8Array, level: ZipLevel, deflate: Deflater = oneStep): PackedEntry {
  const stored: PackedEntry = { compression: 0, data: raw }
  if (level === 0 || raw.length === 0) return stored
  try {
    const packed = deflate(raw, level)
    if (packed.length >= raw.length) return stored
    return sameBytes(inflateSync(packed), raw) ? { compression: 8, data: packed } : stored
  } catch {
    return stored // the compressor or the check failed: keep the file readable
  }
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[i] = c
  }
  return t
})()

/** CRC-32 as stored in zip headers (same as zlib's crc32). */
export function crc32(data: Uint8Array): number {
  let c = -1
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 255]! ^ (c >>> 8)
  return ~c >>> 0
}

/** A file whose bytes are already compressed: fflate's `Zip` writes its header, the bytes and the sizes. */
class DeflatedFile implements ZipInputFile {
  readonly compression = 8
  ondata?: AsyncFlateStreamHandler
  constructor(
    readonly filename: string,
    readonly size: number,
    readonly crc: number,
    readonly mtime: Date,
  ) {}
}

export class ZipWriter {
  private readonly chunks: Uint8Array[] = []
  private readonly zip: Zip
  private readonly finished: Promise<void>
  private failure: unknown = null

  constructor(
    private readonly level: ZipLevel = 6,
    private readonly deflate: Deflater = oneStep,
  ) {
    let resolve!: () => void
    let reject!: (e: unknown) => void
    this.finished = new Promise<void>((res, rej) => {
      resolve = res
      reject = rej
    })
    this.zip = new Zip((err, data, final) => {
      if (err) {
        this.failure = err
        reject(err)
        return
      }
      // The final chunk is the central directory plus the end records (every file was added before end()).
      if (final) markDataDescriptors(data)
      this.chunks.push(data)
      if (final) resolve()
    })
  }

  /** `store`: add without compression (images, PDFs and other already-compressed files). */
  add(path: string, data: string | Uint8Array, mtime: Date = new Date(), store = false): void {
    if (this.failure) throw this.failure
    const raw = typeof data === 'string' ? strToU8(data) : data
    const entry = store ? null : packEntry(raw, this.level, this.deflate)
    if (entry?.compression === 8) {
      const file = new DeflatedFile(path, raw.length, crc32(raw), mtime)
      this.zip.add(file)
      // fflate's handler types want an ArrayBuffer-backed array; the bytes are only copied into the output.
      file.ondata!(null, entry.data as Uint8Array<ArrayBuffer>, true)
      return
    }
    const file = new ZipPassThrough(path)
    file.mtime = mtime
    this.zip.add(file)
    file.push(raw, true)
  }

  /** Finish the archive and return its bytes as chunks (ready for `new Blob(chunks)`). */
  async finish(): Promise<Uint8Array[]> {
    this.zip.end()
    await this.finished
    return this.chunks
  }
}
