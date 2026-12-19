import type { StagedTurnFile } from './composer-attachments.js'
import type { QuoteChip } from './quote-attachment.js'
import { type Draft, type DraftAnnotation, key, type Notebook, type Receipt, type Ref, same } from './session.js'
import type { AcceptedFileSendHandoff } from './use-file-receipt-reconciliation.js'

export type PendingFileHandoffBatch = {
  readonly id: string
  readonly targetKey: string
  readonly files: readonly StagedTurnFile[]
  readonly acceptedHandoff?: AcceptedFileSendHandoff
}

export type PendingFileHandoffStore = Readonly<Record<string, readonly PendingFileHandoffBatch[]>>

export type PendingFileHandoffCallbacks = {
  readonly onCompleteFileBatch: (target: Ref, fileIds: readonly string[], completedHandoffId?: string) => void
  readonly onRemoveMemoryFileIds: (target: Ref, fileIds: readonly string[]) => void
  readonly onReleaseFileHandoff: (target: Ref, handoffId: string) => void
  readonly onRecordFileBatch: (batch: PendingFileHandoffBatch) => void
  readonly onAttachAcceptedFileHandoff: (
    target: Ref,
    handoffId: string,
    acceptedHandoff: AcceptedFileSendHandoff,
  ) => void
  readonly onResolveCompletedFileDigests?: (
    target: Ref,
    fileIds: readonly string[],
  ) => Promise<readonly { readonly id: string; readonly sha256: string }[]>
  readonly onReconcilePersistedDeletes?: (book: Notebook, target: Ref) => void
}

export function appendPendingFileHandoff(
  store: PendingFileHandoffStore,
  batch: PendingFileHandoffBatch,
): PendingFileHandoffStore {
  const existing = store[batch.targetKey] ?? []
  return {
    ...store,
    [batch.targetKey]: [...existing.filter(item => item.id !== batch.id), batch],
  }
}

export function attachAcceptedFileHandoff(
  store: PendingFileHandoffStore,
  targetKey: string,
  handoffId: string,
  acceptedHandoff: AcceptedFileSendHandoff,
): PendingFileHandoffStore {
  const existing = store[targetKey]
  if (!existing?.some(item => item.id === handoffId)) return store
  return {
    ...store,
    [targetKey]: existing.map(batch => (batch.id === handoffId ? { ...batch, acceptedHandoff } : batch)),
  }
}

export function removePendingFileHandoffById(
  store: PendingFileHandoffStore,
  targetKey: string,
  handoffId: string,
): PendingFileHandoffStore {
  const existing = store[targetKey]
  if (!existing?.some(item => item.id === handoffId)) return store
  const next = existing.filter(item => item.id !== handoffId)
  if (next.length > 0) return { ...store, [targetKey]: next }
  const { [targetKey]: _removed, ...rest } = store
  return rest
}

export function releasePendingFileHandoff(
  store: PendingFileHandoffStore,
  targetKey: string,
  handoffId: string,
): PendingFileHandoffStore {
  const existing = store[targetKey]
  if (!existing) return store
  let changed = false
  const next: PendingFileHandoffBatch[] = []
  for (const batch of existing) {
    if (batch.id !== handoffId) {
      next.push(batch)
      continue
    }
    if (batch.acceptedHandoff !== undefined) changed = true
    if (batch.files.length > 0) {
      next.push({ id: batch.id, targetKey: batch.targetKey, files: batch.files })
    } else {
      changed = true
    }
  }
  if (!changed) return store
  if (next.length > 0) return { ...store, [targetKey]: next }
  const { [targetKey]: _removed, ...rest } = store
  return rest
}

export function removePendingFileIds(
  store: PendingFileHandoffStore,
  targetKey: string,
  fileIds: readonly string[],
  completedHandoffId?: string,
): PendingFileHandoffStore {
  const existing = store[targetKey]
  if (!existing || (fileIds.length === 0 && !completedHandoffId)) return store
  const removedIds = new Set(fileIds)
  let changed = false
  const next: PendingFileHandoffBatch[] = []
  for (const batch of existing) {
    const isCompletedBatch = completedHandoffId !== undefined && batch.id === completedHandoffId
    const remainingFiles = batch.files.filter(file => !removedIds.has(file.id))
    const nextAccepted = isCompletedBatch ? undefined : batch.acceptedHandoff
    if (remainingFiles.length !== batch.files.length || nextAccepted !== batch.acceptedHandoff) changed = true
    if (remainingFiles.length > 0 || nextAccepted !== undefined) {
      next.push(
        remainingFiles.length === batch.files.length && nextAccepted === batch.acceptedHandoff
          ? batch
          : {
            id: batch.id,
            targetKey: batch.targetKey,
            files: remainingFiles,
            ...(nextAccepted ? { acceptedHandoff: nextAccepted } : {}),
          },
      )
    } else {
      changed = true
    }
  }
  if (!changed) return store
  if (next.length > 0) return { ...store, [targetKey]: next }
  const { [targetKey]: _removed, ...rest } = store
  return rest
}

export function selectSessionPendingFiles(
  store: PendingFileHandoffStore,
  targetKey: string,
): readonly StagedTurnFile[] | undefined {
  const batches = store[targetKey]
  if (!batches?.length) return undefined
  const seen = new Set<string>()
  const merged: StagedTurnFile[] = []
  for (const batch of batches) {
    for (const file of batch.files) {
      if (seen.has(file.id)) continue
      seen.add(file.id)
      merged.push(file)
    }
  }
  return merged.length > 0 ? merged : undefined
}

export function findMatchingAcceptedFileBatch(
  batches: readonly PendingFileHandoffBatch[] | undefined,
  receipt: Receipt | null | undefined,
  target: Ref,
): PendingFileHandoffBatch | undefined {
  if (!batches?.length || !receipt?.withFiles || receipt.state !== 'accepted' || !receipt.turn) return undefined
  if (receipt.session && !same(receipt.session, target)) return undefined
  if (receipt.action === 'steer' && !receipt.inputId) return undefined
  const targetKey = key(target)
  const matches = batches.filter(
    batch =>
      batch.acceptedHandoff !== undefined
      && batch.targetKey === targetKey
      && batch.acceptedHandoff.action === receipt.action
      && batch.acceptedHandoff.turnId === receipt.turn
      && same(batch.acceptedHandoff.session, target)
      && (receipt.action !== 'steer'
        || (!!batch.acceptedHandoff.inputId && batch.acceptedHandoff.inputId === receipt.inputId)),
  )
  return matches.length === 1 ? matches[0] : undefined
}

export function buildAcceptedFileBatch(input: {
  readonly id?: string
  readonly target: Ref
  readonly action: 'send' | 'steer'
  readonly turnId: string
  readonly inputId?: string
  readonly sourceDraft: Draft
  readonly editorDraft: Draft
  readonly annotations: readonly DraftAnnotation[]
  readonly quotes?: readonly QuoteChip[]
  readonly reviewCommentIds?: readonly string[]
  readonly files: readonly StagedTurnFile[]
  readonly draftEditVersion?: string
}): PendingFileHandoffBatch & { readonly acceptedHandoff: AcceptedFileSendHandoff } {
  const acceptedHandoff: AcceptedFileSendHandoff = {
    action: input.action,
    session: input.target,
    turnId: input.turnId,
    ...(input.action === 'steer' && input.inputId ? { inputId: input.inputId } : {}),
    sourceDraft: input.sourceDraft,
    editorDraft: input.editorDraft,
    annotations: input.annotations,
    ...(input.quotes?.length ? { quotes: input.quotes } : {}),
    ...(input.reviewCommentIds?.length ? { reviewCommentIds: input.reviewCommentIds } : {}),
    fileIds: input.files.map(file => file.id),
    ...(input.draftEditVersion !== undefined ? { draftEditVersion: input.draftEditVersion } : {}),
  }
  return {
    id: input.id ?? crypto.randomUUID(),
    targetKey: key(input.target),
    files: input.files,
    acceptedHandoff,
  }
}

export function buildPendingFileBatch(
  target: Ref,
  files: readonly StagedTurnFile[],
): PendingFileHandoffBatch {
  return { id: crypto.randomUUID(), targetKey: key(target), files }
}

export function recordFileSendHandoffOutcome(input: {
  readonly batchId: string
  readonly alive: boolean
  readonly outcome:
    | {
      readonly status: 'accepted'
      readonly turnId: string
      readonly inputId?: string
      readonly persistedAccepted: boolean
    }
    | { readonly status: 'unknown' }
  readonly mode: 'send' | 'steer' | 'queue'
  readonly target: Ref
  readonly sourceDraft: Draft
  readonly editorDraft: Draft
  readonly annotations: readonly DraftAnnotation[]
  readonly quotes?: readonly QuoteChip[]
  readonly reviewCommentIds?: readonly string[]
  readonly files: readonly StagedTurnFile[]
  readonly draftEditVersion?: string
  readonly callbacks?: PendingFileHandoffCallbacks
  readonly recordAcceptedSend: (args: AcceptedFileSendHandoff & { readonly handoffId: string }) => boolean
}): 'reconcile-warning' | 'uncertain-warning' | undefined {
  if (input.outcome.status === 'unknown') return 'uncertain-warning'
  if (!input.outcome.persistedAccepted) return 'reconcile-warning'
  if (input.mode === 'send' || input.mode === 'steer') {
    const batch = buildAcceptedFileBatch({
      id: input.batchId,
      target: input.target,
      action: input.mode,
      turnId: input.outcome.turnId,
      ...(input.outcome.inputId ? { inputId: input.outcome.inputId } : {}),
      sourceDraft: input.sourceDraft,
      editorDraft: input.editorDraft,
      annotations: input.annotations,
      ...(input.quotes?.length ? { quotes: input.quotes } : {}),
      ...(input.reviewCommentIds?.length ? { reviewCommentIds: input.reviewCommentIds } : {}),
      files: input.files,
      ...(input.draftEditVersion !== undefined ? { draftEditVersion: input.draftEditVersion } : {}),
    })
    // Update only an existing surviving parent batch by target+handoffId without resurrecting removed files.
    input.callbacks?.onAttachAcceptedFileHandoff(input.target, batch.id, batch.acceptedHandoff)
    if (input.alive) input.recordAcceptedSend({ handoffId: batch.id, ...batch.acceptedHandoff })
  }
  return undefined
}

export function recordAcceptedContinuationWithFiles(input: {
  readonly destination: Ref
  readonly turnId: string
  readonly persistedAccepted: boolean
  readonly destinationDraftEditVersion?: string
  readonly sourceDraft: Draft
  readonly callbacks?: PendingFileHandoffCallbacks
  readonly sentSelection?: {
    readonly providerId?: string
    readonly modelId?: string
    readonly hostId?: string
    readonly effort?: string
  }
  readonly latestSelection?: {
    readonly providerId?: string
    readonly modelId?: string
    readonly hostId?: string
    readonly effort?: string
  }
  readonly unchangedDraftVersion: boolean
}): { readonly shouldNavigate: boolean; readonly reconcileWarning: boolean } {
  if (input.persistedAccepted && input.destinationDraftEditVersion !== undefined) {
    input.callbacks?.onRecordFileBatch(buildAcceptedFileBatch({
      target: input.destination,
      action: 'send',
      turnId: input.turnId,
      sourceDraft: input.sourceDraft,
      editorDraft: input.sourceDraft,
      annotations: [],
      files: [],
      draftEditVersion: input.destinationDraftEditVersion,
    }))
  }
  const unchangedTarget = input.latestSelection?.providerId === input.sentSelection?.providerId
    && input.latestSelection?.modelId === input.sentSelection?.modelId
    && input.latestSelection?.hostId === input.sentSelection?.hostId
    && input.latestSelection?.effort === input.sentSelection?.effort
  return {
    shouldNavigate: input.unchangedDraftVersion && unchangedTarget,
    reconcileWarning: !input.persistedAccepted,
  }
}

export function clearStagedFilesWithHandoff(
  target: Ref,
  files: readonly StagedTurnFile[],
  clearFiles: () => void,
  callbacks?: PendingFileHandoffCallbacks,
): void {
  const ids = files.map(file => file.id)
  clearFiles()
  if (ids.length > 0) callbacks?.onRemoveMemoryFileIds(target, ids)
}

export function removeStagedFileWithHandoff(
  target: Ref,
  fileId: string,
  removeFile: (id: string) => void,
  callbacks?: PendingFileHandoffCallbacks,
): void {
  removeFile(fileId)
  callbacks?.onRemoveMemoryFileIds(target, [fileId])
}

export function createPendingFileHandoffCallbacks(input: {
  readonly updateStore: (fn: (cur: PendingFileHandoffStore) => PendingFileHandoffStore) => void
  readonly getStore: () => PendingFileHandoffStore
  readonly resolveDigests: (
    files: readonly StagedTurnFile[],
  ) => Promise<readonly { readonly id: string; readonly sha256: string }[]>
  readonly reconcilePersistedDeletes: (book: Notebook, target: Ref) => void
}): PendingFileHandoffCallbacks {
  return {
    onCompleteFileBatch: (ref, ids, id) => input.updateStore(cur => removePendingFileIds(cur, key(ref), ids, id)),
    onRemoveMemoryFileIds: (ref, ids) => input.updateStore(cur => removePendingFileIds(cur, key(ref), ids)),
    onReleaseFileHandoff: (ref, id) => input.updateStore(cur => releasePendingFileHandoff(cur, key(ref), id)),
    onRecordFileBatch: batch => input.updateStore(cur => appendPendingFileHandoff(cur, batch)),
    onAttachAcceptedFileHandoff: (ref, id, h) =>
      input.updateStore(cur => attachAcceptedFileHandoff(cur, key(ref), id, h)),
    onResolveCompletedFileDigests: (ref, ids) =>
      input.resolveDigests(
        (selectSessionPendingFiles(input.getStore(), key(ref)) ?? []).filter(f => ids.includes(f.id)),
      ),
    onReconcilePersistedDeletes: input.reconcilePersistedDeletes,
  }
}
