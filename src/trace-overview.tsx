import { type DOMAttributes, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { formatCompactNumber, formatDurationMs } from './trace-analytics.js'
import { TraceOverviewContextMenu } from './trace-overview-context-menu.js'
import {
  buildOverviewMinimap,
  buildOverviewTurnSummaries,
  clipIntervalToActiveSegments,
  computeOverviewAxisTicks,
  computeQuickRange,
  computeTurnBoundaryHairlines,
  describeActiveRange,
  type OverviewHoverInfo,
  type OverviewQuickWindow,
  type OverviewTurnSummary,
  panWaterfallRange,
  rangesNearlyEqual,
  resizeWaterfallRange,
  resolveOverviewHover,
  zoomWaterfallRangeAt,
} from './trace-overview-model.js'
import {
  buildRangeExportJson,
  findGapAtPct,
  findSlowestTurn,
  formatActiveRangeSummary,
  formatWallClockMs,
  frameTurnRange,
  type ProjectedIdleGap,
  type TraceTimelineScale,
} from './trace-waterfall-gaps.js'
import {
  TraceGapTogglePill,
  TraceGapTooltip,
  TraceOverviewGapRail,
  TraceOverviewGapsLayer,
} from './trace-waterfall-gaps-ui.js'
import {
  FULL_WATERFALL_RANGE,
  isWaterfallRangeBrushed,
  normalizeWaterfallRange,
  type TraceWaterfallData,
  type WaterfallEntry,
  type WaterfallRange,
} from './trace-waterfall-model.js'
import './trace-overview.css'
import './trace-waterfall-gaps.css'

type DivPointerEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onPointerDown']>>[0]
type DivKeyboardEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onKeyDown']>>[0]
type DivMouseEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onContextMenu']>>[0]

type DragState =
  | {
    readonly mode: 'brush'
    readonly pointerId: number
    readonly anchorPct: number
    readonly startClientX: number
    moved: boolean
  }
  | {
    readonly mode: 'pan'
    readonly pointerId: number
    readonly startPct: number
    readonly originRange: WaterfallRange
    moved: boolean
  }
  | {
    readonly mode: 'resize-left' | 'resize-right'
    readonly pointerId: number
    readonly originRange: WaterfallRange
    moved: boolean
  }

type TooltipState = {
  readonly info: OverviewHoverInfo
  readonly left: number
  readonly top: number
}

type GapTooltipState = {
  readonly gap: ProjectedIdleGap
  readonly left: number
  readonly top: number
  readonly clusterCount?: number
}

type ContextMenuState = {
  readonly x: number
  readonly y: number
  readonly anchorPct: number
  readonly targetGap?: ProjectedIdleGap
  readonly targetTurn?: OverviewTurnSummary
  readonly anchorTimeLabel?: string
}

export type TraceOverviewProps = {
  readonly t: Copy
  readonly waterfall: TraceWaterfallData
  readonly range: WaterfallRange
  readonly errorCount: number
  readonly narrow: boolean
  readonly scale?: TraceTimelineScale
  readonly filteredEntries?: readonly WaterfallEntry[]
  readonly sessionId?: string
  readonly onRangeChange: (next: WaterfallRange) => void
  readonly onJumpToTurn: (turn: OverviewTurnSummary) => void
  readonly onToggleGap?: (gapId: string) => void
  readonly onToggleGaps?: (gapIds: readonly string[]) => void
  readonly onToggleAllGaps?: () => void
  readonly onCopyActiveRange?: (summaryText: string) => void
  readonly onExportActiveRangeJson?: (jsonText: string) => void
}

const TOOLTIP_WIDTH_PX = 256
const GAP_TOOLTIP_WIDTH_PX = 264
const TOOLTIP_MARGIN_PX = 12
const CLICK_THRESHOLD_PX = 4

export function TraceOverview({
  t,
  waterfall,
  range,
  errorCount,
  narrow,
  scale,
  filteredEntries,
  sessionId,
  onRangeChange,
  onJumpToTurn,
  onToggleGap,
  onToggleGaps,
  onToggleAllGaps,
  onCopyActiveRange,
  onExportActiveRangeJson,
}: TraceOverviewProps) {
  const canvasRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragState | null>(null)
  const rangeRef = useRef(range)
  rangeRef.current = range

  const [canvasSize, setCanvasSize] = useState<{ readonly width: number; readonly height: number }>({
    width: 720,
    height: 52,
  })
  const canvasWidth = canvasSize.width
  const canvasHeight = canvasSize.height
  const [hoverTip, setHoverTip] = useState<TooltipState | null>(null)
  const [gapHoverTip, setGapHoverTip] = useState<GapTooltipState | null>(null)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [dragMode, setDragMode] = useState<DragState['mode'] | null>(null)

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const measure = () => {
      const nextWidth = Math.round(el.clientWidth || el.getBoundingClientRect().width || 720)
      const nextHeight = Math.round(el.clientHeight || el.getBoundingClientRect().height || 52)
      if (nextWidth > 0 && nextHeight > 0) {
        setCanvasSize(current =>
          Math.abs(current.width - nextWidth) >= 4 || Math.abs(current.height - nextHeight) >= 2
            ? { width: nextWidth, height: nextHeight }
            : current
        )
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const isBrushed = isWaterfallRangeBrushed(range)

  const turns = useMemo(
    () => buildOverviewTurnSummaries(waterfall.entries, waterfall.hasRealTiming),
    [waterfall.entries, waterfall.hasRealTiming],
  )

  const minimap = useMemo(
    () =>
      buildOverviewMinimap(waterfall.entries, {
        canvasWidthPx: canvasWidth,
        canvasHeightPx: canvasHeight,
        hasRealTiming: waterfall.hasRealTiming,
        collapsedGaps: scale?.collapsedGaps,
        segments: scale?.segments,
      }),
    [waterfall.entries, waterfall.hasRealTiming, canvasWidth, canvasHeight, scale?.collapsedGaps, scale?.segments],
  )

  const minimapSvg = useMemo(() => {
    const { plotWidthPx, plotHeightPx, activeSegments, bars } = minimap
    return (
      <svg
        className='cx-wf-overview-minimap-svg'
        data-wf-minimap-svg='true'
        viewBox={`0 0 ${plotWidthPx} ${plotHeightPx}`}
        preserveAspectRatio='none'
        shapeRendering='crispEdges'
        aria-hidden='true'
      >
        {activeSegments.map((seg, segIdx) => (
          <rect
            key={`seg:${segIdx}`}
            className='cx-wf-overview-seg-track'
            x={Number(((seg.startPct / 100) * plotWidthPx).toFixed(2))}
            y={0}
            width={Number((Math.max(0, seg.endPct - seg.startPct) / 100 * plotWidthPx).toFixed(2))}
            height={plotHeightPx}
          />
        ))}
        {bars.map(bar => (
          <rect
            key={bar.id}
            className='cx-wf-overview-minibar'
            data-wf-overview-bar='true'
            data-wf-row-index={bar.rowIndex}
            data-wf-turn={bar.turnNumber}
            data-tone={bar.tone}
            x={Number(((bar.leftPct / 100) * plotWidthPx).toFixed(2))}
            y={bar.y}
            width={Number(((bar.widthPct / 100) * plotWidthPx).toFixed(2))}
            height={bar.height}
          />
        ))}
      </svg>
    )
  }, [minimap])

  const axisTicks = useMemo(
    () => computeOverviewAxisTicks(turns, canvasWidth, waterfall.hasRealTiming, waterfall.totalSpanMs),
    [turns, canvasWidth, waterfall.hasRealTiming, waterfall.totalSpanMs],
  )

  const hairlines = useMemo(
    () => computeTurnBoundaryHairlines(turns, canvasWidth, scale?.collapsedGaps),
    [turns, canvasWidth, scale?.collapsedGaps],
  )

  const recentRange = useMemo(
    () => computeQuickRange('recent-10', turns, waterfall.entries),
    [turns, waterfall.entries],
  )

  const errorsRange = useMemo(
    () => computeQuickRange('errors', turns, waterfall.entries),
    [turns, waterfall.entries],
  )

  const activeRangeLabel = useMemo(
    () => describeActiveRange(range, turns),
    [range, turns],
  )

  const showRecentPill = turns.length > 10
  const showErrorsPill = errorCount > 0
  const isRecentActive = showRecentPill && isBrushed && rangesNearlyEqual(range, recentRange)
  const isErrorsActive = showErrorsPill && isBrushed && rangesNearlyEqual(range, errorsRange)

  // Smooth mouse-wheel zoom centered on cursor position.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      if (turns.length === 0) return
      const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
      if (delta === 0) return
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0) return
      const anchorPct = Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100))
      const zoomFactor = delta > 0 ? 1.22 : 0.8
      const current = rangeRef.current
      const next = zoomWaterfallRangeAt(current, anchorPct, zoomFactor)
      if (rangesNearlyEqual(current, next, 0.05)) return
      event.preventDefault()
      onRangeChange(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [turns.length, onRangeChange])

  const pointerToPct = (clientX: number): number => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    return Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100))
  }

  const updateHoverFromClientX = (clientX: number) => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || turns.length === 0) {
      setHoverTip(null)
      return
    }
    const pct = Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100))
    const seamTolerancePct = (5 / Math.max(120, rect.width)) * 100
    if (scale && findGapAtPct(scale.collapsedGaps, pct, seamTolerancePct)) {
      setHoverTip(null)
      return
    }
    const info = resolveOverviewHover(pct, turns, [], waterfall.hasRealTiming, waterfall.totalSpanMs)
    if (!info) {
      setHoverTip(null)
      return
    }
    const scaledTimeOffsetMs = scale?.hasRealTiming && scale.minStartMs !== undefined
      ? Math.max(0, Math.round(scale.pctToMs(pct) - scale.minStartMs))
      : info.timeOffsetMs
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800
    const idealLeft = clientX - TOOLTIP_WIDTH_PX / 2
    const left = Math.min(
      Math.max(TOOLTIP_MARGIN_PX, idealLeft),
      Math.max(TOOLTIP_MARGIN_PX, vw - TOOLTIP_WIDTH_PX - TOOLTIP_MARGIN_PX),
    )
    const belowTop = rect.bottom + 8
    const top = belowTop + 108 <= vh ? belowTop : Math.max(TOOLTIP_MARGIN_PX, rect.top - 104)
    setHoverTip({
      info: {
        ...info,
        ...(scaledTimeOffsetMs !== undefined ? { timeOffsetMs: scaledTimeOffsetMs } : {}),
      },
      left: Math.round(left),
      top: Math.round(top),
    })
  }

  const showGapTooltip = (gap: ProjectedIdleGap, targetEl: HTMLElement, clusterCount?: number) => {
    const rect = targetEl.getBoundingClientRect()
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800
    const centerX = rect.left + rect.width / 2
    const left = Math.min(
      Math.max(TOOLTIP_MARGIN_PX, centerX - GAP_TOOLTIP_WIDTH_PX / 2),
      Math.max(TOOLTIP_MARGIN_PX, vw - GAP_TOOLTIP_WIDTH_PX - TOOLTIP_MARGIN_PX),
    )
    const belowTop = rect.bottom + 8
    const top = belowTop + 104 <= vh ? belowTop : Math.max(TOOLTIP_MARGIN_PX, rect.top - 102)
    setHoverTip(null)
    setGapHoverTip({
      gap,
      left: Math.round(left),
      top: Math.round(top),
      ...(clusterCount !== undefined ? { clusterCount } : {}),
    })
  }

  const handleOverviewContextMenu = (event: DivMouseEvent) => {
    event.preventDefault()
    const anchorPct = pointerToPct(event.clientX)
    const seamTolerancePct = (6 / Math.max(120, canvasWidth)) * 100
    const targetGap = scale ? findGapAtPct(scale.gaps, anchorPct, seamTolerancePct) : undefined
    const hover = resolveOverviewHover(anchorPct, turns, [], waterfall.hasRealTiming, waterfall.totalSpanMs)
    const anchorTimeLabel = scale?.hasRealTiming && scale.minStartMs !== undefined
      ? formatWallClockMs(scale.pctToMs(anchorPct))
      : hover
      ? `#${hover.turn.turnNumber}`
      : `${Math.round(anchorPct)}%`
    setHoverTip(null)
    setGapHoverTip(null)
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      anchorPct,
      ...(targetGap ? { targetGap } : {}),
      ...(hover ? { targetTurn: hover.turn } : {}),
      anchorTimeLabel,
    })
  }

  const startDrag = (event: DivPointerEvent, state: DragState) => {
    dragRef.current = state
    setIsDragging(true)
    setDragMode(state.mode)
    setHoverTip(null)
    setGapHoverTip(null)
    setContextMenu(null)
    canvasRef.current?.setPointerCapture?.(event.pointerId)
  }

  const handleOverviewPointerDown = (event: DivPointerEvent) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement | null
    const handleEdge = target?.closest<HTMLElement>('[data-wf-handle]')?.dataset.wfHandle
    if (handleEdge === 'left' || handleEdge === 'right') {
      event.stopPropagation()
      startDrag(event, {
        mode: handleEdge === 'left' ? 'resize-left' : 'resize-right',
        pointerId: event.pointerId,
        originRange: range,
        moved: false,
      })
      return
    }

    const isPanTarget = Boolean(target?.closest('[data-wf-pan="true"]'))
    const anchorPct = pointerToPct(event.clientX)
    if (isPanTarget && isBrushed) {
      event.stopPropagation()
      startDrag(event, {
        mode: 'pan',
        pointerId: event.pointerId,
        startPct: anchorPct,
        originRange: range,
        moved: false,
      })
      return
    }

    startDrag(event, {
      mode: 'brush',
      pointerId: event.pointerId,
      anchorPct,
      startClientX: event.clientX,
      moved: false,
    })
  }

  const handleOverviewPointerMove = (event: DivPointerEvent) => {
    const state = dragRef.current
    if (!state) {
      updateHoverFromClientX(event.clientX)
      return
    }
    if (state.pointerId !== event.pointerId) return

    const currentPct = pointerToPct(event.clientX)
    if (state.mode === 'brush') {
      if (
        Math.abs(event.clientX - state.startClientX) >= CLICK_THRESHOLD_PX
        || Math.abs(currentPct - state.anchorPct) >= 1
      ) {
        state.moved = true
        onRangeChange(normalizeWaterfallRange(state.anchorPct, currentPct))
      }
      return
    }

    if (state.mode === 'pan') {
      const deltaPct = currentPct - state.startPct
      if (Math.abs(deltaPct) >= 0.3) state.moved = true
      onRangeChange(panWaterfallRange(state.originRange, deltaPct))
      return
    }

    state.moved = true
    onRangeChange(
      resizeWaterfallRange(
        state.originRange,
        state.mode === 'resize-left' ? 'left' : 'right',
        currentPct,
      ),
    )
  }

  const handleOverviewPointerUp = (event: DivPointerEvent) => {
    const state = dragRef.current
    if (!state || state.pointerId !== event.pointerId) return
    dragRef.current = null
    setIsDragging(false)
    setDragMode(null)
    if (canvasRef.current?.hasPointerCapture?.(event.pointerId)) {
      canvasRef.current.releasePointerCapture(event.pointerId)
    }

    if (!state.moved && (state.mode === 'brush' || state.mode === 'pan')) {
      const clickPct = pointerToPct(event.clientX)
      const hit = resolveOverviewHover(clickPct, turns, [], waterfall.hasRealTiming, waterfall.totalSpanMs)
      if (hit) onJumpToTurn(hit.turn)
    }
  }

  const handleQuickWindow = (kind: OverviewQuickWindow) => {
    if (kind === 'all') {
      onRangeChange(FULL_WATERFALL_RANGE)
      return
    }
    if (kind === 'recent-10') {
      onRangeChange(isRecentActive ? FULL_WATERFALL_RANGE : recentRange)
      return
    }
    onRangeChange(isErrorsActive ? FULL_WATERFALL_RANGE : errorsRange)
  }

  const handleHandleKeyDown = (edge: 'left' | 'right', event: DivKeyboardEvent) => {
    const step = event.shiftKey ? 5 : 2
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      const target = (edge === 'left' ? range.startPct : range.endPct) - step
      onRangeChange(resizeWaterfallRange(range, edge, target))
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      const target = (edge === 'left' ? range.startPct : range.endPct) + step
      onRangeChange(resizeWaterfallRange(range, edge, target))
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onRangeChange(FULL_WATERFALL_RANGE)
    }
  }

  const hoveredTurn = hoverTip && !isDragging ? hoverTip.info.turn : undefined
  const hoveredTurnBands = useMemo(
    () =>
      hoveredTurn
        ? clipIntervalToActiveSegments(hoveredTurn.startPct, hoveredTurn.endPct, minimap.activeSegments)
        : [],
    [hoveredTurn, minimap.activeSegments],
  )
  const detectedGaps = scale?.gaps ?? []
  const collapsedGaps = scale?.collapsedGaps ?? []
  const hasGaps = detectedGaps.length > 0
  const hasCollapsedGaps = collapsedGaps.length > 0
  const activeEntries = filteredEntries ?? waterfall.entries
  const effectiveScale: TraceTimelineScale = scale ?? {
    hasRealTiming: waterfall.hasRealTiming,
    ...(waterfall.minStartMs !== undefined ? { minStartMs: waterfall.minStartMs } : {}),
    ...(waterfall.maxEndMs !== undefined ? { maxEndMs: waterfall.maxEndMs } : {}),
    ...(waterfall.totalSpanMs !== undefined ? { totalSpanMs: waterfall.totalSpanMs } : {}),
    gaps: [],
    collapsedGaps: [],
    totalCollapsedMs: 0,
    segments: [],
    msToPct: () => 0,
    pctToMs: () => 0,
  }

  return (
    <div
      className='cx-wf-overview-strip'
      data-wf-overview='true'
      data-brushed={isBrushed ? 'true' : undefined}
      data-dragging={isDragging ? (dragMode ?? 'true') : undefined}
      data-has-collapsed-gaps={hasCollapsedGaps ? 'true' : undefined}
      data-narrow={narrow ? 'true' : undefined}
      aria-label={t('trace.waterfall.overview.label')}
    >
      <div className='cx-wf-overview-controls'>
        <div className='cx-wf-overview-windows' role='group' aria-label={t('trace.waterfall.overview.label')}>
          <button
            type='button'
            className='cx-wf-overview-pill'
            data-quick-window='all'
            data-active={!isBrushed ? 'true' : undefined}
            aria-pressed={!isBrushed}
            onClick={() => handleQuickWindow('all')}
          >
            {t('trace.overview.window.all')}
          </button>
          {showRecentPill && (
            <button
              type='button'
              className='cx-wf-overview-pill'
              data-quick-window='recent-10'
              data-active={isRecentActive ? 'true' : undefined}
              aria-pressed={isRecentActive}
              onClick={() => handleQuickWindow('recent-10')}
            >
              {t('trace.overview.window.recent')}
            </button>
          )}
          {showErrorsPill && (
            <button
              type='button'
              className='cx-wf-overview-pill cx-wf-overview-pill-error'
              data-quick-window='errors'
              data-active={isErrorsActive ? 'true' : undefined}
              aria-pressed={isErrorsActive}
              onClick={() => handleQuickWindow('errors')}
            >
              <span className='cx-wf-overview-dot' data-tone='error' aria-hidden='true' />
              <span>{t('trace.overview.window.errors')}</span>
              <span className='cx-wf-overview-pill-count'>{errorCount}</span>
            </button>
          )}
          {hasGaps && onToggleAllGaps && (
            <TraceGapTogglePill
              t={t}
              collapsedGaps={collapsedGaps}
              totalCollapsedMs={scale?.totalCollapsedMs ?? 0}
              onToggleAllGaps={onToggleAllGaps}
            />
          )}
          {isBrushed && (
            <button
              type='button'
              className='cx-wf-overview-range-badge'
              data-wf-reset-range='true'
              onClick={() => onRangeChange(FULL_WATERFALL_RANGE)}
            >
              <span>
                {activeRangeLabel} · {t('trace.overview.reset.short')}
              </span>
              <span aria-hidden='true'>×</span>
            </button>
          )}
        </div>

        <div className='cx-wf-overview-meta' aria-hidden='true'>
          <span className='cx-wf-overview-legend'>
            <span className='cx-wf-overview-legend-item'>
              <span className='cx-wf-overview-dot' data-tone='message' />
              <span className='cx-wf-overview-legend-text'>{t('trace.waterfall.type.message')}</span>
            </span>
            <span className='cx-wf-overview-legend-item'>
              <span className='cx-wf-overview-dot' data-tone='reasoning' />
              <span className='cx-wf-overview-legend-text'>{t('trace.waterfall.type.reasoning')}</span>
            </span>
            <span className='cx-wf-overview-legend-item'>
              <span className='cx-wf-overview-dot' data-tone='tool' />
              <span className='cx-wf-overview-legend-text'>{t('trace.waterfall.type.tool')}</span>
            </span>
            {errorCount > 0 && (
              <span className='cx-wf-overview-legend-item'>
                <span className='cx-wf-overview-dot' data-tone='error' />
                <span className='cx-wf-overview-legend-text'>{t('trace.waterfall.type.error')}</span>
              </span>
            )}
          </span>
          {turns.length > 0 && (
            <span className='cx-wf-overview-turn-count'>
              {turns.length} {t('trace.overview.turns.unit')}
            </span>
          )}
        </div>
      </div>

      <div className='cx-wf-overview-ruler' aria-hidden='true'>
        {axisTicks.map(tick => (
          <span
            key={tick.id}
            className='cx-wf-overview-tick'
            data-wf-overview-tick='true'
            data-edge={tick.edge}
            style={{ left: `${tick.pct}%` }}
          >
            {tick.label}
          </span>
        ))}
      </div>

      {hasGaps && (
        <TraceOverviewGapRail
          t={t}
          gaps={detectedGaps}
          canvasWidth={canvasWidth}
          onToggleGap={onToggleGap}
          onToggleGaps={onToggleGaps}
          onHoverGap={showGapTooltip}
          onLeaveGap={() => setGapHoverTip(null)}
        />
      )}

      <div
        ref={canvasRef}
        className='cx-wf-overview-canvas'
        data-wf-overview-canvas='true'
        onPointerDown={handleOverviewPointerDown}
        onPointerMove={handleOverviewPointerMove}
        onPointerUp={handleOverviewPointerUp}
        onPointerCancel={handleOverviewPointerUp}
        onPointerLeave={() => {
          if (!dragRef.current) {
            setHoverTip(null)
            setGapHoverTip(null)
          }
        }}
        onContextMenu={handleOverviewContextMenu}
        onDoubleClick={() => onRangeChange(FULL_WATERFALL_RANGE)}
      >
        <span className='cx-wf-overview-grid' aria-hidden='true'>
          <span className='cx-wf-overview-midline' />
          <span className='cx-wf-gridline' style={{ left: '25%' }} />
          <span className='cx-wf-gridline' style={{ left: '50%' }} />
          <span className='cx-wf-gridline' style={{ left: '75%' }} />
        </span>

        <span className='cx-wf-overview-hairlines' aria-hidden='true'>
          {hairlines.map(line => (
            <span
              key={`hl:${line.turnNumber}`}
              className='cx-wf-overview-hairline'
              style={{ left: `${line.pct}%` }}
            />
          ))}
        </span>

        <div
          className='cx-wf-overview-waterfall'
          data-wf-waterfall='true'
          data-wf-minimap='true'
          data-row-count={minimap.rowCount}
          aria-hidden='true'
        >
          {hoveredTurnBands.map((band, idx) => (
            <span
              key={`hover:${idx}`}
              className='cx-wf-overview-turn-highlight'
              style={{
                left: `${band.startPct}%`,
                width: `${Math.max(0, band.endPct - band.startPct)}%`,
              }}
            />
          ))}
          {minimap.errorBeacons.length > 0 && (
            <div className='cx-wf-overview-error-beacons'>
              {minimap.errorBeacons.map(beacon => (
                <span
                  key={beacon.id}
                  className='cx-wf-overview-error-beacon'
                  data-wf-error-beacon='true'
                  style={{ left: `${beacon.leftPct}%`, width: `${beacon.widthPct}%` }}
                />
              ))}
            </div>
          )}
          {minimapSvg}
        </div>

        {hasGaps && (
          <TraceOverviewGapsLayer
            t={t}
            gaps={detectedGaps}
            onToggleGap={onToggleGap}
            onHoverGap={showGapTooltip}
            onLeaveGap={() => setGapHoverTip(null)}
          />
        )}

        {isBrushed && (
          <>
            <span className='cx-wf-overview-mask' style={{ left: 0, width: `${range.startPct}%` }} />
            <span
              className='cx-wf-overview-mask'
              style={{ left: `${range.endPct}%`, width: `${Math.max(0, 100 - range.endPct)}%` }}
            />
            <div
              className='cx-wf-overview-selection'
              data-wf-selection='true'
              style={{
                left: `${range.startPct}%`,
                width: `${Math.max(1.5, range.endPct - range.startPct)}%`,
              }}
            >
              <div
                className='cx-wf-overview-pan-zone'
                data-wf-pan='true'
                title={t('trace.overview.selection.pan')}
              />
              <div
                className='cx-wf-overview-handle cx-wf-overview-handle-left'
                data-wf-handle='left'
                role='slider'
                tabIndex={0}
                aria-label={t('trace.overview.handle.start')}
                aria-valuemin={0}
                aria-valuemax={Math.round(range.endPct)}
                aria-valuenow={Math.round(range.startPct)}
                onKeyDown={event => handleHandleKeyDown('left', event)}
              >
                <span className='cx-wf-overview-handle-grip' aria-hidden='true' />
              </div>
              <div
                className='cx-wf-overview-handle cx-wf-overview-handle-right'
                data-wf-handle='right'
                role='slider'
                tabIndex={0}
                aria-label={t('trace.overview.handle.end')}
                aria-valuemin={Math.round(range.startPct)}
                aria-valuemax={100}
                aria-valuenow={Math.round(range.endPct)}
                onKeyDown={event => handleHandleKeyDown('right', event)}
              >
                <span className='cx-wf-overview-handle-grip' aria-hidden='true' />
              </div>
            </div>
          </>
        )}

        {hoverTip && !isDragging && (
          <span
            className='cx-wf-overview-crosshair'
            data-wf-crosshair='true'
            style={{ left: `${hoverTip.info.pct}%` }}
            aria-hidden='true'
          />
        )}
      </div>

      {hoverTip && !isDragging && (
        <div
          className='cx-wf-overview-tooltip'
          data-wf-overview-tooltip='true'
          role='tooltip'
          style={{ left: `${hoverTip.left}px`, top: `${hoverTip.top}px` }}
        >
          <div className='cx-wf-overview-tooltip-head'>
            <span className='cx-wf-overview-tooltip-turn'>#{hoverTip.info.turn.turnNumber}</span>
            {hoverTip.info.turn.errorCount > 0 && (
              <span className='cx-wf-overview-tooltip-err'>
                {hoverTip.info.turn.errorCount} {t('trace.overview.errors.unit')}
              </span>
            )}
            <span className='cx-wf-overview-tooltip-time'>
              {hoverTip.info.turn.durationMs !== undefined
                ? (formatDurationMs(hoverTip.info.turn.durationMs) ?? '0ms')
                : hoverTip.info.timeOffsetMs !== undefined
                ? `+${formatDurationMs(hoverTip.info.timeOffsetMs) ?? '0ms'}`
                : `${Math.round(hoverTip.info.pct)}%`}
            </span>
          </div>
          <div className='cx-wf-overview-tooltip-metrics'>
            <span>
              {hoverTip.info.turn.stepCount} {t('trace.overview.steps.unit')}
            </span>
            <span aria-hidden='true'>·</span>
            <span>
              {hoverTip.info.turn.toolCount} {t('trace.overview.tools.unit')}
            </span>
            <span aria-hidden='true'>·</span>
            <span>~{formatCompactNumber(hoverTip.info.turn.totalTokens)} tok</span>
          </div>
          {hoverTip.info.turn.preview && <p className='cx-wf-overview-tooltip-preview'>{hoverTip.info.turn.preview}</p>}
          <div className='cx-wf-overview-tooltip-hint'>{t('trace.overview.hint.menu')}</div>
        </div>
      )}

      {gapHoverTip && !isDragging && !contextMenu && (
        <TraceGapTooltip
          t={t}
          gap={gapHoverTip.gap}
          left={gapHoverTip.left}
          top={gapHoverTip.top}
          clusterCount={gapHoverTip.clusterCount}
        />
      )}

      <TraceOverviewContextMenu
        open={contextMenu !== null}
        anchor={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : undefined}
        t={t}
        isBrushed={isBrushed}
        hasGaps={hasGaps}
        hasCollapsedGaps={hasCollapsedGaps}
        targetGap={contextMenu?.targetGap}
        targetTurn={contextMenu?.targetTurn}
        hasTurns={turns.length > 0}
        rangeLabel={isBrushed ? activeRangeLabel : t('trace.overview.window.all')}
        anchorTimeLabel={contextMenu?.anchorTimeLabel}
        returnFocusEl={canvasRef.current}
        onClose={() => setContextMenu(null)}
        onResetZoom={() => onRangeChange(FULL_WATERFALL_RANGE)}
        onToggleAllGaps={() => onToggleAllGaps?.()}
        onToggleTargetGap={onToggleGap}
        onZoomInHere={() => {
          if (!contextMenu) return
          onRangeChange(zoomWaterfallRangeAt(range, contextMenu.anchorPct, 0.5))
        }}
        onZoomOut={() => {
          if (!contextMenu) return
          onRangeChange(zoomWaterfallRangeAt(range, contextMenu.anchorPct, 2))
        }}
        onLocateTurnHere={() => {
          if (contextMenu?.targetTurn) onJumpToTurn(contextMenu.targetTurn)
        }}
        onFocusSlowestTurn={() => {
          const slowest = findSlowestTurn(turns)
          if (slowest) onRangeChange(frameTurnRange(slowest, collapsedGaps))
        }}
        onFocusLatestTurn={() => {
          const latest = turns[turns.length - 1]
          if (latest) onRangeChange(frameTurnRange(latest, collapsedGaps))
        }}
        onCopyActiveRange={() => {
          const summary = formatActiveRangeSummary({
            range,
            turns,
            filteredEntries: activeEntries,
            scale: effectiveScale,
            itemsWord: t('trace.waterfall.summary.items'),
          })
          onCopyActiveRange?.(summary)
        }}
        onExportActiveRangeJson={() => {
          const json = buildRangeExportJson({
            sessionId,
            range,
            turns,
            filteredEntries: activeEntries,
            scale: effectiveScale,
          })
          onExportActiveRangeJson?.(json)
        }}
      />
    </div>
  )
}
