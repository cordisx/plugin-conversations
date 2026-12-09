import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'cordisx/react'
import type { MessageContextMetaHeader } from './message-timestamp.js'
import { clampContextMenuPosition } from './message-ui-geometry.js'

export { clampContextMenuPosition }

export type ContextMenuAction = {
  readonly id: string
  readonly label: string
  readonly icon?: ReactNode
  readonly disabled?: boolean
  readonly dividerBefore?: boolean
  readonly onSelect: () => void
}

type Props = {
  readonly open: boolean
  readonly anchor: { readonly x: number; readonly y: number } | undefined
  readonly label: string
  readonly metaHeader?: MessageContextMetaHeader
  readonly items: readonly ContextMenuAction[]
  readonly returnFocusEl?: HTMLElement | null
  readonly onClose: () => void
}

export function MessageContextMenu({
  open,
  anchor,
  label,
  metaHeader,
  items,
  returnFocusEl,
  onClose,
}: Props) {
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
        width: rect.width || 180,
        height: rect.height || 160,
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

  if (!open || !anchor || items.length === 0) return null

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
      aria-label={label}
      className='cx-context-menu'
      data-positioned={position !== null ? 'true' : undefined}
      style={{
        left: `${position?.left ?? anchor.x}px`,
        top: `${position?.top ?? anchor.y}px`,
      }}
      onKeyDown={handleKeyDown}
      onContextMenu={event => event.preventDefault()}
    >
      {metaHeader && (metaHeader.timestampText || metaHeader.messageId) && (
        <div className='cx-context-menu-meta' role='presentation'>
          {metaHeader.timestampText && (
            <div className='cx-context-menu-meta-time'>
              <span>{metaHeader.timestampText}</span>
              {metaHeader.relativeText && <span className='cx-context-menu-meta-rel'>{metaHeader.relativeText}</span>}
            </div>
          )}
          {metaHeader.messageId && (
            <div className='cx-context-menu-meta-id' title={metaHeader.messageId}>
              <code>{metaHeader.messageId}</code>
            </div>
          )}
        </div>
      )}
      {items.map((item, idx) => (
        <div key={item.id} className='cx-context-menu-entry'>
          {item.dividerBefore && idx > 0 && <div className='cx-context-menu-divider' role='separator' />}
          <button
            type='button'
            role='menuitem'
            className='cx-context-menu-item'
            disabled={item.disabled}
            onClick={() => {
              closeAndRestoreFocus(false)
              item.onSelect()
            }}
          >
            {item.icon && <span className='cx-context-menu-icon' aria-hidden='true'>{item.icon}</span>}
            <span className='cx-context-menu-label'>{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  )
}
