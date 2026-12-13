export type ComposerStatusZone = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

export type ComposerStatusZoneInput = ComposerStatusZone | 'left' | 'right'

export const COMPOSER_STATUS_ZONES: readonly ComposerStatusZone[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
]

export function normalizeStatusZone(
  zone: ComposerStatusZoneInput | string | undefined,
): ComposerStatusZone | undefined {
  if (zone === 'left' || zone === 'top-left') return 'top-left'
  if (zone === 'right' || zone === 'top-right') return 'top-right'
  if (zone === 'bottom-left' || zone === 'bottom-right') return zone
  return undefined
}

export type ComposerStatusLayoutState = {
  readonly version: 2
  readonly hiddenIds: readonly string[]
  readonly topLeftOrder: readonly string[]
  readonly topRightOrder: readonly string[]
  readonly bottomLeftOrder: readonly string[]
  readonly bottomRightOrder: readonly string[]
  readonly topCollapsed?: boolean
  readonly bottomCollapsed?: boolean
  readonly defaultTopCollapsed?: boolean
  readonly defaultBottomCollapsed?: boolean
}

export type ComposerStatusItemDescriptor = {
  readonly id: string
  readonly defaultZone: ComposerStatusZoneInput
  readonly defaultOrder: number
}

export type ComposerStatusDropPosition = 'before' | 'after'

export type ComposerStatusDropTarget = {
  readonly targetId: string
  readonly position: ComposerStatusDropPosition
}

export type ReconciledStatusLayout = {
  readonly zones: Readonly<Record<ComposerStatusZone, readonly string[]>>
  readonly visibleZones: Readonly<Record<ComposerStatusZone, readonly string[]>>
  readonly topLeftIds: readonly string[]
  readonly topRightIds: readonly string[]
  readonly bottomLeftIds: readonly string[]
  readonly bottomRightIds: readonly string[]
  readonly visibleTopLeftIds: readonly string[]
  readonly visibleTopRightIds: readonly string[]
  readonly visibleBottomLeftIds: readonly string[]
  readonly visibleBottomRightIds: readonly string[]
  /** Backward-compatible aliases for top bar zones. */
  readonly leftIds: readonly string[]
  readonly rightIds: readonly string[]
  readonly visibleLeftIds: readonly string[]
  readonly visibleRightIds: readonly string[]
  readonly zoneById: ReadonlyMap<string, ComposerStatusZone>
  readonly hiddenSet: ReadonlySet<string>
  readonly allOrderedIds: readonly string[]
}

export const COMPOSER_STATUS_LAYOUT_V1_STORAGE_KEY = 'cordisx.conversations.composer-status-layout/v1'
export const COMPOSER_STATUS_LAYOUT_STORAGE_KEY = 'cordisx.conversations.composer-status-layout/v2'

export const DEFAULT_COMPOSER_STATUS_LAYOUT: ComposerStatusLayoutState = {
  version: 2,
  hiddenIds: [],
  topLeftOrder: [],
  topRightOrder: [],
  bottomLeftOrder: [],
  bottomRightOrder: [],
  topCollapsed: false,
  bottomCollapsed: false,
  defaultTopCollapsed: false,
  defaultBottomCollapsed: false,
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

function takeUnique(raw: unknown, claimed: Set<string>): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const id of dedupeStrings(raw)) {
    if (claimed.has(id)) continue
    claimed.add(id)
    out.push(id)
  }
  return out
}

/** Normalize either a v2 4-zone layout or migrate a v1 2-zone (`leftOrder`/`rightOrder`) layout. */
export function normalizeComposerStatusLayout(raw: unknown): ComposerStatusLayoutState {
  if (!raw || typeof raw !== 'object') return DEFAULT_COMPOSER_STATUS_LAYOUT
  const topCollapsed = Reflect.get(raw, 'topCollapsed') === true
  const bottomCollapsed = Reflect.get(raw, 'bottomCollapsed') === true
  const defaultTopCollapsed = Reflect.get(raw, 'defaultTopCollapsed') === true
  const defaultBottomCollapsed = Reflect.get(raw, 'defaultBottomCollapsed') === true
  const hiddenRaw = Reflect.get(raw, 'hiddenIds')
  const hiddenIds = Array.isArray(hiddenRaw) ? dedupeStrings(hiddenRaw) : []

  const hasV2Zones = Reflect.has(raw, 'topLeftOrder')
    || Reflect.has(raw, 'topRightOrder')
    || Reflect.has(raw, 'bottomLeftOrder')
    || Reflect.has(raw, 'bottomRightOrder')

  const claimed = new Set<string>()
  const topLeftOrder = takeUnique(
    hasV2Zones ? Reflect.get(raw, 'topLeftOrder') : Reflect.get(raw, 'leftOrder'),
    claimed,
  )
  const topRightOrder = takeUnique(
    hasV2Zones ? Reflect.get(raw, 'topRightOrder') : Reflect.get(raw, 'rightOrder'),
    claimed,
  )
  const bottomLeftOrder = hasV2Zones ? takeUnique(Reflect.get(raw, 'bottomLeftOrder'), claimed) : []
  const bottomRightOrder = hasV2Zones ? takeUnique(Reflect.get(raw, 'bottomRightOrder'), claimed) : []

  return {
    version: 2,
    hiddenIds,
    topLeftOrder,
    topRightOrder,
    bottomLeftOrder,
    bottomRightOrder,
    topCollapsed,
    bottomCollapsed,
    defaultTopCollapsed,
    defaultBottomCollapsed,
  }
}

function zoneOrderOf(layout: ComposerStatusLayoutState, zone: ComposerStatusZone): readonly string[] {
  switch (zone) {
    case 'top-left':
      return layout.topLeftOrder
    case 'top-right':
      return layout.topRightOrder
    case 'bottom-left':
      return layout.bottomLeftOrder
    case 'bottom-right':
      return layout.bottomRightOrder
  }
}

/** Reconcile persisted 4-zone layout against currently registered status bar & subcard items. */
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
  const zoneBuckets: Record<ComposerStatusZone, string[]> = {
    'top-left': [],
    'top-right': [],
    'bottom-left': [],
    'bottom-right': [],
  }

  for (const zone of COMPOSER_STATUS_ZONES) {
    for (const id of zoneOrderOf(layout, zone)) {
      if (registeredById.has(id) && !placed.has(id)) {
        placed.add(id)
        zoneBuckets[zone].push(id)
      }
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
    const normalizedZone = normalizeStatusZone(item.defaultZone) ?? 'top-left'
    zoneBuckets[normalizedZone].push(item.id)
  }

  const hiddenSet = new Set<string>(layout.hiddenIds.filter(id => registeredById.has(id)))
  const visibleZones: Record<ComposerStatusZone, readonly string[]> = {
    'top-left': zoneBuckets['top-left'].filter(id => !hiddenSet.has(id)),
    'top-right': zoneBuckets['top-right'].filter(id => !hiddenSet.has(id)),
    'bottom-left': zoneBuckets['bottom-left'].filter(id => !hiddenSet.has(id)),
    'bottom-right': zoneBuckets['bottom-right'].filter(id => !hiddenSet.has(id)),
  }

  const zoneById = new Map<string, ComposerStatusZone>()
  for (const zone of COMPOSER_STATUS_ZONES) {
    for (const id of zoneBuckets[zone]) {
      zoneById.set(id, zone)
    }
  }

  return {
    zones: zoneBuckets,
    visibleZones,
    topLeftIds: zoneBuckets['top-left'],
    topRightIds: zoneBuckets['top-right'],
    bottomLeftIds: zoneBuckets['bottom-left'],
    bottomRightIds: zoneBuckets['bottom-right'],
    visibleTopLeftIds: visibleZones['top-left'],
    visibleTopRightIds: visibleZones['top-right'],
    visibleBottomLeftIds: visibleZones['bottom-left'],
    visibleBottomRightIds: visibleZones['bottom-right'],
    leftIds: zoneBuckets['top-left'],
    rightIds: zoneBuckets['top-right'],
    visibleLeftIds: visibleZones['top-left'],
    visibleRightIds: visibleZones['top-right'],
    zoneById,
    hiddenSet,
    allOrderedIds: [
      ...zoneBuckets['top-left'],
      ...zoneBuckets['top-right'],
      ...zoneBuckets['bottom-left'],
      ...zoneBuckets['bottom-right'],
    ],
  }
}

function materializeOrders(
  items: readonly ComposerStatusItemDescriptor[],
  layout: ComposerStatusLayoutState,
): Record<ComposerStatusZone, string[]> {
  const reconciled = reconcileStatusLayout(items, layout)
  const known = new Set(reconciled.allOrderedIds)
  // Preserve unmounted plugin item IDs in their stored zone so hot-reload keeps layout preferences.
  return {
    'top-left': [...reconciled.topLeftIds, ...layout.topLeftOrder.filter(id => !known.has(id))],
    'top-right': [...reconciled.topRightIds, ...layout.topRightOrder.filter(id => !known.has(id))],
    'bottom-left': [...reconciled.bottomLeftIds, ...layout.bottomLeftOrder.filter(id => !known.has(id))],
    'bottom-right': [...reconciled.bottomRightIds, ...layout.bottomRightOrder.filter(id => !known.has(id))],
  }
}

function buildStateFromOrders(
  layout: ComposerStatusLayoutState,
  orders: Record<ComposerStatusZone, readonly string[]>,
): ComposerStatusLayoutState {
  return {
    ...layout,
    version: 2,
    hiddenIds: [...layout.hiddenIds],
    topLeftOrder: [...orders['top-left']],
    topRightOrder: [...orders['top-right']],
    bottomLeftOrder: [...orders['bottom-left']],
    bottomRightOrder: [...orders['bottom-right']],
  }
}

/**
 * Move `sourceId` into `targetZone` at an optional 0-based `targetIndex` (appending when omitted).
 * Supports reordering within any zone as well as cross-zone & cross-bar moves (including into an empty zone).
 */
export function moveStatusItem(
  items: readonly ComposerStatusItemDescriptor[],
  layout: ComposerStatusLayoutState,
  sourceId: string,
  targetZone: ComposerStatusZoneInput,
  targetIndex?: number,
): ComposerStatusLayoutState {
  const normalizedTarget = normalizeStatusZone(targetZone)
  if (!normalizedTarget || !sourceId || !items.some(item => item.id === sourceId)) return layout
  const orders = materializeOrders(items, layout)
  for (const zone of COMPOSER_STATUS_ZONES) {
    orders[zone] = orders[zone].filter(id => id !== sourceId)
  }
  const destination = orders[normalizedTarget]

  if (targetIndex === undefined || !Number.isFinite(targetIndex)) {
    destination.push(sourceId)
  } else {
    const clamped = Math.max(0, Math.min(destination.length, Math.trunc(targetIndex)))
    destination.splice(clamped, 0, sourceId)
  }

  return buildStateFromOrders(layout, orders)
}

/**
 * Move `sourceId` relative to a specific `dropTarget` (`before` or `after` `targetId`),
 * or append to `targetZone` when `dropTarget` is omitted.
 */
export function moveStatusItemRelative(
  items: readonly ComposerStatusItemDescriptor[],
  layout: ComposerStatusLayoutState,
  sourceId: string,
  targetZone: ComposerStatusZoneInput,
  dropTarget?: ComposerStatusDropTarget,
): ComposerStatusLayoutState {
  const normalizedTarget = normalizeStatusZone(targetZone)
  if (!normalizedTarget || !sourceId || !items.some(item => item.id === sourceId)) return layout
  if (dropTarget && dropTarget.targetId === sourceId) return layout

  const orders = materializeOrders(items, layout)
  for (const zone of COMPOSER_STATUS_ZONES) {
    orders[zone] = orders[zone].filter(id => id !== sourceId)
  }
  const destination = orders[normalizedTarget]

  if (dropTarget) {
    const anchorIndex = destination.indexOf(dropTarget.targetId)
    if (anchorIndex >= 0) {
      const insertAt = dropTarget.position === 'after' ? anchorIndex + 1 : anchorIndex
      destination.splice(insertAt, 0, sourceId)
      return buildStateFromOrders(layout, orders)
    }
  }

  destination.push(sourceId)
  return buildStateFromOrders(layout, orders)
}

/** Toggle or explicitly set whether `itemId` is visible in the composer dock bars. */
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
    version: 2,
    hiddenIds: nextVisible
      ? layout.hiddenIds.filter(id => id !== cleanId)
      : [...layout.hiddenIds, cleanId],
    topLeftOrder: [...layout.topLeftOrder],
    topRightOrder: [...layout.topRightOrder],
    bottomLeftOrder: [...layout.bottomLeftOrder],
    bottomRightOrder: [...layout.bottomRightOrder],
  }
}

/** Set whether the top composer status bar is collapsed into its centered horizontal handle. */
export function setTopBarCollapsed(
  layout: ComposerStatusLayoutState,
  collapsed: boolean,
): ComposerStatusLayoutState {
  if (Boolean(layout.topCollapsed) === collapsed) return layout
  return { ...layout, version: 2, topCollapsed: collapsed }
}

/** Set whether the bottom composer subcard is collapsed upward into its centered horizontal handle. */
export function setBottomSubcardCollapsed(
  layout: ComposerStatusLayoutState,
  collapsed: boolean,
): ComposerStatusLayoutState {
  if (Boolean(layout.bottomCollapsed) === collapsed) return layout
  return { ...layout, version: 2, bottomCollapsed: collapsed }
}

/** Set whether the top composer status bar defaults to collapsed on newly opened chats (and apply immediately). */
export function setDefaultTopBarCollapsed(
  layout: ComposerStatusLayoutState,
  collapsed: boolean,
): ComposerStatusLayoutState {
  if (Boolean(layout.defaultTopCollapsed) === collapsed && Boolean(layout.topCollapsed) === collapsed) {
    return layout
  }
  return {
    ...layout,
    version: 2,
    defaultTopCollapsed: collapsed,
    topCollapsed: collapsed,
  }
}

/** Set whether the bottom composer subcard defaults to collapsed on newly opened chats (and apply immediately). */
export function setDefaultBottomSubcardCollapsed(
  layout: ComposerStatusLayoutState,
  collapsed: boolean,
): ComposerStatusLayoutState {
  if (Boolean(layout.defaultBottomCollapsed) === collapsed && Boolean(layout.bottomCollapsed) === collapsed) {
    return layout
  }
  return {
    ...layout,
    version: 2,
    defaultBottomCollapsed: collapsed,
    bottomCollapsed: collapsed,
  }
}

/**
 * Resolve the initial composer status layout when a fresh composer dock mounts:
 * if default-collapse is enabled for a bar, start collapsed even if the previous session expanded it;
 * otherwise preserve the persisted manual collapse state.
 */
export function resolveInitialComposerStatusLayout(
  persisted: ComposerStatusLayoutState,
): ComposerStatusLayoutState {
  const topCollapsed = persisted.defaultTopCollapsed === true ? true : Boolean(persisted.topCollapsed)
  const bottomCollapsed = persisted.defaultBottomCollapsed === true ? true : Boolean(persisted.bottomCollapsed)
  if (
    Boolean(persisted.topCollapsed) === topCollapsed
    && Boolean(persisted.bottomCollapsed) === bottomCollapsed
  ) {
    return persisted
  }
  return {
    ...persisted,
    version: 2,
    topCollapsed,
    bottomCollapsed,
  }
}

/** Restore the built-in default zone, ordering, visibility, and collapse states for all indicators. */
export function resetStatusLayout(): ComposerStatusLayoutState {
  return {
    version: 2,
    hiddenIds: [],
    topLeftOrder: [],
    topRightOrder: [],
    bottomLeftOrder: [],
    bottomRightOrder: [],
    topCollapsed: false,
    bottomCollapsed: false,
    defaultTopCollapsed: false,
    defaultBottomCollapsed: false,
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
    const rawV2 = storage.getItem(COMPOSER_STATUS_LAYOUT_STORAGE_KEY)
    if (rawV2) return normalizeComposerStatusLayout(JSON.parse(rawV2))
    const rawV1 = storage.getItem(COMPOSER_STATUS_LAYOUT_V1_STORAGE_KEY)
    if (rawV1) {
      const migrated = normalizeComposerStatusLayout(JSON.parse(rawV1))
      // Persist migrated v2 state so subsequent reads stay on v2 cleanly.
      try {
        storage.setItem(COMPOSER_STATUS_LAYOUT_STORAGE_KEY, JSON.stringify(migrated))
      } catch { /* Ignore storage quota / read-only failures during migration. */ }
      return migrated
    }
    return DEFAULT_COMPOSER_STATUS_LAYOUT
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
    storage.setItem(COMPOSER_STATUS_LAYOUT_STORAGE_KEY, JSON.stringify(normalizeComposerStatusLayout(layout)))
  } catch { /* Ignore storage quota / privacy mode failures. */ }
}
