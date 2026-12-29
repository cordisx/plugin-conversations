import './source-imports.mjs'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
export const Button = ({ children, ...rest }) => React.createElement('button', { type: 'button', ...rest }, children)
export const Icon = ({ name, className, ...rest }) =>
  React.createElement('span', { className, 'data-icon': name, ...rest })
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content }) =>
  React.createElement('div', null, trigger, open ? content : null)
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
const { foldFinishedTurnSegments } = await import('../src/turn-process-folding.ts')
const { ChatTurnList } = await import('../src/chat-turn-list.tsx')
const {
  TURN_RUNNING_WAIT_DELAY_MS,
  createDelayedTurnWaitingController,
  resolveTurnRunningIndicatorState,
  resolveTurnRunningLabel,
} = await import('../src/turn-running-indicator.tsx')

const dictZh = messages(0)
const dictEn = messages(1)
const tZh = key => dictZh[key] ?? key
const tEn = key => dictEn[key] ?? key

function makeToolItem(id, name, state, text = '') {
  return {
    id,
    kind: 'tool',
    text,
    activity: {
      contract: 'cordisx.platform-history-activity/v1',
      schemaVersion: 1,
      kind: 'tool',
      state,
      name,
    },
  }
}

function makeFakeTimerApi() {
  let nextId = 1
  const pending = new Map()
  let clearedCount = 0
  return {
    api: {
      setTimeout(fn, ms) {
        const id = nextId++
        pending.set(id, { fn, ms })
        return id
      },
      clearTimeout(id) {
        if (pending.delete(id)) clearedCount += 1
      },
    },
    pendingCount: () => pending.size,
    clearedCount: () => clearedCount,
    scheduledDelays: () => [...pending.values()].map(entry => entry.ms),
    flushAll() {
      const callbacks = [...pending.entries()]
      pending.clear()
      for (const [, entry] of callbacks) entry.fn()
    },
  }
}

test('resolveTurnRunningIndicatorState suppresses trailing indicator when active tool, reasoning, or trailing activity-run is at tail', () => {
  // 1. Active tool call running inside activity-run
  const activeToolItems = [
    { id: 'u1', kind: 'user-message', text: '帮我检查状态' },
    { id: 'r1', kind: 'reasoning', text: '先检查当前仓库状态' },
    makeToolItem('t1', 'exec_command', 'in-progress', 'git status'),
  ]
  const activeToolSegments = foldFinishedTurnSegments(activeToolItems, 'in-progress')
  const activeToolLastRun = activeToolSegments.findLastIndex(seg => seg.kind === 'activity-run')
  assert.deepEqual(
    resolveTurnRunningIndicatorState({ state: 'in-progress' }, activeToolSegments, activeToolLastRun),
    { kind: 'suppressed' },
  )

  // 2. Active reasoning running at tail (legacy reasoning without activity contract)
  const activeReasoningItems = [
    { id: 'u1', kind: 'user-message', text: '帮我分析原因' },
    { id: 'r1', kind: 'reasoning', text: '正在定位左侧对齐偏差' },
  ]
  const activeReasoningSegments = foldFinishedTurnSegments(activeReasoningItems, 'in-progress')
  const activeReasoningLastRun = activeReasoningSegments.findLastIndex(seg => seg.kind === 'activity-run')
  assert.deepEqual(
    resolveTurnRunningIndicatorState({ state: 'in-progress' }, activeReasoningSegments, activeReasoningLastRun),
    { kind: 'suppressed' },
  )

  // 3. Inter-step gap with trailing completed activity-run (merged inline into ActivityRunGroup)
  const postToolItems = [
    { id: 'u1', kind: 'user-message', text: '检查测试' },
    { id: 'a1', kind: 'assistant-message', text: '我会先跑一轮检查。', streaming: false, status: 'completed' },
    makeToolItem('t1', 'read_file', 'completed', 'package.json'),
    makeToolItem('t2', 'exec_command', 'completed', 'npm test'),
  ]
  const postToolSegments = foldFinishedTurnSegments(postToolItems, 'in-progress')
  const postToolLastRun = postToolSegments.findLastIndex(seg => seg.kind === 'activity-run')
  assert.equal(postToolLastRun, postToolSegments.length - 1)
  assert.deepEqual(
    resolveTurnRunningIndicatorState({ state: 'in-progress' }, postToolSegments, postToolLastRun),
    { kind: 'suppressed' },
  )

  // 4. Actively streaming assistant text at tail
  const streamingTextItems = [
    { id: 'u1', kind: 'user-message', text: '总结一下' },
    { id: 'a1', kind: 'assistant-message', text: '我会按以下步骤处理', streaming: true, status: 'in-progress' },
  ]
  const streamingTextSegments = foldFinishedTurnSegments(streamingTextItems, 'in-progress')
  assert.deepEqual(
    resolveTurnRunningIndicatorState({ state: 'in-progress' }, streamingTextSegments, -1),
    { kind: 'suppressed' },
  )
})

test('resolveTurnRunningIndicatorState picks phase-aware waiting labels for initial vs post-assistant-message gaps', () => {
  // 1. Initial wait: only user message submitted, no output/step yet
  const initialItems = [{ id: 'u1', kind: 'user-message', text: '你好' }]
  const initialSegments = foldFinishedTurnSegments(initialItems, 'in-progress')
  const initialDecision = resolveTurnRunningIndicatorState({ state: 'in-progress' }, initialSegments, -1)
  assert.deepEqual(initialDecision, { kind: 'waiting', phase: 'initial' })
  assert.equal(resolveTurnRunningLabel(initialDecision.phase, tZh), '正在思考…')
  assert.equal(resolveTurnRunningLabel(initialDecision.phase, tEn), 'Thinking…')

  // 2. Post-assistant-message wait: trailing segment is a completed assistant message (no trailing activity-run)
  const postAssistantItems = [
    { id: 'u1', kind: 'user-message', text: '检查测试' },
    makeToolItem('t1', 'read_file', 'completed', 'package.json'),
    {
      id: 'a1',
      kind: 'assistant-message',
      text: '我会先整理现状，再继续下一步。',
      streaming: false,
      status: 'completed',
    },
  ]
  const postAssistantSegments = foldFinishedTurnSegments(postAssistantItems, 'in-progress')
  const postAssistantLastRun = postAssistantSegments.findLastIndex(seg => seg.kind === 'activity-run')
  assert.notEqual(postAssistantLastRun, postAssistantSegments.length - 1)
  const postAssistantDecision = resolveTurnRunningIndicatorState(
    { state: 'in-progress' },
    postAssistantSegments,
    postAssistantLastRun,
  )
  assert.deepEqual(postAssistantDecision, { kind: 'waiting', phase: 'continuing' })
  assert.equal(resolveTurnRunningLabel(postAssistantDecision.phase, tZh), '正在继续处理…')
  assert.equal(resolveTurnRunningLabel(postAssistantDecision.phase, tEn), 'Continuing…')

  // 2b. Post-assistant-message wait with no prior activity-run at all
  const assistantOnlyItems = [
    { id: 'u1', kind: 'user-message', text: '检查测试' },
    { id: 'a1', kind: 'assistant-message', text: '先回复第一部分。', streaming: false, status: 'completed' },
  ]
  const assistantOnlySegments = foldFinishedTurnSegments(assistantOnlyItems, 'in-progress')
  assert.deepEqual(
    resolveTurnRunningIndicatorState({ state: 'in-progress' }, assistantOnlySegments, -1),
    { kind: 'waiting', phase: 'continuing' },
  )

  // 3. Terminal & completed turns
  assert.deepEqual(
    resolveTurnRunningIndicatorState({ state: 'completed' }, postAssistantSegments, postAssistantLastRun),
    { kind: 'none' },
  )
  assert.deepEqual(
    resolveTurnRunningIndicatorState({ state: 'failed' }, postAssistantSegments, postAssistantLastRun),
    { kind: 'terminal', state: 'failed' },
  )
  assert.deepEqual(
    resolveTurnRunningIndicatorState({ state: 'interrupted' }, postAssistantSegments, postAssistantLastRun),
    { kind: 'terminal', state: 'interrupted' },
  )
})

test('createDelayedTurnWaitingController enforces 300ms anti-flicker hysteresis and clean timer cleanup', () => {
  assert.equal(TURN_RUNNING_WAIT_DELAY_MS, 300)

  const fake = makeFakeTimerApi()
  const history = []
  const controller = createDelayedTurnWaitingController(visible => history.push(visible), fake.api)

  // Enter waiting gap -> stays hidden immediately, schedules 300ms timer
  controller.update(true, 'turn-1')
  assert.equal(controller.isVisible(), false)
  assert.equal(controller.hasPendingTimer(), true)
  assert.deepEqual(fake.scheduledDelays(), [300])
  assert.deepEqual(history, [])

  // Active step arrives before 300ms -> timer cancelled, indicator NEVER flashes (0 flicker!)
  controller.update(false, 'turn-1')
  assert.equal(controller.isVisible(), false)
  assert.equal(controller.hasPendingTimer(), false)
  assert.equal(fake.pendingCount(), 0)
  assert.equal(fake.clearedCount(), 1)
  assert.deepEqual(history, [])

  // Enter waiting gap again and let >=300ms elapse -> indicator appears
  controller.update(true, 'turn-1')
  assert.equal(fake.pendingCount(), 1)
  fake.flushAll()
  assert.equal(controller.isVisible(), true)
  assert.equal(controller.hasPendingTimer(), false)
  assert.deepEqual(history, [true])

  // Streaming text resumes -> indicator disappears immediately
  controller.update(false, 'turn-1')
  assert.equal(controller.isVisible(), false)
  assert.deepEqual(history, [true, false])

  // Turn switches while waiting -> resets visibility and restarts timer cleanly
  controller.update(true, 'turn-1')
  fake.flushAll()
  assert.equal(controller.isVisible(), true)
  controller.update(true, 'turn-2')
  assert.equal(controller.isVisible(), false)
  assert.equal(controller.hasPendingTimer(), true)

  // Unmount / dispose -> clears pending timer with zero leaks
  controller.dispose()
  assert.equal(fake.pendingCount(), 0)
  assert.equal(controller.hasPendingTimer(), false)
  assert.equal(controller.isVisible(), false)
})

test('ChatTurnList merges inter-step continuing status into trailing ActivityRunGroup with zero footer duplication', () => {
  const chat = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-running-unit-1' },
    title: 'Running indicator unit test',
    state: 'active',
    turns: [
      {
        id: 'turn-active-tool',
        state: 'in-progress',
        items: [
          { id: 'u1', kind: 'user-message', text: '运行检查' },
          makeToolItem('t1', 'exec_command', 'in-progress', 'npm test'),
        ],
      },
      {
        id: 'turn-gap-single-tool',
        state: 'in-progress',
        items: [
          { id: 'u2', kind: 'user-message', text: '继续处理单步' },
          makeToolItem('t2', 'read_file', 'completed', 'src/index.ts'),
        ],
      },
      {
        id: 'turn-gap-multi-tool',
        state: 'in-progress',
        items: [
          { id: 'u3', kind: 'user-message', text: '继续处理多步' },
          makeToolItem('t3', 'read_file', 'completed', 'package.json'),
          makeToolItem('t4', 'exec_command', 'completed', 'npm test'),
        ],
      },
    ],
  }

  const html = renderToStaticMarkup(
    React.createElement(ChatTurnList, {
      t: tZh,
      chat,
      error: '',
      logRef: { current: null },
      busy: false,
      onScrollStickChange: () => {},
      onCopyMessage: () => {},
      onQuoteMessage: () => {},
      onCommentMessage: () => {},
    }),
  )

  assert.doesNotMatch(
    html,
    /class="cx-turn-footer"/u,
    'must not render footer during active tool or trailing activity-run gap',
  )
  assert.doesNotMatch(
    html,
    /class="cx-turn-running"/u,
    'must not render separate running indicator during trailing activity-run gap',
  )
  assert.doesNotMatch(html, /进行中/u, 'must not render static 进行中 text')
  assert.doesNotMatch(html, /已完成/u, 'live trailing inter-step run must not show 已完成 prefix')
  assert.doesNotMatch(html, /用时/u, 'live trailing inter-step run must not show finalized 用时 suffix')
  assert.equal((html.match(/data-live="true"/gu) ?? []).length, 3, 'all 3 trailing runs remain continuously live')
  assert.equal(
    (html.match(/class="cx-activity-live-dot"/gu) ?? []).length,
    3,
    'all 3 trailing runs keep live pulse dot',
  )
  assert.match(html, /已调用 read_file · src\/index\.ts · 正在继续处理…/u)
  assert.match(html, /2 项工具调用 · 正在继续处理…/u)
})
