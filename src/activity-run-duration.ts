import type { CordisXTaskContentItem } from 'cordisx/contracts'
import { formatDurationMs } from './trace-analytics.js'
import { readMeasuredDurationMs, readTimestampMs } from './trace-telemetry.js'

const MAX_RUN_DURATION_SPAN_MS = 24 * 60 * 60 * 1000
const START_TS_KEYS = ['startedAt', 'createdAt', 'timestamp'] as const
const END_TS_KEYS = ['completedAt', 'finishedAt', 'updatedAt'] as const
const BOUNDARY_TS_KEYS = ['startedAt', 'createdAt', 'timestamp', 'completedAt', 'finishedAt'] as const

export type ActivityRunDurationEntry = {
  readonly item: CordisXTaskContentItem
  readonly itemIndex: number
}

export type ActivityRunDurationContext = {
  readonly turn?: unknown
  readonly turnItems?: readonly CordisXTaskContentItem[]
  readonly isSingleRunInTurn?: boolean
}

function isValidDuration(ms: number | undefined): ms is number {
  return ms !== undefined && Number.isFinite(ms) && ms >= 0 && ms <= MAX_RUN_DURATION_SPAN_MS
}

/**
 * Compute real elapsed duration (ms) for a folded activity run without fabricating numbers:
 * 1. Span across the run's item timestamps (`max(completedAt) - min(startedAt)`).
 * 2. Next-item timestamp boundary in the same turn when the run has start timestamps only.
 * 3. Sum of explicit per-item measured `durationMs` when timestamps are unavailable.
 * 4. Turn-level elapsed timing before the final reply (only when this is the sole run in the turn).
 */
export function resolveActivityRunDurationMs(
  entries: readonly ActivityRunDurationEntry[],
  context?: ActivityRunDurationContext,
): number | undefined {
  if (entries.length === 0) return undefined

  let minStart: number | undefined
  let maxEnd: number | undefined
  let hasBoundedPair = false
  let measuredSum = 0
  let measuredCount = 0

  for (const entry of entries) {
    const start = readTimestampMs(entry.item, START_TS_KEYS)
    const end = readTimestampMs(entry.item, END_TS_KEYS)
    const explicitDur = readMeasuredDurationMs(entry.item)

    if (isValidDuration(explicitDur)) {
      measuredSum += explicitDur
      measuredCount += 1
    }

    const effectiveStart = start ?? (end !== undefined && isValidDuration(explicitDur) ? end - explicitDur : undefined)
    const effectiveEnd = end ?? (start !== undefined && isValidDuration(explicitDur) ? start + explicitDur : undefined)

    if (effectiveStart !== undefined && effectiveEnd !== undefined && effectiveEnd >= effectiveStart) {
      hasBoundedPair = true
    }
    if (effectiveStart !== undefined) {
      minStart = minStart === undefined ? effectiveStart : Math.min(minStart, effectiveStart)
      maxEnd = maxEnd === undefined ? effectiveStart : Math.max(maxEnd, effectiveStart)
    }
    if (effectiveEnd !== undefined) {
      minStart = minStart === undefined ? effectiveEnd : Math.min(minStart, effectiveEnd)
      maxEnd = maxEnd === undefined ? effectiveEnd : Math.max(maxEnd, effectiveEnd)
    }
  }

  if (minStart !== undefined && maxEnd !== undefined && (hasBoundedPair || maxEnd > minStart)) {
    const span = maxEnd - minStart
    if (isValidDuration(span)) return span
  }

  const lastEntry = entries.at(-1)
  if (minStart !== undefined && lastEntry && context?.turnItems) {
    for (let idx = lastEntry.itemIndex + 1; idx < context.turnItems.length; idx += 1) {
      const nextTs = readTimestampMs(context.turnItems[idx], BOUNDARY_TS_KEYS)
      if (nextTs !== undefined && nextTs >= minStart) {
        const span = nextTs - minStart
        if (isValidDuration(span)) return span
        break
      }
    }
  }

  if (measuredCount > 0 && isValidDuration(measuredSum)) {
    return measuredSum
  }

  if (context?.isSingleRunInTurn && context.turn) {
    const turnStart = readTimestampMs(context.turn, START_TS_KEYS)
    if (turnStart !== undefined && lastEntry && context.turnItems) {
      for (let idx = lastEntry.itemIndex + 1; idx < context.turnItems.length; idx += 1) {
        const nextItem = context.turnItems[idx]
        if (nextItem?.kind !== 'assistant-message') continue
        const nextStart = readTimestampMs(nextItem, START_TS_KEYS)
        if (nextStart !== undefined && nextStart >= turnStart) {
          const span = nextStart - turnStart
          if (isValidDuration(span)) return span
        }
        break
      }
    }
    const turnDuration = readMeasuredDurationMs(context.turn)
    if (isValidDuration(turnDuration)) return turnDuration
  }

  return undefined
}

/** Format an activity run duration concisely (`< 1s`, `3.2s`, `12s`, `1m 24s`, `5m 34s`). */
export function formatActivityRunDuration(ms: number | undefined): string | undefined {
  if (!isValidDuration(ms)) return undefined
  if (ms < 1000) return '< 1s'
  return formatDurationMs(ms)
}
