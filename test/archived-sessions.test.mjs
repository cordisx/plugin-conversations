import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { key } from '../src/session.ts'

const {
  ArchivedMutationTracker,
  effectiveArchivedStatus,
  MAX_ARCHIVED_SESSIONS,
  mergeArchivedReconcile,
  reconcileArchivedInBackground,
  reconcileArchivedWithCatalog,
  removeArchivedRecord,
  runTwoPhaseArchiveOrRestore,
  upsertArchivedRecord,
} = await import('../src/archived-sessions.ts')
const { createGroup, ORGANIZATION_DOC_ID, setSessionGroup, setSessionTags } = await import('../src/organization.ts')
const { OrganizationStore } = await import('../src/organization-store.ts')

function createMemoryDocuments(initial = new Map(), options = {}) {
  const store = new Map(initial)
  let replaceCount = 0
  return {
    store,
    get replaceCount() {
      return replaceCount
    },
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

test('two-phase archive/restore never calls Host when capability is missing or Phase 1 pre-write fails', async () => {
  const s1 = makeSession('openai', 's-1', 'active', 'Chat 1')
  let failWrite = true
  const docs = createMemoryDocuments(new Map(), { shouldFailReplace: () => failWrite })
  const store = await OrganizationStore.open(docs)

  let hostCalls = 0
  const platform = {
    tasks: {
      control: async () => {
        hostCalls += 1
        return { ok: true, value: { action: 'archive', session: { ...s1, state: 'archived' } } }
      },
    },
  }

  // Missing capability fails before any write or Host call.
  await assert.rejects(
    runTwoPhaseArchiveOrRestore({
      platform,
      canTaskControl: false,
      session: s1,
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
    }),
    /adapter-unavailable/,
  )
  assert.equal(docs.replaceCount, 0)
  assert.equal(hostCalls, 0)

  // Phase 1 pre-write failure stops before Host archive is called.
  await assert.rejects(
    runTwoPhaseArchiveOrRestore({
      platform,
      canTaskControl: true,
      session: s1,
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
    }),
    /storage-failed/,
  )
  assert.equal(hostCalls, 0)
  assert.equal(Object.keys(store.state.archivedSessions).length, 0)

  // Seed an archived record, then fail Phase 1 pre-write for restore -> Host restore is not called.
  failWrite = false
  await store.mutate(state => ({
    ...state,
    archivedSessions: upsertArchivedRecord(state.archivedSessions, { ...s1, state: 'archived' }, {
      archivedAt: '2026-12-05T10:00:00.000Z',
      status: 'archived',
    }),
  }))
  failWrite = true
  await assert.rejects(
    runTwoPhaseArchiveOrRestore({
      platform,
      canTaskControl: true,
      session: { ...s1, state: 'archived' },
      action: 'restore',
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
    }),
    /storage-failed/,
  )
  assert.equal(hostCalls, 0)
  assert.equal(effectiveArchivedStatus(store.state.archivedSessions[key(s1.ref)]), 'archived')
})

test('archive confirmation write failure keeps pending archiving record across reload and allows recovery without extra read permission', async () => {
  const s1 = makeSession('openai', 's-crash', 'active', 'Crash Recovery Chat')
  let failOnReplace = 2 // Phase 1 (replace #1) succeeds, Phase 3 (replace #2) fails
  const docs = createMemoryDocuments(new Map(), {
    shouldFailReplace: count => count === failOnReplace,
  })
  const store = await OrganizationStore.open(docs)

  const archiveOutcome = await runTwoPhaseArchiveOrRestore({
    platform: {
      tasks: {
        control: async ({ action }) => {
          assert.equal(action, 'archive')
          return { ok: true, value: { action: 'archive', session: { ...s1, state: 'archived' } } }
        },
      },
    },
    canTaskControl: true,
    session: s1,
    currentArchived: store.state.archivedSessions,
    persistArchived: makePersistArchived(store),
    now: () => '2026-12-05T11:00:00.000Z',
  })

  // Host confirmed archive, local confirmation failed -> caller notified honestly.
  assert.equal(archiveOutcome.action, 'archive')
  assert.equal(archiveOutcome.session.state, 'archived')
  assert.equal(archiveOutcome.persisted, false)
  assert.ok(archiveOutcome.persistenceError)

  // Simulate process restart / page reload from ctx.documents.
  const reopened = await OrganizationStore.open(docs)
  const recovered = reopened.state.archivedSessions[key(s1.ref)]
  assert.ok(recovered, 'write-ahead record must survive reload')
  assert.equal(recovered.status, 'archiving', 'must remain unconfirmed archiving, not falsely archived')
  assert.equal(recovered.title, 'Crash Recovery Chat')

  // Host tasks.list omits archived sessions; catalog reconcile keeps the pending archiving entry.
  const afterCatalog = reconcileArchivedWithCatalog(reopened.state.archivedSessions, [])
  assert.equal(afterCatalog[key(s1.ref)]?.status, 'archiving')

  // Recover/restore directly from the reloaded pending entry without any tasks.read permission.
  failOnReplace = -1
  let restoreCalls = 0
  const restoreOutcome = await runTwoPhaseArchiveOrRestore({
    platform: {
      tasks: {
        control: async ({ action, session }) => {
          restoreCalls += 1
          assert.equal(action, 'restore')
          assert.deepEqual(session, s1.ref)
          return { ok: true, value: { action: 'restore', session: { ...s1, state: 'active' } } }
        },
      },
    },
    canTaskControl: true,
    session: { ...s1, state: 'archived' },
    action: 'restore',
    currentArchived: reopened.state.archivedSessions,
    persistArchived: makePersistArchived(reopened),
  })

  assert.equal(restoreCalls, 1)
  assert.equal(restoreOutcome.action, 'restore')
  assert.equal(restoreOutcome.persisted, true)
  const afterReload = await OrganizationStore.open(docs)
  assert.equal(afterReload.state.archivedSessions[key(s1.ref)], undefined)
})

test('Host definite no-effect failures revert write-ahead intent while ambiguous failures retain pending status', async () => {
  const s1 = makeSession('openai', 's-err', 'active', 'Error Handling Chat')
  const docs = createMemoryDocuments()
  const store = await OrganizationStore.open(docs)

  // Definite archive rejection reverts 'archiving'.
  await assert.rejects(
    runTwoPhaseArchiveOrRestore({
      platform: { tasks: { control: async () => ({ ok: false, error: { code: 'permission-denied' } }) } },
      canTaskControl: true,
      session: s1,
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
    }),
    /permission-denied/,
  )
  assert.equal((await OrganizationStore.open(docs)).state.archivedSessions[key(s1.ref)], undefined)

  // Ambiguous archive failure (adapter-failure / wrong.ref / chat.changed) retains 'archiving' for verification.
  await assert.rejects(
    runTwoPhaseArchiveOrRestore({
      platform: { tasks: { control: async () => ({ ok: false, error: { code: 'adapter-failure' } }) } },
      canTaskControl: true,
      session: s1,
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
    }),
    /adapter-failure/,
  )
  assert.equal((await OrganizationStore.open(docs)).state.archivedSessions[key(s1.ref)]?.status, 'archiving')

  // Unconfirmed state (Host still returns active) also fails closed without marking confirmed archived.
  await assert.rejects(
    runTwoPhaseArchiveOrRestore({
      platform: {
        tasks: {
          control: async () => ({ ok: true, value: { action: 'archive', session: { ...s1, state: 'active' } } }),
        },
      },
      canTaskControl: true,
      session: s1,
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
    }),
    /chat\.changed/,
  )
  assert.equal((await OrganizationStore.open(docs)).state.archivedSessions[key(s1.ref)]?.status, 'archiving')

  // Definite restore failure on an 'archiving' entry reverts back to 'archiving' (not falsely 'archived').
  await assert.rejects(
    runTwoPhaseArchiveOrRestore({
      platform: { tasks: { control: async () => ({ ok: false, error: { code: 'adapter-read-only' } }) } },
      canTaskControl: true,
      session: { ...s1, state: 'archived' },
      action: 'restore',
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
    }),
    /adapter-read-only/,
  )
  assert.equal((await OrganizationStore.open(docs)).state.archivedSessions[key(s1.ref)]?.status, 'archiving')

  // Confirm archived, then test definite vs ambiguous restore errors.
  await store.mutate(state => ({
    ...state,
    archivedSessions: upsertArchivedRecord(state.archivedSessions, { ...s1, state: 'archived' }, {
      status: 'archived',
    }),
  }))

  await assert.rejects(
    runTwoPhaseArchiveOrRestore({
      platform: { tasks: { control: async () => ({ ok: false, error: { code: 'adapter-read-only' } }) } },
      canTaskControl: true,
      session: { ...s1, state: 'archived' },
      action: 'restore',
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
    }),
    /adapter-read-only/,
  )
  assert.equal((await OrganizationStore.open(docs)).state.archivedSessions[key(s1.ref)]?.status, 'archived')

  await assert.rejects(
    runTwoPhaseArchiveOrRestore({
      platform: { tasks: { control: async () => ({ ok: false, error: { code: 'adapter-failure' } }) } },
      canTaskControl: true,
      session: { ...s1, state: 'archived' },
      action: 'restore',
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
    }),
    /adapter-failure/,
  )
  assert.equal((await OrganizationStore.open(docs)).state.archivedSessions[key(s1.ref)]?.status, 'restoring')
})

test('restore succeeds on Host but local removal write fails -> retains restoring state and reconciles idempotently', async () => {
  const s1 = makeSession('openai', 's-restore-fail', 'archived', 'Restore Local Fail')
  const docs = createMemoryDocuments()
  let failOnReplace = -1
  const guardedDocs = {
    load: id => docs.load(id),
    replace: input => {
      if (failOnReplace === 0) return Promise.resolve({ status: 'unavailable', code: 'storage-failed' })
      if (failOnReplace > 0) failOnReplace -= 1
      return docs.replace(input)
    },
  }
  const store = await OrganizationStore.open(guardedDocs)
  await store.mutate(state => ({
    ...state,
    archivedSessions: upsertArchivedRecord(state.archivedSessions, s1, {
      archivedAt: '2026-12-05T09:00:00.000Z',
      status: 'archived',
    }),
  }))

  // Allow Phase 1 ('restoring') to succeed, fail Phase 3 (removal).
  failOnReplace = 1
  const restoreOutcome = await runTwoPhaseArchiveOrRestore({
    platform: {
      tasks: {
        control: async () => ({ ok: true, value: { action: 'restore', session: { ...s1, state: 'active' } } }),
      },
    },
    canTaskControl: true,
    session: s1,
    action: 'restore',
    currentArchived: store.state.archivedSessions,
    persistArchived: makePersistArchived(store),
  })

  assert.equal(restoreOutcome.action, 'restore')
  assert.equal(restoreOutcome.session.state, 'active')
  assert.equal(restoreOutcome.persisted, false)
  assert.ok(restoreOutcome.persistenceError)

  // Reload shows honest 'restoring' pending verification state.
  const reopened = await OrganizationStore.open(docs)
  assert.equal(reopened.state.archivedSessions[key(s1.ref)]?.status, 'restoring')

  // Background catalog/read reconciliation conservatively preserves unconfirmed 'restoring'
  // (never silently deletes unconfirmed state and never overwrites it back to 'archived').
  const viaCatalog = reconcileArchivedWithCatalog(reopened.state.archivedSessions, [{ ...s1, state: 'active' }])
  assert.equal(viaCatalog[key(s1.ref)]?.status, 'restoring')

  const viaBgActive = await reconcileArchivedInBackground(
    {
      tasks: {
        readIfAuthorized: async () => ({ ok: true, value: { ...s1, state: 'active', turns: [] } }),
      },
    },
    reopened.state.archivedSessions,
  )
  assert.equal(viaBgActive.changed, false)
  assert.equal(viaBgActive.archived[key(s1.ref)]?.status, 'restoring')

  const viaBgArchived = await reconcileArchivedInBackground(
    {
      tasks: {
        readIfAuthorized: async () => ({ ok: true, value: { ...s1, state: 'archived', turns: [] } }),
      },
    },
    reopened.state.archivedSessions,
  )
  assert.equal(viaBgArchived.changed, false)
  assert.equal(viaBgArchived.archived[key(s1.ref)]?.status, 'restoring')

  // Retrying restore once storage recovers converges idempotently and clears 'restoring'.
  failOnReplace = -1
  const retryOutcome = await runTwoPhaseArchiveOrRestore({
    platform: {
      tasks: {
        control: async () => ({ ok: true, value: { action: 'restore', session: { ...s1, state: 'active' } } }),
      },
    },
    canTaskControl: true,
    session: s1,
    action: 'restore',
    currentArchived: reopened.state.archivedSessions,
    persistArchived: makePersistArchived(reopened),
  })
  assert.equal(retryOutcome.persisted, true)
  assert.equal((await OrganizationStore.open(docs)).state.archivedSessions[key(s1.ref)], undefined)
})

test('capacity limit blocks new archive before Host side effect and never silently evicts existing archived records', async () => {
  const s1 = makeSession('openai', 's-1', 'archived', 'Oldest Archived')
  const s2 = makeSession('openai', 's-2', 'archived', 'Second Archived')
  const s3 = makeSession('openai', 's-3', 'active', 'Third Chat')

  const docs = createMemoryDocuments()
  const store = await OrganizationStore.open(docs)
  await store.mutate(state => {
    let archived = upsertArchivedRecord(state.archivedSessions, s1, {
      archivedAt: '2026-12-05T08:00:00.000Z',
      status: 'archived',
      limit: 2,
    })
    archived = upsertArchivedRecord(archived, s2, {
      archivedAt: '2026-12-05T09:00:00.000Z',
      status: 'archived',
      limit: 2,
    })
    return { ...state, archivedSessions: archived }
  })

  let hostCalls = 0
  await assert.rejects(
    runTwoPhaseArchiveOrRestore({
      platform: {
        tasks: {
          control: async () => {
            hostCalls += 1
            return { ok: true, value: { action: 'archive', session: { ...s3, state: 'archived' } } }
          },
        },
      },
      canTaskControl: true,
      session: s3,
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
      limit: 2,
    }),
    /archived\.limit\.reached/,
  )

  // Host was never called and neither s1 nor s2 was evicted.
  assert.equal(hostCalls, 0)
  const reloaded = await OrganizationStore.open(docs)
  assert.equal(Object.keys(reloaded.state.archivedSessions).length, 2)
  assert.equal(reloaded.state.archivedSessions[key(s1.ref)]?.title, 'Oldest Archived')
  assert.equal(reloaded.state.archivedSessions[key(s2.ref)]?.title, 'Second Archived')

  // Updating an already-tracked record at capacity still succeeds without evicting others.
  const updated = upsertArchivedRecord(
    reloaded.state.archivedSessions,
    { ...s1, title: 'Oldest Updated' },
    { status: 'archived', limit: 2 },
  )
  assert.equal(Object.keys(updated).length, 2)
  assert.equal(updated[key(s1.ref)].title, 'Oldest Updated')
  assert.equal(updated[key(s2.ref)].title, 'Second Archived')

  // Loading a document that already contains more than MAX_ARCHIVED_SESSIONS never truncates entries.
  const hugeArchived = {}
  const totalExisting = MAX_ARCHIVED_SESSIONS + 5
  for (let i = 0; i < totalExisting; i += 1) {
    const item = makeSession('openai', `bulk-${i}`, 'archived', `Bulk ${i}`)
    hugeArchived[key(item.ref)] = {
      ref: item.ref,
      hostId: 'h1',
      model: item.model,
      cwd: '/workspace',
      title: item.title,
      archivedAt: '2026-12-05T08:00:00.000Z',
      status: 'archived',
    }
  }
  const bulkDocs = createMemoryDocuments(
    new Map([[
      ORGANIZATION_DOC_ID,
      {
        schemaVersion: 1,
        revision: 1,
        value: {
          groupMode: 'custom',
          listCollapsed: false,
          groups: [],
          sessions: {},
          archivedSessions: hugeArchived,
          order: {},
          collapsedSections: {},
        },
      },
    ]]),
  )
  const openedBulk = await OrganizationStore.open(bulkDocs)
  assert.equal(Object.keys(openedBulk.state.archivedSessions).length, totalExisting)

  // Unrelated mutations (e.g. creating a group) + reload MUST still preserve all >200 archived records.
  await openedBulk.mutate(state => createGroup(state, 'Keep Bulk', () => 'g-bulk').state)
  const reopenedBulk = await OrganizationStore.open(bulkDocs)
  assert.equal(Object.keys(reopenedBulk.state.archivedSessions).length, totalExisting)
})

test('OrganizationStore round-trips all known archived statuses and preserves unknown future status values', async () => {
  const sConfirmed = makeSession('openai', 'st-archived', 'archived', 'Confirmed')
  const sArchiving = makeSession('openai', 'st-archiving', 'archived', 'Pending Archive')
  const sRestoring = makeSession('openai', 'st-restoring', 'archived', 'Pending Restore')
  const sFuture = makeSession('openai', 'st-future', 'archived', 'Future Status')
  const docs = createMemoryDocuments(
    new Map([[
      ORGANIZATION_DOC_ID,
      {
        schemaVersion: 1,
        revision: 1,
        value: {
          groupMode: 'custom',
          listCollapsed: false,
          groups: [],
          sessions: {},
          archivedSessions: {
            [key(sConfirmed.ref)]: {
              ref: sConfirmed.ref,
              hostId: 'h1',
              model: sConfirmed.model,
              cwd: '/workspace',
              title: sConfirmed.title,
              archivedAt: '2026-12-05T08:00:00.000Z',
              status: 'archived',
            },
            [key(sArchiving.ref)]: {
              ref: sArchiving.ref,
              hostId: 'h1',
              model: sArchiving.model,
              cwd: '/workspace',
              title: sArchiving.title,
              archivedAt: '2026-12-05T08:01:00.000Z',
              status: 'archiving',
            },
            [key(sRestoring.ref)]: {
              ref: sRestoring.ref,
              hostId: 'h1',
              model: sRestoring.model,
              cwd: '/workspace',
              title: sRestoring.title,
              archivedAt: '2026-12-05T08:02:00.000Z',
              status: 'restoring',
            },
            [key(sFuture.ref)]: {
              ref: sFuture.ref,
              hostId: 'h1',
              model: sFuture.model,
              cwd: '/workspace',
              title: sFuture.title,
              archivedAt: '2026-12-05T08:03:00.000Z',
              status: 'future-custom-state',
            },
          },
          order: {},
          collapsedSections: {},
        },
      },
    ]]),
  )

  const store = await OrganizationStore.open(docs)
  assert.equal(store.state.archivedSessions[key(sConfirmed.ref)]?.status, 'archived')
  assert.equal(store.state.archivedSessions[key(sArchiving.ref)]?.status, 'archiving')
  assert.equal(store.state.archivedSessions[key(sRestoring.ref)]?.status, 'restoring')

  // Save an unrelated edit and reopen to ensure statuses and future status survive serialization intact.
  await store.mutate(state => createGroup(state, 'Round Trip', () => 'g-rt').state)
  const reopened = await OrganizationStore.open(docs)
  assert.equal(reopened.state.archivedSessions[key(sConfirmed.ref)]?.status, 'archived')
  assert.equal(reopened.state.archivedSessions[key(sArchiving.ref)]?.status, 'archiving')
  assert.equal(reopened.state.archivedSessions[key(sRestoring.ref)]?.status, 'restoring')
  assert.equal(
    docs.store.get(ORGANIZATION_DOC_ID).value.archivedSessions[key(sFuture.ref)].status,
    'future-custom-state',
  )
})

test('archived sessions persist across reload with full provider+session identity, unknown-field preservation, and group/tag retention on restore', async () => {
  const sOpenAi = makeSession('openai', 'same-id', 'archived', 'OpenAI Chat')
  const sAnthropic = makeSession('anthropic', 'same-id', 'archived', 'Anthropic Chat')
  const docs = createMemoryDocuments(
    new Map([[
      ORGANIZATION_DOC_ID,
      {
        schemaVersion: 1,
        revision: 1,
        value: {
          groupMode: 'custom',
          listCollapsed: false,
          groups: [],
          sessions: {},
          archivedSessions: {
            [key(sAnthropic.ref)]: {
              ref: sAnthropic.ref,
              hostId: 'h1',
              model: sAnthropic.model,
              cwd: '/workspace',
              title: 'Anthropic Chat',
              archivedAt: '2026-12-05T08:00:00.000Z',
              futureArchivedFlag: 'keep-me',
            },
          },
          order: {},
          collapsedSections: {},
        },
      },
    ]]),
  )

  const store = await OrganizationStore.open(docs)
  await store.mutate(state => {
    const created = createGroup(state, 'Important', () => 'g-imp')
    let next = setSessionGroup(created.state, sOpenAi.ref, 'g-imp')
    next = setSessionTags(next, sOpenAi.ref, ['release'])
    return {
      ...next,
      archivedSessions: upsertArchivedRecord(next.archivedSessions, sOpenAi, {
        archivedAt: '2026-12-05T09:00:00.000Z',
        status: 'archived',
      }),
    }
  })

  // Reload from ctx.documents: both providers with identical remoteSessionId remain distinct.
  const reopened = await OrganizationStore.open(docs)
  assert.equal(Object.keys(reopened.state.archivedSessions).length, 2)
  assert.equal(reopened.state.archivedSessions[key(sOpenAi.ref)].title, 'OpenAI Chat')
  assert.equal(reopened.state.archivedSessions[key(sAnthropic.ref)].title, 'Anthropic Chat')
  assert.equal(effectiveArchivedStatus(reopened.state.archivedSessions[key(sAnthropic.ref)]), 'archived')
  assert.equal(
    docs.store.get(ORGANIZATION_DOC_ID).value.archivedSessions[key(sAnthropic.ref)].futureArchivedFlag,
    'keep-me',
  )

  // Restoring sOpenAi removes only sOpenAi from archivedSessions and keeps its custom group & tags intact.
  await reopened.mutate(state => ({
    ...state,
    archivedSessions: removeArchivedRecord(state.archivedSessions, sOpenAi.ref),
  }))

  const afterRestore = await OrganizationStore.open(docs)
  assert.equal(afterRestore.state.archivedSessions[key(sOpenAi.ref)], undefined)
  assert.ok(afterRestore.state.archivedSessions[key(sAnthropic.ref)])
  assert.equal(afterRestore.state.sessions[key(sOpenAi.ref)].groupId, 'g-imp')
  assert.deepEqual(afterRestore.state.sessions[key(sOpenAi.ref)].tags, ['release'])
})

test('reconcileArchivedInBackground preserves task-not-found and only removes explicit deleted when confirmed and not conflicting', async () => {
  const sActive = makeSession('openai', 's-active', 'archived', 'Was Archived')
  const sNotFound = makeSession('openai', 's-not-found', 'archived', 'Missing From Projection')
  const sDeleted = makeSession('openai', 's-deleted', 'archived', 'Explicitly Deleted')
  const sDeletedPending = makeSession('openai', 's-deleted-pending', 'archived', 'Unconfirmed Deleted')
  const sDeletedInFlight = makeSession('openai', 's-deleted-inflight', 'archived', 'In-Flight Deleted')
  const sPending = makeSession('openai', 's-pending', 'archived', 'Pending Confirm')
  const sUnauthorized = makeSession('openai', 's-unauth', 'archived', 'No Silent Auth')

  let archived = upsertArchivedRecord({}, sActive, { archivedAt: '2026-12-05T08:00:00.000Z', status: 'archived' })
  archived = upsertArchivedRecord(archived, sNotFound, { archivedAt: '2026-12-05T08:01:00.000Z', status: 'archived' })
  archived = upsertArchivedRecord(archived, sDeleted, { archivedAt: '2026-12-05T08:01:30.000Z', status: 'archived' })
  archived = upsertArchivedRecord(archived, sDeletedPending, {
    archivedAt: '2026-12-05T08:01:45.000Z',
    status: 'archiving',
  })
  archived = upsertArchivedRecord(archived, sDeletedInFlight, {
    archivedAt: '2026-12-05T08:01:50.000Z',
    status: 'archived',
  })
  archived = upsertArchivedRecord(archived, sPending, { archivedAt: '2026-12-05T08:02:00.000Z', status: 'archiving' })
  archived = upsertArchivedRecord(archived, sUnauthorized, {
    archivedAt: '2026-12-05T08:03:00.000Z',
    status: 'archiving',
  })

  const guard = new ArchivedMutationTracker()
  const releaseInFlight = guard.begin(sDeletedInFlight.ref)
  let promptReadCalled = false
  const platform = {
    tasks: {
      read: async () => {
        promptReadCalled = true
        return { ok: true, value: { ...sActive, turns: [] } }
      },
      readIfAuthorized: async ({ session }) => {
        if (session.remoteSessionId === 's-active') {
          return { ok: true, value: { ...makeSession('openai', 's-active', 'active', 'Back Active'), turns: [] } }
        }
        if (session.remoteSessionId === 's-not-found') {
          return { ok: false, error: { code: 'task-not-found' } }
        }
        if (session.remoteSessionId === 's-deleted') {
          return { ok: true, value: { ...makeSession('openai', 's-deleted', 'deleted', 'Deleted'), turns: [] } }
        }
        if (session.remoteSessionId === 's-deleted-pending') {
          return { ok: true, value: { ...makeSession('openai', 's-deleted-pending', 'deleted', 'Deleted'), turns: [] } }
        }
        if (session.remoteSessionId === 's-deleted-inflight') {
          return {
            ok: true,
            value: { ...makeSession('openai', 's-deleted-inflight', 'deleted', 'Deleted'), turns: [] },
          }
        }
        if (session.remoteSessionId === 's-pending') {
          return {
            ok: true,
            value: { ...makeSession('openai', 's-pending', 'archived', 'Confirmed Title'), turns: [] },
          }
        }
        return { ok: false, error: { code: 'permission-denied' } }
      },
    },
  }

  const outcome = await reconcileArchivedInBackground(platform, archived, () => true, {
    guard,
    now: () => Date.parse('2026-12-05T09:00:00.000Z'),
  })
  releaseInFlight()

  assert.equal(promptReadCalled, false)
  assert.equal(outcome.changed, true)
  assert.equal(outcome.restoredSessions.length, 1)
  assert.equal(outcome.restoredSessions[0].ref.remoteSessionId, 's-active')
  assert.equal(outcome.archived[key(sActive.ref)], undefined)
  // task-not-found MUST NOT delete the archived recovery record.
  assert.equal(outcome.archived[key(sNotFound.ref)]?.title, 'Missing From Projection')
  // Explicitly deleted confirmed record without conflict IS removed.
  assert.equal(outcome.archived[key(sDeleted.ref)], undefined)
  // Unconfirmed 'archiving' or in-flight record MUST NOT be removed even on 'deleted'.
  assert.equal(outcome.archived[key(sDeletedPending.ref)]?.status, 'archiving')
  assert.equal(outcome.archived[key(sDeletedInFlight.ref)]?.status, 'archived')
  // Pending archiving confirmed as archived when silent read proves archived.
  assert.equal(outcome.archived[key(sPending.ref)].status, 'archived')
  assert.equal(outcome.archived[key(sPending.ref)].title, 'Confirmed Title')
  assert.equal(outcome.archived[key(sPending.ref)].archivedAt, '2026-12-05T08:02:00.000Z')
  // Unauthorized silent read preserves pending status rather than dropping or falsely confirming.
  assert.equal(outcome.archived[key(sUnauthorized.ref)].status, 'archiving')

  // Older Host without readIfAuthorized preserves all records untouched.
  const unsupported = await reconcileArchivedInBackground({ tasks: {} }, archived)
  assert.equal(unsupported.changed, false)
  assert.deepEqual(unsupported.archived, archived)
})

test('mergeArchivedReconcile preserves concurrent additions and does not clobber newer in-flight status transitions', () => {
  const sOld = makeSession('openai', 's-old', 'archived', 'Old')
  const sRestoring = makeSession('openai', 's-restoring', 'archived', 'Now Restoring')
  const sNew = makeSession('openai', 's-new', 'archived', 'Newly Archived')

  let snapshotChecked = upsertArchivedRecord({}, sOld, { archivedAt: '2026-12-05T08:00:00.000Z', status: 'archived' })
  snapshotChecked = upsertArchivedRecord(snapshotChecked, sRestoring, {
    archivedAt: '2026-12-05T08:01:00.000Z',
    status: 'archived',
  })

  // While background check ran, sRestoring moved to 'restoring' and sNew was added.
  let currentArchived = upsertArchivedRecord(snapshotChecked, sRestoring, {
    archivedAt: '2026-12-05T08:01:00.000Z',
    status: 'restoring',
  })
  currentArchived = upsertArchivedRecord(currentArchived, sNew, {
    archivedAt: '2026-12-05T09:00:00.000Z',
    status: 'archiving',
  })

  // Background check proved sOld active (removed) and saw stale 'archived' for sRestoring.
  const reconciled = {
    [key(sRestoring.ref)]: {
      ...snapshotChecked[key(sRestoring.ref)],
      title: 'Stale Title',
      status: 'archived',
    },
  }

  const merged = mergeArchivedReconcile(currentArchived, snapshotChecked, reconciled)
  assert.equal(merged[key(sOld.ref)], undefined)
  assert.equal(merged[key(sRestoring.ref)].status, 'restoring')
  assert.equal(merged[key(sRestoring.ref)].title, 'Now Restoring')
  assert.equal(merged[key(sNew.ref)].status, 'archiving')
})
