/**
 * Save a file to the Downloads folder via chrome.downloads.
 *
 * Chrome ignores the `filename` option of chrome.downloads.download() when any extension (e.g. a
 * download manager) registers chrome.downloads.onDeterminingFilename, and current Chromium also drops
 * it for blob: URLs. The file is then saved under the blob's random UUID (found in a real test,
 * 2026-12-02). So we also suggest the name from our own onDeterminingFilename listener, registered
 * only while one of our downloads is pending, and only for downloads started by this extension.
 * Chrome rule: if several extensions suggest a name, the most recently installed one wins.
 */

const wanted = new Map<string, string>() // blob URL -> file name

type Suggest = (suggestion?: chrome.downloads.FilenameSuggestion) => void

function onDetermine(item: chrome.downloads.DownloadItem, suggest: Suggest): void {
  const name = item.byExtensionId === chrome.runtime.id ? (wanted.get(item.url) ?? wanted.get(item.finalUrl)) : undefined
  if (name) suggest({ filename: name, conflictAction: 'uniquify' })
  else suggest() // not ours: leave the decision to Chrome / other extensions
}

function setListening(on: boolean): void {
  const ev = chrome.downloads.onDeterminingFilename
  if (on && !ev.hasListener(onDetermine)) ev.addListener(onDetermine)
  if (!on && ev.hasListener(onDetermine)) ev.removeListener(onDetermine)
}

export const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

/** File name Chrome finally used for a download, or null if not known within `timeoutMs`. */
function finalName(id: number, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false
    const finish = (value: string | null): void => {
      if (done) return
      done = true
      chrome.downloads.onChanged.removeListener(onChanged)
      clearTimeout(timer)
      resolve(value)
    }
    const onChanged = (delta: chrome.downloads.DownloadDelta): void => {
      if (delta.id === id && delta.filename?.current) finish(baseName(delta.filename.current))
    }
    chrome.downloads.onChanged.addListener(onChanged)
    const lookup = (): Promise<void> =>
      chrome.downloads.search({ id }).then(
        ([item]) => {
          if (item?.filename) finish(baseName(item.filename))
        },
        () => undefined,
      )
    const timer = setTimeout(() => {
      void lookup().then(() => finish(null))
    }, timeoutMs)
    void lookup()
  })
}

/** Download a blob. Returns the file name actually used (or the requested one if Chrome does not say). */
export async function downloadBlob(blob: Blob, filename: string): Promise<string> {
  const url = URL.createObjectURL(blob)
  wanted.set(url, filename)
  setListening(true)
  try {
    const id = await chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false })
    return (await finalName(id, 15_000)) ?? filename
  } finally {
    wanted.delete(url)
    if (wanted.size === 0) setListening(false)
    setTimeout(() => URL.revokeObjectURL(url), 120_000)
  }
}

export const downloadText = (text: string, filename: string, type = 'application/json'): Promise<string> =>
  downloadBlob(new Blob([text], { type: `${type};charset=utf-8` }), filename)
