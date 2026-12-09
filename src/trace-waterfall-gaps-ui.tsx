import type { Copy } from './locales.js'
import { formatDurationMs } from './trace-analytics.js'
import type { ProjectedIdleGap } from './trace-waterfall-gaps.js'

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

export function TraceOverviewGapsLayer({
  t,
  gaps,
  canvasWidth,
  onToggleGap,
  onHoverGap,
  onLeaveGap,
}: {
  readonly t: Copy
  readonly gaps: readonly ProjectedIdleGap[]
  readonly canvasWidth: number
  readonly onToggleGap?: (gapId: string) => void
  readonly onHoverGap: (gap: ProjectedIdleGap, targetEl: HTMLElement) => void
  readonly onLeaveGap: () => void
}) {
  return (
    <div className='cx-wf-overview-gaps' data-wf-gaps-layer='true'>
      {gaps.map(gap => {
        const bandPx = (gap.displayWidthPct / 100) * canvasWidth
        if (gap.collapsed) {
          const showRangeText = bandPx >= 64
          const showDurText = bandPx >= 34
          return (
            <button
              key={gap.id}
              type='button'
              className='cx-wf-gap-band'
              data-wf-gap-id={gap.id}
              data-wf-gap-collapsed='true'
              style={{ left: `${gap.displayStartPct}%`, width: `${gap.displayWidthPct}%` }}
              aria-label={`${t('trace.gap.collapsed.title')} ${gap.rangeLabel} (${gap.durationLabel})`}
              title={`${t('trace.gap.collapsed.title')} ${gap.rangeLabel} (${gap.durationLabel}) · ${
                t('trace.gap.click.expand')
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
            >
              <span className='cx-wf-gap-pill'>
                {showRangeText && <span className='cx-wf-gap-pill-range'>{gap.compactRangeLabel}</span>}
                {showDurText
                  ? <span className='cx-wf-gap-pill-dur'>{gap.durationLabel}</span>
                  : <span className='cx-wf-gap-pill-mark' aria-hidden='true'>∥</span>}
              </span>
            </button>
          )
        }

        if (gap.displayWidthPct < 5) return null
        return (
          <div
            key={gap.id}
            className='cx-wf-gap-expanded'
            data-wf-gap-id={gap.id}
            data-wf-gap-collapsed='false'
            style={{ left: `${gap.displayStartPct}%`, width: `${gap.displayWidthPct}%` }}
          >
            <button
              type='button'
              className='cx-wf-gap-expanded-btn'
              aria-label={`${t('trace.gap.expanded.title')} ${gap.rangeLabel} (${gap.durationLabel}) · ${
                t('trace.gap.click.collapse')
              }`}
              title={`${t('trace.gap.expanded.title')} ${gap.rangeLabel} (${gap.durationLabel}) · ${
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
            >
              <span>
                {t('trace.gap.collapse.short')} · {gap.durationLabel}
              </span>
            </button>
          </div>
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
}: {
  readonly t: Copy
  readonly gap: ProjectedIdleGap
  readonly left: number
  readonly top: number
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
          {gap.collapsed ? t('trace.gap.collapsed.title') : t('trace.gap.expanded.title')}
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
