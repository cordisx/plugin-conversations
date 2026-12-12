import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const {
  buildIndexedSessionTimeline,
  INITIAL_CHAT_TURNS_LIMIT,
  mergeTimelineIndexWithTailTurns,
  parseSessionTimelineIndex,
  planTurnJumpWindow,
  resolveLoadedTurnIndexRange,
} = await import('../src/timeline-index.ts')
const {
  ChatScrollToBottomButton,
  computeDistanceFromBottom,
  SCROLL_TO_BOTTOM_THRESHOLD_PX,
  scrollChatLogToBottom,
  shouldShowScrollToBottom,
} = await import('../src/chat-scroll-to-bottom.tsx')
const { scopedSegmentTurnKey } = await import('../src/continuation-timeline.ts')
const { projectTimelineEntryPreview, resolveTimelineDensity } = await import('../src/timeline-model.ts')
const { SessionTimeline } = await import('../src/session-timeline.tsx')
const { messages } = await import('../src/locales.ts')

const zhDict = messages(0)
const enDict = messages(1)
const tZh = key => zhDict[key] ?? key
const tEn = key => enDict[key] ?? key

function makeTurn(index) {
  return {
    id: `turn-${index}`,
    state: 'completed',
    items: [
      { id: `u-${index}`, kind: 'user-message', text: `第 ${index} 轮提问：验证时间线索引` },
      { id: `a-${index}`, kind: 'assistant-message', text: `第 ${index} 轮回复：已完成校验` },
    ],
  }
}

function makeTimelineIndex(totalTurns, includeCursors = true) {
  return {
    totalTurns,
    turns: Array.from({ length: totalTurns }, (_, idx) => ({
      index: idx + 1,
      turnId: `turn-${idx + 1}`,
      messageId: `u-${idx + 1}`,
      preview: `第 ${idx + 1} 轮提问：验证时间线索引`,
      timestamp: new Date(Date.UTC(2026, 11, 12, 8, idx, 0)).toISOString(),
      ...(includeCursors && idx > 0 ? { cursor: `v1:turn:${idx}` } : {}),
    })),
  }
}

test('parseSessionTimelineIndex parses valid Host payloads and degrades gracefully when absent or malformed', () => {
  assert.equal(parseSessionTimelineIndex(undefined), undefined)
  assert.equal(parseSessionTimelineIndex(null), undefined)
  assert.equal(parseSessionTimelineIndex({ totalTurns: 5 }), undefined)

  const parsed = parseSessionTimelineIndex({
    totalTurns: 120,
    turns: [
      { index: 1, turnId: 't-1', preview: '  First\n  question  ', cursor: undefined },
      { index: 2, turnId: 't-2', preview: 'Second question', cursor: 'v1:4096' },
    ],
  })
  assert.ok(parsed)
  assert.equal(parsed.totalTurns, 120)
  assert.equal(parsed.turns.length, 2)
  assert.equal(parsed.turns[0].preview, 'First question')
  assert.equal(parsed.turns[1].cursor, 'v1:4096')
})

test('buildIndexedSessionTimeline renders all 120 ticks in one shot from timelineIndex and falls back cleanly without index', () => {
  assert.equal(INITIAL_CHAT_TURNS_LIMIT, 20)
  const loadedTail = Array.from({ length: 20 }, (_, i) => makeTurn(101 + i))
  const headChat = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-120' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/tmp/workspace',
    state: 'active',
    turns: loadedTail,
  }
  const segments = [{
    segmentKey: 'openai/sess-120',
    chat: headChat,
    isHead: true,
    leadingEvents: [],
    trailingEvents: [],
  }]

  const fullIndex = makeTimelineIndex(120, true)
  const indexedEntries = buildIndexedSessionTimeline({
    segments,
    headTimelineIndex: fullIndex,
    scopedTurnKey: scopedSegmentTurnKey,
  })
  assert.equal(indexedEntries.length, 120)
  assert.equal(indexedEntries[9].entryId, 'turn-10')
  assert.equal(indexedEntries[9].loaded, false)
  assert.equal(indexedEntries[9].totalTurns, 120)
  assert.equal(indexedEntries[100].entryId, 'turn-101')
  assert.equal(indexedEntries[100].loaded, true)
  assert.equal(indexedEntries[100].replySnippet, '第 101 轮回复：已完成校验')

  const unloadedPreview = projectTimelineEntryPreview(indexedEntries[9], tZh)
  assert.equal(unloadedPreview.indexLabel, '#10 / 120')
  assert.equal(unloadedPreview.title, '第 10 轮提问：验证时间线索引')
  assert.equal(unloadedPreview.status, '点击跳转并加载')

  // Fallback without Host timelineIndex renders loaded turns only, all marked loaded.
  const fallbackEntries = buildIndexedSessionTimeline({
    segments,
    headTimelineIndex: undefined,
    scopedTurnKey: scopedSegmentTurnKey,
  })
  assert.equal(fallbackEntries.length, 20)
  assert.equal(fallbackEntries[0].entryId, 'turn-101')
  assert.equal(fallbackEntries[0].loaded, true)

  // Live tail merge appends new turns beyond index.totalTurns cleanly.
  const mergedIdx = mergeTimelineIndexWithTailTurns(fullIndex, [makeTurn(121)])
  assert.equal(mergedIdx?.totalTurns, 121)
  assert.equal(mergedIdx?.turns.at(-1)?.turnId, 'turn-121')
})

test('planTurnJumpWindow chooses scroll-only for loaded turns, 1-shot seek with cursors, and paginate fallback without cursors', () => {
  const indexWithCursors = makeTimelineIndex(120, true)
  const loadedTailIds = new Set(Array.from({ length: 20 }, (_, i) => `turn-${101 + i}`))

  const scrollPlan = planTurnJumpWindow({
    timelineIndex: indexWithCursors,
    targetEntryId: 'turn-110',
    loadedTurnIds: loadedTailIds,
  })
  assert.deepEqual(scrollPlan, { action: 'scroll-only', targetEntryId: 'turn-110' })

  const seekPlan = planTurnJumpWindow({
    timelineIndex: indexWithCursors,
    targetEntryId: 'turn-10',
    loadedTurnIds: loadedTailIds,
  })
  assert.equal(seekPlan?.action, 'seek-window')
  if (seekPlan?.action === 'seek-window') {
    assert.equal(seekPlan.targetIndex, 10)
    // pos=9, afterContext=8 -> desiredEndPos=17 -> boundary at pos=18 (cursor 'v1:turn:18').
    assert.equal(seekPlan.beforeCursor, 'v1:turn:18')
    assert.equal(seekPlan.directBeforeCursor, 'v1:turn:10')
  }

  const indexNoCursors = makeTimelineIndex(120, false)
  const fallbackPlan = planTurnJumpWindow({
    timelineIndex: indexNoCursors,
    targetEntryId: 'turn-10',
    loadedTurnIds: loadedTailIds,
  })
  assert.deepEqual(fallbackPlan, {
    action: 'paginate-older',
    targetEntryId: 'turn-10',
    targetIndex: 10,
  })

  const range = resolveLoadedTurnIndexRange(indexWithCursors, Array.from({ length: 20 }, (_, i) => makeTurn(1 + i)))
  assert.deepEqual(range, { startPos: 0, endPos: 19 })
})

test('SessionTimeline renders 120-turn one-shot rail cleanly with unloaded/jumping states and graceful fallback', () => {
  assert.equal(resolveTimelineDensity(1), 'comfortable')
  assert.equal(resolveTimelineDensity(32), 'comfortable')
  assert.equal(resolveTimelineDensity(33), 'compact')
  assert.equal(resolveTimelineDensity(64), 'compact')
  assert.equal(resolveTimelineDensity(65), 'dense')
  assert.equal(resolveTimelineDensity(120), 'dense')

  const entries = Array.from({ length: 120 }, (_, idx) => ({
    kind: 'turn',
    entryId: `turn-${idx + 1}`,
    turnId: `turn-${idx + 1}`,
    index: idx + 1,
    totalTurns: 120,
    loaded: idx >= 100,
    state: 'completed',
    labelKind: 'user',
    snippet: `第 ${idx + 1} 轮提问`,
    replySnippet: idx >= 100 ? `第 ${idx + 1} 轮回复` : undefined,
    hasToolActivity: false,
    hasUnknownActivity: false,
  }))

  const fullIndexHtml = renderToStaticMarkup(
    React.createElement(SessionTimeline, {
      t: tZh,
      entries,
      activeEntryId: 'turn-120',
      jumpingEntryId: 'turn-10',
      hasFullIndex: true,
      hasOlderTurns: true,
      loadingOlder: false,
      narrow: false,
      onSelectEntry: () => {},
    }),
  )
  assert.match(fullIndexHtml, /data-density="dense"/u)
  assert.doesNotMatch(fullIndexHtml, /cx-timeline-older-indicator/u)
  assert.equal((fullIndexHtml.match(/data-timeline-entry="/gu) ?? []).length, 120)
  assert.equal((fullIndexHtml.match(/data-loaded="false"/gu) ?? []).length, 100)
  assert.match(fullIndexHtml, /data-timeline-entry="turn-10"[^>]*data-jumping="true"/u)

  // Older Host fallback (hasFullIndex=false, hasOlderTurns=true) preserves the legacy older-history dots.
  const fallbackHtml = renderToStaticMarkup(
    React.createElement(SessionTimeline, {
      t: tEn,
      entries: entries.slice(100),
      activeEntryId: 'turn-120',
      hasFullIndex: false,
      hasOlderTurns: true,
      loadingOlder: true,
      narrow: false,
      onSelectEntry: () => {},
    }),
  )
  assert.match(fallbackHtml, /class="cx-timeline-older-indicator"/u)
  assert.match(fallbackHtml, /Loading older history/u)
})

test('scroll-to-bottom threshold, helper, and button SSR behave accurately across zh/en and motion settings', () => {
  assert.equal(SCROLL_TO_BOTTOM_THRESHOLD_PX, 120)
  assert.equal(computeDistanceFromBottom(null), 0)
  assert.equal(shouldShowScrollToBottom({ scrollHeight: 500, clientHeight: 600, scrollTop: 0 }), false)
  assert.equal(shouldShowScrollToBottom({ scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 }), false)
  assert.equal(shouldShowScrollToBottom({ scrollHeight: 2000, clientHeight: 600, scrollTop: 1280 }), false)
  assert.equal(shouldShowScrollToBottom({ scrollHeight: 2000, clientHeight: 600, scrollTop: 1279 }), true)

  const scrollCalls = []
  const mockWithScrollTo = {
    scrollTop: 200,
    scrollHeight: 2400,
    clientHeight: 600,
    scrollTo: opts => scrollCalls.push(opts),
  }
  scrollChatLogToBottom(mockWithScrollTo)
  assert.deepEqual(scrollCalls, [{ top: 2400, behavior: 'smooth' }])

  const mockFallback = { scrollTop: 200, scrollHeight: 2400, clientHeight: 600 }
  scrollChatLogToBottom(mockFallback)
  assert.equal(mockFallback.scrollTop, 2400)

  const hiddenHtml = renderToStaticMarkup(
    React.createElement(ChatScrollToBottomButton, { t: tZh, visible: false, onClick: () => {} }),
  )
  assert.equal(hiddenHtml, '')

  const zhHtml = renderToStaticMarkup(
    React.createElement(ChatScrollToBottomButton, { t: tZh, visible: true, onClick: () => {} }),
  )
  assert.match(zhHtml, /class="cx-scroll-bottom-wrap"/u)
  assert.match(zhHtml, /class="cx-scroll-bottom-btn"/u)
  assert.match(zhHtml, /aria-label="滚动到底部"/u)

  const enHtml = renderToStaticMarkup(
    React.createElement(ChatScrollToBottomButton, { t: tEn, visible: true, onClick: () => {} }),
  )
  assert.match(enHtml, /aria-label="Scroll to bottom"/u)
})

test('long-chat UX CSS and zero-jank architecture follow ownership, memoization, and accessibility guardrails', async () => {
  const [messageHistoryCss, timelineCss, chatStageSrc, chatTurnItemSrc, chatHistorySrc] = await Promise.all([
    readFile(new URL('../src/message-history.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/session-timeline.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-stage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-turn-item.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-chat-history.ts', import.meta.url), 'utf8'),
  ])

  for (const css of [messageHistoryCss, timelineCss]) {
    assert.doesNotMatch(css, /!important/u)
    assert.doesNotMatch(css, /\.cxr-/u)
    assert.match(css, /:focus-visible/u)
    assert.match(css, /prefers-reduced-motion:\s*reduce/u)
    assert.match(css, /forced-colors:\s*active/u)
  }

  assert.match(messageHistoryCss, /content-visibility:\s*auto/u)
  assert.match(messageHistoryCss, /contain-intrinsic-size:\s*auto\s+220px/u)
  assert.match(timelineCss, /\.cx-timeline-preview-index\b/u)
  assert.match(timelineCss, /data-loaded="false"/u)
  assert.match(timelineCss, /data-jumping="true"/u)
  assert.match(chatStageSrc, /ChatScrollToBottomButton/u)
  assert.match(chatTurnItemSrc, /export const ChatTurnItem = memo\(/u)
  assert.doesNotMatch(chatHistorySrc, /backfillRecentHistoryTurns/u)
})
