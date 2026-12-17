import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-newpage-grid-shim__.mjs', import.meta.url).href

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
          export const Icon = ({ name, ...rest }) => React.createElement('span', { 'data-icon-name': name, ...rest })
          export const SearchField = ({ value, ...rest }) => React.createElement('input', { type: 'search', value, onChange: () => {}, ...rest })
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const { clearLaunchTargetCacheForTest, ConversationPaneNewPage } = await import(
  '../src/conversation-pane-new-page.tsx'
)
const {
  buildProviderPluginSection,
  computeNextVisibleCardCount,
  CONVERSATION_GROUP_ID,
  filterNewPageSections,
  filterNewPageSectionsByCategory,
  formatEmptySearchInTagLabel,
  formatShowMoreCardsLabel,
  INITIAL_VISIBLE_CARDS,
  isNewPageSectionCollapsed,
  LAZY_LOAD_BATCH_SIZE,
  LINKED_TASKS_GROUP_ID,
  resolveSelectedNewPageSectionId,
  resolveVisibleCardCount,
  toggleNewPageCategoryFilter,
} = await import('../src/conversation-pane-new-page-model.ts')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const dictEn = messages(1)
const tZh = k => dictZh[k] ?? k
const tEn = k => dictEn[k] ?? k

test('New Page CSS defines container-type inline-size, 1/2/3-col responsive grid, per-group scroll, and zero !important', async () => {
  const css = await readFile(new URL('../src/conversation-pane-new-page.css', import.meta.url), 'utf8')

  assert.doesNotMatch(css, /!important/u, 'conversation-pane-new-page.css must not use !important')
  assert.match(css, /\.cx-right-dock-new-page\s*\{[^}]*container-type:\s*inline-size;/u)
  assert.match(css, /\.cx-right-dock-new-page\s*\{[^}]*container-name:\s*new-page;/u)
  assert.match(css, /\.cx-right-dock-card-grid-scroll\s*\{[^}]*max-height:\s*(?:2[6-9]\d|300)px;/u)
  assert.match(css, /\.cx-right-dock-card-grid-scroll\s*\{[^}]*overflow-y:\s*auto;/u)
  assert.match(css, /\.cx-right-dock-card-grid-scroll\s*\{[^}]*overscroll-behavior:\s*contain;/u)
  assert.match(css, /\.cx-right-dock-target-grid\s*\{[^}]*display:\s*grid;/u)
  assert.match(css, /\.cx-right-dock-target-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/u)
  assert.match(
    css,
    /@container\s+new-page\s*\(min-width:\s*500px\)\s*\{[\s\S]*?\.cx-right-dock-target-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/u,
  )
  assert.match(
    css,
    /@container\s+new-page\s*\(min-width:\s*800px\)\s*\{[\s\S]*?\.cx-right-dock-target-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/u,
  )
  assert.doesNotMatch(css, /repeat\(\s*[4-9]\s*,/u, 'New Page grid must stay capped at max 3 columns')
  assert.match(css, /\.cx-right-dock-filter-tags\s*\{[^}]*display:\s*flex;/u)
  assert.match(css, /\.cx-right-dock-filter-tag\[aria-pressed="true"\]/u)
  assert.match(
    css,
    /\.cx-right-dock-target-groups\[data-filtered-single="true"\]\s+\.cx-right-dock-card-grid-scroll\s*\{[^}]*max-height:\s*480px;/u,
  )
})

test('lazy-loading helpers cap initial visible cards at 10, increment by +10, and format zh/en fallback labels', () => {
  assert.equal(INITIAL_VISIBLE_CARDS, 10)
  assert.equal(LAZY_LOAD_BATCH_SIZE, 10)

  assert.equal(resolveVisibleCardCount(0, undefined), 0)
  assert.equal(resolveVisibleCardCount(4, undefined), 4)
  assert.equal(resolveVisibleCardCount(28, undefined), 10)
  assert.equal(resolveVisibleCardCount(28, 3), 10)
  assert.equal(resolveVisibleCardCount(28, 20), 20)
  assert.equal(resolveVisibleCardCount(28, 40), 28)

  assert.equal(computeNextVisibleCardCount(28, 10), 20)
  assert.equal(computeNextVisibleCardCount(28, 20), 28)
  assert.equal(computeNextVisibleCardCount(28, 28), 28)
  assert.equal(computeNextVisibleCardCount(7, 7), 7)

  assert.equal(formatShowMoreCardsLabel(tZh, 10, 28), '显示更多（已显示 10 / 28）')
  assert.equal(formatShowMoreCardsLabel(tEn, 10, 28), 'Show more (10 / 28)')

  // Strict ICU translator mirroring CordisX Host i18n: returns diagnostic [[conversations:key]] when params are missing.
  const makeStrictIcuTranslator = base => (key, params) => {
    const raw = base(key)
    const placeholders = [...raw.matchAll(/\{([a-zA-Z0-9_]+)\}/gu)].map(match => match[1])
    if (placeholders.length > 0 && (!params || placeholders.some(name => params[name] === undefined))) {
      return `[[conversations:${key}]]`
    }
    return raw.replace(/\{([a-zA-Z0-9_]+)\}/gu, (_, name) => String(params[name]))
  }
  const strictZh = makeStrictIcuTranslator(tZh)
  const strictEn = makeStrictIcuTranslator(tEn)
  assert.equal(formatShowMoreCardsLabel(strictZh, 10, 28), '显示更多（已显示 10 / 28）')
  assert.equal(formatShowMoreCardsLabel(strictEn, 10, 28), 'Show more (10 / 28)')
  assert.equal(formatEmptySearchInTagLabel(strictZh, '浏览器'), '在「浏览器」中未找到匹配项')
  assert.equal(formatEmptySearchInTagLabel(strictEn, 'Browser'), 'No matches in "Browser"')
})

test('ConversationPaneNewPage SSR caps large groups at 10 cards with per-group scroll container and load-more sentinel', () => {
  clearLaunchTargetCacheForTest()
  const linkedTasks = Array.from({ length: 28 }, (_, idx) => ({
    ref: { providerId: 'codex', remoteSessionId: `task-${idx + 1}` },
    title: `Channel Task #${idx + 1}`,
    model: { providerId: 'codex', modelId: 'gpt-5' },
    state: 'active',
  }))

  const html = renderToStaticMarkup(
    React.createElement(ConversationPaneNewPage, {
      t: tZh,
      active: true,
      providers: [
        {
          type: 'side-conversation',
          title: '侧边对话',
          icon: 'host:chat',
          group: 'builtin',
          order: 10,
          render: () => null,
        },
      ],
      linkedChannelTasks: linkedTasks,
      onOpenProvider: () => {},
      onOpenSideBrowse: () => {},
      onOpenLaunchTarget: () => {},
      onOpenLinkedTask: () => {},
    }),
  )

  assert.ok(html.includes(`data-card-grid-scroll="${LINKED_TASKS_GROUP_ID}"`))
  assert.ok(html.includes('data-visible-count="10"'))
  assert.ok(html.includes('data-total-count="28"'))
  assert.ok(html.includes(`data-lazy-sentinel="${LINKED_TASKS_GROUP_ID}"`))
  assert.ok(html.includes(`data-lazy-load-more="${LINKED_TASKS_GROUP_ID}"`))
  assert.ok(html.includes('显示更多（已显示 10 / 28）'))

  // Card 10 is rendered initially, Card 11 is deferred until lazy load
  assert.ok(html.includes('Channel Task #10'))
  assert.equal(html.includes('Channel Task #11'), false)

  // Small conversation group (2 cards) has no lazy sentinel
  assert.ok(html.includes('data-card-grid-scroll="group:conversation"'))
  assert.equal(html.includes('data-lazy-sentinel="group:conversation"'), false)
})

test('New Page category filter tag helpers: default all, toggle select/switch/deselect, auto-expand, and combined search', () => {
  const browserSection = buildProviderPluginSection({
    provider: { type: 'browser-cdp', title: '浏览器', icon: 'globe', render: () => null },
    providerGroups: [
      {
        id: 'local',
        title: '本机',
        items: [{ id: 'tab-1', paneType: 'browser-cdp', title: 'GitHub PR', params: {} }],
      },
    ],
    t: tZh,
    onOpenProvider: () => {},
    onOpenLaunchTarget: () => {},
    onNavigate: () => {},
  })
  const desktopSection = buildProviderPluginSection({
    provider: { type: 'desktop-cua', title: '桌面应用', icon: 'monitor', render: () => null },
    providerGroups: [
      {
        id: 'local',
        title: '本机',
        items: [{ id: 'win-1', paneType: 'desktop-cua', title: 'Figma', params: {} }],
      },
    ],
    t: tZh,
    onOpenProvider: () => {},
    onOpenLaunchTarget: () => {},
    onNavigate: () => {},
  })
  const customSection = buildProviderPluginSection({
    provider: { type: 'terminal-mux', title: '终端会话', icon: 'terminal', render: () => null },
    providerGroups: [],
    t: tZh,
    onOpenProvider: () => {},
    onOpenLaunchTarget: () => {},
    onNavigate: () => {},
  })
  const sections = [browserSection, desktopSection, customSection]

  // Default unselected -> all sections returned
  assert.equal(resolveSelectedNewPageSectionId(sections, null), null)
  assert.deepEqual(
    filterNewPageSectionsByCategory(sections, null).map(s => s.id),
    ['provider:browser-cdp', 'provider:desktop-cua', 'provider:terminal-mux'],
  )

  // Click unselected tag -> selects that tag
  const selectedDesktop = toggleNewPageCategoryFilter(null, 'provider:desktop-cua')
  assert.equal(selectedDesktop, 'provider:desktop-cua')
  assert.deepEqual(
    filterNewPageSectionsByCategory(sections, selectedDesktop).map(s => s.id),
    ['provider:desktop-cua'],
  )

  // Previously collapsed section auto-expands when selected by filter tag
  const collapsedMap = { 'provider:desktop-cua': true, 'provider:browser-cdp': true }
  assert.equal(
    isNewPageSectionCollapsed({
      sectionId: 'provider:desktop-cua',
      normalizedQuery: '',
      selectedSectionId: null,
      collapsedMap,
    }),
    true,
  )
  assert.equal(
    isNewPageSectionCollapsed({
      sectionId: 'provider:desktop-cua',
      normalizedQuery: '',
      selectedSectionId: 'provider:desktop-cua',
      collapsedMap,
    }),
    false,
  )

  // Click another tag -> switches directly
  const switchedToBrowser = toggleNewPageCategoryFilter(selectedDesktop, 'provider:browser-cdp')
  assert.equal(switchedToBrowser, 'provider:browser-cdp')

  // Combined search + active tag filter
  const noMatchInBrowser = filterNewPageSections(
    filterNewPageSectionsByCategory(sections, switchedToBrowser),
    'figma',
  )
  assert.equal(noMatchInBrowser.length, 0)
  const matchInBrowser = filterNewPageSections(
    filterNewPageSectionsByCategory(sections, switchedToBrowser),
    'github',
  )
  assert.equal(matchInBrowser.length, 1)
  assert.equal(matchInBrowser[0].id, 'provider:browser-cdp')

  // Click already-selected tag -> deselects back to null (show all)
  assert.equal(toggleNewPageCategoryFilter(switchedToBrowser, 'provider:browser-cdp'), null)

  // Disappeared selected section falls back safely to null
  assert.equal(resolveSelectedNewPageSectionId(sections, 'provider:removed'), null)

  // Localized empty-in-tag copy
  assert.equal(formatEmptySearchInTagLabel(tZh, '浏览器'), '在「浏览器」中未找到匹配项')
  assert.equal(formatEmptySearchInTagLabel(tEn, 'Browser'), 'No matches in "Browser"')
})

test('ConversationPaneNewPage SSR renders dynamic filter tags (no All pill) when >1 sections and hides bar when <=1', () => {
  clearLaunchTargetCacheForTest()

  // Multiple sections including a custom third-party plugin -> dynamic filter tag bar shown, zero "全部" pill
  const multiHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneNewPage, {
      t: tZh,
      active: true,
      providers: [
        { type: 'side-conversation', title: '侧边对话', icon: 'host:chat', order: 10, render: () => null },
        { type: 'browser-cdp', title: '浏览器', icon: 'globe', order: 20, render: () => null },
        { type: 'desktop-cua', title: '桌面应用', icon: 'monitor', order: 30, render: () => null },
        { type: 'mobile-adb', title: '安卓手机', icon: 'host:smartphone', order: 40, render: () => null },
        { type: 'custom-ide', title: '云端 IDE', icon: 'code', order: 50, render: () => null },
      ],
      onOpenProvider: () => {},
      onOpenSideBrowse: () => {},
      onOpenLaunchTarget: () => {},
    }),
  )
  assert.ok(multiHtml.includes('data-right-dock-filter-tags="true"'))
  assert.ok(multiHtml.includes(`data-filter-tag-id="${CONVERSATION_GROUP_ID}"`))
  assert.ok(multiHtml.includes('data-filter-tag-id="provider:browser-cdp"'))
  assert.ok(multiHtml.includes('data-filter-tag-id="provider:desktop-cua"'))
  assert.ok(multiHtml.includes('data-filter-tag-id="provider:mobile-adb"'))
  assert.ok(multiHtml.includes('data-filter-tag-id="provider:custom-ide"'))
  assert.ok(multiHtml.includes('>云端 IDE</button>'))
  assert.equal(multiHtml.includes('>全部</button>'), false, 'Filter tag bar must NOT include an All/全部 pill')
  assert.equal(multiHtml.includes('aria-pressed="true"'), false, 'Default state must have no tag selected')

  // Single section -> tag bar omitted
  const singleHtml = renderToStaticMarkup(
    React.createElement(ConversationPaneNewPage, {
      t: tZh,
      active: true,
      providers: [
        { type: 'side-conversation', title: '侧边对话', icon: 'host:chat', order: 10, render: () => null },
      ],
      onOpenProvider: () => {},
      onOpenSideBrowse: () => {},
      onOpenLaunchTarget: () => {},
    }),
  )
  assert.equal(
    singleHtml.includes('data-right-dock-filter-tags="true"'),
    false,
    'Filter tag bar must hide when <= 1 top-level section exists',
  )
})
