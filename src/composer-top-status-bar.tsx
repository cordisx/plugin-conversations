import type { CordisXSessionProjection } from 'cordisx/contracts'
import { type MouseEvent as ReactMouseEvent, useEffect, useRef } from 'cordisx/react'
import type { ConversationsComposerStatusBarService } from './composer-status-bar.js'
import {
  ComposerStatusDock,
  type ComposerStatusDockContextValue,
  StatusBarItemErrorBoundary,
  useComposerStatusDock,
} from './composer-status-dock.js'
import type { ComposerStatusMetrics } from './composer-status-metrics.js'
import type { Copy } from './locales.js'
import type { Ref } from './session.js'
import './composer-top-status-bar.css'

export { StatusBarItemErrorBoundary }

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

function ComposerTopStatusBarInner({ dock }: { readonly dock: ComposerStatusDockContextValue }) {
  const {
    t,
    layout,
    entriesById,
    reconciled,
    draggingId,
    getRenderableZoneIds,
    setTopCollapsed,
    openContextMenu,
    clearDropIndicator,
    renderZone,
  } = dock

  const collapsibleInnerRef = useRef<HTMLDivElement>(null)
  const topCollapsed = Boolean(layout.topCollapsed)

  useEffect(() => {
    const el = collapsibleInnerRef.current as (HTMLDivElement & { inert: boolean }) | null
    if (el) el.inert = topCollapsed
  }, [topCollapsed])

  const allHidden = reconciled.visibleTopLeftIds.length === 0
    && reconciled.visibleTopRightIds.length === 0
    && (reconciled.topLeftIds.length > 0 || reconciled.topRightIds.length > 0)

  const renderableTopLeft = getRenderableZoneIds('top-left')
  const renderableTopRight = getRenderableZoneIds('top-right')
  const hasAnyRenderableTop = renderableTopLeft.length > 0 || renderableTopRight.length > 0

  if (entriesById.size === 0) return null
  if (!allHidden && !hasAnyRenderableTop && !draggingId) return null

  const handleBarContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      returnFocusEl: event.currentTarget,
    })
  }

  return (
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
            data-all-hidden={allHidden && !draggingId ? 'true' : undefined}
            onDragLeave={event => {
              if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
              clearDropIndicator()
            }}
          >
            {allHidden && !draggingId
              ? (
                <button
                  type='button'
                  className='cx-top-status-restore-btn'
                  data-status-restore-trigger='true'
                  onClick={event => {
                    const rect = event.currentTarget.getBoundingClientRect()
                    openContextMenu({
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
                  {renderZone('top-left')}
                  {renderZone('top-right')}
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
        onClick={() => setTopCollapsed(true)}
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
          onClick={() => setTopCollapsed(false)}
        >
          <span className='cx-composer-handle-line' aria-hidden='true' />
        </button>
      </div>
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

function ComposerTopStatusBarFromDock() {
  const dock = useComposerStatusDock()
  if (!dock) return null
  return <ComposerTopStatusBarInner dock={dock} />
}

export function ComposerTopStatusBar({
  t,
  session,
  chat,
  registry,
  metricsOverride,
}: ComposerTopStatusBarProps) {
  const existingDock = useComposerStatusDock()
  if (existingDock) {
    return <ComposerTopStatusBarInner dock={existingDock} />
  }
  return (
    <ComposerStatusDock
      t={t}
      session={session}
      chat={chat}
      registry={registry}
      metricsOverride={metricsOverride}
    >
      <ComposerTopStatusBarFromDock />
    </ComposerStatusDock>
  )
}
