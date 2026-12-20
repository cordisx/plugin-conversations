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

async function buildIconStackHarness(workDir) {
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
export const Icon = ({ name, className, ...rest }) => (
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
    <svg viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d='M2.5 4.25C2.5 3.28 3.28 2.5 4.25 2.5H11.75C12.72 2.5 13.5 3.28 13.5 4.25V9.5C13.5 10.47 12.72 11.25 11.75 11.25H6.5L3.5 13.5V11.25H4.25C3.28 11.25 2.5 10.47 2.5 9.5V4.25Z' stroke='currentColor' strokeWidth='1.35' strokeLinejoin='round' />
    </svg>
  </span>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useEffect, useMemo, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { ConversationPaneDock } from ${p('src/conversation-pane-dock.tsx')}
import { createConversationPaneRegistry } from ${p('src/conversation-pane-contract.ts')}
import {
  readConversationsUiPreferences,
  setShowRightDockHideButton,
  writeConversationsUiPreferences,
} from ${p('src/conversations-ui-preferences.ts')}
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

const MDN_FAVICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#1f2937"/><path d="M3.2 11.8V4.2L6.2 9L9.2 4.2V11.8" stroke="#ffffff" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.6 4.2V11.8" stroke="#9ca3af" stroke-width="1.5" stroke-linecap="round"/></svg>',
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

const STACK_3_INCOGNITO = [
  { id: 'favicon', kind: 'favicon', label: 'MDN Web Docs', imageUrl: MDN_FAVICON, icon: 'globe' },
  { id: 'browser', kind: 'browser', label: 'Safari (无痕模式)', icon: 'safari' },
  { id: 'device', kind: 'device', label: 'Mac Studio', icon: 'desktop' },
]

const STACK_3_FIREFOX = [
  { id: 'favicon', kind: 'favicon', label: 'Firefox Dev', icon: 'globe' },
  { id: 'browser', kind: 'browser', label: 'Firefox', icon: 'firefox' },
  { id: 'device', kind: 'device', label: 'Linux Server', icon: 'server' },
]

function DemoApp() {
  const splitRef = useRef(null)
  const closeEventsRef = useRef([])
  const registry = useMemo(() => createConversationPaneRegistry({
    initialProviders: [
      {
        type: 'browser-cdp',
        title: '浏览器',
        icon: 'globe',
        group: 'browser',
        order: 10,
        supportsDetachHide: true,
        canDetachHide: pane => pane.params?.view !== 'manage' && pane.params?.supportsDetachHide !== false,
        onClosePane: (pane, mode) => {
          closeEventsRef.current.push({ paneId: pane.paneId, mode })
        },
        render: ({ pane }) => (
          <div style={{ padding: 20, fontSize: 13 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>{pane.title}</div>
            <div style={{ opacity: 0.72 }}>
              Layers: {(pane.iconStack ?? []).map(l => l.label).join(' → ')}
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
        render: () => <div style={{ padding: 20, fontSize: 13 }}>Side conversation fallback single icon</div>,
      },
    ],
  }), [])

  useEffect(() => {
    window.__ICON_STACK_DEMO__ = {
      getCloseEvents: () => [...closeEventsRef.current],
      setShowHideButton: visible => {
        writeConversationsUiPreferences(setShowRightDockHideButton(readConversationsUiPreferences(), visible))
      },
    }
  }, [])

  const controller = useRightPaneDock({
    registry,
    hostId: 'icon-stack-demo',
    activeConversationId: 'conv-stack-1',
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
      iconStack: STACK_3_INCOGNITO,
    })
    controller.openProvider('browser-cdp', {
      paneId: 'pane-ff',
      title: 'Firefox DevTools',
      iconStack: STACK_3_FIREFOX,
    })
    controller.openProvider('browser-cdp', {
      paneId: 'pane-manage',
      title: '设备与账号管理',
      params: { view: 'manage' },
    })
    controller.openProvider('side-conversation', {
      paneId: 'pane-side',
      title: '侧边对话',
    })
    controller.selectPane('pane-gh')
  }, [controller])

  return (
    <div className='demo-shell'>
      <div className='cx-chat-split-body' ref={splitRef}>
        <div className='cx-chat-split-primary'>
          <div className='cx-pane-header'>
            <div className='cx-header-identity'>
              <span style={{ fontWeight: 600, fontSize: 14 }}>右侧组合图标栈交互验证</span>
            </div>
          </div>
          <div style={{ padding: 24, fontSize: 13.5, opacity: 0.78, lineHeight: 1.7 }}>
            默认错开叠放：网站图标（最上层）→ 账号头像（匿名模式省略）→ 浏览器图标 → 设备图标；Hover 向右展开盖在标题上方，标签宽度零抖动。
          </div>
        </div>
        <ConversationPaneDock
          t={t}
          controller={controller}
          activeConversationId='conv-stack-1'
          narrow={false}
          splitContainerRef={splitRef}
          onSubmitReviewComment={async () => {}}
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
      --cx-right-dock-width: 680px;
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
    .demo-shell { display: flex; flex-direction: column; }
    .cx-right-dock { flex-basis: 680px !important; width: 680px !important; }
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

test('Headless Chrome 2x E2E: composite tab iconStack (4-layer + 3-layer incognito), hover expands rightward over title with 0px tab shift, and persists across reload', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-icon-stack-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildIconStackHarness(workDir)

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

    const shotDir = process.env.ICON_STACK_SHOT_DIR || process.env.RIGHT_DOCK_SHOT_DIR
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
      width: 1240,
      height: 520,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
    await waitForSelector('.cx-right-dock-tab[data-pane-id="pane-gh"] [data-icon-stack="true"]')
    // Wait for initial dock layout/fonts to settle across consecutive frames before measuring collapsed geometry.
    await evalJson(`new Promise(resolve => {
      let prev = null
      let stable = 0
      const start = performance.now()
      const step = () => {
        const ghTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-gh"]')
        const mdnTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-mdn"]')
        const dock = document.querySelector('.cx-right-dock-inner')
        const sig = ghTab && mdnTab && dock
          ? [
            Math.round(dock.getBoundingClientRect().left),
            Math.round(ghTab.getBoundingClientRect().width),
            Math.round(mdnTab.getBoundingClientRect().left),
          ].join(':')
          : ''
        if (sig && sig === prev) stable += 1
        else stable = 0
        prev = sig
        if (stable >= 4 || performance.now() - start >= 1500) {
          resolve()
          return
        }
        requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })`)

    // 1. Verify collapsed 4-layer stack (favicon -> account -> browser -> device) & 3-layer incognito stack (no account)
    const collapsed = await evalJson(`(() => {
      const ghTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-gh"]')
      const mdnTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-mdn"]')
      const ffTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-ff"]')
      const sideTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-side"]')
      const ghSlot = ghTab.querySelector('[data-icon-stack="true"]')
      const ghStack = ghTab.querySelector('.cx-right-dock-icon-stack')
      const ghTitle = ghTab.querySelector('.cx-right-dock-tab-title')
      const ghLayers = Array.from(ghTab.querySelectorAll('.cx-right-dock-icon-layer')).map(el => {
        const r = el.getBoundingClientRect()
        return {
          kind: el.dataset.iconLayerKind,
          brand: el.dataset.iconBrand || '',
          label: el.getAttribute('title'),
          zIndex: Number(getComputedStyle(el).zIndex),
          width: Math.round(r.width),
          height: Math.round(r.height),
          left: Math.round(r.left),
        }
      })
      const mdnLayers = Array.from(mdnTab.querySelectorAll('.cx-right-dock-icon-layer')).map(el => el.dataset.iconLayerKind)
      const mdnBrand = mdnTab.querySelector('[data-icon-layer-kind="browser"]')?.dataset.iconBrand || ''
      const ffBrand = ffTab.querySelector('[data-icon-layer-kind="browser"]')?.dataset.iconBrand || ''
      const dockInnerRect = document.querySelector('.cx-right-dock-inner').getBoundingClientRect()
      const ghFirstLayerRect = ghTab.querySelector('.cx-right-dock-icon-layer').getBoundingClientRect()
      const ghFirstImgRect = ghTab.querySelector('.cx-right-dock-icon-layer-img').getBoundingClientRect()
      return {
        dockInnerLeft: dockInnerRect.left,
        ghFirstLayerOffset: ghFirstLayerRect.left - dockInnerRect.left,
        ghFirstImgOffset: ghFirstImgRect.left - dockInnerRect.left,
        ghTabWidth: Math.round(ghTab.getBoundingClientRect().width),
        mdnTabLeft: Math.round(mdnTab.getBoundingClientRect().left),
        ghSlotWidth: Math.round(ghSlot.getBoundingClientRect().width),
        ghStackWidth: Math.round(ghStack.getBoundingClientRect().width),
        ghSlotCenterX: Math.round(ghSlot.getBoundingClientRect().left + ghSlot.getBoundingClientRect().width / 2),
        ghSlotCenterY: Math.round(ghSlot.getBoundingClientRect().top + ghSlot.getBoundingClientRect().height / 2),
        ghTitleLeft: Math.round(ghTitle.getBoundingClientRect().left),
        ghLayers,
        mdnLayers,
        mdnBrand,
        ffBrand,
        mdnSlotWidth: Math.round(mdnTab.querySelector('[data-icon-stack="true"]').getBoundingClientRect().width),
        sideHasStack: Boolean(sideTab.querySelector('[data-icon-stack="true"]')),
        sideHasFallbackIcon: Boolean(sideTab.querySelector('.cx-right-dock-tab-icon')),
      }
    })()`)

    assert.ok(
      Math.abs(collapsed.ghFirstLayerOffset - 16) <= 0.5,
      `Expected stacked first tab leading icon layer at 16px from dock inner left, got ${collapsed.ghFirstLayerOffset}px`,
    )
    assert.ok(
      Math.abs(collapsed.ghFirstImgOffset - 16) <= 0.5,
      `Expected stacked first tab favicon <img> at 16px from dock inner left, got ${collapsed.ghFirstImgOffset}px`,
    )

    assert.deepEqual(
      collapsed.ghLayers.map(l => l.kind),
      ['favicon', 'account', 'browser', 'device'],
    )
    assert.equal(collapsed.ghLayers[2].brand, 'chrome')
    assert.equal(collapsed.mdnBrand, 'safari')
    assert.equal(collapsed.ffBrand, 'firefox')
    assert.deepEqual(
      collapsed.ghLayers.map(l => l.zIndex),
      [4, 3, 2, 1],
    )
    assert.ok(collapsed.ghLayers.every(l => l.width === 16 && l.height === 16), JSON.stringify(collapsed.ghLayers))
    assert.equal(collapsed.ghSlotWidth, 37)
    // Staggered overlap: each subsequent layer shifts right by 7px (16 - 9 = 7)
    assert.equal(collapsed.ghLayers[1].left - collapsed.ghLayers[0].left, 7)
    assert.equal(collapsed.ghLayers[2].left - collapsed.ghLayers[1].left, 7)
    assert.equal(collapsed.ghLayers[3].left - collapsed.ghLayers[2].left, 7)
    // Incognito 3-layer stack omits account completely
    assert.deepEqual(collapsed.mdnLayers, ['favicon', 'browser', 'device'])
    assert.equal(collapsed.mdnSlotWidth, 30)
    // Side conversation keeps single fallback icon
    assert.equal(collapsed.sideHasStack, false)
    assert.equal(collapsed.sideHasFallbackIcon, true)

    await saveShot('icon-stack-collapsed-light.png')

    // 2. Hover the 4-layer icon stack -> expands rightward OVER the title with 0px tab-width shift!
    await cdp('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: collapsed.ghSlotCenterX,
      y: collapsed.ghSlotCenterY,
    })
    await new Promise(resolve => setTimeout(resolve, 260))

    const expanded = await evalJson(`(() => {
      const ghTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-gh"]')
      const mdnTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-mdn"]')
      const ghStack = ghTab.querySelector('.cx-right-dock-icon-stack')
      const ghTitle = ghTab.querySelector('.cx-right-dock-tab-title')
      const layerEls = Array.from(ghTab.querySelectorAll('.cx-right-dock-icon-layer'))
      const layers = layerEls.map(el => Math.round(el.getBoundingClientRect().left))
      const layerBorderWidths = layerEls.map(el => getComputedStyle(el).borderTopWidth)
      const stackBorderWidth = getComputedStyle(ghStack).borderTopWidth
      return {
        ghTabWidth: Math.round(ghTab.getBoundingClientRect().width),
        mdnTabLeft: Math.round(mdnTab.getBoundingClientRect().left),
        ghStackWidth: Math.round(ghStack.getBoundingClientRect().width),
        ghStackRight: Math.round(ghStack.getBoundingClientRect().right),
        ghTitleLeft: Math.round(ghTitle.getBoundingClientRect().left),
        layerStep: layers[1] - layers[0],
        layerBorderWidths,
        stackBorderWidth,
      }
    })()`)

    assert.equal(expanded.ghTabWidth, collapsed.ghTabWidth, 'Tab width must not shift on hover expansion')
    assert.equal(expanded.mdnTabLeft, collapsed.mdnTabLeft, 'Sibling tab must not shift on hover expansion')
    assert.ok(expanded.ghStackWidth >= 82, `Expected expanded stack >= 82px, got ${expanded.ghStackWidth}`)
    assert.ok(expanded.ghStackRight > expanded.ghTitleLeft + 24, 'Expanded stack must overlay rightward over title')
    assert.equal(expanded.layerStep, 20, 'Expanded layers should be 16px + 4px gap = 20px step')
    assert.equal(expanded.stackBorderWidth, '0px', 'Expanded icon tray must not add nested double border inside tab')
    assert.ok(
      expanded.layerBorderWidths.every(bw => bw === '0px'),
      `Individual icons must be borderless: ${JSON.stringify(expanded.layerBorderWidths)}`,
    )

    await saveShot('icon-stack-hover-expanded-light.png')

    // Capture Dark theme screenshots (expanded & collapsed)
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(resolve => setTimeout(resolve, 140))
    await saveShot('icon-stack-hover-expanded-dark.png')

    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 20, y: 20 })
    await new Promise(resolve => setTimeout(resolve, 260))
    await saveShot('icon-stack-collapsed-dark.png')

    // 3. Reload page -> verify 4-layer and 3-layer iconStack persisted cleanly in localStorage
    await cdp('Page.reload', { ignoreCache: false })
    await waitForSelector('.cx-right-dock-tab[data-pane-id="pane-gh"] .cx-right-dock-icon-layer')
    await new Promise(resolve => setTimeout(resolve, 150))
    const afterReload = await evalJson(`({
      ghCount: document.querySelectorAll('.cx-right-dock-tab[data-pane-id="pane-gh"] .cx-right-dock-icon-layer').length,
      mdnCount: document.querySelectorAll('.cx-right-dock-tab[data-pane-id="pane-mdn"] .cx-right-dock-icon-layer').length,
      ghFirstImg: document.querySelector('.cx-right-dock-tab[data-pane-id="pane-gh"] .cx-right-dock-icon-layer-img')?.getAttribute('src')?.startsWith('data:image/svg+xml') ?? false,
    })`)
    assert.equal(afterReload.ghCount, 4)
    assert.equal(afterReload.mdnCount, 3)
    assert.equal(afterReload.ghFirstImg, true)

    // 4. Verify Hide vs Close buttons on detachable browser-cdp tab ([×] then [🙈] on far right), context menu items, setting toggle, and onClosePane(pane, 'hide' | 'close')
    const detachButtons = await evalJson(`(() => {
      const ghTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-gh"]')
      const manageTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-manage"]')
      const sideTab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-side"]')
      const closeBtn = ghTab.querySelector('[data-tab-action="close"]')
      const hideBtn = ghTab.querySelector('[data-tab-action="hide"]')
      const closeRect = closeBtn.getBoundingClientRect()
      const hideRect = hideBtn.getBoundingClientRect()
      return {
        hasClose: Boolean(closeBtn),
        hasHide: Boolean(hideBtn),
        hideIsRightOfClose: hideRect.left > closeRect.left,
        manageHasClose: Boolean(manageTab.querySelector('[data-tab-action="close"]')),
        manageHasHide: Boolean(manageTab.querySelector('[data-tab-action="hide"]')),
        manageDetachable: manageTab.dataset.detachable ?? null,
        sideHasHide: Boolean(sideTab.querySelector('[data-tab-action="hide"]')),
      }
    })()`)
    assert.equal(detachButtons.hasClose, true)
    assert.equal(detachButtons.hasHide, true)
    assert.equal(detachButtons.hideIsRightOfClose, true, 'Hide button must sit strictly on the far right of Close')
    assert.equal(detachButtons.manageHasClose, true, 'Management tab must still render Close button')
    assert.equal(
      detachButtons.manageHasHide,
      false,
      'Management tab with canDetachHide=false must NOT render Hide button',
    )
    assert.equal(detachButtons.manageDetachable, null, 'Management tab must NOT set data-detachable')
    assert.equal(detachButtons.sideHasHide, false, 'Non-detachable tabs must not render Hide button')

    // Right-click menu on management tab omits Hide and shows simple Close
    await evalJson(`(() => {
      const tab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-manage"]')
      const r = tab.getBoundingClientRect()
      tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left + 40), clientY: Math.round(r.top + 16) }))
    })()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    const ctxManage = await evalJson(`({
      hasHideItem: Boolean(document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="hide"]')),
      closeText: document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="close"]')?.textContent ?? '',
    })`)
    assert.equal(ctxManage.hasHideItem, false, 'Management tab context menu must NOT show Hide item')
    assert.equal(ctxManage.closeText.includes('同时关闭真实窗口'), false, ctxManage.closeText)
    await evalJson(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await new Promise(resolve => setTimeout(resolve, 80))

    // Right-click menu on browser-cdp shows BOTH Hide (keep real window) and Close (close real window) with icons
    await evalJson(`(() => {
      const tab = document.querySelector('.cx-right-dock-tab[data-pane-id="pane-gh"]')
      const r = tab.getBoundingClientRect()
      tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left + 40), clientY: Math.round(r.top + 16) }))
    })()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    const ctxDetach = await evalJson(`({
      hideText: document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="hide"]')?.textContent ?? '',
      hideHasSvg: Boolean(document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="hide"] svg')),
      closeText: document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="close"]')?.textContent ?? '',
    })`)
    assert.ok(ctxDetach.hideText.includes('隐藏标签页'), ctxDetach.hideText)
    assert.equal(ctxDetach.hideHasSvg, true)
    assert.ok(ctxDetach.closeText.includes('关闭标签页'), ctxDetach.closeText)
    await evalJson(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await new Promise(resolve => setTimeout(resolve, 80))

    // Toggle setting showRightDockHideButton = false -> inline Hide icon disappears cleanly
    await evalJson(`window.__ICON_STACK_DEMO__.setShowHideButton(false)`)
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(
      await evalJson(`document.querySelectorAll('.cx-right-dock-tab [data-tab-action="hide"]').length`),
      0,
    )
    await saveShot('icon-stack-hide-btn-disabled-light.png')

    // Re-enable Hide button and test clicking Hide ('hide') vs Close ('close')
    await evalJson(`window.__ICON_STACK_DEMO__.setShowHideButton(true)`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await evalJson(
      `document.querySelector('.cx-right-dock-tab[data-pane-id="pane-ff"] [data-tab-action="hide"]').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 100))
    await evalJson(
      `document.querySelector('.cx-right-dock-tab[data-pane-id="pane-mdn"] [data-tab-action="close"]').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 100))
    const closeEvents = await evalJson(`window.__ICON_STACK_DEMO__.getCloseEvents()`)
    assert.deepEqual(closeEvents, [
      { paneId: 'pane-ff', mode: 'hide' },
      { paneId: 'pane-mdn', mode: 'close' },
    ])

    ws.close()
  } finally {
    chrome.kill('SIGKILL')
    server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
})
