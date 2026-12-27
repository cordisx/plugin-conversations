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

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = () => new Promise(resolve => setImmediate(resolve))

async function withTimeout(promise, ms, message) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function createHookHarness(runtimeKey) {
  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || prev.some((v, i) => !Object.is(v, next[i]))
  let cursor = 0
  let rendering = false
  let dirty = false
  let unmounted = false
  const slots = []
  const pendingEffects = []
  let onStateChange = () => {}

  const runtime = {
    useState(initial) {
      const idx = cursor++
      if (!(idx in slots)) slots[idx] = { value: typeof initial === 'function' ? initial() : initial }
      const setState = next => {
        if (unmounted) return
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
    useCallback(fn, deps) {
      const idx = cursor++
      if (!(idx in slots) || depsChanged(slots[idx].deps, deps)) {
        slots[idx] = { fn, deps }
      }
      return slots[idx].fn
    },
    useEffect(effect, deps) {
      const idx = cursor++
      if (!(idx in slots) || depsChanged(slots[idx].deps, deps)) {
        const slot = slots[idx] ?? { deps, cleanup: undefined }
        slot.deps = deps
        slots[idx] = slot
        pendingEffects.push(() => {
          if (unmounted) return
          slot.cleanup?.()
          slot.cleanup = undefined
          const nextCleanup = effect()
          if (unmounted) nextCleanup?.()
          else slot.cleanup = nextCleanup
        })
      }
    },
    unmount() {
      unmounted = true
      pendingEffects.length = 0
      for (const slot of slots) {
        slot?.cleanup?.()
        if (slot) slot.cleanup = undefined
      }
      slots.length = 0
    },
    setOnStateChange(fn) {
      onStateChange = fn
    },
    render(fn) {
      if (unmounted) return undefined
      let out
      let guard = 0
      do {
        dirty = false
        cursor = 0
        rendering = true
        try {
          out = fn()
        } finally {
          rendering = false
        }
        guard += 1
      } while (dirty && guard < 10)
      while (!unmounted && pendingEffects.length > 0) pendingEffects.shift()()
      return out
    },
  }
  globalThis[runtimeKey] = runtime
  return runtime
}

async function importWithMockReact(sourcePath, runtimeKey, specifier) {
  const srcBase = new URL('../src/', import.meta.url).href
  const source = await readFile(sourcePath, 'utf8')
  let patched = source
    .replace(
      /import\s+\{[^}]*\}\s+from\s+'cordisx\/react'/gu,
      `const { useState, useRef, useCallback, useEffect, useLayoutEffect } = globalThis.${runtimeKey}`,
    )
    .replace(/import\s+type\s+\{[^}]*\}\s+from\s+'cordisx\/react'/gu, '')
  if (specifier === 'use-overview-catalog.ts') {
    const rawStream = await readFile(new URL('../src/live-session-stream.ts', import.meta.url), 'utf8')
    const rewrittenStream = rawStream
      .replace(
        /import\s+\{[^}]*\}\s+from\s+'cordisx\/react'/gu,
        `const { useState, useRef, useCallback, useEffect, useLayoutEffect } = globalThis.${runtimeKey}`,
      )
      .replaceAll("'./", `'${srcBase}`)
      .replaceAll(".js'", ".ts'")
    const streamJs = ts.transpileModule(rewrittenStream, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText
    const streamUrl = `data:text/javascript;base64,${Buffer.from(streamJs).toString('base64')}`
    patched = patched.replace(/'\.\/live-session-stream\.js'/u, `'${streamUrl}'`)
  }
  if (specifier === 'use-chat-history.ts') {
    patched = patched.replace(
      "import { reconcilePendingContinuationOnMount } from './chat-composer-controls.js'",
      'const reconcilePendingContinuationOnMount = async () => {}',
    )
  }
  patched = patched.replaceAll("'./", `'${srcBase}`).replaceAll(".js'", ".ts'")
  const transpiled = ts.transpileModule(patched, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
    fileName: specifier,
  }).outputText
  return await import(`data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`)
}

test('useChatPaneMount starts read() in parallel before Notebook.open resolves', async () => {
  const runtimeKey = `__cxChatMountParallel_${Math.random().toString(36).slice(2)}`
  const runtime = createHookHarness(runtimeKey)
  const mod = await importWithMockReact(
    new URL('../src/use-chat-history.ts', import.meta.url),
    runtimeKey,
    'use-chat-history.ts',
  )

  try {
    const openDef = deferred()
    const readDef = deferred()
    const hydratedDef = deferred()
    const markedOkDef = deferred()
    let readStartedBeforeOpenResolved = false
    let openResolved = false
    let hydratedBook = false
    let markedOk = false

    const documents = {
      load: async () => {
        await openDef.promise
        openResolved = true
        return { status: 'missing' }
      },
      save: async () => ({ status: 'saved', revision: 1 }),
    }
    const target = { providerId: 'openai', remoteSessionId: 's-parallel' }
    const aliveRef = { current: false }

    runtime.useLayoutEffect = runtime.useEffect
    runtime.render(() =>
      mod.useChatPaneMount({
        t: k => k,
        platform: {},
        documents,
        target,
        runtimeTargets: [],
        aliveRef,
        setBook: () => {
          hydratedBook = true
          hydratedDef.resolve()
        },
        setDraft: () => {},
        loadAnnotationsFromBook: () => {},
        loadQuotesFromBook: () => ({}),
        loadTargetStateFromBook: () => {},
        read: () => {
          readStartedBeforeOpenResolved = !openResolved
          return readDef.promise
        },
        markInitialReadOk: () => {
          markedOk = true
          markedOkDef.resolve()
        },
        showError: () => {},
        sync: () => {},
      })
    )

    await flush()
    assert.equal(readStartedBeforeOpenResolved, true, 'read() must start before Notebook.open resolves')
    assert.equal(hydratedBook, false)

    openDef.resolve()
    await withTimeout(hydratedDef.promise, 2000, 'timed out waiting for notebook hydration')
    assert.equal(hydratedBook, true, 'notebook state must hydrate without waiting on read()')
    assert.equal(markedOk, false)

    readDef.resolve({
      contract: 'cordisx.platform-session/v1',
      schemaVersion: 1,
      ref: target,
      hostId: 'local',
      model: { providerId: 'openai', modelId: 'gpt-5' },
      cwd: '/repo',
      state: 'active',
      turns: [],
    })
    await withTimeout(markedOkDef.promise, 2000, 'timed out waiting for markInitialReadOk')
    assert.equal(markedOk, true)
  } finally {
    runtime.unmount()
    delete globalThis[runtimeKey]
  }
})

test('useOverviewCatalog.refresh applies Page 1 sessions before ungroupedOnly top-up resolves', async () => {
  const runtimeKey = `__cxCatalogParallel_${Math.random().toString(36).slice(2)}`
  const runtime = createHookHarness(runtimeKey)
  const mod = await importWithMockReact(
    new URL('../src/use-overview-catalog.ts', import.meta.url),
    runtimeKey,
    'use-overview-catalog.ts',
  )
  const { ArchivedMutationTracker } = await import('../src/archived-sessions.ts')
  const { emptyOrganizationState } = await import('../src/organization.ts')

  const makeSession = (id, groupName) => ({
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: id },
    hostId: 'local',
    model: { providerId: 'openai', modelId: 'gpt-5' },
    cwd: '/repo',
    state: 'active',
    title: `S ${id}`,
    ...(groupName ? { groupName } : {}),
    updatedAt: '2026-12-23T00:00:00Z',
  })

  const topUpDef = deferred()
  const page1Sessions = [makeSession('p1-1', 'cordisx'), makeSession('p1-2', 'cordisx')]
  const extraSessions = [makeSession('u-1'), makeSession('u-2')]
  const platform = {
    models: { list: async () => ({ ok: true, value: { models: [] } }) },
    tasks: {
      list: async input => {
        if (input?.ungroupedOnly) return await topUpDef.promise
        return {
          ok: true,
          value: {
            sessions: page1Sessions,
            nextCursor: 'cur-2',
            ungroupedCount: 10,
            nativeGroups: [{ id: 'ng:cordisx', name: 'cordisx', sessionCount: 2 }],
            nativeProjects: [],
          },
        }
      },
    },
  }
  const org = emptyOrganizationState()
  const noop = () => {}
  let current
  const render = () =>
    runtime.render(() =>
      mod.useOverviewCatalog({
        t: k => k,
        platform,
        hostId: `host-parallel-${Date.now()}`,
        caps: ['tasks.catalog.read'],
        liveRef: { current: true },
        orgStoreRef: { current: { state: org } },
        archiveGuardRef: { current: new ArchivedMutationTracker() },
        getChosenModel: () => '',
        chooseModel: noop,
        setProviderFilter: noop,
        mutateOrg: noop,
        setError: noop,
      })
    )
  runtime.useLayoutEffect = runtime.useEffect
  runtime.setOnStateChange(() => {
    current = render()
  })
  current = render()

  try {
    const refreshPromise = current.refresh(false)
    for (let i = 0; i < 50 && !current.sessions.some(s => s.ref.remoteSessionId === 'p1-1'); i += 1) {
      await flush()
    }
    assert.ok(
      current.sessions.some(s => s.ref.remoteSessionId === 'p1-1'),
      'Page 1 sessions must be visible before ungroupedOnly top-up resolves',
    )

    topUpDef.resolve({ ok: true, value: { sessions: extraSessions, ungroupedCount: 10 } })
    await refreshPromise
    current = render()
    assert.ok(current.sessions.some(s => s.ref.remoteSessionId === 'u-1'))
    assert.ok(current.sessions.some(s => s.ref.remoteSessionId === 'u-2'))
  } finally {
    runtime.unmount()
    delete globalThis[runtimeKey]
  }
})
