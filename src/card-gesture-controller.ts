import {
  type CardGestureState,
  createIdleGestureState,
  gestureCancel,
  gestureLongPressTimer,
  gesturePointerDown,
  gesturePointerMove,
  type GesturePointerType,
  gesturePointerUp,
  shouldPreventTouchMove,
} from './card-gestures.js'

export type PointerLikeEvent = {
  readonly pointerId: number
  readonly pointerType: string
  readonly button: number
  readonly clientX: number
  readonly clientY: number
  readonly cancelable?: boolean
  readonly target?: EventTarget | null
  preventDefault(): void
}

export type TouchLikePoint = {
  readonly clientX: number
  readonly clientY: number
}

export type TouchLikeEvent = {
  readonly touches?: ArrayLike<TouchLikePoint>
  readonly changedTouches?: ArrayLike<TouchLikePoint>
  readonly cancelable: boolean
  preventDefault(): void
}

export type ContextMenuLikeEvent = {
  readonly clientX: number
  readonly clientY: number
  preventDefault(): void
}

export type CardGestureConfig = {
  readonly canDrag: boolean
  readonly isSwipedOpen: boolean
  readonly maxSwipeOffset: number
}

export type CardGestureCallbacks = {
  readonly onLongPressArmedChange: (armed: boolean) => void
  readonly onSwipeOffsetChange: (offset: number | null) => void
  readonly onSwipeOpenChange: (open: boolean) => void
  readonly onOpenMenu: (anchor: { readonly x: number; readonly y: number }) => void
  readonly onStartDrag: (input: { readonly pointerId: number; readonly x: number; readonly y: number }) => void
  readonly onSuppressClick: () => void
}

export type CardGestureController = {
  readonly handlePointerDown: (event: PointerLikeEvent) => void
  readonly handleContextMenu: (event: ContextMenuLikeEvent) => void
  readonly cancel: () => void
  readonly getState: () => CardGestureState
  readonly dispose: () => void
}

type TimerHandle = ReturnType<typeof setTimeout>

function normalizePointerType(raw: string): GesturePointerType {
  if (raw === 'touch') return 'touch'
  if (raw === 'pen') return 'pen'
  return 'mouse'
}

function isInsideActionControls(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false
  const closest = Reflect.get(target, 'closest')
  return typeof closest === 'function' && Boolean(closest.call(target, '.cx-row-actions'))
}

function firstTouchPoint(event: TouchLikeEvent): TouchLikePoint | undefined {
  if (event.touches && event.touches.length > 0) return event.touches[0]
  if (event.changedTouches && event.changedTouches.length > 0) return event.changedTouches[0]
  return undefined
}

/**
 * Owns real DOM listener attachment for a conversation card surface:
 * - Registers a persistent non-passive `touchmove` listener from mount so
 *   browsers honor `preventDefault()` for horizontal swipe and post-long-press
 *   vertical drag without latching `touch-action: pan-y` into `pointercancel`.
 * - Attaches `window` pointermove/pointerup/pointercancel/blur listeners on
 *   `pointerdown` so mouse drags or touch swipes that leave the card before
 *   crossing thresholds never drop events or leave stuck state.
 * - Suppresses competing touch-hold `contextmenu` events while a touch gesture
 *   is active so long-press-then-drag is never aborted prematurely.
 */
export function attachCardGestureController(input: {
  readonly surface: EventTarget
  readonly win: EventTarget
  readonly getConfig: () => CardGestureConfig
  readonly callbacks: CardGestureCallbacks
  readonly scheduleTimer?: (fn: () => void, ms: number) => TimerHandle
  readonly clearScheduledTimer?: (handle: TimerHandle) => void
}): CardGestureController {
  const {
    surface,
    win,
    getConfig,
    callbacks,
    scheduleTimer = (fn, ms) => setTimeout(fn, ms),
    clearScheduledTimer = handle => clearTimeout(handle),
  } = input

  let state: CardGestureState = createIdleGestureState()
  let timer: TimerHandle | undefined
  let windowBound = false
  let disposed = false

  const clearTimer = () => {
    if (timer !== undefined) {
      clearScheduledTimer(timer)
      timer = undefined
    }
  }

  const unbindWindow = () => {
    if (!windowBound) return
    windowBound = false
    win.removeEventListener('pointermove', onWindowPointerMove)
    win.removeEventListener('pointerup', onWindowPointerUp)
    win.removeEventListener('pointercancel', onWindowPointerCancel)
    win.removeEventListener('touchcancel', onWindowTouchCancel)
    win.removeEventListener('blur', onWindowBlur)
  }

  const bindWindow = () => {
    if (windowBound || disposed) return
    windowBound = true
    win.addEventListener('pointermove', onWindowPointerMove)
    win.addEventListener('pointerup', onWindowPointerUp)
    win.addEventListener('pointercancel', onWindowPointerCancel)
    win.addEventListener('touchcancel', onWindowTouchCancel)
    win.addEventListener('blur', onWindowBlur)
  }

  const cancel = () => {
    clearTimer()
    unbindWindow()
    const transition = gestureCancel(state)
    state = transition.state
    callbacks.onLongPressArmedChange(false)
    callbacks.onSwipeOffsetChange(null)
    if (transition.effect.kind === 'swipe-settle') {
      callbacks.onSwipeOpenChange(transition.effect.open)
      if (transition.effect.suppressClick) callbacks.onSuppressClick()
    }
  }

  const onTouchMove = (rawEvent: Event) => {
    const event = rawEvent as unknown as TouchLikeEvent
    const point = firstTouchPoint(event)
    if (!point) return
    if (shouldPreventTouchMove(state, point.clientX, point.clientY) && event.cancelable) {
      event.preventDefault()
    }
  }

  const onWindowPointerMove = (rawEvent: Event) => {
    if (state.phase === 'idle') {
      unbindWindow()
      return
    }
    const event = rawEvent as unknown as PointerLikeEvent
    const { canDrag } = getConfig()
    const transition = gesturePointerMove(state, {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      canDrag,
    })
    state = transition.state
    if (transition.effect.kind === 'cancel-timer') {
      clearTimer()
      callbacks.onLongPressArmedChange(false)
    } else if (transition.effect.kind === 'swipe-move') {
      if (transition.effect.cancelTimer) {
        clearTimer()
        callbacks.onLongPressArmedChange(false)
      }
      if (event.cancelable) event.preventDefault()
      callbacks.onSwipeOffsetChange(transition.effect.offset)
    } else if (transition.effect.kind === 'start-drag') {
      clearTimer()
      unbindWindow()
      callbacks.onLongPressArmedChange(false)
      callbacks.onSwipeOffsetChange(null)
      if (getConfig().isSwipedOpen) callbacks.onSwipeOpenChange(false)
      if (transition.effect.suppressClick) callbacks.onSuppressClick()
      state = createIdleGestureState()
      callbacks.onStartDrag({
        pointerId: event.pointerId,
        x: transition.effect.x,
        y: transition.effect.y,
      })
    }
  }

  const onWindowPointerUp = (rawEvent: Event) => {
    if (state.phase === 'idle') {
      unbindWindow()
      return
    }
    const event = rawEvent as unknown as PointerLikeEvent
    const transition = gesturePointerUp(state, { pointerId: event.pointerId })
    if (transition.state === state && transition.effect.kind === 'none') return
    state = transition.state
    clearTimer()
    unbindWindow()
    callbacks.onLongPressArmedChange(false)
    callbacks.onSwipeOffsetChange(null)
    if (transition.effect.kind === 'swipe-settle') {
      if (transition.effect.suppressClick) callbacks.onSuppressClick()
      callbacks.onSwipeOpenChange(transition.effect.open)
    } else if (transition.effect.kind === 'close-swipe') {
      if (transition.effect.suppressClick) callbacks.onSuppressClick()
      callbacks.onSwipeOpenChange(false)
    } else if (transition.effect.kind === 'open-menu') {
      if (transition.effect.suppressClick) callbacks.onSuppressClick()
      callbacks.onOpenMenu({ x: transition.effect.x, y: transition.effect.y })
    }
  }

  const onWindowPointerCancel = (rawEvent: Event) => {
    const event = rawEvent as unknown as PointerLikeEvent
    if (state.phase === 'idle') {
      unbindWindow()
      return
    }
    if ('pointerId' in state && state.pointerId !== event.pointerId) return
    cancel()
  }

  const onWindowTouchCancel = () => {
    if (state.phase === 'idle') return
    if (
      state.phase === 'pending-touch' || state.phase === 'swiping'
      || state.phase === 'long-press-armed' || state.phase === 'scrolling'
    ) {
      cancel()
    }
  }

  const onWindowBlur = () => {
    if (state.phase !== 'idle') cancel()
  }

  surface.addEventListener('touchmove', onTouchMove, { passive: false })

  const handlePointerDown = (event: PointerLikeEvent) => {
    if (disposed || isInsideActionControls(event.target)) return
    const config = getConfig()
    clearTimer()
    const transition = gesturePointerDown(state, {
      pointerId: event.pointerId,
      pointerType: normalizePointerType(event.pointerType),
      button: event.button,
      x: event.clientX,
      y: event.clientY,
      initialSwipeOffset: config.isSwipedOpen ? config.maxSwipeOffset : 0,
      maxSwipeOffset: config.maxSwipeOffset,
      canDrag: config.canDrag,
    })
    state = transition.state
    if (state.phase !== 'idle') bindWindow()
    if (transition.effect.kind === 'start-timer') {
      timer = scheduleTimer(() => {
        timer = undefined
        if (disposed) return
        const next = gestureLongPressTimer(state)
        state = next.state
        if (next.effect.kind === 'long-press-armed') {
          callbacks.onLongPressArmedChange(true)
        }
      }, transition.effect.delayMs)
    }
  }

  const handleContextMenu = (event: ContextMenuLikeEvent) => {
    event.preventDefault()
    // Suppress browser touch-hold contextmenu while a touch gesture is in progress
    // so stationary release opens the menu and post-hold movement starts sorting drag.
    if (
      state.phase === 'pending-touch'
      || state.phase === 'long-press-armed'
      || state.phase === 'swiping'
      || state.phase === 'dragging'
    ) {
      return
    }
    clearTimer()
    unbindWindow()
    callbacks.onLongPressArmedChange(false)
    state = createIdleGestureState()
    callbacks.onOpenMenu({ x: event.clientX, y: event.clientY })
  }

  const dispose = () => {
    if (disposed) return
    disposed = true
    clearTimer()
    unbindWindow()
    surface.removeEventListener('touchmove', onTouchMove)
    state = createIdleGestureState()
  }

  return {
    handlePointerDown,
    handleContextMenu,
    cancel,
    getState: () => state,
    dispose,
  }
}

/**
 * Owns window + container listeners for an active whole-card sort/cross-group drag.
 * Prevents native scroll via non-passive `touchmove` and always cleans up on
 * pointerup, pointercancel, touchcancel, Escape, blur, or unmount.
 */
export function attachListDragController(input: {
  readonly win: EventTarget
  readonly scrollContainer?: EventTarget | null
  readonly pointerId: number
  readonly onMove: (clientY: number, clientX?: number) => void
  readonly onCommit: () => void
  readonly onCancel: () => void
}): () => void {
  const { win, scrollContainer, pointerId, onMove, onCommit, onCancel } = input
  let active = true

  const cleanup = () => {
    if (!active) return
    active = false
    win.removeEventListener('pointermove', onPointerMove)
    win.removeEventListener('touchmove', onTouchMove)
    win.removeEventListener('pointerup', onPointerUp)
    win.removeEventListener('pointercancel', onPointerCancel)
    win.removeEventListener('touchcancel', onTouchCancel)
    win.removeEventListener('keydown', onKeyDown)
    win.removeEventListener('blur', onBlur)
    scrollContainer?.removeEventListener('touchmove', onTouchMove)
  }

  const onPointerMove = (rawEvent: Event) => {
    if (!active) return
    const event = rawEvent as unknown as PointerLikeEvent
    if (event.pointerId !== pointerId) return
    if (event.cancelable) event.preventDefault()
    onMove(event.clientY, event.clientX)
  }

  const onTouchMove = (rawEvent: Event) => {
    if (!active) return
    const event = rawEvent as unknown as TouchLikeEvent
    if (event.cancelable) event.preventDefault()
    const point = firstTouchPoint(event)
    if (point) onMove(point.clientY, point.clientX)
  }

  const onPointerUp = (rawEvent: Event) => {
    if (!active) return
    const event = rawEvent as unknown as PointerLikeEvent
    if (event.pointerId !== pointerId) return
    cleanup()
    onCommit()
  }

  const onPointerCancel = (rawEvent: Event) => {
    if (!active) return
    const event = rawEvent as unknown as PointerLikeEvent
    if (event.pointerId !== pointerId) return
    cleanup()
    onCancel()
  }

  const onTouchCancel = () => {
    if (!active) return
    cleanup()
    onCancel()
  }

  const onKeyDown = (rawEvent: Event) => {
    if (!active) return
    const event = rawEvent as KeyboardEvent
    if (event.key !== 'Escape') return
    event.preventDefault()
    cleanup()
    onCancel()
  }

  const onBlur = () => {
    if (!active) return
    cleanup()
    onCancel()
  }

  win.addEventListener('pointermove', onPointerMove, { passive: false })
  win.addEventListener('touchmove', onTouchMove, { passive: false })
  win.addEventListener('pointerup', onPointerUp)
  win.addEventListener('pointercancel', onPointerCancel)
  win.addEventListener('touchcancel', onTouchCancel)
  win.addEventListener('keydown', onKeyDown)
  win.addEventListener('blur', onBlur)
  scrollContainer?.addEventListener('touchmove', onTouchMove, { passive: false })

  return cleanup
}
