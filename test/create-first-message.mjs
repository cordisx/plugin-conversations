import assert from 'node:assert/strict'
import { test } from 'node:test'
import './source-imports.mjs'

const { createFirstMessage } = await import('../src/create-first-message.ts')
const { dispatch, Notebook } = await import('../src/session.ts')

const ref = { providerId: 'provider', remoteSessionId: 'new-chat' }
const model = { ref: { providerId: 'provider', modelId: 'model' }, hostId: 'host' }
const draft = { text: 'hello', note: 'note' }
const session = { ref, model: model.ref, hostId: 'host', cwd: '/workspace', state: 'active' }
const settings = { contract: 'cordisx.platform-creation-settings/v1', schemaVersion: 1, reasoningEffort: 'high' }

function documents() {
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

async function fixture({ create, read, submit } = {}) {
  const docs = documents(), journal = await Notebook.open(docs, 'creation-v1'), calls = []
  const platform = {
    tasks: {
      async create(input) {
        calls.push(['create', input])
        return create
          ? await create(input)
          : { ok: true, value: { status: 'created', session, settingsStatus: 'applied' } }
      },
      async read(input) {
        calls.push(['read', input])
        return read ? await read(input) : { ok: true, value: { ...session, turns: [] } }
      },
    },
    turns: {
      async submit(input) {
        calls.push(['submit', input])
        return submit ? await submit(input) : { ok: true, value: { session: ref, turnId: 'turn-1' } }
      },
    },
  }
  const run = (overrides = {}) =>
    createFirstMessage({
      platform,
      journal,
      model,
      cwd: '/workspace',
      settings,
      draft,
      live: () => true,
      ...overrides,
    })
  return { docs, journal, calls, platform, run }
}

test('first send creates with settings, then sends once and persists its receipt', async () => {
  const f = await fixture()
  const result = await f.run()
  assert.equal(result.status, 'created')
  assert.equal(result.sendError, undefined)
  assert.deepEqual(f.calls.map(([name]) => name), ['create', 'read', 'submit'])
  assert.deepEqual(f.calls[0][1].settings, settings)
  assert.equal('initialMessage' in f.calls[0][1], false)
  assert.match(f.calls[2][1].message, /hello[\s\S]*note/)
  assert.equal(f.journal.data.receipt, null)
  const destination = await Notebook.open(f.docs, ref)
  assert.equal(destination.data.receipt.state, 'accepted')
  assert.equal(destination.data.receipt.turn, 'turn-1')
  assert.equal(destination.data.draft.text, '')
})

test('an ambiguous creation retains the draft and cannot create again automatically', async () => {
  const f = await fixture({ create: async () => ({ ok: false, error: { code: 'timeout' } }) })
  await assert.rejects(f.run(), /timeout/)
  await assert.rejects(f.run(), /create.pending/)
  assert.equal(f.calls.filter(([name]) => name === 'create').length, 1)
  assert.deepEqual(f.journal.data.draft, draft)
  assert.equal(f.journal.data.receipt.state, 'dispatching')
})

test('a definite creation denial leaves the draft available for a later attempt', async () => {
  const f = await fixture({ create: async () => ({ ok: false, error: { code: 'permission-denied' } }) })
  await assert.rejects(f.run(), /permission-denied/)
  assert.equal(f.journal.data.receipt, null)
  assert.deepEqual(f.journal.data.draft, draft)
})

test('closing the view before creation preserves the draft without creating a task', async () => {
  const f = await fixture()
  assert.deepEqual(await f.run({ live: () => false }), { status: 'cancelled' })
  assert.equal(f.calls.length, 0)
  assert.equal(f.journal.data.receipt, null)
  assert.deepEqual(f.journal.data.draft, draft)
})

test('an ambiguous first send keeps the created chat, draft and receipt without replay', async () => {
  const f = await fixture({ submit: async () => ({ ok: false, error: { code: 'timeout' } }) })
  const result = await f.run()
  assert.equal(result.status, 'created')
  assert.match(result.sendError.message, /timeout/)
  const destination = await Notebook.open(f.docs, ref)
  assert.deepEqual(destination.data.draft, draft)
  assert.equal(destination.data.receipt.state, 'dispatching')
  await assert.rejects(dispatch(f.platform, destination, { ...session, turns: [] }, draft, 'send'), /outstanding/)
  assert.equal(f.calls.filter(([name]) => name === 'submit').length, 1)
})

test('unconfirmed settings block first send and keep recovery information', async () => {
  const f = await fixture({ create: async () => ({ ok: true, value: { status: 'created', session } }) })
  await assert.rejects(f.run(), /settings.unconfirmed/)
  assert.equal(f.calls.filter(([name]) => name === 'submit').length, 0)
  assert.deepEqual(f.journal.data.receipt.createdSession, ref)
  const destination = await Notebook.open(f.docs, ref)
  assert.equal(destination.data.creationUnverified, true)
  assert.deepEqual(destination.data.draft, draft)
})

test('a read failure leaves the created chat and its draft available', async () => {
  const f = await fixture({ read: async () => ({ ok: false, error: { code: 'adapter-unavailable' } }) })
  const result = await f.run()
  assert.equal(result.status, 'created')
  assert.match(result.sendError.message, /adapter-unavailable/)
  assert.equal(f.calls.filter(([name]) => name === 'submit').length, 0)
  assert.deepEqual((await Notebook.open(f.docs, ref)).data.draft, draft)
})

test('a mismatched runtime is recorded for recovery and never receives the message', async () => {
  const f = await fixture({
    create: async () => ({
      ok: true,
      value: { status: 'created', session: { ...session, hostId: 'different-host' }, settingsStatus: 'applied' },
    }),
  })
  await assert.rejects(f.run(), /wrong.model/)
  assert.deepEqual(f.journal.data.receipt.createdSession, ref)
  assert.equal(f.journal.data.receipt.creationStatus, 'unconfirmed')
  assert.equal(f.calls.filter(([name]) => name === 'submit').length, 0)
})

test('a runtime or model change before first send preserves the created chat draft', async () => {
  const f = await fixture({
    read: async () => ({ ok: true, value: { ...session, hostId: 'different-host', turns: [] } }),
  })
  const result = await f.run()
  assert.equal(result.status, 'created')
  assert.match(result.sendError.message, /wrong.model/)
  assert.equal(f.calls.filter(([name]) => name === 'submit').length, 0)
  assert.deepEqual((await Notebook.open(f.docs, ref)).data.draft, draft)
})

test('an unexpected initial turn blocks a second send pending reconciliation', async () => {
  const f = await fixture({
    create: async () => ({
      ok: true,
      value: { status: 'created', session, settingsStatus: 'applied', initialTurn: { session: ref, turnId: 'other' } },
    }),
  })
  await assert.rejects(f.run(), /create.pending/)
  assert.equal(f.calls.filter(([name]) => name === 'submit').length, 0)
  assert.deepEqual(f.journal.data.receipt.createdSession, ref)
  assert.equal((await Notebook.open(f.docs, ref)).data.creationUnverified, true)
})

test('creating a paired SSH target submits the exact remote workspace cwd rather than the local draft', async () => {
  const { resolveCreateWorkspace } = await import('../src/runtime-targets.ts')
  const sshModel = { ref: { providerId: 'remote-openai', modelId: 'gpt-5' }, hostId: 'codex-ssh:paired-1' }
  const sshTarget = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceId: 'paired-1',
    serviceLabel: 'Paired Remote',
    workspace: { kind: 'ssh', cwd: '/srv/paired/exact-target' },
    model: sshModel,
  }
  const workspace = resolveCreateWorkspace({
    localCwd: '/Users/alice/local-draft',
    target: sshTarget,
    hasRuntimeCatalog: true,
  })
  assert.equal(workspace.kind, 'ssh')
  assert.equal(workspace.valid, true)
  const sshRef = { providerId: 'remote-openai', remoteSessionId: 'ssh-thread-1' }
  const sshSession = {
    ref: sshRef,
    model: sshModel.ref,
    hostId: sshModel.hostId,
    cwd: '/srv/paired/exact-target',
    state: 'active',
  }
  const f = await fixture({
    create: async () => ({ ok: true, value: { status: 'created', session: sshSession, settingsStatus: 'applied' } }),
    read: async () => ({ ok: true, value: { ...sshSession, turns: [] } }),
    submit: async () => ({ ok: true, value: { session: sshRef, turnId: 'turn-ssh-1' } }),
  })
  const result = await f.run({ model: sshModel, cwd: workspace.cwd })
  assert.equal(result.status, 'created')
  assert.equal(result.sendError, undefined)
  assert.equal(f.calls[0][0], 'create')
  assert.equal(f.calls[0][1].cwd, '/srv/paired/exact-target')
  assert.deepEqual(f.calls[0][1].model, sshModel.ref)
})
