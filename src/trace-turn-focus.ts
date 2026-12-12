import { buildOverviewTurnSummaries } from './trace-overview-model.js'
import { frameTurnRange, type ProjectedIdleGap } from './trace-waterfall-gaps.js'
import {
  isEntryInRange,
  normalizeWaterfallRange,
  type WaterfallEntry,
  type WaterfallRange,
} from './trace-waterfall-model.js'

export type TraceTurnFocusRequest = {
  readonly seq: number
  readonly turnId: string
  readonly preferredStepId?: string
}

export type TraceTurnFocusPlan = {
  readonly turnId: string
  readonly turnNumber: number
  readonly targetEntryId: string
  readonly framedRange?: WaterfallRange
}

/**
 * Resolve the target waterfall row and framed overview zoom window for a turn-focus request.
 * Prefers the exact message/step inside the target turn when provided, and falls back cleanly
 * to the turn's first waterfall entry. Returns `undefined` when the turn has no waterfall rows.
 */
export function resolveTraceTurnFocusPlan(input: {
  readonly entries: readonly WaterfallEntry[]
  readonly hasRealTiming: boolean
  readonly collapsedGaps?: readonly ProjectedIdleGap[]
  readonly request: TraceTurnFocusRequest
}): TraceTurnFocusPlan | undefined {
  const { entries, hasRealTiming, collapsedGaps = [], request } = input
  const turnEntries = entries.filter(entry => entry.turnId === request.turnId)
  if (turnEntries.length === 0) return undefined

  const preferred = request.preferredStepId
    ? turnEntries.find(entry => entry.stepId === request.preferredStepId)
    : undefined
  const targetEntry = preferred ?? turnEntries[0]!

  const turns = buildOverviewTurnSummaries(entries, hasRealTiming)
  const turnSummary = turns.find(turn => turn.turnId === request.turnId)

  let framedRange: WaterfallRange | undefined
  if (turns.length > 1 && turnSummary) {
    const candidate = frameTurnRange(turnSummary, collapsedGaps)
    if (isEntryInRange(targetEntry, candidate)) {
      framedRange = candidate
    } else {
      const targetStart = Math.max(0, Math.min(100, targetEntry.startPct))
      const targetEnd = Math.min(100, targetStart + targetEntry.widthPct)
      framedRange = normalizeWaterfallRange(
        Math.min(candidate.startPct, targetStart),
        Math.max(candidate.endPct, targetEnd),
      )
    }
  }

  return {
    turnId: targetEntry.turnId,
    turnNumber: targetEntry.turnNumber,
    targetEntryId: targetEntry.id,
    ...(framedRange ? { framedRange } : {}),
  }
}
