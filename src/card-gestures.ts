/** Pure pointer and touch gesture arbitration for conversation cards. */

export const MOUSE_DRAG_THRESHOLD_PX = 6
export const TOUCH_SCROLL_SLOP_PX = 10
export const TOUCH_SWIPE_SLOP_PX = 12
export const LONG_PRESS_MS = 420
export const LONG_PRESS_MOVE_TOLERANCE_PX = 8
export const LONG_PRESS_DRAG_THRESHOLD_PX = 8
export const SWIPE_OPEN_THRESHOLD_PX = 40

export type GesturePointerType = 'mouse' | 'pen' | 'touch'

export type CardGestureState =
  | { readonly phase: 'idle' }
  | {
    readonly phase: 'pending-mouse'
    readonly pointerId: number
    readonly startX: number
    readonly startY: number
  }
  | {
    readonly phase: 'pending-touch'
    readonly pointerId: number
    readonly startX: number
    readonly startY: number
    readonly initialSwipeOffset: number
    readonly maxSwipeOffset: number
  }
  | {
    readonly phase: 'scrolling'
    readonly pointerId: number
  }
  | {
    readonly phase: 'swiping'
    readonly pointerId: number
    readonly startX: number
    readonly initialSwipeOffset: number
    readonly maxSwipeOffset: number
    readonly currentOffset: number
  }
  | {
    readonly phase: 'long-press-armed'
    readonly pointerId: number
    readonly anchorX: number
    readonly anchorY: number
  }
  | {
    readonly phase: 'dragging'
    readonly pointerId: number
  }

export type CardGestureEffect =
  | { readonly kind: 'none' }
  | { readonly kind: 'start-timer'; readonly delayMs: number }
  | { readonly kind: 'cancel-timer' }
  | { readonly kind: 'swipe-move'; readonly offset: number; readonly cancelTimer?: boolean }
  | { readonly kind: 'swipe-settle'; readonly open: boolean; readonly suppressClick: boolean }
  | { readonly kind: 'long-press-armed' }
  | { readonly kind: 'open-menu'; readonly x: number; readonly y: number; readonly suppressClick: boolean }
  | { readonly kind: 'start-drag'; readonly x: number; readonly y: number; readonly suppressClick: boolean }
  | { readonly kind: 'close-swipe'; readonly suppressClick: boolean }
  | { readonly kind: 'allow-click'; readonly cancelTimer?: boolean }

export type GestureTransition = {
  readonly state: CardGestureState
  readonly effect: CardGestureEffect
}

export function createIdleGestureState(): CardGestureState {
  return { phase: 'idle' }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function gesturePointerDown(
  state: CardGestureState,
  input: {
    readonly pointerId: number
    readonly pointerType: GesturePointerType
    readonly button: number
    readonly x: number
    readonly y: number
    readonly initialSwipeOffset: number
    readonly maxSwipeOffset: number
    readonly canDrag: boolean
  },
): GestureTransition {
  if (state.phase !== 'idle') return { state, effect: { kind: 'none' } }
  if (input.pointerType === 'touch') {
    return {
      state: {
        phase: 'pending-touch',
        pointerId: input.pointerId,
        startX: input.x,
        startY: input.y,
        initialSwipeOffset: clamp(input.initialSwipeOffset, 0, input.maxSwipeOffset),
        maxSwipeOffset: Math.max(0, input.maxSwipeOffset),
      },
      effect: { kind: 'start-timer', delayMs: LONG_PRESS_MS },
    }
  }
  if (input.button !== 0 || !input.canDrag) {
    return { state, effect: { kind: 'none' } }
  }
  return {
    state: {
      phase: 'pending-mouse',
      pointerId: input.pointerId,
      startX: input.x,
      startY: input.y,
    },
    effect: { kind: 'none' },
  }
}

export function gesturePointerMove(
  state: CardGestureState,
  input: {
    readonly pointerId: number
    readonly x: number
    readonly y: number
    readonly canDrag: boolean
  },
): GestureTransition {
  if (state.phase === 'idle' || state.pointerId !== input.pointerId) {
    return { state, effect: { kind: 'none' } }
  }
  if (state.phase === 'scrolling' || state.phase === 'dragging') {
    return { state, effect: { kind: 'none' } }
  }

  if (state.phase === 'pending-mouse') {
    const distance = Math.hypot(input.x - state.startX, input.y - state.startY)
    if (distance < MOUSE_DRAG_THRESHOLD_PX || !input.canDrag) {
      return { state, effect: { kind: 'none' } }
    }
    return {
      state: { phase: 'dragging', pointerId: state.pointerId },
      effect: { kind: 'start-drag', x: input.x, y: input.y, suppressClick: true },
    }
  }

  if (state.phase === 'pending-touch') {
    const dx = input.x - state.startX
    const dy = input.y - state.startY
    const absX = Math.abs(dx)
    const absY = Math.abs(dy)

    // Prioritize vertical scrolling whenever vertical movement dominates.
    if (absY >= TOUCH_SCROLL_SLOP_PX && absY > absX * 1.15) {
      return {
        state: { phase: 'scrolling', pointerId: state.pointerId },
        effect: { kind: 'cancel-timer' },
      }
    }

    // Horizontal left swipe reveals trailing actions; right swipe closes an open tray.
    const wantsOpen = dx < 0 && state.maxSwipeOffset > 0
    const wantsClose = dx > 0 && state.initialSwipeOffset > 0
    if (absX >= TOUCH_SWIPE_SLOP_PX && absX > absY * 1.25 && (wantsOpen || wantsClose)) {
      const offset = clamp(state.initialSwipeOffset - dx, 0, state.maxSwipeOffset)
      return {
        state: {
          phase: 'swiping',
          pointerId: state.pointerId,
          startX: state.startX,
          initialSwipeOffset: state.initialSwipeOffset,
          maxSwipeOffset: state.maxSwipeOffset,
          currentOffset: offset,
        },
        effect: { kind: 'swipe-move', offset, cancelTimer: true },
      }
    }

    // Drift beyond long-press tolerance without clear horizontal swipe cancels long-press arming.
    if (Math.hypot(dx, dy) > LONG_PRESS_MOVE_TOLERANCE_PX && absY > absX) {
      return {
        state: { phase: 'scrolling', pointerId: state.pointerId },
        effect: { kind: 'cancel-timer' },
      }
    }
    return { state, effect: { kind: 'none' } }
  }

  if (state.phase === 'swiping') {
    const dx = input.x - state.startX
    const offset = clamp(state.initialSwipeOffset - dx, 0, state.maxSwipeOffset)
    return {
      state: { ...state, currentOffset: offset },
      effect: { kind: 'swipe-move', offset },
    }
  }

  // phase === 'long-press-armed'
  const distance = Math.hypot(input.x - state.anchorX, input.y - state.anchorY)
  if (distance >= LONG_PRESS_DRAG_THRESHOLD_PX && input.canDrag) {
    return {
      state: { phase: 'dragging', pointerId: state.pointerId },
      effect: { kind: 'start-drag', x: input.x, y: input.y, suppressClick: true },
    }
  }
  return { state, effect: { kind: 'none' } }
}

export function gestureLongPressTimer(state: CardGestureState): GestureTransition {
  if (state.phase !== 'pending-touch') return { state, effect: { kind: 'none' } }
  return {
    state: {
      phase: 'long-press-armed',
      pointerId: state.pointerId,
      anchorX: state.startX,
      anchorY: state.startY,
    },
    effect: { kind: 'long-press-armed' },
  }
}

export function gesturePointerUp(
  state: CardGestureState,
  input: { readonly pointerId: number },
): GestureTransition {
  if (state.phase === 'idle' || state.pointerId !== input.pointerId) {
    return { state, effect: { kind: 'none' } }
  }
  if (state.phase === 'pending-mouse') {
    return { state: createIdleGestureState(), effect: { kind: 'allow-click' } }
  }
  if (state.phase === 'pending-touch') {
    if (state.initialSwipeOffset > 0) {
      return { state: createIdleGestureState(), effect: { kind: 'close-swipe', suppressClick: true } }
    }
    return { state: createIdleGestureState(), effect: { kind: 'allow-click', cancelTimer: true } }
  }
  if (state.phase === 'scrolling') {
    return { state: createIdleGestureState(), effect: { kind: 'none' } }
  }
  if (state.phase === 'swiping') {
    // Snap strictly to open or closed; never trigger archive or pin automatically on swipe release.
    const threshold = Math.min(SWIPE_OPEN_THRESHOLD_PX, state.maxSwipeOffset * 0.45)
    const open = state.maxSwipeOffset > 0 && state.currentOffset >= threshold
    return {
      state: createIdleGestureState(),
      effect: { kind: 'swipe-settle', open, suppressClick: true },
    }
  }
  if (state.phase === 'long-press-armed') {
    return {
      state: createIdleGestureState(),
      effect: { kind: 'open-menu', x: state.anchorX, y: state.anchorY, suppressClick: true },
    }
  }
  return { state: createIdleGestureState(), effect: { kind: 'none' } }
}

export function gestureCancel(state: CardGestureState): GestureTransition {
  if (state.phase === 'idle') return { state, effect: { kind: 'none' } }
  if (state.phase === 'swiping') {
    return {
      state: createIdleGestureState(),
      effect: { kind: 'swipe-settle', open: state.initialSwipeOffset > 0, suppressClick: true },
    }
  }
  return {
    state: createIdleGestureState(),
    effect: state.phase === 'pending-touch' ? { kind: 'cancel-timer' } : { kind: 'none' },
  }
}

/**
 * Decide synchronously during a non-passive `touchmove` whether native browser
 * scrolling must be prevented so swiping or post-long-press vertical drag does
 * not get hijacked into a scroll and cancelled via `pointercancel`.
 */
export function shouldPreventTouchMove(
  state: CardGestureState,
  x: number,
  y: number,
): boolean {
  if (state.phase === 'swiping' || state.phase === 'long-press-armed' || state.phase === 'dragging') {
    return true
  }
  if (state.phase !== 'pending-touch') return false
  const dx = x - state.startX
  const dy = y - state.startY
  const absX = Math.abs(dx)
  const absY = Math.abs(dy)
  if (absY >= TOUCH_SCROLL_SLOP_PX && absY > absX * 1.15) return false
  const wantsOpen = dx < 0 && state.maxSwipeOffset > 0
  const wantsClose = dx > 0 && state.initialSwipeOffset > 0
  return absX >= TOUCH_SWIPE_SLOP_PX && absX > absY * 1.25 && (wantsOpen || wantsClose)
}

export type DropCardMetric = {
  readonly sectionId: string
  readonly cardIndex: number
  readonly top: number
  readonly bottom: number
}

export type DropSectionMetric = {
  readonly sectionId: string
  readonly top: number
  readonly bottom: number
  readonly itemCount: number
}

export type DropTarget = {
  readonly sectionId: string
  readonly index: number
}

/** Deterministically resolve the insertion section and index from pointer Y and measured bounds. */
export function computeDropTarget(
  pointerY: number,
  sections: readonly DropSectionMetric[],
  cards: readonly DropCardMetric[],
): DropTarget | null {
  if (sections.length === 0) return null
  let matchedSection = sections.find(section => pointerY >= section.top && pointerY <= section.bottom)
  if (!matchedSection) {
    if (pointerY < sections[0]!.top) matchedSection = sections[0]!
    else matchedSection = sections[sections.length - 1]!
  }

  const sectionCards = cards
    .filter(card => card.sectionId === matchedSection.sectionId)
    .sort((a, b) => a.cardIndex - b.cardIndex)

  if (sectionCards.length === 0) {
    return { sectionId: matchedSection.sectionId, index: 0 }
  }

  for (const card of sectionCards) {
    const midpoint = (card.top + card.bottom) / 2
    if (pointerY < midpoint) {
      return { sectionId: matchedSection.sectionId, index: card.cardIndex }
    }
  }
  return { sectionId: matchedSection.sectionId, index: sectionCards.length }
}
