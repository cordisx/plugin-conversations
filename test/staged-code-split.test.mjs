import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const StatusBadge = el('span')
export const BrandIcon = el('span')
export const EmptyState = ({ title, action }) => React.createElement('div', { className: 'cx-empty-state' }, title, action)
export const SearchableMenu = el('div')
export const ReasoningSlider = el('div')
export const SessionExecutionPolicyControl = el('div')
export const WorkspaceColumns = undefined
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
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
const { messages } = await import('../src/locales.ts')
const { OverviewPage } = await import('../src/overview-page.tsx')
const { writeCachedCatalogSnapshot } = await import('../src/session-cache.ts')

const zhDict = messages(0)
const tZh = key => zhDict[key] ?? key

test('dist/runtime/artifact.json enforces L0/L1/L2 staged code-splitting budgets and zero duplicate CSS', async () => {
  const raw = await readFile(new URL('../dist/runtime/artifact.json', import.meta.url), 'utf8')
  const artifact = JSON.parse(raw)
  const files = artifact.files
  assert.ok(Array.isArray(files) && files.length > 0, 'artifact.json must list built files')

  const findChunk = prefix =>
    files.find(f => f.kind === 'module' && f.path.startsWith(`./chunks/${prefix}-`) && f.path.endsWith('.js'))
  const findStyle = prefix =>
    files.find(f => f.kind === 'stylesheet' && f.path.startsWith(`./assets/${prefix}-`) && f.path.endsWith('.css'))

  const overviewJs = findChunk('overview-page')
  const overviewCss = findStyle('overview-page')
  const chatPaneJs = findChunk('chat-pane')
  const guestChatPaneJs = findChunk('guest-chat-pane')
  const createPaneJs = findChunk('overview-create-pane')
  const tracePanelJs = findChunk('trace-analytics-panel')
  const tracePanelCss = findStyle('trace-analytics-panel')
  const settingsJs = findChunk('conversations-settings-page')
  const settingsCss = findStyle('conversations-settings-page')

  assert.ok(overviewJs, 'overview-page JS chunk must exist')
  assert.ok(overviewCss, 'overview-page CSS asset must exist')
  assert.ok(chatPaneJs, 'chat-pane L1 lazy JS chunk must exist')
  assert.ok(guestChatPaneJs, 'guest-chat-pane L1 lazy JS chunk must exist')
  assert.ok(createPaneJs, 'overview-create-pane L1 lazy JS chunk must exist')
  assert.ok(tracePanelJs, 'trace-analytics-panel L2 lazy JS chunk must exist')
  assert.ok(tracePanelCss, 'trace-analytics-panel L2 lazy CSS asset must exist')
  assert.ok(settingsJs, 'conversations-settings-page lazy JS chunk must exist')
  assert.ok(settingsCss, 'conversations-settings-page lazy CSS asset must exist')

  // Stage L0 size budgets: overview-page JS < 220 KB (was 1.07 MB), CSS < 80 KB (was 301 KB).
  assert.ok(
    overviewJs.byteLength < 220_000,
    `overview-page JS must stay < 220 KB, got ${overviewJs.byteLength} bytes`,
  )
  assert.ok(
    overviewCss.byteLength < 80_000,
    `overview-page CSS must stay < 80 KB, got ${overviewCss.byteLength} bytes`,
  )

  // No duplicate CSS entries in initialStyles or per-chunk styles arrays.
  assert.equal(
    new Set(artifact.initialStyles).size,
    artifact.initialStyles.length,
    'initialStyles must not contain duplicate stylesheets',
  )
  for (const file of files) {
    if (Array.isArray(file.styles)) {
      assert.equal(
        new Set(file.styles).size,
        file.styles.length,
        `${file.path} styles must not contain duplicate entries`,
      )
    }
  }
  assert.equal(
    artifact.initialStyles.includes(overviewCss.path),
    false,
    'overview-page CSS must not be duplicated in initialStyles',
  )

  // Stage L0 must dynamically import L1 panes and never statically import L1/L2/Settings chunks.
  for (const lazyTarget of [chatPaneJs.path, guestChatPaneJs.path, createPaneJs.path]) {
    assert.equal(
      overviewJs.imports.includes(lazyTarget),
      false,
      `overview-page must not statically import ${lazyTarget}`,
    )
    assert.equal(
      overviewJs.dynamicImports.includes(lazyTarget),
      true,
      `overview-page must dynamically import ${lazyTarget}`,
    )
  }

  // Stage L2 TraceAnalyticsPanel must never be statically imported by overview-page or chat-pane.
  const fileByPath = new Map(files.map(f => [f.path, f]))
  const collectStaticReachable = startPath => {
    const visited = new Set()
    const stack = [startPath]
    while (stack.length > 0) {
      const cur = stack.pop()
      if (!cur || visited.has(cur)) continue
      visited.add(cur)
      const entry = fileByPath.get(cur)
      for (const dep of entry?.imports ?? []) stack.push(dep)
    }
    return visited
  }

  const l0StaticGraph = collectStaticReachable(overviewJs.path)
  assert.equal(l0StaticGraph.has(chatPaneJs.path), false, 'L0 static graph must not include chat-pane')
  assert.equal(l0StaticGraph.has(createPaneJs.path), false, 'L0 static graph must not include overview-create-pane')
  assert.equal(l0StaticGraph.has(tracePanelJs.path), false, 'L0 static graph must not include trace-analytics-panel')
  assert.equal(l0StaticGraph.has(settingsJs.path), false, 'L0 static graph must not include settings page')

  const l1ChatStaticGraph = collectStaticReachable(chatPaneJs.path)
  assert.equal(
    l1ChatStaticGraph.has(tracePanelJs.path),
    false,
    'L1 chat-pane static graph must not include L2 trace-analytics-panel',
  )
  assert.equal(
    l1ChatStaticGraph.has(settingsJs.path),
    false,
    'L1 chat-pane static graph must not include settings page',
  )

  // Guest read-only direct entry: module.js dynamically imports guest-chat-pane directly,
  // and guest-chat-pane's static graph never pulls overview-page JS/CSS, ConversationList,
  // draft-files-client, chat-pane, overview-create-pane, or trace-analytics-panel.
  const entryModule = fileByPath.get('./module.js')
  assert.ok(entryModule, './module.js entry must exist')
  assert.equal(
    entryModule.dynamicImports.includes(guestChatPaneJs.path),
    true,
    'module.js must dynamically import guest-chat-pane directly for guest read-only entry',
  )
  const guestStaticGraph = collectStaticReachable(guestChatPaneJs.path)
  assert.equal(
    guestStaticGraph.has(overviewJs.path),
    false,
    'guest-chat-pane static graph must not pull overview-page JS',
  )
  assert.equal(
    guestStaticGraph.has(chatPaneJs.path),
    false,
    'guest-chat-pane static graph must not pull owner chat-pane JS',
  )
  assert.equal(
    guestStaticGraph.has(createPaneJs.path),
    false,
    'guest-chat-pane static graph must not pull overview-create-pane JS',
  )
  assert.equal(
    guestStaticGraph.has(tracePanelJs.path),
    false,
    'guest-chat-pane static graph must not pull L2 trace-analytics-panel JS',
  )
  const draftFilesChunk = findChunk('draft-files-client')
  if (draftFilesChunk) {
    assert.equal(
      guestStaticGraph.has(draftFilesChunk.path),
      false,
      'guest-chat-pane static graph must not pull owner draft-files-client JS',
    )
  }
  const guestStaticStyles = new Set()
  for (const dep of guestStaticGraph) {
    for (const style of fileByPath.get(dep)?.styles ?? []) guestStaticStyles.add(style)
  }
  assert.equal(
    guestStaticStyles.has(overviewCss.path),
    false,
    'guest-chat-pane static graph must not pull overview-page owner sidebar CSS',
  )
})

test('Stage L0 OverviewPage renders SWR cached sidebar sessions at Frame 0 before tasks.list resolves', () => {
  const prevStorage = globalThis.localStorage
  const store = new Map()
  globalThis.localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  }

  try {
    const hostId = 'swr-frame0-host'
    writeCachedCatalogSnapshot(hostId, {
      sessions: [
        {
          contract: 'cordisx.platform-session/v1',
          schemaVersion: 1,
          ref: { providerId: 'openai', remoteSessionId: 'sess-cached-1' },
          hostId,
          model: { providerId: 'openai', modelId: 'gpt-5.4' },
          cwd: '/workspace/cordisx',
          title: 'Frame-0 Instant Cached Session',
          state: 'active',
          createdAt: '2026-12-14T05:00:00.000Z',
          updatedAt: '2026-12-14T05:00:00.000Z',
        },
      ],
      catalogLoaded: true,
    })

    // Never-resolving tasks.list proves Frame-0 render does not block on RPCs.
    const neverResolvingPlatform = {
      status: () => ({
        mode: 'ready',
        hostId,
        supportedCapabilities: ['models.read', 'tasks.catalog.read', 'tasks.content.read'],
      }),
      models: { list: () => new Promise(() => {}) },
      tasks: {
        list: () => new Promise(() => {}),
        read: () => new Promise(() => {}),
      },
      turns: {},
    }
    const fakeDocuments = {
      load: () => new Promise(() => {}),
      save: () => new Promise(() => {}),
    }

    const html = renderToStaticMarkup(
      React.createElement(OverviewPage, {
        t: tZh,
        platform: neverResolvingPlatform,
        documents: fakeDocuments,
        embedded: true,
      }),
    )

    assert.match(html, /Frame-0 Instant Cached Session/)
    assert.doesNotMatch(html, /cx-list-skeleton/)
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prevStorage
  }
})
