import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'
import { makeDocsMemory, SESSION_REF } from './turn-files-fixtures.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const Popover = ({ trigger, content, open }) => React.createElement('div', null, trigger, open ? content : null)
export const MarkdownEditor = ({ value, placeholder, embedded: _embedded, onValueChange: _onValueChange, ...rest }) => React.createElement('textarea', { value, placeholder, readOnly: true, ...rest })
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value, placeholder, readOnly: true })
`

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url.endsWith('/cordisx/dist/src/ui.js')) {
      return { format: 'module', source: CORDISX_UI_TEST_SHIM, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')

const {
  attachmentExtensionBadge,
  classifyAttachmentKind,
  formatAttachmentSize,
  generatePastedAttachmentName,
  isStagedImageAttachment,
  normalizeAttachmentMediaType,
  removeStagedAttachmentOnHost,
  STAGED_ATTACHMENT_MAX_BYTES,
  STAGED_ATTACHMENTS_MAX_COUNT,
  STAGED_ATTACHMENTS_MAX_TOTAL_BYTES,
  supportsPathBasedAttachments,
  uploadStagedAttachment,
  validateAttachmentCandidate,
} = await import('../src/staged-attachments.ts')
const { StagedAttachmentChips } = await import('../src/staged-attachment-chips.tsx')
const { CreateComposer } = await import('../src/create-composer.tsx')
const { ChatToolbar } = await import('../src/chat-toolbar.tsx')
const { attachmentStrings } = await import('../src/locales-attachments.ts')
const { messages } = await import('../src/locales.ts')
const { createFirstMessage } = await import('../src/create-first-message.ts')
const { sendSessionTextTurn } = await import('../src/chat-send.ts')
const { dispatch, Notebook } = await import('../src/session.ts')

const zh = messages(0)
const en = messages(1)
const tZh = key => zh[key]
const tEn = key => en[key]

function fakeFile({ name, type = '', size, bytes }) {
  const buf = bytes ?? new Uint8Array(Math.min(size ?? 16, 64))
  return {
    name,
    type,
    size: size ?? buf.byteLength,
    async arrayBuffer() {
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    },
  }
}

test('arbitrary file types (PDF, WebP, GIF, code, logs, CSV, ZIP) are accepted with accurate classification', () => {
  const samples = [
    { name: 'report.pdf', type: 'application/pdf', size: 2 * 1024 * 1024, kind: 'pdf', badge: 'PDF', isImage: false },
    { name: 'banner.webp', type: 'image/webp', size: 512_000, kind: 'image', badge: 'WEBP', isImage: true },
    { name: 'demo.gif', type: 'image/gif', size: 1_200_000, kind: 'image', badge: 'GIF', isImage: true },
    { name: 'screenshot.png', type: 'image/png', size: 800_000, kind: 'image', badge: 'PNG', isImage: true },
    { name: 'photo.jpg', type: 'image/jpg', size: 600_000, kind: 'image', badge: 'JPG', isImage: true },
    { name: 'server.log', type: '', size: 4 * 1024 * 1024, kind: 'document', badge: 'LOG', isImage: false },
    { name: 'main.tsx', type: '', size: 42_000, kind: 'code', badge: 'TSX', isImage: false },
    { name: 'metrics.csv', type: 'text/csv', size: 3_500_000, kind: 'data', badge: 'CSV', isImage: false },
    {
      name: 'bundle.zip',
      type: 'application/zip',
      size: 12 * 1024 * 1024,
      kind: 'archive',
      badge: 'ZIP',
      isImage: false,
    },
    { name: 'payload.bin', type: 'application/octet-stream', size: 1024, kind: 'file', badge: 'BIN', isImage: false },
  ]

  for (const sample of samples) {
    const res = validateAttachmentCandidate({
      file: fakeFile(sample),
      existingCount: 0,
      existingTotalBytes: 0,
      allowGeneratedName: false,
      fallbackIndex: 1,
    })
    assert.equal(res.ok, true, `${sample.name} should be accepted`)
    assert.equal(res.isImage, sample.isImage)
    assert.equal(classifyAttachmentKind(res.mediaType, res.name), sample.kind)
    assert.equal(attachmentExtensionBadge(res.name, res.mediaType), sample.badge)
  }

  assert.equal(normalizeAttachmentMediaType('image/jpg', 'a.jpg'), 'image/jpeg')
  assert.equal(isStagedImageAttachment('image/webp'), true)
  assert.equal(isStagedImageAttachment('application/pdf', 'doc.pdf'), false)
  assert.equal(generatePastedAttachmentName('image/webp', 2), 'pasted-image-2.webp')
  assert.equal(generatePastedAttachmentName('image/gif', 3), 'pasted-image-3.gif')
  assert.equal(formatAttachmentSize(512), '512 B')
  assert.equal(formatAttachmentSize(15_360), '15 KB')
  assert.equal(formatAttachmentSize(2.5 * 1024 * 1024), '2.5 MB')
})

test('path-based limits enforce up to 10 files, 25 MiB per file, and 50 MiB total per turn', () => {
  assert.equal(STAGED_ATTACHMENTS_MAX_COUNT, 10)
  assert.equal(STAGED_ATTACHMENT_MAX_BYTES, 25 * 1024 * 1024)
  assert.equal(STAGED_ATTACHMENTS_MAX_TOTAL_BYTES, 50 * 1024 * 1024)

  // 10 files of 5 MiB each = 50 MiB total -> all 10 succeed; 11th fails count-limit.
  let count = 0
  let total = 0
  for (let i = 1; i <= 10; i += 1) {
    const check = validateAttachmentCandidate({
      file: fakeFile({ name: `chunk-${i}.pdf`, type: 'application/pdf', size: 5 * 1024 * 1024 }),
      existingCount: count,
      existingTotalBytes: total,
      allowGeneratedName: false,
      fallbackIndex: i,
    })
    assert.equal(check.ok, true, `file #${i} should fit`)
    count += 1
    total += 5 * 1024 * 1024
  }
  const eleventh = validateAttachmentCandidate({
    file: fakeFile({ name: 'extra.txt', type: 'text/plain', size: 10 }),
    existingCount: count,
    existingTotalBytes: total,
    allowGeneratedName: false,
    fallbackIndex: 11,
  })
  assert.equal(eleventh.ok, false)
  assert.equal(eleventh.error.reason, 'count-limit')

  // Exact 25 MiB passes; 25 MiB + 1 byte fails file-too-large.
  assert.equal(
    validateAttachmentCandidate({
      file: fakeFile({ name: 'big.zip', size: STAGED_ATTACHMENT_MAX_BYTES }),
      existingCount: 0,
      existingTotalBytes: 0,
      allowGeneratedName: false,
      fallbackIndex: 1,
    }).ok,
    true,
  )
  const overPerFile = validateAttachmentCandidate({
    file: fakeFile({ name: 'huge.zip', size: STAGED_ATTACHMENT_MAX_BYTES + 1 }),
    existingCount: 0,
    existingTotalBytes: 0,
    allowGeneratedName: false,
    fallbackIndex: 1,
  })
  assert.equal(overPerFile.ok, false)
  assert.equal(overPerFile.error.reason, 'file-too-large')

  // Two 25 MiB files = 50 MiB passes; third file of 1 byte fails total-too-large.
  const second25 = validateAttachmentCandidate({
    file: fakeFile({ name: 'second.zip', size: STAGED_ATTACHMENT_MAX_BYTES }),
    existingCount: 1,
    existingTotalBytes: STAGED_ATTACHMENT_MAX_BYTES,
    allowGeneratedName: false,
    fallbackIndex: 2,
  })
  assert.equal(second25.ok, true)
  const overTotal = validateAttachmentCandidate({
    file: fakeFile({ name: 'third.log', size: 1 }),
    existingCount: 2,
    existingTotalBytes: STAGED_ATTACHMENTS_MAX_TOTAL_BYTES,
    allowGeneratedName: false,
    fallbackIndex: 3,
  })
  assert.equal(overTotal.ok, false)
  assert.equal(overTotal.error.reason, 'total-too-large')

  // Empty file & traversal names rejected.
  const emptyCheck = validateAttachmentCandidate({
    file: fakeFile({ name: 'empty.log', size: 0 }),
    existingCount: 0,
    existingTotalBytes: 0,
    allowGeneratedName: false,
    fallbackIndex: 1,
  })
  assert.equal(emptyCheck.ok, false)
  assert.equal(emptyCheck.error.reason, 'empty-file')

  const badNameCheck = validateAttachmentCandidate({
    file: fakeFile({ name: '../secret.txt', size: 10 }),
    existingCount: 0,
    existingTotalBytes: 0,
    allowGeneratedName: false,
    fallbackIndex: 1,
  })
  assert.equal(badNameCheck.ok, false)
  assert.equal(badNameCheck.error.reason, 'invalid-name')
})

test('supportsPathBasedAttachments detects new Host vs legacy progressive fallback and uploads raw binary (zero Base64)', async () => {
  const legacyPlatform = {
    status: () => ({ mode: 'read-write', supportedCapabilities: ['turns.submit'] }),
    turns: { submitWithFiles: async () => ({ ok: true, value: { session: SESSION_REF, turnId: 't1' } }) },
  }
  assert.equal(supportsPathBasedAttachments(legacyPlatform), false)

  const uploadedCalls = []
  const removedIds = []
  const modernPlatform = {
    attachments: {
      contract: 'cordisx.platform-attachments/v1',
      schemaVersion: 1,
      limits: {
        maxFileBytes: STAGED_ATTACHMENT_MAX_BYTES,
        maxFilesPerTurn: STAGED_ATTACHMENTS_MAX_COUNT,
        maxTotalBytesPerTurn: STAGED_ATTACHMENTS_MAX_TOTAL_BYTES,
      },
      async upload(input) {
        uploadedCalls.push(input)
        return {
          ok: true,
          attachment: {
            id: 'uuid-1-design.pdf',
            name: input.name,
            path: '/Users/demo/.cordisx/attachments/default/uuid-1-design.pdf',
            mediaType: input.mediaType || 'application/pdf',
            size: 1048576,
            sha256: 'a'.repeat(64),
            isImage: false,
          },
        }
      },
      async remove(input) {
        removedIds.push(input.id)
        return { ok: true, removed: true }
      },
    },
  }
  assert.equal(supportsPathBasedAttachments(modernPlatform), true)

  const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])
  const uploadRes = await uploadStagedAttachment({
    platform: modernPlatform,
    file: fakeFile({ name: 'design.pdf', type: 'application/pdf', bytes }),
    name: 'design.pdf',
    mediaType: 'application/pdf',
  })
  assert.equal(uploadRes.ok, true)
  assert.equal(uploadRes.attachment.path, '/Users/demo/.cordisx/attachments/default/uuid-1-design.pdf')
  assert.equal(uploadedCalls.length, 1)
  assert.ok(uploadedCalls[0].file instanceof Uint8Array, 'must stream raw binary Uint8Array/Blob without Base64')
  assert.deepEqual(Array.from(uploadedCalls[0].file), Array.from(bytes))

  const removed = await removeStagedAttachmentOnHost({ platform: modernPlatform, id: 'uuid-1-design.pdf' })
  assert.equal(removed, true)
  assert.deepEqual(removedIds, ['uuid-1-design.pdf'])

  // HTTP upload fallback contract check (headers match Host Track 1 spec).
  const fetchCalls = []
  const httpRes = await uploadStagedAttachment({
    platform: { attachments: { uploadUrl: '/api/renderer/attachments/upload' } },
    file: fakeFile({ name: '截图 1.webp', type: 'image/webp', bytes: new Uint8Array([1, 2, 3, 4]) }),
    name: '截图 1.webp',
    mediaType: 'image/webp',
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init })
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            ok: true,
            attachment: {
              id: 'u2-shot.webp',
              name: '截图 1.webp',
              path: '/tmp/u2-shot.webp',
              mediaType: 'image/webp',
              size: 4,
              sha256: 'b'.repeat(64),
              isImage: true,
            },
          }
        },
      }
    },
  })
  assert.equal(httpRes.ok, true)
  assert.equal(fetchCalls[0].url, '/api/renderer/attachments/upload')
  assert.equal(fetchCalls[0].init.headers['x-cordisx-attachment-name'], encodeURIComponent('截图 1.webp'))
  assert.equal(fetchCalls[0].init.headers['x-cordisx-attachment-media-type'], 'image/webp')
})

test('StagedAttachmentChips renders 36x36 image thumbnails, file icons, local path tooltips, spinner, and error only on failure', () => {
  const readyImage = {
    status: 'ready',
    localId: 'loc-1',
    previewUrl: 'blob:cordisx/preview-1',
    attachment: {
      id: 'id-1',
      name: 'ui-mock.webp',
      path: '/Users/demo/.cordisx/attachments/default/id-1-ui-mock.webp',
      mediaType: 'image/webp',
      size: 245_760,
      sha256: 'c'.repeat(64),
      isImage: true,
    },
  }
  const readyPdf = {
    status: 'ready',
    localId: 'loc-2',
    attachment: {
      id: 'id-2',
      name: 'architecture.pdf',
      path: '/Users/demo/.cordisx/attachments/default/id-2-architecture.pdf',
      mediaType: 'application/pdf',
      size: 3 * 1024 * 1024,
      sha256: 'd'.repeat(64),
      isImage: false,
    },
  }
  const uploadingLog = {
    status: 'uploading',
    localId: 'loc-3',
    name: 'crash.log',
    mediaType: 'text/plain',
    size: 512_000,
    isImage: false,
  }

  const html = renderToStaticMarkup(
    React.createElement(StagedAttachmentChips, {
      t: tZh,
      items: [readyImage, readyPdf, uploadingLog],
      errors: [],
      dragActive: false,
      busy: false,
      onRemove: () => {},
      onDismissErrors: () => {},
    }),
  )

  assert.match(html, /class="cx-staged-thumb-img" src="blob:cordisx\/preview-1"/)
  assert.match(html, /ui-mock\.webp/)
  assert.match(html, /\/Users\/demo\/\.cordisx\/attachments\/default\/id-1-ui-mock\.webp/)
  assert.match(html, /architecture\.pdf/)
  assert.match(html, /data-file-kind="pdf"/)
  assert.match(html, /PDF/)
  assert.match(html, /3\.0 MB/)
  assert.match(html, /data-uploading="true"/)
  assert.match(html, /cx-staged-spinner/)
  assert.doesNotMatch(html, /cx-staged-error/, 'no inline error banner when errors list is empty')

  const errorHtml = renderToStaticMarkup(
    React.createElement(StagedAttachmentChips, {
      t: tEn,
      items: [],
      errors: [{ name: 'huge.zip', reason: 'file-too-large' }],
      dragActive: true,
      busy: false,
      onRemove: () => {},
      onDismissErrors: () => {},
    }),
  )
  assert.match(errorHtml, /cx-staged-error/)
  assert.match(errorHtml, /huge\.zip/)
  assert.match(errorHtml, /25 MB/)
  assert.match(errorHtml, /cx-staged-drop-banner/)
})

test('composer + menu never shows 192 KB limit string and removes restrictive file input accept in path-based mode', () => {
  const mockController = {
    stagingMode: 'path-based',
    files: [],
    stagedAttachments: [],
    readyStagedAttachments: [],
    stagedUploading: false,
    stagedErrors: [],
    dragActive: false,
    capability: { canSelectText: true, canSelectImages: true },
    steerCapability: { canSteerText: false, canSteerImages: false },
    sendEvaluation: { allowed: true, incompatibleFileIds: [] },
    steerEvaluation: { allowed: true, incompatibleFileIds: [] },
    rejections: [],
    disabledPasteNames: [],
    pasteRejectionBlocked: false,
    reading: false,
    inputRef: { current: null },
    openFilePicker: () => {},
    handleFileInputChange: () => {},
    handlePaste: () => {},
    handleDragEnter: () => {},
    handleDragOver: () => {},
    handleDragLeave: () => {},
    handleDrop: () => {},
    dropZoneProps: {},
    removeFile: () => {},
    removeFiles: () => {},
    removeStagedAttachment: () => {},
    consumeStagedAttachments: () => {},
    dismissStagedErrors: () => {},
    detachLocalFiles: () => {},
    clearFiles: () => {},
    dismissNotices: () => {},
  }

  const createHtml = renderToStaticMarkup(
    React.createElement(CreateComposer, {
      t: tZh,
      models: [{ hostId: 'local', ref: { providerId: 'codex', modelId: 'gpt-5' }, label: 'GPT-5', features: [] }],
      providerFilter: 'codex',
      setProviderFilter: () => {},
      chosen: JSON.stringify(['local', 'codex', 'gpt-5']),
      setChosen: () => {},
      selectedModel: { hostId: 'local', ref: { providerId: 'codex', modelId: 'gpt-5' }, label: 'GPT-5', features: [] },
      choices: { effort: '', fastMode: false, mcp: 'default', names: '' },
      setChoices: () => {},
      cwd: '/tmp/project',
      setCwd: () => {},
      draft: { text: '', note: '' },
      onDraftChange: () => {},
      filesController: mockController,
      busy: false,
      pending: false,
      canCreateAndSend: true,
      onSend: () => {},
    }),
  )

  assert.match(createHtml, /<input[^>]*type="file"[^>]*multiple=""/)
  assert.doesNotMatch(createHtml, /<input[^>]*type="file"[^>]*accept=/, 'file input must allow ANY file type')
  assert.doesNotMatch(createHtml, /192 KB/)
  assert.doesNotMatch(createHtml, /128 KB/)
  assert.equal(tZh('attach.hint.path.files'), '图片与任意文件（按路径引用）')
  assert.equal(tEn('attach.hint.path.files'), 'Images & any files (by path)')

  const toolbarHtml = renderToStaticMarkup(
    React.createElement(ChatToolbar, {
      t: tZh,
      models: [],
      book: { data: {} },
      onSelectionChange: () => {},
      busy: false,
      showNote: false,
      onToggleNote: () => {},
      canAttachFiles: true,
      attachHint: tZh('attach.hint.path.files'),
      onAttachFiles: () => {},
      read: async () => ({}),
      work: async () => {},
      children: null,
    }),
  )
  assert.doesNotMatch(toolbarHtml, /192 KB/)
})

test('createFirstMessage, sendSessionTextTurn, and dispatch forward stagedAttachments cleanly (including empty-text sends & steers)', async () => {
  const staged = [
    {
      id: 'att-1',
      name: 'diagram.webp',
      path: '/Users/demo/.cordisx/attachments/default/att-1-diagram.webp',
      mediaType: 'image/webp',
      size: 120_000,
      sha256: '1'.repeat(64),
      isImage: true,
    },
    {
      id: 'att-2',
      name: 'spec.pdf',
      path: '/Users/demo/.cordisx/attachments/default/att-2-spec.pdf',
      mediaType: 'application/pdf',
      size: 2_500_000,
      sha256: '2'.repeat(64),
      isImage: false,
    },
  ]

  const submitCalls = []
  const controlCalls = []
  const model = { hostId: 'local', ref: { providerId: 'codex', modelId: 'gpt-5' }, label: 'GPT-5', features: [] }
  const sessionSummary = {
    contract: 'cordisx.platform-session-summary/v1',
    schemaVersion: 1,
    ref: SESSION_REF,
    hostId: 'local',
    model: model.ref,
    cwd: '/workspace',
    state: 'active',
    title: 'New chat',
  }
  let currentTurns = []
  const platform = {
    status: () => ({
      mode: 'read-write',
      hostId: 'local',
      supportedCapabilities: ['tasks.create', 'turns.submit', 'turns.control'],
    }),
    tasks: {
      async create() {
        return { ok: true, value: { status: 'created', session: sessionSummary } }
      },
      async read() {
        return {
          ok: true,
          value: { ...sessionSummary, turns: currentTurns },
        }
      },
    },
    turns: {
      async submit(input) {
        submitCalls.push(input)
        return { ok: true, value: { session: input.session, turnId: `turn-${submitCalls.length}` } }
      },
      async control(input) {
        controlCalls.push(input)
        return { ok: true, value: { action: input.action, session: input.session, turnId: input.turnId } }
      },
    },
  }

  // 1. web-chat-new: createFirstMessage with empty text + stagedAttachments
  const docs = makeDocsMemory()
  const journal = await Notebook.open(docs, 'creation-v1')
  const created = await createFirstMessage({
    platform,
    journal,
    model,
    cwd: '/workspace',
    draft: { text: '', note: '' },
    stagedAttachments: staged,
    live: () => true,
  })
  assert.equal(created.status, 'created')
  assert.equal(created.sendError, undefined)
  assert.equal(submitCalls.length, 1)
  assert.equal(submitCalls[0].message, '')
  assert.deepEqual(submitCalls[0].stagedAttachments, staged)

  // 2. web-chat-session: sendSessionTextTurn idle send with text + stagedAttachments
  const sessionDocs = makeDocsMemory()
  const book = await Notebook.open(sessionDocs, SESSION_REF)
  let submittedFlag = false
  await sendSessionTextTurn({
    t: tZh,
    platform,
    documents: sessionDocs,
    book,
    target: SESSION_REF,
    source: { text: 'Please inspect these files', note: '' },
    stagedAttachments: staged,
    mode: 'send',
    models: [model],
    runtimeTargets: [],
    resolveLatestForSend: () => ({ activeChoice: { providerId: 'codex', modelId: 'gpt-5', hostId: 'local' } }),
    recordConfirmedIdleChange: () => {},
    clearPendingAfterContinuation: () => {},
    read: async () => ({ ...sessionSummary, turns: [] }),
    live: () => true,
    onDraftSync: () => {},
    onSubmitted: () => {
      submittedFlag = true
    },
    onError: err => {
      throw new Error(`unexpected error: ${err}`)
    },
  })
  assert.equal(submittedFlag, true)
  assert.equal(submitCalls.length, 2)
  assert.equal(submitCalls[1].message, 'Please inspect these files')
  assert.deepEqual(submitCalls[1].stagedAttachments, staged)

  // 3. web-chat-session: steer running turn with stagedAttachments
  currentTurns = [{ id: 'turn-live-1', state: 'in-progress', items: [] }]
  const steerBook = await Notebook.open(makeDocsMemory(), SESSION_REF)
  await dispatch(
    platform,
    steerBook,
    { ...sessionSummary, turns: currentTurns },
    { text: '', note: '' },
    'steer',
    undefined,
    () => true,
    steerBook.currentDraftEditVersion(),
    staged,
  )
  assert.equal(controlCalls.length, 1)
  assert.equal(controlCalls[0].action, 'steer')
  assert.equal(controlCalls[0].message, '')
  assert.deepEqual(controlCalls[0].stagedAttachments, staged)

  // 4. Plain text dispatch without stagedAttachments keeps exact legacy payload shape (no stagedAttachments key)
  const plainBook = await Notebook.open(makeDocsMemory(), SESSION_REF)
  await dispatch(
    platform,
    plainBook,
    { ...sessionSummary, turns: [] },
    { text: 'hello world', note: '' },
    'send',
  )
  assert.equal(submitCalls.length, 3)
  assert.equal(Object.hasOwn(submitCalls[2], 'stagedAttachments'), false)
})

test('attachment locale keys and CSS stylesheet satisfy CordisX governance rules', () => {
  const keyPattern = /^[a-z0-9][a-z0-9._-]{0,95}$/
  for (const key of Object.keys(attachmentStrings)) {
    assert.match(key, keyPattern, `locale key ${key} must conform to LOCAL_ID_PATTERN`)
  }
  const css = readFileSync(new URL('../src/staged-attachment-chips.css', import.meta.url), 'utf8')
  assert.doesNotMatch(css, /!important/, 'staged-attachment-chips.css must have zero !important')
  assert.match(css, /:focus-visible/, 'staged-attachment-chips.css must include :focus-visible rules')
  assert.match(
    css,
    /prefers-reduced-motion:\s*reduce/,
    'staged-attachment-chips.css must respect prefers-reduced-motion',
  )
  assert.ok(css.split('\n').length <= 250, 'staged-attachment-chips.css must be <= 250 lines')
})
