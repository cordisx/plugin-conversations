import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { type Dispatch, type RefObject, type SetStateAction, useEffect } from 'cordisx/react'
import type { ArchivedMutationTracker } from './archived-sessions.js'
import { readInBackground } from './background-read.js'
import { type ConversationRoute, shouldApplyStartupRestore } from './conversation-route.js'
import { type Copy, diagnostic } from './locales.js'
import type { OrganizationState } from './organization.js'
import { OrganizationStore } from './organization-store.js'
import { pickInitialLocalCwd, type RuntimeTarget } from './runtime-targets.js'
import { areJsonValuesEqual, writeCachedCatalogSnapshot } from './session-cache.js'
import {
  type Draft,
  Notebook,
  type PendingCreateFileMigrationRecord,
  readPendingCreateFileMigrations,
  type Ref,
  resolveRestoredSelection,
  type ViewMode,
} from './session.js'

type StartupLatestSnapshot = {
  readonly route?: ConversationRoute
  readonly routeKey: string
  readonly createDraft: Draft
  readonly runtimeTargets: readonly RuntimeTarget[]
}

type Params = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly hostId: string
  readonly caps: readonly string[]
  readonly liveRef: RefObject<boolean>
  readonly userInteractedRef: RefObject<boolean>
  readonly latestRef: RefObject<StartupLatestSnapshot>
  readonly journalRef: RefObject<Notebook | undefined>
  readonly orgStoreRef: RefObject<OrganizationStore | undefined>
  readonly pendingOrgEditsRef: RefObject<Array<(state: OrganizationState) => OrganizationState>>
  readonly archiveGuardRef: RefObject<ArchivedMutationTracker>
  readonly persistOrgEdit: (store: OrganizationStore, edit: (state: OrganizationState) => OrganizationState) => void
  readonly refreshCatalog: () => Promise<
    | {
      readonly listOk: boolean
      readonly sessions: readonly CordisXSessionSummary[]
      readonly hasMore: boolean
    }
    | undefined
  >
  readonly setOrg: Dispatch<SetStateAction<OrganizationState>>
  readonly setError: Dispatch<SetStateAction<string>>
  readonly setPending: Dispatch<SetStateAction<boolean>>
  readonly setPendingCreateMigrations: Dispatch<SetStateAction<readonly PendingCreateFileMigrationRecord[]>>
  readonly onMigrateLegacyReceipt?: (journal: Notebook) => Promise<void>
  readonly setCreateDraft: Dispatch<SetStateAction<Draft>>
  readonly setCwd: Dispatch<SetStateAction<string>>
  readonly select: Dispatch<SetStateAction<Ref | undefined>>
  readonly createMode: Dispatch<SetStateAction<boolean>>
  readonly setMobileList: Dispatch<SetStateAction<boolean>>
  readonly persistViewState: (next: {
    readonly selectedSession?: Ref | null
    readonly activeView?: ViewMode | null
  }) => void
}

/**
 * Opens persisted creation journal and organization state on mount, replays
 * pre-load org edits, subscribes remote org changes, refreshes the catalog,
 * and restores the initial selection/create view when the user has not interacted.
 */
export function useOverviewStartup({
  t,
  platform,
  documents,
  hostId,
  caps,
  liveRef,
  userInteractedRef,
  latestRef,
  journalRef,
  orgStoreRef,
  pendingOrgEditsRef,
  archiveGuardRef,
  persistOrgEdit,
  refreshCatalog,
  setOrg,
  setError,
  setPending,
  setPendingCreateMigrations,
  onMigrateLegacyReceipt,
  setCreateDraft,
  setCwd,
  select,
  createMode,
  setMobileList,
  persistViewState,
}: Params) {
  useEffect(() => {
    liveRef.current = true
    const initialRouteKey = latestRef.current.routeKey
    const canRestore = () =>
      shouldApplyStartupRestore({
        live: liveRef.current,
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
            if (liveRef.current) setError(diagnostic(e, t))
            return undefined
          }),
        ])
        journalRef.current = openedJournal
        if (openedOrg && liveRef.current) {
          orgStoreRef.current = openedOrg
          const queuedEdits = pendingOrgEditsRef.current.splice(0)
          if (queuedEdits.length > 0) {
            const replay = (state: OrganizationState) => queuedEdits.reduce((acc, fn) => fn(acc), state)
            const replayed = replay(openedOrg.state)
            setOrg(replayed)
            writeCachedCatalogSnapshot(hostId, { org: replayed })
            persistOrgEdit(openedOrg, replay)
          } else {
            setOrg(current => (areJsonValuesEqual(current, openedOrg.state) ? current : openedOrg.state))
            writeCachedCatalogSnapshot(hostId, { org: openedOrg.state })
          }
          unsubscribeOrg = openedOrg.subscribeRemote(nextState => {
            archiveGuardRef.current.noteExternalChange()
            if (liveRef.current) {
              setOrg(current => (areJsonValuesEqual(current, nextState) ? current : nextState))
              writeCachedCatalogSnapshot(hostId, { org: nextState })
            }
          })
        }
        if (!liveRef.current) return
        const hasLegacyReceipt = !!openedJournal.data.receipt
        setPending(hasLegacyReceipt && !onMigrateLegacyReceipt)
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
        const fetched = await refreshCatalog()
        if (!liveRef.current) return
        if (hasLegacyReceipt && onMigrateLegacyReceipt) {
          await onMigrateLegacyReceipt(openedJournal)
          if (!liveRef.current) return
        }
        const hydrateDefaultCwd = () => {
          const inheritedCwd = pickInitialLocalCwd(
            fetched?.sessions ?? [],
            persisted,
            latestRef.current.runtimeTargets,
          )
          if (inheritedCwd) setCwd(current => current.trim() ? current : inheritedCwd)
        }
        const routeKind = latestRef.current.route?.view.kind
        if (routeKind === 'create' || routeKind === 'list' || (persistedView === 'create' && canRestore())) {
          hydrateDefaultCwd()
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
            return
          }
          if (resolution.clearPersisted) {
            persistViewState({ selectedSession: null, activeView: null })
          }
        }
        if (!latestRef.current.route) hydrateDefaultCwd()
      } catch (e) {
        if (liveRef.current) setError(diagnostic(e, t))
      }
    })()
    return () => {
      liveRef.current = false
      unsubscribeOrg?.()
    }
  }, [])
}
