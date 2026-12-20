import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'
import { makeDocsMemory } from './turn-files-fixtures.mjs'

const { Notebook } = await import('../src/session.ts')
const { SessionActions } = await import('../src/session-actions.ts')
const { createProjectedReadGate } = await import('../src/archived-sessions.ts')
const { messages } = await import('../src/locales.ts')
const { applyStreamEventToProjection } = await import('../src/live-session-stream.ts')
const { reconcileHostTurns } = await import('../src/turn-reconciliation.ts')

const zh = messages(0)
const tZh = key => zh[key] ?? key
const REF_A = { providerId: 'codex', remoteSessionId: 'sess-user-role-a' }

function makeProjection(turns, ref = REF_A) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref,
    hostId: 'codex-local',
    model: { providerId: ref.providerId, modelId: 'gpt-5-codex' },
    cwd: '/workspace',
    state: 'active',
    hasOlderTurns: false,
    turns,
  }
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 10))
}

async function loadStreamAndPollHooks() {
  const runtimeKey = `__cxStreamUserRoleRuntime_${Math.random().toString(36).slice(2)}`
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

  const compileModule = async (relativePath, extraRewrites = {}) => {
    const src = await readFile(new URL(relativePath, import.meta.url), 'utf8')
    let compiled = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText
      .replaceAll("'cordisx/react'", JSON.stringify(fakeReactUrl))
      .replaceAll('"cordisx/react"', JSON.stringify(fakeReactUrl))
    for (const [specifier, replacementUrl] of Object.entries(extraRewrites)) {
      compiled = compiled
        .replaceAll(`'${specifier}'`, JSON.stringify(replacementUrl))
        .replaceAll(`"${specifier}"`, JSON.stringify(replacementUrl))
    }
    compiled = compiled.replace(
      /from '(\.\/[^']+)\.js'/gu,
      (_m, rel) => `from '${new URL(`../src/${rel.slice(2)}.ts`, import.meta.url).href}'`,
    )
    return `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
  }

  const pollUrl = await compileModule('../src/live-session-poll.ts')
  const streamUrl = await compileModule('../src/live-session-stream.ts', { './live-session-poll.js': pollUrl })
  return {
    streamMod: await import(streamUrl),
    runtime,
    cleanupGlobal() {
      runtime.unmount()
      delete globalThis[runtimeKey]
    },
  }
}

function createFakeEnvironment(initialVisibility = 'visible') {
  const prevDocument = globalThis.document
  const prevSetInterval = globalThis.setInterval
  const prevClearInterval = globalThis.clearInterval
  const listeners = new Map()
  const intervals = new Map()
  let nextTimerId = 1

  const doc = {
    visibilityState: initialVisibility,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
  }
  globalThis.document = doc
  globalThis.setInterval = (fn, ms) => {
    const id = nextTimerId++
    intervals.set(id, { fn, ms })
    return id
  }
  globalThis.clearInterval = id => {
    intervals.delete(id)
  }

  return {
    restore() {
      globalThis.document = prevDocument
      globalThis.setInterval = prevSetInterval
      globalThis.clearInterval = prevClearInterval
    },
  }
}

test('applyStreamEventToProjection preserves user-message role on item events, ID swaps, late dedupe, and snapshot reconciliation', () => {
  // 1. Live streamed userMessage item (`role: 'user'`) starts as user-message and stays user-message on itemId swap.
  let proj = applyStreamEventToProjection(undefined, {
    kind: 'turn',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-user-1',
    status: 'running',
    ts: 1000,
  })
  proj = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-user-1',
    itemId: '01a2934e-7777-4000-8000-111122223333',
    itemType: 'message',
    role: 'user',
    status: 'in-progress',
    text: 'Check user bubble role',
    ts: 1010,
  })
  assert.ok(proj)
  assert.equal(proj.turns.length, 1)
  assert.equal(proj.turns[0].items.length, 1)
  assert.equal(proj.turns[0].items[0].kind, 'user-message')
  assert.equal(proj.turns[0].items[0].streaming, true)

  // Swapped response_item ID (`msg_01a2934e-...`) updates in-place and preserves `kind: 'user-message'`.
  proj = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-user-1',
    itemId: 'msg_01a2934e-7777-4000-8000-111122223333',
    itemType: 'message',
    role: 'user',
    status: 'completed',
    text: 'Check user bubble role',
    ts: 1020,
  })
  assert.equal(proj.turns[0].items.length, 1)
  assert.equal(proj.turns[0].items[0].id, 'msg_01a2934e-7777-4000-8000-111122223333')
  assert.equal(proj.turns[0].items[0].kind, 'user-message')
  assert.equal(proj.turns[0].items[0].streaming, false)
  assert.equal(proj.turns[0].items[0].status, 'completed')

  // Same-ID update omitting `role` preserves existing `user-message` kind instead of downgrading.
  proj = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-user-1',
    itemId: 'msg_01a2934e-7777-4000-8000-111122223333',
    itemType: 'message',
    status: 'completed',
    text: 'Check user bubble role',
    ts: 1025,
  })
  assert.equal(proj.turns[0].items[0].kind, 'user-message')

  // Assistant message (both explicit `role: 'assistant'` and omitted `role`) still maps to `assistant-message`.
  proj = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-user-1',
    itemId: 'asst-1',
    itemType: 'message',
    role: 'assistant',
    status: 'completed',
    text: 'Assistant reply',
    ts: 1030,
  })
  proj = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-user-1',
    itemId: 'asst-2',
    itemType: 'message',
    status: 'completed',
    text: 'Follow-up reply',
    ts: 1035,
  })
  assert.equal(proj.turns[0].items[1].kind, 'assistant-message')
  assert.equal(proj.turns[0].items[2].kind, 'assistant-message')

  // Defensive `itemType: 'user-message'` also maps to `user-message`.
  proj = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-user-1',
    itemId: 'u-defensive',
    itemType: 'user-message',
    status: 'completed',
    text: 'Defensive user type',
    ts: 1040,
  })
  assert.equal(proj.turns[0].items[3].kind, 'user-message')

  // Complete turn, then send a late terminal `user-message` item under a different turnId -> no ghost turn.
  proj = applyStreamEventToProjection(proj, {
    kind: 'turn',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-user-1',
    status: 'completed',
    ts: 1050,
  })
  const afterLateUser = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'late-other-turn-id',
    itemId: 'late-user-item',
    itemType: 'message',
    role: 'user',
    status: 'completed',
    text: 'Check user bubble role\r\n',
    ts: 1060,
  })
  assert.equal(afterLateUser?.turns.length, 1)

  // Synthetic stream-turn with `user-message` + `assistant-message` reconciles cleanly with canonical turn.
  let syntheticStream = applyStreamEventToProjection(undefined, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    itemId: '01a2934e-9999',
    itemType: 'message',
    role: 'user',
    status: 'in-progress',
    text: 'Desktop prompt',
    ts: 2000,
  })
  syntheticStream = applyStreamEventToProjection(syntheticStream, {
    kind: 'delta',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    itemId: 'msg_a9',
    channel: 'text',
    delta: 'Desktop reply',
    ts: 2010,
  })
  assert.ok(syntheticStream?.turns[0].id.startsWith('stream-turn:'))
  assert.equal(syntheticStream?.turns[0].items[0].kind, 'user-message')
  assert.equal(syntheticStream?.turns[0].items[1].kind, 'assistant-message')

  const canonicalTurn = {
    id: 'canonical-turn-uuid',
    state: 'completed',
    items: [
      { id: 'u-canon', kind: 'user-message', text: 'Desktop prompt' },
      { id: 'a-canon', kind: 'assistant-message', text: 'Desktop reply' },
    ],
  }
  const reconciled = reconcileHostTurns([syntheticStream.turns[0], canonicalTurn])
  assert.equal(reconciled.length, 1)
  assert.equal(reconciled[0].id, 'canonical-turn-uuid')
  assert.equal(reconciled[0].items[0].kind, 'user-message')
  assert.equal(reconciled[0].items[1].kind, 'assistant-message')

  const canonicalSnapshot = makeProjection([canonicalTurn])
  const afterSnapshot = applyStreamEventToProjection(syntheticStream, {
    kind: 'snapshot',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    chat: canonicalSnapshot,
    ts: 2050,
  })
  assert.equal(afterSnapshot?.turns.length, 1)
  assert.equal(afterSnapshot?.turns[0].items[0].kind, 'user-message')
  assert.equal(afterSnapshot?.turns[0].items[1].kind, 'assistant-message')
})

test('useLiveSessionTurnWithStream renders live external user message as user-message without duplicating on reconcile', async () => {
  const env = createFakeEnvironment('visible')
  const { streamMod, runtime, cleanupGlobal } = await loadStreamAndPollHooks()
  try {
    const book = await Notebook.open(makeDocsMemory(), REF_A)
    const actionsRef = { current: new SessionActions() }
    const aliveRef = { current: true }
    const gate = createProjectedReadGate(() => undefined)
    const errors = []
    let chat = makeProjection([])
    const canonicalProjection = makeProjection([
      {
        id: 'turn-ext-1',
        state: 'completed',
        items: [
          { id: 'msg_01a2934e-ext', kind: 'user-message', text: 'Sent from Desktop' },
          { id: 'a-ext-1', kind: 'assistant-message', text: 'Reply from Desktop turn' },
        ],
      },
    ])

    let streamListener
    const platform = {
      tasks: {
        async subscribe(_request, listener) {
          streamListener = listener
          return { ok: true, value: { unsubscribe() {} } }
        },
        async readIfAuthorized() {
          return { ok: true, value: chat }
        },
        async read() {
          return { ok: true, value: canonicalProjection }
        },
      },
    }

    let hookResult
    const renderHook = () => {
      hookResult = runtime.render(() =>
        streamMod.useLiveSessionTurnWithStream({
          t: tZh,
          platform,
          target: REF_A,
          book,
          chat,
          actionsRef,
          aliveRef,
          beginReadTicket: () => gate.beginRead(),
          acceptRead: (projected, ticket) =>
            gate.accept(projected, ticket, accepted => {
              chat = accepted
            }),
          showError: msg => {
            const resolved = typeof msg === 'function' ? msg(errors.at(-1) ?? '') : msg
            if (resolved) errors.push(resolved)
          },
          sync: () => {},
        })
      )
    }

    runtime.setOnStateChange(() => renderHook())
    renderHook()
    hookResult.markInitialReadOk()
    await flushMicrotasks()
    renderHook()

    streamListener({
      kind: 'turn',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-ext-1',
      status: 'running',
      ts: 4000,
    })
    streamListener({
      kind: 'item',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-ext-1',
      itemId: '01a2934e-ext',
      itemType: 'message',
      role: 'user',
      status: 'in-progress',
      text: 'Sent from Desktop',
      ts: 4010,
    })
    renderHook()

    assert.equal(hookResult.displayedChat.turns.length, 1)
    assert.equal(hookResult.displayedChat.turns[0].items.length, 1)
    assert.equal(hookResult.displayedChat.turns[0].items[0].kind, 'user-message')
    assert.equal(hookResult.displayedChat.turns[0].items[0].text, 'Sent from Desktop')

    streamListener({
      kind: 'item',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-ext-1',
      itemId: 'msg_01a2934e-ext',
      itemType: 'message',
      role: 'user',
      status: 'completed',
      text: 'Sent from Desktop',
      ts: 4020,
    })
    streamListener({
      kind: 'delta',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-ext-1',
      itemId: 'a-ext-1',
      channel: 'text',
      delta: 'Reply from Desktop turn',
      ts: 4030,
    })
    renderHook()

    assert.equal(hookResult.displayedChat.turns[0].items.length, 2)
    assert.equal(hookResult.displayedChat.turns[0].items[0].kind, 'user-message')
    assert.equal(hookResult.displayedChat.turns[0].items[1].kind, 'assistant-message')

    streamListener({
      kind: 'turn',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-ext-1',
      status: 'completed',
      ts: 4040,
    })
    await flushMicrotasks()
    renderHook()

    assert.equal(hookResult.displayedChat.turns.length, 1)
    assert.equal(hookResult.displayedChat.turns[0].items.length, 2)
    assert.equal(hookResult.displayedChat.turns[0].items[0].kind, 'user-message')
    assert.equal(hookResult.displayedChat.turns[0].items[1].kind, 'assistant-message')
    assert.deepEqual(errors, [])
  } finally {
    cleanupGlobal()
    env.restore()
  }
})
