import assert from 'node:assert/strict'
import test from 'node:test'
import { dispatch, Notebook, releaseReviewedReceipt } from '../src/session.ts'

const SHA256_A = 'a'.repeat(64)

function createMemoryDocuments() {
  const store = new Map()
  let loadCalls = 0
  let replaceCalls = 0
  return {
    store,
    get loadCalls() {
      return loadCalls
    },
    get replaceCalls() {
      return replaceCalls
    },
    async load(id) {
      loadCalls++
      const entry = store.get(id)
      if (!entry) return { status: 'missing', revision: 0 }
      return {
        status: 'loaded',
        snapshot: {
          contract: 'cordisx.owner-documents/v1',
          schemaVersion: entry.schemaVersion,
          revision: entry.revision,
          value: structuredClone(entry.value),
        },
      }
    },
    async replace(input) {
      replaceCalls++
      const current = store.get(input.documentId)
      const currentRevision = current?.revision ?? 0
      if (input.expectedRevision !== currentRevision) {
        return { status: 'conflict', actualRevision: currentRevision }
      }
      const next = {
        schemaVersion: input.schemaVersion,
        revision: currentRevision + 1,
        value: structuredClone(input.value),
      }
      store.set(input.documentId, next)
      return {
        status: 'accepted',
        snapshot: {
          contract: 'cordisx.owner-documents/v1',
          schemaVersion: next.schemaVersion,
          revision: next.revision,
          value: structuredClone(next.value),
        },
      }
    },
  }
}

test('Notebook.saveDraft smoothly rebases across another tab revision bump while preserving remote transactional state', async () => {
  const docs = createMemoryDocuments()
  const ref = { providerId: 'codex', remoteSessionId: 'session-rebase-1' }

  const tabA = await Notebook.open(docs, ref)
  await tabA.saveDraft({ text: 'initial', note: '' })
  assert.equal(tabA.revision, 1)

  // Tab B opens the same document and persists rich transactional state + bumps revision.
  const tabB = await Notebook.open(docs, ref)
  const remoteReceipt = {
    id: 'rcpt-remote-1',
    draft: { text: 'sent from tab B', note: '' },
    state: 'accepted',
    action: 'send',
    turn: 'turn-42',
  }
  const remoteQueue = [{ id: 'q-1', draft: { text: 'queued follow-up', note: '' }, after: 'turn-42' }]
  const remoteAcceptedSteers = [{ id: 'steer-1', turn: 'turn-42', session: ref, readBack: false }]
  const remoteMigrations = [{
    operationId: 'mig-1',
    destination: ref,
    fileSendStatus: 'pending',
    items: [{ id: 'file-1', sha256: SHA256_A }],
  }]
  const remoteAnnotations = [{ id: 'ann-1', comment: 'Keep this annotation' }]
  await tabB.change(d => {
    d.draft = { text: 'stale tab B draft', note: 'tab B note' }
    d.receipt = remoteReceipt
    d.queue = remoteQueue
    d.acceptedSteers = remoteAcceptedSteers
    d.pendingCreateFileMigrations = remoteMigrations
    d.annotations = remoteAnnotations
  })
  assert.equal(tabB.revision, 2)

  // Tab A (still at revision 1) types a new draft: must smoothly reload, preserve all remote fields, and persist.
  await tabA.saveDraft({ text: 'tab A latest draft', note: 'tab A note', noteLabel: 'Review' })
  assert.equal(tabA.revision, 3)
  assert.deepEqual(tabA.data.draft, { text: 'tab A latest draft', note: 'tab A note', noteLabel: 'Review' })
  assert.deepEqual(tabA.data.receipt, remoteReceipt)
  assert.deepEqual(tabA.data.queue, remoteQueue)
  assert.deepEqual(tabA.data.acceptedSteers, remoteAcceptedSteers)
  assert.deepEqual(tabA.data.pendingCreateFileMigrations, remoteMigrations)
  assert.deepEqual(tabA.data.annotations, remoteAnnotations)

  // Verify persisted snapshot matches exactly.
  const reopened = await Notebook.open(docs, ref)
  assert.equal(reopened.revision, 3)
  assert.deepEqual(reopened.data.draft, { text: 'tab A latest draft', note: 'tab A note', noteLabel: 'Review' })
  assert.deepEqual(reopened.data.receipt, remoteReceipt)
  assert.deepEqual(reopened.data.queue, remoteQueue)
  assert.deepEqual(reopened.data.acceptedSteers, remoteAcceptedSteers)
  assert.deepEqual(reopened.data.pendingCreateFileMigrations, remoteMigrations)
  assert.deepEqual(reopened.data.annotations, remoteAnnotations)
})

test('New Chat creation-v1 journal saveDraft rebases cleanly when another tab updates view state', async () => {
  const docs = createMemoryDocuments()
  const journalTabA = await Notebook.open(docs, 'creation-v1')
  const journalTabB = await Notebook.open(docs, 'creation-v1')

  // Tab B switches selectedSession / activeView on shared creation-v1 journal.
  await journalTabB.change(d => {
    d.selectedSession = { providerId: 'codex', remoteSessionId: 'session-99' }
    d.activeView = 'session'
    d.targetEfforts = { 'codex::gpt-5': 'high' }
  })
  assert.equal(journalTabB.revision, 1)

  // Tab A types in New Chat without ever seeing the jarring conflict banner.
  await journalTabA.saveDraft({ text: 'Hello from New Chat', note: '' })
  assert.equal(journalTabA.revision, 2)
  assert.deepEqual(journalTabA.data.draft, { text: 'Hello from New Chat', note: '' })
  assert.deepEqual(journalTabA.data.selectedSession, { providerId: 'codex', remoteSessionId: 'session-99' })
  assert.equal(journalTabA.data.activeView, 'session')
  assert.deepEqual(journalTabA.data.targetEfforts, { 'codex::gpt-5': 'high' })
})

test('Notebook.saveDraft succeeds up to 3 conflict retries and fails closed after 3 exhausted retries', async () => {
  const ref = { providerId: 'codex', remoteSessionId: 'session-retry-bounds' }

  // 3 consecutive conflicts -> 4th attempt (retry #3) succeeds.
  const docs3 = createMemoryDocuments()
  const book3 = await Notebook.open(docs3, ref)
  await book3.saveDraft({ text: 'seed', note: '' })
  let injectedConflicts = 0
  const baseReplace3 = docs3.replace.bind(docs3)
  docs3.replace = async input => {
    if (injectedConflicts < 3) {
      injectedConflicts++
      const entry = docs3.store.get(input.documentId)
      docs3.store.set(input.documentId, {
        ...entry,
        revision: entry.revision + 1,
        value: { ...entry.value, draft: { text: `remote-${injectedConflicts}`, note: '' } },
      })
    }
    return baseReplace3(input)
  }
  await book3.saveDraft({ text: 'winner after 3 retries', note: '' })
  assert.equal(injectedConflicts, 3)
  assert.equal(book3.revision, 5)
  assert.deepEqual(book3.data.draft, { text: 'winner after 3 retries', note: '' })

  // 4 consecutive conflicts -> bounded retry cap triggers conflict error without writing unsaved draft locally.
  const docs4 = createMemoryDocuments()
  const book4 = await Notebook.open(docs4, ref)
  await book4.saveDraft({ text: 'seed', note: '' })
  let attempts4 = 0
  const baseReplace4 = docs4.replace.bind(docs4)
  docs4.replace = async input => {
    attempts4++
    const entry = docs4.store.get(input.documentId)
    docs4.store.set(input.documentId, {
      ...entry,
      revision: entry.revision + 1,
      value: { ...entry.value, draft: { text: `remote-loop-${attempts4}`, note: '' } },
    })
    return baseReplace4(input)
  }
  await assert.rejects(() => book4.saveDraft({ text: 'cannot land', note: '' }), /^Error: conflict$/u)
  assert.equal(attempts4, 4) // 1 initial attempt + 3 bounded retries
  assert.notEqual(book4.data.draft.text, 'cannot land')
})

test('Notebook.saveDraft coalesces newer keystrokes arriving during conflict reload and skips identical reloaded drafts', async () => {
  const docs = createMemoryDocuments()
  const ref = { providerId: 'codex', remoteSessionId: 'session-coalesce-reload' }
  const bookA = await Notebook.open(docs, ref)
  await bookA.saveDraft({ text: 'v0', note: '' })

  const bookB = await Notebook.open(docs, ref)
  await bookB.change(d => {
    d.queue = [{ id: 'q-remote', draft: { text: 'queued', note: '' }, after: 't-1' }]
  })

  const loadStarted = Promise.withResolvers()
  const releaseLoad = Promise.withResolvers()
  const baseLoad = docs.load.bind(docs)
  let intercepted = false
  docs.load = async id => {
    if (!intercepted) {
      intercepted = true
      loadStarted.resolve()
      await releaseLoad.promise
    }
    return baseLoad(id)
  }

  const replaceBefore = docs.replaceCalls
  const first = bookA.saveDraft({ text: 'v1', note: '' })
  await loadStarted.promise
  const second = bookA.saveDraft({ text: 'v2-latest', note: '' })
  assert.equal(first, second)
  releaseLoad.resolve()
  await second

  // Only 1 conflict replace + 1 retry replace carrying 'v2-latest' (no wasted intermediate write for 'v1').
  assert.equal(docs.replaceCalls - replaceBefore, 2)
  assert.deepEqual(bookA.data.draft, { text: 'v2-latest', note: '' })
  assert.deepEqual(bookA.data.queue, [{ id: 'q-remote', draft: { text: 'queued', note: '' }, after: 't-1' }])

  // If another tab already wrote the exact same draft, conflict reload skips an extra write and syncs revision.
  const bookB2 = await Notebook.open(docs, ref)
  await bookB2.change(d => {
    d.draft = { text: 'already-synced', note: '' }
    d.annotations = [{ id: 'ann-sync', comment: 'Synced from tab B' }]
  })
  const replaceCountBeforeSync = docs.replaceCalls
  await bookA.saveDraft({ text: 'already-synced', note: '' })
  assert.equal(docs.replaceCalls - replaceCountBeforeSync, 1) // 1 conflict detect -> reload -> sameDraft -> done
  assert.equal(bookA.revision, bookB2.revision)
  assert.deepEqual(bookA.data.annotations, [{ id: 'ann-sync', comment: 'Synced from tab B' }])
})

test('Transactional change(), dispatch(), and releaseReviewedReceipt() keep strict CAS and receipt fencing', async () => {
  const docs = createMemoryDocuments()
  const ref = { providerId: 'codex', remoteSessionId: 'session-strict-cas' }
  const tabA = await Notebook.open(docs, ref)
  await tabA.saveDraft({ text: 'hello', note: '' })

  const tabB = await Notebook.open(docs, ref)
  await tabB.change(d => {
    d.receipt = {
      id: 'rcpt-tab-b',
      draft: { text: 'hello', note: '' },
      state: 'dispatching',
      action: 'send',
      turn: '',
    }
  })

  // Direct transactional change() MUST still reject with 'conflict' on stale revision.
  await assert.rejects(
    () =>
      tabA.change(d => {
        d.receipt = {
          id: 'rcpt-tab-a',
          draft: { text: 'hello', note: '' },
          state: 'dispatching',
          action: 'send',
          turn: '',
        }
      }),
    /^Error: conflict$/u,
  )
  assert.equal(tabA.revision, 1)
  assert.equal(tabA.data.receipt, null)

  // dispatch() on stale tabA MUST fail closed before calling turns.submit.
  let submitCalls = 0
  await assert.rejects(
    () =>
      dispatch(
        {
          turns: {
            submit: async () => {
              submitCalls++
              return { ok: true, value: { session: ref, turnId: 'turn-1' } }
            },
          },
        },
        tabA,
        { ref, state: 'active', turns: [] },
        { text: 'hello', note: '' },
        'send',
      ),
    /^Error: conflict$/u,
  )
  assert.equal(submitCalls, 0)

  // Even after tabA rebases an ordinary draft save (bringing remote receipt into tabA.data),
  // dispatch() sees the preserved remote receipt and refuses duplicate send with 'outstanding'.
  await tabA.saveDraft({ text: 'hello edited', note: '' })
  assert.equal(tabA.data.receipt?.id, 'rcpt-tab-b')
  await assert.rejects(
    () =>
      dispatch(
        {
          turns: {
            submit: async () => {
              submitCalls++
              return { ok: true, value: { session: ref, turnId: 'turn-2' } }
            },
          },
        },
        tabA,
        { ref, state: 'active', turns: [] },
        { text: 'hello edited', note: '' },
        'send',
      ),
    /^Error: outstanding$/u,
  )
  assert.equal(submitCalls, 0)

  // releaseReviewedReceipt still rejects mismatched receipt IDs with 'receipt.conflict'.
  await assert.rejects(() => releaseReviewedReceipt(tabA, 'wrong-id'), /^Error: receipt\.conflict$/u)
  assert.equal(tabA.data.receipt?.id, 'rcpt-tab-b')
})

test('Notebook.saveDraft fails closed on incompatible schema, corrupted data, unavailable, or missing reload', async () => {
  const ref = { providerId: 'codex', remoteSessionId: 'session-fail-closed' }

  // 1. Unknown newer schemaVersion -> throws 'incompatible' and never clobbers remote v2 document.
  const docsSchema = createMemoryDocuments()
  const bookSchema = await Notebook.open(docsSchema, ref)
  await bookSchema.saveDraft({ text: 'v1 draft', note: '' })
  docsSchema.store.set(bookSchema.id, {
    schemaVersion: 2,
    revision: 2,
    value: { futureField: 'preserve-me' },
  })
  await assert.rejects(() => bookSchema.saveDraft({ text: 'attempt v1 write', note: '' }), /^Error: incompatible$/u)
  assert.equal(bookSchema.revision, 1)
  assert.deepEqual(bookSchema.data.draft, { text: 'v1 draft', note: '' })
  assert.deepEqual(docsSchema.store.get(bookSchema.id), {
    schemaVersion: 2,
    revision: 2,
    value: { futureField: 'preserve-me' },
  })

  // 2. Corrupted schemaVersion 1 payload -> throws 'incompatible' and never clobbers remote document.
  const docsCorrupt = createMemoryDocuments()
  const bookCorrupt = await Notebook.open(docsCorrupt, ref)
  await bookCorrupt.saveDraft({ text: 'v1 draft', note: '' })
  docsCorrupt.store.set(bookCorrupt.id, {
    schemaVersion: 1,
    revision: 2,
    value: { draft: 42, queue: 'invalid' },
  })
  await assert.rejects(() => bookCorrupt.saveDraft({ text: 'attempt overwrite', note: '' }), /^Error: incompatible$/u)
  assert.equal(bookCorrupt.revision, 1)
  assert.deepEqual(bookCorrupt.data.draft, { text: 'v1 draft', note: '' })
  assert.equal(docsCorrupt.store.get(bookCorrupt.id).revision, 2)

  // 3. Unavailable load during conflict reload -> propagates error code without clobbering local state.
  const docsUnavailable = createMemoryDocuments()
  const bookUnavailable = await Notebook.open(docsUnavailable, ref)
  await bookUnavailable.saveDraft({ text: 'v1 draft', note: '' })
  const entry = docsUnavailable.store.get(bookUnavailable.id)
  docsUnavailable.store.set(bookUnavailable.id, { ...entry, revision: 2 })
  docsUnavailable.load = async () => ({
    status: 'unavailable',
    code: 'stale-generation',
    diagnostic: 'generation expired',
    recoverable: true,
  })
  await assert.rejects(
    () => bookUnavailable.saveDraft({ text: 'after stale gen', note: '' }),
    /^Error: stale-generation$/u,
  )
  assert.equal(bookUnavailable.revision, 1)
  assert.deepEqual(bookUnavailable.data.draft, { text: 'v1 draft', note: '' })

  // 4. Unexpected missing document during conflict reload -> fails closed with 'conflict' without wiping local state.
  const docsMissing = createMemoryDocuments()
  const bookMissing = await Notebook.open(docsMissing, ref)
  await bookMissing.saveDraft({ text: 'v1 draft', note: '' })
  docsMissing.store.delete(bookMissing.id)
  await assert.rejects(() => bookMissing.saveDraft({ text: 'after vanish', note: '' }), /^Error: conflict$/u)
  assert.equal(bookMissing.revision, 1)
  assert.deepEqual(bookMissing.data.draft, { text: 'v1 draft', note: '' })
})
