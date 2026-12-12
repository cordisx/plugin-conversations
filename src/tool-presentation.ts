import type { CordisXTaskContentItem } from 'cordisx/contracts'
import type { ParsedToolActivityDisplay } from './tool-activity-format.js'

export {
  extractShellFlagValue,
  flattenChannelContent,
  recognizeBuiltInChannelCliPresentation,
} from './tool-presentation-channel-cli.js'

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
  | 'partial'
  | 'completed'
  | 'failed'
  | 'declined'

export type ToolPresentationChannel = {
  readonly adapterId: string
  readonly platform?: string
  readonly accountId?: string
  readonly accountLabel?: string
  readonly conversationId?: string
  readonly conversationName?: string
}

export type ToolPresentationTargetItem = {
  readonly id?: string
  readonly label?: string
  readonly name?: string
  readonly kind?: 'direct' | 'group' | 'thread' | string
  readonly replyMode?: 'conversation' | 'reply' | 'thread' | string
}

export type ToolPresentationTargetObject = ToolPresentationTargetItem & {
  readonly conversationId?: string
  readonly replyTo?: string
  readonly threadId?: string
  readonly count?: number
  readonly targets?: readonly ToolPresentationTargetItem[]
}

export type ToolPresentationTarget = string | ToolPresentationTargetObject

export type ToolPresentationOption = {
  readonly label: string
  readonly value?: string
}

export type ToolPresentationBatchSummary = {
  readonly totalCount: number
  readonly sentCount: number
  readonly queuedCount?: number
  readonly pendingCount?: number
  readonly failedCount: number
}

export type ToolPresentationBatchItem = {
  readonly target?: ToolPresentationTargetObject
  readonly channel?: ToolPresentationChannel
  readonly title?: string
  readonly body?: string
  readonly status?: ToolPresentationStatus
  readonly externalMessageId?: string
  readonly code?: string
  readonly error?: string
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
  readonly sentAt?: string
  readonly batch?: ToolPresentationBatchSummary
  readonly items?: readonly ToolPresentationBatchItem[]
  readonly status?: ToolPresentationStatus
  readonly statusLabel?: string
  readonly meta?: Readonly<Record<string, unknown>>
}

export type SessionChannelConversationHint = {
  readonly adapterId: string
  readonly platform?: string
  readonly accountId?: string
  readonly accountLabel?: string
  readonly conversationId?: string
  readonly conversationName?: string
  readonly conversationKind?: 'direct' | 'group' | 'thread' | string
  readonly senderName?: string
}

export type SessionChannelFallbackContext = {
  readonly byConversationId: ReadonlyMap<string, SessionChannelConversationHint>
  readonly byAccountId: ReadonlyMap<string, SessionChannelConversationHint>
  readonly defaultChannel?: SessionChannelConversationHint
}

const VALID_PLACEMENTS = new Set<string>(['promoted-message', 'inline-card', 'step-summary'])
const VALID_STATUSES = new Set<string>([
  'sending',
  'running',
  'pending',
  'queued',
  'sent',
  'delivered',
  'partial',
  'completed',
  'failed',
  'declined',
])
const VALID_NOTICE_TONES = new Set<string>(['neutral', 'info', 'success', 'warning', 'error'])
const SENSITIVE_META_KEY_RE =
  /(?:^|[_-])(?:context|contexttoken|progresstoken|token|secret|password|passwd|cookie|authorization|apikey|cordisxhome|credential|privatekey|accesstoken|refreshtoken)(?:$|[_-])/iu
const SENTINEL_LINE_RE = /^CORDISX_TOOL_PRESENTATION_V1\s+(\{[\s\S]*\})$/u

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

export function nonEmptyString(value: unknown, maxLen = 4000): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed
}

export function preserveBodyString(value: unknown, maxLen = 24_000): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmedEnd = value.trimEnd()
  if (!trimmedEnd.trim()) return undefined
  return trimmedEnd.length > maxLen ? `${trimmedEnd.slice(0, maxLen - 1)}…` : trimmedEnd
}

export function normalizeTimestampIso(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value
    const d = new Date(ms)
    return Number.isFinite(d.getTime()) ? d.toISOString() : undefined
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    const ms = Date.parse(trimmed)
    return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined
  }
  return undefined
}

export function extractTimestampIsoFromReceipt(outputObj: Record<string, unknown> | undefined): string | undefined {
  if (!outputObj) return undefined
  const receipt = asRecord(outputObj.receipt)
  return normalizeTimestampIso(receipt?.updatedAt)
    ?? normalizeTimestampIso(receipt?.sentAt)
    ?? normalizeTimestampIso(receipt?.createdAt)
    ?? normalizeTimestampIso(outputObj.updatedAt)
    ?? normalizeTimestampIso(outputObj.sentAt)
    ?? normalizeTimestampIso(outputObj.createdAt)
    ?? normalizeTimestampIso(outputObj.timestamp)
}

export function sanitizeMetaRecord(raw: unknown): Readonly<Record<string, unknown>> | undefined {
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
  const accountLabel = nonEmptyString(rec.accountLabel, 120) ?? nonEmptyString(rec.accountName, 120)
  const conversationId = nonEmptyString(rec.conversationId, 160)
  const conversationName = nonEmptyString(rec.conversationName, 160)
  return {
    adapterId: adapterId ?? platform!.toLowerCase(),
    ...(platform ? { platform } : {}),
    ...(accountId ? { accountId } : {}),
    ...(accountLabel ? { accountLabel } : {}),
    ...(conversationId ? { conversationId } : {}),
    ...(conversationName ? { conversationName } : {}),
  }
}

export function normalizeTargetItem(raw: unknown): ToolPresentationTargetItem | undefined {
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

export function normalizeTarget(raw: unknown): ToolPresentationTarget | undefined {
  if (typeof raw === 'string') return nonEmptyString(raw, 240)
  const rec = asRecord(raw)
  if (!rec) return undefined
  const base = normalizeTargetItem(rec) ?? {}
  const conversationId = nonEmptyString(rec.conversationId, 160)
  const replyTo = nonEmptyString(rec.replyTo, 160)
  const threadId = nonEmptyString(rec.threadId, 160)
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
    || Boolean(threadId)
    || count !== undefined
    || Boolean(targets && targets.length > 0)
  if (!hasAny) return undefined
  return {
    ...base,
    ...(conversationId ? { conversationId } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(threadId ? { threadId } : {}),
    ...(count !== undefined ? { count } : {}),
    ...(targets && targets.length > 0 ? { targets } : {}),
  }
}

export function normalizeOptions(raw: unknown): readonly ToolPresentationOption[] | undefined {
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

function normalizeNonNegInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined
}

function normalizeBatchSummary(raw: unknown): ToolPresentationBatchSummary | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  const totalCount = normalizeNonNegInt(rec.totalCount)
  if (totalCount === undefined) return undefined
  const sentCount = normalizeNonNegInt(rec.sentCount) ?? 0
  const queuedCount = normalizeNonNegInt(rec.queuedCount)
  const pendingCount = normalizeNonNegInt(rec.pendingCount)
  const failedCount = normalizeNonNegInt(rec.failedCount) ?? 0
  return {
    totalCount,
    sentCount,
    ...(queuedCount !== undefined ? { queuedCount } : {}),
    ...(pendingCount !== undefined ? { pendingCount } : {}),
    failedCount,
  }
}

function normalizeBatchItems(raw: unknown): readonly ToolPresentationBatchItem[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ToolPresentationBatchItem[] = []
  for (const entry of raw) {
    const rec = asRecord(entry)
    if (!rec) continue
    const rawTarget = normalizeTarget(rec.target)
    const targetObj: ToolPresentationTargetObject | undefined = typeof rawTarget === 'string'
      ? { label: rawTarget }
      : rawTarget
    const channel = normalizeChannel(rec.channel)
    const title = nonEmptyString(rec.title, 200)
    const body = preserveBodyString(rec.body, 8000) ?? preserveBodyString(rec.text, 8000)
    const status = typeof rec.status === 'string' && VALID_STATUSES.has(rec.status)
      ? (rec.status as ToolPresentationStatus)
      : undefined
    const externalMessageId = nonEmptyString(rec.externalMessageId, 160)
    const code = nonEmptyString(rec.code, 80)
    const error = nonEmptyString(rec.error, 240)
    if (!targetObj && !channel && !title && !body && !status) continue
    out.push({
      ...(targetObj ? { target: targetObj } : {}),
      ...(channel ? { channel } : {}),
      ...(title ? { title } : {}),
      ...(body ? { body } : {}),
      ...(status ? { status } : {}),
      ...(externalMessageId ? { externalMessageId } : {}),
      ...(code ? { code } : {}),
      ...(error ? { error } : {}),
    })
    if (out.length >= 50) break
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
  const sentAt = normalizeTimestampIso(rec.sentAt)
  const batch = normalizeBatchSummary(rec.batch)
  const items = normalizeBatchItems(rec.items)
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
    ...(sentAt ? { sentAt } : {}),
    ...(batch ? { batch } : {}),
    ...(items ? { items } : {}),
    ...(status ? { status } : {}),
    ...(statusLabel ? { statusLabel } : {}),
    ...(meta ? { meta } : {}),
  }
}

function scoreParsedOutputJson(obj: Record<string, unknown>): number {
  if ('$cordisx' in obj) return 100
  if ('receipt' in obj || 'deliveryState' in obj || 'results' in obj || 'externalMessageId' in obj) return 80
  if ('acknowledgment' in obj && !('deliveryState' in obj)) return 10
  return 40
}

/**
 * Parse JSON object/array from tool stdout text when present.
 * Scans past warning/metadata lines and prefers rich `$cordisx` / receipt objects
 * over earlier `input-ack` acknowledgment lines in chained invocations.
 */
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
    } catch { /* Fall through to line-by-line scan. */ }
  }
  const lines = trimmed.split(/\r?\n/u)
  let bestObj: Record<string, unknown> | undefined
  let bestScore = -1
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim() ?? ''
    if (!line || !line.startsWith('{') || !line.endsWith('}')) continue
    try {
      const parsed = JSON.parse(line) as unknown
      const rec = asRecord(parsed)
      if (!rec) continue
      const score = scoreParsedOutputJson(rec)
      if (score > bestScore) {
        bestObj = rec
        bestScore = score
        if (score >= 100) return bestObj
      }
    } catch { /* Ignore non-JSON line. */ }
  }
  return bestObj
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

function isOpaquePlatformId(value: string | undefined): boolean {
  if (!value) return false
  return /^(?:oc|ou|om|on|cli)_[a-z0-9]{8,}$/iu.test(value.trim())
}

function resolveHintTargetLabel(hint: SessionChannelConversationHint): string | undefined {
  if (hint.conversationName && !isOpaquePlatformId(hint.conversationName)) return hint.conversationName
  if (hint.conversationKind === 'direct' && hint.senderName && !isOpaquePlatformId(hint.senderName)) {
    return hint.senderName
  }
  return undefined
}

/**
 * Enrich a Channel tool presentation with missing human-readable display metadata
 * (account label, conversation/recipient label, platform) from the session's inbound
 * Channel envelope context — never overwriting explicit values or guessing across
 * unrelated conversations.
 */
export function enrichChannelPresentationWithSession(
  presentation: ToolPresentationV1,
  sessionChannel: SessionChannelFallbackContext | undefined,
): ToolPresentationV1 {
  if (!sessionChannel || !presentation.type?.startsWith('channel.')) return presentation

  let channel = presentation.channel
  let target = presentation.target
  let items = presentation.items

  const targetObj = typeof target === 'object' ? target : undefined
  const targetConvId = targetObj?.conversationId ?? targetObj?.id ?? channel?.conversationId
  const convHint = targetConvId ? sessionChannel.byConversationId.get(targetConvId) : undefined
  const accountHint = channel?.accountId ? sessionChannel.byAccountId.get(channel.accountId) : undefined
  const fallbackHint = convHint ?? accountHint ?? (!targetConvId ? sessionChannel.defaultChannel : undefined)

  if (!channel && fallbackHint) {
    channel = {
      adapterId: fallbackHint.adapterId,
      ...(fallbackHint.platform ? { platform: fallbackHint.platform } : {}),
      ...(fallbackHint.accountId ? { accountId: fallbackHint.accountId } : {}),
      ...(fallbackHint.accountLabel ? { accountLabel: fallbackHint.accountLabel } : {}),
    }
  } else if (channel && !channel.accountLabel) {
    const label = accountHint?.accountLabel ?? convHint?.accountLabel
      ?? (sessionChannel.defaultChannel?.adapterId === channel.adapterId
          && (!channel.accountId || !sessionChannel.defaultChannel.accountId
            || sessionChannel.defaultChannel.accountId === channel.accountId)
        ? sessionChannel.defaultChannel.accountLabel
        : undefined)
    if (label) {
      channel = { ...channel, accountLabel: label }
    }
  }

  // Enrich single target label only when matching the exact conversationId (or when target is absent completely).
  if (presentation.type !== 'channel.send-many') {
    if (convHint && targetObj) {
      const existingLabel = targetObj.label ?? targetObj.name
      const enrichedLabel = (!existingLabel || isOpaquePlatformId(existingLabel))
        ? resolveHintTargetLabel(convHint)
        : undefined
      const enrichedKind = targetObj.kind ?? convHint.conversationKind
      if (enrichedLabel || (enrichedKind && !targetObj.kind)) {
        target = {
          ...targetObj,
          ...(enrichedLabel ? { label: enrichedLabel } : {}),
          ...(enrichedKind ? { kind: enrichedKind } : {}),
        }
      }
    } else if (!target && sessionChannel.defaultChannel) {
      const def = sessionChannel.defaultChannel
      const label = resolveHintTargetLabel(def)
      if (label || def.conversationId || def.conversationKind) {
        target = {
          ...(def.conversationId ? { id: def.conversationId, conversationId: def.conversationId } : {}),
          ...(label ? { label } : {}),
          ...(def.conversationKind ? { kind: def.conversationKind } : {}),
        }
      }
    }
  } else if (items && items.length > 0) {
    items = items.map(entry => {
      const entryConvId = entry.target?.conversationId ?? entry.target?.id
      const entryHint = entryConvId ? sessionChannel.byConversationId.get(entryConvId) : undefined
      if (!entryHint || !entry.target) return entry
      const existingLabel = entry.target.label ?? entry.target.name
      const enrichedLabel = (!existingLabel || isOpaquePlatformId(existingLabel))
        ? resolveHintTargetLabel(entryHint)
        : undefined
      if (!enrichedLabel && (entry.target.kind || !entryHint.conversationKind)) return entry
      return {
        ...entry,
        target: {
          ...entry.target,
          ...(enrichedLabel ? { label: enrichedLabel } : {}),
          ...(!entry.target.kind && entryHint.conversationKind ? { kind: entryHint.conversationKind } : {}),
        },
      }
    })
  }

  if (channel === presentation.channel && target === presentation.target && items === presentation.items) {
    return presentation
  }
  return {
    ...presentation,
    ...(channel ? { channel } : {}),
    ...(target !== undefined ? { target } : {}),
    ...(items ? { items } : {}),
  }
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
  options?: {
    readonly itemTimestamp?: string
    readonly sessionChannel?: SessionChannelFallbackContext
  },
): ToolPresentationV1 | undefined {
  let resolved: ToolPresentationV1 | undefined
  const outputJson = parsedOutputJson ?? parseToolOutputJson(display.outputText)
  const outputRecord = asRecord(outputJson)

  const direct = Reflect.get(item, 'toolPresentation')
  if (direct !== undefined) {
    resolved = normalizeToolPresentation(direct)
  }

  if (!resolved && outputRecord && '$cordisx' in outputRecord) {
    resolved = normalizeToolPresentation(outputRecord.$cordisx)
  }

  if (!resolved) {
    resolved = parseToolPresentationSentinel(display.outputText)
  }

  if (!resolved) return undefined

  if (!resolved.sentAt) {
    const fallbackSentAt = normalizeTimestampIso(resolved.meta?.sentAt)
      ?? normalizeTimestampIso(resolved.meta?.updatedAt)
      ?? extractTimestampIsoFromReceipt(outputRecord)
      ?? options?.itemTimestamp
    if (fallbackSentAt) {
      resolved = { ...resolved, sentAt: fallbackSentAt }
    }
  }

  return enrichChannelPresentationWithSession(resolved, options?.sessionChannel)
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
