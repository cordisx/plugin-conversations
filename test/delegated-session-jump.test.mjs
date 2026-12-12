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
})
