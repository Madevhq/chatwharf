/** Normalized, format-independent conversation model. Renderers only read this. */
export interface Source {
  url: string
  title: string
  site?: string
}

export type Block =
  | { type: 'text'; markdown: string; plain: boolean }
  | { type: 'image'; origin: 'upload' | 'generated' | 'code'; fileId: string | null; name: string | null; mimeType: string | null; width: number | null; height: number | null; title: string | null }
  | { type: 'attachment'; fileId: string | null; name: string; mimeType: string | null; size: number | null }
  | { type: 'writing'; content: string; variant: string | null; subject: string | null }
  /** Canvas document. `content` is the full document after this step; null when an edit could not be replayed. */
  | { type: 'canvas'; action: 'created' | 'edited'; title: string | null; docType: string | null; content: string | null }
  | { type: 'thinking'; text: string }
  | { type: 'tool'; label: string; text: string }
  | { type: 'unsupported'; contentType: string }

export interface Message {
  id: string
  role: 'user' | 'assistant'
  createdAt: number | null
  model: string | null
  blocks: Block[]
  sources: Source[]
}

export interface Conversation {
  id: string
  title: string
  createdAt: number | null
  updatedAt: number | null
  projectId: string | null
  projectName: string | null
  models: string[]
  messages: Message[]
}

export interface NormalizeOptions {
  /** Include thinking content (`thoughts`, `reasoning_recap`). Default off. */
  includeReasoning?: boolean
  /** Include tool calls, tool results and progress messages. Default off. */
  includeToolSteps?: boolean
  /** Strip `utm_source=chatgpt.com` from links. Default on. */
  stripTracking?: boolean
  /** Exact project name (from the projects list); the conversation only carries the id. */
  projectName?: string | null
}

export interface NormalizeResult {
  conversation: Conversation
  /** Content-free warnings (types and counts only), for the log. */
  warnings: string[]
}
