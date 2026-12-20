import type { CordisXSessionProjection } from 'cordisx/contracts'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import { resolveActivityProjection } from './history-activity.js'
import type { ContextTimelinePoint } from './trace-context-model.js'

export const MAX_CONTEXT_BACKFILL_PAGES = 6

/** Return true when `session.turns` already contains an explicit compaction item. */
export function hasExplicitCompactionTurn(session: CordisXSessionProjection | undefined): boolean {
  if (!session || session.turns.length === 0) return false
  for (const turn of session.turns) {
    for (const item of turn.items) {
      if (resolveActivityProjection(item, turn.state, false).kind === 'compaction') return true
    }
  }
  return false
}

export type BackfillDecisionInput = {
  readonly enabled: boolean
  readonly hasOlderTurns: boolean
  readonly loadingOlderTurns: boolean
  readonly hasLoadFn: boolean
  readonly hasCompaction: boolean
  readonly pagesRequested: number
  readonly stalled: boolean
  readonly inFlight: boolean
}

/** Decide whether the Context tab should trigger the next sequential `onLoadOlderTurns()` page. */
export function shouldTriggerContextBackfill(input: BackfillDecisionInput): boolean {
  return (
    input.enabled
    && input.hasOlderTurns
    && !input.loadingOlderTurns
    && input.hasLoadFn
    && !input.hasCompaction
    && input.pagesRequested < MAX_CONTEXT_BACKFILL_PAGES
    && !input.stalled
    && !input.inFlight
  )
}

export type ContextPlayheadAnchor = {
  readonly pointId: string
  readonly isAtLatest: boolean
}

/**
 * Keep the Context playhead anchored stably when older turns prepend:
 * - if the user was pinned to the latest point, advance to the new `maxIndex`
 * - otherwise keep them on the exact same `pointId` regardless of how many points prepended
 */
export function resolveStableSelectedPointIndex(input: {
  readonly points: readonly ContextTimelinePoint[]
  readonly anchor: ContextPlayheadAnchor | undefined
  readonly fallbackIndex: number
}): number {
  const { points, anchor, fallbackIndex } = input
  const maxIndex = Math.max(0, points.length - 1)
  if (points.length === 0) return 0
  if (!anchor) return Math.min(maxIndex, Math.max(0, fallbackIndex))
  if (anchor.isAtLatest) return maxIndex
  const matched = points.findIndex(pt => pt.id === anchor.pointId)
  if (matched >= 0) return matched
  return Math.min(maxIndex, Math.max(0, fallbackIndex))
}

/**
 * Manage the Context timeline playhead index while keeping it anchored stably
 * across older-turn prepends (pinned to latest if at latest, else exact `pointId`).
 */
export function useStableContextPlayhead(input: {
  readonly points: readonly ContextTimelinePoint[]
  readonly initialIndex: number
}) {
  const { points, initialIndex } = input
  const maxIndex = Math.max(0, points.length - 1)
  const [selectedIndex, setSelectedIndexRaw] = useState<number>(initialIndex)
  const anchorRef = useRef<ContextPlayheadAnchor | undefined>(
    points.length > 0
      ? (() => {
        const clamped = Math.min(maxIndex, Math.max(0, initialIndex))
        const pt = points[clamped]
        return pt ? { pointId: pt.id, isAtLatest: clamped >= maxIndex } : undefined
      })()
      : undefined,
  )

  const setSelectedIndex = useCallback((next: number | ((current: number) => number)) => {
    setSelectedIndexRaw(current => {
      const targetRaw = typeof next === 'function' ? next(current) : next
      const target = Math.min(maxIndex, Math.max(0, targetRaw))
      const pt = points[target]
      if (pt) {
        anchorRef.current = { pointId: pt.id, isAtLatest: target >= maxIndex }
      }
      return target
    })
  }, [maxIndex, points])

  const jumpToAnchoredIndex = useCallback((targetIndex: number) => {
    const clamped = Math.min(maxIndex, Math.max(0, targetIndex))
    const pt = points[clamped]
    if (pt) {
      anchorRef.current = { pointId: pt.id, isAtLatest: clamped >= maxIndex }
    }
    setSelectedIndexRaw(clamped)
  }, [maxIndex, points])

  useLayoutEffect(() => {
    setSelectedIndexRaw(current => {
      const stabilized = resolveStableSelectedPointIndex({
        points,
        anchor: anchorRef.current,
        fallbackIndex: current,
      })
      const pt = points[stabilized]
      if (pt && !anchorRef.current) {
        anchorRef.current = { pointId: pt.id, isAtLatest: stabilized >= maxIndex }
      }
      return stabilized
    })
  }, [points, maxIndex])

  return { selectedIndex, setSelectedIndex, jumpToAnchoredIndex }
}

export function resolveContextBackfillSessionKey(
  session: CordisXSessionProjection | undefined,
  fallbackSessionId: string,
): string {
  if (session?.ref) return `${session.ref.providerId}:${session.ref.remoteSessionId}`
  return fallbackSessionId
}

/**
 * Automatically backfill older turns sequentially when the Context tab is open,
 * older turns remain unloaded, and no explicit compaction item is loaded yet.
 * Stops at compaction, exhaustion, stall (0 added turns), cap (`MAX_CONTEXT_BACKFILL_PAGES`),
 * session change, or unmount (leaving the Context tab).
 */
export function useTraceContextBackfill(input: {
  readonly enabled: boolean
  readonly session: CordisXSessionProjection | undefined
  readonly sessionKey: string
  readonly hasOlderTurns?: boolean
  readonly loadingOlderTurns?: boolean
  readonly onLoadOlderTurns?: () => Promise<void> | void
}): { readonly isBackfilling: boolean } {
  const {
    enabled,
    session,
    sessionKey,
    hasOlderTurns = false,
    loadingOlderTurns = false,
    onLoadOlderTurns,
  } = input

  const turnCount = session?.turns.length ?? 0
  const hasCompaction = hasExplicitCompactionTurn(session)

  const pagesRef = useRef(0)
  const lastTurnCountBeforeRequestRef = useRef<number | null>(null)
  const stalledRef = useRef(false)
  const inFlightRef = useRef(false)
  const mountedRef = useRef(true)
  const sessionKeyRef = useRef(sessionKey)
  const generationRef = useRef(0)
  const loadFnRef = useRef(onLoadOlderTurns)
  loadFnRef.current = onLoadOlderTurns
  const hasLoadFn = Boolean(onLoadOlderTurns)

  const [tick, setTick] = useState(0)
  const [isBackfilling, setIsBackfilling] = useState(false)

  // Reset per-session bookkeeping when switching sessions.
  if (sessionKeyRef.current !== sessionKey) {
    sessionKeyRef.current = sessionKey
    generationRef.current += 1
    pagesRef.current = 0
    lastTurnCountBeforeRequestRef.current = null
    stalledRef.current = false
    inFlightRef.current = false
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      generationRef.current += 1
      inFlightRef.current = false
    }
  }, [sessionKey])

  useEffect(() => {
    const gen = generationRef.current
    if (!enabled) {
      setIsBackfilling(false)
      return
    }

    // If a prior page finished without increasing turnCount, mark stalled and stop.
    if (
      !inFlightRef.current
      && !loadingOlderTurns
      && lastTurnCountBeforeRequestRef.current !== null
    ) {
      if (turnCount <= lastTurnCountBeforeRequestRef.current) {
        stalledRef.current = true
      }
      lastTurnCountBeforeRequestRef.current = null
    }

    if (
      hasCompaction
      || !hasOlderTurns
      || !hasLoadFn
      || stalledRef.current
      || pagesRef.current >= MAX_CONTEXT_BACKFILL_PAGES
    ) {
      if (!inFlightRef.current && !loadingOlderTurns) {
        setIsBackfilling(false)
      } else if (hasCompaction || !hasOlderTurns) {
        setIsBackfilling(false)
      }
      return
    }

    if (
      !shouldTriggerContextBackfill({
        enabled,
        hasOlderTurns,
        loadingOlderTurns,
        hasLoadFn,
        hasCompaction,
        pagesRequested: pagesRef.current,
        stalled: stalledRef.current,
        inFlight: inFlightRef.current,
      })
    ) {
      if (loadingOlderTurns) setIsBackfilling(true)
      return
    }

    const fn = loadFnRef.current
    if (!fn) return

    inFlightRef.current = true
    pagesRef.current += 1
    lastTurnCountBeforeRequestRef.current = turnCount
    setIsBackfilling(true)

    Promise.resolve()
      .then(() => fn())
      .catch(() => {
        if (generationRef.current === gen) {
          stalledRef.current = true
        }
      })
      .finally(() => {
        if (generationRef.current === gen) {
          inFlightRef.current = false
          if (mountedRef.current) {
            setTick(n => n + 1)
          }
        }
      })
  }, [enabled, sessionKey, hasOlderTurns, loadingOlderTurns, hasCompaction, turnCount, tick, hasLoadFn])

  const showIndicator = enabled && !hasCompaction && (isBackfilling || (hasOlderTurns && loadingOlderTurns))
  return { isBackfilling: showIndicator }
}
