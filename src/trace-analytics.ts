import type { CordisXSessionProjection, CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import { parseCodexStructuredUserMessage } from './codex-structured-comments.js'
import {
  resolveActivityProjection,
  type ResolvedActivityDisplayKind,
  type ResolvedActivityDisplayState,
  type ResolvedActivityProjection,
} from './history-activity.js'
import { extractMessageCopyBody } from './message-interactions.js'
import { displayTitle } from './prefix.js'

const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/gu
const HEAVY_STEP_CHARS = 4000
const SLOW_STEP_MS = 10_000

export type TokenTelemetryBreakdown = {
  readonly source: 'measured' | 'estimated'
  readonly total: number
  readonly user: number
  readonly assistant: number
  readonly tool: number
  readonly reasoning: number
  readonly input?: number
  readonly output?: number
  readonly cache?: number
}

export type ToolDistributionEntry = {
  readonly name: string
  readonly count: number
  readonly sharePct: number
  readonly successCount: number
  readonly errorCount: number
  readonly inProgressCount: number
  readonly totalChars: number
  readonly estTokens: number
}

export type TurnTraceMetric = {
  readonly turnId: string
  readonly turnNumber: number
  readonly state: CordisXTurnProjection['state']
  readonly promptPreview: string
  readonly messageCount: number
  readonly toolCount: number
  readonly toolErrorCount: number
  readonly reasoningCount: number
  readonly compactionCount: number
  readonly retryCount: number
  readonly userTokens: number
  readonly assistantTokens: number
  readonly toolTokens: number
  readonly reasoningTokens: number
  readonly turnTokens: number
  readonly cumulativeTokens: number
  readonly weightPct: number
  readonly cumulativePct: number
  readonly durationMs?: number
  readonly hasIssue: boolean
}

export type TraceStepEntry = {
  readonly stepId: string
  readonly turnId: string
  readonly turnNumber: number
  readonly itemIndex: number
  readonly kind: ResolvedActivityDisplayKind
  readonly name: string
  readonly state?: ResolvedActivityDisplayState
  readonly exitCode?: number
  readonly preview: string
  readonly charCount: number
  readonly estTokens: number
  readonly durationMs?: number
  readonly isError: boolean
  readonly isRetry: boolean
  readonly isHeavy: boolean
}

export type TraceIssueEntry = {
  readonly id: string
  readonly kind: 'tool-error' | 'error-item' | 'turn-failed' | 'turn-interrupted' | 'retry' | 'heavy-step'
  readonly turnId: string
  readonly turnNumber: number
  readonly stepId?: string
  readonly title: string
  readonly detail: string
  readonly exitCode?: number
}

export type SessionTraceAnalytics = {
  readonly sessionId: string
  readonly providerId: string
  readonly title: string
  readonly modelId: string
  readonly turnCount: number
  readonly totalTurnCount?: number
  readonly userMessageCount: number
  readonly assistantMessageCount: number
  readonly toolCallCount: number
  readonly toolSuccessCount: number
  readonly toolErrorCount: number
  readonly toolInProgressCount: number
  readonly toolSuccessRate?: number
  readonly reasoningCount: number
  readonly compactionCount: number
  readonly issueCount: number
  readonly retryCount: number
  readonly durationMs?: number
  readonly avgTurnDurationMs?: number
  readonly tokens: TokenTelemetryBreakdown
  readonly tools: readonly ToolDistributionEntry[]
  readonly turns: readonly TurnTraceMetric[]
  readonly steps: readonly TraceStepEntry[]
  readonly issues: readonly TraceIssueEntry[]
}

export type ActivityCopyParts = {
  readonly inputText: string
  readonly outputText?: string
  readonly fullText: string
}

/**
 * Estimate token count with CJK-aware heuristics (~1.5 CJK chars/token, ~4 Latin/code chars/token).
 * Always clearly labeled `~估算` in UI when exact Host token usage telemetry is absent.
 */
export function estimateTextTokens(text: string | undefined): number {
  if (!text) return 0
  const trimmed = text.trim()
  if (!trimmed) return 0
  const cjkMatches = trimmed.match(CJK_RE)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const otherCount = Math.max(0, trimmed.length - cjkCount)
  return Math.max(1, Math.ceil(cjkCount / 1.5) + Math.ceil(otherCount / 4))
}

/** Return the `item.id` of the final user/assistant message in a turn (for turn-end-only inline actions). */
export function resolveLastTurnMessageItemId(items: readonly CordisXTaskContentItem[]): string | undefined {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]
    if (item && (item.kind === 'user-message' || item.kind === 'assistant-message')) {
      return item.id
    }
  }
  return undefined
}

/** Extract clean single-line preview for prompts and steps. */
export function cleanSingleLinePreview(text: string | undefined, max = 72): string {
  if (!text) return ''
  const first = text.split(/\r?\n/u).find(line => line.trim().length > 0)?.trim()
  if (!first) return ''
  const cleaned = first
    .replace(/^#{1,6}\s+/u, '')
    .replace(/\*\*(.+?)\*\*/gu, '$1')
    .replace(/__(.+?)__/gu, '$1')
    .replace(/`([^`]+)`/gu, '$1')
    .trim()
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned
}

/**
 * Split projected tool/reasoning activity text into tool/args input vs output parts when structured
 * markers exist, while always providing clean fullText for context menu copy actions.
 */
export function extractActivityCopyParts(
  item: CordisXTaskContentItem,
  projection: ResolvedActivityProjection,
): ActivityCopyParts {
  const raw = (item.text ?? '').replace(/\r\n/gu, '\n').trim()
  const header = projection.name
    ? `${projection.name}${projection.exitCode !== undefined ? ` (exit ${projection.exitCode})` : ''}`
    : projection.kind
  if (!raw) {
    return { inputText: header, fullText: header }
  }
  if (projection.kind !== 'tool') {
    return { inputText: raw, fullText: raw }
  }

  const outputMarker = /\n(?:output|stdout|result|response)\s*:\s*\n?/iu.exec(raw)
  if (outputMarker && outputMarker.index > 0) {
    const before = raw.slice(0, outputMarker.index).trim()
    const after = raw.slice(outputMarker.index + outputMarker[0].length).trim()
    return {
      inputText: before ? `${header}\n${before}` : header,
      ...(after ? { outputText: after } : {}),
      fullText: `${header}\n${raw}`,
    }
  }

  const lines = raw.split('\n')
  if (lines.length >= 2) {
    const firstLine = lines[0]?.trim() ?? ''
    const rest = lines.slice(1).join('\n').trim()
    if (firstLine && rest) {
      return {
        inputText: `${header}\n${firstLine}`,
        outputText: rest,
        fullText: `${header}\n${raw}`,
      }
    }
  }

  return {
    inputText: `${header}\n${raw}`,
    outputText: raw,
    fullText: `${header}\n${raw}`,
  }
}

function readFiniteNumber(obj: unknown, keys: readonly string[]): number | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  for (const k of keys) {
    const v = Reflect.get(obj, k)
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v
  }
  return undefined
}

function readTimestampMs(obj: unknown, keys: readonly string[]): number | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  for (const k of keys) {
    const v = Reflect.get(obj, k)
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
    if (typeof v === 'string' && v.trim()) {
      const parsed = Date.parse(v)
      if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
  }
  return undefined
}

function readDurationMs(obj: unknown): number | undefined {
  const explicit = readFiniteNumber(obj, ['durationMs', 'elapsedMs', 'latencyMs'])
  if (explicit !== undefined) return explicit
  const start = readTimestampMs(obj, ['startedAt', 'createdAt', 'timestamp'])
  const end = readTimestampMs(obj, ['completedAt', 'finishedAt', 'updatedAt'])
  if (start !== undefined && end !== undefined && end >= start) {
    return end - start
  }
  return undefined
}

function readUsageBlock(obj: unknown): {
  readonly input?: number
  readonly output?: number
  readonly cache?: number
  readonly total?: number
} | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  const usage = Reflect.get(obj, 'usage') ?? Reflect.get(obj, 'tokenUsage') ?? Reflect.get(obj, 'tokens')
  if (!usage || typeof usage !== 'object') return undefined
  const input = readFiniteNumber(usage, ['inputTokens', 'promptTokens', 'input_tokens', 'prompt_tokens'])
  const output = readFiniteNumber(usage, ['outputTokens', 'completionTokens', 'output_tokens', 'completion_tokens'])
  const cache = readFiniteNumber(usage, [
    'cacheReadTokens',
    'cachedInputTokens',
    'cache_read_input_tokens',
    'cachedTokens',
  ])
  const total = readFiniteNumber(usage, ['totalTokens', 'total_tokens'])
  if (input === undefined && output === undefined && total === undefined) return undefined
  return { input, output, cache, total }
}

/** Format compact numbers for KPI cards (`1.2k`, `45.8k`, `1.2M`). */
export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1000) return String(Math.round(value))
  if (value < 100_000) return `${(value / 1000).toFixed(1).replace(/\.0$/u, '')}k`
  if (value < 1_000_000) return `${Math.round(value / 1000)}k`
  return `${(value / 1_000_000).toFixed(2).replace(/\.?0+$/u, '')}M`
}

/** Format durations concisely (`420ms`, `3.2s`, `2m 15s`, `1h 04m`). */
export function formatDurationMs(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined
  if (ms < 1000) return `${Math.round(ms)}ms`
  const totalSec = Math.round(ms / 1000)
  if (totalSec < 60) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`
}

/**
 * Compute comprehensive AgentsView & Omnilogue-inspired trace analytics purely from a
 * projected `CordisXSessionProjection` (using real Host telemetry when present and transparent
 * `~估算` token counts otherwise).
 */
export function analyzeSessionTrace(
  chat: CordisXSessionProjection,
  customTitle?: string,
): SessionTraceAnalytics {
  const title = customTitle?.trim() || displayTitle(chat.title, chat.ref.remoteSessionId)
  const totalTurnCount = readFiniteNumber(chat, ['totalTurnCount'])

  let userMessageCount = 0
  let assistantMessageCount = 0
  let toolCallCount = 0
  let toolSuccessCount = 0
  let toolErrorCount = 0
  let toolInProgressCount = 0
  let reasoningCount = 0
  let compactionCount = 0
  let totalRetryCount = 0

  let estUserTokens = 0
  let estAssistantTokens = 0
  let estToolTokens = 0
  let estReasoningTokens = 0

  let measuredInput = 0
  let measuredOutput = 0
  let measuredCache = 0
  let measuredTotal = 0
  let hasMeasuredUsage = false

  const sessionUsage = readUsageBlock(chat)
  if (sessionUsage) {
    hasMeasuredUsage = true
    measuredInput = sessionUsage.input ?? 0
    measuredOutput = sessionUsage.output ?? 0
    measuredCache = sessionUsage.cache ?? 0
    measuredTotal = sessionUsage.total ?? (measuredInput + measuredOutput)
  }

  const toolMap = new Map<
    string,
    {
      count: number
      successCount: number
      errorCount: number
      inProgressCount: number
      totalChars: number
      estTokens: number
    }
  >()

  const steps: TraceStepEntry[] = []
  const issues: TraceIssueEntry[] = []
  const rawTurns: Array<{
    turnId: string
    turnNumber: number
    state: CordisXTurnProjection['state']
    promptPreview: string
    messageCount: number
    toolCount: number
    toolErrorCount: number
    reasoningCount: number
    compactionCount: number
    retryCount: number
    userTokens: number
    assistantTokens: number
    toolTokens: number
    reasoningTokens: number
    turnTokens: number
    cumulativeTokens: number
    durationMs?: number
    hasIssue: boolean
  }> = []

  let cumulativeTokens = 0
  let summedTurnDurationMs = 0
  let turnsWithDuration = 0

  for (let tIndex = 0; tIndex < chat.turns.length; tIndex += 1) {
    const turn = chat.turns[tIndex]!
    const turnNumber = tIndex + 1
    const lastActivityIndex = turn.items.findLastIndex(
      i => i.kind !== 'user-message' && i.kind !== 'assistant-message',
    )

    if (!sessionUsage) {
      const turnUsage = readUsageBlock(turn)
      if (turnUsage) {
        hasMeasuredUsage = true
        measuredInput += turnUsage.input ?? 0
        measuredOutput += turnUsage.output ?? 0
        measuredCache += turnUsage.cache ?? 0
        measuredTotal += turnUsage.total ?? ((turnUsage.input ?? 0) + (turnUsage.output ?? 0))
      }
    }

    let promptPreview = ''
    let messageCount = 0
    let turnToolCount = 0
    let turnToolErrorCount = 0
    let turnReasoningCount = 0
    let turnCompactionCount = 0
    let turnRetryCount = 0
    let turnErrorItemCount = 0
    let turnUserTokens = 0
    let turnAssistantTokens = 0
    let turnToolTokens = 0
    let turnReasoningTokens = 0
    let lastFailedToolName: string | undefined

    for (let itemIndex = 0; itemIndex < turn.items.length; itemIndex += 1) {
      const item = turn.items[itemIndex]!
      if (item.kind === 'user-message') {
        userMessageCount += 1
        messageCount += 1
        const { body } = extractMessageCopyBody(item.text)
        if (!promptPreview) {
          const structured = parseCodexStructuredUserMessage(body)
          const cleanPrompt = structured
            ? (structured.requestText || structured.comments[0]?.text || body)
            : body
          promptPreview = cleanSingleLinePreview(cleanPrompt, 68)
        }
        const tok = estimateTextTokens(body)
        turnUserTokens += tok
        estUserTokens += tok
        continue
      }
      if (item.kind === 'assistant-message') {
        assistantMessageCount += 1
        messageCount += 1
        const { body } = extractMessageCopyBody(item.text)
        const tok = estimateTextTokens(body)
        turnAssistantTokens += tok
        estAssistantTokens += tok
        continue
      }

      const projection = resolveActivityProjection(
        item,
        turn.state,
        turn.state === 'in-progress' && itemIndex === lastActivityIndex,
      )
      const text = item.text ?? ''
      const charCount = text.length
      const stepTokens = estimateTextTokens(text)
      const stepDurationMs = readDurationMs(item)
      const stepName = projection.name ?? projection.kind
      const preview = cleanSingleLinePreview(text, 76)
      const isError = projection.kind === 'error'
        || projection.state === 'failed'
        || projection.state === 'declined'
        || (projection.exitCode !== undefined && projection.exitCode !== 0)
      const isHeavy = charCount >= HEAVY_STEP_CHARS || (stepDurationMs !== undefined && stepDurationMs >= SLOW_STEP_MS)
      let isRetry = false

      if (projection.kind === 'tool') {
        toolCallCount += 1
        turnToolCount += 1
        turnToolTokens += stepTokens
        estToolTokens += stepTokens

        if (lastFailedToolName && lastFailedToolName === stepName) {
          isRetry = true
          turnRetryCount += 1
          totalRetryCount += 1
          issues.push({
            id: `retry:${turn.id}:${item.id}`,
            kind: 'retry',
            turnId: turn.id,
            turnNumber,
            stepId: item.id,
            title: stepName,
            detail: preview || stepName,
            ...(projection.exitCode !== undefined ? { exitCode: projection.exitCode } : {}),
          })
        }

        const bucket = toolMap.get(stepName) ?? {
          count: 0,
          successCount: 0,
          errorCount: 0,
          inProgressCount: 0,
          totalChars: 0,
          estTokens: 0,
        }
        bucket.count += 1
        bucket.totalChars += charCount
        bucket.estTokens += stepTokens
        if (isError) {
          toolErrorCount += 1
          turnToolErrorCount += 1
          bucket.errorCount += 1
          lastFailedToolName = stepName
          issues.push({
            id: `tool-err:${turn.id}:${item.id}`,
            kind: 'tool-error',
            turnId: turn.id,
            turnNumber,
            stepId: item.id,
            title: stepName,
            detail: preview || (projection.exitCode !== undefined ? `exit ${projection.exitCode}` : 'failed'),
            ...(projection.exitCode !== undefined ? { exitCode: projection.exitCode } : {}),
          })
        } else if (projection.state === 'in-progress') {
          toolInProgressCount += 1
          bucket.inProgressCount += 1
          lastFailedToolName = undefined
        } else {
          toolSuccessCount += 1
          bucket.successCount += 1
          lastFailedToolName = undefined
        }
        toolMap.set(stepName, bucket)
      } else if (projection.kind === 'reasoning') {
        reasoningCount += 1
        turnReasoningCount += 1
        turnReasoningTokens += stepTokens
        estReasoningTokens += stepTokens
      } else if (projection.kind === 'compaction') {
        compactionCount += 1
        turnCompactionCount += 1
      } else if (projection.kind === 'error') {
        turnErrorItemCount += 1
        issues.push({
          id: `err:${turn.id}:${item.id}`,
          kind: 'error-item',
          turnId: turn.id,
          turnNumber,
          stepId: item.id,
          title: 'error',
          detail: preview || 'error',
        })
      }

      if (isHeavy && !isError) {
        issues.push({
          id: `heavy:${turn.id}:${item.id}`,
          kind: 'heavy-step',
          turnId: turn.id,
          turnNumber,
          stepId: item.id,
          title: stepName,
          detail: `${formatCompactNumber(charCount)} chars (~${formatCompactNumber(stepTokens)} tok)`,
        })
      }

      steps.push({
        stepId: item.id,
        turnId: turn.id,
        turnNumber,
        itemIndex,
        kind: projection.kind,
        name: stepName,
        ...(projection.state ? { state: projection.state } : {}),
        ...(projection.exitCode !== undefined ? { exitCode: projection.exitCode } : {}),
        preview,
        charCount,
        estTokens: stepTokens,
        ...(stepDurationMs !== undefined ? { durationMs: stepDurationMs } : {}),
        isError,
        isRetry,
        isHeavy,
      })
    }

    if (turn.state === 'failed') {
      issues.push({
        id: `turn-failed:${turn.id}`,
        kind: 'turn-failed',
        turnId: turn.id,
        turnNumber,
        title: `#${turnNumber}`,
        detail: promptPreview || turn.id,
      })
    } else if (turn.state === 'interrupted') {
      issues.push({
        id: `turn-interrupted:${turn.id}`,
        kind: 'turn-interrupted',
        turnId: turn.id,
        turnNumber,
        title: `#${turnNumber}`,
        detail: promptPreview || turn.id,
      })
    }

    const turnDurationMs = readDurationMs(turn)
    if (turnDurationMs !== undefined) {
      summedTurnDurationMs += turnDurationMs
      turnsWithDuration += 1
    }

    const turnTokens = turnUserTokens + turnAssistantTokens + turnToolTokens + turnReasoningTokens
    cumulativeTokens += turnTokens
    const hasIssue = turn.state === 'failed'
      || turn.state === 'interrupted'
      || turnToolErrorCount > 0
      || turnErrorItemCount > 0

    rawTurns.push({
      turnId: turn.id,
      turnNumber,
      state: turn.state,
      promptPreview,
      messageCount,
      toolCount: turnToolCount,
      toolErrorCount: turnToolErrorCount,
      reasoningCount: turnReasoningCount,
      compactionCount: turnCompactionCount,
      retryCount: turnRetryCount,
      userTokens: turnUserTokens,
      assistantTokens: turnAssistantTokens,
      toolTokens: turnToolTokens,
      reasoningTokens: turnReasoningTokens,
      turnTokens,
      cumulativeTokens,
      ...(turnDurationMs !== undefined ? { durationMs: turnDurationMs } : {}),
      hasIssue,
    })
  }

  const maxTurnTokens = rawTurns.reduce((max, item) => Math.max(max, item.turnTokens), 0)
  const finalCumulative = Math.max(1, cumulativeTokens)
  const turns: TurnTraceMetric[] = rawTurns.map(item => ({
    ...item,
    weightPct: maxTurnTokens > 0 ? Math.max(6, Math.round((item.turnTokens / maxTurnTokens) * 100)) : 0,
    cumulativePct: Math.max(4, Math.round((item.cumulativeTokens / finalCumulative) * 100)),
  }))

  const tools: ToolDistributionEntry[] = Array.from(toolMap.entries())
    .map(([name, stat]) => ({
      name,
      count: stat.count,
      sharePct: toolCallCount > 0 ? Math.round((stat.count / toolCallCount) * 100) : 0,
      successCount: stat.successCount,
      errorCount: stat.errorCount,
      inProgressCount: stat.inProgressCount,
      totalChars: stat.totalChars,
      estTokens: stat.estTokens,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  const sessionDurationMs = turnsWithDuration > 0 ? summedTurnDurationMs : readDurationMs(chat)
  const avgTurnDurationMs = sessionDurationMs !== undefined && chat.turns.length > 0
    ? Math.round(sessionDurationMs / chat.turns.length)
    : undefined

  const completedTools = toolSuccessCount + toolErrorCount
  const toolSuccessRate = completedTools > 0 ? Math.round((toolSuccessCount / completedTools) * 100) : undefined

  const estTotal = estUserTokens + estAssistantTokens + estToolTokens + estReasoningTokens
  const tokens: TokenTelemetryBreakdown = hasMeasuredUsage
    ? {
      source: 'measured',
      total: measuredTotal || (measuredInput + measuredOutput),
      user: estUserTokens,
      assistant: estAssistantTokens,
      tool: estToolTokens,
      reasoning: estReasoningTokens,
      input: measuredInput,
      output: measuredOutput,
      ...(measuredCache > 0 ? { cache: measuredCache } : {}),
    }
    : {
      source: 'estimated',
      total: estTotal,
      user: estUserTokens,
      assistant: estAssistantTokens,
      tool: estToolTokens,
      reasoning: estReasoningTokens,
    }

  return {
    sessionId: chat.ref.remoteSessionId,
    providerId: chat.ref.providerId,
    title,
    modelId: chat.model.modelId,
    turnCount: chat.turns.length,
    ...(totalTurnCount !== undefined ? { totalTurnCount } : {}),
    userMessageCount,
    assistantMessageCount,
    toolCallCount,
    toolSuccessCount,
    toolErrorCount,
    toolInProgressCount,
    ...(toolSuccessRate !== undefined ? { toolSuccessRate } : {}),
    reasoningCount,
    compactionCount,
    issueCount: issues.length,
    retryCount: totalRetryCount,
    ...(sessionDurationMs !== undefined ? { durationMs: sessionDurationMs } : {}),
    ...(avgTurnDurationMs !== undefined ? { avgTurnDurationMs } : {}),
    tokens,
    tools,
    turns,
    steps,
    issues,
  }
}

/** Build a clean Markdown summary for clipboard copy. */
export function formatTraceSummaryMarkdown(analytics: SessionTraceAnalytics): string {
  const lines: string[] = [
    `# Trace Analytics — ${analytics.title}`,
    `- Session: \`${analytics.providerId}/${analytics.sessionId}\` · Model: \`${analytics.modelId}\``,
    `- Turns: ${analytics.turnCount} (User: ${analytics.userMessageCount}, Assistant: ${analytics.assistantMessageCount})`,
    `- Tool calls: ${analytics.toolCallCount}`
    + (analytics.toolSuccessRate !== undefined ? ` (${analytics.toolSuccessRate}% success` : '')
    + (analytics.toolErrorCount > 0 ? `, ${analytics.toolErrorCount} errors` : '')
    + (analytics.toolSuccessRate !== undefined ? ')' : ''),
    `- Reasoning steps: ${analytics.reasoningCount}`
    + (analytics.durationMs !== undefined ? ` · Duration: ${formatDurationMs(analytics.durationMs)}` : ''),
    `- Context volume (${analytics.tokens.source === 'measured' ? 'measured' : '~estimated'}): `
    + `${formatCompactNumber(analytics.tokens.total)} tokens `
    + `(User ${formatCompactNumber(analytics.tokens.user)} · Assistant ${
      formatCompactNumber(analytics.tokens.assistant)
    } · Tools ${formatCompactNumber(analytics.tokens.tool)})`,
  ]
  if (analytics.tools.length > 0) {
    lines.push('', '## Tool Distribution')
    for (const tool of analytics.tools.slice(0, 10)) {
      lines.push(
        `- \`${tool.name}\`: ${tool.count} (${tool.sharePct}%)`
          + (tool.errorCount > 0 ? ` — ${tool.errorCount} failed` : ''),
      )
    }
  }
  if (analytics.issues.length > 0) {
    lines.push('', `## Diagnostics (${analytics.issues.length})`)
    for (const issue of analytics.issues.slice(0, 10)) {
      lines.push(`- Turn #${issue.turnNumber} [${issue.kind}] ${issue.title}: ${issue.detail}`)
    }
  }
  return lines.join('\n')
}

/** Serialize trace analytics into a formatted JSON export payload. */
export function serializeTraceJson(analytics: SessionTraceAnalytics): string {
  return JSON.stringify(
    {
      schema: 'cordisx.conversations.trace-analytics/v1',
      ...analytics,
    },
    null,
    2,
  )
}
