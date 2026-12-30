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

async function buildOptimisticSendHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
export const Button = ({ children, variant, presentation, ...rest }) => (
  <button type='button' data-variant={variant} data-presentation={presentation} {...rest}>{children}</button>
)
export const Icon = ({ name, className, ...rest }) => (
  <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' {...rest}>
    <circle cx='8' cy='8' r='5' stroke='currentColor' strokeWidth='1.4' />
  </svg>
)
export const MarkdownViewer = ({ source }) => <p className='cx-md-p'>{String(source ?? '')}</p>
export const Dialog = ({ open, children }) => (open ? <div role='dialog'>{children}</div> : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => (
  <div className='cx-menu-anchor'>
    {trigger}
    {open ? <div className={className} role={role} aria-label={ariaLabel}>{content}</div> : null}
  </div>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/message-history.css')}
import ${p('src/optimistic-send.css')}
import { OptimisticSendList } from ${p('src/optimistic-send-list.tsx')}
import { createOptimisticSendEntry } from ${p('src/optimistic-sends-store.ts')}
import { messages } from ${p('src/locales.ts')}

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

function makeSnapshot(text) {
  return {
    editorDraft: { text, note: '' },
    sourceDraft: { text, note: '' },
    quotes: [],
    annotations: [],
    reviewComments: [],
    fileReferences: [],
    stagedAttachments: [],
  }
}

const entries = [
  createOptimisticSendEntry({
    id: 'entry-sending',
    sessionKey: 'sess-1',
    mode: 'send',
    composedText: '要仔细分析',
    baselineTurnCount: 1,
    baselineTurnIds: ['turn-normal'],
    snapshot: makeSnapshot('要仔细分析'),
  }),
  {
    ...createOptimisticSendEntry({
      id: 'entry-retrying',
      sessionKey: 'sess-1',
      mode: 'send',
      composedText: '正在重试的消息',
      baselineTurnCount: 1,
      baselineTurnIds: ['turn-normal'],
      snapshot: makeSnapshot('正在重试的消息'),
    }),
    status: 'sending',
    retrying: true,
  },
  {
    ...createOptimisticSendEntry({
      id: 'entry-failed',
      sessionKey: 'sess-1',
      mode: 'send',
      composedText: '发送失败的消息',
      baselineTurnCount: 1,
      baselineTurnIds: ['turn-normal'],
      snapshot: makeSnapshot('发送失败的消息'),
    }),
    status: 'failed',
    errorMessage: '网络连接失败，请重试。',
  },
  {
    ...createOptimisticSendEntry({
      id: 'entry-uncertain',
      sessionKey: 'sess-1',
      mode: 'send',
      composedText: '结果待确认的消息',
      baselineTurnCount: 1,
      baselineTurnIds: ['turn-normal'],
      snapshot: makeSnapshot('结果待确认的消息'),
    }),
    status: 'uncertain',
    errorMessage: tZh('optimistic.send.uncertain'),
  },
]

const noopActions = {
  onRetry: () => {},
  onEdit: () => {},
  onReconcile: () => {},
  onDiscard: () => {},
}

function HarnessApp() {
  const [theme, setTheme] = useState('light')

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  window.__optimisticSendHarness = { setTheme }

  return (
    <div className='cx-conversations' data-theme={theme}>
      <div className='cx-chat-pane'>
        <div className='cx-chat-stage'>
          <div className='cx-chat-log'>
            <div className='cx-log-inner'>
              <section className='cx-turn' data-turn-id='turn-normal' data-state='completed'>
                <article
                  className='cx-chat-message'
                  data-role='user-message'
                  data-item-id='normal-user'
                  aria-label={tZh('user')}
                >
                  <div className='cx-chat-bubble'>
                    <p className='cx-md-p'>先分析，不跑</p>
                  </div>
                </article>
              </section>
              <OptimisticSendList t={tZh} entries={entries} actions={noopActions} />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<HarnessApp />)
`

  await writeFile(entryPath, harnessSource, 'utf8')

  await viteBuild({
    root: workDir,
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: {
      alias: {
        'cordisx/react/jsx-runtime': path.join(PROJECT_ROOT, 'node_modules/react/jsx-runtime'),
        'cordisx/react/jsx-dev-runtime': path.join(PROJECT_ROOT, 'node_modules/react/jsx-dev-runtime'),
        'cordisx/react': path.join(PROJECT_ROOT, 'node_modules/react'),
        'cordisx/ui': uiShimPath,
        'cordisx/contracts': path.join(PROJECT_ROOT, 'node_modules/cordisx/dist/src/contracts.js'),
        'react-dom/client': path.join(PROJECT_ROOT, 'node_modules/react-dom/client'),
        react: path.join(PROJECT_ROOT, 'node_modules/react'),
      },
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      lib: { entry: entryPath, formats: ['es'], fileName: () => 'bundle.js', cssFileName: 'bundle' },
    },
  })

  await writeFile(
    path.join(outDir, 'index.html'),
    `<!doctype html><html data-theme="light"><head><meta charset="utf-8"><link rel="stylesheet" href="/bundle.css"><style>
      :root, [data-theme="light"] {
        --cx-surface: #ffffff;
        --cx-text: #0f172a;
        --cx-muted: #64748b;
        --cx-border: rgba(15, 23, 42, 0.12);
        --cx-hover: rgba(15, 23, 42, 0.05);
        --cx-primary: #2563eb;
        --cx-focus: #2563eb;
        --cx-danger: #dc2626;
        --cx-warning: #d97706;
      }
      [data-theme="dark"] {
        --cx-surface: #0f1117;
        --cx-text: #eef2f8;
        --cx-muted: #98a2b3;
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-hover: rgba(255, 255, 255, 0.06);
        --cx-primary: #60a5fa;
        --cx-focus: #60a5fa;
        --cx-danger: #f87171;
        --cx-warning: #fbbf24;
      }
      html, body, #root {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif;
        font-size: 14px;
        background: var(--cx-surface);
        color: var(--cx-text);
      }
      .cx-conversations {
        display: flex;
        flex-direction: column;
        width: 100vw;
        height: 100vh;
        background: var(--cx-surface);
        color: var(--cx-text);
      }
      .cx-chat-pane {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
      }
      .cx-md-p {
        margin: 0;
      }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )

  return outDir
}

function startStaticServer(dir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqPath = (req.url || '/').split('?')[0]
        const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/u, '')
        const full = path.join(dir, rel)
        const data = await readFile(full)
        const ct = rel.endsWith('.html')
          ? 'text/html; charset=utf-8'
          : rel.endsWith('.js')
          ? 'application/javascript; charset=utf-8'
          : rel.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : 'application/octet-stream'
        res.writeHead(200, { 'content-type': ct })
        res.end(data)
      } catch {
        res.writeHead(404)
        res.end('Not found')
      }
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({ server, port: addr.port })
    })
  })
}

async function launchChromeCdp(chromeBin, profileDir) {
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      '--window-size=840,680',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )

  let stderr = ''
  const wsUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL')
      reject(new Error(`Timed out waiting for Chrome DevTools URL. stderr=${stderr}`))
    }, 15_000)

    const onChunk = chunk => {
      stderr += chunk.toString('utf8')
      const match = /DevTools listening on (ws:\/\/[^\s]+)/u.exec(stderr)
      if (match) {
        clearTimeout(timeout)
        resolve(match[1])
      }
    }
    proc.stderr.on('data', onChunk)
    proc.stdout.on('data', onChunk)
    proc.once('exit', code => {
      clearTimeout(timeout)
      reject(new Error(`Chrome exited early with code ${code}. stderr=${stderr}`))
    })
  })

  const port = new URL(wsUrl).port
  const targetsResp = await fetch(`http://127.0.0.1:${port}/json/list`)
  const targets = await targetsResp.json()
  const pageTarget = targets.find(t => t.type === 'page') ?? targets[0]
  assert.ok(pageTarget?.webSocketDebuggerUrl, 'expected a DevTools page target')

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const exceptions = []
  ws.addEventListener('message', event => {
    const msg = JSON.parse(String(event.data))
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)))
      else resolve(msg.result)
    } else if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params?.exceptionDetails?.text || 'Runtime exception')
    }
  })

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })

  const evalJson = async expression => {
    const res = await send('Runtime.evaluate', {
      expression: `(async () => JSON.stringify(await (${expression})()))()`,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(`CDP eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`)
    }
    return JSON.parse(res.result.value)
  }

  const close = async () => {
    try {
      ws.close()
    } catch { /* ignore */ }
    proc.kill('SIGTERM')
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        proc.kill('SIGKILL')
        resolve()
      }, 3_000)
      proc.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width: 840,
    height: 680,
    deviceScaleFactor: 2,
    mobile: false,
  })

  return { send, evalJson, close, exceptions }
}

test('Real Headless Chrome 2x Retina: initial sending is clean and abnormal optimistic indicators sit cleanly left of right-aligned bubbles', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome/Chromium binary not available in this environment')
    return
  }

  const screenshotDir = process.env.OPTIMISTIC_SEND_SCREENSHOT_DIR || ''
  if (screenshotDir) {
    await mkdir(screenshotDir, { recursive: true })
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-optimistic-send-chrome-'))
  const profileDir = path.join(workDir, 'chrome-profile')
  let server
  let cdp

  const saveScreenshot = async name => {
    if (!screenshotDir) return
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(screenshotDir, `${name}.png`), Buffer.from(shot.data, 'base64'))
  }

  const measureGeometry = `async () => {
    const normalBubble = document.querySelector('[data-item-id="normal-user"] .cx-chat-bubble')
    const normalRect = normalBubble.getBoundingClientRect()
    const readRow = id => {
      const section = document.querySelector('[data-optimistic-send-id="' + id + '"]')
      const bubble = section.querySelector('.cx-chat-bubble')
      const bubbleRect = bubble.getBoundingClientRect()
      const side = section.querySelector('.cx-optimistic-send-side')
      const sideRect = side ? side.getBoundingClientRect() : null
      return {
        id,
        text: section.textContent,
        bubbleRight: bubbleRect.right,
        bubbleLeft: bubbleRect.left,
        bubbleCenterY: bubbleRect.top + bubbleRect.height / 2,
        bubbleOpacity: getComputedStyle(bubble).opacity,
        sideCount: section.querySelectorAll('.cx-optimistic-send-side').length,
        sideStatus: side?.dataset.status ?? null,
        sideRight: sideRect?.right ?? null,
        sideCenterY: sideRect ? sideRect.top + sideRect.height / 2 : null,
      }
    }
    return {
      normalRight: normalRect.right,
      sending: readRow('entry-sending'),
      retrying: readRow('entry-retrying'),
      failed: readRow('entry-failed'),
      uncertain: readRow('entry-uncertain'),
    }
  }`

  const verifyTheme = async theme => {
    await cdp.evalJson(`async () => {
      window.__optimisticSendHarness.setTheme(${JSON.stringify(theme)})
      await new Promise(r => setTimeout(r, 200))
      return true
    }`)
    const g = await cdp.evalJson(measureGeometry)

    // Initial sending: clean bubble, no side indicator, opacity 1, no 发送中…
    assert.equal(g.sending.sideCount, 0, `${theme}: initial sending must render zero side indicators`)
    assert.equal(g.sending.bubbleOpacity, '1', `${theme}: initial sending bubble must remain opacity 1`)
    assert.doesNotMatch(g.sending.text, /发送中…/u, `${theme}: initial sending must not render 发送中…`)
    assert.ok(
      Math.abs(g.sending.bubbleRight - g.normalRight) <= 0.5,
      `${theme}: sending right edge mismatch: ${JSON.stringify(g)}`,
    )

    // Abnormal states: strictly to the left of bubble (>= 4px gap), vertically centered (<= 1.5px), right edge aligned (<= 0.5px)
    for (const [key, expectedStatus] of [['retrying', 'retrying'], ['failed', 'failed'], ['uncertain', 'uncertain']]) {
      const row = g[key]
      assert.equal(row.sideCount, 1, `${theme}: ${key} must render 1 side indicator`)
      assert.equal(row.sideStatus, expectedStatus, `${theme}: ${key} side status mismatch`)
      assert.ok(
        row.sideRight <= row.bubbleLeft - 4,
        `${theme}: ${key} side indicator must sit >= 4px left of bubble: ${JSON.stringify(row)}`,
      )
      assert.ok(
        Math.abs(row.sideCenterY - row.bubbleCenterY) <= 1.5,
        `${theme}: ${key} side indicator must be vertically centered: ${JSON.stringify(row)}`,
      )
      assert.ok(
        Math.abs(row.bubbleRight - g.normalRight) <= 0.5,
        `${theme}: ${key} bubble right edge mismatch vs normal (${g.normalRight}): ${JSON.stringify(row)}`,
      )
    }

    await saveScreenshot(`optimistic-send-left-status-${theme}`)
  }

  try {
    const distDir = await buildOptimisticSendHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, profileDir)

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${started.port}/` })
    await cdp.evalJson(`async () => {
      for (let i = 0; i < 60; i++) {
        if (window.__optimisticSendHarness && document.querySelector('[data-optimistic-send-id="entry-uncertain"]')) {
          return true
        }
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error('Harness did not mount in time')
    }`)

    await verifyTheme('light')
    await verifyTheme('dark')
    assert.deepEqual(cdp.exceptions, [], `Unexpected runtime exceptions: ${cdp.exceptions.join('; ')}`)
  } finally {
    await cdp?.close()
    if (server) {
      await new Promise(resolve => server.close(resolve))
    }
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
