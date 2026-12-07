import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { JPEG_BYTES, PNG_BYTES, SESSION_REF, UTF8_BYTES } from './turn-files-fixtures.mjs'

const {
  buildSubmitWithFilesPayload,
  bytesToStandardBase64,
  dispatchTurnWithFiles,
  evaluateStagedFilesForSend,
  evaluateStagedFilesForSteer,
  formatTurnMessageWithFiles,
  hasCallableSteerWithFiles,
  hasCallableSubmitWithFiles,
  isValidStandardBase64,
  resolveTurnFilesCapability,
  resolveTurnSteerFilesCapability,
  stageValidatedFiles,
  TURN_FILE_MAX_BYTES,
  TURN_FILES_CONTRACT_V1,
  TURN_FILES_MAX_TOTAL_BYTES,
  TURN_INPUT_FILES_FEATURE_V1,
  TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1,
  TURN_INPUT_IMAGES_FEATURE_V1,
  TURN_STEER_FILES_FEATURE_V1,
  validateAndEncodeTurnFile,
  validateTurnFileName,
} = await import('../src/composer-attachments.ts')

test('validateTurnFileName and standard padded base64 encoding strictly enforce contract rules', () => {
  assert.equal(validateTurnFileName('notes.txt'), true)
  assert.equal(validateTurnFileName('中文 文件.png'), true)
  assert.equal(validateTurnFileName('a'.repeat(128)), true)
  assert.equal(validateTurnFileName('😀'.repeat(128)), true)

  assert.equal(validateTurnFileName(''), false)
  assert.equal(validateTurnFileName('   '), false)
  assert.equal(validateTurnFileName('a'.repeat(129)), false)
  assert.equal(validateTurnFileName('😀'.repeat(129)), false)
  assert.equal(validateTurnFileName('.'), false)
  assert.equal(validateTurnFileName('..'), false)
  assert.equal(validateTurnFileName('sub/file.txt'), false)
  assert.equal(validateTurnFileName('sub\\file.txt'), false)
  assert.equal(validateTurnFileName('bad\nfile.txt'), false)
  assert.equal(validateTurnFileName('bad\u0000file.txt'), false)

  for (const sample of [UTF8_BYTES, PNG_BYTES, JPEG_BYTES, new Uint8Array([0]), new Uint8Array([1, 2])]) {
    const encoded = bytesToStandardBase64(sample)
    assert.equal(encoded, Buffer.from(sample).toString('base64'))
    assert.equal(isValidStandardBase64(encoded), true)
  }
  assert.equal(isValidStandardBase64('A'.repeat(174_768)), false)
  assert.equal(isValidStandardBase64('data:image/png;base64,iVBORw=='), false)
  assert.equal(isValidStandardBase64('/Users/demo/file.txt'), false)
  assert.equal(isValidStandardBase64('https://example.com/a.png'), false)
  assert.equal(isValidStandardBase64('abc'), false)
  assert.equal(isValidStandardBase64(''), false)
})

test('validateAndEncodeTurnFile and stageValidatedFiles enforce UTF-8, PNG/JPEG magic bytes, count, per-file, and total byte limits', () => {
  const txt = validateAndEncodeTurnFile({
    id: 'f1',
    name: 'readme.txt',
    mimeType: 'text/plain; charset=utf-8',
    bytes: UTF8_BYTES,
  })
  assert.equal(txt.ok, true)
  assert.equal(txt.file.mediaType, 'text/plain')
  assert.equal(txt.file.data, Buffer.from(UTF8_BYTES).toString('base64'))

  const png = validateAndEncodeTurnFile({ id: 'f2', name: 'shot.png', mimeType: 'image/png', bytes: PNG_BYTES })
  assert.equal(png.ok, true)
  assert.equal(png.file.mediaType, 'image/png')

  const jpeg = validateAndEncodeTurnFile({ id: 'f3', name: 'photo.jpg', mimeType: 'image/jpeg', bytes: JPEG_BYTES })
  assert.equal(jpeg.ok, true)
  assert.equal(jpeg.file.mediaType, 'image/jpeg')

  // Unnamed clipboard image receives generated name when allowGeneratedName=true; explicit invalid name is rejected.
  const pastedImg = validateAndEncodeTurnFile({
    id: 'f4',
    name: '',
    mimeType: 'image/png',
    bytes: PNG_BYTES,
    allowGeneratedName: true,
    fallbackIndex: 1,
  })
  assert.equal(pastedImg.ok, true)
  assert.equal(pastedImg.file.name, 'pasted-image-1.png')

  assert.equal(
    validateAndEncodeTurnFile({ id: 'bad1', name: '../escape.txt', mimeType: 'text/plain', bytes: UTF8_BYTES })
      .rejection.reason,
    'invalid-name',
  )
  assert.equal(
    validateAndEncodeTurnFile({ id: 'bad2', name: 'empty.txt', mimeType: 'text/plain', bytes: new Uint8Array(0) })
      .rejection.reason,
    'empty-file',
  )
  assert.equal(
    validateAndEncodeTurnFile({
      id: 'bad3',
      name: 'huge.txt',
      mimeType: 'text/plain',
      bytes: new Uint8Array(TURN_FILE_MAX_BYTES + 1).fill(0x61),
    }).rejection.reason,
    'file-too-large',
  )
  assert.equal(
    validateAndEncodeTurnFile({
      id: 'bad4',
      name: 'broken.txt',
      mimeType: 'text/plain',
      bytes: new Uint8Array([0xff, 0xfe, 0xfd]),
    }).rejection.reason,
    'invalid-utf8',
  )
  assert.equal(
    validateAndEncodeTurnFile({
      id: 'bad5',
      name: 'fake.png',
      mimeType: 'image/png',
      bytes: UTF8_BYTES,
    }).rejection.reason,
    'invalid-image',
  )
  assert.equal(
    validateAndEncodeTurnFile({
      id: 'bad6',
      name: 'doc.pdf',
      mimeType: 'application/pdf',
      bytes: UTF8_BYTES,
    }).rejection.reason,
    'unsupported-type',
  )

  // Boundary: exact 131072 + 65536 = 196608 total succeeds; +1 byte rejects total-too-large while keeping first file.
  const maxOne = new Uint8Array(TURN_FILE_MAX_BYTES).fill(0x61)
  const exactSecond = new Uint8Array(TURN_FILES_MAX_TOTAL_BYTES - TURN_FILE_MAX_BYTES).fill(0x62)
  const overSecond = new Uint8Array(TURN_FILES_MAX_TOTAL_BYTES - TURN_FILE_MAX_BYTES + 1).fill(0x62)

  const exactPair = stageValidatedFiles(
    [],
    [
      { id: 'a', name: 'a.txt', mimeType: 'text/plain', bytes: maxOne },
      { id: 'b', name: 'b.txt', mimeType: 'text/plain', bytes: exactSecond },
    ],
    { allowImages: true },
  )
  assert.equal(exactPair.nextFiles.length, 2)
  assert.equal(exactPair.rejected.length, 0)

  const overTotal = stageValidatedFiles(
    [],
    [
      { id: 'a', name: 'a.txt', mimeType: 'text/plain', bytes: maxOne },
      { id: 'b', name: 'b.txt', mimeType: 'text/plain', bytes: overSecond },
    ],
    { allowImages: true },
  )
  assert.equal(overTotal.nextFiles.length, 1)
  assert.deepEqual(overTotal.rejected, [{ name: 'b.txt', reason: 'total-too-large' }])

  // Max 2 files: 3rd rejected as count-limit; images rejected when allowImages=false.
  const thirdRejected = stageValidatedFiles(
    exactPair.nextFiles,
    [{ id: 'c', name: 'c.txt', mimeType: 'text/plain', bytes: UTF8_BYTES }],
    { allowImages: true },
  )
  assert.equal(thirdRejected.nextFiles.length, 2)
  assert.deepEqual(thirdRejected.rejected, [{ name: 'c.txt', reason: 'count-limit' }])

  const imageBlocked = stageValidatedFiles(
    [],
    [{ id: 'img', name: 'shot.png', mimeType: 'image/png', bytes: PNG_BYTES }],
    { allowImages: false },
  )
  assert.equal(imageBlocked.nextFiles.length, 0)
  assert.deepEqual(imageBlocked.rejected, [{ name: 'shot.png', reason: 'images-unsupported' }])
})

test('capability gating, model switches, running turn, continuation, and single-shot submitWithFiles dispatch fail closed', async () => {
  const textFile =
    validateAndEncodeTurnFile({ id: 't1', name: 'a.txt', mimeType: 'text/plain', bytes: UTF8_BYTES }).file
  const imgFile = validateAndEncodeTurnFile({ id: 'i1', name: 'p.png', mimeType: 'image/png', bytes: PNG_BYTES }).file

  const hostWithoutMethod = {
    turns: { submit: async () => ({ ok: true, value: { session: SESSION_REF, turnId: 't1' } }) },
  }
  const calls = []
  let textSubmitCalls = 0
  const hostWithMethod = {
    status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
    turns: {
      submit: async () => {
        textSubmitCalls += 1
        return { ok: true, value: { session: SESSION_REF, turnId: 'text-only' } }
      },
      submitWithFiles: async input => {
        calls.push(input)
        return { ok: true, value: { session: SESSION_REF, turnId: 'turn-files-1' } }
      },
    },
  }

  assert.equal(hasCallableSubmitWithFiles(hostWithoutMethod), false)
  assert.equal(hasCallableSubmitWithFiles(hostWithMethod), true)

  const modelTextOnly = { ref: { providerId: 'codex', modelId: 'gpt-5-text' }, features: [TURN_INPUT_FILES_FEATURE_V1] }
  const modelTextAndImg = {
    ref: { providerId: 'codex', modelId: 'gpt-5-vision' },
    features: [TURN_INPUT_FILES_FEATURE_V1, TURN_INPUT_IMAGES_FEATURE_V1],
  }
  const modelNoFiles = { ref: { providerId: 'codex', modelId: 'legacy' }, features: [] }

  // Capability matrix
  assert.equal(
    resolveTurnFilesCapability({
      platform: hostWithoutMethod,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: modelTextAndImg,
    }).unavailableReason,
    'host-unsupported',
  )
  assert.equal(
    resolveTurnFilesCapability({
      platform: hostWithMethod,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-only',
      model: modelTextAndImg,
    }).unavailableReason,
    'read-only',
  )
  assert.equal(
    resolveTurnFilesCapability({
      platform: hostWithMethod,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: modelNoFiles,
    }).unavailableReason,
    'model-unsupported',
  )
  assert.deepEqual(
    resolveTurnFilesCapability({
      platform: hostWithMethod,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: modelTextOnly,
    }),
    { canSelectText: true, canSelectImages: false, acceptAttr: 'text/plain,.txt' },
  )

  // Staged image on text-only model blocks cleanly and flags exact incompatible image ID without dropping files.
  const imgEval = evaluateStagedFilesForSend({
    platform: hostWithMethod,
    supportedCapabilities: ['turns.submit'],
    platformMode: 'read-write',
    model: modelTextOnly,
    files: [textFile, imgFile],
  })
  assert.equal(imgEval.allowed, false)
  assert.equal(imgEval.blockReason, 'images-unsupported')
  assert.deepEqual(imgEval.incompatibleFileIds, ['i1'])

  // Running turn & continuation block without dropping files.
  assert.equal(
    evaluateStagedFilesForSend({
      platform: hostWithMethod,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: modelTextAndImg,
      files: [textFile],
      running: true,
    }).blockReason,
    'running-turn',
  )
  assert.equal(
    evaluateStagedFilesForSend({
      platform: hostWithMethod,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: modelTextAndImg,
      files: [textFile],
      continuationPending: true,
    }).blockReason,
    'continuation-pending',
  )

  // Empty message body is valid with files; exact versioned payload is dispatched via submitWithFiles only.
  assert.equal(formatTurnMessageWithFiles({ text: '', note: '' }), '')
  const payload = buildSubmitWithFilesPayload({
    session: SESSION_REF,
    expectedModelId: 'gpt-5-vision',
    message: '',
    files: [textFile, imgFile],
  })
  assert.deepEqual(payload, {
    session: SESSION_REF,
    message: '',
    files: {
      contract: TURN_FILES_CONTRACT_V1,
      schemaVersion: 1,
      expectedModelId: 'gpt-5-vision',
      items: [
        { name: 'a.txt', mediaType: 'text/plain', data: Buffer.from(UTF8_BYTES).toString('base64') },
        { name: 'p.png', mediaType: 'image/png', data: Buffer.from(PNG_BYTES).toString('base64') },
      ],
    },
  })

  const accepted = await dispatchTurnWithFiles({
    platform: hostWithMethod,
    session: SESSION_REF,
    expectedModelId: 'gpt-5-vision',
    message: '',
    files: [textFile, imgFile],
  })
  assert.deepEqual(accepted, { status: 'accepted', turnId: 'turn-files-1' })
  assert.equal(calls.length, 1)
  assert.equal(textSubmitCalls, 0)

  // Definite rejection vs uncertain timeout/thrown outcome (never auto-retries).
  let timeoutAttempts = 0
  const unknownOutcome = await dispatchTurnWithFiles({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
      turns: {
        submitWithFiles: async () => {
          timeoutAttempts += 1
          return { ok: false, error: { code: 'timeout', message: 'timed out' } }
        },
      },
    },
    session: SESSION_REF,
    expectedModelId: 'gpt-5-vision',
    message: '',
    files: [textFile],
  })
  assert.deepEqual(unknownOutcome, { status: 'unknown', code: 'timeout' })
  assert.equal(timeoutAttempts, 1)

  const rejectedOutcome = await dispatchTurnWithFiles({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
      turns: {
        submitWithFiles: async () => ({ ok: false, error: { code: 'permission-denied', message: 'denied' } }),
      },
    },
    session: SESSION_REF,
    expectedModelId: 'gpt-5-vision',
    message: '',
    files: [textFile],
  })
  assert.deepEqual(rejectedOutcome, { status: 'rejected', code: 'permission-denied' })
})

test('resolveTurnFilesCapability enables image selection for turn-input-images-attempt/v1 and preserves legacy Host and non-image adapter limits', () => {
  const hostWithFiles = {
    turns: {
      submitWithFiles: async () => ({ ok: true, value: { session: SESSION_REF, turnId: 'turn-attempt-1' } }),
    },
  }
  const legacyHost = {
    turns: {
      submit: async () => ({ ok: true, value: { session: SESSION_REF, turnId: 'turn-legacy-1' } }),
    },
  }
  const pngFile =
    validateAndEncodeTurnFile({ id: 'img-png', name: 'shot.png', mimeType: 'image/png', bytes: PNG_BYTES }).file
  const jpegFile =
    validateAndEncodeTurnFile({ id: 'img-jpg', name: 'photo.jpg', mimeType: 'image/jpeg', bytes: JPEG_BYTES }).file

  const attemptModels = [
    {
      ref: { providerId: 'codex', modelId: 'unknown-image-capability' },
      features: [TURN_INPUT_FILES_FEATURE_V1, TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1],
    },
    {
      ref: { providerId: 'codex', modelId: 'false-image-capability' },
      features: ['text', TURN_INPUT_FILES_FEATURE_V1, TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1],
    },
    {
      ref: { providerId: 'codex', modelId: 'declared-image-capability' },
      features: [TURN_INPUT_FILES_FEATURE_V1, TURN_INPUT_IMAGES_FEATURE_V1],
    },
  ]

  for (const model of attemptModels) {
    assert.deepEqual(
      resolveTurnFilesCapability({
        platform: hostWithFiles,
        supportedCapabilities: ['turns.submit'],
        platformMode: 'read-write',
        model,
      }),
      {
        canSelectText: true,
        canSelectImages: true,
        acceptAttr: 'text/plain,.txt,image/png,.png,image/jpeg,.jpg,.jpeg',
      },
    )
    assert.deepEqual(
      evaluateStagedFilesForSend({
        platform: hostWithFiles,
        supportedCapabilities: ['turns.submit'],
        platformMode: 'read-write',
        model,
        files: [pngFile, jpegFile],
      }),
      { allowed: true, incompatibleFileIds: [] },
    )
  }

  // Legacy Host without submitWithFiles still fails closed even with attempt feature.
  assert.deepEqual(
    resolveTurnFilesCapability({
      platform: legacyHost,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: attemptModels[0],
    }),
    { canSelectText: false, canSelectImages: false, acceptAttr: '', unavailableReason: 'host-unsupported' },
  )

  // Adapters without image transport remain text-only or file-unsupported.
  const textOnlyAdapter = {
    ref: { providerId: 'codex', modelId: 'text-only-adapter' },
    features: [TURN_INPUT_FILES_FEATURE_V1],
  }
  assert.deepEqual(
    resolveTurnFilesCapability({
      platform: hostWithFiles,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: textOnlyAdapter,
    }),
    { canSelectText: true, canSelectImages: false, acceptAttr: 'text/plain,.txt' },
  )
  assert.deepEqual(
    evaluateStagedFilesForSend({
      platform: hostWithFiles,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: textOnlyAdapter,
      files: [pngFile],
    }),
    { allowed: false, blockReason: 'images-unsupported', incompatibleFileIds: ['img-png'] },
  )
  assert.deepEqual(
    resolveTurnFilesCapability({
      platform: hostWithFiles,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: {
        ref: { providerId: 'acp', modelId: 'attempt-without-files' },
        features: [TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1],
      },
    }),
    { canSelectText: false, canSelectImages: false, acceptAttr: '', unavailableReason: 'model-unsupported' },
  )
})

test('resolveTurnSteerFilesCapability and evaluateStagedFilesForSteer gate running-turn file steer strictly without requiring model image declaration', () => {
  const hostWithSteer = {
    turns: {
      submitWithFiles: async () => ({ ok: true, value: { session: SESSION_REF, turnId: 't-send' } }),
      steerWithFiles: async () => ({ ok: true, value: { action: 'steer', session: SESSION_REF, turnId: 't-run' } }),
    },
  }
  const hostIdleOnly = {
    turns: {
      submitWithFiles: async () => ({ ok: true, value: { session: SESSION_REF, turnId: 't-send' } }),
    },
  }
  const pngFile =
    validateAndEncodeTurnFile({ id: 'steer-img', name: 'shot.png', mimeType: 'image/png', bytes: PNG_BYTES }).file
  const modelSteerAttempt = {
    ref: { providerId: 'codex', modelId: 'codex-attempt' },
    features: [TURN_INPUT_FILES_FEATURE_V1, TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1, TURN_STEER_FILES_FEATURE_V1],
  }
  const modelSteerTextOnly = {
    ref: { providerId: 'codex', modelId: 'codex-text-steer' },
    features: [TURN_INPUT_FILES_FEATURE_V1, TURN_STEER_FILES_FEATURE_V1],
  }
  const modelNoSteerFeature = {
    ref: { providerId: 'codex', modelId: 'codex-idle-only' },
    features: [TURN_INPUT_FILES_FEATURE_V1, TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1],
  }
  const modelInterruptOnly = {
    ref: { providerId: 'acp', modelId: 'acp-interrupt-only' },
    features: [
      TURN_INPUT_FILES_FEATURE_V1,
      TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1,
      TURN_STEER_FILES_FEATURE_V1,
      'interrupt-only/v1',
    ],
  }

  assert.equal(hasCallableSteerWithFiles(hostWithSteer), true)
  assert.equal(hasCallableSteerWithFiles(hostIdleOnly), false)

  // Allowed when Host exposes steerWithFiles, turns.control is granted, turn is active, and model has turn-steer-files/v1 + image attempt.
  assert.deepEqual(
    resolveTurnSteerFilesCapability({
      platform: hostWithSteer,
      supportedCapabilities: ['turns.control'],
      platformMode: 'read-write',
      model: modelSteerAttempt,
    }),
    { canSteerText: true, canSteerImages: true },
  )
  assert.deepEqual(
    evaluateStagedFilesForSteer({
      platform: hostWithSteer,
      supportedCapabilities: ['turns.control'],
      platformMode: 'read-write',
      model: modelSteerAttempt,
      files: [pngFile],
      activeTurnId: 't-run',
    }),
    { allowed: true, incompatibleFileIds: [] },
  )

  // Missing steerWithFiles, missing turn-steer-files/v1, or interrupt-only/v1 blocks with running-turn.
  for (
    const [platform, model] of [
      [hostIdleOnly, modelSteerAttempt],
      [hostWithSteer, modelNoSteerFeature],
      [hostWithSteer, modelInterruptOnly],
    ]
  ) {
    assert.equal(
      evaluateStagedFilesForSteer({
        platform,
        supportedCapabilities: ['turns.submit', 'turns.control'],
        platformMode: 'read-write',
        model,
        files: [pngFile],
        activeTurnId: 't-run',
      }).blockReason,
      'running-turn',
    )
  }

  // Missing turns.control, pending target change, continuation, ended turn, and non-image adapter all fail closed.
  assert.equal(
    evaluateStagedFilesForSteer({
      platform: hostWithSteer,
      supportedCapabilities: ['turns.submit'],
      platformMode: 'read-write',
      model: modelSteerAttempt,
      files: [pngFile],
      activeTurnId: 't-run',
    }).blockReason,
    'permission-missing',
  )
  assert.equal(
    evaluateStagedFilesForSteer({
      platform: hostWithSteer,
      supportedCapabilities: ['turns.control'],
      platformMode: 'read-write',
      model: modelSteerAttempt,
      files: [pngFile],
      activeTurnId: 't-run',
      targetChangePending: true,
    }).blockReason,
    'target-busy',
  )
  assert.equal(
    evaluateStagedFilesForSteer({
      platform: hostWithSteer,
      supportedCapabilities: ['turns.control'],
      platformMode: 'read-write',
      model: modelSteerAttempt,
      files: [pngFile],
      activeTurnId: 't-run',
      continuationPending: true,
    }).blockReason,
    'continuation-pending',
  )
  assert.equal(
    evaluateStagedFilesForSteer({
      platform: hostWithSteer,
      supportedCapabilities: ['turns.control'],
      platformMode: 'read-write',
      model: modelSteerAttempt,
      files: [pngFile],
      activeTurnId: undefined,
    }).blockReason,
    'turn-ended',
  )
  assert.deepEqual(
    evaluateStagedFilesForSteer({
      platform: hostWithSteer,
      supportedCapabilities: ['turns.control'],
      platformMode: 'read-write',
      model: modelSteerTextOnly,
      files: [pngFile],
      activeTurnId: 't-run',
    }),
    { allowed: false, blockReason: 'images-unsupported', incompatibleFileIds: ['steer-img'] },
  )
})
