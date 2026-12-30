import type {
  CordisXPlatform,
  CordisXPlatformCapability,
  CordisXSessionProjection,
  CordisXSessionSummary,
} from 'cordisx/contracts'
import { type Dispatch, type RefObject, type SetStateAction, useRef, useState } from 'cordisx/react'
import {
  applyObservedSessionToList,
  type ArchivedMutationTracker,
  type ArchivedMutator,
  isLocalArchivedRecord,
  isLocallyArchivedSession,
  mergeArchivedReconcile,
  mergeSessionLists,
  observeArchivedSummary,
  projectionToSummary,
  reconcileArchivedInBackground,
  type ReconcileSnapshotToken,
  shouldAcceptObservedSession,
} from './archived-sessions.js'
import { executeArchiveOrRestoreWithFallback } from './local-archive.js'
import type { ConversationView } from './conversation-route.js'
import type { Copy } from './locales.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import {
  applyBatchAddSessionTag,
  applyBatchCreateGroupAndMove,
  applyBatchHideSessions,
  applyBatchSetSessionGroup,
  type BatchGroupMoveItem,
} from './sidebar-multiselect.js'
import {
  hideSession,
  setSidebarRulesState,
  type SidebarRulesState,
  unhideAllInSection,
  unhideSession,
} from './organization-hidden-rules.js'
import {
  createGroup,
  deleteGroup,
  hasNativeBucketMetadata,
  moveSession,
  moveSessionByDelta,
  type OrganizationState,
  renameGroup,
  reorderSections,
  setAllSectionsCollapsed,
  setGroupMode,
  setSessionCustomTitle,
  setSessionGroup,
  setSessionTags,
  toggleProjectPin,
  toggleSectionCollapsed,
  toggleSessionPin,
} from './organization.js'
import type { OrganizationStore } from './organization-store.js'
import {
  createActionCooldownGate,
  deleteNativeSession,
  forkNativeSession,
  formatSessionAsMarkdown,
  renameNativeSession,
  writeTextToClipboard,
} from './session-menu-actions.js'
import { buildLiveTurnHandoff, type InitialLiveTurnHandoff } from './chat-pane-types.js'
import { extractLinkedEdgesFromSession, type LinkedContinuationEdge } from './continuation-chain.js'
import { key, normalizeSessionRef, type Ref, same, type ViewMode } from './session.js'
import type { PendingSideArchiveState } from './side-archive-dialog.js'
import { resolveLinkedSideSessionsForAction } from './side-conversation-relations.js'

type Params = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly caps: readonly CordisXPlatformCapability[]
  readonly org: OrganizationState
  readonly activeSessions?: readonly CordisXSessionSummary[]
  readonly archivedCatalogSessions?: readonly CordisXSessionSummary[]
  readonly onCloseRightDockPanesForSessions?: (sessionKeys: ReadonlySet<string>) => void
  readonly selected?: Ref
  readonly liveRef: RefObject<boolean>
  readonly orgStoreRef: RefObject<OrganizationStore | undefined>
  readonly archiveGuardRef: RefObject<ArchivedMutationTracker>
  readonly setOrg: Dispatch<SetStateAction<OrganizationState>>
  readonly mutateOrg: (edit: (state: OrganizationState) => OrganizationState) => void
  readonly work: (f: () => Promise<unknown>) => Promise<void>
  readonly setError: Dispatch<SetStateAction<string>>
  readonly setSessions: Dispatch<SetStateAction<readonly CordisXSessionSummary[]>>
  readonly setSearchHits: Dispatch<SetStateAction<readonly CordisXSessionSummary[]>>
  readonly setChatSyncSeq: Dispatch<SetStateAction<number>>
  readonly select: Dispatch<SetStateAction<Ref | undefined>>
  readonly setMobileList: Dispatch<SetStateAction<boolean>>
  readonly navigateTo: (next: ConversationView) => boolean
  readonly persistViewState: (next: {
    readonly selectedSession?: Ref | null
    readonly activeView?: ViewMode | null
  }) => void
  readonly activateSession: (ref: Ref, notice?: string) => void
}

/**
 * Coordinates two-phase archive/restore mutations, background archive reconciliation,
 * observed chat summary updates, and cooldown-gated native list actions (rename/fork/delete).
 */
export function useOverviewSessionLifecycle({
  t,
  platform,
  caps,
  org,
  activeSessions = [],
  archivedCatalogSessions = [],
  onCloseRightDockPanesForSessions,
  selected,
  liveRef,
  orgStoreRef,
  archiveGuardRef,
  setOrg,
  mutateOrg,
  work,
  setError,
  setSessions,
  setSearchHits,
  setChatSyncSeq,
  select,
  setMobileList,
  navigateTo,
  persistViewState,
  activateSession,
}: Params) {
  const listActionCooldownRef = useRef(createActionCooldownGate())
  const [pendingSideArchive, setPendingSideArchive] = useState<PendingSideArchiveState | null>(null)

  const persistArchived: ArchivedMutator = async edit => {
    const store = orgStoreRef.current
    if (!store) throw Error('org.save.failed')
    if (store.readOnly) throw Error('org.incompatible')
    const saved = await store.mutate(state => ({
      ...state,
      archivedSessions: edit(state.archivedSessions),
    }))
    if (liveRef.current) setOrg(saved)
    return saved.archivedSessions
  }

  const executeTwoPhaseArchiveOrRestore = async (
    session: CordisXSessionSummary,
    action?: 'archive' | 'restore',
  ) => {
    const currentArchived = orgStoreRef.current?.state.archivedSessions ?? org.archivedSessions
    const existingRecord = currentArchived[key(session.ref)]
    const resolvedAction = action ?? (
      isLocalArchivedRecord(existingRecord) || session.state === 'archived' ? 'restore' : 'archive'
    )
    const canTaskControl = caps.includes('tasks.control')
    const outcome = await executeArchiveOrRestoreWithFallback({
      platform,
      canTaskControl,
      session,
      action: resolvedAction,
      existingRecord,
      currentArchived,
      persistArchived,
      guard: archiveGuardRef.current,
    })
    if (!liveRef.current) return outcome
    if (outcome.persisted) setError('')
    const updated = outcome.session
    if (outcome.action === 'archive') {
      setSessions(old => old.filter(row => !same(row.ref, updated.ref)))
      setSearchHits(old => old.filter(row => !same(row.ref, updated.ref)))
      if (selected && same(selected, updated.ref)) {
        if (navigateTo({ kind: 'list' })) return outcome
        select(undefined)
        persistViewState({ selectedSession: null, activeView: null })
        setMobileList(true)
        return outcome
      }
    } else {
      setSessions(old => [updated, ...old.filter(row => !same(row.ref, updated.ref))])
      setSearchHits(old =>
        old.some(row => same(row.ref, updated.ref))
          ? old.map(row => (same(row.ref, updated.ref) ? { ...row, ...updated } : row))
          : old
      )
    }
    if (selected && same(selected, updated.ref)) setChatSyncSeq(n => n + 1)
    return outcome
  }

  const resolveEffectiveArchiveAction = (
    session: CordisXSessionSummary,
    explicit?: 'archive' | 'restore',
  ): 'archive' | 'restore' => {
    if (explicit) return explicit
    const currentArchived = orgStoreRef.current?.state.archivedSessions ?? org.archivedSessions
    const existingRecord = currentArchived[key(session.ref)]
    return isLocalArchivedRecord(existingRecord) || session.state === 'archived' ? 'restore' : 'archive'
  }

  const executeBatchArchiveOrRestore = async (
    sessionsToProcess: readonly CordisXSessionSummary[],
    action: 'archive' | 'restore',
  ) => {
    let allPersisted = true
    for (const item of sessionsToProcess) {
      const outcome = await executeTwoPhaseArchiveOrRestore(item, action)
      if (!outcome.persisted) allPersisted = false
    }
    if (action === 'archive') {
      onCloseRightDockPanesForSessions?.(new Set(sessionsToProcess.map(item => key(item.ref))))
    }
    if (liveRef.current && !allPersisted) setError(t('archived.persist.pending'))
    return { persisted: allPersisted }
  }

  const requestArchiveOrRestoreWithLinked = (
    session: CordisXSessionSummary,
    explicitAction?: 'archive' | 'restore',
  ): Promise<{ readonly persisted: boolean }> => {
    const action = resolveEffectiveArchiveAction(session, explicitAction)
    const currentOrg = orgStoreRef.current?.state ?? org
    const linkedSessions = resolveLinkedSideSessionsForAction({
      org: currentOrg,
      parentKey: key(session.ref),
      action,
      activeSessions,
      archivedCatalogSessions,
    })
    if (linkedSessions.length > 0) {
      setPendingSideArchive({ action, parent: session, linkedSessions })
      return Promise.resolve({ persisted: true })
    }
    return work(async () => {
      const outcome = await executeTwoPhaseArchiveOrRestore(session, action)
      if (action === 'archive') {
        onCloseRightDockPanesForSessions?.(new Set([key(session.ref)]))
      }
      if (liveRef.current && !outcome.persisted) setError(t('archived.persist.pending'))
    }).then(() => ({ persisted: true }))
  }

  const confirmSideArchiveAll = async (state: PendingSideArchiveState) => {
    await work(async () => {
      await executeBatchArchiveOrRestore([state.parent, ...state.linkedSessions], state.action)
    })
  }

  const confirmSideArchiveMainOnly = async (state: PendingSideArchiveState) => {
    await work(async () => {
      await executeBatchArchiveOrRestore([state.parent], state.action)
    })
  }

  const archiveOrRestoreSession = (session: CordisXSessionSummary) => requestArchiveOrRestoreWithLinked(session)

  const syncArchivedInBackground = () => {
    const store = orgStoreRef.current
    const currentArchived = store?.state.archivedSessions ?? org.archivedSessions
    if (!caps.includes('tasks.content.read') || Object.keys(currentArchived).length === 0) return
    void reconcileArchivedInBackground(platform, currentArchived, () => liveRef.current, {
      guard: archiveGuardRef.current,
    }).then(outcome => {
      if (!liveRef.current || !outcome.changed) return
      const freshRestored = outcome.restoredSessions.filter(s =>
        !archiveGuardRef.current.isStaleForSession(s.ref, outcome.entryTokens[key(s.ref)])
      )
      if (freshRestored.length > 0) {
        setSessions(old => mergeSessionLists(freshRestored, old))
      }
      mutateOrg(state => ({
        ...state,
        archivedSessions: mergeArchivedReconcile(state.archivedSessions, currentArchived, outcome.archived, {
          guard: archiveGuardRef.current,
          entryTokens: outcome.entryTokens,
        }),
      }))
    }).catch(() => {/* Silent background reconciliation never blocks archived access. */})
  }

  const handleForkedSession = (forked: CordisXSessionSummary) => {
    setSessions(old => [forked, ...old.filter(v => key(v.ref) !== key(forked.ref))])
    activateSession(forked.ref)
  }

  const handleDeletedSession = (deletedRef: Ref) => {
    const deletedKey = key(deletedRef)
    setSessions(old => old.filter(v => key(v.ref) !== deletedKey))
    setSearchHits(old => old.filter(v => key(v.ref) !== deletedKey))
    mutateOrg(state => {
      const archived = { ...state.archivedSessions }
      delete archived[deletedKey]
      return { ...state, archivedSessions: archived }
    })
    if (selected && same(selected, deletedRef)) {
      if (navigateTo({ kind: 'list' })) return
      select(undefined)
      persistViewState({ selectedSession: null, activeView: null })
      setMobileList(true)
    }
  }

  const archiveOrRestoreFromList = (session: CordisXSessionSummary) =>
    void listActionCooldownRef.current.run(() => archiveOrRestoreSession(session))

  const batchArchiveFromList = (sessions: readonly CordisXSessionSummary[]) => {
    if (sessions.length === 0) return
    void listActionCooldownRef.current.run(() => work(() => executeBatchArchiveOrRestore(sessions, 'archive')))
  }

  const renameSessionFromList = (session: CordisXSessionSummary, title: string) =>
    void listActionCooldownRef.current.run(() =>
      work(async () => {
        const updated = await renameNativeSession(platform, session.ref, title)
        if (!liveRef.current) return
        if (orgStoreRef.current?.state.sessions[key(session.ref)]?.customTitle) {
          mutateOrg(state => setSessionCustomTitle(state, session.ref, ''))
        }
        setSessions(rows => applyObservedSessionToList(rows, updated, { insertMissing: false }))
        setSearchHits(rows => applyObservedSessionToList(rows, updated, { insertMissing: false }))
        if (selected && same(selected, session.ref)) setChatSyncSeq(n => n + 1)
      })
    )

  const forkSessionFromList = (session: CordisXSessionSummary) =>
    void listActionCooldownRef.current.run(() =>
      work(async () => {
        const forked = await forkNativeSession(platform, session.ref)
        if (liveRef.current) handleForkedSession(forked)
      })
    )

  const deleteSessionFromList = async (session: CordisXSessionSummary) => {
    await listActionCooldownRef.current.run(() =>
      work(async () => {
        await deleteNativeSession(platform, session.ref)
        if (liveRef.current) handleDeletedSession(session.ref)
      })
    )
  }

  const copySessionMarkdownFromList = async (
    session: CordisXSessionSummary,
    activeProjection?: CordisXSessionProjection,
    customTitle?: string,
  ): Promise<void> => {
    let projection: CordisXSessionProjection | undefined = activeProjection && same(activeProjection.ref, session.ref)
      ? activeProjection
      : undefined
    if (!projection) {
      const res = await platform.tasks.read({ session: session.ref })
      if (!res.ok) throw Error(res.error.code)
      projection = res.value
    }
    await writeTextToClipboard(formatSessionAsMarkdown(projection, customTitle))
  }

  const handleObservedChatSummary = (chat: CordisXSessionProjection, token?: ReconcileSnapshotToken) => {
    const guardOpts = { guard: archiveGuardRef.current, token }
    if (!shouldAcceptObservedSession(chat.ref, guardOpts)) return
    const summary = projectionToSummary(chat)
    const currentArchived = orgStoreRef.current?.state.archivedSessions ?? org.archivedSessions
    const nextArchived = observeArchivedSummary(currentArchived, summary, guardOpts)
    if (nextArchived !== currentArchived) {
      mutateOrg(state => ({
        ...state,
        archivedSessions: observeArchivedSummary(state.archivedSessions, summary, guardOpts),
      }))
    }
    if (isLocallyArchivedSession(nextArchived, summary.ref)) {
      setSessions(rows => rows.filter(row => !same(row.ref, summary.ref)))
      setSearchHits(rows => rows.filter(row => !same(row.ref, summary.ref)))
      return
    }
    setSessions(rows => applyObservedSessionToList(rows, summary, { ...guardOpts, insertMissing: true }))
    setSearchHits(rows => applyObservedSessionToList(rows, summary, { ...guardOpts, insertMissing: false }))
  }

  const sharedSessionHandlers = {
    onArchiveSession: (chat: CordisXSessionProjection) =>
      requestArchiveOrRestoreWithLinked(projectionToSummary(chat), 'archive'),
    onRestoreSession: (chat: CordisXSessionProjection) =>
      requestArchiveOrRestoreWithLinked(projectionToSummary(chat), 'restore'),
    onForkedSession: handleForkedSession,
    onDeletedSession: handleDeletedSession,
  }

  return {
    executeTwoPhaseArchiveOrRestore,
    requestArchiveOrRestoreWithLinked,
    sharedSessionHandlers,
    pendingSideArchive,
    closePendingSideArchive: () => setPendingSideArchive(null),
    confirmSideArchiveAll,
    confirmSideArchiveMainOnly,
    archiveOrRestoreFromList,
    batchArchiveFromList,
    syncArchivedInBackground,
    handleForkedSession,
    handleDeletedSession,
    renameSessionFromList,
    forkSessionFromList,
    deleteSessionFromList,
    copySessionMarkdownFromList,
    handleObservedChatSummary,
  }
}

export function buildOverviewChatOrgHandlers(input: {
  readonly findSessionSummary: (ref: Ref) => CordisXSessionSummary | undefined
  readonly getInheritedPinnedHeadKeys: () => ReadonlySet<string>
  readonly getInheritedGroupHeadKeys: () => ReadonlySet<string>
  readonly mutateOrg: (edit: (state: OrganizationState) => OrganizationState) => void
}) {
  return {
    onTogglePin: (ref: Ref) => {
      const matched = input.findSessionSummary(ref)
      const nativePinned = (matched ? readNativeSessionMetadata(matched).pinned : false)
        || input.getInheritedPinnedHeadKeys().has(key(ref))
      input.mutateOrg(state => toggleSessionPin(state, ref, nativePinned))
    },
    onHideSession: (ref: Ref) => input.mutateOrg(state => hideSession(state, ref)),
    onUnhideSession: (ref: Ref) => input.mutateOrg(state => unhideSession(state, ref, false)),
    onSetCustomTitle: (ref: Ref, title: string) => input.mutateOrg(state => setSessionCustomTitle(state, ref, title)),
    onSetSessionGroup: (ref: Ref, groupId: string | null) => {
      const matched = input.findSessionSummary(ref)
      const hasNative = (matched ? hasNativeBucketMetadata(matched) : false)
        || input.getInheritedGroupHeadKeys().has(key(ref))
      input.mutateOrg(state => setSessionGroup(state, ref, groupId, hasNative))
    },
    onCreateGroupAndMove: (name: string, ref: Ref) =>
      input.mutateOrg(state => {
        const created = createGroup(state, name)
        const matched = input.findSessionSummary(ref)
        const hasNative = matched ? hasNativeBucketMetadata(matched) : false
        return created.group ? setSessionGroup(created.state, ref, created.group.id, hasNative) : created.state
      }),
    onSetSessionTags: (ref: Ref, tags: readonly string[]) => input.mutateOrg(state => setSessionTags(state, ref, tags)),
  }
}

export function buildOverviewListOrgHandlers(input: {
  readonly findSessionSummary: (ref: Ref) => CordisXSessionSummary | undefined
  readonly getInheritedPinnedHeadKeys: () => ReadonlySet<string>
  readonly getInheritedGroupHeadKeys: () => ReadonlySet<string>
  readonly mutateOrg: (edit: (state: OrganizationState) => OrganizationState) => void
}) {
  return {
    onSetSessionCustomTitle: (ref: Ref, title: string) =>
      input.mutateOrg(state => setSessionCustomTitle(state, ref, title)),
    onGroupModeChange: (mode: OrganizationState['groupMode']) => input.mutateOrg(state => setGroupMode(state, mode)),
    onCreateGroup: (name: string) => input.mutateOrg(state => createGroup(state, name).state),
    onCreateGroupAndMove: (name: string, ref: Ref) =>
      input.mutateOrg(state => {
        const created = createGroup(state, name)
        const matched = input.findSessionSummary(ref)
        const hasNative = matched ? hasNativeBucketMetadata(matched) : false
        return created.group ? setSessionGroup(created.state, ref, created.group.id, hasNative) : created.state
      }),
    onRenameGroup: (groupId: string, name: string) => input.mutateOrg(state => renameGroup(state, groupId, name)),
    onDeleteGroup: (groupId: string) => input.mutateOrg(state => deleteGroup(state, groupId)),
    onToggleProjectPin: (sectionId: string) => input.mutateOrg(state => toggleProjectPin(state, sectionId)),
    onToggleSectionCollapsed: (sectionId: string) => input.mutateOrg(state => toggleSectionCollapsed(state, sectionId)),
    onReorderSections: (move: Parameters<typeof reorderSections>[1]) =>
      input.mutateOrg(state => reorderSections(state, move)),
    onSetAllSectionsCollapsed: (ids: readonly string[], collapsed: boolean) =>
      input.mutateOrg(state => setAllSectionsCollapsed(state, ids, collapsed)),
    onTogglePin: (ref: Ref, nativePinned: boolean) =>
      input.mutateOrg(state =>
        toggleSessionPin(state, ref, nativePinned || input.getInheritedPinnedHeadKeys().has(key(ref)))
      ),
    onHideSession: (ref: Ref) => input.mutateOrg(state => hideSession(state, ref)),
    onBatchHideSessions: (refs: readonly Ref[]) => input.mutateOrg(state => applyBatchHideSessions(state, refs)),
    onBatchSetSessionGroup: (items: readonly BatchGroupMoveItem[], groupId: string | null) =>
      input.mutateOrg(state => {
        const inherited = input.getInheritedGroupHeadKeys()
        return applyBatchSetSessionGroup(
          state,
          items.map(item => ({
            ref: item.ref,
            hasNativeBucket: item.hasNativeBucket || inherited.has(key(item.ref)),
          })),
          groupId,
        )
      }),
    onBatchCreateGroupAndMove: (name: string, items: readonly BatchGroupMoveItem[]) =>
      input.mutateOrg(state => {
        const inherited = input.getInheritedGroupHeadKeys()
        return applyBatchCreateGroupAndMove(
          state,
          name,
          items.map(item => ({
            ref: item.ref,
            hasNativeBucket: item.hasNativeBucket || inherited.has(key(item.ref)),
          })),
        )
      }),
    onBatchAddSessionTag: (refs: readonly Ref[], tag: string) =>
      input.mutateOrg(state => applyBatchAddSessionTag(state, refs, tag)),
    onUnhideSession: (ref: Ref, _sectionId: string, matchedByRule: boolean) =>
      input.mutateOrg(state => unhideSession(state, ref, matchedByRule)),
    onUnhideAllInSection: (
      _sectionId: string,
      hiddenSessions: readonly CordisXSessionSummary[],
      ruleMatchedKeys: ReadonlySet<string>,
    ) => input.mutateOrg(state => unhideAllInSection(state, hiddenSessions, ruleMatchedKeys)),
    onSetSidebarRules: (next: SidebarRulesState) => input.mutateOrg(state => setSidebarRulesState(state, next)),
    onSetSessionGroup: (ref: Ref, groupId: string | null, hasNativeBucket: boolean) =>
      input.mutateOrg(state =>
        setSessionGroup(
          state,
          ref,
          groupId,
          hasNativeBucket || input.getInheritedGroupHeadKeys().has(key(ref)),
        )
      ),
    onSetSessionTags: (ref: Ref, tags: readonly string[]) => input.mutateOrg(state => setSessionTags(state, ref, tags)),
    onMoveSession: (move: Omit<Parameters<typeof moveSession>[1], 'mode'>) =>
      input.mutateOrg(state => moveSession(state, { ...move, mode: state.groupMode })),
    onMoveSessionByDelta: (move: Parameters<typeof moveSessionByDelta>[1]) =>
      input.mutateOrg(state => moveSessionByDelta(state, move)),
  }
}

export function buildContinuedSessionHandler(input: {
  readonly resolvedSelected?: Ref
  readonly observeContinuationLinks: (edges: readonly LinkedContinuationEdge[]) => void
  readonly setSessions: (fn: (old: readonly CordisXSessionSummary[]) => readonly CordisXSessionSummary[]) => void
  readonly setRecentLiveTurn: (next: InitialLiveTurnHandoff) => void
  readonly activateSession: (ref: Ref, notice?: string) => void
}) {
  return (destination: CordisXSessionProjection, notice?: string) => {
    const summary = projectionToSummary(destination)
    const extra = input.resolvedSelected && key(input.resolvedSelected) !== key(destination.ref)
      ? [{
        source: normalizeSessionRef(input.resolvedSelected),
        destination: normalizeSessionRef(destination.ref),
      }]
      : []
    input.observeContinuationLinks([...extractLinkedEdgesFromSession(destination), ...extra])
    input.setSessions(old => [summary, ...old.filter(v => key(v.ref) !== key(summary.ref))])
    if (notice === undefined) {
      input.setRecentLiveTurn(
        buildLiveTurnHandoff(key(destination.ref), {
          baselineTurnCount: destination.turns.length,
          initialProjection: destination,
        }),
      )
    }
    input.activateSession(destination.ref, notice)
  }
}
