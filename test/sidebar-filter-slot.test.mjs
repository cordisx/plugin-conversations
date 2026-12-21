import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const StatusBadge = el('span')
export const BrandIcon = el('span')
export const SearchableMenu = el('div')
export const ReasoningSlider = el('div')
export const SessionExecutionPolicyControl = el('div')
export const WorkspaceColumns = undefined
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const SearchField = ({ value, placeholder }) => React.createElement('input', { type: 'search', value: value ?? '', placeholder, readOnly: true })
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => React.createElement(
  'div',
  { className: 'cx-menu-anchor' },
  trigger,
  open ? React.createElement('div', { className, role, 'aria-label': ariaLabel }, content) : null,
)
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
const { messages } = await import('../src/locales.ts')
const { sidebarFilterStrings } = await import('../src/locales-sidebar-filters.ts')
const { emptyOrganizationState } = await import('../src/organization.ts')
const {
  attachGlobalConversationSidebarFilterBridge,
  bindSlotConversationSidebarFilterDiscovery,
  CONVERSATION_SIDEBAR_FILTER_CONTRACT_V1,
  CONVERSATION_SIDEBAR_FILTER_GLOBAL_REGISTRY_KEY,
  CONVERSATION_SIDEBAR_FILTER_PREINIT_QUEUE_KEY,
  CONVERSATION_SIDEBAR_FILTER_REGISTER_EVENT,
  CONVERSATION_SIDEBAR_FILTER_SLOT_NAME,
  createConversationSidebarFilterRegistry,
  createScopedConversationSidebarFilterService,
  drainPreinitConversationSidebarFilterQueue,
  evaluateSidebarFilters,
  formatSidebarFilterActiveSummary,
  isSidebarFilterValueActive,
  mergeSidebarFilterServerQueries,
} = await import('../src/conversation-sidebar-filter-contract.ts')
const {
  createFallbackMeshDeviceFilterContribution,
  MESH_DEVICE_SIDEBAR_FILTER_ID,
} = await import('../src/mesh-sidebar-filter-fallback.ts')
const { SidebarActiveFilterChips, SidebarFilterCustomBoundary, SidebarFilterTray } = await import(
  '../src/sidebar-filter-tray.tsx'
)
const { ConversationList } = await import('../src/conversation-list.tsx')
const { apply: applyPlugin } = await import('../src/plugin-conversations.tsx')

const zhDict = messages(0)
const enDict = messages(1)

function makeT(dict) {
  return (key, params) => {
    let text = dict[key] ?? `[[${key}]]`
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v ?? ''))
      }
    }
    return text
  }
}

const tZh = makeT(zhDict)
const tEn = makeT(enDict)

function makeSession({
  providerId = 'openai',
  remoteSessionId = 'sess-1',
  title = 'Local Session',
  hostId = 'local-host',
  cwd = '/Users/dev/project',
  state = 'active',
  extra = {},
}) {
  return {
    ref: { providerId, remoteSessionId },
    title,
    state,
    model: { providerId, modelId: 'gpt-5.4' },
    hostId,
    cwd,
    updatedAt: '2026-12-18T00:00:00Z',
    ...extra,
  }
}

function makeBaseListProps(overrides = {}) {
  return {
    t: tZh,
    sessions: [makeSession({ remoteSessionId: 's1', title: 'Local Task' })],
    models: [],
    runtimeTargets: [],
    org: emptyOrganizationState(),
    creating: false,
    filter: '',
    searchOpen: true,
    busy: false,
    unavailable: false,
    hasMore: false,
    canCreate: true,
    canTaskControl: true,
    archivedOpen: false,
    onArchivedOpenChange: () => {},
    onFilterChange: () => {},
    onSearchSubmit: () => {},
    onLoadMore: () => {},
    onOpenCreate: () => {},
    onSelectSession: () => {},
    onArchiveOrRestore: () => {},
    onGroupModeChange: () => {},
    onCreateGroupAndMove: () => {},
    onRenameGroup: () => {},
    onDeleteGroup: () => {},
    onToggleSectionCollapsed: () => {},
    onTogglePin: () => {},
    onSetSessionGroup: () => {},
    onSetSessionTags: () => {},
    onMoveSession: () => {},
    onMoveSessionByDelta: () => {},
    ...overrides,
  }
}

test('3-way extension bridge: registry ordering, scoped DI dispose, pre-init global queue, CustomEvent, and ctx.slots mirror', () => {
  const backing = createConversationSidebarFilterRegistry()
  const events = []
  const unsub = backing.subscribe(() => events.push(backing.list().map(c => c.id)))

  const filterA = {
    id: 'plugin:b',
    label: 'Second',
    order: 20,
    control: { kind: 'select', allLabel: 'All' },
    defaultValue: 'all',
    matches: () => true,
  }
  const filterB = {
    id: 'plugin:a',
    label: locale => (locale === 'zh-CN' ? '第一' : 'First'),
    order: 5,
    control: { kind: 'toggle', toggleLabel: 'Only active' },
    defaultValue: false,
    matches: () => true,
  }

  const disposeA = backing.register(filterA)
  backing.register(filterB)
  assert.deepEqual(backing.list().map(c => c.id), ['plugin:a', 'plugin:b'])
  assert.equal(backing.get('plugin:a')?.id, 'plugin:a')

  // Reject invalid contribution silently
  backing.register({ id: '', label: 'Bad', control: { kind: 'toggle' }, defaultValue: false, matches: () => true })
  assert.equal(backing.list().length, 2)

  // Scoped service disposes only its own contributions
  const scoped = createScopedConversationSidebarFilterService(backing)
  scoped.register({
    id: 'scoped:one',
    label: 'Scoped',
    order: 15,
    control: { kind: 'segmented' },
    defaultValue: 'all',
    matches: () => true,
  })
  assert.deepEqual(backing.list().map(c => c.id), ['plugin:a', 'scoped:one', 'plugin:b'])
  scoped.dispose()
  assert.deepEqual(backing.list().map(c => c.id), ['plugin:a', 'plugin:b'])

  disposeA()
  assert.deepEqual(backing.list().map(c => c.id), ['plugin:a'])
  assert.equal(backing.unregister('plugin:a'), true)
  assert.equal(backing.unregister('plugin:a'), false)
  unsub()
  assert.ok(events.length >= 4)

  // Pre-init queue + CustomEvent bridge on mock host
  const listeners = new Map()
  const mockHost = {
    [CONVERSATION_SIDEBAR_FILTER_PREINIT_QUEUE_KEY]: [
      {
        contribution: {
          id: 'queued:wrapped',
          label: 'Queued Wrapped',
          order: 10,
          control: { kind: 'multi-select', allLabel: 'All' },
          defaultValue: [],
          matches: () => true,
        },
      },
      {
        id: 'queued:direct',
        label: 'Queued Direct',
        order: 12,
        control: { kind: 'select' },
        defaultValue: 'all',
        matches: () => true,
      },
    ],
    addEventListener(type, fn) {
      listeners.set(type, fn)
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type)
    },
  }

  const detachGlobal = attachGlobalConversationSidebarFilterBridge(backing, mockHost)
  assert.equal(mockHost[CONVERSATION_SIDEBAR_FILTER_GLOBAL_REGISTRY_KEY], backing)
  assert.deepEqual(backing.list().map(c => c.id), ['queued:wrapped', 'queued:direct'])
  assert.equal(drainPreinitConversationSidebarFilterQueue(backing, mockHost), 0)

  // Dispatch CustomEvent with `{ contribution }` and direct payload
  const handler = listeners.get(CONVERSATION_SIDEBAR_FILTER_REGISTER_EVENT)
  assert.equal(typeof handler, 'function')
  handler({
    detail: {
      contribution: {
        id: 'event:wrapped',
        label: 'Event Wrapped',
        order: 1,
        control: { kind: 'toggle' },
        defaultValue: false,
        matches: () => true,
      },
    },
  })
  handler({
    detail: {
      id: 'event:direct',
      label: 'Event Direct',
      order: 2,
      control: { kind: 'toggle' },
      defaultValue: false,
      matches: () => true,
    },
  })
  assert.deepEqual(backing.list().map(c => c.id), ['event:wrapped', 'event:direct', 'queued:wrapped', 'queued:direct'])
  detachGlobal()
  assert.equal(listeners.size, 0)

  // ctx.slots readable mirror & cleanup
  let slotItems = [
    {
      payload: {
        id: 'slot:one',
        label: 'Slot Filter',
        order: 3,
        control: { kind: 'select' },
        defaultValue: 'all',
        matches: () => true,
      },
    },
  ]
  const slotListeners = new Set()
  const mockSlots = {
    list(name) {
      return name === CONVERSATION_SIDEBAR_FILTER_SLOT_NAME ? slotItems : []
    },
    subscribe(fn) {
      slotListeners.add(fn)
      return () => slotListeners.delete(fn)
    },
  }
  const detachSlots = bindSlotConversationSidebarFilterDiscovery(mockSlots, backing)
  assert.equal(backing.get('slot:one')?.id, 'slot:one')

  slotItems = []
  for (const fn of slotListeners) fn()
  assert.equal(backing.get('slot:one'), undefined)
  detachSlots()

  // Write-only slots facade is a safe no-op
  const detachWriteOnly = bindSlotConversationSidebarFilterDiscovery({ register: () => {} }, backing)
  detachWriteOnly()
})

test('apply(ctx) provides conversationsSidebarFilters DI service with cordisx.conversation-sidebar-filter/v1 contract', () => {
  const provided = new Map()
  const cleanups = []
  const ctx = {
    i18n: { define: () => {} },
    pages: { register: () => {} },
    routes: { register: () => {} },
    slots: { register: () => {} },
    platform: {},
    documents: {},
    commands: { register: () => () => {} },
    inject: () => {},
    reflect: {
      provide(name, value) {
        provided.set(name, value)
      },
      notify() {},
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
    },
  }

  applyPlugin(ctx)
  const svc = provided.get('conversationsSidebarFilters')
  assert.ok(svc, 'expected conversationsSidebarFilters DI service to be provided')
  assert.equal(svc.contract, CONVERSATION_SIDEBAR_FILTER_CONTRACT_V1)
  const release = svc.register({
    id: 'di:test-filter',
    label: 'DI Filter',
    control: { kind: 'toggle' },
    defaultValue: false,
    matches: () => true,
  })
  assert.equal(svc.get('di:test-filter')?.id, 'di:test-filter')
  release()
  assert.equal(svc.get('di:test-filter'), undefined)

  for (const fn of cleanups) fn()
})

test('logical AND filtering, active detection, summary formatting, and toServerQuery merging', () => {
  const sLocalCodex = makeSession({
    providerId: 'openai',
    remoteSessionId: 's1',
    title: 'Local Codex',
    state: 'active',
  })
  const sRemoteDev = makeSession({
    providerId: 'mesh:gear-dev:claude-code-local',
    remoteSessionId: 's2',
    title: 'Gear Dev Claude',
    hostId: 'gear-dev',
    state: 'active',
  })
  const sRemoteArchived = makeSession({
    providerId: 'mesh:gear-dev:openai',
    remoteSessionId: 's3',
    title: 'Gear Dev Idle',
    hostId: 'gear-dev',
    state: 'idle',
  })
  const sessions = [sLocalCodex, sRemoteDev, sRemoteArchived]

  const deviceFilter = {
    id: 'mesh:device',
    label: locale => (locale === 'zh-CN' ? '设备' : 'Device'),
    order: 10,
    control: { kind: 'multi-select', allLabel: '全部设备' },
    defaultValue: [],
    getOptions: () => [
      { value: 'local', label: '本机', statusTone: 'online' },
      { value: 'node:gear-dev', label: 'gear-dev', statusTone: 'online', badge: '在线' },
    ],
    matches: (session, value) => {
      if (!Array.isArray(value) || value.length === 0) return true
      const isMesh = session.ref.providerId.startsWith('mesh:')
      return value.some(v => (v === 'local' ? !isMesh : session.ref.providerId.startsWith(`mesh:${v.slice(5)}:`)))
    },
    toServerQuery: value => (Array.isArray(value) && value.includes('node:gear-dev') ? { groupName: 'gear-dev' } : {}),
  }

  const stateFilter = {
    id: 'custom:state',
    label: '状态',
    order: 20,
    control: { kind: 'segmented' },
    defaultValue: 'all',
    getOptions: () => [
      { value: 'all', label: '全部' },
      { value: 'active', label: '活动中' },
      { value: 'idle', label: '空闲' },
    ],
    matches: (session, value) => value === 'all' || session.state === value,
    toServerQuery: value => (value === 'active' ? { includePinned: true } : {}),
  }

  const ctx = { locale: 'zh-CN', sessions, models: [], runtimeTargets: [], searchTerm: '' }
  const contributions = [deviceFilter, stateFilter]

  // Neither active -> all sessions returned
  assert.equal(evaluateSidebarFilters(sessions, contributions, {}, ctx).length, 3)

  // Only deviceFilter active -> 2 remote sessions
  const onlyDevice = evaluateSidebarFilters(sessions, contributions, { 'mesh:device': ['node:gear-dev'] }, ctx)
  assert.deepEqual(onlyDevice.map(s => s.ref.remoteSessionId), ['s2', 's3'])

  // Both active -> logical AND returns only s2
  const bothActive = evaluateSidebarFilters(
    sessions,
    contributions,
    { 'mesh:device': ['node:gear-dev'], 'custom:state': 'active' },
    ctx,
  )
  assert.deepEqual(bothActive.map(s => s.ref.remoteSessionId), ['s2'])

  // Active detection & summary formatting
  assert.equal(isSidebarFilterValueActive(deviceFilter, []), false)
  assert.equal(isSidebarFilterValueActive(deviceFilter, ['node:gear-dev']), true)
  assert.equal(formatSidebarFilterActiveSummary(deviceFilter, ['node:gear-dev'], ctx), '设备: gear-dev')
  assert.equal(formatSidebarFilterActiveSummary(deviceFilter, ['local', 'node:gear-dev'], ctx), '设备: 2 项')

  // toServerQuery merges active contributions
  assert.deepEqual(
    mergeSidebarFilterServerQueries(
      contributions,
      { 'mesh:device': ['node:gear-dev'], 'custom:state': 'active' },
      ctx,
    ),
    { groupName: 'gear-dev', includePinned: true },
  )
})

test('Sidebar filter toggle visibility, all 5 control kinds, ErrorBoundary isolation, active count badge, and collapsed chips', () => {
  // 0 visible contributions -> filter toggle hidden
  const emptyRegistry = createConversationSidebarFilterRegistry()
  const htmlEmpty = renderToStaticMarkup(
    React.createElement(ConversationList, makeBaseListProps({ sidebarFilterRegistry: emptyRegistry })),
  )
  assert.equal(htmlEmpty.includes('data-sidebar-filter-toggle'), false)
  assert.equal(htmlEmpty.includes('data-sidebar-filter-tray'), false)

  // Register all 5 control kinds + a hidden contribution
  const registry = createConversationSidebarFilterRegistry()
  registry.register({
    id: 'hidden:none',
    label: 'Hidden',
    control: { kind: 'toggle' },
    defaultValue: false,
    visible: () => false,
    matches: () => true,
  })
  registry.register({
    id: 'mesh:device',
    label: locale => (locale === 'zh-CN' ? '设备' : 'Device'),
    icon: 'host:network',
    order: 10,
    control: { kind: 'multi-select', allLabel: '全部设备' },
    defaultValue: [],
    getOptions: () => [
      { value: 'local', label: '本机', statusTone: 'online' },
      { value: 'node:gear-dev', label: 'gear-dev', statusTone: 'online', badge: '在线' },
    ],
    matches: () => true,
  })
  registry.register({
    id: 'demo:select',
    label: '提供方',
    order: 20,
    control: { kind: 'select', allLabel: '全部提供方' },
    defaultValue: 'all',
    getOptions: () => [{ value: 'openai', label: 'OpenAI' }],
    matches: () => true,
  })
  registry.register({
    id: 'demo:segmented',
    label: '范围',
    order: 30,
    control: { kind: 'segmented' },
    defaultValue: 'all',
    getOptions: () => [
      { value: 'all', label: '全部' },
      { value: 'pinned', label: '置顶' },
    ],
    matches: () => true,
  })
  registry.register({
    id: 'demo:toggle',
    label: '仅运行中',
    order: 40,
    control: { kind: 'toggle', toggleLabel: '运行中' },
    defaultValue: false,
    matches: () => true,
  })
  registry.register({
    id: 'demo:custom',
    label: '自定义控件',
    order: 50,
    control: {
      kind: 'custom',
      render: ({ locale }) => React.createElement('span', { 'data-custom-ok': locale }, 'Custom Widget'),
    },
    defaultValue: '',
    matches: () => true,
  })

  // Tray closed -> toggle visible, tray hidden
  const htmlClosed = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      makeBaseListProps({ sidebarFilterRegistry: registry, defaultFilterTrayOpen: false }),
    ),
  )
  assert.match(htmlClosed, /data-sidebar-filter-toggle="true"/)
  assert.equal(htmlClosed.includes('data-sidebar-filter-tray="true"'), false)

  // Tray open -> all 5 visible controls render in order, hidden filter omitted
  const htmlOpen = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      makeBaseListProps({ sidebarFilterRegistry: registry, defaultFilterTrayOpen: true }),
    ),
  )
  assert.match(htmlOpen, /data-sidebar-filter-tray="true"/)
  assert.equal(htmlOpen.includes('hidden:none'), false)
  assert.match(htmlOpen, /data-sidebar-filter-control="multi-select"/)
  assert.match(htmlOpen, /data-sidebar-filter-control="select"/)
  assert.match(htmlOpen, /data-sidebar-filter-control="segmented"/)
  assert.match(htmlOpen, /data-sidebar-filter-control="toggle"/)
  assert.match(htmlOpen, /data-sidebar-filter-control="custom"/)
  assert.match(htmlOpen, /Custom Widget/)

  // Custom renderer throwing error is safely isolated and renders fallback notice
  const brokenRegistry = createConversationSidebarFilterRegistry()
  brokenRegistry.register({
    id: 'broken:custom',
    label: 'Broken',
    control: {
      kind: 'custom',
      render: () => {
        throw new Error('boom')
      },
    },
    defaultValue: '',
    matches: () => true,
  })
  const htmlBroken = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      makeBaseListProps({ sidebarFilterRegistry: brokenRegistry, defaultFilterTrayOpen: true }),
    ),
  )
  assert.match(htmlBroken, /筛选控件加载失败/)
  assert.deepEqual(SidebarFilterCustomBoundary.getDerivedStateFromError(), { hasError: true })

  // Verify active count badge & inline row clear button (no dangling bottom footer) when 1 filter is active
  const htmlActiveTray = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      makeBaseListProps({
        sidebarFilterRegistry: registry,
        defaultFilterTrayOpen: true,
        meshNodeFilter: { kind: 'node', nodeId: 'gear-dev' },
      }),
    ),
  )
  assert.match(htmlActiveTray, /data-filter-active="true"/)
  assert.match(htmlActiveTray, /data-active-count="1"/)
  assert.match(htmlActiveTray, /data-sidebar-filter-clear="mesh:device"/)
  assert.equal(htmlActiveTray.includes('cx-sft-footer'), false)
  assert.equal(htmlActiveTray.includes('data-sidebar-filter-header="true"'), false)
  assert.equal(htmlActiveTray.includes('data-sidebar-filter-reset="true"'), false)

  // Collapsed active summary chips render when tray is closed & filter is active
  const htmlActiveChips = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      makeBaseListProps({
        sidebarFilterRegistry: registry,
        defaultFilterTrayOpen: false,
        meshNodeFilter: { kind: 'node', nodeId: 'gear-dev' },
      }),
    ),
  )
  assert.match(htmlActiveChips, /data-sidebar-active-filters="true"/)
  assert.match(htmlActiveChips, /data-active-filter-id="mesh:device"/)
  assert.match(htmlActiveChips, /gear-dev/)
  assert.equal(htmlActiveChips.includes('data-sidebar-filter-reset="true"'), false)

  // Standalone SidebarActiveFilterChips renders cleanly (and shows reset-all pill when 2+ filters active)
  const chipsHtml = renderToStaticMarkup(
    React.createElement(SidebarActiveFilterChips, {
      t: tEn,
      activeItems: [
        {
          contribution: {
            id: 'mesh:device',
            label: 'Device',
            control: { kind: 'multi-select' },
            defaultValue: [],
            matches: () => true,
          },
          label: 'Device',
          value: ['node:gear-dev'],
          active: true,
          summary: 'Device: gear-dev',
          options: [],
        },
        {
          contribution: {
            id: 'custom:model',
            label: 'Model',
            control: { kind: 'select' },
            defaultValue: 'all',
            matches: () => true,
          },
          label: 'Model',
          value: 'gpt-5',
          active: true,
          summary: 'Model: gpt-5',
          options: [],
        },
      ],
      onOpenTray: () => {},
      onResetFilter: () => {},
      onResetAll: () => {},
    }),
  )
  assert.match(chipsHtml, /Device: gear-dev/)
  assert.match(chipsHtml, /Model: gpt-5/)
  assert.match(chipsHtml, /data-sidebar-filter-reset="true"/)
})

test('external mesh:device contribution immediately overrides internal fallback mesh:device', () => {
  const meshSession = makeSession({
    providerId: 'mesh:node_a:codex',
    remoteSessionId: 'm1',
    title: 'Node A Chat',
    hostId: 'node_a',
  })

  // Without external contribution: fallback mesh:device renders when mesh peers exist
  const emptyRegistry = createConversationSidebarFilterRegistry()
  const fallbackHtml = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      makeBaseListProps({
        sessions: [meshSession],
        sidebarFilterRegistry: emptyRegistry,
        defaultFilterTrayOpen: true,
      }),
    ),
  )
  assert.match(fallbackHtml, /data-filter-id="mesh:device"/)
  assert.match(fallbackHtml, /全部设备/)

  // Register external mesh:device (e.g. from Host Web Manager) -> immediately replaces fallback
  emptyRegistry.register({
    id: MESH_DEVICE_SIDEBAR_FILTER_ID,
    label: 'Host Mesh 设备',
    order: 10,
    control: { kind: 'multi-select', allLabel: '所有 Host 节点' },
    defaultValue: [],
    getOptions: () => [{ value: 'node:gear-dev', label: 'gear-dev', statusTone: 'online' }],
    matches: () => true,
  })
  const overriddenHtml = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      makeBaseListProps({
        sessions: [meshSession],
        sidebarFilterRegistry: emptyRegistry,
        defaultFilterTrayOpen: true,
      }),
    ),
  )
  assert.match(overriddenHtml, /Host Mesh 设备/)
  assert.match(overriddenHtml, /所有 Host 节点/)
  // Should only render one mesh:device row (fallback yielded!)
  const matches = overriddenHtml.match(/class="cx-sft-row"[^>]*data-filter-id="mesh:device"/gu) ?? []
  assert.equal(matches.length, 1)

  // Fallback contribution works in English too
  const fallback = createFallbackMeshDeviceFilterContribution()
  assert.equal(typeof fallback.label, 'function')
  assert.equal(fallback.label('en'), 'Device')
  assert.equal(fallback.label('zh-CN'), '设备')
})

test('all sidebarFilterStrings exist in zh-CN and en with zero missing or raw [[...]] keys', () => {
  for (const key of Object.keys(sidebarFilterStrings)) {
    assert.equal(typeof zhDict[key], 'string', `missing zh-CN key: ${key}`)
    assert.equal(typeof enDict[key], 'string', `missing en key: ${key}`)
    assert.equal(zhDict[key].includes('[['), false)
    assert.equal(enDict[key].includes('[['), false)
  }

  // Verify SidebarFilterTray renders cleanly in English with zero raw locale keys:
  // 1 active filter -> inline clear button, no top header reset-all bar or bottom footer
  const singleActiveHtml = renderToStaticMarkup(
    React.createElement(SidebarFilterTray, {
      t: tEn,
      locale: 'en',
      context: { locale: 'en', sessions: [], models: [], runtimeTargets: [], searchTerm: '' },
      items: [
        {
          contribution: {
            id: 'mesh:device',
            label: 'Device',
            control: { kind: 'select', allLabel: 'All devices' },
            defaultValue: 'all',
            matches: () => true,
          },
          label: 'Device',
          value: 'local',
          active: true,
          summary: 'Device: local',
          options: [{ value: 'local', label: 'Local', statusTone: 'online' }],
        },
      ],
      activeCount: 1,
      onChangeValue: () => {},
      onResetFilter: () => {},
      onResetAll: () => {},
      onClose: () => {},
    }),
  )
  assert.equal(singleActiveHtml.includes('[['), false)
  assert.match(singleActiveHtml, /data-sidebar-filter-clear="mesh:device"/)
  assert.match(singleActiveHtml, /Clear filter: Device: local/)
  assert.equal(singleActiveHtml.includes('cx-sft-footer'), false)
  assert.equal(singleActiveHtml.includes('data-sidebar-filter-reset="true"'), false)

  // 2+ active filters -> sleek top header bar with active count and reset-all button
  const multiActiveHtml = renderToStaticMarkup(
    React.createElement(SidebarFilterTray, {
      t: tEn,
      locale: 'en',
      context: { locale: 'en', sessions: [], models: [], runtimeTargets: [], searchTerm: '' },
      items: [
        {
          contribution: {
            id: 'mesh:device',
            label: 'Device',
            control: { kind: 'select', allLabel: 'All devices' },
            defaultValue: 'all',
            matches: () => true,
          },
          label: 'Device',
          value: 'local',
          active: true,
          summary: 'Device: local',
          options: [{ value: 'local', label: 'Local', statusTone: 'online' }],
        },
        {
          contribution: {
            id: 'custom:model',
            label: 'Model',
            control: { kind: 'multi-select', allLabel: 'All models' },
            defaultValue: [],
            matches: () => true,
          },
          label: 'Model',
          value: ['gpt-5'],
          active: true,
          summary: 'Model: gpt-5',
          options: [{ value: 'gpt-5', label: 'GPT-5' }],
        },
      ],
      activeCount: 2,
      onChangeValue: () => {},
      onResetFilter: () => {},
      onResetAll: () => {},
      onClose: () => {},
    }),
  )
  assert.equal(multiActiveHtml.includes('[['), false)
  assert.match(multiActiveHtml, /data-sidebar-filter-header="true"/)
  assert.match(multiActiveHtml, /2 active/)
  assert.match(multiActiveHtml, /data-sidebar-filter-reset="true"/)
  assert.match(multiActiveHtml, /Reset filters/)
  assert.match(multiActiveHtml, /data-sidebar-filter-clear="mesh:device"/)
  assert.match(multiActiveHtml, /data-sidebar-filter-clear="custom:model"/)
  assert.equal(multiActiveHtml.includes('cx-sft-footer'), false)
  assert.equal(
    multiActiveHtml.indexOf('data-sidebar-filter-header="true"') < multiActiveHtml.indexOf('class="cx-sft-rows"'),
    true,
  )
})

test('filter tray renders single left icon without visible label, maps host:network to device glyph, and aligns CSS geometry with header & sidebar axes', () => {
  const registry = createConversationSidebarFilterRegistry()
  registry.register({
    id: 'mesh:device',
    label: '设备',
    icon: 'host:network',
    order: 10,
    control: { kind: 'multi-select', allLabel: '全部设备' },
    defaultValue: [],
    getOptions: () => [{ value: 'local', label: '本机', statusTone: 'online' }],
    matches: () => true,
  })
  registry.register({
    id: 'mesh:topology',
    label: '拓扑',
    icon: 'mesh',
    order: 20,
    control: { kind: 'select', allLabel: '全部拓扑' },
    defaultValue: 'all',
    getOptions: () => [{ value: 'a', label: 'A', icon: 'host:tags' }],
    matches: () => true,
  })
  registry.register({
    id: 'custom:unknown-icon',
    label: '自定义',
    icon: 'host:nonexistent-icon',
    order: 30,
    control: { kind: 'segmented' },
    defaultValue: 'all',
    getOptions: () => [{ value: 'all', label: '全部' }],
    matches: () => true,
  })
  registry.register({
    id: 'custom:toggle',
    label: '仅运行中',
    icon: 'host:bolt',
    order: 40,
    control: { kind: 'toggle', toggleLabel: '仅运行中' },
    defaultValue: false,
    matches: () => true,
  })

  const html = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      makeBaseListProps({ sidebarFilterRegistry: registry, defaultFilterTrayOpen: true }),
    ),
  )

  // No separate visible text label squeezing dropdown controls
  assert.equal(html.includes('cx-sft-row-label'), false)

  // Single left icon slot preserves tooltip & aria-label
  assert.match(html, /class="cx-sft-row-icon"[^>]*title="设备"[^>]*aria-label="设备"/)
  assert.match(html, /aria-label="设备: 全部设备"/)

  // host:network maps to real crisp device SVG instead of broken Host fallback icon
  assert.equal(html.includes('data-icon="host:network"'), false)
  assert.equal(html.includes('data-icon="host:nonexistent-icon"'), false)
  assert.match(html, /data-filter-glyph="device"/)
  assert.match(html, /data-filter-glyph="network"/)
  assert.match(html, /data-filter-glyph="filter"/)

  // Known Host icon passes through cleanly
  assert.match(html, /data-icon="host:bolt"/)

  // Full-width popover stretch wrapper present for select and multi-select controls
  assert.match(html, /class="cx-sft-select-wrap"/)

  // Verify CSS alignment contract against header control size & sidebar icon/label axes
  const listToolbarCss = readFileSync(new URL('../src/list-toolbar.css', import.meta.url), 'utf8')
  const filterTrayCss = readFileSync(new URL('../src/sidebar-filter-tray.css', import.meta.url), 'utf8')

  // Toggle button uses borderless ghost style matching top header controls (32px, no 30px shrink, no raised box border)
  assert.match(listToolbarCss, /\.cx-sidebar-icon-btn\s*\{[^}]*border:\s*0;/s)
  assert.equal(listToolbarCss.includes('width: 30px;'), false)
  assert.equal(
    /\.cx-sidebar-icon-btn\[aria-expanded="true"\][^}]*border-color:/s.test(listToolbarCss),
    false,
  )

  // Filter tray rows & dropdown triggers align to --cx-sidebar-axis-start (16x16), --cx-sidebar-icon-gap, and 32px header control height
  assert.match(filterTrayCss, /\.cx-sft-select-wrap\s*\{[^}]*display:\s*grid;[^}]*minmax\(0,\s*1fr\)/s)
  assert.match(filterTrayCss, /\.cx-sft-row-icon\s*\{[^}]*width:\s*var\(--cx-sidebar-icon-size,\s*16px\)/s)
  assert.match(
    filterTrayCss,
    /\.cx-sft-select-trigger\s*\{[^}]*height:\s*var\(--cx-header-control-size,\s*32px\)/s,
  )
  assert.match(
    filterTrayCss,
    /\.cx-sft-select-trigger\s*\{[^}]*padding-inline-start:\s*calc\([^)]*--cx-sidebar-axis-start/s,
  )
  assert.match(filterTrayCss, /\.cx-sft-select-trigger\s*\{[^}]*width:\s*100%/s)
  assert.match(filterTrayCss, /\.cx-sft-row-clear\s*\{[^}]*width:\s*20px;[^}]*height:\s*20px;/s)
  assert.match(filterTrayCss, /\.cx-sft-select-value\s*\{[^}]*flex:\s*0\s+1\s+auto;/s)
  assert.match(filterTrayCss, /\.cx-sft-select-count-badge\s*\{[^}]*flex-shrink:\s*0;/s)
  assert.equal(filterTrayCss.includes('.cx-sft-footer'), false)
  assert.equal(filterTrayCss.includes('.cx-sft-chip-row'), false)
  assert.equal(filterTrayCss.includes('.cx-sft-value-chip'), false)
  assert.equal(filterTrayCss.includes('.cx-sft-multiselect-wrap'), false)
})

test('multi-select filter renders clean single-row trigger with dot, primary label, inline +N badge, and no dangling chip row', () => {
  const baseItem = {
    contribution: {
      id: 'mesh:device',
      label: '设备',
      icon: 'host:network',
      control: { kind: 'multi-select', allLabel: '全部设备', maxVisibleChips: 1 },
      defaultValue: [],
      matches: () => true,
    },
    label: '设备',
    options: [
      { value: 'node:miniapp-gear', label: 'miniapp-gear', statusTone: 'online' },
      { value: 'node:gear-dev', label: 'gear-dev', statusTone: 'degraded' },
      { value: 'local', label: '本机', statusTone: 'offline' },
    ],
  }

  const renderWith = value =>
    renderToStaticMarkup(
      React.createElement(SidebarFilterTray, {
        t: tZh,
        locale: 'zh-CN',
        context: { locale: 'zh-CN', sessions: [], models: [], runtimeTargets: [], searchTerm: '' },
        items: [{
          ...baseItem,
          value,
          active: value.length > 0,
          summary: value.length === 1 ? `设备: ${value[0]}` : `设备: ${value.length} 项`,
        }],
        activeCount: value.length > 0 ? 1 : 0,
        onChangeValue: () => {},
        onResetFilter: () => {},
        onResetAll: () => {},
        onClose: () => {},
      }),
    )

  const zeroHtml = renderWith([])
  assert.match(zeroHtml, /aria-label="设备: 全部设备"/)
  assert.match(zeroHtml, /<span class="cx-sft-select-value">全部设备<\/span>/)
  assert.equal(zeroHtml.includes('cx-sft-select-count-badge'), false)
  assert.equal(zeroHtml.includes('cx-sft-chip-row'), false)

  const oneHtml = renderWith(['node:miniapp-gear'])
  assert.match(oneHtml, /aria-label="设备: miniapp-gear"/)
  assert.match(oneHtml, /title="设备: miniapp-gear"/)
  assert.match(oneHtml, /class="cx-sft-status-dot" data-tone="online"/)
  assert.match(oneHtml, /<span class="cx-sft-select-value">miniapp-gear<\/span>/)
  assert.equal(oneHtml.includes('cx-sft-select-count-badge'), false)
  assert.equal(oneHtml.includes('cx-sft-chip-row'), false)

  const twoHtml = renderWith(['node:miniapp-gear', 'node:gear-dev'])
  assert.match(twoHtml, /aria-label="设备: miniapp-gear, gear-dev"/)
  assert.match(twoHtml, /title="设备: miniapp-gear, gear-dev"/)
  assert.match(twoHtml, /class="cx-sft-status-dot" data-tone="online"/)
  assert.match(twoHtml, /<span class="cx-sft-select-value">miniapp-gear<\/span>/)
  assert.match(twoHtml, /<span class="cx-sft-select-count-badge">\+1<\/span>/)
  assert.equal(twoHtml.includes('已选 2 项'), false)
  assert.equal(twoHtml.includes('cx-sft-chip-row'), false)
  assert.equal(twoHtml.includes('cx-sft-value-chip'), false)
  assert.equal(twoHtml.includes('cx-sft-multiselect-wrap'), false)
  assert.match(twoHtml, /data-sidebar-filter-clear="mesh:device"/)

  const threeHtml = renderWith(['node:miniapp-gear', 'node:gear-dev', 'local'])
  assert.match(threeHtml, /aria-label="设备: miniapp-gear, gear-dev, 本机"/)
  assert.match(threeHtml, /<span class="cx-sft-select-count-badge">\+2<\/span>/)
})
