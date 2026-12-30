import assert from 'node:assert/strict'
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
const { messages } = await import('../src/locales.ts')
const { OptimisticSendList } = await import('../src/optimistic-send-list.tsx')
const {
  createOptimisticSendEntry,
  formatOptimisticDraftText,
  resetOptimisticSendsStore,
} = await import('../src/optimistic-sends-store.ts')
const { composeOutgoingDraftWithQuotes } = await import('../src/quote-attachment.ts')
const { key } = await import('../src/session.ts')

const zh = messages(0)
const en = messages(1)
const tZh = k => zh[k] ?? k
const tEn = k => en[k] ?? k

const SESSION_A_KEY = key({ providerId: 'codex', remoteSessionId: 'session-a' })

function makeSnapshot(overrides = {}) {
  const text = overrides.text ?? 'Hello world'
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

test('OptimisticSendList hides initial sending status, renders abnormal states on the left before the bubble, and preserves recovery controls', () => {
  resetOptimisticSendsStore()
  const quoted = composeOutgoingDraftWithQuotes({
    draft: { text: 'Please check this', note: '' },
    quotes: [{
      id: 'q-1',
      roleLabel: '助手',
      snippet: 'Important finding',
      fullText: 'Important finding in the logs',
    }],
  })
  assert.equal(quoted.ok, true)

  const sendingEntry = createOptimisticSendEntry({
    id: 'ui-sending',
    sessionKey: SESSION_A_KEY,
    mode: 'send',
    composedText: formatOptimisticDraftText(quoted.source),
    imagePreviews: [{ id: 'img-1', alt: 'shot.png', directSrc: 'data:image/png;base64,AAAA' }],
    fileNames: ['notes.txt'],
    baselineTurnCount: 0,
    baselineTurnIds: [],
    snapshot: makeSnapshot({ text: 'Please check this' }),
  })

  const retryingEntry = {
    ...createOptimisticSendEntry({
      id: 'ui-retrying',
      sessionKey: SESSION_A_KEY,
      mode: 'send',
      composedText: 'Retrying payload',
      baselineTurnCount: 0,
      baselineTurnIds: [],
      snapshot: makeSnapshot({ text: 'Retrying payload' }),
    }),
    status: 'sending',
    retrying: true,
  }

  const failedEntry = {
    ...createOptimisticSendEntry({
      id: 'ui-failed',
      sessionKey: SESSION_A_KEY,
      mode: 'send',
      composedText: 'Failed payload',
      baselineTurnCount: 0,
      baselineTurnIds: [],
      snapshot: makeSnapshot({ text: 'Failed payload', hadVolatileLegacyFiles: true }),
    }),
    status: 'failed',
    errorMessage: 'Permission denied',
  }

  const uncertainEntry = {
    ...createOptimisticSendEntry({
      id: 'ui-uncertain',
      sessionKey: SESSION_A_KEY,
      mode: 'send',
      composedText: 'Ambiguous payload',
      baselineTurnCount: 0,
      baselineTurnIds: [],
      snapshot: makeSnapshot({ text: 'Ambiguous payload' }),
    }),
    status: 'uncertain',
    errorMessage: tZh('optimistic.send.uncertain'),
  }

  const noopActions = { onRetry: () => {}, onEdit: () => {}, onReconcile: () => {}, onDiscard: () => {} }

  // Initial sending entry renders NO left-side indicator and NO 发送中… / Sending… text.
  const htmlSendingZh = renderToStaticMarkup(
    React.createElement(OptimisticSendList, {
      t: tZh,
      entries: [sendingEntry],
      actions: noopActions,
    }),
  )
  assert.doesNotMatch(htmlSendingZh, /cx-optimistic-send-side/)
  assert.doesNotMatch(htmlSendingZh, /发送中…/)
  assert.match(htmlSendingZh, /data-has-sent-quotes="true"/)
  assert.match(htmlSendingZh, /cx-sent-quote-chips/)
  assert.match(htmlSendingZh, /cx-sent-quote-item/)
  assert.match(htmlSendingZh, /notes\.txt/)
  assert.match(htmlSendingZh, /data:image\/png;base64,AAAA/)

  const htmlSendingEn = renderToStaticMarkup(
    React.createElement(OptimisticSendList, {
      t: tEn,
      entries: [sendingEntry],
      actions: noopActions,
    }),
  )
  assert.doesNotMatch(htmlSendingEn, /cx-optimistic-send-side/)
  assert.doesNotMatch(htmlSendingEn, /Sending…/)

  const htmlZh = renderToStaticMarkup(
    React.createElement(OptimisticSendList, {
      t: tZh,
      entries: [sendingEntry, retryingEntry, failedEntry, uncertainEntry],
      actions: noopActions,
    }),
  )
  // Retrying indicator renders before <article> inside .cx-optimistic-send-row
  const retryingSection = htmlZh.split('data-optimistic-send-id="ui-retrying"')[1]?.split('</section>')[0] ?? ''
  const retryingSideIdx = retryingSection.indexOf('data-status="retrying"')
  const retryingArticleIdx = retryingSection.indexOf('<article')
  assert.ok(retryingSideIdx > -1 && retryingArticleIdx > retryingSideIdx, 'retrying indicator must precede bubble')
  assert.match(retryingSection, /重试中…/)
  assert.match(retryingSection, /cx-optimistic-send-spinner/)
  assert.match(retryingSection, /data-optimistic-retrying="true"/)

  // Failed side alert button renders before <article> AND recovery actions stay below.
  const failedSection = htmlZh.split('data-optimistic-send-id="ui-failed"')[1]?.split('</section>')[0] ?? ''
  const failedSideIdx = failedSection.indexOf('data-status="failed"')
  const failedArticleIdx = failedSection.indexOf('<article')
  assert.ok(failedSideIdx > -1 && failedArticleIdx > failedSideIdx, 'failed indicator must precede bubble')
  assert.match(failedSection, /Permission denied/)
  assert.match(failedSection, /原本地附件已不可用；重试将仅发送文本内容/)
  assert.match(failedSection, /重试/)
  assert.match(failedSection, /放回编辑/)
  assert.match(failedSection, /删除/)

  // Uncertain side alert button renders before <article> AND shows Check status (刷新核对).
  const uncertainSection = htmlZh.split('data-optimistic-send-id="ui-uncertain"')[1]?.split('</section>')[0] ?? ''
  const uncertainSideIdx = uncertainSection.indexOf('data-status="uncertain"')
  const uncertainArticleIdx = uncertainSection.indexOf('<article')
  assert.ok(uncertainSideIdx > -1 && uncertainArticleIdx > uncertainSideIdx, 'uncertain indicator must precede bubble')
  assert.match(uncertainSection, /刷新核对/)

  const htmlEn = renderToStaticMarkup(
    React.createElement(OptimisticSendList, {
      t: tEn,
      entries: [retryingEntry, uncertainEntry],
      actions: noopActions,
    }),
  )
  assert.match(htmlEn, /Retrying…/)
  assert.match(htmlEn, /Check status/)
  assert.match(htmlEn, /Edit in composer/)
  assert.match(htmlEn, /Discard/)

  // Volatile-only lost disables BOTH left retry icon button and recovery Retry button.
  const volatileOnlyFailed = {
    ...createOptimisticSendEntry({
      id: 'ui-volatile-only',
      sessionKey: SESSION_A_KEY,
      mode: 'send',
      composedText: '',
      fileNames: ['secret.txt'],
      baselineTurnCount: 0,
      baselineTurnIds: [],
      snapshot: makeSnapshot({ text: '', hadVolatileLegacyFiles: true }),
    }),
    status: 'failed',
    errorMessage: 'Send failed',
  }
  const htmlVolatileOnly = renderToStaticMarkup(
    React.createElement(OptimisticSendList, {
      t: tEn,
      entries: [volatileOnlyFailed],
      actions: noopActions,
    }),
  )
  assert.match(htmlVolatileOnly, /edit or reselect files to resend/)
  assert.match(htmlVolatileOnly, /cx-optimistic-send-side-btn[^>]*disabled=""/)
  assert.match(htmlVolatileOnly, /disabled=""[^>]*>Retry<\/button>/)
})
