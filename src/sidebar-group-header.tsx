import { type ReactNode, type RefObject, useRef } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { SectionChevron } from './brand-icons.js'
import type { Copy } from './locales.js'
import type { ConversationSection } from './organization.js'
import {
  type CreateChatIntent,
  resolveGroupNewChatIntent,
  resolveGroupNewChatLabel,
  shouldShowGroupHeaderActions,
} from './sidebar-group-actions.js'

export type GroupMoreMenuTrigger = {
  readonly section: ConversationSection
  readonly x: number
  readonly y: number
  readonly align?: 'start' | 'end'
  readonly triggerEl?: HTMLElement | null
  readonly restoreFocus?: () => void
}

type Props = {
  readonly t: Copy
  readonly section: ConversationSection
  readonly icon: ReactNode
  readonly canCreate: boolean
  readonly busy: boolean
  readonly isMenuOpen: boolean
  readonly isRenaming?: boolean
  readonly renameDraft?: string
  readonly renameInputRef?: RefObject<HTMLInputElement | null>
  readonly onRenameDraftChange?: (next: string) => void
  readonly onSubmitRename?: (groupId: string) => void
  readonly onCancelRename?: () => void
  readonly onToggleSection: (section: ConversationSection) => void
  readonly onOpenCreate: (intent?: CreateChatIntent) => void
  readonly onOpenContextMenu: (trigger: GroupMoreMenuTrigger) => void
  readonly onToggleMoreMenu: (trigger: GroupMoreMenuTrigger) => void
}

export function SidebarGroupHeader({
  t,
  section,
  icon,
  canCreate,
  busy,
  isMenuOpen,
  isRenaming = false,
  renameDraft = '',
  renameInputRef,
  onRenameDraftChange,
  onSubmitRename,
  onCancelRename,
  onToggleSection,
  onOpenCreate,
  onOpenContextMenu,
  onToggleMoreMenu,
}: Props) {
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const showActions = !isRenaming && shouldShowGroupHeaderActions(section)
  const newChatIntent = showActions && canCreate ? resolveGroupNewChatIntent(section) : undefined
  const showNewChat = newChatIntent !== undefined
  const actionCount = showActions ? (showNewChat ? 2 : 1) : 0
  const newChatLabel = showNewChat ? resolveGroupNewChatLabel(section, t) : ''

  return (
    <div
      className='cx-group-header'
      data-has-actions={showActions ? 'true' : undefined}
      data-action-count={actionCount > 0 ? actionCount : undefined}
      data-menu-open={isMenuOpen ? 'true' : undefined}
      onContextMenu={event => {
        if (event.shiftKey) return
        if (event.target instanceof Element && event.target.closest('input, textarea')) return
        event.preventDefault()
        event.stopPropagation()
        onOpenContextMenu({
          section,
          x: event.clientX,
          y: event.clientY,
          align: 'start',
        })
      }}
    >
      {isRenaming && section.groupId
        ? (
          <div className='cx-group-rename-row'>
            <input
              ref={renameInputRef}
              className='cx-inline-text-input'
              aria-label={t('group.rename')}
              maxLength={48}
              value={renameDraft}
              onChange={e => onRenameDraftChange?.(e.currentTarget.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  onSubmitRename?.(section.groupId!)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  onCancelRename?.()
                }
              }}
            />
            <Button
              variant='secondary'
              disabled={!renameDraft.trim()}
              onClick={() => onSubmitRename?.(section.groupId!)}
            >
              {t('group.save')}
            </Button>
          </div>
        )
        : (
          <>
            <button
              type='button'
              className='cx-group-toggle'
              aria-expanded={!section.collapsed}
              aria-label={section.label}
              title={section.projectPath ? `${section.label} · ${section.projectPath}` : section.label}
              onClick={() => onToggleSection(section)}
            >
              <span className='cx-group-icon-slot' aria-hidden='true'>
                {icon}
              </span>
              <span className='cx-group-heading'>
                <span className='cx-group-title'>{section.label}</span>
                <SectionChevron collapsed={section.collapsed} />
              </span>
            </button>
            {showActions && (
              <div
                className='cx-group-header-actions'
                role='group'
                aria-label={t('group.actions')}
                data-open={isMenuOpen ? 'true' : undefined}
              >
                {showNewChat && (
                  <button
                    type='button'
                    className='cx-group-action-btn cx-group-action-new-chat'
                    data-group-action='new-chat'
                    disabled={busy}
                    aria-label={newChatLabel}
                    title={newChatLabel}
                    onPointerDown={event => event.stopPropagation()}
                    onClick={event => {
                      event.stopPropagation()
                      onOpenCreate(newChatIntent)
                    }}
                  >
                    <Icon name='host:new' className='cx-row-action-icon' aria-hidden='true' />
                  </button>
                )}
                <button
                  ref={moreBtnRef}
                  type='button'
                  className='cx-group-action-btn cx-group-action-more'
                  data-group-action='more'
                  aria-label={`${t('group.actions')}: ${section.label}`}
                  title={t('group.actions')}
                  aria-haspopup='menu'
                  aria-expanded={isMenuOpen}
                  onPointerDown={event => event.stopPropagation()}
                  onClick={event => {
                    event.stopPropagation()
                    const rect = event.currentTarget.getBoundingClientRect()
                    onToggleMoreMenu({
                      section,
                      x: rect.right,
                      y: rect.bottom + 4,
                      align: 'end',
                      triggerEl: event.currentTarget,
                      restoreFocus: () => moreBtnRef.current?.focus(),
                    })
                  }}
                >
                  <Icon name='host:more' className='cx-row-action-icon' aria-hidden='true' />
                </button>
              </div>
            )}
          </>
        )}
    </div>
  )
}
