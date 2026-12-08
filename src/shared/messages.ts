/** Messages between the side panel and the content script. The access token never crosses this boundary. */
export type ContentRequest =
  | { type: 'cce:hello' }
  | { type: 'cce:get'; path: string }
  /** Download one image or uploaded file (bytes come back as base64). */
  | { type: 'cce:file'; fileId: string; conversationId: string | null; maxBytes: number }

export type HelloResponse =
  | { ok: true; fingerprint: string | null; currentChatId: string | null; /** Extension version of the content script. */ version?: string }
  | { ok: false; error: 'not-logged-in' | 'session-failed' }

export type GetResponse =
  | { ok: true; status: number; data: unknown; fingerprint: string | null }
  | { ok: false; status: number; error: 'http' | 'network' | 'not-allowed' | 'not-logged-in' | 'bad-json'; retryAfterMs: number | null; fingerprint: string | null }

export type FileError = 'http' | 'network' | 'not-allowed' | 'not-logged-in' | 'bad-json' | 'too-large' | 'unavailable' | 'foreign-host'

export type FileResponse =
  | { ok: true; status: number; b64: string; size: number; mimeType: string | null; name: string | null; fingerprint: string | null }
  /** `host`: only for `foreign-host`, the host name of the refused link (never the link itself), for the log. */
  | { ok: false; status: number; error: FileError; retryAfterMs: number | null; fingerprint: string | null; host?: string }
