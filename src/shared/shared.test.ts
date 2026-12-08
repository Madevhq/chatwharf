import { describe, expect, it } from 'vitest'
import { isAllowedPath, isFileMetaPath, paths } from './api-paths'
import { parseRetryAfter } from './http'

describe('endpoint allowlist (content script safety net)', () => {
  it('accepts every path the panel builds', () => {
    for (const p of [
      paths.conversations(0),
      paths.conversations(300, 100),
      paths.conversation('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'),
      paths.projects(null),
      paths.projects('abc+/=x'),
      paths.projectChats('g-p-0123456789abcdef0123456789abcdef', '0'),
      paths.projectChats('g-p-0123456789abcdef0123456789abcdef', 'eyJ+opaque/cursor=='),
    ]) {
      expect(isAllowedPath(p), p).toBe(true)
    }
  })
  it.each([
    '/api/auth/session',
    '/backend-api/conversation/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d?x=1',
    '/backend-api/conversation/../me',
    '/backend-api/me',
    '/backend-api/conversations?offset=0&limit=100',
    '/backend-api/files/download/file_123',
    '//evil.example/backend-api/conversations?offset=0&limit=100&order=updated',
    'https://evil.example/backend-api/conversation/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    '/backend-api/gizmos/g-p-1/conversations?cursor=0&limit=50&extra=1',
    '/backend-api/gizmos/g-abc/conversations?cursor=0&limit=50',
  ])('rejects %s', (p) => {
    expect(isAllowedPath(p)).toBe(false)
  })
  it('refuses to build paths from invalid ids', () => {
    expect(() => paths.conversation('../me')).toThrow()
    expect(() => paths.projectChats('g-p-x/../y', '0')).toThrow()
  })
})

describe('file download paths (content script only)', () => {
  const CID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
  it('builds both metadata forms and accepts them only as file paths', () => {
    const a = paths.fileDownload('file_00000000444471f48cd060648c494177')
    const b = paths.fileDownload('file-21MbYLG4SWXT5THdw3emN2', CID)
    expect(a).toBe('/backend-api/files/download/file_00000000444471f48cd060648c494177?post_id=&inline=false')
    expect(b).toBe(`/backend-api/files/download/file-21MbYLG4SWXT5THdw3emN2?conversation_id=${CID}&inline=false`)
    for (const p of [a, b]) {
      expect(isFileMetaPath(p)).toBe(true)
      expect(isAllowedPath(p)).toBe(false) // the panel can never ask for signed links via cce:get
    }
  })
  it.each([
    '/backend-api/files/download/file_123',
    '/backend-api/files/download/file_../../me?post_id=&inline=false',
    '/backend-api/files/download/file_abcd?post_id=1&inline=false',
    '/backend-api/files/download/file_abcd?post_id=&inline=true',
    '/backend-api/files/download/file_abcd?conversation_id=../x&inline=false',
    '/backend-api/estuary/content?id=file_abcd',
  ])('rejects file path %s', (p) => {
    expect(isFileMetaPath(p)).toBe(false)
  })
  it('refuses to build file paths from invalid ids', () => {
    expect(() => paths.fileDownload('../me')).toThrow()
    expect(() => paths.fileDownload('file_abcd', 'not a uuid!')).toThrow()
  })
})

describe('parseRetryAfter', () => {
  it('handles seconds, dates and garbage', () => {
    expect(parseRetryAfter('30')).toBe(30_000)
    expect(parseRetryAfter('1.5')).toBe(1500)
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6_000)
    expect(parseRetryAfter(null)).toBeNull()
    expect(parseRetryAfter('soon')).toBeNull()
  })
})
