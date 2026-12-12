import type { CordisXSessionProjection } from 'cordisx/contracts'
import type { ComponentType, ReactNode } from 'cordisx/react'
import { type ComposerStatusZone, type ComposerStatusZoneInput, normalizeStatusZone } from './composer-status-layout.js'
import type { ComposerStatusMetrics } from './composer-status-metrics.js'
import type { Ref } from './session.js'

export const CONVERSATIONS_COMPOSER_STATUS_BAR_CONTRACT_V1 = 'cordisx.conversations.composer-status-bar/v1' as const

export type ComposerStatusBarLocale = 'zh-CN' | 'en'
export type ComposerStatusBarTheme = 'dark' | 'light'

export type ComposerStatusBarItemProps = {
  readonly session?: Ref
  readonly chat?: CordisXSessionProjection
  readonly metrics: ComposerStatusMetrics
  readonly locale: ComposerStatusBarLocale
  readonly theme: ComposerStatusBarTheme
}

export type ComposerStatusBarItemRegistration = {
  readonly id: string
  readonly label: string | ((locale: ComposerStatusBarLocale) => string)
  readonly defaultZone: ComposerStatusZoneInput
  readonly defaultOrder?: number
  /** Optional predicate to omit items with no data from the bar while keeping them configurable in the menu. */
  readonly isAvailable?: (metrics: ComposerStatusMetrics) => boolean
  readonly render: ComponentType<ComposerStatusBarItemProps>
  /** Optional rich structured hover detail card rendered in a portaled popover. */
  readonly renderDetail?: (ctx: ComposerStatusBarItemProps) => ReactNode
}

export type ComposerStatusBarItem = ComposerStatusBarItemRegistration

export type ConversationsComposerStatusBarService = {
  readonly contract: typeof CONVERSATIONS_COMPOSER_STATUS_BAR_CONTRACT_V1
  register(item: ComposerStatusBarItemRegistration): () => void
  list(): readonly ComposerStatusBarItemRegistration[]
  subscribe(listener: () => void): () => void
}

export type DisposableComposerStatusBarService = ConversationsComposerStatusBarService & {
  readonly dispose: () => void
}

type InternalRegistration = {
  readonly id: string
  readonly defaultOrder: number
  readonly sequence: number
  readonly item: ComposerStatusBarItemRegistration & { readonly defaultZone: ComposerStatusZone }
}

export function resolveStatusBarItemLabel(
  item: Pick<ComposerStatusBarItemRegistration, 'id' | 'label'>,
  locale: ComposerStatusBarLocale,
): string {
  if (typeof item.label === 'function') {
    try {
      const value = item.label(locale)
      if (typeof value === 'string' && value.trim()) return value.trim()
    } catch { /* Fall back to id if plugin label resolver throws. */ }
    return item.id
  }
  return typeof item.label === 'string' && item.label.trim() ? item.label.trim() : item.id
}

/** Create an extensible registry of composer status bar indicators across top & bottom bars. */
export function createComposerStatusBarRegistry(options?: {
  readonly initialItems?: readonly ComposerStatusBarItemRegistration[]
}): ConversationsComposerStatusBarService {
  const entries = new Map<string, InternalRegistration>()
  const listeners = new Set<() => void>()
  let nextSequence = 1
  let cachedList: readonly ComposerStatusBarItemRegistration[] | undefined

  const notify = () => {
    cachedList = undefined
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch { /* Isolate subscriber failures. */ }
    }
  }

  const getSorted = (): readonly ComposerStatusBarItemRegistration[] => {
    if (!cachedList) {
      cachedList = [...entries.values()]
        .sort((a, b) => {
          if (a.defaultOrder !== b.defaultOrder) return a.defaultOrder - b.defaultOrder
          return a.sequence - b.sequence
        })
        .map(entry => entry.item)
    }
    return cachedList
  }

  const register = (item: ComposerStatusBarItemRegistration): () => void => {
    const id = typeof item?.id === 'string' ? item.id.trim() : ''
    if (!id || typeof item?.render !== 'function') return () => {}
    const normalizedZone = normalizeStatusZone(item.defaultZone)
    if (!normalizedZone) return () => {}
    const defaultOrder = typeof item.defaultOrder === 'number' && Number.isFinite(item.defaultOrder)
      ? item.defaultOrder
      : 100
    const normalized: ComposerStatusBarItemRegistration & { readonly defaultZone: ComposerStatusZone } = {
      ...item,
      id,
      defaultZone: normalizedZone,
      defaultOrder,
    }
    const record: InternalRegistration = {
      id,
      defaultOrder,
      sequence: nextSequence++,
      item: normalized,
    }
    entries.set(id, record)
    notify()

    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (entries.get(id) === record) {
        entries.delete(id)
        notify()
      }
    }
  }

  if (options?.initialItems) {
    for (const item of options.initialItems) register(item)
  }

  return {
    contract: CONVERSATIONS_COMPOSER_STATUS_BAR_CONTRACT_V1,
    register,
    list: getSorted,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/**
 * Create a disposable scoped view over a backing registry so unloading the provider
 * cleanly disposes all registrations added through this service instance.
 */
export function createScopedComposerStatusBarService(
  backing: ConversationsComposerStatusBarService,
): DisposableComposerStatusBarService {
  const ownedDisposers = new Set<() => void>()
  let disposed = false

  return {
    contract: CONVERSATIONS_COMPOSER_STATUS_BAR_CONTRACT_V1,
    register(item: ComposerStatusBarItemRegistration): () => void {
      if (disposed) return () => {}
      const release = backing.register(item)
      const wrapped = () => {
        ownedDisposers.delete(wrapped)
        release()
      }
      ownedDisposers.add(wrapped)
      return wrapped
    },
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

let defaultRegistry: ConversationsComposerStatusBarService | undefined
let builtInsSeeded = false

/** Shared default registry backing the Conversations UI and `conversationsComposerStatusBar` Cordis service. */
export function getDefaultComposerStatusBarRegistry(): ConversationsComposerStatusBarService {
  defaultRegistry ??= createComposerStatusBarRegistry()
  return defaultRegistry
}

/** Seed built-in default status bar metrics into the default registry once (idempotent). */
export function ensureDefaultComposerStatusBarItems(
  items: readonly ComposerStatusBarItemRegistration[],
  registry: ConversationsComposerStatusBarService = getDefaultComposerStatusBarRegistry(),
): void {
  if (registry === defaultRegistry && builtInsSeeded) return
  if (registry === defaultRegistry) builtInsSeeded = true
  const existing = new Set(registry.list().map(entry => entry.id))
  for (const item of items) {
    if (!existing.has(item.id)) registry.register(item)
  }
}
