import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { SESSION_REF } from './turn-files-fixtures.mjs'

const { key } = await import('../src/session.ts')
const {
  appendPendingFileHandoff,
  attachAcceptedFileHandoff,
  removePendingFileIds,
  recordFileSendHandoffOutcome,
  selectSessionPendingFiles,
} = await import('../src/file-handoff-store.ts')
const other = { ...SESSION_REF, remoteSessionId: 'other-session' }
const files = [{ id: 'original-file', name: 'synthetic.png' }]

function makeCallbacks(getStore, setStore) {
  return {
    onRecordFileBatch: batch => setStore(appendPendingFileHandoff(getStore(), batch)),
    onAttachAcceptedFileHandoff: (target, handoffId, acceptedHandoff) =>
      setStore(attachAcceptedFileHandoff(getStore(), key(target), handoffId, acceptedHandoff)),
  }
}

test('late acceptance updates the existing batch without touching new files, other targets, or child state', () => {
  let store = appendPendingFileHandoff({}, { id: 'batch', targetKey: key(SESSION_REF), files })
  store = appendPendingFileHandoff(store, { id: 'new-batch', targetKey: key(SESSION_REF), files: [{ id: 'new-file' }] })
  store = appendPendingFileHandoff(store, { id: 'other-batch', targetKey: key(other), files: [{ id: 'other-file' }] })
  let childCalls = 0
  recordFileSendHandoffOutcome({
    batchId: 'batch',
    alive: false,
    outcome: { status: 'accepted', turnId: 'turn', inputId: 'input', persistedAccepted: true },
    mode: 'steer',
    target: SESSION_REF,
    sourceDraft: { text: 'old', note: '' },
    editorDraft: { text: 'old', note: '' },
    annotations: [],
    files,
    callbacks: makeCallbacks(() => store, next => {
      store = next
    }),
    recordAcceptedSend: () => {
      childCalls++
      return true
    },
  })
  assert.equal(childCalls, 0)
  assert.equal(store[key(SESSION_REF)].length, 2)
  assert.equal(store[key(SESSION_REF)].find(batch => batch.id === 'batch').acceptedHandoff.inputId, 'input')
  assert.equal(store[key(SESSION_REF)].find(batch => batch.id === 'new-batch').files[0].id, 'new-file')
  assert.equal(store[key(other)].find(batch => batch.id === 'other-batch').files[0].id, 'other-file')
})

test('late acceptance never resurrects a batch or file the user fully removed', () => {
  let store = appendPendingFileHandoff({}, { id: 'batch', targetKey: key(SESSION_REF), files })
  store = removePendingFileIds(store, key(SESSION_REF), ['original-file'])
  recordFileSendHandoffOutcome({
    batchId: 'batch',
    alive: false,
    outcome: { status: 'accepted', turnId: 'turn', inputId: 'input', persistedAccepted: true },
    mode: 'steer',
    target: SESSION_REF,
    sourceDraft: { text: 'old', note: '' },
    editorDraft: { text: 'old', note: '' },
    annotations: [],
    files,
    callbacks: makeCallbacks(() => store, next => {
      store = next
    }),
    recordAcceptedSend: () => true,
  })
  assert.equal(store[key(SESSION_REF)], undefined)
})

test('late acceptance after partial removal keeps only remaining files and attaches handoff', () => {
  const twoFiles = [{ id: 'removed-file', name: 'a.png' }, { id: 'kept-file', name: 'b.png' }]
  let store = appendPendingFileHandoff({}, { id: 'batch', targetKey: key(SESSION_REF), files: twoFiles })
  store = removePendingFileIds(store, key(SESSION_REF), ['removed-file'])
  recordFileSendHandoffOutcome({
    batchId: 'batch',
    alive: false,
    outcome: { status: 'accepted', turnId: 'turn', inputId: 'input', persistedAccepted: true },
    mode: 'steer',
    target: SESSION_REF,
    sourceDraft: { text: 'old', note: '' },
    editorDraft: { text: 'old', note: '' },
    annotations: [],
    files: twoFiles,
    callbacks: makeCallbacks(() => store, next => {
      store = next
    }),
    recordAcceptedSend: () => true,
  })
  assert.deepEqual(selectSessionPendingFiles(store, key(SESSION_REF)).map(file => file.id), ['kept-file'])
  assert.equal(store[key(SESSION_REF)][0].acceptedHandoff.inputId, 'input')
})
