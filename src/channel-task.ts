import type { CordisXPlatformSessionRef, CordisXSessionSummary } from 'cordisx/contracts'
import type { Copy } from './locales.js'
import type { SessionIndicatorTone } from './session-status.js'
import { key } from './session.js'

export type CordisXChannelTaskStatus =
  | 'creating'
  | 'running'
  | 'awaiting-approval'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface CordisXChannelTaskProjection {
  readonly role: 'coordinator' | 'task'
  readonly taskId?: string
  readonly parentSessionRef?: CordisXPlatformSessionRef
  readonly channelLabel?: string
  readonly triggeredByName?: string
  readonly triggeredByRole?: string
  readonly status?: CordisXChannelTaskStatus
  readonly replyToMessageId?: string
  readonly activeChildCount?: number
}

const VALID_CHANNEL_TASK_STATUSES = new Set<string>([
  'creating',
  'running',
  'awaiting-approval',
  'completed',
  'failed',
  'cancelled',
])

function nonEmptyString(value: unknown, maxLen = 256): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : undefined
}

function parseSessionRef(raw: unknown): CordisXPlatformSessionRef | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  const providerId = nonEmptyString(rec.providerId, 256)
  // Support canonical `remoteSessionId` and defensively tolerate legacy `sessionId` alias.
  const remoteSessionId = nonEmptyString(rec.remoteSessionId, 512) ?? nonEmptyString(rec.sessionId, 512)
  if (!providerId || !remoteSessionId) return undefined
  return { providerId, remoteSessionId }
}

/** Defensively parse optional Host-projected `channelTask` metadata from a session summary or record. */
export function parseChannelTaskProjection(raw: unknown): CordisXChannelTaskProjection | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  const role = rec.role === 'coordinator' || rec.role === 'task' ? rec.role : undefined
  if (!role) return undefined

  const taskId = nonEmptyString(rec.taskId, 256)
  const parentSessionRef = parseSessionRef(rec.parentSessionRef)
  const channelLabel = nonEmptyString(rec.channelLabel, 160)
  const triggeredByName = nonEmptyString(rec.triggeredByName, 128)
  const triggeredByRole = nonEmptyString(rec.triggeredByRole, 64)
  const rawStatus = nonEmptyString(rec.status, 64)
  const status = rawStatus && VALID_CHANNEL_TASK_STATUSES.has(rawStatus)
    ? rawStatus as CordisXChannelTaskStatus
    : undefined
  const replyToMessageId = nonEmptyString(rec.replyToMessageId, 256)
  const activeChildCount = typeof rec.activeChildCount === 'number'
      && Number.isFinite(rec.activeChildCount)
      && rec.activeChildCount >= 0
    ? Math.floor(rec.activeChildCount)
    : undefined

  return {
    role,
    ...(taskId ? { taskId } : {}),
    ...(parentSessionRef ? { parentSessionRef } : {}),
    ...(channelLabel ? { channelLabel } : {}),
    ...(triggeredByName ? { triggeredByName } : {}),
    ...(triggeredByRole ? { triggeredByRole } : {}),
    ...(status ? { status } : {}),
    ...(replyToMessageId ? { replyToMessageId } : {}),
    ...(activeChildCount !== undefined ? { activeChildCount } : {}),
  }
}

export function readChannelTaskProjection(session: unknown): CordisXChannelTaskProjection | undefined {
  if (!session || typeof session !== 'object') return undefined
  return parseChannelTaskProjection(Reflect.get(session, 'channelTask'))
}

export function isChannelCoordinatorSession(session: unknown): boolean {
  return readChannelTaskProjection(session)?.role === 'coordinator'
}

export function isChannelTaskChildSession(session: unknown): boolean {
  return readChannelTaskProjection(session)?.role === 'task'
}

export function getChannelTaskParentKey(session: unknown): string | undefined {
  const proj = readChannelTaskProjection(session)
  if (proj?.role !== 'task' || !proj.parentSessionRef) return undefined
  return key(proj.parentSessionRef)
}

export function isChannelTaskActiveStatus(status: CordisXChannelTaskStatus | undefined): boolean {
  return status === 'creating' || status === 'running' || status === 'awaiting-approval'
}

export function channelTaskStatusTone(status: CordisXChannelTaskStatus | undefined): SessionIndicatorTone {
  switch (status) {
    case 'creating':
    case 'running':
      return 'running'
    case 'awaiting-approval':
      return 'waiting'
    case 'failed':
      return 'error'
    case 'cancelled':
      return 'interrupted'
    case 'completed':
    default:
      return 'idle'
  }
}

export function channelTaskStatusLabel(status: CordisXChannelTaskStatus | undefined, t: Copy): string | undefined {
  if (!status) return undefined
  switch (status) {
    case 'creating':
      return t('channel.task.status.creating')
    case 'running':
      return t('channel.task.status.running')
    case 'awaiting-approval':
      return t('channel.task.status.awaiting-approval')
    case 'completed':
      return t('channel.task.status.completed')
    case 'failed':
      return t('channel.task.status.failed')
    case 'cancelled':
      return t('channel.task.status.cancelled')
  }
}

export function formatChannelTaskRoleLabel(role: string | undefined, t: Copy): string | undefined {
  const clean = role?.trim()
  if (!clean) return undefined
  const lower = clean.toLocaleLowerCase()
  if (lower === 'admin' || lower === 'administrator') return t('channel.task.role.admin')
  if (lower === 'member' || lower === 'user') return t('channel.task.role.member')
  if (lower === 'guest') return t('channel.task.role.guest')
  return clean
}

export function formatChannelTaskSenderChip(
  projection: CordisXChannelTaskProjection | undefined,
  t: Copy,
): string | undefined {
  if (!projection) return undefined
  const name = projection.triggeredByName?.trim()
  const roleLabel = formatChannelTaskRoleLabel(projection.triggeredByRole, t)
  if (name && roleLabel && name.toLocaleLowerCase() !== roleLabel.toLocaleLowerCase()) {
    return `${name} · ${roleLabel}`
  }
  return name || roleLabel || undefined
}

export function countActiveChannelTasks(
  coordinator: CordisXSessionSummary,
  children: readonly CordisXSessionSummary[],
): number {
  const activeFromChildren =
    children.filter(child => isChannelTaskActiveStatus(readChannelTaskProjection(child)?.status)).length
  const reported = readChannelTaskProjection(coordinator)?.activeChildCount ?? 0
  return Math.max(activeFromChildren, reported)
}

export function listLinkedChannelTasksForParent(
  sessions: readonly CordisXSessionSummary[],
  parentKey: string,
): readonly CordisXSessionSummary[] {
  const trimmed = parentKey.trim()
  if (!trimmed) return []
  return sessions.filter(session => {
    const childParentKey = getChannelTaskParentKey(session)
    return childParentKey === trimmed && key(session.ref) !== trimmed
  })
}

export type ChannelTaskHierarchy = {
  readonly topLevelSessions: readonly CordisXSessionSummary[]
  readonly childrenByParentKey: ReadonlyMap<string, readonly CordisXSessionSummary[]>
  readonly parentKeyByChildKey: ReadonlyMap<string, string>
  readonly autoExpandedParentKeys: ReadonlySet<string>
}

/**
 * Partition visible sessions into top-level rows and child Task rows nested under their
 * matching Coordinator session.
 *
 * - Child tasks whose Coordinator is missing or archived remain top-level (orphan fallback).
 * - When `searchTerm` is active, Coordinators are preserved if either the Coordinator itself
 *   or any of its child tasks matches `matchesSession`, and Coordinators with matching child
 *   tasks are marked in `autoExpandedParentKeys`.
 */
export function buildChannelTaskHierarchy(input: {
  readonly sessions: readonly CordisXSessionSummary[]
  readonly searchTerm?: string
  readonly matchesSession?: (session: CordisXSessionSummary) => boolean
}): ChannelTaskHierarchy {
  const { sessions, searchTerm = '', matchesSession } = input
  const trimmedSearch = searchTerm.trim()

  const coordinatorKeys = new Set<string>()
  for (const session of sessions) {
    if (isChannelCoordinatorSession(session)) {
      coordinatorKeys.add(key(session.ref))
    }
  }

  const allChildrenByParent = new Map<string, CordisXSessionSummary[]>()
  const parentKeyByChildKey = new Map<string, string>()
  const rawTopLevel: CordisXSessionSummary[] = []

  for (const session of sessions) {
    const sessionKey = key(session.ref)
    const parentKey = getChannelTaskParentKey(session)
    if (parentKey && parentKey !== sessionKey && coordinatorKeys.has(parentKey)) {
      const list = allChildrenByParent.get(parentKey)
      if (list) list.push(session)
      else allChildrenByParent.set(parentKey, [session])
      parentKeyByChildKey.set(sessionKey, parentKey)
    } else {
      rawTopLevel.push(session)
    }
  }

  if (!trimmedSearch || !matchesSession) {
    return {
      topLevelSessions: rawTopLevel,
      childrenByParentKey: allChildrenByParent,
      parentKeyByChildKey,
      autoExpandedParentKeys: new Set<string>(),
    }
  }

  const filteredTopLevel: CordisXSessionSummary[] = []
  const filteredChildrenByParent = new Map<string, readonly CordisXSessionSummary[]>()
  const autoExpandedParentKeys = new Set<string>()

  for (const session of rawTopLevel) {
    const sessionKey = key(session.ref)
    const directMatch = matchesSession(session)
    const allChildren = allChildrenByParent.get(sessionKey)
    if (!allChildren || allChildren.length === 0) {
      if (directMatch) filteredTopLevel.push(session)
      continue
    }
    const matchingChildren = allChildren.filter(matchesSession)
    if (matchingChildren.length > 0) {
      filteredTopLevel.push(session)
      filteredChildrenByParent.set(sessionKey, matchingChildren)
      autoExpandedParentKeys.add(sessionKey)
    } else if (directMatch) {
      filteredTopLevel.push(session)
      filteredChildrenByParent.set(sessionKey, allChildren)
    }
  }

  return {
    topLevelSessions: filteredTopLevel,
    childrenByParentKey: filteredChildrenByParent,
    parentKeyByChildKey,
    autoExpandedParentKeys,
  }
}
