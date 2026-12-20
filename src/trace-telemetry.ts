const MAX_INFERRED_STEP_SPAN_MS = 3_600_000
const OUTPUT_MARKER_RE = /\n(?:output|stdout|result|response)\s*:\s*\n?/iu
const COMMAND_PREFIX_RE = /^(?:command|cmd|shell|args)\s*:\s*/iu
const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : undefined

export type RawUsageReading = {
  readonly input?: number
  readonly output?: number
  readonly cachedInput?: number
  readonly cacheCreation?: number
  readonly reasoning?: number
  readonly total?: number
  readonly contextTokens?: number
  readonly contextWindow?: number
  readonly isRawSnakeCase?: boolean
}

export type ResolvedDuration = {
  readonly durationMs?: number
  readonly source: 'measured' | 'estimated' | 'none'
}

function readFiniteNonNegative(obj: unknown, keys: readonly string[]): number | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  for (const key of keys) {
    const value = Reflect.get(obj, key)
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  }
  return undefined
}

export function readTimestampMs(obj: unknown, keys: readonly string[]): number | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  for (const key of keys) {
    const value = Reflect.get(obj, key)
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
    if (typeof value === 'string' && value.trim()) {
      const parsed = Date.parse(value)
      if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
  }
  return undefined
}

export function utf8ByteLength(text: string | undefined): number {
  if (!text) return 0
  return textEncoder ? textEncoder.encode(text).length : text.length
}

/** Read measured Host/provider token usage from a session, turn, or item record. */
export function readNormalizedUsage(obj: unknown): RawUsageReading | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  const usage = Reflect.get(obj, 'usage') ?? Reflect.get(obj, 'tokenUsage') ?? Reflect.get(obj, 'tokens')
  if (!usage || typeof usage !== 'object') return undefined
  const input = readFiniteNonNegative(usage, ['inputTokens', 'promptTokens', 'input_tokens', 'prompt_tokens'])
  const output = readFiniteNonNegative(usage, [
    'outputTokens',
    'completionTokens',
    'output_tokens',
    'completion_tokens',
  ])
  const cachedInput = readFiniteNonNegative(usage, [
    'cachedInputTokens',
    'cacheReadTokens',
    'cache_read_input_tokens',
    'cached_input_tokens',
    'cachedTokens',
  ])
  const cacheCreation = readFiniteNonNegative(usage, [
    'cacheCreationTokens',
    'cacheCreationInputTokens',
    'cache_creation_input_tokens',
    'cacheWriteTokens',
  ])
  const reasoning = readFiniteNonNegative(usage, [
    'reasoningTokens',
    'reasoning_output_tokens',
    'reasoning_tokens',
    'thoughtTokens',
  ])
  const total = readFiniteNonNegative(usage, ['totalTokens', 'total_tokens'])
  const contextTokens = readFiniteNonNegative(usage, [
    'contextTokens',
    'activeContextTokens',
    'peakContextTokens',
    'lastCallInputTokens',
    'context_tokens',
  ])
  const contextWindow = readFiniteNonNegative(usage, [
    'contextWindow',
    'modelContextWindow',
    'model_context_window',
    'context_window',
  ])
  if (
    input === undefined
    && output === undefined
    && cachedInput === undefined
    && cacheCreation === undefined
    && reasoning === undefined
    && total === undefined
    && contextTokens === undefined
  ) {
    return undefined
  }
  const isRawSnakeCase = Reflect.get(usage, 'cachedInputTokens') === undefined
    && Reflect.get(usage, 'cacheCreationTokens') === undefined
    && (Reflect.get(usage, 'cache_read_input_tokens') !== undefined
      || Reflect.get(usage, 'cache_creation_input_tokens') !== undefined)
  return {
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(cachedInput !== undefined ? { cachedInput } : {}),
    ...(cacheCreation !== undefined ? { cacheCreation } : {}),
    ...(reasoning !== undefined ? { reasoning } : {}),
    ...(total !== undefined ? { total } : {}),
    ...(contextTokens !== undefined && contextTokens > 0 ? { contextTokens } : {}),
    ...(contextWindow !== undefined && contextWindow > 0 ? { contextWindow } : {}),
    ...(isRawSnakeCase ? { isRawSnakeCase: true } : {}),
  }
}

export type StepUsageFields = {
  readonly measuredStepInputTokens?: number
  readonly measuredStepCachedTokens?: number
  readonly measuredStepOutputTokens?: number
}

/** Defensively read optional per-step token usage from a task content item. */
export function readStepUsageFields(item: unknown): StepUsageFields {
  if (!item || typeof item !== 'object') return {}
  const raw = (item as {
    readonly usage?: {
      readonly inputTokens?: number
      readonly cachedInputTokens?: number
      readonly outputTokens?: number
      readonly totalTokens?: number
    }
  }).usage
  if (raw && typeof raw === 'object') {
    const input = typeof raw.inputTokens === 'number' && Number.isFinite(raw.inputTokens) && raw.inputTokens >= 0
      ? Math.round(raw.inputTokens)
      : undefined
    const cached = typeof raw.cachedInputTokens === 'number'
        && Number.isFinite(raw.cachedInputTokens)
        && raw.cachedInputTokens >= 0
      ? Math.round(raw.cachedInputTokens)
      : undefined
    const output = typeof raw.outputTokens === 'number' && Number.isFinite(raw.outputTokens) && raw.outputTokens >= 0
      ? Math.round(raw.outputTokens)
      : undefined
    if (input !== undefined || cached !== undefined || output !== undefined) {
      return {
        ...(input !== undefined ? { measuredStepInputTokens: input } : {}),
        ...(cached !== undefined ? { measuredStepCachedTokens: cached } : {}),
        ...(output !== undefined ? { measuredStepOutputTokens: output } : {}),
      }
    }
  }
  const norm = readNormalizedUsage(item)
  if (!norm) return {}
  return {
    ...(norm.input !== undefined ? { measuredStepInputTokens: Math.round(norm.input) } : {}),
    ...(norm.cachedInput !== undefined ? { measuredStepCachedTokens: Math.round(norm.cachedInput) } : {}),
    ...(norm.output !== undefined ? { measuredStepOutputTokens: Math.round(norm.output) } : {}),
  }
}

/** Read explicit measured duration from `durationMs` or `startedAt..completedAt`. */
export function readMeasuredDurationMs(obj: unknown): number | undefined {
  const explicit = readFiniteNonNegative(obj, ['durationMs', 'elapsedMs', 'latencyMs'])
  if (explicit !== undefined) return explicit
  const start = readTimestampMs(obj, ['startedAt', 'createdAt', 'timestamp'])
  const end = readTimestampMs(obj, ['completedAt', 'finishedAt', 'updatedAt'])
  return start !== undefined && end !== undefined && end >= start ? end - start : undefined
}

/** Resolve item duration via measured fields first, falling back to same-turn step-span delta. */
export function resolveItemDuration(item: unknown, nextItemsInTurn: readonly unknown[]): ResolvedDuration {
  const measured = readMeasuredDurationMs(item)
  if (measured !== undefined) return { durationMs: measured, source: 'measured' }
  const start = readTimestampMs(item, ['startedAt', 'createdAt', 'timestamp'])
  if (start === undefined) return { source: 'none' }
  for (const next of nextItemsInTurn) {
    const nextStart = readTimestampMs(next, ['startedAt', 'createdAt', 'timestamp'])
    if (nextStart !== undefined && nextStart >= start) {
      const delta = nextStart - start
      return delta <= MAX_INFERRED_STEP_SPAN_MS ? { durationMs: delta, source: 'estimated' } : { source: 'none' }
    }
  }
  return { source: 'none' }
}

/** Resolve turn duration from explicit turn timing, item timestamp span, or summed item durations. */
export function resolveTurnDuration(
  turn: unknown,
  items: readonly unknown[],
  itemDurationsMs: readonly number[],
): ResolvedDuration {
  const measured = readMeasuredDurationMs(turn)
  if (measured !== undefined) return { durationMs: measured, source: 'measured' }
  let minStart: number | undefined
  let maxEnd: number | undefined
  for (const item of items) {
    const start = readTimestampMs(item, ['startedAt', 'createdAt', 'timestamp'])
    const end = readTimestampMs(item, ['completedAt', 'finishedAt', 'updatedAt'])
    if (start !== undefined) {
      minStart = minStart === undefined ? start : Math.min(minStart, start)
      maxEnd = maxEnd === undefined ? start : Math.max(maxEnd, start)
    }
    if (end !== undefined) {
      minStart = minStart === undefined ? end : Math.min(minStart, end)
      maxEnd = maxEnd === undefined ? end : Math.max(maxEnd, end)
    }
  }
  if (minStart !== undefined && maxEnd !== undefined && maxEnd > minStart) {
    const span = maxEnd - minStart
    if (span <= MAX_INFERRED_STEP_SPAN_MS * 4) return { durationMs: span, source: 'estimated' }
  }
  if (itemDurationsMs.length > 0) {
    return { durationMs: itemDurationsMs.reduce((acc, v) => acc + v, 0), source: 'estimated' }
  }
  return { source: 'none' }
}

function isAdditiveCacheSemantics(
  input: number,
  output: number | undefined,
  cachedInput: number,
  cacheCreation: number,
  total: number | undefined,
  isRawSnakeCase?: boolean,
): boolean {
  const cacheTotal = cachedInput + cacheCreation
  if (cacheTotal <= 0) return false
  if (cacheTotal > input) return true
  if (total !== undefined && output !== undefined) {
    const inclusiveError = Math.abs(input + output - total)
    const additiveError = Math.abs(input + output + cacheTotal - total)
    const tolerance = Math.max(2, total * 0.01)
    if (inclusiveError <= tolerance) return false
    if (additiveError < inclusiveError && additiveError <= tolerance) return true
  }
  return Boolean(isRawSnakeCase)
}

/**
 * Compute cache hit rate in `[0, 1]`, handling both normalized Host `CordisXTokenUsage`
 * (`cachedInputTokens <= inputTokens`) and raw un-normalized Anthropic payloads.
 */
export function computeCacheHitRate(
  input: number | undefined,
  cachedInput: number | undefined,
  cacheCreation: number | undefined,
  total: number | undefined,
  output?: number,
  isRawSnakeCase?: boolean,
): number | undefined {
  if (cachedInput === undefined || !Number.isFinite(cachedInput) || cachedInput < 0) return undefined
  const safeInput = input !== undefined && Number.isFinite(input) && input >= 0 ? input : 0
  const safeCreation = cacheCreation !== undefined && Number.isFinite(cacheCreation) && cacheCreation >= 0
    ? cacheCreation
    : 0
  const safeOutput = output !== undefined && Number.isFinite(output) && output >= 0 ? output : undefined
  const additive = isAdditiveCacheSemantics(safeInput, safeOutput, cachedInput, safeCreation, total, isRawSnakeCase)
  const denominator = additive ? safeInput + cachedInput + safeCreation : safeInput
  return denominator > 0 ? Math.min(1, Math.max(0, cachedInput / denominator)) : undefined
}

export function resolveUsageTotal(usage: RawUsageReading): number {
  if (usage.total !== undefined && usage.total > 0) return usage.total
  const input = usage.input ?? 0
  const output = usage.output ?? 0
  const cached = usage.cachedInput ?? 0
  const creation = usage.cacheCreation ?? 0
  return isAdditiveCacheSemantics(input, output, cached, creation, usage.total, usage.isRawSnakeCase)
    ? input + output + cached + creation
    : input + output
}

/** Linear-interpolation percentile over a pre-sorted ascending numeric array. */
export function computePercentile(sortedAsc: readonly number[], percentile: number): number | undefined {
  if (sortedAsc.length === 0) return undefined
  if (sortedAsc.length === 1) return Math.round(sortedAsc[0]!)
  const idx = (sortedAsc.length - 1) * Math.min(1, Math.max(0, percentile))
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  return Math.round(sortedAsc[lo]! + (sortedAsc[hi]! - sortedAsc[lo]!) * (idx - lo))
}

function cleanPreviewLine(text: string, max = 80): string {
  const first = text.split(/\r?\n/u).find(line => line.trim().length > 0)?.trim() ?? ''
  const stripped = first.replace(COMMAND_PREFIX_RE, '').trim()
  if (!stripped) return ''
  return stripped.length > max ? `${stripped.slice(0, max - 1)}…` : stripped
}

/** Split tool call text into input/output UTF-8 byte sizes without double-counting single-line calls. */
export function computeToolByteSplit(text: string | undefined): {
  readonly inputBytes: number
  readonly outputBytes: number
  readonly totalBytes: number
  readonly commandPreview: string
} {
  const raw = (text ?? '').replace(/\r\n/gu, '\n').trim()
  if (!raw) return { inputBytes: 0, outputBytes: 0, totalBytes: 0, commandPreview: '' }
  const totalBytes = utf8ByteLength(raw)
  const outputMarker = OUTPUT_MARKER_RE.exec(raw)
  if (outputMarker && outputMarker.index > 0) {
    const before = raw.slice(0, outputMarker.index).trim()
    const after = raw.slice(outputMarker.index + outputMarker[0].length).trim()
    return {
      inputBytes: utf8ByteLength(before),
      outputBytes: utf8ByteLength(after),
      totalBytes,
      commandPreview: cleanPreviewLine(before || raw),
    }
  }
  const lines = raw.split('\n')
  if (lines.length >= 2) {
    const firstLine = lines[0]?.trim() ?? ''
    const rest = lines.slice(1).join('\n').trim()
    if (firstLine && rest) {
      return {
        inputBytes: utf8ByteLength(firstLine),
        outputBytes: utf8ByteLength(rest),
        totalBytes,
        commandPreview: cleanPreviewLine(firstLine),
      }
    }
  }
  return { inputBytes: totalBytes, outputBytes: 0, totalBytes, commandPreview: cleanPreviewLine(raw) }
}
