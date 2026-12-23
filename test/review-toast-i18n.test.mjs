import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import IntlMessageFormat from 'intl-messageformat'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const Dialog = ({ open, title, description, children, actions }) =>
  open ? React.createElement('div', { role: 'dialog', 'aria-label': title }, description, children, actions) : null
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) =>
  React.createElement('div', { className: 'cx-menu-anchor' }, trigger, open ? React.createElement('div', { className, role, 'aria-label': ariaLabel }, content) : null)
export const MarkdownEditor = React.forwardRef(({ value, placeholder, className }, _ref) =>
  React.createElement('textarea', { className, value: value ?? '', placeholder, readOnly: true }))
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
const { CreateComposer } = await import('../src/create-composer.tsx')
const { ComposerUiReviewBar } = await import('../src/composer-ui-review-bar.tsx')
const { defaults } = await import('../src/create-settings.tsx')
const {
  addPendingUiReviewComment,
  MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION,
  NEW_CHAT_REVIEW_CONVERSATION_KEY,
} = await import('../src/ui-review-comments.ts')

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

/**
 * Mirror CordisX Host's `LocalizationRegistry.resolve` (`IntlMessageFormat` + `[[conversations:<key>]]` fallback).
 */
function createHostTranslator(language) {
  const locale = language === 0 ? 'zh-CN' : 'en'
  const dict = messages(language)
  const compiled = new Map(
    Object.entries(dict).map(([key, value]) => [
      key,
      new IntlMessageFormat(value, locale, undefined, { ignoreTag: true }),
    ]),
  )
  return (key, params) => {
    const formatter = compiled.get(key)
    if (!formatter) return `[[conversations:${key}]]`
    try {
      return String(formatter.format(params ?? {}))
    } catch {
      return `[[conversations:${key}]]`
    }
  }
}

async function listSourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...await listSourceFiles(full))
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      files.push(full)
    }
  }
  return files
}

test('review toast and composer review bar i18n keys resolve cleanly in zh-CN and en via IntlMessageFormat', () => {
  const tZh = createHostTranslator(0)
  const tEn = createHostTranslator(1)

  // Missing params reproduce the exact CordisX Host fallback sentinel.
  assert.equal(tZh('right.dock.review.added'), '[[conversations:right.dock.review.added]]')
  assert.equal(tZh('right.dock.review.limit'), '[[conversations:right.dock.review.limit]]')

  // Passing required params resolves to real Chinese & English copy (never [[conversations:...]]).
  const addedZh1 = tZh('right.dock.review.added', { count: 1 })
  const addedZh3 = tZh('right.dock.review.added', { count: 3 })
  const addedEn1 = tEn('right.dock.review.added', { count: 1 })
  assert.equal(addedZh1, '已添加批注（待发送 1 条）')
  assert.equal(addedZh3, '已添加批注（待发送 3 条）')
  assert.equal(addedEn1, 'Comment added (1 pending)')
  assert.doesNotMatch(addedZh1, /\[\[conversations:/u)
  assert.doesNotMatch(addedEn1, /\[\[conversations:/u)
  assert.doesNotMatch(addedZh1, /\{count\}/u)

  const limitZh = tZh('right.dock.review.limit', { max: MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION })
  const limitEn = tEn('right.dock.review.limit', { max: MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION })
  assert.equal(
    limitZh,
    `当前对话最多暂存 ${MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION} 条界面批注，请先发送或删除后再添加`,
  )
  assert.equal(
    limitEn,
    `Up to ${MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION} pending UI review comments per conversation. Send or remove some first.`,
  )
  assert.doesNotMatch(limitZh, /\[\[conversations:/u)
  assert.doesNotMatch(limitEn, /\[\[conversations:/u)
  assert.doesNotMatch(limitZh, /\{max\}/u)

  // Verify non-parameterized review keys & new composer review bar keys in both locales.
  for (
    const key of [
      'right.dock.review.sent',
      'right.dock.review.image.failed',
      'right.dock.review.no.session',
      'composer.review.bar.label',
      'composer.review.bar.count.one',
      'composer.review.bar.popover.hint',
      'composer.review.bar.expand',
      'composer.review.bar.collapse',
      'composer.review.bar.clear',
      'composer.review.bar.clear.label',
      'composer.review.bar.edit',
      'composer.review.bar.delete',
      'composer.review.bar.save',
      'composer.review.bar.zoom',
      'composer.review.bar.zoom.title',
      'composer.review.bar.close',
      'composer.review.bar.no.comment',
    ]
  ) {
    assert.doesNotMatch(tZh(key), /\[\[conversations:/u)
    assert.doesNotMatch(tEn(key), /\[\[conversations:/u)
  }

  assert.equal(tZh('composer.review.bar.count', { count: 2 }), '2 条界面批注')
  assert.equal(tEn('composer.review.bar.count', { count: 2 }), '2 UI comments')
  assert.equal(tZh('composer.review.bar.popover.title', { count: 2 }), '待发送批注 (2)')
  assert.equal(tEn('composer.review.bar.popover.title', { count: 2 }), 'Pending comments (2)')
})

test('every parameterized locale key call in src/ passes all required ICU parameters', async () => {
  const zh = messages(0)
  const en = messages(1)
  const parameterized = new Map()

  for (const [key, zhValue] of Object.entries(zh)) {
    const enValue = en[key]
    assert.equal(typeof enValue, 'string', `Missing en translation for ${key}`)
    new IntlMessageFormat(zhValue, 'zh-CN', undefined, { ignoreTag: true })
    new IntlMessageFormat(enValue, 'en', undefined, { ignoreTag: true })
    const zhPhs = [...new Set([...zhValue.matchAll(/\{([a-zA-Z0-9_]+)\}/gu)].map(m => m[1]))].sort()
    const enPhs = [...new Set([...enValue.matchAll(/\{([a-zA-Z0-9_]+)\}/gu)].map(m => m[1]))].sort()
    assert.deepEqual(zhPhs, enPhs, `Placeholder mismatch between zh-CN and en for ${key}`)
    if (zhPhs.length > 0) parameterized.set(key, zhPhs)
  }

  const srcDir = new URL('../src/', import.meta.url).pathname
  const files = await listSourceFiles(srcDir)
  const callRe = /(?:\b|\.)t\(\s*['"]([a-zA-Z0-9._-]+)['"]\s*(,\s*[^)]*)?\)/gu
  const violations = []

  for (const file of files) {
    const source = await readFile(file, 'utf8')
    for (const match of source.matchAll(callRe)) {
      const key = match[1]
      const secondArg = match[2]
      const required = parameterized.get(key)
      if (!required) continue
      if (!secondArg || required.some(name => !secondArg.includes(name))) {
        violations.push(`${path.basename(file)}: ${match[0]}`)
      }
    }
  }

  assert.deepEqual(violations, [], `Parameterized t() calls missing params: ${violations.join(', ')}`)
})

test('CreateComposer renders ComposerUiReviewBar as an inside-composer attachment pill while keeping composer input clean', () => {
  const tZh = createHostTranslator(0)
  const first = addPendingUiReviewComment({}, NEW_CHAT_REVIEW_CONVERSATION_KEY, {
    id: 'rev-create-1',
    paneType: 'browser-cdp',
    paneTitle: '本地预览',
    sourceUrl: 'http://127.0.0.1:4173/settings',
    targetLabel: '发送按钮',
    selector: 'button.cx-composer-send',
    bounds: { x: 10, y: 20, width: 120, height: 36 },
    screenshotDataUrl: SAMPLE_PNG_DATA_URL,
    comment: '按钮圆角改成 8px',
  })
  const binding = {
    conversationKey: NEW_CHAT_REVIEW_CONVERSATION_KEY,
    items: first.state[NEW_CHAT_REVIEW_CONVERSATION_KEY],
    getItems: () => first.state[NEW_CHAT_REVIEW_CONVERSATION_KEY],
    updateComment: () => {},
    removeComment: () => {},
    clearAll: () => {},
    clearSent: () => {},
    restoreItems: () => {},
  }
  const filesController = {
    files: [],
    stagingMode: 'legacy',
    stagedAttachments: [],
    uploadingCount: 0,
    sendEvaluation: { blocked: false },
    rejections: [],
    disabledPasteNames: [],
    pasteRejectionBlocked: false,
    capability: { canSelectText: true, acceptAttr: 'text/plain,image/png,image/jpeg' },
    inputRef: { current: null },
    openFilePicker: () => {},
    handleFileInputChange: () => {},
    handlePaste: () => {},
    dropZoneProps: {},
    removeFile: () => {},
    dismissNotices: () => {},
  }
  const target = {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'openai',
    serviceLabel: 'OpenAI',
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      hostId: 'codex-local:openai',
      ref: { providerId: 'openai', modelId: 'gpt-5.4' },
      label: 'GPT-5.4',
      features: ['creation-settings/v1'],
    },
  }
  const baseProps = {
    t: tZh,
    models: [target.model],
    sessions: [],
    runtimeTargets: [target],
    providerFilter: 'openai',
    setProviderFilter: () => {},
    chosen: JSON.stringify([target.model.hostId, target.model.ref.providerId, target.model.ref.modelId]),
    setChosen: () => {},
    selectedModel: target.model,
    choices: defaults,
    setChoices: () => {},
    cwd: '/tmp/work',
    setCwd: () => {},
    draft: { text: '', note: '' },
    onDraftChange: () => {},
    filesController: { ...filesController, sendEvaluation: { allowed: true } },
    busy: false,
    pending: false,
    canCreateAndSend: true,
    onSend: () => {},
  }

  // Hidden when empty.
  const emptyHtml = renderToStaticMarkup(
    React.createElement(CreateComposer, {
      ...baseProps,
      uiReviewComments: { ...binding, items: [], getItems: () => [] },
    }),
  )
  assert.doesNotMatch(emptyHtml, /cx-ui-review-bar/u)

  // Rendered INSIDE .cx-composer-box top attachment area directly above the editor.
  const populatedHtml = renderToStaticMarkup(
    React.createElement(CreateComposer, {
      ...baseProps,
      uiReviewComments: binding,
    }),
  )
  const stackIdx = populatedHtml.indexOf('class="cx-composer-stack"')
  const boxIdx = populatedHtml.indexOf('class="cx-composer-box"')
  const barIdx = populatedHtml.indexOf('class="cx-ui-review-bar"')
  const editorIdx = populatedHtml.indexOf('class="cx-composer-editor"')
  assert.ok(barIdx > -1, 'Expected ComposerUiReviewBar in CreateComposer')
  assert.ok(
    stackIdx > -1 && boxIdx > stackIdx && barIdx > boxIdx && editorIdx > barIdx,
    'Expected ComposerUiReviewBar inside .cx-composer-box directly above the editor',
  )
  assert.match(populatedHtml, /cx-ui-review-pill/u)
  assert.match(populatedHtml, /cx-ui-review-pill-icon/u)
  assert.match(populatedHtml, /1 条界面批注/u)
  assert.doesNotMatch(populatedHtml, /cx-ui-review-pill-thumb/u)
  assert.doesNotMatch(populatedHtml, /cx-ui-review-pill-preview/u)
  assert.doesNotMatch(populatedHtml, /发送按钮/u)
  assert.doesNotMatch(populatedHtml, /cx-ui-review-popover-list/u, 'Popover must be closed by default')
  // Composer input remains completely clean.
  assert.doesNotMatch(populatedHtml, /review-browser-cdp/u)
  assert.doesNotMatch(populatedHtml, /❝ URL:/u)
  assert.doesNotMatch(populatedHtml, /\[\[conversations:/u)

  // Direct standalone SSR check for empty bar.
  assert.equal(renderToStaticMarkup(React.createElement(ComposerUiReviewBar, { t: tZh, items: [] })), '')
})

test('ChatPane, OverviewCreatePane, OverviewPage, and OverviewRightDockShell keep unified review store wiring', async () => {
  const [chatPaneSrc, createPaneSrc, overviewWorkbenchSrc, rightDockShellSrc] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-create-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-split-workbench.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-right-dock-shell.tsx', import.meta.url), 'utf8'),
  ])

  // ChatPane renders ComposerUiReviewBar inside .cx-composer-box alongside ComposerStagedAttachments.
  const chatStagedIdx = chatPaneSrc.indexOf(
    '<ComposerStagedAttachments t={t} controller={composerFiles} busy={busy} />',
  )
  const chatBarIdx = chatPaneSrc.indexOf('<ComposerUiReviewBar t={t} binding={uiReviewComments} disabled={busy} />')
  const chatQuoteIdx = chatPaneSrc.indexOf('<ChatComposerQuoteSurface')
  assert.ok(
    chatStagedIdx > -1 && chatBarIdx > chatStagedIdx && chatQuoteIdx > chatBarIdx,
    'ChatPane must render ComposerUiReviewBar inside .cx-composer-box right after ComposerStagedAttachments',
  )

  // OverviewSplitWorkbench passes the unified getChatBinding to both OverviewCreatePane and LazyChatPane,
  // while OverviewRightDockShell keeps passing reviewComments to ConversationPaneDock without a redundant added toast.
  assert.match(
    overviewWorkbenchSrc,
    /uiReviewComments=\{uiReviewComments\.getChatBinding\(NEW_CHAT_REVIEW_CONVERSATION_KEY\)\}/u,
  )
  assert.match(
    overviewWorkbenchSrc,
    /uiReviewComments=\{paneKey \? uiReviewComments\.getChatBinding\(paneKey\) : undefined\}/u,
  )
  assert.match(createPaneSrc, /uiReviewComments=\{uiReviewComments\}/u)
  assert.doesNotMatch(rightDockShellSrc, /right\.dock\.review\.added/u)
  assert.match(
    rightDockShellSrc,
    /t\('right\.dock\.review\.limit', \{\s*max: MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION,/u,
  )
})
