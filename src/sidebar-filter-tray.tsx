import { Component, type ReactNode, useRef, useState } from 'cordisx/react'
import { Icon, type IconProps } from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import {
  resolveLocalizedSidebarFilterText,
  type SidebarFilterCatalogContext,
  type SidebarFilterLocale,
  type SidebarFilterOption,
} from './conversation-sidebar-filter-contract.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import type { ResolvedSidebarFilterItem } from './use-sidebar-filters.js'
import './sidebar-filter-tray.css'

/** Lucide SlidersHorizontal-inspired filter icon matching CordisX sidebar icon geometry. */
export function SidebarFilterIcon({ className = 'cx-toolbar-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.5 4h11M4.5 8h7M6.5 12h3'
        stroke='currentColor'
        strokeWidth='1.55'
        strokeLinecap='round'
      />
      <circle cx='5.5' cy='4' r='1.35' fill='var(--cx-surface, currentColor)' stroke='currentColor' strokeWidth='1.3' />
      <circle
        cx='10.25'
        cy='8'
        r='1.35'
        fill='var(--cx-surface, currentColor)'
        stroke='currentColor'
        strokeWidth='1.3'
      />
      <circle cx='8' cy='12' r='1.35' fill='var(--cx-surface, currentColor)' stroke='currentColor' strokeWidth='1.3' />
    </svg>
  )
}

function FilterChevronGlyph() {
  return (
    <svg className='cx-sft-chevron' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M3 4.5L6 7.5L9 4.5'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function OptionCheckBox({ checked }: { readonly checked: boolean }) {
  return (
    <span className='cx-sft-checkbox' data-checked={checked ? 'true' : undefined} aria-hidden='true'>
      {checked && (
        <svg className='cx-sft-checkbox-tick' viewBox='0 0 12 12' fill='none'>
          <path
            d='M2.5 6.2L5 8.6L9.5 3.6'
            stroke='currentColor'
            strokeWidth='1.6'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        </svg>
      )}
    </span>
  )
}

function FilterOptionIcon({ icon }: { readonly icon?: string }) {
  if (!icon) return null
  return <Icon name={icon as IconProps['name']} className='cx-sft-option-icon' aria-hidden='true' />
}

type BoundaryProps = {
  readonly fallback: string
  readonly children: ReactNode
}

type BoundaryState = {
  readonly hasError: boolean
}

export class SidebarFilterCustomBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { hasError: false }

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true }
  }

  override componentDidCatch() {
    /* Isolate external plugin custom filter render errors from breaking the sidebar. */
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className='cx-sft-custom-error' role='status'>
          {this.props.fallback}
        </div>
      )
    }
    return this.props.children
  }
}

type GroupedOptions = readonly {
  readonly group?: string
  readonly items: readonly SidebarFilterOption[]
}[]

function groupFilterOptions(options: readonly SidebarFilterOption[]): GroupedOptions {
  const groups: Array<{ group?: string; items: SidebarFilterOption[] }> = []
  const byName = new Map<string, { group?: string; items: SidebarFilterOption[] }>()
  for (const option of options) {
    const key = option.group ?? ''
    let bucket = byName.get(key)
    if (!bucket) {
      bucket = { ...(option.group ? { group: option.group } : {}), items: [] }
      byName.set(key, bucket)
      groups.push(bucket)
    }
    bucket.items.push(option)
  }
  return groups
}

function SelectFilterControl({
  t,
  item,
  locale,
  onChange,
  onReset,
}: {
  readonly t: Copy
  readonly item: ResolvedSidebarFilterItem
  readonly locale: SidebarFilterLocale
  readonly onChange: (next: unknown) => void
  readonly onReset: () => void
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const control = item.contribution.control
  if (control.kind !== 'select') return null

  const allLabel = resolveLocalizedSidebarFilterText(
    control.allLabel,
    locale,
    resolveLocalizedSidebarFilterText(control.placeholder, locale, t('sidebar.filter.all')),
  )
  const selectedValue = typeof item.value === 'string' ? item.value : ''
  const selectedOption = item.options.find(opt => opt.value === selectedValue)
  const displayLabel = selectedOption?.label ?? allLabel
  const grouped = groupFilterOptions(item.options)

  const handleSelect = (nextValue: string | null) => {
    if (nextValue === null) onReset()
    else onChange(nextValue)
    setOpen(false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  return (
    <ComposerPopover
      open={open}
      onOpenChange={setOpen}
      role='menu'
      aria-label={item.label}
      className='cx-sft-popover'
      placement='bottom'
      align='start'
      trigger={
        <button
          ref={triggerRef}
          type='button'
          className='cx-sft-select-trigger'
          data-sidebar-filter-control='select'
          data-filter-id={item.contribution.id}
          data-active={item.active ? 'true' : undefined}
          aria-label={`${item.label}: ${displayLabel}`}
          aria-haspopup='menu'
          aria-expanded={open}
          onClick={() => setOpen(cur => !cur)}
        >
          {selectedOption?.statusTone && (
            <span className='cx-sft-status-dot' data-tone={selectedOption.statusTone} aria-hidden='true' />
          )}
          <span className='cx-sft-select-value'>{displayLabel}</span>
          <FilterChevronGlyph />
        </button>
      }
      content={
        <div className='cx-sft-menu-list'>
          <button
            type='button'
            role='menuitemradio'
            aria-checked={!item.active}
            className='cx-sft-menu-item'
            data-selected={!item.active ? 'true' : undefined}
            onClick={() => handleSelect(null)}
          >
            <span className='cx-sft-menu-item-main'>
              <span className='cx-sft-menu-label'>{allLabel}</span>
            </span>
            {!item.active && <SelectedCheck />}
          </button>
          {item.options.length === 0
            ? <div className='cx-sft-menu-empty'>{t('sidebar.filter.empty.options')}</div>
            : grouped.map((bucket, idx) => (
              <div key={bucket.group ?? `ungrouped-${idx}`} className='cx-sft-menu-group'>
                {bucket.group && (
                  <div className='cx-sft-menu-group-label' role='presentation'>
                    {bucket.group}
                  </div>
                )}
                {bucket.items.map(opt => {
                  const selected = item.active && selectedValue === opt.value
                  return (
                    <button
                      key={opt.value}
                      type='button'
                      role='menuitemradio'
                      aria-checked={selected}
                      disabled={opt.disabled}
                      className='cx-sft-menu-item'
                      data-filter-option={opt.value}
                      data-selected={selected ? 'true' : undefined}
                      onClick={() => {
                        if (!opt.disabled) handleSelect(opt.value)
                      }}
                    >
                      <span className='cx-sft-menu-item-main'>
                        {opt.statusTone && (
                          <span className='cx-sft-status-dot' data-tone={opt.statusTone} aria-hidden='true' />
                        )}
                        <FilterOptionIcon icon={opt.icon} />
                        <span className='cx-sft-menu-label'>{opt.label}</span>
                        {opt.badge && <span className='cx-sft-menu-badge'>{opt.badge}</span>}
                      </span>
                      {selected && <SelectedCheck />}
                    </button>
                  )
                })}
              </div>
            ))}
        </div>
      }
    />
  )
}

function MultiSelectFilterControl({
  t,
  item,
  locale,
  onChange,
  onReset,
}: {
  readonly t: Copy
  readonly item: ResolvedSidebarFilterItem
  readonly locale: SidebarFilterLocale
  readonly onChange: (next: unknown) => void
  readonly onReset: () => void
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const control = item.contribution.control
  if (control.kind !== 'multi-select') return null

  const allLabel = resolveLocalizedSidebarFilterText(
    control.allLabel,
    locale,
    resolveLocalizedSidebarFilterText(control.placeholder, locale, t('sidebar.filter.all')),
  )
  const selectedValues = Array.isArray(item.value)
    ? item.value.filter((entry): entry is string => typeof entry === 'string')
    : []
  const selectedSet = new Set(selectedValues)
  const selectedOptions = selectedValues.map(val => item.options.find(opt => opt.value === val))
  const maxVisibleChips = control.maxVisibleChips ?? 1

  const triggerText = selectedValues.length === 0
    ? allLabel
    : selectedValues.length === 1
    ? (selectedOptions[0]?.label ?? selectedValues[0])
    : t('sidebar.filter.selected.count', { count: selectedValues.length })

  const toggleOption = (value: string) => {
    const next = selectedSet.has(value)
      ? selectedValues.filter(v => v !== value)
      : [...selectedValues, value]
    onChange(next)
  }

  const grouped = groupFilterOptions(item.options)

  return (
    <div className='cx-sft-multiselect-wrap'>
      <ComposerPopover
        open={open}
        onOpenChange={setOpen}
        role='menu'
        aria-label={item.label}
        className='cx-sft-popover'
        placement='bottom'
        align='start'
        trigger={
          <button
            ref={triggerRef}
            type='button'
            className='cx-sft-select-trigger'
            data-sidebar-filter-control='multi-select'
            data-filter-id={item.contribution.id}
            data-active={item.active ? 'true' : undefined}
            aria-label={`${item.label}: ${triggerText}`}
            aria-haspopup='menu'
            aria-expanded={open}
            onClick={() => setOpen(cur => !cur)}
          >
            {selectedValues.length === 1 && selectedOptions[0]?.statusTone && (
              <span className='cx-sft-status-dot' data-tone={selectedOptions[0].statusTone} aria-hidden='true' />
            )}
            <span className='cx-sft-select-value'>{triggerText}</span>
            <FilterChevronGlyph />
          </button>
        }
        content={
          <div className='cx-sft-menu-list'>
            <button
              type='button'
              role='menuitemcheckbox'
              aria-checked={selectedValues.length === 0}
              className='cx-sft-menu-item'
              data-selected={selectedValues.length === 0 ? 'true' : undefined}
              onClick={() => {
                onReset()
                setOpen(false)
                requestAnimationFrame(() => triggerRef.current?.focus())
              }}
            >
              <span className='cx-sft-menu-item-main'>
                <span className='cx-sft-menu-label'>{allLabel}</span>
              </span>
              {selectedValues.length === 0 && <SelectedCheck />}
            </button>
            {item.options.length === 0
              ? <div className='cx-sft-menu-empty'>{t('sidebar.filter.empty.options')}</div>
              : grouped.map((bucket, idx) => (
                <div key={bucket.group ?? `ungrouped-${idx}`} className='cx-sft-menu-group'>
                  {bucket.group && (
                    <div className='cx-sft-menu-group-label' role='presentation'>
                      {bucket.group}
                    </div>
                  )}
                  {bucket.items.map(opt => {
                    const checked = selectedSet.has(opt.value)
                    return (
                      <button
                        key={opt.value}
                        type='button'
                        role='menuitemcheckbox'
                        aria-checked={checked}
                        disabled={opt.disabled}
                        className='cx-sft-menu-item'
                        data-filter-option={opt.value}
                        data-selected={checked ? 'true' : undefined}
                        onClick={() => {
                          if (!opt.disabled) toggleOption(opt.value)
                        }}
                      >
                        <span className='cx-sft-menu-item-main'>
                          <OptionCheckBox checked={checked} />
                          {opt.statusTone && (
                            <span className='cx-sft-status-dot' data-tone={opt.statusTone} aria-hidden='true' />
                          )}
                          <FilterOptionIcon icon={opt.icon} />
                          <span className='cx-sft-menu-label'>{opt.label}</span>
                          {opt.badge && <span className='cx-sft-menu-badge'>{opt.badge}</span>}
                        </span>
                      </button>
                    )
                  })}
                </div>
              ))}
          </div>
        }
      />
      {selectedValues.length > 1 && maxVisibleChips > 0 && (
        <div className='cx-sft-chip-row'>
          {selectedValues.slice(0, maxVisibleChips).map(val => {
            const opt = item.options.find(o => o.value === val)
            const chipLabel = opt?.label ?? val
            return (
              <span key={val} className='cx-sft-value-chip'>
                {opt?.statusTone && (
                  <span className='cx-sft-status-dot' data-tone={opt.statusTone} aria-hidden='true' />
                )}
                <span className='cx-sft-value-chip-text'>{chipLabel}</span>
                <button
                  type='button'
                  className='cx-sft-value-chip-remove'
                  aria-label={t('sidebar.filter.clear.one', { label: chipLabel })}
                  onClick={() =>
                    toggleOption(val)}
                >
                  <Icon name='host:close' className='cx-sft-chip-close-icon' aria-hidden='true' />
                </button>
              </span>
            )
          })}
          {selectedValues.length > maxVisibleChips && (
            <span className='cx-sft-value-chip-more'>+{selectedValues.length - maxVisibleChips}</span>
          )}
        </div>
      )}
    </div>
  )
}

function SegmentedFilterControl({
  item,
  onChange,
}: {
  readonly item: ResolvedSidebarFilterItem
  readonly onChange: (next: unknown) => void
}) {
  const current = typeof item.value === 'string' ? item.value : ''
  return (
    <div
      className='cx-sft-segmented'
      role='radiogroup'
      aria-label={item.label}
      data-sidebar-filter-control='segmented'
      data-filter-id={item.contribution.id}
    >
      {item.options.map(opt => {
        const selected = current === opt.value
        return (
          <button
            key={opt.value}
            type='button'
            role='radio'
            aria-checked={selected}
            disabled={opt.disabled}
            className='cx-sft-segmented-btn'
            data-filter-option={opt.value}
            data-selected={selected ? 'true' : undefined}
            onClick={() => {
              if (!opt.disabled) onChange(opt.value)
            }}
          >
            {opt.statusTone && <span className='cx-sft-status-dot' data-tone={opt.statusTone} aria-hidden='true' />}
            <span className='cx-sft-segmented-label'>{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}

function ToggleFilterControl({
  item,
  locale,
  onChange,
}: {
  readonly item: ResolvedSidebarFilterItem
  readonly locale: SidebarFilterLocale
  readonly onChange: (next: unknown) => void
}) {
  const control = item.contribution.control
  if (control.kind !== 'toggle') return null
  const checked = Boolean(item.value)
  const toggleLabel = resolveLocalizedSidebarFilterText(control.toggleLabel, locale, '')
  return (
    <button
      type='button'
      role='switch'
      aria-checked={checked}
      aria-label={toggleLabel ? `${item.label}: ${toggleLabel}` : item.label}
      className='cx-sft-toggle-btn'
      data-sidebar-filter-control='toggle'
      data-filter-id={item.contribution.id}
      data-checked={checked ? 'true' : undefined}
      onClick={() => onChange(!checked)}
    >
      {toggleLabel && <span className='cx-sft-toggle-text'>{toggleLabel}</span>}
      <span className='cx-sft-switch-track' aria-hidden='true'>
        <span className='cx-sft-switch-thumb' />
      </span>
    </button>
  )
}

export function SidebarFilterTray({
  t,
  locale,
  context,
  items,
  activeCount,
  onChangeValue,
  onResetFilter,
  onResetAll,
  onClose,
}: {
  readonly t: Copy
  readonly locale: SidebarFilterLocale
  readonly context: SidebarFilterCatalogContext
  readonly items: readonly ResolvedSidebarFilterItem[]
  readonly activeCount: number
  readonly onChangeValue: (id: string, nextValue: unknown) => void
  readonly onResetFilter: (id: string) => void
  readonly onResetAll: () => void
  readonly onClose: () => void
}) {
  if (items.length === 0) return null

  return (
    <div
      className='cx-list-filter-tray'
      role='region'
      aria-label={t('sidebar.filter.tray.label')}
      data-sidebar-filter-tray='true'
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className='cx-sft-rows'>
        {items.map(item => {
          const { contribution } = item
          const isStacked = contribution.control.kind === 'segmented' || contribution.control.kind === 'custom'
          return (
            <div
              key={contribution.id}
              className='cx-sft-row'
              data-filter-id={contribution.id}
              data-control-kind={contribution.control.kind}
              data-stacked={isStacked ? 'true' : undefined}
              data-active={item.active ? 'true' : undefined}
            >
              <span className='cx-sft-row-label'>
                <FilterOptionIcon icon={contribution.icon} />
                <span className='cx-sft-row-label-text'>{item.label}</span>
              </span>
              <div className='cx-sft-row-control'>
                {contribution.control.kind === 'select' && (
                  <SelectFilterControl
                    t={t}
                    item={item}
                    locale={locale}
                    onChange={next => onChangeValue(contribution.id, next)}
                    onReset={() => onResetFilter(contribution.id)}
                  />
                )}
                {contribution.control.kind === 'multi-select' && (
                  <MultiSelectFilterControl
                    t={t}
                    item={item}
                    locale={locale}
                    onChange={next => onChangeValue(contribution.id, next)}
                    onReset={() => onResetFilter(contribution.id)}
                  />
                )}
                {contribution.control.kind === 'segmented' && (
                  <SegmentedFilterControl
                    item={item}
                    onChange={next => onChangeValue(contribution.id, next)}
                  />
                )}
                {contribution.control.kind === 'toggle' && (
                  <ToggleFilterControl
                    item={item}
                    locale={locale}
                    onChange={next => onChangeValue(contribution.id, next)}
                  />
                )}
                {contribution.control.kind === 'custom' && (() => {
                  let rendered: ReactNode
                  try {
                    rendered = contribution.control.render({
                      contribution,
                      value: item.value,
                      onChange: next => onChangeValue(contribution.id, next),
                      onReset: () => onResetFilter(contribution.id),
                      options: item.options,
                      context,
                      locale,
                    })
                  } catch {
                    return (
                      <div className='cx-sft-custom-error' role='status'>
                        {t('sidebar.filter.custom.error')}
                      </div>
                    )
                  }
                  return (
                    <SidebarFilterCustomBoundary fallback={t('sidebar.filter.custom.error')}>
                      <div
                        className='cx-sft-custom-host'
                        data-sidebar-filter-control='custom'
                        data-filter-id={contribution.id}
                      >
                        {rendered}
                      </div>
                    </SidebarFilterCustomBoundary>
                  )
                })()}
              </div>
            </div>
          )
        })}
      </div>

      {activeCount > 0 && (
        <div className='cx-sft-footer'>
          <button
            type='button'
            className='cx-sft-reset-btn'
            data-sidebar-filter-reset='true'
            onClick={onResetAll}
          >
            <Icon name='host:reset' className='cx-sft-reset-icon' aria-hidden='true' />
            <span>{t('sidebar.filter.reset')}</span>
          </button>
        </div>
      )}
    </div>
  )
}

export function SidebarActiveFilterChips({
  t,
  activeItems,
  onOpenTray,
  onResetFilter,
}: {
  readonly t: Copy
  readonly activeItems: readonly ResolvedSidebarFilterItem[]
  readonly onOpenTray: () => void
  readonly onResetFilter: (id: string) => void
}) {
  if (activeItems.length === 0) return null

  return (
    <div className='cx-sidebar-active-chips' data-sidebar-active-filters='true'>
      {activeItems.map(item => {
        const text = item.summary ?? item.label
        return (
          <span
            key={item.contribution.id}
            className='cx-sidebar-active-chip'
            data-active-filter-id={item.contribution.id}
          >
            <button
              type='button'
              className='cx-sidebar-active-chip-btn'
              title={text}
              onClick={onOpenTray}
            >
              <FilterOptionIcon icon={item.contribution.icon} />
              <span className='cx-sidebar-active-chip-text'>{text}</span>
            </button>
            <button
              type='button'
              className='cx-sidebar-active-chip-clear'
              aria-label={t('sidebar.filter.clear.one', { label: text })}
              title={t('sidebar.filter.clear.one', { label: text })}
              onClick={() => onResetFilter(item.contribution.id)}
            >
              <Icon name='host:close' className='cx-active-filter-icon' aria-hidden='true' />
            </button>
          </span>
        )
      })}
    </div>
  )
}
