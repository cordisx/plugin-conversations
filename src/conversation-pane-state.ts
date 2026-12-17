import type {
  ConversationPaneIconLayer,
  ConversationPaneInstance,
  ConversationPaneInstancePatch,
  ConversationPaneProvider,
  ConversationPaneScope,
} from './conversation-pane-contract.js'
import {
  buildRightDockStorageKey,
  clampRightDockWidth,
  type ConversationPaneDockState,
  DRAFT_CONVERSATION_STORAGE_KEY,
  enforcePerBucketPaneLimits,
  pruneConversationsByLru,
  RIGHT_DOCK_MAX_CONVERSATIONS,
  sanitizePaneIconStack,
  sanitizePersistedParams,
  toConversationBucketKey,
} from './conversation-pane-storage.js'

export {
  buildLegacyRightDockStorageKey,
  buildRightDockStorageKey,
  clampRightDockWidth,
  type ConversationPaneDockState,
  type DockStorageLike,
  DRAFT_CONVERSATION_STORAGE_KEY,
  enforcePerBucketPaneLimits,
  INITIAL_RIGHT_DOCK_STATE,
  normalizeRightDockState,
  type PersistedRightDockPayloadV2,
  pruneConversationsByLru,
  readPersistedRightDockState,
  RIGHT_DOCK_DEFAULT_WIDTH_PX,
  RIGHT_DOCK_LEGACY_STORAGE_KEY_PREFIX,
  RIGHT_DOCK_MAX_CONVERSATIONS,
  RIGHT_DOCK_MAX_GLOBAL_TABS,
  RIGHT_DOCK_MAX_TABS,
  RIGHT_DOCK_MAX_TABS_PER_CONVERSATION,
  RIGHT_DOCK_MAX_WIDTH_PX,
  RIGHT_DOCK_MIN_CHAT_WIDTH_PX,
  RIGHT_DOCK_MIN_WIDTH_PX,
  RIGHT_DOCK_MOBILE_BREAKPOINT_PX,
  RIGHT_DOCK_NARROW_BREAKPOINT_PX,
  RIGHT_DOCK_STORAGE_KEY_PREFIX,
  RIGHT_DOCK_STORAGE_SCHEMA_VERSION,
  sanitizePaneIconImageUrl,
  sanitizePaneIconStack,
  sanitizePersistedParams,
  toConversationBucketKey,
  writePersistedRightDockState,
} from './conversation-pane-storage.js'

export type ConversationDockSnapshot = {
  readonly conversationId: string | null
  readonly open: boolean
  readonly activePaneId: string | null
  readonly panes: readonly ConversationPaneInstance[]
  readonly visiblePanes: readonly ConversationPaneInstance[]
  readonly lastTouchedAt?: number
}

export function isPaneVisibleForConversation(
  pane: ConversationPaneInstance,
  activeConversationId: string | null,
): boolean {
  if (pane.scope === 'global') return true
  if (activeConversationId === null) return pane.conversationId === null || pane.conversationId === undefined
  return pane.conversationId === activeConversationId
}

export function getVisiblePanesForConversation(
  panes: readonly ConversationPaneInstance[],
  activeConversationId: string | null,
): readonly ConversationPaneInstance[] {
  return panes.filter(pane => isPaneVisibleForConversation(pane, activeConversationId))
}

export function resolveActivePaneId(
  state: ConversationPaneDockState,
  activeConversationId: string | null,
): string | null {
  const visible = getVisiblePanesForConversation(state.panes, activeConversationId)
  if (visible.length === 0) return null
  const visibleIds = new Set(visible.map(pane => pane.paneId))
  const bucketKey = toConversationBucketKey(activeConversationId)
  const convActive = state.activePaneIdByConversation[bucketKey]
  if (convActive && visibleIds.has(convActive)) return convActive
  if (state.activeGlobalPaneId && visibleIds.has(state.activeGlobalPaneId)) {
    return state.activeGlobalPaneId
  }
  return visible[visible.length - 1]!.paneId
}

/**
 * Resolve whether the right dock should be open for `activeConversationId`.
 * Honors explicit per-conversation `openByConversation[bucketKey]` first; falls back to
 * legacy `state.open` only when visible panes exist for an unvisited conversation.
 */
export function resolveRightDockOpen(
  state: ConversationPaneDockState,
  activeConversationId: string | null,
): boolean {
  const bucketKey = toConversationBucketKey(activeConversationId)
  const explicit = state.openByConversation?.[bucketKey]
  if (typeof explicit === 'boolean') return explicit
  const visible = getVisiblePanesForConversation(state.panes, activeConversationId)
  if (visible.length === 0) return false
  return Boolean(state.open)
}

export function getConversationDockSnapshot(
  state: ConversationPaneDockState,
  activeConversationId: string | null,
): ConversationDockSnapshot {
  const bucketKey = toConversationBucketKey(activeConversationId)
  const visiblePanes = getVisiblePanesForConversation(state.panes, activeConversationId)
  const panes = visiblePanes.filter(pane => pane.scope === 'conversation')
  const lastTouchedAt = state.lastTouchedAtByConversation?.[bucketKey]
  return {
    conversationId: activeConversationId,
    open: resolveRightDockOpen(state, activeConversationId),
    activePaneId: resolveActivePaneId(state, activeConversationId),
    panes,
    visiblePanes,
    ...(typeof lastTouchedAt === 'number' ? { lastTouchedAt } : {}),
  }
}

function makePaneId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `pane-${crypto.randomUUID()}`
  }
  return `pane-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function recordActiveSelection(
  state: ConversationPaneDockState,
  paneId: string | null,
  activeConversationId: string | null,
): Pick<ConversationPaneDockState, 'activePaneIdByConversation' | 'activeGlobalPaneId'> {
  const bucketKey = toConversationBucketKey(activeConversationId)
  if (!paneId) {
    const nextByConv = { ...state.activePaneIdByConversation }
    delete nextByConv[bucketKey]
    return {
      activePaneIdByConversation: nextByConv,
      activeGlobalPaneId: activeConversationId === null ? null : state.activeGlobalPaneId,
    }
  }
  const pane = state.panes.find(item => item.paneId === paneId)
  const nextByConv = { ...state.activePaneIdByConversation, [bucketKey]: paneId }
  const nextGlobal = pane?.scope === 'global' ? paneId : state.activeGlobalPaneId
  return {
    activePaneIdByConversation: nextByConv,
    activeGlobalPaneId: nextGlobal,
  }
}

function withTouchedConversation(
  state: ConversationPaneDockState,
  bucketKey: string,
  now = Date.now(),
): Readonly<Record<string, number>> {
  return {
    ...(state.lastTouchedAtByConversation ?? {}),
    [bucketKey]: now,
  }
}

function mergePaneParams(
  existing: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const merged: Record<string, unknown> = { ...existing }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete merged[k]
    else merged[k] = v
  }
  return sanitizePersistedParams(merged)
}

function arePanesEqual(a: ConversationPaneInstance, b: ConversationPaneInstance): boolean {
  if (
    a.paneId !== b.paneId
    || a.type !== b.type
    || a.title !== b.title
    || a.scope !== b.scope
    || a.conversationId !== b.conversationId
    || a.targetNodeId !== b.targetNodeId
    || a.dedupeKey !== b.dedupeKey
  ) {
    return false
  }
  try {
    return JSON.stringify(a.params) === JSON.stringify(b.params)
      && JSON.stringify(a.iconStack ?? null) === JSON.stringify(b.iconStack ?? null)
  } catch {
    return false
  }
}

const SINGLETON_PANE_VIEWS = new Set(['manage', 'history', 'settings', 'profiles', 'accounts'])

function normalizeDedupeKey(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed ? trimmed.slice(0, 128) : undefined
}

function canonicalizeComparableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeComparableValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(record).sort()) {
    out[k] = canonicalizeComparableValue(record[k])
  }
  return out
}

function areComparableParamsEqual(
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
): boolean {
  try {
    return JSON.stringify(canonicalizeComparableValue(a)) === JSON.stringify(canonicalizeComparableValue(b))
  } catch {
    return false
  }
}

export function resolvePaneDedupeKey(input: {
  readonly type: string
  readonly dedupeKey?: string
  readonly provider?: Pick<ConversationPaneProvider, 'resolveDedupeKey'>
  readonly params?: Readonly<Record<string, unknown>>
  readonly targetNodeId?: string
}): string | undefined {
  const explicit = normalizeDedupeKey(input.dedupeKey)
  if (explicit) return explicit
  if (typeof input.provider?.resolveDedupeKey === 'function') {
    try {
      const resolved = normalizeDedupeKey(
        input.provider.resolveDedupeKey({
          type: input.type,
          params: input.params,
          targetNodeId: input.targetNodeId,
        }),
      )
      if (resolved) return resolved
    } catch { /* Isolate provider dedupe resolver errors. */ }
  }
  const paramKey = normalizeDedupeKey(input.params?.dedupeKey)
  if (paramKey) return paramKey
  const rawView = typeof input.params?.view === 'string' ? input.params.view.trim().toLowerCase() : ''
  if (rawView && SINGLETON_PANE_VIEWS.has(rawView)) {
    return `${input.type}:${rawView}`
  }
  return undefined
}

export function openPaneTab(
  state: ConversationPaneDockState,
  input: {
    readonly provider: Pick<
      ConversationPaneProvider,
      'type' | 'title' | 'defaultParams' | 'defaultScope' | 'singleton' | 'resolveDedupeKey'
    >
    readonly activeConversationId: string | null
    readonly paneId?: string
    readonly title?: string
    readonly targetNodeId?: string
    readonly iconStack?: readonly ConversationPaneIconLayer[]
    readonly params?: Readonly<Record<string, unknown>>
    readonly scope?: ConversationPaneScope
    readonly dedupeKey?: string
    readonly reuseExisting?: boolean
    readonly now?: number
  },
): {
  readonly state: ConversationPaneDockState
  readonly pane: ConversationPaneInstance
  readonly reused: boolean
} {
  const now = input.now ?? Date.now()
  const explicitPaneId = input.paneId?.trim() || undefined
  const scope: ConversationPaneScope = input.scope ?? input.provider.defaultScope ?? 'conversation'
  const explicitTitle = input.title?.trim() ? input.title.trim().slice(0, 120) : undefined
  const title = explicitTitle || input.provider.title.slice(0, 120)
  const targetNodeId = typeof input.targetNodeId === 'string' && input.targetNodeId.trim()
    ? input.targetNodeId.trim().slice(0, 128)
    : undefined
  const iconStack = sanitizePaneIconStack(input.iconStack)
  const params = sanitizePersistedParams({
    ...(input.provider.defaultParams ?? {}),
    ...(input.params ?? {}),
  })
  const effectiveDedupeKey = resolvePaneDedupeKey({
    type: input.provider.type,
    dedupeKey: input.dedupeKey,
    provider: input.provider,
    params,
    targetNodeId,
  })
  const visible = getVisiblePanesForConversation(state.panes, input.activeConversationId)
  let existingMatch: ConversationPaneInstance | undefined
  if (explicitPaneId) {
    existingMatch = visible.find(pane => pane.paneId === explicitPaneId)
  } else if (effectiveDedupeKey) {
    existingMatch = visible.find(pane => {
      if (pane.type !== input.provider.type) return false
      const existingKey = pane.dedupeKey
        ?? resolvePaneDedupeKey({
          type: pane.type,
          provider: input.provider,
          params: pane.params,
          targetNodeId: pane.targetNodeId,
        })
      return existingKey === effectiveDedupeKey
    })
  } else if (input.provider.singleton) {
    existingMatch = visible.find(pane => pane.type === input.provider.type)
  } else if (input.reuseExisting) {
    existingMatch = visible.find(
      pane =>
        pane.type === input.provider.type
        && (pane.targetNodeId ?? undefined) === targetNodeId
        && areComparableParamsEqual(pane.params, params),
    )
  }

  const bucketKey = toConversationBucketKey(input.activeConversationId)
  if (existingMatch) {
    const nextScope = input.scope ?? existingMatch.scope
    const nextConversationId = nextScope === 'global'
      ? null
      : existingMatch.scope === 'global'
      ? input.activeConversationId
      : existingMatch.conversationId
    const nextParams = input.params && Object.keys(input.params).length > 0
      ? mergePaneParams(existingMatch.params, params)
      : existingMatch.params
    const nextDedupeKey = effectiveDedupeKey ?? existingMatch.dedupeKey
    const reusedPane: ConversationPaneInstance = {
      paneId: existingMatch.paneId,
      type: existingMatch.type,
      title: explicitTitle ?? existingMatch.title,
      scope: nextScope,
      conversationId: nextConversationId,
      params: nextParams,
      ...(targetNodeId ?? existingMatch.targetNodeId
        ? { targetNodeId: targetNodeId ?? existingMatch.targetNodeId }
        : {}),
      ...(iconStack ?? existingMatch.iconStack
        ? { iconStack: iconStack ?? existingMatch.iconStack }
        : {}),
      ...(nextDedupeKey ? { dedupeKey: nextDedupeKey } : {}),
      ...(typeof existingMatch.createdAt === 'number' ? { createdAt: existingMatch.createdAt } : {}),
    }
    const nextPanes = arePanesEqual(existingMatch, reusedPane)
      ? state.panes
      : state.panes.map(pane => (pane.paneId === existingMatch.paneId ? reusedPane : pane))
    const intermediate: ConversationPaneDockState = {
      ...state,
      open: true,
      panes: nextPanes,
      openByConversation: {
        ...(state.openByConversation ?? {}),
        [bucketKey]: true,
      },
      lastTouchedAtByConversation: withTouchedConversation(state, bucketKey, now),
    }
    const withActive: ConversationPaneDockState = {
      ...intermediate,
      ...recordActiveSelection(intermediate, reusedPane.paneId, input.activeConversationId),
    }
    return {
      pane: reusedPane,
      reused: true,
      state: pruneConversationsByLru(withActive, RIGHT_DOCK_MAX_CONVERSATIONS, input.activeConversationId),
    }
  }

  const paneId = explicitPaneId || makePaneId()
  const pane: ConversationPaneInstance = {
    paneId,
    type: input.provider.type,
    title,
    ...(targetNodeId ? { targetNodeId } : {}),
    ...(iconStack ? { iconStack } : {}),
    ...(effectiveDedupeKey ? { dedupeKey: effectiveDedupeKey } : {}),
    params,
    scope,
    conversationId: scope === 'global' ? null : input.activeConversationId,
    createdAt: now,
  }
  const boundedPanes = enforcePerBucketPaneLimits([...state.panes, pane])
  const intermediate: ConversationPaneDockState = {
    ...state,
    open: true,
    panes: boundedPanes,
    openByConversation: {
      ...(state.openByConversation ?? {}),
      [bucketKey]: true,
    },
    lastTouchedAtByConversation: withTouchedConversation(state, bucketKey, now),
  }
  const withActive: ConversationPaneDockState = {
    ...intermediate,
    ...recordActiveSelection(intermediate, pane.paneId, input.activeConversationId),
  }
  return {
    pane,
    reused: false,
    state: pruneConversationsByLru(withActive, RIGHT_DOCK_MAX_CONVERSATIONS, input.activeConversationId),
  }
}

export function selectPaneTab(
  state: ConversationPaneDockState,
  paneId: string,
  activeConversationId: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  if (!state.panes.some(pane => pane.paneId === paneId)) return state
  const bucketKey = toConversationBucketKey(activeConversationId)
  const next: ConversationPaneDockState = {
    ...state,
    open: true,
    openByConversation: {
      ...(state.openByConversation ?? {}),
      [bucketKey]: true,
    },
    lastTouchedAtByConversation: withTouchedConversation(state, bucketKey, now),
    ...recordActiveSelection(state, paneId, activeConversationId),
  }
  return pruneConversationsByLru(next, RIGHT_DOCK_MAX_CONVERSATIONS, activeConversationId)
}

export function updatePaneTab(
  state: ConversationPaneDockState,
  paneId: string,
  patch: ConversationPaneInstancePatch,
  activeConversationId: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  let changed = false
  let scopeChanged = false
  let touchedBucketKey: string | undefined
  const nextPanes = state.panes.map(pane => {
    if (pane.paneId !== paneId) return pane
    const nextScope = patch.scope ?? pane.scope
    const nextConversationId = nextScope === 'global'
      ? null
      : pane.scope === 'global'
      ? activeConversationId
      : pane.conversationId
    const nextTitle = typeof patch.title === 'string' && patch.title.trim()
      ? patch.title.trim().slice(0, 120)
      : pane.title
    const nextTargetNodeId = 'targetNodeId' in patch
      ? (typeof patch.targetNodeId === 'string' && patch.targetNodeId.trim()
        ? patch.targetNodeId.trim().slice(0, 128)
        : undefined)
      : pane.targetNodeId
    const nextIconStack = 'iconStack' in patch
      ? sanitizePaneIconStack(patch.iconStack)
      : pane.iconStack
    const nextParams = patch.params && typeof patch.params === 'object' && !Array.isArray(patch.params)
      ? mergePaneParams(pane.params, patch.params)
      : pane.params
    const nextPane: ConversationPaneInstance = {
      paneId: pane.paneId,
      type: pane.type,
      title: nextTitle,
      scope: nextScope,
      conversationId: nextConversationId,
      params: nextParams,
      ...(nextTargetNodeId ? { targetNodeId: nextTargetNodeId } : {}),
      ...(nextIconStack ? { iconStack: nextIconStack } : {}),
      ...(pane.dedupeKey ? { dedupeKey: pane.dedupeKey } : {}),
      ...(typeof pane.createdAt === 'number' ? { createdAt: pane.createdAt } : {}),
    }
    if (arePanesEqual(pane, nextPane)) return pane
    changed = true
    if (nextScope !== pane.scope) scopeChanged = true
    touchedBucketKey = nextScope === 'conversation'
      ? toConversationBucketKey(nextConversationId)
      : toConversationBucketKey(activeConversationId)
    return nextPane
  })
  if (!changed) return state
  const boundedPanes = scopeChanged ? enforcePerBucketPaneLimits(nextPanes) : nextPanes
  const updated: ConversationPaneDockState = {
    ...state,
    panes: boundedPanes,
    ...(touchedBucketKey
      ? { lastTouchedAtByConversation: withTouchedConversation(state, touchedBucketKey, now) }
      : {}),
  }
  if (!scopeChanged) return updated
  const activeId = resolveActivePaneId(updated, activeConversationId)
  return pruneConversationsByLru(
    {
      ...updated,
      ...recordActiveSelection(updated, activeId, activeConversationId),
    },
    RIGHT_DOCK_MAX_CONVERSATIONS,
    activeConversationId,
  )
}

export function togglePanePinScope(
  state: ConversationPaneDockState,
  paneId: string,
  activeConversationId: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  const pane = state.panes.find(item => item.paneId === paneId)
  if (!pane) return state
  const nextScope: ConversationPaneScope = pane.scope === 'global' ? 'conversation' : 'global'
  return updatePaneTab(state, paneId, { scope: nextScope }, activeConversationId, now)
}

export function renamePaneTab(
  state: ConversationPaneDockState,
  paneId: string,
  nextTitle: string,
  activeConversationId: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  const trimmed = typeof nextTitle === 'string' ? nextTitle.trim().slice(0, 120) : ''
  if (!trimmed) return state
  return updatePaneTab(state, paneId, { title: trimmed }, activeConversationId, now)
}

/**
 * Reorder visible right-dock tabs (`fromPaneId` moved to `toPaneId`'s visible slot),
 * preserving hidden tabs belonging to other conversations in their original indices.
 */
export function reorderPaneTabs(
  state: ConversationPaneDockState,
  fromPaneId: string,
  toPaneId: string,
  activeConversationId: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  if (!fromPaneId || !toPaneId || fromPaneId === toPaneId) return state
  const visibleIndices: number[] = []
  for (let i = 0; i < state.panes.length; i += 1) {
    if (isPaneVisibleForConversation(state.panes[i]!, activeConversationId)) {
      visibleIndices.push(i)
    }
  }
  const fromVisiblePos = visibleIndices.findIndex(idx => state.panes[idx]!.paneId === fromPaneId)
  const toVisiblePos = visibleIndices.findIndex(idx => state.panes[idx]!.paneId === toPaneId)
  if (fromVisiblePos < 0 || toVisiblePos < 0 || fromVisiblePos === toVisiblePos) return state

  const reorderedVisible = visibleIndices.map(idx => state.panes[idx]!)
  const [moved] = reorderedVisible.splice(fromVisiblePos, 1)
  reorderedVisible.splice(toVisiblePos, 0, moved!)

  const nextPanes = [...state.panes]
  for (let pos = 0; pos < visibleIndices.length; pos += 1) {
    nextPanes[visibleIndices[pos]!] = reorderedVisible[pos]!
  }
  const bucketKey = toConversationBucketKey(activeConversationId)
  return {
    ...state,
    panes: nextPanes,
    lastTouchedAtByConversation: withTouchedConversation(state, bucketKey, now),
  }
}

function closeMultiplePaneIds(
  state: ConversationPaneDockState,
  removeIds: ReadonlySet<string>,
  activeConversationId: string | null,
  preferredActiveId?: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  if (removeIds.size === 0) return state
  const nextPanes = state.panes.filter(pane => !removeIds.has(pane.paneId))
  if (nextPanes.length === state.panes.length) return state

  const nextByConv: Record<string, string> = {}
  for (const [convId, selectedId] of Object.entries(state.activePaneIdByConversation)) {
    if (!removeIds.has(selectedId)) nextByConv[convId] = selectedId
  }
  const nextGlobal = state.activeGlobalPaneId && !removeIds.has(state.activeGlobalPaneId)
    ? state.activeGlobalPaneId
    : null
  const visibleAfter = getVisiblePanesForConversation(nextPanes, activeConversationId)

  let nextActiveId: string | null = null
  if (visibleAfter.length > 0) {
    if (preferredActiveId && visibleAfter.some(pane => pane.paneId === preferredActiveId)) {
      nextActiveId = preferredActiveId
    } else {
      const resolved = resolveActivePaneId(
        { ...state, panes: nextPanes, activePaneIdByConversation: nextByConv, activeGlobalPaneId: nextGlobal },
        activeConversationId,
      )
      nextActiveId = resolved ?? visibleAfter[visibleAfter.length - 1]!.paneId
    }
  }

  const bucketKey = toConversationBucketKey(activeConversationId)
  const currentOpen = resolveRightDockOpen(state, activeConversationId)
  const nextConvOpen = visibleAfter.length > 0 ? currentOpen : false
  const nextOpenByConv: Record<string, boolean> = {
    ...(state.openByConversation ?? {}),
    [bucketKey]: nextConvOpen,
  }
  const nextState: ConversationPaneDockState = {
    ...state,
    open: nextConvOpen,
    panes: nextPanes,
    activePaneIdByConversation: nextByConv,
    activeGlobalPaneId: nextGlobal,
    openByConversation: nextOpenByConv,
    lastTouchedAtByConversation: withTouchedConversation(state, bucketKey, now),
  }
  return {
    ...nextState,
    ...recordActiveSelection(nextState, nextActiveId, activeConversationId),
  }
}

export function closeOtherPaneTabs(
  state: ConversationPaneDockState,
  keepPaneId: string,
  activeConversationId: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  const visible = getVisiblePanesForConversation(state.panes, activeConversationId)
  if (!visible.some(pane => pane.paneId === keepPaneId)) return state
  const removeIds = new Set(visible.filter(pane => pane.paneId !== keepPaneId).map(pane => pane.paneId))
  return closeMultiplePaneIds(state, removeIds, activeConversationId, keepPaneId, now)
}

export function closePaneTabsToRight(
  state: ConversationPaneDockState,
  pivotPaneId: string,
  activeConversationId: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  const visible = getVisiblePanesForConversation(state.panes, activeConversationId)
  const pivotIndex = visible.findIndex(pane => pane.paneId === pivotPaneId)
  if (pivotIndex < 0 || pivotIndex >= visible.length - 1) return state
  const removeIds = new Set(visible.slice(pivotIndex + 1).map(pane => pane.paneId))
  const currentActive = resolveActivePaneId(state, activeConversationId)
  const preferredActive = currentActive && !removeIds.has(currentActive) ? currentActive : pivotPaneId
  return closeMultiplePaneIds(state, removeIds, activeConversationId, preferredActive, now)
}

export function closeAllVisiblePaneTabs(
  state: ConversationPaneDockState,
  activeConversationId: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  const visible = getVisiblePanesForConversation(state.panes, activeConversationId)
  if (visible.length === 0) return state
  const removeIds = new Set(visible.map(pane => pane.paneId))
  return closeMultiplePaneIds(state, removeIds, activeConversationId, null, now)
}

export function closePaneTab(
  state: ConversationPaneDockState,
  paneId: string,
  activeConversationId: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  const visibleBefore = getVisiblePanesForConversation(state.panes, activeConversationId)
  const closedVisibleIndex = visibleBefore.findIndex(pane => pane.paneId === paneId)
  const nextPanes = state.panes.filter(pane => pane.paneId !== paneId)
  if (nextPanes.length === state.panes.length) return state

  const nextByConv: Record<string, string> = {}
  for (const [convId, selectedId] of Object.entries(state.activePaneIdByConversation)) {
    if (selectedId !== paneId) nextByConv[convId] = selectedId
  }
  const nextGlobal = state.activeGlobalPaneId === paneId ? null : state.activeGlobalPaneId
  const visibleAfter = getVisiblePanesForConversation(nextPanes, activeConversationId)

  let nextActiveId: string | null = null
  if (visibleAfter.length > 0) {
    const currentResolved = resolveActivePaneId(
      { ...state, panes: nextPanes, activePaneIdByConversation: nextByConv, activeGlobalPaneId: nextGlobal },
      activeConversationId,
    )
    if (currentResolved && visibleAfter.some(pane => pane.paneId === currentResolved)) {
      nextActiveId = currentResolved
    } else if (closedVisibleIndex >= 0) {
      const neighborIndex = Math.min(closedVisibleIndex, visibleAfter.length - 1)
      nextActiveId = visibleAfter[neighborIndex]!.paneId
    } else {
      nextActiveId = visibleAfter[visibleAfter.length - 1]!.paneId
    }
  }

  const bucketKey = toConversationBucketKey(activeConversationId)
  const currentOpen = resolveRightDockOpen(state, activeConversationId)
  const nextConvOpen = visibleAfter.length > 0 ? currentOpen : false
  const nextOpenByConv: Record<string, boolean> = {
    ...(state.openByConversation ?? {}),
    [bucketKey]: nextConvOpen,
  }

  const nextState: ConversationPaneDockState = {
    ...state,
    open: nextConvOpen,
    panes: nextPanes,
    activePaneIdByConversation: nextByConv,
    activeGlobalPaneId: nextGlobal,
    openByConversation: nextOpenByConv,
    lastTouchedAtByConversation: withTouchedConversation(state, bucketKey, now),
  }
  return {
    ...nextState,
    ...recordActiveSelection(nextState, nextActiveId, activeConversationId),
  }
}

export function setRightDockOpen(
  state: ConversationPaneDockState,
  open: boolean,
  activeConversationId?: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  if (activeConversationId === undefined) {
    return state.open === open ? state : { ...state, open }
  }
  const bucketKey = toConversationBucketKey(activeConversationId)
  const prevExplicit = state.openByConversation?.[bucketKey]
  if (prevExplicit === open && state.open === open) return state
  const nextOpenByConv: Record<string, boolean> = {
    ...(state.openByConversation ?? {}),
    [bucketKey]: open,
  }
  const next: ConversationPaneDockState = {
    ...state,
    open,
    openByConversation: nextOpenByConv,
    lastTouchedAtByConversation: withTouchedConversation(state, bucketKey, now),
  }
  return pruneConversationsByLru(next, RIGHT_DOCK_MAX_CONVERSATIONS, activeConversationId)
}

export function setRightDockWidth(
  state: ConversationPaneDockState,
  widthPx: number,
  containerWidthPx?: number,
): ConversationPaneDockState {
  const clamped = clampRightDockWidth(widthPx, containerWidthPx)
  return state.widthPx === clamped ? state : { ...state, widthPx: clamped }
}

/**
 * Refresh LRU recency timestamp when visiting a conversation that already has persisted dock state.
 * Never pollutes state for conversations that have no panes and no explicit dock preference.
 */
export function touchConversationDock(
  state: ConversationPaneDockState,
  activeConversationId: string | null,
  now = Date.now(),
): ConversationPaneDockState {
  if (!activeConversationId) return state
  const bucketKey = toConversationBucketKey(activeConversationId)
  const hasState = state.panes.some(p => p.scope === 'conversation' && p.conversationId === bucketKey)
    || bucketKey in (state.openByConversation ?? {})
    || bucketKey in state.activePaneIdByConversation
  if (!hasState) return state
  const prevTs = state.lastTouchedAtByConversation?.[bucketKey] ?? 0
  if (now <= prevTs) return state
  return {
    ...state,
    lastTouchedAtByConversation: withTouchedConversation(state, bucketKey, now),
  }
}

/**
 * Seamlessly hand off any right panes opened while drafting a new conversation (`conversationId === null`)
 * to the newly created `targetConversationId`, preserving tab order, params, active card, and open state.
 */
export function migrateDraftPanesToConversation(
  state: ConversationPaneDockState,
  targetConversationId: string,
  now = Date.now(),
): ConversationPaneDockState {
  const targetKey = typeof targetConversationId === 'string' ? targetConversationId.trim() : ''
  if (!targetKey || targetKey === DRAFT_CONVERSATION_STORAGE_KEY) return state

  const draftPanes = state.panes.filter(
    pane => pane.scope === 'conversation' && (pane.conversationId === null || pane.conversationId === undefined),
  )
  const openByConv = state.openByConversation ?? {}
  const draftOpen = openByConv[DRAFT_CONVERSATION_STORAGE_KEY]
  const draftActive = state.activePaneIdByConversation[DRAFT_CONVERSATION_STORAGE_KEY]

  if (draftPanes.length === 0 && draftOpen === undefined && draftActive === undefined) {
    return state
  }

  const migratedPanes = enforcePerBucketPaneLimits(
    state.panes.map(pane =>
      pane.scope === 'conversation' && (pane.conversationId === null || pane.conversationId === undefined)
        ? { ...pane, conversationId: targetKey }
        : pane
    ),
  )
  const migratedPaneIds = new Set(migratedPanes.map(pane => pane.paneId))

  const nextActiveByConv: Record<string, string> = { ...state.activePaneIdByConversation }
  delete nextActiveByConv[DRAFT_CONVERSATION_STORAGE_KEY]
  if (draftActive && migratedPaneIds.has(draftActive)) {
    nextActiveByConv[targetKey] = draftActive
  } else if (draftPanes.length > 0 && !nextActiveByConv[targetKey]) {
    const lastDraftPane = draftPanes[draftPanes.length - 1]
    if (lastDraftPane && migratedPaneIds.has(lastDraftPane.paneId)) {
      nextActiveByConv[targetKey] = lastDraftPane.paneId
    }
  }

  const nextOpenByConv: Record<string, boolean> = { ...openByConv }
  delete nextOpenByConv[DRAFT_CONVERSATION_STORAGE_KEY]
  if (typeof draftOpen === 'boolean') {
    nextOpenByConv[targetKey] = draftOpen
  } else if (draftPanes.length > 0 && state.open) {
    nextOpenByConv[targetKey] = true
  }

  const nextTouchedByConv: Record<string, number> = { ...(state.lastTouchedAtByConversation ?? {}) }
  delete nextTouchedByConv[DRAFT_CONVERSATION_STORAGE_KEY]
  nextTouchedByConv[targetKey] = now

  const nextState: ConversationPaneDockState = {
    ...state,
    open: typeof nextOpenByConv[targetKey] === 'boolean' ? nextOpenByConv[targetKey]! : state.open,
    panes: migratedPanes,
    activePaneIdByConversation: nextActiveByConv,
    openByConversation: nextOpenByConv,
    lastTouchedAtByConversation: nextTouchedByConv,
  }
  return pruneConversationsByLru(nextState, RIGHT_DOCK_MAX_CONVERSATIONS, targetKey)
}

type CreatedConversationHandoffListener = (conversationId: string) => void

const createdHandoffListenersByStorageKey = new Map<string, Set<CreatedConversationHandoffListener>>()

/** Notify active right-dock controllers for `hostId` to migrate draft (`null`) panes to a newly created conversation. */
export function notifyCreatedConversationHandoff(hostId: string | undefined, conversationId: string): void {
  const storageKey = buildRightDockStorageKey(hostId)
  const listeners = createdHandoffListenersByStorageKey.get(storageKey)
  if (!listeners || listeners.size === 0) return
  for (const listener of [...listeners]) {
    try {
      listener(conversationId)
    } catch { /* Isolate subscriber failures. */ }
  }
}

export function subscribeCreatedConversationHandoff(
  hostId: string | undefined,
  listener: CreatedConversationHandoffListener,
): () => void {
  const storageKey = buildRightDockStorageKey(hostId)
  let set = createdHandoffListenersByStorageKey.get(storageKey)
  if (!set) {
    set = new Set()
    createdHandoffListenersByStorageKey.set(storageKey, set)
  }
  set.add(listener)
  return () => {
    const current = createdHandoffListenersByStorageKey.get(storageKey)
    if (!current) return
    current.delete(listener)
    if (current.size === 0) createdHandoffListenersByStorageKey.delete(storageKey)
  }
}
