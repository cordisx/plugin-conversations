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
const { DisplayRulesDialog } = await import('../src/display-rules-dialog.tsx')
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
  applyUnifiedSidebarRules,
  GLOBAL_RULES_SCOPE,
  hiddenSubgroupSectionId,
  hideSession,
  isHiddenSubgroupSectionId,
  isSessionHiddenInSection,
  matchesSidebarRuleSession,
  migrateLegacyDisplayRules,
  normalizeSidebarRulesState,
  parentSectionIdFromHiddenSubgroup,
  setRulesForScope,
  setSidebarRulesMode,
  toggleGroupRuleInOrg,
  unhideAllInSection,
  unhideSession,
  validateSidebarRule,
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

test('validateSidebarRule and normalizeSidebarRulesState enforce unified invariants and migrate legacy rules', () => {
  assert.deepEqual(
    validateSidebarRule({
      scope: PINNED_SECTION_ID,
      target: 'device',
      match: 'remote',
      pattern: '',
      action: 'subgroup',
    }),
    { valid: true },
  )
  assert.deepEqual(
    validateSidebarRule({ scope: GLOBAL_RULES_SCOPE, target: 'group', match: 'exact', pattern: 'tmp', action: 'hide' }),
    { valid: true },
  )
  assert.deepEqual(
    validateSidebarRule({ scope: PINNED_SECTION_ID, target: 'group', match: 'exact', pattern: 'tmp', action: 'hide' }),
    { valid: false, reason: 'invalid-target' },
  )
  assert.deepEqual(
    validateSidebarRule({
      scope: GLOBAL_RULES_SCOPE,
      target: 'group',
      match: 'exact',
      pattern: 'tmp',
      action: 'subgroup',
    }),
    { valid: false, reason: 'invalid-action' },
  )
  assert.deepEqual(
    validateSidebarRule({
      scope: PINNED_SECTION_ID,
      target: 'title',
      match: 'remote',
      pattern: '',
      action: 'subgroup',
    }),
    { valid: false, reason: 'invalid-match' },
  )
  assert.deepEqual(
    validateSidebarRule({ scope: PINNED_SECTION_ID, target: 'title', match: 'regex', pattern: '[bad', action: 'hide' }),
    { valid: false, reason: 'invalid-regex' },
  )

  const migrated = normalizeSidebarRulesState(undefined, {
    __pinned__: [
      { id: 'r1', enabled: true, target: 'device', match: 'remote', pattern: 'ignored' },
      { id: 'r1', enabled: false, target: 'title', match: 'contains', pattern: 'dup' },
    ],
  })
  assert.equal(migrated.mode, 'blacklist')
  assert.equal(migrated.rules.length, 1)
  assert.equal(migrated.rules[0].scope, PINNED_SECTION_ID)
  assert.equal(migrated.rules[0].action, 'subgroup')
  assert.equal(migrated.rules[0].pattern, '')

  const legacyLocal = migrateLegacyDisplayRules(emptyOrganizationState(), {
    mode: 'whitelist',
    rules: [{ id: 'lg-1', enabled: true, target: 'group', action: 'only', match: 'exact', pattern: 'cordisx' }],
  })
  assert.equal(legacyLocal.migrated, true)
  assert.equal(legacyLocal.nextOrg.sidebarRules.mode, 'whitelist')
  assert.equal(legacyLocal.nextOrg.sidebarRules.rules[0].scope, GLOBAL_RULES_SCOPE)
  assert.equal(legacyLocal.nextOrg.sidebarRules.rules[0].action, 'only')
})

test('matchesSidebarRuleSession handles all session targets, unified actions, and precedence overrides', () => {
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
    byNodeId: new Map([['yijie-mac', {
      nodeId: 'yijie-mac',
      displayName: 'yijie-mac',
      groups: [],
      status: 'online',
      available: true,
    }]]),
    groups: [],
  }
  const org = emptyOrganizationState()
  const baseRule = over => ({
    id: 'r',
    enabled: true,
    scope: PINNED_SECTION_ID,
    pattern: '',
    action: 'subgroup',
    ...over,
  })

  assert.equal(
    matchesSidebarRuleSession(baseRule({ target: 'device', match: 'remote' }), remote, org, [], meshCatalog),
    true,
  )
  assert.equal(
    matchesSidebarRuleSession(baseRule({ target: 'device', match: 'local' }), local, org, [], meshCatalog),
    true,
  )
  assert.equal(
    matchesSidebarRuleSession(
      baseRule({ target: 'device', match: 'exact', pattern: 'yijie-mac' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )
  assert.equal(
    matchesSidebarRuleSession(
      baseRule({ target: 'title', match: 'regex', pattern: '^scratch' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )
  assert.equal(
    matchesSidebarRuleSession(
      baseRule({ target: 'cwd', match: 'contains', pattern: '/tmp' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )
  assert.equal(
    matchesSidebarRuleSession(
      baseRule({ target: 'runtime', match: 'exact', pattern: 'claude-code' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )
  assert.equal(
    matchesSidebarRuleSession(
      baseRule({ target: 'provider', match: 'prefix', pattern: 'mesh:yijie' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )
  assert.equal(
    matchesSidebarRuleSession(
      baseRule({ target: 'model', match: 'exact', pattern: 'claude-4.5' }),
      remote,
      org,
      [],
      meshCatalog,
    ),
    true,
  )

  // Precedence: manual hide > explicit show override > subgroup rule
  let ruled = setRulesForScope(org, PINNED_SECTION_ID, [
    {
      id: 'hide-remote',
      enabled: true,
      scope: PINNED_SECTION_ID,
      target: 'device',
      match: 'remote',
      pattern: '',
      action: 'subgroup',
    },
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
  ruled = unhideAllInSection(ruled, [local, remote], new Set([key(remote.ref)]))
  assert.equal(ruled.sessions[key(local.ref)].hidden, undefined)
  assert.equal(ruled.sessions[key(remote.ref)].hidden, false)

  // toggleGroupRuleInOrg and mode switching
  let grouped = toggleGroupRuleInOrg(org, 'tmp')
  assert.equal(grouped.sidebarRules.rules[0].target, 'group')
  assert.equal(grouped.sidebarRules.rules[0].action, 'hide')
  grouped = setSidebarRulesMode(grouped, 'whitelist')
  assert.equal(grouped.sidebarRules.rules[0].action, 'only')
})

test('OrganizationStore persists unified sidebarRules, migrates legacy sectionHideRules, and cleans up on deleteGroup', async () => {
  const docs = createMemoryDocs({
    futureRootField: 'keep-me',
    sectionHideRules: {
      __pinned__: [{ id: 'leg-r1', enabled: true, target: 'device', match: 'remote', pattern: '' }],
    },
  })
  const store = await OrganizationStore.open(docs)
  assert.equal(store.state.sidebarRules.rules.length, 1)
  assert.equal(store.state.sidebarRules.rules[0].scope, PINNED_SECTION_ID)

  const local = makeSession('loc-1', { pinned: true })
  const saved = await store.mutate(state => {
    const created = createGroup(state, 'Work', () => 'grp-work')
    const sectionId = customGroupSectionId('grp-work')
    let next = setSessionGroup(created.state, local.ref, 'grp-work')
    next = hideSession(next, local.ref)
    next = setRulesForScope(next, sectionId, [
      {
        id: 'r-work',
        enabled: true,
        scope: sectionId,
        target: 'title',
        match: 'contains',
        pattern: 'tmp',
        action: 'hide',
      },
    ])
    next = toggleSectionCollapsed(next, hiddenSubgroupSectionId(sectionId))
    return next
  })

  assert.equal(docs.raw.value.sectionHideRules, undefined)
  assert.equal(docs.raw.value.sidebarRules.rules.length, 2)
  assert.equal(docs.raw.value.futureRootField, 'keep-me')
  const hiddenId = hiddenSubgroupSectionId(customGroupSectionId('grp-work'))
  assert.equal(isSectionCollapsed(saved, hiddenId), false)

  const afterDelete = deleteGroup(saved, 'grp-work')
  assert.equal(afterDelete.sidebarRules.rules.length, 1)
  assert.equal(afterDelete.sidebarRules.rules[0].scope, PINNED_SECTION_ID)
  assert.equal(afterDelete.collapsedSections[hiddenId], undefined)
})

test('applyUnifiedSidebarRules, ConversationList, and unified DisplayRulesDialog work end-to-end', () => {
  const t = makeT(0)
  const localPin = makeSession('local-pin', { pinned: true, title: 'Local Pinned' })
  const remotePin = makeSession('remote-pin', {
    pinned: true,
    providerId: 'mesh:yijie-mac:openai',
    title: 'Remote Pinned',
  })
  const tmpPin = makeSession('tmp-pin', { pinned: true, title: 'tmp scratch' })

  let org = setRulesForScope(emptyOrganizationState(), PINNED_SECTION_ID, [
    {
      id: 'r1',
      enabled: true,
      scope: PINNED_SECTION_ID,
      target: 'device',
      match: 'remote',
      pattern: '',
      action: 'subgroup',
    },
    {
      id: 'r2',
      enabled: true,
      scope: PINNED_SECTION_ID,
      target: 'title',
      match: 'prefix',
      pattern: 'tmp',
      action: 'hide',
    },
  ])

  const raw = buildConversationSections({
    sessions: [localPin, remotePin, tmpPin],
    org,
    models: [],
    runtimeTargets: [],
    t,
  })
  const applied = applyUnifiedSidebarRules({ sections: raw, org, runtimeTargets: [] })
  assert.equal(applied.activeFilterRuleCount, 1)
  assert.equal(applied.hiddenSessionCount, 1)
  const pinned = applied.sections.find(s => s.id === PINNED_SECTION_ID)
  assert.deepEqual(pinned.items.map(i => i.ref.remoteSessionId), ['local-pin'])
  assert.deepEqual(pinned.hiddenItems.map(i => i.ref.remoteSessionId), ['remote-pin'])

  // Bypass restores filtered `tmp-pin`, while subgroup rule keeps `remote-pin` in 已隐藏.
  const bypassed = applyUnifiedSidebarRules({ sections: raw, org, runtimeTargets: [], bypass: true })
  const pinnedBypass = bypassed.sections.find(s => s.id === PINNED_SECTION_ID)
  assert.deepEqual(pinnedBypass.items.map(i => i.ref.remoteSessionId), ['local-pin', 'tmp-pin'])
  assert.deepEqual(pinnedBypass.hiddenItems.map(i => i.ref.remoteSessionId), ['remote-pin'])

  const noop = () => {}
  const baseProps = {
    t,
    sessions: [localPin, remotePin, tmpPin],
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
  const html = renderToStaticMarkup(React.createElement(ConversationList, baseProps))
  assert.match(html, /data-hidden-subgroup="__pinned__::__hidden__"/u)
  assert.match(html, /data-rules-bar="true"/u)
  assert.doesNotMatch(html, /Remote Pinned/u)
  assert.doesNotMatch(html, /tmp scratch/u)

  // Unified DisplayRulesDialog renders scope selector, presets, Host Switch, Input, and IconButton.
  const dialogHtml = renderToStaticMarkup(
    React.createElement(DisplayRulesDialog, {
      t,
      open: true,
      rulesState: org.sidebarRules,
      onChangeRulesState: noop,
      sections: [{ id: PINNED_SECTION_ID, label: '置顶' }],
      initialScope: PINNED_SECTION_ID,
      remotePeers: [{ nodeId: 'yijie-mac', displayName: 'yijie-mac', groups: [], status: 'online', available: true }],
      onClose: noop,
    }),
  )
  assert.match(dialogHtml, /data-display-rules-dialog="true"/u)
  assert.match(dialogHtml, /data-rules-scope="__pinned__"/u)
  assert.match(dialogHtml, /隐藏 yijie-mac/u)
  assert.match(dialogHtml, /role="switch"/u)
  assert.match(dialogHtml, /data-ui="input"/u)
  assert.match(dialogHtml, /data-ui="icon-button"/u)
})

test('plugin package ships Host-managed conversations skill following plugin-skills contract', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('skills'), 'package.json files must include "skills"')
  const skillMd = await readFile(new URL('../skills/conversations/SKILL.md', import.meta.url), 'utf8')
  assert.match(skillMd, /^---\nname:\s*conversations\ndescription:/u)
  assert.match(skillMd, /cordisx conversations rules add/u)
  assert.match(skillMd, /__global__/u)
  assert.match(skillMd, /__pinned__/u)
})
