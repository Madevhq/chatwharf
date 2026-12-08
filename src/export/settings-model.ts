/** User settings: stored in chrome.storage.local; never contain chat content. */
import type { ExportFormat } from '../core/manifest'
import type { JobOptions } from './types'

export interface Settings {
  formats: ExportFormat[]
  includeReasoning: boolean
  includeToolSteps: boolean
  stripTracking: boolean
  asciiOnly: boolean
  /** A single chat with one per-chat format downloads as a plain file instead of a zip. */
  singleFile: boolean
  clearCacheAfterExport: boolean
  /** Download images (uploads, generated images, charts) and uploaded files. */
  downloadImages: boolean
  downloadFiles: boolean
  /** Pause before each chat request, in seconds (plus a little random jitter). Applies live. */
  delaySeconds: number
  /** Optional account names, keyed by account fingerprint. */
  labels: Record<string, string>
}

const FORMATS: readonly ExportFormat[] = ['html', 'md', 'openwebui', 'raw']
export const LABEL_MAX = 40
export const DELAY_MIN = 0.5
export const DELAY_MAX = 300

/** Pause between two chat requests in seconds: 0.5 s steps, 0.5 s to 5 min. */
export const clampDelay = (n: number): number => Math.min(DELAY_MAX, Math.max(DELAY_MIN, Math.round(n * 2) / 2))

export const DEFAULT_SETTINGS: Settings = {
  formats: ['html', 'md', 'openwebui', 'raw'],
  includeReasoning: false,
  includeToolSteps: false,
  stripTracking: true,
  asciiOnly: false,
  singleFile: true,
  clearCacheAfterExport: false,
  downloadImages: true,
  downloadFiles: true,
  delaySeconds: 0.5,
  labels: {},
}

const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d)

// eslint-disable-next-line no-control-regex -- deliberately strips control characters
export const cleanLabel = (v: string): string => v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, LABEL_MAX)

/** Validate stored settings; unknown or invalid values fall back to defaults. */
export function mergeSettings(raw: unknown): Settings {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const formats = Array.isArray(o.formats) ? FORMATS.filter((f) => (o.formats as unknown[]).includes(f)) : [...DEFAULT_SETTINGS.formats]
  const labels: Record<string, string> = {}
  if (o.labels && typeof o.labels === 'object') {
    for (const [k, v] of Object.entries(o.labels as Record<string, unknown>)) {
      if (/^acct_[0-9a-f]{16}$/.test(k) && typeof v === 'string' && cleanLabel(v)) labels[k] = cleanLabel(v)
    }
  }
  return {
    formats,
    includeReasoning: bool(o.includeReasoning, DEFAULT_SETTINGS.includeReasoning),
    includeToolSteps: bool(o.includeToolSteps, DEFAULT_SETTINGS.includeToolSteps),
    stripTracking: bool(o.stripTracking, DEFAULT_SETTINGS.stripTracking),
    asciiOnly: bool(o.asciiOnly, DEFAULT_SETTINGS.asciiOnly),
    singleFile: bool(o.singleFile, DEFAULT_SETTINGS.singleFile),
    clearCacheAfterExport: bool(o.clearCacheAfterExport, DEFAULT_SETTINGS.clearCacheAfterExport),
    downloadImages: bool(o.downloadImages, DEFAULT_SETTINGS.downloadImages),
    downloadFiles: bool(o.downloadFiles, DEFAULT_SETTINGS.downloadFiles),
    delaySeconds: typeof o.delaySeconds === 'number' && Number.isFinite(o.delaySeconds) ? clampDelay(o.delaySeconds) : DEFAULT_SETTINGS.delaySeconds,
    labels,
  }
}

export const jobOptions = (s: Settings): JobOptions => ({
  formats: [...s.formats],
  includeReasoning: s.includeReasoning,
  includeToolSteps: s.includeToolSteps,
  stripTracking: s.stripTracking,
  asciiOnly: s.asciiOnly,
  downloadImages: s.downloadImages,
  downloadFiles: s.downloadFiles,
})

export const perChatFormats = (formats: readonly ExportFormat[]): ExportFormat[] => formats.filter((f) => f === 'html' || f === 'md')
