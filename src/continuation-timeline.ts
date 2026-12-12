import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import type { LinkedContinuationEdge } from './continuation-chain.js'
import {
  classifyContinuationScope,
  continuationEventId,
  parseHostContinuationEvents,
  type ResolvedContinuationView,
  type ResolvedEndpointDisplay,
  resolveSessionContinuationView,
  type SessionContinuationEvent,
  type UnifiedTimelineEntry,
} from './continuation-history.js'
import type { SelectableChatMessage } from './message-batch-export.js'
import { buildSessionTimeline } from './message-interactions.js'
import { readNativeSessionMetadata, readTaskPaginated } from './native-session-metadata.js'
import { findTargetForModel, type RuntimeTarget } from './runtime-targets.js'
import { CHAT_TURNS_PAGE_LIMIT, writeCachedSessionProjection } from './session-cache.js'
import { key, normalizeSessionRef, Notebook, type PersistedSessionRef, type Ref, same } from './session.js'
import type { ConversationsToolRenderersService } from './tool-renderers.js'
import type { TurnFoldingRule } from './turn-folding-rules.js'
import { buildSessionChannelContext, type FoldedTurnSegment, foldFinishedTurnSegments } from './turn-process-folding.js'
import { type ResolvedTurnCodexUserItem, resolveTurnCodexStructuredItems } from './codex-structured-comments.js'
import {
  buildTurnMultiSelectSlots,
  collectSelectableChatMessages,
  computeMultiSelectJoinMap,
  type MultiSelectJoinState,
  type MultiSelectRenderedSlot,
} from './use-message-multiselect.js'

export const MAX_STITCHED_ANCESTOR_HOPS = 10

export type LoadedAncestorHop = {
  readonly ref: PersistedSessionRef
  readonly chat: CordisXSessionProjection
  readonly view: ResolvedContinuationView
  /** The incoming linked event on the immediate child segment connecting this ancestor -> child. */
  readonly transitionToChild: SessionContinuationEvent
}

export type StitchedContinuationSegment = {
  readonly segmentKey: string
  readonly chat: CordisXSessionProjection
  readonly isHead: boolean
  readonly leadingEvents: readonly SessionContinuationEvent[]
  readonly transitionToNext?: SessionContinuationEvent
  readonly trailingEvents: readonly SessionContinuationEvent[]
}

/**
 * Segment-scoped turn key: head turns keep their exact native `turnId` for full compatibility
 * with trace inspection and single-session timelines; ancestor turns are scoped by session ref
 * so turn IDs can never collide across stitched runtimes/sessions.
 */
export function scopedSegmentTurnKey(ref: Ref, turnId: string, isHead: boolean): string {
  if (isHead) return turnId
  return `ancestor::${encodeURIComponent(ref.providerId)}::${encodeURIComponent(ref.remoteSessionId)}::turn::${turnId}`
}

/**
 * Segment-scoped message item key: head items keep their exact native `itemId`; ancestor items
 * are scoped by session ref so multi-select, selection capture, and React keys never collide.
 */
export function scopedSegmentItemKey(ref: Ref, itemId: string, isHead: boolean): string {
  if (isHead) return itemId
  return `ancestor::${encodeURIComponent(ref.providerId)}::${encodeURIComponent(ref.remoteSessionId)}::item::${itemId}`
}

function endpointFromLoadedProjection(
  chat: CordisXSessionProjection,
  runtimeTargets: readonly RuntimeTarget[],
): ResolvedEndpointDisplay {
  const target = findTargetForModel(runtimeTargets, chat.model, chat.hostId)
  const native = readNativeSessionMetadata(chat)
  const runtimeId = target?.runtimeId ?? native.runtimeId
  const runtimeLabel = target?.runtimeLabel ?? native.runtimeLabel ?? runtimeId
  const serviceId = target?.serviceId ?? chat.model.providerId
  const serviceLabel = target?.serviceLabel ?? serviceId
  return {
    ref: normalizeSessionRef(chat.ref),
    ...(runtimeId ? { runtimeId } : {}),
    ...(runtimeLabel ? { runtimeLabel } : {}),
    ...(serviceId ? { serviceId } : {}),
    ...(serviceLabel ? { serviceLabel } : {}),
    modelId: chat.model.modelId,
    ...(target?.model.label ? { modelLabel: target.model.label } : {}),
  }
}

function mergeEndpointDisplay(
  existing: ResolvedEndpointDisplay | undefined,
  fallback: ResolvedEndpointDisplay,
): ResolvedEndpointDisplay {
  if (!existing) return fallback
  return {
    ...(existing.ref ?? fallback.ref ? { ref: existing.ref ?? fallback.ref } : {}),
    ...(existing.runtimeId ?? fallback.runtimeId ? { runtimeId: existing.runtimeId ?? fallback.runtimeId } : {}),
    ...(existing.runtimeLabel ?? fallback.runtimeLabel
      ? { runtimeLabel: existing.runtimeLabel ?? fallback.runtimeLabel }
      : {}),
    ...(existing.serviceId ?? fallback.serviceId ? { serviceId: existing.serviceId ?? fallback.serviceId } : {}),
    ...(existing.serviceLabel ?? fallback.serviceLabel
      ? { serviceLabel: existing.serviceLabel ?? fallback.serviceLabel }
      : {}),
    ...(existing.modelId ?? fallback.modelId ? { modelId: existing.modelId ?? fallback.modelId } : {}),
    ...(existing.modelLabel ?? fallback.modelLabel
      ? { modelLabel: existing.modelLabel ?? fallback.modelLabel }
      : {}),
  }
}

/**
 * Enrich a stitched divider's source/destination display endpoints from the already-loaded
 * source & destination projections when local notebook labels are absent (e.g. cross-device view).
 * Never reveals hidden peers (`peerVisible === false`).
 */
export function enrichStitchedTransitionEvent(
  event: SessionContinuationEvent,
  sourceChat: CordisXSessionProjection,
  destinationChat: CordisXSessionProjection,
  runtimeTargets: readonly RuntimeTarget[],
): SessionContinuationEvent {
  if (!event.peerVisible) return event
  const sourceFallback = endpointFromLoadedProjection(sourceChat, runtimeTargets)
  const destinationFallback = endpointFromLoadedProjection(destinationChat, runtimeTargets)
  const sourceEndpoint = mergeEndpointDisplay(event.sourceEndpoint, sourceFallback)
  const destinationEndpoint = mergeEndpointDisplay(event.destinationEndpoint, destinationFallback)
  const scope = event.mode === 'fork'
    ? 'general'
    : classifyContinuationScope(sourceEndpoint, destinationEndpoint)
  return {
    ...event,
    scope,
    sourceEndpoint,
    destinationEndpoint,
    peerDisplay: event.direction === 'outgoing' ? destinationEndpoint : sourceEndpoint,
  }
}

/**
 * Build chronological display segments `[A, B, C]` from loaded linked ancestors (oldest -> newest)
 * and the current head session `C`, avoiding duplicate continuation dividers while preserving
 * fork events and dividers for any unreachable earlier ancestors.
 */
export function buildStitchedContinuationSegments(input: {
  readonly headChat: CordisXSessionProjection | undefined
  readonly headView: ResolvedContinuationView
  readonly ancestors?: readonly LoadedAncestorHop[]
  readonly runtimeTargets?: readonly RuntimeTarget[]
}): readonly StitchedContinuationSegment[] {
  const { headChat, headView, ancestors = [], runtimeTargets = [] } = input
  if (!headChat) return []

  if (ancestors.length === 0) {
    return [{
      segmentKey: key(headChat.ref),
      chat: headChat,
      isHead: true,
      leadingEvents: headView.leading,
      trailingEvents: headView.trailing,
    }]
  }

  const segments: StitchedContinuationSegment[] = []
  for (let i = 0; i < ancestors.length; i += 1) {
    const hop = ancestors[i]!
    const prevHop = i > 0 ? ancestors[i - 1] : undefined
    const nextChat = i + 1 < ancestors.length ? ancestors[i + 1]!.chat : headChat
    const leadingEvents = prevHop
      ? hop.view.leading.filter(ev => ev.eventId !== prevHop.transitionToChild.eventId)
      : hop.view.leading
    const transitionToNext = enrichStitchedTransitionEvent(
      hop.transitionToChild,
      hop.chat,
      nextChat,
      runtimeTargets,
    )
    segments.push({
      segmentKey: key(hop.chat.ref),
      chat: hop.chat,
      isHead: false,
      leadingEvents,
      transitionToNext,
      trailingEvents: [],
    })
  }

  const lastHop = ancestors[ancestors.length - 1]!
  const headLeading = headView.leading.filter(ev => ev.eventId !== lastHop.transitionToChild.eventId)
  segments.push({
    segmentKey: key(headChat.ref),
    chat: headChat,
    isHead: true,
    leadingEvents: headLeading,
    trailingEvents: headView.trailing,
  })

  return segments
}

/**
 * Build the unified timeline rail entries across all stitched continuation segments in exact
 * chronological order (`[A turns] -> [A → B] -> [B turns] -> [B → C] -> [C turns]`) with unique
 * segment-scoped turn keys.
 */
export function buildStitchedSessionTimeline(
  segments: readonly StitchedContinuationSegment[],
): readonly UnifiedTimelineEntry[] {
  if (segments.length === 0) return []
  const result: UnifiedTimelineEntry[] = []
  let turnIndex = 1

  for (const segment of segments) {
    for (const event of segment.leadingEvents) {
      result.push({ kind: 'continuation', entryId: event.eventId, event })
    }
    const turnEntries = buildSessionTimeline(segment.chat)
    for (const turn of turnEntries) {
      const entryId = scopedSegmentTurnKey(segment.chat.ref, turn.turnId, segment.isHead)
      result.push({
        kind: 'turn',
        ...turn,
        index: turnIndex,
        entryId,
      })
      turnIndex += 1
    }
    if (segment.transitionToNext) {
      result.push({
        kind: 'continuation',
        entryId: segment.transitionToNext.eventId,
        event: segment.transitionToNext,
      })
    }
    for (const event of segment.trailingEvents) {
      result.push({ kind: 'continuation', entryId: event.eventId, event })
    }
  }

  return result
}

/**
 * Collect selectable messages across all stitched segments in rendered chronological order,
 * scoping ancestor item/turn IDs so multi-select and Shift+Click ranges never collide.
 */
export function collectSelectableStitchedMessages(
  segments: readonly StitchedContinuationSegment[],
  options?: {
    readonly foldingRules?: readonly TurnFoldingRule[]
    readonly mcpAppItemIds?: ReadonlySet<string>
  },
): readonly SelectableChatMessage[] {
  if (segments.length === 0) return []
  const all: SelectableChatMessage[] = []
  let globalTurnOffset = 0

  for (const segment of segments) {
    const segMessages = collectSelectableChatMessages(segment.chat, {
      foldingRules: options?.foldingRules,
      mcpAppItemIds: segment.isHead ? options?.mcpAppItemIds : undefined,
      modelLabel: segment.chat.model.modelId,
    })
    for (const msg of segMessages) {
      all.push({
        ...msg,
        id: scopedSegmentItemKey(segment.chat.ref, msg.id, segment.isHead),
        turnId: scopedSegmentTurnKey(segment.chat.ref, msg.turnId, segment.isHead),
        turnIndex: globalTurnOffset + msg.turnIndex,
      })
    }
    globalTurnOffset += segment.chat.turns.length
  }

  return all
}

export type PreparedStitchedTurn = {
  readonly turn: CordisXSessionProjection['turns'][number]
  readonly scopedTurnId: string
  readonly showFooter: boolean
  readonly segments: readonly FoldedTurnSegment[]
  readonly codexUserViews: ReadonlyMap<string, ResolvedTurnCodexUserItem>
}

export type PreparedStitchedSegment = {
  readonly segment: StitchedContinuationSegment
  readonly turns: readonly PreparedStitchedTurn[]
}

/**
 * Prepare all stitched continuation segments for rendering and compute multi-select join edges
 * across segment boundaries (inserting visual barriers at every continuation divider).
 */
export function prepareStitchedTurnsWithMultiSelect(input: {
  readonly segments: readonly StitchedContinuationSegment[]
  readonly foldingRules?: readonly TurnFoldingRule[]
  readonly headMcpAppItemIds?: ReadonlySet<string>
  readonly toolRenderers?: ConversationsToolRenderersService
  readonly pluginHydrationPending?: boolean
  readonly multiSelectActive: boolean
  readonly selectedIds?: ReadonlySet<string>
}): {
  readonly preparedSegments: readonly PreparedStitchedSegment[]
  readonly multiSelectJoinMap: ReadonlyMap<string, MultiSelectJoinState> | undefined
  readonly hasAnyContent: boolean
} {
  const {
    segments,
    foldingRules,
    headMcpAppItemIds,
    toolRenderers,
    pluginHydrationPending = false,
    multiSelectActive,
    selectedIds,
  } = input
  const preparedSegments: PreparedStitchedSegment[] = []
  const allTurnSlots: (readonly MultiSelectRenderedSlot[])[] = []
  let hasAnyContent = false

  for (const segment of segments) {
    if (segment.leadingEvents.length > 0) {
      hasAnyContent = true
      if (multiSelectActive) allTurnSlots.push([{ kind: 'barrier' }])
    }
    const mcpIds = segment.isHead ? headMcpAppItemIds : undefined
    const sessionChannel = buildSessionChannelContext(segment.chat.turns)
    const turns: PreparedStitchedTurn[] = segment.chat.turns.map(turn => {
      const folded = foldFinishedTurnSegments(
        turn.items,
        turn.state,
        foldingRules,
        mcpIds,
        turn,
        toolRenderers,
        sessionChannel,
        pluginHydrationPending,
      )
      const codexUserViews = resolveTurnCodexStructuredItems(turn.items)
      const showFooter = turn.state !== 'completed'
      if (multiSelectActive) {
        const rawSlots = buildTurnMultiSelectSlots(folded, codexUserViews, showFooter)
        const scopedSlots = segment.isHead
          ? rawSlots
          : rawSlots.map(slot =>
            slot.kind === 'selectable'
              ? { kind: 'selectable' as const, id: scopedSegmentItemKey(segment.chat.ref, slot.id, false) }
              : slot
          )
        allTurnSlots.push(scopedSlots)
      }
      return {
        turn,
        scopedTurnId: scopedSegmentTurnKey(segment.chat.ref, turn.id, segment.isHead),
        showFooter,
        segments: folded,
        codexUserViews,
      }
    })
    if (turns.length > 0) hasAnyContent = true
    if (segment.transitionToNext) {
      hasAnyContent = true
      if (multiSelectActive) allTurnSlots.push([{ kind: 'barrier' }])
    }
    if (segment.trailingEvents.length > 0) {
      hasAnyContent = true
      if (multiSelectActive) allTurnSlots.push([{ kind: 'barrier' }])
    }
    preparedSegments.push({ segment, turns })
  }

  const multiSelectJoinMap = multiSelectActive && selectedIds && selectedIds.size >= 2
    ? computeMultiSelectJoinMap(allTurnSlots, selectedIds)
    : undefined

  return { preparedSegments, multiSelectJoinMap, hasAnyContent }
}

/** Sync active timeline entry from scroll container via O(log N) binary search across turns and dividers. */
export function syncActiveTimelineEntry(
  container: HTMLDivElement,
  onActiveEntryChange?: (entryId: string | undefined) => void,
): void {
  if (!onActiveEntryChange) return
  const items = Array.from(container.querySelectorAll<HTMLElement>('[data-turn-id], [data-continuation-id]'))
  if (items.length === 0) {
    onActiveEntryChange(undefined)
    return
  }
  const atBottom = container.scrollHeight > container.clientHeight + 8
    && container.scrollHeight - container.scrollTop - container.clientHeight <= 8
  if (atBottom) {
    const last = items.at(-1)
    onActiveEntryChange(last?.dataset.turnId ?? last?.dataset.continuationId)
    return
  }
  const containerTop = container.getBoundingClientRect().top
  let lo = 0
  let hi = items.length - 1
  let bestIdx = 0
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const top = items[mid]!.getBoundingClientRect().top - containerTop
    if (top <= 72) {
      bestIdx = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  const bestEl = items[bestIdx]
  onActiveEntryChange(bestEl?.dataset.turnId ?? bestEl?.dataset.continuationId)
}

function findIncomingLinkedParent(input: {
  readonly chat: CordisXSessionProjection
  readonly view: ResolvedContinuationView
  readonly catalogSessions: readonly CordisXSessionSummary[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly knownLinks?: readonly LinkedContinuationEdge[]
}): { readonly peerRef: PersistedSessionRef; readonly event: SessionContinuationEvent } | undefined {
  const { chat, view, catalogSessions, runtimeTargets, knownLinks = [] } = input
  for (let i = view.leading.length - 1; i >= 0; i -= 1) {
    const ev = view.leading[i]!
    if (ev.mode === 'linked' && ev.peerVisible && ev.peerRef && !same(ev.peerRef, chat.ref)) {
      return { peerRef: normalizeSessionRef(ev.peerRef), event: ev }
    }
  }

  // If Host explicitly provided a continuationEvents projection (even empty/malformed), do NOT override with local fallback.
  const hasHostProjection = Object.hasOwn(chat, 'continuationEvents')
    && Reflect.get(chat, 'continuationEvents') !== undefined
  if (hasHostProjection) return undefined

  // Check Host-projected summary continuationEvents (if present on catalog summary for this session).
  const selfSummary = catalogSessions.find(s => same(s.ref, chat.ref))
  const summaryHostEvents = selfSummary ? parseHostContinuationEvents(selfSummary) : undefined
  if (summaryHostEvents) {
    for (let i = summaryHostEvents.events.length - 1; i >= 0; i -= 1) {
      const ev = summaryHostEvents.events[i]!
      if (ev.direction === 'incoming' && ev.mode === 'linked' && ev.peer && !same(ev.peer, chat.ref)) {
        const peerRef = normalizeSessionRef(ev.peer)
        const synthetic: SessionContinuationEvent = {
          eventId: continuationEventId('incoming', ev.operationId),
          operationId: ev.operationId,
          sourceKind: 'host',
          direction: 'incoming',
          mode: 'linked',
          scope: 'general',
          occurredAt: ev.occurredAt,
          peerRef,
          peerVisible: true,
          sourceEndpoint: { ref: peerRef },
          destinationEndpoint: endpointFromLoadedProjection(chat, runtimeTargets),
          peerDisplay: { ref: peerRef },
          ...(ev.targetModel ? { targetModel: ev.targetModel } : {}),
        }
        return { peerRef, event: synthetic }
      }
    }
    return undefined
  }

  // Legacy Host fallback: use knownLinks strictly gated on authorized catalog presence.
  for (let i = knownLinks.length - 1; i >= 0; i -= 1) {
    const edge = knownLinks[i]!
    if (!same(edge.destination, chat.ref) || same(edge.source, chat.ref)) continue
    const peerInCatalog = catalogSessions.some(s => same(s.ref, edge.source))
    if (!peerInCatalog) continue
    const peerRef = normalizeSessionRef(edge.source)
    const opId = edge.operationId ?? `known:${key(peerRef)}=>${key(chat.ref)}`
    const synthetic: SessionContinuationEvent = {
      eventId: continuationEventId('incoming', opId),
      operationId: opId,
      sourceKind: 'local-fallback',
      direction: 'incoming',
      mode: 'linked',
      scope: 'general',
      ...(edge.occurredAt ? { occurredAt: edge.occurredAt } : {}),
      peerRef,
      peerVisible: true,
      sourceEndpoint: { ref: peerRef },
      destinationEndpoint: endpointFromLoadedProjection(chat, runtimeTargets),
      peerDisplay: { ref: peerRef },
    }
    return { peerRef, event: synthetic }
  }

  return undefined
}

/**
 * Walk backwards along `mode === 'linked'` incoming ancestors up to `maxHops` (cycle-safe),
 * loading each ancestor via the existing authorized `tasks.read` path.
 * Never throws on unreadable/missing/deleted ancestors: fails gracefully and preserves
 * whatever reachable suffix was loaded (or returns `[]` so the head still renders its divider).
 */
export async function loadLinkedContinuationAncestors(input: {
  readonly headChat: CordisXSessionProjection
  readonly headView: ResolvedContinuationView
  readonly platform: CordisXPlatform
  readonly documents?: Context['documents']
  readonly hostId?: string
  readonly catalogSessions: readonly CordisXSessionSummary[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly knownLinks?: readonly LinkedContinuationEdge[]
  readonly maxHops?: number
  readonly isCancelled?: () => boolean
  readonly onProgress?: (ancestorsChronological: readonly LoadedAncestorHop[]) => void
}): Promise<readonly LoadedAncestorHop[] | undefined> {
  const {
    headChat,
    headView,
    platform,
    documents,
    hostId,
    catalogSessions,
    runtimeTargets,
    knownLinks = [],
    maxHops = MAX_STITCHED_ANCESTOR_HOPS,
    isCancelled,
    onProgress,
  } = input

  const caps = platform.status().supportedCapabilities
  if (!caps.includes('tasks.content.read')) return []

  const boundedMaxHops = Math.max(0, Math.min(maxHops, MAX_STITCHED_ANCESTOR_HOPS))
  const visited = new Set<string>([key(headChat.ref)])
  const collectedNewestFirst: LoadedAncestorHop[] = []
  let currentChat = headChat
  let currentView = headView

  for (let hop = 0; hop < boundedMaxHops; hop += 1) {
    if (isCancelled?.()) return undefined
    const parent = findIncomingLinkedParent({
      chat: currentChat,
      view: currentView,
      catalogSessions,
      runtimeTargets,
      knownLinks,
    })
    if (!parent) break
    const parentKey = key(parent.peerRef)
    if (visited.has(parentKey)) break
    visited.add(parentKey)

    let loadedChat: CordisXSessionProjection | undefined
    try {
      const result = await readTaskPaginated(platform, {
        session: parent.peerRef,
        limit: CHAT_TURNS_PAGE_LIMIT,
      })
      if (isCancelled?.()) return undefined
      if (!result.ok || !same(parent.peerRef, result.value.ref)) {
        break
      }
      loadedChat = result.value
      if (hostId) writeCachedSessionProjection(hostId, result.value)
    } catch {
      // Unreadable/missing/deleted ancestor: fail gracefully without surfacing chrome banners.
      break
    }

    let ancestorBook: Notebook | undefined
    if (documents) {
      try {
        ancestorBook = await Notebook.open(documents, parent.peerRef)
      } catch {
        ancestorBook = undefined
      }
      if (isCancelled?.()) return undefined
    }

    const ancestorView = resolveSessionContinuationView({
      chat: loadedChat,
      book: ancestorBook,
      catalogSessions,
      runtimeTargets,
    })

    collectedNewestFirst.push({
      ref: normalizeSessionRef(loadedChat.ref),
      chat: loadedChat,
      view: ancestorView,
      transitionToChild: parent.event,
    })

    onProgress?.([...collectedNewestFirst].reverse())
    currentChat = loadedChat
    currentView = ancestorView
  }

  return [...collectedNewestFirst].reverse()
}
