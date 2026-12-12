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
const SCREENSHOT_DIR = process.env.TRACE_SHORTCUT_SCREENSHOT_DIR || ''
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
import ${p('src/message-interactions.css')}
import ${p('src/session-timeline.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/trace-analytics.css')}
import ${p('src/trace-waterfall.css')}
import ${p('src/trace-overview.css')}
import ${p('src/trace-overview-dashboard.css')}
import ${p('src/trace-timing-breakdown.css')}
import ${p('src/trace-waterfall-gaps.css')}
import { ChatPane } from ${p('src/chat-pane.tsx')}
import { HISTORY_ACTIVITY_CONTRACT_V1 } from ${p('src/history-activity.ts')}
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

function makeTurn(index) {
  const start = Date.UTC(2026, 11, 12, 10, index * 2, 0)
  return {
    id: 'turn-' + index,
    state: 'completed',
    createdAt: new Date(start).toISOString(),
    completedAt: new Date(start + 15_000).toISOString(),
    items: [
      {
        id: 'user-' + index,
        kind: 'user-message',
        createdAt: new Date(start).toISOString(),
        text: '第 ' + index + ' 轮提问：请检查构建流水线并分析工具调用耗时。',
      },
      {
        id: 'reason-' + index,
        kind: 'reasoning',
        createdAt: new Date(start + 1_200).toISOString(),
        completedAt: new Date(start + 3_400).toISOString(),
        text: '先检查第 ' + index + ' 轮改动文件的编译与单测耗时。',
      },
      {
        id: 'tool-' + index,
        kind: 'tool',
        createdAt: new Date(start + 3_500).toISOString(),
        completedAt: new Date(start + 10_200).toISOString(),
        text: 'command: npm test -- --grep turn-' + index + '\\nOutput:\\nPASS turn-' + index + ' (6.7s)',
        activity: {
          contract: HISTORY_ACTIVITY_CONTRACT_V1,
          schemaVersion: 1,
          kind: 'tool',
          state: 'completed',
          name: 'functions / exec',
          exitCode: 0,
        },
      },
      {
        id: 'assistant-' + index,
        kind: 'assistant-message',
        createdAt: new Date(start + 10_400).toISOString(),
        completedAt: new Date(start + 15_000).toISOString(),
        text: [
          '第 ' + index + ' 轮排查完成：构建与单测全部通过，耗时分布正常。',
          '\`\`\`ts',
          'export const turnNumber = ' + index,
          '\`\`\`',
        ].join('\\n\\n'),
      },
    ],
  }
}

const TARGET = { providerId: 'openai', remoteSessionId: 'sess-trace-turn-shortcut' }
const TURNS = Array.from({ length: 8 }, (_, idx) => makeTurn(idx + 1))

const SESSION = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: TARGET,
  hostId: 'codex-local',
  model: { providerId: 'openai', modelId: 'gpt-5.4' },
  cwd: '/workspace/cordisx',
  title: 'Trace Turn Shortcut E2E',
  state: 'active',
  createdAt: '2026-12-12T10:00:00.000Z',
  updatedAt: '2026-12-12T10:20:00.000Z',
  turns: TURNS,
}

function Harness() {
  const [theme, setTheme] = useState('light')
  const platformRef = useRef(null)
  if (!platformRef.current) {
    platformRef.current = {
      status: () => ({
        hostId: 'codex-local',
        mode: 'local',
        supportedCapabilities: ['tasks.read', 'tasks.control', 'turns.submit', 'turns.control'],
      }),
      tasks: {
        read: async () => ({ ok: true, value: SESSION }),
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

  window.__TEST_API__ = {
    setTheme: next => {
      document.documentElement.dataset.theme = next
      setTheme(next)
    },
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
  background:var(--cx-surface);color:var(--cx-text);height:100vh;
}
.cx-conversations[data-cordisx-app-theme="dark"]{
  --cx-surface:#111318;--cx-surface-raised:#191d26;--cx-hover:rgba(255,255,255,.08);
  --cx-text:#e6edf3;--cx-muted:#8b949e;--cx-border:rgba(255,255,255,.13);
  --cx-primary:#58a6ff;--cx-focus:#58a6ff;--cx-shadow:rgba(0,0,0,.42);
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
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${JSON.stringify(res.exceptionDetails)}`)
    }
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

  return { evaluate, waitFor, saveScreenshot, close, exceptions }
}

const CHROME_BIN = findChromeBinary()

test(
  'Headless Chrome E2E: 更多操作 (助手)/(用户) trace shortcut opens Trace framed & selected on exact turn without clobbering manual clicks',
  { skip: !CHROME_BIN && 'Headless Chrome binary not found', timeout: 60_000 },
  async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), 'cx-trace-turn-shortcut-'))
    const userDataDir = path.join(workDir, 'chrome-profile')
    let server
    let cdp
    try {
      const outDir = await buildChromeHarness(workDir)
      const started = await startStaticServer(outDir)
      server = started.server
      cdp = await launchChromeCdp(CHROME_BIN, userDataDir, started.url)

      await cdp.waitFor(`document.querySelectorAll('.cx-turn').length === 8`)

      // Helper: scroll to a specific message article and open its "更多操作" menu
      const openMoreMenuForItem = async (scopedItemId, expectedButtonLabel) => {
        const opened = await cdp.evaluate(`(() => {
          const article = document.querySelector('article[data-item-id="${scopedItemId}"]')
          if (!article) return { ok: false, reason: 'missing-article' }
          article.scrollIntoView({ block: 'center', behavior: 'instant' })
          const btn = article.querySelector('button[aria-label="${expectedButtonLabel}"]')
          if (!btn) return { ok: false, reason: 'missing-more-btn' }
          btn.click()
          return { ok: true }
        })()`)
        assert.deepEqual(opened, { ok: true })
        await cdp.waitFor(`!!document.querySelector('[data-menu-action="view-in-trace"]')`)
      }

      // 1. Light theme: open Turn 4 assistant "更多操作 (助手)" -> verify shortcut + capture screenshot
      await openMoreMenuForItem('assistant-4', '更多操作 (助手)')
      const menuInfo = await cdp.evaluate(`(() => {
        const item = document.querySelector('[data-menu-action="view-in-trace"]')
        if (!item) return null
        const rect = item.getBoundingClientRect()
        return {
          text: item.textContent?.trim(),
          hasIcon: !!item.querySelector('svg'),
          role: item.getAttribute('role'),
          visible: rect.width > 60 && rect.height >= 24,
        }
      })()`)
      assert.deepEqual(menuInfo, {
        text: '在 Trace 分析中查看此轮',
        hasIcon: true,
        role: 'menuitem',
        visible: true,
      })
      await cdp.saveScreenshot('01-assistant-more-menu-light.png')

      // Click shortcut -> opens Trace timeline tab framed on Turn 4 with assistant-4 selected & inspected
      await cdp.evaluate(`document.querySelector('[data-menu-action="view-in-trace"]').click()`)
      await cdp.waitFor(
        `!!document.querySelector('[data-trace-open="true"] [data-wf-id="turn-4:assistant-4"][data-selected="true"]')`,
      )
      await new Promise(r => setTimeout(r, 120))

      const turn4State = await cdp.evaluate(`(() => {
        const activeTab = document.querySelector('.cx-trace-tab[data-active="true"]')?.textContent?.trim()
        const overview = document.querySelector('[data-wf-overview="true"]')
        const resetBadge = document.querySelector('[data-wf-reset-range="true"]')?.textContent?.trim()
        const selectedRow = document.querySelector('.cx-wf-row[data-selected="true"]')
        const inspector = document.querySelector('[data-wf-inspector="true"]')
        const rowsBox = document.querySelector('.cx-wf-rows')?.getBoundingClientRect()
        const selBox = selectedRow?.getBoundingClientRect()
        return {
          activeTab,
          brushed: overview?.getAttribute('data-brushed'),
          resetBadge,
          selectedId: selectedRow?.getAttribute('data-wf-id'),
          selectedTurnId: selectedRow?.getAttribute('data-wf-turn-id'),
          selectedPressed: selectedRow?.getAttribute('aria-pressed'),
          inspectorTurnId: inspector?.getAttribute('data-wf-inspector-turn-id'),
          inspectorText: inspector?.querySelector('.cx-wf-inspector-title')?.textContent?.trim(),
          rowInViewport: !!(rowsBox && selBox && selBox.bottom > rowsBox.top && selBox.top < rowsBox.bottom),
        }
      })()`)
      assert.equal(turn4State.activeTab?.startsWith('时间线'), true)
      assert.equal(turn4State.brushed, 'true')
      assert.match(turn4State.resetBadge ?? '', /#4/u)
      assert.equal(turn4State.selectedId, 'turn-4:assistant-4')
      assert.equal(turn4State.selectedTurnId, 'turn-4')
      assert.equal(turn4State.selectedPressed, 'true')
      assert.equal(turn4State.inspectorTurnId, 'turn-4')
      assert.match(turn4State.inspectorText ?? '', /#4/u)
      assert.equal(turn4State.rowInViewport, true)
      await cdp.saveScreenshot('02-trace-turn4-selected-light.png')

      // 2. Manual selection must NOT be clobbered by the prior turn-focus request
      await cdp.evaluate(`document.querySelector('[data-quick-window="all"]').click()`)
      await cdp.waitFor(`!!document.querySelector('[data-wf-id="turn-6:tool-6"]')`)
      await cdp.evaluate(`document.querySelector('[data-wf-id="turn-6:tool-6"]').click()`)
      await cdp.waitFor(
        `document.querySelector('[data-wf-id="turn-6:tool-6"]')?.getAttribute('data-selected') === 'true'`,
      )

      // Switch Overview -> Timeline and verify manual state is not hijacked back to Turn 4
      await cdp.evaluate(`document.querySelectorAll('.cx-trace-tab')[0].click()`)
      await cdp.waitFor(`!!document.querySelector('.cx-tod-kpi-grid')`)
      await cdp.evaluate(`document.querySelectorAll('.cx-trace-tab')[1].click()`)
      await cdp.waitFor(`!!document.querySelector('[data-wf-overview="true"]')`)
      const afterTabSwitch = await cdp.evaluate(`({
        brushed: document.querySelector('[data-wf-overview="true"]')?.getAttribute('data-brushed') ?? null,
        selectedTurn4: document.querySelector('[data-wf-id="turn-4:assistant-4"]')?.getAttribute('data-selected') ?? null,
      })`)
      assert.equal(afterTabSwitch.brushed, null)
      assert.equal(afterTabSwitch.selectedTurn4, null)

      // 3. Close Trace, test user message "更多操作 (用户)" on Turn 2 -> opens framed & selected on turn-2:user-2
      await cdp.evaluate(`document.querySelector('[data-header-action="trace"]').click()`)
      await cdp.waitFor(`!document.querySelector('[data-trace-open="true"]')`)
      await openMoreMenuForItem('user-2', '更多操作 (用户)')
      await cdp.evaluate(`document.querySelector('[data-menu-action="view-in-trace"]').click()`)
      await cdp.waitFor(
        `!!document.querySelector('[data-trace-open="true"] [data-wf-id="turn-2:user-2"][data-selected="true"]')`,
      )
      const turn2State = await cdp.evaluate(`({
        selectedId: document.querySelector('.cx-wf-row[data-selected="true"]')?.getAttribute('data-wf-id'),
        inspectorTurnId: document.querySelector('[data-wf-inspector="true"]')?.getAttribute('data-wf-inspector-turn-id'),
        resetBadge: document.querySelector('[data-wf-reset-range="true"]')?.textContent?.trim(),
      })`)
      assert.equal(turn2State.selectedId, 'turn-2:user-2')
      assert.equal(turn2State.inspectorTurnId, 'turn-2')
      assert.match(turn2State.resetBadge ?? '', /#2/u)

      // 4. Dark theme verification + screenshots (assistant menu on Turn 6 -> Trace Turn 6)
      await cdp.evaluate(`document.querySelector('[data-header-action="trace"]').click()`)
      await cdp.waitFor(`!document.querySelector('[data-trace-open="true"]')`)
      await cdp.evaluate(`window.__TEST_API__.setTheme('dark')`)
      await new Promise(r => setTimeout(r, 80))

      await openMoreMenuForItem('assistant-6', '更多操作 (助手)')
      await cdp.saveScreenshot('03-assistant-more-menu-dark.png')

      await cdp.evaluate(`document.querySelector('[data-menu-action="view-in-trace"]').click()`)
      await cdp.waitFor(
        `!!document.querySelector('[data-trace-open="true"] [data-wf-id="turn-6:assistant-6"][data-selected="true"]')`,
      )
      await new Promise(r => setTimeout(r, 120))
      const turn6DarkState = await cdp.evaluate(`({
        theme: document.querySelector('.cx-conversations')?.getAttribute('data-cordisx-app-theme'),
        selectedId: document.querySelector('.cx-wf-row[data-selected="true"]')?.getAttribute('data-wf-id'),
        inspectorTurnId: document.querySelector('[data-wf-inspector="true"]')?.getAttribute('data-wf-inspector-turn-id'),
        resetBadge: document.querySelector('[data-wf-reset-range="true"]')?.textContent?.trim(),
      })`)
      assert.equal(turn6DarkState.theme, 'dark')
      assert.equal(turn6DarkState.selectedId, 'turn-6:assistant-6')
      assert.equal(turn6DarkState.inspectorTurnId, 'turn-6')
      assert.match(turn6DarkState.resetBadge ?? '', /#6/u)
      await cdp.saveScreenshot('04-trace-turn6-selected-dark.png')

      assert.equal(cdp.exceptions.length, 0, `Unexpected page exceptions: ${JSON.stringify(cdp.exceptions)}`)
    } finally {
      if (cdp) await cdp.close()
      if (server) await new Promise(resolve => server.close(resolve))
      await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }).catch(() => {})
    }
  },
)
