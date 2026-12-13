import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as viteBuild } from 'vite'

const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url))

export async function buildComposerTopBarHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
export const Button = ({ children, ...rest }) => <button type='button' {...rest}>{children}</button>
export const SearchField = ({ value, onChange, ...rest }) => (
  <input type='search' value={value} onChange={e => onChange?.(e.target.value)} {...rest} />
)
export const Icon = ({ name, className, ...rest }) => (
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
    <svg viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2.5' y='3' width='11' height='10' rx='2' stroke='currentColor' strokeWidth='1.3' />
    </svg>
  </span>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ComposerTopStatusBar } from ${p('src/composer-top-status-bar.tsx')}
import { ComposerStatusDock } from ${p('src/composer-status-dock.tsx')}
import { createComposerStatusBarRegistry } from ${p('src/composer-status-bar.ts')}
import { BUILTIN_COMPOSER_STATUS_ITEMS } from ${p('src/composer-status-builtins.tsx')}
import {
  ComposerSubcard,
  renderRuntimeDetailCard,
  renderWorkspaceDetailCard,
} from ${p('src/composer-subcard.tsx')}
import { OverviewWorkspaceLayout } from ${p('src/overview-workspace-layout.tsx')}
import { ListToolbar } from ${p('src/list-toolbar.tsx')}
import { RuntimeGlyph } from ${p('src/brand-icons.tsx')}
import { messages } from ${p('src/locales.ts')}
import ${p('src/conversation.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/list-toolbar.css')}
import ${p('src/workspace-layout.css')}
import ${p('src/composer.css')}
import ${p('src/composer-workspace-badge.css')}
import ${p('src/composer-top-status-bar.css')}
import ${p('src/composer-status-popover.css')}

const dict = messages(0)
const t = key => dict[key] ?? key

const registry = createComposerStatusBarRegistry({ initialItems: BUILTIN_COMPOSER_STATUS_ITEMS })

const NOW_MS = Date.now()
const DEMO_CHAT = {
  ref: { providerId: 'codex', remoteSessionId: 'sess-topbar-e2e' },
  title: '顶部状态栏交互与对称性验证',
  model: { providerId: 'codex', modelId: 'gpt-5.4' },
  cwd: '/Volumes/SSD002-Dev/projects/cordisxmono',
  state: 'active',
  turns: [
    {
      id: 'turn-1',
      state: 'completed',
      durationMs: 8400,
      completedAt: new Date(NOW_MS - 48_000).toISOString(),
      usage: { inputTokens: 6200, outputTokens: 320, cachedInputTokens: 2400, contextWindow: 200000 },
      items: [
        { id: 'u1', kind: 'user-message', text: 'Inspect composer layout geometry' },
        { id: 'r1', kind: 'reasoning', durationMs: 2200, text: 'Checking stack geometry' },
        { id: 'tl1', kind: 'tool', durationMs: 3100, text: 'grep -n cx-composer-subcard src/composer.css' },
        { id: 'a1', kind: 'assistant-message', text: 'Found exact geometry tokens on .cx-composer-stack.' },
      ],
    },
    {
      id: 'turn-2',
      state: 'completed',
      durationMs: 11600,
      completedAt: new Date(NOW_MS - 26_000).toISOString(),
      usage: { inputTokens: 11800, outputTokens: 540, cachedInputTokens: 6400, contextWindow: 200000 },
      items: [
        { id: 'u2', kind: 'user-message', text: 'Implement top composer status bar' },
        { id: 'r2', kind: 'reasoning', durationMs: 3000, text: 'Designing 4-zone layout' },
        { id: 'tl2', kind: 'tool', durationMs: 4200, text: 'npm run typecheck' },
        { id: 'a2', kind: 'assistant-message', text: 'Implemented customizable top status bar with DnD and context menu.' },
      ],
    },
    {
      id: 'turn-3',
      state: 'completed',
      durationMs: 14200,
      completedAt: new Date(NOW_MS - 8_000).toISOString(),
      usage: { inputTokens: 24000, outputTokens: 642, cachedInputTokens: 12800, contextWindow: 200000 },
      items: [
        { id: 'u3', kind: 'user-message', text: 'Verify dark and light theme parity' },
        { id: 'r3', kind: 'reasoning', durationMs: 3800, text: 'Checking theme tokens and popover positioning' },
        { id: 'a3', kind: 'assistant-message', text: 'Verified 2x Retina screenshots in both themes.' },
      ],
    },
  ],
}

function CustomCachePluginWidget({ metrics, theme, locale }) {
  return (
    <span
      className='cx-top-status-metric'
      data-custom-plugin-widget='cache'
      data-widget-theme={theme}
      data-widget-locale={locale}
    >
      <svg className='cx-top-status-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <circle cx='8' cy='8' r='5.25' stroke='currentColor' strokeWidth='1.35' />
        <path d='M5.5 8.1L7.3 9.9L10.75 6.25' stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' strokeLinejoin='round' />
      </svg>
      <span className='cx-top-status-value'>
        Cache 88% · {metrics.turnCount}T
      </span>
    </span>
  )
}

function CrashingPluginWidget() {
  throw new Error('simulated plugin status bar widget crash')
}

let customDisposer = null
let crashDisposer = null
let manyDisposers = []

window.__registerCustomPlugin = () => {
  if (customDisposer) return
  customDisposer = registry.register({
    id: 'plugin:cache-hit',
    label: locale => (locale === 'zh-CN' ? '缓存命中率' : 'Cache hit'),
    defaultZone: 'right',
    defaultOrder: 30,
    render: CustomCachePluginWidget,
  })
}
window.__unregisterCustomPlugin = () => {
  customDisposer?.()
  customDisposer = null
}
window.__registerManyPlugins = (count = 14) => {
  if (manyDisposers.length > 0) return
  for (let i = 1; i <= count; i++) {
    const idx = i
    manyDisposers.push(
      registry.register({
        id: \`plugin:extra-\${idx}\`,
        label: locale => (locale === 'zh-CN' ? \`扩展指标 #\${idx}\` : \`Extra metric #\${idx}\`),
        defaultZone: idx % 2 === 0 ? 'right' : 'left',
        defaultOrder: 50 + idx,
        render: () => <span className='cx-top-status-value'>M{idx}</span>,
      }),
    )
  }
}
window.__unregisterManyPlugins = () => {
  for (const d of manyDisposers) d()
  manyDisposers = []
}
window.__registerCrashingPlugin = () => {
  if (crashDisposer) return
  crashDisposer = registry.register({
    id: 'plugin:broken-widget',
    label: 'Broken Widget',
    defaultZone: 'left',
    defaultOrder: 40,
    render: CrashingPluginWidget,
  })
}
window.__unregisterCrashingPlugin = () => {
  crashDisposer?.()
  crashDisposer = null
}

const ACP_NO_TIMING_CHAT = {
  ref: { providerId: 'agy-native', remoteSessionId: 'cx-acp-notime' },
  title: 'ACP 无耗时元数据会话',
  model: { providerId: 'agy-native', modelId: 'gemini-4' },
  state: 'idle',
  turns: [
    {
      id: 't1',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'Inspect status bar' },
        { id: 'a1', kind: 'assistant-message', text: 'Status bar hides empty rate and duration pills without dashes.' },
      ],
    },
  ],
}

const EMPTY_CHAT = {
  ref: { providerId: 'codex', remoteSessionId: 'sess-empty' },
  title: 'Brand new empty chat',
  state: 'idle',
  turns: [],
}

function App() {
  const [draft, setDraft] = useState('')
  const [chatMode, setChatMode] = useState('measured')
  const [listCollapsed, setListCollapsed] = useState(false)
  const [groupMode, setGroupMode] = useState('custom')
  const [searchOpen, setSearchOpen] = useState(false)
  const [filterText, setFilterText] = useState('')
  const [archivedOpen, setArchivedOpen] = useState(false)
  window.__setChatMode = mode => setChatMode(mode)
  window.__getGroupMode = () => groupMode
  const activeChat = chatMode === 'acp-no-timing' ? ACP_NO_TIMING_CHAT : chatMode === 'empty' ? EMPTY_CHAT : DEMO_CHAT

  const middlePane = (
    <aside className='cx-chat-list' aria-label='会话列表' style={{ overflow: 'hidden' }}>
      <ListToolbar
        t={t}
        groupMode={groupMode}
        onGroupModeChange={setGroupMode}
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
        filter={filterText}
        onFilterChange={setFilterText}
        onSearchSubmit={() => {}}
        archivedCount={2}
        archivedOpen={archivedOpen}
        onArchivedOpenChange={setArchivedOpen}
        canTaskControl
        showInlineCollapse
        onCollapseList={() => setListCollapsed(true)}
        onExpandAllSections={() => {}}
        onCollapseAllSections={() => {}}
        onOpenDisplayRules={() => {}}
        onRefreshList={() => {}}
      />
      <div className='cx-sidebar-sample-item' style={{ padding: '10px 12px', fontSize: '13px', lineHeight: 1.4 }}>
        顶部状态栏交互与动画验证会话标题文本
      </div>
    </aside>
  )

  const mainPane = (
    <div
      className='cx-chat-main'
      style={{ position: 'relative', zIndex: 10, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}
    >
      <div style={{ padding: '10px 16px' }}>
        {listCollapsed && (
          <button
            type='button'
            aria-label='展开会话列表'
            aria-expanded={false}
            onClick={() => setListCollapsed(false)}
          >
            →
          </button>
        )}
      </div>
      <div className='cx-composer-dock'>
        <div className='cx-composer-inner'>
          <ComposerStatusDock
            t={t}
            session={activeChat.ref}
            chat={activeChat}
            registry={registry}
            localItems={[
              {
                id: 'workspace',
                label: () => t('composer.status.item.workspace'),
                defaultZone: 'bottom-left',
                defaultOrder: 10,
                interactive: true,
                render: () => (
                  <button
                    type='button'
                    className='cx-workspace-badge cx-workspace-badge-copyable'
                    data-workspace-click-target='true'
                    onClick={() => {
                      window.__workspaceClicks = (window.__workspaceClicks || 0) + 1
                    }}
                  >
                    <span className='cx-workspace-badge-icon'>
                      <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
                        <path d='M2.25 4.25A1.25 1.25 0 0 1 3.5 3h3l1.35 1.5h4.65a1.25 1.25 0 0 1 1.25 1.25v6a1.25 1.25 0 0 1-1.25 1.25h-9A1.25 1.25 0 0 1 2.25 11.75v-7.5Z' stroke='currentColor' strokeWidth='1.3' />
                      </svg>
                    </span>
                    <span className='cx-workspace-badge-label'>cordisxmono</span>
                  </button>
                ),
                renderDetail: () =>
                  renderWorkspaceDetailCard({
                    t,
                    explicitKind: 'local',
                    explicitPath: '/Volumes/SSD002-Dev/projects/cordisxmono',
                  }),
              },
              {
                id: 'runtime',
                label: () => t('composer.status.item.runtime'),
                defaultZone: 'bottom-right',
                defaultOrder: 10,
                interactive: true,
                render: () => (
                  <button type='button' className='cx-subcard-runtime-btn' aria-label='Runtime: Codex'>
                    <RuntimeGlyph runtimeId='codex' size={16} />
                  </button>
                ),
                renderDetail: () =>
                  renderRuntimeDetailCard({
                    t,
                    runtimeId: 'codex',
                    runtimeLabel: 'Codex',
                    providerLabel: 'OpenAI',
                    modelId: 'gpt-5.4',
                    hasRuntimeCatalog: true,
                  }),
              },
            ]}
          >
            <div className='cx-composer-stack'>
              <ComposerTopStatusBar
                t={t}
                session={activeChat.ref}
                chat={activeChat}
                registry={registry}
              />
              <div className='cx-composer-box'>
                <textarea
                  className='cx-composer-textarea'
                  aria-label='Message'
                  placeholder='输入消息，Enter 发送，Shift + Enter 换行...'
                  value={draft}
                  onChange={e => setDraft(e.target.value)}
                />
                <div className='cx-composer-bar'>
                  <div className='cx-composer-left'>
                    <button type='button' className='cx-composer-plus' aria-label='Add'>+</button>
                    <button type='button' className='cx-model-trigger'>gpt-5.4</button>
                  </div>
                  <div className='cx-composer-actions'>
                    <div className='cx-composer-primary-group'>
                      <button
                        type='button'
                        className='cx-composer-send'
                        aria-label='Send'
                        style={{
                          border: 0,
                          background: 'var(--cx-primary)',
                          color: '#fff',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        ↑
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              <ComposerSubcard t={t} />
            </div>
          </ComposerStatusDock>
        </div>
      </div>
    </div>
  )

  return (
    <OverviewWorkspaceLayout
      t={t}
      embedded
      narrow={false}
      showingDetail
      listCollapsed={listCollapsed}
      useHostColumns={false}
      notices={null}
      middlePane={middlePane}
      mainPane={mainPane}
      onReturnToList={() => {}}
      onShowDetailMobile={() => {}}
      onNarrowModeChange={() => {}}
      onMiddleCollapsedChange={setListCollapsed}
    />
  )
}

createRoot(document.getElementById('root')).render(<App />)
window.__composerTopBarReady = true
`
  await writeFile(entryPath, harnessSource, 'utf8')

  await viteBuild({
    root: workDir,
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: {
      alias: {
        'cordisx/react': 'react',
        'cordisx/ui': uiShimPath,
        react: path.join(PROJECT_ROOT, 'node_modules/react'),
        'react-dom': path.join(PROJECT_ROOT, 'node_modules/react-dom'),
      },
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      cssCodeSplit: false,
      lib: {
        entry: entryPath,
        formats: ['es'],
        fileName: () => 'bundle.js',
        cssFileName: 'style',
      },
    },
  })

  await writeFile(
    path.join(outDir, 'index.html'),
    `<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
      :root[data-theme="dark"] {
        color-scheme: dark;
        --cx-surface: #111318;
        --cx-surface-raised: #1a1e26;
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-shadow: rgba(0, 0, 0, 0.45);
        --cx-text: #f3f4f6;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(255, 255, 255, 0.08);
        --cx-focus: #60a5fa;
        --cx-primary: #3b82f6;
        --cx-warning: #fbbf24;
        background: #111318;
        color: #f3f4f6;
      }
      :root[data-theme="light"] {
        color-scheme: light;
        --cx-surface: #ffffff;
        --cx-surface-raised: #f8fafc;
        --cx-border: rgba(15, 23, 42, 0.12);
        --cx-shadow: rgba(15, 23, 42, 0.16);
        --cx-text: #0f172a;
        --cx-muted: #64748b;
        --cx-hover: rgba(15, 23, 42, 0.06);
        --cx-focus: #2563eb;
        --cx-primary: #2563eb;
        --cx-warning: #d97706;
        background: #ffffff;
        color: #0f172a;
      }
      body { background: var(--cx-surface); color: var(--cx-text); }
      .cx-composer-plus { border: 0; background: transparent; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; font-size: 16px; }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )

  return outDir
}
