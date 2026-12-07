import assert from 'node:assert/strict'
import { test } from 'node:test'
import './source-imports.mjs'
import { makeDocsMemory, UTF8_BYTES } from './turn-files-fixtures.mjs'

const { Notebook } = await import('../src/session.ts')
const {
  TURN_INPUT_FILES_FEATURE_V1,
  TURN_STEER_FILES_FEATURE_V1,
  validateAndEncodeTurnFile,
} = await import('../src/composer-attachments.ts')
const {
  CONTINUATION_DISCLOSURE_CONTRACT_V1,
  CONTINUATION_RESULT_CONTRACT_V1,
} = await import('../src/continuation.ts')
const { sendSessionWithFiles } = await import('../src/chat-send.ts')

const DIGEST = 'd'.repeat(64)
const SOURCE_REF = { providerId: 'openai', remoteSessionId: 'src-cs-1' }
const DEST_REF = { providerId: 'anthropic', remoteSessionId: 'dst-cs-1' }
const SOURCE_MODEL = {
  ref: { providerId: 'openai', modelId: 'gpt-5' },
  hostId: 'host-local-codex',
  label: 'GPT-5',
  features: [TURN_INPUT_FILES_FEATURE_V1, TURN_STEER_FILES_FEATURE_V1],
}
const TARGET_MODEL = {
  ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
  hostId: 'host-local-claude',
  label: 'Claude Sonnet 4',
  features: [TURN_INPUT_FILES_FEATURE_V1],
}
const MODELS = [SOURCE_MODEL, TARGET_MODEL]
const RUNTIME_TARGETS = [
  {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'openai',
    serviceLabel: 'OpenAI',
    model: SOURCE_MODEL,
  },
  {
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    serviceId: 'anthropic',
    serviceLabel: 'Anthropic',
    model: TARGET_MODEL,
  },
]
const SOURCE_CHAT = {
  ref: SOURCE_REF,
  hostId: 'host-local-codex',
  runtimeId: 'codex',
  cwd: '/Users/alice/workspace',
  model: SOURCE_MODEL.ref,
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
  logicalConversationId: 'logical-cs-1',
  expectedRevision: 2,
  mode: 'linked',
  historyCategories: ['user-text', 'assistant-text'],
  omitted: ['attachment', 'raw-reasoning'],
  handoff: 'none',
  targetProviderMayReceive: true,
  disclosureDigest: DIGEST,
}
const FILE = validateAndEncodeTurnFile({
  id: 'file-cs-1',
  name: 'spec.txt',
  mimeType: 'text/plain',
  bytes: UTF8_BYTES,
}).file

function createPlatform(overrides = {}) {
  const calls = { preview: [], start: [], submitWithFiles: [], steerWithFiles: [] }
  return {
    calls,
    platform: {
      status: () => ({
        mode: 'read-write',
        supportedCapabilities: ['tasks.catalog.read', 'tasks.control', 'turns.submit', 'turns.control'],
      }),
      tasks: {
        ...(overrides.omitContinuation
          ? {}
          : {
            continuation: {
              async preview(input) {
                calls.preview.push(input)
                return { ok: true, value: VALID_DISCLOSURE }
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
          }),
        async read(input) {
          return {
            ok: true,
            value: input.session.remoteSessionId === DEST_REF.remoteSessionId
              ? DEST_CHAT
              : (overrides.sourceChat ?? SOURCE_CHAT),
          }
        },
      },
      turns: {
        async submitWithFiles(input) {
          calls.submitWithFiles.push(input)
          return { ok: true, value: { session: input.session, turnId: 'turn-file-1' } }
        },
        async steerWithFiles(input) {
          calls.steerWithFiles.push(input)
          return { ok: true, value: { action: 'steer', session: input.session, turnId: input.turnId } }
        },
      },
    },
  }
}

test('sendSessionWithFiles continues across runtimes and dispatches submitWithFiles once on verified destination', async () => {
  const documents = makeDocsMemory()
  const { platform, calls } = createPlatform()
  const book = await Notebook.open(documents, SOURCE_REF)

  const outcome = await sendSessionWithFiles({
    platform,
    documents,
    book,
    target: SOURCE_REF,
    source: { text: 'continue with file', note: '' },
    files: [FILE],
    mode: 'send',
    models: MODELS,
    runtimeTargets: RUNTIME_TARGETS,
    resolveLatestForSend: () => ({
      activeChoice: {
        providerId: TARGET_MODEL.ref.providerId,
        modelId: TARGET_MODEL.ref.modelId,
        hostId: TARGET_MODEL.hostId,
      },
    }),
    recordConfirmedIdleChange: () => {},
    read: async () => SOURCE_CHAT,
    live: () => true,
  })

  assert.equal(outcome.status, 'accepted')
  assert.deepEqual(outcome.destination?.ref, DEST_REF)
  assert.equal(outcome.turnId, 'turn-file-1')
  assert.equal(calls.start.length, 1)
  assert.equal(calls.submitWithFiles.length, 1)
  assert.deepEqual(calls.submitWithFiles[0].session, DEST_REF)
  assert.equal(calls.submitWithFiles[0].files.expectedModelId, TARGET_MODEL.ref.modelId)
})

test('sendSessionWithFiles rejects continuation on steer, missing capability, or unsupported target', async () => {
  const documents = makeDocsMemory()
  const { platform, calls } = createPlatform({ omitContinuation: true })
  const book = await Notebook.open(documents, SOURCE_REF)
  const choice = {
    providerId: TARGET_MODEL.ref.providerId,
    modelId: TARGET_MODEL.ref.modelId,
    hostId: TARGET_MODEL.hostId,
  }

  const noCap = await sendSessionWithFiles({
    platform,
    documents,
    book,
    target: SOURCE_REF,
    source: { text: 'keep', note: '' },
    files: [FILE],
    mode: 'send',
    models: MODELS,
    runtimeTargets: RUNTIME_TARGETS,
    resolveLatestForSend: () => ({ activeChoice: choice }),
    recordConfirmedIdleChange: () => {},
    read: async () => SOURCE_CHAT,
    live: () => true,
  })
  assert.equal(noCap.status, 'rejected')
  assert.equal(noCap.code, 'attach.block.continuation')
  assert.equal(calls.submitWithFiles.length, 0)

  const withCap = createPlatform()
  const steerBlocked = await sendSessionWithFiles({
    platform: withCap.platform,
    documents,
    book,
    target: SOURCE_REF,
    source: { text: 'keep', note: '' },
    files: [FILE],
    mode: 'steer',
    models: MODELS,
    runtimeTargets: RUNTIME_TARGETS,
    resolveLatestForSend: () => ({ activeChoice: choice }),
    recordConfirmedIdleChange: () => {},
    read: async () => ({
      ...SOURCE_CHAT,
      turns: [{ id: 'run-1', state: 'in-progress', items: [] }],
    }),
    live: () => true,
  })
  assert.equal(steerBlocked.status, 'rejected')
  assert.equal(steerBlocked.code, 'attach.block.continuation')
  assert.equal(withCap.calls.start.length, 0)
  assert.equal(withCap.calls.steerWithFiles.length, 0)
})

test('unknown continuation without destination returns unknown with no destination and zero file dispatches', async () => {
  const documents = makeDocsMemory()
  const { platform, calls } = createPlatform({
    start: async input => ({
      ok: true,
      value: { contract: CONTINUATION_RESULT_CONTRACT_V1, state: 'unknown', operationId: input.operationId },
    }),
  })
  const book = await Notebook.open(documents, SOURCE_REF)

  const outcome = await sendSessionWithFiles({
    platform,
    documents,
    book,
    target: SOURCE_REF,
    source: { text: 'keep', note: '' },
    files: [FILE],
    mode: 'send',
    models: MODELS,
    runtimeTargets: RUNTIME_TARGETS,
    resolveLatestForSend: () => ({
      activeChoice: {
        providerId: TARGET_MODEL.ref.providerId,
        modelId: TARGET_MODEL.ref.modelId,
        hostId: TARGET_MODEL.hostId,
      },
    }),
    recordConfirmedIdleChange: () => {},
    read: async () => SOURCE_CHAT,
    live: () => true,
  })

  assert.equal(outcome.status, 'unknown')
  assert.equal(outcome.destination, undefined)
  assert.equal(calls.start.length, 1)
  assert.equal(calls.submitWithFiles.length, 0)
})

test('same-session idle send and running steer remain unaffected by continuation wiring', async () => {
  const documents = makeDocsMemory()
  const { platform, calls } = createPlatform()
  const book = await Notebook.open(documents, SOURCE_REF)
  const sameChoice = {
    providerId: SOURCE_MODEL.ref.providerId,
    modelId: SOURCE_MODEL.ref.modelId,
    hostId: SOURCE_MODEL.hostId,
  }

  const idleOutcome = await sendSessionWithFiles({
    platform,
    book,
    target: SOURCE_REF,
    source: { text: 'same session', note: '' },
    files: [FILE],
    mode: 'send',
    models: MODELS,
    resolveLatestForSend: () => ({ activeChoice: sameChoice }),
    recordConfirmedIdleChange: () => {},
    read: async () => SOURCE_CHAT,
    live: () => true,
  })
  assert.equal(idleOutcome.status, 'accepted')
  assert.equal(idleOutcome.destination, undefined)
  assert.equal(calls.start.length, 0)
  assert.equal(calls.submitWithFiles.length, 1)

  const book2 = await Notebook.open(documents, { ...SOURCE_REF, remoteSessionId: 'src-cs-2' })
  const runningChat = {
    ...SOURCE_CHAT,
    ref: { ...SOURCE_REF, remoteSessionId: 'src-cs-2' },
    turns: [{ id: 'run-2', state: 'in-progress', items: [] }],
  }
  const steerOutcome = await sendSessionWithFiles({
    platform,
    book: book2,
    target: runningChat.ref,
    source: { text: 'steer file', note: '' },
    files: [FILE],
    mode: 'steer',
    expectedTurnId: 'run-2',
    models: MODELS,
    resolveLatestForSend: () => ({ activeChoice: sameChoice }),
    recordConfirmedIdleChange: () => {},
    read: async () => runningChat,
    live: () => true,
  })
  assert.equal(steerOutcome.status, 'accepted')
  assert.equal(calls.start.length, 0)
  assert.equal(calls.steerWithFiles.length, 1)
})
