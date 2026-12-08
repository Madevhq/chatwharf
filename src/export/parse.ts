/** Parsers for the list endpoints. Defensive: the API is undocumented. */
import { toEpochSeconds } from '../core/time'
import { isConversationId } from '../shared/api-paths'
import type { ChatRef, ProjectRef } from './types'

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null)

export function parseChatItem(value: unknown): ChatRef | null {
  const o = obj(value)
  const id = typeof o?.id === 'string' ? o.id : ''
  if (!o || !isConversationId(id)) return null
  const gizmo = typeof o.gizmo_id === 'string' && o.gizmo_id.startsWith('g-p-') ? o.gizmo_id : null
  return { id, title: typeof o.title === 'string' ? o.title : '', projectId: gizmo, updateTime: toEpochSeconds(o.update_time) }
}

export interface ListPage {
  items: ChatRef[]
  /** Number of raw items on the page (before filtering), to detect the last page. */
  rawCount: number
  cursor: string | null
}

export function parseListPage(data: unknown): ListPage {
  const o = obj(data)
  const raw = Array.isArray(o?.items) ? (o.items as unknown[]) : []
  const cursor = typeof o?.cursor === 'string' && o.cursor !== '' ? o.cursor : typeof o?.cursor === 'number' ? String(o.cursor) : null
  return { items: raw.map(parseChatItem).filter((c): c is ChatRef => c !== null), rawCount: raw.length, cursor }
}

export interface ProjectPage {
  projects: ProjectRef[]
  rawCount: number
  cursor: string | null
}

export function parseProjectPage(data: unknown): ProjectPage {
  const o = obj(data)
  const raw = Array.isArray(o?.items) ? (o.items as unknown[]) : []
  const projects: ProjectRef[] = []
  for (const item of raw) {
    const g = obj(obj(obj(item)?.gizmo)?.gizmo)
    const id = typeof g?.id === 'string' ? g.id : ''
    if (!/^g-p-[A-Za-z0-9]{1,64}$/.test(id)) continue
    const name = obj(g?.display)?.name
    projects.push({ id, name: typeof name === 'string' ? name : '' })
  }
  const cursor = typeof o?.cursor === 'string' && o.cursor !== '' ? o.cursor : typeof o?.cursor === 'number' ? String(o.cursor) : null
  return { projects, rawCount: raw.length, cursor }
}
