import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'cordisx/react'
import { type ComposerStatusBarLocale, resolveStatusBarItemLabel } from './composer-status-bar.js'
import type { ComposerStatusZone, ReconciledStatusLayout } from './composer-status-layout.js'
import type { Copy } from './locales.js'
import { clampContextMenuPosition } from './message-ui-geometry.js'
import { OverlayPortal } from './overlay-portal.js'

export const SUBMENU_CLOSE_GRACE_MS = 140

export type StatusContextMenuState = {
  readonly x: number
  readonly y: number
  readonly targetItemId?: string
  readonly targetZone?: ComposerStatusZone
  readonly returnFocusEl?: HTMLElement | null
}

export type StatusMenuEntrySummary = {
  readonly id: string
  readonly label: string | ((locale: ComposerStatusBarLocale) => string)
  readonly defaultZone: ComposerStatusZone
}

export type StatusSubmenuRect = {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

export type StatusSubmenuPlacement = {
  readonly left: number
  readonly top: number
  readonly maxHeight: number
  readonly side: 'right' | 'left'
}

/**
 * Compute viewport-aware submenu placement anchored beside a primary menu trigger row.
 * Opens to the right by default, flips to the left when right space is insufficient,
 * and clamps vertically inside the viewport with scrollable max-height.
 */
export function computeStatusSubmenuPosition(input: {
  readonly parentMenuRect: StatusSubmenuRect
  readonly triggerRect: StatusSubmenuRect
  readonly submenuWidth: number
  readonly submenuHeight: number
  readonly viewportWidth: number
  readonly viewportHeight: number
  readonly edge?: number
  readonly gap?: number
  readonly maxCapHeight?: number
}): StatusSubmenuPlacement {
  const edge = input.edge ?? 8
  const gap = input.gap ?? 4
  const maxCapHeight = input.maxCapHeight ?? 320
  const maxViewportInnerHeight = Math.max(120, input.viewportHeight - edge * 2 - 2)
  const maxHeight = Math.round(Math.min(maxCapHeight, maxViewportInnerHeight))

  const rightCandidate = input.parentMenuRect.right + gap
  const leftCandidate = input.parentMenuRect.left - gap - input.submenuWidth
  const fitsRight = rightCandidate + input.submenuWidth + edge <= input.viewportWidth
  const fitsLeft = leftCandidate >= edge
  const spaceRight = input.viewportWidth - input.parentMenuRect.right - edge
  const spaceLeft = input.parentMenuRect.left - edge

  const side: 'right' | 'left' = fitsRight
    ? 'right'
    : fitsLeft || spaceLeft > spaceRight
    ? 'left'
    : 'right'

  const rawLeft = side === 'right' ? rightCandidate : leftCandidate
  const maxLeft = Math.max(edge, input.viewportWidth - input.submenuWidth - edge)
  const left = Math.round(Math.min(Math.max(edge, rawLeft), maxLeft))

  const effectiveHeight = Math.min(input.submenuHeight, maxHeight + 2)
  const rawTop = input.triggerRect.top - 4
  const maxTop = Math.max(edge, input.viewportHeight - effectiveHeight - edge)
  const top = Math.round(Math.min(Math.max(edge, rawTop), maxTop))

  return { left, top, maxHeight, side }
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

function MoveZoneIcon({ zone }: { readonly zone: ComposerStatusZone }) {
  const isTop = zone === 'top-left' || zone === 'top-right'
  const isRight = zone === 'top-right' || zone === 'bottom-right'
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2' y='2.5' width='12' height='11' rx='2' stroke='currentColor' strokeWidth='1.2' opacity='0.55' />
      <rect
        x={isRight ? '8.5' : '3.5'}
        y={isTop ? '4' : '9'}
        width='4'
        height='3'
        rx='0.8'
        fill='currentColor'
      />
    </svg>
  )
}

function VisibleItemsIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.5 4.75L3.85 6.1L6.1 3.65M8.25 4.9H13.5M2.5 10.75L3.85 12.1L6.1 9.65M8.25 10.9H13.5'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function ChevronRightIcon() {
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M6.25 3.75L10.5 8L6.25 12.25'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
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

function zoneMoveLabel(zone: ComposerStatusZone, t: Copy): string {
  switch (zone) {
    case 'top-left':
      return t('composer.status.menu.move.top.left')
    case 'top-right':
      return t('composer.status.menu.move.top.right')
    case 'bottom-left':
      return t('composer.status.menu.move.bottom.left')
    case 'bottom-right':
      return t('composer.status.menu.move.bottom.right')
  }
}

function zoneTagLabel(zone: ComposerStatusZone, t: Copy): string {
  switch (zone) {
    case 'top-left':
      return t('composer.status.zone.tag.top.left')
    case 'top-right':
      return t('composer.status.zone.tag.top.right')
    case 'bottom-left':
      return t('composer.status.zone.tag.bottom.left')
    case 'bottom-right':
      return t('composer.status.zone.tag.bottom.right')
  }
}

export type ComposerStatusMenuProps = {
  readonly menu: StatusContextMenuState
  readonly t: Copy
  readonly locale: ComposerStatusBarLocale
  readonly entriesById: ReadonlyMap<string, StatusMenuEntrySummary>
  readonly reconciled: ReconciledStatusLayout
  readonly availableZones: readonly ComposerStatusZone[]
  readonly onClose: (restoreFocus?: boolean) => void
  readonly onHideItem: (itemId: string) => void
  readonly onToggleItem: (itemId: string) => void
  readonly onMoveToZone: (itemId: string, zone: ComposerStatusZone) => void
  readonly onResetLayout: () => void
}

export function ComposerStatusContextMenu({
  menu,
  t,
  locale,
  entriesById,
  reconciled,
  availableZones,
  onClose,
  onHideItem,
  onToggleItem,
  onMoveToZone,
  onResetLayout,
}: ComposerStatusMenuProps) {
  const submenuId = useId()
  const menuRef = useRef<HTMLDivElement>(null)
  const submenuRef = useRef<HTMLDivElement>(null)
  const submenuTriggerRef = useRef<HTMLButtonElement>(null)
  const [position, setPosition] = useState<{ readonly left: number; readonly top: number } | null>(null)
  const [submenuOpen, setSubmenuOpen] = useState(false)
  const [submenuPosition, setSubmenuPosition] = useState<StatusSubmenuPlacement | null>(null)
  const submenuOpenRef = useRef(false)
  submenuOpenRef.current = submenuOpen
  const closeSubmenuTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const hoverOpenedAtRef = useRef<number>(0)
  const pendingSubmenuFocusRef = useRef<'first' | null>(null)
  const latestOnClose = useRef(onClose)
  latestOnClose.current = onClose

  const clearSubmenuCloseTimer = useCallback(() => {
    if (closeSubmenuTimerRef.current !== undefined) {
      clearTimeout(closeSubmenuTimerRef.current)
      closeSubmenuTimerRef.current = undefined
    }
  }, [])

  const closeSubmenu = useCallback((restoreTriggerFocus = false) => {
    clearSubmenuCloseTimer()
    pendingSubmenuFocusRef.current = null
    setSubmenuOpen(false)
    setSubmenuPosition(null)
    if (restoreTriggerFocus) {
      queueMicrotask(() => {
        submenuTriggerRef.current?.focus({ preventScroll: true })
      })
    }
  }, [clearSubmenuCloseTimer])

  const focusFirstSubmenuItem = useCallback(() => {
    const first = submenuRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitemcheckbox"]:not(:disabled), [role="menuitem"]:not(:disabled)',
    )
    ;(first ?? submenuRef.current)?.focus({ preventScroll: true })
  }, [])

  const openSubmenu = useCallback((options?: { readonly focusFirst?: boolean; readonly fromHover?: boolean }) => {
    clearSubmenuCloseTimer()
    if (options?.fromHover && !submenuOpenRef.current) {
      hoverOpenedAtRef.current = Date.now()
    }
    if (options?.focusFirst) {
      if (submenuOpenRef.current) {
        queueMicrotask(focusFirstSubmenuItem)
      } else {
        pendingSubmenuFocusRef.current = 'first'
      }
    }
    setSubmenuOpen(true)
  }, [clearSubmenuCloseTimer, focusFirstSubmenuItem])

  const scheduleSubmenuClose = useCallback(() => {
    clearSubmenuCloseTimer()
    closeSubmenuTimerRef.current = setTimeout(() => {
      closeSubmenuTimerRef.current = undefined
      setSubmenuOpen(false)
      setSubmenuPosition(null)
    }, SUBMENU_CLOSE_GRACE_MS)
  }, [clearSubmenuCloseTimer])

  useEffect(() => () => clearSubmenuCloseTimer(), [clearSubmenuCloseTimer])

  const targetEntry = menu.targetItemId ? entriesById.get(menu.targetItemId) : undefined
  const targetLabel = targetEntry ? resolveStatusBarItemLabel(targetEntry, locale) : undefined
  const currentZone = menu.targetZone ?? (menu.targetItemId ? reconciled.zoneById.get(menu.targetItemId) : undefined)
  const moveTargets = availableZones.filter(z => z !== currentZone)

  useLayoutEffect(() => {
    if (!menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight
    setPosition(
      clampContextMenuPosition({
        x: menu.x,
        y: menu.y,
        width: rect.width || 220,
        height: rect.height || 180,
        viewportWidth,
        viewportHeight,
      }),
    )
  }, [menu.x, menu.y, menu.targetItemId, availableZones.length])

  useLayoutEffect(() => {
    if (!submenuOpen || !menuRef.current || !submenuTriggerRef.current || !submenuRef.current) {
      setSubmenuPosition(null)
      return
    }
    const rawMenuRect = menuRef.current.getBoundingClientRect()
    const rawTriggerRect = submenuTriggerRef.current.getBoundingClientRect()
    const rawSubmenuRect = submenuRef.current.getBoundingClientRect()
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1280
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 800

    const fallbackLeft = position?.left ?? menu.x
    const fallbackTop = position?.top ?? menu.y
    const parentMenuRect: StatusSubmenuRect = rawMenuRect.width > 0
      ? rawMenuRect
      : {
        left: fallbackLeft,
        top: fallbackTop,
        right: fallbackLeft + 220,
        bottom: fallbackTop + 180,
        width: 220,
        height: 180,
      }
    const triggerRect: StatusSubmenuRect = rawTriggerRect.width > 0
      ? rawTriggerRect
      : {
        left: parentMenuRect.left + 4,
        top: parentMenuRect.top + 36,
        right: parentMenuRect.right - 4,
        bottom: parentMenuRect.top + 66,
        width: parentMenuRect.width - 8,
        height: 30,
      }
    const submenuWidth = rawSubmenuRect.width || 216
    const submenuHeight = rawSubmenuRect.height || Math.max(64, reconciled.allOrderedIds.length * 32 + 8)

    setSubmenuPosition(
      computeStatusSubmenuPosition({
        parentMenuRect,
        triggerRect,
        submenuWidth,
        submenuHeight,
        viewportWidth,
        viewportHeight,
      }),
    )
  }, [submenuOpen, position, menu.x, menu.y, reconciled.allOrderedIds.length])

  useEffect(() => {
    if (!submenuOpen || pendingSubmenuFocusRef.current !== 'first') return
    pendingSubmenuFocusRef.current = null
    queueMicrotask(focusFirstSubmenuItem)
  }, [submenuOpen, focusFirstSubmenuItem])

  useEffect(() => {
    let active = true
    clearSubmenuCloseTimer()
    setSubmenuOpen(false)
    setSubmenuPosition(null)
    queueMicrotask(() => {
      if (!active || !menuRef.current) return
      const first = menuRef.current.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)',
      )
      ;(first ?? menuRef.current).focus({ preventScroll: true })
    })
    const isInsideMenuTree = (target: EventTarget | null): boolean =>
      target instanceof Node
      && Boolean(menuRef.current?.contains(target) || submenuRef.current?.contains(target))

    const onPointerDown = (event: PointerEvent) => {
      if (isInsideMenuTree(event.target)) return
      latestOnClose.current(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (submenuOpenRef.current) {
          closeSubmenu(true)
          return
        }
        latestOnClose.current(true)
      }
    }
    const onResize = () => latestOnClose.current(false)
    const onScroll = (event: Event) => {
      if (isInsideMenuTree(event.target)) return
      latestOnClose.current(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onResize)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      active = false
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [menu, clearSubmenuCloseTimer, closeSubmenu])

  const cycleMenuFocus = (container: HTMLElement, key: string) => {
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)',
      ),
    )
    if (buttons.length === 0) return
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = key === 'Home'
      ? 0
      : key === 'End'
      ? buttons.length - 1
      : key === 'ArrowDown'
      ? (current < 0 ? 0 : (current + 1) % buttons.length)
      : (current <= 0 ? buttons.length - 1 : current - 1)
    buttons[next]?.focus({ preventScroll: false })
  }

  const handlePrimaryKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      event.stopPropagation()
      cycleMenuFocus(event.currentTarget, event.key)
      return
    }
    if (
      document.activeElement === submenuTriggerRef.current
      && (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ')
    ) {
      event.preventDefault()
      event.stopPropagation()
      openSubmenu({ focusFirst: true })
    }
  }

  const handleSubmenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      event.stopPropagation()
      cycleMenuFocus(event.currentTarget, event.key)
      return
    }
    if (event.key === 'ArrowLeft' || event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeSubmenu(true)
    }
  }

  return (
    <OverlayPortal sourceEl={menu.returnFocusEl}>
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
        onKeyDown={handlePrimaryKeyDown}
        onContextMenu={event => event.preventDefault()}
      >
        {targetEntry && targetLabel && (
          <>
            <button
              type='button'
              role='menuitem'
              className='cx-top-status-menu-item'
              data-status-menu-action='hide-target'
              onClick={() => {
                onHideItem(targetEntry.id)
                onClose(false)
              }}
            >
              <span className='cx-top-status-menu-icon' aria-hidden='true'>
                <EyeOffIcon />
              </span>
              <span className='cx-top-status-menu-label'>
                {t('composer.status.menu.hide', { label: targetLabel }).replace('{label}', targetLabel)}
              </span>
            </button>
            {moveTargets.map(zone => (
              <button
                key={zone}
                type='button'
                role='menuitem'
                className='cx-top-status-menu-item'
                data-status-menu-action={`move-${zone}`}
                onClick={() => {
                  onMoveToZone(targetEntry.id, zone)
                  onClose(false)
                }}
              >
                <span className='cx-top-status-menu-icon' aria-hidden='true'>
                  <MoveZoneIcon zone={zone} />
                </span>
                <span className='cx-top-status-menu-label'>{zoneMoveLabel(zone, t)}</span>
              </button>
            ))}
            <div className='cx-top-status-menu-sep' role='separator' />
          </>
        )}
        <button
          ref={submenuTriggerRef}
          type='button'
          role='menuitem'
          aria-haspopup='menu'
          aria-expanded={submenuOpen}
          aria-controls={submenuOpen ? submenuId : undefined}
          className='cx-top-status-menu-item'
          data-status-menu-action='items-submenu'
          data-submenu-open={submenuOpen ? 'true' : undefined}
          onMouseEnter={() => openSubmenu({ fromHover: true })}
          onMouseLeave={scheduleSubmenuClose}
          onClick={event => {
            clearSubmenuCloseTimer()
            if (!submenuOpen) {
              openSubmenu({ focusFirst: event.detail === 0 })
              return
            }
            if (Date.now() - hoverOpenedAtRef.current < 350) {
              return
            }
            closeSubmenu(false)
          }}
        >
          <span className='cx-top-status-menu-icon' aria-hidden='true'>
            <VisibleItemsIcon />
          </span>
          <span className='cx-top-status-menu-label'>{t('composer.status.menu.items.heading')}</span>
          <span className='cx-top-status-menu-chevron' aria-hidden='true'>
            <ChevronRightIcon />
          </span>
        </button>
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
      {submenuOpen && (
        <div
          ref={submenuRef}
          id={submenuId}
          role='menu'
          tabIndex={-1}
          aria-label={t('composer.status.menu.items.heading')}
          className='cx-top-status-submenu'
          data-composer-status-submenu='items'
          data-side={submenuPosition?.side ?? 'right'}
          data-positioned={submenuPosition !== null ? 'true' : undefined}
          style={{
            left: `${submenuPosition?.left ?? (position?.left ?? menu.x) + 220}px`,
            top: `${submenuPosition?.top ?? position?.top ?? menu.y}px`,
          }}
          onMouseEnter={() => openSubmenu()}
          onMouseLeave={scheduleSubmenuClose}
          onKeyDown={handleSubmenuKeyDown}
          onContextMenu={event => event.preventDefault()}
        >
          <div
            className='cx-top-status-submenu-scroll'
            data-status-submenu-scroll='true'
            style={submenuPosition ? { maxHeight: `${submenuPosition.maxHeight}px` } : undefined}
          >
            {reconciled.allOrderedIds.map(id => {
              const entry = entriesById.get(id)
              if (!entry) return null
              const visible = !reconciled.hiddenSet.has(id)
              const itemLabel = resolveStatusBarItemLabel(entry, locale)
              const zone = reconciled.zoneById.get(id) ?? entry.defaultZone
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
                  <span className='cx-top-status-menu-zone-tag'>{zoneTagLabel(zone, t)}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </OverlayPortal>
  )
}
