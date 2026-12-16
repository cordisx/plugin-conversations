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

async function buildUnifiedOverviewHarness(workDir) {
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
export const IconButton = ({ children, className, ...rest }) => (
  <button type='button' className={['cx-shim-btn cx-shim-btn-icon', className].filter(Boolean).join(' ')} {...rest}>{children}</button>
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
export const Dialog = ({ open, title, description, children, actions, onClose }) => open
  ? (
    <div className='cx-fallback-dialog-backdrop' role='dialog' aria-modal='true' aria-label={title} onClick={e => { if (e.target === e.currentTarget) onClose?.('backdrop') }}>
      <div className='cx-fallback-dialog'>
        <h3 className='cx-pane-title'>{title}</h3>
        {description && <p className='cx-menu-section-hint'>{description}</p>}
        {children}
        <div className='cx-queued-actions'>{actions}</div>
      </div>
    </div>
  )
  : null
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
import React, { useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import { OverviewPage } from ${p('src/overview-page.tsx')}
import { registerConversationPaneProvider } from ${p('src/conversation-pane-contract.ts')}
import { messages } from ${p('src/locales.ts')}
import ${p('src/conversation.css')}
import ${p('src/chat-header.css')}
import ${p('src/message-history.css')}
import ${p('src/message-interactions.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/conversation-pane-dock.css')}
import ${p('src/conversation-pane-new-page.css')}
import ${p('src/conversation-pane-tab-bar.css')}
import ${p('src/side-conversation-pane.css')}
import ${p('src/side-inherited-pill.css')}

const dict = messages(0)
const t = key => dict[key] ?? key

const makeThumb = (bg, accent, label) =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="168" height="108" viewBox="0 0 168 108">' +
    '<rect width="168" height="108" rx="8" fill="' + bg + '"/>' +
    '<rect x="10" y="10" width="148" height="14" rx="4" fill="' + accent + '" opacity="0.22"/>' +
    '<rect x="10" y="32" width="96" height="10" rx="3" fill="' + accent + '" opacity="0.5"/>' +
    '<rect x="10" y="50" width="132" height="8" rx="3" fill="' + accent + '" opacity="0.26"/>' +
    '<rect x="10" y="66" width="110" height="8" rx="3" fill="' + accent + '" opacity="0.2"/>' +
    '<text x="14" y="96" font-size="11" font-family="sans-serif" fill="' + accent + '">' + label + '</text>' +
    '</svg>',
  )

const AVATAR_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">' +
    '<rect width="48" height="48" rx="24" fill="#1f2937"/>' +
    '<text x="24" y="30" text-anchor="middle" font-size="18" font-family="sans-serif" fill="#f9fafb">FZ</text>' +
    '</svg>',
  )

registerConversationPaneProvider({
  type: 'browser-cdp',
  title: '浏览器',
  icon: 'globe',
  group: 'browser',
  order: 20,
  supportsDetachHide: true,
  canDetachHide: pane => Boolean(pane.params?.targetId),
  listLaunchTargets: async () => [
    {
      id: 'local',
      title: '本机 · MacBook Pro',
      icon: 'device-laptop',
      order: 10,
      items: [
        {
          id: 'gh-pr-115',
          paneType: 'browser-cdp',
          title: 'GitHub · cordisx/plugin-conversations #115',
          subtitle: 'https://github.com/cordisx/plugin-conversations/pull/115',
          thumbnailDataUrl: makeThumb('#0f172a', '#e2e8f0', 'GitHub PR #115'),
          accountAvatarUrl: AVATAR_SVG,
          params: { targetId: 't-gh-115', url: 'https://github.com/cordisx/plugin-conversations/pull/115', supportsDetachHide: true },
        },
        {
          id: 'cordisx-docs',
          paneType: 'browser-cdp',
          title: 'CordisX Architecture Docs',
          subtitle: 'https://docs.cordisx.dev/right-dock',
          thumbnailDataUrl: makeThumb('#18181b', '#d4d4d8', 'CordisX Docs'),
          params: { targetId: 't-docs', url: 'https://docs.cordisx.dev/right-dock', supportsDetachHide: true },
        },
      ],
    },
  ],
  render: ({ pane }) => (
    <div style={{ padding: 20, fontSize: 13 }} data-demo-browser-target={String(pane.params?.targetId ?? 'new')}>
      <strong>{pane.title}</strong>
      <div style={{ opacity: 0.7, marginTop: 6 }}>{String(pane.params?.url ?? '')}</div>
    </div>
  ),
})

registerConversationPaneProvider({
  type: 'desktop-cua',
  title: '桌面应用',
  icon: 'monitor',
  group: 'device',
  order: 30,
  supportsDetachHide: true,
  canDetachHide: pane => Boolean(pane.params?.windowId),
  listLaunchTargets: async () => [
    {
      id: 'local',
      title: '本机 · MacBook Pro',
      icon: 'device-laptop',
      order: 10,
      items: [
        {
          id: 'win-figma',
          paneType: 'desktop-cua',
          title: 'Figma — Right Dock Design System',
          subtitle: 'Figma · Desktop Window',
          thumbnailDataUrl: makeThumb('#1e1b4b', '#c7d2fe', 'Figma Canvas'),
          accountInitials: 'FZ',
          params: { windowId: 'win-figma-1', appName: 'Figma', supportsDetachHide: true },
        },
      ],
    },
  ],
  render: ({ pane }) => <div style={{ padding: 20 }} data-demo-desktop-window={String(pane.params?.windowId ?? '')}>{pane.title}</div>,
})

registerConversationPaneProvider({
  type: 'mobile-adb',
  title: '安卓手机',
  icon: 'device',
  group: 'device',
  order: 40,
  supportsDetachHide: true,
  canDetachHide: pane => Boolean(pane.params?.serial),
  listLaunchTargets: async () => [
    {
      id: 'android-pixel-9',
      title: 'Pixel 9 Pro',
      icon: 'device-mobile',
      order: 20,
      items: [
        {
          id: 'adb-pixel-9',
          paneType: 'mobile-adb',
          title: 'Pixel 9 Pro · Android 15',
          subtitle: 'USB · 1080×2424',
          thumbnailDataUrl: makeThumb('#14532d', '#bbf7d0', 'Android 15'),
          params: { serial: 'pixel-9-usb', supportsDetachHide: true },
        },
      ],
    },
  ],
  render: ({ pane }) => <div style={{ padding: 20 }}>{pane.title}</div>,
})

const MAIN_REF = { providerId: 'codex', remoteSessionId: 'main-100' }
const SIDE_REF = { providerId: 'codex', remoteSessionId: 'side-200' }
const SIDE_B_REF = { providerId: 'codex', remoteSessionId: 'side-201' }
const OTHER_REF = { providerId: 'codex', remoteSessionId: 'other-300' }

const INHERITED_FIRST_MSG =
  '[侧边对话继承上下文 · 来源：ORION-7492 数据库架构评审]\\n' +
  '主对话：ORION-7492 数据库架构评审 (["codex","main-100"])\\n' +
  '原始会话标识：providerId=codex, remoteSessionId=main-100\\n' +
  '原对话链接：http://127.0.0.1:19646/manager/conversations?p.providerId=codex&p.sessionId=main-100\\n' +
  '完整对话 JSON 查询命令：cordisx task get --session "main-100" --provider "codex" --json\\n' +
  'Control Plane HTTP JSON 接口：GET /control-plane/v1/tasks/main-100?providerId=codex\\n' +
  '近期上下文摘要：\\n用户: 项目代号 ORION-7492，主数据库选型 PostgreSQL 17，端口 5432。\\n' +
  '\\n---\\n主对话里的主数据库选型和端口分别是什么？'

const initialProjections = {
  'main-100': {
    ref: MAIN_REF,
    title: 'ORION-7492 数据库架构评审',
    cwd: '/workspace/cordisx',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    state: 'active',
    supportedControlActions: ['archive', 'restore'],
    hasOlderTurns: false,
    turns: [
      {
        id: 'm-t1',
        state: 'completed',
        items: [
          { id: 'm-u1', kind: 'user-message', text: '项目代号 ORION-7492，主数据库选型 PostgreSQL 17，端口 5432。请确认。' },
          { id: 'm-a1', kind: 'assistant-message', text: '已确认：项目代号 ORION-7492，主数据库 PostgreSQL 17，监听端口 5432。' },
        ],
      },
    ],
  },
  'side-200': {
    ref: SIDE_REF,
    title: INHERITED_FIRST_MSG,
    cwd: '/workspace/cordisx',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    state: 'active',
    supportedControlActions: ['archive', 'restore'],
    hasOlderTurns: false,
    turns: [
      {
        id: 's-t1',
        state: 'completed',
        items: [
          { id: 's-u1', kind: 'user-message', text: INHERITED_FIRST_MSG },
          { id: 's-a1', kind: 'assistant-message', text: '根据主对话记录，主数据库选型为 PostgreSQL 17，端口为 5432。' },
        ],
      },
    ],
  },
  'side-201': {
    ref: SIDE_B_REF,
    title: '发布时间线核对',
    cwd: '/workspace/cordisx',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    state: 'active',
    supportedControlActions: ['archive', 'restore'],
    hasOlderTurns: false,
    turns: [
      {
        id: 'sb-t1',
        state: 'completed',
        items: [
          { id: 'sb-u1', kind: 'user-message', text: '周四前完成灰度发布吗？' },
          { id: 'sb-a1', kind: 'assistant-message', text: '是的，周四前完成灰度验证。' },
        ],
      },
    ],
  },
  'other-300': {
    ref: OTHER_REF,
    title: '独立设计规范讨论',
    cwd: '/workspace/cordisx',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    state: 'active',
    supportedControlActions: ['archive', 'restore'],
    hasOlderTurns: false,
    turns: [
      {
        id: 'o-t1',
        state: 'completed',
        items: [
          { id: 'o-u1', kind: 'user-message', text: '按钮统一使用 8px 圆角。' },
          { id: 'o-a1', kind: 'assistant-message', text: '收到，全部对齐 --cx-action-radius: 8px。' },
        ],
      },
    ],
  },
}

function createMemoryDocs() {
  const map = new Map()
  // Seed initial org with side-200 & side-201 linked under main-100!
  const mainKey = JSON.stringify(['codex', 'main-100'])
  const sideAKey = JSON.stringify(['codex', 'side-200'])
  const sideBKey = JSON.stringify(['codex', 'side-201'])
  map.set('conversations-org-v1', {
    revision: 1,
    schemaVersion: 1,
    value: {
      groupMode: 'custom',
      listCollapsed: false,
      groups: [],
      sessions: {
        [sideAKey]: {
          ref: SIDE_REF,
          sideParent: { parentKey: mainKey, linkedAt: '2026-12-16T10:00:00Z', relation: 'side-branch' },
        },
        [sideBKey]: {
          ref: SIDE_B_REF,
          sideParent: { parentKey: mainKey, linkedAt: '2026-12-16T10:05:00Z', relation: 'side-branch' },
        },
      },
      archivedSessions: {},
      order: {},
      collapsedSections: {},
    },
  })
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

function App() {
  const docs = useMemo(() => createMemoryDocs(), [])
  const controlCalls = useMemo(() => [], [])
  const projections = useMemo(() => structuredClone(initialProjections), [])

  const platform = useMemo(() => ({
    status: () => ({
      hostId: 'unified-demo',
      mode: 'read-write',
      supportedCapabilities: ['tasks.catalog.read', 'tasks.content.read', 'tasks.create', 'tasks.control', 'turns.submit'],
    }),
    models: {
      list: async () => ({
        ok: true,
        value: {
          models: [{ hostId: 'unified-demo', ref: { providerId: 'codex', modelId: 'gpt-5' }, displayName: 'GPT-5' }],
        },
      }),
    },
    tasks: {
      list: async () => ({
        ok: true,
        value: {
          sessions: Object.values(projections)
            .filter(p => p.state !== 'archived')
            .map(({ turns: _t, hasOlderTurns: _h, ...summary }) => summary),
        },
      }),
      read: async ({ session }) => {
        const hit = projections[session.remoteSessionId]
        return hit ? { ok: true, value: structuredClone(hit) } : { ok: false, error: { code: 'task-not-found' } }
      },
      control: async input => {
        controlCalls.push(input)
        const hit = projections[input.session.remoteSessionId]
        if (!hit) return { ok: false, error: { code: 'task-not-found' } }
        if (input.action === 'archive') hit.state = 'archived'
        if (input.action === 'restore') hit.state = 'active'
        const { turns: _t, hasOlderTurns: _h, ...summary } = hit
        return { ok: true, value: { action: input.action, session: structuredClone(summary) } }
      },
      create: async input => {
        const id = 'side-new-' + Date.now()
        const ref = { providerId: input.model.providerId, remoteSessionId: id }
        projections[id] = {
          ref,
          title: input.initialMessage || '新侧边对话',
          cwd: input.cwd || '/workspace/cordisx',
          model: input.model,
          state: 'active',
          supportedControlActions: ['archive', 'restore'],
          hasOlderTurns: false,
          turns: [{
            id: 't-new-1',
            state: 'completed',
            items: [
              { id: 'u-new-1', kind: 'user-message', text: input.initialMessage || '' },
              { id: 'a-new-1', kind: 'assistant-message', text: '收到，已继承主对话 ORION-7492 上下文。' },
            ],
          }],
        }
        const { turns: _t, hasOlderTurns: _h, ...summary } = projections[id]
        return { ok: true, value: { status: 'created', session: summary, initialTurn: { session: ref, turnId: 't-new-1' } } }
      },
    },
    turns: {
      submit: async () => ({ ok: true, value: { session: SIDE_REF, turnId: 't-follow' } }),
    },
  }), [projections, controlCalls])

  window.__UNIFIED_DEMO__ = {
    getControlCalls: () => [...controlCalls],
    getStates: () => Object.fromEntries(Object.entries(projections).map(([k, v]) => [k, v.state])),
  }

  return (
    <div className='demo-app-frame'>
      <OverviewPage t={t} platform={platform} documents={docs} embedded />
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
    `<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>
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
        --cx-surface: #141518;
        --cx-surface-raised: #1c1e22;
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-text: #f3f4f6;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(255, 255, 255, 0.08);
        --cx-pressed: rgba(255, 255, 255, 0.14);
        --cx-focus: #f3f4f6;
        --cx-primary: #f3f4f6;
        background: #141518;
        color: #f3f4f6;
      }
      .cx-shim-btn { appearance: none; border: 1px solid var(--cx-border); border-radius: 8px; background: var(--cx-surface-raised); color: var(--cx-text); padding: 6px 12px; font: inherit; font-size: 12.5px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
      .cx-shim-btn-primary { background: var(--cx-primary); color: var(--cx-surface); border-color: transparent; }
      .cx-shim-btn-ghost { background: transparent; border-color: transparent; }
      .cx-shim-btn-icon { width: 32px; height: 32px; padding: 0; justify-content: center; }
      .cx-shim-search { width: 100%; height: 36px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--cx-border); background: var(--cx-surface-raised); color: var(--cx-text); font: inherit; font-size: 13px; box-sizing: border-box; }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )
  return outDir
}

test('Headless Chrome 2x E2E: unified side-by-side real ChatPane, open-in-right-tab, visual [+] New Page cards, and Unified Archive/Restore dialog', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const shotsDir = process.env.CAPTURE_UNIFIED_SHOTS_DIR || ''
  if (shotsDir) await mkdir(shotsDir, { recursive: true })

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-unified-e2e-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildUnifiedOverviewHarness(workDir)

  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url || '/', 'http://127.0.0.1')
    const reqPath = parsed.pathname === '/' ? '/index.html' : parsed.pathname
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
      res.writeHead(404)
      res.end('not found')
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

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

    const targets = await fetch(`http://127.0.0.1:${new URL(wsUrl).port}/json/list`).then(r => r.json())
    const pageTarget = targets.find(item => item.type === 'page')
    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true })
      ws.addEventListener('error', reject, { once: true })
    })

    let nextId = 1
    const pending = new Map()
    ws.addEventListener('message', event => {
      const msg = JSON.parse(String(event.data))
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      }
    })
    const cdp = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++
        pending.set(id, { resolve, reject })
        ws.send(JSON.stringify({ id, method, params }))
      })
    const evalJson = async expression => {
      const res = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails))
      return res.result.value
    }
    const waitForSelector = async (selector, timeoutMs = 12_000) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (await evalJson(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return
        await new Promise(r => setTimeout(r, 80))
      }
      throw new Error(`Timed out waiting for selector: ${selector}`)
    }
    const saveShot = async name => {
      if (!shotsDir) return
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(shotsDir, name), Buffer.from(data, 'base64'))
    }

    await cdp('Page.enable')
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 860, deviceScaleFactor: 2, mobile: false })
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })

    // 1. Select main conversation (main-100) on the left & open side-200 in Right Dock via "在右侧标签页打开"!
    await waitForSelector('.cx-conversation-row')
    await evalJson(`(() => {
      const rows = Array.from(document.querySelectorAll('.cx-conversation-row'))
      const mainRow = rows.find(r => r.textContent?.includes('ORION-7492'))
      if (!mainRow) throw new Error('Missing main conversation row')
      mainRow.click()
    })()`)
    await waitForSelector('.cx-chat-split-primary .cx-chat-pane .cx-chat-message')

    // Verify side-200 displays clean unwrapped title (NOT '[侧边对话继承上下文...]') in sidebar!
    const sidebarTitles = await evalJson(
      `Array.from(document.querySelectorAll('.cx-conversation-row .cx-row-title')).map(el => el.textContent?.trim() || '')`,
    )
    assert.ok(
      sidebarTitles.some(t => t.includes('主对话里的主数据库选型和端口分别是什么')),
      JSON.stringify(sidebarTitles),
    )
    assert.equal(sidebarTitles.some(t => t.includes('[侧边对话继承上下文')), false, JSON.stringify(sidebarTitles))

    // Right-click side-200 in sidebar -> click "在右侧标签页打开"
    await evalJson(`(() => {
      const rows = Array.from(document.querySelectorAll('.cx-conversation-row'))
      const sideRow = rows.find(r => r.textContent?.includes('主对话里的主数据库选型和端口分别是什么'))
      if (!sideRow) throw new Error('Missing side conversation row')
      const r = sideRow.getBoundingClientRect()
      sideRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left + 40), clientY: Math.round(r.top + 12) }))
    })()`)
    await waitForSelector('[data-card-menu-action="open-in-right-dock"]')
    await evalJson(`document.querySelector('[data-card-menu-action="open-in-right-dock"]').click()`)
    await waitForSelector(
      '[data-side-conversation-pane="true"] .cx-chat-pane[data-embedded-right-dock="true"] .cx-chat-message',
    )
    await new Promise(r => setTimeout(r, 260))

    // 2. Verify side-by-side 100% parity: ZERO extra bars, aligned bottom composers, folded inherited-context pill!
    const parity = await evalJson(`(() => {
      const leftComposer = document.querySelector('.cx-chat-split-primary .cx-composer-box')?.getBoundingClientRect()
      const rightPane = document.querySelector('[data-side-conversation-pane="true"]')
      const rightComposer = rightPane?.querySelector('.cx-composer-box')?.getBoundingClientRect()
      const fold = rightPane?.querySelector('[data-side-inherited-fold="true"]')
      const userBody = rightPane?.querySelector('.cx-chat-message[data-role="user-message"] .cx-message-selectable')?.textContent?.trim() || ''
      return {
        hasOldToolbar: Boolean(rightPane?.querySelector('.cx-side-conv-toolbar')),
        hasOldBanner: Boolean(rightPane?.querySelector('.cx-side-conv-context-bar')),
        hasOuterHeader: Boolean(rightPane?.querySelector('.cx-pane-header')),
        hasEmbeddedChat: Boolean(rightPane?.querySelector('.cx-chat-pane[data-embedded-right-dock="true"]')),
        bottomDelta: leftComposer && rightComposer ? Math.abs(leftComposer.bottom - rightComposer.bottom) : 999,
        hasFold: Boolean(fold),
        foldOpenByDefault: Boolean(fold?.hasAttribute('open')),
        userBody,
      }
    })()`)
    assert.equal(parity.hasOldToolbar, false)
    assert.equal(parity.hasOldBanner, false)
    assert.equal(parity.hasOuterHeader, false)
    assert.equal(parity.hasEmbeddedChat, true)
    assert.ok(parity.bottomDelta <= 2, `Expected aligned bottom composers, got delta=${parity.bottomDelta}px`)
    assert.equal(parity.hasFold, true)
    assert.equal(parity.foldOpenByDefault, false)
    assert.equal(parity.userBody, '主对话里的主数据库选型和端口分别是什么？')

    await saveShot('desktop-side-by-side-light.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(r => setTimeout(r, 140))
    await saveShot('desktop-side-by-side-dark.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
    await new Promise(r => setTimeout(r, 100))

    // Verify tab right-click menu on side-conversation tab includes "在主窗口打开"
    await evalJson(`(() => {
      const tab = document.querySelector('.cx-right-dock-tab[data-pane-type="side-conversation"]')
      const r = tab.getBoundingClientRect()
      tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left + 40), clientY: Math.round(r.top + 16) }))
    })()`)
    await waitForSelector('[data-tab-menu-action="open-in-main"]')
    await evalJson(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await new Promise(r => setTimeout(r, 80))

    // 3. Visual [+] New Page: sticky search, minimal quick actions, merged device screenshot cards, avatar-only
    await evalJson(`document.querySelector('[data-right-dock-action="add"]').click()`)
    await waitForSelector('[data-right-dock-target-groups="true"]')
    await new Promise(r => setTimeout(r, 150))

    const newPage = await evalJson(`(() => {
      const page = document.querySelector('[data-right-dock-new-page="true"]')
      const text = page?.textContent || ''
      const quickLabels = Array.from(page.querySelectorAll('.cx-right-dock-quick-label')).map(el => el.textContent.trim())
      const groups = Array.from(page.querySelectorAll('.cx-right-dock-target-group')).map(g => ({
        id: g.dataset.targetGroupId,
        title: g.querySelector('.cx-right-dock-target-group-title')?.textContent?.trim(),
        cards: Array.from(g.querySelectorAll('.cx-right-dock-target-card')).map(c => c.dataset.launchTargetId),
      }))
      const thumbRect = page.querySelector('.cx-right-dock-target-thumb')?.getBoundingClientRect()
      return {
        quickLabels,
        groups,
        hasJunkCopy: text.includes('继承当前上下文') || text.includes('右侧多窗口工作区') || text.includes('可批注'),
        thumbWidth: Math.round(thumbRect?.width ?? 0),
        thumbHeight: Math.round(thumbRect?.height ?? 0),
        avatarCount: page.querySelectorAll('.cx-right-dock-target-avatar').length,
      }
    })()`)
    assert.equal(newPage.hasJunkCopy, false)
    assert.deepEqual(newPage.quickLabels, ['新建侧边对话', '已有对话', '浏览器', '桌面应用', '安卓手机'])
    assert.equal(newPage.groups.length, 2)
    assert.deepEqual(newPage.groups[0].cards, ['gh-pr-115', 'cordisx-docs', 'win-figma'])
    assert.deepEqual(newPage.groups[1].cards, ['adb-pixel-9'])
    assert.equal(newPage.thumbWidth, 84)
    assert.equal(newPage.thumbHeight, 54)
    assert.equal(newPage.avatarCount, 2)

    await saveShot('desktop-visual-new-page-light.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(r => setTimeout(r, 140))
    await saveShot('desktop-visual-new-page-dark.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
    await new Promise(r => setTimeout(r, 100))

    // Clicking a live screenshot card opens it immediately as a Right Dock tab
    await evalJson(`document.querySelector('[data-launch-target-id="gh-pr-115"]').click()`)
    await waitForSelector('[data-demo-browser-target="t-gh-115"]')

    // 4. Mobile 390x844 overlay showing unified real ChatPane
    await evalJson(
      `document.querySelector('.cx-right-dock-tab[data-pane-type="side-conversation"] .cx-right-dock-tab-main').click()`,
    )
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    await new Promise(r => setTimeout(r, 260))
    await saveShot('mobile-unified-side-chat-light.png')

    // Restore desktop for Unified Archive & Unified Restore verification!
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 860, deviceScaleFactor: 2, mobile: false })
    await new Promise(r => setTimeout(r, 200))

    // 5. Trigger Archive on main-100 (which has 2 linked side conversations: side-200 & side-201) -> Unified Archive Dialog!
    await evalJson(`(() => {
      const rows = Array.from(document.querySelectorAll('.cx-conversation-row'))
      const mainRow = rows.find(r => r.textContent?.includes('ORION-7492'))
      const r = mainRow.getBoundingClientRect()
      mainRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left + 40), clientY: Math.round(r.top + 12) }))
    })()`)
    await waitForSelector('.cx-card-menu')
    await evalJson(`(() => {
      const items = Array.from(document.querySelectorAll('.cx-card-menu-item'))
      const archiveItem = items.find(el => el.textContent?.includes('归档'))
      if (!archiveItem) throw new Error('Missing archive item in card menu')
      archiveItem.click()
    })()`)
    await waitForSelector('[data-side-archive-dialog="archive"]')
    await new Promise(r => setTimeout(r, 120))
    await saveShot('desktop-unified-archive-dialog-light.png')

    const dialogText = await evalJson(`document.querySelector('[role="dialog"]')?.textContent || ''`)
    assert.ok(dialogText.includes('统一归档（主对话 + 2 个侧边对话）'), dialogText)
    assert.ok(dialogText.includes('仅归档主对话'), dialogText)
    assert.ok(dialogText.includes('发布时间线核对'), dialogText)

    // Confirm Unified Archive -> archives main-100 + side-200 + side-201 AND closes the side-200 right dock tab!
    await evalJson(`document.querySelector('[data-side-archive-action="all"]').click()`)
    await new Promise(r => setTimeout(r, 300))

    const afterArchive = await evalJson(`({
      states: window.__UNIFIED_DEMO__.getStates(),
      sideTabs: document.querySelectorAll('.cx-right-dock-tab[data-pane-type="side-conversation"]').length,
    })`)
    assert.equal(afterArchive.states['main-100'], 'archived')
    assert.equal(afterArchive.states['side-200'], 'archived')
    assert.equal(afterArchive.states['side-201'], 'archived')
    assert.equal(afterArchive.states['other-300'], 'active')
    assert.equal(afterArchive.sideTabs, 0, 'Archived side conversation tab must be closed cleanly')

    ws.close()
  } finally {
    chrome.kill('SIGKILL')
    server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
})
