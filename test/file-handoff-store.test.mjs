import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { SESSION_REF } from './turn-files-fixtures.mjs'

const { key } = await import('../src/session.ts')
const { appendPendingFileHandoff, findMatchingAcceptedFileBatch, removePendingFileIds, selectSessionPendingFiles } =
  await import('../src/file-handoff-store.ts')
const other = { ...SESSION_REF, remoteSessionId: 'another-session' }
const accepted = (id, fileId, target = SESSION_REF, inputId = 'input-one') => ({
  id,
  targetKey: key(target),
  files: [{ id: fileId, name: 'same.png' }],
  acceptedHandoff: {
    action: 'steer',
    session: target,
    turnId: 'turn',
    inputId,
    sourceDraft: { text: 'sent', note: '' },
    editorDraft: { text: 'sent', note: '' },
    annotations: [],
    fileIds: [fileId],
  },
})
const receipt = {
  id: 'receipt',
  withFiles: true,
  state: 'accepted',
  action: 'steer',
  turn: 'turn',
  session: SESSION_REF,
  inputId: 'input-one',
}

test('late completion removes only its IDs and leaves a newer same-name file and other session', () => {
  let store = {}
  for (
    const batch of [
      accepted('old', 'file-old'),
      accepted('new', 'file-new', SESSION_REF, 'input-new'),
      accepted('other', 'other-file', other),
    ]
  ) {
    store = appendPendingFileHandoff(store, batch)
  }
  store = removePendingFileIds(store, key(SESSION_REF), ['file-old'], 'old')
  assert.deepEqual(selectSessionPendingFiles(store, key(SESSION_REF)).map(file => file.id), ['file-new'])
  assert.deepEqual(selectSessionPendingFiles(store, key(other)).map(file => file.id), ['other-file'])
  assert.deepEqual(store[key(SESSION_REF)].map(batch => batch.id), ['new'])
})

test('only a unique exact handoff can be matched to a receipt', () => {
  const first = accepted('first', 'file-one')
  assert.equal(findMatchingAcceptedFileBatch([first], receipt, SESSION_REF), first)
  assert.equal(
    findMatchingAcceptedFileBatch([first, accepted('duplicate', 'file-two')], receipt, SESSION_REF),
    undefined,
  )
  assert.equal(findMatchingAcceptedFileBatch([first], { ...receipt, session: other }, SESSION_REF), undefined)
  assert.equal(findMatchingAcceptedFileBatch([first], { ...receipt, inputId: undefined }, SESSION_REF), undefined)
})
