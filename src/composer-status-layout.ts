export type ComposerStatusZone = 'left' | 'right'

export type ComposerStatusLayoutState = {
  readonly hiddenIds: readonly string[]
  readonly leftOrder: readonly string[]
  readonly rightOrder: readonly string[]
  readonly topCollapsed?: boolean
  readonly bottomCollapsed?: boolean
}

export type ComposerStatusItemDescriptor = {
  readonly id: string
  readonly defaultZone: ComposerStatusZone
  readonly defaultOrder: number
}

export type ComposerStatusDropPosition = 'before' | 'after'

export type ComposerStatusDropTarget = {
  readonly targetId: string
  readonly position: ComposerStatusDropPosition
}

export type ReconciledStatusLayout = {
  readonly leftIds: readonly string[]
  readonly rightIds: readonly string[]
  readonly visibleLeftIds: readonly string[]
  readonly visibleRightIds: readonly string[]
  readonly hiddenSet: ReadonlySet<string>
  readonly allOrderedIds: readonly string[]
}

export const COMPOSER_STATUS_LAYOUT_STORAGE_KEY = 'cordisx.conversations.composer-status-layout/v1'

export const DEFAULT_COMPOSER_STATUS_LAYOUT: ComposerStatusLayoutState = {
  hiddenIds: [],
  leftOrder: [],
  rightOrder: [],
  topCollapsed: false,
  bottomCollapsed: false,
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function dedupeStrings(values: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of values) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function normalizeLayout(raw: unknown): ComposerStatusLayoutState {
  if (!raw || typeof raw !== 'object') return DEFAULT_COMPOSER_STATUS_LAYOUT
  const hiddenRaw = Reflect.get(raw, 'hiddenIds')
  const leftRaw = Reflect.get(raw, 'leftOrder')
  const rightRaw = Reflect.get(raw, 'rightOrder')
  const topCollapsed = Reflect.get(raw, 'topCollapsed') === true
  const bottomCollapsed = Reflect.get(raw, 'bottomCollapsed') === true
  const leftOrder = Array.isArray(leftRaw) ? dedupeStrings(leftRaw) : []
  const leftSet = new Set(leftOrder)
  const rightOrder = Array.isArray(rightRaw)
    ? dedupeStrings(rightRaw).filter(id => !leftSet.has(id))
    : []
  const hiddenIds = Array.isArray(hiddenRaw) ? dedupeStrings(hiddenRaw) : []
  return {
    hiddenIds,
    leftOrder,
    rightOrder,
    ...(topCollapsed ? { topCollapsed: true } : { topCollapsed: false }),
    ...(bottomCollapsed ? { bottomCollapsed: true } : { bottomCollapsed: false }),
  }
}

/** Reconcile persisted layout against currently registered status bar items. */
export function reconcileStatusLayout(
  items: readonly ComposerStatusItemDescriptor[],
  layout: ComposerStatusLayoutState,
): ReconciledStatusLayout {
  const registeredById = new Map<string, ComposerStatusItemDescriptor>()
  const registrationRank = new Map<string, number>()
  items.forEach((item, index) => {
    registeredById.set(item.id, item)
    registrationRank.set(item.id, index)
  })

  const placed = new Set<string>()
  const leftIds: string[] = []
  const rightIds: string[] = []

  for (const id of layout.leftOrder) {
    if (registeredById.has(id) && !placed.has(id)) {
      placed.add(id)
      leftIds.push(id)
    }
  }
  for (const id of layout.rightOrder) {
    if (registeredById.has(id) && !placed.has(id)) {
      placed.add(id)
      rightIds.push(id)
    }
  }

  const unplaced = items
    .filter(item => !placed.has(item.id))
    .sort((a, b) => {
      if (a.defaultOrder !== b.defaultOrder) return a.defaultOrder - b.defaultOrder
      return (registrationRank.get(a.id) ?? 0) - (registrationRank.get(b.id) ?? 0)
    })

  for (const item of unplaced) {
    placed.add(item.id)
    if (item.defaultZone === 'right') rightIds.push(item.id)
    else leftIds.push(item.id)
  }

  const hiddenSet = new Set<string>(layout.hiddenIds.filter(id => registeredById.has(id)))
  const visibleLeftIds = leftIds.filter(id => !hiddenSet.has(id))
  const visibleRightIds = rightIds.filter(id => !hiddenSet.has(id))

  return {
    leftIds,
    rightIds,
    visibleLeftIds,
    visibleRightIds,
    hiddenSet,
    allOrderedIds: [...leftIds, ...rightIds],
  }
}

function materializeOrders(
  items: readonly ComposerStatusItemDescriptor[],
  layout: ComposerStatusLayoutState,
): { readonly left: string[]; readonly right: string[] } {
  const reconciled = reconcileStatusLayout(items, layout)
  const known = new Set([...reconciled.leftIds, ...reconciled.rightIds])
  // Preserve unmounted plugin item IDs in their stored zone so hot-reload keeps layout preferences.
  const offlineLeft = layout.leftOrder.filter(id => !known.has(id))
  const offlineRight = layout.rightOrder.filter(id => !known.has(id))
  return {
    left: [...reconciled.leftIds, ...offlineLeft],
    right: [...reconciled.rightIds, ...offlineRight],
  }
}

/**
 * Move `sourceId` into `targetZone` at an optional 0-based `targetIndex` (appending when omitted).
 * Supports reordering within left/right as well as cross-zone moves (including into an empty zone).
 */
export function moveStatusItem(
  items: readonly ComposerStatusItemDescriptor[],
  layout: ComposerStatusLayoutState,
  sourceId: string,
  targetZone: ComposerStatusZone,
  targetIndex?: number,
): ComposerStatusLayoutState {
  if (!sourceId || !items.some(item => item.id === sourceId)) return layout
  const { left, right } = materializeOrders(items, layout)

  const nextLeft = left.filter(id => id !== sourceId)
  const nextRight = right.filter(id => id !== sourceId)
  const destination = targetZone === 'right' ? nextRight : nextLeft

  if (targetIndex === undefined || !Number.isFinite(targetIndex)) {
    destination.push(sourceId)
  } else {
    const clamped = Math.max(0, Math.min(destination.length, Math.trunc(targetIndex)))
    destination.splice(clamped, 0, sourceId)
  }

  return {
    ...layout,
    hiddenIds: [...layout.hiddenIds],
    leftOrder: nextLeft,
    rightOrder: nextRight,
  }
}

/**
 * Move `sourceId` relative to a specific `dropTarget` (`before` or `after` `targetId`),
 * or append to `targetZone` when `dropTarget` is omitted.
 */
export function moveStatusItemRelative(
  items: readonly ComposerStatusItemDescriptor[],
  layout: ComposerStatusLayoutState,
  sourceId: string,
  targetZone: ComposerStatusZone,
  dropTarget?: ComposerStatusDropTarget,
): ComposerStatusLayoutState {
  if (!sourceId || !items.some(item => item.id === sourceId)) return layout
  if (dropTarget && dropTarget.targetId === sourceId) return layout

  const { left, right } = materializeOrders(items, layout)
  const nextLeft = left.filter(id => id !== sourceId)
  const nextRight = right.filter(id => id !== sourceId)
  const destination = targetZone === 'right' ? nextRight : nextLeft

  if (dropTarget) {
    const anchorIndex = destination.indexOf(dropTarget.targetId)
    if (anchorIndex >= 0) {
      const insertAt = dropTarget.position === 'after' ? anchorIndex + 1 : anchorIndex
      destination.splice(insertAt, 0, sourceId)
      return {
        ...layout,
        hiddenIds: [...layout.hiddenIds],
        leftOrder: nextLeft,
        rightOrder: nextRight,
      }
    }
  }

  destination.push(sourceId)
  return {
    ...layout,
    hiddenIds: [...layout.hiddenIds],
    leftOrder: nextLeft,
    rightOrder: nextRight,
  }
}

/** Toggle or explicitly set whether `itemId` is visible in the top composer status bar. */
export function toggleStatusItemVisibility(
  layout: ComposerStatusLayoutState,
  itemId: string,
  visible?: boolean,
): ComposerStatusLayoutState {
  const cleanId = itemId.trim()
  if (!cleanId) return layout
  const currentlyHidden = layout.hiddenIds.includes(cleanId)
  const nextVisible = visible !== undefined ? visible : currentlyHidden
  if (nextVisible && !currentlyHidden) return layout
  if (!nextVisible && currentlyHidden) return layout
  return {
    ...layout,
    hiddenIds: nextVisible
      ? layout.hiddenIds.filter(id => id !== cleanId)
      : [...layout.hiddenIds, cleanId],
    leftOrder: [...layout.leftOrder],
    rightOrder: [...layout.rightOrder],
  }
}

/** Set whether the top composer status bar is collapsed into its centered horizontal handle. */
export function setTopBarCollapsed(
  layout: ComposerStatusLayoutState,
  collapsed: boolean,
): ComposerStatusLayoutState {
  if (Boolean(layout.topCollapsed) === collapsed) return layout
  return { ...layout, topCollapsed: collapsed }
}

/** Set whether the bottom composer subcard is collapsed upward into its centered horizontal handle. */
export function setBottomSubcardCollapsed(
  layout: ComposerStatusLayoutState,
  collapsed: boolean,
): ComposerStatusLayoutState {
  if (Boolean(layout.bottomCollapsed) === collapsed) return layout
  return { ...layout, bottomCollapsed: collapsed }
}

/** Restore the built-in default zone, ordering, and visibility for all indicators. */
export function resetStatusLayout(): ComposerStatusLayoutState {
  return {
    hiddenIds: [],
    leftOrder: [],
    rightOrder: [],
    topCollapsed: false,
    bottomCollapsed: false,
  }
}

const layoutSubscribers = new Set<(next: ComposerStatusLayoutState) => void>()

export function subscribeComposerStatusLayout(
  listener: (next: ComposerStatusLayoutState) => void,
): () => void {
  layoutSubscribers.add(listener)
  return () => {
    layoutSubscribers.delete(listener)
  }
}

export function broadcastComposerStatusLayout(next: ComposerStatusLayoutState): void {
  for (const listener of [...layoutSubscribers]) {
    try {
      listener(next)
    } catch { /* Isolate subscriber failures. */ }
  }
}

function defaultStorage(): StorageLike | undefined {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch { /* Restricted storage context. */ }
  return undefined
}

export function readPersistedStatusLayout(
  storage: StorageLike | undefined = defaultStorage(),
): ComposerStatusLayoutState {
  if (!storage) return DEFAULT_COMPOSER_STATUS_LAYOUT
  try {
    const raw = storage.getItem(COMPOSER_STATUS_LAYOUT_STORAGE_KEY)
    if (!raw) return DEFAULT_COMPOSER_STATUS_LAYOUT
    return normalizeLayout(JSON.parse(raw))
  } catch {
    return DEFAULT_COMPOSER_STATUS_LAYOUT
  }
}

export function writePersistedStatusLayout(
  layout: ComposerStatusLayoutState,
  storage: StorageLike | undefined = defaultStorage(),
): void {
  if (!storage) return
  try {
    storage.setItem(COMPOSER_STATUS_LAYOUT_STORAGE_KEY, JSON.stringify(normalizeLayout(layout)))
  } catch { /* Ignore storage quota / privacy mode failures. */ }
}
