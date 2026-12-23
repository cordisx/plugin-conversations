import type {
  CordisXPlatform,
  CordisXPlatformResult,
  CordisXPlatformSessionRef,
  CordisXSessionPage,
  CordisXSessionProjection,
  CordisXSessionSummary,
  CordisXTasksListInput,
} from 'cordisx/contracts'
import {
  type CordisXChannelTaskProjection,
  type CordisXChannelTaskStatus,
  parseChannelTaskProjection,
  readChannelTaskProjection,
} from './channel-task.js'
import { canonicalRuntimeId, defaultRuntimeLabel } from './runtime-targets.js'
import { parseSessionTimelineIndex, type SessionTimelineIndex } from './timeline-index.js'
import { type CordisXContextSourceItem, readSessionContextSources } from './trace-context-sources.js'

export {
  canonicalRuntimeId,
  type CordisXChannelTaskProjection,
  type CordisXChannelTaskStatus,
  defaultRuntimeLabel,
  parseChannelTaskProjection,
  readChannelTaskProjection,
}

export type NativeGroupDescriptor = {
  readonly id: string
  readonly name: string
  readonly runtime?: string
  readonly position?: number
  readonly sessionCount?: number
}

export type NativeProjectDescriptor = {
  readonly id: string
  readonly name: string
  readonly rootPath?: string
  readonly pinned?: boolean
  readonly position?: number
  readonly sessionCount?: number
  readonly totalSessionCount?: number
}

export type NativeSessionMetadata = {
  readonly runtimeId?: string
  readonly runtimeLabel?: string
  readonly pinned: boolean
  readonly pinnedOrder?: number
  readonly archived: boolean
  readonly projectId?: string
  readonly projectName?: string
  readonly groupId?: string
  readonly groupName?: string
  readonly groupOrder?: number
  readonly preview?: string
  readonly channelTask?: CordisXChannelTaskProjection
}

export type PaginatedSessionPage = Omit<CordisXSessionPage, 'nativeGroups' | 'nativeProjects'> & {
  readonly totalCount?: number
  readonly ungroupedCount?: number
  readonly nativeGroups: readonly NativeGroupDescriptor[]
  readonly nativeProjects: readonly NativeProjectDescriptor[]
}

export type PaginatedSessionProjection = CordisXSessionProjection & {
  readonly hasOlderTurns: boolean
  readonly nextBeforeCursor?: string
  readonly totalTurnCount?: number
  readonly historySource?: 'live' | 'raw-transcript'
  readonly timelineIndex?: SessionTimelineIndex
  readonly contextSources?: readonly CordisXContextSourceItem[]
}

export type ExtendedTasksListInput = CordisXTasksListInput & {
  readonly nodeIds?: readonly string[]
  readonly includeArchived?: boolean
  readonly includePinned?: boolean
  readonly groupName?: string
  readonly projectName?: string
  readonly ungroupedOnly?: boolean
}

export type ExtendedTaskReadInput = {
  readonly session: CordisXPlatformSessionRef
  readonly limit?: number
  readonly beforeCursor?: string
}

type ExtendedTasksFacade = {
  list(input?: ExtendedTasksListInput): Promise<CordisXPlatformResult<CordisXSessionPage>>
  read(input: ExtendedTaskReadInput): Promise<CordisXPlatformResult<CordisXSessionProjection>>
}

function nonEmptyString(value: unknown, maxLen = 512): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Extract optional Host-projected native metadata from a session summary or projection. */
export function readNativeSessionMetadata(session: CordisXSessionSummary): NativeSessionMetadata {
  const record = session as unknown as Record<string, unknown>
  const rawRuntime = nonEmptyString(record.runtimeId, 128) ?? nonEmptyString(record.runtime, 128)
  const providerHint = session.ref?.providerId ?? session.model?.providerId
  const inferredRuntime = !rawRuntime
    ? (session.hostId === 'agy-local' || providerHint === 'agy-local'
      ? 'agy'
      : providerHint === 'claude-code-local'
      ? 'claude-code'
      : providerHint === 'acp-aiden'
      ? 'aiden'
      : undefined)
    : undefined
  const runtimeId = canonicalRuntimeId(rawRuntime ?? inferredRuntime)
  const runtimeLabel = defaultRuntimeLabel(runtimeId, nonEmptyString(record.runtimeLabel, 128))
  const pinned = record.pinned === true
  const pinnedOrder = finiteNumber(record.pinnedOrder)
  const archived = record.archived === true || session.state === 'archived'
  const projectId = nonEmptyString(record.projectId, 256)
  const projectName = nonEmptyString(record.projectName, 160)
  const groupId = nonEmptyString(record.groupId, 256)
  const groupName = nonEmptyString(record.groupName, 160)
  const groupOrder = finiteNumber(record.groupOrder)
  const preview = nonEmptyString(record.preview, 320)
  const channelTask = parseChannelTaskProjection(record.channelTask)

  return {
    ...(runtimeId ? { runtimeId } : {}),
    ...(runtimeLabel ? { runtimeLabel } : {}),
    pinned,
    ...(pinnedOrder !== undefined ? { pinnedOrder } : {}),
    archived,
    ...(projectId ? { projectId } : {}),
    ...(projectName ? { projectName } : {}),
    ...(groupId ? { groupId } : {}),
    ...(groupName ? { groupName } : {}),
    ...(groupOrder !== undefined ? { groupOrder } : {}),
    ...(preview ? { preview } : {}),
    ...(channelTask ? { channelTask } : {}),
  }
}

export function parseNativeGroups(raw: unknown): readonly NativeGroupDescriptor[] {
  if (!Array.isArray(raw)) return []
  const result: NativeGroupDescriptor[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const id = nonEmptyString(rec.id, 256)
    const name = nonEmptyString(rec.name, 160)
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    const runtime = canonicalRuntimeId(nonEmptyString(rec.runtime, 128))
    const position = finiteNumber(rec.position)
    const rawCount = finiteNumber(rec.sessionCount)
    const sessionCount = rawCount !== undefined && rawCount >= 0 ? Math.floor(rawCount) : undefined
    result.push({
      id,
      name,
      ...(runtime ? { runtime } : {}),
      ...(position !== undefined ? { position } : {}),
      ...(sessionCount !== undefined ? { sessionCount } : {}),
    })
  }
  return result
}

export function parseNativeProjects(raw: unknown): readonly NativeProjectDescriptor[] {
  if (!Array.isArray(raw)) return []
  const result: NativeProjectDescriptor[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const id = nonEmptyString(rec.id, 256)
    const name = nonEmptyString(rec.name, 160)
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    const rootPath = nonEmptyString(rec.rootPath, 1024)
    const position = finiteNumber(rec.position)
    const rawCount = finiteNumber(rec.sessionCount)
    const sessionCount = rawCount !== undefined && rawCount >= 0 ? Math.floor(rawCount) : undefined
    const rawTotalCount = finiteNumber(rec.totalSessionCount)
    const totalSessionCount = rawTotalCount !== undefined && rawTotalCount >= 0 ? Math.floor(rawTotalCount) : undefined
    result.push({
      id,
      name,
      ...(rootPath ? { rootPath } : {}),
      ...(rec.pinned === true ? { pinned: true } : {}),
      ...(position !== undefined ? { position } : {}),
      ...(sessionCount !== undefined ? { sessionCount } : {}),
      ...(totalSessionCount !== undefined ? { totalSessionCount } : {}),
    })
  }
  return result
}

export async function listTasksPaginated(
  platform: CordisXPlatform,
  input?: ExtendedTasksListInput,
): Promise<CordisXPlatformResult<PaginatedSessionPage>> {
  const tasks = platform.tasks as unknown as ExtendedTasksFacade
  const res = await tasks.list(input)
  if (!res.ok) return res
  const record = res.value as unknown as Record<string, unknown>
  const totalCount = finiteNumber(record.totalCount)
  const rawUngrouped = finiteNumber(record.ungroupedCount)
  const ungroupedCount = rawUngrouped !== undefined && rawUngrouped >= 0 ? Math.floor(rawUngrouped) : undefined
  return {
    ok: true,
    value: {
      ...res.value,
      ...(totalCount !== undefined ? { totalCount } : {}),
      ...(ungroupedCount !== undefined ? { ungroupedCount } : {}),
      nativeGroups: parseNativeGroups(record.nativeGroups),
      nativeProjects: parseNativeProjects(record.nativeProjects),
    },
  }
}

export async function readTaskPaginated(
  platform: CordisXPlatform,
  input: ExtendedTaskReadInput,
): Promise<CordisXPlatformResult<PaginatedSessionProjection>> {
  const tasks = platform.tasks as unknown as ExtendedTasksFacade
  const res = await tasks.read(input)
  if (!res.ok) return res
  const record = res.value as unknown as Record<string, unknown>
  const nextBeforeCursor = nonEmptyString(record.nextBeforeCursor, 512)
  const hasOlderTurns = record.hasOlderTurns === true || Boolean(nextBeforeCursor)
  const totalTurnCount = finiteNumber(record.totalTurnCount)
  const historySource = record.historySource === 'live' || record.historySource === 'raw-transcript'
    ? record.historySource
    : undefined
  const timelineIndex = parseSessionTimelineIndex(record.timelineIndex)
  const contextSources = readSessionContextSources(record)
  return {
    ok: true,
    value: {
      ...res.value,
      hasOlderTurns,
      ...(nextBeforeCursor ? { nextBeforeCursor } : {}),
      ...(totalTurnCount !== undefined ? { totalTurnCount } : {}),
      ...(historySource ? { historySource } : {}),
      ...(timelineIndex ? { timelineIndex } : {}),
      ...(contextSources.length > 0 ? { contextSources } : {}),
    },
  }
}
