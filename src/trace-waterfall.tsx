import type { CordisXSessionProjection } from 'cordisx/contracts'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { CloseSmallIcon, CopyIcon } from './message-action-icons.js'
import { formatCompactNumber, formatDurationMs } from './trace-analytics.js'
import type { OverviewTurnSummary } from './trace-overview-model.js'
import { TraceOverview } from './trace-overview.js'
import { TraceTimingBreakdown } from './trace-timing-breakdown-ui.js'
import { resolveTraceTurnFocusPlan, type TraceTurnFocusRequest } from './trace-turn-focus.js'
import {
  ColumnHeaderControl,
  type ColumnMenuAnchor,
  ColumnMenuTriggerButton,
  TraceWaterfallColumnMenu,
} from './trace-waterfall-column-menu.js'
import {
  applyWaterfallColumnFiltersAndSort,
  collectColumnFacetCounts,
  EMPTY_WATERFALL_COLUMN_FILTERS,
  hasActiveColumnFilters,
  isTurnGroupedSort,
  type WaterfallColumnFilters,
  type WaterfallColumnId,
  type WaterfallColumnSort,
} from './trace-waterfall-columns.js'
import {
  buildTraceTimelineScale,
  computeScaledRulerTicks,
  formatWallClockMs,
  projectGapToRange,
  remapRangeAcrossScales,
} from './trace-waterfall-gaps.js'
import {
  computeTurnAxisRulerTicks,
  filterWaterfallEntries,
  formatByteSize,
  formatWaterfallSummary,
  FULL_WATERFALL_RANGE,
  isWaterfallRangeBrushed,
  resolveWaterfallBarPosition,
  type TraceWaterfallData,
  type WaterfallAxisMode,
  type WaterfallEntry,
  type WaterfallEntryCategory,
  type WaterfallEntryStatus,
  type WaterfallFilterKind,
  type WaterfallRange,
  type WaterfallTurnSpan,
} from './trace-waterfall-model.js'
import './trace-waterfall.css'
import './trace-waterfall-turn-axis.css'

type InspectorTab = 'payload' | 'timing' | 'response' | 'raw'

type Props = {
  readonly t: Copy
  readonly session?: CordisXSessionProjection
  readonly waterfall: TraceWaterfallData
  readonly sessionId?: string
  readonly totalSpanMs?: number
  readonly selectedStepId?: string
  readonly turnFocusRequest?: TraceTurnFocusRequest
  readonly selectedToolFilter?: string
  readonly narrow: boolean
  readonly onConsumeTurnFocus?: (seq: number) => void
  readonly onToolFilterChange: (toolName: string | undefined) => void
  readonly onSelectTurn: (turnId: string) => void
  readonly onLocateStepInChat: (turnId: string, stepId: string) => void
  readonly onCopyText: (text: string) => void
  readonly onExportJson?: (filename: string, jsonText: string) => void
}

function LocateIcon() {
  return (
    <svg className='cx-wf-btn-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='4.25' stroke='currentColor' strokeWidth='1.4' />
      <path
        d='M8 1.75V3.5M8 12.5V14.25M1.75 8H3.5M12.5 8H14.25'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
      />
    </svg>
  )
}

function categoryTone(entry: WaterfallEntry): WaterfallEntryCategory {
  if (entry.isError) return 'error'
  return entry.category
}

function categoryLabel(category: WaterfallEntryCategory, t: Copy): string {
  if (category === 'reasoning') return t('trace.waterfall.type.reasoning')
  if (category === 'notable-tool') return t('trace.waterfall.type.notable')
  if (category === 'message') return t('trace.waterfall.type.message')
  if (category === 'error') return t('trace.waterfall.type.error')
  return t('trace.waterfall.type.tool')
}

function statusLabel(status: WaterfallEntryStatus, exitCode: number | undefined, t: Copy): string {
  if (status === 'failed') {
    return exitCode !== undefined && exitCode !== 0
      ? `exit ${exitCode}`
      : t('trace.waterfall.status.failed')
  }
  if (status === 'declined') return t('trace.waterfall.status.declined')
  if (status === 'retry') return t('trace.waterfall.status.retry')
  if (status === 'in-progress') return t('trace.waterfall.status.in-progress')
  return t('trace.waterfall.status.completed')
}

function entryTimeText(entry: WaterfallEntry): string {
  if (entry.durationMs !== undefined) return formatDurationMs(entry.durationMs) ?? '0ms'
  return `~${Math.max(1, Math.round(entry.widthPct))}%`
}

function entryOffsetText(entry: WaterfallEntry, axisMode: WaterfallAxisMode): string {
  if (axisMode === 'turn') {
    if (entry.turnOffsetMs !== undefined) {
      const base = `+${formatDurationMs(entry.turnOffsetMs) ?? '0ms'}`
      const dur = formatDurationMs(entry.turnDurationMs)
      return dur ? `${base} / ${dur}` : base
    }
    return `${Math.round(entry.turnStartPct)}%`
  }
  if (entry.startOffsetMs !== undefined) return `+${formatDurationMs(entry.startOffsetMs) ?? '0ms'}`
  return `${Math.round(entry.startPct)}%`
}

const FILTER_KINDS: readonly { readonly id: WaterfallFilterKind; readonly labelKey: Parameters<Copy>[0] }[] = [
  { id: 'all', labelKey: 'trace.waterfall.filter.all' },
  { id: 'reasoning', labelKey: 'trace.waterfall.filter.reasoning' },
  { id: 'tool', labelKey: 'trace.waterfall.filter.tool' },
  { id: 'message', labelKey: 'trace.waterfall.filter.message' },
  { id: 'error', labelKey: 'trace.waterfall.filter.error' },
]

const HEADER_COLUMNS: readonly {
  readonly id: WaterfallColumnId
  readonly className: string
  readonly labelKey: Parameters<Copy>[0]
}[] = [
  { id: 'name', className: 'cx-wf-col cx-wf-col-name', labelKey: 'trace.waterfall.col.name' },
  { id: 'status', className: 'cx-wf-col cx-wf-col-status', labelKey: 'trace.waterfall.col.status' },
  { id: 'type', className: 'cx-wf-col cx-wf-col-type', labelKey: 'trace.waterfall.col.type' },
  { id: 'size', className: 'cx-wf-col cx-wf-col-size', labelKey: 'trace.waterfall.col.size' },
  { id: 'time', className: 'cx-wf-col cx-wf-col-time', labelKey: 'trace.waterfall.col.time' },
]

export function TraceWaterfall({
  t,
  session,
  waterfall,
  sessionId,
  totalSpanMs,
  selectedStepId,
  turnFocusRequest,
  selectedToolFilter,
  narrow,
  onConsumeTurnFocus,
  onToolFilterChange,
  onSelectTurn,
  onLocateStepInChat,
  onCopyText,
  onExportJson,
}: Props) {
  const [typeFilter, setTypeFilter] = useState<WaterfallFilterKind>('all')
  const [axisMode, setAxisMode] = useState<WaterfallAxisMode>('turn')
  const [query, setQuery] = useState('')
  const [columnSort, setColumnSort] = useState<WaterfallColumnSort | null>(null)
  const [columnFilters, setColumnFilters] = useState<WaterfallColumnFilters>(EMPTY_WATERFALL_COLUMN_FILTERS)
  const [openColMenu, setOpenColMenu] = useState<ColumnMenuAnchor | null>(null)
  const [range, setRange] = useState<WaterfallRange>(FULL_WATERFALL_RANGE)
  const [collapseIdleGaps, setCollapseIdleGaps] = useState(true)
  const [gapOverrides, setGapOverrides] = useState<Readonly<Record<string, boolean>>>({})
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)
  const [jumpHighlightId, setJumpHighlightId] = useState<string | undefined>(undefined)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('payload')
  const [hoverTip, setHoverTip] = useState<
    {
      readonly entry: WaterfallEntry
      readonly left: number
      readonly top: number
    } | null
  >(null)
  const rowsRef = useRef<HTMLDivElement>(null)
  const jumpTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const appliedTurnFocusSeqRef = useRef<number | undefined>(undefined)

  useEffect(() => () => {
    if (jumpTimerRef.current !== undefined) clearTimeout(jumpTimerRef.current)
  }, [])

  useEffect(() => {
    setRange(FULL_WATERFALL_RANGE)
    setCollapseIdleGaps(true)
    setGapOverrides({})
  }, [waterfall])

  useEffect(() => {
    setColumnSort(null)
    setColumnFilters(EMPTY_WATERFALL_COLUMN_FILTERS)
    setOpenColMenu(null)
  }, [sessionId])

  const { waterfall: activeWaterfall, scale } = useMemo(
    () => buildTraceTimelineScale(waterfall, { collapseIdleGaps, gapOverrides }),
    [waterfall, collapseIdleGaps, gapOverrides],
  )

  const handleToggleGap = useCallback((gapId: string) => {
    const target = scale.gaps.find(g => g.id === gapId)
    if (!target) return
    const nextOverrides = { ...gapOverrides, [gapId]: !target.collapsed }
    const nextScale = buildTraceTimelineScale(waterfall, {
      collapseIdleGaps,
      gapOverrides: nextOverrides,
    }).scale
    setGapOverrides(nextOverrides)
    setRange(current => remapRangeAcrossScales(current, scale, nextScale))
  }, [collapseIdleGaps, gapOverrides, scale, waterfall])

  const handleToggleAllGaps = useCallback(() => {
    const nextCollapse = scale.collapsedGaps.length === 0
    const nextScale = buildTraceTimelineScale(waterfall, {
      collapseIdleGaps: nextCollapse,
      gapOverrides: {},
    }).scale
    setCollapseIdleGaps(nextCollapse)
    setGapOverrides({})
    setRange(current => remapRangeAcrossScales(current, scale, nextScale))
  }, [scale, waterfall])

  const handleExportRangeJson = useCallback((jsonText: string) => {
    if (onExportJson) {
      const safeId = (sessionId ?? 'session').replace(/[^A-Za-z0-9._-]+/gu, '-').slice(0, 48) || 'session'
      onExportJson(`trace-range-${safeId}.json`, jsonText)
      return
    }
    onCopyText(jsonText)
  }, [onCopyText, onExportJson, sessionId])

  useEffect(() => {
    if (!selectedStepId) return
    const match = activeWaterfall.entries.find(e => e.stepId === selectedStepId)
    if (!match) return
    setSelectedId(match.id)
    setInspectorTab('payload')
    requestAnimationFrame(() => {
      const container = rowsRef.current
      if (!container) return
      const el = Array.from(container.querySelectorAll<HTMLElement>('[data-wf-id]'))
        .find(node => node.dataset.wfId === match.id)
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }, [selectedStepId, activeWaterfall.entries])

  useEffect(() => {
    if (!turnFocusRequest) return
    if (appliedTurnFocusSeqRef.current === turnFocusRequest.seq) return
    const plan = resolveTraceTurnFocusPlan({
      entries: activeWaterfall.entries,
      hasRealTiming: activeWaterfall.hasRealTiming,
      collapsedGaps: scale.collapsedGaps,
      request: turnFocusRequest,
    })
    appliedTurnFocusSeqRef.current = turnFocusRequest.seq
    onConsumeTurnFocus?.(turnFocusRequest.seq)
    if (!plan) return
    setTypeFilter('all')
    setQuery('')
    setColumnFilters(EMPTY_WATERFALL_COLUMN_FILTERS)
    setColumnSort(null)
    setRange(plan.framedRange ?? FULL_WATERFALL_RANGE)
    setSelectedId(plan.targetEntryId)
    setInspectorTab('payload')
    setJumpHighlightId(plan.targetEntryId)
    if (jumpTimerRef.current !== undefined) clearTimeout(jumpTimerRef.current)
    jumpTimerRef.current = setTimeout(() => setJumpHighlightId(undefined), 1400)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const container = rowsRef.current
        if (!container) return
        const el = Array.from(container.querySelectorAll<HTMLElement>('[data-wf-id]'))
          .find(node => node.dataset.wfId === plan.targetEntryId)
        if (!el) return
        const reduceMotion = typeof window !== 'undefined'
          && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        el.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' })
      })
    })
  }, [turnFocusRequest, activeWaterfall, scale.collapsedGaps, onConsumeTurnFocus])

  const baseFilteredEntries = useMemo(
    () =>
      filterWaterfallEntries(activeWaterfall.entries, {
        typeFilter,
        toolFilter: selectedToolFilter,
        query,
        range,
      }),
    [activeWaterfall.entries, typeFilter, selectedToolFilter, query, range],
  )

  const columnFacets = useMemo(
    () => collectColumnFacetCounts(activeWaterfall.entries),
    [activeWaterfall.entries],
  )

  const filteredEntries = useMemo(
    () =>
      applyWaterfallColumnFiltersAndSort(baseFilteredEntries, {
        columnFilters,
        sort: columnSort,
      }),
    [baseFilteredEntries, columnFilters, columnSort],
  )

  const hasColumnOverrides = columnSort !== null || hasActiveColumnFilters(columnFilters)

  const handleToggleColumnMenu = useCallback((column: WaterfallColumnId, buttonEl: HTMLButtonElement) => {
    setOpenColMenu(current => {
      if (current?.column === column) return null
      const rect = buttonEl.getBoundingClientRect()
      return {
        column,
        rect: {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        },
        triggerEl: buttonEl,
      }
    })
  }, [])

  const detailedRulerTicks = useMemo(
    () => computeScaledRulerTicks(range, scale),
    [range, scale],
  )

  const turnSpanById = useMemo(() => {
    const map = new Map<string, WaterfallTurnSpan>()
    for (const span of activeWaterfall.turnSpans) map.set(span.turnId, span)
    return map
  }, [activeWaterfall.turnSpans])

  const activeRulerTicks = useMemo(
    () =>
      axisMode === 'turn'
        ? computeTurnAxisRulerTicks(filteredEntries, activeWaterfall.turnSpans)
        : detailedRulerTicks,
    [axisMode, filteredEntries, activeWaterfall.turnSpans, detailedRulerTicks],
  )

  const projectedRowGaps = useMemo(
    () =>
      axisMode === 'session'
        ? scale.collapsedGaps
          .map(gap => ({ gap, proj: projectGapToRange(gap, range) }))
          .filter(item => item.proj.visible)
        : [],
    [axisMode, scale.collapsedGaps, range],
  )

  const handleJumpToTurn = useCallback((turn: OverviewTurnSummary) => {
    const outsideRange = isWaterfallRangeBrushed(range)
      && (turn.endPct < range.startPct || turn.startPct > range.endPct)
    if (outsideRange) {
      setRange(FULL_WATERFALL_RANGE)
    }

    const matchInFiltered = !outsideRange
      ? filteredEntries.find(e => e.turnNumber === turn.turnNumber)
      : undefined
    const targetId = matchInFiltered?.id ?? turn.firstEntryId
    if (!matchInFiltered && !outsideRange) {
      setTypeFilter('all')
      setQuery('')
      setColumnFilters(EMPTY_WATERFALL_COLUMN_FILTERS)
      setColumnSort(null)
      if (selectedToolFilter) onToolFilterChange(undefined)
    }

    setJumpHighlightId(targetId)
    if (jumpTimerRef.current !== undefined) clearTimeout(jumpTimerRef.current)
    jumpTimerRef.current = setTimeout(() => setJumpHighlightId(undefined), 1400)

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const container = rowsRef.current
        if (!container) return
        const el = Array.from(container.querySelectorAll<HTMLElement>('[data-wf-id]'))
          .find(node => node.dataset.wfId === targetId)
        el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      })
    })
  }, [filteredEntries, onToolFilterChange, range, selectedToolFilter])

  const errorCount = useMemo(
    () => activeWaterfall.entries.filter(e => e.isError || e.isRetry).length,
    [activeWaterfall.entries],
  )

  const selectedEntry = useMemo(
    () => (selectedId ? activeWaterfall.entries.find(e => e.id === selectedId) : undefined),
    [selectedId, activeWaterfall.entries],
  )

  const summaryText = formatWaterfallSummary(
    filteredEntries.length,
    activeWaterfall.entries.length,
    activeWaterfall.totalTokens,
    activeWaterfall.totalSpanMs ?? totalSpanMs,
    t('trace.waterfall.summary.items'),
  )

  const showHoverTip = (entry: WaterfallEntry, el: HTMLElement) => {
    const rect = el.getBoundingClientRect()
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800
    const left = Math.min(Math.max(10, rect.left + 12), Math.max(10, vw - 260))
    const top = rect.top > 120 ? rect.top - 96 : Math.min(rect.bottom + 8, Math.max(10, vh - 110))
    setHoverTip({ entry, left: Math.round(left), top: Math.round(top) })
  }

  const handleLocateSelected = (entry: WaterfallEntry) => {
    if (entry.isActivityStep) onLocateStepInChat(entry.turnId, entry.stepId)
    else onSelectTurn(entry.turnId)
  }

  return (
    <div
      className='cx-wf-shell'
      data-narrow={narrow ? 'true' : undefined}
      data-inspector-open={selectedEntry ? 'true' : undefined}
    >
      <div className='cx-wf-filter-bar'>
        <div className='cx-wf-filter-pills' role='group' aria-label={t('trace.tab.timeline')}>
          {FILTER_KINDS.map(item => {
            const active = typeFilter === item.id
            const showCount = item.id === 'error' && errorCount > 0
            return (
              <button
                key={item.id}
                type='button'
                className='cx-wf-filter-pill'
                data-filter-kind={item.id}
                data-active={active ? 'true' : undefined}
                aria-pressed={active}
                onClick={() => {
                  setTypeFilter(item.id)
                  setColumnFilters(current => current.categories.length > 0 ? { ...current, categories: [] } : current)
                }}
              >
                <span>{t(item.labelKey)}</span>
                {showCount && <span className='cx-wf-filter-badge'>{errorCount}</span>}
              </button>
            )
          })}
          {selectedToolFilter && (
            <button
              type='button'
              className='cx-trace-filter-chip'
              onClick={() => onToolFilterChange(undefined)}
            >
              <span>{selectedToolFilter}</span>
              <span aria-hidden='true'>×</span>
            </button>
          )}
          {hasColumnOverrides && (
            <button
              type='button'
              className='cx-trace-filter-chip'
              data-wf-clear-column-controls='true'
              onClick={() => {
                setColumnSort(null)
                setColumnFilters(EMPTY_WATERFALL_COLUMN_FILTERS)
              }}
            >
              <span>{t('trace.filter.clear')}</span>
              <span aria-hidden='true'>×</span>
            </button>
          )}
        </div>

        <div className='cx-wf-filter-right'>
          <div className='cx-wf-axis-toggle' role='group' aria-label={t('trace.waterfall.axis.label')}>
            <button
              type='button'
              className='cx-wf-axis-btn'
              data-wf-axis-mode='turn'
              data-active={axisMode === 'turn' ? 'true' : undefined}
              aria-pressed={axisMode === 'turn'}
              onClick={() => setAxisMode('turn')}
            >
              {t('trace.waterfall.axis.turn')}
            </button>
            <button
              type='button'
              className='cx-wf-axis-btn'
              data-wf-axis-mode='session'
              data-active={axisMode === 'session' ? 'true' : undefined}
              aria-pressed={axisMode === 'session'}
              onClick={() => setAxisMode('session')}
            >
              {t('trace.waterfall.axis.session')}
            </button>
          </div>
          <div className='cx-wf-search-wrap'>
            <input
              type='search'
              className='cx-wf-search-input'
              value={query}
              placeholder={t('trace.waterfall.search.placeholder')}
              aria-label={t('trace.waterfall.search.placeholder')}
              onChange={event => setQuery(event.currentTarget.value)}
            />
            {query && (
              <button
                type='button'
                className='cx-wf-search-clear'
                aria-label={t('trace.filter.clear')}
                onClick={() => setQuery('')}
              >
                ×
              </button>
            )}
          </div>
          <span className='cx-wf-summary'>{summaryText}</span>
        </div>
      </div>

      <TraceOverview
        t={t}
        waterfall={activeWaterfall}
        range={range}
        errorCount={errorCount}
        narrow={narrow}
        scale={scale}
        filteredEntries={filteredEntries}
        sessionId={sessionId}
        onRangeChange={setRange}
        onJumpToTurn={handleJumpToTurn}
        onToggleGap={handleToggleGap}
        onToggleAllGaps={handleToggleAllGaps}
        onCopyActiveRange={onCopyText}
        onExportActiveRangeJson={handleExportRangeJson}
      />

      <div className='cx-wf-split'>
        <div className='cx-wf-table-pane'>
          <div className='cx-wf-grid-head' role='row'>
            {HEADER_COLUMNS.map(col => (
              <div key={col.id} className={col.className}>
                <ColumnHeaderControl
                  column={col.id}
                  label={t(col.labelKey)}
                  t={t}
                  openColumn={openColMenu?.column}
                  sort={columnSort}
                  columnFilters={columnFilters}
                  typeFilter={typeFilter}
                  onToggleMenu={handleToggleColumnMenu}
                />
              </div>
            ))}
            <div className='cx-wf-col cx-wf-col-ruler'>
              <div className='cx-wf-ruler-ticks' aria-label={t('trace.waterfall.col.waterfall')}>
                {activeRulerTicks.map((tick, idx) => (
                  <span key={`${idx}:${tick}`} className='cx-wf-ruler-tick'>
                    {tick}
                  </span>
                ))}
              </div>
              <ColumnMenuTriggerButton
                column='trigger'
                label={t('trace.waterfall.col.trigger')}
                t={t}
                openColumn={openColMenu?.column}
                sort={columnSort}
                columnFilters={columnFilters}
                typeFilter={typeFilter}
                onToggleMenu={handleToggleColumnMenu}
              />
            </div>
          </div>

          <div ref={rowsRef} className='cx-wf-rows' role='list' data-wf-axis={axisMode}>
            {filteredEntries.length === 0
              ? <p className='cx-wf-empty'>{t('trace.waterfall.empty.filter')}</p>
              : filteredEntries.map((entry, idx) => {
                const prevEntry = idx > 0 ? filteredEntries[idx - 1] : undefined
                const showTurnBand = axisMode === 'turn'
                  && isTurnGroupedSort(columnSort)
                  && (!prevEntry || prevEntry.turnId !== entry.turnId)
                const turnSpan = showTurnBand ? turnSpanById.get(entry.turnId) : undefined
                const turnClock = turnSpan?.absStartMs !== undefined
                  ? formatWallClockMs(turnSpan.absStartMs)
                  : undefined
                const turnDur = formatDurationMs(turnSpan?.durationMs)
                const turnMidDur = turnSpan?.durationMs !== undefined && turnSpan.durationMs > 0
                  ? formatDurationMs(Math.round(turnSpan.durationMs / 2))
                  : undefined
                const tone = categoryTone(entry)
                const isSelected = selectedEntry?.id === entry.id
                const sizeLabel = `~${formatCompactNumber(entry.estTokens)} tok`
                const byteLabel = formatByteSize(entry.byteSize)
                const timeLabel = entryTimeText(entry)
                const barPos = resolveWaterfallBarPosition(entry, range, axisMode)
                return (
                  <Fragment key={entry.id}>
                    {showTurnBand && (
                      <div
                        className='cx-wf-turn-band'
                        role='presentation'
                        data-wf-turn-band={entry.turnNumber}
                      >
                        <div className='cx-wf-turn-band-meta'>
                          <span className='cx-wf-turn-band-num'>#{entry.turnNumber}</span>
                          {turnClock && <span className='cx-wf-turn-band-clock'>{turnClock}</span>}
                          {turnClock && turnDur && <span className='cx-wf-turn-band-sep' aria-hidden='true'>·</span>}
                          {turnDur && <span className='cx-wf-turn-band-dur'>{turnDur}</span>}
                          {turnSpan && (
                            <>
                              <span className='cx-wf-turn-band-sep' aria-hidden='true'>·</span>
                              <span className='cx-wf-turn-band-count'>
                                {turnSpan.entryCount} {t('trace.overview.steps.unit')}
                                {turnSpan.toolCount > 0
                                  ? ` / ${turnSpan.toolCount} ${t('trace.overview.tools.unit')}`
                                  : ''}
                              </span>
                            </>
                          )}
                        </div>
                        <div className='cx-wf-turn-band-ruler' aria-hidden='true'>
                          <span>{turnDur ? '0ms' : '0%'}</span>
                          {turnMidDur ? <span>{turnMidDur}</span> : <span>50%</span>}
                          <span>{turnDur ?? '100%'}</span>
                        </div>
                      </div>
                    )}
                    <button
                      type='button'
                      role='listitem'
                      className='cx-wf-row'
                      data-wf-id={entry.id}
                      data-wf-step-id={entry.stepId}
                      data-wf-turn-id={entry.turnId}
                      data-wf-turn-number={entry.turnNumber}
                      data-wf-category={entry.category}
                      data-selected={isSelected ? 'true' : undefined}
                      data-jump-highlight={jumpHighlightId === entry.id ? 'true' : undefined}
                      data-error={entry.isError ? 'true' : undefined}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedId(current => (current === entry.id ? undefined : entry.id))}
                    >
                      <span className='cx-wf-col cx-wf-col-name'>
                        <span className='cx-wf-type-dot' data-tone={tone} aria-hidden='true' />
                        <span className='cx-wf-name-stack'>
                          <span className='cx-wf-name-line'>
                            <span className='cx-wf-name-text'>{entry.name}</span>
                            <span className='cx-wf-turn-tag'>#{entry.turnNumber}</span>
                          </span>
                          {entry.sublabel && <span className='cx-wf-sublabel'>{entry.sublabel}</span>}
                        </span>
                      </span>

                      <span className='cx-wf-col cx-wf-col-status'>
                        <span className='cx-wf-status-pill' data-status={entry.status}>
                          {statusLabel(entry.status, entry.exitCode, t)}
                        </span>
                      </span>

                      <span className='cx-wf-col cx-wf-col-type'>
                        <span className='cx-wf-type-label' data-tone={tone}>
                          {categoryLabel(entry.category, t)}
                        </span>
                      </span>

                      <span className='cx-wf-col cx-wf-col-size'>
                        <span className='cx-wf-size-primary'>{sizeLabel}</span>
                        <span className='cx-wf-size-secondary'>{byteLabel}</span>
                      </span>

                      <span className='cx-wf-col cx-wf-col-time'>{timeLabel}</span>

                      <span
                        className='cx-wf-col cx-wf-col-bar'
                        onMouseEnter={event => showHoverTip(entry, event.currentTarget)}
                        onMouseLeave={() => setHoverTip(null)}
                      >
                        <span className='cx-wf-bar-grid' aria-hidden='true'>
                          <span className='cx-wf-gridline' style={{ left: '25%' }} />
                          <span className='cx-wf-gridline' style={{ left: '50%' }} />
                          <span className='cx-wf-gridline' style={{ left: '75%' }} />
                          {projectedRowGaps.map(({ gap, proj }) => (
                            <span
                              key={gap.id}
                              className='cx-wf-row-gap-band'
                              style={{ left: `${proj.leftPct}%`, width: `${proj.widthPct}%` }}
                            />
                          ))}
                        </span>
                        <span
                          className='cx-wf-bar'
                          data-tone={tone}
                          data-instant={barPos.widthPct === 0 ? 'true' : undefined}
                          style={{
                            left: `min(calc(100% - 4px), ${barPos.leftPct}%)`,
                            width: `${barPos.widthPct}%`,
                          }}
                        />
                      </span>
                    </button>
                  </Fragment>
                )
              })}
          </div>
        </div>

        {selectedEntry && (
          <aside
            className='cx-wf-inspector'
            data-wf-inspector='true'
            data-wf-inspector-turn-id={selectedEntry.turnId}
            aria-label={selectedEntry.name}
          >
            <div className='cx-wf-inspector-head'>
              <div className='cx-wf-inspector-title'>
                <span className='cx-wf-type-dot' data-tone={categoryTone(selectedEntry)} aria-hidden='true' />
                <strong className='cx-wf-inspector-name'>{selectedEntry.name}</strong>
                <span className='cx-wf-turn-tag'>#{selectedEntry.turnNumber}</span>
                <span className='cx-wf-status-pill' data-status={selectedEntry.status}>
                  {statusLabel(selectedEntry.status, selectedEntry.exitCode, t)}
                </span>
              </div>
              <div className='cx-wf-inspector-head-actions'>
                <button
                  type='button'
                  className='cx-wf-locate-btn'
                  data-wf-locate='true'
                  onClick={() => handleLocateSelected(selectedEntry)}
                >
                  <LocateIcon />
                  <span>{t('trace.waterfall.inspector.locate')}</span>
                </button>
                <button
                  type='button'
                  className='cx-wf-close-btn'
                  aria-label={t('trace.waterfall.inspector.close')}
                  title={t('trace.waterfall.inspector.close')}
                  onClick={() => setSelectedId(undefined)}
                >
                  <CloseSmallIcon className='cx-wf-btn-icon' />
                </button>
              </div>
            </div>

            <div className='cx-wf-inspector-tabs' role='tablist'>
              <button
                type='button'
                role='tab'
                className='cx-wf-inspector-tab'
                aria-selected={inspectorTab === 'payload'}
                data-active={inspectorTab === 'payload' ? 'true' : undefined}
                onClick={() => setInspectorTab('payload')}
              >
                {t('trace.waterfall.inspector.payload')}
              </button>
              <button
                type='button'
                role='tab'
                className='cx-wf-inspector-tab'
                aria-selected={inspectorTab === 'timing'}
                data-active={inspectorTab === 'timing' ? 'true' : undefined}
                onClick={() => setInspectorTab('timing')}
              >
                {t('trace.timing.tab')}
              </button>
              <button
                type='button'
                role='tab'
                className='cx-wf-inspector-tab'
                aria-selected={inspectorTab === 'response'}
                data-active={inspectorTab === 'response' ? 'true' : undefined}
                onClick={() => setInspectorTab('response')}
              >
                {t('trace.waterfall.inspector.response')}
              </button>
              <button
                type='button'
                role='tab'
                className='cx-wf-inspector-tab'
                aria-selected={inspectorTab === 'raw'}
                data-active={inspectorTab === 'raw' ? 'true' : undefined}
                onClick={() => setInspectorTab('raw')}
              >
                {t('trace.waterfall.inspector.raw')}
              </button>
            </div>

            <div className='cx-wf-inspector-body'>
              {inspectorTab === 'payload'
                ? (
                  <>
                    <dl className='cx-wf-meta-list'>
                      <div className='cx-wf-meta-row'>
                        <dt>{t('trace.waterfall.inspector.turn')}</dt>
                        <dd>#{selectedEntry.turnNumber}</dd>
                      </div>
                      <div className='cx-wf-meta-row'>
                        <dt>{t('trace.waterfall.col.type')}</dt>
                        <dd>{categoryLabel(selectedEntry.category, t)}</dd>
                      </div>
                      <div className='cx-wf-meta-row'>
                        <dt>{t('trace.waterfall.col.status')}</dt>
                        <dd>{statusLabel(selectedEntry.status, selectedEntry.exitCode, t)}</dd>
                      </div>
                      {selectedEntry.exitCode !== undefined && (
                        <div className='cx-wf-meta-row'>
                          <dt>{t('trace.waterfall.inspector.exit-code')}</dt>
                          <dd>{selectedEntry.exitCode}</dd>
                        </div>
                      )}
                      <div className='cx-wf-meta-row'>
                        <dt>{t('trace.waterfall.col.size')}</dt>
                        <dd>
                          ~{formatCompactNumber(selectedEntry.estTokens)} tok ({formatByteSize(selectedEntry.byteSize)})
                        </dd>
                      </div>
                      <div className='cx-wf-meta-row'>
                        <dt>
                          {axisMode === 'turn'
                            ? t('trace.waterfall.inspector.turn-offset')
                            : t('trace.waterfall.inspector.offset')}
                        </dt>
                        <dd>{entryOffsetText(selectedEntry, axisMode)}</dd>
                      </div>
                      <div className='cx-wf-meta-row'>
                        <dt>{t('trace.waterfall.inspector.duration')}</dt>
                        <dd>{entryTimeText(selectedEntry)}</dd>
                      </div>
                    </dl>
                    <TraceTimingBreakdown
                      t={t}
                      entry={selectedEntry}
                      entries={waterfall.entries}
                      session={session}
                    />
                    <div className='cx-wf-code-section'>
                      <div className='cx-wf-code-head'>
                        <span>{t('trace.waterfall.inspector.payload')}</span>
                        <button
                          type='button'
                          className='cx-wf-copy-btn'
                          onClick={() => onCopyText(selectedEntry.payloadText)}
                        >
                          <CopyIcon className='cx-wf-btn-icon' />
                          <span>{t('message.copy')}</span>
                        </button>
                      </div>
                      <pre className='cx-wf-code-block'>{selectedEntry.payloadText}</pre>
                    </div>
                  </>
                )
                : inspectorTab === 'timing'
                ? (
                  <TraceTimingBreakdown
                    t={t}
                    entry={selectedEntry}
                    entries={waterfall.entries}
                    session={session}
                  />
                )
                : inspectorTab === 'response'
                ? (
                  selectedEntry.responseText
                    ? (
                      <div className='cx-wf-code-section'>
                        <div className='cx-wf-code-head'>
                          <span>{t('trace.waterfall.inspector.response')}</span>
                          <button
                            type='button'
                            className='cx-wf-copy-btn'
                            onClick={() => onCopyText(selectedEntry.responseText ?? '')}
                          >
                            <CopyIcon className='cx-wf-btn-icon' />
                            <span>{t('message.copy')}</span>
                          </button>
                        </div>
                        <pre className='cx-wf-code-block'>{selectedEntry.responseText}</pre>
                      </div>
                    )
                    : <p className='cx-wf-empty'>{t('trace.waterfall.inspector.no-output')}</p>
                )
                : (
                  <div className='cx-wf-code-section'>
                    <div className='cx-wf-code-head'>
                      <span>{t('trace.waterfall.inspector.raw')}</span>
                      <button
                        type='button'
                        className='cx-wf-copy-btn'
                        onClick={() => onCopyText(selectedEntry.rawJson)}
                      >
                        <CopyIcon className='cx-wf-btn-icon' />
                        <span>{t('message.copy')}</span>
                      </button>
                    </div>
                    <pre className='cx-wf-code-block'>{selectedEntry.rawJson}</pre>
                  </div>
                )}
            </div>
          </aside>
        )}
      </div>

      {hoverTip && (
        <div
          className='cx-wf-hover-tip'
          role='tooltip'
          style={{ left: `${hoverTip.left}px`, top: `${hoverTip.top}px` }}
        >
          <div className='cx-wf-hover-head'>
            <span className='cx-wf-type-dot' data-tone={categoryTone(hoverTip.entry)} aria-hidden='true' />
            <strong>{hoverTip.entry.name}</strong>
            <span className='cx-wf-turn-tag'>#{hoverTip.entry.turnNumber}</span>
          </div>
          <div className='cx-wf-hover-row'>
            <span>
              {axisMode === 'turn'
                ? t('trace.waterfall.inspector.turn-offset')
                : t('trace.waterfall.inspector.offset')}
            </span>
            <span>{entryOffsetText(hoverTip.entry, axisMode)}</span>
          </div>
          <div className='cx-wf-hover-row'>
            <span>{t('trace.waterfall.inspector.duration')}</span>
            <span>{entryTimeText(hoverTip.entry)}</span>
          </div>
          <div className='cx-wf-hover-row'>
            <span>{t('trace.waterfall.col.size')}</span>
            <span>
              ~{formatCompactNumber(hoverTip.entry.estTokens)} tok · {formatByteSize(hoverTip.entry.byteSize)}
            </span>
          </div>
        </div>
      )}
      <TraceWaterfallColumnMenu
        anchor={openColMenu}
        t={t}
        sort={columnSort}
        columnFilters={columnFilters}
        typeFilter={typeFilter}
        facets={columnFacets}
        onClose={() => setOpenColMenu(null)}
        onSortChange={setColumnSort}
        onColumnFiltersChange={setColumnFilters}
        onResetTypeFilter={() => setTypeFilter('all')}
      />
    </div>
  )
}
