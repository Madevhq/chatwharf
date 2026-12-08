/**
 * Open WebUI native import format. Verified against Open WebUI v0.13.5:
 * meta.chatgpt survives import verbatim, tags are normalized, chat ids are reassigned.
 * `meta.chatgpt.assets` lists the downloaded files per message, so the importer can upload them
 * to Open WebUI and attach them to their messages (the text notes stay as a fallback for a plain UI import).
 */
import { EXPORT_SCHEMA_VERSION } from './schema'
import type { Conversation } from './model'
import { messageMarkdown, type RenderContext } from './render-common'

export interface OpenWebUIMessage {
  id: string
  parentId: string | null
  childrenIds: string[]
  role: 'user' | 'assistant'
  content: string
  timestamp: number
  done: true
  model?: string
  models?: string[]
}

/** One downloaded image or file of the chat, for the importer (path is relative to the export root). */
export interface OpenWebUIAsset {
  messageId: string
  role: 'user' | 'assistant'
  fileId: string
  kind: 'image' | 'file'
  name: string | null
  mimeType: string | null
  bytes: number
  path: string
}

export interface OpenWebUIChatEntry {
  chat: {
    title: string
    models: string[]
    timestamp: number
    history: { currentId: string | null; messages: Record<string, OpenWebUIMessage> }
    messages: OpenWebUIMessage[]
  }
  meta: {
    tags: string[]
    chatgpt: {
      schemaVersion: number
      accountFingerprint: string | null
      conversationId: string
      projectId: string | null
      projectName: string | null
      exportedAt: string | null
      /** Only when files were downloaded. */
      assets?: OpenWebUIAsset[]
    }
  }
  pinned: false
  archived: false
  folder_id: null
  created_at: number | null
  updated_at: number | null
}

export const IMPORT_TAG = 'chatgpt-import'

/** Downloaded files that exist as files in the export, per message (once per message and file). */
export function openWebUIAssets(c: Conversation, ctx: RenderContext = {}): OpenWebUIAsset[] {
  if (!ctx.assets) return []
  const out: OpenWebUIAsset[] = []
  for (const m of c.messages) {
    const seen = new Set<string>()
    for (const b of m.blocks) {
      if ((b.type !== 'image' && b.type !== 'attachment') || !b.fileId || seen.has(b.fileId)) continue
      const v = ctx.assets(b.fileId)
      if (v?.status !== 'ok' || !v.exportPath) continue
      seen.add(b.fileId)
      out.push({
        messageId: m.id,
        role: m.role,
        fileId: b.fileId,
        kind: b.type === 'image' ? 'image' : 'file',
        name: b.type === 'image' ? (b.name ?? b.title) : b.name,
        mimeType: v.mimeType,
        bytes: v.bytes,
        path: v.exportPath,
      })
    }
  }
  return out
}

export function toOpenWebUI(c: Conversation, ctx: RenderContext = {}): OpenWebUIChatEntry {
  const models = c.models.length ? c.models : ['chatgpt']
  const fallbackTime = Math.floor(c.createdAt ?? Date.now() / 1000)
  const list: OpenWebUIMessage[] = c.messages.map((m, i, all) => ({
    id: m.id,
    parentId: i > 0 ? all[i - 1]!.id : null,
    childrenIds: i < all.length - 1 ? [all[i + 1]!.id] : [],
    role: m.role,
    content: messageMarkdown(m, ctx.assets, 'openwebui'),
    timestamp: Math.floor(m.createdAt ?? fallbackTime),
    done: true,
    ...(m.role === 'assistant' ? { model: m.model ?? models[0]! } : { models: [models[0]!] }),
  }))
  const created = c.createdAt === null ? null : Math.floor(c.createdAt)
  const assets = openWebUIAssets(c, ctx)
  // Open WebUI turns spaces into underscores, so "Travel Notes " would become "travel_notes_".
  // The tag uses the trimmed name; the exact name stays in meta.chatgpt.projectName.
  const projectTag = c.projectName?.replace(/\s+/g, ' ').trim()
  return {
    chat: {
      title: c.title,
      models,
      timestamp: Math.round((c.createdAt ?? Date.now() / 1000) * 1000),
      history: { currentId: list.length ? list[list.length - 1]!.id : null, messages: Object.fromEntries(list.map((m) => [m.id, m])) },
      messages: list,
    },
    meta: {
      tags: projectTag ? [projectTag, IMPORT_TAG] : [IMPORT_TAG],
      chatgpt: {
        schemaVersion: EXPORT_SCHEMA_VERSION,
        accountFingerprint: ctx.accountFingerprint ?? null,
        conversationId: c.id,
        projectId: c.projectId,
        projectName: c.projectName,
        exportedAt: ctx.exportedAt ?? null,
        ...(assets.length ? { assets } : {}),
      },
    },
    pinned: false,
    archived: false,
    folder_id: null,
    created_at: created,
    updated_at: c.updatedAt === null ? created : Math.floor(c.updatedAt),
  }
}

/** The single file Open WebUI's *Import Chats* accepts: a JSON array of entries. */
export const renderOpenWebUIFile = (entries: OpenWebUIChatEntry[]): string => JSON.stringify(entries, null, 2) + '\n'
