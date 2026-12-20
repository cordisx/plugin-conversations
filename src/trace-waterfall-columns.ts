import type {
  WaterfallEntry,
  WaterfallEntryCategory,
  WaterfallEntryStatus,
  WaterfallFilterKind,
} from './trace-waterfall-model.js'

export type WaterfallColumnId = 'name' | 'status' | 'type' | 'size' | 'time' | 'trigger'

export type WaterfallTriggerSortMode = 'turn-desc' | 'node-desc'

export type WaterfallSortDirection = 'asc' | 'desc' | WaterfallTriggerSortMode

export type WaterfallColumnSort =
  | {
    readonly column: Exclude<WaterfallColumnId, 'trigger'>
    readonly direction: 'asc' | 'desc'
  }
  | {
    readonly column: 'trigger'
    readonly direction: WaterfallTriggerSortMode
  }

export type WaterfallColumnFilters = {
  readonly nameQuery: string
  readonly toolNames: readonly string[]
  readonly statuses: readonly WaterfallEntryStatus[]
  readonly categories: readonly WaterfallEntryCategory[]
  readonly minTokens: number
  readonly minDurationMs: number
}

export const EMPTY_WATERFALL_COLUMN_FILTERS: WaterfallColumnFilters = {
  nameQuery: '',
  toolNames: [],
  statuses: [],
  categories: [],
  minTokens: 0,
  minDurationMs: 0,
}

export const WATERFALL_STATUS_OPTIONS: readonly WaterfallEntryStatus[] = [
  'completed',
  'failed',
  'declined',
  'retry',
  'in-progress',
]

export const WATERFALL_CATEGORY_OPTIONS: readonly WaterfallEntryCategory[] = [
  'reasoning',
  'tool',
  'notable-tool',
  'message',
  'error',
]

export const SIZE_THRESHOLD_PRESETS: readonly number[] = [0, 1000, 10_000, 50_000]

export const DURATION_THRESHOLD_PRESETS: readonly number[] = [0, 100, 1000, 5000]

const STATUS_SORT_RANK: Readonly<Record<WaterfallEntryStatus, number>> = {
  failed: 0,
  declined: 1,
  retry: 2,
  'in-progress': 3,
  completed: 4,
}

const CATEGORY_SORT_RANK: Readonly<Record<WaterfallEntryCategory, number>> = {
  error: 0,
  'notable-tool': 1,
  tool: 2,
  reasoning: 3,
  message: 4,
}

export type WaterfallColumnFacets = {
  readonly topNames: readonly { readonly name: string; readonly count: number }[]
  readonly statusCounts: Readonly<Record<WaterfallEntryStatus, number>>
  readonly categoryCounts: Readonly<Record<WaterfallEntryCategory, number>>
}

/** Collect facet counts from the active waterfall dataset for per-column filter menus. */
export function collectColumnFacetCounts(entries: readonly WaterfallEntry[]): WaterfallColumnFacets {
  const nameMap = new Map<string, number>()
  const statusCounts: Record<WaterfallEntryStatus, number> = {
    completed: 0,
    failed: 0,
    declined: 0,
    retry: 0,
    'in-progress': 0,
  }
  const categoryCounts: Record<WaterfallEntryCategory, number> = {
    reasoning: 0,
    tool: 0,
    'notable-tool': 0,
    message: 0,
    error: 0,
  }

  for (const entry of entries) {
    nameMap.set(entry.name, (nameMap.get(entry.name) ?? 0) + 1)
    statusCounts[entry.status] += 1
    if (entry.category === 'error' || entry.isError || entry.isRetry) {
      categoryCounts.error += 1
    }
    if (entry.category !== 'error') {
      categoryCounts[entry.category] += 1
    }
  }

  const topNames = Array.from(nameMap.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([name, count]) => ({ name, count }))

  return { topNames, statusCounts, categoryCounts }
}

/** Resolve effective category selections taking top-bar `typeFilter` into account when column overrides are empty. */
export function resolveEffectiveCategoryFilter(
  categories: readonly WaterfallEntryCategory[],
  typeFilter: WaterfallFilterKind,
): readonly WaterfallEntryCategory[] {
  if (categories.length > 0) return categories
  if (typeFilter === 'reasoning') return ['reasoning']
  if (typeFilter === 'tool') return ['tool', 'notable-tool']
  if (typeFilter === 'message') return ['message']
  if (typeFilter === 'error') return ['error']
  return []
}

function matchesColumnCategories(
  entry: WaterfallEntry,
  categories: readonly WaterfallEntryCategory[],
): boolean {
  if (categories.length === 0) return true
  for (const cat of categories) {
    if (cat === 'error') {
      if (entry.category === 'error' || entry.isError || entry.isRetry) return true
    } else if (entry.category === cat) {
      return true
    }
  }
  return false
}

export function hasActiveColumnFilters(filters: WaterfallColumnFilters): boolean {
  return (
    filters.nameQuery.trim().length > 0
    || filters.toolNames.length > 0
    || filters.statuses.length > 0
    || filters.categories.length > 0
    || filters.minTokens > 0
    || filters.minDurationMs > 0
  )
}

export function isColumnFilterActive(
  filters: WaterfallColumnFilters,
  column: WaterfallColumnId,
  typeFilter: WaterfallFilterKind = 'all',
): boolean {
  if (column === 'name') {
    return filters.nameQuery.trim().length > 0 || filters.toolNames.length > 0
  }
  if (column === 'status') return filters.statuses.length > 0
  if (column === 'type') return filters.categories.length > 0 || typeFilter !== 'all'
  if (column === 'size') return filters.minTokens > 0
  if (column === 'time') return filters.minDurationMs > 0
  return false
}

export function resetSingleColumnFilter(
  filters: WaterfallColumnFilters,
  column: WaterfallColumnId,
): WaterfallColumnFilters {
  if (column === 'name') return { ...filters, nameQuery: '', toolNames: [] }
  if (column === 'status') return { ...filters, statuses: [] }
  if (column === 'type') return { ...filters, categories: [] }
  if (column === 'size') return { ...filters, minTokens: 0 }
  if (column === 'time') return { ...filters, minDurationMs: 0 }
  return filters
}

/**
 * Return true when the active sort order keeps entries grouped consecutively by turn
 * (`null` default ascending or `trigger:turn-desc`), so per-turn divider bands remain coherent.
 */
export function isTurnGroupedSort(sort: WaterfallColumnSort | null): boolean {
  return sort === null || (sort.column === 'trigger' && sort.direction === 'turn-desc')
}

function compareEntriesByColumn(
  a: WaterfallEntry,
  b: WaterfallEntry,
  sort: WaterfallColumnSort,
): number {
  if (sort.column === 'trigger') {
    if (sort.direction === 'turn-desc') {
      return b.turnNumber - a.turnNumber || a.itemIndex - b.itemIndex
    }
    // 'node-desc': strictly reverse all step nodes globally by trigger time / appearance order.
    if (a.absStartMs !== undefined && b.absStartMs !== undefined && a.absStartMs !== b.absStartMs) {
      return b.absStartMs - a.absStartMs
    }
    return b.turnNumber - a.turnNumber || b.itemIndex - a.itemIndex
  }

  const dir = sort.direction === 'asc' ? 1 : -1
  const tieBreak = a.turnNumber - b.turnNumber || a.itemIndex - b.itemIndex

  if (sort.column === 'name') {
    const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    return cmp !== 0 ? cmp * dir : tieBreak
  }

  if (sort.column === 'status') {
    const cmp = STATUS_SORT_RANK[a.status] - STATUS_SORT_RANK[b.status]
    return cmp !== 0 ? cmp * dir : tieBreak
  }

  if (sort.column === 'type') {
    const toneA: WaterfallEntryCategory = a.isError ? 'error' : a.category
    const toneB: WaterfallEntryCategory = b.isError ? 'error' : b.category
    const cmp = CATEGORY_SORT_RANK[toneA] - CATEGORY_SORT_RANK[toneB]
    if (cmp !== 0) return cmp * dir
    const nameCmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    return nameCmp !== 0 ? nameCmp : tieBreak
  }

  if (sort.column === 'size') {
    const tokCmp = a.estTokens - b.estTokens
    if (tokCmp !== 0) return tokCmp * dir
    const byteCmp = a.byteSize - b.byteSize
    return byteCmp !== 0 ? byteCmp * dir : tieBreak
  }

  // 'time': timed entries sort ahead of untimed entries in both directions so missing timings stay at the bottom.
  const aHasDur = a.durationMs !== undefined
  const bHasDur = b.durationMs !== undefined
  if (aHasDur && bHasDur) {
    const durCmp = (a.durationMs as number) - (b.durationMs as number)
    return durCmp !== 0 ? durCmp * dir : tieBreak
  }
  if (aHasDur !== bHasDur) return aHasDur ? -1 : 1
  const widthCmp = a.widthPct - b.widthPct
  return widthCmp !== 0 ? widthCmp * dir : tieBreak
}

/**
 * Apply per-column filters (name, status, type, min tokens, min duration) and optional column sorting
 * while preserving chronological order when `sort` is null.
 */
export function applyWaterfallColumnFiltersAndSort(
  entries: readonly WaterfallEntry[],
  options: {
    readonly columnFilters: WaterfallColumnFilters
    readonly sort?: WaterfallColumnSort | null
  },
): readonly WaterfallEntry[] {
  const { columnFilters, sort } = options
  const needle = columnFilters.nameQuery.trim().toLowerCase()
  const toolNameSet = columnFilters.toolNames.length > 0 ? new Set(columnFilters.toolNames) : undefined
  const statusSet = columnFilters.statuses.length > 0 ? new Set(columnFilters.statuses) : undefined

  const filtered = entries.filter(entry => {
    if (needle) {
      const hay = `${entry.name} ${entry.sublabel}`.toLowerCase()
      if (!hay.includes(needle)) return false
    }
    if (toolNameSet && !toolNameSet.has(entry.name)) return false
    if (statusSet && !statusSet.has(entry.status)) return false
    if (!matchesColumnCategories(entry, columnFilters.categories)) return false
    if (columnFilters.minTokens > 0 && entry.estTokens < columnFilters.minTokens) return false
    if (columnFilters.minDurationMs > 0) {
      if (entry.durationMs === undefined || entry.durationMs < columnFilters.minDurationMs) return false
    }
    return true
  })

  if (!sort) return filtered
  return [...filtered].sort((a, b) => compareEntriesByColumn(a, b, sort))
}
