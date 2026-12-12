export type SelectionRect = {
  readonly top: number
  readonly bottom: number
  readonly left: number
  readonly right: number
}

export type FloatingSelectionLayout = {
  readonly visible: boolean
  readonly left: number
  readonly top: number
  readonly side: 'top' | 'bottom'
}

export type MessageActionKind =
  | 'copy'
  | 'quote'
  | 'comment'
  | 'copy-code'
  | 'edit-draft'
  | 'multi-select'
  | 'view-in-trace'

/**
 * Partition message actions into at most 3 primary hover icons and overflow menu items
 * strictly according to actual message content and permissions.
 */
export function partitionMessageActions(input: {
  readonly hasCodeBlocks: boolean
  readonly canEditAsDraft: boolean
  readonly canMultiSelect?: boolean
  readonly canViewInTrace?: boolean
}): {
  readonly primary: readonly ('copy' | 'quote' | 'comment')[]
  readonly overflow: readonly ('copy-code' | 'edit-draft' | 'multi-select' | 'view-in-trace')[]
} {
  const overflow: ('copy-code' | 'edit-draft' | 'multi-select' | 'view-in-trace')[] = []
  if (input.hasCodeBlocks) overflow.push('copy-code')
  if (input.canEditAsDraft) overflow.push('edit-draft')
  if (input.canMultiSelect) overflow.push('multi-select')
  if (input.canViewInTrace) overflow.push('view-in-trace')
  return {
    primary: ['copy', 'quote', 'comment'],
    overflow,
  }
}

/** Clamp a context menu's top-left corner strictly inside viewport bounds. */
export function clampContextMenuPosition(input: {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly viewportWidth: number
  readonly viewportHeight: number
  readonly edge?: number
}): { readonly left: number; readonly top: number } {
  const edge = input.edge ?? 8
  const maxLeft = Math.max(edge, input.viewportWidth - input.width - edge)
  const maxTop = Math.max(edge, input.viewportHeight - input.height - edge)
  const preferredLeft = input.x + input.width + edge <= input.viewportWidth
    ? input.x
    : input.x - input.width
  const preferredTop = input.y + input.height + edge <= input.viewportHeight
    ? input.y
    : input.y - input.height
  return {
    left: Math.round(Math.min(Math.max(edge, preferredLeft), maxLeft)),
    top: Math.round(Math.min(Math.max(edge, preferredTop), maxTop)),
  }
}

/**
 * Compute viewport-clamped floating selection bar coordinates.
 * Hides cleanly if the selection scrolls completely outside its scroll container.
 */
export function computeFloatingSelectionPosition(input: {
  readonly selectionRect: SelectionRect
  readonly barWidth: number
  readonly barHeight: number
  readonly viewportWidth: number
  readonly viewportHeight: number
  readonly containerBounds?: SelectionRect
  readonly edge?: number
  readonly gap?: number
}): FloatingSelectionLayout {
  const edge = input.edge ?? 8
  const gap = input.gap ?? 8
  const { selectionRect, barWidth, barHeight, viewportWidth, viewportHeight, containerBounds } = input

  if (containerBounds) {
    const outOfVertical = selectionRect.bottom < containerBounds.top || selectionRect.top > containerBounds.bottom
    const outOfHorizontal = selectionRect.right < containerBounds.left || selectionRect.left > containerBounds.right
    if (outOfVertical || outOfHorizontal) {
      return { visible: false, left: edge, top: edge, side: 'top' }
    }
  }

  const centerX = (selectionRect.left + selectionRect.right) / 2
  const maxLeft = Math.max(edge, viewportWidth - barWidth - edge)
  const left = Math.round(Math.min(Math.max(edge, centerX - barWidth / 2), maxLeft))

  const topLimit = containerBounds ? Math.max(edge, containerBounds.top + 4) : edge
  const bottomLimit = containerBounds
    ? Math.min(viewportHeight - edge, containerBounds.bottom - 4)
    : viewportHeight - edge
  const fitsAbove = selectionRect.top - barHeight - gap >= topLimit
  const fitsBelow = selectionRect.bottom + barHeight + gap <= bottomLimit
  const side: 'top' | 'bottom' = fitsAbove || !fitsBelow ? 'top' : 'bottom'

  const rawTop = side === 'top' ? selectionRect.top - barHeight - gap : selectionRect.bottom + gap
  const maxTop = Math.max(edge, viewportHeight - barHeight - edge)
  const top = Math.round(Math.min(Math.max(edge, rawTop), maxTop))
  return { visible: true, left, top, side }
}
