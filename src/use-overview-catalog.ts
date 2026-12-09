import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from 'cordisx/react'
import { type ArchivedMutationTracker, mergeSessionLists, reconcileArchivedWithCatalog } from './archived-sessions.js'
import { modelSelectionKey } from './create-composer.js'
import { type Copy, diagnostic } from './locales.js'
import {
  listTasksPaginated,
  type NativeGroupDescriptor,
  type NativeProjectDescriptor,
  readNativeSessionMetadata,
} from './native-session-metadata.js'
import type { OrganizationState } from './organization.js'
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

  const legacyModelsRef = useRef<readonly CordisXModelDescriptor[]>(initialCache?.models ?? [])
  const runtimeTargetsRef = useRef<readonly RuntimeTarget[]>(initialCache?.runtimeTargets ?? [])
  runtimeTargetsRef.current = runtimeTargets
  const sessionsRef = useRef<readonly CordisXSessionSummary[]>(sessions)
  sessionsRef.current = sessions
  const cursorRef = useRef<string | undefined>(cursor)
  cursorRef.current = cursor
  const loadingMoreRef = useRef(false)
  const failedMoreCursorRef = useRef<string | undefined>(undefined)
  const refreshSeq = useRef(0)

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
    },
    append: boolean,
    catalogToken: ReturnType<ArchivedMutationTracker['captureSnapshot']>,
  ) => {
    const store = orgStoreRef.current
    const archivedNow = store?.state.archivedSessions
    const activeCatalog = catalogSessions.filter(s => !readNativeSessionMetadata(s).archived)
    const freshCatalog = archivedNow
      ? activeCatalog.filter(s =>
        !(Object.hasOwn(archivedNow, key(s.ref))
          && archiveGuardRef.current.isStaleForSession(s.ref, catalogToken))
      )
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
    setCursor(nextCursor)
    cursorRef.current = nextCursor
    failedMoreCursorRef.current = undefined
    if (!append) {
      setNativeGroups(old => (areJsonValuesEqual(old, pageMeta.nativeGroups) ? old : pageMeta.nativeGroups))
      setNativeProjects(old => (areJsonValuesEqual(old, pageMeta.nativeProjects) ? old : pageMeta.nativeProjects))
      writeCachedCatalogSnapshot(hostId, {
        sessions: nextMergedSessions,
        nextCursor,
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

  const refresh = async (append = false) => {
    const seq = ++refreshSeq.current
    if (!append && caps.includes('models.read')) {
      void fetchRuntimeCatalog(platform).then(catalogResult => {
        if (!liveRef.current || seq !== refreshSeq.current || catalogResult === undefined) return
        const { targets, rawCatalog } = catalogResult
        runtimeTargetsRef.current = targets
        setRuntimeTargets(old => (areJsonValuesEqual(old, targets) ? old : targets))
        const nextPolicies = readCatalogRuntimeDefaultPolicies(rawCatalog)
        setRuntimeDefaultPolicies(old => (areJsonValuesEqual(old, nextPolicies) ? old : nextPolicies))
        const merged = mergeRuntimeTargetModels(legacyModelsRef.current, targets)
        setModels(old => (areJsonValuesEqual(old, merged) ? old : merged))
        writeCachedCatalogSnapshot(hostId, { runtimeTargets: targets, models: merged })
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
      void platform.models.list().then(result => {
        if (!liveRef.current || seq !== refreshSeq.current) return
        if (!result.ok) {
          setError(diagnostic(Error(result.error.code), t))
          return
        }
        legacyModelsRef.current = result.value.models
        const merged = mergeRuntimeTargetModels(result.value.models, runtimeTargetsRef.current)
        setModels(old => (areJsonValuesEqual(old, merged) ? old : merged))
        writeCachedCatalogSnapshot(hostId, { models: merged })
        if (!getChosenModel() && runtimeTargetsRef.current.length === 0) {
          const advertisedDefault = result.value.models.find(item => item.isDefault) ?? result.value.models[0]
          if (advertisedDefault) {
            chooseModel(modelSelectionKey(advertisedDefault))
            setProviderFilter(advertisedDefault.ref.providerId)
          }
        }
      }).catch(e => {
        if (liveRef.current && seq === refreshSeq.current) setError(diagnostic(e, t))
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
    models,
    runtimeTargets,
    runtimeDefaultPolicies,
    sessions,
    setSessions,
    archivedCatalogSessions,
    cursor,
    nativeGroups,
    nativeProjects,
    catalogLoaded,
    loadingMore,
    refresh,
    loadMorePage,
    clearFailedMoreCursor: () => {
      failedMoreCursorRef.current = undefined
    },
    refreshArchivedCatalog,
  }
}
