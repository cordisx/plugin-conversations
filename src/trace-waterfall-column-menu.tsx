import { useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import {
  DURATION_THRESHOLD_PRESETS,
  isColumnFilterActive,
  resetSingleColumnFilter,
  resolveEffectiveCategoryFilter,
  SIZE_THRESHOLD_PRESETS,
  WATERFALL_CATEGORY_OPTIONS,
  WATERFALL_STATUS_OPTIONS,
  type WaterfallColumnFacets,
  type WaterfallColumnFilters,
  type WaterfallColumnId,
  type WaterfallColumnSort,
  type WaterfallSortDirection,
} from './trace-waterfall-columns.js'
import type { WaterfallEntryCategory, WaterfallEntryStatus, WaterfallFilterKind } from './trace-waterfall-model.js'
import './trace-waterfall-column-menu.css'

export type ColumnMenuAnchor = {
  readonly column: WaterfallColumnId
  readonly rect: {
    readonly left: number
    readonly right: number
    readonly top: number
    readonly bottom: number
  }
  readonly triggerEl: HTMLButtonElement
}

function ColumnSortFilterIcon({
  sortDir,
  filtered,
}: {
  readonly sortDir?: WaterfallSortDirection
  readonly filtered: boolean
}) {
  if (sortDir === 'asc') {
    return (
      <svg className='cx-wf-col-trigger-svg' viewBox='0 0 14 14' fill='none' aria-hidden='true'>
        <path
          d='M7 11.25V2.75M4.25 5.5L7 2.75L9.75 5.5'
          stroke='currentColor'
          strokeWidth='1.45'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  if (sortDir === 'turn-desc') {
    return (
      <svg className='cx-wf-col-trigger-svg' viewBox='0 0 14 14' fill='none' aria-hidden='true'>
        <path
          d='M2.5 3.5H7.25M2.5 7H6.25M2.5 10.5H5.25M10.25 2.75V11.25M8.25 9.25L10.25 11.25L12.25 9.25'
          stroke='currentColor'
          strokeWidth='1.4'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  if (sortDir === 'desc' || sortDir === 'node-desc') {
    return (
      <svg className='cx-wf-col-trigger-svg' viewBox='0 0 14 14' fill='none' aria-hidden='true'>
        <path
          d='M7 2.75V11.25M4.25 8.5L7 11.25L9.75 8.5'
          stroke='currentColor'
          strokeWidth='1.45'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  if (filtered) {
    return (
      <svg className='cx-wf-col-trigger-svg' viewBox='0 0 14 14' fill='none' aria-hidden='true'>
        <path
          d='M2.25 3.25H11.75L8.25 7.35V10.75L5.75 11.75V7.35L2.25 3.25Z'
          fill='currentColor'
          fillOpacity='0.22'
          stroke='currentColor'
          strokeWidth='1.3'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  return (
    <svg className='cx-wf-col-trigger-svg' viewBox='0 0 14 14' fill='none' aria-hidden='true'>
      <path
        d='M2.25 3.5H11.75M4 7H10M5.75 10.5H8.25'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
      />
    </svg>
  )
}

function CheckMarkIcon() {
  return (
    <svg className='cx-wf-col-check-svg' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M2.5 6.25L4.85 8.6L9.5 3.5'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function ColumnMenuTriggerButton({
  column,
  label,
  t,
  openColumn,
  sort,
  columnFilters,
  typeFilter,
  onToggleMenu,
}: {
  readonly column: WaterfallColumnId
  readonly label: string
  readonly t: Copy
  readonly openColumn?: WaterfallColumnId
  readonly sort: WaterfallColumnSort | null
  readonly columnFilters: WaterfallColumnFilters
  readonly typeFilter: WaterfallFilterKind
  readonly onToggleMenu: (column: WaterfallColumnId, buttonEl: HTMLButtonElement) => void
}) {
  const isOpen = openColumn === column
  const sortDir = sort?.column === column ? sort.direction : undefined
  const filtered = isColumnFilterActive(columnFilters, column, typeFilter)
  const active = Boolean(sortDir) || filtered
  const actionLabel = column === 'trigger'
    ? (sortDir === 'turn-desc'
      ? `${label} · ${t('trace.waterfall.col.sort.trigger-turn-desc')}`
      : sortDir === 'node-desc'
      ? `${label} · ${t('trace.waterfall.col.sort.trigger-node-desc')}`
      : `${label} · ${t('trace.waterfall.col.menu.sort-only')}`)
    : `${label} · ${t('trace.waterfall.col.menu.open')}`

  return (
    <button
      type='button'
      className='cx-wf-col-menu-btn'
      data-wf-col-trigger={column}
      data-open={isOpen ? 'true' : undefined}
      data-active={active ? 'true' : undefined}
      data-sort-dir={sortDir}
      data-filtered={filtered ? 'true' : undefined}
      aria-haspopup='menu'
      aria-expanded={isOpen}
      aria-label={actionLabel}
      title={actionLabel}
      onClick={event => {
        event.stopPropagation()
        onToggleMenu(column, event.currentTarget)
      }}
    >
      <ColumnSortFilterIcon sortDir={sortDir} filtered={filtered} />
      {filtered && <span className='cx-wf-col-filter-dot' aria-hidden='true' />}
    </button>
  )
}

export function ColumnHeaderControl({
  column,
  label,
  t,
  openColumn,
  sort,
  columnFilters,
  typeFilter,
  onToggleMenu,
}: {
  readonly column: WaterfallColumnId
  readonly label: string
  readonly t: Copy
  readonly openColumn?: WaterfallColumnId
  readonly sort: WaterfallColumnSort | null
  readonly columnFilters: WaterfallColumnFilters
  readonly typeFilter: WaterfallFilterKind
  readonly onToggleMenu: (column: WaterfallColumnId, buttonEl: HTMLButtonElement) => void
}) {
  return (
    <>
      <span className='cx-wf-col-label'>{label}</span>
      <ColumnMenuTriggerButton
        column={column}
        label={label}
        t={t}
        openColumn={openColumn}
        sort={sort}
        columnFilters={columnFilters}
        typeFilter={typeFilter}
        onToggleMenu={onToggleMenu}
      />
    </>
  )
}

function statusOptionLabel(status: WaterfallEntryStatus, t: Copy): string {
  if (status === 'failed') return t('trace.waterfall.status.failed')
  if (status === 'declined') return t('trace.waterfall.status.declined')
  if (status === 'retry') return t('trace.waterfall.status.retry')
  if (status === 'in-progress') return t('trace.waterfall.status.in-progress')
  return t('trace.waterfall.status.completed')
}

function categoryOptionLabel(category: WaterfallEntryCategory, t: Copy): string {
  if (category === 'reasoning') return t('trace.waterfall.type.reasoning')
  if (category === 'notable-tool') return t('trace.waterfall.type.notable')
  if (category === 'message') return t('trace.waterfall.type.message')
  if (category === 'error') return t('trace.waterfall.type.error')
  return t('trace.waterfall.type.tool')
}

function columnTitle(column: WaterfallColumnId, t: Copy): string {
  if (column === 'name') return t('trace.waterfall.col.name')
  if (column === 'status') return t('trace.waterfall.col.status')
  if (column === 'type') return t('trace.waterfall.col.type')
  if (column === 'size') return t('trace.waterfall.col.size')
  if (column === 'trigger') return t('trace.waterfall.col.trigger')
  return t('trace.waterfall.col.time')
}

function sortLabels(column: WaterfallColumnId, t: Copy): { readonly asc: string; readonly desc: string } {
  if (column === 'name') {
    return { asc: t('trace.waterfall.col.sort.name-asc'), desc: t('trace.waterfall.col.sort.name-desc') }
  }
  if (column === 'size') {
    return { asc: t('trace.waterfall.col.sort.size-asc'), desc: t('trace.waterfall.col.sort.size-desc') }
  }
  if (column === 'time') {
    return { asc: t('trace.waterfall.col.sort.time-asc'), desc: t('trace.waterfall.col.sort.time-desc') }
  }
  return { asc: t('trace.waterfall.col.sort.asc'), desc: t('trace.waterfall.col.sort.desc') }
}

function sizePresetLabel(minTokens: number, t: Copy): string {
  if (minTokens === 0) return t('trace.waterfall.col.filter.all')
  if (minTokens === 1000) return t('trace.waterfall.col.filter.size-1k')
  if (minTokens === 10_000) return t('trace.waterfall.col.filter.size-10k')
  return t('trace.waterfall.col.filter.size-50k')
}

function durationPresetLabel(minDurationMs: number, t: Copy): string {
  if (minDurationMs === 0) return t('trace.waterfall.col.filter.all')
  if (minDurationMs === 100) return t('trace.waterfall.col.filter.time-100ms')
  if (minDurationMs === 1000) return t('trace.waterfall.col.filter.time-1s')
  return t('trace.waterfall.col.filter.time-5s')
}

function toggleListValue<T extends string>(list: readonly T[], value: T): readonly T[] {
  return list.includes(value) ? list.filter(v => v !== value) : [...list, value]
}

export function TraceWaterfallColumnMenu({
  anchor,
  t,
  sort,
  columnFilters,
  typeFilter,
  facets,
  onClose,
  onSortChange,
  onColumnFiltersChange,
  onResetTypeFilter,
}: {
  readonly anchor: ColumnMenuAnchor | null
  readonly t: Copy
  readonly sort: WaterfallColumnSort | null
  readonly columnFilters: WaterfallColumnFilters
  readonly typeFilter: WaterfallFilterKind
  readonly facets: WaterfallColumnFacets
  readonly onClose: () => void
  readonly onSortChange: (next: WaterfallColumnSort | null) => void
  readonly onColumnFiltersChange: (next: WaterfallColumnFilters) => void
  readonly onResetTypeFilter: () => void
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ readonly left: number; readonly top: number } | null>(null)
  const latestOnClose = useRef(onClose)
  latestOnClose.current = onClose

  useLayoutEffect(() => {
    if (!anchor || !menuRef.current) {
      setPosition(null)
      return
    }
    const menuRect = menuRef.current.getBoundingClientRect()
    const vw = window.innerWidth || document.documentElement.clientWidth
    const vh = window.innerHeight || document.documentElement.clientHeight
    const width = menuRect.width || 224
    const height = menuRect.height || 260
    const margin = 8

    // Prefer aligning left edge for left-most column and right edge for right-aligned columns.
    const preferRight = anchor.column === 'size' || anchor.column === 'time' || anchor.column === 'trigger'
    const rawLeft = preferRight ? anchor.rect.right - width : anchor.rect.left
    const left = Math.min(Math.max(margin, rawLeft), Math.max(margin, vw - width - margin))

    const belowTop = anchor.rect.bottom + 4
    const aboveTop = anchor.rect.top - height - 4
    const top = belowTop + height <= vh - margin
      ? belowTop
      : aboveTop >= margin
      ? aboveTop
      : Math.max(margin, vh - height - margin)

    setPosition({ left: Math.round(left), top: Math.round(top) })
  }, [anchor])

  useEffect(() => {
    if (!anchor) return
    const triggerEl = anchor.triggerEl
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node) {
        if (menuRef.current?.contains(target)) return
        if (triggerEl.contains(target)) return
      }
      latestOnClose.current()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        latestOnClose.current()
        queueMicrotask(() => {
          if (triggerEl.isConnected) triggerEl.focus({ preventScroll: true })
        })
      }
    }
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      latestOnClose.current()
    }
    const onResize = () => latestOnClose.current()

    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [anchor])

  if (!anchor) return null

  const { column } = anchor
  const labels = sortLabels(column, t)
  const isSortedCol = sort?.column === column
  const isFiltered = isColumnFilterActive(columnFilters, column, typeFilter)
  const hasAnyColumnState = isSortedCol || isFiltered
  const effectiveCategories = resolveEffectiveCategoryFilter(columnFilters.categories, typeFilter)

  const handleResetColumn = () => {
    if (isSortedCol) onSortChange(null)
    onColumnFiltersChange(resetSingleColumnFilter(columnFilters, column))
    if (column === 'type' && typeFilter !== 'all') onResetTypeFilter()
  }

  return (
    <div
      ref={menuRef}
      role='menu'
      aria-label={`${columnTitle(column, t)} · ${t('trace.waterfall.col.menu.open')}`}
      className='cx-wf-col-dropdown'
      data-wf-col-dropdown={column}
      data-positioned={position !== null ? 'true' : undefined}
      style={{
        left: `${position?.left ?? anchor.rect.left}px`,
        top: `${position?.top ?? anchor.rect.bottom + 4}px`,
      }}
      onClick={event => event.stopPropagation()}
    >
      <div className='cx-wf-col-dropdown-head'>
        <span className='cx-wf-col-dropdown-title'>{columnTitle(column, t)}</span>
        {hasAnyColumnState && (
          <button
            type='button'
            className='cx-wf-col-reset-btn'
            data-wf-col-reset={column}
            onClick={handleResetColumn}
          >
            {t('trace.waterfall.col.filter.reset')}
          </button>
        )}
      </div>

      <div className='cx-wf-col-section-label'>{t('trace.waterfall.col.sort.section')}</div>
      {column === 'trigger'
        ? (
          <div className='cx-wf-col-option-list'>
            <button
              type='button'
              role='menuitemradio'
              aria-checked={!isSortedCol}
              className='cx-wf-col-option cx-wf-col-option-stacked'
              data-wf-sort-option='default'
              data-active={!isSortedCol ? 'true' : undefined}
              onClick={() => {
                onSortChange(null)
                onClose()
              }}
            >
              <span className='cx-wf-col-option-check'>{!isSortedCol && <CheckMarkIcon />}</span>
              <span className='cx-wf-col-option-text'>
                <span className='cx-wf-col-option-label'>{t('trace.waterfall.col.sort.trigger-default')}</span>
                <span className='cx-wf-col-option-desc'>{t('trace.waterfall.col.sort.trigger-default-desc')}</span>
              </span>
            </button>
            <button
              type='button'
              role='menuitemradio'
              aria-checked={isSortedCol && sort.direction === 'turn-desc'}
              className='cx-wf-col-option cx-wf-col-option-stacked'
              data-wf-sort-option='turn-desc'
              data-active={isSortedCol && sort.direction === 'turn-desc' ? 'true' : undefined}
              onClick={() => {
                onSortChange({ column: 'trigger', direction: 'turn-desc' })
                onClose()
              }}
            >
              <span className='cx-wf-col-option-check'>
                {isSortedCol && sort.direction === 'turn-desc' && <CheckMarkIcon />}
              </span>
              <span className='cx-wf-col-option-text'>
                <span className='cx-wf-col-option-label'>{t('trace.waterfall.col.sort.trigger-turn-desc')}</span>
                <span className='cx-wf-col-option-desc'>{t('trace.waterfall.col.sort.trigger-turn-desc-desc')}</span>
              </span>
            </button>
            <button
              type='button'
              role='menuitemradio'
              aria-checked={isSortedCol && sort.direction === 'node-desc'}
              className='cx-wf-col-option cx-wf-col-option-stacked'
              data-wf-sort-option='node-desc'
              data-active={isSortedCol && sort.direction === 'node-desc' ? 'true' : undefined}
              onClick={() => {
                onSortChange({ column: 'trigger', direction: 'node-desc' })
                onClose()
              }}
            >
              <span className='cx-wf-col-option-check'>
                {isSortedCol && sort.direction === 'node-desc' && <CheckMarkIcon />}
              </span>
              <span className='cx-wf-col-option-text'>
                <span className='cx-wf-col-option-label'>{t('trace.waterfall.col.sort.trigger-node-desc')}</span>
                <span className='cx-wf-col-option-desc'>{t('trace.waterfall.col.sort.trigger-node-desc-desc')}</span>
              </span>
            </button>
          </div>
        )
        : (
          <>
            <div className='cx-wf-col-option-list'>
              <button
                type='button'
                role='menuitemradio'
                aria-checked={!isSortedCol}
                className='cx-wf-col-option'
                data-wf-sort-option='default'
                data-active={!isSortedCol ? 'true' : undefined}
                onClick={() => {
                  onSortChange(null)
                  onClose()
                }}
              >
                <span className='cx-wf-col-option-check'>{!isSortedCol && <CheckMarkIcon />}</span>
                <span className='cx-wf-col-option-label'>{t('trace.waterfall.col.sort.default')}</span>
              </button>
              <button
                type='button'
                role='menuitemradio'
                aria-checked={isSortedCol && sort.direction === 'asc'}
                className='cx-wf-col-option'
                data-wf-sort-option='asc'
                data-active={isSortedCol && sort.direction === 'asc' ? 'true' : undefined}
                onClick={() => {
                  onSortChange({ column, direction: 'asc' })
                  onClose()
                }}
              >
                <span className='cx-wf-col-option-check'>
                  {isSortedCol && sort.direction === 'asc' && <CheckMarkIcon />}
                </span>
                <span className='cx-wf-col-option-label'>{labels.asc}</span>
              </button>
              <button
                type='button'
                role='menuitemradio'
                aria-checked={isSortedCol && sort.direction === 'desc'}
                className='cx-wf-col-option'
                data-wf-sort-option='desc'
                data-active={isSortedCol && sort.direction === 'desc' ? 'true' : undefined}
                onClick={() => {
                  onSortChange({ column, direction: 'desc' })
                  onClose()
                }}
              >
                <span className='cx-wf-col-option-check'>
                  {isSortedCol && sort.direction === 'desc' && <CheckMarkIcon />}
                </span>
                <span className='cx-wf-col-option-label'>{labels.desc}</span>
              </button>
            </div>

            <div className='cx-wf-col-divider' role='separator' />

            <div className='cx-wf-col-section-label'>{t('trace.waterfall.col.filter.section')}</div>
          </>
        )}

      {column === 'name' && (
        <div className='cx-wf-col-filter-body'>
          <div className='cx-wf-col-input-wrap'>
            <input
              type='search'
              className='cx-wf-col-input'
              data-wf-col-name-input='true'
              value={columnFilters.nameQuery}
              placeholder={t('trace.waterfall.col.filter.name-placeholder')}
              aria-label={t('trace.waterfall.col.filter.name-placeholder')}
              onChange={event => onColumnFiltersChange({ ...columnFilters, nameQuery: event.currentTarget.value })}
            />
          </div>
          {facets.topNames.length > 0 && (
            <>
              <div className='cx-wf-col-sublabel'>{t('trace.waterfall.col.filter.top-names')}</div>
              <div className='cx-wf-col-option-list cx-wf-col-scroll-list'>
                {facets.topNames.map(item => {
                  const checked = columnFilters.toolNames.includes(item.name)
                  return (
                    <button
                      key={item.name}
                      type='button'
                      role='menuitemcheckbox'
                      aria-checked={checked}
                      className='cx-wf-col-option'
                      data-wf-filter-name={item.name}
                      data-active={checked ? 'true' : undefined}
                      onClick={() =>
                        onColumnFiltersChange({
                          ...columnFilters,
                          toolNames: toggleListValue(columnFilters.toolNames, item.name),
                        })}
                    >
                      <span className='cx-wf-col-checkbox' data-checked={checked ? 'true' : undefined}>
                        {checked && <CheckMarkIcon />}
                      </span>
                      <span className='cx-wf-col-option-label cx-wf-col-mono'>{item.name}</span>
                      <span className='cx-wf-col-option-count'>{item.count}</span>
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}

      {column === 'status' && (
        <div className='cx-wf-col-option-list'>
          {WATERFALL_STATUS_OPTIONS.map(status => {
            const checked = columnFilters.statuses.includes(status)
            const count = facets.statusCounts[status]
            return (
              <button
                key={status}
                type='button'
                role='menuitemcheckbox'
                aria-checked={checked}
                className='cx-wf-col-option'
                data-wf-filter-status={status}
                data-active={checked ? 'true' : undefined}
                onClick={() =>
                  onColumnFiltersChange({
                    ...columnFilters,
                    statuses: toggleListValue(columnFilters.statuses, status),
                  })}
              >
                <span className='cx-wf-col-checkbox' data-checked={checked ? 'true' : undefined}>
                  {checked && <CheckMarkIcon />}
                </span>
                <span className='cx-wf-col-option-label'>{statusOptionLabel(status, t)}</span>
                <span className='cx-wf-col-option-count'>{count}</span>
              </button>
            )
          })}
        </div>
      )}

      {column === 'type' && (
        <div className='cx-wf-col-option-list'>
          {WATERFALL_CATEGORY_OPTIONS.map(category => {
            const checked = effectiveCategories.includes(category)
            const count = facets.categoryCounts[category]
            return (
              <button
                key={category}
                type='button'
                role='menuitemcheckbox'
                aria-checked={checked}
                className='cx-wf-col-option'
                data-wf-filter-type={category}
                data-active={checked ? 'true' : undefined}
                onClick={() => {
                  const base = columnFilters.categories.length > 0
                    ? columnFilters.categories
                    : effectiveCategories
                  const next = toggleListValue(base, category)
                  if (typeFilter !== 'all') onResetTypeFilter()
                  onColumnFiltersChange({ ...columnFilters, categories: next })
                }}
              >
                <span className='cx-wf-col-checkbox' data-checked={checked ? 'true' : undefined}>
                  {checked && <CheckMarkIcon />}
                </span>
                <span className='cx-wf-col-option-label'>{categoryOptionLabel(category, t)}</span>
                <span className='cx-wf-col-option-count'>{count}</span>
              </button>
            )
          })}
        </div>
      )}

      {column === 'size' && (
        <div className='cx-wf-col-option-list'>
          {SIZE_THRESHOLD_PRESETS.map(threshold => {
            const checked = columnFilters.minTokens === threshold
            return (
              <button
                key={threshold}
                type='button'
                role='menuitemradio'
                aria-checked={checked}
                className='cx-wf-col-option'
                data-wf-filter-size={threshold}
                data-active={checked ? 'true' : undefined}
                onClick={() => {
                  onColumnFiltersChange({ ...columnFilters, minTokens: threshold })
                  onClose()
                }}
              >
                <span className='cx-wf-col-option-check'>{checked && <CheckMarkIcon />}</span>
                <span className='cx-wf-col-option-label'>{sizePresetLabel(threshold, t)}</span>
              </button>
            )
          })}
        </div>
      )}

      {column === 'time' && (
        <div className='cx-wf-col-option-list'>
          {DURATION_THRESHOLD_PRESETS.map(threshold => {
            const checked = columnFilters.minDurationMs === threshold
            return (
              <button
                key={threshold}
                type='button'
                role='menuitemradio'
                aria-checked={checked}
                className='cx-wf-col-option'
                data-wf-filter-time={threshold}
                data-active={checked ? 'true' : undefined}
                onClick={() => {
                  onColumnFiltersChange({ ...columnFilters, minDurationMs: threshold })
                  onClose()
                }}
              >
                <span className='cx-wf-col-option-check'>{checked && <CheckMarkIcon />}</span>
                <span className='cx-wf-col-option-label'>{durationPresetLabel(threshold, t)}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
