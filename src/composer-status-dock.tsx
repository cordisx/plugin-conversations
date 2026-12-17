import type { CordisXSessionProjection } from 'cordisx/contracts'
import {
  Component,
  type ComponentProps,
  createContext,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'cordisx/react'
import {
  type ComposerStatusBarItemProps,
  type ComposerStatusBarItemRegistration,
  type ComposerStatusBarLocale,
  type ComposerStatusBarTheme,
  type ConversationsComposerStatusBarService,
  ensureDefaultComposerStatusBarItems,
  getDefaultComposerStatusBarRegistry,
} from './composer-status-bar.js'
import { BUILTIN_COMPOSER_STATUS_ITEMS } from './composer-status-builtins.js'
import {
  broadcastComposerStatusLayout,
  COMPOSER_STATUS_ZONES,
  type ComposerStatusDropPosition,
  type ComposerStatusItemDescriptor,
  type ComposerStatusLayoutState,
  type ComposerStatusZone,
  moveStatusItem,
  moveStatusItemRelative,
  readPersistedStatusLayout,
  type ReconciledStatusLayout,
  reconcileStatusLayout,
  resetStatusLayout,
  resolveInitialComposerStatusLayout,
  setBottomSubcardCollapsed,
  setTopBarCollapsed,
  subscribeComposerStatusLayout,
  toggleStatusItemVisibility,
  writePersistedStatusLayout,
} from './composer-status-layout.js'
import { ComposerStatusContextMenu, type StatusContextMenuState } from './composer-status-menu.js'
import { type ComposerStatusMetrics, useComposerStatusMetrics } from './composer-status-metrics.js'
import {
  type ActiveStatusPopover,
  ComposerStatusHoverPopover,
  isAnchorPopoverOpen,
  STATUS_POPOVER_CLOSE_DELAY_MS,
  STATUS_POPOVER_OPEN_DELAY_MS,
} from './composer-status-popover.js'
import {
  extractStatusDockLayoutPref,
  getLayeredConversationsPrefsSnapshot,
  saveLayeredConversationsPrefs,
} from './layered-user-prefs.js'
import type { Copy } from './locales.js'
import type { Ref } from './session.js'

export type { StatusContextMenuState }

type DivDragEvent = Parameters<NonNullable<ComponentProps<'div'>['onDragOver']>>[0]

const DRAG_MIME = 'application/x-cordisx-composer-status-item'
const DRAG_CLICK_GUARD_MS = 180

export type DropIndicator = {
  readonly zone: ComposerStatusZone
  readonly targetId?: string
  readonly position?: ComposerStatusDropPosition
}

export type ComposerDockLocalItem = {
  readonly id: string
  readonly label: string | ((locale: ComposerStatusBarLocale) => string)
  readonly defaultZone: ComposerStatusZone
  readonly defaultOrder: number
  readonly interactive?: boolean
  readonly popoverOpen?: boolean
  readonly render: () => ReactNode
  readonly renderDetail?: () => ReactNode
}

export function resolveStatusLocale(t: Copy): ComposerStatusBarLocale {
  return t('send') === '发送' || t('composer.status.menu.reset') === '恢复默认布局' ? 'zh-CN' : 'en'
}

function readDocumentTheme(): ComposerStatusBarTheme {
  if (typeof document === 'undefined') return 'dark'
  const attr = document.documentElement.dataset.theme
    ?? document.documentElement.getAttribute('data-color-scheme')
    ?? ''
  if (attr.toLowerCase() === 'light') return 'light'
  if (attr.toLowerCase() === 'dark') return 'dark'
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  }
  return 'dark'
}

export function useActiveStatusTheme(): ComposerStatusBarTheme {
  const [theme, setTheme] = useState<ComposerStatusBarTheme>(readDocumentTheme)

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
    const sync = () => setTheme(readDocumentTheme())
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-color-scheme'],
    })
    return () => observer.disconnect()
  }, [])

  return theme
}

export function useComposerStatusRegistry(
  override?: ConversationsComposerStatusBarService,
): readonly ComposerStatusBarItemRegistration[] {
  const registry = useMemo(() => {
    if (override) return override
    const shared = getDefaultComposerStatusBarRegistry()
    ensureDefaultComposerStatusBarItems(BUILTIN_COMPOSER_STATUS_ITEMS, shared)
    return shared
  }, [override])

  return useSyncExternalStore(
    listener => registry.subscribe(listener),
    () => registry.list(),
    () => registry.list(),
  )
}

type ErrorBoundaryProps = {
  readonly itemId: string
  readonly resetToken: unknown
  readonly errorLabel: string
  readonly children: ReactNode
}

type ErrorBoundaryState = {
  readonly hasError: boolean
}

export class StatusBarItemErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (
      this.state.hasError
      && (prevProps.itemId !== this.props.itemId || prevProps.resetToken !== this.props.resetToken)
    ) {
      this.setState({ hasError: false })
    }
  }

  override render() {
    if (this.state.hasError) {
      return (
        <span className='cx-top-status-error-pill' data-status-item-error={this.props.itemId}>
          {this.props.errorLabel}
        </span>
      )
    }
    return this.props.children
  }
}

export function zoneAriaLabel(zone: ComposerStatusZone, t: Copy): string {
  switch (zone) {
    case 'top-left':
      return t('composer.status.zone.top.left')
    case 'top-right':
      return t('composer.status.zone.top.right')
    case 'bottom-left':
      return t('composer.status.zone.bottom.left')
    case 'bottom-right':
      return t('composer.status.zone.bottom.right')
  }
}

type DockEntry = {
  readonly id: string
  readonly label: string | ((locale: ComposerStatusBarLocale) => string)
  readonly defaultZone: ComposerStatusZone
  readonly defaultOrder: number
  readonly interactive: boolean
  readonly popoverOpen: boolean
  readonly resetToken: unknown
  readonly isAvailable: (metrics: ComposerStatusMetrics) => boolean
  readonly renderNode: (props: ComposerStatusBarItemProps) => ReactNode
  readonly renderDetailNode?: (props: ComposerStatusBarItemProps) => ReactNode
}

export type ComposerStatusDockContextValue = {
  readonly t: Copy
  readonly locale: ComposerStatusBarLocale
  readonly theme: ComposerStatusBarTheme
  readonly session?: Ref
  readonly chat?: CordisXSessionProjection
  readonly metrics: ComposerStatusMetrics
  readonly layout: ComposerStatusLayoutState
  readonly hasTopBar: boolean
  readonly entriesById: ReadonlyMap<string, DockEntry>
  readonly reconciled: ReconciledStatusLayout
  readonly draggingId: string | null
  readonly dropIndicator: DropIndicator | null
  readonly isItemAvailable: (id: string) => boolean
  readonly getRenderableZoneIds: (zone: ComposerStatusZone) => readonly string[]
  readonly setTopCollapsed: (collapsed: boolean) => void
  readonly setBottomCollapsed: (collapsed: boolean) => void
  readonly openContextMenu: (state: StatusContextMenuState) => void
  readonly dismissPopover: () => void
  readonly clearDropIndicator: () => void
  readonly renderZone: (zone: ComposerStatusZone, options?: { readonly className?: string }) => ReactNode
}

const ComposerStatusDockContext = createContext<ComposerStatusDockContextValue | null>(null)

export function useComposerStatusDock(): ComposerStatusDockContextValue | null {
  return useContext(ComposerStatusDockContext)
}

export type ComposerStatusDockProps = {
  readonly t: Copy
  readonly session?: Ref
  readonly chat?: CordisXSessionProjection
  readonly registry?: ConversationsComposerStatusBarService
  readonly metricsOverride?: ComposerStatusMetrics
  readonly localItems?: readonly ComposerDockLocalItem[]
  readonly hasTopBar?: boolean
  readonly children: ReactNode
}

export function ComposerStatusDock({
  t,
  session,
  chat,
  registry,
  metricsOverride,
  localItems = [],
  hasTopBar = true,
  children,
}: ComposerStatusDockProps) {
  const registeredItems = useComposerStatusRegistry(registry)
  const derivedMetrics = useComposerStatusMetrics(chat, session)
  const metrics = metricsOverride ?? derivedMetrics
  const locale = resolveStatusLocale(t)
  const theme = useActiveStatusTheme()

  const [layout, setLayout] = useState<ComposerStatusLayoutState>(() =>
    resolveInitialComposerStatusLayout(readPersistedStatusLayout())
  )
  const layoutRef = useRef<ComposerStatusLayoutState>(layout)
  layoutRef.current = layout

  const [draggingId, setDraggingId] = useState<string | null>(null)
  const draggingIdRef = useRef<string | null>(null)
  const justDraggedAtRef = useRef<number>(0)
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null)
  const [contextMenu, setContextMenu] = useState<StatusContextMenuState | null>(null)

  const [activePopover, setActivePopover] = useState<ActiveStatusPopover | null>(null)
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const clearPopoverTimers = useCallback(() => {
    if (openTimerRef.current !== undefined) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = undefined
    }
    if (closeTimerRef.current !== undefined) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }, [])

  const dismissPopover = useCallback(() => {
    clearPopoverTimers()
    setActivePopover(null)
  }, [clearPopoverTimers])

  useEffect(() => () => clearPopoverTimers(), [clearPopoverTimers])

  useEffect(() => {
    const unsubscribe = subscribeComposerStatusLayout(next => {
      layoutRef.current = next
      setLayout(next)
    })
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.includes('composer-status-layout')) {
        const latest = readPersistedStatusLayout()
        layoutRef.current = latest
        setLayout(latest)
      }
    }
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
    return () => {
      unsubscribe()
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
    }
  }, [])

  const updateLayout = useCallback((updater: (current: ComposerStatusLayoutState) => ComposerStatusLayoutState) => {
    const next = updater(layoutRef.current)
    layoutRef.current = next
    setLayout(next)
    writePersistedStatusLayout(next)
    broadcastComposerStatusLayout(next)
    const layered = getLayeredConversationsPrefsSnapshot()
    if (layered.synced && !layered.locked.statusDockLayout) {
      void saveLayeredConversationsPrefs({
        statusDockLayout: extractStatusDockLayoutPref(next),
      })
    }
  }, [])

  const entries = useMemo<readonly DockEntry[]>(() => {
    const list: DockEntry[] = []
    const seen = new Set<string>()
    if (hasTopBar) {
      for (const item of registeredItems) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        const Widget = item.render
        list.push({
          id: item.id,
          label: item.label,
          defaultZone: item.defaultZone === 'left'
            ? 'top-left'
            : item.defaultZone === 'right'
            ? 'top-right'
            : item.defaultZone,
          defaultOrder: item.defaultOrder ?? 100,
          interactive: false,
          popoverOpen: false,
          resetToken: Widget,
          isAvailable: item.isAvailable ?? (() => true),
          renderNode: props => <Widget {...props} />,
          ...(item.renderDetail ? { renderDetailNode: item.renderDetail } : {}),
        })
      }
    }
    for (const local of localItems) {
      if (seen.has(local.id)) continue
      seen.add(local.id)
      list.push({
        id: local.id,
        label: local.label,
        defaultZone: local.defaultZone,
        defaultOrder: local.defaultOrder,
        interactive: Boolean(local.interactive),
        popoverOpen: Boolean(local.popoverOpen),
        resetToken: local.id,
        isAvailable: () => true,
        renderNode: () => local.render(),
        ...(local.renderDetail ? { renderDetailNode: () => local.renderDetail!() } : {}),
      })
    }
    return list
  }, [hasTopBar, registeredItems, localItems])

  const descriptors = useMemo<readonly ComposerStatusItemDescriptor[]>(
    () =>
      entries.map(entry => ({
        id: entry.id,
        defaultZone: entry.defaultZone,
        defaultOrder: entry.defaultOrder,
      })),
    [entries],
  )

  const entriesById = useMemo(
    () => new Map(entries.map(entry => [entry.id, entry])),
    [entries],
  )

  const effectiveLayout = useMemo<ComposerStatusLayoutState>(() => {
    if (hasTopBar) return layout
    // In views without a top bar (e.g. New Chat), map top-placed local items onto bottom zones so they remain accessible.
    return {
      ...layout,
      topLeftOrder: [],
      topRightOrder: [],
      bottomLeftOrder: [...layout.topLeftOrder, ...layout.bottomLeftOrder],
      bottomRightOrder: [...layout.topRightOrder, ...layout.bottomRightOrder],
    }
  }, [hasTopBar, layout])

  const reconciled = useMemo(
    () => reconcileStatusLayout(descriptors, effectiveLayout),
    [descriptors, effectiveLayout],
  )

  const itemProps = useMemo<ComposerStatusBarItemProps>(
    () => ({
      session,
      chat,
      metrics,
      locale,
      theme,
    }),
    [session, chat, metrics, locale, theme],
  )

  const isItemAvailable = useCallback((id: string): boolean => {
    const entry = entriesById.get(id)
    if (!entry) return false
    try {
      return entry.isAvailable(metrics)
    } catch {
      return true
    }
  }, [entriesById, metrics])

  const getRenderableZoneIds = useCallback((zone: ComposerStatusZone): readonly string[] => {
    return reconciled.visibleZones[zone].filter(isItemAvailable)
  }, [reconciled, isItemAvailable])

  const clearDragState = useCallback(() => {
    if (draggingIdRef.current) justDraggedAtRef.current = Date.now()
    draggingIdRef.current = null
    setDraggingId(null)
    setDropIndicator(null)
  }, [])

  const readDraggedItemId = useCallback((event: DivDragEvent): string | null => {
    if (draggingIdRef.current) return draggingIdRef.current
    try {
      const fromMime = event.dataTransfer?.getData(DRAG_MIME)
      if (fromMime && entriesById.has(fromMime)) return fromMime
      const fromPlain = event.dataTransfer?.getData('text/plain')
      if (fromPlain && entriesById.has(fromPlain)) return fromPlain
    } catch { /* Ignore restricted dataTransfer reads during dragover. */ }
    return null
  }, [entriesById])

  const isStatusDragEvent = useCallback((event: DivDragEvent): boolean => {
    if (draggingIdRef.current) return true
    const types = event.dataTransfer?.types
    return Boolean(types && Array.from(types).includes(DRAG_MIME))
  }, [])

  const schedulePopoverOpen = useCallback((itemId: string, anchorEl: HTMLElement) => {
    if (draggingIdRef.current) return
    const entry = entriesById.get(itemId)
    if (!entry?.renderDetailNode) return
    if (closeTimerRef.current !== undefined) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
    if (openTimerRef.current !== undefined) clearTimeout(openTimerRef.current)
    openTimerRef.current = setTimeout(() => {
      openTimerRef.current = undefined
      if (draggingIdRef.current || !anchorEl.isConnected) return
      let content: ReactNode
      try {
        content = entry.renderDetailNode?.(itemProps)
      } catch {
        return
      }
      if (content === null || content === undefined) return
      const placementMode = entry.popoverOpen || isAnchorPopoverOpen(anchorEl) ? 'left-only' : 'auto'
      setActivePopover({ itemId, anchorEl, content, placementMode })
    }, STATUS_POPOVER_OPEN_DELAY_MS)
  }, [entriesById, itemProps])

  const schedulePopoverClose = useCallback(() => {
    if (openTimerRef.current !== undefined) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = undefined
    }
    if (closeTimerRef.current !== undefined) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = undefined
      setActivePopover(null)
    }, STATUS_POPOVER_CLOSE_DELAY_MS)
  }, [])

  const handlePopoverCardEnter = useCallback(() => {
    if (closeTimerRef.current !== undefined) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }, [])

  // Keep active popover content and placement fresh while metrics tick or local menus toggle.
  useEffect(() => {
    setActivePopover(current => {
      if (!current) return null
      const entry = entriesById.get(current.itemId)
      if (!entry?.renderDetailNode || !current.anchorEl.isConnected) return null
      try {
        const nextContent = entry.renderDetailNode(itemProps)
        if (nextContent === null || nextContent === undefined) return null
        const placementMode = entry.popoverOpen || isAnchorPopoverOpen(current.anchorEl) ? 'left-only' : 'auto'
        return { ...current, content: nextContent, placementMode }
      } catch {
        return null
      }
    })
  }, [entriesById, itemProps])

  const openContextMenu = useCallback((state: StatusContextMenuState) => {
    dismissPopover()
    setContextMenu(state)
  }, [dismissPopover])

  const closeMenu = useCallback((restoreFocus = false) => {
    setContextMenu(prev => {
      if (restoreFocus && prev?.returnFocusEl?.isConnected) {
        const el = prev.returnFocusEl
        queueMicrotask(() => el.focus({ preventScroll: true }))
      }
      return null
    })
  }, [])

  const handleItemDragStart = useCallback((itemId: string) => (event: DivDragEvent) => {
    draggingIdRef.current = itemId
    setDraggingId(itemId)
    setContextMenu(null)
    dismissPopover()
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      try {
        event.dataTransfer.setData(DRAG_MIME, itemId)
        event.dataTransfer.setData('text/plain', itemId)
      } catch { /* Synthetic drag events may expose read-only dataTransfer. */ }
    }
  }, [dismissPopover])

  const handleItemDragOver = useCallback((zone: ComposerStatusZone, targetId: string) => (event: DivDragEvent) => {
    if (!isStatusDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    if (draggingIdRef.current === targetId) {
      setDropIndicator(null)
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const position: ComposerStatusDropPosition = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
    setDropIndicator(cur =>
      cur && cur.zone === zone && cur.targetId === targetId && cur.position === position
        ? cur
        : { zone, targetId, position }
    )
  }, [isStatusDragEvent])

  const handleItemDrop = useCallback((zone: ComposerStatusZone, targetId: string) => (event: DivDragEvent) => {
    const sourceId = readDraggedItemId(event)
    if (!sourceId) return
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    const position: ComposerStatusDropPosition = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
    updateLayout(cur => moveStatusItemRelative(descriptors, cur, sourceId, zone, { targetId, position }))
    clearDragState()
  }, [readDraggedItemId, updateLayout, descriptors, clearDragState])

  const handleZoneDragOver = useCallback((zone: ComposerStatusZone) => (event: DivDragEvent) => {
    if (!isStatusDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    if (event.target === event.currentTarget) {
      setDropIndicator(cur => (cur && cur.zone === zone && !cur.targetId ? cur : { zone }))
    }
  }, [isStatusDragEvent])

  const handleZoneDrop = useCallback((zone: ComposerStatusZone) => (event: DivDragEvent) => {
    const sourceId = readDraggedItemId(event)
    if (!sourceId) return
    event.preventDefault()
    event.stopPropagation()
    updateLayout(cur => moveStatusItemRelative(descriptors, cur, sourceId, zone))
    clearDragState()
  }, [readDraggedItemId, updateLayout, descriptors, clearDragState])

  const handleItemClickCapture = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    dismissPopover()
    if (Date.now() - justDraggedAtRef.current < DRAG_CLICK_GUARD_MS) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, [dismissPopover])

  const handleItemFocus = useCallback((itemId: string) => (event: ReactFocusEvent<HTMLDivElement>) => {
    const el = event.currentTarget
    try {
      if (
        el.matches(':focus-visible') || (event.target instanceof HTMLElement && event.target.matches(':focus-visible'))
      ) {
        schedulePopoverOpen(itemId, el)
      }
    } catch { /* Ignore unsupported :focus-visible in older engines. */ }
  }, [schedulePopoverOpen])

  const handleItemBlur = useCallback((event: ReactFocusEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    schedulePopoverClose()
  }, [schedulePopoverClose])

  const renderZone = useCallback((zone: ComposerStatusZone, options?: { readonly className?: string }) => {
    const ids = getRenderableZoneIds(zone)
    const isZoneDropActive = dropIndicator?.zone === zone && !dropIndicator.targetId
    const alignClass = zone === 'top-right' || zone === 'bottom-right'
      ? 'cx-top-status-zone-right'
      : 'cx-top-status-zone-left'
    const zoneClass = [
      'cx-top-status-zone',
      alignClass,
      `cx-top-status-zone-${zone}`,
      options?.className,
    ].filter(Boolean).join(' ')

    return (
      <div
        className={zoneClass}
        data-status-zone={zone}
        data-zone-empty={ids.length === 0 ? 'true' : undefined}
        data-dragging={draggingId ? 'true' : undefined}
        data-drop-active={isZoneDropActive ? 'true' : undefined}
        aria-label={zoneAriaLabel(zone, t)}
        onDragOver={handleZoneDragOver(zone)}
        onDrop={handleZoneDrop(zone)}
      >
        {ids.map(id => {
          const entry = entriesById.get(id)
          if (!entry) return null
          const isBeingDragged = draggingId === id
          const dropPos = dropIndicator?.zone === zone && dropIndicator.targetId === id
            ? dropIndicator.position
            : undefined
          const hasDetail = Boolean(entry.renderDetailNode)
          return (
            <div
              key={id}
              className='cx-top-status-item'
              draggable
              tabIndex={hasDetail && !entry.interactive ? 0 : undefined}
              data-status-item-id={id}
              data-status-item-zone={zone}
              data-status-item-interactive={entry.interactive ? 'true' : undefined}
              data-dragging={isBeingDragged ? 'true' : undefined}
              data-drop-position={dropPos}
              onDragStart={handleItemDragStart(id)}
              onDragOver={handleItemDragOver(zone, id)}
              onDrop={handleItemDrop(zone, id)}
              onDragEnd={clearDragState}
              onClickCapture={handleItemClickCapture}
              onMouseEnter={hasDetail ? event => schedulePopoverOpen(id, event.currentTarget) : undefined}
              onMouseLeave={hasDetail ? schedulePopoverClose : undefined}
              onFocus={hasDetail ? handleItemFocus(id) : undefined}
              onBlur={hasDetail ? handleItemBlur : undefined}
              onContextMenu={event => {
                event.preventDefault()
                event.stopPropagation()
                openContextMenu({
                  x: event.clientX,
                  y: event.clientY,
                  targetItemId: id,
                  targetZone: zone,
                  returnFocusEl: event.currentTarget,
                })
              }}
            >
              <StatusBarItemErrorBoundary
                itemId={id}
                resetToken={entry.resetToken}
                errorLabel={t('composer.status.item.error')}
              >
                {entry.renderNode(itemProps)}
              </StatusBarItemErrorBoundary>
            </div>
          )
        })}
      </div>
    )
  }, [
    getRenderableZoneIds,
    dropIndicator,
    draggingId,
    t,
    handleZoneDragOver,
    handleZoneDrop,
    entriesById,
    handleItemDragStart,
    handleItemDragOver,
    handleItemDrop,
    clearDragState,
    handleItemClickCapture,
    schedulePopoverOpen,
    schedulePopoverClose,
    handleItemFocus,
    handleItemBlur,
    openContextMenu,
    itemProps,
  ])

  const setTopCollapsed = useCallback((collapsed: boolean) => {
    setContextMenu(null)
    dismissPopover()
    updateLayout(cur => setTopBarCollapsed(cur, collapsed))
  }, [dismissPopover, updateLayout])

  const setBottomCollapsed = useCallback((collapsed: boolean) => {
    setContextMenu(null)
    dismissPopover()
    updateLayout(cur => setBottomSubcardCollapsed(cur, collapsed))
  }, [dismissPopover, updateLayout])

  const clearDropIndicator = useCallback(() => setDropIndicator(null), [])

  const contextValue = useMemo<ComposerStatusDockContextValue>(
    () => ({
      t,
      locale,
      theme,
      session,
      chat,
      metrics,
      layout,
      hasTopBar,
      entriesById,
      reconciled,
      draggingId,
      dropIndicator,
      isItemAvailable,
      getRenderableZoneIds,
      setTopCollapsed,
      setBottomCollapsed,
      openContextMenu,
      dismissPopover,
      clearDropIndicator,
      renderZone,
    }),
    [
      t,
      locale,
      theme,
      session,
      chat,
      metrics,
      layout,
      hasTopBar,
      entriesById,
      reconciled,
      draggingId,
      dropIndicator,
      isItemAvailable,
      getRenderableZoneIds,
      setTopCollapsed,
      setBottomCollapsed,
      openContextMenu,
      dismissPopover,
      clearDropIndicator,
      renderZone,
    ],
  )

  const availableZones: readonly ComposerStatusZone[] = hasTopBar
    ? COMPOSER_STATUS_ZONES
    : ['bottom-left', 'bottom-right']

  return (
    <ComposerStatusDockContext.Provider value={contextValue}>
      {children}
      <ComposerStatusHoverPopover
        active={activePopover}
        onPointerEnterCard={handlePopoverCardEnter}
        onPointerLeaveCard={schedulePopoverClose}
        onDismiss={dismissPopover}
      />
      {contextMenu && (
        <ComposerStatusContextMenu
          menu={contextMenu}
          t={t}
          locale={locale}
          entriesById={entriesById}
          reconciled={reconciled}
          availableZones={availableZones}
          onClose={closeMenu}
          onHideItem={itemId => updateLayout(cur => toggleStatusItemVisibility(cur, itemId, false))}
          onToggleItem={itemId => updateLayout(cur => toggleStatusItemVisibility(cur, itemId))}
          onMoveToZone={(itemId, zone) => updateLayout(cur => moveStatusItem(descriptors, cur, itemId, zone))}
          onResetLayout={() => updateLayout(() => resetStatusLayout())}
        />
      )}
    </ComposerStatusDockContext.Provider>
  )
}
