import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', { 'data-markdown': 'true' }, String(source ?? ''))
export const Popover = ({ trigger, content, open }) => React.createElement('div', null, trigger, open ? content : null)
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
  focusComposerInput,
  FRESH_HANDOFF_FOCUS_WINDOW_MS,
  isFreshLiveTurnHandoff,
  shouldRestoreComposerFocus,
  useComposerFocusController,
} = await import('../src/composer-focus.ts')
const { ChatComposerPrimaryAction, createChatPaneWorkRunner } = await import('../src/chat-composer-controls.tsx')
const { messages } = await import('../src/locales.ts')
const { getOptimisticSends, resetOptimisticSendsStore } = await import('../src/optimistic-sends-store.ts')
const { key, Notebook } = await import('../src/session.ts')
const { useOptimisticSends } = await import('../src/use-optimistic-sends.ts')

const en = messages(1)
const tEn = k => en[k] ?? k

const SESSION_REF = { providerId: 'codex', remoteSessionId: 'session-focus-1' }
const SESSION_KEY = key(SESSION_REF)
const GPT_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'codex', modelId: 'gpt-5-codex' },
  hostId: 'local-host',
  label: 'GPT 5 Codex',
  features: [],
}

function makeFakeElement({ classes = [], parent = null, disabled = false, doc = null } = {}) {
  const classSet = new Set(classes)
  const focusCalls = []
  const el = {
    nodeType: 1,
    disabled,
    ownerDocument: doc,
    parentElement: parent,
    children: [],
    focusCalls,
    matches(selector) {
      return selector.split(',').map(s => s.trim()).some(part => {
        if (part.startsWith('.')) return classSet.has(part.slice(1))
        return false
      })
    },
    closest(selector) {
      let cur = this
      while (cur) {
        if (cur.matches(selector)) return cur
        cur = cur.parentElement
      }
      return null
    },
    contains(target) {
      let cur = target
      while (cur) {
        if (cur === this) return true
        cur = cur.parentElement
      }
      return false
    },
    focus(options) {
      if (this.disabled) return
      focusCalls.push(options)
      if (this.ownerDocument) this.ownerDocument.activeElement = this
    },
  }
  if (parent) parent.children.push(el)
  return el
}

function makeFakeDocument({ modalOpen = false } = {}) {
  const body = makeFakeElement()
  const documentElement = makeFakeElement()
  const doc = {
    body,
    documentElement,
    activeElement: body,
    modalOpen,
    querySelector(selector) {
      if (this.modalOpen && selector.includes('dialog')) return { nodeType: 1 }
      return null
    },
  }
  body.ownerDocument = doc
  documentElement.ownerDocument = doc
  return doc
}

function makeComposerDom({ modalOpen = false } = {}) {
  const doc = makeFakeDocument({ modalOpen })
  const composerBox = makeFakeElement({ classes: ['cx-composer-box'], doc })
  const editorWrap = makeFakeElement({
    classes: ['cxr-markdown-editor', 'cx-composer-editor'],
    parent: composerBox,
    doc,
  })
  const editorInput = makeFakeElement({ classes: ['cxr-markdown-editor__input'], parent: editorWrap, doc })
  const fallbackTextarea = makeFakeElement({ classes: ['cx-composer-textarea'], parent: composerBox, doc })
  const noteTextarea = makeFakeElement({ classes: ['cx-chat-input', 'cx-note-textarea'], parent: composerBox, doc })
  const primaryGroup = makeFakeElement({ classes: ['cx-composer-primary-group'], parent: composerBox, doc })
  const sendButton = makeFakeElement({ classes: ['cx-composer-send'], parent: primaryGroup, doc })
  const modelButton = makeFakeElement({ classes: ['cx-model-trigger'], parent: composerBox, doc })
  const sidebarSearch = makeFakeElement({ classes: ['cx-search-input'], doc })
  return {
    doc,
    composerBox,
    editorWrap,
    editorInput,
    fallbackTextarea,
    noteTextarea,
    primaryGroup,
    sendButton,
    modelButton,
    sidebarSearch,
  }
}

function makeDocsMemory() {
  const rows = new Map()
  return {
    rows,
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

function makeProjection(ref, turns = []) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref,
    hostId: 'local-host',
    model: { providerId: ref.providerId, modelId: 'gpt-5-codex' },
    cwd: '/workspace',
    state: 'active',
    turns,
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function findElement(node, predicate) {
  if (!node || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findElement(item, predicate)
      if (found) return found
    }
    return undefined
  }
  if (predicate(node)) return node
  return findElement(node.props?.children, predicate)
}

test('source contract: ChatPane never momentarily disables composer or note panel on busy (only on genuine offline state)', async () => {
  const chatPane = await readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8')
  assert.match(chatPane, /const composerDisabled = isMeshPeerOffline\b/)
  assert.doesNotMatch(chatPane, /const composerDisabled = busy \|\| isMeshPeerOffline/)
  assert.match(chatPane, /<ComposerMarkdownEditor[\s\S]*?disabled=\{composerDisabled\}/)
  assert.match(chatPane, /<textarea[\s\S]*?disabled=\{composerDisabled\}/)
  assert.match(chatPane, /<ChatComposerNotePanel[\s\S]*?busy=\{composerDisabled\}/)
  assert.match(chatPane, /<ChatComposerPrimaryAction[\s\S]*?onBeforeSubmit=\{composerFocus\.onPrimaryActionSubmit\}/)
})

test('shouldRestoreComposerFocus and focusComposerInput cover dropped focus, submit button, note panel, modals, and offline state', () => {
  const dom = makeComposerDom()

  // 1. Focus dropped to document.body / documentElement / null -> safe to restore.
  dom.doc.activeElement = dom.doc.body
  assert.equal(shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox }), true)
  dom.doc.activeElement = dom.doc.documentElement
  assert.equal(shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox }), true)
  dom.doc.activeElement = null
  assert.equal(shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox }), true)

  // 2. Focus on composer Send / Steer / Queue button -> safe to restore.
  dom.doc.activeElement = dom.sendButton
  assert.equal(shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox }), true)

  // 3. Focus already inside composer input -> allowed (caller skips redundant DOM focus).
  dom.doc.activeElement = dom.editorInput
  assert.equal(shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox }), true)

  // 4. Focus in Note panel: allowed ONLY when `allowNoteFocus: true` (direct Cmd+Enter from Note),
  // NEVER stolen later after async RPC when user intentionally focused the Note panel.
  dom.doc.activeElement = dom.noteTextarea
  assert.equal(
    shouldRestoreComposerFocus({
      doc: dom.doc,
      composerBox: dom.composerBox,
      noteElement: dom.noteTextarea,
      allowNoteFocus: true,
    }),
    true,
  )
  assert.equal(
    shouldRestoreComposerFocus({
      doc: dom.doc,
      composerBox: dom.composerBox,
      noteElement: dom.noteTextarea,
      allowNoteFocus: false,
    }),
    false,
  )

  // 5. Intentional focus elsewhere (sidebar search, model picker button, modal dialog) -> NEVER steal focus!
  dom.doc.activeElement = dom.sidebarSearch
  assert.equal(shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox }), false)
  // Immediate explicit Send button click overrides prior outside focus (unless modal open or disabled).
  assert.equal(
    shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox, fromSubmitButton: true }),
    true,
  )

  dom.doc.activeElement = dom.modelButton
  assert.equal(shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox }), false)

  // Modal dialog open blocks even `fromSubmitButton` and `body` focus restoration.
  dom.doc.modalOpen = true
  dom.doc.activeElement = dom.doc.body
  assert.equal(shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox }), false)
  assert.equal(
    shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox, fromSubmitButton: true }),
    false,
  )
  dom.doc.modalOpen = false

  // Offline / genuinely disabled composer never restores focus.
  dom.doc.activeElement = dom.doc.body
  assert.equal(shouldRestoreComposerFocus({ doc: dom.doc, composerBox: dom.composerBox, disabled: true }), false)

  // 6. focusComposerInput uses `{ preventScroll: true }` on MarkdownEditor or fallback textarea and respects disabled/alive.
  const editorFocusCalls = []
  const editorRef = {
    current: {
      focus: opts => editorFocusCalls.push(opts),
      getSelection: () => ({ start: 0, end: 0 }),
      setSelection: () => {},
    },
  }
  const textareaRef = { current: dom.fallbackTextarea }
  assert.equal(focusComposerInput({ editorRef, textareaRef, disabled: true }), false)
  assert.equal(focusComposerInput({ editorRef, textareaRef, alive: () => false }), false)
  assert.equal(focusComposerInput({ editorRef, textareaRef, alive: () => true }), true)
  assert.deepEqual(editorFocusCalls, [{ preventScroll: true }])

  assert.equal(focusComposerInput({ editorRef: { current: null }, textareaRef }), true)
  assert.deepEqual(dom.fallbackTextarea.focusCalls, [{ preventScroll: true }])

  dom.fallbackTextarea.disabled = true
  assert.equal(focusComposerInput({ editorRef: { current: null }, textareaRef }), false)
})

test('ChatComposerPrimaryAction prevents mousedown focus steal and fires onBeforeSubmit for send/steer/queue/continue, not stop', () => {
  for (
    const scenario of [
      { name: 'send', props: { running: false, hasDraftContent: true }, expectedMode: 'send', callsBeforeSubmit: true },
      {
        name: 'steer',
        props: { running: true, hasDraftContent: true, runningSubmitDefault: 'steer' },
        expectedMode: 'steer',
        callsBeforeSubmit: true,
      },
      {
        name: 'queue',
        props: { running: true, hasDraftContent: true, runningSubmitDefault: 'queue' },
        expectedMode: 'queue',
        callsBeforeSubmit: true,
      },
      {
        name: 'continue',
        props: { running: false, hasDraftContent: false, canContinue: true },
        expectedMode: 'continue',
        callsBeforeSubmit: true,
      },
      {
        name: 'stop',
        props: { running: true, hasDraftContent: false },
        expectedMode: 'stop',
        callsBeforeSubmit: false,
      },
    ]
  ) {
    const order = []
    const tree = ChatComposerPrimaryAction({
      t: tEn,
      canSteer: true,
      canControlTurn: true,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: false,
      steerDisabled: false,
      onBeforeSubmit: () => order.push('before-submit'),
      onSend: () => order.push('send'),
      onSteer: () => order.push('steer'),
      onQueue: () => order.push('queue'),
      onStop: () => order.push('stop'),
      onContinue: () => order.push('continue'),
      ...scenario.props,
    })
    const btn = findElement(tree, node => node?.props?.className === 'cx-composer-send')
    assert.ok(btn, `expected primary button for ${scenario.name}`)
    assert.equal(btn.props['data-composer-action'], scenario.expectedMode)

    let mouseDownPrevented = false
    btn.props.onMouseDown({
      preventDefault() {
        mouseDownPrevented = true
      },
    })
    assert.equal(mouseDownPrevented, scenario.callsBeforeSubmit, `mousedown preventDefault for ${scenario.name}`)

    btn.props.onClick()
    assert.deepEqual(
      order,
      scenario.callsBeforeSubmit ? ['before-submit', scenario.expectedMode] : [scenario.expectedMode],
      `click order for ${scenario.name}`,
    )
  }
})

test('useOptimisticSends + focus restoration: keyboard send, button-click send, steer, and queue keep/restore focus without momentary disabled blur', async () => {
  resetOptimisticSendsStore()
  const docs = makeDocsMemory()
  const book = await Notebook.open(docs, SESSION_REF)
  const dom = makeComposerDom()

  // Queue animation frames deterministically so we can test both immediate and next-frame verification.
  const prevRaf = globalThis.requestAnimationFrame
  const prevCancelRaf = globalThis.cancelAnimationFrame
  let nextFrameId = 1
  const scheduledFrames = new Map()
  globalThis.requestAnimationFrame = fn => {
    const id = nextFrameId++
    scheduledFrames.set(id, fn)
    return id
  }
  globalThis.cancelAnimationFrame = id => {
    scheduledFrames.delete(id)
  }
  const flushFrames = () => {
    const batch = [...scheduledFrames.entries()]
    scheduledFrames.clear()
    for (const [, fn] of batch) fn()
  }

  try {
    let busy = false
    let submitImpl = async () => ({ ok: true, value: { session: SESSION_REF, turnId: 'turn-1' } })
    let turnsOnServer = []
    let currentDraft = { text: 'First message', note: '' }
    const draftRef = { current: currentDraft }
    const aliveRef = { current: true }
    const stickBottomRef = { current: false }
    const actionsRef = {
      current: {
        pending: false,
        async run(fn) {
          this.pending = true
          try {
            await fn()
          } finally {
            this.pending = false
          }
        },
      },
    }
    const work = createChatPaneWorkRunner({
      alive: aliveRef,
      actions: actionsRef,
      setBusy: next => {
        busy = next
        // Simulate ChatPane invariant: composerDisabled = isMeshPeerOffline (NEVER busy!).
        // Only the submit button becomes disabled while busy; the composer input stays enabled!
        dom.sendButton.disabled = next
        if (next && dom.doc.activeElement === dom.sendButton) {
          dom.doc.activeElement = dom.doc.body
        }
      },
      showError: () => {},
      formatError: err => String(err),
      sync: () => {},
    })

    const editorFocusSpy = []
    const editorRef = {
      current: {
        focus(opts) {
          editorFocusSpy.push(opts)
          dom.editorInput.focus(opts)
        },
        getSelection: () => ({ start: 0, end: 0 }),
        setSelection: () => {},
      },
    }
    const textareaRef = { current: null }
    const composerBoxRef = { current: dom.composerBox }
    const noteRef = { current: dom.noteTextarea }

    const platform = {
      status: () => ({
        mode: 'read-write',
        hostId: 'local-host',
        supportedCapabilities: ['tasks.content.read', 'turns.submit', 'turns.control', 'tasks.control'],
      }),
      tasks: {
        read: async () => ({ ok: true, value: makeProjection(SESSION_REF, turnsOnServer) }),
      },
      turns: {
        submit: async payload => submitImpl(payload),
        control: async payload => submitImpl(payload),
      },
    }

    let focusCtrl
    let sendsCtrl
    function Harness() {
      focusCtrl = useComposerFocusController({
        editorRef,
        textareaRef,
        composerBoxRef,
        noteRef,
        aliveRef,
        disabled: false,
        canAutoFocusHandoff: false,
        composerMounted: true,
      })
      const chat = makeProjection(SESSION_REF, turnsOnServer)
      sendsCtrl = useOptimisticSends({
        t: tEn,
        entries: getOptimisticSends(SESSION_KEY),
        platform,
        documents: docs,
        book,
        target: SESSION_REF,
        chat,
        liveChat: chat,
        displayedChat: chat,
        draft: currentDraft,
        draftRef,
        stickBottomRef,
        aliveRef,
        models: [GPT_MODEL],
        runtimeTargets: [],
        targetState: {
          resolveLatestForSend: () => ({
            activeChoice: { providerId: 'codex', modelId: 'gpt-5-codex', hostId: 'local-host' },
          }),
          recordConfirmedIdleChange: () => {},
          clearPendingAfterContinuation: () => {},
        },
        activeSelection: { providerId: 'codex', modelId: 'gpt-5-codex', hostId: 'local-host' },
        latestSelectionRef: { current: { providerId: 'codex', modelId: 'gpt-5-codex', hostId: 'local-host' } },
        composerFiles: {
          stagingMode: 'path-based',
          files: [],
          stagedAttachments: [],
          readyStagedAttachments: [],
          reading: false,
          stagedUploading: false,
          pasteRejectionBlocked: false,
          capability: { canSelectImages: true, canSelectText: true },
          steerCapability: { canSteerImages: true, canSteerText: true },
          consumeStagedAttachments: () => {},
          detachLocalFiles: () => {},
        },
        composerQuotes: { quotes: [], clearSentQuotes: () => {}, restoreQuotes: () => {} },
        messageAnnotations: {
          annotations: [],
          labels: {
            noteLabel: 'Note',
            sessionLabel: 'Session',
            messageLabel: 'Message',
            originLabel: 'Origin',
            excerptLabel: 'Excerpt',
            userRoleLabel: 'User',
            assistantRoleLabel: 'Assistant',
          },
          clearSentAnnotations: () => {},
          restoreAnnotations: () => {},
        },
        workspaceMentions: { references: [], clearReferences: () => {}, restoreReferences: () => {} },
        fileReceiptReconciliation: { recordAcceptedSend: () => {} },
        liveTurn: { markSubmittedTurn: () => {} },
        hasNewerTurns: false,
        returnToLatestWindow: () => {},
        work,
        read: async () => makeProjection(SESSION_REF, turnsOnServer),
        setDraft: next => {
          currentDraft = typeof next === 'function' ? next(currentDraft) : next
          draftRef.current = currentDraft
        },
        saveDraftState: next => {
          currentDraft = next
          draftRef.current = next
        },
        showError: () => {},
        setReselectNotice: () => {},
        resetRecall: () => {},
        clearEditAsDraft: () => {},
        focusComposer: focusCtrl.focusComposer,
        refocusComposerAfterSend: focusCtrl.refocusComposerAfterSend,
        sync: () => {},
      })
      return null
    }
    const refresh = () => renderToStaticMarkup(React.createElement(Harness))

    // 1. Keyboard send: editor already focused -> stays focused throughout busy=true -> busy=false with ZERO redundant focus calls!
    dom.doc.activeElement = dom.editorInput
    const gate1 = deferred()
    submitImpl = async () => await gate1.promise
    refresh()
    const p1 = sendsCtrl.send('send')
    assert.equal(busy, true)
    assert.equal(dom.editorInput.disabled, false)
    assert.equal(dom.doc.activeElement, dom.editorInput)
    assert.equal(editorFocusSpy.length, 0, 'already-focused composer should not receive redundant DOM focus calls')
    flushFrames()
    assert.equal(dom.doc.activeElement, dom.editorInput)
    gate1.resolve({ ok: true, value: { session: SESSION_REF, turnId: 'turn-kb-1' } })
    await p1
    flushFrames()
    assert.equal(busy, false)
    assert.equal(dom.doc.activeElement, dom.editorInput)

    // 2. Button-click send: focus moved to Send button (and button disables on busy -> body) -> restored back to composer!
    await book.change(d => {
      d.receipt = null
    })
    currentDraft = { text: 'Clicked send', note: '' }
    draftRef.current = currentDraft
    editorFocusSpy.length = 0
    dom.doc.activeElement = dom.sendButton
    const gate2 = deferred()
    submitImpl = async () => await gate2.promise
    refresh()
    focusCtrl.onPrimaryActionSubmit()
    const p2 = sendsCtrl.send('send')
    assert.equal(dom.doc.activeElement, dom.editorInput, 'clicking Send restores focus immediately')
    assert.deepEqual(editorFocusSpy[0], { preventScroll: true })
    // Simulate a late frame drop to body after React disables the button -> next-frame verification restores focus!
    dom.doc.activeElement = dom.doc.body
    flushFrames()
    assert.equal(dom.doc.activeElement, dom.editorInput)
    gate2.resolve({ ok: true, value: { session: SESSION_REF, turnId: 'turn-btn-2' } })
    await p2
    flushFrames()
    assert.equal(dom.doc.activeElement, dom.editorInput)

    // 3. Steer while running: user intentionally moves focus to sidebar search mid-flight -> NEVER steals focus on settle!
    await book.change(d => {
      d.receipt = null
    })
    turnsOnServer = [{ id: 'turn-running', state: 'in-progress', items: [] }]
    currentDraft = { text: 'Steer now', note: '' }
    draftRef.current = currentDraft
    dom.doc.activeElement = dom.sendButton
    const gate3 = deferred()
    submitImpl = async () => await gate3.promise
    refresh()
    const p3 = sendsCtrl.send('steer', 'turn-running')
    assert.equal(dom.doc.activeElement, dom.editorInput)
    // User clicks sidebar search while steer RPC is in-flight!
    dom.doc.activeElement = dom.sidebarSearch
    flushFrames()
    assert.equal(dom.doc.activeElement, dom.sidebarSearch, 'must not steal intentional focus on deferred frame')
    gate3.resolve({ ok: true, value: { session: SESSION_REF, turnId: 'turn-running', inputId: 'inp-1' } })
    await p3
    flushFrames()
    assert.equal(dom.doc.activeElement, dom.sidebarSearch, 'must not steal intentional focus when RPC settles')

    // 4. Queue mode while running: clicking Queue button restores focus even when draft clears asynchronously!
    await book.change(d => {
      d.receipt = null
      d.queue = []
    })
    currentDraft = { text: 'Queued message', note: '' }
    draftRef.current = currentDraft
    dom.doc.activeElement = dom.sendButton
    refresh()
    const p4 = sendsCtrl.send('queue')
    // Simulate focus dropping to body when button becomes disabled during queue dispatch
    dom.doc.activeElement = dom.doc.body
    await p4
    flushFrames()
    assert.equal(book.data.queue.length, 1)
    assert.equal(dom.doc.activeElement, dom.editorInput, 'queue mode must restore composer focus after queueing')

    // 5. Direct shortcut send from Note panel returns focus to main composer, while intentionally
    // clicking back into the Note panel mid-flight is respected when the RPC settles.
    await book.change(d => {
      d.receipt = null
      d.queue = []
    })
    turnsOnServer = []
    currentDraft = { text: 'Main body', note: 'Extra note' }
    draftRef.current = currentDraft
    dom.doc.activeElement = dom.noteTextarea
    const gate5 = deferred()
    submitImpl = async () => await gate5.promise
    refresh()
    const p5 = sendsCtrl.send('send')
    assert.equal(dom.doc.activeElement, dom.editorInput, 'sending from Note panel returns focus to main composer')
    // User intentionally clicks back into the Note panel while RPC is in-flight.
    dom.doc.activeElement = dom.noteTextarea
    flushFrames()
    assert.equal(dom.doc.activeElement, dom.noteTextarea, 'deferred frame must not steal focus back from Note panel')
    gate5.resolve({ ok: true, value: { session: SESSION_REF, turnId: 'turn-note-5' } })
    await p5
    flushFrames()
    assert.equal(dom.doc.activeElement, dom.noteTextarea, 'RPC settle must not steal focus back from Note panel')
  } finally {
    globalThis.requestAnimationFrame = prevRaf
    globalThis.cancelAnimationFrame = prevCancelRaf
  }
})

test('isFreshLiveTurnHandoff gates optimistic-create -> ChatPane auto-focus cleanly', () => {
  const now = 1_700_000_000_000
  assert.equal(isFreshLiveTurnHandoff(undefined, now), false)
  assert.equal(
    isFreshLiveTurnHandoff({ targetKey: SESSION_KEY, baselineTurnCount: 0, createdAt: now - 500 }, now),
    true,
  )
  assert.equal(
    isFreshLiveTurnHandoff(
      { targetKey: SESSION_KEY, baselineTurnCount: 0, createdAt: now - FRESH_HANDOFF_FOCUS_WINDOW_MS - 1 },
      now,
    ),
    false,
  )
})
