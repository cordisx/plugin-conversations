import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import { OverlayPortal } from './overlay-portal.js'
import { writeTextToClipboard } from './session-menu-actions.js'
import './composer-status-popover.css'

export const STATUS_POPOVER_OPEN_DELAY_MS = 180
export const STATUS_POPOVER_CLOSE_DELAY_MS = 120
const POPOVER_GAP_PX = 8
const VIEWPORT_MARGIN_PX = 8

export type StatusPopoverPlacementMode = 'auto' | 'left-only'

export type ActiveStatusPopover = {
  readonly itemId: string
  readonly anchorEl: HTMLElement
  readonly content: ReactNode
  readonly placementMode?: StatusPopoverPlacementMode
}

export type PopoverPosition = {
  readonly left: number
  readonly top: number
  readonly placement: 'top' | 'bottom' | 'left'
}

type RectLike = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>

type StatusPopoverPositionInput = {
  readonly anchorRect: RectLike
  readonly avoidRect?: RectLike | null
  readonly popoverWidth: number
  readonly popoverHeight: number
  readonly viewportWidth: number
  readonly viewportHeight: number
}

export function isAnchorPopoverOpen(anchorEl: HTMLElement | null | undefined): boolean {
  if (!anchorEl || typeof anchorEl.querySelector !== 'function') return false
  return Boolean(anchorEl.querySelector('[aria-expanded="true"], [data-expanded="true"]'))
}

function findOpenMenuRect(anchorEl: HTMLElement, itemId: string): RectLike | null {
  const inlineMenu = anchorEl.querySelector<HTMLElement>('.cx-composer-menu')
  const doc = anchorEl.ownerDocument
  const selector = itemId === 'workspace' ? '.cx-workspace-menu' : '.cx-composer-menu'
  const candidate = inlineMenu ?? doc?.querySelector<HTMLElement>(selector) ?? null
  if (!candidate) return null
  const rect = candidate.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 ? rect : null
}

export function computeStatusPopoverPosition(
  input: StatusPopoverPositionInput & { readonly placementMode?: 'auto' },
): PopoverPosition
export function computeStatusPopoverPosition(
  input: StatusPopoverPositionInput & { readonly placementMode: 'left-only' },
): PopoverPosition | null
export function computeStatusPopoverPosition(
  input: StatusPopoverPositionInput & { readonly placementMode?: StatusPopoverPlacementMode },
): PopoverPosition | null
export function computeStatusPopoverPosition(
  input: StatusPopoverPositionInput & { readonly placementMode?: StatusPopoverPlacementMode },
): PopoverPosition | null {
  if (input.placementMode === 'left-only') {
    const boundaryLeft = input.avoidRect
      ? Math.min(input.anchorRect.left, input.avoidRect.left)
      : input.anchorRect.left
    const availableLeft = boundaryLeft - POPOVER_GAP_PX - VIEWPORT_MARGIN_PX
    if (availableLeft < input.popoverWidth) return null
    const left = Math.round(boundaryLeft - POPOVER_GAP_PX - input.popoverWidth)
    const rawTop = input.anchorRect.bottom - input.popoverHeight
    const maxTop = Math.max(VIEWPORT_MARGIN_PX, input.viewportHeight - input.popoverHeight - VIEWPORT_MARGIN_PX)
    const top = Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(maxTop, rawTop)))
    return {
      left,
      top,
      placement: 'left',
    }
  }

  const centerX = input.anchorRect.left + input.anchorRect.width / 2
  const idealLeft = centerX - input.popoverWidth / 2
  const maxLeft = Math.max(VIEWPORT_MARGIN_PX, input.viewportWidth - input.popoverWidth - VIEWPORT_MARGIN_PX)
  const left = Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(maxLeft, idealLeft)))

  const spaceAbove = input.anchorRect.top - VIEWPORT_MARGIN_PX - POPOVER_GAP_PX
  const spaceBelow = input.viewportHeight - input.anchorRect.bottom - VIEWPORT_MARGIN_PX - POPOVER_GAP_PX
  const placeBelow = spaceAbove < input.popoverHeight && spaceBelow > spaceAbove

  const rawTop = placeBelow
    ? input.anchorRect.bottom + POPOVER_GAP_PX
    : input.anchorRect.top - input.popoverHeight - POPOVER_GAP_PX
  const maxTop = Math.max(VIEWPORT_MARGIN_PX, input.viewportHeight - input.popoverHeight - VIEWPORT_MARGIN_PX)
  const top = Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(maxTop, rawTop)))

  return {
    left,
    top,
    placement: placeBelow ? 'bottom' : 'top',
  }
}

export function ComposerStatusHoverPopover({
  active,
  onPointerEnterCard,
  onPointerLeaveCard,
  onDismiss,
}: {
  readonly active: ActiveStatusPopover | null
  readonly onPointerEnterCard: () => void
  readonly onPointerLeaveCard: () => void
  readonly onDismiss: () => void
}) {
  const cardRef = useRef<HTMLDivElement>(null)
  const [layoutState, setLayoutState] = useState<
    {
      readonly pos: PopoverPosition | null
      readonly suppressed: boolean
      readonly itemId: string
      readonly placementMode: StatusPopoverPlacementMode
    } | null
  >(null)
  const latestOnDismiss = useRef(onDismiss)
  latestOnDismiss.current = onDismiss

  const placementMode: StatusPopoverPlacementMode = active
    ? (active.placementMode ?? (isAnchorPopoverOpen(active.anchorEl) ? 'left-only' : 'auto'))
    : 'auto'

  const isSuppressed = Boolean(
    active
      && layoutState
      && layoutState.itemId === active.itemId
      && layoutState.placementMode === placementMode
      && layoutState.suppressed,
  )

  useLayoutEffect(() => {
    if (!active || !active.anchorEl.isConnected) {
      setLayoutState(null)
      return
    }
    if (!cardRef.current) return
    const anchorRect = active.anchorEl.getBoundingClientRect()
    const avoidRect = placementMode === 'left-only' ? findOpenMenuRect(active.anchorEl, active.itemId) : null
    const cardRect = cardRef.current.getBoundingClientRect()
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight
    const nextPos = computeStatusPopoverPosition({
      anchorRect,
      avoidRect,
      popoverWidth: cardRect.width || 240,
      popoverHeight: cardRect.height || 120,
      viewportWidth,
      viewportHeight,
      placementMode,
    })
    setLayoutState({
      pos: nextPos,
      suppressed: nextPos === null,
      itemId: active.itemId,
      placementMode,
    })
  }, [active, placementMode])

  useEffect(() => {
    if (!active) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') latestOnDismiss.current()
    }
    const onViewportChange = () => latestOnDismiss.current()
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onViewportChange)
    document.addEventListener('scroll', onViewportChange, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onViewportChange)
      document.removeEventListener('scroll', onViewportChange, true)
    }
  }, [active])

  if (!active || isSuppressed) return null

  const pos = layoutState
      && layoutState.itemId === active.itemId
      && layoutState.placementMode === placementMode
    ? layoutState.pos
    : null

  return (
    <OverlayPortal sourceEl={active.anchorEl}>
      <div
        ref={cardRef}
        role='tooltip'
        className='cx-status-popover'
        data-composer-status-popover='true'
        data-popover-item-id={active.itemId}
        data-placement={pos?.placement ?? (placementMode === 'left-only' ? 'left' : 'top')}
        data-positioned={pos !== null ? 'true' : undefined}
        style={{
          left: `${pos?.left ?? 0}px`,
          top: `${pos?.top ?? 0}px`,
        }}
        onMouseEnter={onPointerEnterCard}
        onMouseLeave={onPointerLeaveCard}
      >
        {active.content}
      </div>
    </OverlayPortal>
  )
}

export function StatusDetailCard({
  title,
  badge,
  badgeTone,
  children,
}: {
  readonly title: string
  readonly badge?: string
  readonly badgeTone?: 'live' | 'warning'
  readonly children: ReactNode
}) {
  return (
    <div className='cx-status-detail-card'>
      <div className='cx-status-detail-header'>
        <span className='cx-status-detail-title'>{title}</span>
        {badge && (
          <span className='cx-status-detail-badge' data-tone={badgeTone}>
            {badge}
          </span>
        )}
      </div>
      {children}
    </div>
  )
}

export function StatusDetailRow({
  label,
  value,
  emphasis = false,
}: {
  readonly label: string
  readonly value: string
  readonly emphasis?: boolean
}) {
  return (
    <div className='cx-status-detail-row'>
      <dt className='cx-status-detail-row-label'>{label}</dt>
      <dd className='cx-status-detail-row-value' data-emphasis={emphasis ? 'true' : undefined}>
        {value}
      </dd>
    </div>
  )
}

export function StatusDetailProgressBar({
  label,
  valueText,
  ratio,
}: {
  readonly label: string
  readonly valueText: string
  readonly ratio: number
}) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0))
  const pct = Math.round(clamped * 100)
  const level = pct >= 90 ? 'critical' : pct >= 75 ? 'high' : undefined
  return (
    <div className='cx-status-detail-progress'>
      <div className='cx-status-detail-progress-meta'>
        <span className='cx-status-detail-progress-label'>{label}</span>
        <span className='cx-status-detail-progress-value'>{valueText}</span>
      </div>
      <div
        className='cx-status-detail-progress-track'
        role='progressbar'
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className='cx-status-detail-progress-fill'
          data-level={level}
          style={{ width: `${Math.max(2, pct)}%` }}
        />
      </div>
    </div>
  )
}

export function StatusDetailSparkline({
  values,
  ariaLabel,
}: {
  readonly values: readonly number[]
  readonly ariaLabel: string
}) {
  if (values.length < 3) return null
  const width = 220
  const height = 28
  const padY = 3
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min
  const points = values.map((val, index) => {
    const x = values.length === 1 ? width / 2 : (index / (values.length - 1)) * width
    const norm = span > 0.001 ? (val - min) / span : 0.5
    const y = height - padY - norm * (height - padY * 2)
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) }
  })
  const linePath = points.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x} ${pt.y}`).join(' ')
  const last = points[points.length - 1]!
  const first = points[0]!
  const areaPath = `${linePath} L${last.x} ${height} L${first.x} ${height} Z`

  return (
    <div className='cx-status-detail-sparkline-wrap' data-status-sparkline='true'>
      <svg
        className='cx-status-detail-sparkline'
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio='none'
        role='img'
        aria-label={ariaLabel}
      >
        <path className='cx-status-detail-sparkline-area' d={areaPath} />
        <path className='cx-status-detail-sparkline-line' d={linePath} />
        <circle className='cx-status-detail-sparkline-dot' cx={last.x} cy={last.y} r='2.4' />
      </svg>
    </div>
  )
}

export function StatusDetailCopyablePath({
  path,
  copyLabel,
  copiedLabel,
}: {
  readonly path: string
  readonly copyLabel: string
  readonly copiedLabel: string
}) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => {
    if (timerRef.current !== undefined) clearTimeout(timerRef.current)
  }, [])

  return (
    <div className='cx-status-detail-path-box'>
      <span className='cx-status-detail-path'>{path}</span>
      <button
        type='button'
        className='cx-status-detail-copy-btn'
        onClick={event => {
          event.stopPropagation()
          void writeTextToClipboard(path).then(() => {
            setCopied(true)
            if (timerRef.current !== undefined) clearTimeout(timerRef.current)
            timerRef.current = setTimeout(() => {
              timerRef.current = undefined
              setCopied(false)
            }, 1500)
          }).catch(() => undefined)
        }}
      >
        {copied ? copiedLabel : copyLabel}
      </button>
    </div>
  )
}
