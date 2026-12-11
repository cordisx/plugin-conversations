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
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const StatusBadge = el('span')
export const Select = el('div')
export const SelectionRail = el('div')
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const DialogProvider = el('div')
export const Card = el('div')
export const EmptyState = el('div')
export const FieldList = el('div')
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
const { ArchivedList } = await import('../src/archived-list.tsx')
const {
  ArchivedMutationTracker,
  filterLocallyArchivedSessions,
  isLocalArchivedRecord,
  observeArchivedSummary,
  reconcileArchivedInBackground,
  reconcileArchivedWithCatalog,
} = await import('../src/archived-sessions.ts')
const { ChatHeader } = await import('../src/chat-header.tsx')
const { ConversationCardMenu } = await import('../src/conversation-card-menu.tsx')
const { ConversationList } = await import('../src/conversation-list.tsx')
const {
  resolveSessionArchiveSupport,
  runLocalArchiveOrRestore,
  shouldUseNativeArchiveOrRestore,
} = await import('../src/local-archive.ts')
const { messages } = await import('../src/locales.ts')
const {
  buildConversationSections,
  createGroup,
  emptyOrganizationState,
  isSessionPinned,
  PINNED_SECTION_ID,
} = await import('../src/organization.ts')
const { OrganizationStore } = await import('../src/organization-store.ts')
const { key } = await import('../src/session.ts')
const { SessionHeaderMenu } = await import('../src/session-header-menu.tsx')
const {
  applyCreateIntentToOrg,
  normalizeCreateChatIntent,
  resolveGroupNewChatIntent,
  resolveWorkspaceIntentSelection,
  shouldShowGroupHeaderActions,
} = await import('../src/sidebar-group-actions.ts')

function makeT(lang = 0) {
  const dict = messages(lang)
  return k => dict[k] ?? k
}

function noop() {}

function createMemoryDocuments() {
  const store = new Map()
  return {
    store,
    async load(id) {
      const entry = store.get(id)
      if (!entry) return { status: 'missing' }
      return {
        status: 'loaded',
        snapshot: {
          schemaVersion: entry.schemaVersion,
          revision: entry.revision,
          value: structuredClone(entry.value),
        },
      }
    },
    async replace(input) {
      const current = store.get(input.documentId)
      const currentRevision = current?.revision ?? 0
      if (input.expectedRevision !== currentRevision) return { status: 'conflict' }
      const next = {
        schemaVersion: input.schemaVersion,
        revision: currentRevision + 1,
        value: structuredClone(input.value),
      }
      store.set(input.documentId, next)
      return {
        status: 'accepted',
        snapshot: {
          schemaVersion: next.schemaVersion,
          revision: next.revision,
          value: structuredClone(next.value),
        },
      }
    },
  }
}

function makeSession(id, extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: extra.providerId ?? 'acp-dsh-aiden', remoteSessionId: id },
    hostId: extra.hostId ?? 'dsh-local',
    runtimeId: extra.runtimeId ?? 'acp-dsh-aiden',
    runtimeLabel: extra.runtimeLabel ?? 'Aiden DSH',
    model: extra.model ?? { providerId: extra.providerId ?? 'acp-dsh-aiden', modelId: extra.modelId ?? 'aiden-1' },
    cwd: extra.cwd ?? '/Users/dev/cordisx',
    title: extra.title ?? `Session ${id}`,
    state: extra.state ?? 'active',
    ...extra,
  }
}

test('resolveSessionArchiveSupport and shouldUseNativeArchiveOrRestore select native vs local-archive fallback cleanly', () => {
  const aidenActive = makeSession('aiden-1', { supportedControlActions: undefined })
  const codexNative = makeSession('codex-1', {
    providerId: 'openai',
    runtimeId: 'codex',
    supportedControlActions: ['archive', 'restore', 'delete'],
  })
  const codexDesktop = makeSession('codex-desktop-1', {
    providerId: 'aiden',
    runtimeId: 'codex',
    supportedControlActions: undefined,
  })

  // Active non-native sessions (ACP/DSH & Desktop Codex) get local-archive fallback.
  assert.deepEqual(
    resolveSessionArchiveSupport({
      session: aidenActive,
      controlCaps: { canArchive: false, canRestore: false },
    }),
    { canArchive: true, canRestore: false, mode: 'local' },
  )
  assert.deepEqual(
    resolveSessionArchiveSupport({
      session: codexDesktop,
      controlCaps: { canArchive: false, canRestore: false },
    }),
    { canArchive: true, canRestore: false, mode: 'local' },
  )

  // Native-capable session keeps native flow.
  assert.deepEqual(
    resolveSessionArchiveSupport({
      session: codexNative,
      controlCaps: { canArchive: true, canRestore: false },
    }),
    { canArchive: true, canRestore: false, mode: 'native' },
  )
  assert.equal(
    shouldUseNativeArchiveOrRestore({ canTaskControl: true, session: codexNative, action: 'archive' }),
    true,
  )
  assert.equal(
    shouldUseNativeArchiveOrRestore({ canTaskControl: true, session: aidenActive, action: 'archive' }),
    false,
  )

  // Locally archived record always restores locally even when Host projection says state: 'active'.
  const localRecord = {
    ref: aidenActive.ref,
    hostId: aidenActive.hostId,
    model: aidenActive.model,
    cwd: aidenActive.cwd,
    title: aidenActive.title,
    archivedAt: '2026-12-10T00:00:00.000Z',
    status: 'archived',
    localOnly: true,
  }
  assert.deepEqual(
    resolveSessionArchiveSupport({
      session: aidenActive,
      controlCaps: { canArchive: false, canRestore: false },
      archivedRecord: localRecord,
    }),
    { canArchive: false, canRestore: true, mode: 'local' },
  )
  assert.equal(
    shouldUseNativeArchiveOrRestore({
      canTaskControl: true,
      session: { ...aidenActive, state: 'archived' },
      action: 'restore',
      existingRecord: localRecord,
    }),
    false,
  )

  // Non-local native archived session without restore capability fails closed.
  assert.deepEqual(
    resolveSessionArchiveSupport({
      session: { ...aidenActive, state: 'archived' },
      controlCaps: { canArchive: false, canRestore: false },
    }),
    { canArchive: false, canRestore: false, mode: 'none' },
  )

  // Deleted session never offers archive/restore.
  assert.deepEqual(
    resolveSessionArchiveSupport({
      session: { ...aidenActive, state: 'deleted' },
      controlCaps: { canArchive: false, canRestore: false },
    }),
    { canArchive: false, canRestore: false, mode: 'none' },
  )
})

test('local archive persists localOnly across reload, hides from active/groups/search, survives reconciliation, and restores cleanly', async () => {
  const docs = createMemoryDocuments()
  const store = await OrganizationStore.open(docs)
  const guard = new ArchivedMutationTracker()
  const aidenSession = makeSession('aiden-local-1', {
    title: 'Aiden Release Audit',
    projectName: 'cordisx',
    pinned: true,
  })
  const codexSession = makeSession('codex-2', {
    providerId: 'openai',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    modelId: 'gpt-5',
    title: 'Codex Active Chat',
    supportedControlActions: ['archive'],
  })

  const persistArchived = async edit => {
    const saved = await store.mutate(state => ({
      ...state,
      archivedSessions: edit(state.archivedSessions),
    }))
    return saved.archivedSessions
  }

  // 1. Archive locally without touching Host tasks.control.
  const archivedOutcome = await runLocalArchiveOrRestore({
    session: aidenSession,
    action: 'archive',
    currentArchived: store.state.archivedSessions,
    persistArchived,
    guard,
    now: () => '2026-12-10T01:00:00.000Z',
  })
  assert.equal(archivedOutcome.action, 'archive')
  assert.equal(archivedOutcome.persisted, true)
  assert.equal(archivedOutcome.session.state, 'archived')

  // 2. Reload from documents: localOnly: true survives serialization round-trip.
  const reloaded = await OrganizationStore.open(docs)
  const record = reloaded.state.archivedSessions[key(aidenSession.ref)]
  assert.ok(record)
  assert.equal(isLocalArchivedRecord(record), true)
  assert.equal(record.status, 'archived')

  // 3. Locally archived session is hidden from active list, all group modes, and search hits.
  const both = [aidenSession, codexSession]
  assert.deepEqual(
    filterLocallyArchivedSessions(both, reloaded.state.archivedSessions).map(s => s.ref.remoteSessionId),
    ['codex-2'],
  )
  for (const groupMode of ['custom', 'project', 'runtime', 'model', 'tag']) {
    const sections = buildConversationSections({
      sessions: both,
      org: { ...reloaded.state, groupMode },
      models: [],
      runtimeTargets: [],
      t: makeT(0),
      searchTerm: 'Aiden',
    })
    const ids = sections.flatMap(s => [
      ...s.items.map(i => i.ref.remoteSessionId),
      ...(s.children?.flatMap(c => c.items.map(i => i.ref.remoteSessionId)) ?? []),
    ])
    assert.deepEqual(ids, [], `groupMode=${groupMode} must hide locally archived session from search & groups`)
  }

  // 4. Host catalog & background reconciliation returning state: 'active' MUST NOT un-archive localOnly records.
  const afterCatalog = reconcileArchivedWithCatalog(reloaded.state.archivedSessions, [aidenSession])
  assert.equal(isLocalArchivedRecord(afterCatalog[key(aidenSession.ref)]), true)

  const bgOutcome = await reconcileArchivedInBackground(
    {
      tasks: {
        readIfAuthorized: async () => ({ ok: true, value: { ...aidenSession, state: 'active', turns: [] } }),
      },
    },
    reloaded.state.archivedSessions,
    () => true,
    { guard, now: () => Date.parse('2026-12-10T02:00:00.000Z') },
  )
  assert.equal(bgOutcome.changed, false)
  assert.equal(bgOutcome.restoredSessions.length, 0)
  assert.equal(isLocalArchivedRecord(bgOutcome.archived[key(aidenSession.ref)]), true)

  // observeArchivedSummary keeps localOnly on active readback (updating title) and cleans up only on deleted.
  const observedActive = observeArchivedSummary(reloaded.state.archivedSessions, {
    ...aidenSession,
    title: 'Aiden Release Audit v2',
    state: 'active',
  })
  assert.equal(isLocalArchivedRecord(observedActive[key(aidenSession.ref)]), true)
  assert.equal(observedActive[key(aidenSession.ref)].title, 'Aiden Release Audit v2')

  const observedDeleted = observeArchivedSummary(reloaded.state.archivedSessions, {
    ...aidenSession,
    state: 'deleted',
  })
  assert.equal(observedDeleted[key(aidenSession.ref)], undefined)

  // 5. Local restore removes the record and returns an active summary.
  const restoreOutcome = await runLocalArchiveOrRestore({
    session: { ...aidenSession, state: 'archived' },
    action: 'restore',
    currentArchived: reloaded.state.archivedSessions,
    persistArchived: async edit => {
      const saved = await reloaded.mutate(state => ({
        ...state,
        archivedSessions: edit(state.archivedSessions),
      }))
      return saved.archivedSessions
    },
    guard,
  })
  assert.equal(restoreOutcome.action, 'restore')
  assert.equal(restoreOutcome.session.state, 'active')
  assert.equal((await OrganizationStore.open(docs)).state.archivedSessions[key(aidenSession.ref)], undefined)
})

test('ArchivedList, ConversationCardMenu, SessionHeaderMenu, and ChatHeader expose Archive/Restore for local-archive runtimes', () => {
  const tZh = makeT(0)
  const aidenSession = makeSession('aiden-ui-1', { title: 'Aiden UI Task' })
  const localRecord = {
    ref: aidenSession.ref,
    hostId: aidenSession.hostId,
    model: aidenSession.model,
    cwd: aidenSession.cwd,
    title: aidenSession.title,
    runtimeId: aidenSession.runtimeId,
    runtimeLabel: aidenSession.runtimeLabel,
    archivedAt: '2026-12-10T01:00:00.000Z',
    status: 'archived',
    localOnly: true,
  }
  const orgWithLocalArchive = {
    ...emptyOrganizationState(),
    archivedSessions: { [key(aidenSession.ref)]: localRecord },
  }

  // ArchivedList renders Restore button for localOnly record even when canTaskControl is false.
  const archivedHtml = renderToStaticMarkup(
    React.createElement(ArchivedList, {
      t: tZh,
      records: [localRecord],
      org: orgWithLocalArchive,
      runtimeTargets: [],
      filter: '',
      canTaskControl: false,
      busy: false,
      onSelectSession: noop,
      onRestore: noop,
    }),
  )
  assert.match(archivedHtml, /Aiden UI Task/u)
  assert.match(archivedHtml, /cx-archived-restore-btn/u)
  assert.match(archivedHtml, /data-icon="host:restore"/u)

  // ConversationCardMenu renders Archive in View organization section when localArchiveAction='archive'.
  const cardMenuHtml = renderToStaticMarkup(
    React.createElement(ConversationCardMenu, {
      t: tZh,
      session: aidenSession,
      anchor: { x: 100, y: 100 },
      groups: [],
      currentGroupId: null,
      isPinned: false,
      tags: [],
      allTags: [],
      canMoveUp: false,
      canMoveDown: false,
      capabilities: { canFork: false, canArchive: false, canRestore: false, canDelete: false, canRenameNative: false },
      localArchiveAction: 'archive',
      busy: false,
      onClose: noop,
      onTogglePin: noop,
      onSetGroup: noop,
      onCreateGroupAndMove: noop,
      onSetTags: noop,
      onMoveDelta: noop,
      onArchiveOrRestore: noop,
    }),
  )
  assert.match(cardMenuHtml, /data-icon="host:archive"/u)
  assert.match(cardMenuHtml, />归档<\/span>/u)
  assert.doesNotMatch(cardMenuHtml, /原生会话/u)

  // ChatHeader shows Archived status tone on runtime icon + Restore quick button (without redundant header badge pills).
  const headerHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t: tZh,
      platform: { tasks: { control: async () => ({ ok: false, error: { code: 'adapter-unavailable' } }) } },
      target: aidenSession.ref,
      chat: { ...aidenSession, turns: [] },
      supportedCapabilities: [],
      creationUnverified: false,
      hasOutstanding: false,
      busy: false,
      error: '',
      feedback: '',
      unsupportedQuestion: false,
      org: orgWithLocalArchive,
      onArchiveSession: async () => ({ persisted: true }),
      onRestoreSession: async () => ({ persisted: true }),
      work: async () => {},
      read: async () => ({ ...aidenSession, turns: [] }),
      live: () => true,
      onFeedback: noop,
      onError: noop,
    }),
  )
  assert.match(headerHtml, /data-status-tone="archived"/u)
  assert.doesNotMatch(headerHtml, /cx-header-status|cx-badge/u)
  assert.match(headerHtml, /data-icon="reset"/u)

  // SessionHeaderMenu renders cleanly with localArchiveAction='archive'.
  const headerMenuHtml = renderToStaticMarkup(
    React.createElement(SessionHeaderMenu, {
      t: tZh,
      chat: { ...aidenSession, turns: [] },
      capabilities: { canFork: false, canArchive: false, canRestore: false, canDelete: false, canRenameNative: false },
      localArchiveAction: 'archive',
      groups: [],
      currentGroupId: null,
      tags: [],
      allTags: [],
      busy: false,
      onArchive: async () => {},
      onFeedback: noop,
      onError: noop,
    }),
  )
  assert.match(headerMenuHtml, /cx-header-menu-btn/u)
})

test('group header creation intents, workspace pre-selection (local + paired SSH), and post-create org assignment work accurately', () => {
  assert.equal(shouldShowGroupHeaderActions({ kind: 'pinned' }), true)
  assert.equal(shouldShowGroupHeaderActions({ kind: 'custom' }), true)
  assert.equal(shouldShowGroupHeaderActions({ kind: 'project' }), true)
  assert.equal(shouldShowGroupHeaderActions({ kind: 'native-group' }), true)
  assert.equal(shouldShowGroupHeaderActions({ kind: 'ungrouped' }), true)
  assert.equal(shouldShowGroupHeaderActions({ kind: 'project-root' }), false)

  assert.deepEqual(
    resolveGroupNewChatIntent({ id: PINNED_SECTION_ID, kind: 'pinned', items: [] }),
    { pinOnCreate: true },
  )
  assert.deepEqual(
    resolveGroupNewChatIntent({ id: 'custom:grp-1', kind: 'custom', groupId: 'grp-1', items: [] }),
    { targetGroupId: 'grp-1' },
  )
  assert.deepEqual(
    resolveGroupNewChatIntent({
      id: 'project:cordisx',
      kind: 'project',
      projectPath: '/Users/dev/cordisx',
      items: [makeSession('s-1', { hostId: 'local-host', cwd: '/Users/dev/cordisx' })],
    }),
    { workspaceCwd: '/Users/dev/cordisx', workspaceHostId: 'local-host' },
  )
  assert.deepEqual(
    resolveGroupNewChatIntent({
      id: 'native-group:ops',
      kind: 'native-group',
      items: [makeSession('s-2', { hostId: 'ssh-box', cwd: '/srv/ops' })],
    }),
    { workspaceCwd: '/srv/ops', workspaceHostId: 'ssh-box' },
  )
  assert.equal(
    resolveGroupNewChatIntent({ id: 'native-group:empty', kind: 'native-group', items: [] }),
    undefined,
  )
  assert.deepEqual(
    resolveGroupNewChatIntent({ id: 'custom:', kind: 'ungrouped', items: [] }),
    {},
  )
  assert.equal(
    resolveGroupNewChatIntent({ id: '__projects_root__', kind: 'project-root', items: [] }),
    undefined,
  )

  // Synthetic DOM events passed accidentally are ignored safely.
  assert.equal(normalizeCreateChatIntent({ nativeEvent: {} }), undefined)

  // Local vs paired SSH workspace selection.
  const localModel = {
    hostId: 'local',
    ref: { providerId: 'openai', modelId: 'gpt-5' },
    label: 'GPT-5',
    isDefault: true,
  }
  const sshModel = { hostId: 'ssh-1', ref: { providerId: 'openai', modelId: 'gpt-5' }, label: 'GPT-5 SSH' }
  const runtimeTargets = [
    { runtimeId: 'codex', runtimeLabel: 'Codex', serviceId: 'openai', serviceLabel: 'OpenAI', model: localModel },
    {
      runtimeId: 'codex-ssh',
      runtimeLabel: 'Codex SSH',
      serviceId: 'openai',
      serviceLabel: 'OpenAI',
      model: sshModel,
      workspace: { kind: 'ssh', cwd: '/srv/ops' },
    },
  ]

  // Project with paired SSH cwd selects the SSH runtimeTarget without clobbering local cwd.
  const sshPick = resolveWorkspaceIntentSelection({
    intent: { workspaceCwd: '/srv/ops', workspaceHostId: 'ssh-1' },
    runtimeTargets,
    models: [localModel, sshModel],
    chosen: JSON.stringify(['local', 'openai', 'gpt-5']),
  })
  assert.equal(sshPick.cwd, undefined)
  assert.equal(sshPick.chosen, JSON.stringify(['ssh-1', 'openai', 'gpt-5']))

  // Project with local cwd switches back from SSH target to local target and pre-selects cwd.
  const localPick = resolveWorkspaceIntentSelection({
    intent: { workspaceCwd: '/Users/dev/cordisx' },
    runtimeTargets,
    models: [localModel, sshModel],
    chosen: JSON.stringify(['ssh-1', 'openai', 'gpt-5']),
  })
  assert.equal(localPick.cwd, '/Users/dev/cordisx')
  assert.equal(localPick.chosen, JSON.stringify(['local', 'openai', 'gpt-5']))

  // Post-creation org intent application: pinOnCreate and targetGroupId.
  const created = createGroup(emptyOrganizationState(), 'Release Squad', () => 'grp-rel')
  const newPinnedRef = { providerId: 'acp-dsh-aiden', remoteSessionId: 'new-pinned' }
  const afterPin = applyCreateIntentToOrg(created.state, newPinnedRef, { pinOnCreate: true })
  assert.equal(isSessionPinned(afterPin, makeSession('new-pinned')), true)
  assert.equal(afterPin.order[PINNED_SECTION_ID]?.[0], key(newPinnedRef))

  const newGroupedRef = { providerId: 'acp-dsh-aiden', remoteSessionId: 'new-grouped' }
  const afterGroup = applyCreateIntentToOrg(afterPin, newGroupedRef, { targetGroupId: 'grp-rel' })
  assert.equal(afterGroup.sessions[key(newGroupedRef)]?.groupId, 'grp-rel')
})

test('ConversationList SSR renders hover + and ... buttons on pinned, custom, project, native-group, and recent headers — never on project-root wrapper — with zero counts', async () => {
  const tZh = makeT(0)
  const created = createGroup(emptyOrganizationState(), '前端工作区', () => 'grp-fe')
  const sessions = [
    makeSession('s-pin', { title: 'Pinned Chat', pinned: true }),
    makeSession('s-proj', { title: 'Project Chat', projectName: 'cordisx', cwd: '/Users/dev/cordisx' }),
    makeSession('s-ng', { title: 'Native Group Chat', groupName: 'TeamOps', cwd: '/Users/dev/ops' }),
    makeSession('s-recent', { title: 'Recent Chat', cwd: '' }),
  ]

  const html = renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: tZh,
      sessions,
      nativeGroups: [{ id: 'ng-empty', name: 'EmptyNativeGroup', sessionCount: 2 }],
      nativeProjects: [{ id: 'p-1', name: 'cordisx', rootPath: '/Users/dev/cordisx', sessionCount: 1 }],
      models: [],
      runtimeTargets: [],
      org: created.state,
      creating: false,
      filter: '',
      busy: false,
      unavailable: false,
      hasMore: false,
      canCreate: true,
      canTaskControl: false,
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
    }),
  )

  // Never re-introduces numeric counts beside group names.
  assert.doesNotMatch(html, /cx-group-count/u)

  const headerForSection = (kind, label) => {
    const pattern = new RegExp(
      `<section[^>]*data-section-kind="${kind}"[^>]*><div class="cx-group-header"[^>]*>[\\s\\S]*?<span class="cx-group-title">${label}</span>[\\s\\S]*?</div>`,
      'u',
    )
    return pattern.exec(html)?.[0] ?? ''
  }

  // 置顶, custom group, project sub-group, native-group with cwd, and 最近 all have BOTH + and ...
  for (
    const [kind, label] of [
      ['pinned', '置顶'],
      ['custom', '前端工作区'],
      ['project', 'cordisx'],
      ['native-group', 'TeamOps'],
      ['ungrouped', '最近'],
    ]
  ) {
    const header = headerForSection(kind, label)
    assert.ok(header, `expected header for ${kind}:${label}`)
    assert.match(header, /data-action-count="2"/u, `${kind}:${label} must have 2 actions (+ and ...)`)
    assert.match(header, /data-group-action="new-chat"/u, `${kind}:${label} must have + button`)
    assert.match(header, /data-icon="host:new"/u, `${kind}:${label} + button uses Host icon`)
    assert.match(header, /data-group-action="more"/u, `${kind}:${label} must have ... button`)
    assert.match(header, /data-icon="host:more"/u, `${kind}:${label} ... button uses Host icon`)
  }

  // Native group without known cwd renders ONLY ... (no + button).
  const emptyNativeHeader = headerForSection('native-group', 'EmptyNativeGroup')
  assert.ok(emptyNativeHeader)
  assert.match(emptyNativeHeader, /data-action-count="1"/u)
  assert.doesNotMatch(emptyNativeHeader, /data-group-action="new-chat"/u)
  assert.match(emptyNativeHeader, /data-group-action="more"/u)

  // Top-level collapsible 项目 (project-root) wrapper has ZERO hover action buttons.
  const projectRootHeader = headerForSection('project-root', '项目')
  assert.ok(projectRootHeader)
  assert.doesNotMatch(projectRootHeader, /cx-group-header-actions/u)
  assert.doesNotMatch(projectRootHeader, /data-group-action=/u)

  // CSS contract: zero !important, absolute zero-shift overlay, hover/focus-within/menu-open, touch & reduced motion.
  const css = await readFile(new URL('../src/conversation-list.css', import.meta.url), 'utf8')
  assert.doesNotMatch(css, /!important/u)
  assert.match(css, /\.cx-group-header\s*\{[\s\S]*?position:\s*relative;/u)
  assert.match(css, /\.cx-group-header-actions\s*\{[\s\S]*?position:\s*absolute;/u)
  assert.match(css, /\.cx-group-header:focus-within\s+\.cx-group-header-actions/u)
  assert.match(css, /\.cx-group-header\[data-menu-open="true"\]\s+\.cx-group-header-actions/u)
})
