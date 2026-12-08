import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { deferred, makeDocsMemory, UTF8_BYTES } from './turn-files-fixtures.mjs'

const { TURN_INPUT_FILES_FEATURE_V1, validateAndEncodeTurnFile } = await import('../src/composer-attachments.ts')
const { createFirstMessage } = await import('../src/create-first-message.ts')
const { Notebook } = await import('../src/session.ts')

test('creating a session does not clear a newer create draft entered during the request', async () => {
  const file =
    validateAndEncodeTurnFile({ id: 'file', name: 'synthetic.txt', mimeType: 'text/plain', bytes: UTF8_BYTES }).file
  const model = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', modelId: 'model' },
    hostId: 'host',
    label: 'Synthetic',
    features: [TURN_INPUT_FILES_FEATURE_V1],
  }
  const session = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', remoteSessionId: 'created' },
    hostId: 'host',
    model: model.ref,
    cwd: '/synthetic',
    state: 'active',
  }
  const start = deferred(), release = deferred()
  const journal = await Notebook.open(makeDocsMemory(), 'create-journal')
  const request = createFirstMessage({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.create', 'turns.submit'] }),
      tasks: {
        create: async () => {
          start.resolve()
          await release.promise
          return { ok: true, value: { status: 'created', session } }
        },
        read: async () => ({ ok: true, value: { ...session, turns: [] } }),
      },
      turns: { submitWithFiles: async () => ({ ok: true, value: { session: session.ref, turnId: 'turn' } }) },
    },
    journal,
    model,
    cwd: '/synthetic',
    draft: { text: 'old draft', note: '' },
    files: [file],
    live: () => true,
  })
  await start.promise
  await journal.saveDraft({ text: 'new draft', note: '' })
  release.resolve()
  assert.equal((await request).status, 'created')
  assert.deepEqual(journal.data.draft, { text: 'new draft', note: '' })
  assert.equal(journal.data.receipt, null)
})
