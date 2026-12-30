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
const { messages } = await import('../src/locales.ts')
const {
  addOptimisticSend,
  computeOptimisticReceiptState,
  createOptimisticSendEntry,
  getOptimisticSends,
  resetOptimisticSendsStore,
} = await import('../src/optimistic-sends-store.ts')
const {
  ChatComposerPrimaryAction,
  computeChatComposerGuards,
} = await import('../src/chat-composer-controls.tsx')
const { key, Notebook } = await import('../src/session.ts')
const { useOptimisticSends } = await import('../src/use-optimistic-sends.ts')

const en = messages(1)
const tEn = k => en[k] ?? k

const SESSION = { providerId: 'codex', remoteSessionId: 'session-nonblocking-1' }
const SESSION_KEY = key(SESSION)

const GPT_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'codex', modelId: 'gpt-5-codex' },
  hostId: 'local-host',
  label: 'GPT 5 Codex',
  features: [],
}

function makeProjection(turns) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SESSION,
    hostId: 'local-host',
    model: { providerId: SESSION.providerId, modelId: 'gpt-5-codex' },
    cwd: '/workspace',
    state: 'active',
    turns,
  }
}

function makeDocsMemory() {
  const rows = new Map()
  return {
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

async function makeHarness(options = {}) {
  resetOptimisticSendsStore()
  const book = await Notebook.open(makeDocsMemory(), SESSION)
  let currentDraft = { text: '', note: '' }
  const draftRef = { current: currentDraft }
  let turnsOnServer = []
  let workCalls = 0
  let refocusCalls = 0
  let lastError = ''
  const dispatchLog = []
  const aliveRef = { current: true }
  const stickBottomRef = { current: false }
  let submitImpl = async payload => {
    const id = `turn-${dispatchLog.length + 1}`
    turnsOnServer = [
      ...turnsOnServer,
      { id, state: 'in-progress', items: [{ id: `u-${id}`, kind: 'user-message', text: payload.message }] },
    ]
    return { ok: true, value: { session: SESSION, turnId: id } }
  }
  let controlImpl = async payload => {
    turnsOnServer = turnsOnServer.map(turn =>
      turn.id === payload.turnId
        ? {
          ...turn,
          items: [...turn.items, { id: `u-steer-${Date.now()}`, kind: 'user-message', text: payload.message }],
        }
        : turn
    )
    return { ok: true, value: { session: SESSION, turnId: payload.turnId } }
  }

  const platform = {
    status: () => ({
      mode: 'read-write',
      hostId: 'local-host',
      supportedCapabilities: options.caps ?? [
        'tasks.catalog.read',
        'tasks.content.read',
        'turns.submit',
        'turns.control',
      ],
    }),
    tasks: {
      read: async () => ({ ok: true, value: makeProjection(turnsOnServer) }),
    },
    turns: {
      submit: async payload => {
        dispatchLog.push({ kind: 'submit', message: payload.message })
        return await submitImpl(payload)
      },
      control: async payload => {
        dispatchLog.push({ kind: 'steer', turnId: payload.turnId, message: payload.message })
        return await controlImpl(payload)
      },
    },
  }

  let latestCtrl
  function Harness({ overrides }) {
    const chat = makeProjection(turnsOnServer)
    latestCtrl = useOptimisticSends({
      t: tEn,
      platform,
      documents: makeDocsMemory(),
      book,
      target: SESSION,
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
        files: [],
        readyStagedAttachments: [],
        reading: false,
        stagedUploading: false,
        pasteRejectionBlocked: false,
        stagingMode: 'path-based',
        capability: { canSelectText: true, canSelectImages: true },
        steerCapability: { canSteerText: true, canSteerImages: true },
        consumeStagedAttachments: () => {},
        detachLocalFiles: () => {},
      },
      composerQuotes: {
        quotes: [],
        clearSentQuotes: () => {},
        restoreQuotes: () => {},
      },
      messageAnnotations: {
        annotations: [],
        labels: undefined,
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
      canSteerTurn: options.canSteerTurn ?? true,
      runningSubmitDefault: options.runningSubmitDefault ?? 'steer',
      work: async fn => {
        workCalls += 1
        await fn()
      },
      read: async () => makeProjection(turnsOnServer),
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
        refocusCalls += 1
      },
      refocusComposerAfterSend: () => {
        refocusCalls += 1
      },
      sync: () => {},
      ...overrides,
    })
    return null
  }

  const refresh = (overrides = {}) => {
    renderToStaticMarkup(React.createElement(Harness, { overrides }))
    return latestCtrl
  }

  return {
    book,
    refresh,
    dispatchLog,
    setDraft(text) {
      currentDraft = { text, note: '' }
      draftRef.current = currentDraft
    },
    getDraft: () => currentDraft,
    getWorkCalls: () => workCalls,
    getRefocusCalls: () => refocusCalls,
    getLastError: () => lastError,
    setLastError: next => {
      lastError = next
    },
    setSubmitImpl: fn => {
      submitImpl = fn
    },
    setControlImpl: fn => {
      controlImpl = fn
    },
    setTurns: next => {
      turnsOnServer = next
    },
    getTurns: () => turnsOnServer,
  }
}

test('non-blocking send never invokes work(), never triggers pending spinner, and only refocuses synchronously', async () => {
  const h = await makeHarness()
  const gate = deferred()
  h.setSubmitImpl(async payload => await gate.promise)

  h.setDraft('First non-blocking message')
  const ctrl = h.refresh()
  const p1 = ctrl.send('send')

  // Immediately after send(): work() NOT called, composer cleared, bubble visible, focus restored once synchronously.
  assert.equal(h.getWorkCalls(), 0)
  assert.equal(h.getDraft().text, '')
  assert.equal(getOptimisticSends(SESSION_KEY).length, 1)
  assert.equal(getOptimisticSends(SESSION_KEY)[0].status, 'sending')
  assert.equal(h.getRefocusCalls(), 1)

  // Primary action renders send arrow (NOT pending spinner) because busy stays false.
  const buttonHtml = renderToStaticMarkup(
    React.createElement(ChatComposerPrimaryAction, {
      t: tEn,
      running: false,
      hasDraftContent: true,
      canSteer: true,
      canControlTurn: true,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: false,
      steerDisabled: false,
      onSend: () => {},
      onSteer: () => {},
      onQueue: () => {},
      onStop: () => {},
    }),
  )
  assert.match(buttonHtml, /data-composer-action="send"/u)
  assert.doesNotMatch(buttonHtml, /data-composer-action="pending"/u)

  gate.resolve({ ok: true, value: { session: SESSION, turnId: 'turn-1' } })
  await p1

  // Must NOT yank focus again in a post-RPC finally block!
  assert.equal(h.getRefocusCalls(), 1)
  assert.equal(h.getWorkCalls(), 0)
  assert.equal(getOptimisticSends(SESSION_KEY)[0].status, 'sent')
})

test('rapid consecutive sends serialize FIFO and #2 auto-adapts send -> steer when #1 starts a turn', async () => {
  const h = await makeHarness({ canSteerTurn: true, runningSubmitDefault: 'steer' })
  const gate1 = deferred()
  h.setSubmitImpl(async payload => {
    const res = await gate1.promise
    h.setTurns([
      {
        id: 'turn-1',
        state: 'in-progress',
        items: [{ id: 'u-1', kind: 'user-message', text: payload.message }],
      },
    ])
    return res
  })

  h.setDraft('Message one')
  const p1 = h.refresh().send('send')
  assert.equal(getOptimisticSends(SESSION_KEY).length, 1)

  // Send #2 immediately while #1 RPC is still pending!
  h.setDraft('Message two')
  const p2 = h.refresh().send('send')
  assert.equal(getOptimisticSends(SESSION_KEY).length, 2)
  assert.equal(h.getDraft().text, '')
  assert.equal(h.getWorkCalls(), 0)

  // Wait briefly; FIFO must NOT dispatch #2 before #1 resolves.
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(h.dispatchLog.length, 1)
  assert.equal(h.dispatchLog[0].kind, 'submit')

  gate1.resolve({ ok: true, value: { session: SESSION, turnId: 'turn-1' } })
  await Promise.all([p1, p2])

  assert.equal(h.dispatchLog.length, 2)
  assert.equal(h.dispatchLog[0].kind, 'submit')
  assert.equal(h.dispatchLog[0].message, 'Message one')
  assert.equal(h.dispatchLog[1].kind, 'steer')
  assert.equal(h.dispatchLog[1].turnId, 'turn-1')
  assert.equal(h.dispatchLog[1].message, 'Message two')
  assert.equal(getOptimisticSends(SESSION_KEY)[1].mode, 'steer')
})

test('rapid send auto-adapts send -> queue when interrupt-only or runningSubmitDefault=queue without duplicating bubbles', async () => {
  for (
    const scenario of [
      { name: 'interrupt-only', canSteerTurn: false, runningSubmitDefault: 'steer' },
      { name: 'default-queue', canSteerTurn: true, runningSubmitDefault: 'queue' },
    ]
  ) {
    const h = await makeHarness(scenario)
    const gate1 = deferred()
    h.setSubmitImpl(async payload => {
      const res = await gate1.promise
      h.setTurns([
        {
          id: 'turn-1',
          state: 'in-progress',
          items: [{ id: 'u-1', kind: 'user-message', text: payload.message }],
        },
      ])
      return res
    })

    h.setDraft('First')
    const p1 = h.refresh().send('send')
    h.setDraft('Second queued')
    const p2 = h.refresh().send('send')
    // Simulate user starting to type a 3rd message before #2 completes queueing.
    h.book.markComposerEdit()
    h.setDraft('Third draft in progress')

    gate1.resolve({ ok: true, value: { session: SESSION, turnId: 'turn-1' } })
    await Promise.all([p1, p2])

    assert.equal(h.book.data.queue.length, 1, `${scenario.name}: expected #2 in queue`)
    assert.equal(h.book.data.queue[0].draft.text, 'Second queued')
    assert.equal(
      getOptimisticSends(SESSION_KEY).some(e => e.composedText === 'Second queued'),
      false,
      `${scenario.name}: queued item must not remain duplicated as optimistic bubble`,
    )
    assert.equal(h.getDraft().text, 'Third draft in progress')
  }
})

test('sending #2 after #1 uncertain failure succeeds without outstanding and retry runs non-blocking', async () => {
  const h = await makeHarness()
  h.setSubmitImpl(async () => {
    throw new Error('Request timed out')
  })

  h.setDraft('Uncertain first')
  await h.refresh().send('send')
  const first = getOptimisticSends(SESSION_KEY)[0]
  assert.equal(first.status, 'uncertain')
  assert.equal(h.book.data.receipt?.state, 'dispatching')

  // Guard recognizes the receipt is owned by the uncertain optimistic send (non-blocking).
  const state = computeOptimisticReceiptState(h.book.data.receipt, getOptimisticSends(SESSION_KEY))
  assert.equal(state.hasBlockingReceipt, false)
  assert.equal(state.receiptOwnedByOptimisticSend, true)

  const guards = computeChatComposerGuards({
    draft: { text: 'Second message', note: '' },
    book: h.book,
    chat: makeProjection([]),
    hasSelectedModel: true,
    quoteCount: 0,
    annotationCount: 0,
    fileRefCount: 0,
    files: {
      files: [],
      readyStagedAttachments: [],
      reading: false,
      stagedUploading: false,
      pasteRejectionBlocked: false,
      sendEvaluation: { allowed: true },
      steerEvaluation: { allowed: true },
    },
    busy: false,
    running: false,
    resumeNeeded: false,
    canControlTasks: true,
    receiptOwnedByOptimisticSend: state.receiptOwnedByOptimisticSend,
  })
  assert.equal(guards.submitDisabled, false)

  // Now #2 succeeds while #1 remains uncertain with bubble actions intact.
  h.setSubmitImpl(async payload => ({
    ok: true,
    value: { session: SESSION, turnId: 'turn-2' },
  }))
  h.setDraft('Follow-up second')
  await h.refresh().send('send')
  assert.equal(h.getLastError(), '')
  assert.equal(h.getWorkCalls(), 0)
  const list = getOptimisticSends(SESSION_KEY)
  assert.equal(list.find(e => e.id === first.id)?.status, 'uncertain')
  assert.equal(list.find(e => e.composedText === 'Follow-up second')?.status, 'sent')

  // Retry #1 also runs non-blocking (never calls work()).
  await h.refresh().actions.onRetry(first.id)
  assert.equal(h.getWorkCalls(), 0)
  assert.equal(getOptimisticSends(SESSION_KEY).find(e => e.id === first.id)?.status, 'sent')
})

test('genuine crash-recovered receipt or withFiles receipt still blocks sending with outstanding', async () => {
  const h = await makeHarness()

  // Crash-recovered receipt with NO optimistic send entries.
  await h.book.change(d => {
    d.receipt = {
      id: 'orphan-receipt',
      draft: { text: 'Old crash draft', note: '' },
      state: 'dispatching',
      action: 'send',
      turn: '',
    }
  })
  const orphanState = computeOptimisticReceiptState(h.book.data.receipt, getOptimisticSends(SESSION_KEY))
  assert.equal(orphanState.hasBlockingReceipt, true)
  assert.equal(orphanState.receiptOwnedByOptimisticSend, false)

  h.setDraft('Should be blocked')
  await h.refresh().send('send')
  assert.equal(h.getLastError(), tEn('outstanding'))
  assert.equal(getOptimisticSends(SESSION_KEY).length, 0)

  // withFiles receipt remains blocking even if an optimistic entry exists.
  addOptimisticSend(
    createOptimisticSendEntry({
      sessionKey: SESSION_KEY,
      mode: 'send',
      composedText: 'Active bubble',
      baselineTurnCount: 0,
      baselineTurnIds: [],
      snapshot: {
        editorDraft: { text: 'Active bubble', note: '' },
        sourceDraft: { text: 'Active bubble', note: '' },
        quotes: [],
        annotations: [],
        reviewComments: [],
        fileReferences: [],
        stagedAttachments: [],
      },
    }),
  )
  await h.book.change(d => {
    d.receipt = {
      id: 'file-receipt',
      draft: { text: 'With file', note: '' },
      state: 'accepted',
      action: 'send',
      turn: 'turn-file-1',
      withFiles: true,
      fileCount: 1,
    }
  })
  const fileState = computeOptimisticReceiptState(h.book.data.receipt, getOptimisticSends(SESSION_KEY))
  assert.equal(fileState.hasBlockingReceipt, true)
  assert.equal(fileState.receiptOwnedByOptimisticSend, false)
})

test('input.read rejection during releaseOwnedReceiptIfNeeded marks entry failed without unhandled rejection and keeps FIFO running', async () => {
  const h = await makeHarness()
  const unhandled = []
  const onUnhandled = reason => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)
  try {
    // First send succeeds and leaves an accepted receipt owned by an optimistic entry.
    h.setDraft('Initial')
    await h.refresh().send('send')
    await h.book.change(d => {
      d.receipt = {
        id: 'owned-accepted-receipt',
        draft: { text: 'Initial', note: '' },
        state: 'accepted',
        action: 'send',
        turn: 'turn-1',
      }
    })

    // Second send hits transient read() error while attempting to release the owned receipt.
    let readAttempt = 0
    const failRead = async () => {
      readAttempt += 1
      if (readAttempt === 1) throw new Error('adapter-unavailable')
      return makeProjection(h.getTurns())
    }
    h.setDraft('Read-fails-first')
    const p2 = h.refresh({ read: failRead }).send('send')

    // Third send right behind it MUST still run once read recovers.
    h.setDraft('Third-still-runs')
    const p3 = h.refresh({ read: failRead }).send('send')

    await Promise.all([p2, p3])
    await new Promise(resolve => setTimeout(resolve, 10))

    assert.deepEqual(unhandled, [])
    const list = getOptimisticSends(SESSION_KEY)
    assert.equal(list.find(e => e.composedText === 'Read-fails-first')?.status, 'failed')
    assert.equal(list.find(e => e.composedText === 'Third-still-runs')?.status, 'sent')
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
})

test('useOptimisticSends suppresses dispatching receipt notice while an optimistic send is active, and keeps orphan receipts visible', async () => {
  const h = await makeHarness()
  // Orphaned dispatching receipt with no optimistic entries must NOT be suppressed.
  await h.book.change(d => {
    d.receipt = {
      id: 'orphan-dispatch',
      draft: { text: 'Old crash draft', note: '' },
      state: 'dispatching',
      action: 'send',
      turn: '',
    }
  })
  assert.equal(h.refresh().suppressDispatchingReceiptNotice, false)

  // Active in-flight optimistic send owns the live dispatching receipt -> suppress uncertain banner.
  let markSubmitStarted
  const submitStarted = new Promise(resolve => {
    markSubmitStarted = resolve
  })
  let releaseSubmit
  h.setSubmitImpl(
    () => {
      markSubmitStarted()
      return new Promise(resolve => {
        releaseSubmit = resolve
      })
    },
  )
  await h.book.change(d => {
    d.receipt = null
  })
  h.setDraft('In flight message')
  const sendPromise = h.refresh().send('send')
  await submitStarted
  const during = h.refresh()
  assert.equal(during.hasActiveOptimisticSend, true)
  assert.equal(during.hasUncertainOptimisticSend, false)
  assert.equal(during.suppressDispatchingReceiptNotice, true)

  releaseSubmit({ ok: true, value: { session: SESSION, turnId: 'turn-live-1' } })
  await sendPromise
  await h.book.change(d => {
    d.receipt = null
  })
})
