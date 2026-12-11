import type { CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'cordisx/react'
import { RuntimeGlyph } from './brand-icons.js'
import type { Copy } from './locales.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import {
  buildSessionStatusIndicator,
  sessionProjectionStatusSignature,
  type SessionStatusIndicator,
} from './session-status.js'
import type { Ref } from './session.js'

const VIEWPORT_EDGE = 8
const TOOLTIP_GAP_RIGHT = 10
const TOOLTIP_GAP_BELOW = 8
const THEME_CUSTOM_PROPS = [
  '--cx-surface-raised',
  '--cx-surface',
  '--cx-border',
  '--cx-text',
  '--cx-muted',
  '--cx-shadow',
] as const

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

let activeStatusTooltipDismiss: (() => void) | null = null

export type StatusTooltipPositionInput = {
  readonly anchorRect: {
    readonly left: number
    readonly right: number
    readonly top: number
    readonly bottom: number
  }
  readonly tooltipWidth: number
  readonly tooltipHeight: number
  readonly placement: 'right' | 'below'
  readonly viewportWidth: number
  readonly viewportHeight: number
}

/** Compute viewport-clamped fixed coordinates for the status hover tooltip. */
export function computeStatusTooltipPosition(
  input: StatusTooltipPositionInput,
): { readonly left: number; readonly top: number } {
  const { anchorRect, tooltipWidth, tooltipHeight, placement, viewportWidth, viewportHeight } = input
  const maxLeft = Math.max(VIEWPORT_EDGE, viewportWidth - tooltipWidth - VIEWPORT_EDGE)
  const maxTop = Math.max(VIEWPORT_EDGE, viewportHeight - tooltipHeight - VIEWPORT_EDGE)

  let desiredLeft: number
  let desiredTop: number
  if (placement === 'below') {
    desiredLeft = anchorRect.left
    const belowTop = anchorRect.bottom + TOOLTIP_GAP_BELOW
    const aboveTop = anchorRect.top - tooltipHeight - TOOLTIP_GAP_BELOW
    desiredTop = belowTop + tooltipHeight <= viewportHeight - VIEWPORT_EDGE || aboveTop < VIEWPORT_EDGE
      ? belowTop
      : aboveTop
  } else {
    const rightLeft = anchorRect.right + TOOLTIP_GAP_RIGHT
    const leftLeft = anchorRect.left - tooltipWidth - TOOLTIP_GAP_RIGHT
    desiredLeft = rightLeft + tooltipWidth <= viewportWidth - VIEWPORT_EDGE || leftLeft < VIEWPORT_EDGE
      ? rightLeft
      : leftLeft
    desiredTop = anchorRect.top - 8
  }

  return {
    left: Math.round(Math.min(Math.max(VIEWPORT_EDGE, desiredLeft), maxLeft)),
    top: Math.round(Math.min(Math.max(VIEWPORT_EDGE, desiredTop), maxTop)),
  }
}

function projectThemeVarsOntoPortal(anchor: HTMLElement, portalNode: HTMLElement): void {
  const win = anchor.ownerDocument.defaultView
  if (!win) return
  const computed = win.getComputedStyle(anchor)
  for (const prop of THEME_CUSTOM_PROPS) {
    const value = computed.getPropertyValue(prop).trim()
    if (value) portalNode.style.setProperty(prop, value)
  }
  if (computed.colorScheme) portalNode.style.colorScheme = computed.colorScheme
  if (computed.fontFamily) portalNode.style.fontFamily = computed.fontFamily
}

function buildTooltipPortalElement(input: {
  readonly doc: Document
  readonly id: string
  readonly placement: 'right' | 'below'
  readonly indicator: SessionStatusIndicator
  readonly activeTimeLabelPrefix: string
}): HTMLDivElement {
  const { doc, id, placement, indicator, activeTimeLabelPrefix } = input
  const el = doc.createElement('div')
  el.id = id
  el.className = 'cx-status-hover-tooltip'
  el.setAttribute('role', 'tooltip')
  el.dataset.statusTooltipPortal = 'true'
  el.dataset.placement = placement

  const head = doc.createElement('div')
  head.className = 'cx-status-tooltip-head'

  const dot = doc.createElement('span')
  dot.className = 'cx-status-tooltip-dot'
  dot.dataset.tone = indicator.tone
  dot.setAttribute('aria-hidden', 'true')
  head.appendChild(dot)

  const label = doc.createElement('strong')
  label.className = 'cx-status-tooltip-label'
  label.textContent = indicator.label
  head.appendChild(label)

  const desc = doc.createElement('span')
  desc.className = 'cx-status-tooltip-desc'
  desc.textContent = indicator.description
  head.appendChild(desc)

  el.appendChild(head)

  const metaText = [indicator.runtimeName, indicator.serviceName, indicator.modelId].filter(Boolean).join(' · ')
  if (metaText) {
    const meta = doc.createElement('div')
    meta.className = 'cx-status-tooltip-meta'
    meta.textContent = metaText
    el.appendChild(meta)
  }

  if (indicator.lastActiveLabel) {
    const time = doc.createElement('div')
    time.className = 'cx-status-tooltip-time'
    time.textContent = `${activeTimeLabelPrefix}: ${indicator.lastActiveLabel}`
    el.appendChild(time)
  }

  return el
}

type Props = {
  readonly t: Copy
  readonly session: CordisXSessionSummary
  readonly projection?: CordisXSessionProjection
  readonly archived?: boolean
  readonly runtime?: { readonly runtimeId: string; readonly runtimeLabel: string }
  readonly placement?: 'right' | 'below'
  readonly size?: 14 | 16 | 18 | 20
  readonly className?: string
  readonly tabIndex?: number
}

/**
 * Reusable Runtime icon with a crisp bottom-right colored session status sphere
 * and a top-level portaled floating hover/focus tooltip (shared by sidebar cards and `ChatHeader`).
 */
export function SessionRuntimeStatusIcon({
  t,
  session,
  projection,
  archived = false,
  runtime,
  placement = 'right',
  size = 16,
  className,
  tabIndex,
}: Props) {
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const generatedId = useId()
  const tooltipId = `cx-status-tooltip-${generatedId.replaceAll(':', '')}`

  const native = readNativeSessionMetadata(session)
  const effectiveRuntimeId = runtime?.runtimeId ?? native.runtimeId
  const effectiveRuntimeName = runtime?.runtimeLabel ?? native.runtimeLabel
  const statusIndicator = buildSessionStatusIndicator({
    session,
    projection,
    archived,
    runtimeName: effectiveRuntimeName,
    t,
  })
  const activeTimePrefix = t('status.tooltip.active')

  const openTooltip = () => {
    setTooltipOpen(true)
  }

  const closeTooltip = () => {
    setTooltipOpen(false)
  }

  useIsomorphicLayoutEffect(() => {
    if (!tooltipOpen) return
    const anchor = anchorRef.current
    const doc = anchor?.ownerDocument
    const body = doc?.body
    if (!anchor || !anchor.isConnected || !doc || !body) return

    const dismiss = () => setTooltipOpen(false)
    if (activeStatusTooltipDismiss && activeStatusTooltipDismiss !== dismiss) {
      activeStatusTooltipDismiss()
    }
    activeStatusTooltipDismiss = dismiss

    const tooltipEl = buildTooltipPortalElement({
      doc,
      id: tooltipId,
      placement,
      indicator: statusIndicator,
      activeTimeLabelPrefix: activeTimePrefix,
    })
    projectThemeVarsOntoPortal(anchor, tooltipEl)
    body.appendChild(tooltipEl)

    const position = () => {
      if (!anchor.isConnected || !tooltipEl.isConnected) {
        dismiss()
        return
      }
      const win = doc.defaultView
      const vw = win?.innerWidth || doc.documentElement.clientWidth || 1280
      const vh = win?.innerHeight || doc.documentElement.clientHeight || 800
      const tipRect = tooltipEl.getBoundingClientRect()
      const pos = computeStatusTooltipPosition({
        anchorRect: anchor.getBoundingClientRect(),
        tooltipWidth: tipRect.width || 240,
        tooltipHeight: tipRect.height || 80,
        placement,
        viewportWidth: vw,
        viewportHeight: vh,
      })
      tooltipEl.style.left = `${pos.left}px`
      tooltipEl.style.top = `${pos.top}px`
      tooltipEl.dataset.positioned = 'true'
    }

    position()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss()
    }
    const win = doc.defaultView
    doc.addEventListener('scroll', dismiss, true)
    doc.addEventListener('pointerdown', dismiss, true)
    doc.addEventListener('keydown', onKeyDown, true)
    win?.addEventListener('resize', dismiss)
    win?.addEventListener('blur', dismiss)

    return () => {
      doc.removeEventListener('scroll', dismiss, true)
      doc.removeEventListener('pointerdown', dismiss, true)
      doc.removeEventListener('keydown', onKeyDown, true)
      win?.removeEventListener('resize', dismiss)
      win?.removeEventListener('blur', dismiss)
      tooltipEl.remove()
      if (activeStatusTooltipDismiss === dismiss) {
        activeStatusTooltipDismiss = null
      }
    }
  }, [
    tooltipOpen,
    tooltipId,
    placement,
    statusIndicator.tone,
    statusIndicator.label,
    statusIndicator.description,
    statusIndicator.runtimeName,
    statusIndicator.serviceName,
    statusIndicator.modelId,
    statusIndicator.lastActiveLabel,
    activeTimePrefix,
  ])

  return (
    <span
      ref={anchorRef}
      className={className ? `cx-row-runtime-icon ${className}` : 'cx-row-runtime-icon'}
      role='img'
      tabIndex={tabIndex}
      aria-label={statusIndicator.ariaLabel}
      aria-describedby={tooltipOpen ? tooltipId : undefined}
      title={statusIndicator.titleText}
      data-status-tone={statusIndicator.tone}
      onMouseEnter={openTooltip}
      onMouseLeave={closeTooltip}
      onFocus={openTooltip}
      onBlur={closeTooltip}
    >
      <RuntimeGlyph runtimeId={effectiveRuntimeId} size={size} />
      <span
        className='cx-row-status-dot'
        data-tone={statusIndicator.tone}
        aria-hidden='true'
      />
    </span>
  )
}

/** Notify parent sidebar state whenever the open session's status/summary changes without churning on text deltas. */
export function useLiveProjectionStatusSync(
  target: Ref,
  displayedChat: CordisXSessionProjection | undefined,
  onLiveProjectionChange?: (ref: Ref, chat: CordisXSessionProjection | undefined) => void,
): void {
  const statusSig = displayedChat ? sessionProjectionStatusSignature(displayedChat) : ''
  const callbackRef = useRef(onLiveProjectionChange)
  callbackRef.current = onLiveProjectionChange
  useEffect(() => {
    callbackRef.current?.(target, displayedChat)
  }, [statusSig])
  useEffect(() => () => {
    callbackRef.current?.(target, undefined)
  }, [])
}
