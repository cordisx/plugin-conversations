import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const {
  analyzeSessionTrace,
  computeCacheHitRate,
  computePercentile,
  computeToolByteSplit,
  DEFAULT_RANKING_LIMIT,
  sortToolRankings,
} = await import('../src/trace-analytics.ts')

function makeToolItem(id, name, text, opts = {}) {
  return {
    id,
    kind: 'tool',
    text,
    ...(opts.startedAt ? { startedAt: opts.startedAt } : {}),
    ...(opts.completedAt ? { completedAt: opts.completedAt } : {}),
    ...(opts.durationMs !== undefined ? { durationMs: opts.durationMs } : {}),
    ...(opts.timestamp ? { timestamp: opts.timestamp } : {}),
    ...(opts.usage ? { usage: opts.usage } : {}),
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state: opts.state ?? 'completed',
      name,
      ...(opts.exitCode !== undefined ? { exitCode: opts.exitCode } : {}),
    },
  }
}

function makeBaseSession(turns, overrides = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: overrides.providerId ?? 'openai', remoteSessionId: 'sess-rank-1' },
    hostId: 'codex-local',
    model: { providerId: overrides.providerId ?? 'openai', modelId: overrides.modelId ?? 'gpt-5.4' },
    cwd: '/repo',
    title: 'Rankings Test Session',
    state: 'active',
    ...(overrides.createdAt ? { createdAt: overrides.createdAt } : {}),
    ...(overrides.updatedAt ? { updatedAt: overrides.updatedAt } : {}),
    ...(overrides.usage ? { usage: overrides.usage } : {}),
    turns,
  }
}

test('computePercentile handles empty, singleton, and multi-element sorted distributions monotonically', () => {
  assert.equal(computePercentile([], 0.5), undefined)
  assert.equal(computePercentile([420], 0.5), 420)
  assert.equal(computePercentile([420], 0.95), 420)

  const sample = [100, 200, 300, 400, 1000]
  const p50 = computePercentile(sample, 0.5)
  const p95 = computePercentile(sample, 0.95)
  assert.equal(p50, 300)
  assert.equal(p95, 880)
  assert.ok(sample[0] <= p50 && p50 <= p95 && p95 <= sample[sample.length - 1])
  assert.equal(computePercentile([100, 200, 300, 400], 0.5), 250)
  assert.equal(computePercentile([100, 200, 300, 400], 0.95), 385)
})

test('computeCacheHitRate handles normalized Codex/Claude usage and raw un-normalized Anthropic usage safely', () => {
  // Normalized Codex (inputTokens includes cachedInputTokens)
  const codexRate = computeCacheHitRate(12_000, 8_000, 0, 15_200, 3_200, false)
  assert.ok(codexRate !== undefined && Math.abs(codexRate - 8_000 / 12_000) < 1e-6)

  // Normalized Host Claude (inputTokens already includes cachedInputTokens + cacheCreationTokens)
  const hostClaudeRate = computeCacheHitRate(11_000, 9_500, 1_000, 12_000, 1_000, false)
  assert.ok(hostClaudeRate !== undefined && Math.abs(hostClaudeRate - 9_500 / 11_000) < 1e-6)

  // Raw un-normalized Anthropic (cache_read_input_tokens > input_tokens)
  const rawClaudeRate = computeCacheHitRate(500, 9_500, 1_000, undefined, 1_000, true)
  assert.ok(rawClaudeRate !== undefined && Math.abs(rawClaudeRate - 9_500 / 11_000) < 1e-6)

  // Raw un-normalized Anthropic even when uncached > cached
  const rawClaudeSmallCache = computeCacheHitRate(5_000, 2_000, 500, undefined, 1_000, true)
  assert.ok(rawClaudeSmallCache !== undefined && Math.abs(rawClaudeSmallCache - 2_000 / 7_500) < 1e-6)

  // Explicit 0 cached tokens vs missing
  assert.equal(computeCacheHitRate(10_000, 0, 0, 12_000, 2_000, false), 0)
  assert.equal(computeCacheHitRate(10_000, undefined, undefined, 12_000, 2_000, false), undefined)
  assert.equal(computeCacheHitRate(0, 0, 0, 0, 0, false), undefined)
})

test('computeToolByteSplit splits structured markers, multi-line, and single-line UTF-8 without double counting', () => {
  const marked = computeToolByteSplit('command: rg "测试" src/\nOutput:\n命中 3 处')
  assert.equal(marked.commandPreview, 'rg "测试" src/')
  assert.equal(marked.inputBytes, Buffer.byteLength('command: rg "测试" src/', 'utf8'))
  assert.equal(marked.outputBytes, Buffer.byteLength('命中 3 处', 'utf8'))
  assert.equal(marked.totalBytes, Buffer.byteLength('command: rg "测试" src/\nOutput:\n命中 3 处', 'utf8'))

  const single = computeToolByteSplit('ls -la src')
  assert.equal(single.inputBytes, Buffer.byteLength('ls -la src', 'utf8'))
  assert.equal(single.outputBytes, 0)
  assert.equal(single.totalBytes, single.inputBytes)

  const empty = computeToolByteSplit('   ')
  assert.deepEqual(empty, { inputBytes: 0, outputBytes: 0, totalBytes: 0, commandPreview: '' })
})

test('measured per-turn telemetry computes tokens, cache hit rate, context window ratio, latency percentiles, and all rankings', () => {
  const session = makeBaseSession([
    {
      id: 'turn-1',
      state: 'completed',
      startedAt: '2026-12-09T10:00:00.000Z',
      completedAt: '2026-12-09T10:00:08.000Z',
      usage: {
        inputTokens: 10_000,
        outputTokens: 2_000,
        cachedInputTokens: 6_000,
        reasoningTokens: 800,
        totalTokens: 12_000,
        contextWindow: 200_000,
      },
      items: [
        { id: 'u1', kind: 'user-message', text: 'Inspect failing test suite' },
        { id: 'r1', kind: 'reasoning', text: 'Check git status and run tests.' },
        makeToolItem('t1', 'exec_command', 'command: npm test\nOutput:\nFAIL src/foo.test.ts', {
          durationMs: 4200,
          state: 'failed',
          exitCode: 1,
        }),
        { id: 'r2', kind: 'reasoning', text: 'Inspect the failing module next.' },
        makeToolItem('t2', 'read_file', 'src/foo.ts\n' + 'const x = 1;\n'.repeat(200), {
          startedAt: '2026-12-09T10:00:05.000Z',
          completedAt: '2026-12-09T10:00:05.300Z',
        }),
        makeToolItem('t3', 'exec_command', 'command: npm test\nOutput:\nPASS 40/40', {
          durationMs: 2500,
          state: 'completed',
          exitCode: 0,
        }),
        { id: 'a1', kind: 'assistant-message', text: 'Fixed the issue and all tests pass.' },
      ],
    },
    {
      id: 'turn-2',
      state: 'completed',
      durationMs: 20_000,
      usage: {
        inputTokens: 40_000,
        outputTokens: 5_000,
        cachedInputTokens: 32_000,
        cacheCreationTokens: 2_000,
        reasoningTokens: 2_200,
        totalTokens: 45_000,
        contextWindow: 200_000,
      },
      items: [
        { id: 'u2', kind: 'user-message', text: 'Deep refactor across 4 files' },
        { id: 'r3', kind: 'reasoning', text: 'Step 1' },
        makeToolItem('t4', 'read_file', 'src/a.ts\n' + 'a'.repeat(500), { durationMs: 120 }),
        { id: 'r4', kind: 'reasoning', text: 'Step 2' },
        makeToolItem('t5', 'apply_patch', '*** Update File: src/a.ts\n+fixed', { durationMs: 350 }),
        makeToolItem('t6', 'exec_command', 'command: npm run build\nOutput:\nBuild succeeded', { durationMs: 9500 }),
        makeToolItem('t7', 'exec_command', 'command: npm run lint\nOutput:\nError: unused var', {
          durationMs: 1800,
          state: 'failed',
          exitCode: 1,
        }),
        makeToolItem('t8', 'apply_patch', '*** Update File: src/a.ts\n-unused', { durationMs: 200 }),
        { id: 'a2', kind: 'assistant-message', text: 'Refactor completed cleanly.' },
      ],
    },
    {
      id: 'turn-3',
      state: 'completed',
      durationMs: 2_000,
      usage: {
        inputTokens: 5_000,
        outputTokens: 1_000,
        cachedInputTokens: 2_000,
        reasoningTokens: 0,
        totalTokens: 6_000,
        contextWindow: 200_000,
      },
      items: [
        { id: 'u3', kind: 'user-message', text: 'Summarize the changes' },
        { id: 'a3', kind: 'assistant-message', text: 'Here is a short summary.' },
      ],
    },
  ])

  const analytics = analyzeSessionTrace(session)

  // 1. Token telemetry
  assert.equal(analytics.tokens.source, 'measured')
  assert.equal(analytics.tokens.total, 63_000)
  assert.equal(analytics.tokens.input, 55_000)
  assert.equal(analytics.tokens.output, 8_000)
  assert.equal(analytics.tokens.cachedInput, 40_000)
  assert.equal(analytics.tokens.cache, 40_000)
  assert.equal(analytics.tokens.cacheCreation, 2_000)
  assert.equal(analytics.tokens.reasoning, 3_000)
  assert.equal(analytics.tokens.reasoningSource, 'measured')
  assert.ok(Math.abs((analytics.tokens.cacheHitRate ?? 0) - 40_000 / 55_000) < 1e-6)
  assert.equal(analytics.tokens.avgPerTurn, 21_000)
  assert.equal(analytics.tokens.peakTurnTokens, 45_000)
  assert.equal(analytics.tokens.peakTurnIndex, 2)
  assert.equal(analytics.tokens.contextWindow, 200_000)
  assert.ok(Math.abs((analytics.tokens.contextWindowRatio ?? 0) - 45_000 / 200_000) < 1e-6)
  // Category estimates still preserved
  assert.ok(analytics.tokens.user > 0)
  assert.ok(analytics.tokens.assistant > 0)
  assert.ok(analytics.tokens.tool > 0)

  // 2. Latency summary
  assert.equal(analytics.latency.source, 'measured')
  assert.equal(analytics.latency.totalActiveDurationMs, 30_000)
  assert.equal(analytics.latency.totalToolDurationMs, 18_970)
  assert.ok(Math.abs((analytics.latency.toolDurationShare ?? 0) - 18_970 / 30_000) < 1e-6)
  assert.equal(analytics.latency.timedTurnCount, 3)
  assert.equal(analytics.latency.timedToolCount, 8)
  assert.equal(analytics.latency.avgTurnDurationMs, 10_000)
  assert.equal(analytics.latency.p50TurnDurationMs, 8_000)
  assert.equal(analytics.latency.maxTurnDurationMs, 20_000)
  assert.equal(analytics.latency.maxToolDurationMs, 9_500)
  assert.ok((analytics.latency.p50ToolDurationMs ?? 0) <= (analytics.latency.p95ToolDurationMs ?? 0))

  // 3. Tool frequency ranking & client sorting
  assert.equal(analytics.rankings.uniqueToolCount, 3)
  assert.equal(analytics.rankings.topToolsByFrequency[0]?.name, 'exec_command')
  assert.equal(analytics.rankings.topToolsByFrequency[0]?.count, 4)
  assert.equal(analytics.rankings.topToolsByFrequency[0]?.successCount, 2)
  assert.equal(analytics.rankings.topToolsByFrequency[0]?.errorCount, 2)
  assert.equal(analytics.rankings.topToolsByFrequency[0]?.successRate, 0.5)
  assert.equal(analytics.rankings.topToolsByFrequency[0]?.totalDurationMs, 18_000)
  assert.equal(analytics.rankings.topToolsByFrequency[0]?.avgDurationMs, 4_500)
  assert.equal(analytics.rankings.topToolsByFrequency[0]?.maxDurationMs, 9_500)

  const byBytes = sortToolRankings(analytics.rankings.topToolsByFrequency, 'totalBytes')
  assert.equal(byBytes[0]?.name, 'read_file')
  // Original array is never mutated
  assert.equal(analytics.rankings.topToolsByFrequency[0]?.name, 'exec_command')

  const byAvgDur = sortToolRankings(analytics.rankings.topToolsByFrequency, 'avgDuration')
  assert.equal(byAvgDur[0]?.name, 'exec_command')

  // 4. Slowest & heaviest individual tool calls
  assert.equal(analytics.rankings.slowestToolCalls[0]?.stepId, 't6')
  assert.equal(analytics.rankings.slowestToolCalls[0]?.durationMs, 9_500)
  assert.equal(analytics.rankings.slowestToolCalls[0]?.turnIndex, 2)
  assert.equal(analytics.rankings.slowestToolCalls[0]?.commandPreview, 'npm run build')
  assert.equal(analytics.rankings.slowestToolCalls[1]?.stepId, 't1')

  assert.equal(analytics.rankings.heaviestToolCalls[0]?.stepId, 't2')
  assert.equal(analytics.rankings.heaviestToolCalls[0]?.toolName, 'read_file')
  assert.ok(analytics.rankings.heaviestToolCalls[0].outputBytes > 2000)

  // 5. Turn rankings & longest tuple chain (reasoning steps inside chain do NOT break tool streak)
  assert.equal(analytics.rankings.topTurnsByTokens[0]?.turnId, 'turn-2')
  assert.equal(analytics.rankings.topTurnsByDuration[0]?.turnId, 'turn-2')
  assert.equal(analytics.rankings.longestTupleTurns.length, 2) // turn-3 has 0 activity steps
  assert.equal(analytics.rankings.longestTupleTurns[0]?.turnId, 'turn-2')
  assert.equal(analytics.rankings.longestTupleTurns[0]?.toolCount, 5)
  assert.equal(analytics.rankings.longestTupleTurns[0]?.maxConsecutiveTools, 5)
  assert.equal(analytics.rankings.longestTupleTurns[0]?.stepCount, 7)
  assert.equal(analytics.rankings.longestTupleTurns[0]?.reasoningCount, 2)
  assert.equal(analytics.rankings.longestTupleTurns[0]?.firstStepId, 'r3')

  // 6. Error hotspots
  assert.equal(analytics.rankings.errorHotspots.length, 1)
  assert.equal(analytics.rankings.errorHotspots[0]?.name, 'exec_command')
  assert.equal(analytics.rankings.errorHotspots[0]?.errorCount, 2)
  assert.equal(analytics.rankings.errorHotspots[0]?.failureRate, 0.5)
  assert.equal(analytics.rankings.errorHotspots[0]?.sampleStepId, 't7')
  assert.equal(analytics.rankings.errorHotspots[0]?.sampleTurnIndex, 2)

  // 7. Turn trend points
  assert.equal(analytics.turnTrends.length, 3)
  assert.equal(analytics.turnTrends[0]?.label, '#1')
  assert.equal(analytics.turnTrends[0]?.isLongestTuple, false)
  assert.equal(analytics.turnTrends[1]?.label, '#2')
  assert.equal(analytics.turnTrends[1]?.isLongestTuple, true)
  assert.equal(analytics.turnTrends[2]?.label, '#3')
  assert.equal(analytics.turnTrends[2]?.isLongestTuple, false)
})

test('mixed measured/estimated tokens and step-span estimated durations degrade gracefully', () => {
  const session = makeBaseSession([
    {
      id: 'turn-1',
      state: 'completed',
      usage: { inputTokens: 8_000, outputTokens: 1_500, cachedInputTokens: 4_000, totalTokens: 9_500 },
      items: [
        {
          id: 'u1',
          kind: 'user-message',
          text: 'First turn with timestamps only',
          timestamp: '2026-12-09T11:00:00.000Z',
        },
        makeToolItem('t1', 'grep', 'rg foo src', { timestamp: '2026-12-09T11:00:01.000Z' }),
        { id: 'a1', kind: 'assistant-message', text: 'Done.', timestamp: '2026-12-09T11:00:04.500Z' },
      ],
    },
    {
      id: 'turn-2',
      state: 'completed',
      items: [
        { id: 'u2', kind: 'user-message', text: 'Second turn without measured usage or timing' },
        makeToolItem('t2', 'read_file', 'README.md\nHello world'),
        { id: 'a2', kind: 'assistant-message', text: 'Read README.' },
      ],
    },
  ])

  const analytics = analyzeSessionTrace(session)
  assert.equal(analytics.tokens.source, 'mixed')
  assert.equal(analytics.turnTrends[0]?.tokenSource, 'measured')
  assert.equal(analytics.turnTrends[0]?.tokens, 9_500)
  assert.equal(analytics.turnTrends[1]?.tokenSource, 'estimated')
  assert.ok(analytics.tokens.total > 9_500)
  assert.equal(analytics.tokens.cacheHitRate, 0.5)

  // Step-span duration fallback: t1 started 11:00:01, a1 started 11:00:04.5 -> 3500ms estimated
  assert.equal(analytics.latency.source, 'estimated')
  assert.equal(analytics.latency.timedToolCount, 1)
  assert.equal(analytics.latency.totalToolDurationMs, 3_500)
  assert.equal(analytics.rankings.slowestToolCalls.length, 1)
  assert.equal(analytics.rankings.slowestToolCalls[0]?.durationMs, 3_500)
  assert.equal(analytics.rankings.slowestToolCalls[0]?.durationSource, 'estimated')
  assert.equal(analytics.rankings.topTurnsByDuration.length, 1)
  assert.equal(analytics.rankings.topTurnsByDuration[0]?.durationMs, 4_500)
})

test('assistant message inside a turn resets maxConsecutiveTools streak cleanly', () => {
  const session = makeBaseSession([
    {
      id: 'turn-split',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'Run two phases' },
        makeToolItem('t1', 'read_file', 'a.ts'),
        makeToolItem('t2', 'read_file', 'b.ts'),
        { id: 'a1', kind: 'assistant-message', text: 'Phase 1 done, starting phase 2.' },
        makeToolItem('t3', 'exec_command', 'npm test'),
        makeToolItem('t4', 'exec_command', 'npm run lint'),
        makeToolItem('t5', 'exec_command', 'npm run build'),
        { id: 'a2', kind: 'assistant-message', text: 'All done.' },
      ],
    },
  ])

  const analytics = analyzeSessionTrace(session)
  assert.equal(analytics.rankings.longestTupleTurns[0]?.toolCount, 5)
  assert.equal(analytics.rankings.longestTupleTurns[0]?.maxConsecutiveTools, 3)
})

test('edge cases: zero-turn empty session, single-turn chat without tools, and Top-15 ranking cap', () => {
  const empty = analyzeSessionTrace(makeBaseSession([]))
  assert.equal(empty.turnCount, 0)
  assert.equal(empty.tokens.source, 'estimated')
  assert.equal(empty.tokens.total, 0)
  assert.equal(empty.tokens.avgPerTurn, 0)
  assert.equal(empty.tokens.peakTurnTokens, 0)
  assert.equal(empty.tokens.peakTurnIndex, undefined)
  assert.equal(empty.latency.source, 'none')
  assert.equal(empty.latency.totalActiveDurationMs, undefined)
  assert.equal(empty.turnTrends.length, 0)
  assert.equal(empty.rankings.uniqueToolCount, 0)
  assert.equal(empty.rankings.avgToolsPerTurn, 0)
  assert.deepEqual(empty.rankings.slowestToolCalls, [])
  assert.deepEqual(empty.rankings.heaviestToolCalls, [])
  assert.deepEqual(empty.rankings.longestTupleTurns, [])
  assert.deepEqual(empty.rankings.errorHotspots, [])

  const singleNoTools = analyzeSessionTrace(makeBaseSession([
    {
      id: 'turn-only',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'Hello' },
        { id: 'a1', kind: 'assistant-message', text: 'Hi there!' },
      ],
    },
  ]))
  assert.equal(singleNoTools.turnCount, 1)
  assert.equal(singleNoTools.tokens.peakTurnIndex, 1)
  assert.equal(singleNoTools.rankings.uniqueToolCount, 0)
  assert.deepEqual(singleNoTools.rankings.longestTupleTurns, [])
  assert.equal(singleNoTools.turnTrends[0]?.isLongestTuple, false)

  // 20 turns with 20 timed tool calls -> verify Top-15 cap
  const manyTurns = Array.from({ length: 20 }, (_, i) => ({
    id: `turn-${i + 1}`,
    state: 'completed',
    durationMs: (i + 1) * 500,
    items: [
      { id: `u-${i + 1}`, kind: 'user-message', text: `Task ${i + 1}` },
      makeToolItem(`t-${i + 1}`, `tool_${i % 4}`, `cmd ${i + 1}\nOutput:\n${'z'.repeat((i + 1) * 40)}`, {
        durationMs: (i + 1) * 200,
      }),
      { id: `a-${i + 1}`, kind: 'assistant-message', text: `Done ${i + 1}` },
    ],
  }))
  const capped = analyzeSessionTrace(makeBaseSession(manyTurns))
  assert.equal(capped.rankings.slowestToolCalls.length, DEFAULT_RANKING_LIMIT)
  assert.equal(capped.rankings.heaviestToolCalls.length, DEFAULT_RANKING_LIMIT)
  assert.equal(capped.rankings.topTurnsByTokens.length, DEFAULT_RANKING_LIMIT)
  assert.equal(capped.rankings.topTurnsByDuration.length, DEFAULT_RANKING_LIMIT)
  assert.equal(capped.rankings.longestTupleTurns.length, DEFAULT_RANKING_LIMIT)
  assert.equal(capped.rankings.slowestToolCalls[0]?.stepId, 't-20')
  assert.equal(capped.rankings.heaviestToolCalls[0]?.stepId, 't-20')
  assert.equal(capped.rankings.topTurnsByDuration[0]?.turnIndex, 20)
})
