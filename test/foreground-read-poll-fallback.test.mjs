import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'
import { makeDocsMemory } from './turn-files-fixtures.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const Popover = ({ trigger, content, open, className }) => React.createElement('div', { className }, trigger, open ? content : null)
export const MarkdownViewer = ({ content, children, className }) => React.createElement('div', { className }, content ?? children ?? null)
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Input = el('input')
export const Select = el('select')
export const Switch = el('input', { type: 'checkbox' })
export const Badge = el('span')
export const Tooltip = ({ children }) => children ?? null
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
const { Notebook } = await import('../src/session.ts')
const { SessionActions } = await import('../src/session-actions.ts')
const { createProjectedReadGate } = await import('../src/archived-sessions.ts')
const { pollSessionOnce, resolveLivePollFailure } = await import('../src/live-session-poll.ts')
const { ChatTurnList } = await import('../src/chat-turn-list.tsx')
const { messages } = await import('../src/locales.ts')

const zh = messages(0)
const en = messages(1)
const tZh = key => zh[key] ?? key
const tEn = key => en[key] ?? key

const REF = { providerId: 'aiden', remoteSessionId: '01a23af7-859e-74b0-a5f1-48f2a0ffb9a4' }

function makeProjection(turns) {
  return {
    ref: REF,
    hostId: 'codex-local',
    model: { providerId: 'aiden', modelId: 'gpt-5-codex' },
    cwd: '/workspace',
    state: 'active',
    hasOlderTurns: false,
    turns,
  }
}

/**
 * Load `src/live-session-poll.ts` wired against a minimal deterministic React hook runtime
 * so we can exercise `useLiveSessionTurn` + `useLiveSessionPoll` across re-renders, intervals,
 * and `document.visibilityState` transitions without needing a full browser DOM.
 */
async function loadLivePollWithHookRuntime() {
  const runtimeKey = `__cxLivePollHookRuntime_${Math.random().toString(36).slice(2)}`
  const depsChanged = (prev, next) => {
    if (!prev || !next || prev.length !== next.length) return true
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true
    }
    return false
  }

  let cursor = 0
  const slots = []
  const pendingEffects = []
  let onStateChange = () => {}

  const runtime = {
    useState(initial) {
      const idx = cursor++
      if (!(idx in slots)) {
        slots[idx] = { value: typeof initial === 'function' ? initial() : initial }
      }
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
      if (!(idx in slots)) {
        slots[idx] = { current: initial }
      }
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
      const prev = slots[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        pendingEffects.push({ idx, effect, deps })
      }
    },
    render(fn) {
      cursor = 0
      const out = fn()
      while (pendingEffects.length > 0) {
        const next = pendingEffects.shift()
        slots[next.idx]?.cleanup?.()
        const cleanup = next.effect()
        slots[next.idx] = { deps: next.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
      }
      return out
    },
    unmount() {
      for (const slot of slots) {
        slot?.cleanup?.()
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
        + `export const useState = (...a) => r.useState(...a);`
        + `export const useRef = (...a) => r.useRef(...a);`
        + `export const useMemo = (...a) => r.useMemo(...a);`
        + `export const useEffect = (...a) => r.useEffect(...a);`,
    )
  }`

  const src = await readFile(new URL('../src/live-session-poll.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
    .replaceAll("'cordisx/react'", JSON.stringify(fakeReactUrl))
    .replace(
      /from '(\.\/[^']+)\.js'/gu,
      (_m, rel) => `from '${new URL(`../src/${rel.slice(2)}.ts`, import.meta.url).href}'`,
    )

  const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
  return {
    mod,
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
    intervals.set(id, { fn, ms, cleared: false })
    return id
  }
  globalThis.clearInterval = id => {
    const entry = intervals.get(id)
    if (entry) entry.cleared = true
    intervals.delete(id)
  }

  return {
    doc,
    activeIntervalCount: () => intervals.size,
    async fireIntervals() {
      for (const entry of [...intervals.values()]) {
        entry.fn()
      }
      await new Promise(resolve => setTimeout(resolve, 15))
    },
    async setVisibility(state) {
      doc.visibilityState = state
      for (const fn of [...(listeners.get('visibilitychange') ?? [])]) {
        fn()
      }
      await new Promise(resolve => setTimeout(resolve, 15))
    },
    restore() {
      globalThis.document = prevDocument
      globalThis.setInterval = prevSetInterval
      globalThis.clearInterval = prevClearInterval
    },
  }
}

test('externally-started active session falls back to foreground tasks.read when watch is unauthorized and emits zero banners', async () => {
  const env = createFakeEnvironment('visible')
  const { mod, runtime, cleanupGlobal } = await loadLivePollWithHookRuntime()
  try {
    const book = await Notebook.open(makeDocsMemory(), REF)
    const actionsRef = { current: new SessionActions() }
    const aliveRef = { current: true }
    const gate = createProjectedReadGate(() => undefined)
    const errors = []

    const turnInitial = {
      id: 'ext-turn-1',
      state: 'in-progress',
      items: [{ id: 'u1', kind: 'user-message', text: 'Started in Codex Desktop' }],
    }
    const turnUpdated = {
      id: 'ext-turn-1',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'Started in Codex Desktop' },
        { id: 'a1', kind: 'assistant-message', text: 'Live update streamed via foreground read' },
      ],
    }

    let chat = makeProjection([turnInitial])
    let readIfAuthorizedCalls = 0
    let readCalls = 0

    const platform = {
      tasks: {
        async readIfAuthorized() {
          readIfAuthorizedCalls += 1
          return { ok: false, error: { code: 'permission-denied' } }
        },
        async read() {
          readCalls += 1
          return { ok: true, value: makeProjection([turnUpdated]) }
        },
      },
    }

    let hookResult
    const renderHook = () => {
      hookResult = runtime.render(() =>
        mod.useLiveSessionTurn({
          t: tZh,
          platform,
          target: REF,
          book,
          chat,
          // Externally-started session: NO initialLiveTurn handoff and NO self-initiated send!
          initialLiveTurn: undefined,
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

    // Initial mount read succeeded -> markInitialReadOk() proves tasks.read is authorized.
    hookResult.markInitialReadOk()
    assert.equal(env.activeIntervalCount(), 1)

    // Poll tick fires while viewing active external session in foreground.
    await env.fireIntervals()
    renderHook()

    assert.equal(readIfAuthorizedCalls, 1)
    assert.equal(readCalls, 1, 'must seamlessly fall back to authorized tasks.read in foreground')
    assert.equal(hookResult.displayedChat?.turns[0]?.state, 'completed')
    assert.equal(
      hookResult.displayedChat?.turns[0]?.items[1]?.text,
      'Live update streamed via foreground read',
      'displayedChat must reflect the live update from foreground fallback read',
    )
    assert.deepEqual(errors, [], 'must emit ZERO background.authorization or other error banners')
    assert.equal(env.activeIntervalCount(), 1, 'polling remains cleanly active for subsequent updates')
  } finally {
    cleanupGlobal()
    env.restore()
  }
})

test('hidden tab pauses polling cleanly without calling tasks.read and resumes when visible again', async () => {
  const env = createFakeEnvironment('hidden')
  const { mod, runtime, cleanupGlobal } = await loadLivePollWithHookRuntime()
  try {
    const book = await Notebook.open(makeDocsMemory(), REF)
    const actionsRef = { current: new SessionActions() }
    const aliveRef = { current: true }
    const gate = createProjectedReadGate(() => undefined)
    const errors = []

    let chat = makeProjection([
      {
        id: 'ext-turn-hidden',
        state: 'in-progress',
        items: [{ id: 'u1', kind: 'user-message', text: 'Running while hidden' }],
      },
    ])
    let readIfAuthorizedCalls = 0
    let readCalls = 0
    const platform = {
      tasks: {
        async readIfAuthorized() {
          readIfAuthorizedCalls += 1
          return { ok: false, error: { code: 'permission-denied' } }
        },
        async read() {
          readCalls += 1
          return {
            ok: true,
            value: makeProjection([
              {
                id: 'ext-turn-hidden',
                state: 'completed',
                items: [
                  { id: 'u1', kind: 'user-message', text: 'Running while hidden' },
                  { id: 'a1', kind: 'assistant-message', text: 'Resumed on visible' },
                ],
              },
            ]),
          }
        },
      },
    }

    let hookResult
    const renderHook = () => {
      hookResult = runtime.render(() =>
        mod.useLiveSessionTurn({
          t: tZh,
          platform,
          target: REF,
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

    // While hidden, direct pollSessionOnce never falls back to tasks.read, and interval ticks do zero work.
    const directHidden = await pollSessionOnce({
      platform,
      target: REF,
      running: true,
      allowAuthorizedReadFallback: true,
    })
    assert.equal(directHidden.status, 'unauthorized')
    assert.equal(readCalls, 0, 'pollSessionOnce must not fall back to tasks.read while hidden')
    readIfAuthorizedCalls = 0

    await env.fireIntervals()
    await env.fireIntervals()
    assert.equal(readIfAuthorizedCalls, 0, 'interval ticks while hidden must not invoke watch')
    assert.equal(readCalls, 0, 'interval ticks while hidden must not invoke tasks.read')
    assert.deepEqual(errors, [])

    // Switching back to visible triggers immediate refresh and resumes foreground fallback cleanly.
    await env.setVisibility('visible')
    renderHook()
    assert.equal(readIfAuthorizedCalls, 1)
    assert.equal(readCalls, 1)
    assert.equal(hookResult.displayedChat?.turns[0]?.items[1]?.text, 'Resumed on visible')
    assert.deepEqual(errors, [])
  } finally {
    cleanupGlobal()
    env.restore()
  }
})

test('when tasks.read itself returns unauthorized or error, polling stops cleanly without runaway retries', async () => {
  const env = createFakeEnvironment('visible')
  const { mod, runtime, cleanupGlobal } = await loadLivePollWithHookRuntime()
  try {
    const book = await Notebook.open(makeDocsMemory(), REF)
    const actionsRef = { current: new SessionActions() }
    const aliveRef = { current: true }
    const gate = createProjectedReadGate(() => undefined)
    const errors = []

    const chat = makeProjection([
      {
        id: 'ext-turn-denied',
        state: 'in-progress',
        items: [{ id: 'u1', kind: 'user-message', text: 'Revoked read session' }],
      },
    ])
    let readCalls = 0
    let watchCalls = 0
    const platform = {
      tasks: {
        async readIfAuthorized() {
          watchCalls += 1
          return { ok: false, error: { code: 'permission-denied' } }
        },
        async read() {
          readCalls += 1
          return { ok: false, error: { code: 'permission-denied' } }
        },
      },
    }

    let hookResult
    const renderHook = () => {
      hookResult = runtime.render(() =>
        mod.useLiveSessionTurn({
          t: tZh,
          platform,
          target: REF,
          book,
          chat,
          actionsRef,
          aliveRef,
          beginReadTicket: () => gate.beginRead(),
          acceptRead: () => true,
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
    assert.equal(env.activeIntervalCount(), 1)

    // 1st tick: watch denied -> fallback tasks.read also denied -> stops interval and disables fallback!
    await env.fireIntervals()
    assert.equal(watchCalls, 1)
    assert.equal(readCalls, 1)
    assert.equal(env.activeIntervalCount(), 0, 'polling interval must be cleared immediately on denied tasks.read')
    assert.deepEqual(errors, [tZh('permission-denied')])
    for (const msg of errors) {
      assert.doesNotMatch(msg, /持续读取|background reading|不支持自动更新/u)
    }

    // Subsequent visibility toggles must NOT cause runaway retries.
    await env.setVisibility('hidden')
    await env.setVisibility('visible')
    assert.equal(watchCalls, 1, 'stopped poll must not restart on visibilitychange')
    assert.equal(readCalls, 1, 'denied tasks.read must not be retried')
  } finally {
    cleanupGlobal()
    env.restore()
  }
})

test('resolveLivePollFailure never emits background.authorization or background.unsupported banners', async () => {
  // Watch unauthorized/unsupported without denied tasks.read -> silent stop in foreground, pause if hidden.
  assert.deepEqual(
    resolveLivePollFailure({ result: { status: 'unauthorized' }, running: true, foreground: true, t: tZh }),
    { stopPolling: true, disableFallback: false },
  )
  assert.deepEqual(
    resolveLivePollFailure({ result: { status: 'unsupported' }, running: true, foreground: true, t: tEn }),
    { stopPolling: true, disableFallback: false },
  )
  assert.deepEqual(
    resolveLivePollFailure({ result: { status: 'unauthorized' }, running: true, foreground: false, t: tZh }),
    { stopPolling: false, disableFallback: false },
  )
  // Denied fallback tasks.read -> stops polling, disables fallback, surfaces clean permission-denied only when running.
  assert.deepEqual(
    resolveLivePollFailure({
      result: { status: 'unauthorized', stopFallback: true },
      running: true,
      foreground: true,
      t: tZh,
    }),
    { stopPolling: true, disableFallback: true, errorMessage: tZh('permission-denied') },
  )
  // Error (e.g. not-found) -> stops polling cleanly.
  assert.deepEqual(
    resolveLivePollFailure({
      result: { status: 'error', code: 'not-found', stopFallback: false },
      running: true,
      foreground: true,
      t: tEn,
    }),
    { stopPolling: true, disableFallback: false, errorMessage: `${tEn('unknown')} (not-found)` },
  )

  const [pollSrc, localesSrc] = await Promise.all([
    readFile(new URL('../src/live-session-poll.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/locales.ts', import.meta.url), 'utf8'),
  ])
  assert.doesNotMatch(pollSrc, /background\.authorization|background\.unsupported|selfInitiatedWatch/u)
  assert.doesNotMatch(
    localesSrc,
    /background\.authorization|background\.unsupported|需要允许持续读取此会话才能自动更新/u,
  )
})

test('interrupted and failed historical turn footers render only a minimal muted status tag with no retry-draft button', async () => {
  const chat = makeProjection([
    {
      id: 't-completed',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'Completed question' },
        { id: 'a1', kind: 'assistant-message', text: 'Completed answer' },
      ],
    },
    {
      id: 't-interrupted',
      state: 'interrupted',
      items: [
        { id: 'u2', kind: 'user-message', text: 'Interrupted question' },
      ],
    },
    {
      id: 't-failed',
      state: 'failed',
      items: [
        { id: 'u3', kind: 'user-message', text: 'Failed question' },
      ],
    },
  ])

  const htmlZh = renderToStaticMarkup(
    React.createElement(ChatTurnList, {
      t: tZh,
      chat,
      error: '',
      logRef: { current: null },
      busy: false,
      onScrollStickChange: () => {},
      onCopyMessage: () => {},
      onQuoteMessage: () => {},
      onCommentMessage: () => {},
    }),
  )

  const interruptedDividers = [
    ...htmlZh.matchAll(/<div class="cx-turn-divider"[^>]*>([\s\S]*?)<\/div>/gu),
  ].map(m => m[1])
  assert.equal(interruptedDividers.length, 1)
  assert.match(interruptedDividers[0], /<span class="cx-turn-state" data-state="interrupted">已中断<\/span>/u)
  assert.doesNotMatch(interruptedDividers[0], /<button\b/u)

  const footers = [...htmlZh.matchAll(/<div class="cx-turn-footer">([\s\S]*?)<\/div>/gu)].map(m => m[1])
  assert.deepEqual(footers, [
    '<span class="cx-turn-state" data-state="failed">失败</span>',
  ])
  for (const footerHtml of footers) {
    assert.doesNotMatch(footerHtml, /<button\b/u)
  }
  assert.doesNotMatch(htmlZh, /将上次输入放入草稿|Copy previous input to draft/u)

  const [turnListSrc, chatPaneSrc, localesSrc] = await Promise.all([
    readFile(new URL('../src/chat-turn-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/locales.ts', import.meta.url), 'utf8'),
  ])
  assert.doesNotMatch(turnListSrc, /retry\.draft|onRetryDraft|retryDisabled/u)
  assert.doesNotMatch(chatPaneSrc, /onRetryDraft|retryDisabled/u)
  assert.doesNotMatch(localesSrc, /'retry\.draft'|将上次输入放入草稿/u)
})
