import type { CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import { resolveActivityRunDurationMs } from './activity-run-duration.js'
import type { ActivityRunEntry } from './activity-run-group.js'
import {
  resolveActivityProjection,
  type ResolvedActivityDisplayState,
  type ResolvedActivityProjection,
} from './history-activity.js'
import { hasEnvelopeProvenance, parseMessageEnvelope } from './message-envelope.js'
import { resolveMessageTimestamp } from './message-timestamp.js'
import { type PluginToolSignature, shouldShowPendingToolSkeleton } from './plugin-renderer-pending.js'
import { type ParsedToolActivityDisplay, parseToolActivityDisplay } from './tool-activity-format.js'
import type { SessionChannelConversationHint, SessionChannelFallbackContext } from './tool-presentation.js'
import {
  buildToolRenderContext,
  type ConversationsToolRenderersService,
  getDefaultToolRendererRegistry,
  type ResolvedToolRendererMatch,
  type ToolRenderContext,
} from './tool-renderers.js'
import { isToolUnfoldedByRules, type TurnFoldingRule } from './turn-folding-rules.js'

export type AbsorbedPtyContinuation = {
  readonly item: CordisXTaskContentItem
  readonly itemIndex: number
  readonly display: ParsedToolActivityDisplay
}

export type FoldedTurnSegment =
  | { readonly kind: 'message'; readonly item: CordisXTaskContentItem; readonly itemIndex: number }
  | { readonly kind: 'standalone'; readonly item: CordisXTaskContentItem; readonly itemIndex: number }
  | {
    readonly kind: 'mcp-app'
    readonly item: CordisXTaskContentItem
    readonly itemIndex: number
    readonly projection: ResolvedActivityProjection
  }
  | {
    readonly kind: 'promoted-message'
    readonly item: CordisXTaskContentItem
    readonly itemIndex: number
    readonly projection: ResolvedActivityProjection
    readonly renderContext: ToolRenderContext
    readonly resolved: ResolvedToolRendererMatch
    readonly absorbedContinuations?: readonly AbsorbedPtyContinuation[]
  }
  | {
    readonly kind: 'inline-card'
    readonly item: CordisXTaskContentItem
    readonly itemIndex: number
    readonly projection: ResolvedActivityProjection
    readonly renderContext: ToolRenderContext
    readonly resolved: ResolvedToolRendererMatch
    readonly absorbedContinuations?: readonly AbsorbedPtyContinuation[]
  }
  | {
    readonly kind: 'plugin-pending'
    readonly item: CordisXTaskContentItem
    readonly itemIndex: number
    readonly projection: ResolvedActivityProjection
    readonly signature: PluginToolSignature
    readonly absorbedContinuations?: readonly AbsorbedPtyContinuation[]
  }
  | {
    readonly kind: 'notable-tool'
    readonly item: CordisXTaskContentItem
    readonly itemIndex: number
    readonly projection: ResolvedActivityProjection
  }
  | {
    readonly kind: 'activity-run'
    readonly id: string
    readonly entries: readonly ActivityRunEntry[]
    readonly durationMs?: number
  }

const PTY_RUNNING_SESSION_RE = /Process running with session ID\s+(\d+)/iu
const PTY_EXITED_CODE_RE = /Process exited with code\s+(-?\d+)/iu

function parseRecordSafe(raw: string | undefined): Record<string, unknown> | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return undefined
  try {
    const parsed = JSON.parse(trimmed) as unknown
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

function readToolArgsRecord(
  item: CordisXTaskContentItem,
  display: ParsedToolActivityDisplay,
): Record<string, unknown> | undefined {
  const direct = Reflect.get(item, 'arguments') ?? Reflect.get(item, 'input')
  if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
    return direct as Record<string, unknown>
  }
  if (typeof direct === 'string') return parseRecordSafe(direct)
  if (display.argsIsJson) return parseRecordSafe(display.argsText)
  return undefined
}

function extractPtySessionId(outputText: string | undefined): string | undefined {
  if (!outputText) return undefined
  const match = PTY_RUNNING_SESSION_RE.exec(outputText)
  return match?.[1]
}

function extractPtyExitCode(outputText: string | undefined): number | undefined {
  if (!outputText) return undefined
  const match = PTY_EXITED_CODE_RE.exec(outputText)
  if (!match?.[1]) return undefined
  const code = Number.parseInt(match[1], 10)
  return Number.isFinite(code) ? code : undefined
}

function isWriteStdinToolName(name: string | undefined): boolean {
  if (!name) return false
  const lower = name.trim().toLowerCase()
  return lower === 'write_stdin' || lower.endsWith(':write_stdin') || lower.endsWith('.write_stdin')
}

/**
 * Extract read-only inbound Channel display metadata (`adapterId`, `platform`, `accountId`,
 * `accountLabel`, `conversationId`, `conversationName`, `conversationKind`, `senderName`)
 * from parsed inbound `MessageEnvelope` user-messages across turns.
 */
export function buildSessionChannelContext(
  itemsOrTurns: readonly CordisXTaskContentItem[] | readonly CordisXTurnProjection[],
): SessionChannelFallbackContext | undefined {
  const byConversationId = new Map<string, SessionChannelConversationHint>()
  const byAccountId = new Map<string, SessionChannelConversationHint>()
  let defaultChannel: SessionChannelConversationHint | undefined

  const inspectItem = (item: CordisXTaskContentItem) => {
    if (item.kind !== 'user-message' || !item.text) return
    const parsed = parseMessageEnvelope(item.text)
    if (parsed.version === 'plain') return
    const ch = parsed.header.source?.channel
    if (!ch?.adapterId) return
    const senderName = parsed.header.source?.sender?.name
    const personaName = parsed.header.details?.persona?.name
    const hint: SessionChannelConversationHint = {
      adapterId: ch.adapterId,
      ...(ch.platform ? { platform: ch.platform } : {}),
      ...(ch.accountId ? { accountId: ch.accountId } : {}),
      ...(personaName ? { accountLabel: personaName } : {}),
      ...(ch.conversationId ? { conversationId: ch.conversationId } : {}),
      ...(ch.conversationName ? { conversationName: ch.conversationName } : {}),
      ...(ch.conversationKind ? { conversationKind: ch.conversationKind } : {}),
      ...(senderName ? { senderName } : {}),
    }
    defaultChannel = hint
    if (ch.conversationId) {
      const prev = byConversationId.get(ch.conversationId)
      byConversationId.set(ch.conversationId, prev ? { ...prev, ...hint } : hint)
    }
    if (ch.accountId) {
      const prev = byAccountId.get(ch.accountId)
      byAccountId.set(ch.accountId, prev ? { ...prev, ...hint } : hint)
    }
  }

  for (const entry of itemsOrTurns) {
    if ('items' in entry && Array.isArray(entry.items)) {
      for (const item of entry.items) inspectItem(item)
    } else {
      inspectItem(entry as CordisXTaskContentItem)
    }
  }

  if (!defaultChannel && byConversationId.size === 0 && byAccountId.size === 0) {
    return undefined
  }
  return { byConversationId, byAccountId, ...(defaultChannel ? { defaultChannel } : {}) }
}

type PtyContinuationPlan = {
  readonly mergedOutputText?: string
  readonly stdinText?: string
  readonly stateOverride?: ResolvedActivityDisplayState
  readonly exitCodeOverride?: number
  readonly completedAtOverride?: number
  readonly pureWaitContinuations: readonly AbsorbedPtyContinuation[]
}

function collectPtyContinuations(
  items: readonly CordisXTaskContentItem[],
  startIndex: number,
  startDisplay: ParsedToolActivityDisplay,
  turnState: CordisXTurnProjection['state'],
  lastActivityIndex: number,
): PtyContinuationPlan | undefined {
  const sessionId = extractPtySessionId(startDisplay.outputText)
  if (!sessionId) return undefined

  const pureWaitContinuations: AbsorbedPtyContinuation[] = []
  const outputChunks: string[] = []
  if (startDisplay.outputText) outputChunks.push(startDisplay.outputText)
  let stdinText: string | undefined
  let exitCodeOverride: number | undefined
  let stateOverride: ResolvedActivityDisplayState | undefined
  let completedAtOverride: number | undefined

  for (let j = startIndex + 1; j < items.length; j += 1) {
    const candidate = items[j]!
    if (candidate.kind === 'user-message' || candidate.kind === 'assistant-message') continue
    const proj = resolveActivityProjection(candidate, turnState, turnState === 'in-progress' && j === lastActivityIndex)
    if (proj.kind !== 'tool' || !isWriteStdinToolName(proj.name)) continue
    const candDisplay = parseToolActivityDisplay(candidate, proj)
    const args = readToolArgsRecord(candidate, candDisplay)
    if (!args) continue
    const rawSessionId = args.session_id ?? args.sessionId
    if (rawSessionId === undefined || rawSessionId === null || String(rawSessionId) !== sessionId) continue

    const rawChars = typeof args.chars === 'string' ? args.chars : undefined
    const isPureWait = rawChars === undefined || rawChars.length === 0
    if (!isPureWait && rawChars && !stdinText) {
      stdinText = rawChars
    }
    if (candDisplay.outputText) {
      outputChunks.push(candDisplay.outputText)
    }
    const parsedExit = proj.exitCode ?? extractPtyExitCode(candDisplay.outputText)
    if (parsedExit !== undefined) {
      exitCodeOverride = parsedExit
    }
    if (proj.state === 'failed' || (parsedExit !== undefined && parsedExit !== 0)) {
      stateOverride = 'failed'
    } else if (proj.state === 'completed' || parsedExit === 0) {
      stateOverride = 'completed'
    } else if (proj.state === 'in-progress') {
      stateOverride = 'in-progress'
    }
    const ts = resolveMessageTimestamp(candidate)
    if (ts !== undefined) {
      completedAtOverride = ts
    }
    if (isPureWait) {
      pureWaitContinuations.push({ item: candidate, itemIndex: j, display: candDisplay })
    }
  }

  if (pureWaitContinuations.length === 0 && !stdinText) return undefined
  return {
    ...(outputChunks.length > 0 ? { mergedOutputText: outputChunks.join('\n') } : {}),
    ...(stdinText ? { stdinText } : {}),
    ...(stateOverride ? { stateOverride } : {}),
    ...(exitCodeOverride !== undefined ? { exitCodeOverride } : {}),
    ...(completedAtOverride !== undefined ? { completedAtOverride } : {}),
    pureWaitContinuations,
  }
}

/**
 * Dynamically determine whether a tool call matches active turn-folding exception rules
 * (defaulting to editable user/built-in rules + any dynamically registered extension rules).
 */
export function isUnfoldedNotableToolCall(
  item: CordisXTaskContentItem,
  projection?: ResolvedActivityProjection,
  rules?: readonly TurnFoldingRule[],
  extraRules?: readonly TurnFoldingRule[],
): boolean {
  return isToolUnfoldedByRules(item, projection, rules, extraRules)
}

function hasAppendedMessageMetadata(item: CordisXTaskContentItem): boolean {
  const rec = item as unknown as Record<string, unknown>
  if (rec.appended === true || rec.steered === true || rec.isAppended === true) return true
  if (typeof rec.associatedInputId === 'string' && rec.associatedInputId.trim().length > 0) return true
  const parsed = parseMessageEnvelope(item.text ?? '')
  if (hasEnvelopeProvenance(parsed)) {
    return true
  }
  return false
}

/**
 * Partition turn items for rendering:
 * - Live (`in-progress`) turns preserve intermediate assistant messages inline while streaming.
 * - Finished (`completed`, `failed`, `interrupted`, `unknown`) turns fold ordinary intermediate
 *   assistant commentary, reasoning blocks, and ordinary tool calls into sleek collapsible
 *   process groups so only the final assistant reply remains prominent, EXCEPT:
 *   1. User messages and explicitly appended/steered/channel-originated messages stay visible.
 *   2. Promoted tool presentations (`promoted-message`, `inline-card`) and notable tools stay visible;
 *      pure-wait `write_stdin` PTY continuations for promoted `exec_command` calls are merged into
 *      the parent promoted card and absorbed cleanly into its raw-call drawer.
 */
export function foldFinishedTurnSegments(
  items: readonly CordisXTaskContentItem[],
  turnState: CordisXTurnProjection['state'],
  foldingRules?: readonly TurnFoldingRule[],
  mcpAppItemIds?: ReadonlySet<string>,
  turn?: CordisXTurnProjection,
  toolRenderers?: ConversationsToolRenderersService,
  sessionChannel?: SessionChannelFallbackContext,
  pluginHydrationPending = false,
): readonly FoldedTurnSegment[] {
  const isFinished = turnState !== 'in-progress'
  const activeToolRenderers = toolRenderers ?? getDefaultToolRendererRegistry()
  const effectiveSessionChannel = sessionChannel ?? buildSessionChannelContext(items)
  const lastActivityIndex = items.findLastIndex(
    i => i.kind !== 'user-message' && i.kind !== 'assistant-message',
  )
  const finalAssistantIndex = items.findLastIndex(i => i.kind === 'assistant-message')

  const segments: FoldedTurnSegment[] = []
  let runBuffer: ActivityRunEntry[] = []
  const absorbedIndices = new Set<number>()

  const flushRun = () => {
    if (runBuffer.length === 0) return
    segments.push({
      kind: 'activity-run',
      id: `run:${runBuffer[0]!.item.id}`,
      entries: runBuffer,
    })
    runBuffer = []
  }

  for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
    if (absorbedIndices.has(itemIndex)) continue
    const item = items[itemIndex]!

    if (item.kind === 'user-message') {
      flushRun()
      segments.push({ kind: 'message', item, itemIndex })
      continue
    }

    if (item.kind === 'assistant-message') {
      const keepVisible = !isFinished
        || itemIndex === finalAssistantIndex
        || hasAppendedMessageMetadata(item)
      if (keepVisible) {
        flushRun()
        segments.push({ kind: 'message', item, itemIndex })
      } else {
        runBuffer.push({
          item,
          itemIndex,
          commentary: true,
          projection: {
            source: 'legacy',
            kind: 'reasoning',
            state: turnState === 'completed' ? 'completed' : turnState,
          },
        })
      }
      continue
    }

    const projection = resolveActivityProjection(
      item,
      turnState,
      turnState === 'in-progress' && itemIndex === lastActivityIndex,
    )
    if (projection.kind === 'error' || projection.kind === 'unknown') {
      flushRun()
      segments.push({ kind: 'standalone', item, itemIndex })
      continue
    }
    if (projection.kind === 'tool' && mcpAppItemIds?.has(item.id)) {
      flushRun()
      segments.push({ kind: 'mcp-app', item, itemIndex, projection })
      continue
    }
    if (projection.kind === 'tool') {
      const baseDisplay = parseToolActivityDisplay(item, projection)
      const ptyPlan = collectPtyContinuations(items, itemIndex, baseDisplay, turnState, lastActivityIndex)
      const renderContext = buildToolRenderContext(item, itemIndex, turnState, projection, {
        ...(ptyPlan?.mergedOutputText ? { mergedOutputText: ptyPlan.mergedOutputText } : {}),
        ...(ptyPlan?.stdinText ? { stdinText: ptyPlan.stdinText } : {}),
        ...(ptyPlan?.stateOverride ? { stateOverride: ptyPlan.stateOverride } : {}),
        ...(ptyPlan?.exitCodeOverride !== undefined ? { exitCodeOverride: ptyPlan.exitCodeOverride } : {}),
        ...(ptyPlan?.completedAtOverride !== undefined ? { completedAtOverride: ptyPlan.completedAtOverride } : {}),
        ...(turn ? { turn } : {}),
        ...(effectiveSessionChannel ? { sessionChannel: effectiveSessionChannel } : {}),
      })
      const resolved = activeToolRenderers.resolve(renderContext)
      const pendingSignature = shouldShowPendingToolSkeleton({
        ctx: renderContext,
        resolved,
        registry: activeToolRenderers,
        hydrationPending: pluginHydrationPending,
      })
      if (
        pendingSignature
        && (pendingSignature.placement === 'promoted-message' || pendingSignature.placement === 'inline-card')
      ) {
        const absorbedContinuations = ptyPlan && ptyPlan.pureWaitContinuations.length > 0
          ? ptyPlan.pureWaitContinuations
          : undefined
        if (absorbedContinuations) {
          for (const cont of absorbedContinuations) {
            absorbedIndices.add(cont.itemIndex)
          }
        }
        flushRun()
        segments.push({
          kind: 'plugin-pending',
          item,
          itemIndex,
          projection,
          signature: pendingSignature,
          ...(absorbedContinuations ? { absorbedContinuations } : {}),
        })
        continue
      }
      if (resolved) {
        if (resolved.match.placement === 'promoted-message' || resolved.match.placement === 'inline-card') {
          const absorbedContinuations = ptyPlan && ptyPlan.pureWaitContinuations.length > 0
            ? ptyPlan.pureWaitContinuations
            : undefined
          if (absorbedContinuations) {
            for (const cont of absorbedContinuations) {
              absorbedIndices.add(cont.itemIndex)
            }
          }
          flushRun()
          segments.push({
            kind: resolved.match.placement,
            item,
            itemIndex,
            projection,
            renderContext,
            resolved,
            ...(absorbedContinuations ? { absorbedContinuations } : {}),
          })
          continue
        }
        if (resolved.match.placement === 'step-summary') {
          runBuffer.push({ item, itemIndex, projection, stepSummary: { renderContext, resolved } })
          continue
        }
      }
    }
    if (isFinished && isUnfoldedNotableToolCall(item, projection, foldingRules)) {
      flushRun()
      segments.push({ kind: 'notable-tool', item, itemIndex, projection })
      continue
    }
    runBuffer.push({ item, itemIndex, projection })
  }

  flushRun()
  const activityRunCount = segments.filter(segment => segment.kind === 'activity-run').length
  if (activityRunCount === 0) return segments
  return segments.map(segment => {
    if (segment.kind !== 'activity-run') return segment
    const durationMs = resolveActivityRunDurationMs(segment.entries, {
      turn,
      turnItems: items,
      isSingleRunInTurn: activityRunCount === 1,
    })
    return durationMs !== undefined ? { ...segment, durationMs } : segment
  })
}
