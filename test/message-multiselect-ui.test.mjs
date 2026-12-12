import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const { messages } = await import('../src/locales.ts')
const { multiSelectStrings } = await import('../src/locales-multiselect.ts')
const { partitionMessageActions } = await import('../src/message-ui-geometry.ts')
const { buildMessageContextMenuItems } = await import('../src/chat-context-menu-builders.tsx')
const {
  LONG_PRESS_DELAY_MS,
  LONG_PRESS_MOVE_TOLERANCE_PX,
  buildTurnMultiSelectSlots,
  canStartLongPress,
  clearMultiSelectState,
  collectSelectableChatMessages,
  computeMultiSelectJoinMap,
  createInitialMultiSelectState,
  enterMultiSelectState,
  exceededLongPressDrift,
  exitMultiSelectState,
  prepareChatTurnsWithMultiSelect,
  selectAllMultiSelectState,
  selectTurnMultiSelectState,
  shouldIgnoreLongPressTarget,
  shouldShowInlineMessageActionBar,
  toggleMultiSelectState,
} = await import('../src/use-message-multiselect.ts')
const {
  buildBatchQuoteDrafts,
  buildExportFilename,
  formatSelectedMessagesHtml,
  formatSelectedMessagesJson,
  formatSelectedMessagesMarkdown,
} = await import('../src/message-batch-export.ts')
const { copyPngBlobToClipboard, renderMessagesShareImage } = await import('../src/message-share-image.ts')

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

test('Requirement 1: inline action bar renders under EVERY user message and ONLY the last assistant message per turn', async () => {
  // Every user message shows inline action bar (even when assistant messages follow in the same turn)
  assert.equal(
    shouldShowInlineMessageActionBar({ role: 'user-message', isLastTurnMessage: false, multiSelectActive: false }),
    true,
  )
  assert.equal(
    shouldShowInlineMessageActionBar({ role: 'user-message', isLastTurnMessage: true, multiSelectActive: false }),
    true,
  )
  // Intermediate assistant messages stay clean (no inline bar; still have right-click menu)
  assert.equal(
    shouldShowInlineMessageActionBar({ role: 'assistant-message', isLastTurnMessage: false, multiSelectActive: false }),
    false,
  )
  // Turn-end assistant message keeps its inline action bar
  assert.equal(
    shouldShowInlineMessageActionBar({ role: 'assistant-message', isLastTurnMessage: true, multiSelectActive: false }),
    true,
  )
  // Multi-select mode hides inline action bars on all messages so clicks cleanly toggle selection
  assert.equal(
    shouldShowInlineMessageActionBar({ role: 'user-message', isLastTurnMessage: false, multiSelectActive: true }),
    false,
  )
  assert.equal(
    shouldShowInlineMessageActionBar({ role: 'assistant-message', isLastTurnMessage: true, multiSelectActive: true }),
    false,
  )

  // More (...) overflow includes multi-select when enabled while preserving legacy partition contract
  assert.deepEqual(
    partitionMessageActions({ hasCodeBlocks: false, canEditAsDraft: false, canMultiSelect: true }),
    { primary: ['copy', 'quote', 'comment'], overflow: ['multi-select'] },
  )
  assert.deepEqual(
    partitionMessageActions({ hasCodeBlocks: true, canEditAsDraft: true, canMultiSelect: true }),
    { primary: ['copy', 'quote', 'comment'], overflow: ['copy-code', 'edit-draft', 'multi-select'] },
  )

  const [turnListSrc, turnItemSrc, actionBarSrc, interactionsCss] = await Promise.all([
    readFile(new URL('../src/chat-turn-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-turn-item.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-action-bar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-interactions.css', import.meta.url), 'utf8'),
  ])
  const turnViewSrc = `${turnListSrc}\n${turnItemSrc}`

  assert.match(turnViewSrc, /const showInlineBar = shouldShowInlineMessageActionBar\(/u)
  assert.match(turnViewSrc, /showInlineBar && \(\s*<MessageActionBar/u)
  assert.match(
    turnViewSrc,
    /onEnterMultiSelect=\{multiSelect(?:Enabled)?\s*\?\s*\(\) => (?:multiSelect\.enter|onEnterMultiSelect)\((?:scopedItemId|item\.id)\)\s*:\s*undefined\}/u,
  )
  assert.match(actionBarSrc, /data-menu-action='multi-select'/u)
  assert.match(actionBarSrc, /<EditDraftIcon \/>/u)
  assert.match(interactionsCss, /\.cx-chat-message\[data-role="user-message"\]\s*>\s*\.cx-message-selectable/u)
  assert.match(interactionsCss, /align-self:\s*flex-end/u)
})

test('Requirement 2: right-click multi-select menu, long-press guards, Shift+Click range, selectTurn, and Escape exit', () => {
  const tZh = makeT(0)
  const tEn = makeT(1)

  // Right-click menu exposes 多选 / Select messages for BOTH user and assistant messages
  for (const role of ['user-message', 'assistant-message']) {
    let enteredId = ''
    const zhItems = buildMessageContextMenuItems({
      t: tZh,
      sessionRef: { providerId: 'openai', remoteSessionId: 's1' },
      turnId: 'turn-1',
      itemId: `item-${role}`,
      role,
      body: 'Hello world',
      markdownBody: 'Hello world',
      busy: false,
      onCopy: () => {},
      onQuote: () => {},
      onComment: () => {},
      onClearSelection: () => {},
      onEnterMultiSelect: id => {
        enteredId = id
      },
    })
    const msItem = zhItems.find(item => item.id === 'multi-select')
    assert.ok(msItem, `multi-select item must exist for ${role}`)
    assert.equal(msItem.label, '多选')
    msItem.onSelect()
    assert.equal(enteredId, `item-${role}`)

    const enItems = buildMessageContextMenuItems({
      t: tEn,
      sessionRef: { providerId: 'openai', remoteSessionId: 's1' },
      turnId: 'turn-1',
      itemId: `item-${role}`,
      role,
      body: 'Hello world',
      markdownBody: 'Hello world',
      busy: false,
      onCopy: () => {},
      onQuote: () => {},
      onComment: () => {},
      onClearSelection: () => {},
      onEnterMultiSelect: () => {},
    })
    assert.equal(enItems.find(item => item.id === 'multi-select')?.label, 'Select messages')
  }

  // Multi-select state machine: enter -> toggle -> Shift+Click contiguous range -> selectTurn -> selectAll -> clear -> exit
  const ordered = ['u1', 'a1', 'u2', 'a2', 'u3', 'a3']
  let state = createInitialMultiSelectState()
  assert.equal(state.active, false)
  assert.equal(state.selectedIds.size, 0)

  state = enterMultiSelectState('u1')
  assert.equal(state.active, true)
  assert.deepEqual([...state.selectedIds], ['u1'])
  assert.equal(state.lastToggledId, 'u1')

  // Shift+Click forward range u1 -> a2 selects u1, a1, u2, a2
  state = toggleMultiSelectState(state, 'a2', true, ordered)
  assert.deepEqual([...state.selectedIds], ['u1', 'a1', 'u2', 'a2'])
  assert.equal(state.lastToggledId, 'a2')

  // Plain click toggles individual item off
  state = toggleMultiSelectState(state, 'a1', false, ordered)
  assert.deepEqual([...state.selectedIds], ['u1', 'u2', 'a2'])

  // Shift+Click backward range a3 -> u2 selects u2, a2, u3, a3 cleanly
  state = toggleMultiSelectState(state, 'a3', false, ordered)
  state = toggleMultiSelectState(state, 'u2', true, ordered)
  assert.ok(state.selectedIds.has('u2'))
  assert.ok(state.selectedIds.has('a2'))
  assert.ok(state.selectedIds.has('u3'))
  assert.ok(state.selectedIds.has('a3'))

  // Clear keeps multi-select active with 0 selected
  state = clearMultiSelectState(state)
  assert.equal(state.active, true)
  assert.equal(state.selectedIds.size, 0)

  // selectTurn toggles all messages in a turn on, then off
  state = selectTurnMultiSelectState(state, ['u2', 'a2'])
  assert.deepEqual([...state.selectedIds], ['u2', 'a2'])
  state = selectTurnMultiSelectState(state, ['u2', 'a2'])
  assert.equal(state.selectedIds.size, 0)

  // selectAll selects every ordered message
  state = selectAllMultiSelectState(state, ordered)
  assert.equal(state.selectedIds.size, ordered.length)

  // exit resets everything cleanly
  state = exitMultiSelectState()
  assert.equal(state.active, false)
  assert.equal(state.selectedIds.size, 0)
  assert.equal(state.lastToggledId, undefined)

  // Long-press constants & pointer guards
  assert.equal(LONG_PRESS_DELAY_MS, 450)
  assert.equal(LONG_PRESS_MOVE_TOLERANCE_PX, 6)
  assert.equal(exceededLongPressDrift(100, 100, 103, 104), false) // 5px < 6px
  assert.equal(exceededLongPressDrift(100, 100, 106, 100), true) // 6px >= 6px
  assert.equal(exceededLongPressDrift(100, 100, 105, 105), true) // ~7.07px >= 6px

  const plainBubbleTarget = { closest: () => null }
  const buttonTarget = { closest: sel => (sel.includes('button') ? {} : null) }
  const linkTarget = { closest: sel => (sel.includes('a,') ? {} : null) }
  assert.equal(shouldIgnoreLongPressTarget(plainBubbleTarget), false)
  assert.equal(shouldIgnoreLongPressTarget(buttonTarget), true)
  assert.equal(shouldIgnoreLongPressTarget(linkTarget), true)

  assert.equal(
    canStartLongPress({ isPrimary: true, pointerType: 'mouse', button: 0, target: plainBubbleTarget }),
    true,
  )
  assert.equal(
    canStartLongPress({ isPrimary: true, pointerType: 'touch', button: 0, target: plainBubbleTarget }),
    true,
  )
  // Guard rejects right-click, non-primary pointer, modifier keys, and interactive elements
  assert.equal(
    canStartLongPress({ isPrimary: true, pointerType: 'mouse', button: 2, target: plainBubbleTarget }),
    false,
  )
  assert.equal(
    canStartLongPress({ isPrimary: false, pointerType: 'touch', button: 0, target: plainBubbleTarget }),
    false,
  )
  assert.equal(
    canStartLongPress({ isPrimary: true, pointerType: 'mouse', button: 0, shiftKey: true, target: plainBubbleTarget }),
    false,
  )
  assert.equal(
    canStartLongPress({ isPrimary: true, pointerType: 'mouse', button: 0, target: buttonTarget }),
    false,
  )
})

test('collectSelectableChatMessages extracts ordered user/assistant messages and flags delegated user inputs', () => {
  const projection = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-ms-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Multi-select Test',
    state: 'active',
    turns: [
      {
        id: 't1',
        state: 'completed',
        items: [
          { id: 'u1', kind: 'user-message', text: '第一条用户提问', startedAt: '2026-12-09T12:00:00Z' },
          { id: 'tool1', kind: 'tool', text: 'git status' },
          { id: 'a1-mid', kind: 'assistant-message', text: '中间过程说明' },
          { id: 'a1', kind: 'assistant-message', text: '第一轮最终回复', completedAt: '2026-12-09T12:00:10Z' },
        ],
      },
      {
        id: 't2',
        state: 'completed',
        items: [
          {
            id: 'u2',
            kind: 'user-message',
            text: '[CordisX delegated input {"source":"lark"}] 帮我汇总一下上面的变更',
          },
          { id: 'a2', kind: 'assistant-message', text: '好的，以下是汇总。' },
        ],
      },
    ],
  }

  const collected = collectSelectableChatMessages(projection)
  assert.deepEqual(
    collected.map(m => ({ id: m.id, role: m.role, turnIndex: m.turnIndex, isDelegated: m.isDelegated ?? false })),
    [
      { id: 'u1', role: 'user', turnIndex: 0, isDelegated: false },
      { id: 'a1', role: 'assistant', turnIndex: 0, isDelegated: false },
      { id: 'u2', role: 'user', turnIndex: 1, isDelegated: true },
      { id: 'a2', role: 'assistant', turnIndex: 1, isDelegated: false },
    ],
  )
  assert.equal(collected[0]?.timestamp, '2026-12-09T12:00:00Z')
  assert.equal(collected[1]?.modelLabel, 'gpt-5.4')
})

test('Requirement 3: composer hides during multi-select, bottom batch bar exposes all 5 actions, and export bridge works', async () => {
  const [chatPaneSrc, barSrc, barCss, hookSrc, overviewSrc, createComposerSrc] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-multiselect-bar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-multiselect.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-message-multiselect.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
  ])

  // Composer is hidden while multiSelect.active === true and replaced by MessageMultiSelectBar
  assert.match(chatPaneSrc, /multiSelect\.active\s*\?\s*\(\s*<MessageMultiSelectBar\b/u)
  assert.match(hookSrc, /event\.key !== 'Escape'/u)
  assert.match(hookSrc, /useEffect\(\(\) => \{\s*setState\(exitMultiSelectState\(\)\)\s*\}, \[sessionKey\]\)/u)

  // Bottom bar renders summary pill, select-all, clear, cancel, and all 5 actions
  assert.match(barSrc, /data-multiselect-count=/u)
  assert.match(barSrc, /data-multiselect-control='select-all'/u)
  assert.match(barSrc, /data-multiselect-control='clear'/u)
  assert.match(barSrc, /data-multiselect-control='cancel'/u)
  assert.match(barSrc, /data-multiselect-action='copy'/u)
  assert.match(barSrc, /data-multiselect-action='export'/u)
  assert.match(barSrc, /data-export-format='md'/u)
  assert.match(barSrc, /data-export-format='json'/u)
  assert.match(barSrc, /data-export-format='html'/u)
  assert.match(barSrc, /data-multiselect-action='share-image'/u)
  assert.match(barSrc, /data-share-image-preview='true'/u)
  assert.match(barSrc, /data-share-action='copy-image'/u)
  assert.match(barSrc, /data-share-action='download-png'/u)
  assert.match(barSrc, /data-multiselect-action='quote-followup'/u)
  assert.match(barSrc, /data-multiselect-action='new-chat'/u)

  // New Chat pre-seeded with inline atomic quote pills inside MarkdownEditor
  assert.match(overviewSrc, /onStartNewChatWithQuotes=\{startNewChatWithQuotes\}/u)
  assert.match(createComposerSrc, /inlineReplacements=\{createInlineQuotes\.inlineReplacements\}/u)
  assert.doesNotMatch(createComposerSrc, /<ComposerQuoteChips\b/u)

  // CSS governance: zero !important, :focus-visible, prefers-reduced-motion, <= 550 lines
  assert.doesNotMatch(barCss, /!important/u)
  assert.match(barCss, /:focus-visible/u)
  assert.match(barCss, /prefers-reduced-motion:\s*reduce/u)
  assert.ok(
    barCss.split('\n').length <= 550,
    `message-multiselect.css must stay <= 550L, got ${barCss.split('\n').length}`,
  )

  // Outer far-left checkbox & full-row selection layout contract (zero squeeze, zero bubble ring)
  assert.doesNotMatch(barCss, /flex-direction:\s*row-reverse/u)
  assert.doesNotMatch(barCss, /box-shadow:\s*inset\s+0\s+0\s+0\s+1px/u)
  assert.match(barCss, /\.cx-msg-select-check\s*\{[^}]*position:\s*absolute/su)
  assert.match(barCss, /\.cx-msg-select-check\s*\{[^}]*width:\s*18px;\s*height:\s*18px/su)
  assert.match(
    barCss,
    /\.cx-chat-message\[data-multiselect="true"\]\s*\{[^}]*align-self:\s*stretch;[^}]*max-width:\s*none/su,
  )
  assert.match(barCss, /\.cx-msg-select-content\s*\{[^}]*max-width:\s*min\(46rem,\s*94%\)/su)
  assert.match(
    barCss,
    /\.cx-msg-select-content\[data-role="user-message"\]\s*\{[^}]*align-self:\s*flex-end;[^}]*max-width:\s*min\(38rem,\s*86%\)/su,
  )
  assert.match(barCss, /\[data-multiselect-selected="true"\]/u)
  assert.match(barCss, /\.cx-conversations\[data-narrow="true"\]/u)
  assert.match(barCss, /@media\s*\(max-width:\s*760px\)/u)

  const [turnListSrc, turnItemSrc] = await Promise.all([
    readFile(new URL('../src/chat-turn-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-turn-item.tsx', import.meta.url), 'utf8'),
  ])
  const turnViewSrc = `${turnListSrc}\n${turnItemSrc}`
  assert.match(turnViewSrc, /data-multiselect-selected=\{canMultiSelectItem && isSelected \? 'true' : undefined\}/u)
  assert.match(turnViewSrc, /data-select-join-top=\{joinState\?\.top \? 'true' : undefined\}/u)
  assert.match(turnViewSrc, /data-select-join-bottom=\{joinState\?\.bottom \? 'true' : undefined\}/u)
  assert.match(turnViewSrc, /className='cx-msg-select-content' data-role=\{item\.kind\}/u)
  assert.doesNotMatch(turnViewSrc, /cx-msg-select-shell/u)

  // Seamless adjacent join CSS contract (intra-turn + cross-turn bleed, squared corners, invariant checkbox)
  assert.match(barCss, /--cx-ms-join-item-bleed:\s*0\.375rem/u)
  assert.match(barCss, /--cx-ms-join-turn-bleed:\s*0\.8rem/u)
  assert.match(
    barCss,
    /\[data-select-join-top="true"\]\s*\{[^}]*border-top-left-radius:\s*0;\s*border-top-right-radius:\s*0/su,
  )
  assert.match(
    barCss,
    /\[data-select-join-bottom="true"\]\s*\{[^}]*border-bottom-left-radius:\s*0;\s*border-bottom-right-radius:\s*0/su,
  )
  assert.match(
    barCss,
    /\[data-select-join-top="true"\]:first-child\s*\{[^}]*--cx-ms-pad-top:\s*var\(--cx-ms-join-turn-bleed\)/su,
  )
  assert.match(
    barCss,
    /\[data-select-join-bottom="true"\]:last-child\s*\{[^}]*--cx-ms-pad-bottom:\s*var\(--cx-ms-join-turn-bleed\)/su,
  )
  assert.match(barCss, /top:\s*calc\(var\(--cx-ms-pad-top,\s*var\(--cx-ms-row-pad-y,\s*4px\)\)\s*\+\s*7px\)/u)
  assert.match(barCss, /top:\s*calc\(var\(--cx-ms-pad-top,\s*var\(--cx-ms-row-pad-y,\s*4px\)\)\s*\+\s*14px\)/u)

  // Bottom action bar Left/Right split & crisp icons on every action button
  assert.match(barSrc, /data-multiselect-group='secondary'/u)
  assert.match(barSrc, /data-multiselect-group='primary'/u)
  assert.match(barCss, /\.cx-ms-actions\s*\{[^}]*justify-content:\s*space-between/su)
  assert.match(barCss, /\.cx-ms-actions-primary\s*\{[^}]*margin-inline-start:\s*auto/su)
  assert.match(barCss, /\.cx-ms-action-icon\s*>\s*svg\s*\{[^}]*width:\s*100%;\s*height:\s*100%;\s*display:\s*block/su)

  // Locale keys strictly match Host LOCAL_ID_PATTERN
  const hostLocalePattern = /^[a-z0-9][a-z0-9._-]{0,95}$/
  for (const key of Object.keys(multiSelectStrings)) {
    assert.match(key, hostLocalePattern, `invalid locale key: ${key}`)
  }

  // Verify direct Track 1 export & share-image integration
  assert.equal(typeof renderMessagesShareImage, 'function')
  assert.equal(typeof copyPngBlobToClipboard, 'function')
  const sample = [
    { id: 'm1', turnId: 't1', turnIndex: 0, role: 'user', text: 'Hello <script>alert(1)</script>' },
    { id: 'm2', turnId: 't1', turnIndex: 0, role: 'assistant', text: 'Done **cleanly**.' },
  ]
  const meta = { sessionTitle: 'Demo Chat', runtimeLabel: 'Codex', modelLabel: 'gpt-5.4' }
  const md = formatSelectedMessagesMarkdown(sample, meta)
  assert.match(md, /# Demo Chat/u)
  assert.match(md, /### 用户/u)
  assert.match(md, /### 助手/u)

  const parsedJson = JSON.parse(formatSelectedMessagesJson(sample, meta))
  assert.equal(parsedJson.schemaVersion, 1)
  assert.equal(parsedJson.messages.length, 2)

  const html = formatSelectedMessagesHtml(sample, meta, 'dark')
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/u)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/u)

  const filename = buildExportFilename('Demo Chat / 中文', 2, 'md', new Date(2026, 11, 9, 20, 45))
  assert.match(filename, /-2msgs-20261209-2045\.md$/u)

  const quoteDrafts = buildBatchQuoteDrafts(sample)
  assert.equal(quoteDrafts.length, 2)
  assert.equal(quoteDrafts[0]?.role, 'user')
  assert.equal(quoteDrafts[1]?.role, 'assistant')
})

test('Seamless multi-select join computes intra-turn, cross-turn, isolated, and barrier-broken adjacency', () => {
  const turns = [
    {
      id: 't1',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'Turn 1 user' },
        { id: 'a1', kind: 'assistant-message', text: 'Turn 1 assistant' },
      ],
    },
    {
      id: 't2',
      state: 'completed',
      items: [
        { id: 'u2', kind: 'user-message', text: 'Turn 2 user' },
        { id: 'a2', kind: 'assistant-message', text: 'Turn 2 assistant' },
      ],
    },
    {
      id: 't3',
      state: 'completed',
      items: [
        { id: 'u3', kind: 'user-message', text: 'Turn 3 isolated user' },
      ],
    },
  ]

  // u1 + a1 + u2 selected across Turn 1 -> Turn 2 boundary; a2 unselected; u3 isolated selected
  const { multiSelectJoinMap } = prepareChatTurnsWithMultiSelect({
    turns,
    foldingRules: [],
    mcpAppItemIds: new Set(),
    multiSelectActive: true,
    selectedIds: new Set(['u1', 'a1', 'u2', 'u3']),
  })
  assert.ok(multiSelectJoinMap)
  assert.deepEqual(multiSelectJoinMap.get('u1'), { top: false, bottom: true })
  assert.deepEqual(multiSelectJoinMap.get('a1'), { top: true, bottom: true })
  assert.deepEqual(multiSelectJoinMap.get('u2'), { top: true, bottom: false })
  assert.equal(multiSelectJoinMap.get('a2'), undefined)
  assert.equal(multiSelectJoinMap.get('u3'), undefined)

  // Activity barrier between u1 and a1 prevents joining across the visible non-selectable element
  const barrierMap = computeMultiSelectJoinMap(
    [
      [{ kind: 'selectable', id: 'u1' }, { kind: 'barrier' }, { kind: 'selectable', id: 'a1' }],
      [{ kind: 'selectable', id: 'u2' }],
    ],
    new Set(['u1', 'a1', 'u2']),
  )
  assert.equal(barrierMap.get('u1'), undefined)
  assert.deepEqual(barrierMap.get('a1'), { top: false, bottom: true })
  assert.deepEqual(barrierMap.get('u2'), { top: true, bottom: false })

  // Visible turn footer (turn.state !== 'completed') acts as a barrier across turn boundary
  const footerSlots = buildTurnMultiSelectSlots(
    [{ kind: 'message', item: { id: 'a1', kind: 'assistant-message', text: 'Streaming' }, itemIndex: 0 }],
    new Map(),
    true,
  )
  const footerMap = computeMultiSelectJoinMap(
    [footerSlots, [{ kind: 'selectable', id: 'u2' }]],
    new Set(['a1', 'u2']),
  )
  assert.equal(footerMap.get('a1'), undefined)
  assert.equal(footerMap.get('u2'), undefined)

  // Empty turn acts as a barrier so non-adjacent turns never bridge a double turn gap
  const emptyTurnMap = computeMultiSelectJoinMap(
    [[{ kind: 'selectable', id: 'a1' }], [], [{ kind: 'selectable', id: 'u3' }]],
    new Set(['a1', 'u3']),
  )
  assert.equal(emptyTurnMap.get('a1'), undefined)
  assert.equal(emptyTurnMap.get('u3'), undefined)
})
