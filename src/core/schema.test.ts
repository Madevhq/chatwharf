import { describe, expect, it } from 'vitest'
import { EXPORT_SCHEMA_VERSION, GENERATOR_NAME } from './schema'

describe('export schema', () => {
  it('starts at version 1', () => {
    expect(EXPORT_SCHEMA_VERSION).toBe(1)
  })
  it('names the generator after the package', () => {
    expect(GENERATOR_NAME).toBe('chatwharf')
  })
})
