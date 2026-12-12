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

async function loadHostSharedReactStyles() {
  const src = await readFile(
    path.join(PROJECT_ROOT, 'node_modules/cordisx/dist/src/renderer/react-runtime.js'),
    'utf8',
  )
  const match = src.match(/export const SHARED_REACT_STYLES = `([\s\S]*?)`;/u)
  assert.ok(match, 'expected SHARED_REACT_STYLES in cordisx react-runtime.js')
  return match[1].replace(/\$\{[^}]+\}/gu, '')
}

async function buildBackButtonHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))
  const hostStyles = await loadHostSharedReactStyles()

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
const ICON_PATHS = {
  create: 'M5 3h10l4 4v14H5V3Zm2 2v14h10V8h-3V5H7Zm4 5h2v2h2v2h-2v2h-2v-2H9v-2h2v-2Z',
  'host:pin': 'M16 4v5l2 2v2h-5v7l-1 1-1-1v-7H6v-2l2-2V4h8Z',
  'host:pinned': 'M16 4v5l2 2v2h-5v7l-1 1-1-1v-7H6v-2l2-2V4h8Z',
  'host:more': 'M6 12a1.75 1.75 0 1 1-3.5 0A1.75 1.75 0 0 1 6 12Zm7.75 0a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Zm7.75 0a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Z',
  'host:link': 'M10.5 13.5 13.5 10.5M8.4 15.6a3.5 3.5 0 0 1 0-4.95l2.25-2.25a3.5 3.5 0 0 1 4.95 4.95l-1.1 1.1m-5.2-5.2-1.1 1.1',
  'host:back': 'M15.4 5.4 8.8 12l6.6 6.6-1.4 1.4L6 12l8-8 1.4 1.4Z',
  'host:sidebar-expand': 'M4 5h16v14H4V5Zm2 2v10h3V7H6Zm5 0v10h7V7h-7Z',
  folder: 'M3 5h7l2 2h9v12H3V5Zm2 2v10h14V9h-7.83l-2-2H5Z',
  file: 'M6 3h8l4 4v14H6V3Zm2 2v14h8V8h-3V5H8Z',
  reset: 'M12 5a7 7 0 1 1-6.32 4H3.5l3.25-3.25L10 9H7.8A5 5 0 1 0 12 7V5Z',
}
function joinClassName(...values) {
  return values.filter(v => v !== undefined && v !== '').join(' ')
}
export const Button = ({ children, variant = 'secondary', presentation, className, type = 'button', ...rest }) => (
  <button
    type={type}
    className={joinClassName(presentation === 'icon' ? 'cxr-ui-icon-action' : 'cxr-ui-button', className)}
    data-variant={variant}
    {...rest}
  >
    {children}
  </button>
)
export const Icon = ({ name, className, ...rest }) => (
  <span className={joinClassName('cxr-ui-icon', className)} data-icon-name={name} {...rest}>
    <svg viewBox='0 0 24 24' fill='currentColor' focusable='false'>
      <path d={ICON_PATHS[name] ?? 'M5 5h14v14H5V5Zm2 2v10h10V7H7Z'} />
    </svg>
  </span>
)
export const StatusBadge = ({ children, tone, ...rest }) => <span data-tone={tone} {...rest}>{children}</span>
export const SearchField = ({ value, onChange, ...rest }) => (
  <input type='text' role='searchbox' value={value ?? ''} onChange={e => onChange?.(e.currentTarget.value)} {...rest} />
)
export const Select = ({ value, ...rest }) => <div data-select={value} {...rest} />
export const SelectionRail = ({ value, ...rest }) => <div data-rail={value} {...rest} />
export const Dialog = ({ open, children }) => (open ? <div role='dialog'>{children}</div> : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => (
  <div className='cx-menu-anchor'>
    {trigger}
    {open ? <div className={className} role={role} aria-label={ariaLabel}>{content}</div> : null}
  </div>
)
export const MarkdownEditor = React.forwardRef(
  ({ value, onValueChange, embedded: _embedded, inlineReplacements: _inlineReplacements, ...rest }, ref) => (
    <textarea ref={ref} value={value ?? ''} onChange={e => onValueChange?.(e.currentTarget.value)} {...rest} />
  ),
)
export const MarkdownViewer = ({ source }) => <div>{String(source ?? '')}</div>
`,
    'utf8',
  )

  const harnessSource = `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/conversation-list.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import { ChatHeader } from ${p('src/chat-header.tsx')}
import { OverviewCreatePane } from ${p('src/overview-create-pane.tsx')}
import { emptyOrganizationState } from ${p('src/organization.ts')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const REF = { providerId: 'aiden', remoteSessionId: 'sess-narrow-1' }
const MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
  hostId: 'codex-local',
  label: 'gpt-6.1-terra',
  isDefault: true,
  features: [],
}
const RUNTIME_TARGETS = [
  {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'aiden',
    serviceLabel: 'Aiden',
    model: MODEL,
  },
]
const CHAT = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: REF,
  hostId: 'codex-local',
  runtimeId: 'codex',
  runtimeLabel: 'Codex',
  model: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
  cwd: '/Users/dev/cordisxmono',
  title: '窄屏会话详情标题验证',
  state: 'active',
  updatedAt: '2026-12-12T07:00:00.000Z',
  turns: [],
}
const EMPTY_FILES_CONTROLLER = {
  files: [],
  readyStagedAttachments: [],
  reading: false,
  stagedUploading: false,
  pasteRejectionBlocked: false,
  sendEvaluation: { allowed: true, incompatibleFileIds: [] },
  rejections: [],
  disabledPasteNames: [],
  capability: { canSelectText: true, acceptAttr: '*/*' },
  stagingMode: 'path-based',
  inputRef: { current: null },
  handleFileInputChange: () => {},
  handlePaste: () => {},
  dropZoneProps: {},
  openFilePicker: () => {},
  removeFile: () => {},
  dismissNotices: () => {},
}

function Harness() {
  const [pane, setPane] = useState('chat')
  const [backClicks, setBackClicks] = useState(0)
  const [draft, setDraft] = useState({ text: '', note: '' })
  const [org] = useState(() => emptyOrganizationState())

  window.__backBtnHarness = {
    setTheme(theme) {
      document.documentElement.setAttribute('data-theme', theme)
    },
    setPane(next) {
      setPane(next)
    },
    getBackClicks() {
      return backClicks
    },
  }

  return (
    <div className='cxr-react-root' data-cordisx-page-content-inset='none'>
      <div className='cx-conversations' data-embedded='true' data-narrow='true' data-view='detail'>
        <div className='cx-workspace'>
          <main className='cx-chat-main'>
            {pane === 'chat'
              ? (
                <section className='cx-chat-pane'>
                  <ChatHeader
                    t={t}
                    platform={{
                      tasks: { control: async () => ({ ok: true, value: { action: 'restore', session: CHAT } }) },
                    }}
                    target={REF}
                    chat={CHAT}
                    runtime={{ runtimeId: 'codex', runtimeLabel: 'Codex' }}
                    supportedCapabilities={['tasks.control']}
                    creationUnverified={false}
                    hasOutstanding={false}
                    busy={false}
                    feedback=''
                    onBack={() => setBackClicks(c => c + 1)}
                    org={org}
                    onTogglePin={() => {}}
                    resolveSessionLink={async () => 'http://127.0.0.1/sessions/aiden/sess-narrow-1'}
                    onToggleTrace={() => {}}
                    work={async fn => { await fn() }}
                    read={async () => CHAT}
                    live={() => true}
                    onFeedback={() => {}}
                    onError={() => {}}
                  />
                  <div className='cx-chat-log'>
                    <div className='cx-log-inner'>
                      <div className='cx-chat-message' data-role='assistant-message'>
                        <div className='cx-chat-bubble'>窄屏头部返回按钮与右侧快捷图标按钮样式一致性验证。</div>
                      </div>
                    </div>
                  </div>
                </section>
              )
              : (
                <OverviewCreatePane
                  t={t}
                  showExpandListButton={false}
                  models={[MODEL]}
                  sessions={[]}
                  runtimeTargets={RUNTIME_TARGETS}
                  providerFilter='aiden'
                  setProviderFilter={() => {}}
                  chosen='aiden:gpt-6.1-terra'
                  setChosen={() => {}}
                  selectedModel={MODEL}
                  choices={{}}
                  setChoices={() => {}}
                  cwd='/Users/dev/cordisxmono'
                  setCwd={() => {}}
                  draft={draft}
                  onDraftChange={setDraft}
                  filesController={EMPTY_FILES_CONTROLLER}
                  busy={false}
                  pending={false}
                  canCreateAndSend
                  onExpandList={() => {}}
                  onReturnToList={() => setBackClicks(c => c + 1)}
                  onSend={() => {}}
                />
              )}
          </main>
        </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Harness />)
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
    `<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><style>${hostStyles}</style><link rel="stylesheet" href="/style.css"><style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
      :root {
        --cx-header-height: 53px;
        --cx-header-padding-block: 10px;
        --cx-header-control-size: 32px;
        --cx-column-inset: 12px;
        --cx-disabled: 0.48;
      }
      :root[data-theme="dark"] {
        color-scheme: dark;
        --cx-surface: #17191d;
        --cx-surface-raised: #20242b;
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-text: #eef0f3;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(199, 204, 212, 0.12);
        --cx-pressed: rgba(199, 204, 212, 0.18);
        --cx-primary: #60a5fa;
        --cx-focus: #60a5fa;
        --cx-shadow: rgba(0, 0, 0, 0.52);
        background: #17191d;
        color: #eef0f3;
      }
      :root[data-theme="light"] {
        color-scheme: light;
        --cx-surface: #f8fafc;
        --cx-surface-raised: #ffffff;
        --cx-border: rgba(24, 33, 47, 0.14);
        --cx-text: #18212f;
        --cx-muted: #526071;
        --cx-hover: rgba(61, 71, 85, 0.08);
        --cx-pressed: rgba(61, 71, 85, 0.14);
        --cx-primary: #2563eb;
        --cx-focus: #2563eb;
        --cx-shadow: rgba(15, 23, 42, 0.2);
        background: #f8fafc;
        color: #18212f;
      }
      .cx-conversations { width: 100vw; height: 100vh; background: var(--cx-surface); color: var(--cx-text); }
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
      resolve({ server, port: server.address().port })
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
      '--window-size=430,720',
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
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const pageTarget = targets.find(item => item.type === 'page') ?? targets[0]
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
    width: 430,
    height: 720,
    deviceScaleFactor: 2,
    mobile: false,
  })

  return { send, evalJson, close, exceptions }
}

async function saveScreenshot(cdp, screenshotDir, fileName) {
  if (!screenshotDir) return
  await mkdir(screenshotDir, { recursive: true })
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(path.join(screenshotDir, fileName), Buffer.from(data, 'base64'))
}

test('Real Headless Chrome 2x Retina narrow viewport (dark & light): back button matches .cx-header-quick-btn computed geometry, borderless ghost style, hover/active/focus-visible states, and 16px icon alignment', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome/Chromium binary not available in this environment')
    return
  }

  const screenshotDir = process.env.BACK_BTN_SCREENSHOT_DIR || ''
  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-back-btn-chrome-'))
  const profileDir = path.join(workDir, 'chrome-profile')
  let server
  let cdp

  try {
    const distDir = await buildBackButtonHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, profileDir)

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${started.port}/` })
    await cdp.evalJson(`async () => {
      for (let i = 0; i < 60; i++) {
        if (window.__backBtnHarness && document.querySelector('button[aria-label="返回会话列表"]')) return true
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error('Back button harness did not mount in time')
    }`)

    const inspectButton = `el => {
      const rect = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      const icon = el.querySelector('.cx-btn-icon')
      const iconRect = icon ? icon.getBoundingClientRect() : null
      return {
        className: el.className,
        width: rect.width,
        height: rect.height,
        centerX: rect.left + rect.width / 2,
        centerY: rect.top + rect.height / 2,
        borderTopWidth: style.borderTopWidth,
        borderRightWidth: style.borderRightWidth,
        borderBottomWidth: style.borderBottomWidth,
        borderLeftWidth: style.borderLeftWidth,
        borderRadius: style.borderRadius,
        backgroundColor: style.backgroundColor,
        boxShadow: style.boxShadow,
        color: style.color,
        outlineWidth: style.outlineWidth,
        outlineStyle: style.outlineStyle,
        outlineOffset: style.outlineOffset,
        iconWidth: iconRect?.width ?? 0,
        iconHeight: iconRect?.height ?? 0,
        iconCenterX: iconRect ? iconRect.left + iconRect.width / 2 : 0,
        iconCenterY: iconRect ? iconRect.top + iconRect.height / 2 : 0,
      }
    }`

    for (const theme of ['dark', 'light']) {
      await cdp.evalJson(`async () => {
        window.__backBtnHarness.setTheme(${JSON.stringify(theme)})
        window.__backBtnHarness.setPane('chat')
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        return true
      }`)
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 })

      const restMetrics = await cdp.evalJson(`async () => {
        const inspect = ${inspectButton}
        const back = document.querySelector('button[aria-label="返回会话列表"]')
        const quick = document.querySelector('.cx-header-actions .cx-header-quick-btn')
        const title = document.querySelector('.cx-pane-title')
        const titleRect = title.getBoundingClientRect()
        return {
          back: inspect(back),
          quick: inspect(quick),
          titleCenterY: titleRect.top + titleRect.height / 2,
        }
      }`)

      assert.equal(restMetrics.back.width, 32, `${theme}: back button width must be 32px`)
      assert.equal(restMetrics.back.height, 32, `${theme}: back button height must be 32px`)
      assert.equal(
        restMetrics.back.width,
        restMetrics.quick.width,
        `${theme}: back width must match .cx-header-quick-btn`,
      )
      assert.equal(
        restMetrics.back.height,
        restMetrics.quick.height,
        `${theme}: back height must match .cx-header-quick-btn`,
      )
      assert.equal(restMetrics.back.borderTopWidth, '0px')
      assert.equal(restMetrics.back.borderRightWidth, '0px')
      assert.equal(restMetrics.back.borderBottomWidth, '0px')
      assert.equal(restMetrics.back.borderLeftWidth, '0px')
      assert.equal(restMetrics.back.borderRadius, restMetrics.quick.borderRadius)
      assert.equal(restMetrics.back.borderRadius, '8px')
      assert.equal(restMetrics.back.backgroundColor, 'rgba(0, 0, 0, 0)')
      assert.equal(restMetrics.back.backgroundColor, restMetrics.quick.backgroundColor)
      assert.equal(restMetrics.back.boxShadow, 'none')
      assert.equal(restMetrics.back.color, restMetrics.quick.color)
      assert.equal(restMetrics.back.iconWidth, 16)
      assert.equal(restMetrics.back.iconHeight, 16)
      assert.ok(Math.abs(restMetrics.back.iconCenterX - restMetrics.back.centerX) <= 0.5)
      assert.ok(Math.abs(restMetrics.back.iconCenterY - restMetrics.back.centerY) <= 0.5)
      assert.ok(Math.abs(restMetrics.back.centerY - restMetrics.quick.centerY) <= 0.5)
      assert.ok(Math.abs(restMetrics.back.centerY - restMetrics.titleCenterY) <= 1.5)

      await saveScreenshot(cdp, screenshotDir, `chat-header-narrow-${theme}-rest.png`)

      // Hover comparison against .cx-header-quick-btn
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: Math.round(restMetrics.quick.centerX),
        y: Math.round(restMetrics.quick.centerY),
      })
      const quickHover = await cdp.evalJson(`async () => {
        await new Promise(r => setTimeout(r, 180))
        const el = document.querySelector('.cx-header-actions .cx-header-quick-btn')
        const s = getComputedStyle(el)
        return { backgroundColor: s.backgroundColor, color: s.color }
      }`)

      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: Math.round(restMetrics.back.centerX),
        y: Math.round(restMetrics.back.centerY),
      })
      const backHover = await cdp.evalJson(`async () => {
        await new Promise(r => setTimeout(r, 180))
        const el = document.querySelector('button[aria-label="返回会话列表"]')
        const s = getComputedStyle(el)
        return { backgroundColor: s.backgroundColor, color: s.color }
      }`)
      assert.notEqual(backHover.backgroundColor, 'rgba(0, 0, 0, 0)', `${theme}: hover must paint ghost surface`)
      assert.equal(
        backHover.backgroundColor,
        quickHover.backgroundColor,
        `${theme}: hover surface must match .cx-header-quick-btn`,
      )
      assert.equal(backHover.color, quickHover.color, `${theme}: hover icon color must match .cx-header-quick-btn`)

      await saveScreenshot(cdp, screenshotDir, `chat-header-narrow-${theme}-hover.png`)

      // Active state & click handler
      const clicksBefore = await cdp.evalJson(`() => window.__backBtnHarness.getBackClicks()`)
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        button: 'left',
        clickCount: 1,
        x: Math.round(restMetrics.back.centerX),
        y: Math.round(restMetrics.back.centerY),
      })
      const backActive = await cdp.evalJson(`async () => {
        await new Promise(r => setTimeout(r, 160))
        const el = document.querySelector('button[aria-label="返回会话列表"]')
        return { backgroundColor: getComputedStyle(el).backgroundColor }
      }`)
      assert.notEqual(
        backActive.backgroundColor,
        'rgba(0, 0, 0, 0)',
        `${theme}: active state must paint pressed surface`,
      )
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        button: 'left',
        clickCount: 1,
        x: Math.round(restMetrics.back.centerX),
        y: Math.round(restMetrics.back.centerY),
      })
      const clicksAfter = await cdp.evalJson(`() => window.__backBtnHarness.getBackClicks()`)
      assert.equal(clicksAfter, clicksBefore + 1, `${theme}: clicking back button must trigger onBack`)

      // Keyboard focus-visible check (Shift+Tab from next header focusable moves focus onto back button via keyboard)
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 })
      await cdp.evalJson(`() => {
        const nextFocusable = document.querySelector('.cx-header-runtime-icon')
        nextFocusable?.focus?.()
        return document.activeElement === nextFocusable
      }`)
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Tab',
        code: 'Tab',
        modifiers: 8,
        windowsVirtualKeyCode: 9,
      })
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Tab',
        code: 'Tab',
        modifiers: 8,
        windowsVirtualKeyCode: 9,
      })
      const focusState = await cdp.evalJson(`() => {
        const back = document.querySelector('button[aria-label="返回会话列表"]')
        const s = getComputedStyle(back)
        return {
          isFocused: document.activeElement === back,
          outlineWidth: s.outlineWidth,
          outlineStyle: s.outlineStyle,
          outlineOffset: s.outlineOffset,
        }
      }`)
      assert.equal(focusState.isFocused, true, `${theme}: Tab should focus back button`)
      assert.equal(focusState.outlineWidth, '2px', `${theme}: focus-visible outline width must be 2px`)
      assert.equal(focusState.outlineStyle, 'solid', `${theme}: focus-visible outline style must be solid`)
      assert.equal(focusState.outlineOffset, '-2px', `${theme}: focus-visible outline offset must be -2px`)

      // OverviewCreatePane narrow header verification
      await cdp.evalJson(`async () => {
        window.__backBtnHarness.setPane('create')
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        return true
      }`)
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 })
      const createMetrics = await cdp.evalJson(`async () => {
        const inspect = ${inspectButton}
        const back = document.querySelector('.cx-create-pane button[aria-label="返回会话列表"]')
        const title = document.querySelector('.cx-create-pane .cx-pane-title')
        const titleRect = title.getBoundingClientRect()
        return {
          back: inspect(back),
          titleCenterY: titleRect.top + titleRect.height / 2,
        }
      }`)
      assert.equal(createMetrics.back.width, 32, `${theme} create: back width must be 32px`)
      assert.equal(createMetrics.back.height, 32, `${theme} create: back height must be 32px`)
      assert.equal(createMetrics.back.borderRadius, '8px', `${theme} create: back radius must be 8px`)
      assert.equal(createMetrics.back.borderTopWidth, '0px')
      assert.equal(createMetrics.back.backgroundColor, 'rgba(0, 0, 0, 0)')
      assert.equal(createMetrics.back.iconWidth, 16)
      assert.equal(createMetrics.back.iconHeight, 16)
      assert.ok(Math.abs(createMetrics.back.centerY - createMetrics.titleCenterY) <= 1.5)

      await saveScreenshot(cdp, screenshotDir, `create-pane-narrow-${theme}-rest.png`)
    }

    assert.deepEqual(cdp.exceptions, [], `expected zero runtime exceptions, got: ${cdp.exceptions.join('; ')}`)
  } finally {
    if (cdp) await cdp.close()
    if (server) server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
