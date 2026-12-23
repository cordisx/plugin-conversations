import type { CordisXSessionProjection } from 'cordisx/contracts'
import { type Dispatch, type RefObject, type SetStateAction, useMemo } from 'cordisx/react'
import * as fileHandoffStore from './file-handoff-store.js'
import type { PendingFileHandoffBatch, PendingFileHandoffCallbacks } from './file-handoff-store.js'
import type { Copy } from './locales.js'
import { extractUserMessageHistory } from './message-interactions.js'
import { type Draft, type Notebook, type Ref, sameDraft } from './session.js'
import type { ComposerFilesController } from './use-composer-files.js'
import type { useComposerQuotes } from './use-composer-quotes.js'
import { useComposerRecall } from './use-composer-recall.js'
import { useEditAsDraft } from './use-edit-as-draft.js'
import { useFileReceiptReconciliation } from './use-file-receipt-reconciliation.js'
import type { useMessageAnnotations } from './use-message-annotations.js'

/**
 * Cohesive composer draft lifecycle hook for `ChatPane`:
 * wires recall history, edit-as-draft conflict resolution, and pending file-receipt reconciliation.
 */
export function useChatPaneDraftLifecycle(input: {
  readonly t: Copy
  readonly chat: CordisXSessionProjection | undefined
  readonly book: Notebook | undefined
  readonly target: Ref
  readonly draft: Draft
  readonly draftRef: RefObject<Draft>
  readonly busy: boolean
  readonly live: () => boolean
  readonly pendingFileBatches?: readonly PendingFileHandoffBatch[]
  readonly fileHandoffCallbacks?: PendingFileHandoffCallbacks
  readonly composerFiles: ComposerFilesController
  readonly composerQuotes: ReturnType<typeof useComposerQuotes>
  readonly messageAnnotations: ReturnType<typeof useMessageAnnotations>
  readonly clearSentReviewComments?: (sentIds: readonly string[]) => void
  readonly saveDraftState: (d: Draft) => void
  readonly onFocusComposer: () => void
  readonly setDraft: Dispatch<SetStateAction<Draft>>
  readonly onError: (message: string) => void
  readonly onSynced: () => void
}) {
  const {
    t,
    chat,
    book,
    target,
    draft,
    draftRef,
    busy,
    live,
    pendingFileBatches,
    fileHandoffCallbacks,
    composerFiles,
    composerQuotes,
    messageAnnotations,
    clearSentReviewComments,
    saveDraftState,
    onFocusComposer,
    setDraft,
    onError,
    onSynced,
  } = input

  const userHistory = useMemo(() => extractUserMessageHistory(chat), [chat])
  const recall = useComposerRecall({
    userHistory,
    draftText: draft.text,
    disabled: busy,
    onReplaceDraftText: nextText => {
      composerQuotes.syncWithDraftText(nextText)
      saveDraftState({ ...draftRef.current, text: nextText })
    },
  })

  const editAsDraft = useEditAsDraft({
    t,
    book,
    target,
    draft,
    commentTarget: messageAnnotations.pendingTarget,
    hasAnnotations: messageAnnotations.annotations.length > 0 || composerQuotes.quotes.length > 0,
    stagedFileCount: composerFiles.files.length + composerFiles.stagedAttachments.length,
    busy,
    live,
    onApplyDraft: nextDraft => {
      composerQuotes.syncWithDraftText(nextDraft.text)
      setDraft(nextDraft)
    },
    onRestoreCommentTarget: nextTarget => {
      if (nextTarget) messageAnnotations.openForTarget(nextTarget)
      else messageAnnotations.setPendingTarget(undefined)
    },
    onClearStagedFiles: () =>
      fileHandoffStore.clearStagedFilesWithHandoff(
        target,
        composerFiles.files,
        composerFiles.clearFiles,
        fileHandoffCallbacks,
      ),
    onResetRecall: recall.resetRecall,
    onFocusComposer,
    onError,
  })

  const matchedFileBatch = fileHandoffStore.findMatchingAcceptedFileBatch(
    pendingFileBatches,
    book?.data.receipt,
    target,
  )

  const fileReceiptReconciliation = useFileReceiptReconciliation({
    book,
    target,
    initialHandoffId: matchedFileBatch?.id,
    initialHandoff: matchedFileBatch?.acceptedHandoff,
    live,
    removeSentFiles: composerFiles.removeFiles,
    clearSentAnnotations: messageAnnotations.clearSentAnnotations,
    clearSentQuotes: composerQuotes.clearSentQuotes,
    clearSentReviewComments,
    resolveCompletedFileDigests: fileHandoffCallbacks?.onResolveCompletedFileDigests,
    onReconcilePersistedDeletes: fileHandoffCallbacks?.onReconcilePersistedDeletes,
    onCompletedBatch: c => fileHandoffCallbacks?.onCompleteFileBatch(c.session, c.fileIds, c.handoffId),
    onSyncDraft: (snap, persisted, expectedVersion) =>
      setDraft(cur => book?.currentDraftEditVersion() === expectedVersion && sameDraft(cur, snap) ? persisted : cur),
    onSynced,
  })

  return { recall, editAsDraft, matchedFileBatch, fileReceiptReconciliation }
}
