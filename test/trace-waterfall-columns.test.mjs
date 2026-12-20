import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const { buildTraceWaterfall } = await import('../src/trace-waterfall-model.ts')
const {
  applyWaterfallColumnFiltersAndSort,
  collectColumnFacetCounts,
  EMPTY_WATERFALL_COLUMN_FILTERS,
  hasActiveColumnFilters,
  isColumnFilterActive,
  isTurnGroupedSort,
  resetSingleColumnFilter,
  resolveEffectiveCategoryFilter,
} = await import('../src/trace-waterfall-columns.ts')

function makeSampleSession() {
  const t0 = Date.parse('2026-12-10T09:00:00.000Z')
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-cols-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Column Sort & Filter Test',
    state: 'active',
    turns: [
      {
        id: 'turn-1',
        state: 'completed',
        items: [
          {
            id: 'u-1',
            kind: 'user-message',
            text: 'Check workspace files',
            startedAt: new Date(t0).toISOString(),
            completedAt: new Date(t0 + 200).toISOString(),
          },
          {
            id: 'r-1',
            kind: 'reasoning',
            text: 'Plan search',
            startedAt: new Date(t0 + 200).toISOString(),
            completedAt: new Date(t0 + 1_400).toISOString(),
          },
          {
            id: 't-1',
            kind: 'tool',
            text: 'cat big.log\nOutput:\n' + 'x'.repeat(16_000),
            startedAt: new Date(t0 + 1_400).toISOString(),
            completedAt: new Date(t0 + 6_800).toISOString(),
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
            id: 't-2',
            kind: 'tool',
            text: 'rg src/',
            startedAt: new Date(t0 + 6_800).toISOString(),
            completedAt: new Date(t0 + 6_860).toISOString(),
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'completed',
              name: 'search / rg',
              exitCode: 0,
            },
          },
          {
            id: 'a-1',
            kind: 'assistant-message',
            text: 'Found issue in big.log',
            // Intentionally untimed item to verify untimed items stay after timed items on time sort
          },
        ],
      },
    ],
  }
}

test('applyWaterfallColumnFiltersAndSort sorts and filters all 5 columns accurately', () => {
  const wf = buildTraceWaterfall(makeSampleSession())
  assert.equal(wf.entries.length, 5)

  // Default order keeps chronological items
  const def = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: EMPTY_WATERFALL_COLUMN_FILTERS,
    sort: null,
  })
  assert.deepEqual(def.map(e => e.stepId), ['u-1', 'r-1', 't-1', 't-2', 'a-1'])

  // Sort by name asc / desc
  const byNameAsc = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: EMPTY_WATERFALL_COLUMN_FILTERS,
    sort: { column: 'name', direction: 'asc' },
  })
  assert.equal(byNameAsc[0]?.name, 'Assistant reply')
  const byNameDesc = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: EMPTY_WATERFALL_COLUMN_FILTERS,
    sort: { column: 'name', direction: 'desc' },
  })
  assert.equal(byNameDesc[0]?.name, 'User message')

  // Sort by size desc puts heavy 16KB tool first
  const bySizeDesc = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: EMPTY_WATERFALL_COLUMN_FILTERS,
    sort: { column: 'size', direction: 'desc' },
  })
  assert.equal(bySizeDesc[0]?.stepId, 't-1')

  // Sort by time asc & desc keep untimed entry ('a-1') at the bottom
  const byTimeAsc = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: EMPTY_WATERFALL_COLUMN_FILTERS,
    sort: { column: 'time', direction: 'asc' },
  })
  assert.equal(byTimeAsc[0]?.stepId, 't-2') // 60ms fastest
  assert.equal(byTimeAsc[byTimeAsc.length - 1]?.stepId, 'a-1')
  const byTimeDesc = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: EMPTY_WATERFALL_COLUMN_FILTERS,
    sort: { column: 'time', direction: 'desc' },
  })
  assert.equal(byTimeDesc[0]?.stepId, 't-1') // 5400ms slowest
  assert.equal(byTimeDesc[byTimeDesc.length - 1]?.stepId, 'a-1')

  // Sort by status asc puts failed ahead of completed
  const byStatusAsc = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: EMPTY_WATERFALL_COLUMN_FILTERS,
    sort: { column: 'status', direction: 'asc' },
  })
  assert.equal(byStatusAsc[0]?.status, 'failed')

  // Filter: nameQuery + toolNames
  const byNameFilter = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: { ...EMPTY_WATERFALL_COLUMN_FILTERS, nameQuery: 'big.log' },
  })
  assert.deepEqual(byNameFilter.map(e => e.stepId), ['t-1', 'a-1'])

  const byToolNames = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: { ...EMPTY_WATERFALL_COLUMN_FILTERS, toolNames: ['search / rg'] },
  })
  assert.deepEqual(byToolNames.map(e => e.stepId), ['t-2'])

  // Filter: status
  const byStatus = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: { ...EMPTY_WATERFALL_COLUMN_FILTERS, statuses: ['failed'] },
  })
  assert.deepEqual(byStatus.map(e => e.stepId), ['t-1'])

  // Filter: type (error includes failed tool; reasoning matches reasoning)
  const byErrCat = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: { ...EMPTY_WATERFALL_COLUMN_FILTERS, categories: ['error'] },
  })
  assert.deepEqual(byErrCat.map(e => e.stepId), ['t-1'])

  // Filter: minTokens (>= 1k tok)
  const byMinTok = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: { ...EMPTY_WATERFALL_COLUMN_FILTERS, minTokens: 1000 },
  })
  assert.deepEqual(byMinTok.map(e => e.stepId), ['t-1'])

  // Filter: minDurationMs (>= 1s)
  const byMinDur = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: { ...EMPTY_WATERFALL_COLUMN_FILTERS, minDurationMs: 1000 },
  })
  assert.deepEqual(byMinDur.map(e => e.stepId), ['r-1', 't-1'])
})

test('trigger column supports turn-desc (grouped #N→#1, intra-turn asc) and node-desc (global reverse)', () => {
  const t0 = Date.parse('2026-12-10T09:00:00.000Z')
  const t1 = t0 + 12_000
  const t2 = t0 + 25_000
  const multiTurnSession = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-trigger-sort' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Trigger Sort Test',
    state: 'active',
    turns: [
      {
        id: 'turn-1',
        state: 'completed',
        items: [
          {
            id: 'u-1',
            kind: 'user-message',
            text: 'First turn prompt',
            startedAt: new Date(t0).toISOString(),
            completedAt: new Date(t0 + 200).toISOString(),
          },
          {
            id: 'r-1',
            kind: 'reasoning',
            text: 'First turn plan',
            startedAt: new Date(t0 + 200).toISOString(),
            completedAt: new Date(t0 + 1000).toISOString(),
          },
          {
            id: 'a-1',
            kind: 'assistant-message',
            text: 'First turn reply',
            startedAt: new Date(t0 + 1000).toISOString(),
            completedAt: new Date(t0 + 2000).toISOString(),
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
            text: 'Instant turn prompt',
            startedAt: new Date(t1).toISOString(),
            completedAt: new Date(t1).toISOString(),
          },
          {
            id: 'a-2',
            kind: 'assistant-message',
            text: 'Instant turn reply',
            startedAt: new Date(t1).toISOString(),
            completedAt: new Date(t1).toISOString(),
          },
        ],
      },
      {
        id: 'turn-3',
        state: 'completed',
        items: [
          {
            id: 'u-3',
            kind: 'user-message',
            text: 'Latest turn prompt',
            startedAt: new Date(t2).toISOString(),
            completedAt: new Date(t2 + 500).toISOString(),
          },
          {
            id: 't-3',
            kind: 'tool',
            text: 'rg src/',
            startedAt: new Date(t2 + 500).toISOString(),
            completedAt: new Date(t2 + 1500).toISOString(),
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'completed',
              name: 'search / rg',
              exitCode: 0,
            },
          },
          {
            id: 'a-3',
            kind: 'assistant-message',
            text: 'Latest turn reply',
            startedAt: new Date(t2 + 1500).toISOString(),
            completedAt: new Date(t2 + 2500).toISOString(),
          },
        ],
      },
    ],
  }

  const wf = buildTraceWaterfall(multiTurnSession)
  assert.deepEqual(wf.entries.map(e => e.stepId), ['u-1', 'r-1', 'a-1', 'u-2', 'a-2', 'u-3', 't-3', 'a-3'])

  // 1. Default ascending keeps #1 -> #2 -> #3 and preserves turn grouping
  assert.equal(isTurnGroupedSort(null), true)
  const def = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: EMPTY_WATERFALL_COLUMN_FILTERS,
    sort: null,
  })
  assert.deepEqual(def.map(e => e.stepId), ['u-1', 'r-1', 'a-1', 'u-2', 'a-2', 'u-3', 't-3', 'a-3'])

  // 2. Turn descending: #3 -> #2 -> #1, with steps inside each turn still chronological ascending
  const turnDescSort = { column: 'trigger', direction: 'turn-desc' }
  assert.equal(isTurnGroupedSort(turnDescSort), true)
  const byTurnDesc = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: EMPTY_WATERFALL_COLUMN_FILTERS,
    sort: turnDescSort,
  })
  assert.deepEqual(byTurnDesc.map(e => e.stepId), ['u-3', 't-3', 'a-3', 'u-2', 'a-2', 'u-1', 'r-1', 'a-1'])

  // 3. Node descending: every single step globally reversed (including 0ms equal-timestamp steps in turn 2)
  const nodeDescSort = { column: 'trigger', direction: 'node-desc' }
  assert.equal(isTurnGroupedSort(nodeDescSort), false)
  const byNodeDesc = applyWaterfallColumnFiltersAndSort(wf.entries, {
    columnFilters: EMPTY_WATERFALL_COLUMN_FILTERS,
    sort: nodeDescSort,
  })
  assert.deepEqual(byNodeDesc.map(e => e.stepId), ['a-3', 't-3', 'u-3', 'a-2', 'u-2', 'a-1', 'r-1', 'u-1'])

  // Trigger column is sort-only: filter helpers never leak time/other filter state onto it
  const dirty = { ...EMPTY_WATERFALL_COLUMN_FILTERS, minDurationMs: 1000, statuses: ['failed'] }
  assert.equal(isColumnFilterActive(dirty, 'trigger'), false)
  assert.deepEqual(resetSingleColumnFilter(dirty, 'trigger'), dirty)
})

test('collectColumnFacetCounts, active-state helpers, and CSS/source contracts stay valid', async () => {
  const wf = buildTraceWaterfall(makeSampleSession())
  const facets = collectColumnFacetCounts(wf.entries)
  assert.equal(facets.statusCounts.failed, 1)
  assert.equal(facets.statusCounts.completed, 4)
  assert.equal(facets.categoryCounts.error, 1)
  assert.equal(facets.categoryCounts.reasoning, 1)
  assert.equal(facets.categoryCounts.tool, 2)
  assert.ok(facets.topNames.length === 5)

  assert.deepEqual(resolveEffectiveCategoryFilter([], 'tool'), ['tool', 'notable-tool'])
  assert.deepEqual(resolveEffectiveCategoryFilter(['reasoning'], 'tool'), ['reasoning'])

  const dirty = { ...EMPTY_WATERFALL_COLUMN_FILTERS, minDurationMs: 1000, statuses: ['failed'] }
  assert.equal(hasActiveColumnFilters(dirty), true)
  assert.equal(isColumnFilterActive(dirty, 'time'), true)
  assert.equal(isColumnFilterActive(dirty, 'status'), true)
  assert.equal(isColumnFilterActive(dirty, 'size'), false)
  assert.equal(isColumnFilterActive(dirty, 'type', 'error'), true)
  const clearedTime = resetSingleColumnFilter(dirty, 'time')
  assert.equal(clearedTime.minDurationMs, 0)
  assert.deepEqual(clearedTime.statuses, ['failed'])

  const [wfSrc, menuSrc, menuCss] = await Promise.all([
    readFile(new URL('../src/trace-waterfall.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall-column-menu.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall-column-menu.css', import.meta.url), 'utf8'),
  ])

  assert.ok(wfSrc.split('\n').length <= 1000, 'src/trace-waterfall.tsx must stay <= 1000 lines')
  assert.ok(menuSrc.split('\n').length <= 1000, 'src/trace-waterfall-column-menu.tsx must stay <= 1000 lines')
  assert.doesNotMatch(menuCss, /!important/u)
  assert.match(menuCss, /:focus-visible/u)
  assert.match(menuCss, /prefers-reduced-motion:\s*reduce/u)
  assert.match(wfSrc, /<TraceWaterfallColumnMenu\b/u)
  assert.match(wfSrc, /<ColumnHeaderControl\b/u)
  assert.match(wfSrc, /<ColumnMenuTriggerButton\b/u)
  assert.match(wfSrc, /column='trigger'/u)
})
