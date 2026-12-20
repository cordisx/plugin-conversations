import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const { buildTraceWaterfall, FULL_WATERFALL_RANGE } = await import('../src/trace-waterfall-model.ts')
const {
  buildOverviewBuckets,
  buildOverviewMinimap,
  buildOverviewTurnSummaries,
  computeOverviewAxisTicks,
  computeOverviewBucketCount,
  computeQuickRange,
  computeTurnBoundaryHairlines,
  describeActiveRange,
  panWaterfallRange,
  rangesNearlyEqual,
  resizeWaterfallRange,
  resolveOverviewHover,
  zoomWaterfallRangeAt,
} = await import('../src/trace-overview-model.ts')

function makeSyntheticSession(turnCount, { withRealTiming = false, errorTurns = [] } = {}) {
  const errorSet = new Set(errorTurns)
  const baseMs = Date.parse('2026-12-09T10:00:00.000Z')
  let cursorMs = baseMs
  const turns = []

  for (let t = 1; t <= turnCount; t += 1) {
    const items = []
    const stepTime = ms => {
      const start = cursorMs
      cursorMs += ms
      return withRealTiming
        ? { startedAt: new Date(start).toISOString(), completedAt: new Date(cursorMs).toISOString() }
        : {}
    }

    items.push({
      id: `u-${t}`,
      kind: 'user-message',
      text: `Turn ${t}: investigate module ${t % 7} and run checks`,
      ...stepTime(400),
    })

    items.push({
      id: `r-${t}`,
      kind: 'reasoning',
      text: `Analyzing turn ${t} workspace state and selecting tool calls`,
      ...stepTime(1200 + (t % 4) * 300),
    })

    // Vary tool burst density across turns so the histogram has clear peaks and valleys.
    const toolBurst = t % 12 === 0 ? 10 : t % 5 === 0 ? 5 : 2
    for (let k = 1; k <= toolBurst; k += 1) {
      const isFail = errorSet.has(t) && k === 1
      items.push({
        id: `tool-${t}-${k}`,
        kind: 'tool',
        text: isFail ? `npm test -- turn-${t}\nOutput:\nFAIL` : `rg --files src/mod-${t}-${k}`,
        ...stepTime(isFail ? 1800 : 700),
        activity: {
          contract: HISTORY_ACTIVITY_CONTRACT_V1,
          schemaVersion: 1,
          kind: 'tool',
          state: isFail ? 'failed' : 'completed',
          name: isFail ? 'functions / exec' : 'search / rg',
          exitCode: isFail ? 1 : 0,
        },
      })
    }

    items.push({
      id: `a-${t}`,
      kind: 'assistant-message',
      text: `Completed turn ${t} summary with ${toolBurst} tool calls.`,
      ...stepTime(900),
    })

    turns.push({
      id: `turn-${t}`,
      state: 'completed',
      items,
    })
  }

  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: `sess-${turnCount}` },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: `Session (${turnCount} turns)`,
    state: 'active',
    turns,
  }
}

test('60-turn / 370+ step session: stacked density histogram, pinned error beacons, and zero-overlap axis', () => {
  const session = makeSyntheticSession(60, { withRealTiming: false, errorTurns: [14, 42] })
  const wf = buildTraceWaterfall(session)
  assert.ok(wf.entries.length >= 370, `expected >= 370 entries, got ${wf.entries.length}`)

  const turns = buildOverviewTurnSummaries(wf.entries, wf.hasRealTiming)
  assert.equal(turns.length, 60)
  assert.equal(turns[0]?.turnNumber, 1)
  assert.equal(turns[59]?.turnNumber, 60)
  assert.equal(turns[13]?.errorCount, 1)
  assert.equal(turns[41]?.errorCount, 1)
  assert.match(turns[13]?.preview ?? '', /Turn 14:/u)

  // Non-overlapping sequential turn spans when timestamps are absent.
  for (let i = 1; i < turns.length; i += 1) {
    assert.ok(
      turns[i].startPct >= turns[i - 1].endPct - 0.05,
      `turn #${turns[i].turnNumber} should not overlap turn #${turns[i - 1].turnNumber}`,
    )
  }

  // Responsive bucket count & stacked category composition.
  const bucketCount = computeOverviewBucketCount(920)
  assert.ok(bucketCount >= 80 && bucketCount <= 160)
  const buckets = buildOverviewBuckets(wf.entries, bucketCount, wf.hasRealTiming)
  assert.equal(buckets.length, bucketCount)

  const errorBuckets = buckets.filter(b => b.hasError)
  assert.equal(errorBuckets.length, 2, 'synthetic errors should pin sharply onto exactly 2 error beacons')
  for (const bucket of buckets) {
    if (bucket.totalCount > 0) {
      assert.ok(bucket.heightPct >= 14 && bucket.heightPct <= 100)
      const segSum = bucket.messagePct + bucket.reasoningPct + bucket.toolPct + bucket.notableToolPct + bucket.errorPct
      assert.ok(Math.abs(segSum - 100) <= 0.1, `stacked ratios should sum to 100, got ${segSum}`)
    }
  }

  // Collision-free axis guarantee across desktop, medium, and narrow widths.
  for (const widthPx of [960, 640, 360]) {
    const ticks = computeOverviewAxisTicks(turns, widthPx, wf.hasRealTiming, wf.totalSpanMs)
    assert.ok(ticks.length >= 2 && ticks.length <= 7, `expected 2..7 ticks at ${widthPx}px, got ${ticks.length}`)
    assert.equal(ticks[0]?.label, '#1')
    assert.equal(ticks[ticks.length - 1]?.label, '#60')
    for (let i = 1; i < ticks.length; i += 1) {
      const gapPx = ((ticks[i].pct - ticks[i - 1].pct) / 100) * widthPx
      assert.ok(gapPx >= 56, `ticks ${ticks[i - 1].label} and ${ticks[i].label} too close (${gapPx.toFixed(1)}px)`)
    }
  }

  // Hairlines stay decimated to >= 6px separation.
  const hairlines = computeTurnBoundaryHairlines(turns, 600)
  for (let i = 1; i < hairlines.length; i += 1) {
    const gapPx = ((hairlines[i].pct - hairlines[i - 1].pct) / 100) * 600
    assert.ok(gapPx >= 5.9, `hairlines too dense (${gapPx.toFixed(1)}px)`)
  }
})

test('500-turn extreme session: axis labels remain strictly >= 56px apart', () => {
  const session = makeSyntheticSession(500, { withRealTiming: true, errorTurns: [250] })
  const wf = buildTraceWaterfall(session)
  const turns = buildOverviewTurnSummaries(wf.entries, wf.hasRealTiming)
  assert.equal(turns.length, 500)

  for (const widthPx of [1200, 720, 420]) {
    const ticks = computeOverviewAxisTicks(turns, widthPx, wf.hasRealTiming, wf.totalSpanMs)
    assert.ok(ticks.length >= 2 && ticks.length <= 7)
    for (let i = 1; i < ticks.length; i += 1) {
      const gapPx = ((ticks[i].pct - ticks[i - 1].pct) / 100) * widthPx
      assert.ok(gapPx >= 56, `500-turn collision at ${widthPx}px: ${gapPx.toFixed(1)}px`)
    }
  }
})

test('5-turn small session, quick-window presets, crosshair hit-test, pan, resize, and wheel zoom', () => {
  const smallSession = makeSyntheticSession(5, { withRealTiming: true, errorTurns: [3] })
  const smallWf = buildTraceWaterfall(smallSession)
  const smallTurns = buildOverviewTurnSummaries(smallWf.entries, smallWf.hasRealTiming)
  const smallBuckets = buildOverviewBuckets(smallWf.entries, 80, smallWf.hasRealTiming)

  assert.equal(smallTurns.length, 5)
  assert.deepEqual(computeQuickRange('recent-10', smallTurns, smallWf.entries), FULL_WATERFALL_RANGE)

  const errRange = computeQuickRange('errors', smallTurns, smallWf.entries)
  assert.ok(errRange.startPct > 0 || errRange.endPct < 100)
  assert.match(describeActiveRange(errRange, smallTurns), /#3/u)

  // Hover hit-test resolves exact turn + preview + real timing offset.
  const turn3 = smallTurns[2]
  const midPct = (turn3.startPct + turn3.endPct) / 2
  const hover = resolveOverviewHover(midPct, smallTurns, smallBuckets, smallWf.hasRealTiming, smallWf.totalSpanMs)
  assert.ok(hover)
  assert.equal(hover.turn.turnNumber, 3)
  assert.equal(hover.turn.errorCount, 1)
  assert.ok(hover.timeOffsetMs !== undefined && hover.timeOffsetMs > 0)

  // Pan preserves exact window width and clamps cleanly to [0, 100].
  const pannedRight = panWaterfallRange({ startPct: 20, endPct: 50 }, 15)
  assert.deepEqual(pannedRight, { startPct: 35, endPct: 65 })
  const clampedRight = panWaterfallRange({ startPct: 75, endPct: 95 }, 20)
  assert.deepEqual(clampedRight, { startPct: 80, endPct: 100 })
  const clampedLeft = panWaterfallRange({ startPct: 5, endPct: 25 }, -20)
  assert.deepEqual(clampedLeft, { startPct: 0, endPct: 20 })

  // Left/right handle resize respects 2% minimum width.
  assert.deepEqual(resizeWaterfallRange({ startPct: 20, endPct: 60 }, 'left', 32), { startPct: 32, endPct: 60 })
  assert.deepEqual(resizeWaterfallRange({ startPct: 20, endPct: 60 }, 'left', 95), { startPct: 58, endPct: 60 })
  assert.deepEqual(resizeWaterfallRange({ startPct: 20, endPct: 60 }, 'right', 10), { startPct: 20, endPct: 22 })

  // Wheel zoom zooms in around cursor and snaps back to FULL_WATERFALL_RANGE when zooming out.
  const zoomedIn = zoomWaterfallRangeAt(FULL_WATERFALL_RANGE, 50, 0.5)
  assert.equal(zoomedIn.endPct - zoomedIn.startPct, 50)
  assert.ok(zoomedIn.startPct > 0 && zoomedIn.endPct < 100)
  const zoomedOut = zoomWaterfallRangeAt({ startPct: 10, endPct: 95 }, 50, 1.3)
  assert.deepEqual(zoomedOut, FULL_WATERFALL_RANGE)

  // Recent-10 preset on a 25-turn session covers turns #16–#25.
  const longSession = makeSyntheticSession(25, { withRealTiming: false })
  const longWf = buildTraceWaterfall(longSession)
  const longTurns = buildOverviewTurnSummaries(longWf.entries, longWf.hasRealTiming)
  const recent10 = computeQuickRange('recent-10', longTurns, longWf.entries)
  assert.equal(describeActiveRange(recent10, longTurns), '#16–#25')
  assert.equal(rangesNearlyEqual(recent10, { startPct: recent10.startPct, endPct: 100 }), true)
})

test('TraceOverview 1:1 waterfall minimap mirrors row coordinates chronologically without coalescing', () => {
  const session = makeSyntheticSession(4, { withRealTiming: true, errorTurns: [2] })
  const wf = buildTraceWaterfall(session)
  const layout = buildOverviewMinimap(wf.entries, {
    canvasWidthPx: 800,
    canvasHeightPx: 52,
    hasRealTiming: wf.hasRealTiming,
  })

  // 1:1 parity: one mini-bar per chronological entry, never merged into giant solid stripes.
  assert.equal(layout.rowCount, wf.entries.length)
  assert.equal(layout.bars.length, wf.entries.length)
  assert.ok(layout.errorBeacons.length >= 1)

  // Strictly top-to-bottom diagonal waterfall progression matching row indices 0..N-1.
  for (let i = 0; i < layout.bars.length; i += 1) {
    const bar = layout.bars[i]
    const entry = wf.entries[i]
    assert.equal(bar.rowIndex, i)
    assert.equal(bar.entryId, entry.id)
    assert.ok(bar.height >= 1.5 && bar.height <= 5)
    assert.ok(
      Math.abs(bar.leftPct - entry.startPct) <= 0.05,
      `minimap bar ${bar.id} leftPct ${bar.leftPct} should match row startPct ${entry.startPct}`,
    )
    if (entry.widthPct >= 0.3) {
      assert.ok(
        Math.abs(bar.widthPct - entry.widthPct) <= 0.05,
        `minimap bar ${bar.id} widthPct ${bar.widthPct} should match row widthPct ${entry.widthPct}`,
      )
    }
    if (i > 0) {
      assert.ok(
        bar.y > layout.bars[i - 1].y,
        `row ${i} y=${bar.y} should be strictly below row ${i - 1} y=${layout.bars[i - 1].y}`,
      )
    }
  }

  // Within Turn 1, message -> reasoning -> tool -> reply progress strictly left-to-right AND top-to-bottom.
  const t1Bars = layout.bars.filter(b => b.turnNumber === 1)
  assert.equal(t1Bars[0]?.tone, 'message')
  assert.equal(t1Bars[1]?.tone, 'reasoning')
  assert.equal(t1Bars[2]?.tone, 'tool')
  assert.equal(t1Bars[t1Bars.length - 1]?.tone, 'message')
  assert.ok(t1Bars[0].leftPct < t1Bars[1].leftPct)
  assert.ok(t1Bars[1].leftPct < t1Bars[2].leftPct)
  assert.ok(t1Bars[2].leftPct < t1Bars[t1Bars.length - 1].leftPct)

  // Dense 60-turn session (370+ entries) keeps smooth monotonic top-to-bottom progression inside canvas height.
  const denseSession = makeSyntheticSession(60, { withRealTiming: true, errorTurns: [14, 42] })
  const denseWf = buildTraceWaterfall(denseSession)
  const denseLayout = buildOverviewMinimap(denseWf.entries, {
    canvasWidthPx: 800,
    canvasHeightPx: 52,
    hasRealTiming: denseWf.hasRealTiming,
  })
  assert.equal(denseLayout.bars.length, denseWf.entries.length)
  assert.equal(denseLayout.bars[0]?.y, 5)
  assert.ok(
    denseLayout.bars[denseLayout.bars.length - 1].y + denseLayout.bars[denseLayout.bars.length - 1].height <= 50,
  )
  assert.ok(denseLayout.bars[0].y < denseLayout.bars[Math.floor(denseLayout.bars.length / 2)].y)
  assert.ok(
    denseLayout.bars[Math.floor(denseLayout.bars.length / 2)].y < denseLayout.bars[denseLayout.bars.length - 1].y,
  )

  // Without errors, error beacons are omitted cleanly.
  const cleanSession = makeSyntheticSession(3, { withRealTiming: true })
  const cleanWf = buildTraceWaterfall(cleanSession)
  const cleanLayout = buildOverviewMinimap(cleanWf.entries, {
    canvasWidthPx: 800,
    canvasHeightPx: 52,
    hasRealTiming: cleanWf.hasRealTiming,
  })
  assert.equal(cleanLayout.errorBeacons.length, 0)
  assert.equal(cleanLayout.bars.some(b => b.tone === 'error'), false)
})

test('TraceOverview UI contract: no crammed per-turn text labels, 1:1 SVG minimap, handles, crosshair, tooltip, and controls', async () => {
  const [ovSrc, ovCss, wfCss] = await Promise.all([
    readFile(new URL('../src/trace-overview.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-overview.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall.css', import.meta.url), 'utf8'),
  ])

  assert.doesNotMatch(ovSrc, /cx-wf-overview-turn-marker/u)
  assert.doesNotMatch(wfCss, /cx-wf-overview-turn-marker/u)
  assert.match(ovSrc, /data-wf-waterfall='true'/u)
  assert.match(ovSrc, /data-wf-minimap='true'/u)
  assert.match(ovSrc, /data-wf-minimap-svg='true'/u)
  assert.match(ovSrc, /data-wf-overview-bar='true'/u)
  assert.match(ovSrc, /data-wf-error-beacon='true'/u)
  assert.match(ovSrc, /data-wf-handle='left'/u)
  assert.match(ovSrc, /data-wf-handle='right'/u)
  assert.match(ovSrc, /data-wf-pan='true'/u)
  assert.match(ovSrc, /data-wf-crosshair='true'/u)
  assert.match(ovSrc, /data-wf-overview-tooltip='true'/u)
  assert.match(ovSrc, /data-quick-window='recent-10'/u)
  assert.match(ovSrc, /data-quick-window='errors'/u)
  assert.match(ovCss, /\.cx-wf-overview-minibar/u)
  assert.match(ovCss, /\.cx-wf-overview-error-beacon/u)
  assert.match(ovCss, /\.cx-wf-overview-crosshair/u)
  assert.match(ovCss, /\.cx-wf-overview-tooltip/u)
  assert.match(ovCss, /prefers-reduced-motion:\s*reduce/u)
})
