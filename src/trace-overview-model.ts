import { formatDurationMs } from './trace-analytics.js'
import {
  FULL_WATERFALL_RANGE,
  isWaterfallRangeBrushed,
  normalizeWaterfallRange,
  type WaterfallEntry,
  type WaterfallRange,
} from './trace-waterfall-model.js'

export type OverviewTurnSummary = {
  readonly turnNumber: number
  readonly turnId: string
  readonly startPct: number
  readonly endPct: number
  readonly stepCount: number
  readonly toolCount: number
  readonly reasoningCount: number
  readonly messageCount: number
  readonly errorCount: number
  readonly totalTokens: number
  readonly durationMs?: number
  readonly startOffsetMs?: number
  readonly preview: string
  readonly firstEntryId: string
  readonly firstErrorEntryId?: string
}

export type OverviewBucket = {
  readonly index: number
  readonly startPct: number
  readonly endPct: number
  readonly centerPct: number
  readonly totalCount: number
  readonly messageCount: number
  readonly reasoningCount: number
  readonly toolCount: number
  readonly notableToolCount: number
  readonly errorCount: number
  readonly hasError: boolean
  /** Normalized visual column height (`0` for empty, `16..100` for active buckets). */
  readonly heightPct: number
  /** Stacked category ratios summing to 100 when `totalCount > 0`. */
  readonly messagePct: number
  readonly reasoningPct: number
  readonly toolPct: number
  readonly notableToolPct: number
  readonly errorPct: number
  readonly primaryTurnNumber?: number
}

export type OverviewAxisTick = {
  readonly id: string
  readonly pct: number
  readonly label: string
  readonly edge: 'start' | 'middle' | 'end'
  readonly turnNumber?: number
}

export type OverviewQuickWindow = 'all' | 'recent-10' | 'errors'

export type OverviewHoverInfo = {
  readonly pct: number
  readonly turn: OverviewTurnSummary
  readonly bucket?: OverviewBucket
  readonly timeOffsetMs?: number
}

const MIN_AXIS_GAP_PX = 60
const MIN_HAIRLINE_GAP_PX = 6
const MIN_RANGE_WIDTH_PCT = 2

/** Compute responsive histogram bucket count (`48..160`) so each bar stays crisp (~4–6px wide). */
export function computeOverviewBucketCount(canvasWidthPx: number): number {
  if (!Number.isFinite(canvasWidthPx) || canvasWidthPx <= 0) return 104
  return Math.min(160, Math.max(48, Math.floor(canvasWidthPx / 6)))
}

/** Compute the true non-inflated `[start, end]` span of an entry for overview aggregation. */
function effectiveEntrySpan(
  entries: readonly WaterfallEntry[],
  index: number,
  hasRealTiming: boolean,
): { readonly start: number; readonly end: number } {
  const entry = entries[index]!
  const start = Math.max(0, Math.min(100, entry.startPct))
  if (hasRealTiming) {
    const rawEnd = entry.durationMs !== undefined && entry.durationMs === 0
      ? start
      : Math.min(100, start + entry.widthPct)
    return { start, end: Math.max(start, rawEnd) }
  }
  const next = entries[index + 1]
  const seqEnd = next ? Math.min(100, Math.max(start, next.startPct)) : 100
  return { start, end: seqEnd }
}

/** Aggregate waterfall entries into per-turn overview summaries ordered by turn number. */
export function buildOverviewTurnSummaries(
  entries: readonly WaterfallEntry[],
  hasRealTiming = false,
): readonly OverviewTurnSummary[] {
  const byTurn = new Map<
    number,
    {
      turnId: string
      startPct: number
      endPct: number
      stepCount: number
      toolCount: number
      reasoningCount: number
      messageCount: number
      errorCount: number
      totalTokens: number
      durationMs: number
      hasDuration: boolean
      minOffsetMs?: number
      maxEndOffsetMs?: number
      userPreview?: string
      fallbackPreview: string
      firstEntryId: string
      firstErrorEntryId?: string
    }
  >()

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!
    const { start: entryStart, end: entryEnd } = effectiveEntrySpan(entries, i, hasRealTiming)
    const isErr = entry.isError || entry.isRetry
    const isTool = entry.category === 'tool' || entry.category === 'notable-tool'
    const existing = byTurn.get(entry.turnNumber)
    if (!existing) {
      byTurn.set(entry.turnNumber, {
        turnId: entry.turnId,
        startPct: entryStart,
        endPct: entryEnd,
        stepCount: 1,
        toolCount: isTool ? 1 : 0,
        reasoningCount: entry.category === 'reasoning' ? 1 : 0,
        messageCount: entry.category === 'message' ? 1 : 0,
        errorCount: isErr ? 1 : 0,
        totalTokens: entry.estTokens,
        durationMs: entry.durationMs ?? 0,
        hasDuration: entry.durationMs !== undefined,
        ...(entry.startOffsetMs !== undefined
          ? {
            minOffsetMs: entry.startOffsetMs,
            maxEndOffsetMs: entry.startOffsetMs + (entry.durationMs ?? 0),
          }
          : {}),
        ...(entry.messageRole === 'user' && entry.sublabel ? { userPreview: entry.sublabel } : {}),
        fallbackPreview: entry.sublabel || entry.name,
        firstEntryId: entry.id,
        ...(isErr ? { firstErrorEntryId: entry.id } : {}),
      })
      continue
    }

    existing.startPct = Math.min(existing.startPct, entryStart)
    existing.endPct = Math.max(existing.endPct, entryEnd)
    existing.stepCount += 1
    if (isTool) existing.toolCount += 1
    if (entry.category === 'reasoning') existing.reasoningCount += 1
    if (entry.category === 'message') existing.messageCount += 1
    if (isErr) {
      existing.errorCount += 1
      if (!existing.firstErrorEntryId) existing.firstErrorEntryId = entry.id
    }
    existing.totalTokens += entry.estTokens
    if (entry.durationMs !== undefined) {
      existing.durationMs += entry.durationMs
      existing.hasDuration = true
    }
    if (entry.startOffsetMs !== undefined) {
      existing.minOffsetMs = existing.minOffsetMs === undefined
        ? entry.startOffsetMs
        : Math.min(existing.minOffsetMs, entry.startOffsetMs)
      const endOffset = entry.startOffsetMs + (entry.durationMs ?? 0)
      existing.maxEndOffsetMs = existing.maxEndOffsetMs === undefined
        ? endOffset
        : Math.max(existing.maxEndOffsetMs, endOffset)
    }
    if (!existing.userPreview && entry.messageRole === 'user' && entry.sublabel) {
      existing.userPreview = entry.sublabel
    }
  }

  return Array.from(byTurn.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([turnNumber, item]) => {
      const spanDuration = item.minOffsetMs !== undefined && item.maxEndOffsetMs !== undefined
        ? Math.max(0, item.maxEndOffsetMs - item.minOffsetMs)
        : undefined
      const resolvedDuration = spanDuration !== undefined && spanDuration > 0
        ? spanDuration
        : (item.hasDuration ? item.durationMs : undefined)
      return {
        turnNumber,
        turnId: item.turnId,
        startPct: Number(item.startPct.toFixed(2)),
        endPct: Number(item.endPct.toFixed(2)),
        stepCount: item.stepCount,
        toolCount: item.toolCount,
        reasoningCount: item.reasoningCount,
        messageCount: item.messageCount,
        errorCount: item.errorCount,
        totalTokens: item.totalTokens,
        ...(resolvedDuration !== undefined ? { durationMs: resolvedDuration } : {}),
        ...(item.minOffsetMs !== undefined ? { startOffsetMs: item.minOffsetMs } : {}),
        preview: item.userPreview ?? item.fallbackPreview,
        firstEntryId: item.firstEntryId,
        ...(item.firstErrorEntryId ? { firstErrorEntryId: item.firstErrorEntryId } : {}),
      }
    })
}

/**
 * Bucket the global timeline (`0..100%`) into crisp stacked-category density bars.
 * Uses mild square-root scaling so quiet turns remain visible while tool bursts stand out.
 */
export function buildOverviewBuckets(
  entries: readonly WaterfallEntry[],
  bucketCount = 104,
  hasRealTiming = false,
): readonly OverviewBucket[] {
  const count = Math.min(160, Math.max(16, Math.round(bucketCount)))
  const bucketWidth = 100 / count

  const acc = Array.from({ length: count }, (_, index) => ({
    index,
    startPct: index * bucketWidth,
    endPct: (index + 1) * bucketWidth,
    totalCount: 0,
    intensity: 0,
    messageCount: 0,
    reasoningCount: 0,
    toolCount: 0,
    notableToolCount: 0,
    errorCount: 0,
    primaryTurnNumber: undefined as number | undefined,
  }))

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!
    const { start, end } = effectiveEntrySpan(entries, i, hasRealTiming)
    const clampedStart = Math.max(0, Math.min(99.999, start))
    const clampedEnd = Math.min(100, Math.max(clampedStart + 0.001, end))
    const firstIdx = Math.min(count - 1, Math.max(0, Math.floor((clampedStart / 100) * count)))
    const lastIdx = Math.min(count - 1, Math.max(firstIdx, Math.floor(((clampedEnd - 0.0001) / 100) * count)))

    const isErr = entry.isError || entry.isRetry
    const baseIntensity = hasRealTiming && entry.durationMs !== undefined
      ? 0.65 + Math.log2(1 + entry.durationMs / 280)
      : (entry.category === 'tool' || entry.category === 'notable-tool'
        ? 1.35
        : entry.category === 'reasoning'
        ? 1.05
        : 0.65) + Math.log2(1 + entry.estTokens / 140) * 0.45
    const entryIntensity = baseIntensity + (isErr ? 0.75 : 0)

    for (let idx = firstIdx; idx <= lastIdx; idx += 1) {
      const slot = acc[idx]!
      slot.totalCount += 1
      slot.intensity += entryIntensity
      if (isErr) {
        // Pin error beacons crisply on the start bucket when synthetic, or full span when genuinely timed.
        if (hasRealTiming || idx === firstIdx) slot.errorCount += 1
        else slot.toolCount += 1
      } else if (entry.category === 'reasoning') slot.reasoningCount += 1
      else if (entry.category === 'notable-tool') slot.notableToolCount += 1
      else if (entry.category === 'tool') slot.toolCount += 1
      else slot.messageCount += 1

      if (slot.primaryTurnNumber === undefined) {
        slot.primaryTurnNumber = entry.turnNumber
      }
    }
  }

  const maxIntensity = acc.reduce((max, b) => Math.max(max, b.intensity), 0)

  return acc.map(slot => {
    if (slot.totalCount === 0 || maxIntensity <= 0) {
      return {
        index: slot.index,
        startPct: Number(slot.startPct.toFixed(3)),
        endPct: Number(slot.endPct.toFixed(3)),
        centerPct: Number(((slot.startPct + slot.endPct) / 2).toFixed(3)),
        totalCount: 0,
        messageCount: 0,
        reasoningCount: 0,
        toolCount: 0,
        notableToolCount: 0,
        errorCount: 0,
        hasError: false,
        heightPct: 0,
        messagePct: 0,
        reasoningPct: 0,
        toolPct: 0,
        notableToolPct: 0,
        errorPct: 0,
      }
    }

    const ratio = slot.intensity / maxIntensity
    // Balanced dynamic range: quiet single-message slices sit cleanly low (~16–28%), tool bursts peak at 100%.
    const heightPct = Math.min(100, Math.max(14, Math.round(12 + Math.pow(ratio, 0.88) * 88)))
    const total = slot.totalCount
    const messagePct = Number(((slot.messageCount / total) * 100).toFixed(2))
    const reasoningPct = Number(((slot.reasoningCount / total) * 100).toFixed(2))
    const toolPct = Number(((slot.toolCount / total) * 100).toFixed(2))
    const notableToolPct = Number(((slot.notableToolCount / total) * 100).toFixed(2))
    const errorPct = Number(
      Math.max(0, 100 - messagePct - reasoningPct - toolPct - notableToolPct).toFixed(2),
    )

    return {
      index: slot.index,
      startPct: Number(slot.startPct.toFixed(3)),
      endPct: Number(slot.endPct.toFixed(3)),
      centerPct: Number(((slot.startPct + slot.endPct) / 2).toFixed(3)),
      totalCount: slot.totalCount,
      messageCount: slot.messageCount,
      reasoningCount: slot.reasoningCount,
      toolCount: slot.toolCount,
      notableToolCount: slot.notableToolCount,
      errorCount: slot.errorCount,
      hasError: slot.errorCount > 0,
      heightPct,
      messagePct,
      reasoningPct,
      toolPct,
      notableToolPct,
      errorPct,
      ...(slot.primaryTurnNumber !== undefined ? { primaryTurnNumber: slot.primaryTurnNumber } : {}),
    }
  })
}

/**
 * Compute collision-free sparse landmarks along the top ruler.
 * Guarantees consecutive labels always have `>= minGapPx` (default `60px`, strictly `>= 56px`)
 * separation even for 500+ turns or narrow panes.
 */
export function computeOverviewAxisTicks(
  turns: readonly OverviewTurnSummary[],
  canvasWidthPx: number,
  hasRealTiming: boolean,
  totalSpanMs: number | undefined,
  minGapPx = MIN_AXIS_GAP_PX,
): readonly OverviewAxisTick[] {
  const widthPx = Number.isFinite(canvasWidthPx) && canvasWidthPx > 0 ? canvasWidthPx : 720
  const effectiveGapPx = Math.max(56, minGapPx)
  const maxSlots = Math.max(2, Math.min(7, Math.floor(widthPx / effectiveGapPx) + 1))

  // Single-turn or empty session: show evenly spaced time or percentage ticks.
  if (turns.length <= 1) {
    const count = Math.min(5, maxSlots)
    const ticks: OverviewAxisTick[] = []
    for (let i = 0; i < count; i += 1) {
      const ratio = count === 1 ? 0 : i / (count - 1)
      const pct = Number((ratio * 100).toFixed(2))
      const label = hasRealTiming && totalSpanMs !== undefined
        ? (formatDurationMs(Math.round(totalSpanMs * ratio)) ?? '0ms')
        : `${Math.round(pct)}%`
      ticks.push({
        id: `axis:${i}:${label}`,
        pct,
        label,
        edge: i === 0 ? 'start' : i === count - 1 ? 'end' : 'middle',
      })
    }
    return ticks
  }

  // Multi-turn session: anchor start (#first) and end (#last), then select evenly distributed interior turns.
  const firstTurn = turns[0]!
  const lastTurn = turns[turns.length - 1]!
  const startTick: OverviewAxisTick = {
    id: `turn:${firstTurn.turnNumber}`,
    pct: 0,
    label: `#${firstTurn.turnNumber}`,
    edge: 'start',
    turnNumber: firstTurn.turnNumber,
  }
  const endTick: OverviewAxisTick = {
    id: `turn:${lastTurn.turnNumber}`,
    pct: 100,
    label: `#${lastTurn.turnNumber}`,
    edge: 'end',
    turnNumber: lastTurn.turnNumber,
  }

  if (maxSlots <= 2 || widthPx < effectiveGapPx * 1.6) {
    return widthPx >= effectiveGapPx ? [startTick, endTick] : [startTick]
  }

  // Pick candidate turns nearest to evenly spaced percentages across (0, 100).
  const interiorTargets = Math.max(0, maxSlots - 2)
  const kept: OverviewAxisTick[] = [startTick]
  let lastKeptPx = 0
  const endPx = widthPx
  const usedTurns = new Set<number>([firstTurn.turnNumber, lastTurn.turnNumber])

  for (let slot = 1; slot <= interiorTargets; slot += 1) {
    const targetPct = (slot / (interiorTargets + 1)) * 100
    let bestTurn: OverviewTurnSummary | undefined
    let bestDist = Number.POSITIVE_INFINITY
    for (const turn of turns) {
      if (usedTurns.has(turn.turnNumber)) continue
      const px = (turn.startPct / 100) * widthPx
      if (px - lastKeptPx < effectiveGapPx) continue
      if (endPx - px < effectiveGapPx) continue
      const dist = Math.abs(turn.startPct - targetPct)
      if (dist < bestDist) {
        bestDist = dist
        bestTurn = turn
      }
    }
    if (bestTurn) {
      usedTurns.add(bestTurn.turnNumber)
      const px = (bestTurn.startPct / 100) * widthPx
      lastKeptPx = px
      kept.push({
        id: `turn:${bestTurn.turnNumber}`,
        pct: bestTurn.startPct,
        label: `#${bestTurn.turnNumber}`,
        edge: 'middle',
        turnNumber: bestTurn.turnNumber,
      })
    }
  }

  if (endPx - lastKeptPx >= effectiveGapPx) {
    kept.push(endTick)
  }

  return kept
}

/**
 * Compute subtle vertical turn boundary positions (`%`), decimated so consecutive hairlines
 * stay at least `6px` apart even in 200+ turn sessions.
 */
export function computeTurnBoundaryHairlines(
  turns: readonly OverviewTurnSummary[],
  canvasWidthPx: number,
): readonly { readonly turnNumber: number; readonly pct: number }[] {
  if (turns.length <= 1) return []
  const widthPx = Number.isFinite(canvasWidthPx) && canvasWidthPx > 0 ? canvasWidthPx : 720
  const result: Array<{ readonly turnNumber: number; readonly pct: number }> = []
  let lastPx = 0

  for (let i = 1; i < turns.length; i += 1) {
    const turn = turns[i]!
    const px = (turn.startPct / 100) * widthPx
    if (px - lastPx < MIN_HAIRLINE_GAP_PX) continue
    if (widthPx - px < 3) continue
    lastPx = px
    result.push({ turnNumber: turn.turnNumber, pct: turn.startPct })
  }
  return result
}

/** Compute quick-navigation preset ranges (`all`, `recent-10`, `errors`). */
export function computeQuickRange(
  kind: OverviewQuickWindow,
  turns: readonly OverviewTurnSummary[],
  entries: readonly WaterfallEntry[],
): WaterfallRange {
  if (kind === 'all' || turns.length === 0) return FULL_WATERFALL_RANGE

  if (kind === 'recent-10') {
    if (turns.length <= 10) return FULL_WATERFALL_RANGE
    const startTurn = turns[turns.length - 10]!
    return normalizeWaterfallRange(startTurn.startPct, 100)
  }

  // Errors window: tightly frame all failed/retry entries with a slight breathing margin.
  const errorEntries = entries.filter(entry => entry.isError || entry.isRetry)
  if (errorEntries.length === 0) return FULL_WATERFALL_RANGE

  const minPct = errorEntries.reduce((min, e) => Math.min(min, e.startPct), 100)
  const maxPct = errorEntries.reduce((max, e) => Math.max(max, e.startPct + e.widthPct), 0)
  const span = maxPct - minPct
  if (span < 10) {
    const center = (minPct + maxPct) / 2
    const half = 6
    const start = Math.max(0, Math.min(100 - half * 2, center - half))
    return normalizeWaterfallRange(start, Math.min(100, start + half * 2))
  }
  const pad = Math.min(3, span * 0.08)
  return normalizeWaterfallRange(Math.max(0, minPct - pad), Math.min(100, maxPct + pad))
}

/** Check whether two ranges match closely enough to highlight a quick-window pill as active. */
export function rangesNearlyEqual(a: WaterfallRange, b: WaterfallRange, tolerancePct = 0.8): boolean {
  return Math.abs(a.startPct - b.startPct) <= tolerancePct && Math.abs(a.endPct - b.endPct) <= tolerancePct
}

/** Format the zoomed window as a compact turn range badge (`#24–#35`, `#12`, or `24%–48%`). */
export function describeActiveRange(
  range: WaterfallRange,
  turns: readonly OverviewTurnSummary[],
): string {
  if (turns.length === 0) return `${Math.round(range.startPct)}%–${Math.round(range.endPct)}%`
  const intersecting = turns.filter(turn => {
    if (turn.endPct <= turn.startPct) {
      return turn.startPct >= range.startPct && turn.startPct <= range.endPct
    }
    return turn.endPct > range.startPct + 0.01 && turn.startPct < range.endPct - 0.01
  })
  if (intersecting.length === 0) {
    return `${Math.round(range.startPct)}%–${Math.round(range.endPct)}%`
  }
  const first = intersecting[0]!.turnNumber
  const last = intersecting[intersecting.length - 1]!.turnNumber
  return first === last ? `#${first}` : `#${first}–#${last}`
}

/** Resolve the exact turn and bucket under a cursor percentage (`0..100`). */
export function resolveOverviewHover(
  pct: number,
  turns: readonly OverviewTurnSummary[],
  buckets: readonly OverviewBucket[],
  hasRealTiming: boolean,
  totalSpanMs: number | undefined,
): OverviewHoverInfo | null {
  if (turns.length === 0) return null
  const clamped = Math.min(100, Math.max(0, pct))

  let matchedTurn = turns.find(t => clamped >= t.startPct && clamped <= t.endPct)
  if (!matchedTurn) {
    let best = turns[0]!
    let bestDist = Number.POSITIVE_INFINITY
    for (const turn of turns) {
      const center = (turn.startPct + turn.endPct) / 2
      const dist = Math.abs(clamped - center)
      if (dist < bestDist) {
        bestDist = dist
        best = turn
      }
    }
    matchedTurn = best
  }

  let matchedBucket: OverviewBucket | undefined
  if (buckets.length > 0) {
    const idx = Math.min(buckets.length - 1, Math.max(0, Math.floor((clamped / 100) * buckets.length)))
    matchedBucket = buckets[idx]
  }

  const timeOffsetMs = hasRealTiming && totalSpanMs !== undefined
    ? Math.round((clamped / 100) * totalSpanMs)
    : undefined

  return {
    pct: Number(clamped.toFixed(2)),
    turn: matchedTurn,
    ...(matchedBucket ? { bucket: matchedBucket } : {}),
    ...(timeOffsetMs !== undefined ? { timeOffsetMs } : {}),
  }
}

/** Shift a zoomed window left/right by `deltaPct` while preserving its exact span. */
export function panWaterfallRange(range: WaterfallRange, deltaPct: number): WaterfallRange {
  const span = Math.min(100, Math.max(MIN_RANGE_WIDTH_PCT, range.endPct - range.startPct))
  const nextStart = Math.min(100 - span, Math.max(0, range.startPct + deltaPct))
  return {
    startPct: Number(nextStart.toFixed(2)),
    endPct: Number((nextStart + span).toFixed(2)),
  }
}

/** Resize the left or right boundary of a brushed window without crossing below `2%` width. */
export function resizeWaterfallRange(
  range: WaterfallRange,
  edge: 'left' | 'right',
  pointerPct: number,
): WaterfallRange {
  const clamped = Math.min(100, Math.max(0, pointerPct))
  if (edge === 'left') {
    const nextStart = Math.min(range.endPct - MIN_RANGE_WIDTH_PCT, clamped)
    return {
      startPct: Number(Math.max(0, nextStart).toFixed(2)),
      endPct: range.endPct,
    }
  }
  const nextEnd = Math.max(range.startPct + MIN_RANGE_WIDTH_PCT, clamped)
  return {
    startPct: range.startPct,
    endPct: Number(Math.min(100, nextEnd).toFixed(2)),
  }
}

/**
 * Zoom a range smoothly around `anchorPct` (`zoomFactor < 1` zooms in, `> 1` zooms out).
 * Snaps cleanly back to `FULL_WATERFALL_RANGE` when zoomed out past `98%` span.
 */
export function zoomWaterfallRangeAt(
  range: WaterfallRange,
  anchorPct: number,
  zoomFactor: number,
): WaterfallRange {
  const currentSpan = Math.max(MIN_RANGE_WIDTH_PCT, range.endPct - range.startPct)
  const nextSpan = Math.min(100, Math.max(MIN_RANGE_WIDTH_PCT, currentSpan * zoomFactor))
  if (nextSpan >= 98) return FULL_WATERFALL_RANGE

  const clampedAnchor = Math.min(100, Math.max(0, anchorPct))
  // Keep the cursor anchor stable inside the window if inside, otherwise zoom around the anchor directly.
  const anchorRatio = isWaterfallRangeBrushed(range) && clampedAnchor >= range.startPct && clampedAnchor <= range.endPct
    ? (clampedAnchor - range.startPct) / currentSpan
    : clampedAnchor / 100

  let nextStart = clampedAnchor - nextSpan * anchorRatio
  let nextEnd = nextStart + nextSpan
  if (nextStart < 0) {
    nextEnd = Math.min(100, nextEnd - nextStart)
    nextStart = 0
  }
  if (nextEnd > 100) {
    nextStart = Math.max(0, nextStart - (nextEnd - 100))
    nextEnd = 100
  }

  return {
    startPct: Number(nextStart.toFixed(2)),
    endPct: Number(nextEnd.toFixed(2)),
  }
}
