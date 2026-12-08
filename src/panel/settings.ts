import { mergeSettings, type Settings } from '../export/settings-model'

const KEY = 'settings'

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(KEY)
  return mergeSettings(stored[KEY])
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: s })
}
