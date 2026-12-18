import type { CordisXSessionProjection } from 'cordisx/contracts'
import { type DOMAttributes, useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { CopyIcon } from './message-action-icons.js'
import { formatCompactNumber, type SessionTraceAnalytics } from './trace-analytics.js'
import {
  buildTraceContextTimeline,
  CONTEXT_CATEGORIES,
  type ContextChunkCategory,
  type ContextChunkItem,
  type ContextSortMode,
  filterAndSortContextItems,
  findContextPointForTurn,
} from './trace-context-model.js'
import { formatOneDecimal, formatPercentRatio } from './trace-overview-dashboard-data.js'
import { formatByteSize } from './trace-waterfall-model.js'
import './trace-context-inspector.css'

type DivPointerEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onPointerDown']>>[0]

export type TraceContextFocusRequest = {
  readonly seq: number
  readonly turnId?: string
}

export type TraceContextInspectorProps = {
  readonly t: Copy
  readonly session?: CordisXSessionProjection
  readonly analytics: SessionTraceAnalytics
  readonly narrow: boolean
  readonly focusRequest?: TraceContextFocusRequest
  readonly onInspectStepInTimeline?: (turnId: string, stepId: string) => void
  readonly onLocateStepInChat?: (turnId: string, stepId: string) => void
  readonly onCopyText?: (text: string) => void
}

const CATEGORY_LABEL_KEY: Readonly<Record<ContextChunkCategory, Parameters<Copy>[0]>> = {
  system: 'trace.context.cat.system',
  user: 'trace.context.cat.user',
  assistant: 'trace.context.cat.assistant',
  tool: 'trace.context.cat.tool',
  reasoning: 'trace.context.cat.reasoning',
  compaction: 'trace.context.cat.compaction',
}

const SORT_OPTIONS: readonly { readonly id: ContextSortMode; readonly labelKey: Parameters<Copy>[0] }[] = [
  { id: 'tokens-desc', labelKey: 'trace.context.sort.tokens' },
  { id: 'order-asc', labelKey: 'trace.context.sort.order' },
  { id: 'order-desc', labelKey: 'trace.context.sort.recent' },
]

function utilTone(ratio: number | undefined): 'ok' | 'warn' | 'danger' {
  if (ratio === undefined) return 'ok'
  if (ratio >= 0.85) return 'danger'
  if (ratio >= 0.65) return 'warn'
  return 'ok'
}

function formatDeltaTokens(delta: number): string {
  if (delta === 0) return '±0'
  const sign = delta > 0 ? '+' : '-'
  return `${sign}${formatCompactNumber(Math.abs(delta))}`
}

export function TraceContextInspector({
  t,
  session,
  analytics,
  narrow,
  focusRequest,
  onInspectStepInTimeline,
  onLocateStepInChat,
  onCopyText,
}: TraceContextInspectorProps) {
  const timeline = useMemo(
    () =>
      buildTraceContextTimeline(session, analytics, {
        systemOverhead: t('trace.context.system.overhead'),
        systemOverheadDetail: t('trace.context.system.overhead.detail'),
        userMessage: t('trace.waterfall.msg.user'),
        assistantMessage: t('trace.waterfall.msg.assistant'),
        reasoning: t('reasoning.event'),
        compaction: t('trace.compaction.badge'),
        toolPrefix: t('trace.waterfall.type.tool'),
        attachments: t('trace.context.attachments'),
      }),
    [session, analytics, t],
  )

  const pointCount = timeline.points.length
  const maxIndex = Math.max(0, pointCount - 1)

  const [selectedIndex, setSelectedIndex] = useState<number>(() =>
    focusRequest ? findContextPointForTurn(timeline, focusRequest.turnId) : maxIndex
  )
  const [categoryFilter, setCategoryFilter] = useState<'all' | ContextChunkCategory>('all')
  const [sortBy, setSortBy] = useState<ContextSortMode>('tokens-desc')
  const [query, setQuery] = useState('')
  const [expandedId, setExpandedId] = useState<string | undefined>(undefined)
  const [isScrubbing, setIsScrubbing] = useState(false)

  const chartRef = useRef<HTMLDivElement>(null)
  const dragPointerIdRef = useRef<number | null>(null)
  const appliedFocusSeqRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    setSelectedIndex(current => Math.min(maxIndex, Math.max(0, current)))
  }, [maxIndex])

  useEffect(() => {
    if (!focusRequest) return
    if (appliedFocusSeqRef.current === focusRequest.seq) return
    appliedFocusSeqRef.current = focusRequest.seq
    setSelectedIndex(findContextPointForTurn(timeline, focusRequest.turnId))
    setCategoryFilter('all')
    setQuery('')
  }, [focusRequest, timeline])

  const clampedIndex = Math.min(maxIndex, Math.max(0, selectedIndex))
  const snapshot = useMemo(
    () => timeline.snapshotAt(clampedIndex),
    [timeline, clampedIndex],
  )

  const visibleItems = useMemo(
    () =>
      filterAndSortContextItems(snapshot.items, {
        category: categoryFilter,
        query,
        sortBy,
      }),
    [snapshot.items, categoryFilter, query, sortBy],
  )

  const maxItemTokens = useMemo(
    () => Math.max(1, ...visibleItems.map(item => item.tokens)),
    [visibleItems],
  )

  const scrubberPct = maxIndex > 0 ? (clampedIndex / maxIndex) * 100 : 100

  // Compute readable vertical scale for the mini occupancy chart.
  const chartScaleMax = useMemo(() => {
    const peak = Math.max(1, timeline.peakActiveTokens)
    const win = timeline.contextWindow
    if (win !== undefined && win > 0 && peak >= win * 0.35) {
      return Math.max(win, peak)
    }
    return Math.max(1, Math.round(peak * 1.12))
  }, [timeline.peakActiveTokens, timeline.contextWindow])

  const showWindowLine = timeline.contextWindow !== undefined
    && timeline.contextWindow > 0
    && timeline.contextWindow <= chartScaleMax * 1.01
  const windowLineBottomPct = showWindowLine && timeline.contextWindow
    ? Math.min(100, Math.round((timeline.contextWindow / chartScaleMax) * 100))
    : undefined

  // Downsample visual chart bars smoothly when a session has > 96 events.
  const chartBars = useMemo(() => {
    if (pointCount === 0) return []
    const maxBars = narrow ? 56 : 96
    if (pointCount <= maxBars) {
      return timeline.points.map(pt => ({
        key: pt.id,
        startIdx: pt.index,
        endIdx: pt.index,
        activeTokens: pt.activeTokens,
        heightPct: Math.max(6, Math.min(100, Math.round((pt.activeTokens / chartScaleMax) * 100))),
        isCompaction: pt.isCompaction,
        isPeak: pt.isPeak,
        isSelected: pt.index === clampedIndex,
        isPast: pt.index <= clampedIndex,
      }))
    }
    const stride = pointCount / maxBars
    const bars: Array<{
      readonly key: string
      readonly startIdx: number
      readonly endIdx: number
      readonly activeTokens: number
      readonly heightPct: number
      readonly isCompaction: boolean
      readonly isPeak: boolean
      readonly isSelected: boolean
      readonly isPast: boolean
    }> = []
    for (let i = 0; i < maxBars; i += 1) {
      const startIdx = Math.floor(i * stride)
      const endIdx = Math.min(pointCount - 1, Math.max(startIdx, Math.floor((i + 1) * stride) - 1))
      let peakTok = 0
      let isCompaction = false
      let isPeak = false
      for (let idx = startIdx; idx <= endIdx; idx += 1) {
        const pt = timeline.points[idx]!
        if (pt.activeTokens > peakTok) peakTok = pt.activeTokens
        if (pt.isCompaction) isCompaction = true
        if (pt.isPeak) isPeak = true
      }
      bars.push({
        key: `bar:${startIdx}:${endIdx}`,
        startIdx,
        endIdx,
        activeTokens: peakTok,
        heightPct: Math.max(6, Math.min(100, Math.round((peakTok / chartScaleMax) * 100))),
        isCompaction,
        isPeak,
        isSelected: clampedIndex >= startIdx && clampedIndex <= endIdx,
        isPast: endIdx <= clampedIndex,
      })
    }
    return bars
  }, [pointCount, narrow, timeline.points, chartScaleMax, clampedIndex])

  // Sparse axis labels under the scrubber (`#1`, ..., `#N`).
  const axisTicks = useMemo(() => {
    if (pointCount === 0) return []
    const slots = pointCount === 1 ? 1 : (narrow ? 3 : 5)
    const result: Array<{ readonly key: string; readonly pct: number; readonly label: string }> = []
    for (let i = 0; i < slots; i += 1) {
      const ratio = slots <= 1 ? 0 : i / (slots - 1)
      const idx = Math.round(ratio * maxIndex)
      const pt = timeline.points[idx]
      if (!pt) continue
      const label = pt.timeLabel ? `#${pt.turnNumber} · ${pt.timeLabel}` : `#${pt.turnNumber}`
      result.push({
        key: `tick:${i}:${idx}`,
        pct: ratio * 100,
        label,
      })
    }
    return result
  }, [pointCount, maxIndex, narrow, timeline.points])

  const updateFromClientX = useCallback((clientX: number) => {
    const el = chartRef.current
    if (!el || maxIndex <= 0) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    setSelectedIndex(Math.round(ratio * maxIndex))
  }, [maxIndex])

  const handleTrackPointerDown = (event: DivPointerEvent) => {
    if (event.button !== 0 || pointCount === 0) return
    dragPointerIdRef.current = event.pointerId
    setIsScrubbing(true)
    chartRef.current?.setPointerCapture?.(event.pointerId)
    updateFromClientX(event.clientX)
  }

  const handleTrackPointerMove = (event: DivPointerEvent) => {
    if (dragPointerIdRef.current !== event.pointerId) return
    updateFromClientX(event.clientX)
  }

  const handleTrackPointerUp = (event: DivPointerEvent) => {
    if (dragPointerIdRef.current !== event.pointerId) return
    dragPointerIdRef.current = null
    setIsScrubbing(false)
    if (chartRef.current?.hasPointerCapture?.(event.pointerId)) {
      chartRef.current.releasePointerCapture(event.pointerId)
    }
  }

  if (pointCount === 0) {
    return <p className='cx-trace-empty'>{t('trace.context.empty.session')}</p>
  }

  const activePoint = snapshot.point
  const utilPctText = formatPercentRatio(snapshot.utilizationRatio)
  const tone = utilTone(snapshot.utilizationRatio)
  const isAtPeak = clampedIndex === timeline.peakPointIndex
  const isAtLatest = clampedIndex === maxIndex

  const renderItemActions = (item: ContextChunkItem) => (
    <div className='cx-ctx-payload-actions'>
      {onCopyText && (
        <button
          type='button'
          className='cx-ctx-action-btn'
          onClick={event => {
            event.stopPropagation()
            onCopyText(item.fullText)
          }}
        >
          <CopyIcon className='cx-ctx-btn-icon' />
          <span>{t('message.copy')}</span>
        </button>
      )}
      {item.turnId && item.stepId && onInspectStepInTimeline && (
        <button
          type='button'
          className='cx-ctx-action-btn'
          onClick={event => {
            event.stopPropagation()
            onInspectStepInTimeline(item.turnId!, item.stepId!)
          }}
        >
          <span>{t('trace.context.inspect.timeline')}</span>
        </button>
      )}
      {item.turnId && item.stepId && onLocateStepInChat && (
        <button
          type='button'
          className='cx-ctx-action-btn'
          onClick={event => {
            event.stopPropagation()
            onLocateStepInChat(item.turnId!, item.stepId!)
          }}
        >
          <span>{t('trace.context.inspect.chat')}</span>
        </button>
      )}
    </div>
  )

  return (
    <div
      className='cx-ctx-root'
      data-ctx-inspector='true'
      data-narrow={narrow ? 'true' : undefined}
      data-scrubbing={isScrubbing ? 'true' : undefined}
    >
      {/* 1. Top Draggable Context Timeline Scrubber */}
      <section className='cx-ctx-card cx-ctx-scrubber-card' data-ctx-scrubber='true'>
        <div className='cx-ctx-card-head'>
          <div className='cx-ctx-title-group'>
            <h4 className='cx-ctx-card-title'>{t('trace.context.title')}</h4>
            <span className='cx-ctx-card-hint'>{t('trace.context.hint')}</span>
          </div>
          <div className='cx-ctx-nav-actions'>
            <button
              type='button'
              className='cx-ctx-nav-btn'
              disabled={clampedIndex <= 0}
              aria-label={t('trace.context.prev')}
              title={t('trace.context.prev')}
              onClick={() => setSelectedIndex(i => Math.max(0, i - 1))}
            >
              ‹
            </button>
            <button
              type='button'
              className='cx-ctx-nav-btn'
              disabled={clampedIndex >= maxIndex}
              aria-label={t('trace.context.next')}
              title={t('trace.context.next')}
              onClick={() => setSelectedIndex(i => Math.min(maxIndex, i + 1))}
            >
              ›
            </button>
            <button
              type='button'
              className='cx-ctx-jump-btn'
              data-ctx-jump-peak='true'
              data-active={isAtPeak ? 'true' : undefined}
              onClick={() => setSelectedIndex(timeline.peakPointIndex)}
            >
              {t('trace.context.jump.peak')} #{timeline.peakTurnNumber}
            </button>
            <button
              type='button'
              className='cx-ctx-jump-btn'
              data-active={isAtLatest ? 'true' : undefined}
              onClick={() => setSelectedIndex(maxIndex)}
            >
              {t('trace.context.jump.latest')}
            </button>
          </div>
        </div>

        {/* Active scrubbed point readout */}
        <div className='cx-ctx-point-readout' data-ctx-readout='true'>
          <span className='cx-ctx-turn-chip'>#{activePoint.turnNumber}</span>
          <span className='cx-ctx-point-label'>{activePoint.label}</span>
          {activePoint.timeLabel && <span className='cx-ctx-point-time'>{activePoint.timeLabel}</span>}
          <span
            className='cx-ctx-delta-badge'
            data-delta={activePoint.isCompaction ? 'compaction' : activePoint.deltaTokens < 0 ? 'down' : 'up'}
          >
            {activePoint.isCompaction
              ? `${t('trace.context.compaction.marker')} ${formatDeltaTokens(activePoint.deltaTokens)}`
              : `${formatDeltaTokens(activePoint.deltaTokens)} tok`}
          </span>
          {activePoint.isPeak && <span className='cx-ctx-peak-pill'>{t('trace.context.peak.badge')}</span>}
          <span className='cx-ctx-point-pos'>
            {clampedIndex + 1} / {pointCount}
          </span>
        </div>

        {/* Mini occupancy area/bar chart with interactive drag scrubber */}
        <div
          ref={chartRef}
          className='cx-ctx-chart-track'
          data-ctx-chart='true'
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={handleTrackPointerUp}
          onPointerCancel={handleTrackPointerUp}
        >
          {windowLineBottomPct !== undefined && (
            <span
              className='cx-ctx-window-line'
              style={{ bottom: `${windowLineBottomPct}%` }}
              aria-hidden='true'
            >
              <span className='cx-ctx-window-line-label'>
                {formatCompactNumber(timeline.contextWindow!)}
              </span>
            </span>
          )}
          <div className='cx-ctx-chart-bars' aria-hidden='true'>
            {chartBars.map(bar => (
              <span
                key={bar.key}
                className='cx-ctx-chart-col'
                data-selected={bar.isSelected ? 'true' : undefined}
                data-past={bar.isPast ? 'true' : undefined}
                data-peak={bar.isPeak ? 'true' : undefined}
                data-compaction={bar.isCompaction ? 'true' : undefined}
              >
                {bar.isCompaction && <span className='cx-ctx-compaction-dot' />}
                <span className='cx-ctx-chart-bar' style={{ height: `${bar.heightPct}%` }} />
              </span>
            ))}
          </div>
          <span
            className='cx-ctx-playhead'
            style={{ left: `${scrubberPct}%` }}
            aria-hidden='true'
          >
            <span className='cx-ctx-playhead-knob' />
          </span>
        </div>

        {/* Native accessible range slider synchronized with chart scrubber */}
        <div className='cx-ctx-slider-row'>
          <input
            type='range'
            className='cx-ctx-range-input'
            data-ctx-slider='true'
            min={0}
            max={maxIndex}
            step={1}
            value={clampedIndex}
            aria-label={t('trace.context.scrubber.label')}
            aria-valuetext={`${activePoint.label} · ${formatCompactNumber(snapshot.activeTokens)} tokens`}
            onChange={event => setSelectedIndex(Number(event.currentTarget.value))}
          />
          <div className='cx-ctx-axis-ticks' aria-hidden='true'>
            {axisTicks.map(tick => (
              <span key={tick.key} className='cx-ctx-axis-tick'>
                {tick.label}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 2. Loaded Context Composition Summary */}
      <section className='cx-ctx-card cx-ctx-summary-card' data-ctx-summary='true'>
        <div className='cx-ctx-summary-top'>
          <div className='cx-ctx-summary-metric'>
            <span className='cx-ctx-summary-label'>{t('trace.context.active.tokens')}</span>
            <div className='cx-ctx-summary-value-row'>
              <strong className='cx-ctx-summary-value' data-ctx-active-tokens={snapshot.activeTokens}>
                ~{formatCompactNumber(snapshot.activeTokens)}
              </strong>
              {snapshot.contextWindow && (
                <span className='cx-ctx-summary-limit'>/ {formatCompactNumber(snapshot.contextWindow)}</span>
              )}
              {utilPctText && (
                <span className='cx-ctx-util-badge' data-tone={tone}>
                  {utilPctText}
                </span>
              )}
              <span className='cx-ctx-summary-count'>
                {snapshot.items.length} {t('trace.context.loaded.items')}
              </span>
            </div>
          </div>

          <div className='cx-ctx-summary-badges'>
            {snapshot.lastCompactionTurnNumber !== undefined && (
              <span className='cx-ctx-info-badge' data-tone='warn'>
                #{snapshot.lastCompactionTurnNumber} · {t('trace.context.compaction.reset')}
              </span>
            )}
            {activePoint.cumulativeTurnTokens !== undefined && (
              <span className='cx-ctx-info-badge' data-tone='subtle'>
                {t('trace.context.cumulative.note')} {formatCompactNumber(activePoint.cumulativeTurnTokens)}
              </span>
            )}
          </div>
        </div>

        {/* Context window occupancy progress bar (when model limit is known) */}
        {snapshot.utilizationRatio !== undefined && (
          <div className='cx-ctx-progress-track' aria-hidden='true'>
            <span
              className='cx-ctx-progress-fill'
              data-tone={tone}
              style={{ width: `${Math.max(2, Math.round(snapshot.utilizationRatio * 100))}%` }}
            />
          </div>
        )}

        {/* Category stacked breakdown bar + clickable legend */}
        {snapshot.categoryBreakdown.length > 0 && (
          <>
            <div className='cx-ctx-stack-bar' aria-hidden='true'>
              {snapshot.categoryBreakdown.map(seg => (
                <span
                  key={seg.category}
                  className='cx-ctx-stack-seg'
                  data-category={seg.category}
                  style={{ flexGrow: Math.max(0.5, seg.sharePct) }}
                />
              ))}
            </div>
            <div className='cx-ctx-legend' role='group' aria-label={t('trace.context.col.source')}>
              {snapshot.categoryBreakdown.map(seg => {
                const active = categoryFilter === seg.category
                return (
                  <button
                    key={seg.category}
                    type='button'
                    className='cx-ctx-legend-pill'
                    data-category={seg.category}
                    data-active={active ? 'true' : undefined}
                    aria-pressed={active}
                    onClick={() => setCategoryFilter(curr => (curr === seg.category ? 'all' : seg.category))}
                  >
                    <span className='cx-ctx-dot' data-category={seg.category} aria-hidden='true' />
                    <span>{t(CATEGORY_LABEL_KEY[seg.category])}</span>
                    <span className='cx-ctx-legend-val'>
                      {formatCompactNumber(seg.tokens)} ({formatOneDecimal(seg.sharePct)}%)
                    </span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </section>

      {/* 3. Loaded Context Items Table / List */}
      <section className='cx-ctx-card cx-ctx-items-card' data-ctx-items='true'>
        <div className='cx-ctx-items-toolbar'>
          <div className='cx-ctx-cat-pills' role='group' aria-label={t('trace.context.col.source')}>
            <button
              type='button'
              className='cx-ctx-pill'
              data-active={categoryFilter === 'all' ? 'true' : undefined}
              aria-pressed={categoryFilter === 'all'}
              onClick={() => setCategoryFilter('all')}
            >
              {t('trace.context.cat.all')}
            </button>
            {CONTEXT_CATEGORIES.filter(cat => snapshot.categoryBreakdown.some(b => b.category === cat)).map(cat => {
              const active = categoryFilter === cat
              return (
                <button
                  key={cat}
                  type='button'
                  className='cx-ctx-pill'
                  data-category={cat}
                  data-active={active ? 'true' : undefined}
                  aria-pressed={active}
                  onClick={() => setCategoryFilter(curr => (curr === cat ? 'all' : cat))}
                >
                  <span className='cx-ctx-dot' data-category={cat} aria-hidden='true' />
                  <span>{t(CATEGORY_LABEL_KEY[cat])}</span>
                </button>
              )
            })}
          </div>

          <div className='cx-ctx-toolbar-right'>
            <div className='cx-ctx-search-wrap'>
              <input
                type='search'
                className='cx-ctx-search-input'
                value={query}
                placeholder={t('trace.context.search.placeholder')}
                aria-label={t('trace.context.search.placeholder')}
                onChange={event => setQuery(event.currentTarget.value)}
              />
              {query && (
                <button
                  type='button'
                  className='cx-ctx-search-clear'
                  aria-label={t('trace.filter.clear')}
                  onClick={() => setQuery('')}
                >
                  ×
                </button>
              )}
            </div>
            <div className='cx-ctx-sort-pills' role='tablist' aria-label={t('trace.context.col.tokens')}>
              {SORT_OPTIONS.map(opt => {
                const active = sortBy === opt.id
                return (
                  <button
                    key={opt.id}
                    type='button'
                    role='tab'
                    className='cx-ctx-pill'
                    aria-selected={active}
                    data-active={active ? 'true' : undefined}
                    onClick={() => setSortBy(opt.id)}
                  >
                    {t(opt.labelKey)}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {visibleItems.length === 0
          ? <p className='cx-ctx-empty'>{t('trace.context.empty')}</p>
          : (
            <div className='cx-ctx-item-list' role='list'>
              {visibleItems.map(item => {
                const isExpanded = expandedId === item.id
                const relWidthPct = Math.max(3, Math.round((item.tokens / maxItemTokens) * 100))
                return (
                  <div
                    key={item.id}
                    role='listitem'
                    className='cx-ctx-item-row'
                    data-ctx-item-id={item.id}
                    data-category={item.category}
                    data-expanded={isExpanded ? 'true' : undefined}
                  >
                    <button
                      type='button'
                      className='cx-ctx-item-trigger'
                      aria-expanded={isExpanded}
                      title={isExpanded ? t('trace.context.collapse') : t('trace.context.expand')}
                      onClick={() => setExpandedId(curr => (curr === item.id ? undefined : item.id))}
                    >
                      <div className='cx-ctx-item-top'>
                        <span className='cx-ctx-dot' data-category={item.category} aria-hidden='true' />
                        <span className='cx-ctx-cat-badge' data-category={item.category}>
                          {t(CATEGORY_LABEL_KEY[item.category])}
                        </span>
                        <span className='cx-ctx-item-source'>{item.sourceLabel}</span>
                        {item.originDetail && <span className='cx-ctx-item-origin'>{item.originDetail}</span>}
                        <span className='cx-ctx-item-metrics'>
                          <span className='cx-ctx-item-bytes'>{formatByteSize(item.byteSize)}</span>
                          <span className='cx-ctx-item-tokens'>
                            {item.isMeasuredOverhead ? '' : '~'}
                            {formatCompactNumber(item.tokens)} tok
                          </span>
                          <span className='cx-ctx-item-share'>{formatOneDecimal(item.sharePct)}%</span>
                        </span>
                      </div>

                      {item.preview && <span className='cx-ctx-item-preview'>{item.preview}</span>}

                      <div className='cx-ctx-share-track' aria-hidden='true'>
                        <span
                          className='cx-ctx-share-fill'
                          data-category={item.category}
                          style={{ width: `${relWidthPct}%` }}
                        />
                      </div>
                    </button>

                    {isExpanded && (
                      <div className='cx-ctx-item-payload'>
                        <div className='cx-ctx-payload-head'>
                          <span className='cx-ctx-payload-meta'>
                            {item.sourceLabel}
                            {item.originDetail ? ` · ${item.originDetail}` : ''}
                            {' · '}
                            {formatByteSize(item.byteSize)}
                          </span>
                          {renderItemActions(item)}
                        </div>
                        <pre className='cx-ctx-payload-pre'>
                          {item.fullText.length > 16_000
                            ? `${item.fullText.slice(0, 16_000)}\n… (${formatCompactNumber(item.fullText.length)} chars)`
                            : item.fullText}
                        </pre>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
      </section>
    </div>
  )
}
