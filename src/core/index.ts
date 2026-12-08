/** Converter core public API: pure TypeScript, no browser APIs (runs in the side panel and in Node tests). */
import { renderHtml } from './html'
import { renderMarkdown } from './markdown'
import type { NormalizeOptions } from './model'
import { normalizeConversation } from './normalize'
import { toOpenWebUI } from './openwebui'
import { renderRaw } from './raw'
import type { RenderContext } from './render-common'
import type { ApiConversation } from './types'

export * from './account'
export * from './filename'
export * from './logger'
export * from './manifest'
export * from './model'
export { activePath, normalizeConversation } from './normalize'
export { renderOpenWebUIFile, toOpenWebUI } from './openwebui'
export { renderHtml } from './html'
export { renderMarkdown } from './markdown'
export { renderRaw } from './raw'
export type { RenderContext } from './render-common'
export type { ApiConversation } from './types'

/** Convert one raw conversation into every format. */
export function convertConversation(raw: ApiConversation, options: NormalizeOptions & RenderContext = {}) {
  const { conversation, warnings } = normalizeConversation(raw, options)
  return {
    conversation,
    warnings,
    html: renderHtml(conversation, options),
    markdown: renderMarkdown(conversation, options),
    openwebui: toOpenWebUI(conversation, options),
    raw: renderRaw(raw),
  }
}
