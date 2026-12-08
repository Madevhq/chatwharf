import { describe, expect, it } from 'vitest'
import { accountFingerprint } from './account'

describe('accountFingerprint', () => {
  it('is acct_ + 16 hex chars, stable, and never contains the raw id', async () => {
    const a = await accountFingerprint('user-AbC123secret')
    expect(a).toMatch(/^acct_[0-9a-f]{16}$/)
    expect(await accountFingerprint('user-AbC123secret')).toBe(a)
    expect(a).not.toContain('AbC123')
  })
  it('differs between accounts', async () => {
    expect(await accountFingerprint('user-1')).not.toBe(await accountFingerprint('user-2'))
  })
  it('rejects an empty id', async () => {
    await expect(accountFingerprint('')).rejects.toThrow()
  })
})
