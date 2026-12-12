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

test('resolveTurnRunningIndicatorState suppresses trailing indicator when active tool or reasoning runs at tail', () => {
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

  // 3. Actively streaming assistant text at tail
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

test('resolveTurnRunningIndicatorState picks phase-aware waiting labels for initial vs post-tool gaps', () => {
  // 1. Initial wait: only user message submitted, no output/step yet
  const initialItems = [{ id: 'u1', kind: 'user-message', text: '你好' }]
  const initialSegments = foldFinishedTurnSegments(initialItems, 'in-progress')
  const initialDecision = resolveTurnRunningIndicatorState({ state: 'in-progress' }, initialSegments, -1)
  assert.deepEqual(initialDecision, { kind: 'waiting', phase: 'initial' })
  assert.equal(resolveTurnRunningLabel(initialDecision.phase, tZh), '正在思考…')
  assert.equal(resolveTurnRunningLabel(initialDecision.phase, tEn), 'Thinking…')

  // 2. Post-tool wait: all tool calls completed, waiting for next step or final reply
  const postToolItems = [
    { id: 'u1', kind: 'user-message', text: '检查测试' },
    { id: 'a1', kind: 'assistant-message', text: '我会先跑一轮检查。', streaming: false, status: 'completed' },
    makeToolItem('t1', 'read_file', 'completed', 'package.json'),
    makeToolItem('t2', 'exec_command', 'completed', 'npm test'),
  ]
  const postToolSegments = foldFinishedTurnSegments(postToolItems, 'in-progress')
  const postToolLastRun = postToolSegments.findLastIndex(seg => seg.kind === 'activity-run')
  const postToolDecision = resolveTurnRunningIndicatorState({ state: 'in-progress' }, postToolSegments, postToolLastRun)
  assert.deepEqual(postToolDecision, { kind: 'waiting', phase: 'continuing' })
  assert.equal(resolveTurnRunningLabel(postToolDecision.phase, tZh), '正在继续处理…')
  assert.equal(resolveTurnRunningLabel(postToolDecision.phase, tEn), 'Continuing…')

  // 3. Terminal & completed turns
  assert.deepEqual(resolveTurnRunningIndicatorState({ state: 'completed' }, postToolSegments, postToolLastRun), {
    kind: 'none',
  })
  assert.deepEqual(resolveTurnRunningIndicatorState({ state: 'failed' }, postToolSegments, postToolLastRun), {
    kind: 'terminal',
    state: 'failed',
  })
  assert.deepEqual(resolveTurnRunningIndicatorState({ state: 'interrupted' }, postToolSegments, postToolLastRun), {
    kind: 'terminal',
    state: 'interrupted',
  })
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

test('ChatTurnList never renders duplicate static 进行中 footer during active tool or at 0ms waiting transition', () => {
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
        id: 'turn-waiting-0ms',
        state: 'in-progress',
        items: [
          { id: 'u2', kind: 'user-message', text: '继续处理' },
          makeToolItem('t2', 'read_file', 'completed', 'src/index.ts'),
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

  assert.doesNotMatch(html, /class="cx-turn-footer"/u, 'must not render footer during active tool or at 0ms wait')
  assert.doesNotMatch(html, /进行中/u, 'must not render static 进行中 text')
  assert.match(html, /data-live="true"/u, 'active tool run still displays its single live status')
})
