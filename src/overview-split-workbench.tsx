import type { Context } from '@deepseek-ai/cordis'
import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
} from 'cordisx/contracts'
import type { Choices } from './create-settings.js'
import { type MutableRefObject, Suspense, useCallback, useEffect, useRef } from 'cordisx/react'
import type { ArchivedMutationTracker } from './archived-sessions.js'
import type { ProviderIconMap } from './brand-icons.js'
import type { ChatPaneSplitActions, InitialLiveTurnHandoff } from './chat-pane-types.js'
import type { LinkedContinuationEdge } from './continuation-chain.js'
import type { RuntimeDefaultPolicyMap } from './execution-policy-preference.js'
import type { PendingFileHandoffCallbacks, PendingFileHandoffStore } from './file-handoff-store.js'
import { selectSessionPendingFiles } from './file-handoff-store.js'
import type { HostSplitWorkbenchComponent } from './host-workspace.js'
import type { Copy } from './locales.js'
import type { ComponentProps } from 'cordisx/react'
import type { OptimisticCreateChatPane } from './optimistic-create.js'
import type { FailedCreateAttempt, OptimisticCreateSession } from './optimistic-create-state.js'
import { isOptimisticSessionRef } from './optimistic-create-state.js'
import type { OrganizationState } from './organization.js'
import {
  ChatPaneLoadingSkeleton,
  LazyChatPane,
  LazyOptimisticCreateChatPane,
  LazyOverviewCreatePane,
} from './overview-lazy-panes.js'
import { OverviewEmptyPane } from './overview-empty-pane.js'
import { type OverviewRightDockActionsHandle, OverviewRightDockShell } from './overview-right-dock-shell.js'
import type { QuoteChip } from './quote-attachment.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { type Draft, key, type PendingCreateFileMigrationRecord, type Ref } from './session.js'
import type { SideConversationRelationKind } from './side-conversation-relations.js'
import { SplitPaneHeaderActions } from './split-pane-icons.js'
import { NEW_CHAT_REVIEW_CONVERSATION_KEY } from './ui-review-comments.js'
import type { useComposerFiles } from './use-composer-files.js'
import type { UiReviewCommentsStoreController } from './use-ui-review-comments.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'
import {
  createNewChatWorkbenchItemKey,
  isCreateWorkbenchItemKey,
  WORKBENCH_MAX_PANES,
  WORKBENCH_NARROW_BREAKPOINT,
  type WorkbenchExternalDrag,
  type WorkbenchLayout,
  type WorkbenchPaneRenderProps,
} from './conversations-workbench-model.js'
import './overview-split-workbench.css'

export type OverviewSplitWorkbenchProps = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly hostId: string
  readonly HostSplitWorkbench?: HostSplitWorkbenchComponent
  readonly layout: WorkbenchLayout
  readonly onLayoutChange: (next: WorkbenchLayout) => void
  readonly externalDrag: WorkbenchExternalDrag | null
  readonly onWorkbenchNarrowChange: (narrow: boolean) => void
  readonly narrow: boolean
  readonly showingDetail: boolean
  readonly listCollapsed: boolean
  readonly showExpandListButton: boolean
  readonly unavailable: boolean
  readonly catalogLoaded: boolean
  readonly canCreate: boolean
  readonly canCreateAndSend: boolean
  readonly busy: boolean
  readonly pending: boolean
  readonly sessions: readonly CordisXSessionSummary[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly runtimeDefaultPolicies?: RuntimeDefaultPolicyMap
  readonly providerIcons?: ProviderIconMap
  readonly org: OrganizationState
  readonly uiReviewComments: UiReviewCommentsStoreController
  readonly archiveGuard: ArchivedMutationTracker
  readonly activeSessionProjection?: CordisXSessionProjection
  readonly onActiveSessionProjectionChange: (ref: Ref, projection: CordisXSessionProjection | undefined) => void
  readonly continuedNotice?: { readonly targetKey: string; readonly text: string }
  readonly recentLiveTurn?: InitialLiveTurnHandoff
  readonly pendingFileHandoffs: PendingFileHandoffStore
  readonly fileHandoffCallbacks: PendingFileHandoffCallbacks
  readonly chatSyncSeq: number
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly chatOrgHandlers: {
    readonly onTogglePin: (ref: Ref) => void
    readonly onHideSession: (ref: Ref) => void
    readonly onUnhideSession: (ref: Ref) => void
    readonly onSetCustomTitle: (ref: Ref, title: string) => void
    readonly onSetSessionGroup: (ref: Ref, groupId: string | null) => void
    readonly onCreateGroupAndMove: (name: string, ref: Ref) => void
    readonly onSetSessionTags: (ref: Ref, tags: readonly string[]) => void
  }
  readonly sharedSessionHandlers: {
    readonly onArchiveSession: (chat: CordisXSessionProjection) => Promise<{ readonly persisted: boolean }>
    readonly onRestoreSession: (chat: CordisXSessionProjection) => Promise<{ readonly persisted: boolean }>
    readonly onForkedSession: (forked: CordisXSessionSummary) => void
    readonly onDeletedSession: (ref: Ref) => void
  }
  readonly onContinuedSession: (destination: CordisXSessionProjection, notice?: string) => void
  readonly onOpenLinkedSession: (ref: Ref) => Promise<void> | void
  readonly onObserveContinuationLinks: (edges: readonly LinkedContinuationEdge[]) => void
  readonly knownContinuationLinks: readonly LinkedContinuationEdge[]
  readonly onStartNewChatWithQuotes: (quotes: readonly QuoteChip[]) => void
  readonly onUpdateSessionSummary: (chat: CordisXSessionProjection) => void
  readonly onCreatedSideSession: (session: CordisXSessionSummary) => void
  readonly onLinkSideConversation: (childRef: Ref, parentKey: string, relation: SideConversationRelationKind) => void
  readonly onExpandList: () => void
  readonly onCollapseList: () => void
  readonly onReturnToList: () => void
  readonly onOpenCreate: () => void
  readonly onSendCreate: () => Promise<void>
  readonly onOpenSessionInMain: (ref: Ref) => void
  readonly rightDockActionsRef: MutableRefObject<OverviewRightDockActionsHandle>
  // Create pane props
  readonly providerFilter: string
  readonly setProviderFilter: (next: string) => void
  readonly chosen: string
  readonly setChosen: (next: string) => void
  readonly selectedModel?: CordisXModelDescriptor
  readonly choices: Choices
  readonly setChoices: (next: Choices) => void
  readonly cwd: string
  readonly setCwd: (next: string) => void
  readonly meshCwdByNode: Readonly<Record<string, string>>
  readonly onMeshCwdChange: (nodeId: string, nextCwd: string) => void
  readonly createDraft: Draft
  readonly onCreateDraftChange: (next: Draft) => void
  readonly createQuotes: readonly QuoteChip[]
  readonly onCreateQuotesChange: (next: readonly QuoteChip[]) => void
  readonly createFileRefs: readonly WorkspaceFileReference[]
  readonly onCreateFileRefsChange: (next: readonly WorkspaceFileReference[]) => void
  readonly createFiles: ReturnType<typeof useComposerFiles>
  readonly optimisticCreate?: OptimisticCreateSession
  readonly optimisticSessions?: readonly OptimisticCreateSession[]
  readonly getOptimisticPaneProps?: (
    target: OptimisticCreateSession,
    extra: {
      readonly showExpandListButton: boolean
      readonly listOpen: boolean
      readonly busy: boolean
      readonly onExpandList: () => void
      readonly onReturnToList: () => void
      readonly rightDock?: ComponentProps<typeof OptimisticCreateChatPane>['rightDock']
    },
  ) => ComponentProps<typeof OptimisticCreateChatPane>
  readonly createError: string
  readonly failedCreateAttempt?: FailedCreateAttempt
  readonly pendingDraft?: Draft
  readonly pendingCreateMigrations: readonly PendingCreateFileMigrationRecord[]
  readonly onDismissCreateError: () => void
  readonly onRefreshPendingCreation: () => void
  readonly onAckPendingCreation: () => void
  readonly onOpenPendingMigration: (record: PendingCreateFileMigrationRecord) => void
  readonly fallbackSelectedRef?: Ref
  readonly fallbackCreating: boolean
}

function parseSessionKey(itemKey: string, sessions: readonly CordisXSessionSummary[]): Ref | undefined {
  const matched = sessions.find(s => key(s.ref) === itemKey)
  if (matched) return matched.ref
  const sep = itemKey.indexOf('::')
  if (sep > 0) return { providerId: itemKey.slice(0, sep), remoteSessionId: itemKey.slice(sep + 2) }
  try {
    const parsed = JSON.parse(itemKey) as unknown
    if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
      return { providerId: parsed[0], remoteSessionId: parsed[1] }
    }
    if (parsed && typeof parsed === 'object') {
      const rec = parsed as Record<string, unknown>
      if (typeof rec.providerId === 'string' && typeof rec.remoteSessionId === 'string') {
        return { providerId: rec.providerId, remoteSessionId: rec.remoteSessionId }
      }
    }
  } catch { /* Not JSON. */ }
  return undefined
}

export function OverviewSplitWorkbench(props: OverviewSplitWorkbenchProps) {
  const {
    t,
    platform,
    documents,
    hostId,
    HostSplitWorkbench,
    layout,
    onLayoutChange,
    externalDrag,
    onWorkbenchNarrowChange,
    narrow,
    showingDetail,
    listCollapsed,
    showExpandListButton,
    unavailable,
    catalogLoaded,
    canCreate,
    canCreateAndSend,
    busy,
    pending,
    sessions,
    models,
    runtimeTargets,
    runtimeDefaultPolicies,
    providerIcons,
    org,
    uiReviewComments,
    archiveGuard,
    activeSessionProjection,
    onActiveSessionProjectionChange,
    continuedNotice,
    recentLiveTurn,
    pendingFileHandoffs,
    fileHandoffCallbacks,
    chatSyncSeq,
    resolveSessionLink,
    chatOrgHandlers,
    sharedSessionHandlers,
    onContinuedSession,
    onOpenLinkedSession,
    onObserveContinuationLinks,
    knownContinuationLinks,
    onStartNewChatWithQuotes,
    onUpdateSessionSummary,
    onCreatedSideSession,
    onLinkSideConversation,
    onExpandList,
    onCollapseList,
    onReturnToList,
    onOpenCreate,
    onSendCreate,
    onOpenSessionInMain,
    rightDockActionsRef,
    fallbackSelectedRef,
    fallbackCreating,
  } = props

  const perPaneDockRefs = useRef(new Map<string, MutableRefObject<OverviewRightDockActionsHandle>>())
  const focusedPaneIdRef = useRef(layout.focusedPaneId)
  focusedPaneIdRef.current = layout.focusedPaneId

  const getPaneDockRef = useCallback((paneId: string) => {
    let ref = perPaneDockRefs.current.get(paneId)
    if (!ref) {
      ref = { current: {} }
      perPaneDockRefs.current.set(paneId, ref)
    }
    return ref
  }, [])

  useEffect(() => {
    rightDockActionsRef.current = {
      openSessionInRightDock: session => {
        const ref = perPaneDockRefs.current.get(focusedPaneIdRef.current)
          ?? perPaneDockRefs.current.values().next().value
        ref?.current.openSessionInRightDock?.(session)
      },
      closePanesForSessionKeys: sessionKeys => {
        for (const ref of perPaneDockRefs.current.values()) {
          ref.current.closePanesForSessionKeys?.(sessionKeys)
        }
      },
    }
  }, [rightDockActionsRef])

  const sharedCatalogProps = { models, runtimeTargets, runtimeDefaultPolicies, providerIcons }

  const renderInnerPane = (
    paneId: string,
    paneRef: Ref | undefined,
    isCreate: boolean,
    splitActions?: ChatPaneSplitActions,
  ) => {
    const paneKey = paneRef ? key(paneRef) : undefined
    const paneDockRef = getPaneDockRef(paneId)
    const paneShowExpand = showExpandListButton && (!splitActions?.isMultiPane || splitActions.isFocused)
    return (
      <div className='cx-split-pane-shell'>
        <OverviewRightDockShell
          t={t}
          platform={platform}
          documents={documents}
          hostId={hostId}
          activeConversationId={!isCreate && paneKey ? paneKey : null}
          activeSessionRef={!isCreate ? paneRef : undefined}
          activeSessionProjection={!isCreate && paneKey && activeSessionProjection
              && key(activeSessionProjection.ref) === paneKey
            ? activeSessionProjection
            : undefined}
          activeDraftCwd={props.cwd}
          activeDraftModel={props.selectedModel?.ref}
          creating={isCreate}
          narrow={narrow}
          listCollapsed={listCollapsed}
          onToggleListSidebar={() => (listCollapsed ? onExpandList() : onCollapseList())}
          sessions={sessions}
          {...sharedCatalogProps}
          org={org}
          uiReviewComments={uiReviewComments}
          canCreateAndSend={canCreateAndSend}
          resolveSessionLink={resolveSessionLink}
          onOpenCreate={onOpenCreate}
          onSendCreate={onSendCreate}
          onOpenSessionInMain={onOpenSessionInMain}
          onUpdateSessionSummary={onUpdateSessionSummary}
          onCreatedSideSession={onCreatedSideSession}
          onLinkSideConversation={onLinkSideConversation}
          {...sharedSessionHandlers}
          actionsRef={paneDockRef}
        >
          {rightDock =>
            isCreate
              ? (
                <>
                  {splitActions?.isMultiPane && (
                    <div className='cx-split-pane-create-chrome' {...splitActions.dragHandleProps}>
                      <span className='cx-split-pane-create-title'>{t('pane.new.title')}</span>
                      <SplitPaneHeaderActions t={t} actions={splitActions} />
                    </div>
                  )}
                  <Suspense fallback={<ChatPaneLoadingSkeleton />}>
                    <LazyOverviewCreatePane
                      t={t}
                      platform={platform}
                      showExpandListButton={paneShowExpand}
                      listOpen={!showingDetail}
                      sessions={sessions}
                      {...sharedCatalogProps}
                      providerFilter={props.providerFilter}
                      setProviderFilter={props.setProviderFilter}
                      chosen={props.chosen}
                      setChosen={props.setChosen}
                      selectedModel={props.selectedModel}
                      choices={props.choices}
                      setChoices={props.setChoices}
                      cwd={props.cwd}
                      setCwd={props.setCwd}
                      meshCwdByNode={props.meshCwdByNode}
                      onMeshCwdChange={props.onMeshCwdChange}
                      draft={props.createDraft}
                      onDraftChange={props.onCreateDraftChange}
                      quotes={props.createQuotes}
                      onQuotesChange={props.onCreateQuotesChange}
                      fileReferences={props.createFileRefs}
                      onFileReferencesChange={props.onCreateFileRefsChange}
                      pendingReviewCommentCount={uiReviewComments.getItems(NEW_CHAT_REVIEW_CONVERSATION_KEY).length}
                      uiReviewComments={uiReviewComments.getChatBinding(NEW_CHAT_REVIEW_CONVERSATION_KEY)}
                      filesController={props.createFiles}
                      busy={busy}
                      pending={pending}
                      canCreateAndSend={canCreateAndSend}
                      optimisticSession={props.optimisticCreate}
                      createError={props.createError}
                      failedAttempt={props.failedCreateAttempt}
                      pendingDraft={props.pendingDraft}
                      pendingCreateMigrations={props.pendingCreateMigrations}
                      onDismissCreateError={props.onDismissCreateError}
                      onRefreshPendingCreation={props.onRefreshPendingCreation}
                      onAckPendingCreation={props.onAckPendingCreation}
                      onOpenPendingMigration={props.onOpenPendingMigration}
                      onExpandList={onExpandList}
                      onReturnToList={onReturnToList}
                      onSend={() => void onSendCreate()}
                      rightDock={rightDock}
                    />
                  </Suspense>
                </>
              )
              : paneRef && isOptimisticSessionRef(paneRef)
              ? (() => {
                const opt = props.optimisticSessions?.find(item => key(item.tempRef) === paneKey)
                if (!opt || !props.getOptimisticPaneProps) return null
                const baseProps = props.getOptimisticPaneProps(opt, {
                  showExpandListButton: paneShowExpand,
                  listOpen: !showingDetail,
                  busy,
                  onExpandList,
                  onReturnToList,
                  rightDock,
                })
                return (
                  <Suspense fallback={<ChatPaneLoadingSkeleton />}>
                    <LazyOptimisticCreateChatPane
                      {...baseProps}
                      headerActionsSlot={splitActions?.isMultiPane
                        ? <SplitPaneHeaderActions t={t} actions={splitActions} />
                        : null}
                      dragHandleProps={splitActions?.isMultiPane ? splitActions.dragHandleProps : undefined}
                    />
                  </Suspense>
                )
              })()
              : paneRef
              ? (
                <Suspense fallback={<ChatPaneLoadingSkeleton label={t('chat.loading')} />}>
                  <LazyChatPane
                    t={t}
                    key={paneKey}
                    target={paneRef}
                    narrow={narrow}
                    listOpen={!showingDetail}
                    initialNotice={continuedNotice && continuedNotice.targetKey === paneKey
                      ? continuedNotice.text
                      : undefined}
                    initialLiveTurn={recentLiveTurn?.targetKey === paneKey ? recentLiveTurn : undefined}
                    initialMemoryFiles={paneKey ? selectSessionPendingFiles(pendingFileHandoffs, paneKey) : undefined}
                    pendingFileBatches={paneKey ? pendingFileHandoffs[paneKey] : undefined}
                    fileHandoffCallbacks={fileHandoffCallbacks}
                    externalSyncSeq={chatSyncSeq}
                    onBack={onReturnToList}
                    onExpandList={paneShowExpand ? onExpandList : undefined}
                    resolveSessionLink={resolveSessionLink}
                    org={org}
                    {...chatOrgHandlers}
                    archiveGuard={archiveGuard}
                    {...sharedSessionHandlers}
                    onContinuedSession={onContinuedSession}
                    onOpenLinkedSession={onOpenLinkedSession}
                    onObserveContinuationLinks={onObserveContinuationLinks}
                    knownContinuationLinks={knownContinuationLinks}
                    onStartNewChatWithQuotes={onStartNewChatWithQuotes}
                    updateSummary={onUpdateSessionSummary}
                    onLiveProjectionChange={onActiveSessionProjectionChange}
                    catalogSessions={sessions}
                    {...sharedCatalogProps}
                    platform={platform}
                    documents={documents}
                    rightDock={rightDock}
                    splitPaneActions={splitActions}
                    uiReviewComments={paneKey ? uiReviewComments.getChatBinding(paneKey) : undefined}
                  />
                </Suspense>
              )
              : (
                <OverviewEmptyPane
                  t={t}
                  showExpandListButton={narrow ? true : paneShowExpand}
                  unavailable={unavailable}
                  catalogLoaded={catalogLoaded}
                  hasSessions={sessions.length > 0}
                  canCreate={canCreate}
                  busy={busy}
                  onExpandList={narrow ? onReturnToList : onExpandList}
                  onOpenCreate={onOpenCreate}
                />
              )}
        </OverviewRightDockShell>
      </div>
    )
  }

  if (!HostSplitWorkbench || narrow) {
    return renderInnerPane('single', fallbackSelectedRef, fallbackCreating)
  }

  return (
    <HostSplitWorkbench
      className='cx-split-workbench'
      layout={layout}
      onLayoutChange={onLayoutChange}
      externalDrag={externalDrag}
      maxPanes={WORKBENCH_MAX_PANES}
      narrowBreakpoint={WORKBENCH_NARROW_BREAKPOINT}
      onNarrowModeChange={onWorkbenchNarrowChange}
      createSplitItemKey={(sourcePaneId, direction) =>
        createNewChatWorkbenchItemKey(`${sourcePaneId}-${direction}-${Date.now().toString(36)}`)}
      labels={{
        resize: t('pane.resize'),
        dropLeft: t('pane.drop.left'),
        dropRight: t('pane.drop.right'),
        dropTop: t('pane.drop.top'),
        dropBottom: t('pane.drop.bottom'),
        dropCenter: t('pane.drop.center'),
      }}
      renderPane={(paneProps: WorkbenchPaneRenderProps) => {
        const isCreate = isCreateWorkbenchItemKey(paneProps.itemKey)
        const paneRef = isCreate ? undefined : parseSessionKey(paneProps.itemKey, sessions)
        const splitActions: ChatPaneSplitActions = {
          isMultiPane: paneProps.isMultiPane,
          isFocused: paneProps.isFocused,
          isMaximized: paneProps.isMaximized,
          canSplit: paneProps.canSplit,
          onSplitRight: () => paneProps.splitPane('horizontal'),
          onSplitDown: () => paneProps.splitPane('vertical'),
          onToggleMaximize: paneProps.toggleMaximize,
          onClosePane: paneProps.closePane,
          dragHandleProps: paneProps.dragHandleProps,
        }
        return renderInnerPane(paneProps.paneId, paneRef, isCreate, splitActions)
      }}
    />
  )
}
