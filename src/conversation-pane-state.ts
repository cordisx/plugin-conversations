import type {
  ConversationPaneInstance,
  ConversationPaneInstancePatch,
  ConversationPaneProvider,
  ConversationPaneScope,
} from './conversation-pane-contract.js'

export const RIGHT_DOCK_DEFAULT_WIDTH_PX = 440
export const RIGHT_DOCK_MIN_WIDTH_PX = 300
export const RIGHT_DOCK_MAX_WIDTH_PX = 900
export const RIGHT_DOCK_MIN_CHAT_WIDTH_PX = 340
export const RIGHT_DOCK_MAX_TABS = 16
export const RIGHT_DOCK_STORAGE_KEY_PREFIX = 'cordisx.conversations.right-pane-dock.v1' as const

export type ConversationPaneDockState = {
  readonly open: boolean
  readonly widthPx: number
  readonly panes: readonly ConversationPaneInstance[]
  readonly activePaneIdByConversation: Readonly<Record<string, string>>
  readonly activeGlobalPaneId: string | null
}

export const INITIAL_RIGHT_DOCK_STATE: ConversationPaneDockState = {
  open: false,
  widthPx: RIGHT_DOCK_DEFAULT_WIDTH_PX,
  panes: [],
  activePaneIdByConversation: {},
  activeGlobalPaneId: null,
}

export type DockStorageLike = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function buildRightDockStorageKey(hostId?: string): string {
  const normalized = typeof hostId === 'string' && hostId.trim() ? hostId.trim() : 'default'
  return `${RIGHT_DOCK_STORAGE_KEY_PREFIX}:${normalized}`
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
  if (activeConversationId) {
    const convActive = state.activePaneIdByConversation[activeConversationId]
    if (convActive && visibleIds.has(convActive)) return convActive
  }
  if (state.activeGlobalPaneId && visibleIds.has(state.activeGlobalPaneId)) {
    return state.activeGlobalPaneId
  }
  return visible[visible.length - 1]!.paneId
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
  if (!paneId) {
    if (!activeConversationId) {
      return {
        activePaneIdByConversation: state.activePaneIdByConversation,
        activeGlobalPaneId: null,
      }
    }
    const nextByConv = { ...state.activePaneIdByConversation }
    delete nextByConv[activeConversationId]
    return {
      activePaneIdByConversation: nextByConv,
      activeGlobalPaneId: state.activeGlobalPaneId,
    }
  }
  const pane = state.panes.find(item => item.paneId === paneId)
  const nextByConv = activeConversationId
    ? { ...state.activePaneIdByConversation, [activeConversationId]: paneId }
    : state.activePaneIdByConversation
  const nextGlobal = pane?.scope === 'global' || !activeConversationId ? paneId : state.activeGlobalPaneId
  return {
    activePaneIdByConversation: nextByConv,
    activeGlobalPaneId: nextGlobal,
  }
}

export function openPaneTab(
  state: ConversationPaneDockState,
  input: {
    readonly provider: Pick<ConversationPaneProvider, 'type' | 'title' | 'defaultParams' | 'defaultScope'>
    readonly activeConversationId: string | null
    readonly paneId?: string
    readonly title?: string
    readonly targetNodeId?: string
    readonly params?: Readonly<Record<string, unknown>>
    readonly scope?: ConversationPaneScope
  },
): { readonly state: ConversationPaneDockState; readonly pane: ConversationPaneInstance } {
  const scope: ConversationPaneScope = input.scope ?? input.provider.defaultScope ?? 'conversation'
  const paneId = input.paneId?.trim() || makePaneId()
  const title = (input.title?.trim() || input.provider.title).slice(0, 120)
  const params: Readonly<Record<string, unknown>> = {
    ...(input.provider.defaultParams ?? {}),
    ...(input.params ?? {}),
  }
  const pane: ConversationPaneInstance = {
    paneId,
    type: input.provider.type,
    title,
    ...(input.targetNodeId ? { targetNodeId: input.targetNodeId } : {}),
    params,
    scope,
    conversationId: scope === 'global' ? null : input.activeConversationId,
    createdAt: Date.now(),
  }
  const boundedPanes = state.panes.length >= RIGHT_DOCK_MAX_TABS
    ? [...state.panes.slice(state.panes.length - RIGHT_DOCK_MAX_TABS + 1), pane]
    : [...state.panes, pane]
  const intermediate: ConversationPaneDockState = {
    ...state,
    open: true,
    panes: boundedPanes,
  }
  return {
    pane,
    state: {
      ...intermediate,
      ...recordActiveSelection(intermediate, pane.paneId, input.activeConversationId),
    },
  }
}

export function selectPaneTab(
  state: ConversationPaneDockState,
  paneId: string,
  activeConversationId: string | null,
): ConversationPaneDockState {
  if (!state.panes.some(pane => pane.paneId === paneId)) return state
  return {
    ...state,
    open: true,
    ...recordActiveSelection(state, paneId, activeConversationId),
  }
}

export function updatePaneTab(
  state: ConversationPaneDockState,
  paneId: string,
  patch: ConversationPaneInstancePatch,
  activeConversationId: string | null,
): ConversationPaneDockState {
  let changed = false
  const nextPanes = state.panes.map(pane => {
    if (pane.paneId !== paneId) return pane
    changed = true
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
      ? (typeof patch.targetNodeId === 'string' && patch.targetNodeId.trim() ? patch.targetNodeId.trim() : undefined)
      : pane.targetNodeId
    const nextParams = patch.params && typeof patch.params === 'object' && !Array.isArray(patch.params)
      ? { ...pane.params, ...patch.params }
      : pane.params
    return {
      ...pane,
      title: nextTitle,
      scope: nextScope,
      conversationId: nextConversationId,
      params: nextParams,
      ...(nextTargetNodeId ? { targetNodeId: nextTargetNodeId } : {}),
    }
  })
  if (!changed) return state
  const updated: ConversationPaneDockState = {
    ...state,
    panes: nextPanes,
  }
  const activeId = resolveActivePaneId(updated, activeConversationId)
  return {
    ...updated,
    ...recordActiveSelection(updated, activeId, activeConversationId),
  }
}

export function togglePanePinScope(
  state: ConversationPaneDockState,
  paneId: string,
  activeConversationId: string | null,
): ConversationPaneDockState {
  const pane = state.panes.find(item => item.paneId === paneId)
  if (!pane) return state
  const nextScope: ConversationPaneScope = pane.scope === 'global' ? 'conversation' : 'global'
  return updatePaneTab(state, paneId, { scope: nextScope }, activeConversationId)
}

export function closePaneTab(
  state: ConversationPaneDockState,
  paneId: string,
  activeConversationId: string | null,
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

  const nextState: ConversationPaneDockState = {
    ...state,
    open: visibleAfter.length > 0 ? state.open : false,
    panes: nextPanes,
    activePaneIdByConversation: nextByConv,
    activeGlobalPaneId: nextGlobal,
  }
  return {
    ...nextState,
    ...recordActiveSelection(nextState, nextActiveId, activeConversationId),
  }
}

export function setRightDockOpen(state: ConversationPaneDockState, open: boolean): ConversationPaneDockState {
  return state.open === open ? state : { ...state, open }
}

export function setRightDockWidth(
  state: ConversationPaneDockState,
  widthPx: number,
  containerWidthPx?: number,
): ConversationPaneDockState {
  const clamped = clampRightDockWidth(widthPx, containerWidthPx)
  return state.widthPx === clamped ? state : { ...state, widthPx: clamped }
}

function sanitizePersistedParams(raw: unknown): Readonly<Record<string, unknown>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  try {
    const serialized = JSON.stringify(raw)
    if (!serialized || serialized.length > 16_384) return {}
    const parsed = JSON.parse(serialized) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch { /* Drop non-serializable params. */ }
  return {}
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
  return {
    paneId: paneId.slice(0, 128),
    type: type.slice(0, 80),
    title: title.slice(0, 120),
    scope,
    conversationId,
    params: sanitizePersistedParams(candidate.params),
    ...(targetNodeId ? { targetNodeId: targetNodeId.slice(0, 128) } : {}),
    ...(typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
      ? { createdAt: candidate.createdAt }
      : {}),
  }
}

export function normalizeRightDockState(raw: unknown): ConversationPaneDockState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return INITIAL_RIGHT_DOCK_STATE
  const obj = raw as Partial<ConversationPaneDockState>
  const seenIds = new Set<string>()
  const panes: ConversationPaneInstance[] = []
  if (Array.isArray(obj.panes)) {
    for (const item of obj.panes) {
      const normalized = sanitizePersistedPane(item)
      if (!normalized || seenIds.has(normalized.paneId)) continue
      seenIds.add(normalized.paneId)
      panes.push(normalized)
      if (panes.length >= RIGHT_DOCK_MAX_TABS) break
    }
  }
  const activePaneIdByConversation: Record<string, string> = {}
  if (obj.activePaneIdByConversation && typeof obj.activePaneIdByConversation === 'object') {
    for (const [convId, paneId] of Object.entries(obj.activePaneIdByConversation)) {
      if (convId && typeof paneId === 'string' && seenIds.has(paneId)) {
        activePaneIdByConversation[convId] = paneId
      }
    }
  }
  const activeGlobalPaneId = typeof obj.activeGlobalPaneId === 'string' && seenIds.has(obj.activeGlobalPaneId)
    ? obj.activeGlobalPaneId
    : null
  const widthPx = clampRightDockWidth(typeof obj.widthPx === 'number' ? obj.widthPx : RIGHT_DOCK_DEFAULT_WIDTH_PX)
  return {
    open: Boolean(obj.open) && panes.length > 0,
    widthPx,
    panes,
    activePaneIdByConversation,
    activeGlobalPaneId,
  }
}

function resolveDefaultStorage(): DockStorageLike | undefined {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch { /* Storage unavailable in restricted/private environments. */ }
  return undefined
}

export function readPersistedRightDockState(
  storageKey: string,
  storage: DockStorageLike | undefined = resolveDefaultStorage(),
): ConversationPaneDockState {
  if (!storage) return INITIAL_RIGHT_DOCK_STATE
  try {
    const raw = storage.getItem(storageKey)
    if (!raw) return INITIAL_RIGHT_DOCK_STATE
    return normalizeRightDockState(JSON.parse(raw) as unknown)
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
  try {
    storage.setItem(storageKey, JSON.stringify(normalizeRightDockState(state)))
  } catch { /* Best-effort persistence. */ }
}
