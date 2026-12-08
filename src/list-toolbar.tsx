import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import { Icon, type IconProps, SearchField } from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import type { GroupMode } from './organization.js'
import './list-toolbar.css'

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
  readonly canTaskControl: boolean
  readonly headerActionsHosted?: boolean
  readonly showInlineCollapse: boolean
  readonly onCollapseList?: () => void
  readonly onExpandAllSections?: () => void
  readonly onCollapseAllSections?: () => void
  readonly onRefreshList?: () => void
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
  canTaskControl,
  headerActionsHosted = false,
  showInlineCollapse,
  onCollapseList,
  onExpandAllSections,
  onCollapseAllSections,
  onRefreshList,
}: Props) {
  const toolbarRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const measureTabsRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const searchPanelRef = useRef<HTMLDivElement>(null)
  const searchToggleRef = useRef<HTMLButtonElement>(null)
  const [compactTabs, setCompactTabs] = useState(true)
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    if (!searchOpen) return
    requestAnimationFrame(() => {
      searchPanelRef.current?.querySelector<HTMLInputElement>('input')?.focus()
    })
  }, [searchOpen])

  const trimmedFilter = filter.trim()
  const hasActiveFilter = trimmedFilter.length > 0
  const showArchivedAction = canTaskControl || archivedCount > 0 || archivedOpen
  const visibleLabelsKey = GROUP_MODES.map(item => t(item.shortLabelKey)).join('\0')

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current
    const measureTabs = measureTabsRef.current
    if (!toolbar || !measureTabs) return
    const measure = () => {
      const style = toolbar.ownerDocument.defaultView?.getComputedStyle(toolbar)
      const paddingInline = style
        ? (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
        : 28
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
  }, [showArchivedAction, visibleLabelsKey])

  /** Collapse search panel while preserving any typed filter text. */
  const collapseSearchPanel = (restoreFocus: boolean) => {
    onSearchOpenChange(false)
    if (restoreFocus) {
      requestAnimationFrame(() => {
        if (headerActionsHosted) {
          tabsRef.current?.querySelector<HTMLButtonElement>('[role="tab"][tabindex="0"]')?.focus()
        } else {
          searchToggleRef.current?.focus()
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

  return (
    <>
      {!headerActionsHosted && (
        <header className='cx-sidebar-header'>
          <div className='cx-sidebar-header-leading'>
            <span className='cx-sidebar-title-icon-slot' aria-hidden='true'>
              <Icon name='host:chat' className='cx-sidebar-title-icon' aria-hidden='true' />
            </span>
            <h2 className='cx-pane-title'>{t('sessions')}</h2>
          </div>
          <div className='cx-sidebar-header-actions'>
            <button
              ref={searchToggleRef}
              type='button'
              className='cx-sidebar-icon-btn'
              aria-label={t('search')}
              title={t('search')}
              aria-expanded={searchOpen}
              aria-pressed={searchOpen || hasActiveFilter}
              data-filter-active={!searchOpen && hasActiveFilter ? 'true' : undefined}
              onClick={() => {
                if (searchOpen) collapseSearchPanel(false)
                else onSearchOpenChange(true)
              }}
            >
              <Icon name='search' className='cx-toolbar-icon' aria-hidden='true' />
            </button>

            <ComposerPopover
              open={moreOpen}
              onOpenChange={setMoreOpen}
              placement='bottom'
              align='end'
              role='menu'
              aria-label={t('more.actions')}
              className='cx-composer-menu cx-sidebar-more-menu'
              trigger={
                <button
                  type='button'
                  className='cx-sidebar-icon-btn'
                  aria-label={t('more.actions')}
                  title={t('more.actions')}
                  aria-haspopup='menu'
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen(cur => !cur)}
                >
                  <Icon name='host:more' className='cx-toolbar-icon' aria-hidden='true' />
                </button>
              }
              content={
                <>
                  <div className='cx-menu-section-label'>{t('group.by')}</div>
                  {GROUP_MODES.map(item => {
                    const active = !archivedOpen && groupMode === item.mode
                    return (
                      <button
                        key={item.mode}
                        type='button'
                        role='menuitemradio'
                        aria-checked={active}
                        className='cx-composer-menu-item cx-sidebar-more-item'
                        onClick={() => {
                          setMoreOpen(false)
                          onGroupModeChange(item.mode)
                          if (archivedOpen) onArchivedOpenChange(false)
                        }}
                      >
                        <span className='cx-btn-content'>
                          <Icon name={item.icon} className='cx-menu-icon' aria-hidden='true' />
                          <span>{t(item.labelKey)}</span>
                        </span>
                        {active && <SelectedCheck />}
                      </button>
                    )
                  })}
                  <div className='cx-card-menu-sep' role='separator' />
                  {showArchivedAction && (
                    <button
                      type='button'
                      role='menuitemcheckbox'
                      aria-checked={archivedOpen}
                      className='cx-composer-menu-item cx-sidebar-more-item'
                      onClick={() => {
                        setMoreOpen(false)
                        onArchivedOpenChange(!archivedOpen)
                      }}
                    >
                      <span className='cx-btn-content'>
                        <Icon name='host:archive' className='cx-menu-icon' aria-hidden='true' />
                        <span>{archivedLabel}</span>
                      </span>
                      {archivedOpen && <SelectedCheck />}
                    </button>
                  )}
                  {onExpandAllSections && (
                    <button
                      type='button'
                      role='menuitem'
                      className='cx-composer-menu-item'
                      onClick={() => {
                        setMoreOpen(false)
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
                      onClick={() => {
                        setMoreOpen(false)
                        onCollapseAllSections()
                      }}
                    >
                      <span className='cx-btn-content'>
                        <Icon name='host:folder' className='cx-menu-icon' aria-hidden='true' />
                        <span>{t('groups.collapse.all')}</span>
                      </span>
                    </button>
                  )}
                  {onRefreshList && (
                    <button
                      type='button'
                      role='menuitem'
                      className='cx-composer-menu-item'
                      onClick={() => {
                        setMoreOpen(false)
                        onRefreshList()
                      }}
                    >
                      <span className='cx-btn-content'>
                        <Icon name='reset' className='cx-menu-icon' aria-hidden='true' />
                        <span>{t('refresh.list')}</span>
                      </span>
                    </button>
                  )}
                </>
              }
            />

            {showInlineCollapse && onCollapseList && (
              <button
                type='button'
                className='cx-sidebar-icon-btn'
                aria-label={t('collapse.list')}
                title={t('collapse.list')}
                onClick={onCollapseList}
              >
                <Icon name='host:sidebar-collapse' className='cx-toolbar-icon' aria-hidden='true' />
              </button>
            )}
          </div>
        </header>
      )}

      {searchOpen && (
        <div
          className='cx-list-search-panel'
          ref={searchPanelRef}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              collapseSearchPanel(true)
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
                  collapseSearchPanel(true)
                  return
                }
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  onSearchSubmit()
                }
              }}
            />
          </div>
        </div>
      )}

      {!searchOpen && hasActiveFilter && (
        <div className='cx-list-active-filter'>
          <button
            type='button'
            className='cx-active-filter-pill'
            aria-label={`${t('search')}: ${trimmedFilter}`}
            title={`${t('search')}: ${trimmedFilter}`}
            onClick={() => onSearchOpenChange(true)}
          >
            <Icon name='search' className='cx-active-filter-icon' aria-hidden='true' />
            <span className='cx-active-filter-text'>{t('search.active.filter')}: {trimmedFilter}</span>
          </button>
          <button
            type='button'
            className='cx-active-filter-clear'
            aria-label={t('search.clear')}
            title={t('search.clear')}
            onClick={() => onFilterChange('')}
          >
            <Icon name='host:close' className='cx-active-filter-icon' aria-hidden='true' />
          </button>
        </div>
      )}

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
        </div>
      </div>

      {archivedOpen && (
        <div className='cx-archived-banner' role='region' aria-label={archivedLabel}>
          <span className='cx-archived-banner-label'>
            <Icon name='host:archive' className='cx-active-filter-icon' aria-hidden='true' />
            <span>{archivedLabel}</span>
          </span>
          <button
            type='button'
            className='cx-archived-banner-back'
            onClick={() => onArchivedOpenChange(false)}
          >
            {t('archived.back')}
          </button>
        </div>
      )}
    </>
  )
}
