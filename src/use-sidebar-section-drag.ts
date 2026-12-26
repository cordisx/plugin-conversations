import { type RefObject, useCallback, useEffect, useRef, useState } from 'cordisx/react'
import type { ConversationSection, GroupMode } from './organization.js'

const SECTION_DRAG_THRESHOLD_PX = 6

export type SectionMetric = {
  readonly sectionId: string
  readonly top: number
  readonly bottom: number
}

export type SectionDropTarget = {
  readonly targetSectionId: string
  readonly position: 'before' | 'after'
  readonly insertIndex: number
}

export type ActiveSectionDrag = {
  readonly sectionId: string
  readonly pointerId: number
  readonly dropTarget: SectionDropTarget | null
}

/**
 * Compute the drop target slot among top-level reorderable sections for a pointer Y coordinate.
 * Returns `insertIndex` relative to the list with `draggedSectionId` removed when provided.
 */
export function computeSectionDropTarget(
  clientY: number,
  metrics: readonly SectionMetric[],
  draggedSectionId?: string,
): SectionDropTarget | null {
  if (metrics.length < 2) return null
  let targetIndex = metrics.length - 1
  let position: 'before' | 'after' = 'after'

  for (let i = 0; i < metrics.length; i += 1) {
    const metric = metrics[i]!
    const mid = (metric.top + metric.bottom) / 2
    if (clientY < mid) {
      targetIndex = i
      position = 'before'
      break
    }
  }

  const target = metrics[targetIndex]!
  const rawInsertIndex = position === 'before' ? targetIndex : targetIndex + 1
  const draggedIndex = draggedSectionId ? metrics.findIndex(m => m.sectionId === draggedSectionId) : -1
  const insertIndex = draggedIndex >= 0 && draggedIndex < rawInsertIndex
    ? rawInsertIndex - 1
    : rawInsertIndex

  return {
    targetSectionId: target.sectionId,
    position,
    insertIndex,
  }
}

export function resolveSectionDragAttrs(
  active: ActiveSectionDrag | null,
  section: ConversationSection,
  canReorder: boolean,
  isRenaming: boolean,
): {
  readonly draggable: boolean
  readonly attrs: {
    readonly 'data-section-reorder-id'?: string
    readonly 'data-section-dragging'?: 'true'
    readonly 'data-section-drop'?: 'before' | 'after'
  }
} {
  const draggable = canReorder && section.kind !== 'pinned' && !isRenaming
  const drop = active?.dropTarget?.targetSectionId === section.id ? active.dropTarget.position : undefined
  return {
    draggable,
    attrs: {
      ...(draggable ? { 'data-section-reorder-id': section.id } : {}),
      ...(active?.sectionId === section.id ? { 'data-section-dragging': 'true' } : {}),
      ...(drop ? { 'data-section-drop': drop } : {}),
    },
  }
}

export function useSidebarSectionDrag(input: {
  readonly listScrollRef: RefObject<HTMLDivElement | null>
  readonly groupMode: GroupMode
  readonly enabled: boolean
  readonly onBeforeStartDrag?: () => void
  readonly onReorderSections?: (move: {
    readonly mode: GroupMode
    readonly sectionId: string
    readonly targetIndex: number
    readonly visibleSectionIds: readonly string[]
  }) => void
}) {
  const { listScrollRef, groupMode, enabled, onBeforeStartDrag, onReorderSections } = input
  const [activeSectionDrag, setActiveSectionDrag] = useState<ActiveSectionDrag | null>(null)
  const activeRef = useRef<ActiveSectionDrag | null>(null)
  const cleanupRef = useRef<(() => void) | null>(null)
  const suppressClickRef = useRef(false)
  const groupModeRef = useRef(groupMode)
  const enabledRef = useRef(enabled)
  const onReorderRef = useRef(onReorderSections)
  const onBeforeStartRef = useRef(onBeforeStartDrag)

  activeRef.current = activeSectionDrag
  groupModeRef.current = groupMode
  enabledRef.current = enabled
  onReorderRef.current = onReorderSections
  onBeforeStartRef.current = onBeforeStartDrag

  const measureSections = (): SectionMetric[] => {
    const container = listScrollRef.current
    if (!container) return []
    const metrics: SectionMetric[] = []
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('[data-section-reorder-id]'))) {
      const sectionId = el.dataset.sectionReorderId
      if (!sectionId) continue
      const rect = el.getBoundingClientRect()
      metrics.push({ sectionId, top: rect.top, bottom: rect.bottom })
    }
    return metrics
  }

  const cleanup = useCallback(() => {
    cleanupRef.current?.()
    cleanupRef.current = null
  }, [])

  useEffect(() => cleanup, [cleanup])

  const shouldSuppressHeaderClick = useCallback(() => {
    if (!suppressClickRef.current) return false
    suppressClickRef.current = false
    return true
  }, [])

  const handleSectionPointerDown = useCallback(
    (
      section: ConversationSection,
      event: {
        readonly pointerId: number
        readonly button: number
        readonly clientY: number
        readonly target: EventTarget | null
      },
    ) => {
      if (!enabledRef.current || !onReorderRef.current) return
      if (event.button !== 0 || section.kind === 'pinned') return
      if (
        event.target instanceof Element
        && event.target.closest('input, textarea, .cx-group-header-actions, .cx-group-action-btn')
      ) {
        return
      }

      cleanup()
      const pointerId = event.pointerId
      const startY = event.clientY
      let started = false

      const finish = (commit: boolean) => {
        cleanup()
        const current = activeRef.current
        activeRef.current = null
        setActiveSectionDrag(null)
        if (!commit || !current || !current.dropTarget || !onReorderRef.current) return
        const metrics = measureSections()
        const visibleSectionIds = metrics.map(m => m.sectionId)
        const currentIndex = visibleSectionIds.indexOf(current.sectionId)
        const nextIndex = current.dropTarget.insertIndex
        if (currentIndex < 0 || nextIndex === currentIndex) return
        onReorderRef.current({
          mode: groupModeRef.current,
          sectionId: current.sectionId,
          targetIndex: nextIndex,
          visibleSectionIds,
        })
      }

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return
        const dy = Math.abs(moveEvent.clientY - startY)
        if (!started) {
          if (dy < SECTION_DRAG_THRESHOLD_PX) return
          started = true
          suppressClickRef.current = true
          onBeforeStartRef.current?.()
        }
        if (moveEvent.cancelable) moveEvent.preventDefault()
        const container = listScrollRef.current
        if (container) {
          const rect = container.getBoundingClientRect()
          if (moveEvent.clientY < rect.top + 36) container.scrollTop -= 12
          else if (moveEvent.clientY > rect.bottom - 36) container.scrollTop += 12
        }
        const metrics = measureSections()
        const dropTarget = computeSectionDropTarget(moveEvent.clientY, metrics, section.id)
        const next: ActiveSectionDrag = { sectionId: section.id, pointerId, dropTarget }
        activeRef.current = next
        setActiveSectionDrag(next)
      }

      const onPointerUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== pointerId) return
        finish(started)
        if (started) {
          setTimeout(() => {
            suppressClickRef.current = false
          }, 0)
        }
      }

      const onPointerCancel = (cancelEvent: PointerEvent) => {
        if (cancelEvent.pointerId !== pointerId) return
        finish(false)
      }

      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== 'Escape') return
        if (started) {
          keyEvent.preventDefault()
          finish(false)
        } else {
          cleanup()
        }
      }

      const onBlur = () => finish(false)

      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerCancel)
      window.addEventListener('keydown', onKeyDown, true)
      window.addEventListener('blur', onBlur)
      cleanupRef.current = () => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerCancel)
        window.removeEventListener('keydown', onKeyDown, true)
        window.removeEventListener('blur', onBlur)
      }
    },
    [cleanup, listScrollRef],
  )

  return {
    activeSectionDrag,
    handleSectionPointerDown,
    shouldSuppressHeaderClick,
  }
}
