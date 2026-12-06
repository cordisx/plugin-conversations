import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const { buildSubmitWithFilesPayload, formatTurnMessageWithFiles } = await import('../src/composer-attachments.ts')
const {
  addDraftAnnotation,
  buildWholeMessageAnnotationTarget,
  composeOutgoingDraftWithAnnotations,
  MAX_ANNOTATION_EXCERPT_CHARS,
  removeDraftAnnotation,
  sameAnnotationTarget,
  updateDraftAnnotation,
  validateAnnotationTarget,
} = await import('../src/message-annotations.ts')
const { locateSelectionOffsets, resolveSelectionAnchor } = await import('../src/message-interactions.ts')
const {
  clampContextMenuPosition,
  computeFloatingSelectionPosition,
  partitionMessageActions,
} = await import('../src/message-ui-geometry.ts')
const { Notebook, outgoing } = await import('../src/session.ts')

const SESSION_REF = { providerId: 'openai', remoteSessionId: 'chat-annotations-1' }

const LABELS = {
  noteLabel: 'User annotation',
  sessionLabel: 'Chat',
  messageLabel: 'Message',
  originLabel: 'Origin (display only)',
  excerptLabel: 'Excerpt',
  userRoleLabel: 'User',
  assistantRoleLabel: 'Assistant',
}

function makeMemoryDocs() {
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

test('multi-annotations add, edit, delete, persist, and send once each without altering draft or files', async () => {
  const targetA = {
    sessionRef: SESSION_REF,
    turnId: 'turn-1',
    itemId: 'item-a',
    role: 'assistant-message',
    excerpt: 'First selected paragraph',
    originSummary: 'lark · Alice',
    startOffset: 10,
    endOffset: 34,
  }
  const targetB = {
    sessionRef: SESSION_REF,
    turnId: 'turn-2',
    itemId: 'item-b',
    role: 'user-message',
    excerpt: 'Second selected sentence',
    startOffset: 0,
    endOffset: 24,
  }

  // 1. Add two source-linked annotations independently.
  const added1 = addDraftAnnotation({
    annotations: [],
    comment: 'Clarify the edge case here',
    target: targetA,
    labels: LABELS,
    id: 'ann-1',
  })
  assert.equal(added1.ok, true)
  assert.equal(added1.annotations.length, 1)

  const added2 = addDraftAnnotation({
    annotations: added1.annotations,
    comment: 'Keep this requirement strict',
    target: targetB,
    labels: LABELS,
    id: 'ann-2',
  })
  assert.equal(added2.ok, true)
  assert.equal(added2.annotations.length, 2)

  // 2. Edit only annotation #1 without altering annotation #2 or its source target.
  const edited = updateDraftAnnotation({
    annotations: added2.annotations,
    id: 'ann-1',
    comment: 'Clarify both timeout and retry edge cases',
    labels: LABELS,
  })
  assert.equal(edited.ok, true)
  assert.equal(edited.annotations[0]?.comment, 'Clarify both timeout and retry edge cases')
  assert.equal(edited.annotations[0]?.target?.turnId, 'turn-1')
  assert.equal(edited.annotations[0]?.target?.startOffset, 10)
  assert.equal(edited.annotations[1]?.comment, 'Keep this requirement strict')

  // 3. Persist annotations in Notebook alongside multi-paragraph draft text, reopen, and verify roundtrip.
  const docs = makeMemoryDocs()
  const book = await Notebook.open(docs, SESSION_REF)
  const originalMainText = 'Paragraph one.\n\nParagraph two with exact indentation.'
  await book.saveDraft({ text: originalMainText, note: '' })
  await book.change(d => {
    d.annotations = [...edited.annotations]
  })
  const reopened = await Notebook.open(docs, SESSION_REF)
  assert.deepEqual(reopened.data.draft, { text: originalMainText, note: '' })
  assert.equal(reopened.data.annotations?.length, 2)
  assert.equal(reopened.data.annotations?.[0]?.target?.itemId, 'item-a')
  assert.equal(reopened.data.annotations?.[1]?.target?.itemId, 'item-b')

  // 4. Outgoing with main text carries both retained annotations once each and keeps main paragraphs verbatim.
  const composedBoth = composeOutgoingDraftWithAnnotations({
    draft: reopened.data.draft,
    annotations: reopened.data.annotations ?? [],
    hasFiles: false,
    labels: LABELS,
  })
  assert.equal(composedBoth.ok, true)
  assert.equal(composedBoth.source.text, originalMainText)
  const outboundBoth = outgoing(composedBoth.source)
  assert.ok(outboundBoth.startsWith(`${originalMainText}\n\n[User annotation]\n`))
  assert.equal(outboundBoth.split('Clarify both timeout and retry edge cases').length - 1, 1)
  assert.equal(outboundBoth.split('Keep this requirement strict').length - 1, 1)
  assert.ok(outboundBoth.includes('openai/chat-annotations-1'))
  assert.ok(outboundBoth.includes('turn-1 / item-a [10..34]'))
  assert.ok(outboundBoth.includes('> First selected paragraph'))
  assert.ok(outboundBoth.includes('turn-2 / item-b [0..24]'))
  assert.ok(outboundBoth.includes('> Second selected sentence'))

  // 5. Delete annotation #1 -> count drops to 1, outgoing includes only annotation #2, draft text unchanged.
  const afterDelete = removeDraftAnnotation(edited.annotations, 'ann-1')
  assert.equal(afterDelete.length, 1)
  assert.equal(afterDelete[0]?.id, 'ann-2')

  const composedRemaining = composeOutgoingDraftWithAnnotations({
    draft: { text: originalMainText, note: '' },
    annotations: afterDelete,
    hasFiles: false,
    labels: LABELS,
  })
  assert.equal(composedRemaining.ok, true)
  const outboundRemaining = outgoing(composedRemaining.source)
  assert.equal(outboundRemaining.includes('item-a'), false)
  assert.equal(outboundRemaining.includes('Clarify both timeout'), false)
  assert.equal(outboundRemaining.split('Keep this requirement strict').length - 1, 1)
  assert.ok(outboundRemaining.includes('turn-2 / item-b [0..24]'))

  // 6. Sending with files (including PNG image identity) keeps attachments untouched and serializes annotations once.
  const pngFile = {
    id: 'img-1',
    name: 'diagram.png',
    mediaType: 'image/png',
    byteLength: 8,
    data: 'iVBORw0KGgo=',
  }
  const composedWithFiles = composeOutgoingDraftWithAnnotations({
    draft: { text: '', note: '' },
    annotations: edited.annotations,
    hasFiles: true,
    labels: LABELS,
  })
  assert.equal(composedWithFiles.ok, true)
  assert.equal(composedWithFiles.source.text, '')
  const fileMessage = formatTurnMessageWithFiles(composedWithFiles.source)
  const payload = buildSubmitWithFilesPayload({
    session: SESSION_REF,
    expectedModelId: 'gpt-5',
    message: fileMessage,
    files: [pngFile],
  })
  assert.equal(payload.files.items.length, 1)
  assert.equal(payload.files.items[0]?.name, 'diagram.png')
  assert.equal(payload.files.items[0]?.mediaType, 'image/png')
  assert.equal(payload.message.split('Clarify both timeout and retry edge cases').length - 1, 1)
  assert.equal(payload.message.split('Keep this requirement strict').length - 1, 1)
  assert.ok(payload.message.includes('turn-1 / item-a [10..34]'))
  assert.ok(payload.message.includes('turn-2 / item-b [0..24]'))

  // 7. Sending single and multiple passage annotations without main text serializes each comment and target once.
  const singleOnly = composeOutgoingDraftWithAnnotations({
    draft: { text: '', note: '' },
    annotations: afterDelete,
    hasFiles: false,
    labels: LABELS,
  })
  assert.equal(singleOnly.ok, true)
  assert.equal(singleOnly.source.text, 'Keep this requirement strict')
  const singleOutbound = outgoing(singleOnly.source)
  assert.equal(singleOutbound.split('Keep this requirement strict').length - 1, 1)
  assert.ok(singleOutbound.includes('openai/chat-annotations-1'))
  assert.ok(singleOutbound.includes('turn-2 / item-b [0..24]'))

  const multiOnly = composeOutgoingDraftWithAnnotations({
    draft: { text: '', note: '' },
    annotations: edited.annotations,
    hasFiles: false,
    labels: LABELS,
  })
  assert.equal(multiOnly.ok, true)
  const multiOutbound = outgoing(multiOnly.source)
  assert.equal(multiOutbound.split('Clarify both timeout and retry edge cases').length - 1, 1)
  assert.equal(multiOutbound.split('Keep this requirement strict').length - 1, 1)
  assert.equal(multiOutbound.split('First selected paragraph').length - 1, 1)
  assert.equal(multiOutbound.split('Second selected sentence').length - 1, 1)
  assert.ok(multiOutbound.includes('turn-1 / item-a [10..34]'))
  assert.ok(multiOutbound.includes('turn-2 / item-b [0..24]'))

  // 8. Rejects empty comments, oversized comments, oversized excerpts, and mismatched offset ranges honestly.
  assert.deepEqual(
    addDraftAnnotation({ annotations: edited.annotations, comment: '   ', target: targetA, labels: LABELS }),
    { ok: false, reason: 'empty' },
  )
  assert.deepEqual(
    addDraftAnnotation({
      annotations: edited.annotations,
      comment: 'x'.repeat(2_001),
      target: targetA,
      labels: LABELS,
    }),
    { ok: false, reason: 'limit-length' },
  )
  const oversizedExcerpt = 'a'.repeat(MAX_ANNOTATION_EXCERPT_CHARS + 50)
  assert.deepEqual(
    addDraftAnnotation({
      annotations: [],
      comment: 'Too long passage',
      target: {
        ...targetA,
        excerpt: oversizedExcerpt,
        startOffset: 0,
        endOffset: oversizedExcerpt.length,
      },
      labels: LABELS,
    }),
    { ok: false, reason: 'excerpt-too-long' },
  )
  assert.deepEqual(
    composeOutgoingDraftWithAnnotations({
      draft: { text: '', note: '' },
      annotations: [{
        id: 'truncated-fake',
        comment: 'Claims wider span than excerpt',
        target: {
          ...targetA,
          excerpt: 'short slice',
          startOffset: 0,
          endOffset: 900,
        },
      }],
      hasFiles: false,
      labels: LABELS,
    }),
    { ok: false, reason: 'excerpt-too-long' },
  )

  // 9. Whole-message target preserves well-formed Unicode, trims trailing whitespace, and syncs normalized offsets.
  const longCases = [
    `  ${'z'.repeat(1_200)}  `,
    `${'q'.repeat(799)} word`,
    `${'q'.repeat(799)}😀 after`,
    `  ${'q'.repeat(798)} 😀 after`,
    `${'😀'.repeat(400)} tail`,
    `line1\r\n${'a'.repeat(793)} word`,
  ]
  for (const rawBody of longCases) {
    const normalizedBody = rawBody.replace(/\r\n/gu, '\n')
    const wholeTarget = buildWholeMessageAnnotationTarget({
      sessionRef: SESSION_REF,
      turnId: 'turn-long',
      itemId: 'item-long',
      role: 'assistant-message',
      body: rawBody,
    })
    const checked = validateAnnotationTarget(wholeTarget)
    assert.equal(checked.ok, true)
    assert.equal(checked.target.excerpt.isWellFormed(), true)
    assert.ok(checked.target.excerpt.length > 0 && checked.target.excerpt.length <= MAX_ANNOTATION_EXCERPT_CHARS)
    assert.equal(
      normalizedBody.slice(checked.target.startOffset, checked.target.endOffset),
      checked.target.excerpt,
    )
  }

  // Lone surrogate in an explicit selection is rejected cleanly instead of persisting corrupted text.
  assert.deepEqual(
    validateAnnotationTarget({
      ...targetA,
      excerpt: 'broken\uD83D',
      startOffset: undefined,
      endOffset: undefined,
    }),
    { ok: false, reason: 'excerpt-too-long' },
  )
})

test('repeated selection resolves exact offsets from Range context and falls back honestly on Markdown', async () => {
  // 1. Selecting the 2nd occurrence in plain text proves exact source offsets.
  const plainBody = 'Alpha beta gamma beta delta'
  assert.equal(locateSelectionOffsets(plainBody, 'beta'), undefined)
  const secondPlain = resolveSelectionAnchor(plainBody, 'beta', {
    beforeText: 'Alpha beta gamma ',
    afterText: ' delta',
  })
  assert.deepEqual(secondPlain, {
    startOffset: 17,
    endOffset: 21,
    occurrenceIndex: 2,
    occurrenceCount: 2,
  })
  assert.equal(plainBody.slice(secondPlain.startOffset, secondPlain.endOffset), 'beta')
  assert.deepEqual(
    locateSelectionOffsets(plainBody, 'beta', { beforeText: 'Alpha beta gamma ', afterText: ' delta' }),
    { startOffset: 17, endOffset: 21 },
  )

  // 2. Markdown prose where DOM Range omits blank lines still proves the 2nd occurrence offset accurately.
  const mdProse = '## Summary\n\nFirst branch: retry failed.\n\nSecond branch: retry failed.'
  const secondMd = resolveSelectionAnchor(mdProse, 'retry failed', {
    beforeText: 'SummaryFirst branch: retry failed.Second branch: ',
    afterText: '.',
  })
  assert.equal(secondMd?.startOffset, mdProse.lastIndexOf('retry failed'))
  assert.equal(secondMd?.endOffset, mdProse.lastIndexOf('retry failed') + 'retry failed'.length)
  assert.equal(mdProse.slice(secondMd?.startOffset, secondMd?.endOffset), 'retry failed')

  // 3. Markdown links hiding duplicate source text cannot prove source offsets; never fake rendered coordinates.
  const mdLinks = 'See [foo](https://foo.example) and [foo](https://bar.example) here.'
  const secondLink = resolveSelectionAnchor(mdLinks, 'foo', {
    beforeText: 'See foo and ',
    afterText: ' here.',
  })
  assert.equal(secondLink?.startOffset, undefined)
  assert.equal(secondLink?.endOffset, undefined)
  assert.equal(secondLink?.occurrenceIndex, 2)
  assert.equal(secondLink?.occurrenceCount, 2)
  assert.ok(secondLink?.occurrenceContext?.includes('See foo and'))
  assert.ok(secondLink?.occurrenceContext?.includes('here.'))

  // 4. Adversarial bold match must not hijack occurrence #1 onto occurrence #2's source offset.
  const mdAdversarial = 'foo **beta** bar ... foo beta qux'
  const firstBold = resolveSelectionAnchor(mdAdversarial, 'beta', {
    beforeText: 'foo ',
    afterText: ' bar ... foo beta qux',
  })
  assert.equal(firstBold?.startOffset, undefined)
  assert.equal(firstBold?.endOffset, undefined)
  assert.equal(firstBold?.occurrenceIndex, 1)
  assert.equal(firstBold?.occurrenceCount, 2)

  // 5. Occurrence clues distinguish #1 vs #2, roundtrip through Notebook, and serialize cleanly without fake offsets.
  const firstLink = resolveSelectionAnchor(mdLinks, 'foo', {
    beforeText: 'See ',
    afterText: ' and foo here.',
  })
  const target1 = {
    sessionRef: SESSION_REF,
    turnId: 'turn-md',
    itemId: 'item-md',
    role: 'assistant-message',
    excerpt: 'foo',
    ...firstLink,
  }
  const target2 = {
    sessionRef: SESSION_REF,
    turnId: 'turn-md',
    itemId: 'item-md',
    role: 'assistant-message',
    excerpt: 'foo',
    ...secondLink,
  }
  assert.equal(sameAnnotationTarget(target1, target2), false)

  const added1 = addDraftAnnotation({ annotations: [], comment: 'Check first link', target: target1, labels: LABELS })
  assert.equal(added1.ok, true)
  const added2 = addDraftAnnotation({
    annotations: added1.annotations,
    comment: 'Check second link',
    target: target2,
    labels: LABELS,
  })
  assert.equal(added2.ok, true)

  const docs = makeMemoryDocs()
  const book = await Notebook.open(docs, SESSION_REF)
  await book.change(d => {
    d.annotations = [...added2.annotations]
  })
  const reopened = await Notebook.open(docs, SESSION_REF)
  assert.equal(reopened.data.annotations?.[0]?.target?.occurrenceIndex, 1)
  assert.equal(reopened.data.annotations?.[1]?.target?.occurrenceIndex, 2)
  assert.equal(reopened.data.annotations?.[1]?.target?.startOffset, undefined)

  const composed = composeOutgoingDraftWithAnnotations({
    draft: { text: '', note: '' },
    annotations: reopened.data.annotations ?? [],
    hasFiles: false,
    labels: LABELS,
  })
  assert.equal(composed.ok, true)
  const text = outgoing(composed.source)
  assert.equal(text.split('Check first link').length - 1, 1)
  assert.equal(text.split('Check second link').length - 1, 1)
  assert.ok(text.includes('#1/2'))
  assert.ok(text.includes('#2/2'))
  assert.equal(text.includes('[12..15]'), false)
})

test('message hover partition, context menu clamp, and floating selection layout', () => {
  assert.deepEqual(partitionMessageActions({ hasCodeBlocks: false, canEditAsDraft: false }), {
    primary: ['copy', 'quote', 'comment'],
    overflow: [],
  })
  assert.deepEqual(partitionMessageActions({ hasCodeBlocks: true, canEditAsDraft: true }), {
    primary: ['copy', 'quote', 'comment'],
    overflow: ['copy-code', 'edit-draft'],
  })

  // Context menu clamps inside viewport edges and flips near right/bottom borders.
  assert.deepEqual(
    clampContextMenuPosition({ x: 750, y: 560, width: 180, height: 150, viewportWidth: 800, viewportHeight: 600 }),
    { left: 570, top: 410 },
  )
  assert.deepEqual(
    clampContextMenuPosition({ x: 2, y: 2, width: 180, height: 150, viewportWidth: 800, viewportHeight: 600 }),
    { left: 8, top: 8 },
  )

  // Floating selection bar prefers above selection, flips below near container top, and hides when scrolled out.
  const bounds = { top: 60, bottom: 520, left: 20, right: 780 }
  assert.deepEqual(
    computeFloatingSelectionPosition({
      selectionRect: { top: 220, bottom: 260, left: 300, right: 420 },
      barWidth: 200,
      barHeight: 36,
      viewportWidth: 800,
      viewportHeight: 600,
      containerBounds: bounds,
    }),
    { visible: true, left: 260, top: 176, side: 'top' },
  )
  assert.equal(
    computeFloatingSelectionPosition({
      selectionRect: { top: 68, bottom: 92, left: 40, right: 120 },
      barWidth: 200,
      barHeight: 36,
      viewportWidth: 800,
      viewportHeight: 600,
      containerBounds: bounds,
    }).side,
    'bottom',
  )
  assert.equal(
    computeFloatingSelectionPosition({
      selectionRect: { top: 10, bottom: 40, left: 100, right: 200 },
      barWidth: 200,
      barHeight: 36,
      viewportWidth: 800,
      viewportHeight: 600,
      containerBounds: bounds,
    }).visible,
    false,
  )
})
