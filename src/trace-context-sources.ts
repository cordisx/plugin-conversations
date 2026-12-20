import type { CordisXSessionProjection } from 'cordisx/contracts'
import { extractMessageCopyBody } from './message-interactions.js'
import {
  cleanSingleLinePreview,
  computeToolByteSplit,
  estimateTextTokens,
  formatCompactNumber,
} from './trace-analytics.js'
import { readNormalizedUsage, resolveUsageTotal, utf8ByteLength } from './trace-telemetry.js'

export type CordisXContextSourceCategory =
  | 'base-instructions'
  | 'agents-md'
  | 'developer-instructions'
  | 'skills'
  | 'tools'
  | 'environment'
  | 'runtime-context'
  | 'compacted-history'

export type CordisXContextSourceItem = {
  readonly id: string
  readonly category: CordisXContextSourceCategory
  readonly label: string
  readonly detail?: string
  readonly byteSize: number
  readonly estTokens: number
  readonly count?: number
  readonly itemNames?: readonly string[]
  readonly content?: string
  readonly truncated?: boolean
}

export type ContextSubSourceKind =
  | CordisXContextSourceCategory
  | 'unloaded-history'
  | 'unobserved-overhead'
  | 'tool-input'
  | 'tool-output'
  | 'compaction-encrypted'
  | 'compaction-summary'
  | 'compaction-retained-system'
  | 'compaction-retained-user'
  | 'compaction-retained-assistant'
  | 'compaction-retained-tool'

export type ContextSourceBreakdownItem = {
  readonly id: string
  readonly kind: ContextSubSourceKind
  readonly label: string
  readonly detail?: string
  readonly byteSize: number
  readonly tokens: number
  readonly sharePct: number
  readonly count?: number
  readonly itemNames?: readonly string[]
  readonly content?: string
  readonly truncated?: boolean
  readonly source: 'parsed' | 'inferred'
}

export type ContextToolIoSplit = {
  readonly inputText: string
  readonly outputText: string
  readonly inputBytes: number
  readonly outputBytes: number
  readonly inputTokens: number
  readonly outputTokens: number
}

export type SessionPaginationSignals = {
  readonly hasUnloadedHistory: boolean
  readonly loadedTurnCount: number
  readonly totalTurnCount?: number
  readonly unloadedOlderTurnCount: number
}

export type ContextSourceLabels = {
  readonly baseInstructions?: string
  readonly agentsMd?: string
  readonly developerInstructions?: string
  readonly skills?: string
  readonly tools?: string
  readonly environment?: string
  readonly runtimeContext?: string
  readonly compactedHistory?: string
  readonly priorHistory?: string
  readonly priorHistoryDetail?: string
  readonly unloadedHistory?: string
  readonly unloadedHistoryDetail?: string
  readonly unloadedHistoryCountDetail?: (loaded: number, older: number, total: number) => string
  readonly unobservedOverhead?: string
  readonly unobservedOverheadDetail?: string
  readonly systemWithUnloaded?: string
  readonly systemWithUnloadedDetail?: string
  readonly toolInput?: string
  readonly toolOutput?: string
  readonly compactionEncrypted?: string
  readonly compactionSummary?: string
  readonly compactionRetainedSystem?: string
  readonly compactionRetainedUser?: string
  readonly compactionRetainedAssistant?: string
  readonly compactionRetainedTool?: string
  readonly compactionEncryptedNotice?: string
  readonly compactionWindowPrefix?: string
  readonly compactionRetainedPrefix?: string
  readonly compactionRetainedUnit?: string
  readonly compactionEncryptedBytes?: string
  readonly compactionUsageLatest?: string
  readonly compactionReplacementHistory?: string
  readonly compactionDeliveries?: string
  readonly compactionDropLabel?: string
}

const VALID_SOURCE_CATEGORIES: ReadonlySet<string> = new Set<CordisXContextSourceCategory>([
  'base-instructions',
  'agents-md',
  'developer-instructions',
  'skills',
  'tools',
  'environment',
  'runtime-context',
  'compacted-history',
])

const SYSTEM_SOURCE_CATEGORIES: ReadonlySet<CordisXContextSourceCategory> = new Set<CordisXContextSourceCategory>([
  'base-instructions',
  'agents-md',
  'developer-instructions',
  'skills',
  'tools',
  'environment',
  'runtime-context',
])

const OUTPUT_MARKER_RE = /\n(?:output|stdout|result|response)\s*:\s*\n?/iu
const FILE_PATH_MARKER_RE =
  /(?:^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*|(?:file_path|filepath|path)\s*[:=]\s*["']?)([^\s"'`\n]+)/imu
const LEADING_PATH_RE = /^([./~]?[A-Za-z0-9_@.-]+(?:\/[A-Za-z0-9_@.-]+)+(?::\d+(?:-\d+)?)?)/u

/** Extract a concise target file path or first command line as the tool chunk's origin detail. */
export function extractToolOriginDetail(toolName: string, rawText: string): string | undefined {
  const trimmed = rawText.trim()
  if (!trimmed) return undefined
  const markerMatch = FILE_PATH_MARKER_RE.exec(trimmed)
  if (markerMatch?.[1]) return markerMatch[1]
  const split = computeToolByteSplit(trimmed)
  const firstLine = split.commandPreview || cleanSingleLinePreview(trimmed, 96)
  const pathMatch = LEADING_PATH_RE.exec(firstLine)
  if (pathMatch?.[1] && /read|write|edit|patch|file|view|open|stat/iu.test(toolName)) {
    return pathMatch[1]
  }
  return firstLine || undefined
}

function nonEmptyText(value: unknown, maxLen?: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return maxLen !== undefined && trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed
}

function finiteNonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

export function isSystemContextSourceCategory(category: CordisXContextSourceCategory): boolean {
  return SYSTEM_SOURCE_CATEGORIES.has(category)
}

/**
 * Safely read and validate optional Host-projected `contextSources` from a session projection.
 * Uses duck-typed runtime inspection so it compiles against older `cordisx/contracts` while
 * activating immediately when Host provides `contextSources`.
 */
export function readSessionContextSources(session: unknown): readonly CordisXContextSourceItem[] {
  if (!session || typeof session !== 'object') return []
  const raw = Reflect.get(session, 'contextSources')
  if (!Array.isArray(raw) || raw.length === 0) return []
  const result: CordisXContextSourceItem[] = []
  const seenIds = new Set<string>()
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const categoryRaw = Reflect.get(entry, 'category')
    if (typeof categoryRaw !== 'string' || !VALID_SOURCE_CATEGORIES.has(categoryRaw)) continue
    const category = categoryRaw as CordisXContextSourceCategory
    const id = nonEmptyText(Reflect.get(entry, 'id'), 256) ?? `ctx-src-${category}-${i}`
    if (seenIds.has(id)) continue
    seenIds.add(id)
    const label = nonEmptyText(Reflect.get(entry, 'label'), 256) ?? category
    const detail = nonEmptyText(Reflect.get(entry, 'detail'), 512)
    const contentRaw = Reflect.get(entry, 'content')
    const content = typeof contentRaw === 'string' && contentRaw.length > 0 ? contentRaw : undefined
    const rawNames = Reflect.get(entry, 'itemNames')
    const itemNames = Array.isArray(rawNames)
      ? rawNames
        .map(v => nonEmptyText(v, 160))
        .filter((v): v is string => v !== undefined)
      : undefined
    const rawByteSize = finiteNonNegative(Reflect.get(entry, 'byteSize'))
    const rawEstTokens = finiteNonNegative(Reflect.get(entry, 'estTokens'))
    const byteSize = rawByteSize !== undefined
      ? Math.round(rawByteSize)
      : content !== undefined
      ? utf8ByteLength(content)
      : 0
    const estTokens = rawEstTokens !== undefined
      ? Math.round(rawEstTokens)
      : content !== undefined
      ? estimateTextTokens(content)
      : byteSize > 0
      ? Math.max(1, Math.round(byteSize / 3.8))
      : 0
    const rawCount = finiteNonNegative(Reflect.get(entry, 'count'))
    const count = rawCount !== undefined ? Math.floor(rawCount) : undefined
    const truncated = Reflect.get(entry, 'truncated') === true

    result.push({
      id,
      category,
      label,
      ...(detail ? { detail } : {}),
      byteSize,
      estTokens,
      ...(count !== undefined ? { count } : {}),
      ...(itemNames && itemNames.length > 0 ? { itemNames } : {}),
      ...(content !== undefined ? { content } : {}),
      ...(truncated ? { truncated: true } : {}),
    })
  }
  return result
}

/** Prefer non-empty incoming `contextSources`, falling back to previously cached/observed ones. */
export function pickPreservedContextSources(
  primary: unknown,
  fallback: unknown,
): readonly CordisXContextSourceItem[] | undefined {
  const fromPrimary = readSessionContextSources(primary)
  if (fromPrimary.length > 0) return fromPrimary
  const fromFallback = readSessionContextSources(fallback)
  return fromFallback.length > 0 ? fromFallback : undefined
}

/**
 * Compact `contextSources` for bounded localStorage persistence without losing breakdown metadata
 * or blowing the 240KB SWR cache budget when system instructions are large.
 */
export function compactContextSourcesForStorage(
  session: unknown,
  maxContentChars = 4_000,
): readonly CordisXContextSourceItem[] | undefined {
  const sources = readSessionContextSources(session)
  if (sources.length === 0) return undefined
  return sources.map(item => {
    if (item.content !== undefined && item.content.length > maxContentChars) {
      return {
        ...item,
        content: `${item.content.slice(0, maxContentChars)}…`,
        truncated: true,
      }
    }
    return item
  })
}

/** Detect whether the session projection only contains a paginated tail of a longer conversation. */
export function readSessionPaginationSignals(session: unknown): SessionPaginationSignals {
  if (!session || typeof session !== 'object') {
    return { hasUnloadedHistory: false, loadedTurnCount: 0, unloadedOlderTurnCount: 0 }
  }
  const turnsRaw = Reflect.get(session, 'turns')
  const loadedTurnCount = Array.isArray(turnsRaw) ? turnsRaw.length : 0
  const hasOlderFlag = Reflect.get(session, 'hasOlderTurns') === true
  const hasBeforeCursor = nonEmptyText(Reflect.get(session, 'nextBeforeCursor'), 512) !== undefined
  const directTotal = finiteNonNegative(Reflect.get(session, 'totalTurnCount'))
  const timelineIndex = Reflect.get(session, 'timelineIndex')
  const indexTotal = timelineIndex && typeof timelineIndex === 'object'
    ? finiteNonNegative(Reflect.get(timelineIndex, 'totalTurns'))
    : undefined
  const resolvedTotal = Math.max(
    loadedTurnCount,
    directTotal !== undefined ? Math.floor(directTotal) : 0,
    indexTotal !== undefined ? Math.floor(indexTotal) : 0,
  )
  const totalTurnCount = directTotal !== undefined || indexTotal !== undefined ? resolvedTotal : undefined
  const unloadedOlderTurnCount = totalTurnCount !== undefined
    ? Math.max(0, totalTurnCount - loadedTurnCount)
    : 0
  const hasUnloadedHistory = hasOlderFlag || hasBeforeCursor || unloadedOlderTurnCount > 0
  return {
    hasUnloadedHistory,
    loadedTurnCount,
    ...(totalTurnCount !== undefined ? { totalTurnCount } : {}),
    unloadedOlderTurnCount,
  }
}

export function defaultLabelForSubSourceKind(
  kind: ContextSubSourceKind,
  labels?: ContextSourceLabels,
): string {
  switch (kind) {
    case 'base-instructions':
      return labels?.baseInstructions ?? 'Base system instructions'
    case 'agents-md':
      return labels?.agentsMd ?? 'AGENTS.md rules'
    case 'developer-instructions':
      return labels?.developerInstructions ?? 'Developer & permission instructions'
    case 'skills':
      return labels?.skills ?? 'Skills'
    case 'tools':
      return labels?.tools ?? 'Tool definitions'
    case 'environment':
      return labels?.environment ?? 'Environment'
    case 'runtime-context':
      return labels?.runtimeContext ?? 'Runtime context'
    case 'compacted-history':
      return labels?.compactedHistory ?? 'Compacted history summary'
    case 'unloaded-history':
      return labels?.unloadedHistory ?? 'Earlier History (Not Loaded)'
    case 'unobserved-overhead':
      return labels?.unobservedOverhead ?? 'Unobserved built-in overhead'
    case 'tool-input':
      return labels?.toolInput ?? 'Input & arguments'
    case 'tool-output':
      return labels?.toolOutput ?? 'Output & result'
    case 'compaction-encrypted':
      return labels?.compactionEncrypted ?? 'Encrypted summary'
    case 'compaction-summary':
      return labels?.compactionSummary ?? 'Plaintext summary'
    case 'compaction-retained-system':
      return labels?.compactionRetainedSystem ?? 'Retained system instructions'
    case 'compaction-retained-user':
      return labels?.compactionRetainedUser ?? 'Retained user messages'
    case 'compaction-retained-assistant':
      return labels?.compactionRetainedAssistant ?? 'Retained assistant & deliveries'
    case 'compaction-retained-tool':
      return labels?.compactionRetainedTool ?? 'Retained tool outputs'
  }
}

export function normalizeSubSourceShares(
  items: readonly Omit<ContextSourceBreakdownItem, 'sharePct'>[],
  totalTokens: number,
): readonly ContextSourceBreakdownItem[] {
  const denom = Math.max(1, totalTokens, items.reduce((sum, item) => sum + item.tokens, 0))
  return items.map(item => ({
    ...item,
    sharePct: Number(((item.tokens / denom) * 100).toFixed(1)),
  }))
}

export function formatSubSourcesOriginSummary(
  subSources: readonly ContextSourceBreakdownItem[],
  maxItems = 4,
): string | undefined {
  if (subSources.length === 0) return undefined
  const parts = subSources.slice(0, maxItems).map(sub =>
    sub.count !== undefined && sub.count > 0 && !sub.label.includes(String(sub.count))
      ? `${sub.label} (${sub.count})`
      : sub.label
  )
  const suffix = subSources.length > maxItems ? ` +${subSources.length - maxItems}` : ''
  return `${parts.join(' · ')}${suffix}`
}

function formatSubSourcesTokenPreview(
  subSources: readonly ContextSourceBreakdownItem[],
  maxItems = 4,
): string {
  if (subSources.length === 0) return ''
  const sorted = [...subSources].sort((a, b) => b.tokens - a.tokens)
  const parts = sorted.slice(0, maxItems).map(sub => `${sub.label} ~${formatCompactNumber(sub.tokens)}`)
  const suffix = sorted.length > maxItems ? ` +${sorted.length - maxItems}` : ''
  return `${parts.join(' · ')}${suffix}`
}

export function buildCombinedSubSourcesText(
  title: string,
  subSources: readonly ContextSourceBreakdownItem[],
  fallbackNote?: string,
): string {
  if (subSources.length === 0) return fallbackNote ? `${title}\n${fallbackNote}` : title
  const blocks: string[] = []
  for (const sub of subSources) {
    const headerParts = [sub.label]
    if (sub.count !== undefined && sub.count > 0) headerParts.push(`×${sub.count}`)
    headerParts.push(`~${sub.tokens} tok`)
    if (sub.byteSize > 0) headerParts.push(`${sub.byteSize} B`)
    const lines = [`=== ${headerParts.join(' · ')} ===`]
    if (sub.detail) lines.push(sub.detail)
    if (sub.itemNames && sub.itemNames.length > 0) {
      lines.push(`Items: ${sub.itemNames.join(', ')}`)
    }
    if (sub.content) {
      lines.push(sub.content)
      if (sub.truncated) lines.push('… [truncated]')
    }
    blocks.push(lines.join('\n'))
  }
  return blocks.join('\n\n')
}

/** Split tool call text into structured input/output sections for Overview & Breakdown tabs. */
export function buildToolIoBreakdown(
  chunkId: string,
  toolName: string,
  rawText: string,
  labels?: ContextSourceLabels,
): {
  readonly split: ContextToolIoSplit
  readonly subSources: readonly ContextSourceBreakdownItem[]
} {
  const raw = rawText.replace(/\r\n/gu, '\n').trim()
  if (!raw) {
    return {
      split: { inputText: '', outputText: '', inputBytes: 0, outputBytes: 0, inputTokens: 0, outputTokens: 0 },
      subSources: [],
    }
  }

  let inputText = raw
  let outputText = ''
  const outputMarker = OUTPUT_MARKER_RE.exec(raw)
  if (outputMarker && outputMarker.index > 0) {
    inputText = raw.slice(0, outputMarker.index).trim()
    outputText = raw.slice(outputMarker.index + outputMarker[0].length).trim()
  } else {
    const lines = raw.split('\n')
    if (lines.length >= 2) {
      const firstLine = lines[0]?.trim() ?? ''
      const rest = lines.slice(1).join('\n').trim()
      if (firstLine && rest) {
        inputText = firstLine
        outputText = rest
      }
    }
  }

  const inputBytes = utf8ByteLength(inputText)
  const outputBytes = utf8ByteLength(outputText)
  const inputTokens = estimateTextTokens(inputText)
  const outputTokens = estimateTextTokens(outputText)
  const totalTokens = Math.max(1, inputTokens + outputTokens)

  const rawSubs: Array<Omit<ContextSourceBreakdownItem, 'sharePct'>> = []
  if (inputBytes > 0) {
    rawSubs.push({
      id: `${chunkId}:io-input`,
      kind: 'tool-input',
      label: defaultLabelForSubSourceKind('tool-input', labels),
      detail: cleanSingleLinePreview(inputText, 96) || toolName,
      byteSize: inputBytes,
      tokens: inputTokens,
      content: inputText,
      source: 'parsed',
    })
  }
  if (outputBytes > 0) {
    const lineCount = outputText.split('\n').length
    rawSubs.push({
      id: `${chunkId}:io-output`,
      kind: 'tool-output',
      label: defaultLabelForSubSourceKind('tool-output', labels),
      detail: `${lineCount} lines · ${cleanSingleLinePreview(outputText, 80)}`,
      byteSize: outputBytes,
      tokens: outputTokens,
      content: outputText,
      source: 'parsed',
    })
  }

  return {
    split: { inputText, outputText, inputBytes, outputBytes, inputTokens, outputTokens },
    subSources: normalizeSubSourceShares(rawSubs, totalTokens),
  }
}

export type ContextTokenAttribution = 'parsed' | 'measured' | 'mixed' | 'estimated'

export type ContextOverheadBreakdown = {
  readonly measuredInputTokens: number
  readonly visibleInputTokens: number
  readonly derivedOverheadTokens: number
  readonly callCountEstimate: number
  readonly parsedSystemTokens?: number
  readonly priorHistoryTokens?: number
  readonly unobservedOverheadTokens?: number
  readonly hasUnloadedHistory?: boolean
  readonly hasCompactedHistory?: boolean
  readonly loadedTurnCount?: number
  readonly totalTurnCount?: number
  readonly unloadedOlderTurnCount?: number
  readonly attributionMode?:
    | 'parsed'
    | 'parsed-with-history'
    | 'parsed-with-unobserved'
    | 'inferred-with-unloaded'
    | 'inferred-only'
}

export type BaselineChunkDraft = {
  readonly id: string
  readonly turnNumber: number
  readonly category: 'system' | 'compaction'
  readonly sourceLabel: string
  readonly originDetail?: string
  readonly tokens: number
  readonly byteSize: number
  readonly preview: string
  readonly fullText: string
  readonly isMeasuredOverhead?: boolean
  readonly tokenAttribution: ContextTokenAttribution
  readonly overheadBreakdown?: ContextOverheadBreakdown
  readonly subSources?: readonly ContextSourceBreakdownItem[]
}

const MIN_RESIDUAL_TOKENS = 200

function formatUnloadedTurnNote(
  pagination: SessionPaginationSignals,
  labels?: ContextSourceLabels,
): string {
  if (pagination.unloadedOlderTurnCount > 0 && pagination.totalTurnCount !== undefined) {
    if (labels?.unloadedHistoryCountDetail) {
      return labels.unloadedHistoryCountDetail(
        pagination.loadedTurnCount,
        pagination.unloadedOlderTurnCount,
        pagination.totalTurnCount,
      )
    }
    return labels?.unloadedHistoryDetail
      ? `${labels.unloadedHistoryDetail} (${pagination.unloadedOlderTurnCount}/${pagination.totalTurnCount})`
      : `Showing last ${pagination.loadedTurnCount} of ${pagination.totalTurnCount} turns; ${pagination.unloadedOlderTurnCount} earlier turns not yet loaded`
  }
  return labels?.unloadedHistoryDetail
    ?? 'Paginated view showing only recent turns; includes earlier active context not yet loaded'
}

export function isPureUnloadedHistoryChunk(item: {
  readonly id: string
  readonly overheadBreakdown?: ContextOverheadBreakdown
}): boolean {
  return item.id === 'ctx:prior-history' && item.overheadBreakdown?.hasCompactedHistory === false
}

export type BaseOverheadBreakdown = {
  readonly measuredInputTokens: number
  readonly visibleInputTokens: number
  readonly derivedOverheadTokens: number
  readonly callCountEstimate: number
}

export type SystemOverheadInfo = {
  readonly tokens: number
  readonly breakdown?: BaseOverheadBreakdown
}

/** Estimate single-call input tokens for a turn, normalizing multi-call cumulative usage. */
export function estimateTurnSingleCallInput(
  turn: CordisXSessionProjection['turns'][number],
  contextWindow: number | undefined,
): { readonly singleCallInput: number; readonly rawInput: number; readonly callCountEstimate: number } | undefined {
  const usage = readNormalizedUsage(turn)
  if (!usage || usage.input === undefined || usage.input <= 0) return undefined
  let toolCount = 0
  for (const item of turn.items) {
    if (item.kind === 'tool') toolCount += 1
  }
  const totalUsage = resolveUsageTotal(usage)
  const isMultiCallCumulative =
    (contextWindow !== undefined && (usage.input > contextWindow || totalUsage > contextWindow))
    || (toolCount > 0 && contextWindow !== undefined && usage.input > contextWindow * 0.75)
  const callCountEstimate = isMultiCallCumulative ? Math.max(1, toolCount + 1) : 1
  const singleCallInput = Math.round(usage.input / callCountEstimate)
  return { singleCallInput, rawInput: usage.input, callCountEstimate }
}

/** Infer baseline pre-conversation token overhead from the first loaded turn's measured input. */
export function inferSystemOverheadInfo(
  session: CordisXSessionProjection | undefined,
  contextWindow: number | undefined,
  hasPriorHistorySignals: boolean,
): SystemOverheadInfo {
  if (!session || session.turns.length === 0) return { tokens: 0 }
  const firstTurn = session.turns[0]!
  const estimate = estimateTurnSingleCallInput(firstTurn, contextWindow)
  if (!estimate) return { tokens: 0 }

  let firstTurnVisibleInputTokens = 0
  for (const item of firstTurn.items) {
    if (item.kind === 'user-message') {
      const { body } = extractMessageCopyBody(item.text)
      firstTurnVisibleInputTokens += estimateTextTokens(body)
    }
  }

  const maxAllowedOverhead = contextWindow !== undefined
    ? Math.round(contextWindow * (hasPriorHistorySignals ? 0.95 : 0.5))
    : hasPriorHistorySignals
    ? 240_000
    : 120_000
  const delta = estimate.singleCallInput - firstTurnVisibleInputTokens
  if (delta < 200) return { tokens: 0 }
  const derivedOverheadTokens = Math.min(maxAllowedOverhead, Math.round(delta))
  return {
    tokens: derivedOverheadTokens,
    breakdown: {
      measuredInputTokens: estimate.singleCallInput,
      visibleInputTokens: firstTurnVisibleInputTokens,
      derivedOverheadTokens,
      callCountEstimate: estimate.callCountEstimate,
    },
  }
}

/**
 * Build honest baseline context chunks (real parsed system/rules/skills/tools vs prior/compacted
 * history vs unobserved built-in overhead) so unloaded history is never mislabeled as system prompt.
 */
export function buildBaselineContextChunks(input: {
  readonly session: unknown
  readonly measuredOverheadTokens: number
  readonly baseBreakdown?: BaseOverheadBreakdown
  readonly systemLabel: string
  readonly systemDetail: string
  readonly labels?: ContextSourceLabels
}): {
  readonly chunks: readonly BaselineChunkDraft[]
  readonly baselineTokens: number
} {
  const { session, measuredOverheadTokens, baseBreakdown, systemLabel, systemDetail, labels } = input
  const sources = readSessionContextSources(session)
  const pagination = readSessionPaginationSignals(session)

  const systemSources = sources.filter(item => isSystemContextSourceCategory(item.category))
  const compactedSources = sources.filter(item => item.category === 'compacted-history')
  const hasPriorHistory = pagination.hasUnloadedHistory || compactedSources.length > 0

  const paginationFields = {
    hasUnloadedHistory: pagination.hasUnloadedHistory,
    loadedTurnCount: pagination.loadedTurnCount,
    ...(pagination.totalTurnCount !== undefined ? { totalTurnCount: pagination.totalTurnCount } : {}),
    unloadedOlderTurnCount: pagination.unloadedOlderTurnCount,
  }

  // Case A: Host provided structured `contextSources`
  if (sources.length > 0) {
    const chunks: BaselineChunkDraft[] = []
    const parsedSystemTokens = systemSources.reduce((sum, s) => sum + s.estTokens, 0)
    const parsedSystemBytes = systemSources.reduce((sum, s) => sum + s.byteSize, 0)
    const parsedCompactedTokens = compactedSources.reduce((sum, s) => sum + s.estTokens, 0)
    const parsedCompactedBytes = compactedSources.reduce((sum, s) => sum + s.byteSize, 0)

    const systemSubRaw: Array<Omit<ContextSourceBreakdownItem, 'sharePct'>> = systemSources.map(s => ({
      id: s.id,
      kind: s.category,
      label: s.label || defaultLabelForSubSourceKind(s.category, labels),
      ...(s.detail ? { detail: s.detail } : {}),
      byteSize: s.byteSize,
      tokens: s.estTokens,
      ...(s.count !== undefined ? { count: s.count } : {}),
      ...(s.itemNames ? { itemNames: s.itemNames } : {}),
      ...(s.content !== undefined ? { content: s.content } : {}),
      ...(s.truncated ? { truncated: true } : {}),
      source: 'parsed' as const,
    }))

    const remainingDelta = Math.max(0, measuredOverheadTokens - parsedSystemTokens)

    if (hasPriorHistory) {
      const hasRealCompactedHistory = parsedCompactedTokens > 0
      const extraPriorTokens = Math.max(0, remainingDelta - parsedCompactedTokens)
      const includeExtraPrior = extraPriorTokens >= MIN_RESIDUAL_TOKENS
      const priorTotalTokens = parsedCompactedTokens + (includeExtraPrior ? extraPriorTokens : 0)
      const sharedBreakdown: ContextOverheadBreakdown | undefined = baseBreakdown
        ? {
          ...baseBreakdown,
          parsedSystemTokens,
          priorHistoryTokens: priorTotalTokens,
          unobservedOverheadTokens: 0,
          hasCompactedHistory: hasRealCompactedHistory,
          ...paginationFields,
          attributionMode: 'parsed-with-history',
        }
        : undefined

      if (systemSubRaw.length > 0) {
        const sysTokens = Math.max(1, parsedSystemTokens)
        const sysSubs = normalizeSubSourceShares(systemSubRaw, sysTokens)
        const originDetail = formatSubSourcesOriginSummary(sysSubs) ?? systemDetail
        chunks.push({
          id: 'ctx:system-overhead',
          turnNumber: 0,
          category: 'system',
          sourceLabel: systemLabel,
          originDetail,
          tokens: parsedSystemTokens,
          byteSize: parsedSystemBytes > 0 ? parsedSystemBytes : Math.round(parsedSystemTokens * 3.8),
          preview: formatSubSourcesTokenPreview(sysSubs),
          fullText: buildCombinedSubSourcesText(systemLabel, sysSubs, systemDetail),
          isMeasuredOverhead: false,
          tokenAttribution: 'parsed',
          ...(sharedBreakdown ? { overheadBreakdown: sharedBreakdown } : {}),
          subSources: sysSubs,
        })
      }

      if (priorTotalTokens > 0) {
        const priorSubRaw: Array<Omit<ContextSourceBreakdownItem, 'sharePct'>> = compactedSources.map(s => ({
          id: s.id,
          kind: 'compacted-history' as const,
          label: s.label || defaultLabelForSubSourceKind('compacted-history', labels),
          ...(s.detail ? { detail: s.detail } : {}),
          byteSize: s.byteSize,
          tokens: s.estTokens,
          ...(s.count !== undefined ? { count: s.count } : {}),
          ...(s.itemNames ? { itemNames: s.itemNames } : {}),
          ...(s.content !== undefined ? { content: s.content } : {}),
          ...(s.truncated ? { truncated: true } : {}),
          source: 'parsed' as const,
        }))
        if (includeExtraPrior) {
          const unloadedNote = pagination.hasUnloadedHistory
            ? formatUnloadedTurnNote(pagination, labels)
            : (labels?.priorHistoryDetail ?? 'Server-retained compacted history delta beyond visible summary')
          priorSubRaw.push({
            id: 'ctx-src:unloaded-history',
            kind: 'unloaded-history',
            label: defaultLabelForSubSourceKind('unloaded-history', labels),
            detail: unloadedNote,
            byteSize: Math.round(extraPriorTokens * 3.8),
            tokens: extraPriorTokens,
            ...(pagination.unloadedOlderTurnCount > 0 ? { count: pagination.unloadedOlderTurnCount } : {}),
            source: 'inferred',
          })
        }
        const priorSubs = normalizeSubSourceShares(priorSubRaw, priorTotalTokens)
        const priorLabel = hasRealCompactedHistory
          ? (labels?.priorHistory ?? 'Unloaded / compacted history')
          : defaultLabelForSubSourceKind('unloaded-history', labels)
        const priorOrigin = pagination.hasUnloadedHistory
          ? formatUnloadedTurnNote(pagination, labels)
          : formatSubSourcesOriginSummary(priorSubs) ?? labels?.priorHistoryDetail
        const priorBytes = parsedCompactedBytes + (includeExtraPrior ? Math.round(extraPriorTokens * 3.8) : 0)
        const priorAttribution: ContextTokenAttribution = compactedSources.length > 0 && includeExtraPrior
          ? 'mixed'
          : compactedSources.length > 0
          ? 'parsed'
          : 'measured'
        chunks.push({
          id: 'ctx:prior-history',
          turnNumber: 0,
          category: 'compaction',
          sourceLabel: priorLabel,
          ...(priorOrigin ? { originDetail: priorOrigin } : {}),
          tokens: priorTotalTokens,
          byteSize: priorBytes,
          preview: formatSubSourcesTokenPreview(priorSubs),
          fullText: buildCombinedSubSourcesText(priorLabel, priorSubs, priorOrigin),
          isMeasuredOverhead: includeExtraPrior,
          tokenAttribution: priorAttribution,
          ...(sharedBreakdown ? { overheadBreakdown: sharedBreakdown } : {}),
          subSources: priorSubs,
        })
      }

      const baselineTokens = chunks.reduce((sum, c) => sum + c.tokens, 0)
      return { chunks, baselineTokens }
    }

    // No unloaded/compacted history: any residual above parsed system sources is unobserved server overhead.
    const includeUnobserved = remainingDelta >= MIN_RESIDUAL_TOKENS
    if (includeUnobserved) {
      systemSubRaw.push({
        id: 'ctx-src:unobserved-overhead',
        kind: 'unobserved-overhead',
        label: defaultLabelForSubSourceKind('unobserved-overhead', labels),
        detail: labels?.unobservedOverheadDetail
          ?? 'Server-side hidden prompt template, built-in tool schemas, or tokenizer delta',
        byteSize: Math.round(remainingDelta * 3.8),
        tokens: remainingDelta,
        source: 'inferred',
      })
    }
    const totalSystemTokens = includeUnobserved ? parsedSystemTokens + remainingDelta : parsedSystemTokens
    const sysSubs = normalizeSubSourceShares(systemSubRaw, totalSystemTokens)
    const originDetail = formatSubSourcesOriginSummary(sysSubs) ?? systemDetail
    const totalBytes = parsedSystemBytes + (includeUnobserved ? Math.round(remainingDelta * 3.8) : 0)
    const breakdown: ContextOverheadBreakdown | undefined = baseBreakdown
      ? {
        ...baseBreakdown,
        parsedSystemTokens,
        priorHistoryTokens: 0,
        unobservedOverheadTokens: includeUnobserved ? remainingDelta : 0,
        ...paginationFields,
        attributionMode: includeUnobserved ? 'parsed-with-unobserved' : 'parsed',
      }
      : undefined

    chunks.push({
      id: 'ctx:system-overhead',
      turnNumber: 0,
      category: 'system',
      sourceLabel: systemLabel,
      originDetail,
      tokens: totalSystemTokens,
      byteSize: totalBytes > 0 ? totalBytes : Math.round(totalSystemTokens * 3.8),
      preview: formatSubSourcesTokenPreview(sysSubs),
      fullText: buildCombinedSubSourcesText(systemLabel, sysSubs, systemDetail),
      isMeasuredOverhead: includeUnobserved,
      tokenAttribution: includeUnobserved ? 'mixed' : 'parsed',
      ...(breakdown ? { overheadBreakdown: breakdown } : {}),
      subSources: sysSubs,
    })
    return { chunks, baselineTokens: totalSystemTokens }
  }

  // Case B: Older Host / runtime without `contextSources`
  if (measuredOverheadTokens <= 0) {
    return { chunks: [], baselineTokens: 0 }
  }

  const unloadedWarning = pagination.hasUnloadedHistory
  const effectiveLabel = unloadedWarning
    ? (labels?.systemWithUnloaded ?? 'System prompt & unloaded prior history')
    : systemLabel
  const effectiveDetail = unloadedWarning
    ? formatUnloadedTurnNote(pagination, labels)
    : systemDetail

  const fallbackKind: ContextSubSourceKind = unloadedWarning ? 'unloaded-history' : 'unobserved-overhead'
  const fallbackSub: ContextSourceBreakdownItem = {
    id: unloadedWarning ? 'ctx-src:unloaded-history' : 'ctx-src:unobserved-overhead',
    kind: fallbackKind,
    label: defaultLabelForSubSourceKind(fallbackKind, labels),
    detail: unloadedWarning
      ? effectiveDetail
      : (labels?.unobservedOverheadDetail
        ?? 'Host did not report itemized context sources; derived from first-turn measured input minus visible content'),
    byteSize: Math.round(measuredOverheadTokens * 3.8),
    tokens: measuredOverheadTokens,
    sharePct: 100,
    ...(unloadedWarning && pagination.unloadedOlderTurnCount > 0
      ? { count: pagination.unloadedOlderTurnCount }
      : {}),
    source: 'inferred',
  }

  const breakdown: ContextOverheadBreakdown | undefined = baseBreakdown
    ? {
      ...baseBreakdown,
      parsedSystemTokens: 0,
      priorHistoryTokens: unloadedWarning ? measuredOverheadTokens : 0,
      unobservedOverheadTokens: unloadedWarning ? 0 : measuredOverheadTokens,
      ...paginationFields,
      attributionMode: unloadedWarning ? 'inferred-with-unloaded' : 'inferred-only',
    }
    : undefined

  return {
    chunks: [
      {
        id: 'ctx:system-overhead',
        turnNumber: 0,
        category: 'system',
        sourceLabel: effectiveLabel,
        originDetail: effectiveDetail,
        tokens: measuredOverheadTokens,
        byteSize: Math.round(measuredOverheadTokens * 3.8),
        preview: effectiveDetail,
        fullText: `${effectiveLabel}\n${effectiveDetail}\n~${measuredOverheadTokens} tokens`,
        isMeasuredOverhead: true,
        tokenAttribution: 'measured',
        ...(breakdown ? { overheadBreakdown: breakdown } : {}),
        subSources: [fallbackSub],
      },
    ],
    baselineTokens: measuredOverheadTokens,
  }
}
