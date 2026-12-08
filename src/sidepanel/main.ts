/**
 * Side panel. Untrusted text (chat titles, project names) only ever goes through
 * textContent; innerHTML is banned by the lint config.
 */
import { EXPORT_SCHEMA_VERSION } from '../core/schema'
import { buildExport, type ExportFile } from '../export/build'
import { formatDuration, PACE_LIMITS, pacing, pauseMs, planFetch, splitCached, type PaceLimits, type PaceMode } from '../export/eta'
import { count, estimateText } from '../panel/estimate-text'
import { abortableSleep, ExportError } from '../export/policy'
import { emptied, QUOTA_MAX, quotaLeft, spend, type QuotaState } from '../export/quota'
import { newWaitStats, runSummary, type WaitStats } from '../export/run-summary'
import { newRunStats, runJob, type Progress } from '../export/runner'
import { clampDelay, cleanLabel, jobOptions, perChatFormats, type Settings } from '../export/settings-model'
import { jobCounts, newJob, resetFailed, UNKNOWN_ACCOUNT, type ChatRef, type Job, type ProjectRef } from '../export/types'
import { ZipWriter } from '../export/zip'
import { ChatGptApi } from '../panel/api'
import { BridgeError, ContentBridge, findChatGptTab, NO_TAB } from '../panel/bridge'
import { downloadBlob, downloadText } from '../panel/download'
import { PanelLog } from '../panel/log'
import { loadPaceLimits, loadQuota, saveQuota } from '../panel/quota-store'
import { loadSettings, saveSettings } from '../panel/settings'
import { counterText, PAUSING, pausedStatus, waitStatus, type WaitReason } from '../panel/status'
import { IdbStore } from '../store/idb'

const VERSION = chrome.runtime.getManifest().version
const OLD_SCRIPT = 'The ChatGPT tab still runs an older version of this extension. Reload chatgpt.com once, then click Connect.'
const store = new IdbStore()
const log = new PanelLog()

// ---------- DOM helpers ----------
const el = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const e = document.getElementById(id)
  if (!e) throw new Error(`missing #${id}`)
  return e as T
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false) continue
    if (k === 'class') e.className = String(v)
    else e.setAttribute(k, v === true ? '' : v)
  }
  e.append(...children) // strings become text nodes
  return e
}

const show = (id: string, visible: boolean): void => {
  el(id).hidden = !visible
}

function setStatus(text: string, error = false): void {
  const s = el('status')
  s.textContent = text
  s.classList.toggle('error', error)
}

/** Message under the resume banner, used while an export runs (the status line belongs to the run). */
function setNote(text: string, error = false): void {
  const n = el('resume-note')
  n.textContent = text
  n.hidden = text === ''
  n.classList.toggle('error', error)
}

function setConnection(text: string | null, error = false): void {
  const c = el('connection')
  c.hidden = text === null
  c.textContent = text ?? ''
  c.classList.toggle('error', error)
}

const errorMessage = (e: unknown): string => (e instanceof ExportError || e instanceof BridgeError ? e.message : e instanceof Error ? `${e.name}: ${e.message}` : 'Unexpected error')

// ---------- state ----------
interface State {
  bridge: ContentBridge | null
  api: ChatGptApi | null
  fingerprint: string | null
  settings: Settings
  projects: ProjectRef[]
  projectChats: Map<string, ChatRef[] | 'loading' | 'error'>
  expanded: Set<string>
  chats: ChatRef[]
  chatsOffset: number
  chatsMore: boolean
  chatsLoading: boolean
  refreshing: boolean
  known: Map<string, ChatRef>
  selectedChats: Map<string, ChatRef>
  selectedProjects: Set<string>
  filter: string
  running: AbortController | null
  job: Job | null
}

const s: State = {
  bridge: null,
  api: null,
  fingerprint: null,
  settings: await loadSettings(),
  projects: [],
  projectChats: new Map(),
  expanded: new Set(),
  chats: [],
  chatsOffset: 0,
  chatsMore: true,
  chatsLoading: false,
  refreshing: false,
  known: new Map(),
  selectedChats: new Map(),
  selectedProjects: new Set(),
  filter: '',
  running: null,
  job: null,
}

const accountLabel = (): string | null => (s.fingerprint ? (s.settings.labels[s.fingerprint] ?? null) : null)
const remember = (chats: ChatRef[]): void => chats.forEach((c) => s.known.set(c.id, c))
const matches = (text: string): boolean => !s.filter || text.toLowerCase().includes(s.filter)

// ---------- rendering ----------
function chatRow(c: ChatRef, viaProject: boolean): HTMLLIElement {
  const box = h('input', { type: 'checkbox', 'data-chat': c.id, checked: viaProject || s.selectedChats.has(c.id), disabled: viaProject || s.running !== null })
  const date = c.updateTime ? new Date(c.updateTime * 1000).toLocaleDateString() : ''
  return h('li', {}, h('label', {}, box, h('span', { class: 'title', dir: 'auto', title: c.title }, c.title || 'Untitled'), h('span', { class: 'date' }, date)))
}

function renderTree(): void {
  const running = s.running !== null
  const projects = el('projects')
  projects.replaceChildren()
  for (const p of s.projects) {
    const loaded = s.projectChats.get(p.id)
    const list = Array.isArray(loaded) ? loaded : []
    const visibleChats = list.filter((c) => matches(c.title))
    if (s.filter && !matches(p.name) && !visibleChats.length) continue
    const expanded = s.expanded.has(p.id)
    const selected = s.selectedProjects.has(p.id)
    const li = h(
      'li',
      { class: 'project' },
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'button', class: 'twisty', 'data-expand': p.id, 'aria-expanded': String(expanded), title: expanded ? 'Hide chats' : 'Show chats' }, expanded ? '▾' : '▸'),
        h(
          'label',
          {},
          h('input', { type: 'checkbox', 'data-project': p.id, checked: selected, disabled: running, title: 'Select the whole project' }),
          h('span', { class: 'title', dir: 'auto', title: p.name }, p.name || 'Untitled project'),
          h('span', { class: 'date' }, Array.isArray(loaded) ? String(loaded.length) : ''),
        ),
      ),
    )
    if (expanded) {
      const ul = h('ul')
      if (loaded === 'loading') ul.append(h('li', { class: 'empty' }, 'Loading…'))
      else if (loaded === 'error') ul.append(h('li', { class: 'empty' }, 'Could not load this project.'))
      else if (!visibleChats.length) ul.append(h('li', { class: 'empty' }, s.filter ? 'No matching chats.' : 'No chats.'))
      else ul.append(...visibleChats.map((c) => chatRow(c, selected)))
      li.append(ul)
    }
    projects.append(li)
  }
  if (!projects.childElementCount) projects.append(h('li', { class: 'empty' }, s.filter ? 'No matching projects.' : 'No projects.'))
  el('projects-count').textContent = s.projects.length ? `(${s.projects.length})` : ''

  const chats = el('chats')
  chats.replaceChildren()
  const visible = s.chats.filter((c) => matches(c.title))
  chats.append(...visible.map((c) => chatRow(c, false)))
  if (!visible.length) chats.append(h('li', { class: 'empty' }, s.chatsLoading ? 'Loading…' : s.filter ? 'No matching loaded chats.' : 'No chats loaded.'))
  el<HTMLButtonElement>('more-btn').disabled = !s.chatsMore || s.chatsLoading
  el<HTMLButtonElement>('all-btn').disabled = !s.chatsMore || s.chatsLoading
  el<HTMLButtonElement>('refresh-btn').disabled = !s.api || s.running !== null || s.refreshing || s.chatsLoading || selectingAllChats
  renderGroupButtons()
}

// "Select all" / "Clear" next to the Projects and Chats headings (respects the search filter).
const shownProjects = (): ProjectRef[] => s.projects.filter((p) => matches(p.name))
const shownChats = (): ChatRef[] => s.chats.filter((c) => matches(c.title))
let selectingAllChats = false

const allProjectsSelected = (): boolean => {
  const shown = shownProjects()
  return shown.length > 0 && shown.every((p) => s.selectedProjects.has(p.id))
}
const allChatsSelected = (): boolean => {
  const shown = shownChats()
  return !s.chatsMore && shown.length > 0 && shown.every((c) => s.selectedChats.has(c.id))
}

function renderGroupButtons(): void {
  const running = s.running !== null
  const pb = el<HTMLButtonElement>('projects-all-btn')
  const allP = allProjectsSelected()
  pb.textContent = allP ? 'Clear' : s.filter ? 'Select matching' : 'Select all'
  pb.title = allP ? 'Clear the project selection' : 'Select every project, including chats not loaded yet'
  pb.disabled = running || shownProjects().length === 0
  const cb = el<HTMLButtonElement>('chats-all-btn')
  const allC = allChatsSelected()
  cb.textContent = selectingAllChats ? 'Loading…' : allC ? 'Clear' : s.filter ? 'Select matching' : 'Select all'
  cb.title = allC ? 'Clear the chat selection' : 'Load the whole chat list, then select every chat that is not in a project'
  cb.disabled = running || selectingAllChats || s.chatsLoading || (shownChats().length === 0 && !s.chatsMore)
}

/**
 * Lists the chats of every ticked project that is not listed yet, one project at a time,
 * so the estimate is exact before Export. Costs list requests only (one per 100 chats), no chat downloads.
 * A project that fails stays "not counted"; the export lists it again when it starts.
 */
let countingProjects = false
async function countSelectedProjects(): Promise<void> {
  if (countingProjects) return
  countingProjects = true
  try {
    for (;;) {
      const next = [...s.selectedProjects].find((id) => s.projectChats.get(id) === undefined)
      if (!next || !s.api || s.running) break
      await loadProject(next)
    }
  } finally {
    countingProjects = false
  }
}

/** "17:40", or "Wed 05:40" when it is not today. */
function finishTime(d: Date): string {
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

function renderSelection(): void {
  let known = s.selectedChats.size
  let counting = 0
  let uncounted = 0
  for (const id of s.selectedProjects) {
    const c = s.projectChats.get(id)
    if (Array.isArray(c)) known += c.length
    else if (c === 'error' || !s.api) uncounted++
    else counting++
  }
  const plural = (n: number, word: string): string => `${count(n)} ${word}${n === 1 ? '' : 's'}`
  const nothing = s.selectedChats.size === 0 && s.selectedProjects.size === 0
  el('selection-count').textContent = nothing
    ? 'Nothing selected'
    : `${plural(known, 'chat')} selected${counting ? ` + ${plural(counting, 'project')} being counted` : ''}${uncounted ? ` + ${plural(uncounted, 'project')} not counted yet` : ''}`
  const eta = el('eta')
  if (nothing) eta.textContent = ''
  else {
    const refs = new Map<string, ChatRef>()
    for (const c of s.selectedChats.values()) refs.set(c.id, c)
    for (const id of s.selectedProjects) {
      const c = s.projectChats.get(id)
      if (Array.isArray(c)) for (const x of c) refs.set(x.id, x)
    }
    eta.textContent = estimateText({
      chats: [...refs.values()],
      cacheIndex,
      counting,
      uncounted,
      delaySeconds: s.settings.delaySeconds,
      quota: quotaNow(),
      finishAt: (seconds) => finishTime(new Date(Date.now() + seconds * 1000)),
    })
  }
  const noFormat = s.settings.formats.length === 0
  el<HTMLButtonElement>('export-btn').disabled = nothing || noFormat || !s.api || s.running !== null || s.job !== null
  if (noFormat) eta.textContent = 'Pick at least one format in Options.'
  renderGroupButtons()
}

function renderAccount(): void {
  show('account', s.fingerprint !== null)
  el('account-id').textContent = s.fingerprint === UNKNOWN_ACCOUNT ? 'unknown' : (s.fingerprint ?? '')
  el<HTMLInputElement>('account-label').value = accountLabel() ?? ''
}

function renderResume(): void {
  const job = s.job
  if (!job) {
    show('resume', false)
    renderSelection()
    return
  }
  const c = jobCounts(job)
  const finished = job.finishedAt !== null
  el('resume-text').textContent = finished
    ? `The last export finished with ${c.failed} failed chat${c.failed === 1 ? '' : 's'} (${c.done} saved).`
    : `Unfinished export from ${new Date(job.createdAt).toLocaleString()}: ${c.done} of ${c.total || '?'} chats downloaded${c.failed ? `, ${c.failed} failed` : ''}${job.pendingProjects.length ? `, ${job.pendingProjects.length} project(s) still to list` : ''}.`
  show('resume', true)
  const busy = s.running !== null
  show('resume-btn', !finished)
  show('partial-btn', !finished && c.done > 0)
  show('retry-btn', c.failed > 0)
  // "Download what's done" stays usable while an export runs or waits (it reads the saved snapshot).
  for (const id of ['resume-btn', 'retry-btn', 'discard-btn']) el<HTMLButtonElement>(id).disabled = busy
  el<HTMLButtonElement>('partial-btn').disabled = delivering
  const failed = el('failed')
  failed.replaceChildren(
    ...job.items
      .filter((i) => job.state[i.id]?.status === 'failed')
      .slice(0, 50)
      .map((i) => h('li', { dir: 'auto' }, `${i.title || 'Untitled'}: ${job.state[i.id]?.error ?? 'failed'}`)),
  )
  renderSelection()
}

// Always-visible counter under the progress bar (also during rate-limit waits).
let lastDone = -1
let lastSavedAt: string | null = null
const clock = (d: Date): string => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function renderCounter(): void {
  const job = s.job
  const on = s.running !== null && job !== null
  show('counter', on)
  if (!on) return
  const c = jobCounts(job)
  if (lastDone >= 0 && c.done > lastDone) lastSavedAt = clock(new Date())
  lastDone = c.done
  el('counter').textContent = counterText(c, job.pendingProjects.length, lastSavedAt)
}

function setRunning(running: boolean): void {
  show('pause-btn', running)
  show('progress', running)
  renderCounter()
  renderTree()
  renderResume()
}

// ---------- loading ----------
async function connect(): Promise<void> {
  setConnection('Connecting to ChatGPT…')
  show('connect-btn', false)
  try {
    const tabId = await findChatGptTab()
    if (tabId === null) throw new BridgeError(NO_TAB)
    const bridge = new ContentBridge(tabId)
    const hi = await bridge.hello()
    if (!hi.ok) {
      throw new BridgeError(
        hi.error === 'not-logged-in' ? 'You are not logged in to ChatGPT in that tab. Log in, then click Connect.' : 'Could not read the ChatGPT session. Reload chatgpt.com, then click Connect.',
      )
    }
    // After an extension update the open ChatGPT tab may still run the old content script.
    if (hi.version !== VERSION) throw new BridgeError(OLD_SCRIPT)
    s.bridge = bridge
    s.fingerprint = hi.fingerprint ?? UNKNOWN_ACCOUNT
    quota = await loadQuota(s.fingerprint)
    void refreshCacheIndex()
    s.api = new ChatGptApi(bridge, log, onWait)
    setConnection(null)
    renderAccount()
    log.log('info', 'connected')
    s.job = await store.getJob(s.fingerprint)
    renderResume()
    show('picker', true)
    await loadProjects()
    await loadChats(false)
  } catch (e) {
    s.api = null
    setConnection(errorMessage(e), true)
    show('connect-btn', true)
    log.log('warn', 'connect-failed', { errorName: e instanceof Error ? e.name : 'error' })
  }
}

async function loadProjects(): Promise<boolean> {
  if (!s.api) return false
  let ok = true
  try {
    s.projects = await s.api.listProjects()
    waitOver()
  } catch (e) {
    ok = false
    setStatus(`Could not load projects. ${errorMessage(e)}`, true)
  }
  renderTree()
  return ok
}

async function loadProject(id: string): Promise<void> {
  if (!s.api || Array.isArray(s.projectChats.get(id)) || s.projectChats.get(id) === 'loading') return
  s.projectChats.set(id, 'loading')
  renderTree()
  try {
    const chats = await s.api.listProjectChats(id)
    waitOver()
    remember(chats)
    s.projectChats.set(id, chats)
  } catch (e) {
    s.projectChats.set(id, 'error')
    setStatus(`Could not load a project. ${errorMessage(e)}`, true)
  }
  renderTree()
  renderSelection()
}

async function loadChats(all: boolean): Promise<boolean> {
  if (!s.api || s.chatsLoading || !s.chatsMore) return false
  let ok = true
  s.chatsLoading = true
  renderTree()
  try {
    do {
      const page = await s.api.listChatsPage(s.chatsOffset)
      waitOver()
      s.chatsOffset += 100
      s.chatsMore = page.more
      // Dedup against the list itself (pages shift when chats are added). A chat known from elsewhere ("Current
      // chat") still shows up, and Refresh can rebuild the list from scratch.
      const shown = new Set(s.chats.map((c) => c.id))
      const fresh = page.items.filter((c) => !shown.has(c.id))
      remember(page.items)
      s.chats.push(...fresh)
      if (all) {
        renderTree()
        await abortableSleep(300)
      }
    } while (all && s.chatsMore)
  } catch (e) {
    ok = false
    setStatus(`Could not load chats. ${errorMessage(e)}`, true)
  }
  s.chatsLoading = false
  renderTree()
  return ok
}

/**
 * Refresh: lists the projects and the newest chats again, as Connect does, so chats and
 * projects created or renamed since then show up. The selection stays; ticked projects are listed again right away
 * (exact estimate), open ones too. List requests only, no chat downloads.
 */
async function refreshLists(): Promise<void> {
  if (!s.api || s.running || s.refreshing || s.chatsLoading || selectingAllChats) return
  s.refreshing = true
  setStatus('Refreshing the lists…')
  try {
    s.projectChats.clear()
    s.chats = []
    s.chatsOffset = 0
    s.chatsMore = true
    renderTree()
    const projectsOk = await loadProjects()
    const ids = new Set(s.projects.map((p) => p.id))
    if (projectsOk) {
      for (const id of [...s.selectedProjects]) if (!ids.has(id)) s.selectedProjects.delete(id)
      for (const id of [...s.expanded]) if (!ids.has(id)) s.expanded.delete(id)
    }
    const chatsOk = await loadChats(false)
    for (const id of s.selectedChats.keys()) {
      const fresh = s.known.get(id)
      if (fresh) s.selectedChats.set(id, fresh)
    }
    void refreshCacheIndex()
    await countSelectedProjects()
    for (const id of [...s.expanded]) await loadProject(id)
    if (projectsOk && chatsOk) setStatus('Lists refreshed.')
  } finally {
    s.refreshing = false
    renderTree()
    renderSelection()
  }
}

// ---------- export ----------
let runStarted = 0
let delivering = false
let waitTimer: ReturnType<typeof setInterval> | null = null
let waitStreak = 0
/** Automatic pacing state of the current run. */
let rateLimitedThisRun = false
/** Waits ChatGPT asked for in the current run, for the run summary. */
let runWaits: WaitStats = newWaitStats()
/** Allowance estimate of the connected account, kept in chrome.storage.local between runs. */
let quota: QuotaState | null = null
/** Pause limits; shorter only in the smoke test. */
let paceLimits: PaceLimits = PACE_LIMITS
let paceMode: PaceMode = 'normal'
const paceLogged = new Set<PaceMode>()
let lastProgress: Progress | null = null
/** Cached chats of the connected account (id → update time), for the time estimate. */
let cacheIndex: ReadonlyMap<string, number> = new Map()

const quotaNow = (): number => quotaLeft(quota, Date.now())

function setQuota(q: QuotaState): void {
  quota = q
  if (s.fingerprint) void saveQuota(s.fingerprint, q)
}

async function refreshCacheIndex(): Promise<void> {
  cacheIndex = s.fingerprint ? await store.cachedUpdateTimes(s.fingerprint) : new Map()
  renderSelection()
}

/** Time left from the model: open chats not in the cache, at the current allowance. */
function timeLeft(): string {
  const job = s.job
  if (!job) return ''
  const open = job.items.filter((i) => {
    const st = job.state[i.id]?.status
    return st !== 'done' && st !== 'failed'
  })
  const { toFetch } = splitCached(open, cacheIndex)
  if (toFetch === 0) return ''
  const plan = planFetch(toFetch, s.settings.delaySeconds, quotaNow(), rateLimitedThisRun ? paceLimits.afterRateLimitSeconds : null)
  return ` · ${formatDuration(plan.seconds)} left`
}

function paceNote(): string {
  if (paceMode === 'quota-low') return " · about 1 chat per minute (ChatGPT's limit)"
  if (paceMode === 'rate-limited') return ` · ChatGPT asked to slow down: 1 chat every ${paceLimits.afterRateLimitSeconds} s`
  return ''
}

/** Stops the countdown. `reset` also forgets how many waits came in a row. Returns whether a wait was shown. */
function clearWait(reset = true): boolean {
  const had = waitStreak > 0
  if (waitTimer !== null) clearInterval(waitTimer)
  waitTimer = null
  if (reset) waitStreak = 0
  return had
}

/** After a successful list request outside an export: remove a leftover wait message. */
function waitOver(): void {
  if (!s.running && clearWait()) setStatus('')
}

/** Live countdown while ChatGPT rate-limits us (a static "Waiting 58 s" looked stuck). */
function onWait(ms: number, reason: WaitReason): void {
  if (reason === 'rate-limit' && s.running) rateLimitedThisRun = true
  if (s.running) {
    if (reason === 'rate-limit') {
      runWaits.rateLimited++
      setQuota(emptied(Date.now()))
    } else runWaits.retries++
    runWaits.waitedMs += ms
  }
  clearWait(false)
  const attempt = ++waitStreak
  const until = Date.now() + ms
  const at = clock(new Date(until))
  const tick = (): void => {
    const secondsLeft = Math.max(0, Math.ceil((until - Date.now()) / 1000))
    setStatus(waitStatus({ reason, secondsLeft, at, attempt, counts: s.running && s.job ? jobCounts(s.job) : null, running: s.running !== null }))
    if (secondsLeft === 0) clearWait(false)
  }
  tick()
  waitTimer = setInterval(tick, 1000)
}

function onProgress(p: Progress): void {
  clearWait()
  const bar = el<HTMLProgressElement>('progress')
  bar.max = Math.max(1, p.total)
  bar.value = p.done + p.failed
  if (p.phase === 'resolving') setStatus('Listing the chats in the selected projects…')
  if (p.phase === 'fetching') {
    lastProgress = p
    const file = p.file ? ` · file ${p.file.index} of ${p.file.total}` : ''
    setStatus(`Downloading ${Math.min(p.done + p.failed + 1, p.total)} of ${p.total}${file}${timeLeft()}${paceNote()}\n${p.current?.title ?? ''}`)
  }
  renderCounter()
  renderResume()
}

async function guardAccount(job: Job): Promise<boolean> {
  if (!s.bridge) return false
  const hi = await s.bridge.hello()
  if (!hi.ok) {
    setStatus('You are not logged in to ChatGPT in that tab. Log in, then try again.', true)
    return false
  }
  const fp = hi.fingerprint ?? UNKNOWN_ACCOUNT
  if (job.fingerprint !== UNKNOWN_ACCOUNT && fp !== job.fingerprint) {
    setStatus(`This export belongs to another ChatGPT account (${job.accountLabel ?? job.fingerprint}). Switch the ChatGPT tab back to that account, or discard the export.`, true)
    return false
  }
  return true
}

async function run(job: Job): Promise<void> {
  if (!s.api || s.running) return
  if (!(await guardAccount(job))) return
  const controller = new AbortController()
  s.running = controller
  s.job = job
  lastDone = jobCounts(job).done
  lastSavedAt = null
  runStarted = Date.now()
  rateLimitedThisRun = false
  paceMode = 'normal'
  paceLogged.clear()
  lastProgress = null
  runWaits = newWaitStats()
  const stats = newRunStats()
  setNote('')
  setRunning(true)
  setStatus('Starting…')
  const startedIso = new Date().toISOString()
  log.log('info', 'export-run', { count: job.items.length })
  try {
    const finished = await runJob(job, {
      api: s.api,
      store,
      log,
      signal: controller.signal,
      sleep: abortableSleep,
      // Read live: Apply takes effect from the next chat. Raised automatically when the allowance estimate runs
      // low or after a "slow down". Asked before every request, also the first one of a run.
      pacingMs: (fetched) => {
        const p = pacing(s.settings.delaySeconds, quotaNow(), rateLimitedThisRun, paceLimits)
        if (p.mode !== paceMode) {
          paceMode = p.mode
          if (p.mode !== 'normal' && !paceLogged.has(p.mode)) {
            paceLogged.add(p.mode)
            log.log('info', 'auto-pacing-on', { count: fetched, message: p.mode })
          }
          if (lastProgress) onProgress(lastProgress)
        }
        return fetched === 0 && p.mode === 'normal' ? 0 : pauseMs(p.seconds)
      },
      onRequest: () => setQuota(spend(quota, Date.now())),
      onProgress,
      stats,
    })
    s.job = finished
    // Before deliver, so the line is also in the export's own log.
    log.log('info', 'run-summary', runSummary('finished', { startedMs: runStarted, endedMs: Date.now(), job: finished, stats, waits: runWaits }))
    await deliver(finished, false, startedIso)
  } catch (e) {
    clearWait()
    const aborted = e instanceof ExportError && e.code === 'aborted'
    s.job = await store.getJob(job.fingerprint)
    log.log(
      aborted ? 'info' : 'warn',
      'run-summary',
      runSummary(aborted ? 'paused' : 'stopped', {
        startedMs: runStarted,
        endedMs: Date.now(),
        job: s.job ?? job,
        stats,
        waits: runWaits,
        errorName: e instanceof ExportError ? e.code : 'internal',
      }),
    )
    setStatus(aborted ? pausedStatus(jobCounts(s.job ?? job)) : `Stopped: ${errorMessage(e)}`, !aborted)
  } finally {
    clearWait()
    s.running = null
    setRunning(false)
    void refreshCacheIndex()
  }
}

async function deliver(job: Job, partial: boolean, sinceIso: string): Promise<void> {
  const report = partial && s.running ? setNote : setStatus
  report('Building the export…')
  const exportedAt = new Date()
  const perChat = perChatFormats(job.options.formats)
  const single = !partial && s.settings.singleFile && job.items.length === 1 && perChat.length === 1 && job.options.formats.length === 1
  const collected: ExportFile[] = []
  const zip = single ? null : new ZipWriter()
  const result = await buildExport(job, store, { exportedAt, version: VERSION, logJsonl: log.since(sinceIso) }, (f) => {
    if (zip) zip.add(f.path, f.data, exportedAt, f.store === true)
    else collected.push(f)
  })
  let saved: string
  const chatFile = collected.find((f) => f.path.endsWith('.html') || f.path.endsWith('.md'))
  // A plain file only when nothing else belongs to it (downloaded images/files need the zip).
  if (!zip && chatFile && typeof chatFile.data === 'string' && result.counts.failed === 0 && !collected.some((f) => f.binary)) {
    const wantedName = chatFile.path.split('/').pop() ?? 'chat'
    saved = await downloadText(chatFile.data, wantedName, chatFile.path.endsWith('.html') ? 'text/html' : 'text/markdown')
    if (saved !== wantedName) log.log('warn', 'download-name-overridden')
  } else {
    const writer = zip ?? new ZipWriter()
    if (!zip) for (const f of collected) writer.add(f.path, f.data, exportedAt, f.store === true)
    const chunks = await writer.finish()
    const wantedName = `${result.root}.zip`
    saved = await downloadBlob(new Blob(chunks as BlobPart[], { type: 'application/zip' }), wantedName)
    if (saved !== wantedName) log.log('warn', 'download-name-overridden')
  }
  const { ok, partial: part, failed } = result.counts
  log.log('info', partial ? 'export-partial-saved' : 'export-saved', { count: ok + part })
  if (!partial) {
    if (failed === 0) {
      await store.deleteJob(job.fingerprint)
      s.job = null
    }
    if (s.settings.clearCacheAfterExport) await store.clearConversations()
  }
  report(
    `${partial ? 'Saved what is done so far' : 'Done'}: ${ok + part} chat${ok + part === 1 ? '' : 's'} saved${failed ? `, ${failed} ${partial ? 'not included yet' : 'failed (see below)'}` : ''}.\nFile: ${saved} (in your Downloads folder).`,
    false,
  )
  renderResume()
}

async function startNew(): Promise<void> {
  if (!s.api || !s.fingerprint) return
  if (s.job) {
    setStatus('Finish, download or discard the existing export first.', true)
    return
  }
  const items = [...s.selectedChats.values()].filter((c) => !(c.projectId && s.selectedProjects.has(c.projectId)))
  const job = newJob({
    fingerprint: s.fingerprint,
    accountLabel: accountLabel(),
    options: jobOptions(s.settings),
    projects: s.projects,
    pendingProjects: [...s.selectedProjects],
    items,
    now: new Date(),
  })
  await store.putJob(job)
  await run(job)
}

// ---------- events ----------
el('picker').addEventListener('change', (ev) => {
  const t = ev.target as HTMLInputElement
  if (t.dataset.chat) {
    const c = s.known.get(t.dataset.chat)
    if (!c) return
    if (t.checked) s.selectedChats.set(c.id, c)
    else s.selectedChats.delete(c.id)
    renderSelection()
  } else if (t.dataset.project) {
    const id = t.dataset.project
    if (t.checked) {
      s.selectedProjects.add(id)
      for (const [k, c] of s.selectedChats) if (c.projectId === id) s.selectedChats.delete(k)
    } else s.selectedProjects.delete(id)
    renderTree()
    renderSelection()
    if (t.checked) void countSelectedProjects()
  }
})

el('picker').addEventListener('click', (ev) => {
  const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-expand]')
  const id = b?.dataset.expand
  if (!id) return
  if (s.expanded.has(id)) s.expanded.delete(id)
  else {
    s.expanded.add(id)
    void loadProject(id)
  }
  renderTree()
})

el<HTMLInputElement>('search').addEventListener('input', (ev) => {
  s.filter = (ev.target as HTMLInputElement).value.trim().toLowerCase()
  renderTree()
})

el('current-btn').addEventListener('click', async () => {
  if (!s.bridge) return
  try {
    const hi = await s.bridge.hello()
    const id = hi.ok ? hi.currentChatId : null
    if (!id) {
      setStatus('Open a chat in the ChatGPT tab first.', true)
      return
    }
    const ref = s.known.get(id) ?? { id, title: 'Current chat', projectId: null, updateTime: null }
    s.known.set(id, ref)
    s.selectedChats.set(id, ref)
    setStatus(`Selected: ${ref.title}`)
    renderTree()
    renderSelection()
  } catch (e) {
    setStatus(errorMessage(e), true)
  }
})

el('clear-btn').addEventListener('click', () => {
  s.selectedChats.clear()
  s.selectedProjects.clear()
  renderTree()
  renderSelection()
})

el('refresh-btn').addEventListener('click', () => void refreshLists())

el('projects-all-btn').addEventListener('click', () => {
  if (s.running) return
  const ids = new Set(shownProjects().map((p) => p.id))
  const clear = allProjectsSelected()
  for (const id of ids) {
    if (clear) s.selectedProjects.delete(id)
    else s.selectedProjects.add(id)
  }
  // A selected project already includes all its chats; Clear removes single chats in them too.
  for (const [k, c] of s.selectedChats) if (c.projectId && ids.has(c.projectId)) s.selectedChats.delete(k)
  renderTree()
  renderSelection()
  if (!clear) void countSelectedProjects()
})

el('chats-all-btn').addEventListener('click', async () => {
  if (s.running || selectingAllChats) return
  if (allChatsSelected()) {
    for (const c of shownChats()) s.selectedChats.delete(c.id)
  } else {
    if (s.chatsMore) {
      selectingAllChats = true
      renderGroupButtons()
      setStatus('Loading the whole chat list to select every chat…')
      try {
        await loadChats(true)
      } finally {
        selectingAllChats = false
      }
      if (!s.chatsMore) setStatus('')
    }
    for (const c of shownChats()) s.selectedChats.set(c.id, c)
    if (s.chatsMore) setStatus(`Selected the ${shownChats().length} chats loaded so far; the rest of the list could not be loaded. Click "Select all" again to retry.`, true)
  }
  renderTree()
  renderSelection()
})

el('more-btn').addEventListener('click', () => void loadChats(false))
el('all-btn').addEventListener('click', () => void loadChats(true))
el('connect-btn').addEventListener('click', () => void connect())
el('export-btn').addEventListener('click', () => void startNew())
el('pause-btn').addEventListener('click', () => {
  if (!s.running) return
  clearWait()
  s.running.abort()
  setStatus(PAUSING)
})

el('resume-btn').addEventListener('click', async () => {
  if (s.fingerprint) {
    const job = await store.getJob(s.fingerprint)
    if (job) await run(job)
  }
})

el('retry-btn').addEventListener('click', async () => {
  if (!s.fingerprint) return
  const job = await store.getJob(s.fingerprint)
  if (!job) return
  resetFailed(job)
  await store.putJob(job)
  await run(job)
})

el('partial-btn').addEventListener('click', async () => {
  if (!s.fingerprint || delivering) return
  const job = await store.getJob(s.fingerprint)
  if (!job) return
  delivering = true
  renderResume()
  try {
    await deliver(job, true, job.createdAt)
  } catch (e) {
    ;(s.running ? setNote : setStatus)(`Could not build the download. ${errorMessage(e)}`, true)
  } finally {
    delivering = false
    renderResume()
  }
})

let discardArmed: ReturnType<typeof setTimeout> | null = null
el('discard-btn').addEventListener('click', async () => {
  const btn = el<HTMLButtonElement>('discard-btn')
  if (!discardArmed) {
    btn.textContent = 'Click again to discard'
    discardArmed = setTimeout(() => {
      discardArmed = null
      btn.textContent = 'Discard'
    }, 4000)
    return
  }
  clearTimeout(discardArmed)
  discardArmed = null
  btn.textContent = 'Discard'
  if (s.fingerprint) await store.deleteJob(s.fingerprint)
  s.job = null
  el('failed').replaceChildren()
  setNote('')
  setStatus('Export discarded. Downloaded chats stay in the cache until you clear it.')
  log.log('info', 'export-discarded')
  renderResume()
})

el<HTMLInputElement>('account-label').addEventListener('change', async (ev) => {
  if (!s.fingerprint || s.fingerprint === UNKNOWN_ACCOUNT) return
  const label = cleanLabel((ev.target as HTMLInputElement).value)
  if (label) s.settings.labels[s.fingerprint] = label
  else delete s.settings.labels[s.fingerprint]
  await saveSettings(s.settings)
  renderAccount()
})

// Options
const FORMAT_BOXES = [
  ['opt-html', 'html'],
  ['opt-md', 'md'],
  ['opt-openwebui', 'openwebui'],
  ['opt-raw', 'raw'],
] as const
const BOOL_BOXES = [
  ['opt-reasoning', 'includeReasoning'],
  ['opt-tools', 'includeToolSteps'],
  ['opt-tracking', 'stripTracking'],
  ['opt-ascii', 'asciiOnly'],
  ['opt-single', 'singleFile'],
  ['opt-clear-cache', 'clearCacheAfterExport'],
  ['opt-images', 'downloadImages'],
  ['opt-files', 'downloadFiles'],
] as const

for (const [id, fmt] of FORMAT_BOXES) {
  const box = el<HTMLInputElement>(id)
  box.checked = s.settings.formats.includes(fmt)
  box.addEventListener('change', async () => {
    s.settings.formats = FORMAT_BOXES.filter(([i]) => el<HTMLInputElement>(i).checked).map(([, f]) => f)
    await saveSettings(s.settings)
    renderSelection()
  })
}
for (const [id, key] of BOOL_BOXES) {
  const box = el<HTMLInputElement>(id)
  box.checked = s.settings[key]
  box.addEventListener('change', async () => {
    s.settings[key] = box.checked
    await saveSettings(s.settings)
  })
}

// Pause between chats: saved on Apply and read live by a running export.
const delayInput = el<HTMLInputElement>('opt-delay')
function renderDelay(): void {
  delayInput.value = String(s.settings.delaySeconds)
  el('delay-info').textContent =
    `Now: ${s.settings.delaySeconds} s before each chat (plus up to 0.6 s random). ` +
    `ChatGPT allows about ${QUOTA_MAX} chats quickly, then about 1 per minute. The extension keeps an estimate of what is left for each account: ` +
    `when it runs low, it waits until one chat has refilled (at most ${paceLimits.slowSeconds} s); if ChatGPT still asks to slow down, it waits ` +
    `${paceLimits.afterRateLimitSeconds} s before each chat for the rest of that run. A higher setting here always wins.`
}
async function applyDelay(): Promise<void> {
  const n = Number(delayInput.value)
  if (delayInput.value.trim() === '' || !Number.isFinite(n)) {
    renderDelay()
    return
  }
  s.settings.delaySeconds = clampDelay(n)
  await saveSettings(s.settings)
  renderDelay()
  const text = `Pause between chats: ${s.settings.delaySeconds} s${s.running ? ', from the next chat on' : ''}.`
  if (s.running) setNote(text)
  else setStatus(text)
  log.log('info', 'delay-applied', { count: s.settings.delaySeconds })
  renderSelection()
}
renderDelay()
el('delay-apply-btn').addEventListener('click', () => void applyDelay())
delayInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') {
    ev.preventDefault()
    void applyDelay()
  }
})

// Tools
const today = (): string => new Date().toISOString().slice(0, 10)

el('projects-json-btn').addEventListener('click', async () => {
  if (!s.api) return
  try {
    const projects = await s.api.listProjects()
    const label = accountLabel()
    const doc = {
      schemaVersion: EXPORT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      accountFingerprint: s.fingerprint === UNKNOWN_ACCOUNT ? null : s.fingerprint,
      ...(label ? { accountLabel: label } : {}),
      projects: projects.map((p) => ({ id: p.id, name: p.name })),
    }
    await downloadText(JSON.stringify(doc, null, 2) + '\n', `chatgpt-projects-${today()}.json`)
    setStatus(`Saved the list of ${projects.length} project${projects.length === 1 ? '' : 's'}.`)
    log.log('info', 'projects-exported', { count: projects.length })
  } catch (e) {
    setStatus(errorMessage(e), true)
  }
})

el('log-btn').addEventListener('click', () => void downloadText(log.since(''), `chatwharf-log-${today()}.jsonl`, 'application/x-ndjson'))
el('log-clear-btn').addEventListener('click', async () => {
  await log.wipe()
  setStatus('Log cleared.')
})

async function renderCache(): Promise<void> {
  const { conversations, bytes, assets, assetBytes } = await store.stats()
  const mb = (n: number): string => (n / 1024 / 1024).toFixed(1)
  el('cache-info').textContent = `Cache: ${conversations} chat${conversations === 1 ? '' : 's'} (${mb(bytes)} MB), ${assets} file${assets === 1 ? '' : 's'} (${mb(assetBytes)} MB)`
}
el('tools').addEventListener('toggle', () => void renderCache())
el('cache-clear-btn').addEventListener('click', async () => {
  if (s.running) return
  await store.clearConversations()
  await renderCache()
  await refreshCacheIndex()
  setStatus('Cache cleared.')
})

// ---------- start ----------
el('version').textContent = `Version ${VERSION} · export format v${EXPORT_SCHEMA_VERSION}`
await log.load()
paceLimits = await loadPaceLimits()
renderDelay()
renderTree()
renderSelection()
void connect()
