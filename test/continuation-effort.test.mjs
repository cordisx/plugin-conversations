import assert from 'node:assert/strict'
import { test } from 'node:test'
import './source-imports.mjs'

const { Notebook } = await import('../src/session.ts')
const {
  CONTINUATION_DISCLOSURE_CONTRACT_V1,
  CONTINUATION_RESULT_CONTRACT_V1,
  runConversationContinuation,
} = await import('../src/continuation.ts')

const DIGEST = 'b'.repeat(64)
const SOURCE_REF = { providerId: 'openai', remoteSessionId: 'src-effort-1' }
const DEST_REF = { providerId: 'anthropic', remoteSessionId: 'dst-effort-1' }
const TARGET_MODEL = {
  ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
  hostId: 'host-local-claude',
  label: 'Claude Sonnet 4',
  features: ['creation-settings/v1', 'reasoning-effort/medium', 'reasoning-effort/high'],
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
  logicalConversationId: 'logical-effort-1',
  expectedRevision: 3,
  mode: 'linked',
  historyCategories: ['user-text', 'assistant-text'],
  omitted: [],
  handoff: 'none',
  targetProviderMayReceive: true,
  disclosureDigest: DIGEST,
}
const DRAFT = { text: 'continue with high reasoning', note: '' }
const EXPECTED_SETTINGS = {
  contract: 'cordisx.platform-creation-settings/v1',
  schemaVersion: 1,
  reasoningEffort: 'high',
}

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
  const calls = { preview: [], start: [], read: [], submit: [] }
  const platform = {
    tasks: {
      continuation: {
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
                settingsStatus: 'applied',
              },
            }
        },
        async reconcile() {
          return { ok: false, error: { code: 'adapter-unavailable' } }
        },
      },
      async read(input) {
        calls.read.push(input)
        return { ok: true, value: DEST_CHAT }
      },
    },
    turns: {
      async submit(input) {
        calls.submit.push(input)
        return { ok: true, value: { session: DEST_REF, turnId: 'turn-dest-effort-1' } }
      },
    },
  }
  return { platform, calls }
}

test('continuation with requestedEffort fails closed before start when current Host rejects settings or disclosure omits confirmation', async () => {
  // 1. Current Host rejects preview carrying settings with invalid-request.
  {
    const docs = createDocuments()
    const sourceBook = await Notebook.open(docs, SOURCE_REF)
    await sourceBook.saveDraft(DRAFT)
    const { platform, calls } = createPlatform({
      preview: async () => ({ ok: false, error: { code: 'invalid-request' } }),
    })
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
    assert.deepEqual(calls.preview[0].settings, EXPECTED_SETTINGS)
    assert.equal(calls.start.length, 0)
    assert.equal(calls.submit.length, 0)
    assert.deepEqual(sourceBook.data.draft, DRAFT)
  }

  // 2. Host returns disclosure without echoing/confirming settings -> fails closed before start.
  {
    const docs = createDocuments()
    const sourceBook = await Notebook.open(docs, SOURCE_REF)
    await sourceBook.saveDraft(DRAFT)
    const { platform, calls } = createPlatform({
      preview: async () => ({ ok: true, value: VALID_DISCLOSURE }),
    })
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
    assert.equal(calls.start.length, 0)
    assert.equal(calls.submit.length, 0)
    assert.deepEqual(sourceBook.data.draft, DRAFT)
  }
})

test('continuation with requestedEffort pauses send and protects draft when applied result cannot confirm settingsStatus, and sends once when confirmed (mock)', async () => {
  // 1. Applied result with settingsStatus: 'unconfirmed' -> never sends, protects draft, marks destination unverified.
  {
    const docs = createDocuments()
    const sourceBook = await Notebook.open(docs, SOURCE_REF)
    await sourceBook.saveDraft(DRAFT)
    const { platform, calls } = createPlatform({
      preview: async () => ({ ok: true, value: { ...VALID_DISCLOSURE, settings: EXPECTED_SETTINGS } }),
      start: async input => ({
        ok: true,
        value: {
          contract: CONTINUATION_RESULT_CONTRACT_V1,
          state: 'applied',
          operationId: input.operationId,
          destination: DEST_REF,
          settingsStatus: 'unconfirmed',
        },
      }),
    })
    const outcome = await runConversationContinuation({
      platform,
      documents: docs,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      requestedEffort: 'high',
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => true,
    })
    assert.equal(outcome.status, 'settings-unconfirmed')
    assert.equal(calls.start.length, 1)
    assert.deepEqual(calls.start[0].settings, EXPECTED_SETTINGS)
    assert.equal(calls.submit.length, 0)
    assert.deepEqual(sourceBook.data.draft, DRAFT)
    assert.equal(sourceBook.data.continuation?.errorCode, 'settings.unconfirmed')
    const destBook = await Notebook.open(docs, DEST_REF)
    assert.equal(destBook.data.creationUnverified, true)
    assert.deepEqual(destBook.data.draft, DRAFT)
  }

  // 2. Confirmed settingsStatus: 'applied' -> carries settings in preview + start and dispatches once.
  {
    const docs = createDocuments()
    const sourceBook = await Notebook.open(docs, SOURCE_REF)
    await sourceBook.saveDraft(DRAFT)
    const { platform, calls } = createPlatform({
      preview: async () => ({ ok: true, value: { ...VALID_DISCLOSURE, settings: EXPECTED_SETTINGS } }),
      start: async input => ({
        ok: true,
        value: {
          contract: CONTINUATION_RESULT_CONTRACT_V1,
          state: 'applied',
          operationId: input.operationId,
          destination: DEST_REF,
          settingsStatus: 'applied',
        },
      }),
    })
    const outcome = await runConversationContinuation({
      platform,
      documents: docs,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      requestedEffort: 'high',
      runtimeTargets: RUNTIME_TARGETS,
      draft: DRAFT,
      live: () => true,
    })
    assert.equal(outcome.status, 'sent')
    assert.deepEqual(calls.preview[0].settings, EXPECTED_SETTINGS)
    assert.deepEqual(calls.start[0].settings, EXPECTED_SETTINGS)
    assert.equal(calls.submit.length, 1)
    assert.deepEqual(sourceBook.data.draft, { text: '', note: '' })
    assert.equal(sourceBook.data.continuation, undefined)
  }
})
