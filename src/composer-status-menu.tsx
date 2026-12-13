import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import { type ComposerStatusBarLocale, resolveStatusBarItemLabel } from './composer-status-bar.js'
import type { ComposerStatusZone, ReconciledStatusLayout } from './composer-status-layout.js'
import type { Copy } from './locales.js'
import { clampContextMenuPosition } from './message-ui-geometry.js'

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
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ readonly left: number; readonly top: number } | null>(null)
  const latestOnClose = useRef(onClose)
  latestOnClose.current = onClose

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
        height: rect.height || 280,
        viewportWidth,
        viewportHeight,
      }),
    )
  }, [menu.x, menu.y, menu.targetItemId, reconciled.allOrderedIds.length])

  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active || !menuRef.current) return
      const first = menuRef.current.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)',
      )
      ;(first ?? menuRef.current).focus({ preventScroll: true })
    })
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      latestOnClose.current(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        latestOnClose.current(true)
      }
    }
    const onDismissViewport = () => latestOnClose.current(false)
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
  }, [menu])

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)',
      ),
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
      aria-label={t('composer.status.menu.label')}
      className='cx-top-status-menu'
      data-composer-status-menu='true'
      data-positioned={position !== null ? 'true' : undefined}
      style={{
        left: `${position?.left ?? menu.x}px`,
        top: `${position?.top ?? menu.y}px`,
      }}
      onKeyDown={handleKeyDown}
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
      <div className='cx-top-status-menu-heading' role='presentation'>
        {t('composer.status.menu.items.heading')}
      </div>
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
  )
}
