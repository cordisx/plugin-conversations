import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

async function loadSessionCacheWithMockStorage() {
  const storageMap = new Map()
  const mockStorage = {
    get length() {
      return storageMap.size
    },
    key(index) {
      return [...storageMap.keys()][index] ?? null
    },
    getItem(k) {
      return storageMap.has(k) ? storageMap.get(k) : null
    },
    setItem(k, v) {
      storageMap.set(k, String(v))
    },
    removeItem(k) {
      storageMap.delete(k)
    },
    clear() {
      storageMap.clear()
    },
  }
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: mockStorage,
  })

  const source = await readFile(new URL('../src/session-cache.ts', import.meta.url), 'utf8')
  const nativeMetaStub = `data:text/javascript;base64,${
    Buffer.from('export function readNativeSessionMetadata() { return { pinned: false, archived: false }; }').toString(
      'base64',
    )
  }`
  const sessionStub = `data:text/javascript;base64,${
    Buffer.from('export function key(ref) { return `${ref.providerId}:${ref.remoteSessionId}`; }').toString('base64')
  }`
  const reconcileStub = `data:text/javascript;base64,${
    Buffer.from('export function reconcileHostTurns(turns) { return turns; }').toString('base64')
  }`

  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText
    .replaceAll("'./native-session-metadata.js'", `'${nativeMetaStub}'`)
    .replaceAll("'./session.js'", `'${sessionStub}'`)
    .replaceAll("'./turn-reconciliation.js'", `'${reconcileStub}'`)

  const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
  return {
    mod,
    storageMap,
    restore() {
      mod.resetConversationSwrCacheForTests()
      if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage)
      else delete globalThis.localStorage
    },
  }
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

test('SWR catalog cache preserves all ready runtimes in memory and across localStorage cold reload', async () => {
  const { mod, storageMap, restore } = await loadSessionCacheWithMockStorage()
  try {
    const targets = []
    for (let i = 0; i < 342; i += 1) {
      targets.push(makeTarget('codex', 'Codex', 'openrouter', 'openrouter', `codex-model-${i}`, i === 0))
    }
    for (let i = 0; i < 309; i += 1) {
      targets.push(
        makeTarget('claude-code', 'Claude Code', 'claude-code-local', 'native:claude-code', `claude-${i}`, i === 0),
      )
    }
    for (let i = 0; i < 334; i += 1) {
      targets.push(makeTarget('dsh', 'DSH', 'acp-dsh-openrouter', 'openrouter', `dsh-${i}`, i === 0))
    }
    targets.push(makeTarget('agy', 'AGY', 'agy-local', 'native:agy', 'gemini-4-neon', true))
    targets.push(makeTarget('aiden', 'Aiden', 'acp-aiden', 'native:aiden', 'gpt-6.1-sol', true))
    const models = targets.map(t => t.model)

    const written = mod.writeCachedCatalogSnapshot('host-multi', {
      runtimeTargets: targets,
      models,
      catalogLoaded: true,
    })

    // In-memory cache must keep the full catalog without slicing away non-Codex runtimes.
    assert.equal(written.runtimeTargets.length, targets.length)
    assert.equal(written.models.length, models.length)
    assert.deepEqual(
      [...new Set(written.runtimeTargets.map(t => t.runtimeId))].sort(),
      ['agy', 'aiden', 'claude-code', 'codex', 'dsh'],
    )

    // Persisted localStorage snapshot must still retain ALL 5 runtimes + their matching models on cold reload.
    const rawPersisted = storageMap.get('cordisx.conversations.swr.catalog.v1:host-multi')
    assert.ok(rawPersisted, 'expected catalog snapshot in localStorage')
    const persisted = JSON.parse(rawPersisted)
    assert.ok(persisted.runtimeTargets.length <= 120)
    assert.deepEqual(
      [...new Set(persisted.runtimeTargets.map(t => t.runtimeId))].sort(),
      ['agy', 'aiden', 'claude-code', 'codex', 'dsh'],
    )

    // Every persisted runtimeTarget model must exist in persisted.models so selectedModel resolves immediately.
    const modelKeys = new Set(persisted.models.map(m => JSON.stringify([m.hostId, m.ref.providerId, m.ref.modelId])))
    for (const target of persisted.runtimeTargets) {
      const targetKey = JSON.stringify([target.model.hostId, target.model.ref.providerId, target.model.ref.modelId])
      assert.ok(modelKeys.has(targetKey), `missing persisted model for ${target.runtimeId}:${target.model.ref.modelId}`)
    }
  } finally {
    restore()
  }
})

test('composer Model Provider and Model trigger icons match at exact 16px across new chat and session views', async () => {
  const [createMenusSrc, chatToolbarSrc, composerCss] = await Promise.all([
    readFile(new URL('../src/create-target-menus.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-toolbar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer.css', import.meta.url), 'utf8'),
  ])

  // New-chat composer trigger buttons both pass size={16}.
  assert.match(createMenusSrc, /<ProviderGlyph[\s\S]*?size=\{16\}/u)
  assert.match(
    createMenusSrc,
    /<ModelGlyph\s+providerId=\{selectedModel\.ref\.providerId\}\s+modelId=\{selectedModel\.ref\.modelId\}\s+label=\{selectedModelDisplay\?\.modelName \?\? selectedModel\.label\}\s+size=\{16\}\s*\/>/u,
  )

  // Session composer trigger buttons (both pending modelChange and active model menu) pass size={16}.
  assert.match(chatToolbarSrc, /<ProviderGlyph[\s\S]*?size=\{16\}/u)
  const chatModelTriggerGlyphs = chatToolbarSrc.match(
    /<ModelGlyph\s+providerId=\{currentProvider\}\s+modelId=\{selection\.modelId\}\s+label=\{modelLabel\}\s+size=\{16\}\s*\/>/gu,
  )
  assert.equal(chatModelTriggerGlyphs?.length, 2, 'both session model trigger paths must pass size={16}')

  // Composer CSS must keep .cx-model-trigger .cx-brand-icon at 16px x 16px (never shrinking to 14px).
  assert.match(composerCss, /\.cx-model-trigger \.cx-brand-icon\s*\{\s*width:\s*16px;\s*height:\s*16px;\s*\}/u)
  assert.doesNotMatch(composerCss, /\.cx-model-trigger \.cx-brand-icon\s*\{[^}]*14px/u)
})

test('CreateComposer selectRuntime switches cleanly even when matchedTarget is missing and clears stale remote state', async () => {
  const [createComposerSrc, createMenusSrc, subcardSrc] = await Promise.all([
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-target-menus.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-subcard.tsx', import.meta.url), 'utf8'),
  ])

  assert.match(createComposerSrc, /if \(runtimeId !== activeRuntimeId \|\| !matchedTarget\)/u)
  assert.match(
    createComposerSrc,
    /if \(isLocalRuntimeTarget\(nextTarget\)\) lastRemoteSelectionRef\.current = undefined/u,
  )
  // Model selection must always update providerFilter so switching runtimes/services never leaves a stale filter.
  assert.match(createMenusSrc, /setChosen\(selectedKey\)\s+setProviderFilter\(m\.ref\.providerId\)/u)
  assert.doesNotMatch(createMenusSrc, /if \(!providerFilter\) setProviderFilter\(m\.ref\.providerId\)/u)
  // RuntimeIconSwitcher remains enabled whenever runtimes are present (never disabled when >= 2).
  assert.match(subcardSrc, /const isDisabled = disabled \|\| runtimes\.length === 0/u)
})
