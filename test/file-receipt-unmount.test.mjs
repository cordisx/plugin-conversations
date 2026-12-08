import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'
import { deferred, makeDocsMemory, SESSION_REF } from './turn-files-fixtures.mjs'

const { Notebook } = await import('../src/session.ts')
const fakeReact = `data:text/javascript,${
  encodeURIComponent('export const useEffect=run=>run(); export const useRef=value=>({current:value})')
}`
const sessionUrl = new URL('../src/session.ts', import.meta.url).href
const source = await readFile(new URL('../src/use-file-receipt-reconciliation.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
})
  .outputText.replaceAll("'cordisx/react'", `'${fakeReact}'`).replaceAll("'./session.js'", `'${sessionUrl}'`)
const { useFileReceiptReconciliation } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
)

test('a successful receipt CAS after child unmount notifies the parent once without touching child state', async () => {
  const backing = makeDocsMemory()
  const gate = deferred()
  let pause = false
  const docs = {
    ...backing,
    async replace(input) {
      if (pause) await gate.promise
      return backing.replace(input)
    },
  }
  const book = await Notebook.open(docs, SESSION_REF)
  const sent = { text: 'synthetic', note: '' }
  await book.change(d => {
    d.draft = sent
    d.receipt = {
      id: 'receipt',
      state: 'accepted',
      action: 'send',
      turn: 'turn',
      withFiles: true,
      session: SESSION_REF,
      draft: { text: '', note: '' },
      fileCount: 1,
      turnOutcome: 'completed',
    }
  })
  const completed = [], childUpdates = []
  let live = true
  const hook = useFileReceiptReconciliation({
    book,
    target: SESSION_REF,
    live: () => live,
    onCompletedBatch: batch => completed.push(batch),
    removeSentFiles: () => childUpdates.push('files'),
    clearSentAnnotations: () => childUpdates.push('notes'),
    onSyncDraft: () => childUpdates.push('draft'),
    onSynced: () => childUpdates.push('sync'),
  })
  pause = true
  hook.recordAcceptedSend({
    currentBook: book,
    handoffId: 'batch-one',
    action: 'send',
    turnId: 'turn',
    sourceDraft: sent,
    editorDraft: sent,
    annotations: [],
    fileIds: ['file-one'],
  })
  live = false
  gate.resolve()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(book.data.receipt, null)
  assert.deepEqual(completed, [{ session: SESSION_REF, fileIds: ['file-one'], handoffId: 'batch-one' }])
  assert.deepEqual(childUpdates, [])
})
