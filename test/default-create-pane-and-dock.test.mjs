import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { ArchivedMutationTracker } = await import('../src/archived-sessions.ts')
const {
  buildRightDockStorageKey,
  INITIAL_RIGHT_DOCK_STATE,
  migrateDraftPanesToConversation,
  openPaneTab,
  readPersistedRightDockState,
  resolveActivePaneId,
  resolveRightDockOpen,
  selectPaneTab,
  subscribeCreatedConversationHandoff,
  togglePanePinScope,
  updatePaneTab,
  writePersistedRightDockState,
} = await import('../src/conversation-pane-state.ts')
const { defaults } = await import('../src/create-settings.tsx')
const { messages } = await import('../src/locales.ts')
const { executeOptimisticCreate } = await import('../src/optimistic-create-state.ts')
const { emptyOrganizationState } = await import('../src/organization.ts')
const { useOverviewSessionLifecycle } = await import('../src/overview-session-lifecycle.ts')
const { key, Notebook } = await import('../src/session.ts')

const zh = messages(0)
const tZh = k => zh[k] ?? k

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v))
    },
  }
}

function createMemoryDocuments() {
  const store = new Map()
  return {
    async load(id) {
      const entry = store.get(id)
      if (!entry) return { status: 'missing' }
      return {
        status: 'loaded',
        snapshot: {
          schemaVersion: entry.schemaVersion,
          revision: entry.revision,
          value: structuredClone(entry.value),
        },
      }
    },
    async replace(input) {
      const current = store.get(input.documentId)
      const currentRevision = current?.revision ?? 0
      if (input.expectedRevision !== currentRevision) return { status: 'conflict' }
      const next = {
        schemaVersion: input.schemaVersion,
        revision: currentRevision + 1,
        value: structuredClone(input.value),
      }
      store.set(input.documentId, next)
      return {
        status: 'accepted',
        snapshot: {
          schemaVersion: next.schemaVersion,
          revision: next.revision,
          value: structuredClone(next.value),
        },
      }
    },
  }
}

test('draft right-dock tabs (side-conversation, browser-cdp, pinned desktop-app) persist across reload and hand off on first message', () => {
  const storage = createMemoryStorage()
  const storageKey = buildRightDockStorageKey('host-default-create')
  let state = INITIAL_RIGHT_DOCK_STATE

  // 1. Open multiple right-side tabs directly on New Conversation (activeConversationId = null)
  const openedSide = openPaneTab(state, {
    provider: { type: 'side-conversation', title: '侧边对话', defaultScope: 'conversation' },
    activeConversationId: null,
    params: { threadId: JSON.stringify(['codex', 'ref-1']) },
    now: 1000,
  })
  state = openedSide.state

  const openedBrowser = openPaneTab(state, {
    provider: {
      type: 'browser-cdp',
      title: 'CDP 浏览器',
      defaultScope: 'conversation',
      defaultParams: { url: 'https://localhost:3100/' },
    },
    activeConversationId: null,
    now: 2000,
  })
  state = updatePaneTab(
    openedBrowser.state,
    openedBrowser.pane.paneId,
    { params: { url: 'https://localhost:3100/draft-config', mode: 'annotate' } },
    null,
    2100,
  )

  const openedDesktop = openPaneTab(state, {
    provider: { type: 'desktop-app', title: '桌面应用', defaultScope: 'conversation' },
    activeConversationId: null,
    params: { appName: 'Simulator' },
    now: 3000,
  })
  // Pin desktop tab globally, then switch active tab back to browser-cdp
  state = togglePanePinScope(openedDesktop.state, openedDesktop.pane.paneId, null, 3100)
  state = selectPaneTab(state, openedBrowser.pane.paneId, null, 3200)
  writePersistedRightDockState(storageKey, state, storage)

  // 2. Simulate full page reload BEFORE first message is sent
  const reloaded = readPersistedRightDockState(storageKey, storage)
  assert.equal(resolveRightDockOpen(reloaded, null), true)
  assert.equal(resolveActivePaneId(reloaded, null), openedBrowser.pane.paneId)
  assert.equal(reloaded.panes.length, 3)
  assert.equal(reloaded.panes[1].params.url, 'https://localhost:3100/draft-config')
  assert.equal(reloaded.panes[2].scope, 'global')

  // 3. First message creates conversation -> hand off draft tabs while preserving global pinned tab
  const newConvId = JSON.stringify(['codex', 'conv-from-default-create'])
  const migrated = migrateDraftPanesToConversation(reloaded, newConvId, 4000)
  writePersistedRightDockState(storageKey, migrated, storage)

  const afterReloadMigrated = readPersistedRightDockState(storageKey, storage)
  assert.equal(resolveRightDockOpen(afterReloadMigrated, newConvId), true)
  assert.equal(resolveActivePaneId(afterReloadMigrated, newConvId), openedBrowser.pane.paneId)
  const convPanes = afterReloadMigrated.panes.filter(p => p.conversationId === newConvId)
  assert.deepEqual(convPanes.map(p => p.type), ['side-conversation', 'browser-cdp'])
  assert.equal(convPanes[1].params.url, 'https://localhost:3100/draft-config')
  const globalPanes = afterReloadMigrated.panes.filter(p => p.scope === 'global')
  assert.deepEqual(globalPanes.map(p => p.type), ['desktop-app'])
})

test('executeOptimisticCreate succeeds from default list route and notifies right-dock draft handoff', async () => {
  const docs = createMemoryDocuments()
  const journal = await Notebook.open(docs, 'creation-v1')
  const model = {
    hostId: 'host-create-list',
    ref: { providerId: 'openai', modelId: 'gpt-5.4' },
    label: 'gpt-5.4',
    features: [],
  }
  const createdRef = { providerId: 'openai', remoteSessionId: 'sess-created-from-list' }
  const createdSummary = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: createdRef,
    hostId: 'host-create-list',
    model: model.ref,
    title: '从默认新建对话创建',
    state: 'active',
    cwd: '/workspace/demo',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
  }

  const handedOffIds = []
  const unsubHandoff = subscribeCreatedConversationHandoff('host-create-list', id => handedOffIds.push(id))
  const activatedRefs = []
  try {
    await executeOptimisticCreate({
      t: tZh,
      platform: {
        status: () => ({
          hostId: 'host-create-list',
          mode: 'ready',
          supportedCapabilities: ['tasks.create', 'turns.submit'],
        }),
        tasks: {
          create: async () => ({ ok: true, value: { status: 'created', session: createdSummary } }),
        },
        turns: {
          submit: async () => ({ ok: true, value: { session: createdRef, turnId: 'turn-1' } }),
        },
      },
      hostId: 'host-create-list',
      caps: ['tasks.create', 'turns.submit'],
      models: [model],
      runtimeTargets: [],
      chosen: JSON.stringify([model.hostId, model.ref.providerId, model.ref.modelId]),
      cwd: '/workspace/demo',
      choices: defaults,
      createDraft: { text: '你好，从默认新建页发送第一条消息', note: '' },
      createQuotes: [],
      createFileRefs: [],
      createFiles: {
        files: [],
        readyStagedAttachments: [],
        reading: false,
        stagedUploading: false,
        pasteRejectionBlocked: false,
        sendEvaluation: { allowed: true, incompatibleFileIds: [] },
        consumeStagedAttachments: () => {},
        detachLocalFiles: () => {},
        removeFiles: () => {},
      },
      pending: false,
      pendingCreateMigrations: [],
      getJournal: () => journal,
      getCreateIntent: () => undefined,
      setCreateIntent: () => {},
      getLatestView: () => ({
        route: { view: { kind: 'list' }, navigate: async () => ({ status: 'accepted' }) },
        routeKey: 'list',
        creating: true,
      }),
      isLive: () => true,
      setError: () => {},
      setPending: () => {},
      setPendingCreateMigrations: () => {},
      setOptimisticCreate: () => {},
      setCreateDraft: () => {},
      setCreateQuotes: () => {},
      setCreateFileRefs: () => {},
      clearCreateComposer: () => {},
      setSessions: () => {},
      mutateOrg: () => {},
      updatePendingFileHandoffs: () => {},
      setRecentLiveTurn: () => {},
      activateSession: ref => activatedRefs.push(ref),
    })
  } finally {
    unsubHandoff()
  }

  assert.deepEqual(handedOffIds, [key(createdRef)])
  assert.deepEqual(activatedRefs, [createdRef])
})

test('archiving the currently open conversation navigates to list/default create instead of leaving stale session open', async () => {
  const captureLifecycle = params => {
    let captured
    function Probe() {
      captured = useOverviewSessionLifecycle(params)
      return null
    }
    renderToStaticMarkup(React.createElement(Probe))
    return captured
  }
  const session = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', remoteSessionId: 'sess-open-1' },
    hostId: 'host-1',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    title: '当前打开会话',
    state: 'active',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
  }
  let orgState = emptyOrganizationState()
  const store = {
    readOnly: false,
    get state() {
      return orgState
    },
    async mutate(fn) {
      orgState = fn(orgState)
      return orgState
    },
  }
  const navigated = []
  let selectedState = session.ref
  let persistedView = null
  let mobileList = false

  // Routed archive navigates to { kind: 'list' } (which defaults to OverviewCreatePane on desktop)
  const routedLifecycle = captureLifecycle({
    t: tZh,
    platform: {
      tasks: {
        control: async () => ({ ok: true, value: { action: 'archive', session: { ...session, state: 'archived' } } }),
      },
    },
    caps: ['tasks.control', 'tasks.content.read'],
    org: orgState,
    selected: session.ref,
    liveRef: { current: true },
    orgStoreRef: { current: store },
    archiveGuardRef: { current: new ArchivedMutationTracker() },
    setOrg: next => {
      orgState = typeof next === 'function' ? next(orgState) : next
    },
    mutateOrg: () => {},
    work: async fn => {
      await fn()
    },
    setError: () => {},
    setSessions: () => {},
    setSearchHits: () => {},
    setChatSyncSeq: () => {},
    select: next => {
      selectedState = typeof next === 'function' ? next(selectedState) : next
    },
    setMobileList: next => {
      mobileList = typeof next === 'function' ? next(mobileList) : next
    },
    navigateTo: view => {
      navigated.push(view)
      return true
    },
    persistViewState: next => {
      persistedView = next
    },
    activateSession: () => {},
  })

  await routedLifecycle.executeTwoPhaseArchiveOrRestore(session, 'archive')
  assert.deepEqual(navigated, [{ kind: 'list' }])

  // Unrouted archive clears selected session so OverviewPage lands on OverviewCreatePane
  const unroutedLifecycle = captureLifecycle({
    t: tZh,
    platform: {
      tasks: {
        control: async () => ({ ok: true, value: { action: 'archive', session: { ...session, state: 'archived' } } }),
      },
    },
    caps: ['tasks.control', 'tasks.content.read'],
    org: orgState,
    selected: session.ref,
    liveRef: { current: true },
    orgStoreRef: { current: store },
    archiveGuardRef: { current: new ArchivedMutationTracker() },
    setOrg: next => {
      orgState = typeof next === 'function' ? next(orgState) : next
    },
    mutateOrg: () => {},
    work: async fn => {
      await fn()
    },
    setError: () => {},
    setSessions: () => {},
    setSearchHits: () => {},
    setChatSyncSeq: () => {},
    select: next => {
      selectedState = typeof next === 'function' ? next(selectedState) : next
    },
    setMobileList: next => {
      mobileList = typeof next === 'function' ? next(mobileList) : next
    },
    navigateTo: () => false,
    persistViewState: next => {
      persistedView = next
    },
    activateSession: () => {},
  })

  await unroutedLifecycle.executeTwoPhaseArchiveOrRestore(session, 'archive')
  assert.equal(selectedState, undefined)
  assert.deepEqual(persistedView, { selectedSession: null, activeView: null })
  assert.equal(mobileList, true)
})

test('source contract: file inputs are hidden with governed CSS and OverviewCreatePane loads chat-header.css', async () => {
  const [createComposerSrc, chatPaneSrc, composerCss, createPaneSrc] = await Promise.all([
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-create-pane.tsx', import.meta.url), 'utf8'),
  ])

  assert.match(createComposerSrc, /type='file'[\s\S]*?hidden[\s\S]*?className='cx-composer-file-input'/u)
  assert.match(chatPaneSrc, /type='file'[\s\S]*?hidden[\s\S]*?className='cx-composer-file-input'/u)
  assert.doesNotMatch(createComposerSrc, /cx-visually-hidden/u)
  assert.doesNotMatch(chatPaneSrc, /cx-visually-hidden/u)
  assert.match(composerCss, /\.cx-composer-file-input\s*\{\s*display:\s*none;\s*\}/u)
  assert.match(createPaneSrc, /import\s+['"]\.\/chat-header\.css['"]/u)
})
