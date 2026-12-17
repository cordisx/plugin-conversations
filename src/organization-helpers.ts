import type { CordisXSessionSummary } from 'cordisx/contracts'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { OrganizationState } from './organization.js'
import { extractSessionIdFromSearchUri } from './overview-search.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { key } from './session.js'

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
