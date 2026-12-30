import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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

const {
  buildConversationsSettingsFields,
  buildConversationsSettingsValue,
  ConversationsSettingsPage,
} = await import('../src/conversations-settings-page.tsx')
const { resolveDeclarativeSchemaForm } = await import('../src/host-schema-form.tsx')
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
      assert.ok(html.includes('class="cx-settings-page cxr-settings-column"'))
      assert.ok(html.includes('data-schema-form-mode="fallback"'))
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

test('resolveDeclarativeSchemaForm strictly requires supportsDeclarativeFields === true', () => {
  assert.equal(resolveDeclarativeSchemaForm({}), undefined)
  assert.equal(resolveDeclarativeSchemaForm({ SchemaForm: () => null }), undefined)
  assert.equal(
    resolveDeclarativeSchemaForm({
      SchemaForm: Object.assign(() => null, { supportsDeclarativeFields: false }),
    }),
    undefined,
  )
  const declarative = Object.assign(() => null, { supportsDeclarativeFields: true })
  assert.equal(resolveDeclarativeSchemaForm({ SchemaForm: declarative }), declarative)
})

test('ConversationsSettingsPage delegates all 6 standard fields to Host declarative SchemaForm and persists onChange diffs', () => {
  const storage = makeMemoryStorage()
  const prevStorage = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })

  try {
    writePersistedStatusLayout(setDefaultTopBarCollapsed(DEFAULT_COMPOSER_STATUS_LAYOUT, true), storage)
    writeConversationsUiPreferences({ version: 1, showSessionTimeline: true }, storage)

    const captured = []
    const MockHostSchemaForm = Object.assign(
      props => {
        captured.push(props)
        return React.createElement(
          'div',
          {
            'data-testid': 'mock-host-schema-form',
            'data-identity': props.identity,
            'data-field-count': String(props.fields.length),
          },
          props.fields.map(field =>
            React.createElement(
              'div',
              { key: field.key, 'data-schema-field': field.key, 'data-schema-group': field.group?.id ?? '' },
              `${field.label}:${String(props.value[field.key])}`,
            )
          ),
        )
      },
      { supportsDeclarativeFields: true },
    )

    const registry = createComposerStatusBarRegistry({ initialItems: BUILTIN_COMPOSER_STATUS_ITEMS })

    for (
      const [localeIndex, expectedLocale, expectedGroupLabel] of [
        [0, 'zh-CN', '自定义分组'],
        [1, 'en', 'Custom groups'],
      ]
    ) {
      captured.length = 0
      const t = makeTranslator(localeIndex)
      const html = renderToStaticMarkup(
        React.createElement(ConversationsSettingsPage, {
          t,
          registry,
          schemaFormComponent: MockHostSchemaForm,
        }),
      )

      assert.ok(!html.includes('[['), `raw i18n key leaked in locale ${expectedLocale}: ${html}`)
      assert.ok(html.includes('class="cx-settings-page cxr-settings-column"'))
      assert.ok(html.includes('data-schema-form-mode="host"'))
      assert.ok(html.includes('data-testid="mock-host-schema-form"'))
      assert.ok(html.includes('data-testid="dock-items-list"'))
      assert.ok(html.includes('data-testid="reset-dock-layout-btn"'))
      assert.ok(html.includes('data-testid="conversations-org-unavailable-note"'))
      // Legacy form switches must NOT be rendered when Host declarative SchemaForm is active.
      assert.equal(html.includes('data-testid="toggle-default-top-collapsed"'), false)
      assert.equal(html.includes('data-testid="toggle-show-session-timeline"'), false)

      assert.equal(captured.length, 1)
      const props = captured[0]
      assert.equal(props.identity, 'conversations-settings')
      assert.equal(props.locale, expectedLocale)
      assert.equal(props.hideFooter, true)
      assert.deepEqual(
        props.fields.map(field => field.key),
        [
          'defaultTopCollapsed',
          'defaultBottomCollapsed',
          'groupMode',
          'defaultCollapsed',
          'autoCollapseOffline',
          'listCollapsed',
          'showSessionTimeline',
          'showRightDockHideButton',
          'defaultCloneDir',
          'runningSubmitDefault',
          'steerShortcut',
          'queueShortcut',
        ],
      )
      assert.deepEqual(
        props.fields.map(field => field.group?.id),
        [
          'dock-defaults',
          'dock-defaults',
          'conversation-layout',
          'conversation-layout',
          'conversation-layout',
          'conversation-layout',
          'conversation-layout',
          'conversation-layout',
          'conversation-layout',
          'composer-submit',
          'composer-submit',
          'composer-submit',
        ],
      )
      // Per-field prefix icons must be omitted so SchemaForm rows remain uncluttered.
      for (const field of props.fields) {
        assert.equal(field.icon, undefined, `unexpected decorative icon on field ${field.key}`)
      }
      // Per-field disabled: org fields disabled when documents is absent; local fields remain enabled.
      const byKey = new Map(props.fields.map(field => [field.key, field]))
      assert.equal(byKey.get('defaultTopCollapsed')?.disabled, undefined)
      assert.equal(byKey.get('defaultBottomCollapsed')?.disabled, undefined)
      assert.equal(byKey.get('groupMode')?.disabled, true)
      assert.equal(byKey.get('defaultCollapsed')?.disabled, true)
      assert.equal(byKey.get('listCollapsed')?.disabled, true)
      assert.equal(byKey.get('autoCollapseOffline')?.disabled, undefined)
      assert.equal(byKey.get('autoCollapseOffline')?.defaultValue, true)
      assert.equal(byKey.get('showSessionTimeline')?.disabled, undefined)
      assert.equal(byKey.get('showRightDockHideButton')?.disabled, undefined)
      assert.equal(byKey.get('defaultCloneDir')?.disabled, undefined)
      assert.equal(byKey.get('defaultCloneDir')?.type, 'string')
      assert.equal(byKey.get('groupMode')?.options?.length, 5)
      assert.equal(byKey.get('groupMode')?.options?.[0]?.label, expectedGroupLabel)
      assert.equal(props.value.defaultTopCollapsed, true)
      assert.equal(props.value.defaultBottomCollapsed, false)
      assert.equal(props.value.groupMode, 'custom')
      assert.equal(props.value.autoCollapseOffline, true)
      assert.equal(props.value.showSessionTimeline, true)
      assert.equal(props.value.showRightDockHideButton, true)
      assert.equal(props.value.defaultCloneDir, '~/Projects')

      // Verify ready org state enables the 3 org fields cleanly.
      const readyFields = buildConversationsSettingsFields(t, false)
      assert.equal(readyFields.find(f => f.key === 'groupMode')?.disabled, false)
      assert.equal(readyFields.find(f => f.key === 'defaultCollapsed')?.disabled, false)
      assert.equal(readyFields.find(f => f.key === 'listCollapsed')?.disabled, false)
      assert.deepEqual(
        buildConversationsSettingsValue(
          setDefaultBottomSubcardCollapsed(DEFAULT_COMPOSER_STATUS_LAYOUT, true),
          {
            version: 1,
            groupMode: 'project',
            defaultCollapsed: true,
            listCollapsed: true,
            groups: [],
            memberships: {},
            aliases: {},
            collapsedSections: [],
          },
          false,
        ),
        {
          defaultTopCollapsed: false,
          defaultBottomCollapsed: true,
          groupMode: 'project',
          defaultCollapsed: true,
          listCollapsed: true,
          autoCollapseOffline: true,
          showSessionTimeline: false,
          showRightDockHideButton: true,
          defaultCloneDir: '~/Projects',
          runningSubmitDefault: 'steer',
          steerShortcut: 'Mod+Alt+Enter',
          queueShortcut: 'Mod+Shift+Enter',
        },
      )
    }

    // Invoke onChange from captured declarative SchemaForm props and confirm stores persist cleanly.
    const latestOnChange = captured[0].onChange
    latestOnChange({
      value: {
        ...captured[0].value,
        defaultTopCollapsed: false,
        defaultBottomCollapsed: true,
        autoCollapseOffline: false,
        showSessionTimeline: false,
        showRightDockHideButton: false,
        defaultCloneDir: '~/Workspaces',
      },
      valid: true,
      issues: [],
    })
    const persistedLayout = readPersistedStatusLayout(storage)
    assert.equal(persistedLayout.defaultTopCollapsed, false)
    assert.equal(persistedLayout.defaultBottomCollapsed, true)
    assert.equal(readConversationsUiPreferences(storage).autoCollapseOffline, false)
    assert.equal(readConversationsUiPreferences(storage).showSessionTimeline, false)
    assert.equal(readConversationsUiPreferences(storage).showRightDockHideButton, false)
    assert.equal(readConversationsUiPreferences(storage).defaultCloneDir, '~/Workspaces')
  } finally {
    if (prevStorage === undefined) {
      delete globalThis.localStorage
    } else {
      Object.defineProperty(globalThis, 'localStorage', { value: prevStorage, configurable: true })
    }
  }
})

test('ConversationsSettingsPage delegates dock controls to Host cordisx/ui primitives and matches unified 1000px width', async () => {
  const storage = makeMemoryStorage()
  const prevStorage = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })

  try {
    const capturedButtons = []
    const capturedSelects = []
    const capturedBadges = []

    const MockButton = props => {
      capturedButtons.push(props)
      return React.createElement('button', {
        type: 'button',
        'data-host-ui': 'Button',
        'data-variant': props.variant,
        'data-testid': props['data-testid'],
      }, props.children)
    }
    const MockSelect = props => {
      capturedSelects.push(props)
      return React.createElement('div', {
        'data-host-ui': 'Select',
        'data-density': props.density,
        'data-value': props.value,
      })
    }
    const MockStatusBadge = props => {
      capturedBadges.push(props)
      return React.createElement('span', {
        'data-host-ui': 'StatusBadge',
        'data-tone': props.tone,
      }, props.children)
    }

    const registry = createComposerStatusBarRegistry({
      initialItems: [
        ...BUILTIN_COMPOSER_STATUS_ITEMS,
        {
          id: 'plugin:git-branch',
          label: 'Git branch',
          defaultZone: 'bottom-left',
          defaultOrder: 30,
          render: () => null,
        },
      ],
    })

    const html = renderToStaticMarkup(
      React.createElement(ConversationsSettingsPage, {
        t: makeTranslator(0),
        registry,
        uiPrimitives: {
          Button: MockButton,
          Select: MockSelect,
          StatusBadge: MockStatusBadge,
        },
      }),
    )

    assert.ok(html.includes('data-host-ui="Button" data-variant="secondary" data-testid="reset-dock-layout-btn"'))
    assert.ok(html.includes('data-host-ui="StatusBadge" data-tone="info"'))
    assert.equal(capturedButtons.length, 1)
    assert.equal(capturedBadges.length, 1)
    assert.equal(capturedSelects.length, 7)
    for (const selectProps of capturedSelects) {
      assert.equal(selectProps.density, 'compact')
      assert.equal(selectProps.options.length, 4)
    }

    // Invoking Host Select onChange persists the new dock zone cleanly.
    const runtimeSelect = capturedSelects.find(props => props['aria-label']?.includes('运行时'))
    assert.ok(runtimeSelect)
    runtimeSelect.onChange('top-left')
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
    const persisted = readPersistedStatusLayout(storage)
    assert.equal(reconcileStatusLayout(descriptors, persisted).zoneById.get('runtime'), 'top-left')

    // CSS contract: unified 1000px settings column with no horizontal double-padding and no overflow: clip on Select rows.
    const css = await readFile(new URL('../src/conversations-settings.css', import.meta.url), 'utf8')
    const normalizedCss = css.replace(/\s+/gu, ' ')
    assert.ok(
      normalizedCss.includes(
        'max-width: calc( var(--cx-settings-max-width, 1000px) + 2 * var(--cx-settings-column-padding-inline, 0px) );',
      ) || normalizedCss.includes(
        'max-width: calc(var(--cx-settings-max-width, 1000px) + 2 * var(--cx-settings-column-padding-inline, 0px));',
      ),
    )
    const gridRule = css.match(/\.cx-settings-grid\s*\{[^}]*\}/u)?.[0] ?? ''
    assert.equal(gridRule.includes('overflow: clip'), false)
  } finally {
    if (prevStorage === undefined) {
      delete globalThis.localStorage
    } else {
      Object.defineProperty(globalThis, 'localStorage', { value: prevStorage, configurable: true })
    }
  }
})
