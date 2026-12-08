/** Allowance estimate per ChatGPT account (export/quota.ts), kept in chrome.storage.local between runs. */
import { parsePaceLimits, type PaceLimits } from '../export/eta'
import { isQuotaState, type QuotaState } from '../export/quota'

const KEY = 'quota'
/** Test hook: only the smoke test (test/smoke/chrome-mock.js) writes this key, to shorten the pauses. */
const TEST_KEY = 'pacingTest'

export async function loadQuota(fingerprint: string): Promise<QuotaState | null> {
  const all: unknown = (await chrome.storage.local.get(KEY))[KEY]
  const q = all && typeof all === 'object' ? (all as Record<string, unknown>)[fingerprint] : null
  return isQuotaState(q) ? q : null
}

export async function saveQuota(fingerprint: string, q: QuotaState): Promise<void> {
  const stored: unknown = (await chrome.storage.local.get(KEY))[KEY]
  const all = stored && typeof stored === 'object' ? { ...(stored as Record<string, unknown>) } : {}
  all[fingerprint] = { tokens: q.tokens, at: q.at }
  await chrome.storage.local.set({ [KEY]: all })
}

export async function loadPaceLimits(): Promise<PaceLimits> {
  return parsePaceLimits((await chrome.storage.local.get(TEST_KEY))[TEST_KEY])
}
