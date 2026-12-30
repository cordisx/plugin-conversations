import type { CordisXPlatform, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { readInBackground } from './background-read.js'
import { type CordisXChannelTaskProjection, readChannelTaskProjection } from './channel-task.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import { normalizeSupportedControlActions } from './session-menu-actions.js'
import {
  areSessionStatusFieldsEqual,
  EXECUTION_STATUS_FIELD_KEYS,
  extractSessionStatusFields,
  hasExplicitExecutionStatusFields,
  hasExplicitSessionStatusFields,
  readSessionStatusFields,
} from './session-status.js'
import { key, normalizeSessionRef, type PersistedSessionRef, type Ref, same } from './session.js'

export const MAX_ARCHIVED_SESSIONS = 200

export type ArchivedRecordStatus = 'archived' | 'archiving' | 'restoring'

export type ArchivedSessionRecord = {
  readonly ref: PersistedSessionRef
  readonly hostId: string
  readonly model: { readonly providerId: string; readonly modelId: string }
  readonly cwd: string
  readonly title?: string
  readonly runtimeId?: string
  readonly runtimeLabel?: string
  readonly supportedControlActions?: readonly string[]
  readonly channelTask?: CordisXChannelTaskProjection
  readonly archivedAt: string
  readonly status?: ArchivedRecordStatus
  /** `true` when archived locally in plugin documents (runtime lacks native archive). */
  readonly localOnly?: true
}

export type SessionWithOptionalRuntime = CordisXSessionSummary & {
  readonly runtimeId?: string
  readonly runtimeLabel?: string
  readonly continuationEvents?: unknown
  readonly channelTask?: CordisXChannelTaskProjection
}

const DEFINITE_NO_EFFECT_CODES = new Set([
  'permission-undeclared',
  'permission-denied',
  'permission-scope-denied',
  'invalid-request',
  'invalid-provider',
  'invalid-model',
  'adapter-read-only',
  'adapter-unavailable',
  'unsupported',
  'not-supported',
  'unsupported-action',
  'method-not-found',
])

export function effectiveArchivedStatus(record: ArchivedSessionRecord): ArchivedRecordStatus {
  return record.status ?? 'archived'
}

export function isLocalArchivedRecord(record: ArchivedSessionRecord | undefined): boolean {
  return record?.localOnly === true
}

export function isLocallyArchivedSession(
  archived: Readonly<Record<string, ArchivedSessionRecord>>,
  ref: Ref,
): boolean {
  return isLocalArchivedRecord(archived[key(ref)])
}

export function filterLocallyArchivedSessions<T extends Pick<CordisXSessionSummary, 'ref'>>(
  sessions: readonly T[],
  archived: Readonly<Record<string, ArchivedSessionRecord>>,
): readonly T[] {
  if (sessions.length === 0) return sessions
  const hasLocal = Object.values(archived).some(isLocalArchivedRecord)
  if (!hasLocal) return sessions
  return sessions.filter(item => !isLocallyArchivedSession(archived, item.ref))
}

export function archivedRecordFromSummary(
  session: SessionWithOptionalRuntime,
  archivedAt: string = new Date().toISOString(),
  status: ArchivedRecordStatus = 'archived',
  localOnly?: boolean,
): ArchivedSessionRecord {
  const supportedControlActions = normalizeSupportedControlActions(session.supportedControlActions)
  const channelTask = readChannelTaskProjection(session)
  return {
    ref: normalizeSessionRef(session.ref),
    hostId: session.hostId,
    model: {
      providerId: session.model.providerId,
      modelId: session.model.modelId,
    },
    cwd: session.cwd,
    ...(session.title ? { title: session.title } : {}),
    ...(session.runtimeId ? { runtimeId: session.runtimeId } : {}),
    ...(session.runtimeLabel ? { runtimeLabel: session.runtimeLabel } : {}),
    ...(supportedControlActions !== undefined
      ? { supportedControlActions: supportedControlActions as CordisXSessionSummary['supportedControlActions'] }
      : {}),
    ...(channelTask ? { channelTask } : {}),
    archivedAt,
    status,
    ...(localOnly ? { localOnly: true as const } : {}),
  }
}

export function summaryFromArchivedRecord(record: ArchivedSessionRecord): SessionWithOptionalRuntime {
  const supportedControlActions = normalizeSupportedControlActions(record.supportedControlActions)
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: normalizeSessionRef(record.ref),
    hostId: record.hostId,
    ...(record.runtimeId ? { runtimeId: record.runtimeId } : {}),
    ...(record.runtimeLabel ? { runtimeLabel: record.runtimeLabel } : {}),
    ...(supportedControlActions !== undefined
      ? { supportedControlActions: supportedControlActions as CordisXSessionSummary['supportedControlActions'] }
      : {}),
    ...(record.channelTask ? { channelTask: record.channelTask } : {}),
    model: {
      providerId: record.model.providerId,
      modelId: record.model.modelId,
    },
    cwd: record.cwd,
    ...(record.title ? { title: record.title } : {}),
    state: 'archived',
  }
}

export function assertArchivedCapacity(
  archived: Readonly<Record<string, ArchivedSessionRecord>>,
  ref: Ref,
  limit: number = MAX_ARCHIVED_SESSIONS,
): void {
  const canonical = key(ref)
  if (!Object.hasOwn(archived, canonical) && Object.keys(archived).length >= limit) {
    throw Error('archived.limit.reached')
  }
}

/**
 * Insert or update an archived session record without ever silently evicting
 * existing entries. Throws `archived.limit.reached` if adding a new entry would
 * exceed the bounded limit.
 */
export function upsertArchivedRecord(
  archived: Readonly<Record<string, ArchivedSessionRecord>>,
  session: SessionWithOptionalRuntime,
  options?: {
    readonly archivedAt?: string
    readonly status?: ArchivedRecordStatus
    readonly localOnly?: boolean
    readonly limit?: number
  },
): Readonly<Record<string, ArchivedSessionRecord>> {
  const canonical = key(session.ref)
  const limit = options?.limit ?? MAX_ARCHIVED_SESSIONS
  assertArchivedCapacity(archived, session.ref, limit)
  const existing = archived[canonical]
  const record = archivedRecordFromSummary(
    session,
    options?.archivedAt ?? existing?.archivedAt,
    options?.status ?? 'archived',
    options?.localOnly,
  )
  return { ...archived, [canonical]: record }
}

export function setArchivedRecordStatus(
  archived: Readonly<Record<string, ArchivedSessionRecord>>,
  ref: Ref,
  status: ArchivedRecordStatus,
): Readonly<Record<string, ArchivedSessionRecord>> {
  const canonical = key(ref)
  const existing = archived[canonical]
  if (!existing || effectiveArchivedStatus(existing) === status) return archived
  return {
    ...archived,
    [canonical]: { ...existing, status },
  }
}

export function removeArchivedRecord(
  archived: Readonly<Record<string, ArchivedSessionRecord>>,
  ref: Ref,
): Readonly<Record<string, ArchivedSessionRecord>> {
  const canonical = key(ref)
  if (!Object.hasOwn(archived, canonical)) return archived
  const next = { ...archived }
  delete next[canonical]
  return next
}

export type ReconcileSnapshotToken = {
  readonly epoch: number
  readonly startedAtMs: number
}

export type ReconcileGuardOptions = {
  readonly guard?: ArchivedMutationTracker
  readonly token?: ReconcileSnapshotToken
}

/**
 * Coordinates monotonic operation epochs and in-flight archive/restore actions
 * so stale `tasks.list` / `tasks.read` / `readIfAuthorized` responses cannot
 * delete write-ahead or freshly confirmed archived recovery records.
 */
export class ArchivedMutationTracker {
  private epoch = 0
  private externalEpoch = 0
  private readonly inFlight = new Set<string>()
  private readonly keyEpoch = new Map<string, number>()

  currentEpoch(): number {
    return this.epoch
  }

  isInFlight(ref?: Ref): boolean {
    return ref ? this.inFlight.has(key(ref)) : this.inFlight.size > 0
  }

  begin(ref: Ref): () => void {
    const canonical = key(ref)
    this.epoch += 1
    this.keyEpoch.set(canonical, this.epoch)
    this.inFlight.add(canonical)
    let finished = false
    return () => {
      if (finished) return
      finished = true
      this.inFlight.delete(canonical)
      this.epoch += 1
      this.keyEpoch.set(canonical, this.epoch)
    }
  }

  noteExternalChange(): void {
    this.epoch += 1
    this.externalEpoch = this.epoch
  }

  captureSnapshot(startedAtMs: number = Date.now()): ReconcileSnapshotToken {
    return {
      epoch: this.epoch,
      startedAtMs,
    }
  }

  isStaleForSession(ref: Ref, token?: ReconcileSnapshotToken): boolean {
    const canonical = key(ref)
    if (this.inFlight.has(canonical)) return true
    if (!token) return false
    const lastKeyEpoch = this.keyEpoch.get(canonical) ?? 0
    return token.epoch < lastKeyEpoch || token.epoch < this.externalEpoch
  }

  canPruneRecord(record: ArchivedSessionRecord, token?: ReconcileSnapshotToken): boolean {
    if (effectiveArchivedStatus(record) !== 'archived') return false
    const canonical = key(record.ref)
    if (this.inFlight.has(canonical)) return false
    if (token) {
      const lastKeyEpoch = this.keyEpoch.get(canonical) ?? 0
      if (token.epoch < lastKeyEpoch || token.epoch < this.externalEpoch) return false
      const archivedAtMs = Date.parse(record.archivedAt)
      if (Number.isFinite(archivedAtMs)) {
        if (lastKeyEpoch === 0 && token.startedAtMs <= archivedAtMs) return false
        if (lastKeyEpoch > 0 && token.startedAtMs < archivedAtMs) return false
      }
    }
    return true
  }

  canConfirmArchived(record: ArchivedSessionRecord, token?: ReconcileSnapshotToken): boolean {
    if (effectiveArchivedStatus(record) === 'restoring') return false
    const canonical = key(record.ref)
    if (this.inFlight.has(canonical)) return false
    if (token) {
      const lastKeyEpoch = this.keyEpoch.get(canonical) ?? 0
      if (token.epoch < lastKeyEpoch || token.epoch < this.externalEpoch) return false
    }
    return true
  }
}

function canPruneArchivedRecord(
  record: ArchivedSessionRecord,
  options?: ReconcileGuardOptions,
  reason: 'active' | 'deleted' = 'deleted',
): boolean {
  if (reason === 'active' && isLocalArchivedRecord(record)) return false
  if (effectiveArchivedStatus(record) !== 'archived') return false
  if (options?.guard) return options.guard.canPruneRecord(record, options.token)
  if (options?.token) {
    const archivedAtMs = Date.parse(record.archivedAt)
    if (Number.isFinite(archivedAtMs) && options.token.startedAtMs <= archivedAtMs) return false
  }
  return true
}

function canConfirmArchivedRecord(
  record: ArchivedSessionRecord,
  options?: ReconcileGuardOptions,
): boolean {
  if (effectiveArchivedStatus(record) === 'restoring') return false
  if (options?.guard) return options.guard.canConfirmArchived(record, options.token)
  return true
}

/**
 * Reconcile a single Host-observed session summary into `archivedSessions`
 * without ever throwing, silently evicting existing entries at capacity,
 * or pruning unconfirmed/in-flight/stale records.
 */
export function observeArchivedSummary(
  archived: Readonly<Record<string, ArchivedSessionRecord>>,
  summary: SessionWithOptionalRuntime,
  options?: ReconcileGuardOptions & { readonly limit?: number },
): Readonly<Record<string, ArchivedSessionRecord>> {
  const limit = options?.limit ?? MAX_ARCHIVED_SESSIONS
  const canonical = key(summary.ref)
  const existing = archived[canonical]
  if (summary.state === 'active' || summary.state === 'deleted') {
    if (!existing) return archived
    if (summary.state === 'active' && isLocalArchivedRecord(existing)) {
      if (
        existing.title === summary.title
        && existing.model.modelId === summary.model.modelId
        && existing.model.providerId === summary.model.providerId
        && existing.runtimeId === summary.runtimeId
      ) return archived
      return upsertArchivedRecord(archived, summary, {
        archivedAt: existing.archivedAt,
        status: 'archived',
        localOnly: true,
        limit,
      })
    }
    if (!canPruneArchivedRecord(existing, options, summary.state)) return archived
    return removeArchivedRecord(archived, summary.ref)
  }
  if (summary.state !== 'archived') return archived
  if (existing) {
    if (!canConfirmArchivedRecord(existing, options)) return archived
    if (
      effectiveArchivedStatus(existing) === 'archived'
      && existing.title === summary.title
      && existing.model.modelId === summary.model.modelId
      && existing.model.providerId === summary.model.providerId
    ) return archived
    return upsertArchivedRecord(archived, summary, { status: 'archived', limit })
  }
  if (options?.guard?.isStaleForSession(summary.ref, options.token)) return archived
  if (Object.keys(archived).length >= limit) return archived
  return upsertArchivedRecord(archived, summary, { status: 'archived', limit })
}

/**
 * Reconcile persisted archived records against Host's live catalog without
 * ever removing unconfirmed (`archiving` / `restoring`), in-flight, or
 * newer-than-snapshot records.
 */
export function reconcileArchivedWithCatalog(
  archived: Readonly<Record<string, ArchivedSessionRecord>>,
  catalogSessions: readonly CordisXSessionSummary[],
  options?: ReconcileGuardOptions,
): Readonly<Record<string, ArchivedSessionRecord>> {
  if (!catalogSessions.length) return archived
  let next: Record<string, ArchivedSessionRecord> | undefined
  for (const session of catalogSessions) {
    const canonical = key(session.ref)
    const current = (next ?? archived)[canonical]
    if (!current) continue
    if (session.state === 'active' || session.state === 'deleted') {
      if (canPruneArchivedRecord(current, options, session.state)) {
        next ??= { ...archived }
        delete next[canonical]
      }
    } else if (session.state === 'archived' && canConfirmArchivedRecord(current, options)) {
      const updated = archivedRecordFromSummary(session, current.archivedAt, 'archived')
      if (
        effectiveArchivedStatus(current) !== 'archived'
        || updated.title !== current.title
        || updated.model.modelId !== current.model.modelId
        || updated.model.providerId !== current.model.providerId
        || updated.runtimeId !== current.runtimeId
      ) {
        next ??= { ...archived }
        next[canonical] = updated
      }
    }
  }
  return next ?? archived
}

export type ArchivedReconcileOutcome = {
  readonly archived: Readonly<Record<string, ArchivedSessionRecord>>
  readonly restoredSessions: readonly CordisXSessionSummary[]
  readonly entryTokens: Readonly<Record<string, ReconcileSnapshotToken>>
  readonly changed: boolean
}

/**
 * Silently verify persisted archived records using non-prompting `readIfAuthorized`.
 * Never invokes prompting `tasks.read`, never removes records on errors (including
 * `task-not-found`, which projection adapters may return for unprojected tasks),
 * and never prunes unconfirmed, in-flight, or newer-than-read records.
 */
export async function reconcileArchivedInBackground(
  platform: Pick<CordisXPlatform, 'tasks'>,
  archived: Readonly<Record<string, ArchivedSessionRecord>>,
  live: () => boolean = () => true,
  options?: {
    readonly guard?: ArchivedMutationTracker
    readonly now?: () => number
  },
): Promise<ArchivedReconcileOutcome> {
  const entries = Object.values(archived)
  if (entries.length === 0) return { archived, restoredSessions: [], entryTokens: {}, changed: false }

  const guard = options?.guard
  const now = options?.now ?? Date.now
  let next = archived
  let changed = false
  const restoredSessions: CordisXSessionSummary[] = []
  const entryTokens: Record<string, ReconcileSnapshotToken> = {}

  for (const record of entries) {
    if (!live()) break
    const canonical = key(record.ref)
    const entryToken = guard ? guard.captureSnapshot(now()) : { epoch: 0, startedAtMs: now() }
    entryTokens[canonical] = entryToken
    const outcome = await readInBackground(platform as CordisXPlatform, record.ref)
    if (!live()) break
    if (outcome.status === 'unsupported') break
    if (outcome.status === 'unauthorized') continue
    if (outcome.status === 'error') {
      // Never delete on read errors (including `task-not-found`), which do not prove deletion.
      continue
    }
    const chat = outcome.chat
    if (!same(chat.ref, record.ref)) continue
    if (chat.state === 'active') {
      if (canPruneArchivedRecord(record, { guard, token: entryToken }, 'active')) {
        next = removeArchivedRecord(next, record.ref)
        restoredSessions.push(chat)
        changed = true
      }
    } else if (chat.state === 'deleted') {
      if (canPruneArchivedRecord(record, { guard, token: entryToken }, 'deleted')) {
        next = removeArchivedRecord(next, record.ref)
        changed = true
      }
    } else if (chat.state === 'archived' && canConfirmArchivedRecord(record, { guard, token: entryToken })) {
      const updated = archivedRecordFromSummary(chat, record.archivedAt, 'archived')
      if (
        effectiveArchivedStatus(record) !== 'archived'
        || updated.title !== record.title
        || updated.model.modelId !== record.model.modelId
        || updated.model.providerId !== record.model.providerId
        || updated.runtimeId !== record.runtimeId
      ) {
        next = { ...next, [canonical]: updated }
        changed = true
      }
    }
  }

  return { archived: next, restoredSessions, entryTokens, changed }
}

function sameRecordVersion(a: ArchivedSessionRecord, b: ArchivedSessionRecord): boolean {
  return a.archivedAt === b.archivedAt && effectiveArchivedStatus(a) === effectiveArchivedStatus(b)
}

export function mergeArchivedReconcile(
  currentArchived: Readonly<Record<string, ArchivedSessionRecord>>,
  snapshotChecked: Readonly<Record<string, ArchivedSessionRecord>>,
  reconciled: Readonly<Record<string, ArchivedSessionRecord>>,
  options?: ReconcileGuardOptions & {
    readonly entryTokens?: Readonly<Record<string, ReconcileSnapshotToken>>
  },
): Readonly<Record<string, ArchivedSessionRecord>> {
  let next = currentArchived
  for (const [keyId, checkedRecord] of Object.entries(snapshotChecked)) {
    const currentRecord = next[keyId]
    if (!currentRecord || !sameRecordVersion(currentRecord, checkedRecord)) continue
    const token = options?.entryTokens?.[keyId] ?? options?.token
    const guardOpts: ReconcileGuardOptions = { guard: options?.guard, token }
    if (!Object.hasOwn(reconciled, keyId)) {
      if (!canPruneArchivedRecord(currentRecord, guardOpts)) continue
      const copy = { ...next }
      delete copy[keyId]
      next = copy
    } else if (reconciled[keyId] !== checkedRecord) {
      if (!canConfirmArchivedRecord(currentRecord, guardOpts)) continue
      next = { ...next, [keyId]: reconciled[keyId]! }
    }
  }
  return next
}

export function projectionToSummary(
  chat: SessionWithOptionalRuntime,
): SessionWithOptionalRuntime {
  const supportedControlActions = normalizeSupportedControlActions(chat.supportedControlActions)
  const continuationEvents = Reflect.get(chat, 'continuationEvents')
  const channelTask = readChannelTaskProjection(chat)
  const statusFields = Array.isArray(Reflect.get(chat, 'turns'))
    ? extractSessionStatusFields(chat as unknown as CordisXSessionProjection)
    : readSessionStatusFields(chat)
  return {
    contract: chat.contract,
    schemaVersion: chat.schemaVersion,
    ref: chat.ref,
    hostId: chat.hostId,
    ...(chat.runtimeId ? { runtimeId: chat.runtimeId } : {}),
    ...(chat.runtimeLabel ? { runtimeLabel: chat.runtimeLabel } : {}),
    ...(supportedControlActions !== undefined
      ? { supportedControlActions: supportedControlActions as CordisXSessionSummary['supportedControlActions'] }
      : {}),
    ...(chat.accountId ? { accountId: chat.accountId } : {}),
    model: chat.model,
    cwd: chat.cwd,
    ...(chat.title ? { title: chat.title } : {}),
    state: chat.state,
    ...(chat.createdAt ? { createdAt: chat.createdAt } : {}),
    ...(chat.updatedAt ? { updatedAt: chat.updatedAt } : {}),
    ...(continuationEvents !== undefined ? { continuationEvents } : {}),
    ...(channelTask ? { channelTask } : {}),
    ...statusFields,
  }
}

export function mergeSessionLists(
  primary: readonly CordisXSessionSummary[],
  secondary: readonly CordisXSessionSummary[],
): readonly CordisXSessionSummary[] {
  if (!secondary.length) return primary
  const seen = new Map<string, CordisXSessionSummary>()
  for (const item of primary) seen.set(key(item.ref), item)
  for (const item of secondary) {
    const k = key(item.ref)
    if (!seen.has(k)) seen.set(k, item)
  }
  return [...seen.values()]
}

function sameControlActions(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every((item, index) => item === b[index])
}

export function patchSessionSummaryList(
  rows: readonly SessionWithOptionalRuntime[],
  summary: SessionWithOptionalRuntime,
  insertMissing: boolean,
): readonly SessionWithOptionalRuntime[] {
  const current = rows.find(row => same(row.ref, summary.ref))
  if (!current) return insertMissing ? [summary, ...rows] : rows
  const nextActions = summary.supportedControlActions ?? current.supportedControlActions
  const nextContinuationEvents = summary.continuationEvents !== undefined
    ? summary.continuationEvents
    : current.continuationEvents
  const sameContinuation = current.continuationEvents === nextContinuationEvents
    || JSON.stringify(current.continuationEvents ?? null) === JSON.stringify(nextContinuationEvents ?? null)
  const incomingChannelTask = readChannelTaskProjection(summary)
  const currentChannelTask = readChannelTaskProjection(current)
  const nextChannelTask = incomingChannelTask ?? currentChannelTask
  const sameChannelTask = JSON.stringify(currentChannelTask ?? null) === JSON.stringify(nextChannelTask ?? null)
  const incomingHasExecStatus = hasExplicitExecutionStatusFields(summary)
  const incomingStatus = hasExplicitSessionStatusFields(summary) ? readSessionStatusFields(summary) : undefined
  const mergedStatus = incomingStatus === undefined
    ? undefined
    : {
      ...(incomingHasExecStatus ? {} : Object.fromEntries(
        EXECUTION_STATUS_FIELD_KEYS
          .map(field => [field, Reflect.get(current, field)] as const)
          .filter(([, value]) => value !== undefined),
      )),
      ...(incomingStatus.connectionState === undefined && Reflect.get(current, 'connectionState') !== undefined
        ? { connectionState: Reflect.get(current, 'connectionState') }
        : {}),
      ...(incomingStatus.historySource === undefined && Reflect.get(current, 'historySource') !== undefined
        ? { historySource: Reflect.get(current, 'historySource') }
        : {}),
      ...incomingStatus,
    }
  const sameStatus = mergedStatus === undefined || areSessionStatusFieldsEqual(current, mergedStatus)
  const nextUpdatedAt = (() => {
    if (!summary.updatedAt) return current.updatedAt
    if (!current.updatedAt) return summary.updatedAt
    const nextMs = Date.parse(summary.updatedAt)
    const curMs = Date.parse(current.updatedAt)
    return !Number.isFinite(curMs) || (Number.isFinite(nextMs) && nextMs >= curMs)
      ? summary.updatedAt
      : current.updatedAt
  })()
  if (
    current.title === summary.title
    && current.model.modelId === summary.model.modelId
    && current.model.providerId === summary.model.providerId
    && current.state === summary.state
    && current.updatedAt === nextUpdatedAt
    && sameControlActions(current.supportedControlActions, nextActions)
    && sameContinuation
    && sameChannelTask
    && sameStatus
  ) return rows
  return rows.map(row => {
    if (row !== current) return row
    const base: Record<string, unknown> = {
      ...row,
      title: summary.title,
      model: summary.model,
      state: summary.state,
    }
    if (nextUpdatedAt) base.updatedAt = nextUpdatedAt
    if (nextActions !== undefined) base.supportedControlActions = nextActions
    if (nextContinuationEvents !== undefined) base.continuationEvents = nextContinuationEvents
    if (nextChannelTask !== undefined) base.channelTask = nextChannelTask
    if (mergedStatus !== undefined) {
      if (incomingHasExecStatus) {
        for (const field of EXECUTION_STATUS_FIELD_KEYS) {
          delete base[field]
        }
      }
      Object.assign(base, mergedStatus)
    }
    return base as unknown as SessionWithOptionalRuntime
  })
}

/**
 * Shared freshness check for any observed Host read/projection result regardless
 * of state (`active`, `archived`, `deleted`, etc.). Prevents stale or in-flight
 * overlapping reads from rolling back detail views or active lists.
 */
export function shouldAcceptObservedSession(
  ref: Ref,
  options?: ReconcileGuardOptions,
): boolean {
  if (!options?.guard) return true
  return !options.guard.isStaleForSession(ref, options.token)
}

export function applyObservedSessionToList(
  rows: readonly CordisXSessionSummary[],
  summary: SessionWithOptionalRuntime,
  options: ReconcileGuardOptions & { readonly insertMissing: boolean },
): readonly CordisXSessionSummary[] {
  if (!shouldAcceptObservedSession(summary.ref, options)) return rows
  if (summary.state === 'archived' || summary.state === 'deleted') {
    return rows.filter(row => !same(row.ref, summary.ref))
  }
  return patchSessionSummaryList(rows, summary, options.insertMissing && summary.state === 'active')
}

export type ProjectedReadTicket = {
  readonly seq: number
  readonly token?: ReconcileSnapshotToken
}

export type ProjectedReadGate = {
  readonly beginRead: () => ProjectedReadTicket
  readonly accept: <T extends { readonly ref: Ref }>(
    projected: T,
    ticket: ProjectedReadTicket,
    onAccept: (projected: T, token?: ReconcileSnapshotToken) => void,
  ) => boolean
}

/**
 * Common read-acceptance gate for detail views (`ChatPane`): rejects both
 * out-of-order read completions and responses captured before an in-flight or
 * newer archive/restore transition, before `showChat` or `updateSummary` runs.
 */
export function createProjectedReadGate(
  getGuard?: () => ArchivedMutationTracker | undefined,
): ProjectedReadGate {
  let latestSeq = 0
  return {
    beginRead() {
      latestSeq += 1
      return { seq: latestSeq, token: getGuard?.()?.captureSnapshot() }
    },
    accept(projected, ticket, onAccept) {
      if (ticket.seq < latestSeq) return false
      if (!shouldAcceptObservedSession(projected.ref, { guard: getGuard?.(), token: ticket.token })) return false
      onAccept(projected, ticket.token)
      return true
    },
  }
}

export type ArchivedMutator = (
  edit: (
    archived: Readonly<Record<string, ArchivedSessionRecord>>,
  ) => Readonly<Record<string, ArchivedSessionRecord>>,
) => Promise<Readonly<Record<string, ArchivedSessionRecord>>>

export type TwoPhaseArchiveOutcome =
  | {
    readonly action: 'archive' | 'restore'
    readonly session: CordisXSessionSummary
    readonly persisted: true
  }
  | {
    readonly action: 'archive' | 'restore'
    readonly session: CordisXSessionSummary
    readonly persisted: false
    readonly persistenceError: unknown
  }

/**
 * Two-phase crash-safe archive/restore over `ctx.documents` + Host `tasks.control`:
 * 1. Persist write-ahead intent (`archiving` / `restoring`) and enforce capacity
 *    BEFORE calling Host. If pre-write fails, Host is never invoked.
 * 2. Call Host `tasks.control` and verify exact `ref`, `action`, and resulting state.
 *    - Definite no-effect Host errors revert the write-ahead intent cleanly.
 *    - Ambiguous Host errors retain the unconfirmed `archiving` / `restoring` entry
 *      for reload-safe verification/retry without claiming success.
 * 3. Confirm/remove the persisted record after Host confirmation. If this final
 *    write fails or is interrupted, the write-ahead record stays durably available
 *    for recovery and the caller receives `persisted: false` to surface the error.
 */
export async function runTwoPhaseArchiveOrRestore(input: {
  readonly platform: Pick<CordisXPlatform, 'tasks'>
  readonly canTaskControl: boolean
  readonly session: SessionWithOptionalRuntime
  readonly action?: 'archive' | 'restore'
  readonly currentArchived: Readonly<Record<string, ArchivedSessionRecord>>
  readonly persistArchived: ArchivedMutator
  readonly guard?: ArchivedMutationTracker
  readonly limit?: number
  readonly now?: () => string
}): Promise<TwoPhaseArchiveOutcome> {
  if (!input.canTaskControl) throw Error('adapter-unavailable')
  const action = input.action ?? (input.session.state === 'archived' ? 'restore' : 'archive')
  const limit = input.limit ?? MAX_ARCHIVED_SESSIONS
  const now = input.now ?? (() => new Date().toISOString())
  const canonical = key(input.session.ref)

  if (action === 'archive') {
    assertArchivedCapacity(input.currentArchived, input.session.ref, limit)
    const releaseGuard = input.guard?.begin(input.session.ref)
    try {
      const timestamp = now()
      // Phase 1: Write-ahead intent. If this fails, Host is never called.
      await input.persistArchived(archived =>
        upsertArchivedRecord(archived, input.session, {
          archivedAt: timestamp,
          status: 'archiving',
          limit,
        })
      )

      // Phase 2: Execute Host archive.
      let result: Awaited<ReturnType<CordisXPlatform['tasks']['control']>>
      try {
        result = await input.platform.tasks.control({ action: 'archive', session: input.session.ref })
      } catch (error) {
        // Ambiguous transport/runtime failure: keep 'archiving' pending entry for recovery.
        throw error
      }

      if (!result.ok) {
        if (DEFINITE_NO_EFFECT_CODES.has(result.error.code)) {
          await input.persistArchived(archived => {
            const entry = archived[canonical]
            if (entry && entry.status === 'archiving') return removeArchivedRecord(archived, input.session.ref)
            return archived
          }).catch(() => {/* Keep pending entry if rollback write also fails. */})
        }
        throw Error(result.error.code)
      }

      if (result.value.action !== 'archive' || !same(result.value.session.ref, input.session.ref)) {
        throw Error('wrong.ref')
      }
      if (result.value.session.state !== 'archived') {
        throw Error('chat.changed')
      }

      // Phase 3: Confirm persisted archived status.
      const confirmedArchived = result.value.session
      try {
        await input.persistArchived(archived =>
          upsertArchivedRecord(archived, confirmedArchived as SessionWithOptionalRuntime, {
            archivedAt: timestamp,
            status: 'archived',
            limit,
          })
        )
        return { action: 'archive', session: confirmedArchived, persisted: true }
      } catch (persistenceError) {
        // Host archived the session and Phase 1 preserved the recovery entry as 'archiving'.
        return { action: 'archive', session: confirmedArchived, persisted: false, persistenceError }
      }
    } finally {
      releaseGuard?.()
    }
  }

  // Restore flow
  const priorEntry = input.currentArchived[canonical]
  const priorStatus: ArchivedRecordStatus = priorEntry ? effectiveArchivedStatus(priorEntry) : 'archived'
  const releaseGuard = input.guard?.begin(input.session.ref)
  try {
    if (priorEntry) {
      // Phase 1: Persist 'restoring' write-ahead intent before calling Host.
      await input.persistArchived(archived =>
        Object.hasOwn(archived, canonical)
          ? setArchivedRecordStatus(archived, input.session.ref, 'restoring')
          : archived
      )
    }

    // Phase 2: Execute Host restore.
    let result: Awaited<ReturnType<CordisXPlatform['tasks']['control']>>
    try {
      result = await input.platform.tasks.control({ action: 'restore', session: input.session.ref })
    } catch (error) {
      throw error
    }

    if (!result.ok) {
      if (priorEntry && priorStatus !== 'restoring' && DEFINITE_NO_EFFECT_CODES.has(result.error.code)) {
        await input.persistArchived(archived => {
          const current = archived[canonical]
          if (current && current.status === 'restoring') {
            return setArchivedRecordStatus(archived, input.session.ref, priorStatus)
          }
          return archived
        }).catch(() => {/* Retain 'restoring' pending verification state if revert write fails. */})
      }
      throw Error(result.error.code)
    }

    if (result.value.action !== 'restore' || !same(result.value.session.ref, input.session.ref)) {
      throw Error('wrong.ref')
    }
    if (result.value.session.state !== 'active') {
      throw Error('chat.changed')
    }

    // Phase 3: Remove confirmed active session from archived recovery list.
    const confirmedRestored = result.value.session
    if (!priorEntry) {
      return { action: 'restore', session: confirmedRestored, persisted: true }
    }
    try {
      await input.persistArchived(archived => removeArchivedRecord(archived, confirmedRestored.ref))
      return { action: 'restore', session: confirmedRestored, persisted: true }
    } catch (persistenceError) {
      // Host confirmed active; leave 'restoring' entry to self-heal or retry and surface error.
      return { action: 'restore', session: confirmedRestored, persisted: false, persistenceError }
    }
  } finally {
    releaseGuard?.()
  }
}

export function filterActiveCatalogRows(
  catalogSessions: readonly CordisXSessionSummary[],
  archivedNow: Readonly<Record<string, ArchivedSessionRecord>> | undefined,
  archiveGuard: ArchivedMutationTracker,
  catalogToken: ReturnType<ArchivedMutationTracker['captureSnapshot']>,
): readonly CordisXSessionSummary[] {
  const activeCatalog = catalogSessions.filter(s => !readNativeSessionMetadata(s).archived)
  if (!archivedNow) return activeCatalog
  return activeCatalog.filter(s => {
    const record = archivedNow[key(s.ref)]
    if (!record) return true
    if (isLocalArchivedRecord(record)) return false
    return !archiveGuard.isStaleForSession(s.ref, catalogToken)
  })
}
