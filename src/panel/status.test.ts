import { describe, expect, it } from 'vitest'
import { counterText, pausedStatus, waitStatus, type WaitInfo } from './status'

const base: WaitInfo = { reason: 'rate-limit', secondsLeft: 47, at: '21:14:05', attempt: 1, counts: { done: 215, failed: 0, total: 423 }, running: true }

describe('waitStatus', () => {
  it('counts down with the next-try time and the saved count (screenshot 2026-12-02: static "Waiting 58 s" looked stuck)', () => {
    const t = waitStatus(base)
    expect(t).toContain('Next try in 47 s (at 21:14:05)')
    expect(t).toContain('215 of 423 chats saved so far')
    expect(t).toContain('Pause keeps everything')
  })
  it('makes repeated rate limits visible instead of showing the same text again', () => {
    expect(waitStatus({ ...base, attempt: 3 })).toContain('still asking us to slow down (wait 3 in a row)')
  })
  it('says when the request is being sent again', () => {
    expect(waitStatus({ ...base, secondsLeft: 0 }).split('\n')[0]).toBe('Asking ChatGPT again now…')
    expect(waitStatus({ ...base, reason: 'retry', secondsLeft: 0 }).split('\n')[0]).toBe('Retrying now…')
  })
  it('describes temporary errors as retries', () => {
    expect(waitStatus({ ...base, reason: 'retry', secondsLeft: 4, attempt: 2 }).split('\n')[0]).toBe('Temporary problem. Retrying in 4 s (retry 2).')
  })
  it('mentions failures and leaves out export hints while only loading the list', () => {
    expect(waitStatus({ ...base, counts: { done: 10, failed: 2, total: 20 } })).toContain('10 of 20 chats saved so far, 2 failed.')
    const listing = waitStatus({ ...base, counts: null, running: false })
    expect(listing).not.toContain('saved so far')
    expect(listing).not.toContain('Pause')
  })
})

describe('counterText', () => {
  it('shows downloaded of selected and the time of the last saved chat', () => {
    expect(counterText({ done: 224, failed: 0, total: 423 }, 0, '20:41:05')).toBe('224 of 423 downloaded · last saved 20:41:05')
  })
  it('shows failures and omits the time before the first chat of this run', () => {
    expect(counterText({ done: 10, failed: 2, total: 20 }, 0, null)).toBe('10 of 20 downloaded · 2 failed')
  })
  it('says what happens while the projects are still being listed', () => {
    expect(counterText({ done: 0, failed: 0, total: 0 }, 3, null)).toBe('Listing project chats… 3 projects to go')
    expect(counterText({ done: 0, failed: 0, total: 0 }, 1, null)).toBe('Listing project chats… 1 project to go')
  })
})

describe('pausedStatus', () => {
  it('says the progress is kept and only Discard deletes it', () => {
    const t = pausedStatus({ done: 215, failed: 1, total: 423 })
    expect(t).toContain('Paused: 215 of 423 chats are downloaded and kept (1 failed).')
    expect(t).toContain('Only Discard deletes them.')
  })
  it('handles a pause before any chat was listed', () => {
    expect(pausedStatus({ done: 0, failed: 0, total: 0 })).toContain('Paused while listing project chats. Nothing is lost.')
  })
})
