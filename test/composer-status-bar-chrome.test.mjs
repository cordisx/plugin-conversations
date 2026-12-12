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

async function buildComposerTopBarHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
export const Button = ({ children, ...rest }) => <button type='button' {...rest}>{children}</button>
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
import { createComposerStatusBarRegistry } from ${p('src/composer-status-bar.ts')}
import { BUILTIN_COMPOSER_STATUS_ITEMS } from ${p('src/composer-status-builtins.tsx')}
import { ComposerSubcard } from ${p('src/composer-subcard.tsx')}
import { OverviewWorkspaceLayout } from ${p('src/overview-workspace-layout.tsx')}
import { RuntimeGlyph } from ${p('src/brand-icons.tsx')}
import { messages } from ${p('src/locales.ts')}
import ${p('src/conversation.css')}
import ${p('src/workspace-layout.css')}
import ${p('src/composer.css')}
import ${p('src/composer-workspace-badge.css')}
import ${p('src/composer-top-status-bar.css')}

const dict = messages(0)
const t = key => dict[key] ?? key

const registry = createComposerStatusBarRegistry({ initialItems: BUILTIN_COMPOSER_STATUS_ITEMS })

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
      usage: { inputTokens: 6200, outputTokens: 320, contextWindow: 200000 },
      items: [
        { id: 'u1', kind: 'user-message', text: 'Inspect composer layout geometry' },
        { id: 'tl1', kind: 'tool', text: 'grep -n cx-composer-subcard src/composer.css' },
        { id: 'a1', kind: 'assistant-message', text: 'Found exact geometry tokens on .cx-composer-stack.' },
      ],
    },
    {
      id: 'turn-2',
      state: 'completed',
      durationMs: 11600,
      usage: { inputTokens: 11800, outputTokens: 540, contextWindow: 200000 },
      items: [
        { id: 'u2', kind: 'user-message', text: 'Implement top composer status bar' },
        { id: 'tl2', kind: 'tool', text: 'npm run typecheck' },
        { id: 'a2', kind: 'assistant-message', text: 'Implemented customizable top status bar with DnD and context menu.' },
      ],
    },
    {
      id: 'turn-3',
      state: 'completed',
      durationMs: 14200,
      usage: { inputTokens: 24000, outputTokens: 642, contextWindow: 200000 },
      items: [
        { id: 'u3', kind: 'user-message', text: 'Verify dark and light theme parity' },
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
  window.__setChatMode = mode => setChatMode(mode)
  const activeChat = chatMode === 'acp-no-timing' ? ACP_NO_TIMING_CHAT : chatMode === 'empty' ? EMPTY_CHAT : DEMO_CHAT

  const middlePane = (
    <aside className='cx-chat-list' aria-label='会话列表' style={{ padding: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
        <span className='cx-pane-title'>会话列表</span>
        <button
          type='button'
          aria-label='收起会话列表'
          aria-expanded={!listCollapsed}
          onClick={() => setListCollapsed(true)}
        >
          ←
        </button>
      </div>
      <div className='cx-sidebar-sample-item' style={{ fontSize: '13px', lineHeight: 1.4 }}>
        顶部状态栏交互与动画验证会话标题文本
      </div>
    </aside>
  )

  const mainPane = (
    <div className='cx-chat-main' style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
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
            <ComposerSubcard
              t={t}
              left={
                <span className='cx-workspace-badge'>
                  <span className='cx-workspace-badge-icon'>
                    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
                      <path d='M2.25 4.25A1.25 1.25 0 0 1 3.5 3h3l1.35 1.5h4.65a1.25 1.25 0 0 1 1.25 1.25v6a1.25 1.25 0 0 1-1.25 1.25h-9A1.25 1.25 0 0 1 2.25 11.75v-7.5Z' stroke='currentColor' strokeWidth='1.3' />
                    </svg>
                  </span>
                  <span className='cx-workspace-badge-label'>cordisxmono</span>
                </span>
              }
              right={
                <button type='button' className='cx-subcard-runtime-btn' aria-label='Runtime: Codex'>
                  <RuntimeGlyph runtimeId='codex' size={16} />
                </button>
              }
            />
          </div>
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

test('Headless Chrome 2x E2E: top composer status bar symmetry, drag-and-drop reorder & cross-zone moves, right-click hide/restore menu, plugin widget & ErrorBoundary in dark & light', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-composer-topbar-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildComposerTopBarHarness(workDir)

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

    const shotDir = process.env.COMPOSER_TOPBAR_SHOT_DIR
    const saveShot = async name => {
      if (!shotDir) return
      await mkdir(shotDir, { recursive: true })
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(shotDir, name), Buffer.from(data, 'base64'))
    }

    const waitFrame = () =>
      evalJson(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`)

    const dragItem = async (sourceId, targetSelector, edge = 'center') => {
      await evalJson(`(() => {
        const src = document.querySelector('[data-status-item-id="${sourceId}"]')
        const dst = document.querySelector(${JSON.stringify(targetSelector)})
        if (!src || !dst) throw new Error('missing drag source or target')
        const rect = dst.getBoundingClientRect()
        const clientX = ${JSON.stringify(edge)} === 'left'
          ? rect.left + 2
          : ${JSON.stringify(edge)} === 'right'
          ? rect.right - 2
          : rect.left + rect.width / 2
        const clientY = rect.top + rect.height / 2
        const dt = new DataTransfer()
        src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }))
        dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX, clientY, dataTransfer: dt }))
        dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX, clientY, dataTransfer: dt }))
        src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }))
        return true
      })()`)
      await waitFrame()
    }

    const openContextMenuOn = async selector => {
      await evalJson(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) throw new Error('missing context menu target')
        const rect = el.getBoundingClientRect()
        el.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: Math.round(rect.left + rect.width / 2),
          clientY: Math.round(rect.top + rect.height / 2),
        }))
        return true
      })()`)
      await waitFrame()
    }

    try {
      await cdp('Page.enable')
      await cdp('Runtime.enable')
      await cdp('Emulation.setDeviceMetricsOverride', {
        width: 880,
        height: 460,
        deviceScaleFactor: 2,
        mobile: false,
      })

      await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
      await evalJson(`new Promise((resolve, reject) => {
        const start = Date.now()
        const tick = () => {
          if (window.__composerTopBarReady && document.querySelector('[data-composer-top-status="true"]')) return resolve(true)
          if (Date.now() - start > 10000) return reject(new Error('harness not ready'))
          setTimeout(tick, 30)
        }
        tick()
      })`)
      await waitFrame()

      // 1. Verify visual symmetry with bottom .cx-composer-subcard + default real metrics
      const geom = await evalJson(`(() => {
        const topBar = document.querySelector('.cx-composer-top-status')
        const box = document.querySelector('.cx-composer-box')
        const subcard = document.querySelector('.cx-composer-subcard')
        const topRect = topBar.getBoundingClientRect()
        const boxRect = box.getBoundingClientRect()
        const subRect = subcard.getBoundingClientRect()
        const leftIds = [...document.querySelectorAll('[data-status-zone="left"] [data-status-item-id]')].map(e => e.dataset.statusItemId)
        const rightIds = [...document.querySelectorAll('[data-status-zone="right"] [data-status-item-id]')].map(e => e.dataset.statusItemId)
        const topStyle = getComputedStyle(topBar)
        const subStyle = getComputedStyle(subcard)
        return {
          leftIds,
          rightIds,
          topLeft: topRect.left,
          topRight: topRect.right,
          topWidth: topRect.width,
          boxTop: boxRect.top,
          topTop: topRect.top,
          topBottom: topRect.bottom,
          subLeft: subRect.left,
          subRight: subRect.right,
          subWidth: subRect.width,
          subBottom: subRect.bottom,
          boxBottom: boxRect.bottom,
          sameBg: topStyle.backgroundColor === subStyle.backgroundColor,
          sameBorderColor: topStyle.borderLeftColor === subStyle.borderLeftColor,
          topRadius: topStyle.borderTopLeftRadius,
          subRadius: subStyle.borderBottomLeftRadius,
          topText: topBar.innerText,
        }
      })()`)

      assert.deepEqual(geom.leftIds, ['token-rate', 'turn-duration'])
      assert.deepEqual(geom.rightIds, ['token-usage', 'turn-activity'])
      assert.ok(Math.abs(geom.topLeft - geom.subLeft) <= 0.5, 'top bar left edge aligns with bottom subcard')
      assert.ok(Math.abs(geom.topRight - geom.subRight) <= 0.5, 'top bar right edge aligns with bottom subcard')
      assert.ok(Math.abs(geom.topWidth - geom.subWidth) <= 0.5, 'top bar width matches bottom subcard')
      assert.ok(geom.topTop < geom.boxTop && geom.topBottom > geom.boxTop, 'top bar tucks cleanly behind composer box')
      assert.ok(geom.subBottom > geom.boxBottom, 'bottom subcard extends below composer box')
      assert.equal(geom.sameBg, true, 'top bar surface matches bottom subcard')
      assert.equal(geom.sameBorderColor, true, 'top bar border matches bottom subcard')
      assert.equal(geom.topRadius, geom.subRadius, 'top bar corner radius mirrors bottom subcard')
      assert.match(geom.topText, /45\.2 tok\/s/u)
      assert.match(geom.topText, /14\.2s/u)
      assert.match(geom.topText, /12%/u)
      assert.match(geom.topText, /3 轮 · 2 工具/u)

      // Register custom plugin metric so screenshots and checks showcase plugin extensibility
      await evalJson(`window.__registerCustomPlugin()`)
      await waitFrame()
      const pluginCheck = await evalJson(`(() => {
        const w = document.querySelector('[data-custom-plugin-widget="cache"]')
        return {
          exists: Boolean(w),
          text: w?.textContent?.trim() ?? '',
          theme: w?.dataset.widgetTheme ?? '',
          locale: w?.dataset.widgetLocale ?? '',
        }
      })()`)
      assert.equal(pluginCheck.exists, true)
      assert.equal(pluginCheck.text, 'Cache 88% · 3T')
      assert.equal(pluginCheck.theme, 'dark')
      assert.equal(pluginCheck.locale, 'zh-CN')

      // Capture dark default screenshot
      await saveShot('dark-default.png')

      // Capture light default screenshot
      await evalJson(`document.documentElement.dataset.theme = 'light'`)
      await waitFrame()
      const lightTheme = await evalJson(
        `document.querySelector('[data-custom-plugin-widget="cache"]')?.dataset.widgetTheme`,
      )
      assert.equal(lightTheme, 'light')
      await saveShot('light-default.png')

      // Switch back to dark for interactive context menu & DnD verification
      await evalJson(`document.documentElement.dataset.theme = 'dark'`)
      await waitFrame()

      // 2. Open right-click context menu on token-rate and verify portal-like top-layer positioning & actions
      await openContextMenuOn('[data-status-item-id="token-rate"]')
      const menuInfo = await evalJson(`(() => {
        const menu = document.querySelector('[data-composer-status-menu="true"]')
        if (!menu) return null
        const rect = menu.getBoundingClientRect()
        const style = getComputedStyle(menu)
        return {
          visible: style.visibility === 'visible',
          zIndex: Number(style.zIndex),
          inViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight,
          hideText: menu.querySelector('[data-status-menu-action="hide-target"]')?.textContent?.trim() ?? '',
          moveText: menu.querySelector('[data-status-menu-action="move-right"]')?.textContent?.trim() ?? '',
          toggleIds: [...menu.querySelectorAll('[data-status-menu-toggle]')].map(e => ({
            id: e.dataset.statusMenuToggle,
            checked: e.getAttribute('aria-checked'),
          })),
          hasReset: Boolean(menu.querySelector('[data-status-menu-action="reset"]')),
        }
      })()`)
      assert.ok(menuInfo)
      assert.equal(menuInfo.visible, true)
      assert.ok(menuInfo.zIndex > 1000)
      assert.equal(menuInfo.inViewport, true)
      assert.match(menuInfo.hideText, /隐藏「Token 输出速率」/u)
      assert.equal(menuInfo.moveText, '移到右侧')
      assert.equal(menuInfo.hasReset, true)
      assert.equal(menuInfo.toggleIds.length, 5)
      assert.ok(menuInfo.toggleIds.every(item => item.checked === 'true'))

      await saveShot('dark-context-menu.png')
      await evalJson(`document.documentElement.dataset.theme = 'light'`)
      await waitFrame()
      await saveShot('light-context-menu.png')
      await evalJson(`document.documentElement.dataset.theme = 'dark'`)
      await waitFrame()

      // Hide token-rate via context menu
      await evalJson(`document.querySelector('[data-status-menu-action="hide-target"]').click()`)
      await waitFrame()
      const afterHide = await evalJson(`({
        menuStillOpen: Boolean(document.querySelector('[data-composer-status-menu="true"]')),
        tokenRateVisible: Boolean(document.querySelector('[data-status-item-id="token-rate"]')),
        stored: JSON.parse(localStorage.getItem('cordisx.conversations.composer-status-layout/v1') || '{}'),
      })`)
      assert.equal(afterHide.menuStillOpen, false)
      assert.equal(afterHide.tokenRateVisible, false)
      assert.deepEqual(afterHide.stored.hiddenIds, ['token-rate'])

      // Re-open menu on empty bar area & restore token-rate via checklist checkbox
      await openContextMenuOn('.cx-composer-top-status')
      await evalJson(`document.querySelector('[data-status-menu-toggle="token-rate"]').click()`)
      await waitFrame()
      const afterRestore = await evalJson(`Boolean(document.querySelector('[data-status-item-id="token-rate"]'))`)
      assert.equal(afterRestore, true)
      // Close via Escape key
      await evalJson(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await waitFrame()
      assert.equal(await evalJson(`Boolean(document.querySelector('[data-composer-status-menu="true"]'))`), false)

      // 3. Drag-and-drop reorder within LEFT zone: move turn-duration before token-rate
      await dragItem('turn-duration', '[data-status-item-id="token-rate"]', 'left')
      const afterLeftReorder = await evalJson(
        `[...document.querySelectorAll('[data-status-zone="left"] [data-status-item-id]')].map(e => e.dataset.statusItemId)`,
      )
      assert.deepEqual(afterLeftReorder, ['turn-duration', 'token-rate'])

      // 4. Drag-and-drop CROSS-ZONE: move token-rate from LEFT to RIGHT (before token-usage)
      await dragItem('token-rate', '[data-status-item-id="token-usage"]', 'left')
      const afterCrossDrag = await evalJson(`({
        left: [...document.querySelectorAll('[data-status-zone="left"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        right: [...document.querySelectorAll('[data-status-zone="right"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
      })`)
      assert.deepEqual(afterCrossDrag.left, ['turn-duration'])
      assert.deepEqual(afterCrossDrag.right, ['token-rate', 'token-usage', 'turn-activity', 'plugin:cache-hit'])

      await saveShot('dark-after-drag.png')
      await evalJson(`document.documentElement.dataset.theme = 'light'`)
      await waitFrame()
      await saveShot('light-after-drag.png')
      await evalJson(`document.documentElement.dataset.theme = 'dark'`)
      await waitFrame()

      // 5. Move remaining left item to right so LEFT zone becomes completely empty, then drag an item back into empty LEFT zone
      await dragItem('turn-duration', '[data-status-zone="right"]', 'center')
      const emptyLeftZone = await evalJson(`({
        left: [...document.querySelectorAll('[data-status-zone="left"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        isEmptyAttr: document.querySelector('[data-status-zone="left"]')?.dataset.zoneEmpty ?? '',
      })`)
      assert.deepEqual(emptyLeftZone.left, [])
      assert.equal(emptyLeftZone.isEmptyAttr, 'true')

      await dragItem('token-rate', '[data-status-zone="left"]', 'center')
      const restoredLeftZone = await evalJson(
        `[...document.querySelectorAll('[data-status-zone="left"] [data-status-item-id]')].map(e => e.dataset.statusItemId)`,
      )
      assert.deepEqual(restoredLeftZone, ['token-rate'])

      // 6. Hide ALL items -> verify sleek restore affordance appears & restores cleanly
      await openContextMenuOn('.cx-composer-top-status')
      await evalJson(`(() => {
        for (const btn of document.querySelectorAll('[data-status-menu-toggle]')) {
          if (btn.getAttribute('aria-checked') === 'true') btn.click()
        }
      })()`)
      await waitFrame()
      await evalJson(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await waitFrame()
      const allHiddenState = await evalJson(`({
        allHiddenAttr: document.querySelector('.cx-composer-top-status')?.dataset.allHidden ?? '',
        hasRestoreBtn: Boolean(document.querySelector('[data-status-restore-trigger="true"]')),
      })`)
      assert.equal(allHiddenState.allHiddenAttr, 'true')
      assert.equal(allHiddenState.hasRestoreBtn, true)

      // Click restore trigger -> click Reset Default Layout
      await evalJson(`document.querySelector('[data-status-restore-trigger="true"]').click()`)
      await waitFrame()
      await evalJson(`document.querySelector('[data-status-menu-action="reset"]').click()`)
      await waitFrame()
      const afterReset = await evalJson(`({
        left: [...document.querySelectorAll('[data-status-zone="left"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        right: [...document.querySelectorAll('[data-status-zone="right"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
      })`)
      assert.deepEqual(afterReset.left, ['token-rate', 'turn-duration'])
      assert.deepEqual(afterReset.right, ['token-usage', 'turn-activity', 'plugin:cache-hit'])

      // 7. Collapse BOTH top status bar and bottom sub-card into centered horizontal handle lines, then expand back!
      const toggleGeometryBefore = await evalJson(`(() => {
        const dockRect = document.querySelector('.cx-composer-dock').getBoundingClientRect()
        const boxRect = document.querySelector('.cx-composer-box').getBoundingClientRect()
        const topBtn = document.querySelector('[data-composer-top-toggle="true"]')
        const bottomBtn = document.querySelector('[data-composer-bottom-toggle="true"]')
        const topTrack = document.querySelector('.cx-composer-collapsible-track-top')
        const bottomTrack = document.querySelector('.cx-composer-collapsible-track-bottom')
        const topBtnRect = topBtn.getBoundingClientRect()
        const bottomBtnRect = bottomBtn.getBoundingClientRect()
        const boxCenterX = boxRect.left + boxRect.width / 2
        return {
          topExpanded: topBtn.getAttribute('aria-expanded'),
          topLabel: topBtn.getAttribute('aria-label'),
          topCenterDelta: Math.abs((topBtnRect.left + topBtnRect.width / 2) - boxCenterX),
          topBtnNotClipped: topBtnRect.top >= dockRect.top - 0.5 && topBtnRect.top >= 0,
          bottomExpanded: bottomBtn.getAttribute('aria-expanded'),
          bottomLabel: bottomBtn.getAttribute('aria-label'),
          bottomCenterDelta: Math.abs((bottomBtnRect.left + bottomBtnRect.width / 2) - boxCenterX),
          topTransitionDuration: getComputedStyle(topTrack).transitionDuration,
          bottomTransitionDuration: getComputedStyle(bottomTrack).transitionDuration,
          topHeightBefore: topTrack.getBoundingClientRect().height,
          bottomHeightBefore: bottomTrack.getBoundingClientRect().height,
        }
      })()`)
      assert.equal(toggleGeometryBefore.topExpanded, 'true')
      assert.equal(toggleGeometryBefore.topLabel, '折叠状态栏')
      assert.ok(toggleGeometryBefore.topCenterDelta <= 1.5, 'top collapse button horizontally centered')
      assert.equal(toggleGeometryBefore.topBtnNotClipped, true, 'top collapse button must not be clipped at top edge')
      assert.equal(toggleGeometryBefore.bottomExpanded, 'true')
      assert.equal(toggleGeometryBefore.bottomLabel, '折叠工作区与运行时栏')
      assert.ok(toggleGeometryBefore.bottomCenterDelta <= 1.5, 'bottom collapse button horizontally centered')
      assert.notEqual(toggleGeometryBefore.topTransitionDuration, '0s')
      assert.notEqual(toggleGeometryBefore.bottomTransitionDuration, '0s')

      // Hover top status bar to verify floating collapse icon pill reveals cleanly
      const topCenter = await evalJson(`(() => {
        const r = document.querySelector('.cx-composer-top-status').getBoundingClientRect()
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 12) }
      })()`)
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: topCenter.x, y: topCenter.y })
      await waitFrame()
      await saveShot('dark-hover-collapse.png')

      // Collapse top status bar & bottom subcard and verify smooth CSS transition + settled geometry
      const midHeights = await evalJson(`(async () => {
        const topTrack = document.querySelector('.cx-composer-collapsible-track-top')
        const bottomTrack = document.querySelector('.cx-composer-collapsible-track-bottom')
        document.querySelector('[data-composer-top-toggle="true"]').click()
        document.querySelector('[data-composer-bottom-toggle="true"]').click()
        const samples = []
        for (let i = 0; i < 6; i++) {
          await new Promise(r => setTimeout(r, 25))
          samples.push({
            topH: topTrack.getBoundingClientRect().height,
            bottomH: bottomTrack.getBoundingClientRect().height,
          })
        }
        await new Promise(r => setTimeout(r, 150))
        return samples
      })()`)
      assert.ok(
        midHeights.some(s => s.topH > 0.5 && s.topH < toggleGeometryBefore.topHeightBefore - 1),
        `expected intermediate animated top height, got ${JSON.stringify(midHeights)}`,
      )
      assert.ok(
        midHeights.some(s => s.bottomH > 0.5 && s.bottomH < toggleGeometryBefore.bottomHeightBefore - 1),
        `expected intermediate animated bottom height, got ${JSON.stringify(midHeights)}`,
      )

      const collapsedState = await evalJson(`(() => {
        const boxRect = document.querySelector('.cx-composer-box').getBoundingClientRect()
        const topSlot = document.querySelector('[data-composer-top-collapsed="true"]')
        const bottomSlot = document.querySelector('[data-composer-subcard-collapsed="true"]')
        const topInner = document.querySelector('.cx-composer-collapsible-track-top .cx-composer-collapsible-inner')
        const bottomInner = document.querySelector('.cx-composer-collapsible-track-bottom .cx-composer-collapsible-inner')
        const topHandle = document.querySelector('[data-composer-top-toggle="true"]')
        const bottomHandle = document.querySelector('[data-composer-bottom-toggle="true"]')
        const topLine = topHandle?.querySelector('.cx-composer-handle-line')?.getBoundingClientRect()
        const bottomLine = bottomHandle?.querySelector('.cx-composer-handle-line')?.getBoundingClientRect()
        const boxCenterX = boxRect.left + boxRect.width / 2
        return {
          topCollapsed: Boolean(topSlot),
          bottomCollapsed: Boolean(bottomSlot),
          topInert: Boolean(topInner?.inert),
          bottomInert: Boolean(bottomInner?.inert),
          topExpanded: topHandle?.getAttribute('aria-expanded'),
          topLabel: topHandle?.getAttribute('aria-label'),
          bottomExpanded: bottomHandle?.getAttribute('aria-expanded'),
          bottomLabel: bottomHandle?.getAttribute('aria-label'),
          topLineWidth: topLine?.width ?? 0,
          topLineHeight: topLine?.height ?? 0,
          topLineAboveBox: (topLine?.bottom ?? 9999) <= boxRect.top + 2,
          topLineCenterDelta: topLine ? Math.abs((topLine.left + topLine.width / 2) - boxCenterX) : 999,
          bottomLineWidth: bottomLine?.width ?? 0,
          bottomLineHeight: bottomLine?.height ?? 0,
          bottomLineBelowBox: (bottomLine?.top ?? 0) >= boxRect.bottom - 2,
          bottomLineCenterDelta: bottomLine ? Math.abs((bottomLine.left + bottomLine.width / 2) - boxCenterX) : 999,
          stored: JSON.parse(localStorage.getItem('cordisx.conversations.composer-status-layout/v1') || '{}'),
        }
      })()`)
      assert.equal(collapsedState.topCollapsed, true)
      assert.equal(collapsedState.bottomCollapsed, true)
      assert.equal(collapsedState.topInert, true)
      assert.equal(collapsedState.bottomInert, true)
      assert.equal(collapsedState.topExpanded, 'false')
      assert.equal(collapsedState.topLabel, '展开状态栏')
      assert.equal(collapsedState.bottomExpanded, 'false')
      assert.equal(collapsedState.bottomLabel, '展开工作区与运行时栏')
      assert.ok(collapsedState.topLineWidth >= 30 && collapsedState.topLineWidth <= 48)
      assert.ok(collapsedState.topLineHeight >= 2.5 && collapsedState.topLineHeight <= 5)
      assert.equal(collapsedState.topLineAboveBox, true)
      assert.ok(collapsedState.topLineCenterDelta <= 1.5)
      assert.ok(collapsedState.bottomLineWidth >= 30 && collapsedState.bottomLineWidth <= 48)
      assert.ok(collapsedState.bottomLineHeight >= 2.5 && collapsedState.bottomLineHeight <= 5)
      assert.equal(collapsedState.bottomLineBelowBox, true)
      assert.ok(collapsedState.bottomLineCenterDelta <= 1.5)
      assert.equal(collapsedState.stored.topCollapsed, true)
      assert.equal(collapsedState.stored.bottomCollapsed, true)

      // Capture dark & light collapsed-state screenshots showing centered horizontal handle lines!
      await saveShot('dark-collapsed.png')
      await evalJson(`document.documentElement.dataset.theme = 'light'`)
      await waitFrame()
      await saveShot('light-collapsed.png')
      await evalJson(`document.documentElement.dataset.theme = 'dark'`)
      await waitFrame()

      // Expand both back open by clicking their centered horizontal handle lines
      await evalJson(`document.querySelector('[data-composer-top-toggle="true"]').click()`)
      await evalJson(`document.querySelector('[data-composer-bottom-toggle="true"]').click()`)
      await evalJson(`new Promise(r => setTimeout(r, 260))`)
      const expandedAgain = await evalJson(`({
        topBarRestored: document.querySelector('.cx-composer-collapsible-track-top').getBoundingClientRect().height > 20,
        bottomSubcardRestored: document.querySelector('.cx-composer-collapsible-track-bottom').getBoundingClientRect().height > 20,
        stored: JSON.parse(localStorage.getItem('cordisx.conversations.composer-status-layout/v1') || '{}'),
      })`)
      assert.equal(expandedAgain.topBarRestored, true)
      assert.equal(expandedAgain.bottomSubcardRestored, true)
      assert.equal(expandedAgain.stored.topCollapsed, false)
      assert.equal(expandedAgain.stored.bottomCollapsed, false)

      // 7b. Verify empty metrics omit ugly dashes cleanly (acp-no-timing hides rate/duration; empty hides bar)
      await evalJson(`window.__unregisterCustomPlugin(); window.__setChatMode('acp-no-timing')`)
      await waitFrame()
      const noTimingBar = await evalJson(`({
        ids: [...document.querySelectorAll('[data-status-item-id]')].map(e => e.dataset.statusItemId),
        text: document.querySelector('.cx-composer-top-status')?.textContent ?? '',
      })`)
      assert.deepEqual(noTimingBar.ids, ['token-usage', 'turn-activity'])
      assert.doesNotMatch(noTimingBar.text, /—/u)
      await saveShot('dark-acp-no-dashes.png')

      await evalJson(`window.__setChatMode('empty')`)
      await waitFrame()
      const emptyBarPresent = await evalJson(`Boolean(document.querySelector('[data-composer-top-status="true"]'))`)
      assert.equal(emptyBarPresent, false, 'brand-new empty chat hides empty status bar strip')
      await evalJson(`window.__setChatMode('measured')`)
      await waitFrame()

      // 7c. Verify smooth desktop conversation sidebar collapse/expand animation (收起会话列表)
      const sidebarMotion = await evalJson(`(async () => {
        const shell = document.querySelector('.cx-workspace-sidebar-shell')
        const inner = document.querySelector('.cx-workspace-sidebar-inner')
        const initialWidth = shell.getBoundingClientRect().width
        const initialInnerWidth = inner.getBoundingClientRect().width
        const transitionDuration = getComputedStyle(shell).transitionDuration
        document.querySelector('button[aria-label="收起会话列表"]').click()
        const samples = []
        for (let i = 0; i < 6; i++) {
          await new Promise(r => setTimeout(r, 28))
          samples.push({
            shellW: shell.getBoundingClientRect().width,
            innerW: inner.getBoundingClientRect().width,
          })
        }
        await new Promise(r => setTimeout(r, 150))
        return {
          initialWidth,
          initialInnerWidth,
          transitionDuration,
          samples,
          settledWidth: shell.getBoundingClientRect().width,
          inert: Boolean(shell.inert),
          ariaHidden: shell.getAttribute('aria-hidden'),
        }
      })()`)
      assert.notEqual(sidebarMotion.transitionDuration, '0s')
      assert.ok(sidebarMotion.initialWidth >= 220)
      assert.ok(
        sidebarMotion.samples.some(s => s.shellW > 2 && s.shellW < sidebarMotion.initialWidth - 2),
        `expected intermediate animated sidebar width, got ${JSON.stringify(sidebarMotion.samples)}`,
      )
      assert.ok(
        sidebarMotion.samples.every(s => Math.abs(s.innerW - sidebarMotion.initialInnerWidth) <= 1.5),
        'sidebar inner width stays stable during slide animation to avoid text re-wrapping',
      )
      assert.ok(sidebarMotion.settledWidth <= 1)
      assert.equal(sidebarMotion.inert, true)
      assert.equal(sidebarMotion.ariaHidden, 'true')
      await saveShot('dark-sidebar-collapsed.png')

      // Expand sidebar back
      await evalJson(`document.querySelector('button[aria-label="展开会话列表"]').click()`)
      await evalJson(`new Promise(r => setTimeout(r, 280))`)
      const sidebarRestored = await evalJson(`({
        width: document.querySelector('.cx-workspace-sidebar-shell').getBoundingClientRect().width,
        inert: Boolean(document.querySelector('.cx-workspace-sidebar-shell').inert),
      })`)
      assert.ok(sidebarRestored.width >= 220)
      assert.equal(sidebarRestored.inert, false)

      // 8. Crashing plugin widget is isolated by ErrorBoundary without breaking composer
      await evalJson(`window.__registerCrashingPlugin()`)
      await waitFrame()
      const crashIsolation = await evalJson(`({
        errorPill: Boolean(document.querySelector('[data-status-item-error="plugin:broken-widget"]')),
        tokenRateAlive: Boolean(document.querySelector('[data-status-item-id="token-rate"]')),
        textareaAlive: Boolean(document.querySelector('.cx-composer-textarea')),
      })`)
      assert.equal(crashIsolation.errorPill, true)
      assert.equal(crashIsolation.tokenRateAlive, true)
      assert.equal(crashIsolation.textareaAlive, true)
      await evalJson(`window.__unregisterCrashingPlugin()`)
    } finally {
      ws.close()
    }
  } finally {
    chrome.kill('SIGKILL')
    server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => undefined)
  }
})
