import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  },
})

const {
  COMPOSER_STATUS_LAYOUT_STORAGE_KEY,
  COMPOSER_STATUS_LAYOUT_V1_STORAGE_KEY,
  DEFAULT_COMPOSER_STATUS_LAYOUT,
  moveStatusItem,
  moveStatusItemRelative,
  normalizeComposerStatusLayout,
  readPersistedStatusLayout,
  reconcileStatusLayout,
  resetStatusLayout,
  setBottomSubcardCollapsed,
  setTopBarCollapsed,
  toggleStatusItemVisibility,
  writePersistedStatusLayout,
} = await import('../src/composer-status-layout.ts')

const {
  CONVERSATIONS_COMPOSER_STATUS_BAR_CONTRACT_V1,
  createComposerStatusBarRegistry,
  createScopedComposerStatusBarService,
  resolveStatusBarItemLabel,
} = await import('../src/composer-status-bar.ts')

const {
  appendRateSample,
  deriveComposerStatusMetrics,
  formatDurationCompact,
  formatTokenCountCompact,
  formatTokenRate,
  formatTokenUsageCompact,
} = await import('../src/composer-status-metrics.ts')

const { computeStatusPopoverPosition, isAnchorPopoverOpen } = await import('../src/composer-status-popover.tsx')
const {
  ComposerStatusContextMenu,
  SUBMENU_CLOSE_GRACE_MS,
  computeStatusSubmenuPosition,
} = await import('../src/composer-status-menu.tsx')
const { COMPOSER_STATUS_ZONES } = await import('../src/composer-status-layout.ts')
const { messages } = await import('../src/locales.ts')

const DESCRIPTORS = [
  { id: 'token-rate', defaultZone: 'top-left', defaultOrder: 10 },
  { id: 'turn-duration', defaultZone: 'top-left', defaultOrder: 20 },
  { id: 'token-usage', defaultZone: 'top-right', defaultOrder: 10 },
  { id: 'turn-activity', defaultZone: 'top-right', defaultOrder: 20 },
  { id: 'workspace', defaultZone: 'bottom-left', defaultOrder: 10 },
  { id: 'runtime', defaultZone: 'bottom-right', defaultOrder: 10 },
]

test('composer status layout reducer supports 4 zones, cross-bar moves, v1->v2 migration, hide/show, reset, and persistence', () => {
  // 1. Default 4-zone reconciliation
  const initial = reconcileStatusLayout(DESCRIPTORS, DEFAULT_COMPOSER_STATUS_LAYOUT)
  assert.deepEqual(initial.topLeftIds, ['token-rate', 'turn-duration'])
  assert.deepEqual(initial.topRightIds, ['token-usage', 'turn-activity'])
  assert.deepEqual(initial.bottomLeftIds, ['workspace'])
  assert.deepEqual(initial.bottomRightIds, ['runtime'])
  assert.deepEqual(initial.leftIds, ['token-rate', 'turn-duration'])
  assert.deepEqual(initial.rightIds, ['token-usage', 'turn-activity'])

  // 2. Cross-bar move: drag workspace from bottom-left up into top-left before token-rate
  const workspaceToTop = moveStatusItemRelative(DESCRIPTORS, DEFAULT_COMPOSER_STATUS_LAYOUT, 'workspace', 'top-left', {
    targetId: 'token-rate',
    position: 'before',
  })
  assert.deepEqual(workspaceToTop.topLeftOrder, ['workspace', 'token-rate', 'turn-duration'])
  assert.deepEqual(workspaceToTop.bottomLeftOrder, [])
  assert.deepEqual(workspaceToTop.bottomRightOrder, ['runtime'])

  // 3. Cross-bar move: drag token-rate from top-left down into bottom-right after runtime
  const rateToBottom = moveStatusItemRelative(DESCRIPTORS, workspaceToTop, 'token-rate', 'bottom-right', {
    targetId: 'runtime',
    position: 'after',
  })
  assert.deepEqual(rateToBottom.topLeftOrder, ['workspace', 'turn-duration'])
  assert.deepEqual(rateToBottom.bottomRightOrder, ['runtime', 'token-rate'])

  // 4. Drag item into completely empty bottom-left zone
  const intoEmptyBottomLeft = moveStatusItemRelative(DESCRIPTORS, rateToBottom, 'turn-activity', 'bottom-left')
  assert.deepEqual(intoEmptyBottomLeft.bottomLeftOrder, ['turn-activity'])
  assert.deepEqual(intoEmptyBottomLeft.topRightOrder, ['token-usage'])

  // 5. Backward-compatible 'left' / 'right' zone aliases map to 'top-left' / 'top-right'
  const legacyLeftMove = moveStatusItem(DESCRIPTORS, intoEmptyBottomLeft, 'runtime', 'left', 0)
  assert.equal(legacyLeftMove.topLeftOrder[0], 'runtime')
  assert.deepEqual(legacyLeftMove.bottomRightOrder, ['token-rate'])

  // 6. Dynamic plugin item with legacy 'right' or new 'bottom-right' joins cleanly without clobbering custom order
  const withPlugins = [
    ...DESCRIPTORS,
    { id: 'plugin:latency', defaultZone: 'left', defaultOrder: 30 },
    { id: 'plugin:branch', defaultZone: 'bottom-right', defaultOrder: 20 },
  ]
  const recWithPlugins = reconcileStatusLayout(withPlugins, legacyLeftMove)
  assert.ok(recWithPlugins.topLeftIds.includes('plugin:latency'))
  assert.deepEqual(recWithPlugins.bottomRightIds, ['token-rate', 'plugin:branch'])

  // 7. Hide & unhide visibility toggles
  const hiddenOne = toggleStatusItemVisibility(legacyLeftMove, 'token-rate')
  assert.deepEqual(hiddenOne.hiddenIds, ['token-rate'])
  const recHidden = reconcileStatusLayout(DESCRIPTORS, hiddenOne)
  assert.deepEqual(recHidden.visibleBottomRightIds, [])

  const unhidden = toggleStatusItemVisibility(hiddenOne, 'token-rate', true)
  assert.deepEqual(unhidden.hiddenIds, [])

  // 8. Collapse / expand state for both top bar and bottom subcard + persistence
  const bothCollapsed = setBottomSubcardCollapsed(setTopBarCollapsed(hiddenOne, true), true)
  assert.equal(bothCollapsed.topCollapsed, true)
  assert.equal(bothCollapsed.bottomCollapsed, true)

  // 9. Reset restores empty overrides & expands both bars
  const reset = resetStatusLayout()
  assert.deepEqual(reset, DEFAULT_COMPOSER_STATUS_LAYOUT)
  assert.equal(reset.topCollapsed, false)
  assert.equal(reset.bottomCollapsed, false)
  const recReset = reconcileStatusLayout(DESCRIPTORS, reset)
  assert.deepEqual(recReset.topLeftIds, ['token-rate', 'turn-duration'])
  assert.deepEqual(recReset.bottomLeftIds, ['workspace'])
  assert.deepEqual(recReset.bottomRightIds, ['runtime'])

  // 10. Seamless v1 -> v2 localStorage migration preserves user preferences & defaults bottom items
  const store = new Map()
  const mockStorage = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v)
    },
  }
  store.set(
    COMPOSER_STATUS_LAYOUT_V1_STORAGE_KEY,
    JSON.stringify({
      hiddenIds: ['turn-activity'],
      leftOrder: ['turn-duration', 'token-rate'],
      rightOrder: ['token-usage'],
      topCollapsed: true,
      bottomCollapsed: false,
    }),
  )
  const migrated = readPersistedStatusLayout(mockStorage)
  assert.equal(migrated.version, 2)
  assert.deepEqual(migrated.topLeftOrder, ['turn-duration', 'token-rate'])
  assert.deepEqual(migrated.topRightOrder, ['token-usage'])
  assert.deepEqual(migrated.hiddenIds, ['turn-activity'])
  assert.equal(migrated.topCollapsed, true)
  assert.ok(store.has(COMPOSER_STATUS_LAYOUT_STORAGE_KEY))
  const recMigrated = reconcileStatusLayout(DESCRIPTORS, migrated)
  assert.deepEqual(recMigrated.bottomLeftIds, ['workspace'])
  assert.deepEqual(recMigrated.bottomRightIds, ['runtime'])

  // 11. v2 persistence round-trip & malformed JSON resilience
  writePersistedStatusLayout(bothCollapsed, mockStorage)
  assert.deepEqual(readPersistedStatusLayout(mockStorage), bothCollapsed)

  store.set(COMPOSER_STATUS_LAYOUT_STORAGE_KEY, '{not-valid-json')
  assert.deepEqual(readPersistedStatusLayout(mockStorage), DEFAULT_COMPOSER_STATUS_LAYOUT)
  assert.deepEqual(normalizeComposerStatusLayout(null), DEFAULT_COMPOSER_STATUS_LAYOUT)
})

test('conversationsComposerStatusBar registry supports plugin registration, sorting, subscriptions, label localization, and scoped disposal', () => {
  const backing = createComposerStatusBarRegistry()
  assert.equal(backing.contract, CONVERSATIONS_COMPOSER_STATUS_BAR_CONTRACT_V1)

  let notifications = 0
  const unsub = backing.subscribe(() => {
    notifications += 1
  })

  const DummyA = () => null
  const DummyB = () => null
  const disposeBuiltIn = backing.register({
    id: 'builtin:a',
    label: locale => (locale === 'zh-CN' ? '速率' : 'Rate'),
    defaultZone: 'left',
    defaultOrder: 10,
    render: DummyA,
  })
  assert.equal(notifications, 1)
  assert.equal(resolveStatusBarItemLabel(backing.list()[0], 'zh-CN'), '速率')
  assert.equal(resolveStatusBarItemLabel(backing.list()[0], 'en'), 'Rate')

  const scoped = createScopedComposerStatusBarService(backing)
  const disposePlugin = scoped.register({
    id: 'plugin:cost',
    label: 'Cost',
    defaultZone: 'right',
    defaultOrder: 5,
    render: DummyB,
  })
  assert.equal(backing.list().map(i => i.id).join(','), 'plugin:cost,builtin:a')

  // Scoped dispose removes plugin items while leaving backing items intact
  scoped.dispose()
  assert.equal(backing.list().map(i => i.id).join(','), 'builtin:a')
  // Idempotent individual disposer after scoped dispose
  disposePlugin()
  assert.equal(backing.list().length, 1)

  // Invalid registrations are safely ignored
  const noop = backing.register({ id: '   ', label: 'Bad', defaultZone: 'left', render: DummyA })
  noop()
  assert.equal(backing.list().length, 1)

  disposeBuiltIn()
  assert.equal(backing.list().length, 0)
  unsub()
})

test('deriveComposerStatusMetrics computes genuine measured, live streaming, and honest empty/estimated metrics without fabricating numbers', () => {
  // 1. Empty / undefined chat yields no fake numbers
  const empty = deriveComposerStatusMetrics(undefined)
  assert.equal(empty.turnCount, 0)
  assert.equal(empty.toolCallCount, 0)
  assert.equal(empty.isStreaming, false)
  assert.equal(empty.outputTokensPerSec, undefined)
  assert.equal(empty.turnDurationMs, undefined)
  assert.equal(empty.totalTokens, undefined)
  assert.equal(formatTokenRate(empty.outputTokensPerSec, empty.outputRateSource), '— tok/s')
  assert.equal(formatDurationCompact(empty.turnDurationMs), '—')
  assert.equal(formatTokenUsageCompact(empty), '—')

  // 2. Measured Host usage + measured turn duration
  const measuredChat = {
    ref: { providerId: 'codex', remoteSessionId: 'sess-1' },
    title: 'Measured chat',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    state: 'active',
    turns: [
      {
        id: 't1',
        state: 'completed',
        durationMs: 10_000,
        usage: { inputTokens: 8000, outputTokens: 450, contextWindow: 200_000 },
        items: [
          { id: 'u1', kind: 'user-message', text: 'Run build' },
          { id: 'tool1', kind: 'tool', text: 'npm run build' },
          { id: 'a1', kind: 'assistant-message', text: 'Build succeeded.' },
        ],
      },
      {
        id: 't2',
        state: 'completed',
        durationMs: 14_200,
        usage: { inputTokens: 16_000, outputTokens: 642, contextWindow: 200_000 },
        items: [
          { id: 'u2', kind: 'user-message', text: 'Run tests' },
          { id: 'tool2', kind: 'tool', text: 'npm test' },
          { id: 'a2', kind: 'assistant-message', text: 'All tests passed.' },
        ],
      },
    ],
  }
  const m = deriveComposerStatusMetrics(measuredChat)
  assert.equal(m.turnCount, 2)
  assert.equal(m.toolCallCount, 2)
  assert.equal(m.isStreaming, false)
  assert.equal(m.turnDurationMs, 14_200)
  assert.equal(m.turnDurationSource, 'measured')
  assert.equal(m.outputRateSource, 'measured')
  assert.ok(Math.abs((m.outputTokensPerSec ?? 0) - 642 / 14.2) < 0.01)
  assert.equal(m.tokenSource, 'measured')
  assert.equal(m.inputTokens, 24_000)
  assert.equal(m.outputTokens, 1092)
  assert.equal(m.totalTokens, 25_092)
  assert.ok(Math.abs((m.contextUsageRatio ?? 0) - 16_000 / 200_000) < 0.001)
  assert.equal(formatTokenRate(m.outputTokensPerSec, m.outputRateSource), '45.2 tok/s')
  assert.equal(formatDurationCompact(m.turnDurationMs), '14.2s')
  assert.equal(formatTokenCountCompact(m.totalTokens), '25.1k')
  assert.equal(formatTokenUsageCompact(m), '25.1k · 8%')

  // 3. Live streaming turn throughput & elapsed time
  const startMs = Date.parse('2026-12-12T08:00:00.000Z')
  const nowMs = startMs + 4000
  const streamingChat = {
    ref: { providerId: 'codex', remoteSessionId: 'sess-live' },
    title: 'Streaming chat',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    state: 'active',
    turns: [
      {
        id: 't-live',
        state: 'in-progress',
        startedAt: '2026-12-12T08:00:00.000Z',
        usage: { inputTokens: 4000, outputTokens: 200 },
        items: [
          { id: 'u1', kind: 'user-message', text: 'Explain Cordis services' },
          { id: 'a1', kind: 'assistant-message', text: 'Cordis provides reactive dependency injection...' },
        ],
      },
    ],
  }
  const live = deriveComposerStatusMetrics(streamingChat, { nowMs })
  assert.equal(live.isStreaming, true)
  assert.equal(live.activeTurnId, 't-live')
  assert.equal(live.turnDurationMs, 4000)
  assert.equal(live.turnDurationSource, 'live')
  assert.equal(live.outputRateSource, 'live')
  assert.equal(live.outputTokensPerSec, 50)
  assert.equal(formatTokenRate(live.outputTokensPerSec, live.outputRateSource), '50.0 tok/s')

  // 4. Idle historical fallback from item timestamps (e.g. agy-native / ACP sessions without explicit durationMs or usage)
  const acpTimestampChat = {
    ref: { providerId: 'agy-native', remoteSessionId: 'cx-acp-123' },
    title: 'ACP timestamp fallback',
    model: { providerId: 'agy-native', modelId: 'gemini-4' },
    state: 'idle',
    turns: [
      {
        id: 't-acp-1',
        state: 'completed',
        items: [
          {
            id: 'u1',
            kind: 'user-message',
            timestamp: '2026-12-12T08:00:00.000Z',
            text: 'Summarize the architecture',
          },
          {
            id: 'a1',
            kind: 'assistant-message',
            timestamp: '2026-12-12T08:00:05.000Z',
            text: 'The architecture separates the Host control plane from plugin UI surfaces cleanly.',
          },
        ],
      },
      {
        // Trailing turn with no timing metadata -> should fall back to t-acp-1 for historical duration & rate
        id: 't-acp-2',
        state: 'completed',
        items: [{ id: 'u2', kind: 'user-message', text: 'Thanks' }],
      },
    ],
  }
  const acpMetrics = deriveComposerStatusMetrics(acpTimestampChat)
  assert.equal(acpMetrics.isStreaming, false)
  assert.equal(acpMetrics.turnDurationMs, 5000)
  assert.equal(acpMetrics.turnDurationSource, 'estimated')
  assert.equal(acpMetrics.outputRateSource, 'estimated')
  assert.ok((acpMetrics.outputTokensPerSec ?? 0) > 0)
  assert.match(formatTokenRate(acpMetrics.outputTokensPerSec, acpMetrics.outputRateSource), /^~[\d.]+ tok\/s$/u)

  // 5. Idle turn with turn.createdAt + item.timestamp (Unix seconds) -> normalized to ms
  const unixSecChat = {
    ref: { providerId: 'agy-native', remoteSessionId: 'cx-acp-sec' },
    title: 'Unix seconds fallback',
    state: 'idle',
    turns: [
      {
        id: 't-sec',
        state: 'completed',
        createdAt: 1_765_526_400,
        items: [
          { id: 'u1', kind: 'user-message', text: 'Hi' },
          {
            id: 'a1',
            kind: 'assistant-message',
            timestamp: 1_765_526_404,
            text: 'Hello there, this is a completed reply with enough text to estimate tokens.',
          },
        ],
      },
    ],
  }
  const secMetrics = deriveComposerStatusMetrics(unixSecChat)
  assert.equal(secMetrics.turnDurationMs, 4000)
  assert.ok((secMetrics.outputTokensPerSec ?? 0) > 0)

  // 6. Session with genuinely no timing metadata omits rate & duration (never fabricates)
  const noTimingChat = {
    ref: { providerId: 'agy-native', remoteSessionId: 'cx-acp-notime' },
    title: 'No timing metadata',
    state: 'idle',
    turns: [
      {
        id: 't-notime',
        state: 'completed',
        items: [
          { id: 'u1', kind: 'user-message', text: 'Hello' },
          { id: 'a1', kind: 'assistant-message', text: 'World response text here.' },
        ],
      },
    ],
  }
  const noTimingMetrics = deriveComposerStatusMetrics(noTimingChat)
  assert.equal(noTimingMetrics.turnDurationMs, undefined)
  assert.equal(noTimingMetrics.outputTokensPerSec, undefined)
  assert.equal(noTimingMetrics.rolling60sTokensPerSec, undefined)
  assert.equal(noTimingMetrics.sessionAvgTokensPerSec, undefined)
  assert.equal(noTimingMetrics.rateSampleHistory, undefined)
  assert.ok((noTimingMetrics.totalTokens ?? 0) > 0)
  assert.equal(noTimingMetrics.turnCount, 1)

  // 7. Rolling 60s token rate ring buffer, session average rate, and step duration breakdown
  const tNow = Date.parse('2026-12-12T09:00:00.000Z')
  let samples = []
  samples = appendRateSample(samples, { timestampMs: tNow - 90_000, rateTokensPerSec: 999 }) // outside 60s window
  samples = appendRateSample(samples, { timestampMs: tNow - 30_000, rateTokensPerSec: 20 })
  samples = appendRateSample(samples, { timestampMs: tNow - 15_000, rateTokensPerSec: 30 })
  samples = appendRateSample(samples, { timestampMs: tNow - 2_000, rateTokensPerSec: 40 })
  assert.equal(samples.length, 3)

  const richChat = {
    ref: { providerId: 'codex', remoteSessionId: 'sess-rich' },
    title: 'Rich metrics chat',
    state: 'idle',
    turns: [
      {
        id: 'r1',
        state: 'completed',
        durationMs: 10_000,
        completedAt: new Date(tNow - 120_000).toISOString(),
        usage: { inputTokens: 4000, outputTokens: 200, cachedInputTokens: 1200, contextWindow: 200_000 },
        items: [
          { id: 'u1', kind: 'user-message', text: 'Step 1' },
          { id: 'rs1', kind: 'reasoning', durationMs: 3000, text: 'Thinking' },
          { id: 'tl1', kind: 'tool', durationMs: 4000, text: 'ls' },
        ],
      },
      {
        id: 'r2',
        state: 'completed',
        durationMs: 10_000,
        completedAt: new Date(tNow - 20_000).toISOString(),
        usage: { inputTokens: 8000, outputTokens: 400, cachedInputTokens: 3000, contextWindow: 200_000 },
        items: [
          { id: 'u2', kind: 'user-message', text: 'Step 2' },
          { id: 'rs2', kind: 'reasoning', durationMs: 2500, text: 'Thinking more' },
          { id: 'tl2', kind: 'tool', durationMs: 3500, text: 'npm test' },
        ],
      },
    ],
  }
  const withLiveSamples = deriveComposerStatusMetrics(richChat, { nowMs: tNow, rateSamples: samples })
  assert.equal(withLiveSamples.rolling60sTokensPerSec, 30) // mean of 20, 30, 40
  assert.equal(withLiveSamples.sessionAvgTokensPerSec, 30) // (200 + 400) / 20s
  assert.equal(withLiveSamples.lastTurnOutputTokensPerSec, 40) // 400 / 10s
  assert.deepEqual(withLiveSamples.rateSampleHistory, [20, 30, 40])
  assert.equal(withLiveSamples.turnDurationReasoningMs, 2500)
  assert.equal(withLiveSamples.turnDurationToolMs, 3500)
  assert.equal(withLiveSamples.sessionTotalDurationMs, 20_000)
  assert.equal(withLiveSamples.sessionAvgDurationMs, 10_000)
  assert.equal(withLiveSamples.reasoningStepCount, 2)

  // Without live samples, rolling 60s falls back to turns completed within the last 60s (only r2 = 40 tok/s)
  const fromRecentTurns = deriveComposerStatusMetrics(richChat, { nowMs: tNow })
  assert.equal(fromRecentTurns.rolling60sTokensPerSec, 40)
})

test('built-in widgets omit native title attributes and render rich structured hover detail popovers', async () => {
  const { BUILTIN_COMPOSER_STATUS_ITEMS } = await import('../src/composer-status-builtins.tsx')
  const metrics = {
    turnCount: 3,
    toolCallCount: 4,
    reasoningStepCount: 2,
    isStreaming: false,
    outputTokensPerSec: 45.2,
    outputRateSource: 'measured',
    lastTurnOutputTokensPerSec: 45.2,
    rolling60sTokensPerSec: 41.5,
    sessionAvgTokensPerSec: 39.8,
    rateSampleHistory: [36.2, 41.5, 45.2],
    turnDurationMs: 14_200,
    turnDurationSource: 'measured',
    turnDurationReasoningMs: 4200,
    turnDurationToolMs: 6100,
    sessionTotalDurationMs: 34_200,
    sessionAvgDurationMs: 11_400,
    inputTokens: 42_000,
    outputTokens: 1502,
    cachedInputTokens: 18_400,
    totalTokens: 43_502,
    contextWindow: 200_000,
    contextUsageRatio: 0.21,
    tokenSource: 'measured',
    latestTurnOutputTokens: 642,
    latestTurnDurationMs: 14_200,
    lastUpdatedAtMs: Date.parse('2026-12-12T08:30:00.000Z'),
  }
  const props = { metrics, locale: 'zh-CN', theme: 'dark' }

  for (const item of BUILTIN_COMPOSER_STATUS_ITEMS) {
    const widgetHtml = renderToStaticMarkup(React.createElement(item.render, props))
    assert.doesNotMatch(widgetHtml, /\btitle=/u, `${item.id} must not emit native title attribute`)
    assert.equal(typeof item.renderDetail, 'function', `${item.id} must provide renderDetail`)
    const detailHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, item.renderDetail(props)))
    assert.match(detailHtml, /cx-status-detail-card/u)
  }

  const rateDetailHtml = renderToStaticMarkup(
    React.createElement(React.Fragment, null, BUILTIN_COMPOSER_STATUS_ITEMS[0].renderDetail(props)),
  )
  assert.match(rateDetailHtml, /最近 1 分钟速率/u)
  assert.match(rateDetailHtml, /本会话平均速率/u)
  assert.match(rateDetailHtml, /data-status-sparkline="true"/u)

  const usageDetailHtml = renderToStaticMarkup(
    React.createElement(React.Fragment, null, BUILTIN_COMPOSER_STATUS_ITEMS[2].renderDetail(props)),
  )
  assert.match(usageDetailHtml, /role="progressbar"/u)
  assert.match(usageDetailHtml, /缓存命中/u)

  const pos = computeStatusPopoverPosition({
    anchorRect: { left: 40, top: 620, right: 120, bottom: 644, width: 80, height: 24 },
    popoverWidth: 240,
    popoverHeight: 140,
    viewportWidth: 1280,
    viewportHeight: 800,
  })
  assert.equal(pos.placement, 'top')
  assert.ok(pos.left >= 8 && pos.top >= 8 && pos.top + 140 <= 620)
})

test('status hover popover places to the left when anchor picker popover is open and suppresses when left space is insufficient', () => {
  // 1. Sufficient space to the left of bottom-left workspace trigger -> places cleanly on the left (never above)
  const leftPos = computeStatusPopoverPosition({
    anchorRect: { left: 320, top: 740, right: 430, bottom: 768, width: 110, height: 28 },
    popoverWidth: 240,
    popoverHeight: 120,
    viewportWidth: 1280,
    viewportHeight: 800,
    placementMode: 'left-only',
  })
  assert.ok(leftPos, 'Must position to the left when availableLeft >= popoverWidth')
  assert.equal(leftPos.placement, 'left')
  assert.equal(leftPos.left, 72) // 320 - 8 - 240
  assert.ok(leftPos.left + 240 + 8 <= 320, 'Tooltip right edge must clear trigger/picker left edge by gap')
  assert.equal(leftPos.top, 648) // bottom-aligned: 768 - 120

  // 2. When open picker menu extends further left (e.g. clamped or end-aligned), align left of avoidRect
  const leftOfMenuPos = computeStatusPopoverPosition({
    anchorRect: { left: 420, top: 740, right: 480, bottom: 768, width: 60, height: 28 },
    avoidRect: { left: 360, top: 436, right: 732, bottom: 732, width: 372, height: 296 },
    popoverWidth: 240,
    popoverHeight: 120,
    viewportWidth: 1280,
    viewportHeight: 800,
    placementMode: 'left-only',
  })
  assert.ok(leftOfMenuPos)
  assert.equal(leftOfMenuPos.placement, 'left')
  assert.equal(leftOfMenuPos.left, 112) // 360 - 8 - 240
  assert.ok(leftOfMenuPos.left + 240 + 8 <= 360, 'Tooltip must not overlap open popover')

  // 3. Exact boundary fit: availableLeft = 256 - 8 - 8 = 240 === popoverWidth -> fits at left=8
  const exactFit = computeStatusPopoverPosition({
    anchorRect: { left: 256, top: 740, right: 366, bottom: 768, width: 110, height: 28 },
    popoverWidth: 240,
    popoverHeight: 120,
    viewportWidth: 1280,
    viewportHeight: 800,
    placementMode: 'left-only',
  })
  assert.ok(exactFit)
  assert.equal(exactFit.placement, 'left')
  assert.equal(exactFit.left, 8)

  // 4. Insufficient space on the left (e.g. sidebar collapsed, trigger near left edge) -> MUST return null (hidden, NEVER above)
  const hiddenBy1px = computeStatusPopoverPosition({
    anchorRect: { left: 255, top: 740, right: 365, bottom: 768, width: 110, height: 28 },
    popoverWidth: 240,
    popoverHeight: 120,
    viewportWidth: 1280,
    viewportHeight: 800,
    placementMode: 'left-only',
  })
  assert.equal(hiddenBy1px, null)

  const tightLeft = computeStatusPopoverPosition({
    anchorRect: { left: 48, top: 740, right: 158, bottom: 768, width: 110, height: 28 },
    popoverWidth: 240,
    popoverHeight: 120,
    viewportWidth: 1280,
    viewportHeight: 800,
    placementMode: 'left-only',
  })
  assert.equal(tightLeft, null, 'Must suppress tooltip completely when left space is insufficient')

  // 5. isAnchorPopoverOpen detects expanded trigger/wrapper descendants safely
  assert.equal(isAnchorPopoverOpen(null), false)
  assert.equal(
    isAnchorPopoverOpen({ querySelector: sel => (sel.includes('aria-expanded="true"') ? {} : null) }),
    true,
  )
  assert.equal(
    isAnchorPopoverOpen({ querySelector: () => null }),
    false,
  )
})

test('built-in status items declare isAvailable predicates so empty metrics omit ugly dashes while staying configurable', async () => {
  const { BUILTIN_COMPOSER_STATUS_ITEMS } = await import('../src/composer-status-builtins.tsx')
  const byId = new Map(BUILTIN_COMPOSER_STATUS_ITEMS.map(item => [item.id, item]))
  const emptyMetrics = deriveComposerStatusMetrics(undefined)
  assert.equal(byId.get('token-rate').isAvailable(emptyMetrics), false)
  assert.equal(byId.get('turn-duration').isAvailable(emptyMetrics), false)
  assert.equal(byId.get('token-usage').isAvailable(emptyMetrics), false)
  assert.equal(byId.get('turn-activity').isAvailable(emptyMetrics), false)

  const partialMetrics = {
    turnCount: 1,
    toolCallCount: 0,
    isStreaming: false,
    totalTokens: 281,
    tokenSource: 'estimated',
  }
  assert.equal(byId.get('token-rate').isAvailable(partialMetrics), false)
  assert.equal(byId.get('turn-duration').isAvailable(partialMetrics), false)
  assert.equal(byId.get('token-usage').isAvailable(partialMetrics), true)
  assert.equal(byId.get('turn-activity').isAvailable(partialMetrics), true)

  const fullMetrics = {
    ...partialMetrics,
    outputTokensPerSec: 32.4,
    outputRateSource: 'estimated',
    turnDurationMs: 4200,
    turnDurationSource: 'estimated',
  }
  assert.equal(byId.get('token-rate').isAvailable(fullMetrics), true)
  assert.equal(byId.get('turn-duration').isAvailable(fullMetrics), true)
})

test('top/bottom composer bars and fallback desktop sidebar declare smooth CSS transitions, inert focus safety, and reduced-motion rules', async () => {
  const [topBarCss, workspaceCss, topBarTsx, subcardTsx, layoutTsx] = await Promise.all([
    readFile(new URL('../src/composer-top-status-bar.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/workspace-layout.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-top-status-bar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-subcard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-workspace-layout.tsx', import.meta.url), 'utf8'),
  ])

  // Smooth grid-template-rows 1fr <-> 0fr transition for top & bottom bars
  assert.match(topBarCss, /grid-template-rows:\s*1fr;/u)
  assert.match(topBarCss, /grid-template-rows:\s*0fr;/u)
  assert.match(topBarCss, /grid-template-rows\s+200ms\s+cubic-bezier\(0\.22,\s*1,\s*0\.36,\s*1\)/u)
  assert.match(topBarCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/u)
  assert.match(topBarTsx, /el\.inert\s*=\s*topCollapsed/u)
  assert.match(subcardTsx, /el\.inert\s*=\s*isCollapsed/u)

  // Smooth desktop sidebar collapse animation + fixed inner width + inert + reduced motion
  assert.match(workspaceCss, /width\s+220ms\s+cubic-bezier\(0\.22,\s*1,\s*0\.36,\s*1\)/u)
  assert.match(workspaceCss, /min-width:\s*15\.5rem;/u)
  assert.match(workspaceCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/u)
  assert.doesNotMatch(workspaceCss, /!important/u)
  assert.match(layoutTsx, /el\.inert\s*=\s*desktopListCollapsed/u)
})

test('plugin-conversations provides conversationsComposerStatusBar on Cordis Context and CSS mirrors bottom subcard geometry', async () => {
  const [pluginSrc, chatPaneSrc, topBarCss] = await Promise.all([
    readFile(new URL('../src/plugin-conversations.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-top-status-bar.css', import.meta.url), 'utf8'),
  ])

  // Cordis reflect.provide + reflect.notify + disposal contract
  assert.match(pluginSrc, /reflect\.provide\('conversationsComposerStatusBar',\s*composerStatusBar\)/u)
  assert.match(
    pluginSrc,
    /reflect\.notify\(\['conversationsToolRenderers',\s*'conversationsComposerStatusBar'[^\]]*\]\)/u,
  )
  assert.match(pluginSrc, /composerStatusBar\.dispose\(\)/u)

  // ChatPane keeps <= 1000 lines and renders ComposerTopStatusBar inside cx-composer-stack before cx-composer-box
  assert.ok(chatPaneSrc.split('\n').length <= 1000, `chat-pane.tsx must stay <= 1000 lines`)
  assert.match(
    chatPaneSrc,
    /<div className='cx-composer-stack'>\s*<ComposerTopStatusBar\b[\s\S]*?<div[\s\S]*?className='cx-composer-box'/u,
  )

  // CSS mirrors bottom subcard geometry cleanly without !important
  assert.doesNotMatch(topBarCss, /!important/u)
  assert.ok(topBarCss.split('\n').length <= 1000)
  assert.match(topBarCss, /margin:\s*0\s+0\s+calc\(var\(--cx-composer-radius,\s*16px\)\s*\*\s*-1\);/u)
  assert.match(topBarCss, /border-bottom:\s*0;/u)
  assert.match(topBarCss, /font-variant-numeric:\s*tabular-nums;/u)

  // Real Cordis Context smoke verification for conversationsComposerStatusBar provider pattern
  const ctx = new Context()
  const registry = createComposerStatusBarRegistry()
  const service = createScopedComposerStatusBarService(registry)
  ctx.reflect.provide('conversationsComposerStatusBar', service)
  ctx.reflect.notify(['conversationsComposerStatusBar'])
  assert.equal(ctx.get('conversationsComposerStatusBar'), service)
  assert.equal(ctx.get('conversationsComposerStatusBar').contract, CONVERSATIONS_COMPOSER_STATUS_BAR_CONTRACT_V1)
  service.dispose()
})

test('ComposerStatusContextMenu keeps primary menu compact behind 显示项目 submenu trigger and computes smart left/right/vertical submenu placement', () => {
  assert.ok(SUBMENU_CLOSE_GRACE_MS >= 100 && SUBMENU_CLOSE_GRACE_MS <= 200)
  const dict = messages(0)
  const t = key => dict[key] ?? key
  const reconciled = reconcileStatusLayout(DESCRIPTORS, DEFAULT_COMPOSER_STATUS_LAYOUT)
  const entriesById = new Map([
    ['token-rate', { id: 'token-rate', label: 'Token 输出速率', defaultZone: 'top-left' }],
    ['turn-duration', { id: 'turn-duration', label: '本轮耗时', defaultZone: 'top-left' }],
    ['token-usage', { id: 'token-usage', label: 'Token 用量', defaultZone: 'top-right' }],
    ['turn-activity', { id: 'turn-activity', label: '会话统计', defaultZone: 'top-right' }],
    ['workspace', { id: 'workspace', label: '工作区', defaultZone: 'bottom-left' }],
    ['runtime', { id: 'runtime', label: '运行时', defaultZone: 'bottom-right' }],
  ])

  const primaryHtml = renderToStaticMarkup(
    React.createElement(ComposerStatusContextMenu, {
      menu: { x: 640, y: 420, targetItemId: 'turn-activity', targetZone: 'top-right' },
      t,
      locale: 'zh-CN',
      entriesById,
      reconciled,
      availableZones: COMPOSER_STATUS_ZONES,
      onClose: () => {},
      onHideItem: () => {},
      onToggleItem: () => {},
      onMoveToZone: () => {},
      onResetLayout: () => {},
    }),
  )

  // Primary menu shows target actions + 显示项目 submenu trigger + reset, without flattening status items inline
  assert.match(primaryHtml, /data-status-menu-action="hide-target"/u)
  assert.match(primaryHtml, /隐藏「会话统计」/u)
  assert.match(primaryHtml, /data-status-menu-action="move-top-left"/u)
  assert.match(primaryHtml, /data-status-menu-action="move-bottom-left"/u)
  assert.match(primaryHtml, /data-status-menu-action="move-bottom-right"/u)
  assert.match(primaryHtml, /data-status-menu-action="items-submenu"/u)
  assert.match(primaryHtml, /aria-haspopup="menu"/u)
  assert.match(primaryHtml, /aria-expanded="false"/u)
  assert.match(primaryHtml, /cx-top-status-menu-chevron/u)
  assert.match(primaryHtml, />显示项目</u)
  assert.match(primaryHtml, /data-status-menu-action="reset"/u)
  assert.doesNotMatch(primaryHtml, /data-status-menu-toggle=/u)
  assert.doesNotMatch(primaryHtml, /data-composer-status-submenu="items"/u)

  // 1. Default right placement when plenty of space on the right
  const rightPlacement = computeStatusSubmenuPosition({
    parentMenuRect: { left: 180, right: 390, top: 200, bottom: 380, width: 210, height: 180 },
    triggerRect: { left: 184, right: 386, top: 310, bottom: 340, width: 202, height: 30 },
    submenuWidth: 216,
    submenuHeight: 200,
    viewportWidth: 1024,
    viewportHeight: 720,
  })
  assert.equal(rightPlacement.side, 'right')
  assert.equal(rightPlacement.left, 394)
  assert.equal(rightPlacement.top, 306)

  // 2. Right-side dock item (e.g. 会话统计 near right viewport edge) flips submenu cleanly to the left
  const leftFlip = computeStatusSubmenuPosition({
    parentMenuRect: { left: 650, right: 860, top: 200, bottom: 380, width: 210, height: 180 },
    triggerRect: { left: 654, right: 856, top: 310, bottom: 340, width: 202, height: 30 },
    submenuWidth: 216,
    submenuHeight: 200,
    viewportWidth: 880,
    viewportHeight: 460,
  })
  assert.equal(leftFlip.side, 'left')
  assert.equal(leftFlip.left, 430)
  assert.ok(leftFlip.left >= 8 && leftFlip.left + 216 <= 650)

  // 3. Many plugin-contributed items clamp vertically with scrollable max-height inside viewport
  const tallClamped = computeStatusSubmenuPosition({
    parentMenuRect: { left: 650, right: 860, top: 260, bottom: 440, width: 210, height: 180 },
    triggerRect: { left: 654, right: 856, top: 370, bottom: 400, width: 202, height: 30 },
    submenuWidth: 216,
    submenuHeight: 860,
    viewportWidth: 880,
    viewportHeight: 460,
  })
  assert.equal(tallClamped.side, 'left')
  assert.equal(tallClamped.maxHeight, 320)
  assert.ok(tallClamped.top >= 8)
  assert.ok(tallClamped.top + tallClamped.maxHeight + 2 <= 460 - 8)
})
