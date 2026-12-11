/**
 * Builds the export files from the cache: one folder per project, `_No project`,
 * `raw/`, `openwebui-import.json`, `manifest.json`, `export-log.jsonl`, `errors.txt`.
 * Downloaded images and files go to `<folder>/assets/`; HTML files also embed images, so each
 * HTML file works on its own (an image only embedded in HTML is not duplicated unless Markdown or the
 * Open WebUI file is exported too: the importer uploads files from assets/).
 * Works on partial jobs too ("Download what's done so far"): chats not fetched yet are listed as failed.
 */
import { assetFileName, assetRefs, type AssetView, isCompressedFile, isEmbeddable, MAX_EMBED_BYTES, reasonText, toBase64 } from '../core/assets'
import { cleanName, fitName, MAX_DIR_UNITS, NameAllocator } from '../core/filename'
import { renderHtml } from '../core/html'
import { buildManifest, manifestEntry, type ExportManifest, type ManifestConversation, type ManifestProject } from '../core/manifest'
import { renderMarkdown } from '../core/markdown'
import type { Conversation } from '../core/model'
import { normalizeConversation } from '../core/normalize'
import { renderOpenWebUIFile, toOpenWebUI, type OpenWebUIChatEntry } from '../core/openwebui'
import { renderRaw } from '../core/raw'
import type { RenderContext } from '../core/render-common'
import type { ExportStore } from './store'
import { UNKNOWN_ACCOUNT, type ChatRef, type Job } from './types'

export const NO_PROJECT_DIR = '_No project'

export interface ExportFile {
  /** Path inside the zip, including the root folder. */
  path: string
  data: string | Uint8Array
  /** A downloaded image or file (not a chat file). */
  binary?: boolean
  /** Already compressed: store it in the zip without deflate. */
  store?: boolean
}

export interface BuildOptions {
  exportedAt: Date
  version: string
  logJsonl: string
}

export interface BuildResult {
  root: string
  manifest: ExportManifest
  counts: { ok: number; partial: number; failed: number }
}

const pad = (n: number): string => String(n).padStart(2, '0')

export const exportRootName = (d: Date): string =>
  `chatgpt-export-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`

/** Project folder names, unique per export and within MAX_DIR_UNITS (suffix included). Exported for tests. */
export class DirAllocator {
  private readonly used = new Set<string>(['raw', NO_PROJECT_DIR.toLowerCase()])
  private readonly byProject = new Map<string, string>()

  dirFor(projectId: string, name: string | null, asciiOnly: boolean): string {
    const known = this.byProject.get(projectId)
    if (known) return known
    const short = projectId.replace(/^g-p-/, '').slice(0, 6)
    const base = cleanName(name ?? '', { asciiOnly, maxUnits: MAX_DIR_UNITS }) || `Project ${short}`
    let dir = this.used.has(base.toLowerCase()) ? fitName(base, ` (${short})`, MAX_DIR_UNITS) : base
    for (let n = 2; this.used.has(dir.toLowerCase()); n++) dir = fitName(base, ` (${short}) ${n}`, MAX_DIR_UNITS)
    this.used.add(dir.toLowerCase())
    this.byProject.set(projectId, dir)
    return dir
  }
}

const stub = (item: ChatRef, projectName: string | null): Conversation => ({
  id: item.id,
  title: item.title || 'Untitled',
  createdAt: null,
  updatedAt: item.updateTime,
  projectId: item.projectId,
  projectName,
  models: [],
  messages: [],
})

export async function buildExport(job: Job, store: ExportStore, opts: BuildOptions, emit: (f: ExportFile) => void | Promise<void>): Promise<BuildResult> {
  const root = exportRootName(opts.exportedAt)
  const exportedAt = opts.exportedAt.toISOString()
  const ctx: RenderContext = {
    accountFingerprint: job.fingerprint === UNKNOWN_ACCOUNT ? null : job.fingerprint,
    accountLabel: job.accountLabel,
    exportedAt,
  }
  const names = new Map(job.projects.map((p) => [p.id, p.name]))
  const dirs = new DirAllocator()
  const files = new NameAllocator()
  const projects = new Map<string, ManifestProject>()
  const entries: ManifestConversation[] = []
  const openwebui: OpenWebUIChatEntry[] = []
  const problems: string[] = []
  const counts = { ok: 0, partial: 0, failed: 0 }
  const formats = new Set(job.options.formats)
  const put = async (rel: string, data: string): Promise<void> => {
    await emit({ path: `${root}/${rel}`, data })
  }
  const wantImages = job.options.downloadImages === true
  const wantFiles = job.options.downloadFiles === true
  const assetNames = new Map<string, string>() // `${dir}|${fileId}` -> file name in <dir>/assets/
  const usedAssetNames = new Set<string>() // lower-case `${dir}/${name}`
  const written = new Set<string>()

  /** Views of every file of one chat; writes downloaded files into `<dir>/assets/` (once per folder). */
  const resolveAssets = async (c: Conversation, dir: string): Promise<{ views: Map<string, AssetView>; missing: string[] }> => {
    const views = new Map<string, AssetView>()
    const missing: string[] = []
    for (const ref of assetRefs(c)) {
      if (!(ref.kind === 'image' ? wantImages : wantFiles)) {
        views.set(ref.fileId, { status: 'skipped', reason: 'option-off' })
        continue
      }
      const a = await store.getAsset(job.fingerprint, ref.fileId)
      if (!a || a.status !== 'ok' || !a.data) {
        const reason = a?.status === 'absent' ? (a.reason ?? 'unavailable') : 'not-downloaded'
        views.set(ref.fileId, { status: 'absent', reason })
        missing.push(reason)
        continue
      }
      const mime = (a.mimeType ?? '').split(';')[0]!.trim().toLowerCase() || null
      const embed = formats.has('html') && ref.kind === 'image' && isEmbeddable(mime) && a.data.length <= MAX_EMBED_BYTES
      const writeFile = ref.kind === 'file' || formats.has('md') || formats.has('openwebui') || !embed
      let rel: string | null = null
      if (writeFile) {
        const key = `${dir}|${ref.fileId}`
        let name = assetNames.get(key)
        if (!name) {
          const wanted = assetFileName({ ...ref, name: ref.name ?? a.name }, mime, job.options.asciiOnly)
          name = wanted
          for (let n = 2; usedAssetNames.has(`${dir}/${name}`.toLowerCase()); n++) name = wanted.replace(/(\.[a-z0-9]+)$/, ` ${n}$1`)
          usedAssetNames.add(`${dir}/${name}`.toLowerCase())
          assetNames.set(key, name)
        }
        rel = `assets/${name}`
        const full = `${dir}/${rel}`
        if (!written.has(full)) {
          written.add(full)
          await emit({ path: `${root}/${full}`, data: a.data, binary: true, store: isCompressedFile(mime, name) })
        }
      }
      views.set(ref.fileId, {
        status: 'ok',
        path: rel,
        exportPath: rel ? `${dir}/${rel}` : null,
        mimeType: mime,
        bytes: a.data.length,
        ...(embed ? { dataUri: `data:${mime};base64,${toBase64(a.data)}` } : {}),
      })
    }
    return { views, missing }
  }
  const projectName = (id: string | null): string | null => (id ? (names.get(id) ?? null) : null)
  const addProject = (id: string, dir: string): void => {
    if (!projects.has(id)) projects.set(id, { id, name: projectName(id) ?? '', parentId: null, dir })
  }

  for (const item of job.items) {
    const state = job.state[item.id]
    const cached = state?.status === 'done' ? await store.getConversation(job.fingerprint, item.id) : null
    if (!cached) {
      const reason = state?.status === 'failed' ? (state.error ?? 'failed') : 'not fetched yet (export incomplete)'
      entries.push(manifestEntry(stub(item, projectName(item.projectId)), {}, 'failed', reason))
      problems.push(`FAILED   ${item.title || 'Untitled'} (${item.id}): ${reason}`)
      counts.failed++
      continue
    }
    try {
      const raw = cached.raw
      const gizmo = typeof raw.gizmo_id === 'string' && raw.gizmo_id.startsWith('g-p-') ? raw.gizmo_id : null
      const { conversation: c, warnings } = normalizeConversation(raw, {
        includeReasoning: job.options.includeReasoning,
        includeToolSteps: job.options.includeToolSteps,
        stripTracking: job.options.stripTracking,
        projectName: projectName(gizmo),
      })
      if (!c.id) c.id = item.id
      const dir = c.projectId ? dirs.dirFor(c.projectId, projectName(c.projectId), job.options.asciiOnly) : NO_PROJECT_DIR
      if (c.projectId) addProject(c.projectId, dir)
      const base = files.allocate(dir, c.title, 'chat', { id: c.id, createdAt: c.createdAt, asciiOnly: job.options.asciiOnly }).slice(0, -'.chat'.length)
      const { views, missing } = await resolveAssets(c, dir)
      const chatCtx: RenderContext = { ...ctx, assets: (id) => (id ? (views.get(id) ?? null) : null) }
      const paths: ManifestConversation['files'] = {}
      if (formats.has('html')) {
        paths.html = `${dir}/${base}.html`
        await put(paths.html, renderHtml(c, chatCtx))
      }
      if (formats.has('md')) {
        paths.md = `${dir}/${base}.md`
        await put(paths.md, renderMarkdown(c, chatCtx))
      }
      if (formats.has('raw')) {
        paths.raw = `raw/${c.id.replace(/[^A-Za-z0-9-]/g, '_')}.json`
        await put(paths.raw, renderRaw(raw))
      }
      if (formats.has('openwebui')) openwebui.push(toOpenWebUI(c, chatCtx))
      // A missing file makes the chat "partial"; it stays fully importable.
      const notes = [...warnings]
      if (missing.length) notes.push(`${missing.length} file${missing.length === 1 ? '' : 's'} not available (${[...new Set(missing)].map(reasonText).join(', ')})`)
      const status = notes.length ? 'partial' : 'ok'
      entries.push(manifestEntry(c, paths, status, notes.length ? notes.join(', ') : null, chatCtx.assets))
      if (notes.length) problems.push(`PARTIAL  ${c.title} (${c.id}): ${notes.join(', ')}`)
      counts[status]++
    } catch (e) {
      const reason = `could not convert (${e instanceof Error ? e.name : 'error'})`
      entries.push(manifestEntry(stub(item, projectName(item.projectId)), {}, 'failed', reason))
      problems.push(`FAILED   ${item.title || 'Untitled'} (${item.id}): ${reason}`)
      counts.failed++
    }
  }

  if (formats.has('openwebui')) await put('openwebui-import.json', renderOpenWebUIFile(openwebui))
  const manifest = buildManifest({
    version: opts.version,
    exportedAt,
    accountFingerprint: ctx.accountFingerprint ?? null,
    accountLabel: job.accountLabel,
    options: {
      formats: [...job.options.formats],
      includeReasoning: job.options.includeReasoning,
      includeToolSteps: job.options.includeToolSteps,
      stripTracking: job.options.stripTracking,
      downloadImages: wantImages,
      downloadFiles: wantFiles,
    },
    projects: [...projects.values()],
    conversations: entries,
  })
  await put('manifest.json', JSON.stringify(manifest, null, 2) + '\n')
  await put('export-log.jsonl', opts.logJsonl)
  const summary = [
    'Chatwharf: export report',
    `Exported: ${exportedAt}`,
    `Chats: ${job.items.length} (ok ${counts.ok}, partial ${counts.partial}, failed ${counts.failed})`,
    '',
    ...(problems.length ? problems : ['No errors.']),
    '',
  ]
  await put('errors.txt', summary.join('\n'))
  return { root, manifest, counts }
}
