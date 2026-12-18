import type { SessionTraceAnalytics, TraceStepEntry, TurnTraceMetric } from './trace-analytics.js'
import { formatByteSize, type TraceWaterfallData } from './trace-waterfall-model.js'

export type ToolSortKey = 'count' | 'total-ms' | 'avg-ms' | 'bytes'
export type TrendMetricKey = 'tokens' | 'duration' | 'tools'
export type TopCallsTabKey = 'slowest' | 'heaviest' | 'errors'
export type TopTurnsTabKey = 'tuples' | 'tokens' | 'duration'

export type DashboardTokenSource = 'measured' | 'estimated' | 'mixed'

export type DashboardTokenSummary = {
  readonly source: DashboardTokenSource
  readonly total: number
  readonly input?: number
  readonly output?: number
  readonly cachedInput?: number
  readonly cacheCreation?: number
  readonly reasoningSource?: 'measured' | 'estimated'
  readonly reasoningShare?: number
  readonly cacheHitRate?: number
  readonly avgPerTurn: number
  readonly peakTurnTokens: number
  readonly peakTurnNumber: number
  readonly peakContextTokens?: number
  readonly peakContextTurnNumber: number
  readonly peakContextSource: 'measured' | 'estimated'
  readonly contextWindow?: number
  readonly contextWindowRatio?: number
  readonly user: number
  readonly assistant: number
  readonly tool: number
  readonly reasoning: number
  readonly totalPayloadBytes: number
}

export type DashboardLatencySummary = {
  readonly source: 'measured' | 'estimated' | 'none'
  readonly wallSpanMs?: number
  readonly totalActiveDurationMs?: number
  readonly totalToolDurationMs?: number
  readonly toolDurationShare?: number
  readonly avgTurnDurationMs?: number
  readonly p50TurnDurationMs?: number
  readonly p95TurnDurationMs?: number
  readonly maxTurnDurationMs?: number
  readonly avgToolDurationMs?: number
  readonly p50ToolDurationMs?: number
  readonly p95ToolDurationMs?: number
  readonly maxToolDurationMs?: number
}

export type DashboardTurnTrendPoint = {
  readonly turnId: string
  readonly turnNumber: number
  readonly label: string
  readonly promptPreview: string
  readonly tokens: number
  readonly tokenSource: DashboardTokenSource
  readonly durationMs?: number
  readonly durationSource: 'measured' | 'estimated' | 'none'
  readonly toolCount: number
  readonly stepCount: number
  readonly reasoningCount: number
  readonly errorCount: number
  readonly maxConsecutiveTools: number
  readonly isLongestTuple: boolean
  readonly firstStepId?: string
}

export type DashboardToolRankRow = {
  readonly name: string
  readonly count: number
  readonly sharePct: number
  readonly successCount: number
  readonly errorCount: number
  readonly successRate?: number
  readonly timedCount: number
  readonly totalDurationMs?: number
  readonly avgDurationMs?: number
  readonly p50DurationMs?: number
  readonly p95DurationMs?: number
  readonly maxDurationMs?: number
  readonly totalBytes: number
  readonly estimatedTokens: number
  readonly sampleStepId?: string
  readonly sampleTurnId?: string
}

export type DashboardCallRankRow = {
  readonly stepId: string
  readonly turnId: string
  readonly turnNumber: number
  readonly toolName: string
  readonly commandPreview: string
  readonly durationMs?: number
  readonly durationSource?: 'measured' | 'estimated'
  readonly status: string
  readonly exitCode?: number
  readonly isError: boolean
  readonly inputBytes: number
  readonly outputBytes: number
  readonly totalBytes: number
  readonly tokens: number
}

export type DashboardErrorHotspotRow = {
  readonly name: string
  readonly errorCount: number
  readonly totalCount: number
  readonly failureRate: number
  readonly sampleStepId?: string
  readonly sampleTurnId?: string
  readonly sampleTurnNumber?: number
  readonly detail?: string
}

export type DashboardTurnRankRow = {
  readonly turnId: string
  readonly turnNumber: number
  readonly preview: string
  readonly toolCount: number
  readonly stepCount: number
  readonly reasoningCount: number
  readonly maxConsecutiveTools: number
  readonly durationMs?: number
  readonly tokens: number
  readonly tokenSource: DashboardTokenSource
  readonly hasIssue: boolean
  readonly firstStepId?: string
}

export type TraceOverviewDashboardModel = {
  readonly tokens: DashboardTokenSummary
  readonly latency: DashboardLatencySummary
  readonly uniqueToolCount: number
  readonly avgToolsPerTurn: number
  readonly avgReasoningPerTurn: number
  readonly reasoningSharePct?: number
  readonly longestTuple?: DashboardTurnRankRow
  readonly turnTrend: readonly DashboardTurnTrendPoint[]
  readonly toolRows: readonly DashboardToolRankRow[]
  readonly slowestToolCalls: readonly DashboardCallRankRow[]
  readonly heaviestToolCalls: readonly DashboardCallRankRow[]
  readonly errorHotspots: readonly DashboardErrorHotspotRow[]
  readonly longestTupleTurns: readonly DashboardTurnRankRow[]
  readonly topTurnsByTokens: readonly DashboardTurnRankRow[]
  readonly topTurnsByDuration: readonly DashboardTurnRankRow[]
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
}

function asFinite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function asPositiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.round(value) : undefined
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function computePercentile(sortedAsc: readonly number[], p: number): number | undefined {
  if (sortedAsc.length === 0) return undefined
  if (sortedAsc.length === 1) return sortedAsc[0]
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil(p * sortedAsc.length) - 1))
  return sortedAsc[idx]
}

function computeMean(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined
  let sum = 0
  for (const v of values) sum += v
  return Math.round(sum / values.length)
}

function resolveFirstStepByTurn(
  steps: readonly TraceStepEntry[],
  waterfall?: TraceWaterfallData,
): Map<string, string> {
  const map = new Map<string, string>()
  if (waterfall) {
    for (const entry of waterfall.entries) {
      if (!map.has(entry.turnId)) map.set(entry.turnId, entry.stepId)
    }
  }
  for (const step of steps) {
    if (!map.has(step.turnId)) map.set(step.turnId, step.stepId)
  }
  return map
}

function resolveTurnNumberFromRecord(rec: Record<string, unknown>, fallback: number): number {
  const explicitNum = asPositiveInt(rec.turnNumber)
  if (explicitNum !== undefined) return explicitNum
  const explicitIdx = asFinite(rec.turnIndex)
  if (explicitIdx !== undefined) return explicitIdx >= 1 ? Math.round(explicitIdx) : Math.round(explicitIdx) + 1
  return fallback
}

function normalizeTokenSource(value: unknown, fallback: DashboardTokenSource): DashboardTokenSource {
  if (value === 'measured' || value === 'estimated' || value === 'mixed') return value
  return fallback
}

function computeConsecutiveToolStreak(steps: readonly TraceStepEntry[]): number {
  let maxStreak = 0
  let streak = 0
  for (const step of steps) {
    if (step.kind === 'tool') {
      streak += 1
      if (streak > maxStreak) maxStreak = streak
    } else if (step.kind !== 'reasoning') {
      streak = 0
    }
  }
  return maxStreak
}

function estimateBytes(chars: number): number {
  return Math.max(0, Math.round(chars * 1.15))
}

function resolveTokensSummary(
  analytics: SessionTraceAnalytics,
  rawRankings: Record<string, unknown> | undefined,
  turnTokensList: readonly { readonly turnNumber: number; readonly tokens: number }[],
): DashboardTokenSummary {
  const rawTokens = asRecord(analytics.tokens) ?? {}
  const source = normalizeTokenSource(rawTokens.source, 'estimated')
  const total = analytics.tokens.total
  const input = asFinite(rawTokens.input)
  const output = asFinite(rawTokens.output)
  const cachedInput = asFinite(rawTokens.cachedInput) ?? asFinite(rawTokens.cache)
  const cacheCreation = asFinite(rawTokens.cacheCreation)
  const reasoningSource = rawTokens.reasoningSource === 'measured' || rawTokens.reasoningSource === 'estimated'
    ? rawTokens.reasoningSource
    : undefined
  let reasoningShare = asFinite(rawTokens.reasoningShare)
  if (reasoningShare !== undefined && reasoningShare > 1) {
    reasoningShare = Math.min(1, reasoningShare / 100)
  }

  let cacheHitRate = asFinite(rawTokens.cacheHitRate)
  if (cacheHitRate !== undefined && cacheHitRate > 1) {
    cacheHitRate = Math.min(1, cacheHitRate / 100)
  }
  if (cacheHitRate === undefined && cachedInput !== undefined && cachedInput > 0 && input !== undefined && input > 0) {
    const denom = cachedInput <= input ? input : input + cachedInput
    cacheHitRate = denom > 0 ? Math.min(1, Math.max(0, cachedInput / denom)) : undefined
  }

  let peakTurnTokens = asFinite(rawTokens.peakTurnTokens) ?? 0
  let peakTurnNumber = 0
  const rawPeakIdx = asPositiveInt(rawTokens.peakTurnIndex)
  if (rawPeakIdx !== undefined && peakTurnTokens > 0) {
    peakTurnNumber = rawPeakIdx
  } else {
    for (const item of turnTokensList) {
      if (item.tokens >= peakTurnTokens) {
        peakTurnTokens = item.tokens
        peakTurnNumber = item.turnNumber
      }
    }
  }

  const avgPerTurn = asFinite(rawTokens.avgPerTurn)
    ?? (analytics.turnCount > 0 ? Math.round(total / analytics.turnCount) : 0)

  const peakContextTokens = asFinite(rawTokens.peakContextTokens)
  const peakContextTurnNumber = asPositiveInt(rawTokens.peakContextTurnIndex) ?? peakTurnNumber
  const peakContextSource: 'measured' | 'estimated' = rawTokens.peakContextSource === 'measured'
      || rawTokens.peakContextSource === 'estimated'
    ? rawTokens.peakContextSource
    : (source === 'estimated' ? 'estimated' : 'measured')
  const contextWindow = asFinite(rawTokens.contextWindow)
  let contextWindowRatio = asFinite(rawTokens.contextWindowRatio)
  if (contextWindowRatio !== undefined && contextWindowRatio > 1) {
    contextWindowRatio = Math.min(1, contextWindowRatio / 100)
  }
  if (contextWindowRatio === undefined && contextWindow && contextWindow > 0) {
    const peak = peakContextTokens ?? peakTurnTokens
    if (peak > 0) contextWindowRatio = Math.min(1, peak / contextWindow)
  }

  const totalPayloadBytes = asFinite(rawRankings?.totalPayloadBytes)
    ?? analytics.steps.reduce((acc, s) => acc + estimateBytes(s.charCount), 0)

  return {
    source,
    total,
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(cachedInput !== undefined ? { cachedInput } : {}),
    ...(cacheCreation !== undefined ? { cacheCreation } : {}),
    ...(reasoningSource ? { reasoningSource } : {}),
    ...(reasoningShare !== undefined ? { reasoningShare } : {}),
    ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
    avgPerTurn,
    peakTurnTokens,
    peakTurnNumber,
    ...(peakContextTokens !== undefined ? { peakContextTokens } : {}),
    peakContextTurnNumber,
    peakContextSource,
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(contextWindowRatio !== undefined ? { contextWindowRatio } : {}),
    user: analytics.tokens.user,
    assistant: analytics.tokens.assistant,
    tool: analytics.tokens.tool,
    reasoning: analytics.tokens.reasoning,
    totalPayloadBytes,
  }
}

function resolveLatencySummary(analytics: SessionTraceAnalytics): DashboardLatencySummary {
  const rawAnalytics = asRecord(analytics)
  const ext = asRecord(rawAnalytics?.latency)
  if (ext) {
    const src = ext.source === 'measured' || ext.source === 'estimated' || ext.source === 'none'
      ? ext.source
      : 'none'
    const wallSpanMs = asFinite(ext.wallSpanMs)
    const totalActiveDurationMs = asFinite(ext.totalActiveDurationMs) ?? wallSpanMs ?? analytics.durationMs
    const totalToolDurationMs = asFinite(ext.totalToolDurationMs)
    let toolDurationShare = asFinite(ext.toolDurationShare)
    if (toolDurationShare !== undefined && toolDurationShare > 1) {
      toolDurationShare = Math.min(1, toolDurationShare / 100)
    }
    return {
      source: src,
      ...(wallSpanMs !== undefined ? { wallSpanMs } : {}),
      ...(totalActiveDurationMs !== undefined ? { totalActiveDurationMs } : {}),
      ...(totalToolDurationMs !== undefined ? { totalToolDurationMs } : {}),
      ...(toolDurationShare !== undefined ? { toolDurationShare } : {}),
      ...(asFinite(ext.avgTurnDurationMs) !== undefined ? { avgTurnDurationMs: asFinite(ext.avgTurnDurationMs) } : {}),
      ...(asFinite(ext.p50TurnDurationMs) !== undefined ? { p50TurnDurationMs: asFinite(ext.p50TurnDurationMs) } : {}),
      ...(asFinite(ext.p95TurnDurationMs) !== undefined ? { p95TurnDurationMs: asFinite(ext.p95TurnDurationMs) } : {}),
      ...(asFinite(ext.maxTurnDurationMs) !== undefined ? { maxTurnDurationMs: asFinite(ext.maxTurnDurationMs) } : {}),
      ...(asFinite(ext.avgToolDurationMs) !== undefined ? { avgToolDurationMs: asFinite(ext.avgToolDurationMs) } : {}),
      ...(asFinite(ext.p50ToolDurationMs) !== undefined ? { p50ToolDurationMs: asFinite(ext.p50ToolDurationMs) } : {}),
      ...(asFinite(ext.p95ToolDurationMs) !== undefined ? { p95ToolDurationMs: asFinite(ext.p95ToolDurationMs) } : {}),
      ...(asFinite(ext.maxToolDurationMs) !== undefined ? { maxToolDurationMs: asFinite(ext.maxToolDurationMs) } : {}),
    }
  }

  const turnDurations = analytics.turns
    .map(t => t.durationMs)
    .filter((d): d is number => d !== undefined && Number.isFinite(d) && d >= 0)
    .sort((a, b) => a - b)

  const toolDurations = analytics.steps
    .filter(s => s.kind === 'tool' && s.durationMs !== undefined && Number.isFinite(s.durationMs) && s.durationMs >= 0)
    .map(s => s.durationMs!)
    .sort((a, b) => a - b)

  const totalToolDurationMs = toolDurations.length > 0
    ? toolDurations.reduce((acc, v) => acc + v, 0)
    : undefined
  const totalActiveDurationMs = turnDurations.length > 0
    ? turnDurations.reduce((acc, v) => acc + v, 0)
    : analytics.durationMs
  const toolDurationShare = totalToolDurationMs !== undefined && totalActiveDurationMs && totalActiveDurationMs > 0
    ? Math.min(1, totalToolDurationMs / totalActiveDurationMs)
    : undefined

  const source = turnDurations.length > 0 || toolDurations.length > 0
    ? 'measured'
    : totalActiveDurationMs !== undefined
    ? 'estimated'
    : 'none'

  return {
    source,
    ...(totalActiveDurationMs !== undefined ? { totalActiveDurationMs } : {}),
    ...(totalToolDurationMs !== undefined ? { totalToolDurationMs } : {}),
    ...(toolDurationShare !== undefined ? { toolDurationShare } : {}),
    ...(computeMean(turnDurations) !== undefined
      ? { avgTurnDurationMs: computeMean(turnDurations) }
      : analytics.avgTurnDurationMs !== undefined
      ? { avgTurnDurationMs: analytics.avgTurnDurationMs }
      : {}),
    ...(computePercentile(turnDurations, 0.5) !== undefined
      ? { p50TurnDurationMs: computePercentile(turnDurations, 0.5) }
      : {}),
    ...(computePercentile(turnDurations, 0.95) !== undefined
      ? { p95TurnDurationMs: computePercentile(turnDurations, 0.95) }
      : {}),
    ...(turnDurations.length > 0 ? { maxTurnDurationMs: turnDurations[turnDurations.length - 1] } : {}),
    ...(computeMean(toolDurations) !== undefined ? { avgToolDurationMs: computeMean(toolDurations) } : {}),
    ...(computePercentile(toolDurations, 0.5) !== undefined
      ? { p50ToolDurationMs: computePercentile(toolDurations, 0.5) }
      : {}),
    ...(computePercentile(toolDurations, 0.95) !== undefined
      ? { p95ToolDurationMs: computePercentile(toolDurations, 0.95) }
      : {}),
    ...(toolDurations.length > 0 ? { maxToolDurationMs: toolDurations[toolDurations.length - 1] } : {}),
  }
}

function buildFallbackTurnRankRows(
  analytics: SessionTraceAnalytics,
  stepsByTurn: Map<string, TraceStepEntry[]>,
  firstStepByTurn: Map<string, string>,
  defaultTokenSource: DashboardTokenSource,
): DashboardTurnRankRow[] {
  return analytics.turns.map((turn: TurnTraceMetric) => {
    const turnSteps = stepsByTurn.get(turn.turnId) ?? []
    return {
      turnId: turn.turnId,
      turnNumber: turn.turnNumber,
      preview: turn.promptPreview,
      toolCount: turn.toolCount,
      stepCount: turnSteps.length + turn.messageCount,
      reasoningCount: turn.reasoningCount,
      maxConsecutiveTools: computeConsecutiveToolStreak(turnSteps),
      ...(turn.durationMs !== undefined ? { durationMs: turn.durationMs } : {}),
      tokens: turn.turnTokens,
      tokenSource: defaultTokenSource,
      hasIssue: turn.hasIssue,
      ...(firstStepByTurn.get(turn.turnId) ? { firstStepId: firstStepByTurn.get(turn.turnId) } : {}),
    }
  })
}

function parseExternalTurnRankRows(
  rawList: unknown,
  firstStepByTurn: Map<string, string>,
  fallbackSource: DashboardTokenSource,
): DashboardTurnRankRow[] | undefined {
  if (!Array.isArray(rawList)) return undefined
  const rows: DashboardTurnRankRow[] = []
  for (let i = 0; i < rawList.length; i += 1) {
    const rec = asRecord(rawList[i])
    if (!rec) continue
    const turnId = asString(rec.turnId)
    if (!turnId) continue
    const turnNumber = resolveTurnNumberFromRecord(rec, i + 1)
    const durationMs = asFinite(rec.durationMs)
    const firstStepId = asString(rec.firstStepId) ?? firstStepByTurn.get(turnId)
    rows.push({
      turnId,
      turnNumber,
      preview: asString(rec.preview) ?? asString(rec.promptPreview) ?? asString(rec.label) ?? '',
      toolCount: asFinite(rec.toolCount) ?? 0,
      stepCount: asFinite(rec.stepCount) ?? 0,
      reasoningCount: asFinite(rec.reasoningCount) ?? 0,
      maxConsecutiveTools: asFinite(rec.maxConsecutiveTools) ?? 0,
      ...(durationMs !== undefined ? { durationMs } : {}),
      tokens: asFinite(rec.tokens) ?? asFinite(rec.turnTokens) ?? 0,
      tokenSource: normalizeTokenSource(rec.tokenSource, fallbackSource),
      hasIssue: Boolean(rec.hasIssue) || (asFinite(rec.errorCount) ?? 0) > 0,
      ...(firstStepId ? { firstStepId } : {}),
    })
  }
  return rows
}

function parseExternalCallRows(rawList: unknown): DashboardCallRankRow[] | undefined {
  if (!Array.isArray(rawList)) return undefined
  const rows: DashboardCallRankRow[] = []
  for (let i = 0; i < rawList.length; i += 1) {
    const rec = asRecord(rawList[i])
    if (!rec) continue
    const stepId = asString(rec.stepId)
    const turnId = asString(rec.turnId)
    if (!stepId || !turnId) continue
    const status = asString(rec.status) ?? 'completed'
    const inputBytes = asFinite(rec.inputBytes) ?? 0
    const outputBytes = asFinite(rec.outputBytes) ?? 0
    const totalBytes = asFinite(rec.totalBytes) ?? (inputBytes + outputBytes)
    const durationMs = asFinite(rec.durationMs)
    const durationSource = rec.durationSource === 'measured' || rec.durationSource === 'estimated'
      ? rec.durationSource
      : undefined
    const exitCode = typeof rec.exitCode === 'number' && Number.isFinite(rec.exitCode) ? rec.exitCode : undefined
    rows.push({
      stepId,
      turnId,
      turnNumber: resolveTurnNumberFromRecord(rec, 1),
      toolName: asString(rec.toolName) ?? asString(rec.name) ?? 'tool',
      commandPreview: asString(rec.commandPreview) ?? asString(rec.preview) ?? '',
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(durationSource ? { durationSource } : {}),
      status,
      ...(exitCode !== undefined ? { exitCode } : {}),
      isError: status === 'failed' || status === 'declined' || status === 'error',
      inputBytes,
      outputBytes,
      totalBytes,
      tokens: asFinite(rec.totalTokens) ?? asFinite(rec.estimatedTokens) ?? 0,
    })
  }
  return rows
}

/**
 * Resolve complete Trace Overview Dashboard view model.
 * Consumes Track B (`trace-rankings`) enriched fields directly when attached to `analytics`,
 * and falls back gracefully to deriving all rankings, percentiles, and tuple chains from
 * base `SessionTraceAnalytics` so the UI works seamlessly on both legacy and enriched payloads.
 */
export function resolveTraceOverviewDashboardModel(
  analytics: SessionTraceAnalytics,
  waterfall?: TraceWaterfallData,
): TraceOverviewDashboardModel {
  const rawAnalytics = asRecord(analytics) ?? {}
  const rawRankings = asRecord(rawAnalytics.rankings)
  const firstStepByTurn = resolveFirstStepByTurn(analytics.steps, waterfall)

  const stepsByTurn = new Map<string, TraceStepEntry[]>()
  for (const step of analytics.steps) {
    const bucket = stepsByTurn.get(step.turnId)
    if (bucket) bucket.push(step)
    else stepsByTurn.set(step.turnId, [step])
  }

  const baseTokenSource = normalizeTokenSource(asRecord(analytics.tokens)?.source, 'estimated')
  const fallbackTurns = buildFallbackTurnRankRows(analytics, stepsByTurn, firstStepByTurn, baseTokenSource)

  // Turn trend points (`turnTrends` from Track B contract)
  let turnTrend: DashboardTurnTrendPoint[]
  const rawTrend = rawAnalytics.turnTrends ?? rawAnalytics.turnTrend ?? rawRankings?.turnTrends
  if (Array.isArray(rawTrend) && rawTrend.length > 0) {
    turnTrend = rawTrend
      .map((item, idx): DashboardTurnTrendPoint | undefined => {
        const rec = asRecord(item)
        if (!rec) return undefined
        const turnId = asString(rec.turnId)
        if (!turnId) return undefined
        const turnNumber = resolveTurnNumberFromRecord(rec, idx + 1)
        const durationMs = asFinite(rec.durationMs)
        const durationSource = rec.durationSource === 'measured' || rec.durationSource === 'estimated'
          ? rec.durationSource
          : durationMs !== undefined
          ? 'measured'
          : 'none'
        const firstStepId = asString(rec.firstStepId) ?? firstStepByTurn.get(turnId)
        return {
          turnId,
          turnNumber,
          label: asString(rec.label) ?? `#${turnNumber}`,
          promptPreview: asString(rec.promptPreview) ?? asString(rec.preview) ?? '',
          tokens: asFinite(rec.tokens) ?? 0,
          tokenSource: normalizeTokenSource(rec.tokenSource, baseTokenSource),
          ...(durationMs !== undefined ? { durationMs } : {}),
          durationSource,
          toolCount: asFinite(rec.toolCount) ?? 0,
          stepCount: asFinite(rec.stepCount) ?? 0,
          reasoningCount: asFinite(rec.reasoningCount) ?? 0,
          errorCount: asFinite(rec.errorCount) ?? 0,
          maxConsecutiveTools: asFinite(rec.maxConsecutiveTools) ?? 0,
          isLongestTuple: Boolean(rec.isLongestTuple),
          ...(firstStepId ? { firstStepId } : {}),
        }
      })
      .filter((p): p is DashboardTurnTrendPoint => p !== undefined)
  } else {
    const longestId = [...fallbackTurns]
      .sort((a, b) =>
        b.maxConsecutiveTools - a.maxConsecutiveTools
        || b.toolCount - a.toolCount
        || b.stepCount - a.stepCount
      )[0]?.turnId
    turnTrend = fallbackTurns.map((t, idx) => ({
      turnId: t.turnId,
      turnNumber: t.turnNumber,
      label: `#${t.turnNumber}`,
      promptPreview: t.preview,
      tokens: t.tokens,
      tokenSource: t.tokenSource,
      ...(t.durationMs !== undefined ? { durationMs: t.durationMs } : {}),
      durationSource: t.durationMs !== undefined ? 'measured' : 'none',
      toolCount: t.toolCount,
      stepCount: t.stepCount,
      reasoningCount: t.reasoningCount,
      errorCount: analytics.turns[idx]?.toolErrorCount ?? 0,
      maxConsecutiveTools: t.maxConsecutiveTools,
      isLongestTuple: Boolean(longestId && t.turnId === longestId && t.toolCount > 0),
      ...(t.firstStepId ? { firstStepId: t.firstStepId } : {}),
    }))
  }

  const tokens = resolveTokensSummary(
    analytics,
    rawRankings,
    turnTrend.map(p => ({ turnNumber: p.turnNumber, tokens: p.tokens })),
  )
  const latency = resolveLatencySummary(analytics)

  // Tool leaderboard rows
  let toolRows: DashboardToolRankRow[]
  const rawTools = rawRankings?.topToolsByFrequency
  const totalToolCalls = Math.max(1, analytics.toolCallCount)
  if (Array.isArray(rawTools) && rawTools.length > 0) {
    toolRows = rawTools
      .map((item): DashboardToolRankRow | undefined => {
        const rec = asRecord(item)
        if (!rec) return undefined
        const name = asString(rec.name)
        if (!name) return undefined
        const count = asFinite(rec.count) ?? 0
        const successCount = asFinite(rec.successCount) ?? 0
        const errorCount = asFinite(rec.errorCount) ?? 0
        let successRate = asFinite(rec.successRate)
        if (successRate !== undefined && successRate <= 1 && (successCount > 0 || errorCount > 0)) {
          successRate = Math.round(successRate * 100)
        }
        const totalDurationMs = asFinite(rec.totalDurationMs)
        const avgDurationMs = asFinite(rec.avgDurationMs)
        const p50DurationMs = asFinite(rec.p50DurationMs)
        const p95DurationMs = asFinite(rec.p95DurationMs)
        const maxDurationMs = asFinite(rec.maxDurationMs)
        const sampleStepId = asString(rec.sampleStepId)
        const sampleTurnId = asString(rec.sampleTurnId)
        return {
          name,
          count,
          sharePct: asFinite(rec.sharePct) ?? Math.round((count / totalToolCalls) * 100),
          successCount,
          errorCount,
          ...(successRate !== undefined ? { successRate } : {}),
          timedCount: asFinite(rec.timedCount) ?? 0,
          ...(totalDurationMs !== undefined ? { totalDurationMs } : {}),
          ...(avgDurationMs !== undefined ? { avgDurationMs } : {}),
          ...(p50DurationMs !== undefined ? { p50DurationMs } : {}),
          ...(p95DurationMs !== undefined ? { p95DurationMs } : {}),
          ...(maxDurationMs !== undefined ? { maxDurationMs } : {}),
          totalBytes: asFinite(rec.totalBytes) ?? 0,
          estimatedTokens: asFinite(rec.estimatedTokens) ?? 0,
          ...(sampleStepId ? { sampleStepId } : {}),
          ...(sampleTurnId ? { sampleTurnId } : {}),
        }
      })
      .filter((r): r is DashboardToolRankRow => r !== undefined)
  } else {
    const durationsByTool = new Map<string, number[]>()
    const sampleStepByTool = new Map<string, { stepId: string; turnId: string }>()
    for (const step of analytics.steps) {
      if (step.kind !== 'tool') continue
      if (!sampleStepByTool.has(step.name)) {
        sampleStepByTool.set(step.name, { stepId: step.stepId, turnId: step.turnId })
      }
      if (step.durationMs !== undefined) {
        const list = durationsByTool.get(step.name)
        if (list) list.push(step.durationMs)
        else durationsByTool.set(step.name, [step.durationMs])
      }
    }
    toolRows = analytics.tools.map(tool => {
      const durs = (durationsByTool.get(tool.name) ?? []).slice().sort((a, b) => a - b)
      const completed = tool.successCount + tool.errorCount
      const totalDurationMs = durs.length > 0 ? durs.reduce((acc, v) => acc + v, 0) : undefined
      const avgDurationMs = computeMean(durs)
      const p50DurationMs = computePercentile(durs, 0.5)
      const p95DurationMs = computePercentile(durs, 0.95)
      const maxDurationMs = durs.length > 0 ? durs[durs.length - 1] : undefined
      const sample = sampleStepByTool.get(tool.name)
      return {
        name: tool.name,
        count: tool.count,
        sharePct: tool.sharePct,
        successCount: tool.successCount,
        errorCount: tool.errorCount,
        ...(completed > 0 ? { successRate: Math.round((tool.successCount / completed) * 100) } : {}),
        timedCount: durs.length,
        ...(totalDurationMs !== undefined ? { totalDurationMs } : {}),
        ...(avgDurationMs !== undefined ? { avgDurationMs } : {}),
        ...(p50DurationMs !== undefined ? { p50DurationMs } : {}),
        ...(p95DurationMs !== undefined ? { p95DurationMs } : {}),
        ...(maxDurationMs !== undefined ? { maxDurationMs } : {}),
        totalBytes: estimateBytes(tool.totalChars),
        estimatedTokens: tool.estTokens,
        ...(sample ? { sampleStepId: sample.stepId, sampleTurnId: sample.turnId } : {}),
      }
    })
  }

  // Fallback tool call entries
  const fallbackToolCalls: DashboardCallRankRow[] = analytics.steps
    .filter(s => s.kind === 'tool')
    .map(step => {
      const totalBytes = estimateBytes(step.charCount)
      return {
        stepId: step.stepId,
        turnId: step.turnId,
        turnNumber: step.turnNumber,
        toolName: step.name,
        commandPreview: step.preview,
        ...(step.durationMs !== undefined ? { durationMs: step.durationMs, durationSource: 'measured' as const } : {}),
        status: step.state ?? (step.isError ? 'failed' : 'completed'),
        ...(step.exitCode !== undefined ? { exitCode: step.exitCode } : {}),
        isError: step.isError,
        inputBytes: Math.round(totalBytes * 0.25),
        outputBytes: Math.round(totalBytes * 0.75),
        totalBytes,
        tokens: step.estTokens,
      }
    })

  const slowestToolCalls = parseExternalCallRows(rawRankings?.slowestToolCalls)
    ?? [...fallbackToolCalls]
      .filter(c => c.durationMs !== undefined)
      .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0) || b.totalBytes - a.totalBytes)
      .slice(0, 15)

  const heaviestToolCalls = parseExternalCallRows(rawRankings?.heaviestToolCalls)
    ?? [...fallbackToolCalls]
      .sort((a, b) => b.totalBytes - a.totalBytes || b.tokens - a.tokens)
      .slice(0, 15)

  // Error hotspots
  let errorHotspots: DashboardErrorHotspotRow[]
  const rawErrors = rawRankings?.errorHotspots
  if (Array.isArray(rawErrors)) {
    errorHotspots = rawErrors
      .map((item): DashboardErrorHotspotRow | undefined => {
        const rec = asRecord(item)
        if (!rec) return undefined
        const name = asString(rec.name) ?? asString(rec.toolName)
        if (!name) return undefined
        const errorCount = asFinite(rec.errorCount) ?? 0
        const totalCount = asFinite(rec.totalCount) ?? asFinite(rec.count) ?? errorCount
        let failureRate = asFinite(rec.failureRate) ?? (totalCount > 0 ? errorCount / totalCount : 0)
        if (failureRate > 1) failureRate = Math.min(1, failureRate / 100)
        const sampleStepId = asString(rec.sampleStepId)
        const sampleTurnId = asString(rec.sampleTurnId)
        const sampleTurnNumber = asPositiveInt(rec.sampleTurnIndex)
        const detail = asString(rec.lastErrorPreview) ?? asString(rec.detail)
        return {
          name,
          errorCount,
          totalCount,
          failureRate,
          ...(sampleStepId ? { sampleStepId } : {}),
          ...(sampleTurnId ? { sampleTurnId } : {}),
          ...(sampleTurnNumber !== undefined ? { sampleTurnNumber } : {}),
          ...(detail ? { detail } : {}),
        }
      })
      .filter((e): e is DashboardErrorHotspotRow => e !== undefined && e.errorCount > 0)
  } else {
    const errStepByTool = new Map<string, TraceStepEntry>()
    for (const step of analytics.steps) {
      if (step.kind === 'tool' && step.isError && !errStepByTool.has(step.name)) {
        errStepByTool.set(step.name, step)
      }
    }
    errorHotspots = toolRows
      .filter(t => t.errorCount > 0)
      .sort((a, b) =>
        b.errorCount - a.errorCount || (b.errorCount / Math.max(1, b.count)) - (a.errorCount / Math.max(1, a.count))
      )
      .map(t => {
        const sample = errStepByTool.get(t.name)
        return {
          name: t.name,
          errorCount: t.errorCount,
          totalCount: t.count,
          failureRate: t.count > 0 ? t.errorCount / t.count : 0,
          ...(sample
            ? {
              sampleStepId: sample.stepId,
              sampleTurnId: sample.turnId,
              sampleTurnNumber: sample.turnNumber,
              detail: sample.preview,
            }
            : {}),
        }
      })
  }

  // Turn leaderboards
  const longestTupleTurns = parseExternalTurnRankRows(rawRankings?.longestTupleTurns, firstStepByTurn, baseTokenSource)
    ?? [...fallbackTurns]
      .filter(t => t.toolCount > 0 || t.stepCount > 1)
      .sort((a, b) =>
        b.maxConsecutiveTools - a.maxConsecutiveTools
        || b.toolCount - a.toolCount
        || b.stepCount - a.stepCount
        || (b.durationMs ?? 0) - (a.durationMs ?? 0)
      )
      .slice(0, 12)

  const topTurnsByTokens = parseExternalTurnRankRows(rawRankings?.topTurnsByTokens, firstStepByTurn, baseTokenSource)
    ?? [...fallbackTurns]
      .sort((a, b) => b.tokens - a.tokens || b.stepCount - a.stepCount)
      .slice(0, 12)

  const topTurnsByDuration =
    parseExternalTurnRankRows(rawRankings?.topTurnsByDuration, firstStepByTurn, baseTokenSource)
      ?? [...fallbackTurns]
        .filter(t => t.durationMs !== undefined)
        .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0) || b.tokens - a.tokens)
        .slice(0, 12)

  const turnCount = Math.max(1, analytics.turnCount)
  const uniqueToolCount = asFinite(rawRankings?.uniqueToolCount) ?? toolRows.length
  const rawAvgTools = asFinite(rawRankings?.avgToolsPerTurn) ?? (analytics.toolCallCount / turnCount)
  const avgToolsPerTurn = roundOneDecimal(rawAvgTools)
  const avgReasoningPerTurn = roundOneDecimal(analytics.reasoningCount / turnCount)

  const reasoningSharePct = tokens.reasoningShare !== undefined
    ? Math.min(100, Math.round(tokens.reasoningShare * 100))
    : tokens.total > 0 && tokens.reasoning > 0
    ? Math.min(100, Math.round((tokens.reasoning / tokens.total) * 100))
    : undefined

  return {
    tokens,
    latency,
    uniqueToolCount,
    avgToolsPerTurn,
    avgReasoningPerTurn,
    ...(reasoningSharePct !== undefined ? { reasoningSharePct } : {}),
    ...(longestTupleTurns[0] ? { longestTuple: longestTupleTurns[0] } : {}),
    turnTrend,
    toolRows,
    slowestToolCalls,
    heaviestToolCalls,
    errorHotspots,
    longestTupleTurns,
    topTurnsByTokens,
    topTurnsByDuration,
  }
}

export function sortToolRankRows(
  rows: readonly DashboardToolRankRow[],
  sortBy: ToolSortKey,
): DashboardToolRankRow[] {
  const copy = [...rows]
  copy.sort((a, b) => {
    if (sortBy === 'total-ms') {
      return (b.totalDurationMs ?? -1) - (a.totalDurationMs ?? -1) || b.count - a.count || a.name.localeCompare(b.name)
    }
    if (sortBy === 'avg-ms') {
      return (b.avgDurationMs ?? -1) - (a.avgDurationMs ?? -1) || b.count - a.count || a.name.localeCompare(b.name)
    }
    if (sortBy === 'bytes') {
      return b.totalBytes - a.totalBytes || b.estimatedTokens - a.estimatedTokens || a.name.localeCompare(b.name)
    }
    return b.count - a.count || (b.totalDurationMs ?? 0) - (a.totalDurationMs ?? 0) || a.name.localeCompare(b.name)
  })
  return copy
}

export function roundOneDecimal(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Number(value.toFixed(1))
}

export function formatOneDecimal(value: number): string {
  return String(roundOneDecimal(value))
}

export function formatPercentRatio(ratio: number | undefined): string | undefined {
  if (ratio === undefined || !Number.isFinite(ratio)) return undefined
  const clamped = Math.min(1, Math.max(0, ratio))
  return `${Math.round(clamped * 100)}%`
}

export function formatBytesShort(bytes: number): string {
  return formatByteSize(Math.max(0, Math.round(bytes)))
}
