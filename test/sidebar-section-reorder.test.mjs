import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const StatusBadge = el('span')
export const BrandIcon = el('span')
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content }) => React.createElement('div', null, trigger, open ? content : null)
export const Input = ({ value, onChange, ...rest }) => React.createElement('input', { value: value ?? '', onChange: () => {}, ...rest })
export const Switch = ({ checked, ...rest }) => React.createElement('button', { role: 'switch', 'aria-checked': checked, ...rest })
export const IconButton = ({ label, ...rest }) => React.createElement('button', { 'aria-label': label, ...rest })
export const Select = ({ value, options = [], ...rest }) => React.createElement('div', { role: 'combobox', 'data-value': value, ...rest }, options.map(o => o.label).join('|'))
export const Text = ({ as = 'span', children, ...rest }) => React.createElement(as, rest, children)
export function useDialog() { return {} }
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

const {
  buildConversationSections,
  createGroup,
  customGroupSectionId,
  deleteGroup,
  emptyOrganizationState,
  PINNED_SECTION_ID,
  reorderSections,
  sortSectionsByManualOrder,
} = await import('../src/organization.ts')
const { OrganizationStore } = await import('../src/organization-store.ts')
const { computeSectionDropTarget } = await import('../src/use-sidebar-section-drag.ts')
const { ConversationList } = await import('../src/conversation-list.tsx')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const tZh = k => dictZh[k] ?? k

function makeSession(id, extra = {}) {
  return {
    ref: { providerId: 'openai', remoteSessionId: id },
    title: id,
    model: { providerId: 'openai', modelId: 'gpt-5' },
    cwd: '/repo',
    state: 'idle',
    updatedAt: '2026-12-26T00:00:00.000Z',
    ...extra,
  }
}

test('sortSectionsByManualOrder keeps __pinned__ first and preserves natural order for unlisted sections', () => {
  const sections = [
    { id: 'custom:a' },
    { id: 'native-group:game' },
    { id: 'native-group:history' },
    { id: PINNED_SECTION_ID },
    { id: 'custom:' },
  ]
  const sorted = sortSectionsByManualOrder(sections, ['native-group:history', 'custom:', 'custom:a'])
  assert.deepEqual(
    sorted.map(s => s.id),
    [PINNED_SECTION_ID, 'native-group:history', 'custom:', 'custom:a', 'native-group:game'],
  )
})

test('reorderSections moves sections, refuses __pinned__, preserves hidden IDs, and prunes on deleteGroup', () => {
  let org = emptyOrganizationState()
  const g1 = createGroup(org, 'Alpha')
  org = g1.state
  const g2 = createGroup(org, 'Beta')
  org = g2.state
  const g1Id = customGroupSectionId(g1.group.id)
  const g2Id = customGroupSectionId(g2.group.id)

  // Moving __pinned__ is a no-op
  const pinnedAttempt = reorderSections(org, {
    mode: 'custom',
    sectionId: PINNED_SECTION_ID,
    targetIndex: 1,
    visibleSectionIds: [PINNED_SECTION_ID, g1Id, g2Id],
  })
  assert.equal(pinnedAttempt, org)

  // Move Beta before Alpha, preserving a hidden native group ID
  org = { ...org, sectionOrder: { custom: ['native-group:hidden-one', g1Id, g2Id] } }
  org = reorderSections(org, {
    mode: 'custom',
    sectionId: g2Id,
    targetIndex: 0,
    visibleSectionIds: [g1Id, g2Id],
  })
  assert.deepEqual(org.sectionOrder?.custom, [g2Id, g1Id, 'native-group:hidden-one'])

  // buildConversationSections respects sectionOrder per mode while keeping __pinned__ first
  const sessions = [
    makeSession('s-pinned'),
    makeSession('s-alpha'),
    makeSession('s-beta'),
  ]
  org = {
    ...org,
    sessions: {
      '["openai","s-pinned"]': { ref: { providerId: 'openai', remoteSessionId: 's-pinned' }, pinned: true },
      '["openai","s-alpha"]': { ref: { providerId: 'openai', remoteSessionId: 's-alpha' }, groupId: g1.group.id },
      '["openai","s-beta"]': { ref: { providerId: 'openai', remoteSessionId: 's-beta' }, groupId: g2.group.id },
    },
  }
  const built = buildConversationSections({
    t: tZh,
    sessions,
    models: [],
    runtimeTargets: [],
    org,
    search: '',
  })
  assert.equal(built[0].id, PINNED_SECTION_ID)
  assert.equal(built[1].id, g2Id)
  assert.equal(built[2].id, g1Id)

  // deleteGroup prunes deleted custom group from sectionOrder
  const afterDelete = deleteGroup(org, g2.group.id)
  assert.deepEqual(afterDelete.sectionOrder?.custom, [g1Id, 'native-group:hidden-one'])
})

test('OrganizationStore round-trips sectionOrder and filters invalid entries', async () => {
  let stored
  const docs = {
    async load() {
      return {
        status: 'loaded',
        snapshot: {
          schemaVersion: 1,
          revision: 1,
          value: {
            groupMode: 'custom',
            listCollapsed: false,
            groups: [],
            sessions: {},
            archivedSessions: {},
            order: {},
            sectionOrder: {
              custom: [PINNED_SECTION_ID, 'native-group:game', 'native-group:game', '', 'native-group:history'],
              invalidMode: ['x'],
            },
            collapsedSections: {},
          },
        },
      }
    },
    async replace(req) {
      stored = req.value
      return { status: 'accepted', snapshot: { revision: 2 } }
    },
  }
  const store = await OrganizationStore.open(docs)
  assert.deepEqual(store.state.sectionOrder, {
    custom: ['native-group:game', 'native-group:history'],
  })
  await store.mutate(s =>
    reorderSections(s, {
      mode: 'custom',
      sectionId: 'native-group:history',
      targetIndex: 0,
      visibleSectionIds: ['native-group:game', 'native-group:history'],
    })
  )
  assert.deepEqual(stored.sectionOrder, {
    custom: ['native-group:history', 'native-group:game'],
  })
})

test('computeSectionDropTarget computes exact before/after slot and insertIndex', () => {
  const metrics = [
    { sectionId: 'a', top: 0, bottom: 40 },
    { sectionId: 'b', top: 40, bottom: 80 },
    { sectionId: 'c', top: 80, bottom: 120 },
  ]
  assert.deepEqual(computeSectionDropTarget(10, metrics, 'c'), {
    targetSectionId: 'a',
    position: 'before',
    insertIndex: 0,
  })
  assert.deepEqual(computeSectionDropTarget(70, metrics, 'a'), {
    targetSectionId: 'c',
    position: 'before',
    insertIndex: 1,
  })
  assert.deepEqual(computeSectionDropTarget(110, metrics, 'a'), {
    targetSectionId: 'c',
    position: 'after',
    insertIndex: 2,
  })
  assert.equal(computeSectionDropTarget(10, [metrics[0]], 'a'), null)
})

test('ConversationList marks non-pinned top-level groups as draggable when onReorderSections is provided', () => {
  const org = {
    ...emptyOrganizationState(),
    sessions: {
      '["openai","p1"]': { ref: { providerId: 'openai', remoteSessionId: 'p1' }, pinned: true },
    },
  }
  const sessions = [
    makeSession('p1'),
    makeSession('g1', { extensions: { 'cordisx.codex-group': { groupName: 'Game' } } }),
    makeSession('g2', { extensions: { 'cordisx.codex-group': { groupName: 'History' } } }),
  ]
  const html = renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: tZh,
      sessions,
      nativeGroups: [{ name: 'Game', sessionCount: 1 }, { name: 'History', sessionCount: 1 }],
      models: [],
      runtimeTargets: [],
      org,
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
      onReorderSections: () => {},
      onTogglePin: () => {},
      onSetSessionGroup: () => {},
      onSetSessionTags: () => {},
      onMoveSession: () => {},
      onMoveSessionByDelta: () => {},
    }),
  )
  assert.match(html, /data-section-reorder-id="native-group:game"/u)
  assert.match(html, /data-section-reorder-id="native-group:history"/u)
  assert.match(html, /data-section-draggable="true"/u)
  assert.doesNotMatch(html, /data-section-reorder-id="__pinned__"/u)
})
