/**
 * Subset of ChatGPT's internal web API shapes that the converter reads.
 * Everything is optional/loose on purpose: the API is undocumented and changes.
 */
export interface ApiSearchResult {
  url?: string
  title?: string
  attribution?: string
  source_name?: string
  ref_id?: { turn_index?: number; ref_type?: string; ref_index?: number }
}

export interface ApiSearchResultGroup {
  entries?: ApiSearchResult[]
}

export interface ApiContentReferenceSource {
  url?: string
  title?: string
  attribution?: string
  /** nav_list items: publication time in epoch seconds. */
  pub_date?: number | null
}

export interface ApiContentReference {
  type?: string
  matched_text?: string
  alt?: string | null
  items?: ApiContentReferenceSource[]
  sources?: ApiContentReferenceSource[]
  data?: { widget_type?: string; content?: unknown; id?: string; variant?: string; subject?: string }
  /** type "file": the uploaded file the answer cites. */
  name?: string | null
  /** type "image_group": an image-search gallery. */
  images?: { image_search_query?: string | null; image_result?: { content_url?: string; url?: string; title?: string } | null }[]
  /** type "products": a product carousel. */
  products?: { title?: string; url?: string; price?: string | null; merchants?: string | null; featured_tag?: string | null; cite?: string }[]
  /** type "stock": a stock quote widget. */
  ticker?: string
  stock?: { asset?: { name?: string; ticker?: string }; price?: { price?: number; currency_code?: string } }
  /** type "product_entity": one product named inline in the answer. */
  product?: { title?: string; url?: string | null; cite?: string }
  /** type "products": ref id (turnNproductN) → the product's page. */
  cite_map?: Record<string, { title?: string; url?: string; attribution?: string } | null>
  /** type "nav_list": the list's heading; its links are in `items`. */
  title?: string
  /** type "businesses_map": places shown on a map. */
  businesses?: {
    name?: string
    address?: string | null
    website_url?: string | null
    rating?: number | null
    review_count?: number | null
    price_str?: string | null
    description?: string | null
  }[]
}

export interface ApiComponentResult {
  componentName?: string
  state?: {
    items?: { url?: string; ref_id?: string; title?: string; source_name?: string; source_label?: string }[]
    url?: string
    refid?: string | null
    title?: string
    source_label?: string
    domain?: string
  }
}

export interface ApiAttachment {
  id?: string
  name?: string
  mime_type?: string
  size?: number
  width?: number
  height?: number
  source?: string
}

/** One output item of a code-interpreter run (`execution_output`). */
export interface ApiAggregateMessage {
  message_type?: string
  text?: string
  image_url?: string
  width?: number
  height?: number
}

export interface ApiMessageMetadata {
  model_slug?: string
  is_visually_hidden_from_conversation?: boolean
  is_thinking_preamble_message?: boolean
  automation_id?: string
  attachments?: ApiAttachment[]
  content_references?: ApiContentReference[]
  search_result_groups?: ApiSearchResultGroup[]
  inline_cot_expandable_content?: { search_result_groups?: ApiSearchResultGroup[] }
  finished_duration_sec?: number
  image_gen_title?: string
  /** Code interpreter: text streams and chart images of one run. */
  aggregate_result?: { messages?: ApiAggregateMessage[] }
  /** Canvas tool result: which document was created or edited. */
  canvas?: { textdoc_id?: string; textdoc_type?: string; version?: number; title?: string }
  model_dil_v2?: {
    fallbackMarkdown?: string
    appData?: { opGenui?: { componentResults?: Record<string, ApiComponentResult> } }
  }
  [key: string]: unknown
}

export interface ApiImagePart {
  content_type: 'image_asset_pointer'
  asset_pointer?: string
  width?: number
  height?: number
  size_bytes?: number
  mime_type?: string
  metadata?: { generation?: unknown; dalle?: unknown } | null
}

export interface ApiContent {
  content_type: string
  parts?: unknown[]
  text?: string
  language?: string
  thoughts?: { summary?: string; content?: string }[]
  content?: string
  result?: string
}

export interface ApiMessage {
  id: string
  author: { role: string; name?: string | null }
  create_time?: number | null
  content: ApiContent
  recipient?: string | null
  channel?: string | null
  metadata?: ApiMessageMetadata | null
}

export interface ApiNode {
  id: string
  message?: ApiMessage | null
  parent?: string | null
  children?: string[]
}

export interface ApiConversation {
  id?: string
  conversation_id?: string
  title?: string | null
  create_time?: number | string | null
  update_time?: number | string | null
  current_node?: string | null
  gizmo_id?: string | null
  default_model_slug?: string | null
  mapping: Record<string, ApiNode>
  [key: string]: unknown
}
