import type { CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { useState } from 'cordisx/react'
import { RuntimeGlyph } from './brand-icons.js'
import type { Copy } from './locales.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import { buildSessionStatusIndicator } from './session-status.js'

type Props = {
  readonly t: Copy
  readonly session: CordisXSessionSummary
  readonly projection?: CordisXSessionProjection
  readonly runtime?: { readonly runtimeId: string; readonly runtimeLabel: string }
  readonly placement?: 'right' | 'below'
  readonly size?: 14 | 16 | 18 | 20
  readonly className?: string
  readonly tabIndex?: number
}

/**
 * Reusable Runtime icon with a crisp bottom-right colored session status sphere
 * and a rich floating hover/focus tooltip (shared by sidebar cards and `ChatHeader`).
 */
export function SessionRuntimeStatusIcon({
  t,
  session,
  projection,
  runtime,
  placement = 'right',
  size = 16,
  className,
  tabIndex,
}: Props) {
  const [tooltipPos, setTooltipPos] = useState<{ readonly left: number; readonly top: number } | null>(null)
  const native = readNativeSessionMetadata(session)
  const effectiveRuntimeId = runtime?.runtimeId ?? native.runtimeId
  const effectiveRuntimeName = runtime?.runtimeLabel ?? native.runtimeLabel
  const statusIndicator = buildSessionStatusIndicator({
    session,
    projection,
    runtimeName: effectiveRuntimeName,
    t,
  })

  const showTooltip = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect()
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800
    const left = placement === 'below'
      ? Math.min(Math.max(8, rect.left), Math.max(8, vw - 260))
      : Math.min(Math.max(8, rect.right + 10), Math.max(8, vw - 260))
    const top = placement === 'below'
      ? Math.min(Math.max(8, rect.bottom + 8), Math.max(8, vh - 120))
      : Math.min(Math.max(8, rect.top - 8), Math.max(8, vh - 120))
    setTooltipPos({ left: Math.round(left), top: Math.round(top) })
  }

  return (
    <>
      <span
        className={className ? `cx-row-runtime-icon ${className}` : 'cx-row-runtime-icon'}
        role='img'
        tabIndex={tabIndex}
        aria-label={statusIndicator.ariaLabel}
        title={statusIndicator.titleText}
        data-status-tone={statusIndicator.tone}
        onMouseEnter={event => showTooltip(event.currentTarget)}
        onMouseLeave={() => setTooltipPos(null)}
        onFocus={event => showTooltip(event.currentTarget)}
        onBlur={() => setTooltipPos(null)}
      >
        <RuntimeGlyph runtimeId={effectiveRuntimeId} size={size} />
        <span
          className='cx-row-status-dot'
          data-tone={statusIndicator.tone}
          aria-hidden='true'
        />
      </span>
      {tooltipPos && (
        <div
          className='cx-status-hover-tooltip'
          role='tooltip'
          style={{ left: `${tooltipPos.left}px`, top: `${tooltipPos.top}px` }}
        >
          <div className='cx-status-tooltip-head'>
            <span className='cx-status-tooltip-dot' data-tone={statusIndicator.tone} aria-hidden='true' />
            <strong className='cx-status-tooltip-label'>{statusIndicator.label}</strong>
            <span className='cx-status-tooltip-desc'>{statusIndicator.description}</span>
          </div>
          <div className='cx-status-tooltip-meta'>
            {[statusIndicator.runtimeName, statusIndicator.serviceName, statusIndicator.modelId]
              .filter(Boolean)
              .join(' · ')}
          </div>
          {statusIndicator.lastActiveLabel && (
            <div className='cx-status-tooltip-time'>
              {t('status.tooltip.active')}: {statusIndicator.lastActiveLabel}
            </div>
          )}
        </div>
      )}
    </>
  )
}
