import { type Copy, diagnostic } from './locales.js'
import { useEffect, useRef, useState } from 'cordisx/react'
import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform } from 'cordisx/contracts'
import {
  type ConversationRoute,
  type ConversationView,
  conversationViewKey,
  initialRouteViewState,
  shouldApplyStartupRestore,
  transitionRouteViewState,
} from './conversation-route.js'
import { ChatPane } from './chat-pane.js'
import { buildLiveTurnHandoff, type InitialLiveTurnHandoff } from './chat-pane-types.js'
import { readInBackground } from './background-read.js'
import {
  type Draft,
  key,
  normalizeSessionRef,
  Notebook,
  type PendingCreateFileMigrationRecord,
  readPendingCreateFileMigrations,
  type Ref,
  resolveRestoredSelection,
  sameDraft,
  type ViewMode,
} from './session.js'
import { creationSettings, defaults } from './create-settings.js'
import { modelSelectionKey } from './create-composer.js'
import { createFirstMessage } from './create-first-message.js'
import {
  CREATE_DRAFT_FILE_SCOPE,
  finalizeCreateDraftFileMigration,
  hasBlockedCreateMigrationFiles,
  reconcilePendingDraftFileDeletes,
  resolveDraftFilesService,
  resolveStagedFileDigests,
} from './draft-files-client.js'
import { useComposerFiles } from './use-composer-files.js'
import {
  appendPendingFileHandoff,
  createPendingFileHandoffCallbacks,
  type PendingFileHandoffStore,
  selectSessionPendingFiles,
} from './file-handoff-store.js'
import { findTargetForModel, pickInitialLocalCwd, resolveCreateWorkspace } from './runtime-targets.js'
import { composeCreateDraft, hydrateInlineQuoteTokens, type QuoteChip } from './use-composer-quotes.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'
import { ArchivedMutationTracker, mergeSessionLists, projectionToSummary } from './archived-sessions.js'
import type { ModelProvidersFacade } from './brand-icons.js'
import { resolveWorkspaceColumns, type WebChatHeaderBridge } from './host-workspace.js'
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
import { OrganizationStore } from './organization-store.js'
import { areJsonValuesEqual, writeCachedCatalogSnapshot } from './session-cache.js'
import { useOverviewCatalog } from './use-overview-catalog.js'
import { ConversationList } from './conversation-list.js'
import { CreationNotices } from './creation-notices.js'
import { OverviewCreatePane, resolveCreateHydrationDefaults } from './overview-create-pane.js'
import { OverviewEmptyPane } from './overview-empty-pane.js'
import { OverviewWorkspaceLayout } from './overview-workspace-layout.js'
import { useProviderIcons, useWebChatHeaderBridge } from './overview-header-bridge.js'
import { useOverviewSearch } from './overview-search.js'
import { useOverviewSessionLifecycle } from './overview-session-lifecycle.js'
import { isCloudRuntimeTarget } from './workspace-picker-model.js'
import './conversation.css'
import './conversation-list.css'
import './conversation-menus.css'
import './composer.css'
import './composer-settings.css'
import './message-history.css'
import './session-timeline.css'
import './message-interactions.css'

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
}

export function OverviewPage({
  t,
  platform,
  documents,
  embedded = false,
  modelProviders,
  hasHostHeaderActions = false,
  headerBridge,
  route,
  resolveSessionLink,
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
  const [pendingCreateMigrations, setPendingCreateMigrations] = useState<readonly PendingCreateFileMigrationRecord[]>(
    [],
  )

  const lock = useRef(false),
    live = useRef(true),
    chosenRef = useRef(chosen),
    journal = useRef<Notebook | undefined>(undefined),
    orgStoreRef = useRef<OrganizationStore | undefined>(undefined),
    pendingOrgEditsRef = useRef<Array<(state: OrganizationState) => OrganizationState>>([]),
    archiveGuardRef = useRef<ArchivedMutationTracker>(new ArchivedMutationTracker())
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

  const mutateOrg = (edit: (state: OrganizationState) => OrganizationState) => {
    const store = orgStoreRef.current
    setOrg(current => {
      const updated = edit(current)
      writeCachedCatalogSnapshot(status.hostId, { org: updated })
      return updated
    })
    if (!store) {
      pendingOrgEditsRef.current.push(edit)
      return
    }
    persistOrgEdit(store, edit)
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

  const selectedModel = models.find(m => modelSelectionKey(m) === chosen)
    ?? models.find(m => JSON.stringify(m.ref) === chosen)
  const routeKey = conversationViewKey(route?.view)
  const initialView = initialRouteViewState(route?.view)
  const [syncedRouteKey, setSyncedRouteKey] = useState(routeKey)
  const [selected, select] = useState<Ref | undefined>(initialView.selected),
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

  const pendingFileHandoffsRef = useRef<PendingFileHandoffStore>({})
  const updatePendingFileHandoffs = (fn: (cur: PendingFileHandoffStore) => PendingFileHandoffStore) => {
    const next = fn(pendingFileHandoffsRef.current)
    pendingFileHandoffsRef.current = next
    if (live.current) setPendingFileHandoffs(next)
  }
  const latestRef = useRef({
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
  })
  latestRef.current = {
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
    userInteractedRef.current = true
    setContinuedNotice(notice === undefined ? undefined : { targetKey: key(ref), text: notice })
    if (navigateTo({ kind: 'session', ref })) return
    select(ref)
    persistViewState({ selectedSession: ref, activeView: 'session' })
    createMode(false)
    setMobileList(false)
  }

  const openLinkedSession = async (peerRef: Ref) => {
    userInteractedRef.current = true
    if (route) {
      await route.navigate({ kind: 'session', ref: peerRef })
      if (live.current) setContinuedNotice(undefined)
      return
    }
    setContinuedNotice(undefined)
    select(peerRef)
    persistViewState({ selectedSession: peerRef, activeView: 'session' })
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
      const targetKey = key(route.view.ref)
      setContinuedNotice(current => (current?.targetKey === targetKey ? current : undefined))
      persistViewState({ selectedSession: route.view.ref, activeView: 'session' })
    } else {
      setContinuedNotice(undefined)
      persistViewState({ selectedSession: null, activeView: null })
    }
  }, [routeKey])

  useEffect(() => {
    live.current = true
    const initialRouteKey = latestRef.current.routeKey
    const canRestore = () =>
      shouldApplyStartupRestore({
        live: live.current,
        userInteracted: userInteractedRef.current,
        initialRouteKey,
        currentRouteKey: latestRef.current.routeKey,
      })
    let unsubscribeOrg: (() => void) | undefined
    // Background SWR revalidation runs without locking interactive UI when cache is already warm.
    void (async () => {
      try {
        const [openedJournal, openedOrg] = await Promise.all([
          Notebook.open(documents, 'creation-v1'),
          OrganizationStore.open(documents).catch(e => {
            if (live.current) setError(diagnostic(e, t))
            return undefined
          }),
        ])
        journal.current = openedJournal
        if (openedOrg && live.current) {
          orgStoreRef.current = openedOrg
          const queuedEdits = pendingOrgEditsRef.current.splice(0)
          if (queuedEdits.length > 0) {
            const replay = (state: OrganizationState) => queuedEdits.reduce((acc, fn) => fn(acc), state)
            const replayed = replay(openedOrg.state)
            setOrg(replayed)
            writeCachedCatalogSnapshot(status.hostId, { org: replayed })
            persistOrgEdit(openedOrg, replay)
          } else {
            setOrg(current => (areJsonValuesEqual(current, openedOrg.state) ? current : openedOrg.state))
            writeCachedCatalogSnapshot(status.hostId, { org: openedOrg.state })
          }
          unsubscribeOrg = openedOrg.subscribeRemote(nextState => {
            archiveGuardRef.current.noteExternalChange()
            if (live.current) {
              setOrg(current => (areJsonValuesEqual(current, nextState) ? current : nextState))
              writeCachedCatalogSnapshot(status.hostId, { org: nextState })
            }
          })
        }
        if (!live.current) return
        setPending(!!openedJournal.data.receipt)
        setPendingCreateMigrations(readPendingCreateFileMigrations(openedJournal.data))
        if (
          !latestRef.current.createDraft.text && !latestRef.current.createDraft.note
          && (openedJournal.data.draft.text || openedJournal.data.draft.note)
        ) {
          setCreateDraft(openedJournal.data.draft)
        }
        const persisted = openedJournal.data.selectedSession
        const currentRoute = latestRef.current.route
        const persistedView = currentRoute
          ? (currentRoute.view.kind === 'create' ? 'create' : null)
          : openedJournal.data.activeView
        if (persistedView === 'create' && canRestore()) {
          createMode(true)
          setMobileList(false)
        }
        const fetched = await catalog.refresh()
        if (!live.current) return
        if (latestRef.current.route?.view.kind === 'create' || (persistedView === 'create' && canRestore())) {
          const inheritedCwd = pickInitialLocalCwd(
            fetched?.sessions ?? [],
            persisted,
            latestRef.current.runtimeTargets,
          )
          if (inheritedCwd) setCwd(current => current.trim() ? current : inheritedCwd)
          return
        }
        if (!canRestore()) return
        if (!latestRef.current.route && fetched && persisted) {
          const archivedRefs = Object.values(openedOrg?.state.archivedSessions ?? {}).map(item => ({ ref: item.ref }))
          const resolution = await resolveRestoredSelection({
            persisted,
            activeView: persistedView,
            capabilities: caps,
            sessions: [...fetched.sessions, ...archivedRefs],
            listOk: fetched.listOk,
            hasMore: fetched.hasMore,
            readInBackground: ref => readInBackground(platform, ref),
          })
          if (!canRestore()) return
          if (resolution.session) {
            select(resolution.session)
            createMode(false)
            setMobileList(false)
          } else if (resolution.clearPersisted) {
            persistViewState({ selectedSession: null, activeView: null })
          }
        }
      } catch (e) {
        if (live.current) setError(diagnostic(e, t))
      }
    })()
    return () => {
      live.current = false
      unsubscribeOrg?.()
    }
  }, [])

  const editCreateDraft = (next: Draft) => {
    setCreateDraft(next)
    if (journal.current) {
      void journal.current.saveDraft(next).catch(e => {
        if (live.current) setError(diagnostic(e, t))
      })
    }
  }

  const create = () =>
    work(async () => {
      const model = models.find(m => modelSelectionKey(m) === chosen)
        ?? models.find(m => JSON.stringify(m.ref) === chosen)
      const book = journal.current
      const hasRuntimeCatalog = runtimeTargets.length > 0
      const matchedTarget = hasRuntimeCatalog && model
        ? findTargetForModel(runtimeTargets, model.ref, model.hostId)
        : undefined
      const workspace = resolveCreateWorkspace({
        localCwd: cwd,
        target: matchedTarget,
        hasRuntimeCatalog,
      })
      const hasCreateFiles = createFiles.files.length > 0
      const stagedToSend = createFiles.readyStagedAttachments
      const hasCreateContent = !!(
        createDraft.text.trim() || createQuotes.length || createFileRefs.length || hasCreateFiles || stagedToSend.length
      )
      if (hasBlockedCreateMigrationFiles(pendingCreateMigrations, createFiles.files)) {
        setError(t('attach.accepted.reconcile'))
        return
      }
      const workspaceAllowed = workspace.valid
        || (workspace.kind === 'local' && !workspace.cwd)
        || (matchedTarget !== undefined && isCloudRuntimeTarget(matchedTarget))
      if (
        !book || !model || (hasRuntimeCatalog && !matchedTarget) || !workspaceAllowed || !hasCreateContent
        || createFiles.reading || createFiles.stagedUploading || createFiles.pasteRejectionBlocked
        || (hasCreateFiles && !createFiles.sendEvaluation.allowed)
        || !caps.includes('tasks.create') || !caps.includes('turns.submit') || pending || !live.current
      ) return
      const settings = creationSettings(model, choices)
      const createDraftEditVersion = book.currentDraftEditVersion()
      const initialCreateDraft: Draft = { text: createDraft.text, note: createDraft.note }
      const startRouteKey = latestRef.current.routeKey
      const prepared = composeCreateDraft(createDraft, createQuotes, createFileRefs, hasCreateFiles, platform, t)
      if (!prepared.ok) return setError(t('invalid.text'))
      const { draft, fileReferences: createFileRefsPayload } = prepared
      const filesToSend = hasCreateFiles ? [...createFiles.files] : undefined
      setPending(true)
      try {
        const outcome = await createFirstMessage({
          platform,
          journal: book,
          model,
          cwd: workspace.cwd || undefined,
          settings,
          draft,
          files: filesToSend,
          stagedAttachments: stagedToSend,
          fileReferences: createFileRefsPayload,
          live: () => live.current,
        })
        if (outcome.status === 'cancelled') return
        if (stagedToSend.length > 0 && outcome.sendError === undefined) {
          createFiles.consumeStagedAttachments(stagedToSend.map(a => a.id))
        }
        let allFilesMoved = true
        if (filesToSend) {
          const draftFilesSvc = resolveDraftFilesService(platform)
          const migrated = await finalizeCreateDraftFileMigration({
            ...(outcome.migrationOperationId ? { operationId: outcome.migrationOperationId } : {}),
            draftFiles: draftFilesSvc,
            journal: book,
            destination: outcome.session.ref,
            fileSendStatus: outcome.fileSendStatus ?? 'unknown',
            ...(outcome.turnId ? { turnId: outcome.turnId } : {}),
            files: filesToSend,
          })
          if (!live.current) return
          if (draftFilesSvc) {
            if (migrated.movedIds.length > 0) createFiles.detachLocalFiles(migrated.movedIds)
            setPendingCreateMigrations(readPendingCreateFileMigrations(book.data))
            allFilesMoved = migrated.allMoved
          } else {
            createFiles.removeFiles(filesToSend.map(file => file.id))
          }
        } else if (!live.current) {
          return
        }
        if (allFilesMoved) {
          setCreateQuotes([])
          setCreateFileRefs([])
          setCreateDraft(current =>
            book.currentDraftEditVersion() === createDraftEditVersion && sameDraft(current, initialCreateDraft)
              ? { text: '', note: '' }
              : current
          )
        }
        setSessions(old => [outcome.session, ...old.filter(v => key(v.ref) !== key(outcome.session.ref))])
        const stillInCreate = latestRef.current.route
          ? latestRef.current.routeKey === startRouteKey && latestRef.current.route.view.kind === 'create'
          : latestRef.current.creating
        if (
          filesToSend
          && (outcome.fileSendStatus === 'rejected' || outcome.fileSendStatus === 'unknown'
            || outcome.fileSendStatus === 'cancelled')
        ) {
          const targetKey = key(outcome.session.ref)
          updatePendingFileHandoffs(current =>
            appendPendingFileHandoff(current, {
              id: crypto.randomUUID(),
              targetKey,
              files: filesToSend,
            })
          )
          if (stillInCreate && allFilesMoved) {
            activateSession(
              outcome.session.ref,
              outcome.fileSendStatus === 'unknown'
                ? t('attach.uncertain')
                : (outcome.sendError !== undefined ? diagnostic(outcome.sendError, t) : undefined),
            )
          } else if (stillInCreate && !allFilesMoved) {
            setError(t('attach.uncertain'))
          }
        } else if (filesToSend && outcome.fileSendStatus === 'accepted') {
          const targetKey = key(outcome.session.ref)
          updatePendingFileHandoffs(current =>
            appendPendingFileHandoff(current, {
              id: crypto.randomUUID(),
              targetKey,
              files: filesToSend,
              ...(outcome.persistedAccepted !== false && outcome.turnId
                ? {
                  acceptedHandoff: {
                    action: 'send' as const,
                    session: outcome.session.ref,
                    turnId: outcome.turnId,
                    sourceDraft: draft,
                    editorDraft: draft,
                    annotations: [],
                    fileIds: filesToSend.map(file => file.id),
                    ...(outcome.destinationDraftEditVersion !== undefined
                      ? { draftEditVersion: outcome.destinationDraftEditVersion }
                      : {}),
                  },
                }
                : {}),
            })
          )
          if (stillInCreate && allFilesMoved) {
            setRecentLiveTurn(
              buildLiveTurnHandoff(targetKey, {
                turnId: outcome.turnId,
                draft,
                baselineTurnCount: 0,
                initialProjection: outcome.initialProjection,
              }),
            )
            activateSession(
              outcome.session.ref,
              outcome.persistedAccepted === false ? t('attach.accepted.reconcile') : undefined,
            )
          } else if (stillInCreate && !allFilesMoved) {
            setError(t('attach.accepted.reconcile'))
          }
        } else if (stillInCreate) {
          if (outcome.sendError !== undefined) setError(diagnostic(outcome.sendError, t))
          else {setRecentLiveTurn(
              buildLiveTurnHandoff(key(outcome.session.ref), {
                turnId: outcome.turnId,
                draft,
                baselineTurnCount: 0,
                initialProjection: outcome.initialProjection,
              }),
            )}
          activateSession(outcome.session.ref)
        }
      } finally {
        if (live.current) setPending(!!journal.current?.data.receipt)
      }
    })

  const openCreate = () => {
    userInteractedRef.current = true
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
  const effectiveSessions = search.filter.trim() ? mergeSessionLists(search.searchHits, sessions) : sessions
  const currentSectionIds = () =>
    buildConversationSections({
      sessions: effectiveSessions,
      org,
      models,
      runtimeTargets,
      nativeGroups: catalog.nativeGroups,
      nativeProjects: catalog.nativeProjects,
      ungroupedCount: catalog.ungroupedCount,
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
    refreshList: () => void work(() => catalog.refresh(false)),
  })

  const notices = (
    <CreationNotices
      t={t}
      platform={platform}
      error={error}
      pending={pending}
      pendingCreateMigrations={pendingCreateMigrations}
      busy={busy}
      documents={documents}
      getJournal={() => journal.current}
      refresh={() => catalog.refresh()}
      work={work}
      live={() => live.current}
      onRecoveredSession={destination => activateSession(destination)}
      onRecoveredDraft={recovered => {
        userInteractedRef.current = true
        setCreateDraft(recovered)
        if (navigateTo({ kind: 'create' })) return
        createMode(true)
        setMobileList(false)
      }}
      onClearedPending={() => setPending(false)}
      onDetachMovedCreateFiles={ids => createFiles.detachLocalFiles(ids)}
      onUpdatePendingCreateMigrations={setPendingCreateMigrations}
    />
  )

  const findSessionSummary = (ref: Ref) => effectiveSessions.find(s => key(s.ref) === key(ref))

  const middlePane = (
    <ConversationList
      t={t}
      notices={useHostColumns && (!narrow || !showingDetail) ? notices : null}
      sessions={effectiveSessions}
      archivedCatalogSessions={catalog.archivedCatalogSessions}
      nativeGroups={catalog.nativeGroups}
      nativeProjects={catalog.nativeProjects}
      ungroupedCount={catalog.ungroupedCount}
      models={models}
      runtimeTargets={runtimeTargets}
      org={org}
      selected={selected}
      creating={creating}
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
      onRefreshList={() => void work(() => catalog.refresh(false))}
      onOpenCreate={openCreate}
      onSelectSession={ref => activateSession(ref)}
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
      onTogglePin={(ref, nativePinned) => mutateOrg(state => toggleSessionPin(state, ref, nativePinned))}
      onSetSessionGroup={(ref, groupId, hasNativeBucket) =>
        mutateOrg(state => setSessionGroup(state, ref, groupId, hasNativeBucket))}
      onSetSessionTags={(ref, tags) => mutateOrg(state => setSessionTags(state, ref, tags))}
      onMoveSession={input => mutateOrg(state => moveSession(state, { ...input, mode: state.groupMode }))}
      onMoveSessionByDelta={input => mutateOrg(state => moveSessionByDelta(state, input))}
    />
  )

  const selectedKey = selected ? key(selected) : undefined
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

  const mainPane = (
    <main className='cx-chat-main'>
      {useHostColumns && ((narrow && showingDetail) || (!narrow && org.listCollapsed)) ? notices : null}
      {creating
        ? (
          <OverviewCreatePane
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
            onExpandList={expandList}
            onReturnToList={returnToList}
            onCancel={() => {
              userInteractedRef.current = true
              if (navigateTo(selected ? { kind: 'session', ref: selected } : { kind: 'list' })) return
              persistViewState({ activeView: selected ? 'session' : null })
              createMode(false)
              if (!selected) setMobileList(true)
            }}
            onSend={() => void create()}
          />
        )
        : selected
        ? (
          <ChatPane
            t={t}
            key={key(selected)}
            target={selected}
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
            org={org}
            onTogglePin={ref => {
              const matched = findSessionSummary(ref)
              const nativePinned = matched ? readNativeSessionMetadata(matched).pinned : false
              mutateOrg(state => toggleSessionPin(state, ref, nativePinned))
            }}
            onSetCustomTitle={(ref, title) => mutateOrg(state => setSessionCustomTitle(state, ref, title))}
            onSetSessionGroup={(ref, groupId) => {
              const matched = findSessionSummary(ref)
              const hasNative = matched ? hasNativeBucketMetadata(matched) : false
              mutateOrg(state => setSessionGroup(state, ref, groupId, hasNative))
            }}
            onCreateGroupAndMove={(name, ref) =>
              mutateOrg(state => {
                const created = createGroup(state, name)
                const matched = findSessionSummary(ref)
                const hasNative = matched ? hasNativeBucketMetadata(matched) : false
                return created.group ? setSessionGroup(created.state, ref, created.group.id, hasNative) : created.state
              })}
            onSetSessionTags={(ref, tags) => mutateOrg(state => setSessionTags(state, ref, tags))}
            archiveGuard={archiveGuardRef.current}
            onArchiveSession={chat => lifecycle.executeTwoPhaseArchiveOrRestore(projectionToSummary(chat), 'archive')}
            onRestoreSession={chat => lifecycle.executeTwoPhaseArchiveOrRestore(projectionToSummary(chat), 'restore')}
            onForkedSession={lifecycle.handleForkedSession}
            onDeletedSession={lifecycle.handleDeletedSession}
            onContinuedSession={(destination, notice) => {
              const summary = projectionToSummary(destination)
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
            onStartNewChatWithQuotes={startNewChatWithQuotes}
            updateSummary={lifecycle.handleObservedChatSummary}
            models={models}
            catalogSessions={sessions}
            runtimeTargets={runtimeTargets}
            runtimeDefaultPolicies={catalog.runtimeDefaultPolicies}
            providerIcons={providerIcons}
            platform={platform}
            documents={documents}
          />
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
            onOpenCreate={openCreate}
          />
        )}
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
