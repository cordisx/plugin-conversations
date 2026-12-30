import './source-imports.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import { makeDocsMemory } from './turn-files-fixtures.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
export const Button = ({ children, variant, presentation, ...rest }) =>
  React.createElement('button', { type: 'button', 'data-variant': variant, 'data-presentation': presentation, ...rest }, children)
export const Icon = ({ name, className, ...rest }) =>
  React.createElement('span', { className, 'data-icon': name, ...rest })
export const StatusBadge = ({ children, tone, ...rest }) =>
  React.createElement('span', { 'data-tone': tone, ...rest }, children)
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content }) =>
  React.createElement('div', null, trigger, open ? content : null)
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const MarkdownEditor = React.forwardRef(({ value, onValueChange, ...rest }, ref) =>
  React.createElement('textarea', { ref, value: value ?? '', onChange: e => onValueChange?.(e.target.value), ...rest })
)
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
  extractSessionStatusFields,
  isSessionProjectionRunning,
  resolveSessionIndicatorTone,
} = await import('../src/session-status.ts')
const {
  createProjectedReadGate,
  patchSessionSummaryList,
  projectionToSummary,
} = await import('../src/archived-sessions.ts')
const { areSessionListsEquivalent } = await import('../src/session-cache.ts')
const { ChatHeader } = await import('../src/chat-header.tsx')
const { ChatComposerPrimaryAction, resolveComposerPrimaryAction } = await import('../src/chat-composer-controls.tsx')
const { ACTIVE_TURN_POLL_MS, IDLE_POLL_MS } = await import('../src/live-session-poll.ts')
const {
  SIDEBAR_CONNECTED_ACTIVE_POLL_MS,
  SIDEBAR_CONNECTED_IDLE_POLL_MS,
  resolveConnectedSidebarPollMs,
  startForegroundSidebarPoll,
} = await import('../src/sidebar-refresh-schedule.ts')
const { Notebook } = await import('../src/session.ts')
const { SessionActions } = await import('../src/session-actions.ts')

const zh = messages(0)
const tZh = key => zh[key] ?? key

const REF = { providerId: 'mesh:yijie-mac:codex', remoteSessionId: 'ext-mesh-session-1' }

function makeRawTranscriptProjection(extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: REF,
    hostId: 'mesh-yijie-mac',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: 'mesh:yijie-mac:codex', modelId: 'gpt-5-codex' },
    cwd: '/Users/yijie/repo',
    title: '远程排查 Mesh 会话状态',
    state: 'active',
    updatedAt: '2026-12-30T14:40:00.000Z',
    historySource: 'raw-transcript',
    turns: [
      {
        id: 'turn-1',
        state: 'completed',
        items: [
          { id: 'u1', kind: 'user-message', text: '帮我检查一下日志' },
          { id: 'a1', kind: 'assistant-message', text: '正在查看最新日志。' },
        ],
      },
    ],
    ...extra,
  }
}

async function loadLivePollWithHookRuntime() {
  const runtimeKey = `__cxUnconnectedLivePollRuntime_${Math.random().toString(36).slice(2)}`
  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || prev.some((v, i) => !Object.is(v, next[i]))

  let cursor = 0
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
          onStateChange()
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
      if (!(idx in slots) || depsChanged(slots[idx].deps, deps)) {
        slots[idx] = { value: factory(), deps }
      }
      return slots[idx].value
    },
    useEffect(effect, deps) {
      const idx = cursor++
      if (!slots[idx] || depsChanged(slots[idx].deps, deps)) {
        pendingEffects.push({ idx, effect, deps })
      }
    },
    render(fn) {
      cursor = 0
      const out = fn()
      while (pendingEffects.length > 0) {
        const next = pendingEffects.shift()
        slots[next.idx]?.cleanup?.()
        slots[next.idx] = { deps: next.deps, cleanup: undefined }
        const cleanup = next.effect()
        slots[next.idx].cleanup = typeof cleanup === 'function' ? cleanup : undefined
      }
      return out
    },
    unmount() {
      for (const slot of slots) slot?.cleanup?.()
      slots.length = 0
      pendingEffects.length = 0
    },
    setOnStateChange(fn) {
      onStateChange = fn
    },
  }

  globalThis[runtimeKey] = runtime
  const raw = await readFile(new URL('../src/live-session-poll.ts', import.meta.url), 'utf8')
  const rewritten = raw
    .replace(
      /import\s+\{[^}]*\}\s+from\s+'cordisx\/react'/u,
      `const { useEffect, useMemo, useRef, useState } = globalThis.${runtimeKey}`,
    )
    .replaceAll("'./", `'${new URL('../src/', import.meta.url).href}`)
    .replaceAll(".js'", ".ts'")
  const js = ts.transpileModule(rewritten, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
  return {
    useLiveSessionTurn: mod.useLiveSessionTurn,
    runtime,
    cleanup() {
      runtime.unmount()
      delete globalThis[runtimeKey]
    },
  }
}

test('resolveSessionIndicatorTone resolves running on raw-transcript with turns.length > 0 and respects waiting priority', () => {
  const baseSummary = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: REF,
    hostId: 'mesh-yijie-mac',
    model: { providerId: 'mesh:yijie-mac:codex', modelId: 'gpt-5-codex' },
    cwd: '/Users/yijie/repo',
    title: '远程会话',
    state: 'active',
    historySource: 'raw-transcript',
  }

  // Running states with turns.length > 0 MUST resolve to 'running', NEVER 'archived'.
  for (const runState of ['running', 'in-progress', 'streaming']) {
    const proj = makeRawTranscriptProjection({ runState })
    assert.equal(resolveSessionIndicatorTone(baseSummary, proj), 'running')
    assert.equal(isSessionProjectionRunning(proj), true)
  }

  const activeTurnProj = makeRawTranscriptProjection({ activeTurn: true })
  assert.equal(resolveSessionIndicatorTone(baseSummary, activeTurnProj), 'running')
  assert.equal(isSessionProjectionRunning(activeTurnProj), true)

  // Waiting / approval MUST take priority over running on raw-transcript with turns.length > 0.
  const waitingProj = makeRawTranscriptProjection({
    runState: 'running',
    activeTurn: true,
    pendingApproval: true,
  })
  assert.equal(resolveSessionIndicatorTone(baseSummary, waitingProj), 'waiting')
  assert.equal(isSessionProjectionRunning(waitingProj), true)

  const awaitingRunStateProj = makeRawTranscriptProjection({
    runState: 'awaiting-approval',
    activeTurn: false,
  })
  assert.equal(resolveSessionIndicatorTone(baseSummary, awaitingRunStateProj), 'waiting')

  const pendingQuestionsProj = makeRawTranscriptProjection({
    runState: 'running',
    pendingQuestions: [
      {
        contract: 'cordisx.platform-question/v1',
        schemaVersion: 1,
        requestKey: 'q-1',
        turnId: 'turn-1',
        blocking: true,
        questions: [{ id: 'a', mode: 'choice', prompt: 'Continue?', choices: ['Yes', 'No'] }],
      },
    ],
  })
  assert.equal(resolveSessionIndicatorTone(baseSummary, pendingQuestionsProj), 'waiting')

  // Error / interrupted / stale lastTurnState semantics.
  assert.equal(
    resolveSessionIndicatorTone(baseSummary, makeRawTranscriptProjection({ runState: 'error' })),
    'error',
  )
  assert.equal(
    resolveSessionIndicatorTone(baseSummary, makeRawTranscriptProjection({ runState: 'failed' })),
    'error',
  )
  assert.equal(
    resolveSessionIndicatorTone(baseSummary, makeRawTranscriptProjection({ runState: 'interrupted' })),
    'interrupted',
  )
  assert.equal(
    resolveSessionIndicatorTone(baseSummary, makeRawTranscriptProjection({ lastTurnState: 'in-progress' })),
    'archived',
    'stale lastTurnState without runState/activeTurn must not stick on running when turns are completed',
  )
  assert.equal(
    resolveSessionIndicatorTone(baseSummary, makeRawTranscriptProjection({ runState: 'idle', activeTurn: false })),
    'archived',
  )
})

test('running -> idle clearing strips stale status fields cleanly and avoids sticky blue dots', () => {
  const runningProj = makeRawTranscriptProjection({
    runState: 'running',
    activeTurn: true,
    updatedAt: '2026-12-30T14:41:00.000Z',
  })
  const runningSummary = projectionToSummary(runningProj)
  assert.equal(runningSummary.runState, 'running')
  assert.equal(runningSummary.activeTurn, true)
  assert.equal(resolveSessionIndicatorTone(runningSummary), 'running')

  // Completed raw-transcript projection explicitly emits runState='idle' and clears active flags.
  const idleProj = makeRawTranscriptProjection({
    runState: 'idle',
    activeTurn: false,
    updatedAt: '2026-12-30T14:42:00.000Z',
  })
  const extractedIdle = extractSessionStatusFields(idleProj)
  assert.equal(extractedIdle.runState, 'idle')
  assert.equal(extractedIdle.activeTurn, false)
  assert.equal(extractedIdle.isRunning, false)
  assert.equal(extractedIdle.running, false)
  assert.equal(extractedIdle.pendingApproval, false)
  assert.equal(extractedIdle.waitingForApproval, false)
  assert.equal(extractedIdle.hasPendingApproval, false)

  const afterIdle = patchSessionSummaryList([runningSummary], projectionToSummary(idleProj), false)
  assert.equal(afterIdle[0].runState, 'idle')
  assert.equal(afterIdle[0].activeTurn, false)
  assert.equal(resolveSessionIndicatorTone(afterIdle[0]), 'archived')

  // Partial status update { activeTurn: false } without runState must strip stale runState='running'.
  const partialClear = patchSessionSummaryList(
    [runningSummary],
    {
      ...runningSummary,
      runState: undefined,
      activeTurn: false,
      isRunning: false,
      running: false,
      updatedAt: '2026-12-30T14:42:30.000Z',
    },
    false,
  )
  assert.equal(partialClear[0].runState, undefined)
  assert.equal(partialClear[0].activeTurn, false)
  assert.equal(partialClear[0].historySource, 'raw-transcript')
  assert.notEqual(resolveSessionIndicatorTone(partialClear[0]), 'running')

  // Partial status update { runState: 'idle' } without activeTurn must strip stale activeTurn/pendingApproval.
  const waitingRow = {
    ...runningSummary,
    runState: 'awaiting-approval',
    activeTurn: true,
    isRunning: true,
    running: true,
    pendingApproval: true,
    waitingForApproval: true,
    hasPendingApproval: true,
  }
  const idleOnlyClear = patchSessionSummaryList(
    [waitingRow],
    {
      contract: waitingRow.contract,
      schemaVersion: waitingRow.schemaVersion,
      ref: waitingRow.ref,
      hostId: waitingRow.hostId,
      model: waitingRow.model,
      cwd: waitingRow.cwd,
      title: waitingRow.title,
      state: 'active',
      runState: 'idle',
      updatedAt: '2026-12-30T14:43:00.000Z',
    },
    false,
  )
  assert.equal(idleOnlyClear[0].runState, 'idle')
  assert.equal(idleOnlyClear[0].activeTurn, undefined)
  assert.equal(idleOnlyClear[0].pendingApproval, undefined)
  assert.equal(idleOnlyClear[0].waitingForApproval, undefined)
  assert.equal(idleOnlyClear[0].hasPendingApproval, undefined)
  assert.equal(idleOnlyClear[0].historySource, 'raw-transcript')
  assert.notEqual(resolveSessionIndicatorTone(idleOnlyClear[0]), 'running')
  assert.notEqual(resolveSessionIndicatorTone(idleOnlyClear[0]), 'waiting')

  // areSessionListsEquivalent must detect changes across every status field.
  assert.equal(
    areSessionListsEquivalent([waitingRow], [{ ...waitingRow, waitingForApproval: false }]),
    false,
  )
  assert.equal(
    areSessionListsEquivalent([runningSummary], [{ ...runningSummary, isRunning: false }]),
    false,
  )
  assert.equal(
    areSessionListsEquivalent([runningSummary], [{ ...runningSummary, historySource: 'live' }]),
    false,
  )
})

test('useLiveSessionTurn polls open running raw-transcript sessions at 1500ms and drops back to 10_000ms when idle', async () => {
  const origSetInterval = globalThis.setInterval
  const origClearInterval = globalThis.clearInterval
  const origDocument = globalThis.document
  const recordedIntervals = []

  globalThis.setInterval = (fn, ms) => {
    const handle = { id: recordedIntervals.length + 1, ms, fn, cleared: false }
    recordedIntervals.push(handle)
    return handle
  }
  globalThis.clearInterval = handle => {
    if (handle) handle.cleared = true
  }
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
  }

  const { useLiveSessionTurn, runtime, cleanup } = await loadLivePollWithHookRuntime()
  try {
    const book = await Notebook.open(makeDocsMemory(), REF)
    const actionsRef = { current: new SessionActions() }
    const aliveRef = { current: true }
    const readGate = createProjectedReadGate()

    let currentChat = makeRawTranscriptProjection({ runState: 'running', activeTurn: true })
    const readCalls = []
    const platform = {
      tasks: {
        readIfAuthorized: async () => ({ ok: false, error: { code: 'permission-denied' } }),
        read: async () => {
          readCalls.push(currentChat.runState)
          return { ok: true, value: currentChat }
        },
      },
    }

    let hookOut
    const render = () =>
      runtime.render(() => {
        hookOut = useLiveSessionTurn({
          t: tZh,
          platform,
          target: REF,
          book,
          chat: currentChat,
          streamConnected: false,
          actionsRef,
          aliveRef,
          beginReadTicket: () => readGate.beginRead(),
          acceptRead: (proj, ticket) =>
            readGate.accept(proj, ticket, next => {
              currentChat = next
            }),
          showError: () => {},
          sync: () => {},
        })
      })

    render()
    hookOut.markInitialReadOk()
    render()

    const activeTimer = recordedIntervals.findLast(h => !h.cleared)
    assert.ok(activeTimer, 'expected active polling interval')
    assert.equal(activeTimer.ms, ACTIVE_TURN_POLL_MS)
    assert.equal(ACTIVE_TURN_POLL_MS, 1500)

    // Tick once while running => falls back to tasks.read in foreground.
    await activeTimer.fn()
    await new Promise(resolve => setTimeout(resolve, 15))
    assert.equal(readCalls.length, 1)

    // Transition to idle => interval must switch cleanly to IDLE_POLL_MS (10_000ms).
    currentChat = makeRawTranscriptProjection({ runState: 'idle', activeTurn: false })
    render()

    assert.equal(activeTimer.cleared, true)
    const idleTimer = recordedIntervals.findLast(h => !h.cleared)
    assert.ok(idleTimer, 'expected idle polling interval')
    assert.equal(idleTimer.ms, IDLE_POLL_MS)
    assert.equal(IDLE_POLL_MS, 10_000)
  } finally {
    cleanup()
    globalThis.setInterval = origSetInterval
    globalThis.clearInterval = origClearInterval
    globalThis.document = origDocument
  }
})

test('foreground sidebar poll switches cadence between active (5s) and idle (15s) and skips hidden tabs', () => {
  const origSetTimeout = globalThis.setTimeout
  const origClearTimeout = globalThis.clearTimeout
  const origDocument = globalThis.document
  const scheduled = []

  globalThis.setTimeout = (fn, ms) => {
    const handle = { id: scheduled.length + 1, ms, fn, cleared: false }
    scheduled.push(handle)
    return handle
  }
  globalThis.clearTimeout = handle => {
    if (handle) handle.cleared = true
  }
  globalThis.document = { visibilityState: 'visible' }

  try {
    let sessions = [
      {
        contract: 'cordisx.platform-session/v1',
        schemaVersion: 1,
        ref: REF,
        hostId: 'mesh-yijie-mac',
        model: { providerId: 'mesh:yijie-mac:codex', modelId: 'gpt-5-codex' },
        cwd: '/Users/yijie/repo',
        state: 'active',
        historySource: 'raw-transcript',
        runState: 'running',
        activeTurn: true,
      },
    ]
    assert.equal(
      resolveConnectedSidebarPollMs({
        sessions,
        activePollMs: SIDEBAR_CONNECTED_ACTIVE_POLL_MS,
        idlePollMs: SIDEBAR_CONNECTED_IDLE_POLL_MS,
      }),
      5_000,
    )

    let polls = 0
    const stop = startForegroundSidebarPoll({
      statusStreamConnected: true,
      getSessions: () => sessions,
      isLive: () => true,
      disconnectedPollMs: 15_000,
      connectedActivePollMs: SIDEBAR_CONNECTED_ACTIVE_POLL_MS,
      connectedIdlePollMs: SIDEBAR_CONNECTED_IDLE_POLL_MS,
      onPoll: () => {
        polls += 1
      },
    })

    assert.equal(scheduled.at(-1).ms, 5_000)

    // Hidden tab skips poll but still reschedules cleanly.
    globalThis.document.visibilityState = 'hidden'
    scheduled.at(-1).fn()
    assert.equal(polls, 0)

    // Back to foreground, session now idle => fires poll and slows to 15s.
    globalThis.document.visibilityState = 'visible'
    sessions = [{ ...sessions[0], runState: 'idle', activeTurn: false }]
    scheduled.at(-1).fn()
    assert.equal(polls, 1)
    assert.equal(scheduled.at(-1).ms, 15_000)

    stop()
    assert.equal(scheduled.at(-1).cleared, true)
  } finally {
    globalThis.setTimeout = origSetTimeout
    globalThis.clearTimeout = origClearTimeout
    globalThis.document = origDocument
  }
})

test('ChatHeader shows running dot for raw-transcript running session and Stop button stays hidden without turns.control', () => {
  const noop = () => {}
  const runningRawProj = makeRawTranscriptProjection({ runState: 'running', activeTurn: true })
  const headerHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t: tZh,
      platform: {
        tasks: { control: async () => ({ ok: true, value: { action: 'restore', session: runningRawProj } }) },
      },
      target: REF,
      chat: runningRawProj,
      runtime: { runtimeId: 'codex', runtimeLabel: 'Codex' },
      supportedCapabilities: ['tasks.catalog.read', 'tasks.content.read'],
      creationUnverified: false,
      hasOutstanding: false,
      busy: false,
      feedback: '',
      work: async () => {},
      read: async () => runningRawProj,
      live: () => true,
      onFeedback: noop,
      onError: noop,
    }),
  )
  assert.match(headerHtml, /data-status-tone="running"/u)
  assert.match(headerHtml, /aria-label="运行时: Codex · 运行中"/u)

  // Empty draft + running + !turns.control => disabled send arrow, NO Stop button.
  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: true,
      hasDraftContent: false,
      canSteer: true,
      canControlTurn: false,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: false,
      steerDisabled: false,
    }),
    { mode: 'send', disabled: true, showSecondaryStop: false },
  )
  const noControlHtml = renderToStaticMarkup(
    React.createElement(ChatComposerPrimaryAction, {
      t: tZh,
      running: true,
      hasDraftContent: false,
      canSteer: true,
      canControlTurn: false,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: false,
      steerDisabled: false,
      onSend: noop,
      onSteer: noop,
      onQueue: noop,
      onStop: noop,
    }),
  )
  assert.doesNotMatch(noControlHtml, /data-composer-action="stop"/u)
  assert.doesNotMatch(noControlHtml, /data-composer-action="secondary-stop"/u)
  assert.match(noControlHtml, /data-composer-action="send"/u)
  assert.match(noControlHtml, /disabled=""/u)

  // Draft content + running + !turns.control + turns.submit => queue without secondary Stop button.
  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: true,
      hasDraftContent: true,
      canSteer: true,
      canControlTurn: false,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: false,
      steerDisabled: false,
    }),
    { mode: 'queue', disabled: false, showSecondaryStop: false },
  )

  // Neither turns.submit nor turns.control => renders nothing.
  const readOnlyHtml = renderToStaticMarkup(
    React.createElement(ChatComposerPrimaryAction, {
      t: tZh,
      running: true,
      hasDraftContent: false,
      canSteer: false,
      canControlTurn: false,
      canSubmitTurn: false,
      busy: false,
      submitDisabled: true,
      steerDisabled: true,
      onSend: noop,
      onSteer: noop,
      onQueue: noop,
      onStop: noop,
    }),
  )
  assert.equal(readOnlyHtml, '')
})
