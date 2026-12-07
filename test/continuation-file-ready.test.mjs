import assert from 'node:assert/strict'
import { test } from 'node:test'
import './source-imports.mjs'

const { Notebook } = await import('../src/session.ts')
const {
  CONTINUATION_DISCLOSURE_CONTRACT_V1,
  CONTINUATION_RESULT_CONTRACT_V1,
  REQUIRED_CONTINUATION_CATEGORIES,
  runConversationContinuation,
} = await import('../src/continuation.ts')

const DIGEST = 'b'.repeat(64)
const SOURCE_REF = { providerId: 'openai', remoteSessionId: 'src-file-1' }
const DEST_REF = { providerId: 'anthropic', remoteSessionId: 'dst-file-1' }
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
  logicalConversationId: 'logical-file-1',
  expectedRevision: 2,
  mode: 'linked',
  historyCategories: ['user-text', 'assistant-text'],
  omitted: ['attachment', 'raw-reasoning'],
  handoff: 'none',
  targetProviderMayReceive: true,
  disclosureDigest: DIGEST,
}

function createDocuments() {
  const rows = new Map()
  return {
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
  return {
    calls,
    platform: {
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
                },
              }
          },
          async reconcile() {
            return { ok: false, error: { code: 'not-found' } }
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
          return { ok: true, value: { session: input.session, turnId: 'turn-1' } }
        },
      },
    },
  }
}

test('allowDispatch=false verifies destination and transfers draft without dispatching text', async () => {
  const documents = createDocuments()
  const { platform, calls } = createPlatform()
  const sourceBook = await Notebook.open(documents, SOURCE_REF)
  const draft = { text: 'check attached file', note: '' }
  await sourceBook.saveDraft(draft)

  const outcome = await runConversationContinuation({
    platform,
    documents,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft,
    allowDispatch: false,
    live: () => true,
  })

  assert.equal(outcome.status, 'destination-ready')
  assert.deepEqual(outcome.destination.ref, DEST_REF)
  assert.equal(calls.preview.length, 1)
  assert.equal(calls.start.length, 1)
  assert.deepEqual(calls.start[0].historyCategories, [...REQUIRED_CONTINUATION_CATEGORIES])
  assert.equal(calls.submit.length, 0)
  const destBook = await Notebook.open(documents, DEST_REF)
  assert.deepEqual(destBook.data.draft, draft)
  assert.deepEqual(sourceBook.data.draft, { text: '', note: '' })
  assert.equal(sourceBook.data.continuation?.phase, 'destination-ready')
})

test('allowEmptyText=true permits file-only empty draft while default call still requires text', async () => {
  const documents = createDocuments()
  const { platform, calls } = createPlatform()
  const sourceBook = await Notebook.open(documents, SOURCE_REF)
  const emptyDraft = { text: '', note: '' }

  await assert.rejects(
    runConversationContinuation({
      platform,
      documents,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: emptyDraft,
      live: () => true,
    }),
    /invalid\.text/,
  )
  assert.equal(calls.preview.length, 0)
  assert.equal(calls.start.length, 0)

  const outcome = await runConversationContinuation({
    platform,
    documents,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: emptyDraft,
    allowDispatch: false,
    allowEmptyText: true,
    live: () => true,
  })
  assert.equal(outcome.status, 'destination-ready')
  assert.equal(calls.start.length, 1)
  assert.equal(calls.submit.length, 0)
})

test('allowDispatch=false keeps unknown and rejected fences closed without retrying start', async () => {
  for (const state of ['unknown', 'rejected']) {
    const documents = createDocuments()
    const { platform, calls } = createPlatform({
      start: async input => ({
        ok: true,
        value: {
          contract: CONTINUATION_RESULT_CONTRACT_V1,
          state,
          operationId: input.operationId,
          ...(state === 'rejected' ? { code: 'adapter-unavailable' } : {}),
        },
      }),
    })
    const sourceBook = await Notebook.open(documents, SOURCE_REF)
    const outcome = await runConversationContinuation({
      platform,
      documents,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: { text: '', note: '' },
      allowDispatch: false,
      allowEmptyText: true,
      live: () => true,
    })
    assert.equal(outcome.status, state)
    assert.equal(calls.start.length, 1)
    assert.equal(calls.submit.length, 0)
    if (state === 'unknown') {
      assert.equal(sourceBook.data.continuation?.phase, 'unknown')
    } else {
      assert.equal(sourceBook.data.continuation, undefined)
    }
  }
})
