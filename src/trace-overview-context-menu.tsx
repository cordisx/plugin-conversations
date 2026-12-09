import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'cordisx/react'
import type { Copy } from './locales.js'
import { CopyIcon } from './message-action-icons.js'
import { clampContextMenuPosition } from './message-ui-geometry.js'
import type { OverviewTurnSummary } from './trace-overview-model.js'
import type { ProjectedIdleGap } from './trace-waterfall-gaps.js'

export type TraceOverviewContextMenuProps = {
  readonly open: boolean
  readonly anchor: { readonly x: number; readonly y: number } | undefined
  readonly t: Copy
  readonly isBrushed: boolean
  readonly hasGaps: boolean
  readonly hasCollapsedGaps: boolean
  readonly targetGap?: ProjectedIdleGap
  readonly targetTurn?: OverviewTurnSummary
  readonly hasTurns: boolean
  readonly rangeLabel: string
  readonly anchorTimeLabel?: string
  readonly returnFocusEl?: HTMLElement | null
  readonly onClose: () => void
  readonly onResetZoom: () => void
  readonly onToggleAllGaps: () => void
  readonly onToggleTargetGap?: (gapId: string) => void
  readonly onZoomInHere: () => void
  readonly onZoomOut: () => void
  readonly onLocateTurnHere: () => void
  readonly onFocusSlowestTurn: () => void
  readonly onFocusLatestTurn: () => void
  readonly onCopyActiveRange: () => void
  readonly onExportActiveRangeJson: () => void
}

type MenuItemSpec = {
  readonly id: string
  readonly label: string
  readonly hint?: string
  readonly icon: ReactNode
  readonly disabled?: boolean
  readonly dividerBefore?: boolean
  readonly onSelect: () => void
}

function ResetZoomIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.25 6.25A5.25 5.25 0 1 1 4.2 11.4M3.25 3.25V6.25H6.25'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function GapsToggleIcon({ collapsed }: { readonly collapsed: boolean }) {
  return collapsed
    ? (
      <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M6 4.5L2.75 8L6 11.5M10 4.5L13.25 8L10 11.5'
          stroke='currentColor'
          strokeWidth='1.4'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
    : (
      <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M2.75 4.5L6 8L2.75 11.5M13.25 4.5L10 8L13.25 11.5'
          stroke='currentColor'
          strokeWidth='1.4'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
}

function ZoomInIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='7.25' cy='7.25' r='4.5' stroke='currentColor' strokeWidth='1.4' />
      <path
        d='M7.25 5.25V9.25M5.25 7.25H9.25M10.75 10.75L13.75 13.75'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
      />
    </svg>
  )
}

function ZoomOutIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='7.25' cy='7.25' r='4.5' stroke='currentColor' strokeWidth='1.4' />
      <path
        d='M5.25 7.25H9.25M10.75 10.75L13.75 13.75'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
      />
    </svg>
  )
}

function LocateTurnIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='4.25' stroke='currentColor' strokeWidth='1.4' />
      <path
        d='M8 1.75V3.5M8 12.5V14.25M1.75 8H3.5M12.5 8H14.25'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
      />
    </svg>
  )
}

function SlowestTurnIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8.75' r='5' stroke='currentColor' strokeWidth='1.4' />
      <path
        d='M6.25 2.25H9.75M8 6.25V8.75L10 10'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function LatestTurnIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.25 4.25L7.5 8L3.25 11.75M8.25 4.25L12.5 8L8.25 11.75'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function ExportJsonIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.75V10.25M5.25 7.75L8 10.5L10.75 7.75M3 12.75H13'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function TraceOverviewContextMenu({
  open,
  anchor,
  t,
  isBrushed,
  hasGaps,
  hasCollapsedGaps,
  targetGap,
  targetTurn,
  hasTurns,
  rangeLabel,
  anchorTimeLabel,
  returnFocusEl,
  onClose,
  onResetZoom,
  onToggleAllGaps,
  onToggleTargetGap,
  onZoomInHere,
  onZoomOut,
  onLocateTurnHere,
  onFocusSlowestTurn,
  onFocusLatestTurn,
  onCopyActiveRange,
  onExportActiveRangeJson,
}: TraceOverviewContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ readonly left: number; readonly top: number } | null>(null)
  const latestOnClose = useRef(onClose)
  latestOnClose.current = onClose

  const closeAndRestoreFocus = (restoreFocus: boolean) => {
    latestOnClose.current()
    if (restoreFocus) {
      queueMicrotask(() => {
        if (returnFocusEl?.isConnected) returnFocusEl.focus({ preventScroll: true })
      })
    }
  }

  const items: MenuItemSpec[] = [
    {
      id: 'reset-zoom',
      label: t('trace.menu.reset.range'),
      icon: <ResetZoomIcon />,
      disabled: !isBrushed,
      onSelect: onResetZoom,
    },
    ...(targetGap && onToggleTargetGap
      ? [{
        id: 'toggle-target-gap',
        label: targetGap.collapsed
          ? t('trace.menu.expand.this.gap')
          : t('trace.menu.collapse.this.gap'),
        hint: targetGap.durationLabel,
        icon: <GapsToggleIcon collapsed={targetGap.collapsed} />,
        onSelect: () => onToggleTargetGap(targetGap.id),
      }]
      : []),
    {
      id: 'toggle-all-gaps',
      label: hasCollapsedGaps
        ? t('trace.menu.expand.all.gaps')
        : t('trace.menu.collapse.all.gaps'),
      icon: <GapsToggleIcon collapsed={hasCollapsedGaps} />,
      disabled: !hasGaps,
      onSelect: onToggleAllGaps,
    },
    {
      id: 'zoom-in',
      label: t('trace.menu.zoom.in'),
      icon: <ZoomInIcon />,
      disabled: !hasTurns,
      dividerBefore: true,
      onSelect: onZoomInHere,
    },
    {
      id: 'zoom-out',
      label: t('trace.menu.zoom.out'),
      icon: <ZoomOutIcon />,
      disabled: !isBrushed,
      onSelect: onZoomOut,
    },
    {
      id: 'locate-turn',
      label: t('trace.menu.locate.turn'),
      ...(targetTurn ? { hint: `#${targetTurn.turnNumber}` } : {}),
      icon: <LocateTurnIcon />,
      disabled: !targetTurn,
      dividerBefore: true,
      onSelect: onLocateTurnHere,
    },
    {
      id: 'focus-slowest',
      label: t('trace.menu.focus.slowest'),
      icon: <SlowestTurnIcon />,
      disabled: !hasTurns,
      onSelect: onFocusSlowestTurn,
    },
    {
      id: 'focus-latest',
      label: t('trace.menu.focus.latest'),
      icon: <LatestTurnIcon />,
      disabled: !hasTurns,
      onSelect: onFocusLatestTurn,
    },
    {
      id: 'copy-range',
      label: t('trace.menu.copy.range'),
      icon: <CopyIcon className='cx-wf-menu-svg' />,
      disabled: !hasTurns,
      dividerBefore: true,
      onSelect: onCopyActiveRange,
    },
    {
      id: 'export-range-json',
      label: t('trace.menu.export.range'),
      icon: <ExportJsonIcon />,
      disabled: !hasTurns,
      onSelect: onExportActiveRangeJson,
    },
  ]

  useLayoutEffect(() => {
    if (!open || !anchor || !menuRef.current) {
      setPosition(null)
      return
    }
    const rect = menuRef.current.getBoundingClientRect()
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight
    setPosition(
      clampContextMenuPosition({
        x: anchor.x,
        y: anchor.y,
        width: rect.width || 236,
        height: rect.height || 310,
        viewportWidth,
        viewportHeight,
      }),
    )
  }, [open, anchor?.x, anchor?.y, items.length])

  useEffect(() => {
    if (!open) return
    let active = true
    queueMicrotask(() => {
      if (!active || !menuRef.current) return
      const first = menuRef.current.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
      ;(first ?? menuRef.current).focus({ preventScroll: true })
    })
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      latestOnClose.current()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeAndRestoreFocus(true)
      }
    }
    const onDismissViewport = () => latestOnClose.current()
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
  }, [open])

  if (!open || !anchor) return null

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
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
      aria-label={t('trace.menu.label')}
      className='cx-wf-context-menu'
      data-wf-context-menu='true'
      data-positioned={position !== null ? 'true' : undefined}
      style={{
        left: `${position?.left ?? anchor.x}px`,
        top: `${position?.top ?? anchor.y}px`,
      }}
      onKeyDown={handleKeyDown}
      onContextMenu={event => event.preventDefault()}
    >
      <div className='cx-wf-context-menu-meta' role='presentation'>
        <span className='cx-wf-context-menu-range'>{rangeLabel}</span>
        {anchorTimeLabel && <span className='cx-wf-context-menu-anchor'>{anchorTimeLabel}</span>}
      </div>
      {items.map((item, idx) => (
        <div key={item.id} className='cx-wf-context-menu-entry'>
          {item.dividerBefore && idx > 0 && <div className='cx-wf-context-menu-divider' role='separator' />}
          <button
            type='button'
            role='menuitem'
            className='cx-wf-context-menu-item'
            data-wf-menu-action={item.id}
            disabled={item.disabled}
            onClick={() => {
              closeAndRestoreFocus(false)
              item.onSelect()
            }}
          >
            <span className='cx-wf-context-menu-icon' aria-hidden='true'>{item.icon}</span>
            <span className='cx-wf-context-menu-label'>{item.label}</span>
            {item.hint && <span className='cx-wf-context-menu-hint'>{item.hint}</span>}
          </button>
        </div>
      ))}
    </div>
  )
}
