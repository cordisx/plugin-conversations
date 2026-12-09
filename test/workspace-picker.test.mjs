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
export const MarkdownEditor = ({ value, onValueChange, embedded: _embedded, ...props }) => React.createElement('textarea', { ...props, value, onChange: e => onValueChange(e.target.value) })
export const Popover = ({ trigger, content, open, className }) => React.createElement('div', { className }, trigger, open ? content : null)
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
const { WorkspacePicker } = await import('../src/workspace-picker.tsx')
const {
  collectCloudWorkspaces,
  filterWorkspacePickerItems,
  isCloudRuntimeTarget,
  pickTargetForCloudWorkspace,
} = await import('../src/workspace-picker-model.ts')
const { CreateComposer } = await import('../src/create-composer.tsx')
const { createFirstMessage } = await import('../src/create-first-message.ts')
const { Notebook } = await import('../src/session.ts')
const { messages } = await import('../src/locales.ts')

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

function makeTarget(overrides = {}) {
  return {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'openai',
    serviceLabel: 'OpenAI',
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      hostId: 'codex-local:openai',
      ref: { providerId: 'openai', modelId: 'gpt-5.4' },
      label: 'GPT-5.4',
    },
    ...overrides,
  }
}

function makeFilesController() {
  return {
    inputRef: { current: null },
    files: [],
    rejections: [],
    disabledPasteNames: [],
    pasteRejectionBlocked: false,
    reading: false,
    capability: {
      canSelectText: true,
      canSelectImages: true,
      acceptAttr: 'text/*,image/*',
      unavailableReason: undefined,
    },
    sendEvaluation: { allowed: true },
    openFilePicker() {},
    handleFileInputChange() {},
    handlePaste() {},
    removeFile() {},
    dismissNotices() {},
  }
}

test('collectCloudWorkspaces and pickTargetForCloudWorkspace detect cloud targets and ignore local/ssh targets', () => {
  const local = makeTarget()
  const ssh = makeTarget({
    runtimeId: 'codex-ssh',
    serviceId: 'ssh-prod',
    serviceLabel: 'Prod Box',
    workspace: { kind: 'ssh', cwd: '/srv/app' },
    model: { ...makeTarget().model, hostId: 'ssh-prod' },
  })
  const cloudConnected = makeTarget({
    runtimeId: 'codex-cloud',
    runtimeLabel: 'Codex Cloud',
    serviceId: 'cloud-us',
    serviceLabel: 'US West',
    workspace: { kind: 'cloud', environment: 'US West', projectName: 'miniapp-mono', cwd: '/workspace/miniapp-mono' },
    model: { ...makeTarget().model, hostId: 'cloud-us-1', ref: { providerId: 'cloud-us', modelId: 'gpt-5.4' } },
  })
  const cloudOffline = makeTarget({
    runtimeId: 'codex-cloud',
    runtimeLabel: 'Codex Cloud',
    serviceId: 'cloud-eu',
    serviceLabel: 'EU Central',
    workspace: { kind: 'cloud', environment: 'EU Central', name: 'analytics', connected: false },
    model: { ...makeTarget().model, hostId: 'cloud-eu-1', ref: { providerId: 'cloud-eu', modelId: 'gpt-5.4' } },
  })

  assert.equal(isCloudRuntimeTarget(local), false)
  assert.equal(isCloudRuntimeTarget(ssh), false)
  assert.equal(isCloudRuntimeTarget(cloudConnected), true)

  const options = collectCloudWorkspaces([local, ssh, cloudConnected, cloudOffline])
  assert.equal(options.length, 2)
  assert.equal(options[0].name, 'miniapp-mono')
  assert.equal(options[0].environment, 'US West')
  assert.equal(options[0].cwd, '/workspace/miniapp-mono')
  assert.equal(options[0].connected, true)
  assert.equal(options[1].name, 'analytics')
  assert.equal(options[1].connected, false)

  const picked = pickTargetForCloudWorkspace([local, ssh, cloudConnected, cloudOffline], options[0])
  assert.equal(picked?.model.hostId, 'cloud-us-1')
})

test('filterWorkspacePickerItems searches across cloud, SSH, local, and no-workspace options in visual order', () => {
  const cloudOptions = [
    {
      id: 'cloud-1',
      hostId: 'cloud-us',
      name: 'miniapp-mono',
      environment: 'US West',
      cwd: '/workspace/miniapp-mono',
      runtimeId: 'codex-cloud',
      runtimeLabel: 'Codex Cloud',
      serviceLabels: ['US West'],
      connected: true,
    },
  ]
  const sshOptions = [
    {
      id: 'ssh-1',
      hostId: 'ssh-prod',
      cwd: '/srv/prod/api-gateway',
      name: 'api-gateway',
      runtimeId: 'codex-ssh',
      runtimeLabel: 'Codex SSH',
      serviceLabels: ['Prod Box'],
      targetCount: 1,
    },
  ]
  const localDirectories = ['/Users/dev/cordisxmono', '/Users/dev/plugin-conversations']

  const all = filterWorkspacePickerItems({
    query: '',
    category: 'all',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(all.showNone, true)
  assert.deepEqual(
    all.flatNavigable.map(item => item.kind),
    ['none', 'cloud', 'ssh', 'local', 'local'],
  )

  const sshMatch = filterWorkspacePickerItems({
    query: 'prod gateway',
    category: 'all',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(sshMatch.showNone, false)
  assert.equal(sshMatch.cloud.length, 0)
  assert.equal(sshMatch.ssh.length, 1)
  assert.equal(sshMatch.local.length, 0)

  const localOnly = filterWorkspacePickerItems({
    query: 'plugin',
    category: 'local',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(localOnly.showNone, false)
  assert.equal(localOnly.local.length, 1)
  assert.equal(localOnly.local[0].name, 'plugin-conversations')

  const noneMatch = filterWorkspacePickerItems({
    query: '无工作',
    category: 'all',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(noneMatch.showNone, true)
  assert.equal(noneMatch.totalMatches, 1)

  const noResults = filterWorkspacePickerItems({
    query: 'nonexistent-xyz-999',
    category: 'all',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(noResults.totalMatches, 0)
  assert.equal(noResults.hasQuery, true)
})

test('WorkspacePicker SSR renders no-workspace trigger, search bar, category tabs, and all 3 Cloud/SSH/Local sections', () => {
  const tZh = makeT(0)
  const tEn = makeT(1)
  const baseProps = {
    open: true,
    busy: false,
    cwd: '',
    workspace: { kind: 'local', cwd: '', editable: true, valid: false },
    canUseLocalWorkspace: true,
    cloudOptions: [],
    localDirectoryOptions: ['/Users/dev/cordisxmono', '/Users/dev/plugin-conversations'],
    pairedSshOptions: [],
    customPathDraft: '',
    onCustomPathDraftChange() {},
    workspaceBtnRef: { current: null },
    customPathInputRef: { current: null },
    onOpenWorkspacePicker() {},
    onClose() {},
    onClearWorkspace() {},
    onSelectCloudOption() {},
    onSelectLocalDirectory() {},
    onSelectPairedSshOption() {},
  }

  // Empty / No-workspace state with empty Cloud & SSH still displays all 3 explicit sections + concise empty hints.
  const emptyZh = renderToStaticMarkup(React.createElement(WorkspacePicker, { ...baseProps, t: tZh }))
  assert.match(emptyZh, /class="cx-workspace-trigger"[^>]*data-empty="true"/u)
  assert.match(emptyZh, /aria-label="工作目录: 无工作项目"/u)
  assert.match(emptyZh, /class="cx-workspace-name">无工作项目</u)
  assert.doesNotMatch(emptyZh, /cx-workspace-clear-btn/u)
  assert.match(emptyZh, /role="combobox"[^>]*placeholder="搜索云端、SSH 或本地工作目录…"/u)
  assert.match(emptyZh, /aria-selected="true"[^>]*data-category="all"/u)
  assert.match(emptyZh, /data-category="cloud"/u)
  assert.match(emptyZh, /data-category="ssh"/u)
  assert.match(emptyZh, /data-category="local"/u)
  assert.match(emptyZh, /data-option-id="workspace:none"[^>]*data-selected="true"/u)
  assert.match(emptyZh, /data-section="cloud"[\s\S]*?暂无已连接云端工作区/u)
  assert.match(emptyZh, /data-section="ssh"[\s\S]*?暂无已配对 SSH 工作区/u)
  assert.match(emptyZh, /data-section="local"[\s\S]*?cordisxmono[\s\S]*?\/Users\/dev\/cordisxmono/u)

  const emptyEn = renderToStaticMarkup(React.createElement(WorkspacePicker, { ...baseProps, t: tEn }))
  assert.match(emptyEn, /class="cx-workspace-name">No workspace</u)
  assert.match(emptyEn, /No cloud workspaces connected/u)
  assert.match(emptyEn, /No paired SSH workspaces/u)

  // Selected local directory shows inline clear button + populated Cloud/SSH/Local sections with status dots.
  const populatedZh = renderToStaticMarkup(
    React.createElement(WorkspacePicker, {
      ...baseProps,
      t: tZh,
      cwd: '/Users/dev/cordisxmono',
      workspace: { kind: 'local', cwd: '/Users/dev/cordisxmono', editable: true, valid: true },
      cloudOptions: [
        {
          id: 'cloud-1',
          hostId: 'cloud-us',
          name: 'miniapp-mono',
          environment: 'US West',
          cwd: '/workspace/miniapp-mono',
          runtimeId: 'codex-cloud',
          runtimeLabel: 'Codex Cloud',
          serviceLabels: ['US West'],
          connected: true,
        },
      ],
      pairedSshOptions: [
        {
          id: 'ssh-1',
          hostId: 'ssh-prod',
          cwd: '/srv/app',
          name: 'app',
          runtimeId: 'codex-ssh',
          runtimeLabel: 'Codex SSH',
          serviceLabels: ['Prod Box'],
          targetCount: 1,
        },
      ],
    }),
  )
  assert.match(populatedZh, /class="cx-workspace-clear-btn"[^>]*aria-label="清除工作目录"/u)
  assert.match(populatedZh, /data-section="cloud"[\s\S]*?miniapp-mono[\s\S]*?data-status="connected"/u)
  assert.match(populatedZh, /data-section="ssh"[\s\S]*?Prod Box[\s\S]*?\/srv\/app[\s\S]*?data-status="connected"/u)
  assert.match(populatedZh, /data-option-id="local:\/Users\/dev\/cordisxmono"[^>]*data-selected="true"/u)

  // Disconnected SSH workspace surfaces honest disconnected status row inside SSH section.
  const disconnectedZh = renderToStaticMarkup(
    React.createElement(WorkspacePicker, {
      ...baseProps,
      t: tZh,
      workspace: { kind: 'disconnected-remote', cwd: '/srv/offline-app', editable: false, valid: false },
    }),
  )
  assert.match(disconnectedZh, /data-workspace-kind="disconnected-remote"/u)
  assert.match(disconnectedZh, /data-section="ssh"[\s\S]*?\/srv\/offline-app[\s\S]*?data-status="disconnected"/u)
})

test('CreateComposer allows sending in no-workspace mode while still blocking invalid non-empty paths', () => {
  const tZh = makeT(0)
  const target = makeTarget()
  const baseProps = {
    t: tZh,
    models: [target.model],
    sessions: [],
    runtimeTargets: [target],
    providerFilter: 'openai',
    setProviderFilter() {},
    chosen: JSON.stringify([target.model.hostId, target.model.ref.providerId, target.model.ref.modelId]),
    setChosen() {},
    selectedModel: target.model,
    choices: { effort: '', mcp: 'default', names: '' },
    setChoices() {},
    setCwd() {},
    draft: { text: '你好，不绑定目录直接对话', note: '' },
    onDraftChange() {},
    filesController: makeFilesController(),
    busy: false,
    pending: false,
    canCreateAndSend: true,
    onSend() {},
  }

  // Empty cwd (no-workspace mode): send button must NOT be disabled and no cwd-required hint shown.
  const noWorkspaceHtml = renderToStaticMarkup(React.createElement(CreateComposer, { ...baseProps, cwd: '' }))
  assert.match(noWorkspaceHtml, /class="cx-workspace-name">无工作项目</u)
  assert.doesNotMatch(noWorkspaceHtml, /class="cx-cwd-hint"/u)
  const sendBtnNoWorkspace = noWorkspaceHtml.match(/<button[^>]*class="cx-composer-send"[^>]*>/u)?.[0] ?? ''
  assert.ok(sendBtnNoWorkspace.length > 0, 'send button should render')
  assert.doesNotMatch(sendBtnNoWorkspace, /\bdisabled\b/u)

  // Non-empty invalid relative path: send button MUST stay disabled and show cwd.required hint.
  const invalidPathHtml = renderToStaticMarkup(
    React.createElement(CreateComposer, { ...baseProps, cwd: 'relative/invalid-dir' }),
  )
  assert.match(invalidPathHtml, /class="cx-cwd-hint"/u)
  const sendBtnInvalid = invalidPathHtml.match(/<button[^>]*class="cx-composer-send"[^>]*>/u)?.[0] ?? ''
  assert.match(sendBtnInvalid, /\bdisabled\b/u)
})

test('createFirstMessage omits cwd cleanly when creating a session in no-workspace mode', async () => {
  const rows = new Map()
  const docs = {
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
  const journal = await Notebook.open(docs, 'creation-no-cwd-v1')
  const ref = { providerId: 'openai', remoteSessionId: 'no-cwd-chat' }
  const model = makeTarget().model
  const session = { ref, model: model.ref, hostId: model.hostId, cwd: '', state: 'active' }
  let capturedCreateInput = null
  const platform = {
    tasks: {
      async create(input) {
        capturedCreateInput = input
        return { ok: true, value: { status: 'created', session, settingsStatus: 'applied' } }
      },
      async read() {
        return { ok: true, value: { ...session, turns: [] } }
      },
    },
    turns: {
      async submit() {
        return { ok: true, value: { session: ref, turnId: 'turn-no-cwd-1' } }
      },
    },
  }

  const outcome = await createFirstMessage({
    platform,
    journal,
    model,
    cwd: '',
    draft: { text: 'Hello without cwd', note: '' },
    live: () => true,
  })
  assert.equal(outcome.status, 'created')
  assert.equal(outcome.sendError, undefined)
  assert.ok(capturedCreateInput)
  assert.equal('cwd' in capturedCreateInput, false)
  assert.deepEqual(capturedCreateInput.model, model.ref)
})

test('workspace-picker.css follows CSS ownership rules (no !important, no Host piercing, focus-visible & reduced motion)', async () => {
  const css = await readFile(new URL('../src/workspace-picker.css', import.meta.url), 'utf8')
  assert.doesNotMatch(css, /!important/u)
  assert.doesNotMatch(css, /\.cxr-|\.cxh-/u)
  assert.match(css, /:focus-visible/u)
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/u)
  assert.match(css, /@media\s*\(forced-colors:\s*active\)/u)
})
