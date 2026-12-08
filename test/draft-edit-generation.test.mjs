import assert from 'node:assert/strict'
import test from 'node:test'
import { dispatch, Notebook } from '../src/session.ts'

function createDocuments(store = new Map()) {
  return {
    async load(id) {
      const snapshot = store.get(id)
      return snapshot ? { status: 'loaded', snapshot: structuredClone(snapshot) } : { status: 'missing' }
    },
    async replace({ documentId, expectedRevision, schemaVersion, value }) {
      if ((store.get(documentId)?.revision ?? 0) !== expectedRevision) return { status: 'conflict' }
      const snapshot = { revision: expectedRevision + 1, schemaVersion, value: structuredClone(value) }
      store.set(documentId, snapshot)
      return { status: 'accepted', snapshot: structuredClone(snapshot) }
    },
  }
}

async function createSendFixture() {
  const store = new Map()
  const docs = createDocuments(store)
  const ref = { providerId: 'synthetic', remoteSessionId: 'draft-race' }
  const draft = { text: 'original draft', note: 'comment' }
  const book = await Notebook.open(docs, ref)
  await book.saveDraft(draft)
  let started
  let release
  let sends = 0
  const ready = new Promise(resolve => {
    started = resolve
  })
  const response = new Promise(resolve => {
    release = resolve
  })
  const platform = {
    turns: {
      submit: async () => {
        sends++
        started()
        return await response
      },
    },
  }
  const pending = dispatch(platform, book, { ref, state: 'active', turns: [] }, draft, 'send')
  await ready
  return { store, docs, ref, draft, book, pending, release, sends: () => sends }
}

test('a same-page edit reverted before the send receipt remains as the new draft', async () => {
  const fixture = await createSendFixture()
  await fixture.book.saveDraft({ text: 'later edit', note: '' })
  await fixture.book.saveDraft(fixture.draft)
  fixture.release({ ok: true, value: { session: fixture.ref, turnId: 'turn' } })
  await fixture.pending
  assert.deepEqual((await Notebook.open(fixture.docs, fixture.ref)).data.draft, fixture.draft)
  assert.equal(fixture.sends(), 1)
})

test('a different page editing back to the same draft survives receipt-write conflict', async () => {
  const fixture = await createSendFixture()
  const otherDocs = createDocuments(fixture.store)
  const otherBook = await Notebook.open(otherDocs, fixture.ref)
  await otherBook.saveDraft({ text: 'later edit', note: '' })
  await otherBook.saveDraft(fixture.draft)
  fixture.release({ ok: true, value: { session: fixture.ref, turnId: 'turn' } })
  await fixture.pending
  const reopened = await Notebook.open(fixture.docs, fixture.ref)
  assert.deepEqual(reopened.data.draft, fixture.draft)
  assert.equal(reopened.data.receipt?.state, 'accepted')
  assert.equal(fixture.sends(), 1)
})
