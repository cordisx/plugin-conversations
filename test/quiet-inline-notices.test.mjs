import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'
import { makeDocsMemory, SESSION_REF } from './turn-files-fixtures.mjs'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  },
})

const { messages } = await import('../src/locales.ts')
const { Notebook } = await import('../src/session.ts')
const {
  isPlainAcceptedSendReceipt,
  shouldShowReceiptNotice,
  STALLED_ACCEPTED_RECEIPT_MS,
} = await import('../src/chat-status-tray.tsx')

test('Notebook persists and silently restores session drafts without any draft-restored notice key', async () => {
  const docs = makeDocsMemory()
  const first = await Notebook.open(docs, SESSION_REF)
  await first.saveDraft({ text: 'unfinished reply to check later', note: 'keep context' })

  const reopened = await Notebook.open(docs, SESSION_REF)
  assert.deepEqual(reopened.data.draft, {
    text: 'unfinished reply to check later',
    note: 'keep context',
  })

  const zh = messages(0)
  const en = messages(1)
  assert.equal('draft.restored' in zh, false, 'zh locales must not expose draft.restored')
  assert.equal('draft.restored' in en, false, 'en locales must not expose draft.restored')
  for (const val of Object.values(zh)) {
    assert.doesNotMatch(val, /已恢复草稿/u)
  }
})

test('ChatPane and ChatStatusTray restore drafts silently and omit routine inline status notices', async () => {
  const [
    chatPaneSrc,
    chatHistorySrc,
    statusTraySrc,
    historyErrorSrc,
    quotesSrc,
    chatHeaderSrc,
    turnListSrc,
    createComposerSrc,
    createSettingsSrc,
    createTargetMenusSrc,
    conversationCss,
  ] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-chat-history.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-status-tray.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-history-error.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-composer-quotes.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-header.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-turn-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-settings.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-target-menus.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation.css', import.meta.url), 'utf8'),
  ])

  // Silent draft restoration still hydrates draft, annotations, quotes, and target state on mount.
  assert.match(chatPaneSrc, /useChatPaneMount\(/u)
  assert.match(chatHistorySrc, /cfg\.setDraft\(b\.data\.draft\)/u)
  assert.match(chatPaneSrc, /loadAnnotationsFromBook:\s*messageAnnotations\.loadFromBook/u)
  assert.match(chatPaneSrc, /loadQuotesFromBook:\s*composerQuotes\.loadFromBook/u)
  assert.match(chatPaneSrc, /loadTargetStateFromBook:\s*targetState\.loadFromBook/u)

  // No restored-draft banner/state in ChatPane, ChatStatusTray, or quote hook.
  assert.doesNotMatch(chatPaneSrc, /restoredDraft|showRestoredDraft|draft\.restored|已恢复草稿/u)
  assert.doesNotMatch(statusTraySrc, /restoredDraft|draft\.restored|已恢复草稿/u)
  assert.doesNotMatch(quotesSrc, /onClearRestoredDraft/u)

  // Routine transient/self-evident inline status notices are removed from ChatStatusTray;
  // unconfirmed receipts, creation-unverified, unsupported questions, and session errors live in ChatHistoryErrorMessage inside .cx-log-inner.
  assert.doesNotMatch(statusTraySrc, /t\('action\.pending'\)/u)
  assert.doesNotMatch(statusTraySrc, /t\('steer\.observed'\)|t\('steer\.received'\)/u)
  assert.doesNotMatch(statusTraySrc, /cx-notice|pushToast\(/u)
  assert.match(
    historyErrorSrc,
    /setTimeout\(\(\) => setStalledPlainReceiptId\(receiptId\), STALLED_ACCEPTED_RECEIPT_MS\)/u,
  )
  assert.match(historyErrorSrc, /shouldShowReceiptNotice\(receipt, stalledPlainReceiptId\)/u)
  assert.match(historyErrorSrc, /releaseReviewedReceipt\(/u)
  assert.match(historyErrorSrc, /t\('accepted'\)/u)
  assert.match(historyErrorSrc, /t\('uncertain'\)/u)
  assert.match(historyErrorSrc, /t\('ack\.input'\)/u)
  assert.match(historyErrorSrc, /t\('unverified\.session'\)/u)
  assert.match(historyErrorSrc, /t\('question\.native'\)/u)
  assert.match(turnListSrc, /<ChatHistoryNoticeList\b/u)

  // Genuinely actionable recovery/conflict/queue/approval surfaces remain intact.
  assert.match(statusTraySrc, /ContinuationBanner/u)
  assert.match(statusTraySrc, /cx-draft-conflict/u)
  assert.match(chatPaneSrc, /<QuestionReply\b/u)

  // ChatHeader emits zero inline notices and zero chat-error Toasts (errors live inside .cx-log-inner).
  assert.doesNotMatch(chatHeaderSrc, /t\('agy\.tools'\)/u)
  assert.doesNotMatch(chatHeaderSrc, /cx-chat-notices|cx-notice-danger|cx-notice-warn|pushToast\(/u)

  // Active turn footers and create composer/settings omit static coaching blurbs while keeping real disconnects/capability errors.
  assert.doesNotMatch(turnListSrc, /t\('native\.approvals'\)/u)
  assert.doesNotMatch(
    createComposerSrc,
    /t\(selectedModel\?\.hostId === 'agy-local' \? 'agy\.tools' : 'builtins\.host'\)/u,
  )
  assert.doesNotMatch(createSettingsSrc, /agy\.tools|builtins\.host|'defaults'/u)
  assert.doesNotMatch(createTargetMenusSrc, /agy\.tools|'defaults'/u)
  assert.doesNotMatch(conversationCss, /\.cx-chat-caption\b/u)
  assert.match(createComposerSrc, /t\('capability\.missing'\)/u)
  assert.match(createComposerSrc, /t\('workspace\.ssh\.disconnected'\)/u)
})

test('plain-text accepted send receipts stay silent initially and surface recovery once stalled', () => {
  assert.equal(STALLED_ACCEPTED_RECEIPT_MS, 8_000)

  const plainAccepted = {
    id: 'rcpt-plain-1',
    action: 'send',
    state: 'accepted',
    draft: { text: 'hello', note: '' },
  }
  const dispatching = { ...plainAccepted, id: 'rcpt-disp-1', state: 'dispatching' }
  const steerAccepted = { ...plainAccepted, id: 'rcpt-steer-1', action: 'steer' }
  const fileAccepted = { ...plainAccepted, id: 'rcpt-file-1', withFiles: true }

  assert.equal(isPlainAcceptedSendReceipt(plainAccepted), true)
  assert.equal(isPlainAcceptedSendReceipt(dispatching), false)
  assert.equal(isPlainAcceptedSendReceipt(steerAccepted), false)
  assert.equal(isPlainAcceptedSendReceipt(fileAccepted), false)

  // Normal plain-text send stays silent while reconciling within the grace period.
  assert.equal(shouldShowReceiptNotice(plainAccepted, undefined), false)
  assert.equal(shouldShowReceiptNotice(plainAccepted, 'rcpt-other'), false)

  // Once the stalled grace timer elapses for that exact receipt id, recovery UI surfaces.
  assert.equal(shouldShowReceiptNotice(plainAccepted, 'rcpt-plain-1'), true)

  // Uncertain outcomes, pending steers, and file receipts always surface immediately.
  assert.equal(shouldShowReceiptNotice(dispatching, undefined), true)
  assert.equal(shouldShowReceiptNotice(steerAccepted, undefined), true)
  assert.equal(shouldShowReceiptNotice(fileAccepted, undefined), true)
  assert.equal(shouldShowReceiptNotice(null, 'rcpt-plain-1'), false)
})
