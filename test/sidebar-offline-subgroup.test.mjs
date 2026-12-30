import assert from 'node:assert/strict'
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
export const SearchableMenu = ({ trigger, items = [], open, ...rest }) => React.createElement(
  'div',
  { 'data-searchable-menu': 'true', 'aria-label': rest['aria-label'] },
  trigger,
  open ? React.createElement('div', null, items.map(item => React.createElement('button', { key: item.id, type: 'button' }, item.label))) : null,
)
export const ReasoningSlider = el('div')
export const SessionExecutionPolicyControl = el('div')
export const WorkspaceColumns = undefined
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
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
const {
  buildMeshNodeCatalog,
  formatMeshProviderId,
  isSessionPeerExplicitlyOffline,
} = await import('../src/mesh-peer-meta.ts')
const { createConversationSidebarFilterRegistry } = await import('../src/conversation-sidebar-filter-contract.ts')
const {
  isOfflineSubgroupCollapsed,
  offlineSubgroupSectionId,
  partitionSectionOfflineSessions,
  resolveSectionDisplaySlice,
} = await import('../src/sidebar-offline-partition.ts')
const { ConversationList } = await import('../src/conversation-list.tsx')
const {
  DEFAULT_CONVERSATIONS_UI_PREFERENCES,
  normalizeConversationsUiPreferences,
  setAutoCollapseOffline,
} = await import('../src/conversations-ui-preferences.ts')
const {
  DEFAULT_CONVERSATIONS_LAYERED_VALUES,
  parseConversationsLayeredValues,
} = await import('../src/layered-user-prefs.ts')
const {
  createGroup,
  CUSTOM_UNGROUPED_SECTION_ID,
  customGroupSectionId,
  emptyOrganizationState,
  PINNED_SECTION_ID,
  setSessionGroup,
  toggleSessionPin,
} = await import('../src/organization.ts')
const { key } = await import('../src/session.ts')

const zhDict = messages(0)
const enDict = messages(1)

function makeT(dict) {
  return (k, params) => {
    let text = dict[k] ?? `[[${k}]]`
    if (params) {
      for (const [pk, pv] of Object.entries(params)) {
        text = text.replaceAll(`{${pk}}`, String(pv ?? ''))
      }
    }
    return text
  }
}

const tZh = makeT(zhDict)
const tEn = makeT(enDict)

function makeLocalTarget(modelId = 'gpt-5.4') {
  return {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'openai',
    serviceLabel: 'OpenAI',
    model: {
      hostId: 'codex-local',
      ref: { providerId: 'openai', modelId },
      label: modelId,
      isDefault: true,
    },
  }
}

function makeMeshTarget({
  nodeId,
  displayName,
  status = 'online',
  available = status !== 'offline',
  remoteProviderId = 'codex-local',
  modelId = 'gpt-5.4',
}) {
  const providerId = formatMeshProviderId(nodeId, remoteProviderId)
  return {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: providerId,
    serviceLabel: displayName ?? nodeId,
    mesh: {
      nodeId,
      ...(displayName ? { displayName } : {}),
      status,
      available,
    },
    model: {
      hostId: nodeId,
      ref: { providerId, modelId },
      label: modelId,
    },
  }
}

function makeSession({
  providerId = 'openai',
  remoteSessionId,
  title,
  hostId = 'codex-local',
  updatedAt = '2026-12-30T10:00:00Z',
  extra = {},
}) {
  return {
    ref: { providerId, remoteSessionId },
    title,
    state: 'active',
    model: { providerId, modelId: 'gpt-5.4' },
    hostId,
    cwd: '/Users/dev/project',
    updatedAt,
    ...extra,
  }
}

function makeExternalMeshFilterRegistry(peers) {
  const registry = createConversationSidebarFilterRegistry()
  registry.register({
    id: 'mesh:device',
    label: '设备',
    icon: 'host:network',
    order: 10,
    control: { kind: 'multi-select', placeholder: '全部设备', allLabel: '全部设备' },
    defaultValue: [],
    visible: () => true,
    getOptions: () => [
      { value: 'local', label: '本机', statusTone: 'online' },
      ...peers.map(p => ({
        value: `node:${p.nodeId}`,
        label: p.displayName ?? p.nodeId,
        statusTone: p.statusTone,
      })),
    ],
    matches: () => true,
  })
  return registry
}

function baseListProps(overrides = {}) {
  return {
    t: tZh,
    sessions: [],
    models: [],
    runtimeTargets: [],
    org: emptyOrganizationState(),
    creating: false,
    filter: '',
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

test('autoCollapseOffline preference defaults to true across local & layered stores and toggles cleanly', () => {
  assert.equal(DEFAULT_CONVERSATIONS_UI_PREFERENCES.autoCollapseOffline, true)
  assert.equal(DEFAULT_CONVERSATIONS_LAYERED_VALUES.autoCollapseOffline, true)
  assert.equal(normalizeConversationsUiPreferences({}).autoCollapseOffline, true)
  assert.equal(normalizeConversationsUiPreferences({ autoCollapseOffline: false }).autoCollapseOffline, false)
  assert.equal(setAutoCollapseOffline(DEFAULT_CONVERSATIONS_UI_PREFERENCES, false).autoCollapseOffline, false)
  assert.equal(parseConversationsLayeredValues({}).autoCollapseOffline, true)
  assert.equal(parseConversationsLayeredValues({ autoCollapseOffline: false }).autoCollapseOffline, false)
})

test('anti-flicker guard: only explicitly offline/disconnected/unreachable peers fold; unknown/loading/degraded never fold', () => {
  const local = makeLocalTarget()
  const unknownPeerSession = makeSession({
    providerId: formatMeshProviderId('node_unknown_01', 'codex-local'),
    remoteSessionId: 's-unknown',
    title: 'Unknown Status Peer Chat',
    hostId: 'node_unknown_01',
  })
  const degradedSession = makeSession({
    providerId: formatMeshProviderId('node_degraded_01', 'codex-local'),
    remoteSessionId: 's-degraded',
    title: 'Degraded Peer Chat',
    hostId: 'node_degraded_01',
    extra: { mesh: { nodeId: 'node_degraded_01', displayName: 'degraded-box', status: 'degraded' } },
  })
  const disconnectedSession = makeSession({
    providerId: formatMeshProviderId('node_disc_01', 'codex-local'),
    remoteSessionId: 's-disconnected',
    title: 'Disconnected Peer Chat',
    hostId: 'node_disc_01',
    extra: { mesh: { nodeId: 'node_disc_01', displayName: 'yijie-mac', status: 'disconnected' } },
  })
  const unreachableSession = makeSession({
    providerId: formatMeshProviderId('node_unreach_01', 'codex-local'),
    remoteSessionId: 's-unreachable',
    title: 'Unreachable Peer Chat',
    hostId: 'node_unreach_01',
    extra: { mesh: { nodeId: 'node_unreach_01', displayName: 'mbp14', connectionState: 'unreachable' } },
  })

  // Only local target loaded + no externalPeers: node_unknown_01 is NOT explicitly offline (anti-flicker).
  const catalog = buildMeshNodeCatalog({
    targets: [local],
    models: [local.model],
    sessions: [unknownPeerSession, degradedSession, disconnectedSession, unreachableSession],
  })
  assert.equal(isSessionPeerExplicitlyOffline(unknownPeerSession, catalog), false)
  assert.equal(isSessionPeerExplicitlyOffline(degradedSession, catalog), false)
  assert.equal(isSessionPeerExplicitlyOffline(disconnectedSession, catalog), true)
  assert.equal(isSessionPeerExplicitlyOffline(unreachableSession, catalog), true)

  const partitioned = partitionSectionOfflineSessions({
    items: [unknownPeerSession, degradedSession, disconnectedSession, unreachableSession],
    meshCatalog: catalog,
    enabled: true,
  })
  assert.deepEqual(partitioned.onlineItems.map(s => s.ref.remoteSessionId), ['s-unknown', 's-degraded'])
  assert.deepEqual(partitioned.offlineItems.map(s => s.ref.remoteSessionId), ['s-disconnected', 's-unreachable'])

  // ConversationList with unknown peer & NO external mesh:device filter must NOT fold (fallback filter must not launder inferred offline).
  const unknownListHtml = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      baseListProps({
        sessions: [unknownPeerSession],
        models: [local.model],
        runtimeTargets: [local],
      }),
    ),
  )
  assert.equal(unknownListHtml.includes('data-offline-subgroup='), false)
  assert.match(unknownListHtml, /Unknown Status Peer Chat/)

  // ConversationList while catalogLoaded === false must NEVER fold even with explicit offline metadata.
  const loadingListHtml = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      baseListProps({
        sessions: [disconnectedSession],
        models: [local.model],
        runtimeTargets: [local],
        catalogLoaded: false,
      }),
    ),
  )
  assert.equal(loadingListHtml.includes('data-offline-subgroup='), false)
  assert.match(loadingListHtml, /Disconnected Peer Chat/)
})

test('offline sessions fold into per-section 已离线 in 置顶 and custom/recent groups, omit numeric counts, and restore exact order on reconnect', () => {
  const local = makeLocalTarget()
  const yijieProvider = formatMeshProviderId('node_yijie', 'codex-local')
  const mbpProvider = formatMeshProviderId('node_mbp14', 'codex-local')

  const pinnedLocal1 = makeSession({
    remoteSessionId: 'p-local-1',
    title: 'Pinned Local Alpha',
    updatedAt: '2026-12-30T10:03:00Z',
  })
  const pinnedOffline = makeSession({
    providerId: yijieProvider,
    remoteSessionId: 'p-offline-yijie',
    title: 'Pinned Yijie Offline',
    hostId: 'node_yijie',
    updatedAt: '2026-12-30T10:02:00Z',
  })
  const pinnedLocal2 = makeSession({
    remoteSessionId: 'p-local-2',
    title: 'Pinned Local Beta',
    updatedAt: '2026-12-30T10:01:00Z',
  })

  const groupLocal = makeSession({
    remoteSessionId: 'g-local-1',
    title: 'Group Local Task',
    updatedAt: '2026-12-30T09:05:00Z',
  })
  const groupOffline = makeSession({
    providerId: mbpProvider,
    remoteSessionId: 'g-offline-mbp',
    title: 'Group MBP Offline',
    hostId: 'node_mbp14',
    updatedAt: '2026-12-30T09:04:00Z',
  })

  const recentOnline = makeSession({
    remoteSessionId: 'r-local-1',
    title: 'Recent Local Task',
    updatedAt: '2026-12-30T08:05:00Z',
  })
  const recentOffline = makeSession({
    providerId: yijieProvider,
    remoteSessionId: 'r-offline-yijie',
    title: 'Recent Yijie Offline',
    hostId: 'node_yijie',
    updatedAt: '2026-12-30T08:04:00Z',
  })

  let org = emptyOrganizationState()
  const created = createGroup(org, 'Mesh 集群', () => 'grp-mesh')
  org = created.state
  const meshGroupId = created.group.id
  org = toggleSessionPin(org, pinnedLocal2.ref, false)
  org = toggleSessionPin(org, pinnedOffline.ref, false)
  org = toggleSessionPin(org, pinnedLocal1.ref, false)
  org = setSessionGroup(org, groupLocal.ref, meshGroupId)
  org = setSessionGroup(org, groupOffline.ref, meshGroupId)
  const orgSnapshotBefore = JSON.stringify(org)

  const sessions = [pinnedLocal1, pinnedOffline, pinnedLocal2, groupLocal, groupOffline, recentOnline, recentOffline]
  const offlineRegistry = makeExternalMeshFilterRegistry([
    { nodeId: 'node_yijie', displayName: 'yijie-mac', statusTone: 'offline' },
    { nodeId: 'node_mbp14', displayName: 'mbp14', statusTone: 'offline' },
  ])

  const offlineHtml = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      baseListProps({
        t: tZh,
        sessions,
        models: [local.model],
        runtimeTargets: [local],
        org,
        sidebarFilterRegistry: offlineRegistry,
      }),
    ),
  )

  // Every section with offline items renders a collapsed 已离线 subgroup with host:nodes icon and NO numeric count.
  const pinnedOfflineId = offlineSubgroupSectionId(PINNED_SECTION_ID)
  const customOfflineId = offlineSubgroupSectionId(customGroupSectionId(meshGroupId))
  const recentOfflineId = offlineSubgroupSectionId(CUSTOM_UNGROUPED_SECTION_ID)
  assert.ok(offlineHtml.includes(`data-offline-subgroup="${pinnedOfflineId}"`))
  assert.ok(offlineHtml.includes(`data-offline-subgroup="${customOfflineId}"`))
  assert.ok(offlineHtml.includes(`data-offline-subgroup="${recentOfflineId}"`))
  assert.ok(offlineHtml.includes('data-icon="host:nodes"'))
  assert.match(offlineHtml, /<span class="cx-offline-subgroup-title">已离线<\/span>/)
  assert.equal(/已离线\s*\(?\d+\)?/.test(offlineHtml), false, 'must not render numeric item count beside 已离线 label')

  // Online sessions stay visible while offline sessions are collapsed by default.
  assert.match(offlineHtml, /Pinned Local Alpha/)
  assert.match(offlineHtml, /Pinned Local Beta/)
  assert.match(offlineHtml, /Group Local Task/)
  assert.match(offlineHtml, /Recent Local Task/)
  assert.equal(offlineHtml.includes('Pinned Yijie Offline'), false)
  assert.equal(offlineHtml.includes('Group MBP Offline'), false)
  assert.equal(offlineHtml.includes('Recent Yijie Offline'), false)

  // English locale renders clean "Offline" label with zero raw keys.
  const offlineEnHtml = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      baseListProps({
        t: tEn,
        sessions,
        models: [local.model],
        runtimeTargets: [local],
        org,
        sidebarFilterRegistry: offlineRegistry,
      }),
    ),
  )
  assert.match(offlineEnHtml, /<span class="cx-offline-subgroup-title">Offline<\/span>/)
  assert.equal(offlineEnHtml.includes('[['), false)

  // Zero mutation of org state!
  assert.equal(JSON.stringify(org), orgSnapshotBefore)

  // Peer reconnect: yijie-mac comes back online -> Pinned Yijie Offline returns to exact position between Alpha & Beta!
  const reconnectedRegistry = makeExternalMeshFilterRegistry([
    { nodeId: 'node_yijie', displayName: 'yijie-mac', statusTone: 'online' },
    { nodeId: 'node_mbp14', displayName: 'mbp14', statusTone: 'offline' },
  ])
  const reconnectedHtml = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      baseListProps({
        t: tZh,
        sessions,
        models: [local.model],
        runtimeTargets: [local],
        org,
        sidebarFilterRegistry: reconnectedRegistry,
      }),
    ),
  )
  assert.equal(reconnectedHtml.includes(`data-offline-subgroup="${pinnedOfflineId}"`), false)
  assert.equal(reconnectedHtml.includes(`data-offline-subgroup="${recentOfflineId}"`), false)
  // mbp14 is still offline so custom group still has its 已离线 subgroup.
  assert.ok(reconnectedHtml.includes(`data-offline-subgroup="${customOfflineId}"`))
  const idxAlpha = reconnectedHtml.indexOf('Pinned Local Alpha')
  const idxYijie = reconnectedHtml.indexOf('Pinned Yijie Offline')
  const idxBeta = reconnectedHtml.indexOf('Pinned Local Beta')
  assert.ok(
    idxAlpha >= 0 && idxYijie > idxAlpha && idxBeta > idxYijie,
    'reconnected session must restore exact original order',
  )
})

test('active selected session and active search query auto-expand matching 已离线 subgroup; autoCollapseOffline: false renders flat list', () => {
  const local = makeLocalTarget()
  const yijieTarget = makeMeshTarget({
    nodeId: 'node_yijie',
    displayName: 'yijie-mac',
    status: 'offline',
    available: false,
  })
  const mbpTarget = makeMeshTarget({
    nodeId: 'node_mbp14',
    displayName: 'mbp14',
    status: 'offline',
    available: false,
  })

  const pinnedOffline = makeSession({
    providerId: yijieTarget.model.ref.providerId,
    remoteSessionId: 'p-off-1',
    title: 'Pinned Offline Target',
    hostId: 'node_yijie',
  })
  const recentOffline = makeSession({
    providerId: mbpTarget.model.ref.providerId,
    remoteSessionId: 'r-off-1',
    title: 'Recent Offline Deploy',
    hostId: 'node_mbp14',
  })
  const recentLocal = makeSession({
    remoteSessionId: 'r-local-1',
    title: 'Recent Local Work',
  })

  let org = emptyOrganizationState()
  org = toggleSessionPin(org, pinnedOffline.ref, false)
  const sessions = [pinnedOffline, recentOffline, recentLocal]
  const targets = [local, yijieTarget, mbpTarget]

  // 1. Selected session inside 置顶's 已离线 auto-expands 置顶's subgroup while 最近's stays collapsed.
  const selectedHtml = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      baseListProps({
        sessions,
        models: targets.map(t => t.model),
        runtimeTargets: targets,
        org,
        selected: pinnedOffline.ref,
      }),
    ),
  )
  const pinnedOffId = offlineSubgroupSectionId(PINNED_SECTION_ID)
  const recentOffId = offlineSubgroupSectionId(CUSTOM_UNGROUPED_SECTION_ID)
  assert.match(
    selectedHtml,
    new RegExp(
      `data-offline-subgroup="${pinnedOffId}"[^>]*data-offline-collapsed="false"[^>]*data-offline-auto-expanded="true"`,
    ),
  )
  assert.match(
    selectedHtml,
    new RegExp(`data-offline-subgroup="${recentOffId}"[^>]*data-offline-collapsed="true"`),
  )
  assert.match(selectedHtml, /Pinned Offline Target/)
  assert.equal(selectedHtml.includes('Recent Offline Deploy'), false)

  // Section containing ONLY offline items must NOT render the empty-group drop hint.
  assert.equal(selectedHtml.includes('cx-group-empty-drop'), false)

  // 2. Active search query matching an offline session auto-expands its 已离线 subgroup.
  const searchHtml = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      baseListProps({
        sessions,
        models: targets.map(t => t.model),
        runtimeTargets: targets,
        org,
        filter: 'Deploy',
      }),
    ),
  )
  assert.match(
    searchHtml,
    new RegExp(
      `data-offline-subgroup="${recentOffId}"[^>]*data-offline-collapsed="false"[^>]*data-offline-auto-expanded="true"`,
    ),
  )
  assert.match(searchHtml, /Recent Offline Deploy/)

  // 3. Toggling autoCollapseOffline: false renders flat list with zero 已离线 subgroups.
  const flatHtml = renderToStaticMarkup(
    React.createElement(
      ConversationList,
      baseListProps({
        sessions,
        models: targets.map(t => t.model),
        runtimeTargets: targets,
        org,
        autoCollapseOffline: false,
      }),
    ),
  )
  assert.equal(flatHtml.includes('data-offline-subgroup='), false)
  assert.match(flatHtml, /Pinned Offline Target/)
  assert.match(flatHtml, /Recent Offline Deploy/)
  assert.match(flatHtml, /Recent Local Work/)
})

test('resolveSectionDisplaySlice keeps online items uncapped by offline peers and adjusts expectedCount cleanly', () => {
  const local = makeLocalTarget()
  const offTarget = makeMeshTarget({ nodeId: 'node_off', displayName: 'off-box', status: 'offline', available: false })
  const offlineSessions = Array.from({ length: 6 }, (_, i) =>
    makeSession({
      providerId: offTarget.model.ref.providerId,
      remoteSessionId: `off-${i}`,
      title: `Offline ${i}`,
      hostId: 'node_off',
    }))
  const onlineSessions = Array.from({ length: 4 }, (_, i) =>
    makeSession({
      remoteSessionId: `on-${i}`,
      title: `Online ${i}`,
    }))
  const section = {
    id: CUSTOM_UNGROUPED_SECTION_ID,
    kind: 'ungrouped',
    label: '最近',
    collapsed: false,
    items: [...offlineSessions, ...onlineSessions],
    expectedCount: 10,
    emptyDroppable: true,
  }
  const catalog = buildMeshNodeCatalog({ targets: [local, offTarget], sessions: section.items })
  const slice = resolveSectionDisplaySlice({
    section,
    meshCatalog: catalog,
    autoCollapseOffline: true,
    expandedLimits: {},
    hasMore: false,
    searchActive: false,
    sidebarFiltersActive: false,
  })
  assert.equal(slice.onlineSlice.visible.length, 4)
  assert.equal(slice.offlineItems.length, 6)
  assert.equal(
    slice.onlineSlice.showExpandMore,
    false,
    'adjusted expectedCount (10 - 6 = 4) must not show spurious Expand More',
  )

  // Manual expansion map helper works per section independently.
  const collapsedByDefault = isOfflineSubgroupCollapsed({
    sectionId: section.id,
    offlineItems: slice.offlineItems,
    searchActive: false,
    expandedMap: {},
  })
  assert.deepEqual(collapsedByDefault, { collapsed: true, autoExpanded: false })

  const manuallyExpanded = isOfflineSubgroupCollapsed({
    sectionId: section.id,
    offlineItems: slice.offlineItems,
    searchActive: false,
    expandedMap: { [offlineSubgroupSectionId(section.id)]: true },
  })
  assert.deepEqual(manuallyExpanded, { collapsed: false, autoExpanded: false })

  const selectedExpanded = isOfflineSubgroupCollapsed({
    sectionId: section.id,
    offlineItems: slice.offlineItems,
    selectedKey: key(offlineSessions[2].ref),
    searchActive: false,
    expandedMap: {},
  })
  assert.deepEqual(selectedExpanded, { collapsed: false, autoExpanded: true })
})
