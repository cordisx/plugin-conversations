import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { makeDocsMemory, PNG_BYTES, SESSION_REF } from './turn-files-fixtures.mjs'

const {
  TURN_INPUT_FILES_FEATURE_V1,
  TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1,
  TURN_STEER_FILES_FEATURE_V1,
  validateAndEncodeTurnFile,
} = await import('../src/composer-attachments.ts')
const { sendSessionWithFiles } = await import('../src/chat-send.ts')
const { Notebook } = await import('../src/session.ts')

test('running image sends only to the actually selected available target', async () => {
  const model = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', modelId: 'gpt-5-attempt' },
    hostId: 'codex-local',
    label: 'Test',
    features: [TURN_INPUT_FILES_FEATURE_V1, TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1, TURN_STEER_FILES_FEATURE_V1],
  }
  const chat = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SESSION_REF,
    hostId: model.hostId,
    model: model.ref,
    cwd: '/synthetic',
    state: 'active',
    turns: [{ id: 'turn-one', state: 'in-progress', items: [] }],
  }
  const file =
    validateAndEncodeTurnFile({ id: 'new-file', name: 'synthetic.png', mimeType: 'image/png', bytes: PNG_BYTES }).file
  const draft = { text: 'synthetic input', note: '' }
  for (
    const choice of [
      {},
      { providerId: 'other', modelId: 'unavailable', hostId: 'other-host' },
      { providerId: 'codex', modelId: 'gpt-5-attempt', hostId: 'codex-local', effort: 'unsupported' },
    ]
  ) {
    const book = await Notebook.open(makeDocsMemory(), SESSION_REF)
    let calls = 0
    const result = await sendSessionWithFiles({
      platform: {
        status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.control'] }),
        turns: {
          steerWithFiles: async () => {
            calls++
            throw Error('must not dispatch unavailable target')
          },
        },
      },
      book,
      target: SESSION_REF,
      source: draft,
      files: [file],
      mode: 'steer',
      expectedTurnId: 'turn-one',
      models: [model],
      resolveLatestForSend: () => ({ activeChoice: choice }),
      recordConfirmedIdleChange: () => {},
      read: async () => chat,
      live: () => true,
    })
    assert.equal(result.status, 'rejected')
    assert.equal(calls, 0)
    assert.deepEqual(book.data.draft, draft)
    assert.equal(book.data.receipt, null)
    assert.equal(file.id, 'new-file')
  }
})
