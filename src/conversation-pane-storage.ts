import type {
  ConversationPaneIconLayer,
  ConversationPaneIconLayerKind,
  ConversationPaneInstance,
  ConversationPaneScope,
} from './conversation-pane-contract.js'

export const RIGHT_DOCK_DEFAULT_WIDTH_PX = 440
export const RIGHT_DOCK_MIN_WIDTH_PX = 300
export const RIGHT_DOCK_MAX_WIDTH_PX = 900
export const RIGHT_DOCK_MIN_CHAT_WIDTH_PX = 360
export const RIGHT_DOCK_MOBILE_BREAKPOINT_PX = 760
export const RIGHT_DOCK_NARROW_BREAKPOINT_PX = 960
export const RIGHT_DOCK_MAX_TABS = 24
export const RIGHT_DOCK_MAX_TABS_PER_CONVERSATION = 24
export const RIGHT_DOCK_MAX_GLOBAL_TABS = 24
export const RIGHT_DOCK_MAX_CONVERSATIONS = 200
export const RIGHT_DOCK_STORAGE_SCHEMA_VERSION = 2 as const
export const RIGHT_DOCK_LEGACY_STORAGE_KEY_PREFIX = 'cordisx.conversations.right-pane-dock.v1' as const
export const RIGHT_DOCK_STORAGE_KEY_PREFIX = 'cordisx.conversations.right-pane-dock.v2' as const
export const DRAFT_CONVERSATION_STORAGE_KEY = '__cordisx_draft__' as const

const MAX_PARAM_DEPTH = 8
const MAX_PARAM_KEYS = 64
const MAX_PARAM_ARRAY_LEN = 128
const MAX_PARAM_STRING_LEN = 8_192
const MAX_PERSISTED_PARAMS_BYTES = 32_768
export const MAX_PANE_ICON_STACK_LAYERS = 4
const MAX_ICON_IMAGE_URL_LEN = 65_536
const VALID_ICON_LAYER_KINDS = new Set<ConversationPaneIconLayerKind>([
  'favicon',
  'account',
  'browser',
  'device',
  'app',
  'custom',
])
const SAFE_DATA_IMAGE_RE = /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9=+-]+)*,/iu
const PRIORITY_PARAM_KEYS = new Set([
  'url',
  'links',
  'tabs',
  'activeTabId',
  'profileId',
  'mode',
  'view',
  'dedupeKey',
  'threadId',
  'sessionRef',
  'parentConversationId',
  'parentTitle',
  'parentCwd',
  'parentModel',
  'inheritedContextSummary',
  'focusedExcerpt',
  'contextApplied',
  'appName',
  'windowTitle',
  'windowId',
  'targetNodeId',
])

export type ConversationPaneDockState = {
  readonly open: boolean
  readonly widthPx: number
  readonly panes: readonly ConversationPaneInstance[]
  readonly activePaneIdByConversation: Readonly<Record<string, string>>
  readonly activeGlobalPaneId: string | null
  readonly openByConversation?: Readonly<Record<string, boolean>>
  readonly lastTouchedAtByConversation?: Readonly<Record<string, number>>
}

export type PersistedRightDockPayloadV2 = {
  readonly schemaVersion: typeof RIGHT_DOCK_STORAGE_SCHEMA_VERSION
  readonly open: boolean
  readonly widthPx: number
  readonly panes: readonly ConversationPaneInstance[]
  readonly activePaneIdByConversation: Readonly<Record<string, string>>
  readonly activeGlobalPaneId: string | null
  readonly openByConversation: Readonly<Record<string, boolean>>
  readonly lastTouchedAtByConversation: Readonly<Record<string, number>>
}

export const INITIAL_RIGHT_DOCK_STATE: ConversationPaneDockState = {
  open: false,
  widthPx: RIGHT_DOCK_DEFAULT_WIDTH_PX,
  panes: [],
  activePaneIdByConversation: {},
  activeGlobalPaneId: null,
  openByConversation: {},
  lastTouchedAtByConversation: {},
}

export type DockStorageLike = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function buildRightDockStorageKey(hostId?: string): string {
  const normalized = typeof hostId === 'string' && hostId.trim() ? hostId.trim() : 'default'
  return `${RIGHT_DOCK_STORAGE_KEY_PREFIX}:${normalized}`
}

export function buildLegacyRightDockStorageKey(hostId?: string): string {
  const normalized = typeof hostId === 'string' && hostId.trim() ? hostId.trim() : 'default'
  return `${RIGHT_DOCK_LEGACY_STORAGE_KEY_PREFIX}:${normalized}`
}

export function toConversationBucketKey(activeConversationId: string | null | undefined): string {
  if (typeof activeConversationId === 'string') {
    const trimmed = activeConversationId.trim()
    if (trimmed) return trimmed
  }
  return DRAFT_CONVERSATION_STORAGE_KEY
}

export function clampRightDockWidth(widthPx: number, containerWidthPx?: number): number {
  const numeric = Number.isFinite(widthPx) ? Math.round(widthPx) : RIGHT_DOCK_DEFAULT_WIDTH_PX
  const maxByContainer = typeof containerWidthPx === 'number' && Number.isFinite(containerWidthPx)
      && containerWidthPx > RIGHT_DOCK_MIN_WIDTH_PX + RIGHT_DOCK_MIN_CHAT_WIDTH_PX
    ? Math.floor(containerWidthPx - RIGHT_DOCK_MIN_CHAT_WIDTH_PX)
    : RIGHT_DOCK_MAX_WIDTH_PX
  const effectiveMax = Math.max(RIGHT_DOCK_MIN_WIDTH_PX, Math.min(RIGHT_DOCK_MAX_WIDTH_PX, maxByContainer))
  return Math.max(RIGHT_DOCK_MIN_WIDTH_PX, Math.min(effectiveMax, numeric))
}

function sanitizeJsonValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'string') {
    return value.length > MAX_PARAM_STRING_LEN ? value.slice(0, MAX_PARAM_STRING_LEN) : value
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'object' || depth >= MAX_PARAM_DEPTH) return undefined
  if (seen.has(value)) return undefined
  if (value instanceof Date) {
    const iso = value.toISOString()
    return iso || undefined
  }
  // Drop DOM nodes, Error instances, Map/Set, TypedArrays, etc. cleanly without throwing.
  if (
    value instanceof RegExp
    || value instanceof Error
    || value instanceof Map
    || value instanceof Set
    || ArrayBuffer.isView(value)
    || value instanceof ArrayBuffer
  ) {
    return undefined
  }
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      const out: unknown[] = []
      const limit = Math.min(value.length, MAX_PARAM_ARRAY_LEN)
      for (let i = 0; i < limit; i += 1) {
        const sanitized = sanitizeJsonValue(value[i], depth + 1, seen)
        if (sanitized !== undefined) out.push(sanitized)
      }
      return out
    }
    const proto = Object.getPrototypeOf(value)
    if (proto !== null && proto !== Object.prototype) return undefined
    const out: Record<string, unknown> = {}
    let count = 0
    for (const [k, v] of Object.entries(value)) {
      if (count >= MAX_PARAM_KEYS) break
      const sanitized = sanitizeJsonValue(v, depth + 1, seen)
      if (sanitized !== undefined) {
        out[k] = sanitized
        count += 1
      }
    }
    return out
  } finally {
    seen.delete(value)
  }
}

/**
 * Safely sanitize pane params into a bounded JSON-serializable plain object.
 * Non-serializable keys (functions, symbols, bigints, circular refs, DOM nodes) are dropped
 * individually without discarding valid sibling keys like `url`, `threadId`, or `windowTitle`.
 */
export function sanitizePersistedParams(raw: unknown): Readonly<Record<string, unknown>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  try {
    const sanitized = sanitizeJsonValue(raw, 0, new WeakSet<object>())
    if (!sanitized || typeof sanitized !== 'object' || Array.isArray(sanitized)) return {}
    const record = sanitized as Record<string, unknown>
    const serialized = JSON.stringify(record)
    if (serialized && serialized.length <= MAX_PERSISTED_PARAMS_BYTES) return record

    // Over byte budget: keep priority keys first, then remaining keys that fit.
    const prioritized: Record<string, unknown> = {}
    const entries = Object.entries(record).sort(([a], [b]) => {
      const aPri = PRIORITY_PARAM_KEYS.has(a) ? 0 : 1
      const bPri = PRIORITY_PARAM_KEYS.has(b) ? 0 : 1
      return aPri - bPri
    })
    for (const [k, v] of entries) {
      const candidate = { ...prioritized, [k]: v }
      if (JSON.stringify(candidate).length <= MAX_PERSISTED_PARAMS_BYTES) {
        prioritized[k] = v
      }
    }
    return prioritized
  } catch {
    return {}
  }
}

export function sanitizePaneIconImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_ICON_IMAGE_URL_LEN) return undefined
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) return trimmed
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href
    }
  } catch { /* Reject malformed URLs. */ }
  return undefined
}

/**
 * Sanitize optional stacked tab icon layers (max 4, ordered top-to-bottom z-index).
 * Drops unsafe image URLs while preserving valid icon/initials fallbacks.
 */
export function sanitizePaneIconStack(raw: unknown): readonly ConversationPaneIconLayer[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const out: ConversationPaneIconLayer[] = []
  const seenIds = new Set<string>()
  for (let i = 0; i < raw.length && out.length < MAX_PANE_ICON_STACK_LAYERS; i += 1) {
    const entry = raw[i]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const candidate = entry as Partial<ConversationPaneIconLayer>
    const kind: ConversationPaneIconLayerKind = typeof candidate.kind === 'string'
        && VALID_ICON_LAYER_KINDS.has(candidate.kind as ConversationPaneIconLayerKind)
      ? (candidate.kind as ConversationPaneIconLayerKind)
      : 'custom'
    const baseId = typeof candidate.id === 'string' && candidate.id.trim()
      ? candidate.id.trim().slice(0, 64)
      : `${kind}-${i}`
    const id = seenIds.has(baseId) ? `${baseId}-${i}` : baseId
    seenIds.add(id)
    const label = typeof candidate.label === 'string' && candidate.label.trim()
      ? candidate.label.trim().slice(0, 120)
      : kind
    const imageUrl = sanitizePaneIconImageUrl(candidate.imageUrl)
    const icon = typeof candidate.icon === 'string' && candidate.icon.trim()
      ? candidate.icon.trim().slice(0, 64)
      : undefined
    const initials = typeof candidate.initials === 'string' && candidate.initials.trim()
      ? candidate.initials.trim().slice(0, 4)
      : undefined
    if (!imageUrl && !icon && !initials) continue
    out.push({
      id,
      kind,
      label,
      ...(imageUrl ? { imageUrl } : {}),
      ...(icon ? { icon } : {}),
      ...(initials ? { initials } : {}),
    })
  }
  return out.length > 0 ? out : undefined
}

function sanitizePersistedPane(raw: unknown): ConversationPaneInstance | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const candidate = raw as Partial<ConversationPaneInstance>
  const paneId = typeof candidate.paneId === 'string' ? candidate.paneId.trim() : ''
  const type = typeof candidate.type === 'string' ? candidate.type.trim() : ''
  const title = typeof candidate.title === 'string' ? candidate.title.trim() : ''
  if (!paneId || !type || !title) return undefined
  const scope: ConversationPaneScope = candidate.scope === 'global' ? 'global' : 'conversation'
  const conversationId = scope === 'global'
    ? null
    : typeof candidate.conversationId === 'string' && candidate.conversationId.trim()
    ? candidate.conversationId.trim()
    : null
  const targetNodeId = typeof candidate.targetNodeId === 'string' && candidate.targetNodeId.trim()
    ? candidate.targetNodeId.trim()
    : undefined
  const dedupeKey = typeof candidate.dedupeKey === 'string' && candidate.dedupeKey.trim()
    ? candidate.dedupeKey.trim().slice(0, 128)
    : undefined
  const iconStack = sanitizePaneIconStack(candidate.iconStack)
  return {
    paneId: paneId.slice(0, 128),
    type: type.slice(0, 80),
    title: title.slice(0, 120),
    scope,
    conversationId,
    params: sanitizePersistedParams(candidate.params),
    ...(targetNodeId ? { targetNodeId: targetNodeId.slice(0, 128) } : {}),
    ...(dedupeKey ? { dedupeKey } : {}),
    ...(iconStack ? { iconStack } : {}),
    ...(typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
      ? { createdAt: candidate.createdAt }
      : {}),
  }
}

/** Enforce per-conversation and global tab limits without evicting other conversations' tabs. */
export function enforcePerBucketPaneLimits(
  panes: readonly ConversationPaneInstance[],
  maxPerConversation = RIGHT_DOCK_MAX_TABS_PER_CONVERSATION,
  maxGlobal = RIGHT_DOCK_MAX_GLOBAL_TABS,
): readonly ConversationPaneInstance[] {
  const counts = new Map<string, number>()
  const keepIndices = new Set<number>()
  for (let i = panes.length - 1; i >= 0; i -= 1) {
    const pane = panes[i]!
    const bucketKey = pane.scope === 'global' ? '__global__' : toConversationBucketKey(pane.conversationId)
    const limit = pane.scope === 'global' ? maxGlobal : maxPerConversation
    const used = counts.get(bucketKey) ?? 0
    if (used < limit) {
      counts.set(bucketKey, used + 1)
      keepIndices.add(i)
    }
  }
  if (keepIndices.size === panes.length) return panes
  return panes.filter((_, idx) => keepIndices.has(idx))
}

/**
 * Bound persisted conversation count via LRU eviction (default 200 recent conversations).
 * Global pinned panes, draft panes, and `pinnedConversationId` are never evicted.
 */
export function pruneConversationsByLru(
  state: ConversationPaneDockState,
  maxConversations = RIGHT_DOCK_MAX_CONVERSATIONS,
  pinnedConversationId?: string | null,
): ConversationPaneDockState {
  const cap = Math.max(1, Math.floor(maxConversations))
  const openByConv = state.openByConversation ?? {}
  const touchedByConv = state.lastTouchedAtByConversation ?? {}

  const convRecency = new Map<string, number>()
  const bump = (convId: string, ts: number) => {
    if (!convId || convId === DRAFT_CONVERSATION_STORAGE_KEY) return
    const prev = convRecency.get(convId)
    if (prev === undefined || ts > prev) convRecency.set(convId, ts)
  }

  for (const pane of state.panes) {
    if (pane.scope === 'conversation' && typeof pane.conversationId === 'string' && pane.conversationId.trim()) {
      bump(pane.conversationId.trim(), pane.createdAt ?? 0)
    }
  }
  for (const convId of Object.keys(state.activePaneIdByConversation)) {
    bump(convId, touchedByConv[convId] ?? 0)
  }
  for (const convId of Object.keys(openByConv)) {
    bump(convId, touchedByConv[convId] ?? 0)
  }
  for (const [convId, ts] of Object.entries(touchedByConv)) {
    if (convRecency.has(convId)) bump(convId, ts)
  }

  if (convRecency.size <= cap) return state

  const pinned = typeof pinnedConversationId === 'string' && pinnedConversationId.trim()
    ? pinnedConversationId.trim()
    : undefined
  const ranked = [...convRecency.entries()].sort((a, b) => {
    if (pinned && a[0] === pinned) return -1
    if (pinned && b[0] === pinned) return 1
    if (b[1] !== a[1]) return b[1] - a[1]
    return a[0].localeCompare(b[0])
  })
  const kept = new Set(ranked.slice(0, cap).map(([convId]) => convId))

  const nextPanes = state.panes.filter(
    pane => pane.scope === 'global' || !pane.conversationId || kept.has(pane.conversationId),
  )
  const keptPaneIds = new Set(nextPanes.map(pane => pane.paneId))
  const nextActiveByConv: Record<string, string> = {}
  for (const [convId, paneId] of Object.entries(state.activePaneIdByConversation)) {
    if ((convId === DRAFT_CONVERSATION_STORAGE_KEY || kept.has(convId)) && keptPaneIds.has(paneId)) {
      nextActiveByConv[convId] = paneId
    }
  }
  const nextOpenByConv: Record<string, boolean> = {}
  for (const [convId, isOpen] of Object.entries(openByConv)) {
    if (convId === DRAFT_CONVERSATION_STORAGE_KEY || kept.has(convId)) {
      nextOpenByConv[convId] = isOpen
    }
  }
  const nextTouchedByConv: Record<string, number> = {}
  for (const [convId, ts] of Object.entries(touchedByConv)) {
    if (convId === DRAFT_CONVERSATION_STORAGE_KEY || kept.has(convId)) {
      nextTouchedByConv[convId] = ts
    }
  }
  return {
    ...state,
    panes: nextPanes,
    activePaneIdByConversation: nextActiveByConv,
    openByConversation: nextOpenByConv,
    lastTouchedAtByConversation: nextTouchedByConv,
  }
}

export function normalizeRightDockState(
  raw: unknown,
  options?: { readonly maxConversations?: number },
): ConversationPaneDockState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return INITIAL_RIGHT_DOCK_STATE
  const obj = raw as Partial<ConversationPaneDockState> & { readonly schemaVersion?: unknown }
  const seenIds = new Set<string>()
  const rawPanes: ConversationPaneInstance[] = []
  if (Array.isArray(obj.panes)) {
    for (const item of obj.panes) {
      const normalized = sanitizePersistedPane(item)
      if (!normalized || seenIds.has(normalized.paneId)) continue
      seenIds.add(normalized.paneId)
      rawPanes.push(normalized)
    }
  }
  const panes = enforcePerBucketPaneLimits(rawPanes)
  const paneIdSet = new Set(panes.map(pane => pane.paneId))
  const hasGlobalPanes = panes.some(pane => pane.scope === 'global')
  const convHasOwnPanes = new Set<string>()
  for (const pane of panes) {
    if (pane.scope === 'conversation') {
      convHasOwnPanes.add(toConversationBucketKey(pane.conversationId))
    }
  }

  const activePaneIdByConversation: Record<string, string> = {}
  if (obj.activePaneIdByConversation && typeof obj.activePaneIdByConversation === 'object') {
    for (const [convId, paneId] of Object.entries(obj.activePaneIdByConversation)) {
      if (convId && typeof paneId === 'string' && paneIdSet.has(paneId)) {
        activePaneIdByConversation[convId] = paneId
      }
    }
  }
  const activeGlobalPaneId = typeof obj.activeGlobalPaneId === 'string' && paneIdSet.has(obj.activeGlobalPaneId)
    ? obj.activeGlobalPaneId
    : null

  const openByConversation: Record<string, boolean> = {}
  const hasExplicitOpenMap = Boolean(
    obj.openByConversation && typeof obj.openByConversation === 'object' && !Array.isArray(obj.openByConversation),
  )
  if (hasExplicitOpenMap) {
    for (const [convId, value] of Object.entries(obj.openByConversation!)) {
      if (!convId || typeof value !== 'boolean') continue
      if (value === false) {
        if (convHasOwnPanes.has(convId) || hasGlobalPanes) openByConversation[convId] = false
      } else if (convHasOwnPanes.has(convId) || hasGlobalPanes) {
        openByConversation[convId] = true
      }
    }
  } else {
    // Safe migration from #111 (schema v1): propagate legacy `open` flag to conversations with saved panes.
    const legacyOpen = Boolean(obj.open) && panes.length > 0
    for (const bucketKey of convHasOwnPanes) {
      openByConversation[bucketKey] = legacyOpen
    }
  }

  const lastTouchedAtByConversation: Record<string, number> = {}
  if (
    obj.lastTouchedAtByConversation
    && typeof obj.lastTouchedAtByConversation === 'object'
    && !Array.isArray(obj.lastTouchedAtByConversation)
  ) {
    for (const [convId, ts] of Object.entries(obj.lastTouchedAtByConversation)) {
      if (convId && typeof ts === 'number' && Number.isFinite(ts) && ts >= 0) {
        if (convHasOwnPanes.has(convId) || convId in openByConversation || convId in activePaneIdByConversation) {
          lastTouchedAtByConversation[convId] = ts
        }
      }
    }
  }
  for (const pane of panes) {
    if (pane.scope !== 'conversation') continue
    const bucketKey = toConversationBucketKey(pane.conversationId)
    const createdAt = pane.createdAt ?? 0
    if ((lastTouchedAtByConversation[bucketKey] ?? -1) < createdAt) {
      lastTouchedAtByConversation[bucketKey] = createdAt
    }
  }

  const widthPx = clampRightDockWidth(typeof obj.widthPx === 'number' ? obj.widthPx : RIGHT_DOCK_DEFAULT_WIDTH_PX)
  const normalized: ConversationPaneDockState = {
    open: Boolean(obj.open) && panes.length > 0,
    widthPx,
    panes,
    activePaneIdByConversation,
    activeGlobalPaneId,
    openByConversation,
    lastTouchedAtByConversation,
  }
  return pruneConversationsByLru(normalized, options?.maxConversations ?? RIGHT_DOCK_MAX_CONVERSATIONS)
}

function serializeRightDockState(
  state: ConversationPaneDockState,
  maxConversations = RIGHT_DOCK_MAX_CONVERSATIONS,
): string {
  const normalized = normalizeRightDockState(state, { maxConversations })
  const payload: PersistedRightDockPayloadV2 = {
    schemaVersion: RIGHT_DOCK_STORAGE_SCHEMA_VERSION,
    open: normalized.open,
    widthPx: normalized.widthPx,
    panes: normalized.panes,
    activePaneIdByConversation: normalized.activePaneIdByConversation,
    activeGlobalPaneId: normalized.activeGlobalPaneId,
    openByConversation: normalized.openByConversation ?? {},
    lastTouchedAtByConversation: normalized.lastTouchedAtByConversation ?? {},
  }
  return JSON.stringify(payload)
}

function resolveDefaultStorage(): DockStorageLike | undefined {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch { /* Storage unavailable in restricted/private environments. */ }
  return undefined
}

function deriveLegacyStorageKey(storageKey: string): string | undefined {
  const prefix = `${RIGHT_DOCK_STORAGE_KEY_PREFIX}:`
  if (!storageKey.startsWith(prefix)) return undefined
  return `${RIGHT_DOCK_LEGACY_STORAGE_KEY_PREFIX}:${storageKey.slice(prefix.length)}`
}

export function readPersistedRightDockState(
  storageKey: string,
  storage: DockStorageLike | undefined = resolveDefaultStorage(),
): ConversationPaneDockState {
  if (!storage) return INITIAL_RIGHT_DOCK_STATE
  try {
    const raw = storage.getItem(storageKey)
    if (raw) return normalizeRightDockState(JSON.parse(raw) as unknown)
    const legacyKey = deriveLegacyStorageKey(storageKey)
    if (legacyKey) {
      const legacyRaw = storage.getItem(legacyKey)
      if (legacyRaw) {
        const migrated = normalizeRightDockState(JSON.parse(legacyRaw) as unknown)
        writePersistedRightDockState(storageKey, migrated, storage)
        return migrated
      }
    }
    return INITIAL_RIGHT_DOCK_STATE
  } catch {
    return INITIAL_RIGHT_DOCK_STATE
  }
}

export function writePersistedRightDockState(
  storageKey: string,
  state: ConversationPaneDockState,
  storage: DockStorageLike | undefined = resolveDefaultStorage(),
): void {
  if (!storage) return
  for (const cap of [RIGHT_DOCK_MAX_CONVERSATIONS, 50, 10]) {
    try {
      storage.setItem(storageKey, serializeRightDockState(state, cap))
      return
    } catch { /* Retry with tighter LRU cap on QuotaExceededError. */ }
  }
}
