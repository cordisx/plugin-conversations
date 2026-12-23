import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-queue-tray-shim__.mjs', import.meta.url).href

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

const { dispatch, Notebook, removeQueued, updateQueued } = await import('../src/session.ts')
const { ChatQueueTray } = await import('../src/chat-queue-tray.tsx')
const { messages } = await import('../src/locales.ts')

const ref = { providerId: 'codex', remoteSessionId: 'sess-queue-1' }
const chat = (...turns) => ({ ref, state: 'active', turns })
const turn = (id, state, items = []) => ({ id, state, items })

function makeStore() {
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
  }
}

function makeCopy(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

test('updateQueued updates queued entry text immutably, persists via Notebook, guards empty/long input, and preserves composer draft', async () => {
  const docs = makeStore()
  const book = await Notebook.open(docs, ref)
  await book.change(d => {
    d.draft = { text: 'Main composer draft stays intact', note: 'main-note' }
    d.queue = [
      { id: 'q1', after: 't1', draft: { text: 'First queued message', note: 'keep note', noteLabel: '批注' } },
      { id: 'q2', after: 't1', draft: { text: 'Second queued message', note: '' }, paused: true },
    ]
  })
  const prevEntries = book.data.queue
  const prevFirst = prevEntries[0]

  await updateQueued(book, 'q1', 'First queued message (edited)')
  assert.notEqual(book.data.queue, prevEntries)
  assert.notEqual(book.data.queue[0], prevFirst)
  assert.equal(book.data.queue[0].draft.text, 'First queued message (edited)')
  assert.equal(book.data.queue[0].draft.note, 'keep note')
  assert.equal(book.data.queue[0].draft.noteLabel, '批注')
  assert.equal(book.data.queue[1].draft.text, 'Second queued message')
  assert.equal(book.data.queue[1].paused, true)
  assert.deepEqual(book.data.draft, { text: 'Main composer draft stays intact', note: 'main-note' })

  // Empty / whitespace-only text is a clean no-op.
  const revBeforeNoop = book.revision
  await updateQueued(book, 'q1', '   \n\t  ')
  assert.equal(book.revision, revBeforeNoop)
  assert.equal(book.data.queue[0].draft.text, 'First queued message (edited)')

  // Overlong text rejects with invalid.text.
  await assert.rejects(updateQueued(book, 'q1', 'x'.repeat(24001)), /invalid\.text/u)

  // Persisted across Notebook reopen.
  const reopened = await Notebook.open(docs, ref)
  assert.equal(reopened.data.queue[0].draft.text, 'First queued message (edited)')
  assert.equal(reopened.data.queue[0].draft.note, 'keep note')
  assert.equal(reopened.data.draft.text, 'Main composer draft stays intact')
})

test('dispatch supports direct-send when idle and direct-steer when running for ANY queued item (not only index 0)', async () => {
  const docs = makeStore()
  const book = await Notebook.open(docs, ref)
  await book.change(d => {
    d.draft = { text: 'Unsent composer draft', note: '' }
    d.queue = [
      { id: 'q1', after: 't1', draft: { text: 'First queued', note: '' } },
      { id: 'q2', after: 't1', draft: { text: 'Second queued', note: 'note-2' } },
      { id: 'q3', after: 't1', draft: { text: 'Third queued', note: '' } },
    ]
  })

  // 1. Running turn: direct-steer q2 (index 1) while q1 and q3 remain queued.
  const steered = []
  const runningChat = chat(turn('t1', 'in-progress'))
  const api = {
    turns: {
      async control(payload) {
        steered.push(payload)
        return {
          ok: true,
          value: {
            action: 'steer',
            session: ref,
            turnId: 't1',
            inputReceipt: {
              contract: 'cordisx.platform-input-receipt/v1',
              schemaVersion: 1,
              inputId: 'steer-q2',
              session: ref,
              turnId: 't1',
              action: 'steer',
              status: 'accepted',
            },
          },
        }
      },
      async submit(payload) {
        return { ok: true, value: { session: ref, turnId: `sent:${payload.message}` } }
      },
    },
  }

  await dispatch(api, book, runningChat, book.data.queue[1].draft, 'steer', book.data.queue[1])
  assert.equal(steered.length, 1)
  assert.equal(steered[0].turnId, 't1')
  assert.match(steered[0].message, /Second queued/u)
  assert.match(steered[0].message, /note-2/u)
  assert.equal(book.data.receipt, null)
  assert.deepEqual(book.data.queue.map(q => q.id), ['q1', 'q3'])
  assert.equal(book.data.draft.text, 'Unsent composer draft')

  // 2. Idle turn: direct-send q3 (now index 1, NOT queue[0]) removes only q3 and keeps q1.
  const idleChat = chat(turn('t1', 'completed'))
  await dispatch(api, book, idleChat, book.data.queue[1].draft, 'send', book.data.queue[1])
  assert.deepEqual(book.data.queue.map(q => q.id), ['q1'])
  assert.equal(book.data.queue[0].after, 'sent:Third queued')
  assert.equal(book.data.draft.text, 'Unsent composer draft')

  // Clean up receipt and verify removeQueued still works.
  await book.change(d => {
    d.receipt = null
  })
  await removeQueued(book, 'q1')
  assert.equal(book.data.queue.length, 0)
})

test('ChatQueueTray renders direct-send/steer, edit, and remove icon buttons on every row, inline edit state, and disabled steer tooltip when unsupported', () => {
  const t = makeCopy(0)
  const queue = [
    { id: 'q1', after: 't1', draft: { text: '第一条待发消息', note: '' } },
    { id: 'q2', after: 't1', draft: { text: '第二条待发消息', note: '附带批注内容' }, paused: true },
    { id: 'q3', after: 't1', draft: { text: '第三条待发消息', note: '' } },
  ]
  const noop = () => {}

  // 1. Single item: compact single-row bar with no header and no count badge or repetitive "已入队" pill.
  const singleHtml = renderToStaticMarkup(
    React.createElement(ChatQueueTray, {
      t,
      queue: [queue[0]],
      running: false,
      canSteer: true,
      disabled: false,
      onSteerQueued: noop,
      onSendQueued: noop,
      onEditQueued: noop,
      onRemoveQueued: noop,
    }),
  )
  assert.doesNotMatch(singleHtml, /cx-queue-header/u)
  assert.doesNotMatch(singleHtml, /cx-badge/u)
  assert.doesNotMatch(singleHtml, /cx-queued-tag/u)
  assert.equal((singleHtml.match(/data-queue-action="send"/gu) ?? []).length, 1)
  assert.equal((singleHtml.match(/data-queue-action="edit"/gu) ?? []).length, 1)
  assert.equal((singleHtml.match(/data-queue-action="remove"/gu) ?? []).length, 1)

  // 2. Multiple items while idle: header without count badge, send/edit/remove on ALL 3 rows, paused & note cues.
  const idleHtml = renderToStaticMarkup(
    React.createElement(ChatQueueTray, {
      t,
      queue,
      running: false,
      canSteer: true,
      disabled: false,
      onSteerQueued: noop,
      onSendQueued: noop,
      onEditQueued: noop,
      onRemoveQueued: noop,
    }),
  )
  assert.match(idleHtml, /cx-queue-header/u)
  assert.match(idleHtml, /待发送队列/u)
  assert.doesNotMatch(idleHtml, /cx-badge/u)
  assert.equal((idleHtml.match(/data-queue-action="send"/gu) ?? []).length, 3)
  assert.equal((idleHtml.match(/data-queue-action="edit"/gu) ?? []).length, 3)
  assert.equal((idleHtml.match(/data-queue-action="remove"/gu) ?? []).length, 3)
  assert.match(idleHtml, /cx-queue-paused-cue/u)
  assert.match(idleHtml, /已暂停/u)
  assert.match(idleHtml, /cx-queue-meta-cue/u)

  // 3. Running + canSteer=true: steer button enabled on EVERY row.
  const runningSteerHtml = renderToStaticMarkup(
    React.createElement(ChatQueueTray, {
      t,
      queue,
      running: true,
      canSteer: true,
      disabled: false,
      onSteerQueued: noop,
      onSendQueued: noop,
      onEditQueued: noop,
      onRemoveQueued: noop,
    }),
  )
  assert.equal((runningSteerHtml.match(/data-queue-action="steer"/gu) ?? []).length, 3)
  assert.match(runningSteerHtml, /title="立即追加到当前轮次"/u)
  assert.doesNotMatch(runningSteerHtml, /data-queue-action="steer"[^>]*disabled=""/u)

  // 4. Running + canSteer=false: steer button disabled with clear unsupported tooltip on EVERY row.
  const runningNoSteerHtml = renderToStaticMarkup(
    React.createElement(ChatQueueTray, {
      t,
      queue,
      running: true,
      canSteer: false,
      disabled: false,
      onSteerQueued: noop,
      onSendQueued: noop,
      onEditQueued: noop,
      onRemoveQueued: noop,
    }),
  )
  assert.equal((runningNoSteerHtml.match(/data-queue-action="steer"[^>]*disabled=""/gu) ?? []).length, 3)
  assert.match(runningNoSteerHtml, /当前运行时不支持在运行中追加引导/u)

  // 5. Inline edit mode on q2: renders textarea + save/cancel buttons on q2 while keeping q1 & q3 in preview mode.
  const editingHtml = renderToStaticMarkup(
    React.createElement(ChatQueueTray, {
      t,
      queue,
      running: true,
      canSteer: true,
      disabled: false,
      initialEditingId: 'q2',
      onSteerQueued: noop,
      onSendQueued: noop,
      onEditQueued: noop,
      onRemoveQueued: noop,
    }),
  )
  assert.match(editingHtml, /data-queue-id="q2"[^>]*data-editing="true"/u)
  assert.match(editingHtml, /<textarea[^>]*class="cx-queue-edit-input"[^>]*>第二条待发消息<\/textarea>/u)
  assert.equal((editingHtml.match(/data-queue-action="save"/gu) ?? []).length, 1)
  assert.equal((editingHtml.match(/data-queue-action="cancel"/gu) ?? []).length, 1)
  assert.equal((editingHtml.match(/data-queue-action="steer"/gu) ?? []).length, 2)
})

test('queue tray CSS and ChatPane wiring satisfy UI/CSS guardrails and file-size limits', async () => {
  const [queueCss, conversationCss, chatPaneSrc, pkgRaw] = await Promise.all([
    readFile(new URL('../src/chat-queue-tray.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ])

  // CSS compliance: zero !important, zero default TDesign blue, monochrome Host tokens, 28x28 8px buttons, reduced motion.
  assert.doesNotMatch(queueCss, /!important/iu)
  assert.doesNotMatch(queueCss, /#0052d9/iu)
  assert.match(queueCss, /width:\s*28px;/u)
  assert.match(queueCss, /height:\s*28px;/u)
  assert.match(queueCss, /border-radius:\s*8px;/u)
  assert.match(queueCss, /:focus-within\s+\.cx-queue-actions/u)
  assert.match(queueCss, /@media\s*\(hover:\s*none\),\s*\(pointer:\s*coarse\)/u)
  assert.match(queueCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/u)

  // conversation.css preserves .cx-queued-actions for dialogs while dropping obsolete queue tray styles.
  assert.match(conversationCss, /\.cx-queued-actions\s*\{/u)
  assert.doesNotMatch(conversationCss, /\.cx-queue-tray\s*\{/u)
  assert.doesNotMatch(conversationCss, /\.cx-chat-queued\s*\{/u)

  // ChatPane stays <= 1000 lines and wires preferences, running submit shortcuts, and queue tray callbacks.
  assert.ok(chatPaneSrc.split('\n').length <= 1000, `src/chat-pane.tsx has ${chatPaneSrc.split('\n').length} lines`)
  assert.match(chatPaneSrc, /useConversationsUiPreferences\(\)/u)
  assert.match(chatPaneSrc, /resolveRunningSubmitShortcutAction\(/u)
  assert.match(chatPaneSrc, /runningSubmitDefault=\{uiPrefs\.runningSubmitDefault\}/u)
  assert.match(chatPaneSrc, /shortcutLabels=\{shortcutLabels\}/u)
  assert.match(chatPaneSrc, /onSteerQueued=\{queueHandlers\.onSteerQueued\}/u)
  assert.match(chatPaneSrc, /onSendQueued=\{queueHandlers\.onSendQueued\}/u)
  assert.match(chatPaneSrc, /onEditQueued=\{queueHandlers\.onEditQueued\}/u)

  // Package version matches current release.
  assert.equal(JSON.parse(pkgRaw).version, '1.2.5')
})
