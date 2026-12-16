import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-detach-hide-shim__.mjs', import.meta.url).href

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
          export const MarkdownViewer = ({ source }) => React.createElement('div', { 'data-md': 'true' }, source)
          export const LoadingState = ({ label }) => React.createElement('div', { 'data-loading': 'true' }, label ?? 'Loading')
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const {
  createConversationPaneRegistry,
  isPaneDetachHideable,
} = await import('../src/conversation-pane-contract.ts')
const { ConversationPaneDock } = await import('../src/conversation-pane-dock.tsx')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

function makePane(overrides = {}) {
  return {
    paneId: 'pane-1',
    type: 'browser-cdp',
    title: 'GitHub',
    scope: 'conversation',
    conversationId: 'conv-1',
    params: {},
    ...overrides,
  }
}

test('isPaneDetachHideable enforces precedence: canDetachHide > pane.params.supportsDetachHide > provider.supportsDetachHide', () => {
  const predicateProvider = {
    type: 'browser-cdp',
    title: '浏览器',
    icon: 'globe',
    supportsDetachHide: true,
    canDetachHide: pane =>
      pane.params?.view !== 'manage' && pane.params?.view !== 'history' && Boolean(pane.params?.connected),
    render: () => null,
  }

  // Management, history, and unconnected tabs must NOT be hideable even if static supportsDetachHide is true
  assert.equal(
    isPaneDetachHideable(
      makePane({ title: '设备与账号管理', params: { view: 'manage', connected: true } }),
      predicateProvider,
    ),
    false,
  )
  assert.equal(
    isPaneDetachHideable(
      makePane({ title: '历史记录', params: { view: 'history', connected: true } }),
      predicateProvider,
    ),
    false,
  )
  assert.equal(
    isPaneDetachHideable(makePane({ title: '新标签页', params: { connected: false } }), predicateProvider),
    false,
  )
  assert.equal(
    isPaneDetachHideable(makePane({ title: 'GitHub', params: { connected: true } }), predicateProvider),
    true,
  )

  // Throwing predicate fails closed (false) instead of crashing the tab strip
  const throwingProvider = {
    type: 'broken',
    title: 'Broken',
    icon: 'globe',
    supportsDetachHide: true,
    canDetachHide: () => {
      throw Error('predicate failed')
    },
    render: () => null,
  }
  assert.equal(isPaneDetachHideable(makePane({ type: 'broken' }), throwingProvider), false)

  // Without canDetachHide, pane.params.supportsDetachHide overrides static provider.supportsDetachHide
  const staticTrueProvider = {
    type: 'device-screen',
    title: '远程设备',
    icon: 'monitor',
    supportsDetachHide: true,
    render: () => null,
  }
  assert.equal(isPaneDetachHideable(makePane({ type: 'device-screen', params: {} }), staticTrueProvider), true)
  assert.equal(
    isPaneDetachHideable(
      makePane({ type: 'device-screen', params: { supportsDetachHide: false } }),
      staticTrueProvider,
    ),
    false,
  )

  const staticFalseProvider = {
    type: 'app-window',
    title: '应用窗口',
    icon: 'window',
    supportsDetachHide: false,
    render: () => null,
  }
  assert.equal(isPaneDetachHideable(makePane({ type: 'app-window', params: {} }), staticFalseProvider), false)
  assert.equal(
    isPaneDetachHideable(makePane({ type: 'app-window', params: { supportsDetachHide: true } }), staticFalseProvider),
    true,
  )

  // Missing provider still respects pane.params.supportsDetachHide and defaults to false
  assert.equal(isPaneDetachHideable(makePane({ params: {} }), undefined), false)
  assert.equal(isPaneDetachHideable(makePane({ params: { supportsDetachHide: true } }), undefined), true)
})

test('createConversationPaneRegistry preserves canDetachHide and ConversationPaneDock renders Hide button only on live stream tabs', () => {
  const registry = createConversationPaneRegistry({
    initialProviders: [
      {
        type: 'browser-cdp',
        title: '浏览器',
        icon: 'globe',
        supportsDetachHide: true,
        canDetachHide: pane =>
          pane.params?.view !== 'manage' && pane.params?.view !== 'history' && Boolean(pane.params?.connected),
        render: () => null,
      },
      {
        type: 'device-screen',
        title: '远程设备',
        icon: 'monitor',
        supportsDetachHide: true,
        render: () => null,
      },
    ],
  })

  const registeredBrowser = registry.get('browser-cdp')
  assert.equal(typeof registeredBrowser?.canDetachHide, 'function', 'Registry must preserve canDetachHide predicate')

  const panes = [
    makePane({
      paneId: 'pane-live-browser',
      type: 'browser-cdp',
      title: 'GitHub',
      params: { connected: true },
    }),
    makePane({
      paneId: 'pane-manage',
      type: 'browser-cdp',
      title: '设备与账号管理',
      params: { view: 'manage' },
    }),
    makePane({
      paneId: 'pane-history',
      type: 'browser-cdp',
      title: '历史记录',
      params: { view: 'history' },
    }),
    makePane({
      paneId: 'pane-new-tab',
      type: 'browser-cdp',
      title: '新标签页',
      params: { connected: false },
    }),
    makePane({
      paneId: 'pane-device-manage',
      type: 'device-screen',
      title: '设备设置',
      params: { supportsDetachHide: false },
    }),
    makePane({
      paneId: 'pane-device-live',
      type: 'device-screen',
      title: 'MacBook Pro 推流',
      params: {},
    }),
  ]

  const providers = registry.list()
  const html = renderToStaticMarkup(
    React.createElement(ConversationPaneDock, {
      t: tZh,
      activeConversationId: 'conv-1',
      narrow: false,
      splitContainerRef: { current: null },
      onSubmitReviewComment: async () => {},
      controller: {
        providers,
        providerByType: new Map(providers.map(item => [item.type, item])),
        state: {
          open: true,
          widthPx: 480,
          panes,
          activePaneIdByConversation: { 'conv-1': 'pane-live-browser' },
          activeGlobalPaneId: null,
        },
        visiblePanes: panes,
        activePaneId: 'pane-live-browser',
        open: true,
        widthPx: 480,
        openProvider: () => undefined,
        selectPane: () => {},
        updatePane: () => {},
        closePane: () => {},
        togglePinPane: () => {},
        setOpen: () => {},
        toggleOpen: () => {},
        setWidth: () => {},
      },
    }),
  )

  const tabChunks = html.split('<div class="cx-right-dock-tab"').slice(1)
  const chunkFor = paneId => tabChunks.find(chunk => chunk.includes(`data-pane-id="${paneId}"`)) ?? ''

  // Live connected browser & live device stream render both Close [×] and Hide [🙈]
  for (const liveId of ['pane-live-browser', 'pane-device-live']) {
    const chunk = chunkFor(liveId)
    assert.ok(chunk.includes('data-detachable="true"'), `${liveId} must carry data-detachable="true"`)
    assert.ok(chunk.includes('data-tab-action="close"'), `${liveId} must render Close button`)
    assert.ok(chunk.includes('data-tab-action="hide"'), `${liveId} must render Hide button`)
  }

  // Static management/history/unconnected tabs render Close [×] ONLY (no Hide button, no real-window close warning)
  for (const staticId of ['pane-manage', 'pane-history', 'pane-new-tab', 'pane-device-manage']) {
    const chunk = chunkFor(staticId)
    assert.equal(chunk.includes('data-detachable="true"'), false, `${staticId} must NOT carry data-detachable`)
    assert.ok(chunk.includes('data-tab-action="close"'), `${staticId} must render Close button`)
    assert.equal(chunk.includes('data-tab-action="hide"'), false, `${staticId} must NOT render Hide button`)
    assert.equal(
      chunk.includes('关闭标签页（同时关闭真实窗口）'),
      false,
      `${staticId} close tooltip must use simple close label`,
    )
  }

  assert.equal(
    html.match(/data-tab-action="hide"/gu)?.length,
    2,
    'Exactly 2 live stream tabs should render Hide button',
  )
})
