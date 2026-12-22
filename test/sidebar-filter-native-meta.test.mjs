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

const { createConversationSidebarFilterRegistry } = await import('../src/conversation-sidebar-filter-contract.ts')
const { ConversationList } = await import('../src/conversation-list.tsx')
const { messages } = await import('../src/locales.ts')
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
const { emptyOrganizationState } = await import('../src/organization.ts')
const { resolveSidebarCatalogMeta } = await import('../src/use-sidebar-filters.ts')

function makeSession(id, overrides = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: overrides.providerId ?? 'openai', remoteSessionId: id },
    hostId: overrides.hostId ?? 'local',
    model: { providerId: overrides.providerId ?? 'openai', modelId: 'gpt-5-codex' },
    cwd: overrides.cwd ?? '/repo/demo',
    state: 'active',
    title: overrides.title ?? `Session ${id}`,
    updatedAt: overrides.updatedAt ?? '2026-12-22T12:00:00.000Z',
    ...(overrides.pinned !== undefined ? { pinned: overrides.pinned } : {}),
    ...(overrides.groupName ? { groupName: overrides.groupName } : {}),
    ...(overrides.projectName ? { projectName: overrides.projectName } : {}),
  }
}

test('resolveSidebarCatalogMeta keeps filtered server metadata when active filters are server-backed', () => {
  const baseGroups = [{ id: 'ng:all', name: 'All Group', sessionCount: 10 }]
  const baseProjects = [{ id: 'np:all', name: 'All Project', sessionCount: 10 }]
  const filteredGroups = [{ id: 'ng:filtered', name: 'Filtered Group', sessionCount: 3 }]
  const filteredProjects = [{ id: 'np:filtered', name: 'Filtered Project', sessionCount: 2 }]

  const inactive = resolveSidebarCatalogMeta({
    sidebarFiltersActive: false,
    allActiveFiltersServerBacked: false,
    nativeGroups: baseGroups,
    nativeProjects: baseProjects,
    ungroupedCount: 12,
  })
  assert.deepEqual(inactive.nativeGroups, baseGroups)
  assert.equal(inactive.ungroupedCount, 12)

  const serverFiltered = resolveSidebarCatalogMeta({
    sidebarFiltersActive: true,
    serverQueryProviderIds: ['openai'],
    allActiveFiltersServerBacked: true,
    nativeGroups: baseGroups,
    nativeProjects: baseProjects,
    ungroupedCount: 12,
    serverFilterMeta: { nativeGroups: filteredGroups, nativeProjects: filteredProjects, ungroupedCount: 4 },
  })
  assert.deepEqual(serverFiltered.nativeGroups, filteredGroups)
  assert.deepEqual(serverFiltered.nativeProjects, filteredProjects)
  assert.equal(serverFiltered.ungroupedCount, 4)

  const clientOnly = resolveSidebarCatalogMeta({
    sidebarFiltersActive: true,
    serverQueryProviderIds: ['openai'],
    allActiveFiltersServerBacked: false,
    nativeGroups: baseGroups,
    nativeProjects: baseProjects,
    serverFilterMeta: { nativeGroups: filteredGroups, nativeProjects: filteredProjects, ungroupedCount: 4 },
  })
  assert.deepEqual(clientOnly, { nativeGroups: [], nativeProjects: [] })

  const missingMeta = resolveSidebarCatalogMeta({
    sidebarFiltersActive: true,
    serverQueryProviderIds: ['openai'],
    allActiveFiltersServerBacked: true,
    nativeGroups: baseGroups,
    nativeProjects: baseProjects,
  })
  assert.deepEqual(missingMeta, { nativeGroups: [], nativeProjects: [] })
})

test('ConversationList renders server-filtered nativeGroups and nativeProjects when mesh:device filter is active', () => {
  const registry = createConversationSidebarFilterRegistry()
  const sessions = [
    makeSession('s-pin', { title: 'Pinned Local', pinned: true }),
    makeSession('s-recent', { title: 'Recent Local' }),
  ]
  const html = renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: makeT(0),
      sessions,
      nativeGroups: [{ id: 'ng:unfiltered', name: 'ShouldNotShow', sessionCount: 9 }],
      nativeProjects: [],
      ungroupedCount: 20,
      serverFilterMeta: {
        nativeGroups: [{ id: 'ng:history', name: '历史', sessionCount: 5 }],
        nativeProjects: [{ id: 'np:miniappmono', name: 'miniappmono', sessionCount: 4 }],
        ungroupedCount: 7,
      },
      models: [],
      runtimeTargets: [
        {
          serviceId: 'openai',
          serviceLabel: 'Codex',
          runtimeId: 'codex',
          runtimeLabel: 'Codex',
          hostId: 'local',
          model: {
            contract: 'cordisx.platform-model/v1',
            schemaVersion: 1,
            ref: { providerId: 'openai', modelId: 'gpt-5-codex' },
            hostId: 'local',
            label: 'gpt-5-codex',
            isDefault: true,
            features: ['text'],
          },
        },
        {
          serviceId: 'mesh:node_1234567890abcdef12345678:codex',
          serviceLabel: 'miniapp-gear · openai',
          runtimeId: 'codex',
          runtimeLabel: 'Codex',
          hostId: 'node_1234567890abcdef12345678',
          model: {
            contract: 'cordisx.platform-model/v1',
            schemaVersion: 1,
            ref: { providerId: 'mesh:node_1234567890abcdef12345678:codex', modelId: 'gpt-5-codex' },
            hostId: 'node_1234567890abcdef12345678',
            label: 'gpt-5-codex',
            isDefault: false,
            features: ['text'],
          },
        },
      ],
      org: emptyOrganizationState(),
      creating: false,
      filter: '',
      meshNodeFilter: { kind: 'local' },
      sidebarFilterRegistry: registry,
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
    }),
  )
  assert.match(html, /历史/u)
  assert.match(html, /miniappmono/u)
  assert.doesNotMatch(html, /ShouldNotShow/u)
})
