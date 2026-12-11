import { CHAT_TURNS_PAGE_LIMIT } from './session-cache.js'

/** Target window of recent turns eagerly backfilled after initial paint so long sessions populate the timeline rail. */
export const RECENT_TIMELINE_TURN_TARGET = 100

/** Hard upper bound on sequential backfill page requests per session open to guard against tiny server pages. */
export const RECENT_TIMELINE_BACKFILL_MAX_REQUESTS = 6

export type BackfillPageOutcome =
  | {
    readonly ok: true
    readonly addedCount: number
    readonly totalLoadedCount: number
    readonly hasOlderTurns: boolean
    readonly nextBeforeCursor?: string
  }
  | {
    readonly ok: false
    readonly reason: 'cancelled' | 'busy' | 'error' | 'stale-cursor'
  }

export type BackfillRecentHistoryResult = {
  readonly requestsMade: number
  readonly loadedCount: number
  readonly hasOlderTurns: boolean
  readonly nextBeforeCursor?: string
  readonly reachedTarget: boolean
}

/** Compute the page size for the next backfill request without exceeding the recent-turn target window. */
export function computeNextBackfillLimit(
  loadedTurnCount: number,
  targetTurnCount = RECENT_TIMELINE_TURN_TARGET,
  pageLimit = CHAT_TURNS_PAGE_LIMIT,
): number | undefined {
  const remaining = Math.floor(targetTurnCount) - Math.max(0, Math.floor(loadedTurnCount))
  if (remaining <= 0) return undefined
  return Math.max(1, Math.min(Math.max(1, Math.floor(pageLimit)), remaining))
}

/**
 * Progressively backfill older history pages after the initial latest page has painted, stopping as soon as:
 * - the target window (~100 turns) is reached,
 * - no older turns/cursor remain,
 * - the bounded request budget is exhausted,
 * - a page returns zero unique turns or repeats a cursor (cycle/no-progress guard),
 * - an error occurs, or
 * - the session unmounts / switches (`isCancelled()` returns true).
 */
export async function backfillRecentHistoryTurns(input: {
  readonly initialTurnCount: number
  readonly initialHasOlder: boolean
  readonly initialBeforeCursor?: string
  readonly targetTurnCount?: number
  readonly pageLimit?: number
  readonly maxRequests?: number
  readonly isCancelled: () => boolean
  readonly fetchOlderPage: (cursor: string, limit: number) => Promise<BackfillPageOutcome>
}): Promise<BackfillRecentHistoryResult> {
  const targetTurnCount = Math.max(0, Math.floor(input.targetTurnCount ?? RECENT_TIMELINE_TURN_TARGET))
  const pageLimit = Math.max(1, Math.floor(input.pageLimit ?? CHAT_TURNS_PAGE_LIMIT))
  const maxRequests = Math.max(0, Math.floor(input.maxRequests ?? RECENT_TIMELINE_BACKFILL_MAX_REQUESTS))

  let loadedCount = Math.max(0, Math.floor(input.initialTurnCount))
  let hasOlder = input.initialHasOlder
  let cursor = input.initialBeforeCursor
  let requestsMade = 0
  const seenCursors = new Set<string>()

  while (
    !input.isCancelled()
    && hasOlder
    && Boolean(cursor)
    && loadedCount < targetTurnCount
    && requestsMade < maxRequests
  ) {
    const cursorToFetch = cursor!
    if (seenCursors.has(cursorToFetch)) break
    seenCursors.add(cursorToFetch)

    const limit = computeNextBackfillLimit(loadedCount, targetTurnCount, pageLimit)
    if (limit === undefined) break

    requestsMade += 1
    const outcome = await input.fetchOlderPage(cursorToFetch, limit)
    if (input.isCancelled() || !outcome.ok) break

    loadedCount = Math.max(loadedCount, outcome.totalLoadedCount)
    hasOlder = outcome.hasOlderTurns
    cursor = outcome.nextBeforeCursor
    if (outcome.addedCount <= 0) break
  }

  return {
    requestsMade,
    loadedCount,
    hasOlderTurns: hasOlder,
    ...(cursor ? { nextBeforeCursor: cursor } : {}),
    reachedTarget: loadedCount >= targetTurnCount || !hasOlder || !cursor,
  }
}
