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

async function buildRunningStatusHarness(workDir) {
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
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/activity-run.css')}
import ${p('src/message-history.css')}
import ${p('src/message-interactions.css')}
import ${p('src/turn-running-indicator.css')}
import { ChatTurnList } from ${p('src/chat-turn-list.tsx')}
import { messages } from ${p('src/locales.ts')}

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

const SESSION_REF = { providerId: 'openai', remoteSessionId: 'sess-running-ux-chrome-1' }

function toolItem(id, name, state, text, timestampMs) {
  return {
    id,
    kind: 'tool',
    text,
    timestampMs,
    activity: {
      contract: 'cordisx.platform-history-activity/v1',
      schemaVersion: 1,
      kind: 'tool',
      state,
      name,
    },
  }
}

function buildScenarioChat(scenario) {
  const baseTime = 1765520000000
  const baseChat = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SESSION_REF,
    title: '运行态指示器与左侧基线对齐验证',
    state: 'active',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    hostId: 'codex-local',
    cwd: '/workspace/cordisx',
  }

  if (scenario === 'initial-wait') {
    return {
      ...baseChat,
      turns: [{
        id: 'turn-initial',
        state: 'in-progress',
        items: [{ id: 'u-init', kind: 'user-message', text: '请帮我分析当前页面的运行态指示器问题。' }],
      }],
    }
  }

  if (scenario === 'active-reasoning') {
    return {
      ...baseChat,
      turns: [{
        id: 'turn-reasoning',
        state: 'in-progress',
        items: [
          { id: 'u-r1', kind: 'user-message', text: '帮我定位左对齐偏差。' },
          { id: 'r-live', kind: 'reasoning', text: '正在检查气泡与折叠行的左边距规则' },
        ],
      }],
    }
  }

  if (scenario === 'active-tool') {
    return {
      ...baseChat,
      turns: [{
        id: 'turn-tool-live',
        state: 'in-progress',
        items: [
          { id: 'u-1', kind: 'user-message', text: '请帮我核对当前工作区的测试状态并整理修复方案。' },
          { id: 'r-1', kind: 'reasoning', text: '先核对现有布局与状态机边界' },
          { id: 'a-1', kind: 'assistant-message', text: '我会按以下顺序修复运行态指示器与左侧基线对齐问题。', streaming: false, status: 'completed' },
          toolItem('t-1', 'read_file', 'completed', 'src/conversation.css', baseTime),
          toolItem('t-2', 'read_file', 'completed', 'src/activity-run.css', baseTime + 3_000),
          toolItem('t-3', 'read_file', 'completed', 'src/chat-turn-list.tsx', baseTime + 6_000),
          toolItem('t-4', 'read_file', 'completed', 'src/turn-activity-segment.tsx', baseTime + 10_000),
          toolItem('t-5', 'exec_command', 'in-progress', 'npm run check', baseTime + 15_000),
        ],
      }],
    }
  }

  if (scenario === 'post-assistant-message-wait') {
    return {
      ...baseChat,
      turns: [{
        id: 'turn-post-assistant',
        state: 'in-progress',
        items: [
          { id: 'u-1', kind: 'user-message', text: '请帮我核对当前工作区的测试状态并整理修复方案。' },
          { id: 'r-1', kind: 'reasoning', text: '先核对现有布局与状态机边界' },
          toolItem('t-1', 'read_file', 'completed', 'src/conversation.css', baseTime),
          { id: 'a-1', kind: 'assistant-message', text: '我会按以下顺序修复运行态指示器与左侧基线对齐问题。', streaming: false, status: 'completed' },
        ],
      }],
    }
  }

  if (scenario === 'streaming-text') {
    return {
      ...baseChat,
      turns: [{
        id: 'turn-post-assistant',
        state: 'in-progress',
        items: [
          { id: 'u-1', kind: 'user-message', text: '请帮我核对当前工作区的测试状态并整理修复方案。' },
          { id: 'r-1', kind: 'reasoning', text: '先核对现有布局与状态机边界' },
          toolItem('t-1', 'read_file', 'completed', 'src/conversation.css', baseTime),
          { id: 'a-1', kind: 'assistant-message', text: '我会按以下顺序修复运行态指示器与左侧基线对齐问题。', streaming: false, status: 'completed' },
          { id: 'a-2', kind: 'assistant-message', text: '所有检查已通过，现在输出最终结论。', streaming: true, status: 'in-progress' },
        ],
      }],
    }
  }

  if (scenario === 'completed') {
    return {
      ...baseChat,
      turns: [{
        id: 'turn-tool-live',
        state: 'completed',
        items: [
          { id: 'u-1', kind: 'user-message', text: '请帮我核对当前工作区的测试状态并整理修复方案。' },
          { id: 'a-2', kind: 'assistant-message', text: '已完成全部检查与验证。', streaming: false, status: 'completed' },
        ],
      }],
    }
  }

  // Default: 'post-tool-wait' (matches exact screenshot structure: reasoning + assistant prose + 5 completed tools + waiting tail)
  return {
    ...baseChat,
    turns: [{
      id: 'turn-tool-live',
      state: 'in-progress',
      items: [
        { id: 'u-1', kind: 'user-message', text: '请帮我核对当前工作区的测试状态并整理修复方案。' },
        { id: 'r-1', kind: 'reasoning', text: '先核对现有布局与状态机边界' },
        { id: 'a-1', kind: 'assistant-message', text: '我会按以下顺序修复运行态指示器与左侧基线对齐问题。', streaming: false, status: 'completed' },
        toolItem('t-1', 'read_file', 'completed', 'src/conversation.css', baseTime),
        toolItem('t-2', 'read_file', 'completed', 'src/activity-run.css', baseTime + 3_000),
        toolItem('t-3', 'read_file', 'completed', 'src/chat-turn-list.tsx', baseTime + 6_000),
        toolItem('t-4', 'read_file', 'completed', 'src/turn-activity-segment.tsx', baseTime + 10_000),
        toolItem('t-5', 'exec_command', 'completed', 'npm run check', baseTime + 15_000),
      ],
    }],
  }
}

function HarnessApp() {
  const [scenario, setScenario] = useState('post-tool-wait')
  const [theme, setTheme] = useState('dark')
  const logRef = useRef(null)
  const chat = buildScenarioChat(scenario)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  window.__runningStatusHarness = {
    setScenario,
    setTheme,
  }

  return (
    <div className='cx-conversations' data-theme={theme}>
      <div className='cx-chat-pane'>
        <ChatTurnList
          t={tZh}
          chat={chat}
          error=''
          logRef={logRef}
          busy={false}
          onScrollStickChange={() => {}}
          onCopyMessage={() => {}}
          onQuoteMessage={() => {}}
          onCommentMessage={() => {}}
        />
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
    `<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/bundle.css"><style>
      :root, [data-theme="dark"] {
        --cx-surface: #0f1117;
        --cx-text: #eef2f8;
        --cx-muted: #98a2b3;
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-hover: rgba(255, 255, 255, 0.06);
        --cx-primary: #60a5fa;
        --cx-focus: #60a5fa;
      }
      [data-theme="light"] {
        --cx-surface: #ffffff;
        --cx-text: #0f172a;
        --cx-muted: #64748b;
        --cx-border: rgba(15, 23, 42, 0.12);
        --cx-hover: rgba(15, 23, 42, 0.05);
        --cx-primary: #2563eb;
        --cx-focus: #2563eb;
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
      '--window-size=960,640',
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
    width: 960,
    height: 640,
    deviceScaleFactor: 2,
    mobile: false,
  })

  return { send, evalJson, close, exceptions }
}

test('Real Headless Chrome 2x Retina: trailing ActivityRunGroup absorbs continuing state with 0px jump while initial/post-assistant indicators stay aligned <= 0.5px with 300ms hysteresis', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome/Chromium binary not available in this environment')
    return
  }

  const screenshotDir = process.env.RUNNING_STATUS_SCREENSHOT_DIR || ''
  if (screenshotDir) {
    await mkdir(screenshotDir, { recursive: true })
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-running-status-chrome-'))
  const profileDir = path.join(workDir, 'chrome-profile')
  let server
  let cdp

  const saveScreenshot = async name => {
    if (!screenshotDir) return
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(screenshotDir, `${name}.png`), Buffer.from(shot.data, 'base64'))
  }

  try {
    const distDir = await buildRunningStatusHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, profileDir)

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${started.port}/` })
    await cdp.evalJson(`async () => {
      for (let i = 0; i < 60; i++) {
        if (window.__runningStatusHarness && document.querySelector('.cx-turn')) return true
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error('Harness did not mount in time')
    }`)

    const measureTurnState = `async () => {
      const turnEl = document.querySelector('.cx-turn')
      const runs = [...document.querySelectorAll('.cx-activity-run')]
      const firstRunLabel = runs[0]?.querySelector('.cx-activity-run-label') ?? null
      const liveRun = document.querySelector('.cx-activity-run[data-live="true"]')
      const liveRunLabel = liveRun?.querySelector('.cx-activity-run-label') ?? null
      const liveRunDot = liveRun?.querySelector('.cx-activity-live-dot') ?? null
      const assistantProse = document.querySelector('.cx-chat-message[data-role="assistant-message"] .cx-md-p')
      const runningLabel = document.querySelector('.cx-turn-running-label')
      const runningEl = document.querySelector('.cx-turn-running')
      return {
        turnHeight: turnEl?.getBoundingClientRect().height ?? null,
        firstRunText: firstRunLabel?.textContent ?? null,
        firstRunLeft: firstRunLabel?.getBoundingClientRect().left ?? null,
        proseText: assistantProse?.textContent ?? null,
        proseLeft: assistantProse?.getBoundingClientRect().left ?? null,
        liveRunText: liveRunLabel?.textContent ?? null,
        liveRunHeight: liveRun?.getBoundingClientRect().height ?? null,
        liveDotLeft: liveRunDot?.getBoundingClientRect().left ?? null,
        liveDotCount: document.querySelectorAll('.cx-activity-live-dot').length,
        liveRunCount: document.querySelectorAll('.cx-activity-run[data-live="true"]').length,
        footerCount: document.querySelectorAll('.cx-turn-footer').length,
        runningCount: document.querySelectorAll('.cx-turn-running').length,
        runningText: runningLabel?.textContent ?? null,
        runningPhase: runningEl?.dataset.phase ?? null,
        runningLeft: runningLabel?.getBoundingClientRect().left ?? null,
        runningAnimation: runningLabel ? getComputedStyle(runningLabel).animationName : null,
      }
    }`

    // 1. Dark theme: post-tool-wait (>=300ms) keeps trailing ActivityRunGroup live with inline continuing label & ZERO footer.
    await cdp.evalJson(`async () => {
      window.__runningStatusHarness.setTheme('dark')
      window.__runningStatusHarness.setScenario('post-tool-wait')
      await new Promise(r => setTimeout(r, 420))
      return true
    }`)
    const darkPostTool = await cdp.evalJson(measureTurnState)
    assert.equal(
      darkPostTool.footerCount,
      0,
      'Must NOT mount .cx-turn-footer during trailing activity-run inter-step gap',
    )
    assert.equal(
      darkPostTool.runningCount,
      0,
      'Must NOT mount .cx-turn-running during trailing activity-run inter-step gap',
    )
    assert.equal(
      darkPostTool.liveRunCount,
      1,
      'Trailing activity-run must stay continuously live during inter-step gap',
    )
    assert.equal(darkPostTool.liveDotCount, 1, 'Trailing live activity-run must keep pulsing .cx-activity-live-dot')
    assert.equal(darkPostTool.liveRunText, '5 项工具调用 · 正在继续处理…')
    assert.doesNotMatch(darkPostTool.liveRunText, /已完成|用时/u)
    const darkGapLefts = [darkPostTool.firstRunLeft, darkPostTool.proseLeft, darkPostTool.liveDotLeft]
    assert.ok(
      darkGapLefts.every(v => typeof v === 'number'),
      `Missing axis measurements: ${JSON.stringify(darkPostTool)}`,
    )
    const darkGapDelta = Math.max(...darkGapLefts) - Math.min(...darkGapLefts)
    assert.ok(
      darkGapDelta <= 0.5,
      `Dark theme inter-step left axis delta ${darkGapDelta}px exceeds 0.5px: ${JSON.stringify(darkPostTool)}`,
    )
    await saveScreenshot('post-tool-wait-dark')

    // 2. Light theme: exact same merged live run bar & <= 0.5px left-axis alignment.
    await cdp.evalJson(`async () => {
      window.__runningStatusHarness.setTheme('light')
      await new Promise(r => setTimeout(r, 100))
      return true
    }`)
    const lightPostTool = await cdp.evalJson(measureTurnState)
    assert.equal(lightPostTool.footerCount, 0)
    assert.equal(lightPostTool.runningCount, 0)
    assert.equal(lightPostTool.liveRunCount, 1)
    assert.equal(lightPostTool.liveDotCount, 1)
    const lightGapLefts = [lightPostTool.firstRunLeft, lightPostTool.proseLeft, lightPostTool.liveDotLeft]
    const lightGapDelta = Math.max(...lightGapLefts) - Math.min(...lightGapLefts)
    assert.ok(
      lightGapDelta <= 0.5,
      `Light theme inter-step left axis delta ${lightGapDelta}px exceeds 0.5px: ${JSON.stringify(lightPostTool)}`,
    )
    await saveScreenshot('post-tool-wait-light')

    // 3. Continuity & 0px height jump across active-tool <-> post-tool-wait (dark theme).
    await cdp.evalJson(`async () => {
      window.__runningStatusHarness.setTheme('dark')
      window.__runningStatusHarness.setScenario('active-tool')
      await new Promise(r => setTimeout(r, 420))
      return true
    }`)
    const activeToolState = await cdp.evalJson(measureTurnState)
    assert.equal(activeToolState.liveRunCount, 1, 'Active tool row must show live running state')
    assert.equal(activeToolState.liveDotCount, 1, 'Active tool row must keep live pulse dot')
    assert.equal(activeToolState.footerCount, 0)
    assert.equal(activeToolState.runningCount, 0)
    assert.equal(activeToolState.liveRunText, '正在执行 exec_command · 5 步')
    await saveScreenshot('active-tool-dark')

    const transitionResult = await cdp.evalJson(`async () => {
      let sawFooterOrRunning = false
      let lostLiveDot = false
      const observer = new MutationObserver(() => {
        if (document.querySelector('.cx-turn-footer') || document.querySelector('.cx-turn-running')) {
          sawFooterOrRunning = true
        }
        if (!document.querySelector('.cx-activity-run[data-live="true"] .cx-activity-live-dot')) {
          lostLiveDot = true
        }
      })
      observer.observe(document.body, { childList: true, subtree: true, attributes: true })

      const beforeTurnH = document.querySelector('.cx-turn')?.getBoundingClientRect().height ?? null
      const beforeRunH = document.querySelector('.cx-activity-run[data-live="true"]')?.getBoundingClientRect().height ?? null

      window.__runningStatusHarness.setScenario('post-tool-wait')
      await new Promise(r => setTimeout(r, 420))
      const gapTurnH = document.querySelector('.cx-turn')?.getBoundingClientRect().height ?? null
      const gapRunH = document.querySelector('.cx-activity-run[data-live="true"]')?.getBoundingClientRect().height ?? null
      const gapText = document.querySelector('.cx-activity-run[data-live="true"] .cx-activity-run-label')?.textContent ?? null

      window.__runningStatusHarness.setScenario('active-tool')
      await new Promise(r => setTimeout(r, 120))
      const afterTurnH = document.querySelector('.cx-turn')?.getBoundingClientRect().height ?? null
      const afterRunH = document.querySelector('.cx-activity-run[data-live="true"]')?.getBoundingClientRect().height ?? null

      observer.disconnect()
      return { sawFooterOrRunning, lostLiveDot, beforeTurnH, gapTurnH, afterTurnH, beforeRunH, gapRunH, afterRunH, gapText }
    }`)
    assert.equal(
      transitionResult.sawFooterOrRunning,
      false,
      'Must NEVER mount footer/running indicator across active-tool <-> post-tool-wait',
    )
    assert.equal(
      transitionResult.lostLiveDot,
      false,
      'Live pulse dot must stay continuously mounted across active-tool <-> post-tool-wait',
    )
    assert.equal(transitionResult.gapText, '5 项工具调用 · 正在继续处理…')
    assert.equal(
      Math.abs(transitionResult.gapTurnH - transitionResult.beforeTurnH),
      0,
      `Expected 0px turn height jump across active-tool -> post-tool-wait: ${JSON.stringify(transitionResult)}`,
    )
    assert.equal(
      Math.abs(transitionResult.afterTurnH - transitionResult.beforeTurnH),
      0,
      `Expected 0px turn height jump across post-tool-wait -> active-tool: ${JSON.stringify(transitionResult)}`,
    )
    assert.equal(
      Math.abs(transitionResult.gapRunH - transitionResult.beforeRunH),
      0,
      `Expected 0px activity-run height jump: ${JSON.stringify(transitionResult)}`,
    )

    // 4. Post-assistant-message wait (last segment is completed assistant message):
    //    4a. 300ms anti-flicker hysteresis: streaming-text -> post-assistant-message-wait (120ms) -> streaming-text => NEVER flickers!
    await cdp.evalJson(`async () => {
      window.__runningStatusHarness.setScenario('streaming-text')
      await new Promise(r => setTimeout(r, 80))
      return true
    }`)
    const flickerResult = await cdp.evalJson(`async () => {
      let sawRunningDuringFastGap = false
      const observer = new MutationObserver(() => {
        if (document.querySelector('.cx-turn-running')) sawRunningDuringFastGap = true
      })
      observer.observe(document.body, { childList: true, subtree: true })

      window.__runningStatusHarness.setScenario('post-assistant-message-wait')
      await new Promise(r => setTimeout(r, 120))
      const visibleAt120ms = document.querySelectorAll('.cx-turn-running').length > 0
      window.__runningStatusHarness.setScenario('streaming-text')
      await new Promise(r => setTimeout(r, 360))
      const visibleAfterStreaming = document.querySelectorAll('.cx-turn-running').length > 0
      observer.disconnect()
      return { sawRunningDuringFastGap, visibleAt120ms, visibleAfterStreaming }
    }`)
    assert.equal(flickerResult.visibleAt120ms, false, 'Waiting indicator must stay hidden at 120ms (<300ms)')
    assert.equal(flickerResult.sawRunningDuringFastGap, false, 'Waiting indicator must NEVER flicker during <300ms gap')
    assert.equal(flickerResult.visibleAfterStreaming, false, 'Waiting indicator must stay suppressed during streaming')

    //    4b. Sustained post-assistant-message-wait (>=300ms) -> shows 正在继续处理… aligned <= 0.5px with prior run & prose.
    await cdp.evalJson(`async () => {
      window.__runningStatusHarness.setTheme('dark')
      window.__runningStatusHarness.setScenario('post-assistant-message-wait')
      await new Promise(r => setTimeout(r, 420))
      return true
    }`)
    const darkPostAssistant = await cdp.evalJson(measureTurnState)
    assert.equal(
      darkPostAssistant.runningCount,
      1,
      'Expected continuing footer when trailing segment is completed assistant message',
    )
    assert.equal(
      darkPostAssistant.liveRunCount,
      0,
      'Prior completed activity-run must not stay live once assistant message follows',
    )
    assert.equal(darkPostAssistant.runningPhase, 'continuing')
    assert.equal(darkPostAssistant.runningText, '正在继续处理…')
    assert.equal(darkPostAssistant.runningAnimation, 'cx-turn-running-shimmer')
    const postAssistantLefts = [
      darkPostAssistant.firstRunLeft,
      darkPostAssistant.proseLeft,
      darkPostAssistant.runningLeft,
    ]
    assert.ok(
      postAssistantLefts.every(v => typeof v === 'number'),
      `Missing axis measurements: ${JSON.stringify(darkPostAssistant)}`,
    )
    const postAssistantDelta = Math.max(...postAssistantLefts) - Math.min(...postAssistantLefts)
    assert.ok(
      postAssistantDelta <= 0.5,
      `Post-assistant-message wait left axis delta ${postAssistantDelta}px exceeds 0.5px: ${
        JSON.stringify(darkPostAssistant)
      }`,
    )
    await saveScreenshot('post-assistant-message-wait-dark')

    // 5. Initial wait (no output yet) -> hidden at 100ms, appears after >=300ms with 正在思考…, disappears on completion.
    const initialResult = await cdp.evalJson(`async () => {
      window.__runningStatusHarness.setScenario('initial-wait')
      await new Promise(r => setTimeout(r, 100))
      const countAt100ms = document.querySelectorAll('.cx-turn-running').length
      await new Promise(r => setTimeout(r, 320))
      const el = document.querySelector('.cx-turn-running')
      const phase = el?.dataset.phase ?? null
      const text = document.querySelector('.cx-turn-running-label')?.textContent ?? null
      return { countAt100ms, phase, text }
    }`)
    assert.equal(initialResult.countAt100ms, 0)
    assert.equal(initialResult.phase, 'initial')
    assert.equal(initialResult.text, '正在思考…')
    await saveScreenshot('initial-wait-dark')

    const completedCount = await cdp.evalJson(`async () => {
      window.__runningStatusHarness.setScenario('completed')
      await new Promise(r => setTimeout(r, 50))
      return document.querySelectorAll('.cx-turn-running').length
    }`)
    assert.equal(completedCount, 0)

    assert.deepEqual(cdp.exceptions, [], `Unexpected runtime exceptions: ${cdp.exceptions.join('; ')}`)
  } finally {
    await cdp?.close()
    if (server) {
      await new Promise(resolve => server.close(resolve))
    }
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
