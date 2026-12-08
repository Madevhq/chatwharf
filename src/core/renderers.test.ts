// Golden-file tests on the committed synthetic fixture, plus security checks for the HTML output.
import { describe, expect, it } from 'vitest'
import { SYNTHETIC } from '../../test/fixtures/synthetic'
import { convertConversation } from './index'
import { escapeHtml, markdownToHtml } from './html'

const CTX = { projectName: 'Synthetic Project', accountFingerprint: 'acct_0123456789abcdef', accountLabel: 'Personal', exportedAt: '2027-01-15T09:00:00.000Z' }
const r = convertConversation(SYNTHETIC, CTX)

describe('Markdown link destinations', () => {
  it('keeps our angle-bracket link destinations but still escapes HTML', async () => {
    const { mdSafe } = await import('./render-common')
    expect(mdSafe('See ([Site](<https://a.example/x?y=1>)) now')).toBe('See ([Site](<https://a.example/x?y=1>)) now')
    expect(mdSafe('[a](<img src=x onerror=alert(1)>)')).toBe('[a](&lt;img src=x onerror=alert(1)>)')
    expect(mdSafe('[a](<https://x.example/ <img src=x>)')).toBe('[a](&lt;https://x.example/ &lt;img src=x>)')
    expect(mdSafe('<https://bare.example> and <b>x</b>')).toBe('&lt;https://bare.example> and &lt;b>x&lt;/b>')
    expect(mdSafe('[a](<javascript:alert(1)>)')).toBe('[a](#unsafe-link-removed)')
  })
})

describe('golden files', () => {
  it('Markdown', async () => {
    await expect(r.markdown).toMatchFileSnapshot('../../test/golden/synthetic.md')
  })
  it('HTML', async () => {
    await expect(r.html).toMatchFileSnapshot('../../test/golden/synthetic.html')
  })
  it('Open WebUI', async () => {
    await expect(JSON.stringify(r.openwebui, null, 2) + '\n').toMatchFileSnapshot('../../test/golden/synthetic.openwebui.json')
  })
  it('raw JSON is lossless', () => {
    expect(JSON.parse(r.raw)).toEqual(JSON.parse(JSON.stringify(SYNTHETIC)))
  })
})

describe('HTML safety', () => {
  it('contains no executable content', () => {
    expect(r.html).not.toMatch(/<script/i)
    expect(r.html).not.toMatch(/<[^>]*\son[a-z]+=/i) // no event-handler attribute inside a tag (escaped text is fine)
    expect(r.html).not.toMatch(/href="javascript:/i)
    expect(r.html).not.toMatch(/<img\b/i) // remote images become links
    expect(r.html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"`)
  })
  it('shows user HTML as text', () => {
    expect(r.html).toContain('Describe &lt;script&gt;alert(1)&lt;/script&gt; this')
  })
  it('escapes raw HTML inside assistant Markdown and drops unsafe links', () => {
    const html = markdownToHtml('a <img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](data:text/html,hi) [ok](https://ok.example/)')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('href="javascript')
    expect(html).not.toContain('href="data:')
    expect(html).toContain('<a href="https://ok.example/" rel="noopener noreferrer nofollow">ok</a>')
  })
  it('escapes attribute values in meta tags', () => {
    const evil = convertConversation({ ...SYNTHETIC, title: '"><script>x</script>' }, { ...CTX, projectName: '" onload="x' })
    expect(evil.html).not.toContain('<script>x')
    expect(evil.html).not.toContain('" onload="x')
    expect(escapeHtml(`<a href="x">'`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;')
  })
})

describe('Open WebUI entry', () => {
  const e = r.openwebui
  it('is one linear chain ending at currentId', () => {
    const msgs = e.chat.messages
    msgs.forEach((m, i) => {
      expect(m.parentId).toBe(i === 0 ? null : msgs[i - 1]!.id)
      expect(m.childrenIds).toEqual(i === msgs.length - 1 ? [] : [msgs[i + 1]!.id])
      expect(e.chat.history.messages[m.id]).toEqual(m)
    })
    expect(e.chat.history.currentId).toBe(msgs[msgs.length - 1]!.id)
  })
  it('carries the exact project metadata and the account fingerprint', () => {
    expect(e.meta.tags).toEqual(['Synthetic Project', 'chatgpt-import'])
    expect(e.meta.chatgpt).toEqual({
      schemaVersion: 1,
      accountFingerprint: 'acct_0123456789abcdef',
      conversationId: '00000000-0000-4000-8000-000000000001',
      projectId: 'g-p-test0000000000000000000000000001',
      projectName: 'Synthetic Project',
      exportedAt: '2027-01-15T09:00:00.000Z',
    })
    expect(e.created_at).toBe(1_800_000_000)
    expect(e.folder_id).toBeNull()
  })
})

describe('Markdown safety', () => {
  it('shows HTML tags literally outside code and removes script links', async () => {
    const { mdSafe } = await import('./render-common')
    expect(mdSafe('a <script>x</script> `<b>` [y](javascript:alert(1))\n```\n<keep>\n```')).toBe(
      'a &lt;script>x&lt;/script> `<b>` [y](#unsafe-link-removed)\n```\n<keep>\n```',
    )
    expect(r.markdown).not.toContain('<script>')
    expect(r.markdown).not.toContain('javascript:')
    expect(r.markdown).toContain('[image: remote](https://example.com/x.png)')
    expect(JSON.stringify(r.openwebui)).not.toContain('<img src=x')
  })
})
