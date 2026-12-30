import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const { parseMessageEnvelope } = await import('../src/message-envelope.ts')
const { buildDelegatedSessionLookup, resolveDelegatedSessionTarget } = await import(
  '../src/delegated-session-target.ts'
)
const { messages } = await import('../src/locales.ts')

const makeSummary = (providerId, remoteSessionId, title) => ({
  ref: { providerId, remoteSessionId },
  title,
  state: 'active',
  updatedAt: '2026-12-12T10:00:00.000Z',
})

test('resolveDelegatedSessionTarget resolves exact providerId and title from known catalog sessions', () => {
  const lookup = buildDelegatedSessionLookup(
    [
      makeSummary('claude', '019d6cd6-93c6-7733-b7c2', '下一期 API 下线数据分析'),
      makeSummary('codex', 'sess-current', '当前会话'),
    ],
  )
  const parsed = parseMessageEnvelope(
    '[CordisX delegated input {"kind":"agent-delegated","sessionId":"019d6cd6-93c6-7733-b7c2"}]\n\n请汇总结果。',
  )
  assert.equal(parsed.version, 'legacy')
  const resolved = resolveDelegatedSessionTarget({
    header: parsed.header,
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.deepEqual(resolved, {
    ref: { providerId: 'claude', remoteSessionId: '019d6cd6-93c6-7733-b7c2' },
    providerId: 'claude',
    sessionId: '019d6cd6-93c6-7733-b7c2',
    title: '下一期 API 下线数据分析',
    isCurrentSession: false,
  })
})

test('resolveDelegatedSessionTarget prefers customTitle from org state and unwraps envelope titles', () => {
  const lookup = buildDelegatedSessionLookup(
    [
      makeSummary('codex', 'sess-renamed', 'Raw title'),
      makeSummary(
        'codex',
        'sess-enveloped',
        '[CordisX delegated input {"sessionId":"other"}]\n\n解包后的标题',
      ),
    ],
    {
      version: 1,
      groupMode: 'time',
      listCollapsed: false,
      groups: [],
      collapsedSections: {},
      archivedSessions: {},
      sessions: {
        [JSON.stringify(['codex', 'sess-renamed'])]: { customTitle: '自定义会话名称' },
      },
    },
  )

  const renamed = resolveDelegatedSessionTarget({
    header: { v: 1, kind: 'agent-delegated', source: { originSession: { sessionId: 'sess-renamed' } } },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.equal(renamed?.title, '自定义会话名称')

  const unwrapped = resolveDelegatedSessionTarget({
    header: { v: 1, kind: 'agent-delegated', source: { originSession: { sessionId: 'sess-enveloped' } } },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.equal(unwrapped?.title, '解包后的标题')
})

test('resolveDelegatedSessionTarget falls back to envelope providerId then current session providerId when absent from catalog', () => {
  const emptyLookup = buildDelegatedSessionLookup([])

  const withEnvelopeProvider = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          sessionId: 'sess-offpage-1',
          providerId: 'claude',
          label: 'coordinator',
        },
      },
    },
    sessionLookup: emptyLookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.deepEqual(withEnvelopeProvider, {
    ref: { providerId: 'claude', remoteSessionId: 'sess-offpage-1' },
    providerId: 'claude',
    sessionId: 'sess-offpage-1',
    title: 'coordinator',
    isCurrentSession: false,
  })

  const withCurrentProviderFallback = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          sessionId: 'sess-offpage-2',
        },
      },
    },
    sessionLookup: emptyLookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.deepEqual(withCurrentProviderFallback, {
    ref: { providerId: 'codex', remoteSessionId: 'sess-offpage-2' },
    providerId: 'codex',
    sessionId: 'sess-offpage-2',
    isCurrentSession: false,
  })
})

test('resolveDelegatedSessionTarget marks current session and returns undefined without sessionId or for non-delegated', () => {
  const lookup = buildDelegatedSessionLookup([makeSummary('codex', 'sess-current', '当前会话')])

  const selfRef = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: { originSession: { sessionId: 'sess-current' } },
    },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.equal(selfRef?.isCurrentSession, true)

  const missingSessionId = resolveDelegatedSessionTarget({
    header: { v: 1, kind: 'agent-delegated' },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.equal(missingSessionId, undefined)

  const nonDelegated = resolveDelegatedSessionTarget({
    header: { v: 1, kind: 'channel-incoming', source: { channel: { adapterId: 'feishu' } } },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.equal(nonDelegated, undefined)
})

test('delegated jump locale keys exist in both ZH and EN', () => {
  const zh = messages(0)
  const en = messages(1)
  assert.equal(zh['envelope.delegated.open.prefix'], '前往委派来源会话：')
  assert.equal(en['envelope.delegated.open.prefix'], 'Open delegated source session: ')
  assert.equal(zh['envelope.delegated.open.action'], '前往会话')
  assert.equal(en['envelope.delegated.open.action'], 'Open session')
  assert.equal(zh['envelope.field.origin.node'], '来源节点')
  assert.equal(en['envelope.field.origin.node'], 'Origin node')
})

test('resolveDelegatedSessionTarget resolves remote Mesh peer sessions in lookup with peer label', () => {
  const peerNodeId = 'node_c6a633b89cd4e9d54f395ac9'
  const meshProviderId = `mesh:${peerNodeId}:openai`
  const lookup = buildDelegatedSessionLookup([
    {
      ...makeSummary(meshProviderId, 'sess-remote-1', '远端发布排查'),
      mesh: { nodeId: peerNodeId, displayName: 'Mac Studio' },
    },
    makeSummary('openai', 'sess-local-b', '当前会话'),
  ])

  const exactResolved = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          providerId: meshProviderId,
          nodeId: peerNodeId,
          sessionId: 'sess-remote-1',
        },
      },
    },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'openai', remoteSessionId: 'sess-local-b' },
  })
  assert.deepEqual(exactResolved, {
    ref: { providerId: meshProviderId, remoteSessionId: 'sess-remote-1' },
    providerId: meshProviderId,
    sessionId: 'sess-remote-1',
    title: '远端发布排查',
    nodeId: peerNodeId,
    peerLabel: 'Mac Studio',
    isCurrentSession: false,
  })

  // Also matches when envelope splits nodeId and local providerId separately
  const splitResolved = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          nodeId: peerNodeId,
          providerId: 'openai',
          sessionId: 'sess-remote-1',
        },
      },
    },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'openai', remoteSessionId: 'sess-local-b' },
  })
  assert.deepEqual(splitResolved, exactResolved)
})

test('resolveDelegatedSessionTarget preserves remote mesh providerId when session is not yet in lookup', () => {
  const peerNodeId = 'node_c6a633b89cd4e9d54f395ac9'
  const meshProviderId = `mesh:${peerNodeId}:openai`
  const lookup = buildDelegatedSessionLookup([
    makeSummary('codex', 'sess-current', '当前会话'),
    makeSummary('mesh:node_other_peer:openai', 'sess-unloaded-mesh', '其他节点同名会话'),
  ])

  // Direct mesh:<nodeId>:<provider> is preserved instead of falling back to local codex or node_other_peer
  const unloadedDirect = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          providerId: meshProviderId,
          sessionId: 'sess-unloaded-mesh',
          label: 'Remote Plan',
        },
      },
    },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.deepEqual(unloadedDirect, {
    ref: { providerId: meshProviderId, remoteSessionId: 'sess-unloaded-mesh' },
    providerId: meshProviderId,
    sessionId: 'sess-unloaded-mesh',
    title: 'Remote Plan',
    nodeId: peerNodeId,
    isCurrentSession: false,
  })

  // Split nodeId + providerId synthesizes mesh:<nodeId>:<provider> when absent from lookup
  const unloadedSplit = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          nodeId: peerNodeId,
          providerId: 'acp:claude',
          sessionId: 'sess-unloaded-split',
        },
      },
    },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.deepEqual(unloadedSplit, {
    ref: { providerId: `mesh:${peerNodeId}:acp:claude`, remoteSessionId: 'sess-unloaded-split' },
    providerId: `mesh:${peerNodeId}:acp:claude`,
    sessionId: 'sess-unloaded-split',
    nodeId: peerNodeId,
    isCurrentSession: false,
  })

  // nodeId without providerId and not in lookup does not jump to a wrong local provider
  const nodeOnlyUnresolved = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          nodeId: peerNodeId,
          sessionId: 'sess-missing-provider',
        },
      },
    },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'codex', remoteSessionId: 'sess-current' },
  })
  assert.equal(nodeOnlyUnresolved, undefined)
})

test('resolveDelegatedSessionTarget prefers local session match when viewing on the originating node', () => {
  const selfNodeId = 'node_self_origin_001'
  const peerNodeId = 'node_remote_worker_002'
  const lookup = buildDelegatedSessionLookup([
    makeSummary('openai', 'sess-origin-a', '本机来源会话'),
    makeSummary('codex', 'sess-origin-alias', '本机别名来源'),
    makeSummary('openai', 'sess-multi', '本机 OpenAI 来源'),
    makeSummary('claude', 'sess-multi', '本机 Claude 同 ID'),
  ])

  // Viewing a remote session on Node B while sitting on Node A (origin): resolves mesh:<self>:openai -> local openai
  const fromRemoteView = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          providerId: `mesh:${selfNodeId}:openai`,
          nodeId: selfNodeId,
          sessionId: 'sess-origin-a',
        },
      },
    },
    sessionLookup: lookup,
    currentSessionRef: { providerId: `mesh:${peerNodeId}:openai`, remoteSessionId: 'sess-worker-b' },
  })
  assert.deepEqual(fromRemoteView, {
    ref: { providerId: 'openai', remoteSessionId: 'sess-origin-a' },
    providerId: 'openai',
    sessionId: 'sess-origin-a',
    title: '本机来源会话',
    isCurrentSession: false,
  })

  // Viewing the origin session itself marks isCurrentSession: true
  const viewingSelf = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          providerId: `mesh:${selfNodeId}:openai`,
          sessionId: 'sess-origin-a',
        },
      },
    },
    sessionLookup: lookup,
    currentSessionRef: { providerId: 'openai', remoteSessionId: 'sess-origin-a' },
  })
  assert.equal(viewingSelf?.providerId, 'openai')
  assert.equal(viewingSelf?.isCurrentSession, true)

  // Unique local session match wins even if provider alias differs
  const uniqueLocalAlias = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          providerId: `mesh:${selfNodeId}:openai`,
          sessionId: 'sess-origin-alias',
        },
      },
    },
    sessionLookup: lookup,
    currentSessionRef: { providerId: `mesh:${peerNodeId}:openai`, remoteSessionId: 'sess-worker-b' },
  })
  assert.deepEqual(uniqueLocalAlias, {
    ref: { providerId: 'codex', remoteSessionId: 'sess-origin-alias' },
    providerId: 'codex',
    sessionId: 'sess-origin-alias',
    title: '本机别名来源',
    isCurrentSession: false,
  })

  // Multiple local sessions sharing sessionId prefer the exact underlying remoteProviderId
  const exactUnderlyingLocal = resolveDelegatedSessionTarget({
    header: {
      v: 1,
      kind: 'agent-delegated',
      source: {
        originSession: {
          providerId: `mesh:${selfNodeId}:openai`,
          sessionId: 'sess-multi',
        },
      },
    },
    sessionLookup: lookup,
    currentSessionRef: { providerId: `mesh:${peerNodeId}:openai`, remoteSessionId: 'sess-worker-b' },
  })
  assert.equal(exactUnderlyingLocal?.providerId, 'openai')
  assert.equal(exactUnderlyingLocal?.title, '本机 OpenAI 来源')
})
