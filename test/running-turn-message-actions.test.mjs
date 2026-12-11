import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => React.createElement(
  'div',
  { className: 'cx-menu-anchor' },
  trigger,
  open ? React.createElement('div', { className, role, 'aria-label': ariaLabel }, content) : null,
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
const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const { ChatTurnList } = await import('../src/chat-turn-list.tsx')
const {
  hasFollowingTurnActivity,
  shouldShowInlineMessageActionBar,
} = await import('../src/use-message-multiselect.ts')

const zh = messages(0)
const t = key => zh[key] ?? key

function makeChat(turns) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-running-actions' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Running Turn Actions Test',
    state: 'active',
    turns,
  }
}

function renderTurnList(turns, extras = {}) {
  return renderToStaticMarkup(
    React.createElement(ChatTurnList, {
      t,
      chat: makeChat(turns),
      error: '',
      logRef: { current: null },
      busy: false,
      onScrollStickChange: () => {},
      onCopyMessage: () => {},
      onQuoteMessage: () => {},
      onCommentMessage: () => {},
      ...extras,
    }),
  )
}

function extractArticleByItemId(html, itemId) {
  const escaped = itemId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = html.match(new RegExp(`<article[^>]*data-item-id="${escaped}"[^>]*>[\\s\\S]*?<\\/article>`, 'u'))
  return match?.[0]
}

test('shouldShowInlineMessageActionBar & hasFollowingTurnActivity gate running turns and commentary above tool calls', () => {
  // Running turn: suppress inline action bar on trailing or streaming assistant messages
  assert.equal(
    shouldShowInlineMessageActionBar({
      role: 'assistant-message',
      isLastTurnMessage: true,
      multiSelectActive: false,
      turnState: 'in-progress',
      hasFollowingActivity: false,
      isStreaming: true,
    }),
    false,
  )
  assert.equal(
    shouldShowInlineMessageActionBar({
      role: 'assistant-message',
      isLastTurnMessage: true,
      multiSelectActive: false,
      turnState: 'in-progress',
      hasFollowingActivity: true,
      isStreaming: false,
    }),
    false,
  )

  // Running turn: user message actions stay intact
  assert.equal(
    shouldShowInlineMessageActionBar({
      role: 'user-message',
      isLastTurnMessage: false,
      multiSelectActive: false,
      turnState: 'in-progress',
      hasFollowingActivity: true,
    }),
    true,
  )

  // Completed turn: assistant commentary followed by a tool call hides inline action bar
  assert.equal(
    shouldShowInlineMessageActionBar({
      role: 'assistant-message',
      isLastTurnMessage: true,
      multiSelectActive: false,
      turnState: 'completed',
      hasFollowingActivity: true,
    }),
    false,
  )
  assert.equal(
    shouldShowInlineMessageActionBar({
      role: 'assistant-message',
      isLastTurnMessage: false,
      multiSelectActive: false,
      turnState: 'completed',
      hasFollowingActivity: true,
    }),
    false,
  )

  // Completed turn: final assistant reply without trailing tool activity keeps inline action bar
  assert.equal(
    shouldShowInlineMessageActionBar({
      role: 'assistant-message',
      isLastTurnMessage: true,
      multiSelectActive: false,
      turnState: 'completed',
      hasFollowingActivity: false,
    }),
    true,
  )

  // hasFollowingTurnActivity detects activity-run, notable-tool, and mcp-app after a message segment
  const msg = { kind: 'message', item: { id: 'a1', kind: 'assistant-message', text: 'Checking' }, itemIndex: 0 }
  const runSeg = { kind: 'activity-run', id: 'run:t1', entries: [] }
  const notableSeg = {
    kind: 'notable-tool',
    item: { id: 't2', kind: 'tool', text: 'lark-cli im +messages-send' },
    itemIndex: 1,
    projection: { source: 'legacy', kind: 'tool', state: 'completed' },
  }
  const mcpSeg = {
    kind: 'mcp-app',
    item: { id: 't3', kind: 'tool', text: 'mcp' },
    itemIndex: 1,
    projection: { source: 'legacy', kind: 'tool', state: 'completed' },
  }
  const errSeg = {
    kind: 'standalone',
    item: { id: 'e1', kind: 'unknown', text: 'error' },
    itemIndex: 1,
  }

  assert.equal(hasFollowingTurnActivity([msg], 0), false)
  assert.equal(hasFollowingTurnActivity([msg, runSeg], 0), true)
  assert.equal(hasFollowingTurnActivity([msg, notableSeg], 0), true)
  assert.equal(hasFollowingTurnActivity([msg, mcpSeg], 0), true)
  assert.equal(hasFollowingTurnActivity([msg, errSeg], 0), false)
})

test('ChatTurnList hides action bar on trailing assistant message in a running turn while preserving user actions', () => {
  const html = renderTurnList([
    {
      id: 'turn-running-tail',
      state: 'in-progress',
      items: [
        { id: 'u1', kind: 'user-message', text: '请帮我分析构建失败原因', startedAt: '2026-12-11T10:00:00Z' },
        { id: 'a1', kind: 'assistant-message', text: '正在排查日志中...', startedAt: '2026-12-11T10:00:02Z' },
      ],
    },
  ])

  const userArticle = extractArticleByItemId(html, 'u1')
  const assistantArticle = extractArticleByItemId(html, 'a1')
  assert.ok(userArticle, 'user message must render')
  assert.ok(assistantArticle, 'trailing assistant message must render')
  assert.match(userArticle, /class="cx-message-actions"/u, 'user message keeps its action bar')
  assert.doesNotMatch(
    assistantArticle,
    /class="cx-message-actions"/u,
    'running turn trailing assistant message must hide its action bar',
  )
})

test('ChatTurnList hides action bar on assistant commentary followed by a tool call in a running turn', () => {
  const html = renderTurnList([
    {
      id: 'turn-running-tool',
      state: 'in-progress',
      items: [
        { id: 'u1', kind: 'user-message', text: '运行单元测试' },
        { id: 'a1', kind: 'assistant-message', text: '我先执行一下测试命令看看结果。' },
        {
          id: 't1',
          kind: 'tool',
          text: 'npm test',
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            state: 'in-progress',
            name: 'functions / exec',
          },
        },
      ],
    },
  ])

  const userArticle = extractArticleByItemId(html, 'u1')
  const commentaryArticle = extractArticleByItemId(html, 'a1')
  assert.ok(userArticle, 'user message must render')
  assert.ok(commentaryArticle, 'in-progress assistant commentary must render inline')
  assert.match(userArticle, /class="cx-message-actions"/u, 'user message keeps its action bar')
  assert.doesNotMatch(
    commentaryArticle,
    /class="cx-message-actions"/u,
    'assistant commentary above an active tool call must not render an action bar',
  )
})

test('ChatTurnList renders full action bar (copy/quote/comment/more/timestamp) on completed turn final assistant reply', () => {
  const html = renderTurnList(
    [
      {
        id: 'turn-done',
        state: 'completed',
        items: [
          { id: 'u1', kind: 'user-message', text: '总结一下改动', startedAt: '2026-12-11T10:00:00Z' },
          {
            id: 't1',
            kind: 'tool',
            text: 'git diff --stat',
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'completed',
              name: 'functions / exec',
            },
          },
          {
            id: 'a1',
            kind: 'assistant-message',
            text: '已完成修复。\n```ts\nconsole.log("ok")\n```',
            completedAt: '2026-12-11T10:00:15Z',
          },
        ],
      },
    ],
    {
      multiSelect: {
        active: false,
        selectedIds: new Set(),
        lastToggledId: undefined,
        enter: () => {},
        exit: () => {},
        toggle: () => {},
        selectAll: () => {},
        selectTurn: () => {},
        clear: () => {},
      },
    },
  )

  const userArticle = extractArticleByItemId(html, 'u1')
  const finalArticle = extractArticleByItemId(html, 'a1')
  assert.ok(userArticle)
  assert.ok(finalArticle)
  assert.match(userArticle, /class="cx-message-actions"/u)
  assert.match(finalArticle, /class="cx-message-actions"/u, 'completed final assistant reply must show action bar')
  assert.match(finalArticle, /复制/u, 'copy action must remain intact')
  assert.match(finalArticle, /引用/u, 'quote action must remain intact')
  assert.match(finalArticle, /批注/u, 'comment/annotate action must remain intact')
  assert.match(finalArticle, /更多/u, 'more menu trigger must remain intact')
  assert.match(finalArticle, /cx-msg-timestamp/u, 'timestamp badge must remain intact')
})

test('ChatTurnList hides action bar on intermediate commentary above tool calls in completed turns and shows it on final reply', () => {
  // 1. Standard intermediate commentary -> tool -> final reply (commentary folded into activity-run)
  const foldedHtml = renderTurnList([
    {
      id: 'turn-completed-folded',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: '检查测试状态' },
        { id: 'a-mid', kind: 'assistant-message', text: '我先跑一下测试。' },
        {
          id: 't1',
          kind: 'tool',
          text: 'npm test',
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            state: 'completed',
            name: 'functions / exec',
          },
        },
        { id: 'a-final', kind: 'assistant-message', text: '所有测试均已通过。' },
      ],
    },
  ])

  assert.equal(
    extractArticleByItemId(foldedHtml, 'a-mid'),
    undefined,
    'intermediate commentary folds into activity run',
  )
  const finalArticle = extractArticleByItemId(foldedHtml, 'a-final')
  assert.ok(finalArticle)
  assert.match(finalArticle, /class="cx-message-actions"/u, 'final reply shows action bar')

  // 2. Unfolded intermediate assistant commentary (e.g. with metadata) -> tool -> final reply
  const unfoldedHtml = renderTurnList([
    {
      id: 'turn-completed-unfolded',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: '同步飞书并回复' },
        {
          id: 'a-mid',
          kind: 'assistant-message',
          text: '先发送飞书通知。',
          appended: true,
        },
        {
          id: 't-feishu',
          kind: 'tool',
          text: 'lark-cli im +messages-send --chat oc_123 --text "done"',
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            state: 'completed',
            name: 'lark / im_send',
          },
        },
        { id: 'a-final', kind: 'assistant-message', text: '已通知飞书。' },
      ],
    },
  ])

  const midArticle = extractArticleByItemId(unfoldedHtml, 'a-mid')
  const finalUnfoldedArticle = extractArticleByItemId(unfoldedHtml, 'a-final')
  assert.ok(midArticle, 'unfolded commentary renders inline')
  assert.ok(finalUnfoldedArticle, 'final reply renders inline')
  assert.doesNotMatch(
    midArticle,
    /class="cx-message-actions"/u,
    'unfolded intermediate commentary above tool call must hide action bar',
  )
  assert.match(finalUnfoldedArticle, /class="cx-message-actions"/u, 'final reply keeps action bar')

  // 3. Completed turn whose last assistant commentary is followed directly by a notable tool call (no later reply)
  const trailingToolHtml = renderTurnList([
    {
      id: 'turn-completed-trailing-tool',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: '把结果发给飞书' },
        { id: 'a-before-tool', kind: 'assistant-message', text: '好的，正在发送飞书通知。' },
        {
          id: 't-feishu',
          kind: 'tool',
          text: 'lark-cli im +messages-send --chat oc_123 --text "done"',
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            state: 'completed',
            name: 'lark / im_send',
          },
        },
      ],
    },
  ])

  const beforeToolArticle = extractArticleByItemId(trailingToolHtml, 'a-before-tool')
  assert.ok(beforeToolArticle, 'assistant message before notable tool renders')
  assert.doesNotMatch(
    beforeToolArticle,
    /class="cx-message-actions"/u,
    'assistant message directly above a trailing tool call must not render an action bar',
  )
})

test('ChatTurnList preserves earlier completed turn assistant actions while hiding actions in a newer running turn', () => {
  const html = renderTurnList([
    {
      id: 'turn-1',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: '第一轮问题' },
        { id: 'a1', kind: 'assistant-message', text: '第一轮完整回答' },
      ],
    },
    {
      id: 'turn-2',
      state: 'in-progress',
      items: [
        { id: 'u2', kind: 'user-message', text: '第二轮问题' },
        { id: 'a2', kind: 'assistant-message', text: '第二轮正在生成中...' },
      ],
    },
  ])

  assert.match(extractArticleByItemId(html, 'u1') ?? '', /class="cx-message-actions"/u)
  assert.match(extractArticleByItemId(html, 'a1') ?? '', /class="cx-message-actions"/u)
  assert.match(extractArticleByItemId(html, 'u2') ?? '', /class="cx-message-actions"/u)
  assert.doesNotMatch(extractArticleByItemId(html, 'a2') ?? '', /class="cx-message-actions"/u)
})
