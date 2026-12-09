import { useEffect, useRef } from 'cordisx/react'
import type { SelectionRect } from './floating-selection-bar.js'
import type { SelectionRangeContext } from './message-interactions.js'
import { canStartLongPress, exceededLongPressDrift, LONG_PRESS_DELAY_MS } from './use-message-multiselect.js'

export type LongPressPointerEvent = {
  readonly isPrimary: boolean
  readonly pointerType: string
  readonly pointerId: number
  readonly button: number
  readonly clientX: number
  readonly clientY: number
  readonly metaKey?: boolean
  readonly ctrlKey?: boolean
  readonly altKey?: boolean
  readonly shiftKey?: boolean
  readonly target: EventTarget | null
}

export function measureSelectionRange(sel: Selection): SelectionRect | undefined {
  if (sel.rangeCount === 0) return undefined
  const range = sel.getRangeAt(0)
  const rects = Array.from(range.getClientRects()).filter(r => r.width > 0 || r.height > 0)
  if (rects.length > 0) {
    let top = rects[0]!.top
    let bottom = rects[0]!.bottom
    let left = rects[0]!.left
    let right = rects[0]!.right
    for (const r of rects) {
      if (r.top < top) top = r.top
      if (r.bottom > bottom) bottom = r.bottom
      if (r.left < left) left = r.left
      if (r.right > right) right = r.right
    }
    return { top, bottom, left, right }
  }
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return undefined
  return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
}

export function extractSelectionRangeContext(
  sel: Selection,
  container: HTMLElement,
): SelectionRangeContext | undefined {
  if (sel.rangeCount === 0) return undefined
  try {
    const range = sel.getRangeAt(0)
    const raw = sel.toString().replace(/\r\n/gu, '\n')
    const leadWsLen = raw.length - raw.trimStart().length
    const trailWsLen = raw.length - raw.trimEnd().length
    const doc = container.ownerDocument
    const beforeRange = doc.createRange()
    beforeRange.selectNodeContents(container)
    beforeRange.setEnd(range.startContainer, range.startOffset)
    const afterRange = doc.createRange()
    afterRange.selectNodeContents(container)
    afterRange.setStart(range.endContainer, range.endOffset)
    return {
      beforeText: beforeRange.toString().replace(/\r\n/gu, '\n') + raw.slice(0, leadWsLen),
      afterText: (trailWsLen > 0 ? raw.slice(raw.length - trailWsLen) : '')
        + afterRange.toString().replace(/\r\n/gu, '\n'),
    }
  } catch {
    return undefined
  }
}

type PendingLongPress = {
  readonly pointerId: number
  readonly itemId: string
  readonly startX: number
  readonly startY: number
  readonly timer: ReturnType<typeof setTimeout>
}

/**
 * Guarded long-press detector for entering message multi-select (~450ms hold, <6px drift, primary pointer only).
 * Automatically cancels on pointer move, pointer up/cancel, scroll, or active text selection.
 */
export function useMessageLongPress(input: {
  readonly enabled: boolean
  readonly onLongPress: (itemId: string) => void
}) {
  const { enabled, onLongPress } = input
  const pendingRef = useRef<PendingLongPress | undefined>(undefined)
  const suppressClickItemIdRef = useRef<string | undefined>(undefined)
  const onLongPressRef = useRef(onLongPress)
  onLongPressRef.current = onLongPress

  const cancel = () => {
    const pending = pendingRef.current
    if (!pending) return
    clearTimeout(pending.timer)
    pendingRef.current = undefined
  }

  useEffect(() => {
    if (!enabled) cancel()
  }, [enabled])

  useEffect(() => () => cancel(), [])

  const onPointerDown = (itemId: string, event: LongPressPointerEvent) => {
    if (!enabled) return
    if (!canStartLongPress(event)) return
    cancel()
    const startX = event.clientX
    const startY = event.clientY
    const pointerId = event.pointerId
    const timer = setTimeout(() => {
      pendingRef.current = undefined
      const sel = typeof window !== 'undefined' ? window.getSelection() : null
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return
      suppressClickItemIdRef.current = itemId
      onLongPressRef.current(itemId)
    }, LONG_PRESS_DELAY_MS)
    pendingRef.current = { pointerId, itemId, startX, startY, timer }
  }

  const onPointerMove = (event: LongPressPointerEvent) => {
    const pending = pendingRef.current
    if (!pending || pending.pointerId !== event.pointerId) return
    if (exceededLongPressDrift(pending.startX, pending.startY, event.clientX, event.clientY)) {
      cancel()
    }
  }

  const onPointerEnd = (event: LongPressPointerEvent) => {
    const pending = pendingRef.current
    if (!pending || pending.pointerId !== event.pointerId) return
    cancel()
  }

  const consumeSuppressedClick = (itemId: string): boolean => {
    if (suppressClickItemIdRef.current !== itemId) return false
    suppressClickItemIdRef.current = undefined
    return true
  }

  return {
    cancel,
    onPointerDown,
    onPointerMove,
    onPointerEnd,
    consumeSuppressedClick,
  }
}
