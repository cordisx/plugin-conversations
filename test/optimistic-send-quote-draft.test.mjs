import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', { 'data-markdown': 'true' }, String(source ?? ''))
export const Popover = ({ trigger, content, open }) => React.createElement('div', null, trigger, open ? content : null)
`

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url.endsWith('/cordisx/dist/src/ui.js')) {
      return { format: 'module', source: CORDISX_UI_TEST_SHIM, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { hydrateInlineQuoteTokens } = await import('../src/inline-quote-tokens.ts')
const { messages } = await import('../src/locales.ts')
const { getOptimisticSends, resetOptimisticSendsStore } = await import('../src/optimistic-sends-store.ts')
const { key, Notebook } = await import('../src/session.ts')
const { shouldIgnoreStaleDraftEcho, useOptimisticSends } = await import('../src/use-optimistic-sends.ts')

const zh = messages(0)
const tZh = k => zh[k] ?? k

const SESSION_A = { providerId: 'codex', remoteSessionId: 'session-quote-draft' }
const SESSION_A_KEY = key(SESSION_A)
const GPT_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'codex', modelId: 'gpt-5-codex' },
  hostId: 'local-host',
  label: 'GPT 5 Codex',
  features: [],
}

function makeProjection(ref, turns) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref,
    hostId: 'local-host',
    model: { providerId: ref.providerId, modelId: 'gpt-5-codex' },
    cwd: '/workspace',
    state: 'active',
    turns,
  }
}

function makeDocsMemory() {
  const rows = new Map()
  return {
    rows,
    async load(id) {
      return rows.has(id) ? { status: 'loaded', snapshot: structuredClone(rows.get(id)) } : { status: 'missing' }
    },
    async replace({ documentId, expectedRevision, schemaVersion, value }) {
      if ((rows.get(documentId)?.revision ?? 0) !== expectedRevision) return { status: 'conflict' }
      const snapshot = { revision: expectedRevision + 1, schemaVersion, value: structuredClone(value) }
      rows.set(documentId, snapshot)
      return { status: 'accepted', snapshot }
    },
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('regression #2657: quoted optimistic send atomically clears book draft+quotes, never writes serialized > quote back to draft, and ignores late editor echo', async () => {
  resetOptimisticSendsStore()
  const docs = makeDocsMemory()
  const book = await Notebook.open(docs, SESSION_A)

  const quoteId = '557c3025-6669-418a-93d6-2b1e7e2999a8'
  const quoteChip = {
    id: quoteId,
    roleLabel: '助手',
    snippet: '已邀请冯伟、徐秀全评审，并在需求工作流对齐群发出提醒。',
    fullText: '已邀请冯伟、徐秀全评审，并在需求工作流对齐群发出提醒。',
  }
  const initialEditorText = `[[quote:${quoteId}]] 他们好像处理了，你再看看`
  await book.change(d => {
    d.draft = { text: initialEditorText, note: '' }
    d.quotes = [quoteChip]
  })

  // Simulate an in-flight typing saveDraft still queued right before Send!
  const staleTypingSave = book.saveDraft({ text: initialEditorText, note: '' }, 'user')

  const gate = deferred()
  let sentWireMessage = ''
  const platform = {
    status: () => ({
      mode: 'read-write',
      hostId: 'local-host',
      supportedCapabilities: ['tasks.content.read', 'turns.submit', 'turns.control', 'tasks.control'],
    }),
    tasks: {
      read: async () => ({ ok: true, value: makeProjection(SESSION_A, []) }),
    },
    turns: {
      submit: async req => {
        sentWireMessage = req.message
        // Mid-flight invariant: persisted book.data.draft MUST be empty (NEVER serialized `> [助手]...`)!
        assert.equal(book.data.draft.text, '')
        assert.equal(book.data.quotes, undefined)
        return await gate.promise
      },
    },
  }

  let currentDraft = { text: initialEditorText, note: '' }
  const draftRef = { current: currentDraft }
  let currentQuotes = [quoteChip]
  const staleDraftEchoGuardRef = { current: undefined }
  const aliveRef = { current: true }
  const stickBottomRef = { current: false }

  let latestCtrl
  function Harness() {
    const chat = makeProjection(SESSION_A, [])
    latestCtrl = useOptimisticSends({
      t: tZh,
      entries: getOptimisticSends(SESSION_A_KEY),
      platform,
      documents: docs,
      book,
      target: SESSION_A,
      chat,
      liveChat: chat,
      displayedChat: chat,
      draft: currentDraft,
      draftRef,
      staleDraftEchoGuardRef,
      stickBottomRef,
      aliveRef,
      models: [GPT_MODEL],
      runtimeTargets: [],
      targetState: {
        resolveLatestForSend: () => ({
          activeChoice: { providerId: 'codex', modelId: 'gpt-5-codex', hostId: 'local-host' },
        }),
        recordConfirmedIdleChange: () => {},
        clearPendingAfterContinuation: () => {},
      },
      activeSelection: { providerId: 'codex', modelId: 'gpt-5-codex', hostId: 'local-host' },
      latestSelectionRef: { current: { providerId: 'codex', modelId: 'gpt-5-codex', hostId: 'local-host' } },
      composerFiles: {
        stagingMode: 'path-based',
        files: [],
        stagedAttachments: [],
        readyStagedAttachments: [],
        reading: false,
        stagedUploading: false,
        pasteRejectionBlocked: false,
        capability: { canSelectImages: true, canSelectText: true },
        steerCapability: { canSteerImages: true, canSteerText: true },
        consumeStagedAttachments: () => {},
        detachLocalFiles: () => {},
      },
      composerQuotes: {
        quotes: currentQuotes,
        clearSentQuotes: sent => {
          const ids = new Set(sent.map(q => q.id))
          currentQuotes = currentQuotes.filter(q => !ids.has(q.id))
        },
        restoreQuotes: restored => {
          currentQuotes = [...restored, ...currentQuotes]
        },
      },
      messageAnnotations: {
        annotations: [],
        labels: {
          noteLabel: '用户批注',
          sessionLabel: '会话',
          messageLabel: '消息',
          originLabel: '来源',
          excerptLabel: '摘录',
          userRoleLabel: '用户',
          assistantRoleLabel: '助手',
        },
        clearSentAnnotations: () => {},
        restoreAnnotations: () => {},
      },
      workspaceMentions: {
        references: [],
        clearReferences: () => {},
        restoreReferences: () => {},
      },
      fileReceiptReconciliation: { recordAcceptedSend: () => {} },
      liveTurn: { markSubmittedTurn: () => {} },
      hasNewerTurns: false,
      returnToLatestWindow: () => {},
      work: async fn => {
        await fn()
      },
      read: async () => makeProjection(SESSION_A, []),
      setDraft: next => {
        currentDraft = typeof next === 'function' ? next(currentDraft) : next
        draftRef.current = currentDraft
      },
      saveDraftState: next => {
        currentDraft = next
        draftRef.current = next
      },
      showError: () => {},
      setReselectNotice: () => {},
      resetRecall: () => {},
      clearEditAsDraft: () => {},
      focusComposer: () => {},
      sync: () => {},
    })
    return null
  }
  renderToStaticMarkup(React.createElement(Harness))

  const sendPromise = latestCtrl.send('send')
  await staleTypingSave

  // Composer cleared immediately, and late Shikitor onChange echoing exact pre-clear text is dropped!
  assert.equal(currentDraft.text, '')
  assert.equal(currentQuotes.length, 0)
  assert.equal(shouldIgnoreStaleDraftEcho(staleDraftEchoGuardRef, { text: initialEditorText, note: '' }), true)
  // Genuine new typing immediately after send is NOT ignored!
  assert.equal(shouldIgnoreStaleDraftEcho(staleDraftEchoGuardRef, { text: '新消息', note: '' }), false)

  // Reopen the session Notebook while RPC is still in-flight (simulates rapid switch-away-and-back / reload):
  const reopenedMidFlight = await Notebook.open(docs, SESSION_A)
  assert.equal(reopenedMidFlight.data.draft.text, '')
  assert.equal(reopenedMidFlight.data.quotes, undefined)
  const hydratedMidFlight = hydrateInlineQuoteTokens(
    reopenedMidFlight.data.draft.text,
    reopenedMidFlight.data.quotes ?? [],
  )
  assert.equal(hydratedMidFlight.text, '')
  assert.equal(hydratedMidFlight.hydrated, false)

  // Complete RPC -> wire payload had proper serialized blockquote, persisted draft remains empty!
  gate.resolve({ ok: true, value: { session: SESSION_A, turnId: 'turn-quote-ok' } })
  await sendPromise
  assert.match(
    sentWireMessage,
    /^> \[助手\]\n> 已邀请冯伟、徐秀全评审，并在需求工作流对齐群发出提醒。\n\n他们好像处理了，你再看看$/u,
  )
  assert.equal(book.data.draft.text, '')
  assert.equal(book.data.quotes, undefined)

  // Defense-in-depth: hydrateInlineQuoteTokens never prepends duplicate [[quote:...]] onto an already-serialized blockquote.
  const alreadySerialized =
    '> [助手]\n> 已邀请冯伟、徐秀全评审，并在需求工作流对齐群发出提醒。\n\n他们好像处理了，你再看看'
  const hydratedDefense = hydrateInlineQuoteTokens(alreadySerialized, [quoteChip])
  assert.equal(hydratedDefense.hydrated, false)
  assert.equal(hydratedDefense.text, alreadySerialized)
})
