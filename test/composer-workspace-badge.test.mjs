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
export const Popover = ({ trigger, content, open }) => React.createElement('div', null, trigger, open ? content : null)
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
const {
  buildWorkspaceBadgeTooltip,
  ComposerWorkspaceBadge,
  resolveComposerWorkspace,
} = await import('../src/composer-workspace-badge.tsx')
const { ChatComposerSubcard } = await import('../src/composer-subcard.tsx')
const { messages } = await import('../src/locales.ts')

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

function makeSession(extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: extra.providerId ?? 'openai', remoteSessionId: extra.id ?? 'sess-1' },
    hostId: extra.hostId ?? 'codex-local:openai',
    model: extra.model ?? { providerId: extra.providerId ?? 'openai', modelId: 'gpt-5.4' },
    cwd: extra.cwd ?? '',
    title: extra.title ?? 'Test session',
    state: 'active',
    ...extra,
  }
}

function makeTarget(extra = {}) {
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
    ...extra,
  }
}

test('resolveComposerWorkspace resolves local workspaces, projectName precedence, nativeProjects, and fallbackSummary', () => {
  const posix = resolveComposerWorkspace({
    session: makeSession({ cwd: '/Users/dev/cordisxmono/' }),
  })
  assert.deepEqual(posix, {
    kind: 'local',
    name: 'cordisxmono',
    path: '/Users/dev/cordisxmono/',
    copyValue: '/Users/dev/cordisxmono/',
  })

  const withProjectName = resolveComposerWorkspace({
    session: makeSession({ cwd: '/Users/dev/miniapp', projectName: 'miniapp-mono' }),
  })
  assert.deepEqual(withProjectName, {
    kind: 'local',
    name: 'miniapp-mono',
    path: '/Users/dev/miniapp',
    copyValue: '/Users/dev/miniapp',
  })

  const windows = resolveComposerWorkspace({
    session: makeSession({ cwd: 'C:\\Users\\dev\\my-app\\' }),
  })
  assert.deepEqual(windows, {
    kind: 'local',
    name: 'my-app',
    path: 'C:\\Users\\dev\\my-app\\',
    copyValue: 'C:\\Users\\dev\\my-app\\',
  })

  const fromNativeProject = resolveComposerWorkspace({
    session: makeSession({ cwd: '', projectId: 'proj-42' }),
    nativeProjects: [{ id: 'proj-42', name: 'CordisX Mono', rootPath: '/Users/dev/cordisxmono' }],
  })
  assert.deepEqual(fromNativeProject, {
    kind: 'local',
    name: 'CordisX Mono',
    path: '/Users/dev/cordisxmono',
    copyValue: '/Users/dev/cordisxmono',
  })

  const fromFallbackOnly = resolveComposerWorkspace({
    session: undefined,
    fallbackSummary: makeSession({ cwd: '/Users/dev/fallback-repo' }),
  })
  assert.deepEqual(fromFallbackOnly, {
    kind: 'local',
    name: 'fallback-repo',
    path: '/Users/dev/fallback-repo',
    copyValue: '/Users/dev/fallback-repo',
  })

  const projectOnlyNoPath = resolveComposerWorkspace({
    session: makeSession({ cwd: '', projectName: 'design-docs', cloud: false }),
  })
  assert.deepEqual(projectOnlyNoPath, {
    kind: 'local',
    name: 'design-docs',
  })
})

test('resolveComposerWorkspace resolves cloud workspaces in connected and disconnected states', () => {
  const connectedCloud = resolveComposerWorkspace({
    session: makeSession({
      cwd: '',
      projectName: 'api-service',
      cloud: { environment: 'codex-cloud-us', cwd: '/workspace/api-service', connected: true },
    }),
  })
  assert.deepEqual(connectedCloud, {
    kind: 'cloud',
    name: 'api-service',
    environment: 'codex-cloud-us',
    path: '/workspace/api-service',
    copyValue: '/workspace/api-service',
    disconnected: false,
  })

  const disconnectedCloud = resolveComposerWorkspace({
    session: makeSession({
      cwd: '',
      workspaceKind: 'cloud',
      environment: 'Sandbox-01',
      connectionState: 'disconnected',
    }),
  })
  assert.deepEqual(disconnectedCloud, {
    kind: 'cloud',
    name: 'Sandbox-01',
    environment: 'Sandbox-01',
    copyValue: 'Sandbox-01',
    disconnected: true,
  })

  const minimalCloud = resolveComposerWorkspace({
    session: makeSession({ cwd: '', cloud: true }),
  })
  assert.deepEqual(minimalCloud, {
    kind: 'cloud',
    name: '',
    disconnected: false,
  })

  const workspaceCloudDisconnected = resolveComposerWorkspace({
    session: makeSession({
      cwd: '',
      workspace: { kind: 'cloud', name: 'billing-worker', connected: false },
    }),
  })
  assert.deepEqual(workspaceCloudDisconnected, {
    kind: 'cloud',
    name: 'billing-worker',
    disconnected: true,
  })
})

test('resolveComposerWorkspace resolves paired SSH and remote workspaces (connected and disconnected)', () => {
  const sshTarget = makeTarget({
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex SSH',
    serviceId: 'ssh-codex-1',
    serviceLabel: 'openai · Prod Box',
    workspace: { kind: 'ssh', cwd: '/srv/app' },
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      hostId: 'ssh-codex-1',
      ref: { providerId: 'ssh-codex-1', modelId: 'gpt-5.4' },
      label: 'GPT-5.4',
    },
  })
  const localTarget = makeTarget()

  const connectedSsh = resolveComposerWorkspace({
    session: makeSession({
      providerId: 'ssh-codex-1',
      hostId: 'ssh-codex-1',
      cwd: '/srv/app',
    }),
    runtimeTargets: [localTarget, sshTarget],
  })
  assert.deepEqual(connectedSsh, {
    kind: 'remote',
    name: 'app',
    host: 'Prod Box',
    path: '/srv/app',
    copyValue: 'Prod Box:/srv/app',
    disconnected: false,
  })

  const disconnectedSsh = resolveComposerWorkspace({
    session: makeSession({
      providerId: 'ssh-codex-1',
      hostId: 'ssh-codex-1',
      runtimeId: 'codex-ssh',
      cwd: '/srv/app',
    }),
    runtimeTargets: [localTarget],
  })
  assert.deepEqual(disconnectedSsh, {
    kind: 'remote',
    name: 'app',
    path: '/srv/app',
    copyValue: '/srv/app',
    disconnected: true,
  })

  // Older Host without runtimeTargets catalog must not falsely mark explicit SSH metadata as disconnected.
  const legacyRemote = resolveComposerWorkspace({
    session: makeSession({
      cwd: '',
      sshHost: 'dev-box',
      remoteCwd: '/opt/repo',
    }),
    runtimeTargets: [],
  })
  assert.deepEqual(legacyRemote, {
    kind: 'remote',
    name: 'repo',
    host: 'dev-box',
    path: '/opt/repo',
    copyValue: 'dev-box:/opt/repo',
    disconnected: false,
  })

  const explicitOfflineRemote = resolveComposerWorkspace({
    session: makeSession({
      cwd: '',
      remoteWorkspace: { kind: 'ssh', host: 'gpu-1', path: '/data/train', status: 'offline' },
    }),
  })
  assert.deepEqual(explicitOfflineRemote, {
    kind: 'remote',
    name: 'train',
    host: 'gpu-1',
    path: '/data/train',
    copyValue: 'gpu-1:/data/train',
    disconnected: true,
  })
})

test('resolveComposerWorkspace falls back cleanly to none when no workspace or project is attached', () => {
  assert.deepEqual(resolveComposerWorkspace({}), { kind: 'none' })
  assert.deepEqual(resolveComposerWorkspace({ session: makeSession({ cwd: '' }) }), { kind: 'none' })
  assert.deepEqual(resolveComposerWorkspace({ session: makeSession({ cwd: '   ' }) }), { kind: 'none' })
})

test('ComposerWorkspaceBadge SSR renders local, cloud, remote (connected & disconnected), and empty states in ZH and EN', () => {
  const tZh = makeT(0)
  const tEn = makeT(1)

  const noneZh = renderToStaticMarkup(React.createElement(ComposerWorkspaceBadge, { t: tZh }))
  assert.match(noneZh, /<span[^>]*class="cx-workspace-badge"[^>]*role="status"/u)
  assert.match(noneZh, /data-workspace-kind="none"/u)
  assert.match(noneZh, /无工作项目/u)
  assert.doesNotMatch(noneZh, /cx-workspace-badge-copyable/u)

  const noneEn = renderToStaticMarkup(
    React.createElement(ComposerWorkspaceBadge, { t: tEn, session: makeSession({ cwd: '' }) }),
  )
  assert.match(noneEn, /No workspace/u)

  const localZh = renderToStaticMarkup(
    React.createElement(ComposerWorkspaceBadge, {
      t: tZh,
      session: makeSession({ cwd: '/Users/dev/cordisxmono' }),
    }),
  )
  assert.match(localZh, /<button[^>]*class="cx-workspace-badge cx-workspace-badge-copyable"/u)
  assert.match(localZh, /data-workspace-kind="local"/u)
  assert.match(localZh, />cordisxmono</u)
  assert.match(localZh, /\/Users\/dev\/cordisxmono/u)
  assert.doesNotMatch(localZh, /cx-workspace-badge-dot/u)

  const cloudZh = renderToStaticMarkup(
    React.createElement(ComposerWorkspaceBadge, {
      t: tZh,
      session: makeSession({
        cwd: '',
        cloud: { environment: 'Codex Cloud', cwd: '/workspace/miniapp-mono' },
      }),
    }),
  )
  assert.match(cloudZh, /data-workspace-kind="cloud"/u)
  assert.match(cloudZh, /cx-workspace-badge-tag">云端</u)
  assert.match(cloudZh, /cx-workspace-badge-name">miniapp-mono</u)
  assert.doesNotMatch(cloudZh, /cx-workspace-badge-dot/u)

  const cloudFallbackEn = renderToStaticMarkup(
    React.createElement(ComposerWorkspaceBadge, {
      t: tEn,
      session: makeSession({ cwd: '', cloud: true }),
    }),
  )
  assert.match(cloudFallbackEn, /data-workspace-kind="cloud"/u)
  assert.match(cloudFallbackEn, /Cloud workspace/u)

  const disconnectedRemoteZh = renderToStaticMarkup(
    React.createElement(ComposerWorkspaceBadge, {
      t: tZh,
      session: makeSession({
        cwd: '/srv/app',
        sshHost: 'Prod Box',
        connectionState: 'disconnected',
      }),
    }),
  )
  assert.match(disconnectedRemoteZh, /data-workspace-kind="remote"/u)
  assert.match(disconnectedRemoteZh, /data-disconnected="true"/u)
  assert.match(disconnectedRemoteZh, /cx-workspace-badge-tag">Prod Box</u)
  assert.match(disconnectedRemoteZh, /cx-workspace-badge-name">app</u)
  assert.match(disconnectedRemoteZh, /cx-workspace-badge-dot/u)
  assert.match(disconnectedRemoteZh, /已断开/u)

  const tooltipCopied = buildWorkspaceBadgeTooltip(
    { kind: 'local', name: 'cordisxmono', path: '/Users/dev/cordisxmono', copyValue: '/Users/dev/cordisxmono' },
    tEn,
    true,
  )
  assert.equal(tooltipCopied, '/Users/dev/cordisxmono\nCopied')
})

test('ChatComposerSubcard places ComposerWorkspaceBadge on the left opposite RuntimeIconSwitcher on the right', () => {
  const tZh = makeT(0)
  const localTarget = makeTarget()
  const session = makeSession({ cwd: '/Users/dev/cordisxmono' })
  const html = renderToStaticMarkup(
    React.createElement(ChatComposerSubcard, {
      t: tZh,
      chat: { ...session, turns: [] },
      catalogSessions: [session],
      target: session.ref,
      runtimeTargets: [localTarget],
      selection: { providerId: 'openai', modelId: 'gpt-5.4', hostId: 'codex-local:openai' },
      busy: false,
      buildTargetSelection: () => ({ providerId: 'openai', modelId: 'gpt-5.4' }),
      onSelectionChange: () => undefined,
    }),
  )
  assert.match(
    html,
    /<div class="cx-composer-subcard">[\s\S]*?<div class="cx-composer-subcard-left">[\s\S]*?cx-workspace-badge[\s\S]*?cordisxmono[\s\S]*?<\/div><div class="cx-composer-subcard-right">[\s\S]*?cx-subcard-runtime-btn/u,
  )
})

test('workspace badge CSS, module line budgets, and locale keys satisfy repository contracts', async () => {
  const [badgeSrc, badgeCss, chatPaneSrc, localesWorkspaceSrc] = await Promise.all([
    readFile(new URL('../src/composer-workspace-badge.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-workspace-badge.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/locales-workspace.ts', import.meta.url), 'utf8'),
  ])

  assert.ok(badgeSrc.split('\n').length <= 260, 'src/composer-workspace-badge.tsx must stay <= 260 lines')
  assert.ok(badgeCss.split('\n').length <= 120, 'src/composer-workspace-badge.css must stay <= 120 lines')
  assert.ok(chatPaneSrc.split('\n').length <= 1000, 'src/chat-pane.tsx must stay <= 1000 lines')

  assert.doesNotMatch(badgeCss, /!important/u)
  assert.match(badgeCss, /text-overflow:\s*ellipsis/u)
  assert.match(badgeCss, /prefers-reduced-motion:\s*reduce/u)
  assert.match(badgeCss, /pointer:\s*coarse/u)
  assert.match(badgeCss, /forced-colors:\s*active/u)

  const hostPattern = /^[a-z0-9][a-z0-9._-]{0,95}$/u
  for (const match of localesWorkspaceSrc.matchAll(/'([^']+)'\s*:/gu)) {
    assert.match(match[1], hostPattern, `invalid locale key: ${match[1]}`)
  }
})
