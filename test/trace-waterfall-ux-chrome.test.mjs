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
const SCREENSHOT_DIR = process.env.TRACE_WATERFALL_SCREENSHOT_DIR || ''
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
export const Button = ({ children, ...rest }) => <button type='button' {...rest}>{children}</button>
export const Icon = ({ className, ...rest }) => (
  <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' {...rest}>
    <circle cx='8' cy='8' r='5' stroke='currentColor' strokeWidth='1.4' />
  </svg>
)
export const SearchField = ({ className, value, onChange, ...rest }) => (
  <input {...rest} type='text' role='searchbox' className={className} value={value} onChange={e => onChange(e.currentTarget.value)} />
)
export const MarkdownViewer = ({ source }) => <div>{String(source ?? '')}</div>
export const MarkdownEditor = () => <textarea />
`,
    'utf8',
  )

  const harnessSource = `
import React, { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/trace-analytics.css')}
import ${p('src/trace-waterfall.css')}
import ${p('src/trace-overview.css')}
import ${p('src/trace-timing-breakdown.css')}
import ${p('src/trace-waterfall-gaps.css')}
import ${p('src/trace-waterfall-turn-axis.css')}
import ${p('src/trace-waterfall-column-menu.css')}
import { TraceWaterfall } from ${p('src/trace-waterfall.tsx')}
import { buildTraceWaterfall } from ${p('src/trace-waterfall-model.ts')}
import { HISTORY_ACTIVITY_CONTRACT_V1 } from ${p('src/history-activity.ts')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const T1 = Date.UTC(2026, 11, 14, 9, 0, 0)
const T2 = Date.UTC(2026, 11, 14, 12, 30, 0) // 3h30m idle gap
const T3 = Date.UTC(2026, 11, 14, 16, 15, 0) // 3h45m idle gap

function makeTurn(index, startMs, opts = {}) {
  let c = startMs
  const span = (dur) => {
    const s = c
    c += dur
    return { startedAt: new Date(s).toISOString(), completedAt: new Date(c).toISOString() }
  }
  return {
    id: 'turn-' + index,
    state: 'completed',
    ...span(0),
    items: [
      { id: 'u-' + index, kind: 'user-message', text: 'Turn ' + index + ' request', ...span(opts.userMs ?? 600) },
      { id: 'r-' + index, kind: 'reasoning', text: 'Reasoning ' + index, ...span(opts.reasonMs ?? 2400) },
      {
        id: 't-' + index + '-1',
        kind: 'tool',
        text: 'rg pattern src/\\nOutput:\\n' + 'match\\n'.repeat(opts.heavy ? 500 : 12),
        ...span(opts.tool1Ms ?? 1200),
        activity: {
          contract: HISTORY_ACTIVITY_CONTRACT_V1,
          schemaVersion: 1,
          kind: 'tool',
          state: opts.fail ? 'failed' : 'completed',
          name: 'search / rg',
          exitCode: opts.fail ? 1 : 0,
        },
      },
      {
        id: 't-' + index + '-2',
        kind: 'tool',
        text: 'npm test -- turn-' + index,
        ...span(opts.tool2Ms ?? 6200),
        activity: {
          contract: HISTORY_ACTIVITY_CONTRACT_V1,
          schemaVersion: 1,
          kind: 'tool',
          state: 'completed',
          name: 'functions / exec',
          exitCode: 0,
        },
      },
      { id: 'a-' + index, kind: 'assistant-message', text: 'Reply ' + index, ...span(opts.assistMs ?? 1400) },
    ],
  }
}

const SESSION = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', remoteSessionId: 'sess-wf-e2e' },
  hostId: 'codex-local',
  model: { providerId: 'openai', modelId: 'gpt-5.4' },
  cwd: '/workspace/cordisx',
  title: 'Waterfall UX E2E',
  state: 'active',
  turns: [
    makeTurn(1, T1, { userMs: 500, reasonMs: 1800, tool1Ms: 900, tool2Ms: 4200, assistMs: 1100 }),
    makeTurn(2, T2, { userMs: 0, reasonMs: 0, tool1Ms: 0, tool2Ms: 0, assistMs: 0, fail: true }), // 0ms boundary turn between two gaps!
    makeTurn(3, T3, { userMs: 800, reasonMs: 3200, tool1Ms: 1600, tool2Ms: 7800, assistMs: 1500, heavy: true }),
  ],
}

function Harness() {
  const [theme, setTheme] = useState('light')
  const [toolFilter, setToolFilter] = useState(undefined)
  const waterfall = useMemo(() => buildTraceWaterfall(SESSION, {
    userMessage: t('trace.waterfall.msg.user'),
    assistantMessage: t('trace.waterfall.msg.assistant'),
    reasoning: t('trace.waterfall.type.reasoning'),
    compaction: t('trace.compaction.badge'),
    error: t('trace.waterfall.type.error'),
  }), [])

  window.__TEST_API__ = {
    setTheme: next => {
      document.documentElement.dataset.theme = next
      setTheme(next)
    },
  }

  return (
    <div className='cx-conversations' data-cordisx-app-theme={theme} style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <TraceWaterfall
        t={t}
        session={SESSION}
        waterfall={waterfall}
        sessionId='sess-wf-e2e'
        totalSpanMs={waterfall.totalSpanMs}
        selectedToolFilter={toolFilter}
        narrow={false}
        onToolFilterChange={setToolFilter}
        onSelectTurn={() => {}}
        onLocateStepInChat={() => {}}
        onCopyText={() => {}}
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
  --cx-primary:#2667d4;--cx-focus:#2667d4;--cx-shadow:rgba(15,23,42,.14);
  background:var(--cx-surface);color:var(--cx-text);
}
.cx-conversations[data-cordisx-app-theme="dark"]{
  --cx-surface:#111318;--cx-surface-raised:#191d26;--cx-hover:rgba(255,255,255,.08);
  --cx-text:#e6edf3;--cx-muted:#8b949e;--cx-border:rgba(255,255,255,.13);
  --cx-primary:#58a6ff;--cx-focus:#58a6ff;--cx-shadow:rgba(0,0,0,.42);
  background:var(--cx-surface);color:var(--cx-text);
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
      '--window-size=1280,800',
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
    width: 1280,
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
    } catch {
      // ignore
    }
    try {
      proc.kill('SIGTERM')
    } catch {
      // ignore
    }
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL')
        } catch {
          // ignore
        }
        resolve()
      }, 3_000)
      proc.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  return { evaluate, waitFor, send, saveScreenshot, close, exceptions }
}

const CHROME_BIN = findChromeBinary()

test(
  'Headless Chrome E2E: gap-free horizontal waterfall overview + per-column sort & filter dropdowns in Light & Dark themes',
  { skip: !CHROME_BIN && 'Headless Chrome binary not found', timeout: 60_000 },
  async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), 'cx-wf-ux-e2e-'))
    const userDataDir = path.join(workDir, 'chrome-profile')
    let server
    let cdp
    try {
      const outDir = await buildChromeHarness(workDir)
      const started = await startStaticServer(outDir)
      server = started.server
      cdp = await launchChromeCdp(CHROME_BIN, userDataDir, started.url)

      await cdp.waitFor(`document.querySelectorAll('.cx-wf-row').length === 15`)
      await new Promise(r => setTimeout(r, 80))

      // 1. Verify zero-width collapsed gap seams + top-rail expand arrows (unclipped!) + 1:1 minimap bars
      // occupying 100% of canvas width, plus strictly diagonal Y progression and non-overlapping ruler trigger button.
      const geometry = await cdp.evaluate(`(() => {
        const canvas = document.querySelector('[data-wf-overview-canvas="true"]')
        const canvasRect = canvas.getBoundingClientRect()
        const gaps = Array.from(document.querySelectorAll('.cx-wf-gap-band[data-wf-gap-collapsed="true"]'))
          .map(el => ({ id: el.dataset.wfGapId, rect: el.getBoundingClientRect() }))
        const arrows = Array.from(document.querySelectorAll('[data-wf-gap-arrow="true"][data-wf-gap-collapsed="true"]'))
          .map(el => ({ id: el.dataset.wfGapId, rect: el.getBoundingClientRect() }))
        const segTracks = Array.from(document.querySelectorAll('.cx-wf-overview-seg-track'))
          .map(el => el.getBoundingClientRect())
        const activeWidthSum = segTracks.reduce((sum, r) => sum + r.width, 0)
        const activeEls = Array.from(document.querySelectorAll('.cx-wf-overview-minibar, .cx-wf-overview-seg-track, .cx-wf-overview-error-beacon, .cx-wf-overview-hairline'))
          .map(el => ({ cls: typeof el.className === 'string' ? el.className : el.className.baseVal, rect: el.getBoundingClientRect() }))
        const overlaps = []
        for (const g of gaps) {
          for (const a of activeEls) {
            const xOverlap = Math.min(g.rect.right, a.rect.right) - Math.max(g.rect.left, a.rect.left)
            if (xOverlap > 0.6) {
              overlaps.push({ gapId: g.id, cls: a.cls, xOverlap: Number(xOverlap.toFixed(2)) })
            }
          }
        }
        const minibars = Array.from(document.querySelectorAll('.cx-wf-overview-minibar')).map(el => {
          const r = el.getBoundingClientRect()
          return {
            rowIndex: Number(el.dataset.wfRowIndex),
            turn: Number(el.dataset.wfTurn),
            tone: el.dataset.tone,
            left: r.left,
            right: r.right,
            top: r.top,
            height: r.height,
          }
        })
        const triggers = Array.from(document.querySelectorAll('[data-wf-col-trigger]')).map(el => {
          const r = el.getBoundingClientRect()
          const colR = el.parentElement.getBoundingClientRect()
          return { col: el.dataset.wfColTrigger, w: r.width, h: r.height, insideCol: r.right <= colR.right + 1 && r.left >= colR.left - 1 }
        })
        const triggerBtnRect = document.querySelector('[data-wf-col-trigger="trigger"]')?.getBoundingClientRect()
        const tickOverlaps = Array.from(document.querySelectorAll('.cx-wf-ruler-tick')).filter(el => {
          const tr = el.getBoundingClientRect()
          return triggerBtnRect && Math.min(tr.right, triggerBtnRect.right) - Math.max(tr.left, triggerBtnRect.left) > 0.5
        }).length
        return {
          gapCount: gaps.length,
          gapWidths: gaps.map(g => Number(g.rect.width.toFixed(2))),
          arrowCount: arrows.length,
          arrowsAboveCanvas: arrows.every(a => a.rect.bottom <= canvasRect.top + 2 && a.rect.height >= 12),
          activeWidthPct: Number(((activeWidthSum / Math.max(1, canvasRect.width)) * 100).toFixed(1)),
          overlaps,
          minibars,
          triggers,
          tickOverlaps,
        }
      })()`)

      assert.equal(geometry.gapCount, 2)
      assert.deepEqual(geometry.gapWidths, [0, 0], 'collapsed gap seams must reserve 0px layout width')
      assert.ok(
        geometry.arrowCount >= 1 && geometry.arrowCount <= 2,
        `top seam rail must render non-overlapping expand arrows (coalescing <12px seams), got ${geometry.arrowCount}`,
      )
      assert.equal(geometry.arrowsAboveCanvas, true, 'top expand arrows must sit unclipped above the canvas')
      assert.ok(
        geometry.activeWidthPct >= 99,
        `active intervals should fill ~100% of canvas width, got ${geometry.activeWidthPct}%`,
      )
      assert.deepEqual(
        geometry.overlaps,
        [],
        `expected zero pixel overlap with collapsed gaps, got ${JSON.stringify(geometry.overlaps)}`,
      )
      assert.equal(geometry.minibars.length, 15, '1:1 minimap must render one bar per chronological row')
      for (let i = 1; i < geometry.minibars.length; i += 1) {
        assert.ok(
          geometry.minibars[i].top > geometry.minibars[i - 1].top,
          `minimap bar #${i} must sit strictly below #${i - 1}`,
        )
      }
      assert.equal(geometry.triggers.length, 6)
      assert.equal(geometry.tickOverlaps, 0, 'ruler trigger button must not overlap 0%..100% tick labels')
      for (const tr of geometry.triggers) {
        assert.equal(tr.insideCol, true, `trigger ${tr.col} must fit inside column header`)
      }
      await cdp.saveScreenshot('01-waterfall-light.png')

      // 1b. Switch to session-global axis mode and confirm 1:1 horizontal parity between top minimap and row bars.
      await cdp.evaluate(`document.querySelector('[data-wf-axis-mode="session"]').click()`)
      await cdp.waitFor(`document.querySelector('.cx-wf-rows')?.dataset.wfAxis === 'session'`)
      const parity = await cdp.evaluate(`(() => {
        const canvasRect = document.querySelector('[data-wf-overview-canvas="true"]').getBoundingClientRect()
        const mini = Array.from(document.querySelectorAll('.cx-wf-overview-minibar')).map(el => {
          const r = el.getBoundingClientRect()
          return { leftPct: ((r.left - canvasRect.left) / canvasRect.width) * 100, widthPct: (r.width / canvasRect.width) * 100 }
        })
        const rows = Array.from(document.querySelectorAll('.cx-wf-row')).map(row => {
          const track = row.querySelector('.cx-wf-bar-grid').getBoundingClientRect()
          const bar = row.querySelector('.cx-wf-bar').getBoundingClientRect()
          return { leftPct: ((bar.left - track.left) / track.width) * 100, widthPct: (bar.width / track.width) * 100 }
        })
        return { mini, rows }
      })()`)
      assert.equal(parity.mini.length, parity.rows.length)
      // Timed turn-1 and turn-3 bars should align horizontally within 1.5% across minimap and table rows.
      for (const idx of [0, 1, 2, 3, 4, 10, 11, 12, 13, 14]) {
        assert.ok(
          Math.abs(parity.mini[idx].leftPct - parity.rows[idx].leftPct) <= 1.5,
          `row ${idx} minimap left ${parity.mini[idx].leftPct.toFixed(2)}% vs row ${
            parity.rows[idx].leftPct.toFixed(2)
          }%`,
        )
      }
      await cdp.saveScreenshot('02-waterfall-session-parity-light.png')
      await cdp.evaluate(`document.querySelector('[data-wf-axis-mode="turn"]').click()`)
      await cdp.waitFor(`document.querySelector('.cx-wf-rows')?.dataset.wfAxis === 'turn'`)

      // 2. Trigger-time column menu: switch to Turn descending (#3 -> #2 -> #1, intra-turn asc) & Node descending.
      await cdp.evaluate(`document.querySelector('[data-wf-col-trigger="trigger"]').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-wf-col-dropdown="trigger"][data-positioned="true"]')`)
      await cdp.saveScreenshot('03-trigger-dropdown-light.png')
      await cdp.evaluate(
        `document.querySelector('[data-wf-col-dropdown="trigger"] [data-wf-sort-option="turn-desc"]').click()`,
      )
      await cdp.waitFor(`document.querySelector('[data-wf-col-trigger="trigger"]').dataset.sortDir === 'turn-desc'`)
      const turnDescState = await cdp.evaluate(`({
        turnBands: Array.from(document.querySelectorAll('.cx-wf-turn-band')).map(el => Number(el.dataset.wfTurnBand)),
        firstFiveStepIds: Array.from(document.querySelectorAll('.cx-wf-row')).slice(0, 5).map(el => el.dataset.wfStepId),
      })`)
      assert.deepEqual(turnDescState.turnBands, [3, 2, 1])
      assert.deepEqual(turnDescState.firstFiveStepIds, ['u-3', 'r-3', 't-3-1', 't-3-2', 'a-3'])

      await cdp.evaluate(`document.querySelector('[data-wf-col-trigger="trigger"]').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-wf-col-dropdown="trigger"][data-positioned="true"]')`)
      await cdp.evaluate(
        `document.querySelector('[data-wf-col-dropdown="trigger"] [data-wf-sort-option="node-desc"]').click()`,
      )
      await cdp.waitFor(`document.querySelector('[data-wf-col-trigger="trigger"]').dataset.sortDir === 'node-desc'`)
      const nodeDescState = await cdp.evaluate(`({
        turnBandCount: document.querySelectorAll('.cx-wf-turn-band').length,
        firstStepId: document.querySelector('.cx-wf-row')?.dataset.wfStepId,
        lastStepId: Array.from(document.querySelectorAll('.cx-wf-row')).at(-1)?.dataset.wfStepId,
      })`)
      assert.equal(nodeDescState.turnBandCount, 0)
      assert.equal(nodeDescState.firstStepId, 'a-3')
      assert.equal(nodeDescState.lastStepId, 'u-1')

      // Reset trigger sort back to default ascending
      await cdp.evaluate(`document.querySelector('[data-wf-col-trigger="trigger"]').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-wf-col-dropdown="trigger"][data-positioned="true"]')`)
      await cdp.evaluate(
        `document.querySelector('[data-wf-col-dropdown="trigger"] [data-wf-sort-option="default"]').click()`,
      )
      await cdp.waitFor(`!document.querySelector('[data-wf-col-trigger="trigger"]').dataset.sortDir`)

      // 3. Open Time column dropdown -> sort descending -> verify slowest row (7.8s) is first and turn bands hide when sorted.
      await cdp.evaluate(`document.querySelector('[data-wf-col-trigger="time"]').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-wf-col-dropdown="time"][data-positioned="true"]')`)
      await cdp.evaluate(`document.querySelector('[data-wf-col-dropdown="time"] [data-wf-sort-option="desc"]').click()`)
      await cdp.waitFor(`document.querySelector('[data-wf-col-trigger="time"]').dataset.sortDir === 'desc'`)

      const sortedState = await cdp.evaluate(`({
        firstTime: document.querySelector('.cx-wf-row .cx-wf-col-time')?.textContent?.trim(),
        turnBandCount: document.querySelectorAll('.cx-wf-turn-band').length,
      })`)
      assert.equal(sortedState.firstTime, '7.8s')
      assert.equal(sortedState.turnBandCount, 0)

      // 4. Open Status column dropdown -> filter failed -> verify 1 matching row + active badge.
      await cdp.evaluate(`document.querySelector('[data-wf-col-trigger="status"]').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-wf-col-dropdown="status"][data-positioned="true"]')`)
      await cdp.evaluate(`document.querySelector('[data-wf-filter-status="failed"]').click()`)
      await cdp.waitFor(`document.querySelectorAll('.cx-wf-row').length === 1`)

      // Dismiss dropdown with Escape -> focus returns to trigger
      await cdp.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await cdp.waitFor(`!document.querySelector('[data-wf-col-dropdown]')`)

      // Clear column controls and switch to Dark theme for dark screenshot with trigger menu open
      await cdp.evaluate(`document.querySelector('[data-wf-clear-column-controls="true"]').click()`)
      await cdp.waitFor(`document.querySelectorAll('.cx-wf-row').length === 15`)
      await cdp.evaluate(`window.__TEST_API__.setTheme('dark')`)
      await new Promise(r => setTimeout(r, 80))
      await cdp.evaluate(`document.querySelector('[data-wf-col-trigger="trigger"]').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-wf-col-dropdown="trigger"][data-positioned="true"]')`)
      await cdp.saveScreenshot('04-waterfall-trigger-menu-dark.png')

      // 5. Expand via top rail arrow (coalesced cluster expands both dense <12px seams into proportional time), then re-collapse all.
      await cdp.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await cdp.waitFor(`!document.querySelector('[data-wf-col-dropdown]')`)
      const isCluster = await cdp.evaluate(
        `document.querySelector('[data-wf-gap-arrow="true"][data-wf-gap-collapsed="true"]')?.dataset.wfGapCluster === 'true'`,
      )
      if (isCluster) {
        await cdp.evaluate(`document.querySelector('[data-wf-gap-arrow="true"][data-wf-gap-cluster="true"]').click()`)
        await cdp.waitFor(
          `document.querySelectorAll('[data-wf-gap-arrow="true"][data-wf-gap-collapsed="false"]').length === 2`,
        )
        await cdp.evaluate(`document.querySelector('[data-wf-gap-arrow="true"][data-wf-gap-id="gap:0"]').click()`)
        await cdp.waitFor(
          `!!document.querySelector('[data-wf-gap-arrow="true"][data-wf-gap-id="gap:0"][data-wf-gap-collapsed="true"]')`,
        )
      } else {
        await cdp.evaluate(`document.querySelector('[data-wf-gap-arrow="true"][data-wf-gap-id="gap:0"]').click()`)
        await cdp.waitFor(
          `!!document.querySelector('[data-wf-gap-arrow="true"][data-wf-gap-id="gap:0"][data-wf-gap-collapsed="false"]')`,
        )
        await cdp.evaluate(`document.querySelector('[data-wf-gap-arrow="true"][data-wf-gap-id="gap:0"]').click()`)
        await cdp.waitFor(
          `!!document.querySelector('[data-wf-gap-arrow="true"][data-wf-gap-id="gap:0"][data-wf-gap-collapsed="true"]')`,
        )
      }

      // 6. Open call detail inspector -> verify leading SVG icons on all role="tab" buttons & splitter resize (keyboard + pointer drag).
      await cdp.evaluate(`document.querySelector('.cx-wf-row').click()`)
      await cdp.waitFor(
        `!!document.querySelector('[data-wf-inspector="true"]') && !!document.querySelector('[data-wf-resizer="true"]')`,
      )
      const wfTabIcons = await cdp.evaluate(`Array.from(document.querySelectorAll('[role="tab"]')).map(el => ({
        text: el.textContent.trim(),
        hasLeadingSvg: el.firstElementChild?.tagName?.toLowerCase() === 'svg',
      }))`)
      assert.equal(wfTabIcons.length, 4)
      for (const tab of wfTabIcons) {
        assert.equal(tab.hasLeadingSvg, true, `waterfall tab "${tab.text}" must render leading <svg> icon`)
      }

      const initialWfWidth = await cdp.evaluate(
        `Math.round(document.querySelector('[data-wf-inspector="true"]').getBoundingClientRect().width)`,
      )
      await cdp.evaluate(`document.querySelector('[data-wf-resizer="true"]').focus()`)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft' })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft' })
      const afterKeyWfWidth = await cdp.evaluate(
        `Math.round(document.querySelector('[data-wf-inspector="true"]').getBoundingClientRect().width)`,
      )
      assert.ok(
        afterKeyWfWidth > initialWfWidth,
        `ArrowLeft must widen waterfall detail panel (${initialWfWidth} -> ${afterKeyWfWidth})`,
      )

      const resizerRect = await cdp.evaluate(`(() => {
        const r = document.querySelector('[data-wf-resizer="true"]').getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      })()`)
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        button: 'left',
        x: resizerRect.x,
        y: resizerRect.y,
        clickCount: 1,
      })
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        button: 'left',
        x: resizerRect.x - 60,
        y: resizerRect.y,
      })
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        button: 'left',
        x: resizerRect.x - 60,
        y: resizerRect.y,
      })
      const afterDragWfWidth = await cdp.evaluate(
        `Math.round(document.querySelector('[data-wf-inspector="true"]').getBoundingClientRect().width)`,
      )
      assert.ok(
        afterDragWfWidth >= afterKeyWfWidth + 40,
        `dragging splitter left must widen panel (${afterKeyWfWidth} -> ${afterDragWfWidth})`,
      )

      await cdp.saveScreenshot('05-waterfall-resized-dark.png')
      assert.equal(cdp.exceptions.length, 0, `Unexpected page exceptions: ${JSON.stringify(cdp.exceptions)}`)
    } finally {
      if (cdp) await cdp.close()
      if (server) await new Promise(resolve => server.close(resolve))
      await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }).catch(() => {})
    }
  },
)
