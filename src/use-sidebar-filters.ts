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
import { matchesSessionActivityRecency } from './organization-hidden-rules.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { normalizeServerFilterQuery } from './server-filter-query.js'

export const BUILTIN_ACTIVITY_SIDEBAR_FILTER_ID = 'builtin:activity' as const
export const BUILTIN_ACTIVITY_FILTER_OPTIONS = [
  { value: 'today', days: 1, labelKey: 'sidebar.filter.activity.today' },
  { value: '3d', days: 3, labelKey: 'sidebar.filter.activity.3d' },
  { value: '7d', days: 7, labelKey: 'sidebar.filter.activity.7d' },
  { value: '14d', days: 14, labelKey: 'sidebar.filter.activity.14d' },
  { value: '30d', days: 30, labelKey: 'sidebar.filter.activity.30d' },
] as const

export type BuiltinActivityFilterValue = 'all' | (typeof BUILTIN_ACTIVITY_FILTER_OPTIONS)[number]['value']

export function resolveBuiltinActivityFilterDays(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined
  const option = BUILTIN_ACTIVITY_FILTER_OPTIONS.find(item => item.value === value)
  return option?.days
}

/**
 * Built-in temporary activity recency filter matching sessions whose `updatedAt`/`createdAt`
 * falls within the selected window or that are currently running/waiting for approval.
 */
export function createBuiltinActivityFilterContribution(options: {
  readonly t: Copy
  readonly now?: () => number
}): ConversationSidebarFilterContribution<BuiltinActivityFilterValue> {
  const { t, now = () => Date.now() } = options
  return {
    id: BUILTIN_ACTIVITY_SIDEBAR_FILTER_ID,
    label: t('sidebar.filter.activity'),
    icon: 'host:clock',
    order: 20,
    control: {
      kind: 'select',
      placeholder: t('sidebar.filter.activity.all'),
      allLabel: t('sidebar.filter.activity.all'),
    },
    defaultValue: 'all',
    getOptions: () =>
      BUILTIN_ACTIVITY_FILTER_OPTIONS.map(option => ({
        value: option.value,
        label: t(option.labelKey),
      })),
    isActive: value => resolveBuiltinActivityFilterDays(value) !== undefined,
    matches: (session, value) => {
      const days = resolveBuiltinActivityFilterDays(value)
      if (days === undefined) return true
      return matchesSessionActivityRecency(session, 'within_days', days, now())
    },
  }
}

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
  readonly serverQueryNodeIds?: readonly string[]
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
    && Boolean(input.serverQueryProviderIds?.length || input.serverQueryNodeIds?.length)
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

export const SIDEBAR_FILTERS_STORAGE_KEY_PREFIX = 'cordisx.conversations.sidebar-filters.v1'
const MAX_PERSISTED_SIDEBAR_FILTER_KEYS = 32
const MAX_PERSISTED_SIDEBAR_FILTER_BYTES = 16 * 1024

export function buildSidebarFiltersStorageKey(hostId: string): string {
  return `${SIDEBAR_FILTERS_STORAGE_KEY_PREFIX}:${hostId.trim()}`
}

function getDefaultSidebarFilterStorage(): Storage | undefined {
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : undefined
  } catch {
    return undefined
  }
}

export function readPersistedSidebarFilterValues(
  storageKey: string | undefined,
  storage?: Pick<Storage, 'getItem'>,
): Readonly<Record<string, unknown>> {
  if (!storageKey) return {}
  const store = storage ?? getDefaultSidebarFilterStorage()
  if (!store) return {}
  try {
    const raw = store.getItem(storageKey)
    if (!raw || raw.length > MAX_PERSISTED_SIDEBAR_FILTER_BYTES) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const entries = Object.entries(parsed as Record<string, unknown>)
    if (entries.length > MAX_PERSISTED_SIDEBAR_FILTER_KEYS) return {}
    const out: Record<string, unknown> = {}
    for (const [id, value] of entries) {
      if (id.trim().length > 0 && value !== undefined) out[id] = value
    }
    return out
  } catch {
    return {}
  }
}

export function writePersistedSidebarFilterValues(
  storageKey: string | undefined,
  values: Readonly<Record<string, unknown>>,
  storage?: Pick<Storage, 'setItem' | 'removeItem'>,
): void {
  if (!storageKey) return
  const store = storage ?? getDefaultSidebarFilterStorage()
  if (!store) return
  try {
    const cleaned: Record<string, unknown> = {}
    for (const [id, value] of Object.entries(values)) {
      if (id.trim().length > 0 && value !== undefined) cleaned[id] = value
    }
    const keys = Object.keys(cleaned)
    if (keys.length === 0) {
      store.removeItem(storageKey)
      return
    }
    if (keys.length > MAX_PERSISTED_SIDEBAR_FILTER_KEYS) return
    const serialized = JSON.stringify(cleaned)
    if (serialized.length > MAX_PERSISTED_SIDEBAR_FILTER_BYTES) return
    store.setItem(storageKey, serialized)
  } catch {
    /* localStorage may be unavailable or full. */
  }
}

export type UseSidebarFiltersInput = {
  readonly t: Copy
  readonly hostId?: string
  readonly storageKey?: string
  readonly storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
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

/** Notify an external catalog loader whenever the active server-query `nodeIds` / `providerIds` signature changes. */
export function useSidebarServerQuerySync(
  serverQuery: Partial<ExtendedTasksListInput>,
  onServerQueryChange: ((query: Partial<ExtendedTasksListInput>) => void) | undefined,
): void {
  const normalized = normalizeServerFilterQuery(serverQuery)
  const sig = normalized.sig
  const hadFilterRef = useRef(false)
  const callbackRef = useRef(onServerQueryChange)
  callbackRef.current = onServerQueryChange
  useEffect(() => {
    const callback = callbackRef.current
    if (!callback || (sig.length === 0 && !hadFilterRef.current)) return
    hadFilterRef.current = sig.length > 0
    callback(sig.length > 0 ? { ...serverQuery, ...normalized.listPatch } : {})
  }, [sig])
}

export function useSidebarFilters({
  t,
  hostId,
  storageKey,
  storage,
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
  const resolvedStorageKey = storageKey ?? (hostId?.trim() ? buildSidebarFiltersStorageKey(hostId) : undefined)
  const loadInitialValues = (key: string | undefined): Readonly<Record<string, unknown>> => {
    const persisted = readPersistedSidebarFilterValues(key, storage)
    if (controlledMeshNodeFilter !== undefined && Object.hasOwn(persisted, MESH_DEVICE_SIDEBAR_FILTER_ID)) {
      const next = { ...persisted }
      delete next[MESH_DEVICE_SIDEBAR_FILTER_ID]
      return next
    }
    return persisted
  }
  const [, setRevision] = useState(0)
  const [values, setValues] = useState<Readonly<Record<string, unknown>>>(() => loadInitialValues(resolvedStorageKey))
  const valuesRef = useRef<Readonly<Record<string, unknown>>>(values)
  valuesRef.current = values
  const prevStorageKeyRef = useRef<string | undefined>(resolvedStorageKey)

  useEffect(() => {
    if (prevStorageKeyRef.current === resolvedStorageKey) return
    prevStorageKeyRef.current = resolvedStorageKey
    const restored = loadInitialValues(resolvedStorageKey)
    valuesRef.current = restored
    setValues(restored)
  }, [resolvedStorageKey])

  // Subscribe to registry add/remove events.
  useEffect(() => effectiveRegistry.subscribe(() => setRevision(r => r + 1)), [effectiveRegistry])

  const registered = effectiveRegistry.list()
  const hasExternalMeshDevice = registered.some(item => item.id === MESH_DEVICE_SIDEBAR_FILTER_ID)
  const hasExternalActivity = registered.some(item => item.id === BUILTIN_ACTIVITY_SIDEBAR_FILTER_ID)
  const builtinContributions: ConversationSidebarFilterContribution[] = []
  if (!hasExternalMeshDevice && meshCatalog.hasMeshPeers) {
    builtinContributions.push(
      createFallbackMeshDeviceFilterContribution(meshCatalog) as unknown as ConversationSidebarFilterContribution,
    )
  }
  if (!hasExternalActivity && registry === undefined) {
    builtinContributions.push(
      createBuiltinActivityFilterContribution({ t }) as unknown as ConversationSidebarFilterContribution,
    )
  }
  const contributions: readonly ConversationSidebarFilterContribution[] = builtinContributions.length > 0
    ? [...registered, ...builtinContributions].sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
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
  const filterSignature = `${hasActiveFilters ? '1' : '0'}::${normalizeServerFilterQuery(serverQuery).sig}`

  const commitValues = (next: Readonly<Record<string, unknown>>) => {
    valuesRef.current = next
    setValues(next)
    writePersistedSidebarFilterValues(resolvedStorageKey, next, storage)
  }

  const setFilterValue = (id: string, nextValue: unknown) => {
    const target = contributions.find(item => item.id === id)
    const next = { ...valuesRef.current }
    if (target && !isSidebarFilterValueActive(target, nextValue)) {
      delete next[id]
    } else {
      next[id] = nextValue
    }
    commitValues(next)
    if (id === MESH_DEVICE_SIDEBAR_FILTER_ID && onMeshNodeFilterChange) {
      onMeshNodeFilterChange(sidebarValuesToMeshNodeFilter(nextValue))
    }
  }

  const resetFilter = (id: string) => {
    const target = contributions.find(item => item.id === id)
    if (!target) return
    const next = { ...valuesRef.current }
    delete next[id]
    commitValues(next)
    if (id === MESH_DEVICE_SIDEBAR_FILTER_ID && onMeshNodeFilterChange) {
      onMeshNodeFilterChange({ kind: 'all' })
    }
  }

  const resetAllFilters = () => {
    commitValues({})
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
