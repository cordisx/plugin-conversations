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
const { buildTraceWaterfall } = await import('../src/trace-waterfall-model.ts')
const {
  extractTraceTimingBreakdown,
  parseExecWallTimeMetrics,
} = await import('../src/trace-timing-breakdown.ts')
const { TraceTimingBreakdown } = await import('../src/trace-timing-breakdown-ui.tsx')

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

function makeSession(turns) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-timing-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Timing Breakdown Session',
    state: 'active',
    turns,
  }
}

function isoAt(baseMs, offsetMs) {
  return new Date(baseMs + offsetMs).toISOString()
}

test('parseExecWallTimeMetrics extracts Codex Wall time 1.4 seconds and inner wall_time_seconds sub-commands', () => {
  const output = [
    'Script completed',
    'Wall time 1.4 seconds',
    '{"cmd": "git status --short", "exit_code": 0, "wall_time_seconds": 0.32}',
    '{"command": "npm run typecheck", "exit_code": 0, "wall_time_seconds": 0.96}',
    '{"tool": "eslint", "exit_code": 1, "wall_time_seconds": 0.12}',
  ].join('\n')

  const parsed = parseExecWallTimeMetrics(output)
  assert.equal(parsed.wallTimeMs, 1400)
  assert.equal(parsed.coarsePrecision, true)
  assert.equal(parsed.subCommands.length, 3)
  assert.deepEqual(parsed.subCommands[0], {
    id: 'sub-1',
    label: 'git status --short',
    durationMs: 320,
    exitCode: 0,
  })
  assert.deepEqual(parsed.subCommands[1], {
    id: 'sub-2',
    label: 'npm run typecheck',
    durationMs: 960,
    exitCode: 0,
  })
  assert.deepEqual(parsed.subCommands[2], {
    id: 'sub-3',
    label: 'eslint',
    durationMs: 120,
    exitCode: 1,
  })

  // Also handles truncated JSON output cleanly without crashing or losing sub-command timing.
  const truncated =
    'Wall time: 820 ms\n{"command": "rg --files src", "exit_code": 0, "wall_time_seconds": 0.45, "stdout": "abc...'
  const parsedTrunc = parseExecWallTimeMetrics(truncated)
  assert.equal(parsedTrunc.wallTimeMs, 820)
  assert.equal(parsedTrunc.coarsePrecision, false)
  assert.equal(parsedTrunc.subCommands.length, 1)
  assert.equal(parsedTrunc.subCommands[0]?.label, 'rg --files src')
  assert.equal(parsedTrunc.subCommands[0]?.durationMs, 450)
  assert.equal(parsedTrunc.subCommands[0]?.exitCode, 0)
})

test('Codex functions / exec extracts staggered model generation, dispatch overhead, Wall time 1.4s, post-call handoff, and sub-commands', () => {
  const base = Date.parse('2026-12-09T10:00:00.000Z')
  const execOutput = [
    'Script completed',
    'Wall time 1.4 seconds',
    '{"cmd": "git diff --stat", "exit_code": 0, "wall_time_seconds": 0.35}',
    '{"cmd": "npm run typecheck", "exit_code": 0, "wall_time_seconds": 1.02}',
  ].join('\n')

  const session = makeSession([
    {
      id: 'turn-1',
      state: 'completed',
      items: [
        {
          id: 'u-1',
          kind: 'user-message',
          text: 'Check repo diff and typecheck',
          startedAt: isoAt(base, 0),
        },
        {
          id: 'r-1',
          kind: 'reasoning',
          text: 'Need to inspect git diff and run typecheck.',
          startedAt: isoAt(base, 400),
          completedAt: isoAt(base, 2000),
        },
        {
          id: 'exec-1',
          kind: 'tool',
          text: `git diff --stat && npm run typecheck\nOutput:\n${execOutput}`,
          startedAt: isoAt(base, 3600),
          completedAt: isoAt(base, 5400), // 1800ms total item span vs 1400ms wall time -> 400ms dispatch overhead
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
          id: 'a-1',
          kind: 'assistant-message',
          text: 'Diff is clean and typecheck passed.',
          startedAt: isoAt(base, 6200), // 800ms post-call handoff after exec-1 completedAt (5400)
          completedAt: isoAt(base, 7400),
        },
      ],
    },
  ])

  const wf = buildTraceWaterfall(session)
  const execEntry = wf.entries.find(e => e.stepId === 'exec-1')
  assert.ok(execEntry, 'expected functions / exec entry in waterfall')

  const withSession = extractTraceTimingBreakdown({ entry: execEntry, entries: wf.entries, session })
  const fromWaterfallOnly = extractTraceTimingBreakdown({ entry: execEntry, entries: wf.entries })

  for (const result of [withSession, fromWaterfallOnly]) {
    assert.equal(result.hasTiming, true)
    assert.equal(result.source, 'mixed')
    assert.equal(result.itemSpanMs, 1800)
    assert.equal(result.measuredWallTimeMs, 1400)
    assert.equal(result.totalMs, 4200) // 1600 + 400 + 1400 + 800
    assert.deepEqual(
      result.phases.map(p => [p.kind, p.durationMs, p.source]),
      [
        ['model-generation', 1600, 'derived'],
        ['execution-overhead', 400, 'derived'],
        ['tool-execution', 1400, 'measured'],
        ['post-handoff', 800, 'derived'],
      ],
    )

    // Verify Chrome DevTools staggered offset math (non-overlapping, contiguous, 0..100%).
    let expectedOffset = 0
    for (const phase of result.phases) {
      assert.ok(
        Math.abs(phase.offsetPct - expectedOffset) <= 0.05,
        `expected phase ${phase.kind} offsetPct ~${expectedOffset}, got ${phase.offsetPct}`,
      )
      assert.ok(phase.widthPct > 0)
      expectedOffset += phase.widthPct
    }
    assert.ok(Math.abs(expectedOffset - 100) <= 0.2, `expected total width ~100%, got ${expectedOffset}`)

    assert.equal(result.subCommands.length, 2)
    assert.equal(result.subCommands[0]?.label, 'git diff --stat')
    assert.equal(result.subCommands[0]?.durationMs, 350)
    assert.equal(result.subCommands[1]?.label, 'npm run typecheck')
    assert.equal(result.subCommands[1]?.durationMs, 1020)
  }
})

test('surfaces non-execution overhead clearly when item span exceeds Wall time without surrounding timestamps', () => {
  const base = Date.parse('2026-12-09T11:00:00.000Z')
  const session = makeSession([
    {
      id: 'turn-overhead',
      state: 'completed',
      items: [
        {
          id: 'u-1',
          kind: 'user-message',
          text: 'Run script',
        },
        {
          id: 'exec-only',
          kind: 'tool',
          text: 'npm run build\nOutput:\nScript completed\nWall time 1.4 seconds',
          startedAt: isoAt(base, 0),
          completedAt: isoAt(base, 2600),
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            state: 'completed',
            name: 'functions / exec',
            exitCode: 0,
          },
        },
      ],
    },
  ])

  const wf = buildTraceWaterfall(session)
  const entry = wf.entries.find(e => e.stepId === 'exec-only')
  assert.ok(entry)
  const res = extractTraceTimingBreakdown({ entry, entries: wf.entries, session })
  assert.equal(res.hasTiming, true)
  assert.equal(res.source, 'mixed')
  assert.equal(res.totalMs, 2600)
  assert.deepEqual(
    res.phases.map(p => [p.kind, p.labelVariant ?? null, p.durationMs, p.source]),
    [
      ['execution-overhead', 'non-exec-overhead', 1200, 'derived'],
      ['tool-execution', null, 1400, 'measured'],
    ],
  )
})

test('coarse Wall time rounding jitter does not produce bogus negative or tiny overhead', () => {
  const base = Date.parse('2026-12-09T11:30:00.000Z')
  const session = makeSession([
    {
      id: 'turn-jitter',
      state: 'completed',
      items: [
        {
          id: 'exec-jitter',
          kind: 'tool',
          text: 'ls\nOutput:\nWall time 1.4 seconds',
          startedAt: isoAt(base, 0),
          completedAt: isoAt(base, 1435), // +35ms within 60ms 0.1s rounding tolerance
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            state: 'completed',
            name: 'functions / exec',
          },
        },
      ],
    },
  ])
  const wf = buildTraceWaterfall(session)
  const entry = wf.entries[0]
  assert.ok(entry)
  const res = extractTraceTimingBreakdown({ entry, entries: wf.entries, session })
  assert.equal(res.source, 'measured')
  assert.deepEqual(res.phases.map(p => [p.kind, p.durationMs]), [['tool-execution', 1400]])
})

test('reads explicit telemetry fields cleanly without double-counting item durationMs', () => {
  const session = makeSession([
    {
      id: 'turn-telemetry',
      state: 'completed',
      items: [
        {
          id: 'tool-explicit',
          kind: 'tool',
          text: 'search_files src/',
          durationMs: 3150,
          queueDurationMs: 250,
          generationDurationMs: 1100,
          executionDurationMs: 1450,
          handoffDurationMs: 350,
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            state: 'completed',
            name: 'search_files',
          },
        },
        {
          id: 'tool-nested-timing',
          kind: 'tool',
          text: 'read_file README.md',
          timing: {
            prepareDurationMs: 420,
            wall_time_seconds: 0.28,
          },
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            state: 'completed',
            name: 'read_file',
          },
        },
      ],
    },
  ])

  const wf = buildTraceWaterfall(session)
  const first = extractTraceTimingBreakdown({
    entry: wf.entries[0],
    entries: wf.entries,
    session,
  })
  assert.equal(first.hasTiming, true)
  assert.equal(first.source, 'measured')
  assert.equal(first.totalMs, 3150)
  assert.deepEqual(
    first.phases.map(p => [p.kind, p.durationMs, p.telemetryField]),
    [
      ['queue', 250, 'queueDurationMs'],
      ['model-generation', 1100, 'generationDurationMs'],
      ['tool-execution', 1450, 'executionDurationMs'],
      ['post-handoff', 350, 'handoffDurationMs'],
    ],
  )

  const second = extractTraceTimingBreakdown({
    entry: wf.entries[1],
    entries: wf.entries,
    session,
  })
  assert.equal(second.hasTiming, true)
  assert.equal(second.source, 'measured')
  assert.equal(second.totalMs, 700)
  assert.deepEqual(
    second.phases.map(p => [p.kind, p.durationMs, p.telemetryField]),
    [
      ['model-generation', 420, 'prepareDurationMs'],
      ['tool-execution', 280, 'wall_time_seconds'],
    ],
  )
})

test('handles parallel tool calls without negative durations and excludes multi-hour idle gaps', () => {
  const base = Date.parse('2026-12-09T12:00:00.000Z')
  const session = makeSession([
    {
      id: 'turn-parallel',
      state: 'completed',
      items: [
        {
          id: 'r-0',
          kind: 'reasoning',
          text: 'Dispatching two parallel searches',
          startedAt: isoAt(base, 0),
          completedAt: isoAt(base, 1000),
        },
        {
          id: 't-a',
          kind: 'tool',
          text: 'rg foo src',
          startedAt: isoAt(base, 1400),
          completedAt: isoAt(base, 3200),
          activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'tool', name: 'search / rg' },
        },
        {
          id: 't-b',
          kind: 'tool',
          text: 'rg bar src',
          startedAt: isoAt(base, 1500), // started BEFORE t-a completed (3200)
          completedAt: isoAt(base, 2600),
          activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'tool', name: 'search / rg' },
        },
        {
          id: 'a-1',
          kind: 'assistant-message',
          text: 'Done',
          startedAt: isoAt(base, 3800),
          completedAt: isoAt(base, 4500),
        },
      ],
    },
    {
      id: 'turn-idle',
      state: 'completed',
      items: [
        {
          id: 'u-idle',
          kind: 'user-message',
          text: 'Hello',
          startedAt: isoAt(base, 0),
        },
        {
          id: 't-idle',
          kind: 'tool',
          text: 'pwd',
          startedAt: isoAt(base, 3 * 3_600_000), // 3-hour idle gap must NOT be attributed to model generation
          completedAt: isoAt(base, 3 * 3_600_000 + 250),
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            name: 'functions / exec',
          },
        },
      ],
    },
  ])

  const wf = buildTraceWaterfall(session)
  const bEntry = wf.entries.find(e => e.stepId === 't-b')
  const aEntry = wf.entries.find(e => e.stepId === 't-a')
  const idleEntry = wf.entries.find(e => e.stepId === 't-idle')
  assert.ok(bEntry && aEntry && idleEntry)

  const bRes = extractTraceTimingBreakdown({ entry: bEntry, entries: wf.entries, session })
  assert.deepEqual(
    bRes.phases.map(p => [p.kind, p.durationMs]),
    [
      ['model-generation', 500], // 1500 - r-0.completedAt(1000), skipping overlapping t-a
      ['tool-execution', 1100],
      ['post-handoff', 1200], // a-1.startedAt(3800) - t-b.completedAt(2600)
    ],
  )

  const aRes = extractTraceTimingBreakdown({ entry: aEntry, entries: wf.entries, session })
  assert.deepEqual(
    aRes.phases.map(p => [p.kind, p.durationMs]),
    [
      ['model-generation', 400],
      ['tool-execution', 1800],
      ['post-handoff', 600], // a-1.startedAt(3800) - t-a.completedAt(3200), skipping concurrent t-b
    ],
  )

  const idleRes = extractTraceTimingBreakdown({ entry: idleEntry, entries: wf.entries, session })
  assert.deepEqual(
    idleRes.phases.map(p => [p.kind, p.durationMs]),
    [['tool-execution', 250]],
  )
})

test('reasoning and assistant entries with timing render TTFT and generation phases; untimed entries stay honestly unavailable', () => {
  const base = Date.parse('2026-12-09T13:00:00.000Z')
  const session = makeSession([
    {
      id: 'turn-msg',
      state: 'completed',
      items: [
        {
          id: 'r-timed',
          kind: 'reasoning',
          text: 'Thinking...',
          startedAt: isoAt(base, 0),
          completedAt: isoAt(base, 1500),
        },
        {
          id: 'a-timed',
          kind: 'assistant-message',
          text: 'Here is the answer.',
          startedAt: isoAt(base, 1900),
          completedAt: isoAt(base, 3100),
          firstTokenMs: 320,
        },
      ],
    },
    {
      id: 'turn-untimed',
      state: 'completed',
      items: [
        { id: 'u-none', kind: 'user-message', text: 'Run check' },
        {
          id: 'tool-none',
          kind: 'tool',
          text: 'git status\nOutput:\nnothing to commit',
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            state: 'completed',
            name: 'functions / exec',
          },
        },
      ],
    },
  ])

  const wf = buildTraceWaterfall(session)
  const assistantEntry = wf.entries.find(e => e.stepId === 'a-timed')
  const untimedTool = wf.entries.find(e => e.stepId === 'tool-none')
  const untimedUser = wf.entries.find(e => e.stepId === 'u-none')
  assert.ok(assistantEntry && untimedTool && untimedUser)

  const assistantRes = extractTraceTimingBreakdown({ entry: assistantEntry, entries: wf.entries, session })
  assert.equal(assistantRes.hasTiming, true)
  assert.deepEqual(
    assistantRes.phases.map(p => [p.kind, p.durationMs]),
    [
      ['model-generation', 400],
      ['first-token', 320],
      ['response-generation', 880],
    ],
  )

  const noneToolRes = extractTraceTimingBreakdown({ entry: untimedTool, entries: wf.entries, session })
  assert.equal(noneToolRes.hasTiming, false)
  assert.equal(noneToolRes.source, 'unavailable')
  assert.deepEqual(noneToolRes.phases, [])
  assert.deepEqual(noneToolRes.subCommands, [])
  assert.equal(noneToolRes.totalMs, 0)

  const noneUserRes = extractTraceTimingBreakdown({ entry: untimedUser, entries: wf.entries, session })
  assert.equal(noneUserRes.hasTiming, false)
  assert.equal(noneUserRes.source, 'unavailable')
})

test('TraceTimingBreakdown SSR renders staggered waterfall rows, sub-commands, and honest unavailable copy in zh/en', () => {
  const base = Date.parse('2026-12-09T14:00:00.000Z')
  const session = makeSession([
    {
      id: 'turn-ui',
      state: 'completed',
      items: [
        {
          id: 'r-ui',
          kind: 'reasoning',
          text: 'Plan command',
          startedAt: isoAt(base, 0),
          completedAt: isoAt(base, 900),
        },
        {
          id: 'exec-ui',
          kind: 'tool',
          text:
            'npm test\nOutput:\nScript completed\nWall time 1.4 seconds\n{"cmd": "node --test", "exit_code": 0, "wall_time_seconds": 1.35}',
          startedAt: isoAt(base, 2100),
          completedAt: isoAt(base, 3800),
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
          id: 'a-ui',
          kind: 'assistant-message',
          text: 'All green',
          startedAt: isoAt(base, 4300),
          completedAt: isoAt(base, 5000),
        },
      ],
    },
    {
      id: 'turn-empty',
      state: 'completed',
      items: [
        {
          id: 'exec-empty',
          kind: 'tool',
          text: 'echo ok\nOutput:\nok',
          activity: {
            contract: HISTORY_ACTIVITY_CONTRACT_V1,
            schemaVersion: 1,
            kind: 'tool',
            name: 'functions / exec',
          },
        },
      ],
    },
  ])

  const wf = buildTraceWaterfall(session)
  const execEntry = wf.entries.find(e => e.stepId === 'exec-ui')
  const emptyEntry = wf.entries.find(e => e.stepId === 'exec-empty')
  assert.ok(execEntry && emptyEntry)

  const zhHtml = renderToStaticMarkup(
    React.createElement(TraceTimingBreakdown, {
      t: makeT(0),
      entry: execEntry,
      entries: wf.entries,
      session,
    }),
  )
  assert.match(zhHtml, /data-trace-timing="true"/u)
  assert.match(zhHtml, /data-timing-source="mixed"/u)
  assert.match(zhHtml, /模型生成 \/ 发起/u)
  assert.match(zhHtml, /调度 \/ 封装开销/u)
  assert.match(zhHtml, /工具执行/u)
  assert.match(zhHtml, /结果回传 \/ 模型衔接/u)
  assert.match(zhHtml, /1\.4s/u)
  assert.match(zhHtml, /data-timing-subcommands="true"/u)
  assert.match(zhHtml, /node --test/u)

  const enEmptyHtml = renderToStaticMarkup(
    React.createElement(TraceTimingBreakdown, {
      t: makeT(1),
      entry: emptyEntry,
      entries: wf.entries,
      session,
    }),
  )
  assert.match(enEmptyHtml, /data-timing-source="unavailable"/u)
  assert.match(enEmptyHtml, /data-timing-unavailable="true"/u)
  assert.match(enEmptyHtml, /No phase timestamps or execution wall time/u)
})

test('CSS and TraceWaterfall drawer wiring follow organization guardrails (zero !important, reduced-motion, inspector-only wiring)', async () => {
  const [timingCss, waterfallTsx, tabsTsx] = await Promise.all([
    readFile(new URL('../src/trace-timing-breakdown.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall-inspector-tabs.tsx', import.meta.url), 'utf8'),
  ])

  assert.doesNotMatch(timingCss, /!important/iu, 'trace-timing-breakdown.css must never use !important')
  assert.match(timingCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/u)
  assert.ok(timingCss.split('\n').length <= 1000)
  assert.match(waterfallTsx, /<TraceTimingBreakdown\b/u)
  assert.match(waterfallTsx, /<TraceWaterfallInspectorTabs\b/u)
  assert.match(tabsTsx, /trace\.timing\.tab/u)
})
