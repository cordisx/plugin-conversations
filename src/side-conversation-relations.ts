import type { CordisXSessionSummary } from 'cordisx/contracts'
import { effectiveArchivedStatus, summaryFromArchivedRecord } from './archived-sessions.js'
import { getChannelTaskParentKey } from './channel-task.js'
import type { OrganizationState, SessionOrgRecord } from './organization.js'
import { key, normalizeSessionRef, type Ref } from './session.js'

export type SideConversationRelationKind = 'side-branch' | 'attached-tab'

export type SideConversationParentLink = {
  readonly parentKey: string
  readonly linkedAt: string
  readonly relation: SideConversationRelationKind
}

export function isValidSideParentLink(value: unknown): value is SideConversationParentLink {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.parentKey === 'string'
    && record.parentKey.trim().length > 0
    && record.parentKey.length <= 768
    && typeof record.linkedAt === 'string'
    && record.linkedAt.trim().length > 0
    && record.linkedAt.length <= 64
    && (record.relation === 'side-branch' || record.relation === 'attached-tab')
  )
}

export function getParentConversationKey(state: OrganizationState, childKey: string): string | undefined {
  const parentKey = state.sessions[childKey]?.sideParent?.parentKey?.trim()
  return parentKey || undefined
}

function wouldCreateSideCycle(state: OrganizationState, childKey: string, candidateParentKey: string): boolean {
  if (childKey === candidateParentKey) return true
  const visited = new Set<string>([childKey])
  let cursor: string | undefined = candidateParentKey
  while (cursor) {
    if (visited.has(cursor)) return true
    visited.add(cursor)
    cursor = getParentConversationKey(state, cursor)
  }
  return false
}

/**
 * Link a child conversation to its parent conversation in `OrganizationState`.
 * Prevents self-links and cycles; for `attached-tab`, preserves any existing parent link.
 */
export function linkSideConversation(
  state: OrganizationState,
  childRef: Ref,
  parentKeyRaw: string,
  relation: SideConversationRelationKind = 'side-branch',
  nowIso: string = new Date().toISOString(),
): OrganizationState {
  const normalizedRef = normalizeSessionRef(childRef)
  const childKey = key(normalizedRef)
  const parentKey = parentKeyRaw.trim()
  if (!parentKey || wouldCreateSideCycle(state, childKey, parentKey)) return state
  const existing = state.sessions[childKey]
  if (relation === 'attached-tab' && existing?.sideParent) {
    return state
  }
  if (
    existing?.sideParent?.parentKey === parentKey
    && existing.sideParent.relation === relation
  ) {
    return state
  }
  const nextEntry: SessionOrgRecord = {
    ...(existing ?? { ref: normalizedRef }),
    ref: normalizedRef,
    sideParent: {
      parentKey,
      linkedAt: nowIso,
      relation,
    },
  }
  return {
    ...state,
    sessions: {
      ...state.sessions,
      [childKey]: nextEntry,
    },
  }
}

export function unlinkSideConversation(state: OrganizationState, childKey: string): OrganizationState {
  const existing = state.sessions[childKey]
  if (!existing?.sideParent) return state
  const { sideParent: _removed, ...rest } = existing
  return {
    ...state,
    sessions: {
      ...state.sessions,
      [childKey]: rest,
    },
  }
}

/**
 * Return all descendant conversation keys transitively linked under `parentKey`,
 * in breadth-first order and strictly cycle-safe.
 */
export function getLinkedSideConversationKeys(state: OrganizationState, parentKey: string): readonly string[] {
  const rootKey = parentKey.trim()
  if (!rootKey) return []
  const childrenByParent = new Map<string, string[]>()
  for (const [childKey, entry] of Object.entries(state.sessions)) {
    const pKey = entry.sideParent?.parentKey?.trim()
    if (!pKey || pKey === childKey) continue
    const list = childrenByParent.get(pKey)
    if (list) list.push(childKey)
    else childrenByParent.set(pKey, [childKey])
  }

  const visited = new Set<string>([rootKey])
  const queue: string[] = [rootKey]
  const result: string[] = []
  while (queue.length > 0) {
    const current = queue.shift()!
    const kids = childrenByParent.get(current)
    if (!kids) continue
    for (const childKey of kids) {
      if (visited.has(childKey)) continue
      visited.add(childKey)
      result.push(childKey)
      queue.push(childKey)
    }
  }
  return result
}

/**
 * Resolve linked side-conversation and channelTask child summaries eligible for unified archive
 * or unified restore alongside a parent conversation.
 */
export function resolveLinkedSideSessionsForAction(input: {
  readonly org: OrganizationState
  readonly parentKey: string
  readonly action: 'archive' | 'restore'
  readonly activeSessions: readonly CordisXSessionSummary[]
  readonly archivedCatalogSessions?: readonly CordisXSessionSummary[]
}): readonly CordisXSessionSummary[] {
  const rootKey = input.parentKey.trim()
  if (!rootKey) return []

  const directChannelTaskKeys: string[] = []
  const seenKeySet = new Set<string>([rootKey])
  const addChannelTaskKey = (candidate: unknown, refKey: string) => {
    if (seenKeySet.has(refKey)) return
    if (getChannelTaskParentKey(candidate) === rootKey) {
      seenKeySet.add(refKey)
      directChannelTaskKeys.push(refKey)
    }
  }

  if (input.action === 'archive') {
    for (const session of input.activeSessions) {
      addChannelTaskKey(session, key(session.ref))
    }
  } else {
    for (const rec of Object.values(input.org.archivedSessions)) {
      addChannelTaskKey(rec, key(rec.ref))
    }
    for (const session of input.archivedCatalogSessions ?? []) {
      addChannelTaskKey(session, key(session.ref))
    }
  }

  const orderedLinkedKeys: string[] = []
  const addedLinked = new Set<string>([rootKey])
  const pushLinkedKey = (candidateKey: string) => {
    if (addedLinked.has(candidateKey)) return
    addedLinked.add(candidateKey)
    orderedLinkedKeys.push(candidateKey)
  }

  for (const taskKey of directChannelTaskKeys) {
    pushLinkedKey(taskKey)
    for (const descendant of getLinkedSideConversationKeys(input.org, taskKey)) {
      pushLinkedKey(descendant)
    }
  }
  for (const sideKey of getLinkedSideConversationKeys(input.org, rootKey)) {
    pushLinkedKey(sideKey)
  }

  if (orderedLinkedKeys.length === 0) return []

  if (input.action === 'archive') {
    const activeByKey = new Map(input.activeSessions.map(s => [key(s.ref), s]))
    const result: CordisXSessionSummary[] = []
    for (const childKey of orderedLinkedKeys) {
      const archivedRec = input.org.archivedSessions[childKey]
      if (archivedRec && effectiveArchivedStatus(archivedRec) !== 'restoring') continue
      const matched = activeByKey.get(childKey)
      if (matched && matched.state !== 'archived') {
        result.push(matched)
      }
    }
    return result
  }

  const catalogArchivedByKey = new Map((input.archivedCatalogSessions ?? []).map(s => [key(s.ref), s]))
  const result: CordisXSessionSummary[] = []
  for (const childKey of orderedLinkedKeys) {
    const archivedRec = input.org.archivedSessions[childKey]
    if (archivedRec && effectiveArchivedStatus(archivedRec) !== 'restoring') {
      result.push(summaryFromArchivedRecord(archivedRec))
      continue
    }
    const catalogMatched = catalogArchivedByKey.get(childKey)
    if (catalogMatched) result.push(catalogMatched)
  }
  return result
}
