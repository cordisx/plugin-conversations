import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const { messages } = await import('../src/locales.ts')
const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const {
  CODEX_EXECUTION_PRESETS,
  EXECUTION_POLICY_LAST_PRESET_KEY,
  lookupRuntimeDefaultPolicy,
  readCatalogRuntimeDefaultPolicies,
  readLastExecutionPreset,
  readSessionDefaultExecutionPolicy,
  resolveEffectiveExecutionPolicy,
  writeLastExecutionPreset,
} = await import('../src/execution-policy-preference.ts')
const {
  SIDEBAR_DISPLAY_RULES_KEY,
  addHideGroupRule,
  applyDisplayRulesToSections,
  matchesDisplayRule,
  readSidebarDisplayRules,
  validateDisplayRulePattern,
  writeSidebarDisplayRules,
} = await import('../src/sidebar-display-rules.ts')
const { emptyOrganizationState } = await import('../src/organization.ts')

function createMemoryStorage() {
  const map = new Map()
  return {
    map,
    getItem(k) {
      return map.has(k) ? map.get(k) : null
    },
    setItem(k, v) {
      map.set(k, String(v))
    },
  }
}

async function loadActivityRunHelpers() {
  const source = await readFile(new URL('../src/activity-run-group.tsx', import.meta.url), 'utf8')
  const durationUrl = new URL('../src/activity-run-duration.ts', import.meta.url).href
  const historyUrl = new URL('../src/history-activity.ts', import.meta.url).href
  const localesUrl = new URL('../src/locales.ts', import.meta.url).href
  const toolFormatUrl = new URL('../src/tool-activity-format.ts', import.meta.url).href
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: 'cordisx/react',
    },
  }).outputText
    .replaceAll("'./activity-run-duration.js'", `'${durationUrl}'`)
    .replaceAll("'./history-activity.js'", `'${historyUrl}'`)
    .replaceAll("'./locales.js'", `'${localesUrl}'`)
    .replaceAll("'./tool-activity-format.js'", `'${toolFormatUrl}'`)
    .replace(/import[^\n]+(?:cordisx\/react|activity-run\.css|tool-activity-body\.js)[^\n]+;\n?/gu, '')
    .replace(/function RunChevron[\s\S]*$/u, '')
  return await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
}

const { groupTurnItems, stripMarkdownPreview, summarizeActivityRun } = await loadActivityRunHelpers()

test('Item 7: 4-tier execution policy resolution prioritizes observed -> last-selected (per-runtime/global) -> runtime default -> platform default ask', () => {
  const storage = createMemoryStorage()

  // Tier 4: concrete CordisX platform default (`ask` = workspace-write + on-request), never unobserved.
  const tier4 = resolveEffectiveExecutionPolicy({ runtimeId: 'codex', storage })
  assert.equal(tier4.source, 'platform-default')
  assert.equal(tier4.category, 'ask')
  assert.deepEqual(tier4.policy, CODEX_EXECUTION_PRESETS.ask)
  assert.equal(tier4.fullAccess, false)

  // Tier 3: runtime default policy from Host catalog or session metadata overrides platform default.
  const catalogPolicies = readCatalogRuntimeDefaultPolicies({
    runtimeDefaultPolicies: {
      codex: { scope: 'read-only', approval: 'on-request', reviewer: 'user', source: 'codex-config' },
      'claude-code': { scope: 'full-access', approval: 'never', reviewer: 'user', source: 'claude-settings' },
    },
  })
  const codexDefault = lookupRuntimeDefaultPolicy(catalogPolicies, 'codex')
  const claudeDefault = lookupRuntimeDefaultPolicy(catalogPolicies, 'claude')
  assert.equal(codexDefault?.scope, 'read-only')
  assert.equal(claudeDefault?.scope, 'full-access')

  const tier3Codex = resolveEffectiveExecutionPolicy({
    runtimeId: 'codex',
    defaultPolicy: codexDefault,
    storage,
  })
  assert.equal(tier3Codex.source, 'runtime-default')
  assert.equal(tier3Codex.category, 'read-only')
  assert.equal(tier3Codex.fullAccess, false)

  const sessionDefault = readSessionDefaultExecutionPolicy({
    defaultExecutionPolicy: { scope: 'workspace-write', approval: 'on-request', reviewer: 'auto-review' },
  })
  const tier3Session = resolveEffectiveExecutionPolicy({
    runtimeId: 'aiden',
    defaultPolicy: sessionDefault,
    storage,
  })
  assert.equal(tier3Session.source, 'runtime-default')
  assert.equal(tier3Session.category, 'approve-for-me')

  // Tier 2: user's last-selected preset persisted to shared localStorage key overrides runtime default.
  writeLastExecutionPreset('approve-for-me', 'codex', storage)
  assert.equal(readLastExecutionPreset('codex', storage), 'approve-for-me')
  assert.equal(readLastExecutionPreset('aiden', storage), 'approve-for-me') // global fallback
  const storedRaw = JSON.parse(storage.getItem(EXECUTION_POLICY_LAST_PRESET_KEY))
  assert.equal(storedRaw.global, 'approve-for-me')
  assert.equal(storedRaw.byRuntime.codex, 'approve-for-me')

  writeLastExecutionPreset('full-access', 'claude-code', storage)
  assert.equal(readLastExecutionPreset('codex', storage), 'approve-for-me') // per-runtime preserved!
  assert.equal(readLastExecutionPreset('claude-code', storage), 'full-access')

  const tier2 = resolveEffectiveExecutionPolicy({
    runtimeId: 'codex',
    defaultPolicy: codexDefault,
    storage,
  })
  assert.equal(tier2.source, 'last-selected')
  assert.equal(tier2.category, 'approve-for-me')

  // Tier 1: live observed session policy always wins over localStorage & defaults.
  const observed = {
    contract: 'cordisx.platform-execution-policy/v1',
    schemaVersion: 1,
    access: 'observed',
    scope: 'full-access',
    approval: 'never',
    reviewer: 'user',
  }
  const tier1 = resolveEffectiveExecutionPolicy({
    observedPolicy: observed,
    selectedPreset: 'read-only',
    runtimeId: 'codex',
    defaultPolicy: codexDefault,
    storage,
  })
  assert.equal(tier1.source, 'observed')
  assert.equal(tier1.category, 'full-access')
  assert.equal(tier1.fullAccess, true)
})

test('Item 8: groupTurnItems & summarizeActivityRun collapse consecutive tool calls and reasoning runs in Codex style', () => {
  const zhDict = messages(0)
  const enDict = messages(1)
  const tZh = k => zhDict[k] ?? k
  const tEn = k => enDict[k] ?? k

  assert.equal(stripMarkdownPreview('**Checking session synchronization**'), 'Checking session synchronization')
  assert.equal(stripMarkdownPreview('## `Narrowing` checks'), 'Narrowing checks')

  // Matches Screenshot 4: 4 completed tool calls + 3 reasoning blocks between assistant paragraphs!
  const turnItems = [
    { id: 'r0', kind: 'reasoning', text: '**Checking session synchronization**' },
    { id: 'a0', kind: 'assistant-message', text: '我查一下两个独立对话的最新状态和回报。' },
    {
      id: 't1',
      kind: 'tool',
      text: 'functions / exec',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'completed',
        name: 'functions / exec',
      },
    },
    {
      id: 't2',
      kind: 'tool',
      text: 'functions / exec',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'completed',
        name: 'functions / exec',
      },
    },
    { id: 'r1', kind: 'reasoning', text: '**Narrowing synchronization checks**' },
    {
      id: 't3',
      kind: 'tool',
      text: 'functions / exec',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'completed',
        name: 'functions / exec',
      },
    },
    {
      id: 't4',
      kind: 'tool',
      text: 'functions / exec',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'completed',
        name: 'functions / exec',
      },
    },
    { id: 'r2', kind: 'reasoning', text: '**Addressing synchronization issues**' },
    { id: 'r3', kind: 'reasoning', text: '**Considering synchronization methods**' },
    { id: 'a1', kind: 'assistant-message', text: '是的，需求评测对话这次完成后没有主动同步给我。' },
  ]

  const segments = groupTurnItems(turnItems, 'completed')
  assert.deepEqual(
    segments.map(s => [s.kind, s.kind === 'activity-run' ? s.entries.length : s.item.id]),
    [
      ['activity-run', 1],
      ['message', 'a0'],
      ['activity-run', 7],
      ['message', 'a1'],
    ],
  )

  const singleSummaryZh = summarizeActivityRun(segments[0].entries, 'completed', false, tZh)
  assert.equal(singleSummaryZh.label, '已思考 · Checking session synchronization')
  assert.equal(singleSummaryZh.live, false)

  const multiSummaryZh = summarizeActivityRun(segments[2].entries, 'completed', false, tZh)
  assert.equal(multiSummaryZh.label, '已完成 4 项工具调用 · 3 步推理')
  assert.equal(multiSummaryZh.hasIssue, false)

  const multiSummaryEn = summarizeActivityRun(segments[2].entries, 'completed', false, tEn)
  assert.equal(multiSummaryEn.label, 'Completed 4 tool calls · 3 reasoning steps')

  // Active running turn shows live step indicator cleanly.
  const liveItems = [
    {
      id: 'lt1',
      kind: 'tool',
      text: 'npm test',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'in-progress',
        name: 'functions / exec',
      },
    },
  ]
  const liveSegments = groupTurnItems(liveItems, 'in-progress')
  const liveSummary = summarizeActivityRun(liveSegments[0].entries, 'in-progress', true, tZh)
  assert.equal(liveSummary.live, true)
  assert.equal(liveSummary.label, '正在执行 functions / exec')

  // Hard error and unknown protocol items stay standalone instead of being hidden inside a collapsed run.
  const errorSegments = groupTurnItems(
    [
      { id: 'r-ok', kind: 'reasoning', text: 'Checking' },
      {
        id: 'err-1',
        kind: 'unknown',
        text: 'network timeout',
        activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'error', state: 'failed' },
      },
      { id: 'unk-1', kind: 'unknown', text: 'future item' },
    ],
    'failed',
  )
  assert.deepEqual(
    errorSegments.map(s => s.kind),
    ['activity-run', 'standalone', 'standalone'],
  )
})

test('Item 9 & Item 10 & Addendum #193: uniform 34px row height token, icon-only provider & runtime triggers, and More menu wiring', async () => {
  const [convCss, listCss, toolbarCss, createMenus, chatToolbar, subcard, activityGroup] = await Promise.all([
    readFile(new URL('../src/conversation.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation-list.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/list-toolbar.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-target-menus.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-toolbar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-subcard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/activity-run-group.tsx', import.meta.url), 'utf8'),
  ])

  // Item 9: ONE shared --cx-sidebar-row-height token applied to New Chat, Group Header, Group Toggle, and Session Row.
  assert.match(convCss, /--cx-sidebar-row-height:\s*34px/u)
  assert.match(listCss, /\.cx-new-chat-row\s*\{[\s\S]*?height:\s*var\(--cx-sidebar-row-height,\s*34px\)/u)
  assert.match(listCss, /\.cx-group-header\s*\{[\s\S]*?height:\s*var\(--cx-sidebar-row-height,\s*34px\)/u)
  assert.match(listCss, /\.cx-group-toggle\s*\{[\s\S]*?height:\s*var\(--cx-sidebar-row-height,\s*34px\)/u)
  assert.match(listCss, /\.cx-conversation-row\s*\{[\s\S]*?height:\s*var\(--cx-sidebar-row-height,\s*34px\)/u)

  // Item 10: More menu & submenu render at z-index > 2147483500 (above Host Manager root).
  assert.match(toolbarCss, /\.cx-sidebar-more-popover\s*\{[\s\S]*?z-index:\s*2147483610/u)
  assert.match(toolbarCss, /\.cx-sidebar-more-submenu\s*\{[\s\S]*?z-index:\s*2147483611/u)

  // Item 8: ActivityRunGroup defaults collapsed and auto-collapses when live run completes.
  assert.match(activityGroup, /useState\(false\)/u)
  assert.match(activityGroup, /wasLiveRef\.current && !isLiveActiveRun && !userToggledRef\.current/u)

  // Addendum #193: Provider & Runtime triggers render icon-only while preserving full accessible labels and model name trigger.
  const createProviderBtn = createMenus.match(/ref=\{providerBtnRef\}[\s\S]*?<\/button>/u)
  assert.ok(createProviderBtn)
  assert.match(createProviderBtn[0], /cx-trigger-icon-only/u)
  assert.match(createProviderBtn[0], /data-icon-only='true'/u)
  assert.doesNotMatch(createProviderBtn[0], /cx-model-trigger-label/u)

  const chatProviderBtn = chatToolbar.match(/ref=\{providerBtnRef\}[\s\S]*?<\/button>/u)
  assert.ok(chatProviderBtn)
  assert.match(chatProviderBtn[0], /cx-trigger-icon-only/u)
  assert.match(chatProviderBtn[0], /data-icon-only='true'/u)
  assert.doesNotMatch(chatProviderBtn[0], /cx-model-trigger-label/u)

  // Model selector STILL displays model name label.
  assert.match(createMenus, /ref=\{modelBtnRef\}[\s\S]*?cx-model-trigger-label/u)
  assert.match(chatToolbar, /ref=\{modelBtnRef\}[\s\S]*?cx-model-trigger-label/u)

  // Runtime trigger is icon-only (no cx-subcard-runtime-label) while keeping dropdown names.
  assert.doesNotMatch(subcard, /cx-subcard-runtime-label/u)
  assert.match(subcard, /cx-model-option-name/u)
})

test('Addendum #196: display rules validate safely, persist to localStorage, and filter groups and sessions accurately', () => {
  // Safe regex & pattern validation never throws.
  assert.deepEqual(validateDisplayRulePattern('contains', '   '), { valid: false, reason: 'empty' })
  assert.deepEqual(validateDisplayRulePattern('contains', 'x'.repeat(201)), { valid: false, reason: 'too-long' })
  assert.deepEqual(validateDisplayRulePattern('regex', '[unclosed'), { valid: false, reason: 'invalid-regex' })
  assert.deepEqual(validateDisplayRulePattern('regex', '^cx-public-prose-.*$'), { valid: true })

  // Match modes: contains, prefix, exact, regex (case-insensitive & safe on malformed regex).
  assert.equal(
    matchesDisplayRule(
      { id: '1', enabled: true, target: 'group', action: 'hide', match: 'contains', pattern: 'TMP' },
      'my-tmp-folder',
    ),
    true,
  )
  assert.equal(
    matchesDisplayRule(
      { id: '2', enabled: true, target: 'title', action: 'hide', match: 'prefix', pattern: 'polish-' },
      'polish-empty-check',
    ),
    true,
  )
  assert.equal(
    matchesDisplayRule(
      { id: '3', enabled: true, target: 'group', action: 'hide', match: 'exact', pattern: 'tmp' },
      'tmp-2',
    ),
    false,
  )
  assert.equal(
    matchesDisplayRule({
      id: '4',
      enabled: true,
      target: 'title',
      action: 'hide',
      match: 'regex',
      pattern: '^cx-public-prose-',
    }, 'cx-public-prose-123'),
    true,
  )
  assert.equal(
    matchesDisplayRule(
      { id: '5', enabled: true, target: 'title', action: 'hide', match: 'regex', pattern: '[bad' },
      'anything',
    ),
    false,
  )

  // localStorage persistence round-trip & 1-click addHideGroupRule deduplication.
  const storage = createMemoryStorage()
  let rules = addHideGroupRule([], 'tmp')
  rules = addHideGroupRule(rules, 'TMP') // deduplicates exact case-insensitive rule
  assert.equal(rules.length, 1)
  writeSidebarDisplayRules(rules, storage)
  const restored = readSidebarDisplayRules(storage)
  assert.equal(restored.length, 1)
  assert.equal(restored[0].target, 'group')
  assert.equal(restored[0].action, 'hide')
  assert.equal(restored[0].match, 'exact')
  assert.equal(restored[0].pattern, 'tmp')
  assert.ok(storage.getItem(SIDEBAR_DISPLAY_RULES_KEY))

  // Section & session filtering across group, title, cwd, runtime, provider, and bypass toggle.
  const org = emptyOrganizationState()
  const makeSummary = (providerId, id, title, cwd, runtimeId) => ({
    ref: { providerId, remoteSessionId: id },
    hostId: `${providerId}-local`,
    runtimeId,
    model: { providerId, modelId: 'm1' },
    title,
    cwd,
    state: 'active',
  })
  const baseSections = [
    {
      id: 'project:tmp',
      kind: 'project',
      label: 'tmp',
      collapsed: false,
      items: [makeSummary('openai', 's1', 'Scratch run', '/tmp/work', 'codex')],
    },
    {
      id: 'project:cordisxmono',
      kind: 'project',
      label: 'cordisxmono',
      collapsed: false,
      items: [
        makeSummary('openai', 's2', 'cx-public-prose-probe', '/Users/dev/cordisxmono', 'codex'),
        makeSummary('claude-code-local', 's3', 'Real feature chat', '/Users/dev/cordisxmono', 'claude-code'),
        makeSummary('aiden', 's4', 'Aiden session', '/Users/dev/polish-empty/repo', 'aiden'),
      ],
    },
  ]

  const multiRules = [
    { id: 'r1', enabled: true, target: 'group', action: 'hide', match: 'exact', pattern: 'tmp' },
    { id: 'r2', enabled: true, target: 'title', action: 'hide', match: 'regex', pattern: '^cx-public-prose-' },
    { id: 'r3', enabled: true, target: 'cwd', action: 'hide', match: 'contains', pattern: 'polish-empty' },
    { id: 'r4', enabled: false, target: 'runtime', action: 'hide', match: 'exact', pattern: 'claude-code' },
  ]

  const filtered = applyDisplayRulesToSections({
    sections: baseSections,
    rules: multiRules,
    org,
    runtimeTargets: [],
  })
  assert.equal(filtered.activeRuleCount, 3)
  assert.equal(filtered.hiddenGroupCount, 1)
  assert.equal(filtered.hiddenSessionCount, 3)
  assert.equal(filtered.totalHiddenCount, 3)
  assert.equal(filtered.sections.length, 1)
  assert.deepEqual(
    filtered.sections[0].items.map(item => item.ref.remoteSessionId),
    ['s3'],
  )

  // Bypass temporarily restores all sections while preserving activeRuleCount.
  const bypassed = applyDisplayRulesToSections({
    sections: baseSections,
    rules: multiRules,
    bypass: true,
    org,
    runtimeTargets: [],
  })
  assert.equal(bypassed.sections.length, 2)
  assert.equal(bypassed.activeRuleCount, 3)
  assert.equal(bypassed.totalHiddenCount, 0)

  // 'only' action filters to matching runtime/provider cleanly.
  const onlyAiden = applyDisplayRulesToSections({
    sections: baseSections,
    rules: [{ id: 'r5', enabled: true, target: 'provider', action: 'only', match: 'exact', pattern: 'aiden' }],
    org,
    runtimeTargets: [],
  })
  assert.equal(onlyAiden.sections.length, 1)
  assert.deepEqual(onlyAiden.sections[0].items.map(i => i.ref.remoteSessionId), ['s4'])
})

test('Addendum #196: target-aware sidebar context menus, expand/collapse all, and DisplayRulesDialog wiring', async () => {
  const [listSrc, cardSrc, ctxSrc, moreSrc, rulesDialogSrc, rulesActiveBarSrc] = await Promise.all([
    readFile(new URL('../src/conversation-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation-card.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/sidebar-context-menu.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/sidebar-more-menu.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/display-rules-dialog.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/display-rules-active-bar.tsx', import.meta.url), 'utf8'),
  ])

  // Session card stops propagation so right-click never collides with blank-area or group menus.
  assert.match(cardSrc, /handleContextMenu[\s\S]*?event\.stopPropagation\(\)/u)
  assert.match(listSrc, /setSidebarContextMenu\(\{ kind: 'blank'/u)
  assert.match(listSrc, /setSidebarContextMenu\(\{ kind: 'group'/u)

  // Blank-area & group context menu actions + 1-click hide-group.
  assert.match(ctxSrc, /data-context-action='new-chat'/u)
  assert.match(ctxSrc, /data-context-action='new-group'/u)
  assert.match(ctxSrc, /data-context-action='expand-all'/u)
  assert.match(ctxSrc, /data-context-action='collapse-all'/u)
  assert.match(ctxSrc, /data-context-action='display-rules'/u)
  assert.match(ctxSrc, /data-context-action='hide-group'/u)
  assert.match(ctxSrc, /data-context-action='toggle-group'/u)

  // More menu contains expand all, collapse all, and display rules alongside grouping submenu & archived list.
  assert.match(moreSrc, /data-more-action='expand-all'/u)
  assert.match(moreSrc, /data-more-action='collapse-all'/u)
  assert.match(moreSrc, /data-more-action='display-rules'/u)
  assert.match(rulesDialogSrc, /data-display-rules-dialog='true'/u)
  assert.match(rulesActiveBarSrc, /data-rules-bar='true'/u)
})
