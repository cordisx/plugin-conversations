import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as viteBuild } from 'vite'

const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url))

export async function buildRightPaneDockHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
export const Button = ({ children, variant, presentation, className, ...rest }) => (
  <button
    type='button'
    className={['cx-shim-btn', variant ? 'cx-shim-btn-' + variant : '', presentation === 'icon' ? 'cx-shim-btn-icon' : '', className].filter(Boolean).join(' ')}
    {...rest}
  >
    {children}
  </button>
)
export const SearchField = ({ value, onChange, className, ...rest }) => (
  <input
    type='search'
    className={['cx-shim-search', className].filter(Boolean).join(' ')}
    value={value}
    onChange={e => onChange?.(e.target.value)}
    {...rest}
  />
)
export const MarkdownViewer = ({ source }) => <div className='cx-shim-md'>{source}</div>
export const LoadingState = ({ label }) => <div className='cx-shim-loading'>{label ?? 'Loading…'}</div>
export const StatusBadge = ({ children, ...rest }) => <span className='cx-shim-badge' {...rest}>{children}</span>
export const IconButton = ({ children, ...rest }) => <button type='button' className='cx-shim-btn cx-shim-btn-icon' {...rest}>{children}</button>
export const MarkdownEditor = React.forwardRef(({ value = '', onValueChange, onChange, embedded: _embedded, inlineReplacements: _ir, onInlineReplacementHover: _h, onInlineReplacementClick: _c, onInlineReplacementRemove: _r, ...rest }, ref) => (
  <textarea
    ref={ref}
    value={value}
    onChange={e => {
      onValueChange?.(e.target.value)
      onChange?.(e)
    }}
    {...rest}
  />
))
export const Icon = ({ name, className, ...rest }) => (
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
    {name === 'host:chat'
      ? (
        <svg viewBox='0 0 16 16' fill='none' aria-hidden='true'>
          <path d='M2.5 4.25C2.5 3.28 3.28 2.5 4.25 2.5H11.75C12.72 2.5 13.5 3.28 13.5 4.25V9.5C13.5 10.47 12.72 11.25 11.75 11.25H6.5L3.5 13.5V11.25H4.25C3.28 11.25 2.5 10.47 2.5 9.5V4.25Z' stroke='currentColor' strokeWidth='1.35' strokeLinejoin='round' />
        </svg>
      )
      : name === 'host:more'
      ? (
        <svg viewBox='0 0 16 16' fill='currentColor' aria-hidden='true'>
          <circle cx='4' cy='8' r='1.25' />
          <circle cx='8' cy='8' r='1.25' />
          <circle cx='12' cy='8' r='1.25' />
        </svg>
      )
      : (
        <svg viewBox='0 0 16 16' fill='none' aria-hidden='true'>
          <rect x='2.5' y='3' width='11' height='10' rx='2' stroke='currentColor' strokeWidth='1.35' />
        </svg>
      )}
  </span>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ChatHeader } from ${p('src/chat-header.tsx')}
import { ConversationPaneDock } from ${p('src/conversation-pane-dock.tsx')}
import { ConversationDockRuntimeContext } from ${p('src/conversation-pane-runtime-context.tsx')}
import {
  attachGlobalConversationPaneBridge,
  createConversationPaneRegistry,
  ensureDefaultConversationPaneProviders,
} from ${p('src/conversation-pane-contract.ts')}
import { applyReviewCommentToComposer } from ${p('src/conversation-pane-review.ts')}
import { notifyCreatedConversationHandoff } from ${p('src/conversation-pane-state.ts')}
import { useRightPaneDock } from ${p('src/use-right-pane-dock.ts')}
import { BUILTIN_CONVERSATION_PANE_PROVIDERS } from ${p('src/side-conversation-pane.tsx')}
import { addQuoteChip } from ${p('src/quote-attachment.ts')}
import { formatInlineQuoteToken, insertInlineQuoteTokens } from ${p('src/inline-quote-tokens.ts')}
import { createComposerFileIntakeQueue } from ${p('src/composer-file-queue.ts')}
import { messages } from ${p('src/locales.ts')}
import ${p('src/conversation.css')}
import ${p('src/chat-header.css')}
import ${p('src/message-interactions.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/composer.css')}
import ${p('src/composer-quote-chips.css')}
import ${p('src/conversation-pane-dock.css')}
import ${p('src/side-conversation-pane.css')}

const dict = messages(0)
const t = key => dict[key] ?? key

// Valid 1x1 PNG screenshot fixture for review comment tests
const DEMO_SCREENSHOT_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

const DEMO_SESSIONS = [
  {
    ref: { providerId: 'codex', remoteSessionId: 'conv-main' },
    title: '右侧多窗口工作区架构设计与交互评审',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    state: 'active',
  },
  {
    ref: { providerId: 'codex', remoteSessionId: 'conv-side-review' },
    title: '子代理：单色视觉与 8px 圆角规范核对',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    state: 'active',
  },
  {
    ref: { providerId: 'claude', remoteSessionId: 'conv-cdp-notes' },
    title: 'CDP 浏览器批注协议对齐记录',
    model: { providerId: 'claude', modelId: 'claude-sonnet-4' },
    state: 'active',
  },
]

const DEMO_PROJECTIONS = {
  'conv-main': {
    ref: { providerId: 'codex', remoteSessionId: 'conv-main' },
    title: '右侧多窗口工作区架构设计与交互评审',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    state: 'active',
    turns: [
      {
        id: 'm-t1',
        state: 'completed',
        items: [
          {
            id: 'm-u1',
            kind: 'user-message',
            text: '请实现可扩展的右侧多窗口工作区，支持侧边对话、CDP 浏览器、终端等外部插件，并打通批注引用回左侧输入框。',
          },
          {
            id: 'm-a1',
            kind: 'assistant-message',
            text: '已建立 cordisx.conversation-pane/v1 扩展契约、可拖拽分屏右侧停靠区，以及内置侧边对话与统一批注桥接。你可以直接在右侧打开标签页并对任意内容发起批注。',
          },
        ],
      },
    ],
  },
  'conv-side-review': {
    ref: { providerId: 'codex', remoteSessionId: 'conv-side-review' },
    title: '子代理：单色视觉与 8px 圆角规范核对',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    state: 'active',
    turns: [
      {
        id: 's-t1',
        state: 'completed',
        items: [
          { id: 's-u1', kind: 'user-message', text: '核对顶部标签栏与 ChatHeader 的基线对齐与单色 token 约束。' },
          { id: 's-tl1', kind: 'tool', text: 'stylelint src/conversation-pane-dock.css' },
          {
            id: 's-a1',
            kind: 'assistant-message',
            text: '已确认：右侧标签栏严格对齐 53px --cx-header-height，按钮统一 8px 圆角，无任何 #0052d9 蓝色泄漏。',
          },
        ],
      },
    ],
  },
  'conv-cdp-notes': {
    ref: { providerId: 'claude', remoteSessionId: 'conv-cdp-notes' },
    title: 'CDP 浏览器批注协议对齐记录',
    model: { providerId: 'claude', modelId: 'claude-sonnet-4' },
    state: 'active',
    turns: [
      {
        id: 'c-t1',
        state: 'completed',
        items: [
          { id: 'c-a1', kind: 'assistant-message', text: '已对齐 selector、domSnippet、computedStyles、bounds 与 screenshotDataUrl 字段。' },
        ],
      },
    ],
  },
}

const DEMO_PLATFORM = {
  status: () => ({
    hostId: 'demo-host',
    mode: 'read-write',
    supportedCapabilities: ['tasks.catalog.read', 'tasks.content.read', 'turns.submit'],
  }),
  tasks: {
    read: async ({ session }) => {
      const projection = DEMO_PROJECTIONS[session.remoteSessionId]
      if (!projection) return { ok: false, error: { code: 'task-not-found' } }
      return { ok: true, value: projection }
    },
  },
}

const registry = createConversationPaneRegistry()
ensureDefaultConversationPaneProviders(BUILTIN_CONVERSATION_PANE_PROVIDERS, registry)
attachGlobalConversationPaneBridge(registry)

function MockBrowserCdpPane({ ctx }) {
  const initialUrl = typeof ctx.pane.params?.url === 'string' && ctx.pane.params.url
    ? ctx.pane.params.url
    : 'https://localhost:3100/manager/settings'
  const initialMode = typeof ctx.pane.params?.mode === 'string' && ctx.pane.params.mode
    ? ctx.pane.params.mode
    : 'inspect'
  const [urlInput, setUrlInput] = useState(initialUrl)
  const [mode, setMode] = useState(initialMode)
  const [note, setNote] = useState('请把工具栏操作按钮统一为 8px 圆角并保持单色对比度')
  const [counter, setCounter] = useState(0)

  const commitNavigation = (nextUrl, nextMode = mode) => {
    setUrlInput(nextUrl)
    setMode(nextMode)
    ctx.updatePane({
      params: {
        url: nextUrl,
        mode: nextMode,
        profileId: ctx.pane.params?.profileId ?? 'work',
      },
    })
  }

  return (
    <div
      className='demo-browser-pane'
      data-demo-browser-pane='true'
      data-browser-url={urlInput}
      data-browser-mode={mode}
    >
      <div className='demo-browser-bar'>
        <input
          type='text'
          className='demo-browser-url'
          data-browser-url-input='true'
          value={urlInput}
          onChange={e => commitNavigation(e.target.value, mode)}
        />
        <button
          type='button'
          className='demo-browser-state-btn'
          data-browser-mode-toggle='true'
          onClick={() => commitNavigation(urlInput, mode === 'inspect' ? 'annotate' : 'inspect')}
        >
          {mode}
        </button>
        <span className='demo-browser-node'>MacBook-Pro · CDP</span>
      </div>
      <div className='demo-browser-canvas'>
        <div className='demo-browser-mock-card'>
          <div className='demo-browser-highlight'>
            <span className='demo-browser-selector-tag'>header .cx-toolbar-actions &gt; button.primary</span>
            <div className='demo-browser-mock-row'>
              <span>模型服务 · 默认模型偏好</span>
              <span className='demo-browser-mock-btn'>保存设置</span>
            </div>
          </div>
          <div className='demo-browser-comment-card'>
            <textarea
              className='demo-browser-comment-input'
              rows={2}
              value={note}
              onChange={e => setNote(e.target.value)}
            />
            <div className='demo-browser-comment-actions'>
              <button
                type='button'
                className='demo-browser-state-btn'
                data-browser-counter='true'
                onClick={() => setCounter(c => c + 1)}
              >
                保留状态计数: {counter}
              </button>
              <button
                type='button'
                className='demo-browser-submit-btn'
                data-browser-send-review='true'
                onClick={() =>
                  void ctx.submitReviewComment({
                    paneType: 'browser-cdp',
                    paneTitle: ctx.pane.title,
                    sourceUrl: urlInput,
                    targetNodeId: 'macbook-pro',
                    targetLabel: 'button.primary',
                    selector: 'header .cx-toolbar-actions > button.primary',
                    domSnippet: '<button class="primary">保存设置</button>',
                    computedStyles: { 'border-radius': '8px', height: '32px' },
                    bounds: { x: 420, y: 112, width: 88, height: 32 },
                    screenshotDataUrl: DEMO_SCREENSHOT_DATA_URL,
                    comment: note,
                    mode: 'draft',
                  })}
              >
                插入批注与截图到左侧
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

const searchParams = new URLSearchParams(window.location.search)
const delayBrowserMs = Number(searchParams.get('delayBrowserMs') || '0')
const omitBrowser = searchParams.get('omitBrowser') === '1'
const graceMsParam = searchParams.has('graceMs') ? Number(searchParams.get('graceMs')) : undefined
const initialConvParam = searchParams.get('conv')

const registerBrowserCdpNow = () =>
  globalThis.__CORDISX_CONVERSATION_PANE_REGISTRY_V1__.register({
    type: 'browser-cdp',
    title: 'CDP 浏览器',
    description: '通过 Chrome DevTools Protocol 实时查看页面并进行 DOM 批注。',
    icon: 'browser',
    group: 'browser',
    order: 20,
    keepAlive: true,
    supportsRemoteNode: true,
    supportsReviewComments: true,
    defaultParams: { url: 'https://localhost:3100/manager/settings', profileId: 'work', mode: 'inspect' },
    render: ctx => <MockBrowserCdpPane ctx={ctx} />,
  })

// Register mock third-party external plugins through the global runtime hook!
if (!omitBrowser) {
  if (delayBrowserMs > 0) {
    setTimeout(() => {
      registerBrowserCdpNow()
    }, delayBrowserMs)
  } else {
    registerBrowserCdpNow()
  }
}

globalThis.__CORDISX_CONVERSATION_PANE_REGISTRY_V1__.register({
  type: 'terminal',
  title: '终端控制台',
  description: '在对话旁查看实时构建日志并引用错误输出。',
  icon: 'terminal',
  group: 'workspace',
  order: 30,
  keepAlive: true,
  supportsRemoteNode: true,
  supportsReviewComments: true,
  render: ctx => (
    <div className='demo-term-pane' data-demo-term-pane='true'>
      <pre className='demo-term-log'>$ npm run check\n✓ stylelint src/**/*.css\n✓ tsc --noEmit\n✓ vite build</pre>
    </div>
  ),
})

function DemoApp() {
  const [activeConvKey, setActiveConvKey] = useState(
    initialConvParam === 'draft' ? null : (initialConvParam || 'codex:conv-main'),
  )
  const [draftText, setDraftText] = useState('')
  const draftRef = useRef('')
  draftRef.current = draftText
  const [quotes, setQuotes] = useState([])
  const quotesRef = useRef([])
  quotesRef.current = quotes
  const [files, setFiles] = useState([])
  const [feedback, setFeedback] = useState('')
  const [sentMessages, setSentMessages] = useState([])
  const splitContainerRef = useRef(null)

  const fileQueueRef = useRef(null)
  if (!fileQueueRef.current) {
    fileQueueRef.current = createComposerFileIntakeQueue({
      initialScopeKey: 'demo-main',
      onFilesChange: next => setFiles(next),
    })
  }

  const dock = useRightPaneDock({
    hostId: 'demo-host',
    activeConversationId: activeConvKey,
    narrow: false,
    registry,
    ...(typeof graceMsParam === 'number' && Number.isFinite(graceMsParam)
      ? { providerHydrationGraceMs: graceMsParam }
      : {}),
  })

  const activeSession = DEMO_SESSIONS.find(s => s.ref.providerId + ':' + s.ref.remoteSessionId === activeConvKey) ?? DEMO_SESSIONS[0]
  const activeProjection = DEMO_PROJECTIONS[activeSession.ref.remoteSessionId] ?? DEMO_PROJECTIONS['conv-main']

  const runtimeValue = useMemo(
    () => ({
      t,
      platform: DEMO_PLATFORM,
      hostId: 'demo-host',
      sessions: DEMO_SESSIONS,
      models: [],
      runtimeTargets: [],
      activeSessionRef: activeSession.ref,
      onOpenSessionInMain: ref => setActiveConvKey(ref.providerId + ':' + ref.remoteSessionId),
    }),
    [activeSession.ref],
  )

  const handleSubmitReviewComment = async payload => {
    await applyReviewCommentToComposer(payload, {
      getDraftText: () => draftRef.current,
      setDraftText: next => {
        draftRef.current = next
        setDraftText(next)
      },
      addQuote: quoteInput => {
        const res = addQuoteChip(quotesRef.current, {
          excerpt: quoteInput.excerpt,
          roleLabel: quoteInput.roleLabel ?? 'Pane',
          originSummary: quoteInput.originSummary,
        })
        if (!res.ok) return false
        quotesRef.current = res.quotes
        setQuotes(res.quotes)
        const token = formatInlineQuoteToken(res.chip.id)
        if (!draftRef.current.includes(token)) {
          const inserted = insertInlineQuoteTokens(
            draftRef.current,
            { start: draftRef.current.length, end: draftRef.current.length },
            [res.chip.id],
          )
          draftRef.current = inserted.text
          setDraftText(inserted.text)
        }
        return true
      },
      enqueueFiles: async incoming => {
        const res = await fileQueueRef.current.enqueue(incoming, { allowGeneratedName: true, allowImages: true })
        return { attached: !res.stale && res.rejected.length === 0 }
      },
      sendDirect: async text => {
        setSentMessages(prev => [...prev, text])
      },
      onDraftAdded: () => setFeedback(t('right.dock.review.added')),
      onSent: () => setFeedback(t('right.dock.review.sent')),
    })
  }

  window.__RIGHT_DOCK_DEMO__ = {
    switchConversation: key => setActiveConvKey(key),
    enterDraftMode: () => setActiveConvKey(null),
    submitDraftAsConversation: newConvKey => {
      notifyCreatedConversationHandoff('demo-host', newConvKey)
      setActiveConvKey(newConvKey)
    },
    registerBrowserCdpNow,
    getState: () => ({
      activeConvKey,
      dockOpen: dock.open,
      dockWidth: dock.widthPx,
      awaitingProviders: Boolean(dock.awaitingProviders),
      visiblePaneIds: dock.visiblePanes.map(p => p.paneId),
      visiblePanes: dock.visiblePanes.map(p => ({
        paneId: p.paneId,
        type: p.type,
        title: p.title,
        scope: p.scope,
        conversationId: p.conversationId ?? null,
        params: p.params,
      })),
      activePaneId: dock.activePaneId,
      draftText: draftRef.current,
      quoteCount: quotesRef.current.length,
      fileCount: fileQueueRef.current.getFiles().length,
      sentCount: sentMessages.length,
    }),
  }

  return (
    <div className='cx-conversations' data-embedded='true'>
      <div className='demo-shell'>
        <aside className='demo-sidebar'>
          <div className='demo-sidebar-head'>对话</div>
          <div className='demo-sidebar-list'>
            {DEMO_SESSIONS.map(item => {
              const itemKey = item.ref.providerId + ':' + item.ref.remoteSessionId
              const active = itemKey === activeConvKey
              return (
                <button
                  key={itemKey}
                  type='button'
                  className='demo-sidebar-item'
                  data-active={active ? 'true' : undefined}
                  data-conv-key={itemKey}
                  onClick={() => setActiveConvKey(itemKey)}
                >
                  <span className='demo-sidebar-title'>{item.title}</span>
                  <span className='demo-sidebar-meta'>{item.model.modelId}</span>
                </button>
              )
            })}
          </div>
        </aside>
        <main className='cx-chat-main'>
          <ConversationDockRuntimeContext.Provider value={runtimeValue}>
            <div ref={splitContainerRef} className='cx-chat-split-body' data-right-dock-open={dock.open ? 'true' : undefined}>
              <div className='cx-chat-split-primary'>
                <section className='cx-chat-pane'>
                  <ChatHeader
                    t={t}
                    platform={DEMO_PLATFORM}
                    target={activeSession.ref}
                    chat={activeProjection}
                    supportedCapabilities={['tasks.content.read', 'turns.submit']}
                    creationUnverified={false}
                    hasOutstanding={false}
                    busy={false}
                    feedback={feedback}
                    work={async fn => fn()}
                    read={async () => activeProjection}
                    live={() => true}
                    onFeedback={setFeedback}
                    onError={setFeedback}
                    rightDockOpen={dock.open}
                    rightDockHasTabs={dock.visiblePanes.length > 0}
                    onToggleRightDock={dock.toggleOpen}
                  />
                  <div className='cx-chat-log'>
                    <div className='cx-log-inner'>
                      {activeProjection.turns.map(turn => (
                        <div key={turn.id} className='cx-turn'>
                          {turn.items.map(item => (
                            <div key={item.id} className='cx-chat-message' data-role={item.kind}>
                              <div className='cx-message-meta'>
                                <span className='cx-message-role'>
                                  {item.kind === 'user-message' ? '用户' : '助手'}
                                </span>
                              </div>
                              <div className='cx-chat-bubble'>{item.text}</div>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className='cx-composer-dock'>
                    <div className='cx-composer-inner'>
                      <div className='cx-composer-box demo-composer-box'>
                        {files.length > 0 && (
                          <div className='demo-attached-files' data-demo-attached-files='true'>
                            {files.map(file => (
                              <span key={file.id} className='demo-file-chip' data-file-media={file.mediaType}>
                                📎 {file.name} ({file.byteLength} B)
                              </span>
                            ))}
                          </div>
                        )}
                        {quotes.length > 0 && (
                          <div className='demo-quote-chips' data-demo-quote-chips='true'>
                            {quotes.map(chip => (
                              <span key={chip.id} className='demo-quote-chip' data-quote-origin={chip.originSummary}>
                                ❝ {chip.roleLabel}: {chip.snippet}
                              </span>
                            ))}
                          </div>
                        )}
                        <textarea
                          className='cx-composer-textarea demo-composer-textarea'
                          data-demo-composer='true'
                          rows={3}
                          placeholder='输入消息，或在右侧窗口点击批注直接插入上下文…'
                          value={draftText}
                          onChange={e => setDraftText(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                </section>
              </div>
              <ConversationPaneDock
                t={t}
                controller={dock}
                activeConversationId={activeConvKey}
                narrow={false}
                splitContainerRef={splitContainerRef}
                onSubmitReviewComment={handleSubmitReviewComment}
              />
            </div>
          </ConversationDockRuntimeContext.Provider>
        </main>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<DemoApp />)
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
    `<!doctype html><html data-theme="light"><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
      :root {
        --cx-header-height: 53px;
        --cx-header-padding-block: 10px;
        --cx-header-control-size: 32px;
        --cx-column-inset: 14px;
        --cx-action-radius: 8px;
      }
      :root[data-theme="light"] {
        color-scheme: light;
        --cx-surface: #ffffff;
        --cx-surface-raised: #f7f7f8;
        --cx-border: rgba(17, 24, 39, 0.11);
        --cx-text: #111827;
        --cx-muted: #6b7280;
        --cx-hover: rgba(17, 24, 39, 0.06);
        --cx-pressed: rgba(17, 24, 39, 0.10);
        --cx-focus: #111827;
        --cx-primary: #111827;
        background: #ffffff;
        color: #111827;
      }
      :root[data-theme="dark"] {
        color-scheme: dark;
        --cx-surface: #121316;
        --cx-surface-raised: #1a1c20;
        --cx-border: rgba(243, 244, 246, 0.12);
        --cx-text: #f3f4f6;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(243, 244, 246, 0.08);
        --cx-pressed: rgba(243, 244, 246, 0.13);
        --cx-focus: #f3f4f6;
        --cx-primary: #f3f4f6;
        background: #121316;
        color: #f3f4f6;
      }
      body { background: var(--cx-surface); color: var(--cx-text); }
      .demo-shell { display: flex; width: 100%; height: 100%; min-width: 0; min-height: 0; }
      .demo-sidebar { width: 232px; flex: 0 0 232px; display: flex; flex-direction: column; border-inline-end: 1px solid var(--cx-border); background: var(--cx-surface-raised); }
      .demo-sidebar-head { height: var(--cx-header-height); box-sizing: border-box; display: flex; align-items: center; padding: 0 14px; font-size: 14px; font-weight: 700; border-bottom: 1px solid var(--cx-border); }
      .demo-sidebar-list { display: flex; flex-direction: column; gap: 4px; padding: 8px; }
      .demo-sidebar-item { appearance: none; display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border: 0; border-radius: 8px; background: transparent; color: var(--cx-text); text-align: start; font: inherit; cursor: pointer; }
      .demo-sidebar-item:hover, .demo-sidebar-item[data-active="true"] { background: var(--cx-hover); }
      .demo-sidebar-title { font-size: 12.5px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .demo-sidebar-meta { font-size: 11px; color: var(--cx-muted); }
      .cx-shim-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 5px 10px; border: 1px solid var(--cx-border); border-radius: 8px; background: transparent; color: var(--cx-text); font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; }
      .cx-shim-btn:hover { background: var(--cx-hover); }
      .cx-shim-btn-primary { background: var(--cx-primary); color: var(--cx-surface); border-color: var(--cx-primary); }
      .cx-shim-btn-ghost { border-color: transparent; }
      .cx-shim-btn-icon { width: 32px; height: 32px; padding: 0; }
      .cx-shim-search { box-sizing: border-box; height: 30px; padding: 0 10px; border: 1px solid var(--cx-border); border-radius: 8px; background: transparent; color: var(--cx-text); font: inherit; font-size: 12px; }
      .cx-menu-anchor { position: relative; display: inline-flex; }
      .cx-right-dock-popover, .cx-side-conv-picker-popover { position: absolute; top: calc(100% + 6px); right: 0; z-index: 30; border: 1px solid var(--cx-border); border-radius: 10px; background: var(--cx-surface); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.16); }
      .cx-side-conv-picker-popover { left: 0; right: auto; }
      .demo-composer-box { padding: 10px 12px; border: 1px solid var(--cx-border); border-radius: 12px; background: var(--cx-surface-raised); display: flex; flex-direction: column; gap: 8px; }
      .demo-composer-textarea { width: 100%; border: 0; background: transparent; color: var(--cx-text); font: inherit; font-size: 13px; resize: none; outline: none; }
      .demo-quote-chips, .demo-attached-files { display: flex; flex-wrap: wrap; gap: 6px; }
      .demo-quote-chip, .demo-file-chip { display: inline-flex; align-items: center; max-width: 100%; padding: 3px 8px; border-radius: 8px; border: 1px solid var(--cx-border); background: var(--cx-surface); font-size: 11.5px; color: var(--cx-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .demo-browser-pane { display: flex; flex-direction: column; flex: 1; min-height: 0; }
      .demo-browser-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--cx-border); font-size: 12px; }
      .demo-browser-url { padding: 4px 10px; border-radius: 8px; border: 1px solid var(--cx-border); background: var(--cx-surface-raised); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .demo-browser-node { font-size: 11px; color: var(--cx-muted); white-space: nowrap; }
      .demo-browser-canvas { flex: 1; padding: 14px; overflow: auto; display: flex; flex-direction: column; gap: 12px; }
      .demo-browser-mock-card { border: 1px solid var(--cx-border); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 12px; background: var(--cx-surface-raised); }
      .demo-browser-highlight { border: 1.5px dashed var(--cx-text); border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 8px; background: var(--cx-surface); }
      .demo-browser-selector-tag { align-self: flex-start; font-family: ui-monospace, monospace; font-size: 11px; padding: 2px 6px; border-radius: 6px; background: var(--cx-primary); color: var(--cx-surface); }
      .demo-browser-mock-row { display: flex; align-items: center; justify-content: space-between; font-size: 12.5px; }
      .demo-browser-mock-btn { padding: 4px 10px; border-radius: 8px; border: 1px solid var(--cx-border); font-size: 12px; font-weight: 600; }
      .demo-browser-comment-card { display: flex; flex-direction: column; gap: 8px; }
      .demo-browser-comment-input { width: 100%; box-sizing: border-box; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--cx-border); background: var(--cx-surface); color: var(--cx-text); font: inherit; font-size: 12.5px; resize: none; }
      .demo-browser-comment-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .demo-browser-state-btn, .demo-browser-submit-btn { appearance: none; padding: 6px 10px; border-radius: 8px; font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; }
      .demo-browser-state-btn { border: 1px solid var(--cx-border); background: transparent; color: var(--cx-text); }
      .demo-browser-submit-btn { border: 1px solid var(--cx-primary); background: var(--cx-primary); color: var(--cx-surface); }
      .demo-term-pane { padding: 12px; flex: 1; }
      .demo-term-log { margin: 0; padding: 12px; border-radius: 8px; border: 1px solid var(--cx-border); background: var(--cx-surface-raised); font-family: ui-monospace, monospace; font-size: 12px; line-height: 1.6; }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )

  return outDir
}
