import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'
import { makeDocsMemory, SESSION_REF } from './turn-files-fixtures.mjs'

const { messages } = await import('../src/locales.ts')
const { prepareQueuedSendTarget, sendSessionTextTurn } = await import('../src/chat-send.ts')
const { resolveChatEffortPolicy } = await import('../src/reasoning-effort.tsx')
const { filterMenuItems } = await import('../src/searchable-menu.tsx')
const { Notebook } = await import('../src/session.ts')

const GPT5_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'codex', modelId: 'gpt-5.4' },
  hostId: 'codex-local',
  label: 'GPT-5.4',
  features: [
    'configure-idle-model/v1',
    'creation-settings/v1',
    'reasoning-effort/low',
    'reasoning-effort/medium',
    'reasoning-effort/high',
    'reasoning-effort/xhigh',
  ],
}

const GPT5_MINI_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'codex', modelId: 'gpt-5-mini' },
  hostId: 'codex-local',
  label: 'GPT-5 Mini',
  features: ['configure-idle-model/v1', 'reasoning-effort/low', 'reasoning-effort/medium'],
}

function makeChat(running, effort = 'medium') {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SESSION_REF,
    hostId: 'codex-local',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    cwd: '/workspace/demo',
    state: 'active',
    reasoningEffort: effort,
    turns: [
      {
        id: 'turn-1',
        state: running ? 'in-progress' : 'completed',
        items: [{ id: 'u1', kind: 'user-message', text: 'initial turn' }],
      },
    ],
  }
}

test('reasoning effort remains configurable while a turn is running and effort.busy notice is removed', () => {
  const runningChat = makeChat(true, 'medium')
  const inPlacePolicy = resolveChatEffortPolicy({
    chat: runningChat,
    model: GPT5_MODEL,
    canControl: true,
    running: true,
  })
  assert.deepEqual(inPlacePolicy, {
    mode: 'in-place',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    canConfigure: true,
  })

  const continuationModel = {
    ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4-6' },
    hostId: 'claude-local',
    features: ['creation-settings/v1', 'reasoning-effort/medium', 'reasoning-effort/high'],
  }
  const contPolicy = resolveChatEffortPolicy({
    chat: runningChat,
    model: continuationModel,
    canControl: true,
    running: true,
  })
  assert.deepEqual(contPolicy, {
    mode: 'continuation',
    efforts: ['medium', 'high'],
    canConfigure: true,
  })

  const zh = messages(0)
  const en = messages(1)
  assert.equal('effort.busy' in zh, false, 'effort.busy must be removed from zh locales')
  assert.equal('effort.busy' in en, false, 'effort.busy must be removed from en locales')
  for (const text of Object.values(zh)) {
    assert.doesNotMatch(text, /运行中暂不可调整推理强度/u)
  }
})

test('mid-turn effort change queues and steers without mutating mid-turn, then applies on next turn', async () => {
  const docs = makeDocsMemory()
  const book = await Notebook.open(docs, SESSION_REF)
  const controlCalls = []
  const submitCalls = []
  const steerCalls = []
  let currentChat = makeChat(true, 'medium')

  const platform = {
    status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.control', 'turns.submit', 'turns.control'] }),
    tasks: {
      async control(req) {
        controlCalls.push(req)
        if (req.action === 'configure-model-v1') {
          currentChat = { ...currentChat, reasoningEffort: req.effort }
          return {
            ok: true,
            value: {
              action: 'configure-model-v1',
              session: { ref: currentChat.ref, model: { providerId: 'codex', modelId: req.modelId } },
              ...(req.effort ? { effort: req.effort } : {}),
            },
          }
        }
        return { ok: false, error: { code: 'invalid-request' } }
      },
    },
    turns: {
      async submit(req) {
        submitCalls.push(req)
        return { ok: true, value: { session: req.session, turnId: 'turn-2' } }
      },
      async control(req) {
        steerCalls.push(req)
        return { ok: true, value: { session: req.session, turnId: req.turnId } }
      },
    },
  }

  let confirmedRecord
  let pendingSelection = { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local', effort: 'high' }
  const resolveLatestForSend = chat => ({
    latestAppliedEffort: chat.reasoningEffort,
    activeChoice: pendingSelection,
  })
  const recordConfirmedIdleChange = (model, effort) => {
    confirmedRecord = { modelId: model.ref.modelId, effort }
    pendingSelection = { providerId: 'codex', modelId: model.ref.modelId, hostId: model.hostId, effort }
  }
  const t = k => k

  // 1. Mid-turn steer with pending same-model effort succeeds without calling configure-model-v1.
  await sendSessionTextTurn({
    t,
    platform,
    documents: docs,
    book,
    target: SESSION_REF,
    source: { text: 'steer while turn runs', note: '' },
    mode: 'steer',
    models: [GPT5_MODEL, GPT5_MINI_MODEL],
    runtimeTargets: [],
    resolveLatestForSend,
    recordConfirmedIdleChange,
    clearPendingAfterContinuation: () => {},
    read: async () => currentChat,
    live: () => true,
    onDraftSync: () => {},
    onError: () => {},
  })
  assert.equal(controlCalls.length, 0, 'steer must not invoke configure-model-v1 mid-turn')
  assert.equal(steerCalls.length, 1)
  await book.change(d => {
    d.receipt = null
  })

  // 2. Mid-turn steer with a DIFFERENT model still fails closed with target.busy.
  await assert.rejects(
    () =>
      sendSessionTextTurn({
        t,
        platform,
        documents: docs,
        book,
        target: SESSION_REF,
        source: { text: 'cannot switch model on steer', note: '' },
        mode: 'steer',
        models: [GPT5_MODEL, GPT5_MINI_MODEL],
        runtimeTargets: [],
        resolveLatestForSend: chat => ({
          latestAppliedEffort: chat.reasoningEffort,
          activeChoice: { providerId: 'codex', modelId: 'gpt-5-mini', hostId: 'codex-local', effort: 'low' },
        }),
        recordConfirmedIdleChange,
        clearPendingAfterContinuation: () => {},
        read: async () => currentChat,
        live: () => true,
        onDraftSync: () => {},
        onError: () => {},
      }),
    /target\.busy/u,
  )

  // 3. Mid-turn queue with pending effort enqueues cleanly without calling configure-model-v1 mid-turn.
  await sendSessionTextTurn({
    t,
    platform,
    documents: docs,
    book,
    target: SESSION_REF,
    source: { text: 'queued with high effort', note: '' },
    mode: 'queue',
    models: [GPT5_MODEL, GPT5_MINI_MODEL],
    runtimeTargets: [],
    resolveLatestForSend,
    recordConfirmedIdleChange,
    clearPendingAfterContinuation: () => {},
    read: async () => currentChat,
    live: () => true,
    onDraftSync: () => {},
    onError: () => {},
  })
  assert.equal(controlCalls.length, 0, 'queue must not invoke configure-model-v1 mid-turn')
  assert.equal(book.data.queue.length, 1)
  assert.equal(book.data.queue[0].draft.text, 'queued with high effort')

  // 4. Once the active turn completes, prepareQueuedSendTarget applies pending effort before dispatching the queued turn.
  currentChat = makeChat(false, 'medium')
  const prepared = await prepareQueuedSendTarget({
    platform,
    book,
    target: SESSION_REF,
    chat: currentChat,
    draft: book.data.queue[0].draft,
    models: [GPT5_MODEL, GPT5_MINI_MODEL],
    resolveLatestForSend,
    recordConfirmedIdleChange,
    read: async () => currentChat,
    live: () => true,
  })
  assert.equal(controlCalls.length, 1)
  assert.deepEqual(controlCalls[0], {
    action: 'configure-model-v1',
    session: SESSION_REF,
    modelId: 'gpt-5.4',
    expectedModelId: 'gpt-5.4',
    effort: 'high',
  })
  assert.deepEqual(confirmedRecord, { modelId: 'gpt-5.4', effort: 'high' })
  assert.equal(prepared.reasoningEffort, 'high')
  assert.equal(book.data.modelChange, undefined)

  // 5. Fresh idle send with another effort change applies cleanly before turns.submit.
  await book.change(d => {
    d.queue = []
  })
  pendingSelection = { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'codex-local', effort: 'xhigh' }
  await sendSessionTextTurn({
    t,
    platform,
    documents: docs,
    book,
    target: SESSION_REF,
    source: { text: 'next idle turn at xhigh', note: '' },
    mode: 'send',
    models: [GPT5_MODEL, GPT5_MINI_MODEL],
    runtimeTargets: [],
    resolveLatestForSend,
    recordConfirmedIdleChange,
    clearPendingAfterContinuation: () => {},
    read: async () => currentChat,
    live: () => true,
    onDraftSync: () => {},
    onError: () => {},
  })
  assert.equal(controlCalls.length, 2)
  assert.equal(controlCalls[1].effort, 'xhigh')
  assert.equal(submitCalls.length, 1)
  assert.equal(submitCalls[0].message, 'next idle turn at xhigh')
})

test('filterMenuItems preserves catalog order and matches multi-term queries across label, id, and searchText', () => {
  const catalog = [
    { id: 'openai/gpt-5.4', label: 'GPT-5.4', searchText: ['gpt-5.4', 'openai', 'codex-local'] },
    { id: 'openai/gpt-5-mini', label: 'GPT-5 Mini', searchText: ['gpt-5-mini', 'openai', 'codex-local'] },
    { id: 'anthropic/claude-sonnet-4-6', label: 'Claude Sonnet 4.6', searchText: ['claude', 'anthropic'] },
  ]
  assert.deepEqual(filterMenuItems(catalog, ''), catalog)
  assert.deepEqual(
    filterMenuItems(catalog, 'openai gpt').map(item => item.id),
    ['openai/gpt-5.4', 'openai/gpt-5-mini'],
  )
  assert.deepEqual(
    filterMenuItems(catalog, '4.6 claude').map(item => item.id),
    ['anthropic/claude-sonnet-4-6'],
  )
  assert.deepEqual(filterMenuItems(catalog, 'nonexistent'), [])
})

test('collapsible model selector defaults collapsed on open, collapses on select, and follows CSS guardrails', async () => {
  const [searchableSrc, createMenusSrc, settingsCss] = await Promise.all([
    readFile(new URL('../src/searchable-menu.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-target-menus.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-settings.css', import.meta.url), 'utf8'),
  ])

  // Defaults to collapsed on mount and resets to collapsed every time the popover opens/closes.
  assert.match(searchableSrc, /const \[expanded, setExpanded\] = useState\(false\)/u)
  assert.match(searchableSrc, /useEffect\(\(\) => \{\s*setExpanded\(false\)\s*setQuery\(''\)\s*\}, \[open\]\)/u)
  assert.match(
    searchableSrc,
    /const shouldCollapse = \(props\.collapsible \?\? props\.header !== undefined\) && selectedItem !== undefined/u,
  )

  // Disclosure button shows selected model leading icon + name and exposes aria-expanded/aria-controls.
  assert.match(searchableSrc, /data-model-disclosure='true'/u)
  assert.match(searchableSrc, /aria-expanded=\{expanded\}/u)
  assert.match(searchableSrc, /aria-controls=\{panelId\}/u)
  assert.match(searchableSrc, /cx-model-disclosure-leading/u)
  assert.match(searchableSrc, /cx-model-disclosure-label/u)

  // Selecting an option collapses the model list cleanly back to the selected-model disclosure header.
  assert.match(
    searchableSrc,
    /const handleSelectOption = \(id: string\) => \{\s*onSelect\(id\)\s*setQuery\(''\)\s*setExpanded\(false\)/u,
  )

  // New Chat target menu opts into collapsible mode explicitly.
  assert.match(createMenusSrc, /collapsible=\{Boolean\(selectedModel\)\}/u)

  // Styles use zero !important, zero Host .cxr- piercing, and honor prefers-reduced-motion.
  assert.doesNotMatch(settingsCss, /!important/u)
  assert.doesNotMatch(settingsCss, /\.cxr-/u)
  assert.match(settingsCss, /\.cx-model-menu-collapsible\b/u)
  assert.match(settingsCss, /\.cx-model-disclosure\[aria-expanded="true"\] \.cx-model-disclosure-chevron/u)
  assert.match(settingsCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.cx-model-disclosure\b/u)
})
