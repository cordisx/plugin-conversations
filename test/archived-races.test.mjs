import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { key } from '../src/session.ts'

const {
  applyObservedSessionToList,
  ArchivedMutationTracker,
  createProjectedReadGate,
  mergeArchivedReconcile,
  observeArchivedSummary,
  reconcileArchivedInBackground,
  reconcileArchivedWithCatalog,
  runTwoPhaseArchiveOrRestore,
  shouldAcceptObservedSession,
  upsertArchivedRecord,
} = await import('../src/archived-sessions.ts')
const { OrganizationStore } = await import('../src/organization-store.ts')

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createMemoryDocuments(initial = new Map(), options = {}) {
  const store = new Map(initial)
  let replaceCount = 0
  return {
    store,
    async load(id) {
      const entry = store.get(id)
      if (!entry) return { status: 'missing' }
      return {
        status: 'loaded',
        snapshot: {
          schemaVersion: entry.schemaVersion,
          revision: entry.revision,
          value: structuredClone(entry.value),
        },
      }
    },
    async replace(input) {
      replaceCount += 1
      if (options.shouldFailReplace?.(replaceCount, input)) {
        return { status: 'unavailable', code: 'storage-failed' }
      }
      const current = store.get(input.documentId)
      const currentRevision = current?.revision ?? 0
      if (input.expectedRevision !== currentRevision) return { status: 'conflict' }
      const next = {
        schemaVersion: input.schemaVersion,
        revision: currentRevision + 1,
        value: structuredClone(input.value),
      }
      store.set(input.documentId, next)
      return {
        status: 'accepted',
        snapshot: {
          schemaVersion: next.schemaVersion,
          revision: next.revision,
          value: structuredClone(next.value),
        },
      }
    },
  }
}

function makePersistArchived(store) {
  return async edit => {
    const saved = await store.mutate(state => ({
      ...state,
      archivedSessions: edit(state.archivedSessions),
    }))
    return saved.archivedSessions
  }
}

const makeSession = (providerId, remoteSessionId, state = 'active', title = remoteSessionId) => ({
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId, remoteSessionId },
  hostId: 'h1',
  runtimeId: 'codex',
  runtimeLabel: 'Codex',
  model: { providerId, modelId: 'gpt-5' },
  cwd: '/workspace',
  title,
  state,
})

test('interleaved catalog/read Promises cannot delete write-ahead archiving or freshly confirmed archived records', async () => {
  const s1 = makeSession('openai', 's-race', 'active', 'Concurrent Archive Chat')
  const guard = new ArchivedMutationTracker()
  let failReplace = false
  const docs = createMemoryDocuments(new Map(), {
    shouldFailReplace: () => failReplace,
  })
  const store = await OrganizationStore.open(docs)

  // 1. An early catalog fetch starts BEFORE archive begins.
  const t0 = Date.parse('2026-12-05T12:00:00.000Z')
  const earlyCatalogToken = guard.captureSnapshot(t0)
  const earlyCatalogDeferred = createDeferred()

  // 2. Start archiving s1; pause Host tasks.control on a deferred Promise after Phase 1 writes 'archiving'.
  const phase1Written = createDeferred()
  const hostArchiveDeferred = createDeferred()
  const archivePromise = runTwoPhaseArchiveOrRestore({
    platform: {
      tasks: {
        control: async ({ action }) => {
          assert.equal(action, 'archive')
          phase1Written.resolve()
          return hostArchiveDeferred.promise
        },
      },
    },
    canTaskControl: true,
    session: s1,
    currentArchived: store.state.archivedSessions,
    persistArchived: makePersistArchived(store),
    guard,
    now: () => '2026-12-05T12:00:00.000Z',
  })

  await phase1Written.promise
  assert.equal(guard.isInFlight(s1.ref), true)
  assert.equal(store.state.archivedSessions[key(s1.ref)]?.status, 'archiving')

  // 3. While archive is in-flight, the earlier catalog response resolves with s1 as 'active'.
  earlyCatalogDeferred.resolve([{ ...s1, state: 'active' }])
  const staleCatalog = await earlyCatalogDeferred.promise
  await store.mutate(state => ({
    ...state,
    archivedSessions: reconcileArchivedWithCatalog(state.archivedSessions, staleCatalog, {
      guard,
      token: earlyCatalogToken,
    }),
  }))
  // Write-ahead 'archiving' entry MUST NOT be deleted.
  assert.equal(store.state.archivedSessions[key(s1.ref)]?.status, 'archiving')

  // 4. Host finishes archiving, but Phase 3 confirmation write fails!
  failReplace = true
  hostArchiveDeferred.resolve({
    ok: true,
    value: { action: 'archive', session: { ...s1, state: 'archived' } },
  })
  const failedConfirmOutcome = await archivePromise
  assert.equal(failedConfirmOutcome.persisted, false)
  assert.equal(guard.isInFlight(s1.ref), false)

  // 5. Simulate reload: the write-ahead recovery entry MUST still exist!
  const reloadedAfterCrash = await OrganizationStore.open(docs)
  assert.equal(reloadedAfterCrash.state.archivedSessions[key(s1.ref)]?.status, 'archiving')

  // 6. Now test stale responses arriving AFTER a full 3-phase confirmed archive (even at the same timestamp!).
  failReplace = false
  const staleCatalogBeforeConfirm = guard.captureSnapshot(t0)
  const staleChatReadBeforeConfirm = guard.captureSnapshot(t0)

  // Also launch a background read on s1 BEFORE confirming archive, paused on a deferred Promise.
  const bgReadDeferred = createDeferred()
  const bgSnapshotBeforeConfirm = reloadedAfterCrash.state.archivedSessions
  const bgPromise = reconcileArchivedInBackground(
    {
      tasks: {
        readIfAuthorized: () => bgReadDeferred.promise,
      },
    },
    bgSnapshotBeforeConfirm,
    () => true,
    { guard, now: () => t0 },
  )

  const confirmedOutcome = await runTwoPhaseArchiveOrRestore({
    platform: {
      tasks: {
        control: async () => ({ ok: true, value: { action: 'archive', session: { ...s1, state: 'archived' } } }),
      },
    },
    canTaskControl: true,
    session: s1,
    action: 'archive',
    currentArchived: reloadedAfterCrash.state.archivedSessions,
    persistArchived: makePersistArchived(reloadedAfterCrash),
    guard,
    now: () => '2026-12-05T12:00:00.000Z',
  })
  assert.equal(confirmedOutcome.persisted, true)
  assert.equal(reloadedAfterCrash.state.archivedSessions[key(s1.ref)]?.status, 'archived')

  // Stale catalog response (started before confirmation) resolves now with 'active' -> MUST NOT prune!
  await reloadedAfterCrash.mutate(state => ({
    ...state,
    archivedSessions: reconcileArchivedWithCatalog(state.archivedSessions, [{ ...s1, state: 'active' }], {
      guard,
      token: staleCatalogBeforeConfirm,
    }),
  }))
  assert.equal(reloadedAfterCrash.state.archivedSessions[key(s1.ref)]?.status, 'archived')

  // Stale ChatPane read observation (started before confirmation) resolves with 'active' -> MUST NOT prune!
  const afterStaleObserve = observeArchivedSummary(
    reloadedAfterCrash.state.archivedSessions,
    { ...s1, state: 'active' },
    { guard, token: staleChatReadBeforeConfirm },
  )
  assert.equal(afterStaleObserve[key(s1.ref)]?.status, 'archived')

  // Stale background read resolves with 'active' and attempts merge -> MUST NOT prune!
  bgReadDeferred.resolve({ ok: true, value: { ...s1, state: 'active', turns: [] } })
  const bgOutcome = await bgPromise
  const afterStaleMerge = mergeArchivedReconcile(
    reloadedAfterCrash.state.archivedSessions,
    bgSnapshotBeforeConfirm,
    bgOutcome.archived,
    { guard, entryTokens: bgOutcome.entryTokens },
  )
  assert.equal(afterStaleMerge[key(s1.ref)]?.status, 'archived')
  assert.equal((await OrganizationStore.open(docs)).state.archivedSessions[key(s1.ref)]?.status, 'archived')

  // A genuinely fresh catalog fetch started AFTER confirmation CAN prune externally unarchived sessions.
  const freshToken = guard.captureSnapshot(t0 + 1000)
  const afterFreshCatalog = reconcileArchivedWithCatalog(
    reloadedAfterCrash.state.archivedSessions,
    [{ ...s1, state: 'active' }],
    { guard, token: freshToken },
  )
  assert.equal(afterFreshCatalog[key(s1.ref)], undefined)
})

test('stale archived/deleted reads arriving during or after restore do not roll back ChatPane or remove restored session from active lists', async () => {
  const s1 = makeSession('openai', 's-restore-race', 'archived', 'Restored Chat')
  const guard = new ArchivedMutationTracker()
  const docs = createMemoryDocuments()
  const store = await OrganizationStore.open(docs)
  await store.mutate(state => ({
    ...state,
    archivedSessions: upsertArchivedRecord(state.archivedSessions, s1, {
      archivedAt: '2026-12-05T12:00:00.000Z',
      status: 'archived',
    }),
  }))

  const gateWithFollowupRead = createProjectedReadGate(() => guard)
  const gateEpochOnly = createProjectedReadGate(() => guard)

  let shownChatA = s1
  let shownChatB = { ...s1, state: 'active' }
  let activeSessions = []
  let searchHits = []

  const applySummary = (projected, token) => {
    const guardOpts = { guard, token }
    if (!shouldAcceptObservedSession(projected.ref, guardOpts)) return
    activeSessions = applyObservedSessionToList(activeSessions, projected, { ...guardOpts, insertMissing: true })
    searchHits = applyObservedSessionToList(searchHits, projected, { ...guardOpts, insertMissing: false })
  }

  // 1. Start stale reads BEFORE restore begins (simulating in-flight ChatPane read() / tick()).
  const staleArchivedTicketA = gateWithFollowupRead.beginRead()
  const staleDeletedTicketA = gateWithFollowupRead.beginRead()
  const staleArchivedTicketB = gateEpochOnly.beginRead()
  const staleArchivedDeferred = createDeferred()
  const staleDeletedDeferred = createDeferred()

  // 2. Start restore, paused on Host response.
  const phase1Written = createDeferred()
  const hostRestoreDeferred = createDeferred()
  const restorePromise = runTwoPhaseArchiveOrRestore({
    platform: {
      tasks: {
        control: async ({ action }) => {
          assert.equal(action, 'restore')
          phase1Written.resolve()
          return hostRestoreDeferred.promise
        },
      },
    },
    canTaskControl: true,
    session: s1,
    action: 'restore',
    currentArchived: store.state.archivedSessions,
    persistArchived: makePersistArchived(store),
    guard,
  })

  await phase1Written.promise
  assert.equal(guard.isInFlight(s1.ref), true)

  // Even while restore is in-flight, stale archived read is rejected by list updater.
  const inFlightList = applyObservedSessionToList([{ ...s1, state: 'active' }], { ...s1, state: 'archived' }, {
    guard,
    token: staleArchivedTicketA.token,
    insertMissing: true,
  })
  assert.equal(inFlightList.length, 1)
  assert.equal(inFlightList[0].state, 'active')

  // 3. Complete restore: session becomes active in OverviewPage lists and ChatPane detail view.
  const restoredActive = { ...s1, state: 'active' }
  hostRestoreDeferred.resolve({ ok: true, value: { action: 'restore', session: restoredActive } })
  const restoreOutcome = await restorePromise
  assert.equal(restoreOutcome.persisted, true)
  assert.equal(store.state.archivedSessions[key(s1.ref)], undefined)

  activeSessions = [restoredActive]
  searchHits = [restoredActive]

  // Fresh post-restore read updates ChatPane A to active.
  const freshActiveTicket = gateWithFollowupRead.beginRead()
  const freshAccepted = gateWithFollowupRead.accept(restoredActive, freshActiveTicket, (projected, token) => {
    shownChatA = projected
    applySummary(projected, token)
  })
  assert.equal(freshAccepted, true)
  assert.equal(shownChatA.state, 'active')

  // 4. Older archived and deleted reads from BEFORE restore finally resolve.
  staleArchivedDeferred.resolve({ ...s1, state: 'archived' })
  staleDeletedDeferred.resolve({ ...s1, state: 'deleted' })
  const staleArchived = await staleArchivedDeferred.promise
  const staleDeleted = await staleDeletedDeferred.promise

  // Gate A (seq + epoch stale) rejects without rolling back showChatA or filtering active lists.
  assert.equal(
    gateWithFollowupRead.accept(staleArchived, staleArchivedTicketA, (projected, token) => {
      shownChatA = projected
      applySummary(projected, token)
    }),
    false,
  )
  assert.equal(
    gateWithFollowupRead.accept(staleDeleted, staleDeletedTicketA, (projected, token) => {
      shownChatA = projected
      applySummary(projected, token)
    }),
    false,
  )
  assert.equal(shownChatA.state, 'active')

  // Gate B (no newer read started yet, ONLY epoch is stale) MUST ALSO reject!
  assert.equal(
    gateEpochOnly.accept(staleArchived, staleArchivedTicketB, (projected, token) => {
      shownChatB = projected
      applySummary(projected, token)
    }),
    false,
  )
  assert.equal(shownChatB.state, 'active')

  // Direct list + archived reconciliation with stale tokens keeps restored active session intact.
  applySummary(staleArchived, staleArchivedTicketB.token)
  applySummary(staleDeleted, staleDeletedTicketA.token)
  assert.equal(activeSessions.length, 1)
  assert.equal(activeSessions[0].state, 'active')
  assert.equal(searchHits.length, 1)
  assert.equal(searchHits[0].state, 'active')
  assert.equal(
    observeArchivedSummary(store.state.archivedSessions, staleArchived, {
      guard,
      token: staleArchivedTicketB.token,
    })[key(s1.ref)],
    undefined,
  )

  // 5. A genuinely fresh read started AFTER restore observing an external archive DOES update detail and lists.
  const freshExternalArchiveTicket = gateWithFollowupRead.beginRead()
  assert.equal(
    gateWithFollowupRead.accept({ ...s1, state: 'archived' }, freshExternalArchiveTicket, (projected, token) => {
      shownChatA = projected
      applySummary(projected, token)
    }),
    true,
  )
  assert.equal(shownChatA.state, 'archived')
  assert.equal(activeSessions.length, 0)
  assert.equal(searchHits.length, 0)
})
