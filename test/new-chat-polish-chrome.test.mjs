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

async function buildNewChatPolishHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
const ICON_PATHS = {
  create: 'M5 3h10l4 4v14H5V3Zm2 2v14h10V8h-3V5H7Zm4 5h2v2h2v2h-2v2h-2v-2H9v-2h2v-2Z',
  folder: 'M3 5h7l2 2h9v12H3V5Zm2 2v10h14V9h-7.83l-2-2H5Z',
  'host:folder': 'M3 5h7l2 2h9v12H3V5Zm2 2v10h14V9h-7.83l-2-2H5Z',
  'host:key': 'M14 4a6 6 0 0 0-5.66 8H3v4h3v3h4v-3h2v-2.34A6 6 0 1 0 14 4Zm0 2a4 4 0 1 1-3.36 6.17L10.34 12H5v2h3v3h1v-3h2.2l.3-.76A4 4 0 0 1 14 6Zm2 2a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z',
  'host:turns-control': 'M12 2 4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3Zm0 2.18 6 2.25v4.66c0 3.92-2.55 7.57-6 8.69-3.45-1.12-6-4.77-6-8.69V6.43l6-2.25Z',
  file: 'M6 2h8l5 5v15H6V2Zm2 2v16h9V8h-4V4H8Z',
  readiness: 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm-1.2 14.2-3.5-3.5 1.4-1.4 2.1 2.1 4.9-4.9 1.4 1.4-6.3 6.3Z',
  'host:review': 'm5 12 4 4L19 6l1.4 1.4L9 18.8l-5.4-5.4L5 12Z',
  'host:new': 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z',
  'host:plus': 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z',
  'host:back': 'M15.4 5.4 8.8 12l6.6 6.6-1.4 1.4L6 12l8-8 1.4 1.4Z',
  'host:sidebar-expand': 'M4 5h16v14H4V5Zm2 2v10h3V7H6Zm5 0v10h7V7h-7Z',
}
export const Button = ({ children, variant, presentation, ...rest }) => (
  <button type='button' data-variant={variant} data-presentation={presentation} {...rest}>{children}</button>
)
export const Icon = ({ name, className, ...rest }) => (
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
    <svg viewBox='0 0 24 24' fill='currentColor' focusable='false'>
      <path d={ICON_PATHS[name] ?? 'M5 5h14v14H5V5Zm2 2v10h10V7H7Z'} />
    </svg>
  </span>
)
export const MarkdownEditor = React.forwardRef(({ value, onValueChange, placeholder, ...rest }, ref) => (
  <textarea
    ref={ref}
    className='cx-composer-input'
    placeholder={placeholder}
    value={value}
    onChange={e => onValueChange?.(e.currentTarget.value)}
    {...rest}
  />
))
export const MarkdownViewer = ({ source }) => <div>{String(source ?? '')}</div>
export const SearchField = ({ className, value, onChange, ...rest }) => (
  <input
    {...rest}
    type='text'
    role='searchbox'
    className={className}
    value={value}
    onChange={e => onChange?.(e.currentTarget.value)}
  />
)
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
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/conversation-list.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/message-history.css')}
import ${p('src/message-interactions.css')}
import ${p('src/workspace-picker.css')}
import { Icon } from 'cordisx/ui'
import { OverviewCreatePane } from ${p('src/overview-create-pane.tsx')}
import { modelSelectionKey } from ${p('src/create-composer.tsx')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const SAMPLE_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', modelId: 'gpt-5.4' },
  hostId: 'codex-local',
  label: 'gpt-5.4',
  isDefault: true,
  features: ['creation-settings/v1', 'reasoning-effort/medium', 'reasoning-effort/high'],
}

const RUNTIME_TARGET = {
  runtimeId: 'codex',
  runtimeLabel: 'Codex',
  serviceId: 'openai',
  serviceLabel: 'OpenAI',
  model: SAMPLE_MODEL,
}

const dummyFilesController = {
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

function App() {
  const [cwd, setCwd] = useState('/Users/dev/cordisxmono')
  const [draft, setDraft] = useState({ text: '', note: '' })
  const [choices, setChoices] = useState({ effort: '', mcp: 'default', names: '' })

  window.__newChatPolish = {
    setTheme(theme) {
      document.documentElement.dataset.theme = theme
    },
    setCwd(next) {
      setCwd(next)
    },
    getCwd() {
      return cwd
    },
  }

  return (
    <div className='cx-conversations' data-embedded='true'>
      <div className='cx-workspace'>
        <aside className='cx-chat-list'>
          <div className='cx-new-chat-pinned-wrap'>
            <button
              type='button'
              className='cx-new-chat-row'
              aria-current='page'
              aria-pressed='true'
            >
              <span className='cx-new-chat-row-icon'>
                <Icon name='create' className='cx-btn-icon' aria-hidden='true' />
              </span>
              <span className='cx-new-chat-row-label'>{t('new.chat')}</span>
            </button>
          </div>
          <div className='cx-list-scroll' style={{ padding: '6px 10px' }}>
            <div className='cx-session-card' style={{ padding: '9px 12px', borderRadius: 10 }}>
              <div style={{ fontWeight: 500, fontSize: 13 }}>插件对话列表性能优化</div>
              <div style={{ fontSize: 12, opacity: 0.65, marginTop: 2 }}>Codex · 2 分钟前</div>
            </div>
            <div className='cx-session-card' style={{ padding: '9px 12px', borderRadius: 10, marginTop: 4 }}>
              <div style={{ fontWeight: 500, fontSize: 13 }}>模型选择器交互细节打磨</div>
              <div style={{ fontSize: 12, opacity: 0.65, marginTop: 2 }}>Claude Code · 15 分钟前</div>
            </div>
          </div>
        </aside>
        <div className='cx-chat-main'>
          <OverviewCreatePane
            t={t}
            showExpandListButton={false}
            models={[SAMPLE_MODEL]}
            sessions={[]}
            runtimeTargets={[RUNTIME_TARGET]}
            providerFilter='openai'
            setProviderFilter={() => {}}
            chosen={modelSelectionKey(SAMPLE_MODEL)}
            setChosen={() => {}}
            selectedModel={SAMPLE_MODEL}
            choices={choices}
            setChoices={setChoices}
            cwd={cwd}
            setCwd={setCwd}
            draft={draft}
            onDraftChange={setDraft}
            filesController={dummyFilesController}
            busy={false}
            pending={false}
            canCreateAndSend={true}
            onExpandList={() => {}}
            onReturnToList={() => {}}
            onSend={() => {}}
          />
        </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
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
    `<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
      :root {
        --cx-header-height: 53px;
        --cx-header-padding-block: 10px;
        --cx-column-inset: 14px;
        --cx-header-control-size: 32px;
      }
      :root[data-theme="dark"] {
        color-scheme: dark;
        --cx-surface: #111318;
        --cx-surface-raised: #1a1e26;
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-text: #f3f4f6;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(255, 255, 255, 0.06);
        --cx-danger: #f87171;
        --cx-warning: #fbbf24;
        --cx-primary: #60a5fa;
        --cx-focus: #60a5fa;
        --cx-shadow: rgba(0, 0, 0, 0.45);
        background: #111318;
        color: #f3f4f6;
      }
      :root[data-theme="light"] {
        color-scheme: light;
        --cx-surface: #ffffff;
        --cx-surface-raised: #f8fafc;
        --cx-border: rgba(15, 23, 42, 0.12);
        --cx-text: #0f172a;
        --cx-muted: #64748b;
        --cx-hover: rgba(15, 23, 42, 0.05);
        --cx-danger: #dc2626;
        --cx-warning: #d97706;
        --cx-primary: #2563eb;
        --cx-focus: #2563eb;
        --cx-shadow: rgba(15, 23, 42, 0.14);
        background: #ffffff;
        color: #0f172a;
      }
      .cxr-ui-icon { display: inline-flex; align-items: center; justify-content: center; line-height: 0; width: 1em; height: 1em; }
      .cxr-ui-icon > svg { width: 100%; height: 100%; display: block; }
      .cx-conversations { width: 100vw; height: 100vh; background: var(--cx-surface); color: var(--cx-text); }
      .cx-chat-list { border-right: 1px solid var(--cx-border); }
      .cx-composer-input { width: 100%; min-height: 44px; resize: none; border: 0; outline: 0; background: transparent; color: var(--cx-text); font: inherit; font-size: 14px; line-height: 1.5; box-sizing: border-box; }
      .cx-visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
      .cx-composer-send, .cx-composer-more-btn { border: 0; background: transparent; color: var(--cx-text); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
      .cx-composer-send { background: var(--cx-text); color: var(--cx-surface); }
      .cx-composer-send:disabled { opacity: 0.35; cursor: not-allowed; }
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
      '--window-size=1280,820',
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
    width: 1280,
    height: 820,
    deviceScaleFactor: 2,
    mobile: false,
  })

  return { send, evalJson, close, exceptions }
}

test('Real Headless Chrome 2x Retina: New Chat header icon, removed close button, workspace pill clear inside right without chevron, and permission popover without top header row', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome/Chromium binary not available in this environment')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-new-chat-polish-chrome-'))
  const profileDir = path.join(workDir, 'chrome-profile')
  let server
  let cdp

  try {
    const distDir = await buildNewChatPolishHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, profileDir)

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${started.port}/` })
    await cdp.evalJson(`async () => {
      for (let i = 0; i < 60; i++) {
        if (window.__newChatPolish && document.querySelector('.cx-workspace-control')) return true
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error('New Chat harness did not mount in time')
    }`)

    const inspectInitial = await cdp.evalJson(`async () => {
      const rect = el => {
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
      }
      const header = document.querySelector('.cx-create-pane > header.cx-pane-header')
      const headerIcon = header?.querySelector('.cx-header-title-icon')
      const headerIconGlyph = headerIcon?.querySelector('[data-icon-name]')
      const headerTitle = header?.querySelector('h2.cx-pane-title')
      const closeBtn = header?.querySelector('button[aria-label="取消新建对话"]')
      const headerActions = header?.querySelector('.cx-header-actions')

      const control = document.querySelector('.cx-workspace-control')
      const trigger = control?.querySelector('.cx-workspace-trigger')
      const clearBtn = control?.querySelector('.cx-workspace-clear-btn')
      const caret = control?.querySelector('.cx-trigger-caret')
      const nestedButton = trigger?.querySelector('button')
      const cwdIcon = control?.querySelector('.cx-cwd-icon-wrap')
      const plusBtn = document.querySelector('.cx-composer-plus')
      const sendBtn = document.querySelector('.cx-composer-send')
      const subcard = document.querySelector('.cx-composer-subcard')
      const runtimeBtn = subcard?.querySelector('.cx-subcard-runtime-btn')

      return {
        headerIconRect: rect(headerIcon),
        headerIconName: headerIconGlyph?.getAttribute('data-icon-name') ?? null,
        headerTitleText: headerTitle?.textContent?.trim() ?? null,
        headerTitleRect: rect(headerTitle),
        hasCloseBtn: Boolean(closeBtn),
        hasHeaderActions: Boolean(headerActions),
        controlRect: rect(control),
        triggerRect: rect(trigger),
        clearRect: rect(clearBtn),
        hasCaret: Boolean(caret),
        hasNestedButton: Boolean(nestedButton),
        clearAriaLabel: clearBtn?.getAttribute('aria-label') ?? null,
        cwdIconRect: rect(cwdIcon),
        plusBtnRect: rect(plusBtn),
        sendBtnRect: rect(sendBtn),
        subcardRect: rect(subcard),
        runtimeBtnRect: rect(runtimeBtn),
      }
    }`)

    // 1. Header left icon + alignment.
    assert.equal(inspectInitial.headerIconName, 'create')
    assert.equal(inspectInitial.headerTitleText, '新建对话')
    assert.ok(inspectInitial.headerIconRect && inspectInitial.headerTitleRect)
    assert.equal(Math.round(inspectInitial.headerIconRect.width), 16)
    assert.equal(Math.round(inspectInitial.headerIconRect.height), 16)
    assert.ok(
      inspectInitial.headerIconRect.right < inspectInitial.headerTitleRect.left,
      'Header icon must sit cleanly to the left of the New chat title',
    )
    const iconCenterY = inspectInitial.headerIconRect.top + inspectInitial.headerIconRect.height / 2
    const titleCenterY = inspectInitial.headerTitleRect.top + inspectInitial.headerTitleRect.height / 2
    assert.ok(
      Math.abs(iconCenterY - titleCenterY) <= 2,
      `Header icon centerY (${iconCenterY}) must align with title centerY (${titleCenterY})`,
    )

    // 2. Close button removed from New Chat header.
    assert.equal(inspectInitial.hasCloseBtn, false, 'Cancel new chat close button must be removed')
    assert.equal(inspectInitial.hasHeaderActions, false, 'Empty header actions container must be removed')

    // 3. Workspace picker pill: no chevron, valid sibling clear button strictly inside right side of pill, 0px icon-axis delta.
    assert.equal(inspectInitial.hasCaret, false, 'Workspace trigger must not render a dropdown chevron')
    assert.equal(inspectInitial.hasNestedButton, false, 'Clear button must not be nested inside trigger <button>')
    assert.equal(inspectInitial.clearAriaLabel, '清除工作目录')
    assert.ok(inspectInitial.controlRect && inspectInitial.triggerRect && inspectInitial.clearRect)
    assert.ok(
      inspectInitial.clearRect.left >= inspectInitial.triggerRect.right - 1,
      'Clear button must sit to the right of the trigger label inside the pill',
    )
    assert.ok(
      inspectInitial.clearRect.left >= inspectInitial.controlRect.left
        && inspectInitial.clearRect.right <= inspectInitial.controlRect.right + 0.5
        && inspectInitial.clearRect.top >= inspectInitial.controlRect.top
        && inspectInitial.clearRect.bottom <= inspectInitial.controlRect.bottom + 0.5,
      'Clear button must stay strictly inside .cx-workspace-control pill bounds',
    )
    assert.ok(inspectInitial.cwdIconRect && inspectInitial.plusBtnRect, 'expected workspace icon and composer + button')
    const cwdCenterX = inspectInitial.cwdIconRect.left + inspectInitial.cwdIconRect.width / 2
    const plusCenterX = inspectInitial.plusBtnRect.left + inspectInitial.plusBtnRect.width / 2
    assert.ok(
      Math.abs(cwdCenterX - plusCenterX) <= 1,
      `Workspace icon centerX (${cwdCenterX}) must align with composer + button centerX (${plusCenterX})`,
    )
    assert.ok(
      inspectInitial.subcardRect && inspectInitial.runtimeBtnRect && inspectInitial.sendBtnRect,
      'expected subcard, runtime button, and send button',
    )
    const runtimeCenterX = inspectInitial.runtimeBtnRect.left + inspectInitial.runtimeBtnRect.width / 2
    const sendCenterX = inspectInitial.sendBtnRect.left + inspectInitial.sendBtnRect.width / 2
    assert.ok(
      Math.abs(runtimeCenterX - sendCenterX) <= 1,
      `Runtime icon centerX (${runtimeCenterX}) must align with composer send button centerX (${sendCenterX})`,
    )
    const subLeftGap = inspectInitial.controlRect.left - (inspectInitial.subcardRect.left + 1)
    const subRightGap = (inspectInitial.subcardRect.right - 1) - inspectInitial.runtimeBtnRect.right
    const subBottomGap = (inspectInitial.subcardRect.bottom - 1) - inspectInitial.controlRect.bottom
    assert.ok(
      Math.abs(subLeftGap - subBottomGap) <= 0.5 && Math.abs(subRightGap - subBottomGap) <= 0.5,
      `Subcard inner spacing must be symmetric on left (${subLeftGap}px), right (${subRightGap}px), and bottom (${subBottomGap}px)`,
    )

    // 4. Open Execution & Approval Permissions popover and verify top header row is removed while aria-label & 4 options remain.
    await cdp.evalJson(`async () => {
      document.querySelector('.cx-permission-trigger')?.click()
      await new Promise(r => setTimeout(r, 120))
      return true
    }`)
    const inspectPermission = await cdp.evalJson(`async () => {
      const menu = document.querySelector('[aria-label="执行与审批权限"].cx-permission-menu')
      const panel = menu?.querySelector('.cx-permission-panel')
      const firstChildClass = panel?.firstElementChild?.className ?? null
      const options = [...(menu?.querySelectorAll('[role="menuitemradio"]') ?? [])].map(el => ({
        mode: el.getAttribute('data-permission-mode'),
        title: el.querySelector('.cx-permission-option-title')?.textContent?.trim() ?? '',
      }))
      return {
        hasMenu: Boolean(menu),
        menuText: menu?.textContent ?? '',
        hasHeader: Boolean(menu?.querySelector('.cx-permission-header')),
        hasTitle: Boolean(menu?.querySelector('.cx-permission-title')),
        hasBadge: Boolean(menu?.querySelector('.cx-permission-badge')),
        firstChildClass,
        options,
      }
    }`)
    assert.equal(inspectPermission.hasMenu, true, 'Permission popover must retain aria-label="执行与审批权限"')
    assert.equal(inspectPermission.hasHeader, false, 'Permission popover top header row must be removed')
    assert.equal(inspectPermission.hasTitle, false)
    assert.equal(inspectPermission.hasBadge, false)
    assert.doesNotMatch(inspectPermission.menuText, /运行时默认/u)
    assert.equal(inspectPermission.firstChildClass, 'cx-permission-list')
    assert.equal(inspectPermission.options.length, 4)

    // Capture Dark & Light screenshots showing all 4 polished areas simultaneously (header icon + no close, hovered workspace pill with inside-right clear + no caret, open permission popover without top row).
    const saveDir = process.env.SAVE_NEW_CHAT_POLISH_SCREENSHOTS_DIR
    if (saveDir) {
      await mkdir(saveDir, { recursive: true })
      const hoverX = Math.round(inspectInitial.controlRect.left + inspectInitial.controlRect.width / 2)
      const hoverY = Math.round(inspectInitial.controlRect.top + inspectInitial.controlRect.height / 2)
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverX, y: hoverY })
      await new Promise(resolve => setTimeout(resolve, 120))
      const darkShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(saveDir, 'new-chat-polish-dark-2x.png'), Buffer.from(darkShot.data, 'base64'))

      await cdp.evalJson(`async () => {
        window.__newChatPolish.setTheme('light')
        await new Promise(r => setTimeout(r, 120))
        return true
      }`)
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverX, y: hoverY })
      await new Promise(resolve => setTimeout(resolve, 120))
      const lightShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(saveDir, 'new-chat-polish-light-2x.png'), Buffer.from(lightShot.data, 'base64'))

      await cdp.evalJson(`async () => {
        window.__newChatPolish.setTheme('dark')
        document.querySelector('.cx-permission-trigger')?.click()
        await new Promise(r => setTimeout(r, 120))
        return true
      }`)
    } else {
      await cdp.evalJson(`async () => {
        document.querySelector('.cx-permission-trigger')?.click()
        await new Promise(r => setTimeout(r, 80))
        return true
      }`)
    }

    // 5. Click inside-right clear workspace button: clears cwd WITHOUT opening workspace picker popover, leaving zero right gap!
    const afterClear = await cdp.evalJson(`async () => {
      document.querySelector('.cx-workspace-clear-btn')?.click()
      await new Promise(r => setTimeout(r, 120))
      const control = document.querySelector('.cx-workspace-control')
      const trigger = control?.querySelector('.cx-workspace-trigger')
      const controlRect = control?.getBoundingClientRect()
      const triggerRect = trigger?.getBoundingClientRect()
      return {
        cwd: window.__newChatPolish.getCwd(),
        workspaceName: control?.querySelector('.cx-workspace-name')?.textContent?.trim() ?? null,
        hasClearBtn: Boolean(control?.querySelector('.cx-workspace-clear-btn')),
        hasWorkspaceMenu: Boolean(document.querySelector('.cx-workspace-menu')),
        hasExpanded: trigger?.getAttribute('aria-expanded'),
        trailingGapPx: controlRect && triggerRect ? Number((controlRect.right - triggerRect.right).toFixed(2)) : null,
      }
    }`)
    assert.equal(afterClear.cwd, '')
    assert.equal(afterClear.workspaceName, '无工作项目')
    assert.equal(afterClear.hasClearBtn, false, 'Clear button must disappear when no workspace is selected')
    assert.equal(
      afterClear.hasWorkspaceMenu,
      false,
      'Clicking clear button must NOT open the workspace picker dropdown',
    )
    assert.equal(afterClear.hasExpanded, 'false')
    assert.ok(
      afterClear.trailingGapPx !== null && afterClear.trailingGapPx <= 1.5,
      `No empty gap should remain on the right when no workspace is selected (got ${afterClear.trailingGapPx}px)`,
    )

    if (saveDir) {
      const clearedDarkShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(
        path.join(saveDir, 'new-chat-workspace-cleared-dark-2x.png'),
        Buffer.from(clearedDarkShot.data, 'base64'),
      )

      await cdp.evalJson(`async () => {
        window.__newChatPolish.setTheme('light')
        await new Promise(r => setTimeout(r, 120))
        return true
      }`)
      const clearedLightShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(
        path.join(saveDir, 'new-chat-workspace-cleared-light-2x.png'),
        Buffer.from(clearedLightShot.data, 'base64'),
      )
    }

    assert.deepEqual(cdp.exceptions, [], 'Headless Chrome must have zero uncaught runtime exceptions')
  } finally {
    await cdp?.close()
    if (server) {
      await new Promise(resolve => server.close(resolve))
    }
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
