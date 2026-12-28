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
  addWorkspaceFileReference,
  canonicalMentionPath,
  composeOutgoingDraftWithFileReferences,
  detectActiveAtMention,
  formatFileReferencesFallback,
  formatMentionChipLabel,
  MAX_WORKSPACE_FILE_REFERENCES,
  removeActiveAtMentionToken,
  removeLastWorkspaceFileReference,
  removeWorkspaceFileReference,
  resolveMentionPickerKeyAction,
  searchWorkspaceEntries,
  shouldRemoveLastReferenceOnBackspace,
  splitMentionDisplayPath,
  supportsStructuredFileReferences,
  toHostFileReferencesPayload,
  WORKSPACE_ENTRIES_ENDPOINT,
} = await import('../src/workspace-mentions.ts')
const {
  resolveSessionMentionWorkspace,
  WorkspaceMentionChips,
  WorkspaceMentionMenuItem,
  WorkspaceMentionPopover,
} = await import('../src/workspace-mention-picker.tsx')
const { sendSessionTextTurn } = await import('../src/chat-send.ts')
const { dispatchComposedChatSend } = await import('../src/use-chat-send.ts')
const { createFirstMessage } = await import('../src/create-first-message.ts')
const { composeCreateDraft, composeOutgoingDraftForSend } = await import('../src/use-composer-quotes.ts')
const { messages } = await import('../src/locales.ts')
const { mentionStrings } = await import('../src/locales-mentions.ts')
const { Notebook } = await import('../src/session.ts')

const SESSION_REF = { providerId: 'codex', remoteSessionId: 'chat-mentions-1' }

const SAMPLE_FILE = {
  path: '/repo/src/trace-panel.tsx',
  relativePath: 'src/trace-panel.tsx',
  name: 'trace-panel.tsx',
  kind: 'file',
  size: 4096,
}
const SAMPLE_FOLDER = {
  path: '/repo/packages/cli',
  relativePath: 'packages/cli',
  name: 'cli',
  kind: 'directory',
}

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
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

function makeSessionProjection(state = 'completed') {
  return {
    ref: SESSION_REF,
    hostId: 'host-local',
    cwd: '/repo',
    state: 'active',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    turns: [
      {
        id: 'turn-1',
        state,
        items: [{ id: 'item-u1', kind: 'user-message', text: 'hello' }],
      },
    ],
  }
}

test('@ trigger detection matches workspace queries and ignores emails or invalid tokens', () => {
  // Start-of-line triggers
  assert.deepEqual(detectActiveAtMention('@', 1), { start: 0, end: 1, query: '' })
  assert.deepEqual(detectActiveAtMention('@src/', 5), { start: 0, end: 5, query: 'src/' })
  assert.deepEqual(detectActiveAtMention('@trace', 6), { start: 0, end: 6, query: 'trace' })
  assert.deepEqual(detectActiveAtMention('@packages/cli', 13), { start: 0, end: 13, query: 'packages/cli' })

  // Preceded by space or newline, including mid-text caret
  assert.deepEqual(detectActiveAtMention('please inspect @src/app.tsx', 27), {
    start: 15,
    end: 27,
    query: 'src/app.tsx',
  })
  assert.deepEqual(detectActiveAtMention('line1\n@readme', 13), { start: 6, end: 13, query: 'readme' })
  assert.deepEqual(detectActiveAtMention('check @src/ before merge', 11), { start: 6, end: 11, query: 'src/' })

  // Emails & non-whitespace-preceded `@` MUST NOT trigger
  assert.equal(detectActiveAtMention('foo@bar.com', 11), undefined)
  assert.equal(detectActiveAtMention('email alice@example.org now', 23), undefined)
  assert.equal(detectActiveAtMention('a@b', 3), undefined)
  assert.equal(detectActiveAtMention('(@src/file.ts', 13), undefined)

  // Non-collapsed selection, space after token, duplicate `@`, or control chars do not trigger
  assert.equal(detectActiveAtMention('@src', 2, 4), undefined)
  assert.equal(detectActiveAtMention('@src file', 9), undefined)
  assert.equal(detectActiveAtMention('@a@b', 4), undefined)
  assert.equal(detectActiveAtMention('@foo\x00bar', 8), undefined)

  // Token removal cleanly strips `@<query>` and avoids double spaces
  assert.deepEqual(removeActiveAtMentionToken('@src/', { start: 0, end: 5, query: 'src/' }), { text: '', caret: 0 })
  assert.deepEqual(
    removeActiveAtMentionToken('check @src/ before merge', { start: 6, end: 11, query: 'src/' }),
    { text: 'check before merge', caret: 6 },
  )
  assert.deepEqual(
    removeActiveAtMentionToken('@packages/cli review this', { start: 0, end: 13, query: 'packages/cli' }),
    { text: 'review this', caret: 0 },
  )

  // Keyboard navigation (`ArrowDown`, `ArrowUp`, `Enter`, `Tab`, `Escape`)
  assert.deepEqual(resolveMentionPickerKeyAction({ key: 'ArrowDown', count: 3, highlightedIndex: 0 }), {
    type: 'highlight',
    index: 1,
  })
  assert.deepEqual(resolveMentionPickerKeyAction({ key: 'ArrowDown', count: 3, highlightedIndex: 2 }), {
    type: 'highlight',
    index: 0,
  })
  assert.deepEqual(resolveMentionPickerKeyAction({ key: 'ArrowUp', count: 3, highlightedIndex: 0 }), {
    type: 'highlight',
    index: 2,
  })
  assert.deepEqual(resolveMentionPickerKeyAction({ key: 'Enter', count: 3, highlightedIndex: 1 }), {
    type: 'select',
    index: 1,
  })
  assert.deepEqual(resolveMentionPickerKeyAction({ key: 'Tab', count: 3, highlightedIndex: 2 }), {
    type: 'select',
    index: 2,
  })
  assert.deepEqual(resolveMentionPickerKeyAction({ key: 'Escape', count: 3, highlightedIndex: 1 }), {
    type: 'close',
  })
  assert.equal(resolveMentionPickerKeyAction({ key: 'Enter', count: 3, highlightedIndex: 0, metaKey: true }), undefined)
  assert.equal(
    resolveMentionPickerKeyAction({ key: 'Enter', count: 3, highlightedIndex: 0, isComposing: true }),
    undefined,
  )
})

test('searchWorkspaceEntries supports Host RPC, POST HTTP fallback, no-workspace guard, and AbortError cancellation', async () => {
  // No workspace returns clean no-workspace reason without calling network
  assert.deepEqual(
    await searchWorkspaceEntries({ cwd: '', query: 'src' }),
    { ok: false, reason: 'no-workspace' },
  )
  assert.deepEqual(
    await searchWorkspaceEntries({ cwd: '   ', query: '' }),
    { ok: false, reason: 'no-workspace' },
  )

  // Host platform.workspace.searchEntries RPC returns files + directories, deduplicated & sanitized
  let rpcInput
  const rpcPlatform = {
    status: () => ({ mode: 'read-write', hostId: 'local', supportedCapabilities: ['turns.submit'] }),
    workspace: {
      contract: 'cordisx.platform-workspace/v1',
      schemaVersion: 1,
      async searchEntries(input) {
        rpcInput = input
        return {
          ok: true,
          entries: [
            SAMPLE_FILE,
            SAMPLE_FOLDER,
            { ...SAMPLE_FOLDER, path: '/repo/packages/cli/' }, // duplicate with trailing slash
            { path: '/repo/bad\0file', relativePath: 'bad', name: 'bad', kind: 'file' }, // rejected null byte
          ],
        }
      },
    },
  }
  assert.equal(supportsStructuredFileReferences(rpcPlatform), true)
  const rpcResult = await searchWorkspaceEntries({
    platform: rpcPlatform,
    cwd: '/repo',
    query: 'cli',
    limit: 20,
  })
  assert.deepEqual(rpcInput, { cwd: '/repo', query: 'cli', limit: 20 })
  assert.equal(rpcResult.ok, true)
  assert.equal(rpcResult.entries.length, 2)
  assert.equal(rpcResult.entries[0]?.kind, 'file')
  assert.equal(rpcResult.entries[1]?.kind, 'directory')

  // HTTP POST fallback when platform.workspace is absent
  let fetchedUrl = ''
  let fetchedInit
  const httpResult = await searchWorkspaceEntries({
    cwd: '/repo',
    query: 'trace',
    limit: 15,
    fetchImpl: async (url, init) => {
      fetchedUrl = String(url)
      fetchedInit = init
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, entries: [SAMPLE_FILE, SAMPLE_FOLDER] }
        },
      }
    },
  })
  assert.equal(fetchedUrl, WORKSPACE_ENTRIES_ENDPOINT)
  assert.equal(fetchedInit.method, 'POST')
  assert.deepEqual(JSON.parse(fetchedInit.body), { cwd: '/repo', query: 'trace', limit: 15 })
  assert.equal(httpResult.ok, true)
  assert.equal(httpResult.entries.length, 2)

  // 404/401 on older Host degrades gracefully to unsupported
  const unsupportedResult = await searchWorkspaceEntries({
    cwd: '/repo',
    query: '',
    fetchImpl: async () => ({
      ok: false,
      status: 404,
      async json() {
        return {}
      },
    }),
  })
  assert.deepEqual(unsupportedResult, { ok: false, reason: 'unsupported' })

  // Aborted stale search propagates AbortError for caller cancellation
  const abortController = new AbortController()
  abortController.abort()
  await assert.rejects(
    () =>
      searchWorkspaceEntries({
        cwd: '/repo',
        query: 'old',
        signal: abortController.signal,
        fetchImpl: async () => {
          const err = new Error('aborted')
          err.name = 'AbortError'
          throw err
        },
      }),
    err => err instanceof Error && err.name === 'AbortError',
  )
})

test('reference deduplication, unlimited size/file types, folder trailing slash formatting, and Backspace predicate', () => {
  // Zero size limit (500 MiB archive) & zero file-type limit (.zip, .pdf, .bin, directories)
  const hugeArchive = {
    path: '/repo/artifacts/release-bundle.zip',
    relativePath: 'artifacts/release-bundle.zip',
    name: 'release-bundle.zip',
    kind: 'file',
    size: 500 * 1024 * 1024,
  }
  const add1 = addWorkspaceFileReference([], SAMPLE_FILE)
  assert.equal(add1.added, true)
  const add2 = addWorkspaceFileReference(add1.references, SAMPLE_FOLDER)
  assert.equal(add2.added, true)
  const add3 = addWorkspaceFileReference(add2.references, hugeArchive)
  assert.equal(add3.added, true)
  assert.equal(add3.references.length, 3)

  // Canonical-path deduplication catches trailing slash variants
  const dupFolder = addWorkspaceFileReference(add3.references, {
    ...SAMPLE_FOLDER,
    path: '/repo/packages/cli/',
    relativePath: 'packages/cli/',
  })
  assert.equal(dupFolder.added, false)
  assert.equal(dupFolder.references.length, 3)
  assert.equal(
    canonicalMentionPath({ path: '/repo/packages/cli/', relativePath: 'packages/cli' }),
    '/repo/packages/cli',
  )

  // Distinct file vs folder display formatting
  assert.equal(formatMentionChipLabel(SAMPLE_FILE), 'src/trace-panel.tsx')
  assert.equal(formatMentionChipLabel(SAMPLE_FOLDER), 'packages/cli/')
  assert.deepEqual(splitMentionDisplayPath(SAMPLE_FILE), { primary: 'trace-panel.tsx', parent: 'src' })
  assert.deepEqual(splitMentionDisplayPath(SAMPLE_FOLDER), { primary: 'cli/', parent: 'packages' })

  // Removal by path and last-item removal
  const afterRemove = removeWorkspaceFileReference(add3.references, '/repo/packages/cli/')
  assert.equal(afterRemove.length, 2)
  assert.equal(removeLastWorkspaceFileReference(afterRemove).length, 1)

  // Backspace predicate triggers ONLY on empty text at 0..0 without modifiers or IME
  assert.equal(
    shouldRemoveLastReferenceOnBackspace({
      key: 'Backspace',
      draftText: '',
      selectionStart: 0,
      selectionEnd: 0,
      referenceCount: 1,
    }),
    true,
  )
  assert.equal(
    shouldRemoveLastReferenceOnBackspace({
      key: 'Backspace',
      draftText: 'x',
      selectionStart: 0,
      selectionEnd: 0,
      referenceCount: 1,
    }),
    false,
  )
  assert.equal(
    shouldRemoveLastReferenceOnBackspace({
      key: 'Backspace',
      draftText: '',
      selectionStart: 0,
      selectionEnd: 0,
      referenceCount: 1,
      isComposing: true,
    }),
    false,
  )

  // Enforces Host 50-reference cap cleanly
  let cappedList = []
  for (let i = 0; i < MAX_WORKSPACE_FILE_REFERENCES; i += 1) {
    const res = addWorkspaceFileReference(cappedList, {
      path: `/repo/f-${i}.ts`,
      relativePath: `f-${i}.ts`,
      name: `f-${i}.ts`,
      kind: 'file',
    })
    assert.equal(res.added, true)
    cappedList = res.references
  }
  const overflow = addWorkspaceFileReference(cappedList, {
    path: '/repo/overflow.ts',
    relativePath: 'overflow.ts',
    name: 'overflow.ts',
    kind: 'file',
  })
  assert.equal(overflow.added, false)
  assert.equal(overflow.capped, true)
})

test('SSR rendering: immutable file & folder chips, @ / + popover modes, and no-workspace disabled menu item', () => {
  const tZh = makeT(0)
  const tEn = makeT(1)

  // 1. Immutable collapsed chips with contenteditable="false", file vs folder icons, full path tooltip, × remove button
  const chipsHtml = renderToStaticMarkup(
    React.createElement(WorkspaceMentionChips, {
      t: tZh,
      references: [SAMPLE_FILE, SAMPLE_FOLDER],
      onRemove: () => {},
    }),
  )
  assert.match(chipsHtml, /contenteditable="false"/iu)
  assert.match(chipsHtml, /data-kind="file"/u)
  assert.match(chipsHtml, /data-kind="directory"/u)
  assert.match(chipsHtml, /src\/trace-panel\.tsx/u)
  assert.match(chipsHtml, /packages\/cli\//u)
  assert.match(chipsHtml, /title="\/repo\/src\/trace-panel\.tsx"/u)
  assert.match(chipsHtml, /title="\/repo\/packages\/cli"/u)
  assert.match(chipsHtml, /cx-mention-chip-remove/u)
  assert.doesNotMatch(chipsHtml, /<input\b|<textarea\b/u)

  // 2. Floating popover in `@` autocomplete mode showing both files & folders + added indicator
  const atHtml = renderToStaticMarkup(
    React.createElement(WorkspaceMentionPopover, {
      t: tZh,
      controller: {
        references: [SAMPLE_FILE],
        cwd: '/repo',
        hasWorkspace: true,
        mode: 'at',
        activeAt: { start: 0, end: 4, query: 'src' },
        query: 'src',
        entries: [SAMPLE_FILE, SAMPLE_FOLDER],
        loading: false,
        errorReason: undefined,
        highlightedIndex: 1,
        setBrowseQuery: () => {},
        setHighlightedIndex: () => {},
        openBrowsePicker: () => {},
        closePopover: () => {},
        selectEntry: () => {},
        removeReference: () => {},
        clearReferences: () => {},
        handleTextChange: () => {},
        handleTextareaChange: () => {},
        handleTextareaSelect: () => {},
        handleSelectionChange: () => {},
        handleComposerKeyDown: () => false,
      },
    }),
  )
  assert.match(atHtml, /data-mention-mode="at"/u)
  assert.match(atHtml, /@src/u)
  assert.match(atHtml, /trace-panel\.tsx/u)
  assert.match(atHtml, /cli\//u)
  assert.match(atHtml, /data-highlighted="true"/u)
  assert.match(atHtml, /已引用/u)

  // 3. Floating popover in `+` browse mode renders inline search input
  const browseHtml = renderToStaticMarkup(
    React.createElement(WorkspaceMentionPopover, {
      t: tEn,
      controller: {
        references: [],
        cwd: '/repo',
        hasWorkspace: true,
        mode: 'browse',
        activeAt: undefined,
        query: 'cli',
        entries: [SAMPLE_FOLDER],
        loading: false,
        errorReason: undefined,
        highlightedIndex: 0,
        setBrowseQuery: () => {},
        setHighlightedIndex: () => {},
        openBrowsePicker: () => {},
        closePopover: () => {},
        selectEntry: () => {},
        removeReference: () => {},
        clearReferences: () => {},
        handleTextChange: () => {},
        handleTextareaChange: () => {},
        handleTextareaSelect: () => {},
        handleSelectionChange: () => {},
        handleComposerKeyDown: () => false,
      },
    }),
  )
  assert.match(browseHtml, /data-mention-mode="browse"/u)
  assert.match(browseHtml, /type="search"/u)
  assert.match(browseHtml, /cli\//u)

  // 4. `+` menu item in no-workspace ("无工作项目") mode renders clean disabled state (`请先选择工作目录`)
  const disabledMenuHtml = renderToStaticMarkup(
    React.createElement(WorkspaceMentionMenuItem, {
      t: tZh,
      hasWorkspace: false,
      onSelect: () => {},
    }),
  )
  assert.match(disabledMenuHtml, /引用文件 \/ 文件夹/u)
  assert.match(disabledMenuHtml, /请先选择工作目录/u)
  assert.match(disabledMenuHtml, /disabled=""/u)
  assert.match(disabledMenuHtml, /aria-disabled="true"/u)

  // 5. Session workspace resolution returns local cwd vs none gracefully
  assert.deepEqual(
    resolveSessionMentionWorkspace({ chat: makeSessionProjection(), target: SESSION_REF }),
    { cwd: '/repo', isRemoteOrCloud: false },
  )
  assert.deepEqual(
    resolveSessionMentionWorkspace({ chat: { ...makeSessionProjection(), cwd: '' }, target: SESSION_REF }),
    { cwd: undefined, isRemoteOrCloud: false },
  )
})

test('send integration wires structured fileReferences in session & new-chat flows with older-Host fallback', async () => {
  const t = makeT(0)
  const refs = [SAMPLE_FILE, SAMPLE_FOLDER]
  const expectedPayload = toHostFileReferencesPayload(refs)
  assert.deepEqual(expectedPayload, [
    { path: '/repo/src/trace-panel.tsx', relativePath: 'src/trace-panel.tsx', name: 'trace-panel.tsx', kind: 'file' },
    { path: '/repo/packages/cli', relativePath: 'packages/cli', name: 'cli', kind: 'directory' },
  ])

  // 1. Existing session send + steer pass structured fileReferences on modern Host (including empty text!)
  const docs = makeMemoryDocs()
  const book = await Notebook.open(docs, SESSION_REF)
  const submitCalls = []
  const steerCalls = []
  const modernPlatform = {
    status: () => ({
      mode: 'read-write',
      hostId: 'host-local',
      supportedCapabilities: ['tasks.create', 'tasks.content.read', 'turns.submit', 'turns.control'],
    }),
    workspace: {
      contract: 'cordisx.platform-workspace/v1',
      schemaVersion: 1,
      async searchEntries() {
        return { ok: true, entries: refs }
      },
    },
    tasks: {
      async create() {
        return {
          ok: true,
          value: {
            status: 'created',
            session: {
              ref: SESSION_REF,
              hostId: 'host-local',
              model: { providerId: 'codex', modelId: 'gpt-5.4' },
              cwd: '/repo',
              state: 'active',
            },
          },
        }
      },
      async read() {
        return { ok: true, value: makeSessionProjection('completed') }
      },
    },
    turns: {
      async submit(input) {
        submitCalls.push(input)
        return { ok: true, value: { session: SESSION_REF, turnId: `turn-${submitCalls.length + 1}` } }
      },
      async control(input) {
        steerCalls.push(input)
        return { ok: true, value: { action: 'steer', session: SESSION_REF, turnId: 'turn-1' } }
      },
    },
  }

  let clearedCount = 0
  const composedModern = composeOutgoingDraftForSend({
    draft: { text: '', note: '' },
    quotes: [],
    annotations: [],
    hasFiles: false,
    annotationLabels: {
      noteLabel: '用户批注',
      sessionLabel: '会话',
      messageLabel: '消息',
      originLabel: '来源',
      excerptLabel: '摘录',
      userRoleLabel: '用户',
      assistantRoleLabel: '助手',
    },
    fileReferences: refs,
    platform: modernPlatform,
    t,
  })
  assert.equal(composedModern.ok, true)
  assert.equal(composedModern.source.text, '')
  assert.deepEqual(composedModern.fileReferences, expectedPayload)

  await sendSessionTextTurn({
    t,
    platform: modernPlatform,
    documents: docs,
    book,
    target: SESSION_REF,
    source: composedModern.source,
    fileReferences: composedModern.fileReferences,
    mode: 'send',
    models: [{ ref: { providerId: 'codex', modelId: 'gpt-5.4' }, hostId: 'host-local', features: [] }],
    runtimeTargets: [],
    resolveLatestForSend: () => ({
      activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
    }),
    recordConfirmedIdleChange: () => {},
    clearPendingAfterContinuation: () => {},
    read: async () => makeSessionProjection('completed'),
    live: () => true,
    onDraftSync: () => {},
    onSubmitted: () => {
      clearedCount += 1
    },
    onError: () => {},
  })
  assert.equal(clearedCount, 1)
  assert.equal(submitCalls.length, 1)
  assert.equal(submitCalls[0].message, '')
  assert.deepEqual(submitCalls[0].fileReferences, expectedPayload)

  // Clear receipt and test steer with fileReferences
  await book.change(d => {
    d.receipt = null
  })
  await sendSessionTextTurn({
    t,
    platform: modernPlatform,
    documents: docs,
    book,
    target: SESSION_REF,
    source: { text: 'check these', note: '' },
    fileReferences: expectedPayload,
    mode: 'steer',
    models: [{ ref: { providerId: 'codex', modelId: 'gpt-5.4' }, hostId: 'host-local', features: [] }],
    runtimeTargets: [],
    resolveLatestForSend: () => ({
      activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
    }),
    recordConfirmedIdleChange: () => {},
    clearPendingAfterContinuation: () => {},
    read: async () => makeSessionProjection('in-progress'),
    live: () => true,
    onDraftSync: () => {},
    onSubmitted: () => {},
    onError: () => {},
  })
  assert.equal(steerCalls.length, 1)
  assert.equal(steerCalls[0].message, 'check these')
  assert.deepEqual(steerCalls[0].fileReferences, expectedPayload)

  // 2. New chat (`web-chat-new`) createFirstMessage passes structured fileReferences on first turn
  const createDocs = makeMemoryDocs()
  const journal = await Notebook.open(createDocs, 'create-journal')
  const preparedCreate = composeCreateDraft({ text: 'inspect repo', note: '' }, [], refs, false, modernPlatform, t)
  assert.equal(preparedCreate.ok, true)
  assert.equal(preparedCreate.draft.text, 'inspect repo')
  assert.deepEqual(preparedCreate.fileReferences, expectedPayload)

  const createRes = await createFirstMessage({
    platform: modernPlatform,
    journal,
    model: { ref: { providerId: 'codex', modelId: 'gpt-5.4' }, hostId: 'host-local', features: [] },
    cwd: '/repo',
    draft: preparedCreate.draft,
    fileReferences: preparedCreate.fileReferences,
    live: () => true,
  })
  assert.equal(createRes.status, 'created')
  assert.equal(submitCalls.length, 2)
  assert.equal(submitCalls[1].message, 'inspect repo')
  assert.deepEqual(submitCalls[1].fileReferences, expectedPayload)

  // 3. Older Host fallback prepends clean `@relativePath` references without passing structured field
  const legacyPlatform = {
    status: () => ({ mode: 'read-write', hostId: 'legacy', supportedCapabilities: ['turns.submit'] }),
  }
  assert.equal(supportsStructuredFileReferences(legacyPlatform), false)
  assert.equal(formatFileReferencesFallback(refs), '@src/trace-panel.tsx @packages/cli/')

  const fallbackCreate = composeCreateDraft({ text: 'explain both', note: '' }, [], refs, false, legacyPlatform, t)
  assert.equal(fallbackCreate.ok, true)
  assert.equal(fallbackCreate.fileReferences, undefined)
  assert.equal(fallbackCreate.draft.text, '@src/trace-panel.tsx @packages/cli/\n\nexplain both')

  const fallbackEmpty = composeOutgoingDraftWithFileReferences({
    draft: { text: '', note: '' },
    references: refs,
    structuredSupported: false,
  })
  assert.equal(fallbackEmpty.ok, true)
  assert.equal(fallbackEmpty.source.text, '@src/trace-panel.tsx @packages/cli/')

  // 4. Combined stagedAttachments + fileReferences on modern Host pass BOTH fields together
  const staged = [{
    id: 'att-1',
    name: 'shot.png',
    path: '/home/u/.cordisx/attachments/default/att-1-shot.png',
    mediaType: 'image/png',
    size: 2048,
    sha256: 'a'.repeat(64),
    isImage: true,
  }]
  await book.change(d => {
    d.receipt = null
  })
  await sendSessionTextTurn({
    t,
    platform: modernPlatform,
    documents: docs,
    book,
    target: SESSION_REF,
    source: { text: 'look at both', note: '' },
    stagedAttachments: staged,
    fileReferences: expectedPayload,
    mode: 'send',
    models: [{ ref: { providerId: 'codex', modelId: 'gpt-5.4' }, hostId: 'host-local', features: [] }],
    runtimeTargets: [],
    resolveLatestForSend: () => ({
      activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
    }),
    recordConfirmedIdleChange: () => {},
    clearPendingAfterContinuation: () => {},
    read: async () => makeSessionProjection('completed'),
    live: () => true,
    onDraftSync: () => {},
    onSubmitted: () => {},
    onError: () => {},
  })
  assert.equal(submitCalls.length, 3)
  assert.deepEqual(submitCalls[2].stagedAttachments, staged)
  assert.deepEqual(submitCalls[2].fileReferences, expectedPayload)
})

test('dispatchComposedChatSend clears @file chips on accepted hasFiles send and restores unmutated draft on reject/cancel', async () => {
  const t = makeT(0)
  const refs = [SAMPLE_FILE, SAMPLE_FOLDER]
  const legacyFile = {
    id: 'f-1',
    name: 'notes.txt',
    mediaType: 'text/plain',
    byteLength: 5,
    data: Buffer.from('hello').toString('base64'),
  }
  const annotationLabels = {
    noteLabel: '用户批注',
    sessionLabel: '会话',
    messageLabel: '消息',
    originLabel: '来源',
    excerptLabel: '摘录',
    userRoleLabel: '用户',
    assistantRoleLabel: '助手',
  }

  // Case A: combined hasFiles + @file refs -> folded into source.text; rejected send MUST restore unmutated editor draft
  const docsA = makeMemoryDocs()
  const bookA = await Notebook.open(docsA, SESSION_REF)
  const editorDraftA = { text: 'check attachment', note: '' }
  await bookA.saveDraft(editorDraftA)
  let currentDraftA = editorDraftA
  let clearedRefsA = 0
  const composedWithFiles = composeOutgoingDraftForSend({
    draft: editorDraftA,
    quotes: [],
    annotations: [],
    hasFiles: true,
    annotationLabels,
    fileReferences: refs,
    platform: {
      status: () => ({ mode: 'read-write', hostId: 'host-local', supportedCapabilities: ['turns.submit'] }),
      workspace: { searchEntries: async () => ({ ok: true, entries: refs }) },
    },
    t,
  })
  assert.equal(composedWithFiles.ok, true)
  assert.equal(composedWithFiles.fileReferences, undefined)
  assert.match(composedWithFiles.source.text, /^@src\/trace-panel\.tsx @packages\/cli\/\n\ncheck attachment$/u)

  const modelWithFiles = {
    ref: { providerId: 'codex', modelId: 'gpt-5.4' },
    hostId: 'host-local',
    features: ['turn-input-files/v1'],
  }
  const rejectFilesPlatform = {
    status: () => ({ mode: 'read-write', hostId: 'host-local', supportedCapabilities: ['turns.submit'] }),
    turns: {
      async submitWithFiles() {
        return { ok: false, error: { code: 'permission-denied', message: 'denied' } }
      },
    },
  }
  await assert.rejects(
    () =>
      dispatchComposedChatSend({
        t,
        platform: rejectFilesPlatform,
        documents: docsA,
        book: bookA,
        target: SESSION_REF,
        chat: makeSessionProjection('completed'),
        draft: editorDraftA,
        source: composedWithFiles.source,
        mode: 'send',
        hasFiles: true,
        quotesSnapshot: [],
        annotationsSnapshot: [],
        fileReferences: composedWithFiles.fileReferences,
        models: [modelWithFiles],
        runtimeTargets: [],
        targetState: {
          resolveLatestForSend: () => ({
            activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
          }),
          recordConfirmedIdleChange: () => {},
          clearPendingAfterContinuation: () => {},
        },
        activeSelection: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
        latestSelectionRef: { current: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' } },
        composerFiles: { files: [legacyFile], readyStagedAttachments: [], consumeStagedAttachments: () => {} },
        composerQuotes: { clearSentQuotes: () => {} },
        messageAnnotations: { clearSentAnnotations: () => {} },
        fileReceiptReconciliation: { recordAcceptedSend: () => {} },
        liveTurn: { markSubmittedTurn: () => {} },
        read: async () => makeSessionProjection('completed'),
        live: () => true,
        setDraft: next => {
          currentDraftA = typeof next === 'function' ? next(currentDraftA) : next
        },
        showError: () => {},
        onClearSentMeta: () => {},
        onClearSentFileReferences: () => {
          clearedRefsA += 1
        },
      }),
    /permission-denied/u,
  )
  assert.equal(
    bookA.data.draft.text,
    'check attachment',
    'rejected hasFiles send must not leak folded @path into draft',
  )
  assert.equal(currentDraftA.text, 'check attachment')
  assert.equal(clearedRefsA, 0)

  // Case B: accepted hasFiles + @file refs MUST clear @file reference chips via onClearSentFileReferences
  const acceptFilesPlatform = {
    status: () => ({ mode: 'read-write', hostId: 'host-local', supportedCapabilities: ['turns.submit'] }),
    turns: {
      async submitWithFiles() {
        return { ok: true, value: { session: SESSION_REF, turnId: 'turn-files-1' } }
      },
    },
  }
  await dispatchComposedChatSend({
    t,
    platform: acceptFilesPlatform,
    documents: docsA,
    book: bookA,
    target: SESSION_REF,
    chat: makeSessionProjection('completed'),
    draft: editorDraftA,
    source: composedWithFiles.source,
    mode: 'send',
    hasFiles: true,
    quotesSnapshot: [],
    annotationsSnapshot: [],
    fileReferences: composedWithFiles.fileReferences,
    models: [modelWithFiles],
    runtimeTargets: [],
    targetState: {
      resolveLatestForSend: () => ({
        activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
      }),
      recordConfirmedIdleChange: () => {},
      clearPendingAfterContinuation: () => {},
    },
    activeSelection: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
    latestSelectionRef: { current: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' } },
    composerFiles: { files: [legacyFile], readyStagedAttachments: [], consumeStagedAttachments: () => {} },
    composerQuotes: { clearSentQuotes: () => {} },
    messageAnnotations: { clearSentAnnotations: () => {} },
    fileReceiptReconciliation: { recordAcceptedSend: () => {} },
    liveTurn: { markSubmittedTurn: () => {} },
    read: async () => makeSessionProjection('completed'),
    live: () => true,
    setDraft: next => {
      currentDraftA = typeof next === 'function' ? next(currentDraftA) : next
    },
    showError: () => {},
    onClearSentMeta: () => {},
    onClearSentFileReferences: () => {
      clearedRefsA += 1
    },
  })
  assert.equal(clearedRefsA, 1, 'accepted hasFiles send must clear @file/@folder chips')

  // Case C: older Host folded @file refs without hasFiles -> rejected send MUST restore unmutated editor draft
  const docsC = makeMemoryDocs()
  const bookC = await Notebook.open(docsC, SESSION_REF)
  const editorDraftC = { text: 'older host msg', note: '' }
  await bookC.saveDraft(editorDraftC)
  let currentDraftC = editorDraftC
  const olderRejectPlatform = {
    status: () => ({ mode: 'read-write', hostId: 'legacy', supportedCapabilities: ['turns.submit'] }),
    turns: {
      async submit() {
        return { ok: false, error: { code: 'permission-denied', message: 'denied' } }
      },
    },
  }
  const composedOlder = composeOutgoingDraftForSend({
    draft: editorDraftC,
    quotes: [],
    annotations: [],
    hasFiles: false,
    annotationLabels,
    fileReferences: refs,
    platform: olderRejectPlatform,
    t,
  })
  assert.equal(composedOlder.ok, true)
  assert.equal(composedOlder.fileReferences, undefined)
  await assert.rejects(
    () =>
      dispatchComposedChatSend({
        t,
        platform: olderRejectPlatform,
        documents: docsC,
        book: bookC,
        target: SESSION_REF,
        chat: makeSessionProjection('completed'),
        draft: editorDraftC,
        source: composedOlder.source,
        mode: 'send',
        hasFiles: false,
        quotesSnapshot: [],
        annotationsSnapshot: [],
        fileReferences: composedOlder.fileReferences,
        models: [modelWithFiles],
        runtimeTargets: [],
        targetState: {
          resolveLatestForSend: () => ({
            activeChoice: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
          }),
          recordConfirmedIdleChange: () => {},
          clearPendingAfterContinuation: () => {},
        },
        activeSelection: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' },
        latestSelectionRef: { current: { providerId: 'codex', modelId: 'gpt-5.4', hostId: 'host-local' } },
        composerFiles: { files: [], readyStagedAttachments: [], consumeStagedAttachments: () => {} },
        composerQuotes: { clearSentQuotes: () => {} },
        messageAnnotations: { clearSentAnnotations: () => {} },
        fileReceiptReconciliation: { recordAcceptedSend: () => {} },
        liveTurn: { markSubmittedTurn: () => {} },
        read: async () => makeSessionProjection('completed'),
        live: () => true,
        setDraft: next => {
          currentDraftC = typeof next === 'function' ? next(currentDraftC) : next
        },
        showError: () => {},
        onClearSentMeta: () => {},
        onClearSentFileReferences: () => {},
      }),
    /permission-denied/u,
  )
  assert.equal(
    bookC.data.draft.text,
    'older host msg',
    'rejected older-Host send must not leak folded @path into draft',
  )
  assert.equal(currentDraftC.text, 'older host msg')
})

test('source, locale-key, and CSS governance contracts for workspace mentions', async () => {
  const HOST_LOCALE_KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,95}$/
  for (const key of Object.keys(mentionStrings)) {
    assert.match(key, HOST_LOCALE_KEY_PATTERN, `locale key ${key} must conform to Host LOCAL_ID_PATTERN`)
  }

  const [css, chatPaneSrc, optimisticSendsSrc, createComposerSrc, overviewPageSrc] = await Promise.all([
    readFile(new URL('../src/workspace-mention-picker.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-optimistic-sends.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-page.tsx', import.meta.url), 'utf8'),
  ])

  // CSS rules: zero !important, zero Host .cxr- piercing, :focus-visible + reduced motion present
  assert.doesNotMatch(css, /!important/iu)
  assert.doesNotMatch(css, /\.cxr-/u)
  assert.match(css, /:focus-visible/u)
  assert.match(css, /prefers-reduced-motion: reduce/u)

  // Both composers wire WorkspaceMentionOverlay and clear/pass fileReferences on send
  assert.match(chatPaneSrc, /<WorkspaceMentionOverlay\b/u)
  assert.match(`${chatPaneSrc}\n${optimisticSendsSrc}`, /workspaceMentions\.clearReferences\(\)/u)
  assert.match(createComposerSrc, /<WorkspaceMentionOverlay\b/u)
  assert.match(createComposerSrc, /<WorkspaceMentionMenuItem\b/u)
  assert.match(overviewPageSrc, /setCreateFileRefs\(\[\]\)/u)
})
