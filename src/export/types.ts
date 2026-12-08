/** Export job model: persisted after every chat so exports can resume. */
import type { ExportFormat } from '../core/manifest'

export interface ChatRef {
  id: string
  title: string
  projectId: string | null
  /** Epoch seconds from the list endpoint; null when unknown (e.g. "current chat"). */
  updateTime: number | null
}

export interface ProjectRef {
  id: string
  name: string
}

export interface JobOptions {
  formats: ExportFormat[]
  includeReasoning: boolean
  includeToolSteps: boolean
  stripTracking: boolean
  asciiOnly: boolean
  /** Download images / uploaded files. Missing in jobs created by older versions (= off). */
  downloadImages?: boolean
  downloadFiles?: boolean
}

export type ItemStatus = 'pending' | 'done' | 'failed'

export interface ItemState {
  status: ItemStatus
  error?: string
  cached?: boolean
  /** Files of a done chat: all handled, or some missing for a temporary reason (tried again on the next run). */
  assets?: 'done' | 'missing'
}

export interface Job {
  /** Storage key: account fingerprint, or UNKNOWN_ACCOUNT. One job per account. */
  fingerprint: string
  accountLabel: string | null
  createdAt: string
  options: JobOptions
  /** Every project known when the job was created (exact names for folders). */
  projects: ProjectRef[]
  /** Whole-project selections whose chats are not listed yet. */
  pendingProjects: string[]
  items: ChatRef[]
  state: Record<string, ItemState>
  finishedAt: string | null
}

export const UNKNOWN_ACCOUNT = 'unknown'

export function addItem(job: Job, item: ChatRef): void {
  if (job.state[item.id]) return
  job.items.push(item)
  job.state[item.id] = { status: 'pending' }
}

export function newJob(input: {
  fingerprint: string | null
  accountLabel: string | null
  options: JobOptions
  projects: ProjectRef[]
  pendingProjects: string[]
  items: ChatRef[]
  now: Date
}): Job {
  const job: Job = {
    fingerprint: input.fingerprint ?? UNKNOWN_ACCOUNT,
    accountLabel: input.accountLabel,
    createdAt: input.now.toISOString(),
    options: input.options,
    projects: input.projects,
    pendingProjects: [...new Set(input.pendingProjects)],
    items: [],
    state: {},
    finishedAt: null,
  }
  for (const item of input.items) addItem(job, item)
  return job
}

export function jobCounts(job: Job): { total: number; done: number; failed: number; pending: number } {
  let done = 0
  let failed = 0
  for (const item of job.items) {
    const s = job.state[item.id]?.status
    if (s === 'done') done++
    else if (s === 'failed') failed++
  }
  return { total: job.items.length, done, failed, pending: job.items.length - done - failed }
}

/** Put failed chats back in the queue ("Retry failed"). */
export function resetFailed(job: Job): number {
  let n = 0
  for (const item of job.items) {
    if (job.state[item.id]?.status === 'failed') {
      job.state[item.id] = { status: 'pending' }
      n++
    }
  }
  if (n) job.finishedAt = null
  return n
}
