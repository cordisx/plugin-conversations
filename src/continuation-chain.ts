import type { CordisXSessionSummary } from 'cordisx/contracts'
import { parseHostContinuationEvents } from './continuation-history.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { OrganizationState, SessionOrgRecord } from './organization.js'
import {
  type ContinuationLinkRecord,
  key,
  normalizeSessionRef,
  type PersistedSessionRef,
  type Ref,
  same,
} from './session.js'

const MAX_CHAIN_HOPS = 32
const MAX_STORED_KNOWN_EDGES = 128

/** Minimal directed linked-continuation edge between two sessions (zero message text or secrets). */
export type LinkedContinuationEdge = {
  readonly operationId?: string
  readonly source: PersistedSessionRef
  readonly destination: PersistedSessionRef
  readonly occurredAt?: string
}

export type LinkedChainIndex = {
  /** Visible sessions after folding linked non-head ancestors into their latest visible head. */
  readonly sessions: readonly CordisXSessionSummary[]
  /** Effective organization state with pin/group/tags/customTitle/order inherited from folded ancestors. */
  readonly org: OrganizationState
  /** Map from any visible session key (ancestor or head) -> its resolved visible chain head ref. */
  readonly headRefBySessionKey: ReadonlyMap<string, PersistedSessionRef>
  /** Map from head session key -> chronological list of folded visible ancestors (oldest -> newest). */
  readonly ancestorsByHeadKey: ReadonlyMap<string, readonly CordisXSessionSummary[]>
  /** Set of visible session keys hidden from the sidebar because they folded into a visible head. */
  readonly foldedKeys: ReadonlySet<string>
  /** Head session keys whose effective pinned state comes from a folded ancestor rather than itself. */
  readonly inheritedPinnedHeadKeys: ReadonlySet<string>
  /** Head session keys whose effective custom groupId comes from a folded ancestor rather than itself. */
  readonly inheritedGroupHeadKeys: ReadonlySet<string>
}

export function extractLinkedEdgesFromContinuationLinks(
  links: readonly ContinuationLinkRecord[] | undefined,
): readonly LinkedContinuationEdge[] {
  if (!links?.length) return []
  const result: LinkedContinuationEdge[] = []
  for (const link of links) {
    if (link.mode !== 'linked') continue
    if (same(link.source.ref, link.destination.ref)) continue
    result.push({
      operationId: link.operationId,
      source: normalizeSessionRef(link.source.ref),
      destination: normalizeSessionRef(link.destination.ref),
      ...(link.occurredAt ? { occurredAt: link.occurredAt } : {}),
    })
  }
  return result
}

export function extractLinkedEdgesFromSession(
  session: Pick<CordisXSessionSummary, 'ref'> | unknown,
): readonly LinkedContinuationEdge[] {
  if (!session || typeof session !== 'object') return []
  const rawRef = Reflect.get(session, 'ref')
  if (!rawRef || typeof rawRef !== 'object') return []
  const parsed = parseHostContinuationEvents(session)
  if (!parsed || parsed.events.length === 0) return []
  const selfRef = normalizeSessionRef(rawRef as Ref)
  const edges: LinkedContinuationEdge[] = []
  for (const ev of parsed.events) {
    if (ev.mode !== 'linked' || !ev.peer) continue
    const peerRef = normalizeSessionRef(ev.peer)
    if (same(selfRef, peerRef)) continue
    edges.push(
      ev.direction === 'outgoing'
        ? { operationId: ev.operationId, source: selfRef, destination: peerRef, occurredAt: ev.occurredAt }
        : { operationId: ev.operationId, source: peerRef, destination: selfRef, occurredAt: ev.occurredAt },
    )
  }
  return edges
}

export function mergeKnownLinkedEdges(
  ...groups: readonly (readonly LinkedContinuationEdge[] | undefined)[]
): readonly LinkedContinuationEdge[] {
  const byKey = new Map<string, LinkedContinuationEdge>()
  for (const group of groups) {
    if (!group) continue
    for (const edge of group) {
      if (same(edge.source, edge.destination)) continue
      const source = normalizeSessionRef(edge.source)
      const destination = normalizeSessionRef(edge.destination)
      const dedupeKey = `${key(source)}=>${key(destination)}`
      const existing = byKey.get(dedupeKey)
      if (!existing) {
        byKey.set(dedupeKey, {
          ...(edge.operationId ? { operationId: edge.operationId } : {}),
          source,
          destination,
          ...(edge.occurredAt ? { occurredAt: edge.occurredAt } : {}),
        })
      } else if (!existing.occurredAt && edge.occurredAt) {
        byKey.set(dedupeKey, { ...existing, occurredAt: edge.occurredAt })
      }
    }
  }
  const values = [...byKey.values()]
  return values.length > MAX_STORED_KNOWN_EDGES ? values.slice(-MAX_STORED_KNOWN_EDGES) : values
}

function parseTimestampMs(raw: string | undefined): number {
  if (!raw) return Number.NEGATIVE_INFINITY
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY
}

function sessionRecencyMs(summary: CordisXSessionSummary | undefined): number {
  if (!summary) return Number.NEGATIVE_INFINITY
  return Math.max(parseTimestampMs(summary.updatedAt), parseTimestampMs(summary.createdAt))
}

function compareNodePriority(
  aKey: string,
  bKey: string,
  sessionByKey: ReadonlyMap<string, CordisXSessionSummary>,
  indexByKey: ReadonlyMap<string, number>,
): number {
  const recencyA = sessionRecencyMs(sessionByKey.get(aKey))
  const recencyB = sessionRecencyMs(sessionByKey.get(bKey))
  if (recencyA !== recencyB) return recencyB - recencyA
  const idxA = indexByKey.get(aKey) ?? Number.MAX_SAFE_INTEGER
  const idxB = indexByKey.get(bKey) ?? Number.MAX_SAFE_INTEGER
  if (idxA !== idxB) return idxA - idxB
  return aKey.localeCompare(bKey)
}

function compareOutgoingEdges(
  a: { readonly toKey: string; readonly occurredAtMs: number },
  b: { readonly toKey: string; readonly occurredAtMs: number },
  sessionByKey: ReadonlyMap<string, CordisXSessionSummary>,
  indexByKey: ReadonlyMap<string, number>,
): number {
  if (a.occurredAtMs !== b.occurredAtMs) return b.occurredAtMs - a.occurredAtMs
  return compareNodePriority(a.toKey, b.toKey, sessionByKey, indexByKey)
}

function isEffectivePinned(org: OrganizationState, session: CordisXSessionSummary): boolean {
  const meta = org.sessions[key(session.ref)]
  if (meta?.pinned === true) return true
  if (meta?.pinned === false) return false
  return readNativeSessionMetadata(session).pinned
}

function buildInheritedOrgState(input: {
  readonly org: OrganizationState
  readonly visibleSessions: readonly CordisXSessionSummary[]
  readonly ancestorsByHeadKey: ReadonlyMap<string, readonly CordisXSessionSummary[]>
}): {
  readonly org: OrganizationState
  readonly inheritedPinnedHeadKeys: ReadonlySet<string>
  readonly inheritedGroupHeadKeys: ReadonlySet<string>
} {
  const { org, visibleSessions, ancestorsByHeadKey } = input
  if (ancestorsByHeadKey.size === 0) {
    return {
      org,
      inheritedPinnedHeadKeys: new Set(),
      inheritedGroupHeadKeys: new Set(),
    }
  }

  const validGroupIds = new Set(org.groups.map(g => g.id))
  const inheritedPinnedHeadKeys = new Set<string>()
  const inheritedGroupHeadKeys = new Set<string>()
  const sessionByKey = new Map(visibleSessions.map(s => [key(s.ref), s]))
  let nextSessions: Record<string, SessionOrgRecord> | undefined
  const ancestorToHeadKey = new Map<string, string>()

  for (const [headKey, ancestors] of ancestorsByHeadKey) {
    const head = sessionByKey.get(headKey)
    if (!head || ancestors.length === 0) continue
    for (const anc of ancestors) {
      ancestorToHeadKey.set(key(anc.ref), headKey)
    }

    const headMeta = org.sessions[headKey]
    const headNative = readNativeSessionMetadata(head)
    let pinnedOverride: boolean | undefined
    let groupIdOverride: string | undefined
    let customTitleOverride: string | undefined
    let tagsOverride: readonly string[] | undefined

    // Walk closest ancestor first (newest -> oldest) so most recent organization choice wins.
    const closestFirst = [...ancestors].reverse()

    if (headMeta?.pinned === undefined && !headNative.pinned) {
      if (closestFirst.some(anc => isEffectivePinned(org, anc))) {
        pinnedOverride = true
        inheritedPinnedHeadKeys.add(headKey)
      }
    }

    if (!headMeta?.groupId && !headMeta?.unassignedGroup) {
      for (const anc of closestFirst) {
        const ancGroupId = org.sessions[key(anc.ref)]?.groupId
        if (ancGroupId && validGroupIds.has(ancGroupId)) {
          groupIdOverride = ancGroupId
          inheritedGroupHeadKeys.add(headKey)
          break
        }
      }
    }

    if (!headMeta?.customTitle) {
      for (const anc of closestFirst) {
        const ancTitle = org.sessions[key(anc.ref)]?.customTitle
        if (ancTitle) {
          customTitleOverride = ancTitle
          break
        }
      }
    }

    if (!headMeta?.tags?.length) {
      const mergedTags: string[] = []
      const seenLower = new Set<string>()
      for (const anc of closestFirst) {
        for (const tag of org.sessions[key(anc.ref)]?.tags ?? []) {
          const lower = tag.toLocaleLowerCase()
          if (seenLower.has(lower)) continue
          seenLower.add(lower)
          mergedTags.push(tag)
        }
      }
      if (mergedTags.length > 0) tagsOverride = mergedTags
    }

    if (
      pinnedOverride !== undefined
      || groupIdOverride !== undefined
      || customTitleOverride !== undefined
      || tagsOverride !== undefined
    ) {
      nextSessions ??= { ...org.sessions }
      const base: SessionOrgRecord = headMeta ?? { ref: normalizeSessionRef(head.ref) }
      nextSessions[headKey] = {
        ...base,
        ...(pinnedOverride !== undefined ? { pinned: pinnedOverride } : {}),
        ...(groupIdOverride !== undefined ? { groupId: groupIdOverride } : {}),
        ...(customTitleOverride !== undefined ? { customTitle: customTitleOverride } : {}),
        ...(tagsOverride !== undefined ? { tags: tagsOverride } : {}),
      }
    }
  }

  // Substitute folded ancestor keys with their head key inside manual section orders so position survives continuation.
  let nextOrder: Record<string, readonly string[]> | undefined
  for (const [sectionId, keys] of Object.entries(org.order)) {
    let changed = false
    const mapped: string[] = []
    const seen = new Set<string>()
    for (const k of keys) {
      const resolved = ancestorToHeadKey.get(k) ?? k
      if (resolved !== k) changed = true
      if (!seen.has(resolved)) {
        seen.add(resolved)
        mapped.push(resolved)
      }
    }
    if (changed) {
      nextOrder ??= { ...org.order }
      nextOrder[sectionId] = mapped
    }
  }

  if (!nextSessions && !nextOrder) {
    return { org, inheritedPinnedHeadKeys, inheritedGroupHeadKeys }
  }
  return {
    org: {
      ...org,
      ...(nextSessions ? { sessions: nextSessions } : {}),
      ...(nextOrder ? { order: nextOrder } : {}),
    },
    inheritedPinnedHeadKeys,
    inheritedGroupHeadKeys,
  }
}

/**
 * Discover `mode === 'linked'` continuation chains from both Host-projected `continuationEvents`
 * on session summaries AND locally observed/persisted `ContinuationLinkRecord` edges, folding
 * non-head linked ancestors into their latest visible chain head so the sidebar displays ONE
 * unified conversation per linked chain while keeping `fork` branches separate.
 */
export function buildLinkedChainIndex(input: {
  readonly sessions: readonly CordisXSessionSummary[]
  readonly org: OrganizationState
  readonly knownLinks?: readonly LinkedContinuationEdge[]
}): LinkedChainIndex {
  const { sessions, org, knownLinks = [] } = input
  if (sessions.length <= 1) {
    const headRefBySessionKey = new Map<string, PersistedSessionRef>()
    for (const s of sessions) headRefBySessionKey.set(key(s.ref), normalizeSessionRef(s.ref))
    return {
      sessions,
      org,
      headRefBySessionKey,
      ancestorsByHeadKey: new Map(),
      foldedKeys: new Set(),
      inheritedPinnedHeadKeys: new Set(),
      inheritedGroupHeadKeys: new Set(),
    }
  }

  const sessionByKey = new Map<string, CordisXSessionSummary>()
  const indexByKey = new Map<string, number>()
  for (let i = 0; i < sessions.length; i += 1) {
    const s = sessions[i]!
    const k = key(s.ref)
    if (!sessionByKey.has(k)) {
      sessionByKey.set(k, s)
      indexByKey.set(k, i)
    }
  }

  // Collect all directed `mode === 'linked'` edges (Host summaries + known notebook links).
  const outgoing = new Map<string, Map<string, number>>()
  const addEdge = (edge: LinkedContinuationEdge) => {
    const fromKey = key(edge.source)
    const toKey = key(edge.destination)
    if (fromKey === toKey) return
    let targets = outgoing.get(fromKey)
    if (!targets) {
      targets = new Map()
      outgoing.set(fromKey, targets)
    }
    const ms = parseTimestampMs(edge.occurredAt)
    const prev = targets.get(toKey)
    if (prev === undefined || ms > prev) {
      targets.set(toKey, ms)
    }
  }

  for (const s of sessions) {
    for (const edge of extractLinkedEdgesFromSession(s)) {
      addEdge(edge)
    }
  }
  for (const edge of knownLinks) {
    addEdge(edge)
  }

  if (outgoing.size === 0) {
    const headRefBySessionKey = new Map<string, PersistedSessionRef>()
    for (const s of sessions) headRefBySessionKey.set(key(s.ref), normalizeSessionRef(s.ref))
    return {
      sessions,
      org,
      headRefBySessionKey,
      ancestorsByHeadKey: new Map(),
      foldedKeys: new Set(),
      inheritedPinnedHeadKeys: new Set(),
      inheritedGroupHeadKeys: new Set(),
    }
  }

  // For each node, walk forward deterministically along linked outgoing edges (cycle-safe, bounded)
  // to find the latest visible descendant head.
  const pickNextKey = (nodeKey: string): string | undefined => {
    const targets = outgoing.get(nodeKey)
    if (!targets || targets.size === 0) return undefined
    const candidates = [...targets.entries()].map(([toKey, occurredAtMs]) => ({ toKey, occurredAtMs }))
    candidates.sort((a, b) => compareOutgoingEdges(a, b, sessionByKey, indexByKey))
    // Prefer an immediately visible candidate when tied on recency; otherwise follow the latest edge
    // so A -> (archived B) -> (visible C) still resolves A -> C.
    return candidates[0]?.toKey
  }

  const headKeyBySessionKey = new Map<string, string>()
  const depthFromHeadByKey = new Map<string, number>()

  for (const session of sessions) {
    const startKey = key(session.ref)
    const path: string[] = [startKey]
    const pathIndex = new Map<string, number>([[startKey, 0]])
    let current = startKey
    let cycleStartIdx = -1

    for (let hop = 0; hop < MAX_CHAIN_HOPS; hop += 1) {
      const next = pickNextKey(current)
      if (!next) break
      const seenIdx = pathIndex.get(next)
      if (seenIdx !== undefined) {
        cycleStartIdx = seenIdx
        break
      }
      pathIndex.set(next, path.length)
      path.push(next)
      current = next
    }

    let resolvedHeadKey = startKey
    if (cycleStartIdx >= 0) {
      // Cycle guard: pick one deterministic visible head within the cycle (or latest visible node on path)
      // so a cycle can NEVER fold all of its nodes away.
      const cycleVisible = path.slice(cycleStartIdx).filter(k => sessionByKey.has(k))
      if (cycleVisible.length > 0) {
        cycleVisible.sort((a, b) => compareNodePriority(a, b, sessionByKey, indexByKey))
        resolvedHeadKey = cycleVisible[0]!
      } else {
        for (let i = path.length - 1; i >= 0; i -= 1) {
          if (sessionByKey.has(path[i]!)) {
            resolvedHeadKey = path[i]!
            break
          }
        }
      }
    } else {
      // Latest visible node along the forward chain is the visible head.
      for (let i = path.length - 1; i >= 0; i -= 1) {
        if (sessionByKey.has(path[i]!)) {
          resolvedHeadKey = path[i]!
          break
        }
      }
    }

    headKeyBySessionKey.set(startKey, resolvedHeadKey)
    const headPos = path.indexOf(resolvedHeadKey)
    depthFromHeadByKey.set(startKey, headPos >= 0 ? headPos : 0)
  }

  // Stabilize transitive heads (if X -> Y and Y -> Z, ensure X -> Z) while never collapsing a chosen head.
  const finalHeadKeyByKey = new Map<string, string>()
  for (const session of sessions) {
    const startKey = key(session.ref)
    let head = headKeyBySessionKey.get(startKey) ?? startKey
    const seen = new Set<string>([startKey])
    while (head !== startKey && !seen.has(head)) {
      seen.add(head)
      const nextHead = headKeyBySessionKey.get(head)
      if (!nextHead || nextHead === head) break
      head = nextHead
    }
    if (seen.has(head) && headKeyBySessionKey.get(head) !== head) {
      // Defensive cycle tie-break: pick highest-priority node in the cycle.
      const members = [...seen].filter(k => sessionByKey.has(k))
      members.sort((a, b) => compareNodePriority(a, b, sessionByKey, indexByKey))
      head = members[0] ?? startKey
    }
    finalHeadKeyByKey.set(startKey, head)
  }

  const foldedKeys = new Set<string>()
  const ancestorsByHeadKey = new Map<string, CordisXSessionSummary[]>()
  const headRefBySessionKey = new Map<string, PersistedSessionRef>()

  for (const session of sessions) {
    const k = key(session.ref)
    const headKey = finalHeadKeyByKey.get(k) ?? k
    const headSession = sessionByKey.get(headKey) ?? session
    headRefBySessionKey.set(k, normalizeSessionRef(headSession.ref))
    if (headKey !== k) {
      foldedKeys.add(k)
      let list = ancestorsByHeadKey.get(headKey)
      if (!list) {
        list = []
        ancestorsByHeadKey.set(headKey, list)
      }
      list.push(session)
    }
  }

  // Order each head's ancestors chronologically (oldest -> newest, i.e., largest hop distance first).
  for (const list of ancestorsByHeadKey.values()) {
    list.sort((a, b) => {
      const distA = depthFromHeadByKey.get(key(a.ref)) ?? 0
      const distB = depthFromHeadByKey.get(key(b.ref)) ?? 0
      if (distA !== distB) return distB - distA
      return sessionRecencyMs(a) - sessionRecencyMs(b)
    })
  }

  const collapsedSessions = sessions.filter(s => !foldedKeys.has(key(s.ref)))
  const inherited = buildInheritedOrgState({
    org,
    visibleSessions: sessions,
    ancestorsByHeadKey,
  })

  return {
    sessions: collapsedSessions,
    org: inherited.org,
    headRefBySessionKey,
    ancestorsByHeadKey,
    foldedKeys,
    inheritedPinnedHeadKeys: inherited.inheritedPinnedHeadKeys,
    inheritedGroupHeadKeys: inherited.inheritedGroupHeadKeys,
  }
}

/** Resolve any session ref (including a folded linked ancestor) to its visible chain head ref, or itself. */
export function resolveLinkedChainHead(
  chainIndex: LinkedChainIndex,
  ref: Ref | undefined,
): PersistedSessionRef | undefined {
  if (!ref) return undefined
  return chainIndex.headRefBySessionKey.get(key(ref)) ?? normalizeSessionRef(ref)
}
