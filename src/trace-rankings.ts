import type { TokenTelemetryBreakdown } from './trace-analytics.js'
import {
  computeCacheHitRate,
  computePercentile,
  computeToolByteSplit,
  type RawUsageReading,
  readMeasuredDurationMs,
  readNormalizedUsage,
  readTimestampMs,
  type ResolvedDuration,
  resolveItemDuration,
  resolveTurnDuration,
  resolveUsageTotal,
  utf8ByteLength,
} from './trace-telemetry.js'

export {
  computeCacheHitRate,
  computePercentile,
  computeToolByteSplit,
  type RawUsageReading,
  readMeasuredDurationMs,
  readNormalizedUsage,
  readTimestampMs,
  type ResolvedDuration,
  resolveItemDuration,
  resolveTurnDuration,
  utf8ByteLength,
}

export const DEFAULT_RANKING_LIMIT = 15

export type TokenTelemetrySource = 'measured' | 'estimated' | 'mixed'
export type LatencyTelemetrySource = 'measured' | 'estimated' | 'none'
export type ToolRankingSortKey = 'count' | 'totalDuration' | 'avgDuration' | 'totalBytes'
export type ToolCallStatus = 'completed' | 'failed' | 'declined' | 'in-progress'

export type LatencyTelemetrySummary = {
  readonly source: LatencyTelemetrySource
  readonly wallSpanMs?: number
  readonly totalActiveDurationMs?: number
  readonly totalToolDurationMs?: number
  readonly toolDurationShare?: number
  readonly timedTurnCount: number
  readonly timedToolCount: number
  readonly avgTurnDurationMs?: number
  readonly p50TurnDurationMs?: number
  readonly p95TurnDurationMs?: number
  readonly maxTurnDurationMs?: number
  readonly avgToolDurationMs?: number
  readonly p50ToolDurationMs?: number
  readonly p95ToolDurationMs?: number
  readonly maxToolDurationMs?: number
}

export type TurnTrendPoint = {
  readonly turnId: string
  readonly turnIndex: number
  readonly label: string
  readonly promptPreview: string
  readonly tokens: number
  readonly tokenSource: 'measured' | 'estimated'
  readonly durationMs?: number
  readonly durationSource: 'measured' | 'estimated' | 'none'
  readonly toolCount: number
  readonly stepCount: number
  readonly reasoningCount: number
  readonly compactionCount?: number
  readonly errorCount: number
  readonly maxConsecutiveTools: number
  readonly isLongestTuple: boolean
  readonly firstStepId?: string
}

export type ToolRankingEntry = {
  readonly name: string
  readonly count: number
  readonly sharePct: number
  readonly successCount: number
  readonly errorCount: number
  readonly inProgressCount: number
  readonly successRate?: number
  readonly timedCount: number
  readonly totalDurationMs?: number
  readonly avgDurationMs?: number
  readonly p50DurationMs?: number
  readonly p95DurationMs?: number
  readonly maxDurationMs?: number
  readonly totalBytes: number
  readonly estimatedTokens: number
  readonly sampleStepId: string
  readonly sampleTurnId: string
}

type ToolCallBaseEntry = {
  readonly stepId: string
  readonly turnId: string
  readonly turnIndex: number
  readonly toolName: string
  readonly commandPreview: string
  readonly inputBytes: number
  readonly outputBytes: number
  readonly totalBytes: number
  readonly status: ToolCallStatus
  readonly exitCode?: number
}

export type SlowToolCallEntry = ToolCallBaseEntry & {
  readonly durationMs: number
  readonly durationSource: 'measured' | 'estimated'
  readonly totalTokens: number
}

export type HeavyToolCallEntry = ToolCallBaseEntry & {
  readonly estimatedTokens: number
  readonly durationMs?: number
}

export type TurnRankingEntry = {
  readonly turnId: string
  readonly turnIndex: number
  readonly preview: string
  readonly tokens: number
  readonly tokenSource: 'measured' | 'estimated'
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cachedInputTokens?: number
  readonly durationMs?: number
  readonly toolCount: number
  readonly stepCount: number
  readonly errorCount: number
  readonly firstStepId?: string
}

export type TurnDurationRankingEntry = TurnRankingEntry & { readonly durationMs: number }

export type TupleTurnRankingEntry = {
  readonly turnId: string
  readonly turnIndex: number
  readonly preview: string
  readonly toolCount: number
  readonly stepCount: number
  readonly reasoningCount: number
  readonly maxConsecutiveTools: number
  readonly errorCount: number
  readonly durationMs?: number
  readonly tokens: number
  readonly tokenSource: 'measured' | 'estimated'
  readonly firstStepId?: string
}

export type ErrorHotspotEntry = {
  readonly name: string
  readonly errorCount: number
  readonly totalCount: number
  readonly failureRate: number
  readonly lastErrorPreview: string
  readonly sampleStepId: string
  readonly sampleTurnId: string
  readonly sampleTurnIndex: number
}

export type TraceRankings = {
  readonly uniqueToolCount: number
  readonly avgToolsPerTurn: number
  readonly totalToolBytes: number
  readonly totalPayloadBytes: number
  readonly topToolsByFrequency: readonly ToolRankingEntry[]
  readonly slowestToolCalls: readonly SlowToolCallEntry[]
  readonly heaviestToolCalls: readonly HeavyToolCallEntry[]
  readonly topTurnsByTokens: readonly TurnRankingEntry[]
  readonly topTurnsByDuration: readonly TurnDurationRankingEntry[]
  readonly longestTupleTurns: readonly TupleTurnRankingEntry[]
  readonly errorHotspots: readonly ErrorHotspotEntry[]
}

export type RawToolCallObservation = {
  readonly stepId: string
  readonly turnId: string
  readonly turnIndex: number
  readonly toolName: string
  readonly rawText: string
  readonly preview: string
  readonly status: ToolCallStatus
  readonly exitCode?: number
  readonly isError: boolean
  readonly estimatedTokens: number
  readonly measuredTokens?: number
  readonly durationMs?: number
  readonly durationSource: 'measured' | 'estimated' | 'none'
}

export type RawTurnObservation = {
  readonly turnId: string
  readonly turnIndex: number
  readonly promptPreview: string
  readonly toolCount: number
  readonly stepCount: number
  readonly reasoningCount: number
  readonly compactionCount?: number
  readonly errorCount: number
  readonly maxConsecutiveTools: number
  readonly firstStepId?: string
  readonly estimatedTokens: number
  readonly payloadBytes: number
  readonly usage?: RawUsageReading
  readonly durationMs?: number
  readonly durationSource: 'measured' | 'estimated' | 'none'
}

export type TraceRankingsInput = {
  readonly providerId: string
  readonly sessionUsage?: RawUsageReading
  readonly wallSpanMs?: number
  readonly estUserTokens: number
  readonly estAssistantTokens: number
  readonly estToolTokens: number
  readonly estReasoningTokens: number
  readonly turns: readonly RawTurnObservation[]
  readonly toolCalls: readonly RawToolCallObservation[]
  readonly rankingLimit?: number
}

export type TraceRankingsOutput = {
  readonly tokens: TokenTelemetryBreakdown
  readonly latency: LatencyTelemetrySummary
  readonly turnTrends: readonly TurnTrendPoint[]
  readonly rankings: TraceRankings
  readonly resolvedTurnTokens: ReadonlyMap<string, number>
  readonly resolvedTurnDurations: ReadonlyMap<string, number>
}

type PreparedTurn = TurnRankingEntry & {
  readonly durationSource: 'measured' | 'estimated' | 'none'
  readonly reasoningCount: number
  readonly maxConsecutiveTools: number
}

/** Sort `ToolRankingEntry` rows cleanly for UI leaderboard sort pills without mutating input. */
export function sortToolRankings(
  entries: readonly ToolRankingEntry[],
  sortBy: ToolRankingSortKey,
): readonly ToolRankingEntry[] {
  return [...entries].sort((a, b) => {
    if (sortBy === 'totalDuration') {
      return (b.totalDurationMs ?? -1) - (a.totalDurationMs ?? -1) || b.count - a.count || a.name.localeCompare(b.name)
    }
    if (sortBy === 'avgDuration') {
      return (b.avgDurationMs ?? -1) - (a.avgDurationMs ?? -1) || b.count - a.count || a.name.localeCompare(b.name)
    }
    if (sortBy === 'totalBytes') {
      return b.totalBytes - a.totalBytes || b.count - a.count || a.name.localeCompare(b.name)
    }
    return b.count - a.count || (b.totalDurationMs ?? -1) - (a.totalDurationMs ?? -1) || a.name.localeCompare(b.name)
  })
}

function tupleDepthScore(turn: {
  readonly toolCount: number
  readonly maxConsecutiveTools: number
  readonly stepCount: number
}): number {
  return turn.toolCount * 2 + turn.maxConsecutiveTools * 2 + turn.stepCount
}

function summarizeDurations(values: readonly number[]) {
  if (values.length === 0) return {}
  const sorted = [...values].sort((a, b) => a - b)
  const total = sorted.reduce((acc, v) => acc + v, 0)
  return {
    total,
    avg: Math.round(total / sorted.length),
    p50: computePercentile(sorted, 0.5),
    p95: computePercentile(sorted, 0.95),
    max: sorted[sorted.length - 1],
  }
}

function addOptional(acc: number | undefined, value: number | undefined): number | undefined {
  return value === undefined ? acc : (acc ?? 0) + value
}

function buildToolMetrics(toolCalls: readonly RawToolCallObservation[], limit: number) {
  type Bucket = {
    count: number
    successCount: number
    errorCount: number
    inProgressCount: number
    durations: number[]
    totalBytes: number
    estimatedTokens: number
    sampleStepId: string
    sampleTurnId: string
    lastErrorPreview: string
    lastErrorStepId: string
    lastErrorTurnId: string
    lastErrorTurnIndex: number
  }
  const buckets = new Map<string, Bucket>()
  const toolDurations: number[] = []
  const slowCandidates: SlowToolCallEntry[] = []
  const heavyCandidates: HeavyToolCallEntry[] = []
  let hasMeasuredToolDuration = false
  let hasEstimatedToolDuration = false
  let totalToolBytes = 0

  for (const call of toolCalls) {
    const split = computeToolByteSplit(call.rawText)
    const commandPreview = split.commandPreview || call.preview || call.toolName
    totalToolBytes += split.totalBytes
    const bucket = buckets.get(call.toolName) ?? {
      count: 0,
      successCount: 0,
      errorCount: 0,
      inProgressCount: 0,
      durations: [],
      totalBytes: 0,
      estimatedTokens: 0,
      sampleStepId: call.stepId,
      sampleTurnId: call.turnId,
      lastErrorPreview: '',
      lastErrorStepId: call.stepId,
      lastErrorTurnId: call.turnId,
      lastErrorTurnIndex: call.turnIndex,
    }
    bucket.count += 1
    bucket.totalBytes += split.totalBytes
    bucket.estimatedTokens += call.estimatedTokens
    if (call.isError) {
      bucket.errorCount += 1
      bucket.lastErrorPreview = commandPreview
      bucket.lastErrorStepId = call.stepId
      bucket.lastErrorTurnId = call.turnId
      bucket.lastErrorTurnIndex = call.turnIndex
    } else if (call.status === 'in-progress') {
      bucket.inProgressCount += 1
    } else {
      bucket.successCount += 1
    }

    const base: ToolCallBaseEntry = {
      stepId: call.stepId,
      turnId: call.turnId,
      turnIndex: call.turnIndex,
      toolName: call.toolName,
      commandPreview,
      inputBytes: split.inputBytes,
      outputBytes: split.outputBytes,
      totalBytes: split.totalBytes,
      status: call.status,
      ...(call.exitCode !== undefined ? { exitCode: call.exitCode } : {}),
    }
    if (call.durationMs !== undefined && call.durationSource !== 'none') {
      bucket.durations.push(call.durationMs)
      toolDurations.push(call.durationMs)
      if (call.durationSource === 'measured') hasMeasuredToolDuration = true
      else hasEstimatedToolDuration = true
      slowCandidates.push({
        ...base,
        durationMs: call.durationMs,
        durationSource: call.durationSource,
        totalTokens: call.measuredTokens ?? call.estimatedTokens,
      })
    }
    heavyCandidates.push({
      ...base,
      estimatedTokens: call.estimatedTokens,
      ...(call.durationMs !== undefined ? { durationMs: call.durationMs } : {}),
    })
    buckets.set(call.toolName, bucket)
  }

  const totalCalls = toolCalls.length
  const topToolsByFrequency = sortToolRankings(
    Array.from(buckets.entries()).map(([name, b]): ToolRankingEntry => {
      const completed = b.successCount + b.errorCount
      const dur = summarizeDurations(b.durations)
      return {
        name,
        count: b.count,
        sharePct: totalCalls > 0 ? Math.round((b.count / totalCalls) * 100) : 0,
        successCount: b.successCount,
        errorCount: b.errorCount,
        inProgressCount: b.inProgressCount,
        ...(completed > 0 ? { successRate: Math.min(1, Math.max(0, b.successCount / completed)) } : {}),
        timedCount: b.durations.length,
        ...(dur.total !== undefined ? { totalDurationMs: dur.total } : {}),
        ...(dur.avg !== undefined ? { avgDurationMs: dur.avg } : {}),
        ...(dur.p50 !== undefined ? { p50DurationMs: dur.p50 } : {}),
        ...(dur.p95 !== undefined ? { p95DurationMs: dur.p95 } : {}),
        ...(dur.max !== undefined ? { maxDurationMs: dur.max } : {}),
        totalBytes: b.totalBytes,
        estimatedTokens: b.estimatedTokens,
        sampleStepId: b.sampleStepId,
        sampleTurnId: b.sampleTurnId,
      }
    }),
    'count',
  )
  const slowestToolCalls = slowCandidates
    .sort((a, b) => b.durationMs - a.durationMs || b.totalBytes - a.totalBytes || a.turnIndex - b.turnIndex)
    .slice(0, limit)
  const heaviestToolCalls = heavyCandidates
    .sort((a, b) =>
      b.totalBytes - a.totalBytes
      || b.estimatedTokens - a.estimatedTokens
      || (b.durationMs ?? -1) - (a.durationMs ?? -1)
      || a.turnIndex - b.turnIndex
    )
    .slice(0, limit)
  const errorHotspots: ErrorHotspotEntry[] = Array.from(buckets.entries())
    .filter(([, b]) => b.errorCount > 0)
    .map(([name, b]) => ({
      name,
      errorCount: b.errorCount,
      totalCount: b.count,
      failureRate: Math.min(1, Math.max(0, b.errorCount / Math.max(1, b.count))),
      lastErrorPreview: b.lastErrorPreview,
      sampleStepId: b.lastErrorStepId,
      sampleTurnId: b.lastErrorTurnId,
      sampleTurnIndex: b.lastErrorTurnIndex,
    }))
    .sort((a, b) => b.errorCount - a.errorCount || b.failureRate - a.failureRate || a.name.localeCompare(b.name))

  return {
    toolDurations,
    hasMeasuredToolDuration,
    hasEstimatedToolDuration,
    totalToolBytes,
    topToolsByFrequency,
    slowestToolCalls,
    heaviestToolCalls,
    errorHotspots,
  }
}

/**
 * Compute extended token telemetry, latency percentiles, per-turn trend points, and ranked
 * leaderboards from raw turn & tool observations collected during `analyzeSessionTrace`.
 */
export function buildTraceRankingsAndTelemetry(input: TraceRankingsInput): TraceRankingsOutput {
  const limit = Math.max(1, input.rankingLimit ?? DEFAULT_RANKING_LIMIT)
  const estTotal = input.estUserTokens + input.estAssistantTokens + input.estToolTokens + input.estReasoningTokens
  const resolvedTurnTokens = new Map<string, number>()
  const resolvedTurnDurations = new Map<string, number>()

  let measuredTurnCount = 0
  let measuredInputSum: number | undefined
  let measuredOutputSum: number | undefined
  let measuredCachedSum: number | undefined
  let measuredCreationSum: number | undefined
  let measuredReasoningSum: number | undefined
  let measuredTurnTotalSum = 0
  let hasRawSnakeCaseUsage = Boolean(input.sessionUsage?.isRawSnakeCase)
  let contextWindow = input.sessionUsage?.contextWindow
  for (const turn of input.turns) {
    if (turn.usage?.contextWindow !== undefined) {
      contextWindow = contextWindow === undefined
        ? turn.usage.contextWindow
        : Math.max(contextWindow, turn.usage.contextWindow)
    }
  }
  let peakContextTokens: number | undefined
  let peakContextTurnIndex: number | undefined
  let peakContextSource: 'measured' | 'estimated' | undefined
  let activeEstimatedContext = 0
  let combinedTotal = 0
  let totalPayloadBytes = 0
  let peakTurnTokens = 0
  let peakTurnIndex: number | undefined
  const turnDurations: number[] = []
  let hasMeasuredTurnDuration = false
  let hasEstimatedTurnDuration = false
  const preparedTurns: PreparedTurn[] = []

  for (const turn of input.turns) {
    totalPayloadBytes += turn.payloadBytes
    if ((turn.compactionCount ?? 0) > 0) {
      activeEstimatedContext = turn.estimatedTokens
    } else {
      activeEstimatedContext += turn.estimatedTokens
    }
    let turnTokens = turn.estimatedTokens
    let tokenSource: 'measured' | 'estimated' = 'estimated'
    if (turn.usage) {
      measuredTurnCount += 1
      tokenSource = 'measured'
      if (turn.usage.isRawSnakeCase) hasRawSnakeCaseUsage = true
      turnTokens = resolveUsageTotal(turn.usage)
      measuredTurnTotalSum += turnTokens
      measuredInputSum = addOptional(measuredInputSum, turn.usage.input)
      measuredOutputSum = addOptional(measuredOutputSum, turn.usage.output)
      measuredCachedSum = addOptional(measuredCachedSum, turn.usage.cachedInput)
      measuredCreationSum = addOptional(measuredCreationSum, turn.usage.cacheCreation)
      measuredReasoningSum = addOptional(measuredReasoningSum, turn.usage.reasoning)

      let turnActiveContext: number
      let turnContextSource: 'measured' | 'estimated'
      if (turn.usage.contextTokens !== undefined) {
        turnActiveContext = turn.usage.contextTokens
        turnContextSource = 'measured'
      } else if (contextWindow !== undefined && turnTokens > contextWindow) {
        // Multi-call turn usage sums input+output across sub-steps; estimate peak single-step context occupancy.
        const estimatedCalls = Math.max(1, turn.toolCount + 1)
        const perCallInput = Math.round((turn.usage.input ?? turnTokens) / estimatedCalls)
        const boundedContent = Math.min(contextWindow, activeEstimatedContext)
        turnActiveContext = perCallInput <= contextWindow
          ? Math.min(contextWindow, Math.max(boundedContent, perCallInput))
          : (boundedContent > 0 ? boundedContent : contextWindow)
        turnContextSource = 'estimated'
      } else {
        turnActiveContext = turnTokens
        turnContextSource = 'measured'
      }

      if (peakContextTokens === undefined || turnActiveContext > peakContextTokens) {
        peakContextTokens = turnActiveContext
        peakContextTurnIndex = turn.turnIndex
        peakContextSource = turnContextSource
      }
    }
    combinedTotal += turnTokens
    resolvedTurnTokens.set(turn.turnId, turnTokens)
    if (turnTokens > peakTurnTokens) {
      peakTurnTokens = turnTokens
      peakTurnIndex = turn.turnIndex
    }
    if (turn.durationMs !== undefined) {
      turnDurations.push(turn.durationMs)
      resolvedTurnDurations.set(turn.turnId, turn.durationMs)
      if (turn.durationSource === 'measured') hasMeasuredTurnDuration = true
      else if (turn.durationSource === 'estimated') hasEstimatedTurnDuration = true
    }
    preparedTurns.push({
      turnId: turn.turnId,
      turnIndex: turn.turnIndex,
      preview: turn.promptPreview,
      tokens: turnTokens,
      tokenSource,
      ...(turn.usage?.input !== undefined ? { inputTokens: turn.usage.input } : {}),
      ...(turn.usage?.output !== undefined ? { outputTokens: turn.usage.output } : {}),
      ...(turn.usage?.cachedInput !== undefined ? { cachedInputTokens: turn.usage.cachedInput } : {}),
      ...(turn.durationMs !== undefined ? { durationMs: turn.durationMs } : {}),
      durationSource: turn.durationSource,
      toolCount: turn.toolCount,
      stepCount: turn.stepCount,
      reasoningCount: turn.reasoningCount,
      errorCount: turn.errorCount,
      maxConsecutiveTools: turn.maxConsecutiveTools,
      ...(turn.firstStepId ? { firstStepId: turn.firstStepId } : {}),
    })
  }

  let tokenSource: TokenTelemetrySource = 'estimated'
  let totalTokens = estTotal
  let inputTokens: number | undefined
  let outputTokens: number | undefined
  let cachedInputTokens: number | undefined
  let cacheCreationTokens: number | undefined
  let measuredReasoning: number | undefined

  if (input.sessionUsage) {
    tokenSource = 'measured'
    totalTokens = resolveUsageTotal(input.sessionUsage)
    inputTokens = input.sessionUsage.input
    outputTokens = input.sessionUsage.output
    cachedInputTokens = input.sessionUsage.cachedInput
    cacheCreationTokens = input.sessionUsage.cacheCreation
    measuredReasoning = input.sessionUsage.reasoning
    if (peakContextTokens === undefined) {
      peakContextTokens = input.turns.length <= 1
        ? totalTokens
        : Math.min(totalTokens, Math.max(peakTurnTokens, Math.round(totalTokens / input.turns.length)))
    }
  } else if (measuredTurnCount > 0) {
    tokenSource = measuredTurnCount === input.turns.length ? 'measured' : 'mixed'
    totalTokens = tokenSource === 'measured' ? measuredTurnTotalSum : combinedTotal
    inputTokens = measuredInputSum
    outputTokens = measuredOutputSum
    cachedInputTokens = measuredCachedSum
    cacheCreationTokens = measuredCreationSum
    measuredReasoning = measuredReasoningSum
  }

  const resolvedReasoning: number = measuredReasoning !== undefined
      && (measuredReasoning > 0 || input.estReasoningTokens === 0)
    ? measuredReasoning
    : input.estReasoningTokens
  const reasoningSource: 'measured' | 'estimated' = measuredReasoning !== undefined
      && (measuredReasoning > 0 || input.estReasoningTokens === 0)
    ? 'measured'
    : 'estimated'
  const reasoningShare = totalTokens > 0 ? Math.min(1, Math.max(0, resolvedReasoning / totalTokens)) : undefined
  const cacheHitRate = computeCacheHitRate(
    inputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    tokenSource === 'measured' ? totalTokens : undefined,
    outputTokens,
    hasRawSnakeCaseUsage,
  )
  const effectivePeakContext = peakContextTokens ?? (peakTurnTokens > 0 ? peakTurnTokens : undefined)
  const effectivePeakContextTurnIndex = peakContextTurnIndex ?? peakTurnIndex
  const effectivePeakContextSource = peakContextSource ?? (tokenSource === 'estimated' ? 'estimated' : 'measured')
  const contextWindowRatio = contextWindow !== undefined && contextWindow > 0 && effectivePeakContext !== undefined
    ? Math.min(1, Math.max(0, effectivePeakContext / contextWindow))
    : undefined

  const tokens: TokenTelemetryBreakdown = {
    source: tokenSource,
    total: totalTokens,
    user: input.estUserTokens,
    assistant: input.estAssistantTokens,
    tool: input.estToolTokens,
    reasoning: resolvedReasoning,
    reasoningSource,
    ...(reasoningShare !== undefined ? { reasoningShare } : {}),
    ...(inputTokens !== undefined ? { input: inputTokens } : {}),
    ...(outputTokens !== undefined ? { output: outputTokens } : {}),
    ...(cachedInputTokens !== undefined && cachedInputTokens > 0 ? { cache: cachedInputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInput: cachedInputTokens } : {}),
    ...(cacheCreationTokens !== undefined ? { cacheCreation: cacheCreationTokens } : {}),
    ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
    avgPerTurn: input.turns.length > 0 ? Math.round(totalTokens / input.turns.length) : 0,
    peakTurnTokens,
    ...(peakTurnIndex !== undefined ? { peakTurnIndex } : {}),
    ...(effectivePeakContext !== undefined ? { peakContextTokens: effectivePeakContext } : {}),
    ...(effectivePeakContextTurnIndex !== undefined ? { peakContextTurnIndex: effectivePeakContextTurnIndex } : {}),
    ...(effectivePeakContext !== undefined ? { peakContextSource: effectivePeakContextSource } : {}),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(contextWindowRatio !== undefined ? { contextWindowRatio } : {}),
  }

  const toolMetrics = buildToolMetrics(input.toolCalls, limit)

  const turnRankingBase: TurnRankingEntry[] = preparedTurns.map(t => ({
    turnId: t.turnId,
    turnIndex: t.turnIndex,
    preview: t.preview,
    tokens: t.tokens,
    tokenSource: t.tokenSource,
    ...(t.inputTokens !== undefined ? { inputTokens: t.inputTokens } : {}),
    ...(t.outputTokens !== undefined ? { outputTokens: t.outputTokens } : {}),
    ...(t.cachedInputTokens !== undefined ? { cachedInputTokens: t.cachedInputTokens } : {}),
    ...(t.durationMs !== undefined ? { durationMs: t.durationMs } : {}),
    toolCount: t.toolCount,
    stepCount: t.stepCount,
    errorCount: t.errorCount,
    ...(t.firstStepId ? { firstStepId: t.firstStepId } : {}),
  }))
  const topTurnsByTokens = [...turnRankingBase]
    .sort((a, b) => b.tokens - a.tokens || a.turnIndex - b.turnIndex)
    .slice(0, limit)
  const topTurnsByDuration = turnRankingBase
    .filter((t): t is TurnDurationRankingEntry => t.durationMs !== undefined)
    .sort((a, b) => b.durationMs - a.durationMs || b.tokens - a.tokens || a.turnIndex - b.turnIndex)
    .slice(0, limit)
  const longestTupleTurns: TupleTurnRankingEntry[] = preparedTurns
    .filter(t => t.stepCount > 0)
    .map(t => ({
      turnId: t.turnId,
      turnIndex: t.turnIndex,
      preview: t.preview,
      toolCount: t.toolCount,
      stepCount: t.stepCount,
      reasoningCount: t.reasoningCount,
      maxConsecutiveTools: t.maxConsecutiveTools,
      errorCount: t.errorCount,
      ...(t.durationMs !== undefined ? { durationMs: t.durationMs } : {}),
      tokens: t.tokens,
      tokenSource: t.tokenSource,
      ...(t.firstStepId ? { firstStepId: t.firstStepId } : {}),
    }))
    .sort((a, b) =>
      tupleDepthScore(b) - tupleDepthScore(a)
      || b.toolCount - a.toolCount
      || b.maxConsecutiveTools - a.maxConsecutiveTools
      || b.stepCount - a.stepCount
      || (b.durationMs ?? -1) - (a.durationMs ?? -1)
      || b.tokens - a.tokens
      || a.turnIndex - b.turnIndex
    )
    .slice(0, limit)

  const longestTupleTurnId = longestTupleTurns[0]?.turnId
  const turnTrends: TurnTrendPoint[] = preparedTurns.map(t => ({
    turnId: t.turnId,
    turnIndex: t.turnIndex,
    label: `#${t.turnIndex}`,
    promptPreview: t.preview,
    tokens: t.tokens,
    tokenSource: t.tokenSource,
    ...(t.durationMs !== undefined ? { durationMs: t.durationMs } : {}),
    durationSource: t.durationSource,
    toolCount: t.toolCount,
    stepCount: t.stepCount,
    reasoningCount: t.reasoningCount,
    errorCount: t.errorCount,
    maxConsecutiveTools: t.maxConsecutiveTools,
    isLongestTuple: longestTupleTurnId !== undefined && t.turnId === longestTupleTurnId,
    ...(t.firstStepId ? { firstStepId: t.firstStepId } : {}),
  }))

  const turnDur = summarizeDurations(turnDurations)
  const toolDur = summarizeDurations(toolMetrics.toolDurations)
  const totalActiveDurationMs = turnDur.total ?? toolDur.total ?? input.wallSpanMs
  const totalToolDurationMs = toolDur.total
  const toolDurationShare = totalToolDurationMs !== undefined
      && totalActiveDurationMs !== undefined
      && totalActiveDurationMs > 0
    ? Math.min(1, Math.max(0, totalToolDurationMs / totalActiveDurationMs))
    : undefined
  const latencySource: LatencyTelemetrySource = hasMeasuredTurnDuration || toolMetrics.hasMeasuredToolDuration
    ? 'measured'
    : hasEstimatedTurnDuration || toolMetrics.hasEstimatedToolDuration
    ? 'estimated'
    : input.wallSpanMs !== undefined
    ? 'measured'
    : 'none'

  const latency: LatencyTelemetrySummary = {
    source: latencySource,
    ...(input.wallSpanMs !== undefined ? { wallSpanMs: input.wallSpanMs } : {}),
    ...(totalActiveDurationMs !== undefined ? { totalActiveDurationMs } : {}),
    ...(totalToolDurationMs !== undefined ? { totalToolDurationMs } : {}),
    ...(toolDurationShare !== undefined ? { toolDurationShare } : {}),
    timedTurnCount: turnDurations.length,
    timedToolCount: toolMetrics.toolDurations.length,
    ...(turnDur.avg !== undefined ? { avgTurnDurationMs: turnDur.avg } : {}),
    ...(turnDur.p50 !== undefined ? { p50TurnDurationMs: turnDur.p50 } : {}),
    ...(turnDur.p95 !== undefined ? { p95TurnDurationMs: turnDur.p95 } : {}),
    ...(turnDur.max !== undefined ? { maxTurnDurationMs: turnDur.max } : {}),
    ...(toolDur.avg !== undefined ? { avgToolDurationMs: toolDur.avg } : {}),
    ...(toolDur.p50 !== undefined ? { p50ToolDurationMs: toolDur.p50 } : {}),
    ...(toolDur.p95 !== undefined ? { p95ToolDurationMs: toolDur.p95 } : {}),
    ...(toolDur.max !== undefined ? { maxToolDurationMs: toolDur.max } : {}),
  }

  return {
    tokens,
    latency,
    turnTrends,
    rankings: {
      uniqueToolCount: toolMetrics.topToolsByFrequency.length,
      avgToolsPerTurn: input.turns.length > 0 ? Number((input.toolCalls.length / input.turns.length).toFixed(1)) : 0,
      totalToolBytes: toolMetrics.totalToolBytes,
      totalPayloadBytes,
      topToolsByFrequency: toolMetrics.topToolsByFrequency,
      slowestToolCalls: toolMetrics.slowestToolCalls,
      heaviestToolCalls: toolMetrics.heaviestToolCalls,
      topTurnsByTokens,
      topTurnsByDuration,
      longestTupleTurns,
      errorHotspots: toolMetrics.errorHotspots,
    },
    resolvedTurnTokens,
    resolvedTurnDurations,
  }
}
