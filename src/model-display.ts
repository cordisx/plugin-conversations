import type { CordisXModelDescriptor } from 'cordisx/contracts'

/** Build a stable selection key for a model descriptor. */
export function modelSelectionKey(model: Pick<CordisXModelDescriptor, 'hostId' | 'ref'>) {
  return JSON.stringify([model.hostId, model.ref.providerId, model.ref.modelId])
}

const FM_HASH_SEGMENT_RE = /^fm-[0-9a-f]{8,}$/iu
const FM_RAW_LABEL_RE = /^(?:[^/\s]+::)?fm-[0-9a-f]{8,}\//iu

const KNOWN_SCOPED_CHANNELS = new Set([
  'aiden',
  'ark',
  'bytedance-ark',
  'doubao',
  'llmbox',
  'super-relay',
  'traex',
  'volcano-ark',
])

export type FormattedModelDisplay = {
  /** Clean primary model name shown in option rows, disclosure headers, and triggers. */
  readonly modelName: string
  /** Concise cleaned account or project identifier when present in a scoped model ID. */
  readonly account?: string
  /** Original account segment prior to prefix stripping (used for search matching). */
  readonly rawAccount?: string
  /** Channel / provider-type segment from a scoped model ID (used for search matching). */
  readonly channel?: string
  /** Original raw model ID preserved verbatim for tooltips and search. */
  readonly rawModelId: string
  /** Concise single-line label including account hint when available (`model (account)`). */
  readonly disambiguatedLabel: string
  /** Accessible full identity including model, optional account, providerId, and raw modelId. */
  readonly fullIdentity: string
  /** Deduplicated search terms spanning formatted name, account, raw account, channel, raw label, and raw ID. */
  readonly searchTerms: readonly string[]
}

export type ModelDisplayInput = {
  readonly modelId: string
  readonly label?: string
  readonly providerId?: string
}

export type ModelMatchHint = {
  /** Optional provider/service prefix extracted from `<providerHint>::<rest>` (e.g. `fm-aiden`). */
  readonly providerHint?: string
  /** Channel segment parsed from a scoped model ID (e.g. `aiden`, `bytedance-ark`). */
  readonly channel?: string
  /** Concise cleaned account identifier parsed from a scoped model ID, if present. */
  readonly account?: string
  /** Original account segment parsed from a scoped model ID, if present. */
  readonly rawAccount?: string
  /** Clean model name leaf parsed from raw modelId (ignoring curated display labels). */
  readonly modelLeaf: string
}

type ParsedScopedModel = {
  readonly modelName: string
  readonly account?: string
  readonly rawAccount?: string
  readonly channel?: string
  readonly isScoped: boolean
}

function normalizeProviderBase(providerId?: string): string {
  const normalized = providerId?.trim().toLowerCase() ?? ''
  return normalized.startsWith('fm-') ? normalized.slice(3) : normalized
}

export function matchesChannelProvider(channel: string, providerId?: string): boolean {
  const ch = channel.trim().toLowerCase()
  if (!ch) return false
  const rawProvider = providerId?.trim().toLowerCase() ?? ''
  if (!rawProvider) return false
  const stripped = normalizeProviderBase(rawProvider)
  if (ch === rawProvider || ch === stripped) return true
  if (stripped === 'ark' && (ch === 'bytedance-ark' || ch === 'volcano-ark')) return true
  if (ch === 'ark' && (stripped === 'bytedance-ark' || stripped === 'volcano-ark')) return true
  return false
}

function stripLeadingPrefix(value: string, prefixes: readonly string[]): string {
  const lower = value.toLowerCase()
  for (const prefix of prefixes) {
    if (!prefix) continue
    if (!lower.startsWith(prefix)) continue
    const sep = value[prefix.length]
    if (sep !== '-' && sep !== '_' && sep !== ':') continue
    const rest = value.slice(prefix.length + 1).trim()
    if (rest.length > 0) return rest
  }
  return value
}

/**
 * Clean a scoped account/project identifier by stripping redundant channel/provider prefixes
 * (e.g. `aiden-fengzili-4188` -> `fengzili-4188`, `traex-fengzili-4188` -> `fengzili-4188`)
 * and boilerplate FakeModel markers (`aiden-local-fakemodel-admin` -> `local:admin`).
 */
export function cleanAccountIdentifier(
  rawAccount: string,
  channel?: string,
  providerId?: string,
): string | undefined {
  let acc = rawAccount.trim()
  if (!acc) return undefined

  const channelLower = channel?.trim().toLowerCase() ?? ''
  const providerLower = providerId?.trim().toLowerCase() ?? ''
  const strippedProvider = normalizeProviderBase(providerLower)
  const channelTail = channelLower.includes('-') ? channelLower.split('-').at(-1) ?? '' : ''

  const candidatePrefixes = [
    ...new Set(
      [channelLower, providerLower, strippedProvider, channelTail].filter(Boolean),
    ),
  ].sort((a, b) => b.length - a.length)

  acc = stripLeadingPrefix(acc, candidatePrefixes)

  const localFmMatch = /^local[-_:]fakemodel(?:[-_:](.+))?$/iu.exec(acc)
  if (localFmMatch) {
    const tail = localFmMatch[1]?.trim()
    return tail ? `local:${tail}` : 'local'
  }

  const fmPrefixMatch = /^fakemodel[-_:](.+)$/iu.exec(acc)
  if (fmPrefixMatch?.[1]?.trim()) {
    return fmPrefixMatch[1].trim()
  }

  return acc
}

function stripRedundantModelChannelPrefix(modelTail: string, channel?: string, providerId?: string): string {
  const slashIndex = modelTail.indexOf('/')
  if (slashIndex <= 0) return modelTail
  const head = modelTail.slice(0, slashIndex).trim()
  const rest = modelTail.slice(slashIndex + 1).trim()
  if (!rest) return modelTail
  if (
    (channel && head.toLowerCase() === channel.trim().toLowerCase())
    || matchesChannelProvider(head, providerId)
  ) {
    return rest
  }
  return modelTail
}

function stripServiceDoubleColon(value: string, providerId?: string): string {
  const idx = value.indexOf('::')
  if (idx <= 0) return value
  const prefix = value.slice(0, idx).trim()
  const rest = value.slice(idx + 2).trim()
  if (!rest) return value
  const prefixLower = prefix.toLowerCase()
  if (
    prefixLower.startsWith('fm-')
    || FM_HASH_SEGMENT_RE.test(rest.split('/')[0] ?? '')
    || matchesChannelProvider(prefix, providerId)
    || KNOWN_SCOPED_CHANNELS.has(prefixLower)
  ) {
    return rest
  }
  return value
}

function parseScopedModelId(rawId: string, providerId?: string): ParsedScopedModel {
  const trimmed = rawId.trim()
  if (!trimmed) return { modelName: '', isScoped: false }

  const working = stripServiceDoubleColon(trimmed, providerId)
  const parts = working.split('/')

  // 1. FakeModel hash-scoped ID: `fm-<hex>/<channel>/<account>/<model...>`
  if (parts.length >= 4 && FM_HASH_SEGMENT_RE.test(parts[0] ?? '') && parts[1] && parts[2]) {
    const channel = parts[1].trim()
    const rawAccount = parts[2].trim()
    const tail = parts.slice(3).join('/').trim()
    if (tail) {
      const modelName = stripRedundantModelChannelPrefix(tail, channel, providerId)
      const account = cleanAccountIdentifier(rawAccount, channel, providerId)
      return {
        modelName,
        ...(account ? { account } : {}),
        rawAccount,
        channel,
        isScoped: true,
      }
    }
  }

  // 2. 3-segment hash-scoped ID without account: `fm-<hex>/<channel>/<model>`
  if (parts.length === 3 && FM_HASH_SEGMENT_RE.test(parts[0] ?? '') && parts[1] && parts[2]) {
    const channel = parts[1].trim()
    const tail = parts[2].trim()
    if (tail) {
      return {
        modelName: tail,
        channel,
        isScoped: true,
      }
    }
  }

  // 3. Channel-scoped 3+ segment ID: `<channel>/<account>/<model...>`
  if (parts.length >= 3 && parts[0] && parts[1] && parts[2]) {
    const seg0 = parts[0].trim()
    if (matchesChannelProvider(seg0, providerId) || KNOWN_SCOPED_CHANNELS.has(seg0.toLowerCase())) {
      const rawAccount = parts[1].trim()
      const tail = parts.slice(2).join('/').trim()
      if (tail) {
        const modelName = stripRedundantModelChannelPrefix(tail, seg0, providerId)
        const account = cleanAccountIdentifier(rawAccount, seg0, providerId)
        return {
          modelName,
          ...(account ? { account } : {}),
          rawAccount,
          channel: seg0,
          isScoped: true,
        }
      }
    }
  }

  // 4. 2-segment ID `<provider>/<model>`: strip prefix only when it duplicates the current provider.
  if (parts.length === 2 && parts[0] && parts[1]) {
    const seg0 = parts[0].trim()
    const seg1 = parts[1].trim()
    if (seg1 && matchesChannelProvider(seg0, providerId)) {
      return {
        modelName: seg1,
        channel: seg0,
        isScoped: false,
      }
    }
  }

  return { modelName: working, isScoped: false }
}

const SERVICE_PREFIX_RE = /^[a-z0-9][a-z0-9._-]*$/iu

function extractServiceDoubleColon(value: string): { readonly providerHint?: string; readonly rest: string } {
  const idx = value.indexOf('::')
  if (idx <= 0) return { rest: value }
  const prefix = value.slice(0, idx).trim()
  const rest = value.slice(idx + 2).trim()
  if (!prefix || !rest || !SERVICE_PREFIX_RE.test(prefix)) return { rest: value }
  return { providerHint: prefix, rest }
}

/**
 * Extract clean provider hint, channel, account, and model leaf from a raw model ID
 * for matching migrated/stale session models against the current Host catalog.
 */
export function extractModelMatchHint(input: {
  readonly modelId: string
  readonly providerId?: string
}): ModelMatchHint {
  const trimmed = input.modelId.trim()
  if (!trimmed) return { modelLeaf: '' }
  const { providerHint, rest } = extractServiceDoubleColon(trimmed)
  const parsed = parseScopedModelId(rest, providerHint ?? input.providerId)
  return {
    ...(providerHint ? { providerHint } : {}),
    ...(parsed.channel ? { channel: parsed.channel } : {}),
    ...(parsed.account ? { account: parsed.account } : {}),
    ...(parsed.rawAccount ? { rawAccount: parsed.rawAccount } : {}),
    modelLeaf: parsed.modelName || rest,
  }
}

export function isRawScopedModelLabel(label: string | undefined): boolean {
  const trimmed = label?.trim() ?? ''
  return trimmed.length > 0 && FM_RAW_LABEL_RE.test(trimmed)
}

/**
 * Format a model descriptor or raw model ID into a readable primary model name,
 * optional account/project badge, full tooltip identity, and rich search terms.
 */
export function formatModelDisplay(input: ModelDisplayInput): FormattedModelDisplay {
  const rawModelId = input.modelId.trim()
  const cleanLabel = input.label?.trim() ?? ''
  const providerId = input.providerId?.trim() ?? ''

  const parsedId = parseScopedModelId(rawModelId, providerId)
  const labelIsRawScoped = isRawScopedModelLabel(cleanLabel)
  const parsedLabel = labelIsRawScoped ? parseScopedModelId(cleanLabel, providerId) : undefined

  const hasCuratedLabel = cleanLabel.length > 0
    && cleanLabel !== rawModelId
    && !labelIsRawScoped
    && !(parsedId.isScoped && cleanLabel === stripServiceDoubleColon(rawModelId, providerId))

  const modelName = hasCuratedLabel
    ? cleanLabel
    : (parsedId.modelName || parsedLabel?.modelName || cleanLabel || rawModelId)
  const account = parsedId.account ?? parsedLabel?.account
  const rawAccount = parsedId.rawAccount ?? parsedLabel?.rawAccount
  const channel = parsedId.channel ?? parsedLabel?.channel
  const disambiguatedLabel = account ? `${modelName} (${account})` : modelName

  const scopeSuffix = providerId && rawModelId
    ? ` (${providerId} / ${rawModelId})`
    : rawModelId
    ? ` (${rawModelId})`
    : ''
  const identityHead = account ? `${modelName} · ${account}` : modelName
  const fullIdentity = `${identityHead}${scopeSuffix}`

  const searchTerms = [
    ...new Set(
      [
        modelName,
        account,
        rawAccount,
        channel,
        cleanLabel,
        rawModelId,
        providerId,
      ].filter((value): value is string => typeof value === 'string' && value.length > 0),
    ),
  ]

  return {
    modelName,
    ...(account ? { account } : {}),
    ...(rawAccount ? { rawAccount } : {}),
    ...(channel ? { channel } : {}),
    rawModelId,
    disambiguatedLabel,
    fullIdentity,
    searchTerms,
  }
}

export function formatDescriptorModelDisplay(
  model: Pick<CordisXModelDescriptor, 'ref' | 'label'>,
): FormattedModelDisplay {
  return formatModelDisplay({
    modelId: model.ref.modelId,
    label: model.label,
    providerId: model.ref.providerId,
  })
}

export function buildProviderModelDisplayMap(
  models: readonly Pick<CordisXModelDescriptor, 'hostId' | 'ref' | 'label'>[],
): {
  readonly byKey: ReadonlyMap<string, FormattedModelDisplay>
  readonly ambiguousModelNames: ReadonlySet<string>
} {
  const byKey = new Map<string, FormattedModelDisplay>()
  const accountsByModel = new Map<string, Set<string>>()

  for (const model of models) {
    const formatted = formatDescriptorModelDisplay(model)
    const compositeKey = JSON.stringify([model.hostId ?? '', model.ref.providerId, model.ref.modelId])
    byKey.set(compositeKey, formatted)

    const lowerName = formatted.modelName.toLowerCase()
    const bucket = accountsByModel.get(lowerName) ?? new Set<string>()
    bucket.add(formatted.account ?? '')
    accountsByModel.set(lowerName, bucket)
  }

  const ambiguousModelNames = new Set<string>()
  for (const [lowerName, accounts] of accountsByModel) {
    if (accounts.size > 1) ambiguousModelNames.add(lowerName)
  }

  return { byKey, ambiguousModelNames }
}

/**
 * Format the compact trigger label: clean model name by default, appending `(account)`
 * when multiple distinct accounts offer the same model name in the active provider list.
 */
export function formatModelTriggerLabel(
  display: FormattedModelDisplay,
  ambiguousModelNames?: ReadonlySet<string>,
): string {
  if (display.account && ambiguousModelNames?.has(display.modelName.toLowerCase())) {
    return `${display.modelName} (${display.account})`
  }
  return display.modelName
}
