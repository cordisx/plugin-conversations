import type { CordisXSessionProjection } from 'cordisx/contracts'
import {
  type CSSProperties,
  type DOMAttributes,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'
import type { Copy } from './locales.js'
import type { SessionTimelineIndex } from './timeline-index.js'
import { formatCompactNumber, type SessionTraceAnalytics } from './trace-analytics.js'
import { getCachedCompletedTurnsMap } from './trace-context-cache.js'
import { TraceContextDetail } from './trace-context-detail.js'
import { isCurrentIntraTurnStepItem, TraceContextIntraTurnTimeline } from './trace-context-intra-turn.js'
import { buildContextTimelineLabels } from './trace-context-labels.js'
import { buildContextChartBars } from './trace-context-full-timeline.js'
import {
  buildTraceContextTimeline,
  CONTEXT_CATEGORIES,
  type ContextChunkCategory,
  type ContextSortMode,
  type ContextTimelinePoint,
  filterAndSortContextItems,
  findContextPointForTurn,
  isPureUnloadedHistoryChunk,
  resolveChartBarIndexForPoint,
  resolvePointBarCenterPct,
} from './trace-context-model.js'
import { formatOneDecimal, formatPercentRatio } from './trace-overview-dashboard-data.js'
import { TraceSplitResizer } from './trace-split-resizer.js'
import { TabBarChartDescIcon, TabListOrderedIcon, TabRecentIcon } from './trace-tab-icons.js'
import { formatByteSize } from './trace-waterfall-model.js'
import {
  resolveContextBackfillSessionKey,
  useStableContextPlayhead,
  useTraceContextBackfill,
} from './use-trace-context-backfill.js'
import {
  type ContextTurnFetchOutcome,
  TraceContextSummaryPanel,
  useContextTurnFetch,
} from './trace-context-summary-panel.js'
import { useTraceSplitResize } from './use-trace-split-resize.js'
import './trace-context-inspector.css'
import './trace-context-backfill.css'
import './trace-context-full-timeline.css'

type DivPointerEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onPointerDown']>>[0]
type DivKeyboardEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onKeyDown']>>[0]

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
  readonly timelineIndex?: SessionTimelineIndex
  readonly hasOlderTurns?: boolean
  readonly loadingOlderTurns?: boolean
  readonly onLoadOlderTurns?: () => Promise<void> | void
  readonly onFetchContextTurn?: (turnId: string) => Promise<ContextTurnFetchOutcome>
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

function SortTabIcon({ sortId }: { readonly sortId: ContextSortMode }) {
  if (sortId === 'tokens-desc') return <TabBarChartDescIcon size={12} />
  if (sortId === 'order-asc') return <TabListOrderedIcon size={12} />
  return <TabRecentIcon size={12} />
}

const TOOLTIP_WIDTH_PX = 268
const TOOLTIP_MARGIN_PX = 12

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

type HoverTooltipState = {
  readonly pointIndex: number
  readonly barIndex: number
  readonly pct: number
  readonly left: number
  readonly top: number
}

function computeTooltipCoords(clientX: number, rect: DOMRect): { readonly left: number; readonly top: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const left = Math.min(
    Math.max(TOOLTIP_MARGIN_PX, clientX - TOOLTIP_WIDTH_PX / 2),
    Math.max(TOOLTIP_MARGIN_PX, vw - TOOLTIP_WIDTH_PX - TOOLTIP_MARGIN_PX),
  )
  const preferBelow = rect.bottom + 8
  const top = preferBelow + 128 <= vh ? preferBelow : Math.max(TOOLTIP_MARGIN_PX, rect.top - 126)
  return { left, top }
}

/**
 * Sticky, compact Context Inspector with direct-scrub occupancy timeline, prominent compaction
 * markers, single-row filter/search/sort toolbar, and a split right-side detail panel.
 */
export function TraceContextInspector({
  t,
  session,
  analytics,
  narrow,
  focusRequest,
  timelineIndex,
  hasOlderTurns,
  loadingOlderTurns,
  onLoadOlderTurns,
  onFetchContextTurn,
  onInspectStepInTimeline,
  onLocateStepInChat,
  onCopyText,
}: TraceContextInspectorProps) {
  const sessionKey = resolveContextBackfillSessionKey(session, analytics.sessionId)
  const [cacheVersion, setCacheVersion] = useState(0)
  const timeline = useMemo(
    () =>
      buildTraceContextTimeline(session, analytics, buildContextTimelineLabels(t), {
        ...(timelineIndex ? { timelineIndex } : {}),
        cachedTurns: getCachedCompletedTurnsMap(sessionKey),
      }),
    [session, analytics, t, timelineIndex, sessionKey, cacheVersion],
  )

  const pointCount = timeline.points.length
  const maxIndex = Math.max(0, pointCount - 1)
  const { isBackfilling } = useTraceContextBackfill({
    enabled: true,
    session,
    sessionKey,
    ...(timelineIndex ? { timelineIndex } : {}),
    hasOlderTurns,
    loadingOlderTurns,
    onLoadOlderTurns,
  })

  const { selectedIndex, setSelectedIndex, jumpToAnchoredIndex } = useStableContextPlayhead({
    points: timeline.points,
    initialIndex: focusRequest ? findContextPointForTurn(timeline, focusRequest.turnId) : maxIndex,
  })
  const [categoryFilter, setCategoryFilter] = useState<'all' | ContextChunkCategory>('all')
  const [sortBy, setSortBy] = useState<ContextSortMode>('tokens-desc')
  const [query, setQuery] = useState('')
  const [selectedItemId, setSelectedItemId] = useState<string | undefined>(undefined)
  const [highlightedCategory, setHighlightedCategory] = useState<ContextChunkCategory | undefined>(undefined)
  const [pendingCategoryJump, setPendingCategoryJump] = useState<ContextChunkCategory | undefined>(undefined)
  const [isScrubbing, setIsScrubbing] = useState(false)
  const [hoverTip, setHoverTip] = useState<HoverTooltipState | null>(null)

  const chartRef = useRef<HTMLDivElement>(null)
  const plotRef = useRef<HTMLDivElement>(null)
  const itemListRef = useRef<HTMLDivElement>(null)
  const splitRef = useRef<HTMLDivElement>(null)
  const dragPointerIdRef = useRef<number | null>(null)
  const appliedFocusSeqRef = useRef<number | undefined>(undefined)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const { detailWidthPx, splitterProps } = useTraceSplitResize({ containerRef: splitRef, disabled: narrow })

  useEffect(() => () => {
    if (highlightTimerRef.current !== undefined) clearTimeout(highlightTimerRef.current)
  }, [])

  useEffect(() => {
    if (!focusRequest) return
    if (appliedFocusSeqRef.current === focusRequest.seq) return
    appliedFocusSeqRef.current = focusRequest.seq
    jumpToAnchoredIndex(findContextPointForTurn(timeline, focusRequest.turnId))
    setCategoryFilter('all')
    setQuery('')
  }, [focusRequest, timeline, jumpToAnchoredIndex])

  const clampedIndex = Math.min(maxIndex, Math.max(0, selectedIndex))
  const snapshot = useMemo(
    () => timeline.snapshotAt(clampedIndex),
    [timeline, clampedIndex],
  )
  const turnFetch = useContextTurnFetch({
    sessionKey,
    activeTurnId: snapshot.point.turnId,
    isSummaryOnly: snapshot.isSummaryOnly === true,
    isScrubbing,
    ...(onFetchContextTurn ? { onFetchContextTurn } : {}),
    onCacheUpdated: useCallback(() => setCacheVersion(v => v + 1), []),
  })
  const compactionIsUnloadedOnly = useMemo(() => {
    const compItems = snapshot.items.filter(item => item.category === 'compaction')
    return compItems.length > 0 && compItems.every(isPureUnloadedHistoryChunk)
  }, [snapshot.items])
  const categoryLabel = (category: ContextChunkCategory): string =>
    category === 'compaction' && compactionIsUnloadedOnly
      ? t('trace.context.sub.unloaded-history')
      : t(CATEGORY_LABEL_KEY[category])

  const visibleItems = useMemo(
    () =>
      filterAndSortContextItems(snapshot.items, {
        category: categoryFilter,
        query,
        sortBy,
      }),
    [snapshot.items, categoryFilter, query, sortBy],
  )

  const selectedItem = useMemo(
    () => (selectedItemId ? snapshot.items.find(item => item.id === selectedItemId) : undefined),
    [selectedItemId, snapshot.items],
  )

  useEffect(() => {
    if (!selectedItemId) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedItemId(undefined)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedItemId])

  const maxItemTokens = useMemo(
    () => Math.max(1, ...visibleItems.map(item => item.tokens)),
    [visibleItems],
  )

  const handleJumpToCategory = (category: ContextChunkCategory) => {
    if (categoryFilter !== 'all' && categoryFilter !== category) {
      setCategoryFilter('all')
    }
    if (query.trim().length > 0) {
      const hasVisibleInCategory = filterAndSortContextItems(snapshot.items, {
        category,
        query,
        sortBy,
      }).length > 0
      if (!hasVisibleInCategory) setQuery('')
    }
    setPendingCategoryJump(category)
  }

  useEffect(() => {
    if (!pendingCategoryJump) return
    const category = pendingCategoryJump
    setPendingCategoryJump(undefined)
    setHighlightedCategory(category)
    if (highlightTimerRef.current !== undefined) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => setHighlightedCategory(undefined), 1400)
    const raf = requestAnimationFrame(() => {
      const container = itemListRef.current
      if (!container) return
      const targetRow = Array.from(container.querySelectorAll<HTMLElement>('[data-category]'))
        .find(node => node.dataset.category === category)
      const reduceMotion = typeof window !== 'undefined'
        && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      targetRow?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' })
    })
    return () => cancelAnimationFrame(raf)
  }, [pendingCategoryJump, visibleItems])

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

  const chartBars = useMemo(
    () =>
      buildContextChartBars({
        points: timeline.points,
        maxBars: narrow ? 56 : 104,
        chartScaleMax,
        clampedIndex,
      }),
    [narrow, timeline.points, chartScaleMax, clampedIndex],
  )

  const selectedBarIndex = useMemo(
    () => resolveChartBarIndexForPoint(clampedIndex, chartBars),
    [clampedIndex, chartBars],
  )

  const scrubberPct = useMemo(
    () => resolvePointBarCenterPct(clampedIndex, chartBars),
    [clampedIndex, chartBars],
  )

  const compactionMarkers = useMemo(
    () =>
      timeline.compactionPointIndices.map((pointIdx, order) => {
        const pt = timeline.points[pointIdx]
        const pct = resolvePointBarCenterPct(pointIdx, chartBars)
        return {
          key: `cmp:${pointIdx}`,
          pointIdx,
          order: order + 1,
          pct,
          turnNumber: pt?.turnNumber ?? 0,
        }
      }),
    [timeline.compactionPointIndices, timeline.points, chartBars],
  )

  const resolveHoverAtClientX = useCallback((clientX: number) => {
    const plotEl = plotRef.current ?? chartRef.current
    if (!plotEl || pointCount === 0 || chartBars.length === 0) return null
    const rect = plotEl.getBoundingClientRect()
    if (rect.width <= 0) return null
    const ratio = Math.min(0.999999, Math.max(0, (clientX - rect.left) / rect.width))
    const barIndex = Math.min(chartBars.length - 1, Math.max(0, Math.floor(ratio * chartBars.length)))
    const bar = chartBars[barIndex]!
    const pointIndex = bar.startIdx === bar.endIdx
      ? bar.startIdx
      : Math.min(bar.endIdx, Math.max(bar.startIdx, Math.round((bar.startIdx + bar.endIdx) / 2)))
    const { left, top } = computeTooltipCoords(clientX, rect)
    return {
      pointIndex,
      barIndex,
      pct: resolvePointBarCenterPct(pointIndex, chartBars),
      left,
      top,
    }
  }, [chartBars, pointCount])

  const handleTrackPointerDown = (event: DivPointerEvent) => {
    if (event.button !== 0 || pointCount === 0) return
    dragPointerIdRef.current = event.pointerId
    setIsScrubbing(true)
    chartRef.current?.setPointerCapture?.(event.pointerId)
    const info = resolveHoverAtClientX(event.clientX)
    if (info) {
      setSelectedIndex(info.pointIndex)
      setHoverTip(info)
    }
  }

  const handleTrackPointerMove = (event: DivPointerEvent) => {
    const info = resolveHoverAtClientX(event.clientX)
    if (!info) return
    setHoverTip(info)
    if (dragPointerIdRef.current === event.pointerId) {
      setSelectedIndex(info.pointIndex)
    }
  }

  const handleTrackPointerUp = (event: DivPointerEvent) => {
    if (dragPointerIdRef.current !== event.pointerId) return
    dragPointerIdRef.current = null
    setIsScrubbing(false)
    if (chartRef.current?.hasPointerCapture?.(event.pointerId)) {
      chartRef.current.releasePointerCapture(event.pointerId)
    }
  }

  const handleTrackKeyDown = (event: DivKeyboardEvent) => {
    const step = event.shiftKey ? 10 : 1
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      setSelectedIndex(i => Math.max(0, i - step))
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      setSelectedIndex(i => Math.min(maxIndex, i + step))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setSelectedIndex(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setSelectedIndex(maxIndex)
    }
  }

  const jumpToNextCompaction = () => {
    const indices = timeline.compactionPointIndices
    if (indices.length === 0) return
    const next = indices.find(idx => idx > clampedIndex) ?? indices[0]!
    setSelectedIndex(next)
  }

  if (pointCount === 0) {
    return <p className='cx-trace-empty'>{t('trace.context.empty.session')}</p>
  }

  const activePoint = snapshot.point
  const activeTurnPoints = useMemo(
    () => timeline.points.filter(pt => pt.turnId === activePoint.turnId && !pt.isSummaryOnly),
    [timeline.points, activePoint.turnId],
  )
  const hasIntraTurnSteps = activeTurnPoints.length > 1
  const utilPctText = formatPercentRatio(snapshot.utilizationRatio)
  const tone = utilTone(snapshot.utilizationRatio)
  const isAtPeak = clampedIndex === timeline.peakPointIndex
  const isAtLatest = clampedIndex === maxIndex
  const tooltipPoint: ContextTimelinePoint | undefined = hoverTip ? timeline.points[hoverTip.pointIndex] : undefined
  const firstPoint = timeline.points[0]
  const lastPoint = timeline.points[maxIndex]

  return (
    <div
      className='cx-ctx-shell'
      data-ctx-inspector='true'
      data-narrow={narrow ? 'true' : undefined}
      data-inspector-open={selectedItem ? 'true' : undefined}
      data-scrubbing={isScrubbing ? 'true' : undefined}
    >
      {/* 1. Sticky Compact Top Timeline Strip (direct scrub + hover tooltip, zero <input type="range">) */}
      <header className='cx-ctx-timeline-strip' data-ctx-sticky-timeline='true'>
        <div className='cx-ctx-strip-controls'>
          <div className='cx-ctx-strip-left'>
            <h4 className='cx-ctx-strip-title'>{t('trace.tab.context')}</h4>
            <span className='cx-ctx-turn-chip'>#{activePoint.turnNumber}</span>
            <span className='cx-ctx-strip-readout' data-ctx-active-tokens={snapshot.activeTokens}>
              {snapshot.hasTokenEstimate === false
                ? t('trace.context.summary.no-metrics')
                : `~${formatCompactNumber(snapshot.activeTokens)}${
                  snapshot.contextWindow ? ` / ${formatCompactNumber(snapshot.contextWindow)}` : ''
                }`}
            </span>
            {utilPctText && (
              <span className='cx-ctx-util-badge' data-tone={tone}>
                {utilPctText}
              </span>
            )}
            {activePoint.timeLabel && <span className='cx-ctx-strip-meta'>{activePoint.timeLabel}</span>}
            <span className='cx-ctx-strip-meta' data-ctx-total-turns={timeline.totalTurns}>
              {timeline.isFullSession && timeline.totalTurns !== undefined
                ? `${activePoint.turnNumber}/${timeline.totalTurns}`
                : `${clampedIndex + 1}/${pointCount}`}
            </span>
            {isBackfilling && (
              <span
                className='cx-ctx-backfill-indicator'
                role='status'
                aria-live='polite'
                data-ctx-backfill-status='true'
              >
                <span className='cx-ctx-backfill-dot' aria-hidden='true' />
                <span>{t('trace.context.backfill.loading')}</span>
              </span>
            )}
          </div>

          <div className='cx-ctx-strip-actions'>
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
            {compactionMarkers.length > 0 && (
              <button
                type='button'
                className='cx-ctx-jump-btn cx-ctx-jump-compaction'
                data-ctx-jump-compaction='true'
                data-active={activePoint.isCompaction ? 'true' : undefined}
                onClick={jumpToNextCompaction}
              >
                <span className='cx-ctx-compact-diamond' aria-hidden='true' />
                <span>
                  {t('trace.context.jump.compaction')} ({compactionMarkers.length})
                </span>
              </button>
            )}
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
              data-ctx-jump-latest='true'
              data-active={isAtLatest ? 'true' : undefined}
              onClick={() => setSelectedIndex(maxIndex)}
            >
              {t('trace.context.jump.latest')}
            </button>
          </div>
        </div>

        <div
          ref={chartRef}
          className='cx-ctx-chart-track'
          data-ctx-chart='true'
          data-ctx-scrubber='true'
          role='slider'
          tabIndex={0}
          aria-label={t('trace.context.scrubber.label')}
          aria-valuemin={0}
          aria-valuemax={maxIndex}
          aria-valuenow={clampedIndex}
          aria-valuetext={`${activePoint.label} · ${formatCompactNumber(snapshot.activeTokens)} tokens`}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={handleTrackPointerUp}
          onPointerCancel={handleTrackPointerUp}
          onPointerLeave={() => {
            if (!dragPointerIdRef.current) setHoverTip(null)
          }}
          onKeyDown={handleTrackKeyDown}
        >
          <span className='cx-ctx-chart-grid' aria-hidden='true'>
            <span className='cx-ctx-chart-midline' />
            <span className='cx-ctx-chart-gridline' style={{ left: '25%' }} />
            <span className='cx-ctx-chart-gridline' style={{ left: '50%' }} />
            <span className='cx-ctx-chart-gridline' style={{ left: '75%' }} />
          </span>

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

          <div ref={plotRef} className='cx-ctx-chart-plot'>
            <div className='cx-ctx-chart-bars' aria-hidden='true'>
              {chartBars.map(bar => (
                <span
                  key={bar.key}
                  className='cx-ctx-chart-col'
                  data-selected={bar.isSelected ? 'true' : undefined}
                  data-past={bar.isPast ? 'true' : undefined}
                  data-peak={bar.isPeak ? 'true' : undefined}
                  data-compaction={bar.isCompaction ? 'true' : undefined}
                  data-summary-only={bar.isSummaryOnly ? 'true' : undefined}
                  data-has-metrics={bar.hasMetrics ? undefined : 'false'}
                >
                  <span className='cx-ctx-chart-bar' style={{ height: `${bar.heightPct}%` }} />
                </span>
              ))}
            </div>

            {compactionMarkers.map(marker => (
              <button
                key={marker.key}
                type='button'
                className='cx-ctx-compaction-marker'
                data-ctx-compaction-marker='true'
                data-active={clampedIndex === marker.pointIdx ? 'true' : undefined}
                style={{ left: `${marker.pct}%` }}
                title={`#${marker.turnNumber} · ${t('trace.context.compaction.marker')}`}
                aria-label={`#${marker.turnNumber} · ${t('trace.context.compaction.marker')}`}
                onPointerDown={event => event.stopPropagation()}
                onClick={event => {
                  event.stopPropagation()
                  setSelectedIndex(marker.pointIdx)
                }}
              >
                <span className='cx-ctx-compaction-tag'>{t('trace.compaction.badge')}</span>
              </button>
            ))}

            {hoverTip && !isScrubbing && hoverTip.barIndex !== selectedBarIndex
              && hoverTip.pointIndex !== clampedIndex && (
              <span
                className='cx-ctx-hover-crosshair'
                data-ctx-hover-crosshair='true'
                style={{ left: `${hoverTip.pct}%` }}
                aria-hidden='true'
              />
            )}

            <span
              className='cx-ctx-playhead'
              data-ctx-playhead='true'
              style={{ left: `${scrubberPct}%` }}
              aria-hidden='true'
            >
              <span className='cx-ctx-playhead-knob' />
            </span>
          </div>

          {firstPoint && lastPoint && pointCount > 1 && (
            <span className='cx-ctx-edge-labels' aria-hidden='true'>
              <span>#{firstPoint.turnNumber}</span>
              <span>#{lastPoint.turnNumber}</span>
            </span>
          )}
        </div>
      </header>

      {hasIntraTurnSteps && !snapshot.isSummaryOnly && (
        <TraceContextIntraTurnTimeline
          t={t}
          turnPoints={activeTurnPoints}
          activePointIndex={clampedIndex}
          onSelectPointIndex={setSelectedIndex}
        />
      )}

      {/* Floating hover / scrub tooltip (anchored dynamically on pointer hover or drag) */}
      {hoverTip && tooltipPoint && (
        <div
          className='cx-ctx-hover-tooltip'
          data-ctx-tooltip='true'
          role='tooltip'
          style={{ left: `${hoverTip.left}px`, top: `${hoverTip.top}px` }}
        >
          <div className='cx-ctx-tooltip-head'>
            <span className='cx-ctx-turn-chip'>#{tooltipPoint.turnNumber}</span>
            <span className='cx-ctx-tooltip-title'>
              {tooltipPoint.isSummaryOnly ? tooltipPoint.label.replace(/^#\d+\s*·\s*/u, '') : tooltipPoint.label}
            </span>
            {tooltipPoint.isSummaryOnly && (
              <span className='cx-ctx-tooltip-summary-tag'>{t('trace.context.summary.badge')}</span>
            )}
            {tooltipPoint.timeLabel && <span className='cx-ctx-tooltip-time'>{tooltipPoint.timeLabel}</span>}
          </div>
          <div className='cx-ctx-tooltip-metrics'>
            {tooltipPoint.hasTokenEstimate === false
              ? <span>{t('trace.context.summary.no-metrics')}</span>
              : (
                <>
                  <strong>
                    ~{formatCompactNumber(tooltipPoint.activeTokens)}
                    {tooltipPoint.contextWindow ? ` / ${formatCompactNumber(tooltipPoint.contextWindow)}` : ''}
                  </strong>
                  {tooltipPoint.utilizationRatio !== undefined && (
                    <span>({formatPercentRatio(tooltipPoint.utilizationRatio)})</span>
                  )}
                  <span
                    className='cx-ctx-delta-badge'
                    data-delta={tooltipPoint.isCompaction ? 'compaction' : tooltipPoint.deltaTokens < 0 ? 'down' : 'up'}
                  >
                    {tooltipPoint.isCompaction
                      ? `${t('trace.context.compaction.drop')} ${formatDeltaTokens(tooltipPoint.deltaTokens)}`
                      : `${formatDeltaTokens(tooltipPoint.deltaTokens)} tok`}
                  </span>
                </>
              )}
          </div>
          {tooltipPoint.preview && <div className='cx-ctx-tooltip-preview'>{tooltipPoint.preview}</div>}
          {tooltipPoint.isCompaction && tooltipPoint.preCompactionTokens !== undefined && (
            <div className='cx-ctx-tooltip-compaction'>
              {formatCompactNumber(tooltipPoint.preCompactionTokens)} → {formatCompactNumber(tooltipPoint.activeTokens)}
              {' '}
              tok
            </div>
          )}
          <div className='cx-ctx-tooltip-foot'>
            <span>{t('trace.context.tooltip.hint')}</span>
            <span>
              {timeline.isFullSession && timeline.totalTurns !== undefined
                ? `${tooltipPoint.turnNumber} / ${timeline.totalTurns}`
                : `${tooltipPoint.index + 1} / ${pointCount}`}
            </span>
          </div>
        </div>
      )}

      {/* 2. Split Workspace: Left Context Composition + Item List, Right Detail Panel */}
      <div
        ref={splitRef}
        className='cx-ctx-split'
        data-ctx-split='true'
        style={!narrow ? ({ '--cx-trace-detail-width': `${detailWidthPx}px` } as CSSProperties) : undefined}
      >
        <div className='cx-ctx-main-pane'>
          {snapshot.isSummaryOnly
            ? (
              <TraceContextSummaryPanel
                t={t}
                snapshot={snapshot}
                fetchState={turnFetch.activeFetchState}
                canFetch={turnFetch.canFetch}
                onRequestFetch={turnFetch.requestFetch}
              />
            )
            : (
              <>
                <section className='cx-ctx-summary-strip' data-ctx-summary='true'>
                  <div className='cx-ctx-summary-row'>
                    <div className='cx-ctx-summary-metrics'>
                      <span className='cx-ctx-summary-label'>{t('trace.context.active.tokens')}</span>
                      <strong className='cx-ctx-summary-value' data-ctx-summary-tokens={snapshot.activeTokens}>
                        ~{formatCompactNumber(snapshot.activeTokens)}
                      </strong>
                      {snapshot.contextWindow && (
                        <span className='cx-ctx-summary-limit'>/ {formatCompactNumber(snapshot.contextWindow)}</span>
                      )}
                      <span className='cx-ctx-summary-count'>
                        {snapshot.items.length} {t('trace.context.loaded.items')}
                      </span>
                    </div>

                    <div className='cx-ctx-summary-badges'>
                      {activePoint.measuredStepInputTokens !== undefined && (
                        <span className='cx-ctx-info-badge' data-tone='subtle' data-ctx-measured-step='true'>
                          {t('trace.context.intraturn.measured.input')}{' '}
                          {formatCompactNumber(activePoint.measuredStepInputTokens)}
                        </span>
                      )}
                      {activePoint.measuredStepCachedTokens !== undefined && activePoint.measuredStepCachedTokens > 0
                        && (
                          <span className='cx-ctx-info-badge' data-tone='subtle'>
                            {t('trace.context.intraturn.cached')}{' '}
                            {formatCompactNumber(activePoint.measuredStepCachedTokens)}
                          </span>
                        )}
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

                  {snapshot.categoryBreakdown.length > 0 && (
                    <>
                      <div
                        className='cx-ctx-stack-bar'
                        role='group'
                        aria-label={t('trace.context.active.tokens')}
                      >
                        {snapshot.categoryBreakdown.map(seg => {
                          const segLabel = `${categoryLabel(seg.category)} · ${formatCompactNumber(seg.tokens)} tok (${
                            formatOneDecimal(seg.sharePct)
                          }%)`
                          return (
                            <button
                              key={seg.category}
                              type='button'
                              className='cx-ctx-stack-seg'
                              data-category={seg.category}
                              data-ctx-stack-cat={seg.category}
                              style={{ flexGrow: Math.max(0.5, seg.sharePct) }}
                              title={segLabel}
                              aria-label={segLabel}
                              onClick={() => handleJumpToCategory(seg.category)}
                            />
                          )
                        })}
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
                              <span>{categoryLabel(seg.category)}</span>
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

                <section className='cx-ctx-items-section' data-ctx-items='true'>
                  <div className='cx-ctx-items-toolbar' data-ctx-items-toolbar='true'>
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
                      {CONTEXT_CATEGORIES.filter(cat => snapshot.categoryBreakdown.some(b => b.category === cat)).map(
                        cat => {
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
                              <span>{categoryLabel(cat)}</span>
                            </button>
                          )
                        },
                      )}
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
                              <SortTabIcon sortId={opt.id} />
                              <span>{t(opt.labelKey)}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>

                  {visibleItems.length === 0
                    ? <p className='cx-ctx-empty'>{t('trace.context.empty')}</p>
                    : (
                      <div ref={itemListRef} className='cx-ctx-item-list' role='list'>
                        {visibleItems.map(item => {
                          const isSelected = selectedItem?.id === item.id
                          const isCurrentStep = isCurrentIntraTurnStepItem(item, activePoint, hasIntraTurnSteps)
                          const relWidthPct = Math.max(3, Math.round((item.tokens / maxItemTokens) * 100))
                          return (
                            <button
                              key={item.id}
                              type='button'
                              role='listitem'
                              className='cx-ctx-item-row'
                              data-ctx-item-id={item.id}
                              data-category={item.category}
                              data-selected={isSelected ? 'true' : undefined}
                              data-current-step={isCurrentStep ? 'true' : undefined}
                              data-highlighted={highlightedCategory === item.category ? 'true' : undefined}
                              aria-pressed={isSelected}
                              onClick={() => setSelectedItemId(curr => (curr === item.id ? undefined : item.id))}
                            >
                              <div className='cx-ctx-item-top'>
                                <span className='cx-ctx-dot' data-category={item.category} aria-hidden='true' />
                                <span className='cx-ctx-cat-badge' data-category={item.category}>
                                  {isPureUnloadedHistoryChunk(item)
                                    ? t('trace.context.sub.unloaded-history')
                                    : t(CATEGORY_LABEL_KEY[item.category])}
                                </span>
                                <span className='cx-ctx-item-source'>{item.sourceLabel}</span>
                                {isCurrentStep && (
                                  <span className='cx-ctx-current-step-badge' data-ctx-current-step-badge='true'>
                                    {t('trace.context.intraturn.current.badge')}
                                  </span>
                                )}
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
                          )
                        })}
                      </div>
                    )}
                </section>
              </>
            )}
        </div>

        {selectedItem && !narrow && (
          <TraceSplitResizer
            ariaLabel={t('trace.detail.resize')}
            splitterProps={splitterProps}
            dataAttr='ctx'
          />
        )}

        {selectedItem && (
          <TraceContextDetail
            t={t}
            item={selectedItem}
            snapshot={snapshot}
            onClose={() => setSelectedItemId(undefined)}
            onInspectStepInTimeline={onInspectStepInTimeline}
            onLocateStepInChat={onLocateStepInChat}
            onCopyText={onCopyText}
          />
        )}
      </div>
    </div>
  )
}
