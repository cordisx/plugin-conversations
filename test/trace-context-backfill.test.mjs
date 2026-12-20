import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  },
})

const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const { messages } = await import('../src/locales.ts')
const { analyzeSessionTrace } = await import('../src/trace-analytics.ts')
const { buildTraceContextTimeline } = await import('../src/trace-context-model.ts')
const {
  hasExplicitCompactionTurn,
  MAX_CONTEXT_BACKFILL_PAGES,
  resolveStableSelectedPointIndex,
  shouldTriggerContextBackfill,
} = await import('../src/use-trace-context-backfill.ts')

const zhDict = messages(0)
const enDict = messages(1)

function makeTurn(index, opts = {}) {
  const items = [
    { id: `u-${index}`, kind: 'user-message', text: `User turn ${index}` },
  ]
  if (opts.withCompaction) {
    items.push({
      id: `cmp-${index}`,
      kind: 'unknown',
      text: `Real compaction summary at turn ${index}`,
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'compaction',
        state: 'completed',
      },
    })
  }
  if (opts.withTool) {
    items.push({
      id: `t-${index}`,
      kind: 'tool',
      text: `read_file src/file-${index}.ts\nOutput:\ncontent ${index}`,
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'completed',
        name: 'read_file',
        exitCode: 0,
      },
    })
  }
  items.push({ id: `a-${index}`, kind: 'assistant-message', text: `Assistant turn ${index}` })
  return {
    id: `turn-${index}`,
    state: 'completed',
    ...(opts.usage ? { usage: opts.usage } : {}),
    items,
  }
}

function makeSession(turns, overrides = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-ctx-backfill-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Context Backfill Test',
    state: 'active',
    ...overrides,
    turns,
  }
}

test('hasExplicitCompactionTurn detects real compaction items accurately', () => {
  assert.equal(hasExplicitCompactionTurn(undefined), false)
  assert.equal(hasExplicitCompactionTurn(makeSession([makeTurn(1), makeTurn(2)])), false)
  assert.equal(
    hasExplicitCompactionTurn(makeSession([makeTurn(1, { withCompaction: true }), makeTurn(2)])),
    true,
  )
})

test('shouldTriggerContextBackfill obeys compaction, pagination, cap, stall, and in-flight guards', () => {
  const base = {
    enabled: true,
    hasOlderTurns: true,
    loadingOlderTurns: false,
    hasLoadFn: true,
    hasCompaction: false,
    pagesRequested: 0,
    stalled: false,
    inFlight: false,
  }
  assert.equal(shouldTriggerContextBackfill(base), true)
  assert.equal(shouldTriggerContextBackfill({ ...base, pagesRequested: MAX_CONTEXT_BACKFILL_PAGES - 1 }), true)
  assert.equal(shouldTriggerContextBackfill({ ...base, pagesRequested: MAX_CONTEXT_BACKFILL_PAGES }), false)
  assert.equal(shouldTriggerContextBackfill({ ...base, hasCompaction: true }), false)
  assert.equal(shouldTriggerContextBackfill({ ...base, hasOlderTurns: false }), false)
  assert.equal(shouldTriggerContextBackfill({ ...base, loadingOlderTurns: true }), false)
  assert.equal(shouldTriggerContextBackfill({ ...base, hasLoadFn: false }), false)
  assert.equal(shouldTriggerContextBackfill({ ...base, stalled: true }), false)
  assert.equal(shouldTriggerContextBackfill({ ...base, inFlight: true }), false)
  assert.equal(shouldTriggerContextBackfill({ ...base, enabled: false }), false)
  assert.equal(MAX_CONTEXT_BACKFILL_PAGES, 6)
})

test('resolveStableSelectedPointIndex keeps playhead pinned to latest or exact pointId when older turns prepend', () => {
  const ptsBefore = [
    { id: 'pt:turn-10:u-10' },
    { id: 'pt:turn-10:a-10' },
    { id: 'pt:turn-11:u-11' },
    { id: 'pt:turn-11:a-11' },
  ]
  const ptsAfterPrepend = [
    { id: 'pt:turn-8:u-8' },
    { id: 'pt:turn-8:a-8' },
    { id: 'pt:turn-9:u-9' },
    { id: 'pt:turn-9:a-9' },
    ...ptsBefore,
  ]

  // Case 1: User was at latest -> stays pinned to new maxIndex (7)
  assert.equal(
    resolveStableSelectedPointIndex({
      points: ptsAfterPrepend,
      anchor: { pointId: 'pt:turn-11:a-11', isAtLatest: true },
      fallbackIndex: 3,
    }),
    7,
  )

  // Case 2: User was inspecting a specific historical point -> stays on that exact pointId (now index 5)
  assert.equal(
    resolveStableSelectedPointIndex({
      points: ptsAfterPrepend,
      anchor: { pointId: 'pt:turn-10:a-10', isAtLatest: false },
      fallbackIndex: 1,
    }),
    5,
  )
})

test('loading back to last real compaction evicts Earlier History (Not Loaded) from active latest snapshot', () => {
  const systemSources = [
    {
      id: 'src-base',
      category: 'base-instructions',
      label: 'Base prompt',
      byteSize: 16_000,
      estTokens: 4_000,
      content: 'Base instructions.',
    },
    {
      id: 'src-tools',
      category: 'tools',
      label: 'Tool definitions',
      byteSize: 24_000,
      estTokens: 6_000,
      content: '[]',
    },
  ]

  // Before backfill: only tail turns 15..16 (no compaction loaded yet) -> Earlier History (Not Loaded) appears.
  const tailOnly = makeSession(
    [
      makeTurn(15, {
        withTool: true,
        usage: { inputTokens: 120_000, outputTokens: 300, totalTokens: 120_300, contextWindow: 258_400 },
      }),
      makeTurn(16, { withTool: true }),
    ],
    { hasOlderTurns: true, totalTurnCount: 16, contextSources: systemSources },
  )
  const tailTimeline = buildTraceContextTimeline(tailOnly, analyzeSessionTrace(tailOnly))
  const tailLatest = tailTimeline.snapshotAt(tailTimeline.points.length - 1)
  assert.equal(tailLatest.items.some(i => i.id === 'ctx:prior-history'), true)

  // After backfill: older turns 13..14 loaded where turn 14 contains the real compaction item.
  const backfilled = makeSession(
    [
      makeTurn(13, {
        withTool: true,
        usage: { inputTokens: 210_000, outputTokens: 300, totalTokens: 210_300, contextWindow: 258_400 },
      }),
      makeTurn(14, { withCompaction: true, withTool: true }),
      makeTurn(15, { withTool: true }),
      makeTurn(16, { withTool: true }),
    ],
    { hasOlderTurns: true, totalTurnCount: 16, contextSources: systemSources },
  )
  assert.equal(hasExplicitCompactionTurn(backfilled), true)

  const backfilledTimeline = buildTraceContextTimeline(backfilled, analyzeSessionTrace(backfilled))
  const latest = backfilledTimeline.snapshotAt(backfilledTimeline.points.length - 1)

  // Pre-compaction unloaded placeholder & turn 13 must be completely evicted!
  assert.equal(latest.items.some(i => i.id === 'ctx:prior-history'), false)
  assert.equal(latest.items.some(i => i.turnId === 'turn-13'), false)

  // Latest active snapshot has ONLY real system instructions + real compaction summary + real post-compaction items.
  assert.equal(latest.items.some(i => i.id === 'ctx:system-overhead' && i.tokenAttribution === 'parsed'), true)
  assert.equal(latest.items.some(i => i.stepId === 'cmp-14' && i.category === 'compaction'), true)
  assert.equal(latest.items.some(i => i.stepId === 't-14'), true)
  assert.equal(latest.items.some(i => i.stepId === 't-15'), true)
  assert.equal(latest.items.some(i => i.stepId === 't-16'), true)
})

test('backfill wiring and locale strings stay connected across chat panes, trace panel, and context inspector', async () => {
  assert.equal(zhDict['trace.context.backfill.loading'], '正在补齐活跃上下文…')
  assert.equal(enDict['trace.context.backfill.loading'], 'Loading active context…')

  const [chatPane, guestPane, usePanel, panel, inspector, css] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/guest-chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-trace-panel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-analytics-panel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-context-inspector.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-context-backfill.css', import.meta.url), 'utf8'),
  ])

  for (const [name, src] of [['chat-pane.tsx', chatPane], ['guest-chat-pane.tsx', guestPane]]) {
    assert.match(src, /hasOlderTurns:\s*history\.hasOlderTurns/u, `${name} must pass hasOlderTurns`)
    assert.match(src, /loadingOlderTurns:\s*history\.loadingOlder/u, `${name} must pass loadingOlderTurns`)
    assert.match(src, /onLoadOlderTurns:\s*history\.loadOlderTurns/u, `${name} must pass onLoadOlderTurns`)
  }
  assert.match(usePanel, /hasOlderTurns=\{hasOlderTurns\}/u)
  assert.match(panel, /onLoadOlderTurns=\{onLoadOlderTurns\}/u)
  assert.match(inspector, /useTraceContextBackfill\(/u)
  assert.match(inspector, /data-ctx-backfill-status='true'/u)
  assert.ok(inspector.split('\n').length <= 1000, 'trace-context-inspector.tsx must stay <= 1000 lines')
  assert.match(css, /prefers-reduced-motion:\s*reduce/u)
})
