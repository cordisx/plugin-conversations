import type { Context } from '@deepseek-ai/cordis'
import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { type AdaptedSendMode, sendSessionTextTurn, sendSessionWithFiles } from './chat-send.js'
import type { StagedTurnFile } from './composer-attachments.js'
import * as fileHandoffStore from './file-handoff-store.js'
import type { PendingFileHandoffCallbacks } from './file-handoff-store.js'
import type { useLiveSessionTurn } from './live-session-poll.js'
import { type Copy, diagnostic } from './locales.js'
import type { useChatTargetState } from './pending-target-bar.js'
import type { QuoteChip } from './quote-attachment.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { type Draft, type DraftAnnotation, type Notebook, type Ref, sameDraft } from './session.js'
import type { CordisXStagedAttachment } from './staged-attachments.js'
import {
  cleanupUnusedUploadedReviewAttachments,
  hasPendingUiReviewScreenshots,
  MAX_OUTGOING_REVIEW_TEXT_CHARS,
  type PendingUiReviewComment,
  prepareReviewCommentAttachmentsForSend,
  spliceUiReviewCommentsIntoText,
} from './ui-review-comments.js'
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
  readonly legacyFilesSnapshot?: readonly StagedTurnFile[]
  readonly stagedAttachments?: readonly CordisXStagedAttachment[]
  readonly quotesSnapshot: readonly QuoteChip[]
  readonly annotationsSnapshot: readonly DraftAnnotation[]
  readonly reviewCommentsSnapshot?: readonly PendingUiReviewComment[]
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
  readonly isMounted?: () => boolean
  readonly suppressAutoRestoreDraft?: boolean
  readonly clearBookDraftOnFailure?: boolean
  readonly persistDraftBeforeSend?: boolean
  readonly canSteerTurn?: boolean
  readonly runningSubmitDefault?: 'steer' | 'queue'
  readonly onModeAdapted?: (adapted: AdaptedSendMode) => void
  readonly onDispatchStart?: () => void
  readonly onAccepted?: (receipt: {
    readonly turnId?: string
    readonly inputId?: string
    readonly continued?: boolean
  }) => void
  readonly onOutcomeError?: (detail: {
    readonly code: string
    readonly uncertain: boolean
    readonly message: string
  }) => void
  readonly setDraft: (next: Draft | ((current: Draft) => Draft)) => void
  readonly showError: (message: string) => void
  readonly onClearSentMeta: () => void
  readonly onClearSentFileReferences?: () => void
  readonly onClearSentReviewComments?: (sentIds: readonly string[]) => void
  readonly onReviewImageWarning?: () => void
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
    legacyFilesSnapshot,
    stagedAttachments,
    quotesSnapshot,
    annotationsSnapshot,
    reviewCommentsSnapshot,
    fileReferences,
    models,
    runtimeTargets,
    targetState,
    activeSelection,
    latestSelectionRef,
    composerFiles,
    composerQuotes,
    messageAnnotations,
    fileReceiptReconciliation,
    liveTurn,
    fileHandoffCallbacks,
    read,
    live,
    isMounted = live,
    suppressAutoRestoreDraft = false,
    clearBookDraftOnFailure = false,
    persistDraftBeforeSend = true,
    canSteerTurn,
    runningSubmitDefault,
    onModeAdapted,
    onDispatchStart,
    onAccepted,
    onOutcomeError,
    setDraft,
    showError,
    onClearSentMeta,
    onClearSentFileReferences,
    onClearSentReviewComments,
    onReviewImageWarning,
    onContinuedSession,
  } = input

  const editorDraftSnapshot: Draft = { ...draft }
  let activeMode: 'send' | 'steer' | 'queue' = mode
  let activeExpectedTurnId = expectedTurnId
  const handleModeAdapted = (adapted: AdaptedSendMode) => {
    activeMode = adapted.mode
    activeExpectedTurnId = adapted.mode === 'steer' ? adapted.turnId : undefined
    onModeAdapted?.(adapted)
  }
  const capturedDraftEditVersion = book.currentDraftEditVersion()
  const reviewSnapshot = overrideText === undefined ? (reviewCommentsSnapshot ?? []) : []
  const sentReviewIds = reviewSnapshot.map(item => item.id)
  if (reviewSnapshot.length > 0 && mode === 'queue' && hasPendingUiReviewScreenshots(reviewSnapshot)) {
    throw Error('attach.block.running')
  }
  const providedLegacyFiles = legacyFilesSnapshot ?? (hasFiles ? [...composerFiles.files] : [])
  const hasLegacyComposerFiles = providedLegacyFiles.length > 0
  const preparedReview = reviewSnapshot.length > 0
    ? await prepareReviewCommentAttachmentsForSend({
      platform,
      comments: reviewSnapshot,
      stagingMode: composerFiles.stagingMode,
      existingLegacyFileCount: hasLegacyComposerFiles ? providedLegacyFiles.length : 0,
      existingLegacyTotalBytes: hasLegacyComposerFiles
        ? providedLegacyFiles.reduce((sum, f) => sum + f.byteLength, 0)
        : 0,
      allowLegacyImages: mode === 'steer'
        ? composerFiles.steerCapability.canSteerImages
        : composerFiles.capability.canSelectImages,
    })
    : undefined
  if (preparedReview && preparedReview.failedScreenshotCount > 0) {
    onReviewImageWarning?.()
  }
  let effectiveSource = source
  if (reviewSnapshot.length > 0) {
    const splicedText = spliceUiReviewCommentsIntoText(source.text, reviewSnapshot, {
      screenshotNoteById: preparedReview?.screenshotNoteById,
    })
    if (splicedText.length > MAX_OUTGOING_REVIEW_TEXT_CHARS) {
      if (preparedReview?.uploadedStagedAttachments.length) {
        void cleanupUnusedUploadedReviewAttachments(platform, preparedReview.uploadedStagedAttachments)
      }
      if (onOutcomeError) onOutcomeError({ code: 'invalid.text', uncertain: false, message: t('invalid.text') })
      else if (isMounted()) showError(t('invalid.text'))
      return
    }
    effectiveSource = { ...source, text: splicedText }
  }
  const hasComposedMeta = overrideText !== undefined || annotationsSnapshot.length > 0 || quotesSnapshot.length > 0
    || reviewSnapshot.length > 0 || Boolean(fileReferences?.length) || !sameDraft(editorDraftSnapshot, effectiveSource)
  const restoreUnsentDraft = async () => {
    if (suppressAutoRestoreDraft) {
      if (
        clearBookDraftOnFailure
        && book.currentDraftEditVersion() === capturedDraftEditVersion
        && sameDraft(book.data.draft, effectiveSource)
      ) {
        await book.saveDraft({ text: '', note: '' }, 'system').catch(() => {})
      }
      return
    }
    await restoreComposedUnsentDraft({
      hasComposedMeta,
      book,
      capturedDraftEditVersion,
      source: effectiveSource,
      editorDraftSnapshot,
      live: isMounted,
      setDraft,
    })
  }
  const reviewLegacyFiles = preparedReview?.legacyTurnFiles ?? []
  if (hasLegacyComposerFiles || reviewLegacyFiles.length > 0) {
    const composerFilesSnapshot = providedLegacyFiles
    const filesSnapshot = [...composerFilesSnapshot, ...reviewLegacyFiles]
    const sentSelection = activeSelection
    const preSendBatch = fileHandoffStore.buildPendingFileBatch(target, composerFilesSnapshot)
    if (composerFilesSnapshot.length > 0) fileHandoffCallbacks?.onRecordFileBatch(preSendBatch)
    onDispatchStart?.()
    const outcome = await sendSessionWithFiles({
      platform,
      documents,
      book,
      target,
      source: effectiveSource,
      files: filesSnapshot,
      mode,
      ...(expectedTurnId ? { expectedTurnId } : {}),
      persistDraftBeforeSend,
      ...(canSteerTurn !== undefined ? { canSteerTurn } : {}),
      ...(runningSubmitDefault !== undefined ? { runningSubmitDefault } : {}),
      ...(onModeAdapted !== undefined ? { onModeAdapted: handleModeAdapted } : {}),
      models,
      runtimeTargets,
      resolveLatestForSend: targetState.resolveLatestForSend,
      recordConfirmedIdleChange: targetState.recordConfirmedIdleChange,
      read,
      live,
    })
    if (outcome.status === 'accepted' && outcome.destination) {
      onAccepted?.({
        turnId: outcome.turnId,
        ...(outcome.inputId ? { inputId: outcome.inputId } : {}),
        continued: true,
      })
      if (sentReviewIds.length > 0) onClearSentReviewComments?.(sentReviewIds)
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
        sourceDraft: effectiveSource,
        callbacks: fileHandoffCallbacks,
        sentSelection,
        latestSelection: latestSelectionRef.current,
        unchangedDraftVersion,
      })
      const notice = res.reconcileWarning ? t('attach.accepted.reconcile') : undefined
      if (isMounted() && res.shouldNavigate) onContinuedSession?.(outcome.destination, notice)
      else if (notice && isMounted()) showError(notice)
      return
    }
    if (
      outcome.status === 'destination-ready'
      || outcome.status === 'destination-draft-conflict' || outcome.status === 'settings-unconfirmed'
    ) {
      const msg = diagnostic(Error(outcome.code), t)
      if (onOutcomeError) onOutcomeError({ code: outcome.code, uncertain: false, message: msg })
      else if (isMounted()) showError(msg)
      return
    }
    if (outcome.status === 'send-failed') {
      const uncertain = outcome.fileSendStatus === 'unknown'
      const msg = uncertain ? t('attach.uncertain') : diagnostic(Error(outcome.code), t)
      if (onOutcomeError) onOutcomeError({ code: outcome.code, uncertain, message: msg })
      else if (isMounted()) showError(msg)
      return
    }
    if (outcome.status === 'accepted' || outcome.status === 'unknown') {
      const warn = fileHandoffStore.recordFileSendHandoffOutcome({
        batchId: preSendBatch.id,
        alive: isMounted(),
        outcome,
        mode: activeMode,
        target,
        sourceDraft: effectiveSource,
        editorDraft: editorDraftSnapshot,
        annotations: annotationsSnapshot,
        quotes: quotesSnapshot,
        ...(sentReviewIds.length > 0 ? { reviewCommentIds: sentReviewIds } : {}),
        files: composerFilesSnapshot,
        draftEditVersion: capturedDraftEditVersion,
        callbacks: fileHandoffCallbacks,
        recordAcceptedSend: args => fileReceiptReconciliation.recordAcceptedSend({ currentBook: book, ...args }),
      })
      if (outcome.status === 'accepted') {
        onAccepted?.({ turnId: outcome.turnId, ...(outcome.inputId ? { inputId: outcome.inputId } : {}) })
        if (sentReviewIds.length > 0) onClearSentReviewComments?.(sentReviewIds)
        if (isMounted()) {
          onClearSentFileReferences?.()
          liveTurn.markSubmittedTurn({
            mode: activeMode,
            turnId: outcome.turnId,
            ...(outcome.inputId ? { inputId: outcome.inputId } : {}),
            draft: effectiveSource,
            baselineTurnCount: chat?.turns.length ?? 0,
          })
        }
      } else if (onOutcomeError) {
        onOutcomeError({ code: outcome.code, uncertain: true, message: t('attach.uncertain') })
        return
      }
      if (warn && isMounted()) {
        showError(t(warn === 'uncertain-warning' ? 'attach.uncertain' : 'attach.accepted.reconcile'))
      }
      return
    }
    if (!live() || outcome.status === 'cancelled') {
      await restoreUnsentDraft()
      if (onOutcomeError) {
        onOutcomeError({ code: 'cancelled', uncertain: true, message: t('optimistic.send.uncertain') })
      }
      return
    }
    await restoreUnsentDraft()
    throw Error('code' in outcome ? outcome.code : 'rejected')
  }
  const composerStagedSnapshot = stagedAttachments
    ?? (overrideText === undefined ? [...composerFiles.readyStagedAttachments] : [])
  const uploadedReviewAttachments = preparedReview?.uploadedStagedAttachments ?? []
  const combinedStagedSnapshot = [...composerStagedSnapshot, ...uploadedReviewAttachments]
  let submitted = false
  let optimisticallyClearedMeta = false
  let outcomeReported = false
  try {
    await sendSessionTextTurn({
      t,
      platform,
      documents,
      book,
      target,
      source: effectiveSource,
      ...(combinedStagedSnapshot.length ? { stagedAttachments: combinedStagedSnapshot } : {}),
      ...(fileReferences?.length ? { fileReferences } : {}),
      mode,
      persistDraftBeforeSend,
      ...(canSteerTurn !== undefined ? { canSteerTurn } : {}),
      ...(runningSubmitDefault !== undefined ? { runningSubmitDefault } : {}),
      models,
      runtimeTargets,
      resolveLatestForSend: targetState.resolveLatestForSend,
      recordConfirmedIdleChange: targetState.recordConfirmedIdleChange,
      clearPendingAfterContinuation: targetState.clearPendingAfterContinuation,
      read,
      live,
      onDraftSync: next => {
        if (!isMounted()) return
        if (suppressAutoRestoreDraft) return
        if (hasComposedMeta && sameDraft(next, effectiveSource) && !sameDraft(editorDraftSnapshot, effectiveSource)) {
          return
        }
        if (book.currentDraftEditVersion() !== capturedDraftEditVersion) return
        setDraft(current =>
          book.currentDraftEditVersion() === capturedDraftEditVersion && sameDraft(current, editorDraftSnapshot)
            ? next
            : current
        )
      },
      onModeAdapted: handleModeAdapted,
      onDispatchStart: () => {
        onDispatchStart?.()
        if (!suppressAutoRestoreDraft && annotationsSnapshot.length > 0) {
          optimisticallyClearedMeta = true
          messageAnnotations.clearSentAnnotations(annotationsSnapshot)
        }
      },
      onSubmitted: () => {
        submitted = true
        if (composerStagedSnapshot.length > 0 && !suppressAutoRestoreDraft) {
          composerFiles.consumeStagedAttachments(composerStagedSnapshot.map(item => item.id))
        }
        if (sentReviewIds.length > 0 && !suppressAutoRestoreDraft) onClearSentReviewComments?.(sentReviewIds)
        if (!suppressAutoRestoreDraft) onClearSentMeta()
        const latestSteer = activeMode === 'steer' ? book.data.acceptedSteers?.at(-1) : undefined
        const resolvedTurnId = book.data.receipt?.turn || latestSteer?.turn
          || (activeMode === 'steer' ? activeExpectedTurnId : undefined)
        const resolvedInputId = book.data.receipt?.inputId || latestSteer?.id
        onAccepted?.({
          ...(resolvedTurnId ? { turnId: resolvedTurnId } : {}),
          ...(resolvedInputId ? { inputId: resolvedInputId } : {}),
        })
        if (isMounted()) {
          liveTurn.markSubmittedTurn({
            mode: activeMode,
            ...(resolvedTurnId ? { turnId: resolvedTurnId } : {}),
            ...(resolvedInputId ? { inputId: resolvedInputId } : {}),
            draft: effectiveSource,
            baselineTurnCount: chat?.turns.length ?? 0,
          })
        }
      },
      onError: message => {
        if (onOutcomeError) {
          outcomeReported = true
          const isUncertain = message === t('continuation.unknown')
          onOutcomeError({
            code: isUncertain ? 'continuation.unknown' : 'continuation.rejected',
            uncertain: isUncertain,
            message,
          })
        } else if (isMounted()) {
          showError(message)
        }
      },
      onContinuedSession: (destination, notice) => {
        onAccepted?.({ continued: true })
        if (isMounted()) onContinuedSession?.(destination, notice)
      },
    })
    if (!submitted && uploadedReviewAttachments.length > 0) {
      void cleanupUnusedUploadedReviewAttachments(platform, uploadedReviewAttachments)
    }
    if (!submitted && optimisticallyClearedMeta && !suppressAutoRestoreDraft) {
      messageAnnotations.restoreAnnotations(annotationsSnapshot)
    }
    if (!submitted && !outcomeReported) await restoreUnsentDraft()
    else if (!submitted && outcomeReported && clearBookDraftOnFailure) await restoreUnsentDraft()
  } catch (err) {
    if (!submitted && uploadedReviewAttachments.length > 0) {
      void cleanupUnusedUploadedReviewAttachments(platform, uploadedReviewAttachments)
    }
    const errCode = err instanceof Error ? err.message : String(err ?? '')
    const isUncertain = errCode === 'receipt.result-unknown' || book.data.receipt?.state === 'dispatching'
    if (!submitted && optimisticallyClearedMeta && !isUncertain && !suppressAutoRestoreDraft) {
      messageAnnotations.restoreAnnotations(annotationsSnapshot)
    }
    await restoreUnsentDraft()
    throw err
  }
}
