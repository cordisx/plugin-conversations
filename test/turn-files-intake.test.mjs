import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import {
  deferred,
  makeControlledFile,
  makeDocsMemory,
  PNG_BYTES,
  SESSION_REF,
  UTF8_BYTES,
} from './turn-files-fixtures.mjs'

const {
  evaluateStagedFilesForSend,
  TURN_FILE_MAX_BYTES,
  TURN_INPUT_FILES_FEATURE_V1,
  TURN_INPUT_IMAGES_FEATURE_V1,
  validateAndEncodeTurnFile,
} = await import('../src/composer-attachments.ts')
const { createComposerFileIntakeQueue } = await import('../src/composer-file-queue.ts')
const { executeComposerPaste } = await import('../src/composer-paste.ts')
const { dispatchFilesWithReceipt } = await import('../src/file-receipt.ts')
const { Notebook } = await import('../src/session.ts')

test('createComposerFileIntakeQueue enforces remaining slots and byte budget before arrayBuffer()', async () => {
  const existing = validateAndEncodeTurnFile({
    id: 'existing-1',
    name: 'big.txt',
    mimeType: 'text/plain',
    bytes: new Uint8Array(TURN_FILE_MAX_BYTES).fill(0x61),
  }).file

  const queue = createComposerFileIntakeQueue({
    initialScopeKey: 'session-budget',
    initialFiles: [existing],
  })

  // Remaining slots = 1, remaining total budget = 196608 - 131072 = 65536 bytes.
  const overBudget = makeControlledFile({
    name: 'over.txt',
    type: 'text/plain',
    bytes: new Uint8Array(70_000).fill(0x62),
  })
  const fits = makeControlledFile({
    name: 'fits.txt',
    type: 'text/plain',
    bytes: new Uint8Array(10_000).fill(0x63),
  })
  const excessCount = makeControlledFile({
    name: 'third.txt',
    type: 'text/plain',
    bytes: new Uint8Array(100).fill(0x64),
  })
  const blockedImg = makeControlledFile({
    name: 'shot.png',
    type: 'image/png',
    bytes: PNG_BYTES,
  })

  const result = await queue.enqueue([blockedImg, overBudget, fits, excessCount], {
    allowGeneratedName: false,
    allowImages: false,
  })

  // Only `fits` was read into memory; rejected items were blocked BEFORE calling arrayBuffer().
  assert.equal(blockedImg.readCalls, 0)
  assert.equal(overBudget.readCalls, 0)
  assert.equal(fits.readCalls, 1)
  assert.equal(excessCount.readCalls, 0)
  assert.deepEqual(result.files.map(f => f.name), ['big.txt', 'fits.txt'])
  assert.deepEqual(result.rejected, [
    { name: 'shot.png', reason: 'images-unsupported' },
    { name: 'over.txt', reason: 'total-too-large' },
    { name: 'third.txt', reason: 'count-limit' },
  ])
})

test('createComposerFileIntakeQueue serializes slow/fast concurrent inputs, never resurrects deleted files, and fences cross-session reads', async () => {
  // 1. Concurrent slow picker + fast paste serialize cleanly without overwriting either file.
  const snapshots = []
  const queue = createComposerFileIntakeQueue({
    initialScopeKey: 'session-A',
    onFilesChange: next => snapshots.push(next.map(f => f.name)),
  })

  const slowGate = deferred()
  const fastGate = deferred()
  const slowFile = makeControlledFile({ name: 'slow.txt', type: 'text/plain', bytes: UTF8_BYTES, gate: slowGate })
  const fastFile = makeControlledFile({ name: 'fast.txt', type: 'text/plain', bytes: UTF8_BYTES, gate: fastGate })

  const slowJob = queue.enqueue([slowFile], { allowGeneratedName: false, allowImages: true, makeId: () => 'id-slow' })
  const fastJob = queue.enqueue([fastFile], { allowGeneratedName: true, allowImages: true, makeId: () => 'id-fast' })

  // Even when fastGate resolves before slowGate, serialized execution prevents stale overwrite.
  fastGate.resolve()
  await Promise.resolve()
  assert.equal(fastFile.readCalls, 0)

  slowGate.resolve()
  const [slowRes, fastRes] = await Promise.all([slowJob, fastJob])
  assert.equal(slowRes.stale, false)
  assert.equal(fastRes.stale, false)
  assert.deepEqual(queue.getFiles().map(f => f.name), ['slow.txt', 'fast.txt'])
  assert.deepEqual(snapshots.at(-1), ['slow.txt', 'fast.txt'])

  // 2. Removing an already-staged file while a slow read is awaiting MUST NOT resurrect the deleted file.
  queue.removeFile('id-fast')
  assert.deepEqual(queue.getFiles().map(f => f.name), ['slow.txt'])

  const midGate = deferred()
  const midStarted = deferred()
  const slowIncoming = makeControlledFile({
    name: 'incoming.txt',
    type: 'text/plain',
    bytes: UTF8_BYTES,
    gate: midGate,
    onReadStart: () => midStarted.resolve(),
  })
  const midJob = queue.enqueue([slowIncoming], { allowGeneratedName: false, allowImages: true, makeId: () => 'id-in' })
  // Wait for slowIncoming.arrayBuffer() to be in-flight, then delete `slow.txt`.
  await midStarted.promise
  assert.equal(slowIncoming.readCalls, 1)
  queue.removeFile('id-slow')
  assert.deepEqual(queue.getFiles(), [])

  midGate.resolve()
  await midJob
  assert.deepEqual(queue.getFiles().map(f => f.name), ['incoming.txt'])

  // 3. Switching scope/session while a slow read is in flight discards the old read and lets the new session proceed immediately.
  const oldSessionGate = deferred()
  const oldStarted = deferred()
  const oldSlowFile = makeControlledFile({
    name: 'old-session.txt',
    type: 'text/plain',
    bytes: UTF8_BYTES,
    gate: oldSessionGate,
    onReadStart: () => oldStarted.resolve(),
  })
  const oldJob = queue.enqueue([oldSlowFile], { allowGeneratedName: false, allowImages: true, makeId: () => 'id-old' })
  await oldStarted.promise
  assert.equal(oldSlowFile.readCalls, 1)

  queue.setScope('session-B')
  assert.deepEqual(queue.getFiles(), [])

  const newFastFile = makeControlledFile({ name: 'new-session.txt', type: 'text/plain', bytes: UTF8_BYTES })
  const newRes = await queue.enqueue([newFastFile], {
    allowGeneratedName: false,
    allowImages: true,
    makeId: () => 'id-new',
  })
  assert.equal(newRes.stale, false)
  assert.deepEqual(queue.getFiles().map(f => f.name), ['new-session.txt'])

  // Now resolve the abandoned read from session-A: it must be discarded and never land in session-B.
  oldSessionGate.resolve()
  const oldRes = await oldJob
  assert.equal(oldRes.stale, true)
  assert.deepEqual(queue.getFiles().map(f => f.name), ['new-session.txt'])
})

test('executeComposerPaste stages valid mixed pastes on incompatible targets without gaining send rights or downgrading to plain text, and blocks unstageable pastes until dismissed', async () => {
  const queue = createComposerFileIntakeQueue({ initialScopeKey: 'session-A' })

  const modelNoFiles = { ref: { providerId: 'codex', modelId: 'legacy' }, features: [] }
  const modelTextOnly = { ref: { providerId: 'codex', modelId: 'gpt-5-text' }, features: [TURN_INPUT_FILES_FEATURE_V1] }
  const modelTextAndImg = {
    ref: { providerId: 'codex', modelId: 'gpt-5-vision' },
    features: [TURN_INPUT_FILES_FEATURE_V1, TURN_INPUT_IMAGES_FEATURE_V1],
  }
  const hostNoSubmitWithFiles = {
    turns: { submit: async () => ({ ok: true, value: { session: SESSION_REF, turnId: 't0' } }) },
  }
  const sentPayloads = []
  const hostWithFiles = {
    status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
    turns: {
      submitWithFiles: async input => {
        sentPayloads.push(input)
        return { ok: true, value: { session: SESSION_REF, turnId: 'turn-pasted-1' } }
      },
    },
  }

  // 1. Plain-text paste passes through natively untouched.
  let plainPrevented = false
  const plainRes = await executeComposerPaste({
    queue,
    files: [],
    fallbackFileNames: [],
    hasPlainText: true,
    disabled: false,
    preventDefault: () => {
      plainPrevented = true
    },
  })
  assert.equal(plainRes.outcome.kind, 'plain-text')
  assert.equal(plainPrevented, false)
  assert.equal(plainRes.shouldBlockSendUntilDismissed, false)
  assert.deepEqual(queue.getFiles(), [])

  // 2. Incompatible target (missing turn-input-files/v1) + mixed paste (text + valid UTF-8 file):
  //    stages bytes locally in memory while keeping send strictly blocked (no silent plain-text downgrade).
  let mixedTextPrevented = false
  const pastedTxt = makeControlledFile({ name: 'notes.txt', type: 'text/plain', bytes: UTF8_BYTES })
  const txtPasteRes = await executeComposerPaste({
    queue,
    files: [pastedTxt],
    fallbackFileNames: [],
    hasPlainText: true,
    disabled: false,
    makeId: () => 'paste-txt-1',
    preventDefault: () => {
      mixedTextPrevented = true
    },
  })
  assert.equal(txtPasteRes.outcome.kind, 'enqueue')
  assert.equal(mixedTextPrevented, false)
  assert.equal(txtPasteRes.shouldBlockSendUntilDismissed, false)
  assert.deepEqual(queue.getFiles().map(f => f.name), ['notes.txt'])

  // Sending on incompatible model or Host without submitWithFiles stays strictly blocked.
  const evalNoModelFiles = evaluateStagedFilesForSend({
    platform: hostWithFiles,
    supportedCapabilities: ['turns.submit'],
    platformMode: 'read-write',
    model: modelNoFiles,
    files: queue.getFiles(),
  })
  assert.equal(evalNoModelFiles.allowed, false)
  assert.equal(evalNoModelFiles.blockReason, 'model-unsupported')

  const evalHostMissing = evaluateStagedFilesForSend({
    platform: hostNoSubmitWithFiles,
    supportedCapabilities: ['turns.submit'],
    platformMode: 'read-write',
    model: modelTextAndImg,
    files: queue.getFiles(),
  })
  assert.equal(evalHostMissing.allowed, false)
  assert.equal(evalHostMissing.blockReason, 'host-unsupported')

  // 3. Text-only model + mixed paste of valid PNG stages image locally, blocking send until vision model or removal.
  const pastedPng = makeControlledFile({ name: '', type: 'image/png', bytes: PNG_BYTES })
  const imgPasteRes = await executeComposerPaste({
    queue,
    files: [pastedPng],
    fallbackFileNames: [],
    hasPlainText: true,
    disabled: false,
    makeId: () => 'paste-img-1',
  })
  assert.equal(imgPasteRes.shouldBlockSendUntilDismissed, false)
  assert.deepEqual(queue.getFiles().map(f => f.name), ['notes.txt', 'pasted-image-2.png'])

  const evalTextOnly = evaluateStagedFilesForSend({
    platform: hostWithFiles,
    supportedCapabilities: ['turns.submit'],
    platformMode: 'read-write',
    model: modelTextOnly,
    files: queue.getFiles(),
  })
  assert.equal(evalTextOnly.allowed, false)
  assert.equal(evalTextOnly.blockReason, 'images-unsupported')
  assert.deepEqual(evalTextOnly.incompatibleFileIds, ['paste-img-1'])

  // 4. Switching to compatible vision model on the exact session unlocks real submitWithFiles dispatch.
  const evalCompatible = evaluateStagedFilesForSend({
    platform: hostWithFiles,
    supportedCapabilities: ['turns.submit'],
    platformMode: 'read-write',
    model: modelTextAndImg,
    files: queue.getFiles(),
  })
  assert.deepEqual(evalCompatible, { allowed: true, incompatibleFileIds: [] })

  const docs = makeDocsMemory()
  const book = await Notebook.open(docs, SESSION_REF)
  const sent = await dispatchFilesWithReceipt({
    platform: hostWithFiles,
    book,
    chat: {
      contract: 'cordisx.platform-session/v1',
      schemaVersion: 1,
      ref: SESSION_REF,
      hostId: 'codex-local',
      model: modelTextAndImg.ref,
      cwd: '/workspace',
      state: 'active',
      turns: [],
    },
    expectedModelId: modelTextAndImg.ref.modelId,
    draft: { text: 'pasted caption', note: '' },
    message: 'pasted caption',
    files: queue.getFiles(),
  })
  assert.equal(sent.status, 'accepted')
  assert.equal(sentPayloads.length, 1)
  assert.deepEqual(sentPayloads[0].session, SESSION_REF)
  assert.equal(sentPayloads[0].files.expectedModelId, 'gpt-5-vision')
  assert.deepEqual(sentPayloads[0].files.items.map(i => i.name), ['notes.txt', 'pasted-image-2.png'])

  // Dispatching with a mismatched model ID fails closed without invoking submitWithFiles again.
  const wrongModelBook = await Notebook.open(makeDocsMemory(), SESSION_REF)
  const wrongModelOutcome = await dispatchFilesWithReceipt({
    platform: hostWithFiles,
    book: wrongModelBook,
    chat: {
      contract: 'cordisx.platform-session/v1',
      schemaVersion: 1,
      ref: SESSION_REF,
      hostId: 'codex-local',
      model: modelNoFiles.ref,
      cwd: '/workspace',
      state: 'active',
      turns: [],
    },
    expectedModelId: modelTextAndImg.ref.modelId,
    draft: { text: 'pasted caption', note: '' },
    message: 'pasted caption',
    files: queue.getFiles(),
  })
  assert.deepEqual(wrongModelOutcome, { status: 'rejected', code: 'wrong.model' })
  assert.equal(sentPayloads.length, 1)

  // 5. Explicitly removing files on an incompatible model unblocks plain-text sending while keeping draft.
  queue.removeFile('paste-img-1')
  assert.equal(
    evaluateStagedFilesForSend({
      platform: hostWithFiles,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: modelTextOnly,
      files: queue.getFiles(),
    }).allowed,
    true,
  )
  queue.removeFile('paste-txt-1')
  assert.equal(
    evaluateStagedFilesForSend({
      platform: hostWithFiles,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: modelNoFiles,
      files: queue.getFiles(),
    }).allowed,
    true,
  )

  // 6. Unstageable mixed pastes preserve original draft via preventDefault and require explicit dismissal.
  let pdfPrevented = false
  let blockedFlag = false
  const pdfFile = makeControlledFile({ name: 'report.pdf', type: 'application/pdf', bytes: UTF8_BYTES })
  const pdfRes = await executeComposerPaste({
    queue,
    files: [pdfFile],
    fallbackFileNames: [],
    hasPlainText: true,
    disabled: false,
    preventDefault: () => {
      pdfPrevented = true
    },
    onPasteBlockedChange: blocked => {
      blockedFlag = blocked
    },
  })
  assert.equal(pdfPrevented, true)
  assert.equal(pdfFile.readCalls, 0)
  assert.equal(pdfRes.shouldBlockSendUntilDismissed, true)
  assert.equal(blockedFlag, true)
  assert.deepEqual(pdfRes.rejected, [{ name: 'report.pdf', reason: 'unsupported-type' }])

  // Async content failure (corrupt UTF-8) also enters the dismissible paste-blocked state without staging bytes.
  let utf8Blocked = false
  const corruptTxt = makeControlledFile({
    name: 'broken.txt',
    type: 'text/plain',
    bytes: new Uint8Array([0xff, 0xfe, 0xfd]),
  })
  const corruptRes = await executeComposerPaste({
    queue,
    files: [corruptTxt],
    fallbackFileNames: [],
    hasPlainText: true,
    disabled: false,
    onPasteBlockedChange: blocked => {
      utf8Blocked = blocked
    },
  })
  assert.equal(corruptRes.shouldBlockSendUntilDismissed, true)
  assert.equal(utf8Blocked, true)
  assert.deepEqual(corruptRes.rejected, [{ name: 'broken.txt', reason: 'invalid-utf8' }])
  assert.deepEqual(queue.getFiles(), [])

  // Pasting while composer is disabled/locked preserves original draft and records disabled filenames.
  let disabledPrevented = false
  let disabledNames = []
  const disabledFile = makeControlledFile({ name: 'locked.txt', type: 'text/plain', bytes: UTF8_BYTES })
  const disabledRes = await executeComposerPaste({
    queue,
    files: [disabledFile],
    fallbackFileNames: [],
    hasPlainText: true,
    disabled: true,
    preventDefault: () => {
      disabledPrevented = true
    },
    onDisabledPaste: names => {
      disabledNames = names
    },
  })
  assert.equal(disabledPrevented, true)
  assert.equal(disabledFile.readCalls, 0)
  assert.equal(disabledRes.shouldBlockSendUntilDismissed, true)
  assert.deepEqual(disabledNames, ['locked.txt'])

  // 7. Switching session scope discards staged bytes so files never cross sessions.
  await executeComposerPaste({
    queue,
    files: [makeControlledFile({ name: 'scoped.txt', type: 'text/plain', bytes: UTF8_BYTES })],
    fallbackFileNames: [],
    hasPlainText: false,
    disabled: false,
    makeId: () => 'scoped-1',
  })
  assert.equal(queue.getFiles().length, 1)
  queue.setScope('session-B')
  assert.deepEqual(queue.getFiles(), [])
})
