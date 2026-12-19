import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-ux-test-shim__.mjs', import.meta.url).href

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
          export const LoadingState = ({ label }) => React.createElement('div', null, label ?? 'Loading')
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const { createConversationPaneRegistry } = await import('../src/conversation-pane-contract.ts')
const {
  INITIAL_RIGHT_DOCK_STATE,
  RIGHT_DOCK_MIN_CHAT_WIDTH_PX,
  buildRightDockStorageKey,
  clampRightDockWidth,
  closeAllVisiblePaneTabs,
  closeOtherPaneTabs,
  closePaneTabsToRight,
  getVisiblePanesForConversation,
  openPaneTab,
  readPersistedRightDockState,
  renamePaneTab,
  reorderPaneTabs,
  resolveActivePaneId,
  writePersistedRightDockState,
} = await import('../src/conversation-pane-state.ts')
const {
  PANE_COMMAND_BUS_GLOBAL_KEY,
  PANE_COMMAND_EVENT_NAME,
  PANE_CONTROL_CONTRACT_V1,
  buildPaneCommandSnapshot,
  normalizePaneControlCommand,
  resetPaneCommandTransportUnsupportedForTests,
  subscribePaneCommands,
  syncPaneControlStateSnapshot,
} = await import('../src/pane-command-receiver.ts')
const {
  buildSideConversationInheritedContext,
  formatSideConversationFirstTurnPrompt,
  readSideConversationParams,
  resolveSideConversationTargetModel,
} = await import('../src/side-conversation-context.ts')
const { ConversationPaneDock } = await import('../src/conversation-pane-dock.tsx')
const {
  BUILTIN_CONVERSATION_PANE_PROVIDERS,
  SIDE_CONVERSATION_PANE_TYPE,
  SideConversationPane,
} = await import('../src/side-conversation-pane.tsx')
const { MessageActionBar } = await import('../src/message-action-bar.tsx')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v))
    },
  }
}

test('side-conversation context inheritance builds structured summary, resolves inherited model, formats first turn, and persists cleanly', () => {
  const parentProjection = {
    ref: { providerId: 'codex', remoteSessionId: 'conv-arch' },
    title: '多窗口架构设计与边界治理',
    cwd: '/workspace/cordisx-app',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    state: 'active',
    turns: [
      {
        id: 't-1',
        state: 'completed',
        items: [
          { id: 'u-1', kind: 'user-message', text: '我们需要右侧多窗口支持 16+ 标签页不拥挤。' },
          { id: 'a-1', kind: 'assistant-message', text: '建议结合横向滚动渐隐遮罩、全部标签页下拉检索和右键菜单。' },
        ],
      },
    ],
  }
  const sessions = [
    {
      ref: parentProjection.ref,
      title: parentProjection.title,
      model: parentProjection.model,
      state: 'active',
    },
  ]
  const models = [
    { hostId: 'h1', ref: { providerId: 'claude', modelId: 'claude-sonnet-4' } },
    { hostId: 'h1', ref: { providerId: 'codex', modelId: 'gpt-5.4' } },
  ]

  const inherited = buildSideConversationInheritedContext({
    hostId: 'h1',
    activeConversationId: 'codex:conv-arch',
    activeSessionRef: parentProjection.ref,
    activeSessionProjection: parentProjection,
    sessions,
    focusedMessage: {
      role: 'assistant-message',
      body: '建议结合横向滚动渐隐遮罩、全部标签页下拉检索和右键菜单。',
      turnId: 't-1',
      messageId: 'a-1',
    },
  })
  assert.ok(inherited)
  assert.equal(inherited.parentConversationId, '["codex","conv-arch"]')
  assert.equal(inherited.parentTitle, '多窗口架构设计与边界治理')
  assert.equal(inherited.parentCwd, '/workspace/cordisx-app')
  assert.deepEqual(inherited.parentModel, { providerId: 'codex', modelId: 'gpt-5.4' })
  assert.ok(inherited.focusedExcerpt.includes('横向滚动渐隐遮罩'))
  assert.ok(inherited.inheritedContextSummary.includes('工作区：/workspace/cordisx-app'))
  assert.ok(inherited.inheritedContextSummary.includes('模型：gpt-5.4'))
  assert.ok(inherited.inheritedContextSummary.includes('近期上下文摘要'))

  const targetModel = resolveSideConversationTargetModel({
    parentModel: inherited.parentModel,
    models,
    sessions,
  })
  assert.deepEqual(targetModel, { providerId: 'codex', modelId: 'gpt-5.4' })

  const promptWithContext = formatSideConversationFirstTurnPrompt({
    userMessage: '窄屏下的滑出抽屉应该用多少断点？',
    includeInheritedContext: true,
    parentTitle: inherited.parentTitle,
    parentConversationId: inherited.parentConversationId,
    inheritedContextSummary: inherited.inheritedContextSummary,
    focusedExcerpt: inherited.focusedExcerpt,
  })
  assert.ok(promptWithContext.includes('[侧边对话继承上下文 · 来源：多窗口架构设计与边界治理]'))
  assert.ok(promptWithContext.includes('窄屏下的滑出抽屉应该用多少断点？'))

  const promptWithoutContext = formatSideConversationFirstTurnPrompt({
    userMessage: '独立问题',
    includeInheritedContext: false,
    inheritedContextSummary: inherited.inheritedContextSummary,
  })
  assert.equal(promptWithoutContext, '独立问题')

  // Persistence round-trip preserves all side-conversation inheritance fields
  const opened = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: { type: SIDE_CONVERSATION_PANE_TYPE, title: '侧边对话', defaultScope: 'conversation' },
    activeConversationId: 'codex:conv-arch',
    paneId: 'side-1',
    title: '侧边 · 多窗口架构设计',
    params: {
      mode: 'new-inherited',
      parentConversationId: inherited.parentConversationId,
      parentTitle: inherited.parentTitle,
      parentCwd: inherited.parentCwd,
      parentModel: inherited.parentModel,
      inheritedContextSummary: inherited.inheritedContextSummary,
      focusedExcerpt: inherited.focusedExcerpt,
      contextApplied: false,
    },
  })
  const storage = createMemoryStorage()
  const storageKey = buildRightDockStorageKey('h1')
  writePersistedRightDockState(storageKey, opened.state, storage)
  const restored = readPersistedRightDockState(storageKey, storage)
  const restoredPane = restored.panes.find(p => p.paneId === 'side-1')
  assert.ok(restoredPane)
  const parsed = readSideConversationParams(restoredPane.params)
  assert.equal(parsed.mode, 'new-inherited')
  assert.equal(parsed.parentConversationId, '["codex","conv-arch"]')
  assert.equal(parsed.parentTitle, '多窗口架构设计与边界治理')
  assert.equal(parsed.parentCwd, '/workspace/cordisx-app')
  assert.deepEqual(parsed.parentModel, { providerId: 'codex', modelId: 'gpt-5.4' })
  assert.ok(parsed.inheritedContextSummary?.includes('横向滚动渐隐遮罩'))
})

test('SideConversationPane SSR renders inherited-context pill, live composer, quick existing threads, and browse mode', () => {
  const runtime = {
    t: tZh,
    hostId: 'h1',
    platform: {
      status: () => ({
        hostId: 'h1',
        mode: 'read-write',
        supportedCapabilities: ['tasks.create', 'turns.submit', 'tasks.content.read'],
      }),
      tasks: {
        create: async () => ({ ok: false, error: { code: 'not-called' } }),
        read: async () => ({ ok: false, error: { code: 'not-called' } }),
      },
      turns: { submit: async () => ({ ok: false, error: { code: 'not-called' } }) },
    },
    sessions: [
      {
        ref: { providerId: 'codex', remoteSessionId: 'parent-1' },
        title: '左侧主对话标题',
        model: { providerId: 'codex', modelId: 'gpt-5.4' },
        state: 'active',
      },
      {
        ref: { providerId: 'claude', remoteSessionId: 'sub-9' },
        title: '子代理日志分析',
        model: { providerId: 'claude', modelId: 'claude-sonnet-4' },
        state: 'active',
      },
    ],
    models: [{ hostId: 'h1', ref: { providerId: 'codex', modelId: 'gpt-5.4' } }],
    runtimeTargets: [],
    activeSessionRef: { providerId: 'codex', remoteSessionId: 'parent-1' },
  }

  const inheritedHtml = renderToStaticMarkup(
    React.createElement(SideConversationPane, {
      runtimeOverride: runtime,
      ctx: {
        pane: {
          paneId: 'side-inh',
          type: SIDE_CONVERSATION_PANE_TYPE,
          title: '侧边对话',
          scope: 'conversation',
          conversationId: 'codex:parent-1',
          params: {
            mode: 'new-inherited',
            parentConversationId: 'codex:parent-1',
            parentTitle: '左侧主对话标题',
            parentCwd: '/workspace/cordisx-app',
            parentModel: { providerId: 'codex', modelId: 'gpt-5.4' },
            inheritedContextSummary: '主对话：左侧主对话标题',
          },
        },
        activeConversationId: 'codex:parent-1',
        locale: 'zh-CN',
        updatePane: () => {},
        closePane: () => {},
        submitReviewComment: async () => {},
      },
    }),
  )
  assert.ok(inheritedHtml.includes('data-side-conversation-mode="new-inherited"'))
  assert.ok(inheritedHtml.includes('class="cx-create-pane"'))
  assert.ok(inheritedHtml.includes('data-embedded-right-dock="true"'))
  assert.ok(inheritedHtml.includes('cx-composer-box'))
  assert.equal(inheritedHtml.includes('cx-side-conv-toolbar'), false, 'Must omit bespoke top toolbar')
  assert.equal(inheritedHtml.includes('cx-side-conv-context-bar'), false, 'Must omit sticky inherited banner')
  assert.equal(inheritedHtml.includes('cx-pane-header'), false, 'Embedded create pane must omit outer header')

  const browseHtml = renderToStaticMarkup(
    React.createElement(SideConversationPane, {
      runtimeOverride: runtime,
      ctx: {
        pane: {
          paneId: 'side-browse',
          type: SIDE_CONVERSATION_PANE_TYPE,
          title: '侧边对话',
          scope: 'conversation',
          conversationId: 'codex:parent-1',
          params: { mode: 'browse' },
        },
        activeConversationId: 'codex:parent-1',
        locale: 'zh-CN',
        updatePane: () => {},
        closePane: () => {},
        submitReviewComment: async () => {},
      },
    }),
  )
  assert.ok(browseHtml.includes('data-side-conversation-mode="browse"'))
  assert.equal(browseHtml.includes('cx-composer-box'), false)
  assert.ok(browseHtml.includes('data-side-pick-session="sub-9"'))

  const chatHtml = renderToStaticMarkup(
    React.createElement(SideConversationPane, {
      runtimeOverride: runtime,
      ctx: {
        pane: {
          paneId: 'side-chat',
          type: SIDE_CONVERSATION_PANE_TYPE,
          title: '子代理日志分析',
          scope: 'conversation',
          conversationId: 'codex:parent-1',
          params: {
            mode: 'chat',
            sessionRef: { providerId: 'claude', remoteSessionId: 'sub-9' },
          },
        },
        activeConversationId: 'codex:parent-1',
        locale: 'zh-CN',
        updatePane: () => {},
        closePane: () => {},
        submitReviewComment: async () => {},
      },
    }),
  )
  assert.ok(chatHtml.includes('data-side-conversation-mode="chat"'))
  assert.ok(chatHtml.includes('class="cx-chat-pane"'))
  assert.ok(chatHtml.includes('data-embedded-right-dock="true"'))
  assert.equal(chatHtml.includes('cx-pane-header'), false, 'Embedded ChatPane must omit outer header')
  assert.equal(chatHtml.includes('cx-side-conv-toolbar'), false, 'Must omit bespoke top toolbar')
})

test('many-tabs state operations: 16+ tabs, reorder, rename, close-right, close-others, close-all, and >=300px chat width clamping', () => {
  assert.equal(RIGHT_DOCK_MIN_CHAT_WIDTH_PX, 300)
  assert.equal(clampRightDockWidth(800, 1000), 700) // 1000 - 300 min left chat width
  assert.equal(clampRightDockWidth(800, 680), 380) // 680 - 300 = 380
  assert.equal(clampRightDockWidth(1400, 1440), 1140) // 1440 - 300 = 1140 on wide screens

  // Keep a tab in conv-other so we prove batch closes never touch other conversations
  let state = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: { type: 'browser-cdp', title: 'Other', defaultScope: 'conversation' },
    activeConversationId: 'conv-other',
    paneId: 'other-1',
  }).state

  for (let i = 1; i <= 18; i += 1) {
    state = openPaneTab(state, {
      provider: { type: 'browser-cdp', title: `窗口 ${i}`, defaultScope: 'conversation' },
      activeConversationId: 'conv-main',
      paneId: `t-${i}`,
    }).state
  }
  const visible18 = getVisiblePanesForConversation(state.panes, 'conv-main')
  assert.equal(visible18.length, 18)

  // Reorder t-5 before t-2
  state = reorderPaneTabs(state, 't-5', 't-2', 'conv-main')
  const afterReorder = getVisiblePanesForConversation(state.panes, 'conv-main')
  assert.deepEqual(afterReorder.slice(0, 5).map(p => p.paneId), ['t-1', 't-5', 't-2', 't-3', 't-4'])
  assert.equal(getVisiblePanesForConversation(state.panes, 'conv-other').length, 1)

  // Rename tab
  state = renamePaneTab(state, 't-5', '核心调试页', 'conv-main')
  assert.equal(state.panes.find(p => p.paneId === 't-5')?.title, '核心调试页')
  // Whitespace rename is safely ignored
  assert.equal(renamePaneTab(state, 't-5', '   ', 'conv-main'), state)

  // Close tabs to the right of t-3 -> keeps t-1, t-5, t-2, t-3
  state = closePaneTabsToRight(state, 't-3', 'conv-main')
  assert.deepEqual(
    getVisiblePanesForConversation(state.panes, 'conv-main').map(p => p.paneId),
    ['t-1', 't-5', 't-2', 't-3'],
  )
  assert.equal(resolveActivePaneId(state, 'conv-main'), 't-3')

  // Close other tabs keeping t-5
  state = closeOtherPaneTabs(state, 't-5', 'conv-main')
  assert.deepEqual(getVisiblePanesForConversation(state.panes, 'conv-main').map(p => p.paneId), ['t-5'])
  assert.equal(resolveActivePaneId(state, 'conv-main'), 't-5')
  assert.equal(getVisiblePanesForConversation(state.panes, 'conv-other').length, 1)

  // Close all visible tabs in conv-main -> collapses dock while preserving conv-other
  state = closeAllVisiblePaneTabs(state, 'conv-main')
  assert.equal(getVisiblePanesForConversation(state.panes, 'conv-main').length, 0)
  assert.equal(state.openByConversation['conv-main'], false)
  assert.equal(getVisiblePanesForConversation(state.panes, 'conv-other').length, 1)
})

test('ConversationPaneDock SSR renders All-Tabs count dropdown for 12 tabs, quick-launch empty cards, and narrow slide-over backdrop', () => {
  const registry = createConversationPaneRegistry({ initialProviders: BUILTIN_CONVERSATION_PANE_PROVIDERS })
  registry.register({
    type: 'browser-cdp',
    title: 'CDP 浏览器',
    icon: 'browser',
    group: 'browser',
    order: 20,
    render: () => React.createElement('div', null, 'Browser'),
  })
  const providers = registry.list()
  const providerByType = new Map(providers.map(p => [p.type, p]))
  const twelvePanes = Array.from({ length: 12 }, (_, idx) => ({
    paneId: `p-${idx + 1}`,
    type: idx === 0 ? SIDE_CONVERSATION_PANE_TYPE : 'browser-cdp',
    title: `标签页 ${idx + 1}`,
    params: {},
    scope: 'conversation',
    conversationId: 'conv-1',
  }))

  const baseController = {
    providers,
    providerByType,
    state: {
      open: true,
      widthPx: 440,
      panes: twelvePanes,
      activePaneIdByConversation: { 'conv-1': 'p-1' },
      activeGlobalPaneId: null,
    },
    visiblePanes: twelvePanes,
    activePaneId: 'p-1',
    open: true,
    widthPx: 440,
    openProvider: () => undefined,
    selectPane: () => {},
    updatePane: () => {},
    renamePane: () => {},
    reorderPane: () => {},
    closePane: () => {},
    closeOtherPanes: () => {},
    closePanesToRight: () => {},
    closeAllVisiblePanes: () => {},
    togglePinPane: () => {},
    setOpen: () => {},
    toggleOpen: () => {},
    setWidth: () => {},
  }

  const manyTabsHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      controller: baseController,
      activeConversationId: 'conv-1',
      narrow: false,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
    }),
  )
  assert.ok(manyTabsHtml.includes('data-right-dock-action="all-tabs"'))
  assert.equal(
    manyTabsHtml.includes('cx-right-dock-all-tabs-count'),
    false,
    'All-tabs trigger must be icon-only without numeric count',
  )
  assert.equal(manyTabsHtml.includes('data-tab-count='), false)
  assert.ok(!manyTabsHtml.includes('cx-right-dock-tab-pin'), 'Tab chips must not render an inline pin button')

  const narrowHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      controller: baseController,
      activeConversationId: 'conv-1',
      narrow: true,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
      fullscreen: true,
      onToggleFullscreen: () => {},
      onSelectMainTab: () => {},
      showSidebarToggle: true,
      onToggleSidebar: () => {},
    }),
  )
  assert.ok(narrowHtml.includes('data-mobile-overlay="true"'))
  assert.ok(narrowHtml.includes('data-right-dock-action="back"'))
  assert.equal(narrowHtml.includes('data-right-dock-backdrop="true"'), false)
  assert.equal(narrowHtml.includes('data-right-dock-action="toggle-sidebar"'), false)
  assert.equal(narrowHtml.includes('data-right-dock-action="fullscreen"'), false)
  assert.equal(narrowHtml.includes('data-right-dock-action="collapse"'), false)
  assert.equal(narrowHtml.includes('data-main-conversation-tab="true"'), false)

  const emptyHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      controller: { ...baseController, visiblePanes: [], activePaneId: null },
      activeConversationId: 'conv-1',
      narrow: false,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
    }),
  )
  assert.ok(emptyHtml.includes('data-right-dock-new-page="true"'))
  assert.ok(emptyHtml.includes('新建侧边对话'))
  assert.equal(emptyHtml.includes('继承当前上下文'), false, 'New Page must omit verbose inherited-context copy')
  assert.equal(emptyHtml.includes('右侧多窗口工作区'), false, 'New Page must omit verbose workspace heading')
  assert.ok(emptyHtml.includes('data-quick-launch="side-conversation-browse"'))
  assert.ok(emptyHtml.includes('已有对话'))
})

test('pane-command-receiver handles global bus, CustomEvent, SSE stream, pin->global scope, dedup, silent 404, and state sync', async () => {
  resetPaneCommandTransportUnsupportedForTests()

  const normalizedPin = normalizePaneControlCommand({
    commandId: 'cmd-1',
    action: 'open',
    type: 'mobile-adb',
    pin: true,
    params: { serial: 'emulator-5554' },
  })
  assert.ok(normalizedPin)
  assert.equal(normalizedPin.scope, 'global')
  assert.equal(normalizePaneControlCommand({ action: 'open' }), undefined)
  assert.equal(normalizePaneControlCommand({ action: 'focus' }), undefined)

  const panes = []
  let activePaneId = null
  const mockListeners = new Map()
  const mockHost = {
    addEventListener(type, fn) {
      mockListeners.set(type, fn)
    },
    removeEventListener(type) {
      mockListeners.delete(type)
    },
  }

  let sseInstance
  class MockEventSource {
    constructor(url) {
      this.url = url
      this.closed = false
      this.listeners = new Map()
      sseInstance = this
    }
    addEventListener(type, fn) {
      this.listeners.set(type, fn)
    }
    close() {
      this.closed = true
    }
  }

  const dispose = subscribePaneCommands({
    host: mockHost,
    EventSourceCtor: MockEventSource,
    target: {
      getActiveConversationId: () => 'codex:conv-1',
      getVisiblePanes: () => panes,
      getSnapshot: () =>
        buildPaneCommandSnapshot({
          activeConversationId: 'codex:conv-1',
          open: panes.length > 0,
          activePaneId,
          visiblePanes: panes,
        }),
      openProvider: (type, opts = {}) => {
        const pane = {
          paneId: opts.paneId || `pane-${panes.length + 1}`,
          type,
          title: opts.title || type,
          targetNodeId: opts.targetNodeId,
          params: opts.params ?? {},
          scope: opts.scope ?? 'conversation',
          conversationId: opts.scope === 'global' ? null : 'codex:conv-1',
        }
        panes.push(pane)
        activePaneId = pane.paneId
        return pane
      },
      selectPane: id => {
        activePaneId = id
      },
      updatePane: (id, patch) => {
        const idx = panes.findIndex(p => p.paneId === id)
        if (idx >= 0) {
          panes[idx] = {
            ...panes[idx],
            ...(patch.title ? { title: patch.title } : {}),
            ...(patch.params ? { params: { ...panes[idx].params, ...patch.params } } : {}),
          }
        }
      },
      closePane: id => {
        const idx = panes.findIndex(p => p.paneId === id)
        if (idx >= 0) panes.splice(idx, 1)
        if (activePaneId === id) activePaneId = panes[0]?.paneId ?? null
      },
    },
  })

  const bus = mockHost[PANE_COMMAND_BUS_GLOBAL_KEY]
  assert.equal(bus.contract, PANE_CONTROL_CONTRACT_V1)

  // 1. Global bus open + duplicate commandId dedup
  const res1 = bus.dispatch({
    commandId: 'c-open-1',
    action: 'open',
    conversationId: 'conv-1', // bare remoteSessionId matches codex:conv-1
    type: 'browser-cdp',
    title: '预览页',
    params: { url: 'http://localhost:3100' },
  })
  assert.equal(res1.ok, true)
  assert.equal(panes.length, 1)

  const dup = bus.dispatch({
    commandId: 'c-open-1',
    action: 'open',
    type: 'browser-cdp',
  })
  assert.equal(dup.reason, 'duplicate-ignored')
  assert.equal(panes.length, 1)

  // 2. CustomEvent dispatch opens second tab
  mockListeners.get(PANE_COMMAND_EVENT_NAME)({
    detail: { commandId: 'c-evt-2', action: 'open', type: 'mobile-adb', title: 'Pixel 9', pin: true },
  })
  assert.equal(panes.length, 2)
  assert.equal(panes[1].scope, 'global')

  // 3. SSE event: ready + onmessage update + focus + close
  sseInstance.listeners.get('ready')?.({})
  sseInstance.onmessage({
    data: JSON.stringify({
      commandId: 'c-sse-3',
      action: 'update',
      paneId: panes[0].paneId,
      title: '已更新预览页',
      params: { url: 'http://localhost:3100/settings' },
    }),
  })
  assert.equal(panes[0].title, '已更新预览页')
  assert.equal(panes[0].params.url, 'http://localhost:3100/settings')
  assert.equal(activePaneId, panes[0].paneId)

  const snap = bus.getSnapshot()
  assert.equal(snap.dockOpen, true)
  assert.equal(snap.panes.length, 2)
  assert.equal(snap.panes[1].pinned, true)

  // 4. State sync posts normalized snapshot cleanly
  const posted = []
  syncPaneControlStateSnapshot(snap, {
    fetcher: async (url, init) => {
      posted.push({ url, body: JSON.parse(init.body) })
      return { ok: true, status: 200 }
    },
  })
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(posted.length, 1)
  assert.equal(posted[0].url, '/api/pane-control/state')
  assert.equal(posted[0].body.dockOpen, true)
  assert.equal(posted[0].body.panes.length, 2)

  // 5. Close via bus
  const closed = bus.dispatch({ action: 'close', paneId: panes[0].paneId })
  assert.equal(closed.ok, true)
  assert.equal(panes.length, 1)

  dispose()
  assert.equal(sseInstance.closed, true)
  assert.equal(mockHost[PANE_COMMAND_BUS_GLOBAL_KEY], undefined)

  // 6. Silent close when SSE fails before ever opening (404 on older servers)
  let failedSse
  class FailingEventSource {
    constructor() {
      this.closed = false
      failedSse = this
    }
    close() {
      this.closed = true
    }
  }
  const dispose2 = subscribePaneCommands({
    host: mockHost,
    EventSourceCtor: FailingEventSource,
    target: {
      getActiveConversationId: () => null,
      getVisiblePanes: () => [],
      getSnapshot: () => ({ conversationId: null, open: false, dockOpen: false, activePaneId: null, panes: [] }),
      openProvider: () => undefined,
      selectPane: () => {},
      updatePane: () => {},
      closePane: () => {},
    },
  })
  failedSse.onerror({})
  assert.equal(failedSse.closed, true)
  dispose2()
})

test('MessageActionBar renders compact discuss-in-side action when onDiscussInSideChat is provided', () => {
  const html = renderToStaticMarkup(
    React.createElement(MessageActionBar, {
      t: tZh,
      body: '请帮我核对这套右侧分屏方案的边界情况。',
      role: 'assistant-message',
      disabled: false,
      onCopy: () => {},
      onDiscussInSideChat: () => {},
    }),
  )
  assert.ok(html.includes('data-msg-action="discuss-in-side"'))
  assert.ok(html.includes('在侧边继续讨论'))
})
