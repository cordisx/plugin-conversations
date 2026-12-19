import { useEffect, useRef } from 'cordisx/react'
import type { QuoteChip } from './quote-attachment.js'
import {
  type Draft,
  type DraftAnnotation,
  normalizeSessionRef,
  type Notebook,
  type PendingDraftFileDeleteRecord,
  type Receipt,
  type Ref,
  same,
  sameDraft,
} from './session.js'

export type PendingFileSendSnapshot = {
  readonly receiptId: string
  readonly handoffId?: string
  readonly action: 'send' | 'steer'
  readonly session: Ref
  readonly turnId: string
  readonly inputId?: string
  readonly sourceDraft: Draft
  readonly editorDraft: Draft
  readonly annotations: readonly DraftAnnotation[]
  readonly quotes?: readonly QuoteChip[]
  readonly reviewCommentIds?: readonly string[]
  readonly fileIds: readonly string[]
  readonly draftEditVersion?: string
}

export type AcceptedFileSendHandoff = {
  readonly action: 'send' | 'steer'
  readonly session: Ref
  readonly turnId: string
  readonly inputId?: string
  readonly sourceDraft: Draft
  readonly editorDraft: Draft
  readonly annotations: readonly DraftAnnotation[]
  readonly quotes?: readonly QuoteChip[]
  readonly reviewCommentIds?: readonly string[]
  readonly fileIds: readonly string[]
  readonly draftEditVersion?: string
}

export type CompletedFileBatch = {
  readonly session: Ref
  readonly fileIds: readonly string[]
  readonly handoffId?: string
}

/**
 * Reconcile accepted `withFiles` send/steer receipts against an in-memory pre-send snapshot:
 * - Never clears draft, annotations, or staged files on Host acceptance alone, while running (even if steer
 *   `matchingInputSeen` is true), on `failed` / `interrupted` / `unknown` / missing or duplicate association,
 *   or after leaving/reloading/unloading when the pre-send memory snapshot is absent.
 * - On exact `session` + `turnId` `turnOutcome === 'completed'` (and for steer, verified `matchingInputSeen` +
 *   exact `inputId`) with a matching snapshot, clears only the exact sent file IDs, sent annotations, and unchanged
 *   draft without overwriting any concurrent user edits.
 */
export function useFileReceiptReconciliation(input: {
  readonly book: Notebook | undefined
  readonly target: Ref
  readonly initialHandoffId?: string
  readonly initialHandoff?: AcceptedFileSendHandoff
  readonly live: () => boolean
  readonly removeSentFiles: (ids: readonly string[]) => void
  readonly clearSentAnnotations: (sent: readonly DraftAnnotation[]) => void
  readonly clearSentQuotes?: (sent: readonly QuoteChip[]) => void
  readonly clearSentReviewComments?: (sentIds: readonly string[]) => void
  readonly resolveCompletedFileDigests?: (
    session: Ref,
    fileIds: readonly string[],
  ) => Promise<readonly { readonly id: string; readonly sha256: string }[]>
  readonly onReconcilePersistedDeletes?: (book: Notebook, session: Ref) => void
  readonly onCompletedBatch?: (completed: CompletedFileBatch) => void
  readonly onSyncDraft: (editorSnapshot: Draft, persistedDraft: Draft, draftEditVersion: string) => void
  readonly onSynced: () => void
}) {
  const {
    book,
    target,
    initialHandoffId,
    initialHandoff,
    live,
    removeSentFiles,
    clearSentAnnotations,
    clearSentQuotes,
    clearSentReviewComments,
    resolveCompletedFileDigests,
    onReconcilePersistedDeletes,
    onCompletedBatch,
    onSyncDraft,
    onSynced,
  } = input
  const snapshotRef = useRef<PendingFileSendSnapshot | undefined>(undefined)
  const reconcilingIdRef = useRef<string | undefined>(undefined)
  const registeredHandoffRef = useRef<AcceptedFileSendHandoff | undefined>(undefined)

  const reconcile = (currentBook: Notebook | undefined) => {
    const receipt = currentBook?.data.receipt
    if (
      !currentBook
      || !receipt?.withFiles
      || receipt.state !== 'accepted'
      || (receipt.action !== 'send' && receipt.action !== 'steer')
    ) return
    const snap = snapshotRef.current
    if (receipt.turnOutcome === 'failed') {
      if (snap?.receiptId === receipt.id) snapshotRef.current = undefined
      return
    }
    if (receipt.turnOutcome !== 'completed') return
    if (
      receipt.action === 'steer'
      && (!receipt.matchingInputSeen || !receipt.inputId || snap?.inputId !== receipt.inputId)
    ) {
      return
    }
    if (
      !snap
      || snap.receiptId !== receipt.id
      || snap.action !== receipt.action
      || snap.turnId !== receipt.turn
      || !same(snap.session, target)
      || (receipt.session && !same(receipt.session, target))
      || reconcilingIdRef.current === receipt.id
    ) {
      return
    }
    reconcilingIdRef.current = receipt.id
    let cleared = false
    let draftCleared = false
    void Promise.resolve(
      resolveCompletedFileDigests ? resolveCompletedFileDigests(snap.session, snap.fileIds) : [],
    ).then(digests => {
      if (resolveCompletedFileDigests && snap.fileIds.length > 0) {
        const digestIds = new Set(digests.map(item => item.id))
        if (digests.length !== snap.fileIds.length || snap.fileIds.some(id => !digestIds.has(id))) {
          // Missing digest for one or more sent files: keep receipt intact rather than losing durable delete link.
          return
        }
      }
      return currentBook.change(d => {
        if (
          d.receipt?.id !== snap.receiptId
          || !d.receipt.withFiles
          || d.receipt.action !== snap.action
          || d.receipt.turn !== snap.turnId
          || (d.receipt.session && !same(d.receipt.session, snap.session))
          || d.receipt.turnOutcome !== 'completed'
          || (snap.action === 'steer' && (!d.receipt.matchingInputSeen || d.receipt.inputId !== snap.inputId))
        ) return
        cleared = true
        if (digests.length > 0) {
          const existing = d.pendingDraftFileDeletes ?? []
          const seen = new Set(existing.map(item => `${item.id}:${item.sha256}`))
          const additions: PendingDraftFileDeleteRecord[] = []
          for (const item of digests) {
            const k = `${item.id}:${item.sha256}`
            if (seen.has(k)) continue
            seen.add(k)
            additions.push({
              id: item.id,
              sha256: item.sha256,
              session: normalizeSessionRef(snap.session),
              turnId: snap.turnId,
              ...(snap.inputId ? { inputId: snap.inputId } : {}),
            })
          }
          if (additions.length > 0) d.pendingDraftFileDeletes = [...existing, ...additions]
        }
        d.receipt = null
        if (
          live()
          && snap.draftEditVersion !== undefined
          && currentBook.currentDraftEditVersion() === snap.draftEditVersion
          && sameDraft(d.draft, snap.sourceDraft)
        ) {
          d.draft = { text: '', note: '' }
          draftCleared = true
        }
      })
    }).then(() => {
      if (snapshotRef.current?.receiptId === snap.receiptId) snapshotRef.current = undefined
      if (!cleared) return
      // Notify surviving parent store and trigger persistent delete reconciliation even if this child unmounted.
      onCompletedBatch?.({
        session: snap.session,
        fileIds: snap.fileIds,
        ...(snap.handoffId ? { handoffId: snap.handoffId } : {}),
      })
      onReconcilePersistedDeletes?.(currentBook, snap.session)
      if (!live()) return
      removeSentFiles(snap.fileIds)
      if (snap.reviewCommentIds?.length) clearSentReviewComments?.(snap.reviewCommentIds)
      const sameEditVersion = snap.draftEditVersion !== undefined
        && currentBook.currentDraftEditVersion() === snap.draftEditVersion
      if (sameEditVersion) {
        clearSentAnnotations(snap.annotations)
        if (snap.quotes?.length) clearSentQuotes?.(snap.quotes)
        if (draftCleared) {
          onSyncDraft(snap.editorDraft, currentBook.data.draft, snap.draftEditVersion)
        }
      }
      onSynced()
    }).catch(() => {
      // Fail closed on storage conflict: keep receipt & draft intact for manual review.
    }).finally(() => {
      if (reconcilingIdRef.current === receipt.id) reconcilingIdRef.current = undefined
    })
  }

  const recordAcceptedSend = (args: {
    readonly currentBook: Notebook
    readonly handoffId?: string
    readonly action: 'send' | 'steer'
    readonly turnId: string
    readonly inputId?: string
    readonly sourceDraft: Draft
    readonly editorDraft: Draft
    readonly annotations: readonly DraftAnnotation[]
    readonly quotes?: readonly QuoteChip[]
    readonly reviewCommentIds?: readonly string[]
    readonly fileIds: readonly string[]
    readonly draftEditVersion?: string
  }) => {
    const receipt = args.currentBook.data.receipt as Receipt | null
    if (
      !receipt?.withFiles
      || receipt.state !== 'accepted'
      || receipt.action !== args.action
      || receipt.turn !== args.turnId
      || (receipt.session && !same(receipt.session, target))
    ) return false
    if (args.action === 'steer' && (!receipt.inputId || receipt.inputId !== args.inputId)) return false
    snapshotRef.current = {
      receiptId: receipt.id,
      ...(args.handoffId ? { handoffId: args.handoffId } : {}),
      action: args.action,
      session: target,
      turnId: args.turnId,
      ...(args.action === 'steer' && receipt.inputId ? { inputId: receipt.inputId } : {}),
      sourceDraft: args.sourceDraft,
      editorDraft: args.editorDraft,
      annotations: args.annotations,
      ...(args.quotes?.length ? { quotes: args.quotes } : {}),
      ...(args.reviewCommentIds?.length ? { reviewCommentIds: args.reviewCommentIds } : {}),
      fileIds: args.fileIds,
      ...(args.draftEditVersion !== undefined ? { draftEditVersion: args.draftEditVersion } : {}),
    }
    reconcile(args.currentBook)
    return true
  }

  useEffect(() => {
    if (book?.data.pendingDraftFileDeletes?.length) {
      onReconcilePersistedDeletes?.(book, target)
    }
  }, [book, target.providerId, target.remoteSessionId, book?.data.pendingDraftFileDeletes?.length])

  useEffect(() => {
    if (
      book
      && initialHandoff
      && registeredHandoffRef.current !== initialHandoff
      && same(initialHandoff.session, target)
    ) {
      const registered = recordAcceptedSend({
        currentBook: book,
        ...(initialHandoffId ? { handoffId: initialHandoffId } : {}),
        action: initialHandoff.action,
        turnId: initialHandoff.turnId,
        ...(initialHandoff.inputId ? { inputId: initialHandoff.inputId } : {}),
        sourceDraft: initialHandoff.sourceDraft,
        editorDraft: initialHandoff.editorDraft,
        annotations: initialHandoff.annotations,
        ...(initialHandoff.quotes?.length ? { quotes: initialHandoff.quotes } : {}),
        ...(initialHandoff.reviewCommentIds?.length ? { reviewCommentIds: initialHandoff.reviewCommentIds } : {}),
        fileIds: initialHandoff.fileIds,
        ...(initialHandoff.draftEditVersion !== undefined ? { draftEditVersion: initialHandoff.draftEditVersion } : {}),
      })
      if (registered) registeredHandoffRef.current = initialHandoff
      return
    }
    reconcile(book)
  }, [
    book,
    target.providerId,
    target.remoteSessionId,
    initialHandoffId,
    initialHandoff,
    book?.data.receipt?.id,
    book?.data.receipt?.state,
    book?.data.receipt?.matchingInputSeen,
    book?.data.receipt?.turnOutcome,
  ])

  return {
    recordAcceptedSend,
    clearSnapshot() {
      snapshotRef.current = undefined
    },
  }
}
