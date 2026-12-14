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
const ICON_BODY = {
  search: (<><circle cx='7' cy='7' r='4.5' stroke='currentColor' strokeWidth='1.5' /><path d='M10.5 10.5L13.5 13.5' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' /></>),
  'host:close': (<path d='M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />),
  'host:review': (<path d='M3.5 8.5L6.5 11.5L12.5 4.5' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round' />),
  'host:new': (<path d='M8 3.2V12.8M3.2 8H12.8' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round' />),
}
export const Icon = ({ name, className, ...rest }) => (
  <svg className={className} data-host-icon-key={name === 'host:review' ? 'control.check' : undefined} viewBox='0 0 16 16' fill='none' {...rest}>
    {ICON_BODY[name] ?? <circle cx='8' cy='8' r='5' stroke='currentColor' strokeWidth='1.4' />}
  </svg>
)
export const BrandIcon = ({ kind, id, className = 'cx-brand-icon', size = 16 }) => {
  const key = String(id ?? '').toLowerCase()
  const body = kind === 'provider'
    ? key.includes('aiden')
      ? (<><rect x='2' y='2.5' width='12' height='11' rx='3' stroke='#5aa9e5' strokeWidth='1.4' /><circle cx='6' cy='8' r='1.2' fill='#5aa9e5' /><circle cx='10' cy='8' r='1.2' fill='#5aa9e5' /></>)
      : key.includes('traex')
      ? (<><path d='M3 4H13M8 4V12.5' stroke='#34c78a' strokeWidth='1.7' strokeLinecap='round' /><circle cx='12' cy='11.5' r='1.5' fill='#34c78a' /></>)
      : (<><path d='M8 1.8L10 6L14.2 8L10 10L8 14.2L6 10L1.8 8L6 6L8 1.8Z' stroke='#a87ffb' strokeWidth='1.35' strokeLinejoin='round' /><circle cx='8' cy='8' r='1.4' fill='#a87ffb' /></>)
    : key.includes('gpt')
    ? (<><circle cx='8' cy='8' r='5.4' stroke='currentColor' strokeWidth='1.35' /><path d='M8 4.2V11.8M4.7 6.1L11.3 9.9M11.3 6.1L4.7 9.9' stroke='currentColor' strokeWidth='1.15' strokeLinecap='round' /></>)
    : key.includes('gemini')
    ? (<path d='M8 2.2C8.7 5.4 10.6 7.3 13.8 8C10.6 8.7 8.7 10.6 8 13.8C7.3 10.6 5.4 8.7 2.2 8C5.4 7.3 7.3 5.4 8 2.2Z' stroke='currentColor' strokeWidth='1.3' strokeLinejoin='round' />)
    : (<rect x='3' y='3' width='10' height='10' rx='2.5' stroke='currentColor' strokeWidth='1.35' />)
  return <svg className={className} width={size} height={size} data-brand-kind={kind} data-brand-id={id ?? ''} aria-hidden='true' viewBox='0 0 16 16' fill='none'>{body}</svg>
}
`,
    'utf8',
  )

  const harnessSource = `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/model-picker-actions.css')}
import { ChatToolbar } from ${p('src/chat-toolbar.tsx')}
import { ChatComposerPrimaryAction } from ${p('src/chat-composer-controls.tsx')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const AIDEN_PREFIX = 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/'
const TRAEX_PREFIX = 'fm-1dfff787aee618c2e446c911/traex/traex-fengzili-4188/'

const makeFmModel = (providerId, prefix, leaf, extra = {}) => ({
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId, modelId: prefix + leaf },
  hostId: extra.hostId ?? 'codex-local',
  label: prefix + leaf,
  features: [
    'configure-idle-model/v1',
    'creation-settings/v1',
    'reasoning-effort/low',
    'reasoning-effort/medium',
    'reasoning-effort/high',
    ...(extra.features ?? []),
  ],
})

const AIDEN_MODELS = [
  makeFmModel('fm-aiden', AIDEN_PREFIX, 'gpt-6.1-terra'),
  makeFmModel('fm-aiden', AIDEN_PREFIX, 'gpt-6.1-sol', { features: ['model-pinned/v1'] }),
  makeFmModel('fm-aiden', AIDEN_PREFIX, 'gemini-4-neon'),
  makeFmModel('fm-aiden', AIDEN_PREFIX, 'deepseek-v4-pro'),
  makeFmModel('fm-aiden', AIDEN_PREFIX, 'claude-sonnet-4-6'),
  makeFmModel('fm-aiden', AIDEN_PREFIX, 'claude-opus-4-6'),
  makeFmModel('fm-aiden', AIDEN_PREFIX, 'qwen-3.5-max'),
  makeFmModel('fm-aiden', AIDEN_PREFIX, 'unique-local-v1'),
]

const TRAEX_MODELS = [
  makeFmModel('fm-traex', TRAEX_PREFIX, 'gpt-6.1-sol'),
  makeFmModel('fm-traex', TRAEX_PREFIX, 'gpt-6.1-terra'),
  makeFmModel('fm-traex', TRAEX_PREFIX, 'gemini-4-neon'),
]

const AGY_GEMINI = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'agy-local', modelId: 'gemini-4-neon' },
  hostId: 'agy-local',
  label: 'Gemini 4 Neon',
  features: ['creation-settings/v1', 'reasoning-effort/low', 'reasoning-effort/medium'],
}

const RUNTIME_TARGETS = [
  ...AIDEN_MODELS.map(model => ({
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'fm-aiden',
    serviceLabel: 'Aiden（fakemodel）',
    model,
  })),
  ...TRAEX_MODELS.map(model => ({
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'fm-traex',
    serviceLabel: 'TraeX（fakemodel）',
    model,
  })),
  {
    runtimeId: 'agy',
    runtimeLabel: 'Antigravity',
    serviceId: 'agy-local',
    serviceLabel: 'AGY',
    model: AGY_GEMINI,
  },
]

const ALL_MODELS = [...AIDEN_MODELS, ...TRAEX_MODELS, AGY_GEMINI]

const CHAT = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId: 'fm-aiden', remoteSessionId: 'demo-session' },
  hostId: 'codex-local',
  model: { providerId: 'fm-aiden', modelId: AIDEN_MODELS[0].ref.modelId },
  cwd: '/workspace/cordisx',
  state: 'active',
  reasoningEffort: 'medium',
  turns: [],
}

const BOOK = { data: { draft: { text: '', note: '' }, queue: [], receipt: null, order: ['source', 'sender', 'chat'] } }

function Harness() {
  const [theme, setTheme] = useState('dark')
  const [stageAlign, setStageAlign] = useState('flex-start')
  const [selection, setSelection] = useState({
    providerId: 'fm-aiden',
    modelId: AIDEN_MODELS[0].ref.modelId,
    hostId: 'codex-local',
    effort: 'medium',
  })
  const [selectionChanges, setSelectionChanges] = useState([])

  window.__SET_THEME__ = next => setTheme(next)
  window.__SET_ALIGN__ = next => setStageAlign(next)
  window.__GET_STATE__ = () => ({ selection, selectionChanges })

  return (
    <div
      className='harness-shell cx-conversations'
      data-cordisx-app-theme={theme}
      style={{ justifyContent: stageAlign }}
    >
      <div className='harness-stage'>
        <div className='cx-composer-stack'>
          <div className='cx-composer-box'>
            <textarea
              className='cx-composer-textarea'
              aria-label={t('message')}
              placeholder={t('message.placeholder')}
              value='验证模型选择器底部固定搜索、左轴对齐与服务商切换条'
              readOnly
            />
            <ChatToolbar
              t={t}
              models={ALL_MODELS}
              runtimeTargets={RUNTIME_TARGETS}
              chat={CHAT}
              book={BOOK}
              selection={selection}
              appliedEffort='medium'
              onSelectionChange={(next, effortEdited) => {
                setSelection(next)
                setSelectionChanges(prev => [...prev, { next, effortEdited }])
              }}
              canControl={true}
              running={false}
              busy={false}
              showNote={false}
              onToggleNote={() => {}}
              read={async () => CHAT}
              work={async run => { await run() }}
            >
              <ChatComposerPrimaryAction
                t={t}
                running={false}
                hasDraftContent={false}
                canSteer={false}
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
.harness-shell{min-height:100vh;padding:24px 28px;display:flex;flex-direction:row;align-items:flex-end}
.harness-stage{width:460px;display:flex;flex-direction:column;gap:14px;padding-top:380px}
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
      '--window-size=820,620',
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
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Emulation.setDeviceMetricsOverride', {
    width: 820,
    height: 620,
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

  return { evalJson, screenshot, close, exceptions, send }
}

const chromeBin = findChromeBinary()

test(
  'Headless Chrome: model picker bottom search, exact left-axis alignment, no checkmark, pin/hide submenu, and provider switcher flyout',
  { skip: !chromeBin },
  async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), 'cx-model-picker-ux-'))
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

      // 1. Open model popover, expand list, and verify bottom-pinned search + exact left-axis alignment + no checkmark.
      const geometry = await cdp.evalJson(`(async () => {
        document.querySelector('button.cx-model-trigger:not(.cx-trigger-icon-only)').click()
        await new Promise(r => setTimeout(r, 80))
        document.querySelector('[data-model-disclosure="true"]').click()
        await new Promise(r => setTimeout(r, 100))

        const list = document.querySelector('.cx-searchable-list')
        const searchBox = document.querySelector('.cx-model-search')
        const searchIcon = searchBox.querySelector('.cx-model-search-icon-wrap')
        const searchInput = searchBox.querySelector('.cx-model-search-input')
        const rows = [...document.querySelectorAll('.cx-model-option-row')]
        const firstOption = rows[0].querySelector('.cx-model-option')
        const firstOptionIcon = firstOption.querySelector('.cx-brand-icon')
        const firstOptionLabel = firstOption.querySelector('.cx-model-option-name')
        const selectedOption = document.querySelector('.cx-model-option[aria-checked="true"]')

        const listRect = list.getBoundingClientRect()
        const searchRectBefore = searchBox.getBoundingClientRect()
        const firstIconRect = firstOptionIcon.getBoundingClientRect()
        const firstLabelRect = firstOptionLabel.getBoundingClientRect()
        const searchIconRect = searchIcon.getBoundingClientRect()
        const searchInputRect = searchInput.getBoundingClientRect()
        const inputStyle = getComputedStyle(searchInput)
        const firstTopBefore = firstOption.getBoundingClientRect().top

        // Scroll the list all the way to the bottom and verify search box stays pinned!
        const scrollable = list.scrollHeight > list.clientHeight
        list.scrollTop = list.scrollHeight
        await new Promise(r => setTimeout(r, 40))
        const searchRectAfter = searchBox.getBoundingClientRect()
        const firstTopAfter = firstOption.getBoundingClientRect().top
        const scrollTopAfter = list.scrollTop
        list.scrollTop = 0
        await new Promise(r => setTimeout(r, 40))

        return {
          names: rows.map(row => row.querySelector('.cx-model-option-name')?.textContent),
          scrollable,
          scrollTopAfter,
          listBottom: listRect.bottom,
          searchTopBefore: searchRectBefore.top,
          searchTopAfter: searchRectAfter.top,
          firstTopBefore,
          firstTopAfter,
          firstIconLeft: firstIconRect.left,
          searchIconLeft: searchIconRect.left,
          firstLabelLeft: firstLabelRect.left,
          searchInputLeft: searchInputRect.left,
          searchInputPaddingLeft: inputStyle.paddingLeft,
          searchInputBorderLeft: inputStyle.borderLeftWidth,
          selectedCheckEl: Boolean(selectedOption?.querySelector('.cx-option-check, .cx-model-option-check, [data-host-icon-key="control.check"]')),
          selectedSvgCount: selectedOption?.querySelectorAll('svg').length ?? 0,
          expandByModel: Object.fromEntries(rows.map(row => {
            const btn = row.querySelector('.cx-model-action-expand')
            const svg = btn?.querySelector('svg')
            const style = btn ? getComputedStyle(btn) : null
            return [
              row.querySelector('.cx-model-option-name')?.textContent,
              btn
                ? {
                  present: true,
                  selectedRow: row.getAttribute('data-selected') === 'true',
                  ariaLabel: btn.getAttribute('aria-label'),
                  providerId: btn.getAttribute('data-provider-id'),
                  brandKind: svg?.getAttribute('data-brand-kind'),
                  brandId: svg?.getAttribute('data-brand-id'),
                  hasChevronPath: Boolean(btn.querySelector('path[d="M6 4L10 8L6 12"]')),
                  display: style?.display,
                  opacity: Number(style?.opacity ?? 0),
                }
                : { present: false, selectedRow: row.getAttribute('data-selected') === 'true' },
            ]
          })),
        }
      })()`)

      // Host model-pinned/v1 sorted gpt-6.1-sol to index 0!
      assert.equal(geometry.names[0], 'gpt-6.1-sol', 'Host model-pinned/v1 model must sort to top')
      assert.equal(geometry.scrollable, true, 'model list must be scrollable to test pinned bottom search')
      assert.ok(geometry.scrollTopAfter > 0, 'scrolling list must advance scrollTop')
      assert.ok(
        geometry.searchTopBefore >= geometry.listBottom - 1,
        `search box (${geometry.searchTopBefore}) must sit strictly below scrollable list (${geometry.listBottom})`,
      )
      assert.ok(
        Math.abs(geometry.searchTopAfter - geometry.searchTopBefore) <= 0.5,
        `search box must stay fixed while list scrolls (before=${geometry.searchTopBefore}, after=${geometry.searchTopAfter})`,
      )
      assert.ok(geometry.firstTopAfter < geometry.firstTopBefore, 'scrolling list must move option rows upward')

      // Exact left-axis alignment (<= 1px tolerance for both icon and label text)!
      assert.ok(
        Math.abs(geometry.searchIconLeft - geometry.firstIconLeft) <= 1,
        `search icon left (${geometry.searchIconLeft}) must align with option icon left (${geometry.firstIconLeft})`,
      )
      assert.equal(geometry.searchInputPaddingLeft, '0px')
      assert.equal(geometry.searchInputBorderLeft, '0px')
      assert.ok(
        Math.abs(geometry.searchInputLeft - geometry.firstLabelLeft) <= 1,
        `search input text left (${geometry.searchInputLeft}) must align with option label left (${geometry.firstLabelLeft})`,
      )

      // Selected row has NO checkmark SVG on the right!
      assert.equal(geometry.selectedCheckEl, false, 'selected row must have NO checkmark element on the right')
      assert.equal(geometry.selectedSvgCount, 1, 'selected option button must contain only its leading icon SVG')

      // Provider icon switcher appears visibly on BOTH selected (gpt-6.1-terra) AND unselected (gpt-6.1-sol, gemini-4-neon) multi-provider rows with NO > chevron!
      for (
        const [modelName, expectSelected] of [
          ['gpt-6.1-terra', true],
          ['gpt-6.1-sol', false],
          ['gemini-4-neon', false],
        ]
      ) {
        const entry = geometry.expandByModel[modelName]
        assert.equal(entry.present, true, `${modelName} must show provider icon switcher`)
        assert.equal(entry.selectedRow, expectSelected, `${modelName} selected state mismatch`)
        assert.equal(entry.ariaLabel, '切换同名模型服务商')
        assert.equal(entry.providerId, 'fm-aiden')
        assert.equal(entry.brandKind, 'provider', `${modelName} trigger must render ProviderGlyph`)
        assert.equal(entry.brandId, 'fm-aiden')
        assert.equal(entry.hasChevronPath, false, `${modelName} trigger must NOT render > expand chevron`)
        assert.notEqual(entry.display, 'none', `${modelName} trigger must be visible without hover`)
        assert.ok(entry.opacity >= 0.8, `${modelName} provider icon must be clearly visible (opacity=${entry.opacity})`)
      }
      assert.equal(geometry.expandByModel['unique-local-v1'].present, false)

      // 2. Pin unique-local-v1 -> immediately sorts to top (index 0) and persists!
      const afterPin = await cdp.evalJson(`(async () => {
        const rows = [...document.querySelectorAll('.cx-model-option-row')]
        const uniqueRow = rows.find(r => r.querySelector('.cx-model-option-name')?.textContent === 'unique-local-v1')
        uniqueRow.querySelector('.cx-model-action-pin').click()
        await new Promise(r => setTimeout(r, 60))
        const updatedRows = [...document.querySelectorAll('.cx-model-option-row')]
        return {
          topName: updatedRows[0].querySelector('.cx-model-option-name')?.textContent,
          pinnedAttr: updatedRows[0].getAttribute('data-pinned'),
          storedPrefs: localStorage.getItem('cordisx.conversations.model-preferences.v1'),
        }
      })()`)
      assert.equal(afterPin.topName, 'unique-local-v1')
      assert.equal(afterPin.pinnedAttr, 'true')
      assert.ok(afterPin.storedPrefs?.includes('unique-local-v1'))

      // 3. Hide deepseek-v4-pro -> disappears from main list and appears in bottom secondary submenu entry!
      const hiddenFlow = await cdp.evalJson(`(async () => {
        const rows = [...document.querySelectorAll('.cx-model-option-row')]
        const targetRow = rows.find(r => r.querySelector('.cx-model-option-name')?.textContent === 'deepseek-v4-pro')
        targetRow.querySelector('.cx-model-action-hide').click()
        await new Promise(r => setTimeout(r, 80))

        const remainingNames = [...document.querySelectorAll('.cx-model-option-row')].map(
          r => r.querySelector('.cx-model-option-name')?.textContent,
        )
        const hiddenEntry = document.querySelector('[data-hidden-entry="true"]')
        const searchBox = document.querySelector('.cx-model-search')
        const firstRow = document.querySelector('.cx-model-option-row')
        const firstIconLeft = firstRow.querySelector('.cx-brand-icon').getBoundingClientRect().left
        const firstLabelLeft = firstRow.querySelector('.cx-model-option-name').getBoundingClientRect().left
        const hiddenIconLeft = hiddenEntry.querySelector('.cx-model-hidden-entry-icon').getBoundingClientRect().left
        const hiddenLabelLeft = hiddenEntry.querySelector('.cx-model-hidden-entry-label').getBoundingClientRect().left

        hiddenEntry.scrollIntoView({ block: 'nearest' })
        hiddenEntry.click()
        await new Promise(r => setTimeout(r, 80))
        const hiddenFlyout = document.querySelector('.cx-model-hidden-flyout')
        const menuRect = document.querySelector('.cx-model-menu').getBoundingClientRect()
        const flyoutRect = hiddenFlyout?.getBoundingClientRect()

        return {
          remainingHasDeepseek: remainingNames.includes('deepseek-v4-pro'),
          hiddenEntryText: hiddenEntry?.querySelector('.cx-model-hidden-entry-label')?.textContent,
          hiddenEntryInsideSearch: searchBox.contains(hiddenEntry),
          hiddenIconDelta: Math.abs(hiddenIconLeft - firstIconLeft),
          hiddenLabelDelta: Math.abs(hiddenLabelLeft - firstLabelLeft),
          hasHiddenFlyout: Boolean(hiddenFlyout),
          hiddenFlyoutSide: hiddenFlyout?.getAttribute('data-flyout-side'),
          hiddenFlyoutLeft: flyoutRect?.left,
          hiddenFlyoutWidth: flyoutRect?.width,
          menuLeft: menuRect.left,
          menuRight: menuRect.right,
          viewportWidth: window.innerWidth,
          hiddenFlyoutText: hiddenFlyout?.textContent,
        }
      })()`)

      assert.equal(hiddenFlow.remainingHasDeepseek, false, 'hidden model must immediately leave main list')
      assert.equal(hiddenFlow.hiddenEntryText, '已隐藏 (1)')
      assert.equal(hiddenFlow.hiddenEntryInsideSearch, false, 'hidden entry must live in list, not inside search bar')
      assert.ok(hiddenFlow.hiddenIconDelta <= 1, 'hidden entry icon must align with option icons')
      assert.ok(hiddenFlow.hiddenLabelDelta <= 1, 'hidden entry label must align with option labels')
      assert.equal(hiddenFlow.hasHiddenFlyout, true)
      assert.equal(
        hiddenFlow.hiddenFlyoutSide,
        'right',
        `expected right side, got ${
          JSON.stringify({
            side: hiddenFlow.hiddenFlyoutSide,
            left: hiddenFlow.hiddenFlyoutLeft,
            width: hiddenFlow.hiddenFlyoutWidth,
            menuLeft: hiddenFlow.menuLeft,
            menuRight: hiddenFlow.menuRight,
            vw: hiddenFlow.viewportWidth,
          })
        }`,
      )
      assert.ok(hiddenFlow.hiddenFlyoutLeft >= hiddenFlow.menuRight, 'hidden submenu must open to the right of menu')
      assert.ok(hiddenFlow.hiddenFlyoutText.includes('deepseek-v4-pro'))
      assert.ok(hiddenFlow.hiddenFlyoutText.includes('取消隐藏'))

      const shotDir = process.env.SCREENSHOT_OUT_DIR
      if (shotDir) {
        await mkdir(shotDir, { recursive: true })
        await cdp.screenshot(path.join(shotDir, 'model-picker-hidden-flyout-dark.png'))
        await cdp.evalJson(`window.__SET_THEME__('light'); new Promise(r => setTimeout(r, 60))`)
        await cdp.screenshot(path.join(shotDir, 'model-picker-hidden-flyout-light.png'))
        await cdp.evalJson(`window.__SET_THEME__('dark'); new Promise(r => setTimeout(r, 60))`)
      }

      // Click 取消隐藏 -> restores deepseek-v4-pro and removes hidden entry!
      const afterUnhide = await cdp.evalJson(`(async () => {
        document.querySelector('.cx-model-hidden-unhide-btn').click()
        await new Promise(r => setTimeout(r, 80))
        return {
          hasDeepseek: [...document.querySelectorAll('.cx-model-option-name')].some(el => el.textContent === 'deepseek-v4-pro'),
          hasHiddenEntry: Boolean(document.querySelector('[data-hidden-entry="true"]')),
          hasHiddenFlyout: Boolean(document.querySelector('.cx-model-hidden-flyout')),
        }
      })()`)
      assert.equal(afterUnhide.hasDeepseek, true)
      assert.equal(afterUnhide.hasHiddenEntry, false)
      assert.equal(afterUnhide.hasHiddenFlyout, false)

      // 4. Open horizontal icon-only cross-provider strip on unselected gemini-4-neon (3 providers: Aiden, TraeX, AGY),
      //    verify single-row flex layout, zero visible text inside strip, active styling, tooltip on focus/hover,
      //    and verify selected row (gpt-6.1-terra) also opens the horizontal strip cleanly!
      const flyoutOpen = await cdp.evalJson(`(async () => {
        const list = document.querySelector('.cx-searchable-list')
        list.scrollTop = 0
        await new Promise(r => setTimeout(r, 40))

        // First verify the currently SELECTED row (gpt-6.1-terra) opens its horizontal strip cleanly.
        const selectedRow = [...document.querySelectorAll('.cx-model-option-row')].find(
          r => r.querySelector('.cx-model-option-name')?.textContent === 'gpt-6.1-terra',
        )
        selectedRow.querySelector('.cx-model-action-expand').click()
        await new Promise(r => setTimeout(r, 80))
        const selectedFlyout = document.querySelector('.cx-model-provider-flyout[data-flyout-kind="providers"]')
        const selectedStripCount = selectedFlyout?.querySelectorAll('.cx-model-provider-flyout-item').length ?? 0

        // Now open the horizontal strip on UNSELECTED gemini-4-neon (3 providers: fm-aiden, fm-traex, agy-local).
        const geminiRow = [...document.querySelectorAll('.cx-model-option-row')].find(
          r => r.querySelector('.cx-model-option-name')?.textContent === 'gemini-4-neon',
        )
        geminiRow.querySelector('.cx-model-action-expand').click()
        await new Promise(r => setTimeout(r, 90))
        const flyout = document.querySelector('.cx-model-provider-flyout[data-flyout-kind="providers"]')
        const menuRect = document.querySelector('.cx-model-menu').getBoundingClientRect()
        const flyoutRect = flyout.getBoundingClientRect()
        const flyoutStyle = getComputedStyle(flyout)
        const btns = [...flyout.querySelectorAll('.cx-model-provider-flyout-item')]
        const items = btns.map(btn => {
          const rect = btn.getBoundingClientRect()
          const style = getComputedStyle(btn)
          const svg = btn.querySelector('svg')
          return {
            providerId: btn.getAttribute('data-provider-id'),
            ariaLabel: btn.getAttribute('aria-label'),
            title: btn.getAttribute('title'),
            ancestorTitle: btn.closest('[title]')?.getAttribute('title') ?? null,
            textContent: btn.textContent.trim(),
            selected: btn.getAttribute('data-selected') === 'true',
            ariaChecked: btn.getAttribute('aria-checked'),
            hasBrandSvg: svg?.getAttribute('data-brand-kind') === 'provider',
            top: rect.top,
            centerY: rect.top + rect.height / 2,
            left: rect.left,
            width: rect.width,
            height: rect.height,
            bgColor: style.backgroundColor,
          }
        })

        // Initial focused tooltip (Aiden)
        const initialTip = document.querySelector('.cx-model-provider-tooltip[role="tooltip"]')
        const initialTipText = initialTip?.textContent?.trim() ?? ''

        // Move focus horizontally via ArrowRight to TraeX, then focus AGY to verify keyboard tooltip tracking.
        flyout.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
        await new Promise(r => setTimeout(r, 60))
        const arrowTip = document.querySelector('.cx-model-provider-tooltip[role="tooltip"]')
        const arrowTipText = arrowTip?.textContent?.trim() ?? ''

        const agyBtn = flyout.querySelector('.cx-model-provider-flyout-item[data-provider-id="agy-local"]')
        const agyRect = agyBtn.getBoundingClientRect()
        agyBtn.focus()
        await new Promise(r => setTimeout(r, 70))
        const agyTip = document.querySelector('.cx-model-provider-tooltip[role="tooltip"]')
        const agyTipRect = agyTip?.getBoundingClientRect()
        const agyTipStyle = agyTip ? getComputedStyle(agyTip) : null
        const traexBtn = flyout.querySelector('.cx-model-provider-flyout-item[data-provider-id="fm-traex"]')
        const traexRect = traexBtn.getBoundingClientRect()

        return {
          selectedRowIsSelected: selectedRow.getAttribute('data-selected') === 'true',
          selectedStripCount,
          geminiRowIsSelected: geminiRow.getAttribute('data-selected') === 'true',
          side: flyout.getAttribute('data-flyout-side'),
          flexDirection: flyoutStyle.flexDirection,
          flyoutText: flyout.textContent.trim(),
          flyoutLeft: flyoutRect.left,
          menuRight: menuRect.right,
          items,
          initialTipText,
          arrowTipText,
          agyCenter: { x: agyRect.left + agyRect.width / 2, y: agyRect.top + agyRect.height / 2 },
          traexCenter: { x: traexRect.left + traexRect.width / 2, y: traexRect.top + traexRect.height / 2 },
          agyTipText: agyTip?.textContent?.trim() ?? '',
          agyTipVisible: agyTipStyle?.visibility === 'visible',
          agyTipInViewport: Boolean(
            agyTipRect
              && agyTipRect.left >= 0
              && agyTipRect.right <= window.innerWidth
              && agyTipRect.top >= 0
              && agyTipRect.bottom <= window.innerHeight,
          ),
        }
      })()`)

      // Verify real pointer hover moves the tooltip cleanly to the hovered provider icon!
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: flyoutOpen.traexCenter.x,
        y: flyoutOpen.traexCenter.y,
      })
      const hoverTip = await cdp.evalJson(`(async () => {
        await new Promise(r => setTimeout(r, 60))
        const tip = document.querySelector('.cx-model-provider-tooltip[role="tooltip"]')
        return {
          text: tip?.textContent?.trim() ?? '',
          visible: tip ? getComputedStyle(tip).visibility === 'visible' : false,
        }
      })()`)
      assert.equal(hoverTip.text, 'TraeX（fakemodel）', 'pointer hover must show hovered provider tooltip')
      assert.equal(hoverTip.visible, true)

      // Move pointer back onto AGY so Retina screenshots show AGY · Antigravity tooltip cleanly.
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: flyoutOpen.agyCenter.x,
        y: flyoutOpen.agyCenter.y,
      })
      await cdp.evalJson(`new Promise(r => setTimeout(r, 60))`)

      assert.equal(flyoutOpen.selectedRowIsSelected, true)
      assert.equal(flyoutOpen.selectedStripCount, 2, 'selected row must open its horizontal provider strip')
      assert.equal(flyoutOpen.geminiRowIsSelected, false, 'gemini-4-neon is unselected when opening its strip')
      assert.equal(flyoutOpen.side, 'right')
      assert.equal(flyoutOpen.flexDirection, 'row', 'provider flyout must be single-row horizontal flex')
      assert.equal(flyoutOpen.flyoutText, '', 'provider strip must render icon-only buttons with zero visible text')
      assert.ok(flyoutOpen.flyoutLeft >= flyoutOpen.menuRight, 'provider strip must appear to the right of menu')
      assert.equal(flyoutOpen.items.length, 3)
      for (const item of flyoutOpen.items) {
        assert.equal(item.title, null, `provider flyout button ${item.providerId} must not set native title`)
        assert.equal(
          item.ancestorTitle,
          null,
          `provider flyout button ${item.providerId} must not inherit native title`,
        )
      }
      assert.deepEqual(
        flyoutOpen.items.map(item => ({
          providerId: item.providerId,
          ariaLabel: item.ariaLabel,
          textContent: item.textContent,
          selected: item.selected,
          hasBrandSvg: item.hasBrandSvg,
        })),
        [
          {
            providerId: 'fm-aiden',
            ariaLabel: 'Aiden（fakemodel）',
            textContent: '',
            selected: true,
            hasBrandSvg: true,
          },
          {
            providerId: 'fm-traex',
            ariaLabel: 'TraeX（fakemodel）',
            textContent: '',
            selected: false,
            hasBrandSvg: true,
          },
          {
            providerId: 'agy-local',
            ariaLabel: 'AGY · Antigravity',
            textContent: '',
            selected: false,
            hasBrandSvg: true,
          },
        ],
      )
      // Every provider button in the horizontal strip must share the exact same top & centerY within 1px!
      const refTop = flyoutOpen.items[0].top
      const refCenterY = flyoutOpen.items[0].centerY
      for (let i = 1; i < flyoutOpen.items.length; i += 1) {
        assert.ok(
          Math.abs(flyoutOpen.items[i].top - refTop) <= 1,
          `strip item ${i} top (${flyoutOpen.items[i].top}) must match item 0 top (${refTop})`,
        )
        assert.ok(
          Math.abs(flyoutOpen.items[i].centerY - refCenterY) <= 1,
          `strip item ${i} centerY (${flyoutOpen.items[i].centerY}) must match item 0 centerY (${refCenterY})`,
        )
        assert.ok(
          flyoutOpen.items[i].left > flyoutOpen.items[i - 1].left,
          `strip item ${i} must sit strictly to the right of item ${i - 1}`,
        )
      }
      assert.notEqual(
        flyoutOpen.items[0].bgColor,
        flyoutOpen.items[1].bgColor,
        'active provider icon must have distinct highlight background',
      )
      assert.equal(flyoutOpen.initialTipText, 'Aiden（fakemodel）')
      assert.equal(flyoutOpen.arrowTipText, 'TraeX（fakemodel）')
      assert.ok(flyoutOpen.agyTipText.includes('AGY'), `expected AGY in tooltip, got ${flyoutOpen.agyTipText}`)
      assert.ok(flyoutOpen.agyTipText.includes('Antigravity'))
      assert.equal(flyoutOpen.agyTipVisible, true, 'hovered/focused provider tooltip must be visible')
      assert.equal(flyoutOpen.agyTipInViewport, true, 'provider tooltip must stay inside viewport without clipping')

      if (shotDir) {
        await cdp.screenshot(path.join(shotDir, 'model-picker-provider-strip-dark.png'))
        await cdp.evalJson(`window.__SET_THEME__('light'); new Promise(r => setTimeout(r, 80))`)
        await cdp.screenshot(path.join(shotDir, 'model-picker-provider-strip-light.png'))
        await cdp.evalJson(`window.__SET_THEME__('dark'); new Promise(r => setTimeout(r, 60))`)
      }

      // Press Escape -> closes ONLY flyout while keeping model dialog open!
      const afterEsc = await cdp.evalJson(`(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        await new Promise(r => setTimeout(r, 60))
        return {
          hasFlyout: Boolean(document.querySelector('.cx-model-provider-flyout')),
          hasTooltip: Boolean(document.querySelector('.cx-model-provider-tooltip')),
          hasDialog: Boolean(document.querySelector('[role="dialog"][aria-label="提供方和模型"]')),
        }
      })()`)
      assert.equal(afterEsc.hasFlyout, false, 'Escape must dismiss provider strip')
      assert.equal(afterEsc.hasTooltip, false, 'Escape must also dismiss provider tooltip')
      assert.equal(afterEsc.hasDialog, true, 'first Escape must keep model picker open')

      // Re-open strip on unselected gpt-6.1-sol and click TraeX icon -> switches BOTH provider and model immediately!
      const afterSwitch = await cdp.evalJson(`(async () => {
        const solRow = [...document.querySelectorAll('.cx-model-option-row')].find(
          r => r.querySelector('.cx-model-option-name')?.textContent === 'gpt-6.1-sol',
        )
        solRow.querySelector('.cx-model-action-expand').click()
        await new Promise(r => setTimeout(r, 80))
        document.querySelector('.cx-model-provider-flyout-item[data-provider-id="fm-traex"]').click()
        await new Promise(r => setTimeout(r, 80))
        return {
          hasDialog: Boolean(document.querySelector('[role="dialog"][aria-label="提供方和模型"]')),
          hasFlyout: Boolean(document.querySelector('.cx-model-provider-flyout')),
          state: window.__GET_STATE__(),
        }
      })()`)

      assert.equal(afterSwitch.hasDialog, false, 'selecting provider in strip must close model picker')
      assert.equal(afterSwitch.hasFlyout, false)
      assert.equal(afterSwitch.state.selection.providerId, 'fm-traex')
      assert.ok(afterSwitch.state.selection.modelId.includes('/traex/'))
      assert.ok(afterSwitch.state.selection.modelId.endsWith('/gpt-6.1-sol'))

      // 5. Verify right-edge viewport collision flips the flyout cleanly to the left!
      const flipped = await cdp.evalJson(`(async () => {
        window.__SET_ALIGN__('flex-end')
        await new Promise(r => setTimeout(r, 60))
        document.querySelector('button.cx-model-trigger:not(.cx-trigger-icon-only)').click()
        await new Promise(r => setTimeout(r, 80))
        document.querySelector('[data-model-disclosure="true"]').click()
        await new Promise(r => setTimeout(r, 80))
        const solRow = [...document.querySelectorAll('.cx-model-option-row')].find(
          r => r.querySelector('.cx-model-option-name')?.textContent === 'gpt-6.1-sol',
        )
        solRow.querySelector('.cx-model-action-expand').click()
        await new Promise(r => setTimeout(r, 80))
        const flyout = document.querySelector('.cx-model-provider-flyout[data-flyout-kind="providers"]')
        const menuRect = document.querySelector('.cx-model-menu').getBoundingClientRect()
        const flyoutRect = flyout.getBoundingClientRect()
        return {
          side: flyout.getAttribute('data-flyout-side'),
          flyoutRight: flyoutRect.right,
          menuLeft: menuRect.left,
        }
      })()`)
      assert.equal(flipped.side, 'left', 'flyout must flip to left when right viewport edge has no room')
      assert.ok(flipped.flyoutRight <= flipped.menuLeft, 'left-flipped flyout must sit to the left of menu')

      assert.deepEqual(cdp.exceptions, [])
    } finally {
      if (cdp) await cdp.close()
      if (server) await new Promise(resolve => server.close(() => resolve()))
      await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  },
)
