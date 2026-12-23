import {
  Component,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'

type DivPointerDownHandler = NonNullable<ComponentProps<'div'>['onPointerDown']>
import type { CordisXSessionSummary } from 'cordisx/contracts'
import { Button } from 'cordisx/ui'
import type {
  ConversationPaneInstance,
  ConversationPaneLaunchTarget,
  ConversationPaneRenderContext,
  ConversationPaneReviewComment,
  ConversationPaneReviewCommentsController,
} from './conversation-pane-contract.js'
import { shouldUseRightDockPaneCover } from './conversations-workbench-model.js'
import { RightDockExitFullscreenIcon, RightDockFullscreenIcon, RightDockPlusIcon } from './conversation-pane-icons.js'
import {
  ConversationPaneNewPage,
  isSafeInternalNavigatePath,
  navigateToManagerPath,
} from './conversation-pane-new-page.js'
import { RightDockToggleIcon, useConversationDockRuntime } from './conversation-pane-runtime-context.js'
import {
  clampRightDockWidth,
  RIGHT_DOCK_DEFAULT_WIDTH_PX,
  RIGHT_DOCK_MIN_CHAT_WIDTH_PX,
  RIGHT_DOCK_MIN_WIDTH_PX,
  RIGHT_DOCK_MOBILE_BREAKPOINT_PX,
  RIGHT_DOCK_NARROW_BREAKPOINT_PX,
} from './conversation-pane-state.js'
import { ConversationPaneTabBar } from './conversation-pane-tab-bar.js'
import { HostLoadingState } from './host-loading-state.js'
import type { Copy } from './locales.js'
import { emitPaneObservabilityEvent } from './pane-observability-telemetry.js'
import { key } from './session.js'
import { buildSideConversationInheritedContext, readSideParamSessionRef } from './side-conversation-context.js'
import type { RightPaneDockController } from './use-right-pane-dock.js'
import './conversation-pane-dock.css'

const SIDE_CONVERSATION_TYPE = 'side-conversation'
const BROWSER_CDP_TYPE = 'browser-cdp'

type PaneErrorBoundaryProps = {
  readonly paneId: string
  readonly paneType: string
  readonly t: Copy
  readonly children: ReactNode
}

type PaneErrorBoundaryState = {
  readonly hasError: boolean
  readonly resetKey: number
}

export class ConversationPaneErrorBoundary extends Component<PaneErrorBoundaryProps, PaneErrorBoundaryState> {
  override state: PaneErrorBoundaryState = { hasError: false, resetKey: 0 }

  static getDerivedStateFromError(): Partial<PaneErrorBoundaryState> {
    return { hasError: true }
  }

  override componentDidUpdate(prevProps: PaneErrorBoundaryProps) {
    if (prevProps.paneId !== this.props.paneId || prevProps.paneType !== this.props.paneType) {
      if (this.state.hasError) this.setState({ hasError: false })
    }
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className='cx-right-dock-fallback' role='alert'>
          <p className='cx-right-dock-fallback-text'>{this.props.t('right.dock.provider.error')}</p>
          <Button
            variant='secondary'
            onClick={() => this.setState(prev => ({ hasError: false, resetKey: prev.resetKey + 1 }))}
          >
            {this.props.t('right.dock.provider.retry')}
          </Button>
        </div>
      )
    }
    return <div className='cx-right-dock-pane-surface' key={this.state.resetKey}>{this.props.children}</div>
  }
}

function resolveLocaleFromCopy(t: Copy): 'zh-CN' | 'en' {
  return t('message.quote') === '引用' ? 'zh-CN' : 'en'
}

export type ConversationPaneDockProps = {
  readonly t: Copy
  readonly controller: RightPaneDockController
  readonly activeConversationId: string | null
  readonly narrow: boolean
  readonly splitContainerRef: RefObject<HTMLDivElement | null>
  readonly onSubmitReviewComment: (
    payload: ConversationPaneReviewComment,
    meta?: { readonly paneId?: string },
  ) => Promise<void>
  readonly reviewComments?: ConversationPaneReviewCommentsController
  readonly fullscreen?: boolean
  readonly fullscreenMainActive?: boolean
  readonly mainTabTitle?: string
  readonly onToggleFullscreen?: () => void
  readonly onSelectMainTab?: () => void
  readonly onExitFullscreenMain?: () => void
  readonly onSelectRightPane?: (paneId: string) => void
  readonly showSidebarToggle?: boolean
  readonly sidebarCollapsed?: boolean
  readonly onToggleSidebar?: () => void
  readonly linkedChannelTasks?: readonly CordisXSessionSummary[]
  readonly onOpenLinkedTask?: (session: CordisXSessionSummary) => void
}

export function ConversationPaneDock({
  t,
  controller,
  activeConversationId,
  narrow,
  splitContainerRef,
  onSubmitReviewComment,
  reviewComments,
  fullscreen = false,
  fullscreenMainActive = false,
  mainTabTitle,
  onToggleFullscreen,
  onSelectMainTab,
  onExitFullscreenMain,
  onSelectRightPane,
  showSidebarToggle = false,
  sidebarCollapsed = false,
  onToggleSidebar,
  linkedChannelTasks,
  onOpenLinkedTask,
}: ConversationPaneDockProps) {
  const runtime = useConversationDockRuntime()
  const [launcherRequested, setLauncherRequested] = useState(false)
  const [resizing, setResizing] = useState(false)
  const [hasOpenedOnce, setHasOpenedOnce] = useState(() => controller.open)
  const [containerWidthPx, setContainerWidthPx] = useState<number | undefined>(undefined)
  const [viewportWidthPx, setViewportWidthPx] = useState<number | undefined>(() =>
    typeof window !== 'undefined' ? window.innerWidth : undefined
  )
  const [mobileMediaMatch, setMobileMediaMatch] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    if (typeof window.matchMedia === 'function') {
      try {
        return window.matchMedia(`(max-width: ${RIGHT_DOCK_MOBILE_BREAKPOINT_PX}px)`).matches
      } catch { /* Fallback to innerWidth check. */ }
    }
    return window.innerWidth <= RIGHT_DOCK_MOBILE_BREAKPOINT_PX
  })
  const dockRef = useRef<HTMLElement>(null)
  const dragOriginRef = useRef<{ readonly startX: number; readonly startWidth: number } | null>(null)
  const prevFocusRequestSeqRef = useRef(controller.focusRequestSeq ?? 0)
  const locale = resolveLocaleFromCopy(t)

  useEffect(() => {
    const nextSeq = controller.focusRequestSeq ?? 0
    if (nextSeq > prevFocusRequestSeqRef.current) {
      setLauncherRequested(false)
    }
    prevFocusRequestSeqRef.current = nextSeq
  }, [controller.focusRequestSeq])

  useEffect(() => {
    if (controller.open && !hasOpenedOnce) setHasOpenedOnce(true)
    if (!controller.open) setLauncherRequested(false)
  }, [controller.open, hasOpenedOnce])

  useEffect(() => {
    if (fullscreenMainActive) setLauncherRequested(false)
  }, [fullscreenMainActive])

  useEffect(() => {
    setLauncherRequested(false)
  }, [activeConversationId])

  useEffect(() => {
    const el = dockRef.current as (HTMLElement & { inert: boolean }) | null
    if (el) el.inert = !controller.open
  }, [controller.open, hasOpenedOnce])

  useEffect(() => {
    const updateWidths = () => {
      if (typeof window !== 'undefined') setViewportWidthPx(window.innerWidth)
      const rectWidth = splitContainerRef.current?.getBoundingClientRect().width
      if (typeof rectWidth === 'number' && Number.isFinite(rectWidth) && rectWidth > 0) {
        setContainerWidthPx(Math.round(rectWidth))
      }
    }
    updateWidths()
    const el = splitContainerRef.current
    let observer: ResizeObserver | undefined
    if (el && typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(entries => {
        const entryWidth = entries[0]?.contentRect?.width
        if (typeof entryWidth === 'number' && Number.isFinite(entryWidth) && entryWidth > 0) {
          setContainerWidthPx(Math.round(entryWidth))
        }
        if (typeof window !== 'undefined') setViewportWidthPx(window.innerWidth)
      })
      observer.observe(el)
    }
    let mql: MediaQueryList | undefined
    const handleMediaChange = (event: MediaQueryListEvent) => {
      setMobileMediaMatch(event.matches)
      if (typeof window !== 'undefined') setViewportWidthPx(window.innerWidth)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', updateWidths)
      if (typeof window.matchMedia === 'function') {
        try {
          mql = window.matchMedia(`(max-width: ${RIGHT_DOCK_MOBILE_BREAKPOINT_PX}px)`)
          setMobileMediaMatch(mql.matches)
          mql.addEventListener?.('change', handleMediaChange)
        } catch { /* Ignore non-standard matchMedia stubs. */ }
      }
    }
    return () => {
      observer?.disconnect()
      mql?.removeEventListener?.('change', handleMediaChange)
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', updateWidths)
      }
    }
  }, [splitContainerRef, controller.open])

  const isMobileOverlay = narrow
    || mobileMediaMatch
    || (typeof viewportWidthPx === 'number' && viewportWidthPx <= RIGHT_DOCK_MOBILE_BREAKPOINT_PX)
  const effectiveFullscreen = Boolean(fullscreen) && !isMobileOverlay
  const isPaneCover = shouldUseRightDockPaneCover(
    containerWidthPx,
    RIGHT_DOCK_MIN_WIDTH_PX + RIGHT_DOCK_MIN_CHAT_WIDTH_PX,
    isMobileOverlay,
    effectiveFullscreen,
  )
  const effectiveSlideOver = !isMobileOverlay && !effectiveFullscreen && !isPaneCover && (
    typeof viewportWidthPx === 'number' && viewportWidthPx < RIGHT_DOCK_NARROW_BREAKPOINT_PX
  )

  const clampedWidthPx = useMemo(
    () => clampRightDockWidth(controller.widthPx, containerWidthPx),
    [controller.widthPx, containerWidthPx],
  )

  const openSideSessionKeys = useMemo(() => {
    const out = new Set<string>()
    for (const pane of controller.visiblePanes) {
      if (pane.type !== SIDE_CONVERSATION_TYPE) continue
      const ref = readSideParamSessionRef(pane.params)
      if (ref) out.add(key(ref))
    }
    return out
  }, [controller.visiblePanes])

  const isNewPageActive = controller.visiblePanes.length === 0 || launcherRequested

  // Close new-page, mobile overlay, slide-over panel, or exit fullscreen workspace on Escape key.
  useEffect(() => {
    if (!controller.open) return
    if (!launcherRequested && !isMobileOverlay && !effectiveSlideOver && !(effectiveFullscreen && onToggleFullscreen)) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return
      if (document.querySelector('[data-right-dock-tab-menu="true"]')) return
      if (launcherRequested && controller.visiblePanes.length > 0) {
        setLauncherRequested(false)
        return
      }
      if (effectiveSlideOver || isPaneCover || isMobileOverlay) {
        controller.setOpen(false)
        return
      }
      onToggleFullscreen?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    controller.open,
    controller.visiblePanes.length,
    launcherRequested,
    isMobileOverlay,
    effectiveSlideOver,
    controller.setOpen,
    effectiveFullscreen,
    onToggleFullscreen,
  ])

  if (!controller.open && !hasOpenedOnce) return null

  const openSideConversation = (mode: 'new-inherited' | 'browse') => {
    setLauncherRequested(false)
    onExitFullscreenMain?.()
    if (mode === 'browse') {
      controller.openProvider(SIDE_CONVERSATION_TYPE, {
        title: t('side.conv.title'),
        params: { mode: 'browse' },
      })
      return
    }
    const inherited = buildSideConversationInheritedContext({
      hostId: runtime?.hostId,
      activeConversationId,
      activeSessionRef: runtime?.activeSessionRef,
      activeSessionProjection: runtime?.activeSessionProjection,
      sessions: runtime?.sessions,
      org: runtime?.org,
      fallbackCwd: runtime?.activeDraftCwd,
      fallbackModel: runtime?.activeDraftModel,
    })
    controller.openProvider(SIDE_CONVERSATION_TYPE, {
      title: inherited
        ? `${t('side.conv.title')} · ${inherited.parentTitle.slice(0, 18)}`
        : t('side.conv.title'),
      params: inherited
        ? {
          mode: 'new-inherited',
          parentConversationId: inherited.parentConversationId,
          parentTitle: inherited.parentTitle,
          ...(inherited.parentUrl ? { parentUrl: inherited.parentUrl } : {}),
          ...(inherited.parentJsonCliCommand ? { parentJsonCliCommand: inherited.parentJsonCliCommand } : {}),
          ...(inherited.parentJsonApiPath ? { parentJsonApiPath: inherited.parentJsonApiPath } : {}),
          ...(inherited.parentControlPlaneDiscovery
            ? { parentControlPlaneDiscovery: inherited.parentControlPlaneDiscovery }
            : {}),
          ...(inherited.parentCwd ? { parentCwd: inherited.parentCwd } : {}),
          ...(inherited.parentModel ? { parentModel: inherited.parentModel } : {}),
          inheritedContextSummary: inherited.inheritedContextSummary,
          contextApplied: false,
        }
        : { mode: 'new' },
    })
  }

  const handleOpenProvider = (type: string) => {
    if (type === SIDE_CONVERSATION_TYPE) {
      openSideConversation('new-inherited')
      return
    }
    setLauncherRequested(false)
    onExitFullscreenMain?.()
    controller.openProvider(type)
  }

  const handleToggleNewPage = () => {
    if (effectiveFullscreen && fullscreenMainActive) {
      onExitFullscreenMain?.()
      setLauncherRequested(true)
      return
    }
    if (controller.visiblePanes.length === 0) return
    setLauncherRequested(prev => !prev)
  }

  const handleSelectTab = (paneId: string) => {
    setLauncherRequested(false)
    if (onSelectRightPane) onSelectRightPane(paneId)
    else controller.selectPane(paneId)
  }

  const handleSelectMainTabClick = () => {
    setLauncherRequested(false)
    onSelectMainTab?.()
  }

  const handlePointerDownResizer: DivPointerDownHandler = event => {
    if (effectiveSlideOver || event.button !== 0) return
    event.preventDefault()
    const targetEl = event.currentTarget
    try {
      targetEl.setPointerCapture(event.pointerId)
    } catch { /* Pointer capture may be unavailable in synthetic tests. */ }
    dragOriginRef.current = { startX: event.clientX, startWidth: clampedWidthPx }
    setResizing(true)

    const onPointerMove = (moveEvent: PointerEvent) => {
      const origin = dragOriginRef.current
      if (!origin) return
      const deltaX = origin.startX - moveEvent.clientX
      const containerWidth = splitContainerRef.current?.getBoundingClientRect().width
      controller.setWidth(origin.startWidth + deltaX, containerWidth)
    }
    const onPointerUp = () => {
      dragOriginRef.current = null
      setResizing(false)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
  }

  const handleResizerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const containerWidth = splitContainerRef.current?.getBoundingClientRect().width
    const step = event.shiftKey ? 64 : 24
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      controller.setWidth(clampedWidthPx + step, containerWidth)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      controller.setWidth(clampedWidthPx - step, containerWidth)
    } else if (event.key === 'Home') {
      event.preventDefault()
      controller.setWidth(RIGHT_DOCK_DEFAULT_WIDTH_PX, containerWidth)
    }
  }

  const handleOpenLaunchTarget = (target: ConversationPaneLaunchTarget) => {
    if (isSafeInternalNavigatePath(target.navigatePath)) {
      navigateToManagerPath(target.navigatePath)
      return
    }
    setLauncherRequested(false)
    onExitFullscreenMain?.()
    controller.openProvider(target.paneType, {
      title: target.paneTitle ?? target.title,
      ...(target.dedupeKey ? { dedupeKey: target.dedupeKey } : {}),
      ...(target.reuseExisting !== undefined ? { reuseExisting: target.reuseExisting } : {}),
      params: target.params,
    })
  }

  const handleOpenUrl = (url: string) => {
    setLauncherRequested(false)
    onExitFullscreenMain?.()
    controller.openProvider(BROWSER_CDP_TYPE, {
      title: url,
      params: { url },
    })
  }

  const handleOpenLinkedTaskCard = (session: CordisXSessionSummary) => {
    setLauncherRequested(false)
    onExitFullscreenMain?.()
    onOpenLinkedTask?.(session)
  }

  const renderNewPage = () => (
    <ConversationPaneNewPage
      t={t}
      locale={locale}
      active={controller.open && isNewPageActive}
      providers={controller.providers}
      linkedChannelTasks={linkedChannelTasks}
      openSideSessionKeys={openSideSessionKeys}
      org={runtime?.org}
      runtimeTargets={runtime?.runtimeTargets}
      onOpenProvider={handleOpenProvider}
      onOpenSideBrowse={() => openSideConversation('browse')}
      onOpenLaunchTarget={handleOpenLaunchTarget}
      onOpenLinkedTask={onOpenLinkedTask ? handleOpenLinkedTaskCard : undefined}
      onOpenUrl={handleOpenUrl}
    />
  )

  const renderPaneContent = (pane: ConversationPaneInstance, isActive: boolean) => {
    const provider = controller.providerByType.get(pane.type)
    if (!provider) {
      if (!isActive) return null
      const waiting = Boolean(controller.awaitingProviders)
      return (
        <div
          className='cx-right-dock-pane-host'
          key={pane.paneId}
          role='tabpanel'
          data-pane-id={pane.paneId}
          data-pane-type={pane.type}
          data-pane-active='true'
          data-pane-state={waiting ? 'loading' : 'missing'}
        >
          <div className='cx-right-dock-fallback'>
            {waiting
              ? <HostLoadingState variant='inline' label={t('right.dock.provider.waiting')} />
              : <p className='cx-right-dock-fallback-text'>{t('right.dock.provider.missing')}</p>}
            <Button
              variant='secondary'
              className='cx-right-dock-fallback-close'
              data-pane-missing-close='true'
              onClick={() => controller.closePane(pane.paneId)}
            >
              {t('right.dock.provider.close')}
            </Button>
          </div>
        </div>
      )
    }
    const keepAlive = provider.keepAlive !== false
    if (!keepAlive && !isActive) return null
    const renderCtx: ConversationPaneRenderContext = {
      pane,
      activeConversationId,
      locale,
      updatePane: patch => controller.updatePane(pane.paneId, patch),
      closePane: () => controller.closePane(pane.paneId),
      ...(reviewComments ? { reviewComments } : {}),
      submitReviewComment: async payload => {
        await onSubmitReviewComment(payload, { paneId: pane.paneId })
        emitPaneObservabilityEvent({
          conversationId: activeConversationId,
          paneId: pane.paneId,
          paneType: payload.paneType || pane.type,
          ...(payload.targetNodeId ?? pane.targetNodeId
            ? { targetNodeId: payload.targetNodeId ?? pane.targetNodeId }
            : {}),
          action: 'pane.review_comment',
          summary: `Submitted review comment (${payload.mode ?? 'draft'}) from ${payload.paneTitle || pane.title}`,
          ...(payload.sourceUrl ? { url: payload.sourceUrl } : {}),
          ...(payload.targetLabel ? { targetLabel: payload.targetLabel } : {}),
          ...(payload.selector ? { selector: payload.selector } : {}),
          ...(payload.bounds ? { bounds: payload.bounds } : {}),
          metadata: {
            mode: payload.mode ?? 'draft',
            hasScreenshot: Boolean(payload.screenshotDataUrl),
            paneTitle: payload.paneTitle || pane.title,
          },
        })
      },
    }
    return (
      <div
        key={pane.paneId}
        className='cx-right-dock-pane-host'
        role='tabpanel'
        data-pane-id={pane.paneId}
        data-pane-type={pane.type}
        data-pane-active={isActive ? 'true' : 'false'}
        data-pane-state='ready'
        hidden={!isActive}
      >
        <ConversationPaneErrorBoundary paneId={pane.paneId} paneType={pane.type} t={t}>
          {provider.render(renderCtx)}
        </ConversationPaneErrorBoundary>
      </div>
    )
  }

  const dockStyle: CSSProperties | undefined =
    isMobileOverlay || isPaneCover || effectiveSlideOver || effectiveFullscreen
      ? undefined
      : ({ '--cx-right-dock-width': `${clampedWidthPx}px` } as CSSProperties)

  return (
    <>
      {effectiveSlideOver && (
        <div
          className='cx-right-dock-backdrop'
          data-right-dock-backdrop='true'
          data-dock-open={controller.open ? 'true' : 'false'}
          aria-hidden='true'
          title={t('right.dock.backdrop.close')}
          onClick={() => controller.setOpen(false)}
        />
      )}
      {!isMobileOverlay && !isPaneCover && !effectiveSlideOver && !effectiveFullscreen && (
        <div
          className='cx-right-dock-resizer'
          role='separator'
          aria-orientation='vertical'
          aria-label={t('right.dock.resizer.label')}
          aria-valuenow={clampedWidthPx}
          tabIndex={controller.open ? 0 : -1}
          data-dock-open={controller.open ? 'true' : 'false'}
          data-resizing={resizing ? 'true' : undefined}
          title={t('right.dock.resizer.label')}
          onPointerDown={handlePointerDownResizer}
          onKeyDown={handleResizerKeyDown}
          onDoubleClick={() => {
            const containerWidth = splitContainerRef.current?.getBoundingClientRect().width
            controller.setWidth(RIGHT_DOCK_DEFAULT_WIDTH_PX, containerWidth)
          }}
        />
      )}
      <aside
        ref={dockRef}
        className='cx-right-dock'
        aria-label={t('right.dock.title')}
        aria-hidden={!controller.open ? true : undefined}
        data-dock-open={controller.open ? 'true' : 'false'}
        data-mobile-overlay={isMobileOverlay ? 'true' : undefined}
        data-pane-cover={isPaneCover ? 'true' : undefined}
        data-narrow={effectiveSlideOver ? 'true' : undefined}
        data-slide-over={effectiveSlideOver ? 'true' : undefined}
        data-fullscreen={controller.open && effectiveFullscreen ? 'true' : undefined}
        data-fullscreen-main={controller.open && effectiveFullscreen && fullscreenMainActive ? 'true' : undefined}
        data-resizing={resizing ? 'true' : undefined}
        style={dockStyle}
      >
        <div className='cx-right-dock-inner'>
          <div className='cx-right-dock-bar'>
            <ConversationPaneTabBar
              t={t}
              controller={controller}
              fullscreen={effectiveFullscreen}
              fullscreenMainActive={fullscreenMainActive}
              mainTabTitle={mainTabTitle}
              onSelectMainTab={handleSelectMainTabClick}
              onSelectRightPane={handleSelectTab}
              showSidebarToggle={showSidebarToggle}
              sidebarCollapsed={sidebarCollapsed}
              onToggleSidebar={onToggleSidebar}
              mobileOverlay={isMobileOverlay || isPaneCover}
              onMobileBack={() => controller.setOpen(false)}
              newPageActive={isNewPageActive}
            />
            <div className='cx-right-dock-controls'>
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-right-dock-icon-btn'
                data-right-dock-action='add'
                data-active={isNewPageActive ? 'true' : undefined}
                aria-label={t('right.dock.add')}
                title={t('right.dock.add')}
                aria-pressed={isNewPageActive}
                onClick={handleToggleNewPage}
              >
                <RightDockPlusIcon className='cx-btn-icon' />
              </Button>
              {!isMobileOverlay && !effectiveSlideOver && onToggleFullscreen && (
                <Button
                  variant='ghost'
                  presentation='icon'
                  className='cx-right-dock-icon-btn'
                  data-right-dock-action='fullscreen'
                  data-active={effectiveFullscreen ? 'true' : undefined}
                  aria-label={effectiveFullscreen ? t('right.dock.fullscreen.exit') : t('right.dock.fullscreen.enter')}
                  title={effectiveFullscreen ? t('right.dock.fullscreen.exit') : t('right.dock.fullscreen.enter')}
                  aria-pressed={effectiveFullscreen}
                  onClick={onToggleFullscreen}
                >
                  {effectiveFullscreen
                    ? <RightDockExitFullscreenIcon className='cx-btn-icon' />
                    : <RightDockFullscreenIcon className='cx-btn-icon' />}
                </Button>
              )}
              {!isMobileOverlay && (
                <Button
                  variant='ghost'
                  presentation='icon'
                  className='cx-right-dock-icon-btn'
                  data-right-dock-action='collapse'
                  aria-label={t('right.dock.toggle.close')}
                  title={t('right.dock.toggle.close')}
                  onClick={() => controller.setOpen(false)}
                >
                  <RightDockToggleIcon className='cx-btn-icon' />
                </Button>
              )}
            </div>
          </div>
          <div className='cx-right-dock-stage'>
            {isNewPageActive && renderNewPage()}
            {controller.visiblePanes.map(pane =>
              renderPaneContent(pane, controller.open && !isNewPageActive && pane.paneId === controller.activePaneId)
            )}
          </div>
        </div>
      </aside>
    </>
  )
}
