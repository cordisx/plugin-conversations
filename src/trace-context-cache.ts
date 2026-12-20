import type { CordisXTurnProjection } from 'cordisx/contracts'
import { parseSessionTimelineIndex, type SessionTimelineIndex, type TimelineTurnIndexEntry } from './timeline-index.js'

const TIMELINE_INDEX_STORAGE_PREFIX = 'cordisx.conversations.timeline-index.v1:'
const MAX_PERSISTED_TIMELINE_SESSIONS = 20
const MAX_PERSISTED_TIMELINE_TURNS_PER_SESSION = 2000
const MAX_PERSISTED_TIMELINE_JSON_CHARS = 360_000
const MAX_MEMORY_TIMELINE_SESSIONS = 32

const MAX_MEMORY_TURN_CACHE_SESSIONS = 16
const MAX_CACHED_TURNS_PER_SESSION = 300

type PersistedTimelineIndexRecord = {
  readonly sessionKey: string
  readonly index: SessionTimelineIndex
  readonly updatedAt: number
}

const memoryTimelineIndexByHost = new Map<string, Map<string, PersistedTimelineIndexRecord>>()
const memoryCompletedTurnsBySession = new Map<string, Map<string, CordisXTurnProjection>>()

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

function hasContextMetricsOnEntry(entry: TimelineTurnIndexEntry): boolean {
  return (
    entry.activeContextTokens !== undefined
    || entry.contextWindow !== undefined
    || entry.isCompaction === true
    || (entry.compactionCount !== undefined && entry.compactionCount > 0)
  )
}

function compactTimelineIndexForStorage(index: SessionTimelineIndex): SessionTimelineIndex {
  const boundedTurns = index.turns.length > MAX_PERSISTED_TIMELINE_TURNS_PER_SESSION
    ? index.turns.slice(-MAX_PERSISTED_TIMELINE_TURNS_PER_SESSION)
    : index.turns
  return {
    totalTurns: Math.max(index.totalTurns, boundedTurns.length),
    turns: boundedTurns.map(entry => ({
      index: entry.index,
      ...(entry.turnId ? { turnId: entry.turnId } : {}),
      ...(entry.messageId ? { messageId: entry.messageId } : {}),
      preview: entry.preview,
      ...(entry.timestamp ? { timestamp: entry.timestamp } : {}),
      ...(entry.cursor ? { cursor: entry.cursor } : {}),
      ...(entry.activeContextTokens !== undefined ? { activeContextTokens: entry.activeContextTokens } : {}),
      ...(entry.contextWindow !== undefined ? { contextWindow: entry.contextWindow } : {}),
      ...(entry.isCompaction ? { isCompaction: true } : {}),
      ...(entry.compactionCount !== undefined ? { compactionCount: entry.compactionCount } : {}),
    })),
  }
}

function ensureHostTimelineMap(scope: string): Map<string, PersistedTimelineIndexRecord> {
  let map = memoryTimelineIndexByHost.get(scope)
  if (map) return map
  map = new Map()
  const storage = safeStorage()
  if (storage) {
    try {
      const raw = storage.getItem(TIMELINE_INDEX_STORAGE_PREFIX + scope)
      if (raw) {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue
            const rec = item as Partial<PersistedTimelineIndexRecord>
            if (typeof rec.sessionKey !== 'string' || !rec.sessionKey) continue
            const index = parseSessionTimelineIndex(rec.index)
            if (!index) continue
            map.set(rec.sessionKey, {
              sessionKey: rec.sessionKey,
              index,
              updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0,
            })
          }
        }
      }
    } catch {
      /* Ignore corrupted persisted timeline cache. */
    }
  }
  memoryTimelineIndexByHost.set(scope, map)
  return map
}

function persistHostTimelineMap(scope: string, map: Map<string, PersistedTimelineIndexRecord>): void {
  const storage = safeStorage()
  if (!storage) return
  try {
    const candidates = [...map.values()]
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(-MAX_PERSISTED_TIMELINE_SESSIONS)
      .map(entry => ({
        sessionKey: entry.sessionKey,
        index: compactTimelineIndexForStorage(entry.index),
        updatedAt: entry.updatedAt,
      }))
    while (candidates.length > 0) {
      const serialized = JSON.stringify(candidates)
      if (serialized.length <= MAX_PERSISTED_TIMELINE_JSON_CHARS) {
        storage.setItem(TIMELINE_INDEX_STORAGE_PREFIX + scope, serialized)
        return
      }
      candidates.shift()
    }
    storage.removeItem(TIMELINE_INDEX_STORAGE_PREFIX + scope)
  } catch {
    /* Storage quota full or unavailable; in-memory cache stays warm. */
  }
}

/**
 * Merge an incoming `timelineIndex` with a previously cached one so optional context metrics
 * (`activeContextTokens`, `contextWindow`, `isCompaction`, `compactionCount`) observed earlier
 * are preserved if a subsequent partial/live refresh omits them.
 */
function mergeCachedAndIncomingIndex(
  prev: SessionTimelineIndex | undefined,
  incoming: SessionTimelineIndex,
): SessionTimelineIndex {
  if (!prev || prev.turns.length === 0) return incoming
  const prevByTurnId = new Map<string, TimelineTurnIndexEntry>()
  for (const entry of prev.turns) {
    if (entry.turnId) prevByTurnId.set(entry.turnId, entry)
  }
  let enriched = false
  const mergedTurns = incoming.turns.map(entry => {
    const old = entry.turnId ? prevByTurnId.get(entry.turnId) : undefined
    if (!old) return entry
    const activeContextTokens = entry.activeContextTokens ?? old.activeContextTokens
    const contextWindow = entry.contextWindow ?? old.contextWindow
    const compactionCount = entry.compactionCount ?? old.compactionCount
    const isCompaction = entry.isCompaction === true || old.isCompaction === true
    const cursor = entry.cursor ?? old.cursor
    const timestamp = entry.timestamp ?? old.timestamp
    const preview = entry.preview || old.preview
    if (
      activeContextTokens === entry.activeContextTokens
      && contextWindow === entry.contextWindow
      && compactionCount === entry.compactionCount
      && Boolean(isCompaction) === Boolean(entry.isCompaction)
      && cursor === entry.cursor
      && timestamp === entry.timestamp
      && preview === entry.preview
    ) {
      return entry
    }
    enriched = true
    return {
      ...entry,
      preview,
      ...(timestamp ? { timestamp } : {}),
      ...(cursor ? { cursor } : {}),
      ...(activeContextTokens !== undefined ? { activeContextTokens } : {}),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(isCompaction ? { isCompaction: true } : {}),
      ...(compactionCount !== undefined ? { compactionCount } : {}),
    }
  })
  const totalTurns = Math.max(incoming.totalTurns, mergedTurns.length)
  if (!enriched && totalTurns === incoming.totalTurns) return incoming
  return { totalTurns, turns: mergedTurns }
}

/** Read a lightweight persisted `timelineIndex` for `sessionKey` from memory or bounded `localStorage`. */
export function readCachedTimelineIndex(
  hostId: string | undefined,
  sessionKey: string,
): SessionTimelineIndex | undefined {
  if (!sessionKey) return undefined
  const scope = normalizeHostScope(hostId)
  const map = ensureHostTimelineMap(scope)
  const hit = map.get(sessionKey)
  if (!hit) return undefined
  // Touch LRU recency in memory.
  map.delete(sessionKey)
  map.set(sessionKey, hit)
  return hit.index
}

/** Persist a lightweight `timelineIndex` for `sessionKey` (bounded to 20 sessions in `localStorage`). */
export function writeCachedTimelineIndex(
  hostId: string | undefined,
  sessionKey: string,
  index: SessionTimelineIndex,
): SessionTimelineIndex {
  if (!sessionKey || index.turns.length === 0) return index
  const scope = normalizeHostScope(hostId)
  const map = ensureHostTimelineMap(scope)
  const prev = map.get(sessionKey)?.index
  const merged = mergeCachedAndIncomingIndex(prev, index)
  map.delete(sessionKey)
  map.set(sessionKey, {
    sessionKey,
    index: merged,
    updatedAt: Date.now(),
  })
  while (map.size > MAX_MEMORY_TIMELINE_SESSIONS) {
    const oldestKey = map.keys().next().value
    if (oldestKey === undefined) break
    map.delete(oldestKey)
  }
  persistHostTimelineMap(scope, map)
  return merged
}

/** Return true if any entry in `index` carries lightweight context metrics. */
export function timelineIndexHasContextMetrics(index: SessionTimelineIndex | undefined): boolean {
  if (!index || index.turns.length === 0) return false
  return index.turns.some(hasContextMetricsOnEntry)
}

function touchTurnCacheSession(sessionKey: string): Map<string, CordisXTurnProjection> {
  let map = memoryCompletedTurnsBySession.get(sessionKey)
  if (map) {
    memoryCompletedTurnsBySession.delete(sessionKey)
    memoryCompletedTurnsBySession.set(sessionKey, map)
    return map
  }
  map = new Map()
  memoryCompletedTurnsBySession.set(sessionKey, map)
  while (memoryCompletedTurnsBySession.size > MAX_MEMORY_TURN_CACHE_SESSIONS) {
    const oldestKey = memoryCompletedTurnsBySession.keys().next().value
    if (oldestKey === undefined) break
    memoryCompletedTurnsBySession.delete(oldestKey)
  }
  return map
}

/**
 * Cache immutable (non-`in-progress`) turns in memory per session so switching tabs/views
 * or revisiting historical turns renders immediately without re-fetching.
 */
export function cacheCompletedTurns(
  sessionKey: string,
  turns: readonly CordisXTurnProjection[],
): number {
  if (!sessionKey || turns.length === 0) return 0
  const map = touchTurnCacheSession(sessionKey)
  let stored = 0
  for (const turn of turns) {
    if (!turn.id || turn.state === 'in-progress') continue
    map.delete(turn.id)
    map.set(turn.id, turn)
    stored += 1
  }
  while (map.size > MAX_CACHED_TURNS_PER_SESSION) {
    const oldestId = map.keys().next().value
    if (oldestId === undefined) break
    map.delete(oldestId)
  }
  return stored
}

/** Retrieve a single previously loaded completed turn from the in-memory session cache. */
export function getCachedCompletedTurn(
  sessionKey: string,
  turnId: string,
): CordisXTurnProjection | undefined {
  if (!sessionKey || !turnId) return undefined
  const map = memoryCompletedTurnsBySession.get(sessionKey)
  if (!map) return undefined
  const hit = map.get(turnId)
  if (!hit) return undefined
  map.delete(turnId)
  map.set(turnId, hit)
  return hit
}

const EMPTY_TURN_MAP: ReadonlyMap<string, CordisXTurnProjection> = new Map()

/** Read the full in-memory completed-turns map for `sessionKey` (never mutates). */
export function getCachedCompletedTurnsMap(
  sessionKey: string,
): ReadonlyMap<string, CordisXTurnProjection> {
  if (!sessionKey) return EMPTY_TURN_MAP
  return memoryCompletedTurnsBySession.get(sessionKey) ?? EMPTY_TURN_MAP
}

/** Return true if every turn ID in `turnIds` is already present in `loadedIds` or the session turn cache. */
export function areTurnsCached(
  sessionKey: string,
  turnIds: readonly string[],
  loadedIds?: ReadonlySet<string>,
): boolean {
  if (turnIds.length === 0) return true
  const cached = memoryCompletedTurnsBySession.get(sessionKey)
  for (const id of turnIds) {
    if (loadedIds?.has(id)) continue
    if (!cached?.has(id)) return false
  }
  return true
}

/** Safely read and duck-type parse optional `timelineIndex` directly off a session object. */
export function readSessionTimelineIndex(session: unknown): SessionTimelineIndex | undefined {
  if (!session || typeof session !== 'object') return undefined
  return parseSessionTimelineIndex(Reflect.get(session, 'timelineIndex'))
}

export function resetTraceContextCacheForTests(): void {
  memoryTimelineIndexByHost.clear()
  memoryCompletedTurnsBySession.clear()
  const storage = safeStorage()
  if (!storage) return
  try {
    for (const k of Object.keys(storage)) {
      if (k.startsWith(TIMELINE_INDEX_STORAGE_PREFIX)) {
        storage.removeItem(k)
      }
    }
  } catch {
    /* Ignore in restricted environments. */
  }
}
