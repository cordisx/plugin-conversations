import type { CordisXModelDescriptor, CordisXSessionSummary, CordisXTurnProjection } from 'cordisx/contracts'
import { type ArchivedMutationTracker, isLocalArchivedRecord } from './archived-sessions.js'
import type { LinkedContinuationEdge } from './continuation-chain.js'
import type {
  NativeGroupDescriptor,
  NativeProjectDescriptor,
  PaginatedSessionProjection,
} from './native-session-metadata.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { OrganizationState } from './organization.js'
import type { ModelPreferencesState } from './model-preferences.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { key, type Ref } from './session.js'
import { reconcileHostTurns } from './turn-reconciliation.js'

export const CATALOG_PAGE_LIMIT = 30
export const CHAT_TURNS_PAGE_LIMIT = 20

const CATALOG_STORAGE_PREFIX = 'cordisx.conversations.swr.catalog.v1:'
const CHATS_STORAGE_PREFIX = 'cordisx.conversations.swr.chats.v1:'
const MODEL_PREFERENCES_STORAGE_KEY = 'cordisx.conversations.model-preferences.v1'
const MODEL_PINNED_FEATURE = 'model-pinned/v1'
const MODEL_FAVORITE_FEATURE = 'model-favorite/v1'
const MAX_CACHED_SESSIONS = 80
const MAX_PERSISTED_RUNTIME_TARGETS = 120
const MAX_PERSISTED_MODELS = 160
const MAX_MEMORY_CHATS = 24
const MAX_PERSISTED_CHATS = 8
const MAX_PERSISTED_CHAT_TURNS = 20
const MAX_PERSISTED_TIMELINE_INDEX_TURNS = 300
const MAX_PERSISTED_ITEM_CHARS = 8_000
const MAX_PERSISTED_CHATS_JSON_CHARS = 240_000

export type CachedCatalogSnapshot = {
  readonly sessions: readonly CordisXSessionSummary[]
  readonly archivedCatalogSessions: readonly CordisXSessionSummary[]
  readonly nextCursor?: string
  readonly ungroupedCount?: number
  readonly nativeGroups: readonly NativeGroupDescriptor[]
  readonly nativeProjects: readonly NativeProjectDescriptor[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly knownContinuationLinks?: readonly LinkedContinuationEdge[]
  readonly org?: OrganizationState
  readonly catalogLoaded: boolean
  readonly updatedAt: number
}

type PersistedChatRecord = {
  readonly canonicalKey: string
  readonly projection: PaginatedSessionProjection
  readonly updatedAt: number
}

const memoryCatalogByHost = new Map<string, CachedCatalogSnapshot>()
const memoryChatsByHost = new Map<string, Map<string, PersistedChatRecord>>()

function safeStorage(): Storage | undefined {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) return undefined
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

function normalizeHostScope(hostId?: string): string {
  const clean = hostId?.trim()
  return clean && clean.length <= 128 ? clean : 'default'
}

function boundCachedSessions(
  sessions: readonly CordisXSessionSummary[],
  org?: OrganizationState,
): readonly CordisXSessionSummary[] {
  if (sessions.length <= MAX_CACHED_SESSIONS) return sessions
  const pinned: CordisXSessionSummary[] = []
  const regular: CordisXSessionSummary[] = []
  for (const s of sessions) {
    const canonical = key(s.ref)
    const userPin = org?.sessions[canonical]?.pinned
    const isPinned = userPin ?? readNativeSessionMetadata(s).pinned
    if (isPinned) pinned.push(s)
    else regular.push(s)
  }
  const budget = Math.max(0, MAX_CACHED_SESSIONS - pinned.length)
  return [...pinned.slice(0, MAX_CACHED_SESSIONS), ...regular.slice(0, budget)]
}

export function readCachedCatalogSnapshot(hostId?: string): CachedCatalogSnapshot | undefined {
  const scope = normalizeHostScope(hostId)
  const mem = memoryCatalogByHost.get(scope)
  if (mem) return mem
  const storage = safeStorage()
  if (!storage) return undefined
  try {
    const raw = storage.getItem(CATALOG_STORAGE_PREFIX + scope)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<CachedCatalogSnapshot>
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) return undefined
    const snapshot: CachedCatalogSnapshot = {
      sessions: parsed.sessions,
      archivedCatalogSessions: Array.isArray(parsed.archivedCatalogSessions) ? parsed.archivedCatalogSessions : [],
      ...(typeof parsed.nextCursor === 'string' && parsed.nextCursor ? { nextCursor: parsed.nextCursor } : {}),
      ...(typeof parsed.ungroupedCount === 'number' && Number.isFinite(parsed.ungroupedCount)
          && parsed.ungroupedCount >= 0
        ? { ungroupedCount: Math.floor(parsed.ungroupedCount) }
        : {}),
      nativeGroups: Array.isArray(parsed.nativeGroups) ? parsed.nativeGroups : [],
      nativeProjects: Array.isArray(parsed.nativeProjects) ? parsed.nativeProjects : [],
      models: Array.isArray(parsed.models) ? parsed.models : [],
      runtimeTargets: Array.isArray(parsed.runtimeTargets) ? parsed.runtimeTargets : [],
      ...(Array.isArray(parsed.knownContinuationLinks)
        ? { knownContinuationLinks: parsed.knownContinuationLinks }
        : {}),
      ...(parsed.org && typeof parsed.org === 'object' ? { org: parsed.org } : {}),
      catalogLoaded: parsed.catalogLoaded === true,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    }
    memoryCatalogByHost.set(scope, snapshot)
    return snapshot
  } catch {
    return undefined
  }
}

function readStoredModelPrefs(): ModelPreferencesState | undefined {
  const storage = safeStorage()
  if (!storage) return undefined
  try {
    const raw = storage.getItem(MODEL_PREFERENCES_STORAGE_KEY)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<ModelPreferencesState>
    if (!parsed || typeof parsed !== 'object') return undefined
    return {
      pinned: parsed.pinned && typeof parsed.pinned === 'object' ? parsed.pinned : {},
      pinnedOrder: Array.isArray(parsed.pinnedOrder) ? parsed.pinnedOrder : [],
      hidden: Array.isArray(parsed.hidden) ? parsed.hidden : [],
    }
  } catch {
    return undefined
  }
}

function isPrioritizedCachedModel(
  model: Pick<CordisXModelDescriptor, 'ref' | 'features'>,
  prefs?: ModelPreferencesState,
): boolean {
  const k = JSON.stringify([model.ref.providerId.trim(), model.ref.modelId.trim()])
  const override = prefs?.pinned[k]
  if (override !== undefined) return override === true
  const features = model.features
  return Array.isArray(features)
    && (features.includes(MODEL_PINNED_FEATURE) || features.includes(MODEL_FAVORITE_FEATURE))
}

/**
 * Bound persisted runtime targets without dropping any runtime: round-robin across
 * distinct `runtimeId` buckets (default and pinned/favorited models first per runtime)
 * so cold SWR hydration always surfaces every ready runtime and prioritized models.
 */
export function boundPersistedRuntimeTargets(
  targets: readonly RuntimeTarget[],
  max = MAX_PERSISTED_RUNTIME_TARGETS,
  prefs?: ModelPreferencesState,
): readonly RuntimeTarget[] {
  if (targets.length <= max) return targets
  const resolvedPrefs = prefs ?? readStoredModelPrefs()
  const buckets = new Map<
    string,
    {
      readonly defaults: RuntimeTarget[]
      readonly pinned: RuntimeTarget[]
      readonly regular: RuntimeTarget[]
    }
  >()
  for (const target of targets) {
    const id = target.runtimeId || 'unknown'
    let bucket = buckets.get(id)
    if (!bucket) {
      bucket = { defaults: [], pinned: [], regular: [] }
      buckets.set(id, bucket)
    }
    if (target.model.isDefault) bucket.defaults.push(target)
    else if (isPrioritizedCachedModel(target.model, resolvedPrefs)) bucket.pinned.push(target)
    else bucket.regular.push(target)
  }
  const queues = [...buckets.values()].map(bucket => [...bucket.defaults, ...bucket.pinned, ...bucket.regular])
  const selected: RuntimeTarget[] = []
  let index = 0
  while (selected.length < max) {
    let progressed = false
    for (const queue of queues) {
      if (index < queue.length) {
        selected.push(queue[index]!)
        progressed = true
        if (selected.length >= max) break
      }
    }
    if (!progressed) break
    index += 1
  }
  return selected
}

function boundPersistedModels(
  models: readonly CordisXModelDescriptor[],
  persistedTargets: readonly RuntimeTarget[],
  max = MAX_PERSISTED_MODELS,
  prefs?: ModelPreferencesState,
): readonly CordisXModelDescriptor[] {
  if (models.length <= max) return models
  const resolvedPrefs = prefs ?? readStoredModelPrefs()
  const seen = new Set<string>()
  const result: CordisXModelDescriptor[] = []
  const pushModel = (model: CordisXModelDescriptor) => {
    const k = JSON.stringify([model.hostId, model.ref.providerId, model.ref.modelId])
    if (seen.has(k) || result.length >= max) return
    seen.add(k)
    result.push(model)
  }
  for (const target of persistedTargets) pushModel(target.model)
  for (const model of models) {
    if (result.length >= max) break
    if (model.isDefault || isPrioritizedCachedModel(model, resolvedPrefs)) pushModel(model)
  }
  for (const model of models) {
    if (result.length >= max) break
    pushModel(model)
  }
  return result
}

export function writeCachedCatalogSnapshot(
  hostId: string | undefined,
  patch: Partial<CachedCatalogSnapshot>,
): CachedCatalogSnapshot {
  const scope = normalizeHostScope(hostId)
  const current = readCachedCatalogSnapshot(scope) ?? {
    sessions: [],
    archivedCatalogSessions: [],
    nativeGroups: [],
    nativeProjects: [],
    models: [],
    runtimeTargets: [],
    catalogLoaded: false,
    updatedAt: 0,
  }
  const nextOrg = patch.org ?? current.org
  const rawSessions = patch.sessions ?? current.sessions
  const hasNextCursorKey = Object.hasOwn(patch, 'nextCursor')
  const nextCursor = hasNextCursorKey ? patch.nextCursor : current.nextCursor
  const hasUngroupedKey = Object.hasOwn(patch, 'ungroupedCount')
  const ungroupedCount = hasUngroupedKey ? patch.ungroupedCount : current.ungroupedCount
  const allModels = patch.models ?? current.models
  const allRuntimeTargets = patch.runtimeTargets ?? current.runtimeTargets
  const nextKnownLinks = patch.knownContinuationLinks ?? current.knownContinuationLinks
  const next: CachedCatalogSnapshot = {
    sessions: boundCachedSessions(rawSessions, nextOrg),
    archivedCatalogSessions: (patch.archivedCatalogSessions ?? current.archivedCatalogSessions).slice(0, 60),
    ...(nextCursor ? { nextCursor } : {}),
    ...(ungroupedCount !== undefined ? { ungroupedCount } : {}),
    nativeGroups: (patch.nativeGroups ?? current.nativeGroups).slice(0, 256),
    nativeProjects: (patch.nativeProjects ?? current.nativeProjects).slice(0, 256),
    models: allModels,
    runtimeTargets: allRuntimeTargets,
    ...(nextKnownLinks && nextKnownLinks.length > 0 ? { knownContinuationLinks: nextKnownLinks.slice(-128) } : {}),
    ...(nextOrg ? { org: nextOrg } : {}),
    catalogLoaded: patch.catalogLoaded ?? current.catalogLoaded,
    updatedAt: Date.now(),
  }
  memoryCatalogByHost.set(scope, next)
  const storage = safeStorage()
  if (storage) {
    const persistedTargets = boundPersistedRuntimeTargets(allRuntimeTargets)
    const persistedModels = boundPersistedModels(allModels, persistedTargets)
    const persistedSnapshot: CachedCatalogSnapshot = {
      ...next,
      models: persistedModels,
      runtimeTargets: persistedTargets,
    }
    try {
      storage.setItem(CATALOG_STORAGE_PREFIX + scope, JSON.stringify(persistedSnapshot))
    } catch {
      /* Storage quota full or disabled; memory SWR cache stays warm. */
    }
  }
  return next
}

function ensureHostChatMap(scope: string): Map<string, PersistedChatRecord> {
  let map = memoryChatsByHost.get(scope)
  if (map) return map
  map = new Map()
  const storage = safeStorage()
  if (storage) {
    try {
      const raw = storage.getItem(CHATS_STORAGE_PREFIX + scope)
      if (raw) {
        const parsed = JSON.parse(raw) as PersistedChatRecord[]
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (
              entry && typeof entry.canonicalKey === 'string' && entry.projection
              && Array.isArray(entry.projection.turns)
            ) {
              map.set(entry.canonicalKey, entry)
            }
          }
        }
      }
    } catch {
      /* Ignore corrupted persisted cache. */
    }
  }
  memoryChatsByHost.set(scope, map)
  return map
}

const MAX_PERSISTED_CONTEXT_SOURCE_CHARS = 4_000

function compactContextSourcesForPersistence(
  sources: PaginatedSessionProjection['contextSources'],
): PaginatedSessionProjection['contextSources'] {
  if (!Array.isArray(sources) || sources.length === 0) return undefined
  return sources.map(item =>
    typeof item.content === 'string' && item.content.length > MAX_PERSISTED_CONTEXT_SOURCE_CHARS
      ? {
        ...item,
        content: `${item.content.slice(0, MAX_PERSISTED_CONTEXT_SOURCE_CHARS)}…`,
        truncated: true,
      }
      : item
  )
}

function compactProjectionForStorage(projection: PaginatedSessionProjection): PaginatedSessionProjection {
  const recentTurns = projection.turns.slice(-MAX_PERSISTED_CHAT_TURNS).map((turn): CordisXTurnProjection => ({
    ...turn,
    items: turn.items.map(item =>
      typeof item.text === 'string' && item.text.length > MAX_PERSISTED_ITEM_CHARS
        ? { ...item, text: item.text.slice(0, MAX_PERSISTED_ITEM_CHARS) + '…' }
        : item
    ),
  }))
  const trimmedOlder = projection.turns.length > MAX_PERSISTED_CHAT_TURNS
  const persistedTimelineIndex = projection.timelineIndex
    ? {
      totalTurns: projection.timelineIndex.totalTurns,
      turns: projection.timelineIndex.turns.length > MAX_PERSISTED_TIMELINE_INDEX_TURNS
        ? projection.timelineIndex.turns.slice(-MAX_PERSISTED_TIMELINE_INDEX_TURNS)
        : projection.timelineIndex.turns,
    }
    : undefined
  const persistedContextSources = compactContextSourcesForPersistence(projection.contextSources)
  return {
    ...projection,
    turns: recentTurns,
    hasOlderTurns: projection.hasOlderTurns || trimmedOlder,
    ...(persistedTimelineIndex ? { timelineIndex: persistedTimelineIndex } : {}),
    ...(persistedContextSources ? { contextSources: persistedContextSources } : {}),
  }
}

export function readCachedSessionProjection(
  hostId: string | undefined,
  ref: Ref,
): PaginatedSessionProjection | undefined {
  const scope = normalizeHostScope(hostId)
  const map = ensureHostChatMap(scope)
  const canonical = key(ref)
  const hit = map.get(canonical)
  if (!hit) return undefined
  if (
    hit.projection.ref.providerId !== ref.providerId
    || hit.projection.ref.remoteSessionId !== ref.remoteSessionId
  ) {
    return undefined
  }
  const pendingQuestions = Reflect.get(hit.projection, 'pendingQuestions')
  const turns = reconcileHostTurns(
    hit.projection.turns,
    Array.isArray(pendingQuestions) ? pendingQuestions : undefined,
  )
  return turns === hit.projection.turns ? hit.projection : { ...hit.projection, turns }
}

export function writeCachedSessionProjection(
  hostId: string | undefined,
  projection: PaginatedSessionProjection,
): void {
  const scope = normalizeHostScope(hostId)
  const map = ensureHostChatMap(scope)
  const canonical = key(projection.ref)
  map.delete(canonical)
  map.set(canonical, {
    canonicalKey: canonical,
    projection,
    updatedAt: Date.now(),
  })
  while (map.size > MAX_MEMORY_CHATS) {
    const oldestKey = map.keys().next().value
    if (oldestKey === undefined) break
    map.delete(oldestKey)
  }
  const storage = safeStorage()
  if (!storage) return
  try {
    const persistedCandidates = [...map.values()]
      .slice(-MAX_PERSISTED_CHATS)
      .map(entry => ({
        ...entry,
        projection: compactProjectionForStorage(entry.projection),
      }))
    while (persistedCandidates.length > 0) {
      const serialized = JSON.stringify(persistedCandidates)
      if (serialized.length <= MAX_PERSISTED_CHATS_JSON_CHARS || persistedCandidates.length === 1) {
        if (serialized.length <= MAX_PERSISTED_CHATS_JSON_CHARS) {
          storage.setItem(CHATS_STORAGE_PREFIX + scope, serialized)
        }
        break
      }
      persistedCandidates.shift()
    }
  } catch {
    /* Storage quota full; memory LRU remains warm. */
  }
}

/** Merge prepended older turns with a fresh latest-turns window without duplicating turn IDs or ghost echoes. */
export function mergePaginatedTurns(
  olderTurns: readonly CordisXTurnProjection[],
  latestTurns: readonly CordisXTurnProjection[],
  pendingQuestions?: readonly unknown[],
): readonly CordisXTurnProjection[] {
  if (olderTurns.length === 0) return reconcileHostTurns(latestTurns, pendingQuestions)
  const latestIds = new Set(latestTurns.map(turn => turn.id))
  const uniqueOlder = olderTurns.filter(turn => !latestIds.has(turn.id))
  const combined = uniqueOlder.length > 0 ? [...uniqueOlder, ...latestTurns] : latestTurns
  return reconcileHostTurns(combined, pendingQuestions)
}

export function areJsonValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

function sessionFingerprint(session: CordisXSessionSummary): string {
  const native = readNativeSessionMetadata(session)
  const rec = session as unknown as Record<string, unknown>
  return JSON.stringify([
    key(session.ref),
    session.hostId,
    session.title ?? '',
    session.state,
    session.cwd ?? '',
    session.updatedAt ?? '',
    session.createdAt ?? '',
    session.model.providerId,
    session.model.modelId,
    rec.activeTurn === true,
    rec.pendingApproval === true,
    rec.runState ?? '',
    rec.lastTurnState ?? '',
    rec.connectionState ?? '',
    native.runtimeId ?? '',
    native.runtimeLabel ?? '',
    native.pinned,
    native.pinnedOrder ?? null,
    native.archived,
    native.projectId ?? '',
    native.projectName ?? '',
    native.groupId ?? '',
    native.groupName ?? '',
    native.groupOrder ?? null,
    native.preview ?? '',
    rec.continuationEvents ?? null,
  ])
}

export function areSessionListsEquivalent(
  a: readonly CordisXSessionSummary[],
  b: readonly CordisXSessionSummary[],
): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (sessionFingerprint(a[i]!) !== sessionFingerprint(b[i]!)) return false
  }
  return true
}

export function filterActiveCatalogRows(
  catalogSessions: readonly CordisXSessionSummary[],
  archivedNow: OrganizationState['archivedSessions'] | undefined,
  archiveGuard: ArchivedMutationTracker,
  catalogToken: ReturnType<ArchivedMutationTracker['captureSnapshot']>,
): readonly CordisXSessionSummary[] {
  const activeCatalog = catalogSessions.filter(s => !readNativeSessionMetadata(s).archived)
  if (!archivedNow) return activeCatalog
  return activeCatalog.filter(s => {
    const record = archivedNow[key(s.ref)]
    if (!record) return true
    if (isLocalArchivedRecord(record)) return false
    return !archiveGuard.isStaleForSession(s.ref, catalogToken)
  })
}

export function resetConversationSwrCacheForTests(): void {
  memoryCatalogByHost.clear()
  memoryChatsByHost.clear()
  const storage = safeStorage()
  if (!storage) return
  try {
    for (const k of Object.keys(storage)) {
      if (k.startsWith(CATALOG_STORAGE_PREFIX) || k.startsWith(CHATS_STORAGE_PREFIX)) {
        storage.removeItem(k)
      }
    }
  } catch {
    /* Ignore in restricted environments. */
  }
}
