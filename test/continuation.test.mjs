import assert from 'node:assert/strict'
import { test } from 'node:test'
import './source-imports.mjs'

const { Notebook } = await import('../src/session.ts')
const {
  CONTINUATION_DISCLOSURE_CONTRACT_V1,
  CONTINUATION_RESULT_CONTRACT_V1,
  reconcileConversationContinuation,
  releaseContinuationRecord,
  runConversationContinuation,
} = await import('../src/continuation.ts')

const DIGEST = 'a'.repeat(64)
const SOURCE_REF = { providerId: 'openai', remoteSessionId: 'src-1' }
const DEST_REF = { providerId: 'anthropic', remoteSessionId: 'dst-1' }
const TARGET_MODEL = {
  ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
  hostId: 'host-local-claude',
  label: 'Claude Sonnet 4',
}
const SOURCE_CHAT = {
  ref: SOURCE_REF,
  hostId: 'host-local-codex',
  runtimeId: 'codex',
  cwd: '/Users/alice/workspace',
  model: { providerId: 'openai', modelId: 'gpt-5' },
  state: 'active',
  turns: [{ id: 't1', state: 'completed', items: [{ id: 'i1', kind: 'user-message', text: 'prior' }] }],
}
const DEST_CHAT = {
  ref: DEST_REF,
  hostId: 'host-local-claude',
  runtimeId: 'claude-code',
  cwd: '/Users/alice/workspace',
  model: TARGET_MODEL.ref,
  state: 'active',
  turns: [],
}
const RUNTIME_TARGETS = [
  {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'openai',
    serviceLabel: 'OpenAI',
    model: { ref: { providerId: 'openai', modelId: 'gpt-5' }, hostId: 'host-local-codex', label: 'GPT-5' },
  },
  {
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    serviceId: 'anthropic',
    serviceLabel: 'Anthropic',
    model: TARGET_MODEL,
  },
]
const VALID_DISCLOSURE = {
  contract: CONTINUATION_DISCLOSURE_CONTRACT_V1,
  source: SOURCE_REF,
  target: TARGET_MODEL.ref,
  destination: {
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    serviceId: 'anthropic',
    serviceLabel: 'Anthropic',
  },
  logicalConversationId: 'logical-1',
  expectedRevision: 3,
  mode: 'linked',
  historyCategories: ['user-text', 'assistant-text', 'tool'],
  omitted: ['attachment', 'raw-reasoning'],
  handoff: 'none',
  targetProviderMayReceive: true,
  disclosureDigest: DIGEST,
}
const DRAFT = { text: 'follow up question', note: 'important note', noteLabel: '用户批注' }

function createDocuments() {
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

function createPlatform(overrides = {}) {
  const calls = { preview: [], start: [], reconcile: [], read: [], create: [], submit: [] }
  const continuation = overrides.omitContinuation
    ? undefined
    : {
      async preview(input) {
        calls.preview.push(input)
        return overrides.preview ? await overrides.preview(input) : { ok: true, value: VALID_DISCLOSURE }
      },
      async start(input) {
        calls.start.push(input)
        return overrides.start
          ? await overrides.start(input)
          : {
            ok: true,
            value: {
              contract: CONTINUATION_RESULT_CONTRACT_V1,
              state: 'applied',
              operationId: input.operationId,
              destination: DEST_REF,
            },
          }
      },
      async reconcile(input) {
        calls.reconcile.push(input)
        return overrides.reconcile
          ? await overrides.reconcile(input)
          : {
            ok: true,
            value: {
              contract: CONTINUATION_RESULT_CONTRACT_V1,
              state: 'applied',
              operationId: input.operationId,
              destination: DEST_REF,
            },
          }
      },
    }
  const platform = {
    tasks: {
      ...(continuation ? { continuation } : {}),
      async read(input) {
        calls.read.push(input)
        return overrides.read ? await overrides.read(input) : { ok: true, value: DEST_CHAT }
      },
      async create(input) {
        calls.create.push(input)
        return { ok: false, error: { code: 'unexpected-create' } }
      },
    },
    turns: {
      async submit(input) {
        calls.submit.push(input)
        return overrides.submit
          ? await overrides.submit(input)
          : { ok: true, value: { session: DEST_REF, turnId: 'turn-dest-1' } }
      },
    },
  }
  return { platform, calls }
}

test('older Host without tasks.continuation fails closed, preserves source draft, and never creates a copied task', async () => {
  const docs = createDocuments()
  const sourceBook = await Notebook.open(docs, SOURCE_REF)
  await sourceBook.saveDraft(DRAFT)
  const { platform, calls } = createPlatform({ omitContinuation: true })

  await assert.rejects(
    runConversationContinuation({
      platform,
      documents: docs,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => true,
    }),
    /target\.continuation-unavailable/,
  )
  assert.deepEqual(sourceBook.data.draft, DRAFT)
  assert.equal(sourceBook.data.continuation, undefined)
  assert.equal(calls.create.length, 0)
  assert.equal(calls.submit.length, 0)
})

test('exact happy path previews, persists operationId before start, requests only user/assistant text, verifies destination, and sends once', async () => {
  const docs = createDocuments()
  const sourceBook = await Notebook.open(docs, SOURCE_REF)
  await sourceBook.saveDraft(DRAFT)
  let persistedBeforeStart
  const { platform, calls } = createPlatform({
    async start(input) {
      const stored = docs.rows.get(sourceBook.id)?.value
      persistedBeforeStart = structuredClone(stored?.continuation)
      return {
        ok: true,
        value: {
          contract: CONTINUATION_RESULT_CONTRACT_V1,
          state: 'applied',
          operationId: input.operationId,
          destination: DEST_REF,
        },
      }
    },
  })

  const outcome = await runConversationContinuation({
    platform,
    documents: docs,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: DRAFT,
    live: () => true,
  })

  assert.equal(outcome.status, 'sent')
  assert.deepEqual(outcome.destination.ref, DEST_REF)
  assert.equal(calls.preview.length, 1)
  assert.equal(calls.start.length, 1)
  assert.deepEqual(calls.start[0].historyCategories, ['user-text', 'assistant-text'])
  assert.equal(calls.start[0].disclosureDigest, DIGEST)
  assert.equal(persistedBeforeStart.operationId, calls.start[0].operationId)
  assert.equal(persistedBeforeStart.phase, 'starting')
  assert.equal(persistedBeforeStart.draftOwner, 'source')
  assert.equal(calls.create.length, 0)
  assert.equal(calls.submit.length, 1)
  assert.deepEqual(calls.submit[0].session, DEST_REF)
  assert.match(calls.submit[0].message, /follow up question[\s\S]*important note/)
  assert.doesNotMatch(calls.submit[0].message, /前一会话|prior/)

  // Source draft & continuation cleared after confirmed transfer + send; destination holds accepted receipt.
  assert.deepEqual(sourceBook.data.draft, { text: '', note: '' })
  assert.equal(sourceBook.data.continuation, undefined)
  const destBook = await Notebook.open(docs, DEST_REF)
  assert.equal(destBook.data.receipt?.state, 'accepted')
  assert.equal(destBook.data.receipt?.turn, 'turn-dest-1')
  assert.deepEqual(destBook.data.draft, { text: '', note: '' })
})

test('rejects busy source, requested effort, missing runtime evidence, and mismatched disclosures before start', async () => {
  const docs = createDocuments()
  const sourceBook = await Notebook.open(docs, SOURCE_REF)
  await sourceBook.saveDraft(DRAFT)
  const { platform, calls } = createPlatform()

  // Busy active turn
  await assert.rejects(
    runConversationContinuation({
      platform,
      documents: docs,
      sourceBook,
      sourceChat: { ...SOURCE_CHAT, turns: [{ id: 't1', state: 'in-progress', items: [] }] },
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => true,
    }),
    /target\.busy/,
  )

  // Unconfirmed reasoning effort
  await assert.rejects(
    runConversationContinuation({
      platform,
      documents: docs,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      requestedEffort: 'high',
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.effort-unsupported/,
  )

  // Missing runtime catalog target evidence
  await assert.rejects(
    runConversationContinuation({
      platform,
      documents: docs,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: [],
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.target-evidence-missing/,
  )

  // Disclosure runtime mismatch
  const wrongRuntime = createPlatform({
    preview: async () => ({
      ok: true,
      value: {
        ...VALID_DISCLOSURE,
        destination: { ...VALID_DISCLOSURE.destination, runtimeId: 'dsh' },
      },
    }),
  })
  await assert.rejects(
    runConversationContinuation({
      platform: wrongRuntime.platform,
      documents: docs,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.disclosure-mismatch/,
  )

  // Disclosure missing assistant-text category
  const narrowHistory = createPlatform({
    preview: async () => ({
      ok: true,
      value: { ...VALID_DISCLOSURE, historyCategories: ['user-text'] },
    }),
  })
  await assert.rejects(
    runConversationContinuation({
      platform: narrowHistory.platform,
      documents: docs,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.history-scope-mismatch/,
  )

  assert.equal(calls.start.length, 0)
  assert.equal(wrongRuntime.calls.start.length, 0)
  assert.equal(narrowHistory.calls.start.length, 0)
  assert.deepEqual(sourceBook.data.draft, DRAFT)
})

test('rejects directory or remote locality mismatch without confusing identical cwd strings across local and SSH hosts', async () => {
  const docs = createDocuments()
  const sourceBook = await Notebook.open(docs, SOURCE_REF)
  await sourceBook.saveDraft(DRAFT)

  const sshModelA = { ref: { providerId: 'remote-a', modelId: 'gpt-5' }, hostId: 'ssh-host-a', label: 'GPT-5' }
  const sshModelB = { ref: { providerId: 'remote-b', modelId: 'gpt-5' }, hostId: 'ssh-host-b', label: 'GPT-5' }
  const targetsWithSsh = [
    ...RUNTIME_TARGETS,
    {
      runtimeId: 'codex-ssh',
      runtimeLabel: 'Codex · SSH',
      serviceId: 'remote-a',
      serviceLabel: 'Remote A',
      workspace: { kind: 'ssh', cwd: '/Users/alice/workspace' },
      model: sshModelA,
    },
    {
      runtimeId: 'codex-ssh',
      runtimeLabel: 'Codex · SSH',
      serviceId: 'remote-b',
      serviceLabel: 'Remote B',
      workspace: { kind: 'ssh', cwd: '/Users/alice/workspace' },
      model: sshModelB,
    },
  ]

  // Local /Users/alice/workspace -> SSH /Users/alice/workspace must be rejected before preview.
  const localToSsh = createPlatform()
  await assert.rejects(
    runConversationContinuation({
      platform: localToSsh.platform,
      documents: docs,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: sshModelA,
      runtimeTargets: targetsWithSsh,
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.workspace-mismatch/,
  )
  assert.equal(localToSsh.calls.preview.length, 0)

  // SSH host-a /Users/alice/workspace -> SSH host-b /Users/alice/workspace must be rejected before preview.
  const sshAToSshB = createPlatform()
  await assert.rejects(
    runConversationContinuation({
      platform: sshAToSshB.platform,
      documents: docs,
      sourceBook,
      sourceChat: { ...SOURCE_CHAT, hostId: 'ssh-host-a', runtimeId: 'codex-ssh', model: sshModelA.ref },
      targetModel: sshModelB,
      runtimeTargets: targetsWithSsh,
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.workspace-mismatch/,
  )
  assert.equal(sshAToSshB.calls.preview.length, 0)

  // Applied destination readback with mismatched hostId despite identical cwd string fails closed without sending.
  const wrongDestHost = createPlatform({
    read: async () => ({ ok: true, value: { ...DEST_CHAT, hostId: 'ssh-host-a' } }),
  })
  await assert.rejects(
    runConversationContinuation({
      platform: wrongDestHost.platform,
      documents: docs,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.destination-mismatch/,
  )
  assert.equal(wrongDestHost.calls.submit.length, 0)
  assert.deepEqual(sourceBook.data.draft, DRAFT)
})

test('unknown/disconnect/reload uses read-only reconcile, never retries start or auto-sends business message', async () => {
  const docs = createDocuments()
  const sourceBook = await Notebook.open(docs, SOURCE_REF)
  await sourceBook.saveDraft(DRAFT)

  // Disconnect during start() -> persists unknown without retrying start or clearing source draft.
  const disconnected = createPlatform({
    start: async () => {
      throw Error('network-disconnect')
    },
  })
  const first = await runConversationContinuation({
    platform: disconnected.platform,
    documents: docs,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: DRAFT,
    live: () => true,
  })
  assert.equal(first.status, 'unknown')
  assert.equal(sourceBook.data.continuation?.phase, 'unknown')
  const opId = sourceBook.data.continuation.operationId
  assert.deepEqual(sourceBook.data.draft, DRAFT)
  assert.equal(disconnected.calls.start.length, 1)
  assert.equal(disconnected.calls.submit.length, 0)

  // Reload source Notebook -> read-only reconcile still unknown -> remains paused.
  const reloaded1 = await Notebook.open(docs, SOURCE_REF)
  const stillUnknown = createPlatform({
    reconcile: async () => ({
      ok: true,
      value: { contract: CONTINUATION_RESULT_CONTRACT_V1, state: 'unknown', operationId: opId },
    }),
  })
  const r1 = await reconcileConversationContinuation({
    platform: stillUnknown.platform,
    documents: docs,
    sourceBook: reloaded1,
    live: () => true,
  })
  assert.equal(r1.status, 'unknown')
  assert.equal(stillUnknown.calls.start.length, 0)
  assert.equal(stillUnknown.calls.reconcile.length, 1)
  assert.equal(stillUnknown.calls.reconcile[0].operationId, opId)
  assert.equal(stillUnknown.calls.submit.length, 0)
  assert.deepEqual(reloaded1.data.draft, DRAFT)

  // Later reconcile returns applied -> verifies destination, transfers draft, clears source draft, does NOT auto-send.
  const reloaded2 = await Notebook.open(docs, SOURCE_REF)
  const resolved = createPlatform()
  const r2 = await reconcileConversationContinuation({
    platform: resolved.platform,
    documents: docs,
    sourceBook: reloaded2,
    live: () => true,
  })
  assert.equal(r2.status, 'destination-ready')
  assert.equal(resolved.calls.start.length, 0)
  assert.equal(resolved.calls.reconcile.length, 1)
  assert.equal(resolved.calls.submit.length, 0)
  assert.deepEqual(reloaded2.data.draft, { text: '', note: '' })
  assert.equal(reloaded2.data.continuation?.phase, 'destination-ready')
  assert.equal(reloaded2.data.continuation?.draftOwner, 'destination')
  const destBook = await Notebook.open(docs, DEST_REF)
  assert.deepEqual(destBook.data.draft, DRAFT)
})

test('destination with existing different draft is never overwritten and source draft is preserved', async () => {
  const docs = createDocuments()
  const sourceBook = await Notebook.open(docs, SOURCE_REF)
  await sourceBook.saveDraft(DRAFT)
  const destBook = await Notebook.open(docs, DEST_REF)
  await destBook.saveDraft({ text: 'unrelated destination draft', note: '' })

  const { platform, calls } = createPlatform()
  const outcome = await runConversationContinuation({
    platform,
    documents: docs,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: DRAFT,
    live: () => true,
  })

  assert.equal(outcome.status, 'destination-draft-conflict')
  assert.equal(calls.submit.length, 0)
  assert.deepEqual((await Notebook.open(docs, DEST_REF)).data.draft, { text: 'unrelated destination draft', note: '' })
  assert.deepEqual(sourceBook.data.draft, DRAFT)
  assert.equal(sourceBook.data.continuation?.errorCode, 'existing.draft')
})

test('unmounting mid-continuation preserves transferred draft on destination without sending business message', async () => {
  const docs = createDocuments()
  const sourceBook = await Notebook.open(docs, SOURCE_REF)
  await sourceBook.saveDraft(DRAFT)
  let mounted = true
  const { platform, calls } = createPlatform({
    async start(input) {
      mounted = false
      return {
        ok: true,
        value: {
          contract: CONTINUATION_RESULT_CONTRACT_V1,
          state: 'applied',
          operationId: input.operationId,
          destination: DEST_REF,
        },
      }
    },
  })

  const outcome = await runConversationContinuation({
    platform,
    documents: docs,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: DRAFT,
    live: () => mounted,
  })

  assert.equal(outcome.status, 'destination-ready')
  assert.equal(calls.submit.length, 0)
  assert.deepEqual((await Notebook.open(docs, DEST_REF)).data.draft, DRAFT)
  assert.deepEqual(sourceBook.data.draft, { text: '', note: '' })
  assert.equal(sourceBook.data.continuation?.phase, 'destination-ready')
})

test('distinguishes continuation success from first message send failure and keeps destination draft intact', async () => {
  const docs = createDocuments()
  const sourceBook = await Notebook.open(docs, SOURCE_REF)
  await sourceBook.saveDraft(DRAFT)
  const { platform, calls } = createPlatform({
    submit: async () => ({ ok: false, error: { code: 'permission-denied' } }),
  })

  const outcome = await runConversationContinuation({
    platform,
    documents: docs,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: DRAFT,
    live: () => true,
  })

  assert.equal(outcome.status, 'send-failed')
  assert.deepEqual(outcome.destination.ref, DEST_REF)
  assert.equal(calls.start.length, 1)
  assert.equal(calls.submit.length, 1)
  assert.equal(sourceBook.data.continuation?.phase, 'send-failed')
  assert.deepEqual(sourceBook.data.draft, { text: '', note: '' })
  assert.deepEqual((await Notebook.open(docs, DEST_REF)).data.draft, DRAFT)

  await releaseContinuationRecord(sourceBook, sourceBook.data.continuation.operationId)
  assert.equal(sourceBook.data.continuation, undefined)
})

test('two independent/cross-page submits cannot create duplicate continuations', async () => {
  const docs = createDocuments()
  const tabA = await Notebook.open(docs, SOURCE_REF)
  const tabB = await Notebook.open(docs, SOURCE_REF)
  await tabA.saveDraft(DRAFT)
  // Re-sync tabB before simultaneous submit attempt.
  const tabBSynced = await Notebook.open(docs, SOURCE_REF)

  let releaseStart
  const startGate = new Promise(resolve => {
    releaseStart = resolve
  })
  const { platform, calls } = createPlatform({
    async start(input) {
      await startGate
      return {
        ok: true,
        value: {
          contract: CONTINUATION_RESULT_CONTRACT_V1,
          state: 'applied',
          operationId: input.operationId,
          destination: DEST_REF,
        },
      }
    },
  })

  const runA = runConversationContinuation({
    platform,
    documents: docs,
    sourceBook: tabA,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: DRAFT,
    live: () => true,
  })
  const runB = runConversationContinuation({
    platform,
    documents: docs,
    sourceBook: tabBSynced,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: DRAFT,
    live: () => true,
  })

  const settledB = runB.then(
    () => ({ ok: true }),
    error => ({ ok: false, message: error.message }),
  )
  // Wait for tabA to persist starting record and tabB to fail with revision conflict.
  const bResult = await settledB
  assert.equal(bResult.ok, false)
  assert.match(bResult.message, /conflict|outstanding/)
  releaseStart()
  const aResult = await runA
  assert.equal(aResult.status, 'sent')
  assert.equal(calls.start.length, 1)
  assert.equal(calls.submit.length, 1)
})

test('rejected start clears continuation record and preserves source draft', async () => {
  const docs = createDocuments()
  const sourceBook = await Notebook.open(docs, SOURCE_REF)
  await sourceBook.saveDraft(DRAFT)
  const { platform, calls } = createPlatform({
    start: async input => ({
      ok: true,
      value: {
        contract: CONTINUATION_RESULT_CONTRACT_V1,
        state: 'rejected',
        operationId: input.operationId,
        code: 'POLICY_REVOKED',
      },
    }),
  })

  const outcome = await runConversationContinuation({
    platform,
    documents: docs,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: DRAFT,
    live: () => true,
  })

  assert.deepEqual(outcome, { status: 'rejected', code: 'POLICY_REVOKED' })
  assert.equal(sourceBook.data.continuation, undefined)
  assert.deepEqual(sourceBook.data.draft, DRAFT)
  assert.equal(calls.submit.length, 0)
})

test('same hostId with both local and paired SSH entries binds strictly by exact target workspace descriptor', async () => {
  const docs = createDocuments()
  const sharedHostId = 'shared-host-1'
  const localSourceModel = {
    ref: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: sharedHostId,
    label: 'GPT-5 Local',
  }
  const localTargetModel = {
    ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
    hostId: sharedHostId,
    label: 'Claude Local',
  }
  const sshModelOnSameHost = {
    ref: { providerId: 'remote-openai', modelId: 'gpt-5' },
    hostId: sharedHostId,
    label: 'GPT-5 SSH',
  }
  const mixedTargets = [
    {
      runtimeId: 'codex',
      runtimeLabel: 'Codex',
      serviceId: 'openai-local',
      serviceLabel: 'OpenAI Local',
      model: localSourceModel,
    },
    {
      runtimeId: 'claude-code',
      runtimeLabel: 'Claude Code',
      serviceId: 'anthropic-local',
      serviceLabel: 'Anthropic Local',
      model: localTargetModel,
    },
    {
      runtimeId: 'codex-ssh',
      runtimeLabel: 'Codex · SSH',
      serviceId: 'remote-ssh-a',
      serviceLabel: 'Remote SSH A',
      workspace: { kind: 'ssh', cwd: '/Users/alice/workspace' },
      model: sshModelOnSameHost,
    },
  ]
  const sharedLocalSourceChat = {
    ...SOURCE_CHAT,
    hostId: sharedHostId,
    model: localSourceModel.ref,
  }
  const sharedSshSourceChat = {
    ...SOURCE_CHAT,
    hostId: sharedHostId,
    runtimeId: 'codex-ssh',
    model: sshModelOnSameHost.ref,
  }

  // Local -> SSH on the exact same hostId with identical cwd string fails closed before preview.
  const book1 = await Notebook.open(docs, { providerId: 'openai', remoteSessionId: 'mix-1' })
  await book1.saveDraft(DRAFT)
  const localToSsh = createPlatform()
  await assert.rejects(
    runConversationContinuation({
      platform: localToSsh.platform,
      documents: docs,
      sourceBook: book1,
      sourceChat: sharedLocalSourceChat,
      targetModel: sshModelOnSameHost,
      runtimeTargets: mixedTargets,
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.workspace-mismatch/,
  )
  assert.equal(localToSsh.calls.preview.length, 0)
  assert.deepEqual(book1.data.draft, DRAFT)

  // SSH -> Local on the exact same hostId with identical cwd string fails closed before preview.
  const sshToLocal = createPlatform()
  await assert.rejects(
    runConversationContinuation({
      platform: sshToLocal.platform,
      documents: docs,
      sourceBook: book1,
      sourceChat: sharedSshSourceChat,
      targetModel: localTargetModel,
      runtimeTargets: mixedTargets,
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.workspace-mismatch/,
  )
  assert.equal(sshToLocal.calls.preview.length, 0)

  // Local -> Local on the shared hostId still succeeds without being poisoned by the sibling SSH entry.
  const localDestRef = { providerId: 'anthropic', remoteSessionId: 'dst-shared-local' }
  const localToLocal = createPlatform({
    preview: async () => ({
      ok: true,
      value: {
        ...VALID_DISCLOSURE,
        source: sharedLocalSourceChat.ref,
        target: localTargetModel.ref,
        destination: {
          runtimeId: 'claude-code',
          runtimeLabel: 'Claude Code',
          serviceId: 'anthropic-local',
          serviceLabel: 'Anthropic Local',
        },
      },
    }),
    start: async input => ({
      ok: true,
      value: {
        contract: CONTINUATION_RESULT_CONTRACT_V1,
        state: 'applied',
        operationId: input.operationId,
        destination: localDestRef,
      },
    }),
    read: async () => ({
      ok: true,
      value: { ...DEST_CHAT, ref: localDestRef, hostId: sharedHostId, model: localTargetModel.ref },
    }),
    submit: async () => ({ ok: true, value: { session: localDestRef, turnId: 'turn-shared-local' } }),
  })
  const okOutcome = await runConversationContinuation({
    platform: localToLocal.platform,
    documents: docs,
    sourceBook: book1,
    sourceChat: sharedLocalSourceChat,
    targetModel: localTargetModel,
    runtimeTargets: mixedTargets,
    draft: DRAFT,
    live: () => true,
  })
  assert.equal(okOutcome.status, 'sent')
  assert.equal(localToLocal.calls.start.length, 1)
  assert.equal(localToLocal.calls.submit.length, 1)
})

test('removed source service or identical remote cwd across distinct remote services fails closed before preview', async () => {
  const docs = createDocuments()
  const sourceBook = await Notebook.open(docs, { providerId: 'openai', remoteSessionId: 'src-removed' })
  await sourceBook.saveDraft(DRAFT)

  // Source service removed from runtimeTargets -> fails closed before preview/start with draft intact.
  const targetOnlyTargets = [RUNTIME_TARGETS[1]]
  const removedSvc = createPlatform()
  await assert.rejects(
    runConversationContinuation({
      platform: removedSvc.platform,
      documents: docs,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: targetOnlyTargets,
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.source-evidence-missing/,
  )
  assert.equal(removedSvc.calls.preview.length, 0)
  assert.equal(removedSvc.calls.start.length, 0)
  assert.deepEqual(sourceBook.data.draft, DRAFT)

  // Distinct paired SSH services sharing the same opaque hostId and identical remote cwd string fail closed.
  const sharedRemoteHost = 'ssh-shared-host'
  const sshSvcA = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceId: 'ssh-service-a',
    serviceLabel: 'SSH A',
    workspace: { kind: 'ssh', cwd: '/srv/app' },
    model: { ref: { providerId: 'ssh-a', modelId: 'gpt-5' }, hostId: sharedRemoteHost, label: 'GPT-5 A' },
  }
  const sshSvcB = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceId: 'ssh-service-b',
    serviceLabel: 'SSH B',
    workspace: { kind: 'ssh', cwd: '/srv/app' },
    model: { ref: { providerId: 'ssh-b', modelId: 'gpt-5' }, hostId: sharedRemoteHost, label: 'GPT-5 B' },
  }
  const distinctRemote = createPlatform()
  await assert.rejects(
    runConversationContinuation({
      platform: distinctRemote.platform,
      documents: docs,
      sourceBook,
      sourceChat: { ...SOURCE_CHAT, hostId: sharedRemoteHost, cwd: '/srv/app', model: sshSvcA.model.ref },
      targetModel: sshSvcB.model,
      runtimeTargets: [sshSvcA, sshSvcB],
      draft: DRAFT,
      live: () => true,
    }),
    /continuation\.workspace-mismatch/,
  )
  assert.equal(distinctRemote.calls.preview.length, 0)
  assert.equal(distinctRemote.calls.start.length, 0)
  assert.deepEqual(sourceBook.data.draft, DRAFT)
})

test('after-dispatch start() top-level errors keep fence locked even when a native side effect occurred, and reload recovers via read-only reconcile', async () => {
  for (const errorCode of ['adapter-unavailable', 'permission-denied']) {
    const docs = createDocuments()
    const sourceRef = { providerId: 'openai', remoteSessionId: `src-err-${errorCode}` }
    const sourceBook = await Notebook.open(docs, sourceRef)
    await sourceBook.saveDraft(DRAFT)

    let hostSideEffectCreated = false
    const failingStart = createPlatform({
      preview: async () => ({ ok: true, value: { ...VALID_DISCLOSURE, source: sourceRef } }),
      start: async () => {
        // Simulate a real native destination being created right before the top-level error was returned.
        hostSideEffectCreated = true
        return { ok: false, error: { code: errorCode } }
      },
    })

    const first = await runConversationContinuation({
      platform: failingStart.platform,
      documents: docs,
      sourceBook,
      sourceChat: { ...SOURCE_CHAT, ref: sourceRef },
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => true,
    })

    assert.equal(hostSideEffectCreated, true)
    assert.equal(first.status, 'unknown')
    assert.equal(sourceBook.data.continuation?.phase, 'unknown')
    assert.equal(sourceBook.data.continuation?.errorCode, errorCode)
    const opId = sourceBook.data.continuation?.operationId
    assert.ok(opId)
    assert.deepEqual(sourceBook.data.draft, DRAFT)
    assert.equal(failingStart.calls.start.length, 1)
    assert.equal(failingStart.calls.submit.length, 0)

    // Locked fence blocks any accidental second start() attempt.
    await assert.rejects(
      runConversationContinuation({
        platform: failingStart.platform,
        documents: docs,
        sourceBook,
        sourceChat: { ...SOURCE_CHAT, ref: sourceRef },
        targetModel: TARGET_MODEL,
        runtimeTargets: RUNTIME_TARGETS,
        draft: DRAFT,
        live: () => true,
      }),
      /outstanding/,
    )
    assert.equal(failingStart.calls.start.length, 1)

    // Reload -> read-only reconcile recovers the already-applied native destination without retrying start or auto-sending.
    const reloaded = await Notebook.open(docs, sourceRef)
    const recovered = createPlatform({
      reconcile: async input => ({
        ok: true,
        value: {
          contract: CONTINUATION_RESULT_CONTRACT_V1,
          state: 'applied',
          operationId: input.operationId,
          destination: DEST_REF,
        },
      }),
    })
    const reconcileOutcome = await reconcileConversationContinuation({
      platform: recovered.platform,
      documents: docs,
      sourceBook: reloaded,
      runtimeTargets: RUNTIME_TARGETS,
      live: () => true,
    })
    assert.equal(reconcileOutcome.status, 'destination-ready')
    assert.equal(recovered.calls.start.length, 0)
    assert.equal(recovered.calls.reconcile.length, 1)
    assert.equal(recovered.calls.reconcile[0].operationId, opId)
    assert.equal(recovered.calls.submit.length, 0)
    assert.deepEqual(reloaded.data.draft, { text: '', note: '' })
    assert.deepEqual((await Notebook.open(docs, DEST_REF)).data.draft, DRAFT)
  }
})
