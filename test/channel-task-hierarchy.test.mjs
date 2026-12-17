import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-channel-task-hierarchy-shim__.mjs', import.meta.url).href

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cordisx/ui') return { url: CORDISX_UI_SHIM_URL, shortCircuit: true }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url === CORDISX_UI_SHIM_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          import React from 'react'
          export const Button = ({ children, ...rest }) => React.createElement('button', { type: 'button', ...rest }, children)
          export const Icon = ({ name, ...rest }) => React.createElement('span', { 'data-icon-name': name, ...rest })
          export const StatusBadge = ({ children, ...rest }) => React.createElement('span', rest, children)
          export const SearchField = ({ value, ...rest }) => React.createElement('input', { type: 'search', value, onChange: () => {}, ...rest })
          export const Popover = ({ trigger, content, open }) => React.createElement('div', null, trigger, open ? content : null)
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const {
  buildChannelTaskHierarchy,
  countActiveChannelTasks,
  parseChannelTaskProjection,
} = await import('../src/channel-task.ts')
const { ChannelTaskTreeSection, CoordinatorTaskBadge } = await import('../src/channel-task-ui.tsx')
const { ChatHeader } = await import('../src/chat-header.tsx')
const { ConversationList } = await import('../src/conversation-list.tsx')
const { createConversationPaneRegistry, isPaneDetachHideable } = await import('../src/conversation-pane-contract.ts')
const { clearLaunchTargetCacheForTest, ConversationPaneNewPage } = await import('../src/conversation-pane-new-page.tsx')
const { getVisiblePanesForConversation, INITIAL_RIGHT_DOCK_STATE, openPaneTab } = await import(
  '../src/conversation-pane-state.ts'
)
const { messages } = await import('../src/locales.ts')
const { readNativeSessionMetadata } = await import('../src/native-session-metadata.ts')
const { buildConversationSections, emptyOrganizationState } = await import('../src/organization.ts')
const { resolveSessionIndicatorTone } = await import('../src/session-status.ts')
const { key } = await import('../src/session.ts')
const { LAZY_SIDE_CONVERSATION_PANE_PROVIDER } = await import('../src/side-conversation-pane-builtin.tsx')

const dictZh = messages(0)
const dictEn = messages(1)
const tZh = k => dictZh[k] ?? k
const tEn = k => dictEn[k] ?? k

function makeSession(overrides = {}) {
  const providerId = overrides.providerId ?? 'codex-local'
  const remoteSessionId = overrides.remoteSessionId ?? 'sess-1'
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId, remoteSessionId },
    hostId: 'host-1',
    model: { providerId, modelId: overrides.modelId ?? 'gpt-5' },
    cwd: overrides.cwd ?? '/repo',
    title: overrides.title ?? remoteSessionId,
    state: overrides.state ?? 'active',
    ...(overrides.runtimeId ? { runtimeId: overrides.runtimeId } : {}),
    ...(overrides.runtimeLabel ? { runtimeLabel: overrides.runtimeLabel } : {}),
    ...(overrides.channelTask !== undefined ? { channelTask: overrides.channelTask } : {}),
  }
}

test('parseChannelTaskProjection and readNativeSessionMetadata handle coordinator, task, legacy sessionId, and malformed inputs safely', () => {
  const coordinator = makeSession({
    remoteSessionId: 'coord-1',
    title: '飞书研发群',
    channelTask: {
      role: 'coordinator',
      channelLabel: '飞书研发群',
      activeChildCount: 2.9,
    },
  })
  const parsedCoord = readNativeSessionMetadata(coordinator).channelTask
  assert.deepEqual(parsedCoord, {
    role: 'coordinator',
    channelLabel: '飞书研发群',
    activeChildCount: 2,
  })

  const childTask = makeSession({
    providerId: 'claude-code-local',
    remoteSessionId: 'task-1',
    title: '修复登录鉴权',
    channelTask: {
      role: 'task',
      taskId: 'ctask_01',
      parentSessionRef: { providerId: 'codex-local', remoteSessionId: 'coord-1' },
      triggeredByName: 'Alice',
      triggeredByRole: 'admin',
      status: 'awaiting-approval',
      replyToMessageId: 'om_123',
    },
  })
  const parsedTask = readNativeSessionMetadata(childTask).channelTask
  assert.deepEqual(parsedTask, {
    role: 'task',
    taskId: 'ctask_01',
    parentSessionRef: { providerId: 'codex-local', remoteSessionId: 'coord-1' },
    triggeredByName: 'Alice',
    triggeredByRole: 'admin',
    status: 'awaiting-approval',
    replyToMessageId: 'om_123',
  })

  // Legacy/defensive parentSessionRef.sessionId alias still normalizes cleanly
  const legacyRef = parseChannelTaskProjection({
    role: 'task',
    parentSessionRef: { providerId: 'codex-local', sessionId: 'coord-legacy' },
    status: 'running',
  })
  assert.deepEqual(legacyRef?.parentSessionRef, {
    providerId: 'codex-local',
    remoteSessionId: 'coord-legacy',
  })

  // Absent & malformed inputs never throw and degrade cleanly
  assert.equal(readNativeSessionMetadata(makeSession()).channelTask, undefined)
  assert.equal(parseChannelTaskProjection(null), undefined)
  assert.equal(parseChannelTaskProjection('coordinator'), undefined)
  assert.equal(parseChannelTaskProjection([]), undefined)
  assert.equal(parseChannelTaskProjection({ role: 'unknown' }), undefined)
  assert.deepEqual(
    parseChannelTaskProjection({
      role: 'task',
      status: 'bogus-status',
      activeChildCount: -5,
      parentSessionRef: { providerId: 'codex-local' },
      triggeredByName: '   ',
    }),
    { role: 'task' },
  )

  // Live status tone mapping for all task statuses
  assert.equal(
    resolveSessionIndicatorTone(makeSession({ channelTask: { role: 'task', status: 'creating' } })),
    'running',
  )
  assert.equal(
    resolveSessionIndicatorTone(makeSession({ channelTask: { role: 'task', status: 'running' } })),
    'running',
  )
  assert.equal(
    resolveSessionIndicatorTone(makeSession({ channelTask: { role: 'task', status: 'awaiting-approval' } })),
    'waiting',
  )
  assert.equal(
    resolveSessionIndicatorTone(makeSession({ channelTask: { role: 'task', status: 'completed' } })),
    'idle',
  )
  assert.equal(
    resolveSessionIndicatorTone(makeSession({ channelTask: { role: 'task', status: 'failed' } })),
    'error',
  )
  assert.equal(
    resolveSessionIndicatorTone(makeSession({ channelTask: { role: 'task', status: 'cancelled' } })),
    'interrupted',
  )
})

test('buildChannelTaskHierarchy and buildConversationSections nest child tasks, auto-expand on search match, and fall back for orphans', () => {
  const coordinator = makeSession({
    remoteSessionId: 'coord-1',
    title: '飞书研发群',
    channelTask: { role: 'coordinator', channelLabel: '飞书研发群', activeChildCount: 1 },
  })
  const runningChild = makeSession({
    providerId: 'claude-code-local',
    remoteSessionId: 'task-1',
    title: '排查 Redis 超时',
    channelTask: {
      role: 'task',
      taskId: 'ctask_redis',
      parentSessionRef: coordinator.ref,
      triggeredByName: 'Alice',
      triggeredByRole: 'admin',
      status: 'running',
    },
  })
  const doneChild = makeSession({
    providerId: 'acp-aiden',
    remoteSessionId: 'task-2',
    title: '生成发布说明',
    channelTask: {
      role: 'task',
      taskId: 'ctask_notes',
      parentSessionRef: coordinator.ref,
      triggeredByName: 'Bob',
      triggeredByRole: 'member',
      status: 'completed',
    },
  })
  const orphanTask = makeSession({
    remoteSessionId: 'task-orphan',
    title: '孤立任务（父会话已归档）',
    channelTask: {
      role: 'task',
      parentSessionRef: { providerId: 'codex-local', remoteSessionId: 'missing-coord' },
      status: 'completed',
    },
  })
  const normalChat = makeSession({
    remoteSessionId: 'plain-1',
    title: '普通会话',
  })

  const allSessions = [coordinator, runningChild, doneChild, orphanTask, normalChat]
  const org = emptyOrganizationState()

  const sections = buildConversationSections({
    sessions: allSessions,
    org,
    models: [],
    runtimeTargets: [],
    t: tZh,
  })
  const topIds = sections.flatMap(sec => sec.items.map(s => s.ref.remoteSessionId))
  assert.deepEqual(topIds, ['coord-1', 'task-orphan', 'plain-1'])

  const hierarchy = buildChannelTaskHierarchy({ sessions: allSessions })
  assert.deepEqual(
    hierarchy.childrenByParentKey.get(key(coordinator.ref))?.map(s => s.ref.remoteSessionId),
    ['task-1', 'task-2'],
  )
  assert.equal(countActiveChannelTasks(coordinator, [runningChild, doneChild]), 1)

  // Search matching child task by sender name keeps parent Coordinator visible and auto-expanded
  const searchedSections = buildConversationSections({
    sessions: allSessions,
    org,
    models: [],
    runtimeTargets: [],
    t: tZh,
    searchTerm: 'Alice',
  })
  assert.deepEqual(
    searchedSections.flatMap(sec => sec.items.map(s => s.ref.remoteSessionId)),
    ['coord-1'],
  )
  const searchedHierarchy = buildChannelTaskHierarchy({
    sessions: allSessions,
    searchTerm: 'Alice',
    matchesSession: s => (s.title ?? '').includes('Redis') || s.channelTask?.triggeredByName === 'Alice',
  })
  assert.equal(searchedHierarchy.autoExpandedParentKeys.has(key(coordinator.ref)), true)
  assert.deepEqual(
    searchedHierarchy.childrenByParentKey.get(key(coordinator.ref))?.map(s => s.ref.remoteSessionId),
    ['task-1'],
  )

  // When parent Coordinator is locally archived, its child tasks fall back to top-level
  const orgWithArchivedCoord = {
    ...org,
    archivedSessions: {
      [key(coordinator.ref)]: {
        ref: coordinator.ref,
        hostId: 'host-1',
        model: coordinator.model,
        cwd: '/repo',
        title: coordinator.title,
        archivedAt: '2026-12-17T08:00:00Z',
        status: 'archived',
        localOnly: true,
      },
    },
  }
  const orphanFallbackSections = buildConversationSections({
    sessions: allSessions,
    org: orgWithArchivedCoord,
    models: [],
    runtimeTargets: [],
    t: tZh,
  })
  assert.deepEqual(
    orphanFallbackSections.flatMap(sec => sec.items.map(s => s.ref.remoteSessionId)),
    ['task-1', 'task-2', 'task-orphan', 'plain-1'],
  )
})

test('ConversationList renders Coordinator badge, indented collapsible child task rows, sender chips, and right-dock open button', () => {
  const coordinator = makeSession({
    remoteSessionId: 'coord-1',
    title: '飞书研发群',
    channelTask: { role: 'coordinator', channelLabel: '飞书研发群', activeChildCount: 1 },
  })
  const runningChild = makeSession({
    providerId: 'claude-code-local',
    remoteSessionId: 'task-1',
    title: '修复构建脚本',
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    channelTask: {
      role: 'task',
      taskId: 'ctask_build',
      parentSessionRef: coordinator.ref,
      triggeredByName: 'Alice',
      triggeredByRole: 'admin',
      status: 'running',
    },
  })
  const waitingChild = makeSession({
    providerId: 'acp-aiden',
    remoteSessionId: 'task-2',
    title: '执行数据库迁移',
    runtimeId: 'aiden',
    runtimeLabel: 'Aiden',
    channelTask: {
      role: 'task',
      taskId: 'ctask_migrate',
      parentSessionRef: coordinator.ref,
      triggeredByName: 'Bob',
      triggeredByRole: 'member',
      status: 'awaiting-approval',
    },
  })

  const html = renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: tZh,
      sessions: [coordinator, runningChild, waitingChild],
      models: [],
      runtimeTargets: [],
      org: emptyOrganizationState(),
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
      onOpenInRightDock: () => {},
      onArchiveOrRestore: () => {},
      onGroupModeChange: () => {},
      onCreateGroupAndMove: () => {},
      onRenameGroup: () => {},
      onDeleteGroup: () => {},
      onToggleSectionCollapsed: () => {},
      onTogglePin: () => {},
      onSetSessionGroup: () => {},
      onSetSessionTags: () => {},
      onMoveSession: () => {},
      onMoveSessionByDelta: () => {},
    }),
  )

  assert.ok(html.includes('data-coordinator-group='), 'Should render coordinator wrapper')
  assert.ok(html.includes('data-coordinator-badge="true"'), 'Should render coordinator count badge')
  assert.ok(html.includes('data-coordinator-toggle="true"'), 'Should render collapse/expand toggle')
  assert.ok(html.includes('data-channel-task-row="true"'), 'Should render indented child task rows')
  assert.ok(html.includes('修复构建脚本'))
  assert.ok(html.includes('执行数据库迁移'))
  assert.ok(html.includes('Alice · 管理员'))
  assert.ok(html.includes('Bob · 成员'))
  assert.ok(html.includes('data-tone="running"'))
  assert.ok(html.includes('data-tone="waiting"'))
  assert.ok(html.includes('data-channel-task-action="open-in-right-dock"'))
  assert.ok(html.includes('在右侧打开'))

  // Collapsed state renders compact summary toggle instead of child rows
  const collapsedHtml = renderToStaticMarkup(
    React.createElement(ChannelTaskTreeSection, {
      t: tEn,
      coordinatorKey: key(coordinator.ref),
      childrenSessions: [runningChild, waitingChild],
      activeCount: 2,
      collapsed: true,
      org: emptyOrganizationState(),
      runtimeTargets: [],
      onToggleCollapsed: () => {},
      onSelectSession: () => {},
      onOpenInRightDock: () => {},
      onOpenMenu: () => {},
    }),
  )
  assert.ok(collapsedHtml.includes('data-channel-task-collapsed-toggle='))
  assert.ok(collapsedHtml.includes('2 linked tasks · 2 active'))
  assert.equal(collapsedHtml.includes('data-channel-task-row="true"'), false)

  // Badge stays absent when count is zero
  assert.equal(
    renderToStaticMarkup(React.createElement(CoordinatorTaskBadge, { t: tZh, activeCount: 0, totalCount: 0 })),
    '',
  )
})

test('ChatHeader trigger, Right-Dock New Page Linked Tasks group, and Right-Dock tab state (no detach-hide button)', () => {
  clearLaunchTargetCacheForTest()
  const coordinator = makeSession({
    remoteSessionId: 'coord-1',
    title: '研发群协调会话',
    channelTask: { role: 'coordinator', activeChildCount: 1 },
  })
  const childTask = makeSession({
    providerId: 'claude-code-local',
    remoteSessionId: 'task-1',
    title: '自动化回归测试',
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    channelTask: {
      role: 'task',
      taskId: 'ctask_e2e',
      parentSessionRef: coordinator.ref,
      triggeredByName: 'Alice',
      triggeredByRole: 'admin',
      status: 'running',
    },
  })

  // 1. ChatHeader shows compact task-count trigger for Coordinator with linked tasks
  const headerHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t: tZh,
      platform: { status: () => ({ hostId: 'h1', mode: 'read-write', supportedCapabilities: [] }) },
      target: coordinator.ref,
      chat: { ...coordinator, turns: [] },
      supportedCapabilities: [],
      creationUnverified: false,
      hasOutstanding: false,
      busy: false,
      feedback: '',
      work: async () => {},
      read: async () => ({ ...coordinator, turns: [] }),
      live: () => true,
      onFeedback: () => {},
      onError: () => {},
      rightDock: {
        rightDockOpen: false,
        rightDockHasTabs: false,
        onToggleRightDock: () => {},
        onOpenSessionInRightDock: () => {},
      },
      channelTasks: {
        sessions: [coordinator, childTask],
        runtimeTargets: [],
      },
    }),
  )
  assert.ok(headerHtml.includes('data-header-action="coordinator-tasks"'))
  assert.ok(headerHtml.includes('data-has-active="true"'))
  assert.ok(headerHtml.includes('关联任务 (1)'))

  // 2. Right-Dock [+] New Page renders "关联任务" / "Linked Tasks" alongside "对话"
  const registry = createConversationPaneRegistry({
    initialProviders: [LAZY_SIDE_CONVERSATION_PANE_PROVIDER],
  })
  const newPageZhHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneNewPage, {
      t: tZh,
      active: true,
      providers: registry.list(),
      linkedChannelTasks: [childTask],
      onOpenProvider: () => {},
      onOpenSideBrowse: () => {},
      onOpenLaunchTarget: () => {},
      onOpenLinkedTask: () => {},
    }),
  )
  assert.ok(newPageZhHtml.includes('data-target-group-id="group:linked-tasks"'))
  assert.ok(newPageZhHtml.includes('关联任务'))
  assert.ok(newPageZhHtml.includes('自动化回归测试'))
  assert.ok(newPageZhHtml.includes('运行中 · Alice · 管理员 · Claude Code'))
  assert.ok(newPageZhHtml.includes('data-target-group-id="group:conversation"'))

  const newPageEnHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneNewPage, {
      t: tEn,
      active: true,
      providers: registry.list(),
      linkedChannelTasks: [childTask],
      onOpenProvider: () => {},
      onOpenSideBrowse: () => {},
      onOpenLaunchTarget: () => {},
      onOpenLinkedTask: () => {},
    }),
  )
  assert.ok(newPageEnHtml.includes('Linked Tasks'))
  assert.ok(newPageEnHtml.includes('Running · Alice · Admin · Claude Code'))

  // 3. Opening child task in existing Right-Side Multi-Window Dock tab state uses real ChatPane tab and disables detach-hide
  const provider = registry.get('side-conversation')
  assert.ok(provider)
  const opened = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider,
    activeConversationId: key(coordinator.ref),
    title: childTask.title,
    params: {
      mode: 'chat',
      threadId: key(childTask.ref),
      sessionRef: childTask.ref,
    },
  })
  assert.equal(opened.pane.type, 'side-conversation')
  assert.equal(opened.pane.params.mode, 'chat')
  assert.deepEqual(opened.pane.params.sessionRef, childTask.ref)
  const visible = getVisiblePanesForConversation(opened.state.panes, key(coordinator.ref))
  assert.equal(visible.length, 1)
  assert.equal(visible[0].paneId, opened.pane.paneId)
  // Task chat tabs MUST NOT show detach-hide [🙈] button (only normal [×] close)
  assert.equal(isPaneDetachHideable(opened.pane, provider), false)
})
