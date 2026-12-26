import type { CordisXSessionSummary } from 'cordisx/contracts'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { GroupMode, OrganizationState } from './organization.js'
import { extractSessionIdFromSearchUri } from './overview-search.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { key } from './session.js'

const MAX_GROUP_NAME_LENGTH = 48
const MAX_PINNED_PROJECTS = 64
const MAX_TAG_LENGTH = 32
const MAX_TAGS_PER_SESSION = 12
const MAX_CUSTOM_TITLE_LENGTH = 80

export function normalizeGroupName(raw: string): string {
  return raw.trim().replace(/\s+/gu, ' ').slice(0, MAX_GROUP_NAME_LENGTH)
}

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/\s+/gu, ' ').slice(0, MAX_TAG_LENGTH)
}

export function normalizeCustomTitle(raw: string): string {
  return raw.trim().replace(/\s+/gu, ' ').slice(0, MAX_CUSTOM_TITLE_LENGTH)
}

export function normalizeTags(rawTags: readonly string[]): readonly string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of rawTags) {
    const clean = normalizeTag(raw)
    if (!clean) continue
    const dedupeKey = clean.toLocaleLowerCase()
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    result.push(clean)
    if (result.length >= MAX_TAGS_PER_SESSION) break
  }
  return result
}

export function normalizePinnedProjectKey(raw: string): string {
  const trimmed = raw.trim()
  const withoutPrefix = trimmed.startsWith('project:') ? trimmed.slice('project:'.length) : trimmed
  return withoutPrefix.trim().toLocaleLowerCase().slice(0, 128)
}

export function isSessionPinned(state: OrganizationState, session: CordisXSessionSummary): boolean {
  const meta = state.sessions[key(session.ref)]
  if (meta?.pinned === true) return true
  if (meta?.pinned === false) return false
  return readNativeSessionMetadata(session).pinned
}

export function hasNativeBucketMetadata(session: CordisXSessionSummary): boolean {
  const native = readNativeSessionMetadata(session)
  return Boolean(native.groupName || native.projectName)
}

export function isProjectPinned(state: OrganizationState, projectKeyOrSectionId: string): boolean {
  const normalized = normalizePinnedProjectKey(projectKeyOrSectionId)
  if (!normalized) return false
  return Boolean(state.pinnedProjects?.includes(normalized))
}

export function toggleProjectPin(state: OrganizationState, projectKeyOrSectionId: string): OrganizationState {
  const normalized = normalizePinnedProjectKey(projectKeyOrSectionId)
  if (!normalized) return state
  const current = state.pinnedProjects ?? []
  if (current.includes(normalized)) {
    const next = current.filter(item => item !== normalized)
    if (next.length === 0) {
      const { pinnedProjects: _removed, ...rest } = state
      return rest
    }
    return { ...state, pinnedProjects: next }
  }
  return { ...state, pinnedProjects: [normalized, ...current].slice(0, MAX_PINNED_PROJECTS) }
}

export function sortByManualOrder(
  items: readonly CordisXSessionSummary[],
  manualOrder: readonly string[] | undefined,
  fallbackOrder?: (item: CordisXSessionSummary) => number | undefined,
): readonly CordisXSessionSummary[] {
  if (items.length <= 1) return items
  const rank = manualOrder?.length ? new Map(manualOrder.map((k, index) => [k, index])) : undefined
  if (!rank && !fallbackOrder) return items
  return [...items].sort((a, b) => {
    const rankA = rank?.get(key(a.ref))
    const rankB = rank?.get(key(b.ref))
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB
    if (rankA !== undefined) return -1
    if (rankB !== undefined) return 1
    if (fallbackOrder) {
      const orderA = fallbackOrder(a)
      const orderB = fallbackOrder(b)
      if (orderA !== undefined && orderB !== undefined && orderA !== orderB) return orderA - orderB
      if (orderA !== undefined && orderB === undefined) return -1
      if (orderA === undefined && orderB !== undefined) return 1
    }
    return 0
  })
}

export function isPinnedSectionLabel(name: string): boolean {
  const lower = name.trim().toLocaleLowerCase()
  return lower === 'pinned' || lower === '置顶' || lower === 'starred'
}

export function collectAllTags(state: OrganizationState): readonly string[] {
  const seen = new Map<string, string>()
  for (const entry of Object.values(state.sessions)) {
    for (const tag of entry.tags ?? []) {
      const lower = tag.toLocaleLowerCase()
      if (!seen.has(lower)) seen.set(lower, tag)
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}

export function customGroupSectionId(groupId: string): string {
  return `custom:${groupId}`
}

export function nativeGroupSectionId(groupKey: string): string {
  return `native-group:${groupKey}`
}

export function projectSectionId(projectKey: string): string {
  return `project:${projectKey}`
}

export function modelSectionId(providerId: string, modelId: string): string {
  return `model:${JSON.stringify([providerId, modelId])}`
}

export function runtimeSectionId(runtimeId: string): string {
  return `runtime:${runtimeId}`
}

export function tagSectionId(tag: string): string {
  return `tag:${tag}`
}

export function removeFromBucketOrder(
  order: Readonly<Record<string, readonly string[]>>,
  bucketId: string,
  canonical: string,
): Record<string, readonly string[]> {
  const current = order[bucketId]
  if (!current?.includes(canonical)) return { ...order }
  const next = { ...order }
  const filtered = current.filter(item => item !== canonical)
  if (filtered.length > 0) next[bucketId] = filtered
  else delete next[bucketId]
  return next
}

export function insertIntoBucketOrder(
  order: Readonly<Record<string, readonly string[]>>,
  bucketId: string,
  canonical: string,
  visibleKeys: readonly string[],
  targetIndex: number,
): Record<string, readonly string[]> {
  const existing = (order[bucketId] ?? []).filter(item => item !== canonical)
  const visibleWithoutSelf = visibleKeys.filter(item => item !== canonical)
  const clampedIndex = Math.max(0, Math.min(targetIndex, visibleWithoutSelf.length))
  const nextVisible = [
    ...visibleWithoutSelf.slice(0, clampedIndex),
    canonical,
    ...visibleWithoutSelf.slice(clampedIndex),
  ]
  const visibleSet = new Set(nextVisible)
  const preservedHidden = existing.filter(item => !visibleSet.has(item))
  return {
    ...order,
    [bucketId]: [...nextVisible, ...preservedHidden],
  }
}

const PINNED_ID = '__pinned__'
const MAX_SECTION_ORDER_PER_MODE = 256

/**
 * Order top-level sidebar sections by manual order for the active grouping mode.
 * Keeps `__pinned__` strictly at index 0 and preserves natural relative order
 * for any sections not yet present in `manualOrder`.
 */
export function sortSectionsByManualOrder<T extends { readonly id: string }>(
  sections: readonly T[],
  manualOrder?: readonly string[],
): T[] {
  const pinned = sections.filter(s => s.id === PINNED_ID)
  const rest = sections.filter(s => s.id !== PINNED_ID)
  if (!manualOrder || manualOrder.length === 0 || rest.length <= 1) return [...pinned, ...rest]
  const indexById = new Map(manualOrder.map((id, idx) => [id, idx] as const))
  const ordered = rest
    .map((section, originalIndex) => ({
      section,
      rank: indexById.get(section.id) ?? Number.MAX_SAFE_INTEGER,
      originalIndex,
    }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.originalIndex - b.originalIndex))
    .map(entry => entry.section)
  return [...pinned, ...ordered]
}

export function reorderSections(
  state: OrganizationState,
  input: {
    readonly mode: GroupMode
    readonly sectionId: string
    readonly targetIndex: number
    readonly visibleSectionIds: readonly string[]
  },
): OrganizationState {
  const sectionId = input.sectionId.trim()
  if (!sectionId || sectionId === PINNED_ID) return state
  const existing = (state.sectionOrder?.[input.mode] ?? []).filter(id => id && id !== PINNED_ID)
  const visible = [...new Set(input.visibleSectionIds.filter(id => id && id !== PINNED_ID))]
  const withoutSelf = visible.filter(id => id !== sectionId)
  const clamped = Math.max(0, Math.min(input.targetIndex, withoutSelf.length))
  const nextVisible = [
    ...withoutSelf.slice(0, clamped),
    sectionId,
    ...withoutSelf.slice(clamped),
  ]
  const visibleSet = new Set(nextVisible)
  const preservedHidden = existing.filter(id => !visibleSet.has(id))
  const nextList = [...nextVisible, ...preservedHidden].slice(0, MAX_SECTION_ORDER_PER_MODE)
  if (existing.length === nextList.length && existing.every((id, idx) => id === nextList[idx])) {
    return state
  }
  return {
    ...state,
    sectionOrder: {
      ...(state.sectionOrder ?? {}),
      [input.mode]: nextList,
    },
  }
}

export function pruneSectionOrder(
  sectionOrder: OrganizationState['sectionOrder'],
  removedSectionId: string,
): OrganizationState['sectionOrder'] {
  if (!sectionOrder) return undefined
  let changed = false
  const next: Record<string, readonly string[]> = {}
  for (const [mode, list] of Object.entries(sectionOrder)) {
    const filtered = list.filter(id => id !== removedSectionId)
    if (filtered.length !== list.length) changed = true
    if (filtered.length > 0) next[mode] = filtered
  }
  if (!changed) return sectionOrder
  return Object.keys(next).length > 0 ? next : undefined
}

export function matchesSessionSearch(
  session: CordisXSessionSummary,
  query: string,
  state: OrganizationState,
  runtimeTargets: readonly RuntimeTarget[],
): boolean {
  const trimmed = query.trim()
  if (!trimmed) return true
  const needle = trimmed.toLocaleLowerCase()
  const extractedId = extractSessionIdFromSearchUri(trimmed)?.toLocaleLowerCase()
  const sessionIdLower = session.ref.remoteSessionId.toLocaleLowerCase()
  if (extractedId && sessionIdLower.includes(extractedId)) return true
  if (sessionIdLower.includes(needle)) return true

  const canonical = key(session.ref)
  const meta = state.sessions[canonical]
  const native = readNativeSessionMetadata(session)
  const title = displayTitle(session.title, session.ref.remoteSessionId).toLocaleLowerCase()
  if (title.includes(needle)) return true
  if (meta?.customTitle?.toLocaleLowerCase().includes(needle)) return true
  if (native.preview?.toLocaleLowerCase().includes(needle)) return true
  if (native.projectName?.toLocaleLowerCase().includes(needle)) return true
  if (native.groupName?.toLocaleLowerCase().includes(needle)) return true
  if (native.channelTask?.channelLabel?.toLocaleLowerCase().includes(needle)) return true
  if (native.channelTask?.triggeredByName?.toLocaleLowerCase().includes(needle)) return true
  if (native.channelTask?.triggeredByRole?.toLocaleLowerCase().includes(needle)) return true
  if (native.channelTask?.taskId?.toLocaleLowerCase().includes(needle)) return true
  if (session.cwd?.toLocaleLowerCase().includes(needle)) return true
  if (session.model.modelId.toLocaleLowerCase().includes(needle)) return true
  if (session.model.providerId.toLocaleLowerCase().includes(needle)) return true
  if (session.ref.providerId.toLocaleLowerCase().includes(needle)) return true
  const runtime = resolveSessionRuntime(runtimeTargets, session)
  if (runtime?.runtimeLabel.toLocaleLowerCase().includes(needle)) return true
  if (runtime?.runtimeId.toLocaleLowerCase().includes(needle)) return true
  if (meta?.tags?.some(tag => tag.toLocaleLowerCase().includes(needle))) return true
  if (meta?.groupId) {
    const group = state.groups.find(g => g.id === meta.groupId)
    if (group?.name.toLocaleLowerCase().includes(needle)) return true
  }
  return false
}
