import { type Copy, diagnostic } from './locales.js'
import { pushToast } from './toast-notifications.js'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { GuestReadOnlyOverviewPage } from './overview-lazy-panes.js'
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
import { resolveSplitWorkbench, resolveWorkspaceColumns, type WebChatHeaderBridge } from './host-workspace.js'
import { WORKBENCH_CREATE_PREFIX } from './conversations-workbench-model.js'
import { OverviewSplitWorkbench } from './overview-split-workbench.js'
import { useConversationsWorkbench } from './use-conversations-workbench.js'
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
import { CreationNotices } from './creation-notices.js'
import {
  buildOverviewComposerUpdaters,
  buildOverviewPendingHandlers,
  createOverviewCreateSubmit,
  createOverviewOpenCreate,
} from './overview-pending-wiring.js'
import {
  buildSidebarOptimisticOverlay,
  type FailedCreateAttempt,
  isOptimisticSessionRef,
} from './optimistic-create-state.js'
import { useOptimisticConversations } from './use-optimistic-conversations.js'
import { resolveCreateHydrationDefaults } from './create-hydration.js'
import { OverviewWorkspaceLayout } from './overview-workspace-layout.js'
import { type OverviewRightDockActionsHandle } from './overview-right-dock-shell.js'
const LazySideArchiveDialog = lazy(async () => ({
  default: (await import('./side-archive-dialog.js')).SideArchiveDialog,
}))
import { linkSideConversation } from './side-conversation-relations.js'
import { useProviderIcons, useWebChatHeaderBridge } from './overview-header-bridge.js'
import { useOverviewSearch } from './overview-search.js'
import {
  buildContinuedSessionHandler,
  buildOverviewChatOrgHandlers,
  buildOverviewListOrgHandlers,
  useOverviewSessionLifecycle,
} from './overview-session-lifecycle.js'
import type { CreateChatIntent } from './sidebar-group-actions.js'
import { NEW_CHAT_REVIEW_CONVERSATION_KEY } from './ui-review-comments.js'
import { useUiReviewComments } from './use-ui-review-comments.js'
import './conversation.css'
import './conversation-list.css'
import './sidebar-section-drag.css'
import './conversation-menus.css'
import './mesh-peer.css'

import { loadChatPane, loadOptimisticCreateChatPane, loadOverviewCreatePane } from './overview-lazy-panes.js'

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
  const [archivedOpen, setArchivedOpen] = useState(false),
    [moreMenuToggleSeq, setMoreMenuToggleSeq] = useState(0),
    [focusViewToggleSeq, setFocusViewToggleSeq] = useState(0)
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

  const workbenchRef = useRef<
    {
      replaceSessionKey: (oldKey: string, newKey: string) => void
      pruneSessions: (removedKeys: ReadonlySet<string>) => void
    } | null
  >(null)
  const optimistic = useOptimisticConversations({
    t,
    platform,
    hostId: status.hostId,
    caps,
    models,
    runtimeTargets,
    providerIcons,
    getJournal: () => journal.current,
    getSelectedRef: () => latestRef.current.selected,
    isCreatingView: () => latestRef.current.creating,
    isLive: () => live.current,
    setSessions,
    mutateOrg,
    updatePendingFileHandoffs,
    setPendingCreateMigrations,
    setRecentLiveTurn,
    refreshCatalog: () => catalog.refresh(false, { forceRuntimeCatalog: true }),
    select,
    createMode,
    setMobileList,
    activateSession,
    onPromoteSessionKey: (tempRef, realRef) => workbenchRef.current?.replaceSessionKey(key(tempRef), key(realRef)),
    onDiscardSessionKey: tempRef => workbenchRef.current?.pruneSessions(new Set([key(tempRef)])),
    userInteractedRef,
  })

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
    onMigrateLegacyReceipt: book => optimistic.migrateLegacyReceipt(book, latestRef.current.models),
    setCreateDraft,
    setCwd,
    select,
    createMode,
    setMobileList,
    persistViewState,
  })

  const { editCreateDraft, updateCreateQuotes, updateMeshCwdForNode } = buildOverviewComposerUpdaters({
    t,
    latestRef,
    journalRef: journal,
    liveRef: live,
    setCreateDraft,
    setCreateQuotes,
    setMeshCwdByNode,
    setError,
  })
  const resetCreateErrors = () => {
    setCreateError('')
    setFailedCreateAttempt(undefined)
  }
  const create = createOverviewCreateSubmit({
    t,
    selectedModel,
    chosen,
    cwd,
    meshCwdByNode: latestRef.current.meshCwdByNode,
    choices,
    getLatestCreateDraft: () => latestRef.current.createDraft,
    getLatestCreateQuotes: () => latestRef.current.createQuotes,
    createFileRefs,
    uiReviewComments,
    createFiles,
    pendingCreateMigrations,
    createIntentRef,
    journalRef: journal,
    resetCreateErrors,
    setCreateError,
    onCreateError,
    clearDraftState: () => {
      setCreateDraft({ text: '', note: '' })
      setCreateQuotes([])
      setCreateFileRefs([])
    },
    startCreate: optimistic.startCreate,
  })

  const openCreate = createOverviewOpenCreate({
    userInteractedRef,
    createIntentRef,
    latestRef,
    setCwd,
    updateMeshCwdForNode,
    setProviderFilter,
    chooseModel,
    clearPendingSelected: optimistic.clearPendingSelected,
    select,
    createMode,
    setMobileList,
    navigateToCreate: () => navigateTo({ kind: 'create' }),
    hydrateCreateMode,
  })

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
  const HostSplitWorkbench = resolveSplitWorkbench()
  const useHostColumns = HostWorkspaceColumns !== undefined
  const useHostHeaderActions = embedded && hasHostHeaderActions && useHostColumns && headerBridge !== undefined
  const showExpandListButton = !narrow && org.listCollapsed
  const expandList = () => mutateOrg(state => setListCollapsed(state, false))
  const collapseList = () => mutateOrg(state => setListCollapsed(state, true))

  const selectedKey = resolvedSelected ? key(resolvedSelected) : undefined
  const workbench = useConversationsWorkbench({
    hostId: status.hostId,
    initialItemKey: !effectiveCreating && selectedKey ? selectedKey : WORKBENCH_CREATE_PREFIX,
    enabled: Boolean(HostSplitWorkbench) && !narrow,
    onFocusedSessionChange: nextKey => {
      if (!nextKey) return
      const optMatch = optimistic.optimisticSessions.find(item => key(item.tempRef) === nextKey)
      if (optMatch) {
        optimistic.selectOptimistic(optMatch.tempRef)
        return
      }
      const matched = latestRef.current.sessions.find(s => key(s.ref) === nextKey)
      if (matched) {
        activateSession(matched.ref)
        return
      }
      const sep = nextKey.indexOf('::')
      if (sep > 0) activateSession({ providerId: nextKey.slice(0, sep), remoteSessionId: nextKey.slice(sep + 2) })
    },
    onFocusedCreateChange: () => {
      openCreate()
    },
  })
  workbenchRef.current = workbench
  const focusedRouteKey = !effectiveCreating && selectedKey ? selectedKey : WORKBENCH_CREATE_PREFIX
  useEffect(() => {
    workbench.syncExternalFocus(focusedRouteKey)
  }, [focusedRouteKey])
  useEffect(() => {
    const archivedKeys = new Set(Object.keys(org.archivedSessions))
    if (archivedKeys.size > 0) workbench.pruneSessions(archivedKeys)
  }, [org.archivedSessions])

  useWebChatHeaderBridge({
    enabled: useHostHeaderActions,
    headerBridge,
    canCreate,
    busy,
    toggleSearch: search.toggleHeaderSearch,
    toggleFocusView: () => setFocusViewToggleSeq(seq => seq + 1),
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

  const { handleAckPendingCreation, handleOpenPendingMigration } = buildOverviewPendingHandlers({
    platform,
    documents,
    work,
    journalRef: journal,
    refresh: () => catalog.refresh(),
    liveRef: live,
    userInteractedRef,
    resetCreateErrors,
    activateSession,
    setCreateDraft,
    navigateToCreate: () => navigateTo({ kind: 'create' }),
    createMode,
    setMobileList,
    setPending,
    createFiles,
    setPendingCreateMigrations,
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
    optimisticSessions: optimistic.optimisticSessions,
    sessions: chainIndex.sessions,
    org: chainIndex.org,
    selected: resolvedSelected,
    creating: effectiveCreating && (!narrow || showingDetail),
  })
  const activeOptimistic = !effectiveCreating ? optimistic.findByRef(resolvedSelected) : undefined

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
      openSessionKeys={workbench.openSessionKeys}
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
      focusViewToggleSeq={focusViewToggleSeq}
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
        if (isOptimisticSessionRef(ref)) {
          createIntentRef.current = undefined
          workbench.selectSession(ref)
          optimistic.selectOptimistic(ref)
          return
        }
        optimistic.clearPendingSelected()
        workbench.selectSession(ref)
        activateSession(ref)
      }}
      onOpenInRightDock={session => rightDockActionsRef.current.openSessionInRightDock?.(session)}
      onOpenInSplit={HostSplitWorkbench && !narrow && !workbench.workbenchNarrow
        ? (session, zone = 'right') => {
          workbench.selectSession(session.ref, { split: true, splitZone: zone })
          if (isOptimisticSessionRef(session.ref)) optimistic.selectOptimistic(session.ref)
          else {
            optimistic.clearPendingSelected()
            activateSession(session.ref)
          }
        }
        : undefined}
      onWorkbenchExternalDragMove={HostSplitWorkbench && !narrow && !workbench.workbenchNarrow
        ? workbench.setExternalDrag
        : undefined}
      onWorkbenchExternalDragCommit={HostSplitWorkbench && !narrow && !workbench.workbenchNarrow
        ? input => {
          const committed = workbench.commitExternalDrag(input)
          if (committed) {
            if (isOptimisticSessionRef(input.session.ref)) optimistic.selectOptimistic(input.session.ref)
            else {
              optimistic.clearPendingSelected()
              activateSession(input.session.ref)
            }
          }
          return committed
        }
        : undefined}
      resolveSessionLink={effectiveResolveSessionLink}
      onArchiveOrRestore={lifecycle.archiveOrRestoreFromList}
      onBatchArchiveSessions={lifecycle.batchArchiveFromList}
      onRenameSessionNative={lifecycle.renameSessionFromList}
      onForkSession={lifecycle.forkSessionFromList}
      onDeleteSession={session =>
        isOptimisticSessionRef(session.ref)
          ? Promise.resolve(optimistic.discardOptimisticByRef(session.ref))
          : lifecycle.deleteSessionFromList(session)}
      onCopySessionMarkdown={s =>
        lifecycle.copySessionMarkdownFromList(
          s,
          activeSessionProjection,
          chainIndex.org.sessions[key(s.ref)]?.customTitle,
        )}
      onMenuFeedback={message => void pushToast({ tone: 'info', message })}
      onMenuError={err => void (live.current && setError(diagnostic(err, t)))}
      {...listOrgHandlers}
    />
  )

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
    if (effectiveCreating) {
      void loadOverviewCreatePane()
      void loadOptimisticCreateChatPane()
    } else if (resolvedSelected && !isOptimisticSessionRef(resolvedSelected)) {
      void loadChatPane()
    }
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
      <OverviewSplitWorkbench
        t={t}
        platform={platform}
        documents={documents}
        hostId={status.hostId}
        HostSplitWorkbench={HostSplitWorkbench}
        layout={workbench.layout}
        onLayoutChange={workbench.setLayout}
        externalDrag={workbench.externalDrag}
        onWorkbenchNarrowChange={workbench.setWorkbenchNarrow}
        narrow={narrow}
        showingDetail={showingDetail}
        listCollapsed={org.listCollapsed}
        showExpandListButton={showExpandListButton}
        unavailable={status.mode === 'unavailable'}
        catalogLoaded={catalog.catalogLoaded}
        canCreate={canCreate}
        canCreateAndSend={caps.includes('tasks.create') && caps.includes('turns.submit')}
        busy={busy}
        pending={pending}
        sessions={chainIndex.sessions}
        {...sharedCatalogProps}
        org={chainIndex.org}
        uiReviewComments={uiReviewComments}
        archiveGuard={archiveGuardRef.current}
        activeSessionProjection={!effectiveCreating && resolvedSelected ? activeSessionProjection : undefined}
        onActiveSessionProjectionChange={(ref, projection) => {
          setActiveSessionProjection(
            prev => (projection ?? (prev && key(prev.ref) === key(ref) ? undefined : prev)),
          )
          if (projection) lifecycle.handleObservedChatSummary(projection)
        }}
        continuedNotice={continuedNotice}
        recentLiveTurn={recentLiveTurn}
        pendingFileHandoffs={pendingFileHandoffs}
        fileHandoffCallbacks={fileHandoffCallbacks}
        chatSyncSeq={chatSyncSeq}
        resolveSessionLink={effectiveResolveSessionLink}
        chatOrgHandlers={chatOrgHandlers}
        sharedSessionHandlers={lifecycle.sharedSessionHandlers}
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
        onUpdateSessionSummary={lifecycle.handleObservedChatSummary}
        onCreatedSideSession={summary =>
          setSessions(old => [summary, ...old.filter(v => key(v.ref) !== key(summary.ref))])}
        onLinkSideConversation={(childRef, parentKey, relation) =>
          mutateOrg(state => linkSideConversation(state, childRef, parentKey, relation))}
        onExpandList={expandList}
        onCollapseList={collapseList}
        onReturnToList={returnToList}
        onOpenCreate={() => openCreate()}
        onSendCreate={create}
        onOpenSessionInMain={ref => activateSession(ref)}
        rightDockActionsRef={rightDockActionsRef}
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
        createDraft={createDraft}
        onCreateDraftChange={editCreateDraft}
        createQuotes={createQuotes}
        onCreateQuotesChange={updateCreateQuotes}
        createFileRefs={createFileRefs}
        onCreateFileRefsChange={setCreateFileRefs}
        createFiles={createFiles}
        optimisticSessions={optimistic.optimisticSessions}
        getOptimisticPaneProps={optimistic.paneProps}
        createError={createError}
        failedCreateAttempt={failedCreateAttempt}
        pendingDraft={pending ? journal.current?.data.receipt?.draft : undefined}
        pendingCreateMigrations={pendingCreateMigrations}
        onDismissCreateError={resetCreateErrors}
        onRefreshPendingCreation={() => void work(() => catalog.refresh(false, { forceRuntimeCatalog: true }))}
        onAckPendingCreation={handleAckPendingCreation}
        onOpenPendingMigration={handleOpenPendingMigration}
        fallbackSelectedRef={resolvedSelected}
        fallbackCreating={effectiveCreating}
      />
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
      {lifecycle.pendingSideArchive && (
        <Suspense fallback={null}>
          <LazySideArchiveDialog
            t={t}
            pending={lifecycle.pendingSideArchive}
            org={org}
            busy={busy}
            onClose={lifecycle.closePendingSideArchive}
            onConfirmAll={lifecycle.confirmSideArchiveAll}
            onConfirmMainOnly={lifecycle.confirmSideArchiveMainOnly}
          />
        </Suspense>
      )}
    </>
  )
}
