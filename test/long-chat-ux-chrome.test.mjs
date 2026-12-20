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

const TOTAL_TURNS = 120
const TARGET = { providerId: 'openai', remoteSessionId: 'sess-heavy-120' }

function makeTurn(index) {
  const start = Date.UTC(2026, 11, 12, 9, 0, 0) + index * 60_000
  const startIso = new Date(start).toISOString()
  const midIso = new Date(start + 4_000).toISOString()
  const endIso = new Date(start + 12_000).toISOString()
  return {
    id: 'turn-' + index,
    state: 'completed',
    startedAt: startIso,
    completedAt: endIso,
    items: [
      {
        id: 'user-' + index,
        kind: 'user-message',
        startedAt: startIso,
        text: '第 ' + index + ' 轮提问：排查长对话轻量索引、一次渲染完整时间线与 60fps 滚动锚点稳定性。',
      },
      {
        id: 'tool-' + index,
        kind: 'tool',
        startedAt: midIso,
        completedAt: endIso,
        text: 'exec_command: vitest run timeline-index --turn=' + index + '\\n✓ passed (14ms)',
        activity: {
          contract: 'cordisx.platform-history-activity/v1',
          schemaVersion: 1,
          kind: 'tool',
          state: 'completed',
          name: 'exec_command',
        },
      },
      {
        id: 'assistant-' + index,
        kind: 'assistant-message',
        startedAt: endIso,
        text: [
          '第 ' + index + ' 轮回复：已通过轻量 timelineIndex 一次渲染 120 轮时间线刻度。',
          '首屏仅挂载最新 20 轮消息，悬停未加载刻度即可预览真实提问摘要，点击即可单次 O(1) 跳转并加载目标窗口。',
        ].join('\\n'),
      },
    ],
  }
}

const ALL_TURNS = Array.from({ length: TOTAL_TURNS }, (_, idx) => makeTurn(idx + 1))
const TIMELINE_INDEX = {
  totalTurns: TOTAL_TURNS,
  turns: ALL_TURNS.map((turn, idx) => ({
    index: idx + 1,
    turnId: turn.id,
    messageId: turn.items[0].id,
    preview: turn.items[0].text.slice(0, 84),
    timestamp: turn.startedAt,
    ...(idx > 0 ? { cursor: 'v1:turn:' + idx } : {}),
  })),
}

function Harness() {
  const [theme, setTheme] = useState('light')
  const readLogRef = useRef([])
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
          const limit = req?.limit ?? 20
          const beforeCursor = req?.beforeCursor
          readLogRef.current.push({ limit, beforeCursor: beforeCursor ?? null })

          const endIdx = beforeCursor
            ? Math.max(0, Number(String(beforeCursor).replace('v1:turn:', '')))
            : ALL_TURNS.length
          const startIdx = Math.max(0, endIdx - limit)
          const slice = ALL_TURNS.slice(startIdx, endIdx)
          const hasOlder = startIdx > 0
          return {
            ok: true,
            value: {
              contract: 'cordisx.platform-session/v1',
              schemaVersion: 1,
              ref: TARGET,
              hostId: 'codex-local',
              model: { providerId: 'openai', modelId: 'gpt-5.4' },
              cwd: '/workspace/cordisx',
              title: '长对话时间线索引与零卡顿滚动验证 (120 轮)',
              state: 'active',
              createdAt: '2026-12-12T09:00:00.000Z',
              updatedAt: '2026-12-12T11:00:00.000Z',
              hasOlderTurns: hasOlder,
              ...(hasOlder ? { nextBeforeCursor: 'v1:turn:' + startIdx } : {}),
              totalTurnCount: ALL_TURNS.length,
              ...(beforeCursor ? {} : { timelineIndex: TIMELINE_INDEX }),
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

  window.__TIMELINE_INDEX_TEST__ = {
    setTheme: next => setTheme(next),
    getReadLog: () => readLogRef.current.slice(),
  }

  return (
    <div className='cx-conversations' data-embedded='true' data-cordisx-app-theme={theme}>
      <div className='cx-chat-main'>
        <ChatPane
          t={t}
          platform={platformRef.current}
          documents={docsRef.current}
          target={TARGET}
          models={MODELS}
          updateSummary={() => {}}
        />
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
        'cordisx/contracts': path.join(PROJECT_ROOT, 'src/session.ts'),
        'react-dom/client': path.join(PROJECT_ROOT, 'node_modules/react-dom/client'),
        react: path.join(PROJECT_ROOT, 'node_modules/react'),
      },
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      lib: { entry: entryPath, formats: ['es'], fileName: () => 'harness.js', cssFileName: 'harness' },
    },
  })

  const indexHtml = `<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Timeline Index UX E2E</title>
<link rel="stylesheet" href="./harness.css" />
<style>
  * { box-sizing: border-box; }
  html, body, #root {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
  }
  .cx-conversations {
    --cx-surface: #ffffff;
    --cx-surface-raised: #ffffff;
    --cx-surface-subtle: #f5f5f7;
    --cx-text: #18181b;
    --cx-muted: #6b7280;
    --cx-border: rgba(17, 24, 39, 0.12);
    --cx-primary: #2563eb;
    --cx-hover: rgba(17, 24, 39, 0.06);
    --cx-shadow: rgba(15, 23, 42, 0.14);
    background: var(--cx-surface);
    color: var(--cx-text);
    height: 100%;
    display: flex;
  }
  .cx-conversations[data-cordisx-app-theme="dark"] {
    --cx-surface: #141518;
    --cx-surface-raised: #1e2026;
    --cx-surface-subtle: #191b20;
    --cx-text: #eceef2;
    --cx-muted: #9ca3af;
    --cx-border: rgba(255, 255, 255, 0.12);
    --cx-primary: #60a5fa;
    --cx-hover: rgba(255, 255, 255, 0.08);
    --cx-shadow: rgba(0, 0, 0, 0.45);
  }
  .cx-chat-main {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
  }
</style>
</head>
<body>
<div id="root"></div>
<script type="module" src="./harness.js"></script>
</body>
</html>`
  await writeFile(path.join(outDir, 'index.html'), indexHtml, 'utf8')
  return outDir
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqPath = (req.url || '/').split('?')[0]
        const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/u, '')
        const full = path.join(rootDir, rel)
        const content = await readFile(full)
        const contentType = full.endsWith('.html')
          ? 'text/html; charset=utf-8'
          : full.endsWith('.js')
          ? 'application/javascript; charset=utf-8'
          : full.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : 'application/octet-stream'
        res.writeHead(200, { 'Content-Type': contentType })
        res.end(content)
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

  return { evalJson, capturePng, send, close, exceptions }
}

const chromeBin = findChromeBinary()

test(
  'Headless Chrome: 120-turn heavy session renders one-shot full rail, latest 20 turns, unloaded hover/click jump, and zero-jump scroll prepend',
  { skip: !chromeBin },
  async t => {
    const workDir = await mkdtemp(path.join(tmpdir(), 'cx-timeline-index-ux-'))
    const userDataDir = path.join(workDir, 'chrome-profile')
    const screenshotDir = process.env.CAPTURE_SCREENSHOT_DIR
    let server
    let cdp
    try {
      const distDir = await buildChromeHarness(workDir)
      const started = await startStaticServer(distDir)
      server = started.server
      cdp = await launchChromeCdp(chromeBin, userDataDir, started.url)

      // 1. Initial open: observe tick counts across frames -> must render all 120 ticks immediately
      //    with ZERO tick-count jumps while DOM only mounts the latest 20 turns (1 single RPC!).
      const initial = await cdp.evalJson(`new Promise((resolve, reject) => {
        const observedTickCounts = []
        const deadline = Date.now() + 8000
        const check = () => {
          const log = document.querySelector('.cx-chat-log')
          const turns = document.querySelectorAll('.cx-turn')
          const ticks = document.querySelectorAll('button[data-timeline-entry]')
          if (ticks.length > 0 && observedTickCounts.at(-1) !== ticks.length) {
            observedTickCounts.push(ticks.length)
          }
          if (log && turns.length === 20 && ticks.length === 120) {
            setTimeout(() => {
              const afterSettleTicks = document.querySelectorAll('button[data-timeline-entry]')
              const afterSettleTurns = document.querySelectorAll('.cx-turn')
              const unloadedTicks = document.querySelectorAll('button[data-timeline-entry][data-loaded="false"]')
              const nav = document.querySelector('.cx-timeline-nav')
              const firstTurn = afterSettleTurns[0]
              const lastTurn = afterSettleTurns[afterSettleTurns.length - 1]
              resolve({
                observedTickCounts,
                tickCount: afterSettleTicks.length,
                unloadedTickCount: unloadedTicks.length,
                turnCount: afterSettleTurns.length,
                firstTurnId: firstTurn?.getAttribute('data-turn-id'),
                lastTurnId: lastTurn?.getAttribute('data-turn-id'),
                density: nav?.getAttribute('data-density'),
                olderIndicatorPresent: Boolean(document.querySelector('.cx-timeline-older-indicator')),
                distFromBottom: log.scrollHeight - log.clientHeight - log.scrollTop,
                readLog: window.__TIMELINE_INDEX_TEST__.getReadLog(),
                contentVisibility: firstTurn ? getComputedStyle(firstTurn).contentVisibility : null,
              })
            }, 250)
            return
          }
          if (Date.now() > deadline) return reject(new Error('Timed out waiting for initial 120-tick / 20-turn paint'))
          requestAnimationFrame(check)
        }
        check()
      })`)

      assert.deepEqual(initial.observedTickCounts, [120], 'timeline tick count must render in one shot with 0 jumps')
      assert.equal(initial.tickCount, 120)
      assert.equal(initial.unloadedTickCount, 100)
      assert.equal(initial.turnCount, 20, 'initial DOM must only mount the latest 20-turn window')
      assert.equal(initial.firstTurnId, 'turn-101')
      assert.equal(initial.lastTurnId, 'turn-120')
      assert.equal(initial.density, 'dense')
      assert.equal(initial.olderIndicatorPresent, false)
      assert.equal(initial.readLog.length, 1, 'initial open must issue exactly 1 RPC (zero backfill storm)')
      assert.ok(initial.distFromBottom <= 2, `expected initial scroll at bottom, got ${initial.distFromBottom}px`)
      assert.equal(initial.contentVisibility, 'auto')

      // 2. Hover unloaded early tick (turn #10) via real CDP mouse move -> tooltip shows real prompt preview & #10 / 120 with 0 extra RPCs.
      const tick10Box = await cdp.evalJson(`(() => {
        const tick10 = document.querySelector('button[data-timeline-entry="turn-10"]')
        if (!tick10) throw new Error('turn-10 tick missing')
        tick10.scrollIntoView({ block: 'center' })
        const r = tick10.getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      })()`)
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: tick10Box.x,
        y: tick10Box.y,
        pointerType: 'mouse',
      })
      const hoverResult = await cdp.evalJson(`(async () => {
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        await waitFrames()
        const card = document.querySelector('.cx-timeline-preview')
        return {
          hasCard: Boolean(card),
          indexText: card?.querySelector('.cx-timeline-preview-index')?.textContent ?? '',
          titleText: card?.querySelector('.cx-timeline-preview-title')?.textContent ?? '',
          statusText: card?.querySelector('.cx-timeline-preview-status')?.textContent ?? '',
          readCountAfterHover: window.__TIMELINE_INDEX_TEST__.getReadLog().length,
        }
      })()`)

      assert.equal(hoverResult.hasCard, true)
      assert.equal(hoverResult.indexText, '#10 / 120')
      assert.match(hoverResult.titleText, /第 10 轮提问/u)
      assert.match(hoverResult.statusText, /点击跳转并加载/u)
      assert.equal(hoverResult.readCountAfterHover, 1, 'hovering an unloaded tick must NOT trigger any RPC')

      if (screenshotDir) {
        await mkdir(screenshotDir, { recursive: true })
        await cdp.capturePng(path.join(screenshotDir, 'light-hover-unloaded-turn10.png'))
        await cdp.evalJson(`new Promise(r => {
          window.__TIMELINE_INDEX_TEST__.setTheme('dark')
          requestAnimationFrame(() => requestAnimationFrame(r))
        })`)
        await cdp.capturePng(path.join(screenshotDir, 'dark-hover-unloaded-turn10.png'))
        await cdp.evalJson(`new Promise(r => {
          window.__TIMELINE_INDEX_TEST__.setTheme('light')
          requestAnimationFrame(() => requestAnimationFrame(r))
        })`)
      }

      // 3. Click unloaded early tick (turn #10) -> 1-shot seek RPC loads window & scrolls directly to turn #10.
      const jumpResult = await cdp.evalJson(`(async () => {
        const tick10 = document.querySelector('button[data-timeline-entry="turn-10"]')
        tick10.click()
        const deadline = Date.now() + 6000
        while (Date.now() < deadline) {
          const el = document.querySelector('.cx-turn[data-turn-id="turn-10"]')
          if (el) {
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
            const log = document.querySelector('.cx-chat-log')
            const logRect = log.getBoundingClientRect()
            const turnRect = el.getBoundingClientRect()
            return {
              found: true,
              highlighted: el.getAttribute('data-highlighted') === 'true',
              relTop: Math.round(turnRect.top - logRect.top),
              inViewport: turnRect.top >= logRect.top - 40 && turnRect.top <= logRect.bottom - 40,
              mountedTurns: document.querySelectorAll('.cx-turn').length,
              tickCount: document.querySelectorAll('button[data-timeline-entry]').length,
              scrollBottomBtnVisible: Boolean(document.querySelector('.cx-scroll-bottom-btn')),
              readLog: window.__TIMELINE_INDEX_TEST__.getReadLog(),
            }
          }
          await new Promise(r => setTimeout(r, 20))
        }
        return { found: false }
      })()`)

      assert.equal(jumpResult.found, true, 'clicking unloaded turn-10 must load & mount it')
      assert.equal(jumpResult.highlighted, true, 'jumped turn-10 must be highlighted')
      assert.equal(jumpResult.inViewport, true, `expected turn-10 visible in viewport, relTop=${jumpResult.relTop}px`)
      assert.equal(jumpResult.tickCount, 120, 'timeline tick count must remain stable at 120 after jump')
      assert.equal(jumpResult.scrollBottomBtnVisible, true, 'scroll-to-bottom button must appear on detached window')
      assert.equal(jumpResult.readLog.length, 2, 'jumping to unloaded turn #10 must take exactly 1 seek RPC')

      if (screenshotDir) {
        await cdp.capturePng(path.join(screenshotDir, 'light-jumped-turn10.png'))
        await cdp.evalJson(`new Promise(r => {
          window.__TIMELINE_INDEX_TEST__.setTheme('dark')
          requestAnimationFrame(() => requestAnimationFrame(r))
        })`)
        await cdp.capturePng(path.join(screenshotDir, 'dark-jumped-turn10.png'))
        await cdp.evalJson(`new Promise(r => {
          window.__TIMELINE_INDEX_TEST__.setTheme('light')
          requestAnimationFrame(() => requestAnimationFrame(r))
        })`)
      }

      // 4. Click scroll-to-bottom -> returns to latest window, then scroll up to trigger progressive prepend
      //    and verify rock-solid scroll anchor preservation (zero jump!).
      const prependResult = await cdp.evalJson(`(async () => {
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        document.querySelector('.cx-scroll-bottom-btn').click()
        const backDeadline = Date.now() + 5000
        while (Date.now() < backDeadline) {
          if (document.querySelector('.cx-turn[data-turn-id="turn-120"]')) break
          await new Promise(r => setTimeout(r, 20))
        }
        await waitFrames()

        const log = document.querySelector('.cx-chat-log')
        const anchorTurn = document.querySelector('.cx-turn[data-turn-id="turn-102"]')
        if (!anchorTurn) throw new Error('turn-102 missing in latest window')

        // First scroll near the top (outside the 280px prefetch zone) so layout settles cleanly,
        // then step up into the prefetch zone just like a real user scrolling upward.
        log.scrollTop = 360
        await waitFrames()
        const scrollHeightBefore = log.scrollHeight
        const turnCountBefore = document.querySelectorAll('.cx-turn').length
        log.scrollTop = 140
        const anchorTopBefore = anchorTurn.getBoundingClientRect().top - log.getBoundingClientRect().top
        log.dispatchEvent(new Event('scroll'))

        const prependDeadline = Date.now() + 6000
        while (Date.now() < prependDeadline) {
          if (document.querySelectorAll('.cx-turn').length >= 40) break
          await new Promise(r => setTimeout(r, 25))
        }
        await waitFrames()

        const anchorAfter = document.querySelector('.cx-turn[data-turn-id="turn-102"]')
        const anchorTopAfter = anchorAfter.getBoundingClientRect().top - log.getBoundingClientRect().top
        return {
          turnCountBefore,
          turnCountAfterPrepend: document.querySelectorAll('.cx-turn').length,
          tickCountAfterPrepend: document.querySelectorAll('button[data-timeline-entry]').length,
          scrollHeightGrew: log.scrollHeight > scrollHeightBefore + 200,
          anchorTopBefore: Math.round(anchorTopBefore),
          anchorTopAfter: Math.round(anchorTopAfter),
          anchorDriftPx: Math.abs(anchorTopAfter - anchorTopBefore),
          scrollTopAfter: Math.round(log.scrollTop),
        }
      })()`)

      assert.equal(prependResult.turnCountAfterPrepend, 40)
      assert.equal(prependResult.tickCountAfterPrepend, 120, 'prepend must not change timeline tick count')
      assert.equal(prependResult.scrollHeightGrew, true)
      assert.ok(
        prependResult.anchorDriftPx <= 2,
        `expected <=2px anchor drift on prepend, got ${prependResult.anchorDriftPx}px (before=${prependResult.anchorTopBefore}, after=${prependResult.anchorTopAfter})`,
      )

      assert.equal(cdp.exceptions.length, 0, `Unexpected browser exceptions: ${JSON.stringify(cdp.exceptions)}`)
      t.diagnostic(
        `120-turn Chrome E2E: ticks=${initial.tickCount} (jumps=0), initialTurns=${initial.turnCount} (rpcs=${initial.readLog.length}), `
          + `jumpTurn10 relTop=${jumpResult.relTop}px (rpcs=${jumpResult.readLog.length}), `
          + `prependDrift=${prependResult.anchorDriftPx.toFixed(1)}px`,
      )
    } finally {
      if (cdp) await cdp.close()
      if (server) await new Promise(resolve => server.close(resolve))
      await rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {})
    }
  },
)
