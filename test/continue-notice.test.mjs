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
const { computeChatComposerGuards } = await import('../src/chat-composer-controls.tsx')
const { ChatTurnList } = await import('../src/chat-turn-list.tsx')
const {
  resolveInterruptedTurnPresentation,
  TurnRunningIndicator,
} = await import('../src/turn-running-indicator.tsx')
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

test('resolveInterruptedTurnPresentation and TurnRunningIndicator unify interrupted/continued dividers with inline continue strictly on last turn', () => {
  const continueWire = buildContinueInterruptedEnvelope('继续', { operationId: 'op-uni-1' })
  const t1 = { id: 't1', state: 'interrupted', items: [{ id: 'a1', kind: 'assistant-message', text: 'Stopped early' }] }
  const t2Continue = {
    id: 't2',
    state: 'completed',
    items: [
      { id: 'u2', kind: 'user-message', text: continueWire },
      { id: 'a2', kind: 'assistant-message', text: 'Resumed cleanly' },
    ],
  }
  const t3LastInterrupted = {
    id: 't3',
    state: 'interrupted',
    items: [{ id: 'a3', kind: 'assistant-message', text: 'Stopped again' }],
  }
  const t4Regular = { id: 't4', state: 'completed', items: [{ id: 'u4', kind: 'user-message', text: 'New question' }] }

  // Adjacent interrupted + continue notice -> suppress t1 footer, label t2 as unified.
  assert.deepEqual(
    resolveInterruptedTurnPresentation({
      turn: t1,
      nextTurn: t2Continue,
      isHeadSegment: true,
      hasNewerTurns: false,
      isLastSegment: true,
      isLastTurnInSegment: false,
      hasContinueAction: true,
    }),
    { suppressInterruptedFooter: true, canContinueInline: false, continuedFromInterrupted: false },
  )
  assert.deepEqual(
    resolveInterruptedTurnPresentation({
      turn: t2Continue,
      prevTurn: t1,
      isHeadSegment: true,
      hasNewerTurns: false,
      isLastSegment: true,
      isLastTurnInSegment: true,
      hasContinueAction: true,
    }),
    { suppressInterruptedFooter: false, canContinueInline: false, continuedFromInterrupted: true },
  )

  // Standalone continue notice (no preceding interrupted turn) stays "已继续上一轮".
  assert.equal(
    resolveInterruptedTurnPresentation({
      turn: t2Continue,
      isHeadSegment: true,
      hasNewerTurns: false,
      isLastSegment: true,
      isLastTurnInSegment: true,
      hasContinueAction: true,
    }).continuedFromInterrupted,
    false,
  )

  // Historical interrupted turn followed by regular turn -> visible divider, NO button.
  assert.deepEqual(
    resolveInterruptedTurnPresentation({
      turn: t1,
      nextTurn: t4Regular,
      isHeadSegment: true,
      hasNewerTurns: false,
      isLastSegment: true,
      isLastTurnInSegment: false,
      hasContinueAction: true,
    }),
    { suppressInterruptedFooter: false, canContinueInline: false, continuedFromInterrupted: false },
  )

  // Paginated older window (hasNewerTurns) or non-head segment -> NO button.
  assert.equal(
    resolveInterruptedTurnPresentation({
      turn: t3LastInterrupted,
      isHeadSegment: true,
      hasNewerTurns: true,
      isLastSegment: true,
      isLastTurnInSegment: true,
      hasContinueAction: true,
    }).canContinueInline,
    false,
  )
  assert.equal(
    resolveInterruptedTurnPresentation({
      turn: t3LastInterrupted,
      isHeadSegment: false,
      hasNewerTurns: false,
      isLastSegment: true,
      isLastTurnInSegment: true,
      hasContinueAction: true,
    }).canContinueInline,
    false,
  )

  // Very last interrupted turn in live head -> show inline continue button.
  assert.deepEqual(
    resolveInterruptedTurnPresentation({
      turn: t3LastInterrupted,
      isHeadSegment: true,
      hasNewerTurns: false,
      isLastSegment: true,
      isLastTurnInSegment: true,
      hasContinueAction: true,
    }),
    { suppressInterruptedFooter: false, canContinueInline: true, continuedFromInterrupted: false },
  )

  // Pending optimistic continue send suppresses last interrupted divider.
  assert.deepEqual(
    resolveInterruptedTurnPresentation({
      turn: t3LastInterrupted,
      isHeadSegment: true,
      hasNewerTurns: false,
      isLastSegment: true,
      isLastTurnInSegment: true,
      optimisticSends: [{ composedText: continueWire }],
      hasContinueAction: true,
    }),
    { suppressInterruptedFooter: true, canContinueInline: false, continuedFromInterrupted: false },
  )

  // Direct SSR checks on TurnRunningIndicator.
  const withButtonHtml = renderToStaticMarkup(
    React.createElement(TurnRunningIndicator, {
      prepared: { turn: t3LastInterrupted, scopedTurnId: 't3', segments: [] },
      t: tZh,
      canContinueInterrupted: true,
      onContinueInterrupted: () => {},
    }),
  )
  assert.match(withButtonHtml, /class="cx-turn-divider"/)
  assert.match(withButtonHtml, /data-turn-divider="interrupted"/)
  assert.match(withButtonHtml, /已中断/)
  assert.match(withButtonHtml, /data-action="continue-interrupted"/)
  assert.match(withButtonHtml, /aria-label="继续"/)

  const noButtonHtml = renderToStaticMarkup(
    React.createElement(TurnRunningIndicator, {
      prepared: { turn: t1, scopedTurnId: 't1', segments: [] },
      t: tZh,
      canContinueInterrupted: false,
      onContinueInterrupted: () => {},
    }),
  )
  assert.match(noButtonHtml, /class="cx-turn-divider"/)
  assert.doesNotMatch(noButtonHtml, /data-action="continue-interrupted"/)

  const suppressedHtml = renderToStaticMarkup(
    React.createElement(TurnRunningIndicator, {
      prepared: { turn: t1, scopedTurnId: 't1', segments: [] },
      t: tZh,
      suppressInterrupted: true,
      canContinueInterrupted: true,
      onContinueInterrupted: () => {},
    }),
  )
  assert.equal(suppressedHtml, '')

  // End-to-end ChatTurnList SSR: 1) historical interrupted + regular turn (divider, no btn)
  // 2) interrupted + continued turn (single unified divider)
  // 3) last interrupted turn (divider WITH inline continue btn)
  const chat = {
    ref: { providerId: 'codex', remoteSessionId: 's-unified' },
    state: 'active',
    turns: [
      { id: 'h1', state: 'interrupted', items: [{ id: 'ha1', kind: 'assistant-message', text: 'First stop' }] },
      { id: 'h2', state: 'completed', items: [{ id: 'hu2', kind: 'user-message', text: 'Move on' }] },
      { id: 'h3', state: 'interrupted', items: [{ id: 'ha3', kind: 'assistant-message', text: 'Second stop' }] },
      {
        id: 'h4',
        state: 'completed',
        items: [
          { id: 'hu4', kind: 'user-message', text: continueWire },
          { id: 'ha4', kind: 'assistant-message', text: 'Continued ok' },
        ],
      },
      { id: 'h5', state: 'interrupted', items: [{ id: 'ha5', kind: 'assistant-message', text: 'Final stop' }] },
    ],
  }
  const listHtml = renderToStaticMarkup(
    React.createElement(ChatTurnList, {
      t: tZh,
      chat,
      error: '',
      logRef: { current: null },
      busy: false,
      onScrollStickChange: () => {},
      onCopyMessage: () => {},
      onContinueInterrupted: () => {},
    }),
  )
  const interruptedDividers = [...listHtml.matchAll(/data-turn-divider="interrupted"/gu)]
  assert.equal(interruptedDividers.length, 2, 'h3 footer must be suppressed when followed by h4 continue notice')
  assert.equal((listHtml.match(/data-action="continue-interrupted"/gu) ?? []).length, 1)
  assert.match(listHtml, /已中断 · 已继续/)
  assert.match(listHtml, /data-continued-from-interrupted="true"/)
  assert.doesNotMatch(listHtml, /已继续上一轮/)

  // With optimistic continue send pending: h5 divider is suppressed and optimistic row shows unified label.
  const optEntry = createOptimisticSendEntry({
    id: 'opt-uni',
    sessionKey: SESSION_KEY,
    mode: 'send',
    composedText: continueWire,
    baselineTurnCount: 5,
    baselineTurnIds: ['h1', 'h2', 'h3', 'h4', 'h5'],
    snapshot: makeSnapshot(continueWire),
  })
  const listWithOptHtml = renderToStaticMarkup(
    React.createElement(ChatTurnList, {
      t: tZh,
      chat,
      error: '',
      optimisticSends: [optEntry],
      logRef: { current: null },
      busy: false,
      onScrollStickChange: () => {},
      onCopyMessage: () => {},
      onContinueInterrupted: () => {},
    }),
  )
  assert.equal(
    (listWithOptHtml.match(/data-turn-divider="interrupted"/gu) ?? []).length,
    1,
    'h5 suppressed by optimistic continue',
  )
  assert.equal((listWithOptHtml.match(/data-action="continue-interrupted"/gu) ?? []).length, 0)
  assert.equal(
    (listWithOptHtml.match(/<span class="cx-envelope-continue-label">已中断 · 已继续<\/span>/gu) ?? []).length,
    2,
  )
  assert.doesNotMatch(listWithOptHtml, /已继续上一轮/)

  // Standalone English label check on MessageEnvelopeNoticeRow.
  const parsedContinue = parseMessageEnvelope(continueWire)
  assert.notEqual(parsedContinue.version, 'plain')
  const unifiedEnHtml = renderToStaticMarkup(
    React.createElement(MessageEnvelopeNoticeRow, {
      parsed: parsedContinue,
      t: tEn,
      continuedFromInterrupted: true,
    }),
  )
  assert.match(unifiedEnHtml, /Interrupted · Continued/)
})

test('computeChatComposerGuards exposes canContinueFromDivider independent of draft content', () => {
  const baseFiles = {
    files: [],
    readyStagedAttachments: [],
    reading: false,
    stagedUploading: false,
    pasteRejectionBlocked: false,
    sendEvaluation: { allowed: true },
    steerEvaluation: { allowed: true },
  }
  const base = {
    book: { data: { queue: [] } },
    chat: { state: 'active', turns: [{ id: 't1', state: 'interrupted', items: [] }] },
    hasSelectedModel: true,
    quoteCount: 0,
    annotationCount: 0,
    fileRefCount: 0,
    files: baseFiles,
    busy: false,
    running: false,
    resumeNeeded: false,
    canControlTasks: true,
    canSubmitTurn: true,
    hasActiveOptimisticSend: false,
  }
  const withDraft = computeChatComposerGuards({ ...base, draft: { text: 'unrelated draft', note: '' } })
  assert.equal(withDraft.canContinueInterrupted, false)
  assert.equal(withDraft.canContinueFromDivider, true)

  const emptyDraft = computeChatComposerGuards({ ...base, draft: { text: '', note: '' } })
  assert.equal(emptyDraft.canContinueInterrupted, true)
  assert.equal(emptyDraft.canContinueFromDivider, true)

  assert.equal(
    computeChatComposerGuards({ ...base, draft: { text: '', note: '' }, busy: true }).canContinueFromDivider,
    false,
  )
  assert.equal(
    computeChatComposerGuards({ ...base, draft: { text: '', note: '' }, running: true }).canContinueFromDivider,
    false,
  )
  assert.equal(
    computeChatComposerGuards({ ...base, draft: { text: '', note: '' }, meshPeerOffline: true }).canContinueFromDivider,
    false,
  )
  assert.equal(
    computeChatComposerGuards({ ...base, draft: { text: '', note: '' }, canSubmitTurn: false }).canContinueFromDivider,
    false,
  )
  assert.equal(
    computeChatComposerGuards({ ...base, draft: { text: '', note: '' }, hasActiveOptimisticSend: true })
      .canContinueFromDivider,
    false,
  )
  assert.equal(
    computeChatComposerGuards({
      ...base,
      draft: { text: '', note: '' },
      chat: { state: 'archived', turns: [{ id: 't1', state: 'interrupted', items: [] }] },
    }).canContinueFromDivider,
    false,
  )
})
