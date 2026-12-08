/** Side panel status texts for waits and pauses (pure, unit-tested). */

export type WaitReason = 'rate-limit' | 'retry'

export interface StatusCounts {
  done: number
  failed: number
  total: number
}

export interface WaitInfo {
  reason: WaitReason
  /** Seconds until the next try; 0 means the request is being sent again now. */
  secondsLeft: number
  /** Local clock time of the next try, e.g. "21:14:05". */
  at: string
  /** How many waits in a row without progress (1 = first). */
  attempt: number
  /** Progress of the running export, or null while only loading the chat list. */
  counts: StatusCounts | null
  running: boolean
}

export const PAUSING = 'Pausing… (waiting for the current request to finish)'

export function waitStatus(w: WaitInfo): string {
  const lines: string[] = []
  if (w.secondsLeft <= 0) lines.push(w.reason === 'rate-limit' ? 'Asking ChatGPT again now…' : 'Retrying now…')
  else if (w.reason === 'rate-limit') {
    const lead = w.attempt > 1 ? `ChatGPT is still asking us to slow down (wait ${w.attempt} in a row).` : 'ChatGPT asked us to slow down.'
    lines.push(`${lead} Next try in ${w.secondsLeft} s (at ${w.at}).`)
  } else lines.push(`Temporary problem. Retrying in ${w.secondsLeft} s (retry ${w.attempt}).`)
  if (w.counts && w.counts.total > 0) {
    lines.push(`${w.counts.done} of ${w.counts.total} chats saved so far${w.counts.failed ? `, ${w.counts.failed} failed` : ''}.`)
  }
  if (w.running) lines.push(`Pause keeps everything. "Download what's done" works while it waits.`)
  return lines.join('\n')
}

/**
 * The counter under the progress bar. It stays visible during the whole run, also while waiting
 * for the rate limit, so the user can see the number go up (user request).
 */
export function counterText(c: StatusCounts, pendingProjects: number, lastSaved: string | null): string {
  if (c.total === 0 && pendingProjects > 0) return `Listing project chats… ${pendingProjects} project${pendingProjects === 1 ? '' : 's'} to go`
  return `${c.done} of ${c.total} downloaded${c.failed ? ` · ${c.failed} failed` : ''}${lastSaved ? ` · last saved ${lastSaved}` : ''}`
}

export function pausedStatus(c: StatusCounts): string {
  const kept =
    c.total > 0
      ? `Paused: ${c.done} of ${c.total} chats are downloaded and kept${c.failed ? ` (${c.failed} failed)` : ''}.`
      : 'Paused while listing project chats. Nothing is lost.'
  return `${kept}\nResume continues where it stopped. "Download what's done" saves them now. Only Discard deletes them.`
}
