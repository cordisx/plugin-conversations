import type { CordisXSessionSummary } from 'cordisx/contracts'
import { isSessionPeerExplicitlyOffline, type MeshNodeCatalog, type MeshSessionLike } from './mesh-peer-meta.js'
import type { ConversationSection } from './organization.js'
import { key } from './session.js'
import { type GroupVisibleLimits, resolveVisibleSlice, type SectionSliceResult } from './sidebar-group-pagination.js'

export const OFFLINE_SUBGROUP_SUFFIX = '::__offline__'

export function offlineSubgroupSectionId(sectionId: string): string {
  return `${sectionId}${OFFLINE_SUBGROUP_SUFFIX}`
}

export function isOfflineSubgroupSectionId(sectionId: string): boolean {
  return sectionId.endsWith(OFFLINE_SUBGROUP_SUFFIX) && sectionId.length > OFFLINE_SUBGROUP_SUFFIX.length
}

/**
 * Pure derived partition of a section's visible (non-hidden) sessions into online
 * items and explicitly offline remote/Mesh items, preserving exact original order.
 * Never mutates pinned, group, or manual-order storage.
 */
export function partitionSectionOfflineSessions<T extends MeshSessionLike>(input: {
  readonly items: readonly T[]
  readonly meshCatalog: MeshNodeCatalog
  readonly enabled: boolean
}): {
  readonly onlineItems: readonly T[]
  readonly offlineItems: readonly T[]
} {
  const { items, meshCatalog, enabled } = input
  if (!enabled || !meshCatalog.hasMeshPeers || items.length === 0) {
    return { onlineItems: items, offlineItems: [] }
  }
  const onlineItems: T[] = []
  const offlineItems: T[] = []
  for (const item of items) {
    if (isSessionPeerExplicitlyOffline(item, meshCatalog)) {
      offlineItems.push(item)
    } else {
      onlineItems.push(item)
    }
  }
  if (offlineItems.length === 0) {
    return { onlineItems: items, offlineItems: [] }
  }
  return { onlineItems, offlineItems }
}

/**
 * Determines whether a section's `已离线` subgroup should be auto-expanded
 * (active selected session or its channel-task child resides inside it, or an
 * active sidebar search query matches items inside it).
 */
export function isOfflineSubgroupAutoExpanded(input: {
  readonly offlineItems: readonly CordisXSessionSummary[]
  readonly selectedKey?: string
  readonly searchActive: boolean
  readonly childrenByParentKey?: ReadonlyMap<string, readonly CordisXSessionSummary[]>
}): boolean {
  const { offlineItems, selectedKey, searchActive, childrenByParentKey } = input
  if (offlineItems.length === 0) return false
  if (searchActive) return true
  if (!selectedKey) return false
  return offlineItems.some(item => {
    const canonical = key(item.ref)
    if (canonical === selectedKey) return true
    const children = childrenByParentKey?.get(canonical)
    return Boolean(children?.some(child => key(child.ref) === selectedKey))
  })
}

export function isOfflineSubgroupCollapsed(input: {
  readonly sectionId: string
  readonly offlineItems: readonly CordisXSessionSummary[]
  readonly selectedKey?: string
  readonly searchActive: boolean
  readonly expandedMap: Readonly<Record<string, boolean>>
  readonly childrenByParentKey?: ReadonlyMap<string, readonly CordisXSessionSummary[]>
}): { readonly collapsed: boolean; readonly autoExpanded: boolean } {
  const autoExpanded = isOfflineSubgroupAutoExpanded(input)
  if (autoExpanded) return { collapsed: false, autoExpanded: true }
  const offlineId = offlineSubgroupSectionId(input.sectionId)
  return {
    collapsed: input.expandedMap[offlineId] !== true,
    autoExpanded: false,
  }
}

export function resolveSectionDisplaySlice(input: {
  readonly section: ConversationSection
  readonly meshCatalog: MeshNodeCatalog
  readonly autoCollapseOffline: boolean
  readonly expandedLimits: GroupVisibleLimits
  readonly hasMore: boolean
  readonly searchActive: boolean
  readonly sidebarFiltersActive: boolean
  readonly exhaustedSections?: ReadonlySet<string>
}): {
  readonly onlineSlice: SectionSliceResult<CordisXSessionSummary>
  readonly offlineItems: readonly CordisXSessionSummary[]
  readonly orderedKeys: readonly string[]
} {
  const {
    section,
    meshCatalog,
    autoCollapseOffline,
    expandedLimits,
    hasMore,
    searchActive,
    sidebarFiltersActive,
    exhaustedSections,
  } = input
  const { onlineItems, offlineItems } = partitionSectionOfflineSessions({
    items: section.items,
    meshCatalog,
    enabled: autoCollapseOffline,
  })
  const expectedOnlineTotal = section.expectedCount !== undefined
    ? Math.max(0, section.expectedCount - offlineItems.length)
    : undefined
  const onlineSlice = resolveVisibleSlice({
    sectionId: section.id,
    sectionKind: section.kind,
    items: onlineItems,
    expandedLimits,
    hasMore,
    searchActive,
    sidebarFiltersActive,
    expectedTotal: expectedOnlineTotal,
    serverExhausted: exhaustedSections?.has(section.id),
  })
  return {
    onlineSlice,
    offlineItems,
    orderedKeys: section.items.map(item => key(item.ref)),
  }
}
