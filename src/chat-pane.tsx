import { type Copy, diagnostic } from './locales.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'cordisx/react'
import {
  buildChatExportMeta,
  ChatComposerNotePanel,
  ChatComposerPrimaryAction,
  computeChatComposerGuards,
  createChatMessageActionHandlers,
  createChatTurnControlCallbacks,
  type FastOpState,
  findSelectedTargetModel,
  triggerSubmitShortcut,
  useTransientFeedback,
} from './chat-composer-controls.js'
import type { ChatPaneProps } from './chat-pane-types.js'
import { SessionActions } from './session-actions.js'
import { QuestionReply } from './question-reply.js'
import { questionCatalog } from './questions.js'
import { buildChatTargetSelection, ChatToolbar } from './chat-toolbar.js'
import { ChatComposerDock, ChatComposerSubcard, ChatPermissionControl } from './composer-subcard.js'
import { ComposerTopStatusBar } from './composer-top-status-bar.js'
import { ComposerUiReviewBar } from './composer-ui-review-bar.js'
import { attachUnavailableNoteKey, ComposerFileTray } from './composer-file-tray.js'
import { ChatHeader } from './chat-header.js'
import { historyNoticesSignature, useChatHistoryNotices } from './chat-history-error.js'
import { ChatStatusTray } from './chat-status-tray.js'
import { pushToast } from './toast-notifications.js'
import { useExecutionPolicyRecovery } from './use-execution-policy-recovery.js'
import { readNativeFastMode } from './reasoning-effort.js'
import { streamScrollSignature, useLiveSessionTurnWithStream } from './live-session-stream.js'
import { useChatExternalComposerBridges } from './use-chat-review-bridge.js'
import { useChatHistory, useChatPaneMount } from './use-chat-history.js'
import { ChatStage } from './chat-stage.js'
import { buildDelegatedSessionLookup } from './delegated-session-target.js'
import { resolveContinuationService } from './continuation.js'
import { ComposerAnnotationsBar } from './message-action-bar.js'
import { extractUserMessageHistory, type MessageCommentTarget } from './message-interactions.js'
import { MessageMultiSelectBar } from './message-multiselect-bar.js'
import { ChatComposerQuoteSurface, useInlineQuotePreview } from './composer-quote-chips.js'
import {
  buildNewChatQuotesFromSelected,
  composeOutgoingDraftForSend,
  useComposerQuotes,
} from './use-composer-quotes.js'
import { ComposerSkillMenu, useSessionComposerSkills } from './composer-skill-menu.js'
import { useSessionWorkspaceMentions, WorkspaceMentionOverlay } from './workspace-mention-picker.js'
import { createQueuedSendPreparer } from './chat-send.js'
import { dispatchComposedChatSend } from './use-chat-send.js'
import { ComposerStagedAttachments } from './staged-attachment-chips.js'
import { useComposerFiles } from './use-composer-files.js'
import { sessionDraftFileScope } from './draft-files-client.js'
import { useComposerRecall } from './use-composer-recall.js'
import { useContinuationAncestors } from './use-continuation-ancestors.js'
import { useEditAsDraft } from './use-edit-as-draft.js'
import { useFileReceiptReconciliation } from './use-file-receipt-reconciliation.js'
import * as fileHandoffStore from './file-handoff-store.js'
import { useMessageAnnotations } from './use-message-annotations.js'
import { useMessageMultiSelect } from './use-message-multiselect.js'
import { useTracePanel } from './use-trace-panel.js'
import { resolveChatSessionMeshPeer } from './mesh-peer-meta.js'
import { resolveSessionRuntime } from './runtime-targets.js'
import { resolvePendingTargetInfo, useChatTargetState } from './pending-target-bar.js'
import type { MarkdownEditorHandle } from 'cordisx/ui'
import { ComposerMarkdownEditor } from './composer-markdown-editor.js'
import { hasHostPopover } from './host-popover.js'
import { writeTextToClipboard } from './session-menu-actions.js'
import { useLiveProjectionStatusSync } from './session-status-icon.js'
import { hasPendingUiReviewScreenshots } from './ui-review-comments.js'
import type { CordisXSessionProjection } from 'cordisx/contracts'
import { active, type Draft, key, type Notebook, sameDraft } from './session.js'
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
    runtimeDefaultPolicies,
    providerIcons,
    initialDraft,
    initialNotice,
    initialLiveTurn,
    initialMemoryFiles,
    pendingFileBatches,
    fileHandoffCallbacks,
    externalSyncSeq = 0,
    updateSummary,
    onLiveProjectionChange,
    archiveGuard,
    onBack,
    onExpandList,
    listOpen = false,
    resolveSessionLink,
    org,
    onContinuedSession,
    onOpenLinkedSession,
    onObserveContinuationLinks,
    onStartNewChatWithQuotes,
    knownContinuationLinks,
    rightDock,
    uiReviewComments,
    embeddedInRightDock = false,
    ...headerSessionHandlers
  }: ChatPaneProps,
) {
  const [book, setBook] = useState<Notebook>(), [noteOpen, setNoteOpen] = useState(false)
  const [reselectNotice, setReselectNotice] = useState(false), [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<Draft>({ text: '', note: '' }), [error, showError] = useState(initialNotice ?? '')
  const [fastOp, setFastOp] = useState<FastOpState | undefined>(undefined)
  const [, render] = useState(0), actions = useRef(new SessionActions()), alive = useRef(false)
  const [feedback, setTransientFeedback] = useTransientFeedback(() => alive.current)
  const logRef = useRef<HTMLDivElement>(null), stickBottom = useRef(true)
  const composerBoxRef = useRef<HTMLDivElement>(null), draftRef = useRef(draft)
  draftRef.current = draft
  const editorRef = useRef<MarkdownEditorHandle>(null), textareaRef = useRef<HTMLTextAreaElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const status = platform.status(), caps = status.supportedCapabilities
  const observeAcceptedRef = useRef<(accepted: CordisXSessionProjection) => void>(undefined)
  const history = useChatHistory({
    t,
    platform,
    hostId: status.hostId,
    target,
    archiveGuard,
    logRef,
    stickBottomRef: stickBottom,
    aliveRef: alive,
    onObserveAccepted: accepted => observeAcceptedRef.current?.(accepted),
    updateSummary,
    showError,
  })
  const { chat, read } = history
  const targetState = useChatTargetState({
    book,
    chat,
    models,
    runtimeTargets,
    canControl: caps.includes('tasks.control'),
  })
  observeAcceptedRef.current = targetState.observeRead
  const messageAnnotations = useMessageAnnotations({
    t,
    book,
    draftNote: draft.note,
    live: () => alive.current,
    onError: showError,
  })
  const focusComposer = () => {
    requestAnimationFrame(() => {
      if (hasHostPopover()) editorRef.current?.focus()
      else textareaRef.current?.focus()
    })
  }
  const saveDraftState = (d: Draft) => {
    draftRef.current = d
    setDraft(d)
    if (book) {
      void book.saveDraft(d).catch(e => {
        if (alive.current) showError(diagnostic(e, t))
      })
    }
  }
  const composerQuotes = useComposerQuotes({
    t,
    book,
    draftText: draft.text,
    disabled: busy,
    live: () => alive.current,
    onError: showError,
    onEditDraftText: nextText => saveDraftState({ ...draftRef.current, text: nextText }),
    editorRef,
    textareaRef,
    onFocusComposer: focusComposer,
  })
  const quotePreview = useInlineQuotePreview({ quotes: composerQuotes.quotes })
  const sync = () => {
    if (alive.current) render(n => n + 1)
  }
  useChatPaneMount({
    t,
    platform,
    documents,
    target,
    initialDraft,
    runtimeTargets,
    aliveRef: alive,
    setBook,
    setDraft,
    loadAnnotationsFromBook: messageAnnotations.loadFromBook,
    loadQuotesFromBook: composerQuotes.loadFromBook,
    loadTargetStateFromBook: targetState.loadFromBook,
    read,
    markInitialReadOk: () => liveTurn.markInitialReadOk(),
    showError,
    sync,
  })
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
  const prepareQueuedSend = createQueuedSendPreparer({
    platform,
    book,
    target,
    models,
    targetState,
    read,
    live: () => alive.current,
  })
  const liveTurn = useLiveSessionTurnWithStream({
    t,
    platform,
    target,
    book,
    chat,
    initialLiveTurn,
    actionsRef: actions,
    aliveRef: alive,
    beginReadTicket: history.beginReadTicket,
    acceptRead: history.acceptRead,
    prepareQueuedSend,
    showError,
    sync,
  })
  const displayedChat = liveTurn.displayedChat
  useLiveProjectionStatusSync(target, displayedChat, onLiveProjectionChange)
  const continuationChain = useContinuationAncestors({
    t,
    platform,
    documents,
    hostId: status.hostId,
    chat,
    displayedChat,
    headTimelineIndex: history.timelineIndex,
    book,
    catalogSessions,
    runtimeTargets,
    knownLinks: knownContinuationLinks,
    logRef,
    stickBottom,
    onNavigateRef: onOpenLinkedSession,
    onObserveContinuationLinks,
  })
  const timelineEntries = continuationChain.timelineEntries, targetSessionKey = key(target)
  const jumpToEntryRef = useRef<((entryId: string) => void) | undefined>(undefined)
  const pushUtilityError = (message: string) => void pushToast({ tone: 'error', message })
  const tracePanel = useTracePanel({
    t,
    sessionKey: targetSessionKey,
    chat: displayedChat,
    customTitle: org?.sessions[targetSessionKey]?.customTitle,
    timelineIndex: history.timelineIndex,
    hasOlderTurns: history.hasOlderTurns,
    loadingOlderTurns: history.loadingOlder,
    onLoadOlderTurns: history.loadOlderTurns,
    onFetchContextTurn: history.fetchContextTurn,
    logRef,
    stickBottom,
    jumpToTurn: entryId => jumpToEntryRef.current?.(entryId),
    live: () => alive.current,
    onFeedback: setTransientFeedback,
    onError: pushUtilityError,
  })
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
  const edit = (d: Draft) => {
    recall.resetRecall()
    composerQuotes.syncWithDraftText(d.text)
    saveDraftState(d)
  }
  const activeSelection = targetState.activeSelection
  const mentionCtx = { t, platform, chat, catalogSessions, target, runtimeTargets, selection: activeSelection }
  const mentionComposer = { draft, edit, busy, focusComposer, editorRef, textareaRef }
  const workspaceMentions = useSessionWorkspaceMentions(mentionCtx, mentionComposer)
  const composerSkills = useSessionComposerSkills(workspaceMentions, mentionComposer, mentionCtx)
  const handleCommentMessage = (nextTarget: MessageCommentTarget) => messageAnnotations.openForTarget(nextTarget)
  const questions = chat ? questionCatalog(chat) : undefined
  const resumeNeeded = !!(chat && 'connectionState' in chat && chat.connectionState === 'resume-required')
  const run = liveTurn.liveChat && active(liveTurn.liveChat)
  const latestSelectionRef = useRef(activeSelection)
  latestSelectionRef.current = activeSelection
  const selectedTargetModel = findSelectedTargetModel(models, activeSelection)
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
    targetChangePending:
      (pendingTargetInfo?.kind === 'configure' && selectedTargetModel?.ref.modelId !== chat?.model.modelId)
      || !!book?.data.modelChange,
    disabled: busy || !!book?.data.receipt,
    initialFiles: initialMemoryFiles,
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
    live: () => alive.current,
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
    clearSentQuotes: composerQuotes.clearSentQuotes,
    clearSentReviewComments: uiReviewComments?.clearSent,
    resolveCompletedFileDigests: fileHandoffCallbacks?.onResolveCompletedFileDigests,
    onReconcilePersistedDeletes: fileHandoffCallbacks?.onReconcilePersistedDeletes,
    onCompletedBatch: c => fileHandoffCallbacks?.onCompleteFileBatch(c.session, c.fileIds, c.handoffId),
    onSyncDraft: (snap, persisted, expectedVersion) =>
      setDraft(cur => book?.currentDraftEditVersion() === expectedVersion && sameDraft(cur, snap) ? persisted : cur),
    onSynced: sync,
  })
  const send = (mode: 'send' | 'steer' | 'queue', expectedTurnId?: string, overrideText?: string) =>
    work(async () => {
      if (!book) return
      if (book.data.creationUnverified) throw Error('unverified.session')
      if (book.data.receipt) throw Error('outstanding')
      if (
        overrideText === undefined
        && (composerFiles.reading || composerFiles.stagedUploading || composerFiles.pasteRejectionBlocked)
      ) return
      if (history.hasNewerTurns) history.returnToLatestWindow()
      setReselectNotice(false)
      recall.resetRecall()
      editAsDraft.clearAll()
      const hasFiles = overrideText === undefined && composerFiles.files.length > 0
      const hasStaged = overrideText === undefined && composerFiles.readyStagedAttachments.length > 0
      const quotesSnapshot = overrideText === undefined ? [...composerQuotes.quotes] : []
      const annotationsSnapshot = overrideText === undefined ? [...messageAnnotations.annotations] : []
      const reviewSnapshot = overrideText === undefined ? [...(uiReviewComments?.getItems() ?? [])] : []
      const fileRefsSnapshot = overrideText === undefined ? [...workspaceMentions.references] : []
      const composed = composeOutgoingDraftForSend({
        draft: overrideText !== undefined ? { text: overrideText, note: '' } : draft,
        quotes: quotesSnapshot,
        annotations: annotationsSnapshot,
        hasFiles: hasFiles || hasStaged,
        hasLegacyFiles: hasFiles,
        annotationLabels: messageAnnotations.labels,
        fileReferences: fileRefsSnapshot,
        platform,
        t,
      })
      if (!composed.ok) return showError(composed.error)
      const clearSentRefs = () => void (fileRefsSnapshot.length && workspaceMentions.clearReferences())
      await dispatchComposedChatSend({
        t,
        platform,
        documents,
        book,
        target,
        chat,
        draft,
        source: composed.source,
        mode,
        expectedTurnId,
        overrideText,
        hasFiles,
        quotesSnapshot,
        annotationsSnapshot,
        reviewCommentsSnapshot: reviewSnapshot,
        fileReferences: composed.fileReferences,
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
        live: () => alive.current,
        setDraft,
        showError,
        onClearSentMeta: () => {
          messageAnnotations.clearSentAnnotations(annotationsSnapshot)
          composerQuotes.clearSentQuotes(quotesSnapshot)
          clearSentRefs()
        },
        onClearSentFileReferences: clearSentRefs,
        onClearSentReviewComments: uiReviewComments?.clearSent,
        onReviewImageWarning: () => void pushToast({ tone: 'info', message: t('right.dock.review.image.failed') }),
        onContinuedSession,
      })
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
  const { peer: sessionMeshPeer, offline: isMeshPeerOffline } = resolveChatSessionMeshPeer({
    target,
    chat: displayedChat,
    targets: runtimeTargets,
    models,
    sessions: catalogSessions,
  })
  const composerDisabled = busy || isMeshPeerOffline
  const composerPlaceholder = isMeshPeerOffline ? t('mesh.peer.offline.placeholder') : t('message.placeholder')
  const guards = computeChatComposerGuards({
    draft,
    book,
    chat,
    hasSelectedModel: Boolean(activeSelection?.modelId),
    quoteCount: composerQuotes.quotes.length,
    annotationCount: messageAnnotations.annotations.length,
    fileRefCount: workspaceMentions.references.length,
    reviewCommentCount: uiReviewComments?.items.length ?? 0,
    hasReviewScreenshots: hasPendingUiReviewScreenshots(uiReviewComments?.items ?? []),
    files: composerFiles,
    busy,
    running: !!run,
    resumeNeeded,
    canControlTasks: caps.includes('tasks.control'),
    meshPeerOffline: isMeshPeerOffline,
    lastTurnState: displayedChat?.turns.at(-1)?.state,
  })
  const { hasFiles, hasOutgoingContent, hasOutstanding, submitDisabled, steerDisabled, canSendMcpDirect } = guards
  const canContinueInterrupted = guards.canContinueInterrupted
  const attachHint = composerFiles.stagingMode === 'path-based' ? t('attach.hint.path.files') : undefined
  const unsupportedQuestion = !!(
    questions?.unsupported || (!!questions?.requests.length && !caps.includes('turns.control'))
  )
  const isLive = () => alive.current
  const historyNotices = useChatHistoryNotices({
    t,
    book,
    chat,
    displayedChat,
    streamActive: liveTurn.streamActive,
    error,
    unsupportedQuestion,
    meshPeerOffline: isMeshPeerOffline,
    meshPeerName: sessionMeshPeer?.displayName,
    omittedImageCount: editAsDraft.omittedImageCount,
    hasMemoryFiles: hasFiles,
    busy,
    work,
    read,
    live: isLive,
    onDismissError: () => showError(''),
    onDismissOmittedImageNotice: editAsDraft.dismissOmittedImageNotice,
    onReleasedFileReceipt: () => {
      fileReceiptReconciliation.clearSnapshot()
      if (matchedFileBatch?.id) fileHandoffCallbacks?.onReleaseFileHandoff(target, matchedFileBatch.id)
      if (!composerFiles.files.length && (draft.text.trim() || draft.note.trim())) setReselectNotice(true)
    },
  })
  const showNote = noteOpen || !!draft.note
  const handleComposerKeyDown = (
    e: KeyboardEvent<HTMLTextAreaElement>,
    readSel?: () => { readonly start: number; readonly end: number },
  ) => {
    if (
      composerSkills.handleCombinedKeyDown(e, readSel) || composerQuotes.handleBackspaceKeyDown(e, readSel)
      || recall.handleRecallKeyDown(e, readSel)
    ) return
    const submitAction = () =>
      canContinueInterrupted
        ? void send('send', undefined, t('continue.interrupted.prompt'))
        : void send(run ? 'queue' : 'send')
    triggerSubmitShortcut(e, caps.includes('turns.submit') && (!submitDisabled || canContinueInterrupted), submitAction)
  }
  const scrollSig = streamScrollSignature(displayedChat), historyNoticesSig = historyNoticesSignature(historyNotices)
  useLayoutEffect(() => {
    if (stickBottom.current && !history.hasNewerTurns && logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [scrollSig, historyNoticesSig, continuationChain.ancestorSignature, history.hasNewerTurns])
  const showTraceStage = tracePanel.open && !!displayedChat, multiSelect = useMessageMultiSelect(targetSessionKey)
  const scrollSyncKey = `${scrollSig}|${historyNoticesSig}|${continuationChain.ancestorSignature}`
  const delegatedSessionLookup = useMemo(() => buildDelegatedSessionLookup(catalogSessions, org), [
    catalogSessions,
    org,
  ])
  const resolvedRuntime = displayedChat ? resolveSessionRuntime(runtimeTargets, displayedChat) : undefined
  const sessionDisplayTitle = org?.sessions[targetSessionKey]?.customTitle
    ?? (displayedChat ? resolveSessionDisplayTitle(displayedChat) : undefined)
    ?? target.remoteSessionId
  const { selectableMessages, orderedSelectableIds } = continuationChain
  const selectedMessages = useMemo(
    () => selectableMessages.filter(msg => multiSelect.selectedIds.has(msg.id)),
    [selectableMessages, multiSelect.selectedIds],
  )
  const exportMeta = useMemo(() =>
    buildChatExportMeta({
      sessionTitle: sessionDisplayTitle,
      runtimeLabel: resolvedRuntime?.runtimeLabel,
      modelLabel: displayedChat?.model.modelId,
    }), [sessionDisplayTitle, resolvedRuntime?.runtimeLabel, displayedChat?.model.modelId])
  const { handleCopyMessage, handleQuoteSelectedMessages, handleNewChatFromSelectedMessages } =
    createChatMessageActionHandlers({
      t,
      live: () => alive.current,
      writeClipboard: writeTextToClipboard,
      formatError: diagnostic,
      quoteSelectedMessages: composerQuotes.quoteSelectedMessages,
      buildNewChatQuotes: picked => buildNewChatQuotesFromSelected(picked, sessionDisplayTitle, t),
      exitMultiSelect: multiSelect.exit,
      onStartNewChatWithQuotes,
      onFeedback: setTransientFeedback,
      onError: pushUtilityError,
    })
  const mcpAppHandlers = useChatExternalComposerBridges({
    bridgeRef: embeddedInRightDock ? undefined : rightDock?.reviewCommentBridgeRef,
    t,
    draft,
    editDraft: edit,
    replaceAppContextChip: composerQuotes.replaceAppContextChip,
    canSubmitTurn: caps.includes('turns.submit'),
    canSendDirect: canSendMcpDirect,
    canSteer,
    canControlTurn: caps.includes('turns.control'),
    steerDisabled,
    isRunning: !!run,
    runningTurnId: run?.id,
    hasComposerFiles: hasFiles || composerFiles.readyStagedAttachments.length > 0,
    getPendingReviewComments: uiReviewComments?.getItems,
    send,
    focusComposer,
    onFeedback: setTransientFeedback,
  })
  const turnControls = createChatTurnControlCallbacks({
    chat,
    runId: run?.id,
    target,
    platform,
    t,
    read,
    work,
    isAlive: isLive,
    setFastOp,
    showError,
  })
  return (
    <section
      className='cx-chat-pane'
      data-embedded-right-dock={embeddedInRightDock ? 'true' : undefined}
    >
      {!embeddedInRightDock && (
        <ChatHeader
          t={t}
          platform={platform}
          target={target}
          chat={displayedChat}
          runtime={resolvedRuntime}
          meshPeer={sessionMeshPeer}
          run={run}
          supportedCapabilities={caps}
          creationUnverified={!!book?.data.creationUnverified}
          hasOutstanding={hasOutstanding}
          busy={busy}
          feedback={feedback}
          onExpandList={onExpandList}
          onBack={onBack}
          listOpen={listOpen}
          resolveSessionLink={resolveSessionLink}
          org={org}
          {...headerSessionHandlers}
          work={work}
          read={read}
          live={() => alive.current}
          onFeedback={setTransientFeedback}
          onError={pushUtilityError}
          traceOpen={showTraceStage}
          traceIssueCount={tracePanel.issueCount}
          onToggleTrace={tracePanel.toggleOpen}
          onCloseTrace={tracePanel.close}
          rightDock={rightDock}
          channelTasks={{ sessions: catalogSessions, runtimeTargets, onOpenInMain: onOpenLinkedSession }}
        />
      )}
      {showTraceStage
        ? (
          <div className='cx-trace-stage' data-trace-open='true'>
            {tracePanel.renderPanel(narrow)}
          </div>
        )
        : (
          <>
            <ChatStage
              t={t}
              platform={platform}
              chat={displayedChat}
              error={error}
              historyNotices={historyNotices}
              logRef={logRef}
              stickBottom={stickBottom}
              aliveRef={alive}
              busy={busy}
              narrow={narrow}
              scrollSyncKey={scrollSyncKey}
              isScrollRestoreActive={tracePanel.isScrollRestoreActive}
              timelineEntries={timelineEntries}
              hasFullTimelineIndex={history.hasFullTimelineIndex}
              hasOlderTurns={history.hasOlderTurns}
              loadingOlder={history.loadingOlder}
              hasNewerTurns={history.hasNewerTurns}
              loadingNewer={history.loadingNewer}
              jumpingEntryId={history.jumpingEntryId}
              continuationView={continuationChain.view}
              stitchedSegments={continuationChain.segments}
              providerIcons={providerIcons}
              highlightedStepId={tracePanel.highlightedStepId}
              jumpToEntryRef={jumpToEntryRef}
              onLoadEntry={history.jumpToTimelineEntry}
              onLoadOlderTurns={history.loadOlderTurns}
              onLoadNewerTurns={history.loadNewerTurns}
              onReturnToLatest={history.returnToLatestWindow}
              onClearOlderLoadFailure={history.clearFailedOlderCursor}
              onScrollStickChange={tracePanel.handleScrollStickChange}
              onCopyMessage={handleCopyMessage}
              onQuoteMessage={composerQuotes.handleQuoteMessage}
              onCommentMessage={handleCommentMessage}
              onAddAnnotation={(nextTarget, comment) => messageAnnotations.addAnnotation(comment, nextTarget)}
              onEditAsDraft={editAsDraft.requestEditAsDraft}
              onOpenContinuationPeer={continuationChain.openPeer}
              delegatedSessionLookup={delegatedSessionLookup}
              onOpenSession={onOpenLinkedSession}
              onInspectTurnInTrace={tracePanel.inspectTurnInTrace}
              onLocateStepInTrace={tracePanel.locateStepInTrace}
              onMcpAppMessage={mcpAppHandlers.onMcpAppMessage}
              onMcpAppModelContext={mcpAppHandlers.onMcpAppModelContext}
              multiSelect={multiSelect}
              orderedSelectableIds={orderedSelectableIds}
            />
            {book && (
              <div className='cx-composer-dock' data-multiselect-active={multiSelect.active ? 'true' : undefined}>
                <div className='cx-composer-inner'>
                  {multiSelect.active
                    ? (
                      <MessageMultiSelectBar
                        t={t}
                        selectedMessages={selectedMessages}
                        totalSelectableCount={selectableMessages.length}
                        exportMeta={exportMeta}
                        canStartNewChat={caps.includes('tasks.create')}
                        disabled={busy}
                        onSelectAll={() => multiSelect.selectAll(orderedSelectableIds)}
                        onClear={multiSelect.clear}
                        onExit={multiSelect.exit}
                        onQuoteFollowup={handleQuoteSelectedMessages}
                        onStartNewChat={handleNewChatFromSelectedMessages}
                        onFeedback={setTransientFeedback}
                        onError={pushUtilityError}
                      />
                    )
                    : (
                      <>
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
                          canRestoreStashedDraft={recall.canRestoreStashedDraft}
                          editDraftConflict={editAsDraft.pendingConflict}
                          canUndoEditDraft={editAsDraft.canUndo}
                          work={work}
                          read={read}
                          live={isLive}
                          onResetPendingSelection={targetState.resetPendingSelection}
                          onDraftSync={setDraft}
                          onRestoreStashedDraft={() => {
                            recall.restoreStashedDraft()
                            focusComposer()
                          }}
                          onResolveEditDraftConflict={editAsDraft.resolveConflict}
                          onUndoEditDraft={editAsDraft.undoLastEdit}
                          prepareQueuedSend={prepareQueuedSend}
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
                          onDismissReselectNotice={() =>
                            setReselectNotice(false)}
                        />
                        <ChatComposerDock
                          t={t}
                          chat={chat}
                          displayedChat={displayedChat}
                          catalogSessions={catalogSessions}
                          target={target}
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
                          onSelectionChange={next =>
                            targetState.handleSelectionChange(next)}
                        >
                          <div className='cx-composer-stack'>
                            <ComposerTopStatusBar t={t} session={target} chat={displayedChat} />
                            <div
                              ref={composerBoxRef}
                              className='cx-composer-box'
                              onPaste={composerFiles.handlePaste}
                              {...composerFiles.dropZoneProps}
                            >
                              <WorkspaceMentionOverlay t={t} controller={workspaceMentions} disabled={busy} />
                              <ComposerSkillMenu t={t} controller={composerSkills} />
                              <ComposerStagedAttachments t={t} controller={composerFiles} busy={busy} />
                              <ComposerUiReviewBar t={t} binding={uiReviewComments} disabled={busy} />
                              <ChatComposerQuoteSurface
                                t={t}
                                appContextChips={composerQuotes.appContextChips}
                                preview={quotePreview}
                                anchorContainerRef={composerBoxRef}
                                disabled={busy}
                                onRemove={composerQuotes.handleRemoveQuote}
                              />
                              <ComposerAnnotationsBar
                                t={t}
                                annotations={messageAnnotations.annotations}
                                pendingTarget={messageAnnotations.pendingTarget}
                                composerOpen={messageAnnotations.popoverOpen}
                                openAddSeq={messageAnnotations.openAddSeq}
                                disabled={busy}
                                onOpenChange={messageAnnotations.setPopoverOpen}
                                onClearPendingTarget={() => messageAnnotations.setPendingTarget(undefined)}
                                onAddAnnotation={messageAnnotations.addAnnotation}
                                onUpdateAnnotation={messageAnnotations.updateAnnotation}
                                onDeleteAnnotation={messageAnnotations.deleteAnnotation}
                                onFocusComposer={focusComposer}
                              />
                              <input
                                ref={composerFiles.inputRef}
                                type='file'
                                multiple
                                hidden
                                accept={composerFiles.capability.acceptAttr}
                                className='cx-composer-file-input'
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
                                    placeholder={composerPlaceholder}
                                    disabled={composerDisabled}
                                    maxLength={24000}
                                    value={draft.text}
                                    inlineReplacements={composerQuotes.inlineReplacements}
                                    onInlineReplacementHover={quotePreview.onInlineReplacementHover}
                                    onInlineReplacementClick={quotePreview.onInlineReplacementClick}
                                    onInlineReplacementRemove={composerQuotes.handleRemoveQuote}
                                    {...composerSkills.editorHandlers}
                                    onKeyDown={e =>
                                      handleComposerKeyDown(
                                        e,
                                        () => editorRef.current?.getSelection() ?? { start: 0, end: 0 },
                                      )}
                                  />
                                )
                                : (
                                  <textarea
                                    ref={textareaRef}
                                    className='cx-composer-textarea'
                                    aria-label={t('message')}
                                    placeholder={composerPlaceholder}
                                    disabled={composerDisabled}
                                    value={draft.text}
                                    maxLength={24000}
                                    {...composerSkills.textareaHandlers}
                                    onKeyDown={e => handleComposerKeyDown(e)}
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
                                onToggleFastMode={turnControls.onToggleFastMode}
                                onSelectionChange={targetState.handleSelectionChange}
                                canControl={caps.includes('tasks.control')}
                                running={!!run}
                                busy={busy}
                                showNote={messageAnnotations.popoverOpen || messageAnnotations.annotations.length > 0
                                  || showNote}
                                onToggleNote={() => messageAnnotations.openAddGeneral()}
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
                                {...workspaceMentions.toolbarProps}
                                work={work}
                                read={read}
                              >
                                <ChatPermissionControl
                                  t={t}
                                  chat={chat}
                                  runtimeTargets={runtimeTargets}
                                  runtimeDefaultPolicies={runtimeDefaultPolicies}
                                  busy={busy}
                                  policyRecovery={policyRecovery}
                                  onPolicyUpdated={() => void read().catch(() => undefined)}
                                />
                                <ChatComposerPrimaryAction
                                  t={t}
                                  running={!!run}
                                  hasDraftContent={hasOutgoingContent}
                                  canSteer={canSteer}
                                  canControlTurn={caps.includes('turns.control')}
                                  canSubmitTurn={caps.includes('turns.submit')}
                                  busy={busy}
                                  submitDisabled={submitDisabled}
                                  steerDisabled={steerDisabled}
                                  canContinue={canContinueInterrupted}
                                  onSend={() => void send('send')}
                                  onSteer={() => void send('steer', run?.id)}
                                  onQueue={() => void send('queue')}
                                  onStop={turnControls.onStop}
                                  onContinue={() => void send('send', undefined, t('continue.interrupted.prompt'))}
                                />
                              </ChatToolbar>
                            </div>
                            <ChatComposerSubcard t={t} />
                          </div>
                        </ChatComposerDock>
                      </>
                    )}
                </div>
              </div>
            )}
          </>
        )}
    </section>
  )
}
