import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { deferred, makeDocsMemory, PNG_BYTES, SESSION_REF, UTF8_BYTES } from './turn-files-fixtures.mjs'

const {
  TURN_INPUT_FILES_FEATURE_V1,
  TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1,
  TURN_STEER_FILES_FEATURE_V1,
  validateAndEncodeTurnFile,
} = await import('../src/composer-attachments.ts')
const { sendSessionWithFiles } = await import('../src/chat-send.ts')
const { createFirstMessage } = await import('../src/create-first-message.ts')
const { dispatchFilesWithReceipt, dispatchSteerFilesWithReceipt } = await import('../src/file-receipt.ts')
const { dispatch, Notebook, observe, releaseReviewedReceipt } = await import('../src/session.ts')

test('createFirstMessage with files splits confirmed creation and one idle submitWithFiles without storing base64 or recreating sessions', async () => {
  const textFile =
    validateAndEncodeTurnFile({ id: 't1', name: 'spec.txt', mimeType: 'text/plain', bytes: UTF8_BYTES }).file
  const model = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', modelId: 'gpt-5' },
    hostId: 'codex-local',
    label: 'GPT-5',
    features: [TURN_INPUT_FILES_FEATURE_V1],
  }
  const createdSession = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', remoteSessionId: 'created-1' },
    hostId: 'codex-local',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    cwd: '/workspace',
    state: 'active',
  }

  // 1. Pre-flight rejects incompatible model BEFORE calling tasks.create (zero orphaned sessions).
  const docs1 = makeDocsMemory()
  const journal1 = await Notebook.open(docs1, 'create-journal')
  let createCalls = 0
  await assert.rejects(
    () =>
      createFirstMessage({
        platform: {
          status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.create', 'turns.submit'] }),
          tasks: {
            create: async () => {
              createCalls += 1
              return { ok: true, value: { status: 'created', session: createdSession } }
            },
            read: async () => ({ ok: true, value: { ...createdSession, turns: [] } }),
          },
          turns: { submitWithFiles: async () => ({ ok: true, value: { session: createdSession.ref, turnId: 't1' } }) },
        },
        journal: journal1,
        model: { ...model, features: [] },
        cwd: '/workspace',
        draft: { text: '', note: '' },
        files: [textFile],
        live: () => true,
      }),
    /attach\.block\.model/u,
  )
  assert.equal(createCalls, 0)

  // 2. Confirmed creation followed by failed/unknown submitWithFiles clears create journal (no retry re-create)
  //    and NEVER stores base64 payloads in durable documents.
  const docs2 = makeDocsMemory()
  const journal2 = await Notebook.open(docs2, 'create-journal')
  createCalls = 0
  const filePayloads = []
  const outcome = await createFirstMessage({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.create', 'turns.submit'] }),
      tasks: {
        create: async () => {
          createCalls += 1
          return { ok: true, value: { status: 'created', session: createdSession } }
        },
        read: async () => ({ ok: true, value: { ...createdSession, turns: [] } }),
      },
      turns: {
        submit: async () => {
          throw Error('must-not-downgrade-to-text-submit')
        },
        submitWithFiles: async input => {
          filePayloads.push(input)
          return { ok: false, error: { code: 'timeout', message: 'timed out' } }
        },
      },
    },
    journal: journal2,
    model,
    cwd: '/workspace',
    draft: { text: '', note: '' },
    files: [textFile],
    live: () => true,
  })

  assert.equal(createCalls, 1)
  assert.equal(filePayloads.length, 1)
  assert.equal(filePayloads[0].message, '')
  assert.equal(filePayloads[0].files.expectedModelId, 'gpt-5')
  assert.equal(outcome.status, 'created')
  assert.equal(outcome.fileSendStatus, 'unknown')
  assert.equal(journal2.data.receipt, null)

  // Durable destination receipt persists across reload without storing base64 or message body.
  const reloadedDest = await Notebook.open(docs2, createdSession.ref)
  assert.equal(reloadedDest.data.receipt?.state, 'dispatching')
  assert.equal(reloadedDest.data.receipt?.withFiles, true)
  assert.deepEqual(reloadedDest.data.receipt?.session, createdSession.ref)
  assert.equal(reloadedDest.data.receipt?.fileCount, 1)
  assert.deepEqual(reloadedDest.data.receipt?.draft, { text: '', note: '' })

  // Verify ZERO base64 data was written to any durable document.
  const serializedDocs = JSON.stringify(Array.from(docs2.store.values()))
  assert.equal(serializedDocs.includes(textFile.data), false)
})

test('dispatchFilesWithReceipt and createFirstMessage preserve accepted/pending durable receipts across post-accept errors, reload, and concurrent user draft edits', async () => {
  const textFile =
    validateAndEncodeTurnFile({ id: 't1', name: 'spec.txt', mimeType: 'text/plain', bytes: UTF8_BYTES }).file
  const baseChat = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SESSION_REF,
    hostId: 'codex-local',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    cwd: '/workspace',
    state: 'active',
    turns: [],
  }

  // 1. Existing session: accepted receipt verifies exact session + turnId (never text or image count) and preserves user's new draft.
  const docs1 = makeDocsMemory()
  const book1 = await Notebook.open(docs1, SESSION_REF)
  const originalDraft = { text: 'initial caption', note: '' }
  await book1.saveDraft(originalDraft)
  const submitStarted = deferred()
  const sendGate = deferred()
  let submitCalls = 0
  const pendingSend = dispatchFilesWithReceipt({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
      turns: {
        submitWithFiles: async () => {
          submitCalls += 1
          submitStarted.resolve()
          await sendGate.promise
          return { ok: true, value: { session: SESSION_REF, turnId: 'turn-exact-1' } }
        },
      },
    },
    book: book1,
    chat: baseChat,
    expectedModelId: 'gpt-5',
    draft: originalDraft,
    message: 'initial caption',
    files: [textFile],
  })

  // Wait until submitWithFiles actually starts (durable pending receipt is already persisted), then type a new draft.
  await submitStarted.promise
  assert.equal(book1.data.receipt?.state, 'dispatching')
  assert.equal(book1.data.receipt?.withFiles, true)
  assert.deepEqual(book1.data.receipt?.draft, { text: '', note: '' })
  const newDraft = { text: 'new message typed while sending', note: '' }
  await book1.saveDraft(newDraft)

  sendGate.resolve()
  const accepted = await pendingSend
  assert.deepEqual(accepted, { status: 'accepted', turnId: 'turn-exact-1', persistedAccepted: true })
  assert.equal(submitCalls, 1)
  assert.equal(book1.data.receipt?.state, 'accepted')
  assert.equal(book1.data.receipt?.turn, 'turn-exact-1')
  // Newly typed draft was NOT wiped!
  assert.deepEqual(book1.data.draft, newDraft)

  // observe() MUST NOT clear on same text / imageCount with a different turnId or wrong session.
  await observe(book1, {
    ...baseChat,
    turns: [
      {
        id: 'turn-other',
        state: 'completed',
        items: [{ id: 'u1', kind: 'user-message', text: 'initial caption', attachmentSummary: { images: 1 } }],
      },
    ],
  })
  assert.equal(book1.data.receipt?.state, 'accepted')

  await observe(book1, {
    ...baseChat,
    ref: { providerId: 'codex', remoteSessionId: 'different-session' },
    turns: [{ id: 'turn-exact-1', state: 'completed', items: [] }],
  })
  assert.equal(book1.data.receipt?.state, 'accepted')

  // Only exact session + exact turnId can record completion; the receipt remains for snapshot reconciliation.
  await observe(book1, {
    ...baseChat,
    turns: [{ id: 'turn-exact-1', state: 'completed', items: [] }],
  })
  assert.equal(book1.data.receipt?.turnOutcome, 'completed')
  assert.deepEqual(book1.data.draft, newDraft)

  // 2. Existing session: storage conflict AFTER Host accepted NEVER downgrades to rejected and keeps fence locked.
  const baseDocs2 = makeDocsMemory()
  let replaceCount = 0
  const conflictingDocs2 = {
    load: baseDocs2.load,
    async replace(input) {
      replaceCount += 1
      // Replace #1: saveDraft; Replace #2: pending receipt; Replace #3: post-accept update -> force conflict!
      if (replaceCount === 3) return { status: 'conflict' }
      return baseDocs2.replace(input)
    },
  }
  const book2 = await Notebook.open(conflictingDocs2, SESSION_REF)
  await book2.saveDraft({ text: 'keep safe', note: '' })
  let calls2 = 0
  const postAcceptConflict = await dispatchFilesWithReceipt({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
      turns: {
        submitWithFiles: async () => {
          calls2 += 1
          return { ok: true, value: { session: SESSION_REF, turnId: 'turn-accepted-conflict' } }
        },
      },
    },
    book: book2,
    chat: baseChat,
    expectedModelId: 'gpt-5',
    draft: { text: 'keep safe', note: '' },
    message: 'keep safe',
    files: [textFile],
  })
  assert.equal(postAcceptConflict.status, 'accepted')
  assert.equal(postAcceptConflict.turnId, 'turn-accepted-conflict')
  assert.equal(postAcceptConflict.persistedAccepted, false)
  assert.equal(calls2, 1)

  // Reloading sees durable dispatching receipt and blocks duplicate resend (both file and plain-text).
  const reloaded2 = await Notebook.open(baseDocs2, SESSION_REF)
  assert.equal(reloaded2.data.receipt?.state, 'dispatching')
  assert.equal(reloaded2.data.receipt?.withFiles, true)
  const retryBlocked = await dispatchFilesWithReceipt({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
      turns: {
        submitWithFiles: async () => {
          calls2 += 1
          return { ok: true, value: { session: SESSION_REF, turnId: 'dup' } }
        },
      },
    },
    book: reloaded2,
    chat: baseChat,
    expectedModelId: 'gpt-5',
    draft: { text: 'keep safe', note: '' },
    message: 'keep safe',
    files: [textFile],
  })
  assert.deepEqual(retryBlocked, { status: 'rejected', code: 'outstanding' })
  assert.equal(calls2, 1)
  await assert.rejects(
    dispatch(
      {
        turns: {
          submit: async () => {
            throw Error('must-not-send-plain-text')
          },
        },
      },
      reloaded2,
      baseChat,
      { text: 'keep safe', note: '' },
      'send',
    ),
    /outstanding/u,
  )
  // Explicit user review unlocks.
  await releaseReviewedReceipt(reloaded2, reloaded2.data.receipt.id)
  assert.equal(reloaded2.data.receipt, null)

  // 3. Created session: post-accept destination storage conflict STILL returns fileSendStatus:'accepted' (never 'rejected').
  const baseDocs3 = makeDocsMemory()
  let postCreateAcceptCalled = false
  const conflictingDocs3 = {
    load: baseDocs3.load,
    async replace(input) {
      if (postCreateAcceptCalled) return { status: 'conflict' }
      return baseDocs3.replace(input)
    },
  }
  const journal3 = await Notebook.open(conflictingDocs3, 'create-journal-conflict')
  const model3 = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', modelId: 'gpt-5' },
    hostId: 'codex-local',
    label: 'GPT-5',
    features: [TURN_INPUT_FILES_FEATURE_V1],
  }
  const createdSession3 = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', remoteSessionId: 'created-conflict-1' },
    hostId: 'codex-local',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    cwd: '/workspace',
    state: 'active',
  }
  let createCalls3 = 0
  let fileSubmitCalls3 = 0
  const createdOutcome = await createFirstMessage({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.create', 'turns.submit'] }),
      tasks: {
        create: async () => {
          createCalls3 += 1
          return { ok: true, value: { status: 'created', session: createdSession3 } }
        },
        read: async () => ({ ok: true, value: { ...createdSession3, turns: [] } }),
      },
      turns: {
        submitWithFiles: async () => {
          fileSubmitCalls3 += 1
          postCreateAcceptCalled = true
          return { ok: true, value: { session: createdSession3.ref, turnId: 'turn-created-accepted' } }
        },
      },
    },
    journal: journal3,
    model: model3,
    cwd: '/workspace',
    draft: { text: 'first with file', note: '' },
    files: [textFile],
    live: () => true,
  })
  assert.equal(createCalls3, 1)
  assert.equal(fileSubmitCalls3, 1)
  assert.equal(createdOutcome.status, 'created')
  assert.equal(createdOutcome.fileSendStatus, 'accepted')
  assert.equal(createdOutcome.turnId, 'turn-created-accepted')
  assert.equal(createdOutcome.persistedAccepted, false)
  assert.equal(journal3.data.receipt, null)

  // Verify destination persisted dispatching fence and zero base64 in storage.
  const dest3 = await Notebook.open(baseDocs3, createdSession3.ref)
  assert.equal(dest3.data.receipt?.state, 'dispatching')
  assert.equal(dest3.data.receipt?.withFiles, true)
  assert.equal(JSON.stringify(Array.from(baseDocs3.store.values())).includes(textFile.data), false)

  // 4. Post-dispatch adapter-unavailable fails closed as unknown and keeps the durable fence locked.
  const docs4 = makeDocsMemory()
  const book4 = await Notebook.open(docs4, SESSION_REF)
  const postDispatchUnavailable = await dispatchFilesWithReceipt({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
      turns: {
        submitWithFiles: async () => ({
          ok: false,
          error: { code: 'adapter-unavailable', message: 'disconnected mid-flight' },
        }),
      },
    },
    book: book4,
    chat: baseChat,
    expectedModelId: 'gpt-5',
    draft: { text: 'maybe sent', note: '' },
    message: 'maybe sent',
    files: [textFile],
  })
  assert.deepEqual(postDispatchUnavailable, { status: 'unknown', code: 'adapter-unavailable' })
  assert.equal(book4.data.receipt?.state, 'dispatching')
  assert.equal(book4.data.receipt?.withFiles, true)
})

test('dispatchFilesWithReceipt retains both unchanged drafts and concurrent noteLabel-only edits on acceptance', async () => {
  const textFile =
    validateAndEncodeTurnFile({ id: 't-label', name: 'spec.txt', mimeType: 'text/plain', bytes: UTF8_BYTES }).file
  const baseChat = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SESSION_REF,
    hostId: 'codex-local',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    cwd: '/workspace',
    state: 'active',
    turns: [],
  }

  // 1. Concurrent noteLabel-only update (identical text & note) survives acceptance and Notebook.open() reload.
  const docs1 = makeDocsMemory()
  const book1 = await Notebook.open(docs1, SESSION_REF)
  const sentDraft = { text: 'caption', note: 'same annotation', noteLabel: 'Old label' }
  await book1.saveDraft(sentDraft)
  const submitStarted = deferred()
  const sendGate = deferred()
  const pending = dispatchFilesWithReceipt({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
      turns: {
        submitWithFiles: async () => {
          submitStarted.resolve()
          await sendGate.promise
          return { ok: true, value: { session: SESSION_REF, turnId: 'turn-label-1' } }
        },
      },
    },
    book: book1,
    chat: baseChat,
    expectedModelId: 'gpt-5',
    draft: sentDraft,
    message: 'caption',
    files: [textFile],
  })

  await submitStarted.promise
  const updatedDraft = { text: 'caption', note: 'same annotation', noteLabel: 'New label' }
  await book1.saveDraft(updatedDraft)
  sendGate.resolve()

  const accepted = await pending
  assert.deepEqual(accepted, { status: 'accepted', turnId: 'turn-label-1', persistedAccepted: true })
  assert.equal(book1.data.receipt?.state, 'accepted')
  assert.equal(book1.data.receipt?.turn, 'turn-label-1')
  assert.deepEqual(book1.data.draft, updatedDraft)
  const reopened1 = await Notebook.open(docs1, SESSION_REF)
  assert.deepEqual(reopened1.data.draft, updatedDraft)

  // 2. Acceptance alone retains an unchanged draft until the exact turn is reconciled.
  const docs2 = makeDocsMemory()
  const book2 = await Notebook.open(docs2, SESSION_REF)
  await book2.saveDraft(sentDraft)
  const clearedOutcome = await dispatchFilesWithReceipt({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
      turns: {
        submitWithFiles: async () => ({ ok: true, value: { session: SESSION_REF, turnId: 'turn-label-2' } }),
      },
    },
    book: book2,
    chat: baseChat,
    expectedModelId: 'gpt-5',
    draft: sentDraft,
    message: 'caption',
    files: [textFile],
  })
  assert.deepEqual(clearedOutcome, { status: 'accepted', turnId: 'turn-label-2', persistedAccepted: true })
  assert.deepEqual(book2.data.draft, sentDraft)
  const reopened2 = await Notebook.open(docs2, SESSION_REF)
  assert.deepEqual(reopened2.data.draft, sentDraft)
})

test('dispatchSteerFilesWithReceipt and sendSessionWithFiles preserve receipt, draft, and fail closed for running-turn image steer', async () => {
  const pngFile =
    validateAndEncodeTurnFile({ id: 'img-steer-1', name: 'shot.png', mimeType: 'image/png', bytes: PNG_BYTES }).file
  const steerModel = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', modelId: 'gpt-5-attempt' },
    hostId: 'codex-local',
    label: 'GPT-5 Attempt',
    features: [TURN_INPUT_FILES_FEATURE_V1, TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1, TURN_STEER_FILES_FEATURE_V1],
  }
  const runningChat = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SESSION_REF,
    hostId: 'codex-local',
    model: steerModel.ref,
    cwd: '/workspace',
    state: 'active',
    turns: [{ id: 'turn-run-1', state: 'in-progress', items: [{ id: 'u0', kind: 'user-message', text: 'start' }] }],
  }

  // 1. Accepted Codex-style steer receipt (no expectedItemId) keeps minimal accepted receipt and draft intact,
  //    never persists base64, and observe() does not treat existing turnId or matching text as readback.
  const docs1 = makeDocsMemory()
  const book1 = await Notebook.open(docs1, SESSION_REF)
  const draft1 = { text: 'check this image', note: '' }
  const steerPayloads = []
  const outcome1 = await sendSessionWithFiles({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit', 'turns.control'] }),
      turns: {
        submit: async () => {
          throw Error('must-not-downgrade-to-submit')
        },
        control: async () => {
          throw Error('must-not-downgrade-to-text-steer')
        },
        steerWithFiles: async input => {
          steerPayloads.push(input)
          return {
            ok: true,
            value: {
              action: 'steer',
              session: SESSION_REF,
              turnId: 'turn-run-1',
              inputReceipt: {
                contract: 'cordisx.platform-input-receipt/v1',
                schemaVersion: 1,
                inputId: 'steer-input-1',
                session: SESSION_REF,
                turnId: 'turn-run-1',
                action: 'steer',
                status: 'accepted',
              },
            },
          }
        },
      },
    },
    book: book1,
    target: SESSION_REF,
    source: draft1,
    files: [pngFile],
    mode: 'steer',
    expectedTurnId: 'turn-run-1',
    models: [steerModel],
    resolveLatestForSend: () => ({
      activeChoice: { providerId: 'codex', modelId: 'gpt-5-attempt', hostId: 'codex-local' },
    }),
    recordConfirmedIdleChange: () => {},
    read: async () => runningChat,
    live: () => true,
  })

  assert.deepEqual(outcome1, {
    status: 'accepted',
    turnId: 'turn-run-1',
    inputId: 'steer-input-1',
    persistedAccepted: true,
  })
  assert.equal(steerPayloads.length, 1)
  assert.equal(steerPayloads[0].turnId, 'turn-run-1')
  assert.equal(steerPayloads[0].files.expectedModelId, 'gpt-5-attempt')
  assert.equal(book1.data.receipt?.state, 'accepted')
  assert.equal(book1.data.receipt?.action, 'steer')
  assert.equal(book1.data.receipt?.withFiles, true)
  assert.deepEqual(book1.data.receipt?.draft, { text: '', note: '' })
  assert.deepEqual(book1.data.draft, draft1)
  assert.equal(book1.data.acceptedSteers?.at(-1)?.id, 'steer-input-1')
  assert.equal(book1.data.acceptedSteers?.at(-1)?.readBack, false)
  assert.equal(JSON.stringify(Array.from(docs1.store.values())).includes(pngFile.data), false)

  // observe() with existing turnId + matching text/image summary MUST NOT clear receipt or mark readBack=true.
  await observe(book1, {
    ...runningChat,
    turns: [
      {
        id: 'turn-run-1',
        state: 'completed',
        items: [
          { id: 'u0', kind: 'user-message', text: 'start' },
          { id: 'u1', kind: 'user-message', text: 'check this image', attachmentSummary: { images: 1 } },
        ],
      },
    ],
  })
  assert.equal(book1.data.receipt?.state, 'accepted')
  assert.equal(book1.data.acceptedSteers?.at(-1)?.readBack, false)

  // 2. Mismatched inputReceipt or unknown error stays locked in dispatching without auto-retry.
  const docs2 = makeDocsMemory()
  const book2 = await Notebook.open(docs2, SESSION_REF)
  await book2.saveDraft(draft1)
  const wrongReceiptOutcome = await dispatchSteerFilesWithReceipt({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.control'] }),
      turns: {
        steerWithFiles: async () => ({
          ok: true,
          value: {
            action: 'steer',
            session: SESSION_REF,
            turnId: 'turn-run-1',
            inputReceipt: {
              contract: 'cordisx.platform-input-receipt/v1',
              schemaVersion: 1,
              inputId: 'bad-1',
              session: SESSION_REF,
              turnId: 'turn-other',
              action: 'steer',
              status: 'accepted',
            },
          },
        }),
      },
    },
    book: book2,
    chat: runningChat,
    expectedTurnId: 'turn-run-1',
    expectedModelId: 'gpt-5-attempt',
    draft: draft1,
    message: 'check this image',
    files: [pngFile],
  })
  assert.deepEqual(wrongReceiptOutcome, { status: 'unknown', code: 'wrong.receipt' })
  assert.equal(book2.data.receipt?.state, 'dispatching')
  assert.deepEqual(book2.data.draft, draft1)

  // 3. Ended turn, stale turnId, and queue mode all reject cleanly without downgrading or clearing draft.
  const docs3 = makeDocsMemory()
  const book3 = await Notebook.open(docs3, SESSION_REF)
  let steerCalls3 = 0
  const platform3 = {
    status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit', 'turns.control'] }),
    turns: {
      control: async () => {
        throw Error('must-not-call-plain-control')
      },
      steerWithFiles: async () => {
        steerCalls3 += 1
        return { ok: true, value: { action: 'steer', session: SESSION_REF, turnId: 'turn-run-1' } }
      },
    },
  }
  const endedOutcome = await sendSessionWithFiles({
    platform: platform3,
    book: book3,
    target: SESSION_REF,
    source: draft1,
    files: [pngFile],
    mode: 'steer',
    expectedTurnId: 'turn-run-1',
    models: [steerModel],
    resolveLatestForSend: () => ({
      activeChoice: { providerId: 'codex', modelId: 'gpt-5-attempt', hostId: 'codex-local' },
    }),
    recordConfirmedIdleChange: () => {},
    read: async () => ({ ...runningChat, turns: [{ id: 'turn-run-1', state: 'completed', items: [] }] }),
    live: () => true,
  })
  assert.deepEqual(endedOutcome, { status: 'rejected', code: 'turn.ended' })
  const staleOutcome = await sendSessionWithFiles({
    platform: platform3,
    book: book3,
    target: SESSION_REF,
    source: draft1,
    files: [pngFile],
    mode: 'steer',
    expectedTurnId: 'turn-old-0',
    models: [steerModel],
    resolveLatestForSend: () => ({
      activeChoice: { providerId: 'codex', modelId: 'gpt-5-attempt', hostId: 'codex-local' },
    }),
    recordConfirmedIdleChange: () => {},
    read: async () => runningChat,
    live: () => true,
  })
  assert.deepEqual(staleOutcome, { status: 'rejected', code: 'chat.changed' })
  const queueOutcome = await sendSessionWithFiles({
    platform: platform3,
    book: book3,
    target: SESSION_REF,
    source: draft1,
    files: [pngFile],
    mode: 'queue',
    models: [steerModel],
    resolveLatestForSend: () => ({
      activeChoice: { providerId: 'codex', modelId: 'gpt-5-attempt', hostId: 'codex-local' },
    }),
    recordConfirmedIdleChange: () => {},
    read: async () => runningChat,
    live: () => true,
  })
  assert.deepEqual(queueOutcome, { status: 'rejected', code: 'attach.block.running' })
  assert.equal(steerCalls3, 0)
  assert.deepEqual(book3.data.draft, draft1)
  assert.equal(book3.data.receipt, null)
})
