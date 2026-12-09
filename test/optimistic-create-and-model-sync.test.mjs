import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const Popover = ({ trigger, content, open }) => React.createElement('div', null, trigger, open ? content : null)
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
const { createFirstMessage, isDefiniteCreationFailure } = await import('../src/create-first-message.ts')
const { applyIdleModelChange } = await import('../src/model-change.tsx')
const { messages } = await import('../src/locales.ts')
const {
  buildCreatedSessionInitialProjection,
  buildOptimisticSessionSummary,
  buildSidebarOptimisticOverlay,
  createOptimisticSessionState,
  deriveOptimisticTitle,
  executeOptimisticCreate,
  isOptimisticSessionRef,
  OptimisticCreateChatPane,
} = await import('../src/optimistic-create.tsx')
const { emptyOrganizationState, createGroup } = await import('../src/organization.ts')
const {
  PendingTargetBar,
  resolveDefaultExternalTarget,
  resolvePendingTargetInfo,
} = await import('../src/pending-target-bar.tsx')
const { readCachedSessionProjection, resetConversationSwrCacheForTests } = await import('../src/session-cache.ts')
const { key, Notebook } = await import('../src/session.ts')
const {
  isHydratingSessionModel,
  lookupCreatedSessionTarget,
  registerCreatedSessionTarget,
  resetCreatedSessionTargetsForTests,
  resolveEffectiveSessionTarget,
} = await import('../src/target-selection.ts')

const zh = messages(0)
const tZh = k => zh[k] ?? k

function createMemoryDocs() {
  const rows = new Map()
  return {
    rows,
    async load(id) {
      return rows.has(id) ? { status: 'loaded', snapshot: structuredClone(rows.get(id)) } : { status: 'missing' }
    },
    async replace({ documentId, expectedRevision, schemaVersion, value }) {
      if ((rows.get(documentId)?.revision ?? 0) !== expectedRevision) return { status: 'conflict' }
      const snapshot = { revision: expectedRevision + 1, schemaVersion, value: structuredClone(value) }
      rows.set(documentId, snapshot)
      return { status: 'accepted', snapshot }
    },
  }
}

const ARK_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'ark', modelId: 'ark-deepseek-v4.1-flash-1017' },
  hostId: 'codex-local',
  label: 'ark-deepseek-v4.1-flash-1017',
  isDefault: true,
  features: ['creation-settings/v1', 'configure-idle-model/v1'],
}

const GPT_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', modelId: 'gpt-6.1-sol' },
  hostId: 'codex-local',
  label: 'gpt-6.1-sol',
  features: ['creation-settings/v1', 'configure-idle-model/v1', 'reasoning-effort/high'],
}

const RUNTIME_TARGETS = [
  {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'ark',
    serviceLabel: '火山方舟',
    model: ARK_MODEL,
  },
  {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'openai',
    serviceLabel: 'OpenAI',
    model: GPT_MODEL,
  },
]

test('deriveOptimisticTitle and sidebar overlay place optimistic chat in pinned, custom group, or project slot', () => {
  assert.equal(
    deriveOptimisticTitle({
      text: '\n  帮我排查  模型同步问题  \n第二行补充',
      fallbackTitle: '新建对话',
    }),
    '帮我排查 模型同步问题',
  )
  assert.equal(
    deriveOptimisticTitle({
      text: '   ',
      attachmentNames: ['report.pdf'],
      fallbackTitle: '新建对话',
    }),
    'report.pdf',
  )

  const optimistic = createOptimisticSessionState({
    id: 'opt-1',
    draft: { text: '修复模型回退\n详细说明', note: '' },
    model: GPT_MODEL,
    effort: 'high',
    cwd: '/workspace/app',
    matchedTarget: RUNTIME_TARGETS[1],
    intent: { pinOnCreate: true },
    fallbackTitle: '新建对话',
  })
  assert.equal(isOptimisticSessionRef(optimistic.tempRef), true)
  const summary = buildOptimisticSessionSummary(optimistic)
  assert.equal(summary.model.modelId, 'gpt-6.1-sol')
  assert.equal(summary.title, '修复模型回退')
  assert.equal(summary.runState, 'in-progress')

  // Pinned intent overlays into pinned org state without mutating persisted org.
  const baseOrg = emptyOrganizationState()
  const pinnedOverlay = buildSidebarOptimisticOverlay({
    optimistic,
    sessions: [],
    org: baseOrg,
    selected: undefined,
    creating: true,
  })
  assert.equal(pinnedOverlay.sessions.length, 1)
  assert.deepEqual(pinnedOverlay.selected, optimistic.tempRef)
  assert.equal(pinnedOverlay.creating, false)
  assert.equal(pinnedOverlay.org.sessions[key(optimistic.tempRef)]?.pinned, true)
  assert.equal(baseOrg.sessions[key(optimistic.tempRef)], undefined)

  // Custom group intent overlays into the target custom group.
  const { state: withGroup, group } = createGroup(baseOrg, '重点任务')
  assert.ok(group)
  const groupedOptimistic = { ...optimistic, intent: { targetGroupId: group.id } }
  const groupedOverlay = buildSidebarOptimisticOverlay({
    optimistic: groupedOptimistic,
    sessions: [],
    org: withGroup,
    selected: undefined,
    creating: true,
  })
  assert.equal(groupedOverlay.org.sessions[key(optimistic.tempRef)]?.groupId, group.id)

  // Once handed off in routed mode, temporary sidebar entry is removed to prevent duplicates.
  const handedOffOverlay = buildSidebarOptimisticOverlay({
    optimistic: { ...optimistic, handedOffRef: { providerId: 'openai', remoteSessionId: 'real-1' } },
    sessions: [],
    org: baseOrg,
    selected: undefined,
    creating: true,
  })
  assert.equal(handedOffOverlay.sessions.length, 0)
  assert.equal(handedOffOverlay.creating, true)

  // SSR of OptimisticCreateChatPane renders header title, user bubble, thinking indicator, exact model + effort, and zero error boxes.
  const html = renderToStaticMarkup(
    React.createElement(OptimisticCreateChatPane, {
      t: tZh,
      optimistic,
      runtimeTargets: RUNTIME_TARGETS,
      showExpandListButton: false,
      onExpandList: () => {},
      onReturnToList: () => {},
    }),
  )
  assert.match(html, /data-optimistic-create-pane="true"/)
  assert.match(html, /修复模型回退/)
  assert.match(html, /思考中/)
  assert.match(html, /gpt-6\.1-sol/)
  assert.doesNotMatch(html, /ark-deepseek-v4\.1-flash-1017/)
  assert.doesNotMatch(html, /创建结果待核对/)
  assert.doesNotMatch(html, /下次发送将应用设置/)
})

test('executeOptimisticCreate transitions immediately without pending banner and preserves gpt-6.1-sol even when initial read reports unknown', async () => {
  resetCreatedSessionTargetsForTests()
  resetConversationSwrCacheForTests()
  const docs = createMemoryDocs()
  const journal = await Notebook.open(docs, 'creation-v1')
  const createdRef = { providerId: 'openai', remoteSessionId: 'sess-real-1' }

  let resolveCreate
  const createGate = new Promise(resolve => {
    resolveCreate = resolve
  })
  let submitCount = 0
  const platform = {
    status: () => ({
      mode: 'ready',
      hostId: 'codex-local',
      supportedCapabilities: ['tasks.create', 'turns.submit', 'tasks.control'],
    }),
    tasks: {
      async create() {
        await createGate
        return {
          ok: true,
          value: {
            status: 'created',
            settingsStatus: 'applied',
            session: {
              contract: 'cordisx.platform-session/v1',
              schemaVersion: 1,
              ref: createdRef,
              hostId: 'codex-local',
              model: { providerId: 'openai', modelId: 'gpt-6.1-sol' },
              cwd: '/workspace/app',
              title: '',
              state: 'active',
            },
          },
        }
      },
      async read() {
        // Simulate real 1.0.0 hydrating readback returning modelId: 'unknown'.
        return {
          ok: true,
          value: {
            contract: 'cordisx.platform-session/v1',
            schemaVersion: 1,
            ref: createdRef,
            hostId: 'codex-local',
            model: { providerId: 'openai', modelId: 'unknown' },
            cwd: '/workspace/app',
            title: '',
            state: 'active',
            turns: [],
          },
        }
      },
    },
    turns: {
      async submit() {
        submitCount += 1
        return { ok: true, value: { session: createdRef, turnId: 'turn-1' } }
      },
    },
  }

  let optimisticState
  let draftState = { text: '请用 gpt-6.1-sol 分析', note: '' }
  const pendingCalls = []
  const errors = []
  let liveTurnHandoff
  let activatedRef
  let sessionsList = []
  let orgState = emptyOrganizationState()
  let intent = { pinOnCreate: true }

  const runPromise = executeOptimisticCreate({
    t: tZh,
    platform,
    hostId: 'codex-local',
    caps: ['tasks.create', 'turns.submit', 'tasks.control'],
    models: [ARK_MODEL, GPT_MODEL],
    runtimeTargets: RUNTIME_TARGETS,
    chosen: JSON.stringify([GPT_MODEL.hostId, GPT_MODEL.ref.providerId, GPT_MODEL.ref.modelId]),
    cwd: '/workspace/app',
    choices: { effort: 'high', mcp: 'default', names: '' },
    createDraft: draftState,
    createQuotes: [],
    createFileRefs: [],
    createFiles: {
      files: [],
      readyStagedAttachments: [],
      reading: false,
      stagedUploading: false,
      pasteRejectionBlocked: false,
      sendEvaluation: { allowed: true },
      consumeStagedAttachments: () => {},
      detachLocalFiles: () => {},
      removeFiles: () => {},
    },
    pending: false,
    pendingCreateMigrations: [],
    getJournal: () => journal,
    getCreateIntent: () => intent,
    setCreateIntent: next => {
      intent = next
    },
    getLatestView: () => ({ route: undefined, routeKey: '', creating: true }),
    isLive: () => true,
    setError: msg => {
      if (msg) errors.push(msg)
    },
    setPending: next => pendingCalls.push(next),
    setPendingCreateMigrations: () => {},
    setOptimisticCreate: next => {
      optimisticState = typeof next === 'function' ? next(optimisticState) : next
    },
    setCreateDraft: next => {
      draftState = next
    },
    setCreateQuotes: () => {},
    setCreateFileRefs: () => {},
    clearCreateComposer: () => {
      draftState = { text: '', note: '' }
    },
    setSessions: fn => {
      sessionsList = fn(sessionsList)
    },
    mutateOrg: edit => {
      orgState = edit(orgState)
    },
    updatePendingFileHandoffs: () => {},
    setRecentLiveTurn: next => {
      liveTurnHandoff = next
    },
    activateSession: ref => {
      activatedRef = ref
    },
  })

  // Synchronously BEFORE tasks.create resolves: optimistic pane is active, composer cleared, zero pending banner!
  assert.ok(optimisticState)
  assert.equal(optimisticState.model.ref.modelId, 'gpt-6.1-sol')
  assert.equal(optimisticState.effort, 'high')
  assert.equal(optimisticState.title, '请用 gpt-6.1-sol 分析')
  assert.deepEqual(draftState, { text: '', note: '' })
  assert.deepEqual(pendingCalls, [])

  resolveCreate()
  await runPromise

  assert.equal(submitCount, 1)
  assert.deepEqual(errors, [])
  assert.equal(optimisticState, undefined)
  assert.deepEqual(activatedRef, createdRef)
  assert.deepEqual(pendingCalls, [false])
  assert.equal(sessionsList[0]?.ref.remoteSessionId, 'sess-real-1')
  assert.equal(sessionsList[0]?.title, '请用 gpt-6.1-sol 分析')
  assert.equal(orgState.sessions[key(createdRef)]?.pinned, true)
  assert.equal(liveTurnHandoff?.initialProjection?.model.modelId, 'gpt-6.1-sol')

  // Exact creation target is registered & SWR cache carries gpt-6.1-sol (never 'unknown' or ark-deepseek).
  const registered = lookupCreatedSessionTarget({ sessionKey: key(createdRef) })
  assert.deepEqual(registered, {
    providerId: 'openai',
    modelId: 'gpt-6.1-sol',
    hostId: 'codex-local',
    effort: 'high',
  })
  const cached = readCachedSessionProjection('codex-local', createdRef)
  assert.equal(cached?.model.modelId, 'gpt-6.1-sol')
})

test('executeOptimisticCreate rolls back cleanly on definite error, restoring draft, quotes, fileRefs, and reporting via callback', async () => {
  const docs = createMemoryDocs()
  const journal = await Notebook.open(docs, 'creation-v1')
  const platform = {
    status: () => ({
      mode: 'ready',
      hostId: 'codex-local',
      supportedCapabilities: ['tasks.create', 'turns.submit'],
    }),
    tasks: {
      async create() {
        return { ok: false, error: { code: 'permission-denied' } }
      },
      async read() {
        throw Error('should-not-read')
      },
    },
    turns: {
      async submit() {
        throw Error('should-not-submit')
      },
    },
  }

  let optimisticState
  let draftState = { text: '保留我的草稿', note: '附注' }
  let quotesState = [{ id: 'q1', roleLabel: '用户', snippet: '摘录', fullText: '完整摘录' }]
  let fileRefsState = [{ path: '/workspace/a.ts', relativePath: 'a.ts', name: 'a.ts', kind: 'file' }]
  let intent = { pinOnCreate: true }
  const callbackErrors = []
  const inlineErrors = []
  const pendingCalls = []

  await executeOptimisticCreate({
    t: tZh,
    platform,
    hostId: 'codex-local',
    caps: ['tasks.create', 'turns.submit'],
    models: [ARK_MODEL, GPT_MODEL],
    runtimeTargets: RUNTIME_TARGETS,
    chosen: JSON.stringify([GPT_MODEL.hostId, GPT_MODEL.ref.providerId, GPT_MODEL.ref.modelId]),
    cwd: '/workspace/app',
    choices: { effort: '', mcp: 'default', names: '' },
    createDraft: draftState,
    createQuotes: quotesState,
    createFileRefs: fileRefsState,
    createFiles: {
      files: [],
      readyStagedAttachments: [],
      reading: false,
      stagedUploading: false,
      pasteRejectionBlocked: false,
      sendEvaluation: { allowed: true },
      consumeStagedAttachments: () => {},
      detachLocalFiles: () => {},
      removeFiles: () => {},
    },
    pending: false,
    pendingCreateMigrations: [],
    getJournal: () => journal,
    getCreateIntent: () => intent,
    setCreateIntent: next => {
      intent = next
    },
    getLatestView: () => ({ route: undefined, routeKey: '', creating: true }),
    isLive: () => true,
    setError: msg => {
      if (msg) inlineErrors.push(msg)
    },
    onCreateError: msg => callbackErrors.push(msg),
    setPending: next => pendingCalls.push(next),
    setPendingCreateMigrations: () => {},
    setOptimisticCreate: next => {
      optimisticState = typeof next === 'function' ? next(optimisticState) : next
    },
    setCreateDraft: next => {
      draftState = next
    },
    setCreateQuotes: next => {
      quotesState = next
    },
    setCreateFileRefs: next => {
      fileRefsState = next
    },
    clearCreateComposer: () => {
      draftState = { text: '', note: '' }
      quotesState = []
      fileRefsState = []
    },
    setSessions: () => {},
    mutateOrg: () => {},
    updatePendingFileHandoffs: () => {},
    setRecentLiveTurn: () => {},
    activateSession: () => {},
  })

  assert.equal(isDefiniteCreationFailure(Error('permission-denied')), true)
  assert.equal(optimisticState, undefined)
  assert.deepEqual(draftState, { text: '保留我的草稿', note: '附注' })
  assert.equal(quotesState.length, 1)
  assert.equal(fileRefsState.length, 1)
  assert.deepEqual(intent, { pinOnCreate: true })
  assert.deepEqual(pendingCalls, [false])
  assert.equal(journal.data.receipt, null)
  assert.equal(callbackErrors.length, 1)
  assert.deepEqual(inlineErrors, [])
})

test('exact model preservation: never falls back to catalog index 0 on unknown/hydrating model and suppresses PendingTargetBar', async () => {
  resetCreatedSessionTargetsForTests()
  assert.equal(isHydratingSessionModel('unknown'), true)
  assert.equal(isHydratingSessionModel('UNKNOWN'), true)
  assert.equal(isHydratingSessionModel(''), true)
  assert.equal(isHydratingSessionModel('gpt-6.1-sol'), false)

  const hydratingChat = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-hydrating' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'unknown' },
    cwd: '/workspace/app',
    state: 'active',
    turns: [],
  }

  // Must NEVER fall back to catalog index 0 (ark-deepseek-v4.1-flash-1017)!
  assert.equal(
    resolveDefaultExternalTarget({
      chat: hydratingChat,
      models: [ARK_MODEL, GPT_MODEL],
      runtimeTargets: RUNTIME_TARGETS,
    }),
    undefined,
  )

  registerCreatedSessionTarget({
    sessionKey: key(hydratingChat.ref),
    bookId: 'chat-book-hydrating',
    target: { providerId: 'openai', modelId: 'gpt-6.1-sol', hostId: 'codex-local', effort: 'high' },
  })
  const createdTarget = lookupCreatedSessionTarget({ bookId: 'chat-book-hydrating', chat: hydratingChat })
  assert.deepEqual(
    resolveEffectiveSessionTarget({ chat: hydratingChat, createdTarget }),
    { providerId: 'openai', modelId: 'gpt-6.1-sol', hostId: 'codex-local', effort: 'high' },
  )
  assert.deepEqual(
    resolveEffectiveSessionTarget({ chat: undefined, createdTarget }),
    { providerId: 'openai', modelId: 'gpt-6.1-sol', hostId: 'codex-local', effort: 'high' },
  )

  // resolvePendingTargetInfo returns undefined while session model is hydrating.
  assert.equal(
    resolvePendingTargetInfo({
      chat: hydratingChat,
      selection: createdTarget,
      models: [ARK_MODEL, GPT_MODEL],
      runtimeTargets: RUNTIME_TARGETS,
      canControl: true,
      t: tZh,
    }),
    undefined,
  )

  // PendingTargetBar never renders redundant inline "下次发送将应用设置" bar.
  assert.equal(
    PendingTargetBar({
      t: tZh,
      info: { kind: 'configure', modelLabel: 'gpt-6.1-sol' },
      busy: false,
      onReset: () => {},
    }),
    null,
  )

  // buildCreatedSessionInitialProjection normalizes unknown modelId to the chosen model.
  const normalized = buildCreatedSessionInitialProjection({
    session: { ...hydratingChat, model: { providerId: 'openai', modelId: 'unknown' } },
    initialProjection: hydratingChat,
    model: GPT_MODEL,
    effort: 'high',
    titleFallback: '测试标题',
  })
  assert.equal(normalized.model.modelId, 'gpt-6.1-sol')
  assert.equal(normalized.title, '测试标题')

  // createFirstMessage normalizes unknown initial read modelId while failing closed on mismatched concrete models.
  const docs = createMemoryDocs()
  const journal = await Notebook.open(docs, 'creation-v1')
  const created = await createFirstMessage({
    platform: {
      tasks: {
        async create() {
          return {
            ok: true,
            value: {
              status: 'created',
              settingsStatus: 'applied',
              session: { ...hydratingChat, model: { providerId: 'openai', modelId: 'gpt-6.1-sol' } },
            },
          }
        },
        async read() {
          return { ok: true, value: hydratingChat }
        },
      },
      turns: {
        async submit() {
          return { ok: true, value: { session: hydratingChat.ref, turnId: 't1' } }
        },
      },
    },
    journal,
    model: GPT_MODEL,
    cwd: '/workspace/app',
    draft: { text: 'hello', note: '' },
    live: () => true,
  })
  assert.equal(created.status, 'created')
  assert.equal(created.sendError, undefined)
  assert.equal(created.initialProjection?.model.modelId, 'gpt-6.1-sol')
  assert.ok(created.destinationBookId)

  // applyIdleModelChange accepts hydrating 'unknown' readback after Host control response already confirmed the model.
  const book = await Notebook.open(docs, hydratingChat.ref)
  await book.change(d => {
    d.receipt = null
  })
  let readCalls = 0
  await applyIdleModelChange({
    platform: {
      tasks: {
        async control() {
          return {
            ok: true,
            value: {
              action: 'configure-model-v1',
              session: { ref: hydratingChat.ref, model: { providerId: 'openai', modelId: 'gpt-6.1-sol' } },
            },
          }
        },
      },
    },
    book,
    draft: { text: '', note: '' },
    chat: { ...hydratingChat, model: { providerId: 'openai', modelId: 'gpt-5.4' } },
    targetModelId: 'gpt-6.1-sol',
    effort: '',
    read: async () => {
      readCalls += 1
      return readCalls === 1
        ? { ...hydratingChat, model: { providerId: 'openai', modelId: 'gpt-5.4' } }
        : hydratingChat
    },
    live: () => true,
  })
  assert.equal(book.data.modelChange, undefined)
})
