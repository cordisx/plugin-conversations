import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import { Icon, type IconProps } from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import type { Copy } from './locales.js'
import type { GroupMode } from './organization.js'
import { OverlayPortal } from './overlay-portal.js'

const VIEWPORT_EDGE = 8
const MENU_GAP = 4
const SUBMENU_HOVER_CLOSE_MS = 140

export const GROUP_MODES = [
  { mode: 'custom', labelKey: 'group.mode.custom', shortLabelKey: 'group.mode.custom.short', icon: 'host:layers' },
  { mode: 'project', labelKey: 'group.mode.project', shortLabelKey: 'group.mode.project.short', icon: 'host:folder' },
  { mode: 'runtime', labelKey: 'group.mode.runtime', shortLabelKey: 'group.mode.runtime.short', icon: 'runtime' },
  { mode: 'model', labelKey: 'group.mode.model', shortLabelKey: 'group.mode.model.short', icon: 'host:chat' },
  { mode: 'tag', labelKey: 'group.mode.tag', shortLabelKey: 'group.mode.tag.short', icon: 'host:tags' },
] as const satisfies readonly {
  readonly mode: GroupMode
  readonly labelKey: Parameters<Copy>[0]
  readonly shortLabelKey: Parameters<Copy>[0]
  readonly icon: IconProps['name']
}[]

export type MoreMenuAnchor = {
  readonly right: number
  readonly top: number
  readonly triggerEl?: HTMLElement | null
  readonly restoreFocus?: () => void
}

function SubmenuChevron() {
  return (
    <svg
      className='cx-sidebar-submenu-chevron'
      viewBox='0 0 12 12'
      fill='none'
      aria-hidden='true'
    >
      <path
        d='M4.5 2.75L7.75 6L4.5 9.25'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Resolve next menu item index for vertical roving menu navigation. */
export function nextMenuItemIndex(currentIndex: number, key: string, count: number): number | undefined {
  if (count <= 0) return undefined
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key === 'ArrowDown') return (currentIndex + 1) % count
  if (key === 'ArrowUp') return (currentIndex - 1 + count) % count
  return undefined
}

type Props = {
  readonly t: Copy
  readonly anchor: MoreMenuAnchor
  readonly groupMode: GroupMode
  readonly archivedOpen: boolean
  readonly archivedCount: number
  readonly showArchivedAction: boolean
  readonly focusView?: boolean
  readonly onToggleFocusView?: () => void
  readonly onClose: (restoreFocus: boolean, closedByHeaderTrigger?: boolean) => void
  readonly onSelectGroupMode: (mode: GroupMode) => void
  readonly onToggleArchived: () => void
  readonly onExpandAllSections?: () => void
  readonly onCollapseAllSections?: () => void
  readonly onOpenDisplayRules?: () => void
  readonly onRefreshList?: () => void
}

export function SidebarMoreMenu({
  t,
  anchor,
  groupMode,
  archivedOpen,
  archivedCount,
  showArchivedAction,
  focusView = false,
  onToggleFocusView,
  onClose,
  onSelectGroupMode,
  onToggleArchived,
  onExpandAllSections,
  onCollapseAllSections,
  onOpenDisplayRules,
  onRefreshList,
}: Props) {
  const menuRef = useRef<HTMLDivElement>(null)
  const submenuRef = useRef<HTMLDivElement>(null)
  const groupTriggerRef = useRef<HTMLButtonElement>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const hoverOpenedAtRef = useRef(0)
  const [groupSubmenuOpen, setGroupSubmenuOpen] = useState(false)
  const [focusSubmenuOnOpen, setFocusSubmenuOnOpen] = useState(false)

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== undefined) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }

  const openSubmenu = (focusChild = false, fromHover = false) => {
    clearCloseTimer()
    if (fromHover && !groupSubmenuOpen) {
      hoverOpenedAtRef.current = Date.now()
    }
    setFocusSubmenuOnOpen(focusChild)
    setGroupSubmenuOpen(true)
  }

  const scheduleCloseSubmenu = () => {
    clearCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = undefined
      setGroupSubmenuOpen(false)
      setFocusSubmenuOnOpen(false)
    }, SUBMENU_HOVER_CLOSE_MS)
  }

  useEffect(() => () => clearCloseTimer(), [])

  // Position primary menu aligned to the trigger's right edge, clamped inside the viewport.
  useLayoutEffect(() => {
    const panel = menuRef.current
    if (!panel) return
    const position = () => {
      const rect = panel.getBoundingClientRect()
      const vw = window.innerWidth || document.documentElement.clientWidth
      const vh = window.innerHeight || document.documentElement.clientHeight
      const desiredLeft = anchor.right - rect.width
      const left = Math.min(
        Math.max(VIEWPORT_EDGE, desiredLeft),
        Math.max(VIEWPORT_EDGE, vw - rect.width - VIEWPORT_EDGE),
      )
      const top = Math.min(
        Math.max(VIEWPORT_EDGE, anchor.top),
        Math.max(VIEWPORT_EDGE, vh - rect.height - VIEWPORT_EDGE),
      )
      panel.style.left = `${Math.round(left)}px`
      panel.style.top = `${Math.round(top)}px`
      panel.style.visibility = 'visible'
    }
    position()
    window.addEventListener('resize', position)
    return () => window.removeEventListener('resize', position)
  }, [anchor.right, anchor.top, showArchivedAction, archivedCount])

  // Position the grouping-mode submenu cleanly adjacent to the parent item, flipping if near viewport edges.
  useLayoutEffect(() => {
    if (!groupSubmenuOpen) return
    const submenu = submenuRef.current
    const parentTrigger = groupTriggerRef.current
    const parentMenu = menuRef.current
    if (!submenu || !parentTrigger || !parentMenu) return
    const positionSubmenu = () => {
      const triggerRect = parentTrigger.getBoundingClientRect()
      const menuRect = parentMenu.getBoundingClientRect()
      const subRect = submenu.getBoundingClientRect()
      const vw = window.innerWidth || document.documentElement.clientWidth
      const vh = window.innerHeight || document.documentElement.clientHeight
      const rightCandidate = menuRect.right + MENU_GAP
      const leftCandidate = menuRect.left - subRect.width - MENU_GAP
      const fitsRight = rightCandidate + subRect.width + VIEWPORT_EDGE <= vw
      const fitsLeft = leftCandidate >= VIEWPORT_EDGE
      const left = fitsRight
        ? rightCandidate
        : fitsLeft
        ? leftCandidate
        : Math.min(
          Math.max(VIEWPORT_EDGE, menuRect.left + 12),
          Math.max(VIEWPORT_EDGE, vw - subRect.width - VIEWPORT_EDGE),
        )
      const top = Math.min(
        Math.max(VIEWPORT_EDGE, triggerRect.top - 4),
        Math.max(VIEWPORT_EDGE, vh - subRect.height - VIEWPORT_EDGE),
      )
      submenu.style.left = `${Math.round(left)}px`
      submenu.style.top = `${Math.round(top)}px`
      submenu.style.visibility = 'visible'
    }
    positionSubmenu()
    window.addEventListener('resize', positionSubmenu)
    return () => window.removeEventListener('resize', positionSubmenu)
  }, [groupSubmenuOpen])

  useEffect(() => {
    if (!groupSubmenuOpen || !focusSubmenuOnOpen) return
    setFocusSubmenuOnOpen(false)
    requestAnimationFrame(() => {
      const checked = submenuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"][aria-checked="true"]',
      )
      const first = submenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]:not(:disabled)')
      ;(checked ?? first)?.focus()
    })
  }, [groupSubmenuOpen, focusSubmenuOnOpen])

  useEffect(() => {
    requestAnimationFrame(() => {
      groupTriggerRef.current?.focus()
    })
  }, [])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && (menuRef.current?.contains(target) || submenuRef.current?.contains(target))) return
      if (target && anchor.triggerEl?.contains(target)) {
        onClose(false, true)
        return
      }
      const clickedHeaderButton = target instanceof Element
        && target.closest('button') !== null
        && event.clientY <= anchor.top + 4
      onClose(false, clickedHeaderButton)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (groupSubmenuOpen) {
        setGroupSubmenuOpen(false)
        groupTriggerRef.current?.focus()
        return
      }
      onClose(true)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [anchor.top, anchor.triggerEl, groupSubmenuOpen, onClose])

  const activeGroupItem = GROUP_MODES.find(item => item.mode === groupMode) ?? GROUP_MODES[0]
  const currentGroupShortLabel = t(activeGroupItem.shortLabelKey)
  const hasSecondaryActions = Boolean(
    onExpandAllSections || onCollapseAllSections || onOpenDisplayRules || onRefreshList,
  )

  const handleMainMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > [role^="menuitem"]:not(:disabled)'),
    )
    const idx = items.indexOf(document.activeElement as HTMLButtonElement)
    const nextIdx = nextMenuItemIndex(idx >= 0 ? idx : 0, event.key, items.length)
    if (nextIdx !== undefined) {
      event.preventDefault()
      items[nextIdx]?.focus()
    }
  }

  const handleSubmenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      setGroupSubmenuOpen(false)
      groupTriggerRef.current?.focus()
      return
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]:not(:disabled)'),
    )
    const idx = items.indexOf(document.activeElement as HTMLButtonElement)
    const nextIdx = nextMenuItemIndex(idx >= 0 ? idx : 0, event.key, items.length)
    if (nextIdx !== undefined) {
      event.preventDefault()
      items[nextIdx]?.focus()
    }
  }

  return (
    <OverlayPortal sourceEl={anchor.triggerEl}>
      <div
        ref={menuRef}
        className='cx-sidebar-more-popover'
        role='menu'
        aria-label={t('more.actions')}
        data-more-menu='true'
        onKeyDown={handleMainMenuKeyDown}
      >
        <button
          ref={groupTriggerRef}
          type='button'
          role='menuitem'
          className='cx-composer-menu-item cx-sidebar-more-item cx-sidebar-group-trigger'
          data-submenu-trigger='group-mode'
          aria-haspopup='menu'
          aria-expanded={groupSubmenuOpen}
          onMouseEnter={() => openSubmenu(false, true)}
          onMouseLeave={scheduleCloseSubmenu}
          onClick={() => {
            clearCloseTimer()
            if (!groupSubmenuOpen) {
              setGroupSubmenuOpen(true)
              return
            }
            if (Date.now() - hoverOpenedAtRef.current < 350) {
              return
            }
            setGroupSubmenuOpen(false)
          }}
          onKeyDown={event => {
            if (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              event.stopPropagation()
              openSubmenu(true)
            }
          }}
        >
          <span className='cx-btn-content'>
            <Icon name='host:layers' className='cx-menu-icon' aria-hidden='true' />
            <span>{t('group.mode.menu')}</span>
          </span>
          <span className='cx-sidebar-more-trailing'>
            <span className='cx-sidebar-more-hint'>{currentGroupShortLabel}</span>
            <SubmenuChevron />
          </span>
        </button>

        {onToggleFocusView && (
          <button
            type='button'
            role='menuitemcheckbox'
            aria-checked={focusView}
            className='cx-composer-menu-item cx-sidebar-more-item'
            data-more-action='focus-view'
            onMouseEnter={scheduleCloseSubmenu}
            onClick={() => {
              onClose(false)
              onToggleFocusView()
            }}
          >
            <span className='cx-btn-content'>
              <Icon name='host:fit' className='cx-menu-icon' aria-hidden='true' />
              <span>{t('focus.view.toggle')}</span>
            </span>
            <span className='cx-sidebar-more-trailing'>
              {focusView && <SelectedCheck />}
            </span>
          </button>
        )}

        {showArchivedAction && (
          <button
            type='button'
            role='menuitemcheckbox'
            aria-checked={archivedOpen}
            className='cx-composer-menu-item cx-sidebar-more-item'
            data-more-action='archived'
            onMouseEnter={scheduleCloseSubmenu}
            onClick={() => {
              onClose(false)
              onToggleArchived()
            }}
          >
            <span className='cx-btn-content'>
              <Icon name='host:archive' className='cx-menu-icon' aria-hidden='true' />
              <span>{t('archived.list')}</span>
            </span>
            <span className='cx-sidebar-more-trailing'>
              {archivedCount > 0 && <span className='cx-sidebar-more-count'>{archivedCount}</span>}
              {archivedOpen && <SelectedCheck />}
            </span>
          </button>
        )}

        {hasSecondaryActions && <div className='cx-card-menu-sep' role='separator' />}

        {onExpandAllSections && (
          <button
            type='button'
            role='menuitem'
            className='cx-composer-menu-item'
            data-more-action='expand-all'
            onMouseEnter={scheduleCloseSubmenu}
            onClick={() => {
              onClose(false)
              onExpandAllSections()
            }}
          >
            <span className='cx-btn-content'>
              <Icon name='host:folder-open' className='cx-menu-icon' aria-hidden='true' />
              <span>{t('groups.expand.all')}</span>
            </span>
          </button>
        )}

        {onCollapseAllSections && (
          <button
            type='button'
            role='menuitem'
            className='cx-composer-menu-item'
            data-more-action='collapse-all'
            onMouseEnter={scheduleCloseSubmenu}
            onClick={() => {
              onClose(false)
              onCollapseAllSections()
            }}
          >
            <span className='cx-btn-content'>
              <Icon name='host:folder' className='cx-menu-icon' aria-hidden='true' />
              <span>{t('groups.collapse.all')}</span>
            </span>
          </button>
        )}

        {onOpenDisplayRules && (
          <button
            type='button'
            role='menuitem'
            className='cx-composer-menu-item'
            data-more-action='display-rules'
            onMouseEnter={scheduleCloseSubmenu}
            onClick={() => {
              onClose(false)
              onOpenDisplayRules()
            }}
          >
            <span className='cx-btn-content'>
              <Icon name='host:settings' className='cx-menu-icon' aria-hidden='true' />
              <span>{t('rules.open')}</span>
            </span>
          </button>
        )}

        {onRefreshList && (
          <button
            type='button'
            role='menuitem'
            className='cx-composer-menu-item'
            data-more-action='refresh'
            onMouseEnter={scheduleCloseSubmenu}
            onClick={() => {
              onClose(false)
              onRefreshList()
            }}
          >
            <span className='cx-btn-content'>
              <svg
                className='cx-menu-icon'
                width='16'
                height='16'
                viewBox='0 0 16 16'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.5'
                strokeLinecap='round'
                strokeLinejoin='round'
                aria-hidden='true'
              >
                <path d='M13.5 8a5.5 5.5 0 1 1-1.35-3.6' />
                <path d='M13.5 2.75v2.75h-2.75' />
              </svg>
              <span>{t('refresh.list')}</span>
            </span>
          </button>
        )}
      </div>

      {groupSubmenuOpen && (
        <div
          ref={submenuRef}
          className='cx-sidebar-more-popover cx-sidebar-more-submenu'
          role='menu'
          aria-label={t('group.mode.menu')}
          data-more-submenu='group-mode'
          onMouseEnter={clearCloseTimer}
          onMouseLeave={scheduleCloseSubmenu}
          onKeyDown={handleSubmenuKeyDown}
        >
          {GROUP_MODES.map(item => {
            const active = !archivedOpen && groupMode === item.mode
            return (
              <button
                key={item.mode}
                type='button'
                role='menuitemradio'
                aria-checked={active}
                className='cx-composer-menu-item cx-sidebar-more-item'
                data-group-mode={item.mode}
                onClick={() => {
                  onClose(false)
                  onSelectGroupMode(item.mode)
                }}
              >
                <span className='cx-btn-content'>
                  <Icon name={item.icon} className='cx-menu-icon' aria-hidden='true' />
                  <span>{t(item.shortLabelKey)}</span>
                </span>
                {active && <SelectedCheck />}
              </button>
            )
          })}
        </div>
      )}
    </OverlayPortal>
  )
}
