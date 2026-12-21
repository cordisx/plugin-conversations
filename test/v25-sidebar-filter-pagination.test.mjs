import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const { ArchivedMutationTracker } = await import('../src/archived-sessions.ts')
const { messages } = await import('../src/locales.ts')

const zhDict = messages(0)
const tZh = (key, params) => {
  let text = zhDict[key] ?? key
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v ?? ''))
    }
  }
  return text
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 10))
}

function makeSession(providerId, remoteSessionId, title, extra = {}) {
  return {
    ref: { providerId, remoteSessionId },
    title,
    state: 'active',
    model: { providerId, modelId: 'gpt-5.4' },
    hostId: providerId,
    cwd: '/workspace',
    updatedAt: '2026-12-21T00:00:00Z',
    ...extra,
  }
}

async function loadUseOverviewCatalogHook() {
  const runtimeKey = `__cxV25CatalogHook_${Math.random().toString(36).slice(2)}`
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
      for (const slot of slots) {
        const fn = slot?.cleanup
        if (slot) slot.cleanup = undefined
        fn?.()
      }
    },
    setOnStateChange(fn) {
      onStateChange = fn
    },
  }

  globalThis[runtimeKey] = runtime
  const source = await readFile(new URL('../src/use-overview-catalog.ts', import.meta.url), 'utf8')
  const rewritten = source.replace(
    /from\s+'cordisx\/react'/gu,
    `from 'data:text/javascript,export const { useState, useRef, useEffect } = globalThis.${runtimeKey}'`,
  ).replace(
    /from\s+'\.\/live-session-stream\.js'/gu,
    `from 'data:text/javascript,export const useLiveSidebarStatusStream = () => ({ statusStreamConnected: false })'`,
  ).replace(
    /from\s+'\.\/([^']+)\.js'/gu,
    (_, rel) => `from '${new URL(`../src/${rel}.ts`, import.meta.url).href}'`,
  )
  const { outputText } = ts.transpileModule(rewritten, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
    },
  })
  const modUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
  const mod = await import(modUrl)
  return { useOverviewCatalog: mod.useOverviewCatalog, runtime, cleanup: () => delete globalThis[runtimeKey] }
}

test('useOverviewCatalog server-filter pagination preserves nextCursor, passes providerIds, resets cursors, and exhausts cleanly', async () => {
  const { useOverviewCatalog, runtime, cleanup } = await loadUseOverviewCatalogHook()
  const calls = []
  let responder = async () => ({ ok: true, value: { sessions: [], snapshotId: 'snap', query: {} } })
  const platform = {
    tasks: {
      list(input) {
        calls.push(input)
        return responder(input)
      },
    },
    models: { list: async () => ({ ok: true, value: { models: [] } }) },
  }
  const liveRef = { current: true }
  const orgStoreRef = { current: undefined }
  const archiveGuardRef = { current: new ArchivedMutationTracker() }

  let latest
  const render = () => {
    latest = runtime.render(() =>
      useOverviewCatalog({
        t: tZh,
        platform,
        hostId: 'host-v25-pagination',
        caps: ['tasks.catalog.read'],
        liveRef,
        orgStoreRef,
        archiveGuardRef,
        getChosenModel: () => '',
        chooseModel: () => {},
        setProviderFilter: () => {},
        mutateOrg: () => {},
        setError: () => {},
      })
    )
  }
  runtime.setOnStateChange(render)
  try {
    render()
    // Initial unfiltered catalog page has a global cursor.
    responder = async () => ({
      ok: true,
      value: {
        sessions: [makeSession('openai', 'local-1', 'Local 1')],
        nextCursor: 'global-cursor-1',
        snapshotId: 'snap-global',
        query: {},
      },
    })
    await latest.refresh(false)
    render()
    assert.equal(latest.hasServerFilterQuery, false)
    assert.equal(latest.serverFilterHasMore, false)
    assert.equal(latest.cursor, 'global-cursor-1')

    // 1. Activate device filter returning 1 remote item AND a server nextCursor.
    responder = async () => ({
      ok: true,
      value: {
        sessions: [makeSession('mesh:node-gear:openai', 'gear-1', 'Gear 1', { hostId: 'node-gear' })],
        nextCursor: 'gear-cursor-1',
        snapshotId: 'snap-gear-1',
        query: {},
      },
    })
    latest.syncServerFilterQuery({ providerIds: ['mesh:node-gear:openai'] })
    await flushMicrotasks()
    assert.equal(latest.hasServerFilterQuery, true)
    assert.equal(latest.serverFilterHasMore, true)
    assert.ok(latest.sessions.some(s => s.ref.remoteSessionId === 'gear-1'))

    // 2. loadMorePage MUST pass providerIds + overlay cursor (never global-cursor-1!).
    responder = async () => ({
      ok: true,
      value: {
        sessions: [makeSession('mesh:node-gear:openai', 'gear-2', 'Gear 2', { hostId: 'node-gear' })],
        nextCursor: 'gear-cursor-2',
        snapshotId: 'snap-gear-2',
        query: {},
      },
    })
    await latest.loadMorePage()
    await flushMicrotasks()
    const loadMoreCall = calls.at(-1)
    assert.deepEqual(loadMoreCall.providerIds, ['mesh:node-gear:openai'])
    assert.equal(loadMoreCall.cursor, 'gear-cursor-1')
    assert.equal(latest.serverFilterHasMore, true)
    assert.ok(latest.sessions.some(s => s.ref.remoteSessionId === 'gear-1'))
    assert.ok(latest.sessions.some(s => s.ref.remoteSessionId === 'gear-2'))

    // 3. loadMorePage returning 0 sessions clears nextCursor even if server left nextCursor truthy.
    responder = async () => ({
      ok: true,
      value: {
        sessions: [],
        nextCursor: 'bogus-tail-cursor',
        snapshotId: 'snap-gear-empty',
        query: {},
      },
    })
    await latest.loadMorePage()
    await flushMicrotasks()
    assert.equal(latest.serverFilterHasMore, false)

    // 4. loadSectionSessions passes providerIds, merges into overlay (surviving unfiltered refresh),
    //    and exhausts cleanly when 0 new items / no nextCursor returns.
    responder = async () => ({
      ok: true,
      value: {
        sessions: [makeSession('mesh:node-gear:openai', 'gear-sec-1', 'Gear Sec 1', { hostId: 'node-gear' })],
        nextCursor: 'gear-sec-cursor-1',
        snapshotId: 'snap-gear-sec-1',
        query: {},
      },
    })
    await latest.loadSectionSessions('ungrouped', { kind: 'ungrouped' })
    await flushMicrotasks()
    const sectionCall1 = calls.at(-1)
    assert.deepEqual(sectionCall1.providerIds, ['mesh:node-gear:openai'])
    assert.equal(sectionCall1.ungroupedOnly, true)
    assert.equal(latest.exhaustedSections.has('ungrouped'), false)
    assert.ok(latest.sessions.some(s => s.ref.remoteSessionId === 'gear-sec-1'))

    // Unfiltered refresh finishing after section load preserves gear-sec-1 in overlay!
    responder = async () => ({
      ok: true,
      value: {
        sessions: [makeSession('openai', 'local-2', 'Local 2')],
        nextCursor: 'global-cursor-2',
        snapshotId: 'snap-global-2',
        query: {},
      },
    })
    await latest.refresh(false)
    await flushMicrotasks()
    assert.ok(latest.sessions.some(s => s.ref.remoteSessionId === 'gear-sec-1'))
    assert.ok(latest.sessions.some(s => s.ref.remoteSessionId === 'local-2'))

    // Second section page returns 0 sessions with no nextCursor -> marks section exhausted immediately!
    responder = async () => ({
      ok: true,
      value: {
        sessions: [],
        snapshotId: 'snap-gear-sec-2',
        query: {},
      },
    })
    await latest.loadSectionSessions('ungrouped', { kind: 'ungrouped' })
    await flushMicrotasks()
    assert.equal(calls.at(-1).cursor, 'gear-sec-cursor-1')
    assert.equal(latest.exhaustedSections.has('ungrouped'), true)

    // Subsequent call while exhausted is a no-op.
    const callCountBeforeSkip = calls.length
    await latest.loadSectionSessions('ungrouped', { kind: 'ungrouped' })
    assert.equal(calls.length, callCountBeforeSkip)

    // 5. Switching to another device filter returning 0 items resets exhaustedSections and sets serverFilterHasMore=false.
    responder = async () => ({
      ok: true,
      value: {
        sessions: [],
        snapshotId: 'snap-lab-empty',
        query: {},
      },
    })
    latest.syncServerFilterQuery({ providerIds: ['mesh:node-lab:openai'] })
    await flushMicrotasks()
    assert.equal(latest.hasServerFilterQuery, true)
    assert.equal(latest.serverFilterHasMore, false)
    assert.equal(latest.exhaustedSections.has('ungrouped'), false)
    assert.ok(!latest.sessions.some(s => s.ref.remoteSessionId === 'gear-sec-1'))

    // 6. Clearing filter resets server filter flags while preserving global cursor.
    latest.syncServerFilterQuery({})
    render()
    assert.equal(latest.hasServerFilterQuery, false)
    assert.equal(latest.serverFilterHasMore, false)
    assert.equal(latest.cursor, 'global-cursor-2')
  } finally {
    runtime.unmount()
    cleanup()
  }
})
