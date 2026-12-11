// Zip writer: one-step deflate with a round-trip check, stored fallback, CRC, and the fflate 0.8.3 regression.
import { crc32 as zlibCrc32, inflateRawSync } from 'node:zlib'
import { strToU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { crc32, markDataDescriptors, packEntry, ZipWriter } from './zip'

/**
 * Makes fflate 0.8.3's streaming compressor (the old `ZipDeflate` path) write an invalid back-reference:
 * a zip-like header, text, a short "\0PK\3\4" look-alike, more text, then a zero byte and the same header again.
 * Office files have this shape when their second internal header repeats the first.
 */
const header = [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0x08, 0x00, 0x00, 0x00, 0x21, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66]
const text = Array.from({ length: 120 }, (_, i) => 33 + ((i * 37) % 90))
const TRIGGER = Uint8Array.from([...header, ...text, 0x00, 0x50, 0x4b, 0x03, 0x04, 0x0a, 0x00, ...text.slice(10, 60), 0x00, ...header, ...text.slice(0, 50)])
/** What fflate 0.8.3's streaming compressor made of TRIGGER: zlib rejects it ("invalid distance too far back"). */
const TRIGGER_0_8_3 = Uint8Array.from(Buffer.from('C/BmZhFhYGPgYGBgUGQQVDJ2CU1TdMs2i1bzLrBO0A4odUg1CK1yzTKNUvXKt4rX8i+xT9EPqXTJNIlU8cyzjNP0K7ZL1guucM4wjlD2yLWI1fAtsk3SDSp3SjcKV3LPMY9R9ym0SdQJLHNMMwzDbzIDyDFcDKRbSiVfAAA=', 'base64'))

interface Entry {
  name: string
  method: number
  crc: number
  data: Uint8Array
  /** General purpose flags in the central directory record and in the local header. */
  centralFlags: number
  localFlags: number
}

/** Reads every entry through its central directory record and inflates it with Node's zlib (strict). */
function readZip(zip: Uint8Array): Entry[] {
  const b = Buffer.from(zip)
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const count = b.readUInt16LE(eocd + 10)
  let p = b.readUInt32LE(eocd + 16)
  const out: Entry[] = []
  for (let n = 0; n < count; n++) {
    const method = b.readUInt16LE(p + 10)
    const crc = b.readUInt32LE(p + 16)
    const csize = b.readUInt32LE(p + 20)
    const nameLen = b.readUInt16LE(p + 28)
    const extraLen = b.readUInt16LE(p + 30)
    const commentLen = b.readUInt16LE(p + 32)
    const local = b.readUInt32LE(p + 42)
    const name = b.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28)
    const body = b.subarray(start, start + csize)
    out.push({ name, method, crc, data: new Uint8Array(method === 8 ? inflateRawSync(body) : body), centralFlags: b.readUInt16LE(p + 8), localFlags: b.readUInt16LE(local + 6) })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

const zipOf = async (writer: ZipWriter): Promise<Uint8Array> => new Uint8Array(Buffer.concat(await writer.finish()))

describe('crc32', () => {
  it('matches zlib', () => {
    for (const s of ['', 'a', 'Chatwharf', 'ünïcödé ✓', 'x'.repeat(100_000)]) expect(crc32(strToU8(s))).toBe(zlibCrc32(strToU8(s)))
    expect(crc32(TRIGGER)).toBe(zlibCrc32(TRIGGER))
  })
})

describe('packEntry', () => {
  it('deflates text and the result inflates back exactly', () => {
    const raw = strToU8('hello world '.repeat(500))
    const e = packEntry(raw, 6)
    expect(e.compression).toBe(8)
    expect(e.data.length).toBeLessThan(raw.length)
    expect(new Uint8Array(inflateRawSync(e.data))).toEqual(raw)
  })
  it('stores data that does not get smaller', () => {
    let s = 7
    const noise = new Uint8Array(5000).map(() => (s = (s * 1103515245 + 12345) >>> 0) >>> 24)
    expect(packEntry(noise, 6)).toEqual({ compression: 0, data: noise })
  })
  it('stores the file when the compressed data is invalid (the fflate 0.8.3 output)', () => {
    expect(() => inflateRawSync(TRIGGER_0_8_3)).toThrow(/invalid distance/)
    expect(packEntry(TRIGGER, 6, () => TRIGGER_0_8_3)).toEqual({ compression: 0, data: TRIGGER })
  })
  it('stores the file when the compressed data decodes to other bytes, or the compressor throws', () => {
    const raw = strToU8('abc'.repeat(200))
    const other = packEntry(strToU8('xyz'.repeat(200)), 6).data
    expect(packEntry(raw, 6, () => other).compression).toBe(0)
    expect(
      packEntry(raw, 6, () => {
        throw new Error('boom')
      }).compression,
    ).toBe(0)
  })
  it('level 0 and empty files are stored', () => {
    expect(packEntry(strToU8('aaaa'.repeat(100)), 0).compression).toBe(0)
    expect(packEntry(new Uint8Array(0), 6).compression).toBe(0)
  })
})

describe('markDataDescriptors', () => {
  it('marks every central record and stops at the end record', () => {
    const rec = (name: string): number[] => {
      const bytes = strToU8(name)
      const r = new Uint8Array(46 + bytes.length)
      const v = new DataView(r.buffer)
      v.setUint32(0, 0x02014b50, true)
      v.setUint16(8, 0x0800, true) // UTF-8 flag only
      v.setUint16(28, bytes.length, true)
      r.set(bytes, 46)
      return [...r]
    }
    const end = [0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]
    const tail = Uint8Array.from([...rec('a.md'), ...rec('b/ü.png'), ...end])
    expect(markDataDescriptors(tail)).toBe(2)
    const v = new DataView(tail.buffer)
    expect(v.getUint16(8, true)).toBe(0x0808)
    expect(v.getUint16(46 + 4 + 8, true)).toBe(0x0808)
    expect([...tail.subarray(-22)]).toEqual(end)
    expect(markDataDescriptors(Uint8Array.from(end))).toBe(0)
  })
})

describe('ZipWriter', () => {
  it('writes the file that broke fflate 0.8.3 so that zlib reads it back exactly', async () => {
    const w = new ZipWriter()
    w.add('a/trigger.pptx', TRIGGER)
    const [e] = readZip(await zipOf(w))
    expect(e!.method).toBe(8)
    expect(e!.data).toEqual(TRIGGER)
    expect(e!.crc).toBe(zlibCrc32(TRIGGER))
  })
  it('stores a file whose compressed data fails the check, and the zip stays valid', async () => {
    const w = new ZipWriter(6, () => TRIGGER_0_8_3)
    w.add('a/trigger.pptx', TRIGGER)
    const [e] = readZip(await zipOf(w))
    expect(e!.method).toBe(0)
    expect(e!.data).toEqual(TRIGGER)
  })
  it('mixes deflated, stored and text entries; names, CRCs and contents survive (zlib and fflate)', async () => {
    const w = new ZipWriter()
    const md = '# Title\n\n' + 'Some text. '.repeat(2000)
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
    w.add('root/Chat ü.md', md)
    w.add('root/assets/photo.png', png, new Date(2026, 11, 11, 23, 0), true)
    w.add('root/empty.txt', '')
    const zip = await zipOf(w)
    const entries = readZip(zip)
    expect(entries.map((e) => [e.name, e.method])).toEqual([
      ['root/Chat ü.md', 8],
      ['root/assets/photo.png', 0],
      ['root/empty.txt', 0],
    ])
    for (const e of entries) expect(e.crc).toBe(zlibCrc32(e.data))
    // Local header and central directory agree on the data-descriptor flag (fflate 0.8.4 drops it from the central one)
    for (const e of entries) {
      expect(e.localFlags & 8).toBe(8)
      expect(e.centralFlags).toBe(e.localFlags)
    }
    const viaFflate = unzipSync(zip)
    expect(new TextDecoder().decode(viaFflate['root/Chat ü.md'])).toBe(md)
    expect(viaFflate['root/assets/photo.png']).toEqual(png)
  })
})
