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
const { SidebarContextMenu } = await import('../src/sidebar-context-menu.tsx')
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
  ACTIVITY_RULE_MATCHES,
  applyUnifiedSidebarRules,
  GLOBAL_RULES_SCOPE,
  hiddenSubgroupSectionId,
  hideSession,
  isActivityRuleMatch,
  isHiddenSubgroupSectionId,
  isNonHideableGroupName,
  isNonHideableSection,
  isSessionHiddenInSection,
  matchesSessionActivityRecency,
  matchesSidebarRuleSession,
  MAX_ACTIVITY_RULE_DAYS,
  migrateLegacyDisplayRules,
  normalizeSidebarRulesState,
  parentSectionIdFromHiddenSubgroup,
  parseActivityRuleDays,
  setRulesForScope,
  setSidebarRulesMode,
  toggleGroupRuleInOrg,
  unhideAllInSection,
  unhideSession,
  validateSidebarRule,
} = await import('../src/organization-hidden-rules.ts')
const {
  BUILTIN_ACTIVITY_FILTER_OPTIONS,
  BUILTIN_ACTIVITY_SIDEBAR_FILTER_ID,
  createBuiltinActivityFilterContribution,
  resolveBuiltinActivityFilterDays,
} = await import('../src/use-sidebar-filters.ts')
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
  assert.match(dialogHtml, /data-rules-presets-trigger="true"/u)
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
  assert.match(skillMd, /cordisx conversations group create/u)
  assert.match(skillMd, /cordisx conversations move/u)
  assert.match(skillMd, /cordisx conversations tag add/u)
  assert.match(skillMd, /cordisx conversations pin/u)
  assert.match(skillMd, /cordisx conversations collapse/u)
  assert.match(skillMd, /cordisx conversations reorder/u)
  assert.match(skillMd, /cordisx conversations archive/u)
  assert.match(skillMd, /__global__/u)
  assert.match(skillMd, /__pinned__/u)
  assert.match(skillMd, /--target activity --match within_days/u)
  assert.match(skillMd, /--target activity --match older_than_days/u)
})

test('protected default groups and hidden subgroup cannot be hidden as groups', () => {
  const t = makeT(0)
  // Section & name helpers
  assert.equal(isNonHideableSection({ id: PINNED_SECTION_ID, kind: 'pinned' }), true)
  assert.equal(isNonHideableSection({ id: '__projects_root__', kind: 'project-root' }), true)
  assert.equal(isNonHideableSection({ id: 'custom:', kind: 'ungrouped' }), true)
  assert.equal(isNonHideableSection({ id: 'tag:', kind: 'untagged' }), true)
  assert.equal(isNonHideableSection({ id: 'project:', kind: 'project' }), true)
  assert.equal(isNonHideableSection({ id: 'runtime:', kind: 'runtime' }), true)
  assert.equal(isNonHideableSection({ id: '__pinned__::__hidden__', kind: 'custom' }), true)
  assert.equal(isNonHideableSection({ id: 'native-group:tmp', kind: 'native-group' }), false)
  assert.equal(isNonHideableSection({ id: 'project:cordisxmono', kind: 'project' }), false)

  for (
    const name of ['置顶', 'Pinned', '项目', 'Project', '最近', 'Recent', '已隐藏', 'Hidden', '__pinned__::__hidden__']
  ) {
    assert.equal(isNonHideableGroupName(name), true, `Expected "${name}" to be protected`)
  }
  assert.equal(isNonHideableGroupName('tmp'), false)
  assert.equal(isNonHideableGroupName('cordisx'), false)

  // Validation & normalization
  assert.deepEqual(
    validateSidebarRule({
      scope: GLOBAL_RULES_SCOPE,
      target: 'group',
      match: 'exact',
      pattern: '置顶',
      action: 'hide',
    }),
    { valid: false, reason: 'protected-group' },
  )
  assert.deepEqual(
    validateSidebarRule({
      scope: '__pinned__::__hidden__',
      target: 'title',
      match: 'contains',
      pattern: 'x',
      action: 'subgroup',
    }),
    { valid: false, reason: 'protected-group' },
  )
  const normalized = normalizeSidebarRulesState({
    mode: 'blacklist',
    rules: [
      {
        id: 'p1',
        enabled: true,
        scope: GLOBAL_RULES_SCOPE,
        target: 'group',
        match: 'exact',
        pattern: '置顶',
        action: 'hide',
      },
      {
        id: 'p2',
        enabled: true,
        scope: '__pinned__::__hidden__',
        target: 'title',
        match: 'contains',
        pattern: 'x',
        action: 'subgroup',
      },
      {
        id: 'ok',
        enabled: true,
        scope: GLOBAL_RULES_SCOPE,
        target: 'group',
        match: 'exact',
        pattern: 'tmp',
        action: 'hide',
      },
    ],
  })
  assert.deepEqual(normalized.rules.map(r => r.id), ['ok'])

  // toggleGroupRuleInOrg is a no-op for protected names
  const emptyOrg = emptyOrganizationState()
  for (const name of ['置顶', '项目', '最近', '已隐藏']) {
    assert.equal(toggleGroupRuleInOrg(emptyOrg, name), emptyOrg)
  }

  // applyUnifiedSidebarRules keeps pinned/project-root/ungrouped even under regex .* blacklist or whitelist
  const pinnedSess = makeSession('p1', { pinned: true, title: 'Pinned chat' })
  const remotePinned = makeSession('p2', { pinned: true, providerId: 'mesh:yijie-mac:openai', title: 'Remote pinned' })
  const recentSess = makeSession('r1', { title: 'Recent chat' })
  const tmpSess = makeSession('t1', { groupName: 'tmp', title: 'Temp chat' })
  const projSess = makeSession('pr1', { projectName: 'miniapp-mono', cwd: '/repo/miniapp-mono', title: 'Proj chat' })
  const sections = buildConversationSections({
    sessions: [pinnedSess, remotePinned, recentSess, tmpSess, projSess],
    org: emptyOrg,
    models: [],
    runtimeTargets: [],
    t,
  })

  const blacklistProtectedOrg = {
    ...emptyOrg,
    sidebarRules: {
      mode: 'blacklist',
      rules: [
        {
          id: 'hide-pinned',
          enabled: true,
          scope: GLOBAL_RULES_SCOPE,
          target: 'group',
          match: 'contains',
          pattern: '置顶',
          action: 'hide',
        },
        {
          id: 'hide-proj',
          enabled: true,
          scope: GLOBAL_RULES_SCOPE,
          target: 'group',
          match: 'contains',
          pattern: '项',
          action: 'hide',
        },
        {
          id: 'hide-recent',
          enabled: true,
          scope: GLOBAL_RULES_SCOPE,
          target: 'group',
          match: 'contains',
          pattern: '最近',
          action: 'hide',
        },
        {
          id: 'hide-tmp',
          enabled: true,
          scope: GLOBAL_RULES_SCOPE,
          target: 'group',
          match: 'exact',
          pattern: 'tmp',
          action: 'hide',
        },
        {
          id: 'sub',
          enabled: true,
          scope: PINNED_SECTION_ID,
          target: 'device',
          match: 'remote',
          pattern: '',
          action: 'subgroup',
        },
      ],
    },
  }
  const blRes = applyUnifiedSidebarRules({ sections, org: blacklistProtectedOrg, runtimeTargets: [] })
  assert.equal(Boolean(blRes.sections.find(s => s.id === PINNED_SECTION_ID)), true)
  assert.equal(Boolean(blRes.sections.find(s => s.id === '__projects_root__')), true)
  assert.equal(Boolean(blRes.sections.find(s => s.id === 'custom:')), true)
  assert.equal(blRes.sections.find(s => s.id === 'native-group:tmp'), undefined)
  // Per-session subgroup rule inside 置顶 still works
  assert.deepEqual(blRes.sections.find(s => s.id === PINNED_SECTION_ID).hiddenItems.map(i => i.ref.remoteSessionId), [
    'p2',
  ])

  // Even a wildcard regex group blacklist cannot hide pinned or recent (only non-default groups/projects)
  const blacklistAllOrg = {
    ...emptyOrg,
    sidebarRules: {
      mode: 'blacklist',
      rules: [
        {
          id: 'all',
          enabled: true,
          scope: GLOBAL_RULES_SCOPE,
          target: 'group',
          match: 'regex',
          pattern: '.*',
          action: 'hide',
        },
      ],
    },
  }
  const blAllRes = applyUnifiedSidebarRules({ sections, org: blacklistAllOrg, runtimeTargets: [] })
  assert.equal(Boolean(blAllRes.sections.find(s => s.id === PINNED_SECTION_ID)), true)
  assert.equal(Boolean(blAllRes.sections.find(s => s.id === 'custom:')), true)
  assert.equal(blAllRes.sections.find(s => s.id === 'native-group:tmp'), undefined)

  const whitelistOrg = {
    ...emptyOrg,
    sidebarRules: {
      mode: 'whitelist',
      rules: [
        {
          id: 'only-none',
          enabled: true,
          scope: GLOBAL_RULES_SCOPE,
          target: 'group',
          match: 'exact',
          pattern: 'other',
          action: 'only',
        },
      ],
    },
  }
  const wlRes = applyUnifiedSidebarRules({ sections, org: whitelistOrg, runtimeTargets: [] })
  assert.equal(Boolean(wlRes.sections.find(s => s.id === PINNED_SECTION_ID)), true)
  assert.equal(Boolean(wlRes.sections.find(s => s.id === 'custom:')), true)
  assert.equal(wlRes.sections.find(s => s.id === 'native-group:tmp'), undefined)

  // SidebarContextMenu omits hide-group for protected sections and keeps it for normal groups
  const noop = () => {}
  const protectedMenuHtml = renderToStaticMarkup(
    React.createElement(SidebarContextMenu, {
      t,
      state: {
        kind: 'group',
        x: 0,
        y: 0,
        section: {
          id: PINNED_SECTION_ID,
          kind: 'pinned',
          label: '置顶',
          collapsed: false,
          items: [],
          emptyDroppable: false,
        },
      },
      canCreate: true,
      busy: false,
      onClose: noop,
      onOpenCreate: noop,
      onToggleSectionCollapsed: noop,
      onHideGroup: noop,
      onOpenDisplayRules: noop,
    }),
  )
  assert.doesNotMatch(protectedMenuHtml, /data-context-action="hide-group"/u)
  assert.doesNotMatch(protectedMenuHtml, /data-context-action="group-visibility-submenu"/u)
  assert.match(protectedMenuHtml, /data-context-action="display-rules"/u)

  const normalMenuHtml = renderToStaticMarkup(
    React.createElement(SidebarContextMenu, {
      t,
      state: {
        kind: 'group',
        x: 0,
        y: 0,
        section: {
          id: 'native-group:tmp',
          kind: 'native-group',
          label: 'tmp',
          collapsed: false,
          items: [],
          emptyDroppable: false,
        },
      },
      canCreate: true,
      busy: false,
      onClose: noop,
      onOpenCreate: noop,
      onToggleSectionCollapsed: noop,
      onHideGroup: noop,
      onOpenDisplayRules: noop,
    }),
  )
  assert.match(normalMenuHtml, /data-context-action="group-visibility-submenu"/u)
})

test('activity recency rules, pinned exemption, scoped only, and builtin:activity filter', () => {
  const DAY = 86_400_000
  const nowMs = Date.parse('2026-12-25T12:00:00.000Z')
  const ago = d => new Date(nowMs - d * DAY).toISOString()
  const baseOrg = emptyOrganizationState()
  const act = (id, scope, match, pattern, action) => ({
    id,
    enabled: true,
    scope,
    target: 'activity',
    match,
    pattern,
    action,
  })
  const mk = over => ({ ...act('a', GLOBAL_RULES_SCOPE, 'within_days', '7', 'only'), ...over })

  // Helpers & strict 1..3650 validation + normalization
  assert.deepEqual(ACTIVITY_RULE_MATCHES, ['within_days', 'older_than_days'])
  assert.equal(MAX_ACTIVITY_RULE_DAYS, 3650)
  assert.equal(isActivityRuleMatch('within_days') && isActivityRuleMatch('older_than_days'), true)
  assert.equal(isActivityRuleMatch('contains') || isActivityRuleMatch('remote'), false)
  for (const [r, e] of [['1', 1], ['7', 7], [' 30 ', 30], ['3650', 3650]]) assert.equal(parseActivityRuleDays(r), e)
  for (const b of ['', ' ', '0', '-1', '07', '1.5', '7d', 'abc', '3651', '9999']) {
    assert.equal(parseActivityRuleDays(b), undefined)
  }
  assert.equal(validateSidebarRule(mk({})).valid, true)
  assert.equal(
    validateSidebarRule(mk({ scope: 'native-group:work', match: 'older_than_days', pattern: '14', action: 'subgroup' }))
      .valid,
    true,
  )
  for (const b of ['0', '-1', 'abc', '9999']) {
    assert.equal(validateSidebarRule(mk({ pattern: b })).reason, 'invalid-days')
  }
  assert.equal(validateSidebarRule(mk({ pattern: ' ' })).reason, 'empty')
  for (const o of [{ match: 'contains' }, { target: 'title' }, { target: 'device', match: 'older_than_days' }]) {
    assert.equal(validateSidebarRule(mk(o)).reason, 'invalid-match')
  }
  const norm = normalizeSidebarRulesState({
    mode: 'blacklist',
    rules: [mk({ id: 'ok', pattern: ' 7 ' }), mk({ id: 'b0', pattern: '0' }), mk({ id: 'bm', target: 'title' })],
  })
  assert.deepEqual(norm.rules.map(r => [r.id, r.pattern]), [['ok', '7']])

  // Boundary, timestamp fallback, and running/waiting protection
  const r7 = mk({ id: 'act-7' })
  for (
    const [s, w, o] of [
      [makeSession('ex', { updatedAt: ago(7) }), true, false],
      [makeSession('ov', { updatedAt: new Date(nowMs - 7 * DAY - 1).toISOString() }), false, true],
      [makeSession('cr', { updatedAt: ago(30), createdAt: ago(2) }), true, false],
      [makeSession('nt', {}), false, true],
      [makeSession('ro', { updatedAt: ago(60), status: 'running' }), true, false],
      [makeSession('wo', { updatedAt: ago(60), pendingApproval: true }), true, false],
      [makeSession('rn', { isRunning: true }), true, false],
    ]
  ) {
    assert.equal(matchesSessionActivityRecency(s, 'within_days', 7, nowMs), w, s.ref.remoteSessionId)
    assert.equal(matchesSessionActivityRecency(s, 'older_than_days', 7, nowMs), o, s.ref.remoteSessionId)
    assert.equal(matchesSidebarRuleSession(r7, s, baseOrg, [], undefined, nowMs), w, s.ref.remoteSessionId)
  }

  // applyUnifiedSidebarRules: global/scoped only, pinned exemption, subgroup, bypass, mode preservation
  const sections = buildConversationSections({
    sessions: [
      makeSession('p-old', { pinned: true, updatedAt: ago(30) }),
      makeSession('p-new', { pinned: true, updatedAt: ago(1) }),
      makeSession('w-new', { groupName: 'work', providerId: 'openai', updatedAt: ago(2) }),
      makeSession('w-old', { groupName: 'work', providerId: 'openai', updatedAt: ago(20) }),
      makeSession('w-run', { groupName: 'work', providerId: 'openai', updatedAt: ago(40), status: 'running' }),
      makeSession('o-new', { groupName: 'other', providerId: 'claude', updatedAt: ago(1) }),
      makeSession('o-old', { groupName: 'other', providerId: 'claude', updatedAt: ago(15) }),
    ],
    org: baseOrg,
    models: [],
    runtimeTargets: [],
    t: makeT(0),
  })
  const run = (org, bypass) => applyUnifiedSidebarRules({ sections, org, runtimeTargets: [], nowMs, bypass })
  const pickSec = (res, id) => {
    const s = res.sections.find(x => x.id === id)
    return s ? [s.items.map(i => i.ref.remoteSessionId), s.hiddenItems?.map(i => i.ref.remoteSessionId)] : undefined
  }

  const gOnly = {
    ...baseOrg,
    sidebarRules: { mode: 'blacklist', rules: [act('g1', GLOBAL_RULES_SCOPE, 'within_days', '7', 'only')] },
  }
  const r1 = run(gOnly)
  assert.deepEqual(pickSec(r1, PINNED_SECTION_ID), [['p-old', 'p-new'], undefined])
  assert.deepEqual(pickSec(r1, 'native-group:work'), [['w-new', 'w-run'], undefined])
  assert.deepEqual(pickSec(r1, 'native-group:other'), [['o-new'], undefined])

  const r2 = run({
    ...baseOrg,
    sidebarRules: { mode: 'blacklist', rules: [act('g2', GLOBAL_RULES_SCOPE, 'older_than_days', '7', 'subgroup')] },
  })
  assert.deepEqual(pickSec(r2, PINNED_SECTION_ID), [['p-old', 'p-new'], undefined])
  assert.deepEqual(pickSec(r2, 'native-group:work'), [['w-new', 'w-run'], ['w-old']])

  const wlRule = {
    id: 'wl',
    enabled: true,
    scope: GLOBAL_RULES_SCOPE,
    target: 'provider',
    match: 'exact',
    pattern: 'openai',
    action: 'only',
  }
  const r3 = run({ ...baseOrg, sidebarRules: { mode: 'whitelist', rules: [wlRule, r7] } })
  assert.equal(pickSec(r3, 'native-group:other'), undefined)
  assert.deepEqual(pickSec(r3, 'native-group:work'), [['w-new', 'w-run'], undefined])

  const r4 = run(
    setRulesForScope(baseOrg, PINNED_SECTION_ID, [act('p1', PINNED_SECTION_ID, 'older_than_days', '7', 'subgroup')]),
  )
  assert.deepEqual(pickSec(r4, PINNED_SECTION_ID), [['p-new'], ['p-old']])

  const sOnly = setRulesForScope(baseOrg, 'native-group:work', [
    act('w1', 'native-group:work', 'within_days', '7', 'only'),
  ])
  assert.deepEqual(pickSec(run(sOnly), 'native-group:work'), [['w-new', 'w-run'], undefined])
  assert.deepEqual(pickSec(run(sOnly), 'native-group:other'), [['o-new', 'o-old'], undefined])
  assert.deepEqual(pickSec(run(sOnly, true), 'native-group:work'), [['w-new', 'w-old', 'w-run'], undefined])
  assert.equal(
    setSidebarRulesMode(setSidebarRulesMode(gOnly, 'whitelist'), 'blacklist').sidebarRules.rules[0].action,
    'only',
  )

  // builtin:activity temporary filter (today/3d/7d/14d/30d + running protection)
  assert.equal(BUILTIN_ACTIVITY_SIDEBAR_FILTER_ID, 'builtin:activity')
  assert.deepEqual(BUILTIN_ACTIVITY_FILTER_OPTIONS.map(o => o.days), [1, 3, 7, 14, 30])
  for (
    const [v, d] of [['today', 1], ['3d', 3], ['7d', 7], ['14d', 14], ['30d', 30], ['all', undefined], ['x', undefined]]
  ) {
    assert.equal(resolveBuiltinActivityFilterDays(v), d)
  }
  const c = createBuiltinActivityFilterContribution({ t: makeT(0), now: () => nowMs })
  assert.deepEqual([c.id, c.defaultValue, c.isActive('all'), c.isActive('7d'), c.isActive('x')], [
    'builtin:activity',
    'all',
    false,
    true,
    false,
  ])
  assert.deepEqual(
    c.getOptions({ locale: 'zh-CN', sessions: [], models: [], runtimeTargets: [], searchTerm: '' }).map(o => o.value),
    ['today', '3d', '7d', '14d', '30d'],
  )
  const pool = [0.5, 2, 12, 25, 40].map(d => makeSession(`s${d}`, { updatedAt: ago(d) })).concat([
    makeSession('s5', { createdAt: ago(5) }),
    makeSession('sRun', { updatedAt: ago(60), status: 'running' }),
    makeSession('sNoTs', {}),
  ])
  const pick = v => pool.filter(s => c.matches(s, v, {})).map(s => s.ref.remoteSessionId)
  for (
    const [v, exp] of [
      ['all', ['s0.5', 's2', 's12', 's25', 's40', 's5', 'sRun', 'sNoTs']],
      ['today', ['s0.5', 'sRun']],
      ['3d', ['s0.5', 's2', 'sRun']],
      ['7d', ['s0.5', 's2', 's5', 'sRun']],
      ['14d', ['s0.5', 's2', 's12', 's5', 'sRun']],
      ['30d', ['s0.5', 's2', 's12', 's25', 's5', 'sRun']],
    ]
  ) {
    assert.deepEqual(pick(v), exp, v)
  }
})
