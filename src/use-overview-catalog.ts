import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from 'cordisx/react'
import {
  type ArchivedMutationTracker,
  isLocalArchivedRecord,
  mergeSessionLists,
  reconcileArchivedWithCatalog,
} from './archived-sessions.js'
import { modelSelectionKey } from './create-composer.js'
import { type Copy, diagnostic } from './locales.js'
import {
  type ExtendedTasksListInput,
  listTasksPaginated,
  type NativeGroupDescriptor,
  type NativeProjectDescriptor,
  readNativeSessionMetadata,
} from './native-session-metadata.js'
import type { NativeSectionFilter, OrganizationState } from './organization.js'
import type { OrganizationStore } from './organization-store.js'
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
import { key } from './session.js'
import { useLiveSidebarStatusStream } from './live-session-stream.js'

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
}

export type RefreshCatalogOptions = {
  readonly forceRuntimeCatalog?: boolean
}

export type RefreshRuntimeCatalogOptions = {
  readonly force?: boolean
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
}: Params) {
  const initialCache = readCachedCatalogSnapshot(hostId)
  const [models, setModels] = useState<readonly CordisXModelDescriptor[]>(() => initialCache?.models ?? [])
  const [runtimeTargets, setRuntimeTargets] = useState<readonly RuntimeTarget[]>(
    () => initialCache?.runtimeTargets ?? [],
  )
  const [runtimeDefaultPolicies, setRuntimeDefaultPolicies] = useState<RuntimeDefaultPolicyMap>({})
  const [sessions, setSessions] = useState<readonly CordisXSessionSummary[]>(() => initialCache?.sessions ?? [])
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
  const [loadingSections, setLoadingSections] = useState<ReadonlySet<string>>(() => new Set())
  const [exhaustedSections, setExhaustedSections] = useState<ReadonlySet<string>>(() => new Set())

  const legacyModelsRef = useRef<readonly CordisXModelDescriptor[]>(initialCache?.models ?? [])
  const runtimeTargetsRef = useRef<readonly RuntimeTarget[]>(initialCache?.runtimeTargets ?? [])
  runtimeTargetsRef.current = runtimeTargets
  const sessionsRef = useRef<readonly CordisXSessionSummary[]>(sessions)
  sessionsRef.current = sessions
  const cursorRef = useRef<string | undefined>(cursor)
  cursorRef.current = cursor
  const loadingMoreRef = useRef(false)
  const failedMoreCursorRef = useRef<string | undefined>(undefined)
  const sectionCursorsRef = useRef<Map<string, { cursor?: string; exhausted: boolean }>>(new Map())
  const sectionInFlightRef = useRef<Set<string>>(new Set())
  const hostIdRef = useRef(hostId)
  const refreshSeq = useRef(0)
  const runtimeCatalogSeqRef = useRef(0)
  const runtimeCatalogInFlightRef = useRef<
    { readonly hostId: string; readonly seq: number; readonly promise: Promise<void> } | undefined
  >(undefined)
  const modelsListSeqRef = useRef(0)

  useEffect(() => {
    if (hostIdRef.current === hostId) return
    hostIdRef.current = hostId
    runtimeCatalogSeqRef.current += 1
    runtimeCatalogInFlightRef.current = undefined
    modelsListSeqRef.current += 1
    const nextCache = readCachedCatalogSnapshot(hostId)
    const nextTargets = nextCache?.runtimeTargets ?? []
    const nextModels = nextCache?.models ?? []
    legacyModelsRef.current = nextModels
    runtimeTargetsRef.current = nextTargets
    setRuntimeTargets(nextTargets)
    setRuntimeDefaultPolicies({})
    setModels(nextModels)
  }, [hostId])

  useLiveSidebarStatusStream({
    platform,
    liveRef,
    setSessions,
    sessionsRef,
  })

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
  ) => {
    const store = orgStoreRef.current
    const archivedNow = store?.state.archivedSessions
    const activeCatalog = catalogSessions.filter(s => !readNativeSessionMetadata(s).archived)
    const freshCatalog = archivedNow
      ? activeCatalog.filter(s => {
        const record = archivedNow[key(s.ref)]
        if (!record) return true
        if (isLocalArchivedRecord(record)) return false
        return !archiveGuardRef.current.isStaleForSession(s.ref, catalogToken)
      })
      : activeCatalog

    const computeMergedSessions = (old: readonly CordisXSessionSummary[]): readonly CordisXSessionSummary[] => {
      const preservedRestored = old.filter(row =>
        !(archivedNow && Object.hasOwn(archivedNow, key(row.ref)))
        && archiveGuardRef.current.isStaleForSession(row.ref, catalogToken)
      )
      const base = append
        ? [...new Map([...old, ...freshCatalog].map(s => [key(s.ref), s])).values()]
        : freshCatalog
      return mergeSessionLists(preservedRestored, base)
    }

    const nextMergedSessions = computeMergedSessions(sessionsRef.current)
    sessionsRef.current = nextMergedSessions
    setSessions(old => {
      const next = computeMergedSessions(old)
      return areSessionListsEquivalent(old, next) ? old : next
    })
    if (!preserveMainCursor) {
      setCursor(nextCursor)
      cursorRef.current = nextCursor
      failedMoreCursorRef.current = undefined
    }
    if (!append) {
      sectionCursorsRef.current.clear()
      setExhaustedSections(old => (old.size === 0 ? old : new Set()))
      setUngroupedCount(pageMeta.ungroupedCount)
      setNativeGroups(old => (areJsonValuesEqual(old, pageMeta.nativeGroups) ? old : pageMeta.nativeGroups))
      setNativeProjects(old => (areJsonValuesEqual(old, pageMeta.nativeProjects) ? old : pageMeta.nativeProjects))
      writeCachedCatalogSnapshot(hostId, {
        sessions: nextMergedSessions,
        nextCursor,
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
      applyCatalogPage(
        list.value.sessions,
        list.value.nextCursor,
        {
          nativeGroups: list.value.nativeGroups,
          nativeProjects: list.value.nativeProjects,
          ungroupedCount: list.value.ungroupedCount,
        },
        append,
        catalogToken,
      )
      return {
        listOk: true,
        sessions: list.value.sessions,
        hasMore: Boolean(list.value.nextCursor),
      }
    }
    setCatalogLoaded(true)
    throw Error(list.error.code)
  }

  const loadMorePage = async () => {
    if (
      loadingMoreRef.current
      || !cursorRef.current
      || failedMoreCursorRef.current === cursorRef.current
      || !caps.includes('tasks.catalog.read')
    ) {
      return
    }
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
    if (sectionInFlightRef.current.has(sectionId)) return
    const existing = sectionCursorsRef.current.get(sectionId)
    if (existing?.exhausted) return

    sectionInFlightRef.current.add(sectionId)
    setLoadingSections(new Set(sectionInFlightRef.current))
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
        ...(existing?.cursor ? { cursor: existing.cursor } : {}),
      }
      let list
      try {
        list = await listTasksPaginated(platform, requestInput)
      } catch {
        // Older Host rejected new filter parameters; fall back to chronological page fetch.
        await loadMorePage()
        return
      }
      if (!liveRef.current || refreshSeq.current !== startSeq) return
      if (!list.ok) {
        if (!existing?.cursor && (list.error.code === 'invalid-request' || list.error.code === 'adapter-unavailable')) {
          await loadMorePage()
          return
        }
        setError(diagnostic(Error(list.error.code), t))
        return
      }
      applyCatalogPage(
        list.value.sessions,
        cursorRef.current,
        { nativeGroups, nativeProjects, ungroupedCount },
        true,
        catalogToken,
        true,
      )
      if (list.value.nextCursor) {
        sectionCursorsRef.current.set(sectionId, { cursor: list.value.nextCursor, exhausted: false })
      } else {
        sectionCursorsRef.current.set(sectionId, { exhausted: true })
        setExhaustedSections(prev => {
          const next = new Set(prev)
          next.add(sectionId)
          return next
        })
      }
    } finally {
      sectionInFlightRef.current.delete(sectionId)
      if (liveRef.current) setLoadingSections(new Set(sectionInFlightRef.current))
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
    ungroupedCount,
    nativeGroups,
    nativeProjects,
    catalogLoaded,
    loadingMore,
    loadingSections,
    exhaustedSections,
    refresh,
    refreshRuntimeCatalog,
    loadMorePage,
    loadSectionSessions,
    clearFailedMoreCursor: () => {
      failedMoreCursorRef.current = undefined
    },
    refreshArchivedCatalog,
  }
}
