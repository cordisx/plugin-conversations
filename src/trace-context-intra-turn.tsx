import { type DOMAttributes, useCallback, useMemo, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { formatCompactNumber } from './trace-analytics.js'
import type { ContextTimelinePoint } from './trace-context-model.js'
import './trace-context-intra-turn.css'

type DivPointerEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onPointerDown']>>[0]
type DivKeyboardEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onKeyDown']>>[0]

export type IntraTurnStepEntry = {
  readonly point: ContextTimelinePoint
  readonly stepNumber: number
  readonly totalSteps: number
  readonly callLabel: string
  readonly displayTokens: number
  readonly heightPct: number
  readonly isMeasured: boolean
}

const TOOLTIP_WIDTH_PX = 248
const TOOLTIP_MARGIN_PX = 12

function formatStepDelta(delta: number): string {
  if (delta === 0) return '±0'
  const sign = delta > 0 ? '+' : '-'
  return `${sign}${formatCompactNumber(Math.abs(delta))}`
}

function stripTurnPrefix(label: string): string {
  return label.replace(/^#\d+\s*·\s*/u, '').trim() || label
}

/** Return true when `item` was introduced by the active intra-turn step point. */
export function isCurrentIntraTurnStepItem(
  item: { readonly id: string; readonly stepId?: string; readonly turnId?: string },
  activePoint: {
    readonly id: string
    readonly stepId?: string
    readonly turnId: string
    readonly isCompaction: boolean
  },
  hasIntraTurnSteps: boolean,
): boolean {
  if (!hasIntraTurnSteps) return false
  if (activePoint.stepId && item.stepId === activePoint.stepId && item.turnId === activePoint.turnId) return true
  return activePoint.isCompaction && item.id === activePoint.id.replace(/^pt:/u, 'ctx:')
}

/** Build ordered step metadata for the active turn's intra-turn call timeline strip. */
export function buildIntraTurnStepEntries(
  turnPoints: readonly ContextTimelinePoint[],
  callPrefix: string,
): readonly IntraTurnStepEntry[] {
  if (turnPoints.length === 0) return []
  const maxTokens = Math.max(
    1,
    ...turnPoints.map(pt => pt.measuredStepInputTokens ?? pt.activeTokens),
  )
  let callCounter = 0
  return turnPoints.map((point, idx) => {
    const rawName = stripTurnPrefix(point.label)
    let callLabel = rawName
    if (point.category === 'tool') {
      callCounter += 1
      callLabel = `${callPrefix} ${callCounter} · ${rawName}`
    }
    const isMeasured = point.measuredStepInputTokens !== undefined
    const displayTokens = point.measuredStepInputTokens ?? point.activeTokens
    const heightPct = Math.max(12, Math.min(100, Math.round((displayTokens / maxTokens) * 100)))
    return {
      point,
      stepNumber: idx + 1,
      totalSteps: turnPoints.length,
      callLabel,
      displayTokens,
      heightPct,
      isMeasured,
    }
  })
}

type HoverState = {
  readonly stepIdx: number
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
  const top = preferBelow + 110 <= vh ? preferBelow : Math.max(TOOLTIP_MARGIN_PX, rect.top - 108)
  return { left, top }
}

export type TraceContextIntraTurnTimelineProps = {
  readonly t: Copy
  readonly turnPoints: readonly ContextTimelinePoint[]
  readonly activePointIndex: number
  readonly onSelectPointIndex: (pointIndex: number) => void
}

/**
 * Compact, interactive Intra-Turn Call Timeline strip rendered directly below the top session
 * timeline whenever the active turn contains more than 1 call/step.
 */
export function TraceContextIntraTurnTimeline({
  t,
  turnPoints,
  activePointIndex,
  onSelectPointIndex,
}: TraceContextIntraTurnTimelineProps) {
  const entries = useMemo(
    () => buildIntraTurnStepEntries(turnPoints, t('trace.context.intraturn.call.prefix')),
    [turnPoints, t],
  )
  const [hover, setHover] = useState<HoverState | null>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const dragPointerIdRef = useRef<number | null>(null)

  const resolveStepAtClientX = useCallback((clientX: number) => {
    const el = trackRef.current
    if (!el || entries.length === 0) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return null
    const ratio = Math.min(0.999999, Math.max(0, (clientX - rect.left) / rect.width))
    const stepIdx = Math.min(entries.length - 1, Math.max(0, Math.floor(ratio * entries.length)))
    const { left, top } = computeTooltipCoords(clientX, rect)
    return { stepIdx, left, top }
  }, [entries.length])

  if (entries.length <= 1) return null

  const activeLocalIdx = Math.max(0, entries.findIndex(e => e.point.index === activePointIndex))
  const activeEntry = entries[activeLocalIdx] ?? entries[0]!
  const hoverEntry = hover ? entries[hover.stepIdx] : undefined

  const handlePointerDown = (event: DivPointerEvent) => {
    if (event.button !== 0) return
    dragPointerIdRef.current = event.pointerId
    trackRef.current?.setPointerCapture?.(event.pointerId)
    const info = resolveStepAtClientX(event.clientX)
    if (info) {
      setHover(info)
      const target = entries[info.stepIdx]
      if (target) onSelectPointIndex(target.point.index)
    }
  }

  const handlePointerMove = (event: DivPointerEvent) => {
    const info = resolveStepAtClientX(event.clientX)
    if (!info) return
    setHover(info)
    if (dragPointerIdRef.current === event.pointerId) {
      const target = entries[info.stepIdx]
      if (target) onSelectPointIndex(target.point.index)
    }
  }

  const handlePointerUp = (event: DivPointerEvent) => {
    if (dragPointerIdRef.current !== event.pointerId) return
    dragPointerIdRef.current = null
    if (trackRef.current?.hasPointerCapture?.(event.pointerId)) {
      trackRef.current.releasePointerCapture(event.pointerId)
    }
  }

  const handleKeyDown = (event: DivKeyboardEvent) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      const next = entries[Math.max(0, activeLocalIdx - 1)]
      if (next) onSelectPointIndex(next.point.index)
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = entries[Math.min(entries.length - 1, activeLocalIdx + 1)]
      if (next) onSelectPointIndex(next.point.index)
    } else if (event.key === 'Home') {
      event.preventDefault()
      onSelectPointIndex(entries[0]!.point.index)
    } else if (event.key === 'End') {
      event.preventDefault()
      onSelectPointIndex(entries[entries.length - 1]!.point.index)
    }
  }

  const activePoint = activeEntry.point

  return (
    <section
      className='cx-ctx-intraturn'
      data-ctx-intraturn='true'
      data-turn-id={activePoint.turnId}
      aria-label={t('trace.context.intraturn.title')}
    >
      <div className='cx-ctx-intraturn-head'>
        <div className='cx-ctx-intraturn-left'>
          <h5 className='cx-ctx-intraturn-title'>{t('trace.context.intraturn.title')}</h5>
          <span className='cx-ctx-turn-chip'>#{activePoint.turnNumber}</span>
          <span className='cx-ctx-dot' data-category={activePoint.category} aria-hidden='true' />
          <span className='cx-ctx-intraturn-step-label' data-ctx-intraturn-label='true'>
            {activeEntry.callLabel}
          </span>
        </div>
        <div className='cx-ctx-intraturn-meta'>
          <span>
            {t('trace.context.intraturn.step.counter', {
              step: activeEntry.stepNumber,
              total: activeEntry.totalSteps,
            })}
          </span>
          <strong>
            {activeEntry.isMeasured ? '' : '~'}
            {formatCompactNumber(activeEntry.displayTokens)} tok
          </strong>
          {activePoint.measuredStepCachedTokens !== undefined && activePoint.measuredStepCachedTokens > 0 && (
            <span>
              {t('trace.context.intraturn.cached')} {formatCompactNumber(activePoint.measuredStepCachedTokens)}
            </span>
          )}
          {activePoint.measuredStepOutputTokens !== undefined && activePoint.measuredStepOutputTokens > 0 && (
            <span>
              {t('trace.context.intraturn.output')} {formatCompactNumber(activePoint.measuredStepOutputTokens)}
            </span>
          )}
        </div>
      </div>

      <div
        ref={trackRef}
        className='cx-ctx-intraturn-track'
        data-ctx-intraturn-track='true'
        role='listbox'
        tabIndex={0}
        aria-label={t('trace.context.intraturn.scrubber.label')}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (dragPointerIdRef.current === null) setHover(null)
        }}
        onKeyDown={handleKeyDown}
      >
        {entries.map((entry, idx) => {
          const isActive = entry.point.index === activePointIndex
          const title = `${entry.stepNumber}/${entry.totalSteps} · ${entry.callLabel} · ${entry.isMeasured ? '' : '~'}${
            formatCompactNumber(entry.displayTokens)
          } tok`
          return (
            <button
              key={entry.point.id}
              type='button'
              role='option'
              className='cx-ctx-intraturn-step'
              data-ctx-intraturn-step={entry.stepNumber}
              data-category={entry.point.category}
              data-active={isActive ? 'true' : undefined}
              data-compaction={entry.point.isCompaction ? 'true' : undefined}
              aria-selected={isActive}
              aria-label={title}
              title={title}
              onMouseEnter={event => {
                const el = trackRef.current
                if (!el) return
                const rect = el.getBoundingClientRect()
                const { left, top } = computeTooltipCoords(event.clientX, rect)
                setHover({ stepIdx: idx, left, top })
              }}
              onPointerDown={event => {
                event.stopPropagation()
                onSelectPointIndex(entry.point.index)
              }}
              onClick={event => {
                event.stopPropagation()
                onSelectPointIndex(entry.point.index)
              }}
            >
              <span
                className='cx-ctx-intraturn-step-bar'
                style={{ height: `${entry.heightPct}%` }}
              />
            </button>
          )
        })}
      </div>

      {hover && hoverEntry && (
        <div
          className='cx-ctx-intraturn-tooltip'
          data-ctx-intraturn-tooltip='true'
          role='tooltip'
          style={{ left: `${hover.left}px`, top: `${hover.top}px` }}
        >
          <div className='cx-ctx-tooltip-head'>
            <span className='cx-ctx-turn-chip'>
              {hoverEntry.stepNumber}/{hoverEntry.totalSteps}
            </span>
            <span className='cx-ctx-tooltip-title'>{hoverEntry.callLabel}</span>
            {hoverEntry.point.timeLabel && <span className='cx-ctx-tooltip-time'>{hoverEntry.point.timeLabel}</span>}
          </div>
          <div className='cx-ctx-tooltip-metrics'>
            <strong>
              {hoverEntry.isMeasured ? '' : '~'}
              {formatCompactNumber(hoverEntry.displayTokens)} tok
            </strong>
            <span
              className='cx-ctx-delta-badge'
              data-delta={hoverEntry.point.isCompaction
                ? 'compaction'
                : hoverEntry.point.deltaTokens < 0
                ? 'down'
                : 'up'}
            >
              {formatStepDelta(hoverEntry.point.deltaTokens)} tok
            </span>
            {hoverEntry.point.measuredStepCachedTokens !== undefined
              && hoverEntry.point.measuredStepCachedTokens > 0 && (
              <span>
                {t('trace.context.intraturn.cached')} {formatCompactNumber(hoverEntry.point.measuredStepCachedTokens)}
              </span>
            )}
            {hoverEntry.point.measuredStepOutputTokens !== undefined
              && hoverEntry.point.measuredStepOutputTokens > 0 && (
              <span>
                {t('trace.context.intraturn.output')} {formatCompactNumber(hoverEntry.point.measuredStepOutputTokens)}
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
