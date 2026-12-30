import type { CordisXSessionSummary } from 'cordisx/contracts'
import {
  buildMeshNodeCatalog,
  defaultMeshNodeDisplayName,
  formatMeshProviderId,
  isMeshProviderId,
  type ParsedMeshProviderId,
  parseMeshProviderId,
  resolveSessionMeshPeer,
} from './mesh-peer-meta.js'
import type { MessageEnvelopeHeaderV1, MessageEnvelopeOriginSessionV1 } from './message-envelope.js'
import type { OrganizationState } from './organization.js'
import { displayTitle } from './prefix.js'
import { key, type Ref } from './session.js'

export type DelegatedSessionLookupEntry = {
  readonly ref: Ref
  readonly title?: string
  readonly peerLabel?: string
}

export type DelegatedSessionLookup = ReadonlyMap<string, readonly DelegatedSessionLookupEntry[]>

export type ResolvedDelegatedSessionTarget = {
  readonly ref: Ref
  readonly providerId: string
  readonly sessionId: string
  readonly title?: string
  readonly nodeId?: string
  readonly peerLabel?: string
  readonly isCurrentSession: boolean
}

function resolveKnownSessionTitle(
  session: CordisXSessionSummary,
  org?: OrganizationState,
): string | undefined {
  const customTitle = org?.sessions[key(session.ref)]?.customTitle?.trim()
  if (customTitle) return customTitle
  const unwrapped = displayTitle(session.title, '').trim()
  if (!unwrapped || unwrapped === session.ref.remoteSessionId) return undefined
  return unwrapped
}

function resolveKnownPeerLabel(
  session: CordisXSessionSummary,
  meshCatalog: ReturnType<typeof buildMeshNodeCatalog>,
): string | undefined {
  if (!parseMeshProviderId(session.ref.providerId)) return undefined
  const peer = resolveSessionMeshPeer(session, meshCatalog)
  if (!peer) return undefined
  const label = peer.displayName.trim()
  if (!label || label === peer.nodeId || label === defaultMeshNodeDisplayName(peer.nodeId)) return undefined
  return label
}

/**
 * Build an O(1) lookup index from `remoteSessionId` to known catalog session refs & display titles.
 * Multiple providers sharing the same remoteSessionId are preserved so exact `providerId` matches win.
 */
export function buildDelegatedSessionLookup(
  sessions?: readonly CordisXSessionSummary[],
  org?: OrganizationState,
): DelegatedSessionLookup {
  const map = new Map<string, DelegatedSessionLookupEntry[]>()
  if (!sessions || sessions.length === 0) return map
  const meshCatalog = buildMeshNodeCatalog({ sessions })
  for (const session of sessions) {
    const sessionId = session.ref.remoteSessionId.trim()
    const providerId = session.ref.providerId.trim()
    if (!sessionId || !providerId) continue
    const title = resolveKnownSessionTitle(session, org)
    const peerLabel = resolveKnownPeerLabel(session, meshCatalog)
    const entry: DelegatedSessionLookupEntry = {
      ref: { providerId, remoteSessionId: sessionId },
      ...(title ? { title } : {}),
      ...(peerLabel ? { peerLabel } : {}),
    }
    const existing = map.get(sessionId)
    if (existing) {
      if (!existing.some(item => item.ref.providerId === providerId)) {
        existing.push(entry)
      }
    } else {
      map.set(sessionId, [entry])
    }
  }
  return map
}

function normalizeEnvelopeOrigin(originSession: MessageEnvelopeOriginSessionV1): {
  readonly providerId?: string
  readonly nodeId?: string
  readonly parsedMesh?: ParsedMeshProviderId
} {
  const rawProviderId = originSession.providerId?.trim() || undefined
  const rawNodeId = originSession.nodeId?.trim() || undefined
  const parsedRaw = parseMeshProviderId(rawProviderId)
  if (parsedRaw) {
    return {
      providerId: rawProviderId,
      nodeId: rawNodeId ?? parsedRaw.nodeId,
      parsedMesh: parsedRaw,
    }
  }
  if (rawNodeId && rawProviderId) {
    const synthesized = formatMeshProviderId(rawNodeId, rawProviderId)
    const parsedSynthesized = parseMeshProviderId(synthesized)
    if (parsedSynthesized) {
      return {
        providerId: synthesized,
        nodeId: rawNodeId,
        parsedMesh: parsedSynthesized,
      }
    }
  }
  return {
    ...(rawProviderId ? { providerId: rawProviderId } : {}),
    ...(rawNodeId ? { nodeId: rawNodeId } : {}),
  }
}

function matchDelegatedCandidate(input: {
  readonly candidates?: readonly DelegatedSessionLookupEntry[]
  readonly envelopeProviderId?: string
  readonly envelopeNodeId?: string
  readonly parsedEnvelopeMesh?: ParsedMeshProviderId
  readonly currentSessionRef?: Ref
}): DelegatedSessionLookupEntry | undefined {
  const { candidates, envelopeProviderId, envelopeNodeId, parsedEnvelopeMesh, currentSessionRef } = input
  if (!candidates || candidates.length === 0) return undefined

  if (parsedEnvelopeMesh && envelopeProviderId) {
    const exactMesh = candidates.find(entry => entry.ref.providerId === envelopeProviderId)
    if (exactMesh) return exactMesh

    // When viewing on the originating node, the origin session is stored locally under a non-mesh
    // providerId rather than `mesh:<selfNodeId>:<provider>`. Prefer the actual local session match.
    const localCandidates = candidates.filter(entry => !isMeshProviderId(entry.ref.providerId))
    const exactLocalProvider = localCandidates.find(
      entry => entry.ref.providerId === parsedEnvelopeMesh.remoteProviderId,
    )
    if (exactLocalProvider) return exactLocalProvider
    if (candidates.length === 1 && localCandidates.length === 1) return localCandidates[0]
    return undefined
  }

  if (envelopeProviderId) {
    const exact = candidates.find(entry => entry.ref.providerId === envelopeProviderId)
    if (exact) return exact
    const meshSameProvider = candidates.filter(
      entry => parseMeshProviderId(entry.ref.providerId)?.remoteProviderId === envelopeProviderId,
    )
    if (meshSameProvider.length === 1) return meshSameProvider[0]
    return candidates.length === 1 ? candidates[0] : undefined
  }

  if (envelopeNodeId) {
    const sameNode = candidates.filter(
      entry => parseMeshProviderId(entry.ref.providerId)?.nodeId === envelopeNodeId,
    )
    if (sameNode.length === 1) return sameNode[0]
    if (sameNode.length > 1 && currentSessionRef) {
      const sameProvider = sameNode.find(entry => entry.ref.providerId === currentSessionRef.providerId)
      if (sameProvider) return sameProvider
    }
    if (sameNode.length > 0) return sameNode[0]
    const localCandidates = candidates.filter(entry => !isMeshProviderId(entry.ref.providerId))
    if (candidates.length === 1 && localCandidates.length === 1) return localCandidates[0]
    return undefined
  }

  if (currentSessionRef) {
    return candidates.find(entry => entry.ref.providerId === currentSessionRef.providerId) ?? candidates[0]
  }
  return candidates[0]
}

/**
 * Resolve exact `{ providerId, sessionId, title?, nodeId?, peerLabel? }` navigation metadata for an
 * `agent-delegated` envelope. Preserves cross-node `mesh:<nodeId>:<provider>` targets when not yet
 * loaded locally, and resolves to the local session when viewing on the originating node.
 * Returns `undefined` for non-delegated envelopes, missing `sessionId`, or unresolvable `providerId`.
 */
export function resolveDelegatedSessionTarget(input: {
  readonly header: MessageEnvelopeHeaderV1
  readonly sessionLookup?: DelegatedSessionLookup
  readonly currentSessionRef?: Ref
}): ResolvedDelegatedSessionTarget | undefined {
  const { header, sessionLookup, currentSessionRef } = input
  if (header.kind !== 'agent-delegated') return undefined
  const originSession = header.source?.originSession
  const sessionId = originSession?.sessionId?.trim()
  if (!sessionId || !originSession) return undefined

  const {
    providerId: envelopeProviderId,
    nodeId: envelopeNodeId,
    parsedMesh: parsedEnvelopeMesh,
  } = normalizeEnvelopeOrigin(originSession)
  const matched = matchDelegatedCandidate({
    candidates: sessionLookup?.get(sessionId),
    envelopeProviderId,
    envelopeNodeId,
    parsedEnvelopeMesh,
    currentSessionRef,
  })

  const currentProviderId = currentSessionRef?.providerId.trim() || undefined
  const fallbackCurrentProviderId = envelopeNodeId && !envelopeProviderId
    ? (parseMeshProviderId(currentProviderId)?.nodeId === envelopeNodeId ? currentProviderId : undefined)
    : currentProviderId

  const providerId = matched?.ref.providerId
    || envelopeProviderId
    || fallbackCurrentProviderId
  if (!providerId) return undefined

  const resolvedMesh = parseMeshProviderId(providerId)
  const envelopeLabel = originSession.label?.trim()
  const title = matched?.title
    ?? (envelopeLabel && envelopeLabel !== sessionId ? envelopeLabel : undefined)
  const isCurrentSession = Boolean(
    currentSessionRef
      && currentSessionRef.providerId === providerId
      && currentSessionRef.remoteSessionId === sessionId,
  )

  return {
    ref: { providerId, remoteSessionId: sessionId },
    providerId,
    sessionId,
    ...(title ? { title } : {}),
    ...(resolvedMesh ? { nodeId: resolvedMesh.nodeId } : {}),
    ...(resolvedMesh && matched?.peerLabel ? { peerLabel: matched.peerLabel } : {}),
    isCurrentSession,
  }
}
