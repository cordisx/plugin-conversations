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
const { meshStrings } = await import('../src/locales-mesh.ts')
const {
  buildMeshNodeCatalog,
  DEFAULT_MESH_NODE_FILTER,
  filterSessionsByMeshNode,
  formatMeshPeerTooltip,
  formatMeshProviderId,
  isMeshNodeFilterActive,
  isMeshProviderId,
  normalizeMeshNodeFilter,
  parseMeshProviderId,
  resolveChatSessionMeshPeer,
  resolveSessionMeshPeer,
} = await import('../src/mesh-peer-meta.ts')
const {
  collectLocalWorkspaces,
  isLocalRuntimeTarget,
  pickInitialLocalCwd,
} = await import('../src/runtime-targets.ts')
const { MeshCreateNodePicker, MeshNodeBadge, MeshNodeFilterBar } = await import('../src/mesh-peer-ui.tsx')
const { ConversationCard } = await import('../src/conversation-card.tsx')
const { ConversationList } = await import('../src/conversation-list.tsx')
const { ChatHeader } = await import('../src/chat-header.tsx')
const { buildChatHistoryNotices } = await import('../src/chat-history-error.tsx')
const { computeChatComposerGuards } = await import('../src/chat-composer-controls.tsx')
const { CreateComposer, modelSelectionKey } = await import('../src/create-composer.tsx')
const { resolveCreateHydrationDefaults } = await import('../src/overview-create-pane.tsx')
const { emptyOrganizationState } = await import('../src/organization.ts')
const { defaults: defaultCreateChoices } = await import('../src/create-settings.tsx')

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

function makeSshTarget(modelId = 'gpt-5.4') {
  return {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex SSH',
    serviceId: 'ssh-codex-abc123',
    serviceLabel: 'dev-ssh',
    workspace: { kind: 'ssh', cwd: '/srv/ssh-project' },
    model: {
      hostId: 'ssh-codex-abc123',
      ref: { providerId: 'ssh-codex-abc123', modelId },
      label: modelId,
    },
  }
}

function makeMeshTarget({
  nodeId,
  remoteProviderId = 'claude-code-local',
  modelId = 'claude-sonnet-4-5',
  runtimeId = 'claude-code',
  runtimeLabel = 'Claude Code',
  displayName,
  groups = [],
  status = 'online',
  available = status !== 'offline',
  lastSeenAt,
}) {
  const providerId = formatMeshProviderId(nodeId, remoteProviderId)
  return {
    runtimeId,
    runtimeLabel,
    serviceId: providerId,
    serviceLabel: displayName ?? nodeId,
    mesh: {
      nodeId,
      ...(displayName ? { displayName } : {}),
      groups,
      status,
      available,
      ...(lastSeenAt ? { lastSeenAt } : {}),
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
  remoteSessionId = 'sess-1',
  title = 'Local task',
  modelId = 'gpt-5.4',
  hostId = 'codex-local',
  cwd = '/Users/dev/project',
  extra = {},
}) {
  return {
    ref: { providerId, remoteSessionId },
    title,
    state: 'active',
    model: { providerId, modelId },
    hostId,
    cwd,
    updatedAt: '2026-12-13T10:00:00Z',
    ...extra,
  }
}

const dummyFilesController = {
  files: [],
  stagedAttachments: [],
  readyStagedAttachments: [],
  reading: false,
  stagedUploading: false,
  rejections: [],
  disabledPasteNames: [],
  pasteRejectionBlocked: false,
  capability: { canSelectText: false, acceptAttr: '', unavailableReason: 'host' },
  sendEvaluation: { allowed: true },
  steerEvaluation: { allowed: true },
  inputRef: { current: null },
  openFilePicker: () => {},
  handleFileInputChange: () => {},
  handlePaste: () => {},
  removeFile: () => {},
  dismissNotices: () => {},
}

test('parseMeshProviderId handles canonical mesh IDs and rejects local, SSH, and malformed IDs', () => {
  assert.deepEqual(parseMeshProviderId('mesh:node_dev01:claude-code-local'), {
    nodeId: 'node_dev01',
    remoteProviderId: 'claude-code-local',
  })
  assert.deepEqual(parseMeshProviderId('mesh:prod-bot-01:custom:nested:provider'), {
    nodeId: 'prod-bot-01',
    remoteProviderId: 'custom:nested:provider',
  })
  assert.equal(isMeshProviderId('mesh:node_dev01:codex-local'), true)
  assert.equal(isMeshProviderId('openai'), false)
  assert.equal(isMeshProviderId('ssh-codex-123456'), false)
  assert.equal(parseMeshProviderId('mesh:'), undefined)
  assert.equal(parseMeshProviderId('mesh::codex'), undefined)
  assert.equal(parseMeshProviderId('mesh:node_only:'), undefined)
  assert.equal(parseMeshProviderId('mesh:node with space:codex'), undefined)
  assert.equal(parseMeshProviderId(undefined), undefined)
})

test('runtime-targets excludes mesh peer targets and sessions from local workspace discovery while preserving SSH', () => {
  const local = makeLocalTarget()
  const ssh = makeSshTarget()
  const meshPeer = makeMeshTarget({ nodeId: 'dev-linux-01', displayName: 'dev-linux-01' })

  assert.equal(isLocalRuntimeTarget(local), true)
  assert.equal(isLocalRuntimeTarget(ssh), false)
  assert.equal(isLocalRuntimeTarget(meshPeer), false)

  const sessions = [
    makeSession({
      providerId: meshPeer.model.ref.providerId,
      remoteSessionId: 'mesh-sess-1',
      hostId: 'dev-linux-01',
      cwd: '/srv/remote-mesh-repo',
    }),
    makeSession({
      providerId: 'openai',
      remoteSessionId: 'local-sess-1',
      hostId: 'codex-local',
      cwd: '/Users/local/app',
    }),
  ]
  const targets = [local, ssh, meshPeer]

  assert.deepEqual(collectLocalWorkspaces(sessions, targets), ['/Users/local/app'])
  assert.equal(pickInitialLocalCwd(sessions, sessions[0].ref, targets), '/Users/local/app')
})

test('single-node mode renders zero Mesh badges, zero sidebar filter, and zero create node picker', () => {
  const local = makeLocalTarget()
  const ssh = makeSshTarget()
  const localSession = makeSession({ remoteSessionId: 'local-1', title: 'Local Work' })
  const catalog = buildMeshNodeCatalog({
    targets: [local, ssh],
    models: [local.model, ssh.model],
    sessions: [localSession],
  })

  assert.equal(catalog.hasMeshPeers, false)
  assert.deepEqual(catalog.peers, [])
  assert.equal(resolveSessionMeshPeer(localSession, catalog), undefined)

  const listHtml = renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: tZh,
      sessions: [localSession],
      models: [local.model, ssh.model],
      runtimeTargets: [local, ssh],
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
    }),
  )
  assert.equal(listHtml.includes('data-mesh-filter-bar'), false)
  assert.equal(listHtml.includes('data-mesh-badge'), false)

  const createHtml = renderToStaticMarkup(
    React.createElement(CreateComposer, {
      t: tZh,
      models: [local.model, ssh.model],
      sessions: [localSession],
      runtimeTargets: [local, ssh],
      providerFilter: 'openai',
      setProviderFilter: () => {},
      chosen: modelSelectionKey(local.model),
      setChosen: () => {},
      selectedModel: local.model,
      choices: defaultCreateChoices,
      setChoices: () => {},
      cwd: '/Users/local/app',
      setCwd: () => {},
      draft: { text: '', note: '' },
      onDraftChange: () => {},
      filesController: dummyFilesController,
      busy: false,
      pending: false,
      canCreateAndSend: true,
      onSend: () => {},
    }),
  )
  assert.equal(createHtml.includes('data-mesh-create-node-trigger'), false)
})

test('multi-node catalog, node badges, sidebar filtering, and offline card dimming render cleanly', () => {
  const local = makeLocalTarget()
  const devPeer = makeMeshTarget({
    nodeId: 'node_dev_01',
    displayName: 'dev-linux-01',
    groups: ['dev', 'linux'],
    status: 'online',
  })
  const prodPeer = makeMeshTarget({
    nodeId: 'node_prod_01',
    displayName: 'prod-bot-01',
    groups: ['prod'],
    status: 'offline',
    available: false,
    lastSeenAt: '4m ago',
  })

  const localSession = makeSession({ remoteSessionId: 's-local', title: 'Local Chat' })
  const devSession = makeSession({
    providerId: devPeer.model.ref.providerId,
    remoteSessionId: 's-dev',
    title: 'DevBox Build',
    hostId: 'node_dev_01',
    modelId: 'claude-sonnet-4-5',
  })
  const prodSession = makeSession({
    providerId: prodPeer.model.ref.providerId,
    remoteSessionId: 's-prod',
    title: 'Prod Alert Triage',
    hostId: 'node_prod_01',
    modelId: 'claude-sonnet-4-5',
  })

  const sessions = [localSession, devSession, prodSession]
  const targets = [local, devPeer, prodPeer]
  const catalog = buildMeshNodeCatalog({ targets, sessions })

  assert.equal(catalog.hasMeshPeers, true)
  assert.deepEqual(catalog.peers.map(p => p.nodeId), ['node_dev_01', 'node_prod_01'])
  assert.deepEqual(catalog.groups, ['dev', 'linux', 'prod'])
  assert.equal(catalog.byNodeId.get('node_dev_01')?.available, true)
  assert.equal(catalog.byNodeId.get('node_prod_01')?.available, false)

  // Node & group filtering
  assert.equal(isMeshNodeFilterActive(DEFAULT_MESH_NODE_FILTER, catalog), false)
  assert.deepEqual(
    filterSessionsByMeshNode(sessions, { kind: 'local' }, catalog).map(s => s.ref.remoteSessionId),
    ['s-local'],
  )
  assert.deepEqual(
    filterSessionsByMeshNode(sessions, { kind: 'node', nodeId: 'node_dev_01' }, catalog).map(s =>
      s.ref.remoteSessionId
    ),
    ['s-dev'],
  )
  assert.deepEqual(
    filterSessionsByMeshNode(sessions, { kind: 'group', group: 'prod' }, catalog).map(s => s.ref.remoteSessionId),
    ['s-prod'],
  )
  assert.deepEqual(
    normalizeMeshNodeFilter({ kind: 'node', nodeId: 'node_gone' }, catalog),
    DEFAULT_MESH_NODE_FILTER,
  )

  // ConversationCard renders online & dimmed offline badges
  const offlineCardHtml = renderToStaticMarkup(
    React.createElement(ConversationCard, {
      t: tZh,
      session: prodSession,
      sectionId: 'ungrouped',
      cardIndex: 0,
      meshPeer: catalog.byNodeId.get('node_prod_01'),
      isSelected: false,
      isPinned: false,
      tags: [],
      isSwipedOpen: false,
      isMenuOpen: false,
      isDraggingSource: false,
      dropIndicator: null,
      canTaskControl: false,
      canDrag: false,
      canMoveUp: false,
      canMoveDown: false,
      busy: false,
      onSelect: () => {},
      onTogglePin: () => {},
      onArchiveOrRestore: () => {},
      onSwipeOpenChange: () => {},
      onOpenMenu: () => {},
      onStartDrag: () => {},
      onMoveDelta: () => {},
    }),
  )
  assert.match(offlineCardHtml, /data-mesh-node="node_prod_01"/)
  assert.match(offlineCardHtml, /data-mesh-offline="true"/)
  assert.match(offlineCardHtml, /prod-bot-01/)
  assert.match(offlineCardHtml, /离线/)

  // ConversationList routes mesh filtering through the extensible sidebar filter tray (no hardcoded MeshNodeFilterBar above New Chat)
  const filteredListHtml = renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: tZh,
      sessions,
      models: targets.map(x => x.model),
      runtimeTargets: targets,
      org: emptyOrganizationState(),
      creating: false,
      filter: '',
      searchOpen: true,
      defaultFilterTrayOpen: false,
      meshNodeFilter: { kind: 'node', nodeId: 'node_dev_01' },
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
    }),
  )
  assert.equal(filteredListHtml.includes('data-mesh-filter-bar="true"'), false)
  assert.match(filteredListHtml, /data-sidebar-filter-toggle="true"/)
  assert.match(filteredListHtml, /data-sidebar-active-filters="true"/)
  assert.match(filteredListHtml, /data-active-filter-id="mesh:device"/)
  assert.match(filteredListHtml, /DevBox Build/)
  assert.equal(filteredListHtml.includes('Local Chat'), false)
  assert.equal(filteredListHtml.includes('Prod Alert Triage'), false)

  // ChatHeader renders header node badge
  const headerHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t: tEn,
      platform: {},
      target: devSession.ref,
      chat: { ...devSession, turns: [] },
      meshPeer: catalog.byNodeId.get('node_dev_01'),
      supportedCapabilities: [],
      creationUnverified: false,
      hasOutstanding: false,
      busy: false,
      feedback: '',
      work: async () => {},
      read: async () => ({ ...devSession, turns: [] }),
      live: () => true,
      onFeedback: () => {},
      onError: () => {},
    }),
  )
  assert.match(headerHtml, /data-mesh-badge="true"/)
  assert.match(headerHtml, /data-variant="header"/)
  assert.match(headerHtml, /dev-linux-01/)
  assert.match(headerHtml, /Online/)

  // Tooltip contains nodeId, groups, status, lastSeenAt
  const prodTooltipEn = formatMeshPeerTooltip(catalog.byNodeId.get('node_prod_01'), tEn)
  assert.match(prodTooltipEn, /prod-bot-01/)
  assert.match(prodTooltipEn, /Offline/)
  assert.match(prodTooltipEn, /node_prod_01/)
  assert.match(prodTooltipEn, /prod/)
  assert.match(prodTooltipEn, /4m ago/)
})

test('cross-node new-session picker renders online peers selectable, disables offline peers, and hydrates online default', () => {
  const local = makeLocalTarget()
  const devPeer = makeMeshTarget({
    nodeId: 'node_dev_01',
    displayName: 'dev-linux-01',
    status: 'online',
  })
  const offlinePeer = makeMeshTarget({
    nodeId: 'node_off_01',
    displayName: 'sleepy-box',
    status: 'offline',
    available: false,
  })
  const targets = [offlinePeer, local, devPeer]
  const catalog = buildMeshNodeCatalog({ targets })

  // Hydration skips offline peer even if it appears first in targets
  const hydrated = resolveCreateHydrationDefaults({
    cwd: '',
    chosen: '',
    sessions: [],
    models: targets.map(t => t.model),
    runtimeTargets: targets,
  })
  assert.equal(hydrated.providerId, 'openai')

  // Open MeshCreateNodePicker renders local + online peer enabled, offline peer disabled
  const pickerHtml = renderToStaticMarkup(
    React.createElement(MeshCreateNodePicker, {
      t: tZh,
      catalog,
      activeNodeId: 'local',
      hasLocalTargets: true,
      open: true,
      onOpenChange: () => {},
      onSelectLocal: () => {},
      onSelectPeer: () => {},
      busy: false,
    }),
  )
  assert.match(pickerHtml, /data-mesh-create-option="local"/)
  assert.match(pickerHtml, /data-mesh-create-option="node_dev_01"/)
  assert.match(
    pickerHtml,
    /disabled=""[^>]*data-mesh-create-option="node_off_01"|data-mesh-create-option="node_off_01"[^>]*disabled=""/,
  )
  assert.match(pickerHtml, /离线/)

  // CreateComposer renders node trigger and disables send if selected target is offline
  const createOfflineHtml = renderToStaticMarkup(
    React.createElement(CreateComposer, {
      t: tZh,
      models: targets.map(t => t.model),
      sessions: [],
      runtimeTargets: targets,
      providerFilter: offlinePeer.model.ref.providerId,
      setProviderFilter: () => {},
      chosen: modelSelectionKey(offlinePeer.model),
      setChosen: () => {},
      selectedModel: offlinePeer.model,
      choices: defaultCreateChoices,
      setChoices: () => {},
      cwd: '/srv/app',
      setCwd: () => {},
      draft: { text: 'hello remote', note: '' },
      onDraftChange: () => {},
      filesController: dummyFilesController,
      busy: false,
      pending: false,
      canCreateAndSend: true,
      onSend: () => {},
    }),
  )
  // CreateComposer omits standalone target-node dropdown (Mesh peers live in WorkspacePicker rail) and disables send when selected target is offline
  assert.equal(createOfflineHtml.includes('data-mesh-create-node-trigger'), false)
  assert.match(createOfflineHtml, /data-workspace-kind="mesh"[^>]*data-mesh-node="node_off_01"/)
  assert.match(createOfflineHtml, /class="cx-composer-send"[^>]*disabled=""/)
})

test('offline peer chat degradation disables send/steer and shows localized offline history notice without errors', () => {
  const local = makeLocalTarget()
  const offlineSession = makeSession({
    providerId: 'mesh:node_gone_01:codex-local',
    remoteSessionId: 'cached-1',
    title: 'Cached Remote Chat',
    hostId: 'node_gone_01',
    extra: {
      mesh: {
        nodeId: 'node_gone_01',
        displayName: 'dev-linux-01',
        status: 'offline',
        available: false,
      },
    },
  })

  const resolved = resolveChatSessionMeshPeer({
    target: offlineSession.ref,
    chat: offlineSession,
    targets: [local],
    models: [local.model],
    sessions: [offlineSession],
  })
  assert.equal(resolved.offline, true)
  assert.equal(resolved.peer?.displayName, 'dev-linux-01')

  const guards = computeChatComposerGuards({
    draft: { text: 'try to send', note: '' },
    book: undefined,
    chat: { ...offlineSession, turns: [] },
    hasSelectedModel: true,
    quoteCount: 0,
    annotationCount: 0,
    fileRefCount: 0,
    files: dummyFilesController,
    busy: false,
    running: false,
    resumeNeeded: false,
    canControlTasks: true,
    meshPeerOffline: true,
  })
  assert.equal(guards.submitDisabled, true)
  assert.equal(guards.steerDisabled, true)
  assert.equal(guards.canSendMcpDirect, false)

  const noticesZh = buildChatHistoryNotices({
    t: tZh,
    error: '',
    meshPeerOffline: true,
    meshPeerName: 'dev-linux-01',
  })
  assert.equal(noticesZh.length, 1)
  assert.equal(noticesZh[0].id, 'mesh-peer-offline')
  assert.equal(noticesZh[0].tone, 'warning')
  assert.match(noticesZh[0].message, /节点 dev-linux-01 当前离线/)

  const noticesEn = buildChatHistoryNotices({
    t: tEn,
    error: '',
    meshPeerOffline: true,
    meshPeerName: 'dev-linux-01',
  })
  assert.match(noticesEn[0].message, /Node dev-linux-01 is currently offline/)
})

test('resolveChatSessionMeshPeer uses live externalPeers to avoid false offline when targets omit the node', () => {
  const local = makeLocalTarget()
  const remoteSession = makeSession({
    providerId: formatMeshProviderId('node_53f07b696f503486ae61ac0d', 'agy-local'),
    remoteSessionId: 'b4c14178-753a-4226-aa6a-95191bf41223',
    modelId: 'gemini',
    title: 'Analyzing Codex Thread Content',
  })

  // Without externalPeers and only local catalog targets, the node falls back to offline + truncated ID.
  const withoutExternal = resolveChatSessionMeshPeer({
    target: remoteSession.ref,
    chat: remoteSession,
    targets: [local],
    models: [local.model],
    sessions: [remoteSession],
  })
  assert.equal(withoutExternal.offline, true)
  assert.equal(withoutExternal.peer?.displayName, 'node_53f07b696')

  // With live online externalPeers from mesh:device / /api/mesh/status, it resolves real name and online state.
  const withOnlineExternal = resolveChatSessionMeshPeer({
    target: remoteSession.ref,
    chat: remoteSession,
    targets: [local],
    models: [local.model],
    sessions: [remoteSession],
    externalPeers: [{
      nodeId: 'node_53f07b696f503486ae61ac0d',
      displayName: 'yijie-mac',
      status: 'online',
      available: true,
    }],
  })
  assert.equal(withOnlineExternal.offline, false)
  assert.equal(withOnlineExternal.peer?.displayName, 'yijie-mac')
  assert.equal(withOnlineExternal.peer?.status, 'online')
  assert.equal(withOnlineExternal.peer?.available, true)

  // With live offline externalPeers, it stays offline while keeping the real display name.
  const withOfflineExternal = resolveChatSessionMeshPeer({
    target: remoteSession.ref,
    chat: remoteSession,
    targets: [local],
    models: [local.model],
    sessions: [remoteSession],
    externalPeers: [{
      nodeId: 'node_53f07b696f503486ae61ac0d',
      displayName: 'yijie-mac',
      status: 'offline',
      available: false,
    }],
  })
  assert.equal(withOfflineExternal.offline, true)
  assert.equal(withOfflineExternal.peer?.displayName, 'yijie-mac')
  assert.equal(withOfflineExternal.peer?.status, 'offline')
  assert.equal(withOfflineExternal.peer?.available, false)
})

test('MeshNodeFilterBar and MeshNodeBadge render cleanly with zero raw [[...]] locale keys in zh-CN and en', () => {
  for (const key of Object.keys(meshStrings)) {
    assert.equal(typeof zhDict[key], 'string', `missing zh-CN key: ${key}`)
    assert.equal(typeof enDict[key], 'string', `missing en key: ${key}`)
    assert.equal(zhDict[key].includes('[['), false)
    assert.equal(enDict[key].includes('[['), false)
  }

  const peer = {
    nodeId: 'node_mac_01',
    displayName: 'mac-local',
    groups: ['mac'],
    status: 'online',
    available: true,
  }
  const badgeHtml = renderToStaticMarkup(React.createElement(MeshNodeBadge, { t: tZh, peer }))
  assert.equal(badgeHtml.includes('[['), false)
  const filterHtml = renderToStaticMarkup(
    React.createElement(MeshNodeFilterBar, {
      t: tEn,
      catalog: {
        hasMeshPeers: true,
        peers: [peer],
        byNodeId: new Map([[peer.nodeId, peer]]),
        groups: ['mac'],
      },
      filter: DEFAULT_MESH_NODE_FILTER,
      onChange: () => {},
    }),
  )
  assert.equal(filterHtml.includes('[['), false)
})
