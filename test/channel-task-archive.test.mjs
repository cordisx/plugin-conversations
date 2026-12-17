import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-channel-task-archive-shim__.mjs', import.meta.url).href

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
          export const Dialog = ({ open, title, description, width, children, actions }) => open
            ? React.createElement('div', { role: 'dialog', 'data-width': width },
              React.createElement('h2', null, title),
              description ? React.createElement('p', null, description) : null,
              children,
              React.createElement('div', null, actions),
            )
            : null
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const {
  archivedRecordFromSummary,
  patchSessionSummaryList,
  projectionToSummary,
  summaryFromArchivedRecord,
} = await import('../src/archived-sessions.ts')
const { messages } = await import('../src/locales.ts')
const { emptyOrganizationState } = await import('../src/organization.ts')
const { OrganizationStore } = await import('../src/organization-store.ts')
const { key } = await import('../src/session.ts')
const { SideArchiveDialog } = await import('../src/side-archive-dialog.tsx')
const { linkSideConversation, resolveLinkedSideSessionsForAction } = await import(
  '../src/side-conversation-relations.ts'
)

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
    cwd: '/repo',
    title: overrides.title ?? remoteSessionId,
    state: overrides.state ?? 'active',
    ...(overrides.channelTask !== undefined ? { channelTask: overrides.channelTask } : {}),
  }
}

function createMemoryDocs() {
  const map = new Map()
  return {
    async load(id) {
      const hit = map.get(id)
      return hit
        ? {
          status: 'loaded',
          snapshot: { revision: hit.revision, schemaVersion: hit.schemaVersion, value: structuredClone(hit.value) },
        }
        : { status: 'missing' }
    },
    async replace(input) {
      const prev = map.get(input.documentId)
      const nextRev = (prev?.revision ?? 0) + 1
      const entry = { revision: nextRev, schemaVersion: input.schemaVersion, value: structuredClone(input.value) }
      map.set(input.documentId, entry)
      return { status: 'accepted', snapshot: entry }
    },
  }
}

test('resolveLinkedSideSessionsForAction cascades linked channelTask children together with sideParent side chats on archive and restore', async () => {
  const coordinator = makeSession({
    remoteSessionId: 'coord-1',
    title: '研发群协调会话',
    channelTask: { role: 'coordinator', activeChildCount: 2 },
  })
  const task1 = makeSession({
    providerId: 'claude-code-local',
    remoteSessionId: 'task-1',
    title: '任务一：修复鉴权',
    channelTask: {
      role: 'task',
      taskId: 'ctask_1',
      parentSessionRef: coordinator.ref,
      triggeredByName: 'Alice',
      triggeredByRole: 'admin',
      status: 'running',
    },
  })
  const task2 = makeSession({
    providerId: 'acp-aiden',
    remoteSessionId: 'task-2',
    title: '任务二：更新文档',
    channelTask: {
      role: 'task',
      taskId: 'ctask_2',
      parentSessionRef: coordinator.ref,
      triggeredByName: 'Bob',
      triggeredByRole: 'member',
      status: 'completed',
    },
  })
  const sideChat = makeSession({
    remoteSessionId: 'side-1',
    title: '侧边追问：部署计划',
  })
  const taskSubSide = makeSession({
    remoteSessionId: 'side-of-task-1',
    title: '任务一的侧边笔记',
  })

  let org = emptyOrganizationState()
  org = linkSideConversation(org, sideChat.ref, key(coordinator.ref), 'side-branch')
  org = linkSideConversation(org, taskSubSide.ref, key(task1.ref), 'side-branch')
  // Even if task1 was also attached as a tab earlier, deduplication guarantees it appears once
  org = linkSideConversation(org, task1.ref, key(coordinator.ref), 'attached-tab')

  const activeSessions = [coordinator, task1, task2, sideChat, taskSubSide]

  // Archiving Coordinator includes task1, taskSubSide, task2, and sideChat without duplicates
  const toArchive = resolveLinkedSideSessionsForAction({
    org,
    parentKey: key(coordinator.ref),
    action: 'archive',
    activeSessions,
  })
  assert.deepEqual(
    toArchive.map(s => s.ref.remoteSessionId),
    ['task-1', 'side-of-task-1', 'task-2', 'side-1'],
  )

  // Archiving an individual child task (task2) has NO children and archives standalone cleanly
  const standaloneTask2 = resolveLinkedSideSessionsForAction({
    org,
    parentKey: key(task2.ref),
    action: 'archive',
    activeSessions,
  })
  assert.deepEqual(standaloneTask2, [])

  // Persist archived records (including channelTask metadata) through OrganizationStore round-trip
  const docs = createMemoryDocs()
  const store = await OrganizationStore.open(docs)
  await store.mutate(() => ({
    ...org,
    archivedSessions: {
      [key(task1.ref)]: archivedRecordFromSummary(task1, '2026-12-17T08:10:00Z', 'archived', true),
      [key(sideChat.ref)]: archivedRecordFromSummary(sideChat, '2026-12-17T08:10:01Z', 'archived', true),
    },
  }))
  const reloaded = await OrganizationStore.open(docs)
  assert.deepEqual(reloaded.state.archivedSessions[key(task1.ref)]?.channelTask, task1.channelTask)
  assert.deepEqual(
    summaryFromArchivedRecord(reloaded.state.archivedSessions[key(task1.ref)]).channelTask,
    task1.channelTask,
  )

  // Restoring Coordinator finds BOTH locally archived (task1, sideChat) AND Host catalog-archived (task2)
  const hostArchivedTask2 = { ...task2, state: 'archived' }
  const toRestore = resolveLinkedSideSessionsForAction({
    org: reloaded.state,
    parentKey: key(coordinator.ref),
    action: 'restore',
    activeSessions: [],
    archivedCatalogSessions: [hostArchivedTask2],
  })
  assert.deepEqual(
    toRestore.map(s => s.ref.remoteSessionId),
    ['task-1', 'task-2', 'side-1'],
  )
})

test('projectionToSummary and patchSessionSummaryList preserve channelTask metadata on live updates', () => {
  const taskSummary = makeSession({
    remoteSessionId: 'task-1',
    title: '初始任务标题',
    channelTask: {
      role: 'task',
      taskId: 'ctask_live',
      parentSessionRef: { providerId: 'codex-local', remoteSessionId: 'coord-1' },
      triggeredByName: 'Alice',
      status: 'running',
    },
  })
  const liveProjectionWithoutTaskField = {
    ...makeSession({ remoteSessionId: 'task-1', title: '更新后任务标题' }),
    turns: [],
  }
  const patched = patchSessionSummaryList([taskSummary], projectionToSummary(liveProjectionWithoutTaskField), false)
  assert.equal(patched[0].title, '更新后任务标题')
  assert.deepEqual(patched[0].channelTask, taskSummary.channelTask)

  const liveProjectionWithUpdatedStatus = {
    ...taskSummary,
    channelTask: { ...taskSummary.channelTask, status: 'completed' },
    turns: [],
  }
  const patchedCompleted = patchSessionSummaryList(patched, projectionToSummary(liveProjectionWithUpdatedStatus), false)
  assert.equal(patchedCompleted[0].channelTask?.status, 'completed')
})

test('SideArchiveDialog renders unified archive/restore copy for Coordinator tasks and mixed tasks + side chats', () => {
  const coordinator = makeSession({
    remoteSessionId: 'coord-1',
    title: '飞书研发群',
    channelTask: { role: 'coordinator', activeChildCount: 2 },
  })
  const task1 = makeSession({
    remoteSessionId: 'task-1',
    title: '修复线上报错',
    channelTask: { role: 'task', parentSessionRef: coordinator.ref, status: 'running' },
  })
  const task2 = makeSession({
    remoteSessionId: 'task-2',
    title: '补充单元测试',
    channelTask: { role: 'task', parentSessionRef: coordinator.ref, status: 'completed' },
  })
  const sideChat = makeSession({
    remoteSessionId: 'side-1',
    title: '侧边讨论：架构方案',
  })

  // Tasks-only Coordinator archive (zh)
  const tasksOnlyZh = renderToStaticMarkup(
    React.createElement(SideArchiveDialog, {
      t: tZh,
      pending: { action: 'archive', parent: coordinator, linkedSessions: [task1, task2] },
      org: emptyOrganizationState(),
      busy: false,
      onClose: () => {},
      onConfirmAll: async () => {},
      onConfirmMainOnly: async () => {},
    }),
  )
  assert.ok(tasksOnlyZh.includes('统一归档关联任务？'))
  assert.ok(tasksOnlyZh.includes('统一归档主会话 + 2 个关联任务'))
  assert.ok(tasksOnlyZh.includes('仅归档主会话'))
  assert.ok(tasksOnlyZh.includes('data-role="task"'))
  assert.ok(tasksOnlyZh.includes('data-side-archive-active-warning="true"'))
  assert.ok(tasksOnlyZh.includes('包含 1 个进行中的关联任务'))
  assert.ok(tasksOnlyZh.includes('data-side-archive-active-status="running"'))
  assert.ok(tasksOnlyZh.includes('修复线上报错'))
  assert.ok(tasksOnlyZh.includes('补充单元测试'))

  // Mixed tasks + side chats archive (zh & en)
  const mixedZh = renderToStaticMarkup(
    React.createElement(SideArchiveDialog, {
      t: tZh,
      pending: { action: 'archive', parent: coordinator, linkedSessions: [task1, task2, sideChat] },
      org: emptyOrganizationState(),
      busy: false,
      onClose: () => {},
      onConfirmAll: async () => {},
      onConfirmMainOnly: async () => {},
    }),
  )
  assert.ok(mixedZh.includes('统一归档关联任务与侧边对话？'))
  assert.ok(mixedZh.includes('统一归档主会话 + 3 个关联任务/侧边对话'))
  assert.ok(mixedZh.includes('仅归档主会话'))
  assert.ok(mixedZh.includes('data-role="task"'))
  assert.ok(mixedZh.includes('data-role="side"'))
  assert.ok(mixedZh.includes('侧边对话'))

  const mixedEn = renderToStaticMarkup(
    React.createElement(SideArchiveDialog, {
      t: tEn,
      pending: { action: 'restore', parent: coordinator, linkedSessions: [task1, sideChat] },
      org: emptyOrganizationState(),
      busy: false,
      onClose: () => {},
      onConfirmAll: async () => {},
      onConfirmMainOnly: async () => {},
    }),
  )
  assert.ok(mixedEn.includes('Restore linked tasks &amp; side chats?'))
  assert.ok(mixedEn.includes('Restore main + 2 linked tasks/side chats'))
  assert.ok(mixedEn.includes('Restore main only'))
  assert.equal(mixedEn.includes('data-side-archive-active-warning="true"'), false)
})
