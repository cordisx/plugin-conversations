import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { makeDocsMemory, SESSION_REF } from './turn-files-fixtures.mjs'

const { Notebook, observe } = await import('../src/session.ts')
const item = (id, inputId) => ({
  id,
  kind: 'user-message',
  text: 'synthetic',
  inputAssociation: { contract: 'cordisx.platform-history-input-association/v1', schemaVersion: 1, inputId },
})

test('accepted steer readback requires exactly one scoped associated input', async () => {
  for (
    const [items, expected] of [
      [[item('one', 'input-one')], true],
      [[item('one', 'input-one'), item('duplicate', 'input-one')], false],
      [[item('same-text', 'another-input')], false],
    ]
  ) {
    const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
    await book.change(d => {
      d.acceptedSteers = [{ id: 'input-one', action: 'steer', session: SESSION_REF, turn: 'turn-one', readBack: false }]
    })
    await observe(book, { ref: SESSION_REF, turns: [{ id: 'turn-one', state: 'in-progress', items }] })
    assert.equal(book.data.acceptedSteers[0].readBack, expected)
  }
})
