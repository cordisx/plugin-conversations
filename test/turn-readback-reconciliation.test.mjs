import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'
import { makeDocsMemory, SESSION_REF } from './turn-files-fixtures.mjs'

const { formatMessageEnvelope } = await import('../src/message-envelope.ts')
const { messages } = await import('../src/locales.ts')
const { createProjectedReadGate } = await import('../src/archived-sessions.ts')
const { SessionActions } = await import('../src/session-actions.ts')
const { dispatch, Notebook, observe } = await import('../src/session.ts')
const { findReconciledPlainSendTurn } = await import('../src/turn-reconciliation.ts')

const zh = messages(0)
const tZh = key => zh[key] ?? key

function makeProjection(turns, extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SESSION_REF,
    hostId: 'codex-local',
    model: { providerId: SESSION_REF.providerId, modelId: 'gpt-5-codex' },
    cwd: '/workspace',
    state: 'active',
    hasOlderTurns: false,
    turns,
    ...extra,
  }
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 10))
}

async function createHookHarness() {
  const runtimeKey = `__cxTurnReadbackTest_${Math.random().toString(36).slice(2)}`
  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || prev.some((v, i) => !Object.is(v, next[i]))

  let cursor = 0
  let rendering = false
  let dirty = false
  const slots = []
  const pendingEffects = []
  let onStateChange = () => {}

  const runtime = {
    useState(initial) {
      const idx = cursor++
      if (!(idx in slots)) slots[idx] = { value: typeof initial === 'function' ? initial() : initial }
      const setState = next => {
        const prev = slots[idx].value
        const resolved = typeof next === 'function' ? next(prev) : next
        if (!Object.is(prev, resolved)) {
          slots[idx].value = resolved
          if (rendering) dirty = true
          else onStateChange()
        }
      }
      return [slots[idx].value, setState]
    },
    useRef(initial) {
      const idx = cursor++
      if (!(idx in slots)) slots[idx] = { current: initial }
      return slots[idx]
    },
    useMemo(factory, deps) {
      const idx = cursor++
      if (!(idx in slots) || depsChanged(slots[idx].deps, deps)) slots[idx] = { value: factory(), deps }
      return slots[idx].value
    },
    useEffect(effect, deps) {
      const idx = cursor++
      if (!slots[idx] || depsChanged(slots[idx].deps, deps)) pendingEffects.push({ idx, effect, deps })
    },
    render(fn) {
      rendering = true
      let out
      try {
        do {
          dirty = false
          cursor = 0
          out = fn()
          while (pendingEffects.length > 0) {
            const next = pendingEffects.shift()
            slots[next.idx]?.cleanup?.()
            slots[next.idx] = { deps: next.deps, cleanup: undefined }
            const cleanup = next.effect()
            slots[next.idx].cleanup = typeof cleanup === 'function' ? cleanup : undefined
          }
        } while (dirty)
      } finally {
        rendering = false
      }
      return out
    },
    unmount() {
      rendering = true
      try {
        for (const slot of slots) {
          const fn = slot?.cleanup
          if (slot) slot.cleanup = undefined
          fn?.()
        }
      } finally {
        rendering = false
      }
    },
    setOnStateChange(fn) {
      onStateChange = fn
    },
  }

  globalThis[runtimeKey] = runtime
  const fakeReactUrl = `data:text/javascript,${
    encodeURIComponent(
      `const r = globalThis[${JSON.stringify(runtimeKey)}];`
        + 'export const useState = (...a) => r.useState(...a);'
        + 'export const useRef = (...a) => r.useRef(...a);'
        + 'export const useMemo = (...a) => r.useMemo(...a);'
        + 'export const useEffect = (...a) => r.useEffect(...a);',
    )
  }`
  const fakeJsxUrl = `data:text/javascript,${
    encodeURIComponent(
      'export const jsx = (type, props) => ({ type, props });'
        + 'export const jsxs = jsx;'
        + 'export const Fragment = Symbol("Fragment");',
    )
  }`

  const compileModule = async (relativePath, extraRewrites = {}) => {
    const src = await readFile(new URL(relativePath, import.meta.url), 'utf8')
    let compiled = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText
      .replaceAll("'cordisx/react'", JSON.stringify(fakeReactUrl))
      .replaceAll('"cordisx/react"', JSON.stringify(fakeReactUrl))
      .replaceAll("'react/jsx-runtime'", JSON.stringify(fakeJsxUrl))
      .replaceAll('"react/jsx-runtime"', JSON.stringify(fakeJsxUrl))
      .replace(/import\s+['"][^'"]+\.css['"];?\n?/gu, '')
    for (const [specifier, replacementUrl] of Object.entries(extraRewrites)) {
      compiled = compiled
        .replaceAll(`'${specifier}'`, JSON.stringify(replacementUrl))
        .replaceAll(`"${specifier}"`, JSON.stringify(replacementUrl))
    }
    compiled = compiled.replace(
      /from '(\.\/[^']+)\.js'/gu,
      (_m, rel) => {
        const name = rel.slice(2)
        const targetExt = name === 'chat-history-error' ? '.tsx' : '.ts'
        return `from '${new URL(`../src/${name}${targetExt}`, import.meta.url).href}'`
      },
    )
    return `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
  }

  const pollUrl = await compileModule('../src/live-session-poll.ts')
  const streamUrl = await compileModule('../src/live-session-stream.ts', { './live-session-poll.js': pollUrl })
  const noticesUrl = await compileModule('../src/chat-history-error.tsx')
  return {
    streamMod: await import(streamUrl),
    noticesMod: await import(noticesUrl),
    runtime,
    cleanup() {
      runtime.unmount()
      delete globalThis[runtimeKey]
    },
  }
}

test('observe() reconciles plain-text accepted send receipts across @cordisx/message/2 envelopes, note-only drafts, and inputAssociation inputId', async () => {
  // 1. @cordisx/message/2 envelope with synthetic raw-transcript turn ID.
  const bookEnvelope = await Notebook.open(makeDocsMemory(), SESSION_REF)
  await bookEnvelope.change(data => {
    data.receipt = {
      id: 'rcpt-env-2',
      state: 'accepted',
      action: 'send',
      turn: 'uuid-live-turn',
      draft: { text: 'Please check the build', note: '' },
      previousTurns: ['turn-0'],
    }
  })
  const envelopedText = formatMessageEnvelope({
    header: { kind: 'cordisx-user', source: { surface: 'web' } },
    context: 'Attached workspace context',
    body: 'Please check the build',
  })
  const envProjection = makeProjection([
    { id: 'turn-0', state: 'completed', items: [{ id: 'u0', kind: 'user-message', text: 'prev' }] },
    {
      id: 'turn-129900',
      state: 'in-progress',
      items: [
        { id: 'u1', kind: 'user-message', text: envelopedText },
        { id: 'a1', kind: 'assistant-message', text: 'Checking now.' },
      ],
    },
  ], { historySource: 'raw-transcript' })
  assert.equal(findReconciledPlainSendTurn(envProjection, bookEnvelope.data.receipt)?.id, 'turn-129900')
  await observe(bookEnvelope, envProjection)
  assert.equal(bookEnvelope.data.receipt, null)

  // 2. Note-only draft (empty text) with synthetic raw-transcript turn ID.
  const bookNote = await Notebook.open(makeDocsMemory(), SESSION_REF)
  await bookNote.change(data => {
    data.receipt = {
      id: 'rcpt-note-only',
      state: 'accepted',
      action: 'send',
      turn: 'uuid-note-turn',
      draft: { text: '', note: 'Review this attachment', noteLabel: 'Annotation' },
      previousTurns: ['turn-0'],
    }
  })
  await observe(
    bookNote,
    makeProjection([
      { id: 'turn-0', state: 'completed', items: [{ id: 'u0', kind: 'user-message', text: 'prev' }] },
      {
        id: 'turn-130500',
        state: 'in-progress',
        items: [{ id: 'u-note', kind: 'user-message', text: '[Annotation]\nReview this attachment' }],
      },
    ], { historySource: 'raw-transcript' }),
  )
  assert.equal(bookNote.data.receipt, null)

  // 3. dispatch() persists inputId from inputReceipt on plain-text send; observe() matches uniquely even if turnId & prompt differ.
  const bookInputId = await Notebook.open(makeDocsMemory(), SESSION_REF)
  await dispatch(
    {
      turns: {
        async submit() {
          return {
            ok: true,
            value: {
              session: SESSION_REF,
              turnId: 'uuid-turn-exact',
              inputReceipt: {
                contract: 'cordisx.platform-input-receipt/v1',
                schemaVersion: 1,
                status: 'accepted',
                action: 'submit',
                session: SESSION_REF,
                turnId: 'uuid-turn-exact',
                inputId: 'inp-plain-1',
              },
            },
          }
        },
      },
    },
    bookInputId,
    makeProjection([{ id: 'turn-0', state: 'completed', items: [{ id: 'u0', kind: 'user-message', text: 'old' }] }]),
    { text: 'send me', note: '' },
    'send',
  )
  assert.equal(bookInputId.data.receipt?.inputId, 'inp-plain-1')

  // Duplicate inputId across two turns must NOT reconcile.
  const dupProjection = makeProjection([
    {
      id: 'turn-a',
      state: 'in-progress',
      items: [{
        id: 'ua',
        kind: 'user-message',
        text: 'rewritten A',
        inputAssociation: {
          contract: 'cordisx.platform-history-input-association/v1',
          schemaVersion: 1,
          inputId: 'inp-plain-1',
        },
      }],
    },
    {
      id: 'turn-b',
      state: 'in-progress',
      items: [{
        id: 'ub',
        kind: 'user-message',
        text: 'rewritten B',
        inputAssociation: {
          contract: 'cordisx.platform-history-input-association/v1',
          schemaVersion: 1,
          inputId: 'inp-plain-1',
        },
      }],
    },
  ])
  await observe(bookInputId, dupProjection)
  assert.equal(bookInputId.data.receipt?.state, 'accepted')

  // Unique inputId match clears the accepted plain-text send receipt cleanly.
  await observe(
    bookInputId,
    makeProjection([
      {
        id: 'turn-synthetic-99',
        state: 'in-progress',
        items: [{
          id: 'u-assoc',
          kind: 'user-message',
          text: 'rewritten by runtime with attachment refs',
          inputAssociation: {
            contract: 'cordisx.platform-history-input-association/v1',
            schemaVersion: 1,
            inputId: 'inp-plain-1',
          },
        }],
      },
    ]),
  )
  assert.equal(bookInputId.data.receipt, null)
})

test('useLiveSessionStream clears plain accepted send receipt on exact matching turnId even when tasks.read fails with adapter-unavailable', async () => {
  const harness = await createHookHarness()
  const { streamMod, runtime, cleanup } = harness
  try {
    const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
    await book.change(data => {
      data.receipt = {
        id: 'rcpt-stream-plain',
        state: 'accepted',
        action: 'send',
        turn: 'turn-live-42',
        draft: { text: 'Explain this diff', note: '' },
        previousTurns: ['turn-0'],
      }
    })
    const actionsRef = { current: new SessionActions() }
    const aliveRef = { current: true }
    const gate = createProjectedReadGate(() => undefined)
    let chat = makeProjection([{ id: 'turn-0', state: 'completed', items: [] }])
    let readCalls = 0
    let syncCalls = 0
    let listener

    const platform = {
      tasks: {
        async subscribe(_req, cb) {
          listener = cb
          return { ok: true, value: { unsubscribe() {} } }
        },
        async read() {
          readCalls += 1
          return { ok: false, error: { code: 'adapter-unavailable', message: 'busy' } }
        },
      },
    }

    const renderHook = () =>
      runtime.render(() =>
        streamMod.useLiveSessionStream({
          platform,
          target: SESSION_REF,
          book,
          chat,
          actionsRef,
          aliveRef,
          beginReadTicket: () => gate.beginRead(),
          acceptRead: (proj, ticket) =>
            gate.accept(proj, ticket, accepted => {
              chat = accepted
            }),
          sync: () => {
            syncCalls += 1
          },
        })
      )

    runtime.setOnStateChange(() => renderHook())
    renderHook()
    await flushMicrotasks()

    // Non-matching turnId does NOT clear the receipt.
    listener({
      kind: 'turn',
      providerId: SESSION_REF.providerId,
      sessionId: SESSION_REF.remoteSessionId,
      turnId: 'turn-other',
      status: 'running',
      ts: 1000,
    })
    await flushMicrotasks()
    assert.equal(book.data.receipt?.id, 'rcpt-stream-plain')

    // Exact matching turnId clears the plain accepted send receipt with zero extra tasks.read calls.
    listener({
      kind: 'item',
      providerId: SESSION_REF.providerId,
      sessionId: SESSION_REF.remoteSessionId,
      turnId: 'turn-live-42',
      itemId: 'asst-1',
      itemType: 'message',
      role: 'assistant',
      status: 'completed',
      text: 'Partial answer before continuing...',
      ts: 1050,
    })
    await flushMicrotasks()
    assert.equal(book.data.receipt, null)
    assert.equal(readCalls, 0)
    assert.ok(syncCalls >= 1)

    // Safety: dispatching, steer, and withFiles receipts MUST NOT be cleared by stream events.
    for (
      const unsafeReceipt of [
        {
          id: 'rcpt-dispatching',
          state: 'dispatching',
          action: 'send',
          turn: 'turn-unsafe-1',
          draft: { text: 'x', note: '' },
        },
        {
          id: 'rcpt-steer',
          state: 'accepted',
          action: 'steer',
          turn: 'turn-unsafe-2',
          draft: { text: 'x', note: '' },
        },
        {
          id: 'rcpt-files',
          state: 'accepted',
          action: 'send',
          turn: 'turn-unsafe-3',
          withFiles: true,
          session: SESSION_REF,
          draft: { text: '', note: '' },
        },
      ]
    ) {
      await book.change(data => {
        data.receipt = unsafeReceipt
      })
      listener({
        kind: 'turn',
        providerId: SESSION_REF.providerId,
        sessionId: SESSION_REF.remoteSessionId,
        turnId: unsafeReceipt.turn,
        status: 'running',
        ts: 2000,
      })
      await flushMicrotasks()
      assert.equal(book.data.receipt?.id, unsafeReceipt.id, `must keep ${unsafeReceipt.id}`)
    }
  } finally {
    cleanup()
  }
})

test('useChatHistoryNotices suppresses stalled plain-send warning while live stream shows the turn, and re-arms once stream stops', async () => {
  const prevSetTimeout = globalThis.setTimeout
  const prevClearTimeout = globalThis.clearTimeout
  const timers = new Map()
  let nextTimerId = 1
  globalThis.setTimeout = (fn, ms) => {
    const id = nextTimerId++
    timers.set(id, { fn, ms })
    return id
  }
  globalThis.clearTimeout = id => {
    timers.delete(id)
  }

  const harness = await createHookHarness()
  const { noticesMod, runtime, cleanup } = harness
  try {
    const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
    await book.change(data => {
      data.receipt = {
        id: 'rcpt-plain-stream',
        state: 'accepted',
        action: 'send',
        turn: 'turn-real-uuid',
        draft: { text: 'Hello', note: '' },
        previousTurns: ['turn-0'],
      }
    })
    const baseChat = makeProjection([{ id: 'turn-0', state: 'completed', items: [] }])
    const streamingChat = makeProjection([
      { id: 'turn-0', state: 'completed', items: [] },
      {
        id: 'stream-turn:sess:123',
        state: 'in-progress',
        items: [{ id: 'a1', kind: 'assistant-message', text: 'Working on it.' }],
      },
    ])
    let streamActive = true
    let notices = []
    const renderHook = () => {
      notices = runtime.render(() =>
        noticesMod.useChatHistoryNotices({
          t: tZh,
          book,
          chat: baseChat,
          displayedChat: streamingChat,
          streamActive,
          error: '',
          unsupportedQuestion: false,
          hasMemoryFiles: false,
          busy: false,
          work: async fn => await fn(),
          read: async () => baseChat,
          live: () => true,
          onDismissError: () => {},
        })
      )
    }
    runtime.setOnStateChange(() => renderHook())
    renderHook()
    assert.equal(timers.size, 0, 'stalled timer must not arm while stream actively shows the new turn')
    assert.equal(notices.length, 0)

    // Once stream goes silent, the recovery timer arms so the user is never stuck without controls.
    streamActive = false
    renderHook()
    assert.equal(timers.size, 1)
    const [timerEntry] = [...timers.values()]
    assert.equal(timerEntry.ms, noticesMod.STALLED_ACCEPTED_RECEIPT_MS)
    timerEntry.fn()
    renderHook()
    assert.equal(notices.length, 1)
    assert.equal(notices[0].id, 'receipt:rcpt-plain-stream')
    assert.equal(notices[0].message, tZh('accepted'))
  } finally {
    cleanup()
    globalThis.setTimeout = prevSetTimeout
    globalThis.clearTimeout = prevClearTimeout
  }
})

test('useChatHistoryNotices hides uncertain dispatching banner when suppressDispatchingReceiptNotice is true and shows it for orphan receipts', async () => {
  const harness = await createHookHarness()
  const { noticesMod, runtime, cleanup } = harness
  try {
    const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
    await book.change(data => {
      data.receipt = {
        id: 'rcpt-dispatching-live',
        state: 'dispatching',
        action: 'send',
        turn: '',
        draft: { text: 'Hello', note: '' },
      }
    })
    const baseChat = makeProjection([{ id: 'turn-0', state: 'completed', items: [] }])
    const render = suppressDispatchingReceiptNotice =>
      runtime.render(() =>
        noticesMod.useChatHistoryNotices({
          t: tZh,
          book,
          chat: baseChat,
          displayedChat: baseChat,
          streamActive: false,
          error: '',
          unsupportedQuestion: false,
          hasMemoryFiles: false,
          suppressDispatchingReceiptNotice,
          busy: false,
          work: async fn => await fn(),
          read: async () => baseChat,
          live: () => true,
          onDismissError: () => {},
        })
      )

    assert.equal(render(true).length, 0)
    const orphanNotices = render(false)
    assert.equal(orphanNotices.length, 1)
    assert.equal(orphanNotices[0].id, 'receipt:rcpt-dispatching-live')
    assert.equal(orphanNotices[0].message, tZh('uncertain'))
  } finally {
    cleanup()
  }
})
