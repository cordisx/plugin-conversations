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

async function buildFullscreenHarness(workDir) {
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
export const Icon = ({ name, className, ...rest }) => {
  const isSidebar = name === 'host:sidebar-collapse' || name === 'host:sidebar-expand'
  return (
    <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
      {isSidebar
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
import { RightDockToggleIcon } from ${p('src/conversation-pane-runtime-context.tsx')}
import { createConversationPaneRegistry } from ${p('src/conversation-pane-contract.ts')}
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
  { id: 'account', kind: 'account', label: '工作账号 (Alice)', imageUrl: ACCOUNT_AVATAR, initials: 'AL', icon: 'user' },
  { id: 'browser', kind: 'browser', label: 'Chrome', icon: 'chrome' },
  { id: 'device', kind: 'device', label: 'MacBook Pro', icon: 'laptop' },
]

const STACK_3_SAFARI = [
  { id: 'favicon', kind: 'favicon', label: 'MDN Web Docs', icon: 'globe' },
  { id: 'browser', kind: 'browser', label: 'Safari', icon: 'safari' },
  { id: 'device', kind: 'device', label: 'Mac Studio', icon: 'desktop' },
]

function DemoApp() {
  const splitRef = useRef(null)
  const [listCollapsed, setListCollapsed] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [fullscreenMainActive, setFullscreenMainActive] = useState(false)

  const registry = useMemo(() => createConversationPaneRegistry({
    initialProviders: [
      {
        type: 'browser-cdp',
        title: '浏览器',
        icon: 'globe',
        group: 'browser',
        order: 10,
        supportsDetachHide: true,
        render: ({ pane }) => (
          <div className='demo-browser-stage'>
            <div className='demo-browser-card'>
              <div className='demo-browser-title'>{pane.title}</div>
              <div className='demo-browser-sub'>Full-width browser canvas · keepAlive preserved</div>
            </div>
          </div>
        ),
      },
      {
        type: 'side-conversation',
        title: '侧边对话',
        icon: 'host:chat',
        group: 'builtin',
        order: 20,
        render: () => <div className='demo-browser-stage'>侧边对话内容</div>,
      },
    ],
  }), [])

  const controller = useRightPaneDock({
    registry,
    hostId: 'fullscreen-demo',
    activeConversationId: 'conv-main-1',
    narrow: false,
  })

  useEffect(() => {
    if (controller.visiblePanes.length > 0) return
    controller.openProvider('browser-cdp', {
      paneId: 'pane-gh',
      title: 'GitHub · cordisx/cordisx',
      iconStack: STACK_4_LAYERS,
    })
    controller.openProvider('browser-cdp', {
      paneId: 'pane-mdn',
      title: 'MDN Web Docs',
      iconStack: STACK_3_SAFARI,
    })
    controller.openProvider('side-conversation', {
      paneId: 'pane-side',
      title: '侧边对话',
    })
    controller.selectPane('pane-gh')
    // Start with dock closed to test expand -> split -> fullscreen -> collapse cycle
    controller.setOpen(false)
  }, [controller])

  useEffect(() => {
    if (!controller.open && fullscreen) {
      setFullscreen(false)
      setFullscreenMainActive(false)
    }
  }, [controller.open, fullscreen])

  const isFullscreen = fullscreen && controller.open
  const mainTitle = '设计右侧全屏标签页工作区'

  return (
    <div className='demo-shell' data-list-collapsed={listCollapsed ? 'true' : 'false'}>
      {!listCollapsed && (
        <aside className='demo-sidebar' data-demo-sidebar='true'>
          <div className='demo-sidebar-header'>
            <span className='demo-sidebar-title'>全部对话</span>
            <Button
              presentation='icon'
              variant='ghost'
              className='cx-icon-btn'
              data-sidebar-action='collapse'
              aria-label='折叠列表'
              onClick={() => setListCollapsed(true)}
            >
              <Icon name='host:sidebar-collapse' />
            </Button>
          </div>
          <div className='demo-sidebar-list'>
            <div className='demo-sidebar-item active'>{mainTitle}</div>
            <div className='demo-sidebar-item'>排查 LAN inflight 状态同步</div>
            <div className='demo-sidebar-item'>浏览器多账户标签栈规范</div>
          </div>
        </aside>
      )}
      <div
        className='cx-chat-split-body'
        ref={splitRef}
        data-right-dock-fullscreen={isFullscreen ? 'true' : undefined}
        data-right-dock-fullscreen-main={isFullscreen && fullscreenMainActive ? 'true' : undefined}
      >
        <div className='cx-chat-split-primary'>
          <header className='cx-pane-header'>
            <div className='cx-header-identity'>
              {listCollapsed && (
                <Button
                  presentation='icon'
                  variant='ghost'
                  className='cx-icon-btn'
                  data-header-action='expand-sidebar'
                  aria-label='展开列表'
                  onClick={() => setListCollapsed(false)}
                >
                  <Icon name='host:sidebar-expand' />
                </Button>
              )}
              <span className='demo-header-title'>{mainTitle}</span>
            </div>
            <div className='cx-header-actions'>
              {!controller.open && (
                <Button
                  variant='ghost'
                  presentation='icon'
                  className='cx-icon-btn cx-header-right-dock-btn'
                  data-header-action='right-dock'
                  aria-label={t('right.dock.open')}
                  title={t('right.dock.open')}
                  onClick={controller.toggleOpen}
                >
                  <RightDockToggleIcon />
                </Button>
              )}
            </div>
          </header>
          <div className='demo-chat-body' data-main-chat-body='true'>
            <div className='demo-msg demo-msg-user'>
              能不能把右侧预览区支持一键全屏展开？全屏时把主对话变成第一个标签，并且把左侧对话列表按钮挪到标签栏最左侧？
            </div>
            <div className='demo-msg demo-msg-assistant'>
              已实现：展开右侧栏时自动隐藏左侧重复的展开按钮；展开/收起统一使用 PanelRight 图标；全屏模式下主对话保留在第一个不可关闭标签，零卸载切换。
            </div>
          </div>
        </div>
        <ConversationPaneDock
          t={t}
          controller={controller}
          activeConversationId='conv-main-1'
          narrow={false}
          splitContainerRef={splitRef}
          onSubmitReviewComment={async () => {}}
          fullscreen={isFullscreen}
          fullscreenMainActive={fullscreenMainActive}
          mainTabTitle={mainTitle}
          onToggleFullscreen={() => {
            setFullscreen(prev => {
              const next = !prev
              setFullscreenMainActive(false)
              return next
            })
          }}
          onSelectMainTab={() => setFullscreenMainActive(true)}
          onSelectRightPane={paneId => {
            setFullscreenMainActive(false)
            controller.selectPane(paneId)
          }}
          showSidebarToggle={isFullscreen && listCollapsed}
          sidebarCollapsed={listCollapsed}
          onToggleSidebar={() => setListCollapsed(prev => !prev)}
        />
      </div>
    </div>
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
      --cx-right-dock-width: 560px;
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
    .demo-shell { display: flex; flex-direction: row; overflow: hidden; }
    .demo-sidebar {
      flex: 0 0 248px; width: 248px; height: 100%;
      border-right: 1px solid color-mix(in srgb, var(--cx-text) 10%, transparent);
      display: flex; flex-direction: column;
      background: color-mix(in srgb, var(--cx-text) 2%, var(--cx-surface));
    }
    .demo-sidebar-header {
      height: 53px; padding: 0 12px; display: flex; align-items: center; justify-content: space-between;
      border-bottom: 1px solid color-mix(in srgb, var(--cx-text) 10%, transparent);
    }
    .demo-sidebar-title { font-size: 13px; font-weight: 600; }
    .demo-sidebar-list { padding: 8px; display: flex; flex-direction: column; gap: 4px; }
    .demo-sidebar-item {
      padding: 8px 10px; border-radius: 8px; font-size: 13px; color: var(--cx-muted);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .demo-sidebar-item.active {
      background: color-mix(in srgb, var(--cx-text) 7%, transparent);
      color: var(--cx-text); font-weight: 500;
    }
    .cx-pane-header {
      height: 53px; min-height: 53px; padding: 0 14px;
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      border-bottom: 1px solid color-mix(in srgb, var(--cx-text) 10%, transparent);
    }
    .cx-header-identity { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .demo-header-title { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cx-header-actions { display: flex; align-items: center; gap: 6px; }
    .cx-icon-btn {
      width: 32px; height: 32px; min-width: 32px; min-height: 32px; padding: 0;
      border-radius: 8px; display: inline-flex; align-items: center; justify-content: center;
    }
    .cx-icon-btn svg { width: 16px; height: 16px; }
    .demo-chat-body { padding: 24px 28px; display: flex; flex-direction: column; gap: 14px; overflow: auto; flex: 1; }
    .demo-msg {
      max-width: 680px; padding: 12px 16px; border-radius: 12px; font-size: 13.5px; line-height: 1.6;
    }
    .demo-msg-user {
      align-self: flex-end; background: color-mix(in srgb, var(--cx-text) 7%, transparent);
    }
    .demo-msg-assistant {
      align-self: flex-start; border: 1px solid color-mix(in srgb, var(--cx-text) 10%, transparent);
    }
    .demo-browser-stage {
      height: 100%; padding: 24px; display: flex; align-items: flex-start; justify-content: center;
    }
    .demo-browser-card {
      width: 100%; max-width: 820px; padding: 20px 24px; border-radius: 12px;
      border: 1px solid color-mix(in srgb, var(--cx-text) 10%, transparent);
      background: color-mix(in srgb, var(--cx-text) 2%, var(--cx-surface));
    }
    .demo-browser-title { font-size: 15px; font-weight: 600; margin-bottom: 6px; }
    .demo-browser-sub { font-size: 13px; color: var(--cx-muted); }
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

test('Headless Chrome 2x E2E: right dock hides duplicate toggle, unifies PanelRight icon, enters/exits fullscreen tab workspace with far-left sidebar toggle & first non-closable main conversation tab', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-right-dock-fullscreen-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildFullscreenHarness(workDir)

  const server = http.createServer(async (req, res) => {
    const reqPath = req.url === '/' ? '/index.html' : req.url
    const target = path.join(outDir, path.basename(reqPath))
    try {
      const data = await readFile(target)
      const mime = target.endsWith('.js')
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

    const shotDir = process.env.RIGHT_DOCK_FULLSCREEN_SHOT_DIR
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

    await cdp('Page.enable')
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 760,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
    await waitForSelector('[data-header-action="right-dock"]')
    await new Promise(resolve => setTimeout(resolve, 140))

    // 1. Closed dock: capture expand icon signature & click to open
    const expandIcon = await evalJson(`(() => {
      const btn = document.querySelector('[data-header-action="right-dock"]')
      return {
        width: Math.round(btn.getBoundingClientRect().width),
        height: Math.round(btn.getBoundingClientRect().height),
        svg: btn.querySelector('svg').innerHTML.trim(),
      }
    })()`)
    assert.equal(expandIcon.width, 32)
    assert.equal(expandIcon.height, 32)

    await evalJson(`document.querySelector('[data-header-action="right-dock"]').click()`)
    await waitForSelector('.cx-right-dock-tab[data-pane-id="pane-gh"]')
    await new Promise(resolve => setTimeout(resolve, 160))

    // 2. Split expanded: no duplicate left toggle, identical PanelRight icon on collapse, fullscreen button present
    const splitMetrics = await evalJson(`(() => {
      const leftToggle = document.querySelector('[data-header-action="right-dock"]')
      const collapseBtn = document.querySelector('[data-right-dock-action="collapse"]')
      const fullscreenBtn = document.querySelector('[data-right-dock-action="fullscreen"]')
      const addBtn = document.querySelector('[data-right-dock-action="add"]')
      const leftHeader = document.querySelector('.cx-pane-header').getBoundingClientRect()
      const rightBar = document.querySelector('.cx-right-dock-bar').getBoundingClientRect()
      const resizer = document.querySelector('.cx-right-dock-resizer').getBoundingClientRect()
      const fsSvg = fullscreenBtn.querySelector('svg').getBoundingClientRect()
      return {
        hasDuplicateLeftToggle: Boolean(leftToggle),
        collapseSvg: collapseBtn.querySelector('svg').innerHTML.trim(),
        addRight: addBtn.getBoundingClientRect().right,
        fsLeft: fullscreenBtn.getBoundingClientRect().left,
        fsRight: fullscreenBtn.getBoundingClientRect().right,
        fsWidth: Math.round(fullscreenBtn.getBoundingClientRect().width),
        fsHeight: Math.round(fullscreenBtn.getBoundingClientRect().height),
        fsSvgSize: [Math.round(fsSvg.width), Math.round(fsSvg.height)],
        collapseLeft: collapseBtn.getBoundingClientRect().left,
        leftHeaderHeight: Math.round(leftHeader.height),
        rightBarHeight: Math.round(rightBar.height),
        hairlineDelta: Math.abs(leftHeader.bottom - rightBar.bottom),
        resizerWidth: Math.round(resizer.width),
        hasSidebarToggleInBar: Boolean(document.querySelector('[data-right-dock-action="toggle-sidebar"]')),
        hasMainTab: Boolean(document.querySelector('[data-main-conversation-tab="true"]')),
      }
    })()`)
    assert.equal(splitMetrics.hasDuplicateLeftToggle, false)
    assert.equal(splitMetrics.collapseSvg, expandIcon.svg, 'Expand and Collapse must share identical PanelRight SVG')
    assert.equal(splitMetrics.fsWidth, 32)
    assert.equal(splitMetrics.fsHeight, 32)
    assert.deepEqual(splitMetrics.fsSvgSize, [16, 16])
    assert.ok(splitMetrics.addRight <= splitMetrics.fsLeft && splitMetrics.fsRight <= splitMetrics.collapseLeft)
    assert.equal(splitMetrics.leftHeaderHeight, 53)
    assert.equal(splitMetrics.rightBarHeight, 53)
    assert.ok(splitMetrics.hairlineDelta <= 1)
    assert.equal(splitMetrics.resizerWidth, 1)
    assert.equal(splitMetrics.hasSidebarToggleInBar, false)
    assert.equal(splitMetrics.hasMainTab, false)

    await saveShot('split-expanded-light.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await saveShot('split-expanded-dark.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
    await new Promise(resolve => setTimeout(resolve, 100))

    // 3. Enter Fullscreen mode -> unified full-width multi-tab workspace
    await evalJson(`document.querySelector('[data-right-dock-action="fullscreen"]').click()`)
    await waitForSelector('[data-right-dock-fullscreen="true"] [data-main-conversation-tab="true"]')
    await new Promise(resolve => setTimeout(resolve, 160))

    // With left sidebar open, no duplicate sidebar toggle appears in .cx-right-dock-bar
    const fsWithSidebarOpen = await evalJson(`(() => {
      const splitBody = document.querySelector('.cx-chat-split-body')
      const dock = document.querySelector('.cx-right-dock')
      const dockInner = document.querySelector('.cx-right-dock-inner')
      const mainTab = document.querySelector('[data-main-conversation-tab="true"]')
      const mainTabIcon = mainTab.querySelector('.cx-right-dock-tab-icon')
      const firstRightTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-gh"]')
      const primary = document.querySelector('.cx-chat-split-primary')
      return {
        hasResizer: Boolean(document.querySelector('.cx-right-dock-resizer')),
        splitWidth: Math.round(splitBody.getBoundingClientRect().width),
        dockWidth: Math.round(dock.getBoundingClientRect().width),
        hasDuplicateSidebarBtn: Boolean(document.querySelector('[data-right-dock-action="toggle-sidebar"]')),
        mainTabIconOffset: mainTabIcon.getBoundingClientRect().left - dockInner.getBoundingClientRect().left,
        mainTabRight: Math.round(mainTab.getBoundingClientRect().right),
        mainTabText: mainTab.textContent.trim(),
        mainTabHasClose: Boolean(mainTab.querySelector('[data-tab-action="close"]')),
        mainTabHasHide: Boolean(mainTab.querySelector('[data-tab-action="hide"]')),
        firstRightTabLeft: Math.round(firstRightTab.getBoundingClientRect().left),
        primaryDisplay: getComputedStyle(primary).display,
      }
    })()`)
    assert.equal(fsWithSidebarOpen.hasResizer, false)
    assert.ok(Math.abs(fsWithSidebarOpen.splitWidth - fsWithSidebarOpen.dockWidth) <= 1)
    assert.equal(
      fsWithSidebarOpen.hasDuplicateSidebarBtn,
      false,
      'Must not render duplicate sidebar toggle in tab bar while left sidebar header is visible',
    )
    assert.ok(
      Math.abs(fsWithSidebarOpen.mainTabIconOffset - 16) <= 0.5,
      `Expected fullscreen main tab icon at 16px from dock inner left, got ${fsWithSidebarOpen.mainTabIconOffset}px`,
    )
    assert.ok(fsWithSidebarOpen.mainTabRight <= fsWithSidebarOpen.firstRightTabLeft)
    assert.equal(fsWithSidebarOpen.mainTabText, '设计右侧全屏标签页工作区')
    assert.equal(fsWithSidebarOpen.mainTabHasClose, false)
    assert.equal(fsWithSidebarOpen.mainTabHasHide, false)
    assert.equal(fsWithSidebarOpen.primaryDisplay, 'none')

    await saveShot('fullscreen-browser-tab-sidebar-open-light.png')

    // Collapse left sidebar -> far-left [◧] button appears at the FAR LEFT of .cx-right-dock-bar!
    await evalJson(`document.querySelector('[data-sidebar-action="collapse"]').click()`)
    await waitForSelector('[data-right-dock-action="toggle-sidebar"]')
    await new Promise(resolve => setTimeout(resolve, 140))

    const fsMetrics = await evalJson(`(() => {
      const bar = document.querySelector('.cx-right-dock-bar')
      const sidebarBtn = document.querySelector('[data-right-dock-action="toggle-sidebar"]')
      const mainTab = document.querySelector('[data-main-conversation-tab="true"]')
      const firstRightTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-gh"]')
      const addBtn = document.querySelector('[data-right-dock-action="add"]')
      const fsBtn = document.querySelector('[data-right-dock-action="fullscreen"]')
      const collapseBtn = document.querySelector('[data-right-dock-action="collapse"]')
      const barRect = bar.getBoundingClientRect()
      const barMidY = barRect.top + barRect.height / 2
      const centerDelta = el => {
        const r = el.getBoundingClientRect()
        return Math.abs(r.top + r.height / 2 - barMidY)
      }
      return {
        barWidth: Math.round(barRect.width),
        sidebarSvgOffset: sidebarBtn.querySelector('svg').getBoundingClientRect().left - document.querySelector('.cx-right-dock-inner').getBoundingClientRect().left,
        sidebarBtnRight: Math.round(sidebarBtn.getBoundingClientRect().right),
        sidebarBtnSize: [
          Math.round(sidebarBtn.getBoundingClientRect().width),
          Math.round(sidebarBtn.getBoundingClientRect().height),
        ],
        sidebarSvgSize: [
          Math.round(sidebarBtn.querySelector('svg').getBoundingClientRect().width),
          Math.round(sidebarBtn.querySelector('svg').getBoundingClientRect().height),
        ],
        expandedAttr: sidebarBtn.getAttribute('aria-expanded'),
        mainTabLeft: Math.round(mainTab.getBoundingClientRect().left),
        maxCenterDelta: Math.max(
          centerDelta(sidebarBtn),
          centerDelta(mainTab),
          centerDelta(firstRightTab),
          centerDelta(addBtn),
          centerDelta(fsBtn),
          centerDelta(collapseBtn),
        ),
      }
    })()`)
    assert.equal(fsMetrics.barWidth, 1440)
    assert.equal(fsMetrics.expandedAttr, 'false')
    assert.deepEqual(fsMetrics.sidebarBtnSize, [32, 32])
    assert.deepEqual(fsMetrics.sidebarSvgSize, [16, 16])
    assert.ok(
      Math.abs(fsMetrics.sidebarSvgOffset - 16) <= 0.5,
      `Expected fullscreen sidebar toggle icon at 16px from dock inner left, got ${fsMetrics.sidebarSvgOffset}px`,
    )
    assert.ok(fsMetrics.sidebarBtnRight <= fsMetrics.mainTabLeft, 'Sidebar toggle must sit to the left of main tab')
    assert.ok(fsMetrics.maxCenterDelta <= 0.5, `Optical center delta exceeded 0.5px: ${fsMetrics.maxCenterDelta}`)

    await saveShot('fullscreen-browser-tab-light.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await saveShot('fullscreen-browser-tab-dark.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
    await new Promise(resolve => setTimeout(resolve, 100))

    // 4. Click first main conversation tab -> full-width ChatPane with NO double header
    await evalJson(`document.querySelector('[data-main-conversation-tab="true"] .cx-right-dock-tab-main').click()`)
    await waitForSelector('[data-right-dock-fullscreen-main="true"]')
    await new Promise(resolve => setTimeout(resolve, 140))

    const mainActiveMetrics = await evalJson(`(() => {
      const mainTab = document.querySelector('[data-main-conversation-tab="true"]')
      const primary = document.querySelector('.cx-chat-split-primary')
      const header = document.querySelector('.cx-pane-header')
      const stage = document.querySelector('.cx-right-dock-stage')
      const bar = document.querySelector('.cx-right-dock-bar')
      const chatBody = document.querySelector('[data-main-chat-body="true"]')
      return {
        mainTabActive: mainTab.dataset.active,
        primaryDisplay: getComputedStyle(primary).display,
        primaryWidth: Math.round(primary.getBoundingClientRect().width),
        barWidth: Math.round(bar.getBoundingClientRect().width),
        headerDisplay: getComputedStyle(header).display,
        stageDisplay: getComputedStyle(stage).display,
        chatBodyTop: Math.round(chatBody.getBoundingClientRect().top),
        barBottom: Math.round(bar.getBoundingClientRect().bottom),
      }
    })()`)
    assert.equal(mainActiveMetrics.mainTabActive, 'true')
    assert.notEqual(mainActiveMetrics.primaryDisplay, 'none')
    assert.ok(Math.abs(mainActiveMetrics.primaryWidth - mainActiveMetrics.barWidth) <= 1)
    assert.equal(
      mainActiveMetrics.headerDisplay,
      'none',
      'Primary pane header must hide in fullscreen to prevent double header',
    )
    assert.equal(mainActiveMetrics.stageDisplay, 'none')
    assert.ok(Math.abs(mainActiveMetrics.chatBodyTop - mainActiveMetrics.barBottom) <= 1)

    await saveShot('fullscreen-main-chat-light.png')

    // 5. Expand left Conversations sidebar directly from far-left [◧] button on .cx-right-dock-bar
    await evalJson(`document.querySelector('[data-right-dock-action="toggle-sidebar"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 120))
    assert.equal(await evalJson(`Boolean(document.querySelector('[data-demo-sidebar="true"]'))`), true)
    assert.equal(await evalJson(`Boolean(document.querySelector('[data-right-dock-action="toggle-sidebar"]'))`), false)

    // 6. Press Escape -> exits fullscreen cleanly & restores split view; collapse restores left header button
    await evalJson(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await new Promise(resolve => setTimeout(resolve, 140))
    const afterEsc = await evalJson(`({
      isFullscreen: document.querySelector('.cx-chat-split-body').hasAttribute('data-right-dock-fullscreen'),
      hasResizer: Boolean(document.querySelector('.cx-right-dock-resizer')),
      headerDisplay: getComputedStyle(document.querySelector('.cx-pane-header')).display,
      hasDuplicateLeftToggle: Boolean(document.querySelector('[data-header-action="right-dock"]')),
    })`)
    assert.equal(afterEsc.isFullscreen, false)
    assert.equal(afterEsc.hasResizer, true)
    assert.notEqual(afterEsc.headerDisplay, 'none')
    assert.equal(afterEsc.hasDuplicateLeftToggle, false)

    // Collapse dock -> left header toggle button reappears
    await evalJson(`document.querySelector('[data-right-dock-action="collapse"]').click()`)
    await waitForSelector('[data-header-action="right-dock"]')
    assert.equal(await evalJson(`Boolean(document.querySelector('[data-header-action="right-dock"]'))`), true)

    ws.close()
  } finally {
    chrome.kill('SIGKILL')
    server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
})
