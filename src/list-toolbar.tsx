import { type RefObject, useEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon, SearchField } from 'cordisx/ui'
import type { Copy } from './locales.js'
import type { GroupMode } from './organization.js'
import { SidebarActiveFilterChips, SidebarFilterIcon, SidebarFilterTray } from './sidebar-filter-tray.js'
import { GROUP_MODES, type MoreMenuAnchor, SidebarMoreMenu } from './sidebar-more-menu.js'
import type { UseSidebarFiltersResult } from './use-sidebar-filters.js'
import './list-toolbar.css'

export { GROUP_MODES }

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
  readonly moreMenuToggleSeq?: number
  readonly focusView?: boolean
  readonly onToggleFocusView?: () => void
  readonly sidebarContainerRef?: RefObject<HTMLElement | null>
  readonly showInlineCollapse: boolean
  readonly onCollapseList?: () => void
  readonly onExpandAllSections?: () => void
  readonly onCollapseAllSections?: () => void
  readonly onOpenDisplayRules?: () => void
  readonly onRefreshList?: () => void
  readonly sidebarFilters?: UseSidebarFiltersResult
  readonly filterTrayOpen?: boolean
  readonly onFilterTrayOpenChange?: (open: boolean) => void
}

function resolveHostedMoreAnchor(sidebarEl: HTMLElement | null): MoreMenuAnchor {
  const listRect = sidebarEl?.getBoundingClientRect()
  const activeEl = typeof document !== 'undefined' && document.activeElement instanceof HTMLButtonElement
    ? document.activeElement
    : null
  if (activeEl) {
    const rect = activeEl.getBoundingClientRect()
    const inHeaderBand = rect.width > 0 && rect.height > 0
      && (!listRect
        || (rect.bottom <= listRect.top + 12 && rect.right >= listRect.left && rect.left <= listRect.right + 16))
    if (inHeaderBand) {
      return {
        right: rect.right,
        top: rect.bottom + 4,
        triggerEl: activeEl,
        restoreFocus: () => activeEl.focus(),
      }
    }
  }
  if (listRect && listRect.width > 0) {
    return {
      right: Math.max(listRect.left + 160, listRect.right - 36),
      top: Math.max(8, listRect.top + 4),
    }
  }
  return { right: 260, top: 57 }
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
  moreMenuToggleSeq = 0,
  focusView = false,
  onToggleFocusView,
  sidebarContainerRef,
  showInlineCollapse,
  onCollapseList,
  onExpandAllSections,
  onCollapseAllSections,
  onOpenDisplayRules,
  onRefreshList,
  sidebarFilters,
  filterTrayOpen: controlledFilterTrayOpen,
  onFilterTrayOpenChange,
}: Props) {
  const searchPanelRef = useRef<HTMLDivElement>(null)
  const searchToggleRef = useRef<HTMLButtonElement>(null)
  const filterToggleRef = useRef<HTMLButtonElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const lastHandledToggleSeqRef = useRef(moreMenuToggleSeq)
  const suppressedToggleUntilRef = useRef(0)
  const [moreAnchor, setMoreAnchor] = useState<MoreMenuAnchor | null>(null)
  const [uncontrolledFilterTrayOpen, setUncontrolledFilterTrayOpen] = useState(false)
  const filterTrayOpen = controlledFilterTrayOpen ?? uncontrolledFilterTrayOpen
  const setFilterTrayOpen = (next: boolean) => {
    if (controlledFilterTrayOpen === undefined) setUncontrolledFilterTrayOpen(next)
    onFilterTrayOpenChange?.(next)
  }

  useEffect(() => {
    if (!searchOpen) return
    requestAnimationFrame(() => {
      searchPanelRef.current?.querySelector<HTMLInputElement>('input')?.focus()
    })
  }, [searchOpen])

  useEffect(() => {
    if (moreMenuToggleSeq === lastHandledToggleSeqRef.current) return
    lastHandledToggleSeqRef.current = moreMenuToggleSeq
    if (Date.now() < suppressedToggleUntilRef.current) return
    setMoreAnchor(current => (current ? null : resolveHostedMoreAnchor(sidebarContainerRef?.current ?? null)))
  }, [moreMenuToggleSeq, sidebarContainerRef])

  const trimmedFilter = filter.trim()
  const hasTextFilter = trimmedFilter.length > 0
  const visibleSidebarFilters = !archivedOpen && sidebarFilters ? sidebarFilters.visibleItems : []
  const activeSidebarFilters = !archivedOpen && sidebarFilters ? sidebarFilters.activeItems : []
  const hasVisibleSidebarFilters = visibleSidebarFilters.length > 0
  const activeSidebarFilterCount = activeSidebarFilters.length
  const hasActiveFilter = hasTextFilter || activeSidebarFilterCount > 0
  const showArchivedAction = true

  /** Collapse search panel while preserving any typed filter text. */
  const collapseSearchPanel = (restoreFocus: boolean) => {
    onSearchOpenChange(false)
    if (restoreFocus) {
      requestAnimationFrame(() => {
        if (!headerActionsHosted) {
          searchToggleRef.current?.focus()
        }
      })
    }
  }

  const toggleInlineMoreMenu = () => {
    if (Date.now() < suppressedToggleUntilRef.current) return
    setMoreAnchor(current => {
      if (current) return null
      const btn = moreBtnRef.current
      const rect = btn?.getBoundingClientRect()
      if (btn && rect && rect.width > 0) {
        return {
          right: rect.right,
          top: rect.bottom + 4,
          triggerEl: btn,
          restoreFocus: () => btn.focus(),
        }
      }
      return resolveHostedMoreAnchor(sidebarContainerRef?.current ?? null)
    })
  }

  const archivedLabel = archivedCount > 0
    ? `${t('archived.list')} (${archivedCount})`
    : t('archived.list')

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

            {onToggleFocusView && (
              <button
                type='button'
                className='cx-sidebar-icon-btn'
                data-focus-view-toggle='true'
                data-filter-active={focusView ? 'true' : undefined}
                aria-label={t('focus.view.toggle')}
                title={t('focus.view.tooltip')}
                aria-pressed={focusView}
                onClick={onToggleFocusView}
              >
                <Icon name='host:fit' className='cx-toolbar-icon' aria-hidden='true' />
              </button>
            )}

            <button
              ref={moreBtnRef}
              type='button'
              className='cx-sidebar-icon-btn'
              data-sidebar-more-trigger='true'
              aria-label={t('more.actions')}
              title={t('more.actions')}
              aria-haspopup='menu'
              aria-expanded={moreAnchor !== null}
              onClick={toggleInlineMoreMenu}
            >
              <Icon name='host:more' className='cx-toolbar-icon' aria-hidden='true' />
            </button>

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

      {moreAnchor !== null && (
        <SidebarMoreMenu
          t={t}
          anchor={moreAnchor}
          groupMode={groupMode}
          archivedOpen={archivedOpen}
          archivedCount={archivedCount}
          showArchivedAction={showArchivedAction}
          focusView={focusView}
          onToggleFocusView={onToggleFocusView}
          onClose={(restoreFocus, closedByHeaderTrigger) => {
            if (closedByHeaderTrigger) {
              suppressedToggleUntilRef.current = Date.now() + 260
            }
            const restore = moreAnchor.restoreFocus
            setMoreAnchor(null)
            if (restoreFocus) requestAnimationFrame(() => restore?.())
          }}
          onSelectGroupMode={mode => {
            onGroupModeChange(mode)
            if (archivedOpen) onArchivedOpenChange(false)
          }}
          onToggleArchived={() => onArchivedOpenChange(!archivedOpen)}
          onExpandAllSections={onExpandAllSections}
          onCollapseAllSections={onCollapseAllSections}
          onOpenDisplayRules={onOpenDisplayRules}
          onRefreshList={onRefreshList}
        />
      )}

      {searchOpen && (
        <div
          className='cx-list-search-panel'
          ref={searchPanelRef}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              if (filterTrayOpen) {
                setFilterTrayOpen(false)
                requestAnimationFrame(() => filterToggleRef.current?.focus())
                return
              }
              collapseSearchPanel(true)
            }
          }}
        >
          <div className='cx-list-search-row'>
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
                    if (filterTrayOpen) {
                      setFilterTrayOpen(false)
                      return
                    }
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

            {hasVisibleSidebarFilters && (
              <button
                ref={filterToggleRef}
                type='button'
                className='cx-sidebar-icon-btn cx-list-filter-toggle-btn'
                data-sidebar-filter-toggle='true'
                data-filter-active={activeSidebarFilterCount > 0 ? 'true' : undefined}
                data-active-count={activeSidebarFilterCount > 0 ? String(activeSidebarFilterCount) : undefined}
                aria-label={t('sidebar.filter.toggle')}
                title={t('sidebar.filter.toggle')}
                aria-expanded={filterTrayOpen}
                aria-pressed={filterTrayOpen || activeSidebarFilterCount > 0}
                onClick={() => setFilterTrayOpen(!filterTrayOpen)}
              >
                <SidebarFilterIcon className='cx-toolbar-icon' />
                {activeSidebarFilterCount > 0 && (
                  <span className='cx-list-filter-count' aria-hidden='true'>
                    {activeSidebarFilterCount}
                  </span>
                )}
              </button>
            )}
          </div>

          {filterTrayOpen && hasVisibleSidebarFilters && sidebarFilters && (
            <SidebarFilterTray
              t={t}
              locale={sidebarFilters.locale}
              context={sidebarFilters.context}
              items={visibleSidebarFilters}
              activeCount={activeSidebarFilterCount}
              onChangeValue={sidebarFilters.setFilterValue}
              onResetFilter={sidebarFilters.resetFilter}
              onResetAll={sidebarFilters.resetAllFilters}
              onClose={() => {
                setFilterTrayOpen(false)
                requestAnimationFrame(() => filterToggleRef.current?.focus())
              }}
            />
          )}
        </div>
      )}

      {!searchOpen && hasTextFilter && (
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

      {(!searchOpen || !filterTrayOpen) && activeSidebarFilterCount > 0 && sidebarFilters && (
        <SidebarActiveFilterChips
          t={t}
          activeItems={activeSidebarFilters}
          onOpenTray={() => {
            onSearchOpenChange(true)
            setFilterTrayOpen(true)
          }}
          onResetFilter={sidebarFilters.resetFilter}
          onResetAll={sidebarFilters.resetAllFilters}
        />
      )}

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

      {!archivedOpen && focusView && onToggleFocusView && (
        <div className='cx-focus-view-bar' role='status' data-focus-view-bar='true'>
          <span className='cx-focus-view-summary'>
            <Icon name='host:fit' className='cx-active-filter-icon' aria-hidden='true' />
            <span className='cx-focus-view-text'>{t('focus.view.banner')}</span>
          </span>
          <Button
            variant='ghost'
            className='cx-rules-chip-btn'
            data-focus-view-exit='true'
            onClick={onToggleFocusView}
          >
            {t('focus.view.exit')}
          </Button>
        </div>
      )}
    </>
  )
}
