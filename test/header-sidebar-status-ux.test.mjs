import './source-imports.mjs'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
export const Button = ({ children, ...rest }) => React.createElement('button', { type: 'button', ...rest }, children)
export const Icon = ({ name, className, ...rest }) =>
  React.createElement('span', { className, 'data-icon': name, ...rest })
export const StatusBadge = ({ children, tone, ...rest }) =>
  React.createElement('span', { 'data-tone': tone, ...rest }, children)
export const SearchField = ({ value, onChange, ...rest }) =>
  React.createElement('input', { value: value ?? '', onChange: e => onChange?.(e.target.value), readOnly: true, ...rest })
export const Select = ({ value, ...rest }) => React.createElement('div', { 'data-select': value, ...rest })
export const SelectionRail = ({ value, ...rest }) => React.createElement('div', { 'data-rail': value, ...rest })
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content }) =>
  React.createElement('div', null, trigger, open ? content : null)
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const MarkdownEditor = React.forwardRef(({ value, onValueChange, ...rest }, ref) =>
  React.createElement('textarea', { ref, value: value ?? '', onChange: e => onValueChange?.(e.target.value), ...rest })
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

const { messages } = await import('../src/locales.ts')
const { ChatHeader } = await import('../src/chat-header.tsx')
const { ConversationList } = await import('../src/conversation-list.tsx')
const { OptimisticCreateChatPane, createOptimisticSessionState } = await import('../src/optimistic-create.tsx')
const { computeStatusTooltipPosition, SessionRuntimeStatusIcon } = await import('../src/session-status-icon.tsx')
const {
  buildSessionStatusIndicator,
  extractSessionStatusFields,
  resolveSessionIndicatorTone,
  sessionProjectionStatusSignature,
} = await import('../src/session-status.ts')
const { patchSessionSummaryList, projectionToSummary } = await import('../src/archived-sessions.ts')
const { emptyOrganizationState } = await import('../src/organization.ts')

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

const REF = { providerId: 'aiden', remoteSessionId: 'sess-codex-live-1' }

const STALE_LIST_SUMMARY = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: REF,
  hostId: 'codex-local',
  runtimeId: 'codex',
  runtimeLabel: 'Codex',
  model: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
  cwd: '/Users/dev/cordisxmono',
  title: '优化插件侧边栏状态同步',
  state: 'active',
  updatedAt: '2026-12-11T15:55:00.000Z',
}

const RUNNING_PROJECTION = {
  ...STALE_LIST_SUMMARY,
  updatedAt: '2026-12-11T16:00:00.000Z',
  turns: [
    {
      id: 'turn-1',
      state: 'completed',
      items: [{ id: 'u1', kind: 'user-message', text: '先查一下侧边栏状态' }],
    },
    {
      id: 'turn-2',
      state: 'in-progress',
      items: [{ id: 'u2', kind: 'user-message', text: '修复状态点和浮层层级' }],
    },
  ],
}

const COMPLETED_PROJECTION = {
  ...RUNNING_PROJECTION,
  updatedAt: '2026-12-11T16:01:00.000Z',
  turns: [
    ...RUNNING_PROJECTION.turns.slice(0, 1),
    {
      id: 'turn-2',
      state: 'completed',
      items: [
        { id: 'u2', kind: 'user-message', text: '修复状态点和浮层层级' },
        { id: 'a2', kind: 'assistant-message', text: '已完成修复。' },
      ],
    },
  ],
}

const RUNTIME_TARGETS = [
  {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'aiden',
    serviceLabel: 'Aiden',
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      ref: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
      hostId: 'codex-local',
      label: 'gpt-6.1-terra',
      isDefault: true,
      features: [],
    },
  },
]

test('Item 1: ChatHeader and OptimisticCreateChatPane omit redundant status pills while keeping runtime status dot', () => {
  const noop = () => {}
  const runningHeaderHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t: tZh,
      platform: {
        tasks: { control: async () => ({ ok: true, value: { action: 'restore', session: RUNNING_PROJECTION } }) },
      },
      target: REF,
      chat: RUNNING_PROJECTION,
      runtime: { runtimeId: 'codex', runtimeLabel: 'Codex' },
      run: RUNNING_PROJECTION.turns[1],
      supportedCapabilities: ['tasks.control'],
      creationUnverified: false,
      hasOutstanding: false,
      busy: false,
      feedback: '',
      resolveSessionLink: async () => 'http://127.0.0.1/sessions/aiden/sess-codex-live-1',
      work: async () => {},
      read: async () => RUNNING_PROJECTION,
      live: () => true,
      onFeedback: noop,
      onError: noop,
    }),
  )

  assert.doesNotMatch(runningHeaderHtml, /cx-header-status/u)
  assert.doesNotMatch(runningHeaderHtml, /cx-badge/u)
  assert.doesNotMatch(runningHeaderHtml, /进行中/u)
  assert.match(runningHeaderHtml, /data-header-action="copy-link"/u)
  assert.doesNotMatch(runningHeaderHtml, /data-header-action="open-new-tab"|在新标签页打开/u)
  assert.match(runningHeaderHtml, /data-status-tone="running"/u)
  assert.match(runningHeaderHtml, /aria-label="运行时: Codex · 运行中"/u)
  const headerIconTag = runningHeaderHtml.match(/<span[^>]*class="cx-row-runtime-icon[^"]*"[^>]*>/u)
  assert.ok(headerIconTag, 'expected header runtime status icon trigger')
  assert.doesNotMatch(headerIconTag[0], /\btitle=/u, 'header runtime status icon must not set native title')

  const archivedProjection = { ...COMPLETED_PROJECTION, state: 'archived' }
  const archivedHeaderHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t: tZh,
      platform: {
        tasks: { control: async () => ({ ok: true, value: { action: 'restore', session: archivedProjection } }) },
      },
      target: REF,
      chat: archivedProjection,
      runtime: { runtimeId: 'codex', runtimeLabel: 'Codex' },
      supportedCapabilities: ['tasks.control'],
      creationUnverified: false,
      hasOutstanding: false,
      busy: false,
      feedback: '',
      work: async () => {},
      read: async () => archivedProjection,
      live: () => true,
      onFeedback: noop,
      onError: noop,
    }),
  )
  assert.doesNotMatch(archivedHeaderHtml, /cx-header-status|cx-badge/u)
  assert.match(archivedHeaderHtml, /data-status-tone="archived"/u)

  const optimistic = createOptimisticSessionState({
    model: RUNTIME_TARGETS[0].model,
    matchedTarget: RUNTIME_TARGETS[0],
    cwd: '/Users/dev/cordisxmono',
    draft: { text: '排查侧边栏浮层层级问题', note: '' },
    effort: 'medium',
    attachmentNames: [],
  })
  const optimisticHtml = renderToStaticMarkup(
    React.createElement(OptimisticCreateChatPane, {
      t: tZh,
      optimistic,
      runtimeTargets: RUNTIME_TARGETS,
      showExpandListButton: false,
      onExpandList: noop,
      onReturnToList: noop,
    }),
  )
  assert.doesNotMatch(optimisticHtml, /cx-header-status|cx-badge/u)
  assert.doesNotMatch(optimisticHtml, /进行中/u)
  assert.match(optimisticHtml, /data-status-tone="running"/u)
})

test('Item 2: live projection status overrides stale list summaries and flows into sidebar summaries and ConversationList', () => {
  // Stale idle summary + live running projection => running (matches header).
  assert.equal(resolveSessionIndicatorTone(STALE_LIST_SUMMARY), 'idle')
  assert.equal(resolveSessionIndicatorTone(STALE_LIST_SUMMARY, RUNNING_PROJECTION), 'running')

  // Stale running summary + completed live projection => idle (stale summary never overrides live projection).
  const staleRunningSummary = {
    ...STALE_LIST_SUMMARY,
    runState: 'running',
    activeTurn: true,
    isRunning: true,
    running: true,
    lastTurnState: 'in-progress',
  }
  assert.equal(resolveSessionIndicatorTone(staleRunningSummary), 'running')
  assert.equal(resolveSessionIndicatorTone(staleRunningSummary, COMPLETED_PROJECTION), 'idle')

  // Pending question in live projection => waiting.
  const waitingProjection = {
    ...RUNNING_PROJECTION,
    pendingQuestions: [
      {
        contract: 'cordisx.platform-question/v1',
        schemaVersion: 1,
        requestKey: 'req-1',
        turnId: 'turn-2',
        blocking: true,
        questions: [
          {
            id: 'q1',
            mode: 'choice',
            prompt: 'Allow command?',
            choices: ['Yes', 'No'],
          },
        ],
      },
    ],
  }
  assert.equal(resolveSessionIndicatorTone(STALE_LIST_SUMMARY, waitingProjection), 'waiting')

  // projectionToSummary + patchSessionSummaryList propagate running -> idle into sidebar list state.
  const runningSummary = projectionToSummary(RUNNING_PROJECTION)
  assert.equal(runningSummary.runState, 'running')
  assert.equal(runningSummary.activeTurn, true)
  assert.equal(resolveSessionIndicatorTone(runningSummary), 'running')

  const afterRunningPatch = patchSessionSummaryList([STALE_LIST_SUMMARY], runningSummary, false)
  assert.notEqual(afterRunningPatch, undefined)
  assert.equal(resolveSessionIndicatorTone(afterRunningPatch[0]), 'running')
  assert.equal(afterRunningPatch[0].updatedAt, RUNNING_PROJECTION.updatedAt)

  // Summary-only rename patch without explicit status fields preserves running status!
  const afterRenamePatch = patchSessionSummaryList(
    afterRunningPatch,
    { ...STALE_LIST_SUMMARY, title: '已重命名会话' },
    false,
  )
  assert.equal(afterRenamePatch[0].title, '已重命名会话')
  assert.equal(resolveSessionIndicatorTone(afterRenamePatch[0]), 'running')

  // Completed projection clears running status back to idle.
  const completedSummary = projectionToSummary(COMPLETED_PROJECTION)
  const afterCompletePatch = patchSessionSummaryList(afterRenamePatch, completedSummary, false)
  assert.equal(resolveSessionIndicatorTone(afterCompletePatch[0]), 'idle')
  assert.equal(afterCompletePatch[0].activeTurn, false)

  // Signature stays stable across streaming text deltas inside the same in-progress turn,
  // and changes immediately when turn status transitions to completed.
  const streamedDeltaProjection = {
    ...RUNNING_PROJECTION,
    turns: [
      RUNNING_PROJECTION.turns[0],
      {
        ...RUNNING_PROJECTION.turns[1],
        items: [
          ...RUNNING_PROJECTION.turns[1].items,
          { id: 'a-stream', kind: 'assistant-message', text: '正在增量输出…' },
        ],
      },
    ],
  }
  assert.equal(
    sessionProjectionStatusSignature(RUNNING_PROJECTION),
    sessionProjectionStatusSignature(streamedDeltaProjection),
  )
  assert.notEqual(
    sessionProjectionStatusSignature(RUNNING_PROJECTION),
    sessionProjectionStatusSignature(COMPLETED_PROJECTION),
  )

  // ConversationList renders the active sidebar card with the unified running status dot
  // even when the raw `sessions` array still holds the stale idle summary.
  const noop = () => {}
  const listHtml = renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: tZh,
      sessions: [STALE_LIST_SUMMARY],
      activeSessionProjection: RUNNING_PROJECTION,
      models: [RUNTIME_TARGETS[0].model],
      runtimeTargets: RUNTIME_TARGETS,
      org: emptyOrganizationState(),
      selected: REF,
      creating: false,
      filter: '',
      busy: false,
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
    }),
  )
  assert.match(listHtml, /data-status-tone="running"/u)
  assert.match(listHtml, /aria-label="运行时: Codex · 运行中"/u)
  assert.doesNotMatch(listHtml, /空闲就绪/u)
  const sidebarRowBtnTag = listHtml.match(/<button[^>]*class="cx-conversation-row"[^>]*>/u)
  assert.ok(sidebarRowBtnTag, 'expected sidebar conversation row button')
  assert.doesNotMatch(
    sidebarRowBtnTag[0],
    /\btitle=/u,
    'sidebar conversation row button must not set native title that inherits onto status icon',
  )
  const sidebarIconTag = listHtml.match(/<span[^>]*class="cx-row-runtime-icon[^"]*"[^>]*>/u)
  assert.ok(sidebarIconTag, 'expected sidebar runtime status icon trigger')
  assert.doesNotMatch(sidebarIconTag[0], /\btitle=/u, 'sidebar runtime status icon must not set native title')
  assert.match(listHtml, /<span class="cx-row-title-wrap" title="[^"]*优化插件侧边栏状态同步/u)

  // Header indicator and sidebar indicator produce identical tone & ariaLabel.
  const headerInd = buildSessionStatusIndicator({
    session: RUNNING_PROJECTION,
    projection: RUNNING_PROJECTION,
    runtimeName: 'Codex',
    t: tZh,
  })
  const sidebarInd = buildSessionStatusIndicator({
    session: STALE_LIST_SUMMARY,
    projection: RUNNING_PROJECTION,
    runtimeName: 'Codex',
    t: tZh,
  })
  assert.equal(sidebarInd.tone, headerInd.tone)
  assert.equal(sidebarInd.ariaLabel, headerInd.ariaLabel)
  assert.equal(sidebarInd.label, headerInd.label)
  assert.equal(extractSessionStatusFields(RUNNING_PROJECTION).runState, 'running')
})

test('Item 3: computeStatusTooltipPosition clamps within viewport edges and SSR never nests inline tooltip inside row', () => {
  // Normal right placement in sidebar.
  const rightPos = computeStatusTooltipPosition({
    anchorRect: { left: 28, right: 44, top: 140, bottom: 156 },
    tooltipWidth: 240,
    tooltipHeight: 82,
    placement: 'right',
    viewportWidth: 1280,
    viewportHeight: 800,
  })
  assert.equal(rightPos.left, 54)
  assert.equal(rightPos.top, 132)

  // Near right edge flips to left of anchor cleanly.
  const flippedLeftPos = computeStatusTooltipPosition({
    anchorRect: { left: 1200, right: 1216, top: 140, bottom: 156 },
    tooltipWidth: 240,
    tooltipHeight: 82,
    placement: 'right',
    viewportWidth: 1280,
    viewportHeight: 800,
  })
  assert.equal(flippedLeftPos.left, 950)

  // Header below placement near bottom edge flips above cleanly.
  const flippedAbovePos = computeStatusTooltipPosition({
    anchorRect: { left: 320, right: 336, top: 740, bottom: 756 },
    tooltipWidth: 240,
    tooltipHeight: 82,
    placement: 'below',
    viewportWidth: 1280,
    viewportHeight: 800,
  })
  assert.equal(flippedAbovePos.top, 650)

  // SSR of SessionRuntimeStatusIcon renders only the trigger span + status dot (no inline tooltip inside .cx-row-surface).
  const iconHtml = renderToStaticMarkup(
    React.createElement(SessionRuntimeStatusIcon, {
      t: tZh,
      session: RUNNING_PROJECTION,
      projection: RUNNING_PROJECTION,
      runtime: { runtimeId: 'codex', runtimeLabel: 'Codex' },
      placement: 'right',
      size: 16,
    }),
  )
  assert.match(iconHtml, /cx-row-runtime-icon/u)
  assert.match(iconHtml, /cx-row-status-dot/u)
  assert.match(iconHtml, /aria-label="运行时: Codex · 运行中"/u)
  assert.doesNotMatch(iconHtml, /\btitle=/u, 'SessionRuntimeStatusIcon must not set native title')
  assert.doesNotMatch(iconHtml, /cx-status-hover-tooltip/u)
})
