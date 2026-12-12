import type { CordisXTaskContentItem } from 'cordisx/contracts'
import type { ResolvedActivityDisplayState } from './history-activity.js'
import type { ParsedToolActivityDisplay } from './tool-activity-format.js'

export const TOOL_PRESENTATION_CONTRACT_V1 = 'cordisx.tool-presentation/v1' as const
export const TOOL_PRESENTATION_SENTINEL_V1 = 'CORDISX_TOOL_PRESENTATION_V1' as const

export type ToolPresentationPlacement = 'promoted-message' | 'inline-card' | 'step-summary'

export type ToolPresentationStatus =
  | 'sending'
  | 'running'
  | 'pending'
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'completed'
  | 'failed'
  | 'declined'

export type ToolPresentationChannel = {
  readonly adapterId: string
  readonly platform?: string
  readonly accountId?: string
  readonly conversationId?: string
  readonly conversationName?: string
}

export type ToolPresentationTargetItem = {
  readonly id?: string
  readonly label?: string
  readonly name?: string
  readonly kind?: 'direct' | 'group' | string
  readonly replyMode?: 'conversation' | 'reply' | 'thread' | string
}

export type ToolPresentationTargetObject = ToolPresentationTargetItem & {
  readonly conversationId?: string
  readonly replyTo?: string
  readonly count?: number
  readonly targets?: readonly ToolPresentationTargetItem[]
}

export type ToolPresentationTarget = string | ToolPresentationTargetObject

export type ToolPresentationOption = {
  readonly label: string
  readonly value?: string
}

export type ToolPresentationNoticeTone = 'neutral' | 'info' | 'success' | 'warning' | 'error'

export type ToolPresentationKvEntry = {
  readonly key: string
  readonly value: string
  readonly mono?: boolean
}

export type ToolPresentationBlock =
  | { readonly kind: 'markdown'; readonly text: string }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'code'; readonly code: string; readonly language?: string; readonly label?: string }
  | { readonly kind: 'kv'; readonly entries: readonly ToolPresentationKvEntry[] }
  | { readonly kind: 'list'; readonly items: readonly string[]; readonly ordered?: boolean }
  | { readonly kind: 'notice'; readonly text: string; readonly tone?: ToolPresentationNoticeTone }

export type ToolPresentationV1 = {
  readonly contract: typeof TOOL_PRESENTATION_CONTRACT_V1
  readonly placement: ToolPresentationPlacement
  readonly type?: string
  readonly badge?: string
  readonly icon?: string
  readonly title?: string
  readonly summary?: string
  readonly channel?: ToolPresentationChannel
  readonly target?: ToolPresentationTarget
  readonly body?: string
  readonly options?: readonly ToolPresentationOption[]
  readonly blocks?: readonly ToolPresentationBlock[]
  readonly status?: ToolPresentationStatus
  readonly statusLabel?: string
  readonly meta?: Readonly<Record<string, unknown>>
}

const VALID_PLACEMENTS = new Set<string>(['promoted-message', 'inline-card', 'step-summary'])
const VALID_STATUSES = new Set<string>([
  'sending',
  'running',
  'pending',
  'queued',
  'sent',
  'delivered',
  'completed',
  'failed',
  'declined',
])
const VALID_NOTICE_TONES = new Set<string>(['neutral', 'info', 'success', 'warning', 'error'])
const SENSITIVE_META_KEY_RE =
  /(?:^|[_-])(?:context|contexttoken|progresstoken|token|secret|password|passwd|cookie|authorization|apikey|cordisxhome|credential|privatekey|accesstoken|refreshtoken)(?:$|[_-])/iu
const CHANNEL_CLI_ACTION_RE =
  /(?:^|[\s"'/;`&|])(?:cordisx|cli\.[cm]?js|cordisx-cli(?:\.[cm]?js)?)['"]?\s+channel\s+(send-many|send|ask|reaction)\b/iu
const SENTINEL_LINE_RE = /^CORDISX_TOOL_PRESENTATION_V1\s+(\{[\s\S]*\})$/u

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function nonEmptyString(value: unknown, maxLen = 4000): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed
}

function preserveBodyString(value: unknown, maxLen = 24_000): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmedEnd = value.trimEnd()
  if (!trimmedEnd.trim()) return undefined
  return trimmedEnd.length > maxLen ? `${trimmedEnd.slice(0, maxLen - 1)}…` : trimmedEnd
}

function sanitizeMetaRecord(raw: unknown): Readonly<Record<string, unknown>> | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  const out: Record<string, unknown> = {}
  let count = 0
  for (const [key, value] of Object.entries(rec)) {
    if (!key.trim() || SENSITIVE_META_KEY_RE.test(key.replace(/[^a-z0-9_-]/giu, ''))) continue
    if (value === undefined || value === null) continue
    if (typeof value === 'string') {
      const clean = value.trim()
      if (!clean) continue
      out[key] = clean.length > 500 ? `${clean.slice(0, 499)}…` : clean
      count += 1
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value
      count += 1
    } else if (Array.isArray(value)) {
      const primitives = value
        .filter(item => typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean')
        .slice(0, 20)
      if (primitives.length > 0) {
        out[key] = primitives
        count += 1
      }
    }
    if (count >= 24) break
  }
  return count > 0 ? out : undefined
}

function normalizeChannel(raw: unknown): ToolPresentationChannel | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  const adapterId = nonEmptyString(rec.adapterId, 80) ?? nonEmptyString(rec.adapter, 80)
  const platform = nonEmptyString(rec.platform, 80)
  if (!adapterId && !platform) return undefined
  const accountId = nonEmptyString(rec.accountId, 120)
  const conversationId = nonEmptyString(rec.conversationId, 160)
  const conversationName = nonEmptyString(rec.conversationName, 160)
  return {
    adapterId: adapterId ?? platform!.toLowerCase(),
    ...(platform ? { platform } : {}),
    ...(accountId ? { accountId } : {}),
    ...(conversationId ? { conversationId } : {}),
    ...(conversationName ? { conversationName } : {}),
  }
}

function normalizeTargetItem(raw: unknown): ToolPresentationTargetItem | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  const id = nonEmptyString(rec.id, 160)
  const label = nonEmptyString(rec.label, 160)
  const name = nonEmptyString(rec.name, 160)
  const kind = nonEmptyString(rec.kind, 40)
  const replyMode = nonEmptyString(rec.replyMode, 40)
  if (!id && !label && !name && !kind && !replyMode) return undefined
  return {
    ...(id ? { id } : {}),
    ...(label ? { label } : {}),
    ...(name ? { name } : {}),
    ...(kind ? { kind } : {}),
    ...(replyMode ? { replyMode } : {}),
  }
}

function normalizeTarget(raw: unknown): ToolPresentationTarget | undefined {
  if (typeof raw === 'string') return nonEmptyString(raw, 240)
  const rec = asRecord(raw)
  if (!rec) return undefined
  const base = normalizeTargetItem(rec) ?? {}
  const conversationId = nonEmptyString(rec.conversationId, 160)
  const replyTo = nonEmptyString(rec.replyTo, 160)
  const count = typeof rec.count === 'number' && Number.isFinite(rec.count) && rec.count >= 0
    ? Math.floor(rec.count)
    : undefined
  const rawTargets = Array.isArray(rec.targets) ? rec.targets : undefined
  const targets = rawTargets
    ? rawTargets.map(normalizeTargetItem).filter((item): item is ToolPresentationTargetItem => Boolean(item)).slice(
      0,
      20,
    )
    : undefined
  const hasAny = Object.keys(base).length > 0
    || Boolean(conversationId)
    || Boolean(replyTo)
    || count !== undefined
    || Boolean(targets && targets.length > 0)
  if (!hasAny) return undefined
  return {
    ...base,
    ...(conversationId ? { conversationId } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(count !== undefined ? { count } : {}),
    ...(targets && targets.length > 0 ? { targets } : {}),
  }
}

function normalizeOptions(raw: unknown): readonly ToolPresentationOption[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ToolPresentationOption[] = []
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const label = nonEmptyString(entry, 160)
      if (label) out.push({ label })
    } else {
      const rec = asRecord(entry)
      const label = rec ? nonEmptyString(rec.label, 160) ?? nonEmptyString(rec.value, 160) : undefined
      const value = rec ? nonEmptyString(rec.value, 160) : undefined
      if (label) out.push({ label, ...(value && value !== label ? { value } : {}) })
    }
    if (out.length >= 20) break
  }
  return out.length > 0 ? out : undefined
}

function normalizeBlocks(raw: unknown): readonly ToolPresentationBlock[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ToolPresentationBlock[] = []
  for (const entry of raw) {
    const rec = asRecord(entry)
    if (!rec || typeof rec.kind !== 'string') continue
    if (rec.kind === 'markdown') {
      const text = preserveBodyString(rec.text, 16_000)
      if (text) out.push({ kind: 'markdown', text })
    } else if (rec.kind === 'text') {
      const text = preserveBodyString(rec.text, 16_000)
      if (text) out.push({ kind: 'text', text })
    } else if (rec.kind === 'code') {
      const code = preserveBodyString(rec.code, 16_000)
      if (code) {
        const language = nonEmptyString(rec.language, 40)
        const label = nonEmptyString(rec.label, 120)
        out.push({ kind: 'code', code, ...(language ? { language } : {}), ...(label ? { label } : {}) })
      }
    } else if (rec.kind === 'kv' && Array.isArray(rec.entries)) {
      const entries: ToolPresentationKvEntry[] = []
      for (const kv of rec.entries) {
        const kvRec = asRecord(kv)
        const key = kvRec ? nonEmptyString(kvRec.key, 80) : undefined
        const value = kvRec ? nonEmptyString(kvRec.value, 400) : undefined
        if (key && value) {
          entries.push({ key, value, ...(kvRec?.mono === true ? { mono: true } : {}) })
        }
        if (entries.length >= 24) break
      }
      if (entries.length > 0) out.push({ kind: 'kv', entries })
    } else if (rec.kind === 'list' && Array.isArray(rec.items)) {
      const items = rec.items
        .map(item => nonEmptyString(item, 400))
        .filter((item): item is string => Boolean(item))
        .slice(0, 30)
      if (items.length > 0) {
        out.push({ kind: 'list', items, ...(rec.ordered === true ? { ordered: true } : {}) })
      }
    } else if (rec.kind === 'notice') {
      const text = nonEmptyString(rec.text, 1000)
      const tone = typeof rec.tone === 'string' && VALID_NOTICE_TONES.has(rec.tone)
        ? (rec.tone as ToolPresentationNoticeTone)
        : undefined
      if (text) out.push({ kind: 'notice', text, ...(tone ? { tone } : {}) })
    }
    if (out.length >= 16) break
  }
  return out.length > 0 ? out : undefined
}

/** Validate and normalize a raw `cordisx.tool-presentation/v1` object. */
export function normalizeToolPresentation(
  raw: unknown,
  options?: { readonly allowImplicitContract?: boolean },
): ToolPresentationV1 | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  const contract = rec.contract
  if (contract !== undefined && contract !== TOOL_PRESENTATION_CONTRACT_V1) return undefined
  if (contract === undefined && !options?.allowImplicitContract) return undefined
  const placement = typeof rec.placement === 'string' && VALID_PLACEMENTS.has(rec.placement)
    ? (rec.placement as ToolPresentationPlacement)
    : undefined
  if (!placement) return undefined

  const type = nonEmptyString(rec.type, 120)
  const badge = nonEmptyString(rec.badge, 80)
  const icon = nonEmptyString(rec.icon, 80)
  const title = nonEmptyString(rec.title, 200)
  const summary = nonEmptyString(rec.summary, 300)
  const channel = normalizeChannel(rec.channel)
  const target = normalizeTarget(rec.target)
  const body = preserveBodyString(rec.body)
  const parsedOptions = normalizeOptions(rec.options)
  const blocks = normalizeBlocks(rec.blocks)
  const status = typeof rec.status === 'string' && VALID_STATUSES.has(rec.status)
    ? (rec.status as ToolPresentationStatus)
    : undefined
  const statusLabel = nonEmptyString(rec.statusLabel, 80)
  const meta = sanitizeMetaRecord(rec.meta)

  return {
    contract: TOOL_PRESENTATION_CONTRACT_V1,
    placement,
    ...(type ? { type } : {}),
    ...(badge ? { badge } : {}),
    ...(icon ? { icon } : {}),
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
    ...(channel ? { channel } : {}),
    ...(target !== undefined ? { target } : {}),
    ...(body ? { body } : {}),
    ...(parsedOptions ? { options: parsedOptions } : {}),
    ...(blocks ? { blocks } : {}),
    ...(status ? { status } : {}),
    ...(statusLabel ? { statusLabel } : {}),
    ...(meta ? { meta } : {}),
  }
}

/** Parse JSON object/array from tool stdout text when present. */
export function parseToolOutputJson(outputText?: string): unknown {
  if (!outputText) return undefined
  const trimmed = outputText.trim()
  if (!trimmed) return undefined
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}'))
    || (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (parsed !== null && typeof parsed === 'object') return parsed
    } catch { /* Fall through to trailing JSON check. */ }
  }
  // Support CLI stdout that prints diagnostic lines before a final single-line JSON object.
  const lines = trimmed.split(/\r?\n/u)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim() ?? ''
    if (!line) continue
    if (line.startsWith('{') && line.endsWith('}')) {
      try {
        const parsed = JSON.parse(line) as unknown
        if (parsed !== null && typeof parsed === 'object') return parsed
      } catch { /* Ignore non-JSON trailing line. */ }
    }
    break
  }
  return undefined
}

/** Extract a trailing `CORDISX_TOOL_PRESENTATION_V1 {...}` sentinel from plain-text stdout. */
export function parseToolPresentationSentinel(outputText?: string): ToolPresentationV1 | undefined {
  if (!outputText || !outputText.includes(TOOL_PRESENTATION_SENTINEL_V1)) return undefined
  const lines = outputText.replace(/\r\n/gu, '\n').split('\n')
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim()
    if (!line) continue
    const match = SENTINEL_LINE_RE.exec(line)
    if (!match?.[1]) continue
    try {
      const parsed = JSON.parse(match[1]) as unknown
      const normalized = normalizeToolPresentation(parsed, { allowImplicitContract: true })
      if (normalized) return normalized
    } catch { /* Keep scanning upward in case an earlier line is valid. */ }
  }
  return undefined
}

/**
 * Extract canonical `cordisx.tool-presentation/v1` from:
 * 1. Direct `item.toolPresentation` (Phase 3 Host projection forward-compat),
 * 2. Top-level `$cordisx` inside JSON stdout, or
 * 3. Trailing single-line `CORDISX_TOOL_PRESENTATION_V1 {...}` sentinel in plain-text stdout.
 */
export function extractToolPresentation(
  item: CordisXTaskContentItem,
  display: ParsedToolActivityDisplay,
  parsedOutputJson?: unknown,
): ToolPresentationV1 | undefined {
  const direct = Reflect.get(item, 'toolPresentation')
  if (direct !== undefined) {
    const normalized = normalizeToolPresentation(direct)
    if (normalized) return normalized
  }

  const outputJson = parsedOutputJson ?? parseToolOutputJson(display.outputText)
  const outputRecord = asRecord(outputJson)
  if (outputRecord && '$cordisx' in outputRecord) {
    const normalized = normalizeToolPresentation(outputRecord.$cordisx)
    if (normalized) return normalized
  }

  return parseToolPresentationSentinel(display.outputText)
}

/** Format a `ToolPresentationTarget` into a concise human-readable label. */
export function formatToolPresentationTarget(target: ToolPresentationTarget | undefined): string | undefined {
  if (!target) return undefined
  if (typeof target === 'string') return nonEmptyString(target, 200)
  const primary = target.label ?? target.name ?? target.conversationId ?? target.id
  if (target.targets && target.targets.length > 0) {
    const names = target.targets
      .map(entry => entry.label ?? entry.name ?? entry.id)
      .filter((name): name is string => Boolean(name))
    if (names.length > 0) {
      const preview = names.slice(0, 2).join(', ')
      const extra = (target.count ?? target.targets.length) - Math.min(2, names.length)
      return extra > 0 ? `${preview} +${extra}` : preview
    }
  }
  if (primary) return primary
  if (target.count !== undefined && target.count > 0) return `${target.count}`
  return undefined
}

/** Read a shell flag value such as `--input '...'` or `--profile default` cleanly without eval. */
export function extractShellFlagValue(commandLine: string, flagName: string): string | undefined {
  const flagRe = new RegExp(`(?:^|\\s)${flagName}(?:=|\\s+)`, 'u')
  const match = flagRe.exec(commandLine)
  if (!match) return undefined
  let cursor = match.index + match[0].length
  while (cursor < commandLine.length && /\s/u.test(commandLine[cursor]!)) cursor += 1
  if (cursor >= commandLine.length) return undefined

  const quote = commandLine[cursor]
  if (quote === "'") {
    let out = ''
    cursor += 1
    while (cursor < commandLine.length) {
      if (commandLine[cursor] === "'") {
        // Handle POSIX bash escaped single quote sequences `'\''` and `'"'"'`.
        if (commandLine.slice(cursor, cursor + 4) === `'\\''`) {
          out += "'"
          cursor += 4
          continue
        }
        if (commandLine.slice(cursor, cursor + 5) === `'"'"'`) {
          out += "'"
          cursor += 5
          continue
        }
        return out
      }
      out += commandLine[cursor]
      cursor += 1
    }
    return out
  }

  if (quote === '"') {
    let out = ''
    cursor += 1
    while (cursor < commandLine.length) {
      const ch = commandLine[cursor]!
      if (ch === '\\' && cursor + 1 < commandLine.length) {
        const next = commandLine[cursor + 1]!
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          out += next
          cursor += 2
          continue
        }
      }
      if (ch === '"') return out
      out += ch
      cursor += 1
    }
    return out
  }

  // Unquoted token (or raw JSON object starting with `{`).
  if (quote === '{') {
    let depth = 0
    let inStr = false
    let escaped = false
    const start = cursor
    while (cursor < commandLine.length) {
      const ch = commandLine[cursor]!
      if (inStr) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inStr = false
      } else {
        if (ch === '"') inStr = true
        else if (ch === '{') depth += 1
        else if (ch === '}') {
          depth -= 1
          if (depth === 0) return commandLine.slice(start, cursor + 1)
        }
      }
      cursor += 1
    }
    return commandLine.slice(start)
  }

  let end = cursor
  while (end < commandLine.length && !/\s/u.test(commandLine[end]!)) end += 1
  return commandLine.slice(cursor, end)
}

function parseJsonObjectSafe(raw: string | undefined): Record<string, unknown> | undefined {
  if (!raw) return undefined
  try {
    return asRecord(JSON.parse(raw.trim()))
  } catch {
    return undefined
  }
}

function inferChannelFromCli(
  commandLine: string,
  inputObj: Record<string, unknown> | undefined,
  outputObj: Record<string, unknown> | undefined,
): ToolPresentationChannel | undefined {
  const outSource = asRecord(outputObj?.source) ?? asRecord(outputObj?.channel)
  const inTarget = asRecord(inputObj?.target)
  const flagAdapter = extractShellFlagValue(commandLine, '--adapter')
    ?? extractShellFlagValue(commandLine, '--binding')
  const rawAdapter = nonEmptyString(outSource?.adapterId, 80)
    ?? nonEmptyString(outputObj?.adapterId, 80)
    ?? nonEmptyString(inTarget?.adapterId, 80)
    ?? nonEmptyString(inputObj?.adapterId, 80)
    ?? nonEmptyString(flagAdapter, 80)
  const rawPlatform = nonEmptyString(outSource?.platform, 80)
    ?? nonEmptyString(outputObj?.platform, 80)
    ?? nonEmptyString(inputObj?.platform, 80)

  const lower = (rawAdapter ?? rawPlatform ?? '').toLowerCase()
  if (lower.includes('feishu')) {
    return { adapterId: 'feishu', platform: rawPlatform ?? '飞书' }
  }
  if (lower.includes('lark')) {
    return { adapterId: 'lark', platform: rawPlatform ?? 'Lark' }
  }
  if (rawAdapter || rawPlatform) {
    return {
      adapterId: rawAdapter ?? rawPlatform!.toLowerCase(),
      ...(rawPlatform ? { platform: rawPlatform } : {}),
    }
  }
  // Check if any conversation/message ID hints Feishu/Lark (`oc_`, `om_`, `ou_`).
  const targetId = nonEmptyString(inTarget?.conversationId, 160)
    ?? nonEmptyString(inTarget?.id, 160)
    ?? nonEmptyString(inputObj?.conversationId, 160)
    ?? nonEmptyString(outputObj?.externalMessageId, 160)
    ?? nonEmptyString(outputObj?.conversationId, 160)
  if (targetId && /^(?:oc|om|ou)_/u.test(targetId)) {
    return { adapterId: 'feishu', platform: '飞书' }
  }
  return undefined
}

function resolveChannelCliStatus(
  state: ResolvedActivityDisplayState | undefined,
  exitCode: number | undefined,
  outputObj: Record<string, unknown> | undefined,
): ToolPresentationStatus {
  if (state === 'in-progress') return 'sending'
  if (state === 'declined') return 'declined'
  if (state === 'failed' || (exitCode !== undefined && exitCode !== 0)) return 'failed'
  if (outputObj) {
    if (outputObj.ok === false || outputObj.error || outputObj.status === 'failed' || outputObj.status === 'rejected') {
      return 'failed'
    }
    const deliveryState = typeof outputObj.deliveryState === 'string'
      ? outputObj.deliveryState.toLowerCase()
      : typeof outputObj.status === 'string'
      ? outputObj.status.toLowerCase()
      : undefined
    if (deliveryState === 'queued') return 'queued'
    if (deliveryState === 'pending') return 'pending'
    if (deliveryState === 'delivered') return 'delivered'
    if (deliveryState === 'sent' || deliveryState === 'ok' || outputObj.ok === true) return 'sent'
  }
  return state === 'completed' ? 'sent' : 'pending'
}

function extractOutwardTextFromInput(
  inputObj: Record<string, unknown> | undefined,
  outputObj: Record<string, unknown> | undefined,
): string | undefined {
  const fromInput = preserveBodyString(inputObj?.text)
    ?? preserveBodyString(inputObj?.body)
    ?? preserveBodyString(inputObj?.message)
    ?? preserveBodyString(inputObj?.question)
    ?? preserveBodyString(inputObj?.prompt)
    ?? preserveBodyString(inputObj?.markdown)
    ?? preserveBodyString(asRecord(inputObj?.content)?.text)
  if (fromInput) return fromInput
  return preserveBodyString(outputObj?.text) ?? preserveBodyString(outputObj?.body)
}

function extractTargetFromCli(
  inputObj: Record<string, unknown> | undefined,
  outputObj: Record<string, unknown> | undefined,
): ToolPresentationTarget | undefined {
  const outTarget = normalizeTarget(outputObj?.target)
  if (outTarget) return outTarget
  const inTarget = normalizeTarget(inputObj?.target)
  if (inTarget) return inTarget

  if (Array.isArray(inputObj?.targets) && inputObj.targets.length > 0) {
    const normalizedTargets = inputObj.targets
      .map(entry => {
        if (typeof entry === 'string') return { label: entry }
        const rec = asRecord(entry)
        return rec ? normalizeTargetItem(rec) : undefined
      })
      .filter((item): item is ToolPresentationTargetItem => Boolean(item))
    if (normalizedTargets.length > 0) {
      return { count: normalizedTargets.length, targets: normalizedTargets }
    }
  }

  const label = nonEmptyString(inputObj?.recipientName, 160)
    ?? nonEmptyString(inputObj?.conversationName, 160)
    ?? nonEmptyString(outputObj?.conversationName, 160)
  const conversationId = nonEmptyString(inputObj?.conversationId, 160)
    ?? nonEmptyString(outputObj?.conversationId, 160)
  const replyMode = nonEmptyString(inputObj?.replyMode, 40)
    ?? nonEmptyString(outputObj?.replyMode, 40)
  if (label || conversationId || replyMode) {
    return {
      ...(label ? { label } : {}),
      ...(conversationId ? { conversationId } : {}),
      ...(replyMode ? { replyMode } : {}),
    }
  }
  return undefined
}

/**
 * Built-in low-priority recognizer for CordisX Channel CLI calls
 * (`cli.js channel send|send-many|ask|reaction` / `cordisx channel ...`).
 * Handles BOTH live `in-progress` rendering (from `--input` JSON) AND finished receipts
 * when `$cordisx` is not present (e.g. older Host versions or while still executing).
 */
export function recognizeBuiltInChannelCliPresentation(input: {
  readonly commandLine?: string
  readonly argsText?: string
  readonly parsedOutputJson?: unknown
  readonly state: ResolvedActivityDisplayState | undefined
  readonly exitCode?: number
}): ToolPresentationV1 | undefined {
  const commandSource = input.commandLine ?? input.argsText
  if (!commandSource) return undefined
  const actionMatch = CHANNEL_CLI_ACTION_RE.exec(commandSource)
  if (!actionMatch?.[1]) return undefined

  const action = actionMatch[1].toLowerCase() as 'send' | 'send-many' | 'ask' | 'reaction'
  const rawInputFlag = extractShellFlagValue(commandSource, '--input')
  const inputObj = parseJsonObjectSafe(rawInputFlag)
  const outputObj = asRecord(input.parsedOutputJson)
  const channel = inferChannelFromCli(commandSource, inputObj, outputObj)
  const status = resolveChannelCliStatus(input.state, input.exitCode, outputObj)

  const safeMeta = sanitizeMetaRecord({
    operationId: outputObj?.operationId ?? inputObj?.operationId,
    externalMessageId: outputObj?.externalMessageId ?? outputObj?.messageId,
    externalMessageIds: outputObj?.externalMessageIds,
    deliveryState: outputObj?.deliveryState,
    contentType: inputObj?.contentType ?? outputObj?.contentType,
    presentation: inputObj?.presentation ?? outputObj?.presentation,
    code: outputObj?.code,
  })

  if (action === 'reaction') {
    const emoji = nonEmptyString(inputObj?.emojiType ?? inputObj?.emoji ?? outputObj?.emojiType, 60)
    const reactAction = nonEmptyString(inputObj?.action ?? outputObj?.action, 20) ?? 'add'
    const summary = emoji
      ? `${reactAction === 'remove' ? '-' : '+'} ${emoji}`
      : undefined
    return {
      contract: TOOL_PRESENTATION_CONTRACT_V1,
      placement: 'step-summary',
      type: 'channel.reaction',
      ...(channel ? { channel } : {}),
      ...(summary ? { summary } : {}),
      status,
      ...(safeMeta ? { meta: safeMeta } : {}),
    }
  }

  const body = extractOutwardTextFromInput(inputObj, outputObj)
  const target = extractTargetFromCli(inputObj, outputObj)
  const options = action === 'ask' ? normalizeOptions(inputObj?.options ?? outputObj?.options) : undefined
  const type = action === 'send-many'
    ? 'channel.send-many'
    : action === 'ask'
    ? 'channel.ask'
    : 'channel.send'

  return {
    contract: TOOL_PRESENTATION_CONTRACT_V1,
    placement: 'promoted-message',
    type,
    ...(channel ? { channel } : {}),
    ...(target !== undefined ? { target } : {}),
    ...(body ? { body } : {}),
    ...(options ? { options } : {}),
    status,
    ...(safeMeta ? { meta: safeMeta } : {}),
  }
}
