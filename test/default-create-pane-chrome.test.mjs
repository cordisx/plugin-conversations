import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build as viteBuild } from 'vite'

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url))

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)

const findChromeBinary = () => CHROME_CANDIDATES.find(candidate => existsSync(candidate))

async function buildDefaultCreateHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React, { useEffect, useRef } from 'react'
export const Button = ({ children, variant, presentation, className, ...rest }) => (
  <button
    type='button'
    className={['cx-shim-btn', variant ? 'cx-shim-btn-' + variant : '', presentation === 'icon' ? 'cx-shim-btn-icon' : '', className].filter(Boolean).join(' ')}
    {...rest}
  >
    {children}
  </button>
)
export const EmptyState = ({ title, action }) => (
  <div className='cx-empty-card'><p className='cx-empty-text'>{title}</p>{action}</div>
)
export const LoadingState = ({ label }) => <div className='cx-shim-loading'>{label ?? 'Loading…'}</div>
export const SearchField = ({ value, onChange, className, ...rest }) => (
  <input
    type='search'
    className={['cx-shim-search', className].filter(Boolean).join(' ')}
    value={value ?? ''}
    onChange={e => onChange?.(e.target.value)}
    {...rest}
  />
)
export const MarkdownViewer = ({ source }) => <div className='cx-shim-md'>{String(source ?? '')}</div>
export const StatusBadge = ({ children, label, className, ...rest }) => (
  <span className={['cx-shim-badge', className].filter(Boolean).join(' ')} {...rest}>{children ?? label}</span>
)
export const MarkdownEditor = React.forwardRef(function MarkdownEditor(
  { value, onValueChange, onKeyDown, className, placeholder, disabled, 'aria-label': ariaLabel },
  ref,
) {
  const taRef = useRef(null)
  React.useImperativeHandle(ref, () => ({
    focus: () => taRef.current?.focus(),
    getSelection: () => ({ start: taRef.current?.selectionStart ?? 0, end: taRef.current?.selectionEnd ?? 0 }),
    setSelection: (start, end) => taRef.current?.setSelectionRange(start, end),
  }))
  return (
    <textarea
      ref={taRef}
      className={['cx-composer-textarea', className].filter(Boolean).join(' ')}
      aria-label={ariaLabel}
      placeholder={placeholder}
      disabled={disabled}
      value={value ?? ''}
      onChange={e => onValueChange?.(e.target.value)}
      onKeyDown={onKeyDown}
    />
  )
})
export const Dialog = ({ open, children }) => (open ? <div role='dialog'>{children}</div> : null)
export const Popover = ({ open, onOpenChange, trigger, content, role, 'aria-label': ariaLabel, className }) => {
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const onDown = e => {
      if (ref.current && !ref.current.contains(e.target)) onOpenChange?.(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open, onOpenChange])
  return (
    <div ref={ref} className='cx-menu-anchor'>
      {trigger}
      {open ? <div className={className} role={role} aria-label={ariaLabel}>{content}</div> : null}
    </div>
  )
}
export const Icon = ({ name, className, ...rest }) => (
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
    <svg viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      {name === 'create'
        ? <path d='M8 3.25V12.75M3.25 8H12.75' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' />
        : name === 'host:back'
        ? <path d='M10 3.5L5.5 8L10 12.5' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' strokeLinejoin='round' />
        : <rect x='2.5' y='3' width='11' height='10' rx='2' stroke='currentColor' strokeWidth='1.35' />}
    </svg>
  </span>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { OverviewPage } from ${p('src/overview-page.tsx')}
import {
  attachGlobalConversationPaneBridge,
  ensureDefaultConversationPaneProviders,
  getDefaultConversationPaneRegistry,
} from ${p('src/conversation-pane-contract.ts')}
import { BUILTIN_CONVERSATION_PANE_PROVIDERS } from ${p('src/side-conversation-pane.tsx')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const DEMO_SCREENSHOT_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

const HOST_ID = 'default-create-demo-host'

const MODELS = [
  {
    hostId: HOST_ID,
    ref: { providerId: 'codex', modelId: 'gpt-5.4' },
    label: 'gpt-5.4',
    isDefault: true,
    features: ['turn-input-files/v1', 'turn-input-images/v1', 'creation-settings/v1'],
  },
]

const INITIAL_SESSIONS = [
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', remoteSessionId: 'conv-ref-1' },
    hostId: HOST_ID,
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    title: '右侧多窗口工作区设计评审',
    state: 'active',
    cwd: '/workspace/cordisx',
    supportedControlActions: ['archive', 'restore', 'delete'],
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T12:00:00.000Z',
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', remoteSessionId: 'conv-ref-2' },
    hostId: HOST_ID,
    model: { providerId: 'codex', modelId: 'gpt-5.4' },
    title: '单色顶栏与 8px 圆角规范核对',
    state: 'active',
    cwd: '/workspace/cordisx',
    supportedControlActions: ['archive', 'restore', 'delete'],
    createdAt: '2026-12-15T09:00:00.000Z',
    updatedAt: '2026-12-15T11:00:00.000Z',
  },
]

const projections = new Map([
  [
    'conv-ref-1',
    {
      ...INITIAL_SESSIONS[0],
      turns: [
        {
          id: 't-ref-1',
          state: 'completed',
          items: [
            { id: 'u-ref-1', kind: 'user-message', text: '请核对默认进入新建对话和右侧多窗口标签栏。' },
            { id: 'a-ref-1', kind: 'assistant-message', text: '已确认：新建对话页支持多标签侧边栏并无缝迁移到新会话。' },
          ],
        },
      ],
    },
  ],
  [
    'conv-ref-2',
    {
      ...INITIAL_SESSIONS[1],
      turns: [
        {
          id: 't-ref-2',
          state: 'completed',
          items: [
            { id: 'a-ref-2', kind: 'assistant-message', text: '顶栏严格对齐 53px --cx-header-height。' },
          ],
        },
      ],
    },
  ],
])

let createdSeq = 0
let currentSessions = [...INITIAL_SESSIONS]

const platform = {
  status: () => ({
    hostId: HOST_ID,
    mode: 'read-write',
    supportedCapabilities: [
      'models.read',
      'tasks.catalog.read',
      'tasks.content.read',
      'tasks.create',
      'tasks.control',
      'turns.submit',
      'turns.control',
    ],
  }),
  models: {
    list: async () => ({ ok: true, value: { models: MODELS } }),
  },
  tasks: {
    list: async () => ({ ok: true, value: { sessions: currentSessions, hasMore: false } }),
    read: async ({ session }) => {
      const found = projections.get(session.remoteSessionId)
      if (!found) return { ok: false, error: { code: 'task-not-found' } }
      return { ok: true, value: found }
    },
    readIfAuthorized: async ({ session }) => {
      const found = projections.get(session.remoteSessionId)
      if (!found) return { ok: false, error: { code: 'task-not-found' } }
      return { ok: true, value: found }
    },
    create: async ({ model, cwd }) => {
      createdSeq += 1
      const id = 'conv-created-' + createdSeq
      const summary = {
        contract: 'cordisx.platform-session/v1',
        schemaVersion: 1,
        ref: { providerId: model.providerId, remoteSessionId: id },
        hostId: HOST_ID,
        model,
        title: '新建对话验证会话',
        state: 'active',
        cwd: cwd || '/workspace/cordisx',
        supportedControlActions: ['archive', 'restore', 'delete'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      currentSessions = [summary, ...currentSessions]
      projections.set(id, { ...summary, turns: [] })
      return { ok: true, value: { status: 'created', session: summary } }
    },
    control: async ({ action, session }) => {
      const found = projections.get(session.remoteSessionId)
      if (!found) return { ok: false, error: { code: 'task-not-found' } }
      if (action === 'archive') {
        const archived = { ...found, state: 'archived' }
        projections.set(session.remoteSessionId, archived)
        currentSessions = currentSessions.filter(s => s.ref.remoteSessionId !== session.remoteSessionId)
        return { ok: true, value: { action: 'archive', session: archived } }
      }
      return { ok: true, value: { action, session: found } }
    },
  },
  turns: {
    submit: async ({ session, message }) => {
      const found = projections.get(session.remoteSessionId)
      const turn = {
        id: 'turn-' + Date.now(),
        state: 'completed',
        items: [
          { id: 'u-' + Date.now(), kind: 'user-message', text: message },
          { id: 'a-' + Date.now(), kind: 'assistant-message', text: '已收到来自新建对话和右侧批注的上下文。' },
        ],
      }
      if (found) {
        projections.set(session.remoteSessionId, { ...found, turns: [...found.turns, turn] })
      }
      return { ok: true, value: { session, turnId: turn.id } }
    },
    submitWithFiles: async ({ session, message }) => {
      const found = projections.get(session.remoteSessionId)
      const turn = {
        id: 'turn-files-' + Date.now(),
        state: 'completed',
        items: [
          { id: 'u-' + Date.now(), kind: 'user-message', text: message },
          { id: 'a-' + Date.now(), kind: 'assistant-message', text: '已收到来自新建对话和右侧批注+截图的上下文。' },
        ],
      }
      if (found) {
        projections.set(session.remoteSessionId, { ...found, turns: [...found.turns, turn] })
      }
      return { ok: true, value: { session, turnId: turn.id } }
    },
  },
}

const docStore = new Map()
const documents = {
  async load(id) {
    const entry = docStore.get(id)
    if (!entry) return { status: 'missing' }
    return { status: 'loaded', snapshot: { ...entry, value: structuredClone(entry.value) } }
  },
  async replace(input) {
    const cur = docStore.get(input.documentId)
    const rev = cur?.revision ?? 0
    if (input.expectedRevision !== rev) return { status: 'conflict' }
    const next = { schemaVersion: input.schemaVersion, revision: rev + 1, value: structuredClone(input.value) }
    docStore.set(input.documentId, next)
    return { status: 'accepted', snapshot: { ...next, value: structuredClone(next.value) } }
  },
}

const registry = getDefaultConversationPaneRegistry()
ensureDefaultConversationPaneProviders(BUILTIN_CONVERSATION_PANE_PROVIDERS, registry)
attachGlobalConversationPaneBridge(registry)

function MockBrowserPane({ ctx }) {
  const [url, setUrl] = useState(typeof ctx.pane.params?.url === 'string' ? ctx.pane.params.url : 'https://localhost:3100/preview')
  const [note, setNote] = useState('请统一新建对话页的右侧停靠栏与输入框体验')
  return (
    <div className='demo-browser-pane' data-demo-browser-pane='true'>
      <div className='demo-browser-bar'>
        <input
          type='text'
          className='demo-browser-url'
          data-browser-url-input='true'
          value={url}
          onChange={e => {
            setUrl(e.target.value)
            ctx.updatePane({ params: { url: e.target.value, mode: 'annotate' } })
          }}
        />
        <span className='demo-browser-node'>CDP · Local</span>
      </div>
      <div className='demo-browser-canvas'>
        <div className='demo-browser-mock-card'>
          <div className='demo-browser-highlight'>
            <span className='demo-browser-selector-tag'>.cx-create-pane &gt; .cx-pane-header</span>
            <div className='demo-browser-mock-row'>
              <span>新建对话 · 53px 顶栏对齐</span>
              <span className='demo-browser-mock-btn'>批注目标</span>
            </div>
          </div>
          <div className='demo-browser-comment-card'>
            <textarea
              className='demo-browser-comment-input'
              rows={2}
              value={note}
              onChange={e => setNote(e.target.value)}
            />
            <button
              type='button'
              className='demo-browser-submit-btn'
              data-browser-send-review='true'
              onClick={() =>
                void ctx.submitReviewComment({
                  paneType: 'browser-cdp',
                  paneTitle: ctx.pane.title,
                  sourceUrl: url,
                  targetNodeId: 'macbook-pro',
                  targetLabel: 'header.cx-pane-header',
                  selector: '.cx-create-pane > .cx-pane-header',
                  domSnippet: '<header class="cx-pane-header">新建对话</header>',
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
  )
}

function MockDesktopPane({ ctx }) {
  return (
    <div className='demo-desktop-pane' data-demo-desktop-pane='true'>
      <div className='demo-desktop-card'>
        <div className='demo-desktop-title'>桌面应用窗口 · {String(ctx.pane.params?.appName || 'CordisX Desktop')}</div>
        <div className='demo-desktop-meta'>已连接原生桌面辅助视图，可随时固定跨会话保持。</div>
      </div>
    </div>
  )
}

globalThis.__CORDISX_CONVERSATION_PANE_REGISTRY_V1__.register({
  type: 'browser-cdp',
  title: 'CDP 浏览器',
  description: '通过 CDP 实时查看页面并进行元素批注。',
  icon: 'browser',
  group: 'browser',
  order: 20,
  keepAlive: true,
  supportsRemoteNode: true,
  supportsReviewComments: true,
  defaultParams: { url: 'https://localhost:3100/preview' },
  render: ctx => <MockBrowserPane ctx={ctx} />,
})

globalThis.__CORDISX_CONVERSATION_PANE_REGISTRY_V1__.register({
  type: 'desktop-app',
  title: '桌面应用',
  description: '在右侧停靠并查看原生桌面应用画面。',
  icon: 'device',
  group: 'device',
  order: 30,
  keepAlive: true,
  supportsRemoteNode: true,
  supportsReviewComments: true,
  defaultParams: { appName: 'CordisX Desktop' },
  render: ctx => <MockDesktopPane ctx={ctx} />,
})

function App() {
  const [view, setView] = useState({ kind: 'list' })
  const route = useMemo(
    () => ({
      view,
      navigate: async next => {
        setView(next)
        return { status: 'accepted' }
      },
      resolveSessionLink: async () => undefined,
    }),
    [view],
  )
  window.__DEFAULT_CREATE_DEMO__ = {
    getRouteView: () => view,
    navigate: next => setView(next),
  }
  return (
    <div className='demo-app-frame'>
      <OverviewPage t={t} platform={platform} documents={documents} embedded route={route} />
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
`

  await writeFile(entryPath, harnessSource, 'utf8')
  await viteBuild({
    root: workDir,
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: {
      alias: {
        'cordisx/react': path.join(PROJECT_ROOT, 'node_modules/react'),
        'cordisx/ui': uiShimPath,
        'react-dom/client': path.join(PROJECT_ROOT, 'node_modules/react-dom/client'),
        react: path.join(PROJECT_ROOT, 'node_modules/react'),
        'react-dom': path.join(PROJECT_ROOT, 'node_modules/react-dom'),
      },
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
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
      html, body, #root, .demo-app-frame { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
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
      .cx-shim-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 5px 10px; border: 1px solid var(--cx-border); border-radius: 8px; background: transparent; color: var(--cx-text); font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; }
      .cx-shim-btn:hover { background: var(--cx-hover); }
      .cx-shim-btn-primary { background: var(--cx-primary); color: var(--cx-surface); border-color: var(--cx-primary); }
      .cx-shim-btn-ghost { border-color: transparent; }
      .cx-shim-btn-icon { width: 32px; height: 32px; padding: 0; }
      .cx-shim-search { box-sizing: border-box; height: 30px; padding: 0 10px; border: 1px solid var(--cx-border); border-radius: 8px; background: transparent; color: var(--cx-text); font: inherit; font-size: 12px; }
      .cx-menu-anchor { position: relative; display: inline-flex; }
      .cx-right-dock-popover, .cx-side-conv-picker-popover { position: absolute; top: calc(100% + 6px); right: 0; z-index: 30; border: 1px solid var(--cx-border); border-radius: 10px; background: var(--cx-surface); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.16); }
      .cx-side-conv-picker-popover { left: 0; right: auto; }
      .demo-browser-pane, .demo-desktop-pane { display: flex; flex-direction: column; flex: 1; min-height: 0; }
      .demo-browser-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--cx-border); font-size: 12px; }
      .demo-browser-url { padding: 4px 10px; border-radius: 8px; border: 1px solid var(--cx-border); background: var(--cx-surface-raised); color: var(--cx-text); flex: 1; min-width: 0; font: inherit; }
      .demo-browser-node { font-size: 11px; color: var(--cx-muted); white-space: nowrap; }
      .demo-browser-canvas { flex: 1; padding: 14px; overflow: auto; }
      .demo-browser-mock-card, .demo-desktop-card { border: 1px solid var(--cx-border); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 10px; background: var(--cx-surface-raised); margin: 12px; }
      .demo-browser-mock-card { margin: 0; }
      .demo-browser-highlight { border: 1.5px dashed var(--cx-text); border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 8px; background: var(--cx-surface); }
      .demo-browser-selector-tag { align-self: flex-start; font-family: ui-monospace, monospace; font-size: 11px; padding: 2px 6px; border-radius: 6px; background: var(--cx-primary); color: var(--cx-surface); }
      .demo-browser-mock-row { display: flex; align-items: center; justify-content: space-between; font-size: 12.5px; }
      .demo-browser-mock-btn { padding: 3px 8px; border-radius: 8px; border: 1px solid var(--cx-border); font-size: 11.5px; font-weight: 600; }
      .demo-browser-comment-card { display: flex; flex-direction: column; gap: 8px; }
      .demo-browser-comment-input { width: 100%; box-sizing: border-box; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--cx-border); background: var(--cx-surface); color: var(--cx-text); font: inherit; font-size: 12.5px; resize: none; }
      .demo-browser-submit-btn { align-self: flex-end; appearance: none; padding: 6px 10px; border-radius: 8px; border: 1px solid var(--cx-primary); background: var(--cx-primary); color: var(--cx-surface); font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; }
      .demo-desktop-title { font-size: 13px; font-weight: 600; }
      .demo-desktop-meta { font-size: 12px; color: var(--cx-muted); }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )

  return outDir
}

test(
  'Headless Chrome 2x E2E: default landing to OverviewCreatePane, zero visible file inputs, multi-tab right dock on New Conversation, reload persistence, review comment injection, and handoff',
  {
    timeout: 90_000,
  },
  async t => {
    const chromePath = findChromeBinary()
    if (!chromePath) {
      t.skip('No Chrome/Chromium binary available')
      return
    }

    const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-default-create-chrome-'))
    const userDataDir = path.join(workDir, 'chrome-profile')
    await mkdir(userDataDir, { recursive: true })
    const outDir = await buildDefaultCreateHarness(workDir)

    const missingUrls = []
    const server = http.createServer(async (req, res) => {
      const reqPath = (req.url || '/').split('?')[0] === '/' ? '/index.html' : (req.url || '/').split('?')[0]
      const target = path.join(outDir, reqPath.replace(/^\/+/u, ''))
      try {
        const data = await readFile(target)
        const mime = target.endsWith('.js') || target.endsWith('.mjs')
          ? 'text/javascript; charset=utf-8'
          : target.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : 'text/html; charset=utf-8'
        res.writeHead(200, { 'content-type': mime })
        res.end(data)
      } catch {
        missingUrls.push(reqPath)
        res.writeHead(404)
        res.end('not found')
      }
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    const baseUrl = `http://127.0.0.1:${port}/`

    const chrome = spawn(
      chromePath,
      [
        '--headless=new',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--no-sandbox',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )

    try {
      const wsUrl = await new Promise((resolve, reject) => {
        let stderr = ''
        const timer = setTimeout(() => reject(new Error(`Chrome startup timeout: ${stderr}`)), 30_000)
        chrome.stderr.on('data', chunk => {
          stderr += String(chunk)
          const match = /DevTools listening on (ws:\/\/[^\s]+)/u.exec(stderr)
          if (match) {
            clearTimeout(timer)
            resolve(match[1])
          }
        })
        chrome.once('exit', code => {
          clearTimeout(timer)
          reject(new Error(`Chrome exited early (${code}): ${stderr}`))
        })
      })

      const debugPort = new URL(wsUrl).port
      const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
      const pageTarget = targets.find(item => item.type === 'page' && item.webSocketDebuggerUrl)
      assert.ok(pageTarget)

      const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
      await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true })
        ws.addEventListener('error', reject, { once: true })
      })

      let nextId = 1
      const cdp = (method, params = {}) =>
        new Promise((resolve, reject) => {
          const id = nextId++
          const onMsg = event => {
            const msg = JSON.parse(String(event.data))
            if (msg.id !== id) return
            ws.removeEventListener('message', onMsg)
            if (msg.error) reject(new Error(msg.error.message))
            else resolve(msg.result)
          }
          ws.addEventListener('message', onMsg)
          ws.send(JSON.stringify({ id, method, params }))
        })

      const pageErrors = []
      ws.addEventListener('message', event => {
        const msg = JSON.parse(String(event.data))
        if (msg.method === 'Runtime.exceptionThrown') {
          pageErrors.push(
            msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'unknown',
          )
        }
      })

      const evalJson = async expression => {
        const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails))
        return res.result.value
      }

      const waitForSelector = async (selector, timeoutMs = 8000) => {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          const ok = await evalJson(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)
          if (ok) return
          await new Promise(r => setTimeout(r, 40))
        }
        const htmlSnippet = await evalJson(`document.body.innerHTML.slice(0, 600)`).catch(() => '')
        throw new Error(
          `Timed out waiting for selector: ${selector} | missing=${JSON.stringify(missingUrls)} | errors=${
            JSON.stringify(pageErrors)
          } | html=${htmlSnippet}`,
        )
      }

      const assertNoVisibleFileInputs = async label => {
        const inputs = await evalJson(`Array.from(document.querySelectorAll('input[type="file"]')).map(el => {
        const rect = el.getBoundingClientRect()
        const st = getComputedStyle(el)
        return {
          hidden: el.hidden,
          display: st.display,
          offsetWidth: el.offsetWidth,
          offsetHeight: el.offsetHeight,
          rectWidth: Math.round(rect.width),
          rectHeight: Math.round(rect.height),
        }
      })`)
        assert.ok(inputs.length >= 1, `${label}: expected hidden composer file input to exist in DOM`)
        for (const item of inputs) {
          assert.equal(item.hidden, true, `${label}: file input must have hidden attribute`)
          assert.equal(item.display, 'none', `${label}: file input must have display: none`)
          assert.equal(item.offsetWidth, 0, `${label}: file input offsetWidth must be 0`)
          assert.equal(item.offsetHeight, 0, `${label}: file input offsetHeight must be 0`)
          assert.equal(item.rectWidth, 0, `${label}: file input rect width must be 0`)
          assert.equal(item.rectHeight, 0, `${label}: file input rect height must be 0`)
        }
      }

      const shotDir = process.env.DEFAULT_CREATE_SHOT_DIR
      const saveShot = async name => {
        if (!shotDir) return
        await mkdir(shotDir, { recursive: true })
        const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
        await writeFile(path.join(shotDir, name), Buffer.from(data, 'base64'))
      }

      await cdp('Runtime.enable')
      await cdp('Page.enable')
      await cdp('Emulation.setDeviceMetricsOverride', {
        width: 1440,
        height: 860,
        deviceScaleFactor: 2,
        mobile: false,
      })
      await cdp('Page.navigate', { url: baseUrl })
      await waitForSelector('.cx-create-pane')
      await new Promise(r => setTimeout(r, 250))

      // 1. Verify Conversations lands directly on OverviewCreatePane (NEVER "选择会话以查看记录。")
      const initial = await evalJson(`({
      hasCreatePane: Boolean(document.querySelector('.cx-create-pane')),
      hasEmptyPane: Boolean(document.querySelector('.cx-empty-pane')),
      bodyText: document.body.innerText,
      headerTitle: document.querySelector('.cx-create-pane .cx-pane-title')?.textContent?.trim() ?? '',
      hasRightDockBtn: Boolean(document.querySelector('.cx-create-pane [data-header-action="right-dock"]')),
      sidebarRowCount: document.querySelectorAll('.cx-chat-list .cx-row-title').length,
    })`)
      assert.equal(initial.hasCreatePane, true)
      assert.equal(initial.hasEmptyPane, false)
      assert.equal(initial.bodyText.includes('选择会话以查看记录'), false)
      assert.equal(initial.headerTitle, '新建对话')
      assert.equal(initial.hasRightDockBtn, true)
      assert.ok(initial.sidebarRowCount >= 2)

      // 2. Verify ZERO visible <input type="file"> on New Conversation composer!
      await assertNoVisibleFileInputs('New Conversation')

      // 3. Measure expand button geometry & icon before opening, then open right dock from OverviewCreatePane header
      const beforeOpenBtn = await evalJson(`(() => {
      const btn = document.querySelector('.cx-create-pane [data-header-action="right-dock"]')
      const btnRect = btn.getBoundingClientRect()
      const btnStyle = getComputedStyle(btn)
      const svg = btn.querySelector('svg')
      return {
        btnWidth: Math.round(btnRect.width),
        btnHeight: Math.round(btnRect.height),
        btnRadius: btnStyle.borderRadius,
        svgMarkup: svg ? svg.innerHTML.trim() : '',
      }
    })()`)
      assert.equal(beforeOpenBtn.btnWidth, 32)
      assert.equal(beforeOpenBtn.btnHeight, 32)
      assert.equal(beforeOpenBtn.btnRadius, '8px')

      await evalJson(`document.querySelector('.cx-create-pane [data-header-action="right-dock"]').click()`)
      await waitForSelector('.cx-right-dock')
      await new Promise(r => setTimeout(r, 120))

      const headerGeometry = await evalJson(`(() => {
      const left = document.querySelector('.cx-create-pane > .cx-pane-header').getBoundingClientRect()
      const right = document.querySelector('.cx-right-dock-bar').getBoundingClientRect()
      const duplicateLeftBtn = document.querySelector('.cx-create-pane [data-header-action="right-dock"]')
      const collapseBtn = document.querySelector('.cx-right-dock [data-right-dock-action="collapse"]')
      const collapseRect = collapseBtn.getBoundingClientRect()
      const collapseStyle = getComputedStyle(collapseBtn)
      const collapseSvg = collapseBtn.querySelector('svg')
      const hasFullscreenBtn = Boolean(document.querySelector('.cx-right-dock [data-right-dock-action="fullscreen"]'))
      return {
        leftHeight: Math.round(left.height),
        rightHeight: Math.round(right.height),
        bottomDelta: Math.abs(left.bottom - right.bottom),
        hasDuplicateLeftBtn: Boolean(duplicateLeftBtn),
        btnWidth: Math.round(collapseRect.width),
        btnHeight: Math.round(collapseRect.height),
        btnRadius: collapseStyle.borderRadius,
        collapseSvgMarkup: collapseSvg ? collapseSvg.innerHTML.trim() : '',
        hasFullscreenBtn,
      }
    })()`)
      assert.equal(headerGeometry.leftHeight, 53)
      assert.equal(headerGeometry.rightHeight, 53)
      assert.ok(headerGeometry.bottomDelta <= 1, `Header hairline mismatch: ${headerGeometry.bottomDelta}`)
      assert.equal(
        headerGeometry.hasDuplicateLeftBtn,
        false,
        'Duplicate left header right-dock button must hide when Right Dock is open',
      )
      assert.equal(headerGeometry.btnWidth, 32)
      assert.equal(headerGeometry.btnHeight, 32)
      assert.equal(headerGeometry.btnRadius, '8px')
      assert.equal(
        headerGeometry.collapseSvgMarkup,
        beforeOpenBtn.svgMarkup,
        'Collapse button must use the exact same PanelRight icon as Expand button',
      )
      assert.equal(headerGeometry.hasFullscreenBtn, true)

      // 4. Configure multiple right-side tabs directly on New Conversation:
      //    Tab 1: Side Conversation (pick conv-ref-1 via existing-conversation browse picker)
      //    Tab 2: CDP Browser (custom URL)
      //    Tab 3: Desktop App (pinned globally)
      await evalJson(`document.querySelector('[data-quick-launch="side-conversation-browse"]').click()`)
      await waitForSelector('[data-side-pick-session="conv-ref-1"]')
      await evalJson(`document.querySelector('[data-side-pick-session="conv-ref-1"]').click()`)
      await new Promise(r => setTimeout(r, 150))

      // Click [+] -> activates [+] and opens in-pane New Page (zero dropdown popover menu!), then open CDP Browser
      await evalJson(`document.querySelector('[data-right-dock-action="add"]').click()`)
      await waitForSelector('[data-right-dock-new-page="true"]')
      const newPageCheck = await evalJson(`({
        addActive: document.querySelector('[data-right-dock-action="add"]')?.dataset.active || '',
        hasOldPopover: Boolean(document.querySelector('[data-right-dock-provider-menu="true"]')),
        providers: Array.from(document.querySelectorAll('[data-right-dock-new-page="true"] [data-provider-type]')).map(el => el.dataset.providerType),
      })`)
      assert.equal(newPageCheck.addActive, 'true')
      assert.equal(newPageCheck.hasOldPopover, false)
      assert.deepEqual(newPageCheck.providers, ['side-conversation', 'browser-cdp', 'desktop-app'])

      await evalJson(`document.querySelector('[data-provider-type="browser-cdp"]').click()`)
      await waitForSelector('[data-pane-active="true"] [data-browser-url-input="true"]')
      await evalJson(`(() => {
      const input = document.querySelector('[data-pane-active="true"] [data-browser-url-input="true"]')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, 'https://localhost:3100/manager/conversations-preview')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
      await new Promise(r => setTimeout(r, 100))

      // Add Desktop App and pin it globally via tab right-click context menu, then switch active tab back to CDP Browser
      await evalJson(`document.querySelector('[data-right-dock-action="add"]').click()`)
      await waitForSelector('[data-provider-type="desktop-app"]')
      await evalJson(`document.querySelector('[data-provider-type="desktop-app"]').click()`)
      await waitForSelector('.cx-right-dock-tab[data-pane-type="desktop-app"]')
      const inlinePinCount = await evalJson(`document.querySelectorAll('.cx-right-dock-tab-pin').length`)
      assert.equal(inlinePinCount, 0, 'Tab chips must not render an inline pin button')
      await evalJson(`(() => {
        const tab = document.querySelector('.cx-right-dock-tab[data-pane-type="desktop-app"]')
        const rect = tab.getBoundingClientRect()
        tab.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: Math.round(rect.left + rect.width / 2),
          clientY: Math.round(rect.top + rect.height / 2),
        }))
      })()`)
      await waitForSelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="toggle-pin"]')
      const pinMenuText = await evalJson(
        `document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="toggle-pin"]').textContent`,
      )
      assert.ok(pinMenuText.includes('固定到全部对话'), `Expected pin menu item, got: ${pinMenuText}`)
      await evalJson(
        `document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="toggle-pin"]').click()`,
      )
      await waitForSelector('.cx-right-dock-tab[data-pane-type="desktop-app"][data-scope="global"]')
      await evalJson(
        `document.querySelector('.cx-right-dock-tab[data-pane-type="browser-cdp"] .cx-right-dock-tab-main').click()`,
      )
      await new Promise(r => setTimeout(r, 150))

      // Resize right dock via keyboard (440 + 64 = 504)
      await evalJson(`(() => {
      const resizer = document.querySelector('.cx-right-dock-resizer')
      resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }))
    })()`)
      await new Promise(r => setTimeout(r, 150))

      // Capture 2x Retina Light & Dark screenshots of default New Conversation + multi-tab Right Dock
      await saveShot('default-create-pane-right-dock-light.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
      await new Promise(r => setTimeout(r, 120))
      await saveShot('default-create-pane-right-dock-dark.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
      await new Promise(r => setTimeout(r, 100))

      // 5. Full Page.reload() BEFORE sending first message -> still lands on New Conversation & preserves all 3 draft tabs + URL + pin + active tab + width!
      await cdp('Page.reload', { ignoreCache: false })
      await waitForSelector('.cx-create-pane')
      await waitForSelector('.cx-right-dock-tab[data-pane-type="browser-cdp"][data-active="true"]')
      await new Promise(r => setTimeout(r, 150))

      const afterReload = await evalJson(`({
      hasCreatePane: Boolean(document.querySelector('.cx-create-pane')),
      tabs: Array.from(document.querySelectorAll('.cx-right-dock-tab')).map(el => ({
        type: el.dataset.paneType,
        scope: el.dataset.scope,
        active: el.dataset.active === 'true',
      })),
      browserUrl: document.querySelector('[data-pane-active="true"] [data-browser-url-input="true"]')?.value ?? '',
      dockWidth: Math.round(document.querySelector('.cx-right-dock').getBoundingClientRect().width),
    })`)
      assert.equal(afterReload.hasCreatePane, true)
      assert.deepEqual(afterReload.tabs, [
        { type: 'side-conversation', scope: 'conversation', active: false },
        { type: 'browser-cdp', scope: 'conversation', active: true },
        { type: 'desktop-app', scope: 'global', active: false },
      ])
      assert.equal(afterReload.browserUrl, 'https://localhost:3100/manager/conversations-preview')
      assert.equal(afterReload.dockWidth, 504)
      await assertNoVisibleFileInputs('New Conversation after reload')

      // 6. Submit a review comment + PNG screenshot from CDP Browser into the unified pending store (without polluting composer)!
      await evalJson(`document.querySelector('[data-pane-active="true"] [data-browser-send-review="true"]').click()`)
      await new Promise(r => setTimeout(r, 150))

      const injected = await evalJson(`({
      textareaValue: document.querySelector('.cx-create-pane textarea[aria-label="消息"]')?.value ?? '',
      fileChipCount: document.querySelectorAll('.cx-create-pane .cx-file-chip').length,
      quoteChipCount: document.querySelectorAll('.cx-create-pane .cx-quote-chip, .cx-create-pane [data-quote-chip-id]').length,
      sendDisabled: Boolean(document.querySelector('.cx-create-pane button.cx-composer-send')?.disabled),
    })`)
      assert.equal(injected.textareaValue, '')
      assert.equal(injected.fileChipCount, 0)
      assert.equal(injected.quoteChipCount, 0)
      assert.equal(injected.sendDisabled, false)

      // 7. Send the first message from New Conversation -> hands off ALL right-side tabs + active tab seamlessly to new ChatPane!
      await evalJson(`document.querySelector('.cx-create-pane button.cx-composer-send').click()`)
      await waitForSelector('.cx-chat-pane:not([data-optimistic-create-pane="true"]) textarea[aria-label="消息"]')
      await new Promise(r => setTimeout(r, 250))

      const afterCreate = await evalJson(`({
      routeView: window.__DEFAULT_CREATE_DEMO__.getRouteView(),
      dockOpen: Boolean(document.querySelector('.cx-right-dock')),
      tabs: Array.from(document.querySelectorAll('.cx-right-dock-tab')).map(el => ({
        type: el.dataset.paneType,
        scope: el.dataset.scope,
        active: el.dataset.active === 'true',
      })),
      browserUrl: document.querySelector('[data-pane-active="true"] [data-browser-url-input="true"]')?.value ?? '',
    })`)
      assert.equal(afterCreate.routeView.kind, 'session')
      assert.equal(afterCreate.dockOpen, true)
      assert.deepEqual(afterCreate.tabs, [
        { type: 'side-conversation', scope: 'conversation', active: false },
        { type: 'browser-cdp', scope: 'conversation', active: true },
        { type: 'desktop-app', scope: 'global', active: false },
      ])
      assert.equal(afterCreate.browserUrl, 'https://localhost:3100/manager/conversations-preview')

      // Verify ZERO visible <input type="file"> on ChatPane too!
      await assertNoVisibleFileInputs('Active ChatPane')

      // 8. Navigate back to { kind: 'list' } (simulating clicking "对话" nav icon or archiving/deleting active thread) -> lands directly on OverviewCreatePane!
      await evalJson(`window.__DEFAULT_CREATE_DEMO__.navigate({ kind: 'list' })`)
      await waitForSelector('.cx-create-pane')
      await new Promise(r => setTimeout(r, 120))
      const backOnList = await evalJson(`({
      hasCreatePane: Boolean(document.querySelector('.cx-create-pane')),
      hasEmptyPane: Boolean(document.querySelector('.cx-empty-pane')),
    })`)
      assert.equal(backOnList.hasCreatePane, true)
      assert.equal(backOnList.hasEmptyPane, false)

      // 9. Verify narrow/mobile viewport keeps the drawer closed on { kind: 'list' } and opens it on demand
      await cdp('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      })
      await new Promise(r => setTimeout(r, 120))
      const mobileView = await evalJson(`document.querySelector('.cx-conversations')?.getAttribute('data-view')`)
      assert.equal(mobileView, 'detail')
      await evalJson(`document.querySelector('.cx-create-pane button[aria-expanded="false"]')?.click()`)
      await new Promise(r => setTimeout(r, 120))
      const mobileDrawerView = await evalJson(`document.querySelector('.cx-conversations')?.getAttribute('data-view')`)
      assert.equal(mobileDrawerView, 'list')

      ws.close()
    } finally {
      chrome.kill('SIGKILL')
      server.close()
      await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
    }
  },
)
