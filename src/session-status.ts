import type { CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import type { Copy } from './locales.js'
import { formatModelDisplay } from './model-display.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import { questionCatalog } from './questions.js'

export type SessionIndicatorTone = 'running' | 'waiting' | 'error' | 'interrupted' | 'idle' | 'archived'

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

/**
 * Resolve honest, visual session-status tone for sidebar row runtime icons from
 * `CordisXSessionSummary` and optional hydrated projection.
 */
export function resolveSessionIndicatorTone(
  session: CordisXSessionSummary,
  projection?: CordisXSessionProjection,
): SessionIndicatorTone {
  const native = readNativeSessionMetadata(session)
  if (session.state === 'archived' || session.state === 'deleted' || native.archived) {
    return 'archived'
  }

  const pendingApproval = readBoolField(session, ['pendingApproval', 'waitingForApproval', 'hasPendingApproval'])
    || (projection ? (questionCatalog(projection)?.requests.length ?? 0) > 0 : false)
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

  const activeTurnInProjection = projection?.turns.some(turn => turn.state === 'in-progress') ?? false
  const hasActiveTurnFlag = readBoolField(session, ['activeTurn', 'isRunning', 'running'])
  if (
    activeTurnInProjection
    || hasActiveTurnFlag
    || rawStatus === 'running'
    || rawStatus === 'in-progress'
    || rawStatus === 'streaming'
  ) {
    return 'running'
  }

  const lastProjectionTurn = projection?.turns.at(-1)?.state
  if (rawStatus === 'failed' || rawStatus === 'error' || lastProjectionTurn === 'failed') {
    return 'error'
  }
  if (rawStatus === 'interrupted' || lastProjectionTurn === 'interrupted') {
    return 'interrupted'
  }

  const connectionState = readStringField(session, ['connectionState'])
  const historySource = readStringField(session, ['historySource'])
  if (session.state === 'unknown' || connectionState === 'resume-required' || historySource === 'raw-transcript') {
    return 'archived'
  }

  return 'idle'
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

/** Build full status metadata & accessible tooltip copy for a sidebar session row icon. */
export function buildSessionStatusIndicator(input: {
  readonly session: CordisXSessionSummary
  readonly projection?: CordisXSessionProjection
  readonly runtimeName?: string
  readonly t: Copy
  readonly nowMs?: number
}): SessionStatusIndicator {
  const { session, projection, runtimeName, t, nowMs } = input
  const tone = resolveSessionIndicatorTone(session, projection)
  const labelKey = `status.${tone}.label` as const
  const descKey = `status.${tone}.desc` as const
  const label = t(labelKey)
  const description = t(descKey)
  const serviceName = session.ref.providerId || undefined
  const rawModelId = session.model?.modelId || undefined
  const modelId = rawModelId
    ? formatModelDisplay({ modelId: rawModelId, providerId: serviceName }).disambiguatedLabel
    : undefined
  const lastActiveLabel = formatRelativeActiveTime(session.updatedAt ?? session.createdAt, t, nowMs)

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
