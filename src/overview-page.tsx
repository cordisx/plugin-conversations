import { type Copy, diagnostic } from './locales.js'
import { useEffect, useRef, useState } from 'cordisx/react'
import type { Context } from '@deepseek-ai/cordis'
import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import {
  type ConversationRoute,
  type ConversationView,
  conversationViewKey,
  initialRouteViewState,
  shouldApplyStartupRestore,
  transitionRouteViewState,
} from './conversation-route.js'
import { ChatPane } from './chat-pane.js'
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
  reconcilePendingCreateFileMigration,
  reconcilePendingDraftFileDeletes,
  resolveDraftFilesService,
  resolveStagedFileDigests,
} from './draft-files-client.js'
import { useComposerFiles } from './use-composer-files.js'
import {
  appendPendingFileHandoff,
  attachAcceptedFileHandoff,
  type PendingFileHandoffCallbacks,
  type PendingFileHandoffStore,
  releasePendingFileHandoff,
  removePendingFileIds,
  selectSessionPendingFiles,
} from './file-handoff-store.js'
import {
  fetchRuntimeTargets,
  findTargetForModel,
  mergeRuntimeTargetModels,
  pickDefaultTarget,
  pickInitialLocalCwd,
  resolveCreateWorkspace,
  type RuntimeTarget,
} from './runtime-targets.js'
import {
  ArchivedMutationTracker,
  mergeSessionLists,
  projectionToSummary,
  reconcileArchivedWithCatalog,
} from './archived-sessions.js'
import type { ModelProvidersFacade } from './brand-icons.js'
import { resolveWorkspaceColumns, type WebChatHeaderBridge } from './host-workspace.js'
import {
  createGroup,
  deleteGroup,
  emptyOrganizationState,
  moveSession,
  moveSessionByDelta,
  type OrganizationState,
  renameGroup,
  setGroupMode,
  setListCollapsed,
  setSessionCustomTitle,
  setSessionGroup,
  setSessionTags,
  toggleSectionCollapsed,
  toggleSessionPin,
} from './organization.js'
import { OrganizationStore } from './organization-store.js'
import { ConversationList } from './conversation-list.js'
import { CreationNotices } from './creation-notices.js'
import { OverviewCreatePane } from './overview-create-pane.js'
import { OverviewEmptyPane } from './overview-empty-pane.js'
import { useProviderIcons, useWebChatHeaderBridge } from './overview-header-bridge.js'
import { useOverviewSearch } from './overview-search.js'
import { useOverviewSessionLifecycle } from './overview-session-lifecycle.js'
import './conversation.css'
import './conversation-list.css'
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

  const [models, setModels] = useState<readonly CordisXModelDescriptor[]>([]),
    [runtimeTargets, setRuntimeTargets] = useState<readonly RuntimeTarget[]>([]),
    [sessions, setSessions] = useState<readonly CordisXSessionSummary[]>([])
  const [cursor, setCursor] = useState<string>(),
    [chosen, setChosen] = useState(''),
    [cwd, setCwd] = useState('')
  const [choices, setChoices] = useState(defaults)
  const [providerFilter, setProviderFilter] = useState('')
  const [org, setOrg] = useState<OrganizationState>(emptyOrganizationState)
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [chatSyncSeq, setChatSyncSeq] = useState(0)
  const selectedModel = models.find(m => modelSelectionKey(m) === chosen)
    ?? models.find(m => JSON.stringify(m.ref) === chosen)
  const routeKey = conversationViewKey(route?.view)
  const initialView = initialRouteViewState(route?.view)
  const [syncedRouteKey, setSyncedRouteKey] = useState(routeKey)
  const [selected, select] = useState<Ref | undefined>(initialView.selected),
    [continuedNotice, setContinuedNotice] = useState<{ readonly targetKey: string; readonly text: string }>(),
    [pendingFileHandoffs, setPendingFileHandoffs] = useState<PendingFileHandoffStore>({}),
    [creating, createMode] = useState(initialView.creating),
    [createDraft, setCreateDraft] = useState<Draft>({ text: '', note: '' }),
    [mobileList, setMobileList] = useState(initialView.mobileList),
    [narrow, setNarrow] = useState(false)
  if (route && routeKey !== syncedRouteKey) {
    const nextView = transitionRouteViewState({ selected, creating, mobileList }, route.view)
    setSyncedRouteKey(routeKey)
    select(nextView.selected)
    createMode(nextView.creating)
    setMobileList(nextView.mobileList)
  }
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [pending, setPending] = useState(false)
  const [pendingCreateMigrations, setPendingCreateMigrations] = useState<readonly PendingCreateFileMigrationRecord[]>(
    [],
  )

  const lock = useRef(false),
    live = useRef(true),
    journal = useRef<Notebook | undefined>(undefined),
    orgStoreRef = useRef<OrganizationStore | undefined>(undefined),
    pendingOrgEditsRef = useRef<Array<(state: OrganizationState) => OrganizationState>>([]),
    archiveGuardRef = useRef<ArchivedMutationTracker>(new ArchivedMutationTracker())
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
    legacyModelsRef = useRef<readonly CordisXModelDescriptor[]>([]),
    refreshSeq = useRef(0),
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
    void route.navigate(next).catch(error => {
      if (live.current) setError(diagnostic(error, t))
    })
    return true
  }
  const returnToList = () => {
    userInteractedRef.current = true
    if (!navigateTo({ kind: 'list' })) setMobileList(true)
  }

  const persistOrgEdit = (store: OrganizationStore, edit: (state: OrganizationState) => OrganizationState) => {
    void store.mutate(edit).then(saved => {
      if (live.current) setOrg(saved)
    }).catch(e => {
      if (live.current) {
        setOrg(store.state)
        setError(diagnostic(e, t))
      }
    })
  }

  const mutateOrg = (edit: (state: OrganizationState) => OrganizationState) => {
    const store = orgStoreRef.current
    setOrg(current => edit(current))
    if (!store) {
      pendingOrgEditsRef.current.push(edit)
      return
    }
    persistOrgEdit(store, edit)
  }

  const chooseModel = (next: string) => {
    latestRef.current.chosen = next
    setChosen(next)
  }

  const status = platform.status(), caps = status.supportedCapabilities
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

  const refresh = async (append = false) => {
    const seq = ++refreshSeq.current
    if (caps.includes('models.read')) {
      void fetchRuntimeTargets(platform).then(targets => {
        if (!live.current || seq !== refreshSeq.current || targets === undefined) return
        latestRef.current.runtimeTargets = targets
        setRuntimeTargets(targets)
        setModels(mergeRuntimeTargetModels(legacyModelsRef.current, targets))
        if (!latestRef.current.chosen) {
          const fallbackTarget = pickDefaultTarget(targets)
          if (fallbackTarget) {
            chooseModel(modelSelectionKey(fallbackTarget.model))
            setProviderFilter(fallbackTarget.model.ref.providerId)
          }
        }
      })
      // Model discovery and the session catalog have independent permissions and lifetimes.
      void platform.models.list().then(result => {
        if (!live.current || seq !== refreshSeq.current) return
        if (!result.ok) {
          setError(diagnostic(Error(result.error.code), t))
          return
        }
        legacyModelsRef.current = result.value.models
        setModels(mergeRuntimeTargetModels(result.value.models, latestRef.current.runtimeTargets))
        if (!latestRef.current.chosen) {
          const advertisedDefault = result.value.models.find(item => item.isDefault)
          if (advertisedDefault) {
            chooseModel(modelSelectionKey(advertisedDefault))
            setProviderFilter(advertisedDefault.ref.providerId)
          }
        }
      }).catch(e => {
        if (live.current && seq === refreshSeq.current) setError(diagnostic(e, t))
      })
    }
    const catalogToken = archiveGuardRef.current.captureSnapshot()
    const list = caps.includes('tasks.catalog.read')
      ? await platform.tasks.list({
        limit: 40,
        ...(append ? { cursor } : {}),
      })
      : undefined
    if (!live.current || seq !== refreshSeq.current) return
    if (list?.ok) {
      const catalogSessions = list.value.sessions
      const store = orgStoreRef.current
      const archivedNow = store?.state.archivedSessions
      const freshCatalog = archivedNow
        ? catalogSessions.filter(s =>
          !(Object.hasOwn(archivedNow, key(s.ref))
            && archiveGuardRef.current.isStaleForSession(s.ref, catalogToken))
        )
        : catalogSessions
      setSessions(old => {
        const preservedRestored = old.filter(row =>
          !(archivedNow && Object.hasOwn(archivedNow, key(row.ref)))
          && archiveGuardRef.current.isStaleForSession(row.ref, catalogToken)
        )
        const base = append
          ? [...new Map([...old, ...freshCatalog].map(s => [key(s.ref), s])).values()]
          : freshCatalog
        return mergeSessionLists(preservedRestored, base)
      })
      setCursor(list.value.nextCursor)
      if (store && Object.keys(store.state.archivedSessions).length > 0) {
        const guardOpts = { guard: archiveGuardRef.current, token: catalogToken }
        const reconciled = reconcileArchivedWithCatalog(store.state.archivedSessions, catalogSessions, guardOpts)
        if (reconciled !== store.state.archivedSessions) {
          mutateOrg(state => ({
            ...state,
            archivedSessions: reconcileArchivedWithCatalog(state.archivedSessions, catalogSessions, guardOpts),
          }))
        }
      }
    }
    if (list && !list.ok) throw Error(list.error.code)
    return {
      listOk: !!list?.ok,
      sessions: list?.ok ? list.value.sessions : [],
      hasMore: Boolean(list?.ok && list.value.nextCursor),
    }
  }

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
    if (!latestRef.current.cwd.trim()) {
      const inheritedCwd = pickInitialLocalCwd(
        latestRef.current.sessions,
        latestRef.current.selected,
        latestRef.current.runtimeTargets,
      )
      if (inheritedCwd) setCwd(inheritedCwd)
    }
    if (!latestRef.current.chosen) {
      const advertisedDefault = pickDefaultTarget(latestRef.current.runtimeTargets)?.model
        ?? latestRef.current.models.find(m => m.isDefault)
      if (advertisedDefault) {
        setProviderFilter(advertisedDefault.ref.providerId)
        chooseModel(modelSelectionKey(advertisedDefault))
      }
    }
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
      if (live.current) {
        setContinuedNotice(undefined)
      }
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
    void work(async () => {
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
          setOrg(replay(openedOrg.state))
          persistOrgEdit(openedOrg, replay)
        } else {
          setOrg(openedOrg.state)
        }
        unsubscribeOrg = openedOrg.subscribeRemote(nextState => {
          archiveGuardRef.current.noteExternalChange()
          if (live.current) setOrg(nextState)
        })
      }
      if (live.current) {
        setPending(!!journal.current.data.receipt)
        setPendingCreateMigrations(readPendingCreateFileMigrations(journal.current.data))
        if (
          !latestRef.current.createDraft.text && !latestRef.current.createDraft.note
          && (journal.current.data.draft.text || journal.current.data.draft.note)
        ) {
          setCreateDraft(journal.current.data.draft)
        }
        const persisted = journal.current.data.selectedSession
        const currentRoute = latestRef.current.route
        const persistedView = currentRoute
          ? (currentRoute.view.kind === 'create' ? 'create' : null)
          : journal.current.data.activeView
        if (persistedView === 'create' && canRestore()) {
          createMode(true)
          setMobileList(false)
        }
        const catalog = await refresh()
        if (!live.current) return
        if (latestRef.current.route?.view.kind === 'create' || (persistedView === 'create' && canRestore())) {
          const inheritedCwd = pickInitialLocalCwd(
            catalog?.sessions ?? [],
            persisted,
            latestRef.current.runtimeTargets,
          )
          if (inheritedCwd) setCwd(current => current.trim() ? current : inheritedCwd)
          return
        }
        if (!canRestore()) return
        if (!latestRef.current.route && catalog && persisted) {
          const archivedRefs = Object.values(openedOrg?.state.archivedSessions ?? {}).map(item => ({ ref: item.ref }))
          const resolution = await resolveRestoredSelection({
            persisted,
            activeView: persistedView,
            capabilities: caps,
            sessions: [...catalog.sessions, ...archivedRefs],
            listOk: catalog.listOk,
            hasMore: catalog.hasMore,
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
      }
    })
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
      const hasCreateContent = Boolean(createDraft.text.trim() || hasCreateFiles)
      if (hasBlockedCreateMigrationFiles(pendingCreateMigrations, createFiles.files)) {
        setError(t('attach.accepted.reconcile'))
        return
      }
      if (
        !book || !model || (hasRuntimeCatalog && !matchedTarget) || !workspace.valid || !hasCreateContent
        || createFiles.reading || createFiles.pasteRejectionBlocked
        || (hasCreateFiles && !createFiles.sendEvaluation.allowed)
        || !caps.includes('tasks.create') || !caps.includes('turns.submit') || pending || !live.current
      ) return
      const settings = creationSettings(model, choices)
      const createDraftEditVersion = book.currentDraftEditVersion()
      const initialCreateDraft: Draft = { text: createDraft.text, note: createDraft.note }
      const startRouteKey = latestRef.current.routeKey
      const draft: Draft = {
        text: createDraft.text,
        note: createDraft.note,
        ...(createDraft.note ? { noteLabel: t('annotation.heading') } : {}),
      }
      const filesToSend = hasCreateFiles ? [...createFiles.files] : undefined
      setPending(true)
      try {
        const outcome = await createFirstMessage({
          platform,
          journal: book,
          model,
          cwd: workspace.cwd,
          settings,
          draft,
          files: filesToSend,
          live: () => live.current,
        })
        if (outcome.status === 'cancelled') return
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
            activateSession(
              outcome.session.ref,
              outcome.persistedAccepted === false ? t('attach.accepted.reconcile') : undefined,
            )
          } else if (stillInCreate && !allFilesMoved) {
            setError(t('attach.accepted.reconcile'))
          }
        } else {
          if (stillInCreate) {
            if (outcome.sendError !== undefined) setError(diagnostic(outcome.sendError, t))
            activateSession(outcome.session.ref)
          }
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
    openCreate,
  })

  const notices = (
    <>
      <CreationNotices
        t={t}
        error={error}
        pending={pending}
        busy={busy}
        documents={documents}
        getJournal={() => journal.current}
        refresh={() => refresh()}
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
      />
      {pendingCreateMigrations.map((migration, idx) => (
        <div
          key={migration.operationId ?? `${key(migration.destination)}:${idx}`}
          className='cx-notice cx-notice-warn'
          role='status'
        >
          <span className='cx-notice-text'>{t('attach.accepted.reconcile')}</span>
          <button type='button' disabled={busy} onClick={() => activateSession(migration.destination)}>
            {t('continuation.open-destination')}
          </button>
          {resolveDraftFilesService(platform) && (
            <button
              type='button'
              disabled={busy}
              onClick={() =>
                void work(async () => {
                  const svc = resolveDraftFilesService(platform), book = journal.current
                  if (!svc || !book) return
                  const res = await reconcilePendingCreateFileMigration({ draftFiles: svc, journal: book, migration })
                  if (!live.current) return
                  if (res.movedIds.length > 0) createFiles.detachLocalFiles(res.movedIds)
                  setPendingCreateMigrations(readPendingCreateFileMigrations(book.data))
                })}
            >
              {t('refresh')}
            </button>
          )}
        </div>
      ))}
    </>
  )

  const effectiveResolveSessionLink = resolveSessionLink ?? route?.resolveSessionLink
  const effectiveSessions = search.filter.trim() ? mergeSessionLists(search.searchHits, sessions) : sessions

  const middlePane = (
    <ConversationList
      t={t}
      notices={useHostColumns && (!narrow || !showingDetail) ? notices : null}
      sessions={effectiveSessions}
      models={models}
      runtimeTargets={runtimeTargets}
      org={org}
      selected={selected}
      creating={creating}
      filter={search.filter}
      busy={busy}
      unavailable={status.mode === 'unavailable'}
      hasMore={!!cursor && !search.filter.trim()}
      canCreate={caps.includes('tasks.create')}
      canTaskControl={caps.includes('tasks.control')}
      archivedOpen={archivedOpen}
      onArchivedOpenChange={open => {
        setArchivedOpen(open)
        if (open) lifecycle.syncArchivedInBackground()
      }}
      headerActionsHosted={useHostHeaderActions}
      searchOpen={search.searchOpen}
      onSearchOpenChange={search.setSearchOpen}
      showInlineCollapse={!embedded || !useHostColumns}
      onCollapseList={collapseList}
      onFilterChange={search.handleFilterChange}
      onSearchSubmit={search.submitSearch}
      onLoadMore={() => void work(() => refresh(true))}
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
          return created.group ? setSessionGroup(created.state, ref, created.group.id) : created.state
        })}
      onRenameGroup={(groupId, name) => mutateOrg(state => renameGroup(state, groupId, name))}
      onDeleteGroup={groupId => mutateOrg(state => deleteGroup(state, groupId))}
      onToggleSectionCollapsed={sectionId => mutateOrg(state => toggleSectionCollapsed(state, sectionId))}
      onTogglePin={ref => mutateOrg(state => toggleSessionPin(state, ref))}
      onSetSessionGroup={(ref, groupId) => mutateOrg(state => setSessionGroup(state, ref, groupId))}
      onSetSessionTags={(ref, tags) => mutateOrg(state => setSessionTags(state, ref, tags))}
      onMoveSession={input => mutateOrg(state => moveSession(state, { ...input, mode: state.groupMode }))}
      onMoveSessionByDelta={input => mutateOrg(state => moveSessionByDelta(state, input))}
    />
  )

  const selectedKey = selected ? key(selected) : undefined
  const selectedFileBatches = selectedKey ? pendingFileHandoffs[selectedKey] : undefined
  const selectedMemoryFiles = selectedKey ? selectSessionPendingFiles(pendingFileHandoffs, selectedKey) : undefined
  const fileHandoffCallbacks: PendingFileHandoffCallbacks = {
    onCompleteFileBatch: (ref, ids, id) =>
      updatePendingFileHandoffs(cur => removePendingFileIds(cur, key(ref), ids, id)),
    onRemoveMemoryFileIds: (ref, ids) => updatePendingFileHandoffs(cur => removePendingFileIds(cur, key(ref), ids)),
    onReleaseFileHandoff: (ref, id) => updatePendingFileHandoffs(cur => releasePendingFileHandoff(cur, key(ref), id)),
    onRecordFileBatch: batch => updatePendingFileHandoffs(cur => appendPendingFileHandoff(cur, batch)),
    onAttachAcceptedFileHandoff: (ref, id, h) =>
      updatePendingFileHandoffs(cur => attachAcceptedFileHandoff(cur, key(ref), id, h)),
    onResolveCompletedFileDigests: (ref, ids) =>
      resolveStagedFileDigests(
        (selectSessionPendingFiles(pendingFileHandoffsRef.current, key(ref)) ?? []).filter(f => ids.includes(f.id)),
      ),
    onReconcilePersistedDeletes: (book, ref) => {
      const svc = resolveDraftFilesService(platform)
      if (svc) void reconcilePendingDraftFileDeletes(svc, book, ref)
    },
  }

  const mainPane = (
    <main className='cx-chat-main'>
      {useHostColumns && ((narrow && showingDetail) || (!narrow && org.listCollapsed)) ? notices : null}
      {creating
        ? (
          <OverviewCreatePane
            t={t}
            showExpandListButton={showExpandListButton}
            models={models}
            sessions={sessions}
            runtimeTargets={runtimeTargets}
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
            initialMemoryFiles={selectedMemoryFiles}
            pendingFileBatches={selectedFileBatches}
            fileHandoffCallbacks={fileHandoffCallbacks}
            externalSyncSeq={chatSyncSeq}
            onBack={returnToList}
            onExpandList={showExpandListButton ? expandList : undefined}
            resolveSessionLink={effectiveResolveSessionLink}
            org={org}
            onTogglePin={ref => mutateOrg(state => toggleSessionPin(state, ref))}
            onSetCustomTitle={(ref, title) => mutateOrg(state => setSessionCustomTitle(state, ref, title))}
            onSetSessionGroup={(ref, groupId) => mutateOrg(state => setSessionGroup(state, ref, groupId))}
            onCreateGroupAndMove={(name, ref) =>
              mutateOrg(state => {
                const created = createGroup(state, name)
                return created.group ? setSessionGroup(created.state, ref, created.group.id) : created.state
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
              activateSession(destination.ref, notice)
            }}
            onOpenLinkedSession={openLinkedSession}
            updateSummary={lifecycle.handleObservedChatSummary}
            models={models}
            catalogSessions={sessions}
            runtimeTargets={runtimeTargets}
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
            hasSessions={sessions.length > 0}
            canCreate={caps.includes('tasks.create')}
            busy={busy}
            onExpandList={expandList}
            onOpenCreate={openCreate}
          />
        )}
    </main>
  )

  return (
    <div
      className='cx-conversations'
      data-view={showingDetail ? 'detail' : 'list'}
      data-narrow={narrow ? 'true' : undefined}
      data-list-collapsed={!narrow && org.listCollapsed ? 'true' : undefined}
      data-embedded={embedded ? 'true' : undefined}
    >
      {!useHostColumns ? notices : null}
      {HostWorkspaceColumns !== undefined
        ? (
          <HostWorkspaceColumns
            className='cx-workspace-columns'
            initialMiddleSize={280}
            minMiddleSize={220}
            maxMiddleSize={420}
            separatorLabel={t('sessions')}
            middleLabel={t('sessions')}
            narrowView={showingDetail ? 'main' : 'middle'}
            onNarrowViewChange={view => {
              if (view === 'middle') returnToList()
              else setMobileList(false)
            }}
            onNarrowModeChange={setNarrow}
            middleCollapsible
            middleCollapsed={org.listCollapsed}
            onMiddleCollapsedChange={collapsed => mutateOrg(state => setListCollapsed(state, collapsed))}
            collapseMiddleLabel={t('collapse.list')}
            expandMiddleLabel={t('expand.list')}
            middle={middlePane}
            main={mainPane}
          />
        )
        : (
          <div className='cx-workspace'>
            {middlePane}
            {mainPane}
          </div>
        )}
    </div>
  )
}
