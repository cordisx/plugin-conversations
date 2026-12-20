import { Component, type ReactNode, useRef, useState } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import {
  resolveLocalizedSidebarFilterText,
  type SidebarFilterCatalogContext,
  type SidebarFilterLocale,
  type SidebarFilterOption,
} from './conversation-sidebar-filter-contract.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import {
  FilterChevronGlyph,
  FilterOptionIcon,
  FilterRowIconSlot,
  OptionCheckBox,
  SidebarFilterIcon,
} from './sidebar-filter-icons.js'
import type { ResolvedSidebarFilterItem } from './use-sidebar-filters.js'
import './sidebar-filter-tray.css'

export { SidebarFilterIcon }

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

function FilterRowClearButton({
  label,
  filterId,
  onClick,
}: {
  readonly label: string
  readonly filterId: string
  readonly onClick: () => void
}) {
  return (
    <button
      type='button'
      className='cx-sft-row-clear'
      data-sidebar-filter-clear={filterId}
      aria-label={label}
      title={label}
      onClick={event => {
        event.stopPropagation()
        onClick()
      }}
    >
      <Icon name='host:close' className='cx-sft-row-clear-icon' aria-hidden='true' />
    </button>
  )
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

  const clearLabel = t('sidebar.filter.clear.one', { label: item.summary ?? item.label })

  return (
    <div className='cx-sft-select-wrap' data-active={item.active ? 'true' : undefined}>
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
            title={item.label}
            aria-haspopup='menu'
            aria-expanded={open}
            onClick={() => setOpen(cur => !cur)}
          >
            <FilterRowIconSlot icon={item.contribution.icon} label={item.label} />
            <span className='cx-sft-select-main'>
              {selectedOption?.statusTone && (
                <span className='cx-sft-status-dot' data-tone={selectedOption.statusTone} aria-hidden='true' />
              )}
              <span className='cx-sft-select-value'>{displayLabel}</span>
            </span>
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
      {item.active && (
        <FilterRowClearButton
          label={clearLabel}
          filterId={item.contribution.id}
          onClick={() => {
            setOpen(false)
            onReset()
            requestAnimationFrame(() => triggerRef.current?.focus())
          }}
        />
      )}
    </div>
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
  const clearLabel = t('sidebar.filter.clear.one', { label: item.summary ?? item.label })

  return (
    <div className='cx-sft-multiselect-wrap'>
      <div className='cx-sft-select-wrap' data-active={item.active ? 'true' : undefined}>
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
              title={item.label}
              aria-haspopup='menu'
              aria-expanded={open}
              onClick={() => setOpen(cur => !cur)}
            >
              <FilterRowIconSlot icon={item.contribution.icon} label={item.label} />
              <span className='cx-sft-select-main'>
                {selectedValues.length === 1 && selectedOptions[0]?.statusTone && (
                  <span className='cx-sft-status-dot' data-tone={selectedOptions[0].statusTone} aria-hidden='true' />
                )}
                <span className='cx-sft-select-value'>{triggerText}</span>
              </span>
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
        {item.active && (
          <FilterRowClearButton
            label={clearLabel}
            filterId={item.contribution.id}
            onClick={() => {
              setOpen(false)
              onReset()
              requestAnimationFrame(() => triggerRef.current?.focus())
            }}
          />
        )}
      </div>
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
  const visibleLabel = toggleLabel || item.label
  return (
    <button
      type='button'
      role='switch'
      aria-checked={checked}
      aria-label={toggleLabel ? `${item.label}: ${toggleLabel}` : item.label}
      title={item.label}
      className='cx-sft-toggle-btn'
      data-sidebar-filter-control='toggle'
      data-filter-id={item.contribution.id}
      data-checked={checked ? 'true' : undefined}
      onClick={() => onChange(!checked)}
    >
      <FilterRowIconSlot icon={item.contribution.icon} label={item.label} />
      <span className='cx-sft-toggle-text'>{visibleLabel}</span>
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
      {activeCount >= 2 && (
        <div className='cx-sft-header' data-sidebar-filter-header='true'>
          <span className='cx-sft-header-count'>
            {t('sidebar.filter.active.count', { count: activeCount })}
          </span>
          <button
            type='button'
            className='cx-sft-reset-btn'
            data-sidebar-filter-reset='true'
            onClick={onResetAll}
          >
            <Icon name='host:reset' className='cx-sft-reset-icon' aria-hidden='true' />
            <span>{t('sidebar.filter.reset.all')}</span>
          </button>
        </div>
      )}

      <div className='cx-sft-rows'>
        {items.map(item => {
          const { contribution } = item
          const kind = contribution.control.kind
          const hasEmbeddedLeadingIcon = kind === 'select' || kind === 'multi-select' || kind === 'toggle'
          return (
            <div
              key={contribution.id}
              className='cx-sft-row'
              data-filter-id={contribution.id}
              data-control-kind={kind}
              data-embedded-icon={hasEmbeddedLeadingIcon ? 'true' : undefined}
              data-active={item.active ? 'true' : undefined}
            >
              {!hasEmbeddedLeadingIcon && <FilterRowIconSlot icon={contribution.icon} label={item.label} />}
              <div className='cx-sft-row-control'>
                {kind === 'select' && (
                  <SelectFilterControl
                    t={t}
                    item={item}
                    locale={locale}
                    onChange={next => onChangeValue(contribution.id, next)}
                    onReset={() => onResetFilter(contribution.id)}
                  />
                )}
                {kind === 'multi-select' && (
                  <MultiSelectFilterControl
                    t={t}
                    item={item}
                    locale={locale}
                    onChange={next => onChangeValue(contribution.id, next)}
                    onReset={() => onResetFilter(contribution.id)}
                  />
                )}
                {kind === 'segmented' && (
                  <SegmentedFilterControl
                    item={item}
                    onChange={next => onChangeValue(contribution.id, next)}
                  />
                )}
                {kind === 'toggle' && (
                  <ToggleFilterControl
                    item={item}
                    locale={locale}
                    onChange={next => onChangeValue(contribution.id, next)}
                  />
                )}
                {kind === 'custom' && (() => {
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
    </div>
  )
}

export function SidebarActiveFilterChips({
  t,
  activeItems,
  onOpenTray,
  onResetFilter,
  onResetAll,
}: {
  readonly t: Copy
  readonly activeItems: readonly ResolvedSidebarFilterItem[]
  readonly onOpenTray: () => void
  readonly onResetFilter: (id: string) => void
  readonly onResetAll?: () => void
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
      {activeItems.length >= 2 && onResetAll && (
        <button
          type='button'
          className='cx-sidebar-active-reset'
          data-sidebar-filter-reset='true'
          aria-label={t('sidebar.filter.reset.all')}
          title={t('sidebar.filter.reset.all')}
          onClick={onResetAll}
        >
          <Icon name='host:reset' className='cx-sft-reset-icon' aria-hidden='true' />
          <span>{t('sidebar.filter.reset')}</span>
        </button>
      )}
    </div>
  )
}
