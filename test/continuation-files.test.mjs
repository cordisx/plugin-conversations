import assert from 'node:assert/strict'
import { test } from 'node:test'
import './source-imports.mjs'
import { makeDocsMemory, UTF8_BYTES } from './turn-files-fixtures.mjs'

const { Notebook } = await import('../src/session.ts')
const { TURN_INPUT_FILES_FEATURE_V1, validateAndEncodeTurnFile } = await import('../src/composer-attachments.ts')
const {
  CONTINUATION_DISCLOSURE_CONTRACT_V1,
  CONTINUATION_RESULT_CONTRACT_V1,
  REQUIRED_CONTINUATION_CATEGORIES,
  runConversationContinuation,
} = await import('../src/continuation.ts')
const { runConversationContinuationWithFiles } = await import('../src/continuation-files.ts')

const DIGEST = 'c'.repeat(64)
const SOURCE_REF = { providerId: 'openai', remoteSessionId: 'src-files-1' }
const DEST_REF = { providerId: 'anthropic', remoteSessionId: 'dst-files-1' }
const TARGET_MODEL = {
  ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
  hostId: 'host-local-claude',
  label: 'Claude Sonnet 4',
  features: [TURN_INPUT_FILES_FEATURE_V1],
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
  logicalConversationId: 'logical-files-1',
  expectedRevision: 2,
  mode: 'linked',
  historyCategories: ['user-text', 'assistant-text'],
  omitted: ['attachment', 'raw-reasoning'],
  handoff: 'none',
  targetProviderMayReceive: true,
  disclosureDigest: DIGEST,
}
const FILE = validateAndEncodeTurnFile({
  id: 'file-1',
  name: 'notes.txt',
  mimeType: 'text/plain',
  bytes: UTF8_BYTES,
}).file

function createPlatform(overrides = {}) {
  const calls = { preview: [], start: [], read: [], submit: [], submitWithFiles: [] }
  return {
    calls,
    platform: {
      status: () => ({
        mode: 'read-write',
        supportedCapabilities: ['tasks.catalog.read', 'turns.submit'],
        ...(overrides.status ?? {}),
      }),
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
          return { ok: true, value: overrides.destChat ?? DEST_CHAT }
        },
      },
      turns: {
        async submit(input) {
          calls.submit.push(input)
          return { ok: true, value: { session: input.session, turnId: 'text-turn' } }
        },
        ...(overrides.omitSubmitWithFiles
          ? {}
          : {
            async submitWithFiles(input) {
              calls.submitWithFiles.push(input)
              if (overrides.submitWithFiles) return await overrides.submitWithFiles(input)
              return { ok: true, value: { session: input.session, turnId: 'dest-file-turn-1' } }
            },
          }),
      },
    },
  }
}

test('continuation with files dispatches submitWithFiles once to verified destination and retains accepted receipt', async () => {
  const documents = makeDocsMemory()
  const { platform, calls } = createPlatform()
  const sourceBook = await Notebook.open(documents, SOURCE_REF)
  const draft = { text: 'review this file', note: '' }
  await sourceBook.saveDraft(draft)

  const outcome = await runConversationContinuationWithFiles({
    platform,
    documents,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft,
    files: [FILE],
    live: () => true,
  })

  assert.equal(outcome.status, 'accepted')
  assert.deepEqual(outcome.destination.ref, DEST_REF)
  assert.equal(outcome.turnId, 'dest-file-turn-1')
  assert.equal(outcome.persistedAccepted, true)
  assert.equal(calls.start.length, 1)
  assert.deepEqual(calls.start[0].historyCategories, [...REQUIRED_CONTINUATION_CATEGORIES])
  assert.equal(calls.submit.length, 0)
  assert.equal(calls.submitWithFiles.length, 1)
  assert.deepEqual(calls.submitWithFiles[0].session, DEST_REF)
  assert.equal(calls.submitWithFiles[0].files.expectedModelId, TARGET_MODEL.ref.modelId)
  assert.equal(calls.submitWithFiles[0].message, 'review this file')
  assert.equal(calls.submitWithFiles[0].files.items.length, 1)
  assert.equal(calls.submitWithFiles[0].files.items[0].name, 'notes.txt')
  assert.equal(sourceBook.data.continuation, undefined)

  const destBook = await Notebook.open(documents, DEST_REF)
  assert.equal(destBook.data.receipt?.state, 'accepted')
  assert.equal(destBook.data.receipt?.withFiles, true)
  assert.equal(destBook.data.receipt?.turn, 'dest-file-turn-1')
  assert.deepEqual(destBook.data.draft, draft)
})

test('empty text with staged file succeeds while allowEmptyText+allowDispatch=true is forbidden', async () => {
  const documents = makeDocsMemory()
  const { platform, calls } = createPlatform()
  const sourceBook = await Notebook.open(documents, SOURCE_REF)

  await assert.rejects(
    runConversationContinuation({
      platform,
      documents,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: { text: '', note: '' },
      allowDispatch: true,
      allowEmptyText: true,
      live: () => true,
    }),
    /invalid\.text/,
  )
  assert.equal(calls.preview.length, 0)
  assert.equal(calls.start.length, 0)

  const outcome = await runConversationContinuationWithFiles({
    platform,
    documents,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: { text: '', note: '' },
    files: [FILE],
    live: () => true,
  })
  assert.equal(outcome.status, 'accepted')
  assert.equal(calls.submitWithFiles.length, 1)
  assert.equal(calls.submitWithFiles[0].message, '')
})

test('unsupported target model or Host rejects before preview/start with zero side effects', async () => {
  const documents = makeDocsMemory()
  const { platform, calls } = createPlatform({ omitSubmitWithFiles: true })
  const sourceBook = await Notebook.open(documents, SOURCE_REF)
  await sourceBook.saveDraft({ text: 'keep me', note: '' })

  const outcome = await runConversationContinuationWithFiles({
    platform,
    documents,
    sourceBook,
    sourceChat: SOURCE_CHAT,
    targetModel: TARGET_MODEL,
    runtimeTargets: RUNTIME_TARGETS,
    draft: { text: 'keep me', note: '' },
    files: [FILE],
    live: () => true,
  })
  assert.equal(outcome.status, 'rejected')
  assert.equal(calls.preview.length, 0)
  assert.equal(calls.start.length, 0)
  assert.equal(calls.submitWithFiles.length, 0)
  assert.deepEqual(sourceBook.data.draft, { text: 'keep me', note: '' })
})

test('unconfirmed continuation (rejected/unknown/settings-unconfirmed) never dispatches files', async () => {
  for (const state of ['rejected', 'unknown']) {
    const documents = makeDocsMemory()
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
    const outcome = await runConversationContinuationWithFiles({
      platform,
      documents,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft: { text: 'keep', note: '' },
      files: [FILE],
      live: () => true,
    })
    assert.equal(outcome.status, state)
    assert.equal(calls.start.length, 1)
    assert.equal(calls.submitWithFiles.length, 0)
  }
})

test('file dispatch rejection and unknown preserve destination draft and receipt without retrying', async () => {
  for (const kind of ['rejected', 'unknown']) {
    const documents = makeDocsMemory()
    const { platform, calls } = createPlatform({
      submitWithFiles: async () => {
        if (kind === 'unknown') throw Error('network-dropped')
        return { ok: false, error: { code: 'invalid-request' } }
      },
    })
    const sourceBook = await Notebook.open(documents, SOURCE_REF)
    const draft = { text: 'preserve on failure', note: '' }
    await sourceBook.saveDraft(draft)

    const outcome = await runConversationContinuationWithFiles({
      platform,
      documents,
      sourceBook,
      sourceChat: SOURCE_CHAT,
      targetModel: TARGET_MODEL,
      runtimeTargets: RUNTIME_TARGETS,
      draft,
      files: [FILE],
      live: () => true,
    })
    assert.equal(outcome.status, 'send-failed')
    assert.equal(outcome.fileSendStatus, kind)
    assert.deepEqual(outcome.destination.ref, DEST_REF)
    assert.equal(calls.start.length, 1)
    assert.equal(calls.submitWithFiles.length, 1)
    assert.equal(sourceBook.data.continuation?.phase, 'send-failed')
    assert.deepEqual(sourceBook.data.draft, draft)

    const destBook = await Notebook.open(documents, DEST_REF)
    assert.deepEqual(destBook.data.draft, draft)
    if (kind === 'unknown') {
      assert.equal(destBook.data.receipt?.state, 'dispatching')
      assert.equal(destBook.data.receipt?.withFiles, true)
    } else {
      assert.equal(destBook.data.receipt, null)
    }
  }
})
