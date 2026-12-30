import type {
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
  CordisXTaskContentItem,
  CordisXTurnProjection,
} from 'cordisx/contracts'
import { isSyntheticTurnId, normalizeTurnPromptText, reconcileHostTurns } from './turn-reconciliation.js'

export type CordisXTaskStreamDeltaChannel = 'text' | 'reasoning' | 'tool-input' | 'tool-output'
export type CordisXTaskStreamItemType = 'message' | 'reasoning' | 'tool'
export type CordisXTaskStreamMessageRole = 'user' | 'assistant'
export type CordisXTaskStreamItemStatus = 'in-progress' | 'completed' | 'failed'
export type CordisXTaskStreamTurnStatus =
  | 'running'
  | 'idle'
  | 'completed'
  | 'interrupted'
  | 'failed'
  | 'awaiting-approval'
export type CordisXTaskStreamSessionStatus = 'running' | 'idle' | 'awaiting-approval' | 'error'
export type CordisXTaskStreamCatalogChangeReason = 'created' | 'updated' | 'archived' | 'deleted' | 'status'
export type CordisXTaskStreamResyncReason = 'gap' | 'reconnected' | 'snapshot-refresh'

export type CordisXTaskStreamEvent =
  | {
    readonly kind: 'delta'
    readonly sessionId: string
    readonly providerId: string
    readonly turnId?: string
    readonly itemId?: string
    readonly channel: CordisXTaskStreamDeltaChannel
    readonly delta: string
    readonly ts: number
  }
  | {
    readonly kind: 'item'
    readonly sessionId: string
    readonly providerId: string
    readonly turnId?: string
    readonly itemId: string
    readonly itemType: CordisXTaskStreamItemType
    readonly role?: CordisXTaskStreamMessageRole
    readonly status: CordisXTaskStreamItemStatus
    readonly toolName?: string
    readonly text?: string
    readonly ts: number
  }
  | {
    readonly kind: 'turn'
    readonly sessionId: string
    readonly providerId: string
    readonly turnId?: string
    readonly status: CordisXTaskStreamTurnStatus
    readonly ts: number
  }
  | {
    readonly kind: 'snapshot'
    readonly sessionId: string
    readonly providerId: string
    readonly chat: CordisXSessionProjection
    readonly ts: number
  }
  | {
    readonly kind: 'session-status'
    readonly sessionId: string
    readonly providerId: string
    readonly status: CordisXTaskStreamSessionStatus
    readonly updatedAt: number
  }
  | {
    readonly kind: 'sessions-changed'
    readonly sessionId: string
    readonly providerId: string
    readonly reason: CordisXTaskStreamCatalogChangeReason
    readonly updatedAt: number
    readonly title?: string
  }
  | {
    readonly kind: 'resync'
    readonly reason: CordisXTaskStreamResyncReason
    readonly ts?: number
  }

export type CordisXTaskStreamSubscribeRequest =
  | {
    readonly kind: 'session'
    readonly session: { readonly providerId: string; readonly sessionId: string }
  }
  | { readonly kind: 'status' }

export type CordisXTaskStreamSubscribeResult =
  | { readonly ok: true; readonly value: { readonly unsubscribe: () => void } }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message?: string } }

export type CordisXTaskStreamSubscribeFn = (
  request: CordisXTaskStreamSubscribeRequest,
  listener: (event: CordisXTaskStreamEvent) => void,
) => Promise<CordisXTaskStreamSubscribeResult>

export type CordisXSessionStatusStreamEvent = Extract<CordisXTaskStreamEvent, { readonly kind: 'session-status' }>
export type CordisXSessionsChangedStreamEvent = Extract<CordisXTaskStreamEvent, { readonly kind: 'sessions-changed' }>

export type StreamingTaskContentItem = CordisXTaskContentItem & {
  readonly streaming?: boolean
  readonly status?: CordisXTaskStreamItemStatus
  readonly toolName?: string
  readonly input?: string
  readonly output?: string
  readonly activity?: {
    readonly contract: 'cordisx.platform-history-activity/v1'
    readonly schemaVersion: 1
    readonly kind: 'tool'
    readonly state: CordisXTaskStreamItemStatus
    readonly name?: string
  }
}

const VALID_ACTIVITY_NAME_RE = /^[A-Za-z0-9_.:-]{1,128}(?: \/ [A-Za-z0-9_.:-]{1,128})?$/u
const STREAM_TURN_PREFIX = 'stream-turn:'
const STREAM_ITEM_PREFIX = 'stream-item:'

/** Safely feature-detect `platform.tasks.subscribe` on modern Hosts without breaking older Hosts. */
export function getPlatformTasksSubscribe(
  platform: CordisXPlatform | undefined,
): CordisXTaskStreamSubscribeFn | undefined {
  const tasks = platform?.tasks as { readonly subscribe?: unknown } | undefined
  if (!tasks || typeof tasks.subscribe !== 'function') return undefined
  return (request, listener) => (tasks.subscribe as CordisXTaskStreamSubscribeFn).call(tasks, request, listener)
}

export function isTerminalTurnStatus(status: CordisXTaskStreamTurnStatus): boolean {
  return status === 'completed' || status === 'interrupted' || status === 'failed' || status === 'idle'
}

/** Compact scroll-anchor signature covering turn count, item count, streaming text length, and turn state. */
export function streamScrollSignature(chat: CordisXSessionProjection | undefined): string {
  if (!chat) return ''
  const lastTurn = chat.turns.at(-1)
  const lastItem = lastTurn?.items.at(-1)
  return `${chat.turns.length}:${lastTurn?.id ?? ''}:${lastTurn?.items.length ?? 0}:${lastItem?.text?.length ?? 0}:${
    lastTurn?.state ?? ''
  }`
}

function mapTurnStatusToState(status: CordisXTaskStreamTurnStatus): CordisXTurnProjection['state'] {
  if (status === 'running' || status === 'awaiting-approval') return 'in-progress'
  if (status === 'interrupted') return 'interrupted'
  if (status === 'failed') return 'failed'
  return 'completed'
}

function mapItemTypeToKind(
  itemType: CordisXTaskStreamItemType,
  role?: CordisXTaskStreamMessageRole,
): CordisXTaskContentItem['kind'] {
  if (role === 'user' || (itemType as string) === 'user-message') return 'user-message'
  if (itemType === 'message' || (itemType as string) === 'assistant-message') return 'assistant-message'
  if (itemType === 'reasoning') return 'reasoning'
  return 'tool'
}

function mapDeltaChannelToKind(channel: CordisXTaskStreamDeltaChannel): CordisXTaskContentItem['kind'] {
  if (channel === 'text') return 'assistant-message'
  if (channel === 'reasoning') return 'reasoning'
  return 'tool'
}

function buildToolActivity(
  status: CordisXTaskStreamItemStatus,
  toolName?: string,
): NonNullable<StreamingTaskContentItem['activity']> {
  const validName = toolName && toolName.length <= 260 && VALID_ACTIVITY_NAME_RE.test(toolName)
    ? toolName
    : undefined
  return {
    contract: 'cordisx.platform-history-activity/v1',
    schemaVersion: 1,
    kind: 'tool',
    state: status,
    ...(validName ? { name: validName } : {}),
  }
}

function composeToolText(input: string | undefined, output: string | undefined): string {
  if (input && output) return `${input}\n\noutput:\n${output}`
  if (output) return `output:\n${output}`
  return input ?? ''
}

function readExistingToolName(item: StreamingTaskContentItem | undefined): string | undefined {
  if (!item) return undefined
  if (typeof item.toolName === 'string' && item.toolName.trim()) return item.toolName
  if (item.activity && typeof item.activity.name === 'string' && item.activity.name.trim()) {
    return item.activity.name
  }
  return undefined
}

function buildFallbackProjection(providerId: string, sessionId: string): CordisXSessionProjection {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId, remoteSessionId: sessionId },
    hostId: '',
    model: { providerId, modelId: '' },
    cwd: '',
    state: 'active',
    turns: [],
  }
}

function reconcileProjectionTurns<T extends CordisXSessionProjection>(chat: T): T {
  const pendingQuestions = Reflect.get(chat, 'pendingQuestions')
  const reconciled = reconcileHostTurns(
    chat.turns,
    Array.isArray(pendingQuestions) ? pendingQuestions : undefined,
  )
  return reconciled === chat.turns ? chat : { ...chat, turns: reconciled }
}

function finalizeProjectionTurns<T extends CordisXSessionProjection>(
  base: T,
  turns: readonly CordisXTurnProjection[],
): T {
  const pendingQuestions = Reflect.get(base, 'pendingQuestions')
  const reconciled = reconcileHostTurns(
    turns,
    Array.isArray(pendingQuestions) ? pendingQuestions : undefined,
  )
  return { ...base, turns: reconciled }
}

function normalizeMessageText(
  kind: 'user-message' | 'assistant-message',
  rawText: string | undefined,
): string {
  if (!rawText) return ''
  return kind === 'user-message'
    ? normalizeTurnPromptText(rawText)
    : rawText.replace(/\r\n/gu, '\n').trim()
}

function turnHasMatchingMessageText(
  turn: CordisXTurnProjection | undefined,
  itemKind: CordisXTaskContentItem['kind'],
  rawText: string | undefined,
): boolean {
  if (itemKind !== 'assistant-message' && itemKind !== 'user-message') return false
  const target = normalizeMessageText(itemKind, rawText)
  if (!turn || !target) return false
  return turn.items.some(
    item => item.kind === itemKind && normalizeMessageText(itemKind, item.text) === target,
  )
}

function findOrCreateTurnIndex(
  turns: CordisXTurnProjection[],
  input: {
    readonly turnId?: string
    readonly sessionId: string
    readonly ts: number
    readonly initialState: CordisXTurnProjection['state']
    readonly createIfMissing: boolean
  },
): number {
  const { turnId, sessionId, ts, initialState, createIfMissing } = input
  if (turnId) {
    const exactIdx = turns.findIndex(turn => turn.id === turnId)
    if (exactIdx !== -1) return exactIdx
    const lastIdx = turns.length - 1
    const last = lastIdx >= 0 ? turns[lastIdx] : undefined
    if (last && last.state === 'in-progress' && isSyntheticTurnId(last.id)) {
      turns[lastIdx] = { ...last, id: turnId }
      return lastIdx
    }
    if (!createIfMissing) return -1
    turns.push({ id: turnId, state: initialState, items: [] })
    return turns.length - 1
  }

  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (turns[i]!.state === 'in-progress') return i
  }
  if (!createIfMissing) return -1
  turns.push({
    id: `${STREAM_TURN_PREFIX}${sessionId}:${ts}`,
    state: initialState,
    items: [],
  })
  return turns.length - 1
}

function isResponseItemIdSwap(existingId: string, incomingId: string): boolean {
  return incomingId === `msg_${existingId}` || existingId === `msg_${incomingId}`
}

function findTargetItemIndex(
  items: readonly StreamingTaskContentItem[],
  itemId: string | undefined,
  kind: CordisXTaskContentItem['kind'],
  incomingText?: string,
): number {
  if (itemId) {
    const exactIdx = items.findIndex(item => item.id === itemId)
    if (exactIdx !== -1) return exactIdx
    const swapIdx = items.findIndex(item => item.kind === kind && isResponseItemIdSwap(item.id, itemId))
    if (swapIdx !== -1) return swapIdx
    const lastIdx = items.length - 1
    const last = lastIdx >= 0 ? items[lastIdx] : undefined
    if (last && last.kind === kind && last.streaming === true && last.id.startsWith(STREAM_ITEM_PREFIX)) {
      return lastIdx
    }
    if (kind === 'assistant-message' || kind === 'user-message') {
      const normalized = normalizeMessageText(kind, incomingText)
      if (normalized) {
        for (let i = items.length - 1; i >= 0; i -= 1) {
          const candidate = items[i]!
          if (candidate.kind !== kind) continue
          if (normalizeMessageText(kind, candidate.text) === normalized) return i
          break
        }
      }
    }
    return -1
  }
  const lastIdx = items.length - 1
  const last = lastIdx >= 0 ? items[lastIdx] : undefined
  if (last && last.kind === kind) return lastIdx
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const candidate = items[i]!
    if (candidate.kind === kind && candidate.streaming === true) return i
  }
  return -1
}

function finalizeStreamingItems(
  items: readonly StreamingTaskContentItem[],
  terminalItemStatus: 'completed' | 'failed',
): readonly StreamingTaskContentItem[] {
  let changed = false
  const next = items.map(item => {
    const isActiveItem = item.streaming === true
      || item.status === 'in-progress'
      || item.activity?.state === 'in-progress'
    if (!isActiveItem) return item
    changed = true
    const toolName = readExistingToolName(item)
    return {
      ...item,
      streaming: false,
      status: terminalItemStatus,
      ...(item.kind === 'tool' ? { activity: buildToolActivity(terminalItemStatus, toolName) } : {}),
    }
  })
  return changed ? next : items
}

/**
 * Pure incremental projection reducer for Host WebSocket `CordisXTaskStreamEvent` frames.
 * Safely ignores cross-session events and preserves pagination/metadata fields on `chat`.
 */
export function applyStreamEventToProjection<T extends CordisXSessionProjection>(
  chat: T | undefined,
  event: CordisXTaskStreamEvent,
): T | undefined {
  if (event.kind === 'resync' || event.kind === 'session-status' || event.kind === 'sessions-changed') {
    return chat
  }

  if (event.kind === 'snapshot') {
    if (!event.chat || typeof event.chat !== 'object' || !Array.isArray(event.chat.turns)) {
      return chat
    }
    if (
      chat
      && (chat.ref.providerId !== event.providerId || chat.ref.remoteSessionId !== event.sessionId)
    ) {
      return chat
    }
    return reconcileProjectionTurns(event.chat as T)
  }

  if (
    chat
    && (chat.ref.providerId !== event.providerId || chat.ref.remoteSessionId !== event.sessionId)
  ) {
    return chat
  }

  const base = (chat ?? buildFallbackProjection(event.providerId, event.sessionId)) as T
  const turns = [...base.turns]

  if (event.kind === 'delta') {
    const turnIdx = findOrCreateTurnIndex(turns, {
      turnId: event.turnId,
      sessionId: event.sessionId,
      ts: event.ts,
      initialState: 'in-progress',
      createIfMissing: true,
    })
    const turn = turns[turnIdx]!
    const items = [...(turn.items as readonly StreamingTaskContentItem[])]
    const itemKind = mapDeltaChannelToKind(event.channel)
    const itemIdx = findTargetItemIndex(items, event.itemId, itemKind)
    const existing = itemIdx !== -1 ? items[itemIdx] : undefined
    const resolvedId = event.itemId
      ?? existing?.id
      ?? `${STREAM_ITEM_PREFIX}${itemKind}:${turn.id}:${items.length}`

    let updatedItem: StreamingTaskContentItem
    if (event.channel === 'tool-input' || event.channel === 'tool-output') {
      const existingToolName = readExistingToolName(existing)
      const prevInput = typeof existing?.input === 'string'
        ? existing.input
        : (existing?.text && !existing.output ? existing.text : undefined)
      const prevOutput = typeof existing?.output === 'string' ? existing.output : undefined
      const nextInput = event.channel === 'tool-input'
        ? `${prevInput ?? ''}${event.delta}`
        : prevInput
      const nextOutput = event.channel === 'tool-output'
        ? `${prevOutput ?? ''}${event.delta}`
        : prevOutput
      updatedItem = {
        ...(existing ?? {}),
        id: resolvedId,
        kind: 'tool',
        text: composeToolText(nextInput, nextOutput),
        streaming: true,
        status: 'in-progress',
        ...(existingToolName ? { toolName: existingToolName } : {}),
        ...(nextInput !== undefined ? { input: nextInput } : {}),
        ...(nextOutput !== undefined ? { output: nextOutput } : {}),
        activity: buildToolActivity('in-progress', existingToolName),
      }
    } else {
      updatedItem = {
        ...(existing ?? {}),
        id: resolvedId,
        kind: itemKind,
        text: `${existing?.text ?? ''}${event.delta}`,
        streaming: true,
        status: 'in-progress',
      }
    }

    if (itemIdx !== -1) items[itemIdx] = updatedItem
    else items.push(updatedItem)

    turns[turnIdx] = {
      ...turn,
      state: 'in-progress',
      items,
    }
    return finalizeProjectionTurns(base, turns)
  }

  if (event.kind === 'item') {
    const itemKind = mapItemTypeToKind(event.itemType, event.role)
    let turnIdx = findOrCreateTurnIndex(turns, {
      turnId: event.turnId,
      sessionId: event.sessionId,
      ts: event.ts,
      initialState: 'in-progress',
      createIfMissing: false,
    })
    if (turnIdx === -1) {
      // Do not append a duplicate turn for a late terminal message item already present
      // in the latest reconciled turn (e.g. under a synthetic raw-transcript turn ID).
      if (
        (itemKind === 'assistant-message' || itemKind === 'user-message')
        && event.status !== 'in-progress'
        && turnHasMatchingMessageText(turns.at(-1), itemKind, event.text)
      ) {
        return chat ? base : undefined
      }
      turnIdx = findOrCreateTurnIndex(turns, {
        turnId: event.turnId,
        sessionId: event.sessionId,
        ts: event.ts,
        initialState: event.status === 'in-progress' ? 'in-progress' : 'completed',
        createIfMissing: true,
      })
    }
    const turn = turns[turnIdx]!
    const items = [...(turn.items as readonly StreamingTaskContentItem[])]
    const itemIdx = findTargetItemIndex(items, event.itemId, itemKind, event.text)
    const existing = itemIdx !== -1 ? items[itemIdx] : undefined
    const resolvedItemKind =
      event.role === undefined && event.itemType === 'message' && existing?.kind === 'user-message'
        ? 'user-message'
        : itemKind
    const effectiveToolName = event.toolName ?? readExistingToolName(existing)
    const nextText = event.text !== undefined
      ? (event.text.length > 0 || !existing?.text ? event.text : existing.text)
      : existing?.text

    const updatedItem: StreamingTaskContentItem = {
      ...(existing ?? {}),
      id: event.itemId,
      kind: resolvedItemKind,
      ...(nextText !== undefined ? { text: nextText } : {}),
      streaming: event.status === 'in-progress',
      status: event.status,
      ...(effectiveToolName ? { toolName: effectiveToolName } : {}),
      ...(resolvedItemKind === 'tool' ? { activity: buildToolActivity(event.status, effectiveToolName) } : {}),
    }

    if (itemIdx !== -1) items[itemIdx] = updatedItem
    else items.push(updatedItem)

    turns[turnIdx] = {
      ...turn,
      state: event.status === 'in-progress' ? 'in-progress' : turn.state,
      items,
    }
    return finalizeProjectionTurns(base, turns)
  }

  // event.kind === 'turn'
  const mappedState = mapTurnStatusToState(event.status)
  const isTerminal = isTerminalTurnStatus(event.status)
  const turnIdx = findOrCreateTurnIndex(turns, {
    turnId: event.turnId,
    sessionId: event.sessionId,
    ts: event.ts,
    initialState: mappedState,
    createIfMissing: !isTerminal,
  })
  if (turnIdx === -1) {
    return chat ? base : undefined
  }
  const turn = turns[turnIdx]!
  if (event.status === 'idle' && turn.state !== 'in-progress') {
    return base
  }
  const nextItems = isTerminal
    ? finalizeStreamingItems(
      turn.items as readonly StreamingTaskContentItem[],
      event.status === 'failed' ? 'failed' : 'completed',
    )
    : turn.items
  turns[turnIdx] = {
    ...turn,
    state: mappedState,
    items: nextItems,
  }
  return finalizeProjectionTurns(base, turns)
}

function readItemInputAssociationId(item: CordisXTaskContentItem): string | undefined {
  if (item.kind !== 'user-message') return undefined
  const raw = Reflect.get(item, 'inputAssociation')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  if (rec.contract !== 'cordisx.platform-history-input-association/v1' || rec.schemaVersion !== 1) return undefined
  return typeof rec.inputId === 'string' && rec.inputId.trim() ? rec.inputId : undefined
}

function findMatchingIncomingItemIndex(
  nextItems: readonly StreamingTaskContentItem[],
  prevItem: StreamingTaskContentItem,
  claimed: ReadonlySet<number>,
): number {
  for (let i = 0; i < nextItems.length; i += 1) {
    if (!claimed.has(i) && nextItems[i]!.id === prevItem.id) return i
  }
  for (let i = 0; i < nextItems.length; i += 1) {
    if (claimed.has(i)) continue
    const nextItem = nextItems[i]!
    if (nextItem.kind === prevItem.kind && isResponseItemIdSwap(nextItem.id, prevItem.id)) return i
  }
  if (prevItem.kind === 'user-message') {
    const prevInputId = readItemInputAssociationId(prevItem)
    if (prevInputId) {
      for (let i = 0; i < nextItems.length; i += 1) {
        if (claimed.has(i)) continue
        const nextInputId = readItemInputAssociationId(nextItems[i]!)
        if (nextInputId && nextInputId === prevInputId) return i
      }
    }
    const prevNorm = normalizeMessageText('user-message', prevItem.text)
    if (prevNorm) {
      for (let i = 0; i < nextItems.length; i += 1) {
        if (claimed.has(i)) continue
        const nextItem = nextItems[i]!
        if (nextItem.kind !== 'user-message') continue
        if (normalizeMessageText('user-message', nextItem.text) === prevNorm) return i
      }
    }
    return -1
  }
  if (prevItem.kind === 'assistant-message') {
    const prevNorm = normalizeMessageText('assistant-message', prevItem.text)
    if (!prevNorm) return -1
    for (let i = 0; i < nextItems.length; i += 1) {
      if (claimed.has(i)) continue
      const nextItem = nextItems[i]!
      if (nextItem.kind !== 'assistant-message') continue
      if (normalizeMessageText('assistant-message', nextItem.text) === prevNorm) return i
    }
    for (let i = 0; i < nextItems.length; i += 1) {
      if (claimed.has(i)) continue
      const nextItem = nextItems[i]!
      if (nextItem.kind !== 'assistant-message') continue
      const nextNorm = normalizeMessageText('assistant-message', nextItem.text)
      if (nextNorm && (nextNorm.startsWith(prevNorm) || nextNorm.includes(prevNorm) || prevNorm.startsWith(nextNorm))) {
        return i
      }
    }
  }
  return -1
}

/**
 * Preserve ahead-of-read SSE overlay items (such as a newly steered `user-message`,
 * live tool calls, or longer streaming text) when a lagging authoritative `tasks.read`
 * arrives for an `in-progress` turn. Returns `undefined` once `nextChat` has caught up
 * or when turns are terminal so authoritative state wins cleanly.
 */
export function rebaseStreamOverlayOntoChat<T extends CordisXSessionProjection>(
  overlayProjection: T,
  nextChat: T,
): T | undefined {
  if (
    overlayProjection.ref.providerId !== nextChat.ref.providerId
    || overlayProjection.ref.remoteSessionId !== nextChat.ref.remoteSessionId
  ) {
    return undefined
  }
  if (nextChat.turns.length === 0 || overlayProjection.turns.length === 0) return undefined

  let anyTurnChanged = false
  const mergedTurns = nextChat.turns.map((nextTurn, turnIdx) => {
    if (nextTurn.state !== 'in-progress') return nextTurn
    let prevTurn = overlayProjection.turns.find(turn => turn.id === nextTurn.id)
    if (!prevTurn && turnIdx === nextChat.turns.length - 1) {
      const prevLast = overlayProjection.turns.at(-1)
      if (prevLast && prevLast.state === 'in-progress' && isSyntheticTurnId(prevLast.id)) {
        prevTurn = prevLast
      }
    }
    if (!prevTurn || prevTurn.items.length === 0) return nextTurn

    const nextItems = nextTurn.items as readonly StreamingTaskContentItem[]
    const prevItems = prevTurn.items as readonly StreamingTaskContentItem[]
    const claimed = new Set<number>()
    const mergedNextItems = [...nextItems]
    const unmatchedByAnchor = new Map<number | null, StreamingTaskContentItem[]>()
    let lastMatchedNextIdx: number | null = null
    let turnChanged = false

    for (const prevItem of prevItems) {
      const matchIdx = findMatchingIncomingItemIndex(nextItems, prevItem, claimed)
      if (matchIdx !== -1) {
        claimed.add(matchIdx)
        lastMatchedNextIdx = matchIdx
        const nextItem = mergedNextItems[matchIdx]!
        if (
          (prevItem.kind === 'assistant-message' || prevItem.kind === 'reasoning')
          && typeof prevItem.text === 'string'
          && prevItem.text.length > (nextItem.text?.length ?? 0)
        ) {
          mergedNextItems[matchIdx] = {
            ...nextItem,
            text: prevItem.text,
            ...(prevItem.streaming !== undefined ? { streaming: prevItem.streaming } : {}),
          }
          turnChanged = true
        }
        continue
      }
      const bucket = unmatchedByAnchor.get(lastMatchedNextIdx)
      if (bucket) bucket.push(prevItem)
      else unmatchedByAnchor.set(lastMatchedNextIdx, [prevItem])
      turnChanged = true
    }

    if (!turnChanged) return nextTurn
    const combinedItems: StreamingTaskContentItem[] = []
    for (let i = 0; i < mergedNextItems.length; i += 1) {
      combinedItems.push(mergedNextItems[i]!)
      const trailing = unmatchedByAnchor.get(i)
      if (trailing) combinedItems.push(...trailing)
    }
    const unanchored = unmatchedByAnchor.get(null)
    if (unanchored) combinedItems.push(...unanchored)

    anyTurnChanged = true
    return { ...nextTurn, items: combinedItems }
  })

  if (!anyTurnChanged) return undefined
  return finalizeProjectionTurns(nextChat, mergedTurns)
}

/**
 * Pure helper to apply a live `session-status` WebSocket event onto the sidebar session list
 * without requiring full-list polling.
 */
export function applySessionStatusEventToList(
  sessions: readonly CordisXSessionSummary[],
  event: CordisXSessionStatusStreamEvent,
): readonly CordisXSessionSummary[] {
  const index = sessions.findIndex(
    s => s.ref.providerId === event.providerId && s.ref.remoteSessionId === event.sessionId,
  )
  if (index === -1) return sessions
  const current = sessions[index]!
  if (current.state === 'archived' || current.state === 'deleted') return sessions

  const rec = current as unknown as Record<string, unknown>
  const isRunning = event.status === 'running' || event.status === 'awaiting-approval'
  const isWaiting = event.status === 'awaiting-approval'
  const nextRunState = event.status
  const nextLastTurnState = isRunning
    ? 'in-progress'
    : event.status === 'error'
    ? 'failed'
    : 'completed'

  let nextUpdatedAt = current.updatedAt
  if (Number.isFinite(event.updatedAt) && event.updatedAt > 0) {
    const incomingIso = new Date(event.updatedAt).toISOString()
    const currentMs = current.updatedAt ? Date.parse(current.updatedAt) : Number.NaN
    if (!Number.isFinite(currentMs) || event.updatedAt >= currentMs) {
      nextUpdatedAt = incomingIso
    }
  }

  if (
    rec.runState === nextRunState
    && rec.activeTurn === isRunning
    && rec.isRunning === isRunning
    && rec.running === isRunning
    && rec.pendingApproval === isWaiting
    && rec.waitingForApproval === isWaiting
    && rec.hasPendingApproval === isWaiting
    && rec.lastTurnState === nextLastTurnState
    && current.updatedAt === nextUpdatedAt
  ) {
    return sessions
  }

  const updated = {
    ...current,
    ...(nextUpdatedAt ? { updatedAt: nextUpdatedAt } : {}),
    runState: nextRunState,
    activeTurn: isRunning,
    isRunning,
    running: isRunning,
    pendingApproval: isWaiting,
    waitingForApproval: isWaiting,
    hasPendingApproval: isWaiting,
    lastTurnState: nextLastTurnState,
  } as CordisXSessionSummary

  const next = [...sessions]
  next[index] = updated
  return next
}

/**
 * Optimistically apply a live `sessions-changed` WebSocket event onto the sidebar session list
 * (instant title updates or archive/delete removal) before background catalog reconciliation.
 */
export function applySessionsChangedEventToList(
  sessions: readonly CordisXSessionSummary[],
  event: CordisXSessionsChangedStreamEvent,
): readonly CordisXSessionSummary[] {
  const index = sessions.findIndex(
    s => s.ref.providerId === event.providerId && s.ref.remoteSessionId === event.sessionId,
  )
  if (index === -1) return sessions
  if (event.reason === 'archived' || event.reason === 'deleted') {
    return sessions.filter((_, i) => i !== index)
  }
  if (event.reason === 'updated' && typeof event.title === 'string' && event.title.trim().length > 0) {
    const current = sessions[index]!
    const nextTitle = event.title.trim()
    let nextUpdatedAt = current.updatedAt
    if (Number.isFinite(event.updatedAt) && event.updatedAt > 0) {
      const incomingIso = new Date(event.updatedAt).toISOString()
      const currentMs = current.updatedAt ? Date.parse(current.updatedAt) : Number.NaN
      if (!Number.isFinite(currentMs) || event.updatedAt >= currentMs) {
        nextUpdatedAt = incomingIso
      }
    }
    if (current.title === nextTitle && current.updatedAt === nextUpdatedAt) return sessions
    const next = [...sessions]
    next[index] = {
      ...current,
      title: nextTitle,
      ...(nextUpdatedAt ? { updatedAt: nextUpdatedAt } : {}),
    }
    return next
  }
  return sessions
}
