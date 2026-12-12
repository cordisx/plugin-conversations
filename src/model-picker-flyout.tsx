import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'cordisx/react'

const FLYOUT_GAP = 6
const TOOLTIP_GAP = 6
const VIEWPORT_EDGE = 8

export type SearchableMenuProviderSibling = {
  readonly id: string
  readonly serviceId: string
  readonly label: string
  readonly meta?: string
  readonly leading?: ReactNode
  readonly current?: boolean
  readonly onSelect: () => void
}

export type HiddenModelFlyoutItem = {
  readonly id: string
  readonly label: string
  readonly description?: string
  readonly title?: string
  readonly leading?: ReactNode
  readonly onUnhide: () => void
  readonly onSelectAndUnhide: () => void
}

export function PinGlyph({ active }: { readonly active: boolean }) {
  return (
    <svg className='cx-model-action-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M9.8 2.2L13.8 6.2L12.4 7.6L11.1 7.1L8.5 9.7L9 11.4L7.7 12.7L5.3 10.3L2.5 13.1L2.9 12.7L5.7 9.9L3.3 7.5L4.6 6.2L6.3 6.7L8.9 4.1L8.4 2.8L9.8 2.2Z'
        fill={active ? 'currentColor' : 'none'}
        stroke='currentColor'
        strokeWidth='1.25'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function HideGlyph({ hidden, className = 'cx-model-action-icon' }: {
  readonly hidden: boolean
  readonly className?: string
}) {
  if (hidden) {
    return (
      <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M1.75 8C3.1 5.35 5.35 4 8 4C10.65 4 12.9 5.35 14.25 8C12.9 10.65 10.65 12 8 12C5.35 12 3.1 10.65 1.75 8Z'
          stroke='currentColor'
          strokeWidth='1.3'
          strokeLinejoin='round'
        />
        <circle cx='8' cy='8' r='2' stroke='currentColor' strokeWidth='1.3' />
      </svg>
    )
  }
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.5 2.5L13.5 13.5'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
      />
      <path
        d='M6.35 4.25C6.88 4.09 7.43 4 8 4C10.65 4 12.9 5.35 14.25 8C13.68 9.12 12.92 10.02 12 10.68M9.8 11.7C9.22 11.9 8.62 12 8 12C5.35 12 3.1 10.65 1.75 8C2.42 6.68 3.36 5.64 4.5 4.95'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function ExpandChevronGlyph() {
  return (
    <svg className='cx-model-action-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M6 4L10 8L6 12'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

type FlyoutPosition = {
  readonly left: number
  readonly top: number
  readonly side: 'right' | 'left'
  readonly ready: boolean
}

function useAnchoredSideFlyout(input: {
  readonly anchorEl: HTMLElement | null
  readonly menuContainer: HTMLElement | null
  readonly itemCount: number
  readonly ignorePointerSelector?: string
  readonly alignVertical?: 'top' | 'center'
  readonly orientation?: 'vertical' | 'horizontal'
  readonly focusOnOpen: boolean
  readonly onClose: (restoreFocus: boolean) => void
}) {
  const {
    anchorEl,
    menuContainer,
    itemCount,
    ignorePointerSelector,
    alignVertical = 'top',
    orientation = 'vertical',
    focusOnOpen,
    onClose,
  } = input
  const flyoutRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<FlyoutPosition>({ left: 0, top: 0, side: 'right', ready: false })
  const latestOnClose = useRef(onClose)
  latestOnClose.current = onClose

  useLayoutEffect(() => {
    const flyout = flyoutRef.current
    if (!flyout || !anchorEl) return
    const doc = anchorEl.ownerDocument
    const view = doc.defaultView
    if (!view) return

    const updatePosition = () => {
      if (!anchorEl.isConnected) {
        latestOnClose.current(false)
        return
      }
      const rowRect = anchorEl.getBoundingClientRect()
      const menuRect = menuContainer?.getBoundingClientRect() ?? rowRect
      const flyoutRect = flyout.getBoundingClientRect()
      const viewportWidth = view.innerWidth || doc.documentElement.clientWidth
      const viewportHeight = view.innerHeight || doc.documentElement.clientHeight

      if (menuContainer && (rowRect.bottom < menuRect.top || rowRect.top > menuRect.bottom)) {
        latestOnClose.current(false)
        return
      }

      const rightLeft = menuRect.right + FLYOUT_GAP
      const leftSideLeft = menuRect.left - flyoutRect.width - FLYOUT_GAP
      let side: 'right' | 'left' = 'right'
      let left = rightLeft

      if (rightLeft + flyoutRect.width <= viewportWidth - VIEWPORT_EDGE) {
        side = 'right'
        left = rightLeft
      } else if (leftSideLeft >= VIEWPORT_EDGE) {
        side = 'left'
        left = leftSideLeft
      } else {
        const clamped = Math.max(
          VIEWPORT_EDGE,
          Math.min(rightLeft, viewportWidth - flyoutRect.width - VIEWPORT_EDGE),
        )
        side = clamped < menuRect.left ? 'left' : 'right'
        left = clamped
      }

      const maxTop = Math.max(VIEWPORT_EDGE, viewportHeight - flyoutRect.height - VIEWPORT_EDGE)
      const desiredTop = alignVertical === 'center'
        ? rowRect.top + (rowRect.height - flyoutRect.height) / 2
        : rowRect.top - 4
      const top = Math.min(Math.max(VIEWPORT_EDGE, desiredTop), maxTop)

      setPos({
        left: Math.round(left * 2) / 2,
        top: Math.round(top * 2) / 2,
        side,
        ready: true,
      })
    }

    updatePosition()
    view.addEventListener('resize', updatePosition)
    doc.addEventListener('scroll', updatePosition, true)
    return () => {
      view.removeEventListener('resize', updatePosition)
      doc.removeEventListener('scroll', updatePosition, true)
    }
  }, [anchorEl, menuContainer, itemCount, alignVertical])

  useEffect(() => {
    if (!focusOnOpen) return
    const flyout = flyoutRef.current
    if (!flyout) return
    const frame = requestAnimationFrame(() => {
      const active = flyout.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]')
        ?? flyout.querySelector<HTMLButtonElement>('button:not(:disabled)')
      active?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [anchorEl, focusOnOpen])

  useEffect(() => {
    const doc = anchorEl?.ownerDocument ?? document
    const view = doc.defaultView ?? window

    // Capture on window so Escape closes only the flyout before Host Popover's document listener runs.
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      latestOnClose.current(true)
    }

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (flyoutRef.current?.contains(target)) return
      const ignored = ignorePointerSelector
        ? anchorEl?.querySelector(ignorePointerSelector)
        : anchorEl
      if (ignored?.contains(target)) return
      latestOnClose.current(false)
    }

    view.addEventListener('keydown', onKeyDown, true)
    doc.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      view.removeEventListener('keydown', onKeyDown, true)
      doc.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [anchorEl, ignorePointerSelector])

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (orientation === 'vertical' && event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      onClose(true)
      return
    }
    const items = Array.from(
      flyoutRef.current?.querySelectorAll<HTMLButtonElement>('[data-flyout-focusable="true"]:not(:disabled)') ?? [],
    )
    if (items.length === 0) return
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const nextKey = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown'
    const prevKey = orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp'
    const next = event.key === nextKey
      ? items[(index + 1 + items.length) % items.length]
      : event.key === prevKey
      ? items[(index - 1 + items.length) % items.length]
      : event.key === 'Home'
      ? items[0]
      : event.key === 'End'
      ? items.at(-1)
      : undefined
    if (next) {
      event.preventDefault()
      event.stopPropagation()
      next.focus()
    }
  }

  return { flyoutRef, pos, handleKeyDown }
}

type ProviderTooltipState = {
  readonly sibling: SearchableMenuProviderSibling
  readonly anchor: HTMLButtonElement
}

type ProviderTooltipPosition = {
  readonly left: number
  readonly top: number
  readonly placement: 'top' | 'bottom'
}

export function ModelProviderFlyout({
  siblings,
  anchorRow,
  menuContainer,
  ariaLabel,
  onSelectSibling,
  onClose,
}: {
  readonly siblings: readonly SearchableMenuProviderSibling[]
  readonly anchorRow: HTMLElement | null
  readonly menuContainer: HTMLElement | null
  readonly ariaLabel: string
  readonly onSelectSibling: (sibling: SearchableMenuProviderSibling) => void
  readonly onClose: (restoreFocus: boolean) => void
}) {
  const { flyoutRef, pos, handleKeyDown } = useAnchoredSideFlyout({
    anchorEl: anchorRow,
    menuContainer,
    itemCount: siblings.length,
    ignorePointerSelector: '.cx-model-action-expand',
    alignVertical: 'center',
    orientation: 'horizontal',
    focusOnOpen: true,
    onClose,
  })
  const tooltipId = `cx-provider-tip-${useId().replace(/:/gu, '')}`
  const tooltipRef = useRef<HTMLDivElement>(null)
  const [activeTip, setActiveTip] = useState<ProviderTooltipState | null>(null)
  const [tooltipPos, setTooltipPos] = useState<ProviderTooltipPosition | null>(null)

  const siblingKey = siblings.map(sibling => sibling.id).join('\0')

  useEffect(() => {
    setActiveTip(null)
    setTooltipPos(null)
  }, [anchorRow, siblingKey])

  useLayoutEffect(() => {
    if (!activeTip || !pos.ready) {
      setTooltipPos(null)
      return
    }
    const tipEl = tooltipRef.current
    const anchor = activeTip.anchor
    if (!tipEl || !anchor.isConnected) {
      setTooltipPos(null)
      return
    }
    const doc = anchor.ownerDocument
    const view = doc.defaultView
    if (!view) return

    const updateTooltip = () => {
      if (!anchor.isConnected) {
        setTooltipPos(null)
        return
      }
      const anchorRect = anchor.getBoundingClientRect()
      const tipRect = tipEl.getBoundingClientRect()
      const viewportWidth = view.innerWidth || doc.documentElement.clientWidth
      const viewportHeight = view.innerHeight || doc.documentElement.clientHeight

      const aboveTop = anchorRect.top - tipRect.height - TOOLTIP_GAP
      const belowTop = anchorRect.bottom + TOOLTIP_GAP
      const placement: 'top' | 'bottom' = aboveTop >= VIEWPORT_EDGE ? 'top' : 'bottom'
      const rawTop = placement === 'top'
        ? aboveTop
        : Math.min(belowTop, Math.max(VIEWPORT_EDGE, viewportHeight - tipRect.height - VIEWPORT_EDGE))
      const centeredLeft = anchorRect.left + (anchorRect.width - tipRect.width) / 2
      const maxLeft = Math.max(VIEWPORT_EDGE, viewportWidth - tipRect.width - VIEWPORT_EDGE)
      const left = Math.min(Math.max(VIEWPORT_EDGE, centeredLeft), maxLeft)

      setTooltipPos({
        left: Math.round(left * 2) / 2,
        top: Math.round(rawTop * 2) / 2,
        placement,
      })
    }

    updateTooltip()
    view.addEventListener('resize', updateTooltip)
    doc.addEventListener('scroll', updateTooltip, true)
    return () => {
      view.removeEventListener('resize', updateTooltip)
      doc.removeEventListener('scroll', updateTooltip, true)
    }
  }, [activeTip, pos.ready, pos.left, pos.top])

  return (
    <>
      <div
        ref={flyoutRef}
        className='cx-model-provider-flyout cx-model-provider-strip'
        role='menu'
        aria-orientation='horizontal'
        aria-label={ariaLabel}
        data-flyout-kind='providers'
        data-flyout-side={pos.side}
        style={{
          left: `${pos.left}px`,
          top: `${pos.top}px`,
          visibility: pos.ready ? 'visible' : 'hidden',
        }}
        onKeyDown={handleKeyDown}
        onClick={event => event.stopPropagation()}
        onPointerDown={event => event.stopPropagation()}
        onMouseLeave={() => setActiveTip(null)}
      >
        {siblings.map(sibling => {
          const accessibleName = sibling.meta ? `${sibling.label} · ${sibling.meta}` : sibling.label
          const isTipActive = activeTip?.sibling.id === sibling.id
          return (
            <button
              key={sibling.id}
              type='button'
              role='menuitemradio'
              aria-checked={sibling.current === true}
              aria-label={accessibleName}
              aria-describedby={isTipActive && pos.ready ? tooltipId : undefined}
              data-selected={sibling.current ? 'true' : undefined}
              data-provider-id={sibling.serviceId}
              data-flyout-focusable='true'
              className='cx-model-provider-flyout-item'
              onMouseEnter={event => setActiveTip({ sibling, anchor: event.currentTarget })}
              onMouseLeave={event => {
                const target = event.currentTarget
                setActiveTip(current => (current?.anchor === target ? null : current))
              }}
              onFocus={event => setActiveTip({ sibling, anchor: event.currentTarget })}
              onBlur={event => {
                const target = event.currentTarget
                setActiveTip(current => (current?.anchor === target ? null : current))
              }}
              onClick={() => onSelectSibling(sibling)}
            >
              <span className='cx-model-provider-flyout-leading' aria-hidden='true'>
                {sibling.leading}
              </span>
            </button>
          )
        })}
      </div>

      {activeTip && pos.ready && (
        <div
          ref={tooltipRef}
          id={tooltipId}
          role='tooltip'
          className='cx-model-provider-tooltip'
          data-provider-id={activeTip.sibling.serviceId}
          data-placement={tooltipPos?.placement ?? 'top'}
          data-positioned={tooltipPos ? 'true' : undefined}
          style={tooltipPos
            ? { left: `${tooltipPos.left}px`, top: `${tooltipPos.top}px` }
            : { left: '0px', top: '0px' }}
        >
          <span className='cx-model-provider-tooltip-label'>{activeTip.sibling.label}</span>
          {activeTip.sibling.meta && <span className='cx-model-provider-tooltip-meta'>{activeTip.sibling.meta}</span>}
        </div>
      )}
    </>
  )
}

export function ModelHiddenFlyout({
  items,
  anchorRow,
  menuContainer,
  ariaLabel,
  unhideLabel,
  focusOnOpen,
  onClose,
}: {
  readonly items: readonly HiddenModelFlyoutItem[]
  readonly anchorRow: HTMLElement | null
  readonly menuContainer: HTMLElement | null
  readonly ariaLabel: string
  readonly unhideLabel: string
  readonly focusOnOpen: boolean
  readonly onClose: (restoreFocus: boolean) => void
}) {
  const { flyoutRef, pos, handleKeyDown } = useAnchoredSideFlyout({
    anchorEl: anchorRow,
    menuContainer,
    itemCount: items.length,
    focusOnOpen,
    onClose,
  })

  return (
    <div
      ref={flyoutRef}
      className='cx-model-provider-flyout cx-model-hidden-flyout'
      role='menu'
      aria-label={ariaLabel}
      data-flyout-kind='hidden'
      data-flyout-side={pos.side}
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        visibility: pos.ready ? 'visible' : 'hidden',
      }}
      onKeyDown={handleKeyDown}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
    >
      {items.map(item => (
        <div
          key={item.id}
          className='cx-model-hidden-flyout-row'
          data-hidden-option-id={item.id}
        >
          <button
            type='button'
            role='menuitem'
            data-flyout-focusable='true'
            className='cx-model-hidden-flyout-main'
            title={item.title ?? item.label}
            onClick={item.onSelectAndUnhide}
          >
            <span className='cx-model-provider-flyout-leading' aria-hidden='true'>
              {item.leading}
            </span>
            <span className='cx-model-provider-flyout-label'>{item.label}</span>
            {item.description && <span className='cx-model-option-account'>{item.description}</span>}
          </button>
          <button
            type='button'
            className='cx-model-hidden-unhide-btn'
            aria-label={`${unhideLabel}: ${item.label}`}
            title={unhideLabel}
            data-unhide-option-id={item.id}
            onClick={event => {
              event.stopPropagation()
              item.onUnhide()
            }}
          >
            <HideGlyph hidden={true} />
            <span className='cx-model-hidden-unhide-text'>{unhideLabel}</span>
          </button>
        </div>
      ))}
    </div>
  )
}
