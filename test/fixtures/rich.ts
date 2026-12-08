/**
 * Synthetic conversation (no real data): uploaded image + file, generated image, code-interpreter
 * chart, canvas create/edit/comment, and a voice turn (audio transcription).
 * Shapes follow real exports.
 */
import type { ApiConversation, ApiMessage, ApiNode } from '../../src/core/types'

type Msg = Omit<ApiMessage, 'id'>
const nodes: Record<string, ApiNode> = {}
let last: string | null = null
function add(id: string, message: Msg | null): void {
  nodes[id] = { id, parent: last, children: [], message: message ? { id, ...message } : null }
  if (last) nodes[last]!.children!.push(id)
  last = id
}
const user = (parts: unknown[], t: number, metadata: Msg['metadata'] = {}): Msg => ({ author: { role: 'user' }, create_time: t, content: { content_type: parts.every((p) => typeof p === 'string') ? 'text' : 'multimodal_text', parts }, recipient: 'all', metadata })
const asst = (text: string, t: number, extra: Partial<Msg> = {}): Msg => ({ author: { role: 'assistant' }, create_time: t, content: { content_type: 'text', parts: [text] }, recipient: 'all', channel: 'final', metadata: { model_slug: 'gpt-test' }, ...extra })

export const RICH_IDS = {
  upload: 'file_00000000aaaa1111bbbb2222cccc3333',
  doc: 'file-Doc0000000000000000001',
  gone: 'file_00000000dead0000dead0000dead0000',
  generated: 'file_00000000gen00000000000000000001',
  chart: 'file_00000000c4a7000000000000000c4a7',
  pythonPart: 'file-Py00000000000000000001',
} as const

add('root', null)
add('u1', user([{ content_type: 'image_asset_pointer', asset_pointer: `sediment://${RICH_IDS.upload}`, width: 1, height: 1 }, 'What is in this photo and the report?'], 1_800_000_010, {
  attachments: [
    { id: RICH_IDS.upload, name: 'holiday photo.jpg', mime_type: 'image/jpeg', width: 800, height: 600, source: 'local' },
    { id: RICH_IDS.doc, name: 'report.pdf', mime_type: 'application/pdf', size: 2048, source: 'local' },
    { id: RICH_IDS.gone, name: 'old notes.docx', mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 999, source: 'local' },
  ],
}))
add('a1', asst('A beach. The report covers sales.', 1_800_000_011))
add('u2', user(['Draw it as a painting'], 1_800_000_020))
add('a2-call', { author: { role: 'assistant' }, create_time: 1_800_000_021, content: { content_type: 'code', text: '{"prompt":"beach painting"}' }, recipient: 'x7k.q2', channel: 'commentary', metadata: {} })
add('a2-img', {
  author: { role: 'tool', name: 'x7k.q2' },
  create_time: 1_800_000_022,
  content: { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: `sediment://${RICH_IDS.generated}`, width: 1024, height: 1024, metadata: { generation: { gen_id: 'g1' } } }] },
  recipient: 'all',
  channel: 'commentary',
  metadata: { image_gen_title: 'Beach painting' },
})
add('u3', user(['Plot the sales'], 1_800_000_030))
add('a3-code', { author: { role: 'assistant' }, create_time: 1_800_000_031, content: { content_type: 'code', text: 'plt.plot(sales)' }, recipient: 'python', channel: 'commentary', metadata: {} })
add('a3-out', {
  author: { role: 'tool', name: 'python' },
  create_time: 1_800_000_032,
  content: { content_type: 'execution_output', text: '<<ImageDisplayed>>' },
  recipient: 'all',
  channel: 'commentary',
  metadata: { aggregate_result: { messages: [{ message_type: 'stream', text: 'ok' }, { message_type: 'image', image_url: `file-service://${RICH_IDS.chart}`, width: 989, height: 440 }] } },
})
add('a3-part', {
  author: { role: 'tool', name: 'python' },
  create_time: 1_800_000_033,
  content: { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: `file-service://${RICH_IDS.pythonPart}`, width: 600, height: 400 }] },
  recipient: 'all',
  channel: 'commentary',
  metadata: {},
})
add('a3', asst('Sales went up.', 1_800_000_034))
add('u4', user(['Write a plan in canvas'], 1_800_000_040))
add('a4-create', {
  author: { role: 'assistant' },
  create_time: 1_800_000_041,
  content: { content_type: 'code', text: JSON.stringify({ name: 'Trip plan', type: 'document', content: '# Trip plan\n\n- Day 1: beach\n- Day 2: <b>museum</b>' }) },
  recipient: 'canmore.create_textdoc',
  channel: 'commentary',
  metadata: {},
})
add('a4-result', {
  author: { role: 'tool', name: 'canmore.create_textdoc' },
  create_time: 1_800_000_042,
  content: { content_type: 'text', parts: ["Successfully created text document 'Trip plan' which will be referenced in all future messages with the unique identifier textdoc_id: 'abc'"] },
  recipient: 'all',
  metadata: { canvas: { textdoc_id: 'abc', textdoc_type: 'document', version: 1, title: 'Trip plan' } },
})
add('a4', asst('I put the plan in a canvas.', 1_800_000_043))
add('u5', user(['Add a day 3'], 1_800_000_050))
add('a5-update', {
  author: { role: 'assistant' },
  create_time: 1_800_000_051,
  content: { content_type: 'code', text: JSON.stringify({ updates: [{ pattern: '- Day 2: <b>museum</b>', multiple: false, replacement: '- Day 2: <b>museum</b>\n- Day 3: hike ($20)' }] }) },
  recipient: 'canmore.update_textdoc',
  channel: 'commentary',
  metadata: {},
})
add('a5-comment', {
  author: { role: 'assistant' },
  create_time: 1_800_000_052,
  content: { content_type: 'code', text: JSON.stringify({ comments: [{ pattern: 'hike', comment: 'Bring water' }] }) },
  recipient: 'canmore.comment_textdoc',
  channel: 'commentary',
  metadata: {},
})
add('a5', asst('Added day 3.', 1_800_000_053))
add('u6', {
  author: { role: 'user' },
  create_time: 1_800_000_060,
  content: { content_type: 'multimodal_text', parts: [{ content_type: 'audio_transcription', text: 'Thanks, that sounds great', direction: 'in' }, { content_type: 'audio_asset_pointer', asset_pointer: 'sediment://file_00000000a0d10000000000000000a0d1' }] },
  recipient: 'all',
  metadata: {},
})
add('a6', {
  author: { role: 'assistant' },
  create_time: 1_800_000_061,
  content: { content_type: 'multimodal_text', parts: [{ content_type: 'audio_transcription', text: 'You are welcome!', direction: 'out' }, { content_type: 'audio_asset_pointer', asset_pointer: 'sediment://file_00000000a0d20000000000000000a0d2' }] },
  recipient: 'all',
  channel: 'final',
  metadata: { model_slug: 'gpt-test' },
})

export const RICH: ApiConversation = {
  conversation_id: '00000000-0000-4000-8000-0000000000aa',
  title: 'Rich content: images, chart, canvas, voice',
  create_time: 1_800_000_000,
  update_time: 1_800_000_061,
  current_node: last,
  gizmo_id: null,
  default_model_slug: 'gpt-test',
  mapping: nodes,
}
