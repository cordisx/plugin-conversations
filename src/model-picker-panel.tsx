import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import {
  ExpandChevronGlyph,
  type HiddenModelFlyoutItem,
  HideGlyph,
  ModelHiddenFlyout,
  ModelProviderFlyout,
  PinGlyph,
  type SearchableMenuProviderSibling,
} from './model-picker-flyout.js'
import { filterMenuItems, type SearchableMenuItem, type SearchableMenuModelLabels } from './searchable-menu.js'

function SearchRowIcon() {
  const HostIcon = cordisxUi.Icon
  if (typeof HostIcon === 'function') {
    return <HostIcon name='search' className='cx-model-search-icon' aria-hidden='true' />
  }
  return (
    <svg className='cx-model-search-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='7' cy='7' r='4.5' stroke='currentColor' strokeWidth='1.5' />
      <path d='M10.5 10.5L13.5 13.5' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
    </svg>
  )
}

function ClearRowIcon() {
  const HostIcon = cordisxUi.Icon
  if (typeof HostIcon === 'function') {
    return <HostIcon name='host:close' className='cx-model-search-clear-icon' aria-hidden='true' />
  }
  return (
    <svg className='cx-model-search-clear-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d='M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
    </svg>
  )
}

type ActiveFlyout =
  | { readonly kind: 'providers'; readonly itemId: string }
  | { readonly kind: 'hidden'; readonly focusOnOpen: boolean }
  | null

export function ModelMenuListPanel({
  panelId,
  items,
  hiddenItems = [],
  query,
  setQuery,
  showSearch,
  ariaLabel,
  searchPlaceholder,
  searchLabel,
  clearSearchLabel,
  emptyLabel,
  noMatchesLabel,
  locale,
  footer,
  labels,
  onSelectOption,
  onSelectSiblingAndClose,
  active,
}: {
  readonly panelId?: string
  readonly items: readonly SearchableMenuItem[]
  readonly hiddenItems?: readonly SearchableMenuItem[]
  readonly query: string
  readonly setQuery: (next: string) => void
  readonly showSearch: boolean
  readonly ariaLabel: string
  readonly searchPlaceholder: string
  readonly searchLabel?: string
  readonly clearSearchLabel: string
  readonly emptyLabel: string
  readonly noMatchesLabel: string
  readonly locale?: string
  readonly footer?: ReactNode
  readonly labels?: SearchableMenuModelLabels
  readonly onSelectOption: (id: string) => void
  readonly onSelectSiblingAndClose: (sibling: SearchableMenuProviderSibling) => void
  readonly active: boolean
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const searchWrapRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef(new Map<string, HTMLDivElement>())
  const hiddenTriggerRef = useRef<HTMLButtonElement>(null)
  const [activeFlyout, setActiveFlyout] = useState<ActiveFlyout>(null)

  const filteredItems = useMemo(
    () => (showSearch ? filterMenuItems(items, query, locale) : items),
    [items, query, locale, showSearch],
  )
  const filteredHiddenItems = useMemo(
    () => (showSearch ? filterMenuItems(hiddenItems, query, locale) : hiddenItems),
    [hiddenItems, query, locale, showSearch],
  )

  useEffect(() => {
    if (!active) setActiveFlyout(null)
  }, [active])

  useEffect(() => {
    setActiveFlyout(null)
  }, [query])

  useEffect(() => {
    if (activeFlyout?.kind === 'hidden' && filteredHiddenItems.length === 0) {
      setActiveFlyout(null)
    }
    if (activeFlyout?.kind === 'providers') {
      const stillExists = filteredItems.some(
        item => item.id === activeFlyout.itemId && (item.providerSiblings?.length ?? 0) >= 2,
      )
      if (!stillExists) setActiveFlyout(null)
    }
  }, [activeFlyout, filteredHiddenItems.length, filteredItems])

  const enabledOptions = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]:not(:disabled)') ?? [])

  const focusOption = (direction: 'first' | 'last') => {
    const options = enabledOptions()
    const target = direction === 'last' ? options.at(-1) : options[0]
    target?.focus()
    target?.scrollIntoView?.({ block: 'nearest' })
  }

  useEffect(() => {
    if (!active) return
    const frame = requestAnimationFrame(() => {
      if (showSearch) {
        const input = searchWrapRef.current?.querySelector<HTMLInputElement>('input')
        if (input) {
          input.focus({ preventScroll: true })
          return
        }
      }
      const selected = listRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"][aria-checked="true"]:not(:disabled)',
      )
      ;(selected ?? enabledOptions()[0])?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [active, showSearch])

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusOption('first')
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusOption('last')
      return
    }
    if (event.key === 'Enter' && query.trim().length > 0) {
      const first = filteredItems.find(item => item.disabled !== true)
      if (first) {
        event.preventDefault()
        onSelectOption(first.id)
      }
    }
  }

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const options = enabledOptions()
    if (options.length === 0) return
    const index = options.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'ArrowDown'
      ? options[(index + 1 + options.length) % options.length]
      : event.key === 'ArrowUp'
      ? options[(index - 1 + options.length) % options.length]
      : event.key === 'Home'
      ? options[0]
      : event.key === 'End'
      ? options.at(-1)
      : undefined
    if (next) {
      event.preventDefault()
      event.stopPropagation()
      next.focus()
      next.scrollIntoView?.({ block: 'nearest' })
    }
  }

  const pinLabel = labels?.pin ?? 'Pin model'
  const unpinLabel = labels?.unpin ?? 'Unpin model'
  const hideLabel = labels?.hide ?? 'Hide model'
  const unhideLabel = labels?.unhide ?? 'Unhide'
  const hiddenToggleLabel = labels?.hiddenToggle ?? 'Hidden'
  const hiddenSectionLabel = labels?.hiddenSection ?? 'Hidden models'
  const expandProvidersLabel = labels?.expandProviders ?? 'Switch model provider'
  const providersMenuLabel = labels?.providersMenu ?? 'Choose model provider'

  const activeProviderItem = activeFlyout?.kind === 'providers'
    ? filteredItems.find(item => item.id === activeFlyout.itemId)
    : undefined
  const activeProviderAnchor = activeFlyout?.kind === 'providers'
    ? rowRefs.current.get(activeFlyout.itemId) ?? null
    : null
  const menuContainer = panelRef.current?.closest<HTMLElement>('.cx-model-menu') ?? panelRef.current

  const hiddenFlyoutItems: readonly HiddenModelFlyoutItem[] = useMemo(
    () =>
      filteredHiddenItems.map(item => ({
        id: item.id,
        label: item.label,
        ...(item.description ? { description: item.description } : {}),
        ...(item.title ? { title: item.title } : {}),
        leading: item.leading,
        onUnhide: () => {
          item.onToggleHide?.()
        },
        onSelectAndUnhide: () => {
          item.onToggleHide?.()
          setActiveFlyout(null)
          onSelectOption(item.id)
        },
      })),
    [filteredHiddenItems, onSelectOption],
  )

  return (
    <div ref={panelRef} id={panelId} className='cx-model-disclosure-panel' data-expanded='true'>
      <div
        ref={listRef}
        className='cx-model-list cx-searchable-list'
        role='menu'
        aria-label={ariaLabel}
        onKeyDown={handleListKeyDown}
      >
        {filteredItems.map(item => {
          const hasSiblings = (item.providerSiblings?.length ?? 0) >= 2
          const currentProviderSibling = hasSiblings
            ? (item.providerSiblings?.find(sibling => sibling.current) ?? item.providerSiblings?.[0])
            : undefined
          const hasActions = Boolean(item.onTogglePin || item.onToggleHide || (hasSiblings && currentProviderSibling))
          const isFlyoutOpen = activeFlyout?.kind === 'providers' && activeFlyout.itemId === item.id
          return (
            <div
              key={item.id}
              ref={el => {
                if (el) rowRefs.current.set(item.id, el)
                else rowRefs.current.delete(item.id)
              }}
              className='cx-model-option-row'
              data-option-id={item.id}
              data-selected={item.selected ? 'true' : undefined}
              data-pinned={item.pinned ? 'true' : undefined}
              data-has-siblings={hasSiblings ? 'true' : undefined}
              data-flyout-open={isFlyoutOpen ? 'true' : undefined}
            >
              <button
                type='button'
                role='menuitemradio'
                aria-checked={item.selected === true}
                aria-label={item['aria-label'] ?? item.label}
                title={item.title ?? item.label}
                disabled={item.disabled}
                data-option-id={item.id}
                data-selected={item.selected ? 'true' : undefined}
                className='cx-model-option'
                onClick={() => {
                  setActiveFlyout(null)
                  onSelectOption(item.id)
                }}
              >
                <span className='cx-option-identity'>
                  {item.leading}
                  <span className='cx-model-option-name'>{item.label}</span>
                </span>
                {item.description && <span className='cx-model-option-account'>{item.description}</span>}
              </button>

              {hasActions && (
                <div
                  className='cx-model-option-actions'
                  onClick={event => event.stopPropagation()}
                  onPointerDown={event => event.stopPropagation()}
                >
                  {item.onTogglePin && (
                    <button
                      type='button'
                      className='cx-model-action-btn cx-model-action-pin'
                      data-action='pin'
                      data-active={item.pinned ? 'true' : undefined}
                      aria-pressed={item.pinned === true}
                      aria-label={item.pinned ? unpinLabel : pinLabel}
                      title={item.pinned ? unpinLabel : pinLabel}
                      onClick={event => {
                        event.stopPropagation()
                        item.onTogglePin?.()
                      }}
                    >
                      <PinGlyph active={item.pinned === true} />
                    </button>
                  )}
                  {item.onToggleHide && (
                    <button
                      type='button'
                      className='cx-model-action-btn cx-model-action-hide'
                      data-action='hide'
                      aria-label={hideLabel}
                      title={hideLabel}
                      onClick={event => {
                        event.stopPropagation()
                        if (isFlyoutOpen) setActiveFlyout(null)
                        item.onToggleHide?.()
                      }}
                    >
                      <HideGlyph hidden={false} />
                    </button>
                  )}
                  {hasSiblings && currentProviderSibling && (
                    <button
                      type='button'
                      className='cx-model-action-btn cx-model-action-expand'
                      data-action='expand'
                      data-provider-id={currentProviderSibling.serviceId}
                      data-active={isFlyoutOpen ? 'true' : undefined}
                      aria-haspopup='menu'
                      aria-expanded={isFlyoutOpen}
                      aria-label={expandProvidersLabel}
                      title={currentProviderSibling.meta
                        ? `${currentProviderSibling.label} · ${currentProviderSibling.meta} — ${expandProvidersLabel}`
                        : `${currentProviderSibling.label} — ${expandProvidersLabel}`}
                      onClick={event => {
                        event.stopPropagation()
                        setActiveFlyout(current =>
                          current?.kind === 'providers' && current.itemId === item.id
                            ? null
                            : { kind: 'providers', itemId: item.id }
                        )
                      }}
                    >
                      <span className='cx-model-action-provider-icon' aria-hidden='true'>
                        {currentProviderSibling.leading}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}

        {filteredItems.length === 0 && (
          <div className='cx-model-option-meta cx-model-empty-state' role='status'>
            {query.trim().length > 0 ? noMatchesLabel : emptyLabel}
          </div>
        )}

        {filteredHiddenItems.length > 0 && (
          <button
            ref={hiddenTriggerRef}
            type='button'
            className='cx-model-hidden-entry'
            data-hidden-entry='true'
            data-flyout-open={activeFlyout?.kind === 'hidden' ? 'true' : undefined}
            aria-haspopup='menu'
            aria-expanded={activeFlyout?.kind === 'hidden'}
            onMouseEnter={() => {
              setActiveFlyout(current => current?.kind === 'hidden' ? current : { kind: 'hidden', focusOnOpen: false })
            }}
            onClick={event => {
              event.stopPropagation()
              setActiveFlyout(current => current?.kind === 'hidden' ? null : { kind: 'hidden', focusOnOpen: true })
            }}
          >
            <span className='cx-model-hidden-entry-icon' aria-hidden='true'>
              <HideGlyph hidden={false} className='cx-brand-icon' />
            </span>
            <span className='cx-model-hidden-entry-label'>
              {`${hiddenToggleLabel} (${filteredHiddenItems.length})`}
            </span>
            <span className='cx-model-hidden-entry-chevron' aria-hidden='true'>
              <ExpandChevronGlyph />
            </span>
          </button>
        )}
      </div>

      {footer}

      {showSearch && (
        <div ref={searchWrapRef} className='cx-model-search'>
          <div className='cx-model-search-row'>
            <span className='cx-model-search-icon-wrap' aria-hidden='true'>
              <SearchRowIcon />
            </span>
            <input
              type='text'
              role='searchbox'
              className='cx-model-search-input'
              value={query}
              placeholder={searchPlaceholder}
              aria-label={searchLabel ?? searchPlaceholder}
              onChange={event => setQuery(event.currentTarget.value)}
              onKeyDown={handleSearchKeyDown}
            />
            {query.length > 0 && (
              <button
                type='button'
                className='cx-model-search-clear'
                aria-label={clearSearchLabel}
                title={clearSearchLabel}
                onClick={() => {
                  setQuery('')
                  searchWrapRef.current?.querySelector<HTMLInputElement>('input')?.focus()
                }}
              >
                <ClearRowIcon />
              </button>
            )}
          </div>
        </div>
      )}

      {activeProviderItem?.providerSiblings && activeProviderItem.providerSiblings.length >= 2 && (
        <ModelProviderFlyout
          siblings={activeProviderItem.providerSiblings}
          anchorRow={activeProviderAnchor}
          menuContainer={menuContainer}
          ariaLabel={providersMenuLabel}
          onSelectSibling={sibling => {
            setActiveFlyout(null)
            onSelectSiblingAndClose(sibling)
          }}
          onClose={restoreFocus => {
            const targetRow = activeProviderAnchor
            setActiveFlyout(null)
            if (restoreFocus) {
              requestAnimationFrame(() =>
                targetRow?.querySelector<HTMLButtonElement>('.cx-model-action-expand')?.focus({ preventScroll: true })
              )
            }
          }}
        />
      )}

      {activeFlyout?.kind === 'hidden' && hiddenFlyoutItems.length > 0 && (
        <ModelHiddenFlyout
          items={hiddenFlyoutItems}
          anchorRow={hiddenTriggerRef.current}
          menuContainer={menuContainer}
          ariaLabel={hiddenSectionLabel}
          unhideLabel={unhideLabel}
          focusOnOpen={activeFlyout.focusOnOpen}
          onClose={restoreFocus => {
            setActiveFlyout(null)
            if (restoreFocus) {
              requestAnimationFrame(() => hiddenTriggerRef.current?.focus({ preventScroll: true }))
            }
          }}
        />
      )}
    </div>
  )
}
