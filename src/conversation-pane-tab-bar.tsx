import {
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'

type DivDragEvent = Parameters<NonNullable<ComponentProps<'div'>['onDragStart']>>[0]
type DivWheelEvent = Parameters<NonNullable<ComponentProps<'div'>['onWheel']>>[0]
import { Button, Icon, SearchField } from 'cordisx/ui'
import {
  type ConversationPaneInstance,
  type ConversationPaneProvider,
  isPaneDetachHideable,
} from './conversation-pane-contract.js'
import { ConversationPaneIconStack } from './conversation-pane-icon-stack.js'
import { useConversationDockRuntime } from './conversation-pane-runtime-context.js'
import { resolveSessionRuntime } from './runtime-targets.js'
import { SessionRuntimeStatusIcon } from './session-status-icon.js'
import { key } from './session.js'
import { readSideParamSessionRef } from './side-conversation-context.js'
import {
  PaneProviderIcon,
  RightDockBatchCloseIcon,
  RightDockCheckIcon,
  RightDockChevronIcon,
  RightDockCloseAllIcon,
  RightDockCloseIcon,
  RightDockCloseOthersIcon,
  RightDockCloseRightIcon,
  RightDockHideIcon,
  RightDockPinIcon,
  RightDockRenameIcon,
} from './conversation-pane-icons.js'
import { useConversationsUiPreferences } from './conversations-ui-preferences.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import { clampContextMenuPosition } from './message-ui-geometry.js'
import type { RightPaneDockController } from './use-right-pane-dock.js'
import './conversation-pane-tab-bar.css'

type TabContextMenuState = {
  readonly paneId: string
  readonly x: number
  readonly y: number
}

export type ConversationPaneTabBarProps = {
  readonly t: Copy
  readonly controller: RightPaneDockController
  readonly fullscreen?: boolean
  readonly fullscreenMainActive?: boolean
  readonly mainTabTitle?: string
  readonly onSelectMainTab?: () => void
  readonly onSelectRightPane?: (paneId: string) => void
  readonly showSidebarToggle?: boolean
  readonly sidebarCollapsed?: boolean
  readonly onToggleSidebar?: () => void
  readonly mobileOverlay?: boolean
  readonly onMobileBack?: () => void
  readonly newPageActive?: boolean
}

const CONTEXT_MENU_ESTIMATED_WIDTH = 228
const CONTEXT_MENU_ESTIMATED_HEIGHT = 208
const CONTEXT_SUBMENU_ESTIMATED_WIDTH = 188
const SCROLL_STEP_PX = 180

type ScrollStripLike = {
  readonly scrollLeft: number
  readonly clientWidth?: number
  readonly scrollWidth?: number
  readonly getBoundingClientRect?: () => { readonly left: number; readonly right: number; readonly width: number }
  readonly scrollTo?: (options: ScrollToOptions) => void
}

type ScrollTabLike = {
  readonly offsetLeft?: number
  readonly offsetWidth?: number
  readonly getBoundingClientRect?: () => { readonly left: number; readonly right: number; readonly width: number }
  readonly scrollIntoView?: (arg?: boolean | ScrollIntoViewOptions) => void
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/**
 * Scroll an active right-dock tab into the visible bounds of its horizontal tab strip
 * whenever it is partially or completely outside the strip viewport.
 */
export function scrollPaneTabIntoView(
  stripEl: ScrollStripLike,
  tabEl: ScrollTabLike,
  options?: { readonly reducedMotion?: boolean },
): boolean {
  const stripRect = typeof stripEl.getBoundingClientRect === 'function' ? stripEl.getBoundingClientRect() : undefined
  const tabRect = typeof tabEl.getBoundingClientRect === 'function' ? tabEl.getBoundingClientRect() : undefined
  const hasMeasuredRects = Boolean(stripRect && tabRect && stripRect.width > 0 && tabRect.width > 0)
  if (hasMeasuredRects && stripRect && tabRect) {
    const fullyVisible = tabRect.left >= stripRect.left - 1 && tabRect.right <= stripRect.right + 1
    if (fullyVisible) return false
  }

  const behavior: ScrollBehavior = (options?.reducedMotion ?? prefersReducedMotion()) ? 'auto' : 'smooth'
  if (typeof tabEl.scrollIntoView === 'function') {
    try {
      tabEl.scrollIntoView({ behavior, block: 'nearest', inline: 'nearest' })
    } catch {
      tabEl.scrollIntoView()
    }
    return true
  }

  if (hasMeasuredRects && stripRect && tabRect) {
    const deltaLeft = tabRect.left < stripRect.left
      ? tabRect.left - stripRect.left
      : tabRect.right > stripRect.right
      ? tabRect.right - stripRect.right
      : 0
    if (deltaLeft !== 0) {
      const targetLeft = Math.max(0, stripEl.scrollLeft + deltaLeft)
      if (typeof stripEl.scrollTo === 'function') {
        stripEl.scrollTo({ left: targetLeft, behavior })
      } else {
        ;(stripEl as { scrollLeft: number }).scrollLeft = targetLeft
      }
      return true
    }
  }
  return false
}

export function ConversationPaneTabBar({
  t,
  controller,
  fullscreen = false,
  fullscreenMainActive = false,
  mainTabTitle,
  onSelectMainTab,
  onSelectRightPane,
  showSidebarToggle = false,
  sidebarCollapsed = false,
  onToggleSidebar,
  mobileOverlay = false,
  onMobileBack,
  newPageActive = false,
}: ConversationPaneTabBarProps) {
  const uiPrefs = useConversationsUiPreferences()
  const dockRuntime = useConversationDockRuntime()
  const stripRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)

  const [overflowState, setOverflowState] = useState({
    overflowing: false,
    canScrollLeft: false,
    canScrollRight: false,
  })
  const [allTabsOpen, setAllTabsOpen] = useState(false)
  const [tabSearch, setTabSearch] = useState('')
  const [contextMenu, setContextMenu] = useState<TabContextMenuState | null>(null)
  const [batchSubmenuOpen, setBatchSubmenuOpen] = useState(false)
  const [renamingPaneId, setRenamingPaneId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [draggingPaneId, setDraggingPaneId] = useState<string | null>(null)
  const [dragOverPaneId, setDragOverPaneId] = useState<string | null>(null)

  const measureOverflow = useCallback(() => {
    const el = stripRef.current
    if (!el) return
    const overflowing = el.scrollWidth - el.clientWidth > 2
    const canScrollLeft = overflowing && el.scrollLeft > 2
    const canScrollRight = overflowing && el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    setOverflowState(prev =>
      prev.overflowing === overflowing
        && prev.canScrollLeft === canScrollLeft
        && prev.canScrollRight === canScrollRight
        ? prev
        : { overflowing, canScrollLeft, canScrollRight }
    )
  }, [])

  useEffect(() => {
    measureOverflow()
    const el = stripRef.current
    if (!el) return
    const onScroll = () => measureOverflow()
    el.addEventListener('scroll', onScroll, { passive: true })
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => measureOverflow())
      observer.observe(el)
    }
    return () => {
      el.removeEventListener('scroll', onScroll)
      observer?.disconnect()
    }
  }, [measureOverflow, controller.visiblePanes.length, controller.widthPx])

  // Auto-scroll active tab into view whenever selection changes or an existing tab is re-activated.
  useEffect(() => {
    const el = stripRef.current
    if (!el || !controller.activePaneId || newPageActive) return
    const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(controller.activePaneId)
      : controller.activePaneId.replace(/["\\]/gu, '\\$&')
    const activeTab = el.querySelector<HTMLElement>(`[data-pane-id="${escapedId}"]`)
    if (activeTab) {
      scrollPaneTabIntoView(el, activeTab)
    }
    const timer = setTimeout(measureOverflow, 180)
    return () => clearTimeout(timer)
  }, [
    controller.activePaneId,
    controller.focusRequestSeq,
    controller.visiblePanes.length,
    newPageActive,
    measureOverflow,
  ])

  useEffect(() => {
    if (!renamingPaneId) return
    const input = renameInputRef.current
    if (input) {
      input.focus()
      input.select()
    }
  }, [renamingPaneId])

  const closeContextMenu = useCallback(() => {
    setContextMenu(null)
    setBatchSubmenuOpen(false)
  }, [])

  useEffect(() => {
    if (!contextMenu) return
    const handleDismiss = (event: Event) => {
      if (event.type === 'keydown') {
        if ((event as KeyboardEvent).key === 'Escape') closeContextMenu()
        return
      }
      const target = event.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      closeContextMenu()
    }
    window.addEventListener('pointerdown', handleDismiss, true)
    window.addEventListener('keydown', handleDismiss, true)
    window.addEventListener('resize', handleDismiss)
    return () => {
      window.removeEventListener('pointerdown', handleDismiss, true)
      window.removeEventListener('keydown', handleDismiss, true)
      window.removeEventListener('resize', handleDismiss)
    }
  }, [contextMenu, closeContextMenu])

  const scrollStripBy = (delta: number) => {
    const el = stripRef.current
    if (!el) return
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: delta, behavior: 'smooth' })
    } else {
      el.scrollLeft += delta
    }
    setTimeout(measureOverflow, 160)
  }

  const handleStripWheel = (event: DivWheelEvent) => {
    const el = stripRef.current
    if (!el || el.scrollWidth <= el.clientWidth + 2) return
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.deltaY !== 0) {
      el.scrollLeft += event.deltaY
      measureOverflow()
    }
  }

  const startRename = (pane: ConversationPaneInstance) => {
    closeContextMenu()
    setRenamingPaneId(pane.paneId)
    setRenameDraft(pane.title)
  }

  const commitRename = () => {
    if (renamingPaneId && renameDraft.trim()) {
      controller.renamePane(renamingPaneId, renameDraft.trim())
    }
    setRenamingPaneId(null)
    setRenameDraft('')
  }

  const handleTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    pane: ConversationPaneInstance,
    index: number,
  ) => {
    if (event.altKey && event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      const targetIndex = event.key === 'ArrowLeft' ? index - 1 : index + 1
      const targetPane = controller.visiblePanes[targetIndex]
      if (targetPane) {
        event.preventDefault()
        controller.reorderPane(pane.paneId, targetPane.paneId)
      }
      return
    }
    if (event.key === 'F2') {
      event.preventDefault()
      startRename(pane)
    }
  }

  const handleTabMiddleMouseDown = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.button === 1) {
      event.preventDefault()
    }
  }

  const handleTabAuxClick = (event: ReactMouseEvent<HTMLElement>, paneId: string) => {
    if (event.button === 1) {
      event.preventDefault()
      event.stopPropagation()
      controller.closePane(paneId)
    }
  }

  const handleTabContextMenu = (event: ReactMouseEvent<HTMLElement>, paneId: string) => {
    event.preventDefault()
    event.stopPropagation()
    setBatchSubmenuOpen(false)
    setContextMenu({ paneId, x: event.clientX, y: event.clientY })
  }

  const handleDragStart = (event: DivDragEvent, paneId: string) => {
    setDraggingPaneId(paneId)
    try {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', paneId)
    } catch { /* DataTransfer may be restricted in synthetic environments. */ }
  }

  const handleDragOver = (event: DivDragEvent, paneId: string) => {
    if (!draggingPaneId || draggingPaneId === paneId) return
    event.preventDefault()
    try {
      event.dataTransfer.dropEffect = 'move'
    } catch { /* Ignore */ }
    if (dragOverPaneId !== paneId) setDragOverPaneId(paneId)
  }

  const handleDrop = (event: DivDragEvent, targetPaneId: string) => {
    event.preventDefault()
    const sourcePaneId = draggingPaneId || event.dataTransfer?.getData('text/plain')
    setDraggingPaneId(null)
    setDragOverPaneId(null)
    if (sourcePaneId && sourcePaneId !== targetPaneId) {
      controller.reorderPane(sourcePaneId, targetPaneId)
    }
  }

  const handleDragEnd = () => {
    setDraggingPaneId(null)
    setDragOverPaneId(null)
  }

  const filteredTabs = useMemo(() => {
    const q = tabSearch.trim().toLowerCase()
    if (!q) return controller.visiblePanes
    return controller.visiblePanes.filter(pane => {
      const providerTitle = controller.providerByType.get(pane.type)?.title ?? pane.type
      return pane.title.toLowerCase().includes(q)
        || providerTitle.toLowerCase().includes(q)
        || pane.type.toLowerCase().includes(q)
    })
  }, [controller.visiblePanes, controller.providerByType, tabSearch])

  const showAllTabsTrigger = controller.visiblePanes.length > 3 || overflowState.overflowing
  const menuPane = contextMenu
    ? controller.visiblePanes.find(pane => pane.paneId === contextMenu.paneId)
    : undefined
  const menuProvider = menuPane ? controller.providerByType.get(menuPane.type) : undefined
  const menuSupportsDetachHide = menuPane ? isPaneDetachHideable(menuPane, menuProvider) : false
  const menuSideSessionRef = menuPane && menuPane.type === 'side-conversation'
    ? readSideParamSessionRef(menuPane.params)
    : undefined
  const menuPaneIndex = menuPane
    ? controller.visiblePanes.findIndex(pane => pane.paneId === menuPane.paneId)
    : -1
  const menuPosition = contextMenu && typeof window !== 'undefined'
    ? clampContextMenuPosition({
      x: contextMenu.x,
      y: contextMenu.y,
      width: CONTEXT_MENU_ESTIMATED_WIDTH,
      height: CONTEXT_MENU_ESTIMATED_HEIGHT,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    })
    : contextMenu
    ? { left: contextMenu.x, top: contextMenu.y }
    : undefined
  const submenuSide: 'left' | 'right' = menuPosition && typeof window !== 'undefined'
      && menuPosition.left + CONTEXT_MENU_ESTIMATED_WIDTH + CONTEXT_SUBMENU_ESTIMATED_WIDTH + 12 > window.innerWidth
    ? 'left'
    : 'right'

  const selectRightPane = (paneId: string) => {
    if (onSelectRightPane) onSelectRightPane(paneId)
    else controller.selectPane(paneId)
  }

  const renderPaneLeadingIcon = (
    pane: ConversationPaneInstance,
    provider: ConversationPaneProvider | undefined,
    interactiveStack: boolean,
  ) => {
    if (pane.iconStack && pane.iconStack.length > 0) {
      return <ConversationPaneIconStack layers={pane.iconStack} interactive={interactiveStack} />
    }
    if (pane.type === 'side-conversation' && dockRuntime?.sessions?.length) {
      const sideRef = readSideParamSessionRef(pane.params)
      const matched = sideRef ? dockRuntime.sessions.find(s => key(s.ref) === key(sideRef)) : undefined
      if (matched) {
        return (
          <SessionRuntimeStatusIcon
            t={t}
            session={matched}
            runtime={resolveSessionRuntime(dockRuntime.runtimeTargets ?? [], matched)}
            placement='below'
            size={14}
            className='cx-right-dock-tab-icon cx-right-dock-tab-runtime-icon'
          />
        )
      }
    }
    return (
      <PaneProviderIcon
        icon={provider?.icon}
        paneType={pane.type}
        className='cx-right-dock-tab-icon'
      />
    )
  }

  return (
    <div className='cx-right-dock-tabstrip-wrap'>
      {mobileOverlay && onMobileBack && (
        <Button
          variant='ghost'
          presentation='icon'
          className='cx-right-dock-icon-btn cx-right-dock-back-btn'
          data-right-dock-action='back'
          aria-label={t('right.dock.mobile.back')}
          title={t('right.dock.mobile.back')}
          onClick={onMobileBack}
        >
          <Icon name='host:back' className='cx-btn-icon' aria-hidden='true' />
        </Button>
      )}
      {!mobileOverlay && fullscreen && showSidebarToggle && onToggleSidebar && (
        <Button
          variant='ghost'
          presentation='icon'
          className='cx-right-dock-icon-btn cx-right-dock-sidebar-toggle-btn'
          data-right-dock-action='toggle-sidebar'
          aria-label={sidebarCollapsed ? t('expand.list') : t('collapse.list')}
          title={sidebarCollapsed ? t('expand.list') : t('collapse.list')}
          aria-expanded={!sidebarCollapsed}
          onClick={onToggleSidebar}
        >
          <Icon
            name={sidebarCollapsed ? 'host:sidebar-expand' : 'host:sidebar-collapse'}
            className='cx-btn-icon'
            aria-hidden='true'
          />
        </Button>
      )}
      {!mobileOverlay && overflowState.canScrollLeft && (
        <Button
          variant='ghost'
          presentation='icon'
          className='cx-right-dock-scroll-btn'
          data-right-dock-scroll='left'
          aria-label={t('right.dock.tabs.scroll.left')}
          title={t('right.dock.tabs.scroll.left')}
          onClick={() => scrollStripBy(-SCROLL_STEP_PX)}
        >
          <RightDockChevronIcon direction='left' className='cx-btn-icon' />
        </Button>
      )}
      <div
        className='cx-right-dock-tabs-viewport'
        data-overflow-left={overflowState.canScrollLeft ? 'true' : undefined}
        data-overflow-right={overflowState.canScrollRight ? 'true' : undefined}
      >
        <div
          ref={stripRef}
          className='cx-right-dock-tabs'
          role='tablist'
          aria-label={t('right.dock.tabs.label')}
          onWheel={handleStripWheel}
        >
          {!mobileOverlay && fullscreen && onSelectMainTab && (
            <div
              className='cx-right-dock-tab cx-right-dock-main-tab'
              role='tab'
              aria-selected={fullscreenMainActive && !newPageActive}
              data-active={fullscreenMainActive && !newPageActive ? 'true' : undefined}
              data-main-conversation-tab='true'
            >
              <button
                type='button'
                className='cx-right-dock-tab-main'
                title={mainTabTitle || t('right.dock.main.tab.fallback')}
                onClick={onSelectMainTab}
              >
                <PaneProviderIcon icon='host:chat' paneType='side-conversation' className='cx-right-dock-tab-icon' />
                <span className='cx-right-dock-tab-title'>
                  {mainTabTitle || t('right.dock.main.tab.fallback')}
                </span>
              </button>
            </div>
          )}
          {controller.visiblePanes.length === 0
            ? ((!fullscreen || mobileOverlay)
              && <span className='cx-right-dock-bar-placeholder'>{t('right.dock.title')}</span>)
            : controller.visiblePanes.map((pane, index) => {
              const isActive = !newPageActive
                && (mobileOverlay || !fullscreen || !fullscreenMainActive)
                && pane.paneId === controller.activePaneId
              const provider = controller.providerByType.get(pane.type)
              const supportsDetachHide = isPaneDetachHideable(pane, provider)
              const showHideButton = supportsDetachHide && uiPrefs.showRightDockHideButton
              const isRenaming = renamingPaneId === pane.paneId
              return (
                <div
                  key={pane.paneId}
                  className='cx-right-dock-tab'
                  role='tab'
                  aria-selected={isActive}
                  draggable={!isRenaming}
                  data-active={isActive ? 'true' : undefined}
                  data-scope={pane.scope}
                  data-pane-id={pane.paneId}
                  data-pane-type={pane.type}
                  data-detachable={showHideButton ? 'true' : undefined}
                  data-dragging={draggingPaneId === pane.paneId ? 'true' : undefined}
                  data-drag-over={dragOverPaneId === pane.paneId ? 'true' : undefined}
                  data-provider-status={provider ? 'ready' : controller.awaitingProviders ? 'loading' : 'missing'}
                  onMouseDown={handleTabMiddleMouseDown}
                  onAuxClick={event => handleTabAuxClick(event, pane.paneId)}
                  onContextMenu={event => handleTabContextMenu(event, pane.paneId)}
                  onDragStart={event => handleDragStart(event, pane.paneId)}
                  onDragOver={event => handleDragOver(event, pane.paneId)}
                  onDrop={event => handleDrop(event, pane.paneId)}
                  onDragEnd={handleDragEnd}
                >
                  {isRenaming
                    ? (
                      <div className='cx-right-dock-tab-rename-wrap'>
                        {renderPaneLeadingIcon(pane, provider, false)}
                        <input
                          ref={renameInputRef}
                          type='text'
                          className='cx-right-dock-tab-rename-input'
                          data-tab-rename-input='true'
                          value={renameDraft}
                          placeholder={t('right.dock.rename.placeholder')}
                          aria-label={t('right.dock.menu.rename')}
                          onChange={e => setRenameDraft(e.target.value)}
                          onBlur={commitRename}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              commitRename()
                            } else if (e.key === 'Escape') {
                              e.preventDefault()
                              setRenamingPaneId(null)
                              setRenameDraft('')
                            }
                          }}
                        />
                      </div>
                    )
                    : (
                      <button
                        type='button'
                        className='cx-right-dock-tab-main'
                        title={pane.title}
                        onClick={() => selectRightPane(pane.paneId)}
                        onDoubleClick={() => startRename(pane)}
                        onKeyDown={event => handleTabKeyDown(event, pane, index)}
                      >
                        {renderPaneLeadingIcon(pane, provider, true)}
                        <span className='cx-right-dock-tab-title'>{pane.title}</span>
                      </button>
                    )}
                  <button
                    type='button'
                    className='cx-right-dock-tab-close'
                    data-tab-action='close'
                    aria-label={supportsDetachHide ? t('right.dock.tab.close.real') : t('right.dock.tab.close')}
                    title={supportsDetachHide ? t('right.dock.tab.close.real') : t('right.dock.tab.close')}
                    onClick={() => controller.closePane(pane.paneId, 'close')}
                  >
                    <RightDockCloseIcon />
                  </button>
                  {showHideButton && (
                    <button
                      type='button'
                      className='cx-right-dock-tab-hide'
                      data-tab-action='hide'
                      aria-label={t('right.dock.tab.hide')}
                      title={t('right.dock.tab.hide')}
                      onClick={() => controller.closePane(pane.paneId, 'hide')}
                    >
                      <RightDockHideIcon />
                    </button>
                  )}
                </div>
              )
            })}
        </div>
      </div>
      {!mobileOverlay && overflowState.canScrollRight && (
        <Button
          variant='ghost'
          presentation='icon'
          className='cx-right-dock-scroll-btn'
          data-right-dock-scroll='right'
          aria-label={t('right.dock.tabs.scroll.right')}
          title={t('right.dock.tabs.scroll.right')}
          onClick={() => scrollStripBy(SCROLL_STEP_PX)}
        >
          <RightDockChevronIcon direction='right' className='cx-btn-icon' />
        </Button>
      )}
      {showAllTabsTrigger && (
        <ComposerPopover
          open={allTabsOpen}
          onOpenChange={next => {
            setAllTabsOpen(next)
            if (!next) setTabSearch('')
          }}
          placement='bottom'
          align='end'
          role='menu'
          aria-label={t('right.dock.tabs.all')}
          className='cx-right-dock-all-tabs-popover'
          trigger={
            <Button
              variant='ghost'
              presentation='icon'
              className='cx-right-dock-icon-btn cx-right-dock-all-tabs-btn'
              data-right-dock-action='all-tabs'
              aria-label={t('right.dock.tabs.all')}
              title={t('right.dock.tabs.all')}
              aria-expanded={allTabsOpen}
              onClick={() => setAllTabsOpen(open => !open)}
            >
              <RightDockChevronIcon direction='down' className='cx-btn-icon' />
            </Button>
          }
          content={
            <div className='cx-right-dock-all-tabs-panel' data-right-dock-all-tabs-menu='true'>
              <SearchField
                value={tabSearch}
                onChange={setTabSearch}
                placeholder={t('right.dock.tabs.search')}
                aria-label={t('right.dock.tabs.search')}
                className='cx-right-dock-all-tabs-search'
              />
              <div className='cx-right-dock-all-tabs-list'>
                {filteredTabs.length === 0
                  ? <div className='cx-right-dock-all-tabs-empty'>{t('right.dock.tabs.empty.search')}</div>
                  : filteredTabs.map(pane => {
                    const isActive = pane.paneId === controller.activePaneId
                    const provider = controller.providerByType.get(pane.type)
                    const typeLabel = provider?.title ?? pane.type
                    const isGlobal = pane.scope === 'global'
                    return (
                      <div
                        key={pane.paneId}
                        className='cx-right-dock-all-tabs-row'
                        data-active={isActive ? 'true' : undefined}
                        data-all-tabs-item={pane.paneId}
                      >
                        <button
                          type='button'
                          role='menuitem'
                          className='cx-right-dock-all-tabs-item'
                          onClick={() => {
                            selectRightPane(pane.paneId)
                            setAllTabsOpen(false)
                            setTabSearch('')
                          }}
                        >
                          {renderPaneLeadingIcon(pane, provider, false)}
                          <span className='cx-right-dock-all-tabs-item-text'>
                            <span className='cx-right-dock-all-tabs-item-title'>{pane.title}</span>
                            <span className='cx-right-dock-all-tabs-item-meta'>
                              {isGlobal ? `${typeLabel} · ${t('right.dock.tab.global.badge')}` : typeLabel}
                            </span>
                          </span>
                          {isGlobal && (
                            <span className='cx-right-dock-all-tabs-pin' aria-hidden='true'>
                              <RightDockPinIcon pinned />
                            </span>
                          )}
                          {isActive && (
                            <span className='cx-right-dock-all-tabs-check' aria-hidden='true'>
                              <RightDockCheckIcon />
                            </span>
                          )}
                        </button>
                        <button
                          type='button'
                          className='cx-right-dock-all-tabs-close'
                          data-all-tabs-close={pane.paneId}
                          aria-label={t('right.dock.tab.close')}
                          title={t('right.dock.tab.close')}
                          onClick={event => {
                            event.stopPropagation()
                            controller.closePane(pane.paneId)
                          }}
                        >
                          <RightDockCloseIcon />
                        </button>
                      </div>
                    )
                  })}
              </div>
            </div>
          }
        />
      )}
      {contextMenu && menuPane && menuPosition && (
        <div
          ref={menuRef}
          className='cx-right-dock-tab-context-menu'
          role='menu'
          data-right-dock-tab-menu='true'
          data-context-pane-id={menuPane.paneId}
          style={{ left: `${menuPosition.left}px`, top: `${menuPosition.top}px` }}
        >
          {menuSideSessionRef && dockRuntime?.onOpenSessionInMain && (
            <button
              type='button'
              role='menuitem'
              className='cx-right-dock-context-item'
              data-tab-menu-action='open-in-main'
              onMouseEnter={() => setBatchSubmenuOpen(false)}
              onClick={() => {
                dockRuntime.onOpenSessionInMain?.(menuSideSessionRef)
                closeContextMenu()
              }}
            >
              <span className='cx-right-dock-context-icon-wrap' aria-hidden='true'>
                <Icon name='host:open' className='cx-right-dock-context-icon' />
              </span>
              <span className='cx-right-dock-context-label'>{t('right.dock.menu.open.main')}</span>
            </button>
          )}
          <button
            type='button'
            role='menuitem'
            className='cx-right-dock-context-item'
            data-tab-menu-action='toggle-pin'
            onMouseEnter={() => setBatchSubmenuOpen(false)}
            onClick={() => {
              controller.togglePinPane(menuPane.paneId)
              closeContextMenu()
            }}
          >
            <span className='cx-right-dock-context-icon-wrap' aria-hidden='true'>
              <RightDockPinIcon pinned={menuPane.scope === 'global'} className='cx-right-dock-context-icon' />
            </span>
            <span className='cx-right-dock-context-label'>
              {menuPane.scope === 'global' ? t('right.dock.menu.unpin') : t('right.dock.menu.pin')}
            </span>
          </button>
          <button
            type='button'
            role='menuitem'
            className='cx-right-dock-context-item'
            data-tab-menu-action='rename'
            onMouseEnter={() => setBatchSubmenuOpen(false)}
            onClick={() => startRename(menuPane)}
          >
            <span className='cx-right-dock-context-icon-wrap' aria-hidden='true'>
              <RightDockRenameIcon />
            </span>
            <span className='cx-right-dock-context-label'>{t('right.dock.menu.rename')}</span>
          </button>
          <div className='cx-right-dock-context-divider' role='separator' />
          {menuSupportsDetachHide && (
            <button
              type='button'
              role='menuitem'
              className='cx-right-dock-context-item'
              data-tab-menu-action='hide'
              onMouseEnter={() => setBatchSubmenuOpen(false)}
              onClick={() => {
                controller.closePane(menuPane.paneId, 'hide')
                closeContextMenu()
              }}
            >
              <span className='cx-right-dock-context-icon-wrap' aria-hidden='true'>
                <RightDockHideIcon className='cx-right-dock-context-icon' />
              </span>
              <span className='cx-right-dock-context-label'>{t('right.dock.menu.hide')}</span>
            </button>
          )}
          <button
            type='button'
            role='menuitem'
            className='cx-right-dock-context-item'
            data-tab-menu-action='close'
            onMouseEnter={() => setBatchSubmenuOpen(false)}
            onClick={() => {
              controller.closePane(menuPane.paneId, 'close')
              closeContextMenu()
            }}
          >
            <span className='cx-right-dock-context-icon-wrap' aria-hidden='true'>
              <RightDockCloseIcon className='cx-right-dock-context-icon' />
            </span>
            <span className='cx-right-dock-context-label'>
              {menuSupportsDetachHide ? t('right.dock.menu.close.real') : t('right.dock.menu.close')}
            </span>
          </button>
          <div
            className='cx-right-dock-context-submenu-wrap'
            onMouseEnter={() => setBatchSubmenuOpen(true)}
            onMouseLeave={() => setBatchSubmenuOpen(false)}
          >
            <button
              type='button'
              role='menuitem'
              aria-haspopup='menu'
              aria-expanded={batchSubmenuOpen}
              className='cx-right-dock-context-item'
              data-tab-menu-action='close-batch'
              data-submenu-open={batchSubmenuOpen ? 'true' : undefined}
              onClick={() => setBatchSubmenuOpen(open => !open)}
              onKeyDown={event => {
                if (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setBatchSubmenuOpen(true)
                } else if (event.key === 'ArrowLeft') {
                  event.preventDefault()
                  setBatchSubmenuOpen(false)
                }
              }}
            >
              <span className='cx-right-dock-context-icon-wrap' aria-hidden='true'>
                <RightDockBatchCloseIcon />
              </span>
              <span className='cx-right-dock-context-label'>{t('right.dock.menu.close.batch')}</span>
              <RightDockChevronIcon direction='right' className='cx-right-dock-context-chevron' />
            </button>
            {batchSubmenuOpen && (
              <div
                className='cx-right-dock-tab-submenu'
                role='menu'
                data-right-dock-tab-submenu='true'
                data-side={submenuSide}
                aria-label={t('right.dock.menu.close.batch')}
              >
                <button
                  type='button'
                  role='menuitem'
                  className='cx-right-dock-context-item'
                  data-tab-menu-action='close-others'
                  disabled={controller.visiblePanes.length <= 1}
                  onClick={() => {
                    controller.closeOtherPanes(menuPane.paneId)
                    closeContextMenu()
                  }}
                >
                  <span className='cx-right-dock-context-icon-wrap' aria-hidden='true'>
                    <RightDockCloseOthersIcon />
                  </span>
                  <span className='cx-right-dock-context-label'>{t('right.dock.menu.close.others')}</span>
                </button>
                <button
                  type='button'
                  role='menuitem'
                  className='cx-right-dock-context-item'
                  data-tab-menu-action='close-right'
                  disabled={menuPaneIndex < 0 || menuPaneIndex >= controller.visiblePanes.length - 1}
                  onClick={() => {
                    controller.closePanesToRight(menuPane.paneId)
                    closeContextMenu()
                  }}
                >
                  <span className='cx-right-dock-context-icon-wrap' aria-hidden='true'>
                    <RightDockCloseRightIcon />
                  </span>
                  <span className='cx-right-dock-context-label'>{t('right.dock.menu.close.right')}</span>
                </button>
                <button
                  type='button'
                  role='menuitem'
                  className='cx-right-dock-context-item'
                  data-tab-menu-action='close-all'
                  onClick={() => {
                    controller.closeAllVisiblePanes()
                    closeContextMenu()
                  }}
                >
                  <span className='cx-right-dock-context-icon-wrap' aria-hidden='true'>
                    <RightDockCloseAllIcon />
                  </span>
                  <span className='cx-right-dock-context-label'>{t('right.dock.menu.close.all')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
