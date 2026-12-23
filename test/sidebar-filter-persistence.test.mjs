import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  },
})

function createHookHarness(runtimeKey) {
  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || prev.some((v, i) => !Object.is(v, next[i]))
  let cursor = 0
  const slots = []
  const pendingEffects = []
  let latestProps
  let lastResult
  let renderer

  const runtime = {
    useState(initial) {
      const idx = cursor++
      if (!(idx in slots)) slots[idx] = { value: typeof initial === 'function' ? initial() : initial }
      const setState = next => {
        const prev = slots[idx].value
        const resolved = typeof next === 'function' ? next(prev) : next
        if (!Object.is(prev, resolved)) slots[idx].value = resolved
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
      const prev = slots[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        pendingEffects.push({ idx, effect, deps })
      }
    },
  }

  globalThis[runtimeKey] = runtime

  const flushEffects = () => {
    while (pendingEffects.length > 0) {
      const item = pendingEffects.shift()
      const prev = slots[item.idx]
      if (prev?.cleanup) prev.cleanup()
      const cleanup = item.effect()
      slots[item.idx] = { deps: item.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
    }
  }

  return {
    mount(fn, props) {
      renderer = fn
      latestProps = props
      cursor = 0
      lastResult = renderer(latestProps)
      flushEffects()
      return lastResult
    },
    rerender(props = latestProps) {
      latestProps = props
      cursor = 0
      lastResult = renderer(latestProps)
      flushEffects()
      return lastResult
    },
    unmount() {
      for (const slot of slots) {
        if (slot?.cleanup) slot.cleanup()
      }
      slots.length = 0
      pendingEffects.length = 0
    },
    get current() {
      return lastResult
    },
  }
}

async function loadHookModule() {
  const runtimeKey = '__testSidebarFilterReactRuntime'
  globalThis[runtimeKey] ??= {
    useEffect: () => {},
    useRef: initial => ({ current: initial }),
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  }
  const srcPath = new URL('../src/use-sidebar-filters.ts', import.meta.url)
  const raw = await readFile(srcPath, 'utf8')
  const rewritten = raw
    .replace(
      "import { useEffect, useRef, useState } from 'cordisx/react'",
      `const useEffect = (...a) => globalThis.${runtimeKey}.useEffect(...a)\nconst useRef = (...a) => globalThis.${runtimeKey}.useRef(...a)\nconst useState = (...a) => globalThis.${runtimeKey}.useState(...a)`,
    )
    .replace(/from '\.\/([^']+)\.js'/g, (_, rel) => `from '${new URL(`../src/${rel}.ts`, import.meta.url).href}'`)
  const transpiled = ts.transpileModule(rewritten, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText
  const mod = await import(`data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`)
  return { mod, runtimeKey }
}

const { createConversationSidebarFilterRegistry } = await import('../src/conversation-sidebar-filter-contract.ts')
const { buildMeshNodeCatalog } = await import('../src/mesh-peer-meta.ts')
const { messages } = await import('../src/locales.ts')

const makeT = () => {
  const dict = messages(0)
  return k => dict[k] ?? k
}

function makeMemoryStorage() {
  const map = new Map()
  return {
    map,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v))
    },
    removeItem: k => {
      map.delete(k)
    },
  }
}

function makeModel(providerId, modelId) {
  return {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId, modelId },
    hostId: providerId.startsWith('mesh:') ? providerId.split(':')[1] : 'local',
    label: modelId,
    isDefault: false,
  }
}

function makeSession(id, providerId) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId, remoteSessionId: id },
    hostId: providerId.startsWith('mesh:') ? providerId.split(':')[1] : 'local',
    model: { providerId, modelId: 'm1' },
    cwd: '/repo/demo',
    state: 'active',
    title: `Session ${id}`,
    updatedAt: '2026-12-22T12:00:00.000Z',
  }
}

test('read/write persisted sidebar filter values round-trip, clean empty, handle corruption and size cap', async () => {
  const { mod } = await loadHookModule()
  const store = makeMemoryStorage()
  const key = mod.buildSidebarFiltersStorageKey('cordisx-service')
  assert.equal(key, 'cordisx.conversations.sidebar-filters.v1:cordisx-service')

  mod.writePersistedSidebarFilterValues(key, { 'mesh:device': ['local'], empty: undefined }, store)
  assert.deepEqual(mod.readPersistedSidebarFilterValues(key, store), { 'mesh:device': ['local'] })

  mod.writePersistedSidebarFilterValues(key, {}, store)
  assert.equal(store.map.has(key), false)

  store.setItem(key, '{bad-json')
  assert.deepEqual(mod.readPersistedSidebarFilterValues(key, store), {})

  store.setItem(key, JSON.stringify(['not-an-object']))
  assert.deepEqual(mod.readPersistedSidebarFilterValues(key, store), {})

  store.setItem(key, 'x'.repeat(20 * 1024))
  assert.deepEqual(mod.readPersistedSidebarFilterValues(key, store), {})
})

test('useSidebarFilters persists mesh:device per hostId, clears on inactive/reset, skips when no hostId, respects controlledMeshNodeFilter', async () => {
  const { mod, runtimeKey } = await loadHookModule()
  const store = makeMemoryStorage()
  const registry = createConversationSidebarFilterRegistry()
  const models = [makeModel('openai', 'gpt-5'), makeModel('mesh:node_peer1:openai', 'gpt-5')]
  const sessions = [makeSession('s-local', 'openai'), makeSession('s-peer', 'mesh:node_peer1:openai')]
  const meshCatalog = buildMeshNodeCatalog({ targets: [], models, sessions })

  const runHarness = props => {
    const result = mod.useSidebarFilters({
      t: makeT(),
      hostId: props.hostId,
      storage: store,
      sessions,
      models,
      runtimeTargets: [],
      searchTerm: '',
      meshCatalog,
      registry,
      controlledMeshNodeFilter: props.controlledMeshNodeFilter,
    })
    mod.useSidebarServerQuerySync(result.serverQuery, props.onQuery)
    return result
  }

  const h1 = createHookHarness(runtimeKey)
  h1.mount(runHarness, { hostId: 'host-a' })
  assert.equal(h1.current.hasActiveFilters, false)

  h1.current.setFilterValue('mesh:device', ['local'])
  h1.rerender()
  assert.equal(h1.current.hasActiveFilters, true)
  assert.deepEqual(h1.current.serverQuery.providerIds, ['openai'])
  const storageKey = mod.buildSidebarFiltersStorageKey('host-a')
  assert.deepEqual(JSON.parse(store.getItem(storageKey)), { 'mesh:device': ['local'] })

  // Remount restores persisted filter AND fires useSidebarServerQuerySync on mount.
  h1.unmount()
  const syncedQueries = []
  const h2 = createHookHarness(runtimeKey)
  h2.mount(runHarness, { hostId: 'host-a', onQuery: q => syncedQueries.push(q) })
  assert.equal(h2.current.hasActiveFilters, true)
  assert.deepEqual(h2.current.activeItems[0].value, ['local'])
  assert.deepEqual(syncedQueries, [{ providerIds: ['openai'] }])

  // Setting back to inactive value [] removes persisted entry.
  h2.current.setFilterValue('mesh:device', [])
  h2.rerender()
  assert.equal(store.map.has(storageKey), false)

  // Re-persist and verify resetFilter clears storage.
  h2.current.setFilterValue('mesh:device', ['local'])
  h2.rerender()
  assert.equal(store.map.has(storageKey), true)
  h2.current.resetFilter('mesh:device')
  h2.rerender()
  assert.equal(store.map.has(storageKey), false)

  // Omitting hostId does not write to storage.
  const beforeSize = store.map.size
  h2.rerender({ hostId: undefined })
  h2.current.setFilterValue('mesh:device', ['local'])
  h2.rerender({ hostId: undefined })
  assert.equal(store.map.size, beforeSize)

  // Controlled meshNodeFilter is not overridden by persisted storage.
  h2.unmount()
  mod.writePersistedSidebarFilterValues(storageKey, { 'mesh:device': ['local'] }, store)
  const h3 = createHookHarness(runtimeKey)
  h3.mount(runHarness, {
    hostId: 'host-a',
    controlledMeshNodeFilter: { kind: 'node', nodeId: 'node_peer1' },
  })
  assert.deepEqual(h3.current.activeItems[0].value, ['node:node_peer1'])
  h3.unmount()
})
