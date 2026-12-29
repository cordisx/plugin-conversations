import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const { messages } = await import('../src/locales.ts')
const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const {
  DEFAULT_TURN_FOLDING_RULES,
  TURN_FOLDING_RULES_KEY,
  isToolUnfoldedByRules,
  readTurnFoldingRules,
} = await import('../src/turn-folding-rules.ts')
const { foldFinishedTurnSegments, isUnfoldedNotableToolCall } = await import('../src/turn-process-folding.ts')
const { formatActivityRunDuration, resolveActivityRunDurationMs } = await import('../src/activity-run-duration.ts')
const { MAX_DISPLAY_RULE_PATTERN_LENGTH, validateDisplayRulePattern } = await import('../src/sidebar-display-rules.ts')

function createMemoryStorage(initialEntries = {}) {
  const map = new Map(Object.entries(initialEntries))
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
  }
}

function makeToolItem(id, name, text, extra = {}) {
  return {
    id,
    kind: 'tool',
    text,
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state: 'completed',
      name,
    },
    ...extra,
  }
}

async function loadSummarizeActivityRun() {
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
  const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
  return mod.summarizeActivityRun
}

const summarizeActivityRun = await loadSummarizeActivityRun()
const zhDict = messages(0)
const enDict = messages(1)
const tZh = key => zhDict[key] ?? key
const tEn = key => enDict[key] ?? key

test('DEFAULT_TURN_FOLDING_RULES patterns are all valid and within MAX_DISPLAY_RULE_PATTERN_LENGTH', () => {
  for (const rule of DEFAULT_TURN_FOLDING_RULES) {
    assert.ok(rule.pattern.length <= MAX_DISPLAY_RULE_PATTERN_LENGTH, `pattern too long for ${rule.id}`)
    assert.equal(validateDisplayRulePattern(rule.match, rule.pattern).valid, true, `invalid regex for ${rule.id}`)
  }
})

test('Bug 1: update_running_summary with "更新飞书文档" and non-send Lark/doc calls stay folded inside ActivityRunGroup', () => {
  const updateSummaryExec = makeToolItem(
    't-summary-exec',
    'functions / exec',
    'const r=await tools.mcp__codex_app__update_running_summary({labels:["补充提示词的局限","更新飞书文档"]})',
  )
  const updateSummaryDirect = makeToolItem(
    't-summary-direct',
    'mcp__codex_app__update_running_summary',
    JSON.stringify({ labels: ['补充提示词的局限', '更新飞书文档'] }),
  )
  const larkDocFetch = makeToolItem(
    't-lark-doc-cli',
    'functions / exec',
    'lark-cli docs +fetch https://example.feishu.cn/docx/abc123',
  )
  const larkDocTool = makeToolItem(
    't-lark-doc-tool',
    'lark / docs_fetch',
    '{"url":"https://example.feishu.cn/docx/abc123"}',
  )
  const larkImRead = makeToolItem(
    't-lark-im-read',
    'functions / exec',
    'lark-cli im +messages-list --chat oc_123 --limit 20',
  )
  const gitCommitFeishu = makeToolItem(
    't-git-feishu',
    'functions / exec',
    'git commit -m "docs: 更新飞书文档与提示词说明"',
  )
  const grepSendMessage = makeToolItem(
    't-grep-send',
    'functions / exec',
    'grep -rn send_message src/',
  )
  const stdoutMentionsLarkmate = makeToolItem(
    't-stdout-only',
    'functions / exec',
    'git status\n\noutput:\nlarkmate send --to oc_123 "from stdout only"',
  )

  for (
    const item of [
      updateSummaryExec,
      updateSummaryDirect,
      larkDocFetch,
      larkDocTool,
      larkImRead,
      gitCommitFeishu,
      grepSendMessage,
      stdoutMentionsLarkmate,
    ]
  ) {
    assert.equal(
      isUnfoldedNotableToolCall(item),
      false,
      `expected ordinary tool ${item.id} (${item.activity.name}) to stay folded`,
    )
  }

  // Exact live turn shape reported by user: reasoning + commentary + ordinary exec + update_running_summary("更新飞书文档") + final assistant
  const items = [
    { id: 'u1', kind: 'user-message', text: '把提示词局限补充到飞书文档里' },
    { id: 'r1', kind: 'reasoning', text: '准备更新文档并刷新摘要' },
    { id: 'a-mid', kind: 'assistant-message', text: '我先读取现有文档内容。' },
    larkDocFetch,
    updateSummaryExec,
    { id: 'a-final', kind: 'assistant-message', text: '已补充提示词的局限并完成飞书文档更新。' },
  ]
  const folded = foldFinishedTurnSegments(items, 'completed')
  assert.deepEqual(
    folded.map(s => [s.kind, s.kind === 'activity-run' ? s.entries.map(e => e.item.id) : s.item.id]),
    [
      ['message', 'u1'],
      ['activity-run', ['r1', 'a-mid', 't-lark-doc-cli', 't-summary-exec']],
      ['message', 'a-final'],
    ],
  )
})

test('Bug 1: genuine outbound messaging and cross-task delegation calls stay unfolded outside ActivityRunGroup', () => {
  const genuineCalls = [
    makeToolItem('t-larkmate', 'functions / exec', 'larkmate send --chat oc_123 "发布已完成"'),
    makeToolItem('t-lark-send', 'functions / exec', 'lark-cli im +messages-send --chat oc_123 --text "上线完成"'),
    makeToolItem('t-lark-reply', 'functions / exec', 'lark-cli im +messages-reply --message-id om_1 --text "收到"'),
    makeToolItem('t-channel-send', 'functions / exec', 'cordisx channel send --binding feishu "构建完成"'),
    makeToolItem('t-lark-tool', 'lark / im_send', '{"chatId":"oc_123","text":"done"}'),
    makeToolItem('t-feishu-tool', 'feishu / send_message', '{"chatId":"oc_123","text":"done"}'),
    makeToolItem('t-channel-tool', 'mcp__cordisx__channel_send', '{"text":"done"}'),
    makeToolItem('t-send-msg-tool', 'send_message', '{"to":"worker-1","content":"check"}'),
    makeToolItem('t-send-session-tool', 'send-to-session', '{"sessionId":"s2","text":"sync"}'),
    makeToolItem('t-tasks-send-tool', 'tasks.send', '{"sessionId":"s2","text":"sync"}'),
    makeToolItem('t-dispatch-tool', 'dispatch_task', '{"target":"verifier","prompt":"verify"}'),
    makeToolItem('t-tasks-send-js', 'functions / exec', 'await tasks.send({ sessionId: "s2", text: "sync" })'),
    makeToolItem('t-send-session-cli', 'functions / exec', 'send-to-session s2 "sync complete"'),
    makeToolItem('t-cordisx-task-send', 'functions / exec', 'cordisx task send s2 "sync complete"'),
    makeToolItem('t-codex-chats-send', 'functions / exec', 'codex chats send --session s-other "同步完成"'),
    makeToolItem('t-dispatch-cli', 'functions / exec', 'dispatch_task --target verifier "check build"'),
  ]

  for (const item of genuineCalls) {
    assert.equal(
      isToolUnfoldedByRules(item),
      true,
      `expected genuine outbound/cross-task call ${item.id} (${item.activity.name}) to stay unfolded`,
    )
  }
})

test('Bug 1 migration: legacy v1 persisted built-in rules safely upgrade while preserving user toggles and custom rules', () => {
  const legacySaved = [
    {
      id: 'builtin-feishu-lark-tool',
      enabled: false, // user explicitly disabled this built-in rule
      builtIn: true,
      label: '飞书 / Lark 消息工具',
      field: 'toolName',
      match: 'regex',
      pattern: '\\b(?:feishu|lark|im[_.-]?message|send[_.-]?im)\\b|channel[._:/ -]*send|飞书',
    },
    {
      id: 'builtin-feishu-lark-cmd',
      enabled: true,
      builtIn: true,
      label: '飞书 / Lark 发送指令',
      field: 'command',
      match: 'regex',
      pattern: 'lark-cli\\s+im\\s+\\+messages-send|feishu.*send|飞书',
    },
    {
      id: 'builtin-cross-task-cmd',
      enabled: true,
      builtIn: true,
      label: 'Custom edited builtin',
      field: 'command',
      match: 'regex',
      pattern: 'my-custom-edited-pattern',
    },
    {
      id: 'user-custom-1',
      enabled: true,
      label: 'deploy',
      field: 'toolName',
      match: 'exact',
      pattern: 'custom / deploy',
    },
  ]

  const storage = createMemoryStorage({ [TURN_FOLDING_RULES_KEY]: JSON.stringify(legacySaved) })
  const migrated = readTurnFoldingRules(storage)

  // Preserves user disabled state on built-in rule while upgrading its legacy pattern
  assert.equal(migrated[0].enabled, false)
  assert.equal(migrated[0].pattern, DEFAULT_TURN_FOLDING_RULES[0].pattern)

  // Upgrades overly broad legacy command pattern (`|飞书`) so update_running_summary folds again!
  assert.equal(migrated[1].enabled, true)
  assert.equal(migrated[1].pattern, DEFAULT_TURN_FOLDING_RULES[1].pattern)

  // Does NOT overwrite a built-in rule whose pattern the user manually customized
  assert.equal(migrated[2].pattern, 'my-custom-edited-pattern')

  // Preserves user-created custom rules intact
  assert.equal(migrated[3].id, 'user-custom-1')
  assert.equal(migrated[3].pattern, 'custom / deploy')

  const updateSummary = makeToolItem(
    't-summary',
    'functions / exec',
    'const r=await tools.mcp__codex_app__update_running_summary({labels:["补充提示词的局限","更新飞书文档"]})',
  )
  assert.equal(isToolUnfoldedByRules(updateSummary, undefined, migrated), false)
  assert.equal(
    isToolUnfoldedByRules(makeToolItem('t-deploy', 'custom / deploy', 'deploy prod'), undefined, migrated),
    true,
  )
})

test('Addendum #462: ActivityRunGroup computes and formats real elapsed duration without fabricating missing timing', () => {
  assert.equal(formatActivityRunDuration(undefined), undefined)
  assert.equal(formatActivityRunDuration(420), '< 1s')
  assert.equal(formatActivityRunDuration(3200), '3.2s')
  assert.equal(formatActivityRunDuration(12_000), '12s')
  assert.equal(formatActivityRunDuration(84_000), '1m 24s')
  assert.equal(formatActivityRunDuration(334_000), '5m 34s')

  // 1. Real timestamp span across run items: 12s
  const timedItems = [
    { id: 'u1', kind: 'user-message', text: '更新飞书文档', startedAt: '2026-12-09T10:00:00.000Z' },
    {
      id: 'r1',
      kind: 'reasoning',
      text: 'Inspecting doc structure',
      startedAt: '2026-12-09T10:00:01.000Z',
      completedAt: '2026-12-09T10:00:03.000Z',
    },
    {
      id: 'a-mid',
      kind: 'assistant-message',
      text: '正在读取文档内容…',
      startedAt: '2026-12-09T10:00:03.000Z',
      completedAt: '2026-12-09T10:00:04.000Z',
    },
    makeToolItem(
      't1',
      'functions / exec',
      'const r=await tools.mcp__codex_app__update_running_summary({labels:["补充提示词的局限","更新飞书文档"]})',
      { startedAt: '2026-12-09T10:00:05.000Z', completedAt: '2026-12-09T10:00:13.000Z' },
    ),
    {
      id: 'a-final',
      kind: 'assistant-message',
      text: '已更新完成。',
      startedAt: '2026-12-09T10:00:13.500Z',
      completedAt: '2026-12-09T10:00:15.000Z',
    },
  ]

  const folded = foldFinishedTurnSegments(timedItems, 'completed')
  const runSegment = folded.find(s => s.kind === 'activity-run')
  assert.ok(runSegment)
  assert.equal(runSegment.durationMs, 12_000)

  const summaryZh = summarizeActivityRun(runSegment.entries, 'completed', false, tZh, runSegment.durationMs)
  const summaryEn = summarizeActivityRun(runSegment.entries, 'completed', false, tEn, runSegment.durationMs)
  assert.equal(summaryZh.label, '已完成 1 项工具调用 · 1 步推理 · 1 条过程说明 · 用时 12s')
  assert.equal(summaryEn.label, 'Completed 1 tool call · 1 reasoning step · 1 progress update · 12s')
  assert.equal(summaryZh.durationMs, 12_000)

  // 2. Fallback to sum of explicit item durationMs when timestamps are absent (5m 34s = 334000ms)
  const durationOnlyItems = [
    makeToolItem('t-a', 'functions / exec', 'npm run build', { durationMs: 200_000 }),
    makeToolItem('t-b', 'functions / exec', 'npm test', { durationMs: 134_000 }),
  ]
  const foldedDurOnly = foldFinishedTurnSegments(durationOnlyItems, 'completed')
  assert.equal(foldedDurOnly[0].durationMs, 334_000)
  const sumZh = summarizeActivityRun(foldedDurOnly[0].entries, 'completed', false, tZh, foldedDurOnly[0].durationMs)
  assert.equal(sumZh.label, '已完成 2 项工具调用 · 用时 5m 34s')

  // 3. Fallback to turn elapsed before final assistant message when sole run lacks item timing
  const turnOnlyTimingItems = [
    { id: 'u1', kind: 'user-message', text: 'check' },
    makeToolItem('t1', 'functions / exec', 'git status'),
    { id: 'a-final', kind: 'assistant-message', text: 'done', startedAt: '2026-12-09T10:01:24.000Z' },
  ]
  const fakeTurn = {
    id: 'turn-1',
    state: 'completed',
    startedAt: '2026-12-09T10:00:00.000Z',
    completedAt: '2026-12-09T10:01:30.000Z',
    items: turnOnlyTimingItems,
  }
  const foldedTurnTiming = foldFinishedTurnSegments(turnOnlyTimingItems, 'completed', undefined, undefined, fakeTurn)
  const turnRun = foldedTurnTiming.find(s => s.kind === 'activity-run')
  assert.equal(turnRun.durationMs, 84_000)
  assert.match(
    summarizeActivityRun(turnRun.entries, 'completed', false, tZh, turnRun.durationMs).label,
    /· 用时 1m 24s$/u,
  )

  // 4. Never fabricates duration when no real timing exists anywhere
  const untimedItems = [
    { id: 'u1', kind: 'user-message', text: 'hi' },
    { id: 'r1', kind: 'reasoning', text: 'thinking' },
    makeToolItem('t1', 'functions / exec', 'git status'),
    { id: 'a-final', kind: 'assistant-message', text: 'ok' },
  ]
  const foldedUntimed = foldFinishedTurnSegments(untimedItems, 'completed')
  const untimedRun = foldedUntimed.find(s => s.kind === 'activity-run')
  assert.equal(untimedRun.durationMs, undefined)
  assert.equal(resolveActivityRunDurationMs(untimedRun.entries), undefined)
  const untimedLabelZh = summarizeActivityRun(untimedRun.entries, 'completed', false, tZh, untimedRun.durationMs).label
  assert.equal(untimedLabelZh, '已完成 1 项工具调用 · 1 步推理')
  assert.doesNotMatch(untimedLabelZh, /用时/u)

  // 5. Live in-progress run during inter-step gap keeps live: true, omits 已完成 and 用时, and appends continuing label
  const liveGapZh = summarizeActivityRun(runSegment.entries, 'in-progress', true, tZh, 12_000)
  const liveGapEn = summarizeActivityRun(runSegment.entries, 'in-progress', true, tEn, 12_000)
  assert.equal(liveGapZh.live, true)
  assert.equal(liveGapZh.label, '1 项工具调用 · 1 步推理 · 1 条过程说明 · 正在继续处理…')
  assert.equal(liveGapZh.durationMs, undefined)
  assert.equal(liveGapZh.durationText, undefined)
  assert.doesNotMatch(liveGapZh.label, /已完成|用时/u)
  assert.equal(liveGapEn.live, true)
  assert.equal(liveGapEn.label, '1 tool call · 1 reasoning step · 1 progress update · Continuing…')
  assert.equal(liveGapEn.durationMs, undefined)
  assert.equal(liveGapEn.durationText, undefined)

  // 6. Live inter-step gap for multi-entry (6 tools + 1 reasoning) and single-entry completed tool vs active step
  const sixToolsPlusReasoning = foldFinishedTurnSegments(
    [
      { id: 'r-gap', kind: 'reasoning', text: 'Inspecting files' },
      makeToolItem('tg-1', 'read_file', 'a.ts'),
      makeToolItem('tg-2', 'read_file', 'b.ts'),
      makeToolItem('tg-3', 'read_file', 'c.ts'),
      makeToolItem('tg-4', 'read_file', 'd.ts'),
      makeToolItem('tg-5', 'read_file', 'e.ts'),
      makeToolItem('tg-6', 'exec_command', 'npm test'),
    ],
    'in-progress',
  )[0]
  const multiGapZh = summarizeActivityRun(sixToolsPlusReasoning.entries, 'in-progress', true, tZh, 8_400)
  const multiGapEn = summarizeActivityRun(sixToolsPlusReasoning.entries, 'in-progress', true, tEn, 8_400)
  assert.equal(multiGapZh.live, true)
  assert.equal(multiGapZh.label, '6 项工具调用 · 1 步推理 · 正在继续处理…')
  assert.equal(multiGapZh.durationMs, undefined)
  assert.equal(multiGapEn.live, true)
  assert.equal(multiGapEn.label, '6 tool calls · 1 reasoning step · Continuing…')

  const singleCompletedRun = foldFinishedTurnSegments(
    [makeToolItem('ts-1', 'read_file', 'src/index.ts')],
    'in-progress',
  )[0]
  const singleGapZh = summarizeActivityRun(singleCompletedRun.entries, 'in-progress', true, tZh, 500)
  const singleGapEn = summarizeActivityRun(singleCompletedRun.entries, 'in-progress', true, tEn, 500)
  assert.equal(singleGapZh.live, true)
  assert.equal(singleGapZh.label, '已调用 read_file · src/index.ts · 正在继续处理…')
  assert.equal(singleGapZh.durationMs, undefined)
  assert.equal(singleGapEn.live, true)
  assert.equal(singleGapEn.label, 'Ran read_file · src/index.ts · Continuing…')

  const activeStepRun = foldFinishedTurnSegments(
    [
      makeToolItem('ta-1', 'read_file', 'src/index.ts'),
      {
        id: 'ta-2',
        kind: 'tool',
        text: 'npm test',
        activity: {
          contract: HISTORY_ACTIVITY_CONTRACT_V1,
          schemaVersion: 1,
          kind: 'tool',
          state: 'in-progress',
          name: 'exec_command',
        },
      },
    ],
    'in-progress',
  )[0]
  const activeStepZh = summarizeActivityRun(activeStepRun.entries, 'in-progress', true, tZh, 900)
  assert.equal(activeStepZh.live, true)
  assert.equal(activeStepZh.label, '正在执行 exec_command · 2 步')
  assert.doesNotMatch(activeStepZh.label, /正在继续处理/u)
})

test('Bug 2: ActivityRunGroup and standalone tool cards stretch to 100% of .cx-log-inner while preserving bubble layouts and CSS rules', async () => {
  const [activityCss, conversationCss] = await Promise.all([
    readFile(new URL('../src/activity-run.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation.css', import.meta.url), 'utf8'),
  ])

  // Zero !important in both stylesheets
  assert.doesNotMatch(activityCss, /!important/iu)
  assert.doesNotMatch(conversationCss, /!important/iu)

  // .cx-activity-run stretches to 100% of centered column (.cx-log-inner), not 46rem/94%
  const runBlock = /\.cx-activity-run\s*\{[^}]+\}/u.exec(activityCss)?.[0] ?? ''
  assert.match(runBlock, /width:\s*100%/u)
  assert.match(runBlock, /max-width:\s*100%/u)
  assert.match(runBlock, /align-self:\s*stretch/u)
  assert.match(runBlock, /box-sizing:\s*border-box/u)
  assert.doesNotMatch(runBlock, /46rem|94%/u)

  // .cx-activity-run-toggle spans full column width
  const toggleBlock = /\.cx-activity-run-toggle,\s*\.cx-activity-run-static\s*\{[^}]+\}/u.exec(activityCss)?.[0] ?? ''
  assert.match(toggleBlock, /width:\s*100%/u)
  assert.match(toggleBlock, /max-width:\s*100%/u)

  // .cx-activity-run-body / .cx-activity-run-list use width: auto + align-self: stretch so margin-inline-start never overflows right edge
  const bodyBlock = /\.cx-activity-run-body,\s*\.cx-activity-run-list\s*\{[^}]+\}/u.exec(activityCss)?.[0] ?? ''
  assert.match(bodyBlock, /align-self:\s*stretch/u)
  assert.match(bodyBlock, /width:\s*auto/u)

  // .cx-notable-tool-wrap stretches cleanly to 100%
  const notableWrapBlock = /\.cx-notable-tool-wrap\s*\{[^}]+\}/u.exec(activityCss)?.[0] ?? ''
  assert.match(notableWrapBlock, /width:\s*100%/u)
  assert.match(notableWrapBlock, /max-width:\s*100%/u)
  assert.match(notableWrapBlock, /align-self:\s*stretch/u)

  // Standalone .cx-chat-activity stretches to 100% of centered column (.cx-log-inner), not 46rem/94%
  const activityCardBlock = /\.cx-chat-activity\s*\{[^}]+\}/u.exec(conversationCss)?.[0] ?? ''
  assert.match(activityCardBlock, /width:\s*100%/u)
  assert.match(activityCardBlock, /max-width:\s*100%/u)
  assert.match(activityCardBlock, /align-self:\s*stretch/u)
  assert.match(activityCardBlock, /box-sizing:\s*border-box/u)
  assert.doesNotMatch(activityCardBlock, /46rem|94%/u)

  // Ordinary assistant & user bubbles keep their clean natural layouts
  const userBubbleBlock = /\.cx-chat-message\[data-role="user-message"\]\s*\{[^}]+\}/u.exec(conversationCss)?.[0] ?? ''
  assert.match(userBubbleBlock, /align-self:\s*flex-end/u)
  assert.match(userBubbleBlock, /max-width:\s*min\(38rem,\s*86%\)/u)
})
