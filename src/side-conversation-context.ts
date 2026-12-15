import type {
  CordisXModelDescriptor,
  CordisXSessionProjection,
  CordisXSessionSummary,
  CordisXTaskContentItem,
} from 'cordisx/contracts'

type SideModelRef = CordisXModelDescriptor['ref']
import type { OrganizationState } from './organization.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import { readCachedSessionProjection } from './session-cache.js'
import { key, type Ref, same } from './session.js'

export type SideConversationMode = 'new-inherited' | 'new' | 'browse' | 'chat'

export type SideConversationFocusedMessage = {
  readonly role: 'user-message' | 'assistant-message'
  readonly body: string
  readonly turnId?: string
  readonly messageId?: string
}

export type SideConversationInheritedContext = {
  readonly parentConversationId: string
  readonly parentSessionRef?: Ref
  readonly parentTitle: string
  readonly parentCwd?: string
  readonly parentModel?: SideModelRef
  readonly focusedExcerpt?: string
  readonly focusedRole?: 'user-message' | 'assistant-message'
  readonly recentTurnsSummary?: string
  readonly inheritedContextSummary: string
}

const MAX_EXCERPT_CHARS = 480
const MAX_TURN_LINE_CHARS = 220
const MAX_SUMMARY_CHARS = 1800
const RECENT_MESSAGES_LIMIT = 4

function compactText(raw: string, maxLen: number): string {
  const normalized = raw.replace(/\s+/gu, ' ').trim()
  if (normalized.length <= maxLen) return normalized
  return `${normalized.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`
}

function readItemText(item: CordisXTaskContentItem): string {
  const text = Reflect.get(item, 'text')
  if (typeof text === 'string' && text.trim()) return text.trim()
  const content = Reflect.get(item, 'content')
  if (typeof content === 'string' && content.trim()) return content.trim()
  return ''
}

function readSessionCwd(
  projection?: CordisXSessionProjection,
  summary?: CordisXSessionSummary,
): string | undefined {
  for (const source of [projection, summary]) {
    if (!source || typeof source !== 'object') continue
    const direct = Reflect.get(source, 'cwd')
    if (typeof direct === 'string' && direct.trim()) return direct.trim()
    const workspace = Reflect.get(source, 'workspace')
    if (workspace && typeof workspace === 'object') {
      const wsPath = Reflect.get(workspace, 'path') ?? Reflect.get(workspace, 'cwd')
      if (typeof wsPath === 'string' && wsPath.trim()) return wsPath.trim()
    }
  }
  return undefined
}

function buildRecentTurnsSummary(projection?: CordisXSessionProjection): string | undefined {
  if (!projection || !Array.isArray(projection.turns) || projection.turns.length === 0) return undefined
  const entries: string[] = []
  for (const turn of projection.turns) {
    for (const item of turn.items) {
      if (item.kind !== 'user-message' && item.kind !== 'assistant-message') continue
      const text = readItemText(item)
      if (!text) continue
      const prefix = item.kind === 'user-message' ? '用户' : '助手'
      entries.push(`${prefix}: ${compactText(text, MAX_TURN_LINE_CHARS)}`)
    }
  }
  if (entries.length === 0) return undefined
  const recent = entries.slice(-RECENT_MESSAGES_LIMIT)
  return recent.join('\n')
}

/**
 * Build a concise, persisted-safe context inheritance packet from the currently active left
 * conversation so a new Side Conversation inherits workspace, model, title, and recent context.
 */
export function buildSideConversationInheritedContext(input: {
  readonly hostId?: string
  readonly activeConversationId: string | null
  readonly activeSessionRef?: Ref
  readonly activeSessionProjection?: CordisXSessionProjection
  readonly sessions?: readonly CordisXSessionSummary[]
  readonly org?: OrganizationState
  readonly fallbackCwd?: string
  readonly fallbackModel?: SideModelRef
  readonly focusedMessage?: SideConversationFocusedMessage
}): SideConversationInheritedContext | undefined {
  const ref = input.activeSessionRef ?? input.activeSessionProjection?.ref
  const summary = ref ? input.sessions?.find(s => same(s.ref, ref)) : undefined
  const projection = input.activeSessionProjection
    ?? (ref && input.hostId ? readCachedSessionProjection(input.hostId, ref) : undefined)

  const parentConversationId = ref
    ? key(ref)
    : typeof input.activeConversationId === 'string' && input.activeConversationId.trim()
    ? input.activeConversationId.trim()
    : ''
  if (!parentConversationId) return undefined

  const customTitle = ref ? input.org?.sessions[key(ref)]?.customTitle?.trim() : undefined
  const resolvedTitle = customTitle
    || (summary ? resolveSessionDisplayTitle(summary).trim() : '')
    || (projection ? resolveSessionDisplayTitle(projection).trim() : '')
    || ref?.remoteSessionId
    || parentConversationId

  const parentCwd = readSessionCwd(projection, summary)
    ?? (typeof input.fallbackCwd === 'string' && input.fallbackCwd.trim() ? input.fallbackCwd.trim() : undefined)
  const parentModel = projection?.model ?? summary?.model ?? input.fallbackModel
  const focusedExcerpt = input.focusedMessage?.body?.trim()
    ? compactText(input.focusedMessage.body, MAX_EXCERPT_CHARS)
    : undefined
  const recentTurnsSummary = buildRecentTurnsSummary(projection)

  const summaryParts: string[] = [`主对话：${resolvedTitle} (${parentConversationId})`]
  if (parentCwd) summaryParts.push(`工作区：${parentCwd}`)
  if (parentModel?.modelId) summaryParts.push(`模型：${parentModel.modelId}`)
  if (focusedExcerpt) {
    const roleTag = input.focusedMessage?.role === 'user-message' ? '用户消息' : '助手回复'
    summaryParts.push(`聚焦${roleTag}：\n${focusedExcerpt}`)
  }
  if (recentTurnsSummary) {
    summaryParts.push(`近期上下文摘要：\n${recentTurnsSummary}`)
  }
  const inheritedContextSummary = summaryParts.join('\n').slice(0, MAX_SUMMARY_CHARS)

  return {
    parentConversationId,
    ...(ref ? { parentSessionRef: ref } : {}),
    parentTitle: resolvedTitle,
    ...(parentCwd ? { parentCwd } : {}),
    ...(parentModel ? { parentModel } : {}),
    ...(focusedExcerpt ? { focusedExcerpt, focusedRole: input.focusedMessage?.role } : {}),
    ...(recentTurnsSummary ? { recentTurnsSummary } : {}),
    inheritedContextSummary,
  }
}

export function readSideConversationParams(params: Readonly<Record<string, unknown>>): {
  readonly mode?: SideConversationMode
  readonly parentConversationId?: string
  readonly parentTitle?: string
  readonly parentCwd?: string
  readonly parentModel?: SideModelRef
  readonly inheritedContextSummary?: string
  readonly focusedExcerpt?: string
  readonly contextApplied: boolean
} {
  const rawMode = params.mode
  const mode: SideConversationMode | undefined = rawMode === 'new-inherited'
      || rawMode === 'new'
      || rawMode === 'browse'
      || rawMode === 'chat'
    ? rawMode
    : undefined
  const readStr = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined
  const rawModel = params.parentModel
  let parentModel: SideModelRef | undefined
  if (rawModel && typeof rawModel === 'object' && !Array.isArray(rawModel)) {
    const providerId = readStr(Reflect.get(rawModel, 'providerId'))
    const modelId = readStr(Reflect.get(rawModel, 'modelId'))
    if (providerId && modelId) parentModel = { providerId, modelId }
  }
  return {
    ...(mode ? { mode } : {}),
    ...(readStr(params.parentConversationId) ? { parentConversationId: readStr(params.parentConversationId) } : {}),
    ...(readStr(params.parentTitle) ? { parentTitle: readStr(params.parentTitle) } : {}),
    ...(readStr(params.parentCwd) ? { parentCwd: readStr(params.parentCwd) } : {}),
    ...(parentModel ? { parentModel } : {}),
    ...(readStr(params.inheritedContextSummary)
      ? { inheritedContextSummary: readStr(params.inheritedContextSummary) }
      : {}),
    ...(readStr(params.focusedExcerpt) ? { focusedExcerpt: readStr(params.focusedExcerpt) } : {}),
    contextApplied: Boolean(params.contextApplied),
  }
}

/** Build the first-turn message sent to the model when starting a context-inherited side conversation. */
export function formatSideConversationFirstTurnPrompt(input: {
  readonly userMessage: string
  readonly includeInheritedContext: boolean
  readonly parentTitle?: string
  readonly parentConversationId?: string
  readonly inheritedContextSummary?: string
  readonly focusedExcerpt?: string
}): string {
  const question = input.userMessage.trim()
  if (!input.includeInheritedContext || !input.inheritedContextSummary?.trim()) {
    return question
  }
  const header = input.parentTitle
    ? `[侧边对话继承上下文 · 来源：${input.parentTitle}]`
    : '[侧边对话继承上下文]'
  const lines = [header, input.inheritedContextSummary.trim()]
  if (input.focusedExcerpt && !input.inheritedContextSummary.includes(input.focusedExcerpt)) {
    lines.push(`聚焦片段：${input.focusedExcerpt.trim()}`)
  }
  return `${lines.join('\n')}\n\n---\n${question}`
}

/** Resolve the best model ref for creating a new side conversation (preferring parent conversation's model). */
export function resolveSideConversationTargetModel(input: {
  readonly parentModel?: SideModelRef
  readonly models?: readonly CordisXModelDescriptor[]
  readonly activeSessionSummary?: CordisXSessionSummary
  readonly sessions?: readonly CordisXSessionSummary[]
}): SideModelRef | undefined {
  const preferred = input.parentModel ?? input.activeSessionSummary?.model
  if (preferred && input.models && input.models.length > 0) {
    const exact = input.models.find(
      m => m.ref.providerId === preferred.providerId && m.ref.modelId === preferred.modelId,
    )
    if (exact) return exact.ref
    const sameProvider = input.models.find(m => m.ref.providerId === preferred.providerId)
    if (sameProvider) return sameProvider.ref
  }
  if (preferred) return preferred
  if (input.models && input.models.length > 0) return input.models[0]!.ref
  if (input.sessions && input.sessions.length > 0) return input.sessions[0]!.model
  return undefined
}
