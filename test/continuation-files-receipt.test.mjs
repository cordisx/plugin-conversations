import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'
import { makeDocsMemory } from './turn-files-fixtures.mjs'

const { Notebook } = await import('../src/session.ts')
const { appendPendingFileHandoff, buildAcceptedFileBatch, findMatchingAcceptedFileBatch, selectSessionPendingFiles } =
  await import('../src/file-handoff-store.ts')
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

for (const outcome of ['completed', 'failed']) {
  test(`continued attachment ${outcome} reconciles only the destination receipt`, async () => {
    const docs = makeDocsMemory()
    const sourceRef = { providerId: 'codex', remoteSessionId: 'synthetic-source' }
    const destRef = { providerId: 'claude', remoteSessionId: 'synthetic-destination' }
    const sourceBook = await Notebook.open(docs, sourceRef)
    const destBook = await Notebook.open(docs, destRef)
    const draft = { text: 'synthetic input', note: '' }
    await sourceBook.saveDraft(draft)
    await destBook.saveDraft(draft, 'system')
    const version = destBook.currentDraftEditVersion()
    await destBook.change(d => {
      d.receipt = {
        id: 'receipt',
        state: 'accepted',
        action: 'send',
        turn: 'turn',
        withFiles: true,
        session: destRef,
        draft: { text: '', note: '' },
        fileCount: 1,
        turnOutcome: outcome,
      }
    })
    const batch = buildAcceptedFileBatch({
      target: destRef,
      action: 'send',
      turnId: 'turn',
      sourceDraft: draft,
      editorDraft: draft,
      annotations: [],
      files: [],
      draftEditVersion: version,
    })
    const store = appendPendingFileHandoff({}, batch)
    assert.equal(findMatchingAcceptedFileBatch(store[batch.targetKey], destBook.data.receipt, destRef)?.id, batch.id)
    assert.equal(selectSessionPendingFiles(store, batch.targetKey), undefined)
    let removed = false
    useFileReceiptReconciliation({
      book: destBook,
      target: destRef,
      initialHandoffId: batch.id,
      initialHandoff: batch.acceptedHandoff,
      live: () => true,
      removeSentFiles: () => {
        removed = true
      },
      clearSentAnnotations: () => {},
      onSyncDraft: () => {},
      onSynced: () => {},
    })
    await new Promise(resolve => setTimeout(resolve, 15))
    assert.deepEqual(sourceBook.data.draft, draft)
    if (outcome === 'completed') {
      assert.equal(destBook.data.receipt, null)
      assert.equal(destBook.data.draft.text, '')
    } else {
      assert.equal(destBook.data.receipt?.turnOutcome, 'failed')
      assert.deepEqual(destBook.data.draft, draft)
      assert.equal(removed, false)
    }
  })
}
