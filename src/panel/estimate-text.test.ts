import { describe, expect, it } from 'vitest'
import type { ChatRef } from '../export/types'
import { count, estimateText, type EstimateInput } from './estimate-text'

const chats = (n: number, from = 0): ChatRef[] => Array.from({ length: n }, (_, k) => ({ id: `c${from + k}`, title: `t${k}`, projectId: null, updateTime: 5 }))
const cachedAll = (list: ChatRef[]): Map<string, number> => new Map(list.map((c) => [c.id, 5]))
const base = (over: Partial<EstimateInput>): EstimateInput => ({ chats: [], cacheIndex: new Map(), counting: 0, uncounted: 0, delaySeconds: 0.5, quota: 200, finishAt: () => '17:40', ...over })

describe('estimate text', () => {
  it('everything cached: a few seconds, with thousands separators', () => {
    const list = chats(1091)
    expect(estimateText(base({ chats: list, cacheIndex: cachedAll(list) }))).toBe('All 1,091 chats come from the cache: a few seconds.')
    expect(estimateText(base({ chats: chats(1), cacheIndex: cachedAll(chats(1)) }))).toBe('The chat comes from the cache: a few seconds.')
  })

  it('never says "a few seconds" and "rough estimate" together', () => {
    const list = chats(1091)
    expect(estimateText(base({ chats: list, cacheIndex: cachedAll(list), uncounted: 2 }))).toBe(
      "1,091 chats come from the cache. The chats of 2 selected projects are counted when the export starts: if they're cached too, the export takes a few seconds.",
    )
    expect(estimateText(base({ chats: list, cacheIndex: cachedAll(list), counting: 1 }))).toBe('1,091 chats come from the cache. Counting the chats in 1 selected project…')
    expect(estimateText(base({ counting: 2 }))).toBe('Counting the chats in 2 selected projects…')
  })

  it('chats to fetch: allowance first, then the refill rate, with the end time', () => {
    const list = chats(1096)
    const index = cachedAll(chats(5))
    expect(estimateText(base({ chats: list, cacheIndex: index }))).toBe(
      "1,091 chats to fetch from ChatGPT, about 15 h 1 min: 197 quickly, then about 1 per minute (ChatGPT's limit). Done around 17:40. 5 come from the cache. You can pause and resume any time.",
    )
    expect(estimateText(base({ chats: chats(2), quota: 0 }))).toBe(
      "2 chats to fetch from ChatGPT, about 2 min: about 1 per minute (ChatGPT's limit, still refilling from the last export). Done around 17:40. You can pause and resume any time.",
    )
    expect(estimateText(base({ chats: chats(3), uncounted: 1 }))).toBe(
      '3 chats to fetch from ChatGPT, about 7 s. The chats of 1 selected project are counted when the export starts, so this is a rough estimate.',
    )
  })

  it('formats counts in English', () => {
    expect(count(1234567)).toBe('1,234,567')
  })
})
