import './source-imports.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
export const Button = ({ children, variant, presentation, ...rest }) =>
  React.createElement('button', { type: 'button', 'data-variant': variant, 'data-presentation': presentation, ...rest }, children)
export const Icon = ({ name, className, ...rest }) =>
  React.createElement('span', { className, 'data-icon': name, ...rest })
export const Popover = ({ open, trigger, content }) =>
  React.createElement('div', null, trigger, open ? content : null)
export const MarkdownViewer = ({ source }) =>
  React.createElement('div', { 'data-markdown-source': String(source ?? '') }, String(source ?? ''))
`

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url.endsWith('/cordisx/dist/src/ui.js')) {
      return { format: 'module', source: CORDISX_UI_TEST_SHIM, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { messages } = await import('../src/locales.ts')
const { prepareSafeMessageMarkdown } = await import('../src/message-markdown.ts')
const {
  CollapsibleUserBubble,
  USER_BUBBLE_COLLAPSE_THRESHOLD_MOBILE_PX,
  USER_BUBBLE_COLLAPSE_THRESHOLD_PX,
  resolveUserBubbleCollapseThreshold,
  shouldCollapseUserBubble,
  shouldOpenFullscreenFromDoubleClick,
} = await import('../src/collapsible-user-bubble.tsx')
const { buildMessageContextMenuItems } = await import('../src/chat-context-menu-builders.tsx')
const { MessageActionBar } = await import('../src/message-action-bar.tsx')
const { MessageFullscreenModal } = await import('../src/message-fullscreen-modal.tsx')

const zh = messages(0)
const tZh = key => zh[key] ?? key

test('prepareSafeMessageMarkdown preserves single line breaks only when preserveLineBreaks is true', () => {
  const userSample = [
    '你看一下群里说的那个问题。',
    '',
    '我感觉原本的那个表格还是不太好用。',
    'https://bytedance.larkoffice.com/wiki/SG6awJ6qAiiRMpkK7fJcm4Q9nmh?table=tblLbhzvQsSr1cEc&view=vewpQL8Cch',
    '可能参考按照这个表格来弄一下比较好一些。',
  ].join('\n')

  // Default (assistant replies) keeps standard CommonMark soft-break behavior unchanged.
  const assistantRes = prepareSafeMessageMarkdown(userSample)
  assert.equal(assistantRes.renderAsMarkdown, true)
  assert.equal(assistantRes.source, userSample)

  // User bubbles turn single paragraph line breaks (including right after bare URLs) into hard breaks.
  const userRes = prepareSafeMessageMarkdown(userSample, { preserveLineBreaks: true })
  assert.equal(userRes.renderAsMarkdown, true)
  assert.equal(
    userRes.source,
    [
      '你看一下群里说的那个问题。',
      '',
      '我感觉原本的那个表格还是不太好用。  ',
      'https://bytedance.larkoffice.com/wiki/SG6awJ6qAiiRMpkK7fJcm4Q9nmh?table=tblLbhzvQsSr1cEc&view=vewpQL8Cch  ',
      '可能参考按照这个表格来弄一下比较好一些。',
    ].join('\n'),
  )

  // Fenced code blocks, inline code, tables, and explicit `[label](url)` links are untouched.
  const mixed = [
    'Line 1',
    'Line 2 with `a\nb`',
    'See [Docs](https://example.com/docs)',
    '',
    '```ts',
    'const a = 1',
    'const b = 2',
    '```',
    '',
    '| A | B |',
    '| --- | --- |',
    '| 1 | 2 |',
  ].join('\n')
  const mixedRes = prepareSafeMessageMarkdown(mixed, { preserveLineBreaks: true })
  assert.equal(mixedRes.renderAsMarkdown, true)
  assert.ok(mixedRes.source.includes('Line 1  \nLine 2'))
  assert.ok(mixedRes.source.includes('```ts\nconst a = 1\nconst b = 2\n```'))
  assert.ok(mixedRes.source.includes('| A | B |\n| --- | --- |\n| 1 | 2 |'))
  assert.ok(mixedRes.source.includes('[Docs](https://example.com/docs)'))

  // Already-escaped hard breaks (`  \n` or `\\\n`) are not double-transformed.
  const preHard = 'First  \nSecond\\\nThird'
  assert.equal(prepareSafeMessageMarkdown(preHard, { preserveLineBreaks: true }).source, preHard)
})

test('user bubble collapse thresholds and double-click fullscreen guards work accurately', () => {
  assert.equal(resolveUserBubbleCollapseThreshold(1280), USER_BUBBLE_COLLAPSE_THRESHOLD_PX)
  assert.equal(resolveUserBubbleCollapseThreshold(390), USER_BUBBLE_COLLAPSE_THRESHOLD_MOBILE_PX)

  assert.equal(shouldCollapseUserBubble(200), false)
  assert.equal(shouldCollapseUserBubble(280), false)
  assert.equal(shouldCollapseUserBubble(281), true)
  assert.equal(shouldCollapseUserBubble(241, USER_BUBBLE_COLLAPSE_THRESHOLD_MOBILE_PX), true)
  assert.equal(shouldCollapseUserBubble(Number.NaN), false)

  const makeTarget = matched => ({
    closest: selector => (matched ? { selector } : null),
  })
  assert.equal(shouldOpenFullscreenFromDoubleClick(makeTarget(false), false), true)
  assert.equal(shouldOpenFullscreenFromDoubleClick(makeTarget(false), true), false)
  assert.equal(shouldOpenFullscreenFromDoubleClick(makeTarget(true), false), false)
})

test('buildMessageContextMenuItems includes view-fullscreen for both user and assistant messages', () => {
  let called = 0
  for (const role of ['user-message', 'assistant-message']) {
    const items = buildMessageContextMenuItems({
      t: tZh,
      sessionRef: { providerId: 'openai', remoteSessionId: 's1' },
      turnId: 't1',
      itemId: `i-${role}`,
      role,
      body: 'Long message content',
      markdownBody: 'Long message content',
      busy: false,
      onCopy: () => {},
      onClearSelection: () => {},
      onViewFullscreen: () => {
        called += 1
      },
    })
    const entry = items.find(item => item.id === 'view-fullscreen')
    assert.ok(entry, `expected view-fullscreen in context menu for ${role}`)
    assert.equal(entry.label, '全屏查看')
    entry.onSelect()
  }
  assert.equal(called, 2)
})

test('MessageActionBar enables More menu with fullscreen option for both assistant and user messages', () => {
  for (const role of ['assistant-message', 'user-message']) {
    const html = renderToStaticMarkup(
      React.createElement(MessageActionBar, {
        t: tZh,
        body: 'Sample message body',
        role,
        disabled: false,
        onCopy: () => {},
        onViewFullscreen: () => {},
      }),
    )
    assert.ok(html.includes('aria-haspopup="menu"'), `expected More menu trigger for ${role}`)
    assert.ok(html.includes(tZh('message.more')), `expected More label for ${role}`)
  }
})

test('CollapsibleUserBubble and MessageFullscreenModal render accessible markup and CSS has no !important', async () => {
  const bubbleHtml = renderToStaticMarkup(
    React.createElement(
      CollapsibleUserBubble,
      {
        messageId: 'm1',
        expanded: false,
        onToggleExpanded: () => {},
        onOpenFullscreen: () => {},
        t: tZh,
      },
      React.createElement('div', null, 'Hello'),
    ),
  )
  assert.ok(bubbleHtml.includes('cx-user-bubble-collapsible'))
  assert.ok(bubbleHtml.includes('cx-user-bubble-body'))

  const modalHtml = renderToStaticMarkup(
    React.createElement(MessageFullscreenModal, {
      t: tZh,
      message: {
        id: 'm1',
        role: 'user-message',
        displayBody: 'Line A\nLine B',
        copyBody: 'Line A\nLine B',
        literal: false,
        originSummary: 'miniapp agent',
        timestampMs: Date.UTC(2026, 11, 30, 15, 0, 0),
      },
      onCopy: () => {},
      onClose: () => {},
    }),
  )
  assert.ok(modalHtml.includes('role="dialog"'))
  assert.ok(modalHtml.includes('aria-modal="true"'))
  assert.ok(modalHtml.includes('data-action="fullscreen-copy"'))
  assert.ok(modalHtml.includes('data-action="fullscreen-close"'))
  assert.ok(modalHtml.includes('Line A  \nLine B'))

  const assistantModalHtml = renderToStaticMarkup(
    React.createElement(MessageFullscreenModal, {
      t: tZh,
      message: {
        id: 'm2',
        role: 'assistant-message',
        displayBody: 'Line A\nLine B',
        copyBody: 'Line A\nLine B',
        literal: false,
      },
      onCopy: () => {},
      onClose: () => {},
    }),
  )
  assert.ok(assistantModalHtml.includes(tZh('message.fullscreen.title.assistant')))
  assert.ok(!assistantModalHtml.includes('Line A  \nLine B'))

  const [collapseCss, fullscreenCss, interactionsCss, multiselectCss] = await Promise.all([
    readFile(new URL('../src/message-bubble-collapse.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-fullscreen.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-interactions.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-multiselect.css', import.meta.url), 'utf8'),
  ])
  assert.equal(collapseCss.includes('!important'), false)
  assert.equal(fullscreenCss.includes('!important'), false)
  assert.ok(collapseCss.includes('@media (max-width: 640px)'))
  assert.ok(fullscreenCss.includes('@media (max-width: 640px)'))
  assert.ok(fullscreenCss.includes('100dvh'))
  assert.ok(fullscreenCss.includes('safe-area-inset-bottom'))
  assert.ok(collapseCss.includes('align-self: flex-end;'))
  assert.ok(collapseCss.includes('align-items: flex-end;'))
  assert.match(collapseCss, /\.cx-user-bubble-body\s*\{[^}]*max-width:\s*100%;/)
  assert.ok(interactionsCss.includes('.cx-chat-message[data-role="user-message"] > .cx-user-bubble-collapsible'))
  assert.ok(multiselectCss.includes('.cx-msg-select-content[data-role="user-message"] > .cx-user-bubble-collapsible'))
})
