import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'
import { makeDocsMemory, SESSION_REF, UTF8_BYTES } from './turn-files-fixtures.mjs'

const { TURN_INPUT_FILES_FEATURE_V1, validateAndEncodeTurnFile } = await import('../src/composer-attachments.ts')
const { createFirstMessage } = await import('../src/create-first-message.ts')
const { Notebook, readPendingCreateFileMigrations } = await import('../src/session.ts')
const { createComposerFileIntakeQueue } = await import('../src/composer-file-queue.ts')
const {
  CREATE_DRAFT_FILE_SCOPE,
  PLATFORM_DRAFT_FILES_CONTRACT_V1,
  draftFileScopeKey,
  enqueueDraftFileOp,
  finalizeCreateDraftFileMigration,
  hasBlockedCreateMigrationFiles,
  moveDraftFilesBatchWithReconcile,
  putDraftFileWithReconcile,
  reconcilePendingCreateFileMigration,
  reconcilePendingDraftFileDeletes,
  removeDraftFileWithReconcile,
  resolveDraftFilesService,
  resolveStagedFileDigests,
  restoreDraftFilesForScope,
  sessionDraftFileScope,
  shouldGuardUnsavedDraftFiles,
} = await import('../src/draft-files-client.ts')

function createMemoryDraftFiles(overrides = {}) {
  const scopes = new Map()
  const scopeMap = scope => {
    const k = draftFileScopeKey(scope)
    if (!scopes.has(k)) scopes.set(k, new Map())
    return scopes.get(k)
  }
  return {
    scopes,
    service: {
      contract: PLATFORM_DRAFT_FILES_CONTRACT_V1,
      schemaVersion: 1,
      async list({ scope }) {
        if (overrides.list) return await overrides.list({ scope, map: scopeMap(scope) })
        return { status: 'ok', value: Array.from(scopeMap(scope).values(), entry => entry.file) }
      },
      async put({ scope, file, bytes }) {
        assert.ok(bytes instanceof Uint8Array)
        if (overrides.put) return await overrides.put({ scope, file, bytes, map: scopeMap(scope) })
        scopeMap(scope).set(file.id, { file, bytes: new Uint8Array(bytes) })
        return { status: 'ok', value: file }
      },
      async read({ scope, id }) {
        if (overrides.read) return await overrides.read({ scope, id, map: scopeMap(scope) })
        const entry = scopeMap(scope).get(id)
        if (!entry) return { status: 'unavailable', code: 'not-found' }
        return { status: 'ok', value: { file: entry.file, bytes: new Uint8Array(entry.bytes) } }
      },
      async move({ from, to, id, expectedSha256 }) {
        if (overrides.move) {
          return await overrides.move({ from, to, id, expectedSha256, fromMap: scopeMap(from), toMap: scopeMap(to) })
        }
        const fromMap = scopeMap(from)
        const entry = fromMap.get(id)
        if (!entry || entry.file.sha256 !== expectedSha256) return { status: 'conflict', code: 'digest-mismatch' }
        scopeMap(to).set(id, entry)
        fromMap.delete(id)
        return { status: 'ok', value: entry.file }
      },
      async remove({ scope, id, expectedSha256 }) {
        if (overrides.remove) return await overrides.remove({ scope, id, expectedSha256, map: scopeMap(scope) })
        const map = scopeMap(scope)
        const entry = map.get(id)
        if (!entry || entry.file.sha256 !== expectedSha256) return { status: 'conflict', code: 'digest-mismatch' }
        map.delete(id)
        return { status: 'ok', value: null }
      },
    },
  }
}

const FILE_A = validateAndEncodeTurnFile({
  id: 'file-a',
  name: 'report.txt',
  mimeType: 'text/plain',
  bytes: UTF8_BYTES,
}).file
const FILE_B_SAME_NAME = validateAndEncodeTurnFile({
  id: 'file-b',
  name: 'report.txt',
  mimeType: 'text/plain',
  bytes: new TextEncoder().encode('newer report content'),
}).file

test('resolveDraftFilesService validates v1 contract and returns undefined on older Hosts', () => {
  assert.equal(resolveDraftFilesService(undefined), undefined)
  assert.equal(resolveDraftFilesService({ turns: {} }), undefined)
  const { service } = createMemoryDraftFiles()
  assert.equal(resolveDraftFilesService({ turns: {}, draftFiles: service }), service)
})

test('put, restore, and move preserve newer same-name files by id+sha256 and reject tampered digests', async () => {
  const { service } = createMemoryDraftFiles()
  const sessionScope = sessionDraftFileScope(SESSION_REF)

  assert.equal(await putDraftFileWithReconcile(service, CREATE_DRAFT_FILE_SCOPE, FILE_A), 'ok')
  assert.equal(await putDraftFileWithReconcile(service, CREATE_DRAFT_FILE_SCOPE, FILE_B_SAME_NAME), 'ok')

  // Move only FILE_A to the created session; FILE_B_SAME_NAME stays in create scope.
  const moved = await moveDraftFilesBatchWithReconcile(service, CREATE_DRAFT_FILE_SCOPE, sessionScope, [FILE_A])
  assert.deepEqual(moved, [{ id: 'file-a', status: 'ok' }])

  const restoredCreate = await restoreDraftFilesForScope(service, CREATE_DRAFT_FILE_SCOPE)
  assert.equal(restoredCreate.status, 'ok')
  assert.deepEqual(restoredCreate.files.map(f => f.id), ['file-b'])

  const restoredSession = await restoreDraftFilesForScope(service, sessionScope)
  assert.equal(restoredSession.status, 'ok')
  assert.deepEqual(restoredSession.files.map(f => f.id), ['file-a'])
  assert.equal(restoredSession.files[0].data, FILE_A.data)

  // Tampered bytes on read must be rejected rather than restored.
  const tampered = createMemoryDraftFiles({
    read: async ({ id, map }) => {
      const entry = map.get(id)
      return { status: 'ok', value: { file: entry.file, bytes: new TextEncoder().encode('tampered!') } }
    },
  })
  await putDraftFileWithReconcile(tampered.service, sessionScope, FILE_A)
  const tamperedRestore = await restoreDraftFilesForScope(tampered.service, sessionScope)
  assert.equal(tamperedRestore.status, 'ok')
  assert.equal(tamperedRestore.partial, true)
  assert.deepEqual(tamperedRestore.files, [])
})

test('unknown put/move/remove reconciles by exact id+sha256 without faking success', async () => {
  const sessionScope = sessionDraftFileScope(SESSION_REF)

  // put returns unknown after actually writing -> reconciles to ok
  const putPresent = createMemoryDraftFiles({
    put: async ({ file, bytes, map }) => {
      map.set(file.id, { file, bytes: new Uint8Array(bytes) })
      return { status: 'unknown' }
    },
  })
  assert.equal(await putDraftFileWithReconcile(putPresent.service, sessionScope, FILE_A), 'ok')

  // put returns unknown without writing -> stays unknown (never fakes ok)
  const putAbsent = createMemoryDraftFiles({
    put: async () => ({ status: 'unknown' }),
  })
  assert.equal(await putDraftFileWithReconcile(putAbsent.service, sessionScope, FILE_A), 'unknown')

  // remove returns unknown without deleting -> stays unknown
  const removeStillThere = createMemoryDraftFiles({
    remove: async () => ({ status: 'unknown' }),
  })
  await putDraftFileWithReconcile(removeStillThere.service, sessionScope, FILE_A)
  assert.equal(await removeDraftFileWithReconcile(removeStillThere.service, sessionScope, FILE_A), 'unknown')
})

test('queue mergeRestoredFiles preserves newer selections and never resurrects removed ids', () => {
  const queue = createComposerFileIntakeQueue({
    initialScopeKey: 'session-1',
    initialFiles: [FILE_B_SAME_NAME],
  })
  queue.removeFile('file-a')
  const merged = queue.mergeRestoredFiles([FILE_A, FILE_B_SAME_NAME])
  assert.deepEqual(merged.map(f => f.id), ['file-b'])

  const queue2 = createComposerFileIntakeQueue({
    initialScopeKey: 'session-2',
    initialFiles: [FILE_B_SAME_NAME],
  })
  const merged2 = queue2.mergeRestoredFiles([FILE_A])
  assert.deepEqual(merged2.map(f => f.id), ['file-a', 'file-b'])
})

test('enqueueDraftFileOp serializes concurrent operations on the same scope', async () => {
  const order = []
  const scope = sessionDraftFileScope(SESSION_REF)
  const p1 = enqueueDraftFileOp(scope, async () => {
    order.push('start-1')
    await new Promise(resolve => setTimeout(resolve, 15))
    order.push('end-1')
  })
  const p2 = enqueueDraftFileOp(scope, async () => {
    order.push('start-2')
    order.push('end-2')
  })
  await Promise.all([p1, p2])
  assert.deepEqual(order, ['start-1', 'end-1', 'start-2', 'end-2'])
})

test('shouldGuardUnsavedDraftFiles guards whenever any file is unconfirmed, restore is partial, or service is absent', () => {
  assert.equal(
    shouldGuardUnsavedDraftFiles({
      files: [],
      confirmedIds: new Set(),
      hasDraftFilesService: false,
      restorePartial: false,
    }),
    false,
  )
  assert.equal(
    shouldGuardUnsavedDraftFiles({
      files: [],
      confirmedIds: new Set(),
      hasDraftFilesService: true,
      restorePartial: true,
    }),
    true,
  )
  assert.equal(
    shouldGuardUnsavedDraftFiles({
      files: [FILE_A],
      confirmedIds: new Set(['file-a']),
      hasDraftFilesService: false,
      restorePartial: false,
    }),
    true,
  )
  assert.equal(
    shouldGuardUnsavedDraftFiles({
      files: [FILE_A],
      confirmedIds: new Set(),
      hasDraftFilesService: true,
      restorePartial: false,
    }),
    true,
  )
  assert.equal(
    shouldGuardUnsavedDraftFiles({
      files: [FILE_A],
      confirmedIds: new Set(['file-a']),
      hasDraftFilesService: true,
      restorePartial: true,
    }),
    true,
  )
  assert.equal(
    shouldGuardUnsavedDraftFiles({
      files: [FILE_A, FILE_B_SAME_NAME],
      confirmedIds: new Set(['file-a']),
      hasDraftFilesService: true,
      restorePartial: false,
    }),
    true,
  )
  assert.equal(
    shouldGuardUnsavedDraftFiles({
      files: [FILE_A, FILE_B_SAME_NAME],
      confirmedIds: new Set(['file-a', 'file-b']),
      hasDraftFilesService: true,
      restorePartial: false,
    }),
    false,
  )
})

test('unknown move never guesses completion from destination list and same-id different metadata is rejected', async () => {
  const sessionScope = sessionDraftFileScope(SESSION_REF)

  // Destination already has same id+sha256, but move() returns unknown -> MUST remain unknown (never wipe source).
  const unknownMove = createMemoryDraftFiles({
    move: async () => ({ status: 'unknown' }),
  })
  await putDraftFileWithReconcile(unknownMove.service, CREATE_DRAFT_FILE_SCOPE, FILE_A)
  await putDraftFileWithReconcile(unknownMove.service, sessionScope, FILE_A)
  const moveRes = await moveDraftFilesBatchWithReconcile(unknownMove.service, CREATE_DRAFT_FILE_SCOPE, sessionScope, [
    FILE_A,
  ])
  assert.deepEqual(moveRes, [{ id: 'file-a', status: 'unknown' }])

  // put() returns unknown and list() has same id+sha256 but different filename -> MUST stay unknown.
  const diffMetaPut = createMemoryDraftFiles({
    put: async ({ file, bytes, map }) => {
      map.set(file.id, { file: { ...file, name: 'other-name.txt' }, bytes: new Uint8Array(bytes) })
      return { status: 'unknown' }
    },
  })
  assert.equal(await putDraftFileWithReconcile(diffMetaPut.service, sessionScope, FILE_A), 'unknown')

  // Two-tab race: Tab B overwrote same id with different bytes -> Tab A remove with old sha256 gets conflict.
  const twoTab = createMemoryDraftFiles()
  const fileAV2 = validateAndEncodeTurnFile({
    id: 'file-a',
    name: 'report.txt',
    mimeType: 'text/plain',
    bytes: new TextEncoder().encode('tab-b newer bytes'),
  }).file
  await putDraftFileWithReconcile(twoTab.service, sessionScope, fileAV2)
  assert.equal(await removeDraftFileWithReconcile(twoTab.service, sessionScope, FILE_A), 'conflict')
  const stillThere = await restoreDraftFilesForScope(twoTab.service, sessionScope)
  assert.equal(stillThere.files[0].data, fileAV2.data)
})

test('create chain persists metadata-only migration link on move failure/unknown, blocks duplicate create, survives refresh, and reconciles without resending', async () => {
  const docs = makeDocsMemory()
  const journal = await Notebook.open(docs, 'creation-v1')
  const model = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', modelId: 'gpt-5' },
    hostId: 'host-1',
    label: 'GPT-5',
    features: [TURN_INPUT_FILES_FEATURE_V1],
  }
  const session = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', remoteSessionId: 'created-s1' },
    hostId: 'host-1',
    model: model.ref,
    cwd: '/synthetic',
    state: 'active',
  }
  let moveFail = true
  const draftStore = createMemoryDraftFiles({
    move: async ({ from, to, id, expectedSha256, fromMap, toMap }) => {
      if (moveFail) return { status: 'unknown' }
      const entry = fromMap.get(id)
      if (!entry || entry.file.sha256 !== expectedSha256) return { status: 'conflict', code: 'digest-mismatch' }
      toMap.set(id, entry)
      fromMap.delete(id)
      return { status: 'ok', value: entry.file }
    },
  })
  await putDraftFileWithReconcile(draftStore.service, CREATE_DRAFT_FILE_SCOPE, FILE_A)

  let submitCalls = 0
  const outcome = await createFirstMessage({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.create', 'turns.submit'] }),
      tasks: {
        create: async () => ({ ok: true, value: { status: 'created', session } }),
        read: async () => ({ ok: true, value: { ...session, turns: [] } }),
      },
      turns: {
        submitWithFiles: async () => {
          submitCalls += 1
          return { ok: true, value: { session: session.ref, turnId: 'turn-created-1' } }
        },
      },
    },
    journal,
    model,
    cwd: '/synthetic',
    draft: { text: 'hello', note: '' },
    files: [FILE_A],
    live: () => true,
  })
  assert.equal(outcome.status, 'created')
  assert.equal(outcome.fileSendStatus, 'accepted')
  assert.equal(submitCalls, 1)

  const migrated = await finalizeCreateDraftFileMigration({
    operationId: outcome.migrationOperationId,
    draftFiles: draftStore.service,
    journal,
    destination: outcome.session.ref,
    fileSendStatus: outcome.fileSendStatus,
    turnId: outcome.turnId,
    files: [FILE_A],
  })
  assert.equal(migrated.allMoved, false)
  assert.equal(migrated.migration?.fileSendStatus, 'accepted')
  assert.equal(migrated.migration?.turnId, 'turn-created-1')
  assert.equal(JSON.stringify(journal.data).includes(FILE_A.data), false)
  assert.equal(hasBlockedCreateMigrationFiles([migrated.migration], [FILE_A]), true)
  assert.equal(hasBlockedCreateMigrationFiles([migrated.migration], [FILE_B_SAME_NAME]), false)

  // Simulated refresh: reload journal from owner documents -> migration link is preserved.
  const reloadedJournal = await Notebook.open(docs, 'creation-v1')
  const reloadedList = readPendingCreateFileMigrations(reloadedJournal.data)
  assert.equal(reloadedList.length, 1)
  assert.deepEqual(reloadedList[0].destination, session.ref)
  assert.equal(reloadedList[0].items[0].id, 'file-a')

  // Retry ONLY file migration once storage recovers -> moves file without re-sending message.
  moveFail = false
  const reconciled = await reconcilePendingCreateFileMigration({
    draftFiles: draftStore.service,
    journal: reloadedJournal,
    migration: reloadedList[0],
  })
  assert.deepEqual(reconciled.movedIds, ['file-a'])
  assert.equal(reconciled.remaining, undefined)
  assert.equal(readPendingCreateFileMigrations(reloadedJournal.data).length, 0)
  assert.equal(submitCalls, 1)
  const destRestored = await restoreDraftFilesForScope(draftStore.service, sessionDraftFileScope(session.ref))
  assert.deepEqual(destRestored.files.map(f => f.id), ['file-a'])
})

test('createFirstMessage writes pendingCreateFileMigrations in same CAS before dispatch, coexists across two batches, and supports legacy single record', async () => {
  const docs = makeDocsMemory()
  const journal = await Notebook.open(docs, 'creation-v1')
  const model = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', modelId: 'gpt-5' },
    hostId: 'host-1',
    label: 'GPT-5',
    features: [TURN_INPUT_FILES_FEATURE_V1],
  }
  const s1 = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', remoteSessionId: 's-batch-1' },
    hostId: 'host-1',
    model: model.ref,
    cwd: '/synthetic',
    state: 'active',
  }
  const s2 = { ...s1, ref: { providerId: 'codex', remoteSessionId: 's-batch-2' } }
  let seenPendingBeforeDispatch = false
  const runCreate = async (sess, file) =>
    createFirstMessage({
      platform: {
        status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.create', 'turns.submit'] }),
        tasks: {
          create: async () => ({ ok: true, value: { status: 'created', session: sess } }),
          read: async () => ({ ok: true, value: { ...sess, turns: [] } }),
        },
        turns: {
          submitWithFiles: async () => {
            // Crash-window check: migration record must ALREADY be persisted before submitWithFiles runs!
            if (journal.data.receipt === null && (journal.data.pendingCreateFileMigrations?.length ?? 0) >= 1) {
              seenPendingBeforeDispatch = true
            }
            return { ok: true, value: { session: sess.ref, turnId: `turn-${sess.ref.remoteSessionId}` } }
          },
        },
      },
      journal,
      model,
      cwd: '/synthetic',
      draft: { text: 'msg', note: '' },
      files: [file],
      live: () => true,
    })

  const r1 = await runCreate(s1, FILE_A)
  assert.equal(seenPendingBeforeDispatch, true)
  const r2 = await runCreate(s2, FILE_B_SAME_NAME)
  const both = readPendingCreateFileMigrations(journal.data)
  assert.equal(both.length, 2)
  assert.ok(both.some(m => m.operationId === r1.migrationOperationId && m.items[0].id === 'file-a'))
  assert.ok(both.some(m => m.operationId === r2.migrationOperationId && m.items[0].id === 'file-b'))

  // Legacy single-record compatibility: readPendingCreateFileMigrations includes legacy pendingCreateFileMigration.
  const legacyDocs = makeDocsMemory()
  const legacyJournal = await Notebook.open(legacyDocs, 'creation-legacy')
  await legacyJournal.change(d => {
    d.pendingCreateFileMigration = {
      destination: s1.ref,
      fileSendStatus: 'accepted',
      items: [{ id: 'file-a', sha256: both[0].items[0].sha256 }],
    }
  })
  const reloadedLegacy = await Notebook.open(legacyDocs, 'creation-legacy')
  assert.equal(readPendingCreateFileMigrations(reloadedLegacy.data).length, 1)
})

test('more than 16 unresolved batches are all retained without evicting the oldest, and quota failure blocks before tasks.create', async () => {
  const docs = makeDocsMemory()
  const journal = await Notebook.open(docs, 'creation-many')
  const draftStore = createMemoryDraftFiles()
  const model = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', modelId: 'gpt-5' },
    hostId: 'host-1',
    label: 'GPT-5',
    features: [TURN_INPUT_FILES_FEATURE_V1],
  }

  // Create 18 unresolved batches (> 16) and verify the oldest (#0) is never dropped.
  const createdOps = []
  for (let i = 0; i < 18; i += 1) {
    const file = validateAndEncodeTurnFile({
      id: `batch-file-${i}`,
      name: `file-${i}.txt`,
      mimeType: 'text/plain',
      bytes: new TextEncoder().encode(`payload-${i}`),
    }).file
    await putDraftFileWithReconcile(draftStore.service, CREATE_DRAFT_FILE_SCOPE, file)
    const sess = {
      contract: 'cordisx.platform-session/v1',
      schemaVersion: 1,
      ref: { providerId: 'codex', remoteSessionId: `many-s-${i}` },
      hostId: 'host-1',
      model: model.ref,
      cwd: '/synthetic',
      state: 'active',
    }
    const res = await createFirstMessage({
      platform: {
        status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.create', 'turns.submit'] }),
        tasks: {
          create: async () => ({ ok: true, value: { status: 'created', session: sess } }),
          read: async () => ({ ok: true, value: { ...sess, turns: [] } }),
        },
        turns: {
          submitWithFiles: async () => ({ ok: true, value: { session: sess.ref, turnId: `turn-${i}` } }),
        },
      },
      journal,
      model,
      cwd: '/synthetic',
      draft: { text: `draft-${i}`, note: '' },
      files: [file],
      live: () => true,
    })
    createdOps.push(res.migrationOperationId)
  }

  const reloaded = await Notebook.open(docs, 'creation-many')
  const all = readPendingCreateFileMigrations(reloaded.data)
  assert.equal(all.length, 18)
  assert.equal(all[0].operationId, createdOps[0])
  assert.equal(all[0].items[0].id, 'batch-file-0')

  // Reconcile the oldest batch (#0) cleanly while preserving all 17 newer batches.
  const rec0 = await reconcilePendingCreateFileMigration({
    draftFiles: draftStore.service,
    journal: reloaded,
    migration: all[0],
  })
  assert.deepEqual(rec0.movedIds, ['batch-file-0'])
  assert.equal(readPendingCreateFileMigrations(reloaded.data).length, 17)

  // When owner documents rejects due to storage quota before tasks.create, tasks.create is never invoked.
  let createCalls = 0
  const quotaDocs = {
    load: id => docs.load(id),
    replace: async () => ({ status: 'unavailable', code: 'quota-exceeded' }),
  }
  const quotaJournal = await Notebook.open(quotaDocs, 'creation-many')
  await assert.rejects(
    createFirstMessage({
      platform: {
        status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.create', 'turns.submit'] }),
        tasks: {
          create: async () => {
            createCalls += 1
            return { ok: false, error: { code: 'should-not-run' } }
          },
          read: async () => ({ ok: false, error: { code: 'should-not-run' } }),
        },
        turns: { submitWithFiles: async () => ({ ok: false, error: { code: 'should-not-run' } }) },
      },
      journal: quotaJournal,
      model,
      cwd: '/synthetic',
      draft: { text: 'blocked-by-quota', note: '' },
      files: [FILE_A],
      live: () => true,
    }),
    /quota-exceeded/,
  )
  assert.equal(createCalls, 0)
  assert.equal(readPendingCreateFileMigrations(quotaJournal.data).length, 17)
})

test('reconcilePendingDraftFileDeletes survives unknown/restart, deletes only exact sha256, and protects newer or conflicting files', async () => {
  const docs = makeDocsMemory()
  const book = await Notebook.open(docs, SESSION_REF)
  const scope = sessionDraftFileScope(SESSION_REF)
  const [digestA] = await resolveStagedFileDigests([FILE_A])

  let failRemove = true
  const draftStore = createMemoryDraftFiles({
    remove: async ({ id, expectedSha256, map }) => {
      if (failRemove) return { status: 'unknown' }
      const entry = map.get(id)
      if (!entry || entry.file.sha256 !== expectedSha256) return { status: 'conflict', code: 'digest-mismatch' }
      map.delete(id)
      return { status: 'ok', value: null }
    },
  })
  await putDraftFileWithReconcile(draftStore.service, scope, FILE_A)
  await putDraftFileWithReconcile(draftStore.service, scope, FILE_B_SAME_NAME)

  await book.change(d => {
    d.pendingDraftFileDeletes = [{ id: digestA.id, sha256: digestA.sha256, session: SESSION_REF, turnId: 'turn-1' }]
  })

  // First attempt hits unknown -> record stays persisted in book for reopen recovery.
  const first = await reconcilePendingDraftFileDeletes(draftStore.service, book, SESSION_REF)
  assert.equal(first.remainingCount, 1)

  // Simulate process restart / reload -> reconcile succeeds and deletes ONLY FILE_A, preserving FILE_B_SAME_NAME.
  const reloaded = await Notebook.open(docs, SESSION_REF)
  assert.equal(reloaded.data.pendingDraftFileDeletes?.length, 1)
  failRemove = false
  const second = await reconcilePendingDraftFileDeletes(draftStore.service, reloaded, SESSION_REF)
  assert.deepEqual(second.resolvedIds, ['file-a'])
  assert.equal(second.remainingCount, 0)
  assert.equal(reloaded.data.pendingDraftFileDeletes, undefined)
  const remainingFiles = await restoreDraftFilesForScope(draftStore.service, scope)
  assert.deepEqual(remainingFiles.files.map(f => f.id), ['file-b'])

  // Same-id different-sha256 conflict: stale delete record is cleared without deleting user's newer file.
  const fileANewer = validateAndEncodeTurnFile({
    id: 'file-a',
    name: 'report.txt',
    mimeType: 'text/plain',
    bytes: new TextEncoder().encode('user restored newer bytes'),
  }).file
  await putDraftFileWithReconcile(draftStore.service, scope, fileANewer)
  await reloaded.change(d => {
    d.pendingDraftFileDeletes = [{ id: digestA.id, sha256: digestA.sha256, session: SESSION_REF, turnId: 'turn-old' }]
  })
  const conflictRes = await reconcilePendingDraftFileDeletes(draftStore.service, reloaded, SESSION_REF)
  assert.equal(conflictRes.remainingCount, 0)
  const afterConflict = await restoreDraftFilesForScope(draftStore.service, scope)
  assert.ok(afterConflict.files.some(f => f.id === 'file-a' && f.data === fileANewer.data))

  // Tombstone case: remove returns unknown AND list hides the id -> MUST keep delete record (never infer deleted).
  const tombstoneStore = createMemoryDraftFiles({
    remove: async () => ({ status: 'unknown' }),
    list: async () => ({ status: 'ok', value: [] }),
  })
  await reloaded.change(d => {
    d.pendingDraftFileDeletes = [{ id: digestA.id, sha256: digestA.sha256, session: SESSION_REF, turnId: 'turn-tomb' }]
  })
  const tombRes = await reconcilePendingDraftFileDeletes(tombstoneStore.service, reloaded, SESSION_REF)
  assert.equal(tombRes.remainingCount, 1)

  // Non-replacement conflict (e.g. lock conflict while list has same sha256) -> MUST keep delete record.
  const lockConflictStore = createMemoryDraftFiles({
    remove: async () => ({ status: 'conflict', code: 'locked' }),
  })
  await putDraftFileWithReconcile(lockConflictStore.service, scope, FILE_A)
  const lockRes = await reconcilePendingDraftFileDeletes(lockConflictStore.service, reloaded, SESSION_REF)
  assert.equal(lockRes.remainingCount, 1)
})

async function loadUseComposerFilesWithHarness() {
  const source = await readFile(new URL('../src/use-composer-files.ts', import.meta.url), 'utf8')
  const stagedSource = await readFile(new URL('../src/use-staged-attachments.ts', import.meta.url), 'utf8')
  const stagedAttachmentsHref = new URL('../src/staged-attachments.ts', import.meta.url).href
  const map = new Map([
    ['./composer-attachments.js', new URL('../src/composer-attachments.ts', import.meta.url).href],
    ['./composer-file-queue.js', new URL('../src/composer-file-queue.ts', import.meta.url).href],
    ['./composer-paste.js', new URL('../src/composer-paste.ts', import.meta.url).href],
    ['./draft-files-client.js', new URL('../src/draft-files-client.ts', import.meta.url).href],
    ['./staged-attachments.js', stagedAttachmentsHref],
  ])
  const harnessCode = [
    'const hookState = { slots: [], refs: [], effects: [], cleanups: [], idx: 0, refIdx: 0, effIdx: 0, onUpdate: null };',
    'export function __reset(onUpdate) {',
    '  hookState.slots = []; hookState.refs = []; hookState.effects = []; hookState.cleanups = [];',
    '  hookState.idx = 0; hookState.refIdx = 0; hookState.effIdx = 0; hookState.onUpdate = onUpdate;',
    '}',
    'export function __cleanupEffects() {',
    '  for (const fn of hookState.cleanups) { if (typeof fn === "function") fn(); }',
    '  hookState.cleanups = [];',
    '  hookState.slots = hookState.slots.map((v, idx) => (idx >= 100 ? undefined : v));',
    '}',
    'export function __runRender(renderFn) {',
    '  hookState.idx = 0; hookState.refIdx = 0; hookState.effIdx = 0;',
    '  const result = renderFn();',
    '  const pending = hookState.effects.splice(0);',
    '  for (const item of pending) {',
    '    if (typeof hookState.cleanups[item.slot] === "function") hookState.cleanups[item.slot]();',
    '    hookState.cleanups[item.slot] = item.fn();',
    '  }',
    '  return result;',
    '}',
    'export function useState(init) {',
    '  const i = hookState.idx++;',
    '  if (!(i in hookState.slots)) hookState.slots[i] = typeof init === "function" ? init() : init;',
    '  return [hookState.slots[i], v => {',
    '    const next = typeof v === "function" ? v(hookState.slots[i]) : v;',
    '    if (!Object.is(hookState.slots[i], next)) { hookState.slots[i] = next; hookState.onUpdate?.(); }',
    '  }];',
    '}',
    'export function useRef(init) {',
    '  const i = hookState.refIdx++;',
    '  if (!(i in hookState.refs)) hookState.refs[i] = { current: init };',
    '  return hookState.refs[i];',
    '}',
    'export function useEffect(fn, deps) {',
    '  const i = hookState.effIdx++;',
    '  const prev = hookState.slots[i + 100];',
    '  const changed = !deps || !prev || deps.length !== prev.length || deps.some((d, k) => !Object.is(d, prev[k]));',
    '  hookState.slots[i + 100] = deps;',
    '  if (changed) hookState.effects.push({ slot: i, fn });',
    '}',
  ].join('\n')
  const reactHarnessUrl = `data:text/javascript;base64,${Buffer.from(harnessCode).toString('base64')}`
  const compiledStaged = ts.transpileModule(stagedSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
    .replaceAll("'cordisx/react'", `'${reactHarnessUrl}'`)
    .replaceAll("'./staged-attachments.js'", `'${stagedAttachmentsHref}'`)
  const stagedHookUrl = `data:text/javascript;base64,${Buffer.from(compiledStaged).toString('base64')}`
  map.set('./use-staged-attachments.js', stagedHookUrl)
  let compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText.replaceAll("'cordisx/react'", `'${reactHarnessUrl}'`)
  for (const [k, v] of map) compiled = compiled.replaceAll(`'${k}'`, `'${v}'`)
  const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
  const harness = await import(reactHarnessUrl)
  return { useComposerFiles: mod.useComposerFiles, harness }
}

test('useComposerFiles settles reading=false with recreated platform.draftFiles refs and StrictMode remounts', async () => {
  const { useComposerFiles, harness } = await loadUseComposerFilesWithHarness()
  const { service } = createMemoryDraftFiles()
  await putDraftFileWithReconcile(service, CREATE_DRAFT_FILE_SCOPE, FILE_A)
  await putDraftFileWithReconcile(service, CREATE_DRAFT_FILE_SCOPE, FILE_B_SAME_NAME)

  let listCalls = 0
  const wrapService = () => ({
    ...service,
    async list(arg) {
      listCalls += 1
      return service.list(arg)
    },
    async put(arg) {
      return service.put(arg)
    },
    async read(arg) {
      return service.read(arg)
    },
    async move(arg) {
      return service.move(arg)
    },
    async remove(arg) {
      return service.remove(arg)
    },
  })
  const model = { ref: { providerId: 'codex', modelId: 'gpt-5' }, features: [TURN_INPUT_FILES_FEATURE_V1] }

  let latest
  const renderOnce = () =>
    harness.__runRender(() => {
      latest = useComposerFiles({
        scopeKey: 'create',
        draftFileScope: CREATE_DRAFT_FILE_SCOPE,
        platform: { turns: { submitWithFiles: async () => ({ ok: true }) }, draftFiles: wrapService() },
        supportedCapabilities: ['tasks.create', 'turns.submit'],
        platformMode: 'read-write',
        model,
      })
      return latest
    })

  let rerenderScheduled = false
  harness.__reset(() => {
    if (!rerenderScheduled) {
      rerenderScheduled = true
      queueMicrotask(() => {
        rerenderScheduled = false
        renderOnce()
      })
    }
  })

  // Render 1 -> StrictMode simulated cleanup -> Remount render 2.
  renderOnce()
  harness.__cleanupEffects()
  renderOnce()

  await new Promise(resolve => setTimeout(resolve, 60))
  // Trigger subsequent renders with fresh draftFiles wrappers (simulating typing / cwd selection).
  renderOnce()
  renderOnce()
  await new Promise(resolve => setTimeout(resolve, 30))

  assert.equal(latest.files.length, 2)
  assert.equal(latest.reading, false)
  assert.equal(latest.pasteRejectionBlocked, false)
  assert.equal(latest.sendEvaluation.allowed, true)
  // Restore runs once for mount + once for StrictMode remount, NOT on subsequent wrapper re-renders.
  assert.equal(listCalls, 2)

  // Verify failed read settle sets reading=false and blocks silent empty send.
  const failingStore = createMemoryDraftFiles({
    list: async () => ({ status: 'unavailable', code: 'io-error' }),
  })
  harness.__reset(() => {
    if (!rerenderScheduled) {
      rerenderScheduled = true
      queueMicrotask(() => {
        rerenderScheduled = false
        harness.__runRender(() => {
          latest = useComposerFiles({
            scopeKey: 'create-fail',
            draftFileScope: { kind: 'new', draftId: 'creation-fail' },
            platform: { turns: { submitWithFiles: async () => ({ ok: true }) }, draftFiles: failingStore.service },
            supportedCapabilities: ['tasks.create', 'turns.submit'],
            platformMode: 'read-write',
            model,
          })
          return latest
        })
      })
    }
  })
  harness.__runRender(() => {
    latest = useComposerFiles({
      scopeKey: 'create-fail',
      draftFileScope: { kind: 'new', draftId: 'creation-fail' },
      platform: { turns: { submitWithFiles: async () => ({ ok: true }) }, draftFiles: failingStore.service },
      supportedCapabilities: ['tasks.create', 'turns.submit'],
      platformMode: 'read-write',
      model,
    })
    return latest
  })
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(latest.reading, false)
  assert.equal(latest.pasteRejectionBlocked, true)
  assert.equal(latest.rejections.some(item => item.reason === 'read-failed'), true)
})
