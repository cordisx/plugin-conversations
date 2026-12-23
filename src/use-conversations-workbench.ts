import { useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import {
  closeWorkbenchPane,
  createNewChatWorkbenchItemKey,
  createSinglePaneLayout,
  findLeafById,
  findLeafByItemKey,
  focusWorkbenchPane,
  getWorkbenchFocusedItemKey,
  getWorkbenchOpenSessionKeys,
  hitTestSplitWorkbenchDropTarget,
  isCreateWorkbenchItemKey,
  listWorkbenchLeaves,
  pruneWorkbenchItems,
  readPersistedWorkbenchLayout,
  replaceWorkbenchPaneItem,
  splitWorkbenchPane,
  WORKBENCH_CREATE_PREFIX,
  WORKBENCH_MAX_PANES,
  type WorkbenchDirection,
  type WorkbenchDropZone,
  type WorkbenchExternalDrag,
  type WorkbenchLayout,
  writePersistedWorkbenchLayout,
} from './conversations-workbench-model.js'
import { key, type Ref } from './session.js'

export function useConversationsWorkbench(input: {
  readonly hostId: string
  readonly initialItemKey: string
  readonly enabled: boolean
  readonly onFocusedSessionChange?: (sessionKey: string | null) => void
  readonly onFocusedCreateChange?: () => void
}) {
  const { hostId, initialItemKey, enabled, onFocusedSessionChange, onFocusedCreateChange } = input
  const [layout, setLayoutState] = useState<WorkbenchLayout>(() => {
    if (!enabled) return createSinglePaneLayout(initialItemKey)
    const persisted = readPersistedWorkbenchLayout(hostId, initialItemKey)
    const existing = !isCreateWorkbenchItemKey(initialItemKey)
      ? findLeafByItemKey(persisted.root, initialItemKey)
      : undefined
    if (existing) return focusWorkbenchPane(persisted, existing.id)
    if (isCreateWorkbenchItemKey(initialItemKey)) return persisted
    return replaceWorkbenchPaneItem(persisted, persisted.focusedPaneId, initialItemKey)
  })
  const [workbenchNarrow, setWorkbenchNarrow] = useState(false)
  const [externalDrag, setExternalDrag] = useState<WorkbenchExternalDrag | null>(null)
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const onFocusedSessionChangeRef = useRef(onFocusedSessionChange)
  onFocusedSessionChangeRef.current = onFocusedSessionChange
  const onFocusedCreateChangeRef = useRef(onFocusedCreateChange)
  onFocusedCreateChangeRef.current = onFocusedCreateChange

  const commitLayout = useCallback((next: WorkbenchLayout) => {
    const prev = layoutRef.current
    if (next === prev) return
    layoutRef.current = next
    setLayoutState(next)
    if (enabled) writePersistedWorkbenchLayout(hostId, next)
    const prevItem = getWorkbenchFocusedItemKey(prev)
    const nextItem = getWorkbenchFocusedItemKey(next)
    if (nextItem !== prevItem) {
      if (nextItem && isCreateWorkbenchItemKey(nextItem)) {
        onFocusedCreateChangeRef.current?.()
      } else {
        onFocusedSessionChangeRef.current?.(nextItem)
      }
    }
  }, [enabled, hostId])

  useEffect(() => {
    if (enabled) writePersistedWorkbenchLayout(hostId, layout)
  }, [enabled, hostId, layout])

  const leaves = useMemo(() => listWorkbenchLeaves(layout.root), [layout.root])
  const isMultiPane = enabled && !workbenchNarrow && leaves.length > 1
  const openSessionKeys = useMemo(
    () => (enabled ? getWorkbenchOpenSessionKeys(layout) : new Set<string>()),
    [enabled, layout],
  )
  const focusedItemKey = getWorkbenchFocusedItemKey(layout)
  const focusedSessionKey = focusedItemKey && !isCreateWorkbenchItemKey(focusedItemKey) ? focusedItemKey : null

  const syncExternalFocus = useCallback((itemKey: string) => {
    const current = layoutRef.current
    const existing = !isCreateWorkbenchItemKey(itemKey) ? findLeafByItemKey(current.root, itemKey) : undefined
    const next = existing
      ? focusWorkbenchPane(current, existing.id)
      : replaceWorkbenchPaneItem(current, current.focusedPaneId, itemKey)
    if (next !== current) {
      layoutRef.current = next
      setLayoutState(next)
      if (enabled) writePersistedWorkbenchLayout(hostId, next)
    }
  }, [enabled, hostId])

  const selectSession = useCallback((
    ref: Ref,
    options?: {
      readonly split?: boolean
      readonly splitZone?: 'left' | 'right' | 'top' | 'bottom'
    },
  ) => {
    const sessionKey = key(ref)
    const current = layoutRef.current
    if (options?.split && enabled && !workbenchNarrow) {
      const zone = options.splitZone ?? 'right'
      const next = splitWorkbenchPane(current, current.focusedPaneId, zone, sessionKey, WORKBENCH_MAX_PANES)
      commitLayout(next)
      return next
    }
    const existing = findLeafByItemKey(current.root, sessionKey)
    const next = existing
      ? focusWorkbenchPane(current, existing.id)
      : replaceWorkbenchPaneItem(current, current.focusedPaneId, sessionKey)
    commitLayout(next)
    return next
  }, [commitLayout, enabled, workbenchNarrow])

  const replaceSessionKey = useCallback((oldKey: string, newKey: string) => {
    const current = layoutRef.current
    const existing = findLeafByItemKey(current.root, oldKey)
    if (!existing) return
    const next = replaceWorkbenchPaneItem(current, existing.id, newKey)
    if (next !== current) commitLayout(next)
  }, [commitLayout])

  const openCreate = useCallback((options?: { readonly split?: boolean; readonly direction?: WorkbenchDirection }) => {
    const current = layoutRef.current
    if (options?.split && enabled && !workbenchNarrow) {
      const itemKey = createNewChatWorkbenchItemKey(`${Date.now().toString(36)}`)
      const zone = options.direction === 'vertical' ? 'bottom' : 'right'
      commitLayout(splitWorkbenchPane(current, current.focusedPaneId, zone, itemKey, WORKBENCH_MAX_PANES))
      return
    }
    const existingCreate = listWorkbenchLeaves(current.root).find(leaf => isCreateWorkbenchItemKey(leaf.itemKey))
    if (existingCreate && isMultiPane) {
      commitLayout(focusWorkbenchPane(current, existingCreate.id))
      return
    }
    commitLayout(replaceWorkbenchPaneItem(current, current.focusedPaneId, WORKBENCH_CREATE_PREFIX))
  }, [commitLayout, enabled, isMultiPane, workbenchNarrow])

  const dropSessionAt = useCallback((
    sessionKey: string,
    targetPaneId: string,
    zone: WorkbenchDropZone,
  ) => {
    const current = layoutRef.current
    const next = zone === 'center'
      ? replaceWorkbenchPaneItem(current, targetPaneId, sessionKey)
      : splitWorkbenchPane(current, targetPaneId, zone, sessionKey, WORKBENCH_MAX_PANES)
    commitLayout(next)
  }, [commitLayout])

  const commitExternalDrag = useCallback((inputDrag: {
    readonly sessionKey: string
    readonly clientX: number
    readonly clientY: number
  }): boolean => {
    setExternalDrag(null)
    if (!enabled || workbenchNarrow) return false
    const hit = hitTestSplitWorkbenchDropTarget(inputDrag.clientX, inputDrag.clientY)
    if (!hit) return false
    dropSessionAt(inputDrag.sessionKey, hit.paneId, hit.zone)
    return true
  }, [dropSessionAt, enabled, workbenchNarrow])

  const pruneSessions = useCallback((removedKeys: ReadonlySet<string>) => {
    if (removedKeys.size === 0) return
    const current = layoutRef.current
    const next = pruneWorkbenchItems(current, removedKeys, WORKBENCH_CREATE_PREFIX)
    if (next !== current) commitLayout(next)
  }, [commitLayout])

  const closePane = useCallback((paneId: string) => {
    commitLayout(closeWorkbenchPane(layoutRef.current, paneId, WORKBENCH_CREATE_PREFIX))
  }, [commitLayout])

  const hasPaneId = useCallback((paneId: string) => Boolean(findLeafById(layoutRef.current.root, paneId)), [])

  return {
    layout,
    setLayout: commitLayout,
    isMultiPane,
    workbenchNarrow,
    setWorkbenchNarrow,
    openSessionKeys,
    focusedItemKey,
    focusedSessionKey,
    focusedPaneId: layout.focusedPaneId,
    externalDrag,
    setExternalDrag,
    syncExternalFocus,
    selectSession,
    replaceSessionKey,
    openCreate,
    dropSessionAt,
    commitExternalDrag,
    pruneSessions,
    closePane,
    hasPaneId,
  }
}
