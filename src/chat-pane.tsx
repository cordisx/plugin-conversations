import { type Copy, diagnostic } from './locales.js'
import { type FC, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import {
  ChatComposerNotePanel,
  ChatComposerRunActions,
  type FastOpState,
  reconcilePendingContinuationOnMount,
  runInterruptChatTurn,
  runToggleChatFastMode,
  triggerSubmitShortcut,
} from './chat-composer-controls.js'
import type { ChatPaneProps } from './chat-pane-types.js'
import { SessionActions } from './session-actions.js'
import { QuestionReply } from './question-reply.js'
import { questionCatalog } from './questions.js'
import { buildChatTargetSelection, ChatToolbar } from './chat-toolbar.js'
import { sendSessionTextTurn, sendSessionWithFiles } from './chat-send.js'
import { ChatComposerSubcard, ChatPermissionControl } from './composer-subcard.js'
import { type StagedTurnFile } from './composer-attachments.js'
import { attachUnavailableNoteKey, ComposerFileTray } from './composer-file-tray.js'
import { ChatHeader } from './chat-header.js'
import { ChatStatusTray } from './chat-status-tray.js'
import { useExecutionPolicyRecovery } from './use-execution-policy-recovery.js'
import { readNativeFastMode } from './reasoning-effort.js'
import { readInBackground } from './background-read.js'
import {
  type ArchivedMutationTracker,
  createProjectedReadGate,
  type ProjectedReadGate,
  type ReconcileSnapshotToken,
} from './archived-sessions.js'
import { resolveContinuationService } from './continuation.js'
import { buildUnifiedSessionTimeline } from './continuation-history.js'
import { ChatTurnList } from './chat-turn-list.js'
import { ComposerAnnotationsBar } from './message-action-bar.js'
import { composeOutgoingDraftWithAnnotations } from './message-annotations.js'
import {
  appendQuoteToDraft,
  extractUserMessageHistory,
  formatQuotedExcerpt,
  type MessageCommentTarget,
} from './message-interactions.js'
import { SessionTimeline } from './session-timeline.js'
import { useComposerFiles } from './use-composer-files.js'
import { sessionDraftFileScope } from './draft-files-client.js'
import { useComposerRecall } from './use-composer-recall.js'
import { useContinuationLinks, useSessionTimelineNav } from './use-continuation-links.js'
import { useEditAsDraft } from './use-edit-as-draft.js'
import { useFileReceiptReconciliation } from './use-file-receipt-reconciliation.js'
import * as fileHandoffStore from './file-handoff-store.js'
import type { PendingFileHandoffBatch, PendingFileHandoffCallbacks } from './file-handoff-store.js'
import { useMessageAnnotations } from './use-message-annotations.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { resolvePendingTargetInfo, useChatTargetState } from './pending-target-bar.js'
import { type ProviderIconMap, SendArrow } from './brand-icons.js'
import { Button, MarkdownEditor, type MarkdownEditorHandle, type MarkdownEditorProps } from 'cordisx/ui'
import { hasHostPopover } from './host-popover.js'

const ComposerMarkdownEditor = MarkdownEditor as unknown as FC<
  MarkdownEditorProps & { readonly maxLength?: number; readonly embedded?: boolean }
>
import { writeTextToClipboard } from './session-menu-actions.js'
import type { OrganizationState } from './organization.js'
import type { Context } from '@deepseek-ai/cordis'
import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
} from 'cordisx/contracts'
import {
  active,
  dispatch,
  type Draft,
  key,
  nextQueued,
  Notebook,
  observe,
  type Ref,
  same,
  sameDraft,
} from './session.js'

export function ChatPane(
  {
    t,
    platform,
    documents,
    target,
    narrow = false,
    models,
    catalogSessions = [],
    runtimeTargets = [],
    providerIcons,
    initialDraft,
    initialNotice,
    initialMemoryFiles,
    pendingFileBatches,
    fileHandoffCallbacks,
    externalSyncSeq = 0,
    updateSummary,
    archiveGuard,
    onBack,
    onExpandList,
    resolveSessionLink,
    org,
    onTogglePin,
    onSetCustomTitle,
    onSetSessionGroup,
    onCreateGroupAndMove,
    onSetSessionTags,
    onArchiveSession,
    onRestoreSession,
    onForkedSession,
    onDeletedSession,
    onContinuedSession,
    onOpenLinkedSession,
  }: ChatPaneProps,
) {
  const [chat, showChat] = useState<CordisXSessionProjection>(), [book, setBook] = useState<Notebook>()
  const [restoredDraft, showRestoredDraft] = useState(false),
    [noteOpen, setNoteOpen] = useState(false),
    [reselectNotice, setReselectNotice] = useState(false)
  const [draft, setDraft] = useState<Draft>({ text: '', note: '' }),
    [error, showError] = useState(initialNotice ?? ''),
    [feedback, showFeedback] = useState(''),
    [busy, setBusy] = useState(false),
    [fastOp, setFastOp] = useState<FastOpState | undefined>(undefined)
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => {
    if (feedbackTimerRef.current !== undefined) clearTimeout(feedbackTimerRef.current)
  }, [])
  const setTransientFeedback = (message: string) => {
    if (feedbackTimerRef.current !== undefined) clearTimeout(feedbackTimerRef.current)
    showFeedback(message)
    feedbackTimerRef.current = setTimeout(() => {
      feedbackTimerRef.current = undefined
      if (alive.current) showFeedback('')
    }, 2600)
  }
  const [, render] = useState(0), actions = useRef(new SessionActions()), alive = useRef(false)
  const logRef = useRef<HTMLDivElement>(null), stickBottom = useRef(true)
  const editorRef = useRef<MarkdownEditorHandle>(null), textareaRef = useRef<HTMLTextAreaElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const archiveGuardRef = useRef(archiveGuard)
  archiveGuardRef.current = archiveGuard
  const readGateRef = useRef<ProjectedReadGate>(createProjectedReadGate(() => archiveGuardRef.current))
  const status = platform.status(), caps = status.supportedCapabilities
  const targetState = useChatTargetState({ book, chat, models, canControl: caps.includes('tasks.control') })
  const messageAnnotations = useMessageAnnotations({
    t,
    book,
    draftNote: draft.note,
    live: () => alive.current,
    onError: showError,
  })
  const sync = () => {
    if (alive.current) render(n => n + 1)
  }
  const acceptRead = (projected: CordisXSessionProjection, ticket: ReturnType<ProjectedReadGate['beginRead']>) =>
    readGateRef.current.accept(projected, ticket, (accepted, token) => {
      targetState.observeRead(accepted)
      showChat(accepted)
      updateSummary(accepted, token)
    })
  async function read() {
    const ticket = readGateRef.current.beginRead()
    const r = await platform.tasks.read({ session: target })
    if (!r.ok) throw Error(r.error.code)
    if (!same(target, r.value.ref)) throw Error('wrong.ref')
    if (alive.current) acceptRead(r.value, ticket)
    return r.value
  }
  useEffect(() => {
    let current = true
    alive.current = true
    void (async () => {
      const b = await Notebook.open(documents, target)
      if (!current) return
      if (initialDraft && b.revision === 0) {
        await b.change(d => {
          d.draft = initialDraft
        })
      }
      if (!current) return
      setBook(b)
      setDraft(b.data.draft)
      messageAnnotations.loadFromBook(b)
      targetState.loadFromBook(b)
      showRestoredDraft(!!(b.data.draft.text || b.data.draft.note || b.data.annotations?.length))
      const c = await read()
      if (current) await observe(b, c)
      if (current) {
        await reconcilePendingContinuationOnMount({
          platform,
          documents,
          sourceBook: b,
          runtimeTargets,
          t,
          live: () => current && alive.current,
          setDraft,
          showError,
        })
      }
      sync()
    })().catch(e => {
      if (current) showError(diagnostic(e, t))
    })
    return () => {
      current = false
      alive.current = false
    }
  }, [])
  useEffect(() => {
    if (externalSyncSeq === 0 || !alive.current) return
    void actions.current.refresh(async () => {
      if (alive.current) await read()
    })
  }, [externalSyncSeq])

  async function work(run: () => Promise<void>) {
    if (!alive.current || actions.current.pending) return
    setBusy(true)
    showError('')
    try {
      await actions.current.run(async () => {
        if (alive.current) await run()
      })
    } catch (e) {
      if (alive.current) showError(diagnostic(e, t))
    } finally {
      if (alive.current) {
        setBusy(false)
        sync()
      }
    }
  }
  const saveDraftState = (d: Draft) => {
    setDraft(d)
    showRestoredDraft(false)
    if (book) {
      void book.saveDraft(d).catch(e => {
        if (alive.current) showError(diagnostic(e, t))
      })
    }
  }
  const continuationLinks = useContinuationLinks({
    t,
    platform,
    chat,
    book,
    catalogSessions,
    runtimeTargets,
    onNavigateRef: onOpenLinkedSession,
  })
  const timelineEntries = useMemo(
    () => buildUnifiedSessionTimeline(chat, continuationLinks.view),
    [chat, continuationLinks.view],
  )
  const timelineNav = useSessionTimelineNav({
    entries: timelineEntries,
    logRef,
    stickBottom,
    live: () => alive.current,
  })
  const userHistory = useMemo(() => extractUserMessageHistory(chat), [chat])
  const recall = useComposerRecall({
    userHistory,
    draftText: draft.text,
    disabled: busy,
    onReplaceDraftText: nextText => saveDraftState({ ...draft, text: nextText }),
  })
  const edit = (d: Draft) => {
    recall.resetRecall()
    saveDraftState(d)
  }
  const focusComposer = () => {
    requestAnimationFrame(() => {
      if (hasHostPopover()) editorRef.current?.focus()
      else textareaRef.current?.focus()
    })
  }
  const handleCopyMessage = (text: string) => {
    void writeTextToClipboard(text).then(
      () => {
        if (alive.current) setTransientFeedback(t('message.copied'))
      },
      err => {
        if (alive.current) showError(diagnostic(err, t))
      },
    )
  }
  const handleQuoteMessage = (input: {
    readonly excerpt: string
    readonly role: 'user-message' | 'assistant-message'
    readonly originSummary?: string
  }) => {
    const quoted = formatQuotedExcerpt(input.excerpt, {
      speakerLabel: input.role === 'user-message' ? t('user') : t('assistant'),
      originSummary: input.originSummary,
    })
    if (!quoted) return
    edit({ ...draft, text: appendQuoteToDraft(draft.text, quoted) })
    focusComposer()
  }
  const handleCommentMessage = (nextTarget: MessageCommentTarget) => messageAnnotations.openForTarget(nextTarget)
  useEffect(() => {
    if (!book || !chat) return
    const running = !!active(chat)
      || (book.data.receipt?.state === 'accepted' && !book.data.receipt.turnOutcome)
      || book.data.queue.length > 0
    let ended = false
    const tick = async () => {
      if (ended || !alive.current || document.visibilityState === 'hidden') return
      try {
        const ticket = readGateRef.current.beginRead()
        const result = await readInBackground(platform, target)
        if (result.status !== 'read') {
          clearInterval(poll)
          if (running && alive.current) {
            showError(
              result.status === 'error'
                ? diagnostic(Error(result.code), t)
                : t(result.status === 'unauthorized' ? 'background.authorization' : 'background.unsupported'),
            )
          }
          return
        }
        const c = result.chat
        if (!same(target, c.ref)) throw Error('wrong.ref')
        if (ended || !alive.current) return
        if (!acceptRead(c, ticket)) return
        await observe(book, c)
        const queued = nextQueued(book, c)
        if (queued && !ended && alive.current && !actions.current.pending) {
          await dispatch(platform, book, c, queued.draft, 'send', queued, () => alive.current)
        }
        sync()
      } catch (e) {
        if (alive.current) {
          showError(diagnostic(e, t))
          clearInterval(poll)
        }
      }
    }
    const poll = setInterval(() => {
      void actions.current.refresh(tick)
    }, running ? 1700 : 10_000)
    const visible = () => {
      if (document.visibilityState === 'visible') void actions.current.refresh(tick)
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      ended = true
      clearInterval(poll)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [book, chat?.ref.remoteSessionId, chat?.turns.at(-1)?.state, book?.data.receipt?.state, book?.data.queue.length])
  const questions = chat ? questionCatalog(chat) : undefined
  const resumeNeeded = !!(chat && 'connectionState' in chat && chat.connectionState === 'resume-required')
  const run = chat && active(chat)
  const activeSelection = targetState.activeSelection
  const latestSelectionRef = useRef(activeSelection)
  latestSelectionRef.current = activeSelection
  const selectedTargetModel = activeSelection
    ? models.find(
      m =>
        m.ref.providerId === activeSelection.providerId
        && m.ref.modelId === activeSelection.modelId
        && (!activeSelection.hostId || m.hostId === activeSelection.hostId),
    )
    : undefined
  const pendingTargetInfo = resolvePendingTargetInfo({
    chat,
    selection: activeSelection,
    models,
    runtimeTargets,
    canControl: caps.includes('tasks.control'),
    appliedEffort: targetState.effectiveAppliedEffort,
    t,
  })
  const continuationFilesReady = pendingTargetInfo?.kind === 'continuation' && !book?.data.continuation && !run
    && !!resolveContinuationService(platform) && runtimeTargets.length > 0
  const composerFiles = useComposerFiles({
    scopeKey: key(target),
    draftFileScope: sessionDraftFileScope(target),
    onStageFile: f => fileHandoffCallbacks?.onRecordFileBatch(fileHandoffStore.buildPendingFileBatch(target, [f])),
    platform,
    supportedCapabilities: caps,
    platformMode: status.mode,
    model: selectedTargetModel,
    running: !!run,
    activeTurnId: run?.id,
    continuationPending: (pendingTargetInfo?.kind === 'continuation' && !continuationFilesReady)
      || !!book?.data.continuation,
    targetChangePending: pendingTargetInfo?.kind === 'configure' || !!book?.data.modelChange,
    disabled: busy || !!book?.data.receipt,
    initialFiles: initialMemoryFiles,
  })
  const editAsDraft = useEditAsDraft({
    t,
    book,
    target,
    draft,
    commentTarget: messageAnnotations.pendingTarget,
    hasAnnotations: messageAnnotations.annotations.length > 0,
    stagedFileCount: composerFiles.files.length,
    busy,
    live: () => alive.current,
    onApplyDraft: nextDraft => {
      setDraft(nextDraft)
      showRestoredDraft(false)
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
    onFocusComposer: focusComposer,
    onError: showError,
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
    live: () => alive.current,
    removeSentFiles: composerFiles.removeFiles,
    clearSentAnnotations: messageAnnotations.clearSentAnnotations,
    resolveCompletedFileDigests: fileHandoffCallbacks?.onResolveCompletedFileDigests,
    onReconcilePersistedDeletes: fileHandoffCallbacks?.onReconcilePersistedDeletes,
    onCompletedBatch: c => fileHandoffCallbacks?.onCompleteFileBatch(c.session, c.fileIds, c.handoffId),
    onSyncDraft: (snap, persisted, expectedVersion) =>
      setDraft(cur => book?.currentDraftEditVersion() === expectedVersion && sameDraft(cur, snap) ? persisted : cur),
    onSynced: sync,
  })
  const send = (mode: 'send' | 'steer' | 'queue', expectedTurnId?: string) =>
    work(async () => {
      if (!book) return
      if (book.data.creationUnverified) throw Error('unverified.session')
      if (book.data.receipt) throw Error('outstanding')
      if (composerFiles.reading || composerFiles.pasteRejectionBlocked) return
      showRestoredDraft(false)
      setReselectNotice(false)
      recall.resetRecall()
      editAsDraft.clearAll()
      const hasFiles = composerFiles.files.length > 0
      const annotationsSnapshot = [...messageAnnotations.annotations]
      const composed = composeOutgoingDraftWithAnnotations({
        draft,
        annotations: annotationsSnapshot,
        hasFiles,
        labels: messageAnnotations.labels,
      })
      if (!composed.ok) {
        showError(composed.reason === 'excerpt-too-long' ? t('annotations.excerpt.limit') : t('annotations.limit'))
        return
      }
      const source = composed.source
      const editorDraftSnapshot: Draft = { ...draft }
      const capturedDraftEditVersion = book.currentDraftEditVersion()
      const restoreUnsentDraft = async () => {
        if (annotationsSnapshot.length === 0 || book.data.receipt || book.data.continuation) return
        if (book.currentDraftEditVersion() !== capturedDraftEditVersion) return
        if (sameDraft(book.data.draft, source) && !sameDraft(editorDraftSnapshot, source)) {
          await book.saveDraft(editorDraftSnapshot, 'system').catch(() => {})
          if (alive.current && book.currentDraftEditVersion() === capturedDraftEditVersion) {
            setDraft(current =>
              book.currentDraftEditVersion() === capturedDraftEditVersion && sameDraft(current, source)
                ? editorDraftSnapshot
                : current
            )
          }
        }
      }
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
          live: () => alive.current,
        })
        if (outcome.status === 'accepted' && outcome.destination) {
          const notice = !outcome.persistedAccepted ? t('attach.accepted.reconcile') : undefined
          if (outcome.persistedAccepted && outcome.destinationDraftEditVersion !== undefined) {
            fileHandoffCallbacks?.onRecordFileBatch(fileHandoffStore.buildAcceptedFileBatch({
              target: outcome.destination.ref,
              action: 'send',
              turnId: outcome.turnId,
              sourceDraft: source,
              editorDraft: source,
              annotations: [],
              files: [],
              draftEditVersion: outcome.destinationDraftEditVersion,
            }))
          }
          const latestSel = latestSelectionRef.current
          const unchangedTarget = latestSel?.providerId === sentSelection?.providerId
            && latestSel?.modelId === sentSelection?.modelId
            && latestSel?.hostId === sentSelection?.hostId
            && latestSel?.effort === sentSelection?.effort
          if (alive.current && book.currentDraftEditVersion() === capturedDraftEditVersion && unchangedTarget) {
            onContinuedSession?.(outcome.destination, notice)
          } else if (notice && alive.current) {
            showError(notice)
          }
          return
        }
        if (
          outcome.status === 'destination-ready'
          || outcome.status === 'destination-draft-conflict' || outcome.status === 'settings-unconfirmed'
        ) {
          if (alive.current) showError(diagnostic(Error(outcome.code), t))
          return
        }
        if (outcome.status === 'send-failed') {
          if (alive.current) {
            showError(outcome.fileSendStatus === 'unknown' ? t('attach.uncertain') : diagnostic(Error(outcome.code), t))
          }
          return
        }
        if (outcome.status === 'accepted' || outcome.status === 'unknown') {
          const warn = fileHandoffStore.recordFileSendHandoffOutcome({
            batchId: preSendBatch.id,
            alive: alive.current,
            outcome,
            mode,
            target,
            sourceDraft: source,
            editorDraft: editorDraftSnapshot,
            annotations: annotationsSnapshot,
            files: filesSnapshot,
            draftEditVersion: capturedDraftEditVersion,
            callbacks: fileHandoffCallbacks,
            recordAcceptedSend: args => fileReceiptReconciliation.recordAcceptedSend({ currentBook: book, ...args }),
          })
          if (warn && alive.current) {
            showError(t(warn === 'uncertain-warning' ? 'attach.uncertain' : 'attach.accepted.reconcile'))
          }
          return
        }
        if (!alive.current || outcome.status === 'cancelled') return await restoreUnsentDraft()
        await restoreUnsentDraft()
        throw Error('code' in outcome ? outcome.code : 'rejected')
      }
      try {
        await sendSessionTextTurn({
          t,
          platform,
          documents,
          book,
          target,
          source,
          mode,
          models,
          runtimeTargets,
          resolveLatestForSend: targetState.resolveLatestForSend,
          recordConfirmedIdleChange: targetState.recordConfirmedIdleChange,
          clearPendingAfterContinuation: targetState.clearPendingAfterContinuation,
          read,
          live: () => alive.current,
          onDraftSync: next => {
            if (annotationsSnapshot.length > 0 && sameDraft(next, source) && !sameDraft(editorDraftSnapshot, source)) {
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
            messageAnnotations.clearSentAnnotations(annotationsSnapshot)
          },
          onError: showError,
          onContinuedSession,
        })
        await restoreUnsentDraft()
      } catch (err) {
        await restoreUnsentDraft()
        throw err
      }
    })
  const runtimeFeatures =
    models.find(m => m.ref.providerId === chat?.ref.providerId && m.ref.modelId === chat.model.modelId)?.features ?? []
  const canSteer = !runtimeFeatures.includes('interrupt-only/v1')
  const continuation = book?.data.continuation
  const policyRecovery = useExecutionPolicyRecovery({
    t,
    chat,
    book,
    target,
    platform,
    running: !!run,
    busy,
    actionsRef: actions,
    aliveRef: alive,
    work,
    read,
  })
  const hasFiles = composerFiles.files.length > 0
  const filesBlocked = composerFiles.reading || composerFiles.pasteRejectionBlocked
    || (hasFiles && !composerFiles.sendEvaluation.allowed)
  const steerFilesBlocked = composerFiles.reading || composerFiles.pasteRejectionBlocked
    || (hasFiles && !composerFiles.steerEvaluation.allowed)
  const hasOutgoingContent = Boolean(
    draft.text.trim() || messageAnnotations.annotations.length > 0 || hasFiles,
  )
  const submitDisabled = busy || !!book?.data.creationUnverified || !hasOutgoingContent || !!book?.data.modelChange
    || !!continuation
    || !chat || chat.state !== 'active'
    || !activeSelection?.modelId
    || !!book?.data.receipt
    || filesBlocked
    || (hasFiles && !!run)
    || (resumeNeeded && !caps.includes('tasks.control')) || (!run && !!book?.data.queue.length)
  const hasOutstanding = !!(book?.data.receipt || book?.data.modelChange || continuation || book?.data.queue.length)
  const attachHint = composerFiles.capability.canSelectImages
    ? t('attach.hint.text.images')
    : t('attach.hint.text.only')
  const unsupportedQuestion = !!(
    questions?.unsupported || (!!questions?.requests.length && !caps.includes('turns.control'))
  )
  const receiptTurnState = book?.data.receipt?.turn
    ? chat?.turns.find(item => item.id === book.data.receipt?.turn)?.state
    : undefined
  const showNote = noteOpen || !!draft.note
  const sendLabel = run ? t('enqueue') : t('send')
  useEffect(() => {
    if (stickBottom.current && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [chat?.turns.length, chat?.turns.at(-1)?.items.length, chat?.turns.at(-1)?.state])
  return (
    <section className='cx-chat-pane'>
      <ChatHeader
        t={t}
        platform={platform}
        target={target}
        chat={chat}
        run={run}
        supportedCapabilities={caps}
        creationUnverified={!!book?.data.creationUnverified}
        hasOutstanding={hasOutstanding}
        busy={busy}
        error={error}
        feedback={feedback}
        unsupportedQuestion={unsupportedQuestion}
        onExpandList={onExpandList}
        onBack={onBack}
        resolveSessionLink={resolveSessionLink}
        org={org}
        onTogglePin={onTogglePin}
        onSetCustomTitle={onSetCustomTitle}
        onSetSessionGroup={onSetSessionGroup}
        onCreateGroupAndMove={onCreateGroupAndMove}
        onSetSessionTags={onSetSessionTags}
        onArchiveSession={onArchiveSession}
        onRestoreSession={onRestoreSession}
        onForkedSession={onForkedSession}
        onDeletedSession={onDeletedSession}
        work={work}
        read={read}
        live={() => alive.current}
        onFeedback={setTransientFeedback}
        onError={showError}
      />
      <div
        className='cx-chat-stage'
        data-has-timeline={timelineNav.hasTimeline ? 'true' : undefined}
        data-timeline-narrow={narrow && timelineNav.hasTimeline ? 'true' : undefined}
      >
        <SessionTimeline
          t={t}
          entries={timelineEntries}
          activeEntryId={timelineNav.effectiveActiveEntryId}
          narrow={narrow}
          onSelectEntry={timelineNav.jumpToEntry}
        />
        <ChatTurnList
          t={t}
          chat={chat}
          error={error}
          logRef={logRef}
          retryDisabled={busy || !!draft.text || !!draft.note || !!book?.data.receipt || !!continuation}
          busy={busy}
          continuationView={continuationLinks.view}
          highlightedEntryId={timelineNav.highlightedEntryId}
          onScrollStickChange={stick => {
            stickBottom.current = stick
          }}
          onActiveEntryChange={timelineNav.setActiveEntryId}
          onRetryDraft={edit}
          onCopyMessage={handleCopyMessage}
          onQuoteMessage={handleQuoteMessage}
          onCommentMessage={handleCommentMessage}
          onAddAnnotation={(nextTarget, comment) => messageAnnotations.addAnnotation(comment, nextTarget)}
          onEditAsDraft={editAsDraft.requestEditAsDraft}
          onOpenContinuationPeer={continuationLinks.openPeer}
        />
      </div>
      {book && (
        <div className='cx-composer-dock'>
          <div className='cx-composer-inner'>
            {caps.includes('turns.control') && questions?.requests.map(q => (
              <QuestionReply
                key={q.requestKey}
                request={q}
                session={target}
                platform={platform}
                t={t}
                busy={busy}
                work={work}
                read={read}
                live={() => alive.current}
              />
            ))}
            <ChatStatusTray
              t={t}
              platform={platform}
              documents={documents}
              book={book}
              runtimeTargets={runtimeTargets}
              pendingTargetInfo={pendingTargetInfo}
              running={!!run}
              busy={busy}
              restoredDraft={restoredDraft}
              canRestoreStashedDraft={recall.canRestoreStashedDraft}
              editDraftConflict={editAsDraft.pendingConflict}
              canUndoEditDraft={editAsDraft.canUndo}
              omittedImageCount={editAsDraft.omittedImageCount}
              hasMemoryFiles={hasFiles}
              receiptTurnState={receiptTurnState}
              work={work}
              read={read}
              live={() => alive.current}
              onResetPendingSelection={targetState.resetPendingSelection}
              onDraftSync={setDraft}
              onRestoreStashedDraft={() => {
                recall.restoreStashedDraft()
                focusComposer()
              }}
              onResolveEditDraftConflict={editAsDraft.resolveConflict}
              onUndoEditDraft={editAsDraft.undoLastEdit}
              onDismissOmittedImageNotice={editAsDraft.dismissOmittedImageNotice}
              onReleasedFileReceipt={() => {
                fileReceiptReconciliation.clearSnapshot()
                if (matchedFileBatch?.id) fileHandoffCallbacks?.onReleaseFileHandoff(target, matchedFileBatch.id)
                if (!composerFiles.files.length && (draft.text.trim() || draft.note.trim())) setReselectNotice(true)
              }}
              onError={showError}
              onContinuedSession={onContinuedSession}
            />
            <ComposerFileTray
              t={t}
              files={composerFiles.files}
              sendEvaluation={run ? composerFiles.steerEvaluation : composerFiles.sendEvaluation}
              rejections={composerFiles.rejections}
              disabledPasteNames={composerFiles.disabledPasteNames}
              pasteRejectionBlocked={composerFiles.pasteRejectionBlocked}
              reselectNotice={reselectNotice && !book.data.receipt}
              busy={busy}
              onRemoveFile={id =>
                fileHandoffStore.removeStagedFileWithHandoff(
                  target,
                  id,
                  composerFiles.removeFile,
                  fileHandoffCallbacks,
                )}
              onDismissNotices={composerFiles.dismissNotices}
              onDismissReselectNotice={() => setReselectNotice(false)}
            />
            <div className='cx-composer-stack'>
              <div className='cx-composer-box' onPaste={composerFiles.handlePaste}>
                <ComposerAnnotationsBar
                  t={t}
                  annotations={messageAnnotations.annotations}
                  pendingTarget={messageAnnotations.pendingTarget}
                  composerOpen={messageAnnotations.popoverOpen}
                  openAddSeq={messageAnnotations.openAddSeq}
                  disabled={busy}
                  onOpenChange={messageAnnotations.setPopoverOpen}
                  onClearPendingTarget={() => messageAnnotations.setPendingTarget(undefined)}
                  onAddAnnotation={(comment, nextTarget) => messageAnnotations.addAnnotation(comment, nextTarget)}
                  onUpdateAnnotation={messageAnnotations.updateAnnotation}
                  onDeleteAnnotation={messageAnnotations.deleteAnnotation}
                  onFocusComposer={focusComposer}
                />
                <input
                  ref={composerFiles.inputRef}
                  type='file'
                  multiple
                  accept={composerFiles.capability.acceptAttr}
                  className='cx-visually-hidden'
                  tabIndex={-1}
                  aria-hidden='true'
                  onChange={composerFiles.handleFileInputChange}
                />
                {hasHostPopover()
                  ? (
                    <ComposerMarkdownEditor
                      ref={editorRef}
                      embedded
                      className='cx-composer-editor'
                      aria-label={t('message')}
                      placeholder={t('message.placeholder')}
                      disabled={busy}
                      maxLength={24000}
                      value={draft.text}
                      onValueChange={text => edit({ ...draft, text })}
                      onKeyDown={e => {
                        if (
                          recall.handleRecallKeyDown(e, () => editorRef.current?.getSelection() ?? { start: 0, end: 0 })
                        ) return
                        triggerSubmitShortcut(e, caps.includes('turns.submit') && !submitDisabled, () => {
                          void send(run ? 'queue' : 'send')
                        })
                      }}
                    />
                  )
                  : (
                    <textarea
                      ref={textareaRef}
                      className='cx-composer-textarea'
                      aria-label={t('message')}
                      placeholder={t('message.placeholder')}
                      disabled={busy}
                      value={draft.text}
                      maxLength={24000}
                      onChange={e => edit({ ...draft, text: e.currentTarget.value })}
                      onKeyDown={e => {
                        if (recall.handleRecallKeyDown(e)) return
                        triggerSubmitShortcut(e, caps.includes('turns.submit') && !submitDisabled, () => {
                          void send(run ? 'queue' : 'send')
                        })
                      }}
                    />
                  )}
                {showNote && (
                  <ChatComposerNotePanel
                    t={t}
                    draft={draft}
                    busy={busy}
                    noteRef={noteRef}
                    onEditDraft={edit}
                    onCloseNote={() => setNoteOpen(false)}
                    onShortcutKeyDown={e =>
                      triggerSubmitShortcut(e, caps.includes('turns.submit') && !submitDisabled, () => {
                        void send(run ? 'queue' : 'send')
                      })}
                  />
                )}
                <ChatToolbar
                  t={t}
                  models={models}
                  runtimeTargets={runtimeTargets}
                  providerIcons={providerIcons}
                  chat={chat}
                  book={book}
                  selection={activeSelection}
                  appliedEffort={targetState.effectiveAppliedEffort}
                  targetEfforts={targetState.targetEfforts}
                  fastMode={readNativeFastMode(chat)}
                  fastOpStatus={chat && fastOp?.targetKey === `${key(chat.ref)}:${chat.model.modelId}`
                    ? fastOp.status
                    : undefined}
                  onToggleFastMode={nextFast =>
                    runToggleChatFastMode({
                      chat,
                      nextFast,
                      platform,
                      t,
                      read,
                      work,
                      isAlive: () => alive.current,
                      setFastOp,
                      showError,
                    })}
                  onSelectionChange={targetState.handleSelectionChange}
                  canControl={caps.includes('tasks.control')}
                  running={!!run}
                  busy={busy}
                  showNote={messageAnnotations.popoverOpen || messageAnnotations.annotations.length > 0 || showNote}
                  onToggleNote={() => {
                    messageAnnotations.openAddGeneral()
                  }}
                  canRecallPrevious={recall.canRecallPrevious}
                  onRecallPrevious={() => {
                    editAsDraft.clearPendingConflict()
                    recall.recallPrevious()
                    focusComposer()
                  }}
                  canAttachFiles={composerFiles.capability.canSelectText && !book.data.receipt}
                  attachHint={attachHint}
                  attachDisabledReason={composerFiles.capability.canSelectText && book.data.receipt
                    ? t('outstanding')
                    : t(attachUnavailableNoteKey(composerFiles.capability.unavailableReason))}
                  onAttachFiles={composerFiles.openFilePicker}
                  work={work}
                  read={read}
                >
                  {run && caps.includes('turns.control') && (
                    <ChatComposerRunActions
                      t={t}
                      busy={busy}
                      canSteer={canSteer}
                      steerDisabled={busy || !!book.data.creationUnverified || !hasOutgoingContent
                        || !chat || chat.state !== 'active'
                        || !activeSelection?.modelId
                        || steerFilesBlocked
                        || !!book.data.receipt || !!continuation || !!book.data.modelChange}
                      onSteer={() => void send('steer', run.id)}
                      onStop={() =>
                        runInterruptChatTurn({
                          runId: run.id,
                          target,
                          platform,
                          read,
                          work,
                          isAlive: () => alive.current,
                        })}
                    />
                  )}
                  <ChatPermissionControl
                    t={t}
                    chat={chat}
                    busy={busy}
                    policyRecovery={policyRecovery}
                    onPolicyUpdated={() => void read().catch(() => undefined)}
                  />
                  {caps.includes('turns.submit') && (
                    <Button
                      variant='primary'
                      presentation='icon'
                      className='cx-composer-send'
                      disabled={submitDisabled}
                      aria-label={sendLabel}
                      title={`${sendLabel} (${t('shortcut.submit')})`}
                      onClick={() => void send(run ? 'queue' : 'send')}
                    >
                      <SendArrow />
                    </Button>
                  )}
                </ChatToolbar>
              </div>
              <ChatComposerSubcard
                t={t}
                chat={chat}
                runtimeTargets={runtimeTargets}
                selection={activeSelection}
                busy={busy}
                buildTargetSelection={(nextModel, preserveCurrent) =>
                  buildChatTargetSelection({
                    nextModel,
                    preserveCurrent,
                    chat,
                    selection: activeSelection,
                    appliedEffort: targetState.effectiveAppliedEffort,
                    targetEfforts: targetState.targetEfforts,
                    canControl: caps.includes('tasks.control'),
                  })}
                onSelectionChange={next => targetState.handleSelectionChange(next)}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
