import type { CordisXSessionProjection, CordisXTaskContentItem } from 'cordisx/contracts'
import { parseCodexStructuredUserMessage } from './codex-structured-comments.js'
import { resolveActivityProjection } from './history-activity.js'
import { extractMessageCopyBody } from './message-interactions.js'
import {
  cleanSingleLinePreview,
  estimateTextTokens,
  extractActivityCopyParts,
  formatCompactNumber,
  formatDurationMs,
} from './trace-analytics.js'
import { isUnfoldedNotableToolCall } from './turn-process-folding.js'

export type WaterfallFilterKind = 'all' | 'reasoning' | 'tool' | 'message' | 'error'

export type WaterfallAxisMode = 'turn' | 'session'

export type WaterfallEntryCategory = 'reasoning' | 'tool' | 'notable-tool' | 'message' | 'error'

export type WaterfallEntryStatus = 'completed' | 'failed' | 'declined' | 'retry' | 'in-progress'

export type WaterfallEntry = {
  readonly id: string
  readonly stepId: string
  readonly turnId: string
  readonly turnNumber: number
  readonly itemIndex: number
  readonly isActivityStep: boolean
  readonly messageRole?: 'user' | 'assistant'
  readonly category: WaterfallEntryCategory
  readonly name: string
  readonly sublabel: string
  readonly status: WaterfallEntryStatus
  readonly exitCode?: number
  readonly isError: boolean
  readonly isRetry: boolean
  readonly byteSize: number
  readonly estTokens: number
  readonly absStartMs?: number
  readonly absEndMs?: number
  readonly startOffsetMs?: number
  readonly durationMs?: number
  readonly startPct: number
  readonly widthPct: number
  readonly turnAbsStartMs?: number
  readonly turnOffsetMs?: number
  readonly turnDurationMs?: number
  readonly turnStartPct: number
  readonly turnWidthPct: number
  readonly payloadText: string
  readonly responseText?: string
  readonly rawJson: string
  readonly searchHaystack: string
}

export type WaterfallRange = {
  readonly startPct: number
  readonly endPct: number
}

export const FULL_WATERFALL_RANGE: WaterfallRange = { startPct: 0, endPct: 100 }

export type WaterfallTurnSpan = {
  readonly turnId: string
  readonly turnNumber: number
  readonly absStartMs?: number
  readonly absEndMs?: number
  readonly durationMs?: number
  readonly entryCount: number
  readonly toolCount: number
  readonly hasRealTiming: boolean
}

export type TraceWaterfallData = {
  readonly entries: readonly WaterfallEntry[]
  readonly turnSpans: readonly WaterfallTurnSpan[]
  readonly hasRealTiming: boolean
  readonly minStartMs?: number
  readonly maxEndMs?: number
  readonly totalSpanMs?: number
  readonly totalTokens: number
  readonly totalBytes: number
  readonly rulerTicks: readonly string[]
}

const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : undefined

function utf8ByteLength(text: string): number {
  if (!text) return 0
  if (textEncoder) return textEncoder.encode(text).length
  return text.length
}

function readTimestampMs(obj: unknown, keys: readonly string[]): number | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  for (const k of keys) {
    const v = Reflect.get(obj, k)
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
    if (typeof v === 'string' && v.trim()) {
      const parsed = Date.parse(v)
      if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
  }
  return undefined
}

function readFiniteNumber(obj: unknown, keys: readonly string[]): number | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  for (const k of keys) {
    const v = Reflect.get(obj, k)
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v
  }
  return undefined
}

/** Format UTF-8 byte sizes compactly (`420 B`, `1.4 KB`, `2.1 MB`). */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

type RawWaterfallRow = {
  readonly id: string
  readonly stepId: string
  readonly turnId: string
  readonly turnNumber: number
  readonly itemIndex: number
  readonly isActivityStep: boolean
  readonly messageRole?: 'user' | 'assistant'
  readonly category: WaterfallEntryCategory
  readonly name: string
  readonly sublabel: string
  readonly status: WaterfallEntryStatus
  readonly exitCode?: number
  readonly isError: boolean
  readonly isRetry: boolean
  readonly byteSize: number
  readonly estTokens: number
  readonly startMs?: number
  readonly endMs?: number
  readonly durationMs?: number
  readonly weight: number
  readonly payloadText: string
  readonly responseText?: string
  readonly rawJson: string
  readonly searchHaystack: string
}

function serializeRawItem(item: CordisXTaskContentItem, turnId: string, turnNumber: number): string {
  try {
    return JSON.stringify({ turnId, turnNumber, item }, null, 2)
  } catch {
    return JSON.stringify({ turnId, turnNumber, id: item.id, kind: item.kind }, null, 2)
  }
}

/**
 * Build Chrome DevTools Network Waterfall entries from a projected session.
 * Uses real timestamps when available on items, and falls back transparently to
 * token/complexity-weighted sequential spans so every session renders a clean waterfall.
 */
export function buildTraceWaterfall(
  chat: CordisXSessionProjection,
  labels?: {
    readonly userMessage?: string
    readonly assistantMessage?: string
    readonly reasoning?: string
    readonly compaction?: string
    readonly error?: string
  },
): TraceWaterfallData {
  const userLabel = labels?.userMessage ?? 'User message'
  const assistantLabel = labels?.assistantMessage ?? 'Assistant reply'
  const reasoningLabel = labels?.reasoning ?? 'Reasoning'
  const compactionLabel = labels?.compaction ?? 'Compaction'
  const errorLabel = labels?.error ?? 'Error'

  const rawRows: RawWaterfallRow[] = []
  const turnTimingMeta = new Map<
    string,
    {
      readonly turnNumber: number
      readonly startMs?: number
      readonly endMs?: number
      readonly durationMs?: number
    }
  >()
  let totalTokens = 0
  let totalBytes = 0

  for (let tIndex = 0; tIndex < chat.turns.length; tIndex += 1) {
    const turn = chat.turns[tIndex]!
    const turnNumber = tIndex + 1
    const explicitTurnStart = readTimestampMs(turn, ['startedAt', 'createdAt', 'timestamp'])
    const explicitTurnEnd = readTimestampMs(turn, ['completedAt', 'finishedAt', 'updatedAt'])
    const explicitTurnDur = readFiniteNumber(turn, ['durationMs', 'elapsedMs', 'latencyMs'])
      ?? (explicitTurnStart !== undefined && explicitTurnEnd !== undefined && explicitTurnEnd >= explicitTurnStart
        ? explicitTurnEnd - explicitTurnStart
        : undefined)
    turnTimingMeta.set(turn.id, {
      turnNumber,
      ...(explicitTurnStart !== undefined ? { startMs: explicitTurnStart } : {}),
      ...(explicitTurnEnd !== undefined ? { endMs: explicitTurnEnd } : {}),
      ...(explicitTurnDur !== undefined ? { durationMs: explicitTurnDur } : {}),
    })
    const lastActivityIndex = turn.items.findLastIndex(
      i => i.kind !== 'user-message' && i.kind !== 'assistant-message',
    )
    let lastFailedToolName: string | undefined

    for (let itemIndex = 0; itemIndex < turn.items.length; itemIndex += 1) {
      const item = turn.items[itemIndex]!
      const startMs = readTimestampMs(item, ['startedAt', 'createdAt', 'timestamp'])
      const endMs = readTimestampMs(item, ['completedAt', 'finishedAt', 'updatedAt'])
      const explicitDuration = readFiniteNumber(item, ['durationMs', 'elapsedMs', 'latencyMs'])
      const durationMs = explicitDuration
        ?? (startMs !== undefined && endMs !== undefined && endMs >= startMs ? endMs - startMs : undefined)
      const rawJson = serializeRawItem(item, turn.id, turnNumber)

      if (item.kind === 'user-message' || item.kind === 'assistant-message') {
        const isUser = item.kind === 'user-message'
        const { body } = extractMessageCopyBody(item.text)
        const structured = isUser ? parseCodexStructuredUserMessage(body) : undefined
        const cleanBody = structured ? (structured.requestText || structured.comments[0]?.text || body) : body
        const byteSize = utf8ByteLength(body)
        const estTokens = estimateTextTokens(body)
        totalTokens += estTokens
        totalBytes += byteSize
        const name = isUser ? userLabel : assistantLabel
        const sublabel = cleanSingleLinePreview(cleanBody, 84)
        const status: WaterfallEntryStatus = turn.state === 'in-progress' && itemIndex === turn.items.length - 1
          ? 'in-progress'
          : 'completed'
        rawRows.push({
          id: `${turn.id}:${item.id}`,
          stepId: item.id,
          turnId: turn.id,
          turnNumber,
          itemIndex,
          isActivityStep: false,
          messageRole: isUser ? 'user' : 'assistant',
          category: 'message',
          name,
          sublabel,
          status,
          isError: false,
          isRetry: false,
          byteSize,
          estTokens,
          ...(startMs !== undefined ? { startMs } : {}),
          ...(endMs !== undefined ? { endMs } : {}),
          ...(durationMs !== undefined ? { durationMs } : {}),
          weight: Math.max(18, estTokens),
          payloadText: isUser ? body : `${assistantLabel} (#${turnNumber})`,
          ...(isUser ? {} : { responseText: body }),
          rawJson,
          searchHaystack: `${name} ${sublabel} ${body} #${turnNumber}`.toLowerCase(),
        })
        continue
      }

      const projection = resolveActivityProjection(
        item,
        turn.state,
        turn.state === 'in-progress' && itemIndex === lastActivityIndex,
      )
      const text = item.text ?? ''
      const byteSize = utf8ByteLength(text)
      const estTokens = estimateTextTokens(text)
      totalTokens += estTokens
      totalBytes += byteSize

      const copyParts = extractActivityCopyParts(item, projection)
      const isError = projection.kind === 'error'
        || projection.state === 'failed'
        || projection.state === 'declined'
        || (projection.exitCode !== undefined && projection.exitCode !== 0)
      const toolName = projection.name ?? projection.kind
      let isRetry = false
      if (projection.kind === 'tool') {
        if (lastFailedToolName && lastFailedToolName === toolName) isRetry = true
        lastFailedToolName = isError ? toolName : undefined
      }

      const isNotable = projection.kind === 'tool' && isUnfoldedNotableToolCall(item, projection)
      const category: WaterfallEntryCategory = isError && projection.kind === 'error'
        ? 'error'
        : projection.kind === 'reasoning'
        ? 'reasoning'
        : projection.kind === 'tool'
        ? (isNotable ? 'notable-tool' : 'tool')
        : 'tool'
      const name = projection.kind === 'tool'
        ? toolName
        : projection.kind === 'reasoning'
        ? reasoningLabel
        : projection.kind === 'compaction'
        ? compactionLabel
        : projection.kind === 'error'
        ? errorLabel
        : toolName
      const status: WaterfallEntryStatus = projection.state === 'declined'
        ? 'declined'
        : isError
        ? 'failed'
        : isRetry
        ? 'retry'
        : projection.state === 'in-progress'
        ? 'in-progress'
        : 'completed'
      const sublabel = cleanSingleLinePreview(
        projection.kind === 'tool' ? copyParts.inputText.replace(/^[^\n]+\n?/u, '') || text : text,
        84,
      )

      rawRows.push({
        id: `${turn.id}:${item.id}`,
        stepId: item.id,
        turnId: turn.id,
        turnNumber,
        itemIndex,
        isActivityStep: true,
        category,
        name,
        sublabel,
        status,
        ...(projection.exitCode !== undefined ? { exitCode: projection.exitCode } : {}),
        isError,
        isRetry,
        byteSize,
        estTokens,
        ...(startMs !== undefined ? { startMs } : {}),
        ...(endMs !== undefined ? { endMs } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        weight: Math.max(20, durationMs !== undefined ? Math.max(20, durationMs) : estTokens + 24),
        payloadText: copyParts.inputText,
        ...(copyParts.outputText ? { responseText: copyParts.outputText } : {}),
        rawJson,
        searchHaystack: `${name} ${sublabel} ${text} ${status} #${turnNumber}`.toLowerCase(),
      })
    }
  }

  // Determine whether real timestamps span multiple points so we can show an exact time ruler.
  const timedStarts = rawRows.map(r => r.startMs).filter((v): v is number => v !== undefined)
  const timedEnds = rawRows
    .map(r => r.endMs ?? (r.startMs !== undefined && r.durationMs !== undefined ? r.startMs + r.durationMs : r.startMs))
    .filter((v): v is number => v !== undefined)
  const minStartMs = timedStarts.length > 0 ? Math.min(...timedStarts) : undefined
  const maxEndMs = timedEnds.length > 0 ? Math.max(...timedEnds) : undefined
  const hasRealTiming = minStartMs !== undefined
    && maxEndMs !== undefined
    && maxEndMs > minStartMs
    && timedStarts.length >= Math.max(2, Math.ceil(rawRows.length * 0.6))
  const totalSpanMs = hasRealTiming ? Math.max(1, maxEndMs - minStartMs) : undefined

  const totalWeight = Math.max(1, rawRows.reduce((sum, r) => sum + r.weight, 0))
  let cursorWeight = 0

  // Compute per-turn normalized geometry (`0..100%` within each turn's own duration or weight).
  const rowsByTurn = new Map<string, RawWaterfallRow[]>()
  for (const row of rawRows) {
    const bucket = rowsByTurn.get(row.turnId)
    if (bucket) bucket.push(row)
    else rowsByTurn.set(row.turnId, [row])
  }

  const turnSpans: WaterfallTurnSpan[] = []
  const perTurnGeometry = new Map<
    string,
    {
      readonly turnAbsStartMs?: number
      readonly turnOffsetMs?: number
      readonly turnDurationMs?: number
      readonly turnStartPct: number
      readonly turnWidthPct: number
    }
  >()

  for (const [turnId, turnRows] of rowsByTurn.entries()) {
    const meta = turnTimingMeta.get(turnId)
    const turnNumber = meta?.turnNumber ?? turnRows[0]!.turnNumber
    const rowStarts = turnRows.map(r => r.startMs).filter((v): v is number => v !== undefined)
    const rowEnds = turnRows
      .map(r =>
        r.endMs ?? (r.startMs !== undefined && r.durationMs !== undefined ? r.startMs + r.durationMs : r.startMs)
      )
      .filter((v): v is number => v !== undefined)
    const minItemStart = rowStarts.length > 0 ? Math.min(...rowStarts) : undefined
    const maxItemEnd = rowEnds.length > 0 ? Math.max(...rowEnds) : undefined
    const absStartMs = minItemStart !== undefined && meta?.startMs !== undefined
      ? Math.min(minItemStart, meta.startMs)
      : (minItemStart ?? meta?.startMs)
    const absEndMs = maxItemEnd !== undefined && meta?.endMs !== undefined
      ? Math.max(maxItemEnd, meta.endMs)
      : (maxItemEnd ?? meta?.endMs)
    const spanFromTimestamps = absStartMs !== undefined && absEndMs !== undefined && absEndMs > absStartMs
      ? absEndMs - absStartMs
      : undefined
    const summedRowDur = turnRows.reduce((acc, r) => acc + (r.durationMs ?? 0), 0)
    const turnDurationMs = spanFromTimestamps
      ?? meta?.durationMs
      ?? (summedRowDur > 0 ? summedRowDur : undefined)
    const turnHasRealTiming = absStartMs !== undefined
      && spanFromTimestamps !== undefined
      && spanFromTimestamps > 0
      && rowStarts.length >= Math.max(1, Math.ceil(turnRows.length * 0.5))

    const toolCount = turnRows.filter(r => r.category === 'tool' || r.category === 'notable-tool').length
    turnSpans.push({
      turnId,
      turnNumber,
      ...(absStartMs !== undefined ? { absStartMs } : {}),
      ...(absEndMs !== undefined ? { absEndMs } : {}),
      ...(turnDurationMs !== undefined ? { durationMs: turnDurationMs } : {}),
      entryCount: turnRows.length,
      toolCount,
      hasRealTiming: turnHasRealTiming,
    })

    const turnTotalWeight = Math.max(1, turnRows.reduce((sum, r) => sum + r.weight, 0))
    let turnCursorWeight = 0
    for (const row of turnRows) {
      let turnStartPct: number
      let turnWidthPct: number
      let turnOffsetMs: number | undefined

      if (
        turnHasRealTiming && absStartMs !== undefined && spanFromTimestamps !== undefined && row.startMs !== undefined
      ) {
        turnOffsetMs = Math.max(0, row.startMs - absStartMs)
        const dur = row.durationMs ?? (row.endMs !== undefined ? Math.max(0, row.endMs - row.startMs) : 0)
        turnStartPct = Math.min(98, Math.max(0, (turnOffsetMs / spanFromTimestamps) * 100))
        const rawWidth = dur > 0
          ? (dur / spanFromTimestamps) * 100
          : (turnRows.length === 1 ? 100 : 2)
        turnWidthPct = Math.min(100 - turnStartPct, Math.max(2, rawWidth))
      } else if (turnRows.length === 1) {
        turnStartPct = 0
        turnWidthPct = 100
      } else {
        turnStartPct = (turnCursorWeight / turnTotalWeight) * 100
        const rawWidth = (row.weight / turnTotalWeight) * 100
        turnWidthPct = Math.min(100 - turnStartPct, Math.max(2.2, rawWidth))
      }
      turnCursorWeight += row.weight

      perTurnGeometry.set(row.id, {
        ...(absStartMs !== undefined ? { turnAbsStartMs: absStartMs } : {}),
        ...(turnOffsetMs !== undefined ? { turnOffsetMs } : {}),
        ...(turnDurationMs !== undefined ? { turnDurationMs } : {}),
        turnStartPct: Number(turnStartPct.toFixed(2)),
        turnWidthPct: Number(turnWidthPct.toFixed(2)),
      })
    }
  }

  const entries: WaterfallEntry[] = rawRows.map(row => {
    let startPct: number
    let widthPct: number
    let startOffsetMs: number | undefined

    if (hasRealTiming && minStartMs !== undefined && totalSpanMs !== undefined && row.startMs !== undefined) {
      startOffsetMs = Math.max(0, row.startMs - minStartMs)
      const dur = row.durationMs ?? (row.endMs !== undefined ? Math.max(0, row.endMs - row.startMs) : 0)
      startPct = Math.min(98, Math.max(0, (startOffsetMs / totalSpanMs) * 100))
      const rawWidth = dur > 0 ? (dur / totalSpanMs) * 100 : 2
      widthPct = Math.min(100 - startPct, Math.max(2, rawWidth))
    } else {
      startPct = (cursorWeight / totalWeight) * 100
      const rawWidth = (row.weight / totalWeight) * 100
      widthPct = Math.min(100 - startPct, Math.max(2.2, rawWidth))
    }
    cursorWeight += row.weight

    const absStartMs = row.startMs
    const absEndMs = row.endMs
      ?? (row.startMs !== undefined && row.durationMs !== undefined ? row.startMs + row.durationMs : row.startMs)
    const turnGeo = perTurnGeometry.get(row.id) ?? { turnStartPct: 0, turnWidthPct: 100 }

    return {
      id: row.id,
      stepId: row.stepId,
      turnId: row.turnId,
      turnNumber: row.turnNumber,
      itemIndex: row.itemIndex,
      isActivityStep: row.isActivityStep,
      ...(row.messageRole ? { messageRole: row.messageRole } : {}),
      category: row.category,
      name: row.name,
      sublabel: row.sublabel,
      status: row.status,
      ...(row.exitCode !== undefined ? { exitCode: row.exitCode } : {}),
      isError: row.isError,
      isRetry: row.isRetry,
      byteSize: row.byteSize,
      estTokens: row.estTokens,
      ...(absStartMs !== undefined ? { absStartMs } : {}),
      ...(absEndMs !== undefined ? { absEndMs } : {}),
      ...(startOffsetMs !== undefined ? { startOffsetMs } : {}),
      ...(row.durationMs !== undefined ? { durationMs: row.durationMs } : {}),
      startPct: Number(startPct.toFixed(2)),
      widthPct: Number(widthPct.toFixed(2)),
      ...(turnGeo.turnAbsStartMs !== undefined ? { turnAbsStartMs: turnGeo.turnAbsStartMs } : {}),
      ...(turnGeo.turnOffsetMs !== undefined ? { turnOffsetMs: turnGeo.turnOffsetMs } : {}),
      ...(turnGeo.turnDurationMs !== undefined ? { turnDurationMs: turnGeo.turnDurationMs } : {}),
      turnStartPct: turnGeo.turnStartPct,
      turnWidthPct: turnGeo.turnWidthPct,
      payloadText: row.payloadText,
      ...(row.responseText ? { responseText: row.responseText } : {}),
      rawJson: row.rawJson,
      searchHaystack: row.searchHaystack,
    }
  })

  const rulerTicks = hasRealTiming && totalSpanMs !== undefined
    ? [0, 0.25, 0.5, 0.75, 1].map(ratio => formatDurationMs(Math.round(totalSpanMs * ratio)) ?? '0ms')
    : ['0%', '25%', '50%', '75%', '100%']

  return {
    entries,
    turnSpans,
    hasRealTiming,
    ...(minStartMs !== undefined ? { minStartMs } : {}),
    ...(maxEndMs !== undefined ? { maxEndMs } : {}),
    ...(totalSpanMs !== undefined ? { totalSpanMs } : {}),
    totalTokens,
    totalBytes,
    rulerTicks,
  }
}

/** Normalize two drag percentages into a clamped `[startPct, endPct]` window (`>= 2%` wide). */
export function normalizeWaterfallRange(a: number, b: number): WaterfallRange {
  const clampedA = Math.min(100, Math.max(0, a))
  const clampedB = Math.min(100, Math.max(0, b))
  let start = Math.min(clampedA, clampedB)
  let end = Math.max(clampedA, clampedB)
  if (end - start < 2) {
    if (start + 2 <= 100) end = start + 2
    else start = Math.max(0, end - 2)
  }
  return {
    startPct: Number(start.toFixed(2)),
    endPct: Number(end.toFixed(2)),
  }
}

/** Return true when a waterfall range is zoomed inside `0..100%`. */
export function isWaterfallRangeBrushed(range: WaterfallRange): boolean {
  return range.startPct > 0.5 || range.endPct < 99.5
}

/** Return true when an entry's bar intersects the selected overview time window. */
export function isEntryInRange(entry: WaterfallEntry, range: WaterfallRange): boolean {
  if (!isWaterfallRangeBrushed(range)) return true
  const entryStart = entry.startPct
  const entryEnd = entry.startPct + entry.widthPct
  return entryEnd >= range.startPct && entryStart <= range.endPct
}

/** Re-project an entry's horizontal bar into the zoomed `[0..100%]` viewport of `range`. */
export function projectBarToRange(
  entry: WaterfallEntry,
  range: WaterfallRange,
): { readonly leftPct: number; readonly widthPct: number } {
  const span = Math.max(1, range.endPct - range.startPct)
  const clippedStart = Math.max(range.startPct, entry.startPct)
  const clippedEnd = Math.min(range.endPct, entry.startPct + entry.widthPct)
  const leftPct = Math.min(98, Math.max(0, ((clippedStart - range.startPct) / span) * 100))
  const rawWidth = Math.max(0, ((clippedEnd - clippedStart) / span) * 100)
  const widthPct = Math.min(100 - leftPct, Math.max(2, rawWidth))
  return {
    leftPct: Number(leftPct.toFixed(2)),
    widthPct: Number(widthPct.toFixed(2)),
  }
}

/**
 * Resolve horizontal bar coordinates (`0..100%`) under either:
 * - `'turn'` (default): normalized to that entry's own turn duration (`0..100%` of the turn)
 * - `'session'`: projected across the whole-session range (`range`)
 */
export function resolveWaterfallBarPosition(
  entry: WaterfallEntry,
  range: WaterfallRange,
  axisMode: WaterfallAxisMode,
): { readonly leftPct: number; readonly widthPct: number } {
  if (axisMode === 'turn') {
    return {
      leftPct: entry.turnStartPct,
      widthPct: entry.turnWidthPct,
    }
  }
  return projectBarToRange(entry, range)
}

/**
 * Compute 5 evenly spaced ruler ticks for per-turn normalized mode:
 * - Exact duration ticks when a single turn with real duration is visible
 * - Normalized `0%..100%` turn-progress ticks when multiple turns are shown together
 */
export function computeTurnAxisRulerTicks(
  filteredEntries: readonly WaterfallEntry[],
  turnSpans: readonly WaterfallTurnSpan[],
): readonly string[] {
  const visibleTurnIds = new Set<string>()
  for (const entry of filteredEntries) visibleTurnIds.add(entry.turnId)
  if (visibleTurnIds.size === 1) {
    const onlyTurnId = Array.from(visibleTurnIds)[0]
    const span = turnSpans.find(t => t.turnId === onlyTurnId)
    if (span?.durationMs !== undefined && span.durationMs > 0) {
      return [0, 0.25, 0.5, 0.75, 1].map(ratio => formatDurationMs(Math.round(span.durationMs! * ratio)) ?? '0ms')
    }
  }
  return ['0%', '25%', '50%', '75%', '100%']
}

/** Compute 5 evenly spaced ruler ticks for the zoomed waterfall range. */
export function computeZoomedRulerTicks(
  range: WaterfallRange,
  hasRealTiming: boolean,
  totalSpanMs: number | undefined,
): readonly string[] {
  const span = range.endPct - range.startPct
  return [0, 0.25, 0.5, 0.75, 1].map(ratio => {
    const pct = range.startPct + span * ratio
    if (hasRealTiming && totalSpanMs !== undefined) {
      return formatDurationMs(Math.round((pct / 100) * totalSpanMs)) ?? '0ms'
    }
    return `${Math.round(pct)}%`
  })
}

/** Filter waterfall entries by DevTools type pill, optional exact tool filter, brushed range, and keyword query. */
export function filterWaterfallEntries(
  entries: readonly WaterfallEntry[],
  input: {
    readonly typeFilter: WaterfallFilterKind
    readonly toolFilter?: string
    readonly query?: string
    readonly range?: WaterfallRange
  },
): readonly WaterfallEntry[] {
  const needle = input.query?.trim().toLowerCase() ?? ''
  return entries.filter(entry => {
    if (input.range && !isEntryInRange(entry, input.range)) return false
    if (input.toolFilter) {
      if ((entry.category !== 'tool' && entry.category !== 'notable-tool') || entry.name !== input.toolFilter) {
        return false
      }
    }
    if (input.typeFilter === 'reasoning' && entry.category !== 'reasoning') return false
    if (input.typeFilter === 'tool' && entry.category !== 'tool' && entry.category !== 'notable-tool') return false
    if (input.typeFilter === 'message' && entry.category !== 'message') return false
    if (input.typeFilter === 'error' && !entry.isError && !entry.isRetry) return false
    if (needle && !entry.searchHaystack.includes(needle)) return false
    return true
  })
}

/** Build a compact summary label for the right edge of the DevTools filter bar. */
export function formatWaterfallSummary(
  filteredCount: number,
  totalCount: number,
  totalTokens: number,
  totalSpanMs: number | undefined,
  itemsWord: string,
): string {
  const parts = [`${filteredCount} / ${totalCount} ${itemsWord}`, `~${formatCompactNumber(totalTokens)} tok`]
  const dur = formatDurationMs(totalSpanMs)
  if (dur) parts.push(dur)
  return parts.join(' · ')
}
