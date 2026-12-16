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
import { Button } from 'cordisx/ui'
import type {
  ConversationPaneGroup,
  ConversationPaneInstance,
  ConversationPaneProvider,
  ConversationPaneRenderContext,
  ConversationPaneReviewComment,
} from './conversation-pane-contract.js'
import {
  PaneProviderIcon,
  RightDockExitFullscreenIcon,
  RightDockFullscreenIcon,
  RightDockPlusIcon,
  RightDockToggleIcon,
  useConversationDockRuntime,
} from './conversation-pane-runtime-context.js'
import {
  clampRightDockWidth,
  RIGHT_DOCK_DEFAULT_WIDTH_PX,
  RIGHT_DOCK_MOBILE_BREAKPOINT_PX,
  RIGHT_DOCK_NARROW_BREAKPOINT_PX,
} from './conversation-pane-state.js'
import { ConversationPaneTabBar } from './conversation-pane-tab-bar.js'
import { HostLoadingState } from './host-loading-state.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import { emitPaneObservabilityEvent } from './pane-observability-telemetry.js'
import { buildSideConversationInheritedContext } from './side-conversation-context.js'
import type { RightPaneDockController } from './use-right-pane-dock.js'
import './conversation-pane-dock.css'

const GROUP_ORDER: readonly ConversationPaneGroup[] = ['builtin', 'browser', 'workspace', 'device', 'extension']
const SIDE_CONVERSATION_TYPE = 'side-conversation'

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

function groupProviders(
  providers: readonly ConversationPaneProvider[],
): readonly { readonly group: ConversationPaneGroup; readonly items: readonly ConversationPaneProvider[] }[] {
  const buckets = new Map<ConversationPaneGroup, ConversationPaneProvider[]>()
  for (const provider of providers) {
    const group = provider.group ?? 'extension'
    const list = buckets.get(group) ?? []
    list.push(provider)
    buckets.set(group, list)
  }
  const result: { readonly group: ConversationPaneGroup; readonly items: readonly ConversationPaneProvider[] }[] = []
  for (const group of GROUP_ORDER) {
    const items = buckets.get(group)
    if (items && items.length > 0) result.push({ group, items })
  }
  return result
}

function resolveGroupLabel(group: ConversationPaneGroup, t: Copy): string {
  return t(`right.dock.group.${group}`)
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
  readonly onSubmitReviewComment: (payload: ConversationPaneReviewComment) => Promise<void>
  readonly fullscreen?: boolean
  readonly fullscreenMainActive?: boolean
  readonly mainTabTitle?: string
  readonly onToggleFullscreen?: () => void
  readonly onSelectMainTab?: () => void
  readonly onSelectRightPane?: (paneId: string) => void
  readonly showSidebarToggle?: boolean
  readonly sidebarCollapsed?: boolean
  readonly onToggleSidebar?: () => void
}

export function ConversationPaneDock({
  t,
  controller,
  activeConversationId,
  narrow,
  splitContainerRef,
  onSubmitReviewComment,
  fullscreen = false,
  fullscreenMainActive = false,
  mainTabTitle,
  onToggleFullscreen,
  onSelectMainTab,
  onSelectRightPane,
  showSidebarToggle = false,
  sidebarCollapsed = false,
  onToggleSidebar,
}: ConversationPaneDockProps) {
  const runtime = useConversationDockRuntime()
  const [addMenuOpen, setAddMenuOpen] = useState(false)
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
  const dragOriginRef = useRef<{ readonly startX: number; readonly startWidth: number } | null>(null)
  const locale = resolveLocaleFromCopy(t)

  const groupedProviders = useMemo(() => groupProviders(controller.providers), [controller.providers])
  const hasSideProvider = controller.providerByType.has(SIDE_CONVERSATION_TYPE)
  const nonSideProviders = useMemo(
    () => controller.providers.filter(provider => provider.type !== SIDE_CONVERSATION_TYPE),
    [controller.providers],
  )

  useEffect(() => {
    if (controller.open && !hasOpenedOnce) setHasOpenedOnce(true)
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
  const effectiveSlideOver = !isMobileOverlay && !effectiveFullscreen && (
    (typeof viewportWidthPx === 'number' && viewportWidthPx < RIGHT_DOCK_NARROW_BREAKPOINT_PX)
    || (typeof containerWidthPx === 'number' && containerWidthPx > 0 && containerWidthPx < 700)
  )

  const clampedWidthPx = useMemo(
    () => clampRightDockWidth(controller.widthPx, containerWidthPx),
    [controller.widthPx, containerWidthPx],
  )

  // Close mobile overlay / slide-over panel or exit fullscreen workspace on Escape key.
  useEffect(() => {
    if (!controller.open) return
    if (!isMobileOverlay && !effectiveSlideOver && !(effectiveFullscreen && onToggleFullscreen)) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (effectiveSlideOver) {
        controller.setOpen(false)
        return
      }
      const target = event.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return
      if (document.querySelector('[data-right-dock-tab-menu="true"], [data-right-dock-provider-menu="true"]')) return
      if (isMobileOverlay) {
        controller.setOpen(false)
        return
      }
      onToggleFullscreen?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    controller.open,
    isMobileOverlay,
    effectiveSlideOver,
    controller.setOpen,
    effectiveFullscreen,
    onToggleFullscreen,
  ])

  if (!controller.open && (!hasOpenedOnce || controller.visiblePanes.length === 0)) return null

  const openSideConversation = (mode: 'new-inherited' | 'browse') => {
    setAddMenuOpen(false)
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
    setAddMenuOpen(false)
    controller.openProvider(type)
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

  const newSideTitle = activeConversationId
    ? t('right.dock.quick.new.side')
    : t('right.dock.quick.new.side.plain')

  const renderProviderMenu = () => (
    <div className='cx-right-dock-provider-menu' data-right-dock-provider-menu='true'>
      {groupedProviders.map(({ group, items }, idx) => (
        <div
          key={group}
          className='cx-right-dock-provider-group'
          data-first={idx === 0 ? 'true' : undefined}
        >
          <div className='cx-right-dock-provider-group-label'>{resolveGroupLabel(group, t)}</div>
          <div className='cx-right-dock-provider-list'>
            {items.map(provider => {
              const isSide = provider.type === SIDE_CONVERSATION_TYPE
              return (
                <div key={provider.type} className='cx-right-dock-provider-slot'>
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-right-dock-provider-option'
                    data-provider-type={provider.type}
                    onClick={() => handleOpenProvider(provider.type)}
                  >
                    <span className='cx-right-dock-provider-option-icon'>
                      <PaneProviderIcon icon={provider.icon} paneType={provider.type} />
                    </span>
                    <span className='cx-right-dock-provider-option-body'>
                      <span className='cx-right-dock-provider-option-head'>
                        <span className='cx-right-dock-provider-option-title'>
                          {isSide ? newSideTitle : provider.title}
                        </span>
                        {provider.supportsReviewComments && (
                          <span className='cx-right-dock-provider-cap'>{t('right.dock.cap.review')}</span>
                        )}
                        {provider.supportsRemoteNode && (
                          <span className='cx-right-dock-provider-cap'>{t('right.dock.cap.remote')}</span>
                        )}
                      </span>
                      <span className='cx-right-dock-provider-option-desc'>
                        {isSide ? t('right.dock.quick.new.side.desc') : provider.description}
                      </span>
                    </span>
                  </button>
                  {isSide && (
                    <button
                      type='button'
                      role='menuitem'
                      className='cx-right-dock-provider-option'
                      data-quick-launch='side-conversation-browse'
                      onClick={() => openSideConversation('browse')}
                    >
                      <span className='cx-right-dock-provider-option-icon'>
                        <PaneProviderIcon icon='chat' paneType='side-conversation-browse' />
                      </span>
                      <span className='cx-right-dock-provider-option-body'>
                        <span className='cx-right-dock-provider-option-head'>
                          <span className='cx-right-dock-provider-option-title'>
                            {t('right.dock.quick.open.existing')}
                          </span>
                        </span>
                        <span className='cx-right-dock-provider-option-desc'>
                          {t('right.dock.quick.open.existing.desc')}
                        </span>
                      </span>
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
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
      submitReviewComment: async payload => {
        await onSubmitReviewComment(payload)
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

  const dockStyle: CSSProperties | undefined = isMobileOverlay || effectiveSlideOver || effectiveFullscreen
    ? undefined
    : ({ '--cx-right-dock-width': `${clampedWidthPx}px` } as CSSProperties)

  return (
    <>
      {controller.open && effectiveSlideOver && (
        <div
          className='cx-right-dock-backdrop'
          data-right-dock-backdrop='true'
          aria-hidden='true'
          title={t('right.dock.backdrop.close')}
          onClick={() => controller.setOpen(false)}
        />
      )}
      {controller.open && !isMobileOverlay && !effectiveSlideOver && !effectiveFullscreen && (
        <div
          className='cx-right-dock-resizer'
          role='separator'
          aria-orientation='vertical'
          aria-label={t('right.dock.resizer.label')}
          aria-valuenow={clampedWidthPx}
          tabIndex={0}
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
        className='cx-right-dock'
        aria-label={t('right.dock.title')}
        hidden={!controller.open}
        data-dock-open={controller.open ? 'true' : 'false'}
        data-mobile-overlay={controller.open && isMobileOverlay ? 'true' : undefined}
        data-narrow={controller.open && effectiveSlideOver ? 'true' : undefined}
        data-slide-over={controller.open && effectiveSlideOver ? 'true' : undefined}
        data-fullscreen={controller.open && effectiveFullscreen ? 'true' : undefined}
        data-fullscreen-main={controller.open && effectiveFullscreen && fullscreenMainActive ? 'true' : undefined}
        data-resizing={resizing ? 'true' : undefined}
        style={dockStyle}
      >
        <div className='cx-right-dock-bar'>
          <ConversationPaneTabBar
            t={t}
            controller={controller}
            fullscreen={effectiveFullscreen}
            fullscreenMainActive={fullscreenMainActive}
            mainTabTitle={mainTabTitle}
            onSelectMainTab={onSelectMainTab}
            onSelectRightPane={onSelectRightPane}
            showSidebarToggle={showSidebarToggle}
            sidebarCollapsed={sidebarCollapsed}
            onToggleSidebar={onToggleSidebar}
            mobileOverlay={isMobileOverlay}
            onMobileBack={() => controller.setOpen(false)}
          />
          <div className='cx-right-dock-controls'>
            <ComposerPopover
              open={addMenuOpen}
              onOpenChange={setAddMenuOpen}
              placement='bottom'
              align='end'
              role='menu'
              aria-label={t('right.dock.add.menu')}
              className='cx-right-dock-popover'
              trigger={
                <Button
                  variant='ghost'
                  presentation='icon'
                  className='cx-right-dock-icon-btn'
                  data-right-dock-action='add'
                  aria-label={t('right.dock.add')}
                  title={t('right.dock.add')}
                  aria-expanded={addMenuOpen}
                  onClick={() => setAddMenuOpen(open => !open)}
                >
                  <RightDockPlusIcon className='cx-btn-icon' />
                </Button>
              }
              content={renderProviderMenu()}
            />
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
          {controller.visiblePanes.length === 0
            ? (
              <div className='cx-right-dock-empty'>
                <div className='cx-right-dock-empty-card'>
                  <h3 className='cx-right-dock-empty-title'>{t('right.dock.empty.title')}</h3>
                  <p className='cx-right-dock-empty-desc'>{t('right.dock.empty.desc')}</p>
                  <div className='cx-right-dock-launcher-list'>
                    {hasSideProvider && (
                      <>
                        <button
                          type='button'
                          className='cx-right-dock-launcher-item cx-right-dock-launcher-featured'
                          data-launcher-type={SIDE_CONVERSATION_TYPE}
                          onClick={() => openSideConversation('new-inherited')}
                        >
                          <span className='cx-right-dock-launcher-icon'>
                            <PaneProviderIcon icon='host:chat' paneType={SIDE_CONVERSATION_TYPE} />
                          </span>
                          <span className='cx-right-dock-launcher-text'>
                            <span className='cx-right-dock-launcher-title'>{newSideTitle}</span>
                            <span className='cx-right-dock-launcher-desc'>
                              {t('right.dock.quick.new.side.desc')}
                            </span>
                          </span>
                        </button>
                        <button
                          type='button'
                          className='cx-right-dock-launcher-item'
                          data-quick-launch='side-conversation-browse'
                          onClick={() => openSideConversation('browse')}
                        >
                          <span className='cx-right-dock-launcher-icon'>
                            <PaneProviderIcon icon='chat' paneType='side-conversation-browse' />
                          </span>
                          <span className='cx-right-dock-launcher-text'>
                            <span className='cx-right-dock-launcher-title'>
                              {t('right.dock.quick.open.existing')}
                            </span>
                            <span className='cx-right-dock-launcher-desc'>
                              {t('right.dock.quick.open.existing.desc')}
                            </span>
                          </span>
                        </button>
                      </>
                    )}
                    {nonSideProviders.map(provider => (
                      <button
                        key={provider.type}
                        type='button'
                        className='cx-right-dock-launcher-item'
                        data-launcher-type={provider.type}
                        onClick={() => handleOpenProvider(provider.type)}
                      >
                        <span className='cx-right-dock-launcher-icon'>
                          <PaneProviderIcon icon={provider.icon} paneType={provider.type} />
                        </span>
                        <span className='cx-right-dock-launcher-text'>
                          <span className='cx-right-dock-launcher-title'>{provider.title}</span>
                          {provider.description && (
                            <span className='cx-right-dock-launcher-desc'>{provider.description}</span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )
            : controller.visiblePanes.map(pane =>
              renderPaneContent(pane, controller.open && pane.paneId === controller.activePaneId)
            )}
        </div>
      </aside>
    </>
  )
}
