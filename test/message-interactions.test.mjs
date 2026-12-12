import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const {
  appendQuoteToDraft,
  buildCommentNoteText,
  buildSessionTimeline,
  extractFencedCodeBlocks,
  extractMessageCopyBody,
  extractUserMessageHistory,
  formatQuotedExcerpt,
  locateSelectionOffsets,
} = await import('../src/message-interactions.ts')
const {
  EDIT_DRAFT_MAX_CHARS,
  extractHistoricalDraftCandidate,
  persistEditAsDraft,
  planEditAsDraft,
  resolveEditAsDraftConflict,
} = await import('../src/edit-as-draft.ts')
const { extractPastedFileNames, removeStagedTurnFile } = await import('../src/composer-attachments.ts')
const { messages } = await import('../src/locales.ts')
const { serializeMessage } = await import('../src/prefix.ts')
const { Notebook, outgoing } = await import('../src/session.ts')
const {
  clampTimelineCardTop,
  projectTimelineEntryPreview,
  resolveTimelineTickTier,
} = await import('../src/timeline-model.ts')

const SESSION_REF = { providerId: 'codex', remoteSessionId: 'session-42' }
const OTHER_SESSION_REF = { providerId: 'codex', remoteSessionId: 'session-99' }

function makeDocsMemory() {
  const store = new Map()
  return {
    store,
    async load(documentId) {
      const entry = store.get(documentId)
      if (!entry) return { status: 'missing' }
      return {
        status: 'loaded',
        snapshot: { revision: entry.revision, schemaVersion: 1, value: structuredClone(entry.value) },
      }
    },
    async replace(input) {
      const current = store.get(input.documentId)
      const currentRev = current?.revision ?? 0
      if (currentRev !== input.expectedRevision) return { status: 'conflict' }
      const nextRev = currentRev + 1
      store.set(input.documentId, { revision: nextRev, value: structuredClone(input.value) })
      return { status: 'accepted', snapshot: { revision: nextRev } }
    },
  }
}

function makeChat(turns, overrides = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SESSION_REF,
    hostId: 'codex-local',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    cwd: '/workspace',
    state: 'active',
    turns,
    ...overrides,
  }
}

test('extractMessageCopyBody and extractFencedCodeBlocks preserve formatting and separate provenance', () => {
  const prefixed = serializeMessage(
    {
      source: { id: 'lark' },
      sender: { id: 'alice', label: 'Alice' },
      chat: { id: 'dev', label: 'Dev' },
    },
    'Line 1\r\nLine 2',
  )
  const parsed = extractMessageCopyBody(prefixed)
  assert.equal(parsed.literal, false)
  assert.equal(parsed.body, 'Line 1\nLine 2')
  assert.equal(parsed.originSummary, 'lark · Alice (alice) · Dev (dev)')

  const malformedVersion = '@cordisx/message/v99\nbroken'
  const parsedLiteral = extractMessageCopyBody(malformedVersion)
  assert.equal(parsedLiteral.literal, true)
  assert.equal(parsedLiteral.body, malformedVersion)
  assert.equal(parsedLiteral.originSummary, undefined)

  const malformedJson = '@cordisx/message/1 {not-json}\nbody'
  const parsedBadJson = extractMessageCopyBody(malformedJson)
  assert.equal(parsedBadJson.literal, true)
  assert.equal(parsedBadJson.body, malformedJson)
  assert.equal(parsedBadJson.originSummary, undefined)

  const markdown = [
    'Before',
    '```ts',
    'const a = 1',
    '```',
    'Middle',
    '~~~sh',
    'echo hi',
    '~~~',
    '```',
    '   ',
    '```',
  ].join('\n')
  assert.deepEqual(extractFencedCodeBlocks(markdown), ['const a = 1', 'echo hi'])
})

test('quoting and selection-anchored comments preserve drafts, offsets, and verifiable identity', () => {
  const quoted = formatQuotedExcerpt('first line\nsecond line', {
    speakerLabel: 'Assistant',
    originSummary: 'lark · Alice',
  })
  assert.equal(quoted, '> [Assistant · lark · Alice]\n> first line\n> second line')

  // Appending quote preserves existing unsent user draft text.
  assert.equal(
    appendQuoteToDraft('My existing draft   ', quoted),
    `My existing draft\n\n${quoted}\n\n`,
  )
  assert.equal(appendQuoteToDraft('', quoted), `${quoted}\n\n`)

  // Unambiguous selection returns exact offsets; repeated substring stays undefined rather than guessing.
  const body = 'Alpha beta gamma beta delta'
  assert.deepEqual(locateSelectionOffsets(body, 'gamma'), { startOffset: 11, endOffset: 16 })
  assert.equal(locateSelectionOffsets(body, 'beta'), undefined)
  assert.equal(locateSelectionOffsets(body, 'missing'), undefined)

  const note = buildCommentNoteText(
    {
      sessionRef: SESSION_REF,
      turnId: 'turn-3',
      itemId: 'item-7',
      role: 'assistant-message',
      excerpt: 'gamma',
      originSummary: 'lark · Bot',
      startOffset: 11,
      endOffset: 16,
    },
    'Please double-check this line.',
    {
      sessionLabel: 'Chat',
      messageLabel: 'Message',
      originLabel: 'Origin (display only)',
      excerptLabel: 'Excerpt',
      roleLabel: 'Assistant',
    },
  )
  assert.ok(note.includes('Chat: codex / session-42'))
  assert.ok(note.includes('Message: Assistant (turn-3 / item-7 [11..16])'))
  assert.ok(note.includes('Origin (display only): lark · Bot'))
  assert.ok(note.includes('> gamma'))
  assert.ok(note.includes('Please double-check this line.'))

  // Verifies formatted comment note passes canonical outgoing() validation cleanly.
  const payload = outgoing({ text: 'Please revise', note, noteLabel: 'User annotation' })
  assert.ok(payload.includes('[User annotation]'))
  assert.ok(payload.includes('turn-3 / item-7 [11..16]'))
})

test('buildSessionTimeline and extractUserMessageHistory track real turns and history accurately', () => {
  const chat = makeChat([
    {
      id: 't1',
      state: 'completed',
      items: [
        {
          id: 'u1',
          kind: 'user-message',
          text: serializeMessage({ source: { id: 'web' } }, 'First question'),
        },
        { id: 'a1-draft', kind: 'assistant-message', text: 'Interim reply' },
        { id: 'a1', kind: 'assistant-message', text: 'First answer' },
      ],
    },
    {
      id: 't-noise',
      state: 'completed',
      items: [],
    },
    {
      id: 't2',
      state: 'failed',
      items: [
        { id: 'u2', kind: 'user-message', text: 'Second question' },
        { id: 'tool1', kind: 'tool', text: 'npm test' },
        { id: 'unk1', kind: 'unknown', text: '' },
      ],
    },
    {
      id: 't3',
      state: 'in-progress',
      items: [{ id: 'tool2', kind: 'tool', text: 'git status' }],
    },
  ])

  const timeline = buildSessionTimeline(chat)
  assert.equal(timeline.length, 3)
  assert.deepEqual(
    timeline.map(e => ({
      turnId: e.turnId,
      labelKind: e.labelKind,
      snippet: e.snippet,
      replySnippet: e.replySnippet,
      state: e.state,
    })),
    [
      { turnId: 't1', labelKind: 'user', snippet: 'First question', replySnippet: 'First answer', state: 'completed' },
      { turnId: 't2', labelKind: 'user', snippet: 'Second question', replySnippet: undefined, state: 'failed' },
      { turnId: 't3', labelKind: 'tool', snippet: 'git status', replySnippet: undefined, state: 'in-progress' },
    ],
  )
  assert.equal(timeline[1]?.hasToolActivity, true)
  assert.equal(timeline[1]?.hasUnknownActivity, true)

  assert.deepEqual(extractUserMessageHistory(chat), ['First question', 'Second question'])
})

test('timeline model resolves wave tiers, clamps preview cards inside stage bounds, and projects real previews honestly', () => {
  const en = messages(1)
  const t = key => en[key]

  assert.deepEqual(
    [0, 1, 2, 3, 4].map(idx => resolveTimelineTickTier(idx, null)),
    ['rest', 'rest', 'rest', 'rest', 'rest'],
  )
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 8].map(idx => resolveTimelineTickTier(idx, 4)),
    ['rest', '3', '2', '1', '0', '1', '2', '3', 'rest'],
  )
  assert.deepEqual(
    [0, 1, 2, 3, 4].map(idx => resolveTimelineTickTier(idx, 0)),
    ['0', '1', '2', '3', 'rest'],
  )

  assert.equal(clampTimelineCardTop({ anchorY: 16, cardHeight: 100, stageHeight: 500, padding: 10 }), 10)
  assert.equal(clampTimelineCardTop({ anchorY: 250, cardHeight: 100, stageHeight: 500, padding: 10 }), 200)
  assert.equal(clampTimelineCardTop({ anchorY: 490, cardHeight: 100, stageHeight: 500, padding: 10 }), 390)
  assert.equal(clampTimelineCardTop({ anchorY: 40, cardHeight: 140, stageHeight: 120, padding: 10 }), 10)

  const normalPreview = projectTimelineEntryPreview(
    {
      kind: 'turn',
      entryId: 't1',
      turnId: 't1',
      index: 1,
      state: 'completed',
      labelKind: 'user',
      snippet: 'Summarize the API diff',
      replySnippet: 'Three endpoints changed in the latest commit.',
      hasToolActivity: false,
      hasUnknownActivity: false,
    },
    t,
  )
  assert.equal(normalPreview.title, 'Summarize the API diff')
  assert.equal(normalPreview.summary, 'Three endpoints changed in the latest commit.')
  assert.equal(normalPreview.status, undefined)

  const imageStreamingPreview = projectTimelineEntryPreview(
    {
      kind: 'turn',
      entryId: 't2',
      turnId: 't2',
      index: 2,
      state: 'in-progress',
      labelKind: 'user',
      snippet: '',
      replySnippet: 'Inspecting screenshot layout…',
      imageCount: 2,
      hasToolActivity: false,
      hasUnknownActivity: false,
    },
    t,
  )
  assert.equal(imageStreamingPreview.title, `2 ${en['message.images.many']}`)
  assert.equal(imageStreamingPreview.summary, 'Inspecting screenshot layout…')
  assert.equal(imageStreamingPreview.status, en['state.in.progress'])

  const hiddenPeerPreview = projectTimelineEntryPreview(
    {
      kind: 'continuation',
      entryId: 'continuation:outgoing:op-hidden',
      event: {
        eventId: 'continuation:outgoing:op-hidden',
        operationId: 'op-hidden',
        direction: 'outgoing',
        mode: 'linked',
        scope: 'general',
        source: 'host',
        peerVisible: false,
        peerRef: OTHER_SESSION_REF,
        peerDisplay: { runtimeLabel: 'Secret Runtime', serviceLabel: 'Secret Service' },
      },
    },
    t,
  )
  assert.equal(hiddenPeerPreview.title, en['continuation.history.to'])
  assert.ok(hiddenPeerPreview.summary?.includes(en['continuation.history.peer.hidden']))
  assert.equal(hiddenPeerPreview.summary?.includes('session-99'), false)
  assert.equal(hiddenPeerPreview.title.includes('Secret'), false)
})

test('extractHistoricalDraftCandidate parses valid envelopes, keeps invalid prefixes verbatim, and excludes image-only or streaming items', () => {
  const validEnvelope = serializeMessage(
    { source: { id: 'lark' }, sender: { id: 'alice', label: 'Alice' } },
    'Line 1\r\n  Indented line 2\n```ts\nconst x = 1\n```',
  )
  const badPrefix = '@cordisx/message/1 {broken-json}\nKeep verbatim\nLine 2'
  const emptyEnvelope = serializeMessage({ source: { id: 'lark' } }, '   \n\t ')
  const turns = [
    {
      id: 't1',
      state: 'completed',
      items: [
        { id: 'u-env', kind: 'user-message', text: validEnvelope },
        { id: 'u-bad', kind: 'user-message', text: badPrefix },
        { id: 'u-empty-env', kind: 'user-message', text: emptyEnvelope },
        { id: 'u-img-only', kind: 'user-message', text: '', attachmentSummary: { images: 2 } },
        { id: 'u-text-img', kind: 'user-message', text: 'Inspect this diagram', attachmentSummary: { images: 2 } },
        { id: 'a-done', kind: 'assistant-message', text: 'Draft reply\nwith lines' },
        { id: 'tool-1', kind: 'tool', text: 'git diff' },
      ],
    },
    {
      id: 't2',
      state: 'in-progress',
      items: [
        { id: 'u-active', kind: 'user-message', text: 'Still running prompt' },
        { id: 'a-stream', kind: 'assistant-message', text: 'Partial streaming output' },
      ],
    },
  ]
  const chat = makeChat(turns)

  // Valid envelope yields exact multiline body without @cordisx/message/1 prefix (never impersonating origin).
  const fromEnvelope = extractHistoricalDraftCandidate({ chat, turn: turns[0], item: turns[0].items[0] })
  assert.deepEqual(fromEnvelope, {
    sessionRef: SESSION_REF,
    turnId: 't1',
    itemId: 'u-env',
    role: 'user-message',
    text: 'Line 1\n  Indented line 2\n```ts\nconst x = 1\n```',
    literal: false,
    originSummary: 'lark · Alice (alice)',
  })
  assert.equal(fromEnvelope.text.startsWith('@cordisx/message/'), false)

  // Invalid prefix is preserved verbatim without silent rewriting.
  const fromBadPrefix = extractHistoricalDraftCandidate({ chat, turn: turns[0], item: turns[0].items[1] })
  assert.equal(fromBadPrefix?.literal, true)
  assert.equal(fromBadPrefix?.text, badPrefix)
  assert.equal(fromBadPrefix?.originSummary, undefined)

  // Empty envelope body, pure image-only message, tool item, streaming assistant, and oversized text fail closed.
  assert.equal(extractHistoricalDraftCandidate({ chat, turn: turns[0], item: turns[0].items[2] }), undefined)
  assert.equal(extractHistoricalDraftCandidate({ chat, turn: turns[0], item: turns[0].items[3] }), undefined)
  assert.equal(extractHistoricalDraftCandidate({ chat, turn: turns[0], item: turns[0].items[6] }), undefined)
  assert.equal(extractHistoricalDraftCandidate({ chat, turn: turns[1], item: turns[1].items[1] }), undefined)
  assert.equal(
    extractHistoricalDraftCandidate({
      chat,
      turn: turns[0],
      item: { id: 'u-huge', kind: 'user-message', text: 'a'.repeat(EDIT_DRAFT_MAX_CHARS + 1) },
    }),
    undefined,
  )

  // Text + count-only images records omittedImageCount without pretending to restore image files.
  const fromTextImg = extractHistoricalDraftCandidate({ chat, turn: turns[0], item: turns[0].items[4] })
  assert.equal(fromTextImg?.text, 'Inspect this diagram')
  assert.equal(fromTextImg?.omittedImageCount, 2)

  // Settled assistant messages and user messages from active turns are eligible text sources.
  assert.equal(
    extractHistoricalDraftCandidate({ chat, turn: turns[0], item: turns[0].items[5] })?.text,
    'Draft reply\nwith lines',
  )
  assert.equal(
    extractHistoricalDraftCandidate({ chat, turn: turns[1], item: turns[1].items[0] })?.text,
    'Still running prompt',
  )
})

test('edit-as-draft handles empty draft direct focus, non-empty/note/file conflicts, undo, session switch, Notebook CAS conflict, and zero sends', async () => {
  const originalTurn = {
    id: 't1',
    state: 'completed',
    items: [
      {
        id: 'u1',
        kind: 'user-message',
        text: serializeMessage({ source: { id: 'web' }, sender: { id: 'bob' } }, 'Original prompt\nSecond line'),
      },
    ],
  }
  const chat = makeChat([originalTurn])
  const turnsSnapshot = structuredClone(chat.turns)
  const candidate = extractHistoricalDraftCandidate({ chat, turn: originalTurn, item: originalTurn.items[0] })
  assert.ok(candidate)

  // 1. Empty draft enters editor directly and requests focus without confirmation, persisting to authorized Notebook only.
  const docs = makeDocsMemory()
  const book = await Notebook.open(docs, SESSION_REF)
  const emptyPlan = planEditAsDraft({
    activeSessionRef: SESSION_REF,
    candidate,
    currentDraft: { text: '', note: '' },
    hasCommentTarget: false,
    stagedFileCount: 0,
  })
  assert.equal(emptyPlan?.kind, 'apply-directly')
  assert.equal(emptyPlan.shouldFocusComposer, true)
  assert.deepEqual(emptyPlan.nextDraft, { text: 'Original prompt\nSecond line', note: '' })

  const persisted = await persistEditAsDraft({
    book,
    activeSessionRef: SESSION_REF,
    targetSessionRef: candidate.sessionRef,
    nextDraft: emptyPlan.nextDraft,
  })
  assert.deepEqual(persisted, { ok: true })
  assert.deepEqual(book.data.draft, { text: 'Original prompt\nSecond line', note: '' })
  assert.equal(book.data.receipt, null)
  assert.equal(book.data.queue.length, 0)
  // Historical turns & attribution are untouched and zero send receipts/queues were created.
  assert.deepEqual(chat.turns, turnsSnapshot)

  // Same text already in draft returns noop with focus.
  const samePlan = planEditAsDraft({
    activeSessionRef: SESSION_REF,
    candidate,
    currentDraft: { text: 'Original prompt\nSecond line', note: '' },
    hasCommentTarget: false,
    stagedFileCount: 0,
  })
  assert.equal(samePlan?.kind, 'noop-same-draft')
  assert.equal(samePlan?.shouldFocusComposer, true)

  // 2. Non-empty different draft + note prompts instead of silently overwriting, supports cancel / append / undoable replace.
  const existingDraft = { text: 'Work in progress', note: 'Important annotation' }
  const conflictPlan = planEditAsDraft({
    activeSessionRef: SESSION_REF,
    candidate,
    currentDraft: existingDraft,
    hasCommentTarget: false,
    stagedFileCount: 0,
  })
  assert.equal(conflictPlan?.kind, 'confirm-conflict')
  assert.deepEqual(conflictPlan.conflict.reasons, ['draft-text', 'draft-note'])

  assert.deepEqual(
    resolveEditAsDraftConflict({
      activeSessionRef: SESSION_REF,
      conflict: conflictPlan.conflict,
      action: 'cancel',
      currentDraft: existingDraft,
      stagedFileCount: 0,
    }),
    { kind: 'cancelled' },
  )

  const appended = resolveEditAsDraftConflict({
    activeSessionRef: SESSION_REF,
    conflict: conflictPlan.conflict,
    action: 'append',
    currentDraft: existingDraft,
    stagedFileCount: 0,
  })
  assert.equal(appended.kind, 'apply')
  assert.equal(appended.nextDraft.text, 'Work in progress\n\nOriginal prompt\nSecond line')
  assert.equal(appended.nextDraft.note, 'Important annotation')
  assert.equal(appended.clearStagedFiles, false)
  assert.equal(appended.shouldFocusComposer, true)

  assert.deepEqual(
    resolveEditAsDraftConflict({
      activeSessionRef: SESSION_REF,
      conflict: conflictPlan.conflict,
      action: 'append',
      currentDraft: { text: 'x'.repeat(EDIT_DRAFT_MAX_CHARS - 5), note: '' },
      stagedFileCount: 0,
    }),
    { kind: 'rejected', reason: 'draft-too-long' },
  )

  const replaced = resolveEditAsDraftConflict({
    activeSessionRef: SESSION_REF,
    conflict: conflictPlan.conflict,
    action: 'replace-text',
    currentDraft: existingDraft,
    stagedFileCount: 0,
  })
  assert.equal(replaced.kind, 'apply')
  assert.equal(replaced.nextDraft.text, 'Original prompt\nSecond line')
  assert.equal(replaced.nextDraft.note, 'Important annotation')
  assert.deepEqual(replaced.undoSnapshot.draft, existingDraft)
  assert.equal(replaced.shouldFocusComposer, true)

  // Persisting replacement and then undoing via undoSnapshot restores original draft cleanly.
  assert.deepEqual(
    await persistEditAsDraft({
      book,
      activeSessionRef: SESSION_REF,
      targetSessionRef: candidate.sessionRef,
      nextDraft: replaced.nextDraft,
    }),
    { ok: true },
  )
  assert.equal(book.data.draft.text, 'Original prompt\nSecond line')
  assert.deepEqual(
    await persistEditAsDraft({
      book,
      activeSessionRef: SESSION_REF,
      targetSessionRef: replaced.undoSnapshot.sessionRef,
      nextDraft: replaced.undoSnapshot.draft,
    }),
    { ok: true },
  )
  assert.deepEqual(book.data.draft, existingDraft)

  // 3. Staged files trigger explicit conflict so attachments are never silently mis-bound or cleared.
  const fileConflict = planEditAsDraft({
    activeSessionRef: SESSION_REF,
    candidate,
    currentDraft: { text: '', note: '' },
    hasCommentTarget: false,
    stagedFileCount: 1,
  })
  assert.equal(fileConflict?.kind, 'confirm-conflict')
  assert.deepEqual(fileConflict.conflict.reasons, ['staged-files'])
  // Direct replace-text is refused while files are staged; user must append (keep files) or explicitly clear files.
  assert.deepEqual(
    resolveEditAsDraftConflict({
      activeSessionRef: SESSION_REF,
      conflict: fileConflict.conflict,
      action: 'replace-text',
      currentDraft: { text: '', note: '' },
      stagedFileCount: 1,
    }),
    { kind: 'rejected', reason: 'files-must-be-cleared' },
  )
  const keepFilesAppend = resolveEditAsDraftConflict({
    activeSessionRef: SESSION_REF,
    conflict: fileConflict.conflict,
    action: 'append',
    currentDraft: { text: '', note: '' },
    stagedFileCount: 1,
  })
  assert.equal(keepFilesAppend.kind, 'apply')
  assert.equal(keepFilesAppend.clearStagedFiles, false)
  const explicitClearFiles = resolveEditAsDraftConflict({
    activeSessionRef: SESSION_REF,
    conflict: fileConflict.conflict,
    action: 'clear-files-and-load',
    currentDraft: { text: 'old', note: '' },
    stagedFileCount: 1,
  })
  assert.equal(explicitClearFiles.kind, 'apply')
  assert.equal(explicitClearFiles.clearStagedFiles, true)
  assert.equal(explicitClearFiles.nextDraft.text, 'Original prompt\nSecond line')

  // 4. Cross-session refusal: switching sessions never writes or applies another session's message.
  assert.equal(
    planEditAsDraft({
      activeSessionRef: OTHER_SESSION_REF,
      candidate,
      currentDraft: { text: '', note: '' },
      hasCommentTarget: false,
      stagedFileCount: 0,
    }),
    undefined,
  )
  assert.deepEqual(
    resolveEditAsDraftConflict({
      activeSessionRef: OTHER_SESSION_REF,
      conflict: conflictPlan.conflict,
      action: 'append',
      currentDraft: { text: '', note: '' },
      stagedFileCount: 0,
    }),
    { kind: 'rejected', reason: 'session-mismatch' },
  )
  const otherBook = await Notebook.open(docs, OTHER_SESSION_REF)
  assert.deepEqual(
    await persistEditAsDraft({
      book: otherBook,
      activeSessionRef: OTHER_SESSION_REF,
      targetSessionRef: candidate.sessionRef,
      nextDraft: { text: 'leaked', note: '' },
    }),
    { ok: false, code: 'wrong.ref' },
  )
  assert.deepEqual(otherBook.data.draft, { text: '', note: '' })

  // 5. Notebook CAS revision conflict is caught without corrupting local draft state.
  const conflictDocs = {
    load: docs.load,
    replace: async () => ({ status: 'conflict' }),
  }
  const staleBook = await Notebook.open(conflictDocs, SESSION_REF)
  const priorDraft = structuredClone(staleBook.data.draft)
  const conflictSave = await persistEditAsDraft({
    book: staleBook,
    activeSessionRef: SESSION_REF,
    targetSessionRef: SESSION_REF,
    nextDraft: { text: 'overwrite attempt', note: '' },
  })
  assert.deepEqual(conflictSave, { ok: false, code: 'conflict' })
  assert.deepEqual(staleBook.data.draft, priorDraft)
  assert.equal(staleBook.data.receipt, null)
  assert.deepEqual(chat.turns, turnsSnapshot)
})

test('clipboard file inspection and file removal keep plain text untouched and sanitize names', () => {
  assert.deepEqual(extractPastedFileNames({ files: [], items: [{ kind: 'string' }] }), [])
  assert.deepEqual(
    extractPastedFileNames({
      files: [{ name: 'report\n2026.txt' }, { name: 'report\n2026.txt' }, { name: '' }],
    }),
    ['report 2026.txt', 'file-3'],
  )
  assert.equal(
    removeStagedTurnFile([{ id: 'a', name: 'a.txt', mediaType: 'text/plain', byteLength: 3, data: 'YWJj' }], 'a')
      .length,
    0,
  )
})

test('locales and UI source modules honor public API boundaries, real stylesheet imports, and honest capability presentation', async () => {
  const zh = messages(0)
  const en = messages(1)
  const requiredKeys = [
    'activity.compaction',
    'activity.error.event',
    'activity.exit.code',
    'activity.status.declined',
    'activity.unknown.event',
    'activity.unknown.short',
    'activity.unknown.note',
    'timeline.nav',
    'timeline.title',
    'timeline.toggle',
    'timeline.hide',
    'timeline.turn',
    'continuation.history.to',
    'continuation.history.from',
    'continuation.history.fork.to',
    'continuation.history.fork.from',
    'continuation.mode.fork',
    'continuation.scope.cross-runtime',
    'continuation.scope.service',
    'continuation.scope.model',
    'continuation.scope.general',
    'continuation.history.open.destination',
    'continuation.history.open.source',
    'continuation.history.dest.ref',
    'continuation.history.source.ref',
    'continuation.history.peer.hidden',
    'continuation.history.truncated',
    'continuation.history.categories',
    'continuation.history.time',
    'continuation.category.user-text',
    'continuation.category.assistant-text',
    'continuation.history.error.permission',
    'continuation.history.error.navigation',
    'message.actions',
    'message.more',
    'message.copy',
    'message.copy.selection',
    'message.copied',
    'message.copy.code',
    'message.quote',
    'message.quote.selection',
    'message.comment',
    'message.comment.selection',
    'message.comment.target',
    'message.comment.clear',
    'message.comment.session',
    'message.comment.message',
    'message.comment.origin',
    'message.comment.excerpt',
    'annotations.title',
    'annotations.entry',
    'annotations.add',
    'annotations.save',
    'annotations.edit',
    'annotations.delete',
    'annotations.empty',
    'annotations.limit',
    'annotations.excerpt.limit',
    'annotations.general',
    'annotations.source.excerpt',
    'provider.empty',
    'provider.search',
    'provider.search.empty',
    'model.empty',
    'model.search',
    'model.search.empty',
    'search.clear',
    'message.edit.draft',
    'message.edit.draft.conflict.label',
    'message.edit.draft.conflict.draft',
    'message.edit.draft.conflict.files',
    'message.edit.draft.append',
    'message.edit.draft.append.keep.files',
    'message.edit.draft.replace',
    'message.edit.draft.clear.files',
    'message.edit.draft.undo',
    'message.edit.draft.images.omitted',
    'message.selection.actions',
    'message.selection.label',
    'message.origin.provenance.only',
    'message.images.one',
    'message.images.many',
    'message.images.only.a11y',
    'message.images.with.text.a11y',
    'composer.recall.previous',
    'composer.recall.restore',
    'attach.readonly',
    'attach.permission.missing',
    'attach.model.unsupported',
    'attach.hint.text.only',
    'attach.hint.text.images',
    'attach.tray.label',
    'attach.files.label',
    'attach.files.count',
    'attach.remove',
    'attach.memory.note',
    'attach.uncertain',
    'attach.uncertain.reloaded',
    'attach.accepted.pending',
    'attach.accepted.reconcile',
    'attach.reselect.after.reload',
    'attach.paste.blocked.note',
    'attach.paste.disabled',
    'attach.paste.dismiss',
    'attach.reject.name',
    'attach.reject.empty',
    'attach.reject.size',
    'attach.reject.total',
    'attach.reject.count',
    'attach.reject.type',
    'attach.reject.utf8',
    'attach.reject.image',
    'attach.reject.images.unsupported',
    'attach.reject.read',
    'attach.block.host',
    'attach.block.readonly',
    'attach.block.permission',
    'attach.block.model',
    'attach.block.images',
    'attach.block.running',
    'attach.block.continuation',
  ]
  for (const k of requiredKeys) {
    assert.ok(typeof zh[k] === 'string' && zh[k].length > 0, `Missing zh key: ${k}`)
    assert.ok(typeof en[k] === 'string' && en[k].length > 0, `Missing en key: ${k}`)
  }

  const files = await Promise.all([
    readFile(new URL('../src/message-markdown.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/history-activity.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-content.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-interactions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/edit-as-draft.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-edit-as-draft.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-attachments.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-file-queue.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-paste.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/file-receipt.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-composer-files.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-file-tray.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-send.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/session-timeline.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-action-bar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-composer-recall.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-status-tray.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-header.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-turn-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-first-message.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-history.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/continuation-history.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/continuation-event-card.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-continuation-links.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/timeline-model.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/session-timeline.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-annotations.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-message-annotations.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-action-icons.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-context-menu.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/floating-selection-bar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/searchable-menu.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-interactions.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-toolbar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-target-menus.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-ui-geometry.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-turn-item.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-stage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/timeline-index.ts', import.meta.url), 'utf8'),
  ])

  for (const content of files) {
    assert.doesNotMatch(
      content,
      /renderer\/icons|registerSessionReviewPanel|registerRuntimeApprovalButton|requestSessionExecutionReview|edit-message-v1|canEditHistoricalMessage|onEditMessage|eslint-disable|@ts-ignore|as any\b/u,
    )
    assert.doesNotMatch(
      content,
      /import\s*\{[^}]*(PointerEvent|ClipboardEvent)[^}]*\}\s*from\s*'cordisx\/react'/u,
    )
  }

  // Timeline renders for any real entry (including single-turn/continuation) and hides on empty history; CSS never pierces Host .cxr-* classes.
  assert.match(files[13], /entries\.length === 0/u)
  assert.match(files[13], /entry\.kind === 'continuation'/u)
  assert.match(files[22], /import '\.\/message-history\.css'/u)
  assert.match(files[22], /import '\.\/session-timeline\.css'/u)
  assert.match(files[22], /import '\.\/message-interactions\.css'/u)
  assert.doesNotMatch(files[23], /\.cxr-/u)
  assert.doesNotMatch(files[28], /\.cxr-/u)
  assert.doesNotMatch(files[35], /\.cxr-/u)
  assert.doesNotMatch(files[17], /cx-timeline-toggle-btn/u)
  assert.doesNotMatch(files[27], /TIMELINE_TICK_WIDTHS|timelineTickWidthPx/u)
  // Message actions are icon-only hover controls using public cordisx/ui Icon glyphs and shared SearchableMenu pickers.
  assert.doesNotMatch(files[14], /cx-selection-strip/u)
  assert.match(files[18], /FloatingSelectionBar/u)
  assert.match(files[18], /MessageContextMenu/u)
  assert.match(files[19], /ComposerAnnotationsBar/u)
  assert.match(files[31], /from 'cordisx\/ui'/u)
  assert.match(files[31], /host:copy/u)
  assert.match(files[31], /host:edit/u)
  assert.match(files[31], /host:delete/u)
  assert.match(files[31], /host:more/u)
  assert.match(files[31], /host:close/u)
  assert.doesNotMatch(files[34], /type='search'|cx-searchable-menu/u)
  assert.doesNotMatch(files[35], /\.cx-searchable-menu/u)
  assert.match(files[36], /<SearchableMenu\b/u)
  assert.match(files[37], /<SearchableMenu\b/u)
  assert.match(files[25], /data-continuation-id=\{event\.eventId\}/u)
  assert.doesNotMatch(files[24], /Date\.now\(|new Date\(/u)
  // Chat header does not add proactive continuation or refresh buttons.
  assert.doesNotMatch(files[17], /continue\.with|t\('refresh'\)/u)
  // Both chat and create composers wire file selection, paste staging, and paste-blocked guards without intercepting plain text.
  assert.match(files[19], /onPaste=\{composerFiles\.handlePaste\}/u)
  assert.match(files[19], /composerFiles\.pasteRejectionBlocked/u)
  // Edit-as-draft modules never invoke platform send/turn/task mutation APIs.
  assert.doesNotMatch(files[4], /turns\.submit|submitWithFiles|turns\.control|tasks\.create|tasks\.control/u)
  assert.doesNotMatch(files[5], /turns\.submit|submitWithFiles|turns\.control|tasks\.create|tasks\.control/u)
  assert.match(files[19], /onEditAsDraft=\{editAsDraft\.requestEditAsDraft\}/u)
  assert.match(files[16], /cx-draft-conflict/u)
  assert.match(files[16], /conflictFocusRef/u)
  assert.match(`${files[18]}\n${files[39]}`, /extractHistoricalDraftCandidate/u)
  assert.match(files[20], /onPaste=\{filesController\.handlePaste\}/u)
  assert.match(files[20], /filesController\.pasteRejectionBlocked/u)
  assert.match(files[2], /<MarkdownViewer\b/u)
})
