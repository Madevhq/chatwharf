/** manifest.json v1: the contract the companion Open WebUI importer reads. */
import type { AssetLookup } from './assets'
import type { Conversation } from './model'
import { EXPORT_SCHEMA_VERSION, GENERATOR_NAME } from './schema'
import { toIso } from './time'

export type ExportFormat = 'html' | 'md' | 'openwebui' | 'raw'

export interface ManifestAsset {
  id: string | null
  kind: 'image' | 'file'
  name: string | null
  status: 'ok' | 'absent' | 'skipped'
  /** Path inside the export root (`<dir>/assets/<name>`); null when missing, skipped or only embedded in the HTML. */
  path: string | null
  reason: string | null
  /** Downloaded files only (optional). */
  mimeType?: string | null
  bytes?: number
}

export interface ManifestConversation {
  id: string
  title: string
  projectId: string | null
  createdAt: string | null
  updatedAt: string | null
  models: string[]
  files: Partial<Record<'html' | 'md' | 'raw', string>>
  assets: ManifestAsset[]
  status: 'ok' | 'partial' | 'failed'
  error: string | null
}

export interface ManifestProject {
  id: string
  name: string
  parentId: string | null
  dir: string
}

export interface ExportManifest {
  schemaVersion: number
  generator: { name: string; version: string }
  exportedAt: string
  source: { service: 'chatgpt'; origin: string; accountFingerprint: string | null; accountLabel?: string }
  options: { formats: ExportFormat[]; includeReasoning: boolean; includeToolSteps: boolean; stripTracking: boolean; downloadImages?: boolean; downloadFiles?: boolean }
  projects: ManifestProject[]
  conversations: ManifestConversation[]
}

/**
 * Files referenced by a conversation, once per file id. Without a lookup (plain conversion, no download)
 * everything is `skipped`; with one, each file is `ok` (with its path), `absent` (with a reason) or `skipped`.
 */
export function assetsOf(c: Conversation, assets?: AssetLookup): ManifestAsset[] {
  const seen = new Set<string>()
  return c.messages.flatMap((m) =>
    m.blocks.flatMap((b): ManifestAsset[] => {
      if (b.type !== 'image' && b.type !== 'attachment') return []
      if (b.fileId) {
        if (seen.has(b.fileId)) return []
        seen.add(b.fileId)
      }
      const base = { id: b.fileId, kind: b.type === 'image' ? ('image' as const) : ('file' as const), name: b.type === 'image' ? (b.name ?? b.title) : b.name }
      const v = assets ? assets(b.fileId) : null
      if (!v) return [{ ...base, status: 'skipped', path: null, reason: 'not-downloaded' }]
      if (v.status === 'ok') return [{ ...base, status: 'ok', path: v.exportPath, reason: v.exportPath ? null : 'embedded-in-html', mimeType: v.mimeType, bytes: v.bytes }]
      return [{ ...base, status: v.status, path: null, reason: v.reason }]
    }),
  )
}

export function manifestEntry(
  c: Conversation,
  files: ManifestConversation['files'],
  status: ManifestConversation['status'] = 'ok',
  error: string | null = null,
  assets?: AssetLookup,
): ManifestConversation {
  return {
    id: c.id,
    title: c.title,
    projectId: c.projectId,
    createdAt: toIso(c.createdAt),
    updatedAt: toIso(c.updatedAt),
    models: c.models,
    files,
    assets: assetsOf(c, assets),
    status,
    error,
  }
}

export function buildManifest(input: {
  version: string
  exportedAt: string
  accountFingerprint: string | null
  accountLabel?: string | null
  options: ExportManifest['options']
  projects: ManifestProject[]
  conversations: ManifestConversation[]
}): ExportManifest {
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    generator: { name: GENERATOR_NAME, version: input.version },
    exportedAt: input.exportedAt,
    source: {
      service: 'chatgpt',
      origin: 'https://chatgpt.com',
      accountFingerprint: input.accountFingerprint,
      ...(input.accountLabel ? { accountLabel: input.accountLabel } : {}),
    },
    options: input.options,
    projects: input.projects,
    conversations: input.conversations,
  }
}
