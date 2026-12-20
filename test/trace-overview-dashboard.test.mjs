import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const { analyzeSessionTrace } = await import('../src/trace-analytics.ts')
const {
  formatBytesShort,
  formatPercentRatio,
  resolveTraceOverviewDashboardModel,
  sortToolRankRows,
} = await import('../src/trace-overview-dashboard-data.ts')
const { buildTraceWaterfall } = await import('../src/trace-waterfall-model.ts')

function buildBaseProjection() {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-tod-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Overview Dashboard Test',
    state: 'active',
    createdAt: '2026-12-09T08:00:00.000Z',
    updatedAt: '2026-12-09T08:04:00.000Z',
    turns: [
      {
        id: 'turn-1',
        state: 'completed',
        durationMs: 14_200,
        items: [
          { id: 'u-1', kind: 'user-message', text: 'Inspect trace dashboard layout and run checks' },
          { id: 'r-1', kind: 'reasoning', text: 'Checking files first.' },
          {
            id: 't-1',
            kind: 'tool',
            text: 'rg trace src/\nOutput:\n' + 'line\n'.repeat(200),
            durationMs: 420,
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'completed',
              name: 'functions / rg',
              exitCode: 0,
            },
          },
          {
            id: 't-2',
            kind: 'tool',
            text: 'npm test\nOutput:\nFAIL: lint error',
            durationMs: 6_800,
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'failed',
              name: 'functions / exec',
              exitCode: 1,
            },
          },
          {
            id: 't-3',
            kind: 'tool',
            text: 'npm test\nOutput:\nPASS 42/42',
            durationMs: 5_400,
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'completed',
              name: 'functions / exec',
              exitCode: 0,
            },
          },
          { id: 'a-1', kind: 'assistant-message', text: 'All tests pass now.' },
        ],
      },
      {
        id: 'turn-2',
        state: 'completed',
        durationMs: 2_600,
        items: [
          { id: 'u-2', kind: 'user-message', text: 'Read package.json' },
          {
            id: 't-4',
            kind: 'tool',
            text: 'cat package.json\nOutput:\n' + '{"name":"plugin"}\n'.repeat(300),
            durationMs: 180,
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'completed',
              name: 'functions / read_file',
              exitCode: 0,
            },
          },
          { id: 'a-2', kind: 'assistant-message', text: 'Reviewed package.json.' },
        ],
      },
    ],
  }
}

test('resolveTraceOverviewDashboardModel derives full KPIs, latency percentiles, tuples, and rankings from base analytics', () => {
  const projection = buildBaseProjection()
  const analytics = analyzeSessionTrace(projection)
  const waterfall = buildTraceWaterfall(projection)
  const model = resolveTraceOverviewDashboardModel(analytics, waterfall)

  assert.equal(model.tokens.source, 'estimated')
  assert.ok(model.tokens.total > 0)
  assert.equal(model.tokens.peakTurnNumber, 2)
  assert.equal(model.uniqueToolCount, 3)
  assert.equal(model.avgToolsPerTurn, 2)

  // Latency derived from turn & step durationMs (linear interpolation via Track B telemetry)
  assert.equal(model.latency.source, 'measured')
  assert.equal(model.latency.totalActiveDurationMs, 16_800)
  assert.equal(model.latency.totalToolDurationMs, 12_800)
  assert.equal(model.latency.p50TurnDurationMs, 8_400)
  assert.equal(model.latency.p95TurnDurationMs, 13_620)
  assert.equal(model.latency.maxToolDurationMs, 6_800)

  // Longest tuple detected (turn-1 has 3 consecutive tools)
  assert.equal(model.longestTuple?.turnId, 'turn-1')
  assert.equal(model.longestTuple?.maxConsecutiveTools, 3)
  assert.equal(model.longestTuple?.toolCount, 3)
  assert.equal(model.turnTrend.length, 2)
  assert.equal(model.turnTrend[0]?.isLongestTuple, true)
  assert.equal(model.turnTrend[0]?.firstStepId, 'r-1')

  // Slowest & heaviest tool calls + error hotspots
  assert.equal(model.slowestToolCalls[0]?.stepId, 't-2')
  assert.equal(model.slowestToolCalls[0]?.durationMs, 6_800)
  assert.equal(model.heaviestToolCalls[0]?.stepId, 't-4')
  assert.equal(model.errorHotspots.length, 1)
  assert.equal(model.errorHotspots[0]?.name, 'functions / exec')
  assert.equal(model.errorHotspots[0]?.errorCount, 1)
  assert.equal(model.errorHotspots[0]?.sampleStepId, 't-2')

  // Tool leaderboard sorting across all 4 modes
  assert.equal(sortToolRankRows(model.toolRows, 'count')[0]?.name, 'functions / exec')
  assert.equal(sortToolRankRows(model.toolRows, 'total-ms')[0]?.name, 'functions / exec')
  assert.equal(sortToolRankRows(model.toolRows, 'avg-ms')[0]?.name, 'functions / exec')
  assert.equal(sortToolRankRows(model.toolRows, 'bytes')[0]?.name, 'functions / read_file')

  assert.equal(formatPercentRatio(0.784), '78%')
  assert.equal(formatBytesShort(2048), '2.0 KB')
})

test('resolveTraceOverviewDashboardModel consumes Track B enriched contract verbatim when attached', () => {
  const base = analyzeSessionTrace(buildBaseProjection())
  const enriched = {
    ...base,
    tokens: {
      ...base.tokens,
      source: 'measured',
      total: 185_400,
      input: 162_000,
      output: 23_400,
      cachedInput: 126_360,
      cache: 126_360,
      cacheHitRate: 0.78,
      reasoning: 6_200,
      reasoningSource: 'measured',
      reasoningShare: 0.265,
      avgPerTurn: 4_635,
      peakTurnTokens: 22_800,
      peakTurnIndex: 17,
      peakContextTokens: 138_000,
      contextWindow: 200_000,
      contextWindowRatio: 0.69,
    },
    latency: {
      source: 'measured',
      wallSpanMs: 412_000,
      totalActiveDurationMs: 284_500,
      totalToolDurationMs: 176_400,
      toolDurationShare: 0.62,
      timedTurnCount: 40,
      timedToolCount: 118,
      avgTurnDurationMs: 7_112,
      p50TurnDurationMs: 5_200,
      p95TurnDurationMs: 28_900,
      maxTurnDurationMs: 44_200,
      avgToolDurationMs: 1_495,
      p50ToolDurationMs: 620,
      p95ToolDurationMs: 7_800,
      maxToolDurationMs: 18_400,
    },
    turnTrends: [
      {
        turnId: 'turn-17',
        turnIndex: 17,
        label: '#17',
        promptPreview: 'Run full integration build and fix failures',
        tokens: 22_800,
        tokenSource: 'measured',
        durationMs: 44_200,
        durationSource: 'measured',
        toolCount: 11,
        stepCount: 15,
        reasoningCount: 3,
        errorCount: 1,
        maxConsecutiveTools: 8,
        isLongestTuple: true,
        firstStepId: 'step-17-1',
      },
    ],
    rankings: {
      uniqueToolCount: 9,
      avgToolsPerTurn: 3.1,
      totalToolBytes: 940_000,
      totalPayloadBytes: 1_420_000,
      topToolsByFrequency: [
        {
          name: 'functions / exec_command',
          count: 48,
          sharePct: 41,
          successCount: 45,
          errorCount: 3,
          inProgressCount: 0,
          successRate: 0.9375,
          timedCount: 48,
          totalDurationMs: 112_000,
          avgDurationMs: 2_333,
          p50DurationMs: 1_100,
          p95DurationMs: 9_400,
          maxDurationMs: 18_400,
          totalBytes: 420_000,
          estimatedTokens: 98_000,
          sampleStepId: 'step-17-4',
          sampleTurnId: 'turn-17',
        },
      ],
      slowestToolCalls: [
        {
          stepId: 'step-17-4',
          turnId: 'turn-17',
          turnIndex: 17,
          toolName: 'functions / exec_command',
          commandPreview: 'npm run build && npm test',
          durationMs: 18_400,
          durationSource: 'measured',
          status: 'completed',
          exitCode: 0,
          inputBytes: 120,
          outputBytes: 48_200,
          totalBytes: 48_320,
          totalTokens: 11_400,
        },
      ],
      heaviestToolCalls: [
        {
          stepId: 'step-22-2',
          turnId: 'turn-22',
          turnIndex: 22,
          toolName: 'functions / read_file',
          commandPreview: 'dist/runtime/module.js',
          inputBytes: 64,
          outputBytes: 182_000,
          totalBytes: 182_064,
          estimatedTokens: 45_500,
          durationMs: 310,
          status: 'completed',
        },
      ],
      topTurnsByTokens: [
        {
          turnId: 'turn-17',
          turnIndex: 17,
          preview: 'Run full integration build and fix failures',
          tokens: 22_800,
          tokenSource: 'measured',
          durationMs: 44_200,
          toolCount: 11,
          stepCount: 15,
          errorCount: 1,
          firstStepId: 'step-17-1',
        },
      ],
      topTurnsByDuration: [
        {
          turnId: 'turn-17',
          turnIndex: 17,
          preview: 'Run full integration build and fix failures',
          tokens: 22_800,
          tokenSource: 'measured',
          durationMs: 44_200,
          toolCount: 11,
          stepCount: 15,
          errorCount: 1,
          firstStepId: 'step-17-1',
        },
      ],
      longestTupleTurns: [
        {
          turnId: 'turn-17',
          turnIndex: 17,
          preview: 'Run full integration build and fix failures',
          toolCount: 11,
          stepCount: 15,
          reasoningCount: 3,
          maxConsecutiveTools: 8,
          errorCount: 1,
          durationMs: 44_200,
          tokens: 22_800,
          tokenSource: 'measured',
          firstStepId: 'step-17-1',
        },
      ],
      errorHotspots: [
        {
          name: 'functions / exec_command',
          errorCount: 3,
          totalCount: 48,
          failureRate: 0.0625,
          lastErrorPreview: 'FAIL test/trace-overview.test.mjs',
          sampleStepId: 'step-17-3',
          sampleTurnId: 'turn-17',
          sampleTurnIndex: 17,
        },
      ],
    },
  }

  const model = resolveTraceOverviewDashboardModel(enriched)
  assert.equal(model.tokens.source, 'measured')
  assert.equal(model.tokens.cacheHitRate, 0.78)
  assert.equal(model.tokens.peakTurnNumber, 17)
  assert.equal(model.tokens.contextWindow, 200_000)
  assert.equal(model.tokens.contextWindowRatio, 0.69)
  assert.equal(model.tokens.totalPayloadBytes, 1_420_000)
  assert.equal(model.reasoningSharePct, 27)
  assert.equal(model.uniqueToolCount, 9)
  assert.equal(model.avgToolsPerTurn, 3.1)
  assert.equal(model.latency.p50TurnDurationMs, 5_200)
  assert.equal(model.latency.p95TurnDurationMs, 28_900)
  assert.equal(model.latency.toolDurationShare, 0.62)
  assert.equal(model.turnTrend[0]?.turnNumber, 17)
  assert.equal(model.turnTrend[0]?.firstStepId, 'step-17-1')
  assert.equal(model.toolRows[0]?.successRate, 94)
  assert.equal(model.slowestToolCalls[0]?.turnNumber, 17)
  assert.equal(model.heaviestToolCalls[0]?.totalBytes, 182_064)
  assert.equal(model.longestTuple?.maxConsecutiveTools, 8)
  assert.equal(model.errorHotspots[0]?.sampleTurnNumber, 17)
})

test('TraceOverviewDashboard CSS enforces non-shrinking rows, optical centering, focus rings, reduced motion, and zero !important', async () => {
  const [dashCss, dashSrc, panelSrc, usePanelSrc] = await Promise.all([
    readFile(new URL('../src/trace-overview-dashboard.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-overview-dashboard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-analytics-panel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-trace-panel.tsx', import.meta.url), 'utf8'),
  ])

  assert.doesNotMatch(dashCss, /!important/u, 'dashboard CSS must not use !important')
  assert.match(dashCss, /\.cx-tod-kpi-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/u)
  assert.match(dashCss, /\.cx-tod-rank-row\s*\{[^}]*flex-shrink:\s*0/u)
  assert.match(dashCss, /\.cx-tod-kpi-card\s*\{[^}]*flex-shrink:\s*0/u)
  assert.match(dashCss, /\.cx-tod-badge,\s*\.cx-tod-badge-btn\s*\{[^}]*line-height:\s*1/u)
  assert.match(dashCss, /\.cx-tod-pill\s*\{[^}]*line-height:\s*1/u)
  assert.match(dashCss, /:focus-visible/u)
  assert.match(dashCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/u)

  // All 6 KPI cards + Trend Strip + 3 Leaderboards wired cleanly
  for (const kpi of ['tokens', 'latency', 'tools', 'tuples', 'reasoning', 'context']) {
    assert.match(dashSrc, new RegExp(`data-kpi='${kpi}'`, 'u'))
  }
  assert.match(dashSrc, /data-tod-trend='true'/u)
  assert.match(dashSrc, /data-tod-card='tool-leaderboard'/u)
  assert.match(dashSrc, /data-tod-card='top-calls'/u)
  assert.match(dashSrc, /data-tod-card='turn-leaderboard'/u)
  assert.match(dashSrc, /<TrendMetricIcon\b/u)
  assert.match(dashSrc, /<ToolSortIcon\b/u)
  assert.match(dashSrc, /<TopTurnsIcon\b/u)
  assert.match(dashSrc, /<TabClockIcon\b/u)
  assert.match(dashSrc, /<TabBytesIcon\b/u)
  assert.match(dashSrc, /<TabAlertIcon\b/u)
  assert.match(panelSrc, /<TraceOverviewDashboard\b/u)
  assert.match(usePanelSrc, /onInspectStepInTimeline=\{locateStepInTrace\}/u)
})
