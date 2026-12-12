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

export type ComposerStatusMetrics = {
  readonly turnCount: number
  readonly toolCallCount: number
  readonly activeTurnId?: string
  readonly isStreaming: boolean
  readonly outputTokensPerSec?: number
  readonly outputRateSource?: ComposerStatusMetricSource
  readonly turnDurationMs?: number
  readonly turnDurationSource?: ComposerStatusMetricSource
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cachedInputTokens?: number
  readonly totalTokens?: number
  readonly contextWindow?: number
  readonly contextUsageRatio?: number
  readonly tokenSource?: 'measured' | 'estimated'
  readonly latestTurnOutputTokens?: number
  readonly latestTurnDurationMs?: number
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

function collectItemMeasuredDurationsMs(turn: CordisXTurnProjection): readonly number[] {
  const durations: number[] = []
  for (const item of turn.items) {
    const direct = readMeasuredDurationMs(item)
    if (direct !== undefined && direct > 0) {
      durations.push(direct)
      continue
    }
    const activity = Reflect.get(item, 'activity')
    if (activity && typeof activity === 'object') {
      const activityDur = readMeasuredDurationMs(activity)
      if (activityDur !== undefined && activityDur > 0) durations.push(activityDur)
    }
  }
  return durations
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

function aggregateMeasuredUsage(
  chat: CordisXSessionProjection,
  turns: readonly CordisXTurnProjection[],
): {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cachedInputTokens?: number
  readonly totalTokens?: number
  readonly contextWindow?: number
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

  let contextUsageRatio: number | undefined
  if (contextWindow && contextWindow > 0) {
    const contextReference = latestTurnUsage
      ? (latestTurnUsage.input !== undefined
        ? latestTurnUsage.input + (latestTurnUsage.isRawSnakeCase ? (latestTurnUsage.cachedInput ?? 0) : 0)
        : resolveUsageTotal(latestTurnUsage))
      : (inputTokens ?? totalTokens)
    if (contextReference !== undefined && contextReference > 0) {
      contextUsageRatio = Math.min(1, contextReference / contextWindow)
    }
  }

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(totalTokens > 0 ? { totalTokens } : {}),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(contextUsageRatio !== undefined ? { contextUsageRatio } : {}),
  }
}

/** Pure derivation of real session/turn metrics for the top composer status bar. */
export function deriveComposerStatusMetrics(
  chat: CordisXSessionProjection | undefined,
  options?: {
    readonly nowMs?: number
    readonly liveObservation?: LiveTurnStreamObservation
  },
): ComposerStatusMetrics {
  if (!chat) {
    return {
      turnCount: 0,
      toolCallCount: 0,
      isStreaming: false,
    }
  }

  const nowMs = options?.nowMs ?? Date.now()
  const turns = chat.turns ?? []
  const turnCount = turns.length
  let toolCallCount = 0
  for (const turn of turns) {
    for (const item of turn.items) {
      if (isToolItem(item)) toolCallCount += 1
    }
  }

  const activeTurn = active(chat)
  const isStreaming = Boolean(activeTurn)

  let turnDurationMs: number | undefined
  let turnDurationSource: ComposerStatusMetricSource | undefined
  let outputTokensPerSec: number | undefined
  let outputRateSource: ComposerStatusMetricSource | undefined
  let latestTurnOutputTokens: number | undefined
  let latestTurnDurationMs: number | undefined

  if (activeTurn) {
    const durationInfo = readTurnDurationForMetric(activeTurn, true, nowMs, options?.liveObservation)
    turnDurationMs = durationInfo.durationMs
    turnDurationSource = durationInfo.source
    latestTurnDurationMs = durationInfo.durationMs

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
    ...(activeTurn ? { activeTurnId: activeTurn.id } : {}),
    isStreaming,
    ...(outputTokensPerSec !== undefined ? { outputTokensPerSec } : {}),
    ...(outputRateSource !== undefined ? { outputRateSource } : {}),
    ...(turnDurationMs !== undefined ? { turnDurationMs } : {}),
    ...(turnDurationSource !== undefined ? { turnDurationSource } : {}),
    ...(measuredUsage?.inputTokens !== undefined ? { inputTokens: measuredUsage.inputTokens } : {}),
    ...(measuredUsage?.outputTokens !== undefined ? { outputTokens: measuredUsage.outputTokens } : {}),
    ...(measuredUsage?.cachedInputTokens !== undefined ? { cachedInputTokens: measuredUsage.cachedInputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(measuredUsage?.contextWindow !== undefined ? { contextWindow: measuredUsage.contextWindow } : {}),
    ...(measuredUsage?.contextUsageRatio !== undefined ? { contextUsageRatio: measuredUsage.contextUsageRatio } : {}),
    ...(tokenSource !== undefined ? { tokenSource } : {}),
    ...(latestTurnOutputTokens !== undefined ? { latestTurnOutputTokens } : {}),
    ...(latestTurnDurationMs !== undefined ? { latestTurnDurationMs } : {}),
  }
}

/** Reactive hook tracking live streaming elapsed time and throughput while a turn is active. */
export function useComposerStatusMetrics(
  chat: CordisXSessionProjection | undefined,
  session?: Ref,
): ComposerStatusMetrics {
  const observationRef = useRef<LiveTurnStreamObservation | undefined>(undefined)
  const [tickNow, setTickNow] = useState<number>(() => Date.now())

  const activeTurn = chat ? active(chat) : undefined
  const activeTurnKey = activeTurn
    ? `${session ? key(session) : chat?.ref ? key(chat.ref) : 'chat'}:${activeTurn.id}`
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

  return useMemo(
    () =>
      deriveComposerStatusMetrics(chat, {
        nowMs: activeTurnKey ? tickNow : Date.now(),
        ...(observationRef.current ? { liveObservation: observationRef.current } : {}),
      }),
    [chat, activeTurnKey, tickNow],
  )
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
