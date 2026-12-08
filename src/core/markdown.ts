/** Markdown renderer: front matter + one section per message. */
import type { Conversation } from './model'
import { formatWhen, mdSafe, messageMarkdown, roleLabel, sourceUrl, type RenderContext } from './render-common'
import { toIso } from './time'

const yaml = (v: string | null | undefined): string => (v === null || v === undefined ? 'null' : JSON.stringify(v))

export function renderMarkdown(c: Conversation, ctx: RenderContext = {}): string {
  const front = [
    '---',
    `title: ${yaml(c.title)}`,
    `conversation_id: ${yaml(c.id)}`,
    `project_id: ${yaml(c.projectId)}`,
    `project_name: ${yaml(c.projectName)}`,
    `account_fingerprint: ${yaml(ctx.accountFingerprint ?? null)}`,
    ...(ctx.accountLabel ? [`account_label: ${yaml(ctx.accountLabel)}`] : []),
    `created: ${yaml(toIso(c.createdAt))}`,
    `updated: ${yaml(toIso(c.updatedAt))}`,
    `models: [${c.models.map(yaml).join(', ')}]`,
    `source_url: ${yaml(sourceUrl(c))}`,
    ...(ctx.exportedAt ? [`exported_at: ${yaml(ctx.exportedAt)}`] : []),
    '---',
  ]
  const body = c.messages.map((m) => {
    const when = formatWhen(m.createdAt)
    return `## ${mdSafe(roleLabel(m))}${when ? ` · ${when}` : ''}\n\n${messageMarkdown(m, ctx.assets, 'md')}`
  })
  // The title is chat text too (a title like "<img onerror=…>" must stay text in Markdown viewers).
  return `${front.join('\n')}\n\n# ${mdSafe(c.title.replace(/\s+/g, ' '))}\n\n${body.join('\n\n---\n\n')}\n`
}
