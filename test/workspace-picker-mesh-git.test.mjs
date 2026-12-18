import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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
export const Dialog = ({ open, title, description, actions, children }) => (open
  ? React.createElement(
    'div',
    { role: 'dialog', 'data-host-dialog': 'true', 'aria-label': title },
    React.createElement('h3', null, title),
    description ? React.createElement('p', { 'data-dialog-description': 'true' }, description) : null,
    children,
    actions ? React.createElement('div', { 'data-dialog-actions': 'true' }, actions) : null,
  )
  : null)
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
const { CreateComposer, modelSelectionKey } = await import('../src/create-composer.tsx')
const { defaults: defaultCreateChoices } = await import('../src/create-settings.tsx')
const {
  collectMeshPeerWorkspaces,
  pickTargetForMeshPeer,
  resolveCreateWorkspace,
} = await import('../src/runtime-targets.ts')
const { formatMeshProviderId } = await import('../src/mesh-peer-meta.ts')
const {
  buildMergedWorkspaceGroups,
  filterWorkspacePickerItems,
  WORKSPACE_CATEGORY_TABS,
} = await import('../src/workspace-picker-model.ts')
const { WorkspacePicker } = await import('../src/workspace-picker.tsx')
const { WorkspaceVariantFlyout } = await import('../src/workspace-variant-flyout.tsx')
const { formatCloneErrorMessage, WorkspaceCloneDialog } = await import('../src/workspace-clone-dialog.tsx')
const {
  cloneWorkspaceToLocal,
  DEFAULT_CLONE_DIR,
  deriveRepoNameFromOrigin,
  fetchWorkspaceGitMeta,
  formatCloneDestinationPreview,
  getCachedWorkspaceGitMeta,
  getWorkspaceGitMetaSnapshot,
  normalizeDefaultCloneDir,
  resetWorkspaceGitMetaCacheForTests,
  seedWorkspaceGitMetaCache,
  workspaceGitMetaKey,
} = await import('../src/workspace-git-client.ts')
const {
  CONVERSATIONS_UI_PREF_KEYS,
  DEFAULT_CONVERSATIONS_LAYERED_VALUES,
  hydrateLayeredConversationsPrefs,
  resetLayeredConversationsPrefsForTests,
  saveLayeredConversationsPrefs,
} = await import('../src/layered-user-prefs.ts')
const {
  resolveGroupNewChatIntent,
  resolveWorkspaceIntentSelection,
} = await import('../src/sidebar-group-actions.ts')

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
const tEn = makeT(1)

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
  remoteProviderId = 'claude-code-local',
  modelId = 'claude-sonnet-4-5',
  status = 'online',
  available = status !== 'offline',
}) {
  const providerId = formatMeshProviderId(nodeId, remoteProviderId)
  return {
    runtimeId: 'claude-code',
    runtimeLabel: `${displayName} · Claude Code`,
    serviceId: providerId,
    serviceLabel: `${displayName} · Claude Code`,
    mesh: { nodeId, displayName, groups: ['dev'], status, available },
    model: {
      hostId: nodeId,
      ref: { providerId, modelId },
      label: modelId,
    },
  }
}

function makeSshTarget(cwd = '/srv/ssh-project') {
  return {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex SSH',
    serviceId: 'ssh-box',
    serviceLabel: 'SSH Box',
    workspace: { kind: 'ssh', cwd },
    model: {
      hostId: 'ssh-box',
      ref: { providerId: 'ssh-box', modelId: 'gpt-5.4' },
      label: 'gpt-5.4',
    },
  }
}

function makeSession({
  providerId = 'openai',
  remoteSessionId = 's-1',
  hostId = 'codex-local',
  modelId = 'gpt-5.4',
  cwd = '/Users/dev/miniapp-mono',
  runtimeId,
}) {
  return {
    ref: { providerId, remoteSessionId },
    hostId,
    ...(runtimeId ? { runtimeId } : {}),
    model: { providerId, modelId },
    title: `Session ${remoteSessionId}`,
    state: 'active',
    cwd,
    updatedAt: '2026-12-18T00:00:00Z',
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
  openFilePicker() {},
  handleFileInputChange() {},
  handlePaste() {},
  removeFile() {},
  dismissNotices() {},
}

test('Requirement 1: standalone 目标节点 dropdown is completely removed from CreateComposer and CreateOpenMenu', async () => {
  const local = makeLocalTarget()
  const peerA = makeMeshTarget({ nodeId: 'node_erjie', displayName: '二介' })
  const peerB = makeMeshTarget({ nodeId: 'node_gear', displayName: 'gear-dev' })

  const html = renderToStaticMarkup(
    React.createElement(CreateComposer, {
      t: tZh,
      models: [local.model, peerA.model, peerB.model],
      sessions: [
        makeSession({
          providerId: peerA.model.ref.providerId,
          remoteSessionId: 'm1',
          hostId: 'node_erjie',
          cwd: '/home/dev/miniapp-mono',
        }),
      ],
      runtimeTargets: [local, peerA, peerB],
      providerFilter: 'openai',
      setProviderFilter: () => {},
      chosen: modelSelectionKey(local.model),
      setChosen: () => {},
      selectedModel: local.model,
      choices: defaultCreateChoices,
      setChoices: () => {},
      cwd: '/Users/dev/miniapp-mono',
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

  assert.equal(html.includes('data-mesh-create-node-trigger'), false)
  assert.equal(html.includes('目标节点:'), false)

  const [composerSrc, menusSrc] = await Promise.all([
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-target-menus.tsx', import.meta.url), 'utf8'),
  ])
  assert.doesNotMatch(composerSrc, /MeshCreateNodePicker|nodeBtnRef/u)
  assert.doesNotMatch(menusSrc, /'node'/u)
})

test('Requirement 2: WorkspacePicker keeps strictly 3 left-rail tabs and groups connected Mesh devices inside Cloud tab', () => {
  assert.deepEqual(WORKSPACE_CATEGORY_TABS, ['local', 'ssh', 'cloud'])

  const local = makeLocalTarget()
  const peerErjie = makeMeshTarget({ nodeId: 'node_erjie', displayName: '二介', status: 'online' })
  const sessions = [
    makeSession({ remoteSessionId: 'l1', cwd: '/Users/dev/local-only' }),
    makeSession({
      providerId: peerErjie.model.ref.providerId,
      remoteSessionId: 'm1',
      hostId: 'node_erjie',
      cwd: '/home/erjie/miniapp-mono',
    }),
    makeSession({
      providerId: peerErjie.model.ref.providerId,
      remoteSessionId: 'm2',
      hostId: 'node_erjie',
      cwd: '/home/erjie/api-gateway',
    }),
  ]

  // collectMeshPeerWorkspaces extracts unique absolute paths strictly for that peer.
  assert.deepEqual(collectMeshPeerWorkspaces(sessions, 'node_erjie'), [
    '/home/erjie/miniapp-mono',
    '/home/erjie/api-gateway',
  ])
  assert.deepEqual(collectMeshPeerWorkspaces(sessions, 'node_sanjie'), [])

  // resolveCreateWorkspace keeps localCwd vs meshCwd cleanly separated via kind: 'mesh'.
  const meshWs = resolveCreateWorkspace({
    localCwd: '/Users/dev/local-only',
    meshCwd: '/home/erjie/miniapp-mono',
    target: peerErjie,
    hasRuntimeCatalog: true,
  })
  assert.deepEqual(meshWs, {
    kind: 'mesh',
    nodeId: 'node_erjie',
    cwd: '/home/erjie/miniapp-mono',
    editable: true,
    valid: true,
  })

  const meshNoWs = resolveCreateWorkspace({
    localCwd: '/Users/dev/local-only',
    meshCwd: '',
    target: peerErjie,
    hasRuntimeCatalog: true,
  })
  assert.deepEqual(meshNoWs, {
    kind: 'mesh',
    nodeId: 'node_erjie',
    cwd: '',
    editable: true,
    valid: false,
  })

  assert.equal(pickTargetForMeshPeer([local, peerErjie], 'node_erjie')?.model.hostId, 'node_erjie')

  const peers = [
    { nodeId: 'node_erjie', displayName: '二介', groups: ['dev'], status: 'online', available: true },
    { nodeId: 'node_sanjie', displayName: '三介', groups: ['dev'], status: 'offline', available: false },
  ]

  // Custom remote path typing works on Cloud tab for online Mesh peers (skipping offline peers).
  const customRemote = filterWorkspacePickerItems({
    query: '/home/erjie/new-service',
    category: 'cloud',
    cloudOptions: [],
    sshOptions: [],
    localDirectories: ['/Users/dev/local-only'],
    canUseLocalWorkspace: true,
    meshPeers: peers,
    meshWorkspacesByNode: { node_erjie: ['/home/erjie/miniapp-mono'] },
    activeLocation: { kind: 'mesh', nodeId: 'node_erjie', cwd: '/home/erjie/miniapp-mono' },
  })
  assert.deepEqual(customRemote.meshDeviceGroups.map(g => g.peer.nodeId), ['node_erjie'])
  assert.deepEqual(customRemote.meshDeviceGroups[0].customPath, {
    displayPath: '/home/erjie/new-service',
    resolvedPath: '/home/erjie/new-service',
  })
  assert.deepEqual(customRemote.flatNavigable.map(i => i.kind), ['custom-mesh'])

  // SSR: Left rail has strictly 3 category buttons (本地 / SSH / 云端); active Mesh target highlights 云端 and groups devices inside it.
  const pickerHtml = renderToStaticMarkup(
    React.createElement(WorkspacePicker, {
      t: tZh,
      open: true,
      busy: false,
      cwd: '/Users/dev/local-only',
      workspace: meshWs,
      matchedTarget: peerErjie,
      canUseLocalWorkspace: true,
      localDirectoryOptions: ['/Users/dev/local-only'],
      pairedSshOptions: [],
      meshPeers: peers,
      activeMeshPeer: peers[0],
      meshWorkspacesByNode: {
        node_erjie: ['/home/erjie/miniapp-mono', '/home/erjie/api-gateway'],
        node_sanjie: [],
      },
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

  // Trigger shows peer indicator + remote workspace name.
  assert.match(pickerHtml, /data-workspace-kind="mesh"[^>]*data-mesh-node="node_erjie"/u)
  assert.match(pickerHtml, /class="cx-workspace-peer-name">二介</u)
  assert.match(pickerHtml, /class="cx-workspace-name">miniapp-mono</u)
  // Left rail strictly has 3 category buttons (local, ssh, cloud) — zero 4th icon / zero divider!
  assert.match(pickerHtml, /aria-label="工作区分类"/u)
  assert.equal((pickerHtml.match(/class="cx-workspace-rail-tab"/gu) ?? []).length, 3)
  assert.doesNotMatch(pickerHtml, /cx-workspace-rail-divider|cx-workspace-rail-dot|data-category="mesh:/u)
  assert.match(pickerHtml, /aria-selected="true"[^>]*aria-label="云端"[^>]*data-category="cloud"/u)
  assert.match(pickerHtml, /placeholder="搜索云端"/u)
  assert.match(pickerHtml, /data-mesh-device-group="node_erjie"[\s\S]*?二介/u)
  assert.match(pickerHtml, /data-mesh-device-group="node_sanjie"[^>]*data-mesh-offline="true"[\s\S]*?三介/u)
  assert.match(pickerHtml, /data-option-id="mesh-none:node_erjie"/u)
  assert.match(pickerHtml, /data-option-id="mesh:node_erjie:\/home\/erjie\/miniapp-mono"[^>]*data-selected="true"/u)
  assert.match(pickerHtml, /data-workspace-action="switch-to-local"/u)
  assert.equal(pickerHtml.includes('[['), false)
})

test('Requirement 3: git-origin merging collapses 3 miniapp-mono worktrees into 1 row and WorkspaceVariantFlyout lists all local + Mesh checkouts', () => {
  const localDirs = [
    '/Users/dev/.worktrees/48d3/miniapp-mono',
    '/Users/dev/.worktrees/fe27/miniapp-mono',
    '/Users/dev/projects/fe/miniapp-mono',
    '/Users/dev/projects/solo-tool',
  ]
  const meshPeers = [
    { nodeId: 'node_erjie', displayName: '二介', groups: ['dev'], status: 'online', available: true },
  ]
  const gitMetaByKey = new Map([
    [
      workspaceGitMetaKey('/Users/dev/.worktrees/48d3/miniapp-mono'),
      {
        cwd: '/Users/dev/.worktrees/48d3/miniapp-mono',
        isGitRepo: true,
        originUrl: 'git@code.byted.org:fe/miniapp-mono.git',
        gitOriginKey: 'code.byted.org/fe/miniapp-mono',
        branch: 'feat/48d3',
        exists: true,
      },
    ],
    [
      workspaceGitMetaKey('/Users/dev/.worktrees/fe27/miniapp-mono'),
      {
        cwd: '/Users/dev/.worktrees/fe27/miniapp-mono',
        isGitRepo: true,
        originUrl: 'https://code.byted.org/fe/miniapp-mono.git',
        gitOriginKey: 'code.byted.org/fe/miniapp-mono',
        branch: 'feat/fe27',
        exists: true,
      },
    ],
    [
      workspaceGitMetaKey('/Users/dev/projects/fe/miniapp-mono'),
      {
        cwd: '/Users/dev/projects/fe/miniapp-mono',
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
      workspaceGitMetaKey('/Users/dev/projects/solo-tool'),
      {
        cwd: '/Users/dev/projects/solo-tool',
        isGitRepo: false,
        exists: true,
      },
    ],
  ])

  const groups = buildMergedWorkspaceGroups({
    scope: { kind: 'local' },
    localDirectories: localDirs,
    localLabel: '本地',
    meshPeers,
    meshWorkspacesByNode: { node_erjie: ['/home/erjie/miniapp-mono'] },
    gitMetaByKey,
    activeLocation: { kind: 'local', cwd: '/Users/dev/.worktrees/fe27/miniapp-mono' },
  })

  // 3 local miniapp-mono worktrees merge into 1 row, plus 1 unmerged solo-tool row = 2 rows total!
  assert.equal(groups.length, 2)
  assert.equal(groups[0].displayName, 'miniapp-mono')
  assert.equal(groups[0].primary.path, '/Users/dev/.worktrees/fe27/miniapp-mono')
  assert.equal(groups[0].tabVariants.length, 3)
  assert.equal(groups[0].allVariants.length, 4) // 3 local + 1 remote Mesh checkout!
  assert.equal(groups[0].hasLocalCheckout, true)
  assert.equal(groups[1].displayName, 'solo-tool')
  assert.equal(groups[1].allVariants.length, 1)

  // WorkspacePicker renders merged single row with ModelPicker-style right-side variant expand button.
  const pickerHtml = renderToStaticMarkup(
    React.createElement(WorkspacePicker, {
      t: tZh,
      open: true,
      busy: false,
      cwd: '/Users/dev/.worktrees/fe27/miniapp-mono',
      workspace: { kind: 'local', cwd: '/Users/dev/.worktrees/fe27/miniapp-mono', editable: true, valid: true },
      canUseLocalWorkspace: true,
      localDirectoryOptions: localDirs,
      pairedSshOptions: [],
      meshPeers,
      meshWorkspacesByNode: { node_erjie: ['/home/erjie/miniapp-mono'] },
      gitMetaByKey,
      workspaceBtnRef: { current: null },
      onOpenWorkspacePicker() {},
      onClose() {},
      onClearWorkspace() {},
      onSelectLocalDirectory() {},
      onSelectPairedSshOption() {},
    }),
  )
  assert.match(pickerHtml, /data-git-origin="code\.byted\.org\/fe\/miniapp-mono"/u)
  assert.match(pickerHtml, /data-variant-count="4"/u)
  assert.match(
    pickerHtml,
    /class="cx-workspace-action-btn cx-workspace-action-expand"[^>]*data-workspace-action="variants"/u,
  )
  // Only ONE row for miniapp-mono (not 3 duplicate rows).
  const miniappOptionMatches = pickerHtml.match(/data-git-origin="code\.byted\.org\/fe\/miniapp-mono"/gu) ?? []
  // 1 on row wrapper + 1 on option button = 2 occurrences for a single merged row.
  assert.equal(miniappOptionMatches.length, 2)

  // WorkspaceVariantFlyout renders all 4 checkouts (3 local worktrees + 1 Mesh peer with dot/name/branch/check).
  const flyoutHtml = renderToStaticMarkup(
    React.createElement(WorkspaceVariantFlyout, {
      t: tZh,
      group: groups[0],
      activeLocation: { kind: 'local', cwd: '/Users/dev/.worktrees/fe27/miniapp-mono' },
      anchorRow: null,
      menuContainer: null,
      canUseLocalWorkspace: true,
      onSelectVariant() {},
      onSwitchRemoteToLocal() {},
      onClose() {},
    }),
  )
  assert.match(flyoutHtml, /data-workspace-variant-flyout="true"/u)
  assert.match(flyoutHtml, /feat\/48d3/u)
  assert.match(flyoutHtml, /feat\/fe27/u)
  assert.match(flyoutHtml, /release\/v2/u)
  assert.match(flyoutHtml, /二介/u)
  assert.match(
    flyoutHtml,
    /data-variant-id="local:\/Users\/dev\/\.worktrees\/fe27\/miniapp-mono"[^>]*data-selected="true"/u,
  )
  // Because a local checkout already exists, no extra "切换到本地" clone action is shown.
  assert.doesNotMatch(flyoutHtml, /data-workspace-action="switch-to-local"/u)

  // When a multi-checkout repo exists ONLY on remote Mesh peers, flyout includes "切换到本地".
  const remoteOnlyGroups = buildMergedWorkspaceGroups({
    scope: { kind: 'mesh', nodeId: 'node_erjie' },
    localDirectories: [],
    localLabel: '本地',
    meshPeers,
    meshWorkspacesByNode: {
      node_erjie: ['/home/erjie/cloud-only-a', '/home/erjie/cloud-only-b'],
    },
    gitMetaByKey: new Map([
      [
        workspaceGitMetaKey('/home/erjie/cloud-only-a', 'node_erjie'),
        {
          cwd: '/home/erjie/cloud-only-a',
          isGitRepo: true,
          originUrl: 'https://github.com/org/cloud-only.git',
          gitOriginKey: 'github.com/org/cloud-only',
          branch: 'main',
          exists: true,
        },
      ],
      [
        workspaceGitMetaKey('/home/erjie/cloud-only-b', 'node_erjie'),
        {
          cwd: '/home/erjie/cloud-only-b',
          isGitRepo: true,
          originUrl: 'https://github.com/org/cloud-only.git',
          gitOriginKey: 'github.com/org/cloud-only',
          branch: 'dev',
          exists: true,
        },
      ],
    ]),
  })
  assert.equal(remoteOnlyGroups.length, 1)
  assert.equal(remoteOnlyGroups[0].isRemoteOnly, true)
  const remoteOnlyFlyoutHtml = renderToStaticMarkup(
    React.createElement(WorkspaceVariantFlyout, {
      t: tZh,
      group: remoteOnlyGroups[0],
      anchorRow: null,
      menuContainer: null,
      canUseLocalWorkspace: true,
      onSelectVariant() {},
      onSwitchRemoteToLocal() {},
      onClose() {},
    }),
  )
  assert.match(remoteOnlyFlyoutHtml, /data-workspace-action="switch-to-local"[\s\S]*?切换到本地/u)
})

test('Requirement 4: git bridge caching, Case A auto-clone dialog/call, Case B non-git notice, and defaultCloneDir layered pref', async () => {
  resetWorkspaceGitMetaCacheForTests()
  assert.equal(DEFAULT_CLONE_DIR, '~/Projects')
  assert.equal(normalizeDefaultCloneDir('  ~/Code  '), '~/Code')
  assert.equal(normalizeDefaultCloneDir(''), '~/Projects')
  assert.equal(deriveRepoNameFromOrigin('git@github.com:cordisx/miniapp-mono.git'), 'miniapp-mono')
  assert.equal(formatCloneDestinationPreview('~/Projects/', 'miniapp-mono'), '~/Projects/miniapp-mono')
  assert.ok(CONVERSATIONS_UI_PREF_KEYS.includes('defaultCloneDir'))
  assert.equal(DEFAULT_CONVERSATIONS_LAYERED_VALUES.defaultCloneDir, '~/Projects')

  // Graceful degradation when bridges are absent on older Hosts.
  const emptyWin = {}
  assert.deepEqual(await fetchWorkspaceGitMeta(['/Users/dev/a'], undefined, { win: emptyWin }), [])
  const unavailableClone = await cloneWorkspaceToLocal({ originUrl: 'https://github.com/org/repo.git' }, emptyWin)
  assert.equal(unavailableClone.ok, false)
  assert.equal(unavailableClone.code, 'unavailable')

  // In-memory git-meta fetch + dedupe cache works across local and Mesh nodeId scopes.
  const metaCalls = []
  const cloneCalls = []
  const fakeWin = {
    async __cordisxPlatformWorkspaceGitMetaV1(input) {
      metaCalls.push(input)
      return {
        ok: true,
        items: input.paths.map(cwd => ({
          cwd,
          isGitRepo: cwd.includes('repo'),
          ...(cwd.includes('repo')
            ? {
              originUrl: 'https://github.com/org/demo-repo.git',
              gitOriginKey: 'github.com/org/demo-repo',
              branch: 'main',
            }
            : {}),
          exists: true,
        })),
      }
    },
    async __cordisxPlatformWorkspaceGitCloneV1(input) {
      cloneCalls.push(input)
      return { ok: true, path: '/Users/dev/Code/demo-repo', alreadyExisted: false }
    },
  }

  const firstFetch = await fetchWorkspaceGitMeta(['/home/erjie/demo-repo'], 'node_erjie', { win: fakeWin })
  assert.equal(firstFetch.length, 1)
  assert.equal(firstFetch[0].gitOriginKey, 'github.com/org/demo-repo')
  assert.equal(metaCalls.length, 1)
  // Second call hits in-memory cache without re-invoking Host bridge.
  await fetchWorkspaceGitMeta(['/home/erjie/demo-repo'], 'node_erjie', { win: fakeWin })
  assert.equal(metaCalls.length, 1)
  assert.equal(getCachedWorkspaceGitMeta('/home/erjie/demo-repo', 'node_erjie')?.branch, 'main')

  // Case A: WorkspaceCloneDialog renders localized confirmation with configurable target dir + repo preview.
  const dialogZh = renderToStaticMarkup(
    React.createElement(WorkspaceCloneDialog, {
      t: tZh,
      request: {
        originUrl: 'https://github.com/org/demo-repo.git',
        repoName: 'demo-repo',
        remoteNodeLabel: '二介',
        remoteCwd: '/home/erjie/demo-repo',
      },
      defaultCloneDir: '~/Code',
      onClose() {},
      onCloned() {},
    }),
  )
  assert.match(
    dialogZh,
    /该仓库仅存在于远端，切换到本地将自动克隆到 ~\/Code\/demo-repo（可在对话设置中修改默认克隆目录）/u,
  )
  assert.match(dialogZh, /data-testid="workspace-clone-confirm-btn"[\s\S]*?克隆并切换到本地/u)
  assert.equal(dialogZh.includes('[['), false)

  // Clone call hits window.__cordisxPlatformWorkspaceGitCloneV1 with exact contract args.
  const cloneRes = await cloneWorkspaceToLocal(
    { originUrl: 'https://github.com/org/demo-repo.git', targetDir: '~/Code', repoName: 'demo-repo' },
    fakeWin,
  )
  assert.equal(cloneRes.ok, true)
  assert.equal(cloneRes.path, '/Users/dev/Code/demo-repo')
  assert.deepEqual(cloneCalls[0], {
    originUrl: 'https://github.com/org/demo-repo.git',
    targetDir: '~/Code',
    repoName: 'demo-repo',
  })

  // Structured clone error formatting covers all Host error codes cleanly.
  assert.match(formatCloneErrorMessage({ ok: false, code: 'target-exists' }, tZh), /已存在其他内容/u)
  assert.match(formatCloneErrorMessage({ ok: false, code: 'forbidden' }, tEn), /owner/iu)

  // Case B: Non-git unsupported notice copy in zh-CN & en + inline rendering inside WorkspacePicker.
  assert.equal(tZh('workspace.clone.nongit.unsupported'), '该远端目录不支持 Git，暂不支持自动切换到本地')
  assert.match(tEn('workspace.clone.nongit.unsupported'), /not a Git repository/i)
  const pickerNoticeHtml = renderToStaticMarkup(
    React.createElement(WorkspacePicker, {
      t: tZh,
      open: true,
      busy: false,
      cwd: '',
      workspace: { kind: 'mesh', nodeId: 'node_erjie', cwd: '/home/erjie/plain-folder', editable: true, valid: true },
      canUseLocalWorkspace: true,
      localDirectoryOptions: [],
      pairedSshOptions: [],
      meshPeers: [{ nodeId: 'node_erjie', displayName: '二介', groups: [], status: 'online', available: true }],
      meshWorkspacesByNode: { node_erjie: ['/home/erjie/plain-folder'] },
      inlineNotice: tZh('workspace.clone.nongit.unsupported'),
      onDismissInlineNotice() {},
      workspaceBtnRef: { current: null },
      onOpenWorkspacePicker() {},
      onClose() {},
      onSelectLocalDirectory() {},
      onSelectPairedSshOption() {},
    }),
  )
  assert.match(
    pickerNoticeHtml,
    /data-testid="workspace-picker-inline-notice"[\s\S]*?该远端目录不支持 Git，暂不支持自动切换到本地/u,
  )

  // Layered config hydrates and saves defaultCloneDir cleanly.
  resetLayeredConversationsPrefsForTests()
  let savedBody = null
  const layeredWin = {
    location: { protocol: 'https:' },
    __cordisxSessionPrincipalV1: { mode: 'account' },
    async fetch(url, init) {
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response(
          JSON.stringify({
            effective: { ...DEFAULT_CONVERSATIONS_LAYERED_VALUES, defaultCloneDir: '~/Code' },
            provenance: { defaultCloneDir: 'user' },
            locked: { defaultCloneDir: false },
          }),
          { status: 200 },
        )
      }
      savedBody = JSON.parse(String(init?.body ?? '{}'))
      return new Response(
        JSON.stringify({
          effective: { ...DEFAULT_CONVERSATIONS_LAYERED_VALUES, defaultCloneDir: savedBody.values.defaultCloneDir },
          provenance: { defaultCloneDir: 'user' },
          locked: { defaultCloneDir: false },
        }),
        { status: 200 },
      )
    },
  }
  const hydrated = await hydrateLayeredConversationsPrefs({ win: layeredWin, force: true })
  assert.equal(hydrated.effective.defaultCloneDir, '~/Code')
  const updated = await saveLayeredConversationsPrefs({ defaultCloneDir: '~/Work' }, layeredWin)
  assert.equal(updated.effective.defaultCloneDir, '~/Work')
  assert.deepEqual(savedBody, { values: { defaultCloneDir: '~/Work' } })
  resetLayeredConversationsPrefsForTests()
  resetWorkspaceGitMetaCacheForTests()
})

test('Requirement 5: Group + resolves Local-first (direct & git-origin match), Remote online Mesh fallback, and preserves paired SSH', () => {
  resetWorkspaceGitMetaCacheForTests()
  const local = makeLocalTarget()
  const peerOnline = makeMeshTarget({ nodeId: 'node_erjie', displayName: '二介', status: 'online' })
  const peerOffline = makeMeshTarget({
    nodeId: 'node_offline',
    displayName: '离线节点',
    status: 'offline',
    available: false,
  })
  const ssh = makeSshTarget('/srv/ssh-project')
  const runtimeTargets = [local, peerOffline, peerOnline, ssh]
  const models = runtimeTargets.map(t => t.model)

  // Case 1: Group has BOTH remote Mesh (listed FIRST!) and local sessions -> Local wins!
  const mixedSection = {
    id: 'project:miniapp-mono',
    kind: 'project',
    projectPath: '/home/erjie/miniapp-mono',
    items: [
      makeSession({
        providerId: peerOnline.model.ref.providerId,
        remoteSessionId: 'remote-1',
        hostId: 'node_erjie',
        cwd: '/home/erjie/miniapp-mono',
      }),
      makeSession({
        providerId: 'openai',
        remoteSessionId: 'local-1',
        hostId: 'codex-local',
        cwd: '/Users/dev/miniapp-mono',
      }),
    ],
  }
  const mixedIntent = resolveGroupNewChatIntent(mixedSection)
  assert.equal(mixedIntent?.workspaceCwd, '/Users/dev/miniapp-mono')
  assert.equal(mixedIntent?.workspaceMeshNodeId, undefined)

  const mixedSelection = resolveWorkspaceIntentSelection({
    intent: mixedIntent,
    runtimeTargets,
    models,
    sessions: mixedSection.items,
    chosen: modelSelectionKey(peerOnline.model),
  })
  assert.equal(mixedSelection.cwd, '/Users/dev/miniapp-mono')
  assert.equal(mixedSelection.meshNodeId, undefined)
  assert.equal(mixedSelection.chosen, modelSelectionKey(local.model))

  // Case 2: Group has ONLY remote Mesh sessions (one offline first, one online second) -> picks online remote Mesh peer without clobbering local cwd!
  const remoteOnlySection = {
    id: 'project:remote-only',
    kind: 'project',
    projectPath: '/home/offline/remote-only',
    items: [
      makeSession({
        providerId: peerOffline.model.ref.providerId,
        remoteSessionId: 'off-1',
        hostId: 'node_offline',
        cwd: '/home/offline/remote-only',
      }),
      makeSession({
        providerId: peerOnline.model.ref.providerId,
        remoteSessionId: 'on-1',
        hostId: 'node_erjie',
        cwd: '/home/erjie/remote-only',
      }),
    ],
  }
  const remoteOnlyIntent = resolveGroupNewChatIntent(remoteOnlySection)
  assert.equal(remoteOnlyIntent?.workspaceMeshNodeId, 'node_offline')
  const remoteSelection = resolveWorkspaceIntentSelection({
    intent: remoteOnlyIntent,
    runtimeTargets,
    models,
    sessions: remoteOnlySection.items,
    chosen: modelSelectionKey(local.model),
  })
  assert.equal(remoteSelection.cwd, undefined)
  assert.equal(remoteSelection.meshNodeId, 'node_erjie')
  assert.equal(remoteSelection.meshCwd, '/home/erjie/remote-only')
  assert.equal(remoteSelection.chosen, modelSelectionKey(peerOnline.model))

  // Case 3: Group items are remote-only, BUT cached git-origin matches a known local workspace -> Local wins!
  seedWorkspaceGitMetaCache(
    [
      {
        cwd: '/Users/dev/local-mirror',
        isGitRepo: true,
        originUrl: 'https://github.com/org/shared-repo.git',
        gitOriginKey: 'github.com/org/shared-repo',
        exists: true,
      },
    ],
  )
  seedWorkspaceGitMetaCache(
    [
      {
        cwd: '/home/erjie/remote-only',
        isGitRepo: true,
        originUrl: 'git@github.com:org/shared-repo.git',
        gitOriginKey: 'github.com/org/shared-repo',
        exists: true,
      },
    ],
    'node_erjie',
  )
  const localViaGit = resolveWorkspaceIntentSelection({
    intent: remoteOnlyIntent,
    runtimeTargets,
    models,
    sessions: [
      ...remoteOnlySection.items,
      makeSession({ remoteSessionId: 'other-local', cwd: '/Users/dev/local-mirror' }),
    ],
    chosen: modelSelectionKey(peerOnline.model),
    gitMetaByKey: getWorkspaceGitMetaSnapshot(),
  })
  assert.equal(localViaGit.cwd, '/Users/dev/local-mirror')
  assert.equal(localViaGit.meshNodeId, undefined)
  assert.equal(localViaGit.chosen, modelSelectionKey(local.model))

  // Case 4: Paired SSH group keeps existing SSH selection cleanly.
  const sshSection = {
    id: 'project:ssh-project',
    kind: 'project',
    projectPath: '/srv/ssh-project',
    items: [
      makeSession({
        providerId: 'ssh-box',
        remoteSessionId: 'ssh-1',
        hostId: 'ssh-box',
        runtimeId: 'codex-ssh',
        cwd: '/srv/ssh-project',
      }),
    ],
  }
  const sshIntent = resolveGroupNewChatIntent(sshSection)
  const sshSelection = resolveWorkspaceIntentSelection({
    intent: sshIntent,
    runtimeTargets,
    models,
    sessions: sshSection.items,
    chosen: modelSelectionKey(local.model),
  })
  assert.equal(sshSelection.cwd, undefined)
  assert.equal(sshSelection.chosen, modelSelectionKey(ssh.model))
  resetWorkspaceGitMetaCacheForTests()
})
