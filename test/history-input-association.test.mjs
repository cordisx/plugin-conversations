import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { makeDocsMemory, SESSION_REF } from './turn-files-fixtures.mjs'

const { Notebook, observe } = await import('../src/session.ts')
const association = inputId => ({
  contract: 'cordisx.platform-history-input-association/v1',
  schemaVersion: 1,
  inputId,
})
const item = (id, inputId) => ({
  id,
  kind: 'user-message',
  text: 'same synthetic text',
  inputAssociation: association(inputId),
})

async function receiptBook() {
  const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
  await book.change(data => {
    data.draft = { text: 'synthetic draft', note: '' }
    data.receipt = {
      id: 'receipt',
      state: 'accepted',
      action: 'steer',
      turn: 'turn',
      withFiles: true,
      draft: { text: '', note: '' },
      session: SESSION_REF,
      fileCount: 1,
      inputId: 'input-1',
    }
  })
  return book
}
const projection = (items, state = 'completed', ref = SESSION_REF, id = 'turn') => ({
  ref,
  turns: [{ id, state, items }],
})

test('recognizes only the unique associated input in its exact session and turn', async () => {
  const book = await receiptBook()
  await observe(book, projection([item('older', 'input-2'), item('steer', 'input-1')]))
  assert.equal(book.data.receipt.matchingInputSeen, true)
  assert.equal(book.data.receipt.turnOutcome, 'completed')
  assert.equal(book.data.draft.text, 'synthetic draft')
})

test('missing, duplicate, invalid, or differently scoped associations remain unconfirmed', async () => {
  const cases = [
    projection([item('other', 'input-2')]),
    projection([item('one', 'input-1'), item('duplicate', 'input-1')]),
    projection([{
      ...item('wrong-version', 'input-1'),
      inputAssociation: { ...association('input-1'), schemaVersion: 2 },
    }]),
    projection([item('wrong-session', 'input-1')], 'completed', { ...SESSION_REF, remoteSessionId: 'other' }),
    projection([item('wrong-turn', 'input-1')], 'completed', SESSION_REF, 'other'),
  ]
  for (const value of cases) {
    const book = await receiptBook()
    await observe(book, value)
    assert.equal(book.data.receipt.matchingInputSeen, undefined)
    assert.equal(book.data.receipt.turnOutcome, undefined)
    assert.equal(book.data.draft.text, 'synthetic draft')
  }
})

test('matching input readback does not turn running or unsuccessful turns into completion', async () => {
  for (const state of ['in-progress', 'failed', 'interrupted', 'unknown']) {
    const book = await receiptBook()
    await observe(book, projection([item('steer', 'input-1')], state))
    assert.equal(book.data.receipt.matchingInputSeen, true)
    assert.equal(book.data.receipt.turnOutcome, undefined)
    assert.equal(book.data.draft.text, 'synthetic draft')
  }
})

test('a later duplicate makes an earlier unique readback ambiguous', async () => {
  const book = await receiptBook()
  await observe(book, projection([item('one', 'input-1')], 'in-progress'))
  assert.equal(book.data.receipt.matchingInputSeen, true)
  await observe(book, projection([item('one', 'input-1'), item('duplicate', 'input-1')], 'completed'))
  assert.notEqual(book.data.receipt.matchingInputSeen, true)
  assert.equal(book.data.receipt.turnOutcome, undefined)
  assert.equal(book.data.draft.text, 'synthetic draft')
})
