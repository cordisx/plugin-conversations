import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { ContextMenuSubmenu } from './context-menu-submenu.js'
import type { Copy } from './locales.js'
import { type ConversationSection, PROJECT_UNASSIGNED_SECTION_ID } from './organization.js'
import {
  createSidebarRuleId,
  isNonHideableSection,
  MAX_SIDEBAR_RULES,
  type SidebarRule,
  type SidebarRulesState,
} from './organization-hidden-rules.js'
import { OverlayPortal } from './overlay-portal.js'
import { nextMenuItemIndex } from './sidebar-more-menu.js'

const VIEWPORT_EDGE = 8

export type SidebarContextMenuState =
  | {
    readonly kind: 'blank'
    readonly x: number
    readonly y: number
  }
  | {
    readonly kind: 'group'
    readonly x: number
    readonly y: number
    readonly section: ConversationSection
    readonly align?: 'start' | 'end'
    readonly triggerEl?: HTMLElement | null
    readonly restoreFocus?: () => void
  }

type Props = {
  readonly t: Copy
  readonly state: SidebarContextMenuState
  readonly canCreate: boolean
  readonly busy: boolean
  readonly onClose: (restoreFocus?: boolean) => void
  readonly onOpenCreate: () => void
  readonly onCreateGroup?: (name: string) => void
  readonly onToggleSectionCollapsed: (sectionId: string) => void
  readonly onStartRenameGroup?: (groupId: string, currentLabel: string) => void
  readonly onDeleteGroup?: (groupId: string) => void
  readonly isProjectPinned?: (sectionId: string) => boolean
  readonly onToggleProjectPin?: (sectionId: string) => void
  readonly onHideGroup: (groupLabel: string) => void
  readonly onUnhideAllInSection?: (section: ConversationSection) => void
  readonly rulesMode?: 'blacklist' | 'whitelist'
  readonly isGroupWhitelisted?: (groupLabel: string) => boolean
  readonly sidebarRules?: readonly SidebarRule[]
  readonly onQuickAddActivityRule?: (
    section: ConversationSection,
    match: 'within_days' | 'older_than_days',
    days: number,
    action: 'only' | 'subgroup',
  ) => void
  readonly onExpandAllSections?: () => void
  readonly onCollapseAllSections?: () => void
  readonly onOpenDisplayRules: (scope?: string) => void
  readonly onRefreshList?: () => void
}

export function addQuickActivityRuleToState(
  current: SidebarRulesState,
  section: ConversationSection,
  match: 'within_days' | 'older_than_days',
  days: number,
  action: 'only' | 'subgroup',
): SidebarRulesState | undefined {
  if (isNonHideableSection(section)) return undefined
  const pattern = String(days)
  const existing = current.rules.find(
    r =>
      r.scope === section.id
      && r.target === 'activity'
      && r.match === match
      && r.action === action
      && r.pattern.trim() === pattern,
  )
  if (existing) {
    if (existing.enabled) return undefined
    return {
      mode: current.mode,
      rules: current.rules.map(r => (r.id === existing.id ? { ...r, enabled: true } : r)),
    }
  }
  if (current.rules.length >= MAX_SIDEBAR_RULES) return undefined
  return {
    mode: current.mode,
    rules: [
      ...current.rules,
      { id: createSidebarRuleId(), enabled: true, scope: section.id, target: 'activity', match, pattern, action },
    ],
  }
}

export function SidebarContextMenu({
  t,
  state,
  canCreate,
  busy,
  onClose,
  onOpenCreate,
  onCreateGroup,
  onToggleSectionCollapsed,
  onStartRenameGroup,
  onDeleteGroup,
  isProjectPinned,
  onToggleProjectPin,
  onHideGroup,
  onUnhideAllInSection,
  rulesMode = 'blacklist',
  isGroupWhitelisted,
  sidebarRules = [],
  onQuickAddActivityRule,
  onExpandAllSections,
  onCollapseAllSections,
  onOpenDisplayRules,
  onRefreshList,
}: Props) {
  const panelRef = useRef<HTMLDivElement>(null)
  const newGroupInputRef = useRef<HTMLInputElement>(null)
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [groupDraft, setGroupDraft] = useState('')
  const [activeSubmenu, setActiveSubmenu] = useState<string | null>(null)

  const anchorAlign = state.kind === 'group' ? state.align : undefined
  const triggerEl = state.kind === 'group' ? state.triggerEl : undefined

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const position = () => {
      const rect = panel.getBoundingClientRect()
      const vw = window.innerWidth || document.documentElement.clientWidth
      const vh = window.innerHeight || document.documentElement.clientHeight
      const desiredLeft = anchorAlign === 'end' ? state.x - rect.width : state.x
      const left = Math.min(
        Math.max(VIEWPORT_EDGE, desiredLeft),
        Math.max(VIEWPORT_EDGE, vw - rect.width - VIEWPORT_EDGE),
      )
      const top = Math.min(Math.max(VIEWPORT_EDGE, state.y), Math.max(VIEWPORT_EDGE, vh - rect.height - VIEWPORT_EDGE))
      panel.style.left = `${Math.round(left)}px`
      panel.style.top = `${Math.round(top)}px`
      panel.style.visibility = 'visible'
    }
    position()
    window.addEventListener('resize', position)
    return () => window.removeEventListener('resize', position)
  }, [state.x, state.y, state.kind, anchorAlign, creatingGroup])

  useEffect(() => {
    if (creatingGroup) {
      requestAnimationFrame(() => newGroupInputRef.current?.focus())
      return
    }
    requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus()
    })
  }, [creatingGroup, state.kind])

  useEffect(() => {
    setActiveSubmenu(null)
  }, [creatingGroup])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (target?.closest?.('[data-context-submenu-panel="true"]')) return
      if (triggerEl && triggerEl.contains(target as Node)) return
      if (panelRef.current && !panelRef.current.contains(target as Node)) {
        onClose(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (creatingGroup) {
        setCreatingGroup(false)
        setGroupDraft('')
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
  }, [creatingGroup, onClose, triggerEl])

  const submitCreateGroup = () => {
    const clean = groupDraft.trim()
    if (!clean || !onCreateGroup) return
    onCreateGroup(clean)
    onClose()
  }

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (creatingGroup) return
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
    )
    const idx = items.indexOf(document.activeElement as HTMLButtonElement)
    const nextIdx = nextMenuItemIndex(idx >= 0 ? idx : 0, event.key, items.length)
    if (nextIdx !== undefined) {
      event.preventDefault()
      items[nextIdx]?.focus()
    }
  }

  return (
    <OverlayPortal sourceEl={triggerEl}>
      <div
        ref={panelRef}
        className='cx-card-menu cx-sidebar-context-menu'
        role='menu'
        aria-label={t('sidebar.context.menu')}
        data-sidebar-context-menu={state.kind}
        onKeyDown={handleMenuKeyDown}
      >
        {creatingGroup
          ? (
            <form
              className='cx-menu-inline-form'
              style={{ padding: '4px' }}
              onSubmit={event => {
                event.preventDefault()
                submitCreateGroup()
              }}
            >
              <input
                ref={newGroupInputRef}
                type='text'
                className='cx-inline-text-input'
                maxLength={48}
                placeholder={t('group.name.placeholder')}
                aria-label={t('group.name.placeholder')}
                value={groupDraft}
                onChange={e => setGroupDraft(e.currentTarget.value)}
              />
              <Button type='submit' variant='primary' disabled={!groupDraft.trim()}>
                {t('group.create.confirm')}
              </Button>
            </form>
          )
          : state.kind === 'blank'
          ? (
            <>
              {canCreate && (
                <button
                  type='button'
                  role='menuitem'
                  className='cx-card-menu-item'
                  data-context-action='new-chat'
                  disabled={busy}
                  onClick={() => {
                    onClose()
                    onOpenCreate()
                  }}
                >
                  <Icon name='create' className='cx-menu-icon' aria-hidden='true' />
                  <span className='cx-card-menu-label'>{t('new.chat')}</span>
                </button>
              )}
              {onCreateGroup && (
                <button
                  type='button'
                  role='menuitem'
                  className='cx-card-menu-item'
                  data-context-action='new-group'
                  onClick={() => setCreatingGroup(true)}
                >
                  <Icon name='host:folder' className='cx-menu-icon' aria-hidden='true' />
                  <span className='cx-card-menu-label'>{t('group.new')}</span>
                </button>
              )}
              {(canCreate || onCreateGroup) && (onExpandAllSections || onCollapseAllSections) && (
                <div className='cx-card-menu-sep' role='separator' />
              )}
              {onExpandAllSections && (
                <button
                  type='button'
                  role='menuitem'
                  className='cx-card-menu-item'
                  data-context-action='expand-all'
                  onClick={() => {
                    onClose()
                    onExpandAllSections()
                  }}
                >
                  <Icon name='host:folder-open' className='cx-menu-icon' aria-hidden='true' />
                  <span className='cx-card-menu-label'>{t('groups.expand.all')}</span>
                </button>
              )}
              {onCollapseAllSections && (
                <button
                  type='button'
                  role='menuitem'
                  className='cx-card-menu-item'
                  data-context-action='collapse-all'
                  onClick={() => {
                    onClose()
                    onCollapseAllSections()
                  }}
                >
                  <Icon name='host:folder' className='cx-menu-icon' aria-hidden='true' />
                  <span className='cx-card-menu-label'>{t('groups.collapse.all')}</span>
                </button>
              )}
              <div className='cx-card-menu-sep' role='separator' />
              <button
                type='button'
                role='menuitem'
                className='cx-card-menu-item'
                data-context-action='display-rules'
                onClick={() => {
                  onClose()
                  onOpenDisplayRules()
                }}
              >
                <Icon name='host:settings' className='cx-menu-icon' aria-hidden='true' />
                <span className='cx-card-menu-label'>{t('rules.open')}</span>
              </button>
              {onRefreshList && (
                <button
                  type='button'
                  role='menuitem'
                  className='cx-card-menu-item'
                  data-context-action='refresh'
                  onClick={() => {
                    onClose()
                    onRefreshList()
                  }}
                >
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
                  <span className='cx-card-menu-label'>{t('refresh.list')}</span>
                </button>
              )}
            </>
          )
          : (() => {
            const hasFoldSubmenu = Boolean(onExpandAllSections || onCollapseAllSections)
            const canRenameCustom = Boolean(
              state.section.kind === 'custom' && state.section.groupId && onStartRenameGroup,
            )
            const canDeleteCustom = Boolean(state.section.kind === 'custom' && state.section.groupId && onDeleteGroup)
            const manageActionCount = Number(Boolean(onCreateGroup)) + Number(canRenameCustom) + Number(canDeleteCustom)

            const toggleGroupItem = (
              <button
                type='button'
                role='menuitem'
                className='cx-card-menu-item'
                data-context-action='toggle-group'
                onMouseEnter={hasFoldSubmenu ? undefined : () => setActiveSubmenu(null)}
                onClick={() => {
                  onClose()
                  onToggleSectionCollapsed(state.section.id)
                }}
              >
                <Icon
                  name={state.section.collapsed ? 'host:folder-open' : 'host:folder'}
                  className='cx-menu-icon'
                  aria-hidden='true'
                />
                <span className='cx-card-menu-label'>
                  {state.section.collapsed ? t('group.expand.one') : t('group.collapse.one')}
                </span>
              </button>
            )

            const newGroupItem = onCreateGroup
              ? (
                <button
                  type='button'
                  role='menuitem'
                  className='cx-card-menu-item'
                  data-context-action='new-group'
                  onMouseEnter={manageActionCount >= 2 ? undefined : () => setActiveSubmenu(null)}
                  onClick={() => {
                    setActiveSubmenu(null)
                    setCreatingGroup(true)
                  }}
                >
                  <Icon name='host:layers' className='cx-menu-icon' aria-hidden='true' />
                  <span className='cx-card-menu-label'>{t('group.new')}</span>
                </button>
              )
              : null

            const renameGroupItem = canRenameCustom
              ? (
                <button
                  type='button'
                  role='menuitem'
                  className='cx-card-menu-item'
                  data-context-action='rename-group'
                  onMouseEnter={manageActionCount >= 2 ? undefined : () => setActiveSubmenu(null)}
                  onClick={() => {
                    const groupId = state.section.groupId!
                    const label = state.section.label
                    onClose()
                    onStartRenameGroup!(groupId, label)
                  }}
                >
                  <Icon name='host:edit' className='cx-menu-icon' aria-hidden='true' />
                  <span className='cx-card-menu-label'>{t('group.rename')}</span>
                </button>
              )
              : null

            const deleteGroupItem = canDeleteCustom
              ? (
                <button
                  type='button'
                  role='menuitem'
                  className='cx-card-menu-item cx-menu-item-danger'
                  data-context-action='delete-group'
                  onMouseEnter={manageActionCount >= 2 ? undefined : () => setActiveSubmenu(null)}
                  onClick={() => {
                    const groupId = state.section.groupId!
                    onClose()
                    onDeleteGroup!(groupId)
                  }}
                >
                  <Icon name='host:delete' className='cx-menu-icon' aria-hidden='true' />
                  <span className='cx-card-menu-label'>{t('group.delete')}</span>
                </button>
              )
              : null

            const canHideGroup = !isNonHideableSection(state.section)
            const hasUnhideAll = Boolean(onUnhideAllInSection && (state.section.hiddenItems?.length ?? 0) > 0)
            const hasQuickActivity = Boolean(canHideGroup && onQuickAddActivityRule)
            const hasWithin7Only = hasQuickActivity && sidebarRules.some(
              r =>
                r.enabled
                && r.scope === state.section.id
                && r.target === 'activity'
                && r.match === 'within_days'
                && r.pattern.trim() === '7'
                && r.action === 'only',
            )
            const hasOlder7Subgroup = hasQuickActivity && sidebarRules.some(
              r =>
                r.enabled
                && r.scope === state.section.id
                && r.target === 'activity'
                && r.match === 'older_than_days'
                && r.pattern.trim() === '7'
                && r.action === 'subgroup',
            )
            const visibilityActionCount = Number(canHideGroup) + Number(hasUnhideAll)
              + (hasQuickActivity ? 2 : 0) + 1

            const displayRulesItem = (
              <button
                type='button'
                role='menuitem'
                className='cx-card-menu-item'
                data-context-action='display-rules'
                onMouseEnter={visibilityActionCount >= 2 ? undefined : () => setActiveSubmenu(null)}
                onClick={() => {
                  const targetScope = state.section.kind !== 'project-root' ? state.section.id : undefined
                  onClose()
                  onOpenDisplayRules(targetScope)
                }}
              >
                <Icon name='host:filter' className='cx-menu-icon' aria-hidden='true' />
                <span className='cx-card-menu-label'>{t('rules.manage.unified')}</span>
              </button>
            )

            return (
              <>
                {state.section.kind === 'project'
                  && state.section.id !== PROJECT_UNASSIGNED_SECTION_ID
                  && onToggleProjectPin && (() => {
                    const pinned = Boolean(isProjectPinned?.(state.section.id))
                    return (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        data-context-action={pinned ? 'unpin-project' : 'pin-project'}
                        onMouseEnter={() => setActiveSubmenu(null)}
                        onClick={() => {
                          const sectionId = state.section.id
                          onClose()
                          onToggleProjectPin(sectionId)
                        }}
                      >
                        <Icon name={pinned ? 'host:pinned' : 'host:pin'} className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>
                          {pinned ? t('group.unpin.project') : t('group.pin.project')}
                        </span>
                      </button>
                    )
                  })()}
                {hasFoldSubmenu
                  ? (
                    <ContextMenuSubmenu
                      id='group-fold'
                      activeId={activeSubmenu}
                      onActiveChange={setActiveSubmenu}
                      menuContainer={panelRef.current}
                      icon={state.section.collapsed ? 'host:folder-open' : 'host:folder'}
                      label={t('group.fold.menu')}
                      actionAttr='data-context-action'
                      actionValue='group-fold-submenu'
                      sourceEl={triggerEl}
                    >
                      {toggleGroupItem}
                      <div className='cx-card-menu-sep' role='separator' />
                      {onExpandAllSections && (
                        <button
                          type='button'
                          role='menuitem'
                          className='cx-card-menu-item'
                          data-context-action='expand-all'
                          onClick={() => {
                            onClose()
                            onExpandAllSections()
                          }}
                        >
                          <Icon name='host:folder-open' className='cx-menu-icon' aria-hidden='true' />
                          <span className='cx-card-menu-label'>{t('groups.expand.all')}</span>
                        </button>
                      )}
                      {onCollapseAllSections && (
                        <button
                          type='button'
                          role='menuitem'
                          className='cx-card-menu-item'
                          data-context-action='collapse-all'
                          onClick={() => {
                            onClose()
                            onCollapseAllSections()
                          }}
                        >
                          <Icon name='host:folder' className='cx-menu-icon' aria-hidden='true' />
                          <span className='cx-card-menu-label'>{t('groups.collapse.all')}</span>
                        </button>
                      )}
                    </ContextMenuSubmenu>
                  )
                  : toggleGroupItem}
                {visibilityActionCount >= 2
                  ? (
                    <ContextMenuSubmenu
                      id='group-visibility'
                      activeId={activeSubmenu}
                      onActiveChange={setActiveSubmenu}
                      menuContainer={panelRef.current}
                      icon='host:eye-off'
                      label={t('group.visibility.menu')}
                      actionAttr='data-context-action'
                      actionValue='group-visibility-submenu'
                      sourceEl={triggerEl}
                    >
                      {canHideGroup && (
                        <button
                          type='button'
                          role='menuitem'
                          className='cx-card-menu-item'
                          data-context-action='hide-group'
                          onClick={() => {
                            onClose()
                            onHideGroup(state.section.label)
                          }}
                        >
                          <Icon
                            name={rulesMode === 'whitelist' ? 'host:layers' : 'host:eye-off'}
                            className='cx-menu-icon'
                            aria-hidden='true'
                          />
                          <span className='cx-card-menu-label'>
                            {rulesMode === 'whitelist'
                              ? (isGroupWhitelisted?.(state.section.label)
                                ? t('rules.whitelist.remove.group')
                                : t('rules.whitelist.add.group'))
                              : t('group.hide.one')}
                          </span>
                        </button>
                      )}
                      {hasUnhideAll && onUnhideAllInSection && (
                        <button
                          type='button'
                          role='menuitem'
                          className='cx-card-menu-item'
                          data-context-action='unhide-all-in-section'
                          onClick={() => {
                            const target = state.section
                            onClose()
                            onUnhideAllInSection(target)
                          }}
                        >
                          <Icon name='host:eye' className='cx-menu-icon' aria-hidden='true' />
                          <span className='cx-card-menu-label'>{t('group.hidden.unhide.all')}</span>
                        </button>
                      )}
                      {hasQuickActivity && onQuickAddActivityRule && (
                        <>
                          <div className='cx-card-menu-sep' role='separator' />
                          <button
                            type='button'
                            role='menuitem'
                            className='cx-card-menu-item'
                            data-context-action='quick-activity-within-7'
                            data-rule-applied={hasWithin7Only ? 'true' : undefined}
                            disabled={hasWithin7Only}
                            onClick={() => {
                              const sec = state.section
                              onClose()
                              onQuickAddActivityRule(sec, 'within_days', 7, 'only')
                            }}
                          >
                            <Icon
                              name={hasWithin7Only ? 'success' : 'host:clock'}
                              className='cx-menu-icon'
                              aria-hidden='true'
                            />
                            <span className='cx-card-menu-label'>{t('group.rules.quick.within7')}</span>
                          </button>
                          <button
                            type='button'
                            role='menuitem'
                            className='cx-card-menu-item'
                            data-context-action='quick-activity-older-7'
                            data-rule-applied={hasOlder7Subgroup ? 'true' : undefined}
                            disabled={hasOlder7Subgroup}
                            onClick={() => {
                              const sec = state.section
                              onClose()
                              onQuickAddActivityRule(sec, 'older_than_days', 7, 'subgroup')
                            }}
                          >
                            <Icon
                              name={hasOlder7Subgroup ? 'success' : 'host:history'}
                              className='cx-menu-icon'
                              aria-hidden='true'
                            />
                            <span className='cx-card-menu-label'>{t('group.rules.quick.older7')}</span>
                          </button>
                        </>
                      )}
                      <div className='cx-card-menu-sep' role='separator' />
                      {displayRulesItem}
                    </ContextMenuSubmenu>
                  )
                  : displayRulesItem}
                {manageActionCount >= 2
                  ? (
                    <>
                      <div className='cx-card-menu-sep' role='separator' />
                      <ContextMenuSubmenu
                        id='group-manage'
                        activeId={activeSubmenu}
                        onActiveChange={setActiveSubmenu}
                        menuContainer={panelRef.current}
                        icon='host:layers'
                        label={t('group.manage.menu')}
                        actionAttr='data-context-action'
                        actionValue='group-manage-submenu'
                        sourceEl={triggerEl}
                      >
                        {newGroupItem}
                        {renameGroupItem}
                        {deleteGroupItem}
                      </ContextMenuSubmenu>
                    </>
                  )
                  : manageActionCount === 1
                  ? (
                    <>
                      <div className='cx-card-menu-sep' role='separator' />
                      {newGroupItem ?? renameGroupItem ?? deleteGroupItem}
                    </>
                  )
                  : null}
              </>
            )
          })()}
      </div>
    </OverlayPortal>
  )
}
