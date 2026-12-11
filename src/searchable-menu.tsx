import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import { ComposerPopover } from './host-popover.js'

export type SearchableMenuItem = {
  readonly id: string
  readonly label: string
  readonly searchText?: readonly string[]
  readonly leading?: ReactNode
  readonly description?: string
  readonly title?: string
  readonly 'aria-label'?: string
  readonly selected?: boolean
  readonly disabled?: boolean
}

export type SearchableMenuProps = {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly trigger: ReactElement
  readonly items: readonly SearchableMenuItem[]
  readonly onSelect: (id: string) => void
  readonly 'aria-label': string
  readonly placement?: 'top' | 'bottom'
  readonly align?: 'start' | 'end'
  readonly className?: string
  readonly header?: ReactNode
  readonly footer?: ReactNode
  readonly collapsible?: boolean
  readonly searchable?: 'always' | 'auto' | 'never'
  readonly searchThreshold?: number
  readonly searchPlaceholder?: string
  readonly searchLabel?: string
  readonly clearSearchLabel?: string
  readonly emptyLabel?: string
  readonly noMatchesLabel?: string
  readonly locale?: string
}

type HostSearchableMenuComponent = (props: SearchableMenuProps) => ReactElement

const HOST_SEARCHABLE_MENU_KEY = ['Searchable', 'Menu'].join('')

function resolveHostSearchableMenu(): HostSearchableMenuComponent | undefined {
  const candidate = Reflect.get(cordisxUi, HOST_SEARCHABLE_MENU_KEY)
  return typeof candidate === 'function' ? (candidate as HostSearchableMenuComponent) : undefined
}

export function hasHostSearchableMenu(): boolean {
  return resolveHostSearchableMenu() !== undefined
}

/** Filter menu items using order-independent multi-term substring matching while preserving catalog order. */
export function filterMenuItems<Item extends Pick<SearchableMenuItem, 'id' | 'label' | 'description' | 'searchText'>>(
  items: readonly Item[],
  query: string,
  locale?: string,
): readonly Item[] {
  const normalizedQuery = locale ? query.trim().toLocaleLowerCase(locale) : query.trim().toLowerCase()
  const terms = normalizedQuery.split(/\s+/u).filter(Boolean)
  if (terms.length === 0) return items
  return items.filter(item => {
    const candidates = [
      item.label,
      item.id,
      ...(item.description ? [item.description] : []),
      ...(item.searchText ?? []),
    ].map(value => (locale ? value.toLocaleLowerCase(locale) : value.toLowerCase()))
    return terms.every(term => candidates.some(value => value.includes(term)))
  })
}

function DisclosureChevron() {
  return (
    <svg className='cx-model-disclosure-chevron' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M3 4.5L6 7.5L9 4.5'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function CollapsibleModelMenu(props: SearchableMenuProps & { readonly selectedItem: SearchableMenuItem }) {
  const {
    open,
    onOpenChange,
    trigger,
    items,
    selectedItem,
    onSelect,
    'aria-label': ariaLabel,
    placement = 'top',
    align = 'start',
    className,
    header,
    footer,
    searchable = 'auto',
    searchThreshold = 6,
    searchPlaceholder = 'Search',
    searchLabel,
    clearSearchLabel = 'Clear search',
    emptyLabel = 'No options available',
    noMatchesLabel = 'No matching options',
    locale,
  } = props

  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const panelId = `cx-model-panel-${useId().replace(/:/gu, '')}`
  const disclosureBtnRef = useRef<HTMLButtonElement>(null)
  const searchWrapRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // Always start collapsed with a clean query every time the popover opens or closes.
  useEffect(() => {
    setExpanded(false)
    setQuery('')
  }, [open])

  const showSearch = searchable === 'always' || (searchable === 'auto' && items.length >= searchThreshold)
  const filteredItems = useMemo(
    () => (showSearch ? filterMenuItems(items, query, locale) : items),
    [items, query, locale, showSearch],
  )

  const enabledOptions = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]:not(:disabled)') ?? [])

  const focusOption = (direction: 'first' | 'last') => {
    const options = enabledOptions()
    const target = direction === 'last' ? options.at(-1) : options[0]
    target?.focus()
    target?.scrollIntoView?.({ block: 'nearest' })
  }

  useEffect(() => {
    if (!open || !expanded) return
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
  }, [open, expanded, showSearch])

  const handleSelectOption = (id: string) => {
    onSelect(id)
    setQuery('')
    setExpanded(false)
    requestAnimationFrame(() => disclosureBtnRef.current?.focus({ preventScroll: true }))
  }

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
        handleSelectOption(first.id)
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

  const HostSearchField = cordisxUi.SearchField

  return (
    <ComposerPopover
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger}
      placement={placement}
      align={align}
      role='dialog'
      aria-label={ariaLabel}
      className={['cx-composer-menu', 'cx-model-menu', 'cx-model-menu-collapsible', className].filter(Boolean).join(
        ' ',
      )}
      content={
        <>
          {header}
          <button
            ref={disclosureBtnRef}
            type='button'
            className='cx-model-disclosure'
            aria-expanded={expanded}
            aria-controls={panelId}
            data-model-disclosure='true'
            title={selectedItem.title ?? selectedItem.label}
            onClick={() => {
              setExpanded(prev => {
                if (prev) setQuery('')
                return !prev
              })
            }}
          >
            <span className='cx-model-disclosure-leading' aria-hidden='true'>{selectedItem.leading}</span>
            <span className='cx-model-disclosure-main'>
              <span className='cx-model-disclosure-label'>{selectedItem.label}</span>
              {selectedItem.description && <span className='cx-model-disclosure-meta'>{selectedItem.description}</span>}
            </span>
            <DisclosureChevron />
          </button>
          {expanded && (
            <div id={panelId} className='cx-model-disclosure-panel' data-expanded='true'>
              {showSearch && (
                <div ref={searchWrapRef} className='cx-model-search'>
                  {typeof HostSearchField === 'function'
                    ? (
                      <HostSearchField
                        className='cx-model-search-field'
                        value={query}
                        onChange={setQuery}
                        clearable
                        clearLabel={clearSearchLabel}
                        placeholder={searchPlaceholder}
                        aria-label={searchLabel ?? searchPlaceholder}
                        onKeyDown={handleSearchKeyDown}
                      />
                    )
                    : (
                      <input
                        type='text'
                        role='searchbox'
                        className='cx-model-search-fallback'
                        value={query}
                        placeholder={searchPlaceholder}
                        aria-label={searchLabel ?? searchPlaceholder}
                        onChange={event => setQuery(event.currentTarget.value)}
                        onKeyDown={handleSearchKeyDown}
                      />
                    )}
                </div>
              )}
              <div
                ref={listRef}
                className='cx-model-list'
                role='menu'
                aria-label={ariaLabel}
                onKeyDown={handleListKeyDown}
              >
                {filteredItems.map(item => (
                  <button
                    key={item.id}
                    type='button'
                    role='menuitemradio'
                    aria-checked={item.selected === true}
                    aria-label={item['aria-label'] ?? item.label}
                    title={item.title ?? item.label}
                    disabled={item.disabled}
                    data-option-id={item.id}
                    data-selected={item.selected ? 'true' : undefined}
                    className='cx-model-option'
                    onClick={() => handleSelectOption(item.id)}
                  >
                    <span className='cx-option-identity'>
                      {item.leading}
                      <span className='cx-model-option-name'>{item.label}</span>
                    </span>
                    {item.description && <span className='cx-model-option-account'>{item.description}</span>}
                    <span className='cx-model-option-check' aria-hidden='true'>
                      {item.selected ? <SelectedCheck /> : null}
                    </span>
                  </button>
                ))}
                {filteredItems.length === 0 && (
                  <div className='cx-model-option-meta cx-model-empty-state' role='status'>
                    {query.trim().length > 0 ? noMatchesLabel : emptyLabel}
                  </div>
                )}
              </div>
              {footer}
            </div>
          )}
        </>
      }
    />
  )
}

/**
 * Delegates to the public `cordisx/ui` SearchableMenu on Hosts that publish it.
 * When used as a collapsible model+effort selector (defaulting to collapsible when a header section
 * and a selected model are both present), renders a compact Codex-style disclosure row that stays
 * collapsed by default on every open and expands the searchable model list on click.
 */
export function SearchableMenu(props: SearchableMenuProps) {
  const selectedItem = props.items.find(item => item.selected === true)
  const shouldCollapse = (props.collapsible ?? props.header !== undefined) && selectedItem !== undefined
  if (shouldCollapse) {
    return <CollapsibleModelMenu {...props} selectedItem={selectedItem} />
  }
  const HostSearchableMenu = resolveHostSearchableMenu()
  if (HostSearchableMenu !== undefined) {
    return <HostSearchableMenu {...props} />
  }
  const {
    open,
    onOpenChange,
    trigger,
    items,
    onSelect,
    'aria-label': ariaLabel,
    placement = 'top',
    align = 'start',
    className,
    header,
    footer,
    emptyLabel = 'No options available',
  } = props
  return (
    <ComposerPopover
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger}
      placement={placement}
      align={align}
      role='dialog'
      aria-label={ariaLabel}
      className={['cx-composer-menu', 'cx-model-menu', className].filter(Boolean).join(' ')}
      content={
        <>
          {header}
          <div className='cx-model-list' role='menu' aria-label={ariaLabel}>
            {items.map(item => (
              <button
                key={item.id}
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
                  onSelect(item.id)
                  onOpenChange(false)
                }}
              >
                <span className='cx-option-identity'>
                  {item.leading}
                  <span className='cx-model-option-name'>{item.label}</span>
                </span>
                {item.description && <span className='cx-model-option-account'>{item.description}</span>}
                <span className='cx-model-option-check' aria-hidden='true'>
                  {item.selected ? <SelectedCheck /> : null}
                </span>
              </button>
            ))}
            {items.length === 0 && <div className='cx-model-option-meta' role='status'>{emptyLabel}</div>}
          </div>
          {footer}
        </>
      }
    />
  )
}
