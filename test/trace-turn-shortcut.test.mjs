import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const { buildMessageContextMenuItems } = await import('../src/chat-context-menu-builders.tsx')
const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const { messages } = await import('../src/locales.ts')
const { partitionMessageActions } = await import('../src/message-ui-geometry.ts')
const { resolveTraceTurnFocusPlan } = await import('../src/trace-turn-focus.ts')
const { buildTraceTimelineScale } = await import('../src/trace-waterfall-gaps.ts')
const { buildTraceWaterfall, isEntryInRange } = await import('../src/trace-waterfall-model.ts')

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

function makeTimedTurn(index, gapMinutesBefore = 0) {
  const baseMs = Date.UTC(2026, 11, 12, 10, 0, 0) + index * 60_000 + gapMinutesBefore * 60_000
  return {
    id: `turn-${index}`,
    state: 'completed',
    createdAt: new Date(baseMs).toISOString(),
    completedAt: new Date(baseMs + 14_000).toISOString(),
    items: [
      {
        id: `user-${index}`,
        kind: 'user-message',
        createdAt: new Date(baseMs).toISOString(),
        text: `Turn ${index} user question`,
      },
      {
        id: `tool-${index}`,
        kind: 'tool',
        createdAt: new Date(baseMs + 2_000).toISOString(),
        completedAt: new Date(baseMs + 7_000).toISOString(),
        text: `command: git status\nOutput:\nOn branch main (${index})`,
        activity: {
          contract: HISTORY_ACTIVITY_CONTRACT_V1,
          schemaVersion: 1,
          kind: 'tool',
          state: 'completed',
          name: 'functions / exec',
          exitCode: 0,
        },
      },
      {
        id: `assistant-${index}`,
        kind: 'assistant-message',
        createdAt: new Date(baseMs + 9_000).toISOString(),
        completedAt: new Date(baseMs + 14_000).toISOString(),
        text: `Turn ${index} assistant summary reply.`,
      },
    ],
  }
}

function makeSession(turns) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-turn-shortcut-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/workspace/cordisx',
    title: 'Trace Turn Shortcut Session',
    state: 'active',
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:30:00.000Z',
    turns,
  }
}

test('partitionMessageActions gates view-in-trace cleanly in overflow actions', () => {
  assert.deepEqual(
    partitionMessageActions({ hasCodeBlocks: false, canEditAsDraft: false, canViewInTrace: true }),
    { primary: ['copy', 'quote', 'comment'], overflow: ['view-in-trace'] },
  )
  assert.deepEqual(
    partitionMessageActions({
      hasCodeBlocks: true,
      canEditAsDraft: true,
      canMultiSelect: true,
      canViewInTrace: true,
    }),
    { primary: ['copy', 'quote', 'comment'], overflow: ['copy-code', 'edit-draft', 'multi-select', 'view-in-trace'] },
  )
  assert.deepEqual(
    partitionMessageActions({ hasCodeBlocks: false, canEditAsDraft: false, canViewInTrace: false }),
    { primary: ['copy', 'quote', 'comment'], overflow: [] },
  )
})

test('resolveTraceTurnFocusPlan selects preferred message step and frames multi-turn waterfall cleanly', () => {
  const session = makeSession([
    makeTimedTurn(1),
    makeTimedTurn(2),
    makeTimedTurn(3),
    makeTimedTurn(4),
    makeTimedTurn(5),
  ])
  const waterfall = buildTraceWaterfall(session)
  const { waterfall: activeWaterfall, scale } = buildTraceTimelineScale(waterfall, { collapseIdleGaps: true })

  // Exact assistant message step inside Turn 3
  const assistantPlan = resolveTraceTurnFocusPlan({
    entries: activeWaterfall.entries,
    hasRealTiming: activeWaterfall.hasRealTiming,
    collapsedGaps: scale.collapsedGaps,
    request: { seq: 1, turnId: 'turn-3', preferredStepId: 'assistant-3' },
  })
  assert.ok(assistantPlan)
  assert.equal(assistantPlan.turnId, 'turn-3')
  assert.equal(assistantPlan.turnNumber, 3)
  assert.equal(assistantPlan.targetEntryId, 'turn-3:assistant-3')
  assert.ok(assistantPlan.framedRange, 'multi-turn session should compute a framed zoom range')
  assert.ok(
    assistantPlan.framedRange.startPct > 0 || assistantPlan.framedRange.endPct < 100,
    'framed range should zoom onto Turn 3 rather than leaving full 0..100 span',
  )
  const targetEntry = activeWaterfall.entries.find(e => e.id === assistantPlan.targetEntryId)
  assert.ok(targetEntry)
  assert.equal(isEntryInRange(targetEntry, assistantPlan.framedRange), true)

  // Exact user message step inside Turn 2
  const userPlan = resolveTraceTurnFocusPlan({
    entries: activeWaterfall.entries,
    hasRealTiming: activeWaterfall.hasRealTiming,
    collapsedGaps: scale.collapsedGaps,
    request: { seq: 2, turnId: 'turn-2', preferredStepId: 'user-2' },
  })
  assert.equal(userPlan?.targetEntryId, 'turn-2:user-2')
  assert.equal(userPlan?.turnNumber, 2)

  // Fallback to first entry of Turn 4 when preferredStepId is absent or unknown
  const fallbackPlan = resolveTraceTurnFocusPlan({
    entries: activeWaterfall.entries,
    hasRealTiming: activeWaterfall.hasRealTiming,
    collapsedGaps: scale.collapsedGaps,
    request: { seq: 3, turnId: 'turn-4', preferredStepId: 'non-existent-step' },
  })
  assert.equal(fallbackPlan?.targetEntryId, 'turn-4:user-4')

  const turnOnlyPlan = resolveTraceTurnFocusPlan({
    entries: activeWaterfall.entries,
    hasRealTiming: activeWaterfall.hasRealTiming,
    collapsedGaps: scale.collapsedGaps,
    request: { seq: 4, turnId: 'turn-5' },
  })
  assert.equal(turnOnlyPlan?.targetEntryId, 'turn-5:user-5')

  // Unknown turn degrades gracefully without throwing
  const missingPlan = resolveTraceTurnFocusPlan({
    entries: activeWaterfall.entries,
    hasRealTiming: activeWaterfall.hasRealTiming,
    collapsedGaps: scale.collapsedGaps,
    request: { seq: 5, turnId: 'turn-999' },
  })
  assert.equal(missingPlan, undefined)
})

test('resolveTraceTurnFocusPlan handles single-turn sessions, collapsed idle gaps, and untimed fallback', () => {
  // Single-turn session does not apply a redundant zoom brush
  const singleSession = makeSession([makeTimedTurn(1)])
  const singleWf = buildTraceWaterfall(singleSession)
  const singlePlan = resolveTraceTurnFocusPlan({
    entries: singleWf.entries,
    hasRealTiming: singleWf.hasRealTiming,
    request: { seq: 1, turnId: 'turn-1', preferredStepId: 'assistant-1' },
  })
  assert.equal(singlePlan?.targetEntryId, 'turn-1:assistant-1')
  assert.equal(singlePlan?.framedRange, undefined)

  // Multi-turn session with a large idle gap between Turn 1 and Turn 2
  const gappedSession = makeSession([
    makeTimedTurn(1, 0),
    makeTimedTurn(2, 45),
    makeTimedTurn(3, 46),
  ])
  const gappedWf = buildTraceWaterfall(gappedSession)
  const { waterfall: scaledWf, scale } = buildTraceTimelineScale(gappedWf, { collapseIdleGaps: true })
  assert.ok(scale.collapsedGaps.length > 0, 'fixture should include a collapsed idle gap')
  const gappedPlan = resolveTraceTurnFocusPlan({
    entries: scaledWf.entries,
    hasRealTiming: scaledWf.hasRealTiming,
    collapsedGaps: scale.collapsedGaps,
    request: { seq: 2, turnId: 'turn-2', preferredStepId: 'assistant-2' },
  })
  assert.ok(gappedPlan?.framedRange)
  const target = scaledWf.entries.find(e => e.id === 'turn-2:assistant-2')
  assert.ok(target)
  assert.equal(isEntryInRange(target, gappedPlan.framedRange), true)

  // Untimed session falls back to sequential proportions cleanly
  const untimedSession = makeSession([
    {
      id: 'ut-1',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'First question' },
        { id: 'a1', kind: 'assistant-message', text: 'First answer' },
      ],
    },
    {
      id: 'ut-2',
      state: 'completed',
      items: [
        { id: 'u2', kind: 'user-message', text: 'Second question' },
        { id: 'a2', kind: 'assistant-message', text: 'Second answer' },
      ],
    },
  ])
  const untimedWf = buildTraceWaterfall(untimedSession)
  assert.equal(untimedWf.hasRealTiming, false)
  const untimedPlan = resolveTraceTurnFocusPlan({
    entries: untimedWf.entries,
    hasRealTiming: untimedWf.hasRealTiming,
    request: { seq: 3, turnId: 'ut-2', preferredStepId: 'a2' },
  })
  assert.equal(untimedPlan?.targetEntryId, 'ut-2:a2')
  assert.ok(untimedPlan?.framedRange)
})

test('right-click context menu passes both turnId and itemId when inspecting a turn in Trace', () => {
  const calls = []
  const items = buildMessageContextMenuItems({
    t: makeT(0),
    sessionRef: { providerId: 'openai', remoteSessionId: 's1' },
    turnId: 'turn-3',
    itemId: 'assistant-3',
    role: 'assistant-message',
    body: 'Reply body',
    markdownBody: 'Reply body',
    busy: false,
    onCopy: () => {},
    onQuote: () => {},
    onComment: () => {},
    onClearSelection: () => {},
    onInspectTurnInTrace: (turnId, stepId) => calls.push({ turnId, stepId }),
  })
  const traceItem = items.find(item => item.id === 'view-in-trace')
  assert.ok(traceItem)
  assert.equal(traceItem.label, '在 Trace 分析中查看此轮')
  traceItem.onSelect()
  assert.deepEqual(calls, [{ turnId: 'turn-3', stepId: 'assistant-3' }])

  // English localization + hidden when callback omitted
  const enItems = buildMessageContextMenuItems({
    t: makeT(1),
    sessionRef: { providerId: 'openai', remoteSessionId: 's1' },
    turnId: 'turn-3',
    itemId: 'assistant-3',
    role: 'assistant-message',
    body: 'Reply body',
    markdownBody: 'Reply body',
    busy: false,
    onCopy: () => {},
    onQuote: () => {},
    onComment: () => {},
    onClearSelection: () => {},
    onInspectTurnInTrace: () => {},
  })
  assert.equal(enItems.find(item => item.id === 'view-in-trace')?.label, 'View turn in Trace analytics')

  const withoutTrace = buildMessageContextMenuItems({
    t: makeT(0),
    sessionRef: { providerId: 'openai', remoteSessionId: 's1' },
    turnId: 'turn-3',
    itemId: 'assistant-3',
    role: 'assistant-message',
    body: 'Reply body',
    markdownBody: 'Reply body',
    busy: false,
    onCopy: () => {},
    onQuote: () => {},
    onComment: () => {},
    onClearSelection: () => {},
  })
  assert.equal(withoutTrace.some(item => item.id === 'view-in-trace'), false)
})

test('source wiring: MessageActionBar, ChatTurnList, useTracePanel, and TraceWaterfall integrate turn shortcut cleanly', async () => {
  const [actionBarSrc, turnListSrc, turnItemSrc, useTraceSrc, panelSrc, waterfallSrc] = await Promise.all([
    readFile(new URL('../src/message-action-bar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-turn-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-turn-item.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-trace-panel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-analytics-panel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall.tsx', import.meta.url), 'utf8'),
  ])
  const turnViewSrc = `${turnListSrc}\n${turnItemSrc}`

  // Inline More (...) menu renders localized Trace turn shortcut gated by onViewInTrace
  assert.match(actionBarSrc, /readonly onViewInTrace\?: \(\) => void/u)
  assert.match(actionBarSrc, /data-menu-action='view-in-trace'/u)
  assert.match(actionBarSrc, /<TraceAnalyticsIcon \/>/u)
  assert.match(actionBarSrc, /t\('message\.view\.in\.trace'\)/u)

  // ChatTurnList/ChatTurnItem gates onViewInTrace on head segment + onInspectTurnInTrace for both user & assistant messages
  assert.match(
    turnViewSrc,
    /onViewInTrace=\{(?:seg\.isHead|isHeadSegment) && onInspectTurnInTrace[\s\S]*?onInspectTurnInTrace\(turn\.id, item\.id\)/u,
  )

  // useTracePanel opens timeline tab with a monotonic turnFocusRequest & consumes once applied
  assert.match(useTraceSrc, /const inspectTurnInTrace = \(turnId: string, preferredStepId\?: string\)/u)
  assert.match(useTraceSrc, /setActiveTab\('timeline'\)/u)
  assert.match(useTraceSrc, /focusSeqRef\.current \+= 1/u)
  assert.match(useTraceSrc, /const consumeTurnFocus = \(seq: number\)/u)

  // TraceAnalyticsPanel forwards turnFocusRequest + onConsumeTurnFocus to TraceWaterfall
  assert.match(panelSrc, /turnFocusRequest=\{turnFocusRequest\}/u)
  assert.match(panelSrc, /onConsumeTurnFocus=\{onConsumeTurnFocus\}/u)

  // TraceWaterfall resolves plan once per seq, consumes it, and exposes turn attributes for selection/inspection
  assert.match(waterfallSrc, /appliedTurnFocusSeqRef\.current === turnFocusRequest\.seq/u)
  assert.match(waterfallSrc, /resolveTraceTurnFocusPlan\(/u)
  assert.match(waterfallSrc, /onConsumeTurnFocus\?\.\(turnFocusRequest\.seq\)/u)
  assert.match(waterfallSrc, /data-wf-turn-id=\{entry\.turnId\}/u)
  assert.match(waterfallSrc, /data-wf-inspector-turn-id=\{selectedEntry\.turnId\}/u)

  // File size guardrails stay <= 1000 lines
  assert.ok(turnListSrc.split('\n').length <= 1000, 'src/chat-turn-list.tsx must remain <= 1000 lines')
  assert.ok(actionBarSrc.split('\n').length <= 1000, 'src/message-action-bar.tsx must remain <= 1000 lines')
  assert.ok(waterfallSrc.split('\n').length <= 1000, 'src/trace-waterfall.tsx must remain <= 1000 lines')
})
