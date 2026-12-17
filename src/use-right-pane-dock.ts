import { useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import {
  type ConversationPaneCloseMode,
  type ConversationPaneIconLayer,
  type ConversationPaneInstance,
  type ConversationPaneInstancePatch,
  type ConversationPaneProvider,
  type ConversationPaneScope,
  type ConversationsPaneRegistryService,
  getDefaultConversationPaneRegistry,
} from './conversation-pane-contract.js'
import {
  buildRightDockStorageKey,
  closeAllVisiblePaneTabs,
  closeOtherPaneTabs,
  closePaneTab,
  closePaneTabsToRight,
  type ConversationPaneDockState,
  type DockStorageLike,
  getVisiblePanesForConversation,
  migrateDraftPanesToConversation,
  openPaneTab,
  readPersistedRightDockState,
  renamePaneTab,
  reorderPaneTabs,
  resolveActivePaneId,
  resolveRightDockOpen,
  selectPaneTab,
  setRightDockOpen,
  setRightDockWidth,
  subscribeCreatedConversationHandoff,
  togglePanePinScope,
  touchConversationDock,
  updatePaneTab,
  writePersistedRightDockState,
} from './conversation-pane-state.js'
import {
  buildPaneCommandSnapshot,
  subscribePaneCommands,
  syncPaneControlStateSnapshot,
} from './pane-command-receiver.js'
import { emitPaneObservabilityEvent } from './pane-observability-telemetry.js'
import { DEFAULT_PLUGIN_HYDRATION_GRACE_MS, HOST_PLUGINS_SETTLED_EVENT } from './plugin-renderer-pending.js'

export type RightPaneDockController = {
  readonly providers: readonly ConversationPaneProvider[]
  readonly providerByType: ReadonlyMap<string, ConversationPaneProvider>
  readonly state: ConversationPaneDockState
  readonly visiblePanes: readonly ConversationPaneInstance[]
  readonly activePaneId: string | null
  readonly focusRequestSeq?: number
  readonly open: boolean
  readonly widthPx: number
  readonly awaitingProviders?: boolean
  readonly openProvider: (
    type: string,
    options?: {
      readonly paneId?: string
      readonly title?: string
      readonly targetNodeId?: string
      readonly iconStack?: readonly ConversationPaneIconLayer[]
      readonly dedupeKey?: string
      readonly reuseExisting?: boolean
      readonly params?: Readonly<Record<string, unknown>>
      readonly scope?: ConversationPaneScope
    },
  ) => ConversationPaneInstance | undefined
  readonly selectPane: (paneId: string) => void
  readonly updatePane: (paneId: string, patch: ConversationPaneInstancePatch) => void
  readonly renamePane: (paneId: string, nextTitle: string) => void
  readonly reorderPane: (fromPaneId: string, toPaneId: string) => void
  readonly closePane: (paneId: string, mode?: ConversationPaneCloseMode) => void
  readonly closeOtherPanes: (keepPaneId: string) => void
  readonly closePanesToRight: (pivotPaneId: string) => void
  readonly closeAllVisiblePanes: () => void
  readonly togglePinPane: (paneId: string) => void
  readonly setOpen: (open: boolean) => void
  readonly toggleOpen: () => void
  readonly setWidth: (widthPx: number, containerWidthPx?: number) => void
  readonly migrateDraftPanes?: (targetConversationId: string) => void
}

function readPaneUrl(pane: ConversationPaneInstance | undefined): string | undefined {
  const url = pane?.params?.url
  return typeof url === 'string' && url.trim() ? url.trim() : undefined
}

export function useRightPaneDock(input: {
  readonly hostId?: string
  readonly activeConversationId: string | null
  readonly narrow: boolean
  readonly registry?: ConversationsPaneRegistryService
  readonly storage?: DockStorageLike
  readonly providerHydrationGraceMs?: number
  readonly enablePaneCommands?: boolean
  readonly enablePaneCommandSse?: boolean
}): RightPaneDockController {
  const registry = input.registry ?? getDefaultConversationPaneRegistry()
  const storageKey = useMemo(() => buildRightDockStorageKey(input.hostId), [input.hostId])
  const graceMs = Math.max(0, Math.min(input.providerHydrationGraceMs ?? DEFAULT_PLUGIN_HYDRATION_GRACE_MS, 15_000))

  const [providers, setProviders] = useState<readonly ConversationPaneProvider[]>(() => registry.list())
  const [state, setState] = useState<ConversationPaneDockState>(() =>
    readPersistedRightDockState(storageKey, input.storage)
  )
  const latestStateRef = useRef(state)
  latestStateRef.current = state
  const [narrowCollapsed, setNarrowCollapsed] = useState(input.narrow)
  const narrowCollapsedRef = useRef(narrowCollapsed)
  narrowCollapsedRef.current = narrowCollapsed
  const [focusRequestSeq, setFocusRequestSeq] = useState(0)
  const [startupGraceActive, setStartupGraceActive] = useState(() => graceMs > 0)

  const prevStorageKeyRef = useRef(storageKey)
  const prevNarrowRef = useRef(input.narrow)
  const activeConversationIdRef = useRef(input.activeConversationId)
  activeConversationIdRef.current = input.activeConversationId

  useEffect(() => {
    setProviders(registry.list())
    return registry.subscribe(() => {
      setProviders(registry.list())
    })
  }, [registry])

  useEffect(() => {
    if (graceMs <= 0) {
      setStartupGraceActive(false)
      return
    }
    setStartupGraceActive(true)
    const timer = setTimeout(() => {
      setStartupGraceActive(false)
    }, graceMs)
    const onSettled = () => setStartupGraceActive(false)
    if (typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener(HOST_PLUGINS_SETTLED_EVENT, onSettled)
    }
    return () => {
      clearTimeout(timer)
      if (typeof globalThis.removeEventListener === 'function') {
        globalThis.removeEventListener(HOST_PLUGINS_SETTLED_EVENT, onSettled)
      }
    }
  }, [graceMs, storageKey])

  useEffect(() => {
    if (prevStorageKeyRef.current === storageKey) return
    prevStorageKeyRef.current = storageKey
    const restored = readPersistedRightDockState(storageKey, input.storage)
    latestStateRef.current = restored
    setState(restored)
  }, [storageKey, input.storage])

  // Gracefully collapse the right dock visually when entering narrow/mobile viewport mode
  // without clobbering the user's persisted per-conversation open state.
  useEffect(() => {
    if (!prevNarrowRef.current && input.narrow) {
      setNarrowCollapsed(true)
    } else if (prevNarrowRef.current && !input.narrow) {
      setNarrowCollapsed(false)
    }
    prevNarrowRef.current = input.narrow
  }, [input.narrow])

  const updateAndPersist = useCallback(
    (updater: (current: ConversationPaneDockState) => ConversationPaneDockState) => {
      const current = latestStateRef.current
      const next = updater(current)
      if (next !== current) {
        latestStateRef.current = next
        writePersistedRightDockState(storageKey, next, input.storage)
        setState(next)
      }
    },
    [storageKey, input.storage],
  )

  // Keep recently visited conversations fresh in LRU without creating entries for unused chats.
  useEffect(() => {
    if (!input.activeConversationId) return
    updateAndPersist(current => touchConversationDock(current, input.activeConversationId))
  }, [input.activeConversationId, updateAndPersist])

  const providerByType = useMemo(() => {
    const map = new Map<string, ConversationPaneProvider>()
    for (const provider of providers) map.set(provider.type, provider)
    return map
  }, [providers])

  const visiblePanes = useMemo(
    () => getVisiblePanesForConversation(state.panes, input.activeConversationId),
    [state.panes, input.activeConversationId],
  )

  const activePaneId = useMemo(
    () => resolveActivePaneId(state, input.activeConversationId),
    [state, input.activeConversationId],
  )

  const resolvedOpen = useMemo(
    () => resolveRightDockOpen(state, input.activeConversationId),
    [state, input.activeConversationId],
  )
  const open = input.narrow && narrowCollapsed ? false : resolvedOpen

  const hasMissingVisibleProvider = useMemo(
    () => visiblePanes.some(pane => !providerByType.has(pane.type)),
    [visiblePanes, providerByType],
  )
  const awaitingProviders = startupGraceActive && hasMissingVisibleProvider

  const openProvider = useCallback(
    (
      type: string,
      options?: {
        readonly paneId?: string
        readonly title?: string
        readonly targetNodeId?: string
        readonly iconStack?: readonly ConversationPaneIconLayer[]
        readonly dedupeKey?: string
        readonly reuseExisting?: boolean
        readonly params?: Readonly<Record<string, unknown>>
        readonly scope?: ConversationPaneScope
      },
    ): ConversationPaneInstance | undefined => {
      const provider = registry.get(type)
      if (!provider) return undefined
      setNarrowCollapsed(false)
      let created: ConversationPaneInstance | undefined
      let reused = false
      const convId = activeConversationIdRef.current
      updateAndPersist(current => {
        const result = openPaneTab(current, {
          provider,
          activeConversationId: convId,
          ...options,
        })
        created = result.pane
        reused = result.reused
        return result.state
      })
      if (created) {
        setFocusRequestSeq(seq => seq + 1)
        emitPaneObservabilityEvent({
          conversationId: convId,
          paneId: created.paneId,
          paneType: created.type,
          ...(created.targetNodeId ? { targetNodeId: created.targetNodeId } : {}),
          action: 'pane.open',
          summary: reused ? `Focused existing right pane: ${created.title}` : `Opened right pane: ${created.title}`,
          ...(readPaneUrl(created) ? { url: readPaneUrl(created) } : {}),
          metadata: { scope: created.scope, title: created.title, reused },
        })
      }
      return created
    },
    [registry, updateAndPersist],
  )

  const selectPane = useCallback(
    (paneId: string) => {
      setNarrowCollapsed(false)
      const convId = activeConversationIdRef.current
      let selected: ConversationPaneInstance | undefined
      updateAndPersist(current => {
        selected = current.panes.find(pane => pane.paneId === paneId)
        return selectPaneTab(current, paneId, convId)
      })
      if (selected) {
        setFocusRequestSeq(seq => seq + 1)
        emitPaneObservabilityEvent({
          conversationId: convId,
          paneId: selected.paneId,
          paneType: selected.type,
          ...(selected.targetNodeId ? { targetNodeId: selected.targetNodeId } : {}),
          action: 'pane.select',
          summary: `Switched to right pane: ${selected.title}`,
          ...(readPaneUrl(selected) ? { url: readPaneUrl(selected) } : {}),
          metadata: { scope: selected.scope, title: selected.title },
        })
      }
    },
    [updateAndPersist],
  )

  const updatePane = useCallback(
    (paneId: string, patch: ConversationPaneInstancePatch) => {
      updateAndPersist(current => updatePaneTab(current, paneId, patch, activeConversationIdRef.current))
    },
    [updateAndPersist],
  )

  const renamePane = useCallback(
    (paneId: string, nextTitle: string) => {
      updateAndPersist(current => renamePaneTab(current, paneId, nextTitle, activeConversationIdRef.current))
    },
    [updateAndPersist],
  )

  const reorderPane = useCallback(
    (fromPaneId: string, toPaneId: string) => {
      updateAndPersist(current => reorderPaneTabs(current, fromPaneId, toPaneId, activeConversationIdRef.current))
    },
    [updateAndPersist],
  )

  const notifyClosedPanes = useCallback(
    (removed: readonly ConversationPaneInstance[], mode: ConversationPaneCloseMode) => {
      for (const pane of removed) {
        const provider = registry.get(pane.type)
        if (typeof provider?.onClosePane === 'function') {
          try {
            void Promise.resolve(provider.onClosePane(pane, mode)).catch(() => {
              /* Isolate provider close callback failures. */
            })
          } catch { /* Isolate synchronous provider close callback failures. */ }
        }
      }
    },
    [registry],
  )

  const closePane = useCallback(
    (paneId: string, mode: ConversationPaneCloseMode = 'close') => {
      const convId = activeConversationIdRef.current
      let closed: ConversationPaneInstance | undefined
      updateAndPersist(current => {
        closed = current.panes.find(pane => pane.paneId === paneId)
        return closePaneTab(current, paneId, convId)
      })
      if (closed) {
        notifyClosedPanes([closed], mode)
        emitPaneObservabilityEvent({
          conversationId: convId,
          paneId: closed.paneId,
          paneType: closed.type,
          ...(closed.targetNodeId ? { targetNodeId: closed.targetNodeId } : {}),
          action: 'pane.close',
          summary: mode === 'hide' ? `Hid right pane: ${closed.title}` : `Closed right pane: ${closed.title}`,
          ...(readPaneUrl(closed) ? { url: readPaneUrl(closed) } : {}),
          metadata: { scope: closed.scope, title: closed.title, mode },
        })
      }
    },
    [notifyClosedPanes, updateAndPersist],
  )

  const closeOtherPanes = useCallback(
    (keepPaneId: string) => {
      let removed: ConversationPaneInstance[] = []
      updateAndPersist(current => {
        const next = closeOtherPaneTabs(current, keepPaneId, activeConversationIdRef.current)
        const remainingIds = new Set(next.panes.map(pane => pane.paneId))
        removed = current.panes.filter(pane => !remainingIds.has(pane.paneId))
        return next
      })
      if (removed.length > 0) notifyClosedPanes(removed, 'close')
    },
    [notifyClosedPanes, updateAndPersist],
  )

  const closePanesToRight = useCallback(
    (pivotPaneId: string) => {
      let removed: ConversationPaneInstance[] = []
      updateAndPersist(current => {
        const next = closePaneTabsToRight(current, pivotPaneId, activeConversationIdRef.current)
        const remainingIds = new Set(next.panes.map(pane => pane.paneId))
        removed = current.panes.filter(pane => !remainingIds.has(pane.paneId))
        return next
      })
      if (removed.length > 0) notifyClosedPanes(removed, 'close')
    },
    [notifyClosedPanes, updateAndPersist],
  )

  const closeAllVisiblePanes = useCallback(() => {
    let removed: ConversationPaneInstance[] = []
    updateAndPersist(current => {
      const next = closeAllVisiblePaneTabs(current, activeConversationIdRef.current)
      const remainingIds = new Set(next.panes.map(pane => pane.paneId))
      removed = current.panes.filter(pane => !remainingIds.has(pane.paneId))
      return next
    })
    if (removed.length > 0) notifyClosedPanes(removed, 'close')
  }, [notifyClosedPanes, updateAndPersist])

  const togglePinPane = useCallback(
    (paneId: string) => {
      updateAndPersist(current => togglePanePinScope(current, paneId, activeConversationIdRef.current))
    },
    [updateAndPersist],
  )

  const setOpen = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) setNarrowCollapsed(false)
      updateAndPersist(current => setRightDockOpen(current, nextOpen, activeConversationIdRef.current))
    },
    [updateAndPersist],
  )

  const toggleOpen = useCallback(() => {
    const convId = activeConversationIdRef.current
    if (input.narrow && narrowCollapsed) {
      setNarrowCollapsed(false)
      updateAndPersist(current => setRightDockOpen(current, true, convId))
      return
    }
    updateAndPersist(current => {
      const currentlyOpen = resolveRightDockOpen(current, convId)
      return setRightDockOpen(current, !currentlyOpen, convId)
    })
  }, [input.narrow, narrowCollapsed, updateAndPersist])

  const setWidth = useCallback(
    (widthPx: number, containerWidthPx?: number) => {
      updateAndPersist(current => setRightDockWidth(current, widthPx, containerWidthPx))
    },
    [updateAndPersist],
  )

  const migrateDraftPanes = useCallback(
    (targetConversationId: string) => {
      updateAndPersist(current => migrateDraftPanesToConversation(current, targetConversationId))
    },
    [updateAndPersist],
  )

  useEffect(
    () => subscribeCreatedConversationHandoff(input.hostId, targetId => migrateDraftPanes(targetId)),
    [input.hostId, migrateDraftPanes],
  )

  const latestNarrowRef = useRef(input.narrow)
  latestNarrowRef.current = input.narrow

  const readLiveSnapshot = useCallback(() => {
    const convId = activeConversationIdRef.current
    const current = latestStateRef.current
    const liveVisible = getVisiblePanesForConversation(current.panes, convId)
    const liveActive = resolveActivePaneId(current, convId)
    const liveResolvedOpen = resolveRightDockOpen(current, convId)
    const liveOpen = latestNarrowRef.current && narrowCollapsedRef.current ? false : liveResolvedOpen
    return buildPaneCommandSnapshot({
      activeConversationId: convId,
      open: liveOpen,
      activePaneId: liveActive,
      visiblePanes: liveVisible,
    })
  }, [])

  useEffect(() => {
    if (input.enablePaneCommands === false) return
    return subscribePaneCommands({
      enableSse: input.enablePaneCommandSse !== false,
      target: {
        getActiveConversationId: () => activeConversationIdRef.current,
        getVisiblePanes: () =>
          getVisiblePanesForConversation(latestStateRef.current.panes, activeConversationIdRef.current),
        getSnapshot: readLiveSnapshot,
        openProvider,
        selectPane,
        updatePane,
        closePane,
      },
    })
  }, [
    input.enablePaneCommands,
    input.enablePaneCommandSse,
    readLiveSnapshot,
    openProvider,
    selectPane,
    updatePane,
    closePane,
  ])

  useEffect(() => {
    if (input.enablePaneCommands === false) return
    syncPaneControlStateSnapshot(readLiveSnapshot())
  }, [input.enablePaneCommands, readLiveSnapshot, input.activeConversationId, open, activePaneId, visiblePanes])

  return {
    providers,
    providerByType,
    state,
    visiblePanes,
    activePaneId,
    focusRequestSeq,
    open,
    widthPx: state.widthPx,
    awaitingProviders,
    openProvider,
    selectPane,
    updatePane,
    renamePane,
    reorderPane,
    closePane,
    closeOtherPanes,
    closePanesToRight,
    closeAllVisiblePanes,
    togglePinPane,
    setOpen,
    toggleOpen,
    setWidth,
    migrateDraftPanes,
  }
}
