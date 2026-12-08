import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'
import { makeDocsMemory, SESSION_REF } from './turn-files-fixtures.mjs'

const { Notebook } = await import('../src/session.ts')
const fakeReact = `data:text/javascript,${
  encodeURIComponent('export const useEffect=run=>run(); export const useRef=value=>({current:value})')
}`
const sessionUrl = new URL('../src/session.ts', import.meta.url).href
const source = await readFile(new URL('../src/use-file-receipt-reconciliation.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText.replaceAll("'cordisx/react'", `'${fakeReact}'`).replaceAll("'./session.js'", `'${sessionUrl}'`)
const { useFileReceiptReconciliation } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
)

async function fixture(action = 'send', outcome = undefined) {
  const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
  const sent = { text: 'old draft', note: '' }
  await book.change(d => {
    d.draft = sent
    d.receipt = {
      id: 'receipt',
      state: 'accepted',
      action,
      turn: 'turn',
      withFiles: true,
      session: SESSION_REF,
      draft: { text: '', note: '' },
      fileCount: 1,
      ...(action === 'steer' ? { inputId: 'input-1' } : {}),
      ...(outcome ? { turnOutcome: outcome } : {}),
    }
  })
  const removed = []
  const annotations = []
  const synced = []
  const files = ['sent-file', 'new-file']
  const hook = useFileReceiptReconciliation({
    book,
    target: SESSION_REF,
    live: () => true,
    removeSentFiles: ids => {
      removed.push(...ids)
      for (const id of ids) {
        const index = files.indexOf(id)
        if (index >= 0) files.splice(index, 1)
      }
    },
    clearSentAnnotations: values => annotations.push(...values),
    onSyncDraft: (old, current) => synced.push({ old, current }),
    onSynced: () => {},
  })
  const sentEditVersion = book.currentDraftEditVersion()
  const record = (draftEditVersion = sentEditVersion) =>
    hook.recordAcceptedSend({
      currentBook: book,
      turnId: 'turn',
      action,
      ...(action === 'steer' ? { inputId: 'input-1' } : {}),
      sourceDraft: sent,
      editorDraft: sent,
      annotations: [{ id: 'sent-annotation' }],
      fileIds: ['sent-file'],
      draftEditVersion,
    })
  return { book, record, removed, annotations, synced, files }
}
const flush = () => new Promise(resolve => setTimeout(resolve, 10))

test('accepted or failed file input keeps its receipt and original content', async () => {
  for (const outcome of [undefined, 'failed']) {
    const f = await fixture('send', outcome)
    f.record()
    await flush()
    assert.equal(f.book.data.receipt.id, 'receipt')
    assert.equal(f.book.data.draft.text, 'old draft')
    assert.deepEqual(f.removed, [])
    assert.deepEqual(f.annotations, [])
  }
})

test('completion clears only the original snapshot and preserves a newer draft', async () => {
  const f = await fixture('send', 'completed')
  await f.book.saveDraft({ text: 'new draft', note: '' })
  f.record()
  await flush()
  assert.equal(f.book.data.receipt, null)
  assert.equal(f.book.data.draft.text, 'new draft')
  assert.deepEqual(f.removed, ['sent-file'])
  assert.deepEqual(f.files, ['new-file'])
  assert.deepEqual(f.annotations, [])

  const unchanged = await fixture('send', 'completed')
  unchanged.record()
  await flush()
  assert.equal(unchanged.book.data.receipt, null)
  assert.deepEqual(unchanged.book.data.draft, { text: '', note: '' })
  assert.deepEqual(unchanged.removed, ['sent-file'])
  assert.deepEqual(unchanged.annotations, [{ id: 'sent-annotation' }])
})

test('steer cannot clear a snapshot without a unique associated input', async () => {
  const f = await fixture('steer', 'completed')
  f.record()
  await flush()
  assert.equal(f.book.data.receipt.id, 'receipt')
  assert.equal(f.book.data.draft.text, 'old draft')
  assert.deepEqual(f.removed, [])
})

test('a reloaded view without the sent snapshot retains a completed receipt and draft', async () => {
  const f = await fixture('send', 'completed')
  await flush()
  assert.equal(f.book.data.receipt.id, 'receipt')
  assert.equal(f.book.data.draft.text, 'old draft')
})
