/**
 * Text of the time estimate under the selection. Pure, so it can be tested without the panel.
 * Only chats not in the cache, or changed since, cost requests to ChatGPT (export/eta.ts).
 */
import { formatDuration, planFetch, splitCached } from '../export/eta'
import type { ChatRef } from '../export/types'

export interface EstimateInput {
  /** Selected chats whose list is known: single chats plus the chats of listed projects. */
  chats: readonly ChatRef[]
  /** Cached chats of the account: id → update time. */
  cacheIndex: ReadonlyMap<string, number>
  /** Selected projects whose chats are being listed right now. */
  counting: number
  /** Selected projects whose chats could not be listed (they are listed again when the export starts). */
  uncounted: number
  delaySeconds: number
  /** Allowance estimate now (export/quota.ts). */
  quota: number
  /** Formats the expected end, e.g. "17:40". */
  finishAt: (seconds: number) => string
}

/** 1,091 (fixed English grouping: the panel text is English). */
export const count = (n: number): string => n.toLocaleString('en-US')

const projects = (n: number): string => `${n} selected project${n === 1 ? '' : 's'}`

export function estimateText(i: EstimateInput): string {
  const { toFetch, cached } = splitCached(i.chats, i.cacheIndex)
  const fromCache = (n: number): string => `${count(n)} chat${n === 1 ? ' comes' : 's come'} from the cache.`
  if (toFetch === 0) {
    const n = i.chats.length
    const head = n ? `${fromCache(n)} ` : ''
    if (i.counting) return `${head}Counting the chats in ${projects(i.counting)}…`
    if (i.uncounted) return `${head}The chats of ${projects(i.uncounted)} are counted when the export starts: if they're cached too, the export takes a few seconds.`
    return n === 1 ? 'The chat comes from the cache: a few seconds.' : `All ${count(n)} chats come from the cache: a few seconds.`
  }
  const plan = planFetch(toFetch, i.delaySeconds, i.quota)
  const how =
    plan.slow === 0
      ? ''
      : plan.fast > 0
        ? `: ${count(plan.fast)} quickly, then about 1 per minute (ChatGPT's limit)`
        : ": about 1 per minute (ChatGPT's limit, still refilling from the last export)"
  const finish = plan.seconds >= 120 ? ` Done around ${i.finishAt(plan.seconds)}.` : ''
  const fromCacheToo = cached ? ` ${count(cached)} come${cached === 1 ? 's' : ''} from the cache.` : ''
  const later = i.counting
    ? ` Counting the chats in ${projects(i.counting)}…`
    : i.uncounted
      ? ` The chats of ${projects(i.uncounted)} are counted when the export starts, so this is a rough estimate.`
      : ''
  const pause = plan.slow > 0 ? ' You can pause and resume any time.' : ''
  return `${count(toFetch)} chat${toFetch === 1 ? '' : 's'} to fetch from ChatGPT, ${formatDuration(plan.seconds)}${how}.${finish}${fromCacheToo}${later}${pause}`
}
