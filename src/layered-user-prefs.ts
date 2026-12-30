import { useEffect, useState } from 'cordisx/react'
import {
  broadcastComposerStatusLayout,
  type ComposerStatusLayoutState,
  DEFAULT_COMPOSER_STATUS_LAYOUT,
  normalizeComposerStatusLayout,
  readPersistedStatusLayout,
  writePersistedStatusLayout,
} from './composer-status-layout.js'
import {
  DEFAULT_QUEUE_SHORTCUT,
  DEFAULT_RUNNING_SUBMIT_BEHAVIOR,
  DEFAULT_STEER_SHORTCUT,
  normalizeRunningSubmitBehavior,
  normalizeShortcutBinding,
  type RunningSubmitBehavior,
} from './composer-submit-preferences.js'
import {
  readConversationsUiPreferences,
  setAutoCollapseOffline,
  setDefaultCloneDir,
  setQueueShortcut,
  setRunningSubmitDefault,
  setShowRightDockHideButton,
  setShowSessionTimeline,
  setSteerShortcut,
  writeConversationsUiPreferences,
} from './conversations-ui-preferences.js'
import type { GroupMode, OrganizationState } from './organization.js'
import { DEFAULT_CLONE_DIR, normalizeDefaultCloneDir } from './workspace-git-client.js'

export const CONVERSATIONS_UI_NAMESPACE = 'conversations.ui'

export const CONVERSATIONS_UI_PREF_KEYS = [
  'defaultTopCollapsed',
  'defaultBottomCollapsed',
  'groupMode',
  'defaultCollapsed',
  'listCollapsed',
  'autoCollapseOffline',
  'showSessionTimeline',
  'showRightDockHideButton',
  'defaultCloneDir',
  'runningSubmitDefault',
  'steerShortcut',
  'queueShortcut',
  'statusDockLayout',
] as const

export type ConversationsLayeredPrefKey = (typeof CONVERSATIONS_UI_PREF_KEYS)[number]
export type LayeredConfigLayerName = 'default' | 'platform' | 'team' | 'user'

export type ConversationsStatusDockLayoutPref = {
  readonly version: 2
  readonly hiddenIds: readonly string[]
  readonly topLeftOrder: readonly string[]
  readonly topRightOrder: readonly string[]
  readonly bottomLeftOrder: readonly string[]
  readonly bottomRightOrder: readonly string[]
}

export type ConversationsLayeredValues = {
  readonly defaultTopCollapsed: boolean
  readonly defaultBottomCollapsed: boolean
  readonly groupMode: GroupMode
  readonly defaultCollapsed: boolean
  readonly listCollapsed: boolean
  readonly autoCollapseOffline: boolean
  readonly showSessionTimeline: boolean
  readonly showRightDockHideButton: boolean
  readonly defaultCloneDir: string
  readonly runningSubmitDefault: RunningSubmitBehavior
  readonly steerShortcut: string
  readonly queueShortcut: string
  readonly statusDockLayout: ConversationsStatusDockLayoutPref
}

export type ConversationsLayeredState = {
  readonly status: 'idle' | 'loading' | 'ready' | 'unavailable'
  readonly synced: boolean
  readonly canManagePlatform: boolean
  readonly effective: ConversationsLayeredValues
  readonly provenance: Readonly<Record<ConversationsLayeredPrefKey, LayeredConfigLayerName>>
  readonly locked: Readonly<Record<ConversationsLayeredPrefKey, boolean>>
  readonly lockedKeys: readonly string[]
}

type SessionPrincipalLike = {
  readonly mode?: string
}

type PrincipalWindow = Window & {
  readonly __cordisxSessionPrincipalV1?: SessionPrincipalLike
}

type LayeredApiResponse = {
  readonly effective?: unknown
  readonly provenance?: Readonly<Record<string, unknown>>
  readonly locked?: Readonly<Record<string, unknown>>
  readonly lockedKeys?: readonly string[]
  readonly canManagePlatform?: boolean
}

const VALID_GROUP_MODES = new Set<string>(['custom', 'project', 'model', 'runtime', 'tag'])

export const DEFAULT_STATUS_DOCK_LAYOUT_PREF: ConversationsStatusDockLayoutPref = Object.freeze({
  version: 2,
  hiddenIds: Object.freeze([]),
  topLeftOrder: Object.freeze([]),
  topRightOrder: Object.freeze([]),
  bottomLeftOrder: Object.freeze([]),
  bottomRightOrder: Object.freeze([]),
})

export const DEFAULT_CONVERSATIONS_LAYERED_VALUES: ConversationsLayeredValues = Object.freeze({
  defaultTopCollapsed: false,
  defaultBottomCollapsed: false,
  groupMode: 'custom',
  defaultCollapsed: false,
  listCollapsed: false,
  autoCollapseOffline: true,
  showSessionTimeline: true,
  showRightDockHideButton: true,
  defaultCloneDir: DEFAULT_CLONE_DIR,
  runningSubmitDefault: DEFAULT_RUNNING_SUBMIT_BEHAVIOR,
  steerShortcut: DEFAULT_STEER_SHORTCUT,
  queueShortcut: DEFAULT_QUEUE_SHORTCUT,
  statusDockLayout: DEFAULT_STATUS_DOCK_LAYOUT_PREF,
})

const DEFAULT_PROVENANCE: Readonly<Record<ConversationsLayeredPrefKey, LayeredConfigLayerName>> = Object.freeze({
  defaultTopCollapsed: 'default',
  defaultBottomCollapsed: 'default',
  groupMode: 'default',
  defaultCollapsed: 'default',
  listCollapsed: 'default',
  autoCollapseOffline: 'default',
  showSessionTimeline: 'default',
  showRightDockHideButton: 'default',
  defaultCloneDir: 'default',
  runningSubmitDefault: 'default',
  steerShortcut: 'default',
  queueShortcut: 'default',
  statusDockLayout: 'default',
})

const DEFAULT_LOCKED: Readonly<Record<ConversationsLayeredPrefKey, boolean>> = Object.freeze({
  defaultTopCollapsed: false,
  defaultBottomCollapsed: false,
  groupMode: false,
  defaultCollapsed: false,
  listCollapsed: false,
  autoCollapseOffline: false,
  showSessionTimeline: false,
  showRightDockHideButton: false,
  defaultCloneDir: false,
  runningSubmitDefault: false,
  steerShortcut: false,
  queueShortcut: false,
  statusDockLayout: false,
})

export const INITIAL_CONVERSATIONS_LAYERED_STATE: ConversationsLayeredState = Object.freeze({
  status: 'idle',
  synced: false,
  canManagePlatform: false,
  effective: DEFAULT_CONVERSATIONS_LAYERED_VALUES,
  provenance: DEFAULT_PROVENANCE,
  locked: DEFAULT_LOCKED,
  lockedKeys: Object.freeze([]),
})

let currentState: ConversationsLayeredState = INITIAL_CONVERSATIONS_LAYERED_STATE
let inFlightHydration: Promise<ConversationsLayeredState> | undefined
const subscribers = new Set<(state: ConversationsLayeredState) => void>()

function emit(next: ConversationsLayeredState): void {
  currentState = next
  for (const listener of [...subscribers]) {
    try {
      listener(next)
    } catch {
      /* Isolate subscriber failures. */
    }
  }
}

export function getLayeredConversationsPrefsSnapshot(): ConversationsLayeredState {
  return currentState
}

export function subscribeLayeredConversationsPrefs(
  listener: (state: ConversationsLayeredState) => void,
): () => void {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

export function resetLayeredConversationsPrefsForTests(): void {
  currentState = INITIAL_CONVERSATIONS_LAYERED_STATE
  inFlightHydration = undefined
}

export function extractStatusDockLayoutPref(layout: ComposerStatusLayoutState): ConversationsStatusDockLayoutPref {
  const normalized = normalizeComposerStatusLayout(layout)
  return {
    version: 2,
    hiddenIds: [...normalized.hiddenIds],
    topLeftOrder: [...normalized.topLeftOrder],
    topRightOrder: [...normalized.topRightOrder],
    bottomLeftOrder: [...normalized.bottomLeftOrder],
    bottomRightOrder: [...normalized.bottomRightOrder],
  }
}

export function applyLayeredPrefsToStatusLayout(
  current: ComposerStatusLayoutState,
  effective: Pick<ConversationsLayeredValues, 'defaultTopCollapsed' | 'defaultBottomCollapsed' | 'statusDockLayout'>,
): ComposerStatusLayoutState {
  const normalized = normalizeComposerStatusLayout({
    ...current,
    hiddenIds: effective.statusDockLayout.hiddenIds,
    topLeftOrder: effective.statusDockLayout.topLeftOrder,
    topRightOrder: effective.statusDockLayout.topRightOrder,
    bottomLeftOrder: effective.statusDockLayout.bottomLeftOrder,
    bottomRightOrder: effective.statusDockLayout.bottomRightOrder,
    defaultTopCollapsed: effective.defaultTopCollapsed,
    defaultBottomCollapsed: effective.defaultBottomCollapsed,
  })
  const topCollapsed = effective.defaultTopCollapsed
    ? true
    : Boolean(current.defaultTopCollapsed) !== effective.defaultTopCollapsed
    ? false
    : Boolean(current.topCollapsed)
  const bottomCollapsed = effective.defaultBottomCollapsed
    ? true
    : Boolean(current.defaultBottomCollapsed) !== effective.defaultBottomCollapsed
    ? false
    : Boolean(current.bottomCollapsed)
  return {
    ...normalized,
    topCollapsed,
    bottomCollapsed,
  }
}

function normalizeLayerName(value: unknown): LayeredConfigLayerName {
  return value === 'platform' || value === 'team' || value === 'user' ? value : 'default'
}

export function parseConversationsLayeredValues(raw: unknown): ConversationsLayeredValues {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return DEFAULT_CONVERSATIONS_LAYERED_VALUES
  }
  const record = raw as Record<string, unknown>
  const groupModeRaw = record.groupMode
  const groupMode: GroupMode = typeof groupModeRaw === 'string' && VALID_GROUP_MODES.has(groupModeRaw)
    ? groupModeRaw as GroupMode
    : 'custom'
  const dockNormalized = normalizeComposerStatusLayout(record.statusDockLayout ?? DEFAULT_COMPOSER_STATUS_LAYOUT)
  return Object.freeze({
    defaultTopCollapsed: record.defaultTopCollapsed === true,
    defaultBottomCollapsed: record.defaultBottomCollapsed === true,
    groupMode,
    defaultCollapsed: record.defaultCollapsed === true,
    listCollapsed: record.listCollapsed === true,
    autoCollapseOffline: typeof record.autoCollapseOffline === 'boolean' ? record.autoCollapseOffline : true,
    showSessionTimeline: typeof record.showSessionTimeline === 'boolean' ? record.showSessionTimeline : true,
    showRightDockHideButton: typeof record.showRightDockHideButton === 'boolean'
      ? record.showRightDockHideButton
      : true,
    defaultCloneDir: normalizeDefaultCloneDir(record.defaultCloneDir),
    runningSubmitDefault: normalizeRunningSubmitBehavior(record.runningSubmitDefault),
    steerShortcut: normalizeShortcutBinding(record.steerShortcut, DEFAULT_STEER_SHORTCUT),
    queueShortcut: normalizeShortcutBinding(record.queueShortcut, DEFAULT_QUEUE_SHORTCUT),
    statusDockLayout: Object.freeze(extractStatusDockLayoutPref(dockNormalized)),
  })
}

function parseLayeredResponse(payload: LayeredApiResponse): ConversationsLayeredState {
  const effective = parseConversationsLayeredValues(payload.effective)
  const provenance: Record<ConversationsLayeredPrefKey, LayeredConfigLayerName> = {
    defaultTopCollapsed: normalizeLayerName(payload.provenance?.defaultTopCollapsed),
    defaultBottomCollapsed: normalizeLayerName(payload.provenance?.defaultBottomCollapsed),
    groupMode: normalizeLayerName(payload.provenance?.groupMode),
    defaultCollapsed: normalizeLayerName(payload.provenance?.defaultCollapsed),
    listCollapsed: normalizeLayerName(payload.provenance?.listCollapsed),
    autoCollapseOffline: normalizeLayerName(payload.provenance?.autoCollapseOffline),
    showSessionTimeline: normalizeLayerName(payload.provenance?.showSessionTimeline),
    showRightDockHideButton: normalizeLayerName(payload.provenance?.showRightDockHideButton),
    defaultCloneDir: normalizeLayerName(payload.provenance?.defaultCloneDir),
    runningSubmitDefault: normalizeLayerName(payload.provenance?.runningSubmitDefault),
    steerShortcut: normalizeLayerName(payload.provenance?.steerShortcut),
    queueShortcut: normalizeLayerName(payload.provenance?.queueShortcut),
    statusDockLayout: normalizeLayerName(payload.provenance?.statusDockLayout),
  }
  const locked: Record<ConversationsLayeredPrefKey, boolean> = {
    defaultTopCollapsed: payload.locked?.defaultTopCollapsed === true,
    defaultBottomCollapsed: payload.locked?.defaultBottomCollapsed === true,
    groupMode: payload.locked?.groupMode === true,
    defaultCollapsed: payload.locked?.defaultCollapsed === true,
    listCollapsed: payload.locked?.listCollapsed === true,
    autoCollapseOffline: payload.locked?.autoCollapseOffline === true,
    showSessionTimeline: payload.locked?.showSessionTimeline === true,
    showRightDockHideButton: payload.locked?.showRightDockHideButton === true,
    defaultCloneDir: payload.locked?.defaultCloneDir === true,
    runningSubmitDefault: payload.locked?.runningSubmitDefault === true,
    steerShortcut: payload.locked?.steerShortcut === true,
    queueShortcut: payload.locked?.queueShortcut === true,
    statusDockLayout: payload.locked?.statusDockLayout === true,
  }
  const lockedKeys = Array.isArray(payload.lockedKeys)
    ? Object.freeze(payload.lockedKeys.filter((item): item is string => typeof item === 'string'))
    : Object.freeze([])
  return Object.freeze({
    status: 'ready',
    synced: true,
    canManagePlatform: payload.canManagePlatform === true,
    effective,
    provenance: Object.freeze(provenance),
    locked: Object.freeze(locked),
    lockedKeys,
  })
}

function resolveTargetWindow(win?: Window | null): Window | undefined {
  if (win !== undefined) return win ?? undefined
  return typeof window !== 'undefined' ? window : undefined
}

export function canProbeLayeredConversationsConfig(win?: Window | null): boolean {
  const target = resolveTargetWindow(win)
  if (!target) return false
  const fetchFn = target.fetch ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined)
  if (typeof fetchFn !== 'function') return false
  const principal = (target as PrincipalWindow).__cordisxSessionPrincipalV1
  if (principal?.mode === 'guest-readonly') return false
  const protocol = target.location?.protocol
  return protocol === 'http:' || protocol === 'https:'
}

function getFetch(win?: Window | null): typeof fetch | undefined {
  const target = resolveTargetWindow(win)
  if (target && typeof target.fetch === 'function') return target.fetch.bind(target)
  return typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined
}

function syncEffectiveToLocalStores(effective: ConversationsLayeredValues): void {
  const currentUi = readConversationsUiPreferences()
  let nextUi = currentUi
  if (nextUi.showSessionTimeline !== effective.showSessionTimeline) {
    nextUi = setShowSessionTimeline(nextUi, effective.showSessionTimeline)
  }
  if (nextUi.showRightDockHideButton !== effective.showRightDockHideButton) {
    nextUi = setShowRightDockHideButton(nextUi, effective.showRightDockHideButton)
  }
  if (nextUi.autoCollapseOffline !== effective.autoCollapseOffline) {
    nextUi = setAutoCollapseOffline(nextUi, effective.autoCollapseOffline)
  }
  if (nextUi.defaultCloneDir !== effective.defaultCloneDir) {
    nextUi = setDefaultCloneDir(nextUi, effective.defaultCloneDir)
  }
  if (nextUi.runningSubmitDefault !== effective.runningSubmitDefault) {
    nextUi = setRunningSubmitDefault(nextUi, effective.runningSubmitDefault)
  }
  if (nextUi.steerShortcut !== effective.steerShortcut) {
    nextUi = setSteerShortcut(nextUi, effective.steerShortcut)
  }
  if (nextUi.queueShortcut !== effective.queueShortcut) {
    nextUi = setQueueShortcut(nextUi, effective.queueShortcut)
  }
  if (nextUi !== currentUi) {
    writeConversationsUiPreferences(nextUi)
  }
  const currentLayout = readPersistedStatusLayout()
  const nextLayout = applyLayeredPrefsToStatusLayout(currentLayout, effective)
  if (JSON.stringify(currentLayout) !== JSON.stringify(nextLayout)) {
    writePersistedStatusLayout(nextLayout)
    broadcastComposerStatusLayout(nextLayout)
  }
}

export function hasUserLayeredOverrides(state: ConversationsLayeredState): boolean {
  if (!state.synced) return false
  return CONVERSATIONS_UI_PREF_KEYS.some(key => state.provenance[key] === 'user' && !state.locked[key])
}

/**
 * Probe `/api/config/layers/conversations.ui` (abortable) and hydrate effective values,
 * provenance, and lock metadata. Falls back cleanly with zero errors on 404/older Host/guest mode.
 */
export async function hydrateLayeredConversationsPrefs(options?: {
  readonly win?: Window | null
  readonly signal?: AbortSignal
  readonly force?: boolean
}): Promise<ConversationsLayeredState> {
  const win = options?.win
  if (!canProbeLayeredConversationsConfig(win)) {
    const unavailable: ConversationsLayeredState = {
      ...INITIAL_CONVERSATIONS_LAYERED_STATE,
      status: 'unavailable',
      synced: false,
    }
    if (currentState.status !== 'unavailable') emit(unavailable)
    return unavailable
  }
  if (!options?.force && currentState.status === 'ready') return currentState
  if (!options?.force && inFlightHydration) return inFlightHydration

  const fetchFn = getFetch(win)
  if (!fetchFn) {
    const unavailable: ConversationsLayeredState = {
      ...INITIAL_CONVERSATIONS_LAYERED_STATE,
      status: 'unavailable',
      synced: false,
    }
    emit(unavailable)
    return unavailable
  }

  const run = (async (): Promise<ConversationsLayeredState> => {
    try {
      const response = await fetchFn(`/api/config/layers/${CONVERSATIONS_UI_NAMESPACE}`, {
        credentials: 'same-origin',
        ...(options?.signal ? { signal: options.signal } : {}),
      })
      if (!response.ok) {
        const unavailable: ConversationsLayeredState = {
          ...INITIAL_CONVERSATIONS_LAYERED_STATE,
          status: 'unavailable',
          synced: false,
        }
        emit(unavailable)
        return unavailable
      }
      const payload = await response.json() as LayeredApiResponse
      if (!payload || typeof payload !== 'object' || !payload.effective) {
        const unavailable: ConversationsLayeredState = {
          ...INITIAL_CONVERSATIONS_LAYERED_STATE,
          status: 'unavailable',
          synced: false,
        }
        emit(unavailable)
        return unavailable
      }
      const next = parseLayeredResponse(payload)
      syncEffectiveToLocalStores(next.effective)
      emit(next)
      return next
    } catch {
      if (options?.signal?.aborted) return currentState
      const unavailable: ConversationsLayeredState = {
        ...INITIAL_CONVERSATIONS_LAYERED_STATE,
        status: 'unavailable',
        synced: false,
      }
      emit(unavailable)
      return unavailable
    } finally {
      inFlightHydration = undefined
    }
  })()

  inFlightHydration = run
  return run
}

/** Persist unlocked user edits to `PUT /api/config/user/conversations.ui` when layered config is active. */
export async function saveLayeredConversationsPrefs(
  patch: Partial<ConversationsLayeredValues>,
  win?: Window | null,
): Promise<ConversationsLayeredState> {
  if (!currentState.synced || !canProbeLayeredConversationsConfig(win)) return currentState
  const filtered: Record<string, unknown> = {}
  for (const key of CONVERSATIONS_UI_PREF_KEYS) {
    if (!Object.hasOwn(patch, key)) continue
    if (currentState.locked[key]) continue
    const val = patch[key]
    if (val !== undefined) filtered[key] = val
  }
  if (Object.keys(filtered).length === 0) return currentState

  const fetchFn = getFetch(win)
  if (!fetchFn) return currentState

  try {
    const response = await fetchFn(`/api/config/user/${CONVERSATIONS_UI_NAMESPACE}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ values: filtered }),
    })
    if (!response.ok) return currentState
    const payload = await response.json() as LayeredApiResponse
    if (payload && typeof payload === 'object' && payload.effective) {
      const next = parseLayeredResponse(payload)
      syncEffectiveToLocalStores(next.effective)
      emit(next)
      return next
    }
  } catch {
    // Keep optimistic localStorage value on transient network errors.
  }
  return currentState
}

/** Delete one user override via `DELETE /api/config/user/conversations.ui/:key` to restore platform/team/default. */
export async function resetLayeredConversationsPrefKey(
  key: ConversationsLayeredPrefKey,
  win?: Window | null,
): Promise<ConversationsLayeredState> {
  if (!currentState.synced || !canProbeLayeredConversationsConfig(win)) return currentState
  const fetchFn = getFetch(win)
  if (!fetchFn) return currentState

  try {
    const response = await fetchFn(`/api/config/user/${CONVERSATIONS_UI_NAMESPACE}/${encodeURIComponent(key)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    })
    if (!response.ok) return currentState
    const payload = await response.json() as LayeredApiResponse
    if (payload && typeof payload === 'object' && payload.effective) {
      const next = parseLayeredResponse(payload)
      syncEffectiveToLocalStores(next.effective)
      emit(next)
      return next
    }
  } catch {
    // Keep current state cleanly if offline.
  }
  return currentState
}

/** Delete all unlocked user-layer overrides in `conversations.ui` to restore platform defaults. */
export async function resetAllLayeredConversationsOverrides(
  win?: Window | null,
): Promise<ConversationsLayeredState> {
  if (!currentState.synced) return currentState
  const keysToReset = CONVERSATIONS_UI_PREF_KEYS.filter(
    key => currentState.provenance[key] === 'user' && !currentState.locked[key],
  )
  let latest = currentState
  for (const key of keysToReset) {
    latest = await resetLayeredConversationsPrefKey(key, win)
  }
  return latest
}

export function reconcileOrgWithLayeredPrefs(
  current: OrganizationState,
  state: ConversationsLayeredState,
): OrganizationState {
  if (!state.synced) return current
  if (
    current.groupMode === state.effective.groupMode
    && (current.defaultCollapsed === true) === state.effective.defaultCollapsed
    && current.listCollapsed === state.effective.listCollapsed
  ) {
    return current
  }
  return {
    ...current,
    groupMode: state.effective.groupMode,
    ...(state.effective.defaultCollapsed ? { defaultCollapsed: true } : { defaultCollapsed: false }),
    listCollapsed: state.effective.listCollapsed,
  }
}

export function guardLayeredOrgMutation(
  current: OrganizationState,
  rawUpdated: OrganizationState,
  state: ConversationsLayeredState,
): {
  readonly next: OrganizationState
  readonly patch?: Partial<ConversationsLayeredValues>
} {
  if (!state.synced) return { next: rawUpdated }
  const nextGroupMode = state.locked.groupMode ? state.effective.groupMode : rawUpdated.groupMode
  const nextDefaultCollapsed = state.locked.defaultCollapsed
    ? state.effective.defaultCollapsed
    : rawUpdated.defaultCollapsed === true
  const nextListCollapsed = state.locked.listCollapsed ? state.effective.listCollapsed : rawUpdated.listCollapsed
  const next: OrganizationState = {
    ...rawUpdated,
    groupMode: nextGroupMode,
    ...(nextDefaultCollapsed ? { defaultCollapsed: true } : { defaultCollapsed: false }),
    listCollapsed: nextListCollapsed,
  }
  const patch: {
    groupMode?: GroupMode
    defaultCollapsed?: boolean
    listCollapsed?: boolean
  } = {}
  if (!state.locked.groupMode && next.groupMode !== current.groupMode) patch.groupMode = next.groupMode
  if (!state.locked.defaultCollapsed && (next.defaultCollapsed === true) !== (current.defaultCollapsed === true)) {
    patch.defaultCollapsed = next.defaultCollapsed === true
  }
  if (!state.locked.listCollapsed && next.listCollapsed !== current.listCollapsed) {
    patch.listCollapsed = next.listCollapsed
  }
  return {
    next,
    ...(Object.keys(patch).length > 0 ? { patch } : {}),
  }
}

/** React hook subscribing to and abortably hydrating layered `conversations.ui` preferences. */
export function useLayeredConversationsPrefs(win?: Window | null): ConversationsLayeredState {
  const [state, setState] = useState<ConversationsLayeredState>(() => getLayeredConversationsPrefsSnapshot())

  useEffect(() => {
    setState(getLayeredConversationsPrefsSnapshot())
    const unsubscribe = subscribeLayeredConversationsPrefs(setState)
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined
    void hydrateLayeredConversationsPrefs({
      ...(win !== undefined ? { win } : {}),
      ...(controller ? { signal: controller.signal } : {}),
    })
    return () => {
      unsubscribe()
      controller?.abort()
    }
  }, [win])

  return state
}
