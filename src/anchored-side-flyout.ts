import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'

const FLYOUT_GAP = 6
const VIEWPORT_EDGE = 8

export type AnchoredSideFlyoutPosition = {
  readonly left: number
  readonly top: number
  readonly side: 'right' | 'left'
  readonly ready: boolean
}

export function useAnchoredSideFlyout(input: {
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
  const [pos, setPos] = useState<AnchoredSideFlyoutPosition>({ left: 0, top: 0, side: 'right', ready: false })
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
