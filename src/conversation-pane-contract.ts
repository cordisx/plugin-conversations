import type { ReactNode } from 'cordisx/react'

export const CONVERSATION_PANE_CONTRACT_V1 = 'cordisx.conversation-pane/v1' as const
export const CONVERSATION_PANE_GLOBAL_REGISTRY_KEY = '__CORDISX_CONVERSATION_PANE_REGISTRY_V1__' as const
export const CONVERSATION_PANE_PREINIT_QUEUE_KEY = '__CORDISX_CONVERSATION_PANE_QUEUE_V1__' as const
export const CONVERSATION_PANE_REGISTER_EVENT = 'cordisx:conversation-pane-register' as const
export const CONVERSATION_PANE_SLOT_NAME = 'conversations.right-panes' as const

const CONVERSATION_PANE_REGISTRY_SYMBOL = Symbol.for(CONVERSATION_PANE_CONTRACT_V1)

export type ConversationPaneScope = 'conversation' | 'global'
export type ConversationPaneGroup = 'builtin' | 'browser' | 'workspace' | 'device' | 'extension'
export type ConversationPaneCloseMode = 'hide' | 'close'
export type ConversationPaneIconLayerKind = 'favicon' | 'account' | 'browser' | 'device' | 'app' | 'custom'

export type ConversationPaneIconLayer = {
  readonly id: string
  readonly kind: ConversationPaneIconLayerKind
  readonly label: string
  readonly imageUrl?: string
  readonly icon?: string
  readonly initials?: string
}

export type ConversationPaneReviewBounds = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type ConversationPaneReviewComment = {
  readonly paneType: string
  readonly paneTitle: string
  readonly sourceUrl?: string
  readonly targetNodeId?: string
  readonly targetLabel?: string
  readonly selector?: string
  readonly domSnippet?: string
  readonly computedStyles?: Readonly<Record<string, string>>
  readonly bounds?: ConversationPaneReviewBounds
  readonly screenshotDataUrl?: string
  readonly comment: string
  readonly mode?: 'draft' | 'send'
}

export interface ConversationPanePendingReviewComment extends Omit<ConversationPaneReviewComment, 'mode'> {
  readonly id: string
  readonly createdAt: number
  readonly updatedAt?: number
  readonly paneId?: string
}

export interface ConversationPaneReviewCommentsController {
  readonly items: readonly ConversationPanePendingReviewComment[]
  readonly count: number
  readonly updateComment: (id: string, comment: string) => void
  readonly removeComment: (id: string) => void
  readonly clearAll: (filter?: { readonly paneType?: string }) => void
}

export type ConversationPaneInstance = {
  readonly paneId: string
  readonly type: string
  readonly title: string
  readonly targetNodeId?: string
  readonly iconStack?: readonly ConversationPaneIconLayer[]
  readonly params: Readonly<Record<string, unknown>>
  readonly scope: ConversationPaneScope
  readonly conversationId?: string | null
  readonly dedupeKey?: string
  readonly createdAt?: number
}

export type ConversationPaneInstancePatch = Partial<
  Pick<ConversationPaneInstance, 'title' | 'targetNodeId' | 'iconStack' | 'params' | 'scope'>
>

export type ConversationPaneRenderContext = {
  readonly pane: ConversationPaneInstance
  readonly activeConversationId: string | null
  readonly locale?: 'zh-CN' | 'en'
  readonly updatePane: (patch: ConversationPaneInstancePatch) => void
  readonly closePane: () => void
  readonly submitReviewComment: (payload: ConversationPaneReviewComment) => Promise<void>
  readonly reviewComments?: ConversationPaneReviewCommentsController
}

export type ConversationPaneLaunchTarget = {
  readonly id: string
  readonly paneType: string
  readonly title: string
  readonly subtitle?: string
  readonly thumbnailDataUrl?: string
  readonly faviconUrl?: string
  readonly icon?: string
  readonly browserBrand?: string
  readonly accountAvatarUrl?: string
  readonly accountInitials?: string
  readonly paneTitle?: string
  readonly dedupeKey?: string
  readonly reuseExisting?: boolean
  readonly navigatePath?: string
  readonly subgroupId?: string
  readonly subgroupTitle?: string
  readonly params: Readonly<Record<string, unknown>>
}

export type ConversationPaneLaunchTargetGroup = {
  readonly id: string
  readonly title: string
  readonly icon?: string
  readonly order?: number
  readonly items: readonly ConversationPaneLaunchTarget[]
}

export type ConversationPaneProvider = {
  readonly type: string
  readonly title: string
  readonly description?: string
  readonly icon: string
  readonly group?: ConversationPaneGroup
  readonly order?: number
  readonly keepAlive?: boolean
  readonly singleton?: boolean
  readonly resolveDedupeKey?: (input: {
    readonly type: string
    readonly params?: Readonly<Record<string, unknown>>
    readonly targetNodeId?: string
  }) => string | undefined
  readonly supportsRemoteNode?: boolean
  readonly supportsReviewComments?: boolean
  readonly supportsDetachHide?: boolean
  readonly canDetachHide?: (pane: ConversationPaneInstance) => boolean
  readonly defaultScope?: ConversationPaneScope
  readonly defaultParams?: Readonly<Record<string, unknown>>
  readonly listLaunchTargets?: (
    ctx: { readonly locale?: 'zh-CN' | 'en' },
  ) => Promise<readonly ConversationPaneLaunchTargetGroup[]>
  readonly onClosePane?: (pane: ConversationPaneInstance, mode: ConversationPaneCloseMode) => void | Promise<void>
  readonly render: (ctx: ConversationPaneRenderContext) => ReactNode
}

export type ConversationsPaneRegistryService = {
  readonly contract: typeof CONVERSATION_PANE_CONTRACT_V1
  register(provider: ConversationPaneProvider): () => void
  unregister(type: string): boolean
  get(type: string): ConversationPaneProvider | undefined
  list(): readonly ConversationPaneProvider[]
  subscribe(listener: () => void): () => void
}

export type DisposableConversationsPaneRegistryService = ConversationsPaneRegistryService & {
  readonly dispose: () => void
}

type InternalProviderRecord = {
  readonly type: string
  readonly order: number
  readonly sequence: number
  readonly provider: ConversationPaneProvider
}

function normalizeProvider(raw: unknown): ConversationPaneProvider | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const candidate = raw as Partial<ConversationPaneProvider>
  const type = typeof candidate.type === 'string' ? candidate.type.trim() : ''
  const title = typeof candidate.title === 'string' ? candidate.title.trim() : ''
  const icon = typeof candidate.icon === 'string' ? candidate.icon.trim() : ''
  if (!type || !title || !icon || typeof candidate.render !== 'function') return undefined
  const description = typeof candidate.description === 'string' && candidate.description.trim()
    ? candidate.description.trim()
    : undefined
  const order = typeof candidate.order === 'number' && Number.isFinite(candidate.order) ? candidate.order : 100
  const group: ConversationPaneGroup = candidate.group === 'builtin'
      || candidate.group === 'browser'
      || candidate.group === 'workspace'
      || candidate.group === 'device'
      || candidate.group === 'extension'
    ? candidate.group
    : 'extension'
  const defaultScope: ConversationPaneScope = candidate.defaultScope === 'global' ? 'global' : 'conversation'
  const defaultParams = candidate.defaultParams && typeof candidate.defaultParams === 'object'
      && !Array.isArray(candidate.defaultParams)
    ? { ...candidate.defaultParams }
    : undefined
  return {
    type,
    title,
    icon,
    group,
    order,
    keepAlive: candidate.keepAlive ?? true,
    ...(candidate.singleton ? { singleton: true } : {}),
    ...(typeof candidate.resolveDedupeKey === 'function' ? { resolveDedupeKey: candidate.resolveDedupeKey } : {}),
    supportsRemoteNode: Boolean(candidate.supportsRemoteNode),
    supportsReviewComments: Boolean(candidate.supportsReviewComments),
    supportsDetachHide: Boolean(candidate.supportsDetachHide),
    defaultScope,
    ...(typeof candidate.canDetachHide === 'function' ? { canDetachHide: candidate.canDetachHide } : {}),
    ...(typeof candidate.listLaunchTargets === 'function' ? { listLaunchTargets: candidate.listLaunchTargets } : {}),
    ...(description ? { description } : {}),
    ...(defaultParams ? { defaultParams } : {}),
    ...(typeof candidate.onClosePane === 'function' ? { onClosePane: candidate.onClosePane } : {}),
    render: candidate.render,
  }
}

export function isConversationPaneProvider(value: unknown): value is ConversationPaneProvider {
  return normalizeProvider(value) !== undefined
}

/**
 * Determine whether a specific right-dock tab represents a live detachable/hideable stream
 * (e.g., an active browser/device/app-window connection) rather than a static settings/management
 * or unconnected view.
 *
 * Precedence:
 * 1. `provider.canDetachHide(pane)` predicate (when provided)
 * 2. `pane.params.supportsDetachHide` boolean override (when provided)
 * 3. `provider.supportsDetachHide` static default
 */
export function isPaneDetachHideable(
  pane: ConversationPaneInstance,
  provider?: ConversationPaneProvider,
): boolean {
  if (typeof provider?.canDetachHide === 'function') {
    try {
      return Boolean(provider.canDetachHide(pane))
    } catch {
      return false
    }
  }
  const paramFlag = pane.params?.supportsDetachHide
  if (typeof paramFlag === 'boolean') return paramFlag
  return Boolean(provider?.supportsDetachHide)
}

/** Create an isolated extensible registry for `cordisx.conversation-pane/v1` pane providers. */
export function createConversationPaneRegistry(options?: {
  readonly initialProviders?: readonly ConversationPaneProvider[]
}): ConversationsPaneRegistryService {
  const entries = new Map<string, InternalProviderRecord>()
  const listeners = new Set<() => void>()
  let nextSequence = 1
  let cachedList: readonly ConversationPaneProvider[] | undefined

  const notify = () => {
    cachedList = undefined
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch { /* Isolate subscriber failures. */ }
    }
  }

  const list = (): readonly ConversationPaneProvider[] => {
    if (!cachedList) {
      cachedList = [...entries.values()]
        .sort((a, b) => {
          if (a.order !== b.order) return a.order - b.order
          return a.sequence - b.sequence
        })
        .map(entry => entry.provider)
    }
    return cachedList
  }

  const register = (raw: ConversationPaneProvider): () => void => {
    const provider = normalizeProvider(raw)
    if (!provider) return () => {}
    const record: InternalProviderRecord = {
      type: provider.type,
      order: provider.order ?? 100,
      sequence: nextSequence++,
      provider,
    }
    entries.set(provider.type, record)
    notify()

    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (entries.get(provider.type) === record) {
        entries.delete(provider.type)
        notify()
      }
    }
  }

  const unregister = (type: string): boolean => {
    const normalized = typeof type === 'string' ? type.trim() : ''
    if (!normalized || !entries.has(normalized)) return false
    entries.delete(normalized)
    notify()
    return true
  }

  if (options?.initialProviders) {
    for (const provider of options.initialProviders) register(provider)
  }

  return {
    contract: CONVERSATION_PANE_CONTRACT_V1,
    register,
    unregister,
    get(type: string) {
      const normalized = typeof type === 'string' ? type.trim() : ''
      return normalized ? entries.get(normalized)?.provider : undefined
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
 * Scoped disposable view over a backing pane registry so unloading a plugin generation
 * cleanly disposes only the providers registered through that generation.
 */
export function createScopedConversationPaneService(
  backing: ConversationsPaneRegistryService,
): DisposableConversationsPaneRegistryService {
  const ownedDisposers = new Set<() => void>()
  let disposed = false

  return {
    contract: CONVERSATION_PANE_CONTRACT_V1,
    register(provider: ConversationPaneProvider): () => void {
      if (disposed) return () => {}
      const release = backing.register(provider)
      const wrapped = () => {
        ownedDisposers.delete(wrapped)
        release()
      }
      ownedDisposers.add(wrapped)
      return wrapped
    },
    unregister(type: string): boolean {
      if (disposed) return false
      return backing.unregister(type)
    },
    get: type => backing.get(type),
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

type GlobalPaneHost = typeof globalThis & {
  [CONVERSATION_PANE_REGISTRY_SYMBOL]?: ConversationsPaneRegistryService
  [CONVERSATION_PANE_GLOBAL_REGISTRY_KEY]?: ConversationsPaneRegistryService
  [CONVERSATION_PANE_PREINIT_QUEUE_KEY]?: unknown[]
}

function isRegistryLike(value: unknown): value is ConversationsPaneRegistryService {
  return Boolean(
    value
      && typeof value === 'object'
      && Reflect.get(value, 'contract') === CONVERSATION_PANE_CONTRACT_V1
      && typeof Reflect.get(value, 'register') === 'function'
      && typeof Reflect.get(value, 'list') === 'function'
      && typeof Reflect.get(value, 'subscribe') === 'function',
  )
}

/** Drain any providers queued on `globalThis` before `@cordisx/plugin-conversations` loaded. */
export function drainPreinitConversationPaneQueue(
  registry: ConversationsPaneRegistryService,
  host: Record<PropertyKey, unknown> = globalThis as Record<PropertyKey, unknown>,
): number {
  const queue = host[CONVERSATION_PANE_PREINIT_QUEUE_KEY]
  if (!Array.isArray(queue) || queue.length === 0) return 0
  let count = 0
  const items = queue.splice(0, queue.length)
  for (const entry of items) {
    const provider = normalizeProvider(entry)
    if (provider) {
      registry.register(provider)
      count += 1
    }
  }
  return count
}

/**
 * Attach the shared `cordisx.conversation-pane/v1` registry to `globalThis` and listen for
 * cross-bundle `cordisx:conversation-pane-register` events so independently bundled plugins
 * can register panes regardless of load order.
 */
export function attachGlobalConversationPaneBridge(
  registry: ConversationsPaneRegistryService = getDefaultConversationPaneRegistry(),
  host: Record<PropertyKey, unknown> = globalThis as Record<PropertyKey, unknown>,
): () => void {
  host[CONVERSATION_PANE_REGISTRY_SYMBOL] = registry
  host[CONVERSATION_PANE_GLOBAL_REGISTRY_KEY] = registry
  drainPreinitConversationPaneQueue(registry, host)

  const addEventListenerFn = typeof host.addEventListener === 'function'
    ? (host.addEventListener as (type: string, listener: (event: Event) => void) => void).bind(host)
    : undefined
  const removeEventListenerFn = typeof host.removeEventListener === 'function'
    ? (host.removeEventListener as (type: string, listener: (event: Event) => void) => void).bind(host)
    : undefined

  if (!addEventListenerFn || !removeEventListenerFn) return () => {}

  const onRegisterEvent = (event: Event) => {
    const detail = Reflect.get(event, 'detail')
    const provider = normalizeProvider(detail)
    if (provider) registry.register(provider)
  }
  addEventListenerFn(CONVERSATION_PANE_REGISTER_EVENT, onRegisterEvent)
  return () => {
    removeEventListenerFn(CONVERSATION_PANE_REGISTER_EVENT, onRegisterEvent)
  }
}

/**
 * Discover and mirror pane providers contributed via CordisX `slots` (when the Host exposes
 * readable slot inspection on `conversations.right-panes`). Safe no-op on write-only slot facades.
 */
export function bindSlotConversationPaneDiscovery(
  slots: unknown,
  registry: ConversationsPaneRegistryService,
): () => void {
  if (!slots || typeof slots !== 'object') return () => {}
  const listFn = Reflect.get(slots, 'list') ?? Reflect.get(slots, 'get')
  if (typeof listFn !== 'function') return () => {}
  const activeDisposers = new Map<string, () => void>()

  const syncFromSlots = () => {
    try {
      const raw = (listFn as (name: string) => unknown).call(slots, CONVERSATION_PANE_SLOT_NAME)
      const items = Array.isArray(raw) ? raw : []
      const seenTypes = new Set<string>()
      for (const item of items) {
        const payload = item && typeof item === 'object' && 'payload' in item
          ? Reflect.get(item, 'payload')
          : item
        const provider = normalizeProvider(payload)
        if (!provider) continue
        seenTypes.add(provider.type)
        if (!activeDisposers.has(provider.type)) {
          activeDisposers.set(provider.type, registry.register(provider))
        }
      }
      for (const [type, dispose] of [...activeDisposers.entries()]) {
        if (!seenTypes.has(type)) {
          activeDisposers.delete(type)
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

/** Shared default registry backing the Conversations right dock, global hook, and Cordis service. */
export function getDefaultConversationPaneRegistry(): ConversationsPaneRegistryService {
  const host = globalThis as GlobalPaneHost
  const existing = host[CONVERSATION_PANE_REGISTRY_SYMBOL] ?? host[CONVERSATION_PANE_GLOBAL_REGISTRY_KEY]
  if (isRegistryLike(existing)) {
    host[CONVERSATION_PANE_REGISTRY_SYMBOL] = existing
    host[CONVERSATION_PANE_GLOBAL_REGISTRY_KEY] = existing
    drainPreinitConversationPaneQueue(existing, host as Record<PropertyKey, unknown>)
    return existing
  }
  const created = createConversationPaneRegistry()
  host[CONVERSATION_PANE_REGISTRY_SYMBOL] = created
  host[CONVERSATION_PANE_GLOBAL_REGISTRY_KEY] = created
  drainPreinitConversationPaneQueue(created, host as Record<PropertyKey, unknown>)
  return created
}

/** Public runtime hook to register a right-side conversation pane provider. */
export function registerConversationPaneProvider(provider: ConversationPaneProvider): () => void {
  return getDefaultConversationPaneRegistry().register(provider)
}

/** Public runtime hook to unregister a right-side conversation pane provider by type. */
export function unregisterConversationPaneProvider(type: string): boolean {
  return getDefaultConversationPaneRegistry().unregister(type)
}

/** Seed built-in pane providers idempotently without overwriting external overrides. */
export function ensureDefaultConversationPaneProviders(
  providers: readonly ConversationPaneProvider[],
  registry: ConversationsPaneRegistryService = getDefaultConversationPaneRegistry(),
): void {
  for (const provider of providers) {
    if (!registry.get(provider.type)) {
      registry.register(provider)
    }
  }
}
