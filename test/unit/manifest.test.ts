// Security guard: the extension may only ever ask for these permissions.
// Adding a permission must be a deliberate change to this allowlist.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../public/manifest.json'), 'utf8'))

const ALLOWED_PERMISSIONS = ['sidePanel', 'downloads', 'storage']
const ALLOWED_HOSTS = ['https://chatgpt.com/*']

describe('manifest.json', () => {
  it('is Manifest V3', () => {
    expect(manifest.manifest_version).toBe(3)
  })
  it('requests only allowlisted permissions', () => {
    for (const p of manifest.permissions ?? []) expect(ALLOWED_PERMISSIONS).toContain(p)
  })
  it('requests only chatgpt.com host access', () => {
    for (const h of manifest.host_permissions ?? []) expect(ALLOWED_HOSTS).toContain(h)
    for (const cs of manifest.content_scripts ?? []) for (const m of cs.matches) expect(ALLOWED_HOSTS).toContain(m)
  })
  it('has no optional or broad permissions', () => {
    expect(manifest.optional_permissions ?? []).toEqual([])
    expect(manifest.optional_host_permissions ?? []).toEqual([])
    expect(JSON.stringify(manifest)).not.toContain('<all_urls>')
  })
  it('keeps a strict extension-page CSP (no remote or inline scripts)', () => {
    expect(manifest.content_security_policy?.extension_pages).toBe("script-src 'self'; object-src 'self'")
  })
})
