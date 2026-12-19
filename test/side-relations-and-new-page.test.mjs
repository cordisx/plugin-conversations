import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-relations-shim__.mjs', import.meta.url).href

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
          export const Dialog = ({ open, title, description, width, children, actions }) => open
            ? React.createElement('div', { role: 'dialog', 'data-width': width },
              React.createElement('h2', null, title),
              description ? React.createElement('p', null, description) : null,
              children,
              React.createElement('div', null, actions),
            )
            : null
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const { PaneProviderIcon } = await import('../src/conversation-pane-icons.tsx')
const { createConversationPaneRegistry } = await import('../src/conversation-pane-contract.ts')
const {
  clearLaunchTargetCacheForTest,
  ConversationPaneNewPage,
  isSafeInternalNavigatePath,
  mergeLaunchTargetGroups,
  navigateToManagerPath,
  normalizeDirectUrlInput,
} = await import('../src/conversation-pane-new-page.tsx')
const {
  buildProviderPluginSection,
  filterNewPageSections,
  MANAGER_NODES_SETTINGS_PATH,
} = await import('../src/conversation-pane-new-page-model.ts')
const { emptyOrganizationState } = await import('../src/organization.ts')
const { OrganizationStore } = await import('../src/organization-store.ts')
const { SideArchiveDialog } = await import('../src/side-archive-dialog.tsx')
const {
  getLinkedSideConversationKeys,
  getParentConversationKey,
  linkSideConversation,
  resolveLinkedSideSessionsForAction,
  unlinkSideConversation,
} = await import('../src/side-conversation-relations.ts')
const { key } = await import('../src/session.ts')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const tZh = k => dictZh[k] ?? k

function createMemoryDocs() {
  const map = new Map()
  return {
    async load(id) {
      const hit = map.get(id)
      return hit
        ? {
          status: 'loaded',
          snapshot: { revision: hit.revision, schemaVersion: hit.schemaVersion, value: structuredClone(hit.value) },
        }
        : { status: 'missing' }
    },
    async replace(input) {
      const prev = map.get(input.documentId)
      const nextRev = (prev?.revision ?? 0) + 1
      const entry = { revision: nextRev, schemaVersion: input.schemaVersion, value: structuredClone(input.value) }
      map.set(input.documentId, entry)
      return { status: 'accepted', snapshot: entry }
    },
  }
}

test('sideParent relation helpers enforce cycle safety, transitive descendant lookup, and OrganizationStore round-trip persistence', async () => {
  const parentRef = { providerId: 'codex', remoteSessionId: 'main-1' }
  const sideARef = { providerId: 'codex', remoteSessionId: 'side-a' }
  const sideBRef = { providerId: 'codex', remoteSessionId: 'side-b' }
  const grandSideRef = { providerId: 'codex', remoteSessionId: 'side-grand' }

  const parentKey = key(parentRef)
  const sideAKey = key(sideARef)
  const sideBKey = key(sideBRef)
  const grandKey = key(grandSideRef)

  let state = emptyOrganizationState()
  // Self-link is ignored
  state = linkSideConversation(state, parentRef, parentKey, 'side-branch', '2026-12-16T10:00:00Z')
  assert.equal(getParentConversationKey(state, parentKey), undefined)

  state = linkSideConversation(state, sideARef, parentKey, 'side-branch', '2026-12-16T10:01:00Z')
  state = linkSideConversation(state, sideBRef, parentKey, 'attached-tab', '2026-12-16T10:02:00Z')
  state = linkSideConversation(state, grandSideRef, sideAKey, 'side-branch', '2026-12-16T10:03:00Z')

  // Cycle attempt (parent -> grandSide) must be rejected
  const cycleAttempt = linkSideConversation(state, parentRef, grandKey, 'side-branch')
  assert.equal(getParentConversationKey(cycleAttempt, parentKey), undefined)

  // attached-tab does not overwrite an existing side-branch parent
  const overwriteAttempt = linkSideConversation(state, sideARef, sideBKey, 'attached-tab')
  assert.equal(getParentConversationKey(overwriteAttempt, sideAKey), parentKey)

  // Transitive BFS lookup returns all descendants cleanly
  assert.deepEqual(getLinkedSideConversationKeys(state, parentKey), [sideAKey, sideBKey, grandKey])

  // Persist and reload via OrganizationStore
  const docs = createMemoryDocs()
  const store = await OrganizationStore.open(docs)
  await store.mutate(() => state)

  const reloaded = await OrganizationStore.open(docs)
  assert.deepEqual(reloaded.state.sessions[sideAKey]?.sideParent, {
    parentKey,
    linkedAt: '2026-12-16T10:01:00Z',
    relation: 'side-branch',
  })
  assert.deepEqual(reloaded.state.sessions[sideBKey]?.sideParent, {
    parentKey,
    linkedAt: '2026-12-16T10:02:00Z',
    relation: 'attached-tab',
  })
  assert.deepEqual(getLinkedSideConversationKeys(reloaded.state, parentKey), [sideAKey, sideBKey, grandKey])

  // Unlink removes sideParent cleanly
  const unlinked = unlinkSideConversation(reloaded.state, sideBKey)
  assert.equal(getParentConversationKey(unlinked, sideBKey), undefined)
  assert.deepEqual(getLinkedSideConversationKeys(unlinked, parentKey), [sideAKey, grandKey])
})

test('resolveLinkedSideSessionsForAction and SideArchiveDialog support unified archive and unified restore', () => {
  const parent = {
    ref: { providerId: 'codex', remoteSessionId: 'main-1' },
    title: '主对话：架构评审',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    state: 'active',
  }
  const side1 = {
    ref: { providerId: 'codex', remoteSessionId: 'side-1' },
    title: '侧边追问：数据库端口',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    state: 'active',
  }
  const side2 = {
    ref: { providerId: 'codex', remoteSessionId: 'side-2' },
    title: '侧边追问：发布计划',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    state: 'active',
  }

  let org = emptyOrganizationState()
  org = linkSideConversation(org, side1.ref, key(parent.ref), 'side-branch')
  org = linkSideConversation(org, side2.ref, key(parent.ref), 'attached-tab')

  const toArchive = resolveLinkedSideSessionsForAction({
    org,
    parentKey: key(parent.ref),
    action: 'archive',
    activeSessions: [parent, side1, side2],
  })
  assert.deepEqual(
    toArchive.map(s => s.ref.remoteSessionId),
    ['side-1', 'side-2'],
  )

  const archiveHtml = renderToStaticMarkup(
    React.createElement(SideArchiveDialog, {
      t: tZh,
      pending: { action: 'archive', parent, linkedSessions: toArchive },
      org,
      busy: false,
      onClose: () => {},
      onConfirmAll: async () => {},
      onConfirmMainOnly: async () => {},
    }),
  )
  assert.ok(archiveHtml.includes('data-width="medium"'))
  assert.ok(archiveHtml.includes('data-icon-name="host:archive"'))
  assert.ok(archiveHtml.includes('data-icon-name="host:chat"'))
  assert.ok(archiveHtml.includes('cx-side-archive-card'))
  assert.ok(archiveHtml.includes('主对话'))
  assert.ok(archiveHtml.includes('统一归档'))
  assert.equal(archiveHtml.includes('统一归档（主对话 +'), false, 'Primary button must stay concise')
  assert.ok(archiveHtml.includes('仅归档主对话'))
  assert.ok(archiveHtml.includes('侧边追问：数据库端口'))
  assert.ok(archiveHtml.includes('侧边追问：发布计划'))

  // Now mark both linked side conversations as locally archived -> resolve restore
  const archivedOrg = {
    ...org,
    archivedSessions: {
      [key(side1.ref)]: {
        ref: side1.ref,
        hostId: 'h1',
        model: side1.model,
        cwd: '/repo',
        title: side1.title,
        archivedAt: '2026-12-16T11:00:00Z',
        status: 'archived',
      },
      [key(side2.ref)]: {
        ref: side2.ref,
        hostId: 'h1',
        model: side2.model,
        cwd: '/repo',
        title: side2.title,
        archivedAt: '2026-12-16T11:00:01Z',
        status: 'archived',
      },
    },
  }
  const toRestore = resolveLinkedSideSessionsForAction({
    org: archivedOrg,
    parentKey: key(parent.ref),
    action: 'restore',
    activeSessions: [],
  })
  assert.deepEqual(
    toRestore.map(s => s.ref.remoteSessionId),
    ['side-1', 'side-2'],
  )

  const restoreHtml = renderToStaticMarkup(
    React.createElement(SideArchiveDialog, {
      t: tZh,
      pending: { action: 'restore', parent, linkedSessions: toRestore },
      org: archivedOrg,
      busy: false,
      onClose: () => {},
      onConfirmAll: async () => {},
      onConfirmMainOnly: async () => {},
    }),
  )
  assert.ok(restoreHtml.includes('data-width="medium"'))
  assert.ok(restoreHtml.includes('data-icon-name="host:restore"'))
  assert.ok(restoreHtml.includes('统一恢复'))
  assert.equal(restoreHtml.includes('统一恢复（主对话 +'), false, 'Primary button must stay concise')
  assert.ok(restoreHtml.includes('仅恢复主对话'))
})

test('listLaunchTargets contract, group merging, URL normalization, and ultra-clean ConversationPaneNewPage SSR', () => {
  clearLaunchTargetCacheForTest()
  const registry = createConversationPaneRegistry({
    initialProviders: [
      {
        type: 'side-conversation',
        title: '侧边对话',
        icon: 'host:chat',
        group: 'builtin',
        order: 10,
        render: () => null,
      },
      {
        type: 'browser-cdp',
        title: '浏览器',
        description: '通过 CDP 连接本机或远端 Chrome',
        icon: 'globe',
        group: 'browser',
        order: 20,
        supportsReviewComments: true,
        supportsRemoteNode: true,
        listLaunchTargets: async () => [],
        render: () => null,
      },
      {
        type: 'desktop-cua',
        title: '桌面应用',
        icon: 'monitor',
        group: 'device',
        order: 30,
        listLaunchTargets: async () => [],
        render: () => null,
      },
    ],
  })

  assert.equal(typeof registry.get('browser-cdp')?.listLaunchTargets, 'function')
  assert.equal(typeof registry.get('desktop-cua')?.listLaunchTargets, 'function')

  // Device group merging: browser + desktop under same 'local' group ID merge into ONE group without duplicates
  const merged = mergeLaunchTargetGroups([
    [
      {
        id: 'local',
        title: '本机 · MacBook Pro',
        order: 10,
        items: [
          {
            id: 'tab-gh',
            paneType: 'browser-cdp',
            title: 'GitHub',
            subtitle: 'https://github.com/cordisx',
            params: { targetId: 't-1' },
          },
        ],
      },
    ],
    [
      {
        id: 'local',
        title: '本机 · MacBook Pro',
        order: 10,
        items: [
          {
            id: 'win-figma',
            paneType: 'desktop-cua',
            title: 'Figma',
            subtitle: 'Design System',
            params: { windowId: 'w-1' },
          },
        ],
      },
      {
        id: 'android-pixel',
        title: '安卓设备 · Pixel 9 Pro',
        order: 20,
        items: [
          {
            id: 'adb-1',
            paneType: 'mobile-adb',
            title: 'Pixel 9 Pro',
            subtitle: 'Android 15 · USB',
            params: { serial: 'pixel-9' },
          },
        ],
      },
    ],
  ])
  assert.equal(merged.length, 2)
  assert.equal(merged[0].id, 'local')
  assert.deepEqual(
    merged[0].items.map(i => i.id),
    ['tab-gh', 'win-figma'],
  )
  assert.equal(merged[1].id, 'android-pixel')

  // Direct URL normalization
  assert.equal(normalizeDirectUrlInput('https://cordisx.dev'), 'https://cordisx.dev')
  assert.equal(normalizeDirectUrlInput('github.com/cordisx'), 'https://github.com/cordisx')
  assert.equal(normalizeDirectUrlInput('localhost:3000/app'), 'http://localhost:3000/app')
  assert.equal(normalizeDirectUrlInput('搜索关键词'), undefined)

  // SSR New Page: sticky search + grouped visual cards (zero lonely pill buttons, zero verbose junk copy)
  const html = renderToStaticMarkup(
    React.createElement(ConversationPaneNewPage, {
      t: tZh,
      active: true,
      providers: registry.list(),
      onOpenProvider: () => {},
      onOpenSideBrowse: () => {},
      onOpenLaunchTarget: () => {},
      onOpenUrl: () => {},
    }),
  )
  assert.ok(html.includes('data-right-dock-new-page="true"'))
  assert.ok(html.includes('data-right-dock-new-search="true"'))
  assert.ok(html.includes('data-target-group-id="group:conversation"'))
  assert.ok(html.includes('data-target-group-id="provider:browser-cdp"'))
  assert.ok(html.includes('data-target-group-id="provider:desktop-cua"'))
  assert.ok(html.includes('新建侧边对话'))
  assert.ok(html.includes('打开已有对话'))
  assert.ok(html.includes('新建浏览器标签'))
  assert.ok(html.includes('打开桌面应用'))
  assert.equal(
    html.includes('cx-right-dock-quick-pill'),
    false,
    'Must render grouped cards instead of bare pill buttons',
  )
  assert.equal(html.includes('右侧多窗口工作区'), false, 'Must omit verbose workspace heading')
  assert.equal(html.includes('继承当前上下文'), false, 'Must omit verbose inherited-context copy')
  assert.equal(html.includes('继承当前对话上下文'), false, 'Must omit verbose inherited-context subtitle')
  assert.equal(html.includes('通过 CDP 连接本机或远端 Chrome'), false, 'Must omit verbose provider descriptions')
  assert.equal(html.includes('可批注'), false, 'Must omit capability badge clutter')
  assert.equal(html.includes('远端节点'), false, 'Must omit remote badge clutter')

  // host:smartphone must render crisp smartphone SVG directly rather than falling through to Host Icon
  const phoneIconHtml = renderToStaticMarkup(
    React.createElement(PaneProviderIcon, { icon: 'host:smartphone', paneType: 'mobile-adb' }),
  )
  assert.ok(phoneIconHtml.includes('<svg'), phoneIconHtml)
  assert.equal(phoneIconHtml.includes('data-icon-name="host:smartphone"'), false, phoneIconHtml)
})

test('right-dock top bar, tab pills, and New Page lock leading icon axis to exact 16px from pane left', async () => {
  const [dockCss, newPageCss] = await Promise.all([
    readFile(new URL('../src/conversation-pane-dock.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation-pane-new-page.css', import.meta.url), 'utf8'),
  ])
  assert.match(dockCss, /\.cx-right-dock-bar\s*\{[^}]*padding:\s*0 8px;/u)
  assert.match(dockCss, /\.cx-right-dock-bar-placeholder\s*\{[^}]*padding-inline:\s*8px 4px;/u)
  assert.match(dockCss, /\.cx-right-dock-tab\s*\{[^}]*padding:\s*0 6px 0 7px;/u)
  assert.match(dockCss, /\.cx-right-dock-main-tab\s*\{[^}]*padding-inline:\s*7px 10px;/u)
  assert.match(newPageCss, /\.cx-right-dock-new-sticky\s*\{[^}]*padding:\s*14px 8px 10px;/u)
  assert.match(newPageCss, /\.cx-right-dock-new-scroll\s*\{[^}]*padding:\s*6px 8px 24px;/u)
  assert.match(newPageCss, /\.cx-right-dock-new-sticky\s+\.cx-right-dock-new-search\s*\{[^}]*padding:\s*0 12px 0 7px;/u)
})

test('New Page 2-level Plugin -> Device tree, direct navigatePath setup cards, manage-devices quick-link, and two-level search', () => {
  // 1. Safe internal navigatePath validation
  assert.equal(isSafeInternalNavigatePath('/manager/mesh/nodes'), true)
  assert.equal(isSafeInternalNavigatePath('/manager/mesh/nodes/node-mac-studio'), true)
  assert.equal(isSafeInternalNavigatePath('//evil.example/phish'), false)
  assert.equal(isSafeInternalNavigatePath('https://evil.example/manager/mesh/nodes'), false)
  assert.equal(isSafeInternalNavigatePath('javascript:alert(1)'), false)
  assert.equal(isSafeInternalNavigatePath('/manager/mesh\n/evil'), false)
  assert.equal(isSafeInternalNavigatePath(''), false)
  assert.equal(isSafeInternalNavigatePath(undefined), false)

  const openedTargets = []
  const openedProviders = []
  const navigatedPaths = []

  const browserProvider = {
    type: 'browser-cdp',
    title: '浏览器',
    icon: 'globe',
    supportsRemoteNode: true,
    render: () => null,
  }
  const desktopProvider = {
    type: 'desktop-cua',
    title: '桌面应用',
    icon: 'monitor',
    supportsRemoteNode: true,
    render: () => null,
  }
  const mobileProvider = {
    type: 'mobile-adb',
    title: '安卓手机',
    icon: 'host:smartphone',
    supportsRemoteNode: true,
    render: () => null,
  }

  // 2. Live targets + unenabled remote node setup card under the same Level-1 plugin -> nested Level-2 devices
  const desktopSection = buildProviderPluginSection({
    provider: desktopProvider,
    providerGroups: [
      {
        id: 'local',
        title: '本机 · MacBook Pro',
        order: 10,
        items: [
          {
            id: 'display-main',
            paneType: 'desktop-cua',
            title: '主显示器',
            subtitle: '1512×982',
            params: { targetKind: 'display', displayId: 'main' },
          },
          {
            id: 'win-figma',
            paneType: 'desktop-cua',
            title: 'Figma',
            subtitle: 'Design System',
            params: { targetKind: 'window', windowId: 'w-1' },
          },
        ],
      },
      {
        id: 'node-studio',
        title: '远端电脑 · Mac Studio',
        order: 20,
        items: [
          {
            id: 'setup-node-studio',
            paneType: 'desktop-cua',
            title: '在 Mac Studio 上启用桌面应用能力',
            subtitle: '在节点设置中开启桌面观察权限后，即可控制该电脑的应用窗口与整屏桌面。',
            navigatePath: '/manager/mesh/nodes/node-studio',
            params: {},
          },
        ],
      },
    ],
    t: tZh,
    onOpenProvider: type => openedProviders.push(type),
    onOpenLaunchTarget: target => openedTargets.push(target),
    onNavigate: p => navigatedPaths.push(p),
  })

  assert.equal(desktopSection.id, 'provider:desktop-cua')
  assert.equal(desktopSection.liveCount, 2, 'liveCount counts only live targets, excluding setup navigatePath cards')
  assert.equal(desktopSection.cards.length, 0, 'Live section nests cards inside Level-2 device groups')
  assert.equal(desktopSection.deviceGroups.length, 2)
  assert.equal(desktopSection.deviceGroups[0].storageKey, 'device:desktop-cua:local')
  assert.equal(desktopSection.deviceGroups[0].cards.length, 2)
  assert.equal(desktopSection.deviceGroups[1].storageKey, 'device:desktop-cua:node-studio')
  assert.equal(desktopSection.deviceGroups[1].cards[0].dataNavigatePath, '/manager/mesh/nodes/node-studio')
  assert.deepEqual(
    desktopSection.headerActions.map(a => a.kind),
    ['create', 'manage-devices'],
  )
  assert.equal(desktopSection.headerActions[1].navigatePath, MANAGER_NODES_SETTINGS_PATH)

  // Clicking the live card opens the launch target; clicking the remote setup card navigates directly without opening a pane.
  desktopSection.deviceGroups[0].cards[0].onClick()
  assert.equal(openedTargets.length, 1)
  assert.equal(openedTargets[0].id, 'display-main')

  desktopSection.deviceGroups[1].cards[0].onClick()
  assert.equal(openedTargets.length, 1, 'navigatePath card must NOT call onOpenLaunchTarget')
  assert.deepEqual(navigatedPaths, ['/manager/mesh/nodes/node-studio'])

  // Clicking Level-1 "管理设备" jumps directly to /manager/mesh/nodes
  desktopSection.headerActions[1].onClick()
  assert.deepEqual(navigatedPaths, ['/manager/mesh/nodes/node-studio', '/manager/mesh/nodes'])

  // 3. Pure setup-only state (mobile-adb not enabled on any node):
  //    Direct under Level-1 (no redundant Level-2 wrapper), NO "+ 连接设备" button, crisp navigatePath card!
  const mobileSection = buildProviderPluginSection({
    provider: mobileProvider,
    providerGroups: [
      {
        id: 'setup',
        title: '安卓手机',
        items: [
          {
            id: 'mobile-setup',
            paneType: 'mobile-adb',
            title: '启用安卓手机能力',
            subtitle: '在节点设置中开启安卓调试权限后，即可观察并操控已连接的手机。点击前往设置 →',
            navigatePath: '/manager/mesh/nodes',
            params: {},
          },
        ],
      },
    ],
    t: tZh,
    onOpenProvider: type => openedProviders.push(type),
    onOpenLaunchTarget: target => openedTargets.push(target),
    onNavigate: p => navigatedPaths.push(p),
  })

  assert.equal(mobileSection.liveCount, 0)
  assert.equal(mobileSection.deviceGroups.length, 0, 'Pure setup-only plugin omits redundant Level-2 device wrapper')
  assert.equal(mobileSection.cards.length, 1)
  assert.equal(mobileSection.cards[0].dataNavigatePath, '/manager/mesh/nodes')
  assert.deepEqual(
    mobileSection.headerActions.map(a => a.kind),
    ['manage-devices'],
    'Pure setup-only plugin must NOT show + create action',
  )

  mobileSection.cards[0].onClick()
  assert.equal(openedTargets.length, 1, 'Setup card click must never spawn a right-dock pane')
  assert.equal(openedProviders.length, 0)
  assert.equal(navigatedPaths.at(-1), '/manager/mesh/nodes')

  // 4. Single device group flattens automatically directly under Level-1 (no redundant Level-2 device sub-header)
  const browserSection = buildProviderPluginSection({
    provider: browserProvider,
    providerGroups: [
      {
        id: 'local',
        title: '本机 · MacBook Pro',
        items: [
          {
            id: 'tab-gh',
            paneType: 'browser-cdp',
            title: 'GitHub PR #120',
            subtitle: 'https://github.com/cordisx/plugin-conversations/pull/120',
            params: { targetId: 't-120' },
          },
        ],
      },
    ],
    t: tZh,
    onOpenProvider: () => {},
    onOpenLaunchTarget: () => {},
    onNavigate: () => {},
  })

  assert.equal(browserSection.liveCount, 1)
  assert.equal(browserSection.deviceGroups.length, 0, 'Single device group must flatten without Level-2 wrapper')
  assert.equal(browserSection.cards.length, 1)
  assert.equal(browserSection.cards[0].title, 'GitHub PR #120')

  // 5. Two-level search filtering matches Level-1 plugin title, Level-2 device title, flattened single-device title, and cards
  const allSections = [browserSection, desktopSection, mobileSection]
  // Match Level-1 plugin title
  assert.deepEqual(
    filterNewPageSections(allSections, '桌面应用').map(s => s.id),
    ['provider:desktop-cua'],
  )
  // Match flattened single-device title
  const byFlatDevice = filterNewPageSections(allSections, 'macbook')
  assert.ok(byFlatDevice.some(s => s.id === 'provider:browser-cdp' && s.cards.length === 1))
  // Match Level-2 device title (multi-device plugin)
  const byDevice = filterNewPageSections(allSections, 'mac studio')
  assert.equal(byDevice.length, 1)
  assert.equal(byDevice[0].id, 'provider:desktop-cua')
  assert.equal(byDevice[0].deviceGroups.length, 1)
  assert.equal(byDevice[0].deviceGroups[0].id, 'node-studio')
  // Match card title
  const byCard = filterNewPageSections(allSections, 'figma')
  assert.equal(byCard.length, 1)
  assert.equal(byCard[0].deviceGroups[0].cards.length, 1)
  assert.equal(byCard[0].deviceGroups[0].cards[0].title, 'Figma')

  // 5. navigateToManagerPath pushes history state and dispatches popstate for Host SPA router
  const prevWindow = globalThis.window
  const pushed = []
  const events = []
  globalThis.window = {
    location: { pathname: '/manager/app/conversations%3Aopen-web/web-chat', search: '' },
    history: {
      pushState: (_state, _title, url) => pushed.push(url),
    },
    dispatchEvent: evt => {
      events.push(evt.type)
      return true
    },
  }
  try {
    assert.equal(navigateToManagerPath('/manager/mesh/nodes'), true)
    assert.deepEqual(pushed, ['/manager/mesh/nodes'])
    assert.deepEqual(events, ['popstate'])
    assert.equal(navigateToManagerPath('//evil.example'), false)
  } finally {
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
  }

  // 6. Optional subgroupId/subgroupTitle (e.g. browser OS windows):
  //    1 window -> auto-flattens (subgroups = []); 2+ windows -> collapsible subgroup headers + subgroup search.
  const oneWindowBrowser = buildProviderPluginSection({
    provider: browserProvider,
    providerGroups: [
      {
        id: 'local',
        title: '本机 · MacBook Pro',
        items: [
          {
            id: 't-1',
            paneType: 'browser-cdp',
            title: 'Docs',
            subgroupId: 'window:1',
            subgroupTitle: '窗口 1',
            params: { targetId: 't-1' },
          },
          {
            id: 't-2',
            paneType: 'browser-cdp',
            title: 'Issues',
            subgroupId: 'window:1',
            subgroupTitle: '窗口 1',
            params: { targetId: 't-2' },
          },
        ],
      },
    ],
    t: tZh,
    onOpenProvider: () => {},
    onOpenLaunchTarget: () => {},
    onNavigate: () => {},
  })
  assert.equal(oneWindowBrowser.subgroups.length, 0, 'Single subgroupId must auto-flatten with zero extra level')
  assert.equal(oneWindowBrowser.cards.length, 2)

  const twoWindowBrowser = buildProviderPluginSection({
    provider: browserProvider,
    providerGroups: [
      {
        id: 'local',
        title: '本机 · MacBook Pro',
        items: [
          {
            id: 't-1',
            paneType: 'browser-cdp',
            title: 'Docs',
            subgroupId: 'window:1',
            subgroupTitle: '窗口 1',
            params: { targetId: 't-1' },
          },
          {
            id: 't-2',
            paneType: 'browser-cdp',
            title: 'PR #120',
            subgroupId: 'window:1',
            subgroupTitle: '窗口 1',
            params: { targetId: 't-2' },
          },
          {
            id: 't-3',
            paneType: 'browser-cdp',
            title: 'Staging App',
            subgroupId: 'window:2',
            subgroupTitle: '窗口 2',
            params: { targetId: 't-3' },
          },
        ],
      },
    ],
    t: tZh,
    onOpenProvider: () => {},
    onOpenLaunchTarget: () => {},
    onNavigate: () => {},
  })
  assert.equal(twoWindowBrowser.cards.length, 0)
  assert.equal(twoWindowBrowser.subgroups.length, 2)
  assert.equal(twoWindowBrowser.subgroups[0].title, '窗口 1')
  assert.equal(twoWindowBrowser.subgroups[0].cards.length, 2)
  assert.equal(twoWindowBrowser.subgroups[1].title, '窗口 2')
  assert.equal(twoWindowBrowser.subgroups[1].cards.length, 1)

  const matchedSubgroup = filterNewPageSections([twoWindowBrowser], '窗口 2')
  assert.equal(matchedSubgroup.length, 1)
  assert.equal(matchedSubgroup[0].subgroups.length, 1)
  assert.equal(matchedSubgroup[0].subgroups[0].id, 'window:2')
})
