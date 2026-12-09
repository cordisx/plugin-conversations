import assert from 'node:assert/strict'
import test from 'node:test'
import { readInBackground } from '../src/background-read.ts'
import { dispatch, normalizeSessionRef, Notebook, resolveRestoredSelection } from '../src/session.ts'

function createMemoryDocuments(initial = new Map()) {
  const store = new Map(initial)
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
      const current = store.get(input.documentId)
      const currentRevision = current?.revision ?? 0
      if (input.expectedRevision !== currentRevision) {
        return { status: 'conflict' }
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
          schemaVersion: next.schemaVersion,
          revision: next.revision,
          value: structuredClone(next.value),
        },
      }
    },
  }
}

test('Notebook persists only normalized selectedSession ref while preserving draft and queue data', async () => {
  const docs = createMemoryDocuments()
  const book = await Notebook.open(docs, 'creation-v1')
  await book.saveDraft({ text: 'unsent draft', note: 'keep me' })
  await book.change(d => {
    d.selectedSession = normalizeSessionRef({
      providerId: 'codex',
      remoteSessionId: 'session-42',
      extraField: 'should-not-persist',
    })
  })

  const reopened = await Notebook.open(docs, 'creation-v1')
  assert.deepEqual(reopened.data.selectedSession, {
    providerId: 'codex',
    remoteSessionId: 'session-42',
  })
  assert.deepEqual(reopened.data.draft, { text: 'unsent draft', note: 'keep me' })
})

test('Notebook rejects invalid selectedSession shapes while accepting legacy records', async () => {
  const docs = createMemoryDocuments()
  const seed = await Notebook.open(docs, 'creation-v1')
  await seed.saveDraft({ text: 'legacy', note: '' })

  const stored = docs.store.get(seed.id)
  assert.ok(stored)
  docs.store.set(seed.id, {
    ...stored,
    value: { ...stored.value, selectedSession: { providerId: '', remoteSessionId: 'bad' } },
  })
  await assert.rejects(() => Notebook.open(docs, 'creation-v1'), /incompatible/)
})

test('resolveRestoredSelection always verifies catalog hits with readInBackground before selecting', async () => {
  const target = { providerId: 'codex', remoteSessionId: 's-1' }
  let promptReadCalled = false
  const platform = {
    tasks: {
      read: async () => {
        promptReadCalled = true
        return { ok: true, value: { ref: target } }
      },
      readIfAuthorized: async ({ session }) => ({
        ok: true,
        value: {
          ref: session,
          title: 'Chat 1',
          state: 'active',
          model: { providerId: 'codex', modelId: 'm' },
          turns: [],
        },
      }),
    },
  }

  const authorized = await resolveRestoredSelection({
    persisted: target,
    capabilities: ['tasks.catalog.read', 'tasks.content.read'],
    sessions: [{ ref: target }],
    listOk: true,
    hasMore: false,
    readInBackground: ref => readInBackground(platform, ref),
  })
  assert.deepEqual(authorized, { view: 'session', session: target, clearPersisted: false })
  assert.equal(promptReadCalled, false)
})

test('resolveRestoredSelection preserves create view with empty draft without probing or restoring prior session', async () => {
  const docs = createMemoryDocuments()
  const book = await Notebook.open(docs, 'creation-v1')
  const previousSession = { providerId: 'codex', remoteSessionId: 's-prev' }
  await book.change(d => {
    d.selectedSession = previousSession
    d.activeView = 'session'
  })
  // User switches to new-chat with an empty input box before hot reload.
  await book.change(d => {
    d.activeView = 'create'
  })

  const reopened = await Notebook.open(docs, 'creation-v1')
  assert.equal(reopened.data.activeView, 'create')
  assert.deepEqual(reopened.data.draft, { text: '', note: '' })
  assert.deepEqual(reopened.data.selectedSession, previousSession)

  let backgroundReadCalled = false
  const createRestored = await resolveRestoredSelection({
    persisted: reopened.data.selectedSession,
    activeView: reopened.data.activeView,
    capabilities: [],
    sessions: [{ ref: previousSession }],
    listOk: false,
    hasMore: false,
    readInBackground: async () => {
      backgroundReadCalled = true
      return { status: 'read' }
    },
  })
  assert.deepEqual(createRestored, { view: 'create', clearPersisted: false })
  assert.equal(backgroundReadCalled, false)

  // Exiting create back to the prior session restores the session view cleanly.
  await reopened.change(d => {
    d.activeView = 'session'
  })
  const afterExit = await Notebook.open(docs, 'creation-v1')
  const sessionRestored = await resolveRestoredSelection({
    persisted: afterExit.data.selectedSession,
    activeView: afterExit.data.activeView,
    capabilities: ['tasks.catalog.read', 'tasks.content.read'],
    sessions: [{ ref: previousSession }],
    listOk: true,
    hasMore: false,
    readInBackground: async () => ({ status: 'read' }),
  })
  assert.deepEqual(sessionRestored, { view: 'session', session: previousSession, clearPersisted: false })
})

test('Notebook accepts legacy documents without activeView and rejects invalid activeView', async () => {
  const docs = createMemoryDocuments()
  const seed = await Notebook.open(docs, 'creation-v1')
  const legacySession = { providerId: 'codex', remoteSessionId: 'legacy-1' }
  await seed.change(d => {
    d.selectedSession = legacySession
  })

  const legacyReopened = await Notebook.open(docs, 'creation-v1')
  assert.equal(legacyReopened.data.activeView, undefined)
  const legacyResolved = await resolveRestoredSelection({
    persisted: legacyReopened.data.selectedSession,
    activeView: legacyReopened.data.activeView,
    capabilities: ['tasks.catalog.read', 'tasks.content.read'],
    sessions: [{ ref: legacySession }],
    listOk: true,
    hasMore: false,
    readInBackground: async () => ({ status: 'read' }),
  })
  assert.deepEqual(legacyResolved, { view: 'session', session: legacySession, clearPersisted: false })

  const stored = docs.store.get(seed.id)
  assert.ok(stored)
  docs.store.set(seed.id, {
    ...stored,
    value: { ...stored.value, activeView: 'invalid-view' },
  })
  await assert.rejects(() => Notebook.open(docs, 'creation-v1'), /incompatible/)
})

test('resolveRestoredSelection does not select or clear on unsupported, unauthorized, or transient errors', async () => {
  const target = { providerId: 'codex', remoteSessionId: 's-1' }

  const unsupportedPlatform = { tasks: {} }
  const unsupported = await resolveRestoredSelection({
    persisted: target,
    capabilities: ['tasks.catalog.read', 'tasks.content.read'],
    sessions: [{ ref: target }],
    listOk: true,
    hasMore: false,
    readInBackground: ref => readInBackground(unsupportedPlatform, ref),
  })
  assert.deepEqual(unsupported, { clearPersisted: false })

  for (const code of ['permission-denied', 'permission-undeclared']) {
    const unauthorizedPlatform = {
      tasks: {
        readIfAuthorized: async () => ({ ok: false, error: { code } }),
      },
    }
    const unauthorized = await resolveRestoredSelection({
      persisted: target,
      capabilities: ['tasks.catalog.read', 'tasks.content.read'],
      sessions: [{ ref: target }],
      listOk: true,
      hasMore: false,
      readInBackground: ref => readInBackground(unauthorizedPlatform, ref),
    })
    assert.deepEqual(unauthorized, { clearPersisted: false })
  }

  const transientPlatform = {
    tasks: {
      readIfAuthorized: async () => ({ ok: false, error: { code: 'unavailable' } }),
    },
  }
  const transient = await resolveRestoredSelection({
    persisted: target,
    capabilities: ['tasks.catalog.read', 'tasks.content.read'],
    sessions: [{ ref: target }],
    listOk: true,
    hasMore: true,
    readInBackground: ref => readInBackground(transientPlatform, ref),
  })
  assert.deepEqual(transient, { clearPersisted: false })

  const thrown = await resolveRestoredSelection({
    persisted: target,
    capabilities: ['tasks.catalog.read', 'tasks.content.read'],
    sessions: [{ ref: target }],
    listOk: true,
    hasMore: false,
    readInBackground: async () => {
      throw new Error('network')
    },
  })
  assert.deepEqual(thrown, { clearPersisted: false })
})

test('resolveRestoredSelection never probes without required capabilities or list availability', async () => {
  const target = { providerId: 'codex', remoteSessionId: 's-1' }
  let probed = false
  const noContentCap = await resolveRestoredSelection({
    persisted: target,
    capabilities: ['tasks.catalog.read'],
    sessions: [{ ref: target }],
    listOk: true,
    hasMore: false,
    readInBackground: async () => {
      probed = true
      return { status: 'read' }
    },
  })
  assert.deepEqual(noContentCap, { clearPersisted: false })
  assert.equal(probed, false)

  const listFailed = await resolveRestoredSelection({
    persisted: target,
    capabilities: ['tasks.catalog.read', 'tasks.content.read'],
    sessions: [],
    listOk: false,
    hasMore: false,
    readInBackground: async () => {
      probed = true
      return { status: 'read' }
    },
  })
  assert.deepEqual(listFailed, { clearPersisted: false })
  assert.equal(probed, false)
})

test('resolveRestoredSelection handles paged hits and clears deleted sessions', async () => {
  const target = { providerId: 'codex', remoteSessionId: 'deleted-1' }
  const deletedInFullList = await resolveRestoredSelection({
    persisted: target,
    capabilities: ['tasks.catalog.read', 'tasks.content.read'],
    sessions: [{ ref: { providerId: 'codex', remoteSessionId: 'other' } }],
    listOk: true,
    hasMore: false,
    readInBackground: async () => ({ status: 'read' }),
  })
  assert.deepEqual(deletedInFullList, { clearPersisted: true })

  const notFoundPlatform = {
    tasks: {
      readIfAuthorized: async () => ({ ok: false, error: { code: 'task-not-found' } }),
    },
  }
  const notFoundInPagedList = await resolveRestoredSelection({
    persisted: target,
    capabilities: ['tasks.catalog.read', 'tasks.content.read'],
    sessions: [{ ref: { providerId: 'codex', remoteSessionId: 'other' } }],
    listOk: true,
    hasMore: true,
    readInBackground: ref => readInBackground(notFoundPlatform, ref),
  })
  assert.deepEqual(notFoundInPagedList, { clearPersisted: true })

  const foundPlatform = {
    tasks: {
      readIfAuthorized: async ({ session }) => ({
        ok: true,
        value: {
          ref: session,
          title: 'Paged',
          state: 'active',
          model: { providerId: 'codex', modelId: 'm' },
          turns: [],
        },
      }),
    },
  }
  const foundInPagedList = await resolveRestoredSelection({
    persisted: target,
    capabilities: ['tasks.catalog.read', 'tasks.content.read'],
    sessions: [{ ref: { providerId: 'codex', remoteSessionId: 'other' } }],
    listOk: true,
    hasMore: true,
    readInBackground: ref => readInBackground(foundPlatform, ref),
  })
  assert.deepEqual(foundInPagedList, { view: 'session', session: target, clearPersisted: false })
})

test('Notebook.saveDraft persists noteLabel updates and removals while skipping identical drafts', async () => {
  const docs = createMemoryDocuments()
  const ref = { providerId: 'codex', remoteSessionId: 'draft-note-label-1' }
  const book = await Notebook.open(docs, ref)

  await book.saveDraft({ text: 'same body', note: 'same note', noteLabel: 'Old label' })
  assert.equal(book.revision, 1)
  assert.deepEqual(book.data.draft, { text: 'same body', note: 'same note', noteLabel: 'Old label' })

  // Identical draft (text, note, and noteLabel all unchanged) must not write an extra revision.
  await book.saveDraft({ text: 'same body', note: 'same note', noteLabel: 'Old label' })
  assert.equal(book.revision, 1)

  // Changing only noteLabel must persist and survive Notebook.open().
  await book.saveDraft({ text: 'same body', note: 'same note', noteLabel: 'New label' })
  assert.equal(book.revision, 2)
  const afterRename = await Notebook.open(docs, ref)
  assert.equal(afterRename.revision, 2)
  assert.deepEqual(afterRename.data.draft, { text: 'same body', note: 'same note', noteLabel: 'New label' })

  // Re-saving the unchanged renamed draft stays at revision 2.
  await afterRename.saveDraft({ text: 'same body', note: 'same note', noteLabel: 'New label' })
  assert.equal(afterRename.revision, 2)

  // Removing noteLabel (by omitting it) must persist and survive Notebook.open().
  await afterRename.saveDraft({ text: 'same body', note: 'same note' })
  assert.equal(afterRename.revision, 3)
  const afterRemove = await Notebook.open(docs, ref)
  assert.equal(afterRemove.revision, 3)
  assert.deepEqual(afterRemove.data.draft, { text: 'same body', note: 'same note' })
  assert.equal('noteLabel' in afterRemove.data.draft, false)

  // Identical drafts without noteLabel (omitted or explicit undefined) must not write extra revisions.
  await afterRemove.saveDraft({ text: 'same body', note: 'same note' })
  await afterRemove.saveDraft({ text: 'same body', note: 'same note', noteLabel: undefined })
  assert.equal(afterRemove.revision, 3)

  // Removing noteLabel via explicit undefined also persists cleanly without leaving an undefined key.
  await afterRemove.saveDraft({ text: 'same body', note: 'same note', noteLabel: 'Temp label' })
  assert.equal(afterRemove.revision, 4)
  await afterRemove.saveDraft({ text: 'same body', note: 'same note', noteLabel: undefined })
  assert.equal(afterRemove.revision, 5)
  const afterExplicitUndefined = await Notebook.open(docs, ref)
  assert.equal(afterExplicitUndefined.revision, 5)
  assert.deepEqual(afterExplicitUndefined.data.draft, { text: 'same body', note: 'same note' })
  assert.equal('noteLabel' in afterExplicitUndefined.data.draft, false)
})

test('Notebook.saveDraft preserves coalescing and rebases conflicts across noteLabel edits', async () => {
  const docs = createMemoryDocuments()
  const ref = { providerId: 'codex', remoteSessionId: 'draft-note-label-2' }
  const book = await Notebook.open(docs, ref)

  const first = book.saveDraft({ text: 'body', note: 'note', noteLabel: 'Label A' })
  const second = book.saveDraft({ text: 'body', note: 'note', noteLabel: 'Label B' })
  assert.equal(first, second)
  await second
  assert.equal(book.revision, 1)
  assert.deepEqual((await Notebook.open(docs, ref)).data.draft, {
    text: 'body',
    note: 'note',
    noteLabel: 'Label B',
  })

  // Coalescing back to the persisted draft skips the write.
  const backAndForth = book.saveDraft({ text: 'body', note: 'note', noteLabel: 'Transient' })
  const reverted = book.saveDraft({ text: 'body', note: 'note', noteLabel: 'Label B' })
  assert.equal(backAndForth, reverted)
  await reverted
  assert.equal(book.revision, 1)

  // External revision advance smoothly rebases the draft without throwing a conflict error.
  const stored = docs.store.get(book.id)
  assert.ok(stored)
  docs.store.set(book.id, { ...stored, revision: stored.revision + 1 })
  await book.saveDraft({ text: 'body', note: 'note', noteLabel: 'Rebased' })
  assert.equal(book.revision, 3)
  assert.deepEqual(book.data.draft, { text: 'body', note: 'note', noteLabel: 'Rebased' })
  assert.deepEqual((await Notebook.open(docs, ref)).data.draft, {
    text: 'body',
    note: 'note',
    noteLabel: 'Rebased',
  })
})

test('dispatch preserves a concurrent noteLabel-only draft edit and clears an unchanged draft', async () => {
  const docs = createMemoryDocuments()
  const ref = { providerId: 'codex', remoteSessionId: 'draft-dispatch-1' }
  const book = await Notebook.open(docs, ref)
  const sentDraft = { text: 'hello', note: 'annotation', noteLabel: 'Old label' }
  await book.saveDraft(sentDraft)

  const chat = { ref, state: 'active', turns: [] }
  const platform = {
    turns: {
      submit: async () => {
        await book.saveDraft({ text: 'hello', note: 'annotation', noteLabel: 'New label' })
        return { ok: true, value: { session: ref, turnId: 'turn-1' } }
      },
    },
  }

  await dispatch(platform, book, chat, sentDraft, 'send')
  assert.deepEqual(book.data.draft, { text: 'hello', note: 'annotation', noteLabel: 'New label' })
  assert.deepEqual((await Notebook.open(docs, ref)).data.draft, {
    text: 'hello',
    note: 'annotation',
    noteLabel: 'New label',
  })

  const unchangedRef = { providerId: 'codex', remoteSessionId: 'draft-dispatch-2' }
  const unchangedBook = await Notebook.open(docs, unchangedRef)
  await unchangedBook.saveDraft(sentDraft)
  await dispatch(
    {
      turns: {
        submit: async () => ({ ok: true, value: { session: unchangedRef, turnId: 'turn-2' } }),
      },
    },
    unchangedBook,
    { ref: unchangedRef, state: 'active', turns: [] },
    sentDraft,
    'send',
  )
  assert.deepEqual(unchangedBook.data.draft, { text: '', note: '' })
  assert.deepEqual((await Notebook.open(docs, unchangedRef)).data.draft, { text: '', note: '' })
})
