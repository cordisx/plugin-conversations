import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const {
  backfillRecentHistoryTurns,
  computeNextBackfillLimit,
  RECENT_TIMELINE_BACKFILL_MAX_REQUESTS,
  RECENT_TIMELINE_TURN_TARGET,
} = await import('../src/chat-history-backfill.ts')
const {
  ChatScrollToBottomButton,
  computeDistanceFromBottom,
  SCROLL_TO_BOTTOM_THRESHOLD_PX,
  scrollChatLogToBottom,
  shouldShowScrollToBottom,
} = await import('../src/chat-scroll-to-bottom.tsx')
const { resolveTimelineDensity } = await import('../src/timeline-model.ts')
const { SessionTimeline } = await import('../src/session-timeline.tsx')
const { messages } = await import('../src/locales.ts')

const zhDict = messages(0)
const enDict = messages(1)
const tZh = key => zhDict[key] ?? key
const tEn = key => enDict[key] ?? key

function makeTimelineEntries(count) {
  return Array.from({ length: count }, (_, idx) => ({
    kind: 'turn',
    entryId: `turn-${idx + 1}`,
    turnId: `turn-${idx + 1}`,
    index: idx + 1,
    state: 'completed',
    labelKind: 'user',
    snippet: `第 ${idx + 1} 轮提问`,
    replySnippet: `第 ${idx + 1} 轮回复`,
  }))
}

test('computeNextBackfillLimit bounds each backfill request cleanly to reach target 100', () => {
  assert.equal(RECENT_TIMELINE_TURN_TARGET, 100)
  assert.equal(RECENT_TIMELINE_BACKFILL_MAX_REQUESTS, 6)
  assert.equal(computeNextBackfillLimit(30), 30)
  assert.equal(computeNextBackfillLimit(60), 30)
  assert.equal(computeNextBackfillLimit(90), 10)
  assert.equal(computeNextBackfillLimit(100), undefined)
  assert.equal(computeNextBackfillLimit(140), undefined)
  assert.equal(computeNextBackfillLimit(0, 100, 30), 30)
})

test('backfillRecentHistoryTurns loads progressively up to 100 turns and preserves older cursor for scroll-up', async () => {
  const requests = []
  let loaded = 30
  const result = await backfillRecentHistoryTurns({
    initialTurnCount: 30,
    initialHasOlder: true,
    initialBeforeCursor: 'cursor-170',
    isCancelled: () => false,
    fetchOlderPage: async (cursor, limit) => {
      requests.push({ cursor, limit })
      loaded += limit
      const remainingOlder = 200 - loaded
      return {
        ok: true,
        addedCount: limit,
        totalLoadedCount: loaded,
        hasOlderTurns: remainingOlder > 0,
        nextBeforeCursor: remainingOlder > 0 ? `cursor-${remainingOlder}` : undefined,
      }
    },
  })

  assert.deepEqual(requests, [
    { cursor: 'cursor-170', limit: 30 },
    { cursor: 'cursor-140', limit: 30 },
    { cursor: 'cursor-110', limit: 10 },
  ])
  assert.equal(result.requestsMade, 3)
  assert.equal(result.loadedCount, 100)
  assert.equal(result.hasOlderTurns, true)
  assert.equal(result.nextBeforeCursor, 'cursor-100')
  assert.equal(result.reachedTarget, true)
})

test('backfillRecentHistoryTurns stops cleanly when older history is exhausted before 100 turns', async () => {
  const requests = []
  const result = await backfillRecentHistoryTurns({
    initialTurnCount: 30,
    initialHasOlder: true,
    initialBeforeCursor: 'cursor-25',
    isCancelled: () => false,
    fetchOlderPage: async (cursor, limit) => {
      requests.push({ cursor, limit })
      return {
        ok: true,
        addedCount: 25,
        totalLoadedCount: 55,
        hasOlderTurns: false,
        nextBeforeCursor: undefined,
      }
    },
  })

  assert.equal(requests.length, 1)
  assert.equal(result.loadedCount, 55)
  assert.equal(result.hasOlderTurns, false)
  assert.equal(result.nextBeforeCursor, undefined)
  assert.equal(result.reachedTarget, true)
})

test('backfillRecentHistoryTurns enforces bounded request budget, cycle/no-progress guards, and cancellation', async () => {
  // 1. Bounded request budget with tiny server pages (5 turns each).
  let tinyLoaded = 10
  const bounded = await backfillRecentHistoryTurns({
    initialTurnCount: 10,
    initialHasOlder: true,
    initialBeforeCursor: 'tiny-1',
    maxRequests: 4,
    isCancelled: () => false,
    fetchOlderPage: async (_cursor, _limit) => {
      tinyLoaded += 5
      return {
        ok: true,
        addedCount: 5,
        totalLoadedCount: tinyLoaded,
        hasOlderTurns: true,
        nextBeforeCursor: `tiny-${tinyLoaded}`,
      }
    },
  })
  assert.equal(bounded.requestsMade, 4)
  assert.equal(bounded.loadedCount, 30)
  assert.equal(bounded.reachedTarget, false)

  // 2. Repeated cursor cycle guard stops after 1 request.
  const cycle = await backfillRecentHistoryTurns({
    initialTurnCount: 30,
    initialHasOlder: true,
    initialBeforeCursor: 'stuck-cursor',
    isCancelled: () => false,
    fetchOlderPage: async () => ({
      ok: true,
      addedCount: 10,
      totalLoadedCount: 40,
      hasOlderTurns: true,
      nextBeforeCursor: 'stuck-cursor',
    }),
  })
  assert.equal(cycle.requestsMade, 1)

  // 3. Zero-progress page stops immediately.
  const noProgress = await backfillRecentHistoryTurns({
    initialTurnCount: 30,
    initialHasOlder: true,
    initialBeforeCursor: 'empty-1',
    isCancelled: () => false,
    fetchOlderPage: async () => ({
      ok: true,
      addedCount: 0,
      totalLoadedCount: 30,
      hasOlderTurns: true,
      nextBeforeCursor: 'empty-2',
    }),
  })
  assert.equal(noProgress.requestsMade, 1)

  // 4. Cancellation on session switch/unmount stops before issuing next page.
  let cancelled = false
  let callsAfterCancel = 0
  const cancelledRes = await backfillRecentHistoryTurns({
    initialTurnCount: 30,
    initialHasOlder: true,
    initialBeforeCursor: 'c-1',
    isCancelled: () => cancelled,
    fetchOlderPage: async cursor => {
      if (cancelled) callsAfterCancel += 1
      cancelled = true
      return {
        ok: true,
        addedCount: 30,
        totalLoadedCount: 60,
        hasOlderTurns: true,
        nextBeforeCursor: `${cursor}-next`,
      }
    },
  })
  assert.equal(cancelledRes.requestsMade, 1)
  assert.equal(callsAfterCancel, 0)

  // 5. Transient error stops cleanly without throwing.
  const errored = await backfillRecentHistoryTurns({
    initialTurnCount: 30,
    initialHasOlder: true,
    initialBeforeCursor: 'err-1',
    isCancelled: () => false,
    fetchOlderPage: async () => ({ ok: false, reason: 'error' }),
  })
  assert.equal(errored.requestsMade, 1)
  assert.equal(errored.loadedCount, 30)
})

test('SessionTimeline adapts density for 100 turns and renders older-history indicator cleanly', () => {
  assert.equal(resolveTimelineDensity(1), 'comfortable')
  assert.equal(resolveTimelineDensity(32), 'comfortable')
  assert.equal(resolveTimelineDensity(33), 'compact')
  assert.equal(resolveTimelineDensity(64), 'compact')
  assert.equal(resolveTimelineDensity(65), 'dense')
  assert.equal(resolveTimelineDensity(100), 'dense')

  const denseHtml = renderToStaticMarkup(
    React.createElement(SessionTimeline, {
      t: tZh,
      entries: makeTimelineEntries(100),
      activeEntryId: 'turn-60',
      hasOlderTurns: true,
      loadingOlder: true,
      narrow: false,
      onSelectEntry: () => {},
    }),
  )
  assert.match(denseHtml, /data-density="dense"/u)
  assert.match(denseHtml, /class="cx-timeline-older-indicator"/u)
  assert.match(denseHtml, /data-loading="true"/u)
  assert.match(denseHtml, /正在加载更早的历史记录/u)
  assert.equal((denseHtml.match(/data-timeline-entry="/gu) ?? []).length, 100)

  const completeHtml = renderToStaticMarkup(
    React.createElement(SessionTimeline, {
      t: tEn,
      entries: makeTimelineEntries(12),
      activeEntryId: 'turn-12',
      hasOlderTurns: false,
      loadingOlder: false,
      narrow: false,
      onSelectEntry: () => {},
    }),
  )
  assert.match(completeHtml, /data-density="comfortable"/u)
  assert.doesNotMatch(completeHtml, /cx-timeline-older-indicator/u)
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
  assert.match(zhHtml, /title="滚动到底部"/u)

  const enHtml = renderToStaticMarkup(
    React.createElement(ChatScrollToBottomButton, { t: tEn, visible: true, onClick: () => {} }),
  )
  assert.match(enHtml, /aria-label="Scroll to bottom"/u)
  assert.match(enHtml, /title="Scroll to bottom"/u)
})

test('long-chat UX CSS and ChatPane wiring follow repository ownership and accessibility guardrails', async () => {
  const [messageHistoryCss, timelineCss, chatPaneSrc, chatHistorySrc] = await Promise.all([
    readFile(new URL('../src/message-history.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/session-timeline.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-chat-history.ts', import.meta.url), 'utf8'),
  ])

  for (const css of [messageHistoryCss, timelineCss]) {
    assert.doesNotMatch(css, /!important/u)
    assert.doesNotMatch(css, /\.cxr-/u)
    assert.match(css, /:focus-visible/u)
    assert.match(css, /prefers-reduced-motion:\s*reduce/u)
    assert.match(css, /forced-colors:\s*active/u)
  }

  assert.match(messageHistoryCss, /\.cx-scroll-bottom-wrap\b/u)
  assert.match(messageHistoryCss, /\.cx-scroll-bottom-btn\b/u)
  assert.match(timelineCss, /\.cx-timeline-older-indicator\b/u)
  assert.match(timelineCss, /data-density="dense"/u)
  assert.match(chatPaneSrc, /ChatScrollToBottomButton/u)
  assert.match(chatPaneSrc, /stickBottomRef:\s*stickBottom/u)
  assert.match(chatHistorySrc, /backfillRecentHistoryTurns/u)
})
