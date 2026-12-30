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

async function buildDelegatedJumpHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
const ICON_PATHS = {
  file: 'M6 2h8l5 5v15H6V2Zm2 2v16h9V8h-4V4H8Z',
  'host:info': 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8Zm-1-9h2v6h-2v-6Zm0-4h2v2h-2V7Z',
  'host:copy': 'M8 4h11v13h-2V6H8V4ZM5 8h10v13H5V8Zm2 2v9h6v-9H7Z',
  relationship: 'M7 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm10 8a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM9.5 9.5l5 5-1.4 1.4-5-5 1.4-1.4Z',
}
export const Button = ({ children, variant, presentation, ...rest }) => (
  <button type='button' data-variant={variant} data-presentation={presentation} {...rest}>{children}</button>
)
export const Icon = ({ name, className, ...rest }) => (
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
    <svg viewBox='0 0 24 24' fill='currentColor' focusable='false'>
      <path d={ICON_PATHS[name] ?? 'M5 5h14v14H5V5Zm2 2v10h10V7H7Z'} />
    </svg>
  </span>
)
export const MarkdownViewer = ({ source }) => <div className='cx-md-view'>{String(source ?? '')}</div>
export const Dialog = ({ open, children }) => (open ? <div role='dialog'>{children}</div> : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className, align }) => (
  <div className='cx-menu-anchor' data-popover-align={align}>
    {trigger}
    {open ? (
      <div className={['cx-shim-popover-float', className].filter(Boolean).join(' ')} role={role} aria-label={ariaLabel}>
        {content}
      </div>
    ) : null}
  </div>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useMemo, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { ChatTurnList } from ${p('src/chat-turn-list.tsx')}
import { buildDelegatedSessionLookup } from ${p('src/delegated-session-target.ts')}
import ${p('src/conversation.css')}
import ${p('src/message-history.css')}
import ${p('src/message-interactions.css')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const openedSessions = []
window.__openedSessions = openedSessions

const CATALOG_SESSIONS = [
  {
    ref: { providerId: 'claude', remoteSessionId: '019d6cd6-93c6-7733-b7c2' },
    title: '下一期 API 下线数据分析',
    state: 'active',
    updatedAt: '2026-12-12T10:00:00.000Z',
  },
  {
    ref: { providerId: 'codex', remoteSessionId: 'sess-current' },
    title: '当前执行会话',
    state: 'active',
    updatedAt: '2026-12-12T10:05:00.000Z',
  },
  {
    ref: { providerId: 'mesh:node_mac_studio:openai', remoteSessionId: 'sess-mesh-known' },
    title: '远端性能分析',
    mesh: { nodeId: 'node_mac_studio', displayName: 'Mac Studio' },
    state: 'active',
    updatedAt: '2026-12-12T10:06:00.000Z',
  },
]

const DELEGATED_KNOWN_RAW = '[CordisX delegated input {"kind":"agent-delegated","sessionId":"019d6cd6-93c6-7733-b7c2","operationId":"op-del-known"}]\\n\\n请根据上一轮数据分析结果生成 API 下线影响清单。'
const DELEGATED_OFFPAGE_RAW = '[CordisX delegated input {"kind":"agent-delegated","sessionId":"sess-offpage-9876543210","operationId":"op-del-offpage"}]\\n\\n检查尚未加载到侧栏的历史来源会话。'
const DELEGATED_MESH_KNOWN_RAW = '@cordisx/message/2 {"v":1,"kind":"agent-delegated","source":{"originSession":{"providerId":"mesh:node_mac_studio:openai","nodeId":"node_mac_studio","sessionId":"sess-mesh-known"}}}\\n\\n汇总 Mac Studio 节点上的性能分析结果。'
const DELEGATED_MESH_OFFPAGE_RAW = '@cordisx/message/2 {"v":1,"kind":"agent-delegated","source":{"originSession":{"providerId":"mesh:node_c6a633b89cd4e9d54f395ac9:openai","sessionId":"sess-mesh-offpage"}}}\\n\\n检查未预加载的远端节点会话。'
const DELEGATED_SELF_RAW = '[CordisX delegated input {"kind":"agent-delegated","sessionId":"sess-current"}]\\n\\n指向当前会话自身的委派输入应保持不可点击。'
const DELEGATED_BARE_RAW = '[CordisX delegated input]\\n\\n无 sessionId 的委派输入应保持不可点击。'

const SAMPLE_CHAT = {
  ref: { providerId: 'codex', remoteSessionId: 'sess-current' },
  title: '当前执行会话',
  model: { providerId: 'codex', modelId: 'gpt-5.4' },
  cwd: '/workspace/cordisx',
  state: 'active',
  turns: [
    {
      id: 'turn-known',
      state: 'completed',
      items: [
        { id: 'u-known', kind: 'user-message', text: DELEGATED_KNOWN_RAW },
        { id: 'a-known', kind: 'assistant-message', text: '已整理完成：共涉及 3 个外部调用方接口，建议分两批灰度下线。' },
      ],
    },
    {
      id: 'turn-offpage',
      state: 'completed',
      items: [
        { id: 'u-offpage', kind: 'user-message', text: DELEGATED_OFFPAGE_RAW },
      ],
    },
    {
      id: 'turn-mesh-known',
      state: 'completed',
      items: [
        { id: 'u-mesh-known', kind: 'user-message', text: DELEGATED_MESH_KNOWN_RAW },
      ],
    },
    {
      id: 'turn-mesh-offpage',
      state: 'completed',
      items: [
        { id: 'u-mesh-offpage', kind: 'user-message', text: DELEGATED_MESH_OFFPAGE_RAW },
      ],
    },
    {
      id: 'turn-self',
      state: 'completed',
      items: [
        { id: 'u-self', kind: 'user-message', text: DELEGATED_SELF_RAW },
      ],
    },
    {
      id: 'turn-bare',
      state: 'completed',
      items: [
        { id: 'u-bare', kind: 'user-message', text: DELEGATED_BARE_RAW },
      ],
    },
  ],
}

function App() {
  const logRef = useRef(null)
  const delegatedSessionLookup = useMemo(() => buildDelegatedSessionLookup(CATALOG_SESSIONS), [])
  return (
    <div className='cx-conversations' style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <div className='cx-chat-main' style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <ChatTurnList
          t={t}
          chat={SAMPLE_CHAT}
          error=''
          logRef={logRef}
          busy={false}
          delegatedSessionLookup={delegatedSessionLookup}
          onOpenSession={ref => {
            openedSessions.push(ref)
          }}
          onScrollStickChange={() => {}}
          onCopyMessage={() => {}}
          onQuoteMessage={() => {}}
          onCommentMessage={() => {}}
        />
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
window.__delegatedJumpReady = true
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
        --cx-text: #f3f4f6;
        --cx-muted: #9ca3af;
        --cx-accent: #60a5fa;
        --cx-hover: rgba(255, 255, 255, 0.08);
        --cx-pressed: rgba(255, 255, 255, 0.14);
        --cx-focus: #60a5fa;
        background: #111318;
        color: #f3f4f6;
      }
      :root[data-theme="light"] {
        color-scheme: light;
        --cx-surface: #ffffff;
        --cx-surface-raised: #f8fafc;
        --cx-border: rgba(15, 23, 42, 0.12);
        --cx-text: #0f172a;
        --cx-muted: #64748b;
        --cx-accent: #2563eb;
        --cx-hover: rgba(15, 23, 42, 0.06);
        --cx-pressed: rgba(15, 23, 42, 0.12);
        --cx-focus: #2563eb;
        background: #ffffff;
        color: #0f172a;
      }
      body { background: var(--cx-surface); color: var(--cx-text); }
      .cxr-ui-icon { display: inline-flex; align-items: center; justify-content: center; width: 1em; height: 1em; line-height: 0; }
      .cxr-ui-icon > svg { display: block; width: 100%; height: 100%; }
      .cx-chat-log { flex: 1; overflow-y: auto; padding: 24px 32px; box-sizing: border-box; }
      .cx-log-inner { max-width: 780px; margin: 0 auto; display: flex; flex-direction: column; gap: 22px; }
      .cx-menu-anchor { position: relative; display: inline-flex; align-items: center; }
      .cx-shim-popover-float {
        position: absolute;
        top: calc(100% + 6px);
        right: 0;
        z-index: 40;
        border: 1px solid var(--cx-border);
        box-shadow: 0 14px 38px rgba(0, 0, 0, 0.28);
        background: var(--cx-surface-raised);
      }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )

  return outDir
}

test('Headless Chrome E2E: delegated badge and detail popover source session jump cleanly in dark & light themes', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const screenshotDir = process.env.DELEGATED_JUMP_SCREENSHOT_DIR
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true })

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-delegated-jump-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildDelegatedJumpHarness(workDir)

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

    const capture = async filename => {
      if (!screenshotDir) return
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(screenshotDir, filename), Buffer.from(data, 'base64'))
    }

    try {
      await cdp('Page.enable')
      await cdp('Runtime.enable')
      await cdp('Emulation.setDeviceMetricsOverride', {
        width: 920,
        height: 760,
        deviceScaleFactor: 2,
        mobile: false,
      })

      await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
      await evalJson(`new Promise((resolve, reject) => {
        const start = Date.now()
        const tick = () => {
          if (window.__delegatedJumpReady && document.querySelector('[data-item-id="u-known"]')) return resolve(true)
          if (Date.now() - start > 10000) return reject(new Error('harness not ready'))
          setTimeout(tick, 30)
        }
        tick()
      })`)

      // 1. Inspect rendered DOM elements across all 4 cases
      const domAudit = await evalJson(`(() => {
        const inspect = itemId => {
          const el = document.querySelector('[data-item-id="' + itemId + '"] [data-envelope-delegated-icon="true"]')
          if (!el) return null
          const rect = el.getBoundingClientRect()
          const style = getComputedStyle(el)
          return {
            tagName: el.tagName,
            type: el.getAttribute('type'),
            isJump: el.getAttribute('data-envelope-delegated-jump'),
            delegatedNode: el.getAttribute('data-envelope-delegated-node'),
            ariaLabel: el.getAttribute('aria-label'),
            cursor: style.cursor,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          }
        }
        return {
          known: inspect('u-known'),
          offpage: inspect('u-offpage'),
          meshKnown: inspect('u-mesh-known'),
          meshOffpage: inspect('u-mesh-offpage'),
          self: inspect('u-self'),
          bare: inspect('u-bare'),
        }
      })()`)

      assert.equal(domAudit.known.tagName, 'BUTTON')
      assert.equal(domAudit.known.type, 'button')
      assert.equal(domAudit.known.isJump, 'true')
      assert.equal(domAudit.known.ariaLabel, '前往委派来源会话：下一期 API 下线数据分析')
      assert.equal(domAudit.known.cursor, 'pointer')
      assert.equal(domAudit.known.width, 20)
      assert.equal(domAudit.known.height, 20)

      assert.equal(domAudit.offpage.tagName, 'BUTTON')
      assert.equal(domAudit.offpage.isJump, 'true')
      assert.equal(domAudit.offpage.delegatedNode, null)
      assert.match(domAudit.offpage.ariaLabel, /^前往委派来源会话：sess-offpage-/u)

      assert.equal(domAudit.meshKnown.tagName, 'BUTTON')
      assert.equal(domAudit.meshKnown.isJump, 'true')
      assert.equal(domAudit.meshKnown.delegatedNode, 'node_mac_studio')
      assert.equal(domAudit.meshKnown.ariaLabel, '前往委派来源会话：远端性能分析 · Mac Studio')

      assert.equal(domAudit.meshOffpage.tagName, 'BUTTON')
      assert.equal(domAudit.meshOffpage.isJump, 'true')
      assert.equal(domAudit.meshOffpage.delegatedNode, 'node_c6a633b89cd4e9d54f395ac9')
      assert.equal(domAudit.meshOffpage.ariaLabel, '前往委派来源会话：sess-mesh-offpage · node_c6a633b89')

      assert.equal(domAudit.self.tagName, 'SPAN')
      assert.equal(domAudit.self.isJump, null)
      assert.equal(domAudit.self.cursor, 'default')

      assert.equal(domAudit.bare.tagName, 'SPAN')
      assert.equal(domAudit.bare.isJump, null)
      assert.equal(domAudit.bare.cursor, 'default')

      // 2. Hover the known delegated icon button in dark theme and capture 2x Retina screenshot
      await cdp('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: domAudit.known.x,
        y: domAudit.known.y,
      })
      await evalJson(`new Promise(r => setTimeout(r, 180))`)
      const hoverState = await evalJson(`(() => {
        const tip = document.querySelector('[data-item-id="u-known"] .cx-envelope-tooltip')
        return tip ? { text: tip.textContent, visibility: getComputedStyle(tip).visibility } : null
      })()`)
      assert.equal(hoverState.text, '前往委派来源会话：下一期 API 下线数据分析')
      assert.equal(hoverState.visibility, 'visible')
      await capture('01-dark-badge-hover.png')

      // 3. Click known delegated icon button -> fires onOpenSession with resolved providerId & sessionId
      await cdp('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: domAudit.known.x,
        y: domAudit.known.y,
        button: 'left',
        clickCount: 1,
      })
      await cdp('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: domAudit.known.x,
        y: domAudit.known.y,
        button: 'left',
        clickCount: 1,
      })
      const afterBadgeClick = await evalJson(`window.__openedSessions.slice()`)
      assert.deepEqual(afterBadgeClick, [
        { providerId: 'claude', remoteSessionId: '019d6cd6-93c6-7733-b7c2' },
      ])

      // 4. Click off-page delegated icon button -> falls back to current session's providerId ('codex')
      await cdp('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: domAudit.offpage.x,
        y: domAudit.offpage.y,
        button: 'left',
        clickCount: 1,
      })
      await cdp('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: domAudit.offpage.x,
        y: domAudit.offpage.y,
        button: 'left',
        clickCount: 1,
      })
      const afterOffpageClick = await evalJson(`window.__openedSessions.slice()`)
      assert.deepEqual(afterOffpageClick[1], {
        providerId: 'codex',
        remoteSessionId: 'sess-offpage-9876543210',
      })

      // 5. Open the detail popover on u-known, capture dark theme popover screenshot, then click source-session link
      await evalJson(`document.querySelector('[data-item-id="u-known"] [data-envelope-detail-trigger="true"]').click()`)
      await evalJson(`new Promise(r => setTimeout(r, 120))`)
      const popoverState = await evalJson(`(() => {
        const btn = document.querySelector('[data-item-id="u-known"] [data-envelope-delegated-popover-jump="true"]')
        if (!btn) return null
        const rect = btn.getBoundingClientRect()
        return {
          text: btn.textContent,
          ariaLabel: btn.getAttribute('aria-label'),
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        }
      })()`)
      assert.ok(popoverState, 'popover source-session jump button should be rendered')
      assert.match(popoverState.text, /下一期 API 下线数据分析/u)
      assert.match(popoverState.text, /019d6cd6-93c6-7733-b7c2/u)
      assert.match(popoverState.text, /前往会话/u)
      await capture('02-dark-popover-link.png')

      // Click source-session link in popover -> navigates AND closes popover
      await cdp('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: popoverState.x,
        y: popoverState.y,
        button: 'left',
        clickCount: 1,
      })
      await cdp('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: popoverState.x,
        y: popoverState.y,
        button: 'left',
        clickCount: 1,
      })
      await evalJson(`new Promise(r => setTimeout(r, 80))`)
      const afterPopoverClick = await evalJson(`({
        opened: window.__openedSessions.slice(),
        popoverStillOpen: Boolean(document.querySelector('[data-item-id="u-known"] [data-envelope-detail-card="true"]')),
      })`)
      assert.equal(afterPopoverClick.popoverStillOpen, false)
      assert.deepEqual(afterPopoverClick.opened[2], {
        providerId: 'claude',
        remoteSessionId: '019d6cd6-93c6-7733-b7c2',
      })

      // 5b. Cross-node Mesh jump buttons navigate with exact mesh:<nodeId>:<provider> providerId
      await evalJson(
        `document.querySelector('[data-item-id="u-mesh-known"] [data-envelope-delegated-jump="true"]').click()`,
      )
      await evalJson(
        `document.querySelector('[data-item-id="u-mesh-offpage"] [data-envelope-delegated-jump="true"]').click()`,
      )
      const afterMeshClicks = await evalJson(`window.__openedSessions.slice()`)
      assert.deepEqual(afterMeshClicks[3], {
        providerId: 'mesh:node_mac_studio:openai',
        remoteSessionId: 'sess-mesh-known',
      })
      assert.deepEqual(afterMeshClicks[4], {
        providerId: 'mesh:node_c6a633b89cd4e9d54f395ac9:openai',
        remoteSessionId: 'sess-mesh-offpage',
      })

      await evalJson(
        `document.querySelector('[data-item-id="u-mesh-known"] [data-envelope-detail-trigger="true"]').click()`,
      )
      await evalJson(`new Promise(r => setTimeout(r, 80))`)
      const meshPopoverText = await evalJson(
        `document.querySelector('[data-item-id="u-mesh-known"] [data-envelope-detail-card="true"]')?.textContent ?? ''`,
      )
      assert.match(meshPopoverText, /来源节点/u)
      assert.match(meshPopoverText, /node_mac_studio/u)
      await evalJson(
        `document.querySelector('[data-item-id="u-mesh-known"] [data-envelope-detail-trigger="true"]').click()`,
      )

      // 6. Switch to light theme, hover badge & open popover, capture 2x Retina light screenshots
      await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
      await cdp('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: domAudit.known.x,
        y: domAudit.known.y,
      })
      await evalJson(`new Promise(r => setTimeout(r, 180))`)
      await capture('03-light-badge-hover.png')

      await evalJson(`document.querySelector('[data-item-id="u-known"] [data-envelope-detail-trigger="true"]').click()`)
      await evalJson(`new Promise(r => setTimeout(r, 120))`)
      await capture('04-light-popover-link.png')
    } finally {
      ws.close()
    }
  } finally {
    chrome.kill('SIGKILL')
    await new Promise(resolve => {
      if (chrome.exitCode !== null || chrome.killed === false) return resolve()
      const timer = setTimeout(resolve, 2000)
      chrome.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
    await new Promise(resolve => server.close(resolve))
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
})
