/** Streaming zip writer (fflate, synchronous deflate). UTF-8 file names are flagged by fflate. */
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate'

export class ZipWriter {
  private readonly chunks: Uint8Array[] = []
  private readonly zip: Zip
  private readonly finished: Promise<void>
  private failure: unknown = null

  constructor(private readonly level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6) {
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
      this.chunks.push(data)
      if (final) resolve()
    })
  }

  /** `store`: add without compression (images, PDFs and other already-compressed files). */
  add(path: string, data: string | Uint8Array, mtime: Date = new Date(), store = false): void {
    if (this.failure) throw this.failure
    const file = store ? new ZipPassThrough(path) : new ZipDeflate(path, { level: this.level })
    file.mtime = mtime
    this.zip.add(file)
    file.push(typeof data === 'string' ? strToU8(data) : data, true)
  }

  /** Finish the archive and return its bytes as chunks (ready for `new Blob(chunks)`). */
  async finish(): Promise<Uint8Array[]> {
    this.zip.end()
    await this.finished
    return this.chunks
  }
}
