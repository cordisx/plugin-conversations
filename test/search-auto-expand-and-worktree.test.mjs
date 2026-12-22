import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const StatusBadge = el('span')
export const Select = el('div')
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
const { ConversationList } = await import('../src/conversation-list.tsx')
const { messages } = await import('../src/locales.ts')
const { emptyOrganizationState, PROJECTS_ROOT_SECTION_ID } = await import('../src/organization.ts')
const { scopeRuntimeTargetsToSession, workspaceDisplayName } = await import('../src/runtime-targets.ts')

const makeT = (lang = 0) => {
  const dict = messages(lang)
  return (k, params) => {
    let text = dict[k] ?? k
    if (params) {
      for (const [pk, pv] of Object.entries(params)) text = text.replaceAll(`{${pk}}`, String(pv))
    }
    return text
  }
}

test('workspaceDisplayName resolves Antigravity worktree repo names and preserves UUID swarm leaves', () => {
  assert.equal(
    workspaceDisplayName('/Users/dev/.gemini/antigravity/worktrees/cordisxmono/pull_latest_code'),
    'cordisxmono',
  )
  assert.equal(
    workspaceDisplayName('/Users/dev/.gemini/antigravity/worktrees/d6785294-4a13-4e7a-8e6e-54224c85fea9/swarm-worker'),
    'swarm-worker',
  )
  assert.equal(workspaceDisplayName('/Users/dev/.codex/worktrees/48d3/miniapp-mono'), 'miniapp-mono')
})

test('ConversationList auto-expands collapsed project root and child groups during search without mutating org state', () => {
  const sessions = [
    {
      contract: 'cordisx.platform-session/v1',
      schemaVersion: 1,
      ref: { providerId: 'agy-local', remoteSessionId: 'd6785294-4a13-4e7a-8e6e-54224c85fea9' },
      hostId: 'agy-local',
      model: { providerId: 'agy-local', modelId: 'gemini' },
      cwd: '/Users/dev/.gemini/antigravity/worktrees/cordisxmono/pull_latest_code',
      projectName: 'cordisxmono',
      state: 'active',
      title: 'Pull Latest Code',
      updatedAt: '2026-12-22T20:53:22.035Z',
    },
  ]
  const org = {
    ...emptyOrganizationState(),
    collapsedSections: {
      [PROJECTS_ROOT_SECTION_ID]: true,
      'project:cordisxmono': true,
    },
  }
  const baseProps = {
    t: makeT(0),
    sessions,
    models: [],
    runtimeTargets: [],
    org,
    creating: false,
    busy: false,
    catalogLoaded: true,
    unavailable: false,
    hasMore: false,
    canCreate: true,
    canTaskControl: false,
    archivedOpen: false,
    onArchivedOpenChange: () => {},
    onFilterChange: () => {},
    onOpenCreate: () => {},
    onSelectSession: () => {},
    onArchiveOrRestore: () => {},
    onGroupModeChange: () => {},
    onToggleSectionCollapsed: () => {},
    onTogglePin: () => {},
    onSetSessionGroup: () => {},
    onCreateGroupAndMove: () => {},
    onSetSessionTags: () => {},
    onMoveSession: () => {},
    onMoveSessionByDelta: () => {},
  }

  const collapsedHtml = renderToStaticMarkup(React.createElement(ConversationList, { ...baseProps, filter: '' }))
  assert.doesNotMatch(collapsedHtml, /Pull Latest Code/u)

  const searchHtml = renderToStaticMarkup(React.createElement(ConversationList, { ...baseProps, filter: 'pull' }))
  assert.match(searchHtml, /Pull Latest Code/u)
  assert.equal(org.collapsedSections[PROJECTS_ROOT_SECTION_ID], true)
  assert.equal(org.collapsedSections['project:cordisxmono'], true)
})

test('scopeRuntimeTargetsToSession isolates local provider targets from remote Mesh targets', () => {
  const mk = (serviceId, providerId, hostId, label) => ({
    serviceId,
    serviceLabel: label,
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    hostId,
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      ref: { providerId, modelId: 'gpt-5-codex' },
      hostId,
      label: 'gpt-5-codex',
      isDefault: true,
      features: ['text'],
    },
  })
  const targets = [
    mk('openai', 'openai', 'local', 'openai'),
    mk('agent-plan', 'agent-plan', 'local', 'Agent Plan'),
    mk('mesh:node_aaa:openai', 'mesh:node_aaa:openai', 'node_aaa', '三介 · openai'),
    mk('mesh:node_bbb:agent-plan', 'mesh:node_bbb:agent-plan', 'node_bbb', '二介 · agent-plan'),
  ]
  const localOnly = scopeRuntimeTargetsToSession(targets, 'openai')
  assert.deepEqual(localOnly.map(t => t.serviceId), ['openai', 'agent-plan'])

  const meshOnly = scopeRuntimeTargetsToSession(targets, 'mesh:node_aaa:openai')
  assert.deepEqual(meshOnly.map(t => t.serviceId), ['mesh:node_aaa:openai'])
})
