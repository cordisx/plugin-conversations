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
  readonly parentUrl?: string
  readonly parentJsonCliCommand?: string
  readonly parentJsonApiPath?: string
  readonly parentControlPlaneDiscovery?: string
  readonly parentCwd?: string
  readonly parentModel?: SideModelRef
  readonly focusedExcerpt?: string
  readonly focusedRole?: 'user-message' | 'assistant-message'
  readonly recentTurnsSummary?: string
  readonly inheritedContextSummary: string
}

const MAX_EXCERPT_CHARS = 1200
const MAX_TURN_LINE_CHARS = 1000
const MAX_SUMMARY_CHARS = 8000
const RECENT_MESSAGES_LIMIT = 16
const INHERITED_PROMPT_PREFIX = '[侧边对话继承上下文'
const INHERITED_PROMPT_SEPARATOR = '\n\n---\n'
const CONTROL_PLANE_DISCOVERY_PATH =
  '${CORDISX_HOME:-~/.cordisx}/run/control-plane/<appId>/<profileId>/server.json（读取 baseUrl 与 tokenFile，请求头携带 Authorization: Bearer <token>）'
const REALTIME_JSON_INSTRUCTION =
  '如需查看完整历史、工具调用或主对话后续新消息，请通过上述 CLI 命令或 Control Plane JSON 接口实时读取完整对话 JSON。'

function isSafeParentUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('/')) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function resolveParentConversationUrl(ref?: Ref, explicitUrl?: string): string | undefined {
  if (explicitUrl && isSafeParentUrl(explicitUrl)) return explicitUrl.trim()
  if (typeof window === 'undefined' || !window.location?.href) return undefined
  try {
    const current = new URL(window.location.href)
    if (current.protocol !== 'http:' && current.protocol !== 'https:') return undefined
    if (!ref) return current.toString()
    const curProvider = current.searchParams.get('p.providerId')
    const curSession = current.searchParams.get('p.sessionId')
    if (curProvider === ref.providerId && curSession === ref.remoteSessionId) {
      return current.toString()
    }
    const next = new URL(current.origin + current.pathname)
    const source = current.searchParams.get('source')
    if (source) next.searchParams.set('source', source)
    next.searchParams.set('p.providerId', ref.providerId)
    next.searchParams.set('p.sessionId', ref.remoteSessionId)
    return next.toString()
  } catch {
    return undefined
  }
}

export function buildParentConversationJsonAccess(ref?: Ref): {
  readonly parentJsonCliCommand?: string
  readonly parentJsonApiPath?: string
  readonly parentControlPlaneDiscovery?: string
} {
  if (!ref?.providerId || !ref.remoteSessionId) return {}
  return {
    parentJsonCliCommand: `cordisx task get --session ${JSON.stringify(ref.remoteSessionId)} --provider ${
      JSON.stringify(ref.providerId)
    } --json`,
    parentJsonApiPath: `GET /control-plane/v1/tasks/${encodeURIComponent(ref.remoteSessionId)}?providerId=${
      encodeURIComponent(ref.providerId)
    }`,
    parentControlPlaneDiscovery: CONTROL_PLANE_DISCOVERY_PATH,
  }
}

function compactText(raw: string, maxLen: number): string {
  const normalized = raw.replace(/\s+/gu, ' ').trim()
  if (normalized.length <= maxLen) return normalized
  return `${normalized.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`
}

function readItemText(item: CordisXTaskContentItem): string {
  for (const field of ['text', 'content', 'body'] as const) {
    const value = Reflect.get(item, field)
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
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
  readonly parentUrl?: string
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

  const parentUrl = resolveParentConversationUrl(ref, input.parentUrl)
  const jsonAccess = buildParentConversationJsonAccess(ref)
  const parentCwd = readSessionCwd(projection, summary)
    ?? (typeof input.fallbackCwd === 'string' && input.fallbackCwd.trim() ? input.fallbackCwd.trim() : undefined)
  const parentModel = projection?.model ?? summary?.model ?? input.fallbackModel
  const focusedExcerpt = input.focusedMessage?.body?.trim()
    ? compactText(input.focusedMessage.body, MAX_EXCERPT_CHARS)
    : undefined
  const recentTurnsSummary = buildRecentTurnsSummary(projection)

  const summaryParts: string[] = [`主对话：${resolvedTitle} (${parentConversationId})`]
  if (ref) {
    summaryParts.push(`原始会话标识：providerId=${ref.providerId}, remoteSessionId=${ref.remoteSessionId}`)
  }
  if (parentUrl) summaryParts.push(`原对话链接：${parentUrl}`)
  if (jsonAccess.parentJsonCliCommand) {
    summaryParts.push(`完整对话 JSON 查询命令：${jsonAccess.parentJsonCliCommand}`)
  }
  if (jsonAccess.parentJsonApiPath) {
    summaryParts.push(`Control Plane HTTP JSON 接口：${jsonAccess.parentJsonApiPath}`)
  }
  if (jsonAccess.parentControlPlaneDiscovery) {
    summaryParts.push(`Control Plane 端点与凭证位置：${jsonAccess.parentControlPlaneDiscovery}`)
  }
  if (parentCwd) summaryParts.push(`工作区：${parentCwd}`)
  if (parentModel?.modelId) summaryParts.push(`模型：${parentModel.modelId}`)
  if (jsonAccess.parentJsonCliCommand) {
    summaryParts.push(`说明：${REALTIME_JSON_INSTRUCTION}`)
  }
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
    ...(parentUrl ? { parentUrl } : {}),
    ...(jsonAccess.parentJsonCliCommand ? { parentJsonCliCommand: jsonAccess.parentJsonCliCommand } : {}),
    ...(jsonAccess.parentJsonApiPath ? { parentJsonApiPath: jsonAccess.parentJsonApiPath } : {}),
    ...(jsonAccess.parentControlPlaneDiscovery
      ? { parentControlPlaneDiscovery: jsonAccess.parentControlPlaneDiscovery }
      : {}),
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
  readonly parentUrl?: string
  readonly parentJsonCliCommand?: string
  readonly parentJsonApiPath?: string
  readonly parentControlPlaneDiscovery?: string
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
    ...(readStr(params.parentUrl) ? { parentUrl: readStr(params.parentUrl) } : {}),
    ...(readStr(params.parentJsonCliCommand)
      ? { parentJsonCliCommand: readStr(params.parentJsonCliCommand) }
      : {}),
    ...(readStr(params.parentJsonApiPath) ? { parentJsonApiPath: readStr(params.parentJsonApiPath) } : {}),
    ...(readStr(params.parentControlPlaneDiscovery)
      ? { parentControlPlaneDiscovery: readStr(params.parentControlPlaneDiscovery) }
      : {}),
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
  readonly parentUrl?: string
  readonly parentJsonCliCommand?: string
  readonly parentJsonApiPath?: string
  readonly parentControlPlaneDiscovery?: string
  readonly inheritedContextSummary?: string
  readonly focusedExcerpt?: string
}): string {
  const question = input.userMessage.trim()
  const baseSummary = input.inheritedContextSummary?.trim() ?? ''
  if (
    !input.includeInheritedContext
    || (!baseSummary && !input.parentUrl?.trim() && !input.parentJsonCliCommand?.trim())
  ) {
    return question
  }
  const header = input.parentTitle
    ? `[侧边对话继承上下文 · 来源：${input.parentTitle}]`
    : '[侧边对话继承上下文]'
  const lines = [header]
  if (input.parentUrl?.trim() && !baseSummary.includes(input.parentUrl.trim())) {
    lines.push(`原对话链接：${input.parentUrl.trim()}`)
  }
  if (input.parentJsonCliCommand?.trim() && !baseSummary.includes(input.parentJsonCliCommand.trim())) {
    lines.push(`完整对话 JSON 查询命令：${input.parentJsonCliCommand.trim()}`)
  }
  if (input.parentJsonApiPath?.trim() && !baseSummary.includes(input.parentJsonApiPath.trim())) {
    lines.push(`Control Plane HTTP JSON 接口：${input.parentJsonApiPath.trim()}`)
  }
  if (input.parentControlPlaneDiscovery?.trim() && !baseSummary.includes('server.json')) {
    lines.push(`Control Plane 端点与凭证位置：${input.parentControlPlaneDiscovery.trim()}`)
  }
  if (baseSummary) lines.push(baseSummary)
  if (
    (input.parentJsonCliCommand?.trim() || input.parentJsonApiPath?.trim())
    && !baseSummary.includes(REALTIME_JSON_INSTRUCTION)
  ) {
    lines.push(`说明：${REALTIME_JSON_INSTRUCTION}`)
  }
  if (input.focusedExcerpt && !baseSummary.includes(input.focusedExcerpt)) {
    lines.push(`聚焦片段：${input.focusedExcerpt.trim()}`)
  }
  return `${lines.join('\n')}\n\n---\n${question}`
}

export type ParsedSideInheritedFirstTurn = {
  readonly contextHeader?: string
  readonly contextBody?: string
  readonly userMessage: string
}

/**
 * Split a side-conversation first-turn user message that carries a prepended
 * `[侧边对话继承上下文...]` block so the UI can fold the inherited context into a compact pill.
 */
export function splitSideInheritedFirstTurn(rawText: string): ParsedSideInheritedFirstTurn {
  const trimmed = rawText.trim()
  if (!trimmed.startsWith(INHERITED_PROMPT_PREFIX)) {
    return { userMessage: rawText }
  }
  const sepIndex = trimmed.indexOf(INHERITED_PROMPT_SEPARATOR)
  if (sepIndex < 0) {
    return { userMessage: rawText }
  }
  const contextSection = trimmed.slice(0, sepIndex).trim()
  const userMessage = trimmed.slice(sepIndex + INHERITED_PROMPT_SEPARATOR.length).trim()
  if (!userMessage) {
    return { userMessage: rawText }
  }
  const firstNewline = contextSection.indexOf('\n')
  const contextHeader = firstNewline >= 0 ? contextSection.slice(0, firstNewline).trim() : contextSection
  const contextBody = firstNewline >= 0 ? contextSection.slice(firstNewline + 1).trim() : ''
  return {
    contextHeader,
    contextBody: contextBody || undefined,
    userMessage,
  }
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

export const MAX_SIDE_POLL_ATTEMPTS = 90

export function sidePollDelayMs(attempt: number): number {
  if (attempt === 0) return 500
  if (attempt < 6) return 1000
  return 1500
}

export function extractSideItemText(item: CordisXTaskContentItem): string {
  return readItemText(item)
}

export function isSideTurnStillPending(
  latest: CordisXSessionProjection,
  baselineTurnCount: number,
): boolean {
  const lastTurn = latest.turns[latest.turns.length - 1]
  if (!lastTurn) return true
  if (lastTurn.state === 'in-progress') return true
  if (latest.turns.length < baselineTurnCount) return true
  if (latest.turns.length === baselineTurnCount) {
    const hasAssistant = lastTurn.items.some(item => item.kind === 'assistant-message' && readItemText(item))
    if (!hasAssistant && lastTurn.state !== 'failed' && lastTurn.state !== 'interrupted') {
      return true
    }
  }
  return false
}

export function parseSideThreadIdRef(
  threadId: string,
  sessions?: readonly CordisXSessionSummary[],
): Ref | undefined {
  const trimmed = threadId.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (
        Array.isArray(parsed)
        && parsed.length === 2
        && typeof parsed[0] === 'string'
        && typeof parsed[1] === 'string'
        && parsed[0].trim()
        && parsed[1].trim()
      ) {
        return { providerId: parsed[0].trim(), remoteSessionId: parsed[1].trim() }
      }
    } catch { /* Fall through to delimiter / session lookup. */ }
  }
  const sepIndex = trimmed.indexOf(':')
  if (sepIndex > 0 && sepIndex < trimmed.length - 1) {
    const providerId = trimmed.slice(0, sepIndex).trim()
    const remoteSessionId = trimmed.slice(sepIndex + 1).trim()
    if (providerId && remoteSessionId) return { providerId, remoteSessionId }
  }
  const matched = sessions?.find(s => s.ref.remoteSessionId === trimmed || key(s.ref) === trimmed)
  if (matched) return matched.ref
  return undefined
}

export function readSideParamSessionRef(
  params: Readonly<Record<string, unknown>>,
  sessions?: readonly CordisXSessionSummary[],
): Ref | undefined {
  const raw = params.sessionRef
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const providerId = typeof Reflect.get(raw, 'providerId') === 'string'
      ? (Reflect.get(raw, 'providerId') as string).trim()
      : ''
    const remoteSessionId = typeof Reflect.get(raw, 'remoteSessionId') === 'string'
      ? (Reflect.get(raw, 'remoteSessionId') as string).trim()
      : ''
    if (providerId && remoteSessionId) return { providerId, remoteSessionId }
  }
  if (typeof params.threadId === 'string' && params.threadId.trim()) {
    return parseSideThreadIdRef(params.threadId, sessions)
  }
  return undefined
}

export function buildCompactSideTitle(userPrompt: string, fallbackPrefix: string): string {
  const cleaned = userPrompt.replace(/\s+/gu, ' ').trim()
  if (!cleaned) return fallbackPrefix
  return cleaned.length > 28 ? `${cleaned.slice(0, 27).trimEnd()}…` : cleaned
}
