/** Side panel ↔ content script on the ChatGPT tab. */
import type { ContentRequest, FileResponse, GetResponse, HelloResponse } from '../shared/messages'

export const NO_TAB = 'Open chatgpt.com in a tab of this window, log in, then click Connect.'
export const NO_SCRIPT = 'Cannot reach the ChatGPT tab. Reload chatgpt.com once (the extension was just installed or updated), then click Connect.'
export const TAB_TIMEOUT =
  'The ChatGPT tab stopped answering (Chrome may have put it to sleep). Open that tab once, reload it if it stays blank, then try again. Downloaded chats are kept.'

/** A chat request: generous, large chats can take a while to download. */
export const REQUEST_TIMEOUT_MS = 120_000
/** The session check is small: fail fast when the tab is asleep. */
export const HELLO_TIMEOUT_MS = 20_000

export class BridgeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BridgeError'
  }
}

/** The active tab if it is ChatGPT, otherwise any ChatGPT tab. */
export async function findChatGptTab(): Promise<number | null> {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (active?.id !== undefined && active.url?.startsWith('https://chatgpt.com/')) return active.id
  const tabs = await chrome.tabs.query({ url: 'https://chatgpt.com/*' })
  return tabs.find((t) => t.id !== undefined)?.id ?? null
}

export class ContentBridge {
  constructor(
    readonly tabId: number,
    private readonly requestTimeoutMs = REQUEST_TIMEOUT_MS,
    private readonly helloTimeoutMs = HELLO_TIMEOUT_MS,
  ) {}

  /**
   * A frozen or discarded tab may never answer: without a timeout the export would hang silently
   * (looked stuck in a real test). A late reply after the timeout is ignored.
   */
  private async send<T>(req: ContentRequest, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new BridgeError(TAB_TIMEOUT)), timeoutMs)
    })
    let reply: unknown
    try {
      reply = await Promise.race([chrome.tabs.sendMessage(this.tabId, req), timeout])
    } catch (e) {
      throw e instanceof BridgeError ? e : new BridgeError(NO_SCRIPT)
    } finally {
      clearTimeout(timer)
    }
    if (reply === undefined || reply === null) throw new BridgeError(NO_SCRIPT)
    return reply as T
  }

  hello(): Promise<HelloResponse> {
    return this.send<HelloResponse>({ type: 'cce:hello' }, this.helloTimeoutMs)
  }

  get(path: string): Promise<GetResponse> {
    return this.send<GetResponse>({ type: 'cce:get', path }, this.requestTimeoutMs)
  }

  /** One image or uploaded file. Same timeout as a chat: large files need a while. */
  file(fileId: string, conversationId: string | null, maxBytes: number): Promise<FileResponse> {
    return this.send<FileResponse>({ type: 'cce:file', fileId, conversationId, maxBytes }, this.requestTimeoutMs)
  }
}
