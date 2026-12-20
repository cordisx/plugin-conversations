import type { CordisXSessionProjection, CordisXTurnProjection } from 'cordisx/contracts'
import { resolveActivityProjection } from './history-activity.js'
import { extractMessageCopyBody } from './message-interactions.js'
import { indexedTurnEntryId, type SessionTimelineIndex, type TimelineTurnIndexEntry } from './timeline-index.js'
import { estimateTextTokens } from './trace-analytics.js'
import { readSessionTimelineIndex } from './trace-context-cache.js'
import { estimateTurnSingleCallInput } from './trace-context-sources.js'
import { readTimestampMs } from './trace-telemetry.js'
import { formatWallClockMs } from './trace-waterfall-gaps.js'

export type FullSessionSlot =
  | {
    readonly kind: 'summary'
    readonly entry: TimelineTurnIndexEntry
    readonly turnId: string
    readonly turnNumber: number
  }
  | {
    readonly kind: 'loaded'
    readonly entry?: TimelineTurnIndexEntry
    readonly turn: CordisXTurnProjection
    readonly turnNumber: number
    readonly sessionTurnIndex?: number
    readonly isTailWindow: boolean
  }

export type FullSessionTimelinePlan = {
  readonly isFullSession: boolean
  readonly totalTurns: number
  readonly loadedTurnCount: number
  readonly summaryTurnCount: number
  readonly hasIndexContextMetrics: boolean
  readonly slots: readonly FullSessionSlot[]
}

function parseEntryTimestampMs(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * Determine whether `timelineIndex` describes a longer session than `session.turns` and build
 * a globally numbered (`#1 .. #N`) ordered sequence of summary-only and loaded turn slots.
 * Returns `undefined` when no multi-turn index applies (single-window sessions keep exact legacy behavior).
 */
export function buildFullSessionTimelinePlan(input: {
  readonly session: CordisXSessionProjection | undefined
  readonly timelineIndexOverride?: SessionTimelineIndex
  readonly cachedTurns?: ReadonlyMap<string, CordisXTurnProjection>
}): FullSessionTimelinePlan | undefined {
  const { session, timelineIndexOverride, cachedTurns } = input
  const index = timelineIndexOverride ?? readSessionTimelineIndex(session)
  if (!index || index.turns.length === 0) return undefined

  const sessionTurns = session?.turns ?? []
  const totalIndexTurns = Math.max(index.totalTurns, index.turns.length)
  if (totalIndexTurns <= sessionTurns.length && index.turns.length <= sessionTurns.length) {
    return undefined
  }

  const sessionTurnById = new Map<string, { readonly turn: CordisXTurnProjection; readonly sessionTurnIndex: number }>()
  for (let i = 0; i < sessionTurns.length; i += 1) {
    const turn = sessionTurns[i]!
    if (turn.id) {
      sessionTurnById.set(turn.id, { turn, sessionTurnIndex: i })
    }
  }

  const slots: FullSessionSlot[] = []
  const consumedSessionIds = new Set<string>()
  let loadedTurnCount = 0
  let summaryTurnCount = 0
  let hasIndexContextMetrics = false
  let lastTurnNumber = 0

  for (const entry of index.turns) {
    if (
      entry.activeContextTokens !== undefined
      || entry.contextWindow !== undefined
      || entry.isCompaction === true
      || (entry.compactionCount !== undefined && entry.compactionCount > 0)
    ) {
      hasIndexContextMetrics = true
    }
    const turnNumber = Math.max(1, entry.index)
    lastTurnNumber = Math.max(lastTurnNumber, turnNumber)
    const entryTurnId = indexedTurnEntryId(entry)
    const inSession = entry.turnId ? sessionTurnById.get(entry.turnId) : undefined
    if (inSession) {
      consumedSessionIds.add(inSession.turn.id)
      loadedTurnCount += 1
      slots.push({
        kind: 'loaded',
        entry,
        turn: inSession.turn,
        turnNumber,
        sessionTurnIndex: inSession.sessionTurnIndex,
        isTailWindow: true,
      })
      continue
    }

    const inCache = entry.turnId ? cachedTurns?.get(entry.turnId) : undefined
    if (inCache) {
      loadedTurnCount += 1
      slots.push({
        kind: 'loaded',
        entry,
        turn: inCache,
        turnNumber,
        isTailWindow: false,
      })
      continue
    }

    summaryTurnCount += 1
    slots.push({
      kind: 'summary',
      entry,
      turnId: entryTurnId,
      turnNumber,
    })
  }

  // Append any brand-new live tail turns not yet present in `timelineIndex`.
  let liveNumber = Math.max(totalIndexTurns, lastTurnNumber)
  for (let i = 0; i < sessionTurns.length; i += 1) {
    const turn = sessionTurns[i]!
    if (turn.id && consumedSessionIds.has(turn.id)) continue
    liveNumber += 1
    loadedTurnCount += 1
    slots.push({
      kind: 'loaded',
      turn,
      turnNumber: liveNumber,
      sessionTurnIndex: i,
      isTailWindow: true,
    })
  }

  return {
    isFullSession: true,
    totalTurns: Math.max(totalIndexTurns, liveNumber),
    loadedTurnCount,
    summaryTurnCount,
    hasIndexContextMetrics,
    slots,
  }
}

export function resolveSummaryEntryTiming(entry: TimelineTurnIndexEntry): {
  readonly timestampMs?: number
  readonly timeLabel?: string
} {
  const timestampMs = parseEntryTimestampMs(entry.timestamp)
  if (timestampMs === undefined) return {}
  return { timestampMs, timeLabel: formatWallClockMs(timestampMs) }
}

/**
 * Estimate lightweight baseline overhead for an isolated on-demand historical turn fetched
 * outside the contiguous tail window so its item breakdown stays honest without leaking prior chunks.
 */
export function estimateIsolatedTurnPriorTokens(
  turn: CordisXTurnProjection,
  entry: TimelineTurnIndexEntry | undefined,
): number {
  const measured = entry?.activeContextTokens
  if (measured === undefined || measured <= 0) return 0
  let visibleTokens = 0
  for (const item of turn.items) {
    if (item.kind === 'user-message' || item.kind === 'assistant-message') {
      visibleTokens += estimateTextTokens(extractMessageCopyBody(item.text).body)
    } else {
      visibleTokens += estimateTextTokens((item.text ?? '').trim())
    }
  }
  const delta = measured - visibleTokens
  return delta >= 200 ? delta : 0
}

export type TurnCompactionAnalysis = {
  readonly inferredIndices: ReadonlySet<number>
  readonly singleCallInputByTurn: ReadonlyMap<number, number>
}

/**
 * Detect genuine context compactions from sharp per-call measured input drops when a backend
 * (such as raw-transcript tail readers) omits explicit `contextCompaction` items.
 */
export function analyzeTurnCompactions(
  session: CordisXSessionProjection | undefined,
  contextWindow: number | undefined,
): TurnCompactionAnalysis {
  const inferredIndices = new Set<number>()
  const singleCallInputByTurn = new Map<number, number>()
  if (!session || session.turns.length < 2) {
    return { inferredIndices, singleCallInputByTurn }
  }

  const explicitByTurn = new Set<number>()
  const completedMeasured: Array<{
    readonly index: number
    readonly rawInput: number
    readonly callCountEstimate: number
  }> = []

  for (let i = 0; i < session.turns.length; i += 1) {
    const turn = session.turns[i]!
    const hasExplicit = turn.items.some(
      item => resolveActivityProjection(item, turn.state, false).kind === 'compaction',
    )
    if (hasExplicit) explicitByTurn.add(i)
    const est = estimateTurnSingleCallInput(turn, contextWindow)
    if (!est) continue
    singleCallInputByTurn.set(i, est.singleCallInput)
    if (turn.state === 'in-progress') continue
    completedMeasured.push({
      index: i,
      rawInput: est.rawInput,
      callCountEstimate: est.callCountEstimate,
    })
  }

  const minPrevInput = contextWindow !== undefined ? Math.max(50_000, Math.round(contextWindow * 0.35)) : 60_000
  let prevMeasured: typeof completedMeasured[number] | undefined
  let lastCompactionTurn = -2

  for (let m = 0; m < completedMeasured.length; m += 1) {
    const curr = completedMeasured[m]!
    if (explicitByTurn.has(curr.index)) {
      lastCompactionTurn = curr.index
      prevMeasured = curr
      continue
    }

    const nextMeasured = completedMeasured[m + 1]
    if (
      prevMeasured !== undefined
      && prevMeasured.callCountEstimate === 1
      && curr.callCountEstimate === 1
      && prevMeasured.rawInput >= minPrevInput
      && curr.index - lastCompactionTurn > 1
      && curr.rawInput < prevMeasured.rawInput * 0.5
      && (prevMeasured.rawInput - curr.rawInput) >= 40_000
      && nextMeasured !== undefined
      && nextMeasured.rawInput < prevMeasured.rawInput * 0.65
    ) {
      inferredIndices.add(curr.index)
      lastCompactionTurn = curr.index
    }
    prevMeasured = curr
  }

  return { inferredIndices, singleCallInputByTurn }
}

export type ContextChartBar = {
  readonly key: string
  readonly startIdx: number
  readonly endIdx: number
  readonly heightPct: number
  readonly isCompaction: boolean
  readonly isPeak: boolean
  readonly isSummaryOnly: boolean
  readonly hasMetrics: boolean
  readonly isSelected: boolean
  readonly isPast: boolean
}

export function buildContextChartBars(input: {
  readonly points: readonly {
    readonly id: string
    readonly index: number
    readonly activeTokens: number
    readonly isCompaction: boolean
    readonly isPeak: boolean
    readonly isSummaryOnly?: boolean
    readonly hasTokenEstimate?: boolean
  }[]
  readonly maxBars: number
  readonly chartScaleMax: number
  readonly clampedIndex: number
}): readonly ContextChartBar[] {
  const { points, maxBars, chartScaleMax, clampedIndex } = input
  const pointCount = points.length
  if (pointCount === 0) return []
  const denom = Math.max(1, chartScaleMax)
  if (pointCount <= maxBars) {
    return points.map(pt => ({
      key: pt.id,
      startIdx: pt.index,
      endIdx: pt.index,
      heightPct: Math.max(5, Math.min(100, Math.round((pt.activeTokens / denom) * 100))),
      isCompaction: pt.isCompaction,
      isPeak: pt.isPeak,
      isSummaryOnly: pt.isSummaryOnly === true,
      hasMetrics: pt.hasTokenEstimate !== false,
      isSelected: pt.index === clampedIndex,
      isPast: pt.index <= clampedIndex,
    }))
  }
  const stride = pointCount / maxBars
  const bars: ContextChartBar[] = []
  for (let i = 0; i < maxBars; i += 1) {
    const startIdx = Math.floor(i * stride)
    const endIdx = Math.min(pointCount - 1, Math.max(startIdx, Math.floor((i + 1) * stride) - 1))
    let peakTok = 0
    let isCompaction = false
    let isPeak = false
    let allSummary = true
    let anyMetrics = false
    for (let idx = startIdx; idx <= endIdx; idx += 1) {
      const pt = points[idx]!
      if (pt.activeTokens > peakTok) peakTok = pt.activeTokens
      if (pt.isCompaction) isCompaction = true
      if (pt.isPeak) isPeak = true
      if (!pt.isSummaryOnly) allSummary = false
      if (pt.hasTokenEstimate !== false) anyMetrics = true
    }
    bars.push({
      key: `bar:${startIdx}:${endIdx}`,
      startIdx,
      endIdx,
      heightPct: Math.max(5, Math.min(100, Math.round((peakTok / denom) * 100))),
      isCompaction,
      isPeak,
      isSummaryOnly: allSummary,
      hasMetrics: anyMetrics,
      isSelected: clampedIndex >= startIdx && clampedIndex <= endIdx,
      isPast: endIdx <= clampedIndex,
    })
  }
  return bars
}

export function resolveTurnStartTimestampMs(
  turn: CordisXTurnProjection,
  entry?: TimelineTurnIndexEntry,
): number | undefined {
  return readTimestampMs(turn, ['startedAt', 'createdAt', 'timestamp'])
    ?? parseEntryTimestampMs(entry?.timestamp)
}

export function buildSummaryTimelinePoint(input: {
  readonly index: number
  readonly turnId: string
  readonly turnNumber: number
  readonly entry: TimelineTurnIndexEntry
  readonly contextWindow: number | undefined
  readonly compactionLabel: string
  readonly userLabel: string
  readonly carriedTokens: number
  readonly seenMetrics: boolean
  readonly prevSummaryTokensForDelta: number | undefined
  readonly compactionCount: number
  readonly emptyCategoryTotals: () => Readonly<
    Record<'system' | 'user' | 'assistant' | 'tool' | 'reasoning' | 'compaction', number>
  >
}) {
  const { entry } = input
  const timing = resolveSummaryEntryTiming(entry)
  const hasDirectTokens = entry.activeContextTokens !== undefined
  const nextCarried = hasDirectTokens ? entry.activeContextTokens! : input.carriedTokens
  const nextSeen = input.seenMetrics || hasDirectTokens
  const activeTokens = hasDirectTokens ? entry.activeContextTokens! : (nextSeen ? nextCarried : 0)
  const deltaTokens = nextSeen && input.prevSummaryTokensForDelta !== undefined
    ? activeTokens - input.prevSummaryTokensForDelta
    : 0
  const isCompaction = entry.isCompaction === true
  const preCompactionTokens = isCompaction && input.prevSummaryTokensForDelta !== undefined
    ? input.prevSummaryTokensForDelta
    : undefined
  const nextCompactionCount = isCompaction
    ? input.compactionCount + (entry.compactionCount ?? 1)
    : input.compactionCount
  const effectiveWindow = entry.contextWindow ?? input.contextWindow
  const utilizationRatio = nextSeen && effectiveWindow !== undefined && effectiveWindow > 0
    ? Math.min(1, Math.max(0, activeTokens / effectiveWindow))
    : undefined
  const titleBase = isCompaction ? input.compactionLabel : (entry.preview || input.userLabel)
  return {
    timing,
    nextCarried,
    nextSeen,
    activeTokens,
    isCompaction,
    nextCompactionCount,
    point: {
      index: input.index,
      id: `pt:summary:${input.turnId}`,
      turnId: input.turnId,
      turnNumber: input.turnNumber,
      label: `#${input.turnNumber} · ${titleBase}`,
      shortLabel: `#${input.turnNumber}`,
      category: (isCompaction ? 'compaction' : 'user') as 'compaction' | 'user',
      ...(timing.timestampMs !== undefined ? { timestampMs: timing.timestampMs } : {}),
      ...(timing.timeLabel ? { timeLabel: timing.timeLabel } : {}),
      activeTokens,
      ...(effectiveWindow !== undefined ? { contextWindow: effectiveWindow } : {}),
      ...(utilizationRatio !== undefined ? { utilizationRatio } : {}),
      activeItemCount: 0,
      deltaTokens,
      isCompaction,
      ...(isCompaction ? { compactionSource: 'explicit' as const, compactionIndex: nextCompactionCount } : {}),
      ...(preCompactionTokens !== undefined ? { preCompactionTokens } : {}),
      isTurnEnd: true,
      isPeak: false,
      isSummaryOnly: true,
      hasTokenEstimate: nextSeen,
      ...(entry.preview ? { preview: entry.preview } : {}),
      categoryTotals: input.emptyCategoryTotals(),
    },
  }
}

export type ContextChartBarSpan = {
  readonly startIdx: number
  readonly endIdx: number
}

/** Find the visual bar index in `chartBars` that contains `pointIdx`. */
export function resolveChartBarIndexForPoint(
  pointIdx: number,
  chartBars: readonly ContextChartBarSpan[],
): number {
  if (chartBars.length === 0) return -1
  const exact = chartBars.findIndex(bar => pointIdx >= bar.startIdx && pointIdx <= bar.endIdx)
  if (exact >= 0) return exact
  if (pointIdx <= chartBars[0]!.startIdx) return 0
  return chartBars.length - 1
}

/**
 * Resolve the exact horizontal visual center (`0..100%`) of the chart bar representing `pointIdx`
 * so the playhead, compaction markers, and hover crosshair align strictly to the bar center.
 */
export function resolvePointBarCenterPct(
  pointIdx: number,
  chartBars: readonly ContextChartBarSpan[],
): number {
  if (chartBars.length === 0) return 50
  const barIdx = resolveChartBarIndexForPoint(pointIdx, chartBars)
  const resolvedIdx = barIdx >= 0 ? barIdx : 0
  return ((resolvedIdx + 0.5) / chartBars.length) * 100
}

/** Find the best scrubber point index (peak active tokens within that turn) for a given `turnId`. */
export function findContextPointForTurn(
  timeline: {
    readonly peakPointIndex: number
    readonly points: readonly {
      readonly index: number
      readonly turnId: string
      readonly activeTokens: number
    }[]
  },
  turnId: string | undefined,
): number {
  if (!turnId || timeline.points.length === 0) return timeline.peakPointIndex
  let bestIdx = -1
  let bestTokens = -1
  for (const pt of timeline.points) {
    if (pt.turnId === turnId && pt.activeTokens >= bestTokens) {
      bestTokens = pt.activeTokens
      bestIdx = pt.index
    }
  }
  return bestIdx >= 0 ? bestIdx : timeline.peakPointIndex
}

/** Filter and sort active loaded context chunks at the scrubbed snapshot. */
export function filterAndSortContextItems<
  T extends {
    readonly orderIndex: number
    readonly turnNumber: number
    readonly category: string
    readonly sourceLabel: string
    readonly originDetail?: string
    readonly toolName?: string
    readonly tokens: number
    readonly byteSize: number
    readonly preview: string
    readonly fullText: string
    readonly subSources?: readonly {
      readonly label: string
      readonly detail?: string
      readonly itemNames?: readonly string[]
    }[]
  },
>(
  items: readonly T[],
  options: {
    readonly category: string
    readonly query?: string
    readonly sortBy: 'tokens-desc' | 'order-asc' | 'order-desc'
  },
): readonly T[] {
  const needle = options.query?.trim().toLowerCase() ?? ''
  const filtered = items.filter(item => {
    if (options.category !== 'all' && item.category !== options.category) return false
    if (!needle) return true
    const subText = item.subSources
      ? item.subSources.map(s => `${s.label} ${s.detail ?? ''} ${(s.itemNames ?? []).join(' ')}`).join(' ')
      : ''
    const haystack = [
      item.sourceLabel,
      item.originDetail ?? '',
      item.toolName ?? '',
      item.preview,
      item.fullText,
      subText,
      `#${item.turnNumber}`,
    ].join(' ').toLowerCase()
    return haystack.includes(needle)
  })

  const copy = [...filtered]
  if (options.sortBy === 'order-asc') {
    copy.sort((a, b) => a.orderIndex - b.orderIndex)
  } else if (options.sortBy === 'order-desc') {
    copy.sort((a, b) => b.orderIndex - a.orderIndex)
  } else {
    copy.sort((a, b) => b.tokens - a.tokens || b.byteSize - a.byteSize || a.orderIndex - b.orderIndex)
  }
  return copy
}
