import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from 'cordisx/react'
import {
  type ArchivedMutationTracker,
  filterActiveCatalogRows,
  mergeSessionLists,
  reconcileArchivedWithCatalog,
} from './archived-sessions.js'
import { modelSelectionKey } from './model-display.js'
import { type Copy, diagnostic } from './locales.js'
import {
  type ExtendedTasksListInput,
  listTasksPaginated,
  type NativeGroupDescriptor,
  type NativeProjectDescriptor,
  readNativeSessionMetadata,
} from './native-session-metadata.js'
import { CUSTOM_UNGROUPED_SECTION_ID, type NativeSectionFilter, type OrganizationState } from './organization.js'
import type { OrganizationStore } from './organization-store.js'
import { needsInitialUngroupedTopUp } from './sidebar-group-pagination.js'
import { readCatalogRuntimeDefaultPolicies, type RuntimeDefaultPolicyMap } from './execution-policy-preference.js'
import {
  fetchRuntimeCatalog,
  mergeRuntimeTargetModels,
  pickDefaultTarget,
  type RuntimeTarget,
} from './runtime-targets.js'
import {
  areJsonValuesEqual,
  areSessionListsEquivalent,
  CATALOG_PAGE_LIMIT,
  readCachedCatalogSnapshot,
  writeCachedCatalogSnapshot,
} from './session-cache.js'
import type { ServerFilteredCatalogMeta } from './use-sidebar-filters.js'
import { type NormalizedServerFilterQuery, normalizeServerFilterQuery } from './server-filter-query.js'
import {
  resolveSidebarRealtimeSyncConfig,
  SIDEBAR_CONNECTED_ACTIVE_POLL_MS,
  SIDEBAR_CONNECTED_IDLE_POLL_MS,
  SIDEBAR_DISCONNECTED_FALLBACK_POLL_MS,
  SIDEBAR_FOCUS_REFRESH_COOLDOWN_MS,
  SIDEBAR_SILENT_SYNC_DEBOUNCE_MS,
  type SidebarRealtimeSyncOptions,
  startForegroundSidebarPoll,
} from './sidebar-refresh-schedule.js'
import { key } from './session.js'
import { type SidebarCatalogChangeSignal, useLiveSidebarStatusStream } from './live-session-stream.js'

export {
  SIDEBAR_CONNECTED_ACTIVE_POLL_MS,
  SIDEBAR_CONNECTED_IDLE_POLL_MS,
  SIDEBAR_DISCONNECTED_FALLBACK_POLL_MS,
  SIDEBAR_FOCUS_REFRESH_COOLDOWN_MS,
  SIDEBAR_SILENT_SYNC_DEBOUNCE_MS,
  type SidebarRealtimeSyncOptions,
}

type Params = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly hostId: string
  readonly caps: readonly string[]
  readonly liveRef: RefObject<boolean>
  readonly orgStoreRef: RefObject<OrganizationStore | undefined>
  readonly archiveGuardRef: RefObject<ArchivedMutationTracker>
  readonly getChosenModel: () => string
  readonly chooseModel: (next: string) => void
  readonly setProviderFilter: Dispatch<SetStateAction<string>>
  readonly mutateOrg: (edit: (state: OrganizationState) => OrganizationState) => void
  readonly setError: Dispatch<SetStateAction<string>>
  readonly realtimeSync?: SidebarRealtimeSyncOptions
}

export type RefreshCatalogOptions = {
  readonly forceRuntimeCatalog?: boolean
}

export type RefreshRuntimeCatalogOptions = {
  readonly force?: boolean
}

type ServerFilterOverlay = {
  readonly sig: string
  readonly filterPatch: Partial<ExtendedTasksListInput>
  readonly sessions: readonly CordisXSessionSummary[]
  readonly nextCursor?: string
  readonly meta?: ServerFilteredCatalogMeta
}

export function useOverviewCatalog({
  t,
  platform,
  hostId,
  caps,
  liveRef,
  orgStoreRef,
  archiveGuardRef,
  getChosenModel,
  chooseModel,
  setProviderFilter,
  mutateOrg,
  setError,
  realtimeSync,
}: Params) {
  const initialCache = readCachedCatalogSnapshot(hostId)
  const [models, setModels] = useState<readonly CordisXModelDescriptor[]>(() => initialCache?.models ?? [])
  const [runtimeTargets, setRuntimeTargets] = useState<readonly RuntimeTarget[]>(
    () => initialCache?.runtimeTargets ?? [],
  )
  const [runtimeDefaultPolicies, setRuntimeDefaultPolicies] = useState<RuntimeDefaultPolicyMap>({})
  const [baseSessions, setBaseSessions] = useState<readonly CordisXSessionSummary[]>(
    () => initialCache?.sessions ?? [],
  )
  const [serverFilterOverlay, setServerFilterOverlay] = useState<ServerFilterOverlay | undefined>(undefined)
  const [activeServerFilterSig, setActiveServerFilterSig] = useState('')
  const [archivedCatalogSessions, setArchivedCatalogSessions] = useState<readonly CordisXSessionSummary[]>(
    () => initialCache?.archivedCatalogSessions ?? [],
  )
  const [cursor, setCursor] = useState<string | undefined>(() => initialCache?.nextCursor)
  const [ungroupedCount, setUngroupedCount] = useState<number | undefined>(() => initialCache?.ungroupedCount)
  const [nativeGroups, setNativeGroups] = useState<readonly NativeGroupDescriptor[]>(
    () => initialCache?.nativeGroups ?? [],
  )
  const [nativeProjects, setNativeProjects] = useState<readonly NativeProjectDescriptor[]>(
    () => initialCache?.nativeProjects ?? [],
  )
  const [catalogLoaded, setCatalogLoaded] = useState<boolean>(
    () => Boolean(initialCache && (initialCache.catalogLoaded || initialCache.sessions.length > 0)),
  )
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadingServerFilter, setLoadingServerFilter] = useState(false)
  const [loadingSections, setLoadingSections] = useState<ReadonlySet<string>>(() => new Set())
  const [exhaustedSections, setExhaustedSections] = useState<ReadonlySet<string>>(() => new Set())

  const legacyModelsRef = useRef<readonly CordisXModelDescriptor[]>(initialCache?.models ?? [])
  const runtimeTargetsRef = useRef<readonly RuntimeTarget[]>(initialCache?.runtimeTargets ?? [])
  runtimeTargetsRef.current = runtimeTargets
  const sessionsRef = useRef<readonly CordisXSessionSummary[]>(baseSessions)
  sessionsRef.current = baseSessions
  const serverFilterOverlayRef = useRef<ServerFilterOverlay | undefined>(serverFilterOverlay)
  serverFilterOverlayRef.current = serverFilterOverlay
  const mergedSessionsCacheRef = useRef<
    | {
      readonly base: readonly CordisXSessionSummary[]
      readonly overlay: readonly CordisXSessionSummary[]
      readonly merged: readonly CordisXSessionSummary[]
    }
    | undefined
  >(undefined)
  const cursorRef = useRef<string | undefined>(cursor)
  cursorRef.current = cursor
  const loadingMoreRef = useRef(false)
  const failedMoreCursorRef = useRef<string | undefined>(undefined)
  const sectionCursorsRef = useRef<Map<string, { cursor?: string; exhausted: boolean }>>(new Map())
  const sectionInFlightRef = useRef<Map<string, string>>(new Map())
  const hostIdRef = useRef(hostId)
  const refreshSeq = useRef(0)
  const serverFilterSeqRef = useRef(0)
  const lastServerFilterSigRef = useRef('')
  const activeServerFilterRef = useRef<NormalizedServerFilterQuery>(normalizeServerFilterQuery(undefined))
  const pendingServerFilterQueryRef = useRef<Partial<ExtendedTasksListInput> | undefined>(undefined)
  const runtimeCatalogSeqRef = useRef(0)
  const runtimeCatalogInFlightRef = useRef<
    { readonly hostId: string; readonly seq: number; readonly promise: Promise<void> } | undefined
  >(undefined)
  const modelsListSeqRef = useRef(0)
  const silentSyncTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const silentRefreshInFlightRef = useRef(false)
  const silentRefreshPendingRef = useRef(false)
  const lastSilentRefreshAtRef = useRef(0)
  const pendingRemovedKeysRef = useRef<Set<string>>(new Set())
  const resolvedRealtimeSync = { ...resolveSidebarRealtimeSyncConfig(realtimeSync), caps }
  const realtimeSyncRef = useRef(resolvedRealtimeSync)
  realtimeSyncRef.current = resolvedRealtimeSync
  const scheduleSilentRefreshRef = useRef<
    (signal: SidebarCatalogChangeSignal | { readonly reason: 'focus' | 'fallback-poll' }) => void
  >(() => {})

  const syncLoadingSections = () => {
    const prefix = `${lastServerFilterSigRef.current}::`
    const next = new Set<string>()
    for (const [cursorKey, sectionId] of sectionInFlightRef.current) {
      if (cursorKey.startsWith(prefix)) next.add(sectionId)
    }
    setLoadingSections(next)
  }

  useEffect(() => {
    if (hostIdRef.current === hostId) return
    hostIdRef.current = hostId
    serverFilterSeqRef.current += 1
    lastServerFilterSigRef.current = ''
    activeServerFilterRef.current = normalizeServerFilterQuery(undefined)
    pendingServerFilterQueryRef.current = undefined
    setActiveServerFilterSig('')
    serverFilterOverlayRef.current = undefined
    setServerFilterOverlay(undefined)
    failedMoreCursorRef.current = undefined
    sectionCursorsRef.current.clear()
    sectionInFlightRef.current.clear()
    setLoadingSections(old => (old.size === 0 ? old : new Set()))
    setExhaustedSections(old => (old.size === 0 ? old : new Set()))
    setLoadingServerFilter(false)
    runtimeCatalogSeqRef.current += 1
    runtimeCatalogInFlightRef.current = undefined
    modelsListSeqRef.current += 1
    if (silentSyncTimerRef.current !== undefined) {
      clearTimeout(silentSyncTimerRef.current)
      silentSyncTimerRef.current = undefined
    }
    silentRefreshPendingRef.current = false
    pendingRemovedKeysRef.current.clear()
    const nextCache = readCachedCatalogSnapshot(hostId)
    const nextTargets = nextCache?.runtimeTargets ?? []
    const nextModels = nextCache?.models ?? []
    legacyModelsRef.current = nextModels
    runtimeTargetsRef.current = nextTargets
    setRuntimeTargets(nextTargets)
    setRuntimeDefaultPolicies({})
    setModels(nextModels)
  }, [hostId])

  const liveStatusStream = useLiveSidebarStatusStream({
    platform,
    liveRef,
    setSessions: setBaseSessions,
    sessionsRef,
    onCatalogChange: signal => scheduleSilentRefreshRef.current(signal),
  })
  const statusStreamConnected = liveStatusStream?.statusStreamConnected === true

  // Seed default model synchronously on mount if cached models/targets exist.
  useEffect(() => {
    if (getChosenModel()) return
    const fallbackTarget = pickDefaultTarget(runtimeTargetsRef.current)
    if (fallbackTarget) {
      chooseModel(modelSelectionKey(fallbackTarget.model))
      setProviderFilter(fallbackTarget.model.ref.providerId)
      return
    }
    const advertisedDefault = legacyModelsRef.current.find(item => item.isDefault)
    if (advertisedDefault) {
      chooseModel(modelSelectionKey(advertisedDefault))
      setProviderFilter(advertisedDefault.ref.providerId)
    }
  }, [])

  const applyCatalogPage = (
    catalogSessions: readonly CordisXSessionSummary[],
    nextCursor: string | undefined,
    pageMeta: {
      readonly nativeGroups: readonly NativeGroupDescriptor[]
      readonly nativeProjects: readonly NativeProjectDescriptor[]
      readonly ungroupedCount?: number
    },
    append: boolean,
    catalogToken: ReturnType<ArchivedMutationTracker['captureSnapshot']>,
    preserveMainCursor = false,
    silentMerge?: { readonly removedKeys?: ReadonlySet<string> },
  ) => {
    const store = orgStoreRef.current
    const archivedNow = store?.state.archivedSessions
    const activeCatalog = catalogSessions.filter(s => !readNativeSessionMetadata(s).archived)
    const freshCatalog = filterActiveCatalogRows(catalogSessions, archivedNow, archiveGuardRef.current, catalogToken)

    const hasPaginatedTail = Boolean(
      silentMerge && (sessionsRef.current.length > CATALOG_PAGE_LIMIT || sectionCursorsRef.current.size > 0),
    )

    const computeMergedSessions = (old: readonly CordisXSessionSummary[]): readonly CordisXSessionSummary[] => {
      const prevByKey = new Map(old.map(row => [key(row.ref), row]))
      const enrichedCatalog = freshCatalog.map(row => {
        if (row.supportedControlActions?.length) return row
        const prev = prevByKey.get(key(row.ref))
        return prev?.supportedControlActions?.length
          ? { ...row, supportedControlActions: prev.supportedControlActions }
          : row
      })
      const preservedRestored = old.filter(row =>
        !(archivedNow && Object.hasOwn(archivedNow, key(row.ref)))
        && archiveGuardRef.current.isStaleForSession(row.ref, catalogToken)
      )
      let base: readonly CordisXSessionSummary[]
      if (append) {
        base = [...new Map([...old, ...enrichedCatalog].map(s => [key(s.ref), s])).values()]
      } else if (hasPaginatedTail) {
        const freshByKey = new Map(enrichedCatalog.map(s => [key(s.ref), s]))
        const retainedTail = old.filter(row => {
          const rowKey = key(row.ref)
          if (freshByKey.has(rowKey)) return false
          if (silentMerge?.removedKeys?.has(rowKey)) return false
          if (archivedNow && Object.hasOwn(archivedNow, rowKey)) return false
          return true
        })
        base = [...enrichedCatalog, ...retainedTail]
      } else {
        base = enrichedCatalog
      }
      return mergeSessionLists(preservedRestored, base)
    }

    const nextMergedSessions = computeMergedSessions(sessionsRef.current)
    sessionsRef.current = nextMergedSessions
    setBaseSessions(old => {
      const next = computeMergedSessions(old)
      return areSessionListsEquivalent(old, next) ? old : next
    })
    if (!preserveMainCursor && !hasPaginatedTail) {
      setCursor(nextCursor)
      cursorRef.current = nextCursor
      failedMoreCursorRef.current = undefined
    }
    if (!append) {
      if (!silentMerge) {
        if (activeServerFilterRef.current.hasFilter) {
          for (const cursorKey of sectionCursorsRef.current.keys()) {
            if (cursorKey.startsWith('::')) sectionCursorsRef.current.delete(cursorKey)
          }
        } else {
          sectionCursorsRef.current.clear()
          setExhaustedSections(old => (old.size === 0 ? old : new Set()))
        }
      }
      setUngroupedCount(pageMeta.ungroupedCount)
      setNativeGroups(old => (areJsonValuesEqual(old, pageMeta.nativeGroups) ? old : pageMeta.nativeGroups))
      setNativeProjects(old => (areJsonValuesEqual(old, pageMeta.nativeProjects) ? old : pageMeta.nativeProjects))
      writeCachedCatalogSnapshot(hostId, {
        sessions: nextMergedSessions,
        nextCursor: hasPaginatedTail ? cursorRef.current : nextCursor,
        ungroupedCount: pageMeta.ungroupedCount,
        nativeGroups: pageMeta.nativeGroups,
        nativeProjects: pageMeta.nativeProjects,
        catalogLoaded: true,
      })
    }
    setCatalogLoaded(true)

    if (store && Object.keys(store.state.archivedSessions).length > 0) {
      const guardOpts = { guard: archiveGuardRef.current, token: catalogToken }
      const reconciled = reconcileArchivedWithCatalog(store.state.archivedSessions, activeCatalog, guardOpts)
      if (reconciled !== store.state.archivedSessions) {
        mutateOrg(state => ({
          ...state,
          archivedSessions: reconcileArchivedWithCatalog(state.archivedSessions, activeCatalog, guardOpts),
        }))
      }
    }
  }

  const refreshRuntimeCatalog = (options?: RefreshRuntimeCatalogOptions): Promise<void> => {
    if (!caps.includes('models.read')) return Promise.resolve()
    const force = options?.force === true
    const requestHostId = hostId
    const inFlight = runtimeCatalogInFlightRef.current
    if (!force && inFlight && inFlight.hostId === requestHostId) {
      return inFlight.promise
    }
    const catalogSeq = ++runtimeCatalogSeqRef.current
    const promise = fetchRuntimeCatalog(platform)
      .then(catalogResult => {
        if (
          !liveRef.current
          || catalogSeq !== runtimeCatalogSeqRef.current
          || hostIdRef.current !== requestHostId
          || catalogResult === undefined
        ) {
          return
        }
        const { targets, rawCatalog } = catalogResult
        if (targets.length === 0 && runtimeTargetsRef.current.length > 0) return
        runtimeTargetsRef.current = targets
        setRuntimeTargets(old => (areJsonValuesEqual(old, targets) ? old : targets))
        const nextPolicies = readCatalogRuntimeDefaultPolicies(rawCatalog)
        setRuntimeDefaultPolicies(old => (areJsonValuesEqual(old, nextPolicies) ? old : nextPolicies))
        const merged = mergeRuntimeTargetModels(legacyModelsRef.current, targets)
        setModels(old => (areJsonValuesEqual(old, merged) ? old : merged))
        writeCachedCatalogSnapshot(requestHostId, { runtimeTargets: targets, models: merged })
        const currentChosen = getChosenModel()
        const matchesRuntimeTarget = Boolean(
          currentChosen && targets.some(item => modelSelectionKey(item.model) === currentChosen),
        )
        if (!matchesRuntimeTarget) {
          const fallbackTarget = pickDefaultTarget(targets)
          if (fallbackTarget) {
            chooseModel(modelSelectionKey(fallbackTarget.model))
            setProviderFilter(fallbackTarget.model.ref.providerId)
          }
        }
      })
      .finally(() => {
        if (runtimeCatalogInFlightRef.current?.seq === catalogSeq) {
          runtimeCatalogInFlightRef.current = undefined
        }
      })
    runtimeCatalogInFlightRef.current = { hostId: requestHostId, seq: catalogSeq, promise }
    return promise
  }

  const refreshCatalogSilently = async () => {
    if (!liveRef.current || !realtimeSyncRef.current.caps.includes('tasks.catalog.read')) return
    if (silentRefreshInFlightRef.current) {
      silentRefreshPendingRef.current = true
      return
    }
    silentRefreshInFlightRef.current = true
    const startHostId = hostIdRef.current
    const startSeq = refreshSeq.current
    const removedKeys = pendingRemovedKeysRef.current.size > 0
      ? new Set(pendingRemovedKeysRef.current)
      : undefined
    pendingRemovedKeysRef.current.clear()
    lastSilentRefreshAtRef.current = realtimeSyncRef.current.now()
    try {
      const catalogToken = archiveGuardRef.current.captureSnapshot()
      const list = await listTasksPaginated(platform, {
        limit: CATALOG_PAGE_LIMIT,
        includePinned: true,
      })
      if (!liveRef.current || hostIdRef.current !== startHostId || refreshSeq.current !== startSeq) return
      if (!list.ok) return
      applyCatalogPage(
        list.value.sessions,
        list.value.nextCursor,
        {
          nativeGroups: list.value.nativeGroups,
          nativeProjects: list.value.nativeProjects,
          ungroupedCount: list.value.ungroupedCount,
        },
        false,
        catalogToken,
        false,
        { ...(removedKeys ? { removedKeys } : {}) },
      )
    } catch {
      /* Never flash error toasts or spinners during silent background catalog sync. */
    } finally {
      silentRefreshInFlightRef.current = false
      if (silentRefreshPendingRef.current && liveRef.current && hostIdRef.current === startHostId) {
        silentRefreshPendingRef.current = false
        void refreshCatalogSilently()
      }
    }
  }

  scheduleSilentRefreshRef.current = signal => {
    if (!liveRef.current || !realtimeSyncRef.current.caps.includes('tasks.catalog.read')) return
    if (
      (signal.reason === 'archived' || signal.reason === 'deleted')
      && 'providerId' in signal
      && signal.providerId
      && signal.sessionId
    ) {
      pendingRemovedKeysRef.current.add(key({ providerId: signal.providerId, remoteSessionId: signal.sessionId }))
    }
    if (silentRefreshInFlightRef.current) {
      silentRefreshPendingRef.current = true
      return
    }
    const debounceMs = Math.max(0, realtimeSyncRef.current.debounceMs)
    if (debounceMs === 0) {
      void refreshCatalogSilently()
      return
    }
    if (silentSyncTimerRef.current !== undefined) return
    silentSyncTimerRef.current = setTimeout(() => {
      silentSyncTimerRef.current = undefined
      void refreshCatalogSilently()
    }, debounceMs)
  }

  useEffect(() => {
    const triggerOnFocus = () => {
      if (!liveRef.current || !realtimeSyncRef.current.caps.includes('tasks.catalog.read')) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      const now = realtimeSyncRef.current.now()
      if (now - lastSilentRefreshAtRef.current < realtimeSyncRef.current.focusCooldownMs) return
      scheduleSilentRefreshRef.current({ reason: 'focus' })
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', triggerOnFocus)
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('focus', triggerOnFocus)
    }
    return () => {
      if (silentSyncTimerRef.current !== undefined) {
        clearTimeout(silentSyncTimerRef.current)
        silentSyncTimerRef.current = undefined
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', triggerOnFocus)
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('focus', triggerOnFocus)
      }
    }
  }, [platform, hostId])

  useEffect(() => {
    if (!caps.includes('tasks.catalog.read')) return
    return startForegroundSidebarPoll({
      statusStreamConnected,
      getSessions: () => sessionsRef.current,
      isLive: () => liveRef.current,
      disconnectedPollMs: realtimeSyncRef.current.disconnectedPollMs,
      connectedActivePollMs: realtimeSyncRef.current.connectedActivePollMs,
      connectedIdlePollMs: realtimeSyncRef.current.connectedIdlePollMs,
      onPoll: () => scheduleSilentRefreshRef.current({ reason: 'fallback-poll' }),
    })
  }, [statusStreamConnected, platform, hostId, caps.includes('tasks.catalog.read')])

  const refresh = async (append = false, options?: RefreshCatalogOptions) => {
    const seq = ++refreshSeq.current
    if (!append && caps.includes('models.read')) {
      void refreshRuntimeCatalog({ force: options?.forceRuntimeCatalog === true })
      const modelsSeq = ++modelsListSeqRef.current
      const modelsHostId = hostId
      void platform.models.list().then(result => {
        if (!liveRef.current || modelsSeq !== modelsListSeqRef.current || hostIdRef.current !== modelsHostId) return
        if (!result.ok) {
          const hasLoadedModels = legacyModelsRef.current.length > 0 || runtimeTargetsRef.current.length > 0
          if (result.error.code === 'adapter-unavailable' && hasLoadedModels) return
          setError(diagnostic(Error(result.error.code), t))
          return
        }
        legacyModelsRef.current = result.value.models
        const merged = mergeRuntimeTargetModels(result.value.models, runtimeTargetsRef.current)
        setModels(old => (areJsonValuesEqual(old, merged) ? old : merged))
        writeCachedCatalogSnapshot(modelsHostId, { models: merged })
        if (!getChosenModel() && runtimeTargetsRef.current.length === 0) {
          const advertisedDefault = result.value.models.find(item => item.isDefault) ?? result.value.models[0]
          if (advertisedDefault) {
            chooseModel(modelSelectionKey(advertisedDefault))
            setProviderFilter(advertisedDefault.ref.providerId)
          }
        }
      }).catch(e => {
        if (liveRef.current && modelsSeq === modelsListSeqRef.current && hostIdRef.current === modelsHostId) {
          const hasLoadedModels = legacyModelsRef.current.length > 0 || runtimeTargetsRef.current.length > 0
          if (e instanceof Error && e.message === 'adapter-unavailable' && hasLoadedModels) return
          setError(diagnostic(e, t))
        }
      })
    }

    if (!caps.includes('tasks.catalog.read')) {
      if (liveRef.current && seq === refreshSeq.current) setCatalogLoaded(true)
      return { listOk: false, sessions: [] as readonly CordisXSessionSummary[], hasMore: false }
    }

    const catalogToken = archiveGuardRef.current.captureSnapshot()
    const list = await listTasksPaginated(platform, {
      limit: CATALOG_PAGE_LIMIT,
      ...(append && cursorRef.current ? { cursor: cursorRef.current } : { includePinned: true }),
    })
    if (!liveRef.current || seq !== refreshSeq.current) return
    if (list.ok) {
      let pageSessions = list.value.sessions
      const pageMeta = {
        nativeGroups: list.value.nativeGroups,
        nativeProjects: list.value.nativeProjects,
        ungroupedCount: list.value.ungroupedCount,
      }
      applyCatalogPage(pageSessions, list.value.nextCursor, pageMeta, append, catalogToken)
      let ungroupedSectionCursor: { cursor?: string; exhausted: boolean } | undefined
      if (
        !append
        && needsInitialUngroupedTopUp({
          sessions: pageSessions,
          ungroupedCount: list.value.ungroupedCount,
          org: orgStoreRef.current?.state,
        })
      ) {
        try {
          const topUp = await listTasksPaginated(platform, {
            limit: CATALOG_PAGE_LIMIT,
            includePinned: false,
            ungroupedOnly: true,
          })
          if (!liveRef.current || seq !== refreshSeq.current) return
          if (topUp.ok) {
            const existingKeys = new Set(pageSessions.map(item => key(item.ref)))
            const extraUngrouped = topUp.value.sessions.filter(item => !existingKeys.has(key(item.ref)))
            if (extraUngrouped.length > 0) {
              pageSessions = [...pageSessions, ...extraUngrouped]
              applyCatalogPage(pageSessions, list.value.nextCursor, pageMeta, false, catalogToken)
            }
            ungroupedSectionCursor = topUp.value.nextCursor
              ? { cursor: topUp.value.nextCursor, exhausted: false }
              : { exhausted: true }
          }
        } catch { /* Older Hosts rejecting ungroupedOnly gracefully keep Page 1 sessions. */ }
      }
      if (!append && ungroupedSectionCursor) {
        sectionCursorsRef.current.set(`::${CUSTOM_UNGROUPED_SECTION_ID}`, ungroupedSectionCursor)
        if (ungroupedSectionCursor.exhausted && !activeServerFilterRef.current.hasFilter) {
          setExhaustedSections(
            prev => (prev.has(CUSTOM_UNGROUPED_SECTION_ID) ? prev : new Set([...prev, CUSTOM_UNGROUPED_SECTION_ID])),
          )
        }
      }
      return { listOk: true, sessions: pageSessions, hasMore: Boolean(list.value.nextCursor) }
    }
    setCatalogLoaded(true)
    throw Error(list.error.code)
  }

  const loadMorePage = async () => {
    if (loadingMoreRef.current || !caps.includes('tasks.catalog.read')) return

    const activeFilter = activeServerFilterRef.current
    if (activeFilter.hasFilter) {
      const requestedSig = lastServerFilterSigRef.current
      const overlay = serverFilterOverlayRef.current
      const overlayCursor = overlay && overlay.sig === requestedSig ? overlay.nextCursor : undefined
      if (!overlayCursor || failedMoreCursorRef.current === overlayCursor) return
      loadingMoreRef.current = true
      setLoadingMore(true)
      try {
        const catalogToken = archiveGuardRef.current.captureSnapshot()
        const list = await listTasksPaginated(platform, {
          limit: CATALOG_PAGE_LIMIT,
          cursor: overlayCursor,
          ...activeFilter.listPatch,
        })
        if (
          !liveRef.current
          || lastServerFilterSigRef.current !== requestedSig
          || serverFilterOverlayRef.current?.nextCursor !== overlayCursor
        ) {
          return
        }
        if (list.ok) {
          const archivedNow = orgStoreRef.current?.state.archivedSessions
          const freshCatalog = filterActiveCatalogRows(
            list.value.sessions,
            archivedNow,
            archiveGuardRef.current,
            catalogToken,
          )
          const currentOverlay = serverFilterOverlayRef.current
          const mergedSessions = [
            ...new Map(
              [...(currentOverlay?.sessions ?? []), ...freshCatalog].map(s => [key(s.ref), s]),
            ).values(),
          ]
          const nextCursor = list.value.sessions.length === 0 ? undefined : list.value.nextCursor
          const nextOverlay: ServerFilterOverlay = {
            sig: requestedSig,
            filterPatch: activeFilter.listPatch,
            sessions: mergedSessions,
            nextCursor,
            ...(currentOverlay?.sig === requestedSig && currentOverlay.meta ? { meta: currentOverlay.meta } : {}),
          }
          serverFilterOverlayRef.current = nextOverlay
          setServerFilterOverlay(nextOverlay)
          failedMoreCursorRef.current = undefined
        } else {
          failedMoreCursorRef.current = overlayCursor
          setError(diagnostic(Error(list.error.code), t))
        }
      } catch (e) {
        failedMoreCursorRef.current = overlayCursor
        if (liveRef.current) setError(diagnostic(e, t))
      } finally {
        loadingMoreRef.current = false
        if (liveRef.current) setLoadingMore(false)
      }
      return
    }

    if (!cursorRef.current || failedMoreCursorRef.current === cursorRef.current) return
    const requestedCursor = cursorRef.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    try {
      const catalogToken = archiveGuardRef.current.captureSnapshot()
      const list = await listTasksPaginated(platform, {
        limit: CATALOG_PAGE_LIMIT,
        cursor: requestedCursor,
      })
      if (!liveRef.current || cursorRef.current !== requestedCursor) return
      if (list.ok) {
        applyCatalogPage(
          list.value.sessions,
          list.value.nextCursor,
          { nativeGroups, nativeProjects },
          true,
          catalogToken,
        )
      } else {
        failedMoreCursorRef.current = requestedCursor
        setError(diagnostic(Error(list.error.code), t))
      }
    } catch (e) {
      failedMoreCursorRef.current = requestedCursor
      if (liveRef.current) setError(diagnostic(e, t))
    } finally {
      loadingMoreRef.current = false
      if (liveRef.current) setLoadingMore(false)
    }
  }

  const loadSectionSessions = async (sectionId: string, filter: NativeSectionFilter) => {
    if (!caps.includes('tasks.catalog.read')) return
    const sig = lastServerFilterSigRef.current
    const activeFilter = activeServerFilterRef.current
    const sectionCursorKey = `${sig}::${sectionId}`
    if (sectionInFlightRef.current.has(sectionCursorKey)) return
    const existing = sectionCursorsRef.current.get(sectionCursorKey)
    if (existing?.exhausted) return

    sectionInFlightRef.current.set(sectionCursorKey, sectionId)
    syncLoadingSections()
    const startSeq = refreshSeq.current
    try {
      const catalogToken = archiveGuardRef.current.captureSnapshot()
      const filterParams: ExtendedTasksListInput = filter.kind === 'native-group'
        ? { groupName: filter.groupName }
        : filter.kind === 'project'
        ? {
          projectName: filter.projectName,
          ...(filter.excludeNativeGroups ? { ungroupedOnly: true } : {}),
        }
        : { ungroupedOnly: true }
      const requestInput: ExtendedTasksListInput = {
        limit: CATALOG_PAGE_LIMIT,
        includePinned: false,
        ...filterParams,
        ...activeFilter.listPatch,
        ...(existing?.cursor ? { cursor: existing.cursor } : {}),
      }
      let list
      try {
        list = await listTasksPaginated(platform, requestInput)
      } catch {
        // Older Host rejected new filter parameters; fall back to paginated fetch respecting active server filter.
        await loadMorePage()
        return
      }
      if (!liveRef.current || refreshSeq.current !== startSeq || lastServerFilterSigRef.current !== sig) return
      if (!list.ok) {
        if (!existing?.cursor && (list.error.code === 'invalid-request' || list.error.code === 'adapter-unavailable')) {
          await loadMorePage()
          return
        }
        setError(diagnostic(Error(list.error.code), t))
        return
      }
      const archivedNow = orgStoreRef.current?.state.archivedSessions
      const freshCatalog = filterActiveCatalogRows(
        list.value.sessions,
        archivedNow,
        archiveGuardRef.current,
        catalogToken,
      )
      const knownKeys = new Set<string>([
        ...sessionsRef.current.map(s => key(s.ref)),
        ...(activeFilter.hasFilter
          ? (serverFilterOverlayRef.current?.sessions ?? []).map(s => key(s.ref))
          : []),
      ])
      const newKeyCount = freshCatalog.reduce((count, s) => (knownKeys.has(key(s.ref)) ? count : count + 1), 0)

      if (activeFilter.hasFilter) {
        if (freshCatalog.length > 0) {
          const currentOverlay = serverFilterOverlayRef.current
          const mergedSessions = [
            ...new Map(
              [...(currentOverlay?.sessions ?? []), ...freshCatalog].map(s => [key(s.ref), s]),
            ).values(),
          ]
          const nextOverlay: ServerFilterOverlay = {
            sig,
            filterPatch: activeFilter.listPatch,
            sessions: mergedSessions,
            nextCursor: currentOverlay?.sig === sig ? currentOverlay.nextCursor : undefined,
            ...(currentOverlay?.sig === sig && currentOverlay.meta ? { meta: currentOverlay.meta } : {}),
          }
          serverFilterOverlayRef.current = nextOverlay
          setServerFilterOverlay(prev =>
            prev
              && prev.sig === nextOverlay.sig
              && prev.nextCursor === nextOverlay.nextCursor
              && areSessionListsEquivalent(prev.sessions, nextOverlay.sessions)
              ? prev
              : nextOverlay
          )
        }
      } else {
        applyCatalogPage(
          list.value.sessions,
          cursorRef.current,
          { nativeGroups, nativeProjects, ungroupedCount },
          true,
          catalogToken,
          true,
        )
        if (sectionId === CUSTOM_UNGROUPED_SECTION_ID) {
          writeCachedCatalogSnapshot(hostId, { sessions: sessionsRef.current })
        }
      }

      const nextCursor = list.value.nextCursor
      const cursorStalled = newKeyCount === 0 && existing?.cursor !== undefined && nextCursor === existing.cursor
      if (!nextCursor || list.value.sessions.length === 0 || cursorStalled) {
        sectionCursorsRef.current.set(sectionCursorKey, { exhausted: true })
        setExhaustedSections(prev => {
          if (prev.has(sectionId)) return prev
          const next = new Set(prev)
          next.add(sectionId)
          return next
        })
      } else {
        sectionCursorsRef.current.set(sectionCursorKey, { cursor: nextCursor, exhausted: false })
      }
    } finally {
      sectionInFlightRef.current.delete(sectionCursorKey)
      if (liveRef.current) syncLoadingSections()
    }
  }

  const refreshArchivedCatalog = async () => {
    if (!caps.includes('tasks.catalog.read')) return
    try {
      const list = await listTasksPaginated(platform, { limit: 60, includeArchived: true })
      if (!liveRef.current || !list.ok) return
      const discovered = list.value.sessions.filter(s => readNativeSessionMetadata(s).archived)
      setArchivedCatalogSessions(discovered)
      writeCachedCatalogSnapshot(hostId, { archivedCatalogSessions: discovered })
    } catch {
      /* Fallback gracefully to plugin-persisted archivedSessions on older Hosts. */
    }
  }

  const setSessions: Dispatch<SetStateAction<readonly CordisXSessionSummary[]>> = update => {
    setBaseSessions(old => {
      const next = typeof update === 'function' ? update(old) : update
      sessionsRef.current = next
      return next
    })
    if (typeof update === 'function' && serverFilterOverlayRef.current) {
      setServerFilterOverlay(current => {
        if (!current) return current
        const next = update(current.sessions)
        if (areSessionListsEquivalent(current.sessions, next)) return current
        const updated: ServerFilterOverlay = { ...current, sessions: next }
        serverFilterOverlayRef.current = updated
        return updated
      })
    }
  }

  const sessions = (() => {
    if (!serverFilterOverlay || serverFilterOverlay.sessions.length === 0) {
      mergedSessionsCacheRef.current = undefined
      return baseSessions
    }
    const cached = mergedSessionsCacheRef.current
    if (cached && cached.base === baseSessions && cached.overlay === serverFilterOverlay.sessions) {
      return cached.merged
    }
    const merged = mergeSessionLists(baseSessions, serverFilterOverlay.sessions)
    mergedSessionsCacheRef.current = { base: baseSessions, overlay: serverFilterOverlay.sessions, merged }
    return merged
  })()

  const canCatalogRead = caps.includes('tasks.catalog.read')
  const syncServerFilterQuery = (query: Partial<ExtendedTasksListInput>) => {
    const normalized = normalizeServerFilterQuery(query)
    const { sig } = normalized
    if (sig === lastServerFilterSigRef.current) return
    sectionCursorsRef.current.clear()
    setExhaustedSections(old => (old.size === 0 ? old : new Set()))
    failedMoreCursorRef.current = undefined
    if (!sig) {
      pendingServerFilterQueryRef.current = undefined
      serverFilterSeqRef.current += 1
      lastServerFilterSigRef.current = ''
      activeServerFilterRef.current = normalizeServerFilterQuery(undefined)
      setActiveServerFilterSig('')
      serverFilterOverlayRef.current = undefined
      setServerFilterOverlay(undefined)
      syncLoadingSections()
      setLoadingServerFilter(false)
      return
    }
    if (!canCatalogRead) {
      pendingServerFilterQueryRef.current = { ...query, ...normalized.listPatch }
      return
    }
    pendingServerFilterQueryRef.current = undefined
    lastServerFilterSigRef.current = sig
    activeServerFilterRef.current = normalized
    setActiveServerFilterSig(sig)
    serverFilterOverlayRef.current = undefined
    setServerFilterOverlay(undefined)
    syncLoadingSections()
    const seq = ++serverFilterSeqRef.current
    const startHostId = hostIdRef.current
    setLoadingServerFilter(true)
    const catalogToken = archiveGuardRef.current.captureSnapshot()
    void listTasksPaginated(platform, { limit: CATALOG_PAGE_LIMIT, ...normalized.listPatch })
      .then(list => {
        if (!liveRef.current || hostIdRef.current !== startHostId || serverFilterSeqRef.current !== seq) return
        if (!list.ok) return
        const archivedNow = orgStoreRef.current?.state.archivedSessions
        const freshCatalog = filterActiveCatalogRows(
          list.value.sessions,
          archivedNow,
          archiveGuardRef.current,
          catalogToken,
        )
        const meta: ServerFilteredCatalogMeta = {
          nativeGroups: list.value.nativeGroups,
          nativeProjects: list.value.nativeProjects,
          ...(list.value.ungroupedCount !== undefined ? { ungroupedCount: list.value.ungroupedCount } : {}),
        }
        const nextOverlay: ServerFilterOverlay = {
          sig,
          filterPatch: normalized.listPatch,
          sessions: freshCatalog,
          nextCursor: list.value.sessions.length === 0 ? undefined : list.value.nextCursor,
          meta,
        }
        serverFilterOverlayRef.current = nextOverlay
        setServerFilterOverlay(prev =>
          prev
            && prev.sig === sig
            && prev.nextCursor === nextOverlay.nextCursor
            && areJsonValuesEqual(prev.meta, meta)
            && areSessionListsEquivalent(prev.sessions, freshCatalog)
            ? prev
            : nextOverlay
        )
      })
      .catch(() => {
        /* Fail silently and keep current client-filtered view intact. */
      })
      .finally(() => {
        if (liveRef.current && hostIdRef.current === startHostId && serverFilterSeqRef.current === seq) {
          setLoadingServerFilter(false)
        }
      })
  }

  useEffect(() => {
    if (!canCatalogRead || !pendingServerFilterQueryRef.current) return
    const pending = pendingServerFilterQueryRef.current
    pendingServerFilterQueryRef.current = undefined
    syncServerFilterQuery(pending)
  }, [canCatalogRead])

  const hasServerFilterQuery = activeServerFilterSig.length > 0
  const serverFilterHasMore = Boolean(
    hasServerFilterQuery
      && serverFilterOverlay
      && serverFilterOverlay.sig === activeServerFilterSig
      && serverFilterOverlay.nextCursor,
  )

  return {
    initialCachedOrg: initialCache?.org,
    initialCachedKnownLinks: initialCache?.knownContinuationLinks,
    models,
    runtimeTargets,
    runtimeDefaultPolicies,
    sessions,
    setSessions,
    archivedCatalogSessions,
    cursor,
    hasServerFilterQuery,
    serverFilterHasMore,
    serverFilterMeta: hasServerFilterQuery && serverFilterOverlay?.sig === activeServerFilterSig
      ? serverFilterOverlay.meta
      : undefined,
    ungroupedCount,
    nativeGroups,
    nativeProjects,
    catalogLoaded,
    loadingMore,
    loadingServerFilter,
    loadingSections,
    exhaustedSections,
    refresh,
    refreshRuntimeCatalog,
    loadMorePage,
    loadSectionSessions,
    syncServerFilterQuery,
    clearFailedMoreCursor: () => {
      failedMoreCursorRef.current = undefined
    },
    refreshArchivedCatalog,
  }
}
