import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-test-shim-review__.mjs', import.meta.url).href

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cordisx/ui') return { url: CORDISX_UI_SHIM_URL, shortCircuit: true }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url === CORDISX_UI_SHIM_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          import React from 'react'
          export const Button = ({ children, ...rest }) => React.createElement('button', { type: 'button', ...rest }, children)
          export const Icon = ({ name, ...rest }) => React.createElement('span', { 'data-icon-name': name, ...rest })
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const {
  addPendingUiReviewComment,
  cleanupUnusedUploadedReviewAttachments,
  clearPendingUiReviewComments,
  clearSentUiReviewComments,
  formatUiReviewCommentsPrompt,
  hasPendingUiReviewScreenshots,
  listPendingUiReviewComments,
  MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION,
  NEW_CHAT_REVIEW_CONVERSATION_KEY,
  prepareReviewCommentAttachmentsForSend,
  removePendingUiReviewComment,
  resolveUiReviewConversationKey,
  restorePendingUiReviewComments,
  spliceUiReviewCommentsIntoText,
  updatePendingUiReviewComment,
} = await import('../src/ui-review-comments.ts')

const { decodeReviewScreenshotDataUrl, submitPaneReviewComment } = await import('../src/conversation-pane-review.ts')
const { parseCodexStructuredUserMessage } = await import('../src/codex-structured-comments.ts')
const { computeChatComposerGuards } = await import('../src/chat-composer-controls.tsx')
const { dispatchComposedChatSend } = await import('../src/use-chat-send.ts')
const { executeOptimisticCreate } = await import('../src/optimistic-create-state.ts')
const { defaults } = await import('../src/create-settings.tsx')
const { Notebook } = await import('../src/session.ts')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`

function createMemoryDocs() {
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
    dump() {
      return Object.fromEntries(rows.entries())
    },
  }
}

function makeTargetState(model) {
  return {
    activeSelection: { providerId: model.ref.providerId, modelId: model.ref.modelId, hostId: model.hostId },
    resolveLatestForSend: () => ({
      latestAppliedEffort: undefined,
      activeChoice: { providerId: model.ref.providerId, modelId: model.ref.modelId, hostId: model.hostId },
    }),
    recordConfirmedIdleChange: () => {},
    clearPendingAfterContinuation: () => {},
  }
}

test('pending UI review comment store isolates per conversation, enforces max 20, and supports edit/remove/clearAll/atomic sent clear', () => {
  assert.equal(resolveUiReviewConversationKey(null), NEW_CHAT_REVIEW_CONVERSATION_KEY)
  assert.equal(resolveUiReviewConversationKey(undefined), 'new-chat')
  assert.equal(resolveUiReviewConversationKey('  '), 'new-chat')
  assert.equal(resolveUiReviewConversationKey('codex:s-1'), 'codex:s-1')

  let state = {}
  const added1 = addPendingUiReviewComment(state, 'codex:s-1', {
    id: 'c1',
    paneId: 'pane-browser',
    paneType: 'browser-cdp',
    paneTitle: 'CDP Browser',
    sourceUrl: 'https://app.example.com/settings',
    selector: 'main > button.save',
    targetLabel: 'Save Button',
    bounds: { x: 10, y: 20, width: 96, height: 32 },
    domSnippet: '<button>Save</button>',
    screenshotDataUrl: SAMPLE_PNG_DATA_URL,
    comment: 'Tighten horizontal padding by 4px',
    createdAt: 1000,
  })
  assert.equal(added1.limitReached, false)
  assert.equal(added1.count, 1)
  state = added1.state

  const added2 = addPendingUiReviewComment(state, 'codex:s-1', {
    id: 'c2',
    paneType: 'desktop-cua',
    paneTitle: 'Desktop Window',
    targetLabel: 'Sidebar Header',
    comment: 'Align title baseline',
    createdAt: 1010,
  })
  state = added2.state

  const addedOther = addPendingUiReviewComment(state, 'codex:s-2', {
    id: 'c-other',
    paneType: 'browser-cdp',
    paneTitle: 'Other Tab',
    comment: 'Belongs strictly to conv 2',
    createdAt: 1020,
  })
  state = addedOther.state

  // Strict per-conversation isolation
  assert.deepEqual(listPendingUiReviewComments(state, 'codex:s-1').map(c => c.id), ['c1', 'c2'])
  assert.deepEqual(listPendingUiReviewComments(state, 'codex:s-2').map(c => c.id), ['c-other'])
  assert.deepEqual(listPendingUiReviewComments(state, 'new-chat'), [])
  assert.equal(hasPendingUiReviewScreenshots(listPendingUiReviewComments(state, 'codex:s-1')), true)
  assert.equal(hasPendingUiReviewScreenshots(listPendingUiReviewComments(state, 'codex:s-2')), false)

  // Edit comment updates text and updatedAt without touching other items
  state = updatePendingUiReviewComment(state, 'codex:s-1', 'c1', 'Tighten horizontal padding by 6px', 2000)
  const edited = listPendingUiReviewComments(state, 'codex:s-1')[0]
  assert.equal(edited.comment, 'Tighten horizontal padding by 6px')
  assert.equal(edited.updatedAt, 2000)
  // Empty edit is ignored
  state = updatePendingUiReviewComment(state, 'codex:s-1', 'c1', '   ', 3000)
  assert.equal(listPendingUiReviewComments(state, 'codex:s-1')[0].comment, 'Tighten horizontal padding by 6px')

  // Filtered clearAll removes only matching paneType
  const filteredCleared = clearPendingUiReviewComments(state, 'codex:s-1', { paneType: 'desktop-cua' })
  assert.deepEqual(listPendingUiReviewComments(filteredCleared, 'codex:s-1').map(c => c.id), ['c1'])
  assert.deepEqual(listPendingUiReviewComments(filteredCleared, 'codex:s-2').map(c => c.id), ['c-other'])

  // Remove single comment
  const afterRemove = removePendingUiReviewComment(state, 'codex:s-1', 'c1')
  assert.deepEqual(listPendingUiReviewComments(afterRemove, 'codex:s-1').map(c => c.id), ['c2'])

  // Atomic sent-ID clear preserves comments added concurrently while send was in flight
  const addedConcurrent = addPendingUiReviewComment(state, 'codex:s-1', {
    id: 'c3-concurrent',
    paneType: 'browser-cdp',
    paneTitle: 'CDP Browser',
    comment: 'Added while send in flight',
    createdAt: 2500,
  }).state
  const afterSentClear = clearSentUiReviewComments(addedConcurrent, 'codex:s-1', ['c1', 'c2'])
  assert.deepEqual(listPendingUiReviewComments(afterSentClear, 'codex:s-1').map(c => c.id), ['c3-concurrent'])
  assert.deepEqual(listPendingUiReviewComments(afterSentClear, 'codex:s-2').map(c => c.id), ['c-other'])

  // Restore preserves concurrent additions without duplicating
  const restored = restorePendingUiReviewComments(afterSentClear, 'codex:s-1', [
    listPendingUiReviewComments(state, 'codex:s-1')[0],
  ])
  assert.deepEqual(listPendingUiReviewComments(restored, 'codex:s-1').map(c => c.id), ['c1', 'c3-concurrent'])

  // Clear all for conversation
  const clearedAll = clearPendingUiReviewComments(state, 'codex:s-1')
  assert.equal(listPendingUiReviewComments(clearedAll, 'codex:s-1').length, 0)
  assert.equal(listPendingUiReviewComments(clearedAll, 'codex:s-2').length, 1)

  // Max 20 per conversation enforced
  let cappedState = {}
  for (let i = 0; i < MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION; i += 1) {
    const res = addPendingUiReviewComment(cappedState, 'conv-cap', {
      id: `cap-${i}`,
      paneType: 'browser-cdp',
      paneTitle: 'Browser',
      comment: `Note ${i}`,
    })
    assert.equal(res.limitReached, false)
    cappedState = res.state
  }
  const overflow = addPendingUiReviewComment(cappedState, 'conv-cap', {
    paneType: 'browser-cdp',
    paneTitle: 'Browser',
    comment: 'Note 21',
  })
  assert.equal(overflow.limitReached, true)
  assert.equal(overflow.count, 20)
})

test('submitPaneReviewComment draft mode never mutates composer text, quotes, files, or focus; send mode enqueues and triggers unified send', async () => {
  let store = {}
  const draftCounts = []
  let sentNotified = 0
  let sendTriggeredWithPending = 0

  const draftRes = await submitPaneReviewComment(
    {
      paneType: 'browser-cdp',
      paneTitle: 'CDP Browser',
      sourceUrl: 'http://localhost:3000',
      selector: 'header > button.annotate',
      targetLabel: 'Annotate Button',
      screenshotDataUrl: SAMPLE_PNG_DATA_URL,
      comment: 'Add badge counter here',
      mode: 'draft',
    },
    {
      enqueue: item => {
        const res = addPendingUiReviewComment(store, 'conv-1', item)
        store = res.state
        return res
      },
      onDraftAdded: count => draftCounts.push(count),
      onSent: () => {
        sentNotified += 1
      },
    },
    { paneId: 'pane-1' },
  )

  assert.equal(draftRes.mode, 'draft')
  assert.equal(draftRes.added, true)
  assert.equal(draftRes.sent, false)
  assert.equal(draftRes.count, 1)
  assert.deepEqual(draftCounts, [1])
  assert.equal(sentNotified, 0)
  assert.equal(listPendingUiReviewComments(store, 'conv-1')[0]?.paneId, 'pane-1')

  const sendRes = await submitPaneReviewComment(
    {
      paneType: 'browser-cdp',
      paneTitle: 'CDP Browser',
      selector: 'section.header',
      comment: 'Fix header spacing right now',
      mode: 'send',
    },
    {
      enqueue: item => {
        const res = addPendingUiReviewComment(store, 'conv-1', item)
        store = res.state
        return res
      },
      triggerSend: async () => {
        // Unified send sees BOTH the previously queued draft comment AND the just-enqueued comment synchronously!
        sendTriggeredWithPending = listPendingUiReviewComments(store, 'conv-1').length
        return true
      },
      onDraftAdded: count => draftCounts.push(count),
      onSent: () => {
        sentNotified += 1
      },
    },
  )

  assert.equal(sendRes.mode, 'send')
  assert.equal(sendRes.added, true)
  assert.equal(sendRes.sent, true)
  assert.equal(sendTriggeredWithPending, 2)
  assert.equal(sentNotified, 1)
  assert.deepEqual(draftCounts, [1])
})

test('computeChatComposerGuards enables empty-composer send with pending review comments, blocks MCP direct, and guards running queue with screenshots', () => {
  const baseInput = {
    draft: { text: '', note: '' },
    book: { data: { receipt: null, modelChange: null, continuation: null, queue: [], creationUnverified: false } },
    chat: { state: 'active' },
    hasSelectedModel: true,
    quoteCount: 0,
    annotationCount: 0,
    fileRefCount: 0,
    files: {
      files: [],
      readyStagedAttachments: [],
      reading: false,
      stagedUploading: false,
      pasteRejectionBlocked: false,
      sendEvaluation: { allowed: true },
      steerEvaluation: { allowed: true },
    },
    busy: false,
    running: false,
    resumeNeeded: false,
    canControlTasks: true,
  }

  // Empty composer without review comments: submit disabled, MCP direct allowed
  const empty = computeChatComposerGuards({ ...baseInput, reviewCommentCount: 0, hasReviewScreenshots: false })
  assert.equal(empty.hasOutgoingContent, false)
  assert.equal(empty.submitDisabled, true)
  assert.equal(empty.canSendMcpDirect, true)

  // Empty composer WITH pending review comments: submit ENABLED, MCP direct DISABLED
  const withComments = computeChatComposerGuards({ ...baseInput, reviewCommentCount: 2, hasReviewScreenshots: true })
  assert.equal(withComments.hasOutgoingContent, true)
  assert.equal(withComments.submitDisabled, false)
  assert.equal(withComments.canSendMcpDirect, false)

  // Running turn WITH text-only review comments: queue allowed (submitDisabled false)
  const runningTextOnly = computeChatComposerGuards({
    ...baseInput,
    running: true,
    reviewCommentCount: 1,
    hasReviewScreenshots: false,
  })
  assert.equal(runningTextOnly.hasOutgoingContent, true)
  assert.equal(runningTextOnly.submitDisabled, false)

  // Running turn WITH screenshot review comments: queue BLOCKED so crop screenshots are never dropped!
  const runningWithShot = computeChatComposerGuards({
    ...baseInput,
    running: true,
    reviewCommentCount: 1,
    hasReviewScreenshots: true,
  })
  assert.equal(runningWithShot.hasOutgoingContent, true)
  assert.equal(runningWithShot.submitDisabled, true)
  assert.equal(runningWithShot.steerDisabled, false)
})

test('spliceUiReviewCommentsIntoText produces # UI review comments: envelope parsed cleanly by parseCodexStructuredUserMessage', () => {
  const items = [
    {
      id: 'r1',
      conversationKey: 'conv-1',
      createdAt: 1000,
      paneType: 'browser-cdp',
      paneTitle: 'CDP Browser',
      sourceUrl: 'https://preview.local/dashboard',
      selector: 'header.toolbar > button.annotate-btn',
      targetLabel: '批注模式按钮',
      bounds: { x: 820, y: 12, width: 32, height: 32 },
      domSnippet: '<button class="annotate-btn">批注</button>',
      computedStyles: { 'border-radius': '8px', padding: '0 8px' },
      screenshotDataUrl: SAMPLE_PNG_DATA_URL,
      comment: '右上角需要加一个数字角标。',
    },
    {
      id: 'r2',
      conversationKey: 'conv-1',
      createdAt: 1005,
      paneType: 'browser-cdp',
      paneTitle: 'CDP Browser',
      sourceUrl: 'https://preview.local/dashboard',
      selector: 'section.review-banner',
      targetLabel: '顶部批注区域',
      comment: '点击后应展开查看和编辑所有批注详情。\n支持单条删除。',
    },
  ]

  // Comments-only send (empty composer text)
  const onlyComments = spliceUiReviewCommentsIntoText('', items)
  assert.ok(onlyComments.startsWith('# UI review comments:'))
  assert.ok(!onlyComments.includes('# User request:'))

  const parsedOnly = parseCodexStructuredUserMessage(onlyComments)
  assert.ok(parsedOnly)
  assert.equal(parsedOnly.comments.length, 2)
  assert.equal(parsedOnly.comments[0]?.targetBadge, 'button')
  assert.equal(parsedOnly.comments[0]?.targetDetail, 'header.toolbar > button.annotate-btn')
  assert.equal(parsedOnly.comments[0]?.pageUrl, 'https://preview.local/dashboard')
  assert.equal(parsedOnly.comments[0]?.targetText, '批注模式按钮')
  assert.equal(parsedOnly.comments[0]?.hasMarkerScreenshot, true)
  assert.equal(parsedOnly.comments[0]?.text, '右上角需要加一个数字角标。')
  assert.equal(parsedOnly.comments[1]?.targetBadge, 'section')
  assert.equal(parsedOnly.comments[1]?.text, '点击后应展开查看和编辑所有批注详情。\n支持单条删除。')
  assert.equal(parsedOnly.requestText, '')

  // Comments + user-typed text
  const withRequest = spliceUiReviewCommentsIntoText('请顺手补齐单测。', items)
  assert.ok(withRequest.includes('\n\n# User request:\n请顺手补齐单测。'))
  const parsedWithReq = parseCodexStructuredUserMessage(withRequest)
  assert.ok(parsedWithReq)
  assert.equal(parsedWithReq.comments.length, 2)
  assert.equal(parsedWithReq.requestText, '请顺手补齐单测。')
  assert.equal(formatUiReviewCommentsPrompt([]), '')
})

test('dispatchComposedChatSend uploads crop screenshots on send (without enqueueExternalFiles), consumes only composer staged IDs, clears only sent IDs, and cleans up on failure', async () => {
  const docs = createMemoryDocs()
  const ref = { providerId: 'codex', remoteSessionId: 's-review-1' }
  const model = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    hostId: 'h1',
    ref: { providerId: 'codex', modelId: 'gpt-5' },
    label: 'GPT-5',
    features: [],
  }
  const projection = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref,
    hostId: 'h1',
    model: model.ref,
    title: 'Review Chat',
    state: 'active',
    cwd: '/tmp/app',
    turns: [],
  }
  const book = await Notebook.open(docs, ref)

  let enqueueExternalCalls = 0
  const consumedComposerIds = []
  const uploadedIds = []
  const removedIds = []
  const submittedCalls = []
  let shouldFailSubmit = false

  const platform = {
    status: () => ({
      hostId: 'h1',
      mode: 'read-write',
      supportedCapabilities: ['tasks.content.read', 'tasks.control', 'turns.submit', 'turns.control'],
    }),
    attachments: {
      contract: 'cordisx.platform-attachments/v1',
      schemaVersion: 1,
      upload: async ({ name, mediaType, file }) => {
        const id = `att-review-${uploadedIds.length + 1}`
        uploadedIds.push(id)
        return {
          ok: true,
          attachment: {
            id,
            name,
            path: `/tmp/uploads/${id}-${name}`,
            mediaType: mediaType ?? 'image/png',
            size: file.size ?? file.byteLength ?? 68,
            sha256: 'abc',
            isImage: true,
          },
        }
      },
      remove: async ({ id }) => {
        removedIds.push(id)
        return { ok: true, removed: true }
      },
    },
    tasks: {
      read: async () => ({ ok: true, value: projection }),
    },
    turns: {
      submit: async input => {
        submittedCalls.push(input)
        if (shouldFailSubmit) {
          return { ok: false, error: { code: 'invalid-request', message: 'fail' } }
        }
        return {
          ok: true,
          value: {
            session: ref,
            turnId: 't-1',
          },
        }
      },
    },
  }

  let reviewStore = addPendingUiReviewComment({}, 'codex:s-review-1', {
    id: 'rc-1',
    paneType: 'browser-cdp',
    paneTitle: 'CDP Browser',
    selector: 'main > h1',
    targetLabel: 'Title',
    screenshotDataUrl: SAMPLE_PNG_DATA_URL,
    comment: 'Make font-weight 600',
  }).state

  const composerOwnedAttachment = {
    id: 'att-composer-1',
    name: 'spec.md',
    path: '/tmp/uploads/spec.md',
    mediaType: 'text/markdown',
    size: 120,
    sha256: 'def',
    isImage: false,
  }

  const composerFiles = {
    stagingMode: 'path-based',
    files: [],
    readyStagedAttachments: [composerOwnedAttachment],
    capability: { canSelectText: true, canSelectImages: true },
    steerCapability: { canSteerText: true, canSteerImages: true },
    enqueueExternalFiles: async () => {
      enqueueExternalCalls += 1
      return { attached: true }
    },
    consumeStagedAttachments: ids => consumedComposerIds.push(...ids),
  }

  // 1. Failure path: freshly uploaded review crop is cleaned up via removeStagedAttachmentOnHost and pending review comments are preserved!
  shouldFailSubmit = true
  await assert.rejects(() =>
    dispatchComposedChatSend({
      t: tZh,
      platform,
      documents: docs,
      book,
      target: ref,
      chat: projection,
      draft: { text: '', note: '' },
      source: { text: '', note: '' },
      mode: 'send',
      hasFiles: false,
      quotesSnapshot: [],
      annotationsSnapshot: [],
      reviewCommentsSnapshot: listPendingUiReviewComments(reviewStore, 'codex:s-review-1'),
      models: [model],
      runtimeTargets: [],
      targetState: makeTargetState(model),
      activeSelection: makeTargetState(model).activeSelection,
      latestSelectionRef: { current: makeTargetState(model).activeSelection },
      composerFiles,
      composerQuotes: { clearSentQuotes: () => {} },
      messageAnnotations: { clearSentAnnotations: () => {} },
      fileReceiptReconciliation: { recordAcceptedSend: () => true },
      liveTurn: { markSubmittedTurn: () => {} },
      read: async () => projection,
      live: () => true,
      setDraft: () => {},
      showError: () => {},
      onClearSentMeta: () => {},
      onClearSentReviewComments: ids => {
        reviewStore = clearSentUiReviewComments(reviewStore, 'codex:s-review-1', ids)
      },
    })
  )

  // Wait a microtask for best-effort cleanup
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(enqueueExternalCalls, 0)
  assert.deepEqual(uploadedIds, ['att-review-1'])
  assert.deepEqual(removedIds, ['att-review-1'])
  assert.deepEqual(consumedComposerIds, [])
  assert.equal(listPendingUiReviewComments(reviewStore, 'codex:s-review-1').length, 1)
  // Notebook draft was never polluted with base64 data URLs
  assert.ok(!JSON.stringify(docs.dump()).includes('data:image/png;base64'))

  // 2. Success path with concurrent comment added during flight:
  //    - Uploads crop directly
  //    - Sends composer staged attachment + freshly uploaded review crop
  //    - Passes ONLY composer-owned ID (`att-composer-1`) to consumeStagedAttachments
  //    - Clears ONLY `rc-1`, leaving concurrent `rc-2` intact!
  shouldFailSubmit = false
  const origSubmit = platform.turns.submit
  platform.turns.submit = async input => {
    reviewStore = addPendingUiReviewComment(reviewStore, 'codex:s-review-1', {
      id: 'rc-2-concurrent',
      paneType: 'browser-cdp',
      paneTitle: 'CDP Browser',
      comment: 'Added while turn was submitting',
    }).state
    return origSubmit(input)
  }

  await dispatchComposedChatSend({
    t: tZh,
    platform,
    documents: docs,
    book,
    target: ref,
    chat: projection,
    draft: { text: '顺便看下标题', note: '' },
    source: { text: '顺便看下标题', note: '' },
    mode: 'send',
    hasFiles: false,
    quotesSnapshot: [],
    annotationsSnapshot: [],
    reviewCommentsSnapshot: listPendingUiReviewComments(reviewStore, 'codex:s-review-1'),
    models: [model],
    runtimeTargets: [],
    targetState: makeTargetState(model),
    activeSelection: makeTargetState(model).activeSelection,
    latestSelectionRef: { current: makeTargetState(model).activeSelection },
    composerFiles,
    composerQuotes: { clearSentQuotes: () => {} },
    messageAnnotations: { clearSentAnnotations: () => {} },
    fileReceiptReconciliation: { recordAcceptedSend: () => true },
    liveTurn: { markSubmittedTurn: () => {} },
    read: async () => projection,
    live: () => true,
    setDraft: () => {},
    showError: () => {},
    onClearSentMeta: () => {},
    onClearSentReviewComments: ids => {
      reviewStore = clearSentUiReviewComments(reviewStore, 'codex:s-review-1', ids)
    },
  })

  assert.equal(enqueueExternalCalls, 0)
  assert.deepEqual(consumedComposerIds, ['att-composer-1'])
  assert.deepEqual(listPendingUiReviewComments(reviewStore, 'codex:s-review-1').map(c => c.id), ['rc-2-concurrent'])
  const sentPayload = submittedCalls.at(-1)
  assert.ok(sentPayload.message.includes('# UI review comments:'))
  assert.ok(sentPayload.message.includes('Make font-weight 600'))
  assert.ok(sentPayload.message.includes('# User request:\n顺便看下标题'))
  assert.deepEqual(sentPayload.stagedAttachments.map(a => a.id), ['att-composer-1', 'att-review-2'])
  // Sent message parses cleanly into structured UI review badges
  const parsed = parseCodexStructuredUserMessage(sentPayload.message)
  assert.ok(parsed)
  assert.equal(parsed.comments.length, 1)
  assert.equal(parsed.comments[0]?.text, 'Make font-weight 600')
  assert.equal(parsed.requestText, '顺便看下标题')
})

test('executeOptimisticCreate sends empty-draft New Chat when pending UI review comments exist, uploads crops directly, and clears only sent IDs', async () => {
  const docs = createMemoryDocs()
  const journal = await Notebook.open(docs, 'create')
  const model = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    hostId: 'h1',
    ref: { providerId: 'codex', modelId: 'gpt-5' },
    label: 'GPT-5',
    features: [],
  }
  const createdSession = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', remoteSessionId: 's-new-1' },
    hostId: 'h1',
    model: model.ref,
    title: '',
    state: 'active',
    cwd: '/tmp/app',
  }

  let reviewStore = addPendingUiReviewComment({}, NEW_CHAT_REVIEW_CONVERSATION_KEY, {
    id: 'nc-1',
    paneType: 'browser-cdp',
    paneTitle: 'CDP Browser',
    selector: 'button.primary',
    targetLabel: 'Primary CTA',
    screenshotDataUrl: SAMPLE_PNG_DATA_URL,
    comment: 'Round corners to 8px',
  }).state

  const uploaded = []
  const submitted = []
  const consumed = []
  let activatedRef

  const platform = {
    status: () => ({
      hostId: 'h1',
      mode: 'read-write',
      supportedCapabilities: ['tasks.create', 'tasks.content.read', 'turns.submit'],
    }),
    attachments: {
      contract: 'cordisx.platform-attachments/v1',
      schemaVersion: 1,
      upload: async ({ name, mediaType, file }) => {
        const id = `new-att-${uploaded.length + 1}`
        uploaded.push(id)
        return {
          ok: true,
          attachment: {
            id,
            name,
            path: `/tmp/${id}-${name}`,
            mediaType: mediaType ?? 'image/png',
            size: file.size ?? file.byteLength ?? 68,
            sha256: 'sha',
            isImage: true,
          },
        }
      },
      remove: async () => ({ ok: true, removed: true }),
    },
    tasks: {
      create: async () => ({ ok: true, value: { status: 'created', session: createdSession } }),
      read: async () => ({ ok: true, value: { ...createdSession, turns: [] } }),
    },
    turns: {
      submit: async input => {
        submitted.push(input)
        return { ok: true, value: { session: createdSession.ref, turnId: 't-new-1' } }
      },
    },
  }

  await executeOptimisticCreate({
    t: tZh,
    platform,
    hostId: 'h1',
    caps: ['tasks.create', 'tasks.content.read', 'turns.submit'],
    models: [model],
    runtimeTargets: [],
    chosen: JSON.stringify([model.hostId, model.ref.providerId, model.ref.modelId]),
    cwd: '/tmp/app',
    choices: defaults,
    createDraft: { text: '', note: '' },
    createQuotes: [],
    createFileRefs: [],
    createReviewComments: listPendingUiReviewComments(reviewStore, NEW_CHAT_REVIEW_CONVERSATION_KEY),
    createFiles: {
      stagingMode: 'path-based',
      files: [],
      readyStagedAttachments: [],
      reading: false,
      stagedUploading: false,
      pasteRejectionBlocked: false,
      capability: { canSelectText: true, canSelectImages: true },
      sendEvaluation: { allowed: true },
      consumeStagedAttachments: ids => consumed.push(...ids),
      removeFiles: () => {},
      detachLocalFiles: () => {},
    },
    pending: false,
    pendingCreateMigrations: [],
    getJournal: () => journal,
    getCreateIntent: () => undefined,
    setCreateIntent: () => {},
    getLatestView: () => ({ routeKey: 'create', creating: true }),
    isLive: () => true,
    setError: () => {},
    setPending: () => {},
    setPendingCreateMigrations: () => {},
    setOptimisticCreate: () => {},
    setCreateDraft: () => {},
    setCreateQuotes: () => {},
    setCreateFileRefs: () => {},
    onClearSentReviewComments: ids => {
      reviewStore = clearSentUiReviewComments(reviewStore, NEW_CHAT_REVIEW_CONVERSATION_KEY, ids)
    },
    clearCreateComposer: () => {},
    setSessions: () => {},
    mutateOrg: () => {},
    updatePendingFileHandoffs: () => {},
    setRecentLiveTurn: () => {},
    activateSession: ref => {
      activatedRef = ref
    },
  })

  assert.deepEqual(uploaded, ['new-att-1'])
  assert.deepEqual(consumed, [])
  assert.equal(submitted.length, 1)
  assert.ok(submitted[0].message.includes('# UI review comments:'))
  assert.ok(submitted[0].message.includes('Round corners to 8px'))
  assert.deepEqual(submitted[0].stagedAttachments.map(a => a.id), ['new-att-1'])
  assert.equal(listPendingUiReviewComments(reviewStore, NEW_CHAT_REVIEW_CONVERSATION_KEY).length, 0)
  assert.equal(activatedRef?.remoteSessionId, 's-new-1')
  assert.ok(!JSON.stringify(docs.dump()).includes('data:image/png;base64'))
})

test('executeOptimisticCreate preserves pending review comments and cleans up uploaded crops on creation failure', async () => {
  const docs = createMemoryDocs()
  const journal = await Notebook.open(docs, 'create-fail')
  const model = {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    hostId: 'h1',
    ref: { providerId: 'codex', modelId: 'gpt-5' },
    label: 'GPT-5',
    features: [],
  }

  let reviewStore = addPendingUiReviewComment({}, NEW_CHAT_REVIEW_CONVERSATION_KEY, {
    id: 'nc-fail-1',
    paneType: 'browser-cdp',
    paneTitle: 'CDP Browser',
    screenshotDataUrl: SAMPLE_PNG_DATA_URL,
    comment: 'Preserve me if create fails',
  }).state

  const removed = []
  let clearedCalled = false
  let errorMsg = ''

  const platform = {
    status: () => ({
      hostId: 'h1',
      mode: 'read-write',
      supportedCapabilities: ['tasks.create', 'tasks.content.read', 'turns.submit'],
    }),
    attachments: {
      contract: 'cordisx.platform-attachments/v1',
      schemaVersion: 1,
      upload: async ({ name, mediaType, file }) => ({
        ok: true,
        attachment: {
          id: 'new-fail-att-1',
          name,
          path: `/tmp/${name}`,
          mediaType: mediaType ?? 'image/png',
          size: file.size ?? file.byteLength ?? 68,
          sha256: 'sha',
          isImage: true,
        },
      }),
      remove: async ({ id }) => {
        removed.push(id)
        return { ok: true, removed: true }
      },
    },
    tasks: {
      create: async () => ({ ok: false, error: { code: 'invalid-request', message: 'boom' } }),
    },
    turns: {
      submit: async () => ({ ok: false, error: { code: 'invalid-request', message: 'boom' } }),
    },
  }

  await executeOptimisticCreate({
    t: tZh,
    platform,
    hostId: 'h1',
    caps: ['tasks.create', 'tasks.content.read', 'turns.submit'],
    models: [model],
    runtimeTargets: [],
    chosen: JSON.stringify([model.hostId, model.ref.providerId, model.ref.modelId]),
    cwd: '/tmp/app',
    choices: defaults,
    createDraft: { text: '', note: '' },
    createQuotes: [],
    createFileRefs: [],
    createReviewComments: listPendingUiReviewComments(reviewStore, NEW_CHAT_REVIEW_CONVERSATION_KEY),
    createFiles: {
      stagingMode: 'path-based',
      files: [],
      readyStagedAttachments: [],
      reading: false,
      stagedUploading: false,
      pasteRejectionBlocked: false,
      capability: { canSelectText: true, canSelectImages: true },
      sendEvaluation: { allowed: true },
      consumeStagedAttachments: () => {},
      removeFiles: () => {},
      detachLocalFiles: () => {},
    },
    pending: false,
    pendingCreateMigrations: [],
    getJournal: () => journal,
    getCreateIntent: () => undefined,
    setCreateIntent: () => {},
    getLatestView: () => ({ routeKey: 'create', creating: true }),
    isLive: () => true,
    setError: msg => {
      errorMsg = msg
    },
    onCreateAttemptFailed: (_attempt, msg) => {
      errorMsg = msg
    },
    setPending: () => {},
    setPendingCreateMigrations: () => {},
    setOptimisticCreate: () => {},
    setCreateDraft: () => {},
    setCreateQuotes: () => {},
    setCreateFileRefs: () => {},
    onClearSentReviewComments: ids => {
      clearedCalled = true
      reviewStore = clearSentUiReviewComments(reviewStore, NEW_CHAT_REVIEW_CONVERSATION_KEY, ids)
    },
    clearCreateComposer: () => {},
    setSessions: () => {},
    mutateOrg: () => {},
    updatePendingFileHandoffs: () => {},
    setRecentLiveTurn: () => {},
    activateSession: () => {},
  })

  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(clearedCalled, false)
  assert.deepEqual(removed, ['new-fail-att-1'])
  assert.equal(listPendingUiReviewComments(reviewStore, NEW_CHAT_REVIEW_CONVERSATION_KEY).length, 1)
  assert.ok(errorMsg.length > 0)
})

test('prepareReviewCommentAttachmentsForSend supports legacy hosts via extraFiles and cleanup helper calls removeStagedAttachmentOnHost', async () => {
  const decoded = decodeReviewScreenshotDataUrl(SAMPLE_PNG_DATA_URL, 'browser-cdp')
  assert.equal(decoded.ok, true)
  assert.ok(decoded.bytes.byteLength > 20)

  const comments = [
    {
      id: 'leg-1',
      conversationKey: 'conv-legacy',
      createdAt: 1000,
      paneType: 'browser-cdp',
      paneTitle: 'Browser',
      screenshotDataUrl: SAMPLE_PNG_DATA_URL,
      comment: 'Legacy host crop test',
    },
  ]

  const legacyPrepared = await prepareReviewCommentAttachmentsForSend({
    platform: {},
    comments,
    stagingMode: 'legacy',
    allowLegacyImages: true,
  })
  assert.equal(legacyPrepared.uploadedStagedAttachments.length, 0)
  assert.equal(legacyPrepared.legacyTurnFiles.length, 1)
  assert.equal(legacyPrepared.legacyTurnFiles[0]?.mediaType, 'image/png')
  assert.equal(legacyPrepared.failedScreenshotCount, 0)
  assert.ok(legacyPrepared.screenshotNoteById.get('leg-1')?.includes('Comment 1'))

  const removed = []
  await cleanupUnusedUploadedReviewAttachments(
    {
      attachments: {
        remove: async ({ id }) => {
          removed.push(id)
          return { ok: true, removed: true }
        },
      },
    },
    [{ id: 'tmp-1', name: 'a.png', path: '/tmp/a.png', mediaType: 'image/png', size: 10, sha256: 'x', isImage: true }],
  )
  assert.deepEqual(removed, ['tmp-1'])
})
