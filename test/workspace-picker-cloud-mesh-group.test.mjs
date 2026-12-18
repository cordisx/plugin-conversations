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
export const MarkdownEditor = ({ value, onValueChange, embedded: _e, inlineReplacements: _ir, onInlineReplacementHover: _ih, onInlineReplacementClick: _ic, onInlineReplacementRemove: _irm, onSelectionChange: _sc, ...props }) => React.createElement('textarea', { ...props, value, onChange: e => onValueChange?.(e.target.value) })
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
  registerConversationSidebarFilter,
  unregisterConversationSidebarFilter,
} = await import('../src/conversation-sidebar-filter-contract.ts')
const { CreateComposer, modelSelectionKey } = await import('../src/create-composer.tsx')
const { defaults: defaultCreateChoices } = await import('../src/create-settings.tsx')
const {
  fetchLiveMeshStatusPeers,
  mergeExternalMeshPeerHints,
  parseMeshStatusPeers,
  resetLiveMeshStatusPeersForTests,
} = await import('../src/mesh-live-peers.ts')
const { buildMeshNodeCatalog, formatMeshProviderId } = await import('../src/mesh-peer-meta.ts')
const { workspaceGitMetaKey } = await import('../src/workspace-git-client.ts')
const {
  filterWorkspacePickerItems,
  WORKSPACE_CATEGORY_TABS,
} = await import('../src/workspace-picker-model.ts')
const { WorkspacePicker } = await import('../src/workspace-picker.tsx')

function makeT(lang = 0) {
  const dict = messages(lang)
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

const tZh = makeT(0)

const PEERS = [
  { nodeId: 'node_erjie', displayName: '二介', groups: ['dev'], status: 'online', available: true },
  { nodeId: 'node_gear', displayName: 'gear-dev', groups: ['dev'], status: 'online', available: true },
  { nodeId: 'node_sanjie', displayName: '三介', groups: ['dev'], status: 'online', available: true },
  { nodeId: 'node_miniapp_gear', displayName: 'miniapp-gear', groups: ['dev'], status: 'offline', available: false },
]

const CLOUD_OPTIONS = [
  {
    id: 'cloud-1',
    hostId: 'cloud-us-1',
    name: 'codex-cloud-box',
    environment: 'US West',
    cwd: '/workspace/codex-cloud-box',
    runtimeId: 'codex-cloud',
    runtimeLabel: 'Codex Cloud',
    serviceLabels: ['US West'],
    connected: true,
  },
]

const MESH_WORKSPACES = {
  node_erjie: ['/home/erjie/miniapp-mono', '/home/erjie/api-gateway'],
  node_gear: ['/home/gear/miniapp-mono'],
  node_sanjie: [],
  node_miniapp_gear: [],
}

test('Cloud tab groups ALL 4 connected Mesh devices, preserves git-origin flyout + auto-clone + non-Mesh cloud section, and keeps strictly 3 rail icons', () => {
  assert.deepEqual(WORKSPACE_CATEGORY_TABS, ['local', 'ssh', 'cloud'])

  const gitMetaByKey = new Map([
    [
      workspaceGitMetaKey('/Users/dev/miniapp-mono'),
      {
        cwd: '/Users/dev/miniapp-mono',
        isGitRepo: true,
        originUrl: 'git@code.byted.org:fe/miniapp-mono.git',
        gitOriginKey: 'code.byted.org/fe/miniapp-mono',
        branch: 'main',
        exists: true,
      },
    ],
    [
      workspaceGitMetaKey('/home/erjie/miniapp-mono', 'node_erjie'),
      {
        cwd: '/home/erjie/miniapp-mono',
        isGitRepo: true,
        originUrl: 'git@code.byted.org:fe/miniapp-mono.git',
        gitOriginKey: 'code.byted.org/fe/miniapp-mono',
        branch: 'release/v2',
        exists: true,
      },
    ],
    [
      workspaceGitMetaKey('/home/gear/miniapp-mono', 'node_gear'),
      {
        cwd: '/home/gear/miniapp-mono',
        isGitRepo: true,
        originUrl: 'git@code.byted.org:fe/miniapp-mono.git',
        gitOriginKey: 'code.byted.org/fe/miniapp-mono',
        branch: 'feat/gear',
        exists: true,
      },
    ],
  ])

  const pickerHtml = renderToStaticMarkup(
    React.createElement(WorkspacePicker, {
      t: tZh,
      open: true,
      busy: false,
      cwd: '/Users/dev/miniapp-mono',
      workspace: { kind: 'mesh', nodeId: 'node_erjie', cwd: '/home/erjie/miniapp-mono', editable: true, valid: true },
      canUseLocalWorkspace: true,
      cloudOptions: CLOUD_OPTIONS,
      localDirectoryOptions: ['/Users/dev/miniapp-mono'],
      pairedSshOptions: [],
      meshPeers: PEERS,
      activeMeshPeer: PEERS[0],
      meshWorkspacesByNode: MESH_WORKSPACES,
      gitMetaByKey,
      workspaceBtnRef: { current: null },
      onOpenWorkspacePicker() {},
      onClose() {},
      onClearWorkspace() {},
      onSelectLocalDirectory() {},
      onSelectPairedSshOption() {},
      onSelectMeshWorkspace() {},
      onSwitchRemoteToLocal() {},
    }),
  )

  // Left rail strictly has 3 category icons (local, ssh, cloud) — zero 4th icon, zero divider, zero dot!
  assert.equal((pickerHtml.match(/class="cx-workspace-rail-tab"/gu) ?? []).length, 3)
  assert.doesNotMatch(pickerHtml, /cx-workspace-rail-divider|cx-workspace-rail-dot|data-category="mesh:/u)
  assert.match(pickerHtml, /aria-selected="false"[^>]*aria-label="本地"[^>]*data-category="local"/u)
  assert.match(pickerHtml, /aria-selected="false"[^>]*aria-label="SSH"[^>]*data-category="ssh"/u)
  assert.match(pickerHtml, /aria-selected="true"[^>]*aria-label="云端"[^>]*data-category="cloud"/u)

  // All 4 connected Mesh devices appear as device groups inside 云端.
  assert.match(pickerHtml, /data-mesh-device-group="node_erjie"[\s\S]*?二介/u)
  assert.match(pickerHtml, /data-mesh-device-group="node_gear"[\s\S]*?gear-dev/u)
  assert.match(pickerHtml, /data-mesh-device-group="node_sanjie"[\s\S]*?三介/u)
  assert.match(
    pickerHtml,
    /data-mesh-device-group="node_miniapp_gear"[^>]*data-mesh-offline="true"[\s\S]*?miniapp-gear/u,
  )

  // Devices with workspaces show header "无工作项目" quick action; 0-workspace devices show compact "无工作项目" row!
  assert.match(pickerHtml, /class="cx-workspace-device-none-action"[^>]*data-option-id="mesh-none:node_erjie"/u)
  assert.match(pickerHtml, /class="cx-workspace-device-none-action"[^>]*data-option-id="mesh-none:node_gear"/u)
  assert.match(pickerHtml, /cx-workspace-device-none-row"[^>]*data-option-id="mesh-none:node_sanjie"/u)

  // Git-origin merge + right-side variant flyout button (3 checkouts: local + 二介 + gear-dev) AND remote-only switch-to-local action are preserved inside 云端!
  assert.match(
    pickerHtml,
    /data-option-id="mesh:node_erjie:\/home\/erjie\/miniapp-mono"[^>]*data-selected="true"[^>]*data-git-origin="code\.byted\.org\/fe\/miniapp-mono"[^>]*data-variant-count="3"/u,
  )
  assert.match(pickerHtml, /data-workspace-action="variants"/u)
  assert.match(pickerHtml, /data-workspace-action="switch-to-local"/u)

  // Non-Mesh cloud workspace section is preserved inside 云端 too!
  assert.match(pickerHtml, /data-cloud-section="managed"[\s\S]*?云端工作区[\s\S]*?codex-cloud-box/u)
  assert.equal(pickerHtml.includes('[['), false)
})

test('Cloud tab search filters across device names, workspace paths, 0-workspace devices, and custom absolute remote paths', () => {
  const byDevice = filterWorkspacePickerItems({
    query: 'gear',
    category: 'cloud',
    cloudOptions: CLOUD_OPTIONS,
    sshOptions: [],
    localDirectories: ['/Users/dev/miniapp-mono'],
    canUseLocalWorkspace: true,
    meshPeers: PEERS,
    meshWorkspacesByNode: MESH_WORKSPACES,
  })
  assert.deepEqual(
    byDevice.meshDeviceGroups.map(g => g.peer.nodeId),
    ['node_gear', 'node_miniapp_gear'],
  )
  assert.deepEqual(
    byDevice.flatNavigable.map(i => i.id),
    ['mesh-none:node_gear', 'mesh:node_gear:/home/gear/miniapp-mono'],
  )

  const byWorkspace = filterWorkspacePickerItems({
    query: 'api-gateway',
    category: 'cloud',
    cloudOptions: CLOUD_OPTIONS,
    sshOptions: [],
    localDirectories: [],
    canUseLocalWorkspace: true,
    meshPeers: PEERS,
    meshWorkspacesByNode: MESH_WORKSPACES,
  })
  assert.deepEqual(byWorkspace.meshDeviceGroups.map(g => g.peer.nodeId), ['node_erjie'])
  assert.equal(byWorkspace.meshDeviceGroups[0].showNoneAction, false)
  assert.deepEqual(byWorkspace.flatNavigable.map(i => i.id), ['mesh:node_erjie:/home/erjie/api-gateway'])

  const zeroWsSearch = filterWorkspacePickerItems({
    query: '三介',
    category: 'cloud',
    cloudOptions: CLOUD_OPTIONS,
    sshOptions: [],
    localDirectories: [],
    canUseLocalWorkspace: true,
    meshPeers: PEERS,
    meshWorkspacesByNode: MESH_WORKSPACES,
  })
  assert.deepEqual(zeroWsSearch.meshDeviceGroups.map(g => g.peer.nodeId), ['node_sanjie'])
  assert.deepEqual(zeroWsSearch.flatNavigable, [{
    kind: 'mesh-none',
    id: 'mesh-none:node_sanjie',
    nodeId: 'node_sanjie',
  }])

  // Custom absolute remote path prioritizes the active online Mesh peer and excludes offline peers.
  const customAbs = filterWorkspacePickerItems({
    query: '/home/gear/new-service',
    category: 'cloud',
    cloudOptions: [],
    sshOptions: [],
    localDirectories: [],
    canUseLocalWorkspace: true,
    meshPeers: PEERS,
    meshWorkspacesByNode: MESH_WORKSPACES,
    activeLocation: { kind: 'mesh', nodeId: 'node_gear', cwd: '/home/gear/miniapp-mono' },
  })
  assert.deepEqual(
    customAbs.meshDeviceGroups.map(g => g.peer.nodeId),
    ['node_gear', 'node_erjie', 'node_sanjie'],
  )
  assert.equal(customAbs.flatNavigable[0]?.kind, 'custom-mesh')
  assert.equal(customAbs.flatNavigable[0]?.nodeId, 'node_gear')

  // Targeted `<device> <path>` narrows directly to the matching online Mesh peer.
  const targeted = filterWorkspacePickerItems({
    query: 'gear-dev /srv/custom-app',
    category: 'cloud',
    cloudOptions: [],
    sshOptions: [],
    localDirectories: [],
    canUseLocalWorkspace: true,
    meshPeers: PEERS,
    meshWorkspacesByNode: MESH_WORKSPACES,
  })
  assert.deepEqual(targeted.meshDeviceGroups.map(g => g.peer.nodeId), ['node_gear'])
  assert.deepEqual(targeted.flatNavigable, [{
    kind: 'custom-mesh',
    id: 'custom-mesh:node_gear:/srv/custom-app',
    nodeId: 'node_gear',
    displayPath: '/srv/custom-app',
    resolvedPath: '/srv/custom-app',
  }])
})

test('Live Mesh peer discovery parses /api/mesh/status gracefully and enriches CreateComposer meshCatalog from mesh:device filter', async () => {
  resetLiveMeshStatusPeersForTests()

  const parsed = parseMeshStatusPeers({
    localNodeId: 'node_self',
    peers: [
      { nodeId: 'node_self', displayName: '本机', status: 'online', isSelf: true },
      { nodeId: 'node_erjie', displayName: '二介', status: 'online', groups: ['dev'] },
      { nodeId: 'node_sanjie', name: '三介', connected: true },
      { id: 'node_miniapp_gear', label: 'miniapp-gear', status: 'offline' },
    ],
  })
  assert.deepEqual(parsed, [
    { nodeId: 'node_erjie', displayName: '二介', groups: ['dev'], status: 'online', available: true },
    { nodeId: 'node_sanjie', displayName: '三介', status: 'online', available: true },
    { nodeId: 'node_miniapp_gear', displayName: 'miniapp-gear', status: 'offline', available: false },
  ])

  const merged = mergeExternalMeshPeerHints(
    [{ nodeId: 'node_erjie', displayName: '二介', status: 'online', available: true }],
    parsed,
  )
  assert.equal(merged.length, 3)

  // Graceful fallback on 404.
  const fallback = await fetchLiveMeshStatusPeers({
    win: {
      location: { protocol: 'https:' },
      async fetch() {
        return new Response('missing', { status: 404 })
      },
    },
    force: true,
  })
  assert.deepEqual(fallback, [])

  // Populates SWR cache on 200.
  const fetched = await fetchLiveMeshStatusPeers({
    win: {
      location: { protocol: 'https:' },
      async fetch() {
        return new Response(
          JSON.stringify({
            peers: [
              { nodeId: 'node_sanjie', displayName: '三介', status: 'online' },
              { nodeId: 'node_gear', displayName: 'gear-dev', status: 'online' },
            ],
          }),
          { status: 200 },
        )
      },
    },
    force: true,
  })
  assert.equal(fetched.length, 2)

  // Build catalog with external peers from `/api/mesh/status` + `mesh:device`: devices with 0 sessions are included!
  const catalog = buildMeshNodeCatalog({ externalPeers: fetched })
  assert.deepEqual(catalog.peers.map(p => p.displayName), ['gear-dev', '三介'])

  // Registering external `mesh:device` sidebar filter enriches CreateComposer's active Mesh peer display name cleanly.
  const providerId = formatMeshProviderId('node_sanjie', 'claude-code-local')
  const meshTarget = {
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    serviceId: providerId,
    serviceLabel: 'Claude Code',
    model: {
      hostId: 'node_sanjie',
      ref: { providerId, modelId: 'claude-sonnet-4-5' },
      label: 'claude-sonnet-4-5',
    },
  }
  const unregister = registerConversationSidebarFilter({
    id: 'mesh:device',
    label: '设备',
    control: { kind: 'multi-select' },
    defaultValue: [],
    getOptions: () => [
      { value: 'node:node_erjie', label: '二介', statusTone: 'online' },
      { value: 'node:node_sanjie', label: '三介', statusTone: 'online' },
      { value: 'node:node_gear', label: 'gear-dev', statusTone: 'online' },
      { value: 'node:node_miniapp_gear', label: 'miniapp-gear', statusTone: 'offline' },
    ],
    matches: () => true,
  })
  try {
    const html = renderToStaticMarkup(
      React.createElement(CreateComposer, {
        t: tZh,
        models: [meshTarget.model],
        sessions: [],
        runtimeTargets: [meshTarget],
        providerFilter: providerId,
        setProviderFilter() {},
        chosen: modelSelectionKey(meshTarget.model),
        setChosen() {},
        selectedModel: meshTarget.model,
        choices: defaultCreateChoices,
        setChoices() {},
        cwd: '',
        setCwd() {},
        draft: { text: '', note: '' },
        onDraftChange() {},
        filesController: {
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
          openFilePicker() {},
          handleFileInputChange() {},
          handlePaste() {},
          removeFile() {},
          dismissNotices() {},
        },
        busy: false,
        pending: false,
        canCreateAndSend: true,
        onSend() {},
      }),
    )
    assert.match(html, /class="cx-workspace-peer-name">三介</u)
  } finally {
    unregister()
    unregisterConversationSidebarFilter('mesh:device')
    resetLiveMeshStatusPeersForTests()
  }
})
