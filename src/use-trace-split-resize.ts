import { type DOMAttributes, type RefObject, useCallback, useEffect, useRef, useState } from 'cordisx/react'

export const TRACE_DETAIL_WIDTH_STORAGE_KEY = 'cordisx.conversations.traceDetailWidthPx'
export const DEFAULT_TRACE_DETAIL_WIDTH_PX = 440
export const MIN_TRACE_DETAIL_WIDTH_PX = 280
export const MAX_TRACE_DETAIL_WIDTH_PX = 760
export const MAX_TRACE_DETAIL_RATIO = 0.68
export const MIN_TRACE_LIST_WIDTH_PX = 320
export const TRACE_SPLIT_KEYBOARD_STEP_PX = 24

type DivPointerEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onPointerDown']>>[0]
type DivKeyboardEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onKeyDown']>>[0]

/** Compute the maximum allowed right-detail panel width for a given split container width. */
export function resolveTraceDetailMaxWidth(containerWidthPx: number): number {
  if (!Number.isFinite(containerWidthPx) || containerWidthPx <= 0) {
    return MAX_TRACE_DETAIL_WIDTH_PX
  }
  const byRatio = Math.floor(containerWidthPx * MAX_TRACE_DETAIL_RATIO)
  const byListFloor = Math.floor(containerWidthPx - MIN_TRACE_LIST_WIDTH_PX)
  return Math.max(MIN_TRACE_DETAIL_WIDTH_PX, Math.min(MAX_TRACE_DETAIL_WIDTH_PX, byRatio, byListFloor))
}

/** Clamp a candidate detail panel width strictly within `[280, min(760, container*0.68, container-320)]`. */
export function clampTraceDetailWidth(rawWidthPx: number, containerWidthPx: number): number {
  const maxWidth = resolveTraceDetailMaxWidth(containerWidthPx)
  if (!Number.isFinite(rawWidthPx)) {
    return Math.min(maxWidth, Math.max(MIN_TRACE_DETAIL_WIDTH_PX, DEFAULT_TRACE_DETAIL_WIDTH_PX))
  }
  return Math.min(maxWidth, Math.max(MIN_TRACE_DETAIL_WIDTH_PX, Math.round(rawWidthPx)))
}

/** Safely read the persisted Trace detail panel width from `localStorage`. */
export function readStoredTraceDetailWidth(fallbackPx = DEFAULT_TRACE_DETAIL_WIDTH_PX): number {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallbackPx
    const raw = window.localStorage.getItem(TRACE_DETAIL_WIDTH_STORAGE_KEY)
    if (!raw) return fallbackPx
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed <= 0) return fallbackPx
    return Math.min(MAX_TRACE_DETAIL_WIDTH_PX, Math.max(MIN_TRACE_DETAIL_WIDTH_PX, Math.round(parsed)))
  } catch {
    return fallbackPx
  }
}

/** Safely persist the chosen Trace detail panel width into `localStorage`. */
export function writeStoredTraceDetailWidth(widthPx: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    const clamped = Math.min(MAX_TRACE_DETAIL_WIDTH_PX, Math.max(MIN_TRACE_DETAIL_WIDTH_PX, Math.round(widthPx)))
    window.localStorage.setItem(TRACE_DETAIL_WIDTH_STORAGE_KEY, String(clamped))
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

export type TraceSplitResizerBindings = {
  readonly role: 'separator'
  readonly 'aria-orientation': 'vertical'
  readonly 'aria-valuemin': number
  readonly 'aria-valuemax': number
  readonly 'aria-valuenow': number
  readonly tabIndex: 0
  readonly 'data-dragging': 'true' | undefined
  readonly onPointerDown: (event: DivPointerEvent) => void
  readonly onPointerMove: (event: DivPointerEvent) => void
  readonly onPointerUp: (event: DivPointerEvent) => void
  readonly onPointerCancel: (event: DivPointerEvent) => void
  readonly onDoubleClick: () => void
  readonly onKeyDown: (event: DivKeyboardEvent) => void
}

/**
 * Shared accessible drag-resize hook for Trace's right-side detail drawers
 * (Waterfall Call Detail & Context Detail).
 */
export function useTraceSplitResize({
  containerRef,
  disabled,
  defaultWidthPx = DEFAULT_TRACE_DETAIL_WIDTH_PX,
}: {
  readonly containerRef: RefObject<HTMLElement | null>
  readonly disabled: boolean
  readonly defaultWidthPx?: number
}): {
  readonly detailWidthPx: number
  readonly isDragging: boolean
  readonly splitterProps: TraceSplitResizerBindings
} {
  const [preferredWidthPx, setPreferredWidthPx] = useState<number>(() => readStoredTraceDetailWidth(defaultWidthPx))
  const [containerWidthPx, setContainerWidthPx] = useState<number>(0)
  const [isDragging, setIsDragging] = useState(false)

  const preferredWidthRef = useRef(preferredWidthPx)
  preferredWidthRef.current = preferredWidthPx
  const containerWidthRef = useRef(containerWidthPx)
  containerWidthRef.current = containerWidthPx

  const dragRef = useRef<
    {
      readonly pointerId: number
      readonly startClientX: number
      readonly startWidthPx: number
      readonly targetEl: HTMLElement
    } | null
  >(null)
  const bodyStyleRestoreRef = useRef<
    {
      readonly userSelect: string
      readonly cursor: string
    } | null
  >(null)

  const restoreBodyStyle = useCallback(() => {
    const saved = bodyStyleRestoreRef.current
    if (!saved || typeof document === 'undefined') return
    document.body.style.userSelect = saved.userSelect
    document.body.style.cursor = saved.cursor
    bodyStyleRestoreRef.current = null
  }, [])

  const applyDragBodyStyle = useCallback(() => {
    if (bodyStyleRestoreRef.current || typeof document === 'undefined') return
    bodyStyleRestoreRef.current = {
      userSelect: document.body.style.userSelect,
      cursor: document.body.style.cursor,
    }
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const measure = () => {
      const next = Math.round(el.clientWidth || el.getBoundingClientRect().width || 0)
      if (next > 0) setContainerWidthPx(curr => (curr !== next ? next : curr))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [containerRef, disabled])

  useEffect(() => () => {
    dragRef.current = null
    restoreBodyStyle()
  }, [restoreBodyStyle])

  const maxWidthPx = resolveTraceDetailMaxWidth(containerWidthPx)
  const detailWidthPx = clampTraceDetailWidth(preferredWidthPx, containerWidthPx)

  const finishDrag = useCallback((pointerId: number) => {
    const active = dragRef.current
    if (!active || active.pointerId !== pointerId) return
    dragRef.current = null
    setIsDragging(false)
    restoreBodyStyle()
    try {
      if (active.targetEl.hasPointerCapture?.(pointerId)) {
        active.targetEl.releasePointerCapture(pointerId)
      }
    } catch {
      // Ignore synthetic events without active capture.
    }
    const finalWidth = clampTraceDetailWidth(preferredWidthRef.current, containerWidthRef.current)
    writeStoredTraceDetailWidth(finalWidth)
  }, [restoreBodyStyle])

  const onPointerDown = useCallback((event: DivPointerEvent) => {
    if (disabled || event.button !== 0) return
    event.preventDefault()
    const targetEl = event.currentTarget
    const liveContainerW = Math.round(
      containerRef.current?.clientWidth || containerRef.current?.getBoundingClientRect().width
        || containerWidthRef.current,
    )
    if (liveContainerW > 0 && liveContainerW !== containerWidthRef.current) {
      containerWidthRef.current = liveContainerW
      setContainerWidthPx(liveContainerW)
    }
    const startWidthPx = clampTraceDetailWidth(preferredWidthRef.current, containerWidthRef.current)
    dragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startWidthPx,
      targetEl,
    }
    setIsDragging(true)
    applyDragBodyStyle()
    try {
      targetEl.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore synthetic pointer events without capture support.
    }
  }, [applyDragBodyStyle, containerRef, disabled])

  const onPointerMove = useCallback((event: DivPointerEvent) => {
    const active = dragRef.current
    if (!active || active.pointerId !== event.pointerId) return
    const deltaX = event.clientX - active.startClientX
    const nextWidth = clampTraceDetailWidth(active.startWidthPx - deltaX, containerWidthRef.current)
    preferredWidthRef.current = nextWidth
    setPreferredWidthPx(nextWidth)
  }, [])

  const onPointerUp = useCallback((event: DivPointerEvent) => {
    finishDrag(event.pointerId)
  }, [finishDrag])

  const onPointerCancel = useCallback((event: DivPointerEvent) => {
    finishDrag(event.pointerId)
  }, [finishDrag])

  const onDoubleClick = useCallback(() => {
    if (disabled) return
    const resetWidth = clampTraceDetailWidth(defaultWidthPx, containerWidthRef.current)
    preferredWidthRef.current = resetWidth
    setPreferredWidthPx(resetWidth)
    writeStoredTraceDetailWidth(resetWidth)
  }, [defaultWidthPx, disabled])

  const onKeyDown = useCallback((event: DivKeyboardEvent) => {
    if (disabled) return
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const current = clampTraceDetailWidth(preferredWidthRef.current, containerWidthRef.current)
    // Moving the splitter left widens the right-hand detail drawer; moving right narrows it.
    const delta = event.key === 'ArrowLeft' ? TRACE_SPLIT_KEYBOARD_STEP_PX : -TRACE_SPLIT_KEYBOARD_STEP_PX
    const next = clampTraceDetailWidth(current + delta, containerWidthRef.current)
    preferredWidthRef.current = next
    setPreferredWidthPx(next)
    writeStoredTraceDetailWidth(next)
  }, [disabled])

  return {
    detailWidthPx,
    isDragging,
    splitterProps: {
      role: 'separator',
      'aria-orientation': 'vertical',
      'aria-valuemin': MIN_TRACE_DETAIL_WIDTH_PX,
      'aria-valuemax': maxWidthPx,
      'aria-valuenow': detailWidthPx,
      tabIndex: 0,
      'data-dragging': isDragging ? 'true' : undefined,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onDoubleClick,
      onKeyDown,
    },
  }
}
