import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'cordisx/react'
import { SelectedCheck } from './brand-icons.js'
import type { Copy } from './locales.js'
import { CopyIcon } from './message-action-icons.js'
import {
  formatMessageTimestampDetail,
  formatRelativeMessageTimestamp,
  resolveTimestampLocale,
  useRelativeTimeNow,
} from './message-timestamp.js'
import './message-timestamp.css'
import { clampContextMenuPosition } from './message-ui-geometry.js'
import { writeTextToClipboard } from './session-menu-actions.js'

type AnchorPoint = { readonly x: number; readonly y: number }
type CopyKind = 'badge' | 'time' | 'id'

export type MessageTimestampBadgeProps = {
  readonly t: Copy
  readonly timestampMs: number
  readonly messageId?: string
  readonly nowOverride?: number
  readonly onCopyText?: (text: string) => Promise<void> | void
  readonly onDetailOpenChange?: (open: boolean) => void
}

const COPIED_PULSE_MS = 1400
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

function clampToViewport(x: number, y: number, width: number, height: number) {
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight
  return clampContextMenuPosition({ x, y, width, height, viewportWidth, viewportHeight })
}

/**
 * Compact message action-bar timestamp badge with 7-tier formatting, hover/focus detail,
 * double-click copy message ID (zero-layout-shift check pulse), and right-click detail popover.
 */
export function MessageTimestampBadge({
  t,
  timestampMs,
  messageId,
  nowOverride,
  onCopyText,
  onDetailOpenChange,
}: MessageTimestampBadgeProps) {
  const liveNow = useRelativeTimeNow(nowOverride === undefined ? timestampMs : undefined)
  const nowMs = nowOverride ?? liveNow
  const locale = resolveTimestampLocale(t)
  const cleanId = messageId?.trim() || undefined

  const [hovered, setHovered] = useState(false)
  const [tooltipPos, setTooltipPos] = useState<{ readonly left: number; readonly top: number } | null>(null)
  const [detailAnchor, setDetailAnchor] = useState<AnchorPoint | undefined>(undefined)
  const [detailPos, setDetailPos] = useState<{ readonly left: number; readonly top: number } | null>(null)
  const [copiedKind, setCopiedKind] = useState<CopyKind | undefined>(undefined)
  const tooltipId = `cx-msg-ts-tip-${useId().replaceAll(':', '')}`

  const buttonRef = useRef<HTMLButtonElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const latestOnDetailOpenChange = useRef(onDetailOpenChange)
  latestOnDetailOpenChange.current = onDetailOpenChange

  const detailOpen = detailAnchor !== undefined
  const showTooltip = hovered && !detailOpen

  useEffect(() => {
    latestOnDetailOpenChange.current?.(detailOpen)
  }, [detailOpen])

  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
    latestOnDetailOpenChange.current?.(false)
  }, [])

  useIsomorphicLayoutEffect(() => {
    if (!showTooltip || !buttonRef.current || !tooltipRef.current) {
      setTooltipPos(null)
      return
    }
    const trigger = buttonRef.current.getBoundingClientRect()
    const tip = tooltipRef.current.getBoundingClientRect()
    const width = tip.width || 220
    const height = tip.height || 54
    const y = trigger.top - height - 6 >= 8 ? trigger.top - height - 6 : trigger.bottom + 6
    setTooltipPos(clampToViewport(trigger.left, y, width, height))
  }, [showTooltip, timestampMs, cleanId])

  useIsomorphicLayoutEffect(() => {
    if (!detailOpen || !detailAnchor || !popoverRef.current) {
      setDetailPos(null)
      return
    }
    const rect = popoverRef.current.getBoundingClientRect()
    setDetailPos(clampToViewport(detailAnchor.x, detailAnchor.y, rect.width || 240, rect.height || 180))
  }, [detailOpen, detailAnchor?.x, detailAnchor?.y])

  useEffect(() => {
    if (!detailOpen) return
    let active = true
    queueMicrotask(() => {
      if (!active || !popoverRef.current) return
      const first = popoverRef.current.querySelector<HTMLButtonElement>('button:not(:disabled)')
      ;(first ?? popoverRef.current).focus({ preventScroll: true })
    })
    const dismissIfOutside = (event: Event) => {
      if (event.target instanceof Node && popoverRef.current?.contains(event.target)) return
      setDetailAnchor(undefined)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setDetailAnchor(undefined)
      queueMicrotask(() => {
        if (buttonRef.current?.isConnected) buttonRef.current.focus({ preventScroll: true })
      })
    }
    document.addEventListener('pointerdown', dismissIfOutside, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', dismissIfOutside)
    document.addEventListener('scroll', dismissIfOutside, true)
    return () => {
      active = false
      document.removeEventListener('pointerdown', dismissIfOutside, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', dismissIfOutside)
      document.removeEventListener('scroll', dismissIfOutside, true)
    }
  }, [detailOpen])

  const relativeText = formatRelativeMessageTimestamp(timestampMs, nowMs, locale)
  const fullDetail = formatMessageTimestampDetail(timestampMs, locale)
  const isoString = new Date(timestampMs).toISOString()
  const hint = cleanId ? t('message.time.dblclick-hint') : t('message.time.rightclick-hint')

  const triggerCopy = async (text: string, kind: CopyKind) => {
    try {
      await (onCopyText ?? writeTextToClipboard)(text)
      setCopiedKind(kind)
      if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = undefined
        setCopiedKind(undefined)
      }, COPIED_PULSE_MS)
    } catch {
      // Clipboard may be restricted; keep badge layout intact.
    }
  }

  const handleButtonKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu')) return
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    setHovered(false)
    setDetailAnchor({ x: rect.left, y: rect.bottom + 4 })
  }

  const badgeCopied = copiedKind === 'badge'
  const copyActions: readonly { readonly kind: 'time' | 'id'; readonly label: string; readonly value: string }[] = [
    {
      kind: 'time',
      label: copiedKind === 'time' ? t('message.time.copied-time') : t('message.time.copy-time'),
      value: fullDetail,
    },
    ...(cleanId
      ? [{
        kind: 'id' as const,
        label: copiedKind === 'id' ? t('message.time.copied-id') : t('message.time.copy-id'),
        value: cleanId,
      }]
      : []),
  ]

  return (
    <span className='cx-msg-timestamp-wrap'>
      <button
        ref={buttonRef}
        type='button'
        className='cx-msg-timestamp-btn'
        data-copied={badgeCopied ? 'true' : undefined}
        data-detail-open={detailOpen ? 'true' : undefined}
        data-message-id={cleanId}
        aria-label={badgeCopied ? t('message.time.copied-id') : `${relativeText} · ${fullDetail}`}
        aria-describedby={showTooltip ? tooltipId : undefined}
        aria-haspopup='dialog'
        aria-expanded={detailOpen}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setHovered(true)}
        onBlur={() => setHovered(false)}
        onKeyDown={handleButtonKeyDown}
        onDoubleClick={event => {
          event.preventDefault()
          event.stopPropagation()
          if (cleanId) void triggerCopy(cleanId, 'badge')
        }}
        onContextMenu={event => {
          if (event.shiftKey) return
          event.preventDefault()
          event.stopPropagation()
          setHovered(false)
          setDetailAnchor({ x: event.clientX, y: event.clientY })
        }}
      >
        <time dateTime={isoString} className='cx-msg-timestamp-label'>{relativeText}</time>
        {badgeCopied && (
          <span className='cx-msg-timestamp-copied' aria-hidden='true'>
            <SelectedCheck />
          </span>
        )}
      </button>

      {showTooltip && (
        <div
          ref={tooltipRef}
          id={tooltipId}
          role='tooltip'
          className='cx-msg-timestamp-tooltip'
          data-positioned={tooltipPos !== null ? 'true' : undefined}
          style={tooltipPos ? { left: `${tooltipPos.left}px`, top: `${tooltipPos.top}px` } : undefined}
        >
          <span className='cx-msg-timestamp-tooltip-exact'>{fullDetail}</span>
          {cleanId && <span className='cx-msg-timestamp-tooltip-id'>ID: {cleanId}</span>}
          <span className='cx-msg-timestamp-tooltip-hint'>{hint}</span>
        </div>
      )}

      {detailOpen && detailAnchor && (
        <div
          ref={popoverRef}
          role='dialog'
          tabIndex={-1}
          aria-label={t('message.time.detail-label')}
          className='cx-msg-timestamp-popover'
          data-positioned={detailPos !== null ? 'true' : undefined}
          style={{ left: `${detailPos?.left ?? detailAnchor.x}px`, top: `${detailPos?.top ?? detailAnchor.y}px` }}
          onContextMenu={event => event.preventDefault()}
        >
          <div className='cx-msg-timestamp-meta'>
            <div className='cx-msg-timestamp-row'>
              <span className='cx-msg-timestamp-key'>{t('message.time.exact')}</span>
              <span className='cx-msg-timestamp-val'>{fullDetail}</span>
            </div>
            <div className='cx-msg-timestamp-row'>
              <span className='cx-msg-timestamp-key'>{t('message.time.relative')}</span>
              <span className='cx-msg-timestamp-val'>{relativeText}</span>
            </div>
            {cleanId && (
              <div className='cx-msg-timestamp-row'>
                <span className='cx-msg-timestamp-key'>{t('message.time.message-id')}</span>
                <code className='cx-msg-timestamp-code'>{cleanId}</code>
              </div>
            )}
          </div>
          <div className='cx-context-menu-divider' role='separator' />
          {copyActions.map(action => (
            <button
              key={action.kind}
              type='button'
              className='cx-context-menu-item'
              data-copy-action={action.kind}
              onClick={() => void triggerCopy(action.value, action.kind)}
            >
              <span className='cx-context-menu-icon' aria-hidden='true'>
                {copiedKind === action.kind ? <SelectedCheck /> : <CopyIcon />}
              </span>
              <span className='cx-context-menu-label'>{action.label}</span>
            </button>
          ))}
        </div>
      )}
    </span>
  )
}
