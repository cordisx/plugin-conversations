import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXPlatformSessionRef, CordisXSessionProjection } from 'cordisx/contracts'
import type { Field } from './prefix.js'
import type { CordisXStagedAttachment } from './staged-attachments.js'
import type { HostFileReferencePayload } from './workspace-mentions.js'

export type Ref = CordisXPlatformSessionRef
export const key = (r: Ref) => JSON.stringify([r.providerId, r.remoteSessionId])
export const same = (a: Ref, b: Ref) => key(a) === key(b)
export const active = (chat: CordisXSessionProjection) => chat.turns.findLast(t => t.state === 'in-progress')
export type Draft = { text: string; note: string; noteLabel?: string }
export type Entry = { id: string; draft: Draft; after: string; paused?: boolean }
export type Receipt = {
  id: string
  draft: Draft
  state: 'dispatching' | 'accepted'
  action: 'send' | 'steer'
  turn: string
  createdSession?: { providerId: string; remoteSessionId: string }
  creationStatus?: 'confirmed' | 'unconfirmed'
  previousItems?: string[]
  previousTurns?: string[]
  matchingInputSeen?: boolean
  withFiles?: true
  session?: PersistedSessionRef
  fileCount?: number
  inputId?: string
  turnOutcome?: 'completed' | 'failed'
}
export type AcceptedInput = {
  id: string
  turn: string
  session?: PersistedSessionRef
  expectedItemId?: string
  readBack: boolean
}

function parseHistoryInputAssociation(item: unknown): string | undefined {
  if (!item || typeof item !== 'object') return undefined
  if (Reflect.get(item, 'kind') !== 'user-message') return undefined
  const raw = Reflect.get(item, 'inputAssociation')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (record.contract !== 'cordisx.platform-history-input-association/v1' || record.schemaVersion !== 1) {
    return undefined
  }
  if (typeof record.inputId !== 'string' || !record.inputId.trim() || record.inputId.length > 512) {
    return undefined
  }
  return record.inputId
}

export function parseInputReceipt(
  value: unknown,
  session: Ref,
  turnId: string,
  action: 'submit' | 'steer',
): AcceptedInput | undefined {
  if (!value || typeof value !== 'object') return
  const r = value as Record<string, unknown>, ref = r.session as Partial<Ref> | undefined
  if (
    r.contract !== 'cordisx.platform-input-receipt/v1' || r.schemaVersion !== 1 || r.status !== 'accepted'
    || r.action !== action || r.turnId !== turnId || ref?.providerId !== session.providerId
    || ref?.remoteSessionId !== session.remoteSessionId || typeof r.inputId !== 'string'
    || !r.inputId.trim() || r.inputId.length > 512 || (r.expectedItemId !== undefined
      && (typeof r.expectedItemId !== 'string' || !r.expectedItemId.trim() || r.expectedItemId.length > 512))
  ) return
  return {
    id: r.inputId,
    turn: turnId,
    session: normalizeSessionRef(session),
    readBack: false,
    ...(typeof r.expectedItemId === 'string' ? { expectedItemId: r.expectedItemId } : {}),
  }
}
export type PersistedSessionRef = { providerId: string; remoteSessionId: string }
export type DraftAnnotationTarget = {
  readonly sessionRef: PersistedSessionRef
  readonly turnId: string
  readonly itemId: string
  readonly role: 'user-message' | 'assistant-message'
  readonly excerpt: string
  readonly originSummary?: string
  readonly startOffset?: number
  readonly endOffset?: number
  readonly occurrenceIndex?: number
  readonly occurrenceCount?: number
  readonly occurrenceContext?: string
}
export type DraftAnnotation = {
  readonly id: string
  readonly comment: string
  readonly target?: DraftAnnotationTarget
}
export type DraftQuote = {
  readonly id: string
  readonly roleLabel: string
  readonly snippet: string
  readonly fullText: string
  readonly turnId?: string
  readonly messageId?: string
  readonly originSummary?: string
}
export type ViewMode = 'create' | 'session'
export type ContinuationPhase = 'starting' | 'unknown' | 'transferring' | 'destination-ready' | 'send-failed'
export type ContinuationHistoryCategory = 'user-text' | 'assistant-text'
export type ContinuationLinkScope = 'cross-runtime' | 'same-runtime-service' | 'same-runtime-model' | 'general'
export type ContinuationEndpointInfo = {
  readonly ref: PersistedSessionRef
  readonly runtimeId: string
  readonly runtimeLabel: string
  readonly serviceId: string
  readonly serviceLabel: string
  readonly modelId: string
  readonly modelLabel?: string
}
export type ContinuationLinkRecord = {
  readonly operationId: string
  readonly mode: 'linked' | 'fork'
  readonly scope: ContinuationLinkScope
  readonly source: ContinuationEndpointInfo
  readonly destination: ContinuationEndpointInfo
  readonly historyCategories: readonly ContinuationHistoryCategory[]
  readonly occurredAt?: string
}
export type ContinuationRecord = {
  operationId: string
  phase: ContinuationPhase
  source: PersistedSessionRef
  sourceCwd: string
  sourceModelId?: string
  sourceModelLabel?: string
  sourceRuntimeId?: string
  sourceRuntimeLabel?: string
  sourceServiceId?: string
  sourceServiceLabel?: string
  target: { providerId: string; modelId: string }
  targetModelLabel?: string
  targetHostId: string
  destinationRuntimeId: string
  destinationServiceId: string
  destinationRuntimeLabel: string
  destinationServiceLabel: string
  mode: 'linked'
  historyCategories: ContinuationHistoryCategory[]
  disclosureDigest: string
  requestedEffort?: string
  draft: Draft
  draftEditVersion?: string
  preserveSourceDraft?: boolean
  draftOwner: 'source' | 'destination'
  destination?: PersistedSessionRef
  errorCode?: string
}

export type PersistedTargetSelection = {
  providerId: string
  modelId: string
  hostId?: string
  effort?: string
}

export type PendingCreateFileMigrationItem = {
  readonly id: string
  readonly sha256: string
}

export type PendingCreateFileMigrationRecord = {
  readonly operationId?: string
  readonly destination: PersistedSessionRef
  readonly fileSendStatus: 'pending' | 'accepted' | 'rejected' | 'unknown' | 'cancelled'
  readonly turnId?: string
  readonly items: readonly PendingCreateFileMigrationItem[]
}

export type PendingDraftFileDeleteRecord = {
  readonly id: string
  readonly sha256: string
  readonly session: PersistedSessionRef
  readonly turnId: string
  readonly inputId?: string
}

export type RecordData = {
  draft: Draft
  annotations?: DraftAnnotation[]
  quotes?: DraftQuote[]
  queue: Entry[]
  receipt: Receipt | null
  pendingCreateFileMigration?: PendingCreateFileMigrationRecord
  pendingCreateFileMigrations?: PendingCreateFileMigrationRecord[]
  pendingDraftFileDeletes?: PendingDraftFileDeleteRecord[]
  selectedSession?: PersistedSessionRef | null
  activeView?: ViewMode | null
  creationUnverified?: boolean
  modelChange?: { modelId: string; effort?: string }
  pendingTarget?: PersistedTargetSelection
  targetEfforts?: Record<string, string>
  continuation?: ContinuationRecord
  continuationLinks?: ContinuationLinkRecord[]
  acceptedSteers?: AcceptedInput[]
  order: Field[]
}
const empty = (): RecordData => ({
  draft: { text: '', note: '' },
  queue: [],
  receipt: null,
  order: ['source', 'sender', 'chat'],
})
const draftIs = (v: unknown): v is Draft =>
  !!v && typeof v === 'object' && 'text' in v && typeof v.text === 'string' && 'note' in v && typeof v.note === 'string'
  && (!('noteLabel' in v) || v.noteLabel === undefined
    || typeof v.noteLabel === 'string' && v.noteLabel.length <= 64 && !/[\p{Cc}\p{Cf}]/u.test(v.noteLabel))
const refIs = (v: unknown): v is PersistedSessionRef =>
  !!v && typeof v === 'object'
  && 'providerId' in v && typeof v.providerId === 'string' && v.providerId.length > 0 && v.providerId.length <= 256
  && 'remoteSessionId' in v && typeof v.remoteSessionId === 'string' && v.remoteSessionId.length > 0
  && v.remoteSessionId.length <= 512

export function normalizeSessionRef(
  ref: Pick<PersistedSessionRef, 'providerId' | 'remoteSessionId'>,
): PersistedSessionRef {
  return {
    providerId: ref.providerId,
    remoteSessionId: ref.remoteSessionId,
  }
}

export function sameDraft(a: Draft, b: Draft): boolean {
  return a.text === b.text && a.note === b.note && a.noteLabel === b.noteLabel
}

function normalizeDraft(draft: Draft): Draft {
  return draft.noteLabel === undefined
    ? { text: draft.text, note: draft.note }
    : { text: draft.text, note: draft.note, noteLabel: draft.noteLabel }
}

export type BackgroundReadOutcome =
  | { readonly status: 'unsupported' | 'unauthorized' | 'read' }
  | { readonly status: 'error'; readonly code: string }

export async function resolveRestoredSelection(input: {
  readonly persisted: PersistedSessionRef | Ref | null | undefined
  readonly activeView?: ViewMode | null | undefined
  readonly capabilities: readonly string[]
  readonly sessions: readonly { readonly ref: Ref }[]
  readonly listOk: boolean
  readonly hasMore: boolean
  readonly readInBackground: (ref: Ref) => Promise<BackgroundReadOutcome>
}): Promise<{ readonly view?: ViewMode; readonly session?: Ref; readonly clearPersisted: boolean }> {
  const { persisted, activeView, capabilities, sessions, listOk, hasMore, readInBackground } = input
  if (activeView === 'create') {
    return { view: 'create', clearPersisted: false }
  }
  if (!persisted) return { clearPersisted: false }
  if (!capabilities.includes('tasks.catalog.read') || !capabilities.includes('tasks.content.read')) {
    return { clearPersisted: false }
  }
  if (!listOk) return { clearPersisted: false }
  const normalized = normalizeSessionRef(persisted)
  const inCatalog = sessions.some(item => same(item.ref, normalized))
  if (!inCatalog && !hasMore) {
    return { clearPersisted: true }
  }
  try {
    const check = await readInBackground(normalized)
    if (check.status === 'read') {
      return { view: 'session', session: normalized, clearPersisted: false }
    }
    if (check.status === 'error' && check.code === 'task-not-found') {
      return { clearPersisted: true }
    }
    return { clearPersisted: false }
  } catch {
    return { clearPersisted: false }
  }
}

const continuationPhases = new Set(['starting', 'unknown', 'transferring', 'destination-ready', 'send-failed'])
const continuationCategories = new Set(['user-text', 'assistant-text'])
const continuationScopes = new Set(['cross-runtime', 'same-runtime-service', 'same-runtime-model', 'general'])
const sha256Hex = /^[0-9a-f]{64}$/u
const nonEmptyText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max

const continuationEndpointIs = (v: unknown): v is ContinuationEndpointInfo => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const e = v as Partial<ContinuationEndpointInfo>
  return refIs(e.ref)
    && nonEmptyText(e.runtimeId, 256)
    && nonEmptyText(e.runtimeLabel, 256)
    && nonEmptyText(e.serviceId, 256)
    && nonEmptyText(e.serviceLabel, 256)
    && nonEmptyText(e.modelId, 512)
    && (e.modelLabel === undefined || nonEmptyText(e.modelLabel, 512))
}

export const continuationLinkIs = (v: unknown): v is ContinuationLinkRecord => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const link = v as Partial<ContinuationLinkRecord>
  return nonEmptyText(link.operationId, 128)
    && (link.mode === 'linked' || link.mode === 'fork')
    && typeof link.scope === 'string' && continuationScopes.has(link.scope)
    && continuationEndpointIs(link.source)
    && continuationEndpointIs(link.destination)
    && !same(link.source.ref, link.destination.ref)
    && Array.isArray(link.historyCategories) && link.historyCategories.length > 0 && link.historyCategories.length <= 2
    && link.historyCategories.every(cat => typeof cat === 'string' && continuationCategories.has(cat))
    && (link.occurredAt === undefined || nonEmptyText(link.occurredAt, 64))
}

const continuationIs = (v: unknown): v is ContinuationRecord => {
  if (!v || typeof v !== 'object') return false
  const c = v as Partial<ContinuationRecord>
  return nonEmptyText(c.operationId, 128)
    && typeof c.phase === 'string' && continuationPhases.has(c.phase)
    && refIs(c.source)
    && typeof c.sourceCwd === 'string' && c.sourceCwd.length > 0 && c.sourceCwd.length <= 4096
    && (c.sourceModelId === undefined || nonEmptyText(c.sourceModelId, 512))
    && (c.sourceModelLabel === undefined || nonEmptyText(c.sourceModelLabel, 512))
    && (c.sourceRuntimeId === undefined || nonEmptyText(c.sourceRuntimeId, 256))
    && (c.sourceRuntimeLabel === undefined || nonEmptyText(c.sourceRuntimeLabel, 256))
    && (c.sourceServiceId === undefined || nonEmptyText(c.sourceServiceId, 256))
    && (c.sourceServiceLabel === undefined || nonEmptyText(c.sourceServiceLabel, 256))
    && !!c.target && typeof c.target === 'object'
    && nonEmptyText(c.target.providerId, 256) && nonEmptyText(c.target.modelId, 512)
    && (c.targetModelLabel === undefined || nonEmptyText(c.targetModelLabel, 512))
    && nonEmptyText(c.targetHostId, 512)
    && nonEmptyText(c.destinationRuntimeId, 256) && nonEmptyText(c.destinationServiceId, 256)
    && nonEmptyText(c.destinationRuntimeLabel, 256) && nonEmptyText(c.destinationServiceLabel, 256)
    && c.mode === 'linked'
    && Array.isArray(c.historyCategories) && c.historyCategories.length > 0 && c.historyCategories.length <= 2
    && c.historyCategories.every(cat => typeof cat === 'string' && continuationCategories.has(cat))
    && typeof c.disclosureDigest === 'string' && sha256Hex.test(c.disclosureDigest)
    && (c.requestedEffort === undefined || nonEmptyText(c.requestedEffort, 64))
    && draftIs(c.draft)
    && (c.draftEditVersion === undefined || nonEmptyText(c.draftEditVersion, 128))
    && (c.preserveSourceDraft === undefined || typeof c.preserveSourceDraft === 'boolean')
    && (c.draftOwner === 'source' || c.draftOwner === 'destination')
    && (c.destination === undefined || refIs(c.destination))
    && (c.errorCode === undefined || nonEmptyText(c.errorCode, 128))
}

const pendingTargetIs = (v: unknown): v is PersistedTargetSelection => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const t = v as Partial<PersistedTargetSelection>
  return nonEmptyText(t.providerId, 256)
    && nonEmptyText(t.modelId, 512)
    && (t.hostId === undefined || nonEmptyText(t.hostId, 512))
    && (t.effort === undefined || nonEmptyText(t.effort, 64))
}

const targetEffortsIs = (v: unknown): v is Record<string, string> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const entries = Object.entries(v as Record<string, unknown>)
  return entries.length <= 64
    && entries.every(([k, val]) => nonEmptyText(k, 1024) && nonEmptyText(val, 64))
}

const draftAnnotationTargetIs = (v: unknown): v is DraftAnnotationTarget => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const t = v as Partial<DraftAnnotationTarget>
  return refIs(t.sessionRef)
    && nonEmptyText(t.turnId, 256)
    && nonEmptyText(t.itemId, 256)
    && (t.role === 'user-message' || t.role === 'assistant-message')
    && typeof t.excerpt === 'string' && t.excerpt.length <= 800
    && (t.originSummary === undefined || (typeof t.originSummary === 'string' && t.originSummary.length <= 512))
    && (t.startOffset === undefined
      || (typeof t.startOffset === 'number' && Number.isInteger(t.startOffset) && t.startOffset >= 0))
    && (t.endOffset === undefined
      || (typeof t.endOffset === 'number' && Number.isInteger(t.endOffset) && t.endOffset >= 0))
    && ((t.occurrenceIndex === undefined && t.occurrenceCount === undefined)
      || (typeof t.occurrenceIndex === 'number' && Number.isInteger(t.occurrenceIndex) && t.occurrenceIndex >= 1
        && typeof t.occurrenceCount === 'number' && Number.isInteger(t.occurrenceCount)
        && t.occurrenceCount >= t.occurrenceIndex && t.occurrenceCount <= 10_000))
    && (t.occurrenceContext === undefined
      || (typeof t.occurrenceContext === 'string' && t.occurrenceContext.length <= 120))
}

export const draftAnnotationIs = (v: unknown): v is DraftAnnotation => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const a = v as Partial<DraftAnnotation>
  return nonEmptyText(a.id, 128)
    && typeof a.comment === 'string' && a.comment.trim().length > 0 && a.comment.length <= 2_000
    && (a.target === undefined || draftAnnotationTargetIs(a.target))
}

export const draftQuoteIs = (v: unknown): v is DraftQuote => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const q = v as Partial<DraftQuote>
  return nonEmptyText(q.id, 128)
    && nonEmptyText(q.roleLabel, 80)
    && nonEmptyText(q.snippet, 100)
    && nonEmptyText(q.fullText, 4_000)
    && (q.turnId === undefined || nonEmptyText(q.turnId, 256))
    && (q.messageId === undefined || nonEmptyText(q.messageId, 256))
    && (q.originSummary === undefined || nonEmptyText(q.originSummary, 256))
}

const pendingCreateFileMigrationIs = (v: unknown): v is PendingCreateFileMigrationRecord => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const m = v as Partial<PendingCreateFileMigrationRecord>
  return refIs(m.destination)
    && (m.operationId === undefined || nonEmptyText(m.operationId, 128))
    && (m.fileSendStatus === 'pending' || m.fileSendStatus === 'accepted' || m.fileSendStatus === 'rejected'
      || m.fileSendStatus === 'unknown' || m.fileSendStatus === 'cancelled')
    && (m.turnId === undefined || nonEmptyText(m.turnId, 256))
    && Array.isArray(m.items) && m.items.length >= 1 && m.items.length <= 2
    && m.items.every(item =>
      !!item && typeof item === 'object'
      && nonEmptyText((item as Partial<PendingCreateFileMigrationItem>).id, 128)
      && typeof (item as Partial<PendingCreateFileMigrationItem>).sha256 === 'string'
      && sha256Hex.test((item as Partial<PendingCreateFileMigrationItem>).sha256!)
    )
}

export function readPendingCreateFileMigrations(data: RecordData): readonly PendingCreateFileMigrationRecord[] {
  const list = data.pendingCreateFileMigrations ?? []
  if (!data.pendingCreateFileMigration) return list
  const legacy = data.pendingCreateFileMigration
  if (legacy.operationId && list.some(item => item.operationId === legacy.operationId)) return list
  return [legacy, ...list]
}

const pendingDraftFileDeleteIs = (v: unknown): v is PendingDraftFileDeleteRecord => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const r = v as Partial<PendingDraftFileDeleteRecord>
  return nonEmptyText(r.id, 128)
    && typeof r.sha256 === 'string' && sha256Hex.test(r.sha256)
    && refIs(r.session)
    && nonEmptyText(r.turnId, 256)
    && (r.inputId === undefined || nonEmptyText(r.inputId, 512))
}

const valid = (v: unknown): v is RecordData => {
  if (!v || typeof v !== 'object') return false
  const d = v as RecordData
  return draftIs(d.draft)
    && (d.pendingCreateFileMigration === undefined || pendingCreateFileMigrationIs(d.pendingCreateFileMigration))
    && (d.pendingCreateFileMigrations === undefined
      || (Array.isArray(d.pendingCreateFileMigrations)
        && d.pendingCreateFileMigrations.every(pendingCreateFileMigrationIs)))
    && (d.pendingDraftFileDeletes === undefined
      || (Array.isArray(d.pendingDraftFileDeletes)
        && d.pendingDraftFileDeletes.every(pendingDraftFileDeleteIs)))
    && (d.annotations === undefined
      || (Array.isArray(d.annotations) && d.annotations.length <= 20 && d.annotations.every(draftAnnotationIs)))
    && (d.quotes === undefined
      || (Array.isArray(d.quotes) && d.quotes.length <= 12 && d.quotes.every(draftQuoteIs)))
    && Array.isArray(d.queue)
    && d.queue.every(q => q && typeof q.id === 'string' && typeof q.after === 'string' && draftIs(q.draft))
    && (d.selectedSession === undefined || d.selectedSession === null || refIs(d.selectedSession))
    && (d.activeView === undefined || d.activeView === null || d.activeView === 'create' || d.activeView === 'session')
    && (d.pendingTarget === undefined || pendingTargetIs(d.pendingTarget))
    && (d.targetEfforts === undefined || targetEffortsIs(d.targetEfforts))
    && (d.continuation === undefined || continuationIs(d.continuation))
    && (d.continuationLinks === undefined
      || (Array.isArray(d.continuationLinks) && d.continuationLinks.length <= 64
        && d.continuationLinks.every(continuationLinkIs)))
    && (d.acceptedSteers === undefined || Array.isArray(d.acceptedSteers) && d.acceptedSteers.length <= 32
        && d.acceptedSteers.every(it =>
          it && typeof it.id === 'string' && typeof it.turn === 'string'
          && typeof it.readBack === 'boolean'
          && (it.session === undefined || refIs(it.session))
          && (it.expectedItemId === undefined || typeof it.expectedItemId === 'string')
        ))
    && Array.isArray(d.order) && d.order.every(f => ['source', 'sender', 'chat'].includes(f))
    && (d.receipt === null
      || !!d.receipt && typeof d.receipt.id === 'string' && ['dispatching', 'accepted'].includes(d.receipt.state)
        && ['send', 'steer'].includes(d.receipt.action) && typeof d.receipt.turn === 'string'
        && draftIs(d.receipt.draft)
        && (d.receipt.withFiles === undefined || d.receipt.withFiles === true)
        && (d.receipt.previousTurns === undefined
          || (Array.isArray(d.receipt.previousTurns)
            && d.receipt.previousTurns.every(item => typeof item === 'string')))
        && (d.receipt.session === undefined || refIs(d.receipt.session))
        && (d.receipt.fileCount === undefined
          || (typeof d.receipt.fileCount === 'number' && Number.isInteger(d.receipt.fileCount)
            && d.receipt.fileCount >= 1 && d.receipt.fileCount <= 10))
        && (d.receipt.inputId === undefined || nonEmptyText(d.receipt.inputId, 512))
        && (d.receipt.turnOutcome === undefined
          || d.receipt.turnOutcome === 'completed'
          || d.receipt.turnOutcome === 'failed'))
}
export function outgoing(draft: Draft, options?: { readonly allowEmptyText?: boolean }) {
  const allowEmpty = Boolean(options?.allowEmptyText)
  if ((!allowEmpty && !draft.text.trim()) || draft.text.length > 24000 || draft.note.length > 4000) {
    throw Error('invalid.text')
  }
  if (!draft.note) return draft.text
  const noteSection = '[' + (draft.noteLabel ?? '用户批注') + ']\n' + draft.note
  return draft.text ? draft.text + '\n\n' + noteSection : noteSection
}
export function handoff(
  chat: CordisXSessionProjection,
  draft: Draft,
  heading = '前一会话的文本摘录（最多 12 条，每条 1000 字符）',
) {
  if (active(chat) || chat.turns.some(t => t.state === 'unknown')) throw Error('source.busy')
  const rows = chat.turns.filter(t => t.state === 'completed').flatMap(t => t.items)
    .filter(i => (i.kind === 'user-message' || i.kind === 'assistant-message') && i.text)
    .slice(-12).map(i => ({ role: i.kind, text: i.text!.slice(0, 1000) }))
  const text = rows.length
    ? heading + '\n' + JSON.stringify(rows) + '\n\n' + draft.text
    : draft.text
  if (text.length > 24000) throw Error('handoff.long')
  return { ...draft, text }
}

const activeDrafts = new WeakMap<Context['documents'], Map<string, Promise<void>>>()
const draftEditVersions = new WeakMap<Context['documents'], Map<string, string>>()
const DRAFT_SAVE_CONFLICT_RETRIES = 3
export class Notebook {
  revision = 0
  data = empty()
  private writes = Promise.resolve()
  private latestDraft?: Draft
  private draftWrite?: Promise<void>
  private readonly draftEditVersions: Map<string, string>

  currentDraftEditVersion(): string {
    return this.draftEditVersions.get(this.id)!
  }
  markComposerEdit(): void {
    this.draftEditVersions.set(this.id, crypto.randomUUID())
  }
  readonly docs: Context['documents']
  readonly id: string
  private constructor(docs: Context['documents'], id: string) {
    this.docs = docs
    this.id = id
    let versions = draftEditVersions.get(docs)
    if (!versions) {
      versions = new Map()
      draftEditVersions.set(docs, versions)
    }
    if (!versions.has(id)) versions.set(id, crypto.randomUUID())
    this.draftEditVersions = versions
  }
  static async open(docs: Context['documents'], ref: Ref | string) {
    const bytes = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(typeof ref === 'string' ? ref : key(ref)),
    )
    const id = 'chat-' + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
    const book = new Notebook(docs, id)
    await activeDrafts.get(docs)?.get(id)?.catch(() => {})
    const result = await docs.load(id)
    if (result.status === 'unavailable') throw Error(result.code)
    if (result.status === 'loaded') {
      if (result.snapshot.schemaVersion !== 1 || !valid(result.snapshot.value)) throw Error('incompatible')
      book.revision = result.snapshot.revision
      book.data = result.snapshot.value
    }
    return book
  }
  saveDraft(draft: Draft, origin: 'user' | 'system' = 'user'): Promise<void> {
    if (origin === 'user') this.markComposerEdit()
    this.latestDraft = normalizeDraft(draft)
    if (this.draftWrite) return this.draftWrite
    let byId = activeDrafts.get(this.docs)
    if (!byId) {
      byId = new Map()
      activeDrafts.set(this.docs, byId)
    }
    const writes = byId
    const operation = Promise.resolve().then(async () => {
      try {
        while (this.latestDraft) {
          const snapshot = this.latestDraft
          this.latestDraft = undefined
          await this.persistDraftWithRebase(snapshot)
        }
      } finally {
        if (writes.get(this.id) === operation) writes.delete(this.id)
        this.draftWrite = undefined
      }
    })
    this.draftWrite = operation
    writes.set(this.id, operation)
    return operation
  }

  private persistDraftWithRebase(initialSnapshot: Draft): Promise<void> {
    const next = this.writes.then(async () => {
      let snapshot = initialSnapshot
      try {
        for (let attempt = 0;; attempt++) {
          if (this.latestDraft) {
            snapshot = this.latestDraft
            this.latestDraft = undefined
          }
          if (sameDraft(snapshot, this.data.draft)) return
          const data = structuredClone(this.data)
          data.draft = snapshot
          const result = await this.docs.replace({
            contract: 'cordisx.owner-documents/v1',
            documentId: this.id,
            expectedRevision: this.revision,
            schemaVersion: 1,
            value: data,
          })
          if (result.status === 'accepted') {
            this.revision = result.snapshot.revision
            this.data = data
            return
          }
          if (result.status !== 'conflict') throw Error(result.code)
          if (attempt >= DRAFT_SAVE_CONFLICT_RETRIES) throw Error('conflict')
          const loaded = await this.docs.load(this.id)
          if (loaded.status === 'unavailable') throw Error(loaded.code)
          if (loaded.status !== 'loaded') throw Error('conflict')
          if (loaded.snapshot.schemaVersion !== 1 || !valid(loaded.snapshot.value)) {
            throw Error('incompatible')
          }
          this.revision = loaded.snapshot.revision
          this.data = structuredClone(loaded.snapshot.value)
        }
      } catch (error) {
        this.latestDraft ??= snapshot
        throw error
      }
    })
    this.writes = next.catch(() => {})
    return next
  }

  async changeWithReceiptRetry(edit: (record: RecordData, afterConflict: boolean) => void): Promise<void> {
    for (let attempt = 0;; attempt++) {
      try {
        await this.change(record => edit(record, attempt > 0))
        return
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'conflict' || attempt >= 2) throw error
        const result = await this.docs.load(this.id)
        if (result.status !== 'loaded' || result.snapshot.schemaVersion !== 1 || !valid(result.snapshot.value)) {
          throw Error('receipt.result-unknown')
        }
        this.revision = result.snapshot.revision
        this.data = result.snapshot.value
      }
    }
  }

  change(edit: (record: RecordData) => void) {
    const next = this.writes.then(async () => {
      const data = structuredClone(this.data)
      edit(data)
      const result = await this.docs.replace({
        contract: 'cordisx.owner-documents/v1',
        documentId: this.id,
        expectedRevision: this.revision,
        schemaVersion: 1,
        value: data,
      })
      if (result.status !== 'accepted') throw Error(result.status === 'conflict' ? 'conflict' : result.code)
      this.revision = result.snapshot.revision
      this.data = data
    })
    this.writes = next.catch(() => {})
    return next
  }
}

function definite(code: string) {
  return [
    'permission-undeclared',
    'permission-denied',
    'permission-scope-denied',
    'invalid-request',
    'invalid-model',
    'invalid-provider',
    'adapter-read-only',
    'turn-not-found',
    'task-not-found',
  ].includes(code)
}
function outgoingAllowingEmpty(draft: Draft): string {
  if (draft.text.length > 24000 || draft.note.length > 4000) throw Error('invalid.text')
  const hasText = draft.text.trim().length > 0
  const hasNote = draft.note.trim().length > 0
  if (hasText && hasNote) return draft.text + '\n\n[' + (draft.noteLabel ?? '用户批注') + ']\n' + draft.note
  if (hasText) return draft.text
  if (hasNote) return '[' + (draft.noteLabel ?? '用户批注') + ']\n' + draft.note
  return ''
}

type PlatformTurnsStagedCompat = {
  submit(
    input: Parameters<CordisXPlatform['turns']['submit']>[0] & {
      readonly stagedAttachments?: readonly CordisXStagedAttachment[]
      readonly fileReferences?: readonly HostFileReferencePayload[]
    },
  ): ReturnType<CordisXPlatform['turns']['submit']>
  control(
    input: Parameters<CordisXPlatform['turns']['control']>[0] & {
      readonly stagedAttachments?: readonly CordisXStagedAttachment[]
      readonly fileReferences?: readonly HostFileReferencePayload[]
    },
  ): ReturnType<CordisXPlatform['turns']['control']>
}

export async function dispatch(
  platform: CordisXPlatform,
  book: Notebook,
  chat: CordisXSessionProjection,
  draft: Draft,
  mode: 'send' | 'steer',
  queued?: Entry,
  live: () => boolean = () => true,
  draftEditVersion: string = book.currentDraftEditVersion(),
  stagedAttachments?: readonly CordisXStagedAttachment[],
  fileReferences?: readonly HostFileReferencePayload[],
) {
  const hasStaged = !!stagedAttachments && stagedAttachments.length > 0
  const hasFileRefs = !!fileReferences && fileReferences.length > 0
  const run = active(chat), ref = chat.ref
  const message = hasStaged || hasFileRefs ? outgoingAllowingEmpty(draft) : outgoing(draft)
  if (chat.state !== 'active' || chat.turns.some(t => t.state === 'unknown') || (mode === 'steer' ? !run : !!run)) {
    throw Error('chat.changed')
  }
  const id = queued?.id ?? crypto.randomUUID()
  await book.change(d => {
    if (d.creationUnverified) throw Error('unverified.session')
    if (d.receipt || d.modelChange || d.continuation || (queued && !d.queue.some(q => q.id === id))) {
      throw Error('outstanding')
    }
    d.receipt = {
      id,
      draft,
      state: 'dispatching',
      action: mode,
      turn: run?.id ?? '',
      ...(run
        ? { previousItems: run.items.filter(i => i.kind === 'user-message').map(i => i.id) }
        : { previousTurns: chat.turns.map(t => t.id) }),
    }
  })
  if (!live()) {
    await book.change(d => {
      if (d.receipt?.id === id) d.receipt = null
    })
    return
  }
  const turnsCompat = platform.turns as unknown as PlatformTurnsStagedCompat
  const result = mode === 'send'
    ? await turnsCompat.submit({
      session: ref,
      message,
      ...(hasStaged ? { stagedAttachments } : {}),
      ...(hasFileRefs ? { fileReferences } : {}),
    })
    : await turnsCompat.control({
      action: 'steer',
      session: ref,
      turnId: run!.id,
      message,
      ...(hasStaged ? { stagedAttachments } : {}),
      ...(hasFileRefs ? { fileReferences } : {}),
    })
  if (!result.ok) {
    if (definite(result.error.code)) {
      await book.change(d => {
        if (d.receipt?.id === id) {
          d.receipt = null
          if (queued) {
            const failed = d.queue.find(q => q.id === id)
            if (failed) failed.paused = true
          }
        }
      })
    }
    throw Error(result.error.code)
  }
  if (!same(ref, result.value.session) || !result.value.turnId || (run && result.value.turnId !== run.id)) {
    throw Error('wrong.receipt')
  }
  const turn = result.value.turnId
  const evidence = 'inputReceipt' in result.value
    ? parseInputReceipt(result.value.inputReceipt, ref, turn, mode === 'steer' ? 'steer' : 'submit')
    : undefined
  if ('inputReceipt' in result.value && !evidence) throw Error('wrong.receipt')
  try {
    await book.changeWithReceiptRetry((d, afterConflict) => {
      if (d.receipt?.id !== id) throw Error('receipt.conflict')
      if (mode === 'steer' && evidence) {
        d.acceptedSteers = [...(d.acceptedSteers ?? []), evidence].slice(-32)
        d.receipt = null
      } else {
        d.receipt = {
          ...d.receipt,
          state: 'accepted',
          turn,
          ...(mode === 'send' && evidence ? { inputId: evidence.id } : {}),
        }
      }
      if (queued) {
        d.queue = d.queue.filter(q => q.id !== id)
        if (d.queue[0]) d.queue[0].after = turn
      } else if (
        !afterConflict && live() && book.currentDraftEditVersion() === draftEditVersion && sameDraft(d.draft, draft)
      ) {
        d.draft = { text: '', note: '' }
      }
    })
  } catch {
    // Native accepted the request; failure to persist the receipt must never trigger a resend.
    throw Error('receipt.result-unknown')
  }
}
function normalizePlainTurnText(raw: string | undefined): string {
  if (!raw) return ''
  let body = raw
  if (raw.startsWith('@cordisx/message/2 ')) {
    const nl = raw.indexOf('\n')
    if (nl > 0) {
      try {
        const header = JSON.parse(raw.slice('@cordisx/message/2 '.length, nl)) as Record<string, unknown>
        const rest = raw.slice(nl + 1)
        const ctxLen = typeof header.contextLength === 'number' && Number.isInteger(header.contextLength)
            && header.contextLength >= 0
          ? header.contextLength
          : 0
        if (ctxLen === 0) body = rest
        else if (rest.length === ctxLen) body = ''
        else if (rest.length > ctxLen && rest.startsWith('\n\n', ctxLen)) body = rest.slice(ctxLen + 2)
      } catch {
        // Keep raw body on malformed envelope header (fail-closed).
      }
    }
  } else if (raw.startsWith('@cordisx/message/1 ')) {
    const nl = raw.indexOf('\n')
    if (nl > 0) body = raw.slice(nl + 1)
  }
  return body.replace(/\r\n/gu, '\n').trim()
}

function findReconciledPlainSendTurn(
  chat: CordisXSessionProjection,
  receipt: Receipt,
): CordisXSessionProjection['turns'][number] | undefined {
  if (receipt.withFiles || receipt.action !== 'send' || receipt.state !== 'accepted' || !receipt.turn) return undefined
  if (receipt.inputId) {
    const byInputId = chat.turns.filter(turn =>
      turn.items.some(item => parseHistoryInputAssociation(item) === receipt.inputId)
    )
    if (byInputId.length === 1) return byInputId[0]
  }
  let expectedPrompt = ''
  try {
    expectedPrompt = normalizePlainTurnText(outgoingAllowingEmpty(receipt.draft))
  } catch {
    return undefined
  }
  if (!expectedPrompt) return undefined
  const matchesTurn = (turn: CordisXSessionProjection['turns'][number]) => {
    const prompt = turn.items
      .filter(item => item.kind === 'user-message')
      .map(item => normalizePlainTurnText(item.text))
      .filter(Boolean)
      .join('\n')
    return prompt === expectedPrompt
  }
  if (receipt.previousTurns) {
    const prevIds = new Set(receipt.previousTurns)
    return chat.turns.find(turn => !prevIds.has(turn.id) && matchesTurn(turn))
  }
  if (Reflect.get(chat, 'historySource') === 'raw-transcript') {
    const latest = chat.turns.at(-1)
    if (latest && matchesTurn(latest)) return latest
  }
  return undefined
}

export async function observe(book: Notebook, chat: CordisXSessionProjection) {
  const found = book.data.acceptedSteers?.filter(s => {
    if (s.readBack) return false
    if (s.expectedItemId) {
      return (!s.session || same(chat.ref, s.session))
        && chat.turns.some(t =>
          t.id === s.turn && t.items.some(i => i.kind === 'user-message' && i.id === s.expectedItemId)
        )
    }
    if (!s.id || !s.session || !same(chat.ref, s.session)) return false
    const turn = chat.turns.find(t => t.id === s.turn)
    return !!turn && turn.items.filter(item => parseHistoryInputAssociation(item) === s.id).length === 1
  })
  if (found?.length) {
    await book.change(d => {
      for (const item of d.acceptedSteers ?? []) {
        if (found.some(f => f.id === item.id && f.turn === item.turn)) item.readBack = true
      }
    })
  }
  const receipt = book.data.receipt
  if (receipt?.state !== 'accepted' || !receipt.turn) return
  if (receipt.session && !same(chat.ref, receipt.session)) return
  const turn = chat.turns.find(t => t.id === receipt.turn) ?? findReconciledPlainSendTurn(chat, receipt)
  if (!turn) return
  if (receipt.withFiles) {
    if (!receipt.session || !same(chat.ref, receipt.session)) return
    if (receipt.action === 'steer') {
      if (!receipt.inputId) return
      const matches = turn.items.filter(item => parseHistoryInputAssociation(item) === receipt.inputId)
      if (matches.length > 1) {
        if (receipt.matchingInputSeen || receipt.turnOutcome === 'completed') {
          await book.change(d => {
            if (d.receipt?.id !== receipt.id || !d.receipt.withFiles || d.receipt.action !== 'steer') return
            delete d.receipt.matchingInputSeen
            if (d.receipt.turnOutcome === 'completed') delete d.receipt.turnOutcome
          })
        }
        return
      }
      if (matches.length !== 1) return
      const nextOutcome = turn.state === 'completed' ? 'completed' : undefined
      const needsSeen = !receipt.matchingInputSeen
      const needsOutcome = nextOutcome === 'completed' && receipt.turnOutcome !== 'completed'
      if (needsSeen || needsOutcome) {
        await book.change(d => {
          if (d.receipt?.id !== receipt.id || !d.receipt.withFiles || d.receipt.action !== 'steer') return
          d.receipt.matchingInputSeen = true
          if (nextOutcome === 'completed') d.receipt.turnOutcome = 'completed'
        })
      }
      return
    }
    if (receipt.action !== 'send') return
    if (turn.state !== 'completed' && turn.state !== 'failed') return
    const outcome = turn.state
    if (receipt.turnOutcome !== outcome) {
      await book.change(d => {
        if (d.receipt?.id === receipt.id && d.receipt.withFiles && d.receipt.action === 'send') {
          d.receipt.turnOutcome = outcome
        }
      })
    }
    return
  }
  const observed = receipt.action === 'send'
    || (receipt.previousItems
      && turn.items.some(i =>
        i.kind === 'user-message' && !receipt.previousItems!.includes(i.id) && i.text === outgoing(receipt.draft)
      ))
  if (receipt.action === 'steer') {
    if (observed && !receipt.matchingInputSeen) {
      await book.change(d => {
        if (d.receipt?.id === receipt.id) d.receipt.matchingInputSeen = true
      })
    }
    return
  }
  if (observed) {
    await book.change(d => {
      if (d.receipt?.id === receipt.id) d.receipt = null
    })
  }
}
export function releaseReviewedReceipt(book: Notebook, receiptId: string) {
  return book.change(d => {
    if (d.receipt?.id !== receiptId) throw Error('receipt.conflict')
    const entry = d.queue.find(q => q.id === receiptId)
    if (entry) entry.paused = true
    d.receipt = null
  })
}

export function updateQueued(book: Notebook, id: string, nextText: string) {
  if (!nextText.trim()) return Promise.resolve()
  if (nextText.length > 24000) return Promise.reject(Error('invalid.text'))
  return book.change(d => {
    if (d.receipt || d.continuation) throw Error('outstanding')
    d.queue = d.queue.map(e => (e.id === id ? { ...e, draft: { ...e.draft, text: nextText } } : e))
  })
}

export function removeQueued(book: Notebook, id: string) {
  return book.change(d => {
    if (d.receipt || d.continuation) throw Error('outstanding')
    const pausedHead = d.queue[0]?.id === id && d.queue[0].paused
    d.queue = d.queue.filter(entry => entry.id !== id)
    if (pausedHead && d.queue[0]) d.queue[0].paused = true
  })
}

export function nextQueued(book: Notebook, chat: CordisXSessionProjection) {
  const first = book.data.queue[0]
  if (
    !first || book.data.creationUnverified || first.paused || book.data.modelChange || book.data.continuation
    || book.data.receipt || active(chat) || chat.state !== 'active'
  ) {
    return
  }
  // A stopped, missing or failed predecessor requires a user's decision.
  if (chat.turns.at(-1)?.id === first.after && chat.turns.at(-1)?.state === 'completed') return first
}
