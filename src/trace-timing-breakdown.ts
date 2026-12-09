import type { CordisXSessionProjection, CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import { readMeasuredDurationMs, readTimestampMs } from './trace-telemetry.js'
import type { WaterfallEntry } from './trace-waterfall-model.js'

const MAX_DERIVED_GAP_MS = 3_600_000
const COARSE_WALL_TIME_OVERHEAD_TOLERANCE_MS = 60
const EXACT_OVERHEAD_TOLERANCE_MS = 15

const START_TS_KEYS = ['startedAt', 'createdAt', 'timestamp'] as const
const END_TS_KEYS = ['completedAt', 'finishedAt', 'updatedAt'] as const

const QUEUE_TELEMETRY_KEYS = ['queueDurationMs', 'queueMs', 'queuedDurationMs'] as const
const PREPARE_TELEMETRY_KEYS = ['prepareDurationMs', 'prepareMs', 'dispatchDurationMs'] as const
const MODEL_GEN_TELEMETRY_KEYS = [
  'generationDurationMs',
  'modelDurationMs',
  'modelGenerationMs',
  'modelTimeMs',
  'llmDurationMs',
  'toolCallGenerationMs',
] as const
const FIRST_TOKEN_TELEMETRY_KEYS = ['firstTokenMs', 'ttftMs', 'timeToFirstTokenMs'] as const
const EXEC_MS_TELEMETRY_KEYS = [
  'executionDurationMs',
  'execDurationMs',
  'wallTimeMs',
  'toolDurationMs',
  'runDurationMs',
] as const
const EXEC_SEC_TELEMETRY_KEYS = [
  'wall_time_seconds',
  'wallTimeSeconds',
  'executionDurationSeconds',
  'execDurationSeconds',
] as const
const HANDOFF_TELEMETRY_KEYS = [
  'handoffDurationMs',
  'postCallDurationMs',
  'continuationDurationMs',
  'postToolDurationMs',
] as const

const NESTED_TELEMETRY_CONTAINERS = ['timing', 'metrics', 'telemetry', 'activity', 'metadata', 'meta'] as const
const SUBCOMMAND_LABEL_KEYS = ['cmd', 'command', 'script', 'name', 'tool', 'recipient_name', 'label', 'title'] as const
const SUBCOMMAND_EXIT_KEYS = ['exit_code', 'exitCode', 'status_code'] as const

const WALL_TIME_TEXT_RE =
  /(?:^|[\s,;([{\-])wall[\s_-]*time\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec|secs|seconds?)\b/giu
const FALLBACK_WALL_TIME_JSON_RE =
  /"(wall_time_seconds|wallTimeSeconds|wall_time_ms|wallTimeMs)"\s*:\s*(\d+(?:\.\d+)?)/gu
const FALLBACK_LABEL_RE = /"(?:cmd|command|script|name|tool|recipient_name|label|title)"\s*:\s*"((?:[^"\\]|\\.)*)"/gu
const FALLBACK_EXIT_RE = /"(?:exit_code|exitCode|status_code)"\s*:\s*(-?\d+)/u

export type TimingPhaseKind =
  | 'queue'
  | 'model-generation'
  | 'tool-execution'
  | 'execution-overhead'
  | 'post-handoff'
  | 'reasoning'
  | 'first-token'
  | 'response-generation'
  | 'step-execution'

export type TimingPhaseSource = 'measured' | 'derived'

export type TimingPhaseHintKey =
  | 'explicit'
  | 'wall-time'
  | 'item-span'
  | 'prev-gap'
  | 'turn-gap'
  | 'overhead'
  | 'next-gap'

export type TimingPhaseSegment = {
  readonly kind: TimingPhaseKind
  readonly labelVariant?: 'non-exec-overhead'
  readonly durationMs: number
  readonly startMs: number
  readonly endMs: number
  readonly offsetPct: number
  readonly widthPct: number
  readonly sharePct: number
  readonly source: TimingPhaseSource
  readonly hint: TimingPhaseHintKey
  readonly telemetryField?: string
}

export type TimingSubCommand = {
  readonly id: string
  readonly label?: string
  readonly durationMs: number
  readonly exitCode?: number
  readonly sharePct: number
}

export type TimingBreakdownSource = 'measured' | 'derived' | 'mixed' | 'unavailable'

export type TraceTimingBreakdownResult = {
  readonly hasTiming: boolean
  readonly source: TimingBreakdownSource
  readonly totalMs: number
  readonly itemSpanMs?: number
  readonly measuredWallTimeMs?: number
  readonly phases: readonly TimingPhaseSegment[]
  readonly subCommands: readonly TimingSubCommand[]
}

export type TimingBreakdownInput = {
  readonly entry: WaterfallEntry
  readonly entries?: readonly WaterfallEntry[]
  readonly session?: CordisXSessionProjection
}

export type ParsedExecWallTimeMetrics = {
  readonly wallTimeMs?: number
  readonly coarsePrecision: boolean
  readonly subCommands: readonly Omit<TimingSubCommand, 'sharePct'>[]
}

type TelemetryReading = {
  readonly valueMs: number
  readonly field: string
}

type DraftPhase = {
  readonly kind: TimingPhaseKind
  readonly labelVariant?: 'non-exec-overhead'
  readonly durationMs: number
  readonly source: TimingPhaseSource
  readonly hint: TimingPhaseHintKey
  readonly telemetryField?: string
}

type TextRange = {
  readonly start: number
  readonly end: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isValidDurationMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_DERIVED_GAP_MS * 24
}

function readTelemetryMsFromObject(
  obj: unknown,
  keys: readonly string[],
  scale = 1,
): TelemetryReading | undefined {
  if (!isRecord(obj)) return undefined
  for (const key of keys) {
    const raw = Reflect.get(obj, key)
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      const valueMs = Math.round(raw * scale)
      if (isValidDurationMs(valueMs)) return { valueMs, field: key }
    }
  }
  return undefined
}

function readTelemetryMs(
  item: unknown,
  keys: readonly string[],
  scale = 1,
): TelemetryReading | undefined {
  const direct = readTelemetryMsFromObject(item, keys, scale)
  if (direct) return direct
  if (!isRecord(item)) return undefined
  for (const containerKey of NESTED_TELEMETRY_CONTAINERS) {
    const nested = Reflect.get(item, containerKey)
    const found = readTelemetryMsFromObject(nested, keys, scale)
    if (found) return found
  }
  return undefined
}

function cleanCommandLabel(raw: string | undefined, maxLength = 56): string | undefined {
  if (!raw) return undefined
  const collapsed = raw.replace(/\s+/gu, ' ').trim()
  if (!collapsed) return undefined
  return collapsed.length > maxLength ? `${collapsed.slice(0, maxLength - 1)}…` : collapsed
}

function unescapeJsonFragment(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string
  } catch {
    return raw.replace(/\\"/gu, '"').replace(/\\n/gu, ' ')
  }
}

function readSubCommandLabel(obj: Record<string, unknown>): string | undefined {
  for (const key of SUBCOMMAND_LABEL_KEYS) {
    const value = Reflect.get(obj, key)
    if (typeof value === 'string') {
      const cleaned = cleanCommandLabel(value)
      if (cleaned) return cleaned
    }
    if (Array.isArray(value) && value.every(part => typeof part === 'string')) {
      const cleaned = cleanCommandLabel(value.join(' '))
      if (cleaned) return cleaned
    }
  }
  return undefined
}

function readSubCommandExitCode(obj: Record<string, unknown>): number | undefined {
  for (const key of SUBCOMMAND_EXIT_KEYS) {
    const value = Reflect.get(obj, key)
    if (typeof value === 'number' && Number.isInteger(value)) return value
  }
  return undefined
}

function collectJsonSubCommands(
  value: unknown,
  out: Omit<TimingSubCommand, 'sharePct'>[],
): void {
  if (Array.isArray(value)) {
    for (const element of value) collectJsonSubCommands(element, out)
    return
  }
  if (!isRecord(value)) return

  const secReading = readTelemetryMsFromObject(value, ['wall_time_seconds', 'wallTimeSeconds'], 1000)
  const msReading = secReading ? undefined : readTelemetryMsFromObject(value, ['wall_time_ms', 'wallTimeMs'], 1)
  const reading = secReading ?? msReading
  if (reading) {
    const label = readSubCommandLabel(value)
    const exitCode = readSubCommandExitCode(value)
    out.push({
      id: `sub-${out.length + 1}`,
      ...(label ? { label } : {}),
      durationMs: reading.valueMs,
      ...(exitCode !== undefined ? { exitCode } : {}),
    })
  }

  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') collectJsonSubCommands(child, out)
  }
}

function extractBalancedJsonObjects(text: string): {
  readonly parsedValues: readonly unknown[]
  readonly ranges: readonly TextRange[]
} {
  const parsedValues: unknown[] = []
  const ranges: TextRange[] = []
  const len = text.length
  let i = 0

  while (i < len) {
    const ch = text[i]
    if (ch !== '{' && ch !== '[') {
      i += 1
      continue
    }
    let depth = 0
    let inString = false
    let escaped = false
    let end = -1
    for (let j = i; j < len; j += 1) {
      const c = text[j]
      if (inString) {
        if (escaped) {
          escaped = false
        } else if (c === '\\') {
          escaped = true
        } else if (c === '"') {
          inString = false
        }
        continue
      }
      if (c === '"') {
        inString = true
      } else if (c === '{' || c === '[') {
        depth += 1
      } else if (c === '}' || c === ']') {
        depth -= 1
        if (depth === 0) {
          end = j + 1
          break
        }
      }
    }
    if (end !== -1) {
      const slice = text.slice(i, end)
      if (
        slice.includes('wall_time_seconds')
        || slice.includes('wallTimeSeconds')
        || slice.includes('wall_time_ms')
        || slice.includes('wallTimeMs')
      ) {
        try {
          const parsed: unknown = JSON.parse(slice)
          parsedValues.push(parsed)
          ranges.push({ start: i, end })
          i = end
          continue
        } catch {
          // Not valid JSON; advance past opening bracket and keep scanning.
        }
      }
    }
    i += 1
  }

  return { parsedValues, ranges }
}

function isIndexInRanges(index: number, ranges: readonly TextRange[]): boolean {
  return ranges.some(range => index >= range.start && index < range.end)
}

/**
 * Parse real Codex `functions / exec` execution metrics from tool output text:
 * - Top-level `Wall time <N> seconds` / `Wall time: <N>ms` lines
 * - Inner JSON sub-command `"wall_time_seconds": <N>` / `"wall_time_ms": <N>` entries
 */
export function parseExecWallTimeMetrics(text: string | undefined): ParsedExecWallTimeMetrics {
  if (!text || !text.trim()) {
    return { coarsePrecision: false, subCommands: [] }
  }

  const subCommands: Omit<TimingSubCommand, 'sharePct'>[] = []
  const { parsedValues, ranges } = extractBalancedJsonObjects(text)
  for (const parsed of parsedValues) {
    collectJsonSubCommands(parsed, subCommands)
  }

  // Handle truncated JSON outputs where a closing brace was cut off.
  FALLBACK_WALL_TIME_JSON_RE.lastIndex = 0
  for (const match of text.matchAll(FALLBACK_WALL_TIME_JSON_RE)) {
    const matchIndex = match.index ?? 0
    if (isIndexInRanges(matchIndex, ranges)) continue
    const key = match[1] ?? ''
    const num = Number(match[2])
    if (!Number.isFinite(num) || num < 0) continue
    const durationMs = key.toLowerCase().includes('ms') ? Math.round(num) : Math.round(num * 1000)
    if (!isValidDurationMs(durationMs)) continue

    const winStart = Math.max(0, text.lastIndexOf('{', matchIndex), matchIndex - 260)
    const nextClose = text.indexOf('}', matchIndex)
    const winEnd = nextClose === -1
      ? Math.min(text.length, matchIndex + 140)
      : Math.min(nextClose + 1, matchIndex + 160)
    const localWindow = text.slice(winStart, winEnd)

    let label: string | undefined
    FALLBACK_LABEL_RE.lastIndex = 0
    for (const labelMatch of localWindow.matchAll(FALLBACK_LABEL_RE)) {
      if (labelMatch[1]) label = cleanCommandLabel(unescapeJsonFragment(labelMatch[1]))
    }
    const exitMatch = FALLBACK_EXIT_RE.exec(localWindow)
    const exitCode = exitMatch?.[1] !== undefined ? Number(exitMatch[1]) : undefined

    subCommands.push({
      id: `sub-${subCommands.length + 1}`,
      ...(label ? { label } : {}),
      durationMs,
      ...(exitCode !== undefined && Number.isInteger(exitCode) ? { exitCode } : {}),
    })
  }

  // Strip balanced JSON blocks before scanning for plain-text `Wall time X.X seconds` lines.
  let plainText = text
  if (ranges.length > 0) {
    const chunks: string[] = []
    let cursor = 0
    for (const range of ranges) {
      if (range.start > cursor) chunks.push(text.slice(cursor, range.start))
      chunks.push(' ')
      cursor = Math.max(cursor, range.end)
    }
    if (cursor < text.length) chunks.push(text.slice(cursor))
    plainText = chunks.join('')
  }

  let wallTimeMs: number | undefined
  let coarsePrecision = false
  WALL_TIME_TEXT_RE.lastIndex = 0
  for (const match of plainText.matchAll(WALL_TIME_TEXT_RE)) {
    const numStr = match[1]
    const unit = (match[2] ?? '').toLowerCase()
    const num = Number(numStr)
    if (!Number.isFinite(num) || num < 0) continue
    const isMs = unit.startsWith('ms') || unit.startsWith('milli')
    const candidateMs = isMs ? Math.round(num) : Math.round(num * 1000)
    if (!isValidDurationMs(candidateMs)) continue
    wallTimeMs = candidateMs
    const decimalPart = numStr?.split('.')[1]
    coarsePrecision = !isMs && (!decimalPart || decimalPart.length <= 1)
    break
  }

  return {
    ...(wallTimeMs !== undefined ? { wallTimeMs } : {}),
    coarsePrecision,
    subCommands,
  }
}

function parseRawItemFromJson(rawJson: string | undefined): unknown {
  if (!rawJson) return undefined
  try {
    const parsed: unknown = JSON.parse(rawJson)
    if (isRecord(parsed) && 'item' in parsed) return parsed.item
    return parsed
  } catch {
    return undefined
  }
}

function resolveTurnContext(input: TimingBreakdownInput): {
  readonly rawItem: unknown
  readonly turn?: CordisXTurnProjection
  readonly turnItems: readonly unknown[]
  readonly currentIndex: number
} {
  const { entry, entries, session } = input
  if (session) {
    const turn = session.turns.find(t => t.id === entry.turnId)
    if (turn) {
      let currentIndex = turn.items.findIndex(item => item.id === entry.stepId)
      if (currentIndex === -1 && entry.itemIndex >= 0 && entry.itemIndex < turn.items.length) {
        currentIndex = entry.itemIndex
      }
      if (currentIndex !== -1) {
        return {
          rawItem: turn.items[currentIndex],
          turn,
          turnItems: turn.items,
          currentIndex,
        }
      }
    }
  }

  const sameTurnEntries = (entries ?? [])
    .filter(candidate => candidate.turnId === entry.turnId)
    .slice()
    .sort((a, b) => a.itemIndex - b.itemIndex)

  if (sameTurnEntries.length > 0) {
    const currentIndex = sameTurnEntries.findIndex(candidate => candidate.id === entry.id)
    if (currentIndex !== -1) {
      const turnItems = sameTurnEntries.map(candidate => parseRawItemFromJson(candidate.rawJson))
      return {
        rawItem: turnItems[currentIndex],
        turnItems,
        currentIndex,
      }
    }
  }

  const rawItem = parseRawItemFromJson(entry.rawJson)
  return {
    rawItem,
    turnItems: rawItem ? [rawItem] : [],
    currentIndex: rawItem ? 0 : -1,
  }
}

function resolvePreviousAnchorTimestamp(
  turnItems: readonly unknown[],
  currentIndex: number,
  itemStartMs: number,
  turn?: CordisXTurnProjection,
): { readonly gapMs: number; readonly hint: 'prev-gap' | 'turn-gap' } | undefined {
  for (let idx = currentIndex - 1; idx >= 0; idx -= 1) {
    const prev = turnItems[idx]
    if (!isRecord(prev)) continue
    const prevKind = Reflect.get(prev, 'kind')
    const prevStart = readTimestampMs(prev, START_TS_KEYS)
    const prevEnd = readTimestampMs(prev, END_TS_KEYS)
    const prevDur = readMeasuredDurationMs(prev)

    const anchor = prevKind === 'user-message'
      ? (prevEnd ?? prevStart)
      : (prevEnd ?? (prevStart !== undefined && prevDur !== undefined ? prevStart + prevDur : undefined))

    if (anchor === undefined) continue
    if (anchor > itemStartMs) {
      // Overlapping sibling that completed after this item began; keep searching earlier steps.
      continue
    }
    const gapMs = itemStartMs - anchor
    if (gapMs > 0 && gapMs <= MAX_DERIVED_GAP_MS) {
      return { gapMs, hint: 'prev-gap' }
    }
    return undefined
  }

  if (turn) {
    const turnStart = readTimestampMs(turn, START_TS_KEYS)
    if (turnStart !== undefined && itemStartMs >= turnStart) {
      const gapMs = itemStartMs - turnStart
      if (gapMs > 0 && gapMs <= MAX_DERIVED_GAP_MS) {
        return { gapMs, hint: 'turn-gap' }
      }
    }
  }
  return undefined
}

function resolveNextStepGapMs(
  turnItems: readonly unknown[],
  currentIndex: number,
  itemEndMs: number,
): number | undefined {
  for (let idx = currentIndex + 1; idx < turnItems.length; idx += 1) {
    const next = turnItems[idx]
    if (!isRecord(next)) continue
    if (Reflect.get(next, 'kind') === 'user-message') continue
    const nextStart = readTimestampMs(next, START_TS_KEYS)
    if (nextStart === undefined) continue
    if (nextStart < itemEndMs) {
      // Concurrent sibling that began before this item finished.
      continue
    }
    const gapMs = nextStart - itemEndMs
    if (gapMs > 0 && gapMs <= MAX_DERIVED_GAP_MS) return gapMs
    return undefined
  }
  return undefined
}

function extractToolTextForWallTime(entry: WaterfallEntry, rawItem: unknown): ParsedExecWallTimeMetrics {
  const fromResponse = parseExecWallTimeMetrics(entry.responseText)
  if (fromResponse.wallTimeMs !== undefined || fromResponse.subCommands.length > 0) {
    return fromResponse
  }
  const itemText = isRecord(rawItem) && typeof rawItem.text === 'string' ? rawItem.text : undefined
  if (itemText && itemText !== entry.responseText) {
    const fromItemText = parseExecWallTimeMetrics(itemText)
    if (fromItemText.wallTimeMs !== undefined || fromItemText.subCommands.length > 0) {
      return fromItemText
    }
  }
  return fromResponse
}

function finalizePhases(drafts: readonly DraftPhase[]): {
  readonly phases: readonly TimingPhaseSegment[]
  readonly totalMs: number
  readonly source: TimingBreakdownSource
} {
  if (drafts.length === 0) {
    return { phases: [], totalMs: 0, source: 'unavailable' }
  }
  const totalMs = drafts.reduce((sum, phase) => sum + phase.durationMs, 0)
  let cursorMs = 0
  let hasMeasured = false
  let hasDerived = false

  const phases: TimingPhaseSegment[] = drafts.map(phase => {
    if (phase.source === 'measured') hasMeasured = true
    else hasDerived = true

    const startMs = cursorMs
    const endMs = cursorMs + phase.durationMs
    cursorMs = endMs

    const offsetPct = totalMs > 0 ? Number(((startMs / totalMs) * 100).toFixed(2)) : 0
    const widthPct = totalMs > 0 ? Number(((phase.durationMs / totalMs) * 100).toFixed(2)) : 0
    const sharePct = totalMs > 0
      ? Number(((phase.durationMs / totalMs) * 100).toFixed(1))
      : drafts.length === 1
      ? 100
      : 0

    return {
      kind: phase.kind,
      ...(phase.labelVariant ? { labelVariant: phase.labelVariant } : {}),
      durationMs: phase.durationMs,
      startMs,
      endMs,
      offsetPct,
      widthPct,
      sharePct,
      source: phase.source,
      hint: phase.hint,
      ...(phase.telemetryField ? { telemetryField: phase.telemetryField } : {}),
    }
  })

  const source: TimingBreakdownSource = hasMeasured && hasDerived
    ? 'mixed'
    : hasMeasured
    ? 'measured'
    : 'derived'

  return { phases, totalMs, source }
}

function finalizeSubCommands(
  rawSubCommands: readonly Omit<TimingSubCommand, 'sharePct'>[],
  referenceMs: number | undefined,
): readonly TimingSubCommand[] {
  if (rawSubCommands.length === 0) return []
  const maxSub = rawSubCommands.reduce((max, item) => Math.max(max, item.durationMs), 0)
  const denom = referenceMs !== undefined && referenceMs > 0 ? Math.max(referenceMs, maxSub) : maxSub
  return rawSubCommands.map(item => ({
    ...item,
    sharePct: denom > 0 ? Number(Math.min(100, (item.durationMs / denom) * 100).toFixed(1)) : 0,
  }))
}

/**
 * Extract real, non-fabricated Chrome DevTools-style timing phases for a Trace waterfall entry.
 * Uses only measured telemetry fields, parsed tool output wall-time metrics, and real same-turn
 * timestamp deltas — never inventing synthetic numbers when timing is unavailable.
 */
export function extractTraceTimingBreakdown(input: TimingBreakdownInput): TraceTimingBreakdownResult {
  const { entry } = input
  const { rawItem, turn, turnItems, currentIndex } = resolveTurnContext(input)
  const isToolEntry = entry.category === 'tool' || entry.category === 'notable-tool'
  const isUserMessage = entry.category === 'message' && entry.messageRole === 'user'

  const itemStartMs = readTimestampMs(rawItem, START_TS_KEYS)
  const itemEndMs = readTimestampMs(rawItem, END_TS_KEYS)
  const rawMeasuredDuration = readMeasuredDurationMs(rawItem)
  const itemSpanMs = rawMeasuredDuration
    ?? (itemStartMs !== undefined && itemEndMs !== undefined && itemEndMs >= itemStartMs
      ? itemEndMs - itemStartMs
      : entry.durationMs)
  const effectiveEndMs = itemEndMs
    ?? (itemStartMs !== undefined && itemSpanMs !== undefined ? itemStartMs + itemSpanMs : undefined)

  // User messages are prompt inputs; only display timing if explicitly measured on the item itself.
  if (isUserMessage) {
    if (itemSpanMs !== undefined && itemSpanMs > 0) {
      const finalized = finalizePhases([
        { kind: 'step-execution', durationMs: itemSpanMs, source: 'measured', hint: 'item-span' },
      ])
      return {
        hasTiming: true,
        source: finalized.source,
        totalMs: finalized.totalMs,
        itemSpanMs,
        phases: finalized.phases,
        subCommands: [],
      }
    }
    return {
      hasTiming: false,
      source: 'unavailable',
      totalMs: 0,
      phases: [],
      subCommands: [],
    }
  }

  const explicitQueue = readTelemetryMs(rawItem, QUEUE_TELEMETRY_KEYS)
  const explicitPrepare = readTelemetryMs(rawItem, PREPARE_TELEMETRY_KEYS)
  const explicitModelGen = readTelemetryMs(rawItem, MODEL_GEN_TELEMETRY_KEYS)
  const explicitFirstToken = readTelemetryMs(rawItem, FIRST_TOKEN_TELEMETRY_KEYS)
  const explicitExecMs = readTelemetryMs(rawItem, EXEC_MS_TELEMETRY_KEYS)
    ?? readTelemetryMs(rawItem, EXEC_SEC_TELEMETRY_KEYS, 1000)
  const explicitHandoff = readTelemetryMs(rawItem, HANDOFF_TELEMETRY_KEYS)

  const parsedExec = isToolEntry
    ? extractToolTextForWallTime(entry, rawItem)
    : { coarsePrecision: false, subCommands: [] as readonly Omit<TimingSubCommand, 'sharePct'>[] }

  const singleJsonWallTimeMs = parsedExec.wallTimeMs === undefined && parsedExec.subCommands.length === 1
    ? parsedExec.subCommands[0]!.durationMs
    : undefined
  const measuredWallTimeMs = explicitExecMs?.valueMs ?? parsedExec.wallTimeMs ?? singleJsonWallTimeMs
  const displaySubCommands = parsedExec.wallTimeMs !== undefined || parsedExec.subCommands.length >= 2
    ? parsedExec.subCommands
    : []

  const drafts: DraftPhase[] = []

  // 1. Pre-call / Model generation phase.
  let hasPreCallPhase = false
  let explicitPreCallSumMs = 0
  if (explicitModelGen) {
    const preQueue = explicitQueue ?? explicitPrepare
    if (preQueue && preQueue.valueMs > 0) {
      drafts.push({
        kind: 'queue',
        durationMs: preQueue.valueMs,
        source: 'measured',
        hint: 'explicit',
        telemetryField: preQueue.field,
      })
      explicitPreCallSumMs += preQueue.valueMs
    }
    drafts.push({
      kind: 'model-generation',
      durationMs: explicitModelGen.valueMs,
      source: 'measured',
      hint: 'explicit',
      telemetryField: explicitModelGen.field,
    })
    explicitPreCallSumMs += explicitModelGen.valueMs
    hasPreCallPhase = true
  } else if (isToolEntry && (explicitPrepare || explicitQueue || explicitFirstToken)) {
    const pre = explicitPrepare ?? explicitQueue ?? explicitFirstToken!
    drafts.push({
      kind: 'model-generation',
      durationMs: pre.valueMs,
      source: 'measured',
      hint: 'explicit',
      telemetryField: pre.field,
    })
    explicitPreCallSumMs += pre.valueMs
    hasPreCallPhase = true
  } else if (itemStartMs !== undefined && currentIndex >= 0) {
    const prevGap = resolvePreviousAnchorTimestamp(turnItems, currentIndex, itemStartMs, turn)
    if (prevGap) {
      drafts.push({
        kind: 'model-generation',
        durationMs: prevGap.gapMs,
        source: 'derived',
        hint: prevGap.hint,
      })
      hasPreCallPhase = true
    }
  }

  // 2. Main execution / reasoning / response phase (+ honest non-execution overhead when item span exceeds wall time).
  if (isToolEntry) {
    if (measuredWallTimeMs !== undefined) {
      if (itemSpanMs !== undefined) {
        const explicitHandoffMs = explicitHandoff?.valueMs ?? 0
        const explicitCombinedMs = explicitPreCallSumMs + measuredWallTimeMs + explicitHandoffMs
        const tolerance = !explicitExecMs && parsedExec.coarsePrecision
          ? COARSE_WALL_TIME_OVERHEAD_TOLERANCE_MS
          : EXACT_OVERHEAD_TOLERANCE_MS
        const overheadMs = explicitPreCallSumMs > 0 && itemSpanMs >= explicitPreCallSumMs + measuredWallTimeMs
          ? itemSpanMs - explicitCombinedMs
          : itemSpanMs - measuredWallTimeMs
        if (overheadMs >= tolerance) {
          drafts.push({
            kind: 'execution-overhead',
            ...(!hasPreCallPhase ? { labelVariant: 'non-exec-overhead' as const } : {}),
            durationMs: overheadMs,
            source: 'derived',
            hint: 'overhead',
          })
        }
      }
      drafts.push({
        kind: 'tool-execution',
        durationMs: measuredWallTimeMs,
        source: 'measured',
        hint: explicitExecMs ? 'explicit' : 'wall-time',
        ...(explicitExecMs ? { telemetryField: explicitExecMs.field } : {}),
      })
    } else if (itemSpanMs !== undefined) {
      drafts.push({
        kind: 'tool-execution',
        durationMs: itemSpanMs,
        source: 'measured',
        hint: 'item-span',
      })
    } else if (displaySubCommands.length >= 2) {
      const sumSubMs = displaySubCommands.reduce((sum, sub) => sum + sub.durationMs, 0)
      drafts.push({
        kind: 'tool-execution',
        durationMs: sumSubMs,
        source: 'derived',
        hint: 'wall-time',
      })
    }
  } else if (entry.category === 'reasoning') {
    if (explicitFirstToken && itemSpanMs !== undefined && itemSpanMs > explicitFirstToken.valueMs) {
      drafts.push({
        kind: 'first-token',
        durationMs: explicitFirstToken.valueMs,
        source: 'measured',
        hint: 'explicit',
        telemetryField: explicitFirstToken.field,
      })
      drafts.push({
        kind: 'reasoning',
        durationMs: itemSpanMs - explicitFirstToken.valueMs,
        source: 'measured',
        hint: 'item-span',
      })
    } else if (itemSpanMs !== undefined) {
      drafts.push({
        kind: 'reasoning',
        durationMs: itemSpanMs,
        source: 'measured',
        hint: 'item-span',
      })
    } else if (explicitFirstToken) {
      drafts.push({
        kind: 'first-token',
        durationMs: explicitFirstToken.valueMs,
        source: 'measured',
        hint: 'explicit',
        telemetryField: explicitFirstToken.field,
      })
    }
  } else if (entry.category === 'message') {
    if (explicitFirstToken && itemSpanMs !== undefined && itemSpanMs > explicitFirstToken.valueMs) {
      drafts.push({
        kind: 'first-token',
        durationMs: explicitFirstToken.valueMs,
        source: 'measured',
        hint: 'explicit',
        telemetryField: explicitFirstToken.field,
      })
      drafts.push({
        kind: 'response-generation',
        durationMs: itemSpanMs - explicitFirstToken.valueMs,
        source: 'measured',
        hint: 'item-span',
      })
    } else if (itemSpanMs !== undefined) {
      drafts.push({
        kind: 'response-generation',
        durationMs: itemSpanMs,
        source: 'measured',
        hint: 'item-span',
      })
    } else if (explicitFirstToken) {
      drafts.push({
        kind: 'first-token',
        durationMs: explicitFirstToken.valueMs,
        source: 'measured',
        hint: 'explicit',
        telemetryField: explicitFirstToken.field,
      })
    }
  } else if (itemSpanMs !== undefined) {
    drafts.push({
      kind: 'step-execution',
      durationMs: itemSpanMs,
      source: 'measured',
      hint: 'item-span',
    })
  }

  // 3. Post-call handoff / Model continuation phase.
  if (explicitHandoff) {
    drafts.push({
      kind: 'post-handoff',
      durationMs: explicitHandoff.valueMs,
      source: 'measured',
      hint: 'explicit',
      telemetryField: explicitHandoff.field,
    })
  } else if (effectiveEndMs !== undefined && currentIndex >= 0) {
    const nextGapMs = resolveNextStepGapMs(turnItems, currentIndex, effectiveEndMs)
    if (nextGapMs !== undefined) {
      drafts.push({
        kind: 'post-handoff',
        durationMs: nextGapMs,
        source: 'derived',
        hint: 'next-gap',
      })
    }
  }

  const finalized = finalizePhases(drafts)
  const subCommands = finalizeSubCommands(displaySubCommands, measuredWallTimeMs ?? itemSpanMs)

  return {
    hasTiming: finalized.phases.length > 0,
    source: finalized.source,
    totalMs: finalized.totalMs,
    ...(itemSpanMs !== undefined ? { itemSpanMs } : {}),
    ...(measuredWallTimeMs !== undefined ? { measuredWallTimeMs } : {}),
    phases: finalized.phases,
    subCommands,
  }
}

export type { CordisXTaskContentItem }
