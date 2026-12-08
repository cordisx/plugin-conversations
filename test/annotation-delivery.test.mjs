import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const { composeOutgoingDraftWithAnnotations, removeDraftAnnotation, updateDraftAnnotation } = await import(
  '../src/message-annotations.ts'
)
const { outgoing } = await import('../src/session.ts')
const labels = {
  noteLabel: 'Comments',
  sessionLabel: 'Chat',
  messageLabel: 'Message',
  originLabel: 'Origin',
  excerptLabel: 'Passage',
  userRoleLabel: 'User',
  assistantRoleLabel: 'Assistant',
}
const annotation = (id, providerId, excerpt) => ({
  id,
  comment: 'comment-' + id,
  target: {
    sessionRef: { providerId, remoteSessionId: 'shared-id' },
    turnId: 'turn-' + id,
    itemId: 'item-' + id,
    role: 'assistant-message',
    excerpt,
    startOffset: 0,
    endOffset: excerpt.length,
  },
})

test('submitting two passage comments without a main message serializes each comment and origin once', () => {
  const items = [annotation('one', 'north', 'first excerpt'), annotation('two', 'south', 'second excerpt')]
  const composed = composeOutgoingDraftWithAnnotations({
    draft: { text: '', note: '' },
    annotations: items,
    hasFiles: false,
    labels,
  })
  assert.equal(composed.ok, true)
  const text = outgoing(composed.source)
  for (const item of items) {
    assert.equal(text.split(item.comment).length - 1, 1)
    assert.ok(text.includes(item.target.sessionRef.providerId + '/shared-id'))
    assert.ok(text.includes(item.target.turnId))
    assert.ok(text.includes(item.target.itemId))
    assert.ok(text.includes(item.target.excerpt))
  }
})

test('editing and deleting individual comments keep the main text, legacy note and surviving passage', () => {
  const first = annotation('one', 'north', 'retain this')
  const second = annotation('two', 'south', 'remove this')
  const draft = Object.freeze({ text: 'unchanged\nmessage', note: 'legacy note' })
  const edit = updateDraftAnnotation({
    annotations: [first, second],
    id: first.id,
    comment: 'corrected comment',
    standaloneNote: draft.note,
    labels,
  })
  assert.equal(edit.ok, true)
  const retained = removeDraftAnnotation(edit.annotations, second.id)
  const composed = composeOutgoingDraftWithAnnotations({ draft, annotations: retained, hasFiles: true, labels })
  assert.equal(composed.ok, true)
  assert.equal(composed.source.text, draft.text)
  const text = outgoing(composed.source)
  assert.ok(text.includes(draft.note))
  assert.ok(text.includes('corrected comment'))
  assert.ok(text.includes(first.target.excerpt))
  for (const gone of [first.comment, second.comment, second.target.excerpt]) assert.ok(!text.includes(gone))
})

test('whole-message anchors ending at whitespace or an emoji boundary remain valid original text', async () => {
  const { buildWholeMessageAnnotationTarget, validateAnnotationTarget } = await import('../src/message-annotations.ts')
  const anchor = annotation('one', 'north', 'passage').target
  for (const body of ['q'.repeat(799) + '还有几句话', 'q'.repeat(799) + ' word', 'q'.repeat(799) + '😀 after']) {
    const target = buildWholeMessageAnnotationTarget({ ...anchor, body })
    const result = validateAnnotationTarget(target)
    assert.equal(result.ok, true)
    assert.ok(result.target.excerpt.isWellFormed())
    assert.ok(result.target.excerpt.length > 0)
    assert.equal(result.target.excerpt, body.slice(result.target.startOffset, result.target.endOffset))
  }
})
