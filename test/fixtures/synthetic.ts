/**
 * Synthetic ChatGPT conversation covering the API quirks the converter handles.
 * Hand-made, contains no real data, so it is committed and drives the golden-file tests.
 */
import { PUA_END, PUA_SEP, PUA_START } from '../../src/core/pua'
import type { ApiConversation, ApiMessage, ApiNode } from '../../src/core/types'

export const marker = (kind: string, ...fields: string[]): string => PUA_START + kind + fields.map((f) => PUA_SEP + f).join('') + PUA_END

type Msg = Omit<ApiMessage, 'id'>
const nodes: Record<string, ApiNode> = {}
function add(id: string, parent: string | null, message: Msg | null): void {
  nodes[id] = { id, parent, children: [], message: message ? { id, ...message } : null }
  if (parent) nodes[parent]!.children!.push(id)
}
const user = (text: string, t: number, extra: Partial<Msg> = {}): Msg => ({ author: { role: 'user' }, create_time: t, content: { content_type: 'text', parts: [text] }, recipient: 'all', channel: null, ...extra })
const asst = (text: string, t: number, extra: Partial<Msg> = {}): Msg => ({ author: { role: 'assistant' }, create_time: t, content: { content_type: 'text', parts: [text] }, recipient: 'all', channel: 'final', metadata: { model_slug: 'gpt-test' }, ...extra })

add('root', null, null)
add('sys', 'root', { author: { role: 'system' }, content: { content_type: 'text', parts: ['system prompt'] }, metadata: { is_visually_hidden_from_conversation: true } })
add('ctx', 'sys', { author: { role: 'user' }, content: { content_type: 'user_editable_context', parts: [] }, metadata: {} })
// Turn 1: library image upload (1x1) + XSS attempt in user text. Assistant answers EARLIER than the question.
add('u1', 'ctx', {
  author: { role: 'user' },
  create_time: 1_800_000_010,
  content: { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'sediment://file_lib1', width: 1, height: 1 }, 'Describe <script>alert(1)</script> this'] },
  metadata: { attachments: [{ id: 'file_lib1', name: 'photo.png', mime_type: 'image/png', source: 'library' }, { id: 'file_doc1', name: 'notes.pdf', mime_type: 'application/pdf', size: 1234 }] },
})
add('r1', 'u1', { author: { role: 'assistant' }, create_time: 1_800_000_005, content: { content_type: 'reasoning_recap', content: 'Thought for 2 seconds' }, metadata: {} })
add('a1', 'r1', asst('It shows a cat. <img src=x onerror=alert(1)> [click](javascript:alert(1)) ![remote](https://example.com/x.png)', 1_800_000_006))
// Turn 2: edited question → two branches. Old branch (b-old) must NOT be exported.
add('u2-old', 'a1', user('What is the weather in Berlin?', 1_800_000_020))
add('a2-old', 'u2-old', asst('Berlin answer', 1_800_000_021))
add('u2', 'a1', user('What is the weather in Lisbon?', 1_800_000_030))
add('t2-call', 'u2', { author: { role: 'assistant' }, create_time: 1_800_000_031, content: { content_type: 'text', parts: [''] }, recipient: 'web.run', channel: null, metadata: {} })
add('t2-result', 't2-call', {
  author: { role: 'tool', name: 'web.run' },
  create_time: 1_800_000_032,
  content: { content_type: 'text', parts: [''] },
  recipient: 'all',
  metadata: { search_result_groups: [{ entries: [{ url: 'https://weather.example/lisbon?utm_source=chatgpt.com', title: 'Lisbon forecast (search)', attribution: 'weather.example', ref_id: { turn_index: 7, ref_type: 'search', ref_index: 0 } }] }] },
})
add('t2-thoughts', 't2-result', { author: { role: 'assistant' }, create_time: 1_800_000_033, content: { content_type: 'thoughts', thoughts: [{ summary: 'Searched 1 website', content: 'Checked the forecast.' }] }, metadata: {} })
add('t2-progress', 't2-thoughts', asst('Looking up the forecast…', 1_800_000_034, { channel: 'commentary' }))
add('a2', 't2-progress', {
  ...asst('<box>widget markup</box>', 1_800_000_035),
  metadata: {
    model_slug: 'gpt-test-thinking',
    content_references: [{ type: 'sources_footnote', matched_text: ' ', sources: [] }, { type: 'hidden', matched_text: '' }],
    model_dil_v2: {
      fallbackMarkdown:
        `It is sunny in ${marker('entity', '["city","Lisbon"]')} today. ${marker('cite', 'turn7search0', 'turn7view1')}\n\n` +
        `See ${marker('url', 'the forecast page', 'turn7search0')} or ${marker('url', 'the docs', 'https://docs.example/page?utm_source=chatgpt.com')}.` +
        `${marker('image_group', 'x')}`,
      appData: {
        opGenui: {
          componentResults: {
            c1: { componentName: 'Cite', state: { items: [{ ref_id: 'turn7view1', url: 'https://news.example/lisbon?utm_source=chatgpt.com', title: 'Lisbon news', source_name: 'News Example' }] } },
            l1: { componentName: 'Link', state: { refid: 'turn7view1', url: 'https://other.example/', title: 'Link text only' } },
          },
        },
      },
    },
  },
})
// Turn 3: image generation via opaque tool + hidden empty final.
add('u3', 'a2', user('Draw a cat', 1_800_000_040))
add('a3-call', 'u3', { author: { role: 'assistant' }, create_time: 1_800_000_041, content: { content_type: 'code', text: '{"prompt":"cat"}' }, recipient: 'x7k.q2', channel: 'commentary', metadata: {} })
add('a3-img', 'a3-call', {
  author: { role: 'tool', name: 'x7k.q2' },
  create_time: 1_800_000_042,
  content: { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'sediment://file_gen1', width: 1024, height: 768, mime_type: 'image/png', metadata: { generation: { gen_id: 'g1' } } }] },
  recipient: 'all',
  channel: 'commentary',
  metadata: { image_gen_title: 'Sleepy cat' },
})
add('a3-final', 'a3-img', asst('', 1_800_000_043, { metadata: { is_visually_hidden_from_conversation: true } }))
// Turn 4: writing block + code block widget + continuation split.
add('u4', 'a3-final', user('Write a poem', 1_800_000_050))
add('a4', 'u4', {
  ...asst('<WritingBlock id="1">…</WritingBlock>', 1_800_000_051),
  metadata: {
    model_slug: 'gpt-test',
    content_references: [{ type: 'client_defined_widget', data: { widget_type: 'writing_block', id: '1', subject: 'Greetings' } }],
    model_dil_v2: { fallbackMarkdown: 'Here you go:\n\n:::writing{variant="email" id="1"}\nRoses hum,\nservers glow.\n:::\n\nAnd some code:\n\n```python\nprint("hi")\n```' },
  },
})
add('a4-cont', 'a4', asst(' and it contin', 1_800_000_052))
add('a4-cont2', 'a4-cont', asst('ues here.', 1_800_000_053))
// Turn 5: scheduled-task runs are never merged; an unknown content type gets a placeholder.
add('u5', 'a4-cont2', user('Remind me daily', 1_800_000_060))
add('a5-run1', 'u5', asst('Run 1', 1_800_000_061, { metadata: { model_slug: 'gpt-test', automation_id: 'auto-1' } }))
add('a5-run2', 'a5-run1', asst('Run 2', 1_800_000_062, { metadata: { model_slug: 'gpt-test', automation_id: 'auto-2' } }))
add('a5-new', 'a5-run2', { author: { role: 'assistant' }, create_time: 1_800_000_063, content: { content_type: 'hologram_v9' }, recipient: 'all', metadata: {} })

export const SYNTHETIC: ApiConversation = {
  conversation_id: '00000000-0000-4000-8000-000000000001',
  title: 'Synthetic: test/1 "all features"',
  create_time: 1_800_000_000.5,
  update_time: '2027-01-15T08:01:03.000Z',
  current_node: 'a5-new',
  gizmo_id: 'g-p-test0000000000000000000000000001',
  default_model_slug: 'gpt-test',
  safe_urls: ['mailto:someone@example.com', 'https://project-file.example/'],
  mapping: nodes,
}
