import type { CordisXModelDescriptor, CordisXSessionSummary } from 'cordisx/contracts'
import type { Copy } from './locales.js'
import type { RuntimeTarget } from './runtime-targets.js'

export const MESH_PROVIDER_PREFIX = 'mesh:'

const MAX_NODE_ID_LENGTH = 128
const MAX_REMOTE_PROVIDER_ID_LENGTH = 256
const MAX_DISPLAY_NAME_LENGTH = 64

export type ParsedMeshProviderId = {
  readonly nodeId: string
  readonly remoteProviderId: string
}

export type MeshPeerStatus = 'online' | 'offline' | 'degraded' | 'draining' | 'reconciling'

export type MeshPeerDescriptor = {
  readonly nodeId: string
  readonly displayName: string
  readonly groups: readonly string[]
  readonly status: MeshPeerStatus
  readonly available: boolean
  /** True only when live peer health or explicit metadata reported offline/disconnected/unreachable (never inferred). */
  readonly explicitOffline?: boolean
  readonly lastSeenAt?: string
}

const fallbackMeshFilterContributions = new WeakSet<object>()

export function markFallbackMeshDeviceContribution<T extends object>(contribution: T): T {
  fallbackMeshFilterContributions.add(contribution)
  return contribution
}

export function isFallbackMeshDeviceContribution(contribution: object | undefined): boolean {
  return contribution !== undefined && fallbackMeshFilterContributions.has(contribution)
}

export type MeshNodeCatalog = {
  readonly hasMeshPeers: boolean
  readonly peers: readonly MeshPeerDescriptor[]
  readonly byNodeId: ReadonlyMap<string, MeshPeerDescriptor>
  readonly groups: readonly string[]
}

export type MeshNodeFilter =
  | { readonly kind: 'all' }
  | { readonly kind: 'local' }
  | { readonly kind: 'node'; readonly nodeId: string }
  | { readonly kind: 'group'; readonly group: string }

export const DEFAULT_MESH_NODE_FILTER: MeshNodeFilter = { kind: 'all' }

/** Parse canonical `@cordisx/protocol/mesh/v1` provider ID `mesh:<nodeId>:<remoteProviderId>`. */
export function parseMeshProviderId(providerId: string | undefined): ParsedMeshProviderId | undefined {
  if (typeof providerId !== 'string' || !providerId.startsWith(MESH_PROVIDER_PREFIX)) return undefined
  const rest = providerId.slice(MESH_PROVIDER_PREFIX.length)
  const sep = rest.indexOf(':')
  if (sep <= 0 || sep >= rest.length - 1) return undefined
  const nodeId = rest.slice(0, sep)
  const remoteProviderId = rest.slice(sep + 1)
  if (
    nodeId.length > MAX_NODE_ID_LENGTH
    || remoteProviderId.length > MAX_REMOTE_PROVIDER_ID_LENGTH
    || /\s/u.test(nodeId)
    || /\s/u.test(remoteProviderId)
  ) {
    return undefined
  }
  return { nodeId, remoteProviderId }
}

export function isMeshProviderId(providerId: string | undefined): boolean {
  return parseMeshProviderId(providerId) !== undefined
}

export function formatMeshProviderId(nodeId: string, remoteProviderId: string): string {
  return `${MESH_PROVIDER_PREFIX}${nodeId}:${remoteProviderId}`
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
}

function cleanString(value: unknown, maxLength = MAX_DISPLAY_NAME_LENGTH): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed.slice(0, maxLength) : undefined
}

function cleanGroups(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const groups: string[] = []
  for (const entry of value) {
    const clean = cleanString(entry, 64)
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    groups.push(clean)
  }
  return groups
}

function normalizePeerStatus(raw: unknown): MeshPeerStatus | undefined {
  if (typeof raw !== 'string') return undefined
  const lower = raw.trim().toLowerCase()
  if (lower === 'online' || lower === 'healthy' || lower === 'ready' || lower === 'connected' || lower === 'idle') {
    return 'online'
  }
  if (lower === 'offline' || lower === 'unavailable' || lower === 'disconnected' || lower === 'unreachable') {
    return 'offline'
  }
  if (lower === 'degraded') return 'degraded'
  if (lower === 'draining') return 'draining'
  if (lower === 'reconciling') return 'reconciling'
  return undefined
}

function isStatusAvailable(status: MeshPeerStatus): boolean {
  return status !== 'offline'
}

export function defaultMeshNodeDisplayName(nodeId: string): string {
  const clean = nodeId.trim()
  if (clean.length <= 24) return clean
  if (clean.startsWith('node_') && clean.length > 14) return clean.slice(0, 14)
  return `${clean.slice(0, 21)}…`
}

type ExtractedMeshHint = {
  readonly nodeId: string
  readonly displayName?: string
  readonly groups: readonly string[]
  readonly status?: MeshPeerStatus
  readonly available?: boolean
  readonly lastSeenAt?: string
}

function extractPeerNameFromCompoundLabel(value: unknown): string | undefined {
  const clean = cleanString(value, 160)
  if (!clean) return undefined
  const sepIndex = clean.indexOf(' · ')
  if (sepIndex <= 0) return undefined
  const prefix = clean.slice(0, sepIndex).trim()
  return prefix.length > 0 ? prefix.slice(0, MAX_DISPLAY_NAME_LENGTH) : undefined
}

export type ExternalMeshPeerHint = {
  readonly nodeId: string
  readonly displayName?: string
  readonly groups?: readonly string[]
  readonly status?: MeshPeerStatus
  readonly available?: boolean
}

export function extractExternalMeshPeersFromFilterOptions(
  options: readonly {
    readonly value: string
    readonly label: string
    readonly statusTone?: 'online' | 'offline' | 'degraded'
  }[],
): readonly ExternalMeshPeerHint[] {
  const peers: ExternalMeshPeerHint[] = []
  const seen = new Set<string>()
  for (const option of options) {
    if (!option.value.startsWith('node:')) continue
    const nodeId = cleanString(option.value.slice(5), MAX_NODE_ID_LENGTH)
    if (!nodeId || seen.has(nodeId)) continue
    seen.add(nodeId)
    const rawLabel = cleanString(option.label, MAX_DISPLAY_NAME_LENGTH)
    const displayName = rawLabel && rawLabel !== nodeId ? rawLabel : undefined
    const status = normalizePeerStatus(option.statusTone)
    const available = status !== undefined ? isStatusAvailable(status) : undefined
    peers.push({
      nodeId,
      ...(displayName ? { displayName } : {}),
      ...(status ? { status } : {}),
      ...(available !== undefined ? { available } : {}),
    })
  }
  return peers
}

function extractHintFromRecord(
  record: Record<string, unknown> | undefined,
  fallbackProviderId?: string,
): ExtractedMeshHint | undefined {
  if (!record) return undefined
  const meshObj = asRecord(record.mesh)
  const providerId = fallbackProviderId
    ?? cleanString(asRecord(record.ref)?.providerId, 384)
    ?? cleanString(asRecord(record.model)?.providerId, 384)
    ?? cleanString(asRecord(asRecord(record.model)?.ref)?.providerId, 384)
  const parsed = parseMeshProviderId(providerId)
  const rawMeshNodeId = cleanString(meshObj?.nodeId, MAX_NODE_ID_LENGTH)
  const nodeId = parsed?.nodeId ?? rawMeshNodeId
  if (!nodeId) return undefined

  const compoundLabelName = parsed
    ? (extractPeerNameFromCompoundLabel(record.serviceLabel)
      ?? extractPeerNameFromCompoundLabel(record.runtimeLabel))
    : undefined

  const displayName = cleanString(meshObj?.displayName)
    ?? cleanString(meshObj?.nodeLabel)
    ?? cleanString(record.nodeDisplayName)
    ?? cleanString(record.nodeLabel)
    ?? cleanString(record.hostLabel)
    ?? compoundLabelName

  const groups = cleanGroups(meshObj?.groups ?? record.nodeGroups ?? record.groups)
  const explicitAvailable = typeof meshObj?.available === 'boolean'
    ? meshObj.available
    : typeof record.available === 'boolean'
    ? record.available
    : undefined

  const rawStatus = normalizePeerStatus(
    meshObj?.status
      ?? meshObj?.health
      ?? meshObj?.connectionState
      ?? record.providerStatus
      ?? record.meshStatus
      ?? record.health
      ?? record.connectionState,
  )

  const status = rawStatus
    ?? (explicitAvailable === false ? 'offline' : explicitAvailable === true ? 'online' : undefined)
  const available = explicitAvailable ?? (status !== undefined ? isStatusAvailable(status) : undefined)
  const lastSeenAt = cleanString(meshObj?.lastSeenAt ?? record.lastSeenAt, 64)

  return {
    nodeId,
    ...(displayName ? { displayName } : {}),
    groups,
    ...(status ? { status } : {}),
    ...(available !== undefined ? { available } : {}),
    ...(lastSeenAt ? { lastSeenAt } : {}),
  }
}

type MutablePeerAccumulator = {
  readonly nodeId: string
  displayName?: string
  readonly groups: Set<string>
  hasOnlineEvidence: boolean
  hasOfflineEvidence: boolean
  explicitStatus?: MeshPeerStatus
  hasCatalogTarget: boolean
  lastSeenAt?: string
}

function mergePeerHint(
  map: Map<string, MutablePeerAccumulator>,
  hint: ExtractedMeshHint,
  fromCatalog: boolean,
): void {
  let entry = map.get(hint.nodeId)
  if (!entry) {
    entry = {
      nodeId: hint.nodeId,
      groups: new Set<string>(),
      hasOnlineEvidence: false,
      hasOfflineEvidence: false,
      hasCatalogTarget: false,
    }
    map.set(hint.nodeId, entry)
  }
  if (fromCatalog) entry.hasCatalogTarget = true
  if (hint.displayName && !entry.displayName) entry.displayName = hint.displayName
  for (const group of hint.groups) entry.groups.add(group)
  if (hint.lastSeenAt && !entry.lastSeenAt) entry.lastSeenAt = hint.lastSeenAt

  if (hint.available === false || hint.status === 'offline') {
    entry.hasOfflineEvidence = true
    entry.explicitStatus = 'offline'
  } else if (hint.available === true || hint.status) {
    entry.hasOnlineEvidence = true
    entry.explicitStatus = hint.status ?? 'online'
  } else if (fromCatalog && !entry.hasOfflineEvidence) {
    entry.hasOnlineEvidence = true
  }
}

export type MeshSessionLike = {
  readonly ref: { readonly providerId: string; readonly remoteSessionId?: string }
  readonly hostId?: string
  readonly model?: { readonly providerId: string; readonly modelId?: string }
}

export function buildMeshNodeCatalog(input: {
  readonly targets?: readonly RuntimeTarget[]
  readonly models?: readonly CordisXModelDescriptor[]
  readonly sessions?: readonly (CordisXSessionSummary | MeshSessionLike)[]
  readonly externalPeers?: readonly ExternalMeshPeerHint[]
}): MeshNodeCatalog {
  const targets = input.targets ?? []
  const models = input.models ?? []
  const sessions = input.sessions ?? []
  const externalPeers = input.externalPeers ?? []
  const hasCatalogEntries = targets.length > 0 || models.length > 0
  const map = new Map<string, MutablePeerAccumulator>()

  for (const peer of externalPeers) {
    const nodeId = cleanString(peer.nodeId, MAX_NODE_ID_LENGTH)
    if (!nodeId) continue
    mergePeerHint(
      map,
      {
        nodeId,
        ...(peer.displayName ? { displayName: peer.displayName } : {}),
        groups: peer.groups ?? [],
        ...(peer.status ? { status: peer.status } : {}),
        ...(peer.available !== undefined ? { available: peer.available } : {}),
      },
      false,
    )
  }

  for (const target of targets) {
    const providerId = target.model.ref.providerId
    const targetHint = extractHintFromRecord(asRecord(target), providerId)
    const modelHint = extractHintFromRecord(asRecord(target.model), providerId)
    if (targetHint) mergePeerHint(map, targetHint, true)
    if (modelHint && (!targetHint || modelHint.displayName || modelHint.groups.length > 0 || modelHint.status)) {
      mergePeerHint(map, modelHint, !targetHint)
    }
  }

  const targetModelKeys = new Set(
    targets.map(t => JSON.stringify([t.model.hostId, t.model.ref.providerId, t.model.ref.modelId])),
  )
  for (const model of models) {
    if (targetModelKeys.has(JSON.stringify([model.hostId, model.ref.providerId, model.ref.modelId]))) continue
    const hint = extractHintFromRecord(asRecord(model), model.ref.providerId)
    if (hint) mergePeerHint(map, hint, true)
  }

  for (const session of sessions) {
    const providerId = session.ref.providerId || session.model?.providerId
    const hint = extractHintFromRecord(asRecord(session), providerId)
    if (hint) mergePeerHint(map, hint, false)
  }

  if (map.size === 0) {
    return {
      hasMeshPeers: false,
      peers: [],
      byNodeId: new Map(),
      groups: [],
    }
  }

  const allGroups = new Set<string>()
  const peers: MeshPeerDescriptor[] = []
  for (const acc of map.values()) {
    let status: MeshPeerStatus
    let explicitOffline = false
    if (acc.hasOnlineEvidence) {
      status = acc.explicitStatus && acc.explicitStatus !== 'offline' ? acc.explicitStatus : 'online'
    } else if (acc.hasOfflineEvidence) {
      status = 'offline'
      explicitOffline = true
    } else if (hasCatalogEntries && !acc.hasCatalogTarget) {
      status = 'offline'
    } else {
      status = acc.explicitStatus ?? 'online'
    }
    const groups = [...acc.groups].sort((a, b) => a.localeCompare(b))
    for (const g of groups) allGroups.add(g)
    peers.push({
      nodeId: acc.nodeId,
      displayName: acc.displayName ?? defaultMeshNodeDisplayName(acc.nodeId),
      groups,
      status,
      available: isStatusAvailable(status),
      ...(explicitOffline ? { explicitOffline: true } : {}),
      ...(acc.lastSeenAt ? { lastSeenAt: acc.lastSeenAt } : {}),
    })
  }

  peers.sort((a, b) => {
    if (a.available !== b.available) return a.available ? -1 : 1
    const byName = a.displayName.localeCompare(b.displayName)
    return byName !== 0 ? byName : a.nodeId.localeCompare(b.nodeId)
  })

  return {
    hasMeshPeers: peers.length > 0,
    peers,
    byNodeId: new Map(peers.map(peer => [peer.nodeId, peer] as const)),
    groups: [...allGroups].sort((a, b) => a.localeCompare(b)),
  }
}

export function resolveSessionMeshPeer(
  session: MeshSessionLike | undefined,
  catalog: MeshNodeCatalog,
): MeshPeerDescriptor | undefined {
  if (!session) return undefined
  const providerId = session.ref.providerId || session.model?.providerId
  const parsed = parseMeshProviderId(providerId)
  const hint = extractHintFromRecord(asRecord(session), providerId)
  const knownByHostId = !parsed && !hint && session.hostId ? catalog.byNodeId.get(session.hostId) : undefined
  if (knownByHostId) return knownByHostId
  const nodeId = parsed?.nodeId ?? hint?.nodeId
  if (!nodeId) return undefined
  const known = catalog.byNodeId.get(nodeId)
  if (known) return known
  const status = hint?.status ?? (hint?.available === false ? 'offline' : 'online')
  const explicitOffline = status === 'offline' && (hint?.status === 'offline' || hint?.available === false)
  return {
    nodeId,
    displayName: hint?.displayName ?? defaultMeshNodeDisplayName(nodeId),
    groups: hint?.groups ?? [],
    status,
    available: isStatusAvailable(status),
    ...(explicitOffline ? { explicitOffline: true } : {}),
    ...(hint?.lastSeenAt ? { lastSeenAt: hint.lastSeenAt } : {}),
  }
}

/**
 * Returns true ONLY when the session belongs to a remote/Mesh peer whose health
 * was explicitly reported as offline/disconnected/unreachable (anti-flicker guard).
 */
export function isSessionPeerExplicitlyOffline(
  session: MeshSessionLike | undefined,
  catalog: MeshNodeCatalog,
): boolean {
  const peer = resolveSessionMeshPeer(session, catalog)
  return Boolean(peer && !peer.available && peer.explicitOffline === true)
}

/**
 * Returns the unique remote Mesh peer(s) for a sidebar group ONLY when every
 * loaded session in that group belongs to a remote Mesh node (zero local sessions).
 */
export function resolveRemoteOnlyGroupPeers(
  sessions: readonly (CordisXSessionSummary | MeshSessionLike)[],
  catalog: MeshNodeCatalog,
): readonly MeshPeerDescriptor[] {
  if (sessions.length === 0) return []
  const byNodeId = new Map<string, MeshPeerDescriptor>()
  for (const session of sessions) {
    const peer = resolveSessionMeshPeer(session, catalog)
    if (!peer) return []
    if (!byNodeId.has(peer.nodeId)) byNodeId.set(peer.nodeId, peer)
  }
  return [...byNodeId.values()]
}

export function resolveRemoteOnlySectionPeers(
  section: { readonly kind: string; readonly items: readonly (CordisXSessionSummary | MeshSessionLike)[] },
  catalog: MeshNodeCatalog,
): readonly MeshPeerDescriptor[] | undefined {
  if (section.kind !== 'project' && section.kind !== 'native-group' && section.kind !== 'custom') return undefined
  const peers = resolveRemoteOnlyGroupPeers(section.items, catalog)
  return peers.length > 0 ? peers : undefined
}

export function enrichMeshCatalogWithSidebarFilters(input: {
  readonly baseCatalog: MeshNodeCatalog
  readonly targets?: readonly RuntimeTarget[]
  readonly models?: readonly CordisXModelDescriptor[]
  readonly sessions?: readonly (CordisXSessionSummary | MeshSessionLike)[]
  readonly filterItems: readonly {
    readonly contribution: { readonly id: string }
    readonly options: readonly {
      readonly value: string
      readonly label: string
      readonly statusTone?: 'online' | 'offline' | 'degraded'
    }[]
  }[]
  readonly extraExternalPeers?: readonly ExternalMeshPeerHint[]
}): MeshNodeCatalog {
  const meshItem = input.filterItems.find(
    item => item.contribution.id === 'mesh:device' && !isFallbackMeshDeviceContribution(item.contribution),
  )
  const filterPeers = meshItem ? extractExternalMeshPeersFromFilterOptions(meshItem.options) : []
  const extraPeers = input.extraExternalPeers ?? []
  if (filterPeers.length === 0 && extraPeers.length === 0) return input.baseCatalog
  const seen = new Set(filterPeers.map(p => p.nodeId))
  const mergedExternalPeers = extraPeers.length === 0
    ? filterPeers
    : [...filterPeers, ...extraPeers.filter(p => !seen.has(p.nodeId))]
  return buildMeshNodeCatalog({
    targets: input.targets,
    models: input.models,
    sessions: input.sessions,
    externalPeers: mergedExternalPeers,
  })
}

export function resolveTargetMeshPeer(
  target: Pick<RuntimeTarget, 'model'> | { readonly model: Pick<CordisXModelDescriptor, 'hostId' | 'ref'> } | undefined,
  catalog: MeshNodeCatalog,
): MeshPeerDescriptor | undefined {
  if (!target) return undefined
  const parsed = parseMeshProviderId(target.model.ref.providerId)
  if (!parsed) return undefined
  return catalog.byNodeId.get(parsed.nodeId) ?? {
    nodeId: parsed.nodeId,
    displayName: defaultMeshNodeDisplayName(parsed.nodeId),
    groups: [],
    status: 'online',
    available: true,
  }
}

export function resolveModelMeshPeer(
  model: Pick<CordisXModelDescriptor, 'hostId' | 'ref'> | undefined,
  catalog: MeshNodeCatalog,
): MeshPeerDescriptor | undefined {
  if (!model) return undefined
  const parsed = parseMeshProviderId(model.ref.providerId)
  if (!parsed) return undefined
  return catalog.byNodeId.get(parsed.nodeId) ?? {
    nodeId: parsed.nodeId,
    displayName: defaultMeshNodeDisplayName(parsed.nodeId),
    groups: [],
    status: 'online',
    available: true,
  }
}

export function normalizeMeshNodeFilter(
  filter: MeshNodeFilter,
  catalog: MeshNodeCatalog,
): MeshNodeFilter {
  if (!catalog.hasMeshPeers || filter.kind === 'all') return DEFAULT_MESH_NODE_FILTER
  if (filter.kind === 'local') return filter
  if (filter.kind === 'node') {
    return catalog.byNodeId.has(filter.nodeId) ? filter : DEFAULT_MESH_NODE_FILTER
  }
  return catalog.groups.includes(filter.group) ? filter : DEFAULT_MESH_NODE_FILTER
}

export function isMeshNodeFilterActive(filter: MeshNodeFilter, catalog: MeshNodeCatalog): boolean {
  return normalizeMeshNodeFilter(filter, catalog).kind !== 'all'
}

export function matchesMeshNodeFilter(
  session: MeshSessionLike,
  filter: MeshNodeFilter,
  catalog: MeshNodeCatalog,
): boolean {
  const effective = normalizeMeshNodeFilter(filter, catalog)
  if (effective.kind === 'all') return true
  const peer = resolveSessionMeshPeer(session, catalog)
  if (effective.kind === 'local') return !peer
  if (!peer) return false
  if (effective.kind === 'node') return peer.nodeId === effective.nodeId
  return peer.groups.includes(effective.group)
}

export function filterSessionsByMeshNode<T extends MeshSessionLike>(
  sessions: readonly T[],
  filter: MeshNodeFilter,
  catalog: MeshNodeCatalog,
): readonly T[] {
  const effective = normalizeMeshNodeFilter(filter, catalog)
  if (effective.kind === 'all') return sessions
  return sessions.filter(session => matchesMeshNodeFilter(session, effective, catalog))
}

export function meshPeerStatusLabel(status: MeshPeerStatus, t: Copy): string {
  switch (status) {
    case 'offline':
      return t('mesh.node.status.offline')
    case 'degraded':
      return t('mesh.node.status.degraded')
    case 'draining':
      return t('mesh.node.status.draining')
    case 'reconciling':
      return t('mesh.node.status.reconciling')
    default:
      return t('mesh.node.status.online')
  }
}

export function resolveChatSessionMeshPeer(input: {
  readonly target: { readonly providerId: string; readonly remoteSessionId?: string }
  readonly chat?: MeshSessionLike
  readonly targets?: readonly RuntimeTarget[]
  readonly models?: readonly CordisXModelDescriptor[]
  readonly sessions?: readonly (CordisXSessionSummary | MeshSessionLike)[]
  readonly externalPeers?: readonly ExternalMeshPeerHint[]
}): { readonly peer?: MeshPeerDescriptor; readonly offline: boolean } {
  const catalog = buildMeshNodeCatalog({
    targets: input.targets,
    models: input.models,
    sessions: input.sessions,
    externalPeers: input.externalPeers,
  })
  const peer = resolveSessionMeshPeer(
    input.chat ?? { ref: input.target, model: { providerId: input.target.providerId, modelId: '' } },
    catalog,
  )
  return { peer, offline: Boolean(peer && !peer.available) }
}

export function formatMeshPeerTooltip(peer: MeshPeerDescriptor, t: Copy): string {
  const parts: string[] = [
    t('mesh.node.tooltip.remote', { name: peer.displayName }),
    meshPeerStatusLabel(peer.status, t),
  ]
  if (peer.nodeId !== peer.displayName) {
    parts.push(t('mesh.node.tooltip.id', { id: peer.nodeId }))
  }
  if (peer.groups.length > 0) {
    parts.push(t('mesh.node.tooltip.groups', { groups: peer.groups.join(', ') }))
  }
  if (peer.lastSeenAt) {
    parts.push(t('mesh.node.tooltip.last.seen', { time: peer.lastSeenAt }))
  }
  return parts.join(' · ')
}
