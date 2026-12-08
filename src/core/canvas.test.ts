// Canvas documents: replaying create/update calls into the document text.
import { describe, expect, it } from 'vitest'
import { applyCanvasUpdate, canvasBlock, canvasCall, canvasLanguage, newCanvasState, pythonToJsRegex } from './canvas'

describe('canvasCall', () => {
  it('recognizes the canvas tools by suffix, whatever the namespace', () => {
    expect(canvasCall('canmore.create_textdoc')).toBe('create')
    expect(canvasCall('x7k.update_textdoc')).toBe('update')
    expect(canvasCall('canmore.comment_textdoc')).toBe('comment')
    expect(canvasCall('web.run')).toBeNull()
    expect(canvasCall('all')).toBeNull()
    expect(canvasCall(null)).toBeNull()
  })
})

describe('applyCanvasUpdate', () => {
  it('replaces the whole document for ".*"', () => {
    expect(applyCanvasUpdate('old\ntext', { pattern: '.*', multiple: false, replacement: 'new' })).toBe('new')
  })
  it('applies a Python-style regex once or everywhere, across lines', () => {
    expect(applyCanvasUpdate('a1 a2\na3', { pattern: 'a\\d', multiple: false, replacement: 'b' })).toBe('b a2\na3')
    expect(applyCanvasUpdate('a1 a2\na3', { pattern: 'a\\d', multiple: true, replacement: 'b' })).toBe('b b\nb')
    expect(applyCanvasUpdate('start\nmiddle\nend', { pattern: 'start.*end', multiple: false, replacement: 'x' })).toBe('x')
  })
  it('inserts the replacement literally ($ and backslashes stay)', () => {
    expect(applyCanvasUpdate('price', { pattern: 'price', multiple: false, replacement: 'cost: $1 \\n $&' })).toBe('cost: $1 \\n $&')
  })
  it('converts named groups and returns null when the edit cannot be replayed', () => {
    expect(pythonToJsRegex('(?P<x>a)(?P=x)\\A\\Z')).toBe('(?<x>a)\\k<x>^$')
    expect(applyCanvasUpdate('abc', { pattern: 'zzz', multiple: false, replacement: 'x' })).toBeNull()
    expect(applyCanvasUpdate('abc', { pattern: '(unclosed', multiple: false, replacement: 'x' })).toBeNull()
  })
})

describe('canvasBlock', () => {
  it('creates, then edits the same document', () => {
    const state = newCanvasState()
    const created = canvasBlock(state, 'create', JSON.stringify({ name: 'Plan', type: 'document', content: '# Plan\n\nStep 1' }))
    expect(created).toEqual({ type: 'canvas', action: 'created', title: 'Plan', docType: 'document', content: '# Plan\n\nStep 1' })
    const edited = canvasBlock(state, 'update', JSON.stringify({ updates: [{ pattern: 'Step 1', multiple: false, replacement: 'Step 1\nStep 2' }] }))
    expect(edited).toEqual({ type: 'canvas', action: 'edited', title: 'Plan', docType: 'document', content: '# Plan\n\nStep 1\nStep 2' })
  })
  it('marks an edit it cannot replay with content null, and later full rewrites recover', () => {
    const state = newCanvasState()
    canvasBlock(state, 'create', JSON.stringify({ name: 'app.py', type: 'code/python', content: 'print(1)' }))
    expect(canvasBlock(state, 'update', JSON.stringify({ updates: [{ pattern: 'nope', replacement: 'x' }] }))?.content).toBeNull()
    expect(canvasBlock(state, 'update', JSON.stringify({ updates: [{ pattern: '.*', replacement: 'print(2)' }] }))?.content).toBe('print(2)')
  })
  it('shows nothing for comments or unreadable arguments', () => {
    const state = newCanvasState()
    expect(canvasBlock(state, 'comment', JSON.stringify({ comments: [{ pattern: 'a', comment: 'b' }] }))).toBeNull()
    expect(canvasBlock(state, 'create', '{not json')).toBeNull()
    expect(canvasBlock(state, 'create', JSON.stringify({ name: 'no content' }))).toBeNull()
  })
  it('an edit without an earlier create only works as a full rewrite', () => {
    expect(canvasBlock(newCanvasState(), 'update', JSON.stringify({ updates: [{ pattern: '.*', replacement: 'all' }] }))?.content).toBe('all')
    expect(canvasBlock(newCanvasState(), 'update', JSON.stringify({ updates: [{ pattern: 'x', replacement: 'y' }] }))?.content).toBeNull()
  })
})

describe('canvasLanguage', () => {
  it('reads the language of code canvases only', () => {
    expect(canvasLanguage('code/python')).toBe('python')
    expect(canvasLanguage('code/c++')).toBe('c++')
    expect(canvasLanguage('document')).toBeNull()
    expect(canvasLanguage('code/py thon`')).toBeNull()
  })
})
