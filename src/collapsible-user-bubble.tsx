import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'cordisx/react'
import type { Copy } from './locales.js'
import { ChevronDownIcon, ChevronUpIcon, FullscreenIcon } from './message-action-icons.js'
import './message-bubble-collapse.css'

export const USER_BUBBLE_COLLAPSE_THRESHOLD_PX = 280
export const USER_BUBBLE_COLLAPSE_THRESHOLD_MOBILE_PX = 240
export const USER_BUBBLE_MOBILE_BREAKPOINT_PX = 640

const INTERACTIVE_DOUBLE_CLICK_SELECTOR =
  'a, button, input, textarea, select, summary, [role="button"], [role="link"], .cx-sent-quote-chip, .cx-envelope-detail-trigger, .cx-user-bubble-footer'

/** True when measured user bubble content height warrants collapsing behind a reveal toggle. */
export function shouldCollapseUserBubble(
  contentHeight: number,
  thresholdPx = USER_BUBBLE_COLLAPSE_THRESHOLD_PX,
): boolean {
  return Number.isFinite(contentHeight) && contentHeight > thresholdPx
}

/** Resolve responsive collapse threshold matching `message-bubble-collapse.css` breakpoint. */
export function resolveUserBubbleCollapseThreshold(viewportWidth?: number): number {
  if (typeof viewportWidth === 'number' && Number.isFinite(viewportWidth)) {
    return viewportWidth <= USER_BUBBLE_MOBILE_BREAKPOINT_PX
      ? USER_BUBBLE_COLLAPSE_THRESHOLD_MOBILE_PX
      : USER_BUBBLE_COLLAPSE_THRESHOLD_PX
  }
  if (typeof window !== 'undefined' && Number.isFinite(window.innerWidth)) {
    return window.innerWidth <= USER_BUBBLE_MOBILE_BREAKPOINT_PX
      ? USER_BUBBLE_COLLAPSE_THRESHOLD_MOBILE_PX
      : USER_BUBBLE_COLLAPSE_THRESHOLD_PX
  }
  return USER_BUBBLE_COLLAPSE_THRESHOLD_PX
}

/** True when a double-click inside a user bubble should open the fullscreen reader instead of activating a control. */
export function shouldOpenFullscreenFromDoubleClick(
  target: EventTarget | null,
  multiSelectActive: boolean,
): boolean {
  if (multiSelectActive) return false
  if (target && typeof target === 'object' && 'closest' in target && typeof target.closest === 'function') {
    if (target.closest(INTERACTIVE_DOUBLE_CLICK_SELECTOR)) return false
  }
  return true
}

function clearTransientSelection(): void {
  if (typeof window === 'undefined' || typeof window.getSelection !== 'function') return
  try {
    window.getSelection()?.removeAllRanges()
  } catch {
    // Ignore selection clearing errors on detached nodes.
  }
}

export type CollapsibleUserBubbleProps = {
  readonly messageId: string
  readonly expanded: boolean
  readonly onToggleExpanded: (nextExpanded: boolean) => void
  readonly autoExpand?: boolean
  readonly onOpenFullscreen?: (returnFocusEl: HTMLElement | null) => void
  readonly multiSelectActive?: boolean
  readonly t: Copy
  readonly children: ReactNode
}

/**
 * Clamps overly tall user message bubbles with a seamless bottom mask gradient,
 * persistent per-message expand/collapse state, and double-click / button fullscreen reading.
 */
export function CollapsibleUserBubble({
  messageId,
  expanded,
  onToggleExpanded,
  autoExpand = false,
  onOpenFullscreen,
  multiSelectActive = false,
  t,
  children,
}: CollapsibleUserBubbleProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [overflowing, setOverflowing] = useState(false)

  useLayoutEffect(() => {
    const el = contentRef.current
    if (!el) return
    const measure = () => {
      const threshold = resolveUserBubbleCollapseThreshold()
      setOverflowing(shouldCollapseUserBubble(el.scrollHeight, threshold))
    }
    measure()
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      return () => observer.disconnect()
    }
    return undefined
  }, [messageId, children])

  useEffect(() => {
    if (autoExpand && overflowing && !expanded) {
      onToggleExpanded(true)
    }
  }, [autoExpand, expanded, onToggleExpanded, overflowing])

  const collapsed = overflowing && !expanded

  const handleToggle = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    const next = !expanded
    onToggleExpanded(next)
    if (!next && rootRef.current) {
      const rootEl = rootRef.current
      const scrollParent = rootEl.closest('.cx-chat-log')
      const rootRect = rootEl.getBoundingClientRect()
      const parentTop = scrollParent ? scrollParent.getBoundingClientRect().top : 0
      if (rootRect.top < parentTop) {
        rootEl.scrollIntoView?.({ block: 'nearest' })
      }
    }
  }

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!onOpenFullscreen) return
    if (!shouldOpenFullscreenFromDoubleClick(event.target, multiSelectActive)) return
    event.stopPropagation()
    clearTransientSelection()
    onOpenFullscreen(event.currentTarget)
  }

  return (
    <div
      ref={rootRef}
      className='cx-user-bubble-collapsible'
      data-message-id={messageId}
      data-overflowing={overflowing ? 'true' : undefined}
      data-collapsed={collapsed ? 'true' : undefined}
      onDoubleClick={onOpenFullscreen ? handleDoubleClick : undefined}
    >
      <div ref={contentRef} className='cx-user-bubble-body'>
        {children}
      </div>
      {overflowing && (
        <div className='cx-user-bubble-footer'>
          <button
            type='button'
            className='cx-user-bubble-toggle'
            data-action={expanded ? 'collapse-user-bubble' : 'expand-user-bubble'}
            aria-expanded={expanded}
            onClick={handleToggle}
          >
            {expanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
            <span>{expanded ? t('message.collapse') : t('message.expand')}</span>
          </button>
          {onOpenFullscreen && (
            <button
              type='button'
              className='cx-user-bubble-fullscreen-btn'
              data-action='fullscreen-user-bubble'
              aria-label={t('message.fullscreen')}
              title={t('message.fullscreen')}
              onClick={event => {
                event.stopPropagation()
                onOpenFullscreen(event.currentTarget)
              }}
            >
              <FullscreenIcon />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
