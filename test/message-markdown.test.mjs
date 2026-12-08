import assert from 'node:assert/strict'
import test from 'node:test'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import './source-imports.mjs'

function collectAstNodes(source) {
  const root = fromMarkdown(source, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })
  const nodes = []
  const walk = node => {
    nodes.push(node)
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child)
    }
  }
  walk(root)
  return nodes
}

const {
  canRenderMessageMarkdown,
  isSafeMarkdownLinkUrl,
  prepareSafeMessageMarkdown,
  stabilizeStreamingMarkdown,
} = await import('../src/message-markdown.ts')

test('isSafeMarkdownLinkUrl permits only explicit safe schemes or in-document anchors', () => {
  assert.equal(isSafeMarkdownLinkUrl('https://example.com/docs?q=1#top'), true)
  assert.equal(isSafeMarkdownLinkUrl('http://localhost:56804/manager'), true)
  assert.equal(isSafeMarkdownLinkUrl('mailto:user@example.com'), true)
  assert.equal(isSafeMarkdownLinkUrl('#section-2'), true)

  assert.equal(isSafeMarkdownLinkUrl('javascript:alert(1)'), false)
  assert.equal(isSafeMarkdownLinkUrl('JAVASCRIPT:alert(1)'), false)
  assert.equal(isSafeMarkdownLinkUrl('data:text/html,<script>alert(1)</script>'), false)
  assert.equal(isSafeMarkdownLinkUrl('vbscript:msgbox(1)'), false)
  assert.equal(isSafeMarkdownLinkUrl('file:///etc/passwd'), false)
  assert.equal(isSafeMarkdownLinkUrl('//evil.example/payload.js'), false)
  assert.equal(isSafeMarkdownLinkUrl('https://example.com/\nfoo'), false)
  assert.equal(isSafeMarkdownLinkUrl('relative/path.md'), false)
  assert.equal(isSafeMarkdownLinkUrl('   '), false)
})

test('stabilizeStreamingMarkdown balances unclosed fences and trailing inline backticks without mutating complete blocks', () => {
  assert.equal(
    stabilizeStreamingMarkdown('```ts\nconst x: Array<string> = []'),
    '```ts\nconst x: Array<string> = []\n```',
  )
  assert.equal(
    stabilizeStreamingMarkdown('~~~\nline 1\n'),
    '~~~\nline 1\n~~~',
  )
  const closed = '```ts\nconst x = 1\n```\nDone.'
  assert.equal(stabilizeStreamingMarkdown(closed), closed)

  assert.equal(
    stabilizeStreamingMarkdown('Check `src/chat-pane.tsx'),
    'Check `src/chat-pane.tsx`',
  )
  assert.equal(
    stabilizeStreamingMarkdown('Check `src/chat-pane.tsx` and done.'),
    'Check `src/chat-pane.tsx` and done.',
  )
})

test('prepareSafeMessageMarkdown preserves complex GFM while neutralizing raw HTML, image fetches, and unsafe links', () => {
  const complexGfm = [
    '# Summary',
    '',
    '- Parent item',
    '  - Nested item with `inline <Tag />`',
    '',
    '> Blockquote line',
    '',
    '| Name | Link |',
    '| --- | --- |',
    '| Docs | [CordisX](https://example.com/docs) |',
    '',
    '```ts',
    'type Box<T> = { value: T }',
    '```',
  ].join('\n')

  const clean = prepareSafeMessageMarkdown(complexGfm)
  assert.equal(clean.renderAsMarkdown, true)
  assert.equal(clean.source, complexGfm)

  // Streaming unclosed fenced TypeScript block with generics renders cleanly as Markdown.
  const streamingCode = 'Streaming:\n\n```tsx\nfunction View<T>(v: T) { return <div>{String(v)}</div>'
  const preparedStream = prepareSafeMessageMarkdown(streamingCode, { streaming: true })
  assert.equal(preparedStream.renderAsMarkdown, true)
  assert.ok(preparedStream.source.endsWith('\n```'))

  // Raw HTML is entity-escaped while surrounding Markdown remains formatted.
  const withRawHtml = 'Use **care** with <script>alert(1)</script> and <img src="https://evil.test/x.png" onerror="x">.'
  const safeHtml = prepareSafeMessageMarkdown(withRawHtml)
  assert.equal(safeHtml.renderAsMarkdown, true)
  assert.ok(safeHtml.source.includes('**care**'))
  assert.ok(!safeHtml.source.includes('<script>'))
  assert.ok(!safeHtml.source.includes('<img'))
  assert.ok(safeHtml.source.includes('&lt;script&gt;'))

  // Markdown images and image-badges never trigger remote media fetches.
  const withImages =
    'See ![diagram](https://evil.test/track.png) and [![build](https://evil.test/b.svg)](https://example.com).'
  const safeImages = prepareSafeMessageMarkdown(withImages)
  assert.equal(safeImages.renderAsMarkdown, true)
  assert.ok(!safeImages.source.includes('evil.test'))
  assert.ok(safeImages.source.includes('https://example.com'))

  // Unsafe link protocols and reference definitions never produce clickable links or definitions,
  // while preserving safe links and readable literal text without degrading security.
  const withUnsafeLinks = [
    'Click [here](javascript:alert(1)), [open](data:text/html,hi), <data:text/html,hi>,',
    'or [ref][bad], or visit [Docs](https://example.com/docs).',
    '',
    '[bad]: javascript:void(0)',
  ].join('\n')
  const safeLinks = prepareSafeMessageMarkdown(withUnsafeLinks)
  assert.equal(safeLinks.renderAsMarkdown, true)
  assert.ok(!safeLinks.source.includes('javascript:'))
  assert.ok(!safeLinks.source.includes('<data:'))
  assert.ok(!safeLinks.source.includes('(data:text/html'))

  const astNodes = collectAstNodes(safeLinks.source)
  const links = astNodes.filter(node => node.type === 'link')
  assert.deepEqual(links.map(node => node.url), ['https://example.com/docs'])
  assert.equal(astNodes.some(node => node.type === 'definition' || node.type === 'linkReference'), false)
  assert.equal(
    astNodes.some(node => node.type === 'html' || node.type === 'image' || node.type === 'imageReference'),
    false,
  )
  // Autolink <data:text/html,hi> is neutralized to inert plain text (not a link).
  assert.ok(astNodes.some(node => node.type === 'text' && node.value.includes('data:text/html,hi')))

  // Nested unsafe link smuggled inside raw HTML block fails closed to literal plain text.
  const smuggled = '<div>\n[trap](javascript:alert(1))\n</div>'
  const failedClosed = prepareSafeMessageMarkdown(smuggled)
  assert.equal(failedClosed.renderAsMarkdown, false)
  assert.equal(failedClosed.source, smuggled)

  // Empty and oversized inputs fail closed.
  assert.equal(prepareSafeMessageMarkdown('').renderAsMarkdown, false)
  assert.equal(prepareSafeMessageMarkdown('a'.repeat(64_001)).renderAsMarkdown, false)
})

test('canRenderMessageMarkdown remains strict for unrewritten source checks', () => {
  assert.equal(canRenderMessageMarkdown('Hello **world** with [link](https://example.com)'), true)
  assert.equal(canRenderMessageMarkdown('Hello <script>x</script>'), false)
  assert.equal(canRenderMessageMarkdown('![img](https://example.com/a.png)'), false)
  assert.equal(canRenderMessageMarkdown('[x](javascript:alert(1))'), false)
  assert.equal(canRenderMessageMarkdown(''), false)
})
