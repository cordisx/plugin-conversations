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
export const MarkdownViewer = ({ source }) => React.createElement('div', { 'data-markdown': 'true' }, String(source ?? ''))
export const Popover = ({ trigger, content, open }) => React.createElement('div', null, trigger, open ? content : null)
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
const {
  CONTINUE_INTERRUPTED_NOTICE_CODE,
  buildContinueInterruptedEnvelope,
  isContinueInterruptedEnvelope,
  isSystemNoticeEnvelope,
  parseMessageEnvelope,
  readSystemNoticeMatchKey,
} = await import('../src/message-envelope.ts')
const { resolveEnvelopeKindTitle } = await import('../src/message-envelope-sections.ts')
const { MessageEnvelopeNoticeRow } = await import('../src/message-envelope-ui.tsx')
const { cleanDelegatedMessageText } = await import('../src/message-batch-export.ts')
const { extractMessageCopyBody } = await import('../src/message-interactions.ts')
const { OptimisticSendList } = await import('../src/optimistic-send-list.tsx')
const {
  addOptimisticSend,
  createOptimisticSendEntry,
  getOptimisticSends,
  isOptimisticSendCoveredByDisplayedChat,
  isOptimisticSendReconciled,
  reconcileOptimisticSendsForSession,
  resetOptimisticSendsStore,
} = await import('../src/optimistic-sends-store.ts')
const { displayTitle } = await import('../src/prefix.ts')
const { formatSessionAsMarkdown } = await import('../src/session-menu-actions.ts')
const { key } = await import('../src/session.ts')
const { mergeTimelineIndexWithTailTurns } = await import('../src/timeline-index.ts')
const {
  findReconciledPlainSendTurn,
  isOptimisticTurnReconciled,
  normalizeTurnPromptText,
} = await import('../src/turn-reconciliation.ts')

const zh = messages(0)
const en = messages(1)
const tZh = k => zh[k] ?? k
const tEn = k => en[k] ?? k
const SESSION_KEY = key({ providerId: 'codex', remoteSessionId: 'session-continue-1' })

function makeSnapshot(text) {
  return {
    editorDraft: { text, note: '' },
    sourceDraft: { text, note: '' },
    quotes: [],
    annotations: [],
    reviewComments: [],
    fileReferences: [],
    stagedAttachments: [],
    overrideText: text,
  }
}

test('buildContinueInterruptedEnvelope emits valid host-notice v2 envelope and round-trips cleanly', () => {
  const wire = buildContinueInterruptedEnvelope('继续')
  assert.equal(
    wire,
    '@cordisx/message/2 {"v":1,"kind":"host-notice","notice":{"code":"turn.continue-interrupted"},"summary":{"tone":"neutral"}}\n继续',
  )
  const parsed = parseMessageEnvelope(wire)
  assert.equal(parsed.version, 2)
  assert.equal(parsed.header.kind, 'host-notice')
  assert.equal(parsed.header.notice?.code, CONTINUE_INTERRUPTED_NOTICE_CODE)
  assert.equal(parsed.header.summary?.tone, 'neutral')
  assert.equal(parsed.body, '继续')
  assert.equal(isSystemNoticeEnvelope(parsed), true)
  assert.equal(isContinueInterruptedEnvelope(parsed), true)
  assert.equal(normalizeTurnPromptText(wire), '')
  assert.deepEqual(readSystemNoticeMatchKey(wire), { code: CONTINUE_INTERRUPTED_NOTICE_CODE })

  const wireWithOp = buildContinueInterruptedEnvelope('Continue', { operationId: 'op-cont-123' })
  const parsedOp = parseMessageEnvelope(wireWithOp)
  assert.equal(parsedOp.version, 2)
  assert.equal(parsedOp.header.operationId, 'op-cont-123')
  assert.equal(parsedOp.body, 'Continue')
  assert.deepEqual(readSystemNoticeMatchKey(wireWithOp), {
    code: CONTINUE_INTERRUPTED_NOTICE_CODE,
    operationId: 'op-cont-123',
  })
  assert.equal(resolveEnvelopeKindTitle(parsed.header, tZh), '已继续上一轮')
  assert.equal(resolveEnvelopeKindTitle(parsed.header, tEn), 'Continued previous turn')
})

test('MessageEnvelopeNoticeRow renders turn.continue-interrupted as a subtle centered divider', () => {
  const parsed = parseMessageEnvelope(buildContinueInterruptedEnvelope('继续'))
  assert.notEqual(parsed.version, 'plain')
  const htmlZh = renderToStaticMarkup(React.createElement(MessageEnvelopeNoticeRow, { parsed, t: tZh }))
  assert.match(htmlZh, /cx-envelope-continue-divider/)
  assert.match(htmlZh, /data-notice-code="turn\.continue-interrupted"/)
  assert.match(htmlZh, /cx-envelope-continue-line/)
  assert.match(htmlZh, /已继续上一轮/)
  assert.doesNotMatch(htmlZh, /@cordisx\/message\/2/)
  assert.doesNotMatch(htmlZh, /cx-envelope-detail-trigger/)

  const htmlEn = renderToStaticMarkup(React.createElement(MessageEnvelopeNoticeRow, { parsed, t: tEn }))
  assert.match(htmlEn, /Continued previous turn/)
  assert.doesNotMatch(htmlEn, /@cordisx\/message\/2/)
})

test('OptimisticSendList renders system notice divider without user bubble and keeps abnormal status indicators', () => {
  const wire = buildContinueInterruptedEnvelope('继续', { operationId: 'op-ui-1' })
  const sending = createOptimisticSendEntry({
    id: 'opt-cont-sending',
    sessionKey: SESSION_KEY,
    mode: 'send',
    composedText: wire,
    baselineTurnCount: 1,
    baselineTurnIds: ['t1'],
    snapshot: makeSnapshot(wire),
  })
  const retrying = {
    ...sending,
    id: 'opt-cont-retrying',
    status: 'sending',
    retrying: true,
  }
  const failed = {
    ...sending,
    id: 'opt-cont-failed',
    status: 'failed',
    errorMessage: 'Network error',
  }
  const uncertain = {
    ...sending,
    id: 'opt-cont-uncertain',
    status: 'uncertain',
    errorMessage: tZh('optimistic.send.uncertain'),
  }
  const noopActions = { onRetry: () => {}, onEdit: () => {}, onReconcile: () => {}, onDiscard: () => {} }

  const htmlSending = renderToStaticMarkup(
    React.createElement(OptimisticSendList, { t: tZh, entries: [sending], actions: noopActions }),
  )
  assert.match(htmlSending, /data-envelope-notice="true"/)
  assert.match(htmlSending, /data-envelope-kind="host-notice"/)
  assert.match(htmlSending, /cx-envelope-continue-divider/)
  assert.match(htmlSending, /已继续上一轮/)
  assert.doesNotMatch(htmlSending, /cx-optimistic-send-message/)
  assert.doesNotMatch(htmlSending, /cx-optimistic-send-side/)
  assert.doesNotMatch(htmlSending, /@cordisx\/message\/2/)

  const htmlStates = renderToStaticMarkup(
    React.createElement(OptimisticSendList, {
      t: tZh,
      entries: [retrying, failed, uncertain],
      actions: noopActions,
    }),
  )
  const retryPart = htmlStates.split('data-optimistic-send-id="opt-cont-retrying"')[1]?.split('</section>')[0] ?? ''
  assert.match(retryPart, /data-status="retrying"/)
  assert.match(retryPart, /cx-envelope-continue-divider/)
  assert.doesNotMatch(retryPart, /@cordisx\/message\/2/)

  const failedPart = htmlStates.split('data-optimistic-send-id="opt-cont-failed"')[1]?.split('</section>')[0] ?? ''
  assert.match(failedPart, /data-status="failed"/)
  assert.match(failedPart, /Network error/)
  assert.match(failedPart, /重试/)
  assert.match(failedPart, /删除/)
  assert.doesNotMatch(failedPart, /放回编辑/)

  const uncertainPart = htmlStates.split('data-optimistic-send-id="opt-cont-uncertain"')[1]?.split('</section>')[0]
    ?? ''
  assert.match(uncertainPart, /data-status="uncertain"/)
  assert.match(uncertainPart, /刷新核对/)
  assert.doesNotMatch(uncertainPart, /放回编辑/)
})

test('turn.continue-interrupted reconciles cleanly across operationId, inputId, turnId, SSE-first fallback, and consecutive continues', () => {
  resetOptimisticSendsStore()
  const now = Date.now()
  const wire1 = buildContinueInterruptedEnvelope('继续', { operationId: 'op-1' })
  const wire2 = buildContinueInterruptedEnvelope('继续', { operationId: 'op-2' })

  const turn1 = { id: 't1', state: 'interrupted', items: [{ id: 'u1', kind: 'user-message', text: 'Start task' }] }
  const turn2 = {
    id: 't2',
    state: 'interrupted',
    startedAt: now + 100,
    items: [
      { id: 'u2', kind: 'user-message', text: wire1 },
      { id: 'a2', kind: 'assistant-message', text: 'Working...' },
    ],
  }
  const turn3 = {
    id: 't3',
    state: 'in-progress',
    startedAt: now + 200,
    items: [
      {
        id: 'u3',
        kind: 'user-message',
        text: wire2,
        inputAssociation: {
          contract: 'cordisx.platform-history-input-association/v1',
          schemaVersion: 1,
          inputId: 'in-3',
        },
      },
    ],
  }

  // 1. SSE-first fallback without turnId/inputId (matches op-1 on new turn t2).
  const entry1 = createOptimisticSendEntry({
    id: 'e1',
    sessionKey: SESSION_KEY,
    mode: 'send',
    composedText: wire1,
    createdAt: now,
    baselineTurnCount: 1,
    baselineTurnIds: ['t1'],
    snapshot: makeSnapshot(wire1),
  })
  assert.equal(isOptimisticSendReconciled([turn1], entry1), false)
  assert.equal(isOptimisticSendReconciled([turn1, turn2], entry1), true)
  assert.equal(isOptimisticSendCoveredByDisplayedChat([turn1, turn2], entry1), true)

  // 2. Second consecutive continue MUST NOT prematurely match previous turn2.
  const entry2 = createOptimisticSendEntry({
    id: 'e2',
    sessionKey: SESSION_KEY,
    mode: 'send',
    composedText: wire2,
    createdAt: now + 150,
    baselineTurnCount: 2,
    baselineTurnIds: ['t1', 't2'],
    snapshot: makeSnapshot(wire2),
  })
  assert.equal(isOptimisticSendReconciled([turn1, turn2], entry2), false)
  assert.equal(isOptimisticSendReconciled([turn1, turn2, turn3], entry2), true)

  // 3. Backend strips operationId: baselineTurnIds still prevents colliding with turn2.
  const wireNoOp = buildContinueInterruptedEnvelope('继续')
  const entryNoOp = createOptimisticSendEntry({
    id: 'e-noop',
    sessionKey: SESSION_KEY,
    mode: 'send',
    composedText: wireNoOp,
    createdAt: now + 150,
    baselineTurnCount: 2,
    baselineTurnIds: ['t1', 't2'],
    snapshot: makeSnapshot(wireNoOp),
  })
  const turn3Stripped = {
    id: 't3-synth',
    state: 'in-progress',
    startedAt: now + 200,
    items: [{ id: 'u3s', kind: 'user-message', text: wireNoOp }],
  }
  assert.equal(isOptimisticSendReconciled([turn1, turn2], entryNoOp), false)
  assert.equal(isOptimisticSendReconciled([turn1, turn2, turn3Stripped], entryNoOp), true)

  // 4. Two un-operationId entries hitting a single new turn only claim once.
  const dupA = createOptimisticSendEntry({
    id: 'dup-a',
    sessionKey: SESSION_KEY,
    mode: 'send',
    composedText: wireNoOp,
    createdAt: now + 150,
    baselineTurnCount: 2,
    baselineTurnIds: ['t1', 't2'],
    snapshot: makeSnapshot(wireNoOp),
  })
  const dupB = createOptimisticSendEntry({
    id: 'dup-b',
    sessionKey: SESSION_KEY,
    mode: 'send',
    composedText: wireNoOp,
    createdAt: now + 150,
    baselineTurnCount: 2,
    baselineTurnIds: ['t1', 't2'],
    snapshot: makeSnapshot(wireNoOp),
  })
  addOptimisticSend(dupA)
  addOptimisticSend(dupB)
  const removed = reconcileOptimisticSendsForSession(SESSION_KEY, [turn1, turn2, turn3Stripped])
  assert.deepEqual(removed, ['dup-a'])
  assert.deepEqual(getOptimisticSends(SESSION_KEY).map(e => e.id), ['dup-b'])

  // 5. turn-reconciliation helpers also handle system notices.
  assert.equal(
    isOptimisticTurnReconciled([turn1, turn2], {
      draft: { text: wire2, note: '' },
      baselineTurnCount: 2,
      createdAt: now + 150,
    }),
    false,
  )
  assert.equal(
    isOptimisticTurnReconciled([turn1, turn2, turn3], {
      draft: { text: wire2, note: '' },
      baselineTurnCount: 2,
      createdAt: now + 150,
    }),
    true,
  )
  assert.equal(
    findReconciledPlainSendTurn(
      { ref: { providerId: 'codex', remoteSessionId: 's' }, turns: [turn1, turn2, turn3Stripped] },
      {
        id: 'r1',
        draft: { text: wireNoOp, note: '' },
        state: 'accepted',
        action: 'send',
        turn: 'different-rpc-id',
        previousTurns: ['t1', 't2'],
      },
    )?.id,
    't3-synth',
  )
})

test('copy, export, title, and timeline previews never leak raw @cordisx/message/2 headers for turn.continue-interrupted', () => {
  const wire = buildContinueInterruptedEnvelope('继续', { operationId: 'op-leak-check' })
  assert.deepEqual(extractMessageCopyBody(wire), { body: '', literal: false })
  assert.equal(cleanDelegatedMessageText(wire).text, '')
  assert.equal(displayTitle(wire, 'Fallback title'), 'Fallback title')

  const md = formatSessionAsMarkdown({
    ref: { providerId: 'codex', remoteSessionId: 'sess-md' },
    title: wire,
    turns: [
      {
        id: 't1',
        state: 'completed',
        items: [
          { id: 'u1', kind: 'user-message', text: 'Analyze logs' },
          { id: 'u2', kind: 'user-message', text: wire },
          { id: 'a2', kind: 'assistant-message', text: 'Resumed analysis complete.' },
        ],
      },
    ],
  })
  assert.doesNotMatch(md, /@cordisx\/message\/2/)
  assert.match(md, /Analyze logs/)
  assert.match(md, /Resumed analysis complete\./)

  const timeline = mergeTimelineIndexWithTailTurns(
    { totalTurns: 1, turns: [{ index: 1, turnId: 't1', preview: 'Analyze logs' }] },
    [
      {
        id: 't2',
        state: 'completed',
        items: [{ id: 'u2', kind: 'user-message', text: wire }],
      },
      {
        id: 't3',
        state: 'completed',
        items: [
          { id: 'u3', kind: 'user-message', text: wire },
          { id: 'a3', kind: 'assistant-message', text: 'Finished step 2 cleanly.' },
        ],
      },
    ],
  )
  assert.equal(timeline?.turns.find(t => t.turnId === 't2')?.preview, '')
  assert.equal(timeline?.turns.find(t => t.turnId === 't3')?.preview, 'Finished step 2 cleanly.')
})
