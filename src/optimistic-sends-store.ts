import type { CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import { stripInlineCodexImageTags } from './codex-structured-comments.js'
import type { StagedTurnFile } from './composer-attachments.js'
import { parseUserAttachmentSummary } from './history-activity.js'
import type { Copy } from './locales.js'
import { diagnostic } from './locales.js'
import { readSystemNoticeMatchKey } from './message-envelope.js'
import type { QuoteChip } from './quote-attachment.js'
import type { Draft, DraftAnnotation } from './session.js'
import type { CordisXStagedAttachment } from './staged-attachments.js'
import { normalizeTurnPromptText } from './turn-reconciliation.js'
import type { PendingUiReviewComment } from './ui-review-comments.js'
import type { HostFileReferencePayload, WorkspaceFileReference } from './workspace-mentions.js'

const TIMESTAMP_PROXIMITY_MS = 10 * 60_000
const CLOCK_SKEW_MS = 60_000
const MAX_OPTIMISTIC_SENDS_PER_SESSION = 20
const STORAGE_KEY = 'cordisx:conversations:optimistic-sends:v1'
const MAX_PERSISTED_SESSIONS = 20
const MAX_PERSISTED_ENTRIES_PER_SESSION = 10
const PERSISTED_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_PERSISTED_BYTES = 512 * 1024

const DEFINITE_FAILURE_CODES = new Set<string>([
  'permission-undeclared',
  'permission-denied',
  'permission-scope-denied',
  'invalid-request',
  'invalid-model',
  'invalid-provider',
  'invalid.text',
  'handoff.long',
  'adapter-read-only',
  'task-not-found',
  'turn-not-found',
  'turn.ended',
  'chat.changed',
  'wrong.model',
  'wrong.ref',
  'wrong.receipt',
  'target.unavailable',
  'target.busy',
  'resume.needed',
  'unverified.session',
  'outstanding',
  'conflict',
  'attach.block.host',
  'attach.block.readonly',
  'attach.block.permission',
  'attach.block.model',
  'attach.block.images',
  'attach.block.running',
  'attach.block.continuation',
  'continuation.rejected',
  'continuation.destination-ready',
  'continuation.destination-draft-conflict',
  'continuation.settings-unconfirmed',
])

const UNCERTAIN_FAILURE_CODES = new Set<string>([
  'receipt.result-unknown',
  'adapter-failure',
  'adapter-unavailable',
  'continuation.unknown',
  'attach.uncertain',
  'unknown',
])

const UNCERTAIN_MESSAGE_PATTERN =
  /timeout|timed out|abort|network|failed to fetch|load failed|econnreset|econnrefused|epipe|socket|disconnect|offline|\b50[234]\b/iu

export type OptimisticSendStatus = 'sending' | 'sent' | 'failed' | 'uncertain'

export type OptimisticSendImagePreview = {
  readonly id: string
  readonly alt: string
  readonly directSrc?: string
  readonly stagedId?: string
}

export type OptimisticSendSnapshot = {
  readonly editorDraft: Draft
  readonly sourceDraft: Draft
  readonly quotes: readonly QuoteChip[]
  readonly annotations: readonly DraftAnnotation[]
  readonly reviewComments: readonly PendingUiReviewComment[]
  readonly fileReferences: readonly WorkspaceFileReference[]
  readonly fileReferencesPayload?: readonly HostFileReferencePayload[]
  readonly stagedAttachments: readonly CordisXStagedAttachment[]
  readonly expectedTurnId?: string
  readonly overrideText?: string
  readonly hadVolatileLegacyFiles?: boolean
}

export type OptimisticSendEntry = {
  readonly id: string
  readonly sessionKey: string
  readonly mode: 'send' | 'steer'
  readonly composedText: string
  readonly normalizedText: string
  readonly imagePreviews: readonly OptimisticSendImagePreview[]
  readonly fileNames: readonly string[]
  readonly createdAt: number
  readonly updatedAt: number
  readonly turnId?: string
  readonly inputId?: string
  readonly baselineTurnCount: number
  readonly baselineTurnIds: readonly string[]
  readonly baselineUserItemIds: readonly string[]
  readonly status: OptimisticSendStatus
  readonly retrying?: boolean
  readonly needsBookDraftCleanup?: boolean
  readonly errorMessage?: string
  readonly errorCode?: string
  readonly snapshot: OptimisticSendSnapshot
}

const EMPTY_LIST: readonly OptimisticSendEntry[] = []

const entriesBySession = new Map<string, readonly OptimisticSendEntry[]>()
const volatileFilesBySendId = new Map<string, readonly StagedTurnFile[]>()
const dispatchQueueTailBySession = new Map<string, Promise<unknown>>()
const listeners = new Set<() => void>()
let hydratedFromStorage = false

function getStorage(): Storage | undefined {
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : undefined
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isValidDraft(value: unknown): value is Draft {
  if (!isRecord(value)) return false
  return typeof value.text === 'string'
    && typeof value.note === 'string'
    && (value.noteLabel === undefined || typeof value.noteLabel === 'string')
}

function sanitizeEntryForPersistence(entry: OptimisticSendEntry): OptimisticSendEntry {
  const imagePreviews = entry.imagePreviews
    .filter(preview => preview.stagedId || !(preview.directSrc && preview.directSrc.startsWith('data:')))
    .map(preview => {
      if (preview.directSrc && preview.directSrc.startsWith('data:')) {
        const { directSrc: _stripped, ...rest } = preview
        return rest
      }
      return preview
    })
  const reviewComments = entry.snapshot.reviewComments.map(comment => {
    if (
      comment.screenshotDataUrl
      && (comment.screenshotDataUrl.startsWith('data:') || comment.screenshotDataUrl.length > 2048)
    ) {
      const { screenshotDataUrl: _stripped, ...rest } = comment
      return rest
    }
    return comment
  })
  const { retrying: _retrying, ...restEntry } = entry
  return {
    ...restEntry,
    imagePreviews,
    snapshot: {
      ...entry.snapshot,
      reviewComments,
    },
  }
}

function isValidPersistedEntry(raw: unknown, now: number): raw is OptimisticSendEntry {
  if (!isRecord(raw)) return false
  if (typeof raw.id !== 'string' || !raw.id.trim()) return false
  if (typeof raw.sessionKey !== 'string' || !raw.sessionKey.trim()) return false
  if (raw.mode !== 'send' && raw.mode !== 'steer') return false
  if (typeof raw.composedText !== 'string') return false
  if (!Array.isArray(raw.imagePreviews) || !Array.isArray(raw.fileNames)) return false
  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt)) return false
  if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt)) return false
  if (now - raw.updatedAt > PERSISTED_TTL_MS) return false
  if (typeof raw.baselineTurnCount !== 'number' || !Number.isFinite(raw.baselineTurnCount)) return false
  if (!Array.isArray(raw.baselineTurnIds) || !Array.isArray(raw.baselineUserItemIds)) return false
  if (raw.status !== 'sending' && raw.status !== 'sent' && raw.status !== 'failed' && raw.status !== 'uncertain') {
    return false
  }
  const snapshot = raw.snapshot
  if (!isRecord(snapshot)) return false
  if (!isValidDraft(snapshot.editorDraft) || !isValidDraft(snapshot.sourceDraft)) return false
  if (
    !Array.isArray(snapshot.quotes)
    || !Array.isArray(snapshot.annotations)
    || !Array.isArray(snapshot.reviewComments)
    || !Array.isArray(snapshot.fileReferences)
    || !Array.isArray(snapshot.stagedAttachments)
  ) return false
  return true
}

function persistStoreToStorage(): void {
  const storage = getStorage()
  if (!storage) return
  try {
    const candidates: Array<{
      readonly sessionKey: string
      readonly latestUpdatedAt: number
      readonly entries: OptimisticSendEntry[]
    }> = []
    for (const [sessionKey, entries] of entriesBySession) {
      const persistable = entries
        .filter(entry => entry.status !== 'sent')
        .slice(-MAX_PERSISTED_ENTRIES_PER_SESSION)
        .map(sanitizeEntryForPersistence)
      if (persistable.length === 0) continue
      const latestUpdatedAt = persistable.reduce((max, item) => Math.max(max, item.updatedAt), 0)
      candidates.push({ sessionKey, latestUpdatedAt, entries: persistable })
    }
    if (candidates.length === 0) {
      storage.removeItem(STORAGE_KEY)
      return
    }
    candidates.sort((a, b) => b.latestUpdatedAt - a.latestUpdatedAt)
    const bounded = candidates.slice(0, MAX_PERSISTED_SESSIONS)
    const encode = () => {
      const sessions: Record<string, OptimisticSendEntry[]> = {}
      for (const item of bounded) sessions[item.sessionKey] = item.entries
      return JSON.stringify({ version: 1, sessions })
    }
    let payload = encode()
    while (bounded.length > 0 && payload.length > MAX_PERSISTED_BYTES) {
      const oldest = bounded[bounded.length - 1]!
      if (oldest.entries.length > 1) oldest.entries.shift()
      else bounded.pop()
      payload = encode()
    }
    if (bounded.length === 0) {
      storage.removeItem(STORAGE_KEY)
      return
    }
    while (bounded.length > 0) {
      try {
        storage.setItem(STORAGE_KEY, payload)
        return
      } catch {
        const oldest = bounded[bounded.length - 1]!
        if (oldest.entries.length > 1) oldest.entries.shift()
        else bounded.pop()
        if (bounded.length === 0) return
        payload = encode()
      }
    }
  } catch {
    // Best-effort client persistence.
  }
}

function ensureHydratedFromStorage(): void {
  if (hydratedFromStorage) return
  hydratedFromStorage = true
  const storage = getStorage()
  if (!storage) return
  let raw: string | null = null
  try {
    raw = storage.getItem(STORAGE_KEY)
  } catch {
    return
  }
  if (!raw) return
  let needsRewrite = false
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.sessions)) {
      storage.removeItem(STORAGE_KEY)
      return
    }
    const now = Date.now()
    for (const [sessionKey, rawList] of Object.entries(parsed.sessions)) {
      if (!Array.isArray(rawList)) {
        needsRewrite = true
        continue
      }
      const restored: OptimisticSendEntry[] = []
      for (const item of rawList) {
        if (!isValidPersistedEntry(item, now)) {
          needsRewrite = true
          continue
        }
        if (item.status === 'sent') {
          needsRewrite = true
          continue
        }
        const normalizedText = normalizeTurnPromptText(item.composedText)
        const base: OptimisticSendEntry = {
          ...item,
          sessionKey,
          normalizedText,
          retrying: undefined,
        }
        if (item.status === 'sending') {
          needsRewrite = true
          restored.push({
            ...base,
            status: 'uncertain',
            errorMessage: undefined,
            errorCode: item.errorCode ?? 'page.reloaded',
          })
        } else {
          restored.push(base)
        }
      }
      if (restored.length > 0) {
        entriesBySession.set(sessionKey, restored.slice(-MAX_PERSISTED_ENTRIES_PER_SESSION))
      } else if (rawList.length > 0) {
        needsRewrite = true
      }
    }
  } catch {
    try {
      storage.removeItem(STORAGE_KEY)
    } catch {
      // Ignore storage cleanup failures.
    }
    return
  }
  if (needsRewrite) persistStoreToStorage()
}

/** Whether an optimistic dispatch task is currently running or queued for `sessionKey`. */
export function hasPendingOptimisticDispatch(sessionKey: string): boolean {
  return dispatchQueueTailBySession.has(sessionKey)
}

/**
 * Serialize background optimistic RPC dispatches per session in FIFO order.
 * Survives unmount/remount so switching chats never drops or reorders in-flight sends.
 */
export function enqueueOptimisticDispatch<T>(
  sessionKey: string,
  task: () => Promise<T>,
): Promise<T> {
  const prev = dispatchQueueTailBySession.get(sessionKey) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(task)
  const tracked = next.then(() => undefined, () => undefined).finally(() => {
    if (dispatchQueueTailBySession.get(sessionKey) === tracked) {
      dispatchQueueTailBySession.delete(sessionKey)
    }
  })
  dispatchQueueTailBySession.set(sessionKey, tracked)
  return next
}

/**
 * Classify whether `book.data.receipt` genuinely blocks composer actions or is already
 * owned by an active/uncertain optimistic send bubble in `optimistic-sends-store`.
 */
export function computeOptimisticReceiptState(
  receipt: { readonly withFiles?: true } | null | undefined,
  entries: readonly OptimisticSendEntry[],
): {
  readonly hasActiveOptimisticSend: boolean
  readonly hasUncertainOptimisticSend: boolean
  readonly hasBlockingReceipt: boolean
  readonly receiptOwnedByOptimisticSend: boolean
} {
  const hasActiveOptimisticSend = entries.some(entry => entry.status === 'sending' || entry.status === 'sent')
  const hasUncertainOptimisticSend = entries.some(entry => entry.status === 'uncertain')
  const hasBlockingReceipt = Boolean(
    receipt && (receipt.withFiles || (!hasActiveOptimisticSend && !hasUncertainOptimisticSend)),
  )
  return {
    hasActiveOptimisticSend,
    hasUncertainOptimisticSend,
    hasBlockingReceipt,
    receiptOwnedByOptimisticSend: Boolean(receipt && !hasBlockingReceipt),
  }
}

function emitChange(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      // Keep store fan-out resilient to subscriber exceptions.
    }
  }
}

export function subscribeOptimisticSends(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getOptimisticSends(sessionKey: string): readonly OptimisticSendEntry[] {
  ensureHydratedFromStorage()
  return entriesBySession.get(sessionKey) ?? EMPTY_LIST
}

export function setOptimisticSendVolatileFiles(id: string, files: readonly StagedTurnFile[] | undefined): void {
  if (!files || files.length === 0) {
    volatileFilesBySendId.delete(id)
    return
  }
  volatileFilesBySendId.set(id, [...files])
}

export function getOptimisticSendVolatileFiles(id: string): readonly StagedTurnFile[] | undefined {
  return volatileFilesBySendId.get(id)
}

export function hasOptimisticSendVolatileFiles(id: string): boolean {
  const files = volatileFilesBySendId.get(id)
  return Boolean(files && files.length > 0)
}

export function clearOptimisticSendVolatileFiles(id: string): void {
  volatileFilesBySendId.delete(id)
}

/** Format an outgoing `Draft` (text + optional note) identically to `session.ts` and `turn-reconciliation.ts`. */
export function formatOptimisticDraftText(draft: Draft): string {
  const hasText = draft.text.trim().length > 0
  const hasNote = draft.note.trim().length > 0
  if (!hasText && !hasNote) return ''
  const noteSection = `[${draft.noteLabel ?? '用户批注'}]\n${draft.note}`
  if (hasText && hasNote) return `${draft.text}\n\n${noteSection}`
  return hasText ? draft.text : noteSection
}

export function createOptimisticSendEntry(input: {
  readonly id?: string
  readonly sessionKey: string
  readonly mode: 'send' | 'steer'
  readonly composedText: string
  readonly imagePreviews?: readonly OptimisticSendImagePreview[]
  readonly fileNames?: readonly string[]
  readonly createdAt?: number
  readonly turnId?: string
  readonly baselineTurnCount: number
  readonly baselineTurnIds: readonly string[]
  readonly baselineUserItemIds?: readonly string[]
  readonly needsBookDraftCleanup?: boolean
  readonly snapshot: OptimisticSendSnapshot
}): OptimisticSendEntry {
  const now = input.createdAt ?? Date.now()
  return {
    id: input.id ?? crypto.randomUUID(),
    sessionKey: input.sessionKey,
    mode: input.mode,
    composedText: input.composedText,
    normalizedText: normalizeTurnPromptText(input.composedText),
    imagePreviews: input.imagePreviews ? [...input.imagePreviews] : [],
    fileNames: input.fileNames ? [...input.fileNames] : [],
    createdAt: now,
    updatedAt: now,
    ...(input.turnId ? { turnId: input.turnId } : {}),
    baselineTurnCount: input.baselineTurnCount,
    baselineTurnIds: [...input.baselineTurnIds],
    baselineUserItemIds: input.baselineUserItemIds ? [...input.baselineUserItemIds] : [],
    status: 'sending',
    ...(input.needsBookDraftCleanup ? { needsBookDraftCleanup: true } : {}),
    snapshot: input.snapshot,
  }
}

export function addOptimisticSend(
  entry: OptimisticSendEntry,
  volatileFiles?: readonly StagedTurnFile[],
): OptimisticSendEntry {
  ensureHydratedFromStorage()
  if (volatileFiles && volatileFiles.length > 0) {
    setOptimisticSendVolatileFiles(entry.id, volatileFiles)
  }
  const current = entriesBySession.get(entry.sessionKey) ?? EMPTY_LIST
  const existingIdx = current.findIndex(item => item.id === entry.id)
  const next = existingIdx >= 0
    ? current.map((item, idx) => (idx === existingIdx ? entry : item))
    : [...current, entry].slice(-MAX_OPTIMISTIC_SENDS_PER_SESSION)
  entriesBySession.set(entry.sessionKey, next)
  persistStoreToStorage()
  emitChange()
  return entry
}

export function updateOptimisticSend(
  sessionKey: string,
  id: string,
  updater: (entry: OptimisticSendEntry) => OptimisticSendEntry,
): OptimisticSendEntry | undefined {
  ensureHydratedFromStorage()
  const current = entriesBySession.get(sessionKey)
  if (!current || current.length === 0) return undefined
  const idx = current.findIndex(item => item.id === id)
  if (idx < 0) return undefined
  const prev = current[idx]!
  const updated = updater(prev)
  if (updated === prev) return prev
  const next = [...current]
  next[idx] = updated
  entriesBySession.set(sessionKey, next)
  persistStoreToStorage()
  emitChange()
  return updated
}

export function markOptimisticSendBookDraftCleaned(sessionKey: string, id: string): void {
  updateOptimisticSend(sessionKey, id, entry => {
    if (!entry.needsBookDraftCleanup) return entry
    const { needsBookDraftCleanup: _cleared, ...rest } = entry
    return rest
  })
}

export function isStalePreSendDraft(bookDraft: Draft, sentDraft: Draft): boolean {
  if (!bookDraft.text.trim() && !bookDraft.note.trim()) return false
  const textTrimmed = bookDraft.text.trimEnd()
  const noteTrimmed = bookDraft.note.trimEnd()
  const textMatches = !textTrimmed
    || sentDraft.text === bookDraft.text
    || sentDraft.text.startsWith(textTrimmed)
  const noteMatches = !noteTrimmed
    || sentDraft.note === bookDraft.note
    || sentDraft.note.startsWith(noteTrimmed)
  return textMatches && noteMatches
}

export type OptimisticBookLike = {
  readonly data: {
    draft: Draft
    quotes?: readonly { readonly id: string }[]
    annotations?: readonly { readonly id: string }[]
  }
  readonly change: (
    edit: (data: {
      draft: Draft
      quotes?: { readonly id: string }[]
      annotations?: { readonly id: string }[]
    }) => void,
  ) => Promise<unknown>
}

export async function reconcileStaleBookDraftFromOptimisticSends(
  book: OptimisticBookLike,
  sessionKey: string,
): Promise<void> {
  const candidates = getOptimisticSends(sessionKey).filter(entry => entry.needsBookDraftCleanup === true)
  if (candidates.length === 0) return
  const draftIsStale = candidates.some(entry => isStalePreSendDraft(book.data.draft, entry.snapshot.editorDraft))
  const staleQuoteIds = new Set<string>()
  const staleAnnotationIds = new Set<string>()
  for (const entry of candidates) {
    for (const q of entry.snapshot.quotes) staleQuoteIds.add(q.id)
    for (const a of entry.snapshot.annotations) staleAnnotationIds.add(a.id)
  }
  const hasStaleQuotes = Boolean(book.data.quotes?.some(item => staleQuoteIds.has(item.id)))
  const hasStaleAnnotations = Boolean(book.data.annotations?.some(item => staleAnnotationIds.has(item.id)))
  if (draftIsStale || hasStaleQuotes || hasStaleAnnotations) {
    await book.change(d => {
      if (draftIsStale) d.draft = { text: '', note: '' }
      if (staleQuoteIds.size > 0 && d.quotes) {
        const remaining = d.quotes.filter(item => !staleQuoteIds.has(item.id))
        if (remaining.length > 0) d.quotes = remaining
        else delete d.quotes
      }
      if (staleAnnotationIds.size > 0 && d.annotations) {
        const remaining = d.annotations.filter(item => !staleAnnotationIds.has(item.id))
        if (remaining.length > 0) d.annotations = remaining
        else delete d.annotations
      }
    }).catch(() => {})
  }
  for (const entry of candidates) {
    markOptimisticSendBookDraftCleaned(sessionKey, entry.id)
  }
}

export function markOptimisticSendSent(
  sessionKey: string,
  id: string,
  receipt?: { readonly turnId?: string; readonly inputId?: string },
): OptimisticSendEntry | undefined {
  return updateOptimisticSend(sessionKey, id, entry => ({
    ...entry,
    status: 'sent',
    retrying: undefined,
    updatedAt: Date.now(),
    ...(receipt?.turnId ? { turnId: receipt.turnId } : {}),
    ...(receipt?.inputId ? { inputId: receipt.inputId } : {}),
    errorMessage: undefined,
    errorCode: undefined,
  }))
}

export function markOptimisticSendFailed(
  sessionKey: string,
  id: string,
  detail: {
    readonly status: 'failed' | 'uncertain'
    readonly errorMessage: string
    readonly errorCode?: string
  },
): OptimisticSendEntry | undefined {
  return updateOptimisticSend(sessionKey, id, entry => ({
    ...entry,
    status: detail.status,
    retrying: undefined,
    updatedAt: Date.now(),
    errorMessage: detail.errorMessage,
    ...(detail.errorCode ? { errorCode: detail.errorCode } : { errorCode: undefined }),
  }))
}

export function markOptimisticSendRetrying(
  sessionKey: string,
  id: string,
  nextContext?: {
    readonly mode?: 'send' | 'steer'
    readonly turnId?: string
    readonly baselineTurnCount?: number
    readonly baselineTurnIds?: readonly string[]
    readonly baselineUserItemIds?: readonly string[]
  },
): OptimisticSendEntry | undefined {
  return updateOptimisticSend(sessionKey, id, entry => {
    const now = Date.now()
    return {
      ...entry,
      status: 'sending',
      retrying: true,
      createdAt: now,
      updatedAt: now,
      ...(nextContext?.mode ? { mode: nextContext.mode } : {}),
      ...(nextContext?.turnId !== undefined ? { turnId: nextContext.turnId } : { turnId: undefined }),
      inputId: undefined,
      ...(nextContext?.baselineTurnCount !== undefined ? { baselineTurnCount: nextContext.baselineTurnCount } : {}),
      ...(nextContext?.baselineTurnIds !== undefined ? { baselineTurnIds: [...nextContext.baselineTurnIds] } : {}),
      ...(nextContext?.baselineUserItemIds !== undefined
        ? { baselineUserItemIds: [...nextContext.baselineUserItemIds] }
        : {}),
      errorMessage: undefined,
      errorCode: undefined,
    }
  })
}

export function removeOptimisticSend(sessionKey: string, id: string): boolean {
  ensureHydratedFromStorage()
  const current = entriesBySession.get(sessionKey)
  if (!current || current.length === 0) return false
  const next = current.filter(item => item.id !== id)
  if (next.length === current.length) return false
  clearOptimisticSendVolatileFiles(id)
  if (next.length === 0) entriesBySession.delete(sessionKey)
  else entriesBySession.set(sessionKey, next)
  persistStoreToStorage()
  emitChange()
  return true
}

export function clearOptimisticSendsForSession(sessionKey: string): void {
  ensureHydratedFromStorage()
  const current = entriesBySession.get(sessionKey)
  if (!current || current.length === 0) return
  for (const item of current) clearOptimisticSendVolatileFiles(item.id)
  entriesBySession.delete(sessionKey)
  persistStoreToStorage()
  emitChange()
}

export function resetOptimisticSendsStore(): void {
  entriesBySession.clear()
  volatileFilesBySendId.clear()
  dispatchQueueTailBySession.clear()
  hydratedFromStorage = false
  const storage = getStorage()
  if (storage) {
    try {
      storage.removeItem(STORAGE_KEY)
    } catch {
      // Ignore storage failures during reset.
    }
  }
  emitChange()
}

/** Reload the in-memory store from `localStorage` (used for deterministic reload testing). */
export function reloadOptimisticSendsStoreFromStorage(): void {
  entriesBySession.clear()
  volatileFilesBySendId.clear()
  dispatchQueueTailBySession.clear()
  hydratedFromStorage = false
  ensureHydratedFromStorage()
  emitChange()
}

function isRealUserMessageItem(item: CordisXTaskContentItem): boolean {
  return item.kind === 'user-message' && !item.id.endsWith(':pending-user')
}

function readUserItemInputId(item: CordisXTaskContentItem): string | undefined {
  if (!isRealUserMessageItem(item)) return undefined
  const raw = Reflect.get(item, 'inputAssociation')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  if (rec.contract !== 'cordisx.platform-history-input-association/v1' || rec.schemaVersion !== 1) return undefined
  return typeof rec.inputId === 'string' && rec.inputId.trim() ? rec.inputId : undefined
}

function parseTimestampMs(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function readTurnTimestampMs(turn: CordisXTurnProjection): number | undefined {
  const rec = turn as unknown as Record<string, unknown>
  for (const field of ['createdAt', 'startedAt', 'updatedAt'] as const) {
    const parsed = parseTimestampMs(rec[field])
    if (parsed !== undefined) return parsed
  }
  return undefined
}

function withinProximity(turn: CordisXTurnProjection, createdAt: number): boolean {
  const turnTs = readTurnTimestampMs(turn)
  if (turnTs === undefined) return true
  return turnTs >= createdAt - CLOCK_SKEW_MS && Math.abs(turnTs - createdAt) <= TIMESTAMP_PROXIMITY_MS
}

function extractRealUserTurnSignature(turn: CordisXTurnProjection): {
  readonly prompt: string
  readonly itemPrompts: readonly string[]
  readonly imageCount: number
  readonly hasRealUserItem: boolean
} {
  const itemPrompts: string[] = []
  let imageCount = 0
  let hasRealUserItem = false
  for (const item of turn.items) {
    if (!isRealUserMessageItem(item)) continue
    hasRealUserItem = true
    const rawText = item.text ?? ''
    const inlineImages = stripInlineCodexImageTags(rawText).imageCount
    const normalized = normalizeTurnPromptText(rawText)
    if (normalized) itemPrompts.push(normalized)
    const imageAtts = Reflect.get(item, 'imageAttachments')
    const attachedImages = Array.isArray(imageAtts) ? imageAtts.length : 0
    imageCount += Math.max(parseUserAttachmentSummary(item)?.images ?? 0, inlineImages, attachedImages)
  }
  return {
    prompt: itemPrompts.join('\n'),
    itemPrompts,
    imageCount,
    hasRealUserItem,
  }
}

function turnMatchesSystemNotice(
  turn: CordisXTurnProjection,
  notice: { readonly code: string; readonly operationId?: string },
  requireOperationIdMatch: boolean,
): boolean {
  for (const item of turn.items) {
    if (!isRealUserMessageItem(item)) continue
    const itemNotice = readSystemNoticeMatchKey(item.text)
    if (!itemNotice || itemNotice.code !== notice.code) continue
    if (requireOperationIdMatch) {
      if (notice.operationId && itemNotice.operationId === notice.operationId) return true
      continue
    }
    if (notice.operationId && itemNotice.operationId && itemNotice.operationId !== notice.operationId) {
      continue
    }
    return true
  }
  return false
}

function findOptimisticSendReconciledTurnId(
  turns: readonly CordisXTurnProjection[],
  entry: OptimisticSendEntry,
  claimedNoticeTurnIds?: ReadonlySet<string>,
): string | undefined {
  if (turns.length === 0) return undefined
  const realTurns = turns.filter(turn => turn.id !== 'pending-optimistic-turn')
  if (realTurns.length === 0) return undefined

  // 1. Exact inputId match (unambiguous for both send and steer).
  if (entry.inputId) {
    for (const turn of realTurns) {
      if (turn.items.some(item => readUserItemInputId(item) === entry.inputId)) return turn.id
    }
  }

  const baselineTurnSet = new Set(entry.baselineTurnIds)

  // 2. Steer mode: look for a newly added real user-message item in the target or later turn.
  if (entry.mode === 'steer') {
    const baselineItemSet = new Set(entry.baselineUserItemIds)
    const candidateTurns = realTurns.filter(
      turn => (entry.turnId && turn.id === entry.turnId) || !baselineTurnSet.has(turn.id),
    )
    for (const turn of candidateTurns) {
      for (const item of turn.items) {
        if (!isRealUserMessageItem(item)) continue
        if (baselineItemSet.has(item.id)) continue
        const normalized = normalizeTurnPromptText(item.text)
        if (entry.normalizedText.length > 0 && normalized === entry.normalizedText) return turn.id
        if (entry.normalizedText.length === 0 && entry.imagePreviews.length > 0) {
          const itemImages = Math.max(
            parseUserAttachmentSummary(item)?.images ?? 0,
            stripInlineCodexImageTags(item.text ?? '').imageCount,
            Array.isArray(Reflect.get(item, 'imageAttachments'))
              ? (Reflect.get(item, 'imageAttachments') as unknown[]).length
              : 0,
          )
          if (itemImages > 0) return turn.id
        }
      }
    }
    return undefined
  }

  // 3. Send mode: exact turnId match once the real turn contains a real user-message item.
  if (entry.turnId) {
    const exactTurn = realTurns.find(turn => turn.id === entry.turnId)
    if (exactTurn) {
      const sig = extractRealUserTurnSignature(exactTurn)
      if (sig.hasRealUserItem) return exactTurn.id
      // File-only sends with empty text may project without user text once turn has items.
      if (entry.normalizedText.length === 0 && exactTurn.items.length > 0) return exactTurn.id
    }
  }

  // 4. Send mode system-notice exact operationId match (unambiguous across consecutive notices).
  const entryNotice = readSystemNoticeMatchKey(entry.composedText)
  if (entryNotice?.operationId) {
    for (const turn of realTurns) {
      if (turnMatchesSystemNotice(turn, entryNotice, true)) return turn.id
    }
  }

  // 5. Send mode SSE-first / synthetic-turn-ID fallback: match a newly appeared turn by notice/prompt + recency.
  const newTurns = baselineTurnSet.size > 0
    ? realTurns.filter(turn => !baselineTurnSet.has(turn.id))
    : realTurns.slice(Math.max(0, Math.min(entry.baselineTurnCount, realTurns.length)))

  for (const turn of newTurns) {
    if (!withinProximity(turn, entry.createdAt)) continue
    if (entryNotice) {
      if (claimedNoticeTurnIds?.has(turn.id)) continue
      if (turnMatchesSystemNotice(turn, entryNotice, false)) return turn.id
      continue
    }
    const sig = extractRealUserTurnSignature(turn)
    if (!sig.hasRealUserItem) continue
    if (entry.normalizedText.length > 0) {
      if (sig.prompt === entry.normalizedText || sig.itemPrompts.includes(entry.normalizedText)) return turn.id
    } else if (entry.imagePreviews.length > 0 && sig.imageCount >= entry.imagePreviews.length) {
      return turn.id
    }
  }

  return undefined
}

/**
 * Determine whether an optimistic send entry is already represented by a real `user-message`
 * in the session's live or host turns (handles both RPC-first and SSE-first arrival orders,
 * system notices, and both `'send'` and `'steer'` modes).
 */
export function isOptimisticSendReconciled(
  turns: readonly CordisXTurnProjection[],
  entry: OptimisticSendEntry,
): boolean {
  return findOptimisticSendReconciledTurnId(turns, entry) !== undefined
}

/**
 * Check whether `displayedChat` already visually displays a user message for `entry`
 * (for example, when `projectDisplayedChatWithStream` prepends a synthetic user message
 * above a streaming assistant reply for `entry.turnId` before the real `user-message` arrives).
 */
export function isOptimisticSendCoveredByDisplayedChat(
  displayedTurns: readonly CordisXTurnProjection[] | undefined,
  entry: OptimisticSendEntry,
): boolean {
  if (!displayedTurns || displayedTurns.length === 0) return false
  if (entry.status !== 'sending' && entry.status !== 'sent') return false
  if (isOptimisticSendReconciled(displayedTurns, entry)) return true
  if (entry.mode === 'send' && entry.turnId) {
    const matched = displayedTurns.find(turn => turn.id === entry.turnId)
    if (matched && matched.items.some(item => item.kind === 'user-message')) return true
  }
  return false
}

/**
 * Reconcile and remove any `sending`, `sent`, or `uncertain` optimistic entries for `sessionKey`
 * whose real `user-message` is now present in `turns`. Definite `'failed'` entries are preserved
 * until the user explicitly retries, edits, or discards them.
 */
export function reconcileOptimisticSendsForSession(
  sessionKey: string,
  turns: readonly CordisXTurnProjection[],
): readonly string[] {
  ensureHydratedFromStorage()
  const current = entriesBySession.get(sessionKey)
  if (!current || current.length === 0 || turns.length === 0) return []
  const removedIds: string[] = []
  const remaining: OptimisticSendEntry[] = []
  const claimedNoticeTurnIds = new Set<string>()
  for (const entry of current) {
    const matchedTurnId = entry.status !== 'failed'
      ? findOptimisticSendReconciledTurnId(turns, entry, claimedNoticeTurnIds)
      : undefined
    if (matchedTurnId !== undefined) {
      if (readSystemNoticeMatchKey(entry.composedText)) claimedNoticeTurnIds.add(matchedTurnId)
      removedIds.push(entry.id)
      clearOptimisticSendVolatileFiles(entry.id)
    } else {
      remaining.push(entry)
    }
  }
  if (removedIds.length === 0) return []
  if (remaining.length === 0) entriesBySession.delete(sessionKey)
  else entriesBySession.set(sessionKey, remaining)
  persistStoreToStorage()
  emitChange()
  return removedIds
}

export function classifyOptimisticSendFailure(input: {
  readonly error: unknown
  readonly hasDispatchingReceipt?: boolean
  readonly reachedDispatch?: boolean
  readonly t: Copy
}): {
  readonly status: 'failed' | 'uncertain'
  readonly errorMessage: string
  readonly errorCode?: string
} {
  const { error, hasDispatchingReceipt = false, reachedDispatch = true, t } = input
  const rawCode = error instanceof Error ? error.message.trim() : typeof error === 'string' ? error.trim() : ''
  const errorName = error instanceof Error ? error.name : ''
  const isDefinite = DEFINITE_FAILURE_CODES.has(rawCode)
  const isUncertainCode = UNCERTAIN_FAILURE_CODES.has(rawCode)
  const isTransportAbort = errorName === 'AbortError' || errorName === 'TimeoutError'
    || UNCERTAIN_MESSAGE_PATTERN.test(rawCode)
  const uncertain = !isDefinite && (hasDispatchingReceipt || isUncertainCode || (reachedDispatch && isTransportAbort))

  const formatted = diagnostic(error, t)
  const isGenericUnknown = formatted === t('unknown') || formatted.startsWith(`${t('unknown')} (`)
  const errorMessage = uncertain
    ? (isGenericUnknown ? t('optimistic.send.uncertain') : formatted)
    : (isGenericUnknown
      ? (rawCode ? `${t('optimistic.send.failed')} (${rawCode})` : t('optimistic.send.failed'))
      : formatted)

  return {
    status: uncertain ? 'uncertain' : 'failed',
    errorMessage,
    ...(rawCode ? { errorCode: rawCode } : {}),
  }
}

export function optimisticSendsSignature(entries: readonly OptimisticSendEntry[]): string {
  if (entries.length === 0) return ''
  return entries.map(item => `${item.id}:${item.status}:${item.retrying ? 'retry' : ''}:${item.errorMessage ?? ''}`)
    .join(
      '|',
    )
}
