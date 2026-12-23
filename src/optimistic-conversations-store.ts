import type { CordisXModelDescriptor, CordisXSessionSummary } from 'cordisx/contracts'
import type { StagedTurnFile } from './composer-attachments.js'
import {
  createOptimisticSessionState,
  isOptimisticSessionRef,
  type OptimisticCreateSession,
} from './optimistic-create-state.js'
import { key, type Receipt, type Ref } from './session.js'

const STORAGE_KEY_PREFIX = 'cordisx:conversations:optimistic-sessions:v1:'
const MAX_PERSISTED_OPTIMISTIC_SESSIONS = 20
const RECONCILE_TIME_SLOP_MS = 5_000

export type OptimisticVolatileFiles = {
  readonly files?: readonly StagedTurnFile[]
  readonly extraFiles?: readonly StagedTurnFile[]
}

const volatileFilesByOptimisticId = new Map<string, OptimisticVolatileFiles>()

export function setOptimisticVolatileFiles(id: string, entry: OptimisticVolatileFiles): void {
  if (!entry.files?.length && !entry.extraFiles?.length) {
    volatileFilesByOptimisticId.delete(id)
    return
  }
  volatileFilesByOptimisticId.set(id, {
    ...(entry.files?.length ? { files: [...entry.files] } : {}),
    ...(entry.extraFiles?.length ? { extraFiles: [...entry.extraFiles] } : {}),
  })
}

export function getOptimisticVolatileFiles(id: string): OptimisticVolatileFiles | undefined {
  return volatileFilesByOptimisticId.get(id)
}

export function hasOptimisticVolatileFiles(id: string): boolean {
  const entry = volatileFilesByOptimisticId.get(id)
  return Boolean(entry && (entry.files?.length || entry.extraFiles?.length))
}

export function clearOptimisticVolatileFiles(id: string): void {
  volatileFilesByOptimisticId.delete(id)
}

function storageKeyForHost(hostId: string): string {
  return `${STORAGE_KEY_PREFIX}${hostId || 'default'}`
}

function readLocalStorageItem(storageKey: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(storageKey) : null
  } catch {
    return null
  }
}

function writeLocalStorageItem(storageKey: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(storageKey, value)
  } catch {
    // Best-effort client persistence.
  }
}

function isValidRecord(value: unknown): value is OptimisticCreateSession {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  if (typeof rec.id !== 'string' || !rec.id.trim()) return false
  if (typeof rec.title !== 'string') return false
  if (typeof rec.createdAt !== 'string') return false
  const tempRef = rec.tempRef as Record<string, unknown> | undefined
  if (!tempRef || typeof tempRef.providerId !== 'string' || typeof tempRef.remoteSessionId !== 'string') return false
  if (!isOptimisticSessionRef({ providerId: tempRef.providerId, remoteSessionId: tempRef.remoteSessionId })) {
    return false
  }
  const model = rec.model as Record<string, unknown> | undefined
  const modelRef = model?.ref as Record<string, unknown> | undefined
  if (
    !model || typeof model.hostId !== 'string' || !modelRef || typeof modelRef.providerId !== 'string'
    || typeof modelRef.modelId !== 'string'
  ) return false
  return true
}

function sanitizeForPersistence(item: OptimisticCreateSession): OptimisticCreateSession {
  // Strip any transient `handedOffRef` so only genuinely pending/failed items persist.
  const { handedOffRef: _handedOff, ...rest } = item
  return rest
}

/**
 * Load persisted optimistic conversation records for `hostId`.
 * Any entry that was still `'creating'` when the page unloaded is downgraded to
 * `'pending-reconcile'` so a reload never traps the user on an infinite spinner.
 */
export function readPersistedOptimisticSessions(
  hostId: string,
  interruptedMessage: string,
): readonly OptimisticCreateSession[] {
  const raw = readLocalStorageItem(storageKeyForHost(hostId))
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const valid = parsed.filter(isValidRecord).slice(0, MAX_PERSISTED_OPTIMISTIC_SESSIONS)
    return valid.map(item => {
      const status = item.status ?? 'creating'
      if (status !== 'creating') return item
      return {
        ...item,
        status: 'pending-reconcile',
        errorMessage: item.errorMessage?.trim() || interruptedMessage,
        updatedAt: item.updatedAt ?? new Date().toISOString(),
      }
    })
  } catch {
    return []
  }
}

export function writePersistedOptimisticSessions(
  hostId: string,
  items: readonly OptimisticCreateSession[],
): void {
  const persisted = items
    .filter(item => !item.handedOffRef)
    .slice(0, MAX_PERSISTED_OPTIMISTIC_SESSIONS)
    .map(sanitizeForPersistence)
  writeLocalStorageItem(storageKeyForHost(hostId), JSON.stringify(persisted))
}

export function upsertOptimisticSessionRecord(
  items: readonly OptimisticCreateSession[],
  record: OptimisticCreateSession,
): readonly OptimisticCreateSession[] {
  const idx = items.findIndex(item => item.id === record.id)
  if (idx >= 0) {
    const next = [...items]
    next[idx] = record
    return next.slice(0, MAX_PERSISTED_OPTIMISTIC_SESSIONS)
  }
  return [record, ...items].slice(0, MAX_PERSISTED_OPTIMISTIC_SESSIONS)
}

export function removeOptimisticSessionRecord(
  items: readonly OptimisticCreateSession[],
  id: string,
): readonly OptimisticCreateSession[] {
  return items.filter(item => item.id !== id)
}

export function findOptimisticSessionByRef(
  items: readonly OptimisticCreateSession[],
  ref?: Ref,
): OptimisticCreateSession | undefined {
  if (!ref || !isOptimisticSessionRef(ref)) return undefined
  const targetKey = key(ref)
  return items.find(item => key(item.tempRef) === targetKey)
}

export function extractOptimisticIdFromRef(ref?: Ref): string | undefined {
  if (!ref || !isOptimisticSessionRef(ref)) return undefined
  return ref.remoteSessionId.slice('__optimistic__:'.length) || undefined
}

/**
 * Convert a legacy global `journal.data.receipt` into a standalone retryable
 * optimistic conversation record so New Chat can be immediately unlocked.
 */
export function migrateLegacyCreationReceiptToOptimistic(input: {
  readonly receipt: Receipt
  readonly fallbackModel: CordisXModelDescriptor
  readonly fallbackTitle: string
  readonly message: string
  readonly hostId: string
}): OptimisticCreateSession {
  const { receipt, fallbackModel, fallbackTitle, message } = input
  const base = createOptimisticSessionState({
    id: `migrated-${receipt.id}`,
    draft: receipt.draft,
    model: fallbackModel,
    fallbackTitle,
  })
  return {
    ...base,
    status: 'pending-reconcile',
    draft: { text: receipt.draft.text, note: receipt.draft.note },
    errorMessage: message,
    ...(receipt.createdSession ? { createdSessionRef: receipt.createdSession } : {}),
    updatedAt: new Date().toISOString(),
  }
}

function normalizeForMatch(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase()
}

/**
 * Conservatively match a `pending-reconcile` optimistic conversation against the
 * live server catalog so users can recover after a network drop without falsely
 * attaching to unrelated chats.
 */
export function findReconciledSessionForOptimistic(
  optimistic: OptimisticCreateSession,
  sessions: readonly CordisXSessionSummary[],
): CordisXSessionSummary | undefined {
  if (optimistic.createdSessionRef) {
    const exactKey = key(optimistic.createdSessionRef)
    const exact = sessions.find(session => key(session.ref) === exactKey)
    if (exact) return exact
  }
  const createdMs = Date.parse(optimistic.createdAt)
  if (!Number.isFinite(createdMs)) return undefined
  const expectedTitle = normalizeForMatch(optimistic.title)
  if (!expectedTitle) return undefined
  return sessions.find(session => {
    if (session.hostId !== optimistic.model.hostId) return false
    if (session.ref.providerId !== optimistic.model.ref.providerId) return false
    if (!session.createdAt) return false
    const sessionMs = Date.parse(session.createdAt)
    if (!Number.isFinite(sessionMs) || sessionMs < createdMs - RECONCILE_TIME_SLOP_MS) return false
    const candidateTitle = normalizeForMatch(session.title || '')
    if (!candidateTitle) return false
    return candidateTitle === expectedTitle
      || (expectedTitle.length >= 8 && candidateTitle.startsWith(expectedTitle.slice(0, 16)))
      || (candidateTitle.length >= 8 && expectedTitle.startsWith(candidateTitle.slice(0, 16)))
  })
}
