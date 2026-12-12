import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import type { ScrollElementLike } from './use-trace-scroll-restore.js'

/** Show the floating scroll-to-bottom button when scrolled farther than this distance above the bottom. */
export const SCROLL_TO_BOTTOM_THRESHOLD_PX = 120

const SCROLL_TO_BOTTOM_ARRIVED_PX = 24
const SCROLL_TO_BOTTOM_LOCK_TIMEOUT_MS = 900

export type ScrollableLogElement = ScrollElementLike & {
  scrollTo?: (options: ScrollToOptions) => void
}

/** Compute non-negative distance (in px) from the bottom of a scroll container. */
export function computeDistanceFromBottom(el: ScrollElementLike | null | undefined): number {
  if (!el) return 0
  const scrollHeight = Math.max(0, el.scrollHeight)
  const clientHeight = Math.max(0, el.clientHeight)
  const scrollTop = Math.max(0, el.scrollTop)
  return Math.max(0, scrollHeight - scrollTop - clientHeight)
}

/** Return true when the message list is scrolled far enough above the bottom to offer a jump-to-bottom control. */
export function shouldShowScrollToBottom(
  el: ScrollElementLike | null | undefined,
  thresholdPx = SCROLL_TO_BOTTOM_THRESHOLD_PX,
): boolean {
  return computeDistanceFromBottom(el) > thresholdPx
}

/** Scroll the chat log to the bottom, honoring prefers-reduced-motion and falling back cleanly when scrollTo is absent. */
export function scrollChatLogToBottom(el: ScrollableLogElement): void {
  const reduceMotion = typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (!reduceMotion && typeof el.scrollTo === 'function') {
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  } else {
    el.scrollTop = el.scrollHeight
  }
}

/**
 * Track whether the chat log is scrolled away from the bottom and provide a smooth scroll-to-bottom controller
 * that stays synchronized across user scroll, streaming updates, resizes, and Trace panel toggles.
 */
export function useChatScrollToBottom(input: {
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly stickBottom: { current: boolean }
  readonly active: boolean
  readonly hasNewerTurns?: boolean
  readonly onReturnToLatest?: () => void
  readonly syncKey: string
  readonly isScrollRestoreActive: () => boolean
}) {
  const { logRef, stickBottom, active, hasNewerTurns = false, onReturnToLatest, syncKey, isScrollRestoreActive } = input
  const [visible, setVisible] = useState(false)
  const scrollingToBottomRef = useRef(false)
  const hasNewerRef = useRef(hasNewerTurns)
  hasNewerRef.current = hasNewerTurns
  const onReturnToLatestRef = useRef(onReturnToLatest)
  onReturnToLatestRef.current = onReturnToLatest
  const lockTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const clearScrollLock = () => {
    scrollingToBottomRef.current = false
    if (lockTimerRef.current !== undefined) {
      clearTimeout(lockTimerRef.current)
      lockTimerRef.current = undefined
    }
  }

  const syncFromElement = (el: ScrollElementLike | null | undefined) => {
    if (!active || !el) {
      setVisible(false)
      return
    }
    const distance = computeDistanceFromBottom(el)
    if (scrollingToBottomRef.current) {
      if (distance <= SCROLL_TO_BOTTOM_ARRIVED_PX) {
        clearScrollLock()
      }
      stickBottom.current = true
      setVisible(false)
      return
    }
    const next = hasNewerRef.current || distance > SCROLL_TO_BOTTOM_THRESHOLD_PX
    setVisible(prev => (prev === next ? prev : next))
  }

  useEffect(() => () => {
    clearScrollLock()
  }, [])

  useEffect(() => {
    if (!active) {
      clearScrollLock()
      setVisible(false)
      return
    }
    const el = logRef.current
    if (!el) return
    const onScroll = () => {
      if (scrollingToBottomRef.current) {
        if (computeDistanceFromBottom(el) <= SCROLL_TO_BOTTOM_ARRIVED_PX) {
          clearScrollLock()
        }
        stickBottom.current = true
        setVisible(false)
        return
      }
      if (!isScrollRestoreActive()) {
        syncFromElement(el)
      }
    }
    const cancelOnUserInteract = () => {
      if (!scrollingToBottomRef.current) return
      clearScrollLock()
      syncFromElement(el)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('wheel', cancelOnUserInteract, { passive: true })
    el.addEventListener('pointerdown', cancelOnUserInteract, { passive: true })
    el.addEventListener('touchstart', cancelOnUserInteract, { passive: true })
    el.addEventListener('keydown', cancelOnUserInteract, { passive: true })

    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (!isScrollRestoreActive()) syncFromElement(el)
      })
      observer.observe(el)
    }

    return () => {
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', cancelOnUserInteract)
      el.removeEventListener('pointerdown', cancelOnUserInteract)
      el.removeEventListener('touchstart', cancelOnUserInteract)
      el.removeEventListener('keydown', cancelOnUserInteract)
      observer?.disconnect()
    }
  }, [active, logRef])

  useLayoutEffect(() => {
    if (!active) {
      setVisible(false)
      return
    }
    const el = logRef.current
    if (!el) return
    syncFromElement(el)
    if (typeof requestAnimationFrame === 'function') {
      const rafId = requestAnimationFrame(() => {
        if (logRef.current === el) syncFromElement(el)
      })
      return () => {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
      }
    }
    return undefined
  }, [active, syncKey, hasNewerTurns])

  const scrollToBottom = () => {
    const el = logRef.current
    if (!el) return
    stickBottom.current = true
    setVisible(false)
    clearScrollLock()
    if (hasNewerRef.current && onReturnToLatestRef.current) {
      onReturnToLatestRef.current()
      return
    }
    const reduceMotion = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (!reduceMotion && typeof el.scrollTo === 'function') {
      scrollingToBottomRef.current = true
      lockTimerRef.current = setTimeout(() => {
        scrollingToBottomRef.current = false
        lockTimerRef.current = undefined
        if (logRef.current) syncFromElement(logRef.current)
      }, SCROLL_TO_BOTTOM_LOCK_TIMEOUT_MS)
    }
    scrollChatLogToBottom(el)
  }

  return {
    visible,
    scrollToBottom,
  }
}

/** Floating circular down-arrow control anchored at the bottom center of the visible message viewport. */
export function ChatScrollToBottomButton({
  t,
  visible,
  onClick,
}: {
  readonly t: Copy
  readonly visible: boolean
  readonly onClick: () => void
}) {
  if (!visible) return null
  const label = t('history.scroll.bottom')
  return (
    <div className='cx-scroll-bottom-wrap'>
      <button
        type='button'
        className='cx-scroll-bottom-btn'
        aria-label={label}
        title={label}
        onClick={onClick}
      >
        <svg
          className='cx-scroll-bottom-icon'
          width='16'
          height='16'
          viewBox='0 0 16 16'
          fill='none'
          aria-hidden='true'
        >
          <path
            d='M8 3.25V12.25M4.25 8.75L8 12.5L11.75 8.75'
            stroke='currentColor'
            strokeWidth='1.65'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        </svg>
      </button>
    </div>
  )
}
