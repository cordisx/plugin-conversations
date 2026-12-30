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
const { ConversationCardMenu } = await import('../src/conversation-card-menu.tsx')
const { SessionHeaderMenu } = await import('../src/session-header-menu.tsx')

const zh = messages(0)
const tZh = k => zh[k] ?? k

const SESSION = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', remoteSessionId: 'sess-unified-1' },
  hostId: 'local-host',
  model: { providerId: 'openai', modelId: 'gpt-6.3-astra' },
  cwd: '/workspace/miniapp-mono',
  title: 'miniapp agent',
  state: 'active',
  supportedControlActions: ['rename-v1', 'fork', 'archive', 'delete'],
}

test('ConversationCardMenu exposes unified top actions, cascading submenus (organize, links with Copy Markdown, native), and delete', () => {
  const html = renderToStaticMarkup(
    React.createElement(ConversationCardMenu, {
      t: tZh,
      session: SESSION,
      anchor: { x: 100, y: 100, align: 'end' },
      ariaLabel: tZh('session.menu.label'),
      groups: [],
      currentGroupId: null,
      isPinned: true,
      isHiddenInSection: false,
      tags: [],
      allTags: [],
      canMoveUp: false,
      canMoveDown: false,
      capabilities: {
        canFork: true,
        canArchive: true,
        canRestore: false,
        canDelete: true,
        canRenameNative: true,
      },
      busy: false,
      resolveSessionLink: async () => 'http://127.0.0.1:57870/manager/app/conversations',
      onClose: () => {},
      onOpenInRightDock: () => {},
      onTogglePin: () => {},
      onHideSession: () => {},
      onSetCustomTitle: () => {},
      onSetGroup: () => {},
      onCreateGroupAndMove: () => {},
      onSetTags: () => {},
      onCopyMarkdown: async () => {},
      onRenameNative: () => {},
      onFork: () => {},
      onArchiveOrRestore: () => {},
      onRequestDelete: () => {},
    }),
  )

  assert.match(html, /data-card-menu-action="open-in-right-dock"/u)
  assert.match(html, /取消置顶/u)
  assert.match(html, /data-card-menu-action="hide-session"/u)
  assert.match(html, /data-card-menu-action="organize-submenu"/u)
  assert.match(html, /data-card-menu-action="link-copy-submenu"/u)
  assert.match(html, /归档/u)
  assert.match(html, /data-card-menu-action="native-submenu"/u)
  assert.match(html, /删除会话/u)
  // Flat section headings must no longer exist in the unified menu.
  assert.doesNotMatch(html, /cx-menu-section-label/u)
})

test('SessionHeaderMenu renders aligned trigger delegating menu rendering to ConversationCardMenu', () => {
  const html = renderToStaticMarkup(
    React.createElement(SessionHeaderMenu, {
      t: tZh,
      chat: { ...SESSION, turns: [] },
      capabilities: {
        canFork: true,
        canArchive: true,
        canRestore: false,
        canDelete: true,
        canRenameNative: true,
      },
      groups: [],
      currentGroupId: null,
      isPinned: false,
      isHiddenInSection: false,
      tags: [],
      allTags: [],
      busy: false,
      resolveSessionLink: async () => 'http://127.0.0.1:57870/manager/app/conversations',
      onOpenInRightDock: () => {},
      onTogglePin: () => {},
      onHideSession: () => {},
      onSetCustomTitle: () => {},
      onSetGroup: () => {},
      onCreateGroupAndMove: () => {},
      onSetTags: () => {},
      onRenameNative: async () => {},
      onFork: async () => {},
      onArchive: async () => {},
      onRestore: async () => {},
      onDelete: async () => {},
      onFeedback: () => {},
      onError: () => {},
    }),
  )
  assert.match(html, /cx-header-menu-btn/u)
  assert.match(html, /aria-haspopup="menu"/u)
  assert.match(html, /aria-expanded="false"/u)
})
