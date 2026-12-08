/**
 * Citation resolver.
 * Turns ChatGPT's private-use markers into Markdown links and collects a per-message sources list.
 * Covers the older content_references format, the newer interactive-answer format (componentResults)
 * and direct-URL link markers.
 */
import type { Source } from './model'
import { PUA_ANY, PUA_SEP, markerRegex, splitFields } from './pua'
import type { ApiConversation, ApiContentReference, ApiMessageMetadata, ApiSearchResultGroup } from './types'

export type RefMap = Map<string, Source>

const REF_ID = /^turn\d+(?:search|view|news|fetch|image)\d+$/

export function cleanUrl(url: string, stripTracking: boolean): string {
  if (!stripTracking) return url
  return url.replace(/\?utm_source=chatgpt\.com&/g, '?').replace(/[?&]utm_source=chatgpt\.com(?=$|[&#)\s])/g, '')
}

/**
 * content_references write typographic characters where `parts` has ASCII (U+2011 non-breaking
 * hyphen for "-", U+202F/U+00A0 for a space). Both sides are folded before matching. Every character maps
 * to exactly one character, so positions in the folded text are positions in the original.
 */
const FOLD: Record<string, string> = { '\u2010': '-', '\u2011': '-', '\u00a0': ' ', '\u2007': ' ', '\u202f': ' ' }
const FOLD_RE = /[\u2010\u2011\u00a0\u2007\u202f]/g
const fold = (s: string): string => s.replace(FOLD_RE, (c) => FOLD[c] ?? c)

function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const isHttp = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\//i.test(u)

function addGroups(map: RefMap, groups: ApiSearchResultGroup[] | undefined): void {
  for (const group of groups ?? []) {
    for (const e of group.entries ?? []) {
      const r = e.ref_id
      if (!e.url || !r || r.turn_index === undefined || !r.ref_type || r.ref_index === undefined) continue
      const key = `turn${r.turn_index}${r.ref_type}${r.ref_index}`
      if (!map.has(key)) map.set(key, { url: e.url, title: e.title || siteOf(e.url), site: e.source_name || e.attribution || siteOf(e.url) })
    }
  }
}

/** Conversation-wide ref-id → source map. componentResults (exact) win over search results (fallback). */
export function buildRefMap(raw: ApiConversation): RefMap {
  const exact: RefMap = new Map()
  const fallback: RefMap = new Map()
  for (const node of Object.values(raw.mapping)) {
    const md = node.message?.metadata
    if (!md) continue
    addGroups(fallback, md.search_result_groups)
    addGroups(fallback, md.inline_cot_expandable_content?.search_result_groups)
    // Product refs (turnNproductN) are only defined inside content_references: the products widget's
    // cite_map (title + page) and each product's own link.
    for (const ref of md.content_references ?? []) {
      for (const [id, c] of Object.entries(ref.cite_map ?? {})) {
        if (c && isHttp(c.url) && !fallback.has(id)) fallback.set(id, { url: c.url, title: c.title || siteOf(c.url), site: c.attribution || siteOf(c.url) })
      }
      for (const p of [...(ref.products ?? []), ...(ref.product ? [ref.product] : [])]) {
        if (p.cite && p.title && isHttp(p.url) && !fallback.has(p.cite)) fallback.set(p.cite, { url: p.url, title: p.title, site: siteOf(p.url) })
      }
    }
    const results = Object.values(md.model_dil_v2?.appData?.opGenui?.componentResults ?? {})
    // Cite items carry the real page title and site name; Link components only the link text. Cite wins.
    for (const r of results) {
      for (const it of r.state?.items ?? []) {
        if (it.ref_id && it.url) exact.set(it.ref_id, { url: it.url, title: it.title || siteOf(it.url), site: it.source_name || it.source_label || siteOf(it.url) })
      }
    }
    for (const r of results) {
      const st = r.state
      if (st?.refid && st.url && !exact.has(st.refid)) exact.set(st.refid, { url: st.url, title: st.title || siteOf(st.url), site: st.domain || siteOf(st.url) })
    }
  }
  for (const [k, v] of exact) fallback.set(k, v)
  return fallback
}

const escapeLinkText = (s: string): string => s.replace(/([[\]\\])/g, '\\$1')
const link = (text: string, url: string): string => `[${escapeLinkText(text)}](<${url.replace(/>/g, '%3E')}>)`
/** Escape text that goes into Markdown verbatim (product names, file names, queries). */
const mdText = (s: string): string => s.replace(/[\s]+/g, ' ').trim().replace(/([\\`*_[\]<>#|])/g, '\\$1')
const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/
const WIDGET_TYPES = new Set(['file', 'image_group', 'products', 'stock', 'product_entity', 'nav_list', 'businesses_map'])

/** A widget rendered as its own paragraph: blank line before (unless at a line start) and after. */
const asBlock = (lines: string[], prev: string | undefined): string => (prev === undefined || prev === '' || prev === '\n' ? '' : '\n\n') + lines.join('\n') + '\n\n'

const uniq = (xs: (string | null | undefined)[]): string[] => [...new Set(xs.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()))]

function imageSearch(queries: string[], images: { url: string }[], stripTracking: boolean, prev: string | undefined): string {
  const q = queries.length ? `Image search: ${queries.map(mdText).join(' · ')}` : 'Image search'
  // Links only, never ![](…): opening the export must not load third-party images (tracking).
  // Labels are "image N", not "N": Open WebUI renders [1], [2] as its own citation chips (seen 2026-12-02).
  const links = images.slice(0, 8).map((im, i) => link(`image ${i + 1}`, cleanUrl(im.url, stripTracking)))
  return asBlock([`🖼 ${q}${links.length ? ` — ${links.join(' · ')}` : ''}`], prev)
}

type ProductLine = { title: string; url?: string | null | undefined; price?: string | null | undefined; merchants?: string | null | undefined; tag?: string | null | undefined }

function productList(items: ProductLine[], stripTracking: boolean, prev: string | undefined): string {
  const lines = items.map((p) => {
    const name = isHttp(p.url) ? link(p.title, cleanUrl(p.url, stripTracking)) : `**${mdText(p.title)}**`
    const extra = [p.price, p.merchants].filter((x): x is string => !!x && !!x.trim()).map(mdText)
    return `- ${name}${extra.length ? `: ${extra.join(' · ')}` : ''}${p.tag ? ` (${mdText(p.tag)})` : ''}`
  })
  return asBlock(['🛒 Products', ...lines], prev)
}

/** A product named inline (often a heading). Bold, or a link to a real product page; never ChatGPT's empty "[name]()". */
function productName(title: string, url: string | null | undefined, stripTracking: boolean): string {
  return isHttp(url) ? link(title.trim(), cleanUrl(url, stripTracking)) : `**${mdText(title)}**`
}

/** Marker payload: `["turn0product4","Product name"]`. */
function productEntityName(field: string | undefined): string | null {
  try {
    const p: unknown = JSON.parse(field ?? '')
    return Array.isArray(p) && typeof p[1] === 'string' && p[1].trim() ? p[1] : null
  } catch {
    return null
  }
}

type NavItem = { url: string; title?: string | null | undefined; site?: string | null | undefined; date?: number | null | undefined }

/** A titled list of news links with site and publication day (UTC); thumbnails are dropped. */
function navList(title: string, items: NavItem[], stripTracking: boolean, prev: string | undefined): string {
  const day = (s: number | null | undefined): string | null => (typeof s === 'number' && Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString().slice(0, 10) : null)
  const lines = items.map((i) => {
    const extra = [i.site?.trim() ? mdText(i.site) : null, day(i.date)].filter((x): x is string => !!x)
    return `- ${link(i.title?.trim() || siteOf(i.url), cleanUrl(i.url, stripTracking))}${extra.length ? ` (${extra.join(', ')})` : ''}`
  })
  return asBlock([`📰 ${mdText(title) || 'News'}`, ...lines], prev)
}

type Place = {
  name: string
  url?: string | null | undefined
  address?: string | null | undefined
  price?: string | null | undefined
  rating?: number | null | undefined
  reviews?: number | null | undefined
  description?: string | null | undefined
}

/** Places from a map widget, one line each: name (linked), address, price, rating, description. No images. */
function places(list: Place[], stripTracking: boolean, prev: string | undefined): string {
  const lines = list.map((p) => {
    const name = isHttp(p.url) ? link(p.name.trim(), cleanUrl(p.url, stripTracking)) : `**${mdText(p.name)}**`
    const details = [p.address, p.price].filter((x): x is string => !!x && !!x.trim()).map(mdText)
    if (typeof p.rating === 'number') details.push(`★ ${p.rating}${typeof p.reviews === 'number' ? ` (${p.reviews} reviews)` : ''}`)
    const desc = p.description?.trim() ? ` — ${mdText(p.description)}` : ''
    return `- ${name}${details.length ? `: ${details.join(' · ')}` : ''}${desc}`
  })
  return asBlock(['📍 Places', ...lines], prev)
}

/**
 * Display-math widget, genui `{"math_block_widget_always_prefetch_v2":{"content":"<LaTeX>"}}`. The LaTeX is
 * not JSON-escaped (`\mathrm`, `\frac`), so the payload is often invalid JSON, and when it parses, `\t` or `\f`
 * become control characters. Every backslash that does not already escape a backslash or a quote is doubled first.
 */
function mathWidget(raw: string): string | null {
  if (!/^\s*\{\s*"math_block_widget/.test(raw)) return null
  try {
    const p: unknown = JSON.parse(raw.replace(/\\([\\"])|\\/g, (m: string, kept?: string) => (kept ? m : '\\\\')))
    const inner = p && typeof p === 'object' ? Object.entries(p).find(([k]) => k.startsWith('math_block_widget'))?.[1] : undefined
    const content = (inner as { content?: unknown } | undefined)?.content
    return typeof content === 'string' && content.trim() ? content.trim() : null
  } catch {
    return null
  }
}

/**
 * ChatGPT widgets that live in content_references (file mentions, image galleries,
 * product carousels, stock quotes). Rendered as readable text instead of ChatGPT's `alt`, which
 * embeds third-party images and empty links.
 */
function widgetFromReference(r: ApiContentReference, stripTracking: boolean, prev: string | undefined, lead: string): string {
  switch (r.type) {
    case 'file':
      return `${lead}(📎 ${mdText(r.name || 'file')})`
    case 'image_group': {
      const imgs = r.images ?? []
      const urls = imgs.map((im) => im.image_result?.content_url || im.image_result?.url).filter(isHttp).map((url) => ({ url }))
      return imageSearch(uniq(imgs.map((im) => im.image_search_query)), urls, stripTracking, prev)
    }
    case 'products': {
      const items = (r.products ?? []).filter((p) => p.title).map((p) => ({ title: p.title!, url: p.url, price: p.price, merchants: p.merchants, tag: p.featured_tag }))
      return items.length ? productList(items, stripTracking, prev) : ''
    }
    case 'stock': {
      const ticker = r.stock?.asset?.ticker || r.ticker || ''
      const name = r.stock?.asset?.name
      const price = r.stock?.price
      const at = typeof price?.price === 'number' ? `: ${price.price} ${price.currency_code ?? ''}`.trimEnd() + ' at the time of the chat' : ''
      return asBlock([`📈 ${mdText(ticker || 'Stock quote')}${name ? ` (${mdText(name)})` : ''}${at}`], prev)
    }
    case 'product_entity': {
      const name = r.product?.title?.trim() || productEntityName((r.matched_text ?? '').split(PUA_SEP)[1]?.replace(PUA_ANY, ''))
      return name ? productName(name, r.product?.url, stripTracking) : ''
    }
    case 'nav_list': {
      const items = (r.items ?? []).filter((i) => isHttp(i.url)).map((i) => ({ url: i.url!, title: i.title, site: i.attribution, date: i.pub_date }))
      return navList(r.title ?? '', items, stripTracking, prev)
    }
    case 'businesses_map': {
      const list = (r.businesses ?? [])
        .filter((b) => !!b.name?.trim())
        .map((b) => ({ name: b.name!, url: b.website_url, address: b.address, price: b.price_str, rating: b.rating, reviews: b.review_count, description: b.description }))
      return list.length ? places(list, stripTracking, prev) : ''
    }
    default:
      return r.alt ?? ''
  }
}

/** The same widgets when only the marker is left (no content_reference, or type "hidden"). Null = not a widget. */
function widgetFromMarker(kind: string, fields: string[], stripTracking: boolean, prev: string | undefined, lead: string, unknown: (k: string) => void): string | null {
  const json = (): unknown => {
    try {
      return JSON.parse(fields[0] ?? '')
    } catch {
      return undefined
    }
  }
  switch (kind) {
    case 'filecite':
      return `${lead}(📎 file)`
    case 'image_group': {
      const p = json() as { query?: unknown } | undefined
      if (!p || typeof p !== 'object') {
        unknown('image_group')
        return ''
      }
      return imageSearch(Array.isArray(p.query) ? uniq(p.query.map((q) => (typeof q === 'string' ? q : null))) : [], [], stripTracking, prev)
    }
    case 'products': {
      const p = json() as { selections?: unknown } | undefined
      const names = Array.isArray(p?.selections) ? p.selections.map((s) => (Array.isArray(s) && typeof s[1] === 'string' ? s[1] : null)).filter((x): x is string => !!x) : []
      if (!names.length) {
        unknown('products')
        return ''
      }
      return productList(names.map((title) => ({ title })), stripTracking, prev)
    }
    case 'product_entity': {
      const name = productEntityName(fields[0])
      if (!name) {
        unknown('product_entity')
        return ''
      }
      return productName(name, null, stripTracking)
    }
    case 'video': {
      const [title = '', id = ''] = fields
      if (!YOUTUBE_ID.test(id)) return title ? asBlock([`▶ ${mdText(title)}`], prev) : ''
      return asBlock([`▶ ${link(title.trim() || 'YouTube video', `https://www.youtube.com/watch?v=${id}`)}`], prev)
    }
    case 'finance':
      return `${lead}(📈 stock quote)`
    default:
      return null
  }
}

export interface ResolveResult {
  text: string
  sources: Source[]
  unknownMarkers: string[]
}

/** Replace markers + old-style content_references in one message text. */
/**
 * @param fromFallback true when `text` is `model_dil_v2.fallbackMarkdown`. Old-style `content_references`
 *   (matched_text/start_idx) describe `parts`, not the fallback, so they are ignored then. Real case:
 *   a `sources_footnote` with matched_text " " would otherwise delete every space (fixture reasoning-web).
 */
export function resolveCitations(text: string, meta: ApiMessageMetadata | null | undefined, refs: RefMap, stripTracking: boolean, fromFallback = false): ResolveResult {
  const sources: Source[] = []
  const unknownMarkers: string[] = []
  const seen = new Set<string>()
  const addSource = (s: Source): Source => {
    const clean = { ...s, url: cleanUrl(s.url, stripTracking) }
    if (!seen.has(clean.url)) {
      seen.add(clean.url)
      sources.push(clean)
    }
    return clean
  }

  const linkList = (list: Source[]): string => list.map((s) => link(s.site || s.title, s.url)).join(', ')
  // Space before "(links)" only when the marker does not already follow whitespace.
  const leadFor = (prev: string | undefined): string => (prev !== undefined && prev !== '' && !/\s/.test(prev) ? ' ' : '')
  const citeIds = (ids: string[], prev: string | undefined): string => {
    const resolved = ids.map((id) => refs.get(id)).filter((s): s is Source => !!s).map(addSource)
    return resolved.length ? `${leadFor(prev)}(${linkList(resolved)})` : ''
  }

  // 1. content_references describe `parts` exactly (matched_text, often the marker itself), so they go
  //    first. They are ignored for fallbackMarkdown (see fromFallback above).
  let out = text
  const refsOld = (fromFallback ? [] : (meta?.content_references ?? [])).filter(
    (r): r is ApiContentReference & { matched_text: string } =>
      !!r.matched_text && r.matched_text.trim().length >= 2 && r.type !== 'hidden' && r.type !== 'client_defined_widget' && fold(out).includes(fold(r.matched_text)),
  )
  refsOld.sort((a, b) => b.matched_text.length - a.matched_text.length)
  for (const r of refsOld) {
    const list = [...(r.items ?? []), ...(r.sources ?? [])].filter((s) => s.url)
    const resolved = list.map((s) => addSource({ url: s.url!, title: s.title || siteOf(s.url!), site: s.attribution || siteOf(s.url!) }))
    const widget = WIDGET_TYPES.has(r.type ?? '')
    let result = ''
    let from = 0
    const hay = fold(out)
    const needle = fold(r.matched_text)
    for (let at = hay.indexOf(needle, from); at >= 0; at = hay.indexOf(needle, from)) {
      result += out.slice(from, at)
      const prev = result.length ? result[result.length - 1] : undefined
      result += widget
        ? widgetFromReference(r, stripTracking, prev, leadFor(prev))
        : resolved.length
          ? `${leadFor(prev)}(${linkList(resolved)})`
          : (r.alt ?? '')
      from = at + needle.length
    }
    out = result + out.slice(from)
  }

  // 2. Remaining private-use markers.
  out = out.replace(markerRegex(), (_m, kind: string, rawFields: string, offset: number, whole: string) => {
    const fields = splitFields(rawFields)
    const prev = offset > 0 ? whole[offset - 1] : undefined
    const widget = widgetFromMarker(kind, fields, stripTracking, prev, leadFor(prev), (k) => unknownMarkers.push(k))
    if (widget !== null) return widget
    switch (kind) {
      case 'cite':
        return citeIds(fields.flatMap((f) => f.match(/turn\d+[a-z]+\d+/g) ?? []), prev)
      case 'genui': {
        // \uE200genui\uE202{"citation":{"refs":["turn…search0", …]}}\uE201 (seen 2026-12-02)
        const field = fields[0] ?? ''
        let payload: unknown
        try {
          payload = JSON.parse(field)
        } catch {
          payload = undefined
        }
        const refList = (payload as { citation?: { refs?: unknown } } | null | undefined)?.citation?.refs
        if (Array.isArray(refList)) return citeIds(refList.filter((x): x is string => typeof x === 'string'), prev)
        const math = mathWidget(field)
        if (math !== null) return asBlock(['$$', math, '$$'], prev)
        const key = payload && typeof payload === 'object' ? Object.keys(payload)[0] : undefined
        unknownMarkers.push(payload === undefined ? 'genui:unparsable' : `genui:${key ?? 'unknown'}`)
        return ''
      }
      case 'url': {
        const [title = '', target = ''] = fields
        const url = /^https?:\/\//i.test(target) ? target : REF_ID.test(target) ? refs.get(target)?.url : undefined
        if (!url) return title
        const s = addSource({ url, title: title || siteOf(url), site: siteOf(url) })
        return link(title || s.site || s.title, s.url)
      }
      case 'entity': {
        const field = fields[0] ?? ''
        try {
          const parsed: unknown = JSON.parse(field)
          if (Array.isArray(parsed)) {
            const names = parsed.filter((x): x is string => typeof x === 'string')
            return names[names.length - 1] ?? ''
          }
        } catch {
          /* not JSON: fall through */
        }
        return field
      }
      case 'navlist': {
        // \uE200navlist\uE202<title>\uE202turn0news1,turn0news2\uE201
        const [title = '', ids = ''] = fields
        const items = (ids.match(/turn\d+[a-z]+\d+/g) ?? [])
          .map((id) => refs.get(id))
          .filter((s): s is Source => !!s)
          .map((s) => ({ url: s.url, title: s.title, site: s.site }))
        return navList(title, items, stripTracking, prev)
      }
      case 'businesses_map': {
        // One JSON object per field: {"name", "location", "description", "cite"}
        const list: Place[] = []
        for (const f of fields) {
          try {
            const b = JSON.parse(f) as { name?: unknown; location?: unknown; description?: unknown; cite?: unknown } | null
            if (!b || typeof b.name !== 'string' || !b.name.trim()) continue
            const src = typeof b.cite === 'string' ? refs.get(b.cite) : undefined
            list.push({
              name: b.name,
              url: src ? addSource(src).url : null,
              address: typeof b.location === 'string' ? b.location : null,
              description: typeof b.description === 'string' ? b.description : null,
            })
          } catch {
            /* not JSON: skipped */
          }
        }
        if (!list.length) {
          unknownMarkers.push(kind)
          return ''
        }
        return places(list, stripTracking, prev)
      }
      case 'link': {
        // \uE200link\uE202turn0product5\uE201, only a ref id (product refs come from the products widget's cite_map)
        const s = refs.get(fields[0] ?? '')
        if (!s) return ''
        const clean = addSource(s)
        return `${leadFor(prev)}${link(clean.title || clean.site || siteOf(clean.url), clean.url)}`
      }
      default:
        unknownMarkers.push(kind)
        return ''
    }
  })

  out = out.replace(PUA_ANY, '')
  if (stripTracking) out = cleanUrl(out, true)
  return { text: out, sources, unknownMarkers }
}

/**
 * Tool steps and reasoning keep ChatGPT's raw text, which can contain markers too (e.g. a file-search
 * result telling the model to cite a file). Make them readable: widgets as text, citations dropped.
 */
export function plainMarkers(text: string): string {
  return resolveCitations(text, null, new Map(), false, true).text
}
