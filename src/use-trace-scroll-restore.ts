import { type RefObject, useEffect, useLayoutEffect, useRef } from 'cordisx/react'

export const TRACE_SCROLL_AT_BOTTOM_THRESHOLD_PX = 24
export const CHAT_LOG_STICK_BOTTOM_THRESHOLD_PX = 96

export type ScrollElementLike = {
  scrollTop: number
  readonly scrollHeight: number
  readonly clientHeight: number
}

export type ChatScrollSnapshot = {
  readonly scrollTop: number
  readonly scrollHeight: number
  readonly clientHeight: number
  readonly atBottom: boolean
}

export type RestoredScrollTarget = {
  readonly scrollTop: number
  readonly stickBottom: boolean
}

/** Capture the message list scroll position and bottom-stick state before Trace opens. */
export function captureChatScrollSnapshot(
  el: ScrollElementLike | null | undefined,
  stickBottom: boolean,
): ChatScrollSnapshot | undefined {
  if (!el) return undefined
  const scrollTop = Math.max(0, el.scrollTop)
  const scrollHeight = Math.max(0, el.scrollHeight)
  const clientHeight = Math.max(0, el.clientHeight)
  const maxScrollTop = Math.max(0, scrollHeight - clientHeight)
  const distanceFromBottom = Math.max(0, maxScrollTop - scrollTop)
  const hasLayout = scrollHeight > 0 || clientHeight > 0
  const atBottom = hasLayout
    ? distanceFromBottom <= TRACE_SCROLL_AT_BOTTOM_THRESHOLD_PX
      || (stickBottom && distanceFromBottom < CHAT_LOG_STICK_BOTTOM_THRESHOLD_PX)
    : stickBottom
  return {
    scrollTop,
    scrollHeight,
    clientHeight,
    atBottom,
  }
}

/** Resolve the target scrollTop and stickBottom state when restoring a saved snapshot. */
export function computeRestoredScrollTarget(
  el: ScrollElementLike,
  snapshot: ChatScrollSnapshot,
): RestoredScrollTarget {
  const scrollHeight = Math.max(0, el.scrollHeight)
  const clientHeight = Math.max(0, el.clientHeight)
  const maxScrollTop = Math.max(0, scrollHeight - clientHeight)
  if (snapshot.atBottom) {
    return {
      scrollTop: scrollHeight,
      stickBottom: true,
    }
  }
  return {
    scrollTop: Math.min(maxScrollTop, Math.max(0, snapshot.scrollTop)),
    stickBottom: false,
  }
}

/** Apply a saved scroll snapshot to the chat log element and synchronize stickBottom. */
export function applyChatScrollSnapshot(
  el: ScrollElementLike,
  snapshot: ChatScrollSnapshot,
  stickBottomRef: { current: boolean },
  options?: { readonly onlyIfDrifted?: boolean },
): RestoredScrollTarget {
  const target = computeRestoredScrollTarget(el, snapshot)
  stickBottomRef.current = target.stickBottom
  if (options?.onlyIfDrifted) {
    const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
    const expectedScrollTop = target.stickBottom ? maxScrollTop : target.scrollTop
    if (Math.abs(el.scrollTop - expectedScrollTop) <= 0.5) {
      return target
    }
  }
  el.scrollTop = target.scrollTop
  return target
}

/** Stateful coordinator for Trace open/close scroll capture, skip-on-jump, and session resets. */
export function createTraceScrollRestoreState(initialSessionKey: string) {
  let sessionKey = initialSessionKey
  let savedSnapshot: ChatScrollSnapshot | undefined
  let activeRestoreSnapshot: ChatScrollSnapshot | undefined
  let skipNextRestore = false
  let restoring = false

  return {
    getSessionKey: () => sessionKey,
    getSavedSnapshot: () => savedSnapshot,
    isRestoring: () => restoring,
    isScrollGuarded: (traceOpen: boolean) => traceOpen || restoring,

    resetForSession(nextSessionKey: string): boolean {
      if (sessionKey === nextSessionKey) return false
      sessionKey = nextSessionKey
      savedSnapshot = undefined
      activeRestoreSnapshot = undefined
      skipNextRestore = false
      restoring = false
      return true
    },

    captureBeforeOpen(
      el: ScrollElementLike | null | undefined,
      stickBottom: boolean,
    ): ChatScrollSnapshot | undefined {
      const wasRestoring = restoring
      const inFlightSnapshot = activeRestoreSnapshot
      restoring = false
      activeRestoreSnapshot = undefined
      skipNextRestore = false
      if (!el) return undefined
      const nextSnapshot = captureChatScrollSnapshot(el, stickBottom)
      if (
        wasRestoring
        && inFlightSnapshot
        && nextSnapshot
        && el.scrollHeight <= el.clientHeight
        && inFlightSnapshot.scrollHeight > inFlightSnapshot.clientHeight
      ) {
        savedSnapshot = inFlightSnapshot
        return savedSnapshot
      }
      savedSnapshot = nextSnapshot
      return savedSnapshot
    },

    markSkipNextRestore(): void {
      skipNextRestore = true
      savedSnapshot = undefined
      activeRestoreSnapshot = undefined
      restoring = false
    },

    beginCloseRestore(): ChatScrollSnapshot | undefined {
      if (skipNextRestore) {
        skipNextRestore = false
        savedSnapshot = undefined
        activeRestoreSnapshot = undefined
        restoring = false
        return undefined
      }
      const snapshot = savedSnapshot
      savedSnapshot = undefined
      if (!snapshot) {
        activeRestoreSnapshot = undefined
        restoring = false
        return undefined
      }
      activeRestoreSnapshot = snapshot
      restoring = true
      return snapshot
    },

    finishRestore(): void {
      restoring = false
      activeRestoreSnapshot = undefined
    },
  }
}

export type UseTraceScrollRestoreInput = {
  readonly sessionKey: string
  readonly traceOpen: boolean
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly stickBottom: { current: boolean }
  readonly live?: () => boolean
}

/** Preserve and restore the message list scroll position across Trace Analysis panel toggles. */
export function useTraceScrollRestore({
  sessionKey,
  traceOpen,
  logRef,
  stickBottom,
  live,
}: UseTraceScrollRestoreInput) {
  const stateRef = useRef<ReturnType<typeof createTraceScrollRestoreState> | undefined>(undefined)
  if (!stateRef.current) {
    stateRef.current = createTraceScrollRestoreState(sessionKey)
  }
  const wasOpenRef = useRef(traceOpen)
  const traceOpenRef = useRef(traceOpen)
  traceOpenRef.current = traceOpen
  const settleCleanupRef = useRef<(() => void) | undefined>(undefined)

  const cancelPendingSettle = () => {
    settleCleanupRef.current?.()
    settleCleanupRef.current = undefined
    stateRef.current?.finishRestore()
  }

  useEffect(() => () => {
    cancelPendingSettle()
  }, [])

  useLayoutEffect(() => {
    const state = stateRef.current
    if (!state) return
    if (state.resetForSession(sessionKey)) {
      cancelPendingSettle()
      wasOpenRef.current = traceOpen
      return
    }

    const wasOpen = wasOpenRef.current
    wasOpenRef.current = traceOpen

    if (!wasOpen && traceOpen) {
      cancelPendingSettle()
      return
    }

    if (wasOpen && !traceOpen) {
      cancelPendingSettle()
      const snapshot = state.beginCloseRestore()
      const el = logRef.current
      if (!snapshot || !el) {
        state.finishRestore()
        return
      }

      applyChatScrollSnapshot(el, snapshot, stickBottom)

      let cancelled = false
      const activeSessionKey = sessionKey
      const cancelOnUserScroll = () => {
        cancelled = true
        cancelPendingSettle()
      }
      el.addEventListener('wheel', cancelOnUserScroll, { passive: true })
      el.addEventListener('pointerdown', cancelOnUserScroll, { passive: true })
      el.addEventListener('touchstart', cancelOnUserScroll, { passive: true })
      el.addEventListener('keydown', cancelOnUserScroll, { passive: true })

      const rafId = typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => {
          if (cancelled) return
          if (
            state.getSessionKey() === activeSessionKey
            && !traceOpenRef.current
            && (!live || live())
            && logRef.current === el
          ) {
            applyChatScrollSnapshot(el, snapshot, stickBottom, { onlyIfDrifted: true })
          }
          cancelPendingSettle()
        })
        : undefined

      settleCleanupRef.current = () => {
        cancelled = true
        if (rafId !== undefined && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId)
        }
        el.removeEventListener('wheel', cancelOnUserScroll)
        el.removeEventListener('pointerdown', cancelOnUserScroll)
        el.removeEventListener('touchstart', cancelOnUserScroll)
        el.removeEventListener('keydown', cancelOnUserScroll)
      }

      if (rafId === undefined) {
        cancelPendingSettle()
      }
    }
  }, [sessionKey, traceOpen])

  const captureBeforeOpen = () => {
    const state = stateRef.current
    if (!state) return
    const wasRestoring = state.isRestoring()
    if (wasRestoring) {
      settleCleanupRef.current?.()
      settleCleanupRef.current = undefined
    }
    state.captureBeforeOpen(logRef.current, stickBottom.current)
  }

  const skipNextRestore = () => {
    cancelPendingSettle()
    stateRef.current?.markSkipNextRestore()
  }

  const isScrollRestoreActive = () => stateRef.current?.isScrollGuarded(traceOpenRef.current) ?? traceOpenRef.current

  const handleScrollStickChange = (stick: boolean) => {
    if (isScrollRestoreActive()) return
    stickBottom.current = stick
  }

  return {
    captureBeforeOpen,
    skipNextRestore,
    isScrollRestoreActive,
    handleScrollStickChange,
  }
}
