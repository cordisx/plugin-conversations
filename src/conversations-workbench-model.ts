export type WorkbenchDirection = 'horizontal' | 'vertical'
export type WorkbenchDropZone = 'left' | 'right' | 'top' | 'bottom' | 'center'

export type WorkbenchLeafNode = {
  readonly kind: 'leaf'
  readonly id: string
  readonly itemKey: string
}

export type WorkbenchBranchNode = {
  readonly kind: 'split'
  readonly id: string
  readonly direction: WorkbenchDirection
  readonly children: readonly WorkbenchNode[]
  readonly weights: readonly number[]
}

export type WorkbenchNode = WorkbenchLeafNode | WorkbenchBranchNode

export type WorkbenchLayout = {
  readonly version: 1
  readonly root: WorkbenchNode
  readonly focusedPaneId: string
  readonly maximizedPaneId?: string | null
}

export type WorkbenchExternalDrag = {
  readonly itemKey: string
  readonly label?: string
  readonly clientX: number
  readonly clientY: number
}

export type WorkbenchDragHandleProps = {
  readonly onPointerDown: (event: unknown) => void
  readonly 'data-workbench-drag-handle': 'true'
}

export type WorkbenchPaneRenderProps = {
  readonly paneId: string
  readonly itemKey: string
  readonly isFocused: boolean
  readonly isMultiPane: boolean
  readonly isMaximized: boolean
  readonly paneCount: number
  readonly canSplit: boolean
  readonly focusPane: () => void
  readonly splitPane: (direction: WorkbenchDirection, itemKey?: string) => void
  readonly closePane: () => void
  readonly toggleMaximize: () => void
  readonly dragHandleProps: WorkbenchDragHandleProps
}

export const WORKBENCH_CREATE_PREFIX = '__create__'
export const WORKBENCH_MAX_PANES = 6
export const WORKBENCH_NARROW_BREAKPOINT = 720
const DROP_EDGE_THRESHOLD = 0.26

let idSeq = 0
function nextId(prefix: string): string {
  idSeq = (idSeq + 1) % 1_000_000
  return `${prefix}-${Date.now().toString(36)}-${idSeq.toString(36)}`
}

export function isCreateWorkbenchItemKey(itemKey: string): boolean {
  return itemKey === WORKBENCH_CREATE_PREFIX || itemKey.startsWith(`${WORKBENCH_CREATE_PREFIX}:`)
}

export function createNewChatWorkbenchItemKey(suffix?: string): string {
  return suffix ? `${WORKBENCH_CREATE_PREFIX}:${suffix}` : WORKBENCH_CREATE_PREFIX
}

function normalizeWeights(weights: readonly number[]): number[] {
  const safe = weights.map(w => (typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : 1))
  const total = safe.reduce((a, b) => a + b, 0)
  return total <= 0 ? safe.map(() => 1 / safe.length) : safe.map(w => w / total)
}

export function createSinglePaneLayout(itemKey: string, paneId?: string): WorkbenchLayout {
  const id = paneId?.trim() || nextId('pane')
  return { version: 1, root: { kind: 'leaf', id, itemKey }, focusedPaneId: id, maximizedPaneId: null }
}

export function listWorkbenchLeaves(node: WorkbenchNode): readonly WorkbenchLeafNode[] {
  if (node.kind === 'leaf') return [node]
  const out: WorkbenchLeafNode[] = []
  for (const child of node.children) out.push(...listWorkbenchLeaves(child))
  return out
}

export function findLeafById(node: WorkbenchNode, paneId: string): WorkbenchLeafNode | undefined {
  if (node.kind === 'leaf') return node.id === paneId ? node : undefined
  for (const child of node.children) {
    const found = findLeafById(child, paneId)
    if (found) return found
  }
  return undefined
}

export function findLeafByItemKey(node: WorkbenchNode, itemKey: string): WorkbenchLeafNode | undefined {
  if (node.kind === 'leaf') return node.itemKey === itemKey ? node : undefined
  for (const child of node.children) {
    const found = findLeafByItemKey(child, itemKey)
    if (found) return found
  }
  return undefined
}

export function getWorkbenchOpenSessionKeys(layout: WorkbenchLayout): ReadonlySet<string> {
  const out = new Set<string>()
  for (const leaf of listWorkbenchLeaves(layout.root)) {
    if (!isCreateWorkbenchItemKey(leaf.itemKey)) out.add(leaf.itemKey)
  }
  return out
}

export function getWorkbenchFocusedItemKey(layout: WorkbenchLayout): string | null {
  return findLeafById(layout.root, layout.focusedPaneId)?.itemKey
    ?? listWorkbenchLeaves(layout.root)[0]?.itemKey
    ?? null
}

function mapLeaves(node: WorkbenchNode, fn: (leaf: WorkbenchLeafNode) => WorkbenchLeafNode): WorkbenchNode {
  if (node.kind === 'leaf') return fn(node)
  let changed = false
  const children = node.children.map(child => {
    const next = mapLeaves(child, fn)
    if (next !== child) changed = true
    return next
  })
  return changed ? { ...node, children } : node
}

function removeLeaf(node: WorkbenchNode, paneId: string): WorkbenchNode | null {
  if (node.kind === 'leaf') return node.id === paneId ? null : node
  const nextChildren: WorkbenchNode[] = []
  const nextWeights: number[] = []
  let changed = false
  for (let i = 0; i < node.children.length; i += 1) {
    const child = node.children[i]!
    const nextChild = removeLeaf(child, paneId)
    if (nextChild === null) {
      changed = true
      continue
    }
    if (nextChild !== child) changed = true
    nextChildren.push(nextChild)
    nextWeights.push(node.weights[i] ?? 1)
  }
  if (!changed) return node
  if (nextChildren.length === 0) return null
  if (nextChildren.length === 1) return nextChildren[0]!
  return { ...node, children: nextChildren, weights: normalizeWeights(nextWeights) }
}

function insertSplitAtLeaf(
  node: WorkbenchNode,
  targetPaneId: string,
  direction: WorkbenchDirection,
  insertBefore: boolean,
  newLeaf: WorkbenchLeafNode,
): { readonly node: WorkbenchNode; readonly inserted: boolean } {
  if (node.kind === 'leaf') {
    if (node.id !== targetPaneId) return { node, inserted: false }
    return {
      inserted: true,
      node: {
        kind: 'split',
        id: nextId('split'),
        direction,
        children: insertBefore ? [newLeaf, node] : [node, newLeaf],
        weights: [0.5, 0.5],
      },
    }
  }
  const directIdx = node.children.findIndex(c => c.kind === 'leaf' && c.id === targetPaneId)
  if (directIdx !== -1 && node.direction === direction) {
    const currentWeights = normalizeWeights(node.weights)
    const half = (currentWeights[directIdx] ?? 1 / node.children.length) / 2
    const insertIdx = insertBefore ? directIdx : directIdx + 1
    const children = [...node.children]
    const weights = [...currentWeights]
    weights[directIdx] = half
    children.splice(insertIdx, 0, newLeaf)
    weights.splice(insertIdx, 0, half)
    return { inserted: true, node: { ...node, children, weights: normalizeWeights(weights) } }
  }
  for (let i = 0; i < node.children.length; i += 1) {
    const res = insertSplitAtLeaf(node.children[i]!, targetPaneId, direction, insertBefore, newLeaf)
    if (res.inserted) {
      const children = [...node.children]
      children[i] = res.node
      return { inserted: true, node: { ...node, children } }
    }
  }
  return { node, inserted: false }
}

export function focusWorkbenchPane(layout: WorkbenchLayout, paneId: string): WorkbenchLayout {
  if (layout.focusedPaneId === paneId || !findLeafById(layout.root, paneId)) return layout
  return {
    ...layout,
    focusedPaneId: paneId,
    ...(layout.maximizedPaneId && layout.maximizedPaneId !== paneId ? { maximizedPaneId: null } : {}),
  }
}

export function replaceWorkbenchPaneItem(
  layout: WorkbenchLayout,
  paneId: string,
  itemKey: string,
): WorkbenchLayout {
  const existing = !isCreateWorkbenchItemKey(itemKey) ? findLeafByItemKey(layout.root, itemKey) : undefined
  if (existing && existing.id !== paneId) return focusWorkbenchPane(layout, existing.id)
  if (!findLeafById(layout.root, paneId)) return layout
  return {
    ...layout,
    root: mapLeaves(layout.root, leaf => (leaf.id === paneId ? { ...leaf, itemKey } : leaf)),
    focusedPaneId: paneId,
  }
}

export function moveOrSwapWorkbenchPane(
  layout: WorkbenchLayout,
  sourcePaneId: string,
  targetPaneId: string,
  zone: WorkbenchDropZone,
): WorkbenchLayout {
  if (sourcePaneId === targetPaneId) return focusWorkbenchPane(layout, targetPaneId)
  const source = findLeafById(layout.root, sourcePaneId)
  const target = findLeafById(layout.root, targetPaneId)
  if (!source || !target) return layout
  if (zone === 'center') {
    const root = mapLeaves(layout.root, leaf =>
      leaf.id === sourcePaneId
        ? { ...leaf, itemKey: target.itemKey }
        : leaf.id === targetPaneId
        ? { ...leaf, itemKey: source.itemKey }
        : leaf)
    return { ...layout, root, focusedPaneId: targetPaneId }
  }
  const pruned = removeLeaf(layout.root, sourcePaneId)
  if (!pruned) return layout
  const direction: WorkbenchDirection = zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical'
  const inserted = insertSplitAtLeaf(pruned, targetPaneId, direction, zone === 'left' || zone === 'top', source)
  return inserted.inserted
    ? { version: 1, root: inserted.node, focusedPaneId: source.id, maximizedPaneId: null }
    : layout
}

export function splitWorkbenchPane(
  layout: WorkbenchLayout,
  targetPaneId: string,
  zone: Exclude<WorkbenchDropZone, 'center'>,
  newItemKey: string,
  maxPanes = WORKBENCH_MAX_PANES,
): WorkbenchLayout {
  const existing = !isCreateWorkbenchItemKey(newItemKey) ? findLeafByItemKey(layout.root, newItemKey) : undefined
  if (existing) {
    return existing.id === targetPaneId
      ? focusWorkbenchPane(layout, targetPaneId)
      : moveOrSwapWorkbenchPane(layout, existing.id, targetPaneId, zone)
  }
  if (listWorkbenchLeaves(layout.root).length >= maxPanes) return focusWorkbenchPane(layout, targetPaneId)
  if (!findLeafById(layout.root, targetPaneId)) return layout
  const newLeaf: WorkbenchLeafNode = { kind: 'leaf', id: nextId('pane'), itemKey: newItemKey }
  const direction: WorkbenchDirection = zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical'
  const inserted = insertSplitAtLeaf(layout.root, targetPaneId, direction, zone === 'left' || zone === 'top', newLeaf)
  return inserted.inserted
    ? { version: 1, root: inserted.node, focusedPaneId: newLeaf.id, maximizedPaneId: null }
    : layout
}

export function closeWorkbenchPane(
  layout: WorkbenchLayout,
  paneId: string,
  fallbackItemKey = WORKBENCH_CREATE_PREFIX,
): WorkbenchLayout {
  const leaves = listWorkbenchLeaves(layout.root)
  const idx = leaves.findIndex(leaf => leaf.id === paneId)
  if (idx === -1) return layout
  if (leaves.length <= 1) {
    return leaves[0]!.itemKey === fallbackItemKey
      ? layout
      : {
        ...layout,
        root: { ...leaves[0]!, itemKey: fallbackItemKey },
        focusedPaneId: leaves[0]!.id,
        maximizedPaneId: null,
      }
  }
  const nextRoot = removeLeaf(layout.root, paneId)
  if (!nextRoot) return layout
  const remaining = listWorkbenchLeaves(nextRoot)
  const nextFocus = layout.focusedPaneId === paneId
    ? (remaining[Math.min(idx, remaining.length - 1)]?.id ?? remaining[0]!.id)
    : layout.focusedPaneId
  return {
    version: 1,
    root: nextRoot,
    focusedPaneId: nextFocus,
    maximizedPaneId: layout.maximizedPaneId === paneId ? null : (layout.maximizedPaneId ?? null),
  }
}

export function pruneWorkbenchItems(
  layout: WorkbenchLayout,
  removedKeys: ReadonlySet<string>,
  fallbackItemKey = WORKBENCH_CREATE_PREFIX,
): WorkbenchLayout {
  let next = layout
  for (const leaf of listWorkbenchLeaves(layout.root)) {
    if (removedKeys.has(leaf.itemKey)) {
      next = closeWorkbenchPane(next, leaf.id, fallbackItemKey)
    }
  }
  return next
}

export function computeWorkbenchDropZone(
  rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  clientX: number,
  clientY: number,
): WorkbenchDropZone | null {
  if (rect.width <= 0 || rect.height <= 0) return null
  const relX = (clientX - rect.left) / rect.width
  const relY = (clientY - rect.top) / rect.height
  if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return null
  const distances: { readonly zone: Exclude<WorkbenchDropZone, 'center'>; readonly dist: number }[] = [
    { zone: 'left', dist: relX },
    { zone: 'right', dist: 1 - relX },
    { zone: 'top', dist: relY },
    { zone: 'bottom', dist: 1 - relY },
  ]
  distances.sort((a, b) => a.dist - b.dist)
  return distances[0]!.dist <= DROP_EDGE_THRESHOLD ? distances[0]!.zone : 'center'
}

export function hitTestSplitWorkbenchDropTarget(
  clientX: number,
  clientY: number,
): { readonly paneId: string; readonly zone: WorkbenchDropZone } | null {
  if (typeof document === 'undefined') return null
  const root = document.querySelector<HTMLElement>('[data-workbench-root="true"]')
  if (!root) return null
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-workbench-pane-id]'))) {
    const paneId = el.dataset.workbenchPaneId
    if (!paneId) continue
    const zone = computeWorkbenchDropZone(el.getBoundingClientRect(), clientX, clientY)
    if (zone) return { paneId, zone }
  }
  return null
}

export function sanitizeWorkbenchLayout(raw: unknown, fallbackItemKey: string): WorkbenchLayout {
  const seenIds = new Set<string>()
  const sanitizeNode = (input: unknown): WorkbenchNode | null => {
    if (!input || typeof input !== 'object') return null
    const rec = input as Record<string, unknown>
    if (rec.kind === 'leaf') {
      const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : nextId('pane')
      const itemKey = typeof rec.itemKey === 'string' && rec.itemKey.trim() ? rec.itemKey.trim() : ''
      if (!itemKey || seenIds.has(id)) return null
      seenIds.add(id)
      return { kind: 'leaf', id, itemKey }
    }
    if (rec.kind === 'split') {
      const direction: WorkbenchDirection = rec.direction === 'vertical' ? 'vertical' : 'horizontal'
      const rawChildren = Array.isArray(rec.children) ? rec.children : []
      const rawWeights = Array.isArray(rec.weights) ? rec.weights : []
      const children: WorkbenchNode[] = []
      const weights: number[] = []
      for (let i = 0; i < rawChildren.length; i += 1) {
        const sanitized = sanitizeNode(rawChildren[i])
        if (!sanitized) continue
        children.push(sanitized)
        const w = rawWeights[i]
        weights.push(typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : 1)
      }
      if (children.length === 0) return null
      if (children.length === 1) return children[0]!
      const id = typeof rec.id === 'string' && rec.id.trim() && !seenIds.has(rec.id.trim())
        ? rec.id.trim()
        : nextId('split')
      seenIds.add(id)
      return { kind: 'split', id, direction, children, weights: normalizeWeights(weights) }
    }
    return null
  }
  if (!raw || typeof raw !== 'object') return createSinglePaneLayout(fallbackItemKey)
  const rec = raw as Record<string, unknown>
  const root = sanitizeNode(rec.root)
  if (!root) return createSinglePaneLayout(fallbackItemKey)
  const leaves = listWorkbenchLeaves(root)
  if (leaves.length === 0) return createSinglePaneLayout(fallbackItemKey)
  const focusedPaneId = typeof rec.focusedPaneId === 'string' && findLeafById(root, rec.focusedPaneId)
    ? rec.focusedPaneId
    : leaves[0]!.id
  const maximizedPaneId = typeof rec.maximizedPaneId === 'string'
      && leaves.length > 1
      && findLeafById(root, rec.maximizedPaneId)
    ? rec.maximizedPaneId
    : null
  return { version: 1, root, focusedPaneId, maximizedPaneId }
}

export function buildWorkbenchStorageKey(hostId: string): string {
  return `cordisx:conversations:workbench:v1:${hostId || 'default'}`
}

export function readPersistedWorkbenchLayout(hostId: string, fallbackItemKey: string): WorkbenchLayout {
  if (typeof window === 'undefined' || !window.localStorage) return createSinglePaneLayout(fallbackItemKey)
  try {
    const raw = window.localStorage.getItem(buildWorkbenchStorageKey(hostId))
    if (!raw) return createSinglePaneLayout(fallbackItemKey)
    return sanitizeWorkbenchLayout(JSON.parse(raw), fallbackItemKey)
  } catch {
    return createSinglePaneLayout(fallbackItemKey)
  }
}

export function writePersistedWorkbenchLayout(hostId: string, layout: WorkbenchLayout): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(buildWorkbenchStorageKey(hostId), JSON.stringify(layout))
  } catch { /* Persistence is best-effort. */ }
}

export function shouldUseRightDockPaneCover(
  containerWidthPx: number | undefined,
  minSideBySideWidthPx: number,
  isMobileOverlay: boolean,
  effectiveFullscreen: boolean,
): boolean {
  if (isMobileOverlay || effectiveFullscreen) return false
  return typeof containerWidthPx === 'number' && containerWidthPx > 0 && containerWidthPx < minSideBySideWidthPx
}
