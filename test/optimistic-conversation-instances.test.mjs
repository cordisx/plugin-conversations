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

const memoryStorage = new Map()
globalThis.localStorage = {
  getItem: k => memoryStorage.get(k) ?? null,
  setItem: (k, v) => memoryStorage.set(k, String(v)),
  removeItem: k => memoryStorage.delete(k),
  clear: () => memoryStorage.clear(),
}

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
const { defaults: defaultChoices } = await import('../src/create-settings.tsx')
const { messages } = await import('../src/locales.ts')
const {
  buildOptimisticSessionSummary,
  buildSidebarOptimisticOverlay,
  createOptimisticSessionState,
  isOptimisticSessionRef,
  OptimisticCreateChatPane,
} = await import('../src/optimistic-create.tsx')
const {
  executeOptimisticCreateInstance,
  retryOptimisticCreateInstance,
} = await import('../src/optimistic-create-execution.ts')
const {
  findReconciledSessionForOptimistic,
  migrateLegacyCreationReceiptToOptimistic,
  readPersistedOptimisticSessions,
  removeOptimisticSessionRecord,
  upsertOptimisticSessionRecord,
  writePersistedOptimisticSessions,
} = await import('../src/optimistic-conversations-store.ts')
const { emptyOrganizationState } = await import('../src/organization.ts')
const { resolveSessionControlCapabilities } = await import('../src/session-menu-actions.ts')
const { key, Notebook } = await import('../src/session.ts')

const zh = messages(0)
const tZh = k => zh[k] ?? k

const GPT_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', modelId: 'gpt-6.2-sol' },
  hostId: 'local-host',
  label: 'GPT 6.2 Sol',
  features: ['creation-settings/v1'],
}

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

function createNoopFiles() {
  return {
    files: [],
    readyStagedAttachments: [],
    stagingMode: 'none',
    capability: { canSelectImages: true },
    reading: false,
    stagedUploading: false,
    pasteRejectionBlocked: false,
    sendEvaluation: { allowed: true },
    consumeStagedAttachments: () => {},
    detachLocalFiles: () => {},
    removeFiles: () => {},
  }
}

function makePlatform({ createImpl }) {
  const createdSessions = new Map()
  return {
    status: () => ({
      mode: 'ready',
      hostId: 'local-host',
      supportedCapabilities: ['tasks.create', 'turns.submit', 'tasks.content.read', 'tasks.catalog.read'],
    }),
    tasks: {
      create: createImpl,
      read: async ({ session }) => {
        const s = createdSessions.get(key(session))
        return {
          ok: true,
          value: {
            contract: 'cordisx.platform-session-projection/v1',
            schemaVersion: 1,
            ref: session,
            hostId: 'local-host',
            model: GPT_MODEL.ref,
            state: 'active',
            cwd: '/repo',
            turns: [],
            ...(s ? { title: s.title } : {}),
          },
        }
      },
      submit: async () => ({ ok: true, value: { turnId: 'turn-1' } }),
    },
    _remember: s => createdSessions.set(key(s.ref), s),
  }
}

test('multi-instance optimistic creation spawns standalone instances concurrently without locking New Chat', async () => {
  const docs = createMemoryDocs()
  const journal = await Notebook.open(docs, 'creation-v1')
  const items = new Map()
  const selected = { ref: undefined }
  let clearedCount = 0
  let resolveFirst
  const firstPending = new Promise(resolve => {
    resolveFirst = resolve
  })
  let callNum = 0
  const platform = makePlatform({
    createImpl: async () => {
      callNum += 1
      if (callNum === 1) {
        await firstPending
        return { ok: false, error: { code: 'invalid-model' } }
      }
      const session = {
        contract: 'cordisx.platform-session/v1',
        schemaVersion: 1,
        ref: { providerId: 'openai', remoteSessionId: 'real-2' },
        hostId: 'local-host',
        model: GPT_MODEL.ref,
        title: 'Second chat',
        state: 'active',
        cwd: '/repo',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      platform._remember(session)
      return { ok: true, value: { status: 'created', session, settingsStatus: 'applied' } }
    },
  })

  const promoted = []
  const baseCallbacks = {
    t: tZh,
    platform,
    hostId: 'local-host',
    caps: ['tasks.create', 'turns.submit'],
    models: [GPT_MODEL],
    runtimeTargets: [],
    getJournal: () => journal,
    getSelectedRef: () => selected.ref,
    isCreatingView: () => false,
    isLive: () => true,
    upsertOptimisticSession: rec => items.set(rec.id, rec),
    onOptimisticCreated: ref => {
      selected.ref = ref
    },
    onPromoteOptimisticSession: info => {
      items.delete(info.optimisticId)
      promoted.push(info)
    },
    setSessions: () => {},
    mutateOrg: () => {},
    updatePendingFileHandoffs: () => {},
    setRecentLiveTurn: () => {},
  }

  const first = await executeOptimisticCreateInstance({
    ...baseCallbacks,
    chosen: JSON.stringify([GPT_MODEL.hostId, GPT_MODEL.ref.providerId, GPT_MODEL.ref.modelId]),
    cwd: '/repo',
    choices: defaultChoices,
    createDraft: { text: 'First prompt', note: '' },
    createQuotes: [],
    createFileRefs: [],
    createFiles: createNoopFiles(),
    pendingCreateMigrations: [],
    getCreateIntent: () => undefined,
    setCreateIntent: () => {},
    setError: () => {},
    clearCreateComposer: () => {
      clearedCount += 1
    },
  })

  assert.ok(first)
  assert.equal(isOptimisticSessionRef(first.tempRef), true)
  assert.equal(clearedCount, 1)
  assert.equal(journal.data.receipt, null)

  // Start second chat while first is STILL in-flight!
  const second = await executeOptimisticCreateInstance({
    ...baseCallbacks,
    chosen: JSON.stringify([GPT_MODEL.hostId, GPT_MODEL.ref.providerId, GPT_MODEL.ref.modelId]),
    cwd: '/repo',
    choices: defaultChoices,
    createDraft: { text: 'Second prompt', note: '' },
    createQuotes: [],
    createFileRefs: [],
    createFiles: createNoopFiles(),
    pendingCreateMigrations: [],
    getCreateIntent: () => undefined,
    setCreateIntent: () => {},
    setError: () => {},
    clearCreateComposer: () => {
      clearedCount += 1
    },
  })

  assert.ok(second)
  assert.notEqual(second.id, first.id)
  assert.equal(clearedCount, 2)
  assert.equal(journal.data.receipt, null)

  // Resolve first as definite failure — stays in sidebar as status: 'failed'
  resolveFirst()
  await new Promise(resolve => setTimeout(resolve, 25))

  const firstAfter = items.get(first.id)
  assert.ok(firstAfter)
  assert.equal(firstAfter.status, 'failed')
  assert.equal(buildOptimisticSessionSummary(firstAfter).runState, 'failed')
  assert.equal(promoted.length, 1)
  assert.equal(promoted[0].realRef.remoteSessionId, 'real-2')
  // Deleting an optimistic card is enabled even without runtime tasks.control
  const caps = resolveSessionControlCapabilities({
    supportedCapabilities: [],
    session: buildOptimisticSessionSummary(firstAfter),
  })
  assert.equal(caps.canDelete, true)
})

test('network drop marks optimistic conversation pending-reconcile, renders ONE inline warning card, and retry promotes cleanly', async () => {
  const docs = createMemoryDocs()
  const journal = await Notebook.open(docs, 'creation-v1')
  const items = new Map()
  const promoted = []
  let shouldFail = true

  const platform = makePlatform({
    createImpl: async () => {
      if (shouldFail) throw new TypeError('Failed to fetch')
      const session = {
        contract: 'cordisx.platform-session/v1',
        schemaVersion: 1,
        ref: { providerId: 'openai', remoteSessionId: 'real-after-retry' },
        hostId: 'local-host',
        model: GPT_MODEL.ref,
        title: 'My offline question',
        state: 'active',
        cwd: '/repo',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      platform._remember(session)
      return { ok: true, value: { status: 'created', session, settingsStatus: 'applied' } }
    },
  })

  const callbacks = {
    t: tZh,
    platform,
    hostId: 'local-host',
    caps: ['tasks.create', 'turns.submit'],
    models: [GPT_MODEL],
    runtimeTargets: [],
    getJournal: () => journal,
    getSelectedRef: () => undefined,
    isCreatingView: () => false,
    isLive: () => true,
    upsertOptimisticSession: rec => items.set(rec.id, rec),
    onOptimisticCreated: () => {},
    onPromoteOptimisticSession: info => {
      items.delete(info.optimisticId)
      promoted.push(info)
    },
    setSessions: () => {},
    mutateOrg: () => {},
    updatePendingFileHandoffs: () => {},
    setRecentLiveTurn: () => {},
  }

  const created = await executeOptimisticCreateInstance({
    ...callbacks,
    chosen: JSON.stringify([GPT_MODEL.hostId, GPT_MODEL.ref.providerId, GPT_MODEL.ref.modelId]),
    cwd: '/repo',
    choices: defaultChoices,
    createDraft: { text: 'My offline question', note: '' },
    createQuotes: [],
    createFileRefs: [],
    createFiles: createNoopFiles(),
    pendingCreateMigrations: [],
    getCreateIntent: () => undefined,
    setCreateIntent: () => {},
    setError: () => {},
    clearCreateComposer: () => {},
  })

  await new Promise(resolve => setTimeout(resolve, 25))
  const uncertain = items.get(created.id)
  assert.ok(uncertain)
  assert.equal(uncertain.status, 'pending-reconcile')
  assert.equal(buildOptimisticSessionSummary(uncertain).runState, 'interrupted')

  // Render pane SSR — must contain EXACTLY ONE .cx-history-error article with Retry / Refresh / Delete
  const html = renderToStaticMarkup(
    React.createElement(OptimisticCreateChatPane, {
      t: tZh,
      optimistic: uncertain,
      runtimeTargets: [],
      showExpandListButton: false,
      onExpandList: () => {},
      onReturnToList: () => {},
      onRetry: () => {},
      onReconcile: () => {},
      onDiscard: () => {},
    }),
  )
  const cardMatches = html.match(/class="cx-history-error"/g) ?? []
  assert.equal(cardMatches.length, 1)
  assert.ok(html.includes(tZh('optimistic.action.retry')))
  assert.ok(html.includes(tZh('optimistic.action.reconcile')))
  assert.ok(html.includes(tZh('optimistic.action.discard')))

  // Retry succeeds and promotes the optimistic conversation cleanly
  shouldFail = false
  const ok = await retryOptimisticCreateInstance({
    ...callbacks,
    optimistic: uncertain,
    editedText: 'My retried question',
  })
  assert.equal(ok, true)
  assert.equal(items.size, 0)
  assert.equal(promoted.length, 1)
  assert.equal(promoted[0].realRef.remoteSessionId, 'real-after-retry')
})

test('persisted optimistic store downgrades creating on reload, migrates legacy receipt, overlays multiple items, and reconciles conservatively', () => {
  localStorage.clear()
  const creating = {
    ...createOptimisticSessionState({
      id: 'opt-reload',
      draft: { text: 'Reload test prompt', note: '' },
      model: GPT_MODEL,
      fallbackTitle: 'New chat',
      createdAt: '2026-12-23T18:00:00.000Z',
    }),
    status: 'creating',
  }
  const failed = {
    ...createOptimisticSessionState({
      id: 'opt-failed',
      draft: { text: 'Failed test prompt', note: '' },
      model: GPT_MODEL,
      fallbackTitle: 'New chat',
      createdAt: '2026-12-23T17:59:00.000Z',
    }),
    status: 'failed',
    errorMessage: 'bad model',
  }
  const list = upsertOptimisticSessionRecord(upsertOptimisticSessionRecord([], failed), creating)
  writePersistedOptimisticSessions('local-host', list)

  const reloaded = readPersistedOptimisticSessions('local-host', 'interrupted-msg')
  assert.equal(reloaded.length, 2)
  assert.equal(reloaded[0].status, 'pending-reconcile')
  assert.equal(reloaded[0].errorMessage, 'interrupted-msg')
  assert.equal(reloaded[1].status, 'failed')

  // Multi-item sidebar overlay preserves `selected` and `creating` untouched
  const overlay = buildSidebarOptimisticOverlay({
    optimisticSessions: reloaded,
    sessions: [],
    org: emptyOrganizationState(),
    selected: undefined,
    creating: true,
  })
  assert.equal(overlay.sessions.length, 2)
  assert.equal(overlay.creating, true)
  assert.equal(overlay.selected, undefined)

  // Legacy journal receipt migrates cleanly into a standalone retryable instance
  const migrated = migrateLegacyCreationReceiptToOptimistic({
    receipt: {
      id: 'rcpt-1',
      draft: { text: '我的反重力好像出了点问题', note: '' },
      state: 'dispatching',
      action: 'send',
      turn: '',
    },
    fallbackModel: GPT_MODEL,
    fallbackTitle: '新对话',
    message: 'interrupted',
    hostId: 'local-host',
  })
  assert.equal(migrated.status, 'pending-reconcile')
  assert.equal(isOptimisticSessionRef(migrated.tempRef), true)
  assert.equal(migrated.title, '我的反重力好像出了点问题')

  // Reconcile matches conservatively by title + timestamp + provider + host
  const matched = findReconciledSessionForOptimistic(migrated, [
    {
      contract: 'cordisx.platform-session/v1',
      schemaVersion: 1,
      ref: { providerId: 'openai', remoteSessionId: 'found-1' },
      hostId: 'local-host',
      model: GPT_MODEL.ref,
      title: '我的反重力好像出了点问题',
      state: 'active',
      cwd: '',
      createdAt: new Date(Date.now() + 1_000).toISOString(),
      updatedAt: new Date(Date.now() + 1_000).toISOString(),
    },
  ])
  assert.equal(matched?.ref.remoteSessionId, 'found-1')

  // Discard removes cleanly
  const afterRemove = removeOptimisticSessionRecord(reloaded, 'opt-failed')
  assert.equal(afterRemove.length, 1)
  assert.equal(afterRemove[0].id, 'opt-reload')
})
