import { type Copy, diagnostic } from './locales.js'
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'cordisx/react'
import {
  ChatComposerNotePanel,
  ChatComposerPrimaryAction,
  type FastOpState,
  reconcilePendingContinuationOnMount,
  runInterruptChatTurn,
  runToggleChatFastMode,
  triggerSubmitShortcut,
  useTransientFeedback,
} from './chat-composer-controls.js'
import type { ChatPaneProps } from './chat-pane-types.js'
import { SessionActions } from './session-actions.js'
import { QuestionReply } from './question-reply.js'
import { questionCatalog } from './questions.js'
import { buildChatTargetSelection, ChatToolbar } from './chat-toolbar.js'
import { ChatComposerSubcard, ChatPermissionControl } from './composer-subcard.js'
import { attachUnavailableNoteKey, ComposerFileTray } from './composer-file-tray.js'
import { ChatHeader } from './chat-header.js'
import { ChatStatusTray } from './chat-status-tray.js'
import { useExecutionPolicyRecovery } from './use-execution-policy-recovery.js'
import { readNativeFastMode } from './reasoning-effort.js'
import { streamScrollSignature, useLiveSessionTurnWithStream } from './live-session-stream.js'
import { useChatHistory } from './use-chat-history.js'
import { resolveContinuationService } from './continuation.js'
import { buildUnifiedSessionTimeline } from './continuation-history.js'
import { ChatTurnList } from './chat-turn-list.js'
import { createMcpAppChatHandlers } from './mcp-app-composer.js'
import { ComposerAnnotationsBar } from './message-action-bar.js'
import { extractUserMessageHistory, type MessageCommentTarget } from './message-interactions.js'
import { MessageMultiSelectBar } from './message-multiselect-bar.js'
import type { SelectableChatMessage } from './message-batch-export.js'
import { ChatComposerQuoteSurface, useInlineQuotePreview } from './composer-quote-chips.js'
import {
  buildNewChatQuotesFromSelected,
  composeOutgoingDraftForSend,
  useComposerQuotes,
} from './use-composer-quotes.js'
import { useSessionWorkspaceMentions, WorkspaceMentionOverlay } from './workspace-mention-picker.js'
import { dispatchComposedChatSend } from './use-chat-send.js'
import { SessionTimeline } from './session-timeline.js'
import { ComposerStagedAttachments } from './staged-attachment-chips.js'
import { useComposerFiles } from './use-composer-files.js'
import { sessionDraftFileScope } from './draft-files-client.js'
import { useComposerRecall } from './use-composer-recall.js'
import { useContinuationLinks, useSessionTimelineNav } from './use-continuation-links.js'
import { useEditAsDraft } from './use-edit-as-draft.js'
import { useFileReceiptReconciliation } from './use-file-receipt-reconciliation.js'
import * as fileHandoffStore from './file-handoff-store.js'
import { useMessageAnnotations } from './use-message-annotations.js'
import { collectSelectableChatMessages, useMessageMultiSelect } from './use-message-multiselect.js'
import { useTracePanel } from './use-trace-panel.js'
import { resolveSessionRuntime } from './runtime-targets.js'
import { resolvePendingTargetInfo, useChatTargetState } from './pending-target-bar.js'
import type { MarkdownEditorHandle } from 'cordisx/ui'
import { ComposerMarkdownEditor } from './composer-markdown-editor.js'
import { hasHostPopover } from './host-popover.js'
import { writeTextToClipboard } from './session-menu-actions.js'
import type { CordisXSessionProjection } from 'cordisx/contracts'
import { active, type Draft, key, Notebook, observe, sameDraft } from './session.js'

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
    onStartNewChatWithQuotes,
  }: ChatPaneProps,
) {
  const [book, setBook] = useState<Notebook>()
  const [noteOpen, setNoteOpen] = useState(false),
    [reselectNotice, setReselectNotice] = useState(false)
  const [draft, setDraft] = useState<Draft>({ text: '', note: '' }),
    [error, showError] = useState(initialNotice ?? ''),
    [busy, setBusy] = useState(false),
    [fastOp, setFastOp] = useState<FastOpState | undefined>(undefined)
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
      const { hydratedDraftText } = composerQuotes.loadFromBook(b)
      if (hydratedDraftText !== undefined) setDraft({ ...b.data.draft, text: hydratedDraftText })
      targetState.loadFromBook(b)
      const c = await read()
      if (current) {
        liveTurn.markInitialReadOk()
        await observe(b, c)
      }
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
  const continuationLinks = useContinuationLinks({
    t,
    platform,
    chat,
    book,
    catalogSessions,
    runtimeTargets,
    onNavigateRef: onOpenLinkedSession,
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
    showError,
    sync,
  })
  const displayedChat = liveTurn.displayedChat
  const timelineEntries = useMemo(
    () => buildUnifiedSessionTimeline(displayedChat, continuationLinks.view),
    [displayedChat, continuationLinks.view],
  )
  const timelineNav = useSessionTimelineNav({
    entries: timelineEntries,
    logRef,
    stickBottom,
    live: () => alive.current,
  })
  const tracePanel = useTracePanel({
    t,
    chat: displayedChat,
    customTitle: org?.sessions[key(target)]?.customTitle,
    logRef,
    jumpToTurn: timelineNav.jumpToEntry,
    live: () => alive.current,
    onFeedback: setTransientFeedback,
    onError: showError,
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
  const workspaceMentions = useSessionWorkspaceMentions(
    { t, platform, chat, catalogSessions, target, runtimeTargets },
    { draft, edit, busy, focusComposer, editorRef, textareaRef },
  )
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
  const handleCommentMessage = (nextTarget: MessageCommentTarget) => messageAnnotations.openForTarget(nextTarget)
  const questions = chat ? questionCatalog(chat) : undefined
  const resumeNeeded = !!(chat && 'connectionState' in chat && chat.connectionState === 'resume-required')
  const run = liveTurn.liveChat && active(liveTurn.liveChat)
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
      setReselectNotice(false)
      recall.resetRecall()
      editAsDraft.clearAll()
      const hasFiles = overrideText === undefined && composerFiles.files.length > 0
      const hasStaged = overrideText === undefined && composerFiles.readyStagedAttachments.length > 0
      const quotesSnapshot = overrideText === undefined ? [...composerQuotes.quotes] : []
      const annotationsSnapshot = overrideText === undefined ? [...messageAnnotations.annotations] : []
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
  const hasFiles = composerFiles.files.length > 0
  const hasPathAttachments = composerFiles.readyStagedAttachments.length > 0
  const filesBlocked = composerFiles.reading || composerFiles.stagedUploading || composerFiles.pasteRejectionBlocked
    || (hasFiles && !composerFiles.sendEvaluation.allowed)
  const steerFilesBlocked = composerFiles.reading || composerFiles.stagedUploading
    || composerFiles.pasteRejectionBlocked
    || (hasFiles && !composerFiles.steerEvaluation.allowed)
  const hasOutgoingContent = Boolean(
    draft.text.trim() || composerQuotes.quotes.length > 0 || messageAnnotations.annotations.length > 0 || hasFiles
      || hasPathAttachments || workspaceMentions.references.length > 0,
  )
  const submitDisabled = busy || !!book?.data.creationUnverified || !hasOutgoingContent || !!book?.data.modelChange
    || !!continuation
    || !chat || chat.state !== 'active'
    || !activeSelection?.modelId
    || !!book?.data.receipt
    || filesBlocked
    || ((hasFiles || hasPathAttachments) && !!run)
    || (resumeNeeded && !caps.includes('tasks.control')) || (!run && !!book?.data.queue.length)
  const hasOutstanding = !!(book?.data.receipt || book?.data.modelChange || continuation || book?.data.queue.length)
  const attachHint = composerFiles.stagingMode === 'path-based'
    ? t('attach.hint.path.files')
    : undefined
  const unsupportedQuestion = !!(
    questions?.unsupported || (!!questions?.requests.length && !caps.includes('turns.control'))
  )
  const receiptTurnState = book?.data.receipt?.turn
    ? chat?.turns.find(item => item.id === book.data.receipt?.turn)?.state
    : undefined
  const showNote = noteOpen || !!draft.note
  const handleComposerKeyDown = (
    e: KeyboardEvent<HTMLTextAreaElement>,
    readSel?: () => { readonly start: number; readonly end: number },
  ) => {
    if (workspaceMentions.handleComposerKeyDown(e, readSel)) return
    if (composerQuotes.handleBackspaceKeyDown(e, readSel)) return
    if (recall.handleRecallKeyDown(e, readSel)) return
    triggerSubmitShortcut(e, caps.includes('turns.submit') && !submitDisabled, () => void send(run ? 'queue' : 'send'))
  }
  const scrollSig = streamScrollSignature(displayedChat)
  useLayoutEffect(() => {
    if (stickBottom.current && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [scrollSig])
  const showTraceStage = tracePanel.open && !!displayedChat
  const targetSessionKey = key(target)
  const multiSelect = useMessageMultiSelect(targetSessionKey)
  const resolvedRuntime = displayedChat ? resolveSessionRuntime(runtimeTargets, displayedChat) : undefined
  const sessionDisplayTitle = org?.sessions[targetSessionKey]?.customTitle
    ?? displayedChat?.title
    ?? target.remoteSessionId
  const selectableMessages = useMemo(
    () => collectSelectableChatMessages(displayedChat, { modelLabel: displayedChat?.model.modelId }),
    [displayedChat],
  )
  const orderedSelectableIds = useMemo(
    () => selectableMessages.map(msg => msg.id),
    [selectableMessages],
  )
  const selectedMessages = useMemo(
    () => selectableMessages.filter(msg => multiSelect.selectedIds.has(msg.id)),
    [selectableMessages, multiSelect.selectedIds],
  )
  const exportMeta = useMemo(
    () => ({
      sessionTitle: sessionDisplayTitle,
      ...(resolvedRuntime?.runtimeLabel ? { runtimeLabel: resolvedRuntime.runtimeLabel } : {}),
      ...(displayedChat?.model.modelId ? { modelLabel: displayedChat.model.modelId } : {}),
    }),
    [sessionDisplayTitle, resolvedRuntime?.runtimeLabel, displayedChat?.model.modelId],
  )
  const handleQuoteSelectedMessages = (picked: readonly SelectableChatMessage[]) => {
    const outcome = composerQuotes.quoteSelectedMessages(picked)
    multiSelect.exit()
    if (outcome === 'capped') setTransientFeedback(t('multiselect.quote.capped'))
    else if (outcome === 'added') setTransientFeedback(t('multiselect.quote.added'))
  }
  const handleNewChatFromSelectedMessages = onStartNewChatWithQuotes
    ? (picked: readonly SelectableChatMessage[]) => {
      const chips = buildNewChatQuotesFromSelected(picked, sessionDisplayTitle, t)
      multiSelect.exit()
      if (chips.length > 0) onStartNewChatWithQuotes(chips)
    }
    : undefined
  const mcpAppHandlers = createMcpAppChatHandlers({
    t,
    draft,
    canSendDirect: caps.includes('turns.submit') && !busy && !run && !hasOutstanding
      && !!chat && chat.state === 'active' && !!activeSelection?.modelId && !book?.data.creationUnverified
      && !hasFiles && !hasPathAttachments && composerQuotes.quotes.length === 0
      && messageAnnotations.annotations.length === 0,
    sendDirect: text => send('send', undefined, text),
    editDraft: edit,
    focusComposer,
    replaceAppContextChip: composerQuotes.replaceAppContextChip,
    onFeedback: setTransientFeedback,
  })
  return (
    <section className='cx-chat-pane'>
      <ChatHeader
        t={t}
        platform={platform}
        target={target}
        chat={displayedChat}
        runtime={displayedChat ? resolveSessionRuntime(runtimeTargets, displayedChat) : undefined}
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
        traceOpen={showTraceStage}
        traceIssueCount={tracePanel.issueCount}
        onToggleTrace={tracePanel.toggleOpen}
        onCloseTrace={tracePanel.close}
      />
      {showTraceStage
        ? (
          <div className='cx-trace-stage' data-trace-open='true'>
            {tracePanel.renderPanel(narrow)}
          </div>
        )
        : (
          <>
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
                platform={platform}
                chat={displayedChat}
                error={error}
                logRef={logRef}
                busy={busy}
                hasOlderTurns={history.hasOlderTurns}
                loadingOlder={history.loadingOlder}
                continuationView={continuationLinks.view}
                highlightedEntryId={timelineNav.highlightedEntryId}
                highlightedStepId={tracePanel.highlightedStepId}
                onLoadOlderTurns={() => {
                  stickBottom.current = false
                  void history.loadOlderTurns()
                }}
                onClearOlderLoadFailure={history.clearFailedOlderCursor}
                onScrollStickChange={stick => {
                  stickBottom.current = stick
                }}
                onActiveEntryChange={timelineNav.setActiveEntryId}
                onCopyMessage={handleCopyMessage}
                onQuoteMessage={composerQuotes.handleQuoteMessage}
                onCommentMessage={handleCommentMessage}
                onAddAnnotation={(nextTarget, comment) => messageAnnotations.addAnnotation(comment, nextTarget)}
                onEditAsDraft={editAsDraft.requestEditAsDraft}
                onOpenContinuationPeer={continuationLinks.openPeer}
                onInspectTurnInTrace={tracePanel.inspectTurnInTrace}
                onLocateStepInTrace={tracePanel.locateStepInTrace}
                onMcpAppMessage={mcpAppHandlers.onMcpAppMessage}
                onMcpAppModelContext={mcpAppHandlers.onMcpAppModelContext}
                multiSelect={multiSelect}
                orderedSelectableIds={orderedSelectableIds}
              />
            </div>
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
                        onError={showError}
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
                          omittedImageCount={editAsDraft.omittedImageCount}
                          hasMemoryFiles={hasFiles}
                          receiptTurnState={receiptTurnState}
                          work={work}
                          read={read}
                          live={() =>
                            alive.current}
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
                            if (matchedFileBatch?.id) {
                              fileHandoffCallbacks?.onReleaseFileHandoff(target, matchedFileBatch.id)
                            }
                            if (!composerFiles.files.length && (draft.text.trim() || draft.note.trim())) {
                              setReselectNotice(true)
                            }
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
                          onDismissReselectNotice={() =>
                            setReselectNotice(false)}
                        />
                        <div className='cx-composer-stack'>
                          <div
                            ref={composerBoxRef}
                            className='cx-composer-box'
                            onPaste={composerFiles.handlePaste}
                            {...composerFiles.dropZoneProps}
                          >
                            <WorkspaceMentionOverlay t={t} controller={workspaceMentions} disabled={busy} />
                            <ComposerStagedAttachments t={t} controller={composerFiles} busy={busy} />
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
                              onAddAnnotation={(comment, nextTarget) =>
                                messageAnnotations.addAnnotation(comment, nextTarget)}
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
                                  inlineReplacements={composerQuotes.inlineReplacements}
                                  onInlineReplacementHover={quotePreview.onInlineReplacementHover}
                                  onInlineReplacementClick={quotePreview.onInlineReplacementClick}
                                  onInlineReplacementRemove={composerQuotes.handleRemoveQuote}
                                  {...workspaceMentions.editorHandlers}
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
                                  placeholder={t('message.placeholder')}
                                  disabled={busy}
                                  value={draft.text}
                                  maxLength={24000}
                                  {...workspaceMentions.textareaHandlers}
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
                              showNote={messageAnnotations.popoverOpen || messageAnnotations.annotations.length > 0
                                || showNote}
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
                                steerDisabled={busy || !!book.data.creationUnverified || !hasOutgoingContent
                                  || !chat || chat.state !== 'active'
                                  || !activeSelection?.modelId
                                  || steerFilesBlocked
                                  || !!book.data.receipt || !!continuation || !!book.data.modelChange}
                                onSend={() => void send('send')}
                                onSteer={() => void send('steer', run?.id)}
                                onQueue={() => void send('queue')}
                                onStop={() =>
                                  runInterruptChatTurn({
                                    runId: run?.id,
                                    target,
                                    platform,
                                    read,
                                    work,
                                    isAlive: () => alive.current,
                                  })}
                              />
                            </ChatToolbar>
                          </div>
                          <ChatComposerSubcard
                            t={t}
                            chat={chat}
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
                            onSelectionChange={next => targetState.handleSelectionChange(next)}
                          />
                        </div>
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
