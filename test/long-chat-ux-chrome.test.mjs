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

async function buildChromeHarness(workDir) {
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
  <svg className={className} viewBox='0 0 16 16' fill='none' {...rest}>
    <circle cx='8' cy='8' r='5' stroke='currentColor' strokeWidth='1.4' />
  </svg>
)
export const SearchField = ({ className, value, onChange, ...rest }) => (
  <input
    {...rest}
    type='text'
    role='searchbox'
    className={className}
    value={value}
    onChange={e => onChange(e.currentTarget.value)}
  />
)
export const MarkdownViewer = ({ source }) => (
  <div className='cx-markdown-shim'>{String(source ?? '')}</div>
)
export const MarkdownEditor = React.forwardRef(({ value = '', onChange, ...rest }, ref) => {
  React.useImperativeHandle(ref, () => ({
    focus: () => {},
    getSelection: () => ({ start: 0, end: 0 }),
    setSelection: () => {},
  }))
  return <textarea value={value} onChange={e => onChange?.(e.currentTarget.value)} {...rest} />
})
`,
    'utf8',
  )

  const harnessSource = `
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/message-history.css')}
import ${p('src/session-timeline.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/message-interactions.css')}
import { ChatPane } from ${p('src/chat-pane.tsx')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const MODELS = [
  {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', modelId: 'gpt-5.4' },
    hostId: 'codex-local',
    label: 'GPT-5.4',
    features: ['configure-idle-model/v1', 'creation-settings/v1'],
  },
]

const TOTAL_TURNS = 160
const TARGET_A = { providerId: 'openai', remoteSessionId: 'sess-long-160' }
const TARGET_B = { providerId: 'openai', remoteSessionId: 'sess-slow-cancel' }

function makeTurn(index) {
  const start = Date.UTC(2026, 11, 10, 9, 0, 0) + index * 60_000
  return {
    id: 'turn-' + index,
    state: 'completed',
    createdAt: new Date(start).toISOString(),
    completedAt: new Date(start + 12_000).toISOString(),
    items: [
      {
        id: 'user-' + index,
        kind: 'user-message',
        createdAt: new Date(start).toISOString(),
        text: '第 ' + index + ' 轮提问：排查长对话时间线渐进回填与滚动到底部悬浮按钮的交互细节。',
      },
      {
        id: 'assistant-' + index,
        kind: 'assistant-message',
        createdAt: new Date(start + 6_000).toISOString(),
        text: [
          '第 ' + index + ' 轮回复：已完成渐进式历史加载与视口锚点稳定性校验。',
          '首屏先渲染最新一页，随后平滑补齐最近 100 轮时间线刻度，向上滚动时自动按页续载更早历史。',
        ].join('\\n'),
      },
    ],
  }
}

const ALL_TURNS = Array.from({ length: TOTAL_TURNS }, (_, idx) => makeTurn(idx + 1))

function Harness() {
  const [theme, setTheme] = useState('light')
  const [mounted, setMounted] = useState(true)
  const [activeTarget, setActiveTarget] = useState(TARGET_A)
  const [syncSeq, setSyncSeq] = useState(0)
  const liveExtraTurnsRef = useRef([])
  const readLogRef = useRef([])
  const slowResolveRef = useRef(null)

  const platformRef = useRef(null)
  if (!platformRef.current) {
    platformRef.current = {
      status: () => ({
        hostId: 'codex-local',
        mode: 'local',
        supportedCapabilities: ['tasks.read', 'tasks.control', 'turns.submit', 'turns.control'],
      }),
      tasks: {
        read: async req => {
          const limit = req?.limit ?? 30
          const beforeCursor = req?.beforeCursor
          const sessId = req?.session?.remoteSessionId ?? TARGET_A.remoteSessionId
          readLogRef.current.push({ sessId, limit, beforeCursor: beforeCursor ?? null })

          if (sessId === TARGET_B.remoteSessionId) {
            if (!beforeCursor) {
              return {
                ok: true,
                value: {
                  contract: 'cordisx.platform-session/v1',
                  schemaVersion: 1,
                  ref: TARGET_B,
                  hostId: 'codex-local',
                  model: { providerId: 'openai', modelId: 'gpt-5.4' },
                  cwd: '/workspace/cordisx',
                  title: 'Slow Backfill Cancellation Session',
                  state: 'active',
                  createdAt: '2026-12-10T09:00:00.000Z',
                  updatedAt: '2026-12-10T11:40:00.000Z',
                  hasOlderTurns: true,
                  nextBeforeCursor: 'slow-c-1',
                  totalTurnCount: 120,
                  turns: ALL_TURNS.slice(90, 120),
                },
              }
            }
            await new Promise(resolve => {
              slowResolveRef.current = resolve
            })
            return {
              ok: true,
              value: {
                contract: 'cordisx.platform-session/v1',
                schemaVersion: 1,
                ref: TARGET_B,
                hostId: 'codex-local',
                model: { providerId: 'openai', modelId: 'gpt-5.4' },
                cwd: '/workspace/cordisx',
                title: 'Slow Backfill Cancellation Session',
                state: 'active',
                createdAt: '2026-12-10T09:00:00.000Z',
                updatedAt: '2026-12-10T11:40:00.000Z',
                hasOlderTurns: true,
                nextBeforeCursor: 'slow-c-2',
                totalTurnCount: 120,
                turns: ALL_TURNS.slice(60, 90),
              },
            }
          }

          const allCurrent = [...ALL_TURNS, ...liveExtraTurnsRef.current]
          const endIdx = beforeCursor ? Math.max(0, Number(beforeCursor.replace('before-', ''))) : allCurrent.length
          const startIdx = Math.max(0, endIdx - limit)
          const slice = allCurrent.slice(startIdx, endIdx)
          const hasOlder = startIdx > 0
          return {
            ok: true,
            value: {
              contract: 'cordisx.platform-session/v1',
              schemaVersion: 1,
              ref: TARGET_A,
              hostId: 'codex-local',
              model: { providerId: 'openai', modelId: 'gpt-5.4' },
              cwd: '/workspace/cordisx',
              title: 'Long Conversation Timeline & Scroll UX (160 turns)',
              state: 'active',
              createdAt: '2026-12-10T09:00:00.000Z',
              updatedAt: '2026-12-10T11:40:00.000Z',
              hasOlderTurns: hasOlder,
              ...(hasOlder ? { nextBeforeCursor: 'before-' + startIdx } : {}),
              totalTurnCount: allCurrent.length,
              turns: slice,
            },
          }
        },
        control: async () => ({ ok: false, error: { code: 'unsupported' } }),
      },
    }
  }

  const docsRef = useRef(null)
  if (!docsRef.current) {
    const store = new Map()
    docsRef.current = {
      load: async id => {
        const snap = store.get(id)
        return snap ? { status: 'loaded', snapshot: snap } : { status: 'missing' }
      },
      save: async (id, value, revision) => {
        const next = { schemaVersion: 1, revision: (revision ?? 0) + 1, value }
        store.set(id, next)
        return { status: 'saved', snapshot: next }
      },
    }
  }

  window.__LONG_CHAT_TEST__ = {
    setTheme: next => setTheme(next),
    getReadLog: () => readLogRef.current.slice(),
    appendTurnAndRefresh: () => {
      const nextIndex = TOTAL_TURNS + liveExtraTurnsRef.current.length + 1
      liveExtraTurnsRef.current = [...liveExtraTurnsRef.current, makeTurn(nextIndex)]
      setSyncSeq(n => n + 1)
      return nextIndex
    },
    switchToSlowSession: () => {
      readLogRef.current = []
      setSyncSeq(0)
      setActiveTarget(TARGET_B)
      setMounted(true)
    },
    unmountChat: () => setMounted(false),
    releaseSlowPage: () => {
      slowResolveRef.current?.()
      slowResolveRef.current = null
    },
  }

  return (
    <div className='cx-conversations' data-embedded='true' data-cordisx-app-theme={theme}>
      <div className='cx-chat-main'>
        {mounted && (
          <ChatPane
            key={activeTarget.providerId + ':' + activeTarget.remoteSessionId}
            t={t}
            platform={platformRef.current}
            documents={docsRef.current}
            target={activeTarget}
            models={MODELS}
            externalSyncSeq={syncSeq}
            updateSummary={() => {}}
          />
        )}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Harness />)
`

  await writeFile(entryPath, harnessSource, 'utf8')
  await viteBuild({
    root: PROJECT_ROOT,
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: {
      alias: {
        'cordisx/react': path.join(PROJECT_ROOT, 'node_modules/react'),
        'cordisx/ui': uiShimPath,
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
    `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/bundle.css"><style>
*{box-sizing:border-box}
html,body,#root{margin:0;padding:0;width:100%;height:100vh;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",system-ui,sans-serif}
.cx-conversations[data-cordisx-app-theme="light"]{
  --cx-surface:#ffffff;--cx-surface-raised:#f7f8fa;--cx-hover:rgba(15,23,42,.06);
  --cx-text:#1b1f24;--cx-muted:#57606a;--cx-border:rgba(15,23,42,.13);
  --cx-primary:#2667d4;--cx-focus:#2667d4;--cx-shadow:rgba(15,23,42,.14);
  background:var(--cx-surface);color:var(--cx-text);height:100vh;
}
.cx-conversations[data-cordisx-app-theme="dark"]{
  --cx-surface:#14171c;--cx-surface-raised:#1e232b;--cx-hover:rgba(241,245,249,.08);
  --cx-text:#eef2f7;--cx-muted:#9aa4b2;--cx-border:rgba(241,245,249,.14);
  --cx-primary:#5894ff;--cx-focus:#5894ff;--cx-shadow:rgba(0,0,0,.45);
  background:var(--cx-surface);color:var(--cx-text);height:100vh;
}
.cx-markdown-shim{white-space:pre-line;line-height:1.65;font-size:14px}
button{font:inherit}
</style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )
  return outDir
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const rel = ((req.url || '/').split('?')[0] === '/' ? 'index.html' : (req.url || '/').split('?')[0]).replace(
          /^\/+/u,
          '',
        )
        const data = await readFile(path.join(rootDir, rel))
        const ct = rel.endsWith('.js')
          ? 'text/javascript; charset=utf-8'
          : rel.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : 'text/html; charset=utf-8'
        res.writeHead(200, { 'content-type': ct })
        res.end(data)
      } catch {
        res.writeHead(404)
        res.end('Not found')
      }
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }))
  })
}

async function launchChromeCdp(chromeBin, userDataDir, url) {
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-sandbox',
      '--window-size=1120,760',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = ''
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL')
      } catch {
        // ignore
      }
      reject(new Error(`Timed out waiting for Chrome WS: ${stderr}`))
    }, 30_000)
    proc.stderr.on('data', chunk => {
      stderr += chunk.toString()
      const m = /DevTools listening on (ws:\/\/[^\s]+)/u.exec(stderr)
      if (m) {
        clearTimeout(timer)
        resolve(m[1])
      }
    })
    proc.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`Chrome exited (${code}): ${stderr}`))
    })
  })

  const targets = await (await fetch(`http://${new URL(wsUrl).host}/json/list`)).json()
  const pageTarget = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl)
  if (!pageTarget) throw new Error('No Chrome page target found')

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const exceptions = []
  const eventWaiters = new Map()
  ws.addEventListener('message', event => {
    const msg = JSON.parse(String(event.data))
    if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params)
    if (msg.method && eventWaiters.has(msg.method)) {
      const listeners = eventWaiters.get(msg.method)
      eventWaiters.delete(msg.method)
      for (const resolve of listeners) resolve(msg.params)
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    }
  })

  const waitForEvent = (method, timeoutMs = 15_000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for CDP event ${method}`)), timeoutMs)
      const list = eventWaiters.get(method) ?? []
      list.push(params => {
        clearTimeout(timer)
        resolve(params)
      })
      eventWaiters.set(method, list)
    })

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })

  await send('Runtime.enable')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1120,
    height: 760,
    deviceScaleFactor: 2,
    mobile: false,
  })
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  })
  const loaded = waitForEvent('Page.loadEventFired')
  await send('Page.navigate', { url })
  await loaded

  const evalJson = async expression => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${JSON.stringify(res.exceptionDetails)}`)
    }
    return res.result?.value
  }

  const capturePng = async filePath => {
    const res = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(filePath, Buffer.from(res.data, 'base64'))
  }

  const close = async () => {
    try {
      ws.close()
    } catch {
      // ignore
    }
    if (proc.exitCode === null) {
      await new Promise(resolve => {
        const timer = setTimeout(() => {
          try {
            proc.kill('SIGKILL')
          } catch {
            // ignore
          }
          resolve()
        }, 3000)
        proc.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
        try {
          proc.kill('SIGTERM')
        } catch {
          clearTimeout(timer)
          resolve()
        }
      })
    }
  }

  return { evalJson, capturePng, close, exceptions }
}

const chromeBin = findChromeBinary()

test(
  'Headless Chrome: long session backfills ~100 recent turns with dense timeline, floating scroll-to-bottom button, anchor-stable top auto-load, and unmount cancellation',
  { skip: !chromeBin },
  async t => {
    const workDir = await mkdtemp(path.join(tmpdir(), 'cx-long-chat-ux-'))
    const userDataDir = path.join(workDir, 'chrome-profile')
    const screenshotDir = process.env.CAPTURE_SCREENSHOT_DIR
    let server
    let cdp
    try {
      const distDir = await buildChromeHarness(workDir)
      const started = await startStaticServer(distDir)
      server = started.server
      cdp = await launchChromeCdp(chromeBin, userDataDir, started.url)

      // 1. Wait for progressive backfill to populate 100 recent turns while staying pinned at exact bottom.
      const afterBackfill = await cdp.evalJson(`new Promise((resolve, reject) => {
        const deadline = Date.now() + 10_000
        const check = () => {
          const log = document.querySelector('.cx-chat-log')
          const stage = document.querySelector('.cx-chat-stage')
          const nav = document.querySelector('.cx-timeline-nav')
          const list = document.querySelector('.cx-timeline-list')
          const ticks = document.querySelectorAll('button[data-timeline-entry]')
          const olderDot = document.querySelector('.cx-timeline-older-indicator')
          const turns = document.querySelectorAll('.cx-turn')
          if (log && stage && nav && list && turns.length === 100 && ticks.length === 100) {
            const stageRect = stage.getBoundingClientRect()
            const navRect = nav.getBoundingClientRect()
            resolve({
              turnCount: turns.length,
              tickCount: ticks.length,
              density: list.getAttribute('data-density'),
              hasOlderIndicator: Boolean(olderDot),
              scrollBtnVisibleAtBottom: Boolean(document.querySelector('.cx-scroll-bottom-btn')),
              distFromBottom: log.scrollHeight - log.clientHeight - log.scrollTop,
              navFitsStage: navRect.top >= stageRect.top - 1 && navRect.bottom <= stageRect.bottom + 1,
              firstTurnId: turns[0]?.getAttribute('data-turn-id'),
              lastTurnId: turns[turns.length - 1]?.getAttribute('data-turn-id'),
              readLog: window.__LONG_CHAT_TEST__.getReadLog(),
            })
            return
          }
          if (Date.now() > deadline) return reject(new Error('Timed out waiting for 100 backfilled turns'))
          setTimeout(check, 25)
        }
        check()
      })`)

      assert.equal(afterBackfill.turnCount, 100)
      assert.equal(afterBackfill.tickCount, 100)
      assert.equal(afterBackfill.density, 'dense')
      assert.equal(afterBackfill.hasOlderIndicator, true)
      assert.equal(afterBackfill.scrollBtnVisibleAtBottom, false, 'scroll-to-bottom button must hide at bottom')
      assert.ok(
        afterBackfill.distFromBottom <= 1,
        `expected bottom anchor preserved after backfill, got ${afterBackfill.distFromBottom}px`,
      )
      assert.equal(afterBackfill.navFitsStage, true, '100-tick timeline rail must stay bounded inside chat stage')
      assert.equal(afterBackfill.firstTurnId, 'turn-61')
      assert.equal(afterBackfill.lastTurnId, 'turn-160')
      assert.deepEqual(
        afterBackfill.readLog.map(r => ({ limit: r.limit, beforeCursor: r.beforeCursor })),
        [
          { limit: 30, beforeCursor: null },
          { limit: 30, beforeCursor: 'before-130' },
          { limit: 30, beforeCursor: 'before-100' },
          { limit: 10, beforeCursor: 'before-70' },
        ],
      )

      // 2. Scroll up mid-conversation -> floating scroll-to-bottom button appears cleanly above composer.
      const scrolledUp = await cdp.evalJson(`(async () => {
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const log = document.querySelector('.cx-chat-log')
        const targetTop = Math.max(400, Math.round(log.scrollHeight * 0.45))
        log.scrollTop = targetTop
        log.dispatchEvent(new Event('scroll'))
        await waitFrames()
        await new Promise(r => setTimeout(r, 60))

        const btn = document.querySelector('.cx-scroll-bottom-btn')
        const stage = document.querySelector('.cx-chat-stage')
        const dock = document.querySelector('.cx-composer-dock')
        const btnRect = btn?.getBoundingClientRect()
        const stageRect = stage?.getBoundingClientRect()
        const dockRect = dock?.getBoundingClientRect()
        const activeTick = document.querySelector('button[data-timeline-entry][data-current="true"]')
        return {
          visible: Boolean(btn),
          ariaLabel: btn?.getAttribute('aria-label'),
          title: btn?.getAttribute('title'),
          distFromBottom: Math.round(log.scrollHeight - log.clientHeight - log.scrollTop),
          aboveComposer: Boolean(btnRect && dockRect && btnRect.bottom <= dockRect.top),
          insideStage: Boolean(
            btnRect && stageRect
              && btnRect.top >= stageRect.top
              && btnRect.bottom <= stageRect.bottom
              && btnRect.left >= stageRect.left
              && btnRect.right <= stageRect.right,
          ),
          activeTickEntry: activeTick?.getAttribute('data-timeline-entry'),
        }
      })()`)

      assert.equal(scrolledUp.visible, true)
      assert.equal(scrolledUp.ariaLabel, '滚动到底部')
      assert.equal(scrolledUp.title, '滚动到底部')
      assert.ok(scrolledUp.distFromBottom > 120)
      assert.equal(scrolledUp.aboveComposer, true, 'scroll-to-bottom button must sit cleanly above composer')
      assert.equal(scrolledUp.insideStage, true, 'scroll-to-bottom button must remain within chat stage')
      assert.ok(scrolledUp.activeTickEntry && scrolledUp.activeTickEntry !== 'turn-160')

      // Capture Light & Dark screenshots when requested.
      if (screenshotDir) {
        await mkdir(screenshotDir, { recursive: true })
        await cdp.capturePng(path.join(screenshotDir, 'long-chat-ux-light.png'))
        await cdp.evalJson(`(async () => {
          window.__LONG_CHAT_TEST__.setTheme('dark')
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        })()`)
        await cdp.capturePng(path.join(screenshotDir, 'long-chat-ux-dark.png'))
        await cdp.evalJson(`(async () => {
          window.__LONG_CHAT_TEST__.setTheme('light')
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        })()`)
      }

      // 3. Click floating scroll-to-bottom button -> returns to bottom, hides button, and re-enables bottom-sticking.
      const afterClickBottom = await cdp.evalJson(`(async () => {
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const btn = document.querySelector('.cx-scroll-bottom-btn')
        btn.click()
        await waitFrames()
        await new Promise(r => setTimeout(r, 40))
        const log = document.querySelector('.cx-chat-log')
        const distAfterClick = log.scrollHeight - log.clientHeight - log.scrollTop
        const btnAfterClick = Boolean(document.querySelector('.cx-scroll-bottom-btn'))

        // Append a new live turn and verify bottom sticking remains active.
        window.__LONG_CHAT_TEST__.appendTurnAndRefresh()
        await new Promise(r => setTimeout(r, 80))
        await waitFrames()
        const distAfterAppend = log.scrollHeight - log.clientHeight - log.scrollTop
        return {
          distAfterClick,
          btnAfterClick,
          distAfterAppend,
          turnCount: document.querySelectorAll('.cx-turn').length,
        }
      })()`)

      assert.ok(
        afterClickBottom.distAfterClick <= 1,
        `expected bottom after click, got ${afterClickBottom.distAfterClick}px`,
      )
      assert.equal(afterClickBottom.btnAfterClick, false, 'scroll-to-bottom button must hide at bottom')
      assert.ok(
        afterClickBottom.distAfterAppend <= 1,
        `expected stickBottom active after click, got ${afterClickBottom.distAfterAppend}px`,
      )
      assert.equal(afterClickBottom.turnCount, 101)

      // 4. Scroll near top -> automatically loads older page (101 -> 131) while keeping exact scroll-anchor stability.
      const afterScrollTopLoad = await cdp.evalJson(`(async () => {
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const log = document.querySelector('.cx-chat-log')
        const anchorTurn = log.querySelector('[data-turn-id="turn-61"]')
        log.scrollTop = 48
        log.dispatchEvent(new Event('scroll'))
        const anchorOffsetBefore = anchorTurn.getBoundingClientRect().top - log.getBoundingClientRect().top

        const deadline = Date.now() + 8000
        while (Date.now() < deadline) {
          if (document.querySelectorAll('.cx-turn').length >= 131) break
          await new Promise(r => setTimeout(r, 25))
        }
        await waitFrames()
        const anchorOffsetAfter = anchorTurn.getBoundingClientRect().top - log.getBoundingClientRect().top
        return {
          turnCount: document.querySelectorAll('.cx-turn').length,
          firstTurnId: document.querySelector('.cx-turn')?.getAttribute('data-turn-id'),
          scrollTopAfter: log.scrollTop,
          anchorDriftPx: Math.abs(anchorOffsetAfter - anchorOffsetBefore),
          hasOlderIndicator: Boolean(document.querySelector('.cx-timeline-older-indicator')),
        }
      })()`)

      assert.equal(afterScrollTopLoad.turnCount, 131)
      assert.equal(afterScrollTopLoad.firstTurnId, 'turn-31')
      assert.ok(afterScrollTopLoad.scrollTopAfter > 1000, 'scrollTop must shift down by prepended height')
      assert.ok(
        afterScrollTopLoad.anchorDriftPx <= 2,
        `expected anchor turn to stay stable without jump, got drift=${afterScrollTopLoad.anchorDriftPx}px`,
      )
      assert.equal(afterScrollTopLoad.hasOlderIndicator, true)

      // 5. Scroll to top once more to exhaust older history (131 -> 161) -> older indicator hides cleanly.
      const afterExhaustion = await cdp.evalJson(`(async () => {
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const log = document.querySelector('.cx-chat-log')
        log.scrollTop = 20
        log.dispatchEvent(new Event('scroll'))
        const deadline = Date.now() + 8000
        while (Date.now() < deadline) {
          if (document.querySelectorAll('.cx-turn').length >= 161) break
          await new Promise(r => setTimeout(r, 25))
        }
        await waitFrames()
        return {
          turnCount: document.querySelectorAll('.cx-turn').length,
          firstTurnId: document.querySelector('.cx-turn')?.getAttribute('data-turn-id'),
          hasOlderIndicator: Boolean(document.querySelector('.cx-timeline-older-indicator')),
        }
      })()`)

      assert.equal(afterExhaustion.turnCount, 161)
      assert.equal(afterExhaustion.firstTurnId, 'turn-1')
      assert.equal(afterExhaustion.hasOlderIndicator, false, 'older indicator must hide once all history is loaded')

      // 6. Unmount while backfill is in-flight cancels cleanly with zero subsequent requests or exceptions.
      const cancelResult = await cdp.evalJson(`(async () => {
        window.__LONG_CHAT_TEST__.switchToSlowSession()
        const deadline = Date.now() + 5000
        while (Date.now() < deadline) {
          const reads = window.__LONG_CHAT_TEST__.getReadLog()
          if (reads.length >= 2) break
          await new Promise(r => setTimeout(r, 20))
        }
        const beforeUnmountCount = window.__LONG_CHAT_TEST__.getReadLog().length
        window.__LONG_CHAT_TEST__.unmountChat()
        const unmountDeadline = Date.now() + 5000
        while (Date.now() < unmountDeadline && document.querySelector('.cx-chat-pane')) {
          await new Promise(r => setTimeout(r, 15))
        }
        await new Promise(r => setTimeout(r, 30))
        window.__LONG_CHAT_TEST__.releaseSlowPage()
        await new Promise(r => setTimeout(r, 100))
        return {
          beforeUnmountCount,
          afterUnmountCount: window.__LONG_CHAT_TEST__.getReadLog().length,
        }
      })()`)

      assert.equal(cancelResult.beforeUnmountCount, 2)
      assert.equal(cancelResult.afterUnmountCount, 2, 'unmount must cancel subsequent backfill pages')
      assert.deepEqual(cdp.exceptions, [])

      t.diagnostic(
        `Long-chat Chrome metrics: backfilled=${afterBackfill.turnCount} turns (dist=${afterBackfill.distFromBottom}px), `
          + `scrollBtnVisible=${scrolledUp.visible} (dist=${scrolledUp.distFromBottom}px), `
          + `anchorDrift=${afterScrollTopLoad.anchorDriftPx.toFixed(1)}px`,
      )
    } finally {
      if (cdp) await cdp.close()
      if (server) await new Promise(resolve => server.close(() => resolve()))
      await rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => undefined)
    }
  },
)
