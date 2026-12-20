import type { CordisXSessionProjection, CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import { parseCodexStructuredUserMessage } from './codex-structured-comments.js'
import { resolveActivityProjection } from './history-activity.js'
import { parseUserAttachmentSummary } from './history-activity.js'
import { extractMessageCopyBody } from './message-interactions.js'
import type { SessionTimelineIndex } from './timeline-index.js'
import {
  cleanSingleLinePreview,
  estimateTextTokens,
  formatDurationMs,
  type SessionTraceAnalytics,
} from './trace-analytics.js'
import {
  analyzeTurnCompactions,
  buildFullSessionTimelinePlan,
  buildSummaryTimelinePoint,
  type ContextChartBarSpan,
  estimateIsolatedTurnPriorTokens,
  filterAndSortContextItems,
  findContextPointForTurn,
  resolveChartBarIndexForPoint,
  resolvePointBarCenterPct,
  resolveTurnStartTimestampMs,
} from './trace-context-full-timeline.js'
import {
  buildBaselineContextChunks,
  buildToolIoBreakdown,
  type ContextOverheadBreakdown,
  type ContextSourceBreakdownItem,
  type ContextSourceLabels,
  type ContextSubSourceKind,
  type ContextTokenAttribution,
  type ContextToolIoSplit,
  type CordisXContextSourceCategory,
  type CordisXContextSourceItem,
  extractToolOriginDetail,
  inferSystemOverheadInfo,
  isPureUnloadedHistoryChunk,
  readSessionContextSources,
  readSessionPaginationSignals,
} from './trace-context-sources.js'
import { enrichCompactionChunk } from './trace-context-compaction.js'
import {
  readNormalizedUsage,
  readStepUsageFields,
  readTimestampMs,
  resolveUsageTotal,
  type StepUsageFields,
  utf8ByteLength,
} from './trace-telemetry.js'
import { formatWallClockMs } from './trace-waterfall-gaps.js'

export {
  type ContextChartBarSpan,
  type ContextOverheadBreakdown,
  type ContextSourceBreakdownItem,
  type ContextSourceLabels,
  type ContextSubSourceKind,
  type ContextTokenAttribution,
  type ContextToolIoSplit,
  type CordisXContextSourceCategory,
  type CordisXContextSourceItem,
  filterAndSortContextItems,
  findContextPointForTurn,
  isPureUnloadedHistoryChunk,
  readSessionContextSources,
  resolveChartBarIndexForPoint,
  resolvePointBarCenterPct,
}

export type ContextChunkCategory =
  | 'system'
  | 'user'
  | 'assistant'
  | 'tool'
  | 'reasoning'
  | 'compaction'

export type ContextSortMode = 'tokens-desc' | 'order-asc' | 'order-desc'

export type ContextChunkItem = {
  readonly id: string
  readonly orderIndex: number
  readonly stepId?: string
  readonly turnId?: string
  readonly turnNumber: number
  readonly category: ContextChunkCategory
  readonly sourceLabel: string
  readonly originDetail?: string
  readonly toolName?: string
  readonly tokens: number
  readonly byteSize: number
  readonly sharePct: number
  readonly timestampMs?: number
  readonly preview: string
  readonly fullText: string
  readonly isMeasuredOverhead?: boolean
  readonly tokenAttribution?: ContextTokenAttribution
  readonly overheadBreakdown?: ContextOverheadBreakdown
  readonly subSources?: readonly ContextSourceBreakdownItem[]
  readonly toolIoSplit?: ContextToolIoSplit
}

export type ContextCategorySummary = {
  readonly category: ContextChunkCategory
  readonly tokens: number
  readonly sharePct: number
  readonly count: number
}

export type ContextTimelinePoint = {
  readonly index: number
  readonly id: string
  readonly turnId: string
  readonly turnNumber: number
  readonly stepId?: string
  readonly label: string
  readonly shortLabel: string
  readonly category: ContextChunkCategory
  readonly timestampMs?: number
  readonly timeLabel?: string
  readonly activeTokens: number
  readonly cumulativeTurnTokens?: number
  readonly measuredStepInputTokens?: number
  readonly measuredStepCachedTokens?: number
  readonly measuredStepOutputTokens?: number
  readonly contextWindow?: number
  readonly utilizationRatio?: number
  readonly activeItemCount: number
  readonly deltaTokens: number
  readonly isCompaction: boolean
  readonly compactionSource?: 'explicit' | 'usage-drop'
  readonly compactionIndex?: number
  readonly preCompactionTokens?: number
  readonly isTurnEnd: boolean
  readonly isPeak: boolean
  readonly isSummaryOnly?: boolean
  readonly hasTokenEstimate?: boolean
  readonly preview?: string
  readonly categoryTotals: Readonly<Record<ContextChunkCategory, number>>
}

export type ContextSnapshot = {
  readonly point: ContextTimelinePoint
  readonly activeTokens: number
  readonly visibleContentTokens: number
  readonly systemOverheadTokens: number
  readonly contextWindow?: number
  readonly utilizationRatio?: number
  readonly tokenSource: 'measured' | 'estimated' | 'mixed'
  readonly compactionCountUpToPoint: number
  readonly lastCompactionTurnNumber?: number
  readonly isSummaryOnly?: boolean
  readonly hasTokenEstimate?: boolean
  readonly categoryBreakdown: readonly ContextCategorySummary[]
  readonly items: readonly ContextChunkItem[]
}

export type TraceContextTimelineData = {
  readonly points: readonly ContextTimelinePoint[]
  readonly peakPointIndex: number
  readonly peakTurnId?: string
  readonly peakTurnNumber: number
  readonly peakActiveTokens: number
  readonly contextWindow?: number
  readonly compactionPointIndices: readonly number[]
  readonly tokenSource: 'measured' | 'estimated' | 'mixed'
  readonly hasRealTiming: boolean
  readonly isFullSession?: boolean
  readonly totalTurns?: number
  readonly loadedTurnCount?: number
  readonly summaryTurnCount?: number
  readonly snapshotAt: (pointIndex: number) => ContextSnapshot
}

export type TraceContextTimelineOptions = {
  readonly timelineIndex?: SessionTimelineIndex
  readonly cachedTurns?: ReadonlyMap<string, CordisXTurnProjection>
}

export type ContextTimelineLabels = ContextSourceLabels & {
  readonly systemOverhead?: string
  readonly systemOverheadDetail?: string
  readonly userMessage?: string
  readonly assistantMessage?: string
  readonly reasoning?: string
  readonly compaction?: string
  readonly toolPrefix?: string
  readonly attachments?: string
}

export const CONTEXT_CATEGORIES: readonly ContextChunkCategory[] = [
  'system',
  'user',
  'assistant',
  'tool',
  'reasoning',
  'compaction',
]

function emptyCategoryTotals(): Record<ContextChunkCategory, number> {
  return {
    system: 0,
    user: 0,
    assistant: 0,
    tool: 0,
    reasoning: 0,
    compaction: 0,
  }
}

function extractUserOriginDetail(
  item: CordisXTaskContentItem,
  body: string,
  attachmentsLabel: string,
): string | undefined {
  const parts: string[] = []
  const structured = parseCodexStructuredUserMessage(body)
  if (structured) {
    const files = new Set<string>(structured.mentionedFiles)
    for (const c of structured.comments) {
      if (c.targetPath) files.add(c.targetPath)
    }
    if (files.size > 0) {
      const list = Array.from(files).slice(0, 2).join(', ')
      parts.push(files.size > 2 ? `${list} +${files.size - 2}` : list)
    }
  }
  const att = parseUserAttachmentSummary(item)
  if (att && att.images > 0) {
    parts.push(`${attachmentsLabel} ×${att.images}`)
  }
  return parts.length > 0 ? parts.join(' · ') : undefined
}

type StoredChunk = Omit<ContextChunkItem, 'sharePct'>

type TimelineEventRecord = {
  readonly point: ContextTimelinePoint
  readonly activeChunks: readonly StoredChunk[]
  readonly compactionCountUpToPoint: number
  readonly lastCompactionTurnNumber?: number
  readonly isSummaryOnly?: boolean
  readonly hasTokenEstimate?: boolean
}

function buildCategoryBreakdown(
  chunks: readonly StoredChunk[],
  activeTokens: number,
): readonly ContextCategorySummary[] {
  const totals = emptyCategoryTotals()
  const counts: Record<ContextChunkCategory, number> = {
    system: 0,
    user: 0,
    assistant: 0,
    tool: 0,
    reasoning: 0,
    compaction: 0,
  }
  for (const chunk of chunks) {
    totals[chunk.category] += chunk.tokens
    counts[chunk.category] += 1
  }
  const denom = Math.max(1, activeTokens)
  return CONTEXT_CATEGORIES
    .filter(category => totals[category] > 0 || counts[category] > 0)
    .map(category => ({
      category,
      tokens: totals[category],
      sharePct: Number(((totals[category] / denom) * 100).toFixed(1)),
      count: counts[category],
    }))
}

/**
 * Build a scrubbable chronological timeline of loaded context chunks across the entire session.
 * Handles compaction resets (evicting prior conversation items while keeping system overhead),
 * source/origin attribution, and peak context detection.
 */
export function buildTraceContextTimeline(
  session: CordisXSessionProjection | undefined,
  analytics: SessionTraceAnalytics,
  labels?: ContextTimelineLabels,
  options?: TraceContextTimelineOptions,
): TraceContextTimelineData {
  const systemLabel = labels?.systemOverhead ?? 'System prompt & tool definitions'
  const systemDetail = labels?.systemOverheadDetail ?? 'Derived from measured input tokens minus visible content'
  const userLabel = labels?.userMessage ?? 'User message'
  const assistantLabel = labels?.assistantMessage ?? 'Assistant reply'
  const reasoningLabel = labels?.reasoning ?? 'Reasoning'
  const compactionLabel = labels?.compaction ?? 'Compaction'
  const toolPrefix = labels?.toolPrefix ?? 'Tool'
  const attachmentsLabel = labels?.attachments ?? 'Attachments'

  const contextWindow = analytics.tokens.contextWindow
  const sessionSources = readSessionContextSources(session)
  const sessionCompactedSources = sessionSources.filter(s => s.category === 'compacted-history')
  const paginationSignals = readSessionPaginationSignals(session)
  const hasPriorHistorySignals = paginationSignals.hasUnloadedHistory
    || sessionCompactedSources.length > 0
  const overheadInfo = inferSystemOverheadInfo(session, contextWindow, hasPriorHistorySignals)
  const baseline = buildBaselineContextChunks({
    session,
    measuredOverheadTokens: overheadInfo.tokens,
    ...(overheadInfo.breakdown ? { baseBreakdown: overheadInfo.breakdown } : {}),
    systemLabel,
    systemDetail,
    ...(labels ? { labels } : {}),
  })
  const compactionAnalysis = analyzeTurnCompactions(session, contextWindow)
  const tokenSource = analytics.tokens.source

  const baselineChunks: readonly StoredChunk[] = baseline.chunks.map((draft, idx) => ({
    ...draft,
    orderIndex: idx,
  }))
  let activeChunks: StoredChunk[] = baselineChunks.slice()
  let orderCounter = baselineChunks.length

  const events: TimelineEventRecord[] = []
  const compactionPointIndices: number[] = []
  let compactionCount = 0
  let lastCompactionTurnNumber: number | undefined
  let prevActiveTokens = baseline.baselineTokens
  let firstTimestampMs: number | undefined

  const fullPlan = buildFullSessionTimelinePlan({
    session,
    ...(options?.timelineIndex ? { timelineIndexOverride: options.timelineIndex } : {}),
    ...(options?.cachedTurns ? { cachedTurns: options.cachedTurns } : {}),
  })
  let carriedSummaryTokens = 0
  let seenSummaryMetrics = false
  let prevSummaryTokensForDelta: number | undefined
  let activeTailBaselineInitialized = !fullPlan

  const pushEvent = (input: {
    readonly id: string
    readonly turnId: string
    readonly turnNumber: number
    readonly stepId?: string
    readonly label: string
    readonly category: ContextChunkCategory
    readonly timestampMs?: number
    readonly cumulativeTurnTokens?: number
    readonly stepUsage?: StepUsageFields
    readonly isCompaction: boolean
    readonly compactionSource?: 'explicit' | 'usage-drop'
    readonly compactionIndex?: number
    readonly preCompactionTokens?: number
    readonly isTurnEnd: boolean
  }) => {
    if (input.timestampMs !== undefined && firstTimestampMs === undefined) {
      firstTimestampMs = input.timestampMs
    }
    const totals = emptyCategoryTotals()
    let activeTokens = 0
    for (const chunk of activeChunks) {
      totals[chunk.category] += chunk.tokens
      activeTokens += chunk.tokens
    }
    const deltaTokens = activeTokens - prevActiveTokens
    prevActiveTokens = activeTokens
    const utilizationRatio = contextWindow !== undefined && contextWindow > 0
      ? Math.min(1, Math.max(0, activeTokens / contextWindow))
      : undefined
    const index = events.length
    if (input.isCompaction) compactionPointIndices.push(index)

    const timeLabel = input.timestampMs !== undefined
      ? formatWallClockMs(input.timestampMs)
      : undefined

    const point: ContextTimelinePoint = {
      index,
      id: input.id,
      turnId: input.turnId,
      turnNumber: input.turnNumber,
      ...(input.stepId ? { stepId: input.stepId } : {}),
      label: input.label,
      shortLabel: `#${input.turnNumber}`,
      category: input.category,
      ...(input.timestampMs !== undefined ? { timestampMs: input.timestampMs } : {}),
      ...(timeLabel ? { timeLabel } : {}),
      activeTokens,
      ...(input.cumulativeTurnTokens !== undefined && input.cumulativeTurnTokens > activeTokens
        ? { cumulativeTurnTokens: input.cumulativeTurnTokens }
        : {}),
      ...(input.stepUsage?.measuredStepInputTokens !== undefined
        ? { measuredStepInputTokens: input.stepUsage.measuredStepInputTokens }
        : {}),
      ...(input.stepUsage?.measuredStepCachedTokens !== undefined
        ? { measuredStepCachedTokens: input.stepUsage.measuredStepCachedTokens }
        : {}),
      ...(input.stepUsage?.measuredStepOutputTokens !== undefined
        ? { measuredStepOutputTokens: input.stepUsage.measuredStepOutputTokens }
        : {}),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(utilizationRatio !== undefined ? { utilizationRatio } : {}),
      activeItemCount: activeChunks.length,
      deltaTokens,
      isCompaction: input.isCompaction,
      ...(input.compactionSource ? { compactionSource: input.compactionSource } : {}),
      ...(input.compactionIndex !== undefined ? { compactionIndex: input.compactionIndex } : {}),
      ...(input.preCompactionTokens !== undefined ? { preCompactionTokens: input.preCompactionTokens } : {}),
      isTurnEnd: input.isTurnEnd,
      isPeak: false,
      categoryTotals: totals,
    }

    events.push({
      point,
      activeChunks: activeChunks.slice(),
      compactionCountUpToPoint: compactionCount,
      ...(lastCompactionTurnNumber !== undefined ? { lastCompactionTurnNumber } : {}),
    })
  }

  const pushSummaryEvent = (input: {
    readonly turnId: string
    readonly turnNumber: number
    readonly entry: NonNullable<typeof fullPlan>['slots'][number] & { readonly kind: 'summary' }
  }) => {
    const built = buildSummaryTimelinePoint({
      index: events.length,
      turnId: input.turnId,
      turnNumber: input.turnNumber,
      entry: input.entry.entry,
      contextWindow,
      compactionLabel,
      userLabel,
      carriedTokens: carriedSummaryTokens,
      seenMetrics: seenSummaryMetrics,
      prevSummaryTokensForDelta,
      compactionCount,
      emptyCategoryTotals,
    })
    if (built.timing.timestampMs !== undefined && firstTimestampMs === undefined) {
      firstTimestampMs = built.timing.timestampMs
    }
    carriedSummaryTokens = built.nextCarried
    seenSummaryMetrics = built.nextSeen
    if (built.nextSeen) {
      prevSummaryTokensForDelta = built.activeTokens
      prevActiveTokens = built.activeTokens
    }
    if (built.isCompaction) {
      compactionPointIndices.push(built.point.index)
      compactionCount = built.nextCompactionCount
      lastCompactionTurnNumber = input.turnNumber
    }
    events.push({
      point: built.point,
      activeChunks: [],
      compactionCountUpToPoint: compactionCount,
      ...(lastCompactionTurnNumber !== undefined ? { lastCompactionTurnNumber } : {}),
      isSummaryOnly: true,
      hasTokenEstimate: built.nextSeen,
    })
  }

  const processLoadedTurn = (
    turn: CordisXTurnProjection,
    turnNumber: number,
    tIndex: number | undefined,
    indexEntry?: { readonly timestamp?: string; readonly activeContextTokens?: number },
  ) => {
    const turnStartMs = resolveTurnStartTimestampMs(
      turn,
      indexEntry as Parameters<typeof resolveTurnStartTimestampMs>[1],
    )
    const turnEndMs = readTimestampMs(turn, ['completedAt', 'finishedAt', 'updatedAt'])
    const turnUsage = readNormalizedUsage(turn)
    const cumulativeTurnTokens = turnUsage ? resolveUsageTotal(turnUsage) : undefined
    const lastActivityIndex = turn.items.findLastIndex(
      i => i.kind !== 'user-message' && i.kind !== 'assistant-message',
    )

    const applyCompactionReset = (
      evictId: string,
      turnId: string,
      compTurnNumber: number,
      stepId: string | undefined,
      fallbackSummaryTokens: number,
      rawCompactionText: string,
      itemTs: number | undefined,
      source: 'explicit' | 'usage-drop',
      isTurnEnd: boolean,
      stepUsage?: StepUsageFields,
    ) => {
      const preCompactionTokens = activeChunks.reduce((sum, c) => sum + c.tokens, 0)
      const chunkId = `ctx:${turnId}:${evictId}`
      // Compaction evicts prior conversation history while retaining system prompt/tools.
      activeChunks = activeChunks.filter(chunk => chunk.category === 'system')
      // When a paginated tail started mid-session with inflated pre-window overhead, tighten
      // retained system overhead to the measured post-compaction input when smaller.
      const postSingleCall = tIndex !== undefined ? compactionAnalysis.singleCallInputByTurn.get(tIndex) : undefined
      const enriched = enrichCompactionChunk({
        chunkId,
        rawText: rawCompactionText,
        sessionCompactedSources,
        preCompactionTokens,
        ...(postSingleCall !== undefined ? { postCompactionTokens: postSingleCall } : {}),
        fallbackTokens: fallbackSummaryTokens,
        fallbackLabel: compactionLabel,
        ...(labels ? { labels } : {}),
      })
      const summaryTokens = enriched.tokens
      if (postSingleCall !== undefined && postSingleCall > 0) {
        const sysIdx = activeChunks.findIndex(c => c.isMeasuredOverhead && c.tokenAttribution !== 'parsed')
        if (sysIdx >= 0 && activeChunks[sysIdx]!.tokens > postSingleCall) {
          const tightened = Math.max(0, postSingleCall - summaryTokens)
          const prevSys = activeChunks[sysIdx]!
          const tightenedSubs = prevSys.subSources && prevSys.subSources.length === 1
              && prevSys.subSources[0]!.source === 'inferred'
            ? [{
              ...prevSys.subSources[0]!,
              tokens: tightened,
              byteSize: Math.round(tightened * 3.8),
              sharePct: 100,
            }]
            : prevSys.subSources
          activeChunks[sysIdx] = {
            ...prevSys,
            tokens: tightened,
            byteSize: Math.round(tightened * 3.8),
            ...(tightenedSubs ? { subSources: tightenedSubs } : {}),
            ...(prevSys.overheadBreakdown
              ? {
                overheadBreakdown: {
                  ...prevSys.overheadBreakdown,
                  measuredInputTokens: postSingleCall,
                  derivedOverheadTokens: tightened,
                },
              }
              : {}),
          }
        }
      }
      compactionCount += 1
      lastCompactionTurnNumber = compTurnNumber
      const originDetail = enriched.originDetail
        ?? (source === 'usage-drop'
          ? `${preCompactionTokens} → ${postSingleCall ?? summaryTokens} tok`
          : undefined)
      activeChunks.push({
        id: chunkId,
        orderIndex: orderCounter,
        ...(stepId ? { stepId } : {}),
        turnId,
        turnNumber: compTurnNumber,
        category: 'compaction',
        sourceLabel: `#${compTurnNumber} · ${compactionLabel}`,
        ...(originDetail ? { originDetail } : {}),
        tokens: summaryTokens,
        byteSize: enriched.byteSize,
        ...(itemTs !== undefined ? { timestampMs: itemTs } : {}),
        preview: enriched.preview,
        fullText: enriched.fullText,
        tokenAttribution: enriched.tokenAttribution,
        ...(enriched.subSources.length > 0 ? { subSources: enriched.subSources } : {}),
      })
      orderCounter += 1

      pushEvent({
        id: `pt:${turnId}:${evictId}`,
        turnId,
        turnNumber: compTurnNumber,
        ...(stepId ? { stepId } : {}),
        label: `#${compTurnNumber} · ${compactionLabel}`,
        category: 'compaction',
        ...(itemTs !== undefined ? { timestampMs: itemTs } : {}),
        ...(cumulativeTurnTokens !== undefined ? { cumulativeTurnTokens } : {}),
        ...(stepUsage ? { stepUsage } : {}),
        isCompaction: true,
        compactionSource: source,
        compactionIndex: compactionCount,
        preCompactionTokens,
        isTurnEnd,
      })
    }

    if (tIndex !== undefined && compactionAnalysis.inferredIndices.has(tIndex)) {
      const postSingleCall = compactionAnalysis.singleCallInputByTurn.get(tIndex)
      const estSummary = postSingleCall !== undefined
        ? Math.min(4_096, Math.max(512, Math.round(postSingleCall * 0.08)))
        : 512
      const note = `${compactionLabel} (#${turnNumber})`
      applyCompactionReset(
        'inferred-compaction',
        turn.id,
        turnNumber,
        undefined,
        estSummary,
        note,
        turnStartMs,
        'usage-drop',
        turn.items.length === 0,
      )
    }

    for (let itemIndex = 0; itemIndex < turn.items.length; itemIndex += 1) {
      const item = turn.items[itemIndex]!
      const stepUsage = readStepUsageFields(item)
      const isLastItem = itemIndex === turn.items.length - 1
      const itemTs = readTimestampMs(item, ['completedAt', 'finishedAt', 'startedAt', 'createdAt', 'timestamp'])
        ?? (isLastItem ? turnEndMs : turnStartMs)
        ?? turnStartMs

      if (item.kind === 'user-message' || item.kind === 'assistant-message') {
        const isUser = item.kind === 'user-message'
        const { body } = extractMessageCopyBody(item.text)
        const structured = isUser ? parseCodexStructuredUserMessage(body) : undefined
        const cleanBody = structured ? (structured.requestText || structured.comments[0]?.text || body) : body
        const tokens = estimateTextTokens(body)
        const byteSize = utf8ByteLength(body)
        const category: ContextChunkCategory = isUser ? 'user' : 'assistant'
        const labelBase = isUser ? userLabel : assistantLabel
        const originDetail = isUser ? extractUserOriginDetail(item, body, attachmentsLabel) : undefined
        const preview = cleanSingleLinePreview(cleanBody, 110)

        activeChunks.push({
          id: `ctx:${turn.id}:${item.id}`,
          orderIndex: orderCounter,
          stepId: item.id,
          turnId: turn.id,
          turnNumber,
          category,
          sourceLabel: `#${turnNumber} · ${labelBase}`,
          ...(originDetail ? { originDetail } : {}),
          tokens,
          byteSize,
          ...(itemTs !== undefined ? { timestampMs: itemTs } : {}),
          preview,
          fullText: body,
        })
        orderCounter += 1

        pushEvent({
          id: `pt:${turn.id}:${item.id}`,
          turnId: turn.id,
          turnNumber,
          stepId: item.id,
          label: `#${turnNumber} · ${labelBase}`,
          category,
          ...(itemTs !== undefined ? { timestampMs: itemTs } : {}),
          ...(cumulativeTurnTokens !== undefined ? { cumulativeTurnTokens } : {}),
          stepUsage,
          isCompaction: false,
          isTurnEnd: isLastItem,
        })
        continue
      }

      const projection = resolveActivityProjection(
        item,
        turn.state,
        turn.state === 'in-progress' && itemIndex === lastActivityIndex,
      )
      const rawText = (item.text ?? '').trim()
      const tokens = estimateTextTokens(rawText)
      const byteSize = utf8ByteLength(rawText)
      const preview = cleanSingleLinePreview(rawText, 110)

      if (projection.kind === 'compaction') {
        const summaryTokens = tokens > 0 ? tokens : 512
        applyCompactionReset(
          item.id,
          turn.id,
          turnNumber,
          item.id,
          summaryTokens,
          rawText,
          itemTs,
          'explicit',
          isLastItem,
          stepUsage,
        )
        continue
      }

      if (projection.kind === 'reasoning') {
        activeChunks.push({
          id: `ctx:${turn.id}:${item.id}`,
          orderIndex: orderCounter,
          stepId: item.id,
          turnId: turn.id,
          turnNumber,
          category: 'reasoning',
          sourceLabel: `#${turnNumber} · ${reasoningLabel}`,
          tokens,
          byteSize,
          ...(itemTs !== undefined ? { timestampMs: itemTs } : {}),
          preview: preview || reasoningLabel,
          fullText: rawText,
        })
        orderCounter += 1

        pushEvent({
          id: `pt:${turn.id}:${item.id}`,
          turnId: turn.id,
          turnNumber,
          stepId: item.id,
          label: `#${turnNumber} · ${reasoningLabel}`,
          category: 'reasoning',
          ...(itemTs !== undefined ? { timestampMs: itemTs } : {}),
          ...(cumulativeTurnTokens !== undefined ? { cumulativeTurnTokens } : {}),
          stepUsage,
          isCompaction: false,
          isTurnEnd: isLastItem,
        })
        continue
      }

      const toolName = projection.name ?? projection.kind
      const originDetail = extractToolOriginDetail(toolName, rawText)
      const toolChunkId = `ctx:${turn.id}:${item.id}`
      const toolIo = buildToolIoBreakdown(toolChunkId, toolName, rawText, labels)
      activeChunks.push({
        id: toolChunkId,
        orderIndex: orderCounter,
        stepId: item.id,
        turnId: turn.id,
        turnNumber,
        category: 'tool',
        sourceLabel: `#${turnNumber} · ${toolPrefix} ${toolName}`,
        ...(originDetail ? { originDetail } : {}),
        toolName,
        tokens,
        byteSize,
        ...(itemTs !== undefined ? { timestampMs: itemTs } : {}),
        preview: preview || originDetail || toolName,
        fullText: rawText || toolName,
        ...(toolIo.subSources.length > 0 ? { subSources: toolIo.subSources, toolIoSplit: toolIo.split } : {}),
      })
      orderCounter += 1

      pushEvent({
        id: `pt:${turn.id}:${item.id}`,
        turnId: turn.id,
        turnNumber,
        stepId: item.id,
        label: `#${turnNumber} · ${toolName}`,
        category: 'tool',
        ...(itemTs !== undefined ? { timestampMs: itemTs } : {}),
        ...(cumulativeTurnTokens !== undefined ? { cumulativeTurnTokens } : {}),
        stepUsage,
        isCompaction: false,
        isTurnEnd: isLastItem,
      })
    }

    if (events.length > 0) {
      prevSummaryTokensForDelta = events[events.length - 1]!.point.activeTokens
      carriedSummaryTokens = prevSummaryTokensForDelta
      seenSummaryMetrics = seenSummaryMetrics || prevSummaryTokensForDelta > 0
    }
  }

  if (fullPlan) {
    let prevTurnNumber = -1
    let prevWasTail = false
    for (const slot of fullPlan.slots) {
      if (slot.kind === 'summary') {
        pushSummaryEvent({ turnId: slot.turnId, turnNumber: slot.turnNumber, entry: slot })
        prevTurnNumber = slot.turnNumber
        prevWasTail = false
        continue
      }
      const isContiguous = slot.turnNumber === prevTurnNumber + 1 && slot.isTailWindow === prevWasTail
      if (slot.isTailWindow) {
        if (!activeTailBaselineInitialized || !isContiguous) {
          activeChunks = baselineChunks.slice()
          prevActiveTokens = baseline.baselineTokens
          activeTailBaselineInitialized = true
        }
      } else {
        // Isolate on-demand cached historical turns so their chunks never leak into the tail window.
        if (!isContiguous) {
          const priorTok = estimateIsolatedTurnPriorTokens(slot.turn, slot.entry)
          activeChunks = priorTok > 0
            ? [{
              id: `ctx:isolated-prior:${slot.turn.id}`,
              orderIndex: orderCounter++,
              turnNumber: slot.turnNumber,
              category: 'compaction',
              sourceLabel: labels?.priorHistory ?? 'Earlier context snapshot',
              tokens: priorTok,
              byteSize: Math.round(priorTok * 3.8),
              preview: labels?.priorHistoryDetail ?? 'Prior active context up to this historical turn',
              fullText: labels?.priorHistoryDetail ?? 'Prior active context up to this historical turn',
              isMeasuredOverhead: true,
              tokenAttribution: 'measured',
            }]
            : []
          prevActiveTokens = priorTok
        }
      }
      processLoadedTurn(slot.turn, slot.turnNumber, slot.sessionTurnIndex, slot.entry)
      prevTurnNumber = slot.turnNumber
      prevWasTail = slot.isTailWindow
    }
  } else if (session && session.turns.length > 0) {
    for (let tIndex = 0; tIndex < session.turns.length; tIndex += 1) {
      processLoadedTurn(session.turns[tIndex]!, tIndex + 1, tIndex)
    }
  } else {
    // Graceful fallback when only `SessionTraceAnalytics` is provided without raw session items.
    for (const turn of analytics.turns) {
      let preCompactTok: number | undefined
      if (turn.compactionCount > 0) {
        preCompactTok = activeChunks.reduce((sum, c) => sum + c.tokens, 0)
        activeChunks = activeChunks.filter(c => c.category === 'system')
        compactionCount += turn.compactionCount
        lastCompactionTurnNumber = turn.turnNumber
      }
      if (turn.userTokens > 0) {
        activeChunks.push({
          id: `ctx:${turn.turnId}:user`,
          orderIndex: orderCounter++,
          turnId: turn.turnId,
          turnNumber: turn.turnNumber,
          category: 'user',
          sourceLabel: `#${turn.turnNumber} · ${userLabel}`,
          tokens: turn.userTokens,
          byteSize: Math.round(turn.userTokens * 3.8),
          preview: turn.promptPreview,
          fullText: turn.promptPreview,
        })
      }
      const turnSteps = analytics.steps.filter(s => s.turnId === turn.turnId)
      for (const step of turnSteps) {
        const category: ContextChunkCategory = step.kind === 'reasoning'
          ? 'reasoning'
          : step.kind === 'compaction'
          ? 'compaction'
          : 'tool'
        activeChunks.push({
          id: `ctx:${turn.turnId}:${step.stepId}`,
          orderIndex: orderCounter++,
          stepId: step.stepId,
          turnId: turn.turnId,
          turnNumber: turn.turnNumber,
          category,
          sourceLabel: category === 'tool'
            ? `#${turn.turnNumber} · ${toolPrefix} ${step.name}`
            : `#${turn.turnNumber} · ${category === 'reasoning' ? reasoningLabel : compactionLabel}`,
          ...(category === 'tool' ? { toolName: step.name } : {}),
          tokens: step.estTokens,
          byteSize: Math.round(step.charCount * 1.15),
          preview: step.preview,
          fullText: step.preview,
        })
      }
      if (turn.assistantTokens > 0) {
        activeChunks.push({
          id: `ctx:${turn.turnId}:assistant`,
          orderIndex: orderCounter++,
          turnId: turn.turnId,
          turnNumber: turn.turnNumber,
          category: 'assistant',
          sourceLabel: `#${turn.turnNumber} · ${assistantLabel}`,
          tokens: turn.assistantTokens,
          byteSize: Math.round(turn.assistantTokens * 3.8),
          preview: turn.promptPreview,
          fullText: turn.promptPreview,
        })
      }
      pushEvent({
        id: `pt:${turn.turnId}`,
        turnId: turn.turnId,
        turnNumber: turn.turnNumber,
        label: `#${turn.turnNumber} · ${turn.promptPreview || userLabel}`,
        category: turn.compactionCount > 0 ? 'compaction' : 'assistant',
        cumulativeTurnTokens: turn.turnTokens,
        isCompaction: turn.compactionCount > 0,
        ...(turn.compactionCount > 0
          ? { compactionSource: 'explicit' as const, compactionIndex: compactionCount }
          : {}),
        ...(preCompactTok !== undefined ? { preCompactionTokens: preCompactTok } : {}),
        isTurnEnd: true,
      })
    }
  }

  let peakPointIndex = 0
  let peakActiveTokens = -1
  for (let i = 0; i < events.length; i += 1) {
    const tokens = events[i]!.point.activeTokens
    if (tokens >= peakActiveTokens) {
      peakActiveTokens = tokens
      peakPointIndex = i
    }
  }
  if (peakActiveTokens < 0) peakActiveTokens = 0

  const finalPoints: ContextTimelinePoint[] = events.map((ev, idx) => {
    const relTimeLabel = !ev.point.timeLabel && firstTimestampMs !== undefined && ev.point.timestampMs !== undefined
      ? `+${formatDurationMs(Math.max(0, ev.point.timestampMs - firstTimestampMs)) ?? '0ms'}`
      : ev.point.timeLabel
    return {
      ...ev.point,
      ...(relTimeLabel ? { timeLabel: relTimeLabel } : {}),
      isPeak: events.length > 0 && idx === peakPointIndex,
    }
  })

  const peakPoint = finalPoints[peakPointIndex]
  const hasRealTiming = firstTimestampMs !== undefined

  const snapshotAt = (rawIndex: number): ContextSnapshot => {
    if (events.length === 0) {
      const emptyPoint: ContextTimelinePoint = {
        index: 0,
        id: 'pt:empty',
        turnId: '',
        turnNumber: 0,
        label: '',
        shortLabel: '#0',
        category: 'user',
        activeTokens: 0,
        activeItemCount: 0,
        deltaTokens: 0,
        isCompaction: false,
        isTurnEnd: false,
        isPeak: false,
        categoryTotals: emptyCategoryTotals(),
      }
      return {
        point: emptyPoint,
        activeTokens: 0,
        visibleContentTokens: 0,
        systemOverheadTokens: 0,
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        tokenSource,
        compactionCountUpToPoint: 0,
        categoryBreakdown: [],
        items: [],
      }
    }
    const clamped = Math.min(events.length - 1, Math.max(0, Math.round(rawIndex)))
    const rec = events[clamped]!
    const point = finalPoints[clamped]!
    const activeTokens = point.activeTokens
    const denom = Math.max(1, activeTokens)
    const items: ContextChunkItem[] = rec.activeChunks.map(chunk => ({
      ...chunk,
      sharePct: Number(((chunk.tokens / denom) * 100).toFixed(1)),
    }))
    const overhead = rec.activeChunks
      .filter(c => c.category === 'system')
      .reduce((acc, c) => acc + c.tokens, 0)
    return {
      point,
      activeTokens,
      visibleContentTokens: rec.isSummaryOnly ? 0 : Math.max(0, activeTokens - overhead),
      systemOverheadTokens: overhead,
      ...(point.contextWindow !== undefined
        ? { contextWindow: point.contextWindow }
        : contextWindow !== undefined
        ? { contextWindow }
        : {}),
      ...(point.utilizationRatio !== undefined ? { utilizationRatio: point.utilizationRatio } : {}),
      tokenSource: rec.isSummaryOnly ? (rec.hasTokenEstimate ? 'measured' : 'estimated') : tokenSource,
      compactionCountUpToPoint: rec.compactionCountUpToPoint,
      ...(rec.lastCompactionTurnNumber !== undefined ? { lastCompactionTurnNumber: rec.lastCompactionTurnNumber } : {}),
      ...(rec.isSummaryOnly ? { isSummaryOnly: true } : {}),
      ...(rec.hasTokenEstimate !== undefined ? { hasTokenEstimate: rec.hasTokenEstimate } : {}),
      categoryBreakdown: rec.isSummaryOnly ? [] : buildCategoryBreakdown(rec.activeChunks, activeTokens),
      items,
    }
  }

  return {
    points: finalPoints,
    peakPointIndex,
    ...(peakPoint ? { peakTurnId: peakPoint.turnId } : {}),
    peakTurnNumber: peakPoint?.turnNumber ?? 0,
    peakActiveTokens,
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    compactionPointIndices,
    tokenSource,
    hasRealTiming,
    ...(fullPlan
      ? {
        isFullSession: true,
        totalTurns: fullPlan.totalTurns,
        loadedTurnCount: fullPlan.loadedTurnCount,
        summaryTurnCount: fullPlan.summaryTurnCount,
      }
      : {}),
    snapshotAt,
  }
}
