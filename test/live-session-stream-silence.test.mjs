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
const {
  ACTIVE_TURN_POLL_MS,
  IDLE_POLL_MS,
  isStreamActivelyFlowing,
  STREAM_SILENCE_FALLBACK_MS,
} = await import('../src/live-session-poll.ts')

const zh = messages(0)
const tZh = key => zh[key] ?? key
const REF_A = { providerId: 'aiden', remoteSessionId: 'sess-silence-a' }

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
  const runtimeKey = `__cxStreamSilenceRuntime_${Math.random().toString(36).slice(2)}`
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
    activeIntervalCount: () => intervals.size,
    intervalDelays: () => [...intervals.values()].map(entry => entry.ms),
    async fireIntervals() {
      for (const entry of [...intervals.values()]) entry.fn()
      await flushMicrotasks()
    },
    async setVisibility(state) {
      doc.visibilityState = state
      for (const fn of [...(listeners.get('visibilitychange') ?? [])]) fn()
      await flushMicrotasks()
    },
    restore() {
      globalThis.document = prevDocument
      globalThis.setInterval = prevSetInterval
      globalThis.clearInterval = prevClearInterval
    },
  }
}

test('isStreamActivelyFlowing enforces bounded recency window and rejects bare connection without events', () => {
  assert.equal(isStreamActivelyFlowing({ streamConnected: false, lastStreamEventAt: 1000, now: 1000 }), false)
  assert.equal(isStreamActivelyFlowing({ streamConnected: true, lastStreamEventAt: undefined, now: 1000 }), false)
  assert.equal(isStreamActivelyFlowing({ streamConnected: true, lastStreamEventAt: 0, now: 1000 }), false)
  assert.equal(isStreamActivelyFlowing({ streamConnected: true, lastStreamEventAt: Number.NaN, now: 1000 }), false)
  assert.equal(
    isStreamActivelyFlowing({
      streamConnected: true,
      lastStreamEventAt: 1000,
      now: 1000 + STREAM_SILENCE_FALLBACK_MS - 1,
    }),
    true,
  )
  assert.equal(
    isStreamActivelyFlowing({
      streamConnected: true,
      lastStreamEventAt: 1000,
      now: 1000 + STREAM_SILENCE_FALLBACK_MS,
    }),
    false,
  )
  assert.equal(
    isStreamActivelyFlowing({
      streamConnected: true,
      lastStreamEventAt: 1000,
      now: 1000,
      silenceWindowMs: 0,
    }),
    false,
  )
})

test('WS subscribed with 0 events on running session keeps active 1500ms polling alive and updates state', async () => {
  const env = createFakeEnvironment('visible')
  const { streamMod, runtime, cleanupGlobal } = await loadStreamAndPollHooks()
  try {
    const book = await Notebook.open(makeDocsMemory(), REF_A)
    const actionsRef = { current: new SessionActions() }
    const aliveRef = { current: true }
    const gate = createProjectedReadGate(() => undefined)
    const errors = []

    let chat = makeProjection([
      {
        id: 'ext-turn-1',
        state: 'in-progress',
        items: [
          { id: 'u1', kind: 'user-message', text: 'Running in Codex Desktop' },
          { id: 'a1', kind: 'assistant-message', text: 'const results = await Promise.allSettled([' },
        ],
      },
    ])
    let pollReadCount = 0
    const updatedProjection = makeProjection([
      {
        id: 'ext-turn-1',
        state: 'completed',
        items: [
          { id: 'u1', kind: 'user-message', text: 'Running in Codex Desktop' },
          { id: 'a1', kind: 'assistant-message', text: 'Finished external Desktop response' },
        ],
      },
    ])

    const platform = {
      tasks: {
        async subscribe() {
          // Handshake succeeds, but Host emits 0 realtime events for this external Desktop session.
          return { ok: true, value: { unsubscribe() {} } }
        },
        async readIfAuthorized() {
          return { ok: false, error: { code: 'permission-denied' } }
        },
        async read() {
          pollReadCount += 1
          return { ok: true, value: updatedProjection }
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

    assert.equal(hookResult.streamConnected, true)
    assert.equal(hookResult.streamActive, false)
    assert.deepEqual(
      env.intervalDelays(),
      [ACTIVE_TURN_POLL_MS],
      'silent WS on running session must keep 1500ms active polling running',
    )

    await env.fireIntervals()
    renderHook()

    assert.equal(pollReadCount, 1)
    assert.equal(hookResult.displayedChat.turns[0].state, 'completed')
    assert.equal(hookResult.displayedChat.turns[0].items[1].text, 'Finished external Desktop response')
    assert.deepEqual(env.intervalDelays(), [IDLE_POLL_MS], 'completed turn transitions to slow idle poll')
    assert.deepEqual(errors, [])
  } finally {
    cleanupGlobal()
    env.restore()
  }
})

test('WS subscribed with 0 events on idle session keeps slow idle polling and visibility refresh to detect externally started turns', async () => {
  const env = createFakeEnvironment('visible')
  const { streamMod, runtime, cleanupGlobal } = await loadStreamAndPollHooks()
  try {
    const book = await Notebook.open(makeDocsMemory(), REF_A)
    const actionsRef = { current: new SessionActions() }
    const aliveRef = { current: true }
    const gate = createProjectedReadGate(() => undefined)
    const errors = []

    let chat = makeProjection([
      {
        id: 'turn-0',
        state: 'completed',
        items: [
          { id: 'u0', kind: 'user-message', text: 'Previous completed turn' },
          { id: 'a0', kind: 'assistant-message', text: 'Previous completed answer' },
        ],
      },
    ])
    let readCalls = 0
    const externalTurnStarted = makeProjection([
      ...chat.turns,
      {
        id: 'ext-turn-2',
        state: 'in-progress',
        items: [{ id: 'u2', kind: 'user-message', text: 'Started externally in Codex CLI' }],
      },
    ])
    const externalTurnProgressed = makeProjection([
      ...chat.turns,
      {
        id: 'ext-turn-2',
        state: 'in-progress',
        items: [
          { id: 'u2', kind: 'user-message', text: 'Started externally in Codex CLI' },
          { id: 'a2', kind: 'assistant-message', text: 'Streaming via disk rollout' },
        ],
      },
    ])

    const platform = {
      tasks: {
        async subscribe() {
          return { ok: true, value: { unsubscribe() {} } }
        },
        async readIfAuthorized() {
          readCalls += 1
          return { ok: true, value: readCalls === 1 ? externalTurnStarted : externalTurnProgressed }
        },
        async read() {
          return { ok: true, value: externalTurnProgressed }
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

    assert.equal(hookResult.streamConnected, true)
    assert.equal(hookResult.streamActive, false)
    assert.deepEqual(env.intervalDelays(), [IDLE_POLL_MS])

    // Slow idle poll detects the newly started external turn and speeds up to ACTIVE_TURN_POLL_MS.
    await env.fireIntervals()
    renderHook()
    assert.equal(readCalls, 1)
    assert.equal(hookResult.displayedChat.turns.length, 2)
    assert.equal(hookResult.displayedChat.turns[1].state, 'in-progress')
    assert.deepEqual(env.intervalDelays(), [ACTIVE_TURN_POLL_MS])

    // Regaining tab visibility triggers an immediate refresh.
    await env.setVisibility('hidden')
    await env.setVisibility('visible')
    renderHook()
    assert.equal(readCalls, 2)
    assert.equal(hookResult.displayedChat.turns[1].items[1].text, 'Streaming via disk rollout')
    assert.deepEqual(errors, [])
  } finally {
    cleanupGlobal()
    env.restore()
  }
})

test('active streaming suppresses polling while events flow and automatically resumes polling if stream goes silent while still running', async () => {
  const env = createFakeEnvironment('visible')
  const { streamMod, runtime, cleanupGlobal } = await loadStreamAndPollHooks()
  try {
    const book = await Notebook.open(makeDocsMemory(), REF_A)
    const actionsRef = { current: new SessionActions() }
    const aliveRef = { current: true }
    const gate = createProjectedReadGate(() => undefined)
    const errors = []

    let nowMs = 10_000
    let chat = makeProjection([
      {
        id: 'turn-1',
        state: 'in-progress',
        items: [{ id: 'u1', kind: 'user-message', text: 'Long running turn' }],
      },
    ])
    let streamListener
    let pollReads = 0

    const polledUpdate = makeProjection([
      {
        id: 'turn-1',
        state: 'in-progress',
        items: [
          { id: 'u1', kind: 'user-message', text: 'Long running turn' },
          { id: 'a1', kind: 'assistant-message', text: 'Recovered via silence-fallback poll' },
        ],
      },
    ])

    const platform = {
      tasks: {
        async subscribe(_req, listener) {
          streamListener = listener
          return { ok: true, value: { unsubscribe() {} } }
        },
        async readIfAuthorized() {
          pollReads += 1
          return { ok: true, value: polledUpdate }
        },
        async read() {
          return { ok: true, value: polledUpdate }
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
          streamSilenceFallbackMs: 35,
          now: () => nowMs,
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

    // Before first stream event, polling is active because no events have arrived yet.
    assert.equal(hookResult.streamConnected, true)
    assert.equal(hookResult.streamActive, false)
    assert.deepEqual(env.intervalDelays(), [ACTIVE_TURN_POLL_MS])

    // Real delta arrives -> polling is suppressed immediately.
    streamListener({
      kind: 'delta',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-1',
      itemId: 'a1',
      channel: 'text',
      delta: 'Streaming token...',
      ts: nowMs,
    })
    renderHook()
    assert.equal(hookResult.streamActive, true)
    assert.equal(env.activeIntervalCount(), 0)

    await env.fireIntervals()
    assert.equal(pollReads, 0, 'no poll reads while stream is actively flowing')

    // Stream goes silent past silenceWindowMs while turn is still running -> polling resumes automatically!
    nowMs += 50
    await new Promise(resolve => setTimeout(resolve, 60))
    renderHook()
    assert.equal(hookResult.streamConnected, true)
    assert.equal(hookResult.streamActive, false)
    assert.deepEqual(env.intervalDelays(), [ACTIVE_TURN_POLL_MS])

    await env.fireIntervals()
    renderHook()
    assert.equal(pollReads, 1)
    assert.equal(hookResult.displayedChat.turns[0].items[1].text, 'Recovered via silence-fallback poll')

    // If a new stream event arrives later, polling is suppressed cleanly again.
    nowMs += 10
    streamListener({
      kind: 'delta',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-1',
      itemId: 'a1',
      channel: 'text',
      delta: ' + resumed stream',
      ts: nowMs,
    })
    renderHook()
    assert.equal(hookResult.streamActive, true)
    assert.equal(env.activeIntervalCount(), 0)
    assert.deepEqual(errors, [])
  } finally {
    cleanupGlobal()
    env.restore()
  }
})

test('Host resync event triggers immediate tasks.read refresh without duplicating turns, even if a poll was momentarily in flight', async () => {
  const env = createFakeEnvironment('visible')
  const { streamMod, runtime, cleanupGlobal } = await loadStreamAndPollHooks()
  try {
    const book = await Notebook.open(makeDocsMemory(), REF_A)
    const actionsRef = { current: new SessionActions() }
    const aliveRef = { current: true }
    const gate = createProjectedReadGate(() => undefined)
    const errors = []

    let chat = makeProjection([
      {
        id: 'turn-1',
        state: 'in-progress',
        items: [
          { id: 'u1', kind: 'user-message', text: 'External question' },
          { id: 'a1', kind: 'assistant-message', text: 'Partial answer' },
        ],
      },
    ])
    const resyncedProjection = makeProjection([
      {
        id: 'turn-1',
        state: 'in-progress',
        items: [
          { id: 'u1', kind: 'user-message', text: 'External question' },
          { id: 'a1', kind: 'assistant-message', text: 'Partial answer + fresh resync content' },
        ],
      },
    ])

    let streamListener
    let readCalls = 0
    const platform = {
      tasks: {
        async subscribe(_req, listener) {
          streamListener = listener
          return { ok: true, value: { unsubscribe() {} } }
        },
        async readIfAuthorized() {
          return { ok: true, value: chat }
        },
        async read() {
          readCalls += 1
          return { ok: true, value: resyncedProjection }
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

    // Simulate an overlapping poll occupying SessionActions.refresh when resync arrives.
    let releaseInFlightPoll
    const blocker = actionsRef.current.refresh(
      () =>
        new Promise(resolve => {
          releaseInFlightPoll = resolve
        }),
    )
    assert.ok(blocker)

    // Host emits resync while the poll is still running.
    streamListener({ kind: 'resync', reason: 'snapshot-refresh', ts: 7000 })
    await flushMicrotasks()
    assert.equal(readCalls, 0, 'resync must respect SessionActions serialization while another refresh is in flight')

    // Release the overlapping poll -> resync retry runs cleanly without deadlocking reconcileInFlight.
    releaseInFlightPoll()
    await blocker
    await new Promise(resolve => setTimeout(resolve, 200))
    renderHook()

    assert.equal(readCalls, 1)
    assert.equal(hookResult.displayedChat.turns.length, 1, 'resync must not duplicate turns')
    assert.equal(hookResult.displayedChat.turns[0].items[1].text, 'Partial answer + fresh resync content')
    assert.deepEqual(errors, [])
  } finally {
    cleanupGlobal()
    env.restore()
  }
})
