import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon, type IconProps, SearchField } from 'cordisx/ui'
import type { Copy } from './locales.js'
import type { GroupMode } from './organization.js'
import './list-toolbar.css'

export const GROUP_MODES = [
  { mode: 'custom', labelKey: 'group.mode.custom', shortLabelKey: 'group.mode.custom.short', icon: 'host:layers' },
  { mode: 'model', labelKey: 'group.mode.model', shortLabelKey: 'group.mode.model.short', icon: 'host:chat' },
  { mode: 'runtime', labelKey: 'group.mode.runtime', shortLabelKey: 'group.mode.runtime.short', icon: 'runtime' },
  { mode: 'tag', labelKey: 'group.mode.tag', shortLabelKey: 'group.mode.tag.short', icon: 'host:tags' },
] as const satisfies readonly {
  readonly mode: GroupMode
  readonly labelKey: Parameters<Copy>[0]
  readonly shortLabelKey: Parameters<Copy>[0]
  readonly icon: IconProps['name']
}[]

/** Decide uniformly whether all group tabs must switch to icon-only mode based on real container geometry. */
export function shouldUseCompactGroupTabs(input: {
  readonly toolbarWidth: number
  readonly paddingInline: number
  readonly actionsWidth: number
  readonly tabsFullWidth: number
  readonly gap: number
}): boolean {
  const { toolbarWidth, paddingInline, actionsWidth, tabsFullWidth, gap } = input
  if (toolbarWidth <= 0 || tabsFullWidth <= 0) return true
  const available = toolbarWidth - paddingInline - actionsWidth - gap
  return Math.ceil(tabsFullWidth) > Math.floor(available)
}

/** Resolve next group mode index for roving tablist keyboard navigation. */
export function nextGroupTabIndex(currentIndex: number, key: string, count: number): number | undefined {
  if (count <= 0) return undefined
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key === 'ArrowRight') return (currentIndex + 1) % count
  if (key === 'ArrowLeft') return (currentIndex - 1 + count) % count
  return undefined
}

type Props = {
  readonly t: Copy
  readonly groupMode: GroupMode
  readonly onGroupModeChange: (mode: GroupMode) => void
  readonly searchOpen: boolean
  readonly onSearchOpenChange: (open: boolean) => void
  readonly filter: string
  readonly onFilterChange: (next: string) => void
  readonly onSearchSubmit: () => void
  readonly archivedCount: number
  readonly archivedOpen: boolean
  readonly onArchivedOpenChange: (open: boolean) => void
  readonly creatingGroup: boolean
  readonly onCreatingGroupChange: (open: boolean) => void
  readonly newGroupName: string
  readonly onNewGroupNameChange: (name: string) => void
  readonly onSubmitNewGroup: () => void
  readonly busy: boolean
  readonly canCreate: boolean
  readonly canTaskControl: boolean
  readonly headerActionsHosted?: boolean
  readonly showInlineCollapse: boolean
  readonly onOpenCreate: () => void
  readonly onCollapseList?: () => void
}

export function ListToolbar({
  t,
  groupMode,
  onGroupModeChange,
  searchOpen,
  onSearchOpenChange,
  filter,
  onFilterChange,
  onSearchSubmit,
  archivedCount,
  archivedOpen,
  onArchivedOpenChange,
  creatingGroup,
  onCreatingGroupChange,
  newGroupName,
  onNewGroupNameChange,
  onSubmitNewGroup,
  busy,
  canCreate,
  canTaskControl,
  headerActionsHosted = false,
  showInlineCollapse,
  onOpenCreate,
  onCollapseList,
}: Props) {
  const toolbarRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const measureTabsRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const searchPanelRef = useRef<HTMLDivElement>(null)
  const searchToggleWrapRef = useRef<HTMLSpanElement>(null)
  const newGroupInputRef = useRef<HTMLInputElement>(null)
  const [compactTabs, setCompactTabs] = useState(true)

  useEffect(() => {
    if (!searchOpen) return
    requestAnimationFrame(() => {
      searchPanelRef.current?.querySelector<HTMLInputElement>('input')?.focus()
    })
  }, [searchOpen])

  useEffect(() => {
    if (!creatingGroup) return
    requestAnimationFrame(() => newGroupInputRef.current?.focus())
  }, [creatingGroup])

  const showNewGroupAction = groupMode === 'custom' && !archivedOpen
  const showArchivedAction = canTaskControl || archivedCount > 0
  const visibleLabelsKey = GROUP_MODES.map(item => t(item.shortLabelKey)).join('\0')

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current
    const measureTabs = measureTabsRef.current
    if (!toolbar || !measureTabs) return
    const measure = () => {
      const style = toolbar.ownerDocument.defaultView?.getComputedStyle(toolbar)
      const paddingInline = style
        ? (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
        : 24
      const gap = style ? (Number.parseFloat(style.columnGap || style.gap) || 6) : 6
      const toolbarWidth = toolbar.getBoundingClientRect().width
      const actionsWidth = actionsRef.current?.getBoundingClientRect().width ?? 0
      const tabsFullWidth = measureTabs.getBoundingClientRect().width
      const nextCompact = shouldUseCompactGroupTabs({
        toolbarWidth,
        paddingInline,
        actionsWidth,
        tabsFullWidth,
        gap,
      })
      setCompactTabs(current => (current === nextCompact ? current : nextCompact))
    }
    measure()
    const Observer = toolbar.ownerDocument.defaultView?.ResizeObserver
    const observer = Observer ? new Observer(measure) : undefined
    observer?.observe(toolbar)
    if (actionsRef.current) observer?.observe(actionsRef.current)
    let alive = true
    void toolbar.ownerDocument.fonts?.ready.then(() => {
      if (alive) measure()
    })
    return () => {
      alive = false
      observer?.disconnect()
    }
  }, [showNewGroupAction, showArchivedAction, headerActionsHosted, canCreate, showInlineCollapse, visibleLabelsKey])

  const closeSearch = (restoreFocus: boolean) => {
    if (filter.trim()) onFilterChange('')
    onSearchOpenChange(false)
    if (restoreFocus) {
      requestAnimationFrame(() => {
        if (headerActionsHosted) {
          tabsRef.current?.querySelector<HTMLButtonElement>('[role="tab"][tabindex="0"]')?.focus()
        } else {
          searchToggleWrapRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
        }
      })
    }
  }

  const handleGroupTabsKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'))
    if (!tabs.length) return
    const currentIndex = tabs.indexOf(document.activeElement as HTMLButtonElement)
    const fallbackIndex = GROUP_MODES.findIndex(item => item.mode === groupMode)
    const nextIndex = nextGroupTabIndex(
      currentIndex >= 0 ? currentIndex : Math.max(0, fallbackIndex),
      event.key,
      tabs.length,
    )
    if (nextIndex === undefined) return
    event.preventDefault()
    const nextItem = GROUP_MODES[nextIndex]
    if (nextItem) {
      onGroupModeChange(nextItem.mode)
      if (archivedOpen) onArchivedOpenChange(false)
    }
    tabs[nextIndex]?.focus()
  }

  const archivedLabel = archivedCount > 0
    ? `${t('archived.toggle')} (${archivedCount})`
    : t('archived.toggle')

  const searchPanel = searchOpen
    ? (
      <div
        className='cx-list-search-panel'
        ref={searchPanelRef}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            closeSearch(true)
          }
        }}
      >
        <div className='cx-list-search-field'>
          <SearchField
            clearable
            clearLabel={t('search.clear')}
            aria-label={t('search')}
            placeholder={t('search.placeholder')}
            value={filter}
            onChange={onFilterChange}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                closeSearch(true)
                return
              }
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                onSearchSubmit()
              }
            }}
          />
        </div>
        <Button
          variant='ghost'
          presentation='icon'
          className='cx-list-action-btn cx-search-close-btn'
          aria-label={t('search.close')}
          title={t('search.close')}
          onClick={() => closeSearch(true)}
        >
          <Icon name='host:close' className='cx-btn-icon' aria-hidden='true' />
        </Button>
      </div>
    )
    : null

  return (
    <>
      {headerActionsHosted ? searchPanel : null}
      <div
        ref={toolbarRef}
        className='cx-list-toolbar'
        role='toolbar'
        aria-label={t('sessions')}
        data-compact-tabs={compactTabs ? 'true' : 'false'}
      >
        <div
          ref={measureTabsRef}
          className='cx-group-tabs cx-group-tabs-measure'
          aria-hidden='true'
        >
          {GROUP_MODES.map(item => (
            <span key={item.mode} className='cx-group-tab' data-compact='false'>
              <Icon name={item.icon} className='cx-toolbar-icon' aria-hidden='true' />
              <span className='cx-group-tab-label'>{t(item.shortLabelKey)}</span>
            </span>
          ))}
        </div>

        <div
          ref={tabsRef}
          className='cx-group-tabs'
          role='tablist'
          aria-label={t('group.by')}
          data-compact={compactTabs ? 'true' : 'false'}
          onKeyDown={handleGroupTabsKeyDown}
        >
          {GROUP_MODES.map(item => {
            const fullLabel = t(item.labelKey)
            const visibleLabel = t(item.shortLabelKey)
            const selected = !archivedOpen && groupMode === item.mode
            const isTabStop = groupMode === item.mode
            return (
              <button
                key={item.mode}
                type='button'
                role='tab'
                className='cx-group-tab'
                data-group-mode={item.mode}
                data-compact={compactTabs ? 'true' : 'false'}
                data-tooltip={fullLabel}
                tabIndex={isTabStop ? 0 : -1}
                aria-selected={selected}
                aria-label={fullLabel}
                title={fullLabel}
                onClick={() => {
                  onGroupModeChange(item.mode)
                  if (archivedOpen) onArchivedOpenChange(false)
                }}
              >
                <Icon name={item.icon} className='cx-toolbar-icon' aria-hidden='true' />
                <span className='cx-group-tab-label'>{visibleLabel}</span>
              </button>
            )
          })}
        </div>

        <div ref={actionsRef} className='cx-list-toolbar-actions'>
          {!headerActionsHosted && (
            <span ref={searchToggleWrapRef} className='cx-inline-wrap'>
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-list-action-btn'
                aria-label={t('search')}
                title={t('search')}
                aria-expanded={searchOpen}
                aria-pressed={searchOpen}
                onClick={() => {
                  if (searchOpen) closeSearch(false)
                  else onSearchOpenChange(true)
                }}
              >
                <Icon name='search' className='cx-btn-icon' aria-hidden='true' />
              </Button>
            </span>
          )}
          {showNewGroupAction && (
            <Button
              variant='ghost'
              presentation='icon'
              className='cx-list-action-btn cx-new-group-btn'
              aria-label={t('group.new')}
              title={t('group.new')}
              aria-expanded={creatingGroup}
              aria-pressed={creatingGroup}
              onClick={() => onCreatingGroupChange(!creatingGroup)}
            >
              <Icon name='host:new' className='cx-toolbar-icon' aria-hidden='true' />
            </Button>
          )}
          {showArchivedAction && (
            <button
              type='button'
              className='cx-archived-toggle-btn'
              data-has-count={archivedCount > 0 ? 'true' : undefined}
              data-tooltip={archivedLabel}
              aria-label={archivedLabel}
              title={archivedLabel}
              aria-expanded={archivedOpen}
              aria-pressed={archivedOpen}
              onClick={() => onArchivedOpenChange(!archivedOpen)}
            >
              <Icon name='host:archive' className='cx-toolbar-icon' aria-hidden='true' />
            </button>
          )}
          {!headerActionsHosted && canCreate && (
            <Button
              variant='ghost'
              presentation='icon'
              className='cx-list-action-btn'
              disabled={busy}
              aria-label={t('new.chat')}
              title={t('new.chat')}
              onClick={onOpenCreate}
            >
              <Icon name='create' className='cx-btn-icon' aria-hidden='true' />
            </Button>
          )}
          {showInlineCollapse && onCollapseList && (
            <Button
              variant='ghost'
              presentation='icon'
              className='cx-list-action-btn'
              aria-label={t('collapse.list')}
              title={t('collapse.list')}
              aria-expanded={true}
              onClick={onCollapseList}
            >
              <Icon name='host:sidebar-collapse' className='cx-btn-icon' aria-hidden='true' />
            </Button>
          )}
        </div>
      </div>

      {headerActionsHosted ? null : searchPanel}

      {creatingGroup && (
        <div className='cx-group-inline-form'>
          <input
            ref={newGroupInputRef}
            className='cx-inline-text-input'
            aria-label={t('group.name.placeholder')}
            placeholder={t('group.name.placeholder')}
            maxLength={48}
            value={newGroupName}
            onChange={e => onNewGroupNameChange(e.currentTarget.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                onSubmitNewGroup()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                onCreatingGroupChange(false)
                onNewGroupNameChange('')
              }
            }}
          />
          <Button variant='primary' disabled={!newGroupName.trim()} onClick={onSubmitNewGroup}>
            {t('group.create.confirm')}
          </Button>
          <Button
            variant='ghost'
            presentation='icon'
            aria-label={t('cancel')}
            title={t('cancel')}
            onClick={() => {
              onCreatingGroupChange(false)
              onNewGroupNameChange('')
            }}
          >
            <Icon name='host:close' className='cx-btn-icon' aria-hidden='true' />
          </Button>
        </div>
      )}
    </>
  )
}
