import type { CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { channelTaskStatusTone } from './channel-task.js'
import type { Copy } from './locales.js'
import { formatModelDisplay } from './model-display.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import { questionCatalog } from './questions.js'
import { key } from './session.js'

export type SessionIndicatorTone = 'running' | 'waiting' | 'error' | 'interrupted' | 'idle' | 'archived'

export type SessionStatusSummaryFields = {
  readonly runState?: string
  readonly activeTurn?: boolean
  readonly isRunning?: boolean
  readonly running?: boolean
  readonly pendingApproval?: boolean
  readonly waitingForApproval?: boolean
  readonly hasPendingApproval?: boolean
  readonly lastTurnState?: string
  readonly connectionState?: string
  readonly historySource?: string
}

export type SessionStatusIndicator = {
  readonly tone: SessionIndicatorTone
  readonly label: string
  readonly description: string
  readonly runtimeName?: string
  readonly serviceName?: string
  readonly modelId?: string
  readonly lastActiveLabel?: string
  readonly ariaLabel: string
  readonly titleText: string
}

function readStringField(obj: unknown, keys: readonly string[]): string | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  for (const k of keys) {
    const v = Reflect.get(obj, k)
    if (typeof v === 'string' && v.trim()) return v.trim().toLowerCase()
  }
  return undefined
}

function readBoolField(obj: unknown, keys: readonly string[]): boolean {
  if (!obj || typeof obj !== 'object') return false
  for (const k of keys) {
    if (Reflect.get(obj, k) === true) return true
  }
  return false
}

const EXECUTION_STATUS_FIELD_KEYS = [
  'runState',
  'activeTurn',
  'isRunning',
  'running',
  'pendingApproval',
  'waitingForApproval',
  'hasPendingApproval',
  'lastTurnState',
] as const

const STATUS_FIELD_KEYS = [
  ...EXECUTION_STATUS_FIELD_KEYS,
  'connectionState',
  'historySource',
] as const

export { EXECUTION_STATUS_FIELD_KEYS }

function readRawStringField(obj: unknown, keyName: string): string | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  const v = Reflect.get(obj, keyName)
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

function resolveToneFromProjection(projection: CordisXSessionProjection): SessionIndicatorTone {
  const native = readNativeSessionMetadata(projection)
  if (projection.state === 'archived' || projection.state === 'deleted' || native.archived) {
    return 'archived'
  }

  const pendingApproval = (questionCatalog(projection)?.requests.length ?? 0) > 0
    || readBoolField(projection, ['pendingApproval', 'waitingForApproval', 'hasPendingApproval'])
  const runStatus = readStringField(projection, ['runState', 'turnState', 'activityState', 'status'])
  const lastTurnStatus = readStringField(projection, ['lastTurnState'])
  const effectiveFallbackStatus = projection.turns.length === 0 ? lastTurnStatus : undefined
  const activeStatus = runStatus ?? effectiveFallbackStatus
  if (
    pendingApproval
    || activeStatus === 'waiting-approval'
    || activeStatus === 'awaiting-approval'
    || activeStatus === 'waiting'
    || activeStatus === 'approval'
  ) {
    return 'waiting'
  }

  const activeTurnInProjection = projection.turns.some(turn => turn.state === 'in-progress')
  const hasActiveTurnFlag = readBoolField(projection, ['activeTurn', 'isRunning', 'running'])
  if (
    activeTurnInProjection
    || hasActiveTurnFlag
    || activeStatus === 'running'
    || activeStatus === 'in-progress'
    || activeStatus === 'streaming'
  ) {
    return 'running'
  }

  const lastProjectionTurn = projection.turns.at(-1)?.state
  if (
    lastProjectionTurn === 'failed'
    || activeStatus === 'failed'
    || activeStatus === 'error'
  ) {
    return 'error'
  }
  if (
    lastProjectionTurn === 'interrupted'
    || activeStatus === 'interrupted'
  ) {
    return 'interrupted'
  }

  const connectionState = readStringField(projection, ['connectionState'])
  const historySource = readStringField(projection, ['historySource'])
  if (projection.state === 'unknown' || connectionState === 'resume-required' || historySource === 'raw-transcript') {
    return 'archived'
  }

  return 'idle'
}

/**
 * Resolve honest, visual session-status tone for sidebar row and chat header runtime icons
 * from `CordisXSessionSummary` and optional hydrated projection. When a live `projection` is
 * present, its turn/question state is authoritative so stale list summaries cannot diverge
 * from the open chat header.
 */
export function resolveSessionIndicatorTone(
  session: CordisXSessionSummary,
  projection?: CordisXSessionProjection,
  options?: { readonly archived?: boolean },
): SessionIndicatorTone {
  const native = readNativeSessionMetadata(session)
  if (options?.archived || session.state === 'archived' || session.state === 'deleted' || native.archived) {
    return 'archived'
  }

  if (projection) {
    return resolveToneFromProjection(projection)
  }

  const pendingApproval = readBoolField(session, ['pendingApproval', 'waitingForApproval', 'hasPendingApproval'])
  const rawStatus = readStringField(session, ['runState', 'turnState', 'lastTurnState', 'activityState', 'status'])
  if (
    pendingApproval
    || rawStatus === 'waiting-approval'
    || rawStatus === 'awaiting-approval'
    || rawStatus === 'waiting'
    || rawStatus === 'approval'
  ) {
    return 'waiting'
  }

  const hasActiveTurnFlag = readBoolField(session, ['activeTurn', 'isRunning', 'running'])
  if (
    hasActiveTurnFlag
    || rawStatus === 'running'
    || rawStatus === 'in-progress'
    || rawStatus === 'streaming'
  ) {
    return 'running'
  }

  if (rawStatus === 'failed' || rawStatus === 'error') {
    return 'error'
  }
  if (rawStatus === 'interrupted') {
    return 'interrupted'
  }

  if (native.channelTask?.role === 'task' && native.channelTask.status) {
    return channelTaskStatusTone(native.channelTask.status)
  }

  const connectionState = readStringField(session, ['connectionState'])
  const historySource = readStringField(session, ['historySource'])
  if (session.state === 'unknown' || connectionState === 'resume-required' || historySource === 'raw-transcript') {
    return 'archived'
  }

  return 'idle'
}

/** Whether a hydrated session projection is currently executing or awaiting approval. */
export function isSessionProjectionRunning(projection: CordisXSessionProjection): boolean {
  const tone = resolveToneFromProjection(projection)
  return tone === 'running' || tone === 'waiting'
}

/** Derive normalized summary status fields from a hydrated session projection. */
export function extractSessionStatusFields(
  projection: CordisXSessionProjection,
): SessionStatusSummaryFields {
  const tone = resolveToneFromProjection(projection)
  const isWaiting = tone === 'waiting'
  const isRunning = tone === 'running' || isWaiting
  const runState = tone === 'waiting'
    ? 'awaiting-approval'
    : tone === 'running'
    ? 'running'
    : tone === 'error'
    ? 'error'
    : tone === 'interrupted'
    ? 'interrupted'
    : 'idle'
  const lastTurnState = projection.turns.at(-1)?.state
    ?? (isRunning
      ? 'in-progress'
      : tone === 'error'
      ? 'failed'
      : tone === 'interrupted'
      ? 'interrupted'
      : 'completed')
  const connectionState = readRawStringField(projection, 'connectionState')
  const historySource = readRawStringField(projection, 'historySource')
  return {
    runState,
    activeTurn: isRunning,
    isRunning,
    running: isRunning,
    pendingApproval: isWaiting,
    waitingForApproval: isWaiting,
    hasPendingApproval: isWaiting,
    lastTurnState,
    ...(connectionState !== undefined ? { connectionState } : {}),
    ...(historySource !== undefined ? { historySource } : {}),
  }
}

/** Read any explicit status fields already present on a summary-like session object. */
export function readSessionStatusFields(session: unknown): SessionStatusSummaryFields {
  if (!session || typeof session !== 'object') return {}
  const fields: Record<string, unknown> = {}
  for (const field of STATUS_FIELD_KEYS) {
    const value = Reflect.get(session, field)
    if (value !== undefined) fields[field] = value
  }
  return fields as SessionStatusSummaryFields
}

export function hasExplicitExecutionStatusFields(session: unknown): boolean {
  if (!session || typeof session !== 'object') return false
  return EXECUTION_STATUS_FIELD_KEYS.some(field => Reflect.get(session, field) !== undefined)
}

export function hasExplicitSessionStatusFields(session: unknown): boolean {
  if (!session || typeof session !== 'object') return false
  return STATUS_FIELD_KEYS.some(field => Reflect.get(session, field) !== undefined)
}

export function areSessionStatusFieldsEqual(a: unknown, b: unknown): boolean {
  for (const field of STATUS_FIELD_KEYS) {
    const left = a && typeof a === 'object' ? Reflect.get(a, field) : undefined
    const right = b && typeof b === 'object' ? Reflect.get(b, field) : undefined
    if (left !== right) return false
  }
  return true
}

/** Compact signature covering status & summary metadata so streaming text deltas do not churn the sidebar. */
export function sessionProjectionStatusSignature(projection: CordisXSessionProjection): string {
  const fields = extractSessionStatusFields(projection)
  return JSON.stringify([
    key(projection.ref),
    projection.state,
    projection.title ?? '',
    projection.model.providerId,
    projection.model.modelId,
    projection.updatedAt ?? '',
    fields.runState ?? '',
    fields.activeTurn === true,
    fields.pendingApproval === true,
    fields.lastTurnState ?? '',
    fields.connectionState ?? '',
    fields.historySource ?? '',
  ])
}

/** Format a compact relative active timestamp from an ISO string (`updatedAt` / `createdAt`). */
export function formatRelativeActiveTime(
  iso: string | undefined,
  t: Copy,
  nowMs: number = Date.now(),
): string | undefined {
  if (!iso) return undefined
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return undefined
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000))
  if (diffSec < 60) return t('status.time.just.now')
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return `${mins} ${t('status.time.minutes.ago')}`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} ${t('status.time.hours.ago')}`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} ${t('status.time.days.ago')}`
  return iso.slice(0, 10)
}

/** Build full status metadata & accessible tooltip copy for a sidebar or chat-header session icon. */
export function buildSessionStatusIndicator(input: {
  readonly session: CordisXSessionSummary
  readonly projection?: CordisXSessionProjection
  readonly archived?: boolean
  readonly runtimeName?: string
  readonly t: Copy
  readonly nowMs?: number
}): SessionStatusIndicator {
  const { session, projection, archived, runtimeName, t, nowMs } = input
  const tone = resolveSessionIndicatorTone(session, projection, { archived })
  const effective = projection ?? session
  const labelKey = `status.${tone}.label` as const
  const descKey = `status.${tone}.desc` as const
  const label = t(labelKey)
  const description = t(descKey)
  const serviceName = effective.ref.providerId || session.ref.providerId || undefined
  const rawModelId = effective.model?.modelId || session.model?.modelId || undefined
  const modelId = rawModelId
    ? formatModelDisplay({ modelId: rawModelId, providerId: serviceName }).disambiguatedLabel
    : undefined
  const lastActiveLabel = formatRelativeActiveTime(
    effective.updatedAt ?? session.updatedAt ?? effective.createdAt ?? session.createdAt,
    t,
    nowMs,
  )

  const summaryParts = [
    runtimeName ? `${t('runtime.short')}: ${runtimeName}` : t('runtime.short'),
    `${label} · ${description}`,
    [runtimeName, serviceName, modelId].filter(Boolean).join(' · '),
    lastActiveLabel ? `${t('status.tooltip.active')}: ${lastActiveLabel}` : undefined,
  ].filter(Boolean)

  return {
    tone,
    label,
    description,
    ...(runtimeName ? { runtimeName } : {}),
    ...(serviceName ? { serviceName } : {}),
    ...(modelId ? { modelId } : {}),
    ...(lastActiveLabel ? { lastActiveLabel } : {}),
    ariaLabel: `${runtimeName ? `${t('runtime.short')}: ${runtimeName} · ` : ''}${label}`,
    titleText: summaryParts.join('\n'),
  }
}
