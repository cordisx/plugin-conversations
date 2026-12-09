import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const Popover = ({ trigger, content, open, className }) => React.createElement('div', { className }, trigger, open ? content : null)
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
const { ArchivedMutationTracker } = await import('../src/archived-sessions.ts')
const { defaultRuntimeLabel } = await import('../src/runtime-targets.ts')
const { readCachedCatalogSnapshot, resetConversationSwrCacheForTests } = await import('../src/session-cache.ts')
const { RuntimeIconSwitcher } = await import('../src/composer-subcard.tsx')
const { messages } = await import('../src/locales.ts')

const zh = messages(0)
const tZh = key => zh[key] ?? key

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 10))
}

function makeTarget(runtimeId, runtimeLabel, providerId, serviceId, modelId, isDefault = false) {
  return {
    runtimeId,
    runtimeLabel,
    serviceId,
    serviceLabel: serviceId,
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      ref: { providerId, modelId },
      hostId: providerId,
      label: modelId,
      isDefault,
      features: ['text'],
    },
  }
}

function makeFiveRuntimeTargets() {
  return [
    makeTarget('codex', 'Codex', 'openai', 'openai', 'gpt-5.4', true),
    makeTarget('agy', 'AGY', 'agy-local', 'native:agy', 'gemini-3-pro'),
    makeTarget('claude-code', 'Claude Code', 'claude-code-local', 'native:claude-code', 'claude-sonnet-4'),
    makeTarget('aiden', 'Aiden', 'acp-aiden', 'native:aiden', 'aiden-default'),
    makeTarget('dsh', 'DSH', 'acp-dsh-openrouter', 'openrouter', 'deepseek-v3'),
  ]
}

function makeCatalogResponse(targets, runtimeDefaultPolicies) {
  return {
    ok: true,
    value: {
      contract: 'cordisx.platform-runtime-catalog/v1',
      schemaVersion: 1,
      targets,
      ...(runtimeDefaultPolicies ? { runtimeDefaultPolicies } : {}),
    },
  }
}

async function loadUseOverviewCatalogHook() {
  const runtimeKey = `__cxOverviewCatalogHookRuntime_${Math.random().toString(36).slice(2)}`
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
        + 'export const useEffect = (...a) => r.useEffect(...a);',
    )
  }`
  const liveStreamStubUrl = `data:text/javascript,${
    encodeURIComponent('export function useLiveSidebarStatusStream() {}')
  }`
  const createComposerStubUrl = `data:text/javascript,${
    encodeURIComponent(
      'export function modelSelectionKey(m) { return JSON.stringify([m.hostId, m.ref.providerId, m.ref.modelId]); }',
    )
  }`

  const src = await readFile(new URL('../src/use-overview-catalog.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
    .replaceAll("'cordisx/react'", JSON.stringify(fakeReactUrl))
    .replaceAll('"cordisx/react"', JSON.stringify(fakeReactUrl))
    .replaceAll("'./live-session-stream.js'", JSON.stringify(liveStreamStubUrl))
    .replaceAll("'./create-composer.js'", JSON.stringify(createComposerStubUrl))
    .replace(
      /from '(\.\/[^']+)\.js'/gu,
      (_m, rel) => `from '${new URL(`../src/${rel.slice(2)}.ts`, import.meta.url).href}'`,
    )

  const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
  return {
    useOverviewCatalog: mod.useOverviewCatalog,
    runtime,
    cleanup() {
      runtime.unmount()
      delete globalThis[runtimeKey]
    },
  }
}

function createHarness({ useOverviewCatalog, runtime, hostId, platform }) {
  let currentHostId = hostId
  let chosenModel = ''
  let providerFilter = ''
  let lastError = ''
  const liveRef = { current: true }
  const orgStoreRef = { current: undefined }
  const archiveGuardRef = { current: new ArchivedMutationTracker() }

  let latest
  const renderNow = () => {
    latest = runtime.render(() =>
      useOverviewCatalog({
        t: tZh,
        platform,
        hostId: currentHostId,
        caps: ['models.read', 'tasks.catalog.read'],
        liveRef,
        orgStoreRef,
        archiveGuardRef,
        getChosenModel: () => chosenModel,
        chooseModel: next => {
          chosenModel = next
        },
        setProviderFilter: next => {
          providerFilter = typeof next === 'function' ? next(providerFilter) : next
        },
        mutateOrg: () => {},
        setError: next => {
          lastError = typeof next === 'function' ? next(lastError) : next
        },
      })
    )
    return latest
  }
  runtime.setOnStateChange(() => {
    renderNow()
  })
  renderNow()

  return {
    get state() {
      return latest
    },
    get chosenModel() {
      return chosenModel
    },
    get providerFilter() {
      return providerFilter
    },
    get lastError() {
      return lastError
    },
    setHostId(nextHostId) {
      currentHostId = nextHostId
      return renderNow()
    },
    render: renderNow,
  }
}

test('slow fetchRuntimeCatalog resolves AFTER 3 overlapping refresh() calls, commits all 5 runtimes, and coalesces duplicate probes', async () => {
  resetConversationSwrCacheForTests()
  const { useOverviewCatalog, runtime, cleanup } = await loadUseOverviewCatalogHook()
  try {
    const slowCatalog = createDeferred()
    let runtimeTargetCalls = 0
    let taskListCalls = 0
    const allFiveTargets = makeFiveRuntimeTargets()

    const platform = {
      models: {
        listRuntimeTargets: () => {
          runtimeTargetCalls += 1
          return slowCatalog.promise
        },
        list: async () => ({ ok: true, value: { models: [allFiveTargets[0].model] } }),
      },
      tasks: {
        list: async () => {
          taskListCalls += 1
          return {
            ok: true,
            value: {
              sessions: [],
              nextCursor: 'cursor-1',
            },
          }
        },
      },
    }

    const hostId = `host-race-${Date.now()}`
    const harness = createHarness({ useOverviewCatalog, runtime, hostId, platform })
    assert.deepEqual(harness.state.runtimeTargets, [])

    // Initial refresh + 3 overlapping session-list refreshes (including an append refresh) while probe is still pending.
    const r1 = harness.state.refresh(false)
    const r2 = harness.state.refresh(false)
    const r3 = harness.state.refresh(false)
    const r4 = harness.state.refresh(true)
    await Promise.all([r1, r2, r3, r4])

    assert.equal(taskListCalls, 4)
    assert.equal(
      runtimeTargetCalls,
      1,
      'overlapping ordinary refresh() calls must coalesce onto the in-flight fetchRuntimeCatalog probe',
    )
    assert.deepEqual(harness.state.runtimeTargets, [])

    // Slow cold probe finally resolves with all 5 runtimes (codex, agy, claude-code, aiden, dsh).
    slowCatalog.resolve(makeCatalogResponse(allFiveTargets))
    await flushMicrotasks()

    assert.equal(harness.state.runtimeTargets.length, 5)
    assert.deepEqual(
      harness.state.runtimeTargets.map(item => item.runtimeId).sort(),
      ['agy', 'aiden', 'claude-code', 'codex', 'dsh'],
    )
    assert.ok(
      harness.state.models.some(m => m.ref.providerId === 'agy-local' && m.ref.modelId === 'gemini-3-pro'),
      'merged models must include agy target model',
    )
    assert.ok(harness.chosenModel.includes('gpt-5.4'))
    const cached = readCachedCatalogSnapshot(hostId)
    assert.deepEqual(
      cached?.runtimeTargets.map(item => item.runtimeId).sort(),
      ['agy', 'aiden', 'claude-code', 'codex', 'dsh'],
    )
  } finally {
    cleanup()
    resetConversationSwrCacheForTests()
  }
})

test('forced refresh supersedes an older stale probe cleanly via runtimeCatalogSeq regardless of resolution order', async () => {
  resetConversationSwrCacheForTests()
  const { useOverviewCatalog, runtime, cleanup } = await loadUseOverviewCatalogHook()
  try {
    const probes = []
    const allFiveTargets = makeFiveRuntimeTargets()
    const staleTwoTargets = [allFiveTargets[0], allFiveTargets[4]]
    const refreshedSingleTarget = [
      makeTarget('agy', 'AGY', 'agy-local', 'native:agy', 'gemini-3.5-pro', true),
      makeTarget('codex', 'Codex', 'openai', 'openai', 'gpt-5.4'),
    ]

    const platform = {
      models: {
        listRuntimeTargets: () => {
          const deferred = createDeferred()
          probes.push(deferred)
          return deferred.promise
        },
        list: async () => ({ ok: true, value: { models: [] } }),
      },
      tasks: {
        list: async () => ({ ok: true, value: { sessions: [] } }),
      },
    }

    const hostId = `host-force-${Date.now()}`
    const harness = createHarness({ useOverviewCatalog, runtime, hostId, platform })

    // 1. Out-of-order: probe 0 starts, forced probe 1 supersedes it and resolves FIRST, stale probe 0 resolves LAST.
    await harness.state.refresh(false)
    await harness.state.refresh(false, { forceRuntimeCatalog: true })
    assert.equal(probes.length, 2, 'forced refresh must start a new probe even when an older probe is in flight')

    probes[1].resolve(makeCatalogResponse(allFiveTargets))
    await flushMicrotasks()
    assert.deepEqual(
      harness.state.runtimeTargets.map(item => item.runtimeId).sort(),
      ['agy', 'aiden', 'claude-code', 'codex', 'dsh'],
    )

    probes[0].resolve(makeCatalogResponse(staleTwoTargets))
    await flushMicrotasks()
    assert.deepEqual(
      harness.state.runtimeTargets.map(item => item.runtimeId).sort(),
      ['agy', 'aiden', 'claude-code', 'codex', 'dsh'],
      'stale probe 0 must not overwrite newer probe 1',
    )

    // 2. In-order: probe 2 starts, forced probe 3 supersedes it, stale probe 2 resolves FIRST (must not drop probe 3 inFlight).
    void harness.state.refreshRuntimeCatalog()
    void harness.state.refreshRuntimeCatalog({ force: true })
    assert.equal(probes.length, 4)

    probes[2].resolve(makeCatalogResponse([allFiveTargets[0]]))
    await flushMicrotasks()
    assert.deepEqual(
      harness.state.runtimeTargets.map(item => item.runtimeId).sort(),
      ['agy', 'aiden', 'claude-code', 'codex', 'dsh'],
      'stale probe 2 resolving early must be ignored',
    )

    // Non-forced refresh while probe 3 is still pending must still coalesce onto probe 3!
    await harness.state.refresh(false)
    assert.equal(probes.length, 4, 'stale probe 2 finishing must not clear in-flight tracking for newer probe 3')

    probes[3].resolve(makeCatalogResponse(refreshedSingleTarget))
    await flushMicrotasks()
    assert.deepEqual(
      harness.state.runtimeTargets.map(item => item.model.ref.modelId).sort(),
      ['gemini-3.5-pro', 'gpt-5.4'],
    )
  } finally {
    cleanup()
    resetConversationSwrCacheForTests()
  }
})

test('transient probe error/empty response never wipes non-empty runtimeTargets, while explicit Host switch resets cleanly', async () => {
  resetConversationSwrCacheForTests()
  const { useOverviewCatalog, runtime, cleanup } = await loadUseOverviewCatalogHook()
  try {
    const allFiveTargets = makeFiveRuntimeTargets()
    const hostBTargets = [makeTarget('codex', 'Codex', 'openai-b', 'openai-b', 'gpt-5.4-b', true)]
    const responses = [
      async () => makeCatalogResponse(allFiveTargets),
      async () => ({ ok: false, error: { code: 'timeout' } }),
      async () => {
        throw new Error('transient network timeout')
      },
      async () => makeCatalogResponse([]),
    ]
    const slowHostAProbe = createDeferred()
    responses.push(() => slowHostAProbe.promise)
    responses.push(async () => makeCatalogResponse(hostBTargets))

    let callIndex = 0
    const platform = {
      models: {
        listRuntimeTargets: () => {
          const handler = responses[callIndex++]
          return handler()
        },
        list: async () => ({ ok: true, value: { models: [] } }),
      },
      tasks: {
        list: async () => ({ ok: true, value: { sessions: [] } }),
      },
    }

    const hostA = `host-a-${Date.now()}`
    const hostB = `host-b-${Date.now()}`
    const harness = createHarness({ useOverviewCatalog, runtime, hostId: hostA, platform })

    // Initial valid probe populates all 5 runtimes.
    await harness.state.refresh(false)
    await flushMicrotasks()
    assert.equal(harness.state.runtimeTargets.length, 5)

    // Transient RPC error, thrown exception, and empty target list must preserve non-empty runtimeTargets.
    for (let i = 0; i < 3; i += 1) {
      await harness.state.refresh(false, { forceRuntimeCatalog: true })
      await flushMicrotasks()
      assert.equal(harness.state.runtimeTargets.length, 5)
    }

    // Start slow probe on hostA, then switch to hostB before it resolves.
    void harness.state.refreshRuntimeCatalog({ force: true })
    harness.setHostId(hostB)
    assert.deepEqual(harness.state.runtimeTargets, [], 'explicit Host switch must reset runtimeTargets')

    // Stale hostA probe resolving after Host switch must never pollute hostB.
    slowHostAProbe.resolve(makeCatalogResponse(allFiveTargets))
    await flushMicrotasks()
    assert.deepEqual(harness.state.runtimeTargets, [])
    assert.equal(readCachedCatalogSnapshot(hostB), undefined)

    // Subsequent refresh on hostB commits hostB's targets cleanly.
    await harness.state.refresh(false)
    await flushMicrotasks()
    assert.deepEqual(
      harness.state.runtimeTargets.map(item => item.model.ref.modelId),
      ['gpt-5.4-b'],
    )
  } finally {
    cleanup()
    resetConversationSwrCacheForTests()
  }
})

test('agy displays cleanly as Antigravity with RuntimeGlyph icon in RuntimeIconSwitcher across all 5 runtimes', () => {
  assert.equal(defaultRuntimeLabel('agy', 'AGY'), 'Antigravity')
  assert.equal(defaultRuntimeLabel('agy-local', 'AGY'), 'Antigravity')
  assert.equal(defaultRuntimeLabel('codex', 'Codex'), 'Codex')
  assert.equal(defaultRuntimeLabel('codex-ssh', 'Codex · SSH'), 'Codex · SSH')
  assert.equal(defaultRuntimeLabel('claude-code', 'Claude Code'), 'Claude Code')
  assert.equal(defaultRuntimeLabel('aiden', 'Aiden'), 'Aiden')
  assert.equal(defaultRuntimeLabel('dsh', 'DSH'), 'DSH')

  const html = renderToStaticMarkup(
    React.createElement(RuntimeIconSwitcher, {
      t: tZh,
      hasRuntimeCatalog: true,
      runtimes: [
        { id: 'codex', label: 'Codex' },
        { id: 'agy', label: 'AGY' },
        { id: 'claude-code', label: 'Claude Code' },
        { id: 'aiden', label: 'Aiden' },
        { id: 'dsh', label: 'DSH' },
      ],
      activeRuntimeId: 'agy',
      activeRuntimeLabel: 'AGY',
      open: true,
      onOpenChange: () => {},
      onSelectRuntime: () => {},
      triggerRef: { current: null },
    }),
  )

  assert.match(html, /aria-label="[^"]*Antigravity"/u)
  assert.match(html, /<span class="cx-model-option-name">Antigravity<\/span>/u)
  assert.doesNotMatch(html, /<span class="cx-model-option-name">AGY<\/span>/u)
  assert.match(html, /<svg class="cx-brand-icon" viewBox="0 0 16 16"/u)
  assert.doesNotMatch(html, /aria-disabled="true"/u)
})
