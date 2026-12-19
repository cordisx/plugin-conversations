import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-test-shim__.mjs', import.meta.url).href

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

const {
  attachGlobalConversationPaneBridge,
  bindSlotConversationPaneDiscovery,
  CONVERSATION_PANE_CONTRACT_V1,
  CONVERSATION_PANE_GLOBAL_REGISTRY_KEY,
  CONVERSATION_PANE_PREINIT_QUEUE_KEY,
  CONVERSATION_PANE_REGISTER_EVENT,
  CONVERSATION_PANE_SLOT_NAME,
  createConversationPaneRegistry,
  createScopedConversationPaneService,
  drainPreinitConversationPaneQueue,
  ensureDefaultConversationPaneProviders,
} = await import('../src/conversation-pane-contract.ts')

const {
  buildRightDockStorageKey,
  clampRightDockWidth,
  closePaneTab,
  getVisiblePanesForConversation,
  INITIAL_RIGHT_DOCK_STATE,
  openPaneTab,
  readPersistedRightDockState,
  resolveActivePaneId,
  RIGHT_DOCK_DEFAULT_WIDTH_PX,
  RIGHT_DOCK_MAX_WIDTH_PX,
  RIGHT_DOCK_MIN_WIDTH_PX,
  sanitizePaneIconImageUrl,
  sanitizePaneIconStack,
  selectPaneTab,
  setRightDockOpen,
  setRightDockWidth,
  togglePanePinScope,
  updatePaneTab,
  writePersistedRightDockState,
} = await import('../src/conversation-pane-state.ts')

const {
  applyReviewCommentToComposer,
  buildReviewCommentQuotePayload,
  decodeReviewScreenshotDataUrl,
} = await import('../src/conversation-pane-review.ts')

const { createComposerFileIntakeQueue } = await import('../src/composer-file-queue.ts')
const { addQuoteChip, composeOutgoingDraftWithQuotes } = await import('../src/quote-attachment.ts')
const { formatInlineQuoteToken, insertInlineQuoteTokens } = await import('../src/inline-quote-tokens.ts')
const { ConversationPaneDock, ConversationPaneErrorBoundary } = await import('../src/conversation-pane-dock.tsx')
const {
  createSideConversationPaneProvider,
  SIDE_CONVERSATION_PANE_TYPE,
  SideConversationPane,
} = await import('../src/side-conversation-pane.tsx')
const { apply } = await import('../src/plugin-conversations.tsx')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

// Valid 1x1 transparent PNG base64 fixture
const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value))
    },
    dump: () => Object.fromEntries(map.entries()),
  }
}

test('pane provider registry supports registration, ordering, subscriptions, scoped disposal, global bridge, and slot discovery', () => {
  const registry = createConversationPaneRegistry()
  assert.equal(registry.contract, CONVERSATION_PANE_CONTRACT_V1)

  let notifications = 0
  const unsub = registry.subscribe(() => {
    notifications += 1
  })

  const disposeBrowser = registry.register({
    type: 'browser-cdp',
    title: 'CDP 浏览器',
    description: '实时画面与批注检查',
    icon: 'browser',
    group: 'browser',
    order: 20,
    supportsRemoteNode: true,
    supportsReviewComments: true,
    render: () => React.createElement('div', null, 'browser'),
  })
  const disposeSide = registry.register({
    type: 'side-conversation',
    title: '侧边对话',
    icon: 'host:chat',
    group: 'builtin',
    order: 10,
    supportsReviewComments: true,
    render: () => React.createElement('div', null, 'side'),
  })
  // Invalid provider is ignored cleanly
  registry.register({ type: '', title: 'Bad', icon: 'x', render: () => null })

  assert.deepEqual(
    registry.list().map(item => item.type),
    ['side-conversation', 'browser-cdp'],
  )
  assert.equal(notifications, 2)

  // Scoped service cleans up only its own registrations on dispose
  const scoped = createScopedConversationPaneService(registry)
  scoped.register({
    type: 'terminal',
    title: '终端',
    icon: 'terminal',
    group: 'workspace',
    order: 30,
    render: () => React.createElement('div', null, 'terminal'),
  })
  assert.deepEqual(
    registry.list().map(item => item.type),
    ['side-conversation', 'browser-cdp', 'terminal'],
  )
  scoped.dispose()
  assert.deepEqual(
    registry.list().map(item => item.type),
    ['side-conversation', 'browser-cdp'],
  )

  // Unregister & idempotent dispose
  disposeBrowser()
  disposeBrowser()
  assert.equal(registry.get('browser-cdp'), undefined)
  assert.equal(registry.unregister('side-conversation'), true)
  assert.equal(registry.unregister('side-conversation'), false)
  disposeSide()
  unsub()

  // Pre-init queue + global host bridge + custom event registration
  const listeners = new Map()
  const fakeHost = {
    [CONVERSATION_PANE_PREINIT_QUEUE_KEY]: [
      {
        type: 'mobile',
        title: '移动设备',
        icon: 'mobile',
        group: 'device',
        order: 40,
        render: () => null,
      },
    ],
    addEventListener(type, fn) {
      listeners.set(type, fn)
    },
    removeEventListener(type) {
      listeners.delete(type)
    },
  }
  const stopBridge = attachGlobalConversationPaneBridge(registry, fakeHost)
  assert.equal(fakeHost[CONVERSATION_PANE_GLOBAL_REGISTRY_KEY], registry)
  assert.equal(registry.get('mobile')?.title, '移动设备')
  assert.equal(drainPreinitConversationPaneQueue(registry, fakeHost), 0)

  const eventHandler = listeners.get(CONVERSATION_PANE_REGISTER_EVENT)
  assert.equal(typeof eventHandler, 'function')
  eventHandler({
    detail: {
      type: 'desktop-cua',
      title: '远端桌面',
      icon: 'desktop',
      group: 'device',
      supportsRemoteNode: true,
      render: () => null,
    },
  })
  assert.equal(registry.get('desktop-cua')?.supportsRemoteNode, true)
  stopBridge()
  assert.equal(listeners.has(CONVERSATION_PANE_REGISTER_EVENT), false)

  // CordisX slot discovery mirrors contributions and reacts to updates
  let slotEntries = [
    {
      payload: {
        type: 'slot-preview',
        title: 'Slot Preview',
        icon: 'browser',
        render: () => null,
      },
    },
  ]
  const slotSubs = new Set()
  const fakeSlots = {
    list(name) {
      return name === CONVERSATION_PANE_SLOT_NAME ? slotEntries : []
    },
    subscribe(fn) {
      slotSubs.add(fn)
      return () => slotSubs.delete(fn)
    },
  }
  const stopSlots = bindSlotConversationPaneDiscovery(fakeSlots, registry)
  assert.equal(registry.get('slot-preview')?.title, 'Slot Preview')
  slotEntries = []
  for (const fn of slotSubs) fn()
  assert.equal(registry.get('slot-preview'), undefined)
  stopSlots()
})

test('dock state engine manages tabs, conversation vs global pinning, closing neighbors, width clamping, and persistence', () => {
  const sideProvider = {
    type: 'side-conversation',
    title: '侧边对话',
    defaultParams: { follow: true },
    defaultScope: 'conversation',
  }
  const browserProvider = {
    type: 'browser-cdp',
    title: 'CDP 浏览器',
    defaultParams: { url: 'https://example.com' },
    defaultScope: 'conversation',
  }

  // Open two tabs in conv-1
  const opened1 = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: sideProvider,
    activeConversationId: 'conv-1',
    paneId: 'pane-a',
  })
  assert.equal(opened1.state.open, true)
  assert.equal(resolveActivePaneId(opened1.state, 'conv-1'), 'pane-a')

  const opened2 = openPaneTab(opened1.state, {
    provider: browserProvider,
    activeConversationId: 'conv-1',
    paneId: 'pane-b',
    targetNodeId: 'mac-studio',
  })
  assert.equal(resolveActivePaneId(opened2.state, 'conv-1'), 'pane-b')
  assert.equal(opened2.pane.targetNodeId, 'mac-studio')
  assert.equal(getVisiblePanesForConversation(opened2.state.panes, 'conv-1').length, 2)
  assert.equal(getVisiblePanesForConversation(opened2.state.panes, 'conv-2').length, 0)

  // Pin pane-b globally -> visible in conv-2 while pane-a stays bound to conv-1
  const pinned = togglePanePinScope(opened2.state, 'pane-b', 'conv-1')
  assert.equal(pinned.panes.find(p => p.paneId === 'pane-b')?.scope, 'global')
  assert.deepEqual(
    getVisiblePanesForConversation(pinned.panes, 'conv-2').map(p => p.paneId),
    ['pane-b'],
  )
  assert.equal(resolveActivePaneId(pinned, 'conv-2'), 'pane-b')

  // Update title & params
  const updated = updatePaneTab(
    pinned,
    'pane-a',
    { title: '架构讨论线程', params: { sessionRef: { providerId: 'codex', remoteSessionId: 's-2' } } },
    'conv-1',
  )
  assert.equal(updated.panes.find(p => p.paneId === 'pane-a')?.title, '架构讨论线程')
  assert.equal(updated.panes.find(p => p.paneId === 'pane-a')?.params.follow, true)

  // Switch active tab in conv-1
  const selected = selectPaneTab(updated, 'pane-a', 'conv-1')
  assert.equal(resolveActivePaneId(selected, 'conv-1'), 'pane-a')

  // Width clamping respects min, max, and container chat-width budget (300px min chat width)
  assert.equal(clampRightDockWidth(120), RIGHT_DOCK_MIN_WIDTH_PX)
  assert.equal(clampRightDockWidth(1500), 1500)
  assert.equal(clampRightDockWidth(3000), RIGHT_DOCK_MAX_WIDTH_PX)
  assert.equal(clampRightDockWidth(700, 900), 600) // 900 - 300 min chat width
  assert.equal(clampRightDockWidth(1400, 1440), 1140) // 1440 - 300 min chat width on wide monitors

  const resized = setRightDockWidth(selected, 520, 1280)
  assert.equal(resized.widthPx, 520)

  // Persistence round-trip
  const storage = createMemoryStorage()
  const storageKey = buildRightDockStorageKey('host-alpha')
  writePersistedRightDockState(storageKey, resized, storage)
  const restored = readPersistedRightDockState(storageKey, storage)
  assert.equal(restored.open, true)
  assert.equal(restored.widthPx, 520)
  assert.equal(restored.panes.length, 2)
  assert.equal(resolveActivePaneId(restored, 'conv-1'), 'pane-a')

  // Close active tab -> switches to remaining neighbor; close last tab -> collapses dock
  const afterCloseA = closePaneTab(restored, 'pane-a', 'conv-1')
  assert.equal(afterCloseA.open, true)
  assert.equal(resolveActivePaneId(afterCloseA, 'conv-1'), 'pane-b')

  const afterCloseB = closePaneTab(afterCloseA, 'pane-b', 'conv-1')
  assert.equal(afterCloseB.open, false)
  assert.equal(afterCloseB.panes.length, 0)

  // Reopen toggle works even with 0 tabs (renders provider launcher)
  const reopenedEmpty = setRightDockOpen(afterCloseB, true)
  assert.equal(reopenedEmpty.open, true)
  assert.equal(reopenedEmpty.widthPx, 520)
  assert.equal(RIGHT_DOCK_DEFAULT_WIDTH_PX, 440)
})

test('review comment bridge formats rich metadata, attaches PNG screenshots to composer file queue, supports draft batching and direct send', async () => {
  const decodedOk = decodeReviewScreenshotDataUrl(SAMPLE_PNG_DATA_URL, 'browser-cdp')
  assert.equal(decodedOk.ok, true)
  assert.equal(decodedOk.mediaType, 'image/png')
  assert.ok(decodedOk.byteLength > 20)
  assert.match(decodedOk.file.name, /^review-browser-cdp-\d+\.png$/u)

  const decodedBad = decodeReviewScreenshotDataUrl('not-a-data-url', 'browser-cdp')
  assert.equal(decodedBad.ok, false)

  const reviewPayload = {
    paneType: 'browser-cdp',
    paneTitle: 'CDP 浏览器',
    sourceUrl: 'https://app.example.com/settings',
    targetNodeId: 'mac-office',
    targetLabel: 'button.save-primary',
    selector: 'main > form button.save-primary',
    domSnippet: '<button class="save-primary">保存配置</button>',
    computedStyles: { 'border-radius': '8px', background: '#111827' },
    bounds: { x: 412, y: 188, width: 96, height: 32 },
    screenshotDataUrl: SAMPLE_PNG_DATA_URL,
    comment: '请把保存按钮的左右内边距稍微收紧 4px。',
    mode: 'draft',
  }

  const built = buildReviewCommentQuotePayload(reviewPayload)
  assert.equal(built.quoteInput.roleLabel, 'CDP 浏览器 · button.save-primary')
  assert.ok(built.quoteInput.originSummary?.includes('pane:browser-cdp'))
  assert.ok(built.quoteInput.originSummary?.includes('node:mac-office'))
  assert.ok(built.quoteInput.excerpt.includes('Selector: `main > form button.save-primary`'))
  assert.ok(built.quoteInput.excerpt.includes('Bounds: (412, 188) 96×32'))
  assert.ok(built.quoteInput.excerpt.includes('border-radius: 8px'))
  assert.ok(built.fullDirectMessage.includes('请把保存按钮的左右内边距稍微收紧 4px。'))

  // Wire into real quote-attachment + composer-file-queue pipeline
  let draftText = ''
  let quotes = []
  let focused = 0
  let draftNotified = 0
  const fileQueue = createComposerFileIntakeQueue({ initialScopeKey: 'session-1' })

  const target = {
    getDraftText: () => draftText,
    setDraftText: next => {
      draftText = next
    },
    addQuote: quoteInput => {
      const res = addQuoteChip(quotes, {
        excerpt: quoteInput.excerpt,
        roleLabel: quoteInput.roleLabel ?? 'Pane',
        originSummary: quoteInput.originSummary,
      })
      if (!res.ok) return false
      quotes = res.quotes
      const inserted = insertInlineQuoteTokens(draftText, { start: draftText.length, end: draftText.length }, [
        res.chip.id,
      ])
      draftText = inserted.text
      return true
    },
    enqueueFiles: async files => {
      const res = await fileQueue.enqueue(files, { allowGeneratedName: true, allowImages: true })
      return { attached: !res.stale && res.rejected.length === 0 }
    },
    focusComposer: () => {
      focused += 1
    },
    onDraftAdded: () => {
      draftNotified += 1
    },
  }

  const draftOutcome = await applyReviewCommentToComposer(reviewPayload, target)
  assert.equal(draftOutcome.mode, 'draft')
  assert.equal(draftOutcome.attachedScreenshot, true)
  assert.equal(quotes.length, 1)
  assert.equal(fileQueue.getFiles().length, 1)
  assert.equal(fileQueue.getFiles()[0].mediaType, 'image/png')
  assert.ok(draftText.includes(formatInlineQuoteToken(quotes[0].id)))
  assert.ok(draftText.includes('请把保存按钮的左右内边距稍微收紧 4px。'))
  assert.equal(focused, 1)
  assert.equal(draftNotified, 1)

  // Batch a second review comment from side-conversation into the SAME draft
  await applyReviewCommentToComposer(
    {
      paneType: 'side-conversation',
      paneTitle: '架构评审对话',
      targetLabel: '助手',
      domSnippet: '建议保持 Host 单色设计语言，避免引入高饱和蓝色。',
      comment: '按这个建议统一配色。',
      mode: 'draft',
    },
    target,
  )
  assert.equal(quotes.length, 2)
  const composed = composeOutgoingDraftWithQuotes({ draft: { text: draftText, note: '' }, quotes })
  assert.equal(composed.ok, true)
  assert.ok(composed.source.text.includes('main > form button.save-primary'))
  assert.ok(composed.source.text.includes('建议保持 Host 单色设计语言'))
  assert.ok(composed.source.text.includes('按这个建议统一配色。'))

  // Direct send mode without screenshot uses sendDirect without mutating existing draft
  const directSent = []
  let sentNotified = 0
  const beforeDraft = draftText
  const sendOutcome = await applyReviewCommentToComposer(
    {
      paneType: 'side-conversation',
      paneTitle: '子代理日志',
      domSnippet: 'Build finished in 1.8s.',
      comment: '直接继续下一步发布检查。',
      mode: 'send',
    },
    {
      ...target,
      sendDirect: async text => {
        directSent.push(text)
      },
      onSent: () => {
        sentNotified += 1
      },
    },
  )
  assert.equal(sendOutcome.mode, 'send')
  assert.equal(sendOutcome.attachedScreenshot, false)
  assert.equal(directSent.length, 1)
  assert.ok(directSent[0].includes('Build finished in 1.8s.'))
  assert.ok(directSent[0].includes('直接继续下一步发布检查。'))
  assert.equal(draftText, beforeDraft)
  assert.equal(sentNotified, 1)

  // Send mode WITH screenshot stages screenshot and calls sendCurrentComposer
  let currentComposerSent = 0
  const sendWithShotOutcome = await applyReviewCommentToComposer(
    {
      ...reviewPayload,
      comment: '附上截图直接发送修复。',
      mode: 'send',
    },
    {
      ...target,
      sendCurrentComposer: async () => {
        currentComposerSent += 1
      },
    },
  )
  assert.equal(sendWithShotOutcome.mode, 'send')
  assert.equal(sendWithShotOutcome.attachedScreenshot, true)
  assert.equal(currentComposerSent, 1)
  assert.equal(fileQueue.getFiles().length, 2)
})

test('ConversationPaneDock SSR renders tabs, keepAlive suspension, third-party mock plugin pane, ErrorBoundary, and built-in side-conversation pane', () => {
  const registry = createConversationPaneRegistry()
  ensureDefaultConversationPaneProviders([createSideConversationPaneProvider('zh-CN')], registry)

  const seenContexts = []
  registry.register({
    type: 'browser-cdp',
    title: 'CDP 浏览器',
    description: '连接 Chrome CDP 进行可视化批注',
    icon: 'browser',
    group: 'browser',
    order: 20,
    keepAlive: true,
    supportsRemoteNode: true,
    supportsReviewComments: true,
    render: ctx => {
      seenContexts.push(ctx)
      return React.createElement('div', { 'data-mock-browser': ctx.pane.paneId }, `Browser:${ctx.pane.title}`)
    },
  })
  registry.register({
    type: 'ephemeral-term',
    title: '临时终端',
    icon: 'terminal',
    group: 'workspace',
    order: 30,
    keepAlive: false,
    render: ctx => React.createElement('div', { 'data-mock-term': ctx.pane.paneId }, 'EphemeralTerminal'),
  })

  const providers = registry.list()
  const providerByType = new Map(providers.map(p => [p.type, p]))
  const panes = [
    {
      paneId: 'p-side',
      type: SIDE_CONVERSATION_PANE_TYPE,
      title: '侧边对话',
      params: {},
      scope: 'conversation',
      conversationId: 'conv-1',
    },
    {
      paneId: 'p-browser',
      type: 'browser-cdp',
      title: 'CDP 浏览器',
      targetNodeId: 'local-mac',
      params: { url: 'http://localhost:3000' },
      scope: 'global',
      conversationId: null,
    },
    {
      paneId: 'p-term',
      type: 'ephemeral-term',
      title: '临时终端',
      params: {},
      scope: 'conversation',
      conversationId: 'conv-1',
    },
  ]

  const html = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      activeConversationId: 'conv-1',
      narrow: false,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
      controller: {
        providers,
        providerByType,
        state: {
          open: true,
          widthPx: 460,
          panes,
          activePaneIdByConversation: { 'conv-1': 'p-browser' },
          activeGlobalPaneId: 'p-browser',
        },
        visiblePanes: panes,
        activePaneId: 'p-browser',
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
      },
    }),
  )

  assert.ok(html.includes('role="separator"'))
  assert.ok(html.includes('role="tablist"'))
  assert.ok(html.includes('data-pane-id="p-browser"'))
  assert.ok(!html.includes('cx-right-dock-tab-pin'), 'Tab chips must not render an inline pin button')
  assert.ok(html.includes('Browser:CDP 浏览器'))
  // keepAlive: true keeps side-conversation mounted (hidden) when inactive
  assert.ok(html.includes('data-side-conversation-pane="true"'))
  // keepAlive: false suspends ephemeral-term while inactive
  assert.ok(!html.includes('EphemeralTerminal'))
  assert.equal(seenContexts.length, 1)
  assert.equal(seenContexts[0].activeConversationId, 'conv-1')
  assert.equal(seenContexts[0].pane.targetNodeId, 'local-mac')

  // Built-in SideConversationPane renders quick session list when no session picked yet
  const sideHtml = renderToStaticMarkup(
    React.createElement(SideConversationPane, {
      ctx: {
        pane: { ...panes[0], params: { mode: 'browse' } },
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
            title: '子代理：UI 审查记录',
            model: { providerId: 'codex', modelId: 'gpt-5.4' },
            state: 'active',
          },
        ],
        models: [],
        runtimeTargets: [],
      },
    }),
  )
  assert.ok(sideHtml.includes('子代理：UI 审查记录'))
  assert.ok(sideHtml.includes('data-side-pick-session="sub-agent-9"'))

  // ErrorBoundary renders healthy child cleanly
  const boundaryHtml = renderToStaticMarkup(
    React.createElement(
      ConversationPaneErrorBoundary,
      { paneId: 'p1', paneType: 'custom', t: tZh },
      React.createElement('span', null, 'OK'),
    ),
  )
  assert.ok(boundaryHtml.includes('OK'))
})

test('plugin apply(ctx) provides conversationsPanes Cordis service and seeds built-in side-conversation provider', () => {
  const provided = new Map()
  const notified = []
  const disposers = []
  const ctx = {
    i18n: { define() {} },
    pages: { register() {} },
    routes: { register() {} },
    slots: { register() {} },
    platform: {},
    documents: {},
    commands: { register: () => () => {} },
    reflect: {
      provide(name, value) {
        provided.set(name, value)
      },
      notify(names) {
        notified.push(...names)
      },
    },
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') disposers.push(cleanup)
    },
  }

  apply(ctx)
  const paneService = provided.get('conversationsPanes')
  assert.ok(paneService)
  assert.equal(paneService.contract, CONVERSATION_PANE_CONTRACT_V1)
  assert.ok(notified.includes('conversationsPanes'))
  assert.equal(paneService.get(SIDE_CONVERSATION_PANE_TYPE)?.group, 'builtin')

  // External plugin registering through Cordis service appears immediately & cleans up on plugin teardown
  paneService.register({
    type: 'plugin-ext-test',
    title: 'External Plugin Test',
    icon: 'terminal',
    render: () => null,
  })
  assert.equal(paneService.get('plugin-ext-test')?.title, 'External Plugin Test')

  for (const cleanup of disposers) cleanup()
  assert.equal(paneService.get('plugin-ext-test'), undefined)
})

test('iconStack sanitizes URLs, caps at 4 layers, persists across reload, and renders staggered z-order in SSR', () => {
  assert.equal(sanitizePaneIconImageUrl('javascript:alert(1)'), undefined)
  assert.equal(sanitizePaneIconImageUrl('data:text/html,<script>alert(1)</script>'), undefined)
  assert.equal(sanitizePaneIconImageUrl('//evil.example/x.png'), undefined)
  assert.equal(sanitizePaneIconImageUrl('/assets/icon.png'), '/assets/icon.png')
  assert.equal(sanitizePaneIconImageUrl('https://github.com/favicon.ico'), 'https://github.com/favicon.ico')
  assert.equal(
    sanitizePaneIconImageUrl('data:image/png;base64,iVBORw0KGgo='),
    'data:image/png;base64,iVBORw0KGgo=',
  )

  const sanitized = sanitizePaneIconStack([
    {
      id: 'favicon',
      kind: 'favicon',
      label: 'GitHub',
      imageUrl: 'javascript:alert(1)',
      icon: 'globe',
    },
    {
      id: 'account',
      kind: 'account',
      label: '工作账号',
      initials: 'AL',
      icon: 'user',
    },
    {
      id: 'browser',
      kind: 'browser',
      label: 'Chrome',
      icon: 'chrome',
    },
    {
      id: 'device',
      kind: 'device',
      label: 'MacBook Pro',
      icon: 'laptop',
    },
    {
      id: 'overflow-5th',
      kind: 'custom',
      label: 'Should be capped',
      icon: 'window',
    },
  ])
  assert.equal(sanitized?.length, 4)
  assert.equal(sanitized?.[0]?.imageUrl, undefined)
  assert.equal(sanitized?.[0]?.icon, 'globe')
  assert.deepEqual(
    sanitized?.map(layer => layer.kind),
    ['favicon', 'account', 'browser', 'device'],
  )

  const backing = new Map()
  const storage = {
    getItem: k => backing.get(k) ?? null,
    setItem: (k, v) => backing.set(k, v),
  }
  const provider = { type: 'browser-cdp', title: '浏览器', icon: 'globe', render: () => null }
  const state = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider,
    activeConversationId: 'conv-1',
    paneId: 'pane-stack',
    title: 'GitHub · cordisx',
    iconStack: [
      {
        id: 'favicon',
        kind: 'favicon',
        label: 'GitHub',
        imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
        icon: 'globe',
      },
      { id: 'account', kind: 'account', label: '工作账号', initials: 'AL', icon: 'user' },
      { id: 'browser', kind: 'browser', label: 'Chrome', icon: 'chrome' },
      { id: 'device', kind: 'device', label: 'MacBook Pro', icon: 'laptop' },
    ],
  }).state

  // Anonymous/incognito update omits account layer -> strictly 3 layers
  const incognitoState = updatePaneTab(
    state,
    'pane-stack',
    {
      iconStack: [
        { id: 'favicon', kind: 'favicon', label: 'MDN', icon: 'globe' },
        { id: 'browser', kind: 'browser', label: 'Edge', icon: 'edge' },
        { id: 'device', kind: 'device', label: 'Linux Server', icon: 'server' },
      ],
    },
    'conv-1',
  )
  assert.deepEqual(
    incognitoState.panes[0]?.iconStack?.map(layer => layer.kind),
    ['favicon', 'browser', 'device'],
  )

  // Persist 4-layer stack & restore cleanly
  writePersistedRightDockState(buildRightDockStorageKey('host-stack'), state, storage)
  const restored = readPersistedRightDockState(buildRightDockStorageKey('host-stack'), storage)
  assert.equal(restored.panes[0]?.iconStack?.length, 4)
  assert.equal(restored.panes[0]?.iconStack?.[0]?.imageUrl, 'data:image/png;base64,iVBORw0KGgo=')

  // SSR renders staggered stack with descending z-index and single fallback icon when iconStack omitted
  const panes = [
    restored.panes[0],
    {
      paneId: 'pane-incognito',
      type: 'browser-cdp',
      title: 'MDN Docs',
      scope: 'conversation',
      conversationId: 'conv-1',
      params: {},
      iconStack: incognitoState.panes[0]?.iconStack,
    },
    {
      paneId: 'pane-plain',
      type: SIDE_CONVERSATION_PANE_TYPE,
      title: '侧边对话',
      scope: 'conversation',
      conversationId: 'conv-1',
      params: {},
    },
  ]
  const providers = [
    provider,
    { type: SIDE_CONVERSATION_PANE_TYPE, title: '侧边对话', icon: 'host:chat', render: () => null },
  ]
  const html = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      activeConversationId: 'conv-1',
      narrow: false,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
      controller: {
        providers,
        providerByType: new Map(providers.map(item => [item.type, item])),
        state: {
          open: true,
          widthPx: 460,
          panes,
          activePaneIdByConversation: { 'conv-1': 'pane-stack' },
          activeGlobalPaneId: null,
        },
        visiblePanes: panes,
        activePaneId: 'pane-stack',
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
      },
    }),
  )
  assert.ok(html.includes('data-icon-stack-count="4"'))
  assert.ok(html.includes('data-icon-stack-count="3"'))
  assert.ok(html.includes('z-index:4') && html.includes('z-index:1'))
  assert.ok(html.includes('title="MacBook Pro"'))
  assert.ok(html.includes('cx-right-dock-tab-icon'))
})

test('supportsDetachHide preserves provider hook and renders Hide button strictly to the right of Close button', () => {
  const closeCalls = []
  const registry = createConversationPaneRegistry({
    initialProviders: [
      {
        type: 'browser-cdp',
        title: '浏览器',
        icon: 'globe',
        supportsDetachHide: true,
        onClosePane: (pane, mode) => {
          closeCalls.push([pane.paneId, mode])
        },
        render: () => null,
      },
      {
        type: SIDE_CONVERSATION_PANE_TYPE,
        title: '侧边对话',
        icon: 'host:chat',
        render: () => null,
      },
    ],
  })
  const browserProvider = registry.get('browser-cdp')
  const sideProvider = registry.get(SIDE_CONVERSATION_PANE_TYPE)
  assert.equal(browserProvider?.supportsDetachHide, true)
  assert.equal(typeof browserProvider?.onClosePane, 'function')
  assert.equal(sideProvider?.supportsDetachHide, false)

  const panes = [
    {
      paneId: 'p-browser',
      type: 'browser-cdp',
      title: 'GitHub',
      scope: 'conversation',
      conversationId: 'conv-1',
      params: {},
    },
    {
      paneId: 'p-side',
      type: SIDE_CONVERSATION_PANE_TYPE,
      title: '侧边对话',
      scope: 'conversation',
      conversationId: 'conv-1',
      params: {},
    },
  ]
  const providers = registry.list()
  const html = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      activeConversationId: 'conv-1',
      narrow: false,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
      controller: {
        providers,
        providerByType: new Map(providers.map(item => [item.type, item])),
        state: {
          open: true,
          widthPx: 460,
          panes,
          activePaneIdByConversation: { 'conv-1': 'p-browser' },
          activeGlobalPaneId: null,
        },
        visiblePanes: panes,
        activePaneId: 'p-browser',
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
      },
    }),
  )
  const closeIdx = html.indexOf('data-tab-action="close"')
  const hideIdx = html.indexOf('data-tab-action="hide"')
  assert.ok(closeIdx > 0 && hideIdx > closeIdx, 'Hide button must render strictly to the right of Close button')
  assert.equal(html.match(/data-tab-action="hide"/gu)?.length, 1, 'Only supportsDetachHide tabs render Hide button')

  browserProvider.onClosePane(panes[0], 'hide')
  browserProvider.onClosePane(panes[0], 'close')
  assert.deepEqual(closeCalls, [
    ['p-browser', 'hide'],
    ['p-browser', 'close'],
  ])
})
