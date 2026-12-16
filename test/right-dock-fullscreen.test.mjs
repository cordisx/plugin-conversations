import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-fullscreen-shim__.mjs', import.meta.url).href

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
          export const SearchField = ({ value, ...rest }) => React.createElement('input', { type: 'search', value, onChange: () => {}, ...rest })
          export const MarkdownViewer = ({ source }) => React.createElement('div', null, source)
          export const LoadingState = ({ label }) => React.createElement('div', null, label ?? 'Loading')
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const { ChatHeader } = await import('../src/chat-header.tsx')
const { ConversationPaneDock } = await import('../src/conversation-pane-dock.tsx')
const { RightDockToggleIcon } = await import('../src/conversation-pane-runtime-context.tsx')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

test('fullscreen mode renders far-left sidebar toggle when collapsed, non-closable first main tab, fullscreen button, and identical PanelRight collapse icon', () => {
  const toggleIconHtml = renderToStaticMarkup(React.createElement(RightDockToggleIcon))
  const providers = [
    {
      type: 'browser-cdp',
      title: '浏览器',
      icon: 'globe',
      supportsDetachHide: true,
      render: () => React.createElement('div', null, 'browser-content'),
    },
  ]
  const panes = [
    {
      paneId: 'p-browser',
      type: 'browser-cdp',
      title: 'GitHub',
      scope: 'conversation',
      conversationId: 'conv-1',
      params: {},
    },
  ]
  const controller = {
    providers,
    providerByType: new Map(providers.map(item => [item.type, item])),
    state: {
      open: true,
      widthPx: 460,
      panes,
      activePaneIdByConversation: { 'conv-1': 'p-browser' },
      activeGlobalPaneId: null,
    },
    visiblePanes: panes,
    activePaneId: 'p-browser',
    open: true,
    widthPx: 460,
    openProvider: () => undefined,
    selectPane: () => {},
    updatePane: () => {},
    closePane: () => {},
    togglePinPane: () => {},
    setOpen: () => {},
    toggleOpen: () => {},
    setWidth: () => {},
  }

  // Split mode: resizer present, collapse button reuses identical PanelRight icon, fullscreen button present
  const splitHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      activeConversationId: 'conv-1',
      narrow: false,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
      fullscreen: false,
      onToggleFullscreen: () => {},
      controller,
    }),
  )
  assert.ok(splitHtml.includes('cx-right-dock-resizer'))
  assert.ok(splitHtml.includes('data-right-dock-action="fullscreen"'))
  assert.ok(splitHtml.includes('data-right-dock-action="collapse"'))
  assert.ok(splitHtml.includes(toggleIconHtml), 'Collapse button must reuse exact RightDockToggleIcon markup')
  assert.equal(splitHtml.includes('data-main-conversation-tab="true"'), false)
  assert.equal(splitHtml.includes('data-right-dock-action="toggle-sidebar"'), false)

  // Fullscreen mode with collapsed sidebar: resizer omitted, far-left sidebar toggle sits before first non-closable main conversation tab
  const fullscreenHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      activeConversationId: 'conv-1',
      narrow: false,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
      fullscreen: true,
      fullscreenMainActive: true,
      mainTabTitle: '主对话标签标题',
      onToggleFullscreen: () => {},
      onSelectMainTab: () => {},
      onSelectRightPane: () => {},
      showSidebarToggle: true,
      sidebarCollapsed: true,
      onToggleSidebar: () => {},
      controller,
    }),
  )
  assert.equal(fullscreenHtml.includes('cx-right-dock-resizer'), false)
  const sidebarIdx = fullscreenHtml.indexOf('data-right-dock-action="toggle-sidebar"')
  const mainTabIdx = fullscreenHtml.indexOf('data-main-conversation-tab="true"')
  const firstRightTabIdx = fullscreenHtml.indexOf('data-pane-id="p-browser"')
  assert.ok(sidebarIdx > 0 && mainTabIdx > sidebarIdx && firstRightTabIdx > mainTabIdx)
  assert.ok(fullscreenHtml.includes('主对话标签标题'))
  const mainTabSlice = fullscreenHtml.slice(mainTabIdx, firstRightTabIdx)
  assert.equal(mainTabSlice.includes('data-tab-action="close"'), false)
  assert.equal(mainTabSlice.includes('data-tab-action="hide"'), false)

  // ChatHeader hides [data-header-action="right-dock"] when rightDockOpen is true and shows it when false
  const headerProps = {
    t: tZh,
    platform: {
      listSessions: async () => [],
      getSession: async () => ({}),
      createSession: async () => ({}),
      sendMessage: async () => ({}),
      capabilities: () => [],
    },
    target: { agent: 'codex', id: 'conv-1' },
    supportedCapabilities: [],
    creationUnverified: false,
    hasOutstanding: false,
    busy: false,
    feedback: '',
    work: async fn => {
      await fn()
    },
    read: async () => ({}),
    live: () => true,
    onFeedback: () => {},
    onError: () => {},
    onToggleRightDock: () => {},
  }
  const closedHeaderHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, { ...headerProps, rightDockOpen: false }),
  )
  const openHeaderHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, { ...headerProps, rightDockOpen: true }),
  )
  assert.equal(closedHeaderHtml.includes('data-header-action="right-dock"'), true)
  assert.equal(openHeaderHtml.includes('data-header-action="right-dock"'), false)
})
