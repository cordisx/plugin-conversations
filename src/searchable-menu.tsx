import type { ReactElement, ReactNode } from 'cordisx/react'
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

/**
 * Delegates to the public `cordisx/ui` SearchableMenu on Hosts that publish it.
 * Older Hosts fall back to the existing basic composer menu without duplicating Codex search layout or CSS.
 */
export function SearchableMenu(props: SearchableMenuProps) {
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
                {item.selected && <SelectedCheck />}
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
