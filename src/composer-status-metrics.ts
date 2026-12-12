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
  const direct = readTimestampMs(turn, ['startedAt', 'createdAt', 'timestamp'])
  if (direct !== undefined) return direct
  let earliest: number | undefined
  for (const item of turn.items) {
    const ts = readTimestampMs(item, ['startedAt', 'createdAt', 'timestamp'])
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
  const estimated = estimateTurnOutputTokens(turn)
  if (estimated > 0) return { tokens: estimated, source: 'estimated' }
  return {}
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
  const resolved = resolveTurnDuration(turn, turn.items, [])
  if (resolved.durationMs !== undefined && resolved.source !== 'none') {
    return { durationMs: resolved.durationMs, source: resolved.source }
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
  const targetTurn = activeTurn ?? turns[turns.length - 1]

  const durationInfo = targetTurn
    ? readTurnDurationForMetric(targetTurn, Boolean(activeTurn), nowMs, options?.liveObservation)
    : {}

  let outputTokensPerSec: number | undefined
  let outputRateSource: ComposerStatusMetricSource | undefined
  let latestTurnOutputTokens: number | undefined
  let latestTurnDurationMs = durationInfo.durationMs

  if (activeTurn) {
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
    // Walk backward from the latest turn to find the most recent turn with real output + duration.
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      const turn = turns[i]!
      const out = readTurnOutputTokens(turn)
      const dur = readTurnDurationForMetric(turn, false, nowMs)
      if (out.tokens && out.tokens > 0 && dur.durationMs !== undefined && dur.durationMs >= MIN_RATE_ELAPSED_MS) {
        outputTokensPerSec = out.tokens / (dur.durationMs / 1000)
        outputRateSource = out.source === 'measured' && dur.source === 'measured' ? 'measured' : 'estimated'
        latestTurnOutputTokens = out.tokens
        latestTurnDurationMs = latestTurnDurationMs ?? dur.durationMs
        break
      }
    }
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
    ...(durationInfo.durationMs !== undefined ? { turnDurationMs: durationInfo.durationMs } : {}),
    ...(durationInfo.source !== undefined ? { turnDurationSource: durationInfo.source } : {}),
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
