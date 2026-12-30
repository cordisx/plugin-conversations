import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const { messages } = await import('../src/locales.ts')
const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const {
  analyzeSessionTrace,
  estimateTextTokens,
  extractActivityCopyParts,
  formatCompactNumber,
  formatDurationMs,
  formatTraceSummaryMarkdown,
  resolveLastTurnMessageItemId,
  serializeTraceJson,
} = await import('../src/trace-analytics.ts')
const {
  buildSessionStatusIndicator,
  formatRelativeActiveTime,
  resolveSessionIndicatorTone,
} = await import('../src/session-status.ts')
const {
  PROJECTS_ROOT_SECTION_ID,
  buildConversationSections,
  emptyOrganizationState,
  setAllSectionsCollapsed,
} = await import('../src/organization.ts')
const { parseNativeGroups, parseNativeProjects } = await import('../src/native-session-metadata.ts')
const {
  SIDEBAR_DISPLAY_RULES_KEY,
  applyDisplayRulesToSections,
  isGroupInWhitelist,
  readSidebarDisplayRulesConfig,
  toggleGroupRuleForMode,
  writeSidebarDisplayRulesConfig,
} = await import('../src/sidebar-display-rules.ts')
const {
  foldFinishedTurnSegments,
  isUnfoldedNotableToolCall,
} = await import('../src/turn-process-folding.ts')
const {
  DEFAULT_TURN_FOLDING_RULES,
  isExactToolKeptUnfolded,
  readTurnFoldingRules,
  registerDynamicTurnFoldingRule,
  resetTurnFoldingRules,
  toggleKeepToolUnfoldedRule,
  writeTurnFoldingRules,
} = await import('../src/turn-folding-rules.ts')
const { resolveComposerPrimaryAction } = await import('../src/chat-composer-controls.tsx')
const {
  buildTraceWaterfall,
  computeZoomedRulerTicks,
  filterWaterfallEntries,
  formatByteSize,
  normalizeWaterfallRange,
  projectBarToRange,
} = await import('../src/trace-waterfall-model.ts')

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null
    },
    setItem(k, v) {
      map.set(k, String(v))
    },
  }
}

test('Deliverable 1 & 2: resolveLastTurnMessageItemId and extractActivityCopyParts behave accurately', () => {
  const multiStepItems = [
    { id: 'u1', kind: 'user-message', text: 'Inspect the build and run tests' },
    { id: 'r1', kind: 'reasoning', text: 'Checking package.json scripts first.' },
    { id: 'a1', kind: 'assistant-message', text: 'Let me inspect the repository layout.' },
    { id: 't1', kind: 'tool', text: 'npm test\nOutput:\nAll 12 tests passed' },
    { id: 'a2', kind: 'assistant-message', text: 'Everything passed cleanly.' },
  ]
  assert.equal(resolveLastTurnMessageItemId(multiStepItems), 'a2')
  assert.equal(resolveLastTurnMessageItemId([{ id: 'u1', kind: 'user-message', text: 'Only user' }]), 'u1')
  assert.equal(resolveLastTurnMessageItemId([{ id: 'r1', kind: 'reasoning', text: 'Only thinking' }]), undefined)

  const toolParts = extractActivityCopyParts(
    {
      id: 't1',
      kind: 'tool',
      text: 'command: git status -sb\nOutput:\n## main\n M src/index.ts',
    },
    { source: 'contract-v1', kind: 'tool', state: 'completed', name: 'functions / exec', exitCode: 0 },
  )
  assert.match(toolParts.inputText, /functions \/ exec \(exit 0\)/u)
  assert.match(toolParts.inputText, /git status -sb/u)
  assert.equal(toolParts.outputText, '## main\n M src/index.ts')
  assert.match(toolParts.fullText, /## main/u)

  const reasoningParts = extractActivityCopyParts(
    { id: 'r1', kind: 'reasoning', text: 'Comparing AST nodes carefully.' },
    { source: 'legacy', kind: 'reasoning' },
  )
  assert.equal(reasoningParts.inputText, 'Comparing AST nodes carefully.')
  assert.equal(reasoningParts.outputText, undefined)
  assert.equal(reasoningParts.fullText, 'Comparing AST nodes carefully.')
})

test('Deliverable 4: analyzeSessionTrace computes KPIs, tool distribution, trajectory, retries, heavy steps, and exports', () => {
  const projection = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-trace-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/Users/dev/cordisx',
    title: 'Trace Verification Session',
    state: 'active',
    createdAt: '2026-12-09T07:00:00.000Z',
    updatedAt: '2026-12-09T07:02:30.000Z',
    turns: [
      {
        id: 'turn-1',
        state: 'completed',
        items: [
          { id: 'u-1', kind: 'user-message', text: '帮我检查构建状态并修复测试' },
          { id: 'r-1', kind: 'reasoning', text: '**Checking build logs** and test runner config.' },
          {
            id: 't-1',
            kind: 'tool',
            text: 'npm test\nOutput:\nFAIL: assertion error',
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
            text: 'npm test\nOutput:\nPASS: 250/250',
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'completed',
              name: 'functions / exec',
              exitCode: 0,
            },
          },
          { id: 'a-1', kind: 'assistant-message', text: '测试已修复并通过。' },
        ],
      },
      {
        id: 'turn-2',
        state: 'interrupted',
        items: [
          { id: 'u-2', kind: 'user-message', text: 'Read large bundle report' },
          {
            id: 't-3',
            kind: 'tool',
            text: 'x'.repeat(4500),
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
    ],
  }

  const analytics = analyzeSessionTrace(projection)
  assert.equal(analytics.turnCount, 2)
  assert.equal(analytics.userMessageCount, 2)
  assert.equal(analytics.assistantMessageCount, 1)
  assert.equal(analytics.toolCallCount, 3)
  assert.equal(analytics.toolSuccessCount, 2)
  assert.equal(analytics.toolErrorCount, 1)
  assert.equal(analytics.toolSuccessRate, 67)
  assert.equal(analytics.reasoningCount, 1)
  assert.equal(analytics.retryCount, 1)
  assert.equal(analytics.durationMs, 150_000)
  assert.equal(formatDurationMs(analytics.durationMs), '2m 30s')
  assert.equal(analytics.tokens.source, 'estimated')
  assert.ok(analytics.tokens.total > 1000)
  assert.ok(estimateTextTokens('你好世界') > 0)
  assert.equal(formatCompactNumber(1540), '1.5k')

  // Tool distribution ranked descending
  assert.equal(analytics.tools[0]?.name, 'functions / exec')
  assert.equal(analytics.tools[0]?.count, 2)
  assert.equal(analytics.tools[0]?.errorCount, 1)
  assert.equal(analytics.tools[1]?.name, 'read_file')
  assert.equal(analytics.tools[1]?.count, 1)

  // Retry, tool error, heavy step, and interrupted turn all surfaced in diagnostics
  const issueKinds = new Set(analytics.issues.map(i => i.kind))
  assert.ok(issueKinds.has('tool-error'))
  assert.ok(issueKinds.has('retry'))
  assert.ok(issueKinds.has('heavy-step'))
  assert.ok(issueKinds.has('turn-interrupted'))

  // Measured Host usage telemetry takes precedence over estimation when present
  const measured = analyzeSessionTrace({
    ...projection,
    usage: { inputTokens: 12000, outputTokens: 3200, cacheReadTokens: 8000, totalTokens: 15200 },
  })
  assert.equal(measured.tokens.source, 'measured')
  assert.equal(measured.tokens.total, 15200)
  assert.equal(measured.tokens.cache, 8000)

  // Summary Markdown and JSON exports
  const md = formatTraceSummaryMarkdown(analytics)
  assert.match(md, /# Trace Analytics — Trace Verification Session/u)
  assert.match(md, /functions \/ exec/u)
  const parsedJson = JSON.parse(serializeTraceJson(analytics))
  assert.equal(parsedJson.schema, 'cordisx.conversations.trace-analytics/v1')
  assert.equal(parsedJson.toolCallCount, 3)
})

test('Deliverable 5 (#216): session status tones and rich hover details resolve accurately across all states', () => {
  const t = makeT(0)
  const nowMs = Date.parse('2026-12-09T08:00:00.000Z')
  const base = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 's-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    state: 'active',
    updatedAt: '2026-12-09T07:55:00.000Z',
  }

  assert.equal(resolveSessionIndicatorTone(base), 'idle')
  assert.equal(resolveSessionIndicatorTone({ ...base, activeTurn: true }), 'running')
  assert.equal(resolveSessionIndicatorTone({ ...base, pendingApproval: true }), 'waiting')
  assert.equal(resolveSessionIndicatorTone({ ...base, lastTurnState: 'failed' }), 'error')
  assert.equal(resolveSessionIndicatorTone({ ...base, lastTurnState: 'interrupted' }), 'interrupted')
  assert.equal(resolveSessionIndicatorTone({ ...base, state: 'archived' }), 'archived')
  assert.equal(resolveSessionIndicatorTone({ ...base, connectionState: 'resume-required' }), 'archived')

  assert.equal(formatRelativeActiveTime('2026-12-09T07:55:00.000Z', t, nowMs), '5 分钟前')
  const indicator = buildSessionStatusIndicator({
    session: { ...base, activeTurn: true },
    runtimeName: 'Codex',
    t,
    nowMs,
  })
  assert.equal(indicator.tone, 'running')
  assert.equal(indicator.label, '运行中')
  assert.match(indicator.titleText, /Codex/u)
  assert.match(indicator.titleText, /gpt-5\.4/u)
  assert.match(indicator.titleText, /5 分钟前/u)
})

test('Deliverable 6 (#218): custom mode nests projects under a 3-level 项目 tree separate from custom/native groups', () => {
  const t = makeT(0)
  const makeSession = (id, extras = {}) => ({
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: id },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: extras.cwd ?? '/Users/dev/misc',
    title: extras.title ?? id,
    state: 'active',
    ...extras,
  })

  const nativeGroups = parseNativeGroups([
    { id: 'ng-1', name: 'cordisx', position: 0 },
    { id: 'ng-2', name: 'Game', position: 1 },
  ])
  const nativeProjects = parseNativeProjects([
    { id: 'np-1', name: 'miniapp-mono', rootPath: '/Users/dev/miniapp-mono', position: 0 },
    { id: 'np-2', name: 'tmp', rootPath: '/tmp/scratch', position: 1 },
  ])

  const sessions = [
    makeSession('s-pin', { pinned: true, title: 'Pinned chat' }),
    makeSession('s-group', { groupName: 'cordisx', title: 'Group chat' }),
    makeSession('s-proj-1', { projectName: 'miniapp-mono', cwd: '/Users/dev/miniapp-mono', title: 'Proj A' }),
    makeSession('s-proj-2', { projectName: 'tmp', cwd: '/tmp/scratch', title: 'Scratch' }),
    makeSession('s-recent', { title: 'Ungrouped chat' }),
  ]

  let org = emptyOrganizationState()
  const sections = buildConversationSections({
    sessions,
    org,
    models: [],
    runtimeTargets: [],
    nativeGroups,
    nativeProjects,
    t,
  })

  // Level 1 order: 置顶 -> 分组维度 (cordisx) -> 最近 -> 项目维度 (single 项目 root!)
  assert.deepEqual(
    sections.map(s => [s.kind, s.label]),
    [
      ['pinned', '置顶'],
      ['native-group', 'cordisx'],
      ['ungrouped', '最近'],
      ['project-root', '项目'],
    ],
  )
  const projectRoot = sections.find(s => s.id === PROJECTS_ROOT_SECTION_ID)
  assert.ok(projectRoot)
  assert.equal(projectRoot.items.length, 0)
  assert.deepEqual(
    projectRoot.children?.map(c => [c.kind, c.label, c.items.map(i => i.ref.remoteSessionId)]),
    [
      ['project', 'miniapp-mono', ['s-proj-1']],
      ['project', 'tmp', ['s-proj-2']],
    ],
  )

  // Collapse-all polarity applies to BOTH Level 1 (项目) AND Level 2 (nested projects)
  org = setAllSectionsCollapsed(org, [], true)
  const collapsedSections = buildConversationSections({
    sessions,
    org,
    models: [],
    runtimeTargets: [],
    nativeGroups,
    nativeProjects,
    t,
  })
  const collapsedRoot = collapsedSections.find(s => s.id === PROJECTS_ROOT_SECTION_ID)
  assert.equal(collapsedRoot?.collapsed, true)
  assert.equal(collapsedRoot?.children?.every(c => c.collapsed === true), true)
})

test('Deliverable 7 (#219): blacklist & whitelist modes migrate legacy storage and filter nested 3-level projects', () => {
  const t = makeT(0)
  const storage = createMemoryStorage()

  // Legacy array with only 'only' rules migrates cleanly to whitelist mode
  storage.setItem(
    SIDEBAR_DISPLAY_RULES_KEY,
    JSON.stringify([{
      id: 'legacy-1',
      enabled: true,
      target: 'group',
      action: 'only',
      match: 'exact',
      pattern: 'cordisx',
    }]),
  )
  const migrated = readSidebarDisplayRulesConfig(storage)
  assert.equal(migrated.mode, 'whitelist')
  assert.equal(migrated.rules.length, 1)

  // Write & read structured config
  writeSidebarDisplayRulesConfig({ mode: 'blacklist', rules: migrated.rules }, storage)
  assert.equal(readSidebarDisplayRulesConfig(storage).mode, 'blacklist')

  // toggleGroupRuleForMode toggles cleanly in whitelist mode
  let wl = { mode: 'whitelist', rules: [] }
  wl = toggleGroupRuleForMode(wl, 'miniapp-mono')
  assert.equal(isGroupInWhitelist(wl, 'miniapp-mono'), true)
  wl = toggleGroupRuleForMode(wl, 'miniapp-mono')
  assert.equal(isGroupInWhitelist(wl, 'miniapp-mono'), false)

  // Apply blacklist & whitelist to nested 3-level project tree
  const org = emptyOrganizationState()
  const makeSummary = (id, title) => ({
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: id },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: `/repo/${id}`,
    title,
    state: 'active',
  })
  const nestedSections = [
    {
      id: 'native-group:cordisx',
      kind: 'native-group',
      label: 'cordisx',
      collapsed: false,
      items: [makeSummary('s1', 'Main chat')],
      emptyDroppable: false,
    },
    {
      id: PROJECTS_ROOT_SECTION_ID,
      kind: 'project-root',
      label: t('group.mode.project.short'),
      collapsed: false,
      items: [],
      children: [
        {
          id: 'project:miniapp-mono',
          kind: 'project',
          label: 'miniapp-mono',
          collapsed: false,
          items: [makeSummary('s2', 'Miniapp')],
          emptyDroppable: false,
        },
        {
          id: 'project:tmp',
          kind: 'project',
          label: 'tmp',
          collapsed: false,
          items: [makeSummary('s3', 'Temp run')],
          emptyDroppable: false,
        },
      ],
      emptyDroppable: false,
    },
  ]

  // Blacklist hides `tmp` nested project while keeping `miniapp-mono` and `cordisx`
  const blResult = applyDisplayRulesToSections({
    sections: nestedSections,
    mode: 'blacklist',
    rules: [{ id: 'b1', enabled: true, target: 'group', action: 'hide', match: 'exact', pattern: 'tmp' }],
    org,
    runtimeTargets: [],
  })
  assert.equal(blResult.sections.length, 2)
  assert.deepEqual(blResult.sections[1]?.children?.map(c => c.label), ['miniapp-mono'])

  // Whitelist keeps ONLY `miniapp-mono` inside `项目`
  const wlResult = applyDisplayRulesToSections({
    sections: nestedSections,
    mode: 'whitelist',
    rules: [{ id: 'w1', enabled: true, target: 'group', action: 'only', match: 'exact', pattern: 'miniapp-mono' }],
    org,
    runtimeTargets: [],
  })
  assert.equal(wlResult.sections.length, 1)
  assert.equal(wlResult.sections[0]?.kind, 'project-root')
  assert.deepEqual(wlResult.sections[0]?.children?.map(c => c.label), ['miniapp-mono'])
})

test('Source wiring contract: turn-end actions, context menus, promoted header shortcuts, Trace panel, status dots, and cordisx/ui DisplayRulesDialog', async () => {
  const [
    turnListSrc,
    turnItemSrc,
    activitySrc,
    headerSrc,
    headerMenuSrc,
    interactionsCss,
    cardSrc,
    listSrc,
    rulesDialogFileSrc,
    rulesControlsSrc,
    tracePanelSrc,
  ] = await Promise.all([
    readFile(new URL('../src/chat-turn-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-turn-item.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/activity-run-group.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-header.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/session-header-menu.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-interactions.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation-card.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/display-rules-dialog.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/display-rules-controls.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-analytics-panel.tsx', import.meta.url), 'utf8'),
  ])
  const turnViewSrc = `${turnListSrc}\n${turnItemSrc}`
  const rulesDialogSrc = `${rulesDialogFileSrc}\n${rulesControlsSrc}`

  // Deliverable 1 & 2 (updated: every user message + last turn assistant message renders inline action bar)
  assert.match(turnViewSrc, /showInlineBar && \(\s*<MessageActionBar/u)
  assert.match(turnViewSrc, /data-turn-last-message=/u)
  assert.match(turnViewSrc, /openActivityContextMenu/u)
  assert.match(activitySrc, /onContextMenu=\{event => openStepMenu/u)
  assert.match(interactionsCss, /z-index:\s*2147483615/u)

  // Deliverable 3 & 4 (open-new-tab lives only in sidebar card menu, not chat header)
  assert.match(headerSrc, /data-header-action='pin'/u)
  assert.match(headerSrc, /data-header-action='copy-link'/u)
  assert.doesNotMatch(
    headerSrc,
    /data-header-action='open-new-tab'|cx-header-quick-link|t\('session\.open\.new\.tab'\)/u,
  )
  assert.match(headerSrc, /data-header-action='trace'/u)
  assert.match(headerMenuSrc, /<ConversationCardMenu\b/u)
  const cardMenuSrc = await readFile(new URL('../src/conversation-card-menu.tsx', import.meta.url), 'utf8')
  assert.match(cardMenuSrc, /rel='noopener noreferrer'/u)
  assert.match(cardMenuSrc, /t\('session\.open\.new\.tab'\)/u)
  assert.match(cardMenuSrc, /t\('session\.copy\.markdown'\)/u)
  assert.match(tracePanelSrc, /<TraceOverviewDashboard\b/u)
  const overviewDashSrc = await readFile(new URL('../src/trace-overview-dashboard.tsx', import.meta.url), 'utf8')
  assert.match(overviewDashSrc, /cx-tod-kpi-grid/u)
  assert.match(overviewDashSrc, /cx-tod-trend-card/u)
  assert.match(overviewDashSrc, /cx-tod-leaderboards/u)

  // Deliverable 5 (#216) & 6 (#218)
  const statusIconSrc = await readFile(new URL('../src/session-status-icon.tsx', import.meta.url), 'utf8')
  assert.match(cardSrc, /SessionRuntimeStatusIcon/u)
  assert.match(statusIconSrc, /cx-row-status-dot/u)
  assert.match(statusIconSrc, /cx-status-hover-tooltip/u)
  assert.match(listSrc, /cx-project-tree-children/u)
  assert.match(listSrc, /data-depth='2'/u)

  // Deliverable 7 (#219): official cordisx/ui primitives, zero raw <select>, equal-width segmented tabs & mode cards
  assert.match(rulesDialogSrc, /data-rules-tablist='true'/u)
  assert.match(rulesDialogSrc, /data-rules-mode-grid='true'/u)
  assert.match(rulesDialogSrc, /SearchField/u)
  assert.match(rulesDialogSrc, /<Select\b/u)
  assert.match(rulesDialogSrc, /resolveHostDialog/u)
  assert.doesNotMatch(rulesDialogSrc, /<select\b/u)

  // Deliverable 8 (#221): zero layout-shift floating toast & in-place checkmark on copy (no inline feedback flow notice!)
  const [actionBarSrc, activityCss, contTimelineSrc] = await Promise.all([
    readFile(new URL('../src/message-action-bar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/activity-run.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/continuation-timeline.ts', import.meta.url), 'utf8'),
  ])
  assert.match(headerSrc, /cx-floating-feedback-toast/u)
  assert.doesNotMatch(headerSrc, /cx-chat-notices|cx-notice|pushToast\(/u)
  assert.match(interactionsCss, /\.cx-floating-feedback-toast[\s\S]*?position:\s*fixed/u)
  assert.match(actionBarSrc, /data-copied=\{copied \? 'true' : undefined\}/u)
  assert.match(turnListSrc, /prepareStitchedTurnsWithMultiSelect/u)
  assert.match(contTimelineSrc, /foldFinishedTurnSegments/u)
  assert.match(activityCss, /\.cx-notable-tool-wrap/u)
  const permissionMenuSrc = await readFile(new URL('../src/execution-permission-menu.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(permissionMenuSrc, /cx-permission-axes/u)
})

test('Addendum #221: finished turns fold ordinary intermediate commentary/tools while keeping appended messages and Feishu/cross-task tools unfolded', () => {
  const execTool = (id, text = 'git status') => ({
    id,
    kind: 'tool',
    text,
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state: 'completed',
      name: 'functions / exec',
    },
  })
  const feishuTool = {
    id: 't-feishu',
    kind: 'tool',
    text: 'lark-cli im +messages-send --chat oc_123 --text "上线完成"',
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state: 'completed',
      name: 'lark / im_send',
    },
  }
  const crossTaskTool = {
    id: 't-cross',
    kind: 'tool',
    text: 'codex chats send --session s-other "同步完成"',
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state: 'completed',
      name: 'functions / exec',
    },
  }

  assert.equal(isUnfoldedNotableToolCall(execTool('t-plain', 'npm test')), false)
  assert.equal(isUnfoldedNotableToolCall(feishuTool), true)
  assert.equal(isUnfoldedNotableToolCall(crossTaskTool), true)

  const items = [
    { id: 'u1', kind: 'user-message', text: '帮我发布并通知飞书和另一个任务' },
    { id: 'r1', kind: 'reasoning', text: 'Planning release steps' },
    { id: 'a-mid-1', kind: 'assistant-message', text: '我先检查一下构建和单测。' },
    execTool('t1', 'npm test'),
    feishuTool,
    { id: 'u-steer', kind: 'user-message', text: '顺便把结果发给验收任务' },
    { id: 'a-mid-2', kind: 'assistant-message', text: '收到，马上同步。' },
    execTool('t2', 'git rev-parse HEAD'),
    crossTaskTool,
    { id: 'a-final', kind: 'assistant-message', text: '已完成发布，并同步到飞书与验收任务。' },
  ]

  // Finished turn folds intermediate commentary & ordinary exec tools, but keeps u1, feishuTool, u-steer, crossTaskTool, and a-final visible!
  const folded = foldFinishedTurnSegments(items, 'completed')
  assert.deepEqual(
    folded.map(s => [s.kind, s.kind === 'activity-run' ? s.entries.map(e => e.item.id) : s.item.id]),
    [
      ['message', 'u1'],
      ['activity-run', ['r1', 'a-mid-1', 't1']],
      ['notable-tool', 't-feishu'],
      ['message', 'u-steer'],
      ['activity-run', ['a-mid-2', 't2']],
      ['notable-tool', 't-cross'],
      ['message', 'a-final'],
    ],
  )
  assert.equal(folded[1].entries[1].commentary, true)

  // Failed turns also fold ordinary intermediate steps cleanly
  const failedFolded = foldFinishedTurnSegments(
    [
      { id: 'u1', kind: 'user-message', text: 'Run build' },
      { id: 'a-mid', kind: 'assistant-message', text: 'Running build...' },
      execTool('t1', 'npm run build'),
      { id: 'a-end', kind: 'assistant-message', text: 'Build failed on step 2.' },
    ],
    'failed',
  )
  assert.deepEqual(
    failedFolded.map(s => s.kind),
    ['message', 'activity-run', 'message'],
  )

  // In-progress turns keep intermediate assistant messages visible while streaming!
  const live = foldFinishedTurnSegments(items, 'in-progress')
  assert.ok(live.some(s => s.kind === 'message' && s.item.id === 'a-mid-1'))
})

test('Addendum #222: dynamic turn-folding rules support toggle/edit/delete, runtime registration, and 1-click tool context-menu toggle', () => {
  const storage = createMemoryStorage()
  // Seeds editable built-in defaults out of the box
  const initial = readTurnFoldingRules(storage)
  assert.equal(initial.length, DEFAULT_TURN_FOLDING_RULES.length)

  // 1-click toggle adds exact tool rule and toggles it back off cleanly
  const toggledOn = toggleKeepToolUnfoldedRule(initial, 'custom / deploy')
  assert.equal(toggledOn.keptUnfolded, true)
  assert.equal(isExactToolKeptUnfolded(toggledOn.rules, 'custom / deploy'), true)
  writeTurnFoldingRules(toggledOn.rules, storage)
  const restored = readTurnFoldingRules(storage)
  assert.equal(isExactToolKeptUnfolded(restored, 'custom / deploy'), true)

  const customTool = {
    id: 't-deploy',
    kind: 'tool',
    text: 'deploy prod',
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state: 'completed',
      name: 'custom / deploy',
    },
  }
  assert.equal(isUnfoldedNotableToolCall(customTool, undefined, restored), true)

  const toggledOff = toggleKeepToolUnfoldedRule(restored, 'custom / deploy')
  assert.equal(toggledOff.keptUnfolded, false)
  assert.equal(isExactToolKeptUnfolded(toggledOff.rules, 'custom / deploy'), false)
  assert.equal(isUnfoldedNotableToolCall(customTool, undefined, toggledOff.rules), false)

  // Dynamic extension registration works without touching static code and cleans up cleanly
  const dispose = registerDynamicTurnFoldingRule({
    id: 'ext-slack-notify',
    enabled: true,
    field: 'toolName',
    match: 'prefix',
    pattern: 'slack /',
  })
  const slackTool = {
    id: 't-slack',
    kind: 'tool',
    text: 'post to #releases',
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state: 'completed',
      name: 'slack / post_message',
    },
  }
  assert.equal(isUnfoldedNotableToolCall(slackTool, undefined, []), true)
  dispose()
  assert.equal(isUnfoldedNotableToolCall(slackTool, undefined, []), false)

  // Reset restores defaults cleanly
  const reset = resetTurnFoldingRules(storage)
  assert.equal(reset.length, DEFAULT_TURN_FOLDING_RULES.length)
})

test('Addendum #224: smart context-aware composer primary action adapts across idle/running/empty/draft/pending states', () => {
  // 1. Idle + Empty -> disabled send
  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: false,
      hasDraftContent: false,
      canSteer: true,
      canControlTurn: true,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: true,
      steerDisabled: true,
    }),
    { mode: 'send', disabled: true, showSecondaryStop: false },
  )

  // 2. Idle + Draft -> active send
  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: false,
      hasDraftContent: true,
      canSteer: true,
      canControlTurn: true,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: false,
      steerDisabled: true,
    }),
    { mode: 'send', disabled: false, showSecondaryStop: false },
  )

  // 3. Running + Empty -> active stop square (no secondary stop needed)
  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: true,
      hasDraftContent: false,
      canSteer: true,
      canControlTurn: true,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: true,
      steerDisabled: true,
    }),
    { mode: 'stop', disabled: false, showSecondaryStop: false },
  )

  // 4a. Running + Draft + Steer supported -> steer primary + compact secondary stop
  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: true,
      hasDraftContent: true,
      canSteer: true,
      canControlTurn: true,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: false,
      steerDisabled: false,
    }),
    { mode: 'steer', disabled: false, showSecondaryStop: true },
  )

  // 4b. Running + Draft + Interrupt-only (no steer) -> queue primary + compact secondary stop
  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: true,
      hasDraftContent: true,
      canSteer: false,
      canControlTurn: true,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: false,
      steerDisabled: false,
    }),
    { mode: 'queue', disabled: false, showSecondaryStop: true },
  )

  // 5. Pending -> disabled spinner
  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: true,
      hasDraftContent: true,
      canSteer: true,
      canControlTurn: true,
      canSubmitTurn: true,
      busy: true,
      submitDisabled: true,
      steerDisabled: true,
    }),
    { mode: 'pending', disabled: true, showSecondaryStop: false },
  )
})

test('Refinements (#229): full-pane Trace view, header breadcrumb, no panel heading, and header Runtime+Status icon', async () => {
  const [chatPaneSrc, chatHeaderSrc, tracePanelSrc, useTraceSrc, cardSrc] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-header.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-analytics-panel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-trace-panel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation-card.tsx', import.meta.url), 'utf8'),
  ])

  // 1. Full-pane Trace replaces both message list and composer below ChatHeader
  assert.match(chatPaneSrc, /const showTraceStage = tracePanel\.open && !!displayedChat/u)
  assert.match(chatPaneSrc, /showTraceStage\s*\?\s*\(\s*<div className='cx-trace-stage' data-trace-open='true'>/u)
  assert.match(
    useTraceSrc,
    /const selectTurnInChat = \(turnId: string\) => \{\s*setSelectedTurnId\(turnId\)\s*setOpen\(false\)/u,
  )
  assert.match(
    useTraceSrc,
    /const locateStepInChat = \(turnId: string, stepId: string\) => \{[\s\S]*?setOpen\(false\)/u,
  )

  // 2. Header breadcrumb `会话名 / Trace` and removed internal Trace title bar
  assert.match(chatHeaderSrc, /className='cx-header-breadcrumb'/u)
  assert.match(
    chatHeaderSrc,
    /className='cx-header-breadcrumb-link'[\s\S]*?onClick=\{onCloseTrace \?\? onToggleTrace\}/u,
  )
  assert.match(chatHeaderSrc, /className='cx-header-breadcrumb-current' aria-current='page'>Trace<\/span>/u)
  assert.doesNotMatch(tracePanelSrc, /cx-trace-header/u)
  assert.doesNotMatch(tracePanelSrc, /cx-trace-heading/u)
  assert.match(tracePanelSrc, /className='cx-trace-toolbar'/u)

  // 3. Shared SessionRuntimeStatusIcon rendered left of chat title in ChatHeader and in ConversationCard
  assert.match(
    chatHeaderSrc,
    /<SessionRuntimeStatusIcon[\s\S]*?placement='below'[\s\S]*?className='cx-header-runtime-icon'/u,
  )
  assert.match(cardSrc, /<SessionRuntimeStatusIcon[\s\S]*?placement='right'/u)

  // 4. Trace toolbar polish (#238): shared --cx-column-inset axis, 14px tab icons, and header-matched icon-only actions
  const [traceCss, wfCss] = await Promise.all([
    readFile(new URL('../src/trace-analytics.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall.css', import.meta.url), 'utf8'),
  ])
  assert.match(tracePanelSrc, /<OverviewTabIcon \/>/u)
  assert.match(tracePanelSrc, /<TimelineTabIcon \/>/u)
  assert.match(tracePanelSrc, /<IssuesTabIcon \/>/u)
  assert.match(tracePanelSrc, /data-trace-action='copy-summary'/u)
  assert.match(tracePanelSrc, /data-trace-action='export-json'/u)
  assert.match(tracePanelSrc, /cx-header-quick-btn cx-trace-toolbar-icon-btn/u)
  assert.match(traceCss, /\.cx-trace-toolbar[\s\S]*?padding:\s*8px var\(--cx-column-inset, 12px\)/u)
  assert.match(traceCss, /\.cx-trace-body[\s\S]*?padding:\s*16px var\(--cx-column-inset, 12px\) 28px/u)
  assert.match(wfCss, /\.cx-wf-filter-bar[\s\S]*?padding:\s*8px var\(--cx-column-inset, 12px\)/u)
})

test('Refinements (#231 & #233): Chrome DevTools Network Waterfall model, top overview brush zoom, and split inspector', async () => {
  const projection = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-wf' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/repo',
    title: 'Waterfall Session',
    state: 'active',
    turns: [
      {
        id: 'turn-1',
        state: 'completed',
        items: [
          {
            id: 'u-1',
            kind: 'user-message',
            text: 'Check status and notify Lark',
            startedAt: '2026-12-09T07:00:00.000Z',
            completedAt: '2026-12-09T07:00:01.000Z',
          },
          {
            id: 'r-1',
            kind: 'reasoning',
            text: 'Planning command and Lark broadcast',
            startedAt: '2026-12-09T07:00:01.000Z',
            completedAt: '2026-12-09T07:00:03.000Z',
          },
          {
            id: 't-1',
            kind: 'tool',
            text: 'npm test\nOutput:\nFAIL',
            startedAt: '2026-12-09T07:00:03.000Z',
            completedAt: '2026-12-09T07:00:05.000Z',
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
            text: 'npm test\nOutput:\nPASS',
            startedAt: '2026-12-09T07:00:05.000Z',
            completedAt: '2026-12-09T07:00:07.000Z',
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
            id: 't-3',
            kind: 'tool',
            text: 'lark-cli im +messages-send --chat oc_1 --text "done"\nOutput:\n{"ok":true}',
            startedAt: '2026-12-09T07:00:07.000Z',
            completedAt: '2026-12-09T07:00:09.000Z',
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'completed',
              name: 'lark / im_send',
              exitCode: 0,
            },
          },
          {
            id: 'a-1',
            kind: 'assistant-message',
            text: 'All checks passed and notified Lark.',
            startedAt: '2026-12-09T07:00:09.000Z',
            completedAt: '2026-12-09T07:00:10.000Z',
          },
        ],
      },
    ],
  }

  const wf = buildTraceWaterfall(projection)
  assert.equal(wf.hasRealTiming, true)
  assert.equal(wf.totalSpanMs, 10_000)
  assert.deepEqual(wf.rulerTicks, ['0ms', '2.5s', '5.0s', '7.5s', '10s'])
  assert.equal(wf.entries.length, 6)
  assert.equal(wf.entries[0]?.category, 'message')
  assert.equal(wf.entries[1]?.category, 'reasoning')
  assert.equal(wf.entries[2]?.status, 'failed')
  assert.equal(wf.entries[3]?.status, 'retry')
  assert.equal(wf.entries[4]?.category, 'notable-tool')
  assert.equal(wf.entries[5]?.category, 'message')
  assert.equal(formatByteSize(1536), '1.5 KB')

  // DevTools filters: type, tool, keyword, and brushed range
  assert.equal(filterWaterfallEntries(wf.entries, { typeFilter: 'reasoning' }).length, 1)
  assert.equal(filterWaterfallEntries(wf.entries, { typeFilter: 'tool' }).length, 3)
  assert.equal(filterWaterfallEntries(wf.entries, { typeFilter: 'message' }).length, 2)
  assert.equal(filterWaterfallEntries(wf.entries, { typeFilter: 'error' }).length, 2)
  assert.equal(filterWaterfallEntries(wf.entries, { typeFilter: 'all', query: 'lark' }).length, 4)

  // Overview strip brush zoom & ruler re-projection
  const brushed = normalizeWaterfallRange(30, 70)
  assert.deepEqual(brushed, { startPct: 30, endPct: 70 })
  const inBrush = filterWaterfallEntries(wf.entries, { typeFilter: 'all', range: brushed })
  assert.ok(inBrush.some(e => e.stepId === 't-1'))
  assert.ok(inBrush.some(e => e.stepId === 't-2'))
  assert.ok(!inBrush.some(e => e.stepId === 'u-1'))
  const projected = projectBarToRange(wf.entries[2], brushed)
  assert.equal(projected.leftPct, 0)
  assert.equal(projected.widthPct, 50)
  assert.deepEqual(computeZoomedRulerTicks(brushed, true, 10_000), ['3.0s', '4.0s', '5.0s', '6.0s', '7.0s'])

  // UI wiring: Top Overview strip + DevTools table + Split Inspector tabs + Locate in chat
  const [wfSrc, wfCss, ovSrc, ovCss] = await Promise.all([
    readFile(new URL('../src/trace-waterfall.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-waterfall.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-overview.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-overview.css', import.meta.url), 'utf8'),
  ])
  assert.match(wfSrc, /<TraceOverview\b/u)
  assert.match(ovSrc, /data-wf-overview='true'/u)
  assert.match(ovSrc, /onPointerDown=\{handleOverviewPointerDown\}/u)
  assert.match(ovSrc, /data-wf-reset-range='true'/u)
  assert.match(wfSrc, /data-wf-inspector='true'/u)
  assert.match(wfSrc, /data-wf-locate='true'/u)
  assert.match(ovCss, /\.cx-wf-overview-strip/u)
  assert.match(wfCss, /\.cx-wf-inspector/u)
})
