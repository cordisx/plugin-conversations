import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className }) => React.createElement('span', { className, 'data-icon': name })
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const StatusBadge = el('span')
export const Select = el('div')
export const SelectionRail = el('div')
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const DialogProvider = el('div')
export const Card = el('div')
export const EmptyState = el('div')
export const FieldList = el('div')
export const Disclosure = el('div')
export const Heading = el('h2')
export const HorizontalSplitPane = el('div')
export const HoverCard = el('div')
export const PanZoomCanvas = el('div')
export const FilterToolbar = el('div')
export const IdentityVisual = el('span')
export const MarkdownEditor = el('div')
export const MarkdownViewer = el('div')
export const AttachmentPlaceholder = el('div')
export const AgentAvatar = el('span')
export const Stack = el('div')
export const Text = el('span')
export const SchemaForm = el('div')
export function defineDialog(component) { return component }
export function useDialog() { return {} }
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
const { ConversationList } = await import('../src/conversation-list.tsx')
const { SidebarExpandMoreRow } = await import('../src/sidebar-expand-more-row.tsx')
const { messages } = await import('../src/locales.ts')
const {
  createGroup,
  emptyOrganizationState,
  PINNED_SECTION_ID,
  PROJECTS_ROOT_SECTION_ID,
  setGroupMode,
  setSessionGroup,
  setSessionTags,
} = await import('../src/organization.ts')
const { areJsonValuesEqual, areSessionListsEquivalent } = await import('../src/session-cache.ts')
const {
  computeExpandGroupAction,
  DEFAULT_GROUP_VISIBLE_LIMIT,
  GROUP_VISIBLE_STEP,
  isSectionCapped,
  resolveVisibleSlice,
  shouldShowListLoadMoreFooter,
} = await import('../src/sidebar-group-pagination.ts')

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

function makeSession(id, extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: extra.providerId ?? 'openai', remoteSessionId: id },
    hostId: extra.hostId ?? 'codex-local',
    model: extra.model ?? { providerId: extra.providerId ?? 'openai', modelId: extra.modelId ?? 'gpt-5.4' },
    cwd: extra.cwd ?? '/Users/dev/cordisxmono',
    title: extra.title ?? `Chat ${id}`,
    state: 'active',
    ...extra,
  }
}

function noop() {}

function renderSidebar(overrides = {}) {
  const t = overrides.t ?? makeT(0)
  return renderToStaticMarkup(
    React.createElement(ConversationList, {
      t,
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

function extractGroupToggleMarkup(html) {
  return [...html.matchAll(/<button[^>]*class="cx-group-toggle"[^>]*>[\s\S]*?<\/button>/gu)].map(m => m[0])
}

function extractSectionBlock(html, sectionKind, label) {
  const sections = [
    ...html.matchAll(/<section[^>]*class="cx-group-section"[^>]*data-section-kind="([^"]+)"[\s\S]*?<\/section>/gu),
  ]
  return sections.find(m =>
    m[1] === sectionKind && (!label || m[0].includes(`<span class="cx-group-title">${label}</span>`))
  )?.[0]
}

test('zero numeric count badges render on ANY sidebar group header across all grouping modes', () => {
  let org = emptyOrganizationState()
  const created = createGroup(org, '历史', () => 'grp-history')
  org = created.state

  const sessions = [
    ...Array.from({ length: 12 }, (_, i) => makeSession(`pin-${i}`, { pinned: true, title: `Pinned ${i}` })),
    ...Array.from({ length: 12 }, (_, i) => makeSession(`hist-${i}`, { title: `History ${i}` })),
    ...Array.from({ length: 11 }, (_, i) => makeSession(`game-${i}`, { groupName: 'Game', title: `Game ${i}` })),
    ...Array.from({ length: 12 }, (_, i) => makeSession(`recent-${i}`, { title: `Recent ${i}` })),
    ...Array.from({ length: 12 }, (_, i) =>
      makeSession(`proj-a-${i}`, {
        projectName: 'miniappmono',
        cwd: '/Users/dev/miniappmono',
        title: `Miniapp ${i}`,
      })),
    ...Array.from({ length: 11 }, (_, i) =>
      makeSession(`proj-other-${i}`, {
        projectName: `repo-${String.fromCharCode(97 + i)}`,
        cwd: `/Users/dev/repo-${String.fromCharCode(97 + i)}`,
        title: `Repo ${i}`,
      })),
  ]

  for (let i = 0; i < 12; i += 1) {
    org = setSessionGroup(org, sessions[12 + i].ref, 'grp-history')
  }
  org = setSessionTags(org, sessions[0].ref, ['release'])
  org = setSessionTags(org, sessions[24].ref, ['release'])

  for (const mode of ['custom', 'project', 'runtime', 'model', 'tag']) {
    const html = renderSidebar({
      sessions,
      org: setGroupMode(org, mode),
      hasMore: true,
    })

    // Zero count badges anywhere in rendered markup.
    assert.doesNotMatch(html, /cx-group-count/u, `mode=${mode} must not render cx-group-count`)

    const toggles = extractGroupToggleMarkup(html)
    assert.ok(toggles.length > 0, `mode=${mode} should render group headers`)
    for (const toggle of toggles) {
      // No parenthesized numeric count in aria-label or title, and no standalone number text inside heading.
      assert.doesNotMatch(toggle, /aria-label="[^"]*\(\d+/u, `mode=${mode} header aria-label must not include counts`)
      assert.doesNotMatch(toggle, /title="[^"]*\(\d+\)/u, `mode=${mode} header title must not include counts`)
      const heading = /<span class="cx-group-heading">([\s\S]*?)<\/span>\s*<\/button>/u.exec(toggle)?.[1] ?? ''
      const headingWithoutTitleAndSvg = heading
        .replace(/<span class="cx-group-title">[\s\S]*?<\/span>/u, '')
        .replace(/<span class="cx-group-chevron"[\s\S]*?<\/span>/u, '')
        .replace(/<[^>]+>/gu, '')
        .trim()
      assert.equal(headingWithoutTitleAndSvg, '', `mode=${mode} group heading must contain only title + chevron`)
    }
  }
})

test('置顶 (pinned) is NEVER capped at 10 while every non-pinned group caps initial visible children at 10 with 展开更多 last', () => {
  let org = emptyOrganizationState()
  const created = createGroup(org, 'cordisx', () => 'grp-cordisx')
  org = created.state

  const pinnedSessions = Array.from(
    { length: 12 },
    (_, i) => makeSession(`pin-${i}`, { pinned: true, title: `PinnedItem-${i}` }),
  )
  const customSessions = Array.from({ length: 15 }, (_, i) => makeSession(`custom-${i}`, { title: `CustomItem-${i}` }))
  const recentSessions = Array.from({ length: 14 }, (_, i) => makeSession(`recent-${i}`, { title: `RecentItem-${i}` }))
  const projectASessions = Array.from({ length: 13 }, (_, i) =>
    makeSession(`miniapp-${i}`, {
      projectName: 'miniappmono',
      cwd: '/Users/dev/miniappmono',
      title: `MiniappItem-${i}`,
    }))
  const extraProjects = Array.from({ length: 12 }, (_, i) =>
    makeSession(`extra-proj-${i}`, {
      projectName: `extra-proj-${i}`,
      cwd: `/Users/dev/extra-proj-${i}`,
      title: `ExtraProjChat-${i}`,
    }))

  for (const s of customSessions) {
    org = setSessionGroup(org, s.ref, 'grp-cordisx')
  }

  const allSessions = [
    ...pinnedSessions,
    ...customSessions,
    ...recentSessions,
    ...projectASessions,
    ...extraProjects,
  ]

  const html = renderSidebar({
    sessions: allSessions,
    org,
    hasMore: true,
  })

  // 1. Pinned group renders ALL 12 items and NEVER renders 展开更多.
  const pinnedBlock = extractSectionBlock(html, 'pinned', '置顶')
  assert.ok(pinnedBlock, '置顶 section must render')
  const pinnedCards = [...pinnedBlock.matchAll(/class="cx-conversation-item"/gu)]
  assert.equal(pinnedCards.length, 12, '置顶 must render all 12 pinned items without capping')
  assert.doesNotMatch(pinnedBlock, /cx-group-expand-more/u, '置顶 must never show 展开更多')

  // 2. Custom group (`cordisx`, 15 items; setSessionGroup prepends newest first -> 14..5 visible, 4..0 hidden)
  //    caps at 10 and renders 展开更多 as last child.
  const customBlock = extractSectionBlock(html, 'custom', 'cordisx')
  assert.ok(customBlock, 'cordisx custom section must render')
  assert.equal([...customBlock.matchAll(/class="cx-conversation-item"/gu)].length, 10)
  assert.match(
    customBlock,
    /CustomItem-5[\s\S]*?<button[^>]*class="cx-group-expand-more"[^>]*data-expand-more="group"[\s\S]*?展开更多<\/span><\/button><\/div><\/section>$/u,
  )
  assert.doesNotMatch(customBlock, /CustomItem-4\b/u)

  // 3. Recent (`最近`, 14 items) caps at 10 and renders 展开更多 as last child.
  const recentBlock = extractSectionBlock(html, 'ungrouped', '最近')
  assert.ok(recentBlock, '最近 section must render')
  assert.equal([...recentBlock.matchAll(/class="cx-conversation-item"/gu)].length, 10)
  assert.match(recentBlock, /data-expand-more="group"[\s\S]*?展开更多/u)
  assert.doesNotMatch(recentBlock, /RecentItem-10/u)

  // 4. 3-level 项目 container (13 project subfolders) caps visible subfolders at 10 + 展开更多,
  //    AND individual project subfolder (`miniappmono`, 13 sessions) caps its sessions at 10 + 展开更多!
  const projectChildrenIdx = html.indexOf('<div class="cx-project-tree-children">')
  assert.ok(projectChildrenIdx >= 0, '项目 container children must render')
  const projectTreeMarkup = html.slice(projectChildrenIdx)
  const depth2ProjectHeaders = [...projectTreeMarkup.matchAll(/data-depth="2"[^>]*data-section-kind="project"/gu)]
  assert.equal(depth2ProjectHeaders.length, 10, '项目 container must cap initial visible project subfolders at 10')
  assert.match(projectTreeMarkup, /data-expand-more="project-root"[\s\S]*?展开更多/u)

  const miniappBlock = extractSectionBlock(projectTreeMarkup, 'project', 'miniappmono')
  assert.ok(miniappBlock, 'miniappmono subfolder must render')
  assert.equal([...miniappBlock.matchAll(/class="cx-conversation-item"/gu)].length, 10)
  assert.match(miniappBlock, /data-expand-more="group"[\s\S]*?展开更多/u)
  assert.doesNotMatch(miniappBlock, /MiniappItem-10/u)

  // 5. Active search bypasses the 10-item cap so search matches are never hidden.
  const searchHtml = renderSidebar({
    sessions: allSessions,
    org,
    filter: 'CustomItem-',
    hasMore: false,
  })
  const searchCustomBlock = extractSectionBlock(searchHtml, 'custom', 'cordisx')
  assert.ok(searchCustomBlock)
  assert.equal([...searchCustomBlock.matchAll(/class="cx-conversation-item"/gu)].length, 15)
  assert.doesNotMatch(searchCustomBlock, /cx-group-expand-more/u)

  // 6. Loading state renders subtle loading text & aria-busy on SidebarExpandMoreRow.
  const loadingRowHtml = renderToStaticMarkup(
    React.createElement(SidebarExpandMoreRow, {
      t: makeT(0),
      kind: 'group',
      sectionId: 'custom:grp-cordisx',
      loading: true,
      onClick: noop,
    }),
  )
  assert.match(loadingRowHtml, /data-loading="true"/u)
  assert.match(loadingRowHtml, /disabled=""/u)
  assert.match(loadingRowHtml, /aria-busy="true"/u)
  assert.match(loadingRowHtml, /正在加载更多…/u)
})

test('sidebar pagination helpers enforce 10-item initial cap, +20 expand steps, and on-demand loadMore triggers', () => {
  assert.equal(DEFAULT_GROUP_VISIBLE_LIMIT, 10)
  assert.equal(GROUP_VISIBLE_STEP, 20)
  assert.equal(isSectionCapped({ kind: 'pinned' }), false)
  assert.equal(isSectionCapped({ kind: 'custom' }), true)
  assert.equal(isSectionCapped({ kind: 'ungrouped' }), true)
  assert.equal(isSectionCapped({ kind: 'project-root' }), true)
  assert.equal(isSectionCapped({ kind: 'project' }), true)
  assert.equal(isSectionCapped({ kind: 'runtime' }), true)

  const items12 = Array.from({ length: 12 }, (_, i) => i)
  const items35 = Array.from({ length: 35 }, (_, i) => i)
  const items10 = Array.from({ length: 10 }, (_, i) => i)
  const items6 = Array.from({ length: 6 }, (_, i) => i)

  // Pinned is never capped regardless of count or hasMore.
  const pinnedSlice = resolveVisibleSlice({
    sectionId: PINNED_SECTION_ID,
    sectionKind: 'pinned',
    items: items12,
    expandedLimits: {},
    hasMore: true,
    searchActive: false,
  })
  assert.equal(pinnedSlice.visible.length, 12)
  assert.equal(pinnedSlice.showExpandMore, false)

  // Small group (<10) without extra local items does not show noisy 展开更多.
  const smallSlice = resolveVisibleSlice({
    sectionId: 'custom:small',
    sectionKind: 'custom',
    items: items6,
    expandedLimits: {},
    hasMore: true,
    searchActive: false,
  })
  assert.equal(smallSlice.visible.length, 6)
  assert.equal(smallSlice.showExpandMore, false)

  // Exactly 10 items: no button if !hasMore, shows button if hasMore.
  assert.equal(
    resolveVisibleSlice({
      sectionId: 'custom:exact',
      sectionKind: 'custom',
      items: items10,
      expandedLimits: {},
      hasMore: false,
      searchActive: false,
    }).showExpandMore,
    false,
  )
  assert.equal(
    resolveVisibleSlice({
      sectionId: 'custom:exact',
      sectionKind: 'custom',
      items: items10,
      expandedLimits: {},
      hasMore: true,
      searchActive: false,
    }).showExpandMore,
    true,
  )

  // 35 local items + hasMore: click 1 reveals 30 from memory without unnecessary server fetch;
  // click 2 expands to 50 and triggers server loadMore!
  let limits = {}
  const click1 = computeExpandGroupAction({
    sectionId: 'custom:big',
    totalLoaded: items35.length,
    expandedLimits: limits,
    hasMore: true,
    loadingMore: false,
  })
  assert.equal(click1.nextVisibleLimit, 30)
  assert.equal(click1.shouldLoadMore, false)
  limits = click1.nextLimits

  const afterClick1 = resolveVisibleSlice({
    sectionId: 'custom:big',
    sectionKind: 'custom',
    items: items35,
    expandedLimits: limits,
    hasMore: true,
    searchActive: false,
  })
  assert.equal(afterClick1.visible.length, 30)
  assert.equal(afterClick1.showExpandMore, true)

  const click2 = computeExpandGroupAction({
    sectionId: 'custom:big',
    totalLoaded: items35.length,
    expandedLimits: limits,
    hasMore: true,
    loadingMore: false,
  })
  assert.equal(click2.nextVisibleLimit, 50)
  assert.equal(click2.shouldLoadMore, true)

  // 10 local items + hasMore: clicking 展开更多 immediately requests server loadMore.
  const clickServerOnly = computeExpandGroupAction({
    sectionId: 'custom:exact',
    totalLoaded: 10,
    expandedLimits: {},
    hasMore: true,
    loadingMore: false,
  })
  assert.equal(clickServerOnly.nextVisibleLimit, 30)
  assert.equal(clickServerOnly.shouldLoadMore, true)

  // List-bottom fallback avoids duplicating 展开更多 when the last expanded section already shows one.
  const sectionWithExpandMore = {
    id: PROJECTS_ROOT_SECTION_ID,
    kind: 'project-root',
    label: '项目',
    collapsed: false,
    items: [],
    children: Array.from({ length: 12 }, (_, i) => ({
      id: `project:p-${i}`,
      kind: 'project',
      label: `p-${i}`,
      collapsed: false,
      items: [],
      emptyDroppable: false,
    })),
    emptyDroppable: false,
  }
  assert.equal(
    shouldShowListLoadMoreFooter({
      sections: [sectionWithExpandMore],
      expandedLimits: {},
      hasMore: true,
      searchActive: false,
    }),
    false,
  )
  assert.equal(
    shouldShowListLoadMoreFooter({
      sections: [{ ...sectionWithExpandMore, collapsed: true }],
      expandedLimits: {},
      hasMore: true,
      searchActive: false,
    }),
    true,
  )
})

test('initial open eliminates runaway auto-pagination flicker and stabilizes SWR cache revalidation', async () => {
  const [listSrc, listCss, catalogSrc, overviewSrc] = await Promise.all([
    readFile(new URL('../src/conversation-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation-list.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-overview-catalog.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/overview-page.tsx', import.meta.url), 'utf8'),
  ])

  // 1. Zero eager auto-pagination loops on initial open or scroll.
  assert.doesNotMatch(listSrc, /IntersectionObserver/u)
  assert.doesNotMatch(listSrc, /cx-list-scroll-sentinel/u)
  assert.doesNotMatch(listSrc, /distanceFromBottom/u)
  assert.doesNotMatch(listCss, /\.cx-list-scroll-sentinel\b|\.cx-list-loading-bar\b/u)

  // 2. Initial catalog load requests includePinned and stabilizes SWR updates without overwriting cache on append.
  assert.match(catalogSrc, /includePinned:\s*true/u)
  assert.match(catalogSrc, /areSessionListsEquivalent/u)
  assert.match(catalogSrc, /areJsonValuesEqual/u)
  assert.match(catalogSrc, /if \(!append\)\s*\{[\s\S]*?writeCachedCatalogSnapshot\(/u)
  assert.match(overviewSrc, /areJsonValuesEqual\(current,\s*openedOrg\.state\)/u)

  // 3. Structural session-list equality prevents unnecessary re-renders on unchanged SWR revalidation.
  const s1 = makeSession('sess-1', { title: 'Stable Chat', pinned: true, activeTurn: false })
  const s1Clone = structuredClone(s1)
  const s1Running = { ...structuredClone(s1), activeTurn: true }
  const s1Renamed = { ...structuredClone(s1), title: 'Updated Chat' }
  assert.equal(areSessionListsEquivalent([s1], [s1Clone]), true)
  assert.equal(areSessionListsEquivalent([s1], [s1Running]), false)
  assert.equal(areSessionListsEquivalent([s1], [s1Renamed]), false)
  assert.equal(areJsonValuesEqual([{ id: 'g1', name: 'cordisx' }], [{ id: 'g1', name: 'cordisx' }]), true)
  assert.equal(areJsonValuesEqual([{ id: 'g1', name: 'cordisx' }], [{ id: 'g1', name: 'Game' }]), false)

  // 4. Locale key conforms to lowercase kebab-case pattern and renders cleanly in zh & en.
  const zh = messages(0)
  const en = messages(1)
  assert.equal(zh['group.expand.more'], '展开更多')
  assert.equal(en['group.expand.more'], 'Show more')
  assert.match('group.expand.more', /^[a-z0-9][a-z0-9._-]{0,95}$/u)

  // 5. Uniform 34px row height token is preserved for .cx-group-expand-more.
  assert.match(listCss, /\.cx-group-expand-more\s*\{[\s\S]*?height:\s*var\(--cx-sidebar-row-height,\s*34px\)/u)
})
