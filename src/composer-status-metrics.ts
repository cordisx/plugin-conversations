import type { CordisXSessionProjection, CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import { useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { active, key, type Ref } from './session.js'
import { estimateTextTokens } from './trace-analytics.js'
import {
  type RawUsageReading,
  readMeasuredDurationMs,
  readNormalizedUsage,
  readTimestampMs,
  resolveTurnDuration,
  resolveUsageTotal,
} from './trace-telemetry.js'

export type ComposerStatusMetricSource = 'live' | 'measured' | 'estimated'

export type ComposerTokenRateSample = {
  readonly timestampMs: number
  readonly rateTokensPerSec: number
}

export type ComposerStatusMetrics = {
  readonly turnCount: number
  readonly toolCallCount: number
  readonly reasoningStepCount: number
  readonly activeTurnId?: string
  readonly isStreaming: boolean
  readonly outputTokensPerSec?: number
  readonly outputRateSource?: ComposerStatusMetricSource
  readonly lastTurnOutputTokensPerSec?: number
  readonly rolling60sTokensPerSec?: number
  readonly sessionAvgTokensPerSec?: number
  readonly rateSampleHistory?: readonly number[]
  readonly turnDurationMs?: number
  readonly turnDurationSource?: ComposerStatusMetricSource
  readonly turnDurationReasoningMs?: number
  readonly turnDurationToolMs?: number
  readonly sessionTotalDurationMs?: number
  readonly sessionAvgDurationMs?: number
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cachedInputTokens?: number
  readonly totalTokens?: number
  readonly contextWindow?: number
  readonly contextUsedTokens?: number
  readonly contextUsageRatio?: number
  readonly tokenSource?: 'measured' | 'estimated'
  readonly latestTurnOutputTokens?: number
  readonly latestTurnDurationMs?: number
  readonly lastUpdatedAtMs?: number
}

export type LiveTurnStreamObservation = {
  readonly turnKey: string
  readonly startedAtMs: number
  readonly firstOutputAtMs?: number
  readonly baselineOutputTokens: number
}

const LIVE_TICK_INTERVAL_MS = 500
const MIN_RATE_ELAPSED_MS = 250
const MAX_FALLBACK_TURN_SPAN_MS = 4 * 3_600_000
export const ROLLING_RATE_WINDOW_MS = 60_000
const MAX_RATE_SAMPLES = 60
const MIN_SAMPLE_INTERVAL_MS = 850

function normalizeEpochMs(ts: number | undefined): number | undefined {
  if (ts === undefined || !Number.isFinite(ts) || ts <= 0) return undefined
  // Normalize Unix epoch seconds (e.g. 1_700_000_000) to milliseconds.
  if (ts >= 1_000_000_000 && ts < 100_000_000_000) return ts * 1000
  return ts
}

function readNormalizedTimestampMs(obj: unknown, keys: readonly string[]): number | undefined {
  return normalizeEpochMs(readTimestampMs(obj, keys))
}

function isToolItem(item: CordisXTaskContentItem): boolean {
  if (item.kind === 'tool') return true
  const activity = Reflect.get(item, 'activity')
  return Boolean(activity && typeof activity === 'object' && Reflect.get(activity, 'kind') === 'tool')
}

function isReasoningItem(item: CordisXTaskContentItem): boolean {
  if (item.kind === 'reasoning') return true
  const activity = Reflect.get(item, 'activity')
  return Boolean(activity && typeof activity === 'object' && String(Reflect.get(activity, 'kind')) === 'reasoning')
}

function isAssistantOutputItem(item: CordisXTaskContentItem): boolean {
  if (item.kind === 'assistant-message' || item.kind === 'reasoning') return true
  const activity = Reflect.get(item, 'activity')
  return Boolean(activity && typeof activity === 'object' && String(Reflect.get(activity, 'kind')) === 'reasoning')
}

function estimateTurnOutputTokens(turn: CordisXTurnProjection): number {
  let total = 0
  for (const item of turn.items) {
    if (isAssistantOutputItem(item) && item.text) {
      total += estimateTextTokens(item.text)
    }
  }
  return total
}

function estimateTurnAllTokens(turn: CordisXTurnProjection): number {
  let total = 0
  for (const item of turn.items) {
    if (item.text) total += estimateTextTokens(item.text)
  }
  return total
}

function findTurnStartTimestampMs(turn: CordisXTurnProjection): number | undefined {
  const direct = readNormalizedTimestampMs(turn, ['startedAt', 'createdAt', 'timestamp'])
  if (direct !== undefined) return direct
  let earliest: number | undefined
  for (const item of turn.items) {
    const ts = readNormalizedTimestampMs(item, ['startedAt', 'createdAt', 'timestamp'])
    if (ts !== undefined) {
      earliest = earliest === undefined ? ts : Math.min(earliest, ts)
    }
  }
  return earliest
}

function findTurnEndTimestampMs(turn: CordisXTurnProjection): number | undefined {
  const direct = readNormalizedTimestampMs(turn, ['completedAt', 'finishedAt', 'updatedAt'])
  if (direct !== undefined) return direct
  let latest: number | undefined
  for (const item of turn.items) {
    const ts = readNormalizedTimestampMs(item, ['completedAt', 'finishedAt', 'updatedAt', 'timestamp', 'createdAt'])
    if (ts !== undefined) {
      latest = latest === undefined ? ts : Math.max(latest, ts)
    }
  }
  return latest
}

function readTurnOutputTokens(turn: CordisXTurnProjection): {
  readonly tokens?: number
  readonly source?: 'measured' | 'estimated'
} {
  const usage = readNormalizedUsage(turn)
  if (usage?.output !== undefined && usage.output > 0) {
    return { tokens: usage.output, source: 'measured' }
  }
  let itemMeasuredOutput = 0
  for (const item of turn.items) {
    const itemUsage = readNormalizedUsage(item)
    if (itemUsage?.output !== undefined && itemUsage.output > 0) {
      itemMeasuredOutput += itemUsage.output
    }
  }
  if (itemMeasuredOutput > 0) {
    return { tokens: itemMeasuredOutput, source: 'measured' }
  }
  const estimated = estimateTurnOutputTokens(turn)
  if (estimated > 0) return { tokens: estimated, source: 'estimated' }
  return {}
}

function collectTurnTimestampSpanMs(turn: CordisXTurnProjection): number | undefined {
  let minTs: number | undefined
  let maxTs: number | undefined
  const record = (ts: number | undefined) => {
    if (ts === undefined) return
    minTs = minTs === undefined ? ts : Math.min(minTs, ts)
    maxTs = maxTs === undefined ? ts : Math.max(maxTs, ts)
  }

  record(readNormalizedTimestampMs(turn, ['startedAt', 'createdAt', 'timestamp']))
  record(readNormalizedTimestampMs(turn, ['completedAt', 'finishedAt', 'updatedAt']))

  for (const item of turn.items) {
    record(readNormalizedTimestampMs(item, ['startedAt', 'createdAt', 'timestamp']))
    record(readNormalizedTimestampMs(item, ['completedAt', 'finishedAt', 'updatedAt']))
    const activity = Reflect.get(item, 'activity')
    if (activity && typeof activity === 'object') {
      record(readNormalizedTimestampMs(activity, ['startedAt', 'createdAt', 'timestamp']))
      record(readNormalizedTimestampMs(activity, ['completedAt', 'finishedAt', 'updatedAt']))
    }
  }

  if (minTs !== undefined && maxTs !== undefined && maxTs > minTs) {
    const span = maxTs - minTs
    if (span <= MAX_FALLBACK_TURN_SPAN_MS) return span
  }
  return undefined
}

function readItemMeasuredDurationMs(item: CordisXTaskContentItem): number | undefined {
  const direct = readMeasuredDurationMs(item)
  if (direct !== undefined && direct > 0) return direct
  const activity = Reflect.get(item, 'activity')
  if (activity && typeof activity === 'object') {
    const activityDur = readMeasuredDurationMs(activity)
    if (activityDur !== undefined && activityDur > 0) return activityDur
  }
  return undefined
}

function collectItemMeasuredDurationsMs(turn: CordisXTurnProjection): readonly number[] {
  const durations: number[] = []
  for (const item of turn.items) {
    const dur = readItemMeasuredDurationMs(item)
    if (dur !== undefined) durations.push(dur)
  }
  return durations
}

function collectStepDurationBreakdown(turn: CordisXTurnProjection): {
  readonly reasoningMs?: number
  readonly toolMs?: number
} {
  let reasoningSum = 0
  let toolSum = 0
  let hasReasoning = false
  let hasTool = false
  for (const item of turn.items) {
    const dur = readItemMeasuredDurationMs(item)
    if (dur === undefined) continue
    if (isReasoningItem(item)) {
      reasoningSum += dur
      hasReasoning = true
    } else if (isToolItem(item)) {
      toolSum += dur
      hasTool = true
    }
  }
  return {
    ...(hasReasoning ? { reasoningMs: reasoningSum } : {}),
    ...(hasTool ? { toolMs: toolSum } : {}),
  }
}

function readTurnDurationForMetric(
  turn: CordisXTurnProjection,
  isActive: boolean,
  nowMs: number,
  observation?: LiveTurnStreamObservation,
): { readonly durationMs?: number; readonly source?: ComposerStatusMetricSource } {
  if (isActive) {
    const explicit = readMeasuredDurationMs(turn)
    if (explicit !== undefined && explicit > 0) {
      return { durationMs: explicit, source: 'live' }
    }
    const startMs = findTurnStartTimestampMs(turn) ?? observation?.startedAtMs
    if (startMs !== undefined && Number.isFinite(startMs)) {
      return { durationMs: Math.max(0, nowMs - startMs), source: 'live' }
    }
    return {}
  }
  const itemDurationsMs = collectItemMeasuredDurationsMs(turn)
  const resolved = resolveTurnDuration(turn, turn.items, itemDurationsMs)
  if (resolved.durationMs !== undefined && resolved.durationMs > 0 && resolved.source !== 'none') {
    return { durationMs: resolved.durationMs, source: resolved.source }
  }
  const spanMs = collectTurnTimestampSpanMs(turn)
  if (spanMs !== undefined && spanMs > 0) {
    return { durationMs: spanMs, source: 'estimated' }
  }
  return {}
}

/** Append a live token rate sample to a bounded rolling time-window ring buffer. */
export function appendRateSample(
  samples: readonly ComposerTokenRateSample[],
  sample: ComposerTokenRateSample,
  windowMs: number = ROLLING_RATE_WINDOW_MS,
  maxSamples: number = MAX_RATE_SAMPLES,
): readonly ComposerTokenRateSample[] {
  if (
    !Number.isFinite(sample.timestampMs) || !Number.isFinite(sample.rateTokensPerSec) || sample.rateTokensPerSec <= 0
  ) {
    return samples
  }
  const cutoff = sample.timestampMs - windowMs
  const filtered = samples.filter(entry => entry.timestampMs >= cutoff && entry.timestampMs <= sample.timestampMs)
  const next = [...filtered, sample]
  if (next.length > maxSamples) return next.slice(next.length - maxSamples)
  return next
}

function aggregateMeasuredUsage(
  chat: CordisXSessionProjection,
  turns: readonly CordisXTurnProjection[],
): {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cachedInputTokens?: number
  readonly totalTokens?: number
  readonly contextWindow?: number
  readonly contextUsedTokens?: number
  readonly contextUsageRatio?: number
} | undefined {
  const sessionUsage = readNormalizedUsage(chat)
  const turnUsages: RawUsageReading[] = []
  let latestTurnUsage: RawUsageReading | undefined
  for (const turn of turns) {
    const u = readNormalizedUsage(turn)
    if (u) {
      turnUsages.push(u)
      latestTurnUsage = u
    }
  }
  if (!sessionUsage && turnUsages.length === 0) return undefined

  let sumInput = 0
  let sumOutput = 0
  let sumCached = 0
  let sumTotal = 0
  let hasInput = false
  let hasOutput = false
  let hasCached = false
  for (const u of turnUsages) {
    if (u.input !== undefined) {
      sumInput += u.input
      hasInput = true
    }
    if (u.output !== undefined) {
      sumOutput += u.output
      hasOutput = true
    }
    if (u.cachedInput !== undefined) {
      sumCached += u.cachedInput
      hasCached = true
    }
    sumTotal += resolveUsageTotal(u)
  }

  const inputTokens = sessionUsage?.input ?? (hasInput ? sumInput : undefined)
  const outputTokens = sessionUsage?.output ?? (hasOutput ? sumOutput : undefined)
  const cachedInputTokens = sessionUsage?.cachedInput ?? (hasCached ? sumCached : undefined)
  const totalTokens = sessionUsage ? resolveUsageTotal(sessionUsage) : sumTotal
  const contextWindow = latestTurnUsage?.contextWindow ?? sessionUsage?.contextWindow

  let contextUsedTokens: number | undefined
  let contextUsageRatio: number | undefined
  if (contextWindow && contextWindow > 0) {
    const contextReference = latestTurnUsage
      ? (latestTurnUsage.input !== undefined
        ? latestTurnUsage.input + (latestTurnUsage.isRawSnakeCase ? (latestTurnUsage.cachedInput ?? 0) : 0)
        : resolveUsageTotal(latestTurnUsage))
      : (inputTokens ?? totalTokens)
    if (contextReference !== undefined && contextReference > 0) {
      contextUsedTokens = contextReference
      contextUsageRatio = Math.min(1, contextReference / contextWindow)
    }
  }

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(totalTokens > 0 ? { totalTokens } : {}),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(contextUsedTokens !== undefined ? { contextUsedTokens } : {}),
    ...(contextUsageRatio !== undefined ? { contextUsageRatio } : {}),
  }
}

/** Pure derivation of real session/turn metrics for the composer status dock. */
export function deriveComposerStatusMetrics(
  chat: CordisXSessionProjection | undefined,
  options?: {
    readonly nowMs?: number
    readonly liveObservation?: LiveTurnStreamObservation
    readonly rateSamples?: readonly ComposerTokenRateSample[]
  },
): ComposerStatusMetrics {
  if (!chat) {
    return {
      turnCount: 0,
      toolCallCount: 0,
      reasoningStepCount: 0,
      isStreaming: false,
    }
  }

  const nowMs = options?.nowMs ?? Date.now()
  const turns = chat.turns ?? []
  const turnCount = turns.length
  let toolCallCount = 0
  let reasoningStepCount = 0
  let lastUpdatedAtMs = readNormalizedTimestampMs(chat, ['updatedAt', 'lastActivityAt', 'createdAt'])

  for (const turn of turns) {
    const turnEnd = findTurnEndTimestampMs(turn) ?? findTurnStartTimestampMs(turn)
    if (turnEnd !== undefined) {
      lastUpdatedAtMs = lastUpdatedAtMs === undefined ? turnEnd : Math.max(lastUpdatedAtMs, turnEnd)
    }
    for (const item of turn.items) {
      if (isToolItem(item)) toolCallCount += 1
      if (isReasoningItem(item)) reasoningStepCount += 1
    }
  }

  const activeTurn = active(chat)
  const isStreaming = Boolean(activeTurn)

  let turnDurationMs: number | undefined
  let turnDurationSource: ComposerStatusMetricSource | undefined
  let turnDurationReasoningMs: number | undefined
  let turnDurationToolMs: number | undefined
  let outputTokensPerSec: number | undefined
  let outputRateSource: ComposerStatusMetricSource | undefined
  let lastTurnOutputTokensPerSec: number | undefined
  let latestTurnOutputTokens: number | undefined
  let latestTurnDurationMs: number | undefined

  // Aggregate per-turn historical durations and rates across completed turns.
  let sessionTotalDurationMs = 0
  let timedTurnCount = 0
  let completedRateTokensSum = 0
  let completedRateDurationMsSum = 0
  let recent60sTurnTokensSum = 0
  let recent60sTurnDurationMsSum = 0
  const completedTurnRates: number[] = []
  const rollingCutoff = nowMs - ROLLING_RATE_WINDOW_MS

  for (const turn of turns) {
    const isTurnActive = activeTurn?.id === turn.id
    const dur = readTurnDurationForMetric(
      turn,
      isTurnActive,
      nowMs,
      isTurnActive ? options?.liveObservation : undefined,
    )
    if (dur.durationMs !== undefined && dur.durationMs > 0) {
      sessionTotalDurationMs += dur.durationMs
      timedTurnCount += 1
    }
    if (!isTurnActive && dur.durationMs !== undefined && dur.durationMs >= MIN_RATE_ELAPSED_MS) {
      const out = readTurnOutputTokens(turn)
      if (out.tokens && out.tokens > 0) {
        const rate = out.tokens / (dur.durationMs / 1000)
        completedTurnRates.push(rate)
        completedRateTokensSum += out.tokens
        completedRateDurationMsSum += dur.durationMs
        lastTurnOutputTokensPerSec = rate
        const endTs = findTurnEndTimestampMs(turn)
        if (endTs !== undefined && endTs >= rollingCutoff && endTs <= nowMs) {
          recent60sTurnTokensSum += out.tokens
          recent60sTurnDurationMsSum += dur.durationMs
        }
      }
    }
  }

  if (activeTurn) {
    const durationInfo = readTurnDurationForMetric(activeTurn, true, nowMs, options?.liveObservation)
    turnDurationMs = durationInfo.durationMs
    turnDurationSource = durationInfo.source
    latestTurnDurationMs = durationInfo.durationMs
    const breakdown = collectStepDurationBreakdown(activeTurn)
    turnDurationReasoningMs = breakdown.reasoningMs
    turnDurationToolMs = breakdown.toolMs

    const out = readTurnOutputTokens(activeTurn)
    latestTurnOutputTokens = out.tokens
    const obs = options?.liveObservation
    const rateStartMs = obs?.firstOutputAtMs ?? findTurnStartTimestampMs(activeTurn) ?? obs?.startedAtMs
    const elapsedMs = rateStartMs !== undefined ? Math.max(0, nowMs - rateStartMs) : durationInfo.durationMs
    if (out.tokens && out.tokens > 0 && elapsedMs !== undefined && elapsedMs >= MIN_RATE_ELAPSED_MS) {
      const effectiveTokens = obs?.firstOutputAtMs && obs.baselineOutputTokens < out.tokens
        ? Math.max(1, out.tokens - obs.baselineOutputTokens)
        : out.tokens
      outputTokensPerSec = effectiveTokens / (elapsedMs / 1000)
      outputRateSource = out.source === 'measured' ? 'live' : 'estimated'
    }
  } else {
    // Walk backward from the latest completed turn to resolve real historical duration & throughput.
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      const turn = turns[i]!
      const dur = readTurnDurationForMetric(turn, false, nowMs)
      if (turnDurationMs === undefined && dur.durationMs !== undefined && dur.durationMs > 0) {
        turnDurationMs = dur.durationMs
        turnDurationSource = dur.source
        const breakdown = collectStepDurationBreakdown(turn)
        turnDurationReasoningMs = breakdown.reasoningMs
        turnDurationToolMs = breakdown.toolMs
      }
      if (outputTokensPerSec === undefined && dur.durationMs !== undefined && dur.durationMs >= MIN_RATE_ELAPSED_MS) {
        const out = readTurnOutputTokens(turn)
        if (out.tokens && out.tokens > 0) {
          outputTokensPerSec = out.tokens / (dur.durationMs / 1000)
          outputRateSource = out.source === 'measured' && dur.source === 'measured' ? 'measured' : 'estimated'
          latestTurnOutputTokens = out.tokens
          latestTurnDurationMs = dur.durationMs
        }
      }
      if (turnDurationMs !== undefined && outputTokensPerSec !== undefined) break
    }
    latestTurnDurationMs = latestTurnDurationMs ?? turnDurationMs
  }

  // Rolling 60-second rate: prefer genuine live samples within the last 60s, else turns completed within the last 60s.
  const recentLiveSamples = (options?.rateSamples ?? []).filter(
    sample =>
      Number.isFinite(sample.rateTokensPerSec)
      && sample.rateTokensPerSec > 0
      && sample.timestampMs >= rollingCutoff
      && sample.timestampMs <= nowMs,
  )
  let rolling60sTokensPerSec: number | undefined
  if (recentLiveSamples.length > 0) {
    const sum = recentLiveSamples.reduce((acc, entry) => acc + entry.rateTokensPerSec, 0)
    rolling60sTokensPerSec = sum / recentLiveSamples.length
  } else if (recent60sTurnTokensSum > 0 && recent60sTurnDurationMsSum >= MIN_RATE_ELAPSED_MS) {
    rolling60sTokensPerSec = recent60sTurnTokensSum / (recent60sTurnDurationMsSum / 1000)
  }

  const sessionAvgTokensPerSec = completedRateTokensSum > 0 && completedRateDurationMsSum >= MIN_RATE_ELAPSED_MS
    ? completedRateTokensSum / (completedRateDurationMsSum / 1000)
    : undefined

  // Build genuine sparkline history (only when >= 3 real samples exist).
  let rateSampleHistory: readonly number[] | undefined
  if (recentLiveSamples.length >= 3) {
    rateSampleHistory = recentLiveSamples.slice(-24).map(entry => entry.rateTokensPerSec)
  } else if (completedTurnRates.length >= 3) {
    rateSampleHistory = completedTurnRates.slice(-24)
  }

  const sessionAvgDurationMs = timedTurnCount > 0 ? sessionTotalDurationMs / timedTurnCount : undefined

  const measuredUsage = aggregateMeasuredUsage(chat, turns)
  let tokenSource: 'measured' | 'estimated' | undefined
  let totalTokens = measuredUsage?.totalTokens

  if (measuredUsage && (measuredUsage.totalTokens !== undefined || measuredUsage.inputTokens !== undefined)) {
    tokenSource = 'measured'
  } else {
    let estTotal = 0
    for (const turn of turns) estTotal += estimateTurnAllTokens(turn)
    if (estTotal > 0) {
      totalTokens = estTotal
      tokenSource = 'estimated'
    }
  }

  return {
    turnCount,
    toolCallCount,
    reasoningStepCount,
    ...(activeTurn ? { activeTurnId: activeTurn.id } : {}),
    isStreaming,
    ...(outputTokensPerSec !== undefined ? { outputTokensPerSec } : {}),
    ...(outputRateSource !== undefined ? { outputRateSource } : {}),
    ...(lastTurnOutputTokensPerSec !== undefined ? { lastTurnOutputTokensPerSec } : {}),
    ...(rolling60sTokensPerSec !== undefined ? { rolling60sTokensPerSec } : {}),
    ...(sessionAvgTokensPerSec !== undefined ? { sessionAvgTokensPerSec } : {}),
    ...(rateSampleHistory !== undefined ? { rateSampleHistory } : {}),
    ...(turnDurationMs !== undefined ? { turnDurationMs } : {}),
    ...(turnDurationSource !== undefined ? { turnDurationSource } : {}),
    ...(turnDurationReasoningMs !== undefined ? { turnDurationReasoningMs } : {}),
    ...(turnDurationToolMs !== undefined ? { turnDurationToolMs } : {}),
    ...(timedTurnCount > 0 ? { sessionTotalDurationMs } : {}),
    ...(sessionAvgDurationMs !== undefined ? { sessionAvgDurationMs } : {}),
    ...(measuredUsage?.inputTokens !== undefined ? { inputTokens: measuredUsage.inputTokens } : {}),
    ...(measuredUsage?.outputTokens !== undefined ? { outputTokens: measuredUsage.outputTokens } : {}),
    ...(measuredUsage?.cachedInputTokens !== undefined ? { cachedInputTokens: measuredUsage.cachedInputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(measuredUsage?.contextWindow !== undefined ? { contextWindow: measuredUsage.contextWindow } : {}),
    ...(measuredUsage?.contextUsedTokens !== undefined ? { contextUsedTokens: measuredUsage.contextUsedTokens } : {}),
    ...(measuredUsage?.contextUsageRatio !== undefined ? { contextUsageRatio: measuredUsage.contextUsageRatio } : {}),
    ...(tokenSource !== undefined ? { tokenSource } : {}),
    ...(latestTurnOutputTokens !== undefined ? { latestTurnOutputTokens } : {}),
    ...(latestTurnDurationMs !== undefined ? { latestTurnDurationMs } : {}),
    ...(lastUpdatedAtMs !== undefined ? { lastUpdatedAtMs } : {}),
  }
}

/** Reactive hook tracking live streaming elapsed time, rolling 60s throughput buffer, and session stats. */
export function useComposerStatusMetrics(
  chat: CordisXSessionProjection | undefined,
  session?: Ref,
): ComposerStatusMetrics {
  const observationRef = useRef<LiveTurnStreamObservation | undefined>(undefined)
  const samplesRef = useRef<readonly ComposerTokenRateSample[]>([])
  const sessionKeyRef = useRef<string | undefined>(undefined)
  const [tickNow, setTickNow] = useState<number>(() => Date.now())

  const sessionKey = session ? key(session) : chat?.ref ? key(chat.ref) : undefined
  if (sessionKeyRef.current !== sessionKey) {
    sessionKeyRef.current = sessionKey
    samplesRef.current = []
  }

  const activeTurn = chat ? active(chat) : undefined
  const activeTurnKey = activeTurn
    ? `${sessionKey ?? 'chat'}:${activeTurn.id}`
    : undefined

  // Synchronously record/update streaming turn start & first-output timestamp.
  if (activeTurn && activeTurnKey) {
    const now = Date.now()
    const currentOut = readTurnOutputTokens(activeTurn).tokens ?? 0
    if (!observationRef.current || observationRef.current.turnKey !== activeTurnKey) {
      const knownStart = findTurnStartTimestampMs(activeTurn)
      observationRef.current = {
        turnKey: activeTurnKey,
        startedAtMs: knownStart ?? now,
        ...(currentOut > 0 && knownStart !== undefined ? { firstOutputAtMs: knownStart } : {}),
        baselineOutputTokens: knownStart !== undefined ? 0 : currentOut,
      }
    } else if (observationRef.current.firstOutputAtMs === undefined && currentOut > 0) {
      observationRef.current = {
        ...observationRef.current,
        firstOutputAtMs: now,
      }
    }
  } else if (observationRef.current) {
    observationRef.current = undefined
  }

  useEffect(() => {
    if (!activeTurnKey) return
    setTickNow(Date.now())
    const timer = setInterval(() => {
      setTickNow(Date.now())
    }, LIVE_TICK_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [activeTurnKey])

  return useMemo(() => {
    const nowMs = activeTurnKey ? tickNow : Date.now()
    const derived = deriveComposerStatusMetrics(chat, {
      nowMs,
      ...(observationRef.current ? { liveObservation: observationRef.current } : {}),
      rateSamples: samplesRef.current,
    })

    if (activeTurnKey && derived.outputTokensPerSec !== undefined && derived.outputTokensPerSec > 0) {
      const prev = samplesRef.current[samplesRef.current.length - 1]
      if (!prev || nowMs - prev.timestampMs >= MIN_SAMPLE_INTERVAL_MS) {
        samplesRef.current = appendRateSample(samplesRef.current, {
          timestampMs: nowMs,
          rateTokensPerSec: derived.outputTokensPerSec,
        })
        return deriveComposerStatusMetrics(chat, {
          nowMs,
          ...(observationRef.current ? { liveObservation: observationRef.current } : {}),
          rateSamples: samplesRef.current,
        })
      }
    }

    return derived
  }, [chat, activeTurnKey, tickNow])
}

export function formatTokenRate(
  rate: number | undefined,
  source?: ComposerStatusMetricSource,
): string {
  if (rate === undefined || !Number.isFinite(rate) || rate <= 0) return '— tok/s'
  const prefix = source === 'estimated' ? '~' : ''
  const formatted = rate >= 100 ? `${Math.round(rate)}` : rate.toFixed(1)
  return `${prefix}${formatted} tok/s`
}

export function formatDurationCompact(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const totalSec = ms / 1000
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`
  const mins = Math.floor(totalSec / 60)
  const secs = Math.floor(totalSec % 60)
  if (mins < 60) return `${mins}m ${secs}s`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  return `${hours}h ${String(remMins).padStart(2, '0')}m`
}

export function formatTokenCountCompact(count: number | undefined): string {
  if (count === undefined || !Number.isFinite(count) || count < 0) return '—'
  if (count < 1000) return `${Math.round(count)}`
  if (count < 1_000_000) {
    const k = count / 1000
    return k >= 100 ? `${Math.round(k)}k` : `${k.toFixed(1)}k`
  }
  return `${(count / 1_000_000).toFixed(2)}M`
}

export function formatTokenUsageCompact(metrics: ComposerStatusMetrics): string {
  if (metrics.totalTokens === undefined && metrics.inputTokens === undefined) return '—'
  const prefix = metrics.tokenSource === 'estimated' ? '~' : ''
  if (metrics.contextUsageRatio !== undefined) {
    const pct = Math.max(1, Math.round(metrics.contextUsageRatio * 100))
    const total = formatTokenCountCompact(metrics.totalTokens ?? metrics.inputTokens)
    return `${prefix}${total} · ${pct}%`
  }
  if (metrics.totalTokens !== undefined) {
    return `${prefix}${formatTokenCountCompact(metrics.totalTokens)} tok`
  }
  return `${prefix}${formatTokenCountCompact(metrics.inputTokens)} tok`
}

export function formatLastUpdatedTime(timestampMs: number | undefined, locale: 'zh-CN' | 'en'): string | undefined {
  if (timestampMs === undefined || !Number.isFinite(timestampMs) || timestampMs <= 0) return undefined
  try {
    return new Intl.DateTimeFormat(locale === 'zh-CN' ? 'zh-CN' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(timestampMs))
  } catch {
    return undefined
  }
}
