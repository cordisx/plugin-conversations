import type { CordisXModelDescriptor, CordisXSessionSummary } from 'cordisx/contracts'
import { type ArchivedSessionRecord, filterLocallyArchivedSessions } from './archived-sessions.js'
import { buildChannelTaskHierarchy } from './channel-task.js'
import type { Copy } from './locales.js'
import {
  type NativeGroupDescriptor,
  type NativeProjectDescriptor,
  readNativeSessionMetadata,
} from './native-session-metadata.js'
import {
  hasNativeBucketMetadata,
  isPinnedSectionLabel,
  isProjectPinned,
  isSessionPinned,
  matchesSessionSearch,
  normalizeCustomTitle,
  normalizeGroupName,
  normalizePinnedProjectKey,
  normalizeTag,
  normalizeTags,
  sortByManualOrder,
  toggleProjectPin,
} from './organization-helpers.js'
import { resolveSessionRuntime, type RuntimeTarget, workspaceDisplayName } from './runtime-targets.js'
import { key, normalizeSessionRef, type PersistedSessionRef, type Ref } from './session.js'
import type { SideConversationParentLink } from './side-conversation-relations.js'

export {
  hasNativeBucketMetadata,
  isProjectPinned,
  isSessionPinned,
  matchesSessionSearch,
  normalizeCustomTitle,
  normalizeGroupName,
  normalizePinnedProjectKey,
  normalizeTag,
  normalizeTags,
  type SideConversationParentLink,
  toggleProjectPin,
}

export const ORGANIZATION_DOC_ID = 'conversations-org-v1'
export const PINNED_SECTION_ID = '__pinned__'
export const PROJECTS_ROOT_SECTION_ID = '__projects_root__'
export const CUSTOM_UNGROUPED_SECTION_ID = 'custom:'
export const PROJECT_UNASSIGNED_SECTION_ID = 'project:'
export const TAG_UNTAGGED_SECTION_ID = 'tag:'

const MAX_GROUPS = 64

export type GroupMode = 'custom' | 'project' | 'model' | 'runtime' | 'tag'

export type UserGroup = {
  readonly id: string
  readonly name: string
  readonly collapsed?: boolean
}

export type SessionOrgRecord = {
  readonly ref: PersistedSessionRef
  readonly groupId?: string | null
  /** Explicit opt-out from native folder/project grouping in default view. */
  readonly unassignedGroup?: boolean
  /** `true` = pinned in CordisX; `false` = explicitly unpinned overriding native pin. */
  readonly pinned?: boolean
  readonly tags?: readonly string[]
  /** Plugin-held display title for this view only; never mutates the native session title. */
  readonly customTitle?: string
  /** Optional parent conversation relation for side conversations / attached right-dock tabs. */
  readonly sideParent?: SideConversationParentLink
}

export type OrganizationState = {
  readonly groupMode: GroupMode
  readonly listCollapsed: boolean
  readonly defaultCollapsed?: boolean
  readonly groups: readonly UserGroup[]
  readonly pinnedProjects?: readonly string[]
  readonly sessions: Readonly<Record<string, SessionOrgRecord>>
  readonly archivedSessions: Readonly<Record<string, ArchivedSessionRecord>>
  readonly order: Readonly<Record<string, readonly string[]>>
  readonly collapsedSections: Readonly<Record<string, boolean>>
}

export type NativeSectionFilter =
  | { readonly kind: 'native-group'; readonly groupName: string }
  | { readonly kind: 'project'; readonly projectName: string; readonly excludeNativeGroups?: boolean }
  | { readonly kind: 'ungrouped' }

export type ConversationSection = {
  readonly id: string
  readonly kind:
    | 'pinned'
    | 'custom'
    | 'native-group'
    | 'project-root'
    | 'project'
    | 'ungrouped'
    | 'model'
    | 'runtime'
    | 'tag'
    | 'untagged'
  readonly label: string
  readonly groupId?: string
  readonly runtimeId?: string
  readonly projectPath?: string
  readonly modelIdentity?: { readonly providerId: string; readonly modelId: string }
  readonly tagName?: string
  readonly collapsed: boolean
  readonly items: readonly CordisXSessionSummary[]
  readonly children?: readonly ConversationSection[]
  readonly emptyDroppable: boolean
  readonly expectedCount?: number
  readonly nativeFilter?: NativeSectionFilter
}

export function emptyOrganizationState(): OrganizationState {
  return {
    groupMode: 'custom',
    listCollapsed: false,
    groups: [],
    sessions: {},
    archivedSessions: {},
    order: {},
    collapsedSections: {},
  }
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

export function setGroupMode(state: OrganizationState, groupMode: GroupMode): OrganizationState {
  if (state.groupMode === groupMode) return state
  return { ...state, groupMode }
}

export function setListCollapsed(state: OrganizationState, listCollapsed: boolean): OrganizationState {
  if (state.listCollapsed === listCollapsed) return state
  return { ...state, listCollapsed }
}

export function isSectionCollapsed(state: OrganizationState, sectionId: string): boolean {
  if (sectionId.startsWith('custom:') && sectionId !== CUSTOM_UNGROUPED_SECTION_ID) {
    const groupId = sectionId.slice('custom:'.length)
    const group = state.groups.find(g => g.id === groupId)
    if (group?.collapsed !== undefined) return group.collapsed === true
    return state.defaultCollapsed === true
  }
  const explicit = state.collapsedSections[sectionId]
  if (explicit !== undefined) return explicit === true
  return state.defaultCollapsed === true
}

export function setAllSectionsCollapsed(
  state: OrganizationState,
  _sectionIds: readonly string[],
  collapsed: boolean,
): OrganizationState {
  const groups = state.groups.map(group => ({ ...group, collapsed }))
  const { defaultCollapsed: _prevDefault, ...rest } = state
  return {
    ...rest,
    ...(collapsed ? { defaultCollapsed: true } : {}),
    groups,
    collapsedSections: {},
  }
}

export function createGroup(
  state: OrganizationState,
  rawName: string,
  createId: () => string = () => `grp-${crypto.randomUUID()}`,
): { readonly state: OrganizationState; readonly group?: UserGroup } {
  const name = normalizeGroupName(rawName)
  if (!name || state.groups.length >= MAX_GROUPS) return { state }
  const group: UserGroup = { id: createId(), name }
  return {
    state: { ...state, groups: [...state.groups, group] },
    group,
  }
}

export function renameGroup(state: OrganizationState, groupId: string, rawName: string): OrganizationState {
  const name = normalizeGroupName(rawName)
  if (!name) return state
  let changed = false
  const groups = state.groups.map(group => {
    if (group.id !== groupId || group.name === name) return group
    changed = true
    return { ...group, name }
  })
  return changed ? { ...state, groups } : state
}

export function deleteGroup(state: OrganizationState, groupId: string): OrganizationState {
  if (!state.groups.some(g => g.id === groupId)) return state
  const groups = state.groups.filter(g => g.id !== groupId)
  const sessions: Record<string, SessionOrgRecord> = {}
  for (const [k, entry] of Object.entries(state.sessions)) {
    if (entry.groupId === groupId) {
      const { groupId: _removed, ...rest } = entry
      sessions[k] = rest
    } else {
      sessions[k] = entry
    }
  }
  const order = { ...state.order }
  delete order[customGroupSectionId(groupId)]
  const collapsedSections = { ...state.collapsedSections }
  delete collapsedSections[customGroupSectionId(groupId)]
  return { ...state, groups, sessions, order, collapsedSections }
}

export function toggleSectionCollapsed(state: OrganizationState, sectionId: string): OrganizationState {
  const defaultVal = state.defaultCollapsed === true
  if (sectionId.startsWith('custom:') && sectionId !== CUSTOM_UNGROUPED_SECTION_ID) {
    const groupId = sectionId.slice('custom:'.length)
    const groups = state.groups.map(group => {
      if (group.id !== groupId) return group
      const current = group.collapsed !== undefined ? group.collapsed : defaultVal
      return { ...group, collapsed: !current }
    })
    return { ...state, groups }
  }
  const nextCollapsed = !isSectionCollapsed(state, sectionId)
  const collapsedSections = { ...state.collapsedSections }
  if (nextCollapsed === defaultVal) delete collapsedSections[sectionId]
  else collapsedSections[sectionId] = nextCollapsed
  return { ...state, collapsedSections }
}

function upsertSession(
  state: OrganizationState,
  ref: Ref,
  update: (current: SessionOrgRecord) => SessionOrgRecord,
): Record<string, SessionOrgRecord> {
  const canonical = key(ref)
  const normalizedRef = normalizeSessionRef(ref)
  const existing = state.sessions[canonical] ?? { ref: normalizedRef }
  return {
    ...state.sessions,
    [canonical]: update({ ...existing, ref: normalizedRef }),
  }
}

function removeFromBucketOrder(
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

function insertIntoBucketOrder(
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

export function setSessionCustomTitle(state: OrganizationState, ref: Ref, rawTitle: string): OrganizationState {
  const clean = normalizeCustomTitle(rawTitle)
  const sessions = upsertSession(state, ref, entry => {
    if (!clean) {
      const { customTitle: _removed, ...rest } = entry
      return rest
    }
    return { ...entry, customTitle: clean }
  })
  return { ...state, sessions }
}

export function toggleSessionPin(
  state: OrganizationState,
  ref: Ref,
  nativePinned = false,
): OrganizationState {
  const canonical = key(ref)
  const currentPin = state.sessions[canonical]?.pinned
  const wasPinned = currentPin ?? nativePinned
  const sessions = upsertSession(state, ref, entry => {
    if (wasPinned) {
      const { pinned: _removed, ...rest } = entry
      return nativePinned ? { ...rest, pinned: false } : rest
    }
    return { ...entry, pinned: true }
  })
  const order = wasPinned
    ? removeFromBucketOrder(state.order, PINNED_SECTION_ID, canonical)
    : {
      ...state.order,
      [PINNED_SECTION_ID]: [canonical, ...(state.order[PINNED_SECTION_ID] ?? []).filter(item => item !== canonical)],
    }
  return { ...state, sessions, order }
}

export function setSessionGroup(
  state: OrganizationState,
  ref: Ref,
  groupId: string | null,
  hasNativeBucket = false,
): OrganizationState {
  if (groupId !== null && !state.groups.some(g => g.id === groupId)) return state
  const canonical = key(ref)
  const previousGroupId = state.sessions[canonical]?.groupId ?? null
  const sessions = upsertSession(state, ref, entry => {
    const { groupId: _removedGroup, unassignedGroup: _removedUnassigned, ...rest } = entry
    if (groupId === null) {
      return hasNativeBucket ? { ...rest, unassignedGroup: true } : rest
    }
    return { ...rest, groupId }
  })
  const prevBucket = previousGroupId ? customGroupSectionId(previousGroupId) : CUSTOM_UNGROUPED_SECTION_ID
  const nextBucket = groupId ? customGroupSectionId(groupId) : CUSTOM_UNGROUPED_SECTION_ID
  let order = removeFromBucketOrder(state.order, prevBucket, canonical)
  if (nextBucket !== prevBucket) {
    order = {
      ...order,
      [nextBucket]: [canonical, ...(order[nextBucket] ?? []).filter(item => item !== canonical)],
    }
  }
  return { ...state, sessions, order }
}

export function setSessionTags(state: OrganizationState, ref: Ref, rawTags: readonly string[]): OrganizationState {
  const tags = normalizeTags(rawTags)
  const sessions = upsertSession(state, ref, entry => {
    if (tags.length === 0) {
      const { tags: _removed, ...rest } = entry
      return rest
    }
    return { ...entry, tags }
  })
  return { ...state, sessions }
}

export function moveSession(
  state: OrganizationState,
  input: {
    readonly ref: Ref
    readonly sourceSectionId: string
    readonly targetSectionId: string
    readonly targetIndex: number
    readonly visibleKeysInTarget: readonly string[]
    readonly mode: GroupMode
    readonly nativePinned?: boolean
    readonly hasNativeBucket?: boolean
  },
): OrganizationState {
  const canonical = key(input.ref)
  const {
    sourceSectionId,
    targetSectionId,
    targetIndex,
    visibleKeysInTarget,
    mode,
    nativePinned = false,
    hasNativeBucket = false,
  } = input

  if (targetSectionId === PINNED_SECTION_ID) {
    const sessions = upsertSession(state, input.ref, entry => ({ ...entry, pinned: true }))
    const order = insertIntoBucketOrder(state.order, PINNED_SECTION_ID, canonical, visibleKeysInTarget, targetIndex)
    return { ...state, sessions, order }
  }

  const clearPinEntry = (entry: SessionOrgRecord): SessionOrgRecord => {
    const keepExplicitUnpin = nativePinned
      || entry.pinned === false
      || (sourceSectionId === PINNED_SECTION_ID && entry.pinned !== true)
    const { pinned: _removed, ...rest } = entry
    return keepExplicitUnpin ? { ...rest, pinned: false } : rest
  }

  if (mode === 'custom') {
    const leavingPinned = sourceSectionId === PINNED_SECTION_ID && targetSectionId !== PINNED_SECTION_ID
    const isCustomTarget = targetSectionId === CUSTOM_UNGROUPED_SECTION_ID || targetSectionId.startsWith('custom:')
    if (!isCustomTarget) {
      if (sourceSectionId !== targetSectionId && !leavingPinned) return state
      const sessions = leavingPinned ? upsertSession(state, input.ref, clearPinEntry) : state.sessions
      let order = leavingPinned ? removeFromBucketOrder(state.order, PINNED_SECTION_ID, canonical) : state.order
      order = insertIntoBucketOrder(order, targetSectionId, canonical, visibleKeysInTarget, targetIndex)
      return { ...state, sessions, order }
    }
    const targetGroupId = targetSectionId === CUSTOM_UNGROUPED_SECTION_ID
      ? null
      : targetSectionId.slice('custom:'.length)
    if (targetGroupId !== null && !state.groups.some(g => g.id === targetGroupId)) return state

    const movingOutOfNative = targetGroupId === null
      && (hasNativeBucket || sourceSectionId.startsWith('native-group:') || sourceSectionId.startsWith('project:'))

    const sessions = upsertSession(state, input.ref, entry => {
      const unpinned = clearPinEntry(entry)
      const { groupId: _removedGroup, unassignedGroup: _removedUnassigned, ...rest } = unpinned
      return {
        ...rest,
        ...(targetGroupId ? { groupId: targetGroupId } : {}),
        ...(movingOutOfNative ? { unassignedGroup: true } : {}),
      }
    })
    let order = removeFromBucketOrder(state.order, PINNED_SECTION_ID, canonical)
    if (sourceSectionId !== targetSectionId) {
      order = removeFromBucketOrder(order, sourceSectionId, canonical)
    }
    order = insertIntoBucketOrder(order, targetSectionId, canonical, visibleKeysInTarget, targetIndex)
    return { ...state, sessions, order }
  }

  if (mode === 'tag') {
    if (targetSectionId !== TAG_UNTAGGED_SECTION_ID && !targetSectionId.startsWith('tag:')) return state
    const targetTag = targetSectionId === TAG_UNTAGGED_SECTION_ID ? null : targetSectionId.slice('tag:'.length)
    const sourceTag = sourceSectionId.startsWith('tag:') && sourceSectionId !== TAG_UNTAGGED_SECTION_ID
      ? sourceSectionId.slice('tag:'.length)
      : null
    const sessions = upsertSession(state, input.ref, entry => {
      const unpinned = clearPinEntry(entry)
      const existingTags = unpinned.tags ?? []
      let nextTags: readonly string[]
      if (targetTag === null) {
        nextTags = []
      } else {
        const filtered = sourceTag && sourceTag !== targetTag
          ? existingTags.filter(t => t.toLocaleLowerCase() !== sourceTag.toLocaleLowerCase())
          : existingTags
        nextTags = normalizeTags([...filtered, targetTag])
      }
      const { tags: _removedTags, ...rest } = unpinned
      return {
        ...rest,
        ...(nextTags.length > 0 ? { tags: nextTags } : {}),
      }
    })
    let order = removeFromBucketOrder(state.order, PINNED_SECTION_ID, canonical)
    if (sourceSectionId !== targetSectionId) {
      order = removeFromBucketOrder(order, sourceSectionId, canonical)
    }
    order = insertIntoBucketOrder(order, targetSectionId, canonical, visibleKeysInTarget, targetIndex)
    return { ...state, sessions, order }
  }

  const leavingPinned = sourceSectionId === PINNED_SECTION_ID && targetSectionId !== PINNED_SECTION_ID
  if (sourceSectionId !== targetSectionId && !leavingPinned) return state
  const sessions = leavingPinned
    ? upsertSession(state, input.ref, clearPinEntry)
    : state.sessions
  let order = leavingPinned ? removeFromBucketOrder(state.order, PINNED_SECTION_ID, canonical) : state.order
  order = insertIntoBucketOrder(order, targetSectionId, canonical, visibleKeysInTarget, targetIndex)
  return { ...state, sessions, order }
}

export function moveSessionByDelta(
  state: OrganizationState,
  input: {
    readonly ref: Ref
    readonly sectionId: string
    readonly orderedSectionKeys: readonly string[]
    readonly delta: -1 | 1
  },
): OrganizationState {
  const canonical = key(input.ref)
  const currentIndex = input.orderedSectionKeys.indexOf(canonical)
  if (currentIndex < 0) return state
  const nextIndex = currentIndex + input.delta
  if (nextIndex < 0 || nextIndex >= input.orderedSectionKeys.length) return state
  const reordered = [...input.orderedSectionKeys]
  reordered.splice(currentIndex, 1)
  reordered.splice(nextIndex, 0, canonical)
  const existing = state.order[input.sectionId] ?? []
  const visibleSet = new Set(reordered)
  const preservedHidden = existing.filter(item => !visibleSet.has(item))
  return {
    ...state,
    order: {
      ...state.order,
      [input.sectionId]: [...reordered, ...preservedHidden],
    },
  }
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

export function buildConversationSections(input: {
  readonly sessions: readonly CordisXSessionSummary[]
  readonly org: OrganizationState
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly nativeGroups?: readonly NativeGroupDescriptor[]
  readonly nativeProjects?: readonly NativeProjectDescriptor[]
  readonly ungroupedCount?: number
  readonly ancestorsByHeadKey?: ReadonlyMap<string, readonly CordisXSessionSummary[]>
  readonly t: Copy
  readonly searchTerm?: string
}): readonly ConversationSection[] {
  const {
    sessions,
    org,
    models,
    runtimeTargets,
    nativeGroups = [],
    nativeProjects = [],
    ungroupedCount,
    ancestorsByHeadKey,
    t,
    searchTerm = '',
  } = input
  const visibleSessions = filterLocallyArchivedSessions(sessions, org.archivedSessions)
  const trimmedSearch = searchTerm.trim()
  const sessionMatchesQuery = (s: CordisXSessionSummary) =>
    matchesSessionSearch(s, trimmedSearch, org, runtimeTargets)
    || Boolean(
      ancestorsByHeadKey?.get(key(s.ref))?.some(anc => matchesSessionSearch(anc, trimmedSearch, org, runtimeTargets)),
    )
  const channelHierarchy = buildChannelTaskHierarchy({
    sessions: visibleSessions,
    searchTerm: trimmedSearch,
    matchesSession: trimmedSearch ? sessionMatchesQuery : undefined,
  })
  const filtered = channelHierarchy.topLevelSessions

  const pinnedItems: CordisXSessionSummary[] = []
  const regularItems: CordisXSessionSummary[] = []
  for (const session of filtered) {
    if (isSessionPinned(org, session)) pinnedItems.push(session)
    else regularItems.push(session)
  }

  const sortedPinnedItems = sortByManualOrder(
    pinnedItems,
    org.order[PINNED_SECTION_ID],
    item => readNativeSessionMetadata(item).pinnedOrder,
  )
  const pinnedOrderIndex = new Map((org.pinnedProjects ?? []).map((item, idx) => [item, idx]))
  const sortPinnedProjectSections = (list: readonly ConversationSection[]) =>
    [...list].sort((a, b) => {
      const ia = pinnedOrderIndex.get(normalizePinnedProjectKey(a.id)) ?? Number.MAX_SAFE_INTEGER
      const ib = pinnedOrderIndex.get(normalizePinnedProjectKey(b.id)) ?? Number.MAX_SAFE_INTEGER
      return ia - ib
    })
  const pushPinnedSection = (pinnedProjectsList: readonly ConversationSection[] = []) => {
    if (sortedPinnedItems.length === 0 && pinnedProjectsList.length === 0) return
    sections.unshift({
      id: PINNED_SECTION_ID,
      kind: 'pinned',
      label: t('group.pinned'),
      collapsed: isSectionCollapsed(org, PINNED_SECTION_ID),
      items: sortedPinnedItems,
      ...(pinnedProjectsList.length > 0 ? { children: sortPinnedProjectSections(pinnedProjectsList) } : {}),
      emptyDroppable: false,
    })
  }

  const sections: ConversationSection[] = []
  if (org.groupMode !== 'custom' && org.groupMode !== 'project') {
    pushPinnedSection()
  }

  if (org.groupMode === 'custom') {
    const byCustomGroup = new Map<string, CordisXSessionSummary[]>(org.groups.map(group => [group.id, []]))
    const customGroupByLowerName = new Map<string, string>()
    for (const group of org.groups) {
      customGroupByLowerName.set(group.name.toLocaleLowerCase(), group.id)
    }

    const nativeGroupBuckets = new Map<
      string,
      { key: string; label: string; position?: number; expectedCount?: number; items: CordisXSessionSummary[] }
    >()
    for (const descriptor of nativeGroups) {
      if (isPinnedSectionLabel(descriptor.name)) continue
      const lower = descriptor.name.toLocaleLowerCase()
      if (customGroupByLowerName.has(lower) || nativeGroupBuckets.has(lower)) continue
      nativeGroupBuckets.set(lower, {
        key: lower,
        label: descriptor.name,
        ...(descriptor.position !== undefined ? { position: descriptor.position } : {}),
        ...(descriptor.sessionCount !== undefined ? { expectedCount: descriptor.sessionCount } : {}),
        items: [],
      })
    }

    const nativeProjectBuckets = new Map<
      string,
      {
        key: string
        label: string
        rootPath?: string
        position?: number
        expectedCount?: number
        items: CordisXSessionSummary[]
      }
    >()
    for (const descriptor of nativeProjects) {
      const lower = descriptor.name.toLocaleLowerCase()
      if (customGroupByLowerName.has(lower) || nativeGroupBuckets.has(lower) || nativeProjectBuckets.has(lower)) {
        continue
      }
      nativeProjectBuckets.set(lower, {
        key: lower,
        label: descriptor.name,
        ...(descriptor.rootPath ? { rootPath: descriptor.rootPath } : {}),
        ...(descriptor.position !== undefined ? { position: descriptor.position } : {}),
        ...(descriptor.sessionCount !== undefined ? { expectedCount: descriptor.sessionCount } : {}),
        items: [],
      })
    }

    const ungrouped: CordisXSessionSummary[] = []

    for (const session of regularItems) {
      const meta = org.sessions[key(session.ref)]
      const customBucket = meta?.groupId ? byCustomGroup.get(meta.groupId) : undefined
      if (customBucket) {
        customBucket.push(session)
        continue
      }
      if (meta?.unassignedGroup) {
        ungrouped.push(session)
        continue
      }
      const native = readNativeSessionMetadata(session)
      if (native.groupName && !isPinnedSectionLabel(native.groupName)) {
        const lower = native.groupName.toLocaleLowerCase()
        const matchingCustomId = customGroupByLowerName.get(lower)
        if (matchingCustomId) {
          byCustomGroup.get(matchingCustomId)!.push(session)
          continue
        }
        let bucket = nativeGroupBuckets.get(lower)
        if (!bucket) {
          bucket = {
            key: lower,
            label: native.groupName,
            ...(native.groupOrder !== undefined ? { position: native.groupOrder } : {}),
            items: [],
          }
          nativeGroupBuckets.set(lower, bucket)
        }
        bucket.items.push(session)
        continue
      }
      if (native.projectName) {
        const lower = native.projectName.toLocaleLowerCase()
        const matchingCustomId = customGroupByLowerName.get(lower)
        if (matchingCustomId) {
          byCustomGroup.get(matchingCustomId)!.push(session)
          continue
        }
        const matchingNativeGroup = nativeGroupBuckets.get(lower)
        if (matchingNativeGroup) {
          matchingNativeGroup.items.push(session)
          continue
        }
        let bucket = nativeProjectBuckets.get(lower)
        if (!bucket) {
          bucket = {
            key: lower,
            label: native.projectName,
            ...(session.cwd ? { rootPath: session.cwd } : {}),
            items: [],
          }
          nativeProjectBuckets.set(lower, bucket)
        }
        bucket.items.push(session)
        continue
      }
      ungrouped.push(session)
    }

    for (const group of org.groups) {
      const groupItems = byCustomGroup.get(group.id) ?? []
      const matchesGroupName = trimmedSearch
        ? group.name.toLocaleLowerCase().includes(trimmedSearch.toLocaleLowerCase())
        : false
      if (trimmedSearch && groupItems.length === 0 && !matchesGroupName) continue
      const sectionId = customGroupSectionId(group.id)
      sections.push({
        id: sectionId,
        kind: 'custom',
        label: group.name,
        groupId: group.id,
        collapsed: group.collapsed !== undefined ? group.collapsed === true : org.defaultCollapsed === true,
        items: sortByManualOrder(groupItems, org.order[sectionId]),
        emptyDroppable: true,
      })
    }

    const orderedNativeGroups = [...nativeGroupBuckets.values()]
      .filter(bucket => bucket.items.length > 0 || (!trimmedSearch && (bucket.expectedCount ?? 0) > 0))
      .sort((a, b) => {
        if (a.position !== undefined && b.position !== undefined && a.position !== b.position) {
          return a.position - b.position
        }
        return 0
      })

    for (const bucket of orderedNativeGroups) {
      const sectionId = nativeGroupSectionId(bucket.key)
      sections.push({
        id: sectionId,
        kind: 'native-group',
        label: bucket.label,
        collapsed: isSectionCollapsed(org, sectionId),
        items: sortByManualOrder(
          bucket.items,
          org.order[sectionId],
          item => readNativeSessionMetadata(item).groupOrder,
        ),
        emptyDroppable: false,
        ...(!trimmedSearch && bucket.expectedCount !== undefined ? { expectedCount: bucket.expectedCount } : {}),
        nativeFilter: { kind: 'native-group', groupName: bucket.label },
      })
    }

    const orderedNativeProjects = [...nativeProjectBuckets.values()]
      .filter(bucket => bucket.items.length > 0 || (!trimmedSearch && (bucket.expectedCount ?? 0) > 0))
      .sort((a, b) => {
        if (a.position !== undefined && b.position !== undefined && a.position !== b.position) {
          return a.position - b.position
        }
        return 0
      })

    const hasPriorSections = org.groups.length > 0
      || orderedNativeGroups.length > 0
      || orderedNativeProjects.length > 0
    if (ungrouped.length > 0 || (!trimmedSearch && (ungroupedCount ?? 0) > 0) || (hasPriorSections && !trimmedSearch)) {
      sections.push({
        id: CUSTOM_UNGROUPED_SECTION_ID,
        kind: 'ungrouped',
        label: t('group.ungrouped'),
        collapsed: isSectionCollapsed(org, CUSTOM_UNGROUPED_SECTION_ID),
        items: sortByManualOrder(ungrouped, org.order[CUSTOM_UNGROUPED_SECTION_ID]),
        emptyDroppable: true,
        ...(!trimmedSearch && ungroupedCount !== undefined ? { expectedCount: ungroupedCount } : {}),
        nativeFilter: { kind: 'ungrouped' },
      })
    }

    const pinnedProjectSections: ConversationSection[] = []
    const unpinnedProjectSections: ConversationSection[] = []
    for (const bucket of orderedNativeProjects) {
      const sectionId = projectSectionId(bucket.key)
      const projectSection: ConversationSection = {
        id: sectionId,
        kind: 'project',
        label: bucket.label,
        ...(bucket.rootPath ? { projectPath: bucket.rootPath } : {}),
        collapsed: isSectionCollapsed(org, sectionId),
        items: sortByManualOrder(bucket.items, org.order[sectionId]),
        emptyDroppable: false,
        ...(!trimmedSearch && bucket.expectedCount !== undefined ? { expectedCount: bucket.expectedCount } : {}),
        nativeFilter: { kind: 'project', projectName: bucket.label, excludeNativeGroups: true },
      }
      if (isProjectPinned(org, bucket.key)) pinnedProjectSections.push(projectSection)
      else unpinnedProjectSections.push(projectSection)
    }

    if (unpinnedProjectSections.length > 0) {
      sections.push({
        id: PROJECTS_ROOT_SECTION_ID,
        kind: 'project-root',
        label: t('group.mode.project.short'),
        collapsed: isSectionCollapsed(org, PROJECTS_ROOT_SECTION_ID),
        items: [],
        children: unpinnedProjectSections,
        emptyDroppable: false,
      })
    }
    pushPinnedSection(pinnedProjectSections)
    return sections
  }

  if (org.groupMode === 'project') {
    const buckets = new Map<
      string,
      { id: string; label: string; rootPath?: string; expectedCount?: number; items: CordisXSessionSummary[] }
    >()
    if (!trimmedSearch) {
      for (const descriptor of nativeProjects) {
        const expected = descriptor.totalSessionCount ?? descriptor.sessionCount
        if ((expected ?? 0) <= 0) continue
        const lower = descriptor.name.toLocaleLowerCase()
        const id = projectSectionId(lower)
        if (!buckets.has(id)) {
          buckets.set(id, {
            id,
            label: descriptor.name,
            ...(descriptor.rootPath ? { rootPath: descriptor.rootPath } : {}),
            ...(expected !== undefined ? { expectedCount: expected } : {}),
            items: [],
          })
        }
      }
    }
    for (const session of regularItems) {
      const native = readNativeSessionMetadata(session)
      const label = native.projectName || workspaceDisplayName(session.cwd) || t('group.unknown.project')
      const lower = label.toLocaleLowerCase()
      const id = native.projectName || workspaceDisplayName(session.cwd)
        ? projectSectionId(lower)
        : PROJECT_UNASSIGNED_SECTION_ID
      let bucket = buckets.get(id)
      if (!bucket) {
        bucket = {
          id,
          label,
          ...(session.cwd ? { rootPath: session.cwd } : {}),
          items: [],
        }
        buckets.set(id, bucket)
      }
      bucket.items.push(session)
    }
    const pinnedProjectSections: ConversationSection[] = []
    for (const [id, bucket] of buckets) {
      const projectSection: ConversationSection = {
        id,
        kind: 'project',
        label: bucket.label,
        ...(bucket.rootPath ? { projectPath: bucket.rootPath } : {}),
        collapsed: isSectionCollapsed(org, id),
        items: sortByManualOrder(bucket.items, org.order[id]),
        emptyDroppable: false,
        ...(!trimmedSearch && bucket.expectedCount !== undefined ? { expectedCount: bucket.expectedCount } : {}),
        ...(id !== PROJECT_UNASSIGNED_SECTION_ID
          ? { nativeFilter: { kind: 'project', projectName: bucket.label } }
          : {}),
      }
      if (id !== PROJECT_UNASSIGNED_SECTION_ID && isProjectPinned(org, id)) {
        pinnedProjectSections.push(projectSection)
      } else {
        sections.push(projectSection)
      }
    }
    pushPinnedSection(pinnedProjectSections)
    return sections
  }

  if (org.groupMode === 'model') {
    const modelLabels = new Map<string, string>()
    for (const m of models) {
      modelLabels.set(JSON.stringify([m.ref.providerId, m.ref.modelId]), m.label)
    }
    const buckets = new Map<
      string,
      { label: string; providerId: string; modelId: string; items: CordisXSessionSummary[] }
    >()
    for (const session of regularItems) {
      const providerId = session.model.providerId
      const modelId = session.model.modelId
      const id = modelSectionId(providerId, modelId)
      let bucket = buckets.get(id)
      if (!bucket) {
        const label = modelLabels.get(JSON.stringify([providerId, modelId])) || modelId || t('group.unknown.model')
        bucket = { label, providerId, modelId, items: [] }
        buckets.set(id, bucket)
      }
      bucket.items.push(session)
    }
    for (const [id, bucket] of buckets) {
      sections.push({
        id,
        kind: 'model',
        label: bucket.label,
        modelIdentity: { providerId: bucket.providerId, modelId: bucket.modelId },
        collapsed: isSectionCollapsed(org, id),
        items: sortByManualOrder(bucket.items, org.order[id]),
        emptyDroppable: false,
      })
    }
    return sections
  }

  if (org.groupMode === 'runtime') {
    const buckets = new Map<string, { label: string; runtimeId?: string; items: CordisXSessionSummary[] }>()
    for (const session of regularItems) {
      const runtime = resolveSessionRuntime(runtimeTargets, session)
      const id = runtime ? runtimeSectionId(runtime.runtimeId) : 'runtime:'
      let bucket = buckets.get(id)
      if (!bucket) {
        bucket = {
          label: runtime ? runtime.runtimeLabel : t('group.unknown.runtime'),
          ...(runtime ? { runtimeId: runtime.runtimeId } : {}),
          items: [],
        }
        buckets.set(id, bucket)
      }
      bucket.items.push(session)
    }
    for (const [id, bucket] of buckets) {
      sections.push({
        id,
        kind: 'runtime',
        label: bucket.label,
        ...(bucket.runtimeId ? { runtimeId: bucket.runtimeId } : {}),
        collapsed: isSectionCollapsed(org, id),
        items: sortByManualOrder(bucket.items, org.order[id]),
        emptyDroppable: false,
      })
    }
    return sections
  }

  const tagBuckets = new Map<string, { label: string; items: CordisXSessionSummary[] }>()
  const untagged: CordisXSessionSummary[] = []
  for (const session of regularItems) {
    const tags = org.sessions[key(session.ref)]?.tags ?? []
    if (tags.length === 0) {
      untagged.push(session)
      continue
    }
    for (const tag of tags) {
      const lower = tag.toLocaleLowerCase()
      let bucket = tagBuckets.get(lower)
      if (!bucket) {
        bucket = { label: tag, items: [] }
        tagBuckets.set(lower, bucket)
      }
      bucket.items.push(session)
    }
  }
  const sortedTags = [...tagBuckets.values()].sort((a, b) => a.label.localeCompare(b.label))
  for (const bucket of sortedTags) {
    const id = tagSectionId(bucket.label)
    sections.push({
      id,
      kind: 'tag',
      label: bucket.label,
      tagName: bucket.label,
      collapsed: isSectionCollapsed(org, id),
      items: sortByManualOrder(bucket.items, org.order[id]),
      emptyDroppable: true,
    })
  }
  if (untagged.length > 0 || (sortedTags.length > 0 && !trimmedSearch)) {
    sections.push({
      id: TAG_UNTAGGED_SECTION_ID,
      kind: 'untagged',
      label: t('group.untagged'),
      collapsed: isSectionCollapsed(org, TAG_UNTAGGED_SECTION_ID),
      items: sortByManualOrder(untagged, org.order[TAG_UNTAGGED_SECTION_ID]),
      emptyDroppable: true,
    })
  }
  return sections
}
