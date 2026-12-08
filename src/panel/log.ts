/** Logger persisted to chrome.storage.local (ring buffer). Content-free by construction (core/logger). */
import { Logger, type LogEvent, type LogFields, type LogLevel } from '../core/logger'

const KEY = 'log'

export class PanelLog extends Logger {
  private timer: ReturnType<typeof setTimeout> | null = null

  async load(): Promise<void> {
    const stored = await chrome.storage.local.get(KEY)
    this.restore(stored[KEY])
  }

  override log(level: LogLevel, event: string, fields: LogFields = {}): LogEvent {
    const e = super.log(level, event, fields)
    this.timer ??= setTimeout(() => {
      this.timer = null
      void chrome.storage.local.set({ [KEY]: this.events() })
    }, 1000)
    return e
  }

  since(iso: string): string {
    const lines = this.events().filter((e) => e.ts >= iso).map((e) => JSON.stringify(e))
    return lines.length ? lines.join('\n') + '\n' : ''
  }

  async wipe(): Promise<void> {
    this.clear()
    await chrome.storage.local.remove(KEY)
  }
}
