import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const {
  CHAT_LOG_STICK_BOTTOM_THRESHOLD_PX,
  TRACE_SCROLL_AT_BOTTOM_THRESHOLD_PX,
  applyChatScrollSnapshot,
  captureChatScrollSnapshot,
  computeRestoredScrollTarget,
  createTraceScrollRestoreState,
} = await import('../src/use-trace-scroll-restore.ts')

function makeScrollElement({ scrollTop = 0, scrollHeight = 2400, clientHeight = 600 } = {}) {
  return {
    scrollTop,
    scrollHeight,
    clientHeight,
  }
}

test('captureChatScrollSnapshot distinguishes exact bottom, sticky-bottom zone, and mid-page offsets', () => {
  assert.equal(captureChatScrollSnapshot(null, true), undefined)
  assert.equal(captureChatScrollSnapshot(undefined, false), undefined)

  // Exact bottom (even if stickBottom ref was stale false)
  const exactBottom = captureChatScrollSnapshot(
    makeScrollElement({ scrollTop: 1800, scrollHeight: 2400, clientHeight: 600 }),
    false,
  )
  assert.deepEqual(exactBottom, {
    scrollTop: 1800,
    scrollHeight: 2400,
    clientHeight: 600,
    atBottom: true,
  })

  // Within <= 24px threshold from bottom
  const withinAtBottom = captureChatScrollSnapshot(
    makeScrollElement({
      scrollTop: 1800 - TRACE_SCROLL_AT_BOTTOM_THRESHOLD_PX,
      scrollHeight: 2400,
      clientHeight: 600,
    }),
    false,
  )
  assert.equal(withinAtBottom?.atBottom, true)

  // Within sticky zone (< 96px) while stickBottom is true
  const withinSticky = captureChatScrollSnapshot(
    makeScrollElement({
      scrollTop: 1800 - (CHAT_LOG_STICK_BOTTOM_THRESHOLD_PX - 10),
      scrollHeight: 2400,
      clientHeight: 600,
    }),
    true,
  )
  assert.equal(withinSticky?.atBottom, true)

  // Beyond 24px when stickBottom is false -> preserve exact offset
  const aboveThresholdNotSticky = captureChatScrollSnapshot(
    makeScrollElement({ scrollTop: 1740, scrollHeight: 2400, clientHeight: 600 }),
    false,
  )
  assert.equal(aboveThresholdNotSticky?.atBottom, false)
  assert.equal(aboveThresholdNotSticky?.scrollTop, 1740)

  // Mid-page (420px): treated as NOT at bottom even if stickBottom was stale true before scroll flushed
  const midPage = captureChatScrollSnapshot(
    makeScrollElement({ scrollTop: 420, scrollHeight: 2400, clientHeight: 600 }),
    true,
  )
  assert.deepEqual(midPage, {
    scrollTop: 420,
    scrollHeight: 2400,
    clientHeight: 600,
    atBottom: false,
  })

  // Short non-scrollable container stays pinned to bottom
  const shortLog = captureChatScrollSnapshot(
    makeScrollElement({ scrollTop: 0, scrollHeight: 320, clientHeight: 600 }),
    false,
  )
  assert.equal(shortLog?.atBottom, true)

  // Unmeasured (0x0) element falls back to stickBottom
  assert.equal(
    captureChatScrollSnapshot(makeScrollElement({ scrollTop: 0, scrollHeight: 0, clientHeight: 0 }), true)?.atBottom,
    true,
  )
  assert.equal(
    captureChatScrollSnapshot(makeScrollElement({ scrollTop: 0, scrollHeight: 0, clientHeight: 0 }), false)?.atBottom,
    false,
  )
})

test('computeRestoredScrollTarget & applyChatScrollSnapshot restore bottom, exact mid-page, clamping, and drift check', () => {
  // 1. At-bottom snapshot pins to new scrollHeight and keeps stickBottom=true
  const bottomEl = makeScrollElement({ scrollTop: 0, scrollHeight: 2800, clientHeight: 600 })
  const stickRef = { current: false }
  const bottomSnap = { scrollTop: 1800, scrollHeight: 2400, clientHeight: 600, atBottom: true }
  const bottomTarget = applyChatScrollSnapshot(bottomEl, bottomSnap, stickRef)
  assert.deepEqual(bottomTarget, { scrollTop: 2800, stickBottom: true })
  assert.equal(bottomEl.scrollTop, 2800)
  assert.equal(stickRef.current, true)

  // 2. Mid-page snapshot restores exact scrollTop and keeps stickBottom=false
  const midEl = makeScrollElement({ scrollTop: 0, scrollHeight: 2400, clientHeight: 600 })
  stickRef.current = true
  const midSnap = { scrollTop: 420, scrollHeight: 2400, clientHeight: 600, atBottom: false }
  const midTarget = applyChatScrollSnapshot(midEl, midSnap, stickRef)
  assert.deepEqual(midTarget, { scrollTop: 420, stickBottom: false })
  assert.equal(midEl.scrollTop, 420)
  assert.equal(stickRef.current, false)

  // 3. Mid-page snapshot clamps safely when container shrank
  const shrunkEl = makeScrollElement({ scrollTop: 0, scrollHeight: 900, clientHeight: 600 })
  assert.deepEqual(computeRestoredScrollTarget(shrunkEl, midSnap), {
    scrollTop: 300,
    stickBottom: false,
  })

  // 4. onlyIfDrifted skips redundant writes when already exact, but re-pins when layout grew
  let writeCount = 0
  const trackedEl = {
    _scrollTop: 420,
    scrollHeight: 2400,
    clientHeight: 600,
    get scrollTop() {
      return this._scrollTop
    },
    set scrollTop(v) {
      writeCount += 1
      this._scrollTop = v
    },
  }
  applyChatScrollSnapshot(trackedEl, midSnap, stickRef, { onlyIfDrifted: true })
  assert.equal(writeCount, 0, 'must not rewrite scrollTop when already within 0.5px')

  trackedEl._scrollTop = 1800
  trackedEl.scrollHeight = 2600
  applyChatScrollSnapshot(trackedEl, bottomSnap, stickRef, { onlyIfDrifted: true })
  assert.equal(writeCount, 1, 'must re-pin when scrollHeight grew after layout settle')
  assert.equal(trackedEl._scrollTop, 2600)
  assert.equal(stickRef.current, true)
})

test('createTraceScrollRestoreState handles normal toggle, skip-on-jump, scroll guarding, and session isolation', () => {
  const state = createTraceScrollRestoreState('openai:sess-1')
  const el = makeScrollElement({ scrollTop: 420, scrollHeight: 2400, clientHeight: 600 })

  // Capture before open -> guard scroll updates while open -> restore on close
  const snap = state.captureBeforeOpen(el, false)
  assert.equal(snap?.scrollTop, 420)
  assert.equal(snap?.atBottom, false)
  assert.equal(state.isScrollGuarded(true), true)
  assert.equal(state.isScrollGuarded(false), false)

  const toRestore = state.beginCloseRestore()
  assert.deepEqual(toRestore, snap)
  assert.equal(state.isRestoring(), true)
  assert.equal(state.isScrollGuarded(false), true)

  // Rapid reopen while layout is temporarily collapsed preserves valid in-flight snapshot
  const preserved = state.captureBeforeOpen(
    makeScrollElement({ scrollTop: 0, scrollHeight: 400, clientHeight: 600 }),
    true,
  )
  assert.deepEqual(preserved, snap)

  // Skip restore on explicit Jump-to-Turn / Locate-Step
  state.markSkipNextRestore()
  assert.equal(state.beginCloseRestore(), undefined)
  assert.equal(state.isRestoring(), false)

  // Next normal open -> close works again after skip was consumed
  state.captureBeforeOpen(makeScrollElement({ scrollTop: 1800, scrollHeight: 2400, clientHeight: 600 }), true)
  const restoredBottom = state.beginCloseRestore()
  assert.equal(restoredBottom?.atBottom, true)
  state.finishRestore()
  assert.equal(state.isRestoring(), false)

  // Switching sessions clears saved snapshot so one session never leaks into another
  state.captureBeforeOpen(makeScrollElement({ scrollTop: 777, scrollHeight: 2400, clientHeight: 600 }), false)
  assert.equal(state.getSavedSnapshot()?.scrollTop, 777)
  assert.equal(state.resetForSession('openai:sess-1'), false)
  assert.equal(state.getSavedSnapshot()?.scrollTop, 777)
  assert.equal(state.resetForSession('openai:sess-2'), true)
  assert.equal(state.getSavedSnapshot(), undefined)
  assert.equal(state.beginCloseRestore(), undefined)
})

test('wiring check: chat-pane and use-trace-panel stay <= 1000 lines and integrate useTraceScrollRestore cleanly', async () => {
  const [chatPaneSrc, chatStageSrc, useTraceSrc, restoreSrc] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-stage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-trace-panel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-trace-scroll-restore.ts', import.meta.url), 'utf8'),
  ])

  assert.ok(chatPaneSrc.split('\n').length <= 1000, 'src/chat-pane.tsx must remain <= 1000 lines')
  assert.ok(useTraceSrc.split('\n').length <= 1000, 'src/use-trace-panel.tsx must remain <= 1000 lines')
  assert.ok(restoreSrc.split('\n').length <= 1000, 'src/use-trace-scroll-restore.ts must remain <= 1000 lines')

  assert.match(useTraceSrc, /useTraceScrollRestore/u)
  assert.match(useTraceSrc, /scrollRestore\.captureBeforeOpen\(\)/u)
  assert.match(useTraceSrc, /scrollRestore\.skipNextRestore\(\)/u)
  assert.match(chatPaneSrc, /onScrollStickChange=\{tracePanel\.handleScrollStickChange\}/u)
  assert.match(`${chatPaneSrc}\n${chatStageSrc}`, /if \((?:tracePanel\.)?isScrollRestoreActive\(\)\) return/u)
})
