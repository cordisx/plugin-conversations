import type { ConversationSection } from './organization.js'

export const DEFAULT_GROUP_VISIBLE_LIMIT = 10
export const GROUP_VISIBLE_STEP = 20

export type GroupVisibleLimits = Readonly<Record<string, number>>

export function isSectionCapped(section: Pick<ConversationSection, 'kind'>): boolean {
  return section.kind !== 'pinned'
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
  if (!serverExhausted) {
    if (sectionKind === 'project-root') {
      mayHaveMoreFromServer = !completeMetadata && hasMore && (
        totalLoaded >= visibleLimit
        || (hasExplicitLimit && totalLoaded >= DEFAULT_GROUP_VISIBLE_LIMIT)
      )
    } else if (expectedTotal !== undefined) {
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
