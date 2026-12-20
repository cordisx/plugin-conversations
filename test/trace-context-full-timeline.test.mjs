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

function installMemoryLocalStorage() {
  const store = new Map()
  const storage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => {
      store.set(String(key), String(val))
    },
    removeItem: key => {
      store.delete(String(key))
    },
    clear: () => {
      store.clear()
    },
    key: index => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size
    },
  }
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: storage,
    writable: true,
  })
  return {
    store,
    restore() {
      if (prevDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', prevDescriptor)
      } else {
        delete globalThis.localStorage
      }
    },
  }
}

const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const { parseSessionTimelineIndex } = await import('../src/timeline-index.ts')
const { analyzeSessionTrace } = await import('../src/trace-analytics.ts')
const {
  areTurnsCached,
  cacheCompletedTurns,
  getCachedCompletedTurn,
  getCachedCompletedTurnsMap,
  readCachedTimelineIndex,
  resetTraceContextCacheForTests,
  timelineIndexHasContextMetrics,
  writeCachedTimelineIndex,
} = await import('../src/trace-context-cache.ts')
const { buildContextChartBars } = await import('../src/trace-context-full-timeline.ts')
const { buildTraceContextTimeline } = await import('../src/trace-context-model.ts')
const {
  assessCompactionBackfillState,
  resolveStableSelectedPointIndex,
} = await import('../src/use-trace-context-backfill.ts')

function makeTurn(index, opts = {}) {
  const tsBase = Date.parse('2026-12-20T10:00:00.000Z') + index * 60_000
  const items = [
    {
      id: `u-${index}`,
      kind: 'user-message',
      text: `User request for turn ${index}`,
      startedAt: new Date(tsBase).toISOString(),
    },
  ]
  if (opts.withCompaction) {
    items.push({
      id: `cmp-${index}`,
      kind: 'unknown',
      text: `Compaction summary at turn ${index}`,
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'compaction',
        state: 'completed',
      },
      startedAt: new Date(tsBase + 5_000).toISOString(),
    })
  }
  if (opts.withTool) {
    items.push({
      id: `t-${index}`,
      kind: 'tool',
      text: `read_file src/module-${index}.ts\nOutput:\nexport const value${index} = ${index}`,
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'completed',
        name: 'read_file',
        exitCode: 0,
      },
      startedAt: new Date(tsBase + 10_000).toISOString(),
    })
  }
  items.push({
    id: `a-${index}`,
    kind: 'assistant-message',
    text: `Assistant reply for turn ${index}`,
    startedAt: new Date(tsBase + 20_000).toISOString(),
  })
  return {
    id: `turn-${index}`,
    state: opts.state ?? 'completed',
    startedAt: new Date(tsBase).toISOString(),
    ...(opts.usage ? { usage: opts.usage } : {}),
    items,
  }
}

function make200Index({ withMetrics = true, compactionTurns = [22, 54, 89, 123, 156, 185, 194] } = {}) {
  const compactionSet = new Set(compactionTurns)
  const turns = []
  let activeTok = 18_000
  for (let i = 1; i <= 200; i += 1) {
    const isCompaction = compactionSet.has(i)
    if (isCompaction) {
      activeTok = 24_000
    } else if (i === 88) {
      // Peak occurs on unloaded turn #88!
      activeTok = 242_000
    } else {
      activeTok = Math.min(220_000, activeTok + 5_200)
    }
    const ts = new Date(Date.parse('2026-12-20T10:00:00.000Z') + i * 60_000).toISOString()
    turns.push({
      index: i,
      turnId: `turn-${i}`,
      messageId: `u-${i}`,
      preview: `Turn ${i} preview text`,
      timestamp: ts,
      cursor: `cur-${i}`,
      ...(withMetrics
        ? {
          activeContextTokens: activeTok,
          contextWindow: 258_400,
          ...(isCompaction ? { isCompaction: true, compactionCount: 1 } : {}),
        }
        : {}),
    })
  }
  return parseSessionTimelineIndex({ totalTurns: 200, turns })
}

function makeSession(turns, overrides = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-full-200' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Full 200-turn Session',
    state: 'active',
    ...overrides,
    turns,
  }
}

test('full 200-turn timeline with 20 loaded tail turns preserves #1..#200 numbering, all 7 compactions, and unloaded peak', () => {
  const index = make200Index()
  assert.ok(index)
  assert.equal(timelineIndexHasContextMetrics(index), true)

  const tailTurns = []
  for (let i = 181; i <= 200; i += 1) {
    tailTurns.push(makeTurn(i, {
      withTool: true,
      withCompaction: i === 185 || i === 194,
      ...(i === 181
        ? { usage: { inputTokens: 145_000, outputTokens: 200, totalTokens: 145_200, contextWindow: 258_400 } }
        : {}),
    }))
  }

  const session = makeSession(tailTurns, {
    hasOlderTurns: true,
    nextBeforeCursor: 'cur-181',
    totalTurnCount: 200,
    timelineIndex: index,
    contextSources: [
      {
        id: 'src-sys',
        category: 'base-instructions',
        label: 'Base instructions',
        byteSize: 16_000,
        estTokens: 4_000,
        content: 'System prompt.',
      },
    ],
  })

  const timeline = buildTraceContextTimeline(session, analyzeSessionTrace(session), undefined, {
    timelineIndex: index,
  })

  assert.equal(timeline.isFullSession, true)
  assert.equal(timeline.totalTurns, 200)
  assert.equal(timeline.loadedTurnCount, 20)
  assert.equal(timeline.summaryTurnCount, 180)
  assert.equal(timeline.points[0].turnNumber, 1)
  assert.equal(timeline.points.at(-1).turnNumber, 200)

  // All 7 real compactions visible (5 unloaded + 2 loaded)
  assert.equal(timeline.compactionPointIndices.length, 7)
  const compactionTurns = timeline.compactionPointIndices.map(idx => timeline.points[idx].turnNumber)
  assert.deepEqual(compactionTurns, [22, 54, 89, 123, 156, 185, 194])

  // Peak accurately captured on unloaded turn #88!
  assert.equal(timeline.peakTurnNumber, 88)
  assert.equal(timeline.peakActiveTokens, 242_000)

  // Unloaded turn #42 exposes lightweight isSummaryOnly snapshot with preview & timestamp
  const pt42 = timeline.points.find(p => p.turnNumber === 42)
  assert.ok(pt42)
  assert.equal(pt42.isSummaryOnly, true)
  assert.equal(pt42.hasTokenEstimate, true)
  assert.equal(pt42.preview, 'Turn 42 preview text')
  assert.ok(pt42.timeLabel)
  const snap42 = timeline.snapshotAt(pt42.index)
  assert.equal(snap42.isSummaryOnly, true)
  assert.equal(snap42.items.length, 0)
  assert.equal(snap42.activeTokens, pt42.activeTokens)

  // Loaded tail turn #181 retains true global number #181 (NOT #1!) and detailed chunks
  const pts181 = timeline.points.filter(p => p.turnNumber === 181)
  assert.ok(pts181.length >= 3)
  assert.equal(pts181.every(p => !p.isSummaryOnly), true)
  const snap181 = timeline.snapshotAt(pts181.at(-1).index)
  assert.equal(snap181.isSummaryOnly, undefined)
  assert.ok(snap181.items.some(i => i.turnNumber === 181 && i.stepId === 't-181'))

  // Chart bar builder marks summary-only bars and compaction bars accurately
  const bars = buildContextChartBars({
    points: timeline.points,
    maxBars: 104,
    chartScaleMax: 258_400,
    clampedIndex: timeline.points.length - 1,
  })
  assert.equal(bars.length, 104)
  assert.ok(bars.some(b => b.isSummaryOnly))
  assert.ok(bars.some(b => b.isCompaction))
  assert.ok(bars.some(b => b.isPeak))
})

test('isolated on-demand cached historical turn renders full detail without leaking into loaded tail window', () => {
  resetTraceContextCacheForTests()
  const sessionKey = 'openai:sess-full-200'
  const index = make200Index()
  const cachedTurn42 = makeTurn(42, { withTool: true })
  cacheCompletedTurns(sessionKey, [cachedTurn42])

  const tailTurns = []
  for (let i = 181; i <= 200; i += 1) {
    tailTurns.push(makeTurn(i, {
      withTool: true,
      ...(i === 181
        ? { usage: { inputTokens: 80_000, outputTokens: 200, totalTokens: 80_200, contextWindow: 258_400 } }
        : {}),
    }))
  }
  const session = makeSession(tailTurns, { hasOlderTurns: true, totalTurnCount: 200, timelineIndex: index })
  const timeline = buildTraceContextTimeline(session, analyzeSessionTrace(session), undefined, {
    timelineIndex: index,
    cachedTurns: getCachedCompletedTurnsMap(sessionKey),
  })

  // Turn #42 upgraded from summary to full step detail
  const pts42 = timeline.points.filter(p => p.turnNumber === 42)
  assert.ok(pts42.length >= 3)
  assert.equal(pts42.every(p => !p.isSummaryOnly), true)
  const snap42 = timeline.snapshotAt(pts42.at(-1).index)
  assert.ok(snap42.items.some(i => i.stepId === 't-42'))

  // Turn #42's chunks MUST NOT leak into tail turn #181 or #200!
  const pt200 = timeline.points.at(-1)
  const snap200 = timeline.snapshotAt(pt200.index)
  assert.equal(snap200.items.some(i => i.turnId === 'turn-42' || i.stepId === 't-42'), false)
  assert.ok(snap200.items.some(i => i.turnId === 'turn-200'))
})

test('lightweight timelineIndex cache persists across memory resets and enforces max 20 sessions LRU', () => {
  const mem = installMemoryLocalStorage()
  try {
    resetTraceContextCacheForTests()
    const index = make200Index()
    assert.ok(index)
    writeCachedTimelineIndex('codex-local', 'openai:sess-persist', index)

    // Write a partial refresh missing activeContextTokens -> previously cached metrics MUST be preserved!
    const stripped = parseSessionTimelineIndex({
      totalTurns: 200,
      turns: index.turns.map(t => ({
        index: t.index,
        turnId: t.turnId,
        preview: t.preview,
      })),
    })
    const merged = writeCachedTimelineIndex('codex-local', 'openai:sess-persist', stripped)
    assert.equal(merged.turns[87].activeContextTokens, 242_000)
    assert.equal(merged.turns[21].isCompaction, true)
    assert.equal(merged.turns[21].compactionCount, 1)

    // Simulate page reload by clearing memory caches only (keeping localStorage intact).
    const saved = new Map(mem.store)
    resetTraceContextCacheForTests()
    for (const [k, v] of saved) mem.store.set(k, v)

    const restored = readCachedTimelineIndex('codex-local', 'openai:sess-persist')
    assert.ok(restored)
    assert.equal(restored.totalTurns, 200)
    assert.equal(restored.turns.length, 200)
    assert.equal(restored.turns[87].activeContextTokens, 242_000)
    assert.equal(restored.turns[21].isCompaction, true)
    assert.equal(restored.turns[0].cursor, 'cur-1')

    // Bounded to max 20 sessions in localStorage
    for (let s = 1; s <= 25; s += 1) {
      writeCachedTimelineIndex('codex-local', `openai:sess-${s}`, {
        totalTurns: 2,
        turns: [
          { index: 1, turnId: `t-${s}-1`, preview: `S${s}`, activeContextTokens: 1000 * s },
          { index: 2, turnId: `t-${s}-2`, preview: `S${s}`, activeContextTokens: 1500 * s },
        ],
      })
    }
    const rawKey = [...mem.store.keys()].find(k => k.includes('timeline-index'))
    assert.ok(rawKey)
    const parsedStore = JSON.parse(mem.store.get(rawKey))
    assert.ok(parsedStore.length <= 20)
    assert.equal(parsedStore.some(e => e.sessionKey === 'openai:sess-25'), true)
  } finally {
    resetTraceContextCacheForTests()
    mem.restore()
  }
})

test('completed turns cache skips in-progress turns and enables zero-refetch revisits', () => {
  resetTraceContextCacheForTests()
  const sessionKey = 'openai:sess-turns'
  const doneTurn = makeTurn(10, { state: 'completed' })
  const liveTurn = makeTurn(11, { state: 'in-progress' })
  const stored = cacheCompletedTurns(sessionKey, [doneTurn, liveTurn])
  assert.equal(stored, 1)
  assert.equal(getCachedCompletedTurn(sessionKey, 'turn-10')?.id, 'turn-10')
  assert.equal(getCachedCompletedTurn(sessionKey, 'turn-11'), undefined)
  assert.equal(areTurnsCached(sessionKey, ['turn-10']), true)
  assert.equal(areTurnsCached(sessionKey, ['turn-10', 'turn-11']), false)
  assert.equal(areTurnsCached(sessionKey, ['turn-10', 'turn-11'], new Set(['turn-11'])), true)
})

test('stable playhead anchors on turnId when an unloaded summary bar upgrades to detailed step points', () => {
  const before = [
    { id: 'pt:summary:turn-41', turnId: 'turn-41' },
    { id: 'pt:summary:turn-42', turnId: 'turn-42' },
    { id: 'pt:summary:turn-43', turnId: 'turn-43' },
  ]
  const after = [
    { id: 'pt:summary:turn-41', turnId: 'turn-41' },
    { id: 'pt:turn-42:u-42', turnId: 'turn-42' },
    { id: 'pt:turn-42:t-42', turnId: 'turn-42' },
    { id: 'pt:turn-42:a-42', turnId: 'turn-42' },
    { id: 'pt:summary:turn-43', turnId: 'turn-43' },
  ]
  const stabilized = resolveStableSelectedPointIndex({
    points: after,
    anchor: { pointId: before[1].id, turnId: 'turn-42', isAtLatest: false },
    fallbackIndex: 1,
  })
  // Anchors cleanly onto turn-42's final step point (index 3)
  assert.equal(stabilized, 3)
  assert.equal(after[stabilized].turnId, 'turn-42')
})

test('assessCompactionBackfillState avoids redundant fetches using timelineIndex compaction positions', () => {
  // 1. Index shows latest compaction is at turn #185 and turn #185 is already loaded (even without compaction item)
  const indexWith185 = make200Index({ compactionTurns: [22, 185] })
  const sessionWith185 = makeSession([makeTurn(184), makeTurn(185), makeTurn(186)], { timelineIndex: indexWith185 })
  const loadedCheck = assessCompactionBackfillState(sessionWith185, indexWith185)
  assert.equal(loadedCheck.shouldStop, true)
  assert.equal(loadedCheck.reason, 'index-compaction-loaded')

  // 2. Index shows latest compaction at turn #120 which is older than loaded #181..#200 -> should backfill
  const indexOlder = make200Index({ compactionTurns: [22, 120] })
  const sessionTail = makeSession([makeTurn(181), makeTurn(182)], { timelineIndex: indexOlder })
  const olderCheck = assessCompactionBackfillState(sessionTail, indexOlder)
  assert.equal(olderCheck.shouldStop, false)
  assert.equal(olderCheck.reason, 'index-compaction-older')
  assert.equal(olderCheck.latestIndexCompactionTurnNumber, 120)

  // 3. Full metric-aware index confirms ZERO compactions exist -> stop immediately (0 redundant pages!)
  const indexNoComp = make200Index({ compactionTurns: [] })
  const noCompCheck = assessCompactionBackfillState(sessionTail, indexNoComp)
  assert.equal(noCompCheck.shouldStop, true)
  assert.equal(noCompCheck.reason, 'index-no-compaction')
})

test('backward compatibility: Host timelineIndex without activeContextTokens still renders global #1..#200 safely', () => {
  const legacyIndex = make200Index({ withMetrics: false })
  assert.ok(legacyIndex)
  assert.equal(timelineIndexHasContextMetrics(legacyIndex), false)

  const tailTurns = []
  for (let i = 181; i <= 200; i += 1) {
    tailTurns.push(makeTurn(i, {
      withTool: true,
      withCompaction: i === 190,
      ...(i === 181
        ? { usage: { inputTokens: 90_000, outputTokens: 200, totalTokens: 90_200, contextWindow: 258_400 } }
        : {}),
    }))
  }
  const session = makeSession(tailTurns, { hasOlderTurns: true, totalTurnCount: 200, timelineIndex: legacyIndex })
  const timeline = buildTraceContextTimeline(session, analyzeSessionTrace(session), undefined, {
    timelineIndex: legacyIndex,
  })

  assert.equal(timeline.isFullSession, true)
  assert.equal(timeline.totalTurns, 200)
  assert.equal(timeline.points[0].turnNumber, 1)
  assert.equal(timeline.points.at(-1).turnNumber, 200)

  const pt50 = timeline.points.find(p => p.turnNumber === 50)
  assert.ok(pt50)
  assert.equal(pt50.isSummaryOnly, true)
  assert.equal(pt50.hasTokenEstimate, false)
  assert.equal(pt50.activeTokens, 0)
  assert.equal(pt50.preview, 'Turn 50 preview text')

  // Peak must come strictly from real loaded turns, never from zeroed legacy summary bars
  assert.ok(timeline.peakTurnNumber >= 181)
  assert.ok(timeline.peakActiveTokens > 0)

  // Legacy index without metrics falls back to 'unknown' in backfill assessment
  const check = assessCompactionBackfillState(
    makeSession([makeTurn(181), makeTurn(182)], { timelineIndex: legacyIndex }),
    legacyIndex,
  )
  assert.equal(check.shouldStop, false)
  assert.equal(check.reason, 'unknown')
})
