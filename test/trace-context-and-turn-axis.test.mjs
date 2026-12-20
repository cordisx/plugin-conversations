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

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const { messages } = await import('../src/locales.ts')
const { analyzeSessionTrace } = await import('../src/trace-analytics.ts')
const {
  INITIAL_CONTENT_PREVIEW_CHARS,
  INITIAL_SUBSOURCE_PREVIEW_CHARS,
  resolveExpandableTextView,
  TraceContextDetail,
} = await import('../src/trace-context-detail.tsx')
const { TraceContextInspector } = await import('../src/trace-context-inspector.tsx')
const {
  buildTraceContextTimeline,
  filterAndSortContextItems,
  findContextPointForTurn,
  readSessionContextSources,
  resolveChartBarIndexForPoint,
  resolvePointBarCenterPct,
} = await import('../src/trace-context-model.ts')
const {
  compactContextSourcesForStorage,
  pickPreservedContextSources,
} = await import('../src/trace-context-sources.ts')
const {
  readCachedSessionProjection,
  resetConversationSwrCacheForTests,
  writeCachedSessionProjection,
} = await import('../src/session-cache.ts')
const { readTaskPaginated } = await import('../src/native-session-metadata.ts')
const {
  formatOneDecimal,
  resolveTraceOverviewDashboardModel,
  roundOneDecimal,
} = await import('../src/trace-overview-dashboard-data.ts')
const {
  buildTraceWaterfall,
  computeTurnAxisRulerTicks,
  FULL_WATERFALL_RANGE,
  resolveWaterfallBarPosition,
} = await import('../src/trace-waterfall-model.ts')

const zhDict = messages(0)
const tZh = key => zhDict[key] ?? key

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
    ref: { providerId: 'openai', remoteSessionId: 'sess-ctx-axis-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/workspace/cordisx',
    title: 'Trace Context & Turn Axis Test',
    state: 'active',
    ...overrides,
    turns,
  }
}

test('avgToolsPerTurn rounds to at most 1 decimal place (258 / 11 -> 23.5) and drops trailing .0', () => {
  assert.equal(roundOneDecimal(23.454545454545453), 23.5)
  assert.equal(formatOneDecimal(23.454545454545453), '23.5')
  assert.equal(formatOneDecimal(2.0), '2')
  assert.equal(formatOneDecimal(0), '0')

  // 11 turns with 258 total tool calls (23.454545454545453 tools/turn)
  const turns = Array.from({ length: 11 }, (_, idx) => {
    const count = idx < 5 ? 24 : 23 // 5*24 + 6*23 = 120 + 138 = 258
    const items = [
      { id: `u-${idx}`, kind: 'user-message', text: `Turn ${idx + 1}` },
      ...Array.from({ length: count }, (__, k) => makeTool(`t-${idx}-${k}`, 'read_file', `src/f${k}.ts`)),
      { id: `a-${idx}`, kind: 'assistant-message', text: 'Done.' },
    ]
    return { id: `turn-${idx + 1}`, state: 'completed', items }
  })

  const analytics = analyzeSessionTrace(makeSession(turns))
  assert.equal(analytics.rankings.avgToolsPerTurn, 23.5)

  const dashboard = resolveTraceOverviewDashboardModel(analytics)
  assert.equal(dashboard.avgToolsPerTurn, 23.5)

  // Even when an external payload passes an unrounded float, dashboard normalizes to 1 decimal place.
  const externalRaw = {
    ...analytics,
    rankings: {
      ...analytics.rankings,
      avgToolsPerTurn: 23.454545454545453,
    },
  }
  const externalDash = resolveTraceOverviewDashboardModel(externalRaw)
  assert.equal(externalDash.avgToolsPerTurn, 23.5)
})

test('multi-call turn cumulative usage (5.74M > 258k window) separates peakTurnTokens from active peakContextTokens', () => {
  const heavyToolOutput = 'const line = "payload data";\n'.repeat(300)
  const session = makeSession([
    {
      id: 'turn-1',
      state: 'completed',
      usage: {
        inputTokens: 18_000,
        outputTokens: 1_200,
        totalTokens: 19_200,
        contextWindow: 258_000,
      },
      items: [
        { id: 'u-1', kind: 'user-message', text: 'Audit the repository.' },
        { id: 'a-1', kind: 'assistant-message', text: 'Starting audit.' },
      ],
    },
    {
      id: 'turn-6',
      state: 'completed',
      // Simulates 30 sequential tool calls inside one turn whose cumulative billed total is 5.74M (> 258k).
      usage: {
        inputTokens: 5_620_000,
        outputTokens: 120_000,
        cachedInputTokens: 4_800_000,
        totalTokens: 5_740_000,
        contextWindow: 258_000,
      },
      items: [
        { id: 'u-6', kind: 'user-message', text: 'Inspect all 30 modules and fix every issue.' },
        ...Array.from(
          { length: 30 },
          (_, i) => makeTool(`t-6-${i}`, 'read_file', `src/mod-${i}.ts\n${heavyToolOutput}`),
        ),
        { id: 'a-6', kind: 'assistant-message', text: 'Fixed all 30 modules.' },
      ],
    },
  ])

  const analytics = analyzeSessionTrace(session)
  assert.equal(analytics.tokens.peakTurnTokens, 5_740_000)
  assert.equal(analytics.tokens.contextWindow, 258_000)
  assert.ok(analytics.tokens.peakContextTokens !== undefined)
  assert.ok(
    analytics.tokens.peakContextTokens <= 258_000,
    `peakContextTokens (${analytics.tokens.peakContextTokens}) must not exceed contextWindow (258000)`,
  )
  assert.equal(analytics.tokens.peakContextSource, 'estimated')
  assert.ok(
    analytics.tokens.contextWindowRatio !== undefined
      && analytics.tokens.contextWindowRatio > 0.4
      && analytics.tokens.contextWindowRatio < 1,
    `expected realistic utilization ratio, got ${analytics.tokens.contextWindowRatio}`,
  )

  const dashboard = resolveTraceOverviewDashboardModel(analytics)
  assert.equal(dashboard.tokens.peakTurnTokens, 5_740_000)
  assert.equal(dashboard.tokens.peakContextTokens, analytics.tokens.peakContextTokens)
  assert.equal(dashboard.tokens.peakContextSource, 'estimated')
  assert.equal(dashboard.tokens.peakContextTurnNumber, 2)
})

test('per-turn normalized timeline makes a 30s turn inside a 10-hour session span 0%..100% of its own duration', () => {
  const t1 = Date.parse('2026-12-10T08:00:00.000Z')
  const t2 = t1 + 10 * 3_600_000 // 10 hours later
  const session = makeSession([
    {
      id: 'turn-1',
      state: 'completed',
      startedAt: new Date(t1).toISOString(),
      completedAt: new Date(t1 + 30_000).toISOString(),
      items: [
        {
          id: 'u-1',
          kind: 'user-message',
          text: 'Run analysis',
          startedAt: new Date(t1).toISOString(),
          completedAt: new Date(t1 + 1_500).toISOString(),
        },
        {
          id: 'r-1',
          kind: 'reasoning',
          text: 'Thinking about the problem',
          startedAt: new Date(t1 + 1_500).toISOString(),
          completedAt: new Date(t1 + 7_500).toISOString(), // 6s (20%)
        },
        makeTool('tool-1', 'exec_command', 'npm test', {
          startedAt: new Date(t1 + 7_500).toISOString(),
          completedAt: new Date(t1 + 22_500).toISOString(), // 15s (50%)
        }),
        {
          id: 'a-1',
          kind: 'assistant-message',
          text: 'Tests passed.',
          startedAt: new Date(t1 + 22_500).toISOString(),
          completedAt: new Date(t1 + 30_000).toISOString(), // 7.5s (25%)
        },
      ],
    },
    {
      id: 'turn-2',
      state: 'completed',
      startedAt: new Date(t2).toISOString(),
      completedAt: new Date(t2 + 10_000).toISOString(),
      items: [
        {
          id: 'u-2',
          kind: 'user-message',
          text: 'Wrap up',
          startedAt: new Date(t2).toISOString(),
          completedAt: new Date(t2 + 2_000).toISOString(),
        },
        {
          id: 'a-2',
          kind: 'assistant-message',
          text: 'All done.',
          startedAt: new Date(t2 + 2_000).toISOString(),
          completedAt: new Date(t2 + 10_000).toISOString(),
        },
      ],
    },
  ])

  const wf = buildTraceWaterfall(session)
  assert.equal(wf.hasRealTiming, true)
  assert.equal(wf.turnSpans.length, 2)
  assert.equal(wf.turnSpans[0]?.durationMs, 30_000)
  assert.equal(wf.turnSpans[1]?.durationMs, 10_000)

  const turn1Entries = wf.entries.filter(e => e.turnId === 'turn-1')
  assert.equal(turn1Entries.length, 4)

  // Session mode squishes Turn 1's 15s tool into a tiny sliver (< 2.5% of 10 hours).
  const toolSessionPos = resolveWaterfallBarPosition(turn1Entries[2], FULL_WATERFALL_RANGE, 'session')
  assert.ok(toolSessionPos.widthPct <= 2.5, `expected tiny session sliver, got ${toolSessionPos.widthPct}%`)

  // Per-turn mode normalizes Turn 1 cleanly across 0%..100% of its own 30s duration!
  const userTurnPos = resolveWaterfallBarPosition(turn1Entries[0], FULL_WATERFALL_RANGE, 'turn')
  const reasonTurnPos = resolveWaterfallBarPosition(turn1Entries[1], FULL_WATERFALL_RANGE, 'turn')
  const toolTurnPos = resolveWaterfallBarPosition(turn1Entries[2], FULL_WATERFALL_RANGE, 'turn')
  const assistantTurnPos = resolveWaterfallBarPosition(turn1Entries[3], FULL_WATERFALL_RANGE, 'turn')

  assert.equal(userTurnPos.leftPct, 0)
  assert.equal(userTurnPos.widthPct, 5)
  assert.equal(reasonTurnPos.leftPct, 5)
  assert.equal(reasonTurnPos.widthPct, 20)
  assert.equal(toolTurnPos.leftPct, 25)
  assert.equal(toolTurnPos.widthPct, 50)
  assert.equal(assistantTurnPos.leftPct, 75)
  assert.equal(assistantTurnPos.widthPct, 25)
  assert.equal(assistantTurnPos.leftPct + assistantTurnPos.widthPct, 100)

  // Multi-turn ruler shows percentage; single-turn filtered view shows exact turn duration ticks.
  assert.deepEqual(computeTurnAxisRulerTicks(wf.entries, wf.turnSpans), ['0%', '25%', '50%', '75%', '100%'])
  assert.deepEqual(computeTurnAxisRulerTicks(turn1Entries, wf.turnSpans), ['0ms', '7.5s', '15s', '23s', '30s'])
})

test('context timeline scrubber tracks loaded items, origin attribution, compaction reset, and peak-turn jump', () => {
  const t0 = Date.parse('2026-12-10T10:00:00.000Z')
  const bigFileContent = 'export const value = "context payload chunk";\n'.repeat(160)
  const session = makeSession([
    {
      id: 'turn-1',
      state: 'completed',
      usage: {
        inputTokens: 12_000,
        outputTokens: 600,
        totalTokens: 12_600,
        contextWindow: 200_000,
      },
      items: [
        {
          id: 'u-1',
          kind: 'user-message',
          text: 'Read src/trace-analytics.ts and explain token counting.',
          startedAt: new Date(t0).toISOString(),
          attachmentSummary: { images: 2 },
        },
        makeTool('t-1', 'read_file', `path: src/trace-analytics.ts\nOutput:\n${bigFileContent}`, {
          startedAt: new Date(t0 + 1_000).toISOString(),
          completedAt: new Date(t0 + 1_400).toISOString(),
        }),
        {
          id: 'a-1',
          kind: 'assistant-message',
          text: 'Token counting combines measured usage with CJK-aware estimates.',
          startedAt: new Date(t0 + 2_000).toISOString(),
        },
      ],
    },
    {
      id: 'turn-2',
      state: 'completed',
      items: [
        {
          id: 'u-2',
          kind: 'user-message',
          text: 'Now compact the history and check status.',
          startedAt: new Date(t0 + 60_000).toISOString(),
        },
        {
          id: 'cmp-2',
          kind: 'unknown',
          text: 'Summary: Turn 1 reviewed src/trace-analytics.ts.',
          startedAt: new Date(t0 + 61_000).toISOString(),
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'compaction',
            state: 'completed',
          },
        },
        makeTool('t-2', 'exec_command', 'command: git status\nOutput:\nOn branch main', {
          startedAt: new Date(t0 + 62_000).toISOString(),
        }),
        {
          id: 'a-2',
          kind: 'assistant-message',
          text: 'Workspace is clean.',
          startedAt: new Date(t0 + 63_000).toISOString(),
        },
      ],
    },
  ])

  const analytics = analyzeSessionTrace(session)
  const timeline = buildTraceContextTimeline(session, analytics)

  assert.equal(timeline.points.length, 7)
  assert.equal(timeline.contextWindow, 200_000)
  assert.deepEqual(timeline.compactionPointIndices, [4])

  // Before compaction (index 3 = Turn 2 user message): system overhead + Turn 1 items + Turn 2 user message are active!
  const beforeCompact = timeline.snapshotAt(3)
  assert.ok(beforeCompact.systemOverheadTokens > 5_000, 'should attribute Turn 1 measured input overhead to system')
  assert.ok(beforeCompact.items.some(i => i.category === 'system'))
  const readFileItem = beforeCompact.items.find(i => i.toolName === 'read_file')
  assert.ok(readFileItem, 'read_file tool chunk must be present before compaction')
  assert.equal(readFileItem.originDetail, 'src/trace-analytics.ts')
  assert.ok(readFileItem.tokens > 500)
  const user1 = beforeCompact.items.find(i => i.stepId === 'u-1')
  assert.match(user1?.originDetail ?? '', /×2/u)

  // At compaction (index 4): earlier conversation chunks evicted, system overhead retained, compaction summary added!
  const atCompact = timeline.snapshotAt(4)
  assert.equal(atCompact.point.isCompaction, true)
  assert.ok(atCompact.point.deltaTokens < 0, 'compaction must show negative deltaTokens')
  assert.equal(atCompact.lastCompactionTurnNumber, 2)
  assert.ok(atCompact.items.some(i => i.category === 'system'), 'system prompt remains loaded after compaction')
  assert.ok(atCompact.items.some(i => i.category === 'compaction'), 'compaction summary must be loaded')
  assert.equal(
    atCompact.items.some(i => i.stepId === 't-1'),
    false,
    'pre-compaction read_file chunk must be evicted after compaction',
  )
  assert.ok(atCompact.activeTokens < beforeCompact.activeTokens)

  // Peak context occurred right before compaction (index 3)!
  assert.equal(timeline.peakPointIndex, 3)
  assert.equal(findContextPointForTurn(timeline, 'turn-1'), 2)
  assert.equal(findContextPointForTurn(timeline, 'turn-2'), 3)

  // Filtering & sorting on active items
  const onlyTools = filterAndSortContextItems(beforeCompact.items, { category: 'tool', sortBy: 'tokens-desc' })
  assert.equal(onlyTools.length, 1)
  assert.equal(onlyTools[0]?.toolName, 'read_file')

  const byChronological = filterAndSortContextItems(beforeCompact.items, { category: 'all', sortBy: 'order-asc' })
  assert.equal(byChronological[0]?.category, 'system')
  assert.equal(byChronological[byChronological.length - 1]?.stepId, 'u-2')

  const searched = filterAndSortContextItems(beforeCompact.items, {
    category: 'all',
    query: 'trace-analytics.ts',
    sortBy: 'tokens-desc',
  })
  assert.ok(searched.some(i => i.stepId === 't-1'))

  // SSR render smoke check of TraceContextInspector
  const html = renderToStaticMarkup(
    React.createElement(TraceContextInspector, {
      t: tZh,
      session,
      analytics,
      narrow: false,
    }),
  )
  assert.match(html, /data-ctx-inspector="true"/u)
  assert.match(html, /data-ctx-sticky-timeline="true"/u)
  assert.match(html, /data-ctx-scrubber="true"/u)
  assert.match(html, /role="slider"/u)
  assert.match(html, /data-ctx-jump-peak="true"/u)
  assert.match(html, /data-ctx-jump-compaction="true"/u)
  assert.match(html, /data-ctx-compaction-marker="true"/u)
  assert.match(html, /data-ctx-items-toolbar="true"/u)
  assert.doesNotMatch(html, /type="range"/u, 'ugly native <input type="range"> must be removed')
  assert.doesNotMatch(html, /cx-ctx-point-readout/u, 'static readout subcard must be removed')
  assert.doesNotMatch(html, /cx-ctx-item-payload/u, 'inline payload expansion must be replaced by right detail panel')
  assert.match(html, /git status/u)
})

test('usage-drop compaction fallback detects Codex compactions when backend strips explicit markers, with zero parallel-tool false positives', () => {
  // 1. Real Codex tail pattern: Turn 1 (240k) -> Turn 2 (244.9k) -> Turn 3 compacts to 55.6k -> Turn 4 (55.9k)
  const compactedTailSession = makeSession([
    {
      id: 'turn-115',
      state: 'completed',
      usage: { inputTokens: 240_000, outputTokens: 200, totalTokens: 240_200, contextWindow: 258_400 },
      items: [
        { id: 'u-115', kind: 'user-message', text: 'Continue auditing the build pipeline.' },
        { id: 'a-115', kind: 'assistant-message', text: 'Checked stage 1.' },
      ],
    },
    {
      id: 'turn-116',
      state: 'completed',
      usage: { inputTokens: 244_896, outputTokens: 93, totalTokens: 244_989, contextWindow: 258_400 },
      items: [
        { id: 'u-116', kind: 'user-message', text: 'Inspect stage 2 logs.' },
        { id: 'a-116', kind: 'assistant-message', text: 'Stage 2 looks clean.' },
      ],
    },
    {
      id: 'turn-117',
      state: 'completed',
      usage: { inputTokens: 55_627, outputTokens: 68, totalTokens: 55_695, contextWindow: 258_400 },
      items: [
        makeTool('t-117', 'exec_command', 'git status\nOutput:\nclean'),
        { id: 'a-117', kind: 'assistant-message', text: 'Compacted and resumed.' },
      ],
    },
    {
      id: 'turn-118',
      state: 'completed',
      usage: { inputTokens: 55_865, outputTokens: 110, totalTokens: 55_975, contextWindow: 258_400 },
      items: [
        { id: 'u-118', kind: 'user-message', text: 'Proceed.' },
        { id: 'a-118', kind: 'assistant-message', text: 'Done.' },
      ],
    },
  ])

  const analytics = analyzeSessionTrace(compactedTailSession)
  const timeline = buildTraceContextTimeline(compactedTailSession, analytics)
  assert.equal(timeline.compactionPointIndices.length, 1, 'should detect the sharp compaction drop at turn 117')
  const compactPt = timeline.points[timeline.compactionPointIndices[0]]
  assert.equal(compactPt?.turnNumber, 3)
  assert.equal(compactPt?.compactionSource, 'usage-drop')
  assert.ok((compactPt?.deltaTokens ?? 0) < -50_000, 'compaction delta must reflect sharp token drop')
  assert.ok((compactPt?.preCompactionTokens ?? 0) > compactPt.activeTokens)

  const systemChunk = timeline.snapshotAt(0).items.find(i => i.isMeasuredOverhead)
  assert.ok(systemChunk?.overheadBreakdown, 'system overhead item should carry derivation breakdown')
  assert.ok(systemChunk.overheadBreakdown.measuredInputTokens > 100_000)

  // 2. Parallel tool calls (10 tools in 2 LLM calls = 220k total, followed by 1-call 115k turn) -> 0 false positives!
  const parallelToolsSession = makeSession([
    {
      id: 'p-1',
      state: 'completed',
      usage: { inputTokens: 100_000, outputTokens: 400, totalTokens: 100_400, contextWindow: 258_400 },
      items: [
        { id: 'pu-1', kind: 'user-message', text: 'Start.' },
        { id: 'pa-1', kind: 'assistant-message', text: 'Ready.' },
      ],
    },
    {
      id: 'p-2',
      state: 'completed',
      usage: { inputTokens: 220_000, outputTokens: 800, totalTokens: 220_800, contextWindow: 258_400 },
      items: [
        { id: 'pu-2', kind: 'user-message', text: 'Read 10 files in parallel.' },
        ...Array.from({ length: 10 }, (_, i) => makeTool(`pt-${i}`, 'read_file', `src/f-${i}.ts`)),
        { id: 'pa-2', kind: 'assistant-message', text: 'Read all 10.' },
      ],
    },
    {
      id: 'p-3',
      state: 'completed',
      usage: { inputTokens: 115_000, outputTokens: 500, totalTokens: 115_500, contextWindow: 258_400 },
      items: [
        { id: 'pu-3', kind: 'user-message', text: 'Summarize.' },
        { id: 'pa-3', kind: 'assistant-message', text: 'Summary complete.' },
      ],
    },
  ])

  const parallelTimeline = buildTraceContextTimeline(parallelToolsSession, analyzeSessionTrace(parallelToolsSession))
  assert.deepEqual(
    parallelTimeline.compactionPointIndices,
    [],
    'must not falsely infer compaction after parallel tool call batching',
  )
})

test('CSS and UI wiring contracts for Context tab and per-turn waterfall axis', async () => {
  const [panelSrc, wfSrc, ctxCss, detailCss, axisCss] = await Promise.all([
    readFile(new URL('../src/trace-analytics-panel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-context-inspector.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-context-detail.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall-turn-axis.css', import.meta.url), 'utf8'),
  ])

  assert.match(panelSrc, /data-trace-tab='context'/u)
  assert.match(panelSrc, /<TraceContextInspector\b/u)
  assert.match(panelSrc, /onInspectContextAtTurn=\{handleInspectContextAtTurn\}/u)
  assert.match(wfSrc, /useState<WaterfallAxisMode>\('turn'\)/u)
  assert.match(wfSrc, /data-wf-axis-mode='turn'/u)
  assert.match(wfSrc, /data-wf-axis-mode='session'/u)
  assert.match(ctxCss, /\.cx-ctx-timeline-strip\s*\{[^}]*position:\s*sticky;\s*top:\s*0;/su)
  assert.match(ctxCss, /\.cx-ctx-items-toolbar\s*\{[^}]*flex-wrap:\s*nowrap;/su)
  assert.match(ctxCss, /\.cx-ctx-search-wrap\s*\{[^}]*flex:\s*1 1 140px;\s*min-width:\s*110px;\s*max-width:\s*220px;/su)

  for (
    const [name, css] of [
      ['trace-context-inspector.css', ctxCss],
      ['trace-context-detail.css', detailCss],
      ['trace-waterfall-turn-axis.css', axisCss],
    ]
  ) {
    assert.doesNotMatch(css, /!important/u, `${name} must not use !important`)
    assert.match(css, /:focus-visible/u, `${name} must style focus-visible`)
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/u, `${name} must support reduced motion`)
  }
})

test('contextSources parsing separates real system instructions/rules/tools from unloaded & compacted prior history', async () => {
  const t0 = Date.parse('2026-12-12T09:00:00.000Z')
  const toolNames = [
    'read_file',
    'edit_file',
    'write_file',
    'exec_command',
    'search_web',
    'grep_search',
    'list_dir',
    'find_by_name',
    'run_tests',
    'git_diff',
    'git_status',
    'open_url',
  ]
  const contextSources = [
    {
      id: 'src-base',
      category: 'base-instructions',
      label: '基础系统提示',
      detail: 'Codex system prompt',
      byteSize: 22_000,
      estTokens: 5_800,
      content: 'You are a careful coding assistant.',
    },
    {
      id: 'src-agents',
      category: 'agents-md',
      label: 'AGENTS.md',
      detail: '/workspace/cordisx/AGENTS.md',
      byteSize: 14_000,
      estTokens: 3_700,
      content: '# Repository Guide\nFollow CSS ownership rules.',
    },
    {
      id: 'src-dev',
      category: 'developer-instructions',
      label: '开发与权限指令',
      detail: 'sandbox: workspace-write',
      byteSize: 3_800,
      estTokens: 1_000,
      content: 'Approval policy: never',
    },
    {
      id: 'src-skills',
      category: 'skills',
      label: '已启用技能',
      count: 3,
      itemNames: ['cordisx', 'cordisx-docs', 'cordisx-qa'],
      byteSize: 11_400,
      estTokens: 3_000,
      content: 'Skill catalog descriptions…',
    },
    {
      id: 'src-tools',
      category: 'tools',
      label: '工具定义',
      count: toolNames.length,
      itemNames: toolNames,
      byteSize: 34_200,
      estTokens: 9_000,
      content: JSON.stringify(toolNames),
    },
    {
      id: 'src-env',
      category: 'environment',
      label: '工作区环境',
      detail: 'cwd=/workspace/cordisx',
      byteSize: 1_900,
      estTokens: 500,
      content: 'OS: macOS\nShell: zsh',
    },
    {
      id: 'src-compact',
      category: 'compacted-history',
      label: '早期压缩摘要',
      detail: 'Turns #1-#30 compacted',
      byteSize: 28_000,
      estTokens: 7_500,
      content: 'Previous turns refactored trace inspector.',
    },
  ]

  // 1. Session with contextSources + paginated tail (hasOlderTurns: true, totalTurnCount: 60)
  const paginatedSession = makeSession(
    [
      {
        id: 'turn-59',
        state: 'completed',
        usage: { inputTokens: 150_000, outputTokens: 800, totalTokens: 150_800, contextWindow: 258_400 },
        items: [
          {
            id: 'u-59',
            kind: 'user-message',
            text: 'Polish context detail tabs.',
            startedAt: new Date(t0).toISOString(),
          },
          makeTool(
            't-59',
            'read_file',
            'path: src/trace-context-detail.tsx\nOutput:\nexport function TraceContextDetail() {}',
            {
              startedAt: new Date(t0 + 1_000).toISOString(),
            },
          ),
          { id: 'a-59', kind: 'assistant-message', text: 'Done.', startedAt: new Date(t0 + 2_000).toISOString() },
        ],
      },
      {
        id: 'turn-60',
        state: 'completed',
        items: [
          {
            id: 'cmp-60',
            kind: 'unknown',
            text: 'Fresh compaction summary.',
            startedAt: new Date(t0 + 10_000).toISOString(),
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'compaction',
              state: 'completed',
            },
          },
          {
            id: 'a-60',
            kind: 'assistant-message',
            text: 'Compacted cleanly.',
            startedAt: new Date(t0 + 11_000).toISOString(),
          },
        ],
      },
    ],
    {
      hasOlderTurns: true,
      totalTurnCount: 60,
      contextSources,
    },
  )

  const parsed = readSessionContextSources(paginatedSession)
  assert.equal(parsed.length, 7)

  const timeline = buildTraceContextTimeline(paginatedSession, analyzeSessionTrace(paginatedSession))
  const preCompact = timeline.snapshotAt(2)
  const sysItem = preCompact.items.find(i => i.id === 'ctx:system-overhead')
  const priorItem = preCompact.items.find(i => i.id === 'ctx:prior-history')
  const toolItem = preCompact.items.find(i => i.stepId === 't-59')

  assert.ok(sysItem, 'real system item must exist')
  assert.ok(priorItem, 'prior/compacted history item must be separated from system prompt')
  assert.equal(
    sysItem.tokens,
    23_000,
    'system prompt must only hold real parsed system sources, never 129k unloaded history',
  )
  assert.equal(sysItem.tokenAttribution, 'parsed')
  assert.equal(sysItem.subSources?.length, 6)
  assert.deepEqual(
    sysItem.subSources?.map(s => s.kind),
    ['base-instructions', 'agents-md', 'developer-instructions', 'skills', 'tools', 'environment'],
  )
  assert.equal(sysItem.subSources?.find(s => s.kind === 'tools')?.itemNames?.length, 12)

  assert.equal(priorItem.category, 'compaction')
  assert.ok(priorItem.tokens > 120_000, `prior history should capture remaining delta, got ${priorItem.tokens}`)
  assert.deepEqual(priorItem.subSources?.map(s => s.kind), ['compacted-history', 'unloaded-history'])
  assert.equal(priorItem.overheadBreakdown?.hasUnloadedHistory, true)
  assert.equal(priorItem.overheadBreakdown?.unloadedOlderTurnCount, 58)

  // Search matches sub-source labels and tool itemNames
  const matchAgents = filterAndSortContextItems(preCompact.items, {
    category: 'all',
    query: 'AGENTS.md',
    sortBy: 'tokens-desc',
  })
  assert.ok(matchAgents.some(i => i.id === 'ctx:system-overhead'))
  const matchToolSchema = filterAndSortContextItems(preCompact.items, {
    category: 'all',
    query: 'grep_search',
    sortBy: 'tokens-desc',
  })
  assert.ok(matchToolSchema.some(i => i.id === 'ctx:system-overhead'))

  // Tool item carries structured input/output byte & token split + subSources
  assert.ok(toolItem?.toolIoSplit)
  assert.ok(toolItem.toolIoSplit.inputBytes > 0 && toolItem.toolIoSplit.outputBytes > 0)
  assert.deepEqual(toolItem.subSources?.map(s => s.kind), ['tool-input', 'tool-output'])

  // Explicit compaction evicts ctx:prior-history while retaining real parsed ctx:system-overhead!
  const afterCompact = timeline.snapshotAt(3)
  assert.equal(afterCompact.items.some(i => i.id === 'ctx:system-overhead'), true)
  assert.equal(afterCompact.items.some(i => i.id === 'ctx:prior-history'), false)
  assert.equal(afterCompact.items.find(i => i.id === 'ctx:system-overhead')?.tokens, 23_000)

  // 2. Fresh session with contextSources & NO older turns -> residual delta goes to unobserved-overhead
  const freshSession = makeSession(
    [
      {
        id: 'turn-1',
        state: 'completed',
        usage: { inputTokens: 40_000, outputTokens: 200, totalTokens: 40_200, contextWindow: 200_000 },
        items: [
          { id: 'u-1', kind: 'user-message', text: 'Hello' },
          { id: 'a-1', kind: 'assistant-message', text: 'Hi!' },
        ],
      },
    ],
    {
      hasOlderTurns: false,
      contextSources: contextSources.filter(s => s.category !== 'compacted-history'),
    },
  )
  const freshTimeline = buildTraceContextTimeline(freshSession, analyzeSessionTrace(freshSession))
  const freshSys = freshTimeline.snapshotAt(0).items.find(i => i.id === 'ctx:system-overhead')
  assert.ok(freshSys)
  assert.equal(freshSys.tokenAttribution, 'mixed')
  assert.ok(
    freshSys.subSources?.some(s => s.kind === 'unobserved-overhead' && s.tokens > 15_000),
    'residual delta without unloaded history must be attributed to unobserved-overhead',
  )
  assert.equal(freshTimeline.snapshotAt(0).items.some(i => i.id === 'ctx:prior-history'), false)

  // 3. Older Host without contextSources but with hasOlderTurns -> honest unloaded history attribution
  const legacyTailSession = makeSession(
    [
      {
        id: 'turn-49',
        state: 'completed',
        usage: { inputTokens: 180_000, outputTokens: 300, totalTokens: 180_300, contextWindow: 258_400 },
        items: [
          { id: 'u-49', kind: 'user-message', text: 'Continue.' },
          { id: 'a-49', kind: 'assistant-message', text: 'Continuing.' },
        ],
      },
    ],
    { hasOlderTurns: true, totalTurnCount: 50 },
  )
  const legacyTimeline = buildTraceContextTimeline(legacyTailSession, analyzeSessionTrace(legacyTailSession))
  const legacySys = legacyTimeline.snapshotAt(0).items.find(i => i.id === 'ctx:system-overhead')
  assert.ok(legacySys)
  assert.equal(legacySys.overheadBreakdown?.hasUnloadedHistory, true)
  assert.equal(legacySys.overheadBreakdown?.unloadedOlderTurnCount, 49)
  assert.equal(legacySys.subSources?.[0]?.kind, 'unloaded-history')

  // 4. SSR smoke check for tabbed TraceContextDetail
  const detailHtml = renderToStaticMarkup(
    React.createElement(TraceContextDetail, {
      t: tZh,
      item: sysItem,
      snapshot: preCompact,
      onClose: () => {},
    }),
  )
  assert.match(detailHtml, /role="tablist"/u)
  assert.match(detailHtml, /data-ctx-detail-tab="overview"/u)
  assert.match(detailHtml, /data-ctx-detail-tab="breakdown"/u)
  assert.match(detailHtml, /data-ctx-detail-tab="content"/u)
  assert.match(detailHtml, /data-ctx-detail-tab="raw"/u)
  assert.match(detailHtml, /data-active-tab="breakdown"/u, 'parsed system item should default to breakdown tab')
  assert.match(detailHtml, /AGENTS\.md/u)
  assert.match(detailHtml, /read_file/u)
  assert.doesNotMatch(detailHtml, /data-ctx-unloaded-warn/u, 'unloaded-history banner must not render')
  assert.match(detailHtml, /<button[^>]*class="cx-ctx-sub-stack-seg"/u, 'breakdown segments must be clickable buttons')

  // 5. Pure bar-center alignment math (1:1 bars & aggregated bucketed bars)
  const oneToOne = [0, 1, 2, 3].map(i => ({ startIdx: i, endIdx: i }))
  assert.equal(resolveChartBarIndexForPoint(0, oneToOne), 0)
  assert.equal(resolveChartBarIndexForPoint(2, oneToOne), 2)
  assert.equal(resolvePointBarCenterPct(0, oneToOne), 12.5)
  assert.equal(resolvePointBarCenterPct(3, oneToOne), 87.5)

  const bucketed = [
    { startIdx: 0, endIdx: 2 },
    { startIdx: 3, endIdx: 5 },
  ]
  assert.equal(resolveChartBarIndexForPoint(1, bucketed), 0)
  assert.equal(resolvePointBarCenterPct(1, bucketed), 25)
  assert.equal(resolvePointBarCenterPct(4, bucketed), 75)
  assert.equal(resolvePointBarCenterPct(99, bucketed), 75)

  // 6. Scroll container & interactive proportion bar CSS/source contract checks
  const [inspectorSrc, inspectorCss, detailCss] = await Promise.all([
    readFile(new URL('../src/trace-context-inspector.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-context-inspector.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-context-detail.css', import.meta.url), 'utf8'),
  ])
  assert.match(inspectorSrc, /className='cx-ctx-chart-plot'/u)
  assert.match(inspectorSrc, /resolvePointBarCenterPct\(/u)
  assert.match(inspectorSrc, /data-ctx-stack-cat=\{seg\.category\}/u)
  assert.match(inspectorCss, /\.cx-ctx-main-pane\s*\{[^}]*overflow:\s*hidden/u)
  assert.match(inspectorCss, /\.cx-ctx-item-list\s*\{[^}]*overflow-y:\s*auto/u)
  assert.doesNotMatch(detailCss, /\.cx-ctx-unloaded-callout/u)
  assert.match(detailCss, /\.cx-ctx-sub-card\[data-highlighted="true"\]/u)

  // 7. Full untruncated content expand/collapse helper (Item 9)
  assert.equal(INITIAL_SUBSOURCE_PREVIEW_CHARS, 8_000)
  assert.equal(INITIAL_CONTENT_PREVIEW_CHARS, 24_000)
  const shortView = resolveExpandableTextView('hello world', 8_000, false)
  assert.equal(shortView.isLong, false)
  assert.equal(shortView.displayText, 'hello world')
  assert.equal(shortView.hiddenChars, 0)

  const longAgentsMd = 'A'.repeat(28_500) + 'END_MARKER'
  const collapsedView = resolveExpandableTextView(longAgentsMd, INITIAL_SUBSOURCE_PREVIEW_CHARS, false)
  assert.equal(collapsedView.isLong, true)
  assert.equal(collapsedView.displayText.length, 8_000)
  assert.equal(collapsedView.hiddenChars, longAgentsMd.length - 8_000)
  assert.equal(collapsedView.displayText.includes('END_MARKER'), false)

  const expandedView = resolveExpandableTextView(longAgentsMd, INITIAL_SUBSOURCE_PREVIEW_CHARS, true)
  assert.equal(expandedView.isLong, true)
  assert.equal(expandedView.displayText, longAgentsMd)
  assert.equal(expandedView.hiddenChars, 0)
  assert.equal(expandedView.displayText.includes('END_MARKER'), true)

  const detailSrc = await readFile(new URL('../src/trace-context-detail.tsx', import.meta.url), 'utf8')
  assert.match(detailSrc, /data-ctx-expand-subsource=\{sub\.id\}/u)
  assert.match(detailSrc, /data-ctx-expand-subsource-bottom=\{sub\.id\}/u)
  assert.match(detailSrc, /data-ctx-expand-content='true'/u)
  assert.match(detailSrc, /data-ctx-expand-content-bottom='true'/u)
  assert.match(detailSrc, /onClick=\{\(\) => onCopyText\(sub\.content!\)\}/u)
  assert.match(detailSrc, /onClick=\{\(\) => onCopyText\(item\.fullText\)\}/u)
  assert.match(detailCss, /\.cx-ctx-expand-seam-btn/u)
})

test('readTaskPaginated, pickPreservedContextSources, and session-cache preserve contextSources', async () => {
  resetConversationSwrCacheForTests()
  const bigContent = 'rule line\n'.repeat(1_000)
  const sampleSources = [
    {
      id: 's-1',
      category: 'agents-md',
      label: 'AGENTS.md',
      byteSize: bigContent.length,
      estTokens: 2_500,
      content: bigContent,
    },
  ]
  const rawSession = makeSession(
    [{ id: 't-1', state: 'completed', items: [{ id: 'u-1', kind: 'user-message', text: 'hi' }] }],
    { hasOlderTurns: false, contextSources: sampleSources },
  )

  const fakePlatform = {
    tasks: {
      async read() {
        return { ok: true, value: rawSession }
      },
    },
  }
  const res = await readTaskPaginated(fakePlatform, { session: rawSession.ref, limit: 20 })
  assert.equal(res.ok, true)
  assert.equal(res.value.contextSources?.length, 1)
  assert.equal(res.value.contextSources?.[0]?.id, 's-1')

  // Subsequent incremental read without contextSources preserves previously observed sources
  const preserved = pickPreservedContextSources({ ...rawSession, contextSources: undefined }, res.value)
  assert.equal(preserved?.length, 1)
  assert.equal(preserved?.[0]?.id, 's-1')

  // Cache keeps full in-memory copy and compacts huge content safely for storage
  writeCachedSessionProjection('codex-local', res.value)
  const cached = readCachedSessionProjection('codex-local', rawSession.ref)
  assert.equal(cached?.contextSources?.length, 1)
  assert.equal(cached?.contextSources?.[0]?.content?.length, bigContent.length)

  const compacted = compactContextSourcesForStorage(res.value, 500)
  assert.equal(compacted?.length, 1)
  assert.equal(compacted?.[0]?.truncated, true)
  assert.ok((compacted?.[0]?.content?.length ?? 0) <= 502)
  resetConversationSwrCacheForTests()
})
