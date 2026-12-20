import type { CSSProperties } from 'cordisx/react'
import type { Copy } from './locales.js'
import { formatDurationMs } from './trace-analytics.js'
import { formatWallClockMs } from './trace-waterfall-gaps.js'
import {
  resolveWaterfallBarPosition,
  type WaterfallAxisMode,
  type WaterfallEntry,
  type WaterfallEntryCategory,
  type WaterfallEntryStatus,
  type WaterfallRange,
  type WaterfallTurnSpan,
} from './trace-waterfall-model.js'

export const MAX_COLLAPSED_LANES = 3
const MIN_PACK_WIDTH_PCT = 2.2

export type WaterfallTurnGroup = {
  readonly turnId: string
  readonly turnNumber: number
  readonly entries: readonly WaterfallEntry[]
}

export type PackedCollapsedSegment = {
  readonly entry: WaterfallEntry
  readonly leftPct: number
  readonly widthPct: number
  readonly lane: number
}

export type PackedCollapsedTrack = {
  readonly segments: readonly PackedCollapsedSegment[]
  readonly laneCount: number
}

export function categoryTone(entry: WaterfallEntry): WaterfallEntryCategory {
  if (entry.isError) return 'error'
  return entry.category
}

export function categoryLabel(category: WaterfallEntryCategory, t: Copy): string {
  if (category === 'reasoning') return t('trace.waterfall.type.reasoning')
  if (category === 'notable-tool') return t('trace.waterfall.type.notable')
  if (category === 'message') return t('trace.waterfall.type.message')
  if (category === 'error') return t('trace.waterfall.type.error')
  return t('trace.waterfall.type.tool')
}

export function statusLabel(status: WaterfallEntryStatus, exitCode: number | undefined, t: Copy): string {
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

export function entryTimeText(entry: WaterfallEntry): string {
  if (entry.durationMs !== undefined) return formatDurationMs(entry.durationMs) ?? '0ms'
  return `~${Math.max(1, Math.round(entry.widthPct))}%`
}

export function entryOffsetText(entry: WaterfallEntry, axisMode: WaterfallAxisMode): string {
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

export function LocateIcon() {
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

/** Group consecutively ordered waterfall entries by `turnId` when turn-grouped sorting is active. */
export function groupWaterfallEntriesByTurn(entries: readonly WaterfallEntry[]): readonly WaterfallTurnGroup[] {
  const groups: Array<{ readonly turnId: string; readonly turnNumber: number; readonly entries: WaterfallEntry[] }> = []
  for (const entry of entries) {
    const last = groups[groups.length - 1]
    if (last && last.turnId === entry.turnId) last.entries.push(entry)
    else groups.push({ turnId: entry.turnId, turnNumber: entry.turnNumber, entries: [entry] })
  }
  return groups
}

/**
 * Pack collapsed-turn timeline segments into 1..3 compact horizontal swimlanes so
 * parallel/overlapping tool calls stay individually visible and clickable.
 */
export function packTurnCollapsedLanes(
  entries: readonly WaterfallEntry[],
  range: WaterfallRange,
  axisMode: WaterfallAxisMode,
): PackedCollapsedTrack {
  if (entries.length === 0) return { segments: [], laneCount: 1 }

  const positioned = entries.map((entry, order) => {
    const pos = resolveWaterfallBarPosition(entry, range, axisMode)
    const start = Math.min(100, Math.max(0, pos.leftPct))
    const width = Math.min(100 - start, Math.max(0, pos.widthPct))
    const effectiveStart = Math.min(100 - MIN_PACK_WIDTH_PCT, start)
    const effectiveEnd = Math.min(100, Math.max(start + width, effectiveStart + MIN_PACK_WIDTH_PCT))
    return { entry, order, leftPct: start, widthPct: width, effectiveStart, effectiveEnd }
  })

  positioned.sort((a, b) => a.effectiveStart - b.effectiveStart || a.order - b.order)

  const laneEnds: number[] = []
  const packed: PackedCollapsedSegment[] = []

  for (const item of positioned) {
    let chosenLane = -1
    for (let lane = 0; lane < laneEnds.length; lane += 1) {
      if (laneEnds[lane]! <= item.effectiveStart + 0.05) {
        chosenLane = lane
        break
      }
    }
    if (chosenLane < 0) {
      if (laneEnds.length < MAX_COLLAPSED_LANES) {
        chosenLane = laneEnds.length
        laneEnds.push(item.effectiveEnd)
      } else {
        // Pick the lane that finishes earliest to minimize visual overlap.
        chosenLane = 0
        for (let lane = 1; lane < laneEnds.length; lane += 1) {
          if (laneEnds[lane]! < laneEnds[chosenLane]!) chosenLane = lane
        }
        laneEnds[chosenLane] = Math.max(laneEnds[chosenLane]!, item.effectiveEnd)
      }
    } else {
      laneEnds[chosenLane] = item.effectiveEnd
    }

    packed.push({
      entry: item.entry,
      leftPct: item.leftPct,
      widthPct: item.widthPct,
      lane: chosenLane,
    })
  }

  return {
    segments: packed,
    laneCount: Math.max(1, laneEnds.length),
  }
}

export function TurnChevronIcon({ collapsed }: { readonly collapsed: boolean }) {
  return (
    <svg
      className='cx-wf-turn-chevron'
      data-collapsed={collapsed ? 'true' : undefined}
      width='12'
      height='12'
      viewBox='0 0 12 12'
      fill='none'
      aria-hidden='true'
    >
      <path
        d='M3 4.5L6 7.5L9 4.5'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function TurnsCollapseIcon({ collapsed }: { readonly collapsed: boolean }) {
  return (
    <svg className='cx-wf-btn-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      {collapsed
        ? (
          <path
            d='M4.5 6.25L8 2.75L11.5 6.25M4.5 9.75L8 13.25L11.5 9.75'
            stroke='currentColor'
            strokeWidth='1.45'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        )
        : (
          <path
            d='M4.5 3.25L8 6.75L11.5 3.25M4.5 12.75L8 9.25L11.5 12.75'
            stroke='currentColor'
            strokeWidth='1.45'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        )}
    </svg>
  )
}

type TurnBandProps = {
  readonly t: Copy
  readonly group: WaterfallTurnGroup
  readonly turnSpan?: WaterfallTurnSpan
  readonly axisMode: WaterfallAxisMode
  readonly range: WaterfallRange
  readonly isCollapsed: boolean
  readonly selectedEntryId?: string
  readonly projectedRowGaps: readonly {
    readonly gap: { readonly id: string }
    readonly proj: { readonly leftPct: number; readonly widthPct: number; readonly visible: boolean }
  }[]
  readonly onToggleTurn: (turnId: string) => void
  readonly onSelectEntry: (entryId: string) => void
  readonly onHoverEntry: (entry: WaterfallEntry, el: HTMLElement) => void
  readonly onHoverLeave: () => void
}

function laneGeometry(laneCount: number): {
  readonly trackHeightPx: number
  readonly segHeightPx: number
  readonly gapPx: number
} {
  if (laneCount >= 3) return { trackHeightPx: 26, segHeightPx: 6, gapPx: 2 }
  if (laneCount === 2) return { trackHeightPx: 22, segHeightPx: 7, gapPx: 2 }
  return { trackHeightPx: 16, segHeightPx: 9, gapPx: 0 }
}

function segDurationText(entry: WaterfallEntry): string {
  if (entry.durationMs !== undefined) return formatDurationMs(entry.durationMs) ?? '0ms'
  return `~${Math.max(1, Math.round(entry.widthPct))}%`
}

export function WaterfallTurnBand({
  t,
  group,
  turnSpan,
  axisMode,
  range,
  isCollapsed,
  selectedEntryId,
  projectedRowGaps,
  onToggleTurn,
  onSelectEntry,
  onHoverEntry,
  onHoverLeave,
}: TurnBandProps) {
  const turnClock = turnSpan?.absStartMs !== undefined ? formatWallClockMs(turnSpan.absStartMs) : undefined
  const turnDur = formatDurationMs(turnSpan?.durationMs)
  const turnMidDur = turnSpan?.durationMs !== undefined && turnSpan.durationMs > 0
    ? formatDurationMs(Math.round(turnSpan.durationMs / 2))
    : undefined

  const packed = isCollapsed ? packTurnCollapsedLanes(group.entries, range, axisMode) : undefined
  const laneGeo = packed ? laneGeometry(packed.laneCount) : undefined
  const totalStackHeight = packed && laneGeo
    ? packed.laneCount * laneGeo.segHeightPx + Math.max(0, packed.laneCount - 1) * laneGeo.gapPx
    : 0
  const stackOffsetTop = laneGeo ? Math.max(0, Math.round((laneGeo.trackHeightPx - totalStackHeight) / 2)) : 0

  return (
    <div
      className='cx-wf-turn-band'
      role='presentation'
      data-wf-turn-band={group.turnNumber}
      data-collapsed={isCollapsed ? 'true' : undefined}
    >
      <button
        type='button'
        className='cx-wf-turn-band-meta cx-wf-turn-toggle'
        data-wf-turn-toggle={group.turnId}
        aria-expanded={!isCollapsed}
        onClick={() => onToggleTurn(group.turnId)}
      >
        <TurnChevronIcon collapsed={isCollapsed} />
        <span className='cx-wf-turn-band-num'>#{group.turnNumber}</span>
        {turnClock && <span className='cx-wf-turn-band-clock'>{turnClock}</span>}
        {turnClock && turnDur && <span className='cx-wf-turn-band-sep' aria-hidden='true'>·</span>}
        {turnDur && <span className='cx-wf-turn-band-dur'>{turnDur}</span>}
        {turnSpan && (
          <>
            <span className='cx-wf-turn-band-sep' aria-hidden='true'>·</span>
            <span className='cx-wf-turn-band-count'>
              {turnSpan.entryCount} {t('trace.overview.steps.unit')}
              {turnSpan.toolCount > 0 ? ` / ${turnSpan.toolCount} ${t('trace.overview.tools.unit')}` : ''}
            </span>
          </>
        )}
      </button>

      {isCollapsed && packed && laneGeo
        ? (
          <div className='cx-wf-turn-collapsed-track' data-wf-collapsed-track={group.turnId}>
            <span className='cx-wf-bar-grid' aria-hidden='true'>
              <span className='cx-wf-gridline' style={{ left: '25%' }} />
              <span className='cx-wf-gridline' style={{ left: '50%' }} />
              <span className='cx-wf-gridline' style={{ left: '75%' }} />
              {projectedRowGaps.map(({ gap, proj }) => (
                <span
                  key={gap.id}
                  className='cx-wf-row-gap-band'
                  data-wf-row-gap-id={gap.id}
                  style={{ left: `${proj.leftPct}%` }}
                />
              ))}
            </span>
            <div
              className='cx-wf-turn-collapsed-lanes'
              data-lane-count={packed.laneCount}
              style={{ height: `${laneGeo.trackHeightPx}px` } as CSSProperties}
            >
              {packed.segments.map(seg => {
                const tone = categoryTone(seg.entry)
                const isSelected = selectedEntryId === seg.entry.id
                const topPx = stackOffsetTop + seg.lane * (laneGeo.segHeightPx + laneGeo.gapPx)
                const segLabel = `${seg.entry.name} · ${segDurationText(seg.entry)}`
                return (
                  <button
                    key={seg.entry.id}
                    type='button'
                    className='cx-wf-turn-collapsed-seg'
                    data-wf-collapsed-seg={seg.entry.id}
                    data-wf-step-id={seg.entry.stepId}
                    data-tone={tone}
                    data-lane={seg.lane}
                    data-selected={isSelected ? 'true' : undefined}
                    data-instant={seg.widthPct === 0 ? 'true' : undefined}
                    aria-label={segLabel}
                    aria-pressed={isSelected}
                    title={segLabel}
                    style={{
                      left: `min(calc(100% - 6px), ${seg.leftPct}%)`,
                      width: `${seg.widthPct}%`,
                      top: `${topPx}px`,
                      height: `${laneGeo.segHeightPx}px`,
                    }}
                    onMouseEnter={event => onHoverEntry(seg.entry, event.currentTarget)}
                    onMouseLeave={onHoverLeave}
                    onFocus={event => onHoverEntry(seg.entry, event.currentTarget)}
                    onBlur={onHoverLeave}
                    onClick={event => {
                      event.stopPropagation()
                      onSelectEntry(seg.entry.id)
                    }}
                  />
                )
              })}
            </div>
          </div>
        )
        : axisMode === 'turn'
        ? (
          <div className='cx-wf-turn-band-ruler' aria-hidden='true'>
            <span>{turnDur ? '0ms' : '0%'}</span>
            {turnMidDur ? <span>{turnMidDur}</span> : <span>50%</span>}
            <span>{turnDur ?? '100%'}</span>
          </div>
        )
        : (
          <div className='cx-wf-turn-band-track' aria-hidden='true'>
            <span className='cx-wf-bar-grid'>
              <span className='cx-wf-gridline' style={{ left: '25%' }} />
              <span className='cx-wf-gridline' style={{ left: '50%' }} />
              <span className='cx-wf-gridline' style={{ left: '75%' }} />
              {projectedRowGaps.map(({ gap, proj }) => (
                <span
                  key={gap.id}
                  className='cx-wf-row-gap-band'
                  data-wf-row-gap-id={gap.id}
                  style={{ left: `${proj.leftPct}%` }}
                />
              ))}
            </span>
          </div>
        )}
    </div>
  )
}
