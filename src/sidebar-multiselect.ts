import { hideSession } from './organization-hidden-rules.js'
import {
  type ConversationSection,
  createGroup,
  normalizeTag,
  type OrganizationState,
  setSessionGroup,
  setSessionTags,
} from './organization.js'
import { key, type Ref } from './session.js'

export type SidebarMultiSelectState = {
  readonly selectedKeys: ReadonlySet<string>
  readonly anchorKey?: string
}

export type BatchGroupMoveItem = {
  readonly ref: Ref
  readonly hasNativeBucket: boolean
}

export function createEmptySidebarMultiSelect(): SidebarMultiSelectState {
  return { selectedKeys: new Set<string>() }
}

export function toggleSidebarMultiSelect(
  state: SidebarMultiSelectState,
  sessionKey: string,
): SidebarMultiSelectState {
  const next = new Set(state.selectedKeys)
  if (next.has(sessionKey)) {
    next.delete(sessionKey)
    if (next.size === 0) return createEmptySidebarMultiSelect()
    return {
      selectedKeys: next,
      ...(state.anchorKey && state.anchorKey !== sessionKey ? { anchorKey: state.anchorKey } : {}),
    }
  }
  next.add(sessionKey)
  return {
    selectedKeys: next,
    anchorKey: sessionKey,
  }
}

export function rangeSelectSidebarMultiSelect(
  state: SidebarMultiSelectState,
  targetKey: string,
  orderedVisibleKeys: readonly string[],
  fallbackAnchorKey?: string,
): SidebarMultiSelectState {
  const anchor = state.anchorKey ?? fallbackAnchorKey
  const next = new Set(state.selectedKeys)
  if (anchor) {
    const anchorIdx = orderedVisibleKeys.indexOf(anchor)
    const targetIdx = orderedVisibleKeys.indexOf(targetKey)
    if (anchorIdx >= 0 && targetIdx >= 0) {
      const start = Math.min(anchorIdx, targetIdx)
      const end = Math.max(anchorIdx, targetIdx)
      for (let i = start; i <= end; i += 1) {
        next.add(orderedVisibleKeys[i])
      }
      return { selectedKeys: next, anchorKey: anchor }
    }
  }
  next.add(targetKey)
  return { selectedKeys: next, anchorKey: targetKey }
}

export function pruneSidebarMultiSelect(
  state: SidebarMultiSelectState,
  validKeys: ReadonlySet<string>,
): SidebarMultiSelectState {
  if (state.selectedKeys.size === 0 && state.anchorKey === undefined) return state
  let changed = false
  const next = new Set<string>()
  for (const item of state.selectedKeys) {
    if (validKeys.has(item)) next.add(item)
    else changed = true
  }
  if (next.size === 0) return createEmptySidebarMultiSelect()
  const nextAnchor = state.anchorKey && validKeys.has(state.anchorKey) ? state.anchorKey : undefined
  if (!changed && nextAnchor === state.anchorKey) return state
  return {
    selectedKeys: next,
    ...(nextAnchor ? { anchorKey: nextAnchor } : {}),
  }
}

export function collectVisibleSessionKeys(
  sections: readonly ConversationSection[],
  options?: { readonly expandedOnly?: boolean },
): readonly string[] {
  const expandedOnly = options?.expandedOnly === true
  const seen = new Set<string>()
  const result: string[] = []

  const visit = (section: ConversationSection) => {
    if (expandedOnly && section.collapsed) return
    for (const session of section.items) {
      const canonical = key(session.ref)
      if (!seen.has(canonical)) {
        seen.add(canonical)
        result.push(canonical)
      }
    }
    if (section.children && section.children.length > 0) {
      for (const child of section.children) visit(child)
    }
  }

  for (const section of sections) visit(section)
  return result
}

export function applyBatchHideSessions(
  org: OrganizationState,
  refs: readonly Ref[],
): OrganizationState {
  let next = org
  for (const ref of refs) {
    next = hideSession(next, ref)
  }
  return next
}

export function applyBatchSetSessionGroup(
  org: OrganizationState,
  items: readonly BatchGroupMoveItem[],
  groupId: string | null,
): OrganizationState {
  if (groupId !== null && !org.groups.some(group => group.id === groupId)) return org
  let next = org
  for (const item of items) {
    next = setSessionGroup(next, item.ref, groupId, item.hasNativeBucket)
  }
  return next
}

export function applyBatchCreateGroupAndMove(
  org: OrganizationState,
  name: string,
  items: readonly BatchGroupMoveItem[],
  createId?: () => string,
): OrganizationState {
  const { state: withGroup, group } = createGroup(org, name, createId)
  if (!group) return org
  return applyBatchSetSessionGroup(withGroup, items, group.id)
}

export function applyBatchAddSessionTag(
  org: OrganizationState,
  refs: readonly Ref[],
  tag: string,
): OrganizationState {
  const cleanTag = normalizeTag(tag)
  if (!cleanTag || refs.length === 0) return org
  const lowerTag = cleanTag.toLocaleLowerCase()
  let next = org
  for (const ref of refs) {
    const existing = next.sessions[key(ref)]?.tags ?? []
    if (existing.some(item => item.toLocaleLowerCase() === lowerTag)) continue
    next = setSessionTags(next, ref, [...existing, cleanTag])
  }
  return next
}
