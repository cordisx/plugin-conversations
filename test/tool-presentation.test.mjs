import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import './source-imports.mjs'

const { HISTORY_ACTIVITY_CONTRACT_V1, resolveActivityProjection } = await import('../src/history-activity.ts')
const { parseToolActivityDisplay } = await import('../src/tool-activity-format.ts')
const {
  TOOL_PRESENTATION_CONTRACT_V1,
  TOOL_PRESENTATION_SENTINEL_V1,
  extractToolPresentation,
  extractShellFlagValue,
  formatToolPresentationTarget,
  normalizeToolPresentation,
  parseToolOutputJson,
  parseToolPresentationSentinel,
  recognizeBuiltInChannelCliPresentation,
} = await import('../src/tool-presentation.ts')
const {
  BUILTIN_CHANNEL_CLI_RENDERER_PRIORITY,
  BUILTIN_DECLARATIVE_RENDERER_PRIORITY,
  CONVERSATIONS_TOOL_RENDERERS_CONTRACT_V1,
  buildToolRenderContext,
  createScopedToolRendererService,
  createToolRendererRegistry,
} = await import('../src/tool-renderers.ts')
const {
  DEFAULT_TURN_FOLDING_RULES,
  TURN_FOLDING_RULES_KEY,
  isToolUnfoldedByRules,
  readTurnFoldingRules,
} = await import('../src/turn-folding-rules.ts')
const { foldFinishedTurnSegments } = await import('../src/turn-process-folding.ts')

function makeToolItem(id, name, text, state = 'completed', extra = {}) {
  return {
    id,
    kind: 'tool',
    text,
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state,
      name,
      ...(extra.exitCode !== undefined ? { exitCode: extra.exitCode } : {}),
    },
    ...extra,
  }
}

test('extractToolPresentation parses JSON stdout $cordisx, trailing plain-text sentinel, and item.toolPresentation with secret filtering', () => {
  // 1. JSON stdout `$cordisx` (Channel CLI Phase 2 envelope)
  const jsonStdout = JSON.stringify({
    ok: true,
    operationId: 'op-send-1',
    externalMessageId: 'om_9988',
    $cordisx: {
      contract: TOOL_PRESENTATION_CONTRACT_V1,
      placement: 'promoted-message',
      type: 'channel.send',
      channel: { adapterId: 'feishu', platform: '飞书' },
      target: { id: 'oc_dm_1', label: '奉自利', kind: 'direct', replyMode: 'conversation' },
      body: '已收到你的消息，正在核对发布清单。',
      status: 'sent',
      meta: {
        operationId: 'op-send-1',
        externalMessageId: 'om_9988',
        deliveryState: 'delivered',
        contextToken: 'MUST_BE_STRIPPED',
        progressToken: 'MUST_BE_STRIPPED_TOO',
        apiKey: 'sk-secret',
      },
    },
  })
  const jsonItem = makeToolItem(
    't-json',
    'exec_command',
    JSON.stringify({ cmd: 'node cli.js channel send --profile default' }) + `\n\noutput:\n${jsonStdout}`,
  )
  const jsonProj = resolveActivityProjection(jsonItem, 'completed', false)
  const jsonDisplay = parseToolActivityDisplay(jsonItem, jsonProj)
  const parsedJson = extractToolPresentation(jsonItem, jsonDisplay)

  assert.ok(parsedJson)
  assert.equal(parsedJson.contract, TOOL_PRESENTATION_CONTRACT_V1)
  assert.equal(parsedJson.placement, 'promoted-message')
  assert.equal(parsedJson.type, 'channel.send')
  assert.equal(parsedJson.channel?.adapterId, 'feishu')
  assert.equal(parsedJson.channel?.platform, '飞书')
  assert.equal(formatToolPresentationTarget(parsedJson.target), '奉自利')
  assert.equal(parsedJson.body, '已收到你的消息，正在核对发布清单。')
  assert.equal(parsedJson.status, 'sent')
  assert.equal(parsedJson.meta?.operationId, 'op-send-1')
  assert.equal(parsedJson.meta?.externalMessageId, 'om_9988')
  assert.equal(parsedJson.meta?.contextToken, undefined)
  assert.equal(parsedJson.meta?.progressToken, undefined)
  assert.equal(parsedJson.meta?.apiKey, undefined)

  // 2. Plain-text stdout trailing sentinel `CORDISX_TOOL_PRESENTATION_V1 {...}` (zero-MCP user script)
  const scriptStdout = [
    '[deploy] building bundle...',
    '[deploy] uploaded 12 assets to staging-us-east',
    `${TOOL_PRESENTATION_SENTINEL_V1} ${
      JSON.stringify({
        placement: 'inline-card',
        badge: 'Deploy',
        title: 'Staging rollout complete',
        target: 'staging-us-east',
        body: 'Rolled out **v2.4.1** cleanly with zero health-check failures.',
        blocks: [
          {
            kind: 'kv',
            entries: [
              { key: 'Release', value: 'v2.4.1', mono: true },
              { key: 'Region', value: 'us-east-1' },
            ],
          },
          { kind: 'notice', tone: 'success', text: 'All 4 canary probes passed.' },
        ],
        status: 'completed',
        meta: { commit: '9a8b7c6', duration: '18.4s' },
      })
    }`,
  ].join('\n')
  const sentinelParsed = parseToolPresentationSentinel(scriptStdout)
  assert.ok(sentinelParsed)
  assert.equal(sentinelParsed.contract, TOOL_PRESENTATION_CONTRACT_V1)
  assert.equal(sentinelParsed.placement, 'inline-card')
  assert.equal(sentinelParsed.badge, 'Deploy')
  assert.equal(sentinelParsed.title, 'Staging rollout complete')
  assert.equal(sentinelParsed.blocks?.length, 2)
  assert.equal(sentinelParsed.meta?.commit, '9a8b7c6')

  // 3. Direct `item.toolPresentation` (Phase 3 Host projection forward-compat) wins over stdout
  const directItem = makeToolItem('t-direct', 'bash', 'echo ok\n\noutput:\nok', 'completed', {
    toolPresentation: {
      contract: TOOL_PRESENTATION_CONTRACT_V1,
      placement: 'step-summary',
      title: 'Host projected step',
      summary: '3 checks green',
    },
  })
  const directProj = resolveActivityProjection(directItem, 'completed', false)
  const directParsed = extractToolPresentation(directItem, parseToolActivityDisplay(directItem, directProj))
  assert.equal(directParsed?.placement, 'step-summary')
  assert.equal(directParsed?.title, 'Host projected step')

  // 4. Rejects unknown contract or invalid placement
  assert.equal(normalizeToolPresentation({ contract: 'other/v1', placement: 'inline-card' }), undefined)
  assert.equal(normalizeToolPresentation({ contract: TOOL_PRESENTATION_CONTRACT_V1, placement: 'popup' }), undefined)
  assert.equal(parseToolOutputJson('plain text without json'), undefined)
})

test('built-in Channel CLI recognizer handles live --input JSON and finished receipts for send, send-many, ask, and reaction without leaking secrets', () => {
  const SECRET_CTX = '0123456789abcdef0123456789abcdef0123456789abcdef'
  const sendCmd =
    `env CORDISX_HOME='/Users/demo/.cordisx' '/usr/local/bin/node' '/app/cli.js' channel send --profile 'default' --context '${SECRET_CTX}' --input '{"target":{"label":"奉自利","conversationId":"oc_dm_9988"},"text":"你好，It'\\''s ready!"}'`

  assert.equal(
    extractShellFlagValue(sendCmd, '--input'),
    '{"target":{"label":"奉自利","conversationId":"oc_dm_9988"},"text":"你好，It\'s ready!"}',
  )

  // Live in-progress state (no stdout yet)
  const livePres = recognizeBuiltInChannelCliPresentation({
    commandLine: sendCmd,
    state: 'in-progress',
  })
  assert.ok(livePres)
  assert.equal(livePres.placement, 'promoted-message')
  assert.equal(livePres.type, 'channel.send')
  assert.equal(livePres.channel?.adapterId, 'feishu')
  assert.equal(formatToolPresentationTarget(livePres.target), '奉自利')
  assert.equal(livePres.body, "你好，It's ready!")
  assert.equal(livePres.status, 'sending')
  assert.ok(!JSON.stringify(livePres).includes(SECRET_CTX))
  assert.ok(!JSON.stringify(livePres).includes('CORDISX_HOME'))

  // Completed with stdout JSON receipt
  const sentPres = recognizeBuiltInChannelCliPresentation({
    commandLine: sendCmd,
    parsedOutputJson: {
      ok: true,
      operationId: 'op-live-2',
      externalMessageId: 'om_777',
      deliveryState: 'delivered',
    },
    state: 'completed',
    exitCode: 0,
  })
  assert.equal(sentPres?.status, 'delivered')
  assert.equal(sentPres?.meta?.operationId, 'op-live-2')
  assert.equal(sentPres?.meta?.externalMessageId, 'om_777')

  // channel ask with options
  const askCmd =
    `node /app/cli.js channel ask --profile default --input '{"target":{"label":"发布群","conversationId":"oc_grp_1"},"question":"确认现在发布 1.2.0 吗？","options":[{"label":"立即发布"},{"label":"稍后再说"}]}'`
  const askPres = recognizeBuiltInChannelCliPresentation({
    commandLine: askCmd,
    state: 'completed',
    parsedOutputJson: { ok: true },
  })
  assert.equal(askPres?.placement, 'promoted-message')
  assert.equal(askPres?.type, 'channel.ask')
  assert.equal(askPres?.options?.length, 2)
  assert.equal(askPres?.options?.[0]?.label, '立即发布')

  // channel reaction stays inside activity run as step-summary
  const reactCmd =
    `node /app/cli.js channel reaction --profile default --input '{"action":"add","emojiType":"THUMBSUP","conversationId":"oc_dm_1"}'`
  const reactPres = recognizeBuiltInChannelCliPresentation({
    commandLine: reactCmd,
    state: 'completed',
    parsedOutputJson: { ok: true, reactionId: 'rx-1' },
  })
  assert.equal(reactPres?.placement, 'step-summary')
  assert.equal(reactPres?.type, 'channel.reaction')
  assert.equal(reactPres?.summary, '+ THUMBSUP')
})

test('turn-folding-rules.ts matches cli.js channel send/send-many/ask and migrates persisted previous built-in pattern', () => {
  const cliJsSend = makeToolItem(
    't-cli-send',
    'exec_command',
    JSON.stringify({
      cmd:
        `env CORDISX_HOME='/tmp/x' '/usr/bin/node' '/opt/cordisx/dist/src/cli.js' channel send --profile default --input '{"text":"hi"}'`,
    }),
  )
  const cliJsAsk = makeToolItem(
    't-cli-ask',
    'exec_command',
    JSON.stringify({ cmd: `node /opt/cli.js channel ask --profile default --input '{"question":"ok?"}'` }),
  )
  assert.equal(isToolUnfoldedByRules(cliJsSend), true)
  assert.equal(isToolUnfoldedByRules(cliJsAsk), true)

  const prevPattern =
    '\\b(?:lark-cli\\s+im\\s+(?:\\+?messages[-_\\s]+)?(?:send|reply)|larkmate\\s+(?:send|reply)|cordisx\\s+channel\\s+(?:send|reply)|feishu(?:[-_]?cli)?\\s+(?:im\\s+)?(?:send|reply))\\b'
  const storage = {
    getItem(key) {
      if (key !== TURN_FOLDING_RULES_KEY) return null
      return JSON.stringify([
        {
          id: 'builtin-feishu-lark-cmd',
          enabled: true,
          builtIn: true,
          label: '飞书 / Lark / Channel 发送指令',
          field: 'command',
          match: 'regex',
          pattern: prevPattern,
        },
      ])
    },
  }
  const migrated = readTurnFoldingRules(storage)
  assert.equal(migrated[0]?.pattern, DEFAULT_TURN_FOLDING_RULES[1].pattern)
  assert.equal(isToolUnfoldedByRules(cliJsSend, undefined, migrated), true)
})

test('foldFinishedTurnSegments supports promoted-message (live + finished), inline-card, and step-summary placements cleanly', () => {
  const registry = createToolRendererRegistry({ includeBuiltIns: true })
  const sendCmd = JSON.stringify({
    cmd:
      `env CORDISX_HOME='/tmp' node /app/cli.js channel send --profile default --input '{"target":{"label":"奉自利","conversationId":"oc_1"},"text":"你好！"}'`,
  })
  const liveSendItem = makeToolItem('t-live-send', 'exec_command', sendCmd, 'in-progress')
  const ordinaryTool = makeToolItem('t-git', 'exec_command', JSON.stringify({ cmd: 'git status' }), 'completed')
  const reactionItem = makeToolItem(
    't-react',
    'exec_command',
    JSON.stringify({ cmd: `node /app/cli.js channel reaction --input '{"action":"add","emojiType":"OK"}'` }),
    'completed',
  )
  const scriptCardItem = makeToolItem(
    't-script-card',
    'exec_command',
    JSON.stringify({ cmd: 'python3 scripts/check.py' })
      + `\n\noutput:\nRunning checks...\n${TOOL_PRESENTATION_SENTINEL_V1} ${
        JSON.stringify({
          placement: 'inline-card',
          badge: 'Health',
          title: 'Service checks',
          body: 'All checks passed.',
          status: 'completed',
        })
      }`,
    'completed',
  )

  // Live in-progress turn: promoted-message STILL breaks out of activity-run while running!
  const liveItems = [
    { id: 'u1', kind: 'user-message', text: '回复一下奉自利' },
    ordinaryTool,
    liveSendItem,
  ]
  const liveFolded = foldFinishedTurnSegments(liveItems, 'in-progress', undefined, undefined, undefined, registry)
  assert.deepEqual(
    liveFolded.map(s => [s.kind, s.kind === 'activity-run' ? s.entries.map(e => e.item.id) : s.item.id]),
    [
      ['message', 'u1'],
      ['activity-run', ['t-git']],
      ['promoted-message', 't-live-send'],
    ],
  )
  assert.equal(liveFolded[2].resolved.match.data.status, 'sending')

  // Completed turn: step-summary stays inside activity-run, promoted-message & inline-card break out!
  const finishedSendItem = makeToolItem(
    't-sent',
    'exec_command',
    `${sendCmd}\n\noutput:\n${JSON.stringify({ ok: true, externalMessageId: 'om_1', deliveryState: 'sent' })}`,
    'completed',
  )
  const finishedItems = [
    { id: 'u1', kind: 'user-message', text: '检查服务并通知奉自利' },
    ordinaryTool,
    reactionItem,
    scriptCardItem,
    finishedSendItem,
    { id: 'a1', kind: 'assistant-message', text: '已检查并通过飞书通知。' },
  ]
  const finishedFolded = foldFinishedTurnSegments(
    finishedItems,
    'completed',
    undefined,
    undefined,
    undefined,
    registry,
  )
  assert.deepEqual(
    finishedFolded.map(s => [s.kind, s.kind === 'activity-run' ? s.entries.map(e => e.item.id) : s.item.id]),
    [
      ['message', 'u1'],
      ['activity-run', ['t-git', 't-react']],
      ['inline-card', 't-script-card'],
      ['promoted-message', 't-sent'],
      ['message', 'a1'],
    ],
  )
  // Verify step-summary metadata is attached inside the activity run
  const runSegment = finishedFolded[1]
  assert.equal(runSegment.entries[0].stepSummary, undefined)
  assert.equal(runSegment.entries[1].stepSummary?.resolved.match.placement, 'step-summary')
  assert.equal(runSegment.entries[1].stepSummary?.resolved.match.data.summary, '+ OK')
})

test('conversationsToolRenderers registry enforces priority, isolates crashing matchers, and works across Cordis v4 sibling contexts in both mount orders', async () => {
  const registry = createToolRendererRegistry({ includeBuiltIns: true })
  const notifications = []
  const unsub = registry.subscribe(() => notifications.push('changed'))

  const item = makeToolItem(
    't-prio',
    'exec_command',
    JSON.stringify({ cmd: `node /app/cli.js channel send --input '{"text":"hello"}'` })
      + `\n\noutput:\n${
        JSON.stringify({
          ok: true,
          $cordisx: {
            contract: TOOL_PRESENTATION_CONTRACT_V1,
            placement: 'promoted-message',
            type: 'channel.send',
            body: 'hello',
            status: 'sent',
          },
        })
      }`,
  )
  const ctx = buildToolRenderContext(item, 0, 'completed', resolveActivityProjection(item, 'completed', false))

  // Without plugins: built-in declarative (-10) beats built-in CLI fallback (-20)
  const defaultResolved = registry.resolve(ctx)
  assert.equal(defaultResolved?.priority, BUILTIN_DECLARATIVE_RENDERER_PRIORITY)
  assert.ok(BUILTIN_DECLARATIVE_RENDERER_PRIORITY > BUILTIN_CHANNEL_CLI_RENDERER_PRIORITY)

  // Buggy high-priority matcher is isolated and does not break resolution
  const disposeBuggy = registry.register({
    id: 'plugin:buggy',
    priority: 999,
    match() {
      throw new Error('boom in matcher')
    },
  })
  assert.equal(registry.resolve(ctx)?.registrationId, 'builtin:cordisx.tool-presentation/v1')

  // Plugin registration at default priority (0) overrides built-in declarative (-10)
  const CustomComponent = () => null
  const disposePlugin = registry.register({
    id: 'plugin:channel-custom',
    match(renderCtx) {
      if (renderCtx.presentation?.type === 'channel.send') {
        return { placement: 'promoted-message', data: { custom: true }, title: 'Custom Channel' }
      }
      return null
    },
    render: CustomComponent,
  })
  const pluginResolved = registry.resolve(ctx)
  assert.equal(pluginResolved?.registrationId, 'plugin:channel-custom')
  assert.equal(pluginResolved?.render, CustomComponent)
  assert.ok(notifications.length >= 2)

  disposePlugin()
  disposeBuggy()
  unsub()
  assert.equal(registry.resolve(ctx)?.registrationId, 'builtin:cordisx.tool-presentation/v1')

  // Real Cordis v4 shared Context test across sibling isolated plugins in BOTH mount orders + unload disposal
  const root = new Context()
  const siblingBefore = root.isolate('modelProviders').extend({})
  const conversationsCtx = root.isolate('modelProviders').extend({})
  const siblingAfter = root.isolate('modelProviders').extend({})

  const backing = createToolRendererRegistry({ includeBuiltIns: true })
  let seenBefore = null
  let disposedBefore = false
  let seenAfter = null

  // Mount order 1: sibling injects BEFORE provider mounts
  siblingBefore.plugin(c => {
    c.inject(['conversationsToolRenderers'], sub => {
      const svc = Reflect.get(sub, 'conversationsToolRenderers')
      seenBefore = svc?.contract
      const release = svc.register({
        id: 'sibling-before',
        match: () => ({ placement: 'inline-card', data: { from: 'before' } }),
      })
      sub.effect(() => () => {
        release()
        disposedBefore = true
      })
    })
  })

  // Provider mounts via reflect.provide + reflect.notify + effect disposal
  const providerFork = conversationsCtx.plugin(c => {
    const scoped = createScopedToolRendererService(backing)
    c.reflect.provide('conversationsToolRenderers', scoped)
    c.reflect.notify(['conversationsToolRenderers'])
    c.effect(() => () => scoped.dispose())
  })
  await new Promise(r => setTimeout(r, 20))

  // Mount order 2: sibling injects AFTER provider mounts
  siblingAfter.plugin(c => {
    c.inject(['conversationsToolRenderers'], sub => {
      const svc = Reflect.get(sub, 'conversationsToolRenderers')
      seenAfter = svc?.contract
      svc.register({
        id: 'sibling-after',
        match: () => ({ placement: 'inline-card', data: { from: 'after' } }),
      })
    })
  })
  await new Promise(r => setTimeout(r, 20))

  assert.equal(seenBefore, CONVERSATIONS_TOOL_RENDERERS_CONTRACT_V1)
  assert.equal(seenAfter, CONVERSATIONS_TOOL_RENDERERS_CONTRACT_V1)
  assert.ok(backing.list().some(r => r.id === 'sibling-before'))
  assert.ok(backing.list().some(r => r.id === 'sibling-after'))

  // Disposing provider cleans up both sibling-before effect AND scoped registrations!
  await providerFork.dispose()
  await new Promise(r => setTimeout(r, 20))
  assert.equal(disposedBefore, true)
  assert.equal(backing.list().some(r => r.id === 'sibling-before'), false)
  assert.equal(backing.list().some(r => r.id === 'sibling-after'), false)
})
