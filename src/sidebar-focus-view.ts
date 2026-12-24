import type { CordisXSessionSummary } from 'cordisx/contracts'
import { isSessionRunningOrWaiting, matchesSessionActivityRecency } from './organization-hidden-rules.js'
import { type ConversationSection, isSessionPinned, type OrganizationState } from './organization.js'

export const FOCUS_VIEW_RECENT_DAYS = 3
export const FOCUS_VIEW_STORAGE_KEY_PREFIX = 'cordisx.conversations.focus-view.v1'

export type ApplyFocusViewInput = {
  readonly sections: readonly ConversationSection[]
  readonly org: OrganizationState
  readonly enabled: boolean
  readonly nowMs?: number
}

export type ApplyFocusViewResult = {
  readonly sections: readonly ConversationSection[]
  readonly hiddenCount: number
}

export function buildFocusViewStorageKey(hostId: string): string {
  return `${FOCUS_VIEW_STORAGE_KEY_PREFIX}:${hostId.trim()}`
}

function getDefaultFocusViewStorage(): Storage | undefined {
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : undefined
  } catch {
    return undefined
  }
}

export function readPersistedFocusView(
  storageKey: string | undefined,
  storage?: Pick<Storage, 'getItem'>,
): boolean {
  if (!storageKey) return false
  const store = storage ?? getDefaultFocusViewStorage()
  if (!store) return false
  try {
    const raw = store.getItem(storageKey)
    return raw === 'true' || raw === '1'
  } catch {
    return false
  }
}

export function writePersistedFocusView(
  storageKey: string | undefined,
  enabled: boolean,
  storage?: Pick<Storage, 'setItem' | 'removeItem'>,
): void {
  if (!storageKey) return
  const store = storage ?? getDefaultFocusViewStorage()
  if (!store) return
  try {
    if (enabled) {
      store.setItem(storageKey, 'true')
    } else {
      store.removeItem(storageKey)
    }
  } catch {
    /* localStorage may be unavailable or full. */
  }
}

/**
 * Ephemeral Focus View predicate: keeps sessions that are currently running or waiting
 * for approval, locally/natively pinned, or active within `FOCUS_VIEW_RECENT_DAYS`.
 */
export function matchesFocusViewSession(
  session: CordisXSessionSummary,
  org: OrganizationState,
  nowMs: number = Date.now(),
): boolean {
  return (
    isSessionRunningOrWaiting(session)
    || isSessionPinned(org, session)
    || matchesSessionActivityRecency(session, 'within_days', FOCUS_VIEW_RECENT_DAYS, nowMs)
  )
}

/**
 * Apply the ephemeral Focus View filter over already-grouped sidebar sections without
 * mutating `org` or `org.sidebarRules`.
 */
export function applyFocusViewToSections(input: ApplyFocusViewInput): ApplyFocusViewResult {
  const { sections, org, enabled, nowMs = Date.now() } = input
  if (!enabled) {
    return { sections, hiddenCount: 0 }
  }

  let hiddenCount = 0

  const transform = (section: ConversationSection): ConversationSection | undefined => {
    const { hiddenItems: _droppedHidden, children, ...rest } = section

    if (section.kind === 'pinned') {
      return {
        ...rest,
        ...(children ? { children } : {}),
      }
    }

    const survivingItems = section.items.filter(session => matchesFocusViewSession(session, org, nowMs))
    hiddenCount += section.items.length - survivingItems.length

    if (children && children.length > 0) {
      const survivingChildren: ConversationSection[] = []
      for (const child of children) {
        const nextChild = transform(child)
        if (nextChild) survivingChildren.push(nextChild)
      }
      if (survivingItems.length === 0 && survivingChildren.length === 0) {
        return undefined
      }
      return {
        ...rest,
        items: survivingItems,
        ...(survivingChildren.length > 0 ? { children: survivingChildren } : {}),
      }
    }

    if (survivingItems.length === 0) {
      return undefined
    }
    return {
      ...rest,
      items: survivingItems,
    }
  }

  const nextSections: ConversationSection[] = []
  for (const section of sections) {
    const next = transform(section)
    if (next) nextSections.push(next)
  }

  return { sections: nextSections, hiddenCount }
}
