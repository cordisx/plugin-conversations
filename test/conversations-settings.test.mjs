import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  },
})

const {
  COMPOSER_STATUS_LAYOUT_STORAGE_KEY,
  DEFAULT_COMPOSER_STATUS_LAYOUT,
  moveStatusItem,
  normalizeComposerStatusLayout,
  readPersistedStatusLayout,
  reconcileStatusLayout,
  resetStatusLayout,
  resolveInitialComposerStatusLayout,
  setBottomSubcardCollapsed,
  setDefaultBottomSubcardCollapsed,
  setDefaultTopBarCollapsed,
  setTopBarCollapsed,
  subscribeComposerStatusLayout,
  toggleStatusItemVisibility,
  writePersistedStatusLayout,
} = await import('../src/composer-status-layout.ts')

const {
  createComposerStatusBarRegistry,
} = await import('../src/composer-status-bar.ts')

const { BUILTIN_COMPOSER_STATUS_ITEMS } = await import('../src/composer-status-builtins.tsx')

const {
  CONVERSATIONS_UI_PREFERENCES_STORAGE_KEY,
  DEFAULT_CONVERSATIONS_UI_PREFERENCES,
  normalizeConversationsUiPreferences,
  readConversationsUiPreferences,
  resetConversationsUiPreferences,
  setShowSessionTimeline,
  subscribeConversationsUiPreferences,
  writeConversationsUiPreferences,
} = await import('../src/conversations-ui-preferences.ts')

const { ConversationsSettingsPage } = await import('../src/conversations-settings-page.tsx')
const { messages } = await import('../src/locales.ts')

function makeTranslator(index) {
  const catalog = messages(index)
  return key => catalog[key] ?? `[[${key}]]`
}

function makeMemoryStorage() {
  const store = new Map()
  return {
    store,
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v)
    },
    removeItem: k => {
      store.delete(k)
    },
    clear: () => {
      store.clear()
    },
  }
}

test('default top/bottom composer dock collapse switches integrate seamlessly with manual expand/collapse and reset', () => {
  const storage = makeMemoryStorage()

  // Enabling default collapse sets both defaultTopCollapsed and topCollapsed.
  const withDefaultTop = setDefaultTopBarCollapsed(DEFAULT_COMPOSER_STATUS_LAYOUT, true)
  assert.equal(withDefaultTop.defaultTopCollapsed, true)
  assert.equal(withDefaultTop.topCollapsed, true)

  const withDefaultBoth = setDefaultBottomSubcardCollapsed(withDefaultTop, true)
  assert.equal(withDefaultBoth.defaultBottomCollapsed, true)
  assert.equal(withDefaultBoth.bottomCollapsed, true)

  // Manual expand inside a chat clears topCollapsed/bottomCollapsed while keeping defaults intact.
  const manuallyExpanded = setBottomSubcardCollapsed(setTopBarCollapsed(withDefaultBoth, false), false)
  assert.equal(manuallyExpanded.topCollapsed, false)
  assert.equal(manuallyExpanded.bottomCollapsed, false)
  assert.equal(manuallyExpanded.defaultTopCollapsed, true)
  assert.equal(manuallyExpanded.defaultBottomCollapsed, true)

  // Persist and verify round-trip.
  writePersistedStatusLayout(manuallyExpanded, storage)
  const reloaded = readPersistedStatusLayout(storage)
  assert.deepEqual(reloaded, manuallyExpanded)

  // Fresh composer mount applies defaultTopCollapsed/defaultBottomCollapsed -> collapsed!
  const initialForNewChat = resolveInitialComposerStatusLayout(reloaded)
  assert.equal(initialForNewChat.topCollapsed, true)
  assert.equal(initialForNewChat.bottomCollapsed, true)

  // When default collapse is turned off, manual collapse persistence is preserved cleanly.
  const defaultOff = setDefaultTopBarCollapsed(setDefaultBottomSubcardCollapsed(reloaded, false), false)
  assert.equal(defaultOff.defaultTopCollapsed, false)
  assert.equal(defaultOff.topCollapsed, false)
  const manualCollapseOnly = setTopBarCollapsed(defaultOff, true)
  assert.equal(resolveInitialComposerStatusLayout(manualCollapseOnly).topCollapsed, true)
  assert.equal(resolveInitialComposerStatusLayout(manualCollapseOnly).bottomCollapsed, false)

  // Reset restores defaults and expands both bars.
  const reset = resetStatusLayout()
  assert.equal(reset.defaultTopCollapsed, false)
  assert.equal(reset.defaultBottomCollapsed, false)
  assert.equal(reset.topCollapsed, false)
  assert.equal(reset.bottomCollapsed, false)
  assert.deepEqual(normalizeComposerStatusLayout(reset), DEFAULT_COMPOSER_STATUS_LAYOUT)
})

test('conversations UI preferences store persists showSessionTimeline, notifies subscribers, and resets cleanly', () => {
  const storage = makeMemoryStorage()
  assert.deepEqual(readConversationsUiPreferences(storage), DEFAULT_CONVERSATIONS_UI_PREFERENCES)

  const seen = []
  const unsub = subscribeConversationsUiPreferences(next => seen.push(next))
  try {
    const hidden = setShowSessionTimeline(DEFAULT_CONVERSATIONS_UI_PREFERENCES, false)
    writeConversationsUiPreferences(hidden, storage)
    assert.equal(readConversationsUiPreferences(storage).showSessionTimeline, false)
    assert.equal(seen.length, 1)
    assert.equal(seen[0].showSessionTimeline, false)

    // Malformed storage payload degrades safely to defaults.
    storage.setItem(CONVERSATIONS_UI_PREFERENCES_STORAGE_KEY, '{broken-json')
    assert.deepEqual(readConversationsUiPreferences(storage), DEFAULT_CONVERSATIONS_UI_PREFERENCES)
    assert.deepEqual(normalizeConversationsUiPreferences(null), DEFAULT_CONVERSATIONS_UI_PREFERENCES)

    resetConversationsUiPreferences(storage)
    assert.equal(readConversationsUiPreferences(storage).showSessionTimeline, true)
    assert.equal(seen.length, 2)
    assert.equal(seen[1].showSessionTimeline, true)
  } finally {
    unsub()
  }
})

test('ConversationsSettingsPage renders zh-CN & en with 0 missing keys, built-in + third-party dock items, and persisted state', () => {
  const storage = makeMemoryStorage()
  const prevStorage = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })

  try {
    // Seed persisted state: defaultTopCollapsed=true, token-rate hidden, runtime moved to top-left, timeline hidden.
    const descriptors = [
      ...BUILTIN_COMPOSER_STATUS_ITEMS.map(item => ({
        id: item.id,
        defaultZone: item.defaultZone,
        defaultOrder: item.defaultOrder ?? 100,
      })),
      { id: 'workspace', defaultZone: 'bottom-left', defaultOrder: 10 },
      { id: 'runtime', defaultZone: 'bottom-right', defaultOrder: 10 },
      { id: 'plugin:git-branch', defaultZone: 'bottom-left', defaultOrder: 30 },
    ]
    let layout = setDefaultTopBarCollapsed(DEFAULT_COMPOSER_STATUS_LAYOUT, true)
    layout = toggleStatusItemVisibility(layout, 'token-rate', false)
    layout = moveStatusItem(descriptors, layout, 'runtime', 'top-left')
    writePersistedStatusLayout(layout, storage)
    writeConversationsUiPreferences({ version: 1, showSessionTimeline: false }, storage)

    const registry = createComposerStatusBarRegistry({
      initialItems: [
        ...BUILTIN_COMPOSER_STATUS_ITEMS,
        {
          id: 'plugin:git-branch',
          label: locale => (locale === 'zh-CN' ? 'Git 分支' : 'Git branch'),
          defaultZone: 'bottom-left',
          defaultOrder: 30,
          render: () => null,
        },
      ],
    })

    for (
      const [localeIndex, expectedTitle, expectedExtLabel] of [
        [0, '输入框状态栏默认状态', 'Git 分支'],
        [1, 'Composer dock defaults', 'Git branch'],
      ]
    ) {
      const html = renderToStaticMarkup(
        React.createElement(ConversationsSettingsPage, {
          t: makeTranslator(localeIndex),
          registry,
        }),
      )

      assert.ok(!html.includes('[['), `raw i18n key leaked in locale ${localeIndex}: ${html}`)
      assert.ok(html.includes(expectedTitle))
      assert.ok(html.includes(expectedExtLabel))
      // Built-in + local + third-party status items are all present.
      for (
        const id of [
          'token-rate',
          'turn-duration',
          'token-usage',
          'turn-activity',
          'workspace',
          'runtime',
          'plugin:git-branch',
        ]
      ) {
        assert.ok(html.includes(`data-status-setting-id="${id}"`), `missing status setting row for ${id}`)
      }
      // Persisted state reflected in DOM attributes.
      assert.ok(html.includes('data-testid="toggle-default-top-collapsed"'))
      assert.ok(
        html.includes(
          'data-status-setting-id="token-rate" data-status-setting-zone="top-left" data-status-setting-visible="false"',
        ),
      )
      assert.ok(
        html.includes(
          'data-status-setting-id="runtime" data-status-setting-zone="top-left" data-status-setting-visible="true"',
        ),
      )
      assert.ok(html.includes('data-testid="reset-dock-layout-btn"'))
      assert.ok(html.includes('data-testid="toggle-show-session-timeline"'))
    }

    // Verify status layout broadcast & reconciliation consistency.
    const updates = []
    const unsub = subscribeComposerStatusLayout(next => updates.push(next))
    try {
      const reconciled = reconcileStatusLayout(descriptors, readPersistedStatusLayout(storage))
      assert.equal(reconciled.hiddenSet.has('token-rate'), true)
      assert.equal(reconciled.zoneById.get('runtime'), 'top-left')
      assert.equal(reconciled.zoneById.get('plugin:git-branch'), 'bottom-left')
      assert.ok(storage.getItem(COMPOSER_STATUS_LAYOUT_STORAGE_KEY))
    } finally {
      unsub()
    }
  } finally {
    if (prevStorage === undefined) {
      delete globalThis.localStorage
    } else {
      Object.defineProperty(globalThis, 'localStorage', { value: prevStorage, configurable: true })
    }
  }
})
