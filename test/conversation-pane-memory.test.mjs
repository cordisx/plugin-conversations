import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-memory-shim__.mjs', import.meta.url).href

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cordisx/ui') return { url: CORDISX_UI_SHIM_URL, shortCircuit: true }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url === CORDISX_UI_SHIM_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          import React from 'react'
          export const Button = ({ children, ...rest }) => React.createElement('button', { type: 'button', ...rest }, children)
          export const IconButton = ({ children, ...rest }) => React.createElement('button', { type: 'button', ...rest }, children)
          export const StatusBadge = ({ children, ...rest }) => React.createElement('span', rest, children)
          export const Icon = ({ name, ...rest }) => React.createElement('span', { 'data-icon-name': name, ...rest })
          export const SearchField = ({ value, onChange, ...rest }) => React.createElement('input', { type: 'search', value, onChange: () => {}, ...rest })
          export const MarkdownEditor = React.forwardRef(({ value, placeholder, ...rest }, ref) => React.createElement('textarea', { ref, value, placeholder, readOnly: true, ...rest }))
          export const MarkdownViewer = ({ source }) => React.createElement('div', null, source)
          export const LoadingState = ({ label }) => React.createElement('div', { 'data-loading-label': label }, label ?? 'Loading')
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const {
  buildLegacyRightDockStorageKey,
  buildRightDockStorageKey,
  closePaneTab,
  DRAFT_CONVERSATION_STORAGE_KEY,
  getConversationDockSnapshot,
  getVisiblePanesForConversation,
  INITIAL_RIGHT_DOCK_STATE,
  migrateDraftPanesToConversation,
  normalizeRightDockState,
  openPaneTab,
  pruneConversationsByLru,
  readPersistedRightDockState,
  resolveActivePaneId,
  resolveRightDockOpen,
  RIGHT_DOCK_MAX_CONVERSATIONS,
  RIGHT_DOCK_MAX_TABS_PER_CONVERSATION,
  RIGHT_DOCK_STORAGE_SCHEMA_VERSION,
  sanitizePersistedParams,
  selectPaneTab,
  setRightDockOpen,
  setRightDockWidth,
  touchConversationDock,
  updatePaneTab,
  writePersistedRightDockState,
} = await import('../src/conversation-pane-state.ts')

const {
  buildPaneObservabilityBody,
  emitPaneObservabilityEvent,
  PANE_OBSERVABILITY_EVENTS_ENDPOINT,
  resetPaneObservabilityUnsupportedForTests,
} = await import('../src/pane-observability-telemetry.ts')

const { ConversationPaneDock } = await import('../src/conversation-pane-dock.tsx')
const { SIDE_CONVERSATION_PANE_TYPE, SideConversationPane } = await import('../src/side-conversation-pane.tsx')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

const SIDE_PROVIDER = {
  type: 'side-conversation',
  title: '侧边对话',
  defaultParams: {},
  defaultScope: 'conversation',
}

const BROWSER_PROVIDER = {
  type: 'browser-cdp',
  title: 'CDP 浏览器',
  defaultParams: { url: 'https://example.com', profileId: 'default', mode: 'inspect' },
  defaultScope: 'conversation',
}

const DESKTOP_PROVIDER = {
  type: 'desktop-cua',
  title: '桌面窗口',
  defaultParams: { mode: 'annotate' },
  defaultScope: 'conversation',
}

function createMemoryStorage(options = {}) {
  const map = new Map()
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      if (typeof options.maxBytes === 'number' && String(value).length > options.maxBytes) {
        throw new Error('QuotaExceededError')
      }
      map.set(key, String(value))
    },
    dump: () => Object.fromEntries(map.entries()),
  }
}

test('per-conversation snapshot memory isolates pane lists, URLs/params, active card, and open/collapsed state across switches and reload', () => {
  // Conversation A: open Side Chat + CDP Browser (active: CDP Browser, open: true)
  let state = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: SIDE_PROVIDER,
    activeConversationId: 'conv-A',
    paneId: 'a-side',
    title: '架构评审',
    params: { threadId: 'codex:t-arch', sessionRef: { providerId: 'codex', remoteSessionId: 't-arch' } },
    now: 1000,
  }).state
  state = openPaneTab(state, {
    provider: BROWSER_PROVIDER,
    activeConversationId: 'conv-A',
    paneId: 'a-browser',
    targetNodeId: 'mac-office',
    params: {
      url: 'https://app.local/dashboard?tab=perf',
      profileId: 'work',
      mode: 'annotate',
      links: ['https://app.local/dashboard?tab=perf', 'https://app.local/settings'],
    },
    now: 1010,
  }).state
  state = setRightDockWidth(state, 520, 1440)

  // Conversation B: open Desktop CUA + Side Chat (active: Side Chat), then collapse dock on Conv B
  state = openPaneTab(state, {
    provider: DESKTOP_PROVIDER,
    activeConversationId: 'conv-B',
    paneId: 'b-desktop',
    targetNodeId: 'mac-mini',
    params: { appName: 'Xcode', windowTitle: 'CordisX.xcodeproj', mode: 'interact' },
    now: 2000,
  }).state
  state = openPaneTab(state, {
    provider: SIDE_PROVIDER,
    activeConversationId: 'conv-B',
    paneId: 'b-side',
    title: 'CI 排障线程',
    params: { threadId: 'claude:t-ci', sessionRef: { providerId: 'claude', remoteSessionId: 't-ci' } },
    now: 2010,
  }).state
  state = setRightDockOpen(state, false, 'conv-B', 2020)

  // Conv B is collapsed, Conv A is STILL open with its exact cards & active CDP Browser!
  assert.equal(resolveRightDockOpen(state, 'conv-B'), false)
  assert.equal(resolveActivePaneId(state, 'conv-B'), 'b-side')
  assert.equal(resolveRightDockOpen(state, 'conv-A'), true)
  assert.equal(resolveActivePaneId(state, 'conv-A'), 'a-browser')

  // Collapse & reopen Conv A -> preserves ALL cards, URLs/params, and exact activePaneId
  const collapsedA = setRightDockOpen(state, false, 'conv-A', 2030)
  assert.equal(resolveRightDockOpen(collapsedA, 'conv-A'), false)
  assert.equal(getVisiblePanesForConversation(collapsedA.panes, 'conv-A').length, 2)
  assert.equal(resolveActivePaneId(collapsedA, 'conv-A'), 'a-browser')

  const reopenedA = setRightDockOpen(collapsedA, true, 'conv-A', 2040)
  assert.equal(resolveRightDockOpen(reopenedA, 'conv-A'), true)
  assert.equal(resolveActivePaneId(reopenedA, 'conv-A'), 'a-browser')

  // Persist & reload (v2 schema)
  const storage = createMemoryStorage()
  const key = buildRightDockStorageKey('host-memory')
  writePersistedRightDockState(key, reopenedA, storage)

  const rawSaved = JSON.parse(storage.getItem(key))
  assert.equal(rawSaved.schemaVersion, RIGHT_DOCK_STORAGE_SCHEMA_VERSION)

  const reloaded = readPersistedRightDockState(key, storage)
  assert.equal(reloaded.widthPx, 520)

  const snapA = getConversationDockSnapshot(reloaded, 'conv-A')
  assert.equal(snapA.open, true)
  assert.equal(snapA.activePaneId, 'a-browser')
  assert.deepEqual(snapA.panes.map(p => p.paneId), ['a-side', 'a-browser'])
  assert.equal(snapA.panes[0].params.threadId, 'codex:t-arch')
  assert.equal(snapA.panes[1].params.url, 'https://app.local/dashboard?tab=perf')
  assert.equal(snapA.panes[1].params.profileId, 'work')
  assert.equal(snapA.panes[1].params.mode, 'annotate')
  assert.deepEqual(snapA.panes[1].params.links, [
    'https://app.local/dashboard?tab=perf',
    'https://app.local/settings',
  ])

  const snapB = getConversationDockSnapshot(reloaded, 'conv-B')
  assert.equal(snapB.open, false)
  assert.equal(snapB.activePaneId, 'b-side')
  assert.deepEqual(snapB.panes.map(p => p.paneId), ['b-desktop', 'b-side'])
  assert.equal(snapB.panes[0].params.appName, 'Xcode')
  assert.equal(snapB.panes[0].params.windowTitle, 'CordisX.xcodeproj')

  // Unvisited Conversation C stays closed cleanly
  const snapC = getConversationDockSnapshot(reloaded, 'conv-C')
  assert.equal(snapC.open, false)
  assert.equal(snapC.activePaneId, null)
  assert.equal(snapC.visiblePanes.length, 0)
})

test('safely migrates legacy #111 v1 localStorage payload to v2 without losing panes, URLs, or active selection', () => {
  const storage = createMemoryStorage()
  const legacyKey = buildLegacyRightDockStorageKey('host-upgrade')
  const v2Key = buildRightDockStorageKey('host-upgrade')

  const legacyV1Payload = {
    open: true,
    widthPx: 488,
    panes: [
      {
        paneId: 'legacy-browser',
        type: 'browser-cdp',
        title: 'Production Admin',
        targetNodeId: 'mac-pro',
        scope: 'conversation',
        conversationId: 'codex:conv-legacy',
        params: { url: 'https://admin.example.com/orders', profileId: 'ops' },
        createdAt: 1700000000000,
      },
      {
        paneId: 'legacy-global',
        type: 'terminal',
        title: 'Build Watch',
        scope: 'global',
        conversationId: null,
        params: { cwd: '/workspace/cordisx' },
        createdAt: 1700000001000,
      },
    ],
    activePaneIdByConversation: { 'codex:conv-legacy': 'legacy-browser' },
    activeGlobalPaneId: 'legacy-global',
  }
  storage.setItem(legacyKey, JSON.stringify(legacyV1Payload))

  const migrated = readPersistedRightDockState(v2Key, storage)
  assert.equal(migrated.widthPx, 488)
  assert.equal(resolveRightDockOpen(migrated, 'codex:conv-legacy'), true)
  assert.equal(resolveActivePaneId(migrated, 'codex:conv-legacy'), 'legacy-browser')
  assert.equal(migrated.panes.find(p => p.paneId === 'legacy-browser')?.params.url, 'https://admin.example.com/orders')
  assert.equal(resolveActivePaneId(migrated, 'codex:other-conv'), 'legacy-global')

  // Migration persists upgraded v2 payload automatically
  const persistedV2 = JSON.parse(storage.getItem(v2Key))
  assert.equal(persistedV2.schemaVersion, RIGHT_DOCK_STORAGE_SCHEMA_VERSION)
  assert.equal(persistedV2.openByConversation['codex:conv-legacy'], true)
})

test('enforces per-conversation tab caps and bounded 200-conversation LRU eviction without losing active or global panes', () => {
  // 1. Opening 17 tabs in conv-A only evicts conv-A's oldest tab, leaving conv-B untouched
  let state = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: BROWSER_PROVIDER,
    activeConversationId: 'conv-B',
    paneId: 'b-keep',
    params: { url: 'https://keep-me.example.com' },
    now: 500,
  }).state

  for (let i = 1; i <= RIGHT_DOCK_MAX_TABS_PER_CONVERSATION + 2; i += 1) {
    state = openPaneTab(state, {
      provider: BROWSER_PROVIDER,
      activeConversationId: 'conv-A',
      paneId: `a-tab-${i}`,
      params: { url: `https://a.local/${i}` },
      now: 1000 + i,
    }).state
  }
  const convAPanes = getVisiblePanesForConversation(state.panes, 'conv-A')
  assert.equal(convAPanes.length, RIGHT_DOCK_MAX_TABS_PER_CONVERSATION)
  assert.equal(convAPanes[0].paneId, 'a-tab-3')
  assert.equal(convAPanes[convAPanes.length - 1].paneId, `a-tab-${RIGHT_DOCK_MAX_TABS_PER_CONVERSATION + 2}`)
  assert.equal(getVisiblePanesForConversation(state.panes, 'conv-B')[0].paneId, 'b-keep')

  // 2. Bounded LRU eviction caps tracked conversations at RIGHT_DOCK_MAX_CONVERSATIONS (200)
  let lruState = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: BROWSER_PROVIDER,
    activeConversationId: 'conv-0',
    paneId: 'global-pinned',
    scope: 'global',
    params: { url: 'https://pinned.example.com' },
    now: 1,
  }).state

  for (let i = 1; i <= RIGHT_DOCK_MAX_CONVERSATIONS + 15; i += 1) {
    lruState = openPaneTab(lruState, {
      provider: BROWSER_PROVIDER,
      activeConversationId: `conv-${i}`,
      paneId: `pane-${i}`,
      params: { url: `https://site.local/${i}` },
      now: 10_000 + i,
    }).state
  }

  // Global pinned pane is never evicted; oldest 15 conversations are evicted
  assert.ok(lruState.panes.some(p => p.paneId === 'global-pinned'))
  const convScoped = lruState.panes.filter(p => p.scope === 'conversation')
  assert.equal(convScoped.length, RIGHT_DOCK_MAX_CONVERSATIONS)
  assert.equal(convScoped.some(p => p.conversationId === 'conv-1'), false)
  assert.equal(convScoped.some(p => p.conversationId === 'conv-15'), false)
  assert.equal(convScoped.some(p => p.conversationId === 'conv-16'), true)
  assert.equal(convScoped.some(p => p.conversationId === `conv-${RIGHT_DOCK_MAX_CONVERSATIONS + 15}`), true)

  // Touching an old conversation keeps it alive over less-recently-used ones
  const touched = touchConversationDock(lruState, 'conv-16', 999_999)
  const pruned = pruneConversationsByLru(touched, 5, 'conv-16')
  assert.ok(pruned.panes.some(p => p.conversationId === 'conv-16'))

  // Touching an unrelated conversation with no panes does NOT pollute state
  const untouched = touchConversationDock(pruned, 'conv-never-used', 1_000_000)
  assert.equal(untouched, pruned)

  // QuotaExceededError retries with tighter LRU cap instead of throwing
  const tightStorage = createMemoryStorage({ maxBytes: 4000 })
  const tightKey = buildRightDockStorageKey('host-tight')
  assert.doesNotThrow(() => writePersistedRightDockState(tightKey, lruState, tightStorage))
  const savedAfterTight = readPersistedRightDockState(tightKey, tightStorage)
  assert.ok(savedAfterTight.panes.length > 0)
  assert.ok(savedAfterTight.panes.length <= 15)
})

test('updatePane merges params safely without dropping sibling keys, sanitizes non-serializable values, and clears targetNodeId cleanly', () => {
  const opened = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: BROWSER_PROVIDER,
    activeConversationId: 'conv-1',
    paneId: 'p-cdp',
    targetNodeId: 'remote-mac',
    params: { url: 'https://start.example.com', profileId: 'work', mode: 'inspect' },
    now: 100,
  })

  // Circular object + function + bigint + symbol + NaN alongside valid sibling updates
  const circular = { label: 'loop' }
  circular.self = circular

  const updated = updatePaneTab(
    opened.state,
    'p-cdp',
    {
      title: 'Docs Preview',
      params: {
        url: 'https://docs.example.com/guide',
        mode: 'annotate',
        windowTitle: 'Chrome · Docs',
        badFn: () => 'nope',
        badBigInt: 123n,
        badSym: Symbol('x'),
        badNaN: Number.NaN,
        badCircular: circular,
      },
    },
    'conv-1',
    200,
  )

  const pane = updated.panes[0]
  assert.equal(pane.title, 'Docs Preview')
  assert.equal(pane.params.url, 'https://docs.example.com/guide')
  assert.equal(pane.params.profileId, 'work') // Sibling key preserved!
  assert.equal(pane.params.mode, 'annotate')
  assert.equal(pane.params.windowTitle, 'Chrome · Docs')
  assert.equal('badFn' in pane.params, false)
  assert.equal('badBigInt' in pane.params, false)
  assert.equal('badSym' in pane.params, false)
  assert.equal('badNaN' in pane.params, false)

  // Oversized blob retains priority keys like url/profileId/mode
  const oversized = sanitizePersistedParams({
    url: 'https://priority.example.com',
    profileId: 'work',
    hugeNoise: 'x'.repeat(8000),
    hugeNoise2: 'y'.repeat(8000),
    hugeNoise3: 'z'.repeat(8000),
    hugeNoise4: 'w'.repeat(8000),
    hugeNoise5: 'q'.repeat(8000),
  })
  assert.equal(oversized.url, 'https://priority.example.com')
  assert.equal(oversized.profileId, 'work')

  // Clearing targetNodeId to undefined removes targetNodeId cleanly
  const clearedNode = updatePaneTab(updated, 'p-cdp', { targetNodeId: undefined }, 'conv-1', 300)
  assert.equal('targetNodeId' in clearedNode.panes[0], false)

  // Identical patch is a strict no-op (prevents render/storage loops)
  const noop = updatePaneTab(
    clearedNode,
    'p-cdp',
    { title: 'Docs Preview', params: { mode: 'annotate' } },
    'conv-1',
    400,
  )
  assert.equal(noop, clearedNode)

  // Background updatePane on conv-1 while viewing conv-2 does not alter conv-2 active selection
  const withConv2 = openPaneTab(clearedNode, {
    provider: SIDE_PROVIDER,
    activeConversationId: 'conv-2',
    paneId: 'p-side-2',
    now: 500,
  }).state
  const bgUpdated = updatePaneTab(withConv2, 'p-cdp', { params: { url: 'https://bg.example.com' } }, 'conv-2', 600)
  assert.equal(bgUpdated.panes.find(p => p.paneId === 'p-cdp')?.params.url, 'https://bg.example.com')
  assert.equal(resolveActivePaneId(bgUpdated, 'conv-2'), 'p-side-2')
})

test('draft (null) to newly created conversationId handoff migrates open panes, URLs, and active tab seamlessly', () => {
  // User opens two panes while drafting a new conversation (activeConversationId = null)
  let state = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: BROWSER_PROVIDER,
    activeConversationId: null,
    paneId: 'draft-browser',
    params: { url: 'https://preview.local/pr-42', profileId: 'dev' },
    now: 1000,
  }).state
  state = openPaneTab(state, {
    provider: SIDE_PROVIDER,
    activeConversationId: null,
    paneId: 'draft-side',
    title: '参考会话',
    params: { threadId: 'codex:ref-1', sessionRef: { providerId: 'codex', remoteSessionId: 'ref-1' } },
    now: 1010,
  }).state
  // Select draft-browser as active before submitting new chat
  state = selectPaneTab(state, 'draft-browser', null, 1020)

  assert.equal(resolveRightDockOpen(state, null), true)
  assert.equal(resolveActivePaneId(state, null), 'draft-browser')
  // Switching to an existing conversation does NOT steal draft panes
  assert.equal(getVisiblePanesForConversation(state.panes, 'codex:existing').length, 0)

  // Submitting draft creates `codex:conv-brand-new` -> migrates draft panes seamlessly!
  const migrated = migrateDraftPanesToConversation(state, 'codex:conv-brand-new', 2000)
  assert.equal(getVisiblePanesForConversation(migrated.panes, null).length, 0)
  assert.equal(resolveRightDockOpen(migrated, null), false)
  assert.equal(DRAFT_CONVERSATION_STORAGE_KEY in (migrated.openByConversation ?? {}), false)

  const newSnap = getConversationDockSnapshot(migrated, 'codex:conv-brand-new')
  assert.equal(newSnap.open, true)
  assert.equal(newSnap.activePaneId, 'draft-browser')
  assert.deepEqual(newSnap.panes.map(p => p.paneId), ['draft-browser', 'draft-side'])
  assert.equal(newSnap.panes[0].params.url, 'https://preview.local/pr-42')
  assert.equal(newSnap.panes[1].params.threadId, 'codex:ref-1')
})

test('graceful placeholder renders loading vs missing states for unloaded plugins without deleting persisted panes, and SideConversationPane restores threadId', () => {
  const unloadedPane = {
    paneId: 'p-delayed-cdp',
    type: 'browser-cdp',
    title: 'CDP 浏览器 · Dashboard',
    targetNodeId: 'mac-office',
    params: { url: 'https://app.example.com/dashboard' },
    scope: 'conversation',
    conversationId: 'conv-1',
  }

  const baseController = {
    providers: [],
    providerByType: new Map(),
    state: normalizeRightDockState({
      open: true,
      widthPx: 460,
      panes: [unloadedPane],
      activePaneIdByConversation: { 'conv-1': 'p-delayed-cdp' },
      openByConversation: { 'conv-1': true },
    }),
    visiblePanes: [unloadedPane],
    activePaneId: 'p-delayed-cdp',
    open: true,
    widthPx: 460,
    openProvider: () => undefined,
    selectPane: () => {},
    updatePane: () => {},
    closePane: () => {},
    togglePinPane: () => {},
    setOpen: () => {},
    toggleOpen: () => {},
    setWidth: () => {},
  }

  const loadingHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      activeConversationId: 'conv-1',
      narrow: false,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
      controller: { ...baseController, awaitingProviders: true },
    }),
  )
  assert.ok(loadingHtml.includes('data-pane-state="loading"'))
  assert.ok(loadingHtml.includes('正在等待插件加载'))
  assert.ok(loadingHtml.includes('data-pane-missing-close="true"'))
  assert.ok(loadingHtml.includes('data-provider-status="loading"'))

  const missingHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      activeConversationId: 'conv-1',
      narrow: false,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
      controller: { ...baseController, awaitingProviders: false },
    }),
  )
  assert.ok(missingHtml.includes('data-pane-state="missing"'))
  assert.ok(missingHtml.includes('未安装对应插件'))
  assert.ok(missingHtml.includes('data-pane-missing-close="true"'))
  assert.ok(missingHtml.includes('data-provider-status="missing"'))

  // SideConversationPane restores selected thread from params.threadId even without sessionRef
  const sideHtml = renderToStaticMarkup(
    React.createElement(SideConversationPane, {
      ctx: {
        pane: {
          paneId: 'p-side-restored',
          type: SIDE_CONVERSATION_PANE_TYPE,
          title: '历史评审线程',
          params: { threadId: 'codex:sub-agent-9' },
          scope: 'conversation',
          conversationId: 'conv-1',
        },
        activeConversationId: 'conv-1',
        locale: 'zh-CN',
        updatePane: () => {},
        closePane: () => {},
        submitReviewComment: async () => {},
      },
      runtimeOverride: {
        t: tZh,
        platform: { status: () => ({ hostId: 'h1', mode: 'read-write', supportedCapabilities: [] }) },
        hostId: 'h1',
        sessions: [
          {
            ref: { providerId: 'codex', remoteSessionId: 'sub-agent-9' },
            title: '子代理：历史评审线程',
            model: { providerId: 'codex', modelId: 'gpt-5.4' },
            state: 'active',
          },
        ],
        models: [],
        runtimeTargets: [],
      },
    }),
  )
  assert.ok(sideHtml.includes('data-side-conversation-mode="chat"'))
  assert.ok(sideHtml.includes('data-side-session-key="[&quot;codex&quot;,&quot;sub-agent-9&quot;]"'))
  assert.ok(sideHtml.includes('data-embedded-right-dock="true"'))
  assert.ok(!sideHtml.includes('选择要对照的对话'))
})

test('pane observability telemetry posts sanitized events to /api/pane-observability/events and strips secrets', async () => {
  resetPaneObservabilityUnsupportedForTests()
  const posted = []
  const body = buildPaneObservabilityBody({
    conversationId: 'codex:conv-1',
    paneId: 'p-1',
    paneType: 'browser-cdp',
    targetNodeId: 'mac-office',
    action: 'pane.open',
    summary: 'Opened pane with token Bearer supersecret123456',
    url: 'https://app.local/settings',
    metadata: {
      scope: 'conversation',
      password: 'should-not-be-sent',
      apiKey: 'cxk_secret_1234567890',
      safeFlag: true,
    },
  })
  assert.equal(body.metadata.scope, 'conversation')
  assert.equal(body.metadata.safeFlag, true)
  assert.equal('password' in body.metadata, false)
  assert.equal('apiKey' in body.metadata, false)
  assert.ok(String(body.summary).includes('[REDACTED]'))

  emitPaneObservabilityEvent(
    {
      conversationId: 'codex:conv-1',
      paneId: 'p-1',
      paneType: 'browser-cdp',
      action: 'pane.select',
      summary: 'Switched to CDP Browser',
    },
    {
      fetcher: async (url, init) => {
        posted.push({ url, init })
        return { ok: true, status: 204 }
      },
    },
  )
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(posted.length, 1)
  assert.equal(posted[0].url, PANE_OBSERVABILITY_EVENTS_ENDPOINT)
  assert.equal(posted[0].init.method, 'POST')
})
