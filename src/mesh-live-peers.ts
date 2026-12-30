import type { CordisXModelDescriptor, CordisXSessionSummary } from 'cordisx/contracts'
import { useEffect, useMemo, useState } from 'cordisx/react'
import {
  type ConversationsSidebarFilterRegistryService,
  getDefaultConversationSidebarFilterRegistry,
  resolveSidebarFilterOptions,
  type SidebarFilterCatalogContext,
} from './conversation-sidebar-filter-contract.js'
import type { Copy } from './locales.js'
import {
  type ExternalMeshPeerHint,
  extractExternalMeshPeersFromFilterOptions,
  isMeshProviderId,
  type MeshPeerDescriptor,
  type MeshPeerStatus,
  type MeshSessionLike,
  resolveChatSessionMeshPeer,
} from './mesh-peer-meta.js'
import { MESH_DEVICE_SIDEBAR_FILTER_ID } from './mesh-sidebar-filter-fallback.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { resolveSidebarFilterLocale } from './use-sidebar-filters.js'

const MAX_NODE_ID_LENGTH = 128
const MAX_DISPLAY_NAME_LENGTH = 64
const MESH_STATUS_CACHE_TTL_MS = 15_000

type SessionPrincipalLike = {
  readonly mode?: string
}

type MeshStatusWindow = Window & {
  readonly __cordisxSessionPrincipalV1?: SessionPrincipalLike
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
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

function normalizeStatus(raw: unknown): MeshPeerStatus | undefined {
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

function isSelfPeerRecord(record: Record<string, unknown>, localNodeId?: string): boolean {
  if (
    record.isSelf === true
    || record.self === true
    || record.isLocal === true
    || record.local === true
    || record.role === 'self'
  ) {
    return true
  }
  if (!localNodeId) return false
  const nodeId = cleanString(record.nodeId ?? record.id ?? record.peerId, MAX_NODE_ID_LENGTH)
  return nodeId === localNodeId
}

/**
 * Parse live Host `/api/mesh/status` payloads into normalized `ExternalMeshPeerHint` entries.
 * Tolerates multiple Host envelope shapes and excludes the local self node cleanly.
 */
export function parseMeshStatusPeers(payload: unknown): readonly ExternalMeshPeerHint[] {
  let rawList: readonly unknown[] = []
  let localNodeId: string | undefined

  if (Array.isArray(payload)) {
    rawList = payload
  } else {
    const root = asRecord(payload)
    if (!root) return []
    const meshObj = asRecord(root.mesh)
    const dataObj = asRecord(root.data)
    const selfObj = asRecord(root.self) ?? asRecord(root.localNode) ?? asRecord(meshObj?.self)
    localNodeId = cleanString(
      root.localNodeId
        ?? root.selfNodeId
        ?? root.nodeId
        ?? meshObj?.localNodeId
        ?? meshObj?.nodeId
        ?? selfObj?.nodeId
        ?? selfObj?.id,
      MAX_NODE_ID_LENGTH,
    )
    const candidate = root.peers
      ?? root.nodes
      ?? root.devices
      ?? meshObj?.peers
      ?? meshObj?.nodes
      ?? dataObj?.peers
      ?? dataObj?.nodes
    if (Array.isArray(candidate)) rawList = candidate
  }

  const peers: ExternalMeshPeerHint[] = []
  const seen = new Set<string>()

  for (const entry of rawList) {
    const rec = asRecord(entry)
    if (!rec || isSelfPeerRecord(rec, localNodeId)) continue
    const nodeId = cleanString(rec.nodeId ?? rec.id ?? rec.peerId, MAX_NODE_ID_LENGTH)
    if (!nodeId || seen.has(nodeId)) continue
    seen.add(nodeId)

    const rawName = cleanString(
      rec.displayName ?? rec.name ?? rec.label ?? rec.nodeLabel ?? rec.hostname,
      MAX_DISPLAY_NAME_LENGTH,
    )
    const displayName = rawName && rawName !== nodeId ? rawName : undefined
    const groups = cleanGroups(rec.groups ?? rec.tags)
    const explicitAvailable = typeof rec.available === 'boolean'
      ? rec.available
      : typeof rec.connected === 'boolean'
      ? rec.connected
      : typeof rec.online === 'boolean'
      ? rec.online
      : undefined
    const rawStatus = normalizeStatus(rec.status ?? rec.state ?? rec.health ?? rec.connectionState)
    const status = rawStatus
      ?? (explicitAvailable === false ? 'offline' : explicitAvailable === true ? 'online' : undefined)
    const available = explicitAvailable ?? (status !== undefined ? status !== 'offline' : undefined)

    peers.push({
      nodeId,
      ...(displayName ? { displayName } : {}),
      ...(groups.length > 0 ? { groups } : {}),
      ...(status ? { status } : {}),
      ...(available !== undefined ? { available } : {}),
    })
  }

  return peers
}

/** Merge multiple external Mesh peer hint lists by `nodeId`, preferring explicit display names and live status. */
export function mergeExternalMeshPeerHints(
  ...sources: readonly (readonly ExternalMeshPeerHint[])[]
): readonly ExternalMeshPeerHint[] {
  const map = new Map<
    string,
    {
      readonly nodeId: string
      displayName?: string
      readonly groups: Set<string>
      status?: MeshPeerStatus
      available?: boolean
    }
  >()

  for (const list of sources) {
    for (const peer of list) {
      const nodeId = cleanString(peer.nodeId, MAX_NODE_ID_LENGTH)
      if (!nodeId) continue
      let entry = map.get(nodeId)
      if (!entry) {
        entry = { nodeId, groups: new Set<string>() }
        map.set(nodeId, entry)
      }
      if (peer.displayName && !entry.displayName) entry.displayName = peer.displayName
      if (peer.groups) {
        for (const group of peer.groups) entry.groups.add(group)
      }
      if (peer.status && !entry.status) entry.status = peer.status
      if (peer.available !== undefined && entry.available === undefined) entry.available = peer.available
    }
  }

  return [...map.values()].map(entry => ({
    nodeId: entry.nodeId,
    ...(entry.displayName ? { displayName: entry.displayName } : {}),
    ...(entry.groups.size > 0 ? { groups: [...entry.groups] } : {}),
    ...(entry.status ? { status: entry.status } : {}),
    ...(entry.available !== undefined ? { available: entry.available } : {}),
  }))
}

let cachedStatusPeers: readonly ExternalMeshPeerHint[] = []
let lastFetchedAt = 0
let inFlightFetch: Promise<readonly ExternalMeshPeerHint[]> | undefined
const statusSubscribers = new Set<() => void>()

function emitStatusPeers(next: readonly ExternalMeshPeerHint[]): void {
  const prevSig = JSON.stringify(cachedStatusPeers)
  const nextSig = JSON.stringify(next)
  cachedStatusPeers = next
  if (prevSig === nextSig) return
  for (const listener of [...statusSubscribers]) {
    try {
      listener()
    } catch { /* Isolate subscriber failures. */ }
  }
}

export function getCachedLiveMeshStatusPeers(): readonly ExternalMeshPeerHint[] {
  return cachedStatusPeers
}

export function subscribeLiveMeshStatusPeers(listener: () => void): () => void {
  statusSubscribers.add(listener)
  return () => {
    statusSubscribers.delete(listener)
  }
}

export function resetLiveMeshStatusPeersForTests(): void {
  cachedStatusPeers = []
  lastFetchedAt = 0
  inFlightFetch = undefined
}

function resolveTargetWindow(win?: Window | null): MeshStatusWindow | undefined {
  if (win !== undefined) return (win ?? undefined) as MeshStatusWindow | undefined
  return typeof window !== 'undefined' ? (window as MeshStatusWindow) : undefined
}

export function canFetchLiveMeshStatus(win?: Window | null): boolean {
  const target = resolveTargetWindow(win)
  if (!target) return false
  const fetchFn = target.fetch ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined)
  if (typeof fetchFn !== 'function') return false
  if (target.__cordisxSessionPrincipalV1?.mode === 'guest-readonly') return false
  const protocol = target.location?.protocol
  return protocol === 'http:' || protocol === 'https:'
}

/**
 * Lightweight, graceful-fallback read of `/api/mesh/status` so the Workspace Picker's Cloud tab
 * discovers all connected Mesh devices even before they have cached sessions.
 */
export async function fetchLiveMeshStatusPeers(options?: {
  readonly win?: Window | null
  readonly signal?: AbortSignal
  readonly force?: boolean
}): Promise<readonly ExternalMeshPeerHint[]> {
  if (!canFetchLiveMeshStatus(options?.win)) return cachedStatusPeers
  const now = Date.now()
  if (!options?.force && lastFetchedAt > 0 && now - lastFetchedAt < MESH_STATUS_CACHE_TTL_MS) {
    return cachedStatusPeers
  }
  if (!options?.force && inFlightFetch) return inFlightFetch

  const target = resolveTargetWindow(options?.win)
  const fetchFn = target && typeof target.fetch === 'function'
    ? target.fetch.bind(target)
    : typeof globalThis.fetch === 'function'
    ? globalThis.fetch.bind(globalThis)
    : undefined
  if (!fetchFn) return cachedStatusPeers

  let run: Promise<readonly ExternalMeshPeerHint[]> | undefined
  run = (async (): Promise<readonly ExternalMeshPeerHint[]> => {
    try {
      const response = await fetchFn('/api/mesh/status', {
        credentials: 'same-origin',
        ...(options?.signal ? { signal: options.signal } : {}),
      })
      if (!response.ok) {
        lastFetchedAt = Date.now()
        return cachedStatusPeers
      }
      const payload = await response.json()
      const parsed = parseMeshStatusPeers(payload)
      lastFetchedAt = Date.now()
      emitStatusPeers(parsed)
      return parsed
    } catch {
      return cachedStatusPeers
    } finally {
      if (inFlightFetch === run) inFlightFetch = undefined
    }
  })()

  inFlightFetch = run
  return run
}

/**
 * Lightweight React hook subscribing to live `/api/mesh/status` peer health snapshots
 * (no-ops cleanly in non-HTTP/SSR/guest environments).
 */
export function useLiveMeshStatusPeers(enabled: boolean): readonly ExternalMeshPeerHint[] {
  const [statusPeers, setStatusPeers] = useState<readonly ExternalMeshPeerHint[]>(getCachedLiveMeshStatusPeers)

  useEffect(() => {
    setStatusPeers(getCachedLiveMeshStatusPeers())
    return subscribeLiveMeshStatusPeers(() => {
      setStatusPeers(getCachedLiveMeshStatusPeers())
    })
  }, [])

  useEffect(() => {
    if (!enabled) return
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined
    const refresh = () => {
      void fetchLiveMeshStatusPeers({
        ...(controller ? { signal: controller.signal } : {}),
      })
    }
    refresh()
    if (typeof window !== 'undefined') {
      window.addEventListener('cordisx:reconnected', refresh)
      window.addEventListener('online', refresh)
    }
    return () => {
      controller?.abort()
      if (typeof window !== 'undefined') {
        window.removeEventListener('cordisx:reconnected', refresh)
        window.removeEventListener('online', refresh)
      }
    }
  }, [enabled])

  return statusPeers
}

/**
 * React hook combining connected Mesh peer hints from both the Host `mesh:device` sidebar filter
 * contribution and lightweight `/api/mesh/status` revalidation.
 */
export function useLiveExternalMeshPeers(input: {
  readonly t: Copy
  readonly sessions: readonly CordisXSessionSummary[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly enabled: boolean
  readonly registry?: ConversationsSidebarFilterRegistryService
}): readonly ExternalMeshPeerHint[] {
  const { t, sessions, models, runtimeTargets, enabled, registry } = input
  const effectiveRegistry = registry ?? getDefaultConversationSidebarFilterRegistry()
  const [revision, setRevision] = useState(0)
  const [statusPeers, setStatusPeers] = useState<readonly ExternalMeshPeerHint[]>(getCachedLiveMeshStatusPeers)

  useEffect(() => effectiveRegistry.subscribe(() => setRevision(r => r + 1)), [effectiveRegistry])

  const meshFilterContribution = effectiveRegistry.get(MESH_DEVICE_SIDEBAR_FILTER_ID)
  const contributionSubscribe = meshFilterContribution?.subscribe

  useEffect(() => {
    if (typeof contributionSubscribe !== 'function') return
    try {
      const unsub = contributionSubscribe(() => setRevision(r => r + 1))
      return typeof unsub === 'function' ? unsub : undefined
    } catch {
      return undefined
    }
  }, [contributionSubscribe])

  useEffect(() => {
    setStatusPeers(getCachedLiveMeshStatusPeers())
    return subscribeLiveMeshStatusPeers(() => {
      setStatusPeers(getCachedLiveMeshStatusPeers())
    })
  }, [])

  useEffect(() => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined
    const refresh = () => {
      void fetchLiveMeshStatusPeers({
        force: enabled,
        ...(controller ? { signal: controller.signal } : {}),
      })
    }
    refresh()
    if (enabled && typeof window !== 'undefined') {
      window.addEventListener('cordisx:reconnected', refresh)
      window.addEventListener('online', refresh)
    }
    return () => {
      controller?.abort()
      if (enabled && typeof window !== 'undefined') {
        window.removeEventListener('cordisx:reconnected', refresh)
        window.removeEventListener('online', refresh)
      }
    }
  }, [enabled])

  const locale = resolveSidebarFilterLocale(t)

  const sidebarFilterPeers = useMemo<readonly ExternalMeshPeerHint[]>(() => {
    void revision
    if (!meshFilterContribution) return []
    const ctx: SidebarFilterCatalogContext = {
      locale,
      sessions,
      models,
      runtimeTargets,
      searchTerm: '',
    }
    const options = resolveSidebarFilterOptions(meshFilterContribution, ctx)
    return extractExternalMeshPeersFromFilterOptions(options)
  }, [meshFilterContribution, revision, locale, sessions, models, runtimeTargets])

  return useMemo(
    () => mergeExternalMeshPeerHints(sidebarFilterPeers, statusPeers),
    [sidebarFilterPeers, statusPeers],
  )
}

/**
 * Resolve a ChatPane session's Mesh peer metadata and live availability using
 * the same Host `mesh:device` + `/api/mesh/status` authority as ConversationList.
 */
export function useChatSessionMeshPeer(input: {
  readonly t: Copy
  readonly target: { readonly providerId: string; readonly remoteSessionId?: string }
  readonly chat?: MeshSessionLike
  readonly targets?: readonly RuntimeTarget[]
  readonly models?: readonly CordisXModelDescriptor[]
  readonly sessions?: readonly CordisXSessionSummary[]
  readonly registry?: ConversationsSidebarFilterRegistryService
}): { readonly peer?: MeshPeerDescriptor; readonly offline: boolean } {
  const externalPeers = useLiveExternalMeshPeers({
    t: input.t,
    sessions: input.sessions ?? [],
    models: input.models ?? [],
    runtimeTargets: input.targets ?? [],
    enabled: isMeshProviderId(input.target.providerId) || isMeshProviderId(input.chat?.ref.providerId),
    ...(input.registry ? { registry: input.registry } : {}),
  })
  return resolveChatSessionMeshPeer({
    target: input.target,
    chat: input.chat,
    targets: input.targets,
    models: input.models,
    sessions: input.sessions,
    externalPeers,
  })
}
