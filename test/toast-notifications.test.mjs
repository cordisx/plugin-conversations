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
  clearAllToasts,
  DEFAULT_TOAST_DURATION_MS,
  dismissToast,
  dismissToastByUser,
  getToastsSnapshot,
  MAX_VISIBLE_TOASTS,
  pauseToastTimer,
  pushToast,
  resumeToastTimer,
  ToastViewport,
} = await import('../src/toast-notifications.tsx')
const { CreationNotices } = await import('../src/creation-notices.tsx')
const { ChatHeader } = await import('../src/chat-header.tsx')
const { ComposerFileTray } = await import('../src/composer-file-tray.tsx')

const dict = messages(0)
const t = key => dict[key] ?? key

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

test('toast store deduplicates consecutive identical errors, caps stack, and supports pause/resume auto-dismiss', async () => {
  clearAllToasts()
  assert.equal(DEFAULT_TOAST_DURATION_MS, 5000)
  assert.equal(MAX_VISIBLE_TOASTS, 4)

  // Empty/whitespace messages are ignored.
  assert.equal(pushToast({ tone: 'error', message: '   ' }), '')
  assert.equal(getToastsSnapshot().length, 0)

  // Consecutive identical errors deduplicate into one toast and increment count (even across distinct dedupeKeys).
  const id1 = pushToast({
    tone: 'error',
    message: 'Runtime connection failed',
    dedupeKey: 'sidebar:err',
    durationMs: 0,
  })
  const id2 = pushToast({ tone: 'error', message: 'Runtime connection failed', dedupeKey: 'header:err', durationMs: 0 })
  assert.equal(id1, id2)
  assert.equal(getToastsSnapshot().length, 1)
  assert.equal(getToastsSnapshot()[0].count, 2)

  // Stack caps cleanly at MAX_VISIBLE_TOASTS.
  pushToast({ tone: 'warning', message: 'Warning 2', durationMs: 0 })
  pushToast({ tone: 'info', message: 'Info 3', durationMs: 0 })
  pushToast({ tone: 'error', message: 'Error 4', durationMs: 0 })
  pushToast({ tone: 'error', message: 'Error 5', durationMs: 0 })
  assert.equal(getToastsSnapshot().length, MAX_VISIBLE_TOASTS)
  assert.deepEqual(
    getToastsSnapshot().map(item => item.message),
    ['Warning 2', 'Info 3', 'Error 4', 'Error 5'],
  )

  // dismissToast removes silently; dismissToastByUser triggers onDismiss callback.
  clearAllToasts()
  let silentDismissCalls = 0
  let userDismissCalls = 0
  const silentId = pushToast({
    tone: 'warning',
    message: 'Programmatic clear',
    durationMs: 0,
    onDismiss: () => {
      silentDismissCalls++
    },
  })
  dismissToast(silentId)
  assert.equal(silentDismissCalls, 0)

  const userId = pushToast({
    tone: 'error',
    message: 'User dismissed error',
    durationMs: 0,
    onDismiss: () => {
      userDismissCalls++
    },
  })
  dismissToastByUser(userId)
  assert.equal(userDismissCalls, 1)
  assert.equal(getToastsSnapshot().length, 0)

  // Auto-dismiss pauses while hovered and resumes cleanly afterwards.
  let expiredCalls = 0
  const autoId = pushToast({
    tone: 'info',
    message: 'Auto dismiss test',
    durationMs: 60,
    onDismiss: () => {
      expiredCalls++
    },
  })
  await wait(20)
  pauseToastTimer(autoId)
  await wait(80)
  assert.equal(getToastsSnapshot().length, 1, 'paused toast must stay visible while hovered')
  assert.equal(expiredCalls, 0)

  resumeToastTimer(autoId)
  await wait(460)
  assert.equal(getToastsSnapshot().length, 0, 'resumed toast must auto-dismiss cleanly')
  assert.equal(expiredCalls, 1)
})

test('ToastViewport SSR renders fixed overlay cards while CreationNotices, ChatHeader, and ComposerFileTray emit zero inline .cx-notice nodes', () => {
  clearAllToasts()
  assert.equal(renderToStaticMarkup(React.createElement(ToastViewport, null)), '')

  pushToast({
    tone: 'error',
    message: '本次操作未获授权。',
    durationMs: 0,
    action: { label: '重试', onClick: () => {} },
  })
  pushToast({
    tone: 'warning',
    message: '创建结果待核对。',
    durationMs: 0,
  })

  const viewportHtml = renderToStaticMarkup(
    React.createElement(ToastViewport, { dismissLabel: '关闭', regionLabel: '通知' }),
  )
  assert.match(viewportHtml, /class="cx-toast-viewport"/u)
  assert.match(viewportHtml, /data-toast-tone="error"[^>]*role="alert"/u)
  assert.match(viewportHtml, /data-toast-tone="warning"[^>]*role="status"/u)
  assert.match(viewportHtml, /class="cx-toast-action"[^>]*>重试<\/button>/u)
  assert.match(viewportHtml, /class="cx-toast-dismiss"[^>]*aria-label="关闭"/u)
  clearAllToasts()

  // CreationNotices renders empty string even with active error, pending receipt, and pending file migrations.
  const creationHtml = renderToStaticMarkup(
    React.createElement(CreationNotices, {
      t,
      platform: {},
      error: '运行时未能确认结果',
      pending: true,
      pendingCreateMigrations: [
        {
          operationId: 'op-1',
          destination: { providerId: 'openai', remoteSessionId: 'sess-1' },
          fileIds: ['f1'],
          createdAt: '2026-12-10T00:00:00Z',
        },
      ],
      busy: false,
      documents: {},
      getJournal: () => undefined,
      refresh: async () => {},
      work: async () => {},
      live: () => true,
      onRecoveredSession: () => {},
      onRecoveredDraft: () => {},
      onClearedPending: () => {},
      onDetachMovedCreateFiles: () => {},
      onUpdatePendingCreateMigrations: () => {},
    }),
  )
  assert.equal(creationHtml, '', 'CreationNotices must never insert inline DOM nodes')

  // ChatHeader renders zero .cx-chat-notices or .cx-notice even with error, creationUnverified, and unsupportedQuestion.
  const headerHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t,
      platform: {},
      target: { providerId: 'openai', remoteSessionId: 'sess-1' },
      chat: {
        ref: { providerId: 'openai', remoteSessionId: 'sess-1' },
        title: '测试会话',
        state: 'active',
        model: { providerId: 'openai', modelId: 'gpt-5.4' },
        hostId: 'codex-local',
        turns: [],
      },
      supportedCapabilities: [],
      creationUnverified: true,
      hasOutstanding: false,
      busy: false,
      error: '本次操作未获授权。',
      feedback: '',
      unsupportedQuestion: true,
      work: async () => {},
      read: async () => ({}),
      live: () => true,
      onFeedback: () => {},
      onError: () => {},
    }),
  )
  assert.doesNotMatch(headerHtml, /cx-chat-notices|cx-notice/u)
  assert.doesNotMatch(headerHtml, /本次操作未获授权/u)

  // ComposerFileTray renders empty string when files=[] even with rejections, disabled paste, and reselect notice.
  const trayHtml = renderToStaticMarkup(
    React.createElement(ComposerFileTray, {
      t,
      files: [],
      sendEvaluation: { allowed: false, blockReason: 'model-unsupported', incompatibleFileIds: [] },
      rejections: [{ name: 'big.png', reason: 'file-too-large' }],
      disabledPasteNames: ['shot.png'],
      pasteRejectionBlocked: true,
      reselectNotice: true,
      busy: false,
      onRemoveFile: () => {},
      onDismissNotices: () => {},
      onDismissReselectNotice: () => {},
    }),
  )
  assert.equal(trayHtml, '', 'ComposerFileTray must render nothing inline when no files are staged')
})

test('source wiring and CSS governance contracts for floating toast notifications', async () => {
  const [
    pluginSrc,
    toastSrc,
    toastCss,
    creationSrc,
    headerSrc,
    statusTraySrc,
    toolbarSrc,
    fileTraySrc,
  ] = await Promise.all([
    readFile(new URL('../src/plugin-conversations.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/toast-notifications.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/toast-notifications.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/creation-notices.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-header.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-status-tray.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-toolbar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-file-tray.tsx', import.meta.url), 'utf8'),
  ])

  // Plugin root mounts ToastViewport for both chat and web-chat pages.
  assert.equal((pluginSrc.match(/<ToastViewport\b/gu) ?? []).length, 2)

  // Zero inline .cx-notice across all migrated components, enforcing the 2-Tier Error Placement contract:
  // - Tier 1 (conversation/turn errors & receipts): rendered inside .cx-log-inner (no pushToast in ChatHeader / ChatStatusTray)
  // - Tier 2 (sidebar failures, pre-send file rejections, pending model switch): routed through pushToast
  for (
    const [fileName, src] of [
      ['creation-notices.tsx', creationSrc],
      ['chat-header.tsx', headerSrc],
      ['chat-status-tray.tsx', statusTraySrc],
      ['chat-toolbar.tsx', toolbarSrc],
      ['composer-file-tray.tsx', fileTraySrc],
    ]
  ) {
    assert.doesNotMatch(src, /cx-notice/u, `${fileName} must not render inline .cx-notice boxes`)
  }
  for (
    const [fileName, src] of [
      ['creation-notices.tsx', creationSrc],
      ['chat-toolbar.tsx', toolbarSrc],
      ['composer-file-tray.tsx', fileTraySrc],
    ]
  ) {
    assert.match(src, /pushToast\(/u, `${fileName} must route global/pre-send utility errors through pushToast`)
  }
  assert.doesNotMatch(headerSrc, /pushToast\(/u, 'chat-header.tsx must not push chat errors to Toast')
  assert.doesNotMatch(statusTraySrc, /pushToast\(/u, 'chat-status-tray.tsx must not push receipt notices to Toast')

  // Toast stylesheet follows CordisX CSS governance: fixed positioning, pointer-events isolation, focus-visible, reduced motion, zero !important, zero .cxr-* piercing.
  assert.match(toastSrc, /import '\.\/toast-notifications\.css'/u)
  assert.match(toastCss, /\.cx-toast-viewport[\s\S]*?position:\s*fixed/u)
  assert.match(toastCss, /\.cx-toast-viewport[\s\S]*?pointer-events:\s*none/u)
  assert.match(toastCss, /\.cx-toast-card[\s\S]*?pointer-events:\s*auto/u)
  assert.match(toastCss, /:focus-visible/u)
  assert.match(toastCss, /prefers-reduced-motion:\s*reduce/u)
  assert.doesNotMatch(toastCss, /!important/iu)
  assert.doesNotMatch(toastCss, /\.cxr-/u)
  assert.ok(
    toastCss.split('\n').length <= 250,
    `toast-notifications.css must stay <= 250L, got ${toastCss.split('\n').length}`,
  )
})
