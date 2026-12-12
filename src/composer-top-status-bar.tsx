import type { CordisXSessionProjection } from 'cordisx/contracts'
import {
  Component,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'cordisx/react'

type DivDragEvent = Parameters<NonNullable<ComponentProps<'div'>['onDragOver']>>[0]
import {
  type ComposerStatusBarItemRegistration,
  type ComposerStatusBarLocale,
  type ComposerStatusBarTheme,
  type ConversationsComposerStatusBarService,
  ensureDefaultComposerStatusBarItems,
  getDefaultComposerStatusBarRegistry,
  resolveStatusBarItemLabel,
} from './composer-status-bar.js'
import { BUILTIN_COMPOSER_STATUS_ITEMS } from './composer-status-builtins.js'
import {
  broadcastComposerStatusLayout,
  type ComposerStatusDropPosition,
  type ComposerStatusItemDescriptor,
  type ComposerStatusLayoutState,
  type ComposerStatusZone,
  moveStatusItem,
  moveStatusItemRelative,
  readPersistedStatusLayout,
  reconcileStatusLayout,
  resetStatusLayout,
  setTopBarCollapsed,
  subscribeComposerStatusLayout,
  toggleStatusItemVisibility,
  writePersistedStatusLayout,
} from './composer-status-layout.js'
import { type ComposerStatusMetrics, useComposerStatusMetrics } from './composer-status-metrics.js'
import type { Copy } from './locales.js'
import { clampContextMenuPosition } from './message-ui-geometry.js'
import type { Ref } from './session.js'
import './composer-top-status-bar.css'

const DRAG_MIME = 'application/x-cordisx-composer-status-item'

type DropIndicator = {
  readonly zone: ComposerStatusZone
  readonly targetId?: string
  readonly position?: ComposerStatusDropPosition
}

type ContextMenuState = {
  readonly x: number
  readonly y: number
  readonly targetItemId?: string
  readonly targetZone?: ComposerStatusZone
  readonly returnFocusEl?: HTMLElement | null
}

function resolveLocale(t: Copy): ComposerStatusBarLocale {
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

function useActiveTheme(): ComposerStatusBarTheme {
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

function useComposerStatusRegistry(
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

function EyeOffIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 2.25L13.75 13.75M6.55 6.55A2 2 0 0 0 9.45 9.45M4.6 4.7C3.2 5.55 2.15 6.85 1.75 8C2.65 10.35 5.1 12 8 12C9.2 12 10.3 11.7 11.25 11.2M6.8 4.1C7.2 4.03 7.6 4 8 4C10.9 4 13.35 5.65 14.25 8C13.95 8.8 13.45 9.5 12.8 10.1'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function SwapZoneIcon({ toRight }: { readonly toRight: boolean }) {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      {toRight
        ? (
          <path
            d='M3 8H12.5M9.25 4.75L12.5 8L9.25 11.25'
            stroke='currentColor'
            strokeWidth='1.35'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        )
        : (
          <path
            d='M13 8H3.5M6.75 4.75L3.5 8L6.75 11.25'
            stroke='currentColor'
            strokeWidth='1.35'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        )}
    </svg>
  )
}

function CheckMarkIcon({ checked }: { readonly checked: boolean }) {
  return checked
    ? (
      <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M3.25 8.25L6.5 11.5L12.75 4.75'
          stroke='currentColor'
          strokeWidth='1.6'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
    : (
      <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <rect x='3' y='3' width='10' height='10' rx='2.5' stroke='currentColor' strokeWidth='1.2' opacity='0.45' />
      </svg>
    )
}

function ResetLayoutIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.25 6.25A5.25 5.25 0 1 1 4.2 11.4M3.25 3.25V6.25H6.25'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function SlidersIcon() {
  return (
    <svg className='cx-top-status-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.5 4.5H13.5M2.5 8H13.5M2.5 11.5H13.5'
        stroke='currentColor'
        strokeWidth='1.25'
        strokeLinecap='round'
      />
      <circle cx='5.5' cy='4.5' r='1.4' fill='currentColor' />
      <circle cx='10.5' cy='8' r='1.4' fill='currentColor' />
      <circle cx='6.5' cy='11.5' r='1.4' fill='currentColor' />
    </svg>
  )
}

function CollapseChevronDownIcon() {
  return (
    <svg className='cx-composer-collapse-icon' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M2.75 4.5L6 7.75L9.25 4.5'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

type StatusMenuProps = {
  readonly menu: ContextMenuState
  readonly t: Copy
  readonly locale: ComposerStatusBarLocale
  readonly itemsById: ReadonlyMap<string, ComposerStatusBarItemRegistration>
  readonly leftIds: readonly string[]
  readonly rightIds: readonly string[]
  readonly hiddenSet: ReadonlySet<string>
  readonly onClose: (restoreFocus?: boolean) => void
  readonly onHideItem: (itemId: string) => void
  readonly onToggleItem: (itemId: string) => void
  readonly onMoveToZone: (itemId: string, zone: ComposerStatusZone) => void
  readonly onResetLayout: () => void
}

function ComposerStatusContextMenu({
  menu,
  t,
  locale,
  itemsById,
  leftIds,
  rightIds,
  hiddenSet,
  onClose,
  onHideItem,
  onToggleItem,
  onMoveToZone,
  onResetLayout,
}: StatusMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ readonly left: number; readonly top: number } | null>(null)
  const latestOnClose = useRef(onClose)
  latestOnClose.current = onClose

  const orderedIds = useMemo(() => [...leftIds, ...rightIds], [leftIds, rightIds])
  const rightSet = useMemo(() => new Set(rightIds), [rightIds])
  const targetItem = menu.targetItemId ? itemsById.get(menu.targetItemId) : undefined
  const targetLabel = targetItem ? resolveStatusBarItemLabel(targetItem, locale) : undefined
  const oppositeZone: ComposerStatusZone = menu.targetZone === 'right' ? 'left' : 'right'

  useLayoutEffect(() => {
    if (!menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight
    setPosition(
      clampContextMenuPosition({
        x: menu.x,
        y: menu.y,
        width: rect.width || 210,
        height: rect.height || 240,
        viewportWidth,
        viewportHeight,
      }),
    )
  }, [menu.x, menu.y, menu.targetItemId, orderedIds.length])

  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active || !menuRef.current) return
      const first = menuRef.current.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)',
      )
      ;(first ?? menuRef.current).focus({ preventScroll: true })
    })
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      latestOnClose.current(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        latestOnClose.current(true)
      }
    }
    const onDismissViewport = () => latestOnClose.current(false)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onDismissViewport)
    document.addEventListener('scroll', onDismissViewport, true)
    return () => {
      active = false
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onDismissViewport)
      document.removeEventListener('scroll', onDismissViewport, true)
    }
  }, [menu])

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)',
      ),
    )
    if (buttons.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
      ? buttons.length - 1
      : event.key === 'ArrowDown'
      ? (current < 0 ? 0 : (current + 1) % buttons.length)
      : (current <= 0 ? buttons.length - 1 : current - 1)
    buttons[next]?.focus()
  }

  return (
    <div
      ref={menuRef}
      role='menu'
      tabIndex={-1}
      aria-label={t('composer.status.menu.label')}
      className='cx-top-status-menu'
      data-composer-status-menu='true'
      data-positioned={position !== null ? 'true' : undefined}
      style={{
        left: `${position?.left ?? menu.x}px`,
        top: `${position?.top ?? menu.y}px`,
      }}
      onKeyDown={handleKeyDown}
      onContextMenu={event => event.preventDefault()}
    >
      {targetItem && targetLabel && (
        <>
          <button
            type='button'
            role='menuitem'
            className='cx-top-status-menu-item'
            data-status-menu-action='hide-target'
            onClick={() => {
              onHideItem(targetItem.id)
              onClose(false)
            }}
          >
            <span className='cx-top-status-menu-icon' aria-hidden='true'>
              <EyeOffIcon />
            </span>
            <span className='cx-top-status-menu-label'>
              {t('composer.status.menu.hide').replace('{label}', targetLabel)}
            </span>
          </button>
          <button
            type='button'
            role='menuitem'
            className='cx-top-status-menu-item'
            data-status-menu-action={oppositeZone === 'right' ? 'move-right' : 'move-left'}
            onClick={() => {
              onMoveToZone(targetItem.id, oppositeZone)
              onClose(false)
            }}
          >
            <span className='cx-top-status-menu-icon' aria-hidden='true'>
              <SwapZoneIcon toRight={oppositeZone === 'right'} />
            </span>
            <span className='cx-top-status-menu-label'>
              {oppositeZone === 'right' ? t('composer.status.menu.move.right') : t('composer.status.menu.move.left')}
            </span>
          </button>
          <div className='cx-top-status-menu-sep' role='separator' />
        </>
      )}
      <div className='cx-top-status-menu-heading' role='presentation'>
        {t('composer.status.menu.items.heading')}
      </div>
      {orderedIds.map(id => {
        const item = itemsById.get(id)
        if (!item) return null
        const visible = !hiddenSet.has(id)
        const itemLabel = resolveStatusBarItemLabel(item, locale)
        const zoneTag = rightSet.has(id)
          ? (locale === 'zh-CN' ? '右' : 'R')
          : (locale === 'zh-CN' ? '左' : 'L')
        return (
          <button
            key={id}
            type='button'
            role='menuitemcheckbox'
            aria-checked={visible}
            className='cx-top-status-menu-item'
            data-status-menu-toggle={id}
            onClick={() => onToggleItem(id)}
          >
            <span className='cx-top-status-menu-icon' aria-hidden='true'>
              <CheckMarkIcon checked={visible} />
            </span>
            <span className='cx-top-status-menu-label'>{itemLabel}</span>
            <span className='cx-top-status-menu-zone-tag'>{zoneTag}</span>
          </button>
        )
      })}
      <div className='cx-top-status-menu-sep' role='separator' />
      <button
        type='button'
        role='menuitem'
        className='cx-top-status-menu-item'
        data-status-menu-action='reset'
        onClick={() => {
          onResetLayout()
          onClose(false)
        }}
      >
        <span className='cx-top-status-menu-icon' aria-hidden='true'>
          <ResetLayoutIcon />
        </span>
        <span className='cx-top-status-menu-label'>{t('composer.status.menu.reset')}</span>
      </button>
    </div>
  )
}

export type ComposerTopStatusBarProps = {
  readonly t: Copy
  readonly session?: Ref
  readonly chat?: CordisXSessionProjection
  readonly registry?: ConversationsComposerStatusBarService
  readonly metricsOverride?: ComposerStatusMetrics
}

export function ComposerTopStatusBar({
  t,
  session,
  chat,
  registry,
  metricsOverride,
}: ComposerTopStatusBarProps) {
  const registeredItems = useComposerStatusRegistry(registry)
  const derivedMetrics = useComposerStatusMetrics(chat, session)
  const metrics = metricsOverride ?? derivedMetrics
  const locale = resolveLocale(t)
  const theme = useActiveTheme()

  const [layout, setLayout] = useState<ComposerStatusLayoutState>(() => readPersistedStatusLayout())
  const layoutRef = useRef<ComposerStatusLayoutState>(layout)
  layoutRef.current = layout
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const draggingIdRef = useRef<string | null>(null)
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)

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
    window.addEventListener('storage', onStorage)
    return () => {
      unsubscribe()
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const updateLayout = useCallback((updater: (current: ComposerStatusLayoutState) => ComposerStatusLayoutState) => {
    const next = updater(layoutRef.current)
    layoutRef.current = next
    setLayout(next)
    writePersistedStatusLayout(next)
    broadcastComposerStatusLayout(next)
  }, [])

  const descriptors = useMemo<readonly ComposerStatusItemDescriptor[]>(
    () =>
      registeredItems.map(item => ({
        id: item.id,
        defaultZone: item.defaultZone,
        defaultOrder: item.defaultOrder ?? 100,
      })),
    [registeredItems],
  )

  const itemsById = useMemo(
    () => new Map(registeredItems.map(item => [item.id, item])),
    [registeredItems],
  )

  const reconciled = useMemo(
    () => reconcileStatusLayout(descriptors, layout),
    [descriptors, layout],
  )

  const clearDragState = useCallback(() => {
    draggingIdRef.current = null
    setDraggingId(null)
    setDropIndicator(null)
  }, [])

  const readDraggedItemId = (event: DivDragEvent): string | null => {
    if (draggingIdRef.current) return draggingIdRef.current
    try {
      const fromMime = event.dataTransfer?.getData(DRAG_MIME)
      if (fromMime && itemsById.has(fromMime)) return fromMime
      const fromPlain = event.dataTransfer?.getData('text/plain')
      if (fromPlain && itemsById.has(fromPlain)) return fromPlain
    } catch { /* Ignore restricted dataTransfer reads during dragover. */ }
    return null
  }

  const isStatusDragEvent = (event: DivDragEvent): boolean => {
    if (draggingIdRef.current) return true
    const types = event.dataTransfer?.types
    return Boolean(types && Array.from(types).includes(DRAG_MIME))
  }

  const handleItemDragStart = (itemId: string) => (event: DivDragEvent) => {
    draggingIdRef.current = itemId
    setDraggingId(itemId)
    setContextMenu(null)
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      try {
        event.dataTransfer.setData(DRAG_MIME, itemId)
        event.dataTransfer.setData('text/plain', itemId)
      } catch { /* Synthetic drag events may expose read-only dataTransfer. */ }
    }
  }

  const handleItemDragOver = (zone: ComposerStatusZone, targetId: string) => (event: DivDragEvent) => {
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
  }

  const handleItemDrop = (zone: ComposerStatusZone, targetId: string) => (event: DivDragEvent) => {
    const sourceId = readDraggedItemId(event)
    if (!sourceId) return
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    const position: ComposerStatusDropPosition = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
    updateLayout(cur => moveStatusItemRelative(descriptors, cur, sourceId, zone, { targetId, position }))
    clearDragState()
  }

  const handleZoneDragOver = (zone: ComposerStatusZone) => (event: DivDragEvent) => {
    if (!isStatusDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    if (event.target === event.currentTarget) {
      setDropIndicator(cur => (cur && cur.zone === zone && !cur.targetId ? cur : { zone }))
    }
  }

  const handleZoneDrop = (zone: ComposerStatusZone) => (event: DivDragEvent) => {
    const sourceId = readDraggedItemId(event)
    if (!sourceId) return
    event.preventDefault()
    event.stopPropagation()
    updateLayout(cur => moveStatusItemRelative(descriptors, cur, sourceId, zone))
    clearDragState()
  }

  const handleBarContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      returnFocusEl: event.currentTarget,
    })
  }

  const handleItemContextMenu =
    (itemId: string, zone: ComposerStatusZone) => (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault()
      event.stopPropagation()
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        targetItemId: itemId,
        targetZone: zone,
        returnFocusEl: event.currentTarget,
      })
    }

  const closeMenu = useCallback((restoreFocus = false) => {
    setContextMenu(prev => {
      if (restoreFocus && prev?.returnFocusEl?.isConnected) {
        const el = prev.returnFocusEl
        queueMicrotask(() => el.focus({ preventScroll: true }))
      }
      return null
    })
  }, [])

  const collapsibleInnerRef = useRef<HTMLDivElement>(null)
  const topCollapsed = Boolean(layout.topCollapsed)

  useEffect(() => {
    const el = collapsibleInnerRef.current as (HTMLDivElement & { inert: boolean }) | null
    if (el) el.inert = topCollapsed
  }, [topCollapsed])

  const allHidden = reconciled.visibleLeftIds.length === 0 && reconciled.visibleRightIds.length === 0

  const isItemAvailable = (id: string): boolean => {
    const item = itemsById.get(id)
    if (!item) return false
    if (typeof item.isAvailable !== 'function') return true
    try {
      return item.isAvailable(metrics)
    } catch {
      return true
    }
  }
  const renderableLeftIds = reconciled.visibleLeftIds.filter(isItemAvailable)
  const renderableRightIds = reconciled.visibleRightIds.filter(isItemAvailable)
  const hasAnyRenderableItem = renderableLeftIds.length > 0 || renderableRightIds.length > 0

  if (registeredItems.length === 0) return null
  if (!allHidden && !hasAnyRenderableItem) return null

  const renderZone = (zone: ComposerStatusZone, ids: readonly string[]) => {
    const isZoneDropActive = dropIndicator?.zone === zone && !dropIndicator.targetId
    return (
      <div
        className={`cx-top-status-zone cx-top-status-zone-${zone}`}
        data-status-zone={zone}
        data-zone-empty={ids.length === 0 ? 'true' : undefined}
        data-dragging={draggingId ? 'true' : undefined}
        data-drop-active={isZoneDropActive ? 'true' : undefined}
        aria-label={t(zone === 'left' ? 'composer.status.zone.left' : 'composer.status.zone.right')}
        onDragOver={handleZoneDragOver(zone)}
        onDrop={handleZoneDrop(zone)}
      >
        {ids.map(id => {
          const item = itemsById.get(id)
          if (!item) return null
          const Widget = item.render
          const isBeingDragged = draggingId === id
          const dropPos = dropIndicator?.zone === zone && dropIndicator.targetId === id
            ? dropIndicator.position
            : undefined
          return (
            <div
              key={id}
              className='cx-top-status-item'
              draggable
              data-status-item-id={id}
              data-status-item-zone={zone}
              data-dragging={isBeingDragged ? 'true' : undefined}
              data-drop-position={dropPos}
              onDragStart={handleItemDragStart(id)}
              onDragOver={handleItemDragOver(zone, id)}
              onDrop={handleItemDrop(zone, id)}
              onDragEnd={clearDragState}
              onContextMenu={handleItemContextMenu(id, zone)}
            >
              <StatusBarItemErrorBoundary
                itemId={id}
                resetToken={Widget}
                errorLabel={t('composer.status.item.error')}
              >
                <Widget
                  session={session}
                  chat={chat}
                  metrics={metrics}
                  locale={locale}
                  theme={theme}
                />
              </StatusBarItemErrorBoundary>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <>
      <div
        className='cx-composer-top-status-shell'
        data-composer-top-status='true'
        data-composer-top-collapsed={topCollapsed ? 'true' : undefined}
        onContextMenu={handleBarContextMenu}
      >
        <div
          className='cx-composer-collapsible-track cx-composer-collapsible-track-top'
          data-collapsed={topCollapsed ? 'true' : 'false'}
        >
          <div
            ref={collapsibleInnerRef}
            className='cx-composer-collapsible-inner'
            aria-hidden={topCollapsed || undefined}
          >
            <div
              className='cx-composer-top-status'
              role='region'
              aria-label={t('composer.status.bar.label')}
              data-all-hidden={allHidden ? 'true' : undefined}
              onDragLeave={event => {
                if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
                setDropIndicator(null)
              }}
            >
              {allHidden
                ? (
                  <button
                    type='button'
                    className='cx-top-status-restore-btn'
                    data-status-restore-trigger='true'
                    onClick={event => {
                      const rect = event.currentTarget.getBoundingClientRect()
                      setContextMenu({
                        x: rect.left,
                        y: rect.top - 4,
                        returnFocusEl: event.currentTarget,
                      })
                    }}
                  >
                    <SlidersIcon />
                    <span>{t('composer.status.all.hidden')}</span>
                  </button>
                )
                : (
                  <>
                    {renderZone('left', renderableLeftIds)}
                    {renderZone('right', renderableRightIds)}
                  </>
                )}
            </div>
          </div>
        </div>
        <button
          type='button'
          className='cx-composer-collapse-btn cx-composer-collapse-btn-top'
          data-composer-top-toggle={!topCollapsed ? 'true' : undefined}
          aria-label={t('composer.status.collapse')}
          aria-expanded={!topCollapsed}
          aria-hidden={topCollapsed || undefined}
          tabIndex={topCollapsed ? -1 : 0}
          title={t('composer.status.collapse')}
          onClick={() => {
            setContextMenu(null)
            updateLayout(cur => setTopBarCollapsed(cur, true))
          }}
        >
          <CollapseChevronDownIcon />
        </button>
        <div
          className='cx-composer-collapsed-slot cx-composer-collapsed-slot-top'
          data-visible={topCollapsed ? 'true' : 'false'}
          aria-hidden={!topCollapsed || undefined}
        >
          <button
            type='button'
            className='cx-composer-handle-btn'
            data-composer-top-toggle={topCollapsed ? 'true' : undefined}
            aria-label={t('composer.status.expand')}
            aria-expanded={!topCollapsed}
            tabIndex={topCollapsed ? 0 : -1}
            title={t('composer.status.expand')}
            onClick={() => updateLayout(cur => setTopBarCollapsed(cur, false))}
          >
            <span className='cx-composer-handle-line' aria-hidden='true' />
          </button>
        </div>
      </div>
      {contextMenu && (
        <ComposerStatusContextMenu
          menu={contextMenu}
          t={t}
          locale={locale}
          itemsById={itemsById}
          leftIds={reconciled.leftIds}
          rightIds={reconciled.rightIds}
          hiddenSet={reconciled.hiddenSet}
          onClose={closeMenu}
          onHideItem={itemId => updateLayout(cur => toggleStatusItemVisibility(cur, itemId, false))}
          onToggleItem={itemId => updateLayout(cur => toggleStatusItemVisibility(cur, itemId))}
          onMoveToZone={(itemId, zone) => updateLayout(cur => moveStatusItem(descriptors, cur, itemId, zone))}
          onResetLayout={() => updateLayout(() => resetStatusLayout())}
        />
      )}
    </>
  )
}
