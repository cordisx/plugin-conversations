import type { Copy } from './locales.js'
import { formatDurationMs } from './trace-analytics.js'
import { computeGapArrowClusters, type ProjectedIdleGap } from './trace-waterfall-gaps.js'

function GapPillIcon() {
  return (
    <svg width='12' height='12' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M5.5 3.5V12.5M10.5 3.5V12.5M2.25 8H5.5M10.5 8H13.75'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
      />
    </svg>
  )
}

/** Outward expand arrows (`↔`) icon rendered above zero-width collapsed idle seams. */
function GapExpandArrowsIcon() {
  return (
    <svg className='cx-wf-gap-arrow-svg' width='12' height='10' viewBox='0 0 16 12' fill='none' aria-hidden='true'>
      <path
        d='M5.5 2.5L2 6L5.5 9.5M10.5 2.5L14 6L10.5 9.5M2.5 6H13.5'
        stroke='currentColor'
        strokeWidth='1.55'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Inward collapse arrows (`→|←`) icon rendered above expanded idle intervals. */
function GapCollapseArrowsIcon() {
  return (
    <svg className='cx-wf-gap-arrow-svg' width='12' height='10' viewBox='0 0 16 12' fill='none' aria-hidden='true'>
      <path
        d='M8 1.5V10.5M2 6H5.75M3.75 3.5L6.25 6L3.75 8.5M14 6H10.25M12.25 3.5L9.75 6L12.25 8.5'
        stroke='currentColor'
        strokeWidth='1.45'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function TraceGapTogglePill({
  t,
  collapsedGaps,
  totalCollapsedMs,
  onToggleAllGaps,
}: {
  readonly t: Copy
  readonly collapsedGaps: readonly ProjectedIdleGap[]
  readonly totalCollapsedMs: number
  readonly onToggleAllGaps: () => void
}) {
  const hasCollapsedGaps = collapsedGaps.length > 0
  const singleCollapsedGap = collapsedGaps.length === 1 ? collapsedGaps[0] : undefined
  return (
    <button
      type='button'
      className='cx-wf-gap-toggle-pill'
      data-wf-gap-toggle='true'
      data-expanded={!hasCollapsedGaps ? 'true' : undefined}
      title={hasCollapsedGaps
        ? (singleCollapsedGap
          ? `${
            t('trace.gap.collapsed.title')
          } ${singleCollapsedGap.rangeLabel} (${singleCollapsedGap.durationLabel}) · ${t('trace.gap.click.expand')}`
          : t('trace.menu.expand.all.gaps'))
        : t('trace.menu.collapse.all.gaps')}
      onClick={onToggleAllGaps}
    >
      <span className='cx-wf-gap-toggle-icon' aria-hidden='true'>
        <GapPillIcon />
      </span>
      {hasCollapsedGaps
        ? (
          <>
            <span>
              {collapsedGaps.length} {t('trace.gap.badge.summary')}
            </span>
            <span className='cx-wf-gap-toggle-range'>
              {singleCollapsedGap
                ? `${singleCollapsedGap.compactRangeLabel} (${singleCollapsedGap.durationLabel})`
                : `(${formatDurationMs(totalCollapsedMs) ?? '0ms'})`}
            </span>
          </>
        )
        : (
          <span>
            {t('trace.gap.badge.expanded')} · {t('trace.gap.collapse.short')}
          </span>
        )}
    </button>
  )
}

/**
 * Dedicated seam rail sitting between the overview ruler ticks and the canvas
 * so expand/collapse arrows sit cleanly outside `overflow: hidden` without overlapping minimap bars.
 */
export function TraceOverviewGapRail({
  t,
  gaps,
  canvasWidth,
  onToggleGap,
  onToggleGaps,
  onHoverGap,
  onLeaveGap,
}: {
  readonly t: Copy
  readonly gaps: readonly ProjectedIdleGap[]
  readonly canvasWidth: number
  readonly onToggleGap?: (gapId: string) => void
  readonly onToggleGaps?: (gapIds: readonly string[]) => void
  readonly onHoverGap: (gap: ProjectedIdleGap, targetEl: HTMLElement, clusterCount?: number) => void
  readonly onLeaveGap: () => void
}) {
  const collapsed = gaps.filter(g => g.collapsed)
  const expanded = gaps.filter(g => !g.collapsed && g.displayWidthPct >= 3)
  const clusters = computeGapArrowClusters(collapsed, canvasWidth)

  return (
    <div className='cx-wf-overview-gap-rail' data-wf-gap-rail='true'>
      {clusters.map(cluster => {
        const { primaryGap } = cluster
        const ariaLabel = cluster.isMulti
          ? `${cluster.gaps.length} ${t('trace.gap.cluster.title')} · ${t('trace.gap.click.expand')}`
          : `${t('trace.gap.collapsed.title')} ${primaryGap.rangeLabel} (${primaryGap.durationLabel}) · ${
            t('trace.gap.click.expand')
          }`
        return (
          <button
            key={cluster.id}
            type='button'
            className='cx-wf-gap-arrow-btn'
            data-wf-gap-arrow='true'
            data-wf-gap-id={primaryGap.id}
            data-wf-gap-collapsed='true'
            data-wf-gap-cluster={cluster.isMulti ? 'true' : undefined}
            data-wf-gap-count={cluster.isMulti ? cluster.gaps.length : undefined}
            style={{ left: `${cluster.cutPct}%` }}
            aria-label={ariaLabel}
            onPointerDown={event => {
              if (event.button === 0) event.stopPropagation()
            }}
            onClick={event => {
              event.stopPropagation()
              onLeaveGap()
              if (cluster.isMulti && onToggleGaps) {
                onToggleGaps(cluster.gaps.map(g => g.id))
              } else {
                onToggleGap?.(primaryGap.id)
              }
            }}
            onMouseEnter={event =>
              onHoverGap(primaryGap, event.currentTarget, cluster.isMulti ? cluster.gaps.length : undefined)}
            onMouseLeave={onLeaveGap}
            onFocus={event =>
              onHoverGap(primaryGap, event.currentTarget, cluster.isMulti ? cluster.gaps.length : undefined)}
            onBlur={onLeaveGap}
          >
            <GapExpandArrowsIcon />
            {cluster.isMulti && (
              <span className='cx-wf-gap-arrow-cluster-count' aria-hidden='true'>{cluster.gaps.length}</span>
            )}
          </button>
        )
      })}

      {expanded.map(gap => {
        const bandPx = (gap.displayWidthPct / 100) * canvasWidth
        if (bandPx < 18) return null
        const centerPct = Number(((gap.displayStartPct + gap.displayEndPct) / 2).toFixed(2))
        return (
          <button
            key={`exp-arrow:${gap.id}`}
            type='button'
            className='cx-wf-gap-arrow-btn cx-wf-gap-arrow-collapse'
            data-wf-gap-arrow='true'
            data-wf-gap-id={gap.id}
            data-wf-gap-collapsed='false'
            style={{ left: `${centerPct}%` }}
            aria-label={`${t('trace.gap.expanded.title')} ${gap.rangeLabel} (${gap.durationLabel}) · ${
              t('trace.gap.click.collapse')
            }`}
            onPointerDown={event => {
              if (event.button === 0) event.stopPropagation()
            }}
            onClick={event => {
              event.stopPropagation()
              onLeaveGap()
              onToggleGap?.(gap.id)
            }}
            onMouseEnter={event => onHoverGap(gap, event.currentTarget)}
            onMouseLeave={onLeaveGap}
            onFocus={event => onHoverGap(gap, event.currentTarget)}
            onBlur={onLeaveGap}
          >
            <GapCollapseArrowsIcon />
          </button>
        )
      })}
    </div>
  )
}

export function TraceOverviewGapsLayer({
  t,
  gaps,
  onToggleGap,
  onHoverGap,
  onLeaveGap,
}: {
  readonly t: Copy
  readonly gaps: readonly ProjectedIdleGap[]
  readonly onToggleGap?: (gapId: string) => void
  readonly onHoverGap: (gap: ProjectedIdleGap, targetEl: HTMLElement) => void
  readonly onLeaveGap: () => void
}) {
  return (
    <div className='cx-wf-overview-gaps' data-wf-gaps-layer='true'>
      {gaps.map(gap => {
        if (gap.collapsed) {
          return (
            <button
              key={gap.id}
              type='button'
              className='cx-wf-gap-band'
              data-wf-gap-id={gap.id}
              data-wf-gap-collapsed='true'
              style={{ left: `${gap.displayStartPct}%` }}
              aria-label={`${t('trace.gap.collapsed.title')} ${gap.rangeLabel} (${gap.durationLabel}) · ${
                t('trace.gap.click.expand')
              }`}
              tabIndex={-1}
              onPointerDown={event => {
                if (event.button === 0) event.stopPropagation()
              }}
              onClick={event => {
                event.stopPropagation()
                onLeaveGap()
                onToggleGap?.(gap.id)
              }}
              onMouseEnter={event => onHoverGap(gap, event.currentTarget)}
              onMouseLeave={onLeaveGap}
            />
          )
        }

        if (gap.displayWidthPct < 1) return null
        return (
          <div
            key={gap.id}
            className='cx-wf-gap-expanded'
            data-wf-gap-id={gap.id}
            data-wf-gap-collapsed='false'
            style={{ left: `${gap.displayStartPct}%`, width: `${gap.displayWidthPct}%` }}
            aria-hidden='true'
          />
        )
      })}
    </div>
  )
}

export function TraceGapTooltip({
  t,
  gap,
  left,
  top,
  clusterCount,
}: {
  readonly t: Copy
  readonly gap: ProjectedIdleGap
  readonly left: number
  readonly top: number
  readonly clusterCount?: number
}) {
  return (
    <div
      className='cx-wf-gap-tooltip'
      data-wf-gap-tooltip='true'
      role='tooltip'
      style={{ left: `${left}px`, top: `${top}px` }}
    >
      <div className='cx-wf-gap-tooltip-head'>
        <span className='cx-wf-gap-tooltip-title'>
          {clusterCount && clusterCount > 1
            ? `${clusterCount} ${t('trace.gap.cluster.title')}`
            : gap.collapsed
            ? t('trace.gap.collapsed.title')
            : t('trace.gap.expanded.title')}
        </span>
        <span className='cx-wf-gap-tooltip-dur'>{gap.durationLabel}</span>
      </div>
      <div className='cx-wf-gap-tooltip-range'>{gap.rangeLabel}</div>
      {gap.beforeTurnNumber !== undefined && gap.afterTurnNumber !== undefined && (
        <div className='cx-wf-gap-tooltip-turns'>
          #{gap.beforeTurnNumber} → #{gap.afterTurnNumber}
        </div>
      )}
      <div className='cx-wf-gap-tooltip-hint'>
        {gap.collapsed ? t('trace.gap.click.expand') : t('trace.gap.click.collapse')}
      </div>
    </div>
  )
}
