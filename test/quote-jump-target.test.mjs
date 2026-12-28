import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const {
  createQuoteJumpHandlers,
  findQuotedSourceTurnId,
  inferQuotedRoleKind,
  jumpToQuoteTarget,
  normalizeQuoteMatchText,
} = await import('../src/quote-jump-target.ts')
const { scopedSegmentItemKey, scopedSegmentTurnKey } = await import('../src/continuation-timeline.ts')
const { createQuoteChip, parseSentQuoteMessage } = await import('../src/quote-attachment.ts')

const makeTurn = (id, items) => ({
  id,
  state: 'completed',
  items,
})

test('normalizeQuoteMatchText and inferQuotedRoleKind normalize markdown syntax and localized role labels', () => {
  assert.equal(
    normalizeQuoteMatchText('**Bold** `[Link](https://example.com)`\n> - Item 1'),
    'bold link item 1',
  )
  assert.equal(
    normalizeQuoteMatchText('查看 [插件云控白名单](https://example.com/whitelist) 配置'),
    '查看 插件云控白名单 配置',
  )
  assert.equal(inferQuotedRoleKind('助手'), 'assistant-message')
  assert.equal(inferQuotedRoleKind('助手 · codex · main'), 'assistant-message')
  assert.equal(inferQuotedRoleKind('Assistant · gpt-5'), 'assistant-message')
  assert.equal(inferQuotedRoleKind('用户'), 'user-message')
  assert.equal(inferQuotedRoleKind('User'), 'user-message')
  assert.equal(inferQuotedRoleKind('MCP App · Tasks'), undefined)
})

test('findQuotedSourceTurnId resolves direct turnId/messageId, earlier content matches, and unloaded timeline entries', () => {
  const turns = [
    makeTurn('turn-1', [
      { id: 'u-1', kind: 'user-message', text: '帮我确认白名单配置路径' },
      {
        id: 'a-1',
        kind: 'assistant-message',
        text: '找到了！润威之前直接给你发过这个链接。\n\n**[插件云控白名单配置页面](https://example.com/w)**',
      },
    ]),
    makeTurn('turn-2', [
      {
        id: 'u-2',
        kind: 'user-message',
        text: '> [助手]\n> 找到了！润威之前直接给你发过这个链接。\n\n这个链接我现在打不开',
      },
      {
        id: 'a-2',
        kind: 'assistant-message',
        text: '已邀请冯伟、徐秀全评审，并在需求工作流对齐群发出提醒。',
      },
    ]),
    makeTurn('turn-3', [
      {
        id: 'u-3',
        kind: 'user-message',
        text: '> [助手]\n> 已邀请冯伟、徐秀全评审，并在需求工作流对齐群发出提醒。\n\n他们好像处理了，你再看看',
      },
    ]),
  ]

  // 1. Direct composer QuoteChip with turnId + messageId resolves exact turn & item.
  const chip = createQuoteChip({
    id: 'q-1',
    excerpt: '找到了！润威之前直接给你发过这个链接。',
    roleLabel: '助手',
    turnId: 'turn-1',
    messageId: 'a-1',
  })
  assert.deepEqual(findQuotedSourceTurnId(chip, { turns }), {
    entryId: 'turn-1',
    itemId: 'a-1',
  })

  // 2. Sent user-message quote in turn-3 resolves to turn-2/a-2 (earlier turn, never turn-3 itself).
  const parsedTurn3 = parseSentQuoteMessage(turns[2].items[0].text)
  assert.equal(parsedTurn3.quotes.length, 1)
  assert.deepEqual(
    findQuotedSourceTurnId(parsedTurn3.quotes[0], { turns, beforeTurnId: 'turn-3' }),
    { entryId: 'turn-2', itemId: 'a-2' },
  )

  // 3. Sent user-message quote in turn-2 skips turn-2's own quote envelope and finds turn-1/a-1.
  const parsedTurn2 = parseSentQuoteMessage(turns[1].items[0].text)
  assert.deepEqual(
    findQuotedSourceTurnId(parsedTurn2.quotes[0], { turns, beforeTurnId: 'turn-2' }),
    { entryId: 'turn-1', itemId: 'a-1' },
  )

  // 4. Unloaded older turn resolved via timelineEntries (both direct turnId and replySnippet fallback).
  const timelineEntries = [
    {
      kind: 'turn',
      entryId: 'turn-0',
      turnId: 'turn-0',
      index: 0,
      loaded: false,
      state: 'completed',
      labelKind: 'user',
      snippet: '请检查历史发布流水线配置',
      replySnippet: '历史发布流水线已经在昨日灰度集群完成验证，指标正常。',
      hasToolActivity: false,
      hasUnknownActivity: false,
    },
    {
      kind: 'turn',
      entryId: 'turn-1',
      turnId: 'turn-1',
      index: 1,
      loaded: true,
      state: 'completed',
      labelKind: 'user',
      snippet: '帮我确认白名单配置路径',
      replySnippet: '找到了！润威之前直接给你发过这个链接。',
      hasToolActivity: false,
      hasUnknownActivity: false,
    },
  ]

  assert.deepEqual(
    findQuotedSourceTurnId(
      { turnId: 'turn-0', roleLabel: '助手', fullText: '任意文本' },
      { turns, timelineEntries },
    ),
    { entryId: 'turn-0' },
  )

  assert.deepEqual(
    findQuotedSourceTurnId(
      { roleLabel: '助手', fullText: '历史发布流水线已经在昨日灰度集群完成验证' },
      { turns, timelineEntries, beforeTurnId: 'turn-1' },
    ),
    { entryId: 'turn-0' },
  )

  // 5. Cross-chat quote not present anywhere returns undefined gracefully.
  assert.equal(
    findQuotedSourceTurnId(
      { roleLabel: '助手', fullText: '完全来自另一个不相关会话的引用内容' },
      { turns, timelineEntries, beforeTurnId: 'turn-3' },
    ),
    undefined,
  )
})

test('findQuotedSourceTurnId resolves ancestor turns inside stitched continuation segments with scoped keys', () => {
  const ancestorRef = { providerId: 'codex', remoteSessionId: 'sess-prev' }
  const headRef = { providerId: 'openai', remoteSessionId: 'sess-head' }
  const ancestorTurn = makeTurn('t-1', [
    { id: 'm-1', kind: 'assistant-message', text: '旧会话里的核心结论：先收敛缓存再迁移。' },
  ])
  const headTurn = makeTurn('t-1', [
    { id: 'm-1', kind: 'user-message', text: '> [助手]\n> 旧会话里的核心结论：先收敛缓存再迁移。\n\n继续这个方案' },
  ])

  const stitchedSegments = [
    {
      segmentKey: 'codex::sess-prev',
      chat: { ref: ancestorRef, turns: [ancestorTurn] },
      isHead: false,
      leadingEvents: [],
      trailingEvents: [],
    },
    {
      segmentKey: 'openai::sess-head',
      chat: { ref: headRef, turns: [headTurn] },
      isHead: true,
      leadingEvents: [],
      trailingEvents: [],
    },
  ]

  const quote = parseSentQuoteMessage(headTurn.items[0].text).quotes[0]
  assert.deepEqual(
    findQuotedSourceTurnId(quote, { stitchedSegments, beforeTurnId: 't-1' }),
    {
      entryId: scopedSegmentTurnKey(ancestorRef, 't-1', false),
      itemId: scopedSegmentItemKey(ancestorRef, 'm-1', false),
    },
  )
})

test('createQuoteJumpHandlers jumps + closes preview on match and falls back to pinning preview when unmatched', () => {
  const turns = [
    makeTurn('turn-1', [
      { id: 'a-1', kind: 'assistant-message', text: '核心定位目标文本' },
    ]),
  ]
  const matchedChip = createQuoteChip({
    id: 'q-match',
    excerpt: '核心定位目标文本',
    roleLabel: '助手',
    turnId: 'turn-1',
    messageId: 'a-1',
  })
  const foreignChip = createQuoteChip({
    id: 'q-foreign',
    excerpt: '外部会话不存在的文本',
    roleLabel: '助手',
  })

  const jumpedEntries = []
  let closeCount = 0
  const pinnedClicks = []
  const handlers = createQuoteJumpHandlers({
    turns,
    logRef: { current: null },
    jumpToEntryRef: { current: id => jumpedEntries.push(id) },
    quotes: [matchedChip, foreignChip],
    preview: {
      close: () => {
        closeCount += 1
      },
      onInlineReplacementClick: (id, rect) => {
        pinnedClicks.push({ id, rect })
      },
    },
  })

  handlers.handleInlineQuoteClick('q-match', { left: 10, top: 20, width: 100, height: 20 })
  assert.deepEqual(jumpedEntries, ['turn-1'])
  assert.equal(closeCount, 1)
  assert.equal(pinnedClicks.length, 0)

  handlers.handleInlineQuoteClick('q-foreign', { left: 10, top: 20, width: 100, height: 20 })
  assert.deepEqual(jumpedEntries, ['turn-1'])
  assert.equal(pinnedClicks.length, 1)
  assert.equal(pinnedClicks[0].id, 'q-foreign')

  assert.equal(
    handlers.jumpToSentQuote({ roleLabel: '助手', fullText: '核心定位目标文本', snippet: '核心定位目标文本' }),
    true,
  )
  assert.deepEqual(jumpedEntries, ['turn-1', 'turn-1'])

  assert.equal(
    handlers.jumpToSentQuote({ roleLabel: '助手', fullText: '找不到的内容', snippet: '找不到的内容' }),
    false,
  )
  assert.equal(jumpToQuoteTarget({ target: undefined, logEl: null }), false)
})

test('source & CSS contract: sent-quote popover lifts content-visibility clipping and jump pulse respects reduced motion', async () => {
  const [historyCss, chipsCss, guestPaneSrc] = await Promise.all([
    readFile(new URL('../src/message-history.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-quote-chips.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/guest-chat-pane.tsx', import.meta.url), 'utf8'),
  ])

  assert.match(historyCss, /\.cx-turn:has\(\.cx-sent-quote-item\[data-preview-open="true"\]\)/u)
  assert.match(historyCss, /content-visibility:\s*visible;/u)
  assert.match(chipsCss, /\.cx-quote-jump-target\s*\{/u)
  assert.match(chipsCss, /@keyframes\s+cx-quote-jump-pulse/u)
  assert.doesNotMatch(chipsCss, /!important/u)
  assert.match(guestPaneSrc, /createQuoteJumpHandlers\(/u)
  assert.match(guestPaneSrc, /onJumpToQuote=\{quoteJump\.jumpToSentQuote\}/u)
})
