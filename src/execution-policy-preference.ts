import type {
  ObservedApprovalPolicy,
  ObservedApprovalReviewer,
  ObservedExecutionPolicy,
  ObservedExecutionScope,
} from './execution-permission-menu.js'
import { canonicalRuntimeId } from './runtime-targets.js'

export const EXECUTION_POLICY_LAST_PRESET_KEY = 'cordisx.execution-policy.last-preset.v1'

export type SessionExecutionPresetId = 'read-only' | 'ask' | 'approve-for-me' | 'full-access'

export type RuntimeDefaultExecutionPolicy = {
  readonly scope: ObservedExecutionScope
  readonly approval: ObservedApprovalPolicy
  readonly reviewer?: ObservedApprovalReviewer
  readonly networkAccess?: boolean
  readonly source?: string
}

export type RuntimeDefaultPolicyMap = Readonly<Record<string, RuntimeDefaultExecutionPolicy>>

export const CODEX_EXECUTION_PRESETS: Readonly<Record<SessionExecutionPresetId, RuntimeDefaultExecutionPolicy>> = {
  'read-only': { scope: 'read-only', approval: 'on-request', reviewer: 'user' },
  ask: { scope: 'workspace-write', approval: 'on-request', reviewer: 'user' },
  'approve-for-me': { scope: 'workspace-write', approval: 'on-request', reviewer: 'auto-review' },
  'full-access': { scope: 'full-access', approval: 'never', reviewer: 'user' },
}

export const PLATFORM_DEFAULT_PRESET: SessionExecutionPresetId = 'ask'
export const PLATFORM_DEFAULT_POLICY: RuntimeDefaultExecutionPolicy = CODEX_EXECUTION_PRESETS.ask

const VALID_PRESETS = new Set<string>(['read-only', 'ask', 'approve-for-me', 'full-access'])
const VALID_SCOPES = new Set<string>(['read-only', 'workspace-write', 'full-access', 'custom'])
const VALID_APPROVALS = new Set<string>(['untrusted', 'on-request', 'on-failure', 'never', 'custom'])
const VALID_REVIEWERS = new Set<string>(['user', 'auto-review', 'guardian'])

type StoredPresetPayload = {
  readonly global?: SessionExecutionPresetId
  readonly byRuntime?: Readonly<Record<string, SessionExecutionPresetId>>
}

export function isSessionExecutionPresetId(value: unknown): value is SessionExecutionPresetId {
  return typeof value === 'string' && VALID_PRESETS.has(value)
}

export function parseRuntimeDefaultExecutionPolicy(raw: unknown): RuntimeDefaultExecutionPolicy | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (typeof record.scope !== 'string' || !VALID_SCOPES.has(record.scope)) return undefined
  if (typeof record.approval !== 'string' || !VALID_APPROVALS.has(record.approval)) return undefined
  if (record.reviewer !== undefined && (typeof record.reviewer !== 'string' || !VALID_REVIEWERS.has(record.reviewer))) {
    return undefined
  }
  if (record.networkAccess !== undefined && typeof record.networkAccess !== 'boolean') return undefined
  const source = typeof record.source === 'string' && record.source.trim().length > 0 ? record.source.trim() : undefined
  return {
    scope: record.scope as ObservedExecutionScope,
    approval: record.approval as ObservedApprovalPolicy,
    ...(record.reviewer !== undefined ? { reviewer: record.reviewer as ObservedApprovalReviewer } : {}),
    ...(record.networkAccess !== undefined ? { networkAccess: record.networkAccess } : {}),
    ...(source !== undefined ? { source } : {}),
  }
}

export function readSessionDefaultExecutionPolicy(chat: unknown): RuntimeDefaultExecutionPolicy | undefined {
  if (!chat || typeof chat !== 'object') return undefined
  return parseRuntimeDefaultExecutionPolicy(Reflect.get(chat, 'defaultExecutionPolicy'))
}

export function readCatalogRuntimeDefaultPolicies(catalogValue: unknown): RuntimeDefaultPolicyMap {
  if (!catalogValue || typeof catalogValue !== 'object') return {}
  const raw = Reflect.get(catalogValue, 'runtimeDefaultPolicies')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, RuntimeDefaultExecutionPolicy> = {}
  for (const [runtimeKey, value] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = parseRuntimeDefaultExecutionPolicy(value)
    if (!parsed) continue
    out[runtimeKey] = parsed
    const canonical = canonicalRuntimeId(runtimeKey)
    if (canonical && !(canonical in out)) out[canonical] = parsed
  }
  return out
}

export function lookupRuntimeDefaultPolicy(
  policies: RuntimeDefaultPolicyMap | undefined,
  runtimeId?: string,
): RuntimeDefaultExecutionPolicy | undefined {
  if (!policies || !runtimeId) return undefined
  const direct = policies[runtimeId]
  if (direct) return direct
  const canonical = canonicalRuntimeId(runtimeId)
  return canonical ? policies[canonical] : undefined
}

function getBrowserStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined
  } catch {
    return undefined
  }
}

function readStoredPresetPayload(storage?: Pick<Storage, 'getItem'>): StoredPresetPayload {
  const store = storage ?? getBrowserStorage()
  if (!store) return {}
  try {
    const raw = store.getItem(EXECUTION_POLICY_LAST_PRESET_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const record = parsed as Record<string, unknown>
    const global = isSessionExecutionPresetId(record.global) ? record.global : undefined
    const byRuntime: Record<string, SessionExecutionPresetId> = {}
    if (record.byRuntime && typeof record.byRuntime === 'object' && !Array.isArray(record.byRuntime)) {
      for (const [key, value] of Object.entries(record.byRuntime as Record<string, unknown>)) {
        if (isSessionExecutionPresetId(value)) byRuntime[key] = value
      }
    }
    return {
      ...(global ? { global } : {}),
      ...(Object.keys(byRuntime).length > 0 ? { byRuntime } : {}),
    }
  } catch {
    return {}
  }
}

export function readLastExecutionPreset(
  runtimeId?: string,
  storage?: Pick<Storage, 'getItem'>,
): SessionExecutionPresetId | undefined {
  const payload = readStoredPresetPayload(storage)
  if (runtimeId && payload.byRuntime) {
    const canonical = canonicalRuntimeId(runtimeId)
    if (canonical && payload.byRuntime[canonical]) return payload.byRuntime[canonical]
    if (payload.byRuntime[runtimeId]) return payload.byRuntime[runtimeId]
  }
  return payload.global
}

export function writeLastExecutionPreset(
  preset: SessionExecutionPresetId,
  runtimeId?: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): void {
  const store = storage ?? getBrowserStorage()
  if (!store) return
  try {
    const current = readStoredPresetPayload(store)
    const nextByRuntime: Record<string, SessionExecutionPresetId> = { ...(current.byRuntime ?? {}) }
    const canonical = canonicalRuntimeId(runtimeId)
    if (canonical) nextByRuntime[canonical] = preset
    else if (runtimeId) nextByRuntime[runtimeId] = preset
    const nextPayload: StoredPresetPayload = {
      global: preset,
      ...(Object.keys(nextByRuntime).length > 0 ? { byRuntime: nextByRuntime } : {}),
    }
    store.setItem(EXECUTION_POLICY_LAST_PRESET_KEY, JSON.stringify(nextPayload))
  } catch {
    /* localStorage may be unavailable in restricted contexts. */
  }
}

/** Map a concrete policy onto the unified Codex preset category without conflating approval and full access. */
export function classifyPolicyToCodexCategory(
  policy: RuntimeDefaultExecutionPolicy | ObservedExecutionPolicy,
): SessionExecutionPresetId | 'custom' {
  if ('profileKind' in policy || 'namedProfile' in policy) {
    const isCustomProfile = policy.profileKind === 'custom'
      || (policy.namedProfile === true && policy.profileKind !== 'built-in')
    if (isCustomProfile) return 'custom'
  }
  if (policy.scope === 'custom' || policy.approval === 'custom') return 'custom'
  if (policy.scope === 'full-access') {
    if (policy.approval === 'never' && policy.reviewer !== 'auto-review' && policy.reviewer !== 'guardian') {
      return 'full-access'
    }
    return 'custom'
  }
  if (policy.scope === 'read-only') {
    return policy.approval === 'never' ? 'custom' : 'read-only'
  }
  if (policy.scope === 'workspace-write') {
    if (policy.approval === 'never') return 'custom'
    if (policy.reviewer === 'auto-review' || policy.reviewer === 'guardian') return 'approve-for-me'
    if (policy.approval === 'on-request' || policy.approval === 'untrusted' || policy.approval === 'on-failure') {
      return 'ask'
    }
    return 'custom'
  }
  return 'custom'
}

export type EffectiveExecutionPolicyResolution = {
  readonly source: 'observed' | 'last-selected' | 'runtime-default' | 'platform-default'
  readonly category: SessionExecutionPresetId | 'custom'
  readonly preset?: SessionExecutionPresetId
  readonly policy: RuntimeDefaultExecutionPolicy | ObservedExecutionPolicy
  readonly fullAccess: boolean
}

/**
 * Resolve execution policy in strict 4-tier priority order:
 * 1. Session's observed policy
 * 2. User's last-selected preset (in-memory or persisted in localStorage per-runtime / global)
 * 3. Host/runtime default policy (session defaultExecutionPolicy or catalog runtimeDefaultPolicies)
 * 4. Concrete CordisX platform default (workspace-write + on-request = 'ask')
 */
export function resolveEffectiveExecutionPolicy(input: {
  readonly observedPolicy?: ObservedExecutionPolicy
  readonly selectedPreset?: SessionExecutionPresetId
  readonly runtimeId?: string
  readonly defaultPolicy?: RuntimeDefaultExecutionPolicy
  readonly storage?: Pick<Storage, 'getItem'>
}): EffectiveExecutionPolicyResolution {
  if (input.observedPolicy) {
    const category = classifyPolicyToCodexCategory(input.observedPolicy)
    return {
      source: 'observed',
      category,
      ...(category !== 'custom' ? { preset: category } : {}),
      policy: input.observedPolicy,
      fullAccess: input.observedPolicy.scope === 'full-access',
    }
  }

  const chosenPreset = input.selectedPreset ?? readLastExecutionPreset(input.runtimeId, input.storage)
  if (chosenPreset) {
    const policy = CODEX_EXECUTION_PRESETS[chosenPreset]
    return {
      source: 'last-selected',
      category: chosenPreset,
      preset: chosenPreset,
      policy,
      fullAccess: policy.scope === 'full-access',
    }
  }

  if (input.defaultPolicy) {
    const category = classifyPolicyToCodexCategory(input.defaultPolicy)
    return {
      source: 'runtime-default',
      category,
      ...(category !== 'custom' ? { preset: category } : {}),
      policy: input.defaultPolicy,
      fullAccess: input.defaultPolicy.scope === 'full-access',
    }
  }

  return {
    source: 'platform-default',
    category: PLATFORM_DEFAULT_PRESET,
    preset: PLATFORM_DEFAULT_PRESET,
    policy: PLATFORM_DEFAULT_POLICY,
    fullAccess: false,
  }
}
