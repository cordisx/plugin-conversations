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
import type { RefocusComposerOptions } from './composer-focus.js'
import type { StagedTurnFile } from './composer-attachments.js'
import type { PendingFileHandoffCallbacks } from './file-handoff-store.js'
import type { useLiveSessionTurn } from './live-session-poll.js'
import type { Copy } from './locales.js'
import type { OptimisticSendActions } from './optimistic-send-list.js'
import {
  addOptimisticSend,
  classifyOptimisticSendFailure,
  createOptimisticSendEntry,
  formatOptimisticDraftText,
  getOptimisticSends,
  getOptimisticSendVolatileFiles,
  isOptimisticSendCoveredByDisplayedChat,
  isOptimisticSendReconciled,
  markOptimisticSendFailed,
  markOptimisticSendRetrying,
  markOptimisticSendSent,
  type OptimisticSendEntry,
  type OptimisticSendImagePreview,
  optimisticSendsSignature,
  reconcileOptimisticSendsForSession,
  removeOptimisticSend,
  subscribeOptimisticSends,
} from './optimistic-sends-store.js'
import type { useChatTargetState } from './pending-target-bar.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { active, type Draft, key, type Notebook, observe, type Ref, releaseReviewedReceipt } from './session.js'
import type { CordisXStagedAttachment } from './staged-attachments.js'
import { pushToast } from './toast-notifications.js'
import { type PendingUiReviewComment, spliceUiReviewCommentsIntoText } from './ui-review-comments.js'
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

  const liveTurnsRef = useRef<readonly CordisXSessionProjection['turns'][number][]>([])
  liveTurnsRef.current = (input.liveChat ?? input.chat)?.turns ?? []

  // Auto-reconcile whenever real turns arrive via SSE stream or Host read/poll.
  const reconcileTurns = (input.liveChat ?? input.chat)?.turns
  useEffect(() => {
    if (!reconcileTurns || reconcileTurns.length === 0) return
    reconcileOptimisticSendsForSession(sessionKey, reconcileTurns)
  }, [sessionKey, reconcileTurns])

  const visibleEntries = useMemo<readonly OptimisticSendEntry[]>(() => {
    if (rawEntries.length === 0) return rawEntries
    const displayedTurns = input.displayedChat?.turns
    return rawEntries.filter(entry => !isOptimisticSendCoveredByDisplayedChat(displayedTurns, entry))
  }, [rawEntries, input.displayedChat?.turns])

  const hasActiveOptimisticSend = useMemo(
    () => rawEntries.some(entry => entry.status === 'sending' || entry.status === 'sent'),
    [rawEntries],
  )
  const hasUncertainOptimisticSend = useMemo(
    () => rawEntries.some(entry => entry.status === 'uncertain'),
    [rawEntries],
  )
  const signature = useMemo(() => optimisticSendsSignature(visibleEntries), [visibleEntries])

  const executeOptimisticEntry = async (args: {
    readonly entry: OptimisticSendEntry
    readonly mode: 'send' | 'steer'
    readonly expectedTurnId?: string
    readonly legacyFiles: readonly StagedTurnFile[]
    readonly book: Notebook
  }) => {
    const { entry, mode, expectedTurnId, legacyFiles, book } = args
    let reachedDispatch = false
    let settled = false
    try {
      await dispatchComposedChatSend({
        t: input.t,
        platform: input.platform,
        documents: input.documents,
        book,
        target: input.target,
        chat: input.liveChat ?? input.chat,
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
        onDispatchStart: () => {
          reachedDispatch = true
        },
        onAccepted: receipt => {
          settled = true
          if (receipt.continued) {
            removeOptimisticSend(sessionKey, entry.id)
            return
          }
          markOptimisticSendSent(sessionKey, entry.id, {
            ...(receipt.turnId ? { turnId: receipt.turnId } : {}),
            ...(receipt.inputId ? { inputId: receipt.inputId } : {}),
          })
          reconcileOptimisticSendsForSession(sessionKey, liveTurnsRef.current)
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

  const refocusAfterSend = (options?: RefocusComposerOptions) => {
    if (input.refocusComposerAfterSend) input.refocusComposerAfterSend(options)
    else input.focusComposer()
  }

  const send = (mode: 'send' | 'steer' | 'queue', expectedTurnId?: string, overrideText?: string) => {
    if (input.book && !input.book.data.creationUnverified && !input.book.data.receipt) {
      refocusAfterSend({ allowNoteFocus: true })
    }
    return input.work(async () => {
      const book = input.book
      if (!book) return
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

      // Queue mode preserves the existing queue tray behavior unchanged.
      if (mode === 'queue') {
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
        return
      }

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
      // Atomically clear persisted `book.data.draft`, sent `quotes`, and sent `annotations`
      // without ever writing serialized `composed.source` (`> [Role]...`) into `book.data.draft`.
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
        // Immediately supersede any in-flight `saveDraft` loop iteration and track atomic clear in `activeDrafts`.
        const clearDraftPromise = book.currentDraftEditVersion() === preSendEditVersion
          ? book.saveDraft({ text: '', note: '' }, 'system')
          : Promise.resolve()
        await Promise.allSettled([clearRecordPromise, clearDraftPromise])
      }

      // 3. Dispatch real RPC asynchronously; errors update the bubble in-place.
      try {
        await executeOptimisticEntry({
          entry,
          mode,
          expectedTurnId: steerTurnId,
          legacyFiles: legacyFilesSnapshot,
          book,
        })
      } finally {
        refocusAfterSend()
      }
    })
  }

  const retryOptimisticSend = (entryId: string) =>
    void input.work(async () => {
      const book = input.book
      if (!book) return
      const entry = getOptimisticSends(sessionKey).find(item => item.id === entryId)
      if (!entry || entry.status === 'sending') return

      if (book.data.receipt?.state === 'dispatching') {
        await releaseReviewedReceipt(book, book.data.receipt.id)
      }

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
        return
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
      if (!updated) return
      input.stickBottomRef.current = true

      await executeOptimisticEntry({
        entry: updated,
        mode: retryMode,
        expectedTurnId: retryTurnId,
        legacyFiles: volatileFiles,
        book,
      })
    })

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
    signature,
    send,
    actions,
  }
}
