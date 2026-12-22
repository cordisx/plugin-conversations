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
export const Icon = ({ name, className, ...rest }) => {
  if (name === 'host:review') {
    return (
      <svg className={className} viewBox='0 0 16 16' fill='none' {...rest}>
        <path d='M3.5 8.5L6.5 11.5L12.5 4.5' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round' />
      </svg>
    )
  }
  if (name === 'host:bolt') {
    return (
      <svg className={className} viewBox='0 0 16 16' fill='none' {...rest}>
        <path d='M8.8 1.5L3.8 8.8H8L7.2 14.5L12.2 7.2H8L8.8 1.5Z' stroke='currentColor' strokeWidth='1.4' strokeLinejoin='round' />
      </svg>
    )
  }
  if (name === 'host:new') {
    return (
      <svg className={className} viewBox='0 0 16 16' fill='none' {...rest}>
        <path d='M8 3.2V12.8M3.2 8H12.8' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round' />
      </svg>
    )
  }
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' {...rest}>
      <circle cx='8' cy='8' r='5' stroke='currentColor' strokeWidth='1.4' />
    </svg>
  )
}
export const SearchField = ({ className, value, onChange, clearable, clearLabel, ...rest }) => (
  <span className={['cxh-search-field', className].filter(Boolean).join(' ')}>
    <svg className='cxh-search-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='7' cy='7' r='4.5' stroke='currentColor' strokeWidth='1.5' />
      <path d='M10.5 10.5L13.5 13.5' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
    </svg>
    <input
      {...rest}
      type='text'
      role='searchbox'
      value={value}
      onChange={e => onChange(e.currentTarget.value)}
    />
    {clearable && value ? (
      <button type='button' className='cxh-search-clear' aria-label={clearLabel ?? 'Clear'} onClick={() => onChange('')}>×</button>
    ) : null}
  </span>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/model-picker-actions.css')}
import { ChatToolbar } from ${p('src/chat-toolbar.tsx')}
import { ChatComposerPrimaryAction } from ${p('src/chat-composer-controls.tsx')}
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
    features: [
      'configure-idle-model/v1',
      'creation-settings/v1',
      'fast-mode/v1',
      'reasoning-effort/low',
      'reasoning-effort/medium',
      'reasoning-effort/high',
      'reasoning-effort/xhigh',
    ],
  },
  {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', modelId: 'gpt-5.4-mini' },
    hostId: 'codex-local',
    label: 'GPT-5.4 Mini',
    features: ['configure-idle-model/v1', 'creation-settings/v1', 'reasoning-effort/low', 'reasoning-effort/medium'],
  },
  {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', modelId: 'gpt-5.3-codex' },
    hostId: 'codex-local',
    label: 'GPT-5.3 Codex',
    features: [
      'configure-idle-model/v1',
      'creation-settings/v1',
      'reasoning-effort/low',
      'reasoning-effort/medium',
      'reasoning-effort/high',
    ],
  },
  {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', modelId: 'o3-pro' },
    hostId: 'codex-local',
    label: 'o3-pro',
    features: ['configure-idle-model/v1', 'creation-settings/v1', 'reasoning-effort/medium', 'reasoning-effort/high'],
  },
]

const CHAT = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', remoteSessionId: 'demo-session' },
  hostId: 'codex-local',
  model: { providerId: 'openai', modelId: 'gpt-5.4' },
  cwd: '/workspace/cordisx',
  state: 'active',
  reasoningEffort: 'medium',
  turns: [{ id: 't1', state: 'in-progress', items: [{ id: 'u1', kind: 'user-message', text: '正在运行中的轮次…' }] }],
}

const BOOK = { data: { draft: { text: '', note: '' }, queue: [], receipt: null, order: ['source', 'sender', 'chat'] } }

function Harness() {
  const [theme, setTheme] = useState('dark')
  const [models, setModels] = useState(MODELS)
  const [selection, setSelection] = useState({
    providerId: 'openai',
    modelId: 'gpt-5.4',
    hostId: 'codex-local',
    effort: 'medium',
  })
  const [selectionChanges, setSelectionChanges] = useState([])
  window.__SET_THEME__ = next => setTheme(next)
  window.__SET_SCENARIO__ = ({ nextModels, nextSelection }) => {
    setModels(nextModels)
    setSelection(nextSelection)
  }
  window.__GET_STATE__ = () => ({ selection, selectionChanges })

  return (
    <div className='harness-shell cx-conversations' data-cordisx-app-theme={theme}>
      <div className='harness-stage'>
        <div className='harness-running-pill'>
          <span className='harness-live-dot' aria-hidden='true' />
          <span>当前轮次运行中 · 调整推理强度将在下次发送生效</span>
        </div>
        <div className='cx-composer-stack'>
          <div className='cx-composer-box'>
            <textarea
              className='cx-composer-textarea'
              aria-label={t('message')}
              placeholder={t('message.placeholder')}
              value='继续优化模型选择器和推理强度体验'
              readOnly
            />
            <ChatToolbar
              t={t}
              models={models}
              chat={CHAT}
              book={BOOK}
              selection={selection}
              appliedEffort='medium'
              fastMode={false}
              onToggleFastMode={() => {}}
              onSelectionChange={(next, effortEdited) => {
                setSelection(next)
                setSelectionChanges(prev => [...prev, { next, effortEdited }])
              }}
              canControl={true}
              running={true}
              busy={false}
              showNote={false}
              onToggleNote={() => {}}
              read={async () => CHAT}
              work={async run => { await run() }}
            >
              <ChatComposerPrimaryAction
                t={t}
                running={true}
                hasDraftContent={false}
                canSteer={true}
                canControlTurn={true}
                canSubmitTurn={true}
                busy={false}
                submitDisabled={true}
                steerDisabled={true}
                onSend={() => {}}
                onSteer={() => {}}
                onQueue={() => {}}
                onStop={() => {}}
              />
            </ChatToolbar>
          </div>
        </div>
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
html,body{margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",system-ui,sans-serif}
.harness-shell[data-cordisx-app-theme="dark"]{
  --cx-surface:#16191f;--cx-surface-raised:#1f242d;--cx-hover:rgba(255,255,255,.08);
  --cx-text:#edf0f4;--cx-muted:#98a2b3;--cx-border:rgba(255,255,255,.12);
  --cx-primary:#5aa9e5;--cx-focus:#699ef5;--cx-shadow:rgba(0,0,0,.48);
  background:#111419;color:var(--cx-text);color-scheme:dark;
}
.harness-shell[data-cordisx-app-theme="light"]{
  --cx-surface:#ffffff;--cx-surface-raised:#f7f8fa;--cx-hover:rgba(15,23,42,.06);
  --cx-text:#1b1f24;--cx-muted:#57606a;--cx-border:rgba(15,23,42,.13);
  --cx-primary:#2667d4;--cx-focus:#2667d4;--cx-shadow:rgba(15,23,42,.16);
  background:#f1f4f8;color:var(--cx-text);color-scheme:light;
}
.harness-shell{min-height:100vh;padding:28px;display:flex;align-items:flex-end;justify-content:center}
.harness-stage{width:540px;display:flex;flex-direction:column;gap:14px;padding-top:340px}
.harness-running-pill{
  display:inline-flex;align-items:center;gap:8px;align-self:flex-start;
  padding:5px 10px;border-radius:999px;border:1px solid var(--cx-border);
  background:var(--cx-surface-raised);color:var(--cx-muted);font-size:12px;
}
.harness-live-dot{width:7px;height:7px;border-radius:50%;background:var(--cx-primary)}
.cxh-search-field{
  display:grid;grid-template-columns:16px minmax(0,1fr) auto;align-items:center;gap:6px;
  height:30px;padding:0 8px;border:1px solid var(--cx-border);border-radius:8px;
  background:color-mix(in srgb,var(--cx-surface) 75%,transparent);color:var(--cx-text);
}
.cxh-search-svg{width:14px;height:14px;color:var(--cx-muted)}
.cxh-search-field input{
  width:100%;min-width:0;border:0;outline:none;background:transparent;color:inherit;font:inherit;font-size:12.5px;
}
.cxh-search-field input::placeholder{color:var(--cx-muted)}
.cxh-search-clear{
  border:0;background:transparent;color:var(--cx-muted);cursor:pointer;font-size:14px;line-height:1;padding:0 2px;
}
button[data-variant="primary"]{
  border:0;background:var(--cx-primary);color:#fff;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;
}
button[data-variant="ghost"]{
  border:0;background:transparent;color:var(--cx-muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;
}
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
      '--force-device-scale-factor=2',
      '--window-size=640,560',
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
    width: 640,
    height: 560,
    deviceScaleFactor: 2,
    mobile: false,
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

  const screenshot = async filePath => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(filePath, Buffer.from(data, 'base64'))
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

  return { evalJson, screenshot, close, exceptions }
}

const chromeBin = findChromeBinary()

test(
  'Headless Chrome: model popover defaults collapsed with enabled running-turn effort slider and expands cleanly on click',
  { skip: !chromeBin },
  async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), 'cx-composer-model-effort-'))
    const userDataDir = path.join(workDir, 'chrome-profile')
    let server
    let cdp
    try {
      const distDir = await buildChromeHarness(workDir)
      const started = await startStaticServer(distDir)
      server = started.server
      cdp = await launchChromeCdp(chromeBin, userDataDir, started.url)

      await cdp.evalJson(`new Promise(resolve => {
        const check = () => document.querySelector('button.cx-model-trigger:not(.cx-trigger-icon-only)') ? resolve(true) : setTimeout(check, 20)
        check()
      })`)

      // 1. Open the model+effort popover while a turn is actively running.
      const collapsedState = await cdp.evalJson(`(async () => {
        const trigger = document.querySelector('button.cx-model-trigger:not(.cx-trigger-icon-only)')
        trigger.click()
        await new Promise(r => setTimeout(r, 80))
        const dialog = document.querySelector('[role="dialog"][aria-label="提供方和模型"]')
        const disclosure = dialog?.querySelector('[data-model-disclosure="true"]')
        const slider = dialog?.querySelector('input[type="range"]')
        const options = dialog?.querySelectorAll('[role="menuitemradio"]') ?? []
        const bodyText = dialog?.textContent ?? ''
        return {
          hasDialog: Boolean(dialog),
          expanded: disclosure?.getAttribute('aria-expanded'),
          disclosureLabel: disclosure?.querySelector('.cx-model-disclosure-label')?.textContent,
          hasLeadingIcon: Boolean(disclosure?.querySelector('.cx-model-disclosure-leading svg')),
          optionCount: options.length,
          sliderDisabled: slider?.disabled,
          hasBusyCopy: bodyText.includes('运行中暂不可调整推理强度'),
          hasHeader: Boolean(dialog?.querySelector('.cx-model-effort-header')),
          effortCurrent: slider?.getAttribute('aria-valuetext'),
          controlsTitle: dialog?.querySelector('.cx-model-effort-controls')?.getAttribute('title'),
        }
      })()`)

      assert.equal(collapsedState.hasDialog, true)
      assert.equal(collapsedState.expanded, 'false', 'model list must be collapsed by default when popover opens')
      assert.equal(collapsedState.disclosureLabel, 'GPT-5.4')
      assert.equal(collapsedState.hasLeadingIcon, true)
      assert.equal(collapsedState.optionCount, 0, 'model options must stay collapsed until user clicks disclosure')
      assert.equal(collapsedState.sliderDisabled, false, 'reasoning effort slider must stay enabled while running')
      assert.equal(collapsedState.hasBusyCopy, false, 'busy blocking message must not appear')
      assert.equal(collapsedState.hasHeader, false, 'effort header row must be removed')
      assert.equal(collapsedState.effortCurrent, '中')
      assert.equal(collapsedState.controlsTitle, '推理强度: 中')

      const shotDir = process.env.SCREENSHOT_OUT_DIR
      if (shotDir) {
        await mkdir(shotDir, { recursive: true })
        await cdp.screenshot(path.join(shotDir, 'composer-effort-collapsed-dark.png'))
        await cdp.evalJson(`window.__SET_THEME__('light'); new Promise(r => setTimeout(r, 60))`)
        await cdp.screenshot(path.join(shotDir, 'composer-effort-collapsed-light.png'))
        await cdp.evalJson(`window.__SET_THEME__('dark'); new Promise(r => setTimeout(r, 60))`)
      }

      // 2. Adjust reasoning effort slider from medium -> high while running (index 2 = 'high', stops: low/medium/high/xhigh).
      const afterEffort = await cdp.evalJson(`(async () => {
        const slider = document.querySelector('[role="dialog"][aria-label="提供方和模型"] input[type="range"]')
        const minBefore = slider.min
        const maxBefore = slider.max
        const valueBefore = slider.value
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(slider, '2')
        slider.dispatchEvent(new Event('input', { bubbles: true }))
        slider.dispatchEvent(new Event('change', { bubbles: true }))
        await new Promise(r => setTimeout(r, 60))
        return {
          minBefore,
          maxBefore,
          valueBefore,
          triggerText: document.querySelector('button.cx-model-trigger:not(.cx-trigger-icon-only) .cx-model-trigger-label')?.textContent,
          effortCurrent: document.querySelector('[role="dialog"][aria-label="提供方和模型"] input[type="range"]')?.getAttribute('aria-valuetext'),
          controlsTitle: document.querySelector('.cx-model-effort-controls')?.getAttribute('title'),
          state: window.__GET_STATE__(),
        }
      })()`)

      assert.equal(afterEffort.minBefore, '0')
      assert.equal(
        afterEffort.maxBefore,
        '3',
        'slider must have 4 real stops (low/medium/high/xhigh) with no blank stop',
      )
      assert.equal(afterEffort.valueBefore, '1', 'medium must sit at index 1')
      assert.equal(afterEffort.triggerText, 'GPT-5.4 · 高')
      assert.equal(afterEffort.effortCurrent, '高')
      assert.equal(afterEffort.controlsTitle, '推理强度: 高')
      assert.equal(afterEffort.state.selection.effort, 'high')
      assert.equal(afterEffort.state.selectionChanges.at(-1)?.effortEdited, true)

      // 3. Click the collapsed disclosure header to expand the searchable model list.
      const expandedState = await cdp.evalJson(`(async () => {
        const disclosure = document.querySelector('[data-model-disclosure="true"]')
        disclosure.click()
        await new Promise(r => setTimeout(r, 100))
        const dialog = document.querySelector('[role="dialog"][aria-label="提供方和模型"]')
        const searchInput = dialog?.querySelector('.cx-model-search input')
        const options = [...(dialog?.querySelectorAll('[role="menuitemradio"]') ?? [])].map(el => el.querySelector('.cx-model-option-name')?.textContent)
        return {
          expanded: disclosure.getAttribute('aria-expanded'),
          searchFocused: document.activeElement === searchInput,
          options,
        }
      })()`)

      assert.equal(expandedState.expanded, 'true')
      assert.equal(expandedState.searchFocused, true, 'expanding model list must focus the search input')
      assert.deepEqual(expandedState.options, ['GPT-5.4', 'GPT-5.4 Mini', 'GPT-5.3 Codex', 'o3-pro'])

      if (shotDir) {
        await cdp.screenshot(path.join(shotDir, 'composer-effort-expanded-dark.png'))
        await cdp.evalJson(`window.__SET_THEME__('light'); new Promise(r => setTimeout(r, 60))`)
        await cdp.screenshot(path.join(shotDir, 'composer-effort-expanded-light.png'))
        await cdp.evalJson(`window.__SET_THEME__('dark'); new Promise(r => setTimeout(r, 60))`)
      }

      // 4. Filter via search input, select a model, and verify it collapses cleanly back to the updated header.
      const afterSelect = await cdp.evalJson(`(async () => {
        const input = document.querySelector('.cx-model-search input')
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(input, '5.3')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise(r => setTimeout(r, 50))
        const filtered = [...document.querySelectorAll('[role="menuitemradio"]')].map(el => el.querySelector('.cx-model-option-name')?.textContent)
        document.querySelector('[role="menuitemradio"]').click()
        await new Promise(r => setTimeout(r, 80))
        const disclosure = document.querySelector('[data-model-disclosure="true"]')
        return {
          filtered,
          expandedAfterSelect: disclosure?.getAttribute('aria-expanded'),
          disclosureLabelAfterSelect: disclosure?.querySelector('.cx-model-disclosure-label')?.textContent,
          optionCountAfterSelect: document.querySelectorAll('[role="menuitemradio"]').length,
          selectedModelId: window.__GET_STATE__().selection.modelId,
        }
      })()`)

      assert.deepEqual(afterSelect.filtered, ['GPT-5.3 Codex'])
      assert.equal(afterSelect.expandedAfterSelect, 'false', 'selecting a model must collapse list back to header')
      assert.equal(afterSelect.disclosureLabelAfterSelect, 'GPT-5.3 Codex')
      assert.equal(afterSelect.optionCountAfterSelect, 0)
      assert.equal(afterSelect.selectedModelId, 'gpt-5.3-codex')

      // 5. Re-expand, close popover, and reopen -> must default collapsed again.
      const reopenState = await cdp.evalJson(`(async () => {
        document.querySelector('[data-model-disclosure="true"]').click()
        await new Promise(r => setTimeout(r, 50))
        const trigger = document.querySelector('button.cx-model-trigger:not(.cx-trigger-icon-only)')
        trigger.click()
        await new Promise(r => setTimeout(r, 50))
        trigger.click()
        await new Promise(r => setTimeout(r, 80))
        const disclosure = document.querySelector('[data-model-disclosure="true"]')
        return {
          expandedOnReopen: disclosure?.getAttribute('aria-expanded'),
          optionCountOnReopen: document.querySelectorAll('[role="menuitemradio"]').length,
        }
      })()`)

      assert.equal(reopenState.expandedOnReopen, 'false', 'reopening popover must always reset to collapsed')
      assert.equal(reopenState.optionCountOnReopen, 0)

      // 6. Switch to FakeModel fm-* multi-account models in continuation mode at provider-default effort.
      const fmState = await cdp.evalJson(`(async () => {
        const trigger = document.querySelector('button.cx-model-trigger:not(.cx-trigger-icon-only)')
        trigger.click()
        await new Promise(r => setTimeout(r, 40))
        const fmModels = [
          {
            contract: 'cordisx.platform-model/v1',
            schemaVersion: 1,
            ref: {
              providerId: 'fm-aiden',
              modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
            },
            hostId: 'h-fm',
            label: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
            features: ['creation-settings/v1', 'reasoning-effort/low', 'reasoning-effort/medium', 'reasoning-effort/high'],
          },
          {
            contract: 'cordisx.platform-model/v1',
            schemaVersion: 1,
            ref: {
              providerId: 'fm-aiden',
              modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-local-fakemodel-admin/gpt-6.1-terra',
            },
            hostId: 'h-fm',
            label: 'fm-1dfff787aee618c2e446c911/aiden/aiden-local-fakemodel-admin/gpt-6.1-terra',
            features: ['creation-settings/v1', 'reasoning-effort/low', 'reasoning-effort/medium', 'reasoning-effort/high'],
          },
          {
            contract: 'cordisx.platform-model/v1',
            schemaVersion: 1,
            ref: {
              providerId: 'fm-aiden',
              modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-sol',
            },
            hostId: 'h-fm',
            label: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-sol',
            features: [
              'creation-settings/v1',
              'reasoning-effort/low',
              'reasoning-effort/medium',
              'reasoning-effort/high',
              'default-reasoning-effort/low',
            ],
          },
        ]
        window.__SET_SCENARIO__({
          nextModels: fmModels,
          nextSelection: {
            providerId: 'fm-aiden',
            modelId: fmModels[0].ref.modelId,
            hostId: 'h-fm',
          },
        })
        await new Promise(r => setTimeout(r, 60))
        document.querySelector('button.cx-model-trigger:not(.cx-trigger-icon-only)').click()
        await new Promise(r => setTimeout(r, 80))
        const dialog = document.querySelector('[role="dialog"][aria-label="提供方和模型"]')
        const disclosure = dialog?.querySelector('[data-model-disclosure="true"]')
        const slider = dialog?.querySelector('input[type="range"]')
        const collapsedText = dialog?.textContent ?? ''
        const triggerLabel = document.querySelector('button.cx-model-trigger:not(.cx-trigger-icon-only) .cx-model-trigger-label')?.textContent
        const disclosureLabel = disclosure?.querySelector('.cx-model-disclosure-label')?.textContent
        const disclosureMeta = disclosure?.querySelector('.cx-model-disclosure-meta')?.textContent
        const effortCurrent = slider?.getAttribute('aria-valuetext') ?? null
        const sliderValue = slider?.value ?? null
        const sliderMax = slider?.max ?? null
        const selectionEffortUnset = window.__GET_STATE__().selection.effort ?? null

        disclosure.click()
        await new Promise(r => setTimeout(r, 80))
        const options = [...dialog.querySelectorAll('[role="menuitemradio"]')].map(el => ({
          name: el.querySelector('.cx-model-option-name')?.textContent,
          account: el.querySelector('.cx-model-option-account')?.textContent ?? null,
          title: el.getAttribute('title'),
        }))

        // Select gpt-6.1-sol which advertises default-reasoning-effort/low.
        dialog.querySelectorAll('[role="menuitemradio"]')[2].click()
        await new Promise(r => setTimeout(r, 80))
        const solSlider = dialog?.querySelector('input[type="range"]')
        const solEffortCurrent = solSlider?.getAttribute('aria-valuetext') ?? null
        const solSliderValue = solSlider?.value ?? null
        const solSelectionEffort = window.__GET_STATE__().selection.effort ?? null

        return {
          triggerLabel,
          disclosureLabel,
          disclosureMeta,
          effortCurrent,
          sliderValue,
          sliderMax,
          selectionEffortUnset,
          solEffortCurrent,
          solSliderValue,
          solSelectionEffort,
          hasProviderDefaultText: collapsedText.includes('提供方默认设置'),
          hasContinuationHintText: collapsedText.includes('将在下次发送创建接续会话时应用'),
          options,
        }
      })()`)

      assert.equal(fmState.triggerLabel, 'gpt-6.1-terra (fengzili-4188)')
      assert.equal(fmState.disclosureLabel, 'gpt-6.1-terra')
      assert.equal(fmState.disclosureMeta, 'fengzili-4188')
      assert.equal(
        fmState.effortCurrent,
        '中',
        'unset effort with no default feature must display fallback medium label',
      )
      assert.equal(fmState.sliderValue, '1', 'slider thumb must align with fallback medium stop (index 1)')
      assert.equal(fmState.sliderMax, '2', '3 advertised levels must yield 3 stops (0..2) with no blank stop')
      assert.equal(
        fmState.selectionEffortUnset,
        null,
        'displaying effective default must not fabricate selection.effort',
      )
      assert.equal(fmState.solEffortCurrent, '低', 'default-reasoning-effort/low must display 低 in header')
      assert.equal(fmState.solSliderValue, '0', 'default-reasoning-effort/low must place slider thumb at index 0 (low)')
      assert.equal(fmState.solSelectionEffort, null, 'switching to gpt-6.1-sol must keep selection.effort unset')
      assert.equal(fmState.hasProviderDefaultText, false, '提供方默认设置 must not appear in popover')
      assert.equal(fmState.hasContinuationHintText, false, '将在下次发送创建接续会话时应用 must not appear in popover')
      assert.deepEqual(
        fmState.options.map(({ name, account }) => ({ name, account })),
        [
          { name: 'gpt-6.1-terra', account: 'fengzili-4188' },
          { name: 'gpt-6.1-terra', account: 'local:admin' },
          { name: 'gpt-6.1-sol', account: 'fengzili-4188' },
        ],
      )
      assert.ok(
        fmState.options[0].title.includes('fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra'),
      )

      if (shotDir) {
        await cdp.screenshot(path.join(shotDir, 'fm-model-picker-dark.png'))
        await cdp.evalJson(`window.__SET_THEME__('light'); new Promise(r => setTimeout(r, 60))`)
        await cdp.screenshot(path.join(shotDir, 'fm-model-picker-light.png'))
        await cdp.evalJson(`window.__SET_THEME__('dark'); new Promise(r => setTimeout(r, 60))`)
      }

      assert.deepEqual(cdp.exceptions, [])
    } finally {
      if (cdp) await cdp.close()
      if (server) await new Promise(resolve => server.close(() => resolve()))
      await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  },
)
