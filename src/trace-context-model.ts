import type { CordisXSessionProjection, CordisXTaskContentItem } from 'cordisx/contracts'
import { parseCodexStructuredUserMessage } from './codex-structured-comments.js'
import { parseUserAttachmentSummary, resolveActivityProjection } from './history-activity.js'
import { extractMessageCopyBody } from './message-interactions.js'
import {
  cleanSingleLinePreview,
  computeToolByteSplit,
  estimateTextTokens,
  formatDurationMs,
  type SessionTraceAnalytics,
} from './trace-analytics.js'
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
  estimateTurnSingleCallInput,
  inferSystemOverheadInfo,
  readSessionContextSources,
  readSessionPaginationSignals,
} from './trace-context-sources.js'
import { readNormalizedUsage, readTimestampMs, resolveUsageTotal, utf8ByteLength } from './trace-telemetry.js'
import { formatWallClockMs } from './trace-waterfall-gaps.js'

export {
  type ContextOverheadBreakdown,
  type ContextSourceBreakdownItem,
  type ContextSourceLabels,
  type ContextSubSourceKind,
  type ContextTokenAttribution,
  type ContextToolIoSplit,
  type CordisXContextSourceCategory,
  type CordisXContextSourceItem,
  readSessionContextSources,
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
  readonly snapshotAt: (pointIndex: number) => ContextSnapshot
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

const FILE_PATH_MARKER_RE =
  /(?:^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*|(?:file_path|filepath|path)\s*[:=]\s*["']?)([^\s"'`\n]+)/imu
const LEADING_PATH_RE = /^([./~]?[A-Za-z0-9_@.-]+(?:\/[A-Za-z0-9_@.-]+)+(?::\d+(?:-\d+)?)?)/u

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

function extractToolOriginDetail(toolName: string, rawText: string): string | undefined {
  const trimmed = rawText.trim()
  if (!trimmed) return undefined
  const markerMatch = FILE_PATH_MARKER_RE.exec(trimmed)
  if (markerMatch?.[1]) return markerMatch[1]
  const split = computeToolByteSplit(trimmed)
  const firstLine = split.commandPreview || cleanSingleLinePreview(trimmed, 96)
  const pathMatch = LEADING_PATH_RE.exec(firstLine)
  if (pathMatch?.[1] && /read|write|edit|patch|file|view|open|stat/iu.test(toolName)) {
    return pathMatch[1]
  }
  return firstLine || undefined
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
}

type TurnCompactionAnalysis = {
  readonly inferredIndices: ReadonlySet<number>
  readonly singleCallInputByTurn: ReadonlyMap<number, number>
}

/**
 * Detect genuine context compactions from sharp per-call measured input drops when a backend
 * (such as raw-transcript tail readers) omits explicit `contextCompaction` items.
 */
function analyzeTurnCompactions(
  session: CordisXSessionProjection | undefined,
  contextWindow: number | undefined,
): TurnCompactionAnalysis {
  const inferredIndices = new Set<number>()
  const singleCallInputByTurn = new Map<number, number>()
  if (!session || session.turns.length < 2) {
    return { inferredIndices, singleCallInputByTurn }
  }

  const explicitByTurn = new Set<number>()
  const rawInputByTurn = new Map<number, number>()
  const measuredTurns: Array<{ readonly index: number; readonly singleCallInput: number }> = []

  for (let i = 0; i < session.turns.length; i += 1) {
    const turn = session.turns[i]!
    const hasExplicit = turn.items.some(
      item => resolveActivityProjection(item, turn.state, false).kind === 'compaction',
    )
    if (hasExplicit) explicitByTurn.add(i)
    const est = estimateTurnSingleCallInput(turn, contextWindow)
    if (est) {
      singleCallInputByTurn.set(i, est.singleCallInput)
      rawInputByTurn.set(i, est.rawInput)
      measuredTurns.push({ index: i, singleCallInput: est.singleCallInput })
    }
  }

  const minPrevInput = contextWindow !== undefined ? Math.max(50_000, Math.round(contextWindow * 0.35)) : 60_000
  let prevSingleCallInput: number | undefined
  let lastCompactionTurn = -2

  for (let m = 0; m < measuredTurns.length; m += 1) {
    const curr = measuredTurns[m]!
    if (explicitByTurn.has(curr.index)) {
      lastCompactionTurn = curr.index
      prevSingleCallInput = curr.singleCallInput
      continue
    }

    if (
      prevSingleCallInput !== undefined && prevSingleCallInput >= minPrevInput && curr.index - lastCompactionTurn > 1
    ) {
      const rawInput = rawInputByTurn.get(curr.index) ?? curr.singleCallInput
      const directDrop = rawInput < prevSingleCallInput * 0.6 && (prevSingleCallInput - rawInput) >= 30_000
      const nextMeasured = measuredTurns[m + 1]?.singleCallInput
      const multiCallDrop = curr.singleCallInput <= prevSingleCallInput * 0.55
        && (prevSingleCallInput - curr.singleCallInput) >= 30_000
        && (nextMeasured === undefined || nextMeasured <= prevSingleCallInput * 0.65)

      if (directDrop || multiCallDrop) {
        inferredIndices.add(curr.index)
        lastCompactionTurn = curr.index
      }
    }
    prevSingleCallInput = curr.singleCallInput
  }

  return { inferredIndices, singleCallInputByTurn }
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
  const paginationSignals = readSessionPaginationSignals(session)
  const hasPriorHistorySignals = paginationSignals.hasUnloadedHistory
    || sessionSources.some(s => s.category === 'compacted-history')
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

  let activeChunks: StoredChunk[] = []
  let orderCounter = 0

  for (const draft of baseline.chunks) {
    activeChunks.push({
      ...draft,
      orderIndex: orderCounter,
    })
    orderCounter += 1
  }

  const events: TimelineEventRecord[] = []
  const compactionPointIndices: number[] = []
  let compactionCount = 0
  let lastCompactionTurnNumber: number | undefined
  let prevActiveTokens = baseline.baselineTokens
  let firstTimestampMs: number | undefined

  const pushEvent = (input: {
    readonly id: string
    readonly turnId: string
    readonly turnNumber: number
    readonly stepId?: string
    readonly label: string
    readonly category: ContextChunkCategory
    readonly timestampMs?: number
    readonly cumulativeTurnTokens?: number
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

  if (session && session.turns.length > 0) {
    for (let tIndex = 0; tIndex < session.turns.length; tIndex += 1) {
      const turn = session.turns[tIndex]!
      const turnNumber = tIndex + 1
      const turnStartMs = readTimestampMs(turn, ['startedAt', 'createdAt', 'timestamp'])
      const turnEndMs = readTimestampMs(turn, ['completedAt', 'finishedAt', 'updatedAt'])
      const turnUsage = readNormalizedUsage(turn)
      const cumulativeTurnTokens = turnUsage ? resolveUsageTotal(turnUsage) : undefined
      const lastActivityIndex = turn.items.findLastIndex(
        i => i.kind !== 'user-message' && i.kind !== 'assistant-message',
      )

      const applyCompactionReset = (
        evictId: string,
        turnId: string,
        turnNumber: number,
        stepId: string | undefined,
        summaryTokens: number,
        byteSize: number,
        previewText: string,
        fullText: string,
        itemTs: number | undefined,
        source: 'explicit' | 'usage-drop',
        isTurnEnd: boolean,
      ) => {
        const preCompactionTokens = activeChunks.reduce((sum, c) => sum + c.tokens, 0)
        // Compaction evicts prior conversation history while retaining system prompt/tools.
        activeChunks = activeChunks.filter(chunk => chunk.category === 'system')
        // When a paginated tail started mid-session with inflated pre-window overhead, tighten
        // retained system overhead to the measured post-compaction input when smaller.
        const postSingleCall = compactionAnalysis.singleCallInputByTurn.get(tIndex)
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
        lastCompactionTurnNumber = turnNumber
        activeChunks.push({
          id: `ctx:${turnId}:${evictId}`,
          orderIndex: orderCounter,
          ...(stepId ? { stepId } : {}),
          turnId,
          turnNumber,
          category: 'compaction',
          sourceLabel: `#${turnNumber} · ${compactionLabel}`,
          ...(source === 'usage-drop'
            ? { originDetail: `${preCompactionTokens} → ${postSingleCall ?? summaryTokens} tok` }
            : {}),
          tokens: summaryTokens,
          byteSize,
          ...(itemTs !== undefined ? { timestampMs: itemTs } : {}),
          preview: previewText,
          fullText,
        })
        orderCounter += 1

        pushEvent({
          id: `pt:${turnId}:${evictId}`,
          turnId,
          turnNumber,
          ...(stepId ? { stepId } : {}),
          label: `#${turnNumber} · ${compactionLabel}`,
          category: 'compaction',
          ...(itemTs !== undefined ? { timestampMs: itemTs } : {}),
          ...(cumulativeTurnTokens !== undefined ? { cumulativeTurnTokens } : {}),
          isCompaction: true,
          compactionSource: source,
          compactionIndex: compactionCount,
          preCompactionTokens,
          isTurnEnd,
        })
      }

      if (compactionAnalysis.inferredIndices.has(tIndex)) {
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
          Math.round(estSummary * 3.8),
          note,
          note,
          turnStartMs,
          'usage-drop',
          turn.items.length === 0,
        )
      }

      for (let itemIndex = 0; itemIndex < turn.items.length; itemIndex += 1) {
        const item = turn.items[itemIndex]!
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
            byteSize,
            preview || compactionLabel,
            rawText || compactionLabel,
            itemTs,
            'explicit',
            isLastItem,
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
          isCompaction: false,
          isTurnEnd: isLastItem,
        })
      }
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
      visibleContentTokens: Math.max(0, activeTokens - overhead),
      systemOverheadTokens: overhead,
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(point.utilizationRatio !== undefined ? { utilizationRatio: point.utilizationRatio } : {}),
      tokenSource,
      compactionCountUpToPoint: rec.compactionCountUpToPoint,
      ...(rec.lastCompactionTurnNumber !== undefined ? { lastCompactionTurnNumber: rec.lastCompactionTurnNumber } : {}),
      categoryBreakdown: buildCategoryBreakdown(rec.activeChunks, activeTokens),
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
    snapshotAt,
  }
}

/** Find the best scrubber point index (peak active tokens within that turn) for a given `turnId`. */
export function findContextPointForTurn(
  timeline: TraceContextTimelineData,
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
export function filterAndSortContextItems(
  items: readonly ContextChunkItem[],
  options: {
    readonly category: 'all' | ContextChunkCategory
    readonly query?: string
    readonly sortBy: ContextSortMode
  },
): readonly ContextChunkItem[] {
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
