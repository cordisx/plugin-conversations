import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import type { Copy } from './locales.js'
import { active, type Ref, same } from './session.js'

export const EXECUTION_POLICY_RECOVERY_MARKER = 'resume-to-observe-v1' as const

export type ExecutionPolicyRecoveryState = 'idle' | 'pending' | 'unconfirmed' | 'rejected' | 'unavailable' | 'failed'

export type ExecutionPolicyRecoveryOutcome =
  | { readonly status: 'observed'; readonly chat: CordisXSessionProjection }
  | { readonly status: 'stale' }
  | { readonly status: 'rejected'; readonly code: string }
  | { readonly status: 'unavailable'; readonly code: string }
  | { readonly status: 'unconfirmed'; readonly code: string }
  | { readonly status: 'failed'; readonly code?: string }

const VALID_SCOPES = new Set<string>(['read-only', 'workspace-write', 'full-access', 'custom'])
const VALID_APPROVALS = new Set<string>(['untrusted', 'on-request', 'on-failure', 'never', 'custom'])
const VALID_REVIEWERS = new Set<string>(['user', 'auto-review', 'guardian'])
const VALID_PROFILE_KINDS = new Set<string>(['built-in', 'custom'])
const UUID_NONCE_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u

const REJECTED_CODES = new Set<string>(['permission-denied', 'permission-scope-denied', 'permission-undeclared'])
const UNAVAILABLE_CODES = new Set<string>([
  'adapter-unavailable',
  'adapter-read-only',
  'task-not-found',
  'invalid-request',
  'invalid-provider',
  'invalid-model',
])
const UNCONFIRMED_CODES = new Set<string>([
  'timeout',
  'interrupted',
  'adapter-failure',
  'current-connection-client-unavailable',
  'wrong.ref',
  'policy.unobserved',
])

export function readExecutionPolicyRecoveryMarker(
  chat: unknown,
): typeof EXECUTION_POLICY_RECOVERY_MARKER | undefined {
  if (!chat || typeof chat !== 'object') return undefined
  const raw = Reflect.get(chat, 'executionPolicyRecovery')
  return raw === EXECUTION_POLICY_RECOVERY_MARKER ? EXECUTION_POLICY_RECOVERY_MARKER : undefined
}

export function readSessionConnectionState(chat: unknown): string | undefined {
  if (!chat || typeof chat !== 'object') return undefined
  const raw = Reflect.get(chat, 'connectionState')
  return typeof raw === 'string' ? raw : undefined
}

/** True ONLY when the projection carries a strictly valid Host-observed `PlatformExecutionPolicyV1`. */
export function hasUsableNativeExecutionPolicy(chat: unknown): boolean {
  if (!chat || typeof chat !== 'object') return false
  const raw = Reflect.get(chat, 'executionPolicy')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const record = raw as Record<string, unknown>
  if (
    record.contract !== 'cordisx.platform-execution-policy/v1'
    || record.schemaVersion !== 1
    || record.access !== 'observed'
  ) return false
  if (typeof record.scope !== 'string' || !VALID_SCOPES.has(record.scope)) return false
  if (typeof record.approval !== 'string' || !VALID_APPROVALS.has(record.approval)) return false
  if (record.reviewer !== undefined && (typeof record.reviewer !== 'string' || !VALID_REVIEWERS.has(record.reviewer))) {
    return false
  }
  if (record.networkAccess !== undefined && typeof record.networkAccess !== 'boolean') return false
  if (record.namedProfile !== undefined && record.namedProfile !== true) return false
  if (
    record.profileKind !== undefined
    && (typeof record.profileKind !== 'string' || !VALID_PROFILE_KINDS.has(record.profileKind))
  ) {
    return false
  }
  if (record.review !== undefined) {
    if (!record.review || typeof record.review !== 'object' || Array.isArray(record.review)) return false
    const observationId = Reflect.get(record.review, 'observationId')
    if (typeof observationId !== 'string' || !UUID_NONCE_RE.test(observationId)) return false
  }
  return true
}

/**
 * Exact intersection required to offer observation-only session resume inside the permission popover:
 * - Active session with `connectionState === 'resume-required'`
 * - Host-published exact marker `executionPolicyRecovery === 'resume-to-observe-v1'`
 * - No directly usable native `executionPolicy` observation yet
 * - No active/unknown turn, no outstanding send/model/continuation/queue, not creation-unverified
 * - `tasks.control` and `tasks.content.read` capabilities available on a `read-write` Host
 */
export function canRecoverExecutionPolicyObservation(input: {
  readonly chat: CordisXSessionProjection | undefined
  readonly supportedCapabilities: readonly string[]
  readonly platformMode?: 'unavailable' | 'read-only' | 'read-write'
  readonly hasActiveTurn?: boolean
  readonly hasUnknownTurn?: boolean
  readonly hasOutstandingOperation?: boolean
  readonly creationUnverified?: boolean
}): boolean {
  const {
    chat,
    supportedCapabilities,
    platformMode,
    hasActiveTurn = false,
    hasUnknownTurn = false,
    hasOutstandingOperation = false,
    creationUnverified = false,
  } = input
  if (!chat) return false
  if (platformMode !== 'read-write') return false
  if (chat.state !== 'active') return false
  if (readSessionConnectionState(chat) !== 'resume-required') return false
  if (readExecutionPolicyRecoveryMarker(chat) !== EXECUTION_POLICY_RECOVERY_MARKER) return false
  if (hasUsableNativeExecutionPolicy(chat)) return false
  if (!supportedCapabilities.includes('tasks.control')) return false
  if (!supportedCapabilities.includes('tasks.content.read')) return false
  if (hasActiveTurn || active(chat) !== undefined) return false
  if (hasUnknownTurn || chat.turns.some(turn => turn.state === 'unknown')) return false
  if (hasOutstandingOperation || creationUnverified) return false
  return true
}

function classifyRecoveryCode(
  code: string | undefined,
  phase: 'pre-dispatch' | 'post-dispatch',
): Exclude<ExecutionPolicyRecoveryOutcome, { readonly status: 'observed' | 'stale' }> {
  if (code && REJECTED_CODES.has(code)) return { status: 'rejected', code }
  if (code && UNAVAILABLE_CODES.has(code)) return { status: 'unavailable', code }
  if (code && UNCONFIRMED_CODES.has(code)) return { status: 'unconfirmed', code }
  if (phase === 'post-dispatch') return { status: 'unconfirmed', code: code ?? 'unknown' }
  return { status: 'failed', ...(code ? { code } : {}) }
}

function errorCode(err: unknown): string | undefined {
  return err instanceof Error && err.message.trim().length > 0 ? err.message.trim() : undefined
}

/**
 * Execute the observation-only recovery workflow on explicit user click:
 * 1. Re-read and verify exact `{ providerId, remoteSessionId }`, marker, and idle state.
 * 2. Dispatch public `platform.tasks.control({ action: 'continue', session: exactRef })`.
 * 3. Verify `action === 'continue'` and complete session identity.
 * 4. Re-read via `read()` and accept recovery ONLY when a fresh observed `executionPolicy` is returned.
 * Never sends messages, never modifies permissions/model, never auto-retries uncertain outcomes.
 */
export async function recoverExecutionPolicyObservation(input: {
  readonly platform: Pick<CordisXPlatform, 'status' | 'tasks'>
  readonly session: Ref
  readonly read: () => Promise<CordisXSessionProjection>
  readonly isCurrent: () => boolean
  readonly hasOutstanding?: () => boolean
  readonly creationUnverified?: () => boolean
}): Promise<ExecutionPolicyRecoveryOutcome> {
  const { platform, session, read, isCurrent, hasOutstanding, creationUnverified } = input
  const exactRef: Ref = { providerId: session.providerId, remoteSessionId: session.remoteSessionId }
  if (!isCurrent()) return { status: 'stale' }

  let before: CordisXSessionProjection
  try {
    before = await read()
  } catch (err) {
    if (!isCurrent()) return { status: 'stale' }
    return classifyRecoveryCode(errorCode(err), 'pre-dispatch')
  }
  if (!isCurrent()) return { status: 'stale' }
  if (!same(exactRef, before.ref)) return { status: 'unconfirmed', code: 'wrong.ref' }

  if (hasUsableNativeExecutionPolicy(before)) {
    return { status: 'observed', chat: before }
  }

  const liveStatus = platform.status()
  if (
    !canRecoverExecutionPolicyObservation({
      chat: before,
      supportedCapabilities: liveStatus.supportedCapabilities,
      platformMode: liveStatus.mode,
      hasOutstandingOperation: hasOutstanding?.() ?? false,
      creationUnverified: creationUnverified?.() ?? false,
    })
  ) {
    return { status: 'unavailable', code: 'recovery.ineligible' }
  }

  let control: Awaited<ReturnType<CordisXPlatform['tasks']['control']>>
  try {
    control = await platform.tasks.control({ action: 'continue', session: exactRef })
  } catch (err) {
    if (!isCurrent()) return { status: 'stale' }
    return classifyRecoveryCode(errorCode(err), 'post-dispatch')
  }
  if (!isCurrent()) return { status: 'stale' }
  if (!control.ok) {
    return classifyRecoveryCode(control.error.code, 'post-dispatch')
  }
  if (control.value.action !== 'continue' || !same(control.value.session.ref, exactRef)) {
    return { status: 'unconfirmed', code: 'wrong.ref' }
  }

  let after: CordisXSessionProjection
  try {
    after = await read()
  } catch (err) {
    if (!isCurrent()) return { status: 'stale' }
    return classifyRecoveryCode(errorCode(err), 'post-dispatch')
  }
  if (!isCurrent()) return { status: 'stale' }
  if (!same(exactRef, after.ref)) return { status: 'unconfirmed', code: 'wrong.ref' }
  if (!hasUsableNativeExecutionPolicy(after)) {
    return { status: 'unconfirmed', code: 'policy.unobserved' }
  }
  return { status: 'observed', chat: after }
}

export function formatExecutionPolicyRecoveryMessage(
  outcome: Exclude<ExecutionPolicyRecoveryOutcome, { readonly status: 'observed' | 'stale' }>,
  t: Copy,
): string {
  if (outcome.status === 'rejected') return t('permission.recovery.rejected')
  if (outcome.status === 'unavailable') {
    return outcome.code === 'recovery.ineligible'
      ? t('permission.recovery.ineligible')
      : t('permission.recovery.unavailable')
  }
  if (outcome.status === 'unconfirmed') {
    return outcome.code === 'policy.unobserved'
      ? t('permission.recovery.unconfirmed')
      : t('permission.recovery.uncertain')
  }
  return t('permission.recovery.failed')
}
