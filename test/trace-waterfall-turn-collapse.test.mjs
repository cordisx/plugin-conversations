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
const { buildTraceWaterfall, formatWaterfallSummary, FULL_WATERFALL_RANGE } = await import(
  '../src/trace-waterfall-model.ts'
)
const {
  groupWaterfallEntriesByTurn,
  MAX_COLLAPSED_LANES,
  packTurnCollapsedLanes,
  WaterfallTurnBand,
} = await import('../src/trace-waterfall-turn-band.tsx')
const { TraceWaterfall } = await import('../src/trace-waterfall.tsx')

const zhDict = messages(0)
const enDict = messages(1)
const tZh = key => zhDict[key] ?? key
const tEn = key => enDict[key] ?? key

function makeParallelTurnSession() {
  const t0 = Date.parse('2026-12-15T10:00:00.000Z')
  const t1 = t0 + 3_600_000
  const iso = ms => new Date(ms).toISOString()
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-turn-collapse-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Turn Collapse & Swimlane Test',
    state: 'active',
    turns: [
      {
        id: 'turn-1',
        state: 'completed',
        startedAt: iso(t0),
        completedAt: iso(t0 + 20_000),
        items: [
          {
            id: 'u-1',
            kind: 'user-message',
            text: 'Run parallel checks',
            startedAt: iso(t0),
            completedAt: iso(t0 + 1_000),
          },
          // Four overlapping parallel tool calls between +1s and +11s -> packed across at most 3 swimlanes
          ...Array.from({ length: 4 }, (_, i) => ({
            id: `p-${i}`,
            kind: 'tool',
            text: `check ${i}`,
            startedAt: iso(t0 + 1_000 + i * 500),
            completedAt: iso(t0 + 11_000 + i * 500),
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: i === 2 ? 'failed' : 'completed',
              name: `tool_${i}`,
              exitCode: i === 2 ? 1 : 0,
            },
          })),
          {
            id: 'a-1',
            kind: 'assistant-message',
            text: 'Checks complete',
            startedAt: iso(t0 + 15_000),
            completedAt: iso(t0 + 20_000),
          },
        ],
      },
      {
        id: 'turn-2',
        state: 'completed',
        startedAt: iso(t1),
        completedAt: iso(t1 + 10_000),
        items: [
          {
            id: 'u-2',
            kind: 'user-message',
            text: 'Follow up',
            startedAt: iso(t1),
            completedAt: iso(t1 + 2_000),
          },
          {
            id: 'a-2',
            kind: 'assistant-message',
            text: 'Done',
            startedAt: iso(t1 + 6_000),
            completedAt: iso(t1 + 10_000),
          },
        ],
      },
    ],
  }
}

test('formatWaterfallSummary omits leading item count and renders only tokens and duration', () => {
  assert.equal(formatWaterfallSummary(23_100, 6_360_000), '~23.1k tok · 1h 46m')
  assert.equal(formatWaterfallSummary(450, undefined), '~450 tok')
  assert.doesNotMatch(formatWaterfallSummary(23_100, 6_360_000), /\//u)
  assert.doesNotMatch(formatWaterfallSummary(23_100, 6_360_000), /项|items/iu)
})

test('packTurnCollapsedLanes keeps non-overlapping items on 1 lane and overlapping parallel calls within 1..3 lanes', () => {
  const wf = buildTraceWaterfall(makeParallelTurnSession())
  const groups = groupWaterfallEntriesByTurn(wf.entries)
  assert.equal(groups.length, 2)

  // Turn 2 has two disjoint sequential entries -> single lane
  const turn2Packed = packTurnCollapsedLanes(groups[1].entries, FULL_WATERFALL_RANGE, 'turn')
  assert.equal(turn2Packed.laneCount, 1)
  assert.equal(turn2Packed.segments.length, 2)
  assert.ok(turn2Packed.segments.every(seg => seg.lane === 0))

  // Turn 1 has 4 overlapping parallel tool calls -> capped at MAX_COLLAPSED_LANES (3)
  const turn1Packed = packTurnCollapsedLanes(groups[0].entries, FULL_WATERFALL_RANGE, 'turn')
  assert.equal(turn1Packed.segments.length, 6)
  assert.ok(turn1Packed.laneCount >= 2 && turn1Packed.laneCount <= MAX_COLLAPSED_LANES)
  assert.ok(turn1Packed.segments.every(seg => seg.lane >= 0 && seg.lane < MAX_COLLAPSED_LANES))

  // Session mode also packs every entry accurately
  const turn1SessionPacked = packTurnCollapsedLanes(groups[0].entries, FULL_WATERFALL_RANGE, 'session')
  assert.equal(turn1SessionPacked.segments.length, 6)
  assert.ok(turn1SessionPacked.laneCount >= 1 && turn1SessionPacked.laneCount <= MAX_COLLAPSED_LANES)
})

test('WaterfallTurnBand renders chevron toggle, collapsed inline clickable bars, and clean session-mode header', () => {
  const wf = buildTraceWaterfall(makeParallelTurnSession())
  const [turn1] = groupWaterfallEntriesByTurn(wf.entries)
  const span1 = wf.turnSpans.find(s => s.turnId === turn1.turnId)

  // Collapsed in per-turn mode: renders chevron aria-expanded=false + clickable inline track with all 6 segments
  const collapsedHtml = renderToStaticMarkup(
    React.createElement(WaterfallTurnBand, {
      t: tZh,
      group: turn1,
      turnSpan: span1,
      axisMode: 'turn',
      range: FULL_WATERFALL_RANGE,
      isCollapsed: true,
      selectedEntryId: turn1.entries[3].id,
      projectedRowGaps: [],
      onToggleTurn: () => {},
      onSelectEntry: () => {},
      onHoverEntry: () => {},
      onHoverLeave: () => {},
    }),
  )
  assert.match(collapsedHtml, /data-collapsed="true"/u)
  assert.match(collapsedHtml, /data-wf-turn-toggle="turn-1"/u)
  assert.match(collapsedHtml, /aria-expanded="false"/u)
  assert.match(collapsedHtml, /data-wf-collapsed-track="turn-1"/u)
  assert.equal((collapsedHtml.match(/class="cx-wf-turn-collapsed-seg"/gu) ?? []).length, 6)
  assert.match(collapsedHtml, /data-tone="error"/u)
  assert.match(collapsedHtml, /data-selected="true"/u)

  // Expanded in session mode: renders clean turn band WITHOUT conflicting per-turn 0ms..dur ticks
  const sessionExpandedHtml = renderToStaticMarkup(
    React.createElement(WaterfallTurnBand, {
      t: tZh,
      group: turn1,
      turnSpan: span1,
      axisMode: 'session',
      range: FULL_WATERFALL_RANGE,
      isCollapsed: false,
      projectedRowGaps: [],
      onToggleTurn: () => {},
      onSelectEntry: () => {},
      onHoverEntry: () => {},
      onHoverLeave: () => {},
    }),
  )
  assert.match(sessionExpandedHtml, /aria-expanded="true"/u)
  assert.match(sessionExpandedHtml, /class="cx-wf-turn-band-track"/u)
  assert.doesNotMatch(sessionExpandedHtml, /class="cx-wf-turn-band-ruler"/u)
  assert.doesNotMatch(sessionExpandedHtml, /0ms/u)
})

test('TraceWaterfall SSR renders collapse-all button and token-only summary without item count', () => {
  const wf = buildTraceWaterfall(makeParallelTurnSession())
  const zhHtml = renderToStaticMarkup(
    React.createElement(TraceWaterfall, {
      t: tZh,
      waterfall: wf,
      sessionId: 'sess-turn-collapse-1',
      totalSpanMs: wf.totalSpanMs,
      narrow: false,
      onToolFilterChange: () => {},
      onSelectTurn: () => {},
      onLocateStepInChat: () => {},
      onCopyText: () => {},
    }),
  )
  assert.match(zhHtml, /data-wf-toggle-all-turns="true"/u)
  assert.match(zhHtml, /折叠轮次/u)
  assert.match(zhHtml, /class="cx-wf-summary">~[^<]+tok/u)
  assert.doesNotMatch(zhHtml, /class="cx-wf-summary">[^<]*\d+\s*\/\s*\d+/u)

  const enHtml = renderToStaticMarkup(
    React.createElement(TraceWaterfall, {
      t: tEn,
      waterfall: wf,
      sessionId: 'sess-turn-collapse-1',
      totalSpanMs: wf.totalSpanMs,
      narrow: false,
      onToolFilterChange: () => {},
      onSelectTurn: () => {},
      onLocateStepInChat: () => {},
      onCopyText: () => {},
    }),
  )
  assert.match(enHtml, /Collapse turns/u)
})

test('turn collapse source and stylesheet guardrails stay valid', async () => {
  const [wfSrc, bandSrc, axisCss] = await Promise.all([
    readFile(new URL('../src/trace-waterfall.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall-turn-band.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall-turn-axis.css', import.meta.url), 'utf8'),
  ])
  assert.ok(
    wfSrc.split('\n').length <= 1000,
    `src/trace-waterfall.tsx must stay <= 1000 lines (${wfSrc.split('\n').length})`,
  )
  assert.match(bandSrc, /event\.stopPropagation\(\)/u)
  assert.match(axisCss, /min-width:\s*6px;/u)
  assert.doesNotMatch(axisCss, /!important/u)
  assert.match(axisCss, /\.cx-wf-turn-collapsed-seg:focus-visible/u)
  assert.match(axisCss, /prefers-reduced-motion:\s*reduce/u)
})
