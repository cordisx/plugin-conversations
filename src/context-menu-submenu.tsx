import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'cordisx/react'
import { Icon, type IconName } from 'cordisx/ui'
import { useAnchoredSideFlyout } from './anchored-side-flyout.js'
import { OverlayPortal } from './overlay-portal.js'

const SUBMENU_CLOSE_DELAY_MS = 160

type SubmenuProps = {
  readonly id: string
  readonly activeId: string | null
  readonly onActiveChange: (next: string | null) => void
  readonly menuContainer: HTMLElement | null
  readonly icon: IconName
  readonly label: string
  readonly count?: number
  readonly actionAttr?: 'data-card-menu-action' | 'data-context-action'
  readonly actionValue?: string
  readonly disabled?: boolean
  readonly sourceEl?: HTMLElement | null
  readonly children: ReactNode
}

export function ContextMenuSubmenu({
  id,
  activeId,
  onActiveChange,
  menuContainer,
  icon,
  label,
  count,
  actionAttr,
  actionValue,
  disabled = false,
  sourceEl,
  children,
}: SubmenuProps) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeTimerRef = useRef<number | undefined>(undefined)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const [focusOnOpen, setFocusOnOpen] = useState(false)
  const isOpen = !disabled && activeId === id

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== undefined) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }

  const scheduleClose = () => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = undefined
      if (activeIdRef.current === id) onActiveChange(null)
    }, SUBMENU_CLOSE_DELAY_MS)
  }

  useEffect(() => {
    if (!isOpen) {
      clearCloseTimer()
      setFocusOnOpen(false)
    }
  }, [isOpen])

  useEffect(() => {
    return () => clearCloseTimer()
  }, [])

  const openSubmenu = (focusFirst: boolean) => {
    if (disabled) return
    clearCloseTimer()
    setFocusOnOpen(focusFirst)
    onActiveChange(id)
  }

  const closeSubmenu = (restoreFocus: boolean) => {
    clearCloseTimer()
    setFocusOnOpen(false)
    onActiveChange(null)
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true })
  }

  const triggerProps: Record<string, unknown> = {}
  if (actionAttr && actionValue) triggerProps[actionAttr] = actionValue

  return (
    <>
      <button
        ref={triggerRef}
        type='button'
        role='menuitem'
        aria-haspopup='menu'
        aria-expanded={isOpen}
        disabled={disabled}
        className='cx-card-menu-item'
        data-submenu-open={isOpen ? 'true' : undefined}
        {...triggerProps}
        onMouseEnter={() => openSubmenu(false)}
        onMouseLeave={scheduleClose}
        onClick={() => openSubmenu(false)}
        onKeyDown={event => {
          if (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation()
            openSubmenu(true)
          }
        }}
      >
        <Icon name={icon} className='cx-menu-icon' aria-hidden='true' />
        <span className='cx-card-menu-label'>{label}</span>
        {count !== undefined && count > 0 && <span className='cx-card-menu-count'>{count}</span>}
        <span className='cx-card-menu-chevron' aria-hidden='true'>›</span>
      </button>
      {isOpen && (
        <ContextMenuSubmenuPanel
          anchorEl={triggerRef.current}
          menuContainer={menuContainer}
          label={label}
          sourceEl={sourceEl}
          focusOnOpen={focusOnOpen}
          onMouseEnter={clearCloseTimer}
          onMouseLeave={scheduleClose}
          onClose={closeSubmenu}
        >
          {children}
        </ContextMenuSubmenuPanel>
      )}
    </>
  )
}

function ContextMenuSubmenuPanel({
  anchorEl,
  menuContainer,
  label,
  sourceEl,
  focusOnOpen,
  onMouseEnter,
  onMouseLeave,
  onClose,
  children,
}: {
  readonly anchorEl: HTMLElement | null
  readonly menuContainer: HTMLElement | null
  readonly label: string
  readonly sourceEl?: HTMLElement | null
  readonly focusOnOpen: boolean
  readonly onMouseEnter: () => void
  readonly onMouseLeave: () => void
  readonly onClose: (restoreFocus: boolean) => void
  readonly children: ReactNode
}) {
  const { flyoutRef, pos, handleKeyDown } = useAnchoredSideFlyout({
    anchorEl,
    menuContainer,
    itemCount: 1,
    alignVertical: 'top',
    orientation: 'vertical',
    focusOnOpen,
    onClose,
  })

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      onClose(true)
      return
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const items = Array.from(
        event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'),
      )
      if (items.length > 0) {
        const index = items.indexOf(document.activeElement as HTMLElement)
        const nextIndex = event.key === 'ArrowDown'
          ? (index + 1 + items.length) % items.length
          : event.key === 'ArrowUp'
          ? (index - 1 + items.length) % items.length
          : event.key === 'Home'
          ? 0
          : items.length - 1
        event.preventDefault()
        event.stopPropagation()
        items[nextIndex]?.focus()
        return
      }
    }
    handleKeyDown(event)
  }

  return (
    <OverlayPortal sourceEl={sourceEl}>
      <div
        ref={flyoutRef}
        className='cx-card-menu cx-card-menu-flyout'
        role='menu'
        aria-label={label}
        data-context-submenu-panel='true'
        data-flyout-side={pos.side}
        style={{
          left: pos.left,
          top: pos.top,
          visibility: pos.ready ? 'visible' : 'hidden',
        }}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onKeyDown={onPanelKeyDown}
        onClick={event => event.stopPropagation()}
        onPointerDown={event => event.stopPropagation()}
      >
        <div className='cx-card-menu-flyout-list'>{children}</div>
      </div>
    </OverlayPortal>
  )
}
