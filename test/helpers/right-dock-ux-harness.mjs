import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as viteBuild } from 'vite'

const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url))

export async function buildRightDockUxHarness(workDir) {
  const entryPath = path.join(workDir, 'ux-harness.tsx')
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
      : name === 'host:copy'
      ? (
        <svg viewBox='0 0 16 16' fill='none' aria-hidden='true'>
          <rect x='5' y='5' width='8' height='8.5' rx='1.5' stroke='currentColor' strokeWidth='1.3' />
          <path d='M3.5 10.5V3.75C3.5 3.06 4.06 2.5 4.75 2.5H10.5' stroke='currentColor' strokeWidth='1.3' strokeLinecap='round' />
        </svg>
      )
      : name === 'host:open'
      ? (
        <svg viewBox='0 0 16 16' fill='none' aria-hidden='true'>
          <path d='M6.5 3.5H12.5V9.5M12.25 3.75L5.25 10.75' stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' strokeLinejoin='round' />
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
import React, { useCallback, useMemo, useRef, useState } from 'react'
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
import { MessageActionBar } from ${p('src/message-action-bar.tsx')}
import { buildSideConversationInheritedContext } from ${p('src/side-conversation-context.ts')}
import { BUILTIN_CONVERSATION_PANE_PROVIDERS, SIDE_CONVERSATION_PANE_TYPE } from ${p('src/side-conversation-pane.tsx')}
import { useRightPaneDock } from ${p('src/use-right-pane-dock.ts')}
import { addQuoteChip } from ${p('src/quote-attachment.ts')}
import { formatInlineQuoteToken, insertInlineQuoteTokens } from ${p('src/inline-quote-tokens.ts')}
import { messages } from ${p('src/locales.ts')}
import ${p('src/conversation.css')}
import ${p('src/chat-header.css')}
import ${p('src/message-interactions.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/composer.css')}
import ${p('src/composer-quote-chips.css')}
import ${p('src/conversation-pane-dock.css')}
import ${p('src/conversation-pane-tab-bar.css')}
import ${p('src/side-conversation-pane.css')}

const dict = messages(0)
const t = key => dict[key] ?? key

const DEMO_MODELS = [
  { hostId: 'ux-host', ref: { providerId: 'codex', modelId: 'gpt-5.4' } },
  { hostId: 'ux-host', ref: { providerId: 'claude', modelId: 'claude-sonnet-4' } },
]

const INITIAL_SESSIONS = [
  {
    ref: { providerId: 'codex', remoteSessionId: 'conv-main' },
    title: '多窗口工作区交互优化与侧边对话继承',
    cwd: '/workspace/cordisx-app',
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    state: 'active',
  },
  {
    ref: { providerId: 'claude', remoteSessionId: 'conv-sub-design' },
    title: '子代理：单色视觉与 960px 窄屏抽屉核对',
    cwd: '/workspace/cordisx-app',
    model: { providerId: 'claude', modelId: 'claude-sonnet-4' },
    state: 'active',
  },
]

const INITIAL_PROJECTIONS = {
  'conv-main': {
    ref: { providerId: 'codex', remoteSessionId: 'conv-main' },
    title: '多窗口工作区交互优化与侧边对话继承',
    cwd: '/workspace/cordisx-app',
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
            text: '请优化右侧多窗口工作区：让侧边对话自动继承当前上下文，并妥善处理 16+ 标签页溢出与窄屏适配。',
          },
          {
            id: 'm-a1',
            kind: 'assistant-message',
            text: '已完成方案设计：1）侧边对话自动继承左侧工作区、模型与近期上下文，内置独立输入框；2）标签栏支持渐隐滚动、全部标签页搜索下拉与右键菜单；3）窄屏 (<960px) 自动切换为滑出抽屉。',
          },
        ],
      },
    ],
  },
  'conv-sub-design': {
    ref: { providerId: 'claude', remoteSessionId: 'conv-sub-design' },
    title: '子代理：单色视觉与 960px 窄屏抽屉核对',
    cwd: '/workspace/cordisx-app',
    model: { providerId: 'claude', modelId: 'claude-sonnet-4' },
    state: 'active',
    turns: [
      {
        id: 's-t1',
        state: 'completed',
        items: [
          { id: 's-a1', kind: 'assistant-message', text: '已确认所有控件使用 --cx-action-radius: 8px 与 Host 单色 token。' },
        ],
      },
    ],
  },
}

const registry = createConversationPaneRegistry()
ensureDefaultConversationPaneProviders(BUILTIN_CONVERSATION_PANE_PROVIDERS, registry)
attachGlobalConversationPaneBridge(registry)

const registerSamplePlugin = (type, title, desc, icon, group, order) =>
  globalThis.__CORDISX_CONVERSATION_PANE_REGISTRY_V1__.register({
    type,
    title,
    description: desc,
    icon,
    group,
    order,
    keepAlive: true,
    supportsRemoteNode: group === 'browser' || group === 'device',
    supportsReviewComments: true,
    render: ctx => (
      <div className='demo-plugin-pane' data-demo-plugin-type={type}>
        <div className='demo-plugin-header'>
          <strong>{ctx.pane.title}</strong>
          <span className='demo-plugin-meta'>
            {ctx.pane.targetNodeId ? ctx.pane.targetNodeId + ' · ' : ''}{type}
          </span>
        </div>
        <div className='demo-plugin-body'>
          <p className='demo-plugin-desc'>{desc}</p>
          <pre className='demo-plugin-params'>{JSON.stringify(ctx.pane.params, null, 2)}</pre>
        </div>
      </div>
    ),
  })

registerSamplePlugin('browser-cdp', 'CDP 浏览器', '通过 Chrome DevTools Protocol 实时查看页面并进行 DOM 批注。', 'browser', 'browser', 20)
registerSamplePlugin('desktop-cua', '桌面应用', '查看与批注本地或远端 Mac 桌面窗口。', 'desktop', 'device', 25)
registerSamplePlugin('mobile-adb', '安卓手机', '通过 ADB 连接并查看 Android 设备界面。', 'mobile', 'device', 30)
registerSamplePlugin('terminal', '终端控制台', '实时查看构建日志与命令输出。', 'terminal', 'workspace', 35)

function UxDemoApp() {
  const [sessions, setSessions] = useState(INITIAL_SESSIONS)
  const projectionsRef = useRef({ ...INITIAL_PROJECTIONS })
  const telemetryRef = useRef({ createCalls: [], submitCalls: [] })
  const createdCounterRef = useRef(1)

  const [activeConvKey] = useState('codex:conv-main')
  const [draftText, setDraftText] = useState('')
  const draftRef = useRef('')
  draftRef.current = draftText
  const [quotes, setQuotes] = useState([])
  const quotesRef = useRef([])
  quotesRef.current = quotes
  const [feedback, setFeedback] = useState('')
  const splitContainerRef = useRef(null)

  const platform = useMemo(() => ({
    status: () => ({
      hostId: 'ux-host',
      mode: 'read-write',
      supportedCapabilities: ['tasks.catalog.read', 'tasks.content.read', 'tasks.create', 'turns.submit'],
    }),
    tasks: {
      create: async input => {
        telemetryRef.current.createCalls.push(input)
        const id = 'side-created-' + createdCounterRef.current++
        const session = {
          ref: { providerId: input.model.providerId, remoteSessionId: id },
          title: '侧边对话',
          cwd: input.cwd,
          model: input.model,
          state: 'active',
        }
        projectionsRef.current[id] = {
          ...session,
          turns: [],
        }
        return { ok: true, value: { status: 'created', session } }
      },
      read: async ({ session }) => {
        const proj = projectionsRef.current[session.remoteSessionId]
        if (!proj) return { ok: false, error: { code: 'task-not-found' } }
        return { ok: true, value: proj }
      },
    },
    turns: {
      submit: async ({ session, message }) => {
        telemetryRef.current.submitCalls.push({ session, message })
        const proj = projectionsRef.current[session.remoteSessionId]
        if (!proj) return { ok: false, error: { code: 'task-not-found' } }
        const turnIdx = proj.turns.length + 1
        const nextTurn = {
          id: 'side-turn-' + turnIdx,
          state: 'completed',
          items: [
            { id: 'side-u-' + turnIdx, kind: 'user-message', text: message },
            {
              id: 'side-a-' + turnIdx,
              kind: 'assistant-message',
              text: '已结合左侧主对话上下文确认：建议将窄屏滑出抽屉断点设为 960px，并在桌面端保证左侧主对话最小宽度 >= 360px。你可以点击右上角引用将此结论送回主对话。',
            },
          ],
        }
        projectionsRef.current[session.remoteSessionId] = {
          ...proj,
          turns: [...proj.turns, nextTurn],
        }
        return { ok: true, value: { turnId: nextTurn.id } }
      },
    },
  }), [])

  const dock = useRightPaneDock({
    hostId: 'ux-host',
    activeConversationId: activeConvKey,
    narrow: false,
    registry,
    enablePaneCommandSse: false,
  })

  const activeSession = sessions[0]
  const activeProjection = projectionsRef.current['conv-main']

  const handleOpenSideConversation = useCallback(options => {
    const inherited = buildSideConversationInheritedContext({
      hostId: 'ux-host',
      activeConversationId: activeConvKey,
      activeSessionRef: activeSession.ref,
      activeSessionProjection: activeProjection,
      sessions,
      focusedMessage: options?.focusedMessage,
    })
    dock.openProvider(SIDE_CONVERSATION_PANE_TYPE, {
      title: inherited ? '侧边对话 · ' + inherited.parentTitle.slice(0, 14) : '侧边对话',
      params: inherited
        ? {
          mode: 'new-inherited',
          parentConversationId: inherited.parentConversationId,
          parentTitle: inherited.parentTitle,
          ...(inherited.parentCwd ? { parentCwd: inherited.parentCwd } : {}),
          ...(inherited.parentModel ? { parentModel: inherited.parentModel } : {}),
          inheritedContextSummary: inherited.inheritedContextSummary,
          ...(inherited.focusedExcerpt ? { focusedExcerpt: inherited.focusedExcerpt } : {}),
          contextApplied: false,
        }
        : { mode: 'new' },
    })
  }, [dock.openProvider, activeConvKey, activeSession.ref, activeProjection, sessions])

  const runtimeValue = useMemo(() => ({
    t,
    platform,
    hostId: 'ux-host',
    sessions,
    models: DEMO_MODELS,
    runtimeTargets: [],
    activeSessionRef: activeSession.ref,
    activeSessionProjection: activeProjection,
    onOpenSessionInMain: () => {},
    onOpenSideConversation: handleOpenSideConversation,
    onCreatedSideSession: created => setSessions(prev => [created, ...prev]),
  }), [platform, sessions, activeSession.ref, activeProjection, handleOpenSideConversation])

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
          roleLabel: quoteInput.roleLabel ?? 'Side Chat',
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
      onDraftAdded: () => setFeedback(t('right.dock.review.added')),
    })
  }

  window.__UX_DEMO__ = {
    openManyTabs: count => {
      const types = ['browser-cdp', 'desktop-cua', 'mobile-adb', 'terminal']
      const titles = [
        'CDP · 本地设置页',
        '桌面 · Finder 窗口',
        '安卓 · Pixel 9 Pro',
        '终端 · 构建日志',
        'CDP · 文档站点',
        '桌面 · Xcode 模拟器',
        '安卓 · 无线调试',
        '终端 · 端到端测试',
        'CDP · PR 检查页',
        '桌面 · Figma 设计稿',
        '安卓 · 性能剖析',
        '终端 · 代理服务',
      ]
      for (let i = 0; i < count; i += 1) {
        dock.openProvider(types[i % types.length], {
          title: titles[i % titles.length] + (i >= titles.length ? ' #' + (i + 1) : ''),
          targetNodeId: i % 2 === 0 ? 'macbook-pro' : 'dev-server',
          params: { index: i + 1 },
        })
      }
    },
    setDockWidthRaw: widthPx => dock.setWidth(widthPx),
    getTelemetry: () => telemetryRef.current,
    getState: () => ({
      dockOpen: dock.open,
      dockWidth: dock.widthPx,
      activePaneId: dock.activePaneId,
      visiblePanes: dock.visiblePanes.map(p => ({
        paneId: p.paneId,
        type: p.type,
        title: p.title,
        scope: p.scope,
        params: p.params,
      })),
      draftText: draftRef.current,
      quoteCount: quotesRef.current.length,
    }),
  }

  return (
    <div className='cx-conversations' data-embedded='true'>
      <div className='demo-shell'>
        <main className='cx-chat-main'>
          <ConversationDockRuntimeContext.Provider value={runtimeValue}>
            <div ref={splitContainerRef} className='cx-chat-split-body' data-right-dock-open={dock.open ? 'true' : undefined}>
              <div className='cx-chat-split-primary'>
                <section className='cx-chat-pane'>
                  <ChatHeader
                    t={t}
                    platform={platform}
                    target={activeSession.ref}
                    chat={activeProjection}
                    supportedCapabilities={['tasks.content.read', 'tasks.create', 'turns.submit']}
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
                            <article key={item.id} className='cx-chat-message' data-role={item.kind} data-item-id={item.id}>
                              <div className='cx-message-meta'>
                                <span className='cx-message-role'>
                                  {item.kind === 'user-message' ? '用户' : '助手'}
                                </span>
                              </div>
                              <div className='cx-chat-bubble'>{item.text}</div>
                              <MessageActionBar
                                t={t}
                                body={item.text}
                                role={item.kind}
                                messageId={item.id}
                                disabled={false}
                                onCopy={() => {}}
                                onDiscussInSideChat={excerpt =>
                                  handleOpenSideConversation({
                                    mode: 'new-inherited',
                                    focusedMessage: { role: item.kind, body: excerpt, turnId: turn.id, messageId: item.id },
                                  })}
                              />
                            </article>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className='cx-composer-dock'>
                    <div className='cx-composer-inner'>
                      <div className='cx-composer-box demo-composer-box'>
                        {quotes.length > 0 && (
                          <div className='demo-quote-chips' data-demo-quote-chips='true'>
                            {quotes.map(chip => (
                              <span key={chip.id} className='demo-quote-chip'>
                                ❝ {chip.roleLabel}: {chip.snippet}
                              </span>
                            ))}
                          </div>
                        )}
                        <textarea
                          className='cx-composer-textarea demo-composer-textarea'
                          data-demo-composer='true'
                          rows={2}
                          placeholder='输入消息，或从右侧侧边对话引用结论到此草稿…'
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

createRoot(document.getElementById('root')).render(<UxDemoApp />)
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
      .cx-shim-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 5px 10px; border: 1px solid var(--cx-border); border-radius: 8px; background: transparent; color: var(--cx-text); font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; }
      .cx-shim-btn:hover { background: var(--cx-hover); }
      .cx-shim-btn-primary { background: var(--cx-primary); color: var(--cx-surface); border-color: var(--cx-primary); }
      .cx-shim-btn-ghost { border-color: transparent; }
      .cx-shim-btn-icon { width: 32px; height: 32px; padding: 0; }
      .cx-shim-search { box-sizing: border-box; height: 30px; padding: 0 10px; border: 1px solid var(--cx-border); border-radius: 8px; background: transparent; color: var(--cx-text); font: inherit; font-size: 12px; }
      .cx-menu-anchor { position: relative; display: inline-flex; }
      .cx-right-dock-popover, .cx-right-dock-all-tabs-popover, .cx-side-conv-picker-popover { position: absolute; top: calc(100% + 6px); right: 0; z-index: 30; border: 1px solid var(--cx-border); border-radius: 10px; background: var(--cx-surface); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18); }
      .cx-side-conv-picker-popover { left: 0; right: auto; }
      .demo-composer-box { padding: 10px 12px; border: 1px solid var(--cx-border); border-radius: 12px; background: var(--cx-surface-raised); display: flex; flex-direction: column; gap: 8px; }
      .demo-composer-textarea { width: 100%; border: 0; background: transparent; color: var(--cx-text); font: inherit; font-size: 13px; resize: none; outline: none; }
      .demo-quote-chips { display: flex; flex-wrap: wrap; gap: 6px; }
      .demo-quote-chip { display: inline-flex; align-items: center; max-width: 100%; padding: 3px 8px; border-radius: 8px; border: 1px solid var(--cx-border); background: var(--cx-surface); font-size: 11.5px; color: var(--cx-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .demo-plugin-pane { display: flex; flex-direction: column; flex: 1; min-height: 0; }
      .demo-plugin-header { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; border-bottom: 1px solid var(--cx-border); font-size: 13px; }
      .demo-plugin-meta { font-size: 11px; color: var(--cx-muted); }
      .demo-plugin-body { padding: 14px; display: flex; flex-direction: column; gap: 10px; }
      .demo-plugin-desc { margin: 0; font-size: 12.5px; color: var(--cx-muted); line-height: 1.5; }
      .demo-plugin-params { margin: 0; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--cx-border); background: var(--cx-surface-raised); font-size: 11.5px; font-family: ui-monospace, monospace; }
      .cx-message-actions { opacity: 1 !important; }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )

  return outDir
}
