import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const MarkdownEditor = ({
  value,
  onValueChange,
  embedded: _embedded,
  inlineReplacements,
  onInlineReplacementHover: _onHover,
  onInlineReplacementClick: _onClick,
  onInlineReplacementRemove: _onRemove,
  ...props
}) => React.createElement('textarea', {
  ...props,
  'data-inline-replacements': inlineReplacements ? JSON.stringify(inlineReplacements) : undefined,
  value,
  onChange: e => onValueChange(e.target.value),
})
export const MarkdownViewer = ({ source }) => React.createElement('div', { className: 'cxr-ui-markdown' }, source)
export const Popover = ({ trigger, content, open, className }) => React.createElement('div', { className }, trigger, open ? content : null)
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
const { ChatComposerQuoteSurface } = await import('../src/composer-quote-chips.tsx')
const { CreateComposer } = await import('../src/create-composer.tsx')
const { MessageContent } = await import('../src/message-content.tsx')

const {
  buildInlineQuoteLabel,
  buildInlineQuoteTitle,
  buildQuoteInlineReplacements,
  buildSentQuoteDisplayLabel,
  extractInlineQuoteTokenIds,
  findInlineQuoteTokens,
  formatInlineQuoteToken,
  hydrateInlineQuoteTokens,
  INLINE_QUOTE_LABEL_MAX_CHARS,
  insertInlineQuoteTokens,
  isMcpAppContextChip,
  rememberQuoteInUndoCache,
  removeInlineQuoteToken,
  SENT_QUOTE_DISPLAY_MAX_COLUMNS,
  serializeInlineDraftWithQuotes,
  syncQuotesWithDraftText,
} = await import('../src/inline-quote-tokens.ts')
const {
  composeOutgoingDraftWithQuotes,
  createQuoteChip,
  parseSentQuoteEnvelope,
  parseSentQuoteMessage,
} = await import('../src/quote-attachment.ts')

const makeQuote = (overrides = {}) =>
  createQuoteChip({
    id: 'q-1',
    excerpt: '预览，正在核对它是否只在 Verify 集合中生效',
    roleLabel: '助手',
    turnId: 'turn-1',
    messageId: 'msg-1',
    ...overrides,
  })

test('insertInlineQuoteTokens inserts at start, middle, and end with smart single-space separation and exact inlineReplacements', () => {
  const q1 = makeQuote({ id: 'q-1', excerpt: '请检查 Verify 集合状态以及边界条件' })
  const token1 = formatInlineQuoteToken('q-1')

  // 1. Insert into empty draft -> caret immediately after token.
  const emptyInsert = insertInlineQuoteTokens('', { start: 0, end: 0 }, ['q-1'])
  assert.equal(emptyInsert.text, token1)
  assert.equal(emptyInsert.caret, token1.length)

  // 2. Insert at start of existing text -> single trailing space, caret immediately after token.
  const startInsert = insertInlineQuoteTokens('后面的文字', { start: 0, end: 0 }, ['q-1'])
  assert.equal(startInsert.text, `${token1} 后面的文字`)
  assert.equal(startInsert.caret, token1.length)

  // 3. Insert in middle of text without surrounding spaces -> spaces on both sides, caret after token.
  const middleInsert = insertInlineQuoteTokens('前面文字后面文字', { start: 4, end: 4 }, ['q-1'])
  assert.equal(middleInsert.text, `前面文字 ${token1} 后面文字`)
  assert.equal(middleInsert.caret, 5 + token1.length)

  // 4. Insert in middle when space already exists -> no duplicate spaces.
  const spacedMiddle = insertInlineQuoteTokens('前面文字 后面文字', { start: 5, end: 5 }, ['q-1'])
  assert.equal(spacedMiddle.text, `前面文字 ${token1} 后面文字`)
  assert.equal(spacedMiddle.caret, 5 + token1.length)

  // 5. Insert at end of text -> single leading space, caret immediately after token.
  const endInsert = insertInlineQuoteTokens('前面的文字', { start: 5, end: 5 }, ['q-1'])
  assert.equal(endInsert.text, `前面的文字 ${token1}`)
  assert.equal(endInsert.caret, 6 + token1.length)

  // 6. Compute exact [start, end] UTF-16 offsets and atomic pill metadata.
  const replacements = buildQuoteInlineReplacements(middleInsert.text, [q1])
  assert.equal(replacements.length, 1)
  const pill = replacements[0]
  assert.equal(pill.id, 'q-1')
  assert.equal(pill.start, 5)
  assert.equal(pill.end, 5 + token1.length)
  assert.equal(middleInsert.text.slice(pill.start, pill.end), token1)
  assert.equal(pill.prefix, '❝')
  assert.equal(pill.tone, 'quote')
  assert.equal(pill.interaction, 'atomic')
  assert.equal(pill.removable, false)
  assert.equal(pill.label, buildInlineQuoteLabel(q1.fullText))
  assert.ok(pill.label.length <= INLINE_QUOTE_LABEL_MAX_CHARS)
  assert.equal(pill.title, buildInlineQuoteTitle(q1))
})

test('multiple quotes interleaved with text produce exact non-overlapping inlineReplacements and preserve order', () => {
  const q1 = makeQuote({ id: 'q-a', excerpt: '第一段引用原文', roleLabel: '助手', turnId: 't-1' })
  const q2 = makeQuote({
    id: 'q-b',
    excerpt: '第二段引用原文，带多行\n内容与来源',
    roleLabel: '用户',
    originSummary: 'codex · main',
    turnId: 't-2',
  })

  const step1 = insertInlineQuoteTokens('对比和的差异', { start: 2, end: 2 }, ['q-a'])
  assert.equal(step1.text, '对比 [[quote:q-a]] 和的差异')

  const afterHe = step1.text.indexOf('和') + 1
  const step2 = insertInlineQuoteTokens(step1.text, { start: afterHe, end: afterHe }, ['q-b'])
  assert.equal(step2.text, '对比 [[quote:q-a]] 和 [[quote:q-b]] 的差异')

  const replacements = buildQuoteInlineReplacements(step2.text, [q1, q2])
  assert.equal(replacements.length, 2)
  assert.equal(replacements[0].id, 'q-a')
  assert.equal(step2.text.slice(replacements[0].start, replacements[0].end), '[[quote:q-a]]')
  assert.equal(replacements[1].id, 'q-b')
  assert.equal(step2.text.slice(replacements[1].start, replacements[1].end), '[[quote:q-b]]')
  assert.ok(replacements[0].end < replacements[1].start)

  // Batch insert into empty draft separates adjacent tokens with a single space.
  const batch = insertInlineQuoteTokens('', { start: 0, end: 0 }, ['q-a', 'q-b'])
  assert.equal(batch.text, '[[quote:q-a]] [[quote:q-b]]')
  assert.equal(batch.caret, batch.text.length)

  // Random user-typed token with unknown ID is NOT matched as a pill.
  const unknownMatches = findInlineQuoteTokens('literal [[quote:not-registered]] text', [q1])
  assert.equal(unknownMatches.length, 0)
})

test('atomic deletion prunes metadata into undo cache and Cmd+Z Undo restores both token and quote pill cleanly', () => {
  const q1 = makeQuote({ id: 'q-1', excerpt: '被引用的核心结论' })
  const q2 = makeQuote({ id: 'q-2', excerpt: '第二条补充引用', turnId: 'turn-2' })
  const mcpChip = createQuoteChip({
    id: 'mcp-1',
    excerpt: 'Selected sprint: Q1',
    roleLabel: 'MCP App · Task Board',
    originSummary: 'mcp-app:tasks/open_board',
  })
  assert.equal(isMcpAppContextChip(mcpChip), true)
  assert.equal(isMcpAppContextChip(q1), false)

  const undoCache = new Map()
  const initialDraft = '前文 [[quote:q-1]] 中间 [[quote:q-2]] 后文'
  let activeQuotes = [mcpChip, q1, q2]

  // 1. Simulate Shikitor atomic Backspace deleting [3, 16] ("[[quote:q-1]]").
  const afterBackspace = '前文  中间 [[quote:q-2]] 后文'
  const pruned = syncQuotesWithDraftText(afterBackspace, activeQuotes, undoCache)
  assert.equal(pruned.changed, true)
  assert.deepEqual(
    pruned.quotes.map(q => q.id),
    ['mcp-1', 'q-2'],
  )
  assert.equal(undoCache.has('q-1'), true)
  activeQuotes = pruned.quotes

  // 2. Simulate Cmd+Z Undo restoring "[[quote:q-1]]" back into draft text.
  const restored = syncQuotesWithDraftText(initialDraft, activeQuotes, undoCache)
  assert.equal(restored.changed, true)
  assert.deepEqual(
    restored.quotes.map(q => q.id),
    ['mcp-1', 'q-1', 'q-2'],
  )
  const restoredPills = buildQuoteInlineReplacements(initialDraft, restored.quotes)
  assert.equal(restoredPills.length, 2)
  assert.equal(restoredPills[0].id, 'q-1')
  assert.equal(restoredPills[1].id, 'q-2')

  // 3. Re-syncing unchanged text preserves referential stability.
  const stable = syncQuotesWithDraftText(initialDraft, restored.quotes, undoCache)
  assert.equal(stable.changed, false)
  assert.equal(stable.quotes, restored.quotes)

  // 4. Undo cache stays bounded cleanly.
  const smallCache = new Map()
  for (let i = 0; i < 6; i += 1) {
    rememberQuoteInUndoCache(smallCache, makeQuote({ id: `c-${i}`, excerpt: `Body ${i}` }), 3)
  }
  assert.deepEqual([...smallCache.keys()], ['c-3', 'c-4', 'c-5'])
})

test('removeInlineQuoteToken removes exact token and cleans adjacent spacing without corrupting newlines', () => {
  // Single token alone -> empty string.
  assert.deepEqual(removeInlineQuoteToken('[[quote:q-1]]', 'q-1'), {
    text: '',
    caret: 0,
    removed: true,
  })

  // Middle token with spaces on both sides -> collapses double space to single space.
  assert.deepEqual(removeInlineQuoteToken('前面的文字 [[quote:q-1]] 后面的文字', 'q-1'), {
    text: '前面的文字 后面的文字',
    caret: 6,
    removed: true,
  })

  // Trailing token -> trims dangling space before token.
  assert.deepEqual(removeInlineQuoteToken('前面的文字 [[quote:q-1]]', 'q-1'), {
    text: '前面的文字',
    caret: 5,
    removed: true,
  })

  // Leading token -> trims dangling space after token.
  assert.deepEqual(removeInlineQuoteToken('[[quote:q-1]] 后面的文字', 'q-1'), {
    text: '后面的文字',
    caret: 0,
    removed: true,
  })

  // Adjacent tokens -> removing first or second leaves clean surviving token.
  assert.deepEqual(removeInlineQuoteToken('[[quote:q-1]] [[quote:q-2]]', 'q-1'), {
    text: '[[quote:q-2]]',
    caret: 0,
    removed: true,
  })
  assert.deepEqual(removeInlineQuoteToken('[[quote:q-1]] [[quote:q-2]]', 'q-2'), {
    text: '[[quote:q-1]]',
    caret: 13,
    removed: true,
  })

  // Preserves newlines when token is on its own line or after a newline.
  assert.deepEqual(removeInlineQuoteToken('第一行\n[[quote:q-1]] 后文', 'q-1'), {
    text: '第一行\n后文',
    caret: 4,
    removed: true,
  })

  // Missing token -> no-op.
  assert.deepEqual(removeInlineQuoteToken('普通文本', 'q-missing'), {
    text: '普通文本',
    caret: 4,
    removed: false,
  })
})

test('hydrateInlineQuoteTokens seeds tokens for pre-seeded or legacy user quotes while skipping MCP App context chips', () => {
  const q1 = makeQuote({ id: 'q-1', excerpt: '引用一' })
  const q2 = makeQuote({ id: 'q-2', excerpt: '引用二', turnId: 't-2' })
  const mcpChip = createQuoteChip({
    id: 'mcp-1',
    excerpt: 'App context',
    roleLabel: 'MCP App',
    originSummary: 'mcp-app:board/view',
  })

  const hydrated = hydrateInlineQuoteTokens('补充问题', [mcpChip, q1, q2])
  assert.equal(hydrated.hydrated, true)
  assert.equal(hydrated.text, '[[quote:q-1]] [[quote:q-2]] 补充问题')
  assert.deepEqual(extractInlineQuoteTokenIds(hydrated.text), ['q-1', 'q-2'])

  // Already hydrated -> idempotent no-op.
  const secondPass = hydrateInlineQuoteTokens(hydrated.text, [mcpChip, q1, q2])
  assert.equal(secondPass.hydrated, false)
  assert.equal(secondPass.text, hydrated.text)
})

test('serializeInlineDraftWithQuotes and parseSentQuoteMessage preserve exact before/after text order with zero token leakage', () => {
  const q1 = makeQuote({ id: 'q-1', excerpt: '第一行引用\n第二行引用', roleLabel: '助手' })
  const q2 = makeQuote({
    id: 'q-2',
    excerpt: 'Verify 集合状态已更新',
    roleLabel: '用户',
    originSummary: 'codex · main',
    turnId: 'turn-2',
  })
  const mcpChip = createQuoteChip({
    id: 'mcp-1',
    excerpt: 'Sprint Q1 selected',
    roleLabel: 'MCP App · Tasks',
    originSummary: 'mcp-app:tasks/board',
  })

  // 1. Text BEFORE + inline quote + text AFTER preserves exact order with zero raw token leakage.
  const beforeAfterDraft = '前面的文字 [[quote:q-1]] 后面的文字'
  const serializedBeforeAfter = serializeInlineDraftWithQuotes(beforeAfterDraft, [q1])
  assert.equal(
    serializedBeforeAfter,
    '前面的文字\n\n> [助手]\n> 第一行引用\n> 第二行引用\n\n后面的文字',
  )
  assert.doesNotMatch(serializedBeforeAfter, /\[\[quote:/u)

  // Round-trip via parseSentQuoteMessage preserves exact ordered segments!
  const parsedBeforeAfter = parseSentQuoteMessage(serializedBeforeAfter)
  assert.equal(parsedBeforeAfter.quotes.length, 1)
  assert.equal(parsedBeforeAfter.quotes[0].roleLabel, '助手')
  assert.equal(parsedBeforeAfter.quotes[0].fullText, '第一行引用\n第二行引用')
  assert.equal(parsedBeforeAfter.bodyText, '前面的文字\n\n后面的文字')
  assert.deepEqual(parsedBeforeAfter.segments, [
    { kind: 'text', text: '前面的文字' },
    { kind: 'quote', quote: parsedBeforeAfter.quotes[0] },
    { kind: 'text', text: '后面的文字' },
  ])

  // 2. Multiple quotes interleaved with text.
  const interleaved = '关于 [[quote:q-1]] 以及 [[quote:q-2]] 请帮我对比'
  const composed = composeOutgoingDraftWithQuotes({
    draft: { text: interleaved, note: '' },
    quotes: [q1, q2],
  })
  assert.equal(composed.ok, true)
  assert.equal(
    composed.source.text,
    '关于\n\n> [助手]\n> 第一行引用\n> 第二行引用\n\n以及\n\n> [用户 · codex · main]\n> Verify 集合状态已更新\n\n请帮我对比',
  )
  assert.doesNotMatch(composed.source.text, /\[\[quote:/u)

  const parsedInterleaved = parseSentQuoteMessage(composed.source.text)
  assert.equal(parsedInterleaved.quotes.length, 2)
  assert.deepEqual(
    parsedInterleaved.segments.map(seg => (seg.kind === 'text' ? seg.text : `[Q:${seg.quote.roleLabel}]`)),
    ['关于', '[Q:助手]', '以及', '[Q:用户 · codex · main]', '请帮我对比'],
  )

  // 3. Quotes-only draft serializes cleanly with no stray whitespace or tokens.
  const quotesOnly = serializeInlineDraftWithQuotes('[[quote:q-1]] [[quote:q-2]]', [q1, q2])
  assert.equal(
    quotesOnly,
    '> [助手]\n> 第一行引用\n> 第二行引用\n\n> [用户 · codex · main]\n> Verify 集合状态已更新',
  )
  assert.equal(parseSentQuoteEnvelope(quotesOnly).bodyText, '')
  assert.equal(parseSentQuoteEnvelope(quotesOnly).quotes.length, 2)

  // 4. Untokenized MCP App context chip prepends cleanly alongside inline user quote.
  const mixed = serializeInlineDraftWithQuotes('前文 [[quote:q-1]] 后文', [mcpChip, q1])
  assert.equal(
    mixed,
    '> [MCP App · Tasks · mcp-app:tasks/board]\n> Sprint Q1 selected\n\n前文\n\n> [助手]\n> 第一行引用\n> 第二行引用\n\n后文',
  )

  // 5. Fenced code blocks containing `> [Label]` are NOT misparsed as sent quotes.
  const fencedExample = '示例代码：\n```markdown\n> [助手]\n> 这不是引用\n```'
  const parsedFenced = parseSentQuoteMessage(fencedExample)
  assert.equal(parsedFenced.quotes.length, 0)
  assert.equal(parsedFenced.bodyText, fencedExample)
})

test('source contract: zero user quote chips in attachment tray; ChatPane and CreateComposer wire inlineReplacements + hover preview', async () => {
  const [chatPaneSrc, createComposerSrc, quoteChipsSrc, overviewSrc, chipsCss] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-quote-chips.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-quote-chips.css', import.meta.url), 'utf8'),
  ])

  // ChatPane must NOT pass user quotes into ComposerQuoteChips tray; only appContextChips are passed to ChatComposerQuoteSurface.
  assert.doesNotMatch(chatPaneSrc, /<ComposerQuoteChips\b/u)
  assert.match(chatPaneSrc, /appContextChips=\{composerQuotes\.appContextChips\}/u)
  assert.match(chatPaneSrc, /inlineReplacements=\{composerQuotes\.inlineReplacements\}/u)
  assert.match(chatPaneSrc, /onInlineReplacementHover=\{quotePreview\.onInlineReplacementHover\}/u)
  assert.match(chatPaneSrc, /onInlineReplacementClick=\{quoteJump\.handleInlineQuoteClick\}/u)
  assert.match(chatPaneSrc, /onJumpToQuote=\{quoteJump\.jumpToSentQuote\}/u)
  assert.match(chatPaneSrc, /onInlineReplacementRemove=\{composerQuotes\.handleRemoveQuote\}/u)
  assert.match(chatPaneSrc, /composerQuotes\.syncWithDraftText\(/u)

  // CreateComposer must NOT render ComposerQuoteChips in the attachment tray; it wires inlineReplacements + preview popover.
  assert.doesNotMatch(createComposerSrc, /<ComposerQuoteChips\b/u)
  assert.match(createComposerSrc, /<InlineQuotePreviewPopover\b/u)
  assert.match(createComposerSrc, /inlineReplacements=\{createInlineQuotes\.inlineReplacements\}/u)
  assert.match(createComposerSrc, /onInlineReplacementHover=\{createInlineQuotes\.preview\.onInlineReplacementHover\}/u)
  assert.match(createComposerSrc, /onInlineReplacementClick=\{createInlineQuotes\.preview\.onInlineReplacementClick\}/u)
  assert.match(createComposerSrc, /onInlineReplacementRemove=\{createInlineQuotes\.handleRemoveInlineQuote\}/u)
  assert.match(createComposerSrc, /createInlineQuotes\.syncWithDraftText\(/u)

  // OverviewPage hydrates inline quote tokens when starting a new chat with quotes.
  assert.match(overviewSrc, /hydrateInlineQuoteTokens\(/u)

  // Preview popover never steals focus (no autoFocus / .focus() call) and uses read-only copy.
  assert.match(quoteChipsSrc, /InlineQuotePreviewPopover/u)
  assert.match(quoteChipsSrc, /data-inline-anchor=/u)
  assert.match(quoteChipsSrc, /引用 · 只读/u)

  // File size & CSS governance checks.
  assert.ok(chatPaneSrc.split('\n').length <= 1000, `chat-pane.tsx exceeded 1000L: ${chatPaneSrc.split('\n').length}`)
  assert.ok(
    overviewSrc.split('\n').length <= 1000,
    `overview-page.tsx exceeded 1000L: ${overviewSrc.split('\n').length}`,
  )
  assert.doesNotMatch(chipsCss, /!important/u)
  assert.doesNotMatch(chipsCss, /\.cxr-/u)
})

test('SSR rendering: zero user quote chips in attachment tray; MarkdownEditor receives atomic inlineReplacements and preview popover renders read-only full text', () => {
  const dictZh = messages(0)
  const tZh = key => dictZh[key] ?? key
  const q1 = makeQuote({ id: 'q-ssr-1', excerpt: '这是一条被引用的完整消息内容', roleLabel: '助手' })
  const mcpChip = createQuoteChip({
    id: 'mcp-ssr-1',
    excerpt: 'Sprint Q2 board selection',
    roleLabel: 'MCP App · Tasks',
    originSummary: 'mcp-app:tasks/board',
  })

  // 1. CreateComposer with an inline quote passes exact inlineReplacements into MarkdownEditor and renders ZERO tray chips.
  const draftText = '前面的文字 [[quote:q-ssr-1]] 后面的文字'
  const createHtml = renderToStaticMarkup(
    React.createElement(CreateComposer, {
      t: tZh,
      models: [{ ref: { providerId: 'codex', modelId: 'gpt-5.4' }, hostId: 'host-local', features: [] }],
      providerFilter: 'codex',
      setProviderFilter: () => {},
      chosen: JSON.stringify(['host-local', 'codex', 'gpt-5.4']),
      setChosen: () => {},
      selectedModel: { ref: { providerId: 'codex', modelId: 'gpt-5.4' }, hostId: 'host-local', features: [] },
      choices: { effort: '', fastMode: false, mcpOnly: false },
      setChoices: () => {},
      cwd: '',
      setCwd: () => {},
      draft: { text: draftText, note: '' },
      onDraftChange: () => {},
      quotes: [q1],
      onQuotesChange: () => {},
      filesController: {
        files: [],
        readyStagedAttachments: [],
        rejections: [],
        disabledPasteNames: [],
        pasteRejectionBlocked: false,
        reading: false,
        sendEvaluation: { allowed: true },
        capability: { canSelectText: true, acceptAttr: '*/*' },
        inputRef: { current: null },
        handlePaste: () => {},
        handleFileInputChange: () => {},
        openFilePicker: () => {},
        removeFile: () => {},
        dismissNotices: () => {},
      },
      busy: false,
      pending: false,
      canCreateAndSend: true,
      onSend: () => {},
    }),
  )
  assert.doesNotMatch(createHtml, /cx-quote-chips-bar/u)
  assert.doesNotMatch(createHtml, /cx-quote-chip-wrap/u)
  const attrMatch = /data-inline-replacements="([^"]+)"/u.exec(createHtml)
  assert.ok(attrMatch, 'MarkdownEditor should receive inlineReplacements prop')
  const parsedReplacements = JSON.parse(attrMatch[1].replace(/&quot;/gu, '"'))
  assert.equal(parsedReplacements.length, 1)
  assert.equal(parsedReplacements[0].id, 'q-ssr-1')
  assert.equal(parsedReplacements[0].start, 6)
  assert.equal(parsedReplacements[0].end, 6 + '[[quote:q-ssr-1]]'.length)
  assert.equal(parsedReplacements[0].interaction, 'atomic')
  assert.equal(parsedReplacements[0].tone, 'quote')
  assert.equal(parsedReplacements[0].prefix, '❝')
  assert.equal(parsedReplacements[0].removable, false)

  // 2. ChatComposerQuoteSurface renders zero tray chips when appContextChips is empty, and shows read-only preview popover when hovered.
  const surfaceNoAppHtml = renderToStaticMarkup(
    React.createElement(ChatComposerQuoteSurface, {
      t: tZh,
      appContextChips: [],
      preview: {
        activeChip: q1,
        activeRect: undefined,
        isPinned: false,
        popoverRef: { current: null },
        onInlineReplacementHover: () => {},
        onInlineReplacementClick: () => {},
        keepOpen: () => {},
        scheduleClose: () => {},
        close: () => {},
      },
      onRemove: () => {},
    }),
  )
  assert.doesNotMatch(surfaceNoAppHtml, /cx-quote-chips-bar/u)
  assert.match(surfaceNoAppHtml, /cx-quote-preview-popover/u)
  assert.match(surfaceNoAppHtml, /引用 · 只读/u)
  assert.match(surfaceNoAppHtml, /这是一条被引用的完整消息内容/u)

  // 3. ChatComposerQuoteSurface preserves MCP App ui/update-model-context chips in the strip.
  const surfaceWithAppHtml = renderToStaticMarkup(
    React.createElement(ChatComposerQuoteSurface, {
      t: tZh,
      appContextChips: [mcpChip],
      preview: {
        activeChip: undefined,
        activeRect: undefined,
        isPinned: false,
        popoverRef: { current: null },
        onInlineReplacementHover: () => {},
        onInlineReplacementClick: () => {},
        keepOpen: () => {},
        scheduleClose: () => {},
        close: () => {},
      },
      onRemove: () => {},
    }),
  )
  assert.match(surfaceWithAppHtml, /cx-quote-chips-bar/u)
  assert.match(surfaceWithAppHtml, /Sprint Q2 board selection/u)

  // 4. Sent user messages render collapsed SentQuoteChips in exact segment order when parseSentQuotes is enabled,
  //    while leaving assistant messages (parseSentQuotes=false) and plain blockquotes untouched.
  const sentHtml = renderToStaticMarkup(
    React.createElement(MessageContent, {
      t: tZh,
      literal: false,
      parseSentQuotes: true,
      text:
        '> [助手]\n> 徐航：!9、!10、!12\n> 余思烨：!32\n\n你群里再和冯伟再确认一下这俩个，我理解后面那个应该是要合入的',
    }),
  )
  assert.match(sentHtml, /data-has-sent-quotes="true"/u)
  assert.match(sentHtml, /cx-sent-quote-flow/u)
  assert.match(sentHtml, /cx-sent-quote-chips/u)
  assert.match(sentHtml, /cx-sent-quote-item/u)
  assert.match(sentHtml, /cx-sent-quote-summary/u)
  assert.match(sentHtml, /data-quote-role="助手"/u)
  assert.match(sentHtml, /cx-sent-quote-text/u)
  assert.match(sentHtml, /徐航：!9、!10、!12 余思烨：!32/u)
  assert.match(sentHtml, /你群里再和冯伟再确认一下这俩个/u)
  assert.ok(
    sentHtml.indexOf('cx-sent-quote-chips') < sentHtml.indexOf('你群里再和冯伟再确认一下这俩个'),
    'sent quote chip should render before trailing user text',
  )

  const interleavedHtml = renderToStaticMarkup(
    React.createElement(MessageContent, {
      t: tZh,
      literal: false,
      parseSentQuotes: true,
      text: '先看这段\n\n> [助手]\n> 引用内容\n\n再处理后面',
    }),
  )
  assert.ok(interleavedHtml.indexOf('先看这段') < interleavedHtml.indexOf('cx-sent-quote-chips'))
  assert.ok(interleavedHtml.indexOf('cx-sent-quote-chips') < interleavedHtml.indexOf('再处理后面'))

  const assistantHtml = renderToStaticMarkup(
    React.createElement(MessageContent, {
      t: tZh,
      literal: false,
      parseSentQuotes: false,
      text: '> [助手]\n> 助手自己的引用块\n\n正文',
    }),
  )
  assert.doesNotMatch(assistantHtml, /cx-sent-quote-chips/u)
  assert.doesNotMatch(assistantHtml, /data-has-sent-quotes/u)

  const plainBlockquoteHtml = renderToStaticMarkup(
    React.createElement(MessageContent, {
      t: tZh,
      literal: false,
      parseSentQuotes: true,
      text: '> 普通 Markdown 引用\n\n正文',
    }),
  )
  assert.doesNotMatch(plainBlockquoteHtml, /cx-sent-quote-chips/u)

  // 5. Visual-column truncation keeps wide CJK chips crisp without dead trailing ellipsis gaps,
  //    and inserts a flush-left block break when a quote follows sentence-ending punctuation.
  assert.equal(SENT_QUOTE_DISPLAY_MAX_COLUMNS, 34)
  assert.equal(
    buildSentQuoteDisplayLabel('CLI 自解释，直接提供参数含义、示例和下一步操作。'),
    'CLI 自解释，直接提供参数含义、示…',
  )
  assert.equal(
    buildSentQuoteDisplayLabel('1234567890123456789012345678901234567890'),
    '12345678901234567890123456789012…',
  )
  assert.equal(buildSentQuoteDisplayLabel('简短引用'), '简短引用')

  const multiLineQuoteHtml = renderToStaticMarkup(
    React.createElement(MessageContent, {
      t: tZh,
      literal: false,
      parseSentQuotes: true,
      text:
        '> [助手]\n> CLI 自解释，直接提供参数含义、示例和下一步操作。\n\n其实我们有这部分内容吧。\n\n> [助手]\n> 精简 Simple 模式，减少简单修改的前置工作。\n\n这个的关键点我感觉在于 simple 模式本身就已经很 simple 了。',
    }),
  )
  assert.match(multiLineQuoteHtml, /cx-sent-quote-break/u)
  assert.doesNotMatch(interleavedHtml, /cx-sent-quote-break/u)
  assert.match(interleavedHtml, /<span class="cx-sent-quote-text">先看这段<\/span> <span class="cx-sent-quote-chips"/u)
})
