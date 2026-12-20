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
const SCREENSHOT_DIR = process.env.TRACE_CONTEXT_SCREENSHOT_DIR || ''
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
  <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' {...rest}>
    <circle cx='8' cy='8' r='5' stroke='currentColor' strokeWidth='1.4' />
  </svg>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/trace-analytics.css')}
import ${p('src/trace-context-inspector.css')}
import { TraceAnalyticsPanel } from ${p('src/trace-analytics-panel.tsx')}
import { analyzeSessionTrace } from ${p('src/trace-analytics.ts')}
import { HISTORY_ACTIVITY_CONTRACT_V1 } from ${p('src/history-activity.ts')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const t0 = Date.parse('2026-12-19T16:00:00.000Z')
const toolBody = 'const payload = "context inspection line";\\n'.repeat(48)

const SESSION = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', remoteSessionId: '01a27e3d-b149-7541-a0b1-900ae81ebd30' },
  hostId: 'codex-local',
  model: { providerId: 'openai', modelId: 'gpt-5.4' },
  cwd: '/workspace/cordisx',
  title: 'Context Inspector Chrome Test',
  state: 'active',
  hasOlderTurns: true,
  totalTurnCount: 45,
  contextSources: [
    {
      id: 'src-base',
      category: 'base-instructions',
      label: '基础系统提示',
      detail: 'Codex built-in prompt',
      byteSize: 21_600,
      estTokens: 5_700,
      content: 'You are a pragmatic software engineer working inside CordisX.',
    },
    {
      id: 'src-agents',
      category: 'agents-md',
      label: 'AGENTS.md 规则',
      detail: '/workspace/cordisx/AGENTS.md',
      byteSize: 15_200,
      estTokens: 4_000,
      content: '# Repository Guide\\nRead .agents/rules/css.md before changing styles.',
    },
    {
      id: 'src-tools',
      category: 'tools',
      label: '工具定义',
      detail: '12 registered tools',
      count: 12,
      itemNames: [
        'read_file', 'edit_file', 'write_file', 'exec_command', 'grep_search', 'list_dir',
        'find_by_name', 'search_web', 'run_tests', 'git_status', 'git_diff', 'open_url',
      ],
      byteSize: 34_200,
      estTokens: 9_000,
      content: '{"tools":["read_file","edit_file","exec_command"]}',
    },
    {
      id: 'src-skills',
      category: 'skills',
      label: '技能说明',
      count: 2,
      itemNames: ['cordisx', 'cordisx-docs'],
      byteSize: 9_500,
      estTokens: 2_500,
      content: 'Skill index for CordisX documentation and plugin workflows.',
    },
    {
      id: 'src-env',
      category: 'environment',
      label: '环境信息',
      detail: 'macOS · zsh · /workspace/cordisx',
      byteSize: 1_900,
      estTokens: 500,
      content: 'cwd=/workspace/cordisx\\nshell=zsh',
    },
    {
      id: 'src-compact',
      category: 'compacted-history',
      label: '早期压缩摘要',
      detail: 'Earlier session turns summary',
      byteSize: 22_800,
      estTokens: 6_000,
      content: 'Summary of turns 1-42 covering initial trace inspector architecture.',
    },
  ],
  turns: [
    {
      id: 'turn-1',
      state: 'completed',
      startedAt: new Date(t0).toISOString(),
      completedAt: new Date(t0 + 4000).toISOString(),
      usage: { inputTokens: 240_000, outputTokens: 1200, totalTokens: 241_200, contextWindow: 258_400 },
      items: [
        { id: 'u-1', kind: 'user-message', text: 'Audit src/trace-context-model.ts', startedAt: new Date(t0).toISOString() },
        {
          id: 't-1',
          kind: 'tool',
          text: 'path: src/trace-context-model.ts\\nOutput:\\n' + toolBody,
          startedAt: new Date(t0 + 1000).toISOString(),
          activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'tool', state: 'completed', name: 'exec', exitCode: 0 },
        },
        { id: 'a-1', kind: 'assistant-message', text: 'Initial audit complete.', startedAt: new Date(t0 + 3000).toISOString() },
      ],
    },
    {
      id: 'turn-2',
      state: 'completed',
      startedAt: new Date(t0 + 20_000).toISOString(),
      completedAt: new Date(t0 + 26_000).toISOString(),
      usage: { inputTokens: 244_896, outputTokens: 400, totalTokens: 245_296, contextWindow: 258_400 },
      items: [
        { id: 'u-2', kind: 'user-message', text: 'Check remaining tests and logs.', startedAt: new Date(t0 + 20_000).toISOString() },
        {
          id: 't-2',
          kind: 'tool',
          text: 'command: npm test\\nOutput:\\n' + toolBody,
          startedAt: new Date(t0 + 21_000).toISOString(),
          activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'tool', state: 'completed', name: 'exec', exitCode: 0 },
        },
        { id: 'a-2', kind: 'assistant-message', text: 'Logs reviewed.', startedAt: new Date(t0 + 25_000).toISOString() },
      ],
    },
    {
      id: 'turn-3',
      state: 'completed',
      startedAt: new Date(t0 + 40_000).toISOString(),
      completedAt: new Date(t0 + 48_000).toISOString(),
      usage: { inputTokens: 55_627, outputTokens: 680, totalTokens: 56_307, contextWindow: 258_400 },
      items: [
        {
          id: 'cmp-3',
          kind: 'unknown',
          text: 'Compacted prior turns into concise summary.',
          startedAt: new Date(t0 + 40_500).toISOString(),
          activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'compaction', state: 'completed' },
        },
        ...Array.from({ length: 12 }, (_, idx) => ({
          id: 't-3-' + idx,
          kind: 'tool',
          text: 'path: src/mod-' + idx + '.ts\\nOutput:\\n' + toolBody,
          startedAt: new Date(t0 + 41_000 + idx * 300).toISOString(),
          activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'tool', state: 'completed', name: 'read_file', exitCode: 0 },
        })),
        { id: 'a-3', kind: 'assistant-message', text: 'Post-compaction work finished.', startedAt: new Date(t0 + 47_000).toISOString() },
      ],
    },
  ],
}

const ANALYTICS = analyzeSessionTrace(SESSION)

function Harness() {
  const [theme, setTheme] = useState('light')
  const [narrow, setNarrow] = useState(false)
  const [copied, setCopied] = useState('')
  const [located, setLocated] = useState('')

  window.__TEST_API__ = {
    setTheme: next => {
      document.documentElement.dataset.theme = next
      setTheme(next)
    },
    setNarrow: next => setNarrow(next),
    getActions: () => ({ copied, located }),
  }

  return (
    <div className='cx-conversations' data-cordisx-app-theme={theme} style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <TraceAnalyticsPanel
        t={t}
        session={SESSION}
        analytics={ANALYTICS}
        narrow={narrow}
        activeTab='context'
        onTabChange={() => {}}
        onToolFilterChange={() => {}}
        onSelectTurn={() => {}}
        onLocateStepInChat={(turnId, stepId) => setLocated(turnId + ':' + stepId)}
        onCopyText={text => setCopied(text)}
        onExportJson={() => {}}
      />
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
    `<!doctype html><html data-theme="light"><head><meta charset="utf-8"><link rel="stylesheet" href="/bundle.css"><style>
*{box-sizing:border-box}
html,body,#root{margin:0;padding:0;width:100%;height:100vh;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",system-ui,sans-serif}
.cx-conversations[data-cordisx-app-theme="light"]{
  --cx-surface:#ffffff;--cx-surface-raised:#f7f8fa;--cx-hover:rgba(15,23,42,.06);
  --cx-text:#1b1f24;--cx-muted:#57606a;--cx-border:rgba(15,23,42,.13);
  --cx-primary:#2667d4;--cx-focus:#2667d4;--cx-shadow:rgba(15,23,42,.14);--cx-column-inset:12px;
  background:var(--cx-surface);color:var(--cx-text);height:100vh;
}
.cx-conversations[data-cordisx-app-theme="dark"]{
  --cx-surface:#111318;--cx-surface-raised:#191d26;--cx-hover:rgba(255,255,255,.08);
  --cx-text:#e6edf3;--cx-muted:#8b949e;--cx-border:rgba(255,255,255,.13);
  --cx-primary:#58a6ff;--cx-focus:#58a6ff;--cx-shadow:rgba(0,0,0,.42);--cx-column-inset:12px;
  background:var(--cx-surface);color:var(--cx-text);height:100vh;
}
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
      '--window-size=1200,800',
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
      } catch { /* ignore */ }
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
    width: 1200,
    height: 800,
    deviceScaleFactor: SCREENSHOT_DIR ? 2 : 1,
    mobile: false,
  })
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  })
  const loaded = waitForEvent('Page.loadEventFired')
  await send('Page.navigate', { url })
  await loaded

  const evaluate = async expression => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) throw new Error(`Page eval error: ${JSON.stringify(res.exceptionDetails)}`)
    return res.result?.value
  }

  const waitFor = async (predicateExpr, timeoutMs = 8_000) => {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      const value = await evaluate(predicateExpr)
      if (value) return value
      await new Promise(r => setTimeout(r, 40))
    }
    throw new Error(`Timed out waiting for: ${predicateExpr}`)
  }

  const saveScreenshot = async name => {
    if (!SCREENSHOT_DIR) return
    await mkdir(SCREENSHOT_DIR, { recursive: true })
    const res = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(SCREENSHOT_DIR, name), Buffer.from(res.data, 'base64'))
  }

  const close = async () => {
    try {
      ws.close()
    } catch { /* ignore */ }
    try {
      proc.kill('SIGKILL')
    } catch { /* ignore */ }
  }

  return { send, evaluate, waitFor, saveScreenshot, close, exceptions }
}

const chromeBin = findChromeBinary()

test(
  'Context Inspector Chrome verification: sticky compact timeline, single-row toolbar, hover/scrub tooltip, compaction marker, and right-side detail panel',
  { skip: chromeBin ? false : 'Chrome/Chromium binary not available in test environment' },
  async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), 'cx-ctx-chrome-'))
    let server
    let cdp
    try {
      const outDir = await buildChromeHarness(workDir)
      const started = await startStaticServer(outDir)
      server = started.server
      cdp = await launchChromeCdp(chromeBin, path.join(workDir, 'profile'), started.url)
      await cdp.waitFor(`!!document.querySelector('[data-ctx-inspector="true"]')`)

      // 1. Sticky compact timeline strip + zero <input type="range"> + single-row toolbar
      const layout = await cdp.evaluate(`(() => {
        const strip = document.querySelector('[data-ctx-sticky-timeline="true"]')
        const stripRect = strip.getBoundingClientRect()
        const stripStyle = getComputedStyle(strip)
        const catPills = document.querySelector('.cx-ctx-cat-pills').getBoundingClientRect()
        const searchWrap = document.querySelector('.cx-ctx-search-wrap').getBoundingClientRect()
        const sortPills = document.querySelector('.cx-ctx-sort-pills').getBoundingClientRect()
        return {
          rangeInputs: document.querySelectorAll('input[type="range"]').length,
          staticReadouts: document.querySelectorAll('.cx-ctx-point-readout').length,
          stripHeight: Math.round(stripRect.height),
          stripPosition: stripStyle.position,
          compactionMarkers: document.querySelectorAll('[data-ctx-compaction-marker="true"]').length,
          catTop: Math.round(catPills.top),
          searchTop: Math.round(searchWrap.top),
          sortTop: Math.round(sortPills.top),
          catBottom: Math.round(catPills.bottom),
          sortRight: Math.round(sortPills.right),
          searchWidth: Math.round(searchWrap.width),
        }
      })()`)

      assert.equal(layout.rangeInputs, 0, 'native range input must be absent')
      assert.equal(layout.staticReadouts, 0, 'static readout subcard must be absent')
      assert.equal(layout.stripPosition, 'sticky')
      assert.ok(layout.stripHeight <= 90, `sticky timeline strip should be compact, got ${layout.stripHeight}px`)
      assert.equal(layout.compactionMarkers, 1, 'compaction vertical marker must render')
      assert.ok(
        Math.abs(layout.catTop - layout.searchTop) <= 4 && Math.abs(layout.searchTop - layout.sortTop) <= 4,
        `filter, search, and sort must align on 1 single row: ${JSON.stringify(layout)}`,
      )
      assert.ok(layout.searchWidth >= 110 && layout.searchWidth <= 222)

      // 2. Hover over chart shows floating tooltip; pointer drag + keyboard ArrowLeft scrubs timeline
      const chartBox = await cdp.evaluate(`(() => {
        const r = document.querySelector('[data-ctx-chart="true"]').getBoundingClientRect()
        return { left: r.left, top: r.top, width: r.width, height: r.height }
      })()`)

      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: Math.round(chartBox.left + chartBox.width * 0.25),
        y: Math.round(chartBox.top + chartBox.height * 0.5),
      })
      await cdp.waitFor(`!!document.querySelector('[data-ctx-tooltip="true"]')`)
      const hoverText = await cdp.evaluate(`document.querySelector('[data-ctx-tooltip="true"]').textContent`)
      assert.match(hoverText, /#/u)
      await cdp.saveScreenshot('01-ctx-hover-tooltip-light.png')

      // Click Compaction jump pill -> jumps to compaction point & shows post-compaction items
      await cdp.evaluate(`document.querySelector('[data-ctx-jump-compaction="true"]').click()`)
      const afterCompactJump = await cdp.evaluate(`({
        val: Number(document.querySelector('[data-ctx-chart="true"]').getAttribute('aria-valuenow')),
        markerActive: document.querySelector('[data-ctx-compaction-marker="true"]').getAttribute('data-active'),
      })`)
      assert.equal(afterCompactJump.markerActive, 'true')

      // Keyboard ArrowLeft steps back one point
      await cdp.evaluate(`document.querySelector('[data-ctx-chart="true"]').focus()`)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft' })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft' })
      const afterKey = await cdp.evaluate(
        `Number(document.querySelector('[data-ctx-chart="true"]').getAttribute('aria-valuenow'))`,
      )
      assert.equal(afterKey, afterCompactJump.val - 1)

      // 3. Only .cx-ctx-item-list scrolls while timeline strip, summary strip, and toolbar remain pinned
      const scrollCheck = await cdp.evaluate(`(() => {
        const main = document.querySelector('.cx-ctx-main-pane')
        const list = document.querySelector('.cx-ctx-item-list')
        const summaryBefore = Math.round(document.querySelector('[data-ctx-summary="true"]').getBoundingClientRect().top)
        const toolbarBefore = Math.round(document.querySelector('[data-ctx-items-toolbar="true"]').getBoundingClientRect().top)
        list.scrollTop = 260
        return {
          mainOverflowY: getComputedStyle(main).overflowY,
          listOverflowY: getComputedStyle(list).overflowY,
          listScrollTop: list.scrollTop,
          summaryDelta: Math.abs(Math.round(document.querySelector('[data-ctx-summary="true"]').getBoundingClientRect().top) - summaryBefore),
          toolbarDelta: Math.abs(Math.round(document.querySelector('[data-ctx-items-toolbar="true"]').getBoundingClientRect().top) - toolbarBefore),
          stripTop: Math.round(document.querySelector('[data-ctx-sticky-timeline="true"]').getBoundingClientRect().top),
        }
      })()`)
      assert.equal(scrollCheck.mainOverflowY, 'hidden', '.cx-ctx-main-pane must not scroll on desktop')
      assert.equal(scrollCheck.listOverflowY, 'auto', '.cx-ctx-item-list must own vertical scrolling')
      assert.equal(scrollCheck.summaryDelta, 0, 'summary strip must stay pinned when scrolling item list')
      assert.equal(scrollCheck.toolbarDelta, 0, 'toolbar must stay pinned when scrolling item list')
      assert.ok(scrollCheck.stripTop >= 40 && scrollCheck.stripTop <= 60)

      // 3b. Click main active-context proportion bar segment -> jumps & highlights matching rows
      await cdp.evaluate(`document.querySelector('[data-ctx-stack-cat="tool"]').click()`)
      await cdp.waitFor(`!!document.querySelector('.cx-ctx-item-row[data-category="tool"][data-highlighted="true"]')`)

      // 3c. Hover currently-selected bar hides crosshair (no double line) while keeping tooltip visible
      const selectedBarCheck = await cdp.evaluate(`(() => {
        const plot = document.querySelector('.cx-ctx-chart-plot')
        const playhead = document.querySelector('[data-ctx-playhead="true"]')
        const pr = plot.getBoundingClientRect()
        const hr = playhead.getBoundingClientRect()
        return { x: Math.round(hr.left + hr.width / 2), y: Math.round(pr.top + pr.height / 2), plotLeft: pr.left, plotWidth: pr.width }
      })()`)
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: selectedBarCheck.x, y: selectedBarCheck.y })
      await cdp.waitFor(`!!document.querySelector('[data-ctx-tooltip="true"]')`)
      const sameBarCrosshairCount = await cdp.evaluate(
        `document.querySelectorAll('[data-ctx-hover-crosshair="true"]').length`,
      )
      assert.equal(sameBarCrosshairCount, 0, 'hovering the already-selected bar must hide duplicate hover crosshair')

      // 4. Click system overhead item -> opens right-side tabbed detail panel on Breakdown tab
      await cdp.evaluate(`document.querySelector('[data-ctx-item-id="ctx:system-overhead"]').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-ctx-detail-panel="true"]')`)

      const detailCheck = await cdp.evaluate(`(() => {
        const mainBox = document.querySelector('.cx-ctx-main-pane').getBoundingClientRect()
        const panel = document.querySelector('[data-ctx-detail-panel="true"]')
        const panelBox = panel.getBoundingClientRect()
        const tabs = Array.from(panel.querySelectorAll('[role="tab"]')).map(el => ({
          id: el.getAttribute('data-ctx-detail-tab'),
          selected: el.getAttribute('aria-selected'),
          text: el.textContent.trim(),
        }))
        const subIds = Array.from(panel.querySelectorAll('[data-ctx-subsource-id]')).map(el => el.getAttribute('data-ctx-subsource-id'))
        const toolChips = panel.querySelectorAll('[data-ctx-subsource-chips="src-tools"] .cx-ctx-sub-chip').length
        return {
          isToRight: panelBox.left >= mainBox.right - 2,
          panelWidth: Math.round(panelBox.width),
          activeTab: panel.getAttribute('data-active-tab'),
          tabs,
          subIds,
          toolChips,
          inlinePayloads: document.querySelectorAll('.cx-ctx-item-payload').length,
        }
      })()`)
      assert.equal(detailCheck.isToRight, true)
      assert.ok(detailCheck.panelWidth >= 280)
      assert.equal(detailCheck.activeTab, 'breakdown')
      assert.deepEqual(detailCheck.tabs.map(t => t.id), ['overview', 'breakdown', 'content', 'raw'])
      assert.equal(detailCheck.tabs.find(t => t.id === 'breakdown')?.selected, 'true')
      assert.deepEqual(detailCheck.subIds, ['src-base', 'src-agents', 'src-tools', 'src-skills', 'src-env'])
      assert.ok(detailCheck.toolChips >= 10, 'tool chips should render in breakdown')
      assert.equal(detailCheck.inlinePayloads, 0)

      // 4b. Verify leading SVG icons on ALL role="tab" buttons (sort tabs + detail tabs) & splitter drag/keyboard resize
      const ctxTabsCheck = await cdp.evaluate(`Array.from(document.querySelectorAll('[role="tab"]')).map(el => ({
        text: el.textContent.trim(),
        hasLeadingSvg: el.firstElementChild?.tagName?.toLowerCase() === 'svg',
      }))`)
      assert.ok(ctxTabsCheck.length >= 7, 'expected sort tabs + detail tabs')
      for (const tab of ctxTabsCheck) {
        assert.equal(tab.hasLeadingSvg, true, `context tab "${tab.text}" must render leading <svg> icon`)
      }
      const initialCtxWidth = await cdp.evaluate(
        `Math.round(document.querySelector('[data-ctx-detail-panel="true"]').getBoundingClientRect().width)`,
      )
      await cdp.evaluate(`document.querySelector('[data-ctx-resizer="true"]').focus()`)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft' })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft' })
      const afterKeyCtxWidth = await cdp.evaluate(
        `Math.round(document.querySelector('[data-ctx-detail-panel="true"]').getBoundingClientRect().width)`,
      )
      assert.ok(
        afterKeyCtxWidth > initialCtxWidth,
        `ArrowLeft must widen context detail panel (${initialCtxWidth} -> ${afterKeyCtxWidth})`,
      )
      const ctxResizerRect = await cdp.evaluate(`(() => {
        const r = document.querySelector('[data-ctx-resizer="true"]').getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      })()`)
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        button: 'left',
        x: ctxResizerRect.x,
        y: ctxResizerRect.y,
        clickCount: 1,
      })
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        button: 'left',
        x: ctxResizerRect.x + 50,
        y: ctxResizerRect.y,
      })
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        button: 'left',
        x: ctxResizerRect.x + 50,
        y: ctxResizerRect.y,
      })
      const afterDragCtxWidth = await cdp.evaluate(
        `Math.round(document.querySelector('[data-ctx-detail-panel="true"]').getBoundingClientRect().width)`,
      )
      assert.ok(
        afterDragCtxWidth <= afterKeyCtxWidth - 30,
        `dragging splitter right must narrow context panel (${afterKeyCtxWidth} -> ${afterDragCtxWidth})`,
      )
      await cdp.saveScreenshot('02-ctx-split-detail-breakdown-light.png')

      // Expand AGENTS.md sub-source and copy its content
      await cdp.evaluate(`document.querySelector('[data-ctx-subsource-id="src-agents"] .cx-ctx-sub-head').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-ctx-subsource-body="src-agents"]')`)
      const subText = await cdp.evaluate(
        `document.querySelector('[data-ctx-subsource-body="src-agents"] pre').textContent`,
      )
      assert.match(subText, /Repository Guide/u)
      await cdp.evaluate(`document.querySelector('[data-ctx-copy-subsource="src-agents"]').click()`)

      // Switch to Overview tab -> verifies metadata, NO unloaded-history warning banner, stacked summary & derivation card
      await cdp.evaluate(`document.querySelector('[data-ctx-detail-tab="overview"]').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-ctx-derivation="true"]')`)
      const overviewCheck = await cdp.evaluate(`({
        hasDerivation: !!document.querySelector('[data-ctx-derivation="true"]'),
        hasUnloadedWarn: !!document.querySelector('[data-ctx-unloaded-warn="true"]'),
        hasOverviewBreakdown: !!document.querySelector('[data-ctx-overview-breakdown="true"]'),
      })`)
      assert.equal(overviewCheck.hasDerivation, true)
      assert.equal(overviewCheck.hasUnloadedWarn, false, 'unloaded-history warning banner must be removed')
      assert.equal(overviewCheck.hasOverviewBreakdown, true)

      // Click interactive breakdown segment inside Overview -> switches to Breakdown tab, expands & highlights target card
      await cdp.evaluate(
        `document.querySelector('[data-ctx-overview-breakdown="true"] [data-ctx-stack-target="src-skills"]').click()`,
      )
      await cdp.waitFor(
        `document.querySelector('[data-ctx-detail-panel="true"]')?.getAttribute('data-active-tab') === 'breakdown'`,
      )
      await cdp.waitFor(`!!document.querySelector('[data-ctx-subsource-id="src-skills"][data-highlighted="true"]')`)
      // Return to Overview tab for keyboard navigation assertion below
      await cdp.evaluate(`document.querySelector('[data-ctx-detail-tab="overview"]').click()`)
      await cdp.waitFor(
        `document.querySelector('[data-ctx-detail-panel="true"]')?.getAttribute('data-active-tab') === 'overview'`,
      )

      // Keyboard ArrowRight from Overview -> Breakdown -> Content -> Raw
      await cdp.evaluate(`document.querySelector('[data-ctx-detail-tab="overview"]').focus()`)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight' })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight' })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight' })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight' })
      await cdp.waitFor(`!!document.querySelector('[data-ctx-content-pane="true"]')`)
      await cdp.evaluate(`document.querySelector('[data-ctx-copy-content="true"]').click()`)

      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight' })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight' })
      await cdp.waitFor(`!!document.querySelector('[data-ctx-raw-json="true"]')`)
      const rawJsonParsed = await cdp.evaluate(
        `JSON.parse(document.querySelector('[data-ctx-raw-json="true"]').textContent)`,
      )
      assert.equal(rawJsonParsed.id, 'ctx:system-overhead')
      assert.equal(rawJsonParsed.subSources.length, 5)
      await cdp.evaluate(`document.querySelector('[data-ctx-copy-raw="true"]').click()`)

      // Close detail panel with ×
      await cdp.evaluate(`document.querySelector('[data-ctx-detail-close="true"]').click()`)
      await cdp.waitFor(`!document.querySelector('[data-ctx-detail-panel="true"]')`)

      // Verify separated prior/compacted history item exists before compaction
      const hasPriorHistory = await cdp.evaluate(`!!document.querySelector('[data-ctx-item-id="ctx:prior-history"]')`)
      assert.equal(hasPriorHistory, true, 'prior/compacted history item must be separated from system prompt')

      // Click tool item -> opens on Overview with Tool I/O split, has Breakdown tab, & triggers Locate in Chat
      await cdp.evaluate(`document.querySelector('[data-ctx-item-id^="ctx:turn-1:t-1"]').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-ctx-locate-chat="true"]')`)
      const toolDetailCheck = await cdp.evaluate(`({
        activeTab: document.querySelector('[data-ctx-detail-panel="true"]').getAttribute('data-active-tab'),
        hasToolIo: !!document.querySelector('[data-ctx-tool-io="true"]'),
        hasBreakdownTab: !!document.querySelector('[data-ctx-detail-tab="breakdown"]'),
      })`)
      assert.equal(toolDetailCheck.activeTab, 'overview')
      assert.equal(toolDetailCheck.hasToolIo, true)
      assert.equal(toolDetailCheck.hasBreakdownTab, true)
      await cdp.evaluate(`document.querySelector('[data-ctx-locate-chat="true"]').click()`)
      const actions = await cdp.evaluate(`window.__TEST_API__.getActions()`)
      assert.equal(actions.located, 'turn-1:t-1')
      assert.ok(actions.copied.length > 0)

      // Click user message -> 3 tabs only (overview, content, raw) without empty breakdown tab
      await cdp.evaluate(`document.querySelector('[data-ctx-item-id="ctx:turn-1:u-1"]').click()`)
      const userTabs = await cdp.evaluate(
        `Array.from(document.querySelectorAll('[data-ctx-detail-panel="true"] [role="tab"]')).map(el => el.getAttribute('data-ctx-detail-tab'))`,
      )
      assert.deepEqual(userTabs, ['overview', 'content', 'raw'])

      // 5. Dark theme check (switch back to system item Breakdown tab for crisp dark visual check)
      await cdp.evaluate(`document.querySelector('[data-ctx-item-id="ctx:system-overhead"]').click()`)
      await cdp.evaluate(`document.querySelector('[data-ctx-detail-tab="breakdown"]').click()`)
      await cdp.evaluate(`window.__TEST_API__.setTheme('dark')`)
      await new Promise(r => setTimeout(r, 80))
      const darkCheck = await cdp.evaluate(`({
        activeTab: document.querySelector('[data-ctx-detail-panel="true"]').getAttribute('data-active-tab'),
        bg: getComputedStyle(document.querySelector('[data-ctx-detail-panel="true"]')).backgroundColor,
      })`)
      assert.equal(darkCheck.activeTab, 'breakdown')
      assert.notEqual(darkCheck.bg, 'rgb(255, 255, 255)', 'dark mode detail panel must not stay white')
      await cdp.saveScreenshot('03-ctx-split-detail-dark.png')

      assert.equal(cdp.exceptions.length, 0, `Unexpected page exceptions: ${JSON.stringify(cdp.exceptions)}`)
    } finally {
      if (cdp) await cdp.close()
      if (server) await new Promise(resolve => server.close(resolve))
      await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }).catch(() => {})
    }
  },
)
