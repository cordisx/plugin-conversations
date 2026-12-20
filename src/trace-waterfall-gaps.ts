import { formatDurationMs } from './trace-analytics.js'
import { describeActiveRange, type OverviewTurnSummary } from './trace-overview-model.js'
import {
  FULL_WATERFALL_RANGE,
  isWaterfallRangeBrushed,
  normalizeWaterfallRange,
  type TraceWaterfallData,
  type WaterfallEntry,
  type WaterfallRange,
} from './trace-waterfall-model.js'

/** Gaps >= 60s are always significant idle periods regardless of total session span. */
export const IDLE_GAP_ABSOLUTE_THRESHOLD_MS = 60_000

/** Visually wide gaps >= 8% of total span and >= 30s are also collapsible, never tiny intra-turn waits. */
export const IDLE_GAP_RELATIVE_MIN_MS = 30_000
export const IDLE_GAP_RELATIVE_MIN_RATIO = 0.08

/** Zero-width cut seams reserve 0% layout width so active intervals receive 100% of the timeline. */
function resolveCollapsedBandPct(_collapsedCount: number): number {
  return 0
}

/** Minimum horizontal separation (px) between top-rail gap expand arrows before coalescing. */
export const GAP_ARROW_CLUSTER_MIN_PX = 12

export type GapArrowCluster = {
  readonly id: string
  readonly gaps: readonly ProjectedIdleGap[]
  readonly primaryGap: ProjectedIdleGap
  readonly cutPct: number
  readonly isMulti: boolean
}

/**
 * Group collapsed gap seams whose rendered pixel positions fall within `minDistancePx`
 * so top-rail expand arrows never collide on dense multi-gap timelines.
 */
export function computeGapArrowClusters(
  collapsedGaps: readonly ProjectedIdleGap[],
  canvasWidthPx: number,
  minDistancePx = GAP_ARROW_CLUSTER_MIN_PX,
): readonly GapArrowCluster[] {
  if (collapsedGaps.length === 0) return []
  const widthPx = Number.isFinite(canvasWidthPx) && canvasWidthPx > 0 ? canvasWidthPx : 720
  const sorted = [...collapsedGaps].sort((a, b) => a.displayStartPct - b.displayStartPct || a.index - b.index)
  const clusters: GapArrowCluster[] = []
  let group: ProjectedIdleGap[] = [sorted[0]!]
  let anchorPx = (sorted[0]!.displayStartPct / 100) * widthPx

  const flush = () => {
    const first = group[0]!
    const sumPct = group.reduce((acc, item) => acc + item.displayStartPct, 0)
    const avgPct = Number((sumPct / group.length).toFixed(2))
    clusters.push({
      id: group.length === 1 ? first.id : `cluster:${first.id}:${group.length}`,
      gaps: group,
      primaryGap: first,
      cutPct: avgPct,
      isMulti: group.length > 1,
    })
  }

  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i]!
    const nextPx = (next.displayStartPct / 100) * widthPx
    if (nextPx - anchorPx < minDistancePx) {
      group.push(next)
    } else {
      flush()
      group = [next]
      anchorPx = nextPx
    }
  }
  flush()
  return clusters
}

export type TraceIdleGap = {
  readonly id: string
  readonly index: number
  readonly startMs: number
  readonly endMs: number
  readonly durationMs: number
  readonly rawStartPct: number
  readonly rawEndPct: number
  readonly rawWidthPct: number
  readonly beforeTurnNumber?: number
  readonly afterTurnNumber?: number
  readonly fromLabel: string
  readonly toLabel: string
  readonly compactFromLabel: string
  readonly compactToLabel: string
  readonly rangeLabel: string
  readonly compactRangeLabel: string
  readonly durationLabel: string
}

export type ProjectedIdleGap = TraceIdleGap & {
  readonly collapsed: boolean
  readonly displayStartPct: number
  readonly displayEndPct: number
  readonly displayWidthPct: number
}

export type TimelineSegment = {
  readonly kind: 'active' | 'gap'
  readonly gapId?: string
  readonly startMs: number
  readonly endMs: number
  readonly startPct: number
  readonly endPct: number
}

export type TraceTimelineScale = {
  readonly hasRealTiming: boolean
  readonly minStartMs?: number
  readonly maxEndMs?: number
  readonly totalSpanMs?: number
  readonly gaps: readonly ProjectedIdleGap[]
  readonly collapsedGaps: readonly ProjectedIdleGap[]
  readonly totalCollapsedMs: number
  readonly segments: readonly TimelineSegment[]
  readonly msToPct: (ms: number) => number
  readonly pctToMs: (pct: number) => number
}

export type ProjectedTraceWaterfall = {
  readonly waterfall: TraceWaterfallData
  readonly scale: TraceTimelineScale
}

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0')
}

function readDateParts(ms: number, useUtc: boolean) {
  const d = new Date(ms)
  return {
    year: useUtc ? d.getUTCFullYear() : d.getFullYear(),
    month: (useUtc ? d.getUTCMonth() : d.getMonth()) + 1,
    day: useUtc ? d.getUTCDate() : d.getDate(),
    hours: useUtc ? d.getUTCHours() : d.getHours(),
    minutes: useUtc ? d.getUTCMinutes() : d.getMinutes(),
    seconds: useUtc ? d.getUTCSeconds() : d.getSeconds(),
  }
}

/** Format a single wall-clock timestamp (`HH:MM:SS` or `MM-DD HH:MM:SS`). */
export function formatWallClockMs(
  ms: number,
  options?: { readonly includeDate?: boolean; readonly includeSeconds?: boolean; readonly useUtc?: boolean },
): string {
  const parts = readDateParts(ms, options?.useUtc === true)
  const time = options?.includeSeconds === false
    ? `${pad2(parts.hours)}:${pad2(parts.minutes)}`
    : `${pad2(parts.hours)}:${pad2(parts.minutes)}:${pad2(parts.seconds)}`
  if (options?.includeDate) {
    return `${pad2(parts.month)}-${pad2(parts.day)} ${time}`
  }
  return time
}

/** Format the collapsed idle range cleanly, automatically including `MM-DD` when crossing midnight. */
export function formatGapTimeRange(
  startMs: number,
  endMs: number,
  options?: { readonly useUtc?: boolean },
): {
  readonly fromLabel: string
  readonly toLabel: string
  readonly compactFromLabel: string
  readonly compactToLabel: string
  readonly rangeLabel: string
  readonly compactRangeLabel: string
  readonly durationLabel: string
} {
  const useUtc = options?.useUtc === true
  const startParts = readDateParts(startMs, useUtc)
  const endParts = readDateParts(endMs, useUtc)
  const sameDay = startParts.year === endParts.year
    && startParts.month === endParts.month
    && startParts.day === endParts.day

  const fromLabel = formatWallClockMs(startMs, {
    includeDate: !sameDay,
    includeSeconds: sameDay,
    useUtc,
  })
  const toLabel = formatWallClockMs(endMs, {
    includeDate: !sameDay,
    includeSeconds: sameDay,
    useUtc,
  })
  const compactFromLabel = formatWallClockMs(startMs, {
    includeDate: !sameDay,
    includeSeconds: false,
    useUtc,
  })
  const compactToLabel = formatWallClockMs(endMs, {
    includeDate: !sameDay,
    includeSeconds: false,
    useUtc,
  })

  const durationMs = Math.max(0, endMs - startMs)
  const durationLabel = formatDurationMs(durationMs) ?? '0ms'

  return {
    fromLabel,
    toLabel,
    compactFromLabel,
    compactToLabel,
    rangeLabel: `${fromLabel} → ${toLabel}`,
    compactRangeLabel: `${compactFromLabel}→${compactToLabel}`,
    durationLabel,
  }
}

type ActiveSpan = {
  startMs: number
  endMs: number
  firstTurnNumber: number
  lastTurnNumber: number
}

function resolveEntryMsSpan(entry: WaterfallEntry): { readonly startMs: number; readonly endMs: number } | undefined {
  if (entry.absStartMs === undefined || !Number.isFinite(entry.absStartMs)) return undefined
  const startMs = entry.absStartMs
  const endMs = entry.absEndMs !== undefined && Number.isFinite(entry.absEndMs)
    ? Math.max(startMs, entry.absEndMs)
    : entry.durationMs !== undefined && Number.isFinite(entry.durationMs)
    ? startMs + Math.max(0, entry.durationMs)
    : startMs
  return { startMs, endMs }
}

/**
 * Inspect real entry timestamps (`absStartMs`, `absEndMs`) and detect empty idle gaps
 * between disjoint merged active spans. Tiny intra-turn waits are never flagged.
 */
export function detectTraceIdleGaps(
  entries: readonly WaterfallEntry[],
  options?: {
    readonly minStartMs?: number
    readonly maxEndMs?: number
    readonly totalSpanMs?: number
    readonly useUtc?: boolean
  },
): readonly TraceIdleGap[] {
  const spans: ActiveSpan[] = []
  for (const entry of entries) {
    const resolved = resolveEntryMsSpan(entry)
    if (!resolved) continue
    spans.push({
      startMs: resolved.startMs,
      endMs: resolved.endMs,
      firstTurnNumber: entry.turnNumber,
      lastTurnNumber: entry.turnNumber,
    })
  }

  if (spans.length < 2) return []

  spans.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)

  // Merge overlapping or contiguous active intervals so only genuinely empty gaps remain.
  const merged: ActiveSpan[] = [spans[0]!]
  for (let i = 1; i < spans.length; i += 1) {
    const next = spans[i]!
    const prev = merged[merged.length - 1]!
    if (next.startMs <= prev.endMs) {
      if (next.endMs > prev.endMs) {
        prev.endMs = next.endMs
        prev.lastTurnNumber = next.lastTurnNumber
      }
    } else {
      merged.push({ ...next })
    }
  }

  if (merged.length < 2) return []

  const minStartMs = options?.minStartMs ?? merged[0]!.startMs
  const maxEndMs = options?.maxEndMs ?? merged[merged.length - 1]!.endMs
  const totalSpanMs = options?.totalSpanMs ?? Math.max(1, maxEndMs - minStartMs)
  if (totalSpanMs <= 0) return []

  const gaps: TraceIdleGap[] = []
  for (let i = 0; i < merged.length - 1; i += 1) {
    const left = merged[i]!
    const right = merged[i + 1]!
    const durationMs = right.startMs - left.endMs
    if (durationMs <= 0) continue

    const isAbsoluteIdle = durationMs >= IDLE_GAP_ABSOLUTE_THRESHOLD_MS
    const isVisuallyWideIdle = durationMs >= IDLE_GAP_RELATIVE_MIN_MS
      && durationMs / totalSpanMs >= IDLE_GAP_RELATIVE_MIN_RATIO
    if (!isAbsoluteIdle && !isVisuallyWideIdle) continue

    const rawStartPct = Number((((left.endMs - minStartMs) / totalSpanMs) * 100).toFixed(2))
    const rawEndPct = Number((((right.startMs - minStartMs) / totalSpanMs) * 100).toFixed(2))
    const rawWidthPct = Number(Math.max(0, rawEndPct - rawStartPct).toFixed(2))
    const index = gaps.length
    const formatted = formatGapTimeRange(left.endMs, right.startMs, { useUtc: options?.useUtc })

    gaps.push({
      id: `gap:${index}`,
      index,
      startMs: left.endMs,
      endMs: right.startMs,
      durationMs,
      rawStartPct,
      rawEndPct,
      rawWidthPct,
      beforeTurnNumber: left.lastTurnNumber,
      afterTurnNumber: right.firstTurnNumber,
      ...formatted,
    })
  }

  return gaps
}

function buildIdentityScale(
  waterfall: TraceWaterfallData,
  gaps: readonly TraceIdleGap[],
): TraceTimelineScale {
  const minStartMs = waterfall.minStartMs
  const maxEndMs = waterfall.maxEndMs
  const totalSpanMs = waterfall.totalSpanMs
  const hasRealTiming = waterfall.hasRealTiming
    && minStartMs !== undefined
    && maxEndMs !== undefined
    && totalSpanMs !== undefined
    && totalSpanMs > 0

  const projectedGaps: ProjectedIdleGap[] = gaps.map(gap => ({
    ...gap,
    collapsed: false,
    displayStartPct: gap.rawStartPct,
    displayEndPct: gap.rawEndPct,
    displayWidthPct: gap.rawWidthPct,
  }))

  const segments: TimelineSegment[] = hasRealTiming
    ? [{ kind: 'active', startMs: minStartMs, endMs: maxEndMs, startPct: 0, endPct: 100 }]
    : []

  const msToPct = (ms: number): number => {
    if (!hasRealTiming) return 0
    return Math.min(100, Math.max(0, ((ms - minStartMs) / totalSpanMs) * 100))
  }
  const pctToMs = (pct: number): number => {
    if (!hasRealTiming) return 0
    const clamped = Math.min(100, Math.max(0, pct))
    return minStartMs + (clamped / 100) * totalSpanMs
  }

  return {
    hasRealTiming,
    ...(minStartMs !== undefined ? { minStartMs } : {}),
    ...(maxEndMs !== undefined ? { maxEndMs } : {}),
    ...(totalSpanMs !== undefined ? { totalSpanMs } : {}),
    gaps: projectedGaps,
    collapsedGaps: [],
    totalCollapsedMs: 0,
    segments,
    msToPct,
    pctToMs,
  }
}

/**
 * Build a piecewise compressed coordinate mapper (`0..100%`) that compresses collapsed idle gaps
 * into compact visual break bands while keeping all entry positions, overview histograms, brush
 * selection, pan/zoom handles, and ruler ticks 100% consistent.
 */
export function buildTraceTimelineScale(
  waterfall: TraceWaterfallData,
  options?: {
    readonly collapseIdleGaps?: boolean
    readonly expandedGapIds?: ReadonlySet<string>
    readonly gapOverrides?: Readonly<Record<string, boolean>>
    readonly useUtc?: boolean
  },
): ProjectedTraceWaterfall {
  const defaultCollapsed = options?.collapseIdleGaps ?? true
  const rawGaps = waterfall.hasRealTiming
    ? detectTraceIdleGaps(waterfall.entries, {
      minStartMs: waterfall.minStartMs,
      maxEndMs: waterfall.maxEndMs,
      totalSpanMs: waterfall.totalSpanMs,
      useUtc: options?.useUtc,
    })
    : []

  const minStartMs = waterfall.minStartMs
  const maxEndMs = waterfall.maxEndMs
  const totalSpanMs = waterfall.totalSpanMs
  if (
    !waterfall.hasRealTiming
    || minStartMs === undefined
    || maxEndMs === undefined
    || totalSpanMs === undefined
    || totalSpanMs <= 0
    || rawGaps.length === 0
  ) {
    return {
      waterfall,
      scale: buildIdentityScale(waterfall, rawGaps),
    }
  }

  const collapsedSet = new Set<string>()
  for (const gap of rawGaps) {
    const override = options?.gapOverrides?.[gap.id]
    const isCollapsed = override !== undefined
      ? override
      : options?.expandedGapIds?.has(gap.id)
      ? false
      : defaultCollapsed
    if (isCollapsed) collapsedSet.add(gap.id)
  }

  if (collapsedSet.size === 0) {
    return {
      waterfall,
      scale: buildIdentityScale(waterfall, rawGaps),
    }
  }

  const activeCollapsedGaps = rawGaps.filter(g => collapsedSet.has(g.id))
  const bandPct = resolveCollapsedBandPct(activeCollapsedGaps.length)
  const totalCollapsedBandPct = bandPct * activeCollapsedGaps.length
  const activePctBudget = Math.max(10, 100 - totalCollapsedBandPct)

  const totalCollapsedMs = activeCollapsedGaps.reduce((sum, g) => sum + g.durationMs, 0)
  const activeDurationMs = Math.max(0, totalSpanMs - totalCollapsedMs)

  // Partition [minStartMs, maxEndMs] into alternating active and collapsed-gap intervals.
  const rawIntervals: Array<{
    readonly kind: 'active' | 'gap'
    readonly gapId?: string
    readonly startMs: number
    readonly endMs: number
    readonly hasEntries: boolean
  }> = []

  const entrySpans = waterfall.entries
    .map(resolveEntryMsSpan)
    .filter((span): span is { readonly startMs: number; readonly endMs: number } => span !== undefined)
  const intervalHasEntries = (startMs: number, endMs: number): boolean =>
    entrySpans.some(span => span.endMs >= startMs && span.startMs <= endMs)

  let cursorMs = minStartMs
  for (const gap of activeCollapsedGaps) {
    const clampedStart = Math.max(cursorMs, gap.startMs)
    if (clampedStart > cursorMs || (clampedStart === cursorMs && intervalHasEntries(cursorMs, clampedStart))) {
      rawIntervals.push({
        kind: 'active',
        startMs: cursorMs,
        endMs: clampedStart,
        hasEntries: intervalHasEntries(cursorMs, clampedStart),
      })
    }
    rawIntervals.push({ kind: 'gap', gapId: gap.id, startMs: clampedStart, endMs: gap.endMs, hasEntries: false })
    cursorMs = gap.endMs
  }
  if (maxEndMs > cursorMs || (maxEndMs === cursorMs && intervalHasEntries(cursorMs, maxEndMs))) {
    rawIntervals.push({
      kind: 'active',
      startMs: cursorMs,
      endMs: maxEndMs,
      hasEntries: intervalHasEntries(cursorMs, maxEndMs),
    })
  }

  const activeIntervals = rawIntervals.filter(s => s.kind === 'active')
  const nonEmptyActiveCount = Math.max(1, activeIntervals.filter(s => s.hasEntries || s.endMs > s.startMs).length)
  // Reserve a small minimum floor for every non-empty active interval (including 0ms boundary turns)
  // so active bars never get crushed to 0% or pushed into an adjacent collapsed gap band.
  const minActiveFloorPct = Math.min(0.9, activePctBudget / (nonEmptyActiveCount * 2.5))
  const totalActiveFloorPct = activeIntervals.reduce(
    (sum, s) => sum + (s.hasEntries || s.endMs > s.startMs ? minActiveFloorPct : 0),
    0,
  )
  const remainingActiveBudget = Math.max(0, activePctBudget - totalActiveFloorPct)

  const segments: TimelineSegment[] = []
  let rawCursorPct = 0
  let cursorPct = 0

  for (let i = 0; i < rawIntervals.length; i += 1) {
    const interval = rawIntervals[i]!
    const isLast = i === rawIntervals.length - 1
    let widthPct: number
    if (interval.kind === 'gap') {
      widthPct = bandPct
    } else {
      const floor = interval.hasEntries || interval.endMs > interval.startMs ? minActiveFloorPct : 0
      const proportional = activeDurationMs > 0
        ? ((interval.endMs - interval.startMs) / activeDurationMs) * remainingActiveBudget
        : remainingActiveBudget / nonEmptyActiveCount
      widthPct = floor + proportional
    }
    rawCursorPct += widthPct
    const nextPct = isLast
      ? 100
      : interval.kind === 'gap'
      ? cursorPct
      : Math.min(100, Math.max(cursorPct, Number(rawCursorPct.toFixed(2))))
    segments.push({
      kind: interval.kind,
      ...(interval.gapId ? { gapId: interval.gapId } : {}),
      startMs: interval.startMs,
      endMs: interval.endMs,
      startPct: cursorPct,
      endPct: nextPct,
    })
    cursorPct = nextPct
  }

  const msToPct = (ms: number): number => {
    if (ms <= minStartMs) return 0
    if (ms >= maxEndMs) return 100
    for (const seg of segments) {
      if (ms <= seg.endMs || seg === segments[segments.length - 1]) {
        const spanMs = seg.endMs - seg.startMs
        if (spanMs <= 0) return seg.startPct
        const ratio = Math.min(1, Math.max(0, (ms - seg.startMs) / spanMs))
        return seg.startPct + ratio * (seg.endPct - seg.startPct)
      }
    }
    return 100
  }

  const pctToMs = (pct: number): number => {
    if (pct <= 0) return minStartMs
    if (pct >= 100) return maxEndMs
    for (const seg of segments) {
      if (pct <= seg.endPct || seg === segments[segments.length - 1]) {
        const spanPct = seg.endPct - seg.startPct
        if (spanPct <= 0) return seg.startMs
        const ratio = Math.min(1, Math.max(0, (pct - seg.startPct) / spanPct))
        return seg.startMs + ratio * (seg.endMs - seg.startMs)
      }
    }
    return maxEndMs
  }

  const gapSegMap = new Map<string, TimelineSegment>()
  for (const seg of segments) {
    if (seg.kind === 'gap' && seg.gapId) gapSegMap.set(seg.gapId, seg)
  }

  const projectedGaps: ProjectedIdleGap[] = rawGaps.map(gap => {
    const collapsed = collapsedSet.has(gap.id)
    const seg = gapSegMap.get(gap.id)
    const displayStartPct = seg ? seg.startPct : Number(msToPct(gap.startMs).toFixed(2))
    const displayEndPct = seg ? seg.endPct : Number(msToPct(gap.endMs).toFixed(2))
    return {
      ...gap,
      collapsed,
      displayStartPct,
      displayEndPct,
      displayWidthPct: Number(Math.max(0, displayEndPct - displayStartPct).toFixed(2)),
    }
  })

  const collapsedGaps = projectedGaps.filter(g => g.collapsed)
  const activeSegments = segments.filter(s => s.kind === 'active' && s.endPct > s.startPct)

  const findActiveSegmentForMs = (startMs: number, endMs: number): TimelineSegment | undefined => {
    const exact = activeSegments.find(s => startMs >= s.startMs - 0.5 && endMs <= s.endMs + 0.5)
    if (exact) return exact
    const byStart = activeSegments.find(s => startMs >= s.startMs - 0.5 && startMs <= s.endMs + 0.5)
    if (byStart) return byStart
    let best: TimelineSegment | undefined
    let bestDist = Number.POSITIVE_INFINITY
    for (const s of activeSegments) {
      const dist = startMs < s.startMs ? s.startMs - startMs : startMs > s.endMs ? startMs - s.endMs : 0
      if (dist < bestDist) {
        bestDist = dist
        best = s
      }
    }
    return best
  }

  const findActiveSegmentForPct = (pct: number): TimelineSegment | undefined => {
    const containing = activeSegments.find(s => pct >= s.startPct && pct <= s.endPct)
    if (containing) return containing
    let best: TimelineSegment | undefined
    let bestDist = Number.POSITIVE_INFINITY
    for (const s of activeSegments) {
      const dist = pct < s.startPct ? s.startPct - pct : pct > s.endPct ? pct - s.endPct : 0
      if (dist < bestDist) {
        bestDist = dist
        best = s
      }
    }
    return best
  }

  const entries: WaterfallEntry[] = waterfall.entries.map(entry => {
    const resolved = resolveEntryMsSpan(entry)
    if (!resolved) {
      const seg = findActiveSegmentForPct(entry.startPct)
      if (!seg) return entry
      const clampedStart = Math.min(seg.endPct, Math.max(seg.startPct, entry.startPct))
      const width = Math.min(seg.endPct - clampedStart, Math.max(0, entry.widthPct))
      return {
        ...entry,
        startPct: Number(clampedStart.toFixed(2)),
        widthPct: Number(width.toFixed(2)),
      }
    }

    const { startMs, endMs } = resolved
    const seg = findActiveSegmentForMs(startMs, endMs)
    if (!seg) {
      const startPct = Math.min(100, Math.max(0, msToPct(startMs)))
      const rawEndPct = Math.min(100, Math.max(startPct, msToPct(endMs)))
      return {
        ...entry,
        startPct: Number(startPct.toFixed(2)),
        widthPct: Number(Math.max(0, rawEndPct - startPct).toFixed(2)),
      }
    }

    const rawStart = msToPct(startMs)
    const rawEnd = msToPct(endMs)
    const clampedStart = Math.min(seg.endPct, Math.max(seg.startPct, rawStart))
    const clampedEnd = Math.min(seg.endPct, Math.max(clampedStart, rawEnd))
    const startPct = Number(clampedStart.toFixed(2))
    const maxAllowedWidth = Math.max(0, Number((seg.endPct - startPct).toFixed(2)))
    const widthPct = Number(Math.min(maxAllowedWidth, Math.max(0, clampedEnd - startPct)).toFixed(2))

    return {
      ...entry,
      startPct,
      widthPct,
    }
  })

  const scale: TraceTimelineScale = {
    hasRealTiming: true,
    minStartMs,
    maxEndMs,
    totalSpanMs,
    gaps: projectedGaps,
    collapsedGaps,
    totalCollapsedMs,
    segments,
    msToPct,
    pctToMs,
  }

  const rulerTicks = computeScaledRulerTicks(FULL_WATERFALL_RANGE, scale)

  return {
    waterfall: {
      ...waterfall,
      entries,
      rulerTicks,
    },
    scale,
  }
}

/** Compute 5 evenly spaced ruler ticks for the zoomed range using the piecewise timeline scale. */
export function computeScaledRulerTicks(
  range: WaterfallRange,
  scale: TraceTimelineScale,
): readonly string[] {
  const span = range.endPct - range.startPct
  return [0, 0.25, 0.5, 0.75, 1].map(ratio => {
    const pct = range.startPct + span * ratio
    if (scale.hasRealTiming && scale.minStartMs !== undefined) {
      const ms = scale.pctToMs(pct)
      const offsetMs = Math.max(0, Math.round(ms - scale.minStartMs))
      return formatDurationMs(offsetMs) ?? '0ms'
    }
    return `${Math.round(pct)}%`
  })
}

/** Project a collapsed idle gap into the active zoomed `[0..100%]` viewport of `range`. */
export function projectGapToRange(
  gap: ProjectedIdleGap,
  range: WaterfallRange,
): { readonly leftPct: number; readonly widthPct: number; readonly visible: boolean } {
  const span = Math.max(1, range.endPct - range.startPct)
  if (gap.collapsed || gap.displayWidthPct === 0) {
    const cutPct = gap.displayStartPct
    if (cutPct <= range.startPct || cutPct >= range.endPct) {
      return { leftPct: 0, widthPct: 0, visible: false }
    }
    const leftPct = Math.min(100, Math.max(0, ((cutPct - range.startPct) / span) * 100))
    return {
      leftPct: Number(leftPct.toFixed(2)),
      widthPct: 0,
      visible: true,
    }
  }
  if (gap.displayEndPct <= range.startPct || gap.displayStartPct >= range.endPct) {
    return { leftPct: 0, widthPct: 0, visible: false }
  }
  const clippedStart = Math.max(range.startPct, gap.displayStartPct)
  const clippedEnd = Math.min(range.endPct, gap.displayEndPct)
  const leftPct = Math.min(100, Math.max(0, ((clippedStart - range.startPct) / span) * 100))
  const widthPct = Math.min(100 - leftPct, Math.max(0, ((clippedEnd - clippedStart) / span) * 100))
  return {
    leftPct: Number(leftPct.toFixed(2)),
    widthPct: Number(widthPct.toFixed(2)),
    visible: widthPct > 0,
  }
}

/**
 * Remap a brushed zoom range across scale changes (e.g. expanding or collapsing a gap)
 * so the user's inspected timestamps stay anchored cleanly.
 */
export function remapRangeAcrossScales(
  range: WaterfallRange,
  fromScale: TraceTimelineScale,
  toScale: TraceTimelineScale,
): WaterfallRange {
  if (!isWaterfallRangeBrushed(range)) return FULL_WATERFALL_RANGE
  if (!fromScale.hasRealTiming || !toScale.hasRealTiming) return range
  const startMs = fromScale.pctToMs(range.startPct)
  const endMs = fromScale.pctToMs(range.endPct)
  return normalizeWaterfallRange(toScale.msToPct(startMs), toScale.msToPct(endMs))
}

/** Find a detected gap containing a given overview percentage (`0..100`), with tolerance for zero-width seams. */
export function findGapAtPct(
  gaps: readonly ProjectedIdleGap[],
  pct: number,
  tolerancePct = 0.8,
): ProjectedIdleGap | undefined {
  let bestCollapsed: ProjectedIdleGap | undefined
  let bestDist = Number.POSITIVE_INFINITY
  for (const gap of gaps) {
    if (gap.collapsed || gap.displayWidthPct === 0) {
      const dist = Math.abs(pct - gap.displayStartPct)
      if (dist <= tolerancePct && dist < bestDist) {
        bestDist = dist
        bestCollapsed = gap
      }
    }
  }
  if (bestCollapsed) return bestCollapsed
  return gaps.find(gap => gap.displayWidthPct > 0 && pct >= gap.displayStartPct && pct <= gap.displayEndPct)
}

/** Compute a comfortable zoom range framing a single turn without crossing into adjacent collapsed gaps. */
export function frameTurnRange(
  turn: OverviewTurnSummary,
  collapsedGaps: readonly ProjectedIdleGap[] = [],
): WaterfallRange {
  const prevGapEnd = collapsedGaps
    .filter(g => g.displayEndPct <= turn.startPct + 0.05)
    .reduce((max, g) => Math.max(max, g.displayEndPct), 0)
  const nextGapStart = collapsedGaps
    .filter(g => g.displayStartPct >= turn.endPct - 0.05)
    .reduce((min, g) => Math.min(min, g.displayStartPct), 100)

  const span = Math.max(0, turn.endPct - turn.startPct)
  if (span < 4) {
    const center = (turn.startPct + turn.endPct) / 2
    const half = 4
    const start = Math.max(prevGapEnd, Math.min(nextGapStart - half * 2, center - half))
    const clampedStart = Math.max(prevGapEnd, start)
    const clampedEnd = Math.min(nextGapStart, clampedStart + half * 2)
    return normalizeWaterfallRange(clampedStart, clampedEnd)
  }
  const pad = Math.min(3, Math.max(1, span * 0.12))
  const start = Math.max(prevGapEnd, turn.startPct - pad)
  const end = Math.min(nextGapStart, turn.endPct + pad)
  return normalizeWaterfallRange(start, end)
}

/** Find the slowest turn (by real duration when present, otherwise by tokens/steps) and frame its range. */
export function findSlowestTurn(
  turns: readonly OverviewTurnSummary[],
): OverviewTurnSummary | undefined {
  if (turns.length === 0) return undefined
  let best = turns[0]!
  for (let i = 1; i < turns.length; i += 1) {
    const candidate = turns[i]!
    const bestDur = best.durationMs ?? -1
    const candDur = candidate.durationMs ?? -1
    if (candDur > bestDur) {
      best = candidate
    } else if (candDur === bestDur && candidate.totalTokens > best.totalTokens) {
      best = candidate
    }
  }
  return best
}

/** Build a readable clipboard summary of the active overview time window. */
export function formatActiveRangeSummary(input: {
  readonly range: WaterfallRange
  readonly turns: readonly OverviewTurnSummary[]
  readonly filteredEntries: readonly WaterfallEntry[]
  readonly scale: TraceTimelineScale
  readonly itemsWord: string
  readonly useUtc?: boolean
}): string {
  const turnSpan = describeActiveRange(input.range, input.turns)
  const countText = `${input.filteredEntries.length} ${input.itemsWord}`
  if (input.scale.hasRealTiming && input.scale.minStartMs !== undefined) {
    const startMs = Math.round(input.scale.pctToMs(input.range.startPct))
    const endMs = Math.round(input.scale.pctToMs(input.range.endPct))
    const formatted = formatGapTimeRange(startMs, endMs, { useUtc: input.useUtc })
    return `${turnSpan} · ${formatted.rangeLabel} (${formatted.durationLabel}) · ${countText}`
  }
  const pctLabel = `${Math.round(input.range.startPct)}%–${Math.round(input.range.endPct)}%`
  return `${turnSpan} · ${pctLabel} · ${countText}`
}

/** Serialize entries inside the active zoomed window as a structured Trace JSON payload. */
export function buildRangeExportJson(input: {
  readonly sessionId?: string
  readonly range: WaterfallRange
  readonly turns: readonly OverviewTurnSummary[]
  readonly filteredEntries: readonly WaterfallEntry[]
  readonly scale: TraceTimelineScale
}): string {
  const startMs = input.scale.hasRealTiming ? Math.round(input.scale.pctToMs(input.range.startPct)) : undefined
  const endMs = input.scale.hasRealTiming ? Math.round(input.scale.pctToMs(input.range.endPct)) : undefined
  return JSON.stringify(
    {
      schema: 'cordisx.trace-range-export/v1',
      exportedAt: new Date().toISOString(),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      range: {
        startPct: input.range.startPct,
        endPct: input.range.endPct,
        label: describeActiveRange(input.range, input.turns),
        ...(startMs !== undefined ? { startIso: new Date(startMs).toISOString() } : {}),
        ...(endMs !== undefined ? { endIso: new Date(endMs).toISOString() } : {}),
      },
      collapsedGaps: input.scale.collapsedGaps.map(gap => ({
        id: gap.id,
        startIso: new Date(gap.startMs).toISOString(),
        endIso: new Date(gap.endMs).toISOString(),
        durationMs: gap.durationMs,
        rangeLabel: gap.rangeLabel,
      })),
      entryCount: input.filteredEntries.length,
      entries: input.filteredEntries.map(entry => ({
        id: entry.id,
        stepId: entry.stepId,
        turnId: entry.turnId,
        turnNumber: entry.turnNumber,
        category: entry.category,
        name: entry.name,
        sublabel: entry.sublabel,
        status: entry.status,
        ...(entry.exitCode !== undefined ? { exitCode: entry.exitCode } : {}),
        byteSize: entry.byteSize,
        estTokens: entry.estTokens,
        ...(entry.absStartMs !== undefined ? { startedAt: new Date(entry.absStartMs).toISOString() } : {}),
        ...(entry.absEndMs !== undefined ? { completedAt: new Date(entry.absEndMs).toISOString() } : {}),
        ...(entry.startOffsetMs !== undefined ? { startOffsetMs: entry.startOffsetMs } : {}),
        ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
      })),
    },
    null,
    2,
  )
}
