import {
  Component,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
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
  RightDockCloseIcon,
  RightDockCollapseIcon,
  RightDockPinIcon,
  RightDockPlusIcon,
} from './conversation-pane-runtime-context.js'
import { RIGHT_DOCK_DEFAULT_WIDTH_PX } from './conversation-pane-state.js'
import { HostLoadingState } from './host-loading-state.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import { emitPaneObservabilityEvent } from './pane-observability-telemetry.js'
import type { RightPaneDockController } from './use-right-pane-dock.js'
import './conversation-pane-dock.css'

const GROUP_ORDER: readonly ConversationPaneGroup[] = ['builtin', 'browser', 'workspace', 'device', 'extension']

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
}

export function ConversationPaneDock({
  t,
  controller,
  activeConversationId,
  narrow,
  splitContainerRef,
  onSubmitReviewComment,
}: ConversationPaneDockProps) {
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [resizing, setResizing] = useState(false)
  const dragOriginRef = useRef<{ readonly startX: number; readonly startWidth: number } | null>(null)
  const locale = resolveLocaleFromCopy(t)

  const groupedProviders = useMemo(() => groupProviders(controller.providers), [controller.providers])

  if (!controller.open) return null

  const handleOpenProvider = (type: string) => {
    setAddMenuOpen(false)
    controller.openProvider(type)
  }

  const handlePointerDownResizer: DivPointerDownHandler = event => {
    if (narrow || event.button !== 0) return
    event.preventDefault()
    const targetEl = event.currentTarget
    try {
      targetEl.setPointerCapture(event.pointerId)
    } catch { /* Pointer capture may be unavailable in synthetic tests. */ }
    dragOriginRef.current = { startX: event.clientX, startWidth: controller.widthPx }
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
      controller.setWidth(controller.widthPx + step, containerWidth)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      controller.setWidth(controller.widthPx - step, containerWidth)
    } else if (event.key === 'Home') {
      event.preventDefault()
      controller.setWidth(RIGHT_DOCK_DEFAULT_WIDTH_PX, containerWidth)
    }
  }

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
            {items.map(provider => (
              <button
                key={provider.type}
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
                    <span className='cx-right-dock-provider-option-title'>{provider.title}</span>
                    {provider.supportsReviewComments && (
                      <span className='cx-right-dock-provider-cap'>{t('right.dock.cap.review')}</span>
                    )}
                    {provider.supportsRemoteNode && (
                      <span className='cx-right-dock-provider-cap'>{t('right.dock.cap.remote')}</span>
                    )}
                  </span>
                  {provider.description && (
                    <span className='cx-right-dock-provider-option-desc'>{provider.description}</span>
                  )}
                </span>
              </button>
            ))}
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

  const dockStyle: CSSProperties | undefined = narrow
    ? undefined
    : ({ '--cx-right-dock-width': `${controller.widthPx}px` } as CSSProperties)

  return (
    <>
      {!narrow && (
        <div
          className='cx-right-dock-resizer'
          role='separator'
          aria-orientation='vertical'
          aria-label={t('right.dock.resizer.label')}
          aria-valuenow={controller.widthPx}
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
        data-narrow={narrow ? 'true' : undefined}
        data-resizing={resizing ? 'true' : undefined}
        style={dockStyle}
      >
        <div className='cx-right-dock-bar'>
          <div className='cx-right-dock-tabs' role='tablist' aria-label={t('right.dock.tabs.label')}>
            {controller.visiblePanes.length === 0
              ? <span className='cx-right-dock-bar-placeholder'>{t('right.dock.title')}</span>
              : controller.visiblePanes.map(pane => {
                const isActive = pane.paneId === controller.activePaneId
                const provider = controller.providerByType.get(pane.type)
                const isGlobal = pane.scope === 'global'
                return (
                  <div
                    key={pane.paneId}
                    className='cx-right-dock-tab'
                    role='tab'
                    aria-selected={isActive}
                    data-active={isActive ? 'true' : undefined}
                    data-scope={pane.scope}
                    data-pane-id={pane.paneId}
                    data-pane-type={pane.type}
                    data-provider-status={provider ? 'ready' : controller.awaitingProviders ? 'loading' : 'missing'}
                  >
                    <button
                      type='button'
                      className='cx-right-dock-tab-main'
                      title={pane.title}
                      onClick={() => controller.selectPane(pane.paneId)}
                    >
                      <PaneProviderIcon
                        icon={provider?.icon}
                        paneType={pane.type}
                        className='cx-right-dock-tab-icon'
                      />
                      <span className='cx-right-dock-tab-title'>{pane.title}</span>
                    </button>
                    <button
                      type='button'
                      className='cx-right-dock-tab-pin'
                      data-pinned={isGlobal ? 'true' : undefined}
                      aria-label={isGlobal ? t('right.dock.tab.unpin') : t('right.dock.tab.pin')}
                      title={isGlobal ? t('right.dock.tab.unpin') : t('right.dock.tab.pin')}
                      aria-pressed={isGlobal}
                      onClick={() => controller.togglePinPane(pane.paneId)}
                    >
                      <RightDockPinIcon pinned={isGlobal} />
                    </button>
                    <button
                      type='button'
                      className='cx-right-dock-tab-close'
                      aria-label={t('right.dock.tab.close')}
                      title={t('right.dock.tab.close')}
                      onClick={() => controller.closePane(pane.paneId)}
                    >
                      <RightDockCloseIcon />
                    </button>
                  </div>
                )
              })}
          </div>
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
            <Button
              variant='ghost'
              presentation='icon'
              className='cx-right-dock-icon-btn'
              data-right-dock-action='collapse'
              aria-label={t('right.dock.toggle.close')}
              title={t('right.dock.toggle.close')}
              onClick={() => controller.setOpen(false)}
            >
              <RightDockCollapseIcon className='cx-btn-icon' />
            </Button>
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
                    {controller.providers.map(provider => (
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
            : controller.visiblePanes.map(pane => renderPaneContent(pane, pane.paneId === controller.activePaneId))}
        </div>
      </aside>
    </>
  )
}
