import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const { ArchivedMutationTracker } = await import('../src/archived-sessions.ts')
const { messages } = await import('../src/locales.ts')
const { applySessionsChangedEventToList } = await import('../src/live-session-stream-reducer.ts')

const zh = messages(0)
const tZh = key => zh[key] ?? key

function makeSummary(id, extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: extra.providerId ?? 'codex', remoteSessionId: id },
    hostId: 'codex-local',
    model: { providerId: extra.providerId ?? 'codex', modelId: 'gpt-5-codex' },
    cwd: '/workspace',
    title: extra.title ?? `Session ${id}`,
    state: 'active',
    updatedAt: extra.updatedAt ?? '2026-12-12T08:00:00.000Z',
    ...extra,
  }
}

async function flushAsync(ms = 25) {
  for (let i = 0; i < 6; i += 1) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, ms))
}

async function loadOverviewCatalogHook() {
  const runtimeKey = `__cxSidebarRealtimeRuntime_${Math.random().toString(36).slice(2)}`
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
      for (const slot of slots) slot?.cleanup?.()
      slots.length = 0
      pendingEffects.length = 0
    },
    setOnStateChange(fn) {
      onStateChange = fn
    },
  }

  globalThis[runtimeKey] = runtime
  const { readFile } = await import('node:fs/promises')
  const ts = (await import('typescript')).default

  const compileHook = async relPath => {
    const raw = await readFile(new URL(relPath, import.meta.url), 'utf8')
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
    return `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
  }

  // First compile live-session-stream.ts against the same hook runtime, then use-overview-catalog.ts
  const streamUrl = await compileHook('../src/live-session-stream.ts')
  const composerStubUrl = `data:text/javascript,${
    encodeURIComponent(
      'export const modelSelectionKey = m => `${m.ref.providerId}:${m.ref.modelId}`;',
    )
  }`
  const rawCatalog = await readFile(new URL('../src/use-overview-catalog.ts', import.meta.url), 'utf8')
  const rewrittenCatalog = rawCatalog
    .replace(
      /import\s+\{[^}]*\}\s+from\s+'cordisx\/react'/u,
      `const { useEffect, useMemo, useRef, useState } = globalThis.${runtimeKey}`,
    )
    .replace(/'\.\/live-session-stream\.js'/u, `'${streamUrl}'`)
    .replace(/'\.\/create-composer\.js'/u, `'${composerStubUrl}'`)
    .replaceAll("'./", `'${new URL('../src/', import.meta.url).href}`)
    .replaceAll(".js'", ".ts'")
  const catalogJs = ts.transpileModule(rewrittenCatalog, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = await import(`data:text/javascript;base64,${Buffer.from(catalogJs).toString('base64')}`)
  return {
    useOverviewCatalog: mod.useOverviewCatalog,
    runtime,
    cleanup() {
      runtime.unmount()
      delete globalThis[runtimeKey]
    },
  }
}

test('applySessionsChangedEventToList updates title and removes archived/deleted sessions optimistically', () => {
  const s1 = makeSummary('s1', { title: 'Old Title', updatedAt: '2026-12-12T08:00:00.000Z' })
  const s2 = makeSummary('s2', { title: 'Second' })

  const renamed = applySessionsChangedEventToList([s1, s2], {
    kind: 'sessions-changed',
    providerId: 'codex',
    sessionId: 's1',
    reason: 'updated',
    title: 'Feishu: New Title',
    updatedAt: Date.parse('2026-12-12T08:05:00.000Z'),
  })
  assert.equal(renamed[0].title, 'Feishu: New Title')
  assert.equal(renamed[0].updatedAt, '2026-12-12T08:05:00.000Z')
  assert.equal(renamed[1], s2)

  const archived = applySessionsChangedEventToList(renamed, {
    kind: 'sessions-changed',
    providerId: 'codex',
    sessionId: 's2',
    reason: 'archived',
    updatedAt: Date.parse('2026-12-12T08:06:00.000Z'),
  })
  assert.equal(archived.length, 1)
  assert.equal(archived[0].ref.remoteSessionId, 's1')

  const createdNoop = applySessionsChangedEventToList(archived, {
    kind: 'sessions-changed',
    providerId: 'codex',
    sessionId: 's3',
    reason: 'created',
    updatedAt: Date.parse('2026-12-12T08:07:00.000Z'),
  })
  assert.equal(createdNoop, archived)
})

test('useOverviewCatalog inserts newly created sessions on WS sessions-changed without reload or error toast', async () => {
  const { useOverviewCatalog, runtime, cleanup } = await loadOverviewCatalogHook()
  try {
    let serverSessions = [makeSummary('existing-1', { title: 'Existing Session' })]
    let listCalls = 0
    let statusListener = null
    const errors = []

    const platform = {
      models: { list: async () => ({ ok: true, value: { models: [] } }) },
      tasks: {
        list: async () => {
          listCalls += 1
          return { ok: true, value: { sessions: [...serverSessions], nextCursor: undefined } }
        },
        subscribe: async (request, listener) => {
          if (request.kind === 'status') statusListener = listener
          return { ok: true, value: { unsubscribe: () => {} } }
        },
      },
    }

    const liveRef = { current: true }
    const orgStoreRef = { current: undefined }
    const archiveGuardRef = { current: new ArchivedMutationTracker() }
    let latest
    const render = () =>
      runtime.render(() => {
        latest = useOverviewCatalog({
          t: tZh,
          platform,
          hostId: 'host-realtime-1',
          caps: ['tasks.catalog.read'],
          liveRef,
          orgStoreRef,
          archiveGuardRef,
          getChosenModel: () => '',
          chooseModel: () => {},
          setProviderFilter: () => {},
          mutateOrg: () => {},
          setError: msg => errors.push(msg),
          realtimeSync: { debounceMs: 15, focusCooldownMs: 50, disconnectedPollMs: 1000 },
        })
      })
    runtime.setOnStateChange(render)
    render()
    await latest.refresh()
    render()

    assert.equal(latest.sessions.length, 1)
    assert.equal(listCalls, 1)
    assert.ok(statusListener, 'expected sidebar status subscription to attach')

    // Simulate a burst of backend events for a brand-new Feishu/Channel session.
    serverSessions = [
      makeSummary('feishu-new-1', { title: 'Feishu Inbound Chat', updatedAt: '2026-12-12T09:00:00.000Z' }),
      ...serverSessions,
    ]
    statusListener({
      kind: 'sessions-changed',
      providerId: 'codex',
      sessionId: 'feishu-new-1',
      reason: 'created',
      title: 'Feishu Inbound Chat',
      updatedAt: Date.parse('2026-12-12T09:00:00.000Z'),
    })
    statusListener({
      kind: 'sessions-changed',
      providerId: 'codex',
      sessionId: 'feishu-new-1',
      reason: 'updated',
      title: 'Feishu Inbound Chat',
      updatedAt: Date.parse('2026-12-12T09:00:01.000Z'),
    })

    await flushAsync(40)
    render()

    // Coalesced into ONE background tasks.list call, new session inserted immediately!
    assert.equal(listCalls, 2)
    assert.deepEqual(
      latest.sessions.map(s => s.ref.remoteSessionId),
      ['feishu-new-1', 'existing-1'],
    )
    assert.deepEqual(errors, [])

    // Backward-compatible discovery: receiving session-status for an unknown session also triggers sync.
    serverSessions = [
      makeSummary('desktop-new-2', { title: 'Codex Desktop Thread', updatedAt: '2026-12-12T09:05:00.000Z' }),
      ...serverSessions,
    ]
    statusListener({
      kind: 'session-status',
      providerId: 'codex',
      sessionId: 'desktop-new-2',
      status: 'running',
      updatedAt: Date.parse('2026-12-12T09:05:00.000Z'),
    })
    await flushAsync(40)
    render()

    assert.equal(listCalls, 3)
    assert.deepEqual(
      latest.sessions.map(s => s.ref.remoteSessionId),
      ['desktop-new-2', 'feishu-new-1', 'existing-1'],
    )
    assert.deepEqual(errors, [])
  } finally {
    cleanup()
  }
})

test('useOverviewCatalog falls back to quiet polling only when WS is disconnected and never flashes errors', async () => {
  const { useOverviewCatalog, runtime, cleanup } = await loadOverviewCatalogHook()
  try {
    let serverSessions = [makeSummary('old-1')]
    let listCalls = 0
    const errors = []

    // Older Host without platform.tasks.subscribe
    const platform = {
      models: { list: async () => ({ ok: true, value: { models: [] } }) },
      tasks: {
        list: async () => {
          listCalls += 1
          if (listCalls === 2) return { ok: false, error: { code: 'adapter-unavailable' } }
          return { ok: true, value: { sessions: [...serverSessions], nextCursor: undefined } }
        },
      },
    }

    const liveRef = { current: true }
    const orgStoreRef = { current: undefined }
    const archiveGuardRef = { current: new ArchivedMutationTracker() }
    let latest
    const render = () =>
      runtime.render(() => {
        latest = useOverviewCatalog({
          t: tZh,
          platform,
          hostId: 'host-legacy-fallback',
          caps: ['tasks.catalog.read'],
          liveRef,
          orgStoreRef,
          archiveGuardRef,
          getChosenModel: () => '',
          chooseModel: () => {},
          setProviderFilter: () => {},
          mutateOrg: () => {},
          setError: msg => errors.push(msg),
          realtimeSync: { debounceMs: 5, focusCooldownMs: 50, disconnectedPollMs: 110 },
        })
      })
    runtime.setOnStateChange(render)
    render()
    await latest.refresh()
    render()
    assert.equal(latest.sessions.length, 1)

    // Add a new session on server; first fallback poll fails silently (no error toast!),
    // second fallback poll succeeds and inserts the new session automatically.
    serverSessions = [makeSummary('polled-new-1'), ...serverSessions]
    await flushAsync(280)
    render()

    assert.ok(listCalls >= 3, `expected fallback polling to run, got ${listCalls} list calls`)
    assert.deepEqual(
      latest.sessions.map(s => s.ref.remoteSessionId),
      ['polled-new-1', 'old-1'],
    )
    assert.deepEqual(errors, [], 'silent fallback errors must never surface as red toasts')
  } finally {
    cleanup()
  }
})
