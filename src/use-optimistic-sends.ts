import type { Context } from '@deepseek-ai/cordis'
import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'cordisx/react'
import type { ChatPaneUiReviewCommentsBinding } from './use-ui-review-comments.js'
import type { RunningSubmitBehavior } from './composer-submit-preferences.js'
import type { RefocusComposerOptions } from './composer-focus.js'
import type { StagedTurnFile } from './composer-attachments.js'
import type { PendingFileHandoffCallbacks } from './file-handoff-store.js'
import type { useLiveSessionTurn } from './live-session-poll.js'
import { type Copy, diagnostic } from './locales.js'
import type { OptimisticSendActions } from './optimistic-send-list.js'
import {
  addOptimisticSend,
  classifyOptimisticSendFailure,
  computeOptimisticReceiptState,
  createOptimisticSendEntry,
  enqueueOptimisticDispatch,
  formatOptimisticDraftText,
  getOptimisticSends,
  getOptimisticSendVolatileFiles,
  hasPendingOptimisticDispatch,
  isOptimisticSendCoveredByDisplayedChat,
  isOptimisticSendReconciled,
  markOptimisticSendBookDraftCleaned,
  markOptimisticSendFailed,
  markOptimisticSendRetrying,
  markOptimisticSendSent,
  type OptimisticSendEntry,
  type OptimisticSendImagePreview,
  optimisticSendsSignature,
  reconcileOptimisticSendsForSession,
  removeOptimisticSend,
  subscribeOptimisticSends,
  updateOptimisticSend,
} from './optimistic-sends-store.js'
import type { useChatTargetState } from './pending-target-bar.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { active, type Draft, key, type Notebook, observe, type Ref, releaseReviewedReceipt } from './session.js'
import type { CordisXStagedAttachment } from './staged-attachments.js'
import { pushToast } from './toast-notifications.js'
import {
  hasPendingUiReviewScreenshots,
  type PendingUiReviewComment,
  spliceUiReviewCommentsIntoText,
} from './ui-review-comments.js'
import { dispatchComposedChatSend } from './use-chat-send.js'
import type { ComposerFilesController } from './use-composer-files.js'
import { composeOutgoingDraftForSend, type useComposerQuotes } from './use-composer-quotes.js'
import type { useFileReceiptReconciliation } from './use-file-receipt-reconciliation.js'
import type { useMessageAnnotations } from './use-message-annotations.js'
import type { WorkspaceMentionsController } from './use-workspace-mentions.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'

function buildOptimisticAttachmentPreviews(input: {
  readonly legacyFiles: readonly StagedTurnFile[]
  readonly stagedAttachments: readonly CordisXStagedAttachment[]
  readonly fileReferences: readonly WorkspaceFileReference[]
  readonly reviewComments: readonly PendingUiReviewComment[]
  readonly fallbackImageAlt: string
}): {
  readonly imagePreviews: readonly OptimisticSendImagePreview[]
  readonly fileNames: readonly string[]
} {
  const imagePreviews: OptimisticSendImagePreview[] = []
  const fileNames: string[] = []

  for (const file of input.legacyFiles) {
    if (file.mediaType.startsWith('image/')) {
      imagePreviews.push({
        id: `legacy:${file.id}`,
        alt: file.name || input.fallbackImageAlt,
        directSrc: `data:${file.mediaType};base64,${file.data}`,
      })
    } else if (file.name) {
      fileNames.push(file.name)
    }
  }

  for (const att of input.stagedAttachments) {
    if (att.isImage) {
      imagePreviews.push({
        id: `staged:${att.id}`,
        alt: att.name || input.fallbackImageAlt,
        stagedId: att.id,
      })
    } else if (att.name) {
      fileNames.push(att.name)
    }
  }

  for (const comment of input.reviewComments) {
    if (comment.screenshotDataUrl) {
      imagePreviews.push({
        id: `review:${comment.id}`,
        alt: comment.targetLabel || comment.comment || input.fallbackImageAlt,
        directSrc: comment.screenshotDataUrl,
      })
    }
  }

  for (const ref of input.fileReferences) {
    if (ref.name) fileNames.push(ref.name)
  }

  return { imagePreviews, fileNames }
}

function mergeRestoredDraft(current: Draft, restored: Draft): Draft {
  const curText = current.text.trim()
  const curNote = current.note.trim()
  if (!curText && !curNote) return { ...restored }
  const nextText = [restored.text, current.text].filter(part => part.trim().length > 0).join('\n\n')
  const nextNote = [restored.note, current.note].filter(part => part.trim().length > 0).join('\n\n')
  return {
    text: nextText,
    note: nextNote,
    ...(restored.noteLabel
      ? { noteLabel: restored.noteLabel }
      : current.noteLabel
      ? { noteLabel: current.noteLabel }
      : {}),
  }
}

const STALE_DRAFT_ECHO_WINDOW_MS = 300

export type StaleDraftEchoGuard = {
  readonly text: string
  readonly until: number
}

export { computeOptimisticReceiptState }

export function shouldIgnoreStaleDraftEcho(
  guardRef: { current: StaleDraftEchoGuard | undefined },
  incoming: Draft,
  now = Date.now(),
): boolean {
  const guard = guardRef.current
  if (!guard) return false
  if (now > guard.until) {
    guardRef.current = undefined
    return false
  }
  if (incoming.text === guard.text) {
    guardRef.current = undefined
    return true
  }
  guardRef.current = undefined
  return false
}

export function useOptimisticSendEntries(sessionKey: string): readonly OptimisticSendEntry[] {
  return useSyncExternalStore(
    subscribeOptimisticSends,
    () => getOptimisticSends(sessionKey),
    () => getOptimisticSends(sessionKey),
  )
}

export function useOptimisticSends(input: {
  readonly t: Copy
  readonly entries?: readonly OptimisticSendEntry[]
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly book: Notebook | undefined
  readonly target: Ref
  readonly chat: CordisXSessionProjection | undefined
  readonly liveChat: CordisXSessionProjection | undefined
  readonly displayedChat: CordisXSessionProjection | undefined
  readonly draft: Draft
  readonly draftRef: RefObject<Draft>
  readonly staleDraftEchoGuardRef?: { current: StaleDraftEchoGuard | undefined }
  readonly stickBottomRef: { current: boolean }
  readonly aliveRef: RefObject<boolean>
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly targetState: ReturnType<typeof useChatTargetState>
  readonly activeSelection: ReturnType<typeof useChatTargetState>['activeSelection']
  readonly latestSelectionRef: { readonly current: ReturnType<typeof useChatTargetState>['activeSelection'] }
  readonly composerFiles: ComposerFilesController
  readonly composerQuotes: ReturnType<typeof useComposerQuotes>
  readonly messageAnnotations: ReturnType<typeof useMessageAnnotations>
  readonly workspaceMentions: WorkspaceMentionsController
  readonly uiReviewComments?: ChatPaneUiReviewCommentsBinding
  readonly fileReceiptReconciliation: ReturnType<typeof useFileReceiptReconciliation>
  readonly liveTurn: ReturnType<typeof useLiveSessionTurn>
  readonly fileHandoffCallbacks?: PendingFileHandoffCallbacks
  readonly hasNewerTurns: boolean
  readonly returnToLatestWindow: () => void
  readonly canSteerTurn?: boolean
  readonly runningSubmitDefault?: RunningSubmitBehavior
  readonly work: (run: () => Promise<void>) => Promise<void>
  readonly read: () => Promise<CordisXSessionProjection>
  readonly setDraft: Dispatch<SetStateAction<Draft>>
  readonly saveDraftState: (d: Draft) => void
  readonly showError: (message: string) => void
  readonly setReselectNotice: (next: boolean) => void
  readonly resetRecall: () => void
  readonly clearEditAsDraft: () => void
  readonly focusComposer: () => void
  readonly refocusComposerAfterSend?: (options?: RefocusComposerOptions) => void
  readonly sync: () => void
  readonly onContinuedSession?: (destination: CordisXSessionProjection, notice?: string) => void
}) {
  const sessionKey = key(input.target)
  const subscribedEntries = useOptimisticSendEntries(sessionKey)
  const rawEntries = input.entries ?? subscribedEntries

  const authoritativeTurnsRef = useRef<readonly CordisXSessionProjection['turns'][number][]>([])
  authoritativeTurnsRef.current = input.chat?.turns ?? []

  // Authoritatively clear optimistic entries only once confirmed in `input.chat` (not volatile SSE overlays),
  // while `visibleEntries` below hides duplicates already rendered in `displayedChat`.
  const reconcileTurns = input.chat?.turns
  useEffect(() => {
    if (!reconcileTurns || reconcileTurns.length === 0) return
    reconcileOptimisticSendsForSession(sessionKey, reconcileTurns)
  }, [sessionKey, reconcileTurns])

  const visibleEntries = useMemo<readonly OptimisticSendEntry[]>(() => {
    if (rawEntries.length === 0) return rawEntries
    const displayedTurns = input.displayedChat?.turns
    return rawEntries.filter(entry => !isOptimisticSendCoveredByDisplayedChat(displayedTurns, entry))
  }, [rawEntries, input.displayedChat?.turns])

  const receiptState = useMemo(
    () => computeOptimisticReceiptState(input.book?.data.receipt, rawEntries),
    [input.book?.data.receipt, rawEntries],
  )
  const { hasActiveOptimisticSend, hasUncertainOptimisticSend, hasBlockingReceipt } = receiptState
  const signature = useMemo(() => optimisticSendsSignature(visibleEntries), [visibleEntries])

  const executeOptimisticEntry = async (args: {
    readonly entry: OptimisticSendEntry
    readonly mode: 'send' | 'steer' | 'queue'
    readonly expectedTurnId?: string
    readonly legacyFiles: readonly StagedTurnFile[]
    readonly book: Notebook
    readonly chatSnapshot?: CordisXSessionProjection
  }) => {
    const { entry, mode, expectedTurnId, legacyFiles, book, chatSnapshot } = args
    let currentMode: 'send' | 'steer' | 'queue' = mode
    let queueIdsBefore = currentMode === 'queue' ? new Set(book.data.queue.map(q => q.id)) : undefined
    let reachedDispatch = false
    let settled = false
    try {
      await dispatchComposedChatSend({
        t: input.t,
        platform: input.platform,
        documents: input.documents,
        book,
        target: input.target,
        chat: chatSnapshot ?? input.liveChat ?? input.chat,
        draft: entry.snapshot.editorDraft,
        source: entry.snapshot.sourceDraft,
        mode,
        expectedTurnId,
        overrideText: entry.snapshot.overrideText,
        hasFiles: legacyFiles.length > 0,
        legacyFilesSnapshot: legacyFiles,
        stagedAttachments: entry.snapshot.stagedAttachments,
        quotesSnapshot: entry.snapshot.quotes,
        annotationsSnapshot: entry.snapshot.annotations,
        reviewCommentsSnapshot: entry.snapshot.reviewComments,
        fileReferences: entry.snapshot.fileReferencesPayload,
        models: input.models,
        runtimeTargets: input.runtimeTargets,
        targetState: input.targetState,
        activeSelection: input.activeSelection,
        latestSelectionRef: input.latestSelectionRef,
        composerFiles: input.composerFiles,
        composerQuotes: input.composerQuotes,
        messageAnnotations: input.messageAnnotations,
        fileReceiptReconciliation: input.fileReceiptReconciliation,
        liveTurn: input.liveTurn,
        fileHandoffCallbacks: input.fileHandoffCallbacks,
        read: input.read,
        // Let the already-submitted RPC finish even if the user navigates to another chat.
        live: () => true,
        isMounted: () => input.aliveRef.current,
        suppressAutoRestoreDraft: true,
        clearBookDraftOnFailure: true,
        persistDraftBeforeSend: false,
        canSteerTurn: input.canSteerTurn,
        runningSubmitDefault: input.runningSubmitDefault,
        onModeAdapted: adapted => {
          currentMode = adapted.mode
          if (adapted.mode === 'queue') {
            queueIdsBefore ??= new Set(book.data.queue.map(q => q.id))
            return
          }
          updateOptimisticSend(sessionKey, entry.id, cur => {
            if (adapted.mode === 'steer') {
              return {
                ...cur,
                mode: 'steer',
                ...(adapted.turnId ? { turnId: adapted.turnId } : {}),
                ...(adapted.baselineUserItemIds ? { baselineUserItemIds: adapted.baselineUserItemIds } : {}),
                snapshot: {
                  ...cur.snapshot,
                  ...(adapted.turnId ? { expectedTurnId: adapted.turnId } : {}),
                },
              }
            }
            const { turnId: _ignoredTurnId, ...restEntry } = cur
            const { expectedTurnId: _ignoredExpected, ...restSnapshot } = cur.snapshot
            return {
              ...restEntry,
              mode: 'send',
              baselineUserItemIds: [],
              snapshot: restSnapshot,
            }
          })
        },
        onDispatchStart: () => {
          reachedDispatch = true
        },
        onAccepted: receipt => {
          settled = true
          if (receipt.continued || currentMode === 'queue') {
            removeOptimisticSend(sessionKey, entry.id)
            if (input.aliveRef.current) input.sync()
            return
          }
          markOptimisticSendSent(sessionKey, entry.id, {
            ...(receipt.turnId ? { turnId: receipt.turnId } : {}),
            ...(receipt.inputId ? { inputId: receipt.inputId } : {}),
          })
          reconcileOptimisticSendsForSession(sessionKey, authoritativeTurnsRef.current)
        },
        onOutcomeError: detail => {
          settled = true
          markOptimisticSendFailed(sessionKey, entry.id, {
            status: detail.uncertain ? 'uncertain' : 'failed',
            errorMessage: detail.message,
            errorCode: detail.code,
          })
        },
        setDraft: input.setDraft,
        showError: input.showError,
        onClearSentMeta: () => {},
        onClearSentFileReferences: () => {},
        onClearSentReviewComments: () => {},
        onReviewImageWarning: () => {
          if (input.aliveRef.current) {
            void pushToast({ tone: 'info', message: input.t('right.dock.review.image.failed') })
          }
        },
        onContinuedSession: input.onContinuedSession,
      })
      if (
        !settled && currentMode === 'queue' && queueIdsBefore && book.data.queue.some(q => !queueIdsBefore!.has(q.id))
      ) {
        settled = true
        removeOptimisticSend(sessionKey, entry.id)
        if (input.aliveRef.current) input.sync()
      }
      if (!settled) {
        const isUncertain = book.data.receipt?.state === 'dispatching' || reachedDispatch
        markOptimisticSendFailed(sessionKey, entry.id, {
          status: isUncertain ? 'uncertain' : 'failed',
          errorMessage: isUncertain ? input.t('optimistic.send.uncertain') : input.t('optimistic.send.failed'),
          errorCode: 'send.unsettled',
        })
      }
    } catch (err) {
      const classified = classifyOptimisticSendFailure({
        error: err,
        hasDispatchingReceipt: book.data.receipt?.state === 'dispatching',
        reachedDispatch,
        t: input.t,
      })
      markOptimisticSendFailed(sessionKey, entry.id, classified)
    }
  }

  const releaseOwnedReceiptIfNeeded = async (
    book: Notebook,
    priorFreshChat?: CordisXSessionProjection,
  ): Promise<
    { readonly blocked: boolean; readonly freshChat?: CordisXSessionProjection; readonly error?: unknown }
  > => {
    const receipt = book.data.receipt
    if (!receipt) return { blocked: false, freshChat: priorFreshChat }
    if (receipt.withFiles) return { blocked: true, freshChat: priorFreshChat }
    const trackedEntries = getOptimisticSends(sessionKey)
    const isOwnedByOptimistic = trackedEntries.some(
      item => item.status === 'sending' || item.status === 'sent' || item.status === 'uncertain',
    )
    if (!isOwnedByOptimistic) return { blocked: true, freshChat: priorFreshChat }
    try {
      const freshChat = priorFreshChat ?? await input.read()
      await observe(book, freshChat)
      if (book.data.receipt && !book.data.receipt.withFiles) {
        await releaseReviewedReceipt(book, book.data.receipt.id)
      }
      return { blocked: Boolean(book.data.receipt), freshChat }
    } catch (error) {
      return { blocked: true, freshChat: priorFreshChat, error }
    }
  }

  const refocusAfterSend = (options?: RefocusComposerOptions) => {
    if (input.refocusComposerAfterSend) input.refocusComposerAfterSend(options)
    else input.focusComposer()
  }

  const send = (mode: 'send' | 'steer' | 'queue', expectedTurnId?: string, overrideText?: string) => {
    const book = input.book
    if (!book) return Promise.resolve()
    const currentEntries = getOptimisticSends(sessionKey)
    const syncReceiptState = computeOptimisticReceiptState(book.data.receipt, currentEntries)

    // Queue mode preserves the existing blocking work() / queue tray behavior unchanged.
    if (mode === 'queue') {
      if (!book.data.creationUnverified && !book.data.receipt) {
        refocusAfterSend({ allowNoteFocus: true })
      }
      return input.work(async () => {
        if (book.data.creationUnverified) throw Error('unverified.session')
        if (book.data.receipt) throw Error('outstanding')
        const useDraft = overrideText === undefined
        if (
          useDraft
          && (input.composerFiles.reading || input.composerFiles.stagedUploading
            || input.composerFiles.pasteRejectionBlocked)
        ) return
        if (input.hasNewerTurns) input.returnToLatestWindow()
        input.setReselectNotice(false)
        input.resetRecall()
        input.clearEditAsDraft()
        const hasFiles = useDraft && input.composerFiles.files.length > 0
        const stagedSnapshot = useDraft ? [...input.composerFiles.readyStagedAttachments] : []
        const hasStaged = stagedSnapshot.length > 0
        const quotesSnapshot = useDraft ? [...input.composerQuotes.quotes] : []
        const annotationsSnapshot = useDraft ? [...input.messageAnnotations.annotations] : []
        const reviewSnapshot = useDraft ? [...(input.uiReviewComments?.getItems() ?? [])] : []
        const fileRefsSnapshot = useDraft ? [...input.workspaceMentions.references] : []
        const composed = composeOutgoingDraftForSend({
          draft: overrideText !== undefined ? { text: overrideText, note: '' } : input.draft,
          quotes: quotesSnapshot,
          annotations: annotationsSnapshot,
          hasFiles: hasFiles || hasStaged,
          hasLegacyFiles: hasFiles,
          annotationLabels: input.messageAnnotations.labels,
          fileReferences: fileRefsSnapshot,
          platform: input.platform,
          t: input.t,
        })
        if (!composed.ok) return input.showError(composed.error)
        const clearSentRefs = () => void (fileRefsSnapshot.length && input.workspaceMentions.clearReferences())
        try {
          await dispatchComposedChatSend({
            t: input.t,
            platform: input.platform,
            documents: input.documents,
            book,
            target: input.target,
            chat: input.chat,
            draft: input.draft,
            source: composed.source,
            mode,
            expectedTurnId,
            overrideText,
            hasFiles,
            quotesSnapshot,
            annotationsSnapshot,
            reviewCommentsSnapshot: reviewSnapshot,
            fileReferences: composed.fileReferences,
            models: input.models,
            runtimeTargets: input.runtimeTargets,
            targetState: input.targetState,
            activeSelection: input.activeSelection,
            latestSelectionRef: input.latestSelectionRef,
            composerFiles: input.composerFiles,
            composerQuotes: input.composerQuotes,
            messageAnnotations: input.messageAnnotations,
            fileReceiptReconciliation: input.fileReceiptReconciliation,
            liveTurn: input.liveTurn,
            fileHandoffCallbacks: input.fileHandoffCallbacks,
            read: input.read,
            live: () => input.aliveRef.current,
            setDraft: input.setDraft,
            showError: input.showError,
            onClearSentMeta: () => {
              input.messageAnnotations.clearSentAnnotations(annotationsSnapshot)
              input.composerQuotes.clearSentQuotes(quotesSnapshot)
              clearSentRefs()
            },
            onClearSentFileReferences: clearSentRefs,
            onClearSentReviewComments: input.uiReviewComments?.clearSent,
            onReviewImageWarning: () =>
              void pushToast({ tone: 'info', message: input.t('right.dock.review.image.failed') }),
            onContinuedSession: input.onContinuedSession,
          })
        } finally {
          refocusAfterSend()
        }
      })
    }

    // Optimistic non-blocking send/steer: validate synchronously, never wrap in work() / busy.
    if (book.data.creationUnverified) {
      input.showError(diagnostic(Error('unverified.session'), input.t))
      return Promise.resolve()
    }
    if (syncReceiptState.hasBlockingReceipt) {
      input.showError(diagnostic(Error('outstanding'), input.t))
      return Promise.resolve()
    }
    const useDraft = overrideText === undefined
    if (
      useDraft
      && (input.composerFiles.reading || input.composerFiles.stagedUploading
        || input.composerFiles.pasteRejectionBlocked)
    ) return Promise.resolve()
    const hasFiles = useDraft && input.composerFiles.files.length > 0
    const stagedSnapshot = useDraft ? [...input.composerFiles.readyStagedAttachments] : []
    const hasStaged = stagedSnapshot.length > 0
    const quotesSnapshot = useDraft ? [...input.composerQuotes.quotes] : []
    const annotationsSnapshot = useDraft ? [...input.messageAnnotations.annotations] : []
    const reviewSnapshot = useDraft ? [...(input.uiReviewComments?.getItems() ?? [])] : []
    const fileRefsSnapshot = useDraft ? [...input.workspaceMentions.references] : []
    const composed = composeOutgoingDraftForSend({
      draft: overrideText !== undefined ? { text: overrideText, note: '' } : input.draft,
      quotes: quotesSnapshot,
      annotations: annotationsSnapshot,
      hasFiles: hasFiles || hasStaged,
      hasLegacyFiles: hasFiles,
      annotationLabels: input.messageAnnotations.labels,
      fileReferences: fileRefsSnapshot,
      platform: input.platform,
      t: input.t,
    })
    if (!composed.ok) {
      input.showError(composed.error)
      return Promise.resolve()
    }
    if (input.hasNewerTurns) input.returnToLatestWindow()
    input.setReselectNotice(false)
    input.resetRecall()
    input.clearEditAsDraft()
    const clearSentRefs = () => void (fileRefsSnapshot.length && input.workspaceMentions.clearReferences())

    const legacyFilesSnapshot = hasFiles ? [...input.composerFiles.files] : []
    const editorDraftSnapshot: Draft = overrideText !== undefined
      ? { text: overrideText, note: '' }
      : { ...input.draft }
    const displayDraft: Draft = reviewSnapshot.length > 0
      ? { ...composed.source, text: spliceUiReviewCommentsIntoText(composed.source.text, reviewSnapshot) }
      : composed.source
    const composedText = formatOptimisticDraftText(displayDraft)
    const { imagePreviews, fileNames } = buildOptimisticAttachmentPreviews({
      legacyFiles: legacyFilesSnapshot,
      stagedAttachments: stagedSnapshot,
      fileReferences: fileRefsSnapshot,
      reviewComments: reviewSnapshot,
      fallbackImageAlt: input.t('message.images.one'),
    })
    const baseChat = input.liveChat ?? input.chat
    const baseTurns = baseChat?.turns ?? []
    const runningTurn = baseChat ? active(baseChat) : undefined
    const steerTurnId = mode === 'steer' ? (expectedTurnId ?? runningTurn?.id) : undefined
    const baselineUserItemIds = mode === 'steer' && steerTurnId
      ? (baseTurns.find(turn => turn.id === steerTurnId)?.items
        .filter(item => item.kind === 'user-message')
        .map(item => item.id) ?? [])
      : []

    const hasDraftToClean = useDraft
      && (Boolean(editorDraftSnapshot.text.trim() || editorDraftSnapshot.note.trim())
        || quotesSnapshot.length > 0
        || annotationsSnapshot.length > 0)
    const entry = createOptimisticSendEntry({
      sessionKey,
      mode,
      composedText,
      imagePreviews,
      fileNames,
      ...(steerTurnId ? { turnId: steerTurnId } : {}),
      baselineTurnCount: baseTurns.length,
      baselineTurnIds: baseTurns.map(turn => turn.id),
      baselineUserItemIds,
      ...(hasDraftToClean ? { needsBookDraftCleanup: true } : {}),
      snapshot: {
        editorDraft: editorDraftSnapshot,
        sourceDraft: composed.source,
        quotes: quotesSnapshot,
        annotations: annotationsSnapshot,
        reviewComments: reviewSnapshot,
        fileReferences: fileRefsSnapshot,
        ...(composed.fileReferences ? { fileReferencesPayload: composed.fileReferences } : {}),
        stagedAttachments: stagedSnapshot,
        ...(steerTurnId ? { expectedTurnId: steerTurnId } : {}),
        ...(overrideText !== undefined ? { overrideText } : {}),
        ...(legacyFilesSnapshot.length > 0 ? { hadVolatileLegacyFiles: true } : {}),
      },
    })

    // 1. Instantly insert optimistic user bubble into timeline & keep bottom pinned.
    addOptimisticSend(entry, legacyFilesSnapshot)
    input.stickBottomRef.current = true

    // 2. Instantly clear composer inputs while preserving full snapshot inside `entry`.
    let clearDraftPromise: Promise<unknown> = Promise.resolve()
    if (useDraft) {
      const preSendEditVersion = book.currentDraftEditVersion()
      if (input.staleDraftEchoGuardRef && editorDraftSnapshot.text.length > 0) {
        input.staleDraftEchoGuardRef.current = {
          text: editorDraftSnapshot.text,
          until: Date.now() + STALE_DRAFT_ECHO_WINDOW_MS,
        }
      }
      const emptyDraft: Draft = { text: '', note: '' }
      input.draftRef.current = emptyDraft
      input.setDraft(emptyDraft)
      input.composerQuotes.clearSentQuotes(quotesSnapshot, { skipPersist: true })
      input.messageAnnotations.clearSentAnnotations(annotationsSnapshot, { skipPersist: true })
      clearSentRefs()
      if (stagedSnapshot.length > 0) {
        input.composerFiles.consumeStagedAttachments(stagedSnapshot.map(item => item.id))
      }
      if (legacyFilesSnapshot.length > 0) {
        input.composerFiles.detachLocalFiles(legacyFilesSnapshot.map(file => file.id))
      }
      if (reviewSnapshot.length > 0) {
        input.uiReviewComments?.clearSent(reviewSnapshot.map(item => item.id))
      }
      refocusAfterSend({ allowNoteFocus: true })
      const sentQuoteIds = new Set(quotesSnapshot.map(item => item.id))
      const sentAnnotationIds = new Set(annotationsSnapshot.map(item => item.id))
      const clearRecordPromise = book.change(d => {
        if (book.currentDraftEditVersion() === preSendEditVersion) {
          d.draft = { text: '', note: '' }
        }
        if (sentQuoteIds.size > 0 && d.quotes) {
          const remainingQuotes = d.quotes.filter(item => !sentQuoteIds.has(item.id))
          if (remainingQuotes.length > 0) d.quotes = remainingQuotes
          else delete d.quotes
        }
        if (sentAnnotationIds.size > 0 && d.annotations) {
          const remainingAnnotations = d.annotations.filter(item => !sentAnnotationIds.has(item.id))
          if (remainingAnnotations.length > 0) d.annotations = remainingAnnotations
          else delete d.annotations
        }
      })
      const saveEmptyDraftPromise = book.currentDraftEditVersion() === preSendEditVersion
        ? book.saveDraft({ text: '', note: '' }, 'system')
        : Promise.resolve()
      const settledDraftClear = Promise.allSettled([clearRecordPromise, saveEmptyDraftPromise])
      clearDraftPromise = settledDraftClear
      if (hasDraftToClean) {
        void settledDraftClear.then(results => {
          if (results.every(result => result.status === 'fulfilled')) {
            markOptimisticSendBookDraftCleaned(sessionKey, entry.id)
          }
        })
      }
    } else {
      refocusAfterSend({ allowNoteFocus: true })
    }

    // 3. Serialize background RPC dispatches per session in FIFO order without blocking UI.
    const hadPriorFifoSend = hasPendingOptimisticDispatch(sessionKey)
    return enqueueOptimisticDispatch(sessionKey, async () => {
      await clearDraftPromise
      const receiptRelease = await releaseOwnedReceiptIfNeeded(book)
      if (receiptRelease.blocked) {
        if (receiptRelease.error !== undefined) {
          const errorCode = receiptRelease.error instanceof Error ? receiptRelease.error.message.trim() : ''
          markOptimisticSendFailed(sessionKey, entry.id, {
            status: 'failed',
            errorMessage: diagnostic(receiptRelease.error, input.t),
            ...(errorCode ? { errorCode } : {}),
          })
        } else {
          markOptimisticSendFailed(sessionKey, entry.id, {
            status: 'failed',
            errorMessage: diagnostic(Error('outstanding'), input.t),
            errorCode: 'outstanding',
          })
        }
        return
      }
      let freshChat = receiptRelease.freshChat
      let effectiveMode: 'send' | 'steer' | 'queue' = mode
      let effectiveExpectedTurnId = steerTurnId
      let activeEntry = entry
      const currentBaseChat = input.liveChat ?? input.chat
      if (effectiveMode === 'send' && (hadPriorFifoSend || (currentBaseChat && active(currentBaseChat)))) {
        if (!freshChat) {
          freshChat = await input.read().catch(() => undefined)
        }
        const activeTurn = freshChat ? active(freshChat) : (currentBaseChat ? active(currentBaseChat) : undefined)
        if (activeTurn) {
          const caps = input.platform.status().supportedCapabilities
          const isTextOnly = legacyFilesSnapshot.length === 0
            && stagedSnapshot.length === 0
            && !hasPendingUiReviewScreenshots(reviewSnapshot)
          if (input.canSteerTurn && input.runningSubmitDefault !== 'queue') {
            effectiveMode = 'steer'
            effectiveExpectedTurnId = activeTurn.id
            const nextBaselineUserIds = activeTurn.items
              .filter(item => item.kind === 'user-message')
              .map(item => item.id)
            const adapted = updateOptimisticSend(sessionKey, entry.id, cur => ({
              ...cur,
              mode: 'steer',
              turnId: activeTurn.id,
              baselineUserItemIds: nextBaselineUserIds,
              snapshot: { ...cur.snapshot, expectedTurnId: activeTurn.id },
            }))
            if (adapted) activeEntry = adapted
          } else if (caps.includes('turns.submit') && isTextOnly) {
            effectiveMode = 'queue'
          }
        }
      }
      await executeOptimisticEntry({
        entry: activeEntry,
        mode: effectiveMode,
        expectedTurnId: effectiveExpectedTurnId,
        legacyFiles: legacyFilesSnapshot,
        book,
        chatSnapshot: freshChat,
      })
    })
  }

  const retryOptimisticSend = (entryId: string) => {
    const book = input.book
    if (!book) return Promise.resolve()
    const entry = getOptimisticSends(sessionKey).find(item => item.id === entryId)
    if (!entry || entry.status === 'sending') return Promise.resolve()

    const volatileFiles = getOptimisticSendVolatileFiles(entry.id) ?? []
    const volatileLost = Boolean(entry.snapshot.hadVolatileLegacyFiles && volatileFiles.length === 0)
    const hasResendable = Boolean(
      entry.composedText.trim()
        || entry.snapshot.stagedAttachments.length > 0
        || (entry.snapshot.fileReferencesPayload?.length ?? 0) > 0
        || !volatileLost,
    )
    if (!hasResendable) {
      markOptimisticSendFailed(sessionKey, entry.id, {
        status: 'failed',
        errorMessage: input.t('optimistic.send.volatile.files.only.lost'),
        errorCode: 'volatile.files.lost',
      })
      return Promise.resolve()
    }

    const baseChat = input.liveChat ?? input.chat
    const baseTurns = baseChat?.turns ?? []
    const runningTurn = baseChat ? active(baseChat) : undefined
    const retryMode: 'send' | 'steer' = entry.mode === 'steer' && runningTurn ? 'steer' : 'send'
    const retryTurnId = retryMode === 'steer' ? runningTurn?.id : undefined
    const baselineUserItemIds = retryMode === 'steer' && retryTurnId
      ? (baseTurns.find(turn => turn.id === retryTurnId)?.items
        .filter(item => item.kind === 'user-message')
        .map(item => item.id) ?? [])
      : []

    const updated = markOptimisticSendRetrying(sessionKey, entry.id, {
      mode: retryMode,
      turnId: retryTurnId,
      baselineTurnCount: baseTurns.length,
      baselineTurnIds: baseTurns.map(turn => turn.id),
      baselineUserItemIds,
    })
    if (!updated) return Promise.resolve()
    input.stickBottomRef.current = true

    return enqueueOptimisticDispatch(sessionKey, async () => {
      const receiptRelease = await releaseOwnedReceiptIfNeeded(book)
      if (receiptRelease.blocked) {
        if (receiptRelease.error !== undefined) {
          const errorCode = receiptRelease.error instanceof Error ? receiptRelease.error.message.trim() : ''
          markOptimisticSendFailed(sessionKey, entry.id, {
            status: 'failed',
            errorMessage: diagnostic(receiptRelease.error, input.t),
            ...(errorCode ? { errorCode } : {}),
          })
        } else {
          markOptimisticSendFailed(sessionKey, entry.id, {
            status: 'failed',
            errorMessage: diagnostic(Error('outstanding'), input.t),
            errorCode: 'outstanding',
          })
        }
        return
      }
      const freshChat = receiptRelease.freshChat ?? await input.read().catch(() => undefined)
      let effectiveRetryMode: 'send' | 'steer' = retryMode
      let effectiveRetryTurnId: string | undefined = retryTurnId
      let activeEntry = updated
      if (freshChat) {
        const freshTurn = active(freshChat)
        const freshTurns = freshChat.turns
        const canSteer = Boolean(input.canSteerTurn && input.runningSubmitDefault !== 'queue')
        effectiveRetryMode = freshTurn && canSteer ? 'steer' : 'send'
        effectiveRetryTurnId = effectiveRetryMode === 'steer' ? freshTurn?.id : undefined
        const nextBaselineUserIds = effectiveRetryMode === 'steer' && effectiveRetryTurnId
          ? (freshTurn?.items.filter(item => item.kind === 'user-message').map(item => item.id) ?? [])
          : []
        const adapted = updateOptimisticSend(sessionKey, entry.id, cur => {
          const { turnId: _ignoredTurnId, ...restEntry } = cur
          const { expectedTurnId: _ignoredExpected, ...restSnapshot } = cur.snapshot
          return {
            ...restEntry,
            mode: effectiveRetryMode,
            ...(effectiveRetryTurnId ? { turnId: effectiveRetryTurnId } : {}),
            baselineTurnCount: freshTurns.length,
            baselineTurnIds: freshTurns.map(turn => turn.id),
            baselineUserItemIds: nextBaselineUserIds,
            snapshot: {
              ...restSnapshot,
              ...(effectiveRetryTurnId ? { expectedTurnId: effectiveRetryTurnId } : {}),
            },
          }
        })
        if (adapted) activeEntry = adapted
      }
      await executeOptimisticEntry({
        entry: activeEntry,
        mode: effectiveRetryMode,
        expectedTurnId: effectiveRetryTurnId,
        legacyFiles: volatileFiles,
        book,
        chatSnapshot: freshChat,
      })
    })
  }

  const editOptimisticSend = (entryId: string) => {
    const entry = getOptimisticSends(sessionKey).find(item => item.id === entryId)
    if (!entry || entry.status === 'sending') return
    if (input.staleDraftEchoGuardRef) input.staleDraftEchoGuardRef.current = undefined
    const book = input.book
    if (entry.status === 'uncertain' && book?.data.receipt?.state === 'dispatching') {
      void releaseReviewedReceipt(book, book.data.receipt.id)
        .then(() => {
          if (input.aliveRef.current) input.sync()
        })
        .catch(() => {})
    }
    if (entry.snapshot.quotes.length > 0) {
      input.composerQuotes.restoreQuotes(entry.snapshot.quotes)
    }
    if (entry.snapshot.annotations.length > 0) {
      input.messageAnnotations.restoreAnnotations(entry.snapshot.annotations)
    }
    if (entry.snapshot.fileReferences.length > 0) {
      input.workspaceMentions.restoreReferences(entry.snapshot.fileReferences)
    }
    const restoredReviewComments = entry.snapshot.reviewComments.length > 0 && Boolean(input.uiReviewComments)
    if (restoredReviewComments) {
      input.uiReviewComments?.restoreItems(entry.snapshot.reviewComments)
    }
    const restoredDraft: Draft = !entry.snapshot.editorDraft.text.trim()
        && !entry.snapshot.editorDraft.note.trim()
        && !restoredReviewComments
        && entry.composedText.trim()
      ? { text: entry.composedText, note: '' }
      : entry.snapshot.editorDraft
    const nextDraft = mergeRestoredDraft(input.draftRef.current, restoredDraft)
    input.saveDraftState(nextDraft)
    removeOptimisticSend(sessionKey, entry.id)
    input.focusComposer()
  }

  const reconcileOptimisticSend = (entryId: string) =>
    void input.work(async () => {
      const entry = getOptimisticSends(sessionKey).find(item => item.id === entryId)
      if (!entry) return
      const projection = await input.read()
      if (input.book) await observe(input.book, projection)
      if (isOptimisticSendReconciled(projection.turns, entry)) {
        removeOptimisticSend(sessionKey, entry.id)
        if (input.book?.data.receipt?.state === 'dispatching') {
          await releaseReviewedReceipt(input.book, input.book.data.receipt.id).catch(() => {})
        }
        return
      }
      markOptimisticSendFailed(sessionKey, entry.id, {
        status: 'uncertain',
        errorMessage: input.t('optimistic.send.reconcile.not.found'),
        errorCode: entry.errorCode,
      })
    })

  const discardOptimisticSend = (entryId: string) => {
    const entry = getOptimisticSends(sessionKey).find(item => item.id === entryId)
    if (!entry || entry.status === 'sending') return
    const book = input.book
    if (entry.status === 'uncertain' && book?.data.receipt?.state === 'dispatching') {
      void releaseReviewedReceipt(book, book.data.receipt.id)
        .then(() => {
          if (input.aliveRef.current) input.sync()
        })
        .catch(() => {})
    }
    removeOptimisticSend(sessionKey, entry.id)
  }

  const actions: OptimisticSendActions = {
    onRetry: retryOptimisticSend,
    onEdit: editOptimisticSend,
    onReconcile: reconcileOptimisticSend,
    onDiscard: discardOptimisticSend,
  }

  return {
    entries: visibleEntries,
    hasActiveOptimisticSend,
    hasUncertainOptimisticSend,
    suppressDispatchingReceiptNotice: hasActiveOptimisticSend || hasUncertainOptimisticSend,
    hasBlockingReceipt,
    signature,
    send,
    actions,
  }
}
