// chrome.downloads naming with a download-manager extension present (bug found 2026-12-02):
// Chrome ignores download({filename}) when any extension listens to onDeterminingFilename, so the file
// got the blob's UUID name. Our own listener must suggest the name for our downloads only.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

type Listener = (...args: never[]) => unknown
function event() {
  const ls = new Set<Listener>()
  return { addListener: (l: Listener) => ls.add(l), removeListener: (l: Listener) => ls.delete(l), hasListener: (l: Listener) => ls.has(l), ls }
}

function fakeChrome(opts: { downloadManager: boolean }) {
  const determining = event()
  const changed = event()
  const items = new Map<number, { filename: string }>()
  let nextId = 1
  const otherSuggest: Listener = (_item: unknown, suggest: (s?: unknown) => void) => suggest() // download manager: no name
  if (opts.downloadManager) determining.addListener(otherSuggest)
  const startDownload = (url: string, byExtensionId: string, filename?: string): number => {
    const id = nextId++
    const uuidName = url.split('/').pop() ?? 'download'
    // Chrome: `filename` option only counts when no extension listens to onDeterminingFilename.
    let final = determining.ls.size === 0 && filename ? filename : uuidName
    for (const l of determining.ls) {
      ;(l as (i: unknown, s: (x?: { filename: string }) => void) => void)({ id, url, finalUrl: url, byExtensionId }, (s) => {
        if (s?.filename) final = s.filename
      })
    }
    items.set(id, { filename: `/home/user/Downloads/${final}` })
    setTimeout(() => {
      for (const l of changed.ls) (l as (d: unknown) => void)({ id, filename: { current: `/home/user/Downloads/${final}` } })
    }, 5)
    return id
  }
  const chrome = {
    runtime: { id: 'our-extension' },
    downloads: {
      onDeterminingFilename: determining,
      onChanged: changed,
      download: async ({ url, filename }: { url: string; filename?: string }) => startDownload(url, 'our-extension', filename),
      search: async ({ id }: { id: number }) => (items.has(id) ? [items.get(id)] : []),
    },
  }
  return { chrome, determining, startDownload }
}

const g = globalThis as unknown as { chrome?: unknown }

describe('downloadBlob naming', () => {
  let fake: ReturnType<typeof fakeChrome>
  afterEach(() => {
    delete g.chrome
  })

  describe('with a download manager installed', () => {
    beforeEach(() => {
      fake = fakeChrome({ downloadManager: true })
      g.chrome = fake.chrome
    })
    it('saves under the requested name and reports it', async () => {
      const { downloadBlob } = await import('../../src/panel/download')
      const name = await downloadBlob(new Blob(['x']), 'chatgpt-export-2026-12-02_1925.zip')
      expect(name).toBe('chatgpt-export-2026-12-02_1925.zip')
      expect(fake.determining.ls.size).toBe(1) // our listener removed again, only the manager's left
    })
    it('keeps the .jsonl extension for the log', async () => {
      const { downloadText } = await import('../../src/panel/download')
      expect(await downloadText('{}\n', 'chatwharf-log-2026-12-02.jsonl', 'application/x-ndjson')).toBe('chatwharf-log-2026-12-02.jsonl')
    })
    it('does not rename downloads of other extensions or pages', async () => {
      const { downloadBlob } = await import('../../src/panel/download')
      const pending = downloadBlob(new Blob(['x']), 'ours.zip')
      const otherId = fake.startDownload('blob:https://site.example/1111-2222', 'someone-else')
      expect(await pending).toBe('ours.zip')
      expect((await fake.chrome.downloads.search({ id: otherId }))[0]?.filename).toBe('/home/user/Downloads/1111-2222')
    })
  })

  it('works without any other extension', async () => {
    fake = fakeChrome({ downloadManager: false })
    g.chrome = fake.chrome
    const { downloadBlob, baseName } = await import('../../src/panel/download')
    expect(await downloadBlob(new Blob(['x']), 'single chat.html')).toBe('single chat.html')
    expect(baseName('C:\\Users\\a\\Downloads\\x (1).zip')).toBe('x (1).zip')
  })
})
