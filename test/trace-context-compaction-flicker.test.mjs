import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  },
})

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const { messages } = await import('../src/locales.ts')
const { analyzeSessionTrace } = await import('../src/trace-analytics.ts')
const { TraceContextDetail } = await import('../src/trace-context-detail.tsx')
const { TraceContextInspector } = await import('../src/trace-context-inspector.tsx')
const { buildTraceContextTimeline } = await import('../src/trace-context-model.ts')

const formatMsg = (dict, key, params) => {
  const raw = dict[key] ?? key
  if (!params) return raw
  return raw.replaceAll(/\{([a-zA-Z0-9_]+)\}/gu, (m, name) => Object.hasOwn(params, name) ? String(params[name]) : m)
}
const zhDict = messages(0)
const tZh = (key, params) => formatMsg(zhDict, key, params)
const enDict = messages(1)
const tEn = (key, params) => formatMsg(enDict, key, params)

function makeTool(id, name, text, extra = {}) {
  return {
    id,
    kind: 'tool',
    text,
    ...extra,
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state: extra.state ?? 'completed',
      name,
      exitCode: extra.exitCode ?? 0,
    },
  }
}

function makeSession(turns, overrides = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-ctx-flicker-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/workspace/cordisx',
    title: 'Compaction Flicker & Pagination Copy Test',
    state: 'active',
    ...overrides,
    turns,
  }
}

test('streaming in-progress turn with growing toolCount and lagged usage never flickers inferred compaction', () => {
  const laggedDropSession = makeSession([
    {
      id: 's-1',
      state: 'completed',
      usage: { inputTokens: 220_000, outputTokens: 300, totalTokens: 220_300, contextWindow: 258_400 },
      items: [
        { id: 'su-1', kind: 'user-message', text: 'Inspect files.' },
        { id: 'sa-1', kind: 'assistant-message', text: 'Inspected.' },
      ],
    },
    {
      id: 's-2',
      state: 'in-progress',
      // Lagged low input + multiple streaming tool calls previously triggered directDrop & multiCallDrop.
      usage: { inputTokens: 90_000, outputTokens: 80, totalTokens: 90_080, contextWindow: 258_400 },
      items: [
        { id: 'su-2', kind: 'user-message', text: 'Keep checking.' },
        ...Array.from({ length: 6 }, (_, i) => makeTool(`st-${i}`, 'read_file', `src/live-${i}.ts`)),
      ],
    },
  ])
  const liveTimeline = buildTraceContextTimeline(laggedDropSession, analyzeSessionTrace(laggedDropSession))
  assert.deepEqual(
    liveTimeline.compactionPointIndices,
    [],
    'streaming in-progress turn must never trigger inferred usage-drop compaction',
  )

  const multiToolLiveSession = makeSession([
    {
      id: 'sm-1',
      state: 'completed',
      usage: { inputTokens: 180_000, outputTokens: 300, totalTokens: 180_300, contextWindow: 258_400 },
      items: [
        { id: 'smu-1', kind: 'user-message', text: 'Start.' },
        { id: 'sma-1', kind: 'assistant-message', text: 'Ok.' },
      ],
    },
    {
      id: 'sm-2',
      state: 'in-progress',
      usage: { inputTokens: 205_000, outputTokens: 100, totalTokens: 205_100, contextWindow: 258_400 },
      items: [
        { id: 'smu-2', kind: 'user-message', text: 'Parallel tools.' },
        ...Array.from({ length: 4 }, (_, i) => makeTool(`smt-${i}`, 'exec_command', `ls ${i}`)),
      ],
    },
  ])
  const liveMultiTimeline = buildTraceContextTimeline(
    multiToolLiveSession,
    analyzeSessionTrace(multiToolLiveSession),
  )
  assert.deepEqual(liveMultiTimeline.compactionPointIndices, [])
})

test('completed multi-call turns with parallel tools and unconfirmed trailing drops never false-trigger usage-drop', () => {
  // 1. Completed multi-call turns (callCountEstimate > 1) never trigger multiCallDrop.
  const completedMultiCallSession = makeSession([
    {
      id: 'cm-1',
      state: 'completed',
      usage: { inputTokens: 180_000, outputTokens: 200, totalTokens: 180_200, contextWindow: 258_400 },
      items: [
        { id: 'cmu-1', kind: 'user-message', text: 'Init.' },
        { id: 'cma-1', kind: 'assistant-message', text: 'Ok.' },
      ],
    },
    {
      id: 'cm-2',
      state: 'completed',
      // 210k > 258.4k * 0.75 with 3 tools -> callCountEstimate = 4 -> singleCallInput = 52.5k.
      usage: { inputTokens: 210_000, outputTokens: 300, totalTokens: 210_300, contextWindow: 258_400 },
      items: [
        { id: 'cmu-2', kind: 'user-message', text: 'Read 3 files in parallel.' },
        ...Array.from({ length: 3 }, (_, i) => makeTool(`cmt-2-${i}`, 'read_file', `src/a-${i}.ts`)),
        { id: 'cma-2', kind: 'assistant-message', text: 'Done.' },
      ],
    },
    {
      id: 'cm-3',
      state: 'completed',
      // 220k with 4 tools -> callCountEstimate = 5 -> singleCallInput = 44k.
      usage: { inputTokens: 220_000, outputTokens: 300, totalTokens: 220_300, contextWindow: 258_400 },
      items: [
        { id: 'cmu-3', kind: 'user-message', text: 'Read 4 more files in parallel.' },
        ...Array.from({ length: 4 }, (_, i) => makeTool(`cmt-3-${i}`, 'read_file', `src/b-${i}.ts`)),
        { id: 'cma-3', kind: 'assistant-message', text: 'Done.' },
      ],
    },
  ])
  const completedMultiTimeline = buildTraceContextTimeline(
    completedMultiCallSession,
    analyzeSessionTrace(completedMultiCallSession),
  )
  assert.deepEqual(
    completedMultiTimeline.compactionPointIndices,
    [],
    'completed multi-call turns with parallel tools must never false-trigger usage-drop compaction',
  )

  // 2. Trailing completed turn with a sharp drop and no subsequent confirming turn must NOT infer compaction.
  const unconfirmedTrailingSession = makeSession([
    {
      id: 'u-t-1',
      state: 'completed',
      usage: { inputTokens: 210_000, outputTokens: 200, totalTokens: 210_200, contextWindow: 258_400 },
      items: [
        { id: 'uu-1', kind: 'user-message', text: 'Analyze.' },
        { id: 'ua-1', kind: 'assistant-message', text: 'Ok.' },
      ],
    },
    {
      id: 'u-t-2',
      state: 'completed',
      usage: { inputTokens: 60_000, outputTokens: 150, totalTokens: 60_150, contextWindow: 258_400 },
      items: [
        { id: 'uu-2', kind: 'user-message', text: 'Next.' },
        { id: 'ua-2', kind: 'assistant-message', text: 'Done.' },
      ],
    },
  ])
  const trailingTimeline = buildTraceContextTimeline(
    unconfirmedTrailingSession,
    analyzeSessionTrace(unconfirmedTrailingSession),
  )
  assert.deepEqual(
    trailingTimeline.compactionPointIndices,
    [],
    'must never infer an unconfirmed usage-drop compaction on a trailing turn',
  )

  // 3. Rebound on the confirming turn rejects transient drop (<50% on curr, rebounds >=65% on next).
  const reboundSession = makeSession([
    {
      id: 'rb-1',
      state: 'completed',
      usage: { inputTokens: 220_000, outputTokens: 200, totalTokens: 220_200, contextWindow: 258_400 },
      items: [
        { id: 'rbu-1', kind: 'user-message', text: 'First.' },
        { id: 'rba-1', kind: 'assistant-message', text: 'Ok.' },
      ],
    },
    {
      id: 'rb-2',
      state: 'completed',
      usage: { inputTokens: 90_000, outputTokens: 100, totalTokens: 90_100, contextWindow: 258_400 },
      items: [
        { id: 'rbu-2', kind: 'user-message', text: 'Transient dip.' },
        { id: 'rba-2', kind: 'assistant-message', text: 'Ok.' },
      ],
    },
    {
      id: 'rb-3',
      state: 'completed',
      usage: { inputTokens: 180_000, outputTokens: 100, totalTokens: 180_100, contextWindow: 258_400 },
      items: [
        { id: 'rbu-3', kind: 'user-message', text: 'Back up.' },
        { id: 'rba-3', kind: 'assistant-message', text: 'Ok.' },
      ],
    },
  ])
  const reboundTimeline = buildTraceContextTimeline(reboundSession, analyzeSessionTrace(reboundSession))
  assert.deepEqual(reboundTimeline.compactionPointIndices, [])
})

test('explicit compaction items still reset cleanly even inside an in-progress turn', () => {
  const explicitInProgressSession = makeSession([
    {
      id: 'ex-1',
      state: 'completed',
      usage: { inputTokens: 150_000, outputTokens: 200, totalTokens: 150_200, contextWindow: 258_400 },
      items: [
        { id: 'exu-1', kind: 'user-message', text: 'Work.' },
        makeTool('ext-1', 'read_file', 'src/big.ts\n' + 'x'.repeat(8_000)),
        { id: 'exa-1', kind: 'assistant-message', text: 'Done.' },
      ],
    },
    {
      id: 'ex-2',
      state: 'in-progress',
      items: [
        {
          id: 'ex-cmp',
          kind: 'unknown',
          text: 'Real Codex compaction event.',
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'compaction',
            state: 'completed',
          },
        },
        makeTool('ext-2', 'exec_command', 'git status'),
      ],
    },
  ])
  const explicitTimeline = buildTraceContextTimeline(
    explicitInProgressSession,
    analyzeSessionTrace(explicitInProgressSession),
  )
  assert.equal(explicitTimeline.compactionPointIndices.length, 1)
  const explicitPt = explicitTimeline.points[explicitTimeline.compactionPointIndices[0]]
  assert.equal(explicitPt?.compactionSource, 'explicit')
  assert.equal(explicitTimeline.snapshotAt(explicitPt.index).items.some(i => i.stepId === 'ext-1'), false)
})

test('pure unloaded pagination uses non-compaction wording while real compacted-history keeps compaction wording', () => {
  const systemOnlySources = [
    {
      id: 'src-base',
      category: 'base-instructions',
      label: 'Base instructions',
      byteSize: 20_000,
      estTokens: 5_000,
      content: 'System instructions.',
    },
    {
      id: 'src-tools',
      category: 'tools',
      label: 'Tool definitions',
      byteSize: 32_000,
      estTokens: 8_000,
      content: '[]',
    },
  ]
  const loadedTurns = Array.from({ length: 20 }, (_, i) => ({
    id: `turn-${170 + i}`,
    state: 'completed',
    usage: i === 0
      ? { inputTokens: 165_000, outputTokens: 200, totalTokens: 165_200, contextWindow: 258_400 }
      : { inputTokens: 166_000 + i * 100, outputTokens: 200, totalTokens: 166_200 + i * 100, contextWindow: 258_400 },
    items: [
      { id: `u-${i}`, kind: 'user-message', text: `Turn ${170 + i}` },
      { id: `a-${i}`, kind: 'assistant-message', text: 'Ok.' },
    ],
  }))

  // 1. Pure unloaded pagination (NO compacted-history source): must clearly say pagination, NOT compaction.
  const pureUnloadedSession = makeSession(loadedTurns, {
    hasOlderTurns: true,
    totalTurnCount: 189,
    contextSources: systemOnlySources,
  })
  const pureAnalytics = analyzeSessionTrace(pureUnloadedSession)
  const pureDefaultTimeline = buildTraceContextTimeline(pureUnloadedSession, pureAnalytics)
  const pureDefaultPrior = pureDefaultTimeline.snapshotAt(0).items.find(i => i.id === 'ctx:prior-history')
  assert.ok(pureDefaultPrior)
  assert.equal(pureDefaultPrior.overheadBreakdown?.hasCompactedHistory, false)
  assert.equal(pureDefaultPrior.sourceLabel, 'Earlier History (Not Loaded)')
  assert.equal(pureDefaultPrior.originDetail, 'Showing last 20 of 189 turns; 169 earlier turns not yet loaded')
  assert.doesNotMatch(pureDefaultPrior.sourceLabel, /compact/iu)
  assert.deepEqual(pureDefaultPrior.subSources?.map(s => s.kind), ['unloaded-history'])

  const zhInspectorHtml = renderToStaticMarkup(
    React.createElement(TraceContextInspector, {
      t: tZh,
      session: pureUnloadedSession,
      analytics: pureAnalytics,
      narrow: false,
    }),
  )
  assert.match(zhInspectorHtml, /早期历史（未加载）/u)
  assert.match(zhInspectorHtml, /前端仅加载末尾 20 轮，更早 169 轮的活跃上下文（共 189 轮）/u)
  assert.doesNotMatch(zhInspectorHtml, /未加载历史 \/ 压缩上下文/u)
  assert.doesNotMatch(zhInspectorHtml, /压缩摘要/u)

  const enInspectorHtml = renderToStaticMarkup(
    React.createElement(TraceContextInspector, {
      t: tEn,
      session: pureUnloadedSession,
      analytics: pureAnalytics,
      narrow: false,
    }),
  )
  assert.match(enInspectorHtml, /Earlier History \(Not Loaded\)/u)
  assert.match(enInspectorHtml, /Showing last 20 of 189 turns; 169 earlier turns not yet loaded/u)
  assert.doesNotMatch(enInspectorHtml, /Unloaded \/ compacted history/u)

  const pureDetailHtml = renderToStaticMarkup(
    React.createElement(TraceContextDetail, {
      t: tZh,
      item: pureDefaultPrior,
      snapshot: pureDefaultTimeline.snapshotAt(0),
      onClose: () => {},
    }),
  )
  assert.doesNotMatch(pureDetailHtml, /未加载历史 \/ 压缩上下文/u)
  assert.doesNotMatch(pureDetailHtml, /压缩摘要/u)
  assert.match(pureDetailHtml, /早期历史（未加载）/u)

  // 2. Session WITH real compacted-history source: keeps compaction wording.
  const compactedSession = makeSession(loadedTurns, {
    hasOlderTurns: true,
    totalTurnCount: 189,
    contextSources: [
      ...systemOnlySources,
      {
        id: 'src-compact',
        category: 'compacted-history',
        label: 'Compacted summary',
        byteSize: 24_000,
        estTokens: 6_000,
        content: 'Summary of turns 1-140.',
      },
    ],
  })
  const compactedAnalytics = analyzeSessionTrace(compactedSession)
  const compactedZhHtml = renderToStaticMarkup(
    React.createElement(TraceContextInspector, {
      t: tZh,
      session: compactedSession,
      analytics: compactedAnalytics,
      narrow: false,
    }),
  )
  assert.match(compactedZhHtml, /未加载历史 \/ 压缩上下文/u)
  assert.match(compactedZhHtml, /压缩摘要/u)
  const compactedEnTimeline = buildTraceContextTimeline(compactedSession, compactedAnalytics)
  const compactedPrior = compactedEnTimeline.snapshotAt(0).items.find(i => i.id === 'ctx:prior-history')
  assert.equal(compactedPrior?.overheadBreakdown?.hasCompactedHistory, true)
  assert.equal(compactedPrior?.sourceLabel, 'Unloaded / compacted history')
})
