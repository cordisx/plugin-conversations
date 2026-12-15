import { useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import {
  type ConversationPaneInstance,
  type ConversationPaneInstancePatch,
  type ConversationPaneProvider,
  type ConversationPaneScope,
  type ConversationsPaneRegistryService,
  getDefaultConversationPaneRegistry,
} from './conversation-pane-contract.js'
import {
  buildRightDockStorageKey,
  closePaneTab,
  type ConversationPaneDockState,
  type DockStorageLike,
  getVisiblePanesForConversation,
  openPaneTab,
  readPersistedRightDockState,
  resolveActivePaneId,
  selectPaneTab,
  setRightDockOpen,
  setRightDockWidth,
  togglePanePinScope,
  updatePaneTab,
  writePersistedRightDockState,
} from './conversation-pane-state.js'

export type RightPaneDockController = {
  readonly providers: readonly ConversationPaneProvider[]
  readonly providerByType: ReadonlyMap<string, ConversationPaneProvider>
  readonly state: ConversationPaneDockState
  readonly visiblePanes: readonly ConversationPaneInstance[]
  readonly activePaneId: string | null
  readonly open: boolean
  readonly widthPx: number
  readonly openProvider: (
    type: string,
    options?: {
      readonly title?: string
      readonly targetNodeId?: string
      readonly params?: Readonly<Record<string, unknown>>
      readonly scope?: ConversationPaneScope
    },
  ) => ConversationPaneInstance | undefined
  readonly selectPane: (paneId: string) => void
  readonly updatePane: (paneId: string, patch: ConversationPaneInstancePatch) => void
  readonly closePane: (paneId: string) => void
  readonly togglePinPane: (paneId: string) => void
  readonly setOpen: (open: boolean) => void
  readonly toggleOpen: () => void
  readonly setWidth: (widthPx: number, containerWidthPx?: number) => void
}

export function useRightPaneDock(input: {
  readonly hostId?: string
  readonly activeConversationId: string | null
  readonly narrow: boolean
  readonly registry?: ConversationsPaneRegistryService
  readonly storage?: DockStorageLike
}): RightPaneDockController {
  const registry = input.registry ?? getDefaultConversationPaneRegistry()
  const storageKey = useMemo(() => buildRightDockStorageKey(input.hostId), [input.hostId])
  const [providers, setProviders] = useState<readonly ConversationPaneProvider[]>(() => registry.list())
  const [state, setState] = useState<ConversationPaneDockState>(() =>
    readPersistedRightDockState(storageKey, input.storage)
  )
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
    if (prevStorageKeyRef.current === storageKey) return
    prevStorageKeyRef.current = storageKey
    setState(readPersistedRightDockState(storageKey, input.storage))
  }, [storageKey, input.storage])

  // Gracefully collapse the right dock when entering narrow/mobile viewport mode.
  useEffect(() => {
    if (!prevNarrowRef.current && input.narrow) {
      setState(current => setRightDockOpen(current, false))
    }
    prevNarrowRef.current = input.narrow
  }, [input.narrow])

  const updateAndPersist = useCallback(
    (updater: (current: ConversationPaneDockState) => ConversationPaneDockState) => {
      setState(current => {
        const next = updater(current)
        if (next !== current) {
          writePersistedRightDockState(storageKey, next, input.storage)
        }
        return next
      })
    },
    [storageKey, input.storage],
  )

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

  const openProvider = useCallback(
    (
      type: string,
      options?: {
        readonly title?: string
        readonly targetNodeId?: string
        readonly params?: Readonly<Record<string, unknown>>
        readonly scope?: ConversationPaneScope
      },
    ): ConversationPaneInstance | undefined => {
      const provider = registry.get(type)
      if (!provider) return undefined
      let created: ConversationPaneInstance | undefined
      updateAndPersist(current => {
        const result = openPaneTab(current, {
          provider,
          activeConversationId: activeConversationIdRef.current,
          ...options,
        })
        created = result.pane
        return result.state
      })
      return created
    },
    [registry, updateAndPersist],
  )

  const selectPane = useCallback(
    (paneId: string) => {
      updateAndPersist(current => selectPaneTab(current, paneId, activeConversationIdRef.current))
    },
    [updateAndPersist],
  )

  const updatePane = useCallback(
    (paneId: string, patch: ConversationPaneInstancePatch) => {
      updateAndPersist(current => updatePaneTab(current, paneId, patch, activeConversationIdRef.current))
    },
    [updateAndPersist],
  )

  const closePane = useCallback(
    (paneId: string) => {
      updateAndPersist(current => closePaneTab(current, paneId, activeConversationIdRef.current))
    },
    [updateAndPersist],
  )

  const togglePinPane = useCallback(
    (paneId: string) => {
      updateAndPersist(current => togglePanePinScope(current, paneId, activeConversationIdRef.current))
    },
    [updateAndPersist],
  )

  const setOpen = useCallback(
    (open: boolean) => {
      updateAndPersist(current => setRightDockOpen(current, open))
    },
    [updateAndPersist],
  )

  const toggleOpen = useCallback(() => {
    updateAndPersist(current => setRightDockOpen(current, !current.open))
  }, [updateAndPersist])

  const setWidth = useCallback(
    (widthPx: number, containerWidthPx?: number) => {
      updateAndPersist(current => setRightDockWidth(current, widthPx, containerWidthPx))
    },
    [updateAndPersist],
  )

  return {
    providers,
    providerByType,
    state,
    visiblePanes,
    activePaneId,
    open: state.open,
    widthPx: state.widthPx,
    openProvider,
    selectPane,
    updatePane,
    closePane,
    togglePinPane,
    setOpen,
    toggleOpen,
    setWidth,
  }
}
