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
 */
export function resolveVisibleSlice<T>(input: {
  readonly sectionId: string
  readonly sectionKind: ConversationSection['kind']
  readonly items: readonly T[]
  readonly expandedLimits: GroupVisibleLimits
  readonly hasMore: boolean
  readonly searchActive: boolean
}): SectionSliceResult<T> {
  const { sectionId, sectionKind, items, expandedLimits, hasMore, searchActive } = input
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
  const mayHaveMoreFromServer = hasMore && (
    totalLoaded >= visibleLimit
    || (hasExplicitLimit && totalLoaded >= DEFAULT_GROUP_VISIBLE_LIMIT)
  )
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
 * `展开更多` inside a group and whether an on-demand server page fetch is needed.
 */
export function computeExpandGroupAction(input: {
  readonly sectionId: string
  readonly totalLoaded: number
  readonly expandedLimits: GroupVisibleLimits
  readonly hasMore: boolean
  readonly loadingMore: boolean
}): ExpandGroupOutcome {
  const { sectionId, totalLoaded, expandedLimits, hasMore, loadingMore } = input
  const currentLimit = Math.max(
    DEFAULT_GROUP_VISIBLE_LIMIT,
    expandedLimits[sectionId] ?? DEFAULT_GROUP_VISIBLE_LIMIT,
  )
  const nextVisibleLimit = currentLimit + GROUP_VISIBLE_STEP
  const nextLimits: GroupVisibleLimits = {
    ...expandedLimits,
    [sectionId]: nextVisibleLimit,
  }
  const shouldLoadMore = hasMore && !loadingMore && totalLoaded < nextVisibleLimit
  return {
    nextLimits,
    nextVisibleLimit,
    shouldLoadMore,
  }
}

/**
 * Shows a single manual list-bottom `展开更多` button when more server pages
 * exist and the last visible section does not already end with one.
 */
export function shouldShowListLoadMoreFooter(input: {
  readonly sections: readonly ConversationSection[]
  readonly expandedLimits: GroupVisibleLimits
  readonly hasMore: boolean
  readonly searchActive: boolean
}): boolean {
  const { sections, expandedLimits, hasMore, searchActive } = input
  if (!hasMore || searchActive || sections.length === 0) return false
  const lastSection = sections[sections.length - 1]
  if (!lastSection || lastSection.collapsed) return true
  if (lastSection.kind === 'project-root' && lastSection.children?.length) {
    const rootSlice = resolveVisibleSlice({
      sectionId: lastSection.id,
      sectionKind: lastSection.kind,
      items: lastSection.children,
      expandedLimits,
      hasMore,
      searchActive,
    })
    return !rootSlice.showExpandMore
  }
  const slice = resolveVisibleSlice({
    sectionId: lastSection.id,
    sectionKind: lastSection.kind,
    items: lastSection.items,
    expandedLimits,
    hasMore,
    searchActive,
  })
  return !slice.showExpandMore
}
