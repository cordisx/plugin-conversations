import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const {
  addQuoteChip,
  buildQuoteSnippet,
  composeOutgoingDraftWithQuotes,
  createQuoteChip,
  formatQuoteChipForSend,
  groupSentQuoteSegments,
  MAX_QUOTE_CHIPS,
  MAX_QUOTE_FULL_TEXT_CHARS,
  parseSentQuoteEnvelope,
  parseSentQuoteMessage,
  quoteChipIs,
  removeLastQuoteChip,
  removeQuoteChip,
  resolveQuoteRoleLabel,
  sameQuoteChip,
  serializeQuoteChips,
  shouldRemoveLastQuoteOnBackspace,
} = await import('../src/quote-attachment.ts')
const { composeOutgoingDraftWithAnnotations } = await import('../src/message-annotations.ts')
const { sendSessionTextTurn } = await import('../src/chat-send.ts')
const { messages } = await import('../src/locales.ts')
const { Notebook, outgoing } = await import('../src/session.ts')

const SESSION_REF = { providerId: 'codex', remoteSessionId: 'chat-quote-chips-1' }

const ANNOTATION_LABELS = {
  noteLabel: '用户批注',
  sessionLabel: '会话',
  messageLabel: '消息',
  originLabel: '来源（仅标识）',
  excerptLabel: '原文摘录',
  userRoleLabel: '用户',
  assistantRoleLabel: '助手',
}

function makeMemoryDocs() {
  const store = new Map()
  return {
    store,
    async load(documentId) {
      const entry = store.get(documentId)
      if (!entry) return { status: 'missing' }
      return {
        status: 'loaded',
        snapshot: { revision: entry.revision, schemaVersion: 1, value: structuredClone(entry.value) },
      }
    },
    async replace(input) {
      const current = store.get(input.documentId)
      const currentRev = current?.revision ?? 0
      if (currentRev !== input.expectedRevision) return { status: 'conflict' }
      const nextRev = currentRev + 1
      store.set(input.documentId, { revision: nextRev, value: structuredClone(input.value) })
      return { status: 'accepted', snapshot: { revision: nextRev } }
    },
  }
}

function makeCopy(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

function makeSessionProjection(state = 'completed') {
  return {
    ref: SESSION_REF,
    hostId: 'host-local',
    state: 'active',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    turns: [
      {
        id: 'turn-1',
        state,
        items: [
          { id: 'item-u1', kind: 'user-message', text: '请帮我核对 Verify 集合' },
          { id: 'item-a1', kind: 'assistant-message', text: '预览，正在核对它是否只在 Verify 集合' },
        ],
      },
    ],
  }
}

test('immutable QuoteChip creation, single-line snippet, deduplication, and count limits', () => {
  const created = createQuoteChip({
    id: 'q-1',
    excerpt: '  工作状态圆点：\r\n  在聊天顶部标题左侧常驻显示当前运行时状态  ',
    roleLabel: '助手',
    originSummary: 'codex · main',
    turnId: 'turn-1',
  })
  assert.ok(created)
  assert.equal(created.id, 'q-1')
  assert.equal(created.roleLabel, '助手')
  assert.equal(created.originSummary, 'codex · main')
  assert.equal(created.turnId, 'turn-1')
  assert.equal(created.fullText, '工作状态圆点：\n  在聊天顶部标题左侧常驻显示当前运行时状态')
  assert.equal(created.snippet, '工作状态圆点： 在聊天顶部标题左侧常驻显示当前运行时状态')
  assert.equal(quoteChipIs(created), true)

  // Blank excerpts are rejected cleanly.
  assert.equal(createQuoteChip({ excerpt: '   \n\t  ', roleLabel: '助手' }), undefined)
  assert.deepEqual(addQuoteChip([], { excerpt: '  ', roleLabel: '助手' }), { ok: false, reason: 'empty' })

  // Overlong fullText is bounded without splitting surrogate pairs.
  const longWithEmoji = `${'a'.repeat(MAX_QUOTE_FULL_TEXT_CHARS - 2)}🚀extra`
  const bounded = createQuoteChip({ excerpt: longWithEmoji, roleLabel: '助手' })
  assert.ok(bounded)
  assert.ok(bounded.fullText.length <= MAX_QUOTE_FULL_TEXT_CHARS)
  assert.ok(bounded.fullText.endsWith('…'))
  assert.equal(quoteChipIs(bounded), true)

  // Snippet collapses whitespace and truncates cleanly.
  assert.equal(buildQuoteSnippet('line 1\n\nline 2\tline 3', 12), 'line 1 line…')

  // Safe deduplication: identical content+role+origin+turnId reuses existing chip.
  const firstAdd = addQuoteChip([], {
    id: 'q-1',
    excerpt: '预览，正在核对它是否只在 Verify 集合',
    roleLabel: '助手',
    turnId: 'turn-1',
  })
  assert.equal(firstAdd.ok, true)
  assert.equal(firstAdd.deduplicated, false)
  assert.equal(firstAdd.quotes.length, 1)

  const duplicateAdd = addQuoteChip(firstAdd.quotes, {
    id: 'q-dup',
    excerpt: '  预览，正在核对它是否只在 Verify 集合  ',
    roleLabel: '助手',
    turnId: 'turn-1',
  })
  assert.equal(duplicateAdd.ok, true)
  assert.equal(duplicateAdd.deduplicated, true)
  assert.equal(duplicateAdd.quotes.length, 1)
  assert.equal(duplicateAdd.chip.id, 'q-1')

  // Same text from a different turnId is kept distinct.
  const distinctTurnAdd = addQuoteChip(firstAdd.quotes, {
    id: 'q-2',
    excerpt: '预览，正在核对它是否只在 Verify 集合',
    roleLabel: '助手',
    turnId: 'turn-2',
  })
  assert.equal(distinctTurnAdd.ok, true)
  assert.equal(distinctTurnAdd.deduplicated, false)
  assert.equal(distinctTurnAdd.quotes.length, 2)

  // Max quote count enforcement.
  let list = []
  for (let i = 0; i < MAX_QUOTE_CHIPS; i += 1) {
    const res = addQuoteChip(list, { id: `q-${i}`, excerpt: `Quote body ${i}`, roleLabel: 'Assistant' })
    assert.equal(res.ok, true)
    list = res.quotes
  }
  assert.equal(list.length, MAX_QUOTE_CHIPS)
  assert.deepEqual(addQuoteChip(list, { excerpt: 'Overflow quote', roleLabel: 'Assistant' }), {
    ok: false,
    reason: 'limit-count',
  })

  // Role label resolution for messages and tool/reasoning steps.
  const roleLabels = { user: '用户', assistant: '助手', tool: '工具活动', reasoning: '模型推理' }
  assert.equal(resolveQuoteRoleLabel({ role: 'user-message' }, roleLabels), '用户')
  assert.equal(resolveQuoteRoleLabel({ role: 'assistant-message' }, roleLabels), '助手')
  assert.equal(resolveQuoteRoleLabel({ role: 'tool' }, roleLabels), '工具活动')
  assert.equal(resolveQuoteRoleLabel({ role: 'reasoning' }, roleLabels), '模型推理')
  assert.equal(resolveQuoteRoleLabel({ role: 'tool', roleLabel: 'bash · ls' }, roleLabels), 'bash · ls')
})

test('× removal and Backspace at caret offset 0 on empty input remove quote chips cleanly', () => {
  const q1 = createQuoteChip({ id: 'q-1', excerpt: 'First quoted text', roleLabel: '助手' })
  const q2 = createQuoteChip({ id: 'q-2', excerpt: 'Second quoted text', roleLabel: '用户' })
  const list = [q1, q2]

  // × removal deletes only the targeted chip without mutating input array.
  const afterRemoveFirst = removeQuoteChip(list, 'q-1')
  assert.equal(list.length, 2)
  assert.equal(afterRemoveFirst.length, 1)
  assert.equal(sameQuoteChip(afterRemoveFirst[0], q2), true)

  // Backspace removal predicate: ONLY when Backspace at 0..0 on empty input with no modifiers/IME.
  assert.equal(
    shouldRemoveLastQuoteOnBackspace({
      key: 'Backspace',
      draftText: '',
      selectionStart: 0,
      selectionEnd: 0,
      quoteCount: 2,
    }),
    true,
  )
  assert.equal(
    shouldRemoveLastQuoteOnBackspace({
      key: 'Backspace',
      draftText: '1',
      selectionStart: 0,
      selectionEnd: 0,
      quoteCount: 2,
    }),
    false,
  )
  assert.equal(
    shouldRemoveLastQuoteOnBackspace({
      key: 'Backspace',
      draftText: '',
      selectionStart: 1,
      selectionEnd: 1,
      quoteCount: 2,
    }),
    false,
  )
  assert.equal(
    shouldRemoveLastQuoteOnBackspace({
      key: 'Backspace',
      draftText: '',
      selectionStart: 0,
      selectionEnd: 0,
      quoteCount: 0,
    }),
    false,
  )
  assert.equal(
    shouldRemoveLastQuoteOnBackspace({
      key: 'Backspace',
      draftText: '',
      selectionStart: 0,
      selectionEnd: 0,
      quoteCount: 2,
      metaKey: true,
    }),
    false,
  )
  assert.equal(
    shouldRemoveLastQuoteOnBackspace({
      key: 'Backspace',
      draftText: '',
      selectionStart: 0,
      selectionEnd: 0,
      quoteCount: 2,
      isComposing: true,
    }),
    false,
  )
  assert.equal(
    shouldRemoveLastQuoteOnBackspace({
      key: 'Delete',
      draftText: '',
      selectionStart: 0,
      selectionEnd: 0,
      quoteCount: 2,
    }),
    false,
  )

  const afterBackspace = removeLastQuoteChip(list)
  assert.equal(afterBackspace.length, 1)
  assert.equal(sameQuoteChip(afterBackspace[0], q1), true)
  assert.deepEqual(removeLastQuoteChip([]), [])
})

test('multi-quote serialization composes cleanly at submit time without mutating editor draft', () => {
  const q1 = createQuoteChip({
    id: 'q-1',
    excerpt: '第一行引用\n第二行引用',
    roleLabel: '助手',
  })
  const q2 = createQuoteChip({
    id: 'q-2',
    excerpt: 'Verify 集合状态已更新',
    roleLabel: '工具活动',
    originSummary: 'bash',
  })
  const editorDraft = Object.freeze({ text: '请帮我基于这两段做个总结', note: '' })

  assert.equal(formatQuoteChipForSend(q1), '> [助手]\n> 第一行引用\n> 第二行引用')
  assert.equal(formatQuoteChipForSend(q2), '> [工具活动 · bash]\n> Verify 集合状态已更新')

  const composed = composeOutgoingDraftWithQuotes({ draft: editorDraft, quotes: [q1, q2] })
  assert.equal(composed.ok, true)
  assert.equal(editorDraft.text, '请帮我基于这两段做个总结')
  assert.equal(
    composed.source.text,
    '> [助手]\n> 第一行引用\n> 第二行引用\n\n> [工具活动 · bash]\n> Verify 集合状态已更新\n\n请帮我基于这两段做个总结',
  )
  assert.equal(outgoing(composed.source), composed.source.text)

  // Quotes-only send also serializes cleanly without trailing empty paragraphs.
  const quotesOnly = composeOutgoingDraftWithQuotes({ draft: { text: '   ', note: '' }, quotes: [q1] })
  assert.equal(quotesOnly.ok, true)
  assert.equal(quotesOnly.source.text, '> [助手]\n> 第一行引用\n> 第二行引用')

  // Interoperates with annotations without losing quotes or editor draft.
  const withAnnotations = composeOutgoingDraftWithAnnotations({
    draft: composed.source,
    annotations: [{ id: 'a-1', comment: '同时核对边界条件' }],
    hasFiles: false,
    labels: ANNOTATION_LABELS,
  })
  assert.equal(withAnnotations.ok, true)
  assert.equal(withAnnotations.source.text, composed.source.text)
  assert.equal(withAnnotations.source.note, '同时核对边界条件')

  // Rejects combined text over 24,000 chars without truncating silently.
  const tooLong = composeOutgoingDraftWithQuotes({
    draft: { text: 'x'.repeat(23_990), note: '' },
    quotes: [q1],
  })
  assert.deepEqual(tooLong, { ok: false, reason: 'too-long' })

  // Round-trip parsing of serialized quote envelopes.
  const parsed = parseSentQuoteEnvelope(composed.source.text)
  assert.equal(parsed.quotes.length, 2)
  assert.equal(parsed.quotes[0]?.roleLabel, '助手')
  assert.equal(parsed.quotes[0]?.fullText, '第一行引用\n第二行引用')
  assert.equal(parsed.quotes[1]?.roleLabel, '工具活动 · bash')
  assert.equal(parsed.quotes[1]?.fullText, 'Verify 集合状态已更新')
  assert.equal(parsed.bodyText, '请帮我基于这两段做个总结')

  // Plain user messages and standard blockquotes without `[label]` header are not treated as quote envelopes.
  assert.deepEqual(parseSentQuoteEnvelope('普通消息\n> 普通引用'), {
    quotes: [],
    bodyText: '普通消息\n> 普通引用',
  })
  assert.deepEqual(parseSentQuoteEnvelope('> 普通 Markdown 引用\n\n正文'), {
    quotes: [],
    bodyText: '> 普通 Markdown 引用\n\n正文',
  })
})

test('Notebook persists quotes per session, preserves chips on send failure, and clears sent chips on accepted send/steer', async () => {
  const docs = makeMemoryDocs()
  const book = await Notebook.open(docs, SESSION_REF)
  const q1 = createQuoteChip({ id: 'q-1', excerpt: '预览，正在核对它是否只在 Verify 集合', roleLabel: '助手' })
  const q2 = createQuoteChip({ id: 'q-2', excerpt: '请同步更新按钮样式', roleLabel: '用户' })

  await book.saveDraft({ text: '1233', note: '' })
  await book.change(d => {
    d.quotes = [q1, q2]
  })

  // Reopen Notebook to verify per-session persistence roundtrip.
  const reopened = await Notebook.open(docs, SESSION_REF)
  assert.equal(reopened.data.draft.text, '1233')
  assert.equal(reopened.data.quotes?.length, 2)
  assert.equal(reopened.data.quotes?.[0]?.snippet, '预览，正在核对它是否只在 Verify 集合')

  // 1. Failed send preserves both editor draft text ("1233", zero raw `>`) AND quote chips!
  const quotesSnapshot = [...(reopened.data.quotes ?? [])]
  const editorDraftSnapshot = { ...reopened.data.draft }
  const composed = composeOutgoingDraftWithQuotes({ draft: editorDraftSnapshot, quotes: quotesSnapshot })
  assert.equal(composed.ok, true)

  let submitCalls = 0
  let submittedHookCalled = false
  let syncedDraft = editorDraftSnapshot
  const failingPlatform = {
    status: () => ({
      mode: 'full',
      hostId: 'host-local',
      supportedCapabilities: ['tasks.content.read', 'turns.submit', 'turns.control'],
    }),
    turns: {
      async submit() {
        submitCalls += 1
        return { ok: false, error: { code: 'permission-denied', message: 'denied' } }
      },
      async control() {
        return { ok: false, error: { code: 'permission-denied', message: 'denied' } }
      },
    },
  }

  await assert.rejects(
    () =>
      sendSessionTextTurn({
        t: makeCopy(0),
        platform: failingPlatform,
        documents: docs,
        book: reopened,
        target: SESSION_REF,
        source: composed.source,
        mode: 'send',
        models: [{ ref: { providerId: 'codex', modelId: 'gpt-5.4' }, hostId: 'host-local', features: [] }],
        runtimeTargets: [],
        resolveLatestForSend: () => ({
          activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
        }),
        recordConfirmedIdleChange: () => {},
        clearPendingAfterContinuation: () => {},
        read: async () => makeSessionProjection('completed'),
        live: () => true,
        onDraftSync: next => {
          if (next.text !== composed.source.text) syncedDraft = next
        },
        onSubmitted: () => {
          submittedHookCalled = true
        },
        onError: () => {},
      }),
    /permission-denied/u,
  )
  // Simulate ChatPane restoreUnsentDraft on failure.
  if (reopened.data.draft.text === composed.source.text) {
    await reopened.saveDraft(editorDraftSnapshot, 'system')
  }
  assert.equal(submitCalls, 1)
  assert.equal(submittedHookCalled, false)
  assert.equal(syncedDraft.text, '1233')
  assert.equal(reopened.data.draft.text, '1233')
  assert.equal(reopened.data.quotes?.length, 2)

  // 2. Accepted steer serializes quotes ahead of user text and clears sent chips on acceptance.
  let sentSteerMessage = ''
  let activeQuotes = [...(reopened.data.quotes ?? [])]
  const steeringPlatform = {
    status: () => ({
      mode: 'full',
      hostId: 'host-local',
      supportedCapabilities: ['tasks.content.read', 'turns.submit', 'turns.control'],
    }),
    turns: {
      async submit() {
        throw new Error('unexpected submit')
      },
      async control(req) {
        sentSteerMessage = req.message
        return { ok: true, value: { session: SESSION_REF, turnId: 'turn-1' } }
      },
    },
  }
  await sendSessionTextTurn({
    t: makeCopy(0),
    platform: steeringPlatform,
    documents: docs,
    book: reopened,
    target: SESSION_REF,
    source: composed.source,
    mode: 'steer',
    models: [{ ref: { providerId: 'codex', modelId: 'gpt-5.4' }, hostId: 'host-local', features: [] }],
    runtimeTargets: [],
    resolveLatestForSend: () => ({
      activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
    }),
    recordConfirmedIdleChange: () => {},
    clearPendingAfterContinuation: () => {},
    read: async () => makeSessionProjection('in-progress'),
    live: () => true,
    onDraftSync: next => {
      syncedDraft = next
    },
    onSubmitted: () => {
      submittedHookCalled = true
      activeQuotes = activeQuotes.filter(item => !quotesSnapshot.some(sent => sameQuoteChip(item, sent)))
    },
    onError: () => {},
  })

  assert.equal(submittedHookCalled, true)
  assert.equal(sentSteerMessage, `${serializeQuoteChips(quotesSnapshot)}\n\n1233`)
  assert.equal(syncedDraft.text, '')
  assert.equal(activeQuotes.length, 0)
})

test('source contract: ChatPane wires inline atomic quote pills with zero raw > insertion and clean CSS boundaries', async () => {
  const [chatPaneSrc, optimisticSendsSrc, chipsSrc, chipsCss, quotesHookSrc] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-optimistic-sends.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-quote-chips.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-quote-chips.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-composer-quotes.ts', import.meta.url), 'utf8'),
  ])
  const chatSendSurfaceSrc = `${chatPaneSrc}\n${optimisticSendsSrc}`

  // Zero raw markdown `>` quote text insertion in ChatPane; user quotes live inline inside MarkdownEditor.
  assert.doesNotMatch(chatPaneSrc, /\bappendQuoteToDraft\b|\bformatQuotedExcerpt\b/u)
  assert.doesNotMatch(chatPaneSrc, /<ComposerQuoteChips\b/u)
  assert.match(chatPaneSrc, /<ChatComposerQuoteSurface\b/u)
  assert.match(chatPaneSrc, /inlineReplacements=\{composerQuotes\.inlineReplacements\}/u)
  assert.match(chatPaneSrc, /onInlineReplacementRemove=\{composerQuotes\.handleRemoveQuote\}/u)
  assert.match(chatPaneSrc, /onQuoteMessage=\{composerQuotes\.handleQuoteMessage\}/u)
  assert.match(chatPaneSrc, /composerQuotes\.handleBackspaceKeyDown\(/u)
  assert.match(chatSendSurfaceSrc, /composeOutgoingDraftForSend\(/u)
  assert.match(chatSendSurfaceSrc, /composerQuotes\.clearSentQuotes\(quotesSnapshot\)/u)
  assert.match(quotesHookSrc, /composeOutgoingDraftWithQuotes\(/u)
  assert.match(quotesHookSrc, /addQuoteChip\(/u)
  assert.match(quotesHookSrc, /buildQuoteInlineReplacements\(/u)
  assert.match(quotesHookSrc, /syncQuotesWithDraftText\(/u)

  // Immutable collapsed chip & inline preview DOM contract: contentEditable={false}, read-only hover/click preview, no inputs/textareas.
  assert.match(chipsSrc, /import '\.\/composer-quote-chips\.css'/u)
  assert.match(chipsSrc, /contentEditable=\{false\}/u)
  assert.match(chipsSrc, /InlineQuotePreviewPopover/u)
  assert.match(chipsSrc, /onMouseEnter=\{\(\) => openHover\(chip\.id\)\}/u)
  assert.match(chipsSrc, /cx-quote-preview-popover/u)
  assert.match(chipsSrc, /cx-quote-chip-remove/u)
  assert.doesNotMatch(chipsSrc, /<input\b|<textarea\b|contentEditable=\{true\}/u)

  // Hook persists quotes to Notebook and syncs inline quote tokens cleanly.
  assert.match(quotesHookSrc, /d\.quotes = \[\.\.\.next\]/u)
  assert.match(quotesHookSrc, /shouldRemoveLastQuoteOnBackspace\(/u)

  // CSS ownership: no Host `.cxr-*` piercing, includes reduced motion and dark/light adaptive tokens.
  assert.doesNotMatch(chipsCss, /\.cxr-/u)
  assert.match(chipsCss, /prefers-reduced-motion: reduce/u)
  assert.match(chipsCss, /text-overflow: ellipsis/u)
  assert.match(chipsCss, /user-select: none/u)
})

test('sent quote messages render via SentQuoteChips in MessageContent across user-message surfaces', async () => {
  const leadingMsg =
    '> [助手]\n> 徐航：!9、!10、!12\n> 余思烨：!32\n\n你群里再和冯伟再确认一下这俩个，我理解后面那个应该是要合入的'
  const parsedLeading = parseSentQuoteMessage(leadingMsg)
  assert.equal(parsedLeading.quotes.length, 1)
  assert.equal(parsedLeading.quotes[0]?.roleLabel, '助手')
  assert.equal(parsedLeading.quotes[0]?.snippet, '徐航：!9、!10、!12 余思烨：!32')
  assert.equal(parsedLeading.quotes[0]?.fullText, '徐航：!9、!10、!12\n余思烨：!32')
  const groupedLeading = groupSentQuoteSegments(parsedLeading.segments)
  assert.equal(groupedLeading.length, 2)
  assert.equal(groupedLeading[0]?.kind, 'quotes')
  assert.equal(groupedLeading[0]?.quotes.length, 1)
  assert.deepEqual(groupedLeading[1], {
    kind: 'text',
    text: '你群里再和冯伟再确认一下这俩个，我理解后面那个应该是要合入的',
  })

  // Adjacent quotes collapse into one SentQuoteChips group while interleaved quotes preserve text order.
  const mixed = '> [助手]\n> A\n\n> [用户]\n> B\n\n中间正文\n\n> [助手]\n> C\n\n结尾正文'
  const groupedMixed = groupSentQuoteSegments(parseSentQuoteMessage(mixed).segments)
  assert.deepEqual(
    groupedMixed.map(block => (block.kind === 'quotes' ? `Q(${block.quotes.length})` : block.text)),
    ['Q(2)', '中间正文', 'Q(1)', '结尾正文'],
  )

  const [messageContentSrc, chatTurnItemSrc, optimisticSrc, overviewCreateSrc, chipsCss] = await Promise.all([
    readFile(new URL('../src/message-content.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-turn-item.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/optimistic-create.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-create-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-quote-chips.css', import.meta.url), 'utf8'),
  ])

  assert.match(messageContentSrc, /parseSentQuoteMessage\(/u)
  assert.match(messageContentSrc, /groupSentQuoteSegments\(/u)
  assert.match(messageContentSrc, /<SentQuoteChips\b/u)
  assert.match(chatTurnItemSrc, /parseSentQuotes=\{item\.kind === 'user-message' && !literal\}/u)
  assert.match(optimisticSrc, /parseSentQuotes/u)
  assert.match(overviewCreateSrc, /parseSentQuotes/u)
  assert.match(chipsCss, /\.cx-sent-quote-flow/u)
  assert.match(chipsCss, /\.cx-sent-quote-popover/u)
  // Borderless, fill-free soft-blue hint-colored quote tags at rest with neutral hover highlight.
  assert.doesNotMatch(chipsCss, /--cx-primary/u)
  assert.doesNotMatch(chipsCss, /!important/u)
  assert.match(chipsCss, /--cx-quote-hint-color:\s*var\(--cx-link,\s*light-dark\(#2b6cb0,\s*#78a8d8\)\);/u)
  assert.match(chipsCss, /\.cx-sent-quote-item\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;/su)
  assert.match(
    chipsCss,
    /\.cx-sent-quote-summary\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;[^}]*font-size:\s*inherit;[^}]*font-weight:\s*inherit;[^}]*color:\s*var\(--cx-quote-hint-color\);/su,
  )
  assert.match(
    chipsCss,
    /\.cx-quote-chip\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;[^}]*color:\s*var\(--cx-quote-hint-color\);[^}]*font-size:\s*inherit;/su,
  )
  assert.match(
    chipsCss,
    /background:\s*color-mix\(in srgb,\s*var\(--cx-text,\s*currentColor\)\s*8%,\s*transparent\);/u,
  )
  // Flush-left quote alignment: no left margin after inline text, symmetric -4px/4px hover bleed.
  assert.doesNotMatch(chipsCss, /\.cx-sent-quote-text\s*\+\s*\.cx-sent-quote-chips/u)
  assert.match(chipsCss, /\.cx-sent-quote-break\s*\{[^}]*display:\s*block;/su)
  assert.match(chipsCss, /\.cx-sent-quote-item\s*\{[^}]*margin-inline:\s*-4px 0\.25em;/su)
  assert.match(chipsCss, /\.cx-sent-quote-summary\s*\{[^}]*padding:\s*1px 4px;[^}]*margin-inline:\s*0;/su)
})
