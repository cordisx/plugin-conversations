import type { CordisXModelDescriptor, CordisXSessionSummary } from 'cordisx/contracts'
import type { ReactNode } from 'cordisx/react'
import type { ExtendedTasksListInput } from './native-session-metadata.js'
import type { RuntimeTarget } from './runtime-targets.js'

export const CONVERSATION_SIDEBAR_FILTER_CONTRACT_V1 = 'cordisx.conversation-sidebar-filter/v1' as const
export const CONVERSATION_SIDEBAR_FILTER_GLOBAL_REGISTRY_KEY =
  '__CORDISX_CONVERSATION_SIDEBAR_FILTER_REGISTRY_V1__' as const
export const CONVERSATION_SIDEBAR_FILTER_PREINIT_QUEUE_KEY = '__CORDISX_CONVERSATION_SIDEBAR_FILTER_QUEUE_V1__' as const
export const CONVERSATION_SIDEBAR_FILTER_REGISTER_EVENT = 'cordisx:conversation-sidebar-filter-register' as const
export const CONVERSATION_SIDEBAR_FILTER_SLOT_NAME = 'conversations.sidebar-filters' as const

const SIDEBAR_FILTER_REGISTRY_SYMBOL = Symbol.for(CONVERSATION_SIDEBAR_FILTER_CONTRACT_V1)

export type SidebarFilterLocale = 'zh-CN' | 'en'
export type SidebarFilterLocalizedText = string | ((locale: SidebarFilterLocale) => string)
export type SidebarFilterStatusTone = 'online' | 'offline' | 'degraded'

export type SidebarFilterOption = {
  readonly value: string
  readonly label: string
  readonly group?: string
  readonly icon?: string
  readonly badge?: string
  readonly statusTone?: SidebarFilterStatusTone
  readonly disabled?: boolean
}

export type SidebarFilterCatalogContext = {
  readonly locale: SidebarFilterLocale
  readonly sessions: readonly CordisXSessionSummary[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly searchTerm: string
}

export type SidebarFilterRenderContext<TValue = unknown> = {
  readonly contribution: ConversationSidebarFilterContribution<TValue>
  readonly value: TValue
  readonly onChange: (next: TValue) => void
  readonly onReset: () => void
  readonly options: readonly SidebarFilterOption[]
  readonly context: SidebarFilterCatalogContext
  readonly locale: SidebarFilterLocale
}

export type ConversationSidebarFilterControl<TValue = unknown> =
  | {
    readonly kind: 'select'
    readonly placeholder?: SidebarFilterLocalizedText
    readonly allLabel?: SidebarFilterLocalizedText
  }
  | {
    readonly kind: 'multi-select'
    readonly placeholder?: SidebarFilterLocalizedText
    readonly allLabel?: SidebarFilterLocalizedText
    readonly maxVisibleChips?: number
  }
  | { readonly kind: 'segmented' }
  | {
    readonly kind: 'toggle'
    readonly toggleLabel?: SidebarFilterLocalizedText
  }
  | {
    readonly kind: 'custom'
    readonly render: (ctx: SidebarFilterRenderContext<TValue>) => ReactNode
  }

export type ConversationSidebarFilterContribution<TValue = unknown> = {
  readonly id: string
  readonly label: SidebarFilterLocalizedText
  readonly icon?: string
  readonly order?: number
  readonly control: ConversationSidebarFilterControl<TValue>
  readonly defaultValue: TValue
  readonly visible?: (ctx: SidebarFilterCatalogContext) => boolean
  readonly getOptions?: (ctx: SidebarFilterCatalogContext) => readonly SidebarFilterOption[]
  readonly subscribe?: (listener: () => void) => () => void
  readonly isActive?: (value: TValue) => boolean
  readonly formatActiveSummary?: (value: TValue, ctx: SidebarFilterCatalogContext) => string | undefined
  readonly matches: (
    session: CordisXSessionSummary,
    value: TValue,
    ctx: SidebarFilterCatalogContext,
  ) => boolean
  readonly toServerQuery?: (
    value: TValue,
    ctx: SidebarFilterCatalogContext,
  ) => Partial<ExtendedTasksListInput>
}

export type ConversationsSidebarFilterRegistryService = {
  readonly contract: typeof CONVERSATION_SIDEBAR_FILTER_CONTRACT_V1
  register<TValue = unknown>(contribution: ConversationSidebarFilterContribution<TValue>): () => void
  unregister(id: string): boolean
  get(id: string): ConversationSidebarFilterContribution | undefined
  list(): readonly ConversationSidebarFilterContribution[]
  subscribe(listener: () => void): () => void
}

export type DisposableConversationsSidebarFilterRegistryService = ConversationsSidebarFilterRegistryService & {
  readonly dispose: () => void
}

type InternalFilterRecord = {
  readonly id: string
  readonly order: number
  readonly sequence: number
  readonly contribution: ConversationSidebarFilterContribution
}

function isLocalizedText(value: unknown): value is SidebarFilterLocalizedText {
  if (typeof value === 'function') return true
  return typeof value === 'string' && value.trim().length > 0
}

function normalizeOptionalLocalizedText(value: unknown): SidebarFilterLocalizedText | undefined {
  if (typeof value === 'function') return value as (locale: SidebarFilterLocale) => string
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
  }
  return undefined
}

export function resolveLocalizedSidebarFilterText(
  text: SidebarFilterLocalizedText | undefined,
  locale: SidebarFilterLocale,
  fallback = '',
): string {
  if (typeof text === 'function') {
    try {
      const resolved = text(locale)
      if (typeof resolved === 'string' && resolved.trim().length > 0) return resolved.trim()
    } catch { /* Isolate plugin label resolver failures. */ }
    return fallback
  }
  if (typeof text === 'string' && text.trim().length > 0) return text.trim()
  return fallback
}

function normalizeControl(raw: unknown): ConversationSidebarFilterControl | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const candidate = raw as Record<string, unknown>
  const kind = candidate.kind
  if (kind === 'select') {
    const placeholder = normalizeOptionalLocalizedText(candidate.placeholder)
    const allLabel = normalizeOptionalLocalizedText(candidate.allLabel)
    return {
      kind: 'select',
      ...(placeholder ? { placeholder } : {}),
      ...(allLabel ? { allLabel } : {}),
    }
  }
  if (kind === 'multi-select') {
    const placeholder = normalizeOptionalLocalizedText(candidate.placeholder)
    const allLabel = normalizeOptionalLocalizedText(candidate.allLabel)
    const maxVisibleChips = typeof candidate.maxVisibleChips === 'number'
        && Number.isFinite(candidate.maxVisibleChips)
        && candidate.maxVisibleChips >= 0
      ? Math.floor(candidate.maxVisibleChips)
      : undefined
    return {
      kind: 'multi-select',
      ...(placeholder ? { placeholder } : {}),
      ...(allLabel ? { allLabel } : {}),
      ...(maxVisibleChips !== undefined ? { maxVisibleChips } : {}),
    }
  }
  if (kind === 'segmented') {
    return { kind: 'segmented' }
  }
  if (kind === 'toggle') {
    const toggleLabel = normalizeOptionalLocalizedText(candidate.toggleLabel)
    return {
      kind: 'toggle',
      ...(toggleLabel ? { toggleLabel } : {}),
    }
  }
  if (kind === 'custom' && typeof candidate.render === 'function') {
    return {
      kind: 'custom',
      render: candidate.render as (ctx: SidebarFilterRenderContext) => ReactNode,
    }
  }
  return undefined
}

function normalizeContribution(raw: unknown): ConversationSidebarFilterContribution | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const candidate = raw as Partial<ConversationSidebarFilterContribution>
  const id = typeof candidate.id === 'string' ? candidate.id.trim() : ''
  if (!id || !isLocalizedText(candidate.label) || typeof candidate.matches !== 'function') return undefined
  const control = normalizeControl(candidate.control)
  if (!control) return undefined
  const icon = typeof candidate.icon === 'string' && candidate.icon.trim() ? candidate.icon.trim() : undefined
  const order = typeof candidate.order === 'number' && Number.isFinite(candidate.order) ? candidate.order : 100
  return {
    id,
    label: typeof candidate.label === 'string' ? candidate.label.trim() : candidate.label,
    ...(icon ? { icon } : {}),
    order,
    control,
    defaultValue: candidate.defaultValue,
    ...(typeof candidate.visible === 'function' ? { visible: candidate.visible } : {}),
    ...(typeof candidate.getOptions === 'function' ? { getOptions: candidate.getOptions } : {}),
    ...(typeof candidate.subscribe === 'function' ? { subscribe: candidate.subscribe } : {}),
    ...(typeof candidate.isActive === 'function' ? { isActive: candidate.isActive } : {}),
    ...(typeof candidate.formatActiveSummary === 'function'
      ? { formatActiveSummary: candidate.formatActiveSummary }
      : {}),
    matches: candidate.matches,
    ...(typeof candidate.toServerQuery === 'function' ? { toServerQuery: candidate.toServerQuery } : {}),
  }
}

function unwrapContributionEnvelope(raw: unknown): ConversationSidebarFilterContribution | undefined {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'contribution' in raw) {
    return normalizeContribution(Reflect.get(raw, 'contribution'))
  }
  return normalizeContribution(raw)
}

export function isConversationSidebarFilterContribution(
  value: unknown,
): value is ConversationSidebarFilterContribution {
  return normalizeContribution(value) !== undefined
}

/** Create an isolated extensible registry for `cordisx.conversation-sidebar-filter/v1` contributions. */
export function createConversationSidebarFilterRegistry(options?: {
  readonly initialContributions?: readonly ConversationSidebarFilterContribution[]
}): ConversationsSidebarFilterRegistryService {
  const entries = new Map<string, InternalFilterRecord>()
  const listeners = new Set<() => void>()
  let nextSequence = 1
  let cachedList: readonly ConversationSidebarFilterContribution[] | undefined

  const notify = () => {
    cachedList = undefined
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch { /* Isolate subscriber failures. */ }
    }
  }

  const list = (): readonly ConversationSidebarFilterContribution[] => {
    if (!cachedList) {
      cachedList = [...entries.values()]
        .sort((a, b) => {
          if (a.order !== b.order) return a.order - b.order
          return a.sequence - b.sequence
        })
        .map(entry => entry.contribution)
    }
    return cachedList
  }

  const register = <TValue = unknown>(raw: ConversationSidebarFilterContribution<TValue>): () => void => {
    const contribution = normalizeContribution(raw)
    if (!contribution) return () => {}
    const record: InternalFilterRecord = {
      id: contribution.id,
      order: contribution.order ?? 100,
      sequence: nextSequence++,
      contribution,
    }
    entries.set(contribution.id, record)
    notify()

    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (entries.get(contribution.id) === record) {
        entries.delete(contribution.id)
        notify()
      }
    }
  }

  const unregister = (id: string): boolean => {
    const normalized = typeof id === 'string' ? id.trim() : ''
    if (!normalized || !entries.has(normalized)) return false
    entries.delete(normalized)
    notify()
    return true
  }

  if (options?.initialContributions) {
    for (const contribution of options.initialContributions) register(contribution)
  }

  return {
    contract: CONVERSATION_SIDEBAR_FILTER_CONTRACT_V1,
    register,
    unregister,
    get(id: string) {
      const normalized = typeof id === 'string' ? id.trim() : ''
      return normalized ? entries.get(normalized)?.contribution : undefined
    },
    list,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/**
 * Scoped disposable view over a backing sidebar-filter registry so unloading a plugin generation
 * cleanly disposes only the contributions registered through that generation.
 */
export function createScopedConversationSidebarFilterService(
  backing: ConversationsSidebarFilterRegistryService,
): DisposableConversationsSidebarFilterRegistryService {
  const ownedDisposers = new Set<() => void>()
  let disposed = false

  return {
    contract: CONVERSATION_SIDEBAR_FILTER_CONTRACT_V1,
    register<TValue = unknown>(contribution: ConversationSidebarFilterContribution<TValue>): () => void {
      if (disposed) return () => {}
      const release = backing.register(contribution)
      const wrapped = () => {
        ownedDisposers.delete(wrapped)
        release()
      }
      ownedDisposers.add(wrapped)
      return wrapped
    },
    unregister(id: string): boolean {
      if (disposed) return false
      return backing.unregister(id)
    },
    get: id => backing.get(id),
    list: () => backing.list(),
    subscribe: listener => backing.subscribe(listener),
    dispose() {
      if (disposed) return
      disposed = true
      for (const release of [...ownedDisposers]) {
        try {
          release()
        } catch { /* Ignore cleanup failure. */ }
      }
      ownedDisposers.clear()
    },
  }
}

type GlobalSidebarFilterHost = typeof globalThis & {
  [SIDEBAR_FILTER_REGISTRY_SYMBOL]?: ConversationsSidebarFilterRegistryService
  [CONVERSATION_SIDEBAR_FILTER_GLOBAL_REGISTRY_KEY]?: ConversationsSidebarFilterRegistryService
  [CONVERSATION_SIDEBAR_FILTER_PREINIT_QUEUE_KEY]?: unknown[]
}

function isRegistryLike(value: unknown): value is ConversationsSidebarFilterRegistryService {
  return Boolean(
    value
      && typeof value === 'object'
      && Reflect.get(value, 'contract') === CONVERSATION_SIDEBAR_FILTER_CONTRACT_V1
      && typeof Reflect.get(value, 'register') === 'function'
      && typeof Reflect.get(value, 'list') === 'function'
      && typeof Reflect.get(value, 'subscribe') === 'function',
  )
}

/** Drain any filter contributions queued on `globalThis` before `@cordisx/plugin-conversations` loaded. */
export function drainPreinitConversationSidebarFilterQueue(
  registry: ConversationsSidebarFilterRegistryService,
  host: Record<PropertyKey, unknown> = globalThis as Record<PropertyKey, unknown>,
): number {
  const queue = host[CONVERSATION_SIDEBAR_FILTER_PREINIT_QUEUE_KEY]
  if (!Array.isArray(queue) || queue.length === 0) return 0
  let count = 0
  const items = queue.splice(0, queue.length)
  for (const entry of items) {
    const contribution = unwrapContributionEnvelope(entry)
    if (contribution) {
      registry.register(contribution)
      count += 1
    }
  }
  return count
}

/**
 * Attach the shared `cordisx.conversation-sidebar-filter/v1` registry to `globalThis` and listen for
 * cross-bundle `cordisx:conversation-sidebar-filter-register` events so independently bundled plugins
 * and Host modules can register sidebar filters regardless of load order.
 */
export function attachGlobalConversationSidebarFilterBridge(
  registry: ConversationsSidebarFilterRegistryService = getDefaultConversationSidebarFilterRegistry(),
  host: Record<PropertyKey, unknown> = globalThis as Record<PropertyKey, unknown>,
): () => void {
  host[SIDEBAR_FILTER_REGISTRY_SYMBOL] = registry
  host[CONVERSATION_SIDEBAR_FILTER_GLOBAL_REGISTRY_KEY] = registry
  drainPreinitConversationSidebarFilterQueue(registry, host)

  const addEventListenerFn = typeof host.addEventListener === 'function'
    ? (host.addEventListener as (type: string, listener: (event: Event) => void) => void).bind(host)
    : undefined
  const removeEventListenerFn = typeof host.removeEventListener === 'function'
    ? (host.removeEventListener as (type: string, listener: (event: Event) => void) => void).bind(host)
    : undefined

  if (!addEventListenerFn || !removeEventListenerFn) return () => {}

  const onRegisterEvent = (event: Event) => {
    const detail = Reflect.get(event, 'detail')
    const contribution = unwrapContributionEnvelope(detail)
    if (contribution) registry.register(contribution)
  }
  addEventListenerFn(CONVERSATION_SIDEBAR_FILTER_REGISTER_EVENT, onRegisterEvent)
  return () => {
    removeEventListenerFn(CONVERSATION_SIDEBAR_FILTER_REGISTER_EVENT, onRegisterEvent)
  }
}

/**
 * Discover and mirror filter contributions contributed via CordisX `slots` (when the Host exposes
 * readable slot inspection on `conversations.sidebar-filters`). Safe no-op on write-only slot facades.
 */
export function bindSlotConversationSidebarFilterDiscovery(
  slots: unknown,
  registry: ConversationsSidebarFilterRegistryService,
): () => void {
  if (!slots || typeof slots !== 'object') return () => {}
  const listFn = Reflect.get(slots, 'list') ?? Reflect.get(slots, 'get')
  if (typeof listFn !== 'function') return () => {}
  const activeDisposers = new Map<string, () => void>()

  const syncFromSlots = () => {
    try {
      const raw = (listFn as (name: string) => unknown).call(slots, CONVERSATION_SIDEBAR_FILTER_SLOT_NAME)
      const items = Array.isArray(raw) ? raw : []
      const seenIds = new Set<string>()
      for (const item of items) {
        const payload = item && typeof item === 'object' && 'payload' in item
          ? Reflect.get(item, 'payload')
          : item
        const contribution = unwrapContributionEnvelope(payload)
        if (!contribution) continue
        seenIds.add(contribution.id)
        if (!activeDisposers.has(contribution.id)) {
          activeDisposers.set(contribution.id, registry.register(contribution))
        }
      }
      for (const [id, dispose] of [...activeDisposers.entries()]) {
        if (!seenIds.has(id)) {
          activeDisposers.delete(id)
          dispose()
        }
      }
    } catch { /* Ignore unsupported Host slot reader shapes. */ }
  }

  syncFromSlots()
  const subscribeFn = Reflect.get(slots, 'subscribe')
  let unsub: (() => void) | undefined
  if (typeof subscribeFn === 'function') {
    try {
      const maybeUnsub = (subscribeFn as (listener: () => void) => unknown).call(slots, syncFromSlots)
      if (typeof maybeUnsub === 'function') unsub = maybeUnsub as () => void
    } catch { /* Ignore unsupported subscribe signatures. */ }
  }

  return () => {
    unsub?.()
    for (const dispose of activeDisposers.values()) dispose()
    activeDisposers.clear()
  }
}

/** Shared default registry backing the Conversations sidebar filter tray, global hook, and Cordis service. */
export function getDefaultConversationSidebarFilterRegistry(): ConversationsSidebarFilterRegistryService {
  const host = globalThis as GlobalSidebarFilterHost
  const existing = host[SIDEBAR_FILTER_REGISTRY_SYMBOL] ?? host[CONVERSATION_SIDEBAR_FILTER_GLOBAL_REGISTRY_KEY]
  if (isRegistryLike(existing)) {
    host[SIDEBAR_FILTER_REGISTRY_SYMBOL] = existing
    host[CONVERSATION_SIDEBAR_FILTER_GLOBAL_REGISTRY_KEY] = existing
    drainPreinitConversationSidebarFilterQueue(existing, host as Record<PropertyKey, unknown>)
    return existing
  }
  const created = createConversationSidebarFilterRegistry()
  host[SIDEBAR_FILTER_REGISTRY_SYMBOL] = created
  host[CONVERSATION_SIDEBAR_FILTER_GLOBAL_REGISTRY_KEY] = created
  drainPreinitConversationSidebarFilterQueue(created, host as Record<PropertyKey, unknown>)
  return created
}

/** Public runtime hook to register a sidebar filter contribution. */
export function registerConversationSidebarFilter<TValue = unknown>(
  contribution: ConversationSidebarFilterContribution<TValue>,
): () => void {
  return getDefaultConversationSidebarFilterRegistry().register(contribution)
}

/** Public runtime hook to unregister a sidebar filter contribution by id. */
export function unregisterConversationSidebarFilter(id: string): boolean {
  return getDefaultConversationSidebarFilterRegistry().unregister(id)
}

export function isSidebarFilterVisible(
  contribution: ConversationSidebarFilterContribution,
  ctx: SidebarFilterCatalogContext,
): boolean {
  if (typeof contribution.visible !== 'function') return true
  try {
    return Boolean(contribution.visible(ctx))
  } catch {
    return false
  }
}

export function resolveSidebarFilterOptions(
  contribution: ConversationSidebarFilterContribution,
  ctx: SidebarFilterCatalogContext,
): readonly SidebarFilterOption[] {
  if (typeof contribution.getOptions !== 'function') return []
  try {
    const raw = contribution.getOptions(ctx)
    if (!Array.isArray(raw)) return []
    const options: SidebarFilterOption[] = []
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      if (typeof item.value !== 'string' || typeof item.label !== 'string') continue
      options.push({
        value: item.value,
        label: item.label,
        ...(typeof item.group === 'string' && item.group.trim() ? { group: item.group.trim() } : {}),
        ...(typeof item.icon === 'string' && item.icon.trim() ? { icon: item.icon.trim() } : {}),
        ...(typeof item.badge === 'string' && item.badge.trim() ? { badge: item.badge.trim() } : {}),
        ...(item.statusTone === 'online' || item.statusTone === 'offline' || item.statusTone === 'degraded'
          ? { statusTone: item.statusTone }
          : {}),
        ...(item.disabled ? { disabled: true } : {}),
      })
    }
    return options
  } catch {
    return []
  }
}

export function isSidebarFilterValueActive(
  contribution: ConversationSidebarFilterContribution,
  value: unknown,
): boolean {
  if (typeof contribution.isActive === 'function') {
    try {
      return Boolean(contribution.isActive(value))
    } catch {
      return false
    }
  }
  if (contribution.control.kind === 'multi-select') {
    return Array.isArray(value) && value.length > 0
  }
  if (contribution.control.kind === 'toggle') {
    return Boolean(value) !== Boolean(contribution.defaultValue)
  }
  if (contribution.control.kind === 'select' || contribution.control.kind === 'segmented') {
    if (Object.is(value, contribution.defaultValue)) return false
    if (value === undefined || value === null || value === '' || value === 'all') return false
    return true
  }
  return !Object.is(value, contribution.defaultValue)
}

export function formatSidebarFilterActiveSummary(
  contribution: ConversationSidebarFilterContribution,
  value: unknown,
  ctx: SidebarFilterCatalogContext,
): string | undefined {
  if (!isSidebarFilterValueActive(contribution, value)) return undefined
  if (typeof contribution.formatActiveSummary === 'function') {
    try {
      const formatted = contribution.formatActiveSummary(value, ctx)
      if (typeof formatted === 'string' && formatted.trim().length > 0) return formatted.trim()
    } catch { /* Fall through to default formatting. */ }
  }
  const label = resolveLocalizedSidebarFilterText(contribution.label, ctx.locale, contribution.id)
  const options = resolveSidebarFilterOptions(contribution, ctx)
  if (contribution.control.kind === 'multi-select' && Array.isArray(value)) {
    const selected = value.filter((item): item is string => typeof item === 'string')
    if (selected.length === 0) return undefined
    if (selected.length === 1) {
      const opt = options.find(o => o.value === selected[0])
      return `${label}: ${opt?.label ?? selected[0]}`
    }
    return ctx.locale === 'zh-CN' ? `${label}: ${selected.length} 项` : `${label}: ${selected.length}`
  }
  if (contribution.control.kind === 'toggle') {
    const toggleLabel = resolveLocalizedSidebarFilterText(contribution.control.toggleLabel, ctx.locale, '')
    return toggleLabel ? `${label}: ${toggleLabel}` : label
  }
  if (typeof value === 'string') {
    const opt = options.find(o => o.value === value)
    return `${label}: ${opt?.label ?? value}`
  }
  return label
}

/** Compose all visible active sidebar filters with logical AND semantics. */
export function evaluateSidebarFilters<T extends CordisXSessionSummary>(
  sessions: readonly T[],
  contributions: readonly ConversationSidebarFilterContribution[],
  values: Readonly<Record<string, unknown>>,
  ctx: SidebarFilterCatalogContext,
): readonly T[] {
  const activeEntries = contributions
    .filter(contribution => isSidebarFilterVisible(contribution, ctx))
    .map(contribution => ({
      contribution,
      value: Object.hasOwn(values, contribution.id) ? values[contribution.id] : contribution.defaultValue,
    }))
    .filter(({ contribution, value }) => isSidebarFilterValueActive(contribution, value))

  if (activeEntries.length === 0) return sessions

  return sessions.filter(session =>
    activeEntries.every(({ contribution, value }) => {
      try {
        return Boolean(contribution.matches(session, value, ctx))
      } catch {
        return true
      }
    })
  )
}

/** Merge optional `toServerQuery` hints across all visible active sidebar filters. */
export function mergeSidebarFilterServerQueries(
  contributions: readonly ConversationSidebarFilterContribution[],
  values: Readonly<Record<string, unknown>>,
  ctx: SidebarFilterCatalogContext,
): Partial<ExtendedTasksListInput> {
  const merged: Record<string, unknown> = {}
  for (const contribution of contributions) {
    if (typeof contribution.toServerQuery !== 'function') continue
    if (!isSidebarFilterVisible(contribution, ctx)) continue
    const value = Object.hasOwn(values, contribution.id) ? values[contribution.id] : contribution.defaultValue
    if (!isSidebarFilterValueActive(contribution, value)) continue
    try {
      const patch = contribution.toServerQuery(value, ctx)
      if (!patch || typeof patch !== 'object') continue
      Object.assign(merged, patch)
    } catch { /* Isolate plugin server-query failures. */ }
  }
  return merged as Partial<ExtendedTasksListInput>
}
