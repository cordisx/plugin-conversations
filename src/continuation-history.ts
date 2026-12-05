import type { CordisXPlatform, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { buildSessionTimeline, type SessionTimelineEntry } from './message-interactions.js'
import { findTargetForModel, type RuntimeTarget } from './runtime-targets.js'
import {
  type ContinuationEndpointInfo,
  type ContinuationHistoryCategory,
  continuationLinkIs,
  type ContinuationLinkRecord,
  type ContinuationLinkScope,
  type ContinuationRecord,
  normalizeSessionRef,
  type Notebook,
  type PersistedSessionRef,
  type Ref,
  same,
} from './session.js'

export const CONTINUATION_EVENTS_CONTRACT_V1 = 'cordisx.platform-continuation-events/v1' as const
export const CONTINUATION_EVENTS_SCHEMA_VERSION_V1 = 1 as const
const MAX_HOST_EVENTS = 64
const MAX_NOTEBOOK_LINKS = 64
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u

export type ContinuationEventDirection = 'outgoing' | 'incoming'
export type ContinuationEventMode = 'linked' | 'fork'

export type HostContinuationEventV1 = {
  readonly operationId: string
  readonly occurredAt: string
  readonly direction: ContinuationEventDirection
  readonly mode: ContinuationEventMode
  readonly peer?: PersistedSessionRef
  readonly targetModel?: { readonly providerId: string; readonly modelId: string }
}

export type ParsedHostContinuationEventsV1 = {
  readonly contract: typeof CONTINUATION_EVENTS_CONTRACT_V1
  readonly schemaVersion: typeof CONTINUATION_EVENTS_SCHEMA_VERSION_V1
  readonly events: readonly HostContinuationEventV1[]
  readonly truncated: boolean
}

export type ResolvedEndpointDisplay = {
  readonly ref?: PersistedSessionRef
  readonly runtimeId?: string
  readonly runtimeLabel?: string
  readonly serviceId?: string
  readonly serviceLabel?: string
  readonly modelId?: string
  readonly modelLabel?: string
}

export type SessionContinuationEvent = {
  readonly eventId: string
  readonly operationId: string
  readonly sourceKind: 'host' | 'local-fallback'
  readonly direction: ContinuationEventDirection
  readonly mode: ContinuationEventMode
  readonly scope: ContinuationLinkScope
  readonly occurredAt?: string
  readonly peerRef?: PersistedSessionRef
  readonly peerVisible: boolean
  readonly sourceEndpoint?: ResolvedEndpointDisplay
  readonly destinationEndpoint?: ResolvedEndpointDisplay
  readonly peerDisplay?: ResolvedEndpointDisplay
  readonly targetModel?: { readonly providerId: string; readonly modelId: string }
  readonly historyCategories?: readonly ContinuationHistoryCategory[]
}

export type ResolvedContinuationView = {
  readonly sourceKind: 'host' | 'local-fallback' | 'none'
  readonly truncated: boolean
  readonly leading: readonly SessionContinuationEvent[]
  readonly trailing: readonly SessionContinuationEvent[]
  readonly all: readonly SessionContinuationEvent[]
}

export type UnifiedTimelineEntry =
  | ({ readonly kind: 'turn'; readonly entryId: string } & SessionTimelineEntry)
  | {
    readonly kind: 'continuation'
    readonly entryId: string
    readonly event: SessionContinuationEvent
  }

export type NavigateLinkedPeerResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'permission-denied' | 'navigation-failed'; readonly code: string }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function nonEmpty(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}

function cleanText(value: string | undefined, fallback: string, max: number): string {
  const trimmed = value?.trim() ?? ''
  return (trimmed || fallback).slice(0, max)
}

function parseSessionRef(value: unknown): PersistedSessionRef | undefined {
  if (!isPlainRecord(value)) return undefined
  if (!Object.keys(value).every(k => k === 'providerId' || k === 'remoteSessionId')) return undefined
  if (!nonEmpty(value.providerId, 256) || !nonEmpty(value.remoteSessionId, 512)) return undefined
  return { providerId: value.providerId, remoteSessionId: value.remoteSessionId }
}

function parseModelRef(value: unknown): { readonly providerId: string; readonly modelId: string } | undefined {
  if (!isPlainRecord(value)) return undefined
  if (!Object.keys(value).every(k => k === 'providerId' || k === 'modelId')) return undefined
  if (!nonEmpty(value.providerId, 256) || !nonEmpty(value.modelId, 512)) return undefined
  return { providerId: value.providerId, modelId: value.modelId }
}

export function continuationEventId(direction: ContinuationEventDirection, operationId: string): string {
  return `continuation:${direction}:${operationId}`
}

/**
 * Strictly classify continuation scope ONLY from confirmed endpoint facts:
 * - Both `runtimeId`s confirmed and distinct -> `cross-runtime`
 * - Both `runtimeId`s confirmed equal and both `serviceId`s confirmed distinct -> `same-runtime-service`
 * - Both `runtimeId`s and `serviceId`s confirmed equal and both `modelId`s confirmed distinct -> `same-runtime-model`
 * - Otherwise (missing confirmation on either side) -> `general` (never speculate!).
 */
export function classifyContinuationScope(
  source: Pick<ResolvedEndpointDisplay, 'runtimeId' | 'serviceId' | 'modelId'> | undefined,
  destination: Pick<ResolvedEndpointDisplay, 'runtimeId' | 'serviceId' | 'modelId'> | undefined,
): ContinuationLinkScope {
  if (!source?.runtimeId || !destination?.runtimeId) return 'general'
  if (source.runtimeId !== destination.runtimeId) return 'cross-runtime'
  if (source.serviceId && destination.serviceId) {
    if (source.serviceId !== destination.serviceId) return 'same-runtime-service'
    if (source.modelId && destination.modelId && source.modelId !== destination.modelId) {
      return 'same-runtime-model'
    }
  }
  return 'general'
}

/**
 * Strictly parse Host-published `chat.continuationEvents` (`cordisx.platform-continuation-events/v1`).
 * Fails closed (`undefined`) on missing projection, unknown contract/version, or malformed entries.
 * Deduplicates by `operationId` while preserving Host's chronological order (oldest-to-newest).
 */
export function parseHostContinuationEvents(
  chat: Pick<CordisXSessionProjection, 'ref'> | unknown,
): ParsedHostContinuationEventsV1 | undefined {
  if (!chat || typeof chat !== 'object') return undefined
  const selfRef = parseSessionRef(Reflect.get(chat, 'ref'))
  const raw = Reflect.get(chat, 'continuationEvents')
  if (!isPlainRecord(raw)) return undefined
  if (
    raw.contract !== CONTINUATION_EVENTS_CONTRACT_V1
    || raw.schemaVersion !== CONTINUATION_EVENTS_SCHEMA_VERSION_V1
    || typeof raw.truncated !== 'boolean'
    || !Array.isArray(raw.events)
    || raw.events.length > MAX_HOST_EVENTS
  ) {
    return undefined
  }
  if (!Object.keys(raw).every(k => ['contract', 'schemaVersion', 'events', 'truncated'].includes(k))) {
    return undefined
  }

  const allowedEventKeys = ['operationId', 'occurredAt', 'direction', 'mode', 'peer', 'targetModel']
  const seenOps = new Set<string>()
  const events: HostContinuationEventV1[] = []
  for (const item of raw.events) {
    if (!isPlainRecord(item)) return undefined
    if (!Object.keys(item).every(k => allowedEventKeys.includes(k))) return undefined
    if (!nonEmpty(item.operationId, 128)) return undefined
    if (typeof item.occurredAt !== 'string' || item.occurredAt.length > 64 || !ISO_TIMESTAMP_RE.test(item.occurredAt)) {
      return undefined
    }
    if (item.direction !== 'outgoing' && item.direction !== 'incoming') return undefined
    if (item.mode !== 'linked' && item.mode !== 'fork') return undefined

    let peer: PersistedSessionRef | undefined
    if (item.peer !== undefined) {
      peer = parseSessionRef(item.peer)
      if (!peer) return undefined
      if (selfRef && same(peer, selfRef)) return undefined
    }

    let targetModel: { readonly providerId: string; readonly modelId: string } | undefined
    if (item.targetModel !== undefined) {
      targetModel = parseModelRef(item.targetModel)
      if (!targetModel) return undefined
    }

    if (seenOps.has(item.operationId)) continue
    seenOps.add(item.operationId)
    events.push({
      operationId: item.operationId,
      occurredAt: item.occurredAt,
      direction: item.direction,
      mode: item.mode,
      ...(peer ? { peer } : {}),
      ...(targetModel ? { targetModel } : {}),
    })
  }

  return {
    contract: CONTINUATION_EVENTS_CONTRACT_V1,
    schemaVersion: CONTINUATION_EVENTS_SCHEMA_VERSION_V1,
    events,
    truncated: raw.truncated,
  }
}

function normalizeEndpoint(endpoint: ContinuationEndpointInfo): ContinuationEndpointInfo {
  const modelLabel = endpoint.modelLabel?.trim()
  return {
    ref: normalizeSessionRef(endpoint.ref),
    runtimeId: cleanText(endpoint.runtimeId, endpoint.ref.providerId, 256),
    runtimeLabel: cleanText(endpoint.runtimeLabel, endpoint.runtimeId, 256),
    serviceId: cleanText(endpoint.serviceId, endpoint.ref.providerId, 256),
    serviceLabel: cleanText(endpoint.serviceLabel, endpoint.serviceId, 256),
    modelId: cleanText(endpoint.modelId, 'unknown', 512),
    ...(modelLabel ? { modelLabel: modelLabel.slice(0, 512) } : {}),
  }
}

export function normalizeContinuationLink(link: ContinuationLinkRecord): ContinuationLinkRecord {
  const source = normalizeEndpoint(link.source)
  const destination = normalizeEndpoint(link.destination)
  const categories = Array.from(new Set(link.historyCategories)).filter(
    (c): c is ContinuationHistoryCategory => c === 'user-text' || c === 'assistant-text',
  )
  const normalizedOccurredAt = link.occurredAt?.trim()
  return {
    operationId: link.operationId.trim().slice(0, 128),
    mode: link.mode === 'fork' ? 'fork' : 'linked',
    scope: classifyContinuationScope(source, destination),
    source,
    destination,
    historyCategories: categories.length > 0 ? categories : ['user-text', 'assistant-text'],
    ...(normalizedOccurredAt ? { occurredAt: normalizedOccurredAt.slice(0, 64) } : {}),
  }
}

/**
 * Build a minimal local record ONLY after Host returned `state: 'applied'` and verified destination.
 * Stores zero message text, draft text, credentials, arbitrary turn anchors, or client-clock timestamps.
 */
export function buildAppliedContinuationLink(input: {
  readonly record: ContinuationRecord
  readonly destChat?: CordisXSessionProjection
  readonly runtimeTargets?: readonly RuntimeTarget[]
}): ContinuationLinkRecord | undefined {
  const { record, destChat, runtimeTargets = [] } = input
  const destinationRef = destChat ? normalizeSessionRef(destChat.ref) : record.destination
  if (!destinationRef || same(record.source, destinationRef)) return undefined

  const matchedDest = findTargetForModel(runtimeTargets, record.target, record.targetHostId)
  const sourceModelId = record.sourceModelId ?? record.source.providerId
  const sourceEndpoint: ContinuationEndpointInfo = {
    ref: normalizeSessionRef(record.source),
    runtimeId: cleanText(record.sourceRuntimeId, record.source.providerId, 256),
    runtimeLabel: cleanText(record.sourceRuntimeLabel, record.sourceRuntimeId ?? record.source.providerId, 256),
    serviceId: cleanText(record.sourceServiceId, record.source.providerId, 256),
    serviceLabel: cleanText(record.sourceServiceLabel, record.sourceServiceId ?? record.source.providerId, 256),
    modelId: cleanText(sourceModelId, record.source.providerId, 512),
    ...(record.sourceModelLabel ? { modelLabel: record.sourceModelLabel.slice(0, 512) } : {}),
  }
  const destModelLabel = record.targetModelLabel ?? matchedDest?.model.label
  const destinationEndpoint: ContinuationEndpointInfo = {
    ref: normalizeSessionRef(destinationRef),
    runtimeId: cleanText(record.destinationRuntimeId, record.target.providerId, 256),
    runtimeLabel: cleanText(record.destinationRuntimeLabel, record.destinationRuntimeId, 256),
    serviceId: cleanText(record.destinationServiceId, record.target.providerId, 256),
    serviceLabel: cleanText(record.destinationServiceLabel, record.destinationServiceId, 256),
    modelId: cleanText(record.target.modelId, record.target.providerId, 512),
    ...(destModelLabel ? { modelLabel: destModelLabel.slice(0, 512) } : {}),
  }

  return normalizeContinuationLink({
    operationId: record.operationId,
    mode: 'linked',
    scope: classifyContinuationScope(sourceEndpoint, destinationEndpoint),
    source: sourceEndpoint,
    destination: destinationEndpoint,
    historyCategories: [...record.historyCategories],
  })
}

export function mergeContinuationLinks(
  ...groups: readonly (readonly ContinuationLinkRecord[] | undefined)[]
): readonly ContinuationLinkRecord[] {
  const byOp = new Map<string, ContinuationLinkRecord>()
  for (const group of groups) {
    if (!group) continue
    for (const raw of group) {
      if (!continuationLinkIs(raw)) continue
      const normalized = normalizeContinuationLink(raw)
      if (!byOp.has(normalized.operationId)) {
        byOp.set(normalized.operationId, normalized)
      }
    }
  }
  return Array.from(byOp.values())
}

/** Idempotently save applied link(s) to one session's Notebook (label enrichment + legacy Host fallback only). */
export async function upsertNotebookContinuationLinks(
  book: Notebook,
  incoming: readonly ContinuationLinkRecord[],
): Promise<boolean> {
  const validIncoming = incoming.filter(continuationLinkIs).map(normalizeContinuationLink)
  if (validIncoming.length === 0) return true
  const existing = book.data.continuationLinks ?? []
  const merged = mergeContinuationLinks(existing, validIncoming).slice(-MAX_NOTEBOOK_LINKS)
  if (
    merged.length === existing.length
    && merged.every((item, idx) => JSON.stringify(item) === JSON.stringify(existing[idx]))
  ) {
    return true
  }
  try {
    await book.change(d => {
      const next = mergeContinuationLinks(d.continuationLinks, validIncoming).slice(-MAX_NOTEBOOK_LINKS)
      d.continuationLinks = [...next]
    })
    return true
  } catch {
    return false
  }
}

/**
 * Best-effort idempotent local persistence on source & destination Notebooks after verified Host `applied`.
 * Does NOT create a separate global ledger and never re-runs continuation if one Notebook fails to save.
 */
export async function persistAppliedContinuationLink(input: {
  readonly sourceBook: Notebook
  readonly destBook: Notebook
  readonly link: ContinuationLinkRecord
}): Promise<{ readonly sourceSaved: boolean; readonly destinationSaved: boolean }> {
  const { sourceBook, destBook, link } = input
  const normalized = normalizeContinuationLink(link)
  const [destinationSaved, sourceSaved] = await Promise.all([
    upsertNotebookContinuationLinks(destBook, [normalized]),
    upsertNotebookContinuationLinks(sourceBook, [normalized]),
  ])
  return { sourceSaved, destinationSaved }
}

function collectLocalAppliedLinks(
  book: Notebook | undefined,
  sessionRef: Ref,
  runtimeTargets?: readonly RuntimeTarget[],
): readonly ContinuationLinkRecord[] {
  if (!book) return []
  const stored = (book.data.continuationLinks ?? []).filter(
    link => continuationLinkIs(link) && (same(link.source.ref, sessionRef) || same(link.destination.ref, sessionRef)),
  )
  const fromReceipt: ContinuationLinkRecord[] = []
  const receipt = book.data.continuation
  if (
    receipt
    && (receipt.phase === 'destination-ready' || receipt.phase === 'send-failed')
    && receipt.destination
    && same(receipt.source, sessionRef)
  ) {
    const built = buildAppliedContinuationLink({ record: receipt, runtimeTargets })
    if (built) fromReceipt.push(built)
  }
  return mergeContinuationLinks(stored, fromReceipt)
}

function endpointFromSummary(
  summary: Pick<CordisXSessionSummary, 'ref' | 'hostId' | 'model'> & {
    readonly runtimeId?: string
    readonly runtimeLabel?: string
  },
  runtimeTargets: readonly RuntimeTarget[],
): ResolvedEndpointDisplay {
  const target = findTargetForModel(runtimeTargets, summary.model, summary.hostId)
  const runtimeId = target?.runtimeId
    ?? (typeof summary.runtimeId === 'string' && summary.runtimeId ? summary.runtimeId : undefined)
  const runtimeLabel = target?.runtimeLabel
    ?? (typeof summary.runtimeLabel === 'string' && summary.runtimeLabel ? summary.runtimeLabel : runtimeId)
  return {
    ref: normalizeSessionRef(summary.ref),
    ...(runtimeId ? { runtimeId } : {}),
    ...(runtimeLabel ? { runtimeLabel } : {}),
    ...(target?.serviceId ? { serviceId: target.serviceId } : {}),
    ...(target?.serviceLabel ? { serviceLabel: target.serviceLabel } : {}),
    modelId: summary.model.modelId,
    ...(target?.model.label ? { modelLabel: target.model.label } : {}),
  }
}

function endpointFromTargetModel(
  targetModel: { readonly providerId: string; readonly modelId: string } | undefined,
  runtimeTargets: readonly RuntimeTarget[],
): ResolvedEndpointDisplay | undefined {
  if (!targetModel) return undefined
  const matches = runtimeTargets.filter(
    rt => rt.model.ref.providerId === targetModel.providerId && rt.model.ref.modelId === targetModel.modelId,
  )
  // Only bind runtime/service labels when uniquely confirmed (never guess across ambiguous targets).
  const unique = matches.length === 1 ? matches[0] : undefined
  return {
    ...(unique ? { runtimeId: unique.runtimeId, runtimeLabel: unique.runtimeLabel } : {}),
    ...(unique ? { serviceId: unique.serviceId, serviceLabel: unique.serviceLabel } : {}),
    modelId: targetModel.modelId,
    ...(unique?.model.label ? { modelLabel: unique.model.label } : {}),
  }
}

/**
 * Resolve the authoritative continuation events view for `chat`:
 * 1. When Host provides valid `chat.continuationEvents` (`cordisx.platform-continuation-events/v1`),
 *    Host identity, visibility, `peer` omission, `mode`, `occurredAt`, and `truncated` are authoritative.
 *    Local applied Notebook records may ONLY enrich labels when `operationId` AND Host-exposed `peer`
 *    match identically; they NEVER restore a Host-omitted `peer` or add extra hidden links.
 * 2. On legacy Hosts omitting `chat.continuationEvents`, falls back to this session's local applied
 *    Notebook records while gating peer navigation strictly on presence in the current authorized catalog.
 */
export function resolveSessionContinuationView(input: {
  readonly chat: CordisXSessionProjection | undefined
  readonly book: Notebook | undefined
  readonly catalogSessions: readonly CordisXSessionSummary[]
  readonly runtimeTargets: readonly RuntimeTarget[]
}): ResolvedContinuationView {
  const { chat, book, catalogSessions, runtimeTargets } = input
  if (!chat) return { sourceKind: 'none', truncated: false, leading: [], trailing: [], all: [] }

  const localLinks = collectLocalAppliedLinks(book, chat.ref, runtimeTargets)
  const localByOp = new Map(localLinks.map(link => [link.operationId, link]))
  const selfFromChat = endpointFromSummary(chat, runtimeTargets)
  const hasRawHostProjection = Object.hasOwn(chat, 'continuationEvents')
    && Reflect.get(chat, 'continuationEvents') !== undefined
  const hostProjection = parseHostContinuationEvents(chat)

  // Fail closed: if Host provided an unknown version or malformed projection, NEVER fall back to old local records.
  if (hasRawHostProjection && !hostProjection) {
    return { sourceKind: 'none', truncated: false, leading: [], trailing: [], all: [] }
  }

  const leading: SessionContinuationEvent[] = []
  const trailing: SessionContinuationEvent[] = []

  if (hostProjection) {
    for (const ev of hostProjection.events) {
      const localMatch = localByOp.get(ev.operationId)
      const peerRef = ev.peer ? normalizeSessionRef(ev.peer) : undefined
      // Only reuse local labels if Host exposed `peer` AND the local applied record matches exact op + both refs.
      const trustedLocal = localMatch
          && peerRef
          && (ev.direction === 'outgoing'
            ? same(localMatch.source.ref, chat.ref) && same(localMatch.destination.ref, peerRef)
            : same(localMatch.destination.ref, chat.ref) && same(localMatch.source.ref, peerRef))
        ? localMatch
        : undefined
      const catalogPeer = peerRef ? catalogSessions.find(s => same(s.ref, peerRef)) : undefined
      const peerFromCatalog = catalogPeer ? endpointFromSummary(catalogPeer, runtimeTargets) : undefined

      const selfIdentityOnly: ResolvedEndpointDisplay = {
        ref: normalizeSessionRef(chat.ref),
        ...(selfFromChat.runtimeId ? { runtimeId: selfFromChat.runtimeId } : {}),
        ...(selfFromChat.runtimeLabel ? { runtimeLabel: selfFromChat.runtimeLabel } : {}),
        ...(selfFromChat.serviceId ? { serviceId: selfFromChat.serviceId } : {}),
        ...(selfFromChat.serviceLabel ? { serviceLabel: selfFromChat.serviceLabel } : {}),
      }
      const targetModelEndpoint = endpointFromTargetModel(ev.targetModel, runtimeTargets)

      let sourceEndpoint: ResolvedEndpointDisplay | undefined
      let destinationEndpoint: ResolvedEndpointDisplay | undefined
      if (ev.direction === 'outgoing') {
        // Never backfill historical source model from a later selected model; prefer trusted same-op record.
        sourceEndpoint = trustedLocal ? trustedLocal.source : selfIdentityOnly
        // When Host omits `peer`, never guess hidden peer identity/runtime/service from `targetModel`.
        destinationEndpoint = !peerRef
          ? undefined
          : trustedLocal
          ? trustedLocal.destination
          : peerFromCatalog
          ? {
            ...peerFromCatalog,
            ...(targetModelEndpoint?.modelId ? { modelId: targetModelEndpoint.modelId } : {}),
            ...(targetModelEndpoint?.modelLabel ? { modelLabel: targetModelEndpoint.modelLabel } : {}),
          }
          : { ref: peerRef }
      } else {
        sourceEndpoint = !peerRef
          ? undefined
          : trustedLocal
          ? trustedLocal.source
          : peerFromCatalog
          ? {
            ref: peerFromCatalog.ref,
            ...(peerFromCatalog.runtimeId ? { runtimeId: peerFromCatalog.runtimeId } : {}),
            ...(peerFromCatalog.runtimeLabel ? { runtimeLabel: peerFromCatalog.runtimeLabel } : {}),
            ...(peerFromCatalog.serviceId ? { serviceId: peerFromCatalog.serviceId } : {}),
            ...(peerFromCatalog.serviceLabel ? { serviceLabel: peerFromCatalog.serviceLabel } : {}),
          }
          : { ref: peerRef }
        destinationEndpoint = trustedLocal
          ? trustedLocal.destination
          : {
            ...selfIdentityOnly,
            ...(targetModelEndpoint?.modelId ? { modelId: targetModelEndpoint.modelId } : {}),
            ...(targetModelEndpoint?.modelLabel ? { modelLabel: targetModelEndpoint.modelLabel } : {}),
          }
      }

      const peerDisplay = peerRef ? (ev.direction === 'outgoing' ? destinationEndpoint : sourceEndpoint) : undefined
      const scope: ContinuationLinkScope = ev.mode === 'fork' || !peerRef
        ? 'general'
        : classifyContinuationScope(sourceEndpoint, destinationEndpoint)

      const resolved: SessionContinuationEvent = {
        eventId: continuationEventId(ev.direction, ev.operationId),
        operationId: ev.operationId,
        sourceKind: 'host',
        direction: ev.direction,
        mode: ev.mode,
        scope,
        occurredAt: ev.occurredAt,
        ...(peerRef ? { peerRef } : {}),
        peerVisible: peerRef !== undefined,
        ...(sourceEndpoint ? { sourceEndpoint } : {}),
        ...(destinationEndpoint ? { destinationEndpoint } : {}),
        ...(peerDisplay ? { peerDisplay } : {}),
        ...(ev.targetModel ? { targetModel: ev.targetModel } : {}),
        ...(trustedLocal ? { historyCategories: trustedLocal.historyCategories } : {}),
      }
      if (ev.direction === 'incoming') leading.push(resolved)
      else trailing.push(resolved)
    }

    return {
      sourceKind: 'host',
      truncated: hostProjection.truncated,
      leading,
      trailing,
      all: [...leading, ...trailing],
    }
  }

  // Legacy Host fallback (only when `chat.continuationEvents` is genuinely absent):
  // gate peer identity, labels, classification, and navigation strictly on presence in the current authorized catalog.
  for (const link of localLinks) {
    const isIncoming = same(link.destination.ref, chat.ref)
    const direction: ContinuationEventDirection = isIncoming ? 'incoming' : 'outgoing'
    const candidatePeerRef = isIncoming ? link.source.ref : link.destination.ref
    const inAuthorizedCatalog = catalogSessions.some(s => same(s.ref, candidatePeerRef))
    const resolved: SessionContinuationEvent = {
      eventId: continuationEventId(direction, link.operationId),
      operationId: link.operationId,
      sourceKind: 'local-fallback',
      direction,
      mode: link.mode,
      scope: link.mode === 'fork' || !inAuthorizedCatalog
        ? 'general'
        : classifyContinuationScope(link.source, link.destination),
      ...(link.occurredAt ? { occurredAt: link.occurredAt } : {}),
      ...(inAuthorizedCatalog ? { peerRef: candidatePeerRef } : {}),
      peerVisible: inAuthorizedCatalog,
      ...(isIncoming
        ? (inAuthorizedCatalog ? { sourceEndpoint: link.source } : {})
        : { sourceEndpoint: link.source }),
      ...(isIncoming
        ? { destinationEndpoint: link.destination }
        : (inAuthorizedCatalog ? { destinationEndpoint: link.destination } : {})),
      ...(inAuthorizedCatalog ? { peerDisplay: isIncoming ? link.source : link.destination } : {}),
      historyCategories: link.historyCategories,
    }
    if (isIncoming) leading.push(resolved)
    else trailing.push(resolved)
  }

  return {
    sourceKind: localLinks.length > 0 ? 'local-fallback' : 'none',
    truncated: false,
    leading,
    trailing,
    all: [...leading, ...trailing],
  }
}

/** Build the unified timeline combining independent continuation events and real native turns (zero arbitrary turn anchoring). */
export function buildUnifiedSessionTimeline(
  chat: CordisXSessionProjection | undefined,
  view: ResolvedContinuationView,
): readonly UnifiedTimelineEntry[] {
  if (!chat) return []
  const turnEntries = buildSessionTimeline(chat)
  const result: UnifiedTimelineEntry[] = []

  for (const event of view.leading) {
    result.push({ kind: 'continuation', entryId: event.eventId, event })
  }
  for (const turn of turnEntries) {
    result.push({ kind: 'turn', entryId: turn.turnId, ...turn })
  }
  for (const event of view.trailing) {
    result.push({ kind: 'continuation', entryId: event.eventId, event })
  }
  return result
}

/**
 * Navigate directly to a visible peer session via registered Host routing without performing an extra
 * pre-flight `tasks.read` on the source card (so destination mount triggers at most one content-read check).
 */
export async function navigateToLinkedContinuationPeer(input: {
  readonly platform: Pick<CordisXPlatform, 'status'>
  readonly peerRef: Ref
  readonly onNavigate: (peerRef: Ref) => Promise<void> | void
}): Promise<NavigateLinkedPeerResult> {
  const { platform, peerRef, onNavigate } = input
  const caps = platform.status().supportedCapabilities
  if (!caps.includes('tasks.content.read')) {
    return { ok: false, reason: 'permission-denied', code: 'permission-denied' }
  }
  try {
    await onNavigate(normalizeSessionRef(peerRef))
    return { ok: true }
  } catch (err) {
    const code = err instanceof Error && err.message.trim() ? err.message.trim() : 'navigation-failed'
    return { ok: false, reason: 'navigation-failed', code }
  }
}
