import { type Copy, diagnostic } from './locales.js'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import {
  type ConversationRoute,
  type ConversationView,
  conversationViewKey,
  initialRouteViewState,
  transitionRouteViewState,
} from './conversation-route.js'
import { isGuestReadOnlyPrincipal, readSessionPrincipal } from './session-principal.js'
import { buildLiveTurnHandoff, type InitialLiveTurnHandoff } from './chat-pane-types.js'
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
import {
  ArchivedMutationTracker,
  filterLocallyArchivedSessions,
  mergeSessionLists,
  projectionToSummary,
} from './archived-sessions.js'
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
  createGroup,
  deleteGroup,
  emptyOrganizationState,
  hasNativeBucketMetadata,
  moveSession,
  moveSessionByDelta,
  type OrganizationState,
  renameGroup,
  setAllSectionsCollapsed,
  setGroupMode,
  setListCollapsed,
  setSessionCustomTitle,
  setSessionGroup,
  setSessionTags,
  toggleSectionCollapsed,
  toggleSessionPin,
} from './organization.js'
import type { OrganizationStore } from './organization-store.js'
import {
  buildLinkedChainIndex,
  extractLinkedEdgesFromSession,
  type LinkedContinuationEdge,
  mergeKnownLinkedEdges,
  resolveLinkedChainHead,
} from './continuation-chain.js'
import { writeCachedCatalogSnapshot } from './session-cache.js'
import { useOverviewCatalog } from './use-overview-catalog.js'
import { useOverviewStartup } from './use-overview-startup.js'
import { ConversationList } from './conversation-list.js'
import { ackPendingCreationReceipt, CreationNotices, reconcileCreateFileMigration } from './creation-notices.js'
import {
  buildSidebarOptimisticOverlay,
  executeOptimisticCreate,
  type FailedCreateAttempt,
  isOptimisticSessionRef,
  type OptimisticCreateSession,
} from './optimistic-create-state.js'
import { resolveCreateHydrationDefaults } from './create-hydration.js'
import { OverviewEmptyPane } from './overview-empty-pane.js'
import { OverviewRightDockShell } from './overview-right-dock-shell.js'
import { OverviewWorkspaceLayout } from './overview-workspace-layout.js'
import { useProviderIcons, useWebChatHeaderBridge } from './overview-header-bridge.js'
import { useOverviewSearch } from './overview-search.js'
import { buildOverviewChatOrgHandlers, useOverviewSessionLifecycle } from './overview-session-lifecycle.js'
import {
  type CreateChatIntent,
  normalizeCreateChatIntent,
  resolveWorkspaceIntentSelection,
} from './sidebar-group-actions.js'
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
  const [choices, setChoices] = useState(defaults)
  const [providerFilter, setProviderFilter] = useState('')
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [moreMenuToggleSeq, setMoreMenuToggleSeq] = useState(0)
  const [chatSyncSeq, setChatSyncSeq] = useState(0)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [pending, setPending] = useState(false)
  const [createError, setCreateError] = useState('')
  const [failedCreateAttempt, setFailedCreateAttempt] = useState<FailedCreateAttempt>()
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
    createIntentRef = useRef<CreateChatIntent | undefined>(undefined)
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
    if (route.view.kind !== 'create' && optimisticCreate) setOptimisticCreate(undefined)
  }

  const pendingFileHandoffsRef = useRef<PendingFileHandoffStore>({})
  const updatePendingFileHandoffs = (fn: (cur: PendingFileHandoffStore) => PendingFileHandoffStore) => {
    const next = fn(pendingFileHandoffsRef.current)
    pendingFileHandoffsRef.current = next
    if (live.current) setPendingFileHandoffs(next)
  }
  const latestSnapshot = {
    chosen,
    cwd,
    creating,
    createDraft,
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
    void route.navigate(next).catch(err => {
      if (live.current) setError(diagnostic(err, t))
    })
    return true
  }
  const returnToList = () => {
    userInteractedRef.current = true
    if (!navigateTo({ kind: 'list' })) setMobileList(true)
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

  const hydrateCreateMode = (replaceDraftFromJournal: boolean) => {
    persistViewState({ activeView: 'create' })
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
    setCreateDraft(next)
    if (journal.current) {
      void journal.current.saveDraft(next).catch(e => {
        if (live.current) setError(diagnostic(e, t))
      })
    }
  }

  const create = () => {
    setCreateError('')
    setFailedCreateAttempt(undefined)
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
        choices,
        createDraft,
        createQuotes,
        createFileRefs,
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
      chosen: latestRef.current.chosen,
    })
    if (ws.cwd !== undefined) {
      latestRef.current = { ...latestRef.current, cwd: ws.cwd }
      setCwd(ws.cwd)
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
    setCreateQuotes(quotes)
    setCreateDraft(cur => ({ ...cur, text: hydrateInlineQuoteTokens(cur.text, quotes).text }))
    openCreate()
  }

  const lifecycle = useOverviewSessionLifecycle({
    t,
    platform,
    caps,
    org,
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

  const showingDetail = !mobileList && (creating || !!selected)
  const HostWorkspaceColumns = resolveWorkspaceColumns()
  const useHostColumns = HostWorkspaceColumns !== undefined
  const useHostHeaderActions = embedded && hasHostHeaderActions && useHostColumns && headerBridge !== undefined
  const showExpandListButton = !narrow && org.listCollapsed
  const expandList = () => mutateOrg(state => setListCollapsed(state, false))
  const collapseList = () => mutateOrg(state => setListCollapsed(state, true))
  const canCreate = caps.includes('tasks.create')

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

  const handleAckPendingCreation = () =>
    void work(() =>
      ackPendingCreationReceipt({
        documents,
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
          if (navigateTo({ kind: 'create' })) return
          createMode(true)
          setMobileList(false)
        },
        onClearedPending: () => {
          setPending(false)
          setCreateError('')
          setFailedCreateAttempt(undefined)
        },
      })
    )

  const handleOpenPendingMigration = (migration: PendingCreateFileMigrationRecord) =>
    void work(() =>
      reconcileCreateFileMigration({
        platform,
        migration,
        getJournal: () => journal.current,
        live: () => live.current,
        onRecoveredSession: destination => activateSession(destination),
        onDetachMovedCreateFiles: ids => createFiles.detachLocalFiles(ids),
        onUpdatePendingCreateMigrations: setPendingCreateMigrations,
      })
    )

  const findSessionSummary = (ref: Ref) => effectiveSessions.find(s => key(s.ref) === key(ref))
  const chatOrgHandlers = buildOverviewChatOrgHandlers({
    findSessionSummary,
    getInheritedPinnedHeadKeys: () => chainIndexRef.current.inheritedPinnedHeadKeys,
    getInheritedGroupHeadKeys: () => chainIndexRef.current.inheritedGroupHeadKeys,
    mutateOrg,
  })
  const sidebarOverlay = buildSidebarOptimisticOverlay({
    optimistic: optimisticCreate,
    sessions: chainIndex.sessions,
    org: chainIndex.org,
    selected: resolvedSelected,
    creating,
  })

  const middlePane = (
    <ConversationList
      t={t}
      notices={useHostColumns && (!narrow || !showingDetail) ? notices : null}
      sessions={sidebarOverlay.sessions}
      activeSessionProjection={!creating && resolvedSelected ? activeSessionProjection : undefined}
      archivedCatalogSessions={catalog.archivedCatalogSessions}
      nativeGroups={catalog.nativeGroups}
      nativeProjects={catalog.nativeProjects}
      ungroupedCount={catalog.ungroupedCount}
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
      loadingSections={catalog.loadingSections}
      exhaustedSections={catalog.exhaustedSections}
      unavailable={status.mode === 'unavailable'}
      hasMore={!!catalog.cursor && !search.filter.trim()}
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
      onClearLoadMoreFailure={catalog.clearFailedMoreCursor}
      onRefreshList={() => void work(() => catalog.refresh(false, { forceRuntimeCatalog: true }))}
      onOpenCreate={openCreate}
      onSelectSession={ref => {
        if (isOptimisticSessionRef(ref)) return
        setOptimisticCreate(undefined)
        activateSession(ref)
      }}
      resolveSessionLink={effectiveResolveSessionLink}
      onArchiveOrRestore={lifecycle.archiveOrRestoreFromList}
      onRenameSessionNative={lifecycle.renameSessionFromList}
      onForkSession={lifecycle.forkSessionFromList}
      onDeleteSession={lifecycle.deleteSessionFromList}
      onSetSessionCustomTitle={(ref, title) => mutateOrg(state => setSessionCustomTitle(state, ref, title))}
      onMenuError={err => {
        if (live.current) setError(diagnostic(err, t))
      }}
      onGroupModeChange={mode => mutateOrg(state => setGroupMode(state, mode))}
      onCreateGroup={name => mutateOrg(state => createGroup(state, name).state)}
      onCreateGroupAndMove={(name, ref) =>
        mutateOrg(state => {
          const created = createGroup(state, name)
          const hasNative = (() => {
            const matched = findSessionSummary(ref)
            return matched ? hasNativeBucketMetadata(matched) : false
          })()
          return created.group ? setSessionGroup(created.state, ref, created.group.id, hasNative) : created.state
        })}
      onRenameGroup={(groupId, name) => mutateOrg(state => renameGroup(state, groupId, name))}
      onDeleteGroup={groupId => mutateOrg(state => deleteGroup(state, groupId))}
      onToggleSectionCollapsed={sectionId => mutateOrg(state => toggleSectionCollapsed(state, sectionId))}
      onSetAllSectionsCollapsed={(ids, collapsed) => mutateOrg(state => setAllSectionsCollapsed(state, ids, collapsed))}
      onTogglePin={(ref, nativePinned) =>
        mutateOrg(state =>
          toggleSessionPin(state, ref, nativePinned || chainIndexRef.current.inheritedPinnedHeadKeys.has(key(ref)))
        )}
      onSetSessionGroup={(ref, groupId, hasNativeBucket) =>
        mutateOrg(state =>
          setSessionGroup(
            state,
            ref,
            groupId,
            hasNativeBucket || chainIndexRef.current.inheritedGroupHeadKeys.has(key(ref)),
          )
        )}
      onSetSessionTags={(ref, tags) => mutateOrg(state => setSessionTags(state, ref, tags))}
      onMoveSession={input => mutateOrg(state => moveSession(state, { ...input, mode: state.groupMode }))}
      onMoveSessionByDelta={input => mutateOrg(state => moveSessionByDelta(state, input))}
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
    if (creating) void loadOverviewCreatePane()
    else if (resolvedSelected) void loadChatPane()
  }, [creating, resolvedSelected])

  const mainPane = (
    <main className='cx-chat-main'>
      {useHostColumns && ((narrow && showingDetail) || (!narrow && org.listCollapsed)) ? notices : null}
      <OverviewRightDockShell
        t={t}
        platform={platform}
        hostId={status.hostId}
        activeConversationId={!creating && selectedKey ? selectedKey : null}
        activeSessionRef={!creating ? resolvedSelected : undefined}
        creating={creating}
        narrow={narrow}
        sessions={chainIndex.sessions}
        models={models}
        runtimeTargets={runtimeTargets}
        org={chainIndex.org}
        providerIcons={providerIcons}
        createDraft={createDraft}
        createQuotes={createQuotes}
        createFiles={createFiles}
        canCreateAndSend={caps.includes('tasks.create') && caps.includes('turns.submit')}
        onEditCreateDraft={editCreateDraft}
        onSetCreateQuotes={setCreateQuotes}
        onOpenCreate={() => openCreate()}
        onSendCreate={create}
        onOpenSessionInMain={ref => activateSession(ref)}
      >
        {rightDock =>
          creating
            ? (
              <Suspense fallback={<ChatPaneLoadingSkeleton />}>
                <LazyOverviewCreatePane
                  t={t}
                  platform={platform}
                  showExpandListButton={showExpandListButton}
                  models={models}
                  sessions={sessions}
                  runtimeTargets={runtimeTargets}
                  runtimeDefaultPolicies={catalog.runtimeDefaultPolicies}
                  providerIcons={providerIcons}
                  providerFilter={providerFilter}
                  setProviderFilter={setProviderFilter}
                  chosen={chosen}
                  setChosen={chooseModel}
                  selectedModel={selectedModel}
                  choices={choices}
                  setChoices={setChoices}
                  cwd={cwd}
                  setCwd={setCwd}
                  draft={createDraft}
                  onDraftChange={editCreateDraft}
                  quotes={createQuotes}
                  onQuotesChange={setCreateQuotes}
                  fileReferences={createFileRefs}
                  onFileReferencesChange={setCreateFileRefs}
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
                  onArchiveSession={chat =>
                    lifecycle.executeTwoPhaseArchiveOrRestore(projectionToSummary(chat), 'archive')}
                  onRestoreSession={chat =>
                    lifecycle.executeTwoPhaseArchiveOrRestore(projectionToSummary(chat), 'restore')}
                  onForkedSession={lifecycle.handleForkedSession}
                  onDeletedSession={lifecycle.handleDeletedSession}
                  onContinuedSession={(destination, notice) => {
                    const summary = projectionToSummary(destination)
                    const discovered = [
                      ...extractLinkedEdgesFromSession(destination),
                      ...(resolvedSelected && key(resolvedSelected) !== key(destination.ref)
                        ? [{
                          source: normalizeSessionRef(resolvedSelected),
                          destination: normalizeSessionRef(destination.ref),
                        }]
                        : []),
                    ]
                    observeContinuationLinks(discovered)
                    setSessions(old => [summary, ...old.filter(v => key(v.ref) !== key(summary.ref))])
                    if (notice === undefined) {
                      setRecentLiveTurn(
                        buildLiveTurnHandoff(key(destination.ref), {
                          baselineTurnCount: destination.turns.length,
                          initialProjection: destination,
                        }),
                      )
                    }
                    activateSession(destination.ref, notice)
                  }}
                  onOpenLinkedSession={openLinkedSession}
                  onObserveContinuationLinks={observeContinuationLinks}
                  knownContinuationLinks={knownContinuationLinks}
                  onStartNewChatWithQuotes={startNewChatWithQuotes}
                  updateSummary={lifecycle.handleObservedChatSummary}
                  onLiveProjectionChange={(ref, projection) => {
                    setActiveSessionProjection(prev => {
                      if (projection) return projection
                      return prev && key(prev.ref) === key(ref) ? undefined : prev
                    })
                    if (projection) lifecycle.handleObservedChatSummary(projection)
                  }}
                  models={models}
                  catalogSessions={sessions}
                  runtimeTargets={runtimeTargets}
                  runtimeDefaultPolicies={catalog.runtimeDefaultPolicies}
                  providerIcons={providerIcons}
                  platform={platform}
                  documents={documents}
                  rightDock={rightDock}
                />
              </Suspense>
            )
            : (
              <OverviewEmptyPane
                t={t}
                showExpandListButton={showExpandListButton}
                unavailable={status.mode === 'unavailable'}
                catalogLoaded={catalog.catalogLoaded}
                hasSessions={sessions.length > 0}
                canCreate={canCreate}
                busy={busy}
                onExpandList={expandList}
                onOpenCreate={() => openCreate()}
              />
            )}
      </OverviewRightDockShell>
    </main>
  )

  return (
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
  )
}
