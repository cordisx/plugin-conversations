import type { CordisXSessionProjection, CordisXTurnProjection } from 'cordisx/contracts'
import { useCallback, useEffect, useState } from 'cordisx/react'
import { type ResolvedTurnCodexUserItem, resolveTurnCodexStructuredItems } from './codex-structured-comments.js'
import { extractMessageCopyBody } from './message-interactions.js'
import type { SelectableChatMessage } from './message-batch-export.js'
import { parseMessageEnvelope } from './message-envelope.js'
import { type FoldedTurnSegment, foldFinishedTurnSegments } from './turn-process-folding.js'
import type { TurnFoldingRule } from './turn-folding-rules.js'

export const LONG_PRESS_DELAY_MS = 450
export const LONG_PRESS_MOVE_TOLERANCE_PX = 6

const INTERACTIVE_LONG_PRESS_SELECTOR = [
  'a',
  'button',
  'summary',
  'input',
  'textarea',
  'select',
  'label',
  '[role="button"]',
  '[role="menuitem"]',
  '[contenteditable="true"]',
  '.cx-message-actions',
  '.cx-code-copy-btn',
].join(', ')

export type MultiSelectState = {
  readonly active: boolean
  readonly selectedIds: ReadonlySet<string>
  readonly lastToggledId: string | undefined
}

export type MessageMultiSelectController = {
  readonly active: boolean
  readonly selectedIds: ReadonlySet<string>
  readonly lastToggledId: string | undefined
  readonly enter: (initialId?: string) => void
  readonly exit: () => void
  readonly toggle: (id: string, shiftKey?: boolean, orderedIds?: readonly string[]) => void
  readonly selectAll: (orderedIds: readonly string[]) => void
  readonly selectTurn: (turnMessageIds: readonly string[]) => void
  readonly clear: () => void
}

export function createInitialMultiSelectState(): MultiSelectState {
  return {
    active: false,
    selectedIds: new Set<string>(),
    lastToggledId: undefined,
  }
}

export function enterMultiSelectState(initialId?: string): MultiSelectState {
  const selectedIds = new Set<string>()
  if (initialId) selectedIds.add(initialId)
  return {
    active: true,
    selectedIds,
    lastToggledId: initialId,
  }
}

export function exitMultiSelectState(): MultiSelectState {
  return createInitialMultiSelectState()
}

export function toggleMultiSelectState(
  state: MultiSelectState,
  id: string,
  shiftKey = false,
  orderedIds?: readonly string[],
): MultiSelectState {
  if (!id) return state
  const next = new Set(state.selectedIds)
  if (shiftKey && state.lastToggledId && orderedIds && orderedIds.length > 0) {
    const startIdx = orderedIds.indexOf(state.lastToggledId)
    const endIdx = orderedIds.indexOf(id)
    if (startIdx >= 0 && endIdx >= 0) {
      const from = Math.min(startIdx, endIdx)
      const to = Math.max(startIdx, endIdx)
      for (let i = from; i <= to; i += 1) {
        const targetId = orderedIds[i]
        if (targetId) next.add(targetId)
      }
      return {
        active: true,
        selectedIds: next,
        lastToggledId: id,
      }
    }
  }
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return {
    active: true,
    selectedIds: next,
    lastToggledId: id,
  }
}

export function selectAllMultiSelectState(
  state: MultiSelectState,
  orderedIds: readonly string[],
): MultiSelectState {
  return {
    ...state,
    active: true,
    selectedIds: new Set(orderedIds),
    lastToggledId: orderedIds.at(-1),
  }
}

export function selectTurnMultiSelectState(
  state: MultiSelectState,
  turnMessageIds: readonly string[],
): MultiSelectState {
  if (turnMessageIds.length === 0) return state
  const next = new Set(state.selectedIds)
  const allSelected = turnMessageIds.every(id => next.has(id))
  for (const id of turnMessageIds) {
    if (allSelected) next.delete(id)
    else next.add(id)
  }
  return {
    active: true,
    selectedIds: next,
    lastToggledId: turnMessageIds.at(-1),
  }
}

export function clearMultiSelectState(state: MultiSelectState): MultiSelectState {
  return {
    ...state,
    selectedIds: new Set<string>(),
    lastToggledId: undefined,
  }
}

/**
 * Check whether a rendered message segment is followed by a tool call or activity block
 * (`activity-run`, `notable-tool`, or `mcp-app`) in the same turn.
 */
export function hasFollowingTurnActivity(
  segments: readonly FoldedTurnSegment[],
  segmentIndex: number,
): boolean {
  for (let i = segmentIndex + 1; i < segments.length; i += 1) {
    const next = segments[i]
    if (
      next
      && (next.kind === 'activity-run' || next.kind === 'notable-tool' || next.kind === 'mcp-app')
    ) {
      return true
    }
  }
  return false
}

/**
 * Determine whether a message bubble should render its inline `<MessageActionBar />`:
 * - Hidden while multi-select mode is active so clicking toggles selection cleanly.
 * - Shown under EVERY user message (including delegated/follow-up user items).
 * - Hidden for assistant messages while the turn is running (`in-progress`) or streaming.
 * - Hidden for intermediate assistant commentary messages (not the final turn message or
 *   followed by a tool call / activity segment in the same turn).
 * - Shown under ONLY the final completed assistant reply of each finished turn.
 */
export function shouldShowInlineMessageActionBar(input: {
  readonly role: 'user-message' | 'assistant-message'
  readonly isLastTurnMessage: boolean
  readonly multiSelectActive?: boolean
  readonly turnState?: CordisXTurnProjection['state']
  readonly hasFollowingActivity?: boolean
  readonly isStreaming?: boolean
}): boolean {
  if (input.multiSelectActive) return false
  if (input.role === 'user-message') return true
  if (input.turnState === 'in-progress' || input.isStreaming) return false
  if (input.hasFollowingActivity) return false
  return input.isLastTurnMessage
}

/** Check whether a pointerdown target belongs to an interactive control that must never trigger long-press. */
export function shouldIgnoreLongPressTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false
  return Boolean((target as Element).closest(INTERACTIVE_LONG_PRESS_SELECTOR))
}

/** Check whether pointer movement exceeded the long-press drift tolerance (`>= 6px`). */
export function exceededLongPressDrift(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  tolerancePx = LONG_PRESS_MOVE_TOLERANCE_PX,
): boolean {
  return Math.hypot(currentX - startX, currentY - startY) >= tolerancePx
}

/** Check whether a pointerdown event is eligible to start the long-press multi-select timer. */
export function canStartLongPress(event: {
  readonly isPrimary: boolean
  readonly pointerType: string
  readonly button: number
  readonly metaKey?: boolean
  readonly ctrlKey?: boolean
  readonly altKey?: boolean
  readonly shiftKey?: boolean
  readonly target: EventTarget | null
}): boolean {
  if (!event.isPrimary) return false
  if (event.pointerType === 'mouse' && event.button !== 0) return false
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
  if (shouldIgnoreLongPressTarget(event.target)) return false
  return true
}

/** Collect visible selectable messages in exact rendered turn/item order for batch operations and Shift+Click ranges. */
export function collectSelectableChatMessages(
  chat: CordisXSessionProjection | undefined,
  options?: {
    readonly foldingRules?: readonly TurnFoldingRule[]
    readonly mcpAppItemIds?: ReadonlySet<string>
    readonly modelLabel?: string
  },
): readonly SelectableChatMessage[] {
  if (!chat) return []
  const result: SelectableChatMessage[] = []
  const foldingRules = options?.foldingRules
  const mcpAppItemIds = options?.mcpAppItemIds
  const modelLabel = options?.modelLabel ?? chat.model.modelId

  for (let turnIndex = 0; turnIndex < chat.turns.length; turnIndex += 1) {
    const turn = chat.turns[turnIndex]!
    const segments = foldFinishedTurnSegments(turn.items, turn.state, foldingRules, mcpAppItemIds)
    const codexUserViews = resolveTurnCodexStructuredItems(turn.items)

    for (const segment of segments) {
      if (segment.kind !== 'message') continue
      const item = segment.item
      if (item.kind !== 'user-message' && item.kind !== 'assistant-message') continue
      const codexUserView = item.kind === 'user-message' ? codexUserViews.get(item.id) : undefined
      if (codexUserView?.suppressed) continue
      const { body } = extractMessageCopyBody(item.text)
      const text = codexUserView?.parsed?.requestText?.trim() || body.trim()
      if (!text) continue
      const rawText = item.text ?? ''
      const envelope = parseMessageEnvelope(rawText)
      const isDelegated = item.kind === 'user-message'
        && envelope.version !== 'plain'
        && envelope.header.kind === 'agent-delegated'
      const itemRecord = item as unknown as Record<string, unknown>
      const timestamp = typeof itemRecord.completedAt === 'string'
        ? itemRecord.completedAt
        : typeof itemRecord.startedAt === 'string'
        ? itemRecord.startedAt
        : undefined
      result.push({
        id: item.id,
        turnId: turn.id,
        turnIndex,
        role: item.kind === 'user-message' ? 'user' : 'assistant',
        text,
        ...(timestamp ? { timestamp } : {}),
        ...(item.kind === 'assistant-message' && modelLabel ? { modelLabel } : {}),
        ...(isDelegated ? { isDelegated: true } : {}),
      })
    }
  }
  return result
}

export type MultiSelectJoinState = {
  readonly top: boolean
  readonly bottom: boolean
}

export type MultiSelectRenderedSlot =
  | { readonly kind: 'selectable'; readonly id: string }
  | { readonly kind: 'barrier' }

/** Map a single turn's rendered display segments into visual slots (selectable messages vs visible barriers). */
export function buildTurnMultiSelectSlots(
  segments: readonly FoldedTurnSegment[],
  codexUserViews: ReadonlyMap<string, ResolvedTurnCodexUserItem>,
  hasVisibleFooter: boolean,
): readonly MultiSelectRenderedSlot[] {
  const slots: MultiSelectRenderedSlot[] = []
  for (const segment of segments) {
    if (segment.kind !== 'message') {
      slots.push({ kind: 'barrier' })
      continue
    }
    const item = segment.item
    const codexUserView = item.kind === 'user-message' ? codexUserViews.get(item.id) : undefined
    if (codexUserView?.suppressed) continue
    const { body } = extractMessageCopyBody(item.text)
    if (body.trim().length > 0) {
      slots.push({ kind: 'selectable', id: item.id })
    } else {
      slots.push({ kind: 'barrier' })
    }
  }
  if (hasVisibleFooter) {
    slots.push({ kind: 'barrier' })
  }
  return slots
}

/**
 * Compute per-message vertical join edges across ALL rendered turns.
 * Adjacent selected messages join seamlessly both within a turn and across consecutive turns
 * when no visible non-selectable element (activity run, tool card, images-only row, or turn footer) sits between them.
 */
export function computeMultiSelectJoinMap(
  renderedTurns: readonly (readonly MultiSelectRenderedSlot[])[],
  selectedIds: ReadonlySet<string>,
): ReadonlyMap<string, MultiSelectJoinState> {
  const joinMap = new Map<string, MultiSelectJoinState>()
  if (selectedIds.size < 2 || renderedTurns.length === 0) return joinMap

  const flatSlots: MultiSelectRenderedSlot[] = []
  for (const turnSlots of renderedTurns) {
    if (turnSlots.length === 0) {
      flatSlots.push({ kind: 'barrier' })
      continue
    }
    for (const slot of turnSlots) {
      flatSlots.push(slot)
    }
  }

  for (let i = 0; i < flatSlots.length; i += 1) {
    const current = flatSlots[i]
    if (!current || current.kind !== 'selectable' || !selectedIds.has(current.id)) continue
    const prev = flatSlots[i - 1]
    const next = flatSlots[i + 1]
    const top = prev?.kind === 'selectable' && selectedIds.has(prev.id)
    const bottom = next?.kind === 'selectable' && selectedIds.has(next.id)
    if (top || bottom) {
      joinMap.set(current.id, { top, bottom })
    }
  }

  return joinMap
}

export type PreparedChatTurn = {
  readonly turn: CordisXSessionProjection['turns'][number]
  readonly showFooter: boolean
  readonly segments: readonly FoldedTurnSegment[]
  readonly codexUserViews: ReadonlyMap<string, ResolvedTurnCodexUserItem>
}

/** Fold turn segments once and compute seamless multi-select join edges across consecutive turns. */
export function prepareChatTurnsWithMultiSelect(input: {
  readonly turns: readonly CordisXSessionProjection['turns'][number][] | undefined
  readonly foldingRules?: readonly TurnFoldingRule[]
  readonly mcpAppItemIds?: ReadonlySet<string>
  readonly foldTurn?: (turn: CordisXSessionProjection['turns'][number]) => readonly FoldedTurnSegment[]
  readonly multiSelectActive: boolean
  readonly selectedIds?: ReadonlySet<string>
}): {
  readonly preparedTurns: readonly PreparedChatTurn[]
  readonly multiSelectJoinMap: ReadonlyMap<string, MultiSelectJoinState> | undefined
} {
  const foldTurn = input.foldTurn
    ?? (turn => foldFinishedTurnSegments(turn.items, turn.state, input.foldingRules, input.mcpAppItemIds))
  const preparedTurns = (input.turns ?? []).map(turn => ({
    turn,
    showFooter: turn.state !== 'completed',
    segments: foldTurn(turn),
    codexUserViews: resolveTurnCodexStructuredItems(turn.items),
  }))
  const multiSelectJoinMap = input.multiSelectActive && input.selectedIds && input.selectedIds.size >= 2
    ? computeMultiSelectJoinMap(
      preparedTurns.map(({ segments, codexUserViews, showFooter }) =>
        buildTurnMultiSelectSlots(segments, codexUserViews, showFooter)
      ),
      input.selectedIds,
    )
    : undefined
  return { preparedTurns, multiSelectJoinMap }
}

/**
 * React hook managing message multi-select mode:
 * - Supports enter/exit/toggle (with Shift+Click contiguous range), selectAll, selectTurn, clear
 * - Exits automatically when `Escape` is pressed (unless already handled by a nested modal/popover)
 * - Exits automatically when `sessionKey` changes
 */
export function useMessageMultiSelect(sessionKey: string | undefined): MessageMultiSelectController {
  const [state, setState] = useState<MultiSelectState>(createInitialMultiSelectState)

  const enter = useCallback((initialId?: string) => {
    setState(enterMultiSelectState(initialId))
  }, [])

  const exit = useCallback(() => {
    setState(exitMultiSelectState())
  }, [])

  const toggle = useCallback((id: string, shiftKey = false, orderedIds?: readonly string[]) => {
    setState(current => toggleMultiSelectState(current, id, shiftKey, orderedIds))
  }, [])

  const selectAll = useCallback((orderedIds: readonly string[]) => {
    setState(current => selectAllMultiSelectState(current, orderedIds))
  }, [])

  const selectTurn = useCallback((turnMessageIds: readonly string[]) => {
    setState(current => selectTurnMultiSelectState(current, turnMessageIds))
  }, [])

  const clear = useCallback(() => {
    setState(current => clearMultiSelectState(current))
  }, [])

  useEffect(() => {
    setState(exitMultiSelectState())
  }, [sessionKey])

  useEffect(() => {
    if (!state.active || typeof document === 'undefined') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      setState(exitMultiSelectState())
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [state.active])

  return {
    active: state.active,
    selectedIds: state.selectedIds,
    lastToggledId: state.lastToggledId,
    enter,
    exit,
    toggle,
    selectAll,
    selectTurn,
    clear,
  }
}
