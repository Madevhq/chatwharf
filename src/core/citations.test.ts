import { describe, expect, it } from 'vitest'
import { marker } from '../../test/fixtures/synthetic'
import { buildRefMap, plainMarkers, resolveCitations, type RefMap } from './citations'
import { PUA_ANY } from './pua'

const refs: RefMap = new Map([
  ['turn1search0', { url: 'https://a.example/x?utm_source=chatgpt.com', title: 'A title', site: 'A Site' }],
  ['turn1search1', { url: 'https://b.example/y', title: 'B title', site: 'B Site' }],
])
const genui = (payload: unknown): string => marker('genui', JSON.stringify(payload))

// Widget shapes as ChatGPT sends them. Example values are made up.
describe('ChatGPT widgets as readable text', () => {
  const ref = (o: Record<string, unknown>) => ({ content_references: [o as never] })
  const noPua = (s: string): void => expect(s.match(PUA_ANY)).toBeNull()

  it('file mentions show the file name', () => {
    const m = marker('filecite', 'turn0file0')
    const r = resolveCitations(`As the notes say.${m} Next.`, ref({ type: 'file', matched_text: m, name: 'Pasted text.txt', alt: null }), new Map(), true)
    expect(r.text).toBe('As the notes say. (📎 Pasted text.txt) Next.')
    expect(r.unknownMarkers).toEqual([])
    expect(resolveCitations(`See${m}`, null, new Map(), true, true).text).toBe('See (📎 file)')
  })

  it('image galleries become the search terms plus plain links, never embedded images', () => {
    const m = marker('image_group', JSON.stringify({ layout: 'bento', query: ['Mountain lake', 'Forest trail'] }))
    const meta = ref({
      type: 'image_group',
      matched_text: m,
      alt: '![Image](https://img.example/a.png)',
      images: [
        { image_search_query: 'Mountain lake', image_result: { content_url: 'https://img.example/a.png', url: 'https://site.example/a' } },
        { image_search_query: 'Forest trail', image_result: { content_url: 'https://img.example/b.jpg?utm_source=chatgpt.com' } },
      ],
    })
    const r = resolveCitations(`${m}\n\nThis article…`, meta, new Map(), true)
    expect(r.text).toBe('🖼 Image search: Mountain lake · Forest trail — [image 1](<https://img.example/a.png>) · [image 2](<https://img.example/b.jpg>)\n\n\n\nThis article…')
    expect(r.text).not.toContain('![')
    // marker only (content_reference of type "hidden"): queries from the payload
    expect(resolveCitations(`Intro: ${m}`, null, new Map(), true, true).text).toBe('Intro: \n\n🖼 Image search: Mountain lake · Forest trail\n\n')
  })

  it('product carousels become a list with price and shop', () => {
    const m = marker('products', JSON.stringify({ selections: [['turn1product10', 'Wall plug 8 mm']] }))
    const meta = ref({
      type: 'products',
      matched_text: m,
      products: [
        { title: 'Wall plug 8 mm', url: '', price: '€7.95', merchants: 'Shop A + others', featured_tag: 'Best value' },
        { title: 'Mortar *strong* [pro]', url: 'https://shop.example/m?utm_source=chatgpt.com', price: '€22.29', merchants: null, featured_tag: null },
      ],
    })
    const r = resolveCitations(`Options:\n${m}`, meta, new Map(), true)
    expect(r.text).toBe(
      'Options:\n🛒 Products\n- **Wall plug 8 mm**: €7.95 · Shop A + others (Best value)\n- [Mortar *strong* \\[pro\\]](<https://shop.example/m>): €22.29\n\n',
    )
    expect(resolveCitations(m, null, new Map(), true, true).text).toBe('🛒 Products\n- **Wall plug 8 mm**\n\n')
  })

  it('YouTube videos become a link', () => {
    const m = marker('video', 'Example video', 'aBcDeF12345')
    const r = resolveCitations(`Watch:\n${m}`, ref({ type: 'hidden', matched_text: m }), new Map(), true)
    expect(r.text).toBe('Watch:\n▶ [Example video](<https://www.youtube.com/watch?v=aBcDeF12345>)\n\n')
    expect(resolveCitations(marker('video', 'Bad id', 'x/../y'), null, new Map(), true, true).text).toBe('▶ Bad id\n\n')
  })

  it('stock quotes show ticker, name and price at the time', () => {
    const m = marker('finance', 'turn2finance0')
    const meta = ref({ type: 'stock', matched_text: m, ticker: 'ACME', stock: { asset: { name: 'Acme Corp', ticker: 'ACME' }, price: { price: 123.45, currency_code: 'USD' } } })
    expect(resolveCitations(`Price:\n${m}`, meta, new Map(), true).text).toBe('Price:\n📈 ACME (Acme Corp): 123.45 USD at the time of the chat\n\n')
    expect(resolveCitations(`Price${m}`, null, new Map(), true, true).text).toBe('Price (📈 stock quote)')
  })

  it('leaves no markers in tool results and reasoning', () => {
    const t = plainMarkers(`Make sure to include ${marker('filecite', 'turn0file0')} in your response.${marker('cite', 'turn1search0')}`)
    expect(t).toBe('Make sure to include (📎 file) in your response.')
    noPua(t)
  })

  it('still flags payloads it cannot read', () => {
    const r = resolveCitations(`a${marker('image_group', 'x')}${marker('products', '{}')}b`, null, new Map(), true, true)
    expect(r.unknownMarkers).toEqual(['image_group', 'products'])
    noPua(r.text)
  })
})

describe('content_references written with typographic characters', () => {
  it('matches a widget whose matched_text has a non-breaking hyphen and narrow spaces', () => {
    const inParts = marker('products', JSON.stringify({ selections: [['turn1product3', 'Drill X-200 kit']] }))
    const inRef = marker('products', JSON.stringify({ selections: [['turn1product3', 'Drill X\u2011200\u202fkit']] }))
    const meta = {
      content_references: [
        { type: 'products', matched_text: inRef, alt: '![x](https://img.example/x.png)', products: [{ title: 'Drill X-200 kit', url: '', price: '€49.00', merchants: 'Shop A' }] },
      ],
    }
    const r = resolveCitations(`Pick:\n${inParts}`, meta as never, new Map(), true)
    expect(r.text).toBe('Pick:\n🛒 Products\n- **Drill X-200 kit**: €49.00 · Shop A\n\n')
    expect(r.unknownMarkers).toEqual([])
  })

  it('keeps the surrounding text exactly as it was', () => {
    const c = marker('cite', 'turn1search0')
    const meta = { content_references: [{ type: 'grouped_webpages', matched_text: c, items: [{ url: 'https://a.example/x', title: 'A', attribution: 'A Site' }] }] }
    const r = resolveCitations(`Price 5\u202f€ and X\u2011ray ${c} end`, meta as never, new Map(), true)
    expect(r.text).toBe('Price 5\u202f€ and X\u2011ray ([A Site](<https://a.example/x>)) end')
  })
})

// More widget shapes as ChatGPT sends them. Example values are made up.
describe('more ChatGPT widgets as readable text', () => {
  const noPua = (s: string): void => expect(s.match(PUA_ANY)).toBeNull()

  it('product names are bold, or a link to a real page, never an empty link', () => {
    const m = marker('product_entity', JSON.stringify(['turn0product4', 'Kettle K-17']))
    const ref = { type: 'product_entity', matched_text: m, alt: '[Kettle K-17]()', product: { title: 'Kettle K-17', url: '', cite: 'turn0product4' } }
    const r = resolveCitations(`### 1. ${m}\nGood value.`, { content_references: [ref] } as never, new Map(), true)
    expect(r.text).toBe('### 1. **Kettle K-17**\nGood value.')
    expect(r.text).not.toContain('()')
    const linked = { content_references: [{ ...ref, product: { title: 'Kettle K-17', url: 'https://shop.example/k17?utm_source=chatgpt.com' } }] }
    expect(resolveCitations(`Try ${m}.`, linked as never, new Map(), true).text).toBe('Try [Kettle K-17](<https://shop.example/k17>).')
    expect(resolveCitations(`Try ${m}.`, null, new Map(), true, true).text).toBe('Try **Kettle K-17**.')
    const bad = resolveCitations(`Try ${marker('product_entity', 'x')}.`, null, new Map(), true, true)
    expect(bad.unknownMarkers).toEqual(['product_entity'])
    noPua(bad.text)
  })

  it('news lists become a titled list of links with site and date', () => {
    const m = marker('navlist', 'Markets this week', 'turn0news1,turn0news2')
    const ref = {
      type: 'nav_list',
      matched_text: m,
      title: 'Markets this week',
      alt: '- [Rates rise](https://news.example/a?utm_source=chatgpt.com)',
      items: [
        { title: 'Rates rise', url: 'https://news.example/a?utm_source=chatgpt.com', attribution: 'News A', pub_date: 1767500000, thumbnail_url: 'https://img.example/t.jpg' },
        { title: 'Oil falls', url: 'https://news.example/b', attribution: 'News B', pub_date: null },
      ],
    }
    const r = resolveCitations(`Latest:\n${m}`, { content_references: [ref] } as never, new Map(), true)
    expect(r.text).toBe('Latest:\n📰 Markets this week\n- [Rates rise](<https://news.example/a>) (News A, 2026-01-04)\n- [Oil falls](<https://news.example/b>) (News B)\n\n')
    expect(r.text).not.toContain('img.example')
    const newsRefs: RefMap = new Map([
      ['turn0news1', { url: 'https://news.example/a?utm_source=chatgpt.com', title: 'Rates rise', site: 'News A' }],
      ['turn0news2', { url: 'https://news.example/b', title: 'Oil falls', site: 'News B' }],
    ])
    const only = resolveCitations(`Latest:\n${m}`, null, newsRefs, true, true)
    expect(only.text).toBe('Latest:\n📰 Markets this week\n- [Rates rise](<https://news.example/a>) (News A)\n- [Oil falls](<https://news.example/b>) (News B)\n\n')
    expect(only.unknownMarkers).toEqual([])
  })

  it('maps of places become a list without images', () => {
    const m = marker('businesses_map', JSON.stringify({ name: 'Cafe One', location: 'Town', description: 'Small *cosy* cafe.', cite: 'turn1search0' }))
    const ref = {
      type: 'businesses_map',
      matched_text: m,
      alt: '**[Cafe One](https://cafe.example/?utm_source=chatgpt.com)**\n![x](https://img.example/c.jpg)',
      businesses: [
        {
          name: 'Cafe One',
          address: 'Main St 1, Town',
          website_url: 'https://cafe.example/?utm_source=chatgpt.com',
          rating: 4.6,
          review_count: 988,
          price_str: '€10–20',
          description: 'Small *cosy* cafe.',
          image_url: 'https://img.example/c.jpg',
        },
      ],
    }
    const r = resolveCitations(`Nearby:\n${m}`, { content_references: [ref] } as never, new Map(), true)
    expect(r.text).toBe('Nearby:\n📍 Places\n- [Cafe One](<https://cafe.example/>): Main St 1, Town · €10–20 · ★ 4.6 (988 reviews) — Small \\*cosy\\* cafe.\n\n')
    expect(r.text).not.toContain('![')
    const only = resolveCitations(`Nearby:\n${m}`, null, refs, true, true)
    expect(only.text).toBe('Nearby:\n📍 Places\n- [Cafe One](<https://a.example/x>): Town — Small \\*cosy\\* cafe.\n\n')
    expect(only.sources.map((s) => s.url)).toEqual(['https://a.example/x'])
    expect(resolveCitations(marker('businesses_map', 'x'), null, refs, true, true).unknownMarkers).toEqual(['businesses_map'])
  })

  it('link markers point to the product page from the products widget', () => {
    const raw = {
      mapping: {
        a: {
          message: {
            metadata: {
              content_references: [
                {
                  type: 'products',
                  matched_text: 'x',
                  products: [{ title: 'Kettle K-17', url: '', cite: 'turn0product5' }],
                  cite_map: { turn0product5: { title: 'Kettle K-17 at Shop A', url: 'https://chatgpt.com/p/abc', attribution: 'Shop A' } },
                },
              ],
            },
          },
        },
      },
    }
    const map = buildRefMap(raw as never)
    const r = resolveCitations(`Buy it here${marker('link', 'turn0product5')}.`, null, map, true, true)
    expect(r.text).toBe('Buy it here [Kettle K-17 at Shop A](<https://chatgpt.com/p/abc>).')
    expect(r.unknownMarkers).toEqual([])
    const missing = resolveCitations(`Gone${marker('link', 'turn0product9')}.`, null, map, true, true)
    expect(missing.text).toBe('Gone.')
    expect(missing.unknownMarkers).toEqual([])
  })

  it('display-math widgets keep their LaTeX, even when the payload is not valid JSON', () => {
    const broken = '{"math_block_widget_always_prefetch_v2":{"content":"\\mathrm{Total} = \\frac{a}{b} \\\\times 2"}}'
    const r = resolveCitations(`Formula:\n${marker('genui', broken)}`, null, new Map(), true, true)
    expect(r.text).toBe('Formula:\n$$\n\\mathrm{Total} = \\frac{a}{b} \\times 2\n$$\n\n')
    expect(r.unknownMarkers).toEqual([])
    const tabs = '{"math_block_widget_always_prefetch_v2":{"content":"\\text{a} \\times \\frac{1}{2}"}}'
    expect(resolveCitations(marker('genui', tabs), null, new Map(), true, true).text).toBe('$$\n\\text{a} \\times \\frac{1}{2}\n$$\n\n')
    const valid = marker('genui', JSON.stringify({ math_block_widget_always_prefetch_v2: { content: '\\alpha + \\beta' } }))
    expect(resolveCitations(valid, null, new Map(), true, true).text).toBe('$$\n\\alpha + \\beta\n$$\n\n')
  })
})

describe('genui citation markers', () => {
  it('resolves refs from the conversation ref map', () => {
    const r = resolveCitations(`Fact one.${genui({ citation: { refs: ['turn1search0', 'turn1search1'] } })} Next.`, null, refs, true, true)
    expect(r.text).toBe('Fact one. ([A Site](<https://a.example/x>), [B Site](<https://b.example/y>)) Next.')
    expect(r.sources.map((s) => s.url)).toEqual(['https://a.example/x', 'https://b.example/y'])
    expect(r.unknownMarkers).toEqual([])
  })

  it('uses content_references when the marker sits in parts (real chat shape)', () => {
    const m = genui({ citation: { refs: ['turn9search0'] } })
    const meta = { content_references: [{ type: 'grouped_webpages', matched_text: m, items: [{ url: 'https://law.example/p?utm_source=chatgpt.com', title: 'Law page', attribution: 'law.example' }] }] }
    const r = resolveCitations(`Rule applies ${m}and more`, meta, new Map(), true, false)
    expect(r.text).toBe('Rule applies ([law.example](<https://law.example/p>))and more')
    expect(r.sources).toEqual([{ url: 'https://law.example/p', title: 'Law page', site: 'law.example' }])
    expect(r.unknownMarkers).toEqual([])
    expect(r.text.match(PUA_ANY)).toBeNull()
  })

  it('reports unknown genui payloads without leaking the marker', () => {
    const r = resolveCitations(`x${genui({ chart: { id: 1 } })}y${marker('genui', 'not json')}z`, null, refs, true, true)
    expect(r.text).toBe('xyz')
    expect(r.unknownMarkers).toEqual(['genui:chart', 'genui:unparsable'])
  })

  it('does not double the space before a citation', () => {
    const c = marker('cite', 'turn1search1')
    expect(resolveCitations(`word ${c}`, null, refs, true, true).text).toBe('word ([B Site](<https://b.example/y>))')
    expect(resolveCitations(`word${c}`, null, refs, true, true).text).toBe('word ([B Site](<https://b.example/y>))')
    expect(resolveCitations(`${c} start`, null, refs, true, true).text).toBe('([B Site](<https://b.example/y>)) start')
  })
})
