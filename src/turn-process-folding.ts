import type { CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import { resolveActivityRunDurationMs } from './activity-run-duration.js'
import type { ActivityRunEntry } from './activity-run-group.js'
import { resolveActivityProjection, type ResolvedActivityProjection } from './history-activity.js'
import { hasEnvelopeProvenance, parseMessageEnvelope } from './message-envelope.js'
import {
  buildToolRenderContext,
  type ConversationsToolRenderersService,
  getDefaultToolRendererRegistry,
  type ResolvedToolRendererMatch,
  type ToolRenderContext,
} from './tool-renderers.js'
import { isToolUnfoldedByRules, type TurnFoldingRule } from './turn-folding-rules.js'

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
  }
  | {
    readonly kind: 'inline-card'
    readonly item: CordisXTaskContentItem
    readonly itemIndex: number
    readonly projection: ResolvedActivityProjection
    readonly renderContext: ToolRenderContext
    readonly resolved: ResolvedToolRendererMatch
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
 *   2. Tool calls matching active dynamic `TurnFoldingRule` entries (`isUnfoldedNotableToolCall`).
 */
export function foldFinishedTurnSegments(
  items: readonly CordisXTaskContentItem[],
  turnState: CordisXTurnProjection['state'],
  foldingRules?: readonly TurnFoldingRule[],
  mcpAppItemIds?: ReadonlySet<string>,
  turn?: CordisXTurnProjection,
  toolRenderers?: ConversationsToolRenderersService,
): readonly FoldedTurnSegment[] {
  const isFinished = turnState !== 'in-progress'
  const activeToolRenderers = toolRenderers ?? getDefaultToolRendererRegistry()
  const lastActivityIndex = items.findLastIndex(
    i => i.kind !== 'user-message' && i.kind !== 'assistant-message',
  )
  const finalAssistantIndex = items.findLastIndex(i => i.kind === 'assistant-message')

  const segments: FoldedTurnSegment[] = []
  let runBuffer: ActivityRunEntry[] = []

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
      const renderContext = buildToolRenderContext(item, itemIndex, turnState, projection)
      const resolved = activeToolRenderers.resolve(renderContext)
      if (resolved) {
        if (resolved.match.placement === 'promoted-message') {
          flushRun()
          segments.push({ kind: 'promoted-message', item, itemIndex, projection, renderContext, resolved })
          continue
        }
        if (resolved.match.placement === 'inline-card') {
          flushRun()
          segments.push({ kind: 'inline-card', item, itemIndex, projection, renderContext, resolved })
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
