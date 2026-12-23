import type { CordisXSessionSummary } from 'cordisx/contracts'
import { type RefObject, useEffect, useRef, useState } from 'cordisx/react'
import { computeDropTarget, type DropCardMetric, type DropSectionMetric, type DropTarget } from './card-gestures.js'
import { attachListDragController } from './card-gesture-controller.js'
import type { WorkbenchExternalDrag } from './conversations-workbench-model.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import { displayTitle } from './prefix.js'
import { type ConversationSection, hasNativeBucketMetadata } from './organization.js'
import { key, type Ref } from './session.js'

export type ActiveDrag = {
  readonly session: CordisXSessionSummary
  readonly sessionKey: string
  readonly sourceSectionId: string
  readonly pointerId: number
  readonly dropTarget: DropTarget | null
}

type MoveSessionInput = {
  readonly ref: Ref
  readonly sourceSectionId: string
  readonly targetSectionId: string
  readonly targetIndex: number
  readonly visibleKeysInTarget: readonly string[]
  readonly nativePinned: boolean
  readonly hasNativeBucket: boolean
}

type Params = {
  readonly listScrollRef: RefObject<HTMLDivElement | null>
  readonly sectionsRef: RefObject<readonly ConversationSection[]>
  readonly archivedOpen: boolean
  readonly onBeforeStartDrag: () => void
  readonly onMoveSession: (input: MoveSessionInput) => void
  readonly onExternalDragMove?: (drag: WorkbenchExternalDrag | null) => void
  readonly onExternalDragCommit?: (input: {
    readonly session: CordisXSessionSummary
    readonly sessionKey: string
    readonly clientX: number
    readonly clientY: number
  }) => boolean
}

export function useConversationListDrag({
  listScrollRef,
  sectionsRef,
  archivedOpen,
  onBeforeStartDrag,
  onMoveSession,
  onExternalDragMove,
  onExternalDragCommit,
}: Params) {
  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null)
  const activeDragRef = useRef<ActiveDrag | null>(null)
  const externalPointRef = useRef<{ readonly clientX: number; readonly clientY: number } | null>(null)
  const dragCleanupRef = useRef<(() => void) | null>(null)
  activeDragRef.current = activeDrag

  const measureDropTarget = (clientY: number): DropTarget | null => {
    const container = listScrollRef.current
    if (!container) return null
    const sectionMetrics: DropSectionMetric[] = []
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('[data-drop-section]'))) {
      const sectionId = el.dataset.dropSection
      if (!sectionId) continue
      const rect = el.getBoundingClientRect()
      const itemCount = Number(el.dataset.sectionCount ?? '0')
      sectionMetrics.push({ sectionId, top: rect.top, bottom: rect.bottom, itemCount })
    }
    const cardMetrics: DropCardMetric[] = []
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('[data-drop-card="true"]'))) {
      const sectionId = el.dataset.sectionId
      const cardIndex = Number(el.dataset.cardIndex ?? '-1')
      if (!sectionId || !Number.isFinite(cardIndex) || cardIndex < 0) continue
      const rect = el.getBoundingClientRect()
      cardMetrics.push({ sectionId, cardIndex, top: rect.top, bottom: rect.bottom })
    }
    return computeDropTarget(clientY, sectionMetrics, cardMetrics)
  }

  useEffect(() => {
    const container = listScrollRef.current
    if (!container) return
    const onScrollTouchMove = (event: TouchEvent) => {
      if (activeDragRef.current && event.cancelable) event.preventDefault()
    }
    container.addEventListener('touchmove', onScrollTouchMove, { passive: false })
    return () => {
      container.removeEventListener('touchmove', onScrollTouchMove)
      dragCleanupRef.current?.()
      dragCleanupRef.current = null
      activeDragRef.current = null
    }
  }, [archivedOpen, listScrollRef])

  const finishDrag = (commit: boolean) => {
    dragCleanupRef.current?.()
    dragCleanupRef.current = null
    const current = activeDragRef.current
    const extPoint = externalPointRef.current
    externalPointRef.current = null
    onExternalDragMove?.(null)
    if (!current) return
    activeDragRef.current = null
    setActiveDrag(null)
    if (!commit) return
    if (extPoint && onExternalDragCommit) {
      const committed = onExternalDragCommit({
        session: current.session,
        sessionKey: current.sessionKey,
        clientX: extPoint.clientX,
        clientY: extPoint.clientY,
      })
      if (committed) return
    }
    if (!current.dropTarget) return
    const targetSection = sectionsRef.current.find(s => s.id === current.dropTarget!.sectionId)
      ?? sectionsRef.current.flatMap(s => s.children ?? []).find(s => s.id === current.dropTarget!.sectionId)
    if (!targetSection) return
    onMoveSession({
      ref: current.session.ref,
      sourceSectionId: current.sourceSectionId,
      targetSectionId: current.dropTarget.sectionId,
      targetIndex: current.dropTarget.index,
      visibleKeysInTarget: targetSection.items.map(item => key(item.ref)),
      nativePinned: readNativeSessionMetadata(current.session).pinned,
      hasNativeBucket: hasNativeBucketMetadata(current.session),
    })
  }

  const startCardDrag = (
    session: CordisXSessionSummary,
    canonical: string,
    sourceSectionId: string,
    pointerId: number,
    y: number,
  ) => {
    dragCleanupRef.current?.()
    onBeforeStartDrag()
    const nextDrag: ActiveDrag = {
      session,
      sessionKey: canonical,
      sourceSectionId,
      pointerId,
      dropTarget: measureDropTarget(y),
    }
    activeDragRef.current = nextDrag
    setActiveDrag(nextDrag)
    dragCleanupRef.current = attachListDragController({
      win: window,
      scrollContainer: listScrollRef.current,
      pointerId,
      onMove: (clientY, clientX) => {
        const container = listScrollRef.current
        const rect = container?.getBoundingClientRect()
        const outsideToRight = Boolean(
          onExternalDragMove
            && rect
            && typeof clientX === 'number'
            && clientX > rect.right + 12,
        )
        if (outsideToRight && typeof clientX === 'number') {
          externalPointRef.current = { clientX, clientY }
          const current = activeDragRef.current
          if (current) {
            const label = displayTitle(current.session.title, current.session.ref.remoteSessionId)
            onExternalDragMove?.({ itemKey: current.sessionKey, label, clientX, clientY })
            const updated = { ...current, dropTarget: null }
            activeDragRef.current = updated
            setActiveDrag(updated)
          }
          return
        }
        if (externalPointRef.current) {
          externalPointRef.current = null
          onExternalDragMove?.(null)
        }
        if (container && rect) {
          if (clientY < rect.top + 36) container.scrollTop -= 12
          else if (clientY > rect.bottom - 36) container.scrollTop += 12
        }
        const nextTarget = measureDropTarget(clientY)
        const current = activeDragRef.current
        if (!current) return
        const updated = { ...current, dropTarget: nextTarget }
        activeDragRef.current = updated
        setActiveDrag(updated)
      },
      onCommit: () => finishDrag(true),
      onCancel: () => finishDrag(false),
    })
  }

  return { activeDrag, startCardDrag }
}
