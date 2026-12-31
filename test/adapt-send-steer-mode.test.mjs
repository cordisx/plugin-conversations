import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'
import { makeDocsMemory, PNG_BYTES, SESSION_REF } from './turn-files-fixtures.mjs'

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
const { sendSessionTextTurn, sendSessionWithFiles } = await import('../src/chat-send.ts')
const {
  TURN_INPUT_FILES_FEATURE_V1,
  TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1,
  TURN_STEER_FILES_FEATURE_V1,
  validateAndEncodeTurnFile,
} = await import('../src/composer-attachments.ts')
const { messages } = await import('../src/locales.ts')
const {
  addOptimisticSend,
  createOptimisticSendEntry,
  getOptimisticSends,
  markOptimisticSendFailed,
  resetOptimisticSendsStore,
} = await import('../src/optimistic-sends-store.ts')
const { key, Notebook } = await import('../src/session.ts')
const { useOptimisticSends } = await import('../src/use-optimistic-sends.ts')

const en = messages(1)
const tEn = k => en[k] ?? k

const GPT_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'codex', modelId: 'gpt-5.4' },
  hostId: 'codex-local',
  label: 'GPT-5.4',
  features: [TURN_INPUT_FILES_FEATURE_V1, TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1, TURN_STEER_FILES_FEATURE_V1],
}

const OTHER_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'codex', modelId: 'gpt-5-mini' },
  hostId: 'codex-local',
  label: 'GPT-5 Mini',
  features: [],
}

function makeChat(turns = [], extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SESSION_REF,
    hostId: 'codex-local',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    cwd: '/synthetic',
    state: 'active',
    turns,
    ...extra,
  }
}

function makeRunningTurn(id = 'turn-run-1', userIds = ['u-1']) {
  return {
    id,
    state: 'in-progress',
    items: userIds.map(itemId => ({ id: itemId, kind: 'user-message', text: `Msg ${itemId}` })),
  }
}

function makeTextPlatform(caps = ['tasks.control', 'turns.submit', 'turns.control']) {
  const submits = []
  const steers = []
  const controls = []
  return {
    submits,
    steers,
    controls,
    platform: {
      status: () => ({ mode: 'read-write', hostId: 'codex-local', supportedCapabilities: caps }),
      tasks: {
        control: async payload => {
          controls.push(payload)
          return { ok: true, value: { action: payload.action, session: makeChat([]) } }
        },
      },
      turns: {
        submit: async payload => {
          submits.push(payload)
          return { ok: true, value: { session: SESSION_REF, turnId: `turn-new-${submits.length}` } }
        },
        control: async payload => {
          steers.push(payload)
          return { ok: true, value: { session: SESSION_REF, turnId: payload.turnId } }
        },
      },
    },
  }
}

test('sendSessionTextTurn adapts steer -> send when read() returns idle session', async () => {
  const docs = makeDocsMemory()
  const book = await Notebook.open(docs, SESSION_REF)
  const { platform, submits, steers } = makeTextPlatform()
  const adaptedEvents = []

  await sendSessionTextTurn({
    t: tEn,
    platform,
    documents: docs,
    book,
    target: SESSION_REF,
    source: { text: 'follow up after finish', note: '' },
    mode: 'steer',
    canSteerTurn: true,
    runningSubmitDefault: 'steer',
    models: [GPT_MODEL],
    runtimeTargets: [],
    resolveLatestForSend: () => ({
      activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local' },
    }),
    recordConfirmedIdleChange: () => {},
    clearPendingAfterContinuation: () => {},
    read: async () => makeChat([{ id: 'turn-done', state: 'completed', items: [] }]),
    live: () => true,
    onDraftSync: () => {},
    onModeAdapted: adapted => adaptedEvents.push(adapted),
    onError: msg => {
      throw Error(`unexpected error: ${msg}`)
    },
  })

  assert.equal(steers.length, 0)
  assert.equal(submits.length, 1)
  assert.equal(submits[0].message, 'follow up after finish')
  assert.deepEqual(adaptedEvents, [{ mode: 'send' }])
})

test('sendSessionTextTurn adapts send -> steer and send -> queue when read() returns an active turn', async () => {
  // 1. send -> steer
  {
    const docs = makeDocsMemory()
    const book = await Notebook.open(docs, SESSION_REF)
    const { platform, submits, steers } = makeTextPlatform()
    const adaptedEvents = []
    const runningTurn = makeRunningTurn('turn-live-1', ['u-a', 'u-b'])

    await sendSessionTextTurn({
      t: tEn,
      platform,
      documents: docs,
      book,
      target: SESSION_REF,
      source: { text: 'mid-turn nudge', note: '' },
      mode: 'send',
      canSteerTurn: true,
      runningSubmitDefault: 'steer',
      models: [GPT_MODEL],
      runtimeTargets: [],
      resolveLatestForSend: () => ({
        activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local' },
      }),
      recordConfirmedIdleChange: () => {},
      clearPendingAfterContinuation: () => {},
      read: async () => makeChat([runningTurn]),
      live: () => true,
      onDraftSync: () => {},
      onModeAdapted: adapted => adaptedEvents.push(adapted),
      onError: msg => {
        throw Error(`unexpected error: ${msg}`)
      },
    })

    assert.equal(submits.length, 0)
    assert.equal(steers.length, 1)
    assert.equal(steers[0].turnId, 'turn-live-1')
    assert.equal(steers[0].message, 'mid-turn nudge')
    assert.deepEqual(adaptedEvents, [{ mode: 'steer', turnId: 'turn-live-1', baselineUserItemIds: ['u-a', 'u-b'] }])
  }

  // 2. send -> queue when runningSubmitDefault === 'queue'
  {
    const docs = makeDocsMemory()
    const book = await Notebook.open(docs, SESSION_REF)
    const { platform, submits, steers } = makeTextPlatform()
    const adaptedEvents = []
    const runningTurn = makeRunningTurn('turn-live-2', ['u-q'])

    await sendSessionTextTurn({
      t: tEn,
      platform,
      documents: docs,
      book,
      target: SESSION_REF,
      source: { text: 'queued follow up', note: '' },
      mode: 'send',
      canSteerTurn: true,
      runningSubmitDefault: 'queue',
      models: [GPT_MODEL],
      runtimeTargets: [],
      resolveLatestForSend: () => ({
        activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local' },
      }),
      recordConfirmedIdleChange: () => {},
      clearPendingAfterContinuation: () => {},
      read: async () => makeChat([runningTurn]),
      live: () => true,
      onDraftSync: () => {},
      onModeAdapted: adapted => adaptedEvents.push(adapted),
      onError: msg => {
        throw Error(`unexpected error: ${msg}`)
      },
    })

    assert.equal(submits.length, 0)
    assert.equal(steers.length, 0)
    assert.equal(book.data.queue.length, 1)
    assert.equal(book.data.queue[0].draft.text, 'queued follow up')
    assert.equal(book.data.queue[0].after, 'turn-live-2')
    assert.deepEqual(adaptedEvents, [{ mode: 'queue' }])
  }
})

test('sendSessionTextTurn adapts send -> steer if running turn appears during resumeIfRequired', async () => {
  const docs = makeDocsMemory()
  const book = await Notebook.open(docs, SESSION_REF)
  const { platform, submits, steers, controls } = makeTextPlatform()
  const adaptedEvents = []
  let readCount = 0
  const runningAfterResume = makeRunningTurn('turn-after-resume', ['u-r1'])

  await sendSessionTextTurn({
    t: tEn,
    platform,
    documents: docs,
    book,
    target: SESSION_REF,
    source: { text: 'after resume nudge', note: '' },
    mode: 'send',
    canSteerTurn: true,
    runningSubmitDefault: 'steer',
    models: [GPT_MODEL],
    runtimeTargets: [],
    resolveLatestForSend: () => ({
      activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local' },
    }),
    recordConfirmedIdleChange: () => {},
    clearPendingAfterContinuation: () => {},
    read: async () => {
      readCount += 1
      if (readCount === 1) return makeChat([], { connectionState: 'resume-required' })
      return makeChat([runningAfterResume], { connectionState: 'connected' })
    },
    live: () => true,
    onDraftSync: () => {},
    onModeAdapted: adapted => adaptedEvents.push(adapted),
    onError: msg => {
      throw Error(`unexpected error: ${msg}`)
    },
  })

  assert.equal(controls.length, 1)
  assert.equal(submits.length, 0)
  assert.equal(steers.length, 1)
  assert.equal(steers[0].turnId, 'turn-after-resume')
  assert.deepEqual(adaptedEvents, [{ mode: 'steer', turnId: 'turn-after-resume', baselineUserItemIds: ['u-r1'] }])
})

test('sendSessionTextTurn rejects with target.busy when pending model change conflicts with running turn', async () => {
  const docs = makeDocsMemory()
  const book = await Notebook.open(docs, SESSION_REF)
  const { platform, submits, steers } = makeTextPlatform()
  const adaptedEvents = []

  await assert.rejects(
    () =>
      sendSessionTextTurn({
        t: tEn,
        platform,
        documents: docs,
        book,
        target: SESSION_REF,
        source: { text: 'cannot switch model mid-turn', note: '' },
        mode: 'send',
        canSteerTurn: true,
        runningSubmitDefault: 'steer',
        models: [GPT_MODEL, OTHER_MODEL],
        runtimeTargets: [],
        resolveLatestForSend: () => ({
          activeChoice: { providerId: 'codex', modelId: 'gpt-5-mini', hostId: 'codex-local' },
        }),
        recordConfirmedIdleChange: () => {},
        clearPendingAfterContinuation: () => {},
        read: async () => makeChat([makeRunningTurn('turn-busy-1')]),
        live: () => true,
        onDraftSync: () => {},
        onModeAdapted: adapted => adaptedEvents.push(adapted),
        onError: () => {},
      }),
    /target\.busy/u,
  )

  assert.equal(submits.length, 0)
  assert.equal(steers.length, 0)
  assert.deepEqual(adaptedEvents, [])
})

test('sendSessionWithFiles adapts only when opted in / allowed and preserves expectedTurnId mismatch rejection', async () => {
  const pngFile =
    validateAndEncodeTurnFile({ id: 'img-1', name: 'sample.png', mimeType: 'image/png', bytes: PNG_BYTES }).file
  const draft = { text: 'with image', note: '' }
  const calls = []
  const platform = {
    status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit', 'turns.control'] }),
    turns: {
      submitWithFiles: async payload => {
        calls.push({ kind: 'submitWithFiles', message: payload.message })
        return { ok: true, value: { session: SESSION_REF, turnId: 'turn-img-new' } }
      },
      steerWithFiles: async payload => {
        calls.push({ kind: 'steerWithFiles', turnId: payload.turnId, message: payload.message })
        return { ok: true, value: { action: 'steer', session: SESSION_REF, turnId: payload.turnId } }
      },
    },
  }

  // 1. steer -> send when onModeAdapted is provided and turn already ended
  {
    const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
    const adaptedEvents = []
    const res = await sendSessionWithFiles({
      platform,
      book,
      target: SESSION_REF,
      source: draft,
      files: [pngFile],
      mode: 'steer',
      expectedTurnId: 'turn-old',
      canSteerTurn: true,
      runningSubmitDefault: 'steer',
      onModeAdapted: adapted => adaptedEvents.push(adapted),
      models: [GPT_MODEL],
      resolveLatestForSend: () => ({
        activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local' },
      }),
      recordConfirmedIdleChange: () => {},
      read: async () => makeChat([{ id: 'turn-old', state: 'completed', items: [] }]),
      live: () => true,
    })
    assert.equal(res.status, 'accepted')
    assert.deepEqual(adaptedEvents, [{ mode: 'send' }])
    assert.equal(calls.at(-1)?.kind, 'submitWithFiles')
  }

  // 2. send -> steer when turn is active and steerWithFiles is allowed
  {
    const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
    const adaptedEvents = []
    const res = await sendSessionWithFiles({
      platform,
      book,
      target: SESSION_REF,
      source: draft,
      files: [pngFile],
      mode: 'send',
      canSteerTurn: true,
      runningSubmitDefault: 'steer',
      onModeAdapted: adapted => adaptedEvents.push(adapted),
      models: [GPT_MODEL],
      resolveLatestForSend: () => ({
        activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local' },
      }),
      recordConfirmedIdleChange: () => {},
      read: async () => makeChat([makeRunningTurn('turn-live-img', ['u-img'])]),
      live: () => true,
    })
    assert.equal(res.status, 'accepted')
    assert.deepEqual(adaptedEvents, [{ mode: 'steer', turnId: 'turn-live-img', baselineUserItemIds: ['u-img'] }])
    assert.equal(calls.at(-1)?.kind, 'steerWithFiles')
    assert.equal(calls.at(-1)?.turnId, 'turn-live-img')
  }

  // 3. explicit expectedTurnId mismatch still rejects with chat.changed
  {
    const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
    const countBefore = calls.length
    const res = await sendSessionWithFiles({
      platform,
      book,
      target: SESSION_REF,
      source: draft,
      files: [pngFile],
      mode: 'steer',
      expectedTurnId: 'turn-stale',
      canSteerTurn: true,
      runningSubmitDefault: 'steer',
      onModeAdapted: () => {
        throw Error('must not adapt mismatched expectedTurnId')
      },
      models: [GPT_MODEL],
      resolveLatestForSend: () => ({
        activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local' },
      }),
      recordConfirmedIdleChange: () => {},
      read: async () => makeChat([makeRunningTurn('turn-other')]),
      live: () => true,
    })
    assert.deepEqual(res, { status: 'rejected', code: 'chat.changed' })
    assert.equal(calls.length, countBefore)
  }
})

test('retryOptimisticSend refreshes from read() and adapts mode against live turn state instead of stale baseChat', async () => {
  resetOptimisticSendsStore()
  const sessionKey = key(SESSION_REF)
  const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
  const dispatchLog = []
  let staleChat = makeChat([])
  let serverChat = makeChat([makeRunningTurn('turn-fresh-1', ['u-fresh'])])
  let latestCtrl

  const platform = {
    status: () => ({
      mode: 'read-write',
      hostId: 'codex-local',
      supportedCapabilities: ['tasks.catalog.read', 'tasks.content.read', 'turns.submit', 'turns.control'],
    }),
    tasks: {
      read: async () => ({ ok: true, value: serverChat }),
    },
    turns: {
      submit: async payload => {
        dispatchLog.push({ kind: 'submit', message: payload.message })
        return { ok: true, value: { session: SESSION_REF, turnId: 'turn-retried-send' } }
      },
      control: async payload => {
        dispatchLog.push({ kind: 'steer', turnId: payload.turnId, message: payload.message })
        return { ok: true, value: { session: SESSION_REF, turnId: payload.turnId } }
      },
    },
  }

  function Harness() {
    latestCtrl = useOptimisticSends({
      t: tEn,
      platform,
      documents: makeDocsMemory(),
      book,
      target: SESSION_REF,
      chat: staleChat,
      liveChat: staleChat,
      displayedChat: staleChat,
      draft: { text: '', note: '' },
      draftRef: { current: { text: '', note: '' } },
      stickBottomRef: { current: false },
      aliveRef: { current: true },
      models: [GPT_MODEL],
      runtimeTargets: [],
      targetState: {
        resolveLatestForSend: () => ({
          activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local' },
        }),
        recordConfirmedIdleChange: () => {},
        clearPendingAfterContinuation: () => {},
      },
      activeSelection: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local' },
      latestSelectionRef: { current: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local' } },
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
      composerQuotes: { quotes: [], clearSentQuotes: () => {}, restoreQuotes: () => {} },
      messageAnnotations: {
        annotations: [],
        labels: undefined,
        clearSentAnnotations: () => {},
        restoreAnnotations: () => {},
      },
      workspaceMentions: { references: [], clearReferences: () => {}, restoreReferences: () => {} },
      fileReceiptReconciliation: { recordAcceptedSend: () => {} },
      liveTurn: { markSubmittedTurn: () => {} },
      hasNewerTurns: false,
      returnToLatestWindow: () => {},
      canSteerTurn: true,
      runningSubmitDefault: 'steer',
      work: async fn => await fn(),
      read: async () => serverChat,
      setDraft: () => {},
      saveDraftState: () => {},
      showError: () => {},
      setReselectNotice: () => {},
      resetRecall: () => {},
      clearEditAsDraft: () => {},
      focusComposer: () => {},
      sync: () => {},
    })
    return null
  }

  const refresh = () => {
    renderToStaticMarkup(React.createElement(Harness))
    return latestCtrl
  }

  // 1. Stale baseChat says idle, but read() says turn-fresh-1 is running -> retry adapts send -> steer.
  const entry1 = createOptimisticSendEntry({
    sessionKey,
    mode: 'send',
    composedText: 'Retry becomes steer',
    baselineTurnCount: 0,
    baselineTurnIds: [],
    snapshot: {
      editorDraft: { text: 'Retry becomes steer', note: '' },
      sourceDraft: { text: 'Retry becomes steer', note: '' },
      quotes: [],
      annotations: [],
      reviewComments: [],
      fileReferences: [],
      stagedAttachments: [],
    },
  })
  addOptimisticSend(entry1)
  markOptimisticSendFailed(sessionKey, entry1.id, { status: 'failed', errorMessage: 'boom', errorCode: 'chat.changed' })

  await refresh().actions.onRetry(entry1.id)
  assert.deepEqual(dispatchLog, [{ kind: 'steer', turnId: 'turn-fresh-1', message: 'Retry becomes steer' }])
  const after1 = getOptimisticSends(sessionKey).find(e => e.id === entry1.id)
  assert.equal(after1.mode, 'steer')
  assert.equal(after1.turnId, 'turn-fresh-1')
  assert.deepEqual(after1.baselineTurnIds, ['turn-fresh-1'])
  assert.deepEqual(after1.baselineUserItemIds, ['u-fresh'])
  assert.equal(after1.status, 'sent')

  // 2. Stale baseChat says turn-old-run is running, but read() says idle -> retry adapts steer -> send.
  await book.change(d => {
    d.receipt = null
  })
  staleChat = makeChat([makeRunningTurn('turn-old-run', ['u-old'])])
  serverChat = makeChat([{
    id: 'turn-old-run',
    state: 'completed',
    items: [{ id: 'u-old', kind: 'user-message', text: 'Done' }],
  }])
  const entry2 = createOptimisticSendEntry({
    sessionKey,
    mode: 'steer',
    turnId: 'turn-old-run',
    baselineTurnCount: 1,
    baselineTurnIds: ['turn-old-run'],
    baselineUserItemIds: ['u-old'],
    composedText: 'Retry becomes send',
    snapshot: {
      editorDraft: { text: 'Retry becomes send', note: '' },
      sourceDraft: { text: 'Retry becomes send', note: '' },
      expectedTurnId: 'turn-old-run',
      quotes: [],
      annotations: [],
      reviewComments: [],
      fileReferences: [],
      stagedAttachments: [],
    },
  })
  addOptimisticSend(entry2)
  markOptimisticSendFailed(sessionKey, entry2.id, { status: 'failed', errorMessage: 'ended', errorCode: 'turn.ended' })

  await refresh().actions.onRetry(entry2.id)
  assert.deepEqual(dispatchLog.at(-1), { kind: 'submit', message: 'Retry becomes send' })
  const after2 = getOptimisticSends(sessionKey).find(e => e.id === entry2.id)
  assert.equal(after2.mode, 'send')
  assert.equal(after2.turnId, 'turn-retried-send')
  assert.deepEqual(after2.baselineTurnIds, ['turn-old-run'])
  assert.deepEqual(after2.baselineUserItemIds, [])
  assert.equal(after2.snapshot.expectedTurnId, undefined)
  assert.equal(after2.status, 'sent')
})
