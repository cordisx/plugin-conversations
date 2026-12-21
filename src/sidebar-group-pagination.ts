import type { CordisXSessionSummary } from 'cordisx/contracts'
import { filterLocallyArchivedSessions } from './archived-sessions.js'
import { buildChannelTaskHierarchy } from './channel-task.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import {
  type ConversationSection,
  CUSTOM_UNGROUPED_SECTION_ID,
  isSectionCollapsed,
  type OrganizationState,
} from './organization.js'
import { isPinnedSectionLabel } from './organization-helpers.js'
import { key } from './session.js'

export const DEFAULT_GROUP_VISIBLE_LIMIT = 10
export const GROUP_VISIBLE_STEP = 20

export type GroupVisibleLimits = Readonly<Record<string, number>>

export function isSectionCapped(section: Pick<ConversationSection, 'kind'>): boolean {
  return section.kind !== 'pinned'
}

/**
 * Counts how many top-level, non-archived, non-pinned sessions in `sessions`
 * currently belong to the `最近` (`ungrouped`) bucket under the given `org` state.
 */
export function countLoadedUngroupedSessions(
  sessions: readonly CordisXSessionSummary[],
  org?: OrganizationState,
): number {
  const visible = org ? filterLocallyArchivedSessions(sessions, org.archivedSessions) : sessions
  const topLevel = buildChannelTaskHierarchy({ sessions: visible }).topLevelSessions
  let count = 0
  for (const session of topLevel) {
    const native = readNativeSessionMetadata(session)
    if (native.archived) continue
    const canonical = key(session.ref)
    const meta = org?.sessions[canonical]
    const pinned = meta?.pinned ?? native.pinned
    if (pinned) continue
    if (meta?.groupId && org?.groups.some(group => group.id === meta.groupId)) continue
    if (meta?.unassignedGroup) {
      count += 1
      continue
    }
    if (native.groupName && !isPinnedSectionLabel(native.groupName)) continue
    if (native.projectName) continue
    count += 1
  }
  return count
}

/**
 * Whether an initial catalog Page 1 left the expanded `最近` (`ungrouped`) section
 * with fewer than `DEFAULT_GROUP_VISIBLE_LIMIT` (10) items even though the server
 * reports more ungrouped sessions exist.
 */
export function needsInitialUngroupedTopUp(input: {
  readonly sessions: readonly CordisXSessionSummary[]
  readonly ungroupedCount?: number
  readonly org?: OrganizationState
}): boolean {
  const { sessions, ungroupedCount, org } = input
  if (ungroupedCount === undefined || ungroupedCount <= 0) return false
  if (org && org.groupMode !== 'custom') return false
  if (org && isSectionCollapsed(org, CUSTOM_UNGROUPED_SECTION_ID)) return false
  const loaded = countLoadedUngroupedSessions(sessions, org)
  return loaded < Math.min(ungroupedCount, DEFAULT_GROUP_VISIBLE_LIMIT)
}

/**
 * Whether an expanded (or about-to-expand) section has fewer than the default
 * 10 visible items and should trigger one targeted section fetch from the server.
 */
export function shouldAutoFillSectionOnExpand(input: {
  readonly section: Pick<ConversationSection, 'id' | 'kind' | 'items' | 'expectedCount' | 'nativeFilter'>
  readonly searchActive: boolean
  readonly hasMore: boolean
  readonly hasLoader: boolean
  readonly isLoading: boolean
  readonly isExhausted: boolean
}): boolean {
  const { section, searchActive, hasMore, hasLoader, isLoading, isExhausted } = input
  if (searchActive || !hasLoader || !section.nativeFilter || isLoading || isExhausted) return false
  if (!isSectionCapped(section)) return false
  if (section.items.length >= DEFAULT_GROUP_VISIBLE_LIMIT) return false
  if (section.expectedCount !== undefined) {
    return section.items.length < section.expectedCount
  }
  return section.kind === 'ungrouped' && hasMore
}

export type SectionSliceResult<T> = {
  readonly visible: readonly T[]
  readonly totalLoaded: number
  readonly visibleLimit: number
  readonly hasHiddenLocal: boolean
  readonly showExpandMore: boolean
  readonly capped: boolean
}

/**
 * Slices a sidebar group's children (sessions or nested project folders) to the
 * initial 10-item cap for every group except `置顶` (`pinned`). Search mode
 * always bypasses the cap so search hits are never hidden.
 *
 * `展开更多` ONLY lives inside expanded non-pinned groups (never at sidebar root).
 */
export function resolveVisibleSlice<T>(input: {
  readonly sectionId: string
  readonly sectionKind: ConversationSection['kind']
  readonly items: readonly T[]
  readonly expandedLimits: GroupVisibleLimits
  readonly hasMore: boolean
  readonly searchActive: boolean
  readonly sidebarFiltersActive?: boolean
  readonly expectedTotal?: number
  readonly serverExhausted?: boolean
  readonly completeMetadata?: boolean
}): SectionSliceResult<T> {
  const {
    sectionId,
    sectionKind,
    items,
    expandedLimits,
    hasMore,
    searchActive,
    sidebarFiltersActive = false,
    expectedTotal,
    serverExhausted = false,
    completeMetadata = false,
  } = input
  const totalLoaded = items.length
  const capped = !searchActive && isSectionCapped({ kind: sectionKind })
  if (!capped) {
    return {
      visible: items,
      totalLoaded,
      visibleLimit: totalLoaded,
      hasHiddenLocal: false,
      showExpandMore: false,
      capped: false,
    }
  }
  const hasExplicitLimit = Object.hasOwn(expandedLimits, sectionId)
  const visibleLimit = Math.max(
    DEFAULT_GROUP_VISIBLE_LIMIT,
    expandedLimits[sectionId] ?? DEFAULT_GROUP_VISIBLE_LIMIT,
  )
  const visible = totalLoaded > visibleLimit ? items.slice(0, visibleLimit) : items
  const hasHiddenLocal = totalLoaded > visibleLimit
  let mayHaveMoreFromServer = false
  if (!serverExhausted && !(sidebarFiltersActive && !hasMore)) {
    if (sectionKind === 'project-root') {
      mayHaveMoreFromServer = !completeMetadata && hasMore && (
        totalLoaded >= visibleLimit
        || (hasExplicitLimit && totalLoaded >= DEFAULT_GROUP_VISIBLE_LIMIT)
      )
    } else if (expectedTotal !== undefined && !sidebarFiltersActive) {
      mayHaveMoreFromServer = expectedTotal > totalLoaded
    } else if (sectionKind === 'ungrouped') {
      mayHaveMoreFromServer = hasMore
    } else {
      mayHaveMoreFromServer = hasMore && (
        totalLoaded >= visibleLimit
        || (hasExplicitLimit && totalLoaded >= DEFAULT_GROUP_VISIBLE_LIMIT)
      )
    }
  }
  return {
    visible,
    totalLoaded,
    visibleLimit,
    hasHiddenLocal,
    showExpandMore: hasHiddenLocal || mayHaveMoreFromServer,
    capped: true,
  }
}

export type ExpandGroupOutcome = {
  readonly nextLimits: GroupVisibleLimits
  readonly nextVisibleLimit: number
  readonly shouldLoadMore: boolean
}

/**
 * Computes the next visible batch limit (+20 items) when the user clicks
 * `展开更多` inside a group and whether an on-demand server fetch is needed.
 */
export function computeExpandGroupAction(input: {
  readonly sectionId: string
  readonly sectionKind?: ConversationSection['kind']
  readonly totalLoaded: number
  readonly expandedLimits: GroupVisibleLimits
  readonly hasMore: boolean
  readonly loadingMore: boolean
  readonly expectedTotal?: number
  readonly serverExhausted?: boolean
  readonly hasDedicatedLoader?: boolean
  readonly completeMetadata?: boolean
}): ExpandGroupOutcome {
  const {
    sectionId,
    sectionKind,
    totalLoaded,
    expandedLimits,
    hasMore,
    loadingMore,
    expectedTotal,
    serverExhausted = false,
    hasDedicatedLoader = false,
    completeMetadata = false,
  } = input
  const currentLimit = Math.max(
    DEFAULT_GROUP_VISIBLE_LIMIT,
    expandedLimits[sectionId] ?? DEFAULT_GROUP_VISIBLE_LIMIT,
  )
  const nextVisibleLimit = currentLimit + GROUP_VISIBLE_STEP
  const nextLimits: GroupVisibleLimits = {
    ...expandedLimits,
    [sectionId]: nextVisibleLimit,
  }
  if (sectionKind === 'project-root' && completeMetadata) {
    return {
      nextLimits,
      nextVisibleLimit,
      shouldLoadMore: false,
    }
  }
  const hasServerRemainder = hasDedicatedLoader
    ? (expectedTotal !== undefined ? totalLoaded < expectedTotal : hasMore)
    : hasMore
  const shouldLoadMore = !serverExhausted
    && !loadingMore
    && hasServerRemainder
    && (totalLoaded < nextVisibleLimit || totalLoaded === 0)
  return {
    nextLimits,
    nextVisibleLimit,
    shouldLoadMore,
  }
}
