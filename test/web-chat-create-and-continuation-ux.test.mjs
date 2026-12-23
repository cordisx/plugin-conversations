import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import './source-imports.mjs'

const { createFirstMessage } = await import('../src/create-first-message.ts')
const { Notebook, observe } = await import('../src/session.ts')
const {
  applyOptimisticPendingTurn,
  isOptimisticTurnReconciled,
  reconcileHostTurns,
} = await import('../src/turn-reconciliation.ts')
const {
  mergePaginatedTurns,
  readCachedSessionProjection,
  resetConversationSwrCacheForTests,
  writeCachedSessionProjection,
} = await import('../src/session-cache.ts')
const {
  ACTIVE_TURN_POLL_MS,
  IDLE_POLL_MS,
  INITIAL_READBACK_POLL_MS,
  pollSessionOnce,
  resolveLivePollIntervalMs,
} = await import('../src/live-session-poll.ts')
const {
  CONTINUATION_DISCLOSURE_CONTRACT_V1,
  CONTINUATION_RESULT_CONTRACT_V1,
  reconcileConversationContinuation,
  runConversationContinuation,
} = await import('../src/continuation.ts')
const {
  clearContinuationRecoveryLock,
  formatContinuationDraftPreview,
  resolveContinuationBannerNotice,
} = await import('../src/continuation-banner.tsx')
const { messages } = await import('../src/locales.ts')

const zh = messages(0)
const tZh = key => zh[key] ?? key

function createDocs() {
  const rows = new Map()
  return {
    rows,
    async load(id) {
      return rows.has(id) ? { status: 'loaded', snapshot: structuredClone(rows.get(id)) } : { status: 'missing' }
    },
    async replace({ documentId, expectedRevision, schemaVersion, value }) {
      if ((rows.get(documentId)?.revision ?? 0) !== expectedRevision) return { status: 'conflict' }
      const snapshot = { revision: expectedRevision + 1, schemaVersion, value: structuredClone(value) }
      rows.set(documentId, snapshot)
      return { status: 'accepted', snapshot }
    },
  }
}

test('Defect 1: createFirstMessage hands off initialProjection + turnId and live poll falls back to authorized tasks.read when readIfAuthorized is denied', async () => {
  const docs = createDocs()
  const journal = await Notebook.open(docs, 'creation-v1')
  const ref = { providerId: 'aiden', remoteSessionId: '01a25936-test' }
  const model = { ref: { providerId: 'aiden', modelId: 'Doubao-Seed-2.1-Pro' }, hostId: 'codex-local' }
  const session = { ref, model: model.ref, hostId: model.hostId, cwd: '/workspace', state: 'active' }
  const draft = { text: '请回复：阶段1完成（Codex / Aiden）', note: '' }

  const completedTurn = {
    id: 'raw-turn-0',
    state: 'completed',
    items: [
      { id: 'u1', kind: 'user-message', text: draft.text },
      { id: 'a1', kind: 'assistant-message', text: '阶段1完成（Codex / Aiden）' },
    ],
  }
  let readCount = 0
  const platform = {
    tasks: {
      async create() {
        return { ok: true, value: { status: 'created', session, settingsStatus: 'applied' } }
      },
      async read() {
        readCount += 1
        // 1st read during create -> empty; 2nd read on ChatPane mount -> still empty; 3rd read on live poll -> reply ready!
        return {
          ok: true,
          value: {
            ...session,
            turns: readCount >= 3 ? [completedTurn] : [],
            historySource: 'raw-transcript',
          },
        }
      },
      async readIfAuthorized() {
        return { ok: false, error: { code: 'permission-denied' } }
      },
    },
    turns: {
      async submit() {
        return { ok: true, value: { session: ref, turnId: 'live-turn-1' } }
      },
    },
  }

  const created = await createFirstMessage({
    platform,
    journal,
    model,
    cwd: '/workspace',
    draft,
    live: () => true,
  })
  assert.equal(created.status, 'created')
  assert.equal(created.turnId, 'live-turn-1')
  assert.deepEqual(created.initialProjection?.ref, ref)

  const destBook = await Notebook.open(docs, ref)
  assert.equal(destBook.data.receipt?.state, 'accepted')
  assert.deepEqual(destBook.data.receipt?.previousTurns, [])

  // Mount read still returns empty turns -> optimistic Turn 1 renders immediately (never "暂无消息记录").
  const mountRead = await platform.tasks.read({ session: ref })
  assert.equal(mountRead.ok, true)
  assert.equal(mountRead.value.turns.length, 0)

  const pending = { turnId: created.turnId, draft, baselineTurnCount: 0, createdAt: Date.now() }
  const optimisticView = applyOptimisticPendingTurn(mountRead.value, pending, created.initialProjection)
  assert.equal(optimisticView.turns.length, 1)
  assert.equal(optimisticView.turns[0].state, 'in-progress')
  assert.equal(optimisticView.turns[0].items[0].text, draft.text)

  // Live poll tick: readIfAuthorized is denied, but self-initiated active turn falls back to authorized tasks.read!
  const polled = await pollSessionOnce({
    platform,
    target: ref,
    running: true,
    allowAuthorizedReadFallback: true,
  })
  assert.equal(polled.status, 'read')
  assert.equal(polled.usedFallback, true)
  assert.equal(polled.chat.turns.length, 1)
  assert.equal(polled.chat.turns[0].items[1].text, '阶段1完成（Codex / Aiden）')

  // observe() clears the accepted plain-text receipt even when raw-transcript assigned a different synthetic turn ID.
  await observe(destBook, polled.chat)
  assert.equal(destBook.data.receipt, null)

  // Reconciled display removes optimistic turn seamlessly -> still exactly 1 turn!
  const reconciledView = applyOptimisticPendingTurn(polled.chat, pending, created.initialProjection)
  assert.equal(reconciledView.turns.length, 1)
  assert.equal(reconciledView.turns[0].id, 'raw-turn-0')

  // Idle authorized sessions (allowAuthorizedReadFallback: true) also fall back to tasks.read cleanly
  // so externally driven sessions auto-update without flashing a false permission banner (#223).
  let fallbackCalledOnIdle = false
  const idlePoll = await pollSessionOnce({
    platform: {
      tasks: {
        readIfAuthorized: async () => ({ ok: false, error: { code: 'permission-denied' } }),
        read: async () => {
          fallbackCalledOnIdle = true
          return { ok: true, value: { ...session, turns: [] } }
        },
      },
    },
    target: ref,
    running: false,
    allowAuthorizedReadFallback: true,
  })
  assert.equal(idlePoll.status, 'read')
  assert.equal(idlePoll.usedFallback, true)
  assert.equal(fallbackCalledOnIdle, true)

  // Un-authorized sessions (allowAuthorizedReadFallback: false) NEVER fall back to tasks.read.
  let fallbackCalledWhenDisallowed = false
  const disallowedPoll = await pollSessionOnce({
    platform: {
      tasks: {
        readIfAuthorized: async () => ({ ok: false, error: { code: 'permission-denied' } }),
        read: async () => {
          fallbackCalledWhenDisallowed = true
          return { ok: true, value: { ...session, turns: [] } }
        },
      },
    },
    target: ref,
    running: false,
    allowAuthorizedReadFallback: false,
  })
  assert.equal(disallowedPoll.status, 'unauthorized')
  assert.equal(fallbackCalledWhenDisallowed, false)

  // If tasks.read itself denies permission, fallback immediately signals stopFallback so it never loops.
  const deniedFallback = await pollSessionOnce({
    platform: {
      tasks: {
        readIfAuthorized: async () => ({ ok: false, error: { code: 'permission-denied' } }),
        read: async () => ({ ok: false, error: { code: 'permission-denied' } }),
      },
    },
    target: ref,
    running: true,
    allowAuthorizedReadFallback: true,
  })
  assert.deepEqual(deniedFallback, { status: 'unauthorized', stopFallback: true })

  assert.equal(
    resolveLivePollIntervalMs({ running: true, awaitingInitialTurnReadback: true }),
    INITIAL_READBACK_POLL_MS,
  )
  assert.equal(resolveLivePollIntervalMs({ running: true, awaitingInitialTurnReadback: false }), ACTIVE_TURN_POLL_MS)
  assert.equal(resolveLivePollIntervalMs({ running: false, awaitingInitialTurnReadback: false }), IDLE_POLL_MS)
})

test('Defect 2: optimistic turn reconciliation and Host ghost-turn deduplication eliminate duplicate first user bubble (轮次 2)', () => {
  resetConversationSwrCacheForTests()
  const ref = { providerId: 'aiden', remoteSessionId: '01a25936-dup' }
  const prompt = '请回复：阶段1完成（Codex / Aiden）'
  const baseChat = {
    ref,
    hostId: 'codex-local',
    model: { providerId: 'aiden', modelId: 'Doubao-Seed-2.1-Pro' },
    cwd: '/workspace',
    state: 'active',
    hasOlderTurns: false,
  }

  // Case 1: Host returns Turn 1 (user + assistant) followed by a ghost Turn 2 (duplicate user-only, no reply).
  const ghostTurns = [
    {
      id: 'turn-1',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: prompt },
        { id: 'a1', kind: 'assistant-message', text: '阶段1完成（Codex / Aiden）' },
      ],
    },
    {
      id: 'turn-2-ghost',
      state: 'completed',
      items: [{ id: 'u2', kind: 'user-message', text: `  ${prompt}\r\n` }],
    },
  ]
  const cleaned = reconcileHostTurns(ghostTurns)
  assert.equal(cleaned.length, 1)
  assert.equal(cleaned[0].id, 'turn-1')

  // Case 2: SWR cache read & mergePaginatedTurns also sanitize ghost duplicates cleanly on reopen.
  writeCachedSessionProjection('codex-local', { ...baseChat, turns: ghostTurns })
  const cached = readCachedSessionProjection('codex-local', ref)
  assert.equal(cached?.turns.length, 1)
  assert.equal(cached?.turns[0].id, 'turn-1')
  assert.equal(mergePaginatedTurns([], ghostTurns).length, 1)

  // Case 3: Optimistic pending turn reconciles by turnId, inputId, operationId, or (normalizedPromptText + recency).
  const realTurn = cleaned[0]
  assert.equal(
    isOptimisticTurnReconciled([realTurn], {
      turnId: 'turn-1',
      draft: { text: 'other', note: '' },
      baselineTurnCount: 0,
    }),
    true,
  )
  assert.equal(
    isOptimisticTurnReconciled(
      [{
        id: 'turn-x',
        state: 'in-progress',
        items: [{
          id: 'ux',
          kind: 'user-message',
          text: 'different',
          inputAssociation: {
            contract: 'cordisx.platform-history-input-association/v1',
            schemaVersion: 1,
            inputId: 'inp-42',
          },
        }],
      }],
      { inputId: 'inp-42', draft: { text: prompt, note: '' }, baselineTurnCount: 0 },
    ),
    true,
  )
  assert.equal(
    isOptimisticTurnReconciled(
      [{ ...realTurn, id: 'different-host-id', createdAt: new Date(1_700_000_005_000).toISOString() }],
      {
        turnId: 'optimistic-id',
        draft: { text: prompt, note: '' },
        baselineTurnCount: 0,
        createdAt: 1_700_000_000_000,
      },
    ),
    true,
  )
  const displayed = applyOptimisticPendingTurn(
    { ...baseChat, turns: [{ ...realTurn, id: 'different-host-id' }] },
    { turnId: 'optimistic-id', draft: { text: prompt, note: '' }, baselineTurnCount: 0 },
  )
  assert.equal(displayed?.turns.length, 1)

  // Case 4: Legitimate second turn with same prompt is NEVER dropped if in-progress, failed, interrupted, or has reply/question.
  for (const state of ['in-progress', 'failed', 'interrupted']) {
    const repeated = reconcileHostTurns([
      realTurn,
      { id: `turn-${state}`, state, items: [{ id: 'u2', kind: 'user-message', text: prompt }] },
    ])
    assert.equal(repeated.length, 2, `must preserve legitimate ${state} repeated prompt`)
  }
  const withQuestion = reconcileHostTurns(
    [
      realTurn,
      { id: 'turn-q', state: 'completed', items: [{ id: 'u2', kind: 'user-message', text: prompt }] },
    ],
    [{ turnId: 'turn-q', requestKey: 'q1' }],
  )
  assert.equal(withQuestion.length, 2)
  const withReply = reconcileHostTurns([
    realTurn,
    {
      id: 'turn-2-real',
      state: 'completed',
      items: [
        { id: 'u2', kind: 'user-message', text: prompt },
        { id: 'a2', kind: 'assistant-message', text: '第二次回复' },
      ],
    },
  ])
  assert.equal(withReply.length, 2)
})

test('Defect 3: dismissed/failed continuation modal never permanently locks sending and exposes clear non-blocking recovery', async () => {
  const docs = createDocs()
  const sourceRef = { providerId: 'aiden', remoteSessionId: 'src-flow-b' }
  const targetModel = {
    ref: { providerId: 'fm-bytedance-ark', modelId: 'azure-gpt-5-6-sol' },
    hostId: 'codex-local',
    label: 'azure-gpt-5-6-sol',
  }
  const runtimeTargets = [
    {
      runtimeId: 'codex',
      runtimeLabel: 'Codex',
      serviceId: 'aiden',
      serviceLabel: 'Aiden',
      model: { ref: { providerId: 'aiden', modelId: 'Doubao-Seed-2.1-Pro' }, hostId: 'codex-local', label: 'Doubao' },
    },
    {
      runtimeId: 'codex',
      runtimeLabel: 'Codex',
      serviceId: 'fm-bytedance-ark',
      serviceLabel: '字节云方舟',
      model: targetModel,
    },
  ]
  const sourceChat = {
    ref: sourceRef,
    hostId: 'codex-local',
    runtimeId: 'codex',
    cwd: '/workspace',
    model: { providerId: 'aiden', modelId: 'Doubao-Seed-2.1-Pro' },
    state: 'active',
    turns: [{ id: 't1', state: 'completed', items: [{ id: 'u1', kind: 'user-message', text: 'hi' }] }],
  }
  const draft = { text: '阶段2测试消息', note: '' }
  const disclosure = {
    contract: CONTINUATION_DISCLOSURE_CONTRACT_V1,
    source: sourceRef,
    target: targetModel.ref,
    destination: {
      runtimeId: 'codex',
      runtimeLabel: 'Codex',
      serviceId: 'fm-bytedance-ark',
      serviceLabel: '字节云方舟',
    },
    logicalConversationId: 'logical-b',
    expectedRevision: 1,
    mode: 'linked',
    historyCategories: ['user-text', 'assistant-text'],
    omitted: [],
    handoff: 'none',
    targetProviderMayReceive: true,
    disclosureDigest: 'b'.repeat(64),
  }

  // 1. Pre-start failure (preview rejected) never writes a continuation lock.
  const book = await Notebook.open(docs, sourceRef)
  await book.saveDraft(draft)
  await assert.rejects(
    runConversationContinuation({
      platform: {
        tasks: {
          continuation: {
            preview: async () => ({ ok: false, error: { code: 'permission-denied' } }),
            start: async () => {
              throw Error('must-not-run')
            },
            reconcile: async () => {
              throw Error('must-not-run')
            },
          },
        },
      },
      documents: docs,
      sourceBook: book,
      sourceChat,
      targetModel,
      runtimeTargets,
      draft,
      live: () => true,
    }),
    /permission-denied/,
  )
  assert.equal(book.data.continuation, undefined)
  assert.deepEqual(book.data.draft, draft)

  // 2. Closed protocol rejected result from consent modal leaves session clean and sendable.
  const rejectedOutcome = await runConversationContinuation({
    platform: {
      tasks: {
        continuation: {
          preview: async () => ({ ok: true, value: disclosure }),
          start: async input => ({
            ok: true,
            value: {
              contract: CONTINUATION_RESULT_CONTRACT_V1,
              state: 'rejected',
              operationId: input.operationId,
              code: 'permission-denied',
            },
          }),
          reconcile: async () => {
            throw Error('unused')
          },
        },
      },
    },
    documents: docs,
    sourceBook: book,
    sourceChat,
    targetModel,
    runtimeTargets,
    draft,
    live: () => true,
  })
  assert.deepEqual(rejectedOutcome, { status: 'rejected', code: 'permission-denied' })
  assert.equal(book.data.continuation, undefined)
  assert.deepEqual(book.data.draft, draft)

  // 3. Top-level permission-denied from modal -> unknown fence -> reconcile still returns unknown ->
  //    one-click clearContinuationRecoveryLock ("清除并继续发送") unlocks sending & preserves draft!
  const modalFailedPlatform = {
    tasks: {
      continuation: {
        preview: async () => ({ ok: true, value: disclosure }),
        start: async () => ({ ok: false, error: { code: 'permission-denied' } }),
        reconcile: async input => ({
          ok: true,
          value: {
            contract: CONTINUATION_RESULT_CONTRACT_V1,
            state: 'unknown',
            operationId: input.operationId,
          },
        }),
      },
    },
  }
  const unknownOutcome = await runConversationContinuation({
    platform: modalFailedPlatform,
    documents: docs,
    sourceBook: book,
    sourceChat,
    targetModel,
    runtimeTargets,
    draft,
    live: () => true,
  })
  assert.equal(unknownOutcome.status, 'unknown')
  assert.equal(book.data.continuation?.phase, 'unknown')
  assert.equal(book.data.continuation?.errorCode, 'permission-denied')
  assert.match(resolveContinuationBannerNotice(book.data.continuation, tZh), /清除并继续发送/)

  const reconciled = await reconcileConversationContinuation({
    platform: modalFailedPlatform,
    documents: docs,
    sourceBook: book,
    runtimeTargets,
    live: () => true,
  })
  assert.equal(reconciled?.status, 'unknown')
  assert.equal(book.data.continuation?.phase, 'unknown')

  let shownError = tZh('continuation.reconcile.unknown')
  await clearContinuationRecoveryLock({
    book,
    operationId: book.data.continuation.operationId,
    onError: msg => {
      shownError = msg
    },
    live: () => true,
  })
  assert.equal(book.data.continuation, undefined)
  assert.equal(shownError, '')
  assert.deepEqual(book.data.draft, draft)

  // File-only continuation draft preview never throws on empty text.
  assert.equal(formatContinuationDraftPreview({ text: '', note: '' }), '')
  assert.equal(formatContinuationDraftPreview({ text: '', note: 'file note' }), 'file note')
})

test('source wiring contract: ChatPane, OverviewPage, and ContinuationBanner wire all 3 UX fixes cleanly', async () => {
  const [chatPaneSrc, overviewSrc, workbenchSrc, lifecycleSrc, bannerSrc] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-split-workbench.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-session-lifecycle.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/continuation-banner.tsx', import.meta.url), 'utf8'),
  ])
  assert.match(chatPaneSrc, /useLiveSessionTurn/)
  assert.match(chatPaneSrc, /chat=\{displayedChat\}/)
  assert.match(`${overviewSrc}\n${lifecycleSrc}`, /buildLiveTurnHandoff/)
  assert.match(`${overviewSrc}\n${workbenchSrc}`, /initialLiveTurn=/)
  assert.match(bannerSrc, /continuation\.clear-and-continue/)
  assert.match(bannerSrc, /continuation\.reconcile\.unknown/)
  assert.match(bannerSrc, /clearContinuationRecoveryLock/)
})
