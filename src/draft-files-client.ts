import type { CordisXPlatform } from 'cordisx/contracts'
import { type StagedTurnFile, validateAndEncodeTurnFile } from './composer-attachments.js'
import {
  key,
  normalizeSessionRef,
  type Notebook,
  type PendingCreateFileMigrationItem,
  type PendingCreateFileMigrationRecord,
  type PendingDraftFileDeleteRecord,
  type Ref,
  same,
} from './session.js'

export const PLATFORM_DRAFT_FILES_CONTRACT_V1 = 'cordisx.platform-draft-files/v1' as const

/** Narrow compatibility types aligned with `cordisx-protocol/types/platform-draft-files.v1.d.ts`. */
export type PlatformDraftFileScopeV1 =
  | { readonly kind: 'new'; readonly draftId: string }
  | { readonly kind: 'session'; readonly session: { readonly providerId: string; readonly remoteSessionId: string } }

export interface PlatformDraftFileMetadataV1 {
  readonly id: string
  readonly name: string
  readonly mediaType: 'text/plain' | 'image/png' | 'image/jpeg'
  readonly size: number
  readonly sha256: string
}

export type PlatformDraftFileResultV1<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'conflict'; readonly code: string }
  | { readonly status: 'unavailable'; readonly code: string }
  | { readonly status: 'unknown' }

export interface PlatformDraftFilesV1 {
  readonly contract: typeof PLATFORM_DRAFT_FILES_CONTRACT_V1
  readonly schemaVersion: 1
  list(
    input: { readonly scope: PlatformDraftFileScopeV1 },
  ): Promise<PlatformDraftFileResultV1<readonly PlatformDraftFileMetadataV1[]>>
  put(input: {
    readonly scope: PlatformDraftFileScopeV1
    readonly file: PlatformDraftFileMetadataV1
    readonly bytes: Uint8Array
  }): Promise<PlatformDraftFileResultV1<PlatformDraftFileMetadataV1>>
  read(input: {
    readonly scope: PlatformDraftFileScopeV1
    readonly id: string
  }): Promise<PlatformDraftFileResultV1<{ readonly file: PlatformDraftFileMetadataV1; readonly bytes: Uint8Array }>>
  move(input: {
    readonly from: PlatformDraftFileScopeV1
    readonly to: PlatformDraftFileScopeV1
    readonly id: string
    readonly expectedSha256: string
  }): Promise<PlatformDraftFileResultV1<PlatformDraftFileMetadataV1>>
  remove(input: {
    readonly scope: PlatformDraftFileScopeV1
    readonly id: string
    readonly expectedSha256: string
  }): Promise<PlatformDraftFileResultV1<null>>
}

type PlatformWithDraftFilesCompat = {
  readonly draftFiles?: PlatformDraftFilesV1
}

export const CREATE_DRAFT_FILE_SCOPE: PlatformDraftFileScopeV1 = {
  kind: 'new',
  draftId: 'creation-v1',
}

export function sessionDraftFileScope(ref: Ref): PlatformDraftFileScopeV1 {
  return {
    kind: 'session',
    session: { providerId: ref.providerId, remoteSessionId: ref.remoteSessionId },
  }
}

export function draftFileScopeKey(scope: PlatformDraftFileScopeV1): string {
  return scope.kind === 'new' ? `new:${scope.draftId}` : `session:${key(scope.session)}`
}

export function resolveDraftFilesService(
  platform: Pick<CordisXPlatform, 'turns'> | undefined,
): PlatformDraftFilesV1 | undefined {
  const candidate = (platform as PlatformWithDraftFilesCompat | undefined)?.draftFiles
  if (
    !candidate
    || candidate.contract !== PLATFORM_DRAFT_FILES_CONTRACT_V1
    || candidate.schemaVersion !== 1
    || typeof candidate.list !== 'function'
    || typeof candidate.put !== 'function'
    || typeof candidate.read !== 'function'
    || typeof candidate.move !== 'function'
    || typeof candidate.remove !== 'function'
  ) {
    return undefined
  }
  return candidate
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'))
  }
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', copy)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

export async function stagedFileToDraftPayload(
  file: StagedTurnFile,
): Promise<{ readonly file: PlatformDraftFileMetadataV1; readonly bytes: Uint8Array }> {
  const bytes = decodeBase64ToBytes(file.data)
  const sha256 = await sha256Hex(bytes)
  return {
    file: {
      id: file.id,
      name: file.name,
      mediaType: file.mediaType,
      size: bytes.byteLength,
      sha256,
    },
    bytes,
  }
}

export type RestoreDraftFilesOutcome =
  | { readonly status: 'ok'; readonly files: readonly StagedTurnFile[]; readonly partial: boolean }
  | { readonly status: 'conflict' | 'unavailable' | 'unknown'; readonly files: readonly [] }

export async function restoreDraftFilesForScope(
  draftFiles: PlatformDraftFilesV1,
  scope: PlatformDraftFileScopeV1,
): Promise<RestoreDraftFilesOutcome> {
  let listed: PlatformDraftFileResultV1<readonly PlatformDraftFileMetadataV1[]>
  try {
    listed = await draftFiles.list({ scope })
  } catch {
    return { status: 'unknown', files: [] }
  }
  if (listed.status !== 'ok') {
    return { status: listed.status, files: [] }
  }
  const restored: StagedTurnFile[] = []
  let partial = false
  for (const meta of listed.value) {
    let readRes: PlatformDraftFileResultV1<{ readonly file: PlatformDraftFileMetadataV1; readonly bytes: Uint8Array }>
    try {
      readRes = await draftFiles.read({ scope, id: meta.id })
    } catch {
      partial = true
      continue
    }
    if (readRes.status !== 'ok') {
      partial = true
      continue
    }
    const readVal = readRes.value
    if (!readVal?.file || !(readVal.bytes instanceof Uint8Array)) {
      partial = true
      continue
    }
    const { file: readMeta, bytes } = readVal
    let actualSha = ''
    try {
      actualSha = await sha256Hex(bytes)
    } catch {
      partial = true
      continue
    }
    if (
      readMeta.id !== meta.id
      || readMeta.sha256 !== meta.sha256
      || actualSha !== meta.sha256
      || bytes.byteLength !== meta.size
    ) {
      partial = true
      continue
    }
    const validated = validateAndEncodeTurnFile({
      id: readMeta.id,
      name: readMeta.name,
      mimeType: readMeta.mediaType,
      bytes,
    })
    if (!validated.ok) {
      partial = true
      continue
    }
    restored.push(validated.file)
  }
  return { status: 'ok', files: restored, partial }
}

export function mergeRestoredDraftFiles(
  currentFiles: readonly StagedTurnFile[],
  restoredFiles: readonly StagedTurnFile[],
  removedIds: ReadonlySet<string>,
): readonly StagedTurnFile[] {
  if (restoredFiles.length === 0) return currentFiles
  const existingIds = new Set(currentFiles.map(file => file.id))
  const additions: StagedTurnFile[] = []
  for (const file of restoredFiles) {
    if (removedIds.has(file.id) || existingIds.has(file.id)) continue
    existingIds.add(file.id)
    additions.push(file)
  }
  return additions.length > 0 ? [...additions, ...currentFiles] : currentFiles
}

export function sameDraftFileMetadata(
  a: PlatformDraftFileMetadataV1,
  b: PlatformDraftFileMetadataV1,
): boolean {
  return a.id === b.id
    && a.name === b.name
    && a.mediaType === b.mediaType
    && a.size === b.size
    && a.sha256 === b.sha256
}

export function shouldGuardUnsavedDraftFiles(input: {
  readonly files: readonly StagedTurnFile[]
  readonly confirmedIds: ReadonlySet<string>
  readonly hasDraftFilesService: boolean
  readonly restorePartial: boolean
}): boolean {
  if (input.restorePartial) return true
  if (input.files.length === 0) return false
  if (!input.hasDraftFilesService) return true
  return input.files.some(file => !input.confirmedIds.has(file.id))
}

export type DraftFileOpStatus = 'ok' | 'conflict' | 'unavailable' | 'unknown'

async function reconcilePresenceByMetadata(
  draftFiles: PlatformDraftFilesV1,
  scope: PlatformDraftFileScopeV1,
  expected: PlatformDraftFileMetadataV1,
): Promise<'present' | 'absent' | 'unknown'> {
  try {
    const listed = await draftFiles.list({ scope })
    if (listed.status !== 'ok') return 'unknown'
    const found = listed.value.some(item => sameDraftFileMetadata(item, expected))
    return found ? 'present' : 'absent'
  } catch {
    return 'unknown'
  }
}

export async function putDraftFileWithReconcile(
  draftFiles: PlatformDraftFilesV1,
  scope: PlatformDraftFileScopeV1,
  staged: StagedTurnFile,
): Promise<DraftFileOpStatus> {
  const payload = await stagedFileToDraftPayload(staged)
  try {
    const res = await draftFiles.put({ scope, file: payload.file, bytes: payload.bytes })
    if (res.status === 'ok') {
      return sameDraftFileMetadata(res.value, payload.file) ? 'ok' : 'conflict'
    }
    if (res.status !== 'unknown') return res.status
  } catch {
    // Reconcile below via read-only list on exact metadata + sha256.
  }
  const presence = await reconcilePresenceByMetadata(draftFiles, scope, payload.file)
  return presence === 'present' ? 'ok' : 'unknown'
}

export async function removeDraftFileWithReconcile(
  draftFiles: PlatformDraftFilesV1,
  scope: PlatformDraftFileScopeV1,
  staged: StagedTurnFile,
): Promise<DraftFileOpStatus> {
  const payload = await stagedFileToDraftPayload(staged)
  try {
    const res = await draftFiles.remove({ scope, id: payload.file.id, expectedSha256: payload.file.sha256 })
    if (res.status !== 'unknown') return res.status
  } catch {
    // Reconcile below via read-only list on exact metadata + sha256.
  }
  const presence = await reconcilePresenceByMetadata(draftFiles, scope, payload.file)
  return presence === 'absent' ? 'ok' : 'unknown'
}

export async function moveDraftFilesBatchWithReconcile(
  draftFiles: PlatformDraftFilesV1,
  from: PlatformDraftFileScopeV1,
  to: PlatformDraftFileScopeV1,
  files: readonly StagedTurnFile[],
): Promise<readonly { readonly id: string; readonly status: DraftFileOpStatus }[]> {
  const results: Array<{ readonly id: string; readonly status: DraftFileOpStatus }> = []
  for (const staged of files) {
    const payload = await stagedFileToDraftPayload(staged)
    let status: DraftFileOpStatus = 'unknown'
    try {
      const res = await draftFiles.move({
        from,
        to,
        id: payload.file.id,
        expectedSha256: payload.file.sha256,
      })
      if (res.status === 'ok') {
        status = sameDraftFileMetadata(res.value, payload.file) ? 'ok' : 'conflict'
      } else {
        // Never infer move completion from destination list on unknown; keep source recoverable.
        status = res.status
      }
    } catch {
      status = 'unknown'
    }
    results.push({ id: staged.id, status })
  }
  return results
}

const scopeChains = new Map<string, Promise<void>>()

/** Serialize async draftFiles operations per scope key so concurrent put/remove/move never race. */
export function enqueueDraftFileOp<T>(scope: PlatformDraftFileScopeV1, op: () => Promise<T>): Promise<T> {
  const k = draftFileScopeKey(scope)
  const prev = scopeChains.get(k) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(op)
  const settled = next.then(() => {}, () => {})
  scopeChains.set(k, settled)
  void settled.finally(() => {
    if (scopeChains.get(k) === settled) scopeChains.delete(k)
  })
  return next
}

export function hasBlockedCreateMigrationFiles(
  migrations: readonly PendingCreateFileMigrationRecord[],
  currentFiles: readonly Pick<StagedTurnFile, 'id'>[],
): boolean {
  if (migrations.length === 0 || currentFiles.length === 0) return false
  const blockedIds = new Set<string>()
  for (const m of migrations) {
    for (const item of m.items) blockedIds.add(item.id)
  }
  return currentFiles.some(file => blockedIds.has(file.id))
}

export async function buildPendingCreateFileMigration(input: {
  readonly operationId?: string
  readonly destination: Ref
  readonly fileSendStatus: 'pending' | 'accepted' | 'rejected' | 'unknown' | 'cancelled'
  readonly turnId?: string
  readonly unmovedFiles: readonly StagedTurnFile[]
}): Promise<PendingCreateFileMigrationRecord> {
  const items: PendingCreateFileMigrationItem[] = []
  for (const file of input.unmovedFiles) {
    const payload = await stagedFileToDraftPayload(file)
    items.push({ id: payload.file.id, sha256: payload.file.sha256 })
  }
  return {
    ...(input.operationId ? { operationId: input.operationId } : {}),
    destination: normalizeSessionRef(input.destination),
    fileSendStatus: input.fileSendStatus,
    ...(input.turnId ? { turnId: input.turnId } : {}),
    items,
  }
}

/**
 * Migrate created-session files from `creation-v1` to `destination` and CAS-update only this exact
 * `operationId` batch in `journal.data.pendingCreateFileMigrations` without overwriting other batches.
 */
export async function finalizeCreateDraftFileMigration(input: {
  readonly operationId?: string
  readonly draftFiles: PlatformDraftFilesV1 | undefined
  readonly journal: Notebook
  readonly destination: Ref
  readonly fileSendStatus: 'pending' | 'accepted' | 'rejected' | 'unknown' | 'cancelled'
  readonly turnId?: string
  readonly files: readonly StagedTurnFile[]
}): Promise<{
  readonly movedIds: readonly string[]
  readonly allMoved: boolean
  readonly migration?: PendingCreateFileMigrationRecord
}> {
  if (!input.draftFiles || input.files.length === 0) {
    if (input.operationId) {
      await input.journal.change(d => {
        if (!d.pendingCreateFileMigrations) return
        const next = d.pendingCreateFileMigrations.filter(item => item.operationId !== input.operationId)
        if (next.length > 0) d.pendingCreateFileMigrations = next
        else delete d.pendingCreateFileMigrations
      }).catch(() => {})
    }
    return { movedIds: input.files.map(file => file.id), allMoved: true }
  }
  const destScope = sessionDraftFileScope(input.destination)
  const moveResults = await enqueueDraftFileOp(
    CREATE_DRAFT_FILE_SCOPE,
    () => moveDraftFilesBatchWithReconcile(input.draftFiles!, CREATE_DRAFT_FILE_SCOPE, destScope, input.files),
  )
  const movedSet = new Set(moveResults.filter(r => r.status === 'ok').map(r => r.id))
  const movedIds = Array.from(movedSet)
  const unmovedFiles = input.files.filter(file => !movedSet.has(file.id))
  if (unmovedFiles.length === 0) {
    if (input.operationId) {
      await input.journal.change(d => {
        if (!d.pendingCreateFileMigrations) return
        const next = d.pendingCreateFileMigrations.filter(item => item.operationId !== input.operationId)
        if (next.length > 0) d.pendingCreateFileMigrations = next
        else delete d.pendingCreateFileMigrations
      }).catch(() => {})
    }
    return { movedIds, allMoved: true }
  }
  const migration = await buildPendingCreateFileMigration({
    ...(input.operationId ? { operationId: input.operationId } : {}),
    destination: input.destination,
    fileSendStatus: input.fileSendStatus,
    ...(input.turnId ? { turnId: input.turnId } : {}),
    unmovedFiles,
  })
  await input.journal.change(d => {
    const existing = d.pendingCreateFileMigrations ?? []
    d.pendingCreateFileMigrations = input.operationId
      ? [...existing.filter(item => item.operationId !== input.operationId), migration]
      : [...existing, migration]
  })
  return { movedIds, allMoved: false, migration }
}

/**
 * Retry ONLY file storage migration for one persisted `PendingCreateFileMigrationRecord` (by `operationId`
 * or legacy single record). Never creates a new session, re-dispatches a message, or overwrites other batches.
 */
export async function reconcilePendingCreateFileMigration(input: {
  readonly draftFiles: PlatformDraftFilesV1
  readonly journal: Notebook
  readonly migration: PendingCreateFileMigrationRecord
}): Promise<{
  readonly movedIds: readonly string[]
  readonly remaining?: PendingCreateFileMigrationRecord
}> {
  const destScope = sessionDraftFileScope(input.migration.destination)
  const movedIds: string[] = []
  const remainingItems: PendingCreateFileMigrationItem[] = []
  await enqueueDraftFileOp(CREATE_DRAFT_FILE_SCOPE, async () => {
    for (const item of input.migration.items) {
      try {
        const res = await input.draftFiles.move({
          from: CREATE_DRAFT_FILE_SCOPE,
          to: destScope,
          id: item.id,
          expectedSha256: item.sha256,
        })
        if (res.status === 'ok' && res.value.id === item.id && res.value.sha256 === item.sha256) {
          movedIds.push(item.id)
          continue
        }
      } catch {
        // Keep unmoved item for explicit user review.
      }
      remainingItems.push(item)
    }
  })
  const remaining: PendingCreateFileMigrationRecord | undefined = remainingItems.length > 0
    ? { ...input.migration, items: remainingItems }
    : undefined
  await input.journal.change(d => {
    if (input.migration.operationId && d.pendingCreateFileMigrations) {
      const next = remaining
        ? d.pendingCreateFileMigrations.map(item => item.operationId === input.migration.operationId ? remaining : item)
        : d.pendingCreateFileMigrations.filter(item => item.operationId !== input.migration.operationId)
      if (next.length > 0) d.pendingCreateFileMigrations = next
      else delete d.pendingCreateFileMigrations
    }
    if (!input.migration.operationId || d.pendingCreateFileMigration?.operationId === input.migration.operationId) {
      if (remaining && !input.migration.operationId) d.pendingCreateFileMigration = remaining
      else delete d.pendingCreateFileMigration
    }
  })
  return { movedIds, ...(remaining ? { remaining } : {}) }
}

export async function resolveStagedFileDigests(
  files: readonly StagedTurnFile[],
): Promise<readonly { readonly id: string; readonly sha256: string }[]> {
  const out: Array<{ readonly id: string; readonly sha256: string }> = []
  for (const file of files) {
    const payload = await stagedFileToDraftPayload(file)
    out.push({ id: payload.file.id, sha256: payload.file.sha256 })
  }
  return out
}

/**
 * Reconcile persisted `pendingDraftFileDeletes` for a session:
 * - Removes only exact `(id, expectedSha256)` records from Host `draftFiles`.
 * - On `ok` or `conflict` (already removed or replaced with different sha256 — never deletes user's newer file),
 *   clears that delete record from `book`.
 * - On `unknown` or `unavailable`, keeps the record in `book` for retry on next open/reconcile.
 */
export async function reconcilePendingDraftFileDeletes(
  draftFiles: PlatformDraftFilesV1,
  book: Notebook,
  session: Ref,
): Promise<{ readonly resolvedIds: readonly string[]; readonly remainingCount: number }> {
  const pending = (book.data.pendingDraftFileDeletes ?? []).filter(item => same(item.session, session))
  if (pending.length === 0) return { resolvedIds: [], remainingCount: 0 }
  const scope = sessionDraftFileScope(session)
  const resolvedKeys = new Set<string>()
  const resolvedIds: string[] = []
  await enqueueDraftFileOp(scope, async () => {
    for (const item of pending) {
      let status: DraftFileOpStatus = 'unknown'
      try {
        const res = await draftFiles.remove({ scope, id: item.id, expectedSha256: item.sha256 })
        status = res.status
      } catch {
        status = 'unknown'
      }
      if (status === 'ok') {
        resolvedKeys.add(`${item.id}:${item.sha256}`)
        resolvedIds.push(item.id)
      } else if (status === 'conflict') {
        // Only clear a stale delete record on conflict when Host confirms the same id now holds a different sha256.
        try {
          const listed = await draftFiles.list({ scope })
          if (listed.status === 'ok' && listed.value.some(f => f.id === item.id && f.sha256 !== item.sha256)) {
            resolvedKeys.add(`${item.id}:${item.sha256}`)
            resolvedIds.push(item.id)
          }
        } catch {
          // Keep record for safe retry on unknown list failure.
        }
      }
    }
  })
  if (resolvedKeys.size > 0) {
    await book.change(d => {
      if (!d.pendingDraftFileDeletes) return
      const next = d.pendingDraftFileDeletes.filter(
        item => !(same(item.session, session) && resolvedKeys.has(`${item.id}:${item.sha256}`)),
      )
      if (next.length > 0) d.pendingDraftFileDeletes = next
      else delete d.pendingDraftFileDeletes
    }).catch(() => {})
  }
  const remainingCount = (book.data.pendingDraftFileDeletes ?? []).filter(item => same(item.session, session)).length
  return { resolvedIds, remainingCount }
}

export function scheduleRemovePersistedSessionFiles(
  platform: Pick<CordisXPlatform, 'turns'> | undefined,
  targetRef: Ref,
  files: readonly StagedTurnFile[],
): void {
  const svc = resolveDraftFilesService(platform)
  if (!svc || files.length === 0) return
  const scope = sessionDraftFileScope(targetRef)
  for (const file of files) {
    void enqueueDraftFileOp(scope, () => removeDraftFileWithReconcile(svc, scope, file))
  }
}
