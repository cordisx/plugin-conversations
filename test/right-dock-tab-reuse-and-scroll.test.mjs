import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-tab-reuse-shim__.mjs', import.meta.url).href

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
          export const SearchField = ({ value, onChange, ...rest }) => React.createElement('input', { type: 'search', value, onChange: () => {}, ...rest })
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const { createConversationPaneRegistry } = await import('../src/conversation-pane-contract.ts')
const {
  INITIAL_RIGHT_DOCK_STATE,
  buildRightDockStorageKey,
  getVisiblePanesForConversation,
  openPaneTab,
  readPersistedRightDockState,
  resolveActivePaneId,
  resolvePaneDedupeKey,
  writePersistedRightDockState,
} = await import('../src/conversation-pane-state.ts')
const {
  PANE_COMMAND_BUS_GLOBAL_KEY,
  buildPaneCommandSnapshot,
  normalizePaneControlCommand,
  subscribePaneCommands,
} = await import('../src/pane-command-receiver.ts')
const { scrollPaneTabIntoView } = await import('../src/conversation-pane-tab-bar.tsx')

const BROWSER_PROVIDER = {
  type: 'browser-cdp',
  title: '浏览器',
  defaultScope: 'conversation',
}

test('opening browser-cdp manage/history views twice reuses and activates the existing tab instead of duplicating', () => {
  const convId = 'codex:conv-main'

  // 1. Open 设备与账号管理 without explicit dedupeKey (legacy/current browser-cdp payload)
  const firstManage = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: BROWSER_PROVIDER,
    activeConversationId: convId,
    title: '设备与账号管理',
    params: { view: 'manage', supportsDetachHide: false },
  })
  assert.equal(firstManage.reused, false)
  assert.equal(firstManage.pane.dedupeKey, 'browser-cdp:manage')
  assert.equal(getVisiblePanesForConversation(firstManage.state.panes, convId).length, 1)

  // 2. Open a regular multi-instance browser tab and a history tab
  const browserTab = openPaneTab(firstManage.state, {
    provider: BROWSER_PROVIDER,
    activeConversationId: convId,
    title: 'GitHub',
    params: { profileId: 'p1', sessionId: 's1', createNewTarget: true },
  })
  assert.equal(browserTab.reused, false)
  assert.equal(browserTab.pane.dedupeKey, undefined)

  const historyTab = openPaneTab(browserTab.state, {
    provider: BROWSER_PROVIDER,
    activeConversationId: convId,
    title: '历史记录',
    dedupeKey: 'browser-cdp:history',
    params: { view: 'history', supportsDetachHide: false },
  })
  assert.equal(historyTab.reused, false)
  assert.equal(getVisiblePanesForConversation(historyTab.state.panes, convId).length, 3)
  assert.equal(resolveActivePaneId(historyTab.state, convId), historyTab.pane.paneId)

  // 3. Open 设备与账号管理 a second time (with explicit dedupeKey) -> must reuse firstManage tab!
  const secondManage = openPaneTab(historyTab.state, {
    provider: BROWSER_PROVIDER,
    activeConversationId: convId,
    title: '设备与账号管理',
    dedupeKey: 'browser-cdp:manage',
    params: { view: 'manage', supportsDetachHide: false },
  })
  assert.equal(secondManage.reused, true)
  assert.equal(secondManage.pane.paneId, firstManage.pane.paneId)
  assert.equal(getVisiblePanesForConversation(secondManage.state.panes, convId).length, 3)
  assert.equal(resolveActivePaneId(secondManage.state, convId), firstManage.pane.paneId)

  // 4. Open 历史记录 again without dedupeKey -> must reuse historyTab without colliding with manage!
  const secondHistory = openPaneTab(secondManage.state, {
    provider: BROWSER_PROVIDER,
    activeConversationId: convId,
    title: '历史记录',
    params: { view: 'history', supportsDetachHide: false },
  })
  assert.equal(secondHistory.reused, true)
  assert.equal(secondHistory.pane.paneId, historyTab.pane.paneId)
  assert.equal(getVisiblePanesForConversation(secondHistory.state.panes, convId).length, 3)
  assert.equal(resolveActivePaneId(secondHistory.state, convId), historyTab.pane.paneId)

  // 5. Multi-instance normal browser tab STILL creates a new tab every time
  const anotherBrowserTab = openPaneTab(secondHistory.state, {
    provider: BROWSER_PROVIDER,
    activeConversationId: convId,
    title: 'Docs',
    params: { profileId: 'p1', sessionId: 's1', createNewTarget: true },
  })
  assert.equal(anotherBrowserTab.reused, false)
  assert.notEqual(anotherBrowserTab.pane.paneId, browserTab.pane.paneId)
  assert.equal(getVisiblePanesForConversation(anotherBrowserTab.state.panes, convId).length, 4)
})

test('dedupe matches pre-existing persisted manage tabs (without stored dedupeKey), singleton providers, and reuseExisting', () => {
  const convId = 'codex:conv-legacy'
  // Simulate a pre-upgrade persisted state where `dedupeKey` was not stored on the pane yet.
  const preUpgradeState = {
    ...INITIAL_RIGHT_DOCK_STATE,
    open: true,
    panes: [
      {
        paneId: 'legacy-manage-pane',
        type: 'browser-cdp',
        title: '设备与账号管理',
        scope: 'conversation',
        conversationId: convId,
        params: { view: 'manage', supportsDetachHide: false },
      },
      {
        paneId: 'other-tab',
        type: 'browser-cdp',
        title: 'Example',
        scope: 'conversation',
        conversationId: convId,
        params: { url: 'https://example.com' },
      },
    ],
    activePaneIdByConversation: { [convId]: 'other-tab' },
    openByConversation: { [convId]: true },
  }

  const reusedLegacy = openPaneTab(preUpgradeState, {
    provider: BROWSER_PROVIDER,
    activeConversationId: convId,
    title: '设备与账号管理',
    dedupeKey: 'browser-cdp:manage',
    params: { view: 'manage', supportsDetachHide: false },
  })
  assert.equal(reusedLegacy.reused, true)
  assert.equal(reusedLegacy.pane.paneId, 'legacy-manage-pane')
  assert.equal(reusedLegacy.pane.dedupeKey, 'browser-cdp:manage')
  assert.equal(reusedLegacy.state.panes.length, 2)
  assert.equal(resolveActivePaneId(reusedLegacy.state, convId), 'legacy-manage-pane')

  // Persistence round-trip preserves dedupeKey
  const mem = new Map()
  const storage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  }
  const storageKey = buildRightDockStorageKey('host-dedupe')
  writePersistedRightDockState(storageKey, reusedLegacy.state, storage)
  const restored = readPersistedRightDockState(storageKey, storage)
  assert.equal(restored.panes.find(p => p.paneId === 'legacy-manage-pane')?.dedupeKey, 'browser-cdp:manage')

  // Singleton provider reuses existing tab regardless of params
  const registry = createConversationPaneRegistry()
  registry.register({
    type: 'account-settings',
    title: '账号管理',
    icon: 'settings',
    singleton: true,
    render: () => null,
  })
  const singletonProvider = registry.get('account-settings')
  assert.equal(singletonProvider?.singleton, true)
  const s1 = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: singletonProvider,
    activeConversationId: convId,
    params: { section: 'general' },
  })
  const s2 = openPaneTab(s1.state, {
    provider: singletonProvider,
    activeConversationId: convId,
    params: { section: 'devices' },
  })
  assert.equal(s2.reused, true)
  assert.equal(s2.pane.paneId, s1.pane.paneId)
  assert.equal(s2.state.panes.length, 1)
  assert.equal(s2.pane.params.section, 'devices')

  // reuseExisting matches identical params regardless of key order, but opens a new tab when params differ
  const r1 = openPaneTab(INITIAL_RIGHT_DOCK_STATE, {
    provider: BROWSER_PROVIDER,
    activeConversationId: convId,
    title: 'Preview A',
    reuseExisting: true,
    params: { a: 1, b: 'x' },
  })
  const r2 = openPaneTab(r1.state, {
    provider: BROWSER_PROVIDER,
    activeConversationId: convId,
    title: 'Preview A',
    reuseExisting: true,
    params: { b: 'x', a: 1 },
  })
  assert.equal(r2.reused, true)
  assert.equal(r2.pane.paneId, r1.pane.paneId)
  assert.equal(r2.state.panes.length, 1)

  const r3 = openPaneTab(r2.state, {
    provider: BROWSER_PROVIDER,
    activeConversationId: convId,
    title: 'Preview B',
    reuseExisting: true,
    params: { a: 2, b: 'x' },
  })
  assert.equal(r3.reused, false)
  assert.equal(r3.state.panes.length, 2)

  // resolvePaneDedupeKey helper sanity check
  assert.equal(resolvePaneDedupeKey({ type: 'browser-cdp', params: { view: 'manage' } }), 'browser-cdp:manage')
  assert.equal(resolvePaneDedupeKey({ type: 'browser-cdp', params: { createNewTarget: true } }), undefined)
})

test('pane command bus dispatches dedupeKey/reuseExisting and reuses existing 设备与账号管理 tab', () => {
  const normalized = normalizePaneControlCommand({
    commandId: 'cmd-1',
    action: 'open',
    type: 'browser-cdp',
    title: '设备与账号管理',
    dedupeKey: 'browser-cdp:manage',
    reuseExisting: true,
    params: { view: 'manage', supportsDetachHide: false },
  })
  assert.equal(normalized?.dedupeKey, 'browser-cdp:manage')
  assert.equal(normalized?.reuseExisting, true)

  const convId = 'codex:conv-bus'
  let state = INITIAL_RIGHT_DOCK_STATE
  const fakeHost = {}
  const dispose = subscribePaneCommands({
    host: fakeHost,
    enableSse: false,
    target: {
      getActiveConversationId: () => convId,
      getVisiblePanes: () => getVisiblePanesForConversation(state.panes, convId),
      getSnapshot: () =>
        buildPaneCommandSnapshot({
          activeConversationId: convId,
          open: state.open,
          activePaneId: resolveActivePaneId(state, convId),
          visiblePanes: getVisiblePanesForConversation(state.panes, convId),
        }),
      openProvider: (type, opts = {}) => {
        const res = openPaneTab(state, {
          provider: { type, title: opts.title ?? type, defaultScope: 'conversation' },
          activeConversationId: convId,
          ...opts,
        })
        state = res.state
        return res.pane
      },
      selectPane: () => {},
      updatePane: () => {},
      closePane: () => {},
    },
  })

  try {
    const bus = fakeHost[PANE_COMMAND_BUS_GLOBAL_KEY]
    const open1 = bus.dispatch({
      commandId: 'browser-manage-1',
      action: 'open',
      type: 'browser-cdp',
      title: '设备与账号管理',
      params: { view: 'manage', supportsDetachHide: false },
    })
    assert.equal(open1.ok, true)

    const openOther = bus.dispatch({
      commandId: 'browser-tab-1',
      action: 'open',
      type: 'browser-cdp',
      title: 'Docs',
      params: { profileId: 'p1', createNewTarget: true },
    })
    assert.equal(openOther.ok, true)
    assert.equal(bus.getSnapshot().panes.length, 2)
    assert.equal(bus.getSnapshot().activePaneId, openOther.paneId)

    const open2 = bus.dispatch({
      commandId: 'browser-manage-2',
      action: 'open',
      type: 'browser-cdp',
      title: '设备与账号管理',
      params: { view: 'manage', supportsDetachHide: false },
    })
    assert.equal(open2.ok, true)
    assert.equal(open2.paneId, open1.paneId)
    assert.equal(bus.getSnapshot().panes.length, 2)
    assert.equal(bus.getSnapshot().activePaneId, open1.paneId)
  } finally {
    dispose()
  }
})

test('scrollPaneTabIntoView scrolls off-screen and partially clipped tabs into view while skipping already-visible tabs', () => {
  const strip = {
    scrollLeft: 200,
    getBoundingClientRect: () => ({ left: 100, right: 400, width: 300 }),
  }

  // 1. Off-screen to the left -> calls scrollIntoView with smooth behavior
  const leftCalls = []
  const offLeftTab = {
    getBoundingClientRect: () => ({ left: -80, right: 40, width: 120 }),
    scrollIntoView: opts => leftCalls.push(opts),
  }
  assert.equal(scrollPaneTabIntoView(strip, offLeftTab, { reducedMotion: false }), true)
  assert.deepEqual(leftCalls, [{ behavior: 'smooth', block: 'nearest', inline: 'nearest' }])

  // 2. Partially clipped on the right with reduced motion -> uses behavior: 'auto'
  const rightCalls = []
  const clippedRightTab = {
    getBoundingClientRect: () => ({ left: 340, right: 460, width: 120 }),
    scrollIntoView: opts => rightCalls.push(opts),
  }
  assert.equal(scrollPaneTabIntoView(strip, clippedRightTab, { reducedMotion: true }), true)
  assert.deepEqual(rightCalls, [{ behavior: 'auto', block: 'nearest', inline: 'nearest' }])

  // 3. Fully visible inside strip -> does not scroll unnecessarily
  const visibleCalls = []
  const visibleTab = {
    getBoundingClientRect: () => ({ left: 100, right: 240, width: 140 }),
    scrollIntoView: opts => visibleCalls.push(opts),
  }
  assert.equal(scrollPaneTabIntoView(strip, visibleTab, { reducedMotion: false }), false)
  assert.equal(visibleCalls.length, 0)

  // 4. Fallback to container scrollTo when tabEl.scrollIntoView is unavailable
  const scrollToCalls = []
  const fallbackStrip = {
    scrollLeft: 260,
    getBoundingClientRect: () => ({ left: 100, right: 400, width: 300 }),
    scrollTo: opts => scrollToCalls.push(opts),
  }
  const noScrollIntoViewTab = {
    getBoundingClientRect: () => ({ left: 20, right: 140, width: 120 }),
  }
  assert.equal(scrollPaneTabIntoView(fallbackStrip, noScrollIntoViewTab, { reducedMotion: false }), true)
  assert.deepEqual(scrollToCalls, [{ left: 180, behavior: 'smooth' }])
})
