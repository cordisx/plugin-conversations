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

async function buildNewPageHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
const ICON_PATHS = {
  'host:chat': 'M2.5 4.25C2.5 3.28 3.28 2.5 4.25 2.5H11.75C12.72 2.5 13.5 3.28 13.5 4.25V9.5C13.5 10.47 12.72 11.25 11.75 11.25H6.5L3.5 13.5V11.25H4.25C3.28 11.25 2.5 10.47 2.5 9.5V4.25Z',
}
export const Icon = ({ name, className, ...rest }) => (
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
    <svg viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d={ICON_PATHS[name] ?? 'M2.5 3.5h11v9h-11z'} stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' strokeLinejoin='round' />
    </svg>
  </span>
)
export const SearchField = ({ value, onChange, className, placeholder, 'aria-label': ariaLabel, ...rest }) => (
  <span className={['cxh-search-field', className].filter(Boolean).join(' ')} {...rest}>
    <span className='cxh-search-icon' aria-hidden='true'>
      <svg viewBox='0 0 16 16' fill='none'>
        <circle cx='7.25' cy='7.25' r='4.5' stroke='currentColor' strokeWidth='1.35' />
        <path d='M10.75 10.75L13.5 13.5' stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' />
      </svg>
    </span>
    <input
      type='search'
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value ?? ''}
      onChange={e => onChange?.(e.target.value)}
    />
  </span>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ConversationPaneNewPage } from ${p('src/conversation-pane-new-page.tsx')}
import { messages } from ${p('src/locales.ts')}
import ${p('src/conversation-pane-new-page.css')}

const dict = messages(0)
const t = key => dict[key] ?? key

const makeThumb = (bg, accent, label) =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="84" viewBox="0 0 128 84">' +
    '<rect width="128" height="84" rx="6" fill="' + bg + '"/>' +
    '<rect x="8" y="8" width="112" height="10" rx="3" fill="' + accent + '" opacity="0.22"/>' +
    '<rect x="8" y="24" width="76" height="8" rx="3" fill="' + accent + '" opacity="0.52"/>' +
    '<rect x="8" y="38" width="96" height="6" rx="2.5" fill="' + accent + '" opacity="0.28"/>' +
    '<rect x="8" y="50" width="84" height="6" rx="2.5" fill="' + accent + '" opacity="0.2"/>' +
    '<text x="10" y="74" font-size="9.5" font-family="sans-serif" fill="' + accent + '">' + label + '</text>' +
    '</svg>',
  )

const makeFavicon = (bg, fg, ch) =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">' +
    '<rect width="32" height="32" rx="7" fill="' + bg + '"/>' +
    '<text x="16" y="21" text-anchor="middle" font-size="14" font-weight="700" font-family="sans-serif" fill="' + fg + '">' + ch + '</text>' +
    '</svg>',
  )

const AVATAR_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44">' +
    '<rect width="44" height="44" rx="22" fill="#334155"/>' +
    '<text x="22" y="27" text-anchor="middle" font-size="15" font-weight="600" font-family="sans-serif" fill="#f8fafc">FZ</text>' +
    '</svg>',
  )

const BROWSER_PALETTES = [
  ['#0f172a', '#93c5fd', 'GitHub PR'],
  ['#1e1b4b', '#c7d2fe', 'Figma UI'],
  ['#18181b', '#e4e4e7', 'CordisX Docs'],
  ['#172554', '#bae6fd', 'Linear Board'],
  ['#14532d', '#bbf7d0', 'Grafana Live'],
  ['#3b0764', '#e9d5ff', 'Sentry Trace'],
]

const BROWSER_TABS = Array.from({ length: 28 }, (_, idx) => {
  const n = idx + 1
  const [bg, accent, label] = BROWSER_PALETTES[idx % BROWSER_PALETTES.length]
  const isDocs = idx < 16
  return {
    id: 'tab-' + n,
    paneType: 'browser-cdp',
    title: isDocs
      ? 'CordisX PR #' + (120 + n) + ' — Layout & Grid Polish'
      : 'Dashboard View #' + n + ' · Staging Metrics',
    subtitle: isDocs
      ? 'https://github.com/cordisx/plugin-conversations/pull/' + (120 + n)
      : 'https://staging.cordisx.dev/metrics/panel-' + n,
    ...(idx % 4 === 3
      ? { faviconUrl: makeFavicon(bg, accent, label.slice(0, 1)) }
      : { thumbnailDataUrl: makeThumb(bg, accent, label + ' #' + n) }),
    ...(idx % 3 === 0 ? { accountAvatarUrl: AVATAR_SVG } : idx % 3 === 1 ? { accountInitials: 'CX' } : {}),
    params: { targetId: 't-' + n },
  }
})

const DESKTOP_WINDOWS = Array.from({ length: 20 }, (_, idx) => {
  const n = idx + 1
  const apps = ['VS Code', 'Figma', 'Ghostty', 'Xcode', 'Simulator', 'Slack']
  const app = apps[idx % apps.length]
  return {
    id: 'win-' + n,
    paneType: 'desktop-cua',
    title: app + ' — Workspace Window #' + n,
    subtitle: app + ' · MacBook Pro Display',
    thumbnailDataUrl: makeThumb('#1f2937', '#d1d5db', app + ' #' + n),
    ...(idx % 2 === 0 ? { accountInitials: app.slice(0, 2).toUpperCase() } : {}),
    params: { windowId: 'w-' + n },
  }
})

const PROVIDERS = [
  {
    type: 'side-conversation',
    title: '侧边对话',
    icon: 'host:chat',
    group: 'builtin',
    order: 10,
    render: () => null,
  },
  {
    type: 'browser-cdp',
    title: '浏览器',
    icon: 'globe',
    group: 'browser',
    order: 20,
    supportsRemoteNode: true,
    listLaunchTargets: async () => [
      { id: 'local', title: '本机 · MacBook Pro', order: 10, items: BROWSER_TABS },
    ],
    render: () => null,
  },
  {
    type: 'desktop-cua',
    title: '桌面应用',
    icon: 'monitor',
    group: 'device',
    order: 30,
    supportsRemoteNode: true,
    listLaunchTargets: async () => [
      { id: 'local', title: '本机 · MacBook Pro', order: 10, items: DESKTOP_WINDOWS },
    ],
    render: () => null,
  },
  {
    type: 'mobile-adb',
    title: '安卓手机',
    icon: 'host:smartphone',
    group: 'device',
    order: 40,
    supportsRemoteNode: true,
    listLaunchTargets: async () => [
      {
        id: 'setup',
        title: '安卓手机',
        order: 10,
        items: [
          {
            id: 'mobile-setup',
            paneType: 'mobile-adb',
            title: '启用安卓手机能力',
            subtitle: '在节点设置中开启安卓调试权限后，即可观察并操控已连接的手机。点击前往设置 →',
            navigatePath: '/manager/mesh/nodes',
            params: {},
          },
        ],
      },
    ],
    render: () => null,
  },
]

function DockFrame({ width, height = 780, label }) {
  return (
    <div className='demo-col' data-frame-width={width} style={{ width }}>
      {label && <div className='demo-caption'>{label}</div>}
      <div className='demo-dock-shell' style={{ height }}>
        <ConversationPaneNewPage
          t={t}
          locale='zh-CN'
          active={true}
          providers={PROVIDERS}
          onOpenProvider={() => {}}
          onOpenSideBrowse={() => {}}
          onOpenLaunchTarget={() => {}}
          onNavigatePath={() => {}}
          onOpenUrl={() => {}}
        />
      </div>
    </div>
  )
}

function App() {
  const [mode, setMode] = useState('single')
  const [width, setWidth] = useState(900)
  const [height, setHeight] = useState(780)

  useEffect(() => {
    window.__newPageHarness = {
      setTheme: theme => { document.documentElement.dataset.theme = theme },
      setView: next => {
        if (next.mode !== undefined) setMode(next.mode)
        if (next.width !== undefined) setWidth(next.width)
        if (next.height !== undefined) setHeight(next.height)
      },
    }
  }, [])

  if (mode === 'narrow-pair') {
    return (
      <div className='demo-stage-pair'>
        <DockFrame width={460} height={820} label='Right Dock · 460px (1-column compact + per-group scroll)' />
        <DockFrame width={620} height={820} label='Right Dock · 620px (2-column compact + per-group scroll)' />
      </div>
    )
  }

  return (
    <div className='demo-stage-single'>
      <DockFrame width={width} height={height} label={width >= 800 ? 'Right Dock · ' + width + 'px (3-column compact grid + per-group scroll + lazy-load)' : ''} />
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
    `<!doctype html><html lang="zh-CN" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
      :root {
        --cx-column-inset: 12px;
        --cx-action-radius: 8px;
      }
      :root[data-theme="dark"] {
        color-scheme: dark;
        --cx-surface: #141518;
        --cx-surface-raised: #1c1e23;
        --cx-border: rgba(255, 255, 255, 0.11);
        --cx-text: #f3f4f6;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(255, 255, 255, 0.08);
        --cx-focus: #f3f4f6;
        --cx-primary: #f3f4f6;
        background: #0c0d10;
        color: #f3f4f6;
      }
      :root[data-theme="light"] {
        color-scheme: light;
        --cx-surface: #ffffff;
        --cx-surface-raised: #f7f7f9;
        --cx-border: rgba(15, 23, 42, 0.11);
        --cx-text: #111827;
        --cx-muted: #6b7280;
        --cx-hover: rgba(15, 23, 42, 0.06);
        --cx-focus: #111827;
        --cx-primary: #111827;
        background: #eef1f5;
        color: #111827;
      }
      .demo-stage-pair, .demo-stage-single { display: flex; gap: 20px; padding: 18px 22px; box-sizing: border-box; align-items: flex-start; justify-content: center; }
      .demo-col { display: flex; flex-direction: column; gap: 8px; flex: 0 0 auto; }
      .demo-caption { font-size: 12px; font-weight: 600; color: var(--cx-muted); padding-inline: 2px; }
      .demo-dock-shell { display: flex; flex-direction: column; border: 1px solid var(--cx-border); border-radius: 12px; background: var(--cx-surface); overflow: hidden; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.22); }
      .cxr-ui-icon { display: inline-flex; align-items: center; justify-content: center; }
      .cxr-ui-icon svg { width: 100%; height: 100%; display: block; }
      .cxh-search-field { display: flex; width: 100%; min-width: 0; height: 36px; flex: none; align-items: center; color: var(--cx-text); font: 13px/1.45 inherit; border: 1px solid transparent; border-radius: 8px; background: transparent; gap: 8px; padding: 0 8px; }
      .cxh-search-icon { display: grid; width: 16px; height: 16px; flex: none; place-items: center; color: var(--cx-muted); }
      .cxh-search-icon svg { width: 16px; height: 16px; display: block; }
      .cxh-search-field input { width: 100%; min-width: 0; height: 100%; flex: 1; appearance: none; border: 0; outline: 0; padding: 0; background: transparent; color: inherit; font: inherit; }
      .cxh-search-field input::placeholder { color: var(--cx-muted); }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )
  return outDir
}

test('Headless Chrome 2x E2E: New Page 1/2/3-col @container grid, per-group internal scroll, and lazy-load +10 with query reset', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const shotsDir = process.env.CAPTURE_NEWPAGE_SHOTS_DIR || ''
  if (shotsDir) await mkdir(shotsDir, { recursive: true })

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-newpage-grid-e2e-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildNewPageHarness(workDir)

  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url || '/', 'http://127.0.0.1')
    const reqPath = parsed.pathname === '/' ? '/index.html' : parsed.pathname
    const target = path.join(outDir, reqPath.replace(/^\/+/u, ''))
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
    const waitFrames = () =>
      evalJson(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`)
    const saveShot = async name => {
      if (!shotsDir) return
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(shotsDir, name), Buffer.from(data, 'base64'))
    }

    await cdp('Page.enable')
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 880, deviceScaleFactor: 2, mobile: false })
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })

    // Wait for async launch targets to mount
    for (let i = 0; i < 60; i++) {
      const ready = await evalJson(`Boolean(document.querySelector('[data-card-grid-scroll="provider:browser-cdp"]'))`)
      if (ready) break
      await new Promise(r => setTimeout(r, 60))
    }
    await waitFrames()

    // 1. Check 1 / 2 / 3 column responsive breakpoints (strictly capped at 3 columns)
    const columnExpectations = [
      [460, 1],
      [620, 2],
      [900, 3],
      [1240, 3],
    ]
    for (const [frameWidth, expectedCols] of columnExpectations) {
      await evalJson(`window.__newPageHarness.setView({ mode: 'single', width: ${frameWidth}, height: 800 })`)
      await waitFrames()
      const metrics = await evalJson(`(() => {
        const scroll = document.querySelector('[data-card-grid-scroll="provider:browser-cdp"]')
        const grid = scroll.querySelector('.cx-right-dock-target-grid')
        const cols = getComputedStyle(grid).gridTemplateColumns.trim().split(/\\s+/u).length
        const cards = [...grid.querySelectorAll('.cx-right-dock-target-card')]
        const desktopHead = document.querySelector('[data-target-group-id="provider:desktop-cua"] .cx-right-dock-target-group-head')
        const shellRect = document.querySelector('.demo-dock-shell').getBoundingClientRect()
        const desktopRect = desktopHead.getBoundingClientRect()
        return {
          cols,
          cardCount: cards.length,
          visibleAttr: Number(scroll.dataset.visibleCount),
          totalAttr: Number(scroll.dataset.totalCount),
          clientHeight: scroll.clientHeight,
          scrollHeight: scroll.scrollHeight,
          scrollOverflowX: scroll.scrollWidth > scroll.clientWidth + 1,
          desktopVisibleInViewport: desktopRect.bottom <= shellRect.bottom,
          moreText: scroll.querySelector('[data-lazy-load-more="provider:browser-cdp"]')?.textContent?.trim() || '',
        }
      })()`)
      assert.equal(metrics.cols, expectedCols, `Expected ${expectedCols} columns at width=${frameWidth}px`)
      assert.equal(metrics.cardCount, 10, `Initial visible cards must be capped at 10 at width=${frameWidth}px`)
      assert.equal(metrics.visibleAttr, 10)
      assert.equal(metrics.totalAttr, 28)
      assert.ok(metrics.clientHeight <= 292, `Per-group scroll height must stay bounded (got ${metrics.clientHeight})`)
      if (expectedCols <= 2) {
        assert.ok(metrics.scrollHeight > metrics.clientHeight, `Large group must scroll internally at ${frameWidth}px`)
      }
      assert.equal(metrics.scrollOverflowX, false, `Zero horizontal overflow at width=${frameWidth}px`)
      assert.equal(
        metrics.desktopVisibleInViewport,
        true,
        `Sibling desktop section must remain visible at width=${frameWidth}px`,
      )
      assert.equal(metrics.moreText, '显示更多（已显示 10 / 28）')
    }

    // Capture 900px 3-col Dark & Light screenshots
    await cdp('Emulation.setDeviceMetricsOverride', { width: 980, height: 860, deviceScaleFactor: 2, mobile: false })
    await evalJson(`window.__newPageHarness.setView({ mode: 'single', width: 900, height: 800 })`)
    await evalJson(`window.__newPageHarness.setTheme('dark')`)
    await waitFrames()
    await new Promise(r => setTimeout(r, 200))
    await saveShot('newpage-wide-900-3col-dark.png')

    await evalJson(`window.__newPageHarness.setTheme('light')`)
    await waitFrames()
    await new Promise(r => setTimeout(r, 220))
    await saveShot('newpage-wide-900-3col-light.png')

    // 2. Verify scroll-triggered auto-load (+10 -> 20) inside per-group internal scroll container (at 620px 2-col)
    await evalJson(`window.__newPageHarness.setView({ mode: 'single', width: 620, height: 800 })`)
    await waitFrames()
    await evalJson(`(() => {
      const scroll = document.querySelector('[data-card-grid-scroll="provider:browser-cdp"]')
      scroll.scrollTop = scroll.scrollHeight
      scroll.dispatchEvent(new Event('scroll', { bubbles: false }))
    })()`)
    await waitFrames()
    await new Promise(r => setTimeout(r, 120))

    const afterScrollLoad = await evalJson(`(() => {
      const scroll = document.querySelector('[data-card-grid-scroll="provider:browser-cdp"]')
      return {
        cardCount: scroll.querySelectorAll('.cx-right-dock-target-card').length,
        visibleAttr: Number(scroll.dataset.visibleCount),
        moreText: scroll.querySelector('[data-lazy-load-more="provider:browser-cdp"]')?.textContent?.trim() || '',
      }
    })()`)
    assert.equal(afterScrollLoad.cardCount, 20, 'Scrolling near bottom must auto-load next +10 batch')
    assert.equal(afterScrollLoad.visibleAttr, 20)
    assert.equal(afterScrollLoad.moreText, '显示更多（已显示 20 / 28）')

    // 3. Switch back to 900px 3-col (20 cards now overflow 292px internally!) and verify clicking fallback button loads remaining batch (20 -> 28)
    await evalJson(`window.__newPageHarness.setView({ mode: 'single', width: 900, height: 800 })`)
    await waitFrames()
    const threeColScrollState = await evalJson(`(() => {
      const scroll = document.querySelector('[data-card-grid-scroll="provider:browser-cdp"]')
      return { clientHeight: scroll.clientHeight, scrollHeight: scroll.scrollHeight }
    })()`)
    assert.ok(
      threeColScrollState.scrollHeight > threeColScrollState.clientHeight,
      '20 cards in 3-col must scroll cleanly inside the bounded per-group container',
    )

    await evalJson(`document.querySelector('[data-lazy-load-more="provider:browser-cdp"]').click()`)
    await waitFrames()
    const afterClickLoad = await evalJson(`(() => {
      const scroll = document.querySelector('[data-card-grid-scroll="provider:browser-cdp"]')
      return {
        cardCount: scroll.querySelectorAll('.cx-right-dock-target-card').length,
        visibleAttr: Number(scroll.dataset.visibleCount),
        hasMoreBtn: Boolean(scroll.querySelector('[data-lazy-load-more="provider:browser-cdp"]')),
      }
    })()`)
    assert.equal(afterClickLoad.cardCount, 28)
    assert.equal(afterClickLoad.visibleAttr, 28)
    assert.equal(afterClickLoad.hasMoreBtn, false)

    // 4. Verify search query change resets lazy-load count back to 10 (and resets scrollTop to 0)
    await evalJson(`(() => {
      const input = document.querySelector('[data-right-dock-new-search="true"] input')
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, 'CordisX PR')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await waitFrames()
    const afterSearch = await evalJson(`(() => {
      const scroll = document.querySelector('[data-card-grid-scroll="provider:browser-cdp"]')
      return {
        cardCount: scroll.querySelectorAll('.cx-right-dock-target-card').length,
        visibleAttr: Number(scroll.dataset.visibleCount),
        totalAttr: Number(scroll.dataset.totalCount),
        scrollTop: scroll.scrollTop,
        moreText: scroll.querySelector('[data-lazy-load-more="provider:browser-cdp"]')?.textContent?.trim() || '',
      }
    })()`)
    assert.equal(afterSearch.cardCount, 10, 'Query change must reset visible count back to 10')
    assert.equal(afterSearch.visibleAttr, 10)
    assert.equal(afterSearch.totalAttr, 16)
    assert.equal(afterSearch.scrollTop, 0)
    assert.equal(afterSearch.moreText, '显示更多（已显示 10 / 16）')

    // Clearing search resets cleanly back to 10 / 28
    await evalJson(`(() => {
      const input = document.querySelector('[data-right-dock-new-search="true"] input')
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, '')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await waitFrames()
    const afterClear = await evalJson(`(() => {
      const scroll = document.querySelector('[data-card-grid-scroll="provider:browser-cdp"]')
      return {
        cardCount: scroll.querySelectorAll('.cx-right-dock-target-card').length,
        totalAttr: Number(scroll.dataset.totalCount),
      }
    })()`)
    assert.equal(afterClear.cardCount, 10)
    assert.equal(afterClear.totalAttr, 28)

    // 4b. Verify Feishu-style category filter tags: default all (no "全部"), toggle select/switch/deselect, auto-expand, and combined search
    const initialTags = await evalJson(`(() => {
      const tags = [...document.querySelectorAll('[data-filter-tag-id]')]
      const groups = [...document.querySelectorAll('[data-target-group-id]')]
      return {
        labels: tags.map(el => el.textContent.trim()),
        pressed: tags.map(el => el.getAttribute('aria-pressed')),
        groupIds: groups.map(el => el.dataset.targetGroupId),
      }
    })()`)
    assert.deepEqual(initialTags.labels, ['对话', '浏览器', '桌面应用', '安卓手机'])
    assert.deepEqual(initialTags.pressed, ['false', 'false', 'false', 'false'])
    assert.equal(initialTags.groupIds.length, 4)

    // Collapse 桌面应用 first, then click its filter tag -> must filter to ONLY 桌面应用 AND auto-expand it
    await evalJson(
      `document.querySelector('[data-target-group-id="provider:desktop-cua"] .cx-right-dock-target-group-head').click()`,
    )
    await waitFrames()
    assert.equal(
      await evalJson(`document.querySelector('[data-target-group-id="provider:desktop-cua"]')?.dataset.collapsed`),
      'true',
    )
    await evalJson(`document.querySelector('[data-filter-tag-id="provider:desktop-cua"]').click()`)
    await waitFrames()
    const afterDesktopTag = await evalJson(`(() => {
      const desktopGroup = document.querySelector('[data-target-group-id="provider:desktop-cua"]')
      const scroll = desktopGroup?.querySelector('[data-card-grid-scroll]')
      return {
        groupIds: [...document.querySelectorAll('[data-target-group-id]')].map(el => el.dataset.targetGroupId),
        desktopPressed: document.querySelector('[data-filter-tag-id="provider:desktop-cua"]')?.getAttribute('aria-pressed'),
        collapsed: desktopGroup?.dataset.collapsed ?? null,
        filteredSingle: document.querySelector('[data-right-dock-target-groups="true"]')?.dataset.filteredSingle ?? null,
        maxHeight: scroll ? getComputedStyle(scroll).maxHeight : '',
        cardCount: desktopGroup ? desktopGroup.querySelectorAll('.cx-right-dock-target-card').length : 0,
      }
    })()`)
    assert.deepEqual(afterDesktopTag.groupIds, ['provider:desktop-cua'])
    assert.equal(afterDesktopTag.desktopPressed, 'true')
    assert.equal(afterDesktopTag.collapsed, null, 'Selecting a collapsed category tag must auto-expand it')
    assert.equal(afterDesktopTag.filteredSingle, 'true')
    assert.equal(afterDesktopTag.maxHeight, '480px')
    assert.equal(afterDesktopTag.cardCount, 10)

    // Switch directly to 浏览器 tag, then search "Figma" (exists only in 桌面应用) -> clean empty state with quick clear-tag button
    await evalJson(`document.querySelector('[data-filter-tag-id="provider:browser-cdp"]').click()`)
    await waitFrames()
    await evalJson(`(() => {
      const input = document.querySelector('[data-right-dock-new-search="true"] input')
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, 'Figma')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await waitFrames()
    const emptyInTag = await evalJson(`(() => ({
      groupCount: document.querySelectorAll('[data-target-group-id]').length,
      emptyText: document.querySelector('[data-right-dock-new-empty="true"] .cx-right-dock-new-empty-text')?.textContent?.trim() || '',
      hasClearTagBtn: Boolean(document.querySelector('[data-clear-tag-filter="true"]')),
      hasClearSearchBtn: Boolean(document.querySelector('[data-clear-search="true"]')),
    }))()`)
    assert.equal(emptyInTag.groupCount, 0)
    assert.equal(emptyInTag.emptyText, '在「浏览器」中未找到匹配项')
    assert.equal(emptyInTag.hasClearTagBtn, true)
    assert.equal(emptyInTag.hasClearSearchBtn, true)

    // Click "查看全部分类" -> clears tag filter while keeping search "Figma", revealing 桌面应用 matches immediately
    await evalJson(`document.querySelector('[data-clear-tag-filter="true"]').click()`)
    await waitFrames()
    const afterClearTagFilter = await evalJson(`(() => ({
      groupIds: [...document.querySelectorAll('[data-target-group-id]')].map(el => el.dataset.targetGroupId),
      anyPressed: [...document.querySelectorAll('[data-filter-tag-id]')].some(el => el.getAttribute('aria-pressed') === 'true'),
    }))()`)
    assert.deepEqual(afterClearTagFilter.groupIds, ['provider:desktop-cua'])
    assert.equal(afterClearTagFilter.anyPressed, false)

    // Clear search, select 浏览器 tag, then click 浏览器 tag AGAIN to deselect back to all 4 groups
    await evalJson(`(() => {
      const input = document.querySelector('[data-right-dock-new-search="true"] input')
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, '')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await waitFrames()
    await evalJson(`document.querySelector('[data-filter-tag-id="provider:browser-cdp"]').click()`)
    await waitFrames()
    assert.equal(await evalJson(`document.querySelectorAll('[data-target-group-id]').length`), 1)
    await evalJson(`document.querySelector('[data-filter-tag-id="provider:browser-cdp"]').click()`)
    await waitFrames()
    const afterToggleOff = await evalJson(`(() => ({
      groupCount: document.querySelectorAll('[data-target-group-id]').length,
      anyPressed: [...document.querySelectorAll('[data-filter-tag-id]')].some(el => el.getAttribute('aria-pressed') === 'true'),
    }))()`)
    assert.equal(afterToggleOff.groupCount, 4)
    assert.equal(afterToggleOff.anyPressed, false)
    // Re-expand 桌面应用 so subsequent screenshots show all sections expanded cleanly
    await evalJson(
      `document.querySelector('[data-target-group-id="provider:desktop-cua"] .cx-right-dock-target-group-head').click()`,
    )
    await waitFrames()

    // 5. Capture narrow 460px (1-col) + 620px (2-col) side-by-side Dark & Light screenshots
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1180, height: 890, deviceScaleFactor: 2, mobile: false })
    await evalJson(`window.__newPageHarness.setView({ mode: 'narrow-pair' })`)
    await evalJson(`window.__newPageHarness.setTheme('dark')`)
    await waitFrames()
    await new Promise(r => setTimeout(r, 220))
    await saveShot('newpage-narrow-460-and-620-dark.png')

    await evalJson(`window.__newPageHarness.setTheme('light')`)
    await waitFrames()
    await new Promise(r => setTimeout(r, 220))
    await saveShot('newpage-narrow-460-and-620-light.png')

    ws.close()
  } finally {
    chrome.kill('SIGKILL')
    server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
})
