import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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
const { messages } = await import('../src/locales.ts')
const { OptimisticSendList } = await import('../src/optimistic-send-list.tsx')
const {
  addOptimisticSend,
  classifyOptimisticSendFailure,
  clearOptimisticSendsForSession,
  createOptimisticSendEntry,
  formatOptimisticDraftText,
  getOptimisticSends,
  getOptimisticSendVolatileFiles,
  hasOptimisticSendVolatileFiles,
  isOptimisticSendCoveredByDisplayedChat,
  isOptimisticSendReconciled,
  markOptimisticSendFailed,
  markOptimisticSendRetrying,
  markOptimisticSendSent,
  optimisticSendsSignature,
  reconcileOptimisticSendsForSession,
  removeOptimisticSend,
  resetOptimisticSendsStore,
  setOptimisticSendVolatileFiles,
  subscribeOptimisticSends,
} = await import('../src/optimistic-sends-store.ts')
const { composeOutgoingDraftWithQuotes } = await import('../src/quote-attachment.ts')
const { key, Notebook } = await import('../src/session.ts')
const { useOptimisticSends } = await import('../src/use-optimistic-sends.ts')

const zh = messages(0)
const en = messages(1)
const tZh = k => zh[k] ?? k
const tEn = k => en[k] ?? k

const SESSION_A = { providerId: 'codex', remoteSessionId: 'session-a' }
const SESSION_B = { providerId: 'codex', remoteSessionId: 'session-b' }
const SESSION_A_KEY = key(SESSION_A)
const SESSION_B_KEY = key(SESSION_B)

const GPT_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'codex', modelId: 'gpt-5-codex' },
  hostId: 'local-host',
  label: 'GPT 5 Codex',
  features: ['turn-input-files/v1', 'turn-input-images/v1'],
}

function makeProjection(ref, turns, extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref,
    hostId: 'local-host',
    model: { providerId: ref.providerId, modelId: 'gpt-5-codex' },
    cwd: '/workspace',
    state: 'active',
    turns,
    ...extra,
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

function makeSnapshot(overrides = {}) {
  const text = overrides.text ?? 'Hello world'
  return {
    editorDraft: { text, note: '' },
    sourceDraft: { text, note: '' },
    quotes: [],
    annotations: [],
    reviewComments: [],
    fileReferences: [],
    stagedAttachments: [],
    ...overrides,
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

test('optimistic-sends-store: lifecycle, subscriptions, volatile files, and multi-session isolation', () => {
  resetOptimisticSendsStore()
  let notifications = 0
  const unsub = subscribeOptimisticSends(() => {
    notifications += 1
  })

  const legacyFile = {
    id: 'f-1',
    name: 'diagram.png',
    mediaType: 'image/png',
    byteLength: 4,
    data: 'AAAA',
  }
  const entryA = createOptimisticSendEntry({
    id: 'send-a-1',
    sessionKey: SESSION_A_KEY,
    mode: 'send',
    composedText: 'First message in A',
    baselineTurnCount: 1,
    baselineTurnIds: ['turn-0'],
    snapshot: makeSnapshot({ text: 'First message in A', hadVolatileLegacyFiles: true }),
  })
  const entryB = createOptimisticSendEntry({
    id: 'send-b-1',
    sessionKey: SESSION_B_KEY,
    mode: 'send',
    composedText: 'First message in B',
    baselineTurnCount: 0,
    baselineTurnIds: [],
    snapshot: makeSnapshot({ text: 'First message in B' }),
  })

  addOptimisticSend(entryA, [legacyFile])
  addOptimisticSend(entryB)

  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 1)
  assert.equal(getOptimisticSends(SESSION_B_KEY).length, 1)
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].status, 'sending')
  assert.equal(hasOptimisticSendVolatileFiles('send-a-1'), true)
  assert.deepEqual(getOptimisticSendVolatileFiles('send-a-1'), [legacyFile])
  assert.ok(notifications >= 2)

  // Transition A to failed, then retrying, then sent — B remains untouched.
  markOptimisticSendFailed(SESSION_A_KEY, 'send-a-1', {
    status: 'failed',
    errorMessage: 'Permission denied',
    errorCode: 'permission-denied',
  })
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].status, 'failed')
  assert.equal(getOptimisticSends(SESSION_B_KEY)[0].status, 'sending')

  markOptimisticSendRetrying(SESSION_A_KEY, 'send-a-1', { baselineTurnCount: 2, baselineTurnIds: ['turn-0', 'turn-1'] })
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].status, 'sending')
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].errorMessage, undefined)

  markOptimisticSendSent(SESSION_A_KEY, 'send-a-1', { turnId: 'turn-2', inputId: 'inp-2' })
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].status, 'sent')
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].turnId, 'turn-2')
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].inputId, 'inp-2')
  assert.ok(optimisticSendsSignature(getOptimisticSends(SESSION_A_KEY)).includes('send-a-1:sent'))

  // Remove A clears volatile files without affecting B.
  assert.equal(removeOptimisticSend(SESSION_A_KEY, 'send-a-1'), true)
  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 0)
  assert.equal(hasOptimisticSendVolatileFiles('send-a-1'), false)
  assert.equal(getOptimisticSends(SESSION_B_KEY).length, 1)

  // markOptimisticSendSent on an already-removed entry is a safe no-op (SSE-first race protection).
  assert.equal(markOptimisticSendSent(SESSION_A_KEY, 'send-a-1', { turnId: 'turn-2' }), undefined)
  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 0)

  clearOptimisticSendsForSession(SESSION_B_KEY)
  assert.equal(getOptimisticSends(SESSION_B_KEY).length, 0)
  unsub()
})

test('reconciliation: handles RPC-first, SSE-first, streaming overlap, steer mode, and uncertain recovery', () => {
  resetOptimisticSendsStore()
  const now = Date.now()

  // 1. SSE-first: SSE echoes user-message while entry is still 'sending' (no turnId yet).
  const sseFirst = addOptimisticSend(createOptimisticSendEntry({
    id: 'sse-first',
    sessionKey: SESSION_A_KEY,
    mode: 'send',
    composedText: 'Check the build',
    createdAt: now,
    baselineTurnCount: 1,
    baselineTurnIds: ['turn-old'],
    snapshot: makeSnapshot({ text: 'Check the build' }),
  }))

  // Existing older turn with the same text must NOT falsely reconcile.
  assert.equal(
    isOptimisticSendReconciled(
      [{ id: 'turn-old', state: 'completed', items: [{ id: 'u-0', kind: 'user-message', text: 'Check the build' }] }],
      sseFirst,
    ),
    false,
  )

  // New turn arrives via SSE with matching prompt -> reconciled immediately!
  const removedSse = reconcileOptimisticSendsForSession(SESSION_A_KEY, [
    { id: 'turn-old', state: 'completed', items: [{ id: 'u-0', kind: 'user-message', text: 'Check the build' }] },
    {
      id: 'stream-turn:1',
      state: 'in-progress',
      items: [{ id: 'u-1', kind: 'user-message', text: 'Check the build' }],
    },
  ])
  assert.deepEqual(removedSse, ['sse-first'])
  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 0)
  // Late RPC settlement does not re-add it.
  assert.equal(markOptimisticSendSent(SESSION_A_KEY, 'sse-first', { turnId: 'turn-real-1' }), undefined)

  // 2. RPC-first: turnId set before SSE arrives, then assistant streams with synthetic pending-user, then real user arrives.
  const rpcFirst = addOptimisticSend(createOptimisticSendEntry({
    id: 'rpc-first',
    sessionKey: SESSION_A_KEY,
    mode: 'send',
    composedText: 'Deploy release',
    createdAt: now,
    baselineTurnCount: 1,
    baselineTurnIds: ['turn-old'],
    snapshot: makeSnapshot({ text: 'Deploy release' }),
  }))
  const sentRpc = markOptimisticSendSent(SESSION_A_KEY, rpcFirst.id, { turnId: 'turn-99' })

  // Displayed chat already prepended synthetic :pending-user into turn-99 while assistant streams -> suppress duplicate bubble.
  const streamingWithSyntheticUser = [{
    id: 'turn-99',
    state: 'in-progress',
    items: [
      { id: 'turn-99:pending-user', kind: 'user-message', text: 'Deploy release' },
      { id: 'a-99', kind: 'assistant-message', text: 'Deploying...' },
    ],
  }]
  assert.equal(isOptimisticSendReconciled(streamingWithSyntheticUser, sentRpc), false)
  assert.equal(isOptimisticSendCoveredByDisplayedChat(streamingWithSyntheticUser, sentRpc), true)

  // Once real user-message arrives in turn-99 -> permanently reconciled.
  const removedRpc = reconcileOptimisticSendsForSession(SESSION_A_KEY, [{
    id: 'turn-99',
    state: 'in-progress',
    items: [
      { id: 'u-99', kind: 'user-message', text: 'Deploy release' },
      { id: 'a-99', kind: 'assistant-message', text: 'Deploying...' },
    ],
  }])
  assert.deepEqual(removedRpc, ['rpc-first'])

  // 3. Steer mode: ignores baseline user items in running turn, reconciles when new steered user item appears.
  const steerEntry = addOptimisticSend(createOptimisticSendEntry({
    id: 'steer-1',
    sessionKey: SESSION_A_KEY,
    mode: 'steer',
    composedText: 'Also check tests',
    createdAt: now,
    turnId: 'turn-running',
    baselineTurnCount: 1,
    baselineTurnIds: ['turn-running'],
    baselineUserItemIds: ['u-base-1'],
    snapshot: makeSnapshot({ text: 'Also check tests' }),
  }))
  const runningBeforeSteer = [{
    id: 'turn-running',
    state: 'in-progress',
    items: [{ id: 'u-base-1', kind: 'user-message', text: 'Also check tests' }],
  }]
  assert.equal(isOptimisticSendReconciled(runningBeforeSteer, steerEntry), false)

  const runningAfterSteer = [{
    id: 'turn-running',
    state: 'in-progress',
    items: [
      { id: 'u-base-1', kind: 'user-message', text: 'Initial prompt' },
      { id: 'u-steer-2', kind: 'user-message', text: 'Also check tests' },
    ],
  }]
  assert.deepEqual(reconcileOptimisticSendsForSession(SESSION_A_KEY, runningAfterSteer), ['steer-1'])

  // 4. Failed entries are NOT auto-reconciled; uncertain entries ARE auto-reconciled if they landed.
  const failedEntry = addOptimisticSend(createOptimisticSendEntry({
    id: 'failed-keep',
    sessionKey: SESSION_A_KEY,
    mode: 'send',
    composedText: 'Retry me',
    createdAt: now,
    baselineTurnCount: 0,
    baselineTurnIds: [],
    snapshot: makeSnapshot({ text: 'Retry me' }),
  }))
  markOptimisticSendFailed(SESSION_A_KEY, failedEntry.id, {
    status: 'failed',
    errorMessage: 'Denied',
    errorCode: 'permission-denied',
  })
  const uncertainEntry = addOptimisticSend(createOptimisticSendEntry({
    id: 'uncertain-landed',
    sessionKey: SESSION_A_KEY,
    mode: 'send',
    composedText: 'Did this land?',
    createdAt: now,
    baselineTurnCount: 0,
    baselineTurnIds: [],
    snapshot: makeSnapshot({ text: 'Did this land?' }),
  }))
  markOptimisticSendFailed(SESSION_A_KEY, uncertainEntry.id, {
    status: 'uncertain',
    errorMessage: 'Network timeout',
    errorCode: 'timeout',
  })

  const removedMixed = reconcileOptimisticSendsForSession(SESSION_A_KEY, [
    { id: 't-x', state: 'completed', items: [{ id: 'u-x', kind: 'user-message', text: 'Retry me' }] },
    { id: 't-y', state: 'in-progress', items: [{ id: 'u-y', kind: 'user-message', text: 'Did this land?' }] },
  ])
  assert.deepEqual(removedMixed, ['uncertain-landed'])
  assert.deepEqual(getOptimisticSends(SESSION_A_KEY).map(e => e.id), ['failed-keep'])
})

test('classifyOptimisticSendFailure distinguishes definite rejections from uncertain transport failures', () => {
  const definite = classifyOptimisticSendFailure({
    error: new Error('permission-denied'),
    hasDispatchingReceipt: false,
    reachedDispatch: true,
    t: tEn,
  })
  assert.equal(definite.status, 'failed')
  assert.equal(definite.errorCode, 'permission-denied')

  const preDispatch = classifyOptimisticSendFailure({
    error: new Error('turn.ended'),
    hasDispatchingReceipt: false,
    reachedDispatch: false,
    t: tEn,
  })
  assert.equal(preDispatch.status, 'failed')

  const abortErr = new Error('The operation was aborted')
  abortErr.name = 'AbortError'
  const uncertainAbort = classifyOptimisticSendFailure({
    error: abortErr,
    hasDispatchingReceipt: false,
    reachedDispatch: true,
    t: tEn,
  })
  assert.equal(uncertainAbort.status, 'uncertain')

  const uncertainTimeout = classifyOptimisticSendFailure({
    error: new Error('Request timed out after 30s'),
    hasDispatchingReceipt: false,
    reachedDispatch: true,
    t: tZh,
  })
  assert.equal(uncertainTimeout.status, 'uncertain')

  const uncertainReceipt = classifyOptimisticSendFailure({
    error: new Error('receipt.result-unknown'),
    hasDispatchingReceipt: true,
    reachedDispatch: true,
    t: tZh,
  })
  assert.equal(uncertainReceipt.status, 'uncertain')
})

test('OptimisticSendList renders Sending indicator, collapsed SentQuoteChips, previews, and failed/uncertain recovery controls', () => {
  resetOptimisticSendsStore()
  const quoted = composeOutgoingDraftWithQuotes({
    draft: { text: 'Please check this', note: '' },
    quotes: [{
      id: 'q-1',
      roleLabel: '助手',
      snippet: 'Important finding',
      fullText: 'Important finding in the logs',
    }],
  })
  assert.equal(quoted.ok, true)

  const sendingEntry = createOptimisticSendEntry({
    id: 'ui-sending',
    sessionKey: SESSION_A_KEY,
    mode: 'send',
    composedText: formatOptimisticDraftText(quoted.source),
    imagePreviews: [{ id: 'img-1', alt: 'shot.png', directSrc: 'data:image/png;base64,AAAA' }],
    fileNames: ['notes.txt'],
    baselineTurnCount: 0,
    baselineTurnIds: [],
    snapshot: makeSnapshot({ text: 'Please check this' }),
  })

  const failedEntry = {
    ...createOptimisticSendEntry({
      id: 'ui-failed',
      sessionKey: SESSION_A_KEY,
      mode: 'send',
      composedText: 'Failed payload',
      baselineTurnCount: 0,
      baselineTurnIds: [],
      snapshot: makeSnapshot({ text: 'Failed payload', hadVolatileLegacyFiles: true }),
    }),
    status: 'failed',
    errorMessage: 'Permission denied',
  }

  const uncertainEntry = {
    ...createOptimisticSendEntry({
      id: 'ui-uncertain',
      sessionKey: SESSION_A_KEY,
      mode: 'send',
      composedText: 'Ambiguous payload',
      baselineTurnCount: 0,
      baselineTurnIds: [],
      snapshot: makeSnapshot({ text: 'Ambiguous payload' }),
    }),
    status: 'uncertain',
    errorMessage: tZh('optimistic.send.uncertain'),
  }

  const noopActions = { onRetry: () => {}, onEdit: () => {}, onReconcile: () => {}, onDiscard: () => {} }
  const htmlZh = renderToStaticMarkup(
    React.createElement(OptimisticSendList, {
      t: tZh,
      entries: [sendingEntry, failedEntry, uncertainEntry],
      actions: noopActions,
    }),
  )
  // Sending indicator + SentQuoteChips (parseSentQuotes) + image & file previews
  assert.match(htmlZh, /发送中…/)
  assert.match(htmlZh, /data-has-sent-quotes="true"/)
  assert.match(htmlZh, /cx-sent-quote-chips/)
  assert.match(htmlZh, /cx-sent-quote-item/)
  assert.match(htmlZh, /notes\.txt/)
  assert.match(htmlZh, /data:image\/png;base64,AAAA/)
  // Failed entry actions + volatile files lost hint
  assert.match(htmlZh, /Permission denied/)
  assert.match(htmlZh, /原本地附件已不可用；重试将仅发送文本内容/)
  assert.match(htmlZh, /重试/)
  assert.match(htmlZh, /放回编辑/)
  assert.match(htmlZh, /删除/)
  // Uncertain entry shows Check status (刷新核对)
  assert.match(htmlZh, /刷新核对/)

  const htmlEn = renderToStaticMarkup(
    React.createElement(OptimisticSendList, {
      t: tEn,
      entries: [sendingEntry, uncertainEntry],
      actions: noopActions,
    }),
  )
  assert.match(htmlEn, /Sending…/)
  assert.match(htmlEn, /Check status/)
  assert.match(htmlEn, /Edit in composer/)
  assert.match(htmlEn, /Discard/)

  // Volatile-only lost disables Retry cleanly.
  const volatileOnlyFailed = {
    ...createOptimisticSendEntry({
      id: 'ui-volatile-only',
      sessionKey: SESSION_A_KEY,
      mode: 'send',
      composedText: '',
      fileNames: ['secret.txt'],
      baselineTurnCount: 0,
      baselineTurnIds: [],
      snapshot: makeSnapshot({ text: '', hadVolatileLegacyFiles: true }),
    }),
    status: 'failed',
    errorMessage: 'Send failed',
  }
  const htmlVolatileOnly = renderToStaticMarkup(
    React.createElement(OptimisticSendList, {
      t: tEn,
      entries: [volatileOnlyFailed],
      actions: noopActions,
    }),
  )
  assert.match(htmlVolatileOnly, /edit or reselect files to resend/)
  assert.match(htmlVolatileOnly, /disabled=""[^>]*>Retry<\/button>/)
})

test('useOptimisticSends: instant bubble + clear composer, failure -> retry -> success, uncertain -> reconcile, edit-back, discard, and unmount survival', async () => {
  resetOptimisticSendsStore()
  const docs = makeDocsMemory()
  const book = await Notebook.open(docs, SESSION_A)

  let submitImpl = async () => ({
    ok: true,
    value: { session: SESSION_A, turnId: 'turn-1' },
  })
  let turnsOnServer = []

  const platform = {
    status: () => ({
      mode: 'read-write',
      hostId: 'local-host',
      supportedCapabilities: ['tasks.content.read', 'turns.submit', 'turns.control', 'tasks.control'],
    }),
    tasks: {
      read: async () => ({ ok: true, value: makeProjection(SESSION_A, turnsOnServer) }),
    },
    turns: {
      submit: async input => submitImpl(input),
      control: async input => submitImpl(input),
    },
  }

  let currentDraft = { text: 'Hello optimistic', note: '' }
  let currentQuotes = [{ id: 'q-1', roleLabel: 'User', snippet: 'prev', fullText: 'previous text' }]
  let currentAnnotations = [{ id: 'a-1', comment: 'check line 5' }]
  let currentFileRefs = [{ path: 'src/app.ts', name: 'app.ts', kind: 'file' }]
  let currentReviewComments = []
  let currentStaged = [{
    id: 'st-1',
    name: 'pic.png',
    path: '/tmp/pic.png',
    mediaType: 'image/png',
    size: 120,
    sha256: 'a'.repeat(64),
    isImage: true,
  }]
  let focused = 0
  let lastError = ''
  const stickBottomRef = { current: false }
  const aliveRef = { current: true }
  const draftRef = { current: currentDraft }

  function buildController(overrides = {}) {
    const chat = makeProjection(SESSION_A, turnsOnServer)
    return useOptimisticSends({
      t: tEn,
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
        stagedAttachments: currentStaged.map(a => ({ status: 'ready', localId: a.id, attachment: a })),
        readyStagedAttachments: currentStaged,
        reading: false,
        stagedUploading: false,
        pasteRejectionBlocked: false,
        capability: { canSelectImages: true, canSelectText: true },
        steerCapability: { canSteerImages: true, canSteerText: true },
        consumeStagedAttachments: ids => {
          const set = new Set(ids ?? [])
          currentStaged = currentStaged.filter(a => !set.has(a.id))
        },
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
        annotations: currentAnnotations,
        labels: {
          noteLabel: 'User annotation',
          sessionLabel: 'Session',
          messageLabel: 'Message',
          originLabel: 'Origin',
          excerptLabel: 'Excerpt',
          userRoleLabel: 'User',
          assistantRoleLabel: 'Assistant',
        },
        clearSentAnnotations: sent => {
          const ids = new Set(sent.map(a => a.id))
          currentAnnotations = currentAnnotations.filter(a => !ids.has(a.id))
        },
        restoreAnnotations: restored => {
          currentAnnotations = [...restored, ...currentAnnotations]
        },
      },
      workspaceMentions: {
        references: currentFileRefs,
        clearReferences: () => {
          currentFileRefs = []
        },
        restoreReferences: restored => {
          currentFileRefs = [...restored]
        },
      },
      uiReviewComments: {
        conversationKey: SESSION_A_KEY,
        items: currentReviewComments,
        getItems: () => currentReviewComments,
        updateComment: () => {},
        removeComment: () => {},
        clearAll: () => {
          currentReviewComments = []
        },
        clearSent: ids => {
          const idSet = new Set(ids)
          currentReviewComments = currentReviewComments.filter(item => !idSet.has(item.id))
        },
        restoreItems: restored => {
          currentReviewComments = [...restored, ...currentReviewComments]
        },
      },
      fileReceiptReconciliation: { recordAcceptedSend: () => {} },
      liveTurn: { markSubmittedTurn: () => {} },
      hasNewerTurns: false,
      returnToLatestWindow: () => {},
      work: async fn => {
        await fn()
      },
      read: async () => makeProjection(SESSION_A, turnsOnServer),
      setDraft: next => {
        currentDraft = typeof next === 'function' ? next(currentDraft) : next
        draftRef.current = currentDraft
      },
      saveDraftState: next => {
        currentDraft = next
        draftRef.current = next
      },
      showError: msg => {
        lastError = msg
      },
      setReselectNotice: () => {},
      resetRecall: () => {},
      clearEditAsDraft: () => {},
      focusComposer: () => {
        focused += 1
      },
      sync: () => {},
      ...overrides,
    })
  }

  // Test hook harness using minimal synchronous execution via React render-free check?
  // Wait: useOptimisticSends calls React hooks (useEffect, useMemo, useRef, useSyncExternalStore).
  // Let's run it inside a lightweight React test renderer via renderToStaticMarkup + hook capture OR small hook harness.
  let latestCtrl
  const { renderToStaticMarkup: renderMarkup } = await import('react-dom/server')
  function Harness({ overrides }) {
    latestCtrl = buildController(overrides)
    return null
  }
  const refreshCtrl = (overrides = {}) => {
    renderMarkup(React.createElement(Harness, { overrides }))
    return latestCtrl
  }

  // 1. Instant optimistic insertion + composer clear while RPC is still pending!
  const gate = deferred()
  let submittedPayloads = []
  submitImpl = async payload => {
    submittedPayloads.push(payload)
    return await gate.promise
  }

  const ctrl1 = refreshCtrl()
  const sendPromise = ctrl1.send('send')

  // Wait one microtask for pre-RPC synchronous steps
  await Promise.resolve()
  const pendingList = getOptimisticSends(SESSION_A_KEY)
  assert.equal(pendingList.length, 1)
  assert.equal(pendingList[0].status, 'sending')
  assert.equal(pendingList[0].imagePreviews.length, 1)
  assert.equal(pendingList[0].imagePreviews[0].stagedId, 'st-1')
  assert.deepEqual(pendingList[0].fileNames, ['app.ts'])
  // Composer was cleared immediately!
  assert.equal(currentDraft.text, '')
  assert.equal(currentQuotes.length, 0)
  assert.equal(currentAnnotations.length, 0)
  assert.equal(currentFileRefs.length, 0)
  assert.equal(currentStaged.length, 0)
  assert.equal(stickBottomRef.current, true)

  // Reject RPC with permission-denied -> transitions in-place to 'failed' without dumping back into composer.
  gate.resolve({ ok: false, error: { code: 'permission-denied', message: 'denied' } })
  await sendPromise

  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 1)
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].status, 'failed')
  assert.equal(currentDraft.text, '')
  assert.equal(lastError, '')

  // 2. Retry succeeds with exact snapshotted payload (stagedAttachments preserved!).
  const failedId = getOptimisticSends(SESSION_A_KEY)[0].id
  submittedPayloads = []
  submitImpl = async payload => {
    submittedPayloads.push(payload)
    turnsOnServer = [{
      id: 'turn-retry-ok',
      state: 'in-progress',
      items: [{ id: 'u-retry', kind: 'user-message', text: payload.message }],
    }]
    return { ok: true, value: { session: SESSION_A, turnId: 'turn-retry-ok' } }
  }
  await refreshCtrl().actions.onRetry(failedId)
  // Wait for async work inside onRetry
  await new Promise(resolve => setTimeout(resolve, 25))
  assert.equal(submittedPayloads.length, 1)
  assert.equal(submittedPayloads[0].stagedAttachments?.length, 1)
  assert.equal(submittedPayloads[0].stagedAttachments[0].id, 'st-1')
  // Reconcile against server turns removes the entry cleanly.
  reconcileOptimisticSendsForSession(SESSION_A_KEY, turnsOnServer)
  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 0)

  // 3. Uncertain failure -> Check status (not found) -> Check status (found & drops bubble + unlocks receipt).
  turnsOnServer = []
  currentDraft = { text: 'Network shaky message', note: '' }
  draftRef.current = currentDraft
  submitImpl = async () => {
    throw new Error('Request timed out')
  }
  await refreshCtrl().send('send')
  const uncertainList = getOptimisticSends(SESSION_A_KEY)
  assert.equal(uncertainList.length, 1)
  assert.equal(uncertainList[0].status, 'uncertain')
  assert.equal(book.data.receipt?.state, 'dispatching')

  // First reconcile: backend does NOT have the message yet.
  refreshCtrl().actions.onReconcile(uncertainList[0].id)
  await new Promise(resolve => setTimeout(resolve, 25))
  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 1)
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].errorMessage, tEn('optimistic.send.reconcile.not.found'))

  // Second reconcile: backend HAS the message now -> drops bubble & releases receipt!
  turnsOnServer = [{
    id: 'turn-landed',
    state: 'completed',
    items: [{ id: 'u-landed', kind: 'user-message', text: 'Network shaky message' }],
  }]
  refreshCtrl().actions.onReconcile(uncertainList[0].id)
  await new Promise(resolve => setTimeout(resolve, 25))
  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 0)
  assert.equal(book.data.receipt, null)

  // 4. Edit in composer restores unserialized editor draft, quotes, annotations, fileRefs, and removes failed bubble.
  turnsOnServer = []
  currentDraft = { text: 'Draft to edit back', note: 'my note' }
  draftRef.current = currentDraft
  currentQuotes = [{ id: 'q-edit', roleLabel: 'Assistant', snippet: 'snip', fullText: 'full quote' }]
  currentAnnotations = [{ id: 'a-edit', comment: 'note comment' }]
  currentFileRefs = [{ path: 'README.md', name: 'README.md', kind: 'file' }]
  currentReviewComments = [{
    id: 'rev-edit',
    conversationKey: SESSION_A_KEY,
    paneId: 'pane-1',
    paneType: 'preview',
    comment: 'Fix header alignment',
    createdAt: Date.now(),
  }]
  submitImpl = async () => ({ ok: false, error: { code: 'invalid-request', message: 'bad' } })

  await refreshCtrl().send('send')
  const editTargetId = getOptimisticSends(SESSION_A_KEY)[0].id
  assert.equal(currentDraft.text, '')
  assert.equal(currentQuotes.length, 0)
  assert.equal(currentReviewComments.length, 0)

  refreshCtrl().actions.onEdit(editTargetId)
  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 0)
  assert.equal(currentDraft.text, 'Draft to edit back')
  assert.equal(currentDraft.note, 'my note')
  assert.equal(currentQuotes.length, 1)
  assert.equal(currentQuotes[0].id, 'q-edit')
  assert.equal(currentAnnotations.length, 1)
  assert.equal(currentFileRefs.length, 1)
  assert.equal(currentReviewComments.length, 1)
  assert.equal(currentReviewComments[0].id, 'rev-edit')
  currentReviewComments = []
  assert.ok(focused >= 1)

  // 5. Discard removes failed entry and clears volatile files.
  const discardId = addOptimisticSend(
    createOptimisticSendEntry({
      id: 'discard-me',
      sessionKey: SESSION_A_KEY,
      mode: 'send',
      composedText: 'Throw away',
      baselineTurnCount: 0,
      baselineTurnIds: [],
      snapshot: makeSnapshot({ text: 'Throw away', hadVolatileLegacyFiles: true }),
    }),
    [{ id: 'lf-1', name: 'x.txt', mediaType: 'text/plain', byteLength: 2, data: 'aGk=' }],
  ).id
  markOptimisticSendFailed(SESSION_A_KEY, discardId, { status: 'failed', errorMessage: 'boom' })
  assert.equal(hasOptimisticSendVolatileFiles(discardId), true)
  refreshCtrl().actions.onDiscard(discardId)
  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 0)
  assert.equal(hasOptimisticSendVolatileFiles(discardId), false)

  // 6. Survives switching conversations mid-flight (unmount while RPC in flight).
  currentDraft = { text: 'Switch away mid-flight', note: '' }
  draftRef.current = currentDraft
  currentQuotes = []
  currentAnnotations = []
  currentFileRefs = []
  const switchGate = deferred()
  submitImpl = async () => await switchGate.promise
  const inFlightPromise = refreshCtrl().send('send')
  await Promise.resolve()
  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 1)
  // User switches away to Session B (unmounting Session A)
  aliveRef.current = false
  assert.equal(getOptimisticSends(SESSION_B_KEY).length, 0)
  // RPC completes in background with turnId
  switchGate.resolve({ ok: true, value: { session: SESSION_A, turnId: 'turn-bg-1' } })
  await inFlightPromise
  // Store recorded 'sent' + turnId for Session A even while unmounted!
  const bgEntry = getOptimisticSends(SESSION_A_KEY)[0]
  assert.equal(bgEntry.status, 'sent')
  assert.equal(bgEntry.turnId, 'turn-bg-1')

  // 7. Queue mode does NOT insert into optimistic-sends-store (queue tray remains unchanged).
  resetOptimisticSendsStore()
  aliveRef.current = true
  turnsOnServer = [{ id: 'turn-active', state: 'in-progress', items: [] }]
  currentDraft = { text: 'Queued follow-up', note: '' }
  draftRef.current = currentDraft
  // Clear book receipt from previous background send before queueing
  await book.change(d => {
    d.receipt = null
  })
  await refreshCtrl().send('queue')
  assert.equal(getOptimisticSends(SESSION_A_KEY).length, 0)
  assert.equal(book.data.queue.length, 1)
  assert.equal(book.data.queue[0].draft.text, 'Queued follow-up')

  // 8. Steer failure -> retry gracefully falls back to 'send' once running turn has completed.
  resetOptimisticSendsStore()
  await book.change(d => {
    d.queue = []
    d.receipt = null
  })
  turnsOnServer = [{
    id: 'turn-steer-base',
    state: 'in-progress',
    items: [{ id: 'u-base', kind: 'user-message', text: 'Initial' }],
  }]
  currentDraft = { text: 'Steer nudge', note: '' }
  draftRef.current = currentDraft
  submitImpl = async () => ({ ok: false, error: { code: 'turn.ended', message: 'ended' } })
  await refreshCtrl().send('steer', 'turn-steer-base')
  const failedSteer = getOptimisticSends(SESSION_A_KEY)[0]
  assert.equal(failedSteer.mode, 'steer')
  assert.equal(failedSteer.status, 'failed')

  // Running turn finishes; retrying the failed steer dispatches as 'send'.
  turnsOnServer = [{
    id: 'turn-steer-base',
    state: 'completed',
    items: [{ id: 'u-base', kind: 'user-message', text: 'Initial' }],
  }]
  let retriedAction = ''
  submitImpl = async payload => {
    retriedAction = 'action' in payload ? payload.action : 'submit'
    return { ok: true, value: { session: SESSION_A, turnId: 'turn-after-steer' } }
  }
  refreshCtrl().actions.onRetry(failedSteer.id)
  await new Promise(resolve => setTimeout(resolve, 25))
  assert.equal(retriedAction, 'submit')
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].mode, 'send')
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].status, 'sent')
  assert.equal(getOptimisticSends(SESSION_A_KEY)[0].turnId, 'turn-after-steer')

  // 9. Silent non-throwing early return (e.g. continuation destination-ready) never strands bubble in 'sending'.
  resetOptimisticSendsStore()
  await book.change(d => {
    d.receipt = null
    d.continuation = {
      operationId: 'op-dest-ready',
      phase: 'destination-ready',
      source: SESSION_A,
      sourceCwd: '/workspace',
      target: { providerId: 'anthropic', modelId: 'claude-sonnet' },
      targetHostId: 'local-host',
      destinationRuntimeId: 'rt-claude',
      destinationServiceId: 'anthropic',
      destinationRuntimeLabel: 'Claude',
      destinationServiceLabel: 'Anthropic',
      mode: 'linked',
      historyCategories: ['user-text'],
      disclosureDigest: 'b'.repeat(64),
      draft: { text: 'Carry over', note: '' },
      draftOwner: 'destination',
      destination: { providerId: 'anthropic', remoteSessionId: 'dest-1' },
    }
  })
  const contModel = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'anthropic', modelId: 'claude-sonnet' },
    hostId: 'local-host',
    label: 'Claude Sonnet',
    features: [],
  }
  currentDraft = { text: 'Continuation trigger', note: '' }
  draftRef.current = currentDraft
  await refreshCtrl({
    models: [GPT_MODEL, contModel],
    targetState: {
      resolveLatestForSend: () => ({
        activeChoice: { providerId: 'anthropic', modelId: 'claude-sonnet', hostId: 'local-host' },
      }),
      recordConfirmedIdleChange: () => {},
      clearPendingAfterContinuation: () => {},
    },
  }).send('send')
  const contEntry = getOptimisticSends(SESSION_A_KEY)[0]
  assert.ok(contEntry)
  assert.notEqual(contEntry.status, 'sending')
  assert.equal(contEntry.status, 'failed')
})

test('optimistic-send.css has zero !important declarations and supports reduced motion', async () => {
  const css = await readFile(new URL('../src/optimistic-send.css', import.meta.url), 'utf8')
  assert.equal(/!important/iu.test(css), false, 'optimistic-send.css must not use !important')
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/u)
})
