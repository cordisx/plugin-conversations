import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const {
  CONTINUATION_DISCLOSURE_CONTRACT_V1,
  CONTINUATION_RESULT_CONTRACT_V1,
  reconcileConversationContinuation,
  runConversationContinuation,
} = await import('../src/continuation.ts')
const {
  buildUnifiedSessionTimeline,
  classifyContinuationScope,
  CONTINUATION_EVENTS_CONTRACT_V1,
  mergeContinuationLinks,
  navigateToLinkedContinuationPeer,
  parseHostContinuationEvents,
  persistAppliedContinuationLink,
  resolveSessionContinuationView,
} = await import('../src/continuation-history.ts')
const { conversationRoute, transitionRouteViewState } = await import('../src/conversation-route.ts')
const { Notebook } = await import('../src/session.ts')

const DIGEST = 'b'.repeat(64)
const DRAFT = { text: 'SECRET_USER_DRAFT_BODY', note: 'SECRET_NOTE_CONTENT', noteLabel: '用户批注' }

const CODEX_MODEL = {
  ref: { providerId: 'openai-main', modelId: 'gpt-5' },
  hostId: 'codex-local',
  label: 'GPT-5',
}
const CLAUDE_A_MODEL = {
  ref: { providerId: 'claude-svc-a', modelId: 'claude-sonnet-4' },
  hostId: 'claude-local-a',
  label: 'Claude Sonnet 4',
}
const CLAUDE_B_MODEL = {
  ref: { providerId: 'claude-svc-b', modelId: 'claude-sonnet-4' },
  hostId: 'claude-local-b',
  label: 'Claude Sonnet 4',
}

const RUNTIME_TARGETS = [
  {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'openai-main',
    serviceLabel: 'OpenAI Main',
    model: CODEX_MODEL,
  },
  {
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    serviceId: 'claude-svc-a',
    serviceLabel: 'Anthropic Direct',
    model: CLAUDE_A_MODEL,
  },
  {
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    serviceId: 'claude-svc-b',
    serviceLabel: 'Bedrock Claude',
    model: CLAUDE_B_MODEL,
  },
]

function makeDocuments(overrides = {}) {
  const rows = new Map()
  return {
    rows,
    async load(id) {
      if (overrides.load) return await overrides.load(id, rows)
      return rows.has(id) ? { status: 'loaded', snapshot: structuredClone(rows.get(id)) } : { status: 'missing' }
    },
    async replace(input) {
      if (overrides.replace) return await overrides.replace(input, rows)
      const currentRev = rows.get(input.documentId)?.revision ?? 0
      if (currentRev !== input.expectedRevision) return { status: 'conflict' }
      const snapshot = {
        revision: input.expectedRevision + 1,
        schemaVersion: input.schemaVersion,
        value: structuredClone(input.value),
      }
      rows.set(input.documentId, snapshot)
      return { status: 'accepted', snapshot }
    },
  }
}

function makeContinuationPlatform({
  sourceRef,
  destChat,
  destTarget,
  targetModel,
  startOverride,
  reconcileOverride,
  readOverride,
  submitOverride,
}) {
  const calls = { preview: [], start: [], reconcile: [], read: [], submit: [] }
  const disclosure = {
    contract: CONTINUATION_DISCLOSURE_CONTRACT_V1,
    source: sourceRef,
    target: targetModel.ref,
    destination: {
      runtimeId: destTarget.runtimeId,
      runtimeLabel: destTarget.runtimeLabel,
      serviceId: destTarget.serviceId,
      serviceLabel: destTarget.serviceLabel,
    },
    logicalConversationId: `logical-${destChat.ref.remoteSessionId}`,
    expectedRevision: 1,
    mode: 'linked',
    historyCategories: ['user-text', 'assistant-text'],
    omitted: ['attachment'],
    handoff: 'none',
    targetProviderMayReceive: true,
    disclosureDigest: DIGEST,
  }
  const platform = {
    status: () => ({
      mode: 'read-write',
      supportedCapabilities: ['tasks.catalog.read', 'tasks.content.read', 'turns.submit'],
    }),
    tasks: {
      continuation: {
        async preview(input) {
          calls.preview.push(input)
          return { ok: true, value: disclosure }
        },
        async start(input) {
          calls.start.push(input)
          return startOverride
            ? await startOverride(input)
            : {
              ok: true,
              value: {
                contract: CONTINUATION_RESULT_CONTRACT_V1,
                state: 'applied',
                operationId: input.operationId,
                destination: destChat.ref,
              },
            }
        },
        async reconcile(input) {
          calls.reconcile.push(input)
          return reconcileOverride
            ? await reconcileOverride(input)
            : {
              ok: true,
              value: {
                contract: CONTINUATION_RESULT_CONTRACT_V1,
                state: 'applied',
                operationId: input.operationId,
                destination: destChat.ref,
              },
            }
        },
      },
      async read(input) {
        calls.read.push(input)
        return readOverride ? await readOverride(input) : { ok: true, value: destChat }
      },
    },
    turns: {
      async submit(input) {
        calls.submit.push(input)
        return submitOverride
          ? await submitOverride(input)
          : { ok: true, value: { session: destChat.ref, turnId: 'turn-dest-1' } }
      },
    },
  }
  return { platform, calls }
}

test('parseHostContinuationEvents validates cordisx.platform-continuation-events/v1 strictly, deduplicates by operationId, and rejects unknown contracts', () => {
  const selfRef = { providerId: 'openai-main', remoteSessionId: 'same-id' }
  const peerRef = { providerId: 'claude-svc-a', remoteSessionId: 'same-id' }

  const valid = parseHostContinuationEvents({
    ref: selfRef,
    continuationEvents: {
      contract: CONTINUATION_EVENTS_CONTRACT_V1,
      schemaVersion: 1,
      truncated: true,
      events: [
        {
          operationId: 'op-1',
          occurredAt: '2026-12-06T00:01:00.000Z',
          direction: 'outgoing',
          mode: 'linked',
          peer: peerRef,
          targetModel: CLAUDE_A_MODEL.ref,
        },
        // Duplicate operationId is deduplicated idempotently.
        {
          operationId: 'op-1',
          occurredAt: '2026-12-06T00:01:00.000Z',
          direction: 'outgoing',
          mode: 'linked',
          peer: peerRef,
        },
        // Optional peer & targetModel may be omitted; fork mode is distinct.
        {
          operationId: 'op-2',
          occurredAt: '2026-12-06T00:02:00Z',
          direction: 'incoming',
          mode: 'fork',
        },
      ],
    },
  })
  assert.equal(valid?.truncated, true)
  assert.equal(valid?.events.length, 2)
  assert.equal(valid?.events[0]?.operationId, 'op-1')
  assert.equal(valid?.events[1]?.mode, 'fork')
  assert.equal(valid?.events[1]?.peer, undefined)

  // Unknown contract, wrong version, invalid timestamp, self-peer, extra field, or >64 events fail closed.
  assert.equal(
    parseHostContinuationEvents({
      ref: selfRef,
      continuationEvents: {
        contract: 'cordisx.platform-continuation-events/v2',
        schemaVersion: 1,
        events: [],
        truncated: false,
      },
    }),
    undefined,
  )
  assert.equal(
    parseHostContinuationEvents({
      ref: selfRef,
      continuationEvents: { contract: CONTINUATION_EVENTS_CONTRACT_V1, schemaVersion: 2, events: [], truncated: false },
    }),
    undefined,
  )
  assert.equal(
    parseHostContinuationEvents({
      ref: selfRef,
      continuationEvents: {
        contract: CONTINUATION_EVENTS_CONTRACT_V1,
        schemaVersion: 1,
        truncated: false,
        events: [{ operationId: 'bad-time', occurredAt: 'yesterday', direction: 'outgoing', mode: 'linked' }],
      },
    }),
    undefined,
  )
  assert.equal(
    parseHostContinuationEvents({
      ref: selfRef,
      continuationEvents: {
        contract: CONTINUATION_EVENTS_CONTRACT_V1,
        schemaVersion: 1,
        truncated: false,
        events: [{
          operationId: 'self-loop',
          occurredAt: '2026-12-06T00:01:00Z',
          direction: 'outgoing',
          mode: 'linked',
          peer: selfRef,
        }],
      },
    }),
    undefined,
  )
  assert.equal(
    parseHostContinuationEvents({
      ref: selfRef,
      continuationEvents: {
        contract: CONTINUATION_EVENTS_CONTRACT_V1,
        schemaVersion: 1,
        truncated: false,
        events: Array.from({ length: 65 }, (_, i) => ({
          operationId: `op-${i}`,
          occurredAt: '2026-12-06T00:01:00Z',
          direction: 'outgoing',
          mode: 'linked',
        })),
      },
    }),
    undefined,
  )
})

test('Host continuationEvents takes precedence over Notebook, classifies confirmed cross-runtime vs service switches, honors omitted peer & truncation, and supports single/zero-turn timelines', async () => {
  const codexRef = { providerId: 'openai-main', remoteSessionId: 'shared-id' }
  const claudeARef = { providerId: 'claude-svc-a', remoteSessionId: 'shared-id' }
  const claudeBRef = { providerId: 'claude-svc-b', remoteSessionId: 'shared-id' }
  const hiddenPeerRef = { providerId: 'claude-svc-b', remoteSessionId: 'revoked-session' }

  const catalogSessions = [
    { ref: codexRef, hostId: 'codex-local', model: CODEX_MODEL.ref, cwd: '/w', state: 'active' },
    { ref: claudeARef, hostId: 'claude-local-a', model: CLAUDE_A_MODEL.ref, cwd: '/w', state: 'active' },
    { ref: claudeBRef, hostId: 'claude-local-b', model: CLAUDE_B_MODEL.ref, cwd: '/w', state: 'active' },
  ]

  // Old Notebook has a cached peer for 'op-hidden', which Host now OMITS -> MUST NOT restore peer link!
  const docs = makeDocuments()
  const codexBook = await Notebook.open(docs, codexRef)
  await codexBook.change(d => {
    d.continuationLinks = [
      {
        operationId: 'op-hidden',
        mode: 'linked',
        scope: 'cross-runtime',
        source: {
          ref: codexRef,
          runtimeId: 'codex',
          runtimeLabel: 'Codex',
          serviceId: 'openai-main',
          serviceLabel: 'OpenAI Main',
          modelId: 'gpt-5',
        },
        destination: {
          ref: hiddenPeerRef,
          runtimeId: 'claude-code',
          runtimeLabel: 'Claude Code',
          serviceId: 'claude-svc-b',
          serviceLabel: 'Bedrock Claude',
          modelId: 'claude-sonnet-4',
        },
        historyCategories: ['user-text', 'assistant-text'],
      },
    ]
  })

  // 1. Single-turn Codex chat with Host projection (1 cross-runtime outgoing + 1 peer-omitted event, truncated=true).
  const codexChat = {
    ref: codexRef,
    hostId: 'codex-local',
    runtimeId: 'codex',
    cwd: '/w',
    model: CODEX_MODEL.ref,
    state: 'active',
    turns: [{ id: 't1', state: 'completed', items: [{ id: 'u1', kind: 'user-message', text: 'only turn' }] }],
    continuationEvents: {
      contract: CONTINUATION_EVENTS_CONTRACT_V1,
      schemaVersion: 1,
      truncated: true,
      events: [
        {
          operationId: 'op-cross',
          occurredAt: '2026-12-06T00:05:00Z',
          direction: 'outgoing',
          mode: 'linked',
          peer: claudeARef,
          targetModel: CLAUDE_A_MODEL.ref,
        },
        {
          operationId: 'op-hidden',
          occurredAt: '2026-12-06T00:06:00Z',
          direction: 'outgoing',
          mode: 'linked',
          // peer omitted by Host due to scope/permission; targetModel is controlled metadata only.
          targetModel: CLAUDE_B_MODEL.ref,
        },
      ],
    },
  }

  const codexView = resolveSessionContinuationView({
    chat: codexChat,
    book: codexBook,
    catalogSessions,
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.equal(codexView.sourceKind, 'host')
  assert.equal(codexView.truncated, true)
  assert.equal(codexView.trailing.length, 2)
  // First event: confirmed Codex -> Claude Code cross-runtime switch without backfilling source model.
  assert.equal(codexView.trailing[0].scope, 'cross-runtime')
  assert.equal(codexView.trailing[0].peerVisible, true)
  assert.deepEqual(codexView.trailing[0].peerRef, claudeARef)
  assert.equal(codexView.trailing[0].sourceEndpoint?.modelId, undefined)
  assert.equal(codexView.trailing[0].destinationEndpoint?.runtimeLabel, 'Claude Code')
  assert.equal(codexView.trailing[0].destinationEndpoint?.serviceLabel, 'Anthropic Direct')
  assert.equal(codexView.trailing[0].occurredAt, '2026-12-06T00:05:00Z')
  // Second event: Host omitted peer -> NEVER restored from old Notebook, targetModel preserved as controlled display only,
  // and hidden peer identity/runtime/classification are NOT guessed from targetModel!
  assert.equal(codexView.trailing[1].peerVisible, false)
  assert.equal(codexView.trailing[1].peerRef, undefined)
  assert.equal(codexView.trailing[1].peerDisplay, undefined)
  assert.equal(codexView.trailing[1].destinationEndpoint, undefined)
  assert.deepEqual(codexView.trailing[1].targetModel, CLAUDE_B_MODEL.ref)
  assert.equal(codexView.trailing[1].scope, 'general')

  // Unknown-version or corrupt Host continuationEvents MUST fail closed without falling back to old Notebook records!
  const unknownVersionView = resolveSessionContinuationView({
    chat: {
      ...codexChat,
      continuationEvents: {
        contract: 'cordisx.platform-continuation-events/v2',
        schemaVersion: 2,
        events: [],
        truncated: false,
      },
    },
    book: codexBook,
    catalogSessions,
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.deepEqual(unknownVersionView, { sourceKind: 'none', truncated: false, leading: [], trailing: [], all: [] })

  // Single-turn timeline includes turn + independent trailing continuation entries (no arbitrary anchoring).
  const codexTimeline = buildUnifiedSessionTimeline(codexChat, codexView)
  assert.deepEqual(
    codexTimeline.map(e => `${e.kind}:${e.entryId}`),
    [
      'turn:t1',
      'continuation:continuation:outgoing:op-cross',
      'continuation:continuation:outgoing:op-hidden',
    ],
  )

  // 2. Zero-turn Claude Service B destination receiving same-runtime service switch from Claude Service A.
  const claudeBZeroChat = {
    ref: claudeBRef,
    hostId: 'claude-local-b',
    runtimeId: 'claude-code',
    cwd: '/w',
    model: CLAUDE_B_MODEL.ref,
    state: 'active',
    turns: [],
    continuationEvents: {
      contract: CONTINUATION_EVENTS_CONTRACT_V1,
      schemaVersion: 1,
      truncated: false,
      events: [
        {
          operationId: 'op-service-switch',
          occurredAt: '2026-12-06T00:08:00Z',
          direction: 'incoming',
          mode: 'linked',
          peer: claudeARef,
          targetModel: CLAUDE_B_MODEL.ref,
        },
      ],
    },
  }
  const claudeBView = resolveSessionContinuationView({
    chat: claudeBZeroChat,
    book: undefined,
    catalogSessions,
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.equal(claudeBView.leading.length, 1)
  assert.equal(claudeBView.leading[0].scope, 'same-runtime-service')
  assert.equal(claudeBView.leading[0].sourceEndpoint?.serviceLabel, 'Anthropic Direct')
  assert.equal(claudeBView.leading[0].destinationEndpoint?.serviceLabel, 'Bedrock Claude')
  assert.deepEqual(claudeBView.leading[0].peerRef, claudeARef)
  const zeroTimeline = buildUnifiedSessionTimeline(claudeBZeroChat, claudeBView)
  assert.deepEqual(
    zeroTimeline.map(e => `${e.kind}:${e.entryId}`),
    ['continuation:continuation:incoming:op-service-switch'],
  )

  assert.equal(
    classifyContinuationScope(
      { runtimeId: 'claude-code', serviceId: 'claude-svc-a', modelId: 'sonnet' },
      { runtimeId: 'claude-code', serviceId: 'claude-svc-a', modelId: 'opus' },
    ),
    'same-runtime-model',
  )
})

test('legacy Host fallback persists applied links idempotently without body/timestamps, isolates same-named providers, gates visibility on catalog, and rejects non-applied states', async () => {
  const docs = makeDocuments()
  const codexRef = { providerId: 'openai-main', remoteSessionId: 'dup-name' }
  const claudeARef = { providerId: 'claude-svc-a', remoteSessionId: 'dup-name' }
  const codexChat = {
    ref: codexRef,
    hostId: 'codex-local',
    runtimeId: 'codex',
    cwd: '/workspace/app',
    model: CODEX_MODEL.ref,
    state: 'active',
    turns: [{ id: 't1', state: 'completed', items: [{ id: 'u1', kind: 'user-message', text: 'hello' }] }],
  }
  const claudeAChat = {
    ref: claudeARef,
    hostId: 'claude-local-a',
    runtimeId: 'claude-code',
    cwd: '/workspace/app',
    model: CLAUDE_A_MODEL.ref,
    state: 'active',
    turns: [],
  }

  // 1. Cancelled, rejected, and unknown continuations NEVER record a completed link.
  const bookCancel = await Notebook.open(docs, { providerId: 'openai-main', remoteSessionId: 'cancel-src' })
  const cancelPlat = makeContinuationPlatform({
    sourceRef: { providerId: 'openai-main', remoteSessionId: 'cancel-src' },
    destChat: claudeAChat,
    destTarget: RUNTIME_TARGETS[1],
    targetModel: CLAUDE_A_MODEL,
  })
  assert.deepEqual(
    await runConversationContinuation({
      platform: cancelPlat.platform,
      documents: docs,
      sourceBook: bookCancel,
      sourceChat: { ...codexChat, ref: { providerId: 'openai-main', remoteSessionId: 'cancel-src' } },
      targetModel: CLAUDE_A_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => false,
    }),
    { status: 'cancelled' },
  )
  assert.equal(bookCancel.data.continuationLinks, undefined)

  const bookUnk = await Notebook.open(docs, codexRef)
  await bookUnk.saveDraft(DRAFT)
  const unkPlat = makeContinuationPlatform({
    sourceRef: codexRef,
    destChat: claudeAChat,
    destTarget: RUNTIME_TARGETS[1],
    targetModel: CLAUDE_A_MODEL,
    startOverride: async () => ({ ok: false, error: { code: 'timeout' } }),
  })
  assert.equal(
    (await runConversationContinuation({
      platform: unkPlat.platform,
      documents: docs,
      sourceBook: bookUnk,
      sourceChat: codexChat,
      targetModel: CLAUDE_A_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => true,
    })).status,
    'unknown',
  )
  assert.equal(bookUnk.data.continuationLinks, undefined)

  // 2. Read-only reconcile returning verified `applied` saves idempotent link on both Notebooks without retrying start().
  assert.equal(
    (await reconcileConversationContinuation({
      platform: unkPlat.platform,
      documents: docs,
      sourceBook: bookUnk,
      runtimeTargets: RUNTIME_TARGETS,
      live: () => true,
    }))?.status,
    'destination-ready',
  )
  assert.equal(unkPlat.calls.start.length, 1)
  assert.equal(bookUnk.data.continuationLinks?.length, 1)
  const destBook = await Notebook.open(docs, claudeARef)
  assert.equal(destBook.data.continuationLinks?.length, 1)

  // Idempotent dedupe on same operationId + zero body/timestamp leakage.
  const link = bookUnk.data.continuationLinks[0]
  assert.equal(mergeContinuationLinks([link], [link]).length, 1)
  const serializedLink = JSON.stringify(link)
  assert.equal(serializedLink.includes('SECRET_USER_DRAFT_BODY'), false)
  assert.equal(serializedLink.includes('SECRET_NOTE_CONTENT'), false)
  assert.equal(serializedLink.includes('occurredAt'), false)

  // 3. Legacy Host fallback gates peer visibility strictly on current authorized catalogSessions!
  const withCatalog = resolveSessionContinuationView({
    chat: codexChat,
    book: bookUnk,
    catalogSessions: [
      { ref: codexRef, hostId: 'codex-local', model: CODEX_MODEL.ref, cwd: '/workspace/app', state: 'active' },
      { ref: claudeARef, hostId: 'claude-local-a', model: CLAUDE_A_MODEL.ref, cwd: '/workspace/app', state: 'active' },
    ],
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.equal(withCatalog.sourceKind, 'local-fallback')
  assert.equal(withCatalog.trailing[0].peerVisible, true)
  assert.deepEqual(withCatalog.trailing[0].peerRef, claudeARef)

  // If peer is absent from current authorized catalog (or only a different provider shares 'dup-name'),
  // hide expired peer identity, labels, AND classification (not just ref/button)!
  const withoutPeerInCatalog = resolveSessionContinuationView({
    chat: codexChat,
    book: bookUnk,
    catalogSessions: [
      { ref: codexRef, hostId: 'codex-local', model: CODEX_MODEL.ref, cwd: '/workspace/app', state: 'active' },
      {
        ref: { providerId: 'different-provider', remoteSessionId: 'dup-name' },
        hostId: 'other',
        model: CLAUDE_B_MODEL.ref,
        cwd: '/workspace/app',
        state: 'active',
      },
    ],
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.equal(withoutPeerInCatalog.trailing[0].peerVisible, false)
  assert.equal(withoutPeerInCatalog.trailing[0].peerRef, undefined)
  assert.equal(withoutPeerInCatalog.trailing[0].peerDisplay, undefined)
  assert.equal(withoutPeerInCatalog.trailing[0].destinationEndpoint, undefined)
  assert.equal(withoutPeerInCatalog.trailing[0].scope, 'general')

  // 4. One-sided Notebook write failure never throws or re-runs continuation.
  const conflictDocs = makeDocuments({
    replace: async () => ({ status: 'conflict' }),
  })
  const failingDestBook = await Notebook.open(conflictDocs, claudeARef)
  const partialSave = await persistAppliedContinuationLink({
    sourceBook: bookUnk,
    destBook: failingDestBook,
    link,
  })
  assert.equal(partialSave.sourceSaved, true)
  assert.equal(partialSave.destinationSaved, false)
})

test('navigateToLinkedContinuationPeer uses registered Host route directly without extra pre-flight tasks.read, supports Back, and reports missing permission or route rejection', async () => {
  const srcRef = { providerId: 'openai-main', remoteSessionId: 'same-name' }
  const dstRef = { providerId: 'claude-svc-a', remoteSessionId: 'same-name' }

  const navStack = []
  let preflightReadCalls = 0
  const route = conversationRoute({
    routeDefinitionId: 'web-chat-session',
    outlet: 'manager.content',
    params: { providerId: srcRef.providerId, sessionId: srcRef.remoteSessionId },
    navigation: {
      async navigate(ref) {
        navStack.push(ref)
        return { status: 'accepted' }
      },
    },
  })
  assert.ok(route)

  const platformWithReadSpy = {
    status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.content.read'] }),
    tasks: {
      read: async () => {
        preflightReadCalls += 1
        throw Error('must-not-double-read-before-navigation')
      },
    },
  }

  // 1. Source -> destination navigates via registered Host route with ZERO pre-flight tasks.read.
  const toDest = await navigateToLinkedContinuationPeer({
    platform: platformWithReadSpy,
    peerRef: dstRef,
    onNavigate: async ref => {
      const res = await route.navigate({ kind: 'session', ref })
      if (res?.status !== 'accepted') throw Error('navigation-failed')
    },
  })
  assert.deepEqual(toDest, { ok: true })
  assert.equal(preflightReadCalls, 0)
  assert.deepEqual(navStack[0], {
    id: 'web-chat-session',
    params: { providerId: dstRef.providerId, sessionId: dstRef.remoteSessionId },
  })

  // Browser Back returns to source cleanly without corrupting selection.
  const destState = transitionRouteViewState(
    { selected: srcRef, creating: false, mobileList: false },
    { kind: 'session', ref: dstRef },
  )
  assert.deepEqual(destState.selected, dstRef)
  const backState = transitionRouteViewState(destState, { kind: 'session', ref: srcRef })
  assert.deepEqual(backState.selected, srcRef)

  // Destination -> source also works via registered Host route.
  const toSrc = await navigateToLinkedContinuationPeer({
    platform: platformWithReadSpy,
    peerRef: srcRef,
    onNavigate: async ref => {
      await route.navigate({ kind: 'session', ref })
    },
  })
  assert.deepEqual(toSrc, { ok: true })
  assert.equal(preflightReadCalls, 0)
  assert.deepEqual(navStack[1], {
    id: 'web-chat-session',
    params: { providerId: srcRef.providerId, sessionId: srcRef.remoteSessionId },
  })

  // 2. Missing tasks.content.read capability fails honestly without navigating.
  let navCalls = 0
  const noPerm = await navigateToLinkedContinuationPeer({
    platform: { status: () => ({ mode: 'read-only', supportedCapabilities: ['tasks.catalog.read'] }) },
    peerRef: dstRef,
    onNavigate: () => {
      navCalls += 1
    },
  })
  assert.deepEqual(noPerm, { ok: false, reason: 'permission-denied', code: 'permission-denied' })
  assert.equal(navCalls, 0)

  // 3. Host route rejection reports navigation-failed honestly while preserving the event card.
  const navRejected = await navigateToLinkedContinuationPeer({
    platform: platformWithReadSpy,
    peerRef: dstRef,
    onNavigate: async () => {
      throw Error('route-rejected')
    },
  })
  assert.deepEqual(navRejected, { ok: false, reason: 'navigation-failed', code: 'route-rejected' })
})
