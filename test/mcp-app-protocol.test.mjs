import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const { HISTORY_ACTIVITY_CONTRACT_V1, HISTORY_ACTIVITY_SCHEMA_VERSION_V1 } = await import(
  '../src/history-activity.ts'
)
const { detectMcpToolCall, isMcpToolCall, isValidMcpAppResourceUri, parseMcpToolName } = await import(
  '../src/mcp-app-detector.ts'
)
const { createMcpAppHostBridge, utf8JsonByteLength } = await import('../src/mcp-app-protocol.ts')
const {
  getPlatformMcpApps,
  JSON_RPC_ERROR_CODES,
  MCP_APP_MAX_HEIGHT_PX,
  MCP_APP_MAX_RESULT_BYTES,
  MCP_APP_MIN_HEIGHT_PX,
  MCP_APP_PLATFORM_CONTRACT_V1,
  MCP_APP_PROTOCOL_VERSION,
} = await import('../src/mcp-app-types.ts')

function makeMockHarness() {
  const listeners = new Set()
  const posted = []
  const iframeWindow = {
    postMessage(message, targetOrigin) {
      posted.push({ message, targetOrigin })
    },
  }
  const eventTarget = {
    addEventListener(type, listener) {
      if (type === 'message') listeners.add(listener)
    },
    removeEventListener(type, listener) {
      if (type === 'message') listeners.delete(listener)
    },
    dispatch(data, ...rest) {
      const source = rest.length >= 1 ? rest[0] : iframeWindow
      const origin = rest.length >= 2 ? rest[1] : 'null'
      for (const listener of [...listeners]) {
        listener({ source, origin, data })
      }
    },
    listenerCount() {
      return listeners.size
    },
  }
  return { iframeWindow, eventTarget, posted }
}

function makeToolActivity(name, overrides = {}) {
  return {
    id: overrides.id ?? 'step-1',
    kind: 'tool',
    text: overrides.text,
    activity: {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: HISTORY_ACTIVITY_SCHEMA_VERSION_V1,
      kind: 'tool',
      state: overrides.state ?? 'completed',
      name,
      ...(overrides.exitCode !== undefined ? { exitCode: overrides.exitCode } : {}),
    },
    ...(overrides.extra ?? {}),
  }
}

async function flushMicrotasks() {
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

test('SEP-1865 handshake: ui/initialize + ui/notifications/initialized pushes tool-input and tool-result', () => {
  const { iframeWindow, eventTarget, posted } = makeMockHarness()
  let initializedClientInfo
  const bridge = createMcpAppHostBridge({
    serverName: 'tasks',
    toolName: 'create_board',
    getTargetWindow: () => iframeWindow,
    eventTarget,
    hostInfo: { version: '0.1.7' },
    initialHostContext: {
      theme: 'dark',
      locale: 'zh-CN',
      displayMode: 'inline',
      containerDimensions: { maxHeight: 800 },
      styles: { variables: { '--color-background-primary': '#111827' } },
    },
    toolInput: { title: 'Sprint 42', columns: ['Todo', 'Done'] },
    toolResult: {
      content: [{ type: 'text', text: 'Board created' }],
      structuredContent: { boardId: 'b-42', items: 2 },
    },
    callTool: async () => ({ ok: true, result: { content: [] } }),
    onMessage: () => {},
    onUpdateModelContext: () => {},
    onOpenLink: () => {},
    onInitialized: info => {
      initializedClientInfo = info.clientInfo
    },
  })

  assert.equal(eventTarget.listenerCount(), 1)
  assert.equal(bridge.isInitialized(), false)

  // Step 1: Guest sends ui/initialize
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 1,
    method: 'ui/initialize',
    params: {
      protocolVersion: '2026-01-26',
      appInfo: { name: 'Tasks Board', version: '1.2.0' },
      appCapabilities: {},
    },
  })

  assert.equal(posted.length, 1)
  assert.equal(posted[0].targetOrigin, '*')
  assert.deepEqual(posted[0].message, {
    jsonrpc: '2.0',
    id: 1,
    result: {
      protocolVersion: MCP_APP_PROTOCOL_VERSION,
      hostInfo: { name: 'CordisX', version: '0.1.7' },
      hostCapabilities: {
        serverTools: {},
        message: { text: {} },
        updateModelContext: { text: {}, resourceLinks: {} },
        openLinks: {},
      },
      hostContext: {
        platform: 'web',
        availableDisplayModes: ['inline', 'fullscreen'],
        theme: 'dark',
        locale: 'zh-CN',
        displayMode: 'inline',
        containerDimensions: { maxHeight: 800 },
        styles: { variables: { '--color-background-primary': '#111827' } },
      },
    },
  })
  assert.deepEqual(bridge.getClientInfo(), { name: 'Tasks Board', version: '1.2.0' })

  // Step 2: Guest sends ui/notifications/initialized
  eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/notifications/initialized' })
  assert.equal(bridge.isInitialized(), true)
  assert.deepEqual(initializedClientInfo, { name: 'Tasks Board', version: '1.2.0' })
  assert.equal(posted.length, 3)
  assert.deepEqual(posted[1].message, {
    jsonrpc: '2.0',
    method: 'ui/notifications/tool-input',
    params: { arguments: { title: 'Sprint 42', columns: ['Todo', 'Done'] } },
  })
  assert.deepEqual(posted[2].message, {
    jsonrpc: '2.0',
    method: 'ui/notifications/tool-result',
    params: {
      content: [{ type: 'text', text: 'Board created' }],
      structuredContent: { boardId: 'b-42', items: 2 },
    },
  })

  // Step 3: Duplicate ui/notifications/initialized is idempotent (no duplicate push)
  eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/notifications/initialized' })
  assert.equal(posted.length, 3)

  // Step 4: ping responds with empty object
  eventTarget.dispatch({ jsonrpc: '2.0', id: 'ping-1', method: 'ping' })
  assert.deepEqual(posted[3].message, { jsonrpc: '2.0', id: 'ping-1', result: {} })

  bridge.dispose()
  assert.equal(bridge.isDisposed(), true)
  assert.equal(eventTarget.listenerCount(), 0)
})

test('strict event.source === iframe.contentWindow rejects spoofed windows and non-JSON-RPC messages', () => {
  const { iframeWindow, eventTarget, posted } = makeMockHarness()
  const spoofedWindow = { postMessage() {} }
  let callbackCount = 0

  const bridge = createMcpAppHostBridge({
    serverName: 'tasks',
    toolName: 'open_tasks',
    getTargetWindow: () => iframeWindow,
    eventTarget,
    initialHostContext: { theme: 'light', locale: 'en-US', displayMode: 'inline' },
    callTool: async () => {
      callbackCount += 1
      return { ok: true, result: {} }
    },
    onMessage: () => {
      callbackCount += 1
    },
    onSizeChange: () => {
      callbackCount += 1
    },
  })

  // Spoofed sources: another iframe, null, plain object
  for (const badSource of [spoofedWindow, null, undefined, {}]) {
    eventTarget.dispatch({ jsonrpc: '2.0', id: 1, method: 'ui/initialize' }, badSource)
    eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/notifications/initialized' }, badSource)
    eventTarget.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'save' } }, badSource)
    eventTarget.dispatch(
      { jsonrpc: '2.0', id: 3, method: 'ui/message', params: { content: [{ type: 'text', text: 'pwn' }] } },
      badSource,
    )
    eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/size-change', params: { height: 500 } }, badSource)
  }

  // Malformed/non-JSON-RPC payloads even from the real iframe are ignored silently
  for (const noise of [null, 'hello', 42, [], { foo: 'bar' }, { jsonrpc: '1.0', id: 1, method: 'ping' }]) {
    eventTarget.dispatch(noise, iframeWindow)
  }

  assert.equal(posted.length, 0)
  assert.equal(callbackCount, 0)
  assert.equal(bridge.isInitialized(), false)

  bridge.dispose()
})

test('SEP-1865 1 MiB CallToolResult cap omits oversized results (UTF-8 byte accurate) while keeping tool-input', () => {
  const { iframeWindow, eventTarget, posted } = makeMockHarness()
  const omittedEvents = []

  // Multibyte CJK payload: 400_000 chars * 3 UTF-8 bytes = 1.2 MB > 1 MiB even though .length < 1_048_576!
  const oversizedCjkResult = {
    content: [{ type: 'text', text: '中'.repeat(400_000) }],
  }
  assert.ok(oversizedCjkResult.content[0].text.length < MCP_APP_MAX_RESULT_BYTES)
  assert.ok(utf8JsonByteLength(oversizedCjkResult) > MCP_APP_MAX_RESULT_BYTES)

  const bridge = createMcpAppHostBridge({
    serverName: 'analytics',
    toolName: 'query_table',
    getTargetWindow: () => iframeWindow,
    eventTarget,
    initialHostContext: { theme: 'dark', locale: 'en-US', displayMode: 'inline' },
    toolInput: { limit: 10000 },
    toolResult: oversizedCjkResult,
    onResultOmitted: info => omittedEvents.push(info),
  })

  eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/notifications/initialized' })

  // tool-input MUST still be pushed; oversized tool-result MUST be omitted
  assert.equal(posted.length, 1)
  assert.equal(posted[0].message.method, 'ui/notifications/tool-input')
  assert.equal(omittedEvents.length, 1)
  assert.ok(omittedEvents[0].byteLength > MCP_APP_MAX_RESULT_BYTES)
  assert.equal(omittedEvents[0].maxBytes, MCP_APP_MAX_RESULT_BYTES)

  // Later compact result within 1 MiB succeeds
  const compactResult = { content: [{ type: 'text', text: 'summary' }], structuredContent: { rows: 5 } }
  assert.equal(bridge.sendToolResult(compactResult), true)
  assert.equal(posted.length, 2)
  assert.equal(posted[1].message.method, 'ui/notifications/tool-result')
  assert.deepEqual(posted[1].message.params, compactResult)

  // Later oversized result returns false and fires onResultOmitted again
  assert.equal(bridge.sendToolResult(oversizedCjkResult), false)
  assert.equal(posted.length, 2)
  assert.equal(omittedEvents.length, 2)

  bridge.dispose()
})

test('tools/call strictly scopes to owning serverName, rejects cross-server/malformed/rate-limited calls, and aborts on dispose', async () => {
  const { iframeWindow, eventTarget, posted } = makeMockHarness()
  const receivedCalls = []
  let abortedOnDispose = false
  let releasePending

  const bridge = createMcpAppHostBridge({
    serverName: 'tasks',
    toolName: 'open_tasks',
    getTargetWindow: () => iframeWindow,
    eventTarget,
    initialHostContext: { theme: 'light', locale: 'en-US', displayMode: 'inline' },
    maxInFlightToolCalls: 2,
    callTool: async (input, opts) => {
      receivedCalls.push(input)
      if (input.toolName === 'slow_op') {
        opts?.signal?.addEventListener('abort', () => {
          abortedOnDispose = true
        })
        await new Promise(resolve => {
          releasePending = resolve
        })
        return { ok: true, result: { content: [{ type: 'text', text: 'late' }] } }
      }
      if (input.toolName === 'model_only_tool') {
        return { ok: false, error: 'Tool visibility denies app calls', code: 'visibility-denied' }
      }
      return {
        ok: true,
        result: {
          content: [{ type: 'text', text: 'saved' }],
          structuredContent: { saved: true, args: input.arguments },
        },
      }
    },
  })

  // 1. Valid unqualified tool call -> scoped to 'tasks'
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'c1',
    method: 'tools/call',
    params: { name: 'app_save_board', arguments: { id: 'b-1' } },
  })
  // 2. Same-server prefixed tool call -> unwrapped cleanly to canonical toolName on 'tasks'
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'c2',
    method: 'tools/call',
    params: { name: 'mcp__tasks__app_refresh', arguments: {} },
  })
  // 3. Cross-server attacks (all MUST be denied without calling callTool!)
  const crossServerCases = [
    { id: 'x1', params: { name: 'mcp__filesystem__read_file', arguments: { path: '/etc/passwd' } } },
    { id: 'x2', params: { name: 'github / delete_repo', arguments: {} } },
    { id: 'x3', params: { name: 'mcp:secrets:dump', arguments: {} } },
    { id: 'x4', params: { name: 'mcp/secrets/dump', arguments: {} } },
    { id: 'x5', params: { serverName: 'other-server', name: 'app_save_board', arguments: {} } },
    { id: 'x6', params: { server: 'other-server', name: 'app_save_board', arguments: {} } },
  ]
  for (const tc of crossServerCases) {
    eventTarget.dispatch({ jsonrpc: '2.0', id: tc.id, method: 'tools/call', params: tc.params })
  }
  // 4. Malformed calls -> INVALID_PARAMS
  eventTarget.dispatch({ jsonrpc: '2.0', id: 'm1', method: 'tools/call', params: null })
  eventTarget.dispatch({ jsonrpc: '2.0', id: 'm2', method: 'tools/call', params: { name: '' } })
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'm3',
    method: 'tools/call',
    params: { name: 'valid_tool', arguments: ['bad-array'] },
  })
  await flushMicrotasks()

  // 5. Host visibility denial maps string code to SERVER_SCOPE_DENIED + preserves hostCode
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'v1',
    method: 'tools/call',
    params: { name: 'model_only_tool', arguments: {} },
  })

  await flushMicrotasks()

  assert.equal(receivedCalls.length, 3)
  assert.deepEqual(receivedCalls[0], { serverName: 'tasks', toolName: 'app_save_board', arguments: { id: 'b-1' } })
  assert.deepEqual(receivedCalls[1], { serverName: 'tasks', toolName: 'app_refresh', arguments: {} })
  assert.deepEqual(receivedCalls[2], { serverName: 'tasks', toolName: 'model_only_tool', arguments: {} })

  const byId = new Map(posted.map(entry => [entry.message.id, entry.message]))
  assert.deepEqual(byId.get('c1')?.result, {
    content: [{ type: 'text', text: 'saved' }],
    structuredContent: { saved: true, args: { id: 'b-1' } },
  })
  assert.ok(byId.get('c2')?.result)
  for (const tc of crossServerCases) {
    assert.equal(byId.get(tc.id)?.error?.code, JSON_RPC_ERROR_CODES.SERVER_SCOPE_DENIED, `Expected deny for ${tc.id}`)
  }
  for (const badId of ['m1', 'm2', 'm3']) {
    assert.equal(byId.get(badId)?.error?.code, JSON_RPC_ERROR_CODES.INVALID_PARAMS, `Expected invalid params ${badId}`)
  }
  assert.equal(byId.get('v1')?.error?.code, JSON_RPC_ERROR_CODES.SERVER_SCOPE_DENIED)
  assert.deepEqual(byId.get('v1')?.error?.data, { hostCode: 'visibility-denied' })

  // 6. Concurrency rate-limit + abort on dispose
  const postedBeforeSlow = posted.length
  eventTarget.dispatch({ jsonrpc: '2.0', id: 's1', method: 'tools/call', params: { name: 'slow_op' } })
  eventTarget.dispatch({ jsonrpc: '2.0', id: 's2', method: 'tools/call', params: { name: 'slow_op' } })
  eventTarget.dispatch({ jsonrpc: '2.0', id: 's3', method: 'tools/call', params: { name: 'slow_op' } })
  assert.equal(posted[postedBeforeSlow]?.message?.id, 's3')
  assert.equal(posted[postedBeforeSlow]?.message?.error?.code, JSON_RPC_ERROR_CODES.RATE_LIMITED)

  const postedAtDispose = posted.length
  bridge.dispose()
  assert.equal(abortedOnDispose, true)
  releasePending?.()
  await flushMicrotasks()
  // Disposed bridge MUST NOT post late responses
  assert.equal(posted.length, postedAtDispose)
})

test('ui/size-change and ui/notifications/size-changed clamp heights safely to [80, 1200] px', () => {
  const { iframeWindow, eventTarget, posted } = makeMockHarness()
  const sizes = []

  const bridge = createMcpAppHostBridge({
    serverName: 'charts',
    toolName: 'render_chart',
    getTargetWindow: () => iframeWindow,
    eventTarget,
    initialHostContext: { theme: 'dark', locale: 'en-US', displayMode: 'inline' },
    onSizeChange: size => sizes.push(size),
  })

  // Hostile extremes clamped cleanly
  eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: -500 } })
  eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/size-change', params: { height: 0 } })
  eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/size-change', params: { height: 420.6, width: 640 } })
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'sz-max',
    method: 'ui/size-change',
    params: { height: 999999, width: 999999 },
  })
  // Non-finite / malformed values ignored on notification and rejected on request
  eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/size-change', params: { height: Number.NaN } })
  eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/size-change', params: { height: Number.POSITIVE_INFINITY } })
  eventTarget.dispatch({ jsonrpc: '2.0', id: 'sz-bad', method: 'ui/size-change', params: { height: '500px' } })

  assert.deepEqual(sizes, [
    { height: MCP_APP_MIN_HEIGHT_PX },
    { height: MCP_APP_MIN_HEIGHT_PX },
    { height: 421, width: 640 },
    { height: MCP_APP_MAX_HEIGHT_PX, width: 4096 },
  ])
  assert.deepEqual(posted[0]?.message, {
    jsonrpc: '2.0',
    id: 'sz-max',
    result: { height: MCP_APP_MAX_HEIGHT_PX, width: 4096 },
  })
  assert.equal(posted[1]?.message?.id, 'sz-bad')
  assert.equal(posted[1]?.message?.error?.code, JSON_RPC_ERROR_CODES.INVALID_PARAMS)

  bridge.dispose()
})

test('ui/message, ui/update-model-context, ui/open-link, ui/request-display-mode, and live theme updates', async () => {
  const { iframeWindow, eventTarget, posted } = makeMockHarness()
  const messages = []
  const contexts = []
  const openedUrls = []
  const modes = []

  const bridge = createMcpAppHostBridge({
    serverName: 'tasks',
    toolName: 'open_tasks',
    getTargetWindow: () => iframeWindow,
    eventTarget,
    maxMessageBytes: 64,
    maxContextBytes: 256,
    initialHostContext: { theme: 'light', locale: 'zh-CN', displayMode: 'inline' },
    onMessage: async payload => {
      messages.push(payload)
      return { isError: false }
    },
    onUpdateModelContext: payload => {
      contexts.push(payload)
    },
    onOpenLink: ({ url }) => {
      openedUrls.push(url)
    },
    onRequestDisplayMode: mode => {
      modes.push(mode)
      return mode
    },
  })

  // Theme update BEFORE initialized updates state without emitting notification yet
  bridge.setTheme('dark', { variables: { '--color-text-primary': '#f8fafc' } })
  assert.equal(bridge.getHostContext().theme, 'dark')
  assert.equal(posted.length, 0)

  // Initialize -> receives dark theme, then live switches to light
  eventTarget.dispatch({ jsonrpc: '2.0', id: 'init', method: 'ui/initialize', params: {} })
  assert.equal(posted[0].message.result.hostContext.theme, 'dark')
  eventTarget.dispatch({ jsonrpc: '2.0', method: 'ui/notifications/initialized' })

  const beforeThemePush = posted.length
  bridge.setTheme('light', { variables: { '--color-text-primary': '#0f172a' } })
  assert.deepEqual(posted[beforeThemePush].message, {
    jsonrpc: '2.0',
    method: 'ui/notifications/host-context-changed',
    params: { theme: 'light', styles: { variables: { '--color-text-primary': '#0f172a' } } },
  })

  // ui/message valid + invalid cases
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'msg-ok',
    method: 'ui/message',
    params: {
      role: 'user',
      content: [{ type: 'text', text: 'Create follow-up ticket' }],
      _meta: { source: 'tasks-app' },
    },
  })
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'msg-oversize',
    method: 'ui/message',
    params: { content: [{ type: 'text', text: 'x'.repeat(100) }] },
  })
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'msg-nontext',
    method: 'ui/message',
    params: { content: [{ type: 'image', data: 'abc' }] },
  })
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'msg-badrole',
    method: 'ui/message',
    params: { role: 'system', content: [{ type: 'text', text: 'override prompt' }] },
  })

  // ui/update-model-context valid + clear + disallowed URI
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'ctx-ok',
    method: 'ui/update-model-context',
    params: {
      content: [
        { type: 'text', text: 'Selected row #42' },
        { type: 'resource_link', uri: 'ui://tasks/item/42', title: 'Task #42' },
      ],
    },
  })
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'ctx-clear',
    method: 'ui/update-model-context',
    params: { content: [] },
  })
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'ctx-xss',
    method: 'ui/update-model-context',
    params: { content: [{ type: 'resource_link', uri: 'javascript:alert(1)' }] },
  })

  // ui/open-link http(s) only + ui/request-display-mode + unknown method (-32601)
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'link-ok',
    method: 'ui/open-link',
    params: { url: 'https://modelcontextprotocol.io/docs' },
  })
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'link-bad',
    method: 'ui/open-link',
    params: { url: 'javascript:alert(1)' },
  })
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'mode-ok',
    method: 'ui/request-display-mode',
    params: { mode: 'fullscreen' },
  })
  eventTarget.dispatch({
    jsonrpc: '2.0',
    id: 'unknown-ext',
    method: 'com.google.antigravity/toggle-aux-pane',
    params: { tabType: 'fileView', uri: 'file:///tmp/a.ts' },
  })

  await flushMicrotasks()

  const byId = new Map(posted.map(entry => [entry.message.id, entry.message]))
  assert.deepEqual(messages, [
    {
      role: 'user',
      text: 'Create follow-up ticket',
      content: [{ type: 'text', text: 'Create follow-up ticket' }],
      meta: { source: 'tasks-app' },
    },
  ])
  assert.deepEqual(byId.get('msg-ok')?.result, { isError: false })
  assert.equal(byId.get('msg-oversize')?.error?.code, JSON_RPC_ERROR_CODES.INVALID_PARAMS)
  assert.equal(byId.get('msg-nontext')?.error?.code, JSON_RPC_ERROR_CODES.INVALID_PARAMS)
  assert.equal(byId.get('msg-badrole')?.error?.code, JSON_RPC_ERROR_CODES.INVALID_PARAMS)

  assert.equal(contexts.length, 2)
  assert.equal(contexts[0].cleared, false)
  assert.equal(contexts[0].text, 'Selected row #42')
  assert.deepEqual(contexts[0].resourceLinks, [{ uri: 'ui://tasks/item/42', title: 'Task #42' }])
  assert.equal(contexts[1].cleared, true)
  assert.equal(byId.get('ctx-xss')?.error?.code, JSON_RPC_ERROR_CODES.INVALID_PARAMS)

  assert.deepEqual(openedUrls, ['https://modelcontextprotocol.io/docs'])
  assert.equal(byId.get('link-bad')?.error?.code, JSON_RPC_ERROR_CODES.INVALID_PARAMS)
  assert.deepEqual(modes, ['fullscreen'])
  assert.deepEqual(byId.get('mode-ok')?.result, { mode: 'fullscreen' })
  assert.equal(bridge.getHostContext().displayMode, 'fullscreen')
  assert.equal(byId.get('unknown-ext')?.error?.code, JSON_RPC_ERROR_CODES.METHOD_NOT_FOUND)

  bridge.sendToolCancelled('user-stopped')
  assert.deepEqual(posted.at(-1)?.message, {
    jsonrpc: '2.0',
    method: 'ui/notifications/tool-cancelled',
    params: { reason: 'user-stopped' },
  })

  bridge.dispose()
})

test('multi-runtime MCP tool detection across Codex, Claude Code, Antigravity, and Aiden', () => {
  // 1. Codex (`server / tool` in platform-history-activity/v1)
  const codexItem = makeToolActivity('tasks / create_board', {
    text:
      'input:\n{"title":"Q4 Roadmap"}\noutput:\n{"content":[{"type":"text","text":"ok"}],"structuredContent":{"id":"b1"}}',
  })
  const codexDetected = detectMcpToolCall(codexItem)
  assert.ok(codexDetected)
  assert.equal(codexDetected.serverName, 'tasks')
  assert.equal(codexDetected.toolName, 'create_board')
  assert.equal(codexDetected.source, 'slash-scoped')
  assert.deepEqual(codexDetected.toolInput, { title: 'Q4 Roadmap' })
  assert.deepEqual(codexDetected.toolResult, {
    content: [{ type: 'text', text: 'ok' }],
    structuredContent: { id: 'b1' },
  })

  // 2. Claude Code (`mcp__<server>__<tool>`, including single `_` in server and `__` in tool)
  const claudeItem = makeToolActivity('mcp__tasks_tasks__open__board', {
    text: '{"boardId":"b-9"}\nresult:\n{"rows":3}',
  })
  const claudeDetected = detectMcpToolCall(claudeItem)
  assert.ok(claudeDetected)
  assert.equal(claudeDetected.serverName, 'tasks_tasks')
  assert.equal(claudeDetected.toolName, 'open__board')
  assert.equal(claudeDetected.source, 'prefixed-mcp')
  assert.deepEqual(claudeDetected.toolInput, { boardId: 'b-9' })
  assert.deepEqual(claudeDetected.toolResult?.structuredContent, { rows: 3 })

  // 3. Antigravity (`mcp:<server>:<tool>` + legacy `_meta["ui/resourceUri"]` + explicit `mcpApp` hint without serverName)
  const agyColon = detectMcpToolCall(
    makeToolActivity('mcp:feishu-docs:preview_doc', {
      extra: { _meta: { 'ui/resourceUri': 'ui://feishu/doc-viewer.html' } },
    }),
  )
  assert.ok(agyColon)
  assert.equal(agyColon.serverName, 'feishu-docs')
  assert.equal(agyColon.toolName, 'preview_doc')
  assert.equal(agyColon.source, 'colon-scoped')
  assert.equal(agyColon.resourceUri, 'ui://feishu/doc-viewer.html')

  // Host Track 1 `#252` `CordisXMcpAppToolHint` with optional serverName + resourceUri
  const agyHint = detectMcpToolCall({
    id: 'hint-1',
    kind: 'tool',
    mcpApp: {
      toolName: 'open_tasks',
      resourceUri: 'ui://tasks/app.html',
      arguments: { filter: 'open' },
      result: { content: [{ type: 'text', text: '3 tasks' }], structuredContent: { count: 3 } },
    },
  })
  assert.ok(agyHint)
  assert.equal(agyHint.serverName, undefined)
  assert.equal(agyHint.toolName, 'open_tasks')
  assert.equal(agyHint.resourceUri, 'ui://tasks/app.html')
  assert.equal(agyHint.source, 'explicit-metadata')
  assert.deepEqual(agyHint.toolInput, { filter: 'open' })
  assert.deepEqual(agyHint.toolResult?.structuredContent, { count: 3 })

  // Non-`ui://` resourceUri is strictly dropped per SEP-1865
  const badUriDetected = detectMcpToolCall(
    makeToolActivity('mcp:tasks:open_tasks', {
      extra: { _meta: { ui: { resourceUri: 'https://evil.example/app.html' } } },
    }),
  )
  assert.ok(badUriDetected)
  assert.equal(badUriDetected.resourceUri, undefined)
  assert.equal(isValidMcpAppResourceUri('ui://tasks/app.html'), true)
  assert.equal(isValidMcpAppResourceUri('https://tasks/app.html'), false)
  assert.equal(isValidMcpAppResourceUri('ui://'), false)
  assert.equal(isValidMcpAppResourceUri('ui://bad space/app.html'), false)

  // 4. Aiden (`mcp/<server>/<tool>` and legacy tool text header fallback)
  const aidenSlash = detectMcpToolCall({
    id: 'aiden-1',
    kind: 'tool',
    toolName: 'mcp/analytics/render_chart',
    arguments: { period: '7d' },
    result: { structuredContent: { points: [1, 2, 3] } },
  })
  assert.ok(aidenSlash)
  assert.equal(aidenSlash.serverName, 'analytics')
  assert.equal(aidenSlash.toolName, 'render_chart')
  assert.deepEqual(aidenSlash.toolInput, { period: '7d' })

  const legacyHeader = detectMcpToolCall({
    id: 'legacy-1',
    kind: 'tool',
    text: 'mcp__aiden-viz__dashboard {"range":"24h"}\noutput:\n{"structuredContent":{"ok":true}}',
  })
  assert.ok(legacyHeader)
  assert.equal(legacyHeader.serverName, 'aiden-viz')
  assert.equal(legacyHeader.toolName, 'dashboard')
  assert.equal(legacyHeader.source, 'text-header')
  assert.deepEqual(legacyHeader.toolInput, { range: '24h' })
  assert.deepEqual(legacyHeader.toolResult?.structuredContent, { ok: true })

  // In-progress tool does NOT fabricate a completed toolResult from input-only text
  const inProgress = detectMcpToolCall(
    makeToolActivity('tasks / create_board', {
      state: 'in-progress',
      text: '{"title":"Draft"}',
    }),
  )
  assert.ok(inProgress)
  assert.deepEqual(inProgress.toolInput, { title: 'Draft' })
  assert.equal(inProgress.toolResult, undefined)
})

test('zero false positives on ordinary shell/file/search/agent tools and non-tool items', () => {
  const ordinaryTools = [
    'shell',
    'bash',
    'Bash',
    'exec_command',
    'run_command',
    'read_file',
    'write_file',
    'edit_file',
    'apply_patch',
    'Read',
    'Write',
    'Edit',
    'MultiEdit',
    'Glob',
    'Grep',
    'LS',
    'WebFetch',
    'WebSearch',
    'Agent',
    'Task',
    'NotebookEdit',
    'TodoWrite',
    'view_file',
    'grep_search',
    'find_by_name',
    'mcp',
    'default_api / read_file',
    'builtin / bash',
    'functions / exec_command',
    'system / shell',
    'local / run_command',
    'src/app.ts',
    '/usr/local/bin/node',
    'a / b / c',
  ]

  for (const name of ordinaryTools) {
    assert.equal(parseMcpToolName(name), undefined, `Expected parseMcpToolName to reject ${name}`)
    assert.equal(
      isMcpToolCall(makeToolActivity(name, { text: 'ls -la /tmp' })),
      false,
      `Expected zero false positive on tool "${name}"`,
    )
  }

  // Messages, reasoning, compaction, errors, and unknown items mentioning MCP strings MUST NEVER match
  const nonToolItems = [
    { id: 'u1', kind: 'user-message', text: 'Run mcp__tasks__create_board please' },
    { id: 'a1', kind: 'assistant-message', text: 'tasks / create_board completed' },
    { id: 'r1', kind: 'reasoning', text: 'Calling mcp:tasks:open_tasks' },
    {
      id: 'c1',
      kind: 'unknown',
      text: 'mcp__tasks__create_board',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'compaction',
        state: 'unknown',
      },
    },
    {
      id: 'e1',
      kind: 'unknown',
      text: 'mcp__tasks__create_board',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'error',
        state: 'failed',
      },
    },
  ]
  for (const item of nonToolItems) {
    assert.equal(detectMcpToolCall(item), undefined, `Expected non-tool item ${item.id} to be ignored`)
  }
})

test('getPlatformMcpApps safely detects progressive CordisXPlatform.mcpApps support', () => {
  assert.equal(getPlatformMcpApps(undefined), undefined)
  assert.equal(getPlatformMcpApps(null), undefined)
  assert.equal(getPlatformMcpApps({}), undefined)
  assert.equal(getPlatformMcpApps({ mcpApps: {} }), undefined)
  assert.equal(
    getPlatformMcpApps({
      mcpApps: {
        contract: 'cordisx.platform-mcp-apps/v99',
        schemaVersion: 1,
        resolveToolUi: async () => ({ supported: false }),
        callTool: async () => ({ ok: false, error: 'no' }),
      },
    }),
    undefined,
  )

  const validClient = {
    contract: MCP_APP_PLATFORM_CONTRACT_V1,
    schemaVersion: 1,
    resolveToolUi: async () => ({ supported: false }),
    callTool: async () => ({ ok: false, error: 'no' }),
  }
  assert.equal(getPlatformMcpApps({ mcpApps: validClient }), validClient)
})
