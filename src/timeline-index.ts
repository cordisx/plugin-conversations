import type { CordisXTurnProjection } from 'cordisx/contracts'
import type { UnifiedTimelineEntry } from './continuation-history.js'
import type { StitchedContinuationSegment } from './continuation-timeline.js'
import { isSystemNoticeEnvelope, parseMessageEnvelope } from './message-envelope.js'
import { buildSessionTimeline, extractMessageCopyBody, type SessionTimelineEntry } from './message-interactions.js'

export const INITIAL_CHAT_TURNS_LIMIT = 20
export const JUMP_WINDOW_TURN_LIMIT = 20
export const JUMP_WINDOW_AFTER_CONTEXT = 8
const MAX_CLIENT_TIMELINE_INDEX_ENTRIES = 2000
const MAX_CLIENT_TIMELINE_PREVIEW_CHARS = 120

export type TimelineTurnIndexEntry = {
  readonly index: number
  readonly turnId?: string
  readonly messageId?: string
  readonly preview: string
  readonly timestamp?: string
  readonly cursor?: string
  readonly activeContextTokens?: number
  readonly contextWindow?: number
  readonly isCompaction?: boolean
  readonly compactionCount?: number
}

export type SessionTimelineIndex = {
  readonly totalTurns: number
  readonly turns: readonly TimelineTurnIndexEntry[]
}

export type TurnJumpPlan =
  | { readonly action: 'scroll-only'; readonly targetEntryId: string }
  | {
    readonly action: 'seek-window'
    readonly targetEntryId: string
    readonly targetIndex: number
    readonly beforeCursor?: string
    readonly limit: number
    readonly directBeforeCursor?: string
  }
  | {
    readonly action: 'paginate-older'
    readonly targetEntryId: string
    readonly targetIndex: number
  }

function cleanOptionalString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : undefined
}

function finiteNonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined
}

function finitePositiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const rounded = Math.floor(value)
  return rounded >= 1 ? rounded : undefined
}

function cleanPreviewText(raw: string | undefined): string {
  if (!raw) return ''
  const compact = raw.replace(/\s+/gu, ' ').trim()
  if (compact.length <= MAX_CLIENT_TIMELINE_PREVIEW_CHARS) return compact
  return `${compact.slice(0, MAX_CLIENT_TIMELINE_PREVIEW_CHARS - 1).trimEnd()}…`
}

/**
 * Defensively parse a Host-supplied `timelineIndex` payload.
 * Returns `undefined` if absent or malformed so older Hosts degrade cleanly.
 */
export function parseSessionTimelineIndex(raw: unknown): SessionTimelineIndex | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (!Array.isArray(record.turns)) return undefined
  const rawTotal = typeof record.totalTurns === 'number' && Number.isFinite(record.totalTurns) && record.totalTurns >= 0
    ? Math.floor(record.totalTurns)
    : undefined

  const turns: TimelineTurnIndexEntry[] = []
  for (const item of record.turns) {
    if (turns.length >= MAX_CLIENT_TIMELINE_INDEX_ENTRIES) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const rawIdx = typeof rec.index === 'number' && Number.isFinite(rec.index) && rec.index >= 1
      ? Math.floor(rec.index)
      : turns.length + 1
    const turnId = cleanOptionalString(rec.turnId, 256)
    const messageId = cleanOptionalString(rec.messageId, 256)
    const preview = typeof rec.preview === 'string' ? cleanPreviewText(rec.preview) : ''
    const timestamp = cleanOptionalString(rec.timestamp, 64)
    const cursor = cleanOptionalString(rec.cursor, 512)
    const activeContextTokens = finiteNonNegativeInt(rec.activeContextTokens)
    const contextWindow = finitePositiveInt(rec.contextWindow)
    const compactionCount = finitePositiveInt(rec.compactionCount)
    const isCompaction = rec.isCompaction === true || (compactionCount !== undefined && compactionCount > 0)
    turns.push({
      index: rawIdx,
      ...(turnId ? { turnId } : {}),
      ...(messageId ? { messageId } : {}),
      preview,
      ...(timestamp ? { timestamp } : {}),
      ...(cursor ? { cursor } : {}),
      ...(activeContextTokens !== undefined ? { activeContextTokens } : {}),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(isCompaction ? { isCompaction: true } : {}),
      ...(compactionCount !== undefined ? { compactionCount } : {}),
    })
  }

  const totalTurns = Math.max(rawTotal ?? turns.length, turns.length)
  return { totalTurns, turns }
}

/** Generate a deterministic timeline entry ID for an indexed turn entry. */
export function indexedTurnEntryId(entry: Pick<TimelineTurnIndexEntry, 'index' | 'turnId'>): string {
  return entry.turnId || `indexed-turn-${entry.index}`
}

function previewFromTurnProjection(turn: CordisXTurnProjection): string {
  const userItem = turn.items.find(item => {
    if (item.kind !== 'user-message' || !item.text?.trim()) return false
    return !isSystemNoticeEnvelope(parseMessageEnvelope(item.text))
  })
  const assistantItem = turn.items.find(item => item.kind === 'assistant-message' && item.text?.trim())
  const raw = userItem?.text ?? assistantItem?.text
  if (!raw) return ''
  const parsed = parseMessageEnvelope(raw)
  if (isSystemNoticeEnvelope(parsed)) return ''
  return cleanPreviewText(extractMessageCopyBody(raw).body || (parsed.version === 'plain' ? raw : ''))
}

/**
 * Merge a Host `timelineIndex` with any newly streamed/appended live turns at the tail
 * so live replies immediately appear on the rail without waiting for a full index refresh.
 */
export function mergeTimelineIndexWithTailTurns(
  index: SessionTimelineIndex | undefined,
  tailTurns: readonly CordisXTurnProjection[],
): SessionTimelineIndex | undefined {
  if (!index) return undefined
  if (tailTurns.length === 0) return index
  const knownIds = new Set(index.turns.map(t => t.turnId).filter((id): id is string => Boolean(id)))
  const appended: TimelineTurnIndexEntry[] = []
  let nextIndex = Math.max(index.totalTurns, index.turns.at(-1)?.index ?? 0)
  for (const turn of tailTurns) {
    if (!turn.id || knownIds.has(turn.id)) continue
    knownIds.add(turn.id)
    nextIndex += 1
    const userItem = turn.items.find(item => item.kind === 'user-message')
    const ts = turn.startedAt ?? userItem?.startedAt
    appended.push({
      index: nextIndex,
      turnId: turn.id,
      ...(userItem?.id ? { messageId: userItem.id } : {}),
      preview: previewFromTurnProjection(turn),
      ...(ts ? { timestamp: ts } : {}),
    })
  }
  if (appended.length === 0) return index
  const mergedTurns = [...index.turns, ...appended]
  const bounded = mergedTurns.length > MAX_CLIENT_TIMELINE_INDEX_ENTRIES
    ? mergedTurns.slice(mergedTurns.length - MAX_CLIENT_TIMELINE_INDEX_ENTRIES)
    : mergedTurns
  return {
    totalTurns: Math.max(index.totalTurns + appended.length, nextIndex),
    turns: bounded,
  }
}

/**
 * Build the complete unified timeline rail entries from stitched segments + optional Host
 * `timelineIndex` for the head session. When `headTimelineIndex` is present, EVERY head turn
 * renders immediately in one shot (loaded turns enriched with full details, unloaded turns
 * backed by the lightweight Host index with zero incremental tick jumping).
 */
export function buildIndexedSessionTimeline(input: {
  readonly segments: readonly StitchedContinuationSegment[]
  readonly headTimelineIndex?: SessionTimelineIndex
  readonly scopedTurnKey: (ref: StitchedContinuationSegment['chat']['ref'], turnId: string, isHead: boolean) => string
}): readonly UnifiedTimelineEntry[] {
  const { segments, headTimelineIndex, scopedTurnKey } = input
  if (segments.length === 0) return []

  const result: UnifiedTimelineEntry[] = []
  let runningIndex = 1

  for (const segment of segments) {
    for (const event of segment.leadingEvents) {
      result.push({ kind: 'continuation', entryId: event.eventId, event })
    }

    const loadedEntries = buildSessionTimeline(segment.chat)
    if (segment.isHead && headTimelineIndex && headTimelineIndex.turns.length > 0) {
      const loadedByTurnId = new Map<string, SessionTimelineEntry>()
      for (const loaded of loadedEntries) {
        loadedByTurnId.set(loaded.turnId, loaded)
      }
      const matchedLoadedIds = new Set<string>()
      const totalTurns = Math.max(headTimelineIndex.totalTurns, headTimelineIndex.turns.length)
      const headOffset = runningIndex - 1

      for (const idxEntry of headTimelineIndex.turns) {
        const entryId = indexedTurnEntryId(idxEntry)
        const loaded = idxEntry.turnId ? loadedByTurnId.get(idxEntry.turnId) : undefined
        const displayIndex = headOffset + idxEntry.index
        if (loaded) {
          matchedLoadedIds.add(loaded.turnId)
          result.push({
            kind: 'turn',
            ...loaded,
            snippet: loaded.snippet || idxEntry.preview,
            index: displayIndex,
            totalTurns: headOffset + totalTurns,
            loaded: true,
            ...(idxEntry.timestamp ? { timestamp: idxEntry.timestamp } : {}),
            ...(idxEntry.cursor ? { cursor: idxEntry.cursor } : {}),
            entryId: scopedTurnKey(segment.chat.ref, loaded.turnId, true),
          })
        } else {
          result.push({
            kind: 'turn',
            entryId,
            turnId: entryId,
            index: displayIndex,
            totalTurns: headOffset + totalTurns,
            loaded: false,
            state: 'completed',
            labelKind: 'user',
            snippet: idxEntry.preview,
            ...(idxEntry.timestamp ? { timestamp: idxEntry.timestamp } : {}),
            ...(idxEntry.cursor ? { cursor: idxEntry.cursor } : {}),
            hasToolActivity: false,
            hasUnknownActivity: false,
          })
        }
      }

      // Append any brand-new optimistic/live loaded turns not yet reflected in the Host index.
      let tailIndex = headOffset + totalTurns
      for (const loaded of loadedEntries) {
        if (matchedLoadedIds.has(loaded.turnId)) continue
        tailIndex += 1
        result.push({
          kind: 'turn',
          ...loaded,
          index: tailIndex,
          totalTurns: tailIndex,
          loaded: true,
          entryId: scopedTurnKey(segment.chat.ref, loaded.turnId, true),
        })
      }
      runningIndex = tailIndex + 1
    } else {
      for (const turn of loadedEntries) {
        const entryId = scopedTurnKey(segment.chat.ref, turn.turnId, segment.isHead)
        result.push({
          kind: 'turn',
          ...turn,
          index: runningIndex,
          loaded: true,
          entryId,
        })
        runningIndex += 1
      }
    }

    if (segment.transitionToNext) {
      result.push({
        kind: 'continuation',
        entryId: segment.transitionToNext.eventId,
        event: segment.transitionToNext,
      })
    }
    for (const event of segment.trailingEvents) {
      result.push({ kind: 'continuation', entryId: event.eventId, event })
    }
  }

  return result
}

/**
 * Plan how to jump to a clicked timeline entry:
 * - Already loaded in DOM -> smooth scroll with 0 RPCs.
 * - Unloaded with Host index cursors -> 1-shot O(1) seek around the target turn.
 * - Unloaded without cursors (legacy/mock server) -> bounded backward pagination fallback.
 */
export function planTurnJumpWindow(input: {
  readonly timelineIndex: SessionTimelineIndex | undefined
  readonly targetEntryId: string
  readonly loadedTurnIds: ReadonlySet<string>
  readonly windowSize?: number
  readonly afterContext?: number
}): TurnJumpPlan | undefined {
  const {
    timelineIndex,
    targetEntryId,
    loadedTurnIds,
    windowSize = JUMP_WINDOW_TURN_LIMIT,
    afterContext = JUMP_WINDOW_AFTER_CONTEXT,
  } = input

  if (loadedTurnIds.has(targetEntryId)) {
    return { action: 'scroll-only', targetEntryId }
  }
  if (!timelineIndex || timelineIndex.turns.length === 0) return undefined

  const pos = timelineIndex.turns.findIndex(entry => indexedTurnEntryId(entry) === targetEntryId)
  if (pos < 0) return undefined

  const targetEntry = timelineIndex.turns[pos]!
  const totalCount = timelineIndex.turns.length
  const desiredEndPos = Math.min(totalCount - 1, pos + afterContext)
  // To read turns up through `desiredEndPos` (inclusive), pass `beforeCursor` = cursor of `desiredEndPos + 1`.
  const endBoundaryEntry = desiredEndPos + 1 < totalCount ? timelineIndex.turns[desiredEndPos + 1] : undefined
  const directBoundaryEntry = pos + 1 < totalCount ? timelineIndex.turns[pos + 1] : undefined

  const hasSeekCursor = desiredEndPos + 1 >= totalCount || Boolean(endBoundaryEntry?.cursor)
  if (hasSeekCursor) {
    return {
      action: 'seek-window',
      targetEntryId,
      targetIndex: targetEntry.index,
      ...(endBoundaryEntry?.cursor ? { beforeCursor: endBoundaryEntry.cursor } : {}),
      limit: Math.max(windowSize, desiredEndPos - pos + 4),
      ...(directBoundaryEntry?.cursor ? { directBeforeCursor: directBoundaryEntry.cursor } : {}),
    }
  }

  return {
    action: 'paginate-older',
    targetEntryId,
    targetIndex: targetEntry.index,
  }
}

/** Compute the 1-based timeline index bounds `[startIndex, endIndex]` for a loaded turn slice. */
export function resolveLoadedTurnIndexRange(
  timelineIndex: SessionTimelineIndex | undefined,
  loadedTurns: readonly CordisXTurnProjection[],
): { readonly startPos: number; readonly endPos: number } | undefined {
  if (!timelineIndex || timelineIndex.turns.length === 0 || loadedTurns.length === 0) return undefined
  const posByTurnId = new Map<string, number>()
  timelineIndex.turns.forEach((entry, pos) => {
    if (entry.turnId) posByTurnId.set(entry.turnId, pos)
  })
  let startPos = Number.POSITIVE_INFINITY
  let endPos = -1
  for (const turn of loadedTurns) {
    const pos = posByTurnId.get(turn.id)
    if (pos !== undefined) {
      if (pos < startPos) startPos = pos
      if (pos > endPos) endPos = pos
    }
  }
  if (endPos < 0 || !Number.isFinite(startPos)) return undefined
  return { startPos, endPos }
}
