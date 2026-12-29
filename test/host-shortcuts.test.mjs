import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const MarkdownEditor = ({ value, onValueChange, embedded: _embedded, ...props }) => React.createElement('textarea', { ...props, value, onChange: e => onValueChange(e.target.value) })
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

const {
  applyComposerNewlineToEditor,
  buildComposerShortcutFallbacks,
  COMPOSER_NEWLINE_SHORTCUT_ID,
  COMPOSER_QUEUE_SHORTCUT_ID,
  COMPOSER_RUNNING_SCENE,
  COMPOSER_SEND_SCENE,
  COMPOSER_SEND_SHORTCUT_ID,
  COMPOSER_STEER_SHORTCUT_ID,
  CONVERSATIONS_SHORTCUT_DEFINITIONS,
  CONVERSATIONS_SHORTCUT_IDS,
  detectShortcutPlatform,
  formatAriaKeyShortcuts,
  formatComposerShortcutHints,
  formatHostShortcutLabel,
  hasHostShortcutsSdk,
  insertNewlineIntoText,
  matchesHostShortcutEvent,
  parseHostShortcutBinding,
  registerConversationsShortcuts,
  resolveComposerIdleKeyAction,
  resolveComposerRunningKeyAction,
  setHostShortcutRuntimeOverrideForTests,
  useConversationsComposerShortcuts,
} = await import('../src/host-shortcuts.ts')

const {
  ChatComposerPrimaryAction,
  dispatchChatComposerSubmitKey,
} = await import('../src/chat-composer-controls.tsx')

const { resolveRunningSubmitShortcutAction } = await import('../src/composer-submit-preferences.ts')
const {
  createImeCompositionGuard,
  IME_COMPOSING_KEYDOWN_SYMBOL,
  isImeComposingEvent,
} = await import('../src/ime-composition.ts')
const { CreateComposer } = await import('../src/create-composer.tsx')
const { messages } = await import('../src/locales.ts')

function makeTranslator(index) {
  const catalog = messages(index)
  return key => catalog[key] ?? `[[${key}]]`
}

function makeFakeEvent(init = {}) {
  let defaultPrevented = false
  return {
    key: 'Enter',
    code: 'Enter',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    nativeEvent: { isComposing: false },
    ...init,
    get defaultPrevented() {
      return defaultPrevented
    },
    preventDefault() {
      defaultPrevented = true
    },
  }
}

test('registers both composer scenarios (composer-send & composer-running) with exact SDK descriptors', async () => {
  assert.deepEqual(CONVERSATIONS_SHORTCUT_IDS, [
    'conversations:composer.send',
    'conversations:composer.newline',
    'conversations:composer.steer',
    'conversations:composer.queue',
  ])
  assert.equal(CONVERSATIONS_SHORTCUT_DEFINITIONS.length, 4)

  const byId = new Map(CONVERSATIONS_SHORTCUT_DEFINITIONS.map(def => [def.id, def]))
  const sendDef = byId.get(COMPOSER_SEND_SHORTCUT_ID)
  const newlineDef = byId.get(COMPOSER_NEWLINE_SHORTCUT_ID)
  const steerDef = byId.get(COMPOSER_STEER_SHORTCUT_ID)
  const queueDef = byId.get(COMPOSER_QUEUE_SHORTCUT_ID)

  assert.equal(sendDef?.pluginId, 'conversations')
  assert.equal(sendDef?.scene.id, COMPOSER_SEND_SCENE.id)
  assert.equal(sendDef?.defaultBinding, 'Enter | Mod+Enter')
  assert.deepEqual(sendDef?.allowedPresets, ['Enter', 'Mod+Enter', 'Ctrl+Enter'])

  assert.equal(newlineDef?.scene.id, 'composer-send')
  assert.equal(newlineDef?.defaultBinding, 'Shift+Enter')
  assert.deepEqual(newlineDef?.allowedPresets, ['Shift+Enter', 'Enter', 'Alt+Enter'])

  assert.equal(steerDef?.scene.id, COMPOSER_RUNNING_SCENE.id)
  assert.equal(steerDef?.defaultBinding, 'Enter | Mod+Enter')
  assert.deepEqual(steerDef?.allowedPresets, ['Enter', 'Mod+Enter', 'Alt+Enter', 'Shift+Enter'])
  assert.equal(steerDef?.allowEmpty, true)

  assert.equal(queueDef?.scene.id, 'composer-running')
  assert.equal(queueDef?.defaultBinding, 'Alt+Enter')
  assert.deepEqual(queueDef?.allowedPresets, ['Alt+Enter', 'Mod+Enter', 'Mod+Shift+Enter', 'Enter'])
  assert.equal(queueDef?.allowEmpty, true)

  // registerConversationsShortcuts delegates to Host registerShortcutDefinitions and returns disposer.
  let registered = null
  let disposed = false
  setHostShortcutRuntimeOverrideForTests({
    registerShortcutDefinitions(defs) {
      registered = defs
      return () => {
        disposed = true
      }
    },
    useShortcutBindings(ids, opts) {
      return Object.fromEntries(ids.map(id => [id, opts?.fallbacks?.[id] ?? '']))
    },
  })
  try {
    assert.equal(hasHostShortcutsSdk(), true)
    const dispose = registerConversationsShortcuts()
    assert.equal(registered, CONVERSATIONS_SHORTCUT_DEFINITIONS)
    assert.equal(disposed, false)
    dispose()
    assert.equal(disposed, true)
  } finally {
    setHostShortcutRuntimeOverrideForTests(undefined)
  }

  // Plugin startup calls registerConversationsShortcuts() and vite.config.ts bridges all 7 SDK exports.
  const [pluginSrc, viteSrc] = await Promise.all([
    readFile(new URL('../src/plugin-conversations.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../vite.config.ts', import.meta.url), 'utf8'),
  ])
  assert.match(pluginSrc, /registerConversationsShortcuts\(\)/u)
  for (
    const symbol of [
      'registerShortcutDefinitions',
      'useRegisteredShortcuts',
      'getShortcutBinding',
      'useShortcutBinding',
      'useShortcutBindings',
      'matchesShortcutEvent',
      'formatShortcutLabel',
    ]
  ) {
    assert.match(viteSrc, new RegExp(`'${symbol}'`, 'u'))
  }
})

test('default Enter | Mod+Enter send + Shift+Enter newline behavior handles both triggers, empty submit, and IME safely', () => {
  setHostShortcutRuntimeOverrideForTests({})
  try {
    const defaults = { send: 'Enter | Mod+Enter', newline: 'Shift+Enter' }

    // Both bare Enter and Mod+Enter submit when canSubmit is true, and prevent stray blank newline when disabled/empty.
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter' }, defaults, { canSubmit: true, platform: 'mac' }),
      'submit',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', metaKey: true }, defaults, { canSubmit: true, platform: 'mac' }),
      'submit',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', ctrlKey: true }, defaults, { canSubmit: true, platform: 'other' }),
      'submit',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter' }, defaults, { canSubmit: false, platform: 'mac' }),
      'prevent-empty-submit',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', metaKey: true }, defaults, { canSubmit: false, platform: 'mac' }),
      'prevent-empty-submit',
    )
    // Shift+Enter inserts newline natively without submitting.
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', shiftKey: true }, defaults, { canSubmit: true, platform: 'mac' }),
      'native',
    )
    // Ctrl+Enter does NOT submit for Mod+Enter on macOS.
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', ctrlKey: true }, defaults, { canSubmit: true, platform: 'mac' }),
      'native',
    )
    // IME composition is never hijacked.
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', isComposing: true }, defaults, { canSubmit: true, platform: 'mac' }),
      'native',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', keyCode: 229 }, defaults, { canSubmit: true, platform: 'mac' }),
      'native',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Process' }, defaults, { canSubmit: true, platform: 'mac' }),
      'native',
    )

    // Single-chord Enter only still does not submit on Mod+Enter.
    const enterOnly = { send: 'Enter', newline: 'Shift+Enter' }
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', metaKey: true }, enterOnly, { canSubmit: true, platform: 'mac' }),
      'native',
    )
  } finally {
    setHostShortcutRuntimeOverrideForTests(undefined)
  }
})

test('custom Mod+Enter / Ctrl+Enter send allows bare Enter and Shift+Enter newline naturally, and Alt+Enter newline inserts at caret', () => {
  setHostShortcutRuntimeOverrideForTests({})
  try {
    const modSend = { send: 'Mod+Enter', newline: 'Shift+Enter' }

    // macOS: Cmd+Enter submits; Ctrl+Enter does not; bare Enter & Shift+Enter insert newline natively.
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', metaKey: true }, modSend, { canSubmit: true, platform: 'mac' }),
      'submit',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', ctrlKey: true }, modSend, { canSubmit: true, platform: 'mac' }),
      'native',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter' }, modSend, { canSubmit: true, platform: 'mac' }),
      'native',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', shiftKey: true }, modSend, { canSubmit: true, platform: 'mac' }),
      'native',
    )

    // Non-macOS: Ctrl+Enter submits for Mod+Enter; bare Enter inserts newline natively.
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', ctrlKey: true }, modSend, { canSubmit: true, platform: 'other' }),
      'submit',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter' }, modSend, { canSubmit: true, platform: 'other' }),
      'native',
    )

    // Explicit Ctrl+Enter works on macOS with ctrlKey (and NOT metaKey).
    const ctrlSend = { send: 'Ctrl+Enter', newline: 'Enter' }
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', ctrlKey: true }, ctrlSend, { canSubmit: true, platform: 'mac' }),
      'submit',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', metaKey: true }, ctrlSend, { canSubmit: true, platform: 'mac' }),
      'native',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter' }, ctrlSend, { canSubmit: true, platform: 'mac' }),
      'native',
    )

    // Custom Alt+Enter newline triggers explicit selection-preserving newline insertion while Shift+Enter still works natively.
    const altNewline = { send: 'Enter', newline: 'Alt+Enter' }
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', altKey: true }, altNewline, { canSubmit: true, platform: 'mac' }),
      'insert-newline',
    )
    assert.equal(
      resolveComposerIdleKeyAction({ key: 'Enter', shiftKey: true }, altNewline, { canSubmit: true, platform: 'mac' }),
      'native',
    )

    // insertNewlineIntoText & applyComposerNewlineToEditor replace selection cleanly.
    assert.deepEqual(insertNewlineIntoText('hello world', { start: 5, end: 6 }), { text: 'hello\nworld', caret: 6 })
    let updatedText = ''
    applyComposerNewlineToEditor({
      event: { currentTarget: { selectionStart: 2, selectionEnd: 2 } },
      text: 'abcd',
      onChangeText: next => {
        updatedText = next
      },
    })
    assert.equal(updatedText, 'ab\ncd')
  } finally {
    setHostShortcutRuntimeOverrideForTests(undefined)
  }
})

test('running turn custom steer & queue matching respects canSteer, runningSubmitDefault, and migration fallbacks', () => {
  setHostShortcutRuntimeOverrideForTests({})
  try {
    const fullCaps = { canSteer: true, canSteerNow: true, canQueueNow: true }
    const interruptOnlyCaps = { canSteer: false, canSteerNow: false, canQueueNow: true }
    const emptyCaps = { canSteer: true, canSteerNow: false, canQueueNow: false }
    const defaultRunning = { steer: 'Enter | Mod+Enter', queue: 'Alt+Enter', newline: 'Shift+Enter' }

    // Default running: Enter & Mod+Enter -> steer, Alt+Enter -> queue, Shift+Enter -> native newline.
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter' }, defaultRunning, fullCaps, { platform: 'mac' }),
      'steer',
    )
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter', metaKey: true }, defaultRunning, fullCaps, { platform: 'mac' }),
      'steer',
    )
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter', altKey: true }, defaultRunning, fullCaps, { platform: 'mac' }),
      'queue',
    )
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter', shiftKey: true }, defaultRunning, fullCaps, { platform: 'mac' }),
      'native',
    )
    // Interrupt-only runtime falls back Enter (steer) to queue when canQueueNow is true.
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter' }, defaultRunning, interruptOnlyCaps, { platform: 'mac' }),
      'queue',
    )
    // Empty draft prevents stray newline on Enter.
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter' }, defaultRunning, emptyCaps, { platform: 'mac' }),
      'prevent-empty-submit',
    )

    // Custom running bindings: Mod+Enter steer, Mod+Shift+Enter queue, bare Enter inserts newline.
    const customRunning = { steer: 'Mod+Enter', queue: 'Mod+Shift+Enter', newline: 'Shift+Enter' }
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter', metaKey: true }, customRunning, fullCaps, { platform: 'mac' }),
      'steer',
    )
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter', metaKey: true, shiftKey: true }, customRunning, fullCaps, {
        platform: 'mac',
      }),
      'queue',
    )
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter' }, customRunning, fullCaps, { platform: 'mac' }),
      'native',
    )

    // Shared steer & queue binding uses runningSubmitDefault to disambiguate.
    const sharedRunning = { steer: 'Mod+Enter', queue: 'Mod+Enter', newline: 'Shift+Enter' }
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter', metaKey: true }, sharedRunning, fullCaps, {
        platform: 'mac',
        runningSubmitDefault: 'queue',
      }),
      'queue',
    )
    assert.equal(
      resolveComposerRunningKeyAction({ key: 'Enter', metaKey: true }, sharedRunning, fullCaps, {
        platform: 'mac',
        runningSubmitDefault: 'steer',
      }),
      'steer',
    )

    // Migration fallbacks preserve customized legacy uiPrefs.
    assert.deepEqual(buildComposerShortcutFallbacks(undefined), {
      [COMPOSER_SEND_SHORTCUT_ID]: 'Enter | Mod+Enter',
      [COMPOSER_NEWLINE_SHORTCUT_ID]: 'Shift+Enter',
      [COMPOSER_STEER_SHORTCUT_ID]: 'Enter | Mod+Enter',
      [COMPOSER_QUEUE_SHORTCUT_ID]: 'Alt+Enter',
    })
    assert.deepEqual(
      buildComposerShortcutFallbacks({
        runningSubmitDefault: 'queue',
        steerShortcut: 'Mod+Alt+Enter',
        queueShortcut: 'Mod+Shift+Enter',
      }),
      {
        [COMPOSER_SEND_SHORTCUT_ID]: 'Enter | Mod+Enter',
        [COMPOSER_NEWLINE_SHORTCUT_ID]: 'Shift+Enter',
        [COMPOSER_STEER_SHORTCUT_ID]: 'Alt+Enter',
        [COMPOSER_QUEUE_SHORTCUT_ID]: 'Enter | Mod+Enter',
      },
    )
    assert.deepEqual(
      buildComposerShortcutFallbacks({
        runningSubmitDefault: 'steer',
        steerShortcut: 'Mod+K',
        queueShortcut: 'Mod+Shift+K',
      }),
      {
        [COMPOSER_SEND_SHORTCUT_ID]: 'Enter | Mod+Enter',
        [COMPOSER_NEWLINE_SHORTCUT_ID]: 'Shift+Enter',
        [COMPOSER_STEER_SHORTCUT_ID]: 'Mod+K',
        [COMPOSER_QUEUE_SHORTCUT_ID]: 'Mod+Shift+K',
      },
    )
  } finally {
    setHostShortcutRuntimeOverrideForTests(undefined)
  }
})

test('dynamic formatShortcutLabel tooltips and aria-keyshortcuts update live across ChatComposerPrimaryAction and CreateComposer', () => {
  const tZh = makeTranslator(0)

  // Pure-JS formatting matches Host SDK contract across mac & other platforms.
  setHostShortcutRuntimeOverrideForTests({})
  try {
    assert.equal(detectShortcutPlatform({ platform: 'MacIntel' }), 'mac')
    assert.equal(detectShortcutPlatform({ platform: 'Win32' }), 'other')
    assert.equal(parseHostShortcutBinding('Mod+Shift+Enter')?.shift, true)
    assert.equal(formatHostShortcutLabel('Enter', 'mac'), '↵')
    assert.equal(formatHostShortcutLabel('Mod+Enter', 'mac'), '⌘ ↵')
    assert.equal(formatHostShortcutLabel('Shift+Enter', 'mac'), '⇧ ↵')
    assert.equal(formatHostShortcutLabel('Alt+Enter', 'mac'), '⌥ ↵')
    assert.equal(formatHostShortcutLabel('Ctrl+Enter', 'mac'), '⌃ ↵')
    assert.equal(formatHostShortcutLabel('Mod+Enter', 'other'), 'Ctrl + Enter')
    assert.equal(formatHostShortcutLabel('Alt+Enter', 'other'), 'Alt + Enter')
    assert.equal(formatHostShortcutLabel('Enter | Mod+Enter', 'mac'), '↵ / ⌘ ↵')
    assert.equal(formatHostShortcutLabel('Enter | Mod+Enter', 'other'), 'Enter / Ctrl + Enter')
    assert.equal(formatAriaKeyShortcuts('Mod+Enter', 'mac'), 'Meta+Enter')
    assert.equal(formatAriaKeyShortcuts('Mod+Enter', 'other'), 'Control+Enter')
    assert.equal(formatAriaKeyShortcuts('Enter | Mod+Enter', 'mac'), 'Enter Meta+Enter')
    assert.equal(formatAriaKeyShortcuts('Enter | Mod+Enter', 'other'), 'Enter Control+Enter')
    assert.equal(formatAriaKeyShortcuts('Enter', 'mac'), 'Enter')

    const customHints = formatComposerShortcutHints(
      { send: 'Mod+Enter', newline: 'Enter', steer: 'Alt+Enter', queue: 'Mod+Shift+Enter' },
      { platform: 'mac', canSteer: true },
    )
    assert.deepEqual(customHints.labels, {
      send: '⌘ ↵',
      newline: '↵',
      steer: '⌥ ↵',
      queue: '⇧ ⌘ ↵',
    })
    assert.deepEqual(customHints.ariaKeyShortcuts, {
      send: 'Meta+Enter',
      steer: 'Alt+Enter',
      queue: 'Shift+Meta+Enter',
    })

    // ChatComposerPrimaryAction renders dynamic title + aria-keyshortcuts for send, steer, and queue.
    const sendHtml = renderToStaticMarkup(
      React.createElement(ChatComposerPrimaryAction, {
        t: tZh,
        running: false,
        hasDraftContent: true,
        canSteer: true,
        canControlTurn: true,
        canSubmitTurn: true,
        busy: false,
        submitDisabled: false,
        steerDisabled: false,
        shortcutLabels: customHints.labels,
        ariaKeyShortcuts: customHints.ariaKeyShortcuts,
        onSend: () => {},
        onSteer: () => {},
        onQueue: () => {},
        onStop: () => {},
      }),
    )
    assert.match(sendHtml, /title="发送 \(⌘ ↵\)"/u)
    assert.match(sendHtml, /aria-keyshortcuts="Meta\+Enter"/u)

    const steerHtml = renderToStaticMarkup(
      React.createElement(ChatComposerPrimaryAction, {
        t: tZh,
        running: true,
        hasDraftContent: true,
        canSteer: true,
        canControlTurn: true,
        canSubmitTurn: true,
        busy: false,
        submitDisabled: false,
        steerDisabled: false,
        runningSubmitDefault: 'steer',
        shortcutLabels: customHints.labels,
        ariaKeyShortcuts: customHints.ariaKeyShortcuts,
        onSend: () => {},
        onSteer: () => {},
        onQueue: () => {},
        onStop: () => {},
      }),
    )
    assert.match(steerHtml, new RegExp(`title="${tZh('steer')} \\(⌥ ↵\\)"`, 'u'))
    assert.match(steerHtml, /aria-keyshortcuts="Alt\+Enter"/u)
  } finally {
    setHostShortcutRuntimeOverrideForTests(undefined)
  }

  // Host SDK live override flows into CreateComposer button title & aria-keyshortcuts + calls useRegisteredShortcuts!
  let hookRegistered = null
  setHostShortcutRuntimeOverrideForTests({
    registerShortcutDefinitions: () => () => {},
    useRegisteredShortcuts(defs) {
      hookRegistered = defs
    },
    useShortcutBindings() {
      return {
        [COMPOSER_SEND_SHORTCUT_ID]: 'Mod+Enter',
        [COMPOSER_NEWLINE_SHORTCUT_ID]: 'Enter',
        [COMPOSER_STEER_SHORTCUT_ID]: 'Mod+Enter',
        [COMPOSER_QUEUE_SHORTCUT_ID]: 'Alt+Enter',
      }
    },
    formatShortcutLabel(binding) {
      return binding === 'Mod+Enter' ? '⌘ ↵' : binding
    },
  })
  try {
    const createHtml = renderToStaticMarkup(
      React.createElement(CreateComposer, {
        t: tZh,
        models: [
          {
            hostId: 'local',
            ref: { providerId: 'codex', modelId: 'gpt-5.4' },
            label: 'GPT-5.4',
            features: [],
          },
        ],
        providerFilter: 'codex',
        setProviderFilter: () => {},
        chosen: 'local:codex:gpt-5.4',
        setChosen: () => {},
        selectedModel: {
          hostId: 'local',
          ref: { providerId: 'codex', modelId: 'gpt-5.4' },
          label: 'GPT-5.4',
          features: [],
        },
        choices: { effort: '', fastMode: false, mcp: 'default', names: '' },
        setChoices: () => {},
        cwd: '/tmp',
        setCwd: () => {},
        draft: { text: 'hello', note: '' },
        onDraftChange: () => {},
        filesController: {
          files: [],
          readyStagedAttachments: [],
          rejections: [],
          disabledPasteNames: [],
          pasteRejectionBlocked: false,
          reading: false,
          stagedUploading: false,
          sendEvaluation: { allowed: true },
          steerEvaluation: { allowed: true },
          stagingMode: 'memory',
          capability: { canSelectText: true, acceptAttr: '*/*' },
          inputRef: { current: null },
          handlePaste: () => {},
          handleFileInputChange: () => {},
          openFilePicker: () => {},
          removeFile: () => {},
          dismissNotices: () => {},
        },
        busy: false,
        pending: false,
        canCreateAndSend: true,
        onSend: () => {},
      }),
    )
    assert.equal(hookRegistered, CONVERSATIONS_SHORTCUT_DEFINITIONS)
    assert.match(createHtml, new RegExp(`title="${tZh('create.send')} \\(⌘ ↵\\)"`, 'u'))
    assert.match(createHtml, /aria-keyshortcuts="(Meta|Control)\+Enter"/u)
  } finally {
    setHostShortcutRuntimeOverrideForTests(undefined)
  }
})

test('graceful fallback on older Hosts without shortcut exports preserves defaults and legacy running shortcuts', () => {
  setHostShortcutRuntimeOverrideForTests({})
  try {
    assert.equal(hasHostShortcutsSdk(), false)
    const dispose = registerConversationsShortcuts()
    assert.equal(typeof dispose, 'function')
    dispose()

    // Hook works cleanly in SSR/render without Host SDK exports.
    let captured = null
    function Probe() {
      captured = useConversationsComposerShortcuts(
        { runningSubmitDefault: 'steer', steerShortcut: 'Mod+Alt+Enter', queueShortcut: 'Mod+Shift+Enter' },
        { platform: 'mac', canSteer: true },
      )
      return React.createElement('div', null, captured.hints.labels.send)
    }
    const html = renderToStaticMarkup(React.createElement(Probe))
    assert.equal(html, '<div>↵ / ⌘ ↵</div>')
    assert.equal(captured.bindings.send, 'Enter | Mod+Enter')
    assert.equal(captured.bindings.newline, 'Shift+Enter')
    assert.equal(captured.bindings.steer, 'Enter | Mod+Enter')
    assert.equal(captured.bindings.queue, 'Alt+Enter')

    // On older Hosts, dispatchChatComposerSubmitKey handles new defaults AND falls back to legacy Mod+Alt+Enter / Mod+Shift+Enter.
    const calls = []
    const legacyEvent = makeFakeEvent({ key: 'Enter', metaKey: true, shiftKey: true })
    dispatchChatComposerSubmitKey({
      event: legacyEvent,
      running: true,
      bindings: captured.bindings,
      runningCaps: { canSteer: true, canSteerNow: true, canQueueNow: true },
      runningSubmitDefault: 'steer',
      canSubmitIdle: true,
      onSteer: () => calls.push('steer'),
      onQueue: () => calls.push('queue'),
      onSubmitIdle: () => calls.push('send'),
      onInsertNewline: () => calls.push('newline'),
      resolveLegacyRunningAction: caps => resolveRunningSubmitShortcutAction(legacyEvent, undefined, caps),
    })
    assert.equal(legacyEvent.defaultPrevented, true)
    assert.deepEqual(calls, ['queue'])
  } finally {
    setHostShortcutRuntimeOverrideForTests(undefined)
  }
})

test('PublicMarkdownEditor root capture onKeyDownCapture runs before target insertLineBreak when Shift+Enter is bound to send/steer', () => {
  // Simulates React 18/19 event dispatch order:
  // 1) Ancestor (React root) capture listener runs PublicMarkdownEditor's `onKeyDownCapture={props.onKeyDown}`
  // 2) Target `<textarea>` listener runs usePublicMarkdownEditor's `input.addEventListener('keydown', insertLineBreak, true)`
  const trace = []
  const shiftEnterEvent = makeFakeEvent({ key: 'Enter', shiftKey: true })

  // Step 1: React root capture phase invokes our composer key handler with Shift+Enter bound to steer.
  const bindings = { send: 'Enter', newline: 'Enter', steer: 'Shift+Enter', queue: 'Alt+Enter' }
  dispatchChatComposerSubmitKey({
    event: shiftEnterEvent,
    running: true,
    bindings,
    runningCaps: { canSteer: true, canSteerNow: true, canQueueNow: true },
    runningSubmitDefault: 'steer',
    canSubmitIdle: true,
    onSteer: () => trace.push('steer'),
    onQueue: () => trace.push('queue'),
    onSubmitIdle: () => trace.push('send'),
    onInsertNewline: () => trace.push('custom-newline'),
  })

  // Step 2: Target phase runs usePublicMarkdownEditor's insertLineBreak guard (`if (event.defaultPrevented ...) return`).
  const simulateInsertLineBreak = event => {
    if (event.defaultPrevented || event.key !== 'Enter' || !event.shiftKey || event.isComposing) return
    trace.push('native-shift-enter-newline')
  }
  simulateInsertLineBreak(shiftEnterEvent)

  assert.equal(shiftEnterEvent.defaultPrevented, true)
  assert.deepEqual(trace, ['steer'])

  // Conversely, when Shift+Enter is NOT bound to send/steer, onKeyDownCapture leaves defaultPrevented=false
  // so insertLineBreak cleanly inserts the newline!
  const normalTrace = []
  const normalShiftEnter = makeFakeEvent({ key: 'Enter', shiftKey: true })
  dispatchChatComposerSubmitKey({
    event: normalShiftEnter,
    running: false,
    bindings: { send: 'Enter', newline: 'Shift+Enter', steer: 'Enter', queue: 'Alt+Enter' },
    runningCaps: { canSteer: true, canSteerNow: true, canQueueNow: true },
    runningSubmitDefault: 'steer',
    canSubmitIdle: true,
    onSteer: () => normalTrace.push('steer'),
    onQueue: () => normalTrace.push('queue'),
    onSubmitIdle: () => normalTrace.push('send'),
    onInsertNewline: () => normalTrace.push('custom-newline'),
  })
  if (!normalShiftEnter.defaultPrevented && normalShiftEnter.key === 'Enter' && normalShiftEnter.shiftKey) {
    normalTrace.push('native-shift-enter-newline')
  }
  assert.equal(normalShiftEnter.defaultPrevented, false)
  assert.deepEqual(normalTrace, ['native-shift-enter-newline'])

  // And verify Pure-JS matcher splits multi-chord bindings before delegating to older single-chord Host matchers.
  const delegatedBindings = []
  setHostShortcutRuntimeOverrideForTests({
    matchesShortcutEvent(_ev, binding) {
      delegatedBindings.push(binding)
      return binding === 'Mod+Enter'
    },
  })
  try {
    assert.equal(matchesHostShortcutEvent({ key: 'Enter', metaKey: true }, 'Enter | Mod+Enter'), true)
    assert.deepEqual(delegatedBindings, ['Enter', 'Mod+Enter'])
  } finally {
    setHostShortcutRuntimeOverrideForTests(undefined)
  }
})

test('IME composition guard blocks idle send, running steer/queue, and legacy running shortcuts across all macOS IME event orderings', () => {
  setHostShortcutRuntimeOverrideForTests({})
  try {
    const bindings = {
      send: 'Enter | Mod+Enter',
      newline: 'Shift+Enter',
      steer: 'Enter | Mod+Enter',
      queue: 'Alt+Enter',
    }
    const queueOnEnterBindings = {
      send: 'Enter | Mod+Enter',
      newline: 'Shift+Enter',
      steer: 'Alt+Enter',
      queue: 'Enter | Mod+Enter',
    }

    // 1. Direct event flags: isComposing, nativeEvent.isComposing, keyCode 229, nativeEvent.keyCode 229, key Process, symbol
    for (
      const init of [
        { key: 'Enter', isComposing: true },
        { key: 'Enter', nativeEvent: { isComposing: true } },
        { key: 'Enter', keyCode: 229 },
        { key: 'Enter', nativeEvent: { keyCode: 229 } },
        { key: 'Process', code: 'Enter' },
        { key: 'Enter', [IME_COMPOSING_KEYDOWN_SYMBOL]: true },
      ]
    ) {
      assert.equal(isImeComposingEvent(init), true)
      const idleEv = makeFakeEvent(init)
      assert.equal(resolveComposerIdleKeyAction(idleEv, bindings, { canSubmit: true, platform: 'mac' }), 'native')
      assert.equal(
        resolveComposerRunningKeyAction(
          idleEv,
          bindings,
          { canSteer: true, canSteerNow: true, canQueueNow: true },
          { platform: 'mac' },
        ),
        'native',
      )
      assert.equal(
        resolveComposerRunningKeyAction(
          idleEv,
          queueOnEnterBindings,
          { canSteer: true, canSteerNow: true, canQueueNow: true },
          { platform: 'mac', runningSubmitDefault: 'queue' },
        ),
        'native',
      )
      assert.equal(
        resolveRunningSubmitShortcutAction(
          { key: 'Enter', metaKey: true, ...init },
          undefined,
          { canSteer: true, canSteerNow: true, canQueueNow: true },
        ),
        undefined,
      )
    }

    // 2. macOS WebKit/Chromium: compositionstart -> compositionupdate -> compositionend -> confirming keydown(Enter, isComposing: false)
    let clock = 1_000
    const guard = createImeCompositionGuard({ graceMs: 100, now: () => clock })
    guard.onCompositionStart()
    guard.onCompositionUpdate()
    guard.onCompositionEnd()
    clock += 15

    const confirmEnter = makeFakeEvent({ key: 'Enter', code: 'Enter', keyCode: 13, isComposing: false })
    assert.equal(guard.onKeyDown(confirmEnter), true)
    assert.equal(confirmEnter.nativeEvent.isComposing, true)
    // Subsequent dispatch on the exact same marked event does not send/steer/queue or preventDefault.
    const calls = []
    dispatchChatComposerSubmitKey({
      event: confirmEnter,
      running: false,
      bindings,
      runningCaps: { canSteer: true, canSteerNow: true, canQueueNow: true },
      runningSubmitDefault: 'steer',
      canSubmitIdle: true,
      onSteer: () => calls.push('steer'),
      onQueue: () => calls.push('queue'),
      onSubmitIdle: () => calls.push('send'),
      onInsertNewline: () => calls.push('newline'),
    })
    assert.equal(confirmEnter.defaultPrevented, false)
    assert.deepEqual(calls, [])

    // Running turn steer/queue also ignores the confirming Enter.
    dispatchChatComposerSubmitKey({
      event: confirmEnter,
      running: true,
      bindings,
      runningCaps: { canSteer: true, canSteerNow: true, canQueueNow: true },
      runningSubmitDefault: 'steer',
      canSubmitIdle: true,
      onSteer: () => calls.push('steer'),
      onQueue: () => calls.push('queue'),
      onSubmitIdle: () => calls.push('send'),
      onInsertNewline: () => calls.push('newline'),
    })
    assert.equal(confirmEnter.defaultPrevented, false)
    assert.deepEqual(calls, [])

    // Immediate next physical Enter (after confirming Enter was consumed) submits cleanly with zero sluggishness.
    clock += 10
    const realEnter = makeFakeEvent({ key: 'Enter', code: 'Enter', keyCode: 13, isComposing: false })
    assert.equal(guard.onKeyDown(realEnter), false)
    dispatchChatComposerSubmitKey({
      event: realEnter,
      running: false,
      bindings,
      runningCaps: { canSteer: true, canSteerNow: true, canQueueNow: true },
      runningSubmitDefault: 'steer',
      canSubmitIdle: true,
      onSteer: () => calls.push('steer'),
      onQueue: () => calls.push('queue'),
      onSubmitIdle: () => calls.push('send'),
      onInsertNewline: () => calls.push('newline'),
    })
    assert.equal(realEnter.defaultPrevented, true)
    assert.deepEqual(calls, ['send'])

    // 3. Active composition Enter with isComposing: false -> blocked; next Enter after compositionend submits immediately.
    clock = 2_000
    guard.onCompositionStart()
    const inCompEnter = makeFakeEvent({ key: 'Enter', code: 'Enter', keyCode: 13, isComposing: false })
    assert.equal(guard.onKeyDown(inCompEnter), true)
    guard.onCompositionEnd()
    const afterActiveEnter = makeFakeEvent({ key: 'Enter', code: 'Enter', keyCode: 13, isComposing: false })
    assert.equal(guard.onKeyDown(afterActiveEnter), false)
  } finally {
    setHostShortcutRuntimeOverrideForTests(undefined)
  }
})
