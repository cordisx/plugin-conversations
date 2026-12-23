import { type Copy, diagnostic } from './locales.js'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import {
  type ConversationRoute,
  type ConversationView,
  conversationViewKey,
  initialRouteViewState,
  shouldDefaultToCreatePane,
  transitionRouteViewState,
} from './conversation-route.js'
import { isGuestReadOnlyPrincipal, readSessionPrincipal } from './session-principal.js'
import type { InitialLiveTurnHandoff } from './chat-pane-types.js'
import {
  type Draft,
  key,
  normalizeSessionRef,
  type Notebook,
  type PendingCreateFileMigrationRecord,
  type Ref,
  type ViewMode,
} from './session.js'
import { defaults } from './create-settings.js'
import { parseMeshProviderId } from './mesh-peer-meta.js'
import { modelSelectionKey } from './model-display.js'
import {
  CREATE_DRAFT_FILE_SCOPE,
  reconcilePendingDraftFileDeletes,
  resolveDraftFilesService,
  resolveStagedFileDigests,
} from './draft-files-client.js'
import { useComposerFiles } from './use-composer-files.js'
import {
  createPendingFileHandoffCallbacks,
  type PendingFileHandoffStore,
  selectSessionPendingFiles,
} from './file-handoff-store.js'
import { hydrateInlineQuoteTokens } from './inline-quote-tokens.js'
import type { QuoteChip } from './quote-attachment.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'
import { ArchivedMutationTracker, filterLocallyArchivedSessions, mergeSessionLists } from './archived-sessions.js'
import type { ModelProvidersFacade } from './brand-icons.js'
import { resolveWorkspaceColumns, type WebChatHeaderBridge } from './host-workspace.js'
import {
  getLayeredConversationsPrefsSnapshot,
  guardLayeredOrgMutation,
  reconcileOrgWithLayeredPrefs,
  saveLayeredConversationsPrefs,
  useLayeredConversationsPrefs,
} from './layered-user-prefs.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import {
  buildConversationSections,
  emptyOrganizationState,
  type OrganizationState,
  setAllSectionsCollapsed,
  setGroupMode,
  setListCollapsed,
} from './organization.js'
import type { OrganizationStore } from './organization-store.js'
import {
  buildLinkedChainIndex,
  type LinkedContinuationEdge,
  mergeKnownLinkedEdges,
  resolveLinkedChainHead,
} from './continuation-chain.js'
import { writeCachedCatalogSnapshot } from './session-cache.js'
import { useOverviewCatalog } from './use-overview-catalog.js'
import { useOverviewStartup } from './use-overview-startup.js'
import { ConversationList } from './conversation-list.js'
import { createOverviewPendingHandlers, CreationNotices } from './creation-notices.js'
import {
  buildSidebarOptimisticOverlay,
  executeOptimisticCreate,
  type FailedCreateAttempt,
  isOptimisticSessionRef,
  type OptimisticCreateSession,
} from './optimistic-create-state.js'
import { resolveCreateHydrationDefaults } from './create-hydration.js'
import { OverviewEmptyPane } from './overview-empty-pane.js'
import { type OverviewRightDockActionsHandle, OverviewRightDockShell } from './overview-right-dock-shell.js'
import { OverviewWorkspaceLayout } from './overview-workspace-layout.js'
import { SideArchiveDialog } from './side-archive-dialog.js'
import { linkSideConversation } from './side-conversation-relations.js'
import { useProviderIcons, useWebChatHeaderBridge } from './overview-header-bridge.js'
import { useOverviewSearch } from './overview-search.js'
import {
  buildContinuedSessionHandler,
  buildOverviewChatOrgHandlers,
  buildOverviewListOrgHandlers,
  useOverviewSessionLifecycle,
} from './overview-session-lifecycle.js'
import {
  type CreateChatIntent,
  normalizeCreateChatIntent,
  resolveWorkspaceIntentSelection,
} from './sidebar-group-actions.js'
import { getWorkspaceGitMetaSnapshot } from './workspace-git-client.js'
import { pushToast } from './toast-notifications.js'
import { NEW_CHAT_REVIEW_CONVERSATION_KEY } from './ui-review-comments.js'
import { useUiReviewComments } from './use-ui-review-comments.js'
import './conversation.css'
import './conversation-list.css'
import './conversation-menus.css'
import './mesh-peer.css'

import {
  ChatPaneLoadingSkeleton,
  GuestReadOnlyOverviewPage,
  LazyChatPane,
  LazyOverviewCreatePane,
  loadChatPane,
  loadOverviewCreatePane,
} from './overview-lazy-panes.js'

type Props = {
  t: Copy
  platform: CordisXPlatform
  documents: Context['documents']
  embedded?: boolean
  modelProviders?: ModelProvidersFacade
  hasHostHeaderActions?: boolean
  headerBridge?: WebChatHeaderBridge
  route?: ConversationRoute
  resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  onCreateError?: (message: string) => void
}

export function OverviewPage(props: Props) {
  const principal = readSessionPrincipal()
  if (isGuestReadOnlyPrincipal(principal)) {
    return <GuestReadOnlyOverviewPage {...props} principal={principal} />
  }
  return <OwnerOverviewPage {...props} />
}

function OwnerOverviewPage({
  t,
  platform,
  documents,
  embedded = false,
  modelProviders,
  hasHostHeaderActions = false,
  headerBridge,
  route,
  resolveSessionLink,
  onCreateError,
}: Props) {
  const providerIcons = useProviderIcons(modelProviders)
  const status = platform.status(), caps = status.supportedCapabilities

  const [chosen, setChosen] = useState(''), [cwd, setCwd] = useState('')
  const [meshCwdByNode, setMeshCwdByNode] = useState<Readonly<Record<string, string>>>({})
  const [choices, setChoices] = useState(defaults), [providerFilter, setProviderFilter] = useState('')
  const [archivedOpen, setArchivedOpen] = useState(false), [moreMenuToggleSeq, setMoreMenuToggleSeq] = useState(0)
  const [chatSyncSeq, setChatSyncSeq] = useState(0)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [pending, setPending] = useState(false)
  const [createError, setCreateError] = useState(''),
    [failedCreateAttempt, setFailedCreateAttempt] = useState<FailedCreateAttempt>()
  const [pendingCreateMigrations, setPendingCreateMigrations] = useState<readonly PendingCreateFileMigrationRecord[]>(
    [],
  )

  const lock = useRef(false),
    live = useRef(true),
    chosenRef = useRef(chosen),
    journal = useRef<Notebook | undefined>(undefined),
    orgStoreRef = useRef<OrganizationStore | undefined>(undefined),
    pendingOrgEditsRef = useRef<Array<(state: OrganizationState) => OrganizationState>>([]),
    archiveGuardRef = useRef<ArchivedMutationTracker>(new ArchivedMutationTracker()),
    createIntentRef = useRef<CreateChatIntent | undefined>(undefined),
    rightDockActionsRef = useRef<OverviewRightDockActionsHandle>({})
  chosenRef.current = chosen

  const chooseModel = (next: string) => {
    chosenRef.current = next
    setChosen(next)
  }

  const persistOrgEdit = (store: OrganizationStore, edit: (state: OrganizationState) => OrganizationState) => {
    void store.mutate(edit).then(saved => {
      if (live.current) {
        setOrg(saved)
        writeCachedCatalogSnapshot(status.hostId, { org: saved })
      }
    }).catch(e => {
      if (live.current) {
        setOrg(store.state)
        setError(diagnostic(e, t))
      }
    })
  }

  const layeredPrefs = useLayeredConversationsPrefs()
  const uiReviewComments = useUiReviewComments()

  const mutateOrg = (edit: (state: OrganizationState) => OrganizationState) => {
    const store = orgStoreRef.current
    let layeredPatch: Parameters<typeof saveLayeredConversationsPrefs>[0] | undefined
    const guardedEdit = (current: OrganizationState): OrganizationState => {
      const result = guardLayeredOrgMutation(current, edit(current), getLayeredConversationsPrefsSnapshot())
      if (result.patch) layeredPatch = result.patch
      return result.next
    }
    setOrg(current => {
      const updated = guardedEdit(current)
      writeCachedCatalogSnapshot(status.hostId, { org: updated })
      return updated
    })
    if (layeredPatch) void saveLayeredConversationsPrefs(layeredPatch)
    if (!store) {
      pendingOrgEditsRef.current.push(guardedEdit)
      return
    }
    persistOrgEdit(store, guardedEdit)
  }

  const catalog = useOverviewCatalog({
    t,
    platform,
    hostId: status.hostId,
    caps,
    liveRef: live,
    orgStoreRef,
    archiveGuardRef,
    getChosenModel: () => chosenRef.current,
    chooseModel,
    setProviderFilter,
    mutateOrg,
    setError,
  })
  const { models, runtimeTargets, sessions, setSessions } = catalog
  const [org, setOrg] = useState<OrganizationState>(() => catalog.initialCachedOrg ?? emptyOrganizationState())
  useEffect(() => {
    if (!layeredPrefs.synced) return
    setOrg(current => {
      const next = reconcileOrgWithLayeredPrefs(current, layeredPrefs)
      if (next !== current) writeCachedCatalogSnapshot(status.hostId, { org: next })
      return next
    })
  }, [layeredPrefs, status.hostId])
  const [knownContinuationLinks, setKnownContinuationLinks] = useState<readonly LinkedContinuationEdge[]>(
    () => catalog.initialCachedKnownLinks ?? [],
  )
  const observeContinuationLinks = useCallback((edges: readonly LinkedContinuationEdge[]) => {
    if (edges.length === 0) return
    setKnownContinuationLinks(current => {
      const merged = mergeKnownLinkedEdges(current, edges)
      if (merged.length === current.length && JSON.stringify(merged) === JSON.stringify(current)) {
        return current
      }
      writeCachedCatalogSnapshot(status.hostId, { knownContinuationLinks: merged })
      return merged
    })
  }, [status.hostId])

  const selectedModel = models.find(m => modelSelectionKey(m) === chosen)
    ?? models.find(m => JSON.stringify(m.ref) === chosen)
  const routeKey = conversationViewKey(route?.view)
  const initialView = initialRouteViewState(route?.view)
  const [syncedRouteKey, setSyncedRouteKey] = useState(routeKey)
  const [selected, select] = useState<Ref | undefined>(initialView.selected),
    [activeSessionProjection, setActiveSessionProjection] = useState<CordisXSessionProjection | undefined>(undefined),
    [continuedNotice, setContinuedNotice] = useState<{ readonly targetKey: string; readonly text: string }>(),
    [recentLiveTurn, setRecentLiveTurn] = useState<InitialLiveTurnHandoff>(),
    [pendingFileHandoffs, setPendingFileHandoffs] = useState<PendingFileHandoffStore>({}),
    [creating, createMode] = useState(initialView.creating),
    [optimisticCreate, setOptimisticCreate] = useState<OptimisticCreateSession>(),
    [createDraft, setCreateDraft] = useState<Draft>({ text: '', note: '' }),
    [createQuotes, setCreateQuotes] = useState<readonly QuoteChip[]>([]),
    [createFileRefs, setCreateFileRefs] = useState<readonly WorkspaceFileReference[]>([]),
    [mobileList, setMobileList] = useState(initialView.mobileList),
    [narrow, setNarrow] = useState(false)
  if (route && routeKey !== syncedRouteKey) {
    const nextView = transitionRouteViewState({ selected, creating, mobileList }, route.view)
    setSyncedRouteKey(routeKey)
    select(nextView.selected)
    createMode(nextView.creating)
    setMobileList(nextView.mobileList)
    if (route.view.kind === 'session' && optimisticCreate) setOptimisticCreate(undefined)
  }

  const canCreate = caps.includes('tasks.create')
  const effectiveCreating = shouldDefaultToCreatePane({
    creating,
    selected,
    unavailable: status.mode === 'unavailable',
    canCreate,
  })
  const pendingFileHandoffsRef = useRef<PendingFileHandoffStore>({})
  const updatePendingFileHandoffs = (fn: (cur: PendingFileHandoffStore) => PendingFileHandoffStore) => {
    const next = fn(pendingFileHandoffsRef.current)
    pendingFileHandoffsRef.current = next
    if (live.current) setPendingFileHandoffs(next)
  }
  const latestSnapshot = {
    chosen,
    cwd,
    meshCwdByNode,
    creating: effectiveCreating,
    createDraft,
    createQuotes,
    models,
    sessions,
    selected,
    route,
    routeKey,
    runtimeTargets,
  }
  const latestRef = useRef(latestSnapshot)
  latestRef.current = latestSnapshot
  const lastHandledRouteKeyRef = useRef(routeKey),
    userInteractedRef = useRef(false)

  const persistViewState = (next: {
    readonly selectedSession?: Ref | null
    readonly activeView?: ViewMode | null
  }) => {
    const book = journal.current
    if (!book) return
    const normalized = next.selectedSession === undefined
      ? undefined
      : next.selectedSession
      ? normalizeSessionRef(next.selectedSession)
      : null
    void book.change(d => {
      if (normalized !== undefined) d.selectedSession = normalized
      if (next.activeView !== undefined) d.activeView = next.activeView
    }).catch(() => {/* View state persistence is best-effort. */})
  }

  const navigateTo = (next: ConversationView) => {
    if (!route) return false
    if (conversationViewKey(next) === routeKey && next.kind !== 'list') setMobileList(false)
    void route.navigate(next).catch(err => live.current && setError(diagnostic(err, t)))
    return true
  }
  const returnToList = () => {
    userInteractedRef.current = true
    setMobileList(true)
  }

  const createFiles = useComposerFiles({
    scopeKey: 'create',
    draftFileScope: CREATE_DRAFT_FILE_SCOPE,
    platform,
    supportedCapabilities: caps,
    platformMode: status.mode,
    model: selectedModel,
    disabled: busy || pending,
  })

  async function work(f: () => Promise<unknown>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await f()
    } catch (e) {
      if (live.current) setError(diagnostic(e, t))
    } finally {
      lock.current = false
      if (live.current) setBusy(false)
    }
  }

  const search = useOverviewSearch({
    t,
    platform,
    canCatalogRead: caps.includes('tasks.catalog.read'),
    liveRef: live,
    setError,
  })

  const hydrateCreateMode = (replaceDraftFromJournal: boolean, persistActiveView: ViewMode | null = 'create') => {
    if (persistActiveView !== null) persistViewState({ activeView: persistActiveView })
    const saved = journal.current?.data.draft
    if (replaceDraftFromJournal) {
      setCreateDraft(saved && (saved.text || saved.note) ? saved : { text: '', note: '' })
    } else if (
      !latestRef.current.createDraft.text && !latestRef.current.createDraft.note && saved && (saved.text || saved.note)
    ) {
      setCreateDraft(saved)
    }
    const defaultsResolved = resolveCreateHydrationDefaults(latestRef.current)
    if (defaultsResolved.cwd) setCwd(defaultsResolved.cwd)
    if (defaultsResolved.providerId) setProviderFilter(defaultsResolved.providerId)
    if (defaultsResolved.chosen) chooseModel(defaultsResolved.chosen)
  }

  const activateSession = (ref: Ref, notice?: string) => {
    const resolvedRef = resolveLinkedChainHead(chainIndexRef.current, ref) ?? ref
    userInteractedRef.current = true
    createIntentRef.current = undefined
    setContinuedNotice(notice === undefined ? undefined : { targetKey: key(resolvedRef), text: notice })
    if (navigateTo({ kind: 'session', ref: resolvedRef })) return
    select(resolvedRef)
    persistViewState({ selectedSession: resolvedRef, activeView: 'session' })
    createMode(false)
    setMobileList(false)
  }

  const openLinkedSession = async (peerRef: Ref) => {
    const resolvedRef = resolveLinkedChainHead(chainIndexRef.current, peerRef) ?? peerRef
    userInteractedRef.current = true
    createIntentRef.current = undefined
    if (route) {
      await route.navigate({ kind: 'session', ref: resolvedRef })
      if (live.current) setContinuedNotice(undefined)
      return
    }
    setContinuedNotice(undefined)
    select(resolvedRef)
    persistViewState({ selectedSession: resolvedRef, activeView: 'session' })
    createMode(false)
    setMobileList(false)
  }

  useEffect(() => {
    if (!route || routeKey === lastHandledRouteKeyRef.current) return
    lastHandledRouteKeyRef.current = routeKey
    userInteractedRef.current = true
    if (route.view.kind === 'create') {
      setContinuedNotice(undefined)
      hydrateCreateMode(false)
    } else if (route.view.kind === 'session') {
      createIntentRef.current = undefined
      const targetKey = key(route.view.ref)
      setContinuedNotice(current => (current?.targetKey === targetKey ? current : undefined))
      persistViewState({ selectedSession: route.view.ref, activeView: 'session' })
    } else {
      createIntentRef.current = undefined
      setContinuedNotice(undefined)
      hydrateCreateMode(false, null)
      persistViewState({ selectedSession: null, activeView: null })
    }
  }, [routeKey])

  useOverviewStartup({
    t,
    platform,
    documents,
    hostId: status.hostId,
    caps,
    liveRef: live,
    userInteractedRef,
    latestRef,
    journalRef: journal,
    orgStoreRef,
    pendingOrgEditsRef,
    archiveGuardRef,
    persistOrgEdit,
    refreshCatalog: () => catalog.refresh(),
    setOrg,
    setError,
    setPending,
    setPendingCreateMigrations,
    setCreateDraft,
    setCwd,
    select,
    createMode,
    setMobileList,
    persistViewState,
  })

  const editCreateDraft = (next: Draft) => {
    latestRef.current = { ...latestRef.current, createDraft: next }
    setCreateDraft(next)
    if (journal.current) void journal.current.saveDraft(next).catch(e => live.current && setError(diagnostic(e, t)))
  }
  const updateCreateQuotes = (next: readonly QuoteChip[]) => {
    latestRef.current = { ...latestRef.current, createQuotes: next }
    setCreateQuotes(next)
  }
  const updateMeshCwdForNode = (nodeId: string, nextCwd: string) => {
    setMeshCwdByNode(prev => {
      const next = { ...prev, [nodeId]: nextCwd }
      latestRef.current = { ...latestRef.current, meshCwdByNode: next }
      return next
    })
  }
  const create = () => {
    setCreateError('')
    setFailedCreateAttempt(undefined)
    const activeMeshNodeId = parseMeshProviderId(selectedModel?.ref.providerId)?.nodeId
    const activeMeshCwd = activeMeshNodeId ? (latestRef.current.meshCwdByNode[activeMeshNodeId] ?? '') : undefined
    return work(() =>
      executeOptimisticCreate({
        t,
        platform,
        hostId: status.hostId,
        caps,
        models,
        runtimeTargets,
        chosen,
        cwd,
        meshCwd: activeMeshCwd,
        choices,
        createDraft: latestRef.current.createDraft,
        createQuotes: latestRef.current.createQuotes,
        createFileRefs,
        createReviewComments: uiReviewComments.getItems(NEW_CHAT_REVIEW_CONVERSATION_KEY),
        createFiles,
        pending,
        pendingCreateMigrations,
        getJournal: () => journal.current,
        getCreateIntent: () => createIntentRef.current,
        setCreateIntent: next => {
          createIntentRef.current = next
        },
        getLatestView: () => latestRef.current,
        isLive: () => live.current,
        setError: setCreateError,
        onCreateError,
        onCreateAttemptFailed: (attempt, message) => {
          setFailedCreateAttempt(attempt)
          setCreateError(message)
        },
        setPending,
        setPendingCreateMigrations,
        setOptimisticCreate,
        setCreateDraft,
        setCreateQuotes,
        setCreateFileRefs,
        onClearSentReviewComments: sentIds => uiReviewComments.clearSent(NEW_CHAT_REVIEW_CONVERSATION_KEY, sentIds),
        onReviewImageWarning: () => {
          void pushToast({ tone: 'info', message: t('right.dock.review.image.failed') })
        },
        clearCreateComposer: () => {
          setCreateDraft({ text: '', note: '' })
          setCreateQuotes([])
          setCreateFileRefs([])
        },
        setSessions,
        mutateOrg,
        updatePendingFileHandoffs,
        setRecentLiveTurn,
        activateSession,
      })
    )
  }

  const openCreate = (rawIntent?: CreateChatIntent) => {
    userInteractedRef.current = true
    const intent = normalizeCreateChatIntent(rawIntent)
    createIntentRef.current = intent
    const ws = resolveWorkspaceIntentSelection({
      intent,
      runtimeTargets: latestRef.current.runtimeTargets,
      models: latestRef.current.models,
      sessions: latestRef.current.sessions,
      chosen: latestRef.current.chosen,
      gitMetaByKey: getWorkspaceGitMetaSnapshot(),
    })
    if (ws.cwd !== undefined) {
      latestRef.current = { ...latestRef.current, cwd: ws.cwd }
      setCwd(ws.cwd)
    }
    if (ws.meshNodeId && ws.meshCwd !== undefined) {
      updateMeshCwdForNode(ws.meshNodeId, ws.meshCwd)
    }
    if (ws.providerId) setProviderFilter(ws.providerId)
    if (ws.chosen) {
      latestRef.current = { ...latestRef.current, chosen: ws.chosen }
      chooseModel(ws.chosen)
    }
    if (navigateTo({ kind: 'create' })) return
    hydrateCreateMode(true)
    createMode(true)
    setMobileList(false)
  }

  const startNewChatWithQuotes = (quotes: readonly QuoteChip[]) => {
    updateCreateQuotes(quotes)
    setCreateDraft(cur => ({ ...cur, text: hydrateInlineQuoteTokens(cur.text, quotes).text }))
    openCreate()
  }

  const lifecycle = useOverviewSessionLifecycle({
    t,
    platform,
    caps,
    org,
    activeSessions: sessions,
    archivedCatalogSessions: catalog.archivedCatalogSessions,
    onCloseRightDockPanesForSessions: keys => rightDockActionsRef.current.closePanesForSessionKeys?.(keys),
    selected,
    liveRef: live,
    orgStoreRef,
    archiveGuardRef,
    setOrg,
    mutateOrg,
    work,
    setError,
    setSessions,
    setSearchHits: search.setSearchHits,
    setChatSyncSeq,
    select,
    setMobileList,
    navigateTo,
    persistViewState,
    activateSession,
  })

  const handleArchivedOpenChange = (open: boolean) => {
    setArchivedOpen(open)
    if (open) {
      lifecycle.syncArchivedInBackground()
      void catalog.refreshArchivedCatalog()
    }
  }

  const effectiveResolveSessionLink = resolveSessionLink ?? route?.resolveSessionLink
  const mergedSessions = search.filter.trim() ? mergeSessionLists(search.searchHits, sessions) : sessions
  const effectiveSessions = filterLocallyArchivedSessions(mergedSessions, org.archivedSessions)
  const chainIndex = useMemo(
    () =>
      buildLinkedChainIndex({
        sessions: effectiveSessions,
        org,
        knownLinks: knownContinuationLinks,
      }),
    [effectiveSessions, org, knownContinuationLinks],
  )
  const chainIndexRef = useRef(chainIndex)
  chainIndexRef.current = chainIndex
  const resolvedSelected = resolveLinkedChainHead(chainIndex, selected)
  const currentSectionIds = () =>
    buildConversationSections({
      sessions: chainIndex.sessions,
      org: chainIndex.org,
      models,
      runtimeTargets,
      nativeGroups: catalog.nativeGroups,
      nativeProjects: catalog.nativeProjects,
      ungroupedCount: catalog.ungroupedCount,
      ancestorsByHeadKey: chainIndex.ancestorsByHeadKey,
      t,
      searchTerm: search.filter,
    }).map(s => s.id)

  const showingDetail = !mobileList
  const HostWorkspaceColumns = resolveWorkspaceColumns()
  const useHostColumns = HostWorkspaceColumns !== undefined
  const useHostHeaderActions = embedded && hasHostHeaderActions && useHostColumns && headerBridge !== undefined
  const showExpandListButton = !narrow && org.listCollapsed
  const expandList = () => mutateOrg(state => setListCollapsed(state, false))
  const collapseList = () => mutateOrg(state => setListCollapsed(state, true))

  useWebChatHeaderBridge({
    enabled: useHostHeaderActions,
    headerBridge,
    canCreate,
    busy,
    toggleSearch: search.toggleHeaderSearch,
    toggleMoreMenu: () => setMoreMenuToggleSeq(seq => seq + 1),
    setGroupMode: mode => {
      mutateOrg(state => setGroupMode(state, mode))
      if (archivedOpen) setArchivedOpen(false)
    },
    toggleArchived: () => handleArchivedOpenChange(!archivedOpen),
    expandAllGroups: () => mutateOrg(state => setAllSectionsCollapsed(state, currentSectionIds(), false)),
    collapseAllGroups: () => mutateOrg(state => setAllSectionsCollapsed(state, currentSectionIds(), true)),
    refreshList: () => void work(() => catalog.refresh(false, { forceRuntimeCatalog: true })),
  })

  const notices = (
    <CreationNotices
      t={t}
      error={error}
    />
  )

  const { handleAckPendingCreation, handleOpenPendingMigration } = createOverviewPendingHandlers({
    platform,
    documents,
    work,
    getJournal: () => journal.current,
    refresh: () => catalog.refresh(),
    live: () => live.current,
    onRecoveredSession: destination => {
      setCreateError('')
      setFailedCreateAttempt(undefined)
      activateSession(destination)
    },
    onRecoveredDraft: recovered => {
      userInteractedRef.current = true
      setCreateDraft(recovered)
      if (!navigateTo({ kind: 'create' })) {
        createMode(true)
        setMobileList(false)
      }
    },
    onClearedPending: () => {
      setPending(false)
      setCreateError('')
      setFailedCreateAttempt(undefined)
    },
    onDetachMovedCreateFiles: ids => createFiles.detachLocalFiles(ids),
    onUpdatePendingCreateMigrations: setPendingCreateMigrations,
  })

  const findSessionSummary = (ref: Ref) => effectiveSessions.find(s => key(s.ref) === key(ref))
  const orgHandlerInput = {
    findSessionSummary,
    getInheritedPinnedHeadKeys: () => chainIndexRef.current.inheritedPinnedHeadKeys,
    getInheritedGroupHeadKeys: () => chainIndexRef.current.inheritedGroupHeadKeys,
    mutateOrg,
  }
  const chatOrgHandlers = buildOverviewChatOrgHandlers(orgHandlerInput)
  const listOrgHandlers = buildOverviewListOrgHandlers(orgHandlerInput)
  const sidebarOverlay = buildSidebarOptimisticOverlay({
    optimistic: optimisticCreate,
    sessions: chainIndex.sessions,
    org: chainIndex.org,
    selected: resolvedSelected,
    creating: effectiveCreating && (!narrow || showingDetail),
  })

  const middlePane = (
    <ConversationList
      t={t}
      hostId={status.hostId}
      notices={useHostColumns && (!narrow || !showingDetail) ? notices : null}
      sessions={sidebarOverlay.sessions}
      activeSessionProjection={!effectiveCreating && resolvedSelected ? activeSessionProjection : undefined}
      archivedCatalogSessions={catalog.archivedCatalogSessions}
      nativeGroups={catalog.nativeGroups}
      nativeProjects={catalog.nativeProjects}
      ungroupedCount={catalog.ungroupedCount}
      serverFilterMeta={catalog.serverFilterMeta}
      ancestorsByHeadKey={chainIndex.ancestorsByHeadKey}
      models={models}
      runtimeTargets={runtimeTargets}
      org={sidebarOverlay.org}
      selected={sidebarOverlay.selected}
      creating={sidebarOverlay.creating}
      filter={search.filter}
      busy={busy}
      catalogLoaded={catalog.catalogLoaded}
      loadingMore={catalog.loadingMore}
      loadingServerFilter={catalog.loadingServerFilter}
      loadingSections={catalog.loadingSections}
      exhaustedSections={catalog.exhaustedSections}
      unavailable={status.mode === 'unavailable'}
      hasMore={!search.filter.trim()
        && (catalog.hasServerFilterQuery ? catalog.serverFilterHasMore : Boolean(catalog.cursor))}
      canCreate={canCreate}
      canTaskControl={caps.includes('tasks.control')}
      archivedOpen={archivedOpen}
      onArchivedOpenChange={handleArchivedOpenChange}
      headerActionsHosted={useHostHeaderActions}
      moreMenuToggleSeq={moreMenuToggleSeq}
      searchOpen={search.searchOpen}
      onSearchOpenChange={search.setSearchOpen}
      showInlineCollapse={!narrow && (!embedded || !useHostColumns)}
      onCollapseList={collapseList}
      onFilterChange={search.handleFilterChange}
      onSearchSubmit={search.submitSearch}
      onLoadMore={() => void catalog.loadMorePage()}
      onLoadSection={(sectionId, sectionFilter) => void catalog.loadSectionSessions(sectionId, sectionFilter)}
      onServerQueryChange={catalog.syncServerFilterQuery}
      onClearLoadMoreFailure={catalog.clearFailedMoreCursor}
      onRefreshList={() => void work(() => catalog.refresh(false, { forceRuntimeCatalog: true }))}
      onOpenCreate={openCreate}
      onSelectSession={ref => {
        if (isOptimisticSessionRef(ref)) return
        setOptimisticCreate(undefined)
        activateSession(ref)
      }}
      onOpenInRightDock={session => rightDockActionsRef.current.openSessionInRightDock?.(session)}
      resolveSessionLink={effectiveResolveSessionLink}
      onArchiveOrRestore={lifecycle.archiveOrRestoreFromList}
      onRenameSessionNative={lifecycle.renameSessionFromList}
      onForkSession={lifecycle.forkSessionFromList}
      onDeleteSession={lifecycle.deleteSessionFromList}
      onMenuError={err => {
        if (live.current) setError(diagnostic(err, t))
      }}
      {...listOrgHandlers}
    />
  )

  const selectedKey = resolvedSelected ? key(resolvedSelected) : undefined
  const selectedFileBatches = selectedKey ? pendingFileHandoffs[selectedKey] : undefined
  const selectedMemoryFiles = selectedKey ? selectSessionPendingFiles(pendingFileHandoffs, selectedKey) : undefined
  const fileHandoffCallbacks = createPendingFileHandoffCallbacks({
    updateStore: updatePendingFileHandoffs,
    getStore: () => pendingFileHandoffsRef.current,
    resolveDigests: resolveStagedFileDigests,
    reconcilePersistedDeletes: (book, ref) => {
      const svc = resolveDraftFilesService(platform)
      if (svc) void reconcilePendingDraftFileDeletes(svc, book, ref)
    },
  })

  useEffect(() => {
    if (effectiveCreating) void loadOverviewCreatePane()
    else if (resolvedSelected) void loadChatPane()
  }, [effectiveCreating, resolvedSelected])

  const sharedCatalogProps = {
    models,
    runtimeTargets,
    runtimeDefaultPolicies: catalog.runtimeDefaultPolicies,
    providerIcons,
  }

  const mainPane = (
    <main className='cx-chat-main'>
      {useHostColumns && ((narrow && showingDetail) || (!narrow && org.listCollapsed)) ? notices : null}
      <OverviewRightDockShell
        t={t}
        platform={platform}
        documents={documents}
        hostId={status.hostId}
        activeConversationId={!effectiveCreating && selectedKey ? selectedKey : null}
        activeSessionRef={!effectiveCreating ? resolvedSelected : undefined}
        activeSessionProjection={!effectiveCreating && resolvedSelected ? activeSessionProjection : undefined}
        activeDraftCwd={cwd}
        activeDraftModel={selectedModel?.ref}
        creating={effectiveCreating}
        narrow={narrow}
        listCollapsed={org.listCollapsed}
        onToggleListSidebar={() => (org.listCollapsed ? expandList() : collapseList())}
        sessions={chainIndex.sessions}
        {...sharedCatalogProps}
        org={chainIndex.org}
        uiReviewComments={uiReviewComments}
        canCreateAndSend={caps.includes('tasks.create') && caps.includes('turns.submit')}
        resolveSessionLink={effectiveResolveSessionLink}
        onOpenCreate={() => openCreate()}
        onSendCreate={create}
        onOpenSessionInMain={ref => activateSession(ref)}
        onUpdateSessionSummary={lifecycle.handleObservedChatSummary}
        onCreatedSideSession={summary =>
          setSessions(old => [summary, ...old.filter(v => key(v.ref) !== key(summary.ref))])}
        onLinkSideConversation={(childRef, parentKey, relation) =>
          mutateOrg(state => linkSideConversation(state, childRef, parentKey, relation))}
        {...lifecycle.sharedSessionHandlers}
        actionsRef={rightDockActionsRef}
      >
        {rightDock =>
          effectiveCreating
            ? (
              <Suspense fallback={<ChatPaneLoadingSkeleton />}>
                <LazyOverviewCreatePane
                  t={t}
                  platform={platform}
                  showExpandListButton={showExpandListButton}
                  listOpen={!showingDetail}
                  sessions={sessions}
                  {...sharedCatalogProps}
                  providerFilter={providerFilter}
                  setProviderFilter={setProviderFilter}
                  chosen={chosen}
                  setChosen={chooseModel}
                  selectedModel={selectedModel}
                  choices={choices}
                  setChoices={setChoices}
                  cwd={cwd}
                  setCwd={setCwd}
                  meshCwdByNode={meshCwdByNode}
                  onMeshCwdChange={updateMeshCwdForNode}
                  draft={createDraft}
                  onDraftChange={editCreateDraft}
                  quotes={createQuotes}
                  onQuotesChange={updateCreateQuotes}
                  fileReferences={createFileRefs}
                  onFileReferencesChange={setCreateFileRefs}
                  pendingReviewCommentCount={uiReviewComments.getItems(NEW_CHAT_REVIEW_CONVERSATION_KEY).length}
                  uiReviewComments={uiReviewComments.getChatBinding(NEW_CHAT_REVIEW_CONVERSATION_KEY)}
                  filesController={createFiles}
                  busy={busy}
                  pending={pending}
                  canCreateAndSend={caps.includes('tasks.create') && caps.includes('turns.submit')}
                  optimisticSession={optimisticCreate}
                  createError={createError}
                  failedAttempt={failedCreateAttempt}
                  pendingDraft={pending ? journal.current?.data.receipt?.draft : undefined}
                  pendingCreateMigrations={pendingCreateMigrations}
                  onDismissCreateError={() => {
                    setCreateError('')
                    setFailedCreateAttempt(undefined)
                  }}
                  onRefreshPendingCreation={() =>
                    void work(() => catalog.refresh(false, { forceRuntimeCatalog: true }))}
                  onAckPendingCreation={handleAckPendingCreation}
                  onOpenPendingMigration={handleOpenPendingMigration}
                  onExpandList={expandList}
                  onReturnToList={returnToList}
                  onSend={() => void create()}
                  rightDock={rightDock}
                />
              </Suspense>
            )
            : resolvedSelected
            ? (
              <Suspense fallback={<ChatPaneLoadingSkeleton label={t('chat.loading')} />}>
                <LazyChatPane
                  t={t}
                  key={key(resolvedSelected)}
                  target={resolvedSelected}
                  narrow={narrow}
                  listOpen={!showingDetail}
                  initialNotice={continuedNotice && continuedNotice.targetKey === selectedKey
                    ? continuedNotice.text
                    : undefined}
                  initialLiveTurn={recentLiveTurn?.targetKey === selectedKey ? recentLiveTurn : undefined}
                  initialMemoryFiles={selectedMemoryFiles}
                  pendingFileBatches={selectedFileBatches}
                  fileHandoffCallbacks={fileHandoffCallbacks}
                  externalSyncSeq={chatSyncSeq}
                  onBack={returnToList}
                  onExpandList={showExpandListButton ? expandList : undefined}
                  resolveSessionLink={effectiveResolveSessionLink}
                  org={chainIndex.org}
                  {...chatOrgHandlers}
                  archiveGuard={archiveGuardRef.current}
                  {...lifecycle.sharedSessionHandlers}
                  onContinuedSession={buildContinuedSessionHandler({
                    resolvedSelected,
                    observeContinuationLinks,
                    setSessions,
                    setRecentLiveTurn,
                    activateSession,
                  })}
                  onOpenLinkedSession={openLinkedSession}
                  onObserveContinuationLinks={observeContinuationLinks}
                  knownContinuationLinks={knownContinuationLinks}
                  onStartNewChatWithQuotes={startNewChatWithQuotes}
                  updateSummary={lifecycle.handleObservedChatSummary}
                  onLiveProjectionChange={(ref, projection) => {
                    setActiveSessionProjection(
                      prev => (projection ?? (prev && key(prev.ref) === key(ref) ? undefined : prev)),
                    )
                    if (projection) lifecycle.handleObservedChatSummary(projection)
                  }}
                  catalogSessions={sessions}
                  {...sharedCatalogProps}
                  platform={platform}
                  documents={documents}
                  rightDock={rightDock}
                  uiReviewComments={selectedKey ? uiReviewComments.getChatBinding(selectedKey) : undefined}
                />
              </Suspense>
            )
            : (
              <OverviewEmptyPane
                t={t}
                showExpandListButton={narrow ? true : showExpandListButton}
                unavailable={status.mode === 'unavailable'}
                catalogLoaded={catalog.catalogLoaded}
                hasSessions={sessions.length > 0}
                canCreate={canCreate}
                busy={busy}
                onExpandList={narrow ? returnToList : expandList}
                onOpenCreate={() => openCreate()}
              />
            )}
      </OverviewRightDockShell>
    </main>
  )

  return (
    <>
      <OverviewWorkspaceLayout
        t={t}
        embedded={embedded}
        narrow={narrow}
        showingDetail={showingDetail}
        listCollapsed={org.listCollapsed}
        useHostColumns={useHostColumns}
        notices={notices}
        HostWorkspaceColumns={HostWorkspaceColumns}
        middlePane={middlePane}
        mainPane={mainPane}
        onReturnToList={returnToList}
        onShowDetailMobile={() => setMobileList(false)}
        onNarrowModeChange={setNarrow}
        onMiddleCollapsedChange={collapsed => mutateOrg(state => setListCollapsed(state, collapsed))}
      />
      <SideArchiveDialog
        t={t}
        pending={lifecycle.pendingSideArchive}
        org={org}
        busy={busy}
        onClose={lifecycle.closePendingSideArchive}
        onConfirmAll={lifecycle.confirmSideArchiveAll}
        onConfirmMainOnly={lifecycle.confirmSideArchiveMainOnly}
      />
    </>
  )
}
