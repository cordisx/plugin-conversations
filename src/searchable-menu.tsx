import { type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import { ComposerPopover } from './host-popover.js'
import type { SearchableMenuProviderSibling } from './model-picker-flyout.js'
import { ModelMenuListPanel } from './model-picker-panel.js'

export type { SearchableMenuProviderSibling }

export type SearchableMenuModelLabels = {
  readonly pin?: string
  readonly unpin?: string
  readonly hide?: string
  readonly unhide?: string
  readonly hiddenToggle?: string
  readonly showHidden?: string
  readonly hideHidden?: string
  readonly hiddenSection?: string
  readonly expandProviders?: string
  readonly providersMenu?: string
}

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
  readonly pinned?: boolean
  readonly hidden?: boolean
  readonly onTogglePin?: () => void
  readonly onToggleHide?: () => void
  readonly providerSiblings?: readonly SearchableMenuProviderSibling[]
}

export type SearchableMenuProps = {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly trigger: ReactElement
  readonly items: readonly SearchableMenuItem[]
  readonly hiddenItems?: readonly SearchableMenuItem[]
  readonly onSelect: (id: string) => void
  readonly 'aria-label': string
  readonly placement?: 'top' | 'bottom'
  readonly align?: 'start' | 'end'
  readonly className?: string
  readonly header?: ReactNode
  readonly footer?: ReactNode
  readonly collapsible?: boolean
  readonly modelPicker?: boolean
  readonly labels?: SearchableMenuModelLabels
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
    hiddenItems,
    selectedItem,
    onSelect,
    'aria-label': ariaLabel,
    placement = 'top',
    align = 'start',
    className,
    header,
    footer,
    labels,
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

  // Always start collapsed with a clean query every time the popover opens or closes.
  useEffect(() => {
    setExpanded(false)
    setQuery('')
  }, [open])

  const totalCount = items.length + (hiddenItems?.length ?? 0)
  const showSearch = searchable === 'always' || (searchable === 'auto' && totalCount >= searchThreshold)

  const handleSelectOption = (id: string) => {
    onSelect(id)
    setQuery('')
    setExpanded(false)
    requestAnimationFrame(() => disclosureBtnRef.current?.focus({ preventScroll: true }))
  }

  const handleSelectSiblingAndClose = (sibling: SearchableMenuProviderSibling) => {
    sibling.onSelect()
    setQuery('')
    setExpanded(false)
    onOpenChange(false)
  }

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
            <ModelMenuListPanel
              panelId={panelId}
              items={items}
              hiddenItems={hiddenItems}
              query={query}
              setQuery={setQuery}
              showSearch={showSearch}
              ariaLabel={ariaLabel}
              searchPlaceholder={searchPlaceholder}
              searchLabel={searchLabel}
              clearSearchLabel={clearSearchLabel}
              emptyLabel={emptyLabel}
              noMatchesLabel={noMatchesLabel}
              locale={locale}
              footer={footer}
              labels={labels}
              onSelectOption={handleSelectOption}
              onSelectSiblingAndClose={handleSelectSiblingAndClose}
              active={open && expanded}
            />
          )}
        </>
      }
    />
  )
}

function ExpandedModelMenu(props: SearchableMenuProps) {
  const {
    open,
    onOpenChange,
    trigger,
    items,
    hiddenItems,
    onSelect,
    'aria-label': ariaLabel,
    placement = 'top',
    align = 'start',
    className,
    header,
    footer,
    labels,
    searchable = 'always',
    searchThreshold = 6,
    searchPlaceholder = 'Search',
    searchLabel,
    clearSearchLabel = 'Clear search',
    emptyLabel = 'No options available',
    noMatchesLabel = 'No matching options',
    locale,
  } = props

  const [query, setQuery] = useState('')
  useEffect(() => {
    if (!open) setQuery('')
  }, [open])

  const totalCount = items.length + (hiddenItems?.length ?? 0)
  const showSearch = searchable === 'always' || (searchable === 'auto' && totalCount >= searchThreshold)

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
          <ModelMenuListPanel
            items={items}
            hiddenItems={hiddenItems}
            query={query}
            setQuery={setQuery}
            showSearch={showSearch}
            ariaLabel={ariaLabel}
            searchPlaceholder={searchPlaceholder}
            searchLabel={searchLabel}
            clearSearchLabel={clearSearchLabel}
            emptyLabel={emptyLabel}
            noMatchesLabel={noMatchesLabel}
            locale={locale}
            footer={footer}
            labels={labels}
            onSelectOption={id => {
              onSelect(id)
              setQuery('')
              onOpenChange(false)
            }}
            onSelectSiblingAndClose={sibling => {
              sibling.onSelect()
              setQuery('')
              onOpenChange(false)
            }}
            active={open}
          />
        </>
      }
    />
  )
}

/**
 * Delegates to the public `cordisx/ui` SearchableMenu on Hosts that publish it.
 * When used as a model picker (collapsible or explicitly marked `modelPicker`), renders the
 * model selector with bottom-pinned aligned search, hover/focus row actions (pin/hide/expand),
 * secondary hidden-models submenu, and right-side cross-provider switcher flyout.
 */
export function SearchableMenu(props: SearchableMenuProps) {
  const selectedItem = props.items.find(item => item.selected === true)
    ?? props.hiddenItems?.find(item => item.selected === true)
  const shouldCollapse = (props.collapsible ?? props.header !== undefined) && selectedItem !== undefined
  if (shouldCollapse) {
    return <CollapsibleModelMenu {...props} selectedItem={selectedItem} />
  }
  if (props.modelPicker) {
    return <ExpandedModelMenu {...props} />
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
