// Images and files: references, names inside assets/, type sniffing, encoding helpers.
import { describe, expect, it } from 'vitest'
import { assetExt, assetFileName, assetRefs, encodePath, fromBase64, isCompressedFile, isCompressedMime, isEmbeddable, isFileId, reasonText, sniffImageMime, toBase64 } from './assets'
import type { Conversation } from './model'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

describe('isFileId', () => {
  it('accepts sediment and file-service ids only', () => {
    expect(isFileId('file_00000000444471f48cd060648c494177')).toBe(true)
    expect(isFileId('file-21MbYLG4SWXT5THdw3emN2')).toBe(true)
    expect(isFileId('file_lib1')).toBe(true)
    expect(isFileId('file_../../x')).toBe(false)
    expect(isFileId('https://evil.example/file_1234')).toBe(false)
    expect(isFileId(null)).toBe(false)
  })
})

describe('assetRefs', () => {
  it('lists each downloadable file once, images and attachments, skipping unusable ids', () => {
    const c: Conversation = {
      id: 'c',
      title: 't',
      createdAt: null,
      updatedAt: null,
      projectId: null,
      projectName: null,
      models: [],
      messages: [
        {
          id: 'm1',
          role: 'user',
          createdAt: null,
          model: null,
          sources: [],
          blocks: [
            { type: 'image', origin: 'upload', fileId: 'file_img1', name: 'a.png', mimeType: 'image/png', width: null, height: null, title: null },
            { type: 'attachment', fileId: 'file_doc1', name: 'notes.pdf', mimeType: 'application/pdf', size: 3 },
            { type: 'image', origin: 'upload', fileId: null, name: 'x', mimeType: null, width: null, height: null, title: null },
          ],
        },
        {
          id: 'm2',
          role: 'assistant',
          createdAt: null,
          model: null,
          sources: [],
          blocks: [
            { type: 'image', origin: 'upload', fileId: 'file_img1', name: 'a.png', mimeType: 'image/png', width: null, height: null, title: null },
            { type: 'image', origin: 'generated', fileId: 'file_gen1', name: null, mimeType: null, width: 1, height: 1, title: 'Sleepy cat' },
          ],
        },
      ],
    }
    expect(assetRefs(c)).toEqual([
      { fileId: 'file_img1', kind: 'image', name: 'a.png', mimeType: 'image/png' },
      { fileId: 'file_doc1', kind: 'file', name: 'notes.pdf', mimeType: 'application/pdf' },
      { fileId: 'file_gen1', kind: 'image', name: 'Sleepy cat', mimeType: null },
    ])
  })
})

describe('file names in assets/', () => {
  it('keeps the original name, adds the end of the file id, and finds an extension', () => {
    expect(assetFileName({ fileId: 'file_00000000444471f48cd060648c494177', kind: 'image', name: 'Screenshot 2026.png' }, 'image/png')).toBe('Screenshot 2026 (8c494177).png')
    expect(assetFileName({ fileId: 'file-21MbYLG4SWXT5THdw3emN2', kind: 'image', name: null }, 'image/webp')).toBe('image (Hdw3emN2).webp')
    expect(assetFileName({ fileId: 'file_doc12345', kind: 'file', name: 'تقرير: نهائي?.pdf' }, null)).toBe('تقرير نهائي (doc12345).pdf')
    expect(assetFileName({ fileId: 'file_doc12345', kind: 'file', name: 'تقرير.pdf' }, null, true)).toBe('file (doc12345).pdf')
    expect(assetFileName({ fileId: 'file_x1234567', kind: 'file', name: 'archive' }, 'application/octet-stream')).toBe('archive (x1234567).bin')
  })
  it('maps MIME types to extensions', () => {
    expect(assetExt(null, 'image/jpeg')).toBe('jpg')
    expect(assetExt(null, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('docx')
    expect(assetExt('Report.PDF', 'text/plain')).toBe('pdf')
    expect(assetExt(null, null)).toBe('bin')
  })
})

describe('type checks', () => {
  it('sniffs raster images from their first bytes', () => {
    expect(sniffImageMime(PNG)).toBe('image/png')
    expect(sniffImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(sniffImageMime(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull()
  })
  it('embeds raster images only (never SVG)', () => {
    expect(isEmbeddable('image/png')).toBe(true)
    expect(isEmbeddable('image/jpeg; charset=binary')).toBe(true)
    expect(isEmbeddable('image/svg+xml')).toBe(false)
    expect(isEmbeddable(null)).toBe(false)
  })
  it('stores already-compressed files without deflate', () => {
    expect(isCompressedMime('image/png')).toBe(true)
    expect(isCompressedMime('application/pdf')).toBe(true)
    expect(isCompressedMime('text/plain')).toBe(false)
  })
  it('stores Office files, HEIC photos and other compressed files by extension when the type is missing', () => {
    expect(isCompressedFile(null, 'Deck (1a2b3c4d).pptx')).toBe(true)
    expect(isCompressedFile('application/octet-stream', 'IMG_0001.HEIC')).toBe(true)
    expect(isCompressedFile(null, 'report.docx')).toBe(true)
    expect(isCompressedFile(null, 'notes.txt')).toBe(false)
    expect(isCompressedFile(null, 'mail.msg')).toBe(false)
    // A real type wins over the extension
    expect(isCompressedFile('text/plain', 'odd.zip')).toBe(false)
    expect(isCompressedFile('application/pdf', 'scan')).toBe(true)
  })
})

describe('encoding helpers', () => {
  it('round-trips base64 for large buffers', () => {
    const big = new Uint8Array(200_000).map((_, i) => (i * 7) % 256)
    expect(fromBase64(toBase64(big))).toEqual(big)
  })
  it('percent-encodes link paths, parentheses included', () => {
    expect(encodePath('assets/My photo (8c494177).png')).toBe('assets/My%20photo%20%288c494177%29.png')
    expect(encodePath('assets/تقرير.pdf')).toBe('assets/%D8%AA%D9%82%D8%B1%D9%8A%D8%B1.pdf')
  })
  it('explains reasons in plain words', () => {
    expect(reasonText('not-found')).toBe('no longer stored by ChatGPT')
    expect(reasonText('http-502')).toBe('HTTP 502')
    expect(reasonText('too-large')).toBe('larger than 25 MB')
  })
})
