import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import './source-imports.mjs'

const {
  COMPOSER_STATUS_LAYOUT_STORAGE_KEY,
  DEFAULT_COMPOSER_STATUS_LAYOUT,
  moveStatusItem,
  moveStatusItemRelative,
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
  deriveComposerStatusMetrics,
  formatDurationCompact,
  formatTokenCountCompact,
  formatTokenRate,
  formatTokenUsageCompact,
} = await import('../src/composer-status-metrics.ts')

const DESCRIPTORS = [
  { id: 'token-rate', defaultZone: 'left', defaultOrder: 10 },
  { id: 'turn-duration', defaultZone: 'left', defaultOrder: 20 },
  { id: 'token-usage', defaultZone: 'right', defaultOrder: 10 },
  { id: 'turn-activity', defaultZone: 'right', defaultOrder: 20 },
]

test('composer status layout reducer reconciles defaults, reorders within zones, moves cross-zone including empty zone, hides/unhides, resets, and persists', () => {
  // 1. Default reconciliation
  const initial = reconcileStatusLayout(DESCRIPTORS, DEFAULT_COMPOSER_STATUS_LAYOUT)
  assert.deepEqual(initial.leftIds, ['token-rate', 'turn-duration'])
  assert.deepEqual(initial.rightIds, ['token-usage', 'turn-activity'])
  assert.deepEqual(initial.visibleLeftIds, ['token-rate', 'turn-duration'])
  assert.deepEqual(initial.visibleRightIds, ['token-usage', 'turn-activity'])

  // 2. Reorder within left zone (turn-duration before token-rate)
  const reorderedLeft = moveStatusItemRelative(DESCRIPTORS, DEFAULT_COMPOSER_STATUS_LAYOUT, 'turn-duration', 'left', {
    targetId: 'token-rate',
    position: 'before',
  })
  assert.deepEqual(reorderedLeft.leftOrder, ['turn-duration', 'token-rate'])
  assert.deepEqual(reorderedLeft.rightOrder, ['token-usage', 'turn-activity'])

  // 3. Reorder within right zone (turn-activity before token-usage)
  const reorderedRight = moveStatusItemRelative(DESCRIPTORS, reorderedLeft, 'turn-activity', 'right', {
    targetId: 'token-usage',
    position: 'before',
  })
  assert.deepEqual(reorderedRight.rightOrder, ['turn-activity', 'token-usage'])

  // 4. Cross-zone move left -> right after turn-activity
  const movedCross = moveStatusItemRelative(DESCRIPTORS, reorderedRight, 'token-rate', 'right', {
    targetId: 'turn-activity',
    position: 'after',
  })
  assert.deepEqual(movedCross.leftOrder, ['turn-duration'])
  assert.deepEqual(movedCross.rightOrder, ['turn-activity', 'token-rate', 'token-usage'])

  // 5. Move last remaining left item to right -> left becomes empty
  const emptyLeft = moveStatusItem(DESCRIPTORS, movedCross, 'turn-duration', 'right')
  assert.deepEqual(emptyLeft.leftOrder, [])
  assert.deepEqual(emptyLeft.rightOrder, ['turn-activity', 'token-rate', 'token-usage', 'turn-duration'])

  // 6. Drag item from right back into completely empty left zone
  const backIntoEmptyLeft = moveStatusItemRelative(DESCRIPTORS, emptyLeft, 'token-usage', 'left')
  assert.deepEqual(backIntoEmptyLeft.leftOrder, ['token-usage'])
  assert.deepEqual(backIntoEmptyLeft.rightOrder, ['turn-activity', 'token-rate', 'turn-duration'])

  // 7. Dynamic plugin item joins its default zone without clobbering custom order
  const withPlugin = [...DESCRIPTORS, { id: 'plugin:latency', defaultZone: 'left', defaultOrder: 30 }]
  const recWithPlugin = reconcileStatusLayout(withPlugin, backIntoEmptyLeft)
  assert.deepEqual(recWithPlugin.leftIds, ['token-usage', 'plugin:latency'])
  assert.deepEqual(recWithPlugin.rightIds, ['turn-activity', 'token-rate', 'turn-duration'])

  // 8. Hide & unhide visibility toggles
  const hiddenOne = toggleStatusItemVisibility(backIntoEmptyLeft, 'token-rate')
  assert.deepEqual(hiddenOne.hiddenIds, ['token-rate'])
  const recHidden = reconcileStatusLayout(DESCRIPTORS, hiddenOne)
  assert.deepEqual(recHidden.visibleRightIds, ['turn-activity', 'turn-duration'])

  const unhidden = toggleStatusItemVisibility(hiddenOne, 'token-rate', true)
  assert.deepEqual(unhidden.hiddenIds, [])

  // 9. Collapse / expand state for both top bar and bottom subcard + persistence
  const bothCollapsed = setBottomSubcardCollapsed(setTopBarCollapsed(hiddenOne, true), true)
  assert.equal(bothCollapsed.topCollapsed, true)
  assert.equal(bothCollapsed.bottomCollapsed, true)

  // 10. Reset restores empty overrides & expands both bars
  const reset = resetStatusLayout()
  assert.deepEqual(reset, DEFAULT_COMPOSER_STATUS_LAYOUT)
  assert.equal(reset.topCollapsed, false)
  assert.equal(reset.bottomCollapsed, false)
  const recReset = reconcileStatusLayout(DESCRIPTORS, reset)
  assert.deepEqual(recReset.leftIds, ['token-rate', 'turn-duration'])
  assert.deepEqual(recReset.rightIds, ['token-usage', 'turn-activity'])

  // 11. localStorage persistence round-trip & malformed JSON resilience
  const store = new Map()
  const mockStorage = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v)
    },
  }
  writePersistedStatusLayout(bothCollapsed, mockStorage)
  assert.ok(store.has(COMPOSER_STATUS_LAYOUT_STORAGE_KEY))
  assert.deepEqual(readPersistedStatusLayout(mockStorage), bothCollapsed)

  store.set(COMPOSER_STATUS_LAYOUT_STORAGE_KEY, '{not-valid-json')
  assert.deepEqual(readPersistedStatusLayout(mockStorage), DEFAULT_COMPOSER_STATUS_LAYOUT)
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
  assert.ok((noTimingMetrics.totalTokens ?? 0) > 0)
  assert.equal(noTimingMetrics.turnCount, 1)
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
  assert.match(pluginSrc, /reflect\.notify\(\['conversationsToolRenderers',\s*'conversationsComposerStatusBar'\]\)/u)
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
