import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'
import { makeDocsMemory, SESSION_REF } from './turn-files-fixtures.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => React.createElement(
  'div',
  { className: 'cx-menu-anchor' },
  trigger,
  open ? React.createElement('div', { className, role, 'aria-label': ariaLabel }, content) : null,
)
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
const { messages } = await import('../src/locales.ts')
const {
  buildChatHistoryNotices,
  ChatHistoryNoticeList,
  historyNoticesSignature,
  isPlainAcceptedSendReceipt,
  shouldShowReceiptNotice,
  STALLED_ACCEPTED_RECEIPT_MS,
} = await import('../src/chat-history-error.tsx')
const { ChatTurnList } = await import('../src/chat-turn-list.tsx')
const { ChatHeader } = await import('../src/chat-header.tsx')
const { OverviewCreatePane } = await import('../src/overview-create-pane.tsx')
const { executeOptimisticCreate } = await import('../src/optimistic-create.tsx')
const { Notebook } = await import('../src/session.ts')
const { clearAllToasts, getToastsSnapshot } = await import('../src/toast-notifications.tsx')

const zh = messages(0)
const t = key => zh[key] ?? key

const SAMPLE_CHAT = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: SESSION_REF,
  hostId: 'codex-local',
  model: { providerId: 'openai', modelId: 'gpt-5.4' },
  title: '历史消息错误测试',
  state: 'active',
  cwd: '/workspace/app',
  turns: [
    {
      id: 'turn-1',
      state: 'completed',
      items: [
        { id: 'msg-u1', kind: 'user-message', text: '帮我执行一次受限目录检查。' },
      ],
    },
  ],
}

const SAMPLE_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', modelId: 'gpt-5.4' },
  hostId: 'codex-local',
  label: 'gpt-5.4',
  isDefault: true,
  features: ['creation-settings/v1'],
}

test('buildChatHistoryNotices orders unconfirmed receipts, unverified creation, native questions, omitted images, and session errors cleanly', () => {
  assert.equal(STALLED_ACCEPTED_RECEIPT_MS, 8_000)

  const plainAccepted = {
    id: 'rcpt-plain',
    action: 'send',
    state: 'accepted',
    draft: { text: 'hi', note: '' },
  }
  assert.equal(isPlainAcceptedSendReceipt(plainAccepted), true)
  assert.equal(shouldShowReceiptNotice(plainAccepted, undefined), false)
  assert.equal(shouldShowReceiptNotice(plainAccepted, 'rcpt-plain'), true)

  let refreshCalls = 0
  let releaseArgs
  let dismissedError = 0
  let dismissedOmitted = 0

  const entries = buildChatHistoryNotices({
    t,
    error: '本次操作未获授权。',
    receipt: {
      id: 'rcpt-uncertain',
      action: 'send',
      state: 'dispatching',
      draft: { text: 'hello', note: '' },
    },
    creationUnverified: true,
    unsupportedQuestion: true,
    omittedImageCount: 2,
    busy: false,
    onRefresh: () => {
      refreshCalls++
    },
    onReleaseReceipt: (id, isFile) => {
      releaseArgs = [id, isFile]
    },
    onDismissError: () => {
      dismissedError++
    },
    onDismissOmittedImageNotice: () => {
      dismissedOmitted++
    },
  })

  assert.deepEqual(
    entries.map(item => [item.id, item.tone]),
    [
      ['receipt:rcpt-uncertain', 'warning'],
      ['creation-unverified', 'warning'],
      ['unsupported-question', 'warning'],
      ['omitted-images:2', 'info'],
      ['session-error:本次操作未获授权。', 'error'],
    ],
  )
  assert.ok(historyNoticesSignature(entries).includes('本次操作未获授权。'))

  // Receipt exposes both read-only refresh and unlock recovery actions.
  const receiptEntry = entries[0]
  assert.deepEqual(
    receiptEntry.actions?.map(a => a.label),
    [t('history.error.refresh'), t('ack.input')],
  )
  receiptEntry.actions[0].onClick()
  receiptEntry.actions[1].onClick()
  assert.equal(refreshCalls, 1)
  assert.deepEqual(releaseArgs, ['rcpt-uncertain', false])

  // Omitted-image notice and session error are cleanly dismissable.
  entries[3].onDismiss?.()
  entries[4].onDismiss?.()
  assert.equal(dismissedOmitted, 1)
  assert.equal(dismissedError, 1)

  // Failed file receipt escalates to error tone.
  const failedFileEntries = buildChatHistoryNotices({
    t,
    error: '',
    receipt: {
      id: 'rcpt-file-fail',
      action: 'send',
      state: 'accepted',
      withFiles: true,
      turnOutcome: 'failed',
      draft: { text: 'attach', note: '' },
    },
    hasMemoryFiles: true,
  })
  assert.equal(failedFileEntries.length, 1)
  assert.equal(failedFileEntries[0].tone, 'error')
})

test('ChatTurnList renders session errors and unconfirmed receipts inside .cx-log-inner while ChatHeader pushes zero Toasts', () => {
  clearAllToasts()

  const notices = buildChatHistoryNotices({
    t,
    error: '本次操作未获授权。',
    receipt: {
      id: 'rcpt-1',
      action: 'send',
      state: 'dispatching',
      draft: { text: 'hello', note: '' },
    },
    onRefresh: () => {},
    onReleaseReceipt: () => {},
    onDismissError: () => {},
  })

  const listHtml = renderToStaticMarkup(
    React.createElement(ChatTurnList, {
      t,
      chat: SAMPLE_CHAT,
      error: '本次操作未获授权。',
      historyNotices: notices,
      logRef: { current: null },
      busy: false,
      onScrollStickChange: () => {},
      onCopyMessage: () => {},
      onQuoteMessage: () => {},
      onCommentMessage: () => {},
    }),
  )

  assert.match(listHtml, /class="cx-log-inner"/u)
  assert.match(listHtml, /class="cx-history-error-list"/u)
  assert.match(listHtml, /class="cx-history-error"[^>]*data-tone="warning"[^>]*role="status"/u)
  assert.match(listHtml, /class="cx-history-error"[^>]*data-tone="error"[^>]*role="alert"/u)
  assert.match(listHtml, /本次操作未获授权。/u)
  assert.match(listHtml, /上次请求结果待核对，自动发送已暂停。/u)
  assert.match(listHtml, /已核对记录，解除暂停/u)
  assert.match(listHtml, /刷新核对/u)
  assert.doesNotMatch(listHtml, /cx-notice/u)
  // User bubble appears before the history error entry inside .cx-log-inner.
  assert.ok(
    listHtml.indexOf('帮我执行一次受限目录检查。') < listHtml.indexOf('本次操作未获授权。'),
    'history error entry must appear below the latest user bubble',
  )

  // Initial load failure (!chat) omits loading placeholder and displays the error inside .cx-log-inner.
  const loadFailHtml = renderToStaticMarkup(
    React.createElement(ChatTurnList, {
      t,
      chat: undefined,
      error: '当前运行时连接暂不可执行此写入操作',
      logRef: { current: null },
      busy: false,
      onScrollStickChange: () => {},
      onCopyMessage: () => {},
      onQuoteMessage: () => {},
      onCommentMessage: () => {},
    }),
  )
  assert.doesNotMatch(loadFailHtml, /正在加载会话记录/u)
  assert.match(loadFailHtml, /class="cx-history-error"[^>]*data-tone="error"/u)
  assert.match(loadFailHtml, /当前运行时连接暂不可执行此写入操作/u)

  // ChatHeader emits zero inline notices and pushes zero Toasts for chat errors.
  const headerHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t,
      platform: {},
      target: SESSION_REF,
      chat: SAMPLE_CHAT,
      supportedCapabilities: [],
      creationUnverified: true,
      hasOutstanding: false,
      busy: false,
      error: '本次操作未获授权。',
      feedback: '',
      unsupportedQuestion: true,
      work: async () => {},
      read: async () => SAMPLE_CHAT,
      live: () => true,
      onFeedback: () => {},
      onError: () => {},
    }),
  )
  assert.doesNotMatch(headerHtml, /cx-chat-notices|cx-notice|本次操作未获授权/u)
  assert.equal(getToastsSnapshot().length, 0)
  assert.equal(renderToStaticMarkup(React.createElement(ChatHistoryNoticeList, { entries: [] })), '')
})

test('OverviewCreatePane renders failed creation attempts and pending creation checks inside .cx-chat-log .cx-log-inner', () => {
  const dummyFilesController = {
    files: [],
    readyStagedAttachments: [],
    reading: false,
    stagedUploading: false,
    pasteRejectionBlocked: false,
    sendEvaluation: { allowed: true, incompatibleFileIds: [] },
    rejections: [],
    disabledPasteNames: [],
    capability: { canSelectText: true, acceptAttr: '*/*' },
    stagingMode: 'path-based',
    inputRef: { current: null },
    handleFileInputChange: () => {},
    handlePaste: () => {},
    dropZoneProps: {},
    openFilePicker: () => {},
    removeFile: () => {},
    dismissNotices: () => {},
  }

  const baseProps = {
    t,
    showExpandListButton: false,
    models: [SAMPLE_MODEL],
    sessions: [],
    runtimeTargets: [],
    providerFilter: 'openai',
    setProviderFilter: () => {},
    chosen: JSON.stringify(['codex-local', 'openai', 'gpt-5.4']),
    setChosen: () => {},
    selectedModel: SAMPLE_MODEL,
    choices: { effort: '', mcp: 'default', names: '' },
    setChoices: () => {},
    cwd: '/workspace/app',
    setCwd: () => {},
    draft: { text: '测试创建失败草稿', note: '' },
    onDraftChange: () => {},
    filesController: dummyFilesController,
    busy: false,
    pending: false,
    canCreateAndSend: true,
    onExpandList: () => {},
    onReturnToList: () => {},
    onSend: () => {},
  }

  // Clean state: no history stage, composer not docked; header shows left create icon and omits close button.
  const cleanHtml = renderToStaticMarkup(React.createElement(OverviewCreatePane, baseProps))
  assert.doesNotMatch(cleanHtml, /cx-history-error|data-docked="true"/u)
  assert.match(
    cleanHtml,
    /<div class="cx-header-identity"><span class="cx-header-title-icon" aria-hidden="true">[\s\S]*?<\/span><h2 class="cx-pane-title" title="新建对话">新建对话<\/h2><\/div>/u,
  )
  assert.doesNotMatch(cleanHtml, /取消新建对话|cx-header-actions/u)

  // Creation error + pending check: renders user's attempted bubble + error & pending notices in .cx-log-inner!
  const failedHtml = renderToStaticMarkup(
    React.createElement(OverviewCreatePane, {
      ...baseProps,
      pending: true,
      createError: '本次操作未获授权。',
      failedAttempt: {
        messageText: '帮我创建新的排查对话',
        note: '',
        attachmentNames: ['trace.log'],
      },
      onDismissCreateError: () => {},
      onRefreshPendingCreation: () => {},
      onAckPendingCreation: () => {},
    }),
  )
  assert.match(failedHtml, /class="cx-chat-log"/u)
  assert.match(failedHtml, /class="cx-log-inner"/u)
  assert.match(failedHtml, /data-create-attempt="true"/u)
  assert.match(failedHtml, /帮我创建新的排查对话/u)
  assert.match(failedHtml, /trace\.log/u)
  assert.match(failedHtml, /创建结果待核对。请先查询会话列表。/u)
  assert.match(failedHtml, /已核对，解除暂停/u)
  assert.match(failedHtml, /本次操作未获授权。/u)
  assert.match(failedHtml, /data-docked="true"/u)
  assert.doesNotMatch(failedHtml, /cx-notice/u)
  assert.ok(
    failedHtml.indexOf('帮我创建新的排查对话') < failedHtml.indexOf('本次操作未获授权。'),
    'creation error must appear below the attempted user message bubble',
  )
})

test('executeOptimisticCreate routes definite creation errors to onCreateAttemptFailed and post-create send errors to activateSession notice', async () => {
  const docs = makeDocsMemory()
  const journal = await Notebook.open(docs, 'creation-v1')
  const sidebarErrors = []
  const failedAttempts = []

  await executeOptimisticCreate({
    t,
    platform: {
      status: () => ({
        mode: 'connected',
        hostId: 'codex-local',
        supportedCapabilities: ['tasks.create', 'turns.submit'],
      }),
      tasks: {
        async create() {
          return { ok: false, error: { code: 'permission-denied' } }
        },
      },
    },
    hostId: 'codex-local',
    caps: ['tasks.create', 'turns.submit'],
    models: [SAMPLE_MODEL],
    runtimeTargets: [],
    chosen: JSON.stringify(['codex-local', 'openai', 'gpt-5.4']),
    cwd: '/workspace/app',
    choices: { effort: '', mcp: 'default', names: '' },
    createDraft: { text: '需要授权的消息', note: '' },
    createQuotes: [],
    createFileRefs: [],
    createFiles: {
      files: [],
      readyStagedAttachments: [],
      reading: false,
      stagedUploading: false,
      pasteRejectionBlocked: false,
      sendEvaluation: { allowed: true },
      consumeStagedAttachments: () => {},
      detachLocalFiles: () => {},
      removeFiles: () => {},
    },
    pending: false,
    pendingCreateMigrations: [],
    getJournal: () => journal,
    getCreateIntent: () => undefined,
    setCreateIntent: () => {},
    getLatestView: () => ({ route: undefined, routeKey: '', creating: true }),
    isLive: () => true,
    setError: msg => {
      if (msg) sidebarErrors.push(msg)
    },
    onCreateAttemptFailed: (attempt, message) => failedAttempts.push({ attempt, message }),
    setPending: () => {},
    setPendingCreateMigrations: () => {},
    setOptimisticCreate: () => {},
    setCreateDraft: () => {},
    setCreateQuotes: () => {},
    setCreateFileRefs: () => {},
    clearCreateComposer: () => {},
    setSessions: () => {},
    mutateOrg: () => {},
    updatePendingFileHandoffs: () => {},
    setRecentLiveTurn: () => {},
    activateSession: () => {},
  })

  assert.equal(failedAttempts.length, 1)
  assert.equal(failedAttempts[0].attempt.messageText, '需要授权的消息')
  assert.equal(failedAttempts[0].message, t('permission-denied'))
  assert.deepEqual(sidebarErrors, [], 'creation errors must not spill into sidebar Toast error state')

  // When session creation succeeds but initial turn submit fails, pass error via activateSession notice (renders in ChatPane history).
  const activated = []
  const createdSession = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-created-send-fail' },
    hostId: 'codex-local',
    model: SAMPLE_MODEL.ref,
    title: '新建会话',
    state: 'active',
    cwd: '/workspace/app',
    turns: [],
  }
  await executeOptimisticCreate({
    t,
    platform: {
      status: () => ({
        mode: 'connected',
        hostId: 'codex-local',
        supportedCapabilities: ['tasks.create', 'turns.submit'],
      }),
      tasks: {
        async create() {
          return { ok: true, value: { status: 'created', settingsStatus: 'applied', session: createdSession } }
        },
        async read() {
          return { ok: true, value: createdSession }
        },
      },
      turns: {
        async submit() {
          return { ok: false, error: { code: 'permission-denied' } }
        },
      },
    },
    hostId: 'codex-local',
    caps: ['tasks.create', 'turns.submit'],
    models: [SAMPLE_MODEL],
    runtimeTargets: [],
    chosen: JSON.stringify(['codex-local', 'openai', 'gpt-5.4']),
    cwd: '/workspace/app',
    choices: { effort: '', mcp: 'default', names: '' },
    createDraft: { text: '首条消息发送失败测试', note: '' },
    createQuotes: [],
    createFileRefs: [],
    createFiles: {
      files: [],
      readyStagedAttachments: [],
      reading: false,
      stagedUploading: false,
      pasteRejectionBlocked: false,
      sendEvaluation: { allowed: true },
      consumeStagedAttachments: () => {},
      detachLocalFiles: () => {},
      removeFiles: () => {},
    },
    pending: false,
    pendingCreateMigrations: [],
    getJournal: () => journal,
    getCreateIntent: () => undefined,
    setCreateIntent: () => {},
    getLatestView: () => ({ route: undefined, routeKey: '', creating: true }),
    isLive: () => true,
    setError: msg => {
      if (msg) sidebarErrors.push(msg)
    },
    onCreateAttemptFailed: () => {},
    setPending: () => {},
    setPendingCreateMigrations: () => {},
    setOptimisticCreate: () => {},
    setCreateDraft: () => {},
    setCreateQuotes: () => {},
    setCreateFileRefs: () => {},
    clearCreateComposer: () => {},
    setSessions: () => {},
    mutateOrg: () => {},
    updatePendingFileHandoffs: () => {},
    setRecentLiveTurn: () => {},
    activateSession: (ref, notice) => activated.push({ ref, notice }),
  })

  assert.equal(activated.length, 1)
  assert.equal(activated[0].notice, t('permission-denied'))
  assert.deepEqual(sidebarErrors, [])
})

test('chat-history-error.css follows CordisX CSS governance (zero !important, zero .cxr-* piercing, focus-visible, reduced motion)', async () => {
  const css = await readFile(new URL('../src/chat-history-error.css', import.meta.url), 'utf8')
  assert.match(css, /\.cx-history-error-list\b/u)
  assert.match(css, /\.cx-history-error\[data-tone="error"\]/u)
  assert.match(css, /\.cx-history-error\[data-tone="warning"\]/u)
  assert.match(css, /\.cx-history-error\[data-tone="info"\]/u)
  assert.match(css, /:focus-visible/u)
  assert.match(css, /prefers-reduced-motion:\s*reduce/u)
  assert.doesNotMatch(css, /!important/iu)
  assert.doesNotMatch(css, /\.cxr-/u)
  assert.ok(css.split('\n').length <= 250, `chat-history-error.css should stay compact, got ${css.split('\n').length}L`)
})
