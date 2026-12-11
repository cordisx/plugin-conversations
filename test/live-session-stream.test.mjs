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
const { resolveActivityProjection } = await import('../src/history-activity.ts')
const { parseToolActivityDisplay } = await import('../src/tool-activity-format.ts')
const { resolveSessionIndicatorTone } = await import('../src/session-status.ts')
const { areSessionListsEquivalent } = await import('../src/session-cache.ts')
const {
  ACTIVE_TURN_POLL_MS,
  IDLE_POLL_MS,
} = await import('../src/live-session-poll.ts')
const {
  applySessionStatusEventToList,
  applyStreamEventToProjection,
  getPlatformTasksSubscribe,
  isTerminalTurnStatus,
  streamScrollSignature,
} = await import('../src/live-session-stream.ts')

const zh = messages(0)
const tZh = key => zh[key] ?? key
const REF_A = { providerId: 'codex', remoteSessionId: 'sess-stream-a' }
const REF_B = { providerId: 'claude', remoteSessionId: 'sess-stream-b' }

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

function makeSummary(ref, extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref,
    hostId: 'codex-local',
    model: { providerId: ref.providerId, modelId: 'gpt-5-codex' },
    cwd: '/workspace',
    title: `Session ${ref.remoteSessionId}`,
    state: 'active',
    updatedAt: '2026-12-09T12:00:00.000Z',
    ...extra,
  }
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 10))
}

async function loadStreamAndPollHooks() {
  const runtimeKey = `__cxStreamHookRuntime_${Math.random().toString(36).slice(2)}`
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

test('applyStreamEventToProjection accumulates text, reasoning, tool-input, and tool-output deltas before and after snapshot', () => {
  let proj = applyStreamEventToProjection(undefined, {
    kind: 'delta',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-1',
    itemId: 'reason-1',
    channel: 'reasoning',
    delta: 'Inspecting ',
    ts: 1000,
  })
  assert.ok(proj)
  assert.equal(proj.turns[0].id, 'turn-1')
  assert.equal(proj.turns[0].state, 'in-progress')
  assert.equal(proj.turns[0].items[0].kind, 'reasoning')
  assert.equal(proj.turns[0].items[0].streaming, true)
  assert.equal(proj.turns[0].items[0].status, 'in-progress')

  proj = applyStreamEventToProjection(proj, {
    kind: 'delta',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-1',
    itemId: 'reason-1',
    channel: 'reasoning',
    delta: 'workspace files',
    ts: 1010,
  })
  assert.equal(proj.turns[0].items[0].text, 'Inspecting workspace files')

  proj = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-1',
    itemId: 'tool-1',
    itemType: 'tool',
    status: 'in-progress',
    toolName: 'exec_command',
    ts: 1020,
  })
  for (
    const [channel, delta, ts] of [
      ['tool-input', '{"cmd":"ls ', 1030],
      ['tool-input', '-la"}', 1040],
      ['tool-output', 'package.json\n', 1050],
      ['tool-output', 'src/', 1060],
    ]
  ) {
    proj = applyStreamEventToProjection(proj, {
      kind: 'delta',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-1',
      itemId: 'tool-1',
      channel,
      delta,
      ts,
    })
  }

  const toolItem = proj.turns[0].items[1]
  assert.equal(toolItem.kind, 'tool')
  assert.equal(toolItem.toolName, 'exec_command')
  assert.equal(toolItem.input, '{"cmd":"ls -la"}')
  assert.equal(toolItem.output, 'package.json\nsrc/')
  const resolvedTool = resolveActivityProjection(toolItem, proj.turns[0].state, true)
  assert.equal(resolvedTool.source, 'contract-v1')
  assert.equal(resolvedTool.name, 'exec_command')
  assert.equal(resolvedTool.state, 'in-progress')
  const parsedTool = parseToolActivityDisplay(toolItem, resolvedTool)
  assert.equal(parsedTool.commandLine, 'ls -la')
  assert.equal(parsedTool.outputText, 'package.json\nsrc/')

  proj = applyStreamEventToProjection(proj, {
    kind: 'delta',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-1',
    itemId: 'msg-1',
    channel: 'text',
    delta: 'Hello',
    ts: 1070,
  })
  const sig1 = streamScrollSignature(proj)
  proj = applyStreamEventToProjection(proj, {
    kind: 'delta',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-1',
    itemId: 'msg-1',
    channel: 'text',
    delta: ', world!',
    ts: 1080,
  })
  assert.notEqual(sig1, streamScrollSignature(proj))
  assert.equal(proj.turns[0].items[2].kind, 'assistant-message')
  assert.equal(proj.turns[0].items[2].text, 'Hello, world!')
  assert.equal(proj.turns[0].items[2].streaming, true)

  const untouched = applyStreamEventToProjection(proj, {
    kind: 'delta',
    providerId: REF_B.providerId,
    sessionId: REF_B.remoteSessionId,
    turnId: 'turn-other',
    channel: 'text',
    delta: 'WRONG SESSION',
    ts: 1090,
  })
  assert.equal(untouched, proj)
})

test('applyStreamEventToProjection handles item lifecycle (in-progress -> completed / failed) and authoritative snapshot replacement', () => {
  let proj = makeProjection([
    { id: 'turn-1', state: 'in-progress', items: [{ id: 'u1', kind: 'user-message', text: 'Run checks' }] },
  ])

  proj = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-1',
    itemId: 'tool-a',
    itemType: 'tool',
    status: 'in-progress',
    toolName: 'bash',
    text: '{"cmd":"npm test"}',
    ts: 2000,
  })
  assert.equal(proj.turns[0].items[1].status, 'in-progress')
  assert.equal(proj.turns[0].items[1].streaming, true)

  proj = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-1',
    itemId: 'tool-a',
    itemType: 'tool',
    status: 'completed',
    toolName: 'bash',
    text: '{"cmd":"npm test"}\n\noutput:\nPASS',
    ts: 2050,
  })
  assert.equal(proj.turns[0].items[1].status, 'completed')
  assert.equal(proj.turns[0].items[1].streaming, false)
  assert.equal(proj.turns[0].items[1].activity.state, 'completed')

  proj = applyStreamEventToProjection(proj, {
    kind: 'item',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    turnId: 'turn-1',
    itemId: 'tool-b',
    itemType: 'tool',
    status: 'failed',
    toolName: 'lint',
    text: 'exit code 1',
    ts: 2080,
  })
  assert.equal(proj.turns[0].items[2].status, 'failed')
  assert.equal(proj.turns[0].items[2].activity.state, 'failed')

  const authoritative = makeProjection([
    {
      id: 'turn-1',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'Run checks' },
        { id: 'a1', kind: 'assistant-message', text: 'All authoritative details' },
      ],
    },
  ])
  assert.equal(
    applyStreamEventToProjection(proj, {
      kind: 'snapshot',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      chat: authoritative,
      ts: 2100,
    }),
    authoritative,
  )
  assert.equal(isTerminalTurnStatus('running'), false)
  assert.equal(isTerminalTurnStatus('awaiting-approval'), false)
  assert.equal(isTerminalTurnStatus('completed'), true)
  assert.equal(isTerminalTurnStatus('interrupted'), true)
  assert.equal(isTerminalTurnStatus('failed'), true)
  assert.equal(isTerminalTurnStatus('idle'), true)
})

test('useLiveSessionTurnWithStream suppresses polling while events actively flow, reconciles ONCE on terminal turn, refreshes on resync, and cleans up', async () => {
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
          { id: 'u0', kind: 'user-message', text: 'Earlier prompt' },
          { id: 'a0', kind: 'assistant-message', text: 'Earlier reply' },
        ],
      },
    ])
    const authoritativeAfterTurn = makeProjection([
      ...chat.turns,
      {
        id: 'turn-1',
        state: 'completed',
        items: [
          { id: 'u1', kind: 'user-message', text: 'Stream me a reply' },
          { id: 'a1', kind: 'assistant-message', text: 'Final authoritative reply' },
        ],
      },
    ])
    const authoritativeAfterResync = makeProjection([
      ...authoritativeAfterTurn.turns,
      {
        id: 'turn-2',
        state: 'completed',
        items: [
          { id: 'u2', kind: 'user-message', text: 'After reconnect' },
          { id: 'a2', kind: 'assistant-message', text: 'Synced after gap' },
        ],
      },
    ])

    let readIfAuthorizedCalls = 0
    let readCalls = 0
    let subscribeCalls = 0
    let unsubscribeCalls = 0
    let lastSubscribeRequest
    let streamListener
    const platform = {
      tasks: {
        async subscribe(request, listener) {
          subscribeCalls += 1
          lastSubscribeRequest = request
          streamListener = listener
          return {
            ok: true,
            value: {
              unsubscribe() {
                unsubscribeCalls += 1
              },
            },
          }
        },
        async readIfAuthorized() {
          readIfAuthorizedCalls += 1
          return { ok: true, value: chat }
        },
        async read() {
          readCalls += 1
          return { ok: true, value: readCalls === 1 ? authoritativeAfterTurn : authoritativeAfterResync }
        },
      },
    }

    let target = REF_A
    let hookResult
    const renderHook = () => {
      hookResult = runtime.render(() =>
        streamMod.useLiveSessionTurnWithStream({
          t: tZh,
          platform,
          target,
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

    assert.equal(subscribeCalls, 1)
    assert.deepEqual(lastSubscribeRequest, {
      kind: 'session',
      session: { providerId: REF_A.providerId, sessionId: REF_A.remoteSessionId },
    })
    assert.equal(hookResult.streamConnected, true)
    assert.equal(hookResult.streamActive, false)
    assert.deepEqual(
      env.intervalDelays(),
      [IDLE_POLL_MS],
      'silent WS handshake on idle session must keep slow idle background poll armed',
    )

    hookResult.markSubmittedTurn({
      mode: 'send',
      turnId: 'turn-1',
      draft: { text: 'Stream me a reply', note: '' },
      baselineTurnCount: 1,
    })
    renderHook()

    streamListener({
      kind: 'turn',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-1',
      status: 'running',
      ts: 3000,
    })
    streamListener({
      kind: 'delta',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-1',
      itemId: 'a1',
      channel: 'text',
      delta: 'Streaming ',
      ts: 3010,
    })
    streamListener({
      kind: 'delta',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-1',
      itemId: 'a1',
      channel: 'text',
      delta: 'live!',
      ts: 3020,
    })
    renderHook()

    assert.equal(hookResult.streamActive, true)
    assert.equal(env.activeIntervalCount(), 0, 'actively flowing WS stream must suppress repetitive poll timers')
    await env.fireIntervals()
    await env.fireIntervals()
    assert.equal(readIfAuthorizedCalls, 0)
    assert.equal(readCalls, 0)
    assert.equal(hookResult.displayedChat.turns[1].items[0].kind, 'user-message')
    assert.equal(hookResult.displayedChat.turns[1].items[1].text, 'Streaming live!')

    streamListener({
      kind: 'turn',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-1',
      status: 'completed',
      ts: 3050,
    })
    streamListener({
      kind: 'turn',
      providerId: REF_A.providerId,
      sessionId: REF_A.remoteSessionId,
      turnId: 'turn-1',
      status: 'idle',
      ts: 3051,
    })
    await flushMicrotasks()
    renderHook()

    assert.equal(readCalls, 1, 'terminal turn transition must trigger exactly ONE authoritative tasks.read')
    assert.equal(hookResult.displayedChat.turns[1].items[1].text, 'Final authoritative reply')

    streamListener({ kind: 'resync', reason: 'reconnected', ts: 3100 })
    await flushMicrotasks()
    renderHook()
    assert.equal(readCalls, 2)
    assert.equal(hookResult.displayedChat.turns[2].items[1].text, 'Synced after gap')

    target = REF_B
    chat = makeProjection([], REF_B)
    renderHook()
    await flushMicrotasks()
    assert.equal(unsubscribeCalls, 1)
    assert.equal(subscribeCalls, 2)
    assert.deepEqual(lastSubscribeRequest, {
      kind: 'session',
      session: { providerId: REF_B.providerId, sessionId: REF_B.remoteSessionId },
    })

    runtime.unmount()
    assert.equal(unsubscribeCalls, 2)
    assert.deepEqual(errors, [])
  } finally {
    cleanupGlobal()
    env.restore()
  }
})

test('gracefully falls back to useLiveSessionPoll when subscribe is absent (older Host), returns ok:false, or disconnects', async () => {
  const runFallbackCase = async (makePlatform, onReady) => {
    const env = createFakeEnvironment('visible')
    const { streamMod, runtime, cleanupGlobal } = await loadStreamAndPollHooks()
    try {
      const book = await Notebook.open(makeDocsMemory(), REF_A)
      const actionsRef = { current: new SessionActions() }
      const aliveRef = { current: true }
      const gate = createProjectedReadGate(() => undefined)
      const errors = []
      let chat = makeProjection([
        { id: 't1', state: 'in-progress', items: [{ id: 'u1', kind: 'user-message', text: 'Fallback prompt' }] },
      ])
      const ctx = makePlatform(() => chat)
      let hookResult
      const renderHook = () => {
        hookResult = runtime.render(() =>
          streamMod.useLiveSessionTurnWithStream({
            t: tZh,
            platform: ctx.platform,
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
      await onReady({ env, ctx, renderHook, getResult: () => hookResult, errors })
      assert.deepEqual(errors, [])
    } finally {
      cleanupGlobal()
      env.restore()
    }
  }

  // Case 1: older Host without subscribe
  await runFallbackCase(
    getChat => {
      let pollReads = 0
      const platform = {
        tasks: {
          async readIfAuthorized() {
            pollReads += 1
            return {
              ok: true,
              value: makeProjection([
                {
                  id: 't1',
                  state: 'completed',
                  items: [
                    { id: 'u1', kind: 'user-message', text: 'Fallback prompt' },
                    { id: 'a1', kind: 'assistant-message', text: 'Polled cleanly on older Host' },
                  ],
                },
              ]),
            }
          },
          async read() {
            return { ok: true, value: getChat() }
          },
        },
      }
      assert.equal(getPlatformTasksSubscribe(platform), undefined)
      return { platform, getPollReads: () => pollReads }
    },
    async ({ env, ctx, renderHook, getResult }) => {
      assert.equal(getResult().streamConnected, false)
      assert.equal(env.activeIntervalCount(), 1)
      await env.fireIntervals()
      renderHook()
      assert.equal(ctx.getPollReads(), 1)
      assert.equal(getResult().displayedChat.turns[0].items[1].text, 'Polled cleanly on older Host')
    },
  )

  // Case 2: subscribe returns { ok: false }
  await runFallbackCase(
    getChat => {
      let pollReads = 0
      return {
        platform: {
          tasks: {
            async subscribe() {
              return { ok: false, error: { code: 'adapter-unavailable', message: 'ws unavailable' } }
            },
            async readIfAuthorized() {
              pollReads += 1
              return { ok: true, value: getChat() }
            },
            async read() {
              return { ok: true, value: getChat() }
            },
          },
        },
        getPollReads: () => pollReads,
      }
    },
    async ({ env, ctx, getResult }) => {
      assert.equal(getResult().streamConnected, false)
      assert.equal(env.activeIntervalCount(), 1)
      await env.fireIntervals()
      assert.equal(ctx.getPollReads(), 1)
    },
  )

  // Case 3: active stream suppresses polling; disconnect flips to silent polling fallback; resync recovery suppresses polling again
  await runFallbackCase(
    getChat => {
      let listener
      return {
        platform: {
          tasks: {
            async subscribe(_req, fn) {
              listener = fn
              return { ok: true, value: { unsubscribe() {} } }
            },
            async readIfAuthorized() {
              return { ok: true, value: getChat() }
            },
            async read() {
              return { ok: true, value: getChat() }
            },
          },
        },
        emit: ev => listener(ev),
      }
    },
    async ({ env, ctx, renderHook, getResult }) => {
      assert.equal(getResult().streamConnected, true)
      assert.equal(getResult().streamActive, false)
      assert.deepEqual(env.intervalDelays(), [ACTIVE_TURN_POLL_MS])
      ctx.emit({
        kind: 'delta',
        providerId: REF_A.providerId,
        sessionId: REF_A.remoteSessionId,
        turnId: 't1',
        itemId: 'a1',
        channel: 'text',
        delta: 'live chunk',
        ts: 4900,
      })
      renderHook()
      assert.equal(getResult().streamActive, true)
      assert.equal(env.activeIntervalCount(), 0)
      ctx.emit({ kind: 'disconnected' })
      renderHook()
      assert.equal(getResult().streamConnected, false)
      assert.equal(getResult().streamActive, false)
      assert.equal(env.activeIntervalCount(), 1)
      ctx.emit({ kind: 'resync', reason: 'reconnected', ts: 5000 })
      await flushMicrotasks()
      renderHook()
      assert.equal(getResult().streamConnected, true)
      assert.equal(getResult().streamActive, true)
      assert.equal(env.activeIntervalCount(), 0)
    },
  )
})

test('live sidebar session-status subscription updates running/awaiting-approval/error/idle dots in real time', async () => {
  const archivedRef = { providerId: 'codex', remoteSessionId: 'sess-archived' }
  const initialSessions = [makeSummary(REF_A), makeSummary(REF_B), makeSummary(archivedRef, { state: 'archived' })]

  const runningList = applySessionStatusEventToList(initialSessions, {
    kind: 'session-status',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    status: 'running',
    updatedAt: Date.parse('2026-12-09T12:01:00.000Z'),
  })
  assert.equal(resolveSessionIndicatorTone(runningList[0]), 'running')
  assert.equal(areSessionListsEquivalent(initialSessions, runningList), false)

  const waitingList = applySessionStatusEventToList(runningList, {
    kind: 'session-status',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    status: 'awaiting-approval',
    updatedAt: Date.parse('2026-12-09T12:02:00.000Z'),
  })
  assert.equal(resolveSessionIndicatorTone(waitingList[0]), 'waiting')

  const errorList = applySessionStatusEventToList(waitingList, {
    kind: 'session-status',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    status: 'error',
    updatedAt: Date.parse('2026-12-09T12:03:00.000Z'),
  })
  assert.equal(resolveSessionIndicatorTone(errorList[0]), 'error')

  const idleList = applySessionStatusEventToList(errorList, {
    kind: 'session-status',
    providerId: REF_A.providerId,
    sessionId: REF_A.remoteSessionId,
    status: 'idle',
    updatedAt: Date.parse('2026-12-09T12:04:00.000Z'),
  })
  assert.equal(resolveSessionIndicatorTone(idleList[0]), 'idle')
  assert.equal(
    applySessionStatusEventToList(idleList, {
      kind: 'session-status',
      providerId: archivedRef.providerId,
      sessionId: archivedRef.remoteSessionId,
      status: 'running',
      updatedAt: Date.parse('2026-12-09T12:05:00.000Z'),
    }),
    idleList,
  )

  const { streamMod, runtime, cleanupGlobal } = await loadStreamAndPollHooks()
  try {
    let sessions = [...initialSessions]
    const sessionsRef = { current: sessions }
    const liveRef = { current: true }
    let statusListener
    let statusSubRequest
    let unsubscribed = 0
    const platform = {
      tasks: {
        async subscribe(request, listener) {
          statusSubRequest = request
          statusListener = listener
          return {
            ok: true,
            value: {
              unsubscribe() {
                unsubscribed += 1
              },
            },
          }
        },
      },
    }

    let hookResult
    const renderHook = () => {
      hookResult = runtime.render(() =>
        streamMod.useLiveSidebarStatusStream({
          platform,
          liveRef,
          setSessions: updater => {
            sessions = typeof updater === 'function' ? updater(sessions) : updater
          },
          sessionsRef,
        })
      )
    }
    runtime.setOnStateChange(() => renderHook())
    renderHook()
    await flushMicrotasks()
    renderHook()

    assert.deepEqual(statusSubRequest, { kind: 'status' })
    assert.equal(hookResult.statusStreamConnected, true)

    statusListener({
      kind: 'session-status',
      providerId: REF_B.providerId,
      sessionId: REF_B.remoteSessionId,
      status: 'running',
      updatedAt: Date.parse('2026-12-09T12:10:00.000Z'),
    })
    assert.equal(resolveSessionIndicatorTone(sessions[1]), 'running')
    assert.equal(resolveSessionIndicatorTone(sessionsRef.current[1]), 'running')

    statusListener({
      kind: 'session-status',
      providerId: REF_B.providerId,
      sessionId: REF_B.remoteSessionId,
      status: 'awaiting-approval',
      updatedAt: Date.parse('2026-12-09T12:11:00.000Z'),
    })
    assert.equal(resolveSessionIndicatorTone(sessions[1]), 'waiting')

    statusListener({
      kind: 'session-status',
      providerId: REF_B.providerId,
      sessionId: REF_B.remoteSessionId,
      status: 'idle',
      updatedAt: Date.parse('2026-12-09T12:12:00.000Z'),
    })
    assert.equal(resolveSessionIndicatorTone(sessions[1]), 'idle')

    runtime.unmount()
    assert.equal(unsubscribed, 1)
  } finally {
    cleanupGlobal()
  }
})

test('source wiring stays calm with zero noisy WebSocket banners and clean hook integration', async () => {
  const [chatPaneSrc, catalogSrc, streamSrc, reducerSrc, pollSrc, localesSrc] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-overview-catalog.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/live-session-stream.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/live-session-stream-reducer.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/live-session-poll.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/locales.ts', import.meta.url), 'utf8'),
  ])

  assert.match(chatPaneSrc, /useLiveSessionTurnWithStream/)
  assert.match(catalogSrc, /useLiveSidebarStatusStream/)
  assert.match(pollSrc, /streamConnected/)
  for (const src of [chatPaneSrc, catalogSrc, streamSrc, reducerSrc, pollSrc, localesSrc]) {
    assert.doesNotMatch(src, /已连接\s*WebSocket|WebSocket\s*已连接|WebSocket\s+connected/iu)
  }
})
