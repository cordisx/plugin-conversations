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
  DEFAULT_COMPOSER_SUBMIT_SHORTCUT_CONFIG,
  DEFAULT_QUEUE_SHORTCUT,
  DEFAULT_RUNNING_SUBMIT_BEHAVIOR,
  DEFAULT_SEND_SHORTCUT,
  DEFAULT_STEER_SHORTCUT,
  formatComposerPrimaryShortcutLabels,
  formatShortcutForDisplay,
  hasSubmitShortcutConflict,
  matchesShortcutEvent,
  normalizeComposerSubmitShortcutConfig,
  normalizeRunningSubmitBehavior,
  normalizeShortcutBinding,
  parseKeyboardEventToShortcut,
  resolveRunningSubmitShortcutAction,
} = await import('../src/composer-submit-preferences.ts')

const {
  CONVERSATIONS_UI_PREFERENCES_STORAGE_KEY,
  DEFAULT_CONVERSATIONS_UI_PREFERENCES,
  normalizeConversationsUiPreferences,
  readConversationsUiPreferences,
  setQueueShortcut,
  setRunningSubmitDefault,
  setSteerShortcut,
  subscribeConversationsUiPreferences,
  writeConversationsUiPreferences,
} = await import('../src/conversations-ui-preferences.ts')

const {
  DEFAULT_CONVERSATIONS_LAYERED_VALUES,
  hydrateLayeredConversationsPrefs,
  parseConversationsLayeredValues,
  resetLayeredConversationsPrefsForTests,
} = await import('../src/layered-user-prefs.ts')

const {
  ChatComposerPrimaryAction,
  resolveComposerPrimaryAction,
} = await import('../src/chat-composer-controls.tsx')

const {
  ConversationsSettingsPage,
} = await import('../src/conversations-settings-page.tsx')

const {
  ComposerShortcutRecorder,
} = await import('../src/composer-shortcut-recorder.tsx')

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

test('normalization handles defaults, aliases, explicit clearing, and rejects malformed/bare keys', () => {
  assert.equal(DEFAULT_RUNNING_SUBMIT_BEHAVIOR, 'steer')
  assert.equal(DEFAULT_STEER_SHORTCUT, 'Mod+Alt+Enter')
  assert.equal(DEFAULT_QUEUE_SHORTCUT, 'Mod+Shift+Enter')
  assert.equal(DEFAULT_SEND_SHORTCUT, 'Mod+Enter')

  assert.equal(normalizeRunningSubmitBehavior('queue'), 'queue')
  assert.equal(normalizeRunningSubmitBehavior('steer'), 'steer')
  assert.equal(normalizeRunningSubmitBehavior('unknown'), 'steer')
  assert.equal(normalizeRunningSubmitBehavior(undefined), 'steer')

  // Aliases & order normalization.
  assert.equal(normalizeShortcutBinding('option+cmd+return'), 'Mod+Alt+Enter')
  assert.equal(normalizeShortcutBinding('shift+ctrl+enter'), 'Mod+Shift+Enter')
  assert.equal(normalizeShortcutBinding('shift+meta+k'), 'Mod+Shift+K')
  assert.equal(normalizeShortcutBinding('alt+tab'), 'Alt+Tab')
  assert.equal(normalizeShortcutBinding('mod+space'), 'Mod+Space')

  // Empty string stays cleared; undefined/malformed/bare falls back.
  assert.equal(normalizeShortcutBinding('', 'Mod+Alt+Enter'), '')
  assert.equal(normalizeShortcutBinding('   ', 'Mod+Alt+Enter'), '')
  assert.equal(normalizeShortcutBinding(undefined, 'Mod+Alt+Enter'), 'Mod+Alt+Enter')
  assert.equal(normalizeShortcutBinding('Enter', 'Mod+Alt+Enter'), 'Mod+Alt+Enter')
  assert.equal(normalizeShortcutBinding('Shift+a', 'Mod+Alt+Enter'), 'Mod+Alt+Enter')
  assert.equal(normalizeShortcutBinding('Meta', 'Mod+Alt+Enter'), 'Mod+Alt+Enter')
  assert.equal(normalizeShortcutBinding('Mod+InvalidKeyName', 'Mod+Alt+Enter'), 'Mod+Alt+Enter')

  assert.deepEqual(normalizeComposerSubmitShortcutConfig(null), DEFAULT_COMPOSER_SUBMIT_SHORTCUT_CONFIG)
  assert.deepEqual(
    normalizeComposerSubmitShortcutConfig({
      runningSubmitDefault: 'queue',
      steerShortcut: 'cmd+k',
      queueShortcut: '',
    }),
    {
      runningSubmitDefault: 'queue',
      steerShortcut: 'Mod+K',
      queueShortcut: '',
    },
  )
})

test('formatShortcutForDisplay renders macOS symbols and non-macOS labels cleanly', () => {
  assert.equal(formatShortcutForDisplay('Mod+Alt+Enter', { mac: true }), '⌘⌥↵')
  assert.equal(formatShortcutForDisplay('Mod+Shift+Enter', { mac: true }), '⌘⇧↵')
  assert.equal(formatShortcutForDisplay('Mod+Enter', { mac: true }), '⌘↵')
  assert.equal(formatShortcutForDisplay('Mod+K', { mac: true }), '⌘K')
  assert.equal(formatShortcutForDisplay('Alt+Tab', { mac: true }), '⌥⇥')
  assert.equal(formatShortcutForDisplay('', { mac: true }), '')

  assert.equal(formatShortcutForDisplay('Mod+Alt+Enter', { mac: false }), 'Ctrl+Alt+Enter')
  assert.equal(formatShortcutForDisplay('Mod+Shift+Enter', { mac: false }), 'Ctrl+Shift+Enter')
  assert.equal(formatShortcutForDisplay('Mod+Enter', { mac: false }), 'Ctrl+Enter')
  assert.equal(formatShortcutForDisplay('Mod+K', { mac: false }), 'Ctrl+K')
})

test('hasSubmitShortcutConflict detects identical non-empty bindings and allows empty disabled shortcuts', () => {
  assert.equal(hasSubmitShortcutConflict('Mod+Alt+Enter', 'Mod+Shift+Enter'), false)
  assert.equal(hasSubmitShortcutConflict('Mod+Shift+Enter', 'Mod+Shift+Enter'), true)
  assert.equal(hasSubmitShortcutConflict('cmd+shift+return', 'Ctrl+Shift+Enter'), true)
  assert.equal(hasSubmitShortcutConflict('', ''), false)
  assert.equal(hasSubmitShortcutConflict('Mod+Alt+Enter', ''), false)
  assert.equal(hasSubmitShortcutConflict('', 'Mod+Shift+Enter'), false)
})

test('parseKeyboardEventToShortcut records combos, handles macOS Option code fallback, ignores bare modifiers, and clears on Backspace/Delete', () => {
  assert.equal(parseKeyboardEventToShortcut({ key: 'Enter', metaKey: true, altKey: true }), 'Mod+Alt+Enter')
  assert.equal(parseKeyboardEventToShortcut({ key: 'Enter', ctrlKey: true, shiftKey: true }), 'Mod+Shift+Enter')
  assert.equal(parseKeyboardEventToShortcut({ key: 'k', metaKey: true }), 'Mod+K')
  assert.equal(parseKeyboardEventToShortcut({ key: ' ', metaKey: true }), 'Mod+Space')
  assert.equal(parseKeyboardEventToShortcut({ key: 'Tab', altKey: true }), 'Alt+Tab')
  // macOS Option+K emits dead/composed key '˚' with code 'KeyK'.
  assert.equal(
    parseKeyboardEventToShortcut({ key: '˚', code: 'KeyK', metaKey: true, altKey: true }),
    'Mod+Alt+K',
  )

  // Bare modifiers, Escape, composing, and unmodified keys are ignored.
  assert.equal(parseKeyboardEventToShortcut({ key: 'Meta', metaKey: true }), undefined)
  assert.equal(parseKeyboardEventToShortcut({ key: 'Shift', shiftKey: true }), undefined)
  assert.equal(parseKeyboardEventToShortcut({ key: 'Alt', altKey: true }), undefined)
  assert.equal(parseKeyboardEventToShortcut({ key: 'Control', ctrlKey: true }), undefined)
  assert.equal(parseKeyboardEventToShortcut({ key: 'Escape' }), undefined)
  assert.equal(parseKeyboardEventToShortcut({ key: 'Enter' }), undefined)
  assert.equal(parseKeyboardEventToShortcut({ key: 'A', shiftKey: true }), undefined)
  assert.equal(
    parseKeyboardEventToShortcut({ key: 'Enter', metaKey: true, altKey: true, isComposing: true }),
    undefined,
  )
  assert.equal(
    parseKeyboardEventToShortcut({ key: 'Enter', metaKey: true, nativeEvent: { isComposing: true } }),
    undefined,
  )

  // Unmodified Backspace / Delete clears; modified Backspace is ignored.
  assert.equal(parseKeyboardEventToShortcut({ key: 'Backspace' }), '')
  assert.equal(parseKeyboardEventToShortcut({ key: 'Delete' }), '')
  assert.equal(parseKeyboardEventToShortcut({ key: 'Backspace', metaKey: true }), undefined)
})

test('resolveRunningSubmitShortcutAction routes explicit steer/queue shortcuts and Mod+Enter default with interrupt-only fallback', () => {
  const fullCaps = { canSteer: true, canSteerNow: true, canQueueNow: true }
  const interruptOnlyCaps = { canSteer: false, canSteerNow: false, canQueueNow: true }
  const noDraftCaps = { canSteer: true, canSteerNow: false, canQueueNow: false }

  const modEnter = { key: 'Enter', metaKey: true }
  const modAltEnter = { key: 'Enter', metaKey: true, altKey: true }
  const modShiftEnter = { key: 'Enter', metaKey: true, shiftKey: true }

  // Verify exact modifier matching (Mod+Enter must NOT match Mod+Alt+Enter).
  assert.equal(matchesShortcutEvent(modAltEnter, 'Mod+Enter'), false)
  assert.equal(matchesShortcutEvent(modShiftEnter, 'Mod+Enter'), false)
  assert.equal(matchesShortcutEvent(modEnter, 'Mod+Enter'), true)

  // Default config: runningSubmitDefault='steer', steer='Mod+Alt+Enter', queue='Mod+Shift+Enter'.
  assert.equal(resolveRunningSubmitShortcutAction(modAltEnter, undefined, fullCaps), 'steer')
  assert.equal(resolveRunningSubmitShortcutAction(modShiftEnter, undefined, fullCaps), 'queue')
  assert.equal(resolveRunningSubmitShortcutAction(modEnter, undefined, fullCaps), 'steer')

  // On interrupt-only/v1 runtime:
  // - Explicit steerShortcut returns undefined (does NOT silently enqueue).
  // - Explicit queueShortcut returns 'queue'.
  // - Standard Mod+Enter falls back to 'queue'.
  assert.equal(resolveRunningSubmitShortcutAction(modAltEnter, undefined, interruptOnlyCaps), undefined)
  assert.equal(resolveRunningSubmitShortcutAction(modShiftEnter, undefined, interruptOnlyCaps), 'queue')
  assert.equal(resolveRunningSubmitShortcutAction(modEnter, undefined, interruptOnlyCaps), 'queue')

  // When runningSubmitDefault='queue':
  const queueDefaultPrefs = {
    runningSubmitDefault: 'queue',
    steerShortcut: 'Mod+Alt+Enter',
    queueShortcut: 'Mod+Shift+Enter',
  }
  assert.equal(resolveRunningSubmitShortcutAction(modEnter, queueDefaultPrefs, fullCaps), 'queue')
  assert.equal(resolveRunningSubmitShortcutAction(modAltEnter, queueDefaultPrefs, fullCaps), 'steer')
  assert.equal(resolveRunningSubmitShortcutAction(modShiftEnter, queueDefaultPrefs, fullCaps), 'queue')

  // Custom shortcuts and cleared shortcuts.
  const customPrefs = {
    runningSubmitDefault: 'steer',
    steerShortcut: 'Mod+K',
    queueShortcut: '',
  }
  assert.equal(resolveRunningSubmitShortcutAction({ key: 'k', ctrlKey: true }, customPrefs, fullCaps), 'steer')
  assert.equal(resolveRunningSubmitShortcutAction(modAltEnter, customPrefs, fullCaps), undefined)
  assert.equal(resolveRunningSubmitShortcutAction(modShiftEnter, customPrefs, fullCaps), undefined)

  // Empty draft or composing event returns undefined.
  assert.equal(resolveRunningSubmitShortcutAction(modEnter, undefined, noDraftCaps), undefined)
  assert.equal(
    resolveRunningSubmitShortcutAction({ key: 'Enter', metaKey: true, isComposing: true }, undefined, fullCaps),
    undefined,
  )
})

test('formatComposerPrimaryShortcutLabels builds clear primary button shortcut labels', () => {
  assert.deepEqual(
    formatComposerPrimaryShortcutLabels(DEFAULT_COMPOSER_SUBMIT_SHORTCUT_CONFIG, { mac: true, canSteer: true }),
    { send: '⌘↵', steer: '⌘↵ / ⌘⌥↵', queue: '⌘⇧↵' },
  )
  assert.deepEqual(
    formatComposerPrimaryShortcutLabels(DEFAULT_COMPOSER_SUBMIT_SHORTCUT_CONFIG, { mac: true, canSteer: false }),
    { send: '⌘↵', steer: '⌘↵ / ⌘⌥↵', queue: '⌘↵ / ⌘⇧↵' },
  )
  assert.deepEqual(
    formatComposerPrimaryShortcutLabels(
      { runningSubmitDefault: 'queue', steerShortcut: 'Mod+Alt+Enter', queueShortcut: 'Mod+Shift+Enter' },
      { mac: false, canSteer: true },
    ),
    { send: 'Ctrl+Enter', steer: 'Ctrl+Alt+Enter', queue: 'Ctrl+Enter / Ctrl+Shift+Enter' },
  )
  assert.deepEqual(
    formatComposerPrimaryShortcutLabels(
      { runningSubmitDefault: 'steer', steerShortcut: 'Mod+Enter', queueShortcut: '' },
      { mac: true },
    ),
    { send: '⌘↵', steer: '⌘↵', queue: '' },
  )
})

test('ConversationsUiPreferences and layered-user-prefs persist, normalize, and broadcast submit preferences', async () => {
  const storage = makeMemoryStorage()

  // Backward compatibility: older v1 JSON without new fields normalizes to defaults.
  storage.setItem(
    CONVERSATIONS_UI_PREFERENCES_STORAGE_KEY,
    JSON.stringify({ version: 1, showSessionTimeline: false }),
  )
  const legacyRead = readConversationsUiPreferences(storage)
  assert.equal(legacyRead.showSessionTimeline, false)
  assert.equal(legacyRead.runningSubmitDefault, 'steer')
  assert.equal(legacyRead.steerShortcut, 'Mod+Alt+Enter')
  assert.equal(legacyRead.queueShortcut, 'Mod+Shift+Enter')

  const seen = []
  const unsub = subscribeConversationsUiPreferences(next => seen.push(next))
  try {
    let prefs = setRunningSubmitDefault(DEFAULT_CONVERSATIONS_UI_PREFERENCES, 'queue')
    prefs = setSteerShortcut(prefs, 'alt+enter')
    prefs = setQueueShortcut(prefs, '')
    writeConversationsUiPreferences(prefs, storage)

    const reloaded = readConversationsUiPreferences(storage)
    assert.equal(reloaded.runningSubmitDefault, 'queue')
    assert.equal(reloaded.steerShortcut, 'Alt+Enter')
    assert.equal(reloaded.queueShortcut, '')
    assert.equal(seen.length, 1)
    assert.equal(seen[0].runningSubmitDefault, 'queue')
  } finally {
    unsub()
  }

  // Layered prefs mirror defaults and hydrate cleanly into local preferences.
  assert.equal(DEFAULT_CONVERSATIONS_LAYERED_VALUES.runningSubmitDefault, 'steer')
  assert.equal(DEFAULT_CONVERSATIONS_LAYERED_VALUES.steerShortcut, 'Mod+Alt+Enter')
  assert.equal(DEFAULT_CONVERSATIONS_LAYERED_VALUES.queueShortcut, 'Mod+Shift+Enter')
  const parsed = parseConversationsLayeredValues({
    runningSubmitDefault: 'queue',
    steerShortcut: 'cmd+k',
    queueShortcut: 'cmd+shift+k',
  })
  assert.equal(parsed.runningSubmitDefault, 'queue')
  assert.equal(parsed.steerShortcut, 'Mod+K')
  assert.equal(parsed.queueShortcut, 'Mod+Shift+K')

  const prevStorage = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
  resetLayeredConversationsPrefsForTests()
  try {
    const fakeWin = {
      location: { protocol: 'https:' },
      __cordisxSessionPrincipalV1: { mode: 'account' },
      fetch: async () =>
        new Response(
          JSON.stringify({
            effective: {
              runningSubmitDefault: 'queue',
              steerShortcut: 'Mod+K',
              queueShortcut: 'Mod+Shift+K',
            },
            provenance: { runningSubmitDefault: 'platform' },
            locked: { runningSubmitDefault: true },
            lockedKeys: ['runningSubmitDefault'],
          }),
          { status: 200 },
        ),
    }
    const hydrated = await hydrateLayeredConversationsPrefs({ win: fakeWin, force: true })
    assert.equal(hydrated.synced, true)
    assert.equal(hydrated.effective.runningSubmitDefault, 'queue')
    assert.equal(hydrated.locked.runningSubmitDefault, true)
    assert.equal(readConversationsUiPreferences(storage).runningSubmitDefault, 'queue')
    assert.equal(readConversationsUiPreferences(storage).steerShortcut, 'Mod+K')
    assert.equal(readConversationsUiPreferences(storage).queueShortcut, 'Mod+Shift+K')
  } finally {
    resetLayeredConversationsPrefsForTests()
    if (prevStorage === undefined) delete globalThis.localStorage
    else Object.defineProperty(globalThis, 'localStorage', { value: prevStorage, configurable: true })
  }
})

test('resolveComposerPrimaryAction and ChatComposerPrimaryAction honor runningSubmitDefault and custom shortcutLabels', () => {
  const runningWithDraft = {
    running: true,
    hasDraftContent: true,
    canSteer: true,
    canControlTurn: true,
    canSubmitTurn: true,
    busy: false,
    submitDisabled: false,
    steerDisabled: false,
  }

  // Default ('steer') -> primary steer + secondary stop.
  assert.deepEqual(resolveComposerPrimaryAction(runningWithDraft), {
    mode: 'steer',
    disabled: false,
    showSecondaryStop: true,
  })

  // runningSubmitDefault='queue' -> primary queue + secondary stop even when steer is supported!
  assert.deepEqual(resolveComposerPrimaryAction({ ...runningWithDraft, runningSubmitDefault: 'queue' }), {
    mode: 'queue',
    disabled: false,
    showSecondaryStop: true,
  })

  // runningSubmitDefault='queue' respects submitDisabled.
  assert.deepEqual(
    resolveComposerPrimaryAction({ ...runningWithDraft, runningSubmitDefault: 'queue', submitDisabled: true }),
    { mode: 'queue', disabled: true, showSecondaryStop: true },
  )

  // runningSubmitDefault='steer' falls back to queue when runtime does not support steer.
  assert.deepEqual(resolveComposerPrimaryAction({ ...runningWithDraft, canSteer: false }), {
    mode: 'queue',
    disabled: false,
    showSecondaryStop: true,
  })

  // Running with empty draft still shows stop regardless of runningSubmitDefault.
  assert.deepEqual(
    resolveComposerPrimaryAction({ ...runningWithDraft, hasDraftContent: false, runningSubmitDefault: 'queue' }),
    { mode: 'stop', disabled: false, showSecondaryStop: false },
  )

  // Tooltip renders configured shortcut labels cleanly (inspect React element directly since cordisx/ui Button is Host-only).
  const tZh = makeTranslator(0)
  const queueTree = ChatComposerPrimaryAction({
    t: tZh,
    ...runningWithDraft,
    runningSubmitDefault: 'queue',
    shortcutLabels: { send: '⌘↵', steer: '⌘⌥↵', queue: '⌘↵ / ⌘⇧↵' },
    onSend: () => {},
    onSteer: () => {},
    onQueue: () => {},
    onStop: () => {},
  })
  const queueChildren = React.Children.toArray(queueTree.props.children)
  assert.equal(queueChildren.length, 2)
  assert.equal(queueChildren[0].props['data-composer-action'], 'secondary-stop')
  assert.equal(queueChildren[1].props['data-composer-action'], 'queue')
  assert.equal(queueChildren[1].props.title, `${tZh('enqueue')} (⌘↵ / ⌘⇧↵)`)

  const steerTree = ChatComposerPrimaryAction({
    t: tZh,
    ...runningWithDraft,
    runningSubmitDefault: 'steer',
    shortcutLabels: { send: '⌘↵', steer: '⌘↵ / ⌘⌥↵', queue: '⌘⇧↵' },
    onSend: () => {},
    onSteer: () => {},
    onQueue: () => {},
    onStop: () => {},
  })
  const steerChildren = React.Children.toArray(steerTree.props.children)
  assert.equal(steerChildren.length, 2)
  assert.equal(steerChildren[0].props['data-composer-action'], 'secondary-stop')
  assert.equal(steerChildren[1].props['data-composer-action'], 'steer')
  assert.equal(steerChildren[1].props.title, `${tZh('steer')} (⌘↵ / ⌘⌥↵)`)
})

test('ConversationsSettingsPage renders submit behavior & shortcut recorders, persists valid changes, and blocks conflicting shortcuts', async () => {
  const storage = makeMemoryStorage()
  const prevStorage = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })

  try {
    writeConversationsUiPreferences(DEFAULT_CONVERSATIONS_UI_PREFERENCES, storage)

    const captured = []
    const MockHostSchemaForm = Object.assign(
      props => {
        captured.push(props)
        return React.createElement(
          'div',
          { 'data-testid': 'mock-host-schema-form' },
          props.fields.map(field =>
            React.createElement(
              'div',
              { key: field.key, 'data-field-key': field.key, 'data-field-type': field.type },
              props.renderFieldControls?.[field.key]?.({
                value: props.value[field.key],
                disabled: Boolean(field.disabled),
                onChange: next =>
                  props.onChange({ value: { ...props.value, [field.key]: next }, valid: true, issues: [] }),
              }) ?? String(props.value[field.key]),
            )
          ),
        )
      },
      { supportsDeclarativeFields: true },
    )

    for (const [localeIndex, expectedTitle] of [[0, '运行中提交与快捷键'], [1, 'Running submit & shortcuts']]) {
      const t = makeTranslator(localeIndex)
      captured.length = 0
      const hostHtml = renderToStaticMarkup(
        React.createElement(ConversationsSettingsPage, {
          t,
          schemaFormComponent: MockHostSchemaForm,
        }),
      )
      assert.ok(!hostHtml.includes('[['), `raw i18n key leaked in host mode: ${hostHtml}`)
      assert.ok(hostHtml.includes('data-testid="shortcut-recorder-steer"'))
      assert.ok(hostHtml.includes('data-testid="shortcut-recorder-queue"'))

      const props = captured[0]
      const byKey = new Map(props.fields.map(f => [f.key, f]))
      assert.equal(byKey.get('runningSubmitDefault')?.type, 'radio')
      assert.equal(byKey.get('runningSubmitDefault')?.options?.length, 2)
      assert.equal(byKey.get('steerShortcut')?.type, 'custom')
      assert.equal(byKey.get('queueShortcut')?.type, 'custom')
      assert.equal(byKey.get('runningSubmitDefault')?.group?.title, expectedTitle)

      const fallbackHtml = renderToStaticMarkup(
        React.createElement(ConversationsSettingsPage, {
          t,
          schemaFormComponent: null,
        }),
      )
      assert.ok(!fallbackHtml.includes('[['), `raw i18n key leaked in fallback mode: ${fallbackHtml}`)
      assert.ok(fallbackHtml.includes(expectedTitle.replace('&', '&amp;')))
      assert.ok(fallbackHtml.includes('data-running-submit-default="steer"'))
      assert.ok(fallbackHtml.includes('data-running-submit-default="queue"'))
      assert.ok(fallbackHtml.includes('data-testid="shortcut-recorder-steer"'))
      assert.ok(fallbackHtml.includes('data-testid="shortcut-recorder-queue"'))
    }

    // Valid onChange persists runningSubmitDefault and non-conflicting shortcuts.
    captured[0].onChange({
      value: {
        ...captured[0].value,
        runningSubmitDefault: 'queue',
        steerShortcut: 'Mod+K',
        queueShortcut: 'Mod+Shift+K',
      },
      valid: true,
      issues: [],
    })
    assert.equal(readConversationsUiPreferences(storage).runningSubmitDefault, 'queue')
    assert.equal(readConversationsUiPreferences(storage).steerShortcut, 'Mod+K')
    assert.equal(readConversationsUiPreferences(storage).queueShortcut, 'Mod+Shift+K')

    // Conflicting identical non-empty steer & queue shortcuts are rejected without clobbering saved values.
    captured[0].onChange({
      value: {
        ...captured[0].value,
        steerShortcut: 'Mod+Shift+K',
        queueShortcut: 'Mod+Shift+K',
      },
      valid: true,
      issues: [],
    })
    assert.equal(readConversationsUiPreferences(storage).steerShortcut, 'Mod+K')
    assert.equal(readConversationsUiPreferences(storage).queueShortcut, 'Mod+Shift+K')

    // ComposerShortcutRecorder renders conflict alert when bindings collide.
    const conflictHtml = renderToStaticMarkup(
      React.createElement(ComposerShortcutRecorder, {
        t: makeTranslator(0),
        value: 'Mod+Shift+Enter',
        defaultValue: DEFAULT_STEER_SHORTCUT,
        otherShortcut: 'Mod+Shift+Enter',
        label: '直接追加快捷键',
        testId: 'shortcut-recorder-conflict',
        showInlineConflictHint: true,
        onChange: () => {},
      }),
    )
    assert.ok(conflictHtml.includes('data-conflict="true"'))
    assert.ok(conflictHtml.includes('data-shortcut-conflict="true"'))
    assert.ok(conflictHtml.includes('不能相同'))

    // CSS guardrails: zero !important in conversations-settings.css.
    const css = await readFile(new URL('../src/conversations-settings.css', import.meta.url), 'utf8')
    assert.equal(css.includes('!important'), false)
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage
    else Object.defineProperty(globalThis, 'localStorage', { value: prevStorage, configurable: true })
  }
})
