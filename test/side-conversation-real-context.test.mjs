import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-side-real-shim__.mjs', import.meta.url).href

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
          export const IconButton = ({ children, ...rest }) => React.createElement('button', { type: 'button', ...rest }, children)
          export const StatusBadge = ({ children, ...rest }) => React.createElement('span', rest, children)
          export const Icon = ({ name, ...rest }) => React.createElement('span', { 'data-icon-name': name, ...rest })
          export const SearchField = ({ value, ...rest }) => React.createElement('input', { type: 'search', value, onChange: () => {}, ...rest })
          export const MarkdownEditor = React.forwardRef(({ value, placeholder, ...rest }, ref) => React.createElement('textarea', { ref, value, placeholder, readOnly: true, ...rest }))
          export const MarkdownViewer = ({ source }) => React.createElement('div', { 'data-md': 'true' }, source)
          export const LoadingState = ({ label }) => React.createElement('div', { 'data-loading': 'true' }, label ?? 'Loading')
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const {
  buildSideConversationInheritedContext,
  formatSideConversationFirstTurnPrompt,
  splitSideInheritedFirstTurn,
} = await import('../src/side-conversation-context.ts')
const {
  dispatchSideConversationMessage,
  isSideTurnStillPending,
  MAX_SIDE_POLL_ATTEMPTS,
  SIDE_CONVERSATION_PANE_TYPE,
  SideConversationPane,
  sidePollDelayMs,
} = await import('../src/side-conversation-pane.tsx')
const { SideInheritedContextFold } = await import('../src/side-inherited-pill.tsx')
const { displayTitle, resolveSessionDisplayTitle } = await import('../src/prefix.ts')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

test('side-conversation context budget retains up to 16 recent messages, 1000-char lines, 8000-char summary, and reads text/content/body', () => {
  const turns = Array.from({ length: 10 }, (_, idx) => ({
    id: `t-${idx + 1}`,
    state: 'completed',
    items: [
      {
        id: `u-${idx + 1}`,
        kind: 'user-message',
        ...(idx % 3 === 0
          ? { text: `User turn ${idx + 1}: ${'A'.repeat(350)}` }
          : idx % 3 === 1
          ? { content: `User content turn ${idx + 1}: ${'B'.repeat(350)}` }
          : { body: `User body turn ${idx + 1}: ${'C'.repeat(350)}` }),
      },
      {
        id: `a-${idx + 1}`,
        kind: 'assistant-message',
        text: `Assistant reply ${idx + 1}: KEYWORD_${idx + 1} ${'D'.repeat(300)}`,
      },
    ],
  }))
  const parentRef = { providerId: 'codex', remoteSessionId: 'main-big-1' }
  const inherited = buildSideConversationInheritedContext({
    hostId: 'host-1',
    activeConversationId: 'codex:main-big-1',
    activeSessionRef: parentRef,
    parentUrl: 'http://10.37.51.228:19646/manager/conversations?p.providerId=codex&p.sessionId=main-big-1',
    activeSessionProjection: {
      ref: parentRef,
      title: '长主对话上下文测试',
      model: { providerId: 'codex', modelId: 'gpt-5' },
      cwd: '/repo/cordisx',
      turns,
    },
  })

  assert.ok(inherited)
  assert.ok(inherited.recentTurnsSummary)
  assert.equal(
    inherited.parentUrl,
    'http://10.37.51.228:19646/manager/conversations?p.providerId=codex&p.sessionId=main-big-1',
  )
  assert.equal(
    inherited.parentJsonCliCommand,
    'cordisx task get --session "main-big-1" --provider "codex" --json',
  )
  assert.equal(
    inherited.parentJsonApiPath,
    'GET /control-plane/v1/tasks/main-big-1?providerId=codex',
  )
  assert.ok(inherited.parentControlPlaneDiscovery?.includes('server.json'))
  assert.ok(inherited.inheritedContextSummary.includes('原对话链接：http://10.37.51.228:19646/manager/conversations'))
  assert.ok(
    inherited.inheritedContextSummary.includes(
      'cordisx task get --session "main-big-1" --provider "codex" --json',
    ),
  )
  assert.ok(inherited.inheritedContextSummary.includes('GET /control-plane/v1/tasks/main-big-1?providerId=codex'))
  assert.ok(inherited.inheritedContextSummary.includes('server.json'))
  assert.ok(inherited.inheritedContextSummary.includes('实时读取完整对话 JSON'))
  // 20 total messages -> last 16 preserved (turns 3..10)
  assert.equal(inherited.recentTurnsSummary.split('\n').length, 16)
  assert.ok(inherited.recentTurnsSummary.includes('KEYWORD_3'))
  assert.ok(inherited.recentTurnsSummary.includes('KEYWORD_10'))
  assert.ok(inherited.recentTurnsSummary.includes('User content turn 5'))
  assert.ok(inherited.recentTurnsSummary.includes('User body turn 6'))
  // Preserves > 1800 chars (up to 8000 chars)
  assert.ok(inherited.inheritedContextSummary.length > 3000)
  assert.ok(inherited.inheritedContextSummary.length <= 8000)

  const formattedFirstTurn = formatSideConversationFirstTurnPrompt({
    userMessage: '总结一下主对话',
    includeInheritedContext: true,
    parentTitle: inherited.parentTitle,
    parentConversationId: inherited.parentConversationId,
    parentUrl: inherited.parentUrl,
    parentJsonCliCommand: inherited.parentJsonCliCommand,
    parentJsonApiPath: inherited.parentJsonApiPath,
    parentControlPlaneDiscovery: inherited.parentControlPlaneDiscovery,
    inheritedContextSummary: inherited.inheritedContextSummary,
  })
  assert.ok(formattedFirstTurn.includes('http://10.37.51.228:19646/manager/conversations'))
  assert.ok(formattedFirstTurn.includes('cordisx task get --session "main-big-1" --provider "codex" --json'))
  assert.ok(formattedFirstTurn.includes('/control-plane/v1/tasks/main-big-1?providerId=codex'))
  assert.ok(formattedFirstTurn.includes('server.json'))
})

test('SideConversationPane mounts unified OverviewCreatePane without bespoke top bars and SideInheritedContextFold exposes parent URL + JSON CLI command', () => {
  const parentRef = { providerId: 'codex', remoteSessionId: 'main-fresh-1' }
  const html = renderToStaticMarkup(
    React.createElement(SideConversationPane, {
      ctx: {
        pane: {
          paneId: 'pane-side-1',
          type: SIDE_CONVERSATION_PANE_TYPE,
          title: '侧边对话',
          scope: 'conversation',
          conversationId: 'codex:main-fresh-1',
          params: {
            mode: 'new-inherited',
            parentConversationId: 'codex:main-fresh-1',
            parentTitle: '旧标题快照',
            inheritedContextSummary: 'STALE_SNAPSHOT_ONLY',
            focusedExcerpt: '保留的聚焦引用片段',
          },
        },
        activeConversationId: 'codex:main-fresh-1',
        locale: 'zh-CN',
        updatePane: () => {},
        submitReviewComment: async () => {},
      },
      runtimeOverride: {
        t: tZh,
        hostId: 'host-fresh',
        platform: {
          status: () => ({ mode: 'full', supportedCapabilities: ['tasks.create', 'turns.submit'] }),
          tasks: { create: async () => ({ ok: true }) },
          turns: { submit: async () => ({ ok: true }) },
        },
        sessions: [],
        models: [{ ref: { providerId: 'codex', modelId: 'gpt-5' }, displayName: 'GPT-5' }],
        runtimeTargets: [],
        activeSessionRef: parentRef,
        activeSessionProjection: {
          ref: parentRef,
          title: '最新主对话标题',
          model: { providerId: 'codex', modelId: 'gpt-5' },
          turns: [
            {
              id: 't1',
              state: 'completed',
              items: [{ id: 'm1', kind: 'user-message', text: 'FRESH_PARENT_SECRET_42' }],
            },
          ],
        },
      },
    }),
  )

  assert.ok(html.includes('class="cx-create-pane"'), 'Must render unified OverviewCreatePane')
  assert.ok(html.includes('data-embedded-right-dock="true"'), 'Must set data-embedded-right-dock="true"')
  assert.equal(html.includes('cx-pane-header'), false, 'Must omit outer header')
  assert.equal(html.includes('cx-side-conv-toolbar'), false, 'Must omit bespoke top dropdown bar')
  assert.equal(html.includes('cx-side-conv-context-bar'), false, 'Must omit sticky inherited banner bar')

  const inherited = buildSideConversationInheritedContext({
    hostId: 'host-fresh',
    activeConversationId: 'codex:main-fresh-1',
    activeSessionRef: parentRef,
    parentUrl: 'http://10.37.51.228:19646/manager/conversations?p.providerId=codex&p.sessionId=main-fresh-1',
    activeSessionProjection: {
      ref: parentRef,
      title: '最新主对话标题',
      model: { providerId: 'codex', modelId: 'gpt-5' },
      turns: [{
        id: 't1',
        state: 'completed',
        items: [{ id: 'm1', kind: 'user-message', text: 'FRESH_PARENT_SECRET_42' }],
      }],
    },
  })
  const firstPrompt = formatSideConversationFirstTurnPrompt({
    userMessage: '主对话里提到的部署端口是多少？',
    includeInheritedContext: true,
    parentTitle: inherited.parentTitle,
    parentConversationId: inherited.parentConversationId,
    parentUrl: inherited.parentUrl,
    parentJsonCliCommand: inherited.parentJsonCliCommand,
    parentJsonApiPath: inherited.parentJsonApiPath,
    parentControlPlaneDiscovery: inherited.parentControlPlaneDiscovery,
    inheritedContextSummary: inherited.inheritedContextSummary,
  })

  // displayTitle & resolveSessionDisplayTitle unwrap inherited side-chat prompts cleanly
  assert.equal(displayTitle(firstPrompt, 'fallback'), '主对话里提到的部署端口是多少？')
  assert.equal(
    resolveSessionDisplayTitle({
      ref: { providerId: 'codex', remoteSessionId: 'side-1' },
      title: '[侧边对话继承上下文 · 来源：最新主对话标题]',
      turns: [{ items: [{ kind: 'user-message', text: firstPrompt }] }],
    }),
    '主对话里提到的部署端口是多少？',
  )

  const parsed = splitSideInheritedFirstTurn(firstPrompt)
  const pillHtml = renderToStaticMarkup(
    React.createElement(SideInheritedContextFold, {
      header: parsed.contextHeader,
      body: parsed.contextBody,
      t: tZh,
      onOpenParentSession: () => {},
    }),
  )
  assert.ok(pillHtml.includes('data-side-inherited-fold="true"'))
  assert.ok(pillHtml.includes('已继承主对话上下文'))
  assert.ok(pillHtml.includes('data-side-parent-url-link="true"'))
  assert.ok(pillHtml.includes('data-side-parent-json-cmd="true"'))
  assert.ok(
    pillHtml.includes('cordisx task get --session &quot;main-fresh-1&quot; --provider &quot;codex&quot; --json'),
  )
  assert.ok(pillHtml.includes('FRESH_PARENT_SECRET_42'))
})

test('splitSideInheritedFirstTurn folds prepended context cleanly and preserves plain messages', () => {
  const prompt = formatSideConversationFirstTurnPrompt({
    userMessage: '主对话里提到的部署端口是多少？',
    includeInheritedContext: true,
    parentTitle: '部署架构讨论',
    inheritedContextSummary: '主对话：部署架构讨论\n近期上下文摘要：\n用户: 我们把 dev 跑在 19646 端口',
  })

  const parsed = splitSideInheritedFirstTurn(prompt)
  assert.equal(parsed.contextHeader, '[侧边对话继承上下文 · 来源：部署架构讨论]')
  assert.ok(parsed.contextBody?.includes('19646'))
  assert.equal(parsed.userMessage, '主对话里提到的部署端口是多少？')

  // Plain user messages stay untouched
  assert.deepEqual(splitSideInheritedFirstTurn('普通提问'), { userMessage: '普通提问' })
})

test('side-conversation polling supports long-running real models with progressive backoff and accurate pending-turn detection', () => {
  assert.ok(MAX_SIDE_POLL_ATTEMPTS >= 90, `Expected >= 90 poll attempts, got ${MAX_SIDE_POLL_ATTEMPTS}`)
  assert.equal(sidePollDelayMs(0), 500)
  assert.equal(sidePollDelayMs(3), 1000)
  assert.equal(sidePollDelayMs(10), 1500)

  const ref = { providerId: 'codex', remoteSessionId: 'side-1' }
  const model = { providerId: 'codex', modelId: 'fm-aiden' }

  // Empty turns -> still pending
  assert.equal(isSideTurnStillPending({ ref, model, turns: [] }, 1), true)
  // Turn in-progress -> still pending
  assert.equal(
    isSideTurnStillPending(
      {
        ref,
        model,
        turns: [{ id: 't1', state: 'in-progress', items: [{ id: 'u1', kind: 'user-message', text: 'hi' }] }],
      },
      1,
    ),
    true,
  )
  // Completed turn with ONLY user message (assistant not materialized yet) -> still pending
  assert.equal(
    isSideTurnStillPending(
      {
        ref,
        model,
        turns: [{ id: 't1', state: 'completed', items: [{ id: 'u1', kind: 'user-message', text: 'hi' }] }],
      },
      1,
    ),
    true,
  )
  // Completed turn WITH assistant reply -> done!
  assert.equal(
    isSideTurnStillPending(
      {
        ref,
        model,
        turns: [
          {
            id: 't1',
            state: 'completed',
            items: [
              { id: 'u1', kind: 'user-message', text: 'hi' },
              { id: 'a1', kind: 'assistant-message', text: 'hello from fm-aiden' },
            ],
          },
        ],
      },
      1,
    ),
    false,
  )
  // Failed turn -> done (stop polling)
  assert.equal(
    isSideTurnStillPending(
      { ref, model, turns: [{ id: 't1', state: 'failed', items: [{ id: 'u1', kind: 'user-message', text: 'hi' }] }] },
      1,
    ),
    false,
  )
})

test('dispatchSideConversationMessage sends initialMessage atomically in tasks.create and skips double turns.submit when initialTurn is returned', async () => {
  const createCalls = []
  const submitCalls = []
  const createdSessions = []
  const newRef = { providerId: 'fm-traex', remoteSessionId: 'side-atomic-1' }
  const model = { providerId: 'fm-traex', modelId: 'gpt-5' }

  // 1. Real Codex service mode: tasks.create accepts initialMessage and returns initialTurn -> turns.submit MUST NOT be double-called
  const atomicRes = await dispatchSideConversationMessage({
    platform: {
      tasks: {
        create: async input => {
          createCalls.push(input)
          return {
            ok: true,
            value: {
              status: 'created',
              session: { ref: newRef, title: '侧边对话', model, updatedAt: 1 },
              initialTurn: { session: newRef, turnId: 'turn-init-1' },
            },
          }
        },
      },
      turns: {
        submit: async input => {
          submitCalls.push(input)
          return { ok: true, value: { session: newRef, turnId: 'turn-dup' } }
        },
      },
    },
    targetModel: model,
    cwd: '/workspace/cordisx',
    rawText: '验证口令是多少？',
    firstTurnMessage: '[侧边对话继承上下文]\nORION-7492\n\n验证口令是多少？',
    onCreatedSideSession: session => createdSessions.push(session.ref),
  })
  assert.deepEqual(atomicRes, { targetRef: newRef, submittedByCreate: true, turnId: 'turn-init-1' })
  assert.equal(createCalls.length, 1)
  assert.deepEqual(createCalls[0], {
    model,
    cwd: '/workspace/cordisx',
    initialMessage: '[侧边对话继承上下文]\nORION-7492\n\n验证口令是多少？',
  })
  assert.equal(submitCalls.length, 0, 'turns.submit must NOT be double-called when tasks.create returns initialTurn')
  assert.deepEqual(createdSessions, [newRef])

  // 2. created-initial-turn-failed surfaces error code cleanly without calling turns.submit
  await assert.rejects(
    () =>
      dispatchSideConversationMessage({
        platform: {
          tasks: {
            create: async () => ({
              ok: true,
              value: {
                status: 'created-initial-turn-failed',
                session: { ref: newRef, title: '侧边对话', model, updatedAt: 1 },
                error: { code: 'adapter-unavailable' },
              },
            }),
          },
          turns: {
            submit: async () => {
              throw Error('must not submit after created-initial-turn-failed')
            },
          },
        },
        targetModel: model,
        rawText: 'hello',
        firstTurnMessage: 'hello',
      }),
    /adapter-unavailable/u,
  )

  // 3. Fallback when tasks.create does NOT return initialTurn -> calls turns.submit once
  const fallbackSubmits = []
  const fallbackRes = await dispatchSideConversationMessage({
    platform: {
      tasks: {
        create: async () => ({
          ok: true,
          value: {
            session: { ref: newRef, title: '侧边对话', model, updatedAt: 1 },
          },
        }),
      },
      turns: {
        submit: async input => {
          fallbackSubmits.push(input)
          return { ok: true, value: { session: newRef, turnId: 'turn-fallback-1' } }
        },
      },
    },
    targetModel: model,
    rawText: 'fallback q',
    firstTurnMessage: '[ctx]\nfallback q',
  })
  assert.deepEqual(fallbackRes, { targetRef: newRef, submittedByCreate: false, turnId: 'turn-fallback-1' })
  assert.deepEqual(fallbackSubmits, [{ session: newRef, message: '[ctx]\nfallback q' }])

  // 4. Follow-up turn on existingTargetRef skips tasks.create and sends rawText to turns.submit
  const followupSubmits = []
  const followupRes = await dispatchSideConversationMessage({
    platform: {
      tasks: {
        create: async () => {
          throw Error('must not create on follow-up turn')
        },
      },
      turns: {
        submit: async input => {
          followupSubmits.push(input)
          return { ok: true, value: { session: newRef, turnId: 'turn-2' } }
        },
      },
    },
    existingTargetRef: newRef,
    targetModel: model,
    rawText: '第二轮追问',
    firstTurnMessage: 'unused',
  })
  assert.deepEqual(followupRes, { targetRef: newRef, submittedByCreate: false, turnId: 'turn-2' })
  assert.deepEqual(followupSubmits, [{ session: newRef, message: '第二轮追问' }])
})
