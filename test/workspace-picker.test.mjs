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
  resolveCustomLocalPath,
  WORKSPACE_CATEGORY_TABS,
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

test('filterWorkspacePickerItems scopes strictly to active Local/SSH/Cloud tab and resolves dynamic custom paths', () => {
  assert.deepEqual(WORKSPACE_CATEGORY_TABS, ['local', 'ssh', 'cloud'])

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

  const localEmptyQuery = filterWorkspacePickerItems({
    query: '',
    category: 'local',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(localEmptyQuery.showNone, true)
  assert.equal(localEmptyQuery.ssh.length, 0)
  assert.equal(localEmptyQuery.cloud.length, 0)
  assert.deepEqual(
    localEmptyQuery.flatNavigable.map(item => item.kind),
    ['none', 'local', 'local'],
  )

  const localFilter = filterWorkspacePickerItems({
    query: 'plugin',
    category: 'local',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(localFilter.showNone, false)
  assert.equal(localFilter.local.length, 1)
  assert.equal(localFilter.local[0].name, 'plugin-conversations')
  assert.equal(localFilter.customLocalPath, undefined)

  // Typing an unlisted absolute path on Local tab surfaces dynamic "Use path" option.
  const customAbs = filterWorkspacePickerItems({
    query: '/Users/dev/new-service',
    category: 'local',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(customAbs.local.length, 0)
  assert.deepEqual(customAbs.customLocalPath, {
    displayPath: '/Users/dev/new-service',
    resolvedPath: '/Users/dev/new-service',
  })
  assert.deepEqual(
    customAbs.flatNavigable.map(item => item.kind),
    ['custom-local'],
  )

  // Typing an already-listed path does not duplicate a custom-local row.
  const duplicateAbs = filterWorkspacePickerItems({
    query: '/Users/dev/cordisxmono',
    category: 'local',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(duplicateAbs.local.length, 1)
  assert.equal(duplicateAbs.customLocalPath, undefined)

  // Typing ~/... expands using inferred home directory on Local tab.
  const tildePath = resolveCustomLocalPath('~/fresh-repo', localDirectories)
  assert.deepEqual(tildePath, {
    displayPath: '~/fresh-repo',
    resolvedPath: '/Users/dev/fresh-repo',
  })

  // Typing an absolute path on SSH or Cloud tab does NOT offer a local custom path row.
  const sshTabCustom = filterWorkspacePickerItems({
    query: '/Users/dev/new-service',
    category: 'ssh',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(sshTabCustom.customLocalPath, undefined)

  const sshMatch = filterWorkspacePickerItems({
    query: 'prod gateway',
    category: 'ssh',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(sshMatch.showNone, false)
  assert.equal(sshMatch.ssh.length, 1)
  assert.equal(sshMatch.local.length, 0)

  const cloudMatch = filterWorkspacePickerItems({
    query: 'miniapp',
    category: 'cloud',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(cloudMatch.cloud.length, 1)

  const noneMatch = filterWorkspacePickerItems({
    query: '无工作',
    category: 'local',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(noneMatch.showNone, true)
  assert.equal(noneMatch.totalMatches, 1)

  const noResults = filterWorkspacePickerItems({
    query: 'nonexistent-xyz-999',
    category: 'local',
    cloudOptions,
    sshOptions,
    localDirectories,
    canUseLocalWorkspace: true,
  })
  assert.equal(noResults.totalMatches, 0)
  assert.equal(noResults.hasQuery, true)
})

test('WorkspacePicker SSR renders left vertical icon rail (Local/SSH/Cloud), flat list with zero counts/headers, and bottom search bar', () => {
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
    workspaceBtnRef: { current: null },
    onOpenWorkspacePicker() {},
    onClose() {},
    onClearWorkspace() {},
    onSelectCloudOption() {},
    onSelectLocalDirectory() {},
    onSelectPairedSshOption() {},
  }

  const localZh = renderToStaticMarkup(React.createElement(WorkspacePicker, { ...baseProps, t: tZh }))
  assert.match(localZh, /class="cx-workspace-control"[^>]*data-expanded="true"/u)
  assert.doesNotMatch(localZh, /data-has-clear="true"/u)
  assert.match(localZh, /class="cx-workspace-trigger"[^>]*data-empty="true"/u)
  assert.match(localZh, /aria-label="工作目录: 无工作项目"/u)
  assert.match(localZh, /class="cx-workspace-name">无工作项目</u)
  assert.doesNotMatch(localZh, /cx-workspace-clear-btn|cx-trigger-caret/u)

  // Vertical left icon rail with exact 3 tabs (Local -> SSH -> Cloud), NO "all" tab, NO counts, NO section headers, NO bottom custom-input box.
  assert.match(localZh, /class="cx-workspace-rail"[^>]*role="tablist"[^>]*aria-orientation="vertical"/u)
  assert.match(localZh, /aria-selected="true"[^>]*aria-label="本地"[^>]*title="本地"[^>]*data-category="local"/u)
  assert.match(localZh, /aria-selected="false"[^>]*aria-label="SSH"[^>]*title="SSH"[^>]*data-category="ssh"/u)
  assert.match(localZh, /aria-selected="false"[^>]*aria-label="云端"[^>]*title="云端"[^>]*data-category="cloud"/u)
  assert.doesNotMatch(localZh, /data-category="all"/u)
  assert.doesNotMatch(localZh, /cx-workspace-tab-count|cx-workspace-section-count|cx-workspace-section-header/u)
  assert.doesNotMatch(localZh, /cx-workspace-custom-row|cx-workspace-custom-input|cx-workspace-apply-btn/u)

  // Flat list has no-workspace row at top + local directory rows.
  assert.match(localZh, /data-option-id="workspace:none"[^>]*data-selected="true"/u)
  assert.match(
    localZh,
    /data-option-id="local:\/Users\/dev\/cordisxmono"[\s\S]*?cordisxmono[\s\S]*?\/Users\/dev\/cordisxmono/u,
  )

  // Bottom search bar sits AFTER the split main body in DOM order with dynamic Local placeholder.
  const mainPos = localZh.indexOf('class="cx-workspace-main"')
  const searchPos = localZh.indexOf('class="cx-workspace-search"')
  assert.ok(mainPos > 0 && searchPos > mainPos, 'bottom search bar must follow main split body')
  assert.match(localZh, /type="search"[^>]*role="combobox"[^>]*placeholder="搜索本地项目"/u)

  // English localization check.
  const localEn = renderToStaticMarkup(React.createElement(WorkspacePicker, { ...baseProps, t: tEn }))
  assert.match(localEn, /class="cx-workspace-name">No workspace</u)
  assert.match(localEn, /aria-label="Local"[^>]*title="Local"/u)
  assert.match(localEn, /placeholder="Search local projects"/u)

  // Selected local directory renders clear button inside the right side of .cx-workspace-control pill (not nested in <button>, no caret).
  const populatedLocalZh = renderToStaticMarkup(
    React.createElement(WorkspacePicker, {
      ...baseProps,
      t: tZh,
      cwd: '/Users/dev/cordisxmono',
      workspace: { kind: 'local', cwd: '/Users/dev/cordisxmono', editable: true, valid: true },
    }),
  )
  assert.match(
    populatedLocalZh,
    /<span class="cx-workspace-control"[^>]*data-has-selection="true"[^>]*data-has-clear="true"[^>]*><button[^>]*class="cx-workspace-trigger"[\s\S]*?<\/button><button[^>]*class="cx-workspace-clear-btn"[^>]*aria-label="清除工作目录"[\s\S]*?<\/button><\/span>/u,
  )
  assert.doesNotMatch(populatedLocalZh, /cx-trigger-caret/u)
  assert.match(populatedLocalZh, /data-option-id="local:\/Users\/dev\/cordisxmono"[^>]*data-selected="true"/u)

  // Active SSH workspace opens directly on SSH tab with SSH placeholder and paired SSH row.
  const sshTarget = makeTarget({
    runtimeId: 'codex-ssh',
    serviceId: 'ssh-prod',
    serviceLabel: 'Prod Box',
    workspace: { kind: 'ssh', cwd: '/srv/app' },
    model: { ...makeTarget().model, hostId: 'ssh-prod' },
  })
  const sshZh = renderToStaticMarkup(
    React.createElement(WorkspacePicker, {
      ...baseProps,
      t: tZh,
      matchedTarget: sshTarget,
      workspace: { kind: 'ssh', cwd: '/srv/app', editable: false, valid: true },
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
  assert.match(sshZh, /aria-selected="true"[^>]*data-category="ssh"/u)
  assert.match(sshZh, /placeholder="搜索 SSH"/u)
  assert.match(sshZh, /Prod Box[\s\S]*?\/srv\/app[\s\S]*?data-status="connected"/u)

  // Disconnected SSH workspace opens on SSH tab and surfaces honest disconnected status row.
  const disconnectedZh = renderToStaticMarkup(
    React.createElement(WorkspacePicker, {
      ...baseProps,
      t: tZh,
      workspace: { kind: 'disconnected-remote', cwd: '/srv/offline-app', editable: false, valid: false },
    }),
  )
  assert.match(disconnectedZh, /data-workspace-kind="disconnected-remote"/u)
  assert.match(disconnectedZh, /aria-selected="true"[^>]*data-category="ssh"/u)
  assert.match(disconnectedZh, /\/srv\/offline-app[\s\S]*?data-status="disconnected"/u)

  // Active Cloud workspace opens on Cloud tab with Cloud placeholder and cloud row.
  const cloudTarget = makeTarget({
    runtimeId: 'codex-cloud',
    runtimeLabel: 'Codex Cloud',
    serviceId: 'cloud-us',
    serviceLabel: 'US West',
    workspace: { kind: 'cloud', environment: 'US West', projectName: 'miniapp-mono', cwd: '/workspace/miniapp-mono' },
    model: { ...makeTarget().model, hostId: 'cloud-us-1', ref: { providerId: 'cloud-us', modelId: 'gpt-5.4' } },
  })
  const cloudZh = renderToStaticMarkup(
    React.createElement(WorkspacePicker, {
      ...baseProps,
      t: tZh,
      matchedTarget: cloudTarget,
      cloudOptions: [
        {
          id: 'cloud-1',
          hostId: 'cloud-us-1',
          name: 'miniapp-mono',
          environment: 'US West',
          cwd: '/workspace/miniapp-mono',
          runtimeId: 'codex-cloud',
          runtimeLabel: 'Codex Cloud',
          serviceLabels: ['US West'],
          connected: true,
        },
      ],
    }),
  )
  assert.match(cloudZh, /aria-selected="true"[^>]*data-category="cloud"/u)
  assert.match(cloudZh, /placeholder="搜索云端"/u)
  assert.match(cloudZh, /miniapp-mono[\s\S]*?data-status="connected"/u)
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
  const [css, settingsCss, pickerSource] = await Promise.all([
    readFile(new URL('../src/workspace-picker.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-settings.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/workspace-picker.tsx', import.meta.url), 'utf8'),
  ])
  assert.doesNotMatch(css, /!important/u)
  assert.doesNotMatch(css, /\.cxr-|\.cxh-/u)
  assert.match(css, /:focus-visible/u)
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/u)
  assert.match(css, /@media\s*\(forced-colors:\s*active\)/u)

  // Fixed popover box dimensions prevent top-anchored jumps when switching between populated and empty tabs.
  assert.match(css, /\.cx-composer-menu\.cx-workspace-menu\s*\{[\s\S]*?width:\s*min\(372px/u)
  assert.match(css, /\.cx-composer-menu\.cx-workspace-menu\s*\{[\s\S]*?height:\s*min\(296px/u)
  assert.doesNotMatch(settingsCss, /\.cx-workspace-menu\s*\{|\.cx-workspace-option\s*\{/u)

  // Single-line horizontal flex option rows with non-shrinking height, centered leading icon, and right-side small path.
  assert.match(
    css,
    /\.cx-workspace-option\s*\{[\s\S]*?display:\s*flex;[\s\S]*?align-items:\s*center;[\s\S]*?flex:\s*0 0 auto;/u,
  )
  assert.match(css, /\.cx-workspace-option-name\[data-has-sub="true"\]\s*\{[\s\S]*?max-width:\s*45%;/u)
  assert.match(css, /\.cx-workspace-option-sub\s*\{[\s\S]*?flex:\s*1 1 0;[\s\S]*?min-width:\s*0;/u)
  assert.doesNotMatch(pickerSource, /cx-workspace-option-text|cx-model-option/u)

  // Opening effect must depend only on `open` so parent re-renders never snap an active SSH/Cloud tab back to Local.
  assert.match(pickerSource, /initialCategoryRef\.current = initialCategory/u)
  assert.match(pickerSource, /searchInputRef\.current\?\.focus\(\{\s*preventScroll:\s*true\s*\}\)/u)
})
