import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className }) => React.createElement('span', { className, 'data-icon': name })
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const StatusBadge = el('span')
export const Select = el('div')
export const SelectionRail = el('div')
export const Dialog = ({ open, title, description, children, actions }) =>
  open ? React.createElement('div', { role: 'dialog' }, title, description, children, actions) : null
export const DialogProvider = el('div')
export const Card = el('div')
export const EmptyState = ({ title, description, ...props }) => React.createElement('div', { 'data-ui': 'empty-state', ...props }, title, description)
export const FieldList = el('div')
export const Input = ({ value, placeholder, ...props }) => React.createElement('input', { 'data-ui': 'input', value: value ?? '', placeholder, readOnly: true, ...props })
export const Switch = ({ checked, ...props }) => React.createElement('button', { type: 'button', role: 'switch', 'aria-checked': String(Boolean(checked)), 'data-ui': 'switch', ...props })
export const IconButton = ({ icon, label, ...props }) => React.createElement('button', { type: 'button', 'aria-label': label, 'data-ui': 'icon-button', ...props }, icon)
export const Disclosure = el('div')
export const Heading = el('h2')
export const HorizontalSplitPane = el('div')
export const HoverCard = el('div')
export const PanZoomCanvas = el('div')
export const FilterToolbar = el('div')
export const IdentityVisual = el('span')
export const MarkdownEditor = el('div')
export const MarkdownViewer = el('div')
export const AttachmentPlaceholder = el('div')
export const AgentAvatar = el('span')
export const Stack = el('div')
export const Text = el('span')
export const SchemaForm = el('div')
export function defineDialog(component) { return component }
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

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { ConversationList } = await import('../src/conversation-list.tsx')
const { SectionHideRulesDialog } = await import('../src/section-hide-rules-dialog.tsx')
const { messages } = await import('../src/locales.ts')
const {
  buildConversationSections,
  createGroup,
  customGroupSectionId,
  deleteGroup,
  emptyOrganizationState,
  isSectionCollapsed,
  ORGANIZATION_DOC_ID,
  PINNED_SECTION_ID,
  setSessionGroup,
  toggleSectionCollapsed,
} = await import('../src/organization.ts')
const {
  applySectionHidingToSections,
  hiddenSubgroupSectionId,
  hideSession,
  isHiddenSubgroupSectionId,
  isSessionHiddenInSection,
  matchesSectionHideRule,
  normalizeSectionHideRulesMap,
  parentSectionIdFromHiddenSubgroup,
  setSectionHideRules,
  unhideAllInSection,
  unhideSession,
  validateSectionHideRule,
} = await import('../src/organization-hidden-rules.ts')
const { OrganizationStore } = await import('../src/organization-store.ts')
const { key } = await import('../src/session.ts')

function makeT(lang = 0) {
  const dict = messages(lang)
  return (k, vars) => {
    let text = dict[k] ?? k
    if (vars) {
      for (const [name, value] of Object.entries(vars)) {
        text = text.replaceAll(`{${name}}`, String(value))
      }
    }
    return text
  }
}

function makeSession(id, extra = {}) {
  const providerId = extra.providerId ?? 'openai'
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId, remoteSessionId: id },
    hostId: extra.hostId ?? 'codex-local',
    model: extra.model ?? { providerId, modelId: extra.modelId ?? 'gpt-5.4' },
    cwd: extra.cwd ?? '/Users/dev/cordisxmono',
    title: extra.title ?? `Chat ${id}`,
    state: 'active',
    ...extra,
  }
}

function createMemoryDocs(initial) {
  let doc = initial ? { revision: 1, schemaVersion: 1, value: structuredClone(initial) } : undefined
  return {
    get raw() {
      return doc
    },
    async load(id) {
      if (id !== ORGANIZATION_DOC_ID || !doc) return { status: 'missing', revision: 0 }
      return { status: 'loaded', snapshot: { contract: 'cordisx.owner-documents/v1', ...structuredClone(doc) } }
    },
    async replace(cmd) {
      const currentRev = doc?.revision ?? 0
      if (cmd.expectedRevision !== currentRev) return { status: 'conflict', actualRevision: currentRev }
      doc = { revision: currentRev + 1, schemaVersion: cmd.schemaVersion, value: structuredClone(cmd.value) }
      return { status: 'accepted', snapshot: { contract: 'cordisx.owner-documents/v1', ...structuredClone(doc) } }
    },
  }
}

test('hidden subgroup section ID helpers round-trip cleanly', () => {
  const hid = hiddenSubgroupSectionId(PINNED_SECTION_ID)
  assert.equal(hid, '__pinned__::__hidden__')
  assert.equal(isHiddenSubgroupSectionId(hid), true)
  assert.equal(isHiddenSubgroupSectionId(PINNED_SECTION_ID), false)
  assert.equal(parentSectionIdFromHiddenSubgroup(hid), PINNED_SECTION_ID)
  assert.equal(parentSectionIdFromHiddenSubgroup('custom:'), undefined)
})

test('validateSectionHideRule enforces device-only remote/local modes, pattern presence, and regex validity', () => {
  assert.deepEqual(validateSectionHideRule({ target: 'device', match: 'remote', pattern: '' }), { valid: true })
  assert.deepEqual(validateSectionHideRule({ target: 'device', match: 'local', pattern: '' }), { valid: true })
  assert.deepEqual(validateSectionHideRule({ target: 'title', match: 'remote', pattern: '' }), {
    valid: false,
    reason: 'invalid-match',
  })
  assert.deepEqual(validateSectionHideRule({ target: 'title', match: 'contains', pattern: '  ' }), {
    valid: false,
    reason: 'empty',
  })
  assert.deepEqual(validateSectionHideRule({ target: 'title', match: 'regex', pattern: '[unclosed' }), {
    valid: false,
    reason: 'invalid-regex',
  })
  assert.deepEqual(validateSectionHideRule({ target: 'model', match: 'exact', pattern: 'gpt-5.4' }), { valid: true })
  const normalized = normalizeSectionHideRulesMap({
    __pinned__: [
      { id: 'r1', enabled: true, target: 'device', match: 'remote', pattern: 'ignored' },
      { id: 'r1', enabled: false, target: 'title', match: 'contains', pattern: 'dup' },
      { id: 'bad', enabled: true, target: 'title', match: 'local', pattern: '' },
      { id: 'empty', enabled: true, target: 'cwd', match: 'contains', pattern: '' },
    ],
  })
  assert.equal(normalized.__pinned__.length, 1)
  assert.equal(normalized.__pinned__[0].pattern, '')
})

test('matchesSectionHideRule handles all 6 targets and precedence overrides work', () => {
  const local = makeSession('local-1', {
    title: 'Main Task',
    cwd: '/Users/dev/cordisxmono',
    modelId: 'gpt-5.4',
    runtimeId: 'codex-local',
    runtimeLabel: 'Codex',
  })
  const remote = makeSession('remote-1', {
    providerId: 'mesh:yijie-mac:openai',
    hostId: 'codex-yijie',
    title: 'Scratchpad notes',
    cwd: '/Users/yijie/tmp',
    modelId: 'claude-4.5',
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
  })
  const meshCatalog = {
    hasMeshPeers: true,
    peers: [{ nodeId: 'yijie-mac', displayName: 'yijie-mac', groups: [], status: 'online', available: true }],
    byNodeId: new Map([
      ['yijie-mac', { nodeId: 'yijie-mac', displayName: 'yijie-mac', groups: [], status: 'online', available: true }],
    ]),
    groups: [],
  }
  const org = emptyOrganizationState()
  const baseRule = (over) => ({ id: 'r', enabled: true, pattern: '', ...over })

  assert.equal(
    matchesSectionHideRule(baseRule({ target: 'device', match: 'remote' }), remote, org, [], meshCatalog),
    true,
  )
  assert.equal(
    matchesSectionHideRule(baseRule({ target: 'device', match: 'remote' }), local, org, [], meshCatalog),
    false,
  )
  assert.equal(
    matchesSectionHideRule(baseRule({ target: 'device', match: 'local' }), local, org, [], meshCatalog),
    true,
  )
  assert.equal(
    matchesSectionHideRule(
      baseRule({ target: 'device', match: 'exact', pattern: 'yijie-mac' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )
  assert.equal(
    matchesSectionHideRule(
      baseRule({ target: 'title', match: 'regex', pattern: '^scratch' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )
  assert.equal(
    matchesSectionHideRule(
      baseRule({ target: 'cwd', match: 'contains', pattern: '/tmp' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )
  assert.equal(
    matchesSectionHideRule(
      baseRule({ target: 'runtime', match: 'exact', pattern: 'claude-code' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )
  assert.equal(
    matchesSectionHideRule(
      baseRule({ target: 'provider', match: 'prefix', pattern: 'mesh:yijie' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )
  assert.equal(
    matchesSectionHideRule(
      baseRule({ target: 'model', match: 'exact', pattern: 'claude-4.5' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )

  // Precedence: manual hide > explicit show override > section rule.
  let ruled = setSectionHideRules(org, PINNED_SECTION_ID, [
    { id: 'hide-remote', enabled: true, target: 'device', match: 'remote', pattern: '' },
  ])
  assert.deepEqual(
    isSessionHiddenInSection({
      org: ruled,
      sectionId: PINNED_SECTION_ID,
      session: remote,
      runtimeTargets: [],
      meshCatalog,
    }),
    { hidden: true, reason: 'rule', matchedByRule: true },
  )
  // Unhide rule-matched item sets hidden=false override.
  ruled = unhideSession(ruled, remote.ref, true)
  assert.equal(ruled.sessions[key(remote.ref)].hidden, false)
  assert.deepEqual(
    isSessionHiddenInSection({
      org: ruled,
      sectionId: PINNED_SECTION_ID,
      session: remote,
      runtimeTargets: [],
      meshCatalog,
    }),
    { hidden: false, matchedByRule: true },
  )
  // Manual hide on local overrides lack of rule.
  ruled = hideSession(ruled, local.ref)
  assert.deepEqual(
    isSessionHiddenInSection({
      org: ruled,
      sectionId: PINNED_SECTION_ID,
      session: local,
      runtimeTargets: [],
      meshCatalog,
    }),
    { hidden: true, reason: 'manual', matchedByRule: false },
  )
  // unhideAllInSection clears manual and sets override on rule-matched.
  ruled = unhideAllInSection(ruled, [local, remote], new Set([key(remote.ref)]))
  assert.equal(ruled.sessions[key(local.ref)].hidden, undefined)
  assert.equal(ruled.sessions[key(remote.ref)].hidden, false)
})

test('OrganizationStore persists hidden flags, sectionHideRules, expanded hidden subgroups, and cleans up on deleteGroup', async () => {
  const docs = createMemoryDocs({ futureRootField: 'keep-me' })
  const store = await OrganizationStore.open(docs)
  const local = makeSession('loc-1', { pinned: true })
  let saved = await store.mutate(state => {
    const created = createGroup(state, 'Work', () => 'grp-work')
    const sectionId = customGroupSectionId('grp-work')
    let next = setSessionGroup(created.state, local.ref, 'grp-work')
    next = hideSession(next, local.ref)
    next = setSectionHideRules(next, sectionId, [
      { id: 'r-remote', enabled: true, target: 'device', match: 'remote', pattern: '' },
    ])
    next = toggleSectionCollapsed(next, hiddenSubgroupSectionId(sectionId))
    return next
  })

  // Hidden subgroup defaults to collapsed=true, toggling makes it false and persists it!
  const hiddenId = hiddenSubgroupSectionId(customGroupSectionId('grp-work'))
  assert.equal(isSectionCollapsed(saved, hiddenId), true === false)
  assert.equal(docs.raw.value.futureRootField, 'keep-me')
  assert.equal(docs.raw.value.collapsedSections[hiddenId], false)

  // Reopen from storage and verify round-trip fidelity.
  const reopened = await OrganizationStore.open(docs)
  assert.equal(reopened.state.sessions[key(local.ref)].hidden, true)
  assert.equal(reopened.state.sectionHideRules[customGroupSectionId('grp-work')].length, 1)
  assert.equal(isSectionCollapsed(reopened.state, hiddenId), false)
  assert.equal(isSectionCollapsed(reopened.state, hiddenSubgroupSectionId(PINNED_SECTION_ID)), true)

  // deleteGroup cleans up rules and hidden subgroup collapsed state.
  const afterDelete = deleteGroup(reopened.state, 'grp-work')
  assert.equal(afterDelete.sectionHideRules, undefined)
  assert.equal(afterDelete.collapsedSections[hiddenId], undefined)
})

test('applySectionHidingToSections & ConversationList render fixed collapsed 已隐藏 subgroup with zero counts', () => {
  const t = makeT(0)
  const localPin = makeSession('local-pin', { pinned: true, title: 'Local Pinned' })
  const remotePin = makeSession('remote-pin', {
    pinned: true,
    providerId: 'mesh:yijie-mac:openai',
    title: 'Remote Pinned',
  })
  const org = setSectionHideRules(emptyOrganizationState(), PINNED_SECTION_ID, [
    { id: 'r1', enabled: true, target: 'device', match: 'remote', pattern: '' },
  ])
  const raw = buildConversationSections({
    sessions: [localPin, remotePin],
    org,
    models: [],
    runtimeTargets: [],
    t,
  })
  const split = applySectionHidingToSections({ sections: raw, org, runtimeTargets: [] })
  const pinned = split.find(s => s.id === PINNED_SECTION_ID)
  assert.equal(pinned.items.length, 1)
  assert.equal(pinned.hiddenItems.length, 1)
  assert.equal(pinned.hiddenItems[0].ref.remoteSessionId, 'remote-pin')

  const noop = () => {}
  const baseProps = {
    t,
    sessions: [localPin, remotePin],
    nativeGroups: [],
    nativeProjects: [],
    models: [],
    runtimeTargets: [],
    org,
    creating: false,
    filter: '',
    busy: false,
    catalogLoaded: true,
    loadingMore: false,
    unavailable: false,
    hasMore: false,
    canCreate: true,
    canTaskControl: true,
    archivedOpen: false,
    onArchivedOpenChange: noop,
    onFilterChange: noop,
    onSearchSubmit: noop,
    onLoadMore: noop,
    onOpenCreate: noop,
    onSelectSession: noop,
    onArchiveOrRestore: noop,
    onGroupModeChange: noop,
    onCreateGroupAndMove: noop,
    onRenameGroup: noop,
    onDeleteGroup: noop,
    onToggleSectionCollapsed: noop,
    onTogglePin: noop,
    onSetSessionGroup: noop,
    onSetSessionTags: noop,
    onMoveSession: noop,
    onMoveSessionByDelta: noop,
  }

  // Collapsed by default: hidden subgroup header is visible, remote card is NOT rendered, no numeric count!
  const collapsedHtml = renderToStaticMarkup(React.createElement(ConversationList, baseProps))
  assert.match(collapsedHtml, /data-hidden-subgroup="__pinned__::__hidden__"/u)
  assert.match(collapsedHtml, /data-hidden-collapsed="true"/u)
  assert.match(collapsedHtml, /已隐藏/u)
  assert.doesNotMatch(collapsedHtml, /cx-group-count/u)
  assert.doesNotMatch(collapsedHtml, /Remote Pinned/u)

  // Expanded: remote card renders inside hidden subgroup.
  const expandedOrg = toggleSectionCollapsed(org, hiddenSubgroupSectionId(PINNED_SECTION_ID))
  const expandedHtml = renderToStaticMarkup(React.createElement(ConversationList, { ...baseProps, org: expandedOrg }))
  assert.match(expandedHtml, /data-hidden-collapsed="false"/u)
  assert.match(expandedHtml, /Remote Pinned/u)

  // Search auto-expands hidden subgroup so hidden sessions remain discoverable.
  const searchHtml = renderToStaticMarkup(
    React.createElement(ConversationList, { ...baseProps, filter: 'Remote Pinned' }),
  )
  assert.match(searchHtml, /data-hidden-collapsed="false"/u)
  assert.match(searchHtml, /Remote Pinned/u)

  // SectionHideRulesDialog renders Host cordisx/ui primitives (EmptyState, Switch, Input, IconButton).
  const emptyDialogHtml = renderToStaticMarkup(
    React.createElement(SectionHideRulesDialog, {
      t,
      open: true,
      section: { id: PINNED_SECTION_ID, label: '置顶' },
      rules: [],
      remotePeers: [{ nodeId: 'yijie-mac', displayName: 'yijie-mac', groups: [], status: 'online', available: true }],
      onChangeRules: noop,
      onClose: noop,
    }),
  )
  assert.match(emptyDialogHtml, /data-section-hide-rules-dialog="true"/u)
  assert.match(emptyDialogHtml, /data-ui="empty-state"/u)
  assert.match(emptyDialogHtml, /隐藏所有远端设备/u)
  assert.match(emptyDialogHtml, /隐藏 yijie-mac/u)

  const populatedDialogHtml = renderToStaticMarkup(
    React.createElement(SectionHideRulesDialog, {
      t,
      open: true,
      section: { id: PINNED_SECTION_ID, label: '置顶' },
      rules: [
        { id: 'r-remote', enabled: true, target: 'device', match: 'remote', pattern: '' },
        { id: 'r-title', enabled: false, target: 'title', match: 'contains', pattern: 'tmp' },
      ],
      remotePeers: [],
      onChangeRules: noop,
      onClose: noop,
    }),
  )
  assert.match(populatedDialogHtml, /role="switch"/u)
  assert.match(populatedDialogHtml, /data-ui="input"/u)
  assert.match(populatedDialogHtml, /data-ui="icon-button"/u)
})

test('plugin package ships Host-managed conversations skill following plugin-skills contract', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('skills'), 'package.json files must include "skills"')
  const skillMd = await readFile(new URL('../skills/conversations/SKILL.md', import.meta.url), 'utf8')
  assert.match(skillMd, /^---\nname:\s*conversations\ndescription:/u)
  assert.match(skillMd, /cordisx conversations rules add/u)
  assert.match(skillMd, /__pinned__/u)
})
