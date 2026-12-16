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

async function buildMobileAndSideHarness(workDir) {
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
export const Icon = ({ name, className, ...rest }) => {
  const isBack = name === 'host:back'
  const isSidebar = name === 'host:sidebar-collapse' || name === 'host:sidebar-expand'
  return (
    <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
      {isBack
        ? (
          <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.9' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
            <path d='M15 18l-6-6 6-6' />
          </svg>
        )
        : isSidebar
        ? (
          <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.75' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
            <rect width='18' height='18' x='3' y='3' rx='2' />
            <path d='M9 3v18' />
          </svg>
        )
        : (
          <svg viewBox='0 0 16 16' fill='none' aria-hidden='true'>
            <path d='M2.5 4.25C2.5 3.28 3.28 2.5 4.25 2.5H11.75C12.72 2.5 13.5 3.28 13.5 4.25V9.5C13.5 10.47 12.72 11.25 11.75 11.25H6.5L3.5 13.5V11.25H4.25C3.28 11.25 2.5 10.47 2.5 9.5V4.25Z' stroke='currentColor' strokeWidth='1.35' strokeLinejoin='round' />
          </svg>
        )}
    </span>
  )
}
`,
    'utf8',
  )

  const harnessSource = `
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, Icon } from 'cordisx/ui'
import { ConversationPaneDock } from ${p('src/conversation-pane-dock.tsx')}
import {
  ConversationDockRuntimeContext,
  RightDockToggleIcon,
} from ${p('src/conversation-pane-runtime-context.tsx')}
import { createConversationPaneRegistry } from ${p('src/conversation-pane-contract.ts')}
import {
  BUILTIN_CONVERSATION_PANE_PROVIDERS,
  SIDE_CONVERSATION_PANE_TYPE,
} from ${p('src/side-conversation-pane.tsx')}
import { useRightPaneDock } from ${p('src/use-right-pane-dock.ts')}
import { messages } from ${p('src/locales.ts')}
import ${p('src/conversation.css')}
import ${p('src/conversation-pane-dock.css')}

const dict = messages(0)
const t = key => dict[key] ?? key

const GITHUB_FAVICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#111827"/><circle cx="8" cy="7.5" r="3.2" fill="#ffffff"/><path d="M5.5 13.2C6.1 11.6 9.9 11.6 10.5 13.2" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"/></svg>',
  )

const ACCOUNT_AVATAR =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#374151"/><text x="8" y="11" text-anchor="middle" font-family="sans-serif" font-size="7.5" font-weight="700" fill="#f9fafb">AL</text></svg>',
  )

const STACK_4_LAYERS = [
  { id: 'favicon', kind: 'favicon', label: 'GitHub', imageUrl: GITHUB_FAVICON, icon: 'globe' },
  { id: 'account', kind: 'account', label: 'Alice', imageUrl: ACCOUNT_AVATAR, initials: 'AL', icon: 'user' },
  { id: 'browser', kind: 'browser', label: 'Chrome', icon: 'chrome' },
  { id: 'device', kind: 'device', label: 'MacBook Pro', icon: 'laptop' },
]

const PARENT_REF = { providerId: 'codex', remoteSessionId: 'main-live-99' }
const SIDE_REF = { providerId: 'codex', remoteSessionId: 'side-live-1' }

function BrowserCounterPane({ title }) {
  const [clicks, setClicks] = useState(0)
  return (
    <div className='demo-browser-stage'>
      <div className='demo-browser-card'>
        <div className='demo-browser-title'>{title}</div>
        <div className='demo-browser-sub'>100% 手机全屏二级覆盖页 · 保留标签与状态</div>
        <button
          type='button'
          data-browser-counter='true'
          className='demo-counter-btn'
          onClick={() => setClicks(c => c + 1)}
        >
          State Counter: {clicks}
        </button>
      </div>
    </div>
  )
}

function DemoApp() {
  const splitRef = useRef(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [fullscreenMainActive, setFullscreenMainActive] = useState(false)
  const metricsRef = useRef({
    parentReadCount: 0,
    submittedMessages: [],
    sideReadCount: 0,
  })
  const sideStateRef = useRef({
    submittedPrompt: '',
    readsAfterSubmit: 0,
  })

  const platform = useMemo(() => ({
    status: () => ({
      mode: 'full',
      hostId: 'mobile-e2e-host',
      supportedCapabilities: ['tasks.create', 'turns.submit'],
    }),
    tasks: {
      create: async () => ({
        ok: true,
        value: {
          session: {
            ref: SIDE_REF,
            title: '侧边追问',
            model: { providerId: 'codex', modelId: 'fm-aiden' },
            updatedAt: Date.now(),
          },
        },
      }),
      read: async ({ session }) => {
        if (session.remoteSessionId === PARENT_REF.remoteSessionId) {
          metricsRef.current.parentReadCount += 1
          return {
            ok: true,
            value: {
              ref: PARENT_REF,
              title: '发布配置与端口排查',
              model: { providerId: 'codex', modelId: 'fm-aiden' },
              cwd: '/workspace/cordisx',
              hasOlderTurns: false,
              turns: [
                {
                  id: 'p-turn-1',
                  state: 'completed',
                  items: [
                    { id: 'p-u1', kind: 'user-message', text: '我们的 gear dev 服务运行在哪个端口，验证口令是什么？' },
                    { id: 'p-a1', kind: 'assistant-message', text: '运行在 19646 端口，本次验证口令是 ALPHA-7749。' },
                  ],
                },
              ],
            },
          }
        }
        metricsRef.current.sideReadCount += 1
        sideStateRef.current.readsAfterSubmit += 1
        const completed = sideStateRef.current.readsAfterSubmit >= 3
        return {
          ok: true,
          value: {
            ref: SIDE_REF,
            title: '口令核对',
            model: { providerId: 'codex', modelId: 'fm-aiden' },
            hasOlderTurns: false,
            turns: [
              {
                id: 's-turn-1',
                state: completed ? 'completed' : 'in-progress',
                items: [
                  { id: 's-u1', kind: 'user-message', text: sideStateRef.current.submittedPrompt },
                  ...(completed
                    ? [{
                      id: 's-a1',
                      kind: 'assistant-message',
                      text: '根据主对话记录，服务端口为 19646，验证口令为 ALPHA-7749。',
                    }]
                    : []),
                ],
              },
            ],
          },
        }
      },
    },
    turns: {
      submit: async ({ message }) => {
        metricsRef.current.submittedMessages.push(message)
        sideStateRef.current.submittedPrompt = message
        sideStateRef.current.readsAfterSubmit = 0
        return { ok: true, value: {} }
      },
    },
  }), [])

  const registry = useMemo(() => createConversationPaneRegistry({
    initialProviders: [
      ...BUILTIN_CONVERSATION_PANE_PROVIDERS,
      {
        type: 'browser-cdp',
        title: '浏览器',
        icon: 'globe',
        group: 'browser',
        order: 20,
        supportsDetachHide: true,
        render: ({ pane }) => <BrowserCounterPane title={pane.title} />,
      },
    ],
  }), [])

  const controller = useRightPaneDock({
    registry,
    hostId: 'mobile-e2e-host',
    activeConversationId: 'codex:main-live-99',
    narrow: false,
  })

  useEffect(() => {
    window.__MOBILE_DEMO__ = {
      getMetrics: () => ({ ...metricsRef.current }),
      openExtraTabs: () => {
        controller.openProvider('browser-cdp', { paneId: 'pane-docs', title: 'CordisX Docs' })
        controller.openProvider('browser-cdp', { paneId: 'pane-ci', title: 'GitHub Actions' })
        controller.openProvider('browser-cdp', { paneId: 'pane-trace', title: 'Trace Viewer' })
        controller.openProvider('browser-cdp', { paneId: 'pane-notes', title: 'Release Notes' })
        controller.selectPane('pane-gh')
      },
      openInheritedSideChat: () => {
        controller.openProvider(SIDE_CONVERSATION_PANE_TYPE, {
          paneId: 'pane-side-live',
          title: '侧边对话',
          params: { mode: 'new-inherited' },
        })
        controller.selectPane('pane-side-live')
      },
      getPaneCount: () => controller.visiblePanes.length,
    }
  }, [controller])

  useEffect(() => {
    if (controller.visiblePanes.length > 0) return
    controller.openProvider('browser-cdp', {
      paneId: 'pane-gh',
      title: 'GitHub · cordisx/cordisx',
      iconStack: STACK_4_LAYERS,
    })
    controller.openProvider(SIDE_CONVERSATION_PANE_TYPE, {
      paneId: 'pane-side',
      title: '侧边对话',
      params: { mode: 'new-inherited' },
    })
    controller.selectPane('pane-gh')
    controller.setOpen(false)
  }, [controller])

  const runtimeValue = useMemo(() => ({
    t,
    platform,
    hostId: 'mobile-e2e-host',
    sessions: [
      {
        ref: PARENT_REF,
        title: '发布配置与端口排查',
        model: { providerId: 'codex', modelId: 'fm-aiden' },
        updatedAt: Date.now(),
      },
    ],
    models: [{ ref: { providerId: 'codex', modelId: 'fm-aiden' }, displayName: 'FM Aiden' }],
    runtimeTargets: [],
    activeSessionRef: PARENT_REF,
    // Deliberately leave activeSessionProjection undefined to prove on-demand live parent fetch!
    activeSessionProjection: undefined,
    activeDraftCwd: '/workspace/cordisx',
    activeDraftModel: { providerId: 'codex', modelId: 'fm-aiden' },
  }), [platform])

  return (
    <ConversationDockRuntimeContext.Provider value={runtimeValue}>
      <div className='demo-shell'>
        <div
          className='cx-chat-split-body'
          ref={splitRef}
          data-right-dock-fullscreen={fullscreen && controller.open ? 'true' : undefined}
        >
          <div className='cx-chat-split-primary'>
            <header className='cx-pane-header'>
              <div className='cx-header-identity'>
                <Button
                  presentation='icon'
                  variant='ghost'
                  className='cx-icon-btn'
                  aria-label='返回会话列表'
                >
                  <Icon name='host:back' />
                </Button>
                <span className='demo-header-title'>发布配置与端口排查</span>
              </div>
              <div className='cx-header-actions'>
                {!controller.open && (
                  <Button
                    variant='ghost'
                    presentation='icon'
                    className='cx-icon-btn'
                    data-header-action='right-dock'
                    aria-label={t('right.dock.toggle.open')}
                    title={t('right.dock.toggle.open')}
                    onClick={controller.toggleOpen}
                  >
                    <RightDockToggleIcon />
                  </Button>
                )}
              </div>
            </header>
            <div className='demo-chat-body'>
              <div className='demo-msg demo-msg-user'>我们的 gear dev 服务运行在哪个端口，验证口令是什么？</div>
              <div className='demo-msg demo-msg-assistant'>运行在 19646 端口，本次验证口令是 ALPHA-7749。</div>
            </div>
          </div>
          <ConversationPaneDock
            t={t}
            controller={controller}
            activeConversationId='codex:main-live-99'
            narrow={false}
            splitContainerRef={splitRef}
            onSubmitReviewComment={async () => {}}
            fullscreen={fullscreen}
            fullscreenMainActive={fullscreenMainActive}
            mainTabTitle='发布配置与端口排查'
            onToggleFullscreen={() => setFullscreen(prev => !prev)}
            onSelectMainTab={() => setFullscreenMainActive(true)}
            onSelectRightPane={paneId => {
              setFullscreenMainActive(false)
              controller.selectPane(paneId)
            }}
            showSidebarToggle={true}
            sidebarCollapsed={true}
            onToggleSidebar={() => {}}
          />
        </div>
      </div>
    </ConversationDockRuntimeContext.Provider>
  )
}

createRoot(document.getElementById('root')).render(<DemoApp />)
`
  await writeFile(entryPath, harnessSource, 'utf8')
  await writeFile(
    path.join(workDir, 'index.html'),
    `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>
    :root {
      --cx-surface: #ffffff;
      --cx-surface-raised: #ffffff;
      --cx-text: #111827;
      --cx-muted: #4b5563;
      --cx-hover: rgba(17, 24, 39, 0.06);
      --cx-focus: #111827;
      --cx-header-height: 53px;
      --cx-header-control-size: 32px;
      --cx-action-radius: 8px;
      --cx-right-dock-width: 480px;
    }
    html[data-theme="dark"] {
      --cx-surface: #141517;
      --cx-surface-raised: #1e2024;
      --cx-text: #f3f4f6;
      --cx-muted: #9ca3af;
      --cx-hover: rgba(255, 255, 255, 0.08);
      --cx-focus: #f3f4f6;
    }
    * { box-sizing: border-box; }
    html, body, #root, .demo-shell {
      margin: 0; padding: 0; width: 100%; height: 100%;
      background: var(--cx-surface); color: var(--cx-text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
    }
    .demo-shell { display: flex; flex-direction: column; overflow: hidden; }
    .cx-pane-header {
      height: 53px; min-height: 53px; padding: 0 10px;
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      border-bottom: 1px solid color-mix(in srgb, var(--cx-text) 10%, transparent);
    }
    .cx-header-identity { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .demo-header-title { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cx-header-actions { display: flex; align-items: center; gap: 4px; }
    .cx-icon-btn {
      width: 32px; height: 32px; min-width: 32px; min-height: 32px; padding: 0;
      border-radius: 8px; display: inline-flex; align-items: center; justify-content: center;
    }
    .cx-icon-btn svg { width: 16px; height: 16px; }
    .demo-chat-body { padding: 18px 14px; display: flex; flex-direction: column; gap: 12px; flex: 1; }
    .demo-msg { padding: 11px 14px; border-radius: 12px; font-size: 13.5px; line-height: 1.55; }
    .demo-msg-user { align-self: flex-end; max-width: 86%; background: color-mix(in srgb, var(--cx-text) 7%, transparent); }
    .demo-msg-assistant { align-self: flex-start; max-width: 88%; border: 1px solid color-mix(in srgb, var(--cx-text) 10%, transparent); }
    .demo-browser-stage { padding: 18px 14px; height: 100%; }
    .demo-browser-card {
      padding: 18px; border-radius: 12px;
      border: 1px solid color-mix(in srgb, var(--cx-text) 11%, transparent);
      background: color-mix(in srgb, var(--cx-text) 2.5%, var(--cx-surface));
      display: flex; flex-direction: column; gap: 10px;
    }
    .demo-browser-title { font-size: 15px; font-weight: 600; }
    .demo-browser-sub { font-size: 12.5px; color: var(--cx-muted); }
    .demo-counter-btn {
      align-self: flex-start; padding: 6px 12px; border-radius: 8px;
      border: 1px solid color-mix(in srgb, var(--cx-text) 16%, transparent);
      background: transparent; color: inherit; cursor: pointer; font: inherit; font-size: 12.5px;
    }
    .cx-shim-btn {
      appearance: none; border: 0; background: transparent; color: inherit;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .cx-shim-btn:hover { background: var(--cx-hover); }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="/harness.js"></script>
</body>
</html>`,
    'utf8',
  )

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
        fileName: () => 'harness.js',
        cssFileName: 'harness',
      },
    },
  })

  const html = (await readFile(path.join(workDir, 'index.html'), 'utf8')).replace(
    '</head>',
    '  <link rel="stylesheet" href="/harness.css" />\n</head>',
  )
  await writeFile(path.join(outDir, 'index.html'), html, 'utf8')
  return outDir
}

test('Headless Chrome 2x E2E: mobile 390x844 secondary overlay page with Back button + live side conversation on-demand parent context fetch, multi-poll reply, and folded context pill', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-mobile-overlay-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildMobileAndSideHarness(workDir)

  const server = http.createServer(async (req, res) => {
    const reqPath = req.url === '/' ? '/index.html' : req.url
    const target = path.join(outDir, path.basename(reqPath))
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

    const evalJson = async expression => {
      const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails))
      return res.result.value
    }

    const shotDir = process.env.RIGHT_DOCK_MOBILE_SHOT_DIR
    const saveShot = async name => {
      if (!shotDir) return
      await mkdir(shotDir, { recursive: true })
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(shotDir, name), Buffer.from(data, 'base64'))
    }

    const waitForSelector = async (selector, timeoutMs = 8_000) => {
      const start = Date.now()
      while (Date.now() - start < timeoutMs) {
        const found = await evalJson(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)
        if (found) return
        await new Promise(resolve => setTimeout(resolve, 60))
      }
      throw new Error(`Timed out waiting for selector: ${selector}`)
    }

    // 1. Mobile 390x844 (2x Retina) conversation view before expanding right dock
    await cdp('Page.enable')
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    })
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
    await waitForSelector('[data-header-action="right-dock"]')
    await new Promise(resolve => setTimeout(resolve, 140))
    await saveShot('mobile-chat-before-open-light.png')

    // 2. Expand right dock -> 100% full-viewport mobile secondary overlay with top-left Back button
    await evalJson(`document.querySelector('[data-header-action="right-dock"]').click()`)
    await waitForSelector('.cx-right-dock[data-mobile-overlay="true"] [data-right-dock-action="back"]')
    await new Promise(resolve => setTimeout(resolve, 220))

    // Increment browser state counter so we can prove Back preserves tab state!
    await evalJson(`document.querySelector('[data-browser-counter="true"]').click()`)
    await evalJson(`document.querySelector('[data-browser-counter="true"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 60))

    const mobileOverlay = await evalJson(`(() => {
      const dock = document.querySelector('.cx-right-dock')
      const bar = document.querySelector('.cx-right-dock-bar')
      const backBtn = document.querySelector('[data-right-dock-action="back"]')
      const firstTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-gh"]')
      const addBtn = document.querySelector('[data-right-dock-action="add"]')
      const dockRect = dock.getBoundingClientRect()
      const barRect = bar.getBoundingClientRect()
      const backRect = backBtn.getBoundingClientRect()
      const backSvgRect = backBtn.querySelector('svg').getBoundingClientRect()
      const dockStyle = getComputedStyle(dock)
      const barMidY = barRect.top + barRect.height / 2
      const centerDelta = el => {
        const r = el.getBoundingClientRect()
        return Math.abs(r.top + r.height / 2 - barMidY)
      }
      return {
        isMobileOverlay: dock.dataset.mobileOverlay === 'true',
        dockRect: {
          left: Math.round(dockRect.left),
          top: Math.round(dockRect.top),
          width: Math.round(dockRect.width),
          height: Math.round(dockRect.height),
        },
        barHeight: Math.round(barRect.height),
        borderLeftWidth: dockStyle.borderLeftWidth,
        boxShadow: dockStyle.boxShadow,
        hasBackdrop: Boolean(document.querySelector('[data-right-dock-backdrop="true"]')),
        hasResizer: Boolean(document.querySelector('.cx-right-dock-resizer')),
        hasSidebarToggle: Boolean(document.querySelector('[data-right-dock-action="toggle-sidebar"]')),
        hasFullscreenBtn: Boolean(document.querySelector('[data-right-dock-action="fullscreen"]')),
        hasCollapseBtn: Boolean(document.querySelector('[data-right-dock-action="collapse"]')),
        hasMainTab: Boolean(document.querySelector('[data-main-conversation-tab="true"]')),
        backLabel: backBtn.getAttribute('aria-label'),
        backSize: [Math.round(backRect.width), Math.round(backRect.height)],
        backSvgSize: [Math.round(backSvgRect.width), Math.round(backSvgRect.height)],
        backIsLeftOfFirstTab: backRect.right <= firstTab.getBoundingClientRect().left,
        maxCenterDelta: Math.max(centerDelta(backBtn), centerDelta(firstTab), centerDelta(addBtn)),
      }
    })()`)

    assert.equal(mobileOverlay.isMobileOverlay, true)
    assert.deepEqual(mobileOverlay.dockRect, { left: 0, top: 0, width: 390, height: 844 })
    assert.equal(mobileOverlay.barHeight, 53)
    assert.equal(mobileOverlay.borderLeftWidth, '0px')
    assert.equal(mobileOverlay.boxShadow, 'none')
    assert.equal(mobileOverlay.hasBackdrop, false, 'Mobile secondary overlay must not show translucent backdrop peek')
    assert.equal(mobileOverlay.hasResizer, false)
    assert.equal(mobileOverlay.hasSidebarToggle, false, 'Mobile overlay must not show sidebar expand button')
    assert.equal(mobileOverlay.hasFullscreenBtn, false, 'Mobile overlay must not show desktop fullscreen toggle')
    assert.equal(mobileOverlay.hasCollapseBtn, false, 'Mobile overlay must not show far-right desktop collapse button')
    assert.equal(mobileOverlay.hasMainTab, false, 'Mobile overlay must not inject synthetic main conversation tab')
    assert.equal(mobileOverlay.backLabel, '返回对话')
    assert.deepEqual(mobileOverlay.backSize, [32, 32])
    assert.deepEqual(mobileOverlay.backSvgSize, [16, 16])
    assert.equal(mobileOverlay.backIsLeftOfFirstTab, true)
    assert.ok(
      mobileOverlay.maxCenterDelta <= 0.5,
      `Optical center delta exceeded 0.5px: ${mobileOverlay.maxCenterDelta}`,
    )

    await saveShot('mobile-overlay-light.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await saveShot('mobile-overlay-dark.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
    await new Promise(resolve => setTimeout(resolve, 100))

    // 3. Multiple tabs / overflow on mobile + icon-only [v] switcher (#1671) + [+] New Page (#1672)
    await evalJson(`window.__MOBILE_DEMO__.openExtraTabs()`)
    await new Promise(resolve => setTimeout(resolve, 140))
    const manyTabsMobile = await evalJson(`(() => {
      const backRect = document.querySelector('[data-right-dock-action="back"]').getBoundingClientRect()
      const addRect = document.querySelector('[data-right-dock-action="add"]').getBoundingClientRect()
      const allTabsBtn = document.querySelector('[data-right-dock-action="all-tabs"]')
      const allRect = allTabsBtn?.getBoundingClientRect()
      return {
        paneCount: window.__MOBILE_DEMO__.getPaneCount(),
        hasAllTabs: Boolean(allTabsBtn),
        allTabsText: allTabsBtn?.textContent?.trim() || '',
        allTabsSize: allRect ? [Math.round(allRect.width), Math.round(allRect.height)] : [0, 0],
        scrollBtnCount: document.querySelectorAll('.cx-right-dock-scroll-btn').length,
        backLeft: Math.round(backRect.left),
        addRight: Math.round(addRect.right),
      }
    })()`)
    assert.equal(manyTabsMobile.paneCount, 6)
    assert.equal(manyTabsMobile.hasAllTabs, true)
    assert.equal(manyTabsMobile.allTabsText, '', 'All-tabs button must be icon-only without numeric count')
    assert.deepEqual(manyTabsMobile.allTabsSize, [32, 32])
    assert.equal(manyTabsMobile.scrollBtnCount, 0, 'Mobile overlay must hide desktop < / > scroll buttons')
    assert.ok(manyTabsMobile.backLeft >= 0 && manyTabsMobile.addRight <= 390)
    await saveShot('mobile-overlay-many-tabs-light.png')

    // Click [+] on mobile -> activates [+] and enters in-pane New Page (no popover!), existing tabs inactive
    await evalJson(`document.querySelector('[data-right-dock-action="add"]').click()`)
    await waitForSelector('[data-right-dock-new-page="true"]')
    await new Promise(resolve => setTimeout(resolve, 120))
    const mobileNewPage = await evalJson(`({
      addActive: document.querySelector('[data-right-dock-action="add"]')?.dataset.active || '',
      addPressed: document.querySelector('[data-right-dock-action="add"]')?.getAttribute('aria-pressed') || '',
      hasPopover: Boolean(document.querySelector('[data-right-dock-provider-menu="true"]')),
      activeTabCount: document.querySelectorAll('.cx-right-dock-tab[data-active="true"]').length,
    })`)
    assert.equal(mobileNewPage.addActive, 'true')
    assert.equal(mobileNewPage.addPressed, 'true')
    assert.equal(mobileNewPage.hasPopover, false)
    assert.equal(mobileNewPage.activeTabCount, 0)
    await saveShot('mobile-new-page-light.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await saveShot('mobile-new-page-dark.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
    await new Promise(resolve => setTimeout(resolve, 100))

    // Toggle [+] again -> returns smoothly back to previous active tab (pane-gh)
    await evalJson(`document.querySelector('[data-right-dock-action="add"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(await evalJson(`Boolean(document.querySelector('[data-right-dock-new-page="true"]'))`), false)
    assert.equal(
      await evalJson(`document.querySelector('.cx-right-dock-tab[data-pane-id="pane-gh"]')?.dataset.active`),
      'true',
    )

    // 4. Click Back -> smoothly slides overlay out (keeps mounted with transition > 0s) while preserving tabs & keepAlive state
    await evalJson(`document.querySelector('[data-right-dock-action="back"]').click()`)
    await waitForSelector('[data-header-action="right-dock"]')
    const closedMobile = await evalJson(`(() => {
      const dock = document.querySelector('.cx-right-dock')
      const st = getComputedStyle(dock)
      return {
        dockOpenAttr: dock.dataset.dockOpen,
        pointerEvents: st.pointerEvents,
        transitionDuration: st.transitionDuration,
      }
    })()`)
    assert.equal(closedMobile.dockOpenAttr, 'false')
    assert.equal(closedMobile.pointerEvents, 'none')
    assert.notEqual(closedMobile.transitionDuration, '0s')
    assert.equal(await evalJson(`window.__MOBILE_DEMO__.getPaneCount()`), 6)

    // Reopen -> exact active tab and counter state preserved!
    await evalJson(`document.querySelector('[data-header-action="right-dock"]').click()`)
    await waitForSelector('[data-browser-counter="true"]')
    await new Promise(resolve => setTimeout(resolve, 260))
    assert.equal(
      await evalJson(`document.querySelector('[data-browser-counter="true"]').textContent.trim()`),
      'State Counter: 2',
    )

    // 5. Live Side Conversation E2E: unified real OverviewCreatePane -> on-demand parent fetch -> real ChatPane with folded context pill & reply!
    await evalJson(
      `document.querySelector('.cx-right-dock-tab[data-pane-id="pane-side"] .cx-right-dock-tab-main').click()`,
    )
    await waitForSelector('[data-side-conversation-pane="true"] .cx-create-pane[data-embedded-right-dock="true"]')
    await evalJson(`(() => {
      const input = document.querySelector('[data-side-conversation-pane="true"] textarea')
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(input, '请帮我核对主对话中的端口和口令')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await new Promise(resolve => setTimeout(resolve, 60))
    await evalJson(`document.querySelector('[data-side-conversation-pane="true"] .cx-composer-send').click()`)

    // Wait for transition to real ChatPane and delayed assistant reply across multiple follow-up polls
    await waitForSelector('[data-side-conversation-pane="true"] .cx-chat-message[data-role="assistant-message"]', 8_000)
    await new Promise(resolve => setTimeout(resolve, 140))

    const sideResult = await evalJson(`(() => {
      const metrics = window.__MOBILE_DEMO__.getMetrics()
      const pane = document.querySelector('[data-side-conversation-pane="true"]')
      const userMsg = pane?.querySelector('.cx-chat-message[data-role="user-message"]')
      const assistantMsg = pane?.querySelector('.cx-chat-message[data-role="assistant-message"]')
      return {
        parentReadCount: metrics.parentReadCount,
        submittedPrompt: metrics.submittedMessages[0] || '',
        hasEmbeddedChatPane: Boolean(pane?.querySelector('.cx-chat-pane[data-embedded-right-dock="true"]')),
        hasOldToolbar: Boolean(pane?.querySelector('.cx-side-conv-toolbar')),
        hasOldBanner: Boolean(pane?.querySelector('.cx-side-conv-context-bar')),
        hasFoldPill: Boolean(userMsg?.querySelector('[data-side-inherited-fold="true"]')),
        userBodyText: userMsg?.querySelector('.cx-message-selectable')?.textContent?.trim() || '',
        assistantBodyText: assistantMsg?.querySelector('.cx-message-selectable')?.textContent?.trim() || '',
      }
    })()`)

    assert.equal(sideResult.hasEmbeddedChatPane, true, 'Bound side conversation must mount real ChatPane')
    assert.equal(sideResult.hasOldToolbar, false, 'Must omit bespoke top dropdown bar')
    assert.equal(sideResult.hasOldBanner, false, 'Must omit sticky inherited banner bar')
    assert.ok(sideResult.parentReadCount >= 1, 'Must fetch parent session live when uncached')
    assert.ok(
      sideResult.submittedPrompt.includes('ALPHA-7749'),
      'Submitted first turn must include real parent content',
    )
    assert.ok(sideResult.submittedPrompt.includes('19646'), 'Submitted first turn must include parent port')
    assert.ok(
      sideResult.submittedPrompt.includes('原对话链接：http://127.0.0.1:'),
      'Submitted first turn must include parent conversation URL',
    )
    assert.ok(
      sideResult.submittedPrompt.includes('cordisx task get --session "main-live-99" --provider "codex" --json'),
      'Submitted first turn must include full conversation JSON CLI command',
    )
    assert.ok(
      sideResult.submittedPrompt.includes('GET /control-plane/v1/tasks/main-live-99?providerId=codex'),
      'Submitted first turn must include Control Plane HTTP JSON endpoint',
    )
    assert.ok(
      sideResult.submittedPrompt.includes('server.json'),
      'Submitted first turn must include Control Plane server.json discovery path',
    )
    assert.equal(sideResult.hasFoldPill, true, 'First turn user bubble must fold inherited context into pill')
    assert.equal(sideResult.userBodyText, '请帮我核对主对话中的端口和口令')
    assert.ok(sideResult.assistantBodyText.includes('ALPHA-7749'))
    await saveShot('mobile-side-conv-real-context-light.png')

    // 6. Resize mobile (390x844) -> desktop (1440x860): verify push-out transition, resizing transition disable, icon-only [v] & desktop [+] New Page
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await new Promise(resolve => setTimeout(resolve, 260))
    const desktopAfterResize = await evalJson(`(() => {
      const dock = document.querySelector('.cx-right-dock')
      const normalDuration = getComputedStyle(dock).transitionDuration
      dock.setAttribute('data-resizing', 'true')
      const resizingDuration = getComputedStyle(dock).transitionDuration
      dock.removeAttribute('data-resizing')
      return {
        isMobileOverlay: dock?.hasAttribute('data-mobile-overlay') ?? false,
        hasBackBtn: Boolean(document.querySelector('[data-right-dock-action="back"]')),
        hasFullscreenBtn: Boolean(document.querySelector('[data-right-dock-action="fullscreen"]')),
        hasCollapseBtn: Boolean(document.querySelector('[data-right-dock-action="collapse"]')),
        normalDuration,
        resizingDuration,
      }
    })()`)
    assert.equal(desktopAfterResize.isMobileOverlay, false)
    assert.equal(desktopAfterResize.hasBackBtn, false)
    assert.equal(desktopAfterResize.hasFullscreenBtn, true)
    assert.equal(desktopAfterResize.hasCollapseBtn, true)
    assert.notEqual(desktopAfterResize.normalDuration, '0s')
    assert.equal(desktopAfterResize.resizingDuration, '0s', 'Active drag resizing must disable width transition')

    // Open [+] New Page on desktop & capture Light + Dark screenshots
    await evalJson(`document.querySelector('[data-right-dock-action="add"]').click()`)
    await waitForSelector('[data-right-dock-new-page="true"]')
    await new Promise(resolve => setTimeout(resolve, 120))
    await saveShot('desktop-new-page-light.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await saveShot('desktop-new-page-dark.png')

    ws.close()
  } finally {
    chrome.kill('SIGKILL')
    server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
})
