import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const {
  buildOverviewBuckets,
  buildOverviewMinimap,
  buildOverviewTurnSummaries,
  computeTurnBoundaryHairlines,
  zoomWaterfallRangeAt,
} = await import('../src/trace-overview-model.ts')
const {
  buildRangeExportJson,
  buildTraceTimelineScale,
  computeGapArrowClusters,
  computeScaledRulerTicks,
  detectTraceIdleGaps,
  findGapAtPct,
  findSlowestTurn,
  formatActiveRangeSummary,
  formatGapTimeRange,
  frameTurnRange,
  projectGapToRange,
  remapRangeAcrossScales,
} = await import('../src/trace-waterfall-gaps.ts')
const { clampTraceDetailWidth, resolveTraceDetailMaxWidth } = await import('../src/use-trace-split-resize.ts')
const {
  buildTraceWaterfall,
  filterWaterfallEntries,
  FULL_WATERFALL_RANGE,
  projectBarToRange,
} = await import('../src/trace-waterfall-model.ts')

function makeTimedSession(turnSegments) {
  const turns = turnSegments.map((seg, idx) => {
    const turnNum = idx + 1
    let cursor = seg.startMs
    const items = []
    const step = (durMs, extra = {}) => {
      const s = cursor
      const e = cursor + durMs
      cursor = e
      return {
        startedAt: new Date(s).toISOString(),
        completedAt: new Date(e).toISOString(),
        ...extra,
      }
    }

    items.push({
      id: `u-${turnNum}`,
      kind: 'user-message',
      text: seg.prompt ?? `Turn ${turnNum} prompt`,
      ...step(seg.userMs ?? 500),
    })

    items.push({
      id: `r-${turnNum}`,
      kind: 'reasoning',
      text: `Reasoning for turn ${turnNum}`,
      ...step(seg.reasoningMs ?? 2000),
    })

    const toolCount = seg.toolCount ?? 2
    for (let k = 1; k <= toolCount; k += 1) {
      // Optional intra-turn short wait (e.g., 3s) that must NOT be collapsed.
      if (seg.intraWaitMs && k > 1) cursor += seg.intraWaitMs
      items.push({
        id: `tool-${turnNum}-${k}`,
        kind: 'tool',
        text: `cmd ${turnNum}-${k}`,
        ...step(seg.toolMs ?? 3000),
        activity: {
          contract: HISTORY_ACTIVITY_CONTRACT_V1,
          schemaVersion: 1,
          kind: 'tool',
          state: 'completed',
          name: 'functions / exec',
          exitCode: 0,
        },
      })
    }

    items.push({
      id: `a-${turnNum}`,
      kind: 'assistant-message',
      text: `Assistant reply for turn ${turnNum}`,
      ...step(seg.assistantMs ?? 1500),
    })

    return { id: `turn-${turnNum}`, state: 'completed', items }
  })

  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-gap-test' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Multi-hour session',
    state: 'active',
    turns,
  }
}

test('buildTraceWaterfall exposes absStartMs, absEndMs, minStartMs, maxEndMs for timed sessions', () => {
  const t0 = Date.parse('2026-12-09T14:20:00.000Z')
  const session = makeTimedSession([
    { startMs: t0, userMs: 500, reasoningMs: 2000, toolCount: 2, toolMs: 3000, assistantMs: 1500 },
  ])
  const wf = buildTraceWaterfall(session)
  assert.equal(wf.hasRealTiming, true)
  assert.equal(wf.minStartMs, t0)
  assert.equal(wf.maxEndMs, t0 + 10_000)
  assert.equal(wf.entries[0]?.absStartMs, t0)
  assert.equal(wf.entries[0]?.absEndMs, t0 + 500)
  assert.equal(wf.entries[wf.entries.length - 1]?.absEndMs, t0 + 10_000)
})

test('detectTraceIdleGaps collapses multi-hour gaps, preserves exact from→to labels, and ignores short intra-turn waits', () => {
  // Turn 1 ends at 14:20:10Z; Turn 2 starts at 18:05:42Z -> gap = 3h 45m 32s (13_532_000 ms).
  const t1 = Date.parse('2026-12-09T14:20:00.000Z')
  const t2 = Date.parse('2026-12-09T18:05:42.000Z')
  const session = makeTimedSession([
    { startMs: t1, userMs: 500, reasoningMs: 2000, toolCount: 2, toolMs: 3000, assistantMs: 1500, intraWaitMs: 0 },
    { startMs: t2, userMs: 500, reasoningMs: 2000, toolCount: 2, toolMs: 3000, assistantMs: 1500, intraWaitMs: 4000 },
  ])
  const wf = buildTraceWaterfall(session)
  const gaps = detectTraceIdleGaps(wf.entries, {
    minStartMs: wf.minStartMs,
    maxEndMs: wf.maxEndMs,
    totalSpanMs: wf.totalSpanMs,
    useUtc: true,
  })

  assert.equal(gaps.length, 1, 'only the multi-hour gap should be detected, not the 4s intra-turn wait')
  const gap = gaps[0]
  assert.equal(gap.id, 'gap:0')
  assert.equal(gap.startMs, t1 + 10_000)
  assert.equal(gap.endMs, t2)
  assert.equal(gap.fromLabel, '14:20:10')
  assert.equal(gap.toLabel, '18:05:42')
  assert.equal(gap.rangeLabel, '14:20:10 → 18:05:42')
  assert.equal(gap.compactRangeLabel, '14:20→18:05')
  assert.equal(gap.durationLabel, '3h 45m')
  assert.equal(gap.beforeTurnNumber, 1)
  assert.equal(gap.afterTurnNumber, 2)
  assert.ok(gap.rawWidthPct > 98, `raw empty gap should dominate raw timeline (${gap.rawWidthPct}%)`)
})

test('formatGapTimeRange includes MM-DD dates when crossing midnight', () => {
  const start = Date.parse('2026-12-08T23:10:00.000Z')
  const end = Date.parse('2026-12-09T09:15:00.000Z')
  const fmt = formatGapTimeRange(start, end, { useUtc: true })
  assert.equal(fmt.fromLabel, '12-08 23:10')
  assert.equal(fmt.toLabel, '12-09 09:15')
  assert.equal(fmt.rangeLabel, '12-08 23:10 → 12-09 09:15')
  assert.equal(fmt.durationLabel, '10h 5m')
})

test('detectTraceIdleGaps flags visually wide relative gaps (>= 30s and >= 8%) but skips tiny waits', () => {
  const t1 = Date.parse('2026-12-09T10:00:00.000Z')
  // Turn 1: 10s, Gap: 40s (>= 30s, ~66% of 60s), Turn 2: 10s
  const session = makeTimedSession([
    { startMs: t1, userMs: 500, reasoningMs: 2000, toolCount: 2, toolMs: 3000, assistantMs: 1500 },
    { startMs: t1 + 50_000, userMs: 500, reasoningMs: 2000, toolCount: 2, toolMs: 3000, assistantMs: 1500 },
  ])
  const wf = buildTraceWaterfall(session)
  const gaps = detectTraceIdleGaps(wf.entries, {
    minStartMs: wf.minStartMs,
    maxEndMs: wf.maxEndMs,
    totalSpanMs: wf.totalSpanMs,
    useUtc: true,
  })
  assert.equal(gaps.length, 1)
  assert.equal(gaps[0]?.durationMs, 40_000)

  // Now check a 15s wait (< 30s) -> must NOT collapse.
  const shortSession = makeTimedSession([
    { startMs: t1, userMs: 500, reasoningMs: 2000, toolCount: 2, toolMs: 3000, assistantMs: 1500 },
    { startMs: t1 + 25_000, userMs: 500, reasoningMs: 2000, toolCount: 2, toolMs: 3000, assistantMs: 1500 },
  ])
  const shortWf = buildTraceWaterfall(shortSession)
  const shortGaps = detectTraceIdleGaps(shortWf.entries, {
    minStartMs: shortWf.minStartMs,
    maxEndMs: shortWf.maxEndMs,
    totalSpanMs: shortWf.totalSpanMs,
    useUtc: true,
  })
  assert.equal(shortGaps.length, 0)
})

test('buildTraceTimelineScale compresses gaps by default, supports per-gap toggle, and preserves round-trip mapping', () => {
  const t1 = Date.parse('2026-12-09T09:00:00.000Z')
  const t2 = Date.parse('2026-12-09T11:30:00.000Z') // 2h 30m after t1
  const t3 = Date.parse('2026-12-09T15:00:00.000Z') // 3h 30m after t2
  const session = makeTimedSession([
    { startMs: t1, userMs: 1000, reasoningMs: 4000, toolCount: 2, toolMs: 5000, assistantMs: 5000 }, // 20s
    { startMs: t2, userMs: 1000, reasoningMs: 4000, toolCount: 2, toolMs: 5000, assistantMs: 5000 }, // 20s
    { startMs: t3, userMs: 1000, reasoningMs: 4000, toolCount: 2, toolMs: 5000, assistantMs: 5000 }, // 20s
  ])
  const rawWf = buildTraceWaterfall(session)

  // Default: both gaps collapsed as zero-width cut seams!
  const { waterfall: collapsedWf, scale: collapsedScale } = buildTraceTimelineScale(rawWf, {
    collapseIdleGaps: true,
    useUtc: true,
  })
  assert.equal(collapsedScale.gaps.length, 2)
  assert.equal(collapsedScale.collapsedGaps.length, 2)
  for (const gap of collapsedScale.collapsedGaps) {
    assert.equal(gap.displayWidthPct, 0, `expected zero-width seam, got ${gap.displayWidthPct}`)
    assert.equal(gap.displayStartPct, gap.displayEndPct, 'collapsed seam start and end must match')
  }

  // Active intervals should now receive 100% of the timeline width (~33.3% each).
  const totalActiveWidth = collapsedScale.segments
    .filter(s => s.kind === 'active')
    .reduce((sum, s) => sum + (s.endPct - s.startPct), 0)
  assert.ok(Math.abs(totalActiveWidth - 100) <= 0.05, `expected ~100% active width, got ${totalActiveWidth}`)
  const collapsedTurns = buildOverviewTurnSummaries(collapsedWf.entries, collapsedWf.hasRealTiming)
  assert.equal(collapsedTurns.length, 3)
  assert.ok(collapsedTurns[0].endPct - collapsedTurns[0].startPct > 28)
  assert.ok(collapsedTurns[1].endPct - collapsedTurns[1].startPct > 28)
  assert.ok(collapsedTurns[2].endPct - collapsedTurns[2].startPct > 28)

  // No entry bar should spill past a collapsed cut seam.
  for (const entry of collapsedWf.entries) {
    for (const gap of collapsedScale.collapsedGaps) {
      const entryEnd = entry.startPct + entry.widthPct
      const crossesSeam = entry.startPct < gap.displayStartPct - 0.02 && entryEnd > gap.displayStartPct + 0.02
      assert.equal(crossesSeam, false, `entry ${entry.id} must not cross collapsed seam ${gap.id}`)
    }
  }

  // Round-trip msToPct <-> pctToMs monotonicity (exact on active interiors, seam-aligned at gap boundaries).
  let prevPct = -1
  for (const probeMs of [t1, t1 + 10_000, t1 + 20_000, t2 + 10_000, t3 + 10_000, t3 + 20_000]) {
    const pct = collapsedScale.msToPct(probeMs)
    assert.ok(pct >= prevPct, `msToPct must be monotonic (${pct} < ${prevPct})`)
    prevPct = pct
    const backMs = collapsedScale.pctToMs(pct)
    assert.ok(Math.abs(backMs - probeMs) <= 2, `round-trip drift too large: ${Math.abs(backMs - probeMs)}ms`)
  }
  assert.equal(collapsedScale.msToPct(t2), collapsedScale.msToPct(t1 + 20_000), 'gap boundaries share one cut seam')
  assert.equal(collapsedScale.msToPct(t3), collapsedScale.msToPct(t2 + 20_000), 'gap boundaries share one cut seam')

  // Individual gap expand: expand gap:0, keep gap:1 collapsed.
  const { scale: partialScale } = buildTraceTimelineScale(rawWf, {
    collapseIdleGaps: true,
    gapOverrides: { 'gap:0': false },
    useUtc: true,
  })
  assert.equal(partialScale.gaps.length, 2)
  assert.equal(partialScale.collapsedGaps.length, 1)
  assert.equal(partialScale.collapsedGaps[0]?.id, 'gap:1')
  assert.equal(partialScale.gaps[0]?.collapsed, false)
  assert.ok(partialScale.gaps[0].displayWidthPct > 30, 'expanded gap:0 should reclaim proportional timeline space')

  // Expand all: restores exact identity scale.
  const { waterfall: expandedWf, scale: expandedScale } = buildTraceTimelineScale(rawWf, {
    collapseIdleGaps: false,
    useUtc: true,
  })
  assert.equal(expandedScale.collapsedGaps.length, 0)
  assert.deepEqual(expandedWf.entries, rawWf.entries)

  // Brush / range remapping across scale toggles keeps real timestamps anchored.
  const turn2Range = frameTurnRange(collapsedTurns[1])
  const remapped = remapRangeAcrossScales(turn2Range, collapsedScale, expandedScale)
  const filteredCollapsed = filterWaterfallEntries(collapsedWf.entries, { typeFilter: 'all', range: turn2Range })
  const filteredExpanded = filterWaterfallEntries(expandedWf.entries, { typeFilter: 'all', range: remapped })
  assert.ok(filteredCollapsed.some(e => e.turnNumber === 2))
  assert.ok(filteredExpanded.some(e => e.turnNumber === 2))

  // Scaled ruler ticks, overview buckets, gap hit-testing, and row gap projection work smoothly.
  const ticks = computeScaledRulerTicks(FULL_WATERFALL_RANGE, collapsedScale)
  assert.equal(ticks.length, 5)
  assert.equal(ticks[0], '0ms')
  const buckets = buildOverviewBuckets(
    collapsedWf.entries,
    100,
    collapsedWf.hasRealTiming,
    collapsedScale.collapsedGaps,
  )
  assert.equal(buckets.length, 100)
  for (const bucket of buckets) {
    if (bucket.totalCount === 0) continue
    for (const gap of collapsedScale.collapsedGaps) {
      if (gap.displayWidthPct <= 0) continue
      const overlaps = bucket.endPct > gap.displayStartPct + 0.01 && bucket.startPct < gap.displayEndPct - 0.01
      assert.equal(overlaps, false, `bucket #${bucket.index} must not overlap collapsed gap ${gap.id}`)
    }
  }
  const firstGap = collapsedScale.collapsedGaps[0]
  assert.equal(findGapAtPct(collapsedScale.gaps, firstGap.displayStartPct + 0.3)?.id, 'gap:0')
  assert.equal(findGapAtPct(collapsedScale.gaps, firstGap.displayStartPct + 5), undefined)
  const projFull = projectGapToRange(firstGap, FULL_WATERFALL_RANGE)
  assert.equal(projFull.visible, true)
  assert.equal(projFull.widthPct, 0)
  assert.ok(Math.abs(projFull.leftPct - firstGap.displayStartPct) <= 0.1)
  const projOutside = projectGapToRange(firstGap, { startPct: 80, endPct: 100 })
  assert.equal(projOutside.visible, false)
  const bar = projectBarToRange(collapsedWf.entries[0], FULL_WATERFALL_RANGE)
  assert.ok(bar.widthPct > 0 && bar.widthPct < 3, `expected true proportional width, got ${bar.widthPct}%`)

  // Dense gap arrow clustering coalesces seams < 12px apart and separates distant seams.
  const denseClusters = computeGapArrowClusters([
    { ...firstGap, id: 'gap:a', index: 0, displayStartPct: 20, displayEndPct: 20 },
    { ...firstGap, id: 'gap:b', index: 1, displayStartPct: 20.8, displayEndPct: 20.8 },
    { ...firstGap, id: 'gap:c', index: 2, displayStartPct: 60, displayEndPct: 60 },
  ], 720)
  assert.equal(denseClusters.length, 2)
  assert.equal(denseClusters[0].isMulti, true)
  assert.equal(denseClusters[0].gaps.length, 2)
  assert.equal(denseClusters[1].isMulti, false)

  // Split resize bounds clamping respects 280px min, 760px cap, 68% ratio, and 320px left list floor.
  assert.equal(clampTraceDetailWidth(120, 1200), 280)
  assert.equal(clampTraceDetailWidth(900, 1200), 760)
  assert.equal(resolveTraceDetailMaxWidth(800), 480) // 800 - 320 = 480 < 800 * 0.68 = 544
  assert.equal(clampTraceDetailWidth(700, 800), 480)
  assert.equal(resolveTraceDetailMaxWidth(1000), 680) // 1000 * 0.68 = 680 === 1000 - 320
  assert.equal(clampTraceDetailWidth(750, 1000), 680)
  assert.equal(resolveTraceDetailMaxWidth(1400), 760)
})

test('zero-duration boundary turns, horizontal waterfall bars, error beacons, and hairlines NEVER overlap collapsed idle gaps', () => {
  const t1 = Date.parse('2026-12-09T09:00:00.000Z')
  const t2 = Date.parse('2026-12-09T11:30:00.000Z') // 2h 30m idle gap
  const t3 = Date.parse('2026-12-09T15:00:00.000Z') // 3h 30m idle gap
  const session = makeTimedSession([
    { startMs: t1, userMs: 0, reasoningMs: 0, toolCount: 0, assistantMs: 0 }, // 0ms boundary turn before gap:0
    { startMs: t2, userMs: 0, reasoningMs: 0, toolCount: 0, assistantMs: 0 }, // 0ms boundary turn sandwiched between two gaps!
    { startMs: t3, userMs: 500, reasoningMs: 2000, toolCount: 2, toolMs: 3000, assistantMs: 1000 },
  ])
  // Mark one entry in turn 2 as failed so an error beacon sits right next to a collapsed gap.
  session.turns[1].items[0] = {
    id: 'err-2',
    kind: 'tool',
    text: 'failed command',
    startedAt: new Date(t2).toISOString(),
    completedAt: new Date(t2).toISOString(),
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state: 'failed',
      name: 'functions / exec',
      exitCode: 1,
    },
  }

  const rawWf = buildTraceWaterfall(session)
  const { waterfall: collapsedWf, scale } = buildTraceTimelineScale(rawWf, {
    collapseIdleGaps: true,
    useUtc: true,
  })
  assert.equal(scale.collapsedGaps.length, 2)

  // Every entry bar must remain strictly inside an active segment and disjoint from collapsed gaps,
  // preserving exact 0% width for instantaneous 0ms entries without artificial inflation.
  for (const entry of collapsedWf.entries) {
    const entryEnd = entry.startPct + entry.widthPct
    if (entry.durationMs === 0) {
      assert.equal(entry.widthPct, 0, `0ms entry ${entry.id} should not inflate widthPct`)
    } else {
      assert.ok(entry.widthPct > 0, `timed entry ${entry.id} should keep positive widthPct`)
    }
    for (const gap of scale.collapsedGaps) {
      const overlaps = entryEnd > gap.displayStartPct + 0.001 && entry.startPct < gap.displayEndPct - 0.001
      assert.equal(
        overlaps,
        false,
        `entry ${entry.id} [${entry.startPct}, ${entryEnd}] overlaps gap ${gap.id} [${gap.displayStartPct}, ${gap.displayEndPct}]`,
      )
    }
  }

  // 1:1 overview minimap bars, active segment backdrops, error beacons, and hairlines must NEVER enter collapsed gaps.
  const layout = buildOverviewMinimap(collapsedWf.entries, {
    canvasWidthPx: 720,
    canvasHeightPx: 52,
    hasRealTiming: collapsedWf.hasRealTiming,
    collapsedGaps: scale.collapsedGaps,
    segments: scale.segments,
  })
  assert.equal(layout.bars.length, collapsedWf.entries.length)
  for (let i = 1; i < layout.bars.length; i += 1) {
    assert.ok(layout.bars[i].y > layout.bars[i - 1].y, 'minimap rows must progress cleanly top-to-bottom')
  }
  for (const item of [...layout.bars, ...layout.errorBeacons]) {
    const itemEnd = item.leftPct + item.widthPct
    assert.ok(item.widthPct > 0, `minimap item ${item.id} should stay visible`)
    for (const gap of scale.collapsedGaps) {
      const overlaps = itemEnd > gap.displayStartPct + 0.001 && item.leftPct < gap.displayEndPct - 0.001
      assert.equal(
        overlaps,
        false,
        `overview item ${item.id} [${item.leftPct}, ${itemEnd}] overlaps gap ${gap.id} [${gap.displayStartPct}, ${gap.displayEndPct}]`,
      )
    }
  }
  for (const seg of layout.activeSegments) {
    for (const gap of scale.collapsedGaps) {
      const overlaps = seg.endPct > gap.displayStartPct + 0.001 && seg.startPct < gap.displayEndPct - 0.001
      assert.equal(overlaps, false, `active segment [${seg.startPct}, ${seg.endPct}] overlaps gap ${gap.id}`)
    }
  }

  const turns = buildOverviewTurnSummaries(collapsedWf.entries, collapsedWf.hasRealTiming)
  const hairlines = computeTurnBoundaryHairlines(turns, 720, scale.collapsedGaps)
  for (const hl of hairlines) {
    for (const gap of scale.collapsedGaps) {
      const inside = hl.pct > gap.displayStartPct + 0.02 && hl.pct < gap.displayEndPct - 0.02
      assert.equal(inside, false, `hairline at ${hl.pct}% sits inside gap ${gap.id}`)
    }
  }
})

test('Context menu helpers: slowest turn, latest turn, zoom-in/out, copy summary, and range JSON export', () => {
  const t1 = Date.parse('2026-12-09T10:00:00.000Z')
  const t2 = Date.parse('2026-12-09T12:00:00.000Z')
  const t3 = Date.parse('2026-12-09T12:05:00.000Z')
  const session = makeTimedSession([
    { startMs: t1, toolCount: 1, toolMs: 1000 }, // fast turn
    { startMs: t2, toolCount: 4, toolMs: 9000 }, // slowest turn (#2)
    { startMs: t3, toolCount: 1, toolMs: 1500 }, // latest turn (#3)
  ])
  const rawWf = buildTraceWaterfall(session)
  const { waterfall, scale } = buildTraceTimelineScale(rawWf, { collapseIdleGaps: true, useUtc: true })
  const turns = buildOverviewTurnSummaries(waterfall.entries, waterfall.hasRealTiming)

  const slowest = findSlowestTurn(turns)
  assert.equal(slowest?.turnNumber, 2)
  const slowestRange = frameTurnRange(slowest, scale.collapsedGaps)
  assert.ok(slowestRange.startPct < slowestRange.endPct)
  // Framing a turn must never cross into an adjacent collapsed idle gap.
  for (const gap of scale.collapsedGaps) {
    assert.equal(
      slowestRange.endPct > gap.displayStartPct + 0.01 && slowestRange.startPct < gap.displayEndPct - 0.01,
      false,
      `framed range should not intrude into collapsed gap ${gap.id}`,
    )
  }
  const inSlowest = filterWaterfallEntries(waterfall.entries, { typeFilter: 'all', range: slowestRange })
  assert.ok(inSlowest.some(e => e.turnNumber === 2))

  const latestRange = frameTurnRange(turns[turns.length - 1], scale.collapsedGaps)
  const inLatest = filterWaterfallEntries(waterfall.entries, { typeFilter: 'all', range: latestRange })
  assert.ok(inLatest.some(e => e.turnNumber === 3))

  const zoomedIn = zoomWaterfallRangeAt(FULL_WATERFALL_RANGE, 50, 0.5)
  assert.equal(zoomedIn.endPct - zoomedIn.startPct, 50)
  const zoomedBack = zoomWaterfallRangeAt(zoomedIn, 50, 2)
  assert.deepEqual(zoomedBack, FULL_WATERFALL_RANGE)

  const summary = formatActiveRangeSummary({
    range: slowestRange,
    turns,
    filteredEntries: inSlowest,
    scale,
    itemsWord: 'items',
    useUtc: true,
  })
  assert.match(summary, /#2/u)
  assert.match(summary, /→/u)
  assert.match(summary, /items/u)

  const json = buildRangeExportJson({
    sessionId: 'sess-gap-test',
    range: slowestRange,
    turns,
    filteredEntries: inSlowest,
    scale,
  })
  const parsed = JSON.parse(json)
  assert.equal(parsed.schema, 'cordisx.trace-range-export/v1')
  assert.equal(parsed.sessionId, 'sess-gap-test')
  assert.equal(parsed.entryCount, inSlowest.length)
  assert.equal(parsed.collapsedGaps.length, 2)
})

test('UI & CSS contracts: context menu actions, idle-gap CSS, zero !important, and header/toolbar button border fix', async () => {
  const [menuSrc, overviewSrc, gapsUiSrc, gapsCss, menusCss, headerCss, wfCss] = await Promise.all([
    readFile(new URL('../src/trace-overview-context-menu.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-overview.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall-gaps-ui.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall-gaps.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation-menus.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-header.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall.css', import.meta.url), 'utf8'),
  ])

  // Required context menu actions & keyboard/dismissal wiring.
  for (
    const actionId of [
      'reset-zoom',
      'toggle-all-gaps',
      'zoom-in',
      'zoom-out',
      'locate-turn',
      'focus-slowest',
      'focus-latest',
      'copy-range',
      'export-range-json',
    ]
  ) {
    assert.match(menuSrc, new RegExp(`id:\\s*'${actionId}'`, 'u'), `missing menu action ${actionId}`)
  }
  assert.match(menuSrc, /clampContextMenuPosition/u)
  assert.match(menuSrc, /event\.key === 'Escape'/u)
  assert.match(menuSrc, /pointerdown/u)
  assert.match(overviewSrc, /onContextMenu=\{handleOverviewContextMenu\}/u)
  assert.match(overviewSrc, /<TraceOverviewContextMenu\b/u)
  assert.match(overviewSrc, /<TraceOverviewGapsLayer\b/u)
  assert.match(overviewSrc, /<TraceOverviewGapRail\b/u)
  assert.match(gapsUiSrc, /data-wf-gap-collapsed='true'/u)
  assert.match(gapsUiSrc, /data-wf-gap-arrow='true'/u)

  // CSS governance: zero !important, reduced motion, trace-waterfall.css untouched/<= 1000L.
  assert.doesNotMatch(gapsCss, /!important/u)
  assert.match(gapsCss, /prefers-reduced-motion:\s*reduce/u)
  assert.doesNotMatch(menusCss, /!important/u)
  assert.doesNotMatch(headerCss, /!important/u)
  assert.ok(wfCss.split('\n').length <= 1000, 'trace-waterfall.css must remain <= 1000 lines')

  // Header & Trace toolbar button border-inline-start neutralization (owned by chat-header.css for both owner & guest).
  assert.match(headerCss, /\.cx-header-actions \.cx-header-quick-btn \+ \.cx-header-quick-btn/u)
  assert.match(headerCss, /\.cx-trace-toolbar-actions \.cx-header-quick-btn \+ \.cx-header-quick-btn/u)
  assert.match(headerCss, /border-inline-start:\s*0;/u)
  assert.match(headerCss, /border-radius:\s*8px;/u)
  assert.match(headerCss, /box-shadow:\s*none;/u)
})
