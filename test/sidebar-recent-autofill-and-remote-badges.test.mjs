import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const StatusBadge = el('span')
export const Select = el('div')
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
const { ArchivedMutationTracker } = await import('../src/archived-sessions.ts')
const { ConversationList } = await import('../src/conversation-list.tsx')
const { createConversationSidebarFilterRegistry } = await import('../src/conversation-sidebar-filter-contract.ts')
const { messages } = await import('../src/locales.ts')
const {
  buildMeshNodeCatalog,
  formatMeshPeerTooltip,
  resolveRemoteOnlyGroupPeers,
  resolveSessionMeshPeer,
} = await import('../src/mesh-peer-meta.ts')
const {
  createGroup,
  CUSTOM_UNGROUPED_SECTION_ID,
  emptyOrganizationState,
  setSessionGroup,
  toggleSectionCollapsed,
} = await import('../src/organization.ts')
const { resetConversationSwrCacheForTests } = await import('../src/session-cache.ts')
const {
  countLoadedUngroupedSessions,
  DEFAULT_GROUP_VISIBLE_LIMIT,
  needsInitialUngroupedTopUp,
  shouldAutoFillSectionOnExpand,
} = await import('../src/sidebar-group-pagination.ts')

function makeT(lang = 0) {
  const dict = messages(lang)
  return (key, params) => {
    let text = dict[key] ?? key
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v ?? ''))
      }
    }
    return text
  }
}

function makeSession(id, extra = {}) {
  const providerId = extra.providerId ?? 'openai'
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId, remoteSessionId: id },
    hostId: extra.hostId ?? 'codex-local',
    model: extra.model ?? { providerId, modelId: extra.modelId ?? 'gpt-5.4' },
    cwd: extra.cwd ?? '/Users/dev/workspace',
    title: extra.title ?? `Session ${id}`,
    state: 'active',
    updatedAt: extra.updatedAt ?? '2026-12-18T10:00:00.000Z',
    ...extra,
  }
}

function noop() {}

function renderSidebar(overrides = {}) {
  return renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: overrides.t ?? makeT(0),
      sessions: [],
      nativeGroups: [],
      nativeProjects: [],
      models: [],
      runtimeTargets: [],
      org: emptyOrganizationState(),
      creating: false,
      filter: '',
      busy: false,
      catalogLoaded: true,
      loadingMore: false,
      unavailable: false,
      hasMore: false,
      canCreate: true,
      canTaskControl: true,
      archivedOpen: false,
      onArchivedOpenChange: noop,
      onFilterChange: noop,
      onSearchSubmit: noop,
      onLoadMore: noop,
      onOpenCreate: noop,
      onSelectSession: noop,
      onArchiveOrRestore: noop,
      onGroupModeChange: noop,
      onCreateGroupAndMove: noop,
      onRenameGroup: noop,
      onDeleteGroup: noop,
      onToggleSectionCollapsed: noop,
      onTogglePin: noop,
      onSetSessionGroup: noop,
      onSetSessionTags: noop,
      onMoveSession: noop,
      onMoveSessionByDelta: noop,
      ...overrides,
    }),
  )
}

function extractSectionBlock(html, sectionKind, label) {
  const sections = [
    ...html.matchAll(/<section[^>]*class="cx-group-section"[^>]*data-section-kind="([^"]+)"[\s\S]*?<\/section>/gu),
  ]
  return sections.find(m =>
    m[1] === sectionKind && (!label || m[0].includes(`<span class="cx-group-title">${label}</span>`))
  )?.[0]
}

async function loadOverviewCatalogHook() {
  const runtimeKey = `__cxRecentAutofillRuntime_${Math.random().toString(36).slice(2)}`
  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || prev.some((v, i) => !Object.is(v, next[i]))

  let cursor = 0
  let rendering = false
  let dirty = false
  const slots = []
  const pendingEffects = []
  let onStateChange = () => {}

  const runtime = {
    useState(initial) {
      const idx = cursor++
      if (!(idx in slots)) slots[idx] = { value: typeof initial === 'function' ? initial() : initial }
      const setState = next => {
        const prev = slots[idx].value
        const resolved = typeof next === 'function' ? next(prev) : next
        if (!Object.is(prev, resolved)) {
          slots[idx].value = resolved
          if (rendering) dirty = true
          else onStateChange()
        }
      }
      return [slots[idx].value, setState]
    },
    useRef(initial) {
      const idx = cursor++
      if (!(idx in slots)) slots[idx] = { current: initial }
      return slots[idx]
    },
    useEffect(effect, deps) {
      const idx = cursor++
      if (!slots[idx] || depsChanged(slots[idx].deps, deps)) pendingEffects.push({ idx, effect, deps })
    },
    render(fn) {
      rendering = true
      let out
      try {
        do {
          dirty = false
          cursor = 0
          out = fn()
          while (pendingEffects.length > 0) {
            const next = pendingEffects.shift()
            slots[next.idx]?.cleanup?.()
            slots[next.idx] = { deps: next.deps, cleanup: undefined }
            const cleanup = next.effect()
            slots[next.idx].cleanup = typeof cleanup === 'function' ? cleanup : undefined
          }
        } while (dirty)
      } finally {
        rendering = false
      }
      return out
    },
    unmount() {
      for (const slot of slots) slot?.cleanup?.()
      slots.length = 0
      pendingEffects.length = 0
    },
    setOnStateChange(fn) {
      onStateChange = fn
    },
  }

  globalThis[runtimeKey] = runtime
  const compileHook = async relPath => {
    const raw = await readFile(new URL(relPath, import.meta.url), 'utf8')
    const rewritten = raw
      .replace(
        /import\s+\{[^}]*\}\s+from\s+'cordisx\/react'/u,
        `const { useEffect, useRef, useState } = globalThis.${runtimeKey}`,
      )
      .replaceAll("'./", `'${new URL('../src/', import.meta.url).href}`)
      .replaceAll(".js'", ".ts'")
    const js = ts.transpileModule(rewritten, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText
    return `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
  }

  const streamUrl = await compileHook('../src/live-session-stream.ts')
  const rawCatalog = await readFile(new URL('../src/use-overview-catalog.ts', import.meta.url), 'utf8')
  const rewrittenCatalog = rawCatalog
    .replace(
      /import\s+\{[^}]*\}\s+from\s+'cordisx\/react'/u,
      `const { useEffect, useRef, useState } = globalThis.${runtimeKey}`,
    )
    .replace(/'\.\/live-session-stream\.js'/u, `'${streamUrl}'`)
    .replaceAll("'./", `'${new URL('../src/', import.meta.url).href}`)
    .replaceAll(".js'", ".ts'")
  const catalogJs = ts.transpileModule(rewrittenCatalog, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = await import(`data:text/javascript;base64,${Buffer.from(catalogJs).toString('base64')}`)
  return {
    useOverviewCatalog: mod.useOverviewCatalog,
    runtime,
    cleanup() {
      runtime.unmount()
      delete globalThis[runtimeKey]
    },
  }
}

test('Fix 1: recent section auto-fills to 10 items when Page 1 only has 1 ungrouped item among grouped/project sessions', async () => {
  resetConversationSwrCacheForTests()
  const { useOverviewCatalog, runtime, cleanup } = await loadOverviewCatalogHook()
  try {
    // Page 1 has 29 grouped/project/pinned sessions + ONLY 1 ungrouped session,
    // while server reports ungroupedCount = 24.
    const page1Sessions = [
      ...Array.from({ length: 4 }, (_, i) => makeSession(`pin-${i}`, { pinned: true, title: `Pinned ${i}` })),
      ...Array.from({ length: 12 }, (_, i) => makeSession(`grp-${i}`, { groupName: 'cordisx', title: `CordisX ${i}` })),
      ...Array.from(
        { length: 13 },
        (_, i) => makeSession(`proj-${i}`, { projectName: 'miniappmono', title: `Miniapp ${i}` }),
      ),
      makeSession('recent-0', { title: 'Verify 工作流与工具能力评测' }),
    ]
    const ungroupedPage1 = Array.from(
      { length: 15 },
      (_, i) => makeSession(`recent-${i}`, { title: i === 0 ? 'Verify 工作流与工具能力评测' : `Recent Chat ${i}` }),
    )

    assert.equal(countLoadedUngroupedSessions(page1Sessions), 1)
    assert.equal(
      needsInitialUngroupedTopUp({ sessions: page1Sessions, ungroupedCount: 24 }),
      true,
    )
    assert.equal(
      needsInitialUngroupedTopUp({
        sessions: page1Sessions,
        ungroupedCount: 24,
        org: toggleSectionCollapsed(emptyOrganizationState(), CUSTOM_UNGROUPED_SECTION_ID),
      }),
      false,
      'collapsed 最近 must not trigger eager top-up until expanded',
    )
    assert.equal(
      needsInitialUngroupedTopUp({ sessions: ungroupedPage1, ungroupedCount: 24 }),
      false,
      'already having >= 10 ungrouped items needs no top-up',
    )

    // shouldAutoFillSectionOnExpand handles 1..9 items too (not just 0 items!)
    assert.equal(
      shouldAutoFillSectionOnExpand({
        section: {
          id: CUSTOM_UNGROUPED_SECTION_ID,
          kind: 'ungrouped',
          items: [page1Sessions.at(-1)],
          expectedCount: 24,
          nativeFilter: { kind: 'ungrouped' },
        },
        searchActive: false,
        hasMore: true,
        hasLoader: true,
        isLoading: false,
        isExhausted: false,
      }),
      true,
    )
    assert.equal(
      shouldAutoFillSectionOnExpand({
        section: {
          id: 'native-group:cordisx',
          kind: 'native-group',
          items: Array.from({ length: 3 }, (_, i) => makeSession(`c-${i}`)),
          expectedCount: 12,
          nativeFilter: { kind: 'native-group', groupName: 'cordisx' },
        },
        searchActive: false,
        hasMore: true,
        hasLoader: true,
        isLoading: false,
        isExhausted: false,
      }),
      true,
    )
    assert.equal(
      shouldAutoFillSectionOnExpand({
        section: {
          id: CUSTOM_UNGROUPED_SECTION_ID,
          kind: 'ungrouped',
          items: ungroupedPage1.slice(0, DEFAULT_GROUP_VISIBLE_LIMIT),
          expectedCount: 24,
          nativeFilter: { kind: 'ungrouped' },
        },
        searchActive: false,
        hasMore: true,
        hasLoader: true,
        isLoading: false,
        isExhausted: false,
      }),
      false,
    )

    const listCalls = []
    const platform = {
      models: { list: async () => ({ ok: true, value: { models: [] } }) },
      tasks: {
        list: async input => {
          listCalls.push(input)
          if (input?.ungroupedOnly) {
            return {
              ok: true,
              value: {
                sessions: ungroupedPage1,
                nextCursor: 'ungrouped-cursor-2',
                ungroupedCount: 24,
              },
            }
          }
          return {
            ok: true,
            value: {
              sessions: page1Sessions,
              nextCursor: 'main-cursor-2',
              ungroupedCount: 24,
              nativeGroups: [{ id: 'ng:cordisx', name: 'cordisx', sessionCount: 12 }],
              nativeProjects: [{ id: 'np:miniappmono', name: 'miniappmono', sessionCount: 13 }],
            },
          }
        },
      },
    }

    let org = emptyOrganizationState()
    const created = createGroup(org, '历史', () => 'grp-history')
    org = created.state
    org = setSessionGroup(org, ungroupedPage1[1].ref, 'grp-history')

    let currentCatalog
    const renderCatalog = () =>
      runtime.render(() =>
        useOverviewCatalog({
          t: makeT(0),
          platform,
          hostId: `host-recent-autofill-${Date.now()}`,
          caps: ['tasks.catalog.read'],
          liveRef: { current: true },
          orgStoreRef: { current: { state: org } },
          archiveGuardRef: { current: new ArchivedMutationTracker() },
          getChosenModel: () => '',
          chooseModel: noop,
          setProviderFilter: noop,
          mutateOrg: noop,
          setError: noop,
        })
      )
    runtime.setOnStateChange(() => {
      currentCatalog = renderCatalog()
    })
    currentCatalog = renderCatalog()

    await currentCatalog.refresh(false)
    currentCatalog = renderCatalog()

    assert.equal(listCalls.length, 2, 'refresh should issue Page 1 + 1 targeted ungroupedOnly top-up')
    assert.equal(listCalls[1]?.ungroupedOnly, true)
    assert.equal(listCalls[1]?.includePinned, false)

    // Render ConversationList with the hydrated catalog: `最近` MUST show 10 items + 展开更多,
    // even with pinned, custom (`历史`), native (`cordisx`), and project (`miniappmono`) groups present!
    const html = renderSidebar({
      sessions: currentCatalog.sessions,
      nativeGroups: currentCatalog.nativeGroups,
      nativeProjects: currentCatalog.nativeProjects,
      ungroupedCount: currentCatalog.ungroupedCount,
      org,
      hasMore: Boolean(currentCatalog.cursor),
    })
    const recentBlock = extractSectionBlock(html, 'ungrouped', '最近')
    assert.ok(recentBlock, '最近 section must render')
    const renderedRecentCards = [...recentBlock.matchAll(/class="cx-conversation-item"/gu)]
    assert.equal(
      renderedRecentCards.length,
      10,
      '最近 must render 10 visible sessions by default before 展开更多',
    )
    assert.match(recentBlock, /Verify 工作流与工具能力评测/u)
    assert.match(recentBlock, /data-expand-more="group"[\s\S]*?展开更多/u)
  } finally {
    cleanup()
    resetConversationSwrCacheForTests()
  }
})

test('Fix 2: remote Mesh rows resolve human peer names from compound serviceLabel & mesh:device filter, keep local rows clean, and badge remote-only groups at bottom-left corner', () => {
  // Real cordisx@1.3.2 RuntimeTarget shape: NO `.mesh` object, only compound `serviceLabel: "二介 · Claude Code"`!
  const erjieTarget = {
    runtimeId: 'claude-code',
    runtimeLabel: '二介 · Claude Code',
    serviceId: 'mesh:node_erjie_001:claude-code-local',
    serviceLabel: '二介 · Claude Code',
    model: {
      hostId: 'node_erjie_001',
      ref: { providerId: 'mesh:node_erjie_001:claude-code-local', modelId: 'claude-sonnet-4-5' },
      label: 'claude-sonnet-4-5',
    },
  }

  // External Host `mesh:device` filter contribution provides peer display name even for peers without loaded models.
  const registry = createConversationSidebarFilterRegistry()
  registry.register({
    id: 'mesh:device',
    label: '设备',
    icon: 'host:network',
    control: { kind: 'multi-select', allLabel: '全部设备' },
    defaultValue: [],
    getOptions: () => [
      { value: 'local', label: '本机 (Mac)', statusTone: 'online' },
      { value: 'node:node_erjie_001', label: '二介', statusTone: 'online', badge: '在线' },
      { value: 'node:node_miniapp_gear', label: 'miniapp-gear', statusTone: 'online', badge: '在线' },
      { value: 'node:node_offline_box', label: '三介', statusTone: 'offline', badge: '离线' },
    ],
    matches: () => true,
  })

  const localSession = makeSession('local-1', {
    title: 'Local Mac Chat',
    projectName: 'local-only-repo',
    cwd: '/Users/dev/local-only-repo',
  })
  const erjieRecentSession = makeSession('remote-erjie-1', {
    providerId: 'mesh:node_erjie_001:claude-code-local',
    hostId: 'node_erjie_001',
    title: 'Remote Cloud Task',
  })
  const remoteOnlyGroupSession = makeSession('remote-miniapp-1', {
    providerId: 'mesh:node_miniapp_gear:codex',
    hostId: 'node_miniapp_gear',
    projectName: 'miniapp-mono',
    cwd: '/srv/miniapp-mono',
    title: 'Miniapp Build on Gear',
  })
  const mixedLocalSession = makeSession('mixed-local-1', {
    projectName: 'shared-repo',
    cwd: '/Users/dev/shared-repo',
    title: 'Shared Local Session',
  })
  const mixedRemoteSession = makeSession('mixed-remote-1', {
    providerId: 'mesh:node_erjie_001:claude-code-local',
    hostId: 'node_erjie_001',
    projectName: 'shared-repo',
    cwd: '/srv/shared-repo',
    title: 'Shared Remote Session',
  })
  const hostIdOnlyRemoteSession = makeSession('remote-hostid-1', {
    providerId: 'codex',
    hostId: 'node_offline_box',
    title: 'Offline Node History',
  })

  // Compound serviceLabel extraction works even without external filter registry.
  const targetOnlyCatalog = buildMeshNodeCatalog({ targets: [erjieTarget], sessions: [erjieRecentSession] })
  assert.equal(targetOnlyCatalog.byNodeId.get('node_erjie_001')?.displayName, '二介')
  const zhTooltip = formatMeshPeerTooltip(targetOnlyCatalog.byNodeId.get('node_erjie_001'), makeT(0))
  const enTooltip = formatMeshPeerTooltip(targetOnlyCatalog.byNodeId.get('node_erjie_001'), makeT(1))
  assert.match(zhTooltip, /云端节点: 二介/u)
  assert.match(enTooltip, /Remote node: 二介/u)

  // resolveRemoteOnlyGroupPeers: remote-only returns peers, mixed/local/empty return [].
  assert.equal(resolveRemoteOnlyGroupPeers([remoteOnlyGroupSession], targetOnlyCatalog).length, 1)
  assert.equal(resolveRemoteOnlyGroupPeers([mixedLocalSession, mixedRemoteSession], targetOnlyCatalog).length, 0)
  assert.equal(resolveRemoteOnlyGroupPeers([localSession], targetOnlyCatalog).length, 0)
  assert.equal(resolveRemoteOnlyGroupPeers([], targetOnlyCatalog).length, 0)

  const html = renderSidebar({
    sessions: [
      localSession,
      erjieRecentSession,
      remoteOnlyGroupSession,
      mixedLocalSession,
      mixedRemoteSession,
      hostIdOnlyRemoteSession,
    ],
    runtimeTargets: [erjieTarget],
    models: [erjieTarget.model],
    sidebarFilterRegistry: registry,
  })

  // 1. Remote conversation rows render compact MeshNodeBadge with cloud icon + human display name + full tooltip.
  //    Explicitly offline peers auto-fold into the per-section `已离线` subgroup by default and show the human name badge when expanded or flat.
  const recentBlock = extractSectionBlock(html, 'ungrouped', '最近')
  assert.ok(recentBlock)
  assert.match(
    recentBlock,
    /Remote Cloud Task[\s\S]*?data-mesh-badge="true"[\s\S]*?cx-mesh-node-cloud-icon[\s\S]*?>二介</u,
  )
  assert.match(recentBlock, /title="云端节点: 二介/u)
  assert.match(recentBlock, /data-offline-subgroup="custom:::__offline__"/u)

  const htmlWithOfflineExpanded = renderSidebar({
    sessions: [
      localSession,
      erjieRecentSession,
      remoteOnlyGroupSession,
      mixedLocalSession,
      mixedRemoteSession,
      hostIdOnlyRemoteSession,
    ],
    runtimeTargets: [erjieTarget],
    models: [erjieTarget.model],
    sidebarFilterRegistry: registry,
    selected: hostIdOnlyRemoteSession.ref,
  })
  const expandedRecentBlock = extractSectionBlock(htmlWithOfflineExpanded, 'ungrouped', '最近')
  assert.ok(expandedRecentBlock)
  assert.match(expandedRecentBlock, /Offline Node History[\s\S]*?data-mesh-badge="true"[\s\S]*?>三介</u)

  // 2. Local conversation rows stay ultra-clean with ZERO remote badge!
  const projectTree = html.slice(html.indexOf('<div class="cx-project-tree-children">'))
  const localOnlyGroupBlock = extractSectionBlock(projectTree, 'project', 'local-only-repo')
  assert.ok(localOnlyGroupBlock)
  assert.doesNotMatch(localOnlyGroupBlock, /data-mesh-badge="true"/u, 'local rows must not render MeshNodeBadge')
  assert.doesNotMatch(
    localOnlyGroupBlock,
    /data-group-remote-badge="true"/u,
    'local-only group must not render remote corner badge',
  )

  // 3. Remote-only project group (`miniapp-mono`) renders bottom-left corner cloud badge inside .cx-group-icon-slot
  //    with tooltip naming `miniapp-gear`, and remote row badge inside!
  const remoteOnlyGroupBlock = extractSectionBlock(projectTree, 'project', 'miniapp-mono')
  assert.ok(remoteOnlyGroupBlock)
  assert.match(remoteOnlyGroupBlock, /data-remote-only="true"/u)
  assert.match(remoteOnlyGroupBlock, /title="miniapp-mono · 云端节点: miniapp-gear/u)
  assert.match(
    remoteOnlyGroupBlock,
    /<span class="cx-group-icon-slot"[^>]*>[\s\S]*?data-group-remote-badge="true"[\s\S]*?cx-group-remote-corner-icon[\s\S]*?<\/span>/u,
  )
  assert.match(remoteOnlyGroupBlock, /Miniapp Build on Gear[\s\S]*?data-mesh-badge="true"[\s\S]*?>miniapp-gear</u)

  // 4. Mixed local + remote group (`shared-repo`) keeps normal folder icon (zero remote corner badge),
  //    while still badging its remote row and keeping its local row clean!
  const sharedGroupBlock = extractSectionBlock(projectTree, 'project', 'shared-repo')
  assert.ok(sharedGroupBlock)
  assert.doesNotMatch(
    sharedGroupBlock,
    /data-group-remote-badge="true"/u,
    'mixed local + remote group must keep normal folder icon',
  )
  assert.match(sharedGroupBlock, /Shared Remote Session[\s\S]*?data-mesh-badge="true"[\s\S]*?>二介</u)
  assert.ok(
    resolveSessionMeshPeer(mixedLocalSession, targetOnlyCatalog) === undefined,
    'local session in mixed group must not resolve a mesh peer',
  )
})

test('Bonus (#1987/#1990): sidebar surface CSS aligns with canonical Host --cx-surface-raised and --cx-border tokens', async () => {
  const [convCss, layoutCss, listCss, meshCss] = await Promise.all([
    readFile(new URL('../src/conversation.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/workspace-layout.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation-list.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/mesh-peer.css', import.meta.url), 'utf8'),
  ])

  assert.match(convCss, /\.cx-chat-list\s*\{[\s\S]*?background:\s*var\(--cx-surface-raised\);/u)
  assert.doesNotMatch(convCss, /background:\s*color-mix\(in srgb,\s*currentColor 1\.8%/u)
  assert.match(
    layoutCss,
    /\.cx-workspace > \.cx-chat-list\s*\{[\s\S]*?border-inline-end:\s*1px solid var\(--cx-border\);/u,
  )
  assert.match(
    layoutCss,
    /\.cx-workspace-sidebar-shell\s*\{[\s\S]*?border-inline-end:\s*1px solid var\(--cx-border\);/u,
  )
  assert.match(
    listCss,
    /\.cx-row-status-dot\s*\{[\s\S]*?box-shadow:\s*0 0 0 1\.5px var\(--cx-surface-raised,\s*var\(--cx-surface,\s*Canvas\)\);/u,
  )
  assert.match(meshCss, /\.cx-mesh-node-badge\s*\{[\s\S]*?height:\s*18px;/u)
  assert.match(meshCss, /\.cx-group-remote-corner\s*\{[\s\S]*?left:\s*-3px;[\s\S]*?bottom:\s*-2px;/u)
})
