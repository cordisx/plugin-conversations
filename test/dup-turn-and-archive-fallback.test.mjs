import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const {
  ArchivedMutationTracker,
  filterLocallyArchivedSessions,
  isLocalArchivedRecord,
  reconcileArchivedWithCatalog,
} = await import('../src/archived-sessions.ts')
const { applyStreamEventToProjection } = await import('../src/live-session-stream-reducer.ts')
const {
  executeArchiveOrRestoreWithFallback,
  isNativeArchiveFallbackError,
  shouldUseNativeArchiveOrRestore,
} = await import('../src/local-archive.ts')
const { messages } = await import('../src/locales.ts')
const { OrganizationStore } = await import('../src/organization-store.ts')
const { mergePaginatedTurns } = await import('../src/session-cache.ts')
const { key } = await import('../src/session.ts')
const { analyzeSessionTrace } = await import('../src/trace-analytics.ts')
const { isSyntheticTurnId, reconcileHostTurns } = await import('../src/turn-reconciliation.ts')

const zh = messages(0)
const tZh = k => zh[k] ?? k

function createMemoryDocuments(initial = new Map(), options = {}) {
  const store = new Map(initial)
  return {
    store,
    async load(id) {
      const entry = store.get(id)
      if (!entry) return { status: 'missing' }
      return {
        status: 'loaded',
        snapshot: {
          schemaVersion: entry.schemaVersion,
          revision: entry.revision,
          value: structuredClone(entry.value),
        },
      }
    },
    async replace(input) {
      if (options.shouldFailReplace?.(input)) {
        return { status: 'unavailable', code: 'storage-failed' }
      }
      const current = store.get(input.documentId)
      const currentRevision = current?.revision ?? 0
      if (input.expectedRevision !== currentRevision) return { status: 'conflict' }
      const next = {
        schemaVersion: input.schemaVersion,
        revision: currentRevision + 1,
        value: structuredClone(input.value),
      }
      store.set(input.documentId, next)
      return {
        status: 'accepted',
        snapshot: {
          schemaVersion: next.schemaVersion,
          revision: next.revision,
          value: structuredClone(next.value),
        },
      }
    },
  }
}

function makePersistArchived(store) {
  return async edit => {
    const saved = await store.mutate(state => ({
      ...state,
      archivedSessions: edit(state.archivedSessions),
    }))
    return saved.archivedSessions
  }
}

function makeCodexSession(id, extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: extra.providerId ?? 'fm-aiden', remoteSessionId: id },
    hostId: extra.hostId ?? 'codex-local',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: extra.providerId ?? 'fm-aiden', modelId: 'gpt-6.1-sol' },
    cwd: '/tmp',
    title: extra.title ?? '你好',
    state: extra.state ?? 'active',
    supportedControlActions: extra.supportedControlActions,
    ...extra,
  }
}

test('Bug A: reconcileHostTurns collapses live Codex rollout phantom duplicate turns while preserving usage & Trace counts', () => {
  const canonicalTurn = {
    id: '01a25ca0-b1a8-7fc1-ad03-800c9aeac465',
    state: 'completed',
    items: [
      {
        id: 'msg_01a25ca0-c126-75e2-97b7-389829f7e309',
        kind: 'user-message',
        text: 'hi',
        startedAt: '2026-12-09T21:06:08.806Z',
      },
      {
        id: 'msg_43cf9083170c613d026f2c3e4868881c',
        kind: 'assistant-message',
        text: 'Hi! 有什么我可以帮你的吗？',
        startedAt: '2026-12-09T21:06:20.483Z',
      },
    ],
    startedAt: '2026-12-09T21:06:04.939Z',
    completedAt: '2026-12-09T21:06:20.528Z',
    durationMs: 15589,
    usage: {
      inputTokens: 71768,
      outputTokens: 14,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      reasoningTokens: 0,
      totalTokens: 71782,
      contextWindow: 258400,
    },
  }
  const phantomOffsetTurn = {
    id: 'turn-129835',
    state: 'completed',
    items: [
      {
        id: 'user-129835',
        kind: 'user-message',
        text: 'hi',
        startedAt: '2026-12-09T21:06:08.806Z',
      },
      {
        id: 'agent-130072',
        kind: 'assistant-message',
        text: 'Hi! 有什么我可以帮你的吗？',
        startedAt: '2026-12-09T21:06:20.477Z',
      },
    ],
    startedAt: '2026-12-09T21:06:08.806Z',
    completedAt: '2026-12-09T21:06:20.477Z',
    durationMs: 11671,
  }

  assert.equal(isSyntheticTurnId(canonicalTurn.id), false)
  assert.equal(isSyntheticTurnId(phantomOffsetTurn.id), true)
  assert.equal(isSyntheticTurnId('stream-turn:sess:1000'), true)

  for (const pair of [[canonicalTurn, phantomOffsetTurn], [phantomOffsetTurn, canonicalTurn]]) {
    const reconciled = reconcileHostTurns(pair)
    assert.equal(reconciled.length, 1, 'identical overlapping rollout turns must collapse to 1')
    assert.equal(reconciled[0].id, canonicalTurn.id, 'must keep canonical UUID turn ID')
    assert.equal(reconciled[0].usage?.totalTokens, 71782, 'must preserve measured usage telemetry')
    assert.equal(reconciled[0].durationMs, 15589)
    assert.equal(reconciled[0].items.length, 2)

    const trace = analyzeSessionTrace({
      ...makeCodexSession('01a25ca0-a6ee-7c43-8921-16b6d248e70d', { title: 'hi' }),
      turns: mergePaginatedTurns([], pair),
    })
    assert.equal(trace.turnCount, 1)
    assert.equal(trace.userMessageCount, 1)
    assert.equal(trace.assistantMessageCount, 1)
  }
})

test('Bug A: mid-run split Codex turns merge extra tools/reply without dropping in-progress state, while disjoint repeated turns stay intact', () => {
  const inProgressUuid = {
    id: '01a25ca0-b1a8-7fc1-ad03-800c9aeac465',
    state: 'in-progress',
    items: [
      { id: 'msg_u1', kind: 'user-message', text: 'check repo', startedAt: '2026-12-09T21:06:08.806Z' },
    ],
    startedAt: '2026-12-09T21:06:04.939Z',
    usage: { inputTokens: 1000, outputTokens: 20, totalTokens: 1020 },
  }
  const splitOffsetTurn = {
    id: 'turn-129835',
    state: 'completed',
    items: [
      { id: 'user-129835', kind: 'user-message', text: 'check repo', startedAt: '2026-12-09T21:06:08.806Z' },
      { id: 'tool-1', kind: 'tool', text: 'git status' },
      { id: 'agent-130072', kind: 'assistant-message', text: 'Clean tree', startedAt: '2026-12-09T21:06:12.000Z' },
    ],
    startedAt: '2026-12-09T21:06:08.806Z',
    completedAt: '2026-12-09T21:06:12.000Z',
  }

  const merged = reconcileHostTurns([inProgressUuid, splitOffsetTurn])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, inProgressUuid.id)
  assert.equal(merged[0].state, 'in-progress')
  assert.equal(merged[0].usage?.totalTokens, 1020)
  assert.deepEqual(
    merged[0].items.map(i => i.kind),
    ['user-message', 'tool', 'assistant-message'],
  )

  // Genuine consecutive turns with identical prompt & reply at disjoint times MUST stay 2 turns.
  const genuineTurns = [
    {
      id: '01a25ca0-1111-7fc1-ad03-800c9aeac465',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'hi', startedAt: '2026-12-09T21:06:08.000Z' },
        {
          id: 'a1',
          kind: 'assistant-message',
          text: 'Hi! 有什么我可以帮你的吗？',
          startedAt: '2026-12-09T21:06:10.000Z',
        },
      ],
      startedAt: '2026-12-09T21:06:08.000Z',
      completedAt: '2026-12-09T21:06:10.000Z',
    },
    {
      id: '01a25ca0-2222-7fc1-ad03-800c9aeac465',
      state: 'completed',
      items: [
        { id: 'u2', kind: 'user-message', text: 'hi', startedAt: '2026-12-09T21:06:30.000Z' },
        {
          id: 'a2',
          kind: 'assistant-message',
          text: 'Hi! 有什么我可以帮你的吗？',
          startedAt: '2026-12-09T21:06:33.000Z',
        },
      ],
      startedAt: '2026-12-09T21:06:30.000Z',
      completedAt: '2026-12-09T21:06:33.000Z',
    },
  ]
  assert.equal(reconcileHostTurns(genuineTurns).length, 2)
})

test('Bug A: live stream reducer deduplicates dirty snapshots, adopts real turnId onto synthetic turns, and ignores late duplicate items/terminal turns', () => {
  const ref = { providerId: 'fm-aiden', remoteSessionId: '01a25ca0-a6ee-7c43-8921-16b6d248e70d' }
  const dirtySnapshotChat = {
    ...makeCodexSession(ref.remoteSessionId),
    turns: [
      {
        id: '01a25ca0-b1a8-7fc1-ad03-800c9aeac465',
        state: 'completed',
        items: [
          { id: 'm1', kind: 'user-message', text: 'hi', startedAt: '2026-12-09T21:06:08.806Z' },
          {
            id: 'm2',
            kind: 'assistant-message',
            text: 'Hi! 有什么我可以帮你的吗？',
            startedAt: '2026-12-09T21:06:20.483Z',
          },
        ],
        startedAt: '2026-12-09T21:06:04.939Z',
        completedAt: '2026-12-09T21:06:20.528Z',
      },
      {
        id: 'turn-129835',
        state: 'completed',
        items: [
          { id: 'user-129835', kind: 'user-message', text: 'hi', startedAt: '2026-12-09T21:06:08.806Z' },
          {
            id: 'agent-130072',
            kind: 'assistant-message',
            text: 'Hi! 有什么我可以帮你的吗？',
            startedAt: '2026-12-09T21:06:20.477Z',
          },
        ],
        startedAt: '2026-12-09T21:06:08.806Z',
        completedAt: '2026-12-09T21:06:20.477Z',
      },
    ],
  }

  // 1. Dirty snapshot is sanitized immediately.
  const snapped = applyStreamEventToProjection(undefined, {
    kind: 'snapshot',
    providerId: ref.providerId,
    sessionId: ref.remoteSessionId,
    chat: dirtySnapshotChat,
    ts: 1000,
  })
  assert.equal(snapped?.turns.length, 1)
  assert.equal(snapped?.turns[0].id, '01a25ca0-b1a8-7fc1-ad03-800c9aeac465')

  // 2. Late terminal turn event with unmatched turnId does NOT create an empty phantom turn.
  const afterLateTerminal = applyStreamEventToProjection(snapped, {
    kind: 'turn',
    providerId: ref.providerId,
    sessionId: ref.remoteSessionId,
    turnId: 'late-unmatched-turn-id',
    status: 'completed',
    ts: 2000,
  })
  assert.equal(afterLateTerminal?.turns.length, 1)

  // 3. Late completed assistant item event whose text matches the already-reconciled last turn does NOT duplicate.
  const afterLateItem = applyStreamEventToProjection(snapped, {
    kind: 'item',
    providerId: ref.providerId,
    sessionId: ref.remoteSessionId,
    turnId: 'turn-different-ws-id',
    itemId: 'ws-msg-dup',
    itemType: 'message',
    status: 'completed',
    text: 'Hi! 有什么我可以帮你的吗？',
    ts: 2050,
  })
  assert.equal(afterLateItem?.turns.length, 1)
  assert.equal(afterLateItem?.turns[0].items.length, 2)

  // 4. Streaming delta with real UUID adopts an in-progress raw-transcript synthetic turn instead of adding a 2nd turn.
  const syntheticRunningChat = {
    ...makeCodexSession(ref.remoteSessionId),
    turns: [
      {
        id: 'turn-129835',
        state: 'in-progress',
        items: [{ id: 'user-129835', kind: 'user-message', text: 'hi' }],
      },
    ],
  }
  const streamed = applyStreamEventToProjection(syntheticRunningChat, {
    kind: 'delta',
    providerId: ref.providerId,
    sessionId: ref.remoteSessionId,
    turnId: '01a25ca0-b1a8-7fc1-ad03-800c9aeac465',
    itemId: 'msg_a1',
    channel: 'text',
    delta: 'Hi!',
    ts: 3000,
  })
  assert.equal(streamed?.turns.length, 1)
  assert.equal(streamed?.turns[0].id, '01a25ca0-b1a8-7fc1-ad03-800c9aeac465')
  assert.equal(streamed?.turns[0].items.length, 2)

  // 5. Duplicate assistant item event with different itemId but identical text inside same turn updates in-place.
  const dedupedItem = applyStreamEventToProjection(streamed, {
    kind: 'item',
    providerId: ref.providerId,
    sessionId: ref.remoteSessionId,
    turnId: '01a25ca0-b1a8-7fc1-ad03-800c9aeac465',
    itemId: 'agent-130072',
    itemType: 'message',
    status: 'completed',
    text: 'Hi!',
    ts: 3010,
  })
  assert.equal(dedupedItem?.turns.length, 1)
  assert.equal(dedupedItem?.turns[0].items.filter(i => i.kind === 'assistant-message').length, 1)
})

test('Bug B: shouldUseNativeArchiveOrRestore fails closed without explicit archive action and native failures cleanly fall back to localOnly archive', async () => {
  const withoutArchive = makeCodexSession('codex-no-archive', { supportedControlActions: ['delete'] })
  const withUndefinedActions = makeCodexSession('codex-undef-actions', { supportedControlActions: undefined })
  assert.equal(
    shouldUseNativeArchiveOrRestore({ canTaskControl: true, session: withoutArchive, action: 'archive' }),
    false,
  )
  assert.equal(
    shouldUseNativeArchiveOrRestore({ canTaskControl: true, session: withUndefinedActions, action: 'archive' }),
    false,
  )

  for (
    const err of [
      Error('adapter-failure'),
      Error('result-unknown'),
      Error('adapter-unavailable'),
      Error('unsupported'),
      Error('not-supported'),
      Error('RPC error: method not found (thread/archive)'),
      Error('task-not-found'),
      Error('chat.changed'),
    ]
  ) {
    assert.equal(isNativeArchiveFallbackError(err), true, `expected fallback for ${err.message}`)
  }
  for (
    const err of [
      Error('archived.limit.reached'),
      Error('permission-denied'),
      Error('storage-failed'),
      Error('org.incompatible'),
    ]
  ) {
    assert.equal(isNativeArchiveFallbackError(err), false, `must NOT fallback for ${err.message}`)
  }

  // Test every unconfirmed/unsupported native archive failure mode on a newly created Codex session.
  const failureScenarios = [
    { name: 'adapter-failure', control: async () => ({ ok: false, error: { code: 'adapter-failure' } }) },
    { name: 'result-unknown', control: async () => ({ ok: false, error: { code: 'result-unknown' } }) },
    { name: 'adapter-unavailable', control: async () => ({ ok: false, error: { code: 'adapter-unavailable' } }) },
    { name: 'unsupported', control: async () => ({ ok: false, error: { code: 'unsupported' } }) },
    { name: 'not-supported', control: async () => ({ ok: false, error: { code: 'not-supported' } }) },
    {
      name: 'method not found throw',
      control: async () => {
        throw Error('method not found: thread/archive')
      },
    },
  ]

  for (const scenario of failureScenarios) {
    const docs = createMemoryDocuments()
    const store = await OrganizationStore.open(docs)
    const guard = new ArchivedMutationTracker()
    const session = makeCodexSession(`new-codex-${scenario.name}`, {
      title: '你好',
      supportedControlActions: ['archive', 'restore'],
    })

    const outcome = await executeArchiveOrRestoreWithFallback({
      platform: { tasks: { control: scenario.control } },
      canTaskControl: true,
      session,
      action: 'archive',
      currentArchived: store.state.archivedSessions,
      persistArchived: makePersistArchived(store),
      guard,
      now: () => '2026-12-10T05:10:00.000Z',
    })

    assert.equal(outcome.action, 'archive', scenario.name)
    assert.equal(outcome.persisted, true, scenario.name)
    assert.equal(outcome.session.state, 'archived', scenario.name)

    const reloaded = await OrganizationStore.open(docs)
    const saved = reloaded.state.archivedSessions[key(session.ref)]
    assert.ok(saved, `${scenario.name}: record must be persisted`)
    assert.equal(saved.status, 'archived', `${scenario.name}: must NOT stay dangling 'archiving'`)
    assert.equal(isLocalArchivedRecord(saved), true, `${scenario.name}: must persist localOnly: true`)

    // Active list hides it & Host catalog returning active keeps it locally archived.
    assert.deepEqual(filterLocallyArchivedSessions([session], reloaded.state.archivedSessions), [])
    const afterCatalog = reconcileArchivedWithCatalog(reloaded.state.archivedSessions, [session])
    assert.equal(isLocalArchivedRecord(afterCatalog[key(session.ref)]), true)

    // Restore later uses local restore without calling native tasks.control.
    let restoreControlCalls = 0
    const restoreOutcome = await executeArchiveOrRestoreWithFallback({
      platform: {
        tasks: {
          control: async () => {
            restoreControlCalls += 1
            return { ok: false, error: { code: 'adapter-failure' } }
          },
        },
      },
      canTaskControl: true,
      session: { ...session, state: 'archived' },
      action: 'restore',
      existingRecord: saved,
      currentArchived: reloaded.state.archivedSessions,
      persistArchived: makePersistArchived(reloaded),
      guard,
    })
    assert.equal(restoreControlCalls, 0)
    assert.equal(restoreOutcome.action, 'restore')
    assert.equal(restoreOutcome.persisted, true)
    assert.equal((await OrganizationStore.open(docs)).state.archivedSessions[key(session.ref)], undefined)
  }

  // Permission denial still fails honestly without silent local archive fallback.
  const docsDenied = createMemoryDocuments()
  const storeDenied = await OrganizationStore.open(docsDenied)
  const deniedSession = makeCodexSession('codex-denied', { supportedControlActions: ['archive'] })
  await assert.rejects(
    executeArchiveOrRestoreWithFallback({
      platform: { tasks: { control: async () => ({ ok: false, error: { code: 'permission-denied' } }) } },
      canTaskControl: true,
      session: deniedSession,
      action: 'archive',
      currentArchived: storeDenied.state.archivedSessions,
      persistArchived: makePersistArchived(storeDenied),
    }),
    /permission-denied/,
  )
  assert.equal((await OrganizationStore.open(docsDenied)).state.archivedSessions[key(deniedSession.ref)], undefined)
})

test('Bug B: useOverviewSessionLifecycle falls back cleanly on adapter-failure, hides session, and clears error state', async () => {
  const runtimeKey = `__cxLifecycleTest_${Math.random().toString(36).slice(2)}`
  globalThis[runtimeKey] = {
    useRef(initial) {
      return { current: initial }
    },
  }
  const fakeReactUrl = `data:text/javascript,${
    encodeURIComponent(
      `const r = globalThis[${
        JSON.stringify(runtimeKey)
      }]; export const useRef = (...a) => r.useRef(...a); export const useState = init => [typeof init === 'function' ? init() : init, () => {}];`,
    )
  }`
  try {
    const src = await readFile(new URL('../src/overview-session-lifecycle.ts', import.meta.url), 'utf8')
    const compiled = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText
      .replaceAll("'cordisx/react'", JSON.stringify(fakeReactUrl))
      .replaceAll('"cordisx/react"', JSON.stringify(fakeReactUrl))
      .replace(
        /from '(\.\/[^']+)\.js'/gu,
        (_m, rel) => `from '${new URL(`../src/${rel.slice(2)}.ts`, import.meta.url).href}'`,
      )
    const { useOverviewSessionLifecycle } = await import(
      `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
    )

    const docs = createMemoryDocuments()
    const store = await OrganizationStore.open(docs)
    const session = makeCodexSession('codex-new-nihao', {
      title: '你好',
      supportedControlActions: ['archive', 'restore'],
    })
    let sessions = [session]
    let searchHits = [session]
    let errorMsg = tZh('adapter-failure')
    let orgState = store.state

    const lifecycle = useOverviewSessionLifecycle({
      t: tZh,
      platform: {
        tasks: {
          control: async () => ({ ok: false, error: { code: 'adapter-failure' } }),
        },
      },
      caps: ['tasks.control', 'tasks.content.read'],
      org: orgState,
      selected: session.ref,
      liveRef: { current: true },
      orgStoreRef: { current: store },
      archiveGuardRef: { current: new ArchivedMutationTracker() },
      setOrg: next => {
        orgState = typeof next === 'function' ? next(orgState) : next
      },
      mutateOrg: () => {},
      work: async fn => {
        await fn()
      },
      setError: next => {
        errorMsg = typeof next === 'function' ? next(errorMsg) : next
      },
      setSessions: next => {
        sessions = typeof next === 'function' ? next(sessions) : next
      },
      setSearchHits: next => {
        searchHits = typeof next === 'function' ? next(searchHits) : next
      },
      setChatSyncSeq: () => {},
      select: () => {},
      setMobileList: () => {},
      navigateTo: () => false,
      persistViewState: () => {},
      activateSession: () => {},
    })

    const outcome = await lifecycle.executeTwoPhaseArchiveOrRestore(session, 'archive')
    assert.equal(outcome.persisted, true)
    assert.equal(outcome.session.state, 'archived')
    assert.equal(sessions.length, 0, 'archived session must be removed from active list immediately')
    assert.equal(searchHits.length, 0, 'archived session must be removed from search hits immediately')
    assert.equal(errorMsg, '', 'error state must be cleared on successful local fallback')
    assert.equal(isLocalArchivedRecord(orgState.archivedSessions[key(session.ref)]), true)
  } finally {
    delete globalThis[runtimeKey]
  }
})
