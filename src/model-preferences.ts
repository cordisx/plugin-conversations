import type { CordisXModelDescriptor } from 'cordisx/contracts'
import { extractModelMatchHint, formatDescriptorModelDisplay } from './model-display.js'

export const MODEL_PINNED_FEATURE = 'model-pinned/v1'
export const MODEL_FAVORITE_FEATURE = 'model-favorite/v1'
export const MODEL_PREFERENCES_STORAGE_KEY = 'cordisx.conversations.model-preferences.v1'

const MAX_PREF_ENTRIES = 512

const KNOWN_VENDOR_SLASH_PREFIXES = new Set([
  'anthropic',
  'bytedance',
  'deepseek',
  'doubao',
  'google',
  'minimax',
  'moonshot',
  'moonshotai',
  'openai',
  'x-ai',
  'xai',
  'z-ai',
  'zai',
])

export type ModelPreferenceKeyInput = {
  readonly providerId: string
  readonly modelId: string
}

export type ModelPreferencesState = {
  /**
   * Explicit user overrides for pin/favorite:
   * - `true`: user pinned/favorited this model
   * - `false`: user explicitly unpinned a Host-advertised pinned/favorited model
   * - absent: inherit Host `'model-pinned/v1'` / `'model-favorite/v1'` feature
   */
  readonly pinned: Readonly<Record<string, boolean>>
  /** User pin order (most recently pinned first). */
  readonly pinnedOrder: readonly string[]
  /** Canonical keys of models hidden by the user. */
  readonly hidden: readonly string[]
}

export type SiblingRuntimeTarget = {
  readonly runtimeId: string
  readonly runtimeLabel: string
  readonly serviceId: string
  readonly serviceLabel: string
  readonly model: CordisXModelDescriptor
  readonly workspace?: {
    readonly kind: string
    readonly cwd: string
  }
}

export type CrossProviderModelSibling = {
  readonly id: string
  readonly serviceId: string
  readonly serviceLabel?: string
  readonly runtimeId?: string
  readonly runtimeLabel?: string
  readonly model: CordisXModelDescriptor
  readonly current: boolean
  readonly sameRuntime: boolean
}

type StorageReader = Pick<Storage, 'getItem'>
type StorageReadWriter = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>

let memoryState: ModelPreferencesState | undefined
let memoryLoadedFromStorage = false
const listeners = new Set<() => void>()

export function emptyModelPreferences(): ModelPreferencesState {
  return {
    pinned: {},
    pinnedOrder: [],
    hidden: [],
  }
}

export function modelPreferenceKey(ref: ModelPreferenceKeyInput): string {
  return JSON.stringify([ref.providerId.trim(), ref.modelId.trim()])
}

export function isHostPinnedOrFavoriteModel(
  model: Pick<CordisXModelDescriptor, 'features'> | undefined,
): boolean {
  const features = model?.features
  if (!Array.isArray(features) || features.length === 0) return false
  return features.includes(MODEL_PINNED_FEATURE) || features.includes(MODEL_FAVORITE_FEATURE)
}

export function isModelPinned(
  model: Pick<CordisXModelDescriptor, 'ref' | 'features'>,
  prefs: ModelPreferencesState,
): boolean {
  const k = modelPreferenceKey(model.ref)
  const override = prefs.pinned[k]
  if (override !== undefined) return override === true
  return isHostPinnedOrFavoriteModel(model)
}

export function isModelHidden(
  model: Pick<CordisXModelDescriptor, 'ref'>,
  prefs: ModelPreferencesState,
): boolean {
  return prefs.hidden.includes(modelPreferenceKey(model.ref))
}

function getBrowserStorage(): Storage | undefined {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) return undefined
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

function normalizeKeyList(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string' || item.length === 0 || item.length > 1024 || seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= MAX_PREF_ENTRIES) break
  }
  return out
}

export function parseModelPreferences(raw: unknown): ModelPreferencesState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyModelPreferences()
  const rec = raw as Record<string, unknown>
  const pinned: Record<string, boolean> = {}
  if (rec.pinned && typeof rec.pinned === 'object' && !Array.isArray(rec.pinned)) {
    let count = 0
    for (const [k, v] of Object.entries(rec.pinned as Record<string, unknown>)) {
      if (typeof v !== 'boolean' || k.length === 0 || k.length > 1024) continue
      pinned[k] = v
      count += 1
      if (count >= MAX_PREF_ENTRIES) break
    }
  }
  const rawOrder = normalizeKeyList(rec.pinnedOrder)
  const pinnedOrder = rawOrder.filter(k => pinned[k] === true)
  for (const [k, v] of Object.entries(pinned)) {
    if (v === true && !pinnedOrder.includes(k)) pinnedOrder.push(k)
  }
  const hidden = normalizeKeyList(rec.hidden)
  return { pinned, pinnedOrder, hidden }
}

function readFromStorage(storage: StorageReader | undefined): ModelPreferencesState {
  if (!storage) return emptyModelPreferences()
  try {
    const raw = storage.getItem(MODEL_PREFERENCES_STORAGE_KEY)
    if (!raw) return emptyModelPreferences()
    return parseModelPreferences(JSON.parse(raw))
  } catch {
    return emptyModelPreferences()
  }
}

function emitChange(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* Isolate subscriber errors. */
    }
  }
}

export function readModelPreferences(storage?: StorageReader): ModelPreferencesState {
  if (storage) return readFromStorage(storage)
  if (!memoryLoadedFromStorage || memoryState === undefined) {
    memoryState = readFromStorage(getBrowserStorage())
    memoryLoadedFromStorage = true
  }
  return memoryState
}

export function writeModelPreferences(
  next: ModelPreferencesState,
  storage?: StorageReadWriter,
): ModelPreferencesState {
  const normalized = parseModelPreferences(next)
  const targetStorage = storage ?? getBrowserStorage()
  if (targetStorage) {
    try {
      const isEmpty = Object.keys(normalized.pinned).length === 0
        && normalized.pinnedOrder.length === 0
        && normalized.hidden.length === 0
      if (isEmpty && typeof targetStorage.removeItem === 'function') {
        targetStorage.removeItem(MODEL_PREFERENCES_STORAGE_KEY)
      } else {
        targetStorage.setItem(MODEL_PREFERENCES_STORAGE_KEY, JSON.stringify(normalized))
      }
    } catch {
      /* Storage may be unavailable or full; in-memory state still updates. */
    }
  }
  if (!storage) {
    memoryState = normalized
    memoryLoadedFromStorage = true
    emitChange()
  }
  return normalized
}

export function subscribeModelPreferences(listener: () => void): () => void {
  listeners.add(listener)
  const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function'
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== MODEL_PREFERENCES_STORAGE_KEY) return
    memoryState = readFromStorage(getBrowserStorage())
    memoryLoadedFromStorage = true
    listener()
  }
  if (hasWindow) window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    if (hasWindow) window.removeEventListener('storage', onStorage)
  }
}

export function toggleModelPinnedState(
  prefs: ModelPreferencesState,
  model: Pick<CordisXModelDescriptor, 'ref' | 'features'>,
): ModelPreferencesState {
  const k = modelPreferenceKey(model.ref)
  const hostPinned = isHostPinnedOrFavoriteModel(model)
  const currentlyPinned = isModelPinned(model, prefs)
  const nextPinned = { ...prefs.pinned }
  let nextOrder: string[]

  if (currentlyPinned) {
    if (hostPinned) nextPinned[k] = false
    else delete nextPinned[k]
    nextOrder = prefs.pinnedOrder.filter(item => item !== k)
  } else {
    nextPinned[k] = true
    nextOrder = [k, ...prefs.pinnedOrder.filter(item => item !== k)].slice(0, MAX_PREF_ENTRIES)
  }

  return {
    ...prefs,
    pinned: nextPinned,
    pinnedOrder: nextOrder,
  }
}

export function toggleModelPinned(
  model: Pick<CordisXModelDescriptor, 'ref' | 'features'>,
  storage?: StorageReadWriter,
): ModelPreferencesState {
  const current = readModelPreferences(storage)
  return writeModelPreferences(toggleModelPinnedState(current, model), storage)
}

export function toggleModelHiddenState(
  prefs: ModelPreferencesState,
  model: Pick<CordisXModelDescriptor, 'ref'>,
): ModelPreferencesState {
  const k = modelPreferenceKey(model.ref)
  const currentlyHidden = prefs.hidden.includes(k)
  const nextHidden = currentlyHidden
    ? prefs.hidden.filter(item => item !== k)
    : [...prefs.hidden, k].slice(-MAX_PREF_ENTRIES)
  return {
    ...prefs,
    hidden: nextHidden,
  }
}

export function toggleModelHidden(
  model: Pick<CordisXModelDescriptor, 'ref'>,
  storage?: StorageReadWriter,
): ModelPreferencesState {
  const current = readModelPreferences(storage)
  return writeModelPreferences(toggleModelHiddenState(current, model), storage)
}

export function resetModelPreferencesForTests(storage?: StorageReadWriter): void {
  memoryState = undefined
  memoryLoadedFromStorage = false
  const targetStorage = storage ?? getBrowserStorage()
  if (targetStorage) {
    try {
      if (typeof targetStorage.removeItem === 'function') {
        targetStorage.removeItem(MODEL_PREFERENCES_STORAGE_KEY)
      } else {
        targetStorage.setItem(MODEL_PREFERENCES_STORAGE_KEY, JSON.stringify(emptyModelPreferences()))
      }
    } catch {
      /* Ignore storage errors in restricted environments. */
    }
  }
}

function sortPinnedFirst<T extends Pick<CordisXModelDescriptor, 'ref' | 'features'>>(
  models: readonly T[],
  prefs: ModelPreferencesState,
): readonly T[] {
  if (models.length <= 1) return models
  const orderIndex = new Map<string, number>()
  prefs.pinnedOrder.forEach((k, idx) => orderIndex.set(k, idx))

  const userPinned: { readonly item: T; readonly order: number; readonly original: number }[] = []
  const hostPinned: T[] = []
  const regular: T[] = []

  models.forEach((item, original) => {
    if (!isModelPinned(item, prefs)) {
      regular.push(item)
      return
    }
    const k = modelPreferenceKey(item.ref)
    const explicitOrder = orderIndex.get(k)
    if (explicitOrder !== undefined) {
      userPinned.push({ item, order: explicitOrder, original })
    } else {
      hostPinned.push(item)
    }
  })

  if (userPinned.length === 0 && hostPinned.length === 0) return models
  userPinned.sort((a, b) => (a.order !== b.order ? a.order - b.order : a.original - b.original))
  return [...userPinned.map(entry => entry.item), ...hostPinned, ...regular]
}

export function sortAndPartitionModels<T extends Pick<CordisXModelDescriptor, 'ref' | 'features'>>(
  models: readonly T[],
  prefs: ModelPreferencesState,
): {
  readonly visible: readonly T[]
  readonly hidden: readonly T[]
} {
  const visibleRaw: T[] = []
  const hiddenRaw: T[] = []
  for (const model of models) {
    if (isModelHidden(model, prefs)) hiddenRaw.push(model)
    else visibleRaw.push(model)
  }
  return {
    visible: sortPinnedFirst(visibleRaw, prefs),
    hidden: sortPinnedFirst(hiddenRaw, prefs),
  }
}

function stripKnownVendorPrefix(value: string): string {
  const slashIdx = value.indexOf('/')
  if (slashIdx <= 0) return value
  const head = value.slice(0, slashIdx).trim().toLowerCase()
  const rest = value.slice(slashIdx + 1).trim()
  if (rest && KNOWN_VENDOR_SLASH_PREFIXES.has(head)) return rest
  return value
}

export function canonicalCrossProviderModelKeys(
  model: Pick<CordisXModelDescriptor, 'ref' | 'label'>,
): readonly string[] {
  const hint = extractModelMatchHint({
    modelId: model.ref.modelId,
    providerId: model.ref.providerId,
  })
  const display = formatDescriptorModelDisplay(model)
  const candidates = [
    hint.modelLeaf,
    stripKnownVendorPrefix(hint.modelLeaf),
    display.modelName,
    stripKnownVendorPrefix(display.modelName),
  ]
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of candidates) {
    const clean = raw.trim().toLowerCase()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

function sharesCanonicalModelKey(
  targetKeys: ReadonlySet<string>,
  candidate: Pick<CordisXModelDescriptor, 'ref' | 'label'>,
): boolean {
  const candidateKeys = canonicalCrossProviderModelKeys(candidate)
  return candidateKeys.some(k => targetKeys.has(k))
}

function targetWorkspaceScope(target: SiblingRuntimeTarget | undefined): string {
  if (!target?.workspace || target.workspace.kind !== 'ssh') return 'local'
  return `ssh:${target.model.hostId}:${target.workspace.cwd}`
}

function pickBestSiblingCandidate<T extends { readonly model: CordisXModelDescriptor }>(
  candidates: readonly T[],
  preferredAccount: string | undefined,
  prefs: ModelPreferencesState,
): T {
  if (candidates.length === 1) return candidates[0]!
  const scored = candidates.map((candidate, index) => {
    const display = formatDescriptorModelDisplay(candidate.model)
    const accountMatch = preferredAccount !== undefined && display.account === preferredAccount ? 1 : 0
    const visible = isModelHidden(candidate.model, prefs) ? 0 : 1
    const pinned = isModelPinned(candidate.model, prefs) ? 1 : 0
    const isDefault = candidate.model.isDefault ? 1 : 0
    const score = accountMatch * 16 + visible * 8 + pinned * 4 + isDefault * 2
    return { candidate, score, index }
  })
  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index))
  return scored[0]!.candidate
}

export function findCrossProviderModelSiblings(input: {
  readonly model: CordisXModelDescriptor
  readonly hasRuntimeCatalog: boolean
  readonly activeRuntimeId?: string
  readonly activeServiceId?: string
  readonly runtimeScopedTargets?: readonly SiblingRuntimeTarget[]
  readonly allRuntimeTargets?: readonly SiblingRuntimeTarget[]
  readonly models?: readonly CordisXModelDescriptor[]
  readonly prefs?: ModelPreferencesState
}): readonly CrossProviderModelSibling[] {
  const {
    model,
    hasRuntimeCatalog,
    activeRuntimeId,
    activeServiceId,
    runtimeScopedTargets = [],
    allRuntimeTargets = [],
    models = [],
    prefs = emptyModelPreferences(),
  } = input

  const targetKeys = new Set(canonicalCrossProviderModelKeys(model))
  if (targetKeys.size === 0) return []
  const preferredAccount = formatDescriptorModelDisplay(model).account

  if (hasRuntimeCatalog) {
    const combinedTargets = allRuntimeTargets.length > 0 ? allRuntimeTargets : runtimeScopedTargets
    const currentTarget = combinedTargets.find(
      t =>
        t.model.hostId === model.hostId
        && t.model.ref.providerId === model.ref.providerId
        && t.model.ref.modelId === model.ref.modelId,
    )
    const currentServiceId = currentTarget?.serviceId ?? activeServiceId ?? model.ref.providerId
    const requiredWorkspaceScope = targetWorkspaceScope(currentTarget)

    // Prioritize active runtime targets first, then other runtimes with matching workspace locality.
    const orderedTargets: { readonly target: SiblingRuntimeTarget; readonly sameRuntime: boolean }[] = []
    const seenTargetKeys = new Set<string>()
    const addTarget = (target: SiblingRuntimeTarget, sameRuntime: boolean) => {
      if (targetWorkspaceScope(target) !== requiredWorkspaceScope) return
      const tk = JSON.stringify([
        target.runtimeId,
        target.serviceId,
        target.model.hostId,
        target.model.ref.providerId,
        target.model.ref.modelId,
      ])
      if (seenTargetKeys.has(tk)) return
      seenTargetKeys.add(tk)
      if (sharesCanonicalModelKey(targetKeys, target.model)) {
        orderedTargets.push({ target, sameRuntime })
      }
    }

    for (const target of runtimeScopedTargets) addTarget(target, true)
    for (const target of allRuntimeTargets) {
      addTarget(target, activeRuntimeId ? target.runtimeId === activeRuntimeId : false)
    }

    const byService = new Map<
      string,
      {
        readonly serviceId: string
        readonly serviceLabel: string
        readonly sameRuntime: boolean
        readonly candidates: SiblingRuntimeTarget[]
      }
    >()

    for (const { target, sameRuntime } of orderedTargets) {
      const existing = byService.get(target.serviceId)
      if (existing) {
        // Keep candidates within the highest-priority runtime tier for this service.
        if (existing.sameRuntime === sameRuntime) existing.candidates.push(target)
      } else {
        byService.set(target.serviceId, {
          serviceId: target.serviceId,
          serviceLabel: target.serviceLabel,
          sameRuntime,
          candidates: [target],
        })
      }
    }

    if (byService.size < 2) return []

    const siblings: CrossProviderModelSibling[] = []
    for (const group of byService.values()) {
      const isCurrent = group.serviceId === currentServiceId
      const chosen = isCurrent && currentTarget
        ? currentTarget
        : pickBestSiblingCandidate(group.candidates, preferredAccount, prefs)
      siblings.push({
        id: JSON.stringify([chosen.runtimeId, chosen.serviceId, chosen.model.hostId, chosen.model.ref]),
        serviceId: group.serviceId,
        serviceLabel: group.serviceLabel,
        runtimeId: chosen.runtimeId,
        runtimeLabel: chosen.runtimeLabel,
        model: isCurrent ? model : chosen.model,
        current: isCurrent,
        sameRuntime: group.sameRuntime,
      })
    }
    return siblings
  }

  // Flat models catalog (without runtimeTargets)
  const byProvider = new Map<string, CordisXModelDescriptor[]>()
  for (const candidate of models) {
    if (!sharesCanonicalModelKey(targetKeys, candidate)) continue
    const list = byProvider.get(candidate.ref.providerId)
    if (list) list.push(candidate)
    else byProvider.set(candidate.ref.providerId, [candidate])
  }
  if (byProvider.size < 2) return []

  const siblings: CrossProviderModelSibling[] = []
  for (const [providerId, candidates] of byProvider.entries()) {
    const isCurrent = providerId === model.ref.providerId
    const chosen = isCurrent
      ? model
      : pickBestSiblingCandidate(
        candidates.map(item => ({ model: item })),
        preferredAccount,
        prefs,
      ).model
    siblings.push({
      id: JSON.stringify([providerId, chosen.hostId, chosen.ref]),
      serviceId: providerId,
      model: chosen,
      current: isCurrent,
      sameRuntime: true,
    })
  }
  return siblings
}
