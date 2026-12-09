import type { Context } from '@deepseek-ai/cordis'
import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { sendSessionTextTurn, sendSessionWithFiles } from './chat-send.js'
import * as fileHandoffStore from './file-handoff-store.js'
import type { PendingFileHandoffCallbacks } from './file-handoff-store.js'
import type { useLiveSessionTurn } from './live-session-poll.js'
import { type Copy, diagnostic } from './locales.js'
import type { useChatTargetState } from './pending-target-bar.js'
import type { QuoteChip } from './quote-attachment.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { type Draft, type DraftAnnotation, type Notebook, type Ref, sameDraft } from './session.js'
import type { CordisXStagedAttachment } from './staged-attachments.js'
import type { ComposerFilesController } from './use-composer-files.js'
import { restoreComposedUnsentDraft, type useComposerQuotes } from './use-composer-quotes.js'
import type { useFileReceiptReconciliation } from './use-file-receipt-reconciliation.js'
import type { useMessageAnnotations } from './use-message-annotations.js'
import type { HostFileReferencePayload } from './workspace-mentions.js'

export async function dispatchComposedChatSend(input: {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly book: Notebook
  readonly target: Ref
  readonly chat: CordisXSessionProjection | undefined
  readonly draft: Draft
  readonly source: Draft
  readonly mode: 'send' | 'steer' | 'queue'
  readonly expectedTurnId?: string
  readonly overrideText?: string
  readonly hasFiles: boolean
  readonly stagedAttachments?: readonly CordisXStagedAttachment[]
  readonly quotesSnapshot: readonly QuoteChip[]
  readonly annotationsSnapshot: readonly DraftAnnotation[]
  readonly fileReferences?: readonly HostFileReferencePayload[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly targetState: ReturnType<typeof useChatTargetState>
  readonly activeSelection: ReturnType<typeof useChatTargetState>['activeSelection']
  readonly latestSelectionRef: { readonly current: ReturnType<typeof useChatTargetState>['activeSelection'] }
  readonly composerFiles: ComposerFilesController
  readonly composerQuotes: ReturnType<typeof useComposerQuotes>
  readonly messageAnnotations: ReturnType<typeof useMessageAnnotations>
  readonly fileReceiptReconciliation: ReturnType<typeof useFileReceiptReconciliation>
  readonly liveTurn: ReturnType<typeof useLiveSessionTurn>
  readonly fileHandoffCallbacks?: PendingFileHandoffCallbacks
  readonly read: () => Promise<CordisXSessionProjection>
  readonly live: () => boolean
  readonly setDraft: (next: Draft | ((current: Draft) => Draft)) => void
  readonly showError: (message: string) => void
  readonly onClearSentMeta: () => void
  readonly onClearSentFileReferences?: () => void
  readonly onContinuedSession?: (destination: CordisXSessionProjection, notice?: string) => void
}): Promise<void> {
  const {
    t,
    platform,
    documents,
    book,
    target,
    chat,
    draft,
    source,
    mode,
    expectedTurnId,
    overrideText,
    hasFiles,
    stagedAttachments,
    quotesSnapshot,
    annotationsSnapshot,
    fileReferences,
    models,
    runtimeTargets,
    targetState,
    activeSelection,
    latestSelectionRef,
    composerFiles,
    composerQuotes,
    fileReceiptReconciliation,
    liveTurn,
    fileHandoffCallbacks,
    read,
    live,
    setDraft,
    showError,
    onClearSentMeta,
    onClearSentFileReferences,
    onContinuedSession,
  } = input

  const editorDraftSnapshot: Draft = { ...draft }
  const capturedDraftEditVersion = book.currentDraftEditVersion()
  const hasComposedMeta = overrideText !== undefined || annotationsSnapshot.length > 0 || quotesSnapshot.length > 0
    || Boolean(fileReferences?.length) || !sameDraft(editorDraftSnapshot, source)
  const restoreUnsentDraft = () =>
    restoreComposedUnsentDraft({
      hasComposedMeta,
      book,
      capturedDraftEditVersion,
      source,
      editorDraftSnapshot,
      live,
      setDraft,
    })
  if (hasFiles) {
    const filesSnapshot = [...composerFiles.files]
    const sentSelection = activeSelection
    const preSendBatch = fileHandoffStore.buildPendingFileBatch(target, filesSnapshot)
    fileHandoffCallbacks?.onRecordFileBatch(preSendBatch)
    const outcome = await sendSessionWithFiles({
      platform,
      documents,
      book,
      target,
      source,
      files: filesSnapshot,
      mode,
      ...(expectedTurnId ? { expectedTurnId } : {}),
      models,
      runtimeTargets,
      resolveLatestForSend: targetState.resolveLatestForSend,
      recordConfirmedIdleChange: targetState.recordConfirmedIdleChange,
      read,
      live,
    })
    if (outcome.status === 'accepted' && outcome.destination) {
      const unchangedDraftVersion = book.currentDraftEditVersion() === capturedDraftEditVersion
      if (unchangedDraftVersion) {
        composerQuotes.clearSentQuotes(quotesSnapshot)
        onClearSentFileReferences?.()
      }
      const res = fileHandoffStore.recordAcceptedContinuationWithFiles({
        destination: outcome.destination.ref,
        turnId: outcome.turnId,
        persistedAccepted: outcome.persistedAccepted,
        destinationDraftEditVersion: outcome.destinationDraftEditVersion,
        sourceDraft: source,
        callbacks: fileHandoffCallbacks,
        sentSelection,
        latestSelection: latestSelectionRef.current,
        unchangedDraftVersion,
      })
      const notice = res.reconcileWarning ? t('attach.accepted.reconcile') : undefined
      if (live() && res.shouldNavigate) onContinuedSession?.(outcome.destination, notice)
      else if (notice && live()) showError(notice)
      return
    }
    if (
      outcome.status === 'destination-ready'
      || outcome.status === 'destination-draft-conflict' || outcome.status === 'settings-unconfirmed'
    ) {
      if (live()) showError(diagnostic(Error(outcome.code), t))
      return
    }
    if (outcome.status === 'send-failed') {
      if (live()) {
        showError(outcome.fileSendStatus === 'unknown' ? t('attach.uncertain') : diagnostic(Error(outcome.code), t))
      }
      return
    }
    if (outcome.status === 'accepted' || outcome.status === 'unknown') {
      const warn = fileHandoffStore.recordFileSendHandoffOutcome({
        batchId: preSendBatch.id,
        alive: live(),
        outcome,
        mode,
        target,
        sourceDraft: source,
        editorDraft: editorDraftSnapshot,
        annotations: annotationsSnapshot,
        quotes: quotesSnapshot,
        files: filesSnapshot,
        draftEditVersion: capturedDraftEditVersion,
        callbacks: fileHandoffCallbacks,
        recordAcceptedSend: args => fileReceiptReconciliation.recordAcceptedSend({ currentBook: book, ...args }),
      })
      if (live() && outcome.status === 'accepted') {
        onClearSentFileReferences?.()
        liveTurn.markSubmittedTurn({
          mode,
          turnId: outcome.turnId,
          ...(outcome.inputId ? { inputId: outcome.inputId } : {}),
          draft: source,
          baselineTurnCount: chat?.turns.length ?? 0,
        })
      }
      if (warn && live()) {
        showError(t(warn === 'uncertain-warning' ? 'attach.uncertain' : 'attach.accepted.reconcile'))
      }
      return
    }
    if (!live() || outcome.status === 'cancelled') return await restoreUnsentDraft()
    await restoreUnsentDraft()
    throw Error('code' in outcome ? outcome.code : 'rejected')
  }
  const stagedSnapshot = stagedAttachments
    ?? (overrideText === undefined ? [...composerFiles.readyStagedAttachments] : [])
  try {
    await sendSessionTextTurn({
      t,
      platform,
      documents,
      book,
      target,
      source,
      ...(stagedSnapshot.length ? { stagedAttachments: stagedSnapshot } : {}),
      ...(fileReferences?.length ? { fileReferences } : {}),
      mode,
      models,
      runtimeTargets,
      resolveLatestForSend: targetState.resolveLatestForSend,
      recordConfirmedIdleChange: targetState.recordConfirmedIdleChange,
      clearPendingAfterContinuation: targetState.clearPendingAfterContinuation,
      read,
      live,
      onDraftSync: next => {
        if (hasComposedMeta && sameDraft(next, source) && !sameDraft(editorDraftSnapshot, source)) {
          return
        }
        if (book.currentDraftEditVersion() !== capturedDraftEditVersion) return
        setDraft(current =>
          book.currentDraftEditVersion() === capturedDraftEditVersion && sameDraft(current, editorDraftSnapshot)
            ? next
            : current
        )
      },
      onSubmitted: () => {
        if (stagedSnapshot.length > 0) composerFiles.consumeStagedAttachments(stagedSnapshot.map(item => item.id))
        onClearSentMeta()
        if (live()) {
          liveTurn.markSubmittedTurn({
            mode,
            ...(book.data.receipt?.turn ? { turnId: book.data.receipt.turn } : {}),
            draft: source,
            baselineTurnCount: chat?.turns.length ?? 0,
          })
        }
      },
      onError: showError,
      onContinuedSession,
    })
    await restoreUnsentDraft()
  } catch (err) {
    await restoreUnsentDraft()
    throw err
  }
}
