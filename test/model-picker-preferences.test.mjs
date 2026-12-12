import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const {
  MODEL_FAVORITE_FEATURE,
  MODEL_PINNED_FEATURE,
  MODEL_PREFERENCES_STORAGE_KEY,
  emptyModelPreferences,
  findCrossProviderModelSiblings,
  isHostPinnedOrFavoriteModel,
  isModelHidden,
  isModelPinned,
  modelPreferenceKey,
  readModelPreferences,
  resetModelPreferencesForTests,
  sortAndPartitionModels,
  toggleModelHidden,
  toggleModelPinned,
} = await import('../src/model-preferences.ts')
const { pickDefaultTarget } = await import('../src/runtime-targets.ts')
const { boundPersistedRuntimeTargets } = await import('../src/session-cache.ts')

function makeMemoryStorage() {
  const map = new Map()
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value))
    },
    removeItem: key => {
      map.delete(key)
    },
    raw: map,
  }
}

function makeModel(providerId, modelId, extra = {}) {
  return {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId, modelId },
    hostId: extra.hostId ?? 'host-local',
    label: extra.label ?? modelId,
    ...(extra.isDefault ? { isDefault: true } : {}),
    ...(extra.features ? { features: extra.features } : {}),
  }
}

function makeTarget(runtimeId, serviceId, serviceLabel, model, extra = {}) {
  return {
    runtimeId,
    runtimeLabel: extra.runtimeLabel ?? runtimeId,
    serviceId,
    serviceLabel,
    model,
    ...(extra.workspace ? { workspace: extra.workspace } : {}),
  }
}

test('pin/favorite respects Host model-pinned/v1 and model-favorite/v1 features and persists user overrides', () => {
  const storage = makeMemoryStorage()
  resetModelPreferencesForTests(storage)

  const regularA = makeModel('fm-aiden', 'gpt-6.1-terra')
  const hostPinned = makeModel('fm-aiden', 'gpt-6.1-sol', { features: [MODEL_PINNED_FEATURE] })
  const hostFav = makeModel('fm-aiden', 'gemini-4-neon', { features: [MODEL_FAVORITE_FEATURE] })
  const regularB = makeModel('fm-aiden', 'deepseek-v4')

  assert.equal(isHostPinnedOrFavoriteModel(regularA), false)
  assert.equal(isHostPinnedOrFavoriteModel(hostPinned), true)
  assert.equal(isHostPinnedOrFavoriteModel(hostFav), true)

  const initialPrefs = readModelPreferences(storage)
  assert.deepEqual(initialPrefs, emptyModelPreferences())

  // Host-advertised pinned & favorite models sort ahead of regular models while preserving catalog order.
  const initialSorted = sortAndPartitionModels([regularA, hostPinned, regularB, hostFav], initialPrefs)
  assert.deepEqual(
    initialSorted.visible.map(m => m.ref.modelId),
    ['gpt-6.1-sol', 'gemini-4-neon', 'gpt-6.1-terra', 'deepseek-v4'],
  )

  // User pins regularB -> persists to storage keyed by providerId + modelId and moves to very top.
  const afterPinB = toggleModelPinned(regularB, storage)
  assert.equal(isModelPinned(regularB, afterPinB), true)
  const storedRaw = JSON.parse(storage.getItem(MODEL_PREFERENCES_STORAGE_KEY))
  assert.equal(storedRaw.pinned[modelPreferenceKey(regularB.ref)], true)

  const afterReload = readModelPreferences(storage)
  const sortedAfterPinB = sortAndPartitionModels([regularA, hostPinned, regularB, hostFav], afterReload)
  assert.deepEqual(
    sortedAfterPinB.visible.map(m => m.ref.modelId),
    ['deepseek-v4', 'gpt-6.1-sol', 'gemini-4-neon', 'gpt-6.1-terra'],
  )

  // User explicitly unpins a Host-advertised pinned model -> persists explicit false override.
  const afterUnpinHost = toggleModelPinned(hostPinned, storage)
  assert.equal(isModelPinned(hostPinned, afterUnpinHost), false)
  assert.equal(afterUnpinHost.pinned[modelPreferenceKey(hostPinned.ref)], false)
  const sortedAfterUnpin = sortAndPartitionModels([regularA, hostPinned, regularB, hostFav], afterUnpinHost)
  assert.deepEqual(
    sortedAfterUnpin.visible.map(m => m.ref.modelId),
    ['deepseek-v4', 'gemini-4-neon', 'gpt-6.1-terra', 'gpt-6.1-sol'],
  )

  // Re-unpinning regularB removes its key cleanly.
  const afterUnpinB = toggleModelPinned(regularB, storage)
  assert.equal(isModelPinned(regularB, afterUnpinB), false)
  assert.equal(Object.hasOwn(afterUnpinB.pinned, modelPreferenceKey(regularB.ref)), false)
})

test('hide and restore persist cleanly and partition models without mutating catalog order', () => {
  const storage = makeMemoryStorage()
  resetModelPreferencesForTests(storage)

  const m1 = makeModel('openai', 'gpt-5.4')
  const m2 = makeModel('openai', 'gpt-5.4-mini')
  const m3 = makeModel('openai', 'o3-pro')

  const afterHide = toggleModelHidden(m2, storage)
  assert.equal(isModelHidden(m2, afterHide), true)
  assert.equal(isModelHidden(m1, afterHide), false)

  const reloaded = readModelPreferences(storage)
  const partitioned = sortAndPartitionModels([m1, m2, m3], reloaded)
  assert.deepEqual(partitioned.visible.map(m => m.ref.modelId), ['gpt-5.4', 'o3-pro'])
  assert.deepEqual(partitioned.hidden.map(m => m.ref.modelId), ['gpt-5.4-mini'])

  const afterUnhide = toggleModelHidden(m2, storage)
  assert.equal(isModelHidden(m2, afterUnhide), false)
  const restored = sortAndPartitionModels([m1, m2, m3], afterUnhide)
  assert.deepEqual(restored.visible.map(m => m.ref.modelId), ['gpt-5.4', 'gpt-5.4-mini', 'o3-pro'])
  assert.deepEqual(restored.hidden, [])
})

test('pickDefaultTarget and boundPersistedRuntimeTargets prioritize pinned/favorited models alongside isDefault', () => {
  const storage = makeMemoryStorage()
  resetModelPreferencesForTests(storage)

  const regular = makeTarget('codex', 'openai', 'OpenAI', makeModel('openai', 'gpt-5-regular'))
  const fav = makeTarget(
    'codex',
    'openai',
    'OpenAI',
    makeModel('openai', 'gpt-5-fav', { features: [MODEL_FAVORITE_FEATURE] }),
  )
  const explicitDefault = makeTarget(
    'codex',
    'openai',
    'OpenAI',
    makeModel('openai', 'gpt-5-default', { isDefault: true }),
  )

  // With explicit isDefault present, isDefault still wins.
  assert.equal(pickDefaultTarget([regular, fav, explicitDefault], emptyModelPreferences()), explicitDefault)
  // Without isDefault, Host favorite/pinned wins over arbitrary first entry.
  assert.equal(pickDefaultTarget([regular, fav], emptyModelPreferences()), fav)
  // If default is hidden, falls back to visible pinned target.
  const prefsWithHiddenDefault = toggleModelHidden(explicitDefault.model, storage)
  assert.equal(pickDefaultTarget([regular, fav, explicitDefault], prefsWithHiddenDefault), fav)

  // boundPersistedRuntimeTargets retains default AND pinned/favorited models ahead of regular models.
  const manyTargets = [
    ...Array.from(
      { length: 10 },
      (_, idx) => makeTarget('codex', 'openai', 'OpenAI', makeModel('openai', `regular-${idx}`)),
    ),
    fav,
    explicitDefault,
  ]
  const bounded = boundPersistedRuntimeTargets(manyTargets, 3, emptyModelPreferences())
  assert.deepEqual(
    bounded.map(t => t.model.ref.modelId),
    ['gpt-5-default', 'gpt-5-fav', 'regular-0'],
  )
})

test('findCrossProviderModelSiblings discovers same-model siblings across active runtime and cross-runtime services', () => {
  const aidenSolMain = makeModel(
    'fm-aiden',
    'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-sol',
    { hostId: 'h-codex' },
  )
  const traexSolAdmin = makeModel(
    'fm-traex',
    'fm-1dfff787aee618c2e446c911/traex/traex-local-fakemodel-admin/gpt-6.1-sol',
    { hostId: 'h-codex' },
  )
  const traexSolMatching = makeModel(
    'fm-traex',
    'fm-1dfff787aee618c2e446c911/traex/traex-fengzili-4188/gpt-6.1-sol',
    { hostId: 'h-codex' },
  )
  const aidenGemini = makeModel(
    'fm-aiden',
    'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gemini-4-neon',
    { hostId: 'h-codex' },
  )
  const agyGemini = makeModel('agy-local', 'gemini-4-neon', { hostId: 'agy-local', label: 'Gemini 4 Neon' })
  const sshGemini = makeModel('fm-ssh', 'gemini-4-neon', { hostId: 'ssh-host-1' })
  const uniqueOnly = makeModel('fm-aiden', 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/unique-only-model', {
    hostId: 'h-codex',
  })

  const codexTargets = [
    makeTarget('codex', 'fm-aiden', 'Aiden（fakemodel）', aidenSolMain, { runtimeLabel: 'Codex' }),
    makeTarget('codex', 'fm-traex', 'TraeX（fakemodel）', traexSolAdmin, { runtimeLabel: 'Codex' }),
    makeTarget('codex', 'fm-traex', 'TraeX（fakemodel）', traexSolMatching, { runtimeLabel: 'Codex' }),
    makeTarget('codex', 'fm-aiden', 'Aiden（fakemodel）', aidenGemini, { runtimeLabel: 'Codex' }),
    makeTarget('codex', 'fm-aiden', 'Aiden（fakemodel）', uniqueOnly, { runtimeLabel: 'Codex' }),
  ]
  const allTargets = [
    ...codexTargets,
    makeTarget('agy', 'agy-local', 'AGY', agyGemini, { runtimeLabel: 'Antigravity' }),
    makeTarget('codex-ssh', 'fm-ssh', 'SSH Remote', sshGemini, {
      runtimeLabel: 'Codex SSH',
      workspace: { kind: 'ssh', cwd: '/remote/work' },
    }),
  ]

  // 1. Same-runtime siblings match gpt-6.1-sol across Aiden & TraeX and prefer matching account.
  const solSiblings = findCrossProviderModelSiblings({
    model: aidenSolMain,
    hasRuntimeCatalog: true,
    activeRuntimeId: 'codex',
    activeServiceId: 'fm-aiden',
    runtimeScopedTargets: codexTargets,
    allRuntimeTargets: allTargets,
  })
  assert.equal(solSiblings.length, 2)
  assert.equal(solSiblings[0].serviceId, 'fm-aiden')
  assert.equal(solSiblings[0].current, true)
  assert.equal(solSiblings[1].serviceId, 'fm-traex')
  assert.equal(solSiblings[1].current, false)
  assert.equal(solSiblings[1].model.ref.modelId, traexSolMatching.ref.modelId)

  // 2. Cross-runtime siblings match gemini-4-neon across Aiden & AGY while excluding incompatible SSH workspace.
  const geminiSiblings = findCrossProviderModelSiblings({
    model: aidenGemini,
    hasRuntimeCatalog: true,
    activeRuntimeId: 'codex',
    activeServiceId: 'fm-aiden',
    runtimeScopedTargets: codexTargets,
    allRuntimeTargets: allTargets,
  })
  assert.deepEqual(
    geminiSiblings.map(s => ({ serviceId: s.serviceId, current: s.current, sameRuntime: s.sameRuntime })),
    [
      { serviceId: 'fm-aiden', current: true, sameRuntime: true },
      { serviceId: 'agy-local', current: false, sameRuntime: false },
    ],
  )

  // 3. Single-provider model returns empty siblings list.
  const uniqueSiblings = findCrossProviderModelSiblings({
    model: uniqueOnly,
    hasRuntimeCatalog: true,
    activeRuntimeId: 'codex',
    activeServiceId: 'fm-aiden',
    runtimeScopedTargets: codexTargets,
    allRuntimeTargets: allTargets,
  })
  assert.deepEqual(uniqueSiblings, [])

  // 4. Flat models mode (without runtimeTargets) also discovers cross-provider siblings.
  const flatSiblings = findCrossProviderModelSiblings({
    model: makeModel('openai', 'gpt-5.4'),
    hasRuntimeCatalog: false,
    models: [
      makeModel('openai', 'gpt-5.4'),
      makeModel('openrouter', 'openai/gpt-5.4'),
      makeModel('anthropic', 'claude-sonnet-4-6'),
    ],
  })
  assert.deepEqual(
    flatSiblings.map(s => ({ serviceId: s.serviceId, current: s.current })),
    [
      { serviceId: 'openai', current: true },
      { serviceId: 'openrouter', current: false },
    ],
  )
})

test('model picker stylesheets adhere to CSS guardrails (zero !important, zero .cxr- piercing, reduced motion)', async () => {
  const [settingsCss, actionsCss] = await Promise.all([
    readFile(new URL('../src/composer-settings.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/model-picker-actions.css', import.meta.url), 'utf8'),
  ])

  for (const [name, css] of [['composer-settings.css', settingsCss], ['model-picker-actions.css', actionsCss]]) {
    assert.doesNotMatch(css, /!important/u, `${name} must not contain !important`)
    assert.doesNotMatch(css, /\.cxr-/u, `${name} must not pierce Host .cxr- classes`)
  }
  assert.match(actionsCss, /@media \(prefers-reduced-motion: reduce\)/u)
  assert.match(actionsCss, /@media \(pointer: coarse\)/u)
  assert.match(actionsCss, /\.cx-model-provider-strip\s*\{[^}]*flex-direction:\s*row/u)
  assert.match(actionsCss, /\.cx-model-provider-tooltip\s*\{[^}]*position:\s*fixed/u)
})

test('model picker panel & flyout render provider icons directly on rows and horizontal icon-only strip with tooltip', async () => {
  const [panelSrc, flyoutSrc] = await Promise.all([
    readFile(new URL('../src/model-picker-panel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/model-picker-flyout.tsx', import.meta.url), 'utf8'),
  ])
  // Row switcher renders currentProviderSibling.leading instead of ExpandChevronGlyph.
  assert.match(panelSrc, /cx-model-action-provider-icon/u)
  assert.match(panelSrc, /currentProviderSibling\.leading/u)
  const expandButtonMatch = /<button\b[\s\S]*?data-action='expand'[\s\S]*?<\/button>/u.exec(panelSrc)
  assert.ok(expandButtonMatch, 'expected provider switcher button in model-picker-panel.tsx')
  assert.doesNotMatch(expandButtonMatch[0], /ExpandChevronGlyph/u)
  // Provider flyout is horizontal icon-only with accessible aria-label & fixed role="tooltip".
  assert.match(flyoutSrc, /aria-orientation='horizontal'/u)
  assert.match(flyoutSrc, /className='cx-model-provider-tooltip'/u)
  assert.match(flyoutSrc, /role='tooltip'/u)
})
