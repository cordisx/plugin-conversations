import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const {
  addOptimisticSend,
  createOptimisticSendEntry,
  getOptimisticSends,
  isStalePreSendDraft,
  markOptimisticSendBookDraftCleaned,
  markOptimisticSendFailed,
  markOptimisticSendSent,
  reconcileOptimisticSendsForSession,
  reconcileStaleBookDraftFromOptimisticSends,
  reloadOptimisticSendsStoreFromStorage,
  resetOptimisticSendsStore,
} = await import('../src/optimistic-sends-store.ts')

const STORAGE_KEY = 'cordisx:conversations:optimistic-sends:v1'
const SESSION_KEY = JSON.stringify(['openai', 'session-persist-1'])

function createMemoryStorage() {
  const map = new Map()
  return {
    get length() {
      return map.size
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null
    },
    setItem(k, v) {
      map.set(k, String(v))
    },
    removeItem(k) {
      map.delete(k)
    },
    clear() {
      map.clear()
    },
  }
}

function withMockLocalStorage(fn) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storage = createMemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: storage,
  })
  try {
    return fn(storage)
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor)
    } else {
      delete globalThis.localStorage
    }
  }
}

async function withMockLocalStorageAsync(fn) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storage = createMemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: storage,
  })
  try {
    return await fn(storage)
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor)
    } else {
      delete globalThis.localStorage
    }
  }
}

function makeSnapshot(overrides = {}) {
  const text = overrides.text ?? '那就按照这个做呗。记得按照我们的需求开发工作流弄。'
  return {
    editorDraft: { text, note: '' },
    sourceDraft: { text, note: '' },
    quotes: [],
    annotations: [],
    reviewComments: [],
    fileReferences: [],
    stagedAttachments: [],
    ...overrides,
  }
}

test('optimistic-sends-store persists sending/failed/uncertain, omits sent, strips data URLs, and downgrades sending on reload', () => {
  withMockLocalStorage(storage => {
    resetOptimisticSendsStore()
    const now = Date.now()

    addOptimisticSend(createOptimisticSendEntry({
      id: 'entry-sending',
      sessionKey: SESSION_KEY,
      mode: 'send',
      composedText: '还在发送中的完整消息内容',
      createdAt: now,
      baselineTurnCount: 1,
      baselineTurnIds: ['turn-0'],
      imagePreviews: [
        { id: 'img-inline', alt: 'inline', directSrc: 'data:image/png;base64,AAAA' },
        { id: 'img-staged', alt: 'staged', stagedId: 'st-1', directSrc: 'data:image/png;base64,BBBB' },
        { id: 'img-url', alt: 'url', directSrc: 'https://example.com/a.png' },
      ],
      snapshot: makeSnapshot({
        text: '还在发送中的完整消息内容',
        reviewComments: [
          {
            id: 'rc-1',
            targetLabel: 'Button',
            comment: 'align',
            createdAt: now,
            screenshotDataUrl: 'data:image/png;base64,CCCC',
          },
        ],
      }),
    }))

    addOptimisticSend(createOptimisticSendEntry({
      id: 'entry-failed',
      sessionKey: SESSION_KEY,
      mode: 'send',
      composedText: '明确失败的消息',
      createdAt: now + 1,
      baselineTurnCount: 1,
      baselineTurnIds: ['turn-0'],
      snapshot: makeSnapshot({ text: '明确失败的消息' }),
    }))
    markOptimisticSendFailed(SESSION_KEY, 'entry-failed', {
      status: 'failed',
      errorMessage: '权限不足',
      errorCode: 'permission-denied',
    })

    addOptimisticSend(createOptimisticSendEntry({
      id: 'entry-sent',
      sessionKey: SESSION_KEY,
      mode: 'send',
      composedText: '已经成功的消息',
      createdAt: now + 2,
      baselineTurnCount: 1,
      baselineTurnIds: ['turn-0'],
      snapshot: makeSnapshot({ text: '已经成功的消息' }),
    }))
    markOptimisticSendSent(SESSION_KEY, 'entry-sent', { turnId: 'turn-1' })

    const raw = storage.getItem(STORAGE_KEY)
    assert.ok(raw, 'expected persisted payload in localStorage')
    assert.equal(raw.includes('data:image/png;base64,'), false, 'must strip base64 data URLs')
    assert.equal(raw.includes('entry-sent'), false, 'must omit already-sent entries')

    // Simulate full page reload.
    reloadOptimisticSendsStoreFromStorage()
    const restored = getOptimisticSends(SESSION_KEY)
    assert.equal(restored.length, 2)

    const sending = restored.find(item => item.id === 'entry-sending')
    assert.ok(sending)
    assert.equal(sending.status, 'uncertain')
    assert.equal(sending.retrying, undefined)
    assert.equal(sending.errorCode, 'page.reloaded')
    assert.equal(sending.errorMessage, undefined)
    assert.equal(sending.composedText, '还在发送中的完整消息内容')
    assert.deepEqual(
      sending.imagePreviews.map(p => ({ id: p.id, stagedId: p.stagedId, directSrc: p.directSrc })),
      [
        { id: 'img-staged', stagedId: 'st-1', directSrc: undefined },
        { id: 'img-url', stagedId: undefined, directSrc: 'https://example.com/a.png' },
      ],
    )
    assert.equal(sending.snapshot.reviewComments[0].screenshotDataUrl, undefined)

    const failed = restored.find(item => item.id === 'entry-failed')
    assert.ok(failed)
    assert.equal(failed.status, 'failed')
    assert.equal(failed.errorMessage, '权限不足')

    // Reconcile removes the downgraded uncertain entry when real turn arrives, keeping definite failure.
    const removed = reconcileOptimisticSendsForSession(SESSION_KEY, [
      { id: 'turn-0', state: 'completed', items: [{ id: 'u0', kind: 'user-message', text: 'old' }] },
      {
        id: 'turn-2',
        state: 'completed',
        items: [{ id: 'u2', kind: 'user-message', text: '还在发送中的完整消息内容' }],
      },
    ])
    assert.deepEqual(removed, ['entry-sending'])
    const remainingRaw = storage.getItem(STORAGE_KEY)
    assert.ok(remainingRaw)
    assert.equal(remainingRaw.includes('entry-sending'), false)
    assert.equal(remainingRaw.includes('entry-failed'), true)

    resetOptimisticSendsStore()
    assert.equal(storage.getItem(STORAGE_KEY), null)
  })
})

test('reconcileStaleBookDraftFromOptimisticSends cleans truncated pre-send draft and preserves unrelated newer draft', async () => {
  await withMockLocalStorageAsync(async () => {
    resetOptimisticSendsStore()
    const quote = {
      id: 'q1',
      roleLabel: '助手',
      snippet: '分析完了',
      fullText: '分析完了。建议新季度直接在现有表格上升级。',
    }
    const annotation = { id: 'a1', comment: 'check this' }

    assert.equal(
      isStalePreSendDraft({ text: '[[quote:q1]] 那就按照', note: '' }, {
        text: '[[quote:q1]] 那就按照这个做呗。',
        note: '',
      }),
      true,
    )
    assert.equal(
      isStalePreSendDraft({ text: '另外一件事情', note: '' }, { text: '[[quote:q1]] 那就按照这个做呗。', note: '' }),
      false,
    )
    assert.equal(isStalePreSendDraft({ text: '   ', note: '' }, { text: 'anything', note: '' }), false)

    // Case 1: truncated pre-send draft + stale quote & annotation are cleaned once.
    addOptimisticSend(createOptimisticSendEntry({
      id: 'entry-stale',
      sessionKey: SESSION_KEY,
      mode: 'send',
      composedText: '那就按照这个做呗。记得按照我们的需求开发工作流弄。',
      baselineTurnCount: 1,
      baselineTurnIds: ['t0'],
      needsBookDraftCleanup: true,
      snapshot: makeSnapshot({
        editorDraft: { text: '[[quote:q1]] 那就按照这个做呗。记得按照我们的需求开发工作流弄。', note: '' },
        quotes: [quote],
        annotations: [annotation],
      }),
    }))

    reloadOptimisticSendsStoreFromStorage()
    const staleBook = {
      data: {
        draft: { text: '[[quote:q1]] 那就按照', note: '' },
        quotes: [quote],
        annotations: [annotation],
      },
      async change(edit) {
        edit(this.data)
      },
    }
    await reconcileStaleBookDraftFromOptimisticSends(staleBook, SESSION_KEY)
    assert.deepEqual(staleBook.data.draft, { text: '', note: '' })
    assert.equal(staleBook.data.quotes, undefined)
    assert.equal(staleBook.data.annotations, undefined)
    assert.equal(getOptimisticSends(SESSION_KEY)[0].needsBookDraftCleanup, undefined)

    // Case 2: unrelated newer draft is untouched while needsBookDraftCleanup is cleared.
    markOptimisticSendBookDraftCleaned(SESSION_KEY, 'entry-stale')
    addOptimisticSend(createOptimisticSendEntry({
      id: 'entry-newer',
      sessionKey: SESSION_KEY,
      mode: 'send',
      composedText: '上一条消息完整正文',
      baselineTurnCount: 1,
      baselineTurnIds: ['t0'],
      needsBookDraftCleanup: true,
      snapshot: makeSnapshot({
        editorDraft: { text: '上一条消息完整正文', note: '' },
      }),
    }))
    const newerBook = {
      data: {
        draft: { text: '另外一件事情', note: '' },
        quotes: [],
        annotations: [],
      },
      async change(edit) {
        edit(this.data)
      },
    }
    await reconcileStaleBookDraftFromOptimisticSends(newerBook, SESSION_KEY)
    assert.deepEqual(newerBook.data.draft, { text: '另外一件事情', note: '' })
    assert.equal(getOptimisticSends(SESSION_KEY).find(e => e.id === 'entry-newer')?.needsBookDraftCleanup, undefined)

    resetOptimisticSendsStore()
  })
})
