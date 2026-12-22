import type { CordisXModelDescriptor, CordisXSessionSummary } from 'cordisx/contracts'
import { useEffect, useRef, useState } from 'cordisx/react'
import {
  type ConversationSidebarFilterContribution,
  type ConversationsSidebarFilterRegistryService,
  evaluateSidebarFilters,
  formatSidebarFilterActiveSummary,
  getDefaultConversationSidebarFilterRegistry,
  isSidebarFilterValueActive,
  isSidebarFilterVisible,
  mergeSidebarFilterServerQueries,
  resolveLocalizedSidebarFilterText,
  resolveSidebarFilterOptions,
  type SidebarFilterCatalogContext,
  type SidebarFilterLocale,
  type SidebarFilterOption,
} from './conversation-sidebar-filter-contract.js'
import type { Copy } from './locales.js'
import {
  createFallbackMeshDeviceFilterContribution,
  MESH_DEVICE_SIDEBAR_FILTER_ID,
  meshNodeFilterToSidebarValues,
  sidebarValuesToMeshNodeFilter,
} from './mesh-sidebar-filter-fallback.js'
import type { MeshNodeCatalog, MeshNodeFilter } from './mesh-peer-meta.js'
import type {
  ExtendedTasksListInput,
  NativeGroupDescriptor,
  NativeProjectDescriptor,
} from './native-session-metadata.js'
import type { RuntimeTarget } from './runtime-targets.js'

export type ServerFilteredCatalogMeta = {
  readonly nativeGroups: readonly NativeGroupDescriptor[]
  readonly nativeProjects: readonly NativeProjectDescriptor[]
  readonly ungroupedCount?: number
}

/**
 * Resolve which first-level native group/project metadata should back the sidebar.
 * When a server-backed filter (such as `mesh:device`) is active and the server returned
 * filtered metadata for that exact query, keep those filtered groups instead of clearing them.
 */
export function resolveSidebarCatalogMeta(input: {
  readonly sidebarFiltersActive: boolean
  readonly serverQueryProviderIds?: readonly string[]
  readonly allActiveFiltersServerBacked: boolean
  readonly nativeGroups: readonly NativeGroupDescriptor[]
  readonly nativeProjects: readonly NativeProjectDescriptor[]
  readonly ungroupedCount?: number
  readonly serverFilterMeta?: ServerFilteredCatalogMeta
}): ServerFilteredCatalogMeta {
  if (!input.sidebarFiltersActive) {
    return {
      nativeGroups: input.nativeGroups,
      nativeProjects: input.nativeProjects,
      ...(input.ungroupedCount !== undefined ? { ungroupedCount: input.ungroupedCount } : {}),
    }
  }
  if (
    input.serverFilterMeta
    && input.allActiveFiltersServerBacked
    && Boolean(input.serverQueryProviderIds?.length)
  ) {
    return input.serverFilterMeta
  }
  return { nativeGroups: [], nativeProjects: [] }
}

export type ResolvedSidebarFilterItem = {
  readonly contribution: ConversationSidebarFilterContribution
  readonly label: string
  readonly value: unknown
  readonly active: boolean
  readonly summary?: string
  readonly options: readonly SidebarFilterOption[]
}

export type UseSidebarFiltersInput = {
  readonly t: Copy
  readonly sessions: readonly CordisXSessionSummary[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly searchTerm: string
  readonly meshCatalog: MeshNodeCatalog
  readonly registry?: ConversationsSidebarFilterRegistryService
  readonly controlledMeshNodeFilter?: MeshNodeFilter
  readonly onMeshNodeFilterChange?: (next: MeshNodeFilter) => void
}

export type UseSidebarFiltersResult = {
  readonly locale: SidebarFilterLocale
  readonly context: SidebarFilterCatalogContext
  readonly visibleItems: readonly ResolvedSidebarFilterItem[]
  readonly activeItems: readonly ResolvedSidebarFilterItem[]
  readonly activeCount: number
  readonly hasActiveFilters: boolean
  readonly filterSignature: string
  readonly filteredSessions: readonly CordisXSessionSummary[]
  readonly serverQuery: Partial<ExtendedTasksListInput>
  readonly setFilterValue: (id: string, nextValue: unknown) => void
  readonly resetFilter: (id: string) => void
  readonly resetAllFilters: () => void
}

export function resolveSidebarFilterLocale(t: Copy): SidebarFilterLocale {
  return t('sessions') === '会话' ? 'zh-CN' : 'en'
}

/** Notify an external catalog loader whenever the active server-query `providerIds` signature changes. */
export function useSidebarServerQuerySync(
  serverQuery: Partial<ExtendedTasksListInput>,
  onServerQueryChange: ((query: Partial<ExtendedTasksListInput>) => void) | undefined,
): void {
  const providerIds = Array.isArray(serverQuery.providerIds)
    ? [...new Set(serverQuery.providerIds.filter(id => typeof id === 'string' && id.trim().length > 0))]
      .sort((a, b) => a.localeCompare(b))
    : []
  const sig = providerIds.join('\0')
  const hadFilterRef = useRef(false)
  const callbackRef = useRef(onServerQueryChange)
  callbackRef.current = onServerQueryChange
  useEffect(() => {
    const callback = callbackRef.current
    if (!callback || (sig.length === 0 && !hadFilterRef.current)) return
    hadFilterRef.current = sig.length > 0
    callback(sig.length > 0 ? { ...serverQuery, providerIds } : {})
  }, [sig])
}

export function useSidebarFilters({
  t,
  sessions,
  models,
  runtimeTargets,
  searchTerm,
  meshCatalog,
  registry,
  controlledMeshNodeFilter,
  onMeshNodeFilterChange,
}: UseSidebarFiltersInput): UseSidebarFiltersResult {
  const effectiveRegistry = registry ?? getDefaultConversationSidebarFilterRegistry()
  const [, setRevision] = useState(0)
  const [values, setValues] = useState<Readonly<Record<string, unknown>>>({})

  // Subscribe to registry add/remove events.
  useEffect(() => effectiveRegistry.subscribe(() => setRevision(r => r + 1)), [effectiveRegistry])

  const registered = effectiveRegistry.list()
  const hasExternalMeshDevice = registered.some(item => item.id === MESH_DEVICE_SIDEBAR_FILTER_ID)
  const contributions: readonly ConversationSidebarFilterContribution[] = !hasExternalMeshDevice
      && meshCatalog.hasMeshPeers
    ? [
      ...registered,
      createFallbackMeshDeviceFilterContribution(meshCatalog) as unknown as ConversationSidebarFilterContribution,
    ].sort(
      (a, b) => (a.order ?? 100) - (b.order ?? 100),
    )
    : registered

  // Subscribe to contribution-level external state updates (e.g. Mesh peer status changes).
  const subscriptionSignature = contributions
    .filter(item => typeof item.subscribe === 'function')
    .map(item => item.id)
    .join('\0')

  useEffect(() => {
    const disposers: Array<() => void> = []
    for (const contribution of contributions) {
      if (typeof contribution.subscribe !== 'function') continue
      try {
        const unsub = contribution.subscribe(() => setRevision(r => r + 1))
        if (typeof unsub === 'function') disposers.push(unsub)
      } catch { /* Isolate plugin subscribe failures. */ }
    }
    return () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch { /* Ignore cleanup failure. */ }
      }
    }
  }, [effectiveRegistry, subscriptionSignature])

  const locale = resolveSidebarFilterLocale(t)
  const context: SidebarFilterCatalogContext = {
    locale,
    sessions,
    models,
    runtimeTargets,
    searchTerm,
  }

  const effectiveValues: Record<string, unknown> = { ...values }
  if (controlledMeshNodeFilter !== undefined && !Object.hasOwn(values, MESH_DEVICE_SIDEBAR_FILTER_ID)) {
    effectiveValues[MESH_DEVICE_SIDEBAR_FILTER_ID] = meshNodeFilterToSidebarValues(controlledMeshNodeFilter)
  }

  const visibleContributions = contributions.filter(contribution => isSidebarFilterVisible(contribution, context))
  const visibleItems: readonly ResolvedSidebarFilterItem[] = visibleContributions.map(contribution => {
    const value = Object.hasOwn(effectiveValues, contribution.id)
      ? effectiveValues[contribution.id]
      : contribution.defaultValue
    const active = isSidebarFilterValueActive(contribution, value)
    const label = resolveLocalizedSidebarFilterText(contribution.label, locale, contribution.id)
    const summary = active ? formatSidebarFilterActiveSummary(contribution, value, context) : undefined
    const options = resolveSidebarFilterOptions(contribution, context)
    return {
      contribution,
      label,
      value,
      active,
      summary,
      options,
    }
  })

  const activeItems = visibleItems.filter(item => item.active)
  const activeCount = activeItems.length
  const hasActiveFilters = activeCount > 0

  const filteredSessions = evaluateSidebarFilters(sessions, visibleContributions, effectiveValues, context)
  const serverQuery = mergeSidebarFilterServerQueries(visibleContributions, effectiveValues, context)
  const filterSignature = `${hasActiveFilters ? '1' : '0'}::${
    [...(serverQuery.providerIds ?? [])].sort((a, b) => a.localeCompare(b)).join('\0')
  }`

  const setFilterValue = (id: string, nextValue: unknown) => {
    setValues(current => ({ ...current, [id]: nextValue }))
    if (id === MESH_DEVICE_SIDEBAR_FILTER_ID && onMeshNodeFilterChange) {
      onMeshNodeFilterChange(sidebarValuesToMeshNodeFilter(nextValue))
    }
  }

  const resetFilter = (id: string) => {
    const target = contributions.find(item => item.id === id)
    if (!target) return
    setValues(current => {
      const next = { ...current }
      delete next[id]
      return next
    })
    if (id === MESH_DEVICE_SIDEBAR_FILTER_ID && onMeshNodeFilterChange) {
      onMeshNodeFilterChange({ kind: 'all' })
    }
  }

  const resetAllFilters = () => {
    setValues({})
    onMeshNodeFilterChange?.({ kind: 'all' })
  }

  return {
    locale,
    context,
    visibleItems,
    activeItems,
    activeCount,
    hasActiveFilters,
    filterSignature,
    filteredSessions,
    serverQuery,
    setFilterValue,
    resetFilter,
    resetAllFilters,
  }
}
