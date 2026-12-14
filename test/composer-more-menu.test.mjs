import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { registerHooks } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build as viteBuild } from 'vite'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement(
  'span',
  { ...rest, className: ['cxr-ui-icon', className].filter(Boolean).join(' '), 'data-icon-name': name },
  React.createElement('span', { className: 'cordisx-host-icon', 'data-host-icon': name }),
)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => React.createElement(
  'div',
  { className: 'cx-menu-anchor' },
  trigger,
  open ? React.createElement('div', { className, role, 'aria-label': ariaLabel }, content) : null,
)
export const MarkdownEditor = React.forwardRef((props, ref) =>
  React.createElement('textarea', { ref, className: props.className, value: props.value, readOnly: true })
)
`

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url.endsWith('/cordisx/dist/src/ui.js')) {
      return { format: 'module', source: CORDISX_UI_TEST_SHIM, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { ComposerAttachMenuIcon, ComposerNoteMenuIcon, ComposerRecallMenuIcon } = await import('../src/chat-toolbar.tsx')
const { WorkspaceMentionMenuItem } = await import('../src/workspace-mention-picker.tsx')
const { messages } = await import('../src/locales.ts')

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, '..')

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)

const findChromeBinary = () => CHROME_CANDIDATES.find(candidate => existsSync(candidate))

function extractRuleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`, 'u'))
  assert.ok(match, `Expected CSS rule for selector: ${selector}`)
  return match[1]
}

test('composer + More menu CSS enforces clean single-line icon rows without !important or sidebar collisions', async () => {
  const [composerCss, conversationMenusCss, messageHistoryCss, listToolbarCss] = await Promise.all([
    readFile(path.join(PROJECT_ROOT, 'src/composer.css'), 'utf8'),
    readFile(path.join(PROJECT_ROOT, 'src/conversation-menus.css'), 'utf8'),
    readFile(path.join(PROJECT_ROOT, 'src/message-history.css'), 'utf8'),
    readFile(path.join(PROJECT_ROOT, 'src/list-toolbar.css'), 'utf8'),
  ])

  for (
    const [name, css] of [
      ['composer.css', composerCss],
      ['conversation-menus.css', conversationMenusCss],
      ['message-history.css', messageHistoryCss],
    ]
  ) {
    assert.doesNotMatch(css, /!important/u, `${name} must not use !important`)
    assert.ok(css.split('\n').length <= 1000, `${name} must stay <= 1000 lines`)
  }

  assert.doesNotMatch(
    messageHistoryCss,
    /\.cx-composer-menu-item-stacked/u,
    'removed verbose stacked style from message-history.css',
  )

  const menuItemRule = extractRuleBody(conversationMenusCss, '.cx-composer-menu-item')
  assert.match(menuItemRule, /display:\s*flex;/u)
  assert.match(menuItemRule, /align-items:\s*center;/u)
  assert.match(menuItemRule, /min-height:\s*32px;/u)
  assert.match(menuItemRule, /padding:\s*6px\s+10px;/u)
  assert.doesNotMatch(
    menuItemRule,
    /\bgap:/u,
    'keep gap in :where(.cx-composer-menu-item) so .cx-sidebar-more-item gap wins regardless of import order',
  )

  const whereGapRule = extractRuleBody(conversationMenusCss, ':where(.cx-composer-menu-item)')
  assert.match(whereGapRule, /gap:\s*8px;/u)

  const iconRule = extractRuleBody(conversationMenusCss, '.cx-composer-menu-icon')
  assert.match(iconRule, /width:\s*16px;/u)
  assert.match(iconRule, /height:\s*16px;/u)
  assert.match(iconRule, /flex:\s*0\s+0\s+16px;/u)

  const labelRule = extractRuleBody(conversationMenusCss, '.cx-composer-menu-label')
  assert.match(labelRule, /white-space:\s*nowrap;/u)

  assert.match(listToolbarCss, /\.cx-sidebar-more-item\s*\{[\s\S]*?gap:\s*10px;/u)
})

test('WorkspaceMentionMenuItem, ChatToolbar, and CreateComposer render crisp left icons and zero verbose notes on enabled items', async () => {
  const dictZh = messages(0)
  const tZh = key => dictZh[key] ?? key

  // 1. Enabled WorkspaceMentionMenuItem: single-line with left icon, tooltip only, zero inline note
  const enabledMentionHtml = renderToStaticMarkup(
    React.createElement(WorkspaceMentionMenuItem, {
      t: tZh,
      hasWorkspace: true,
      onSelect: () => {},
    }),
  )
  assert.match(enabledMentionHtml, /class="cx-composer-menu-item"/u)
  assert.doesNotMatch(enabledMentionHtml, /cx-composer-menu-item-stacked/u)
  assert.doesNotMatch(enabledMentionHtml, /cx-menu-item-note/u)
  assert.match(enabledMentionHtml, /<svg[^>]*class="cx-composer-menu-icon"/u)
  assert.match(enabledMentionHtml, /class="cx-composer-menu-label">引用文件 \/ 文件夹<\/span>/u)
  assert.match(enabledMentionHtml, /title="输入 @ 或搜索工作区路径"/u)

  // 2. Disabled WorkspaceMentionMenuItem: keeps left icon + short inline disabled reason
  const disabledMentionHtml = renderToStaticMarkup(
    React.createElement(WorkspaceMentionMenuItem, {
      t: tZh,
      hasWorkspace: false,
      onSelect: () => {},
    }),
  )
  assert.match(disabledMentionHtml, /cx-composer-menu-item-disabled/u)
  assert.match(disabledMentionHtml, /<svg[^>]*class="cx-composer-menu-icon"/u)
  assert.match(disabledMentionHtml, /class="cx-composer-menu-text"/u)
  assert.match(disabledMentionHtml, /class="cx-menu-item-note">请先选择工作目录<\/span>/u)

  // 3. Dedicated composer menu icons render crisp 16x16 SVG or Host reset icon
  const noteIconHtml = renderToStaticMarkup(React.createElement(ComposerNoteMenuIcon))
  assert.match(noteIconHtml, /<svg[^>]*class="cx-composer-menu-icon"[^>]*width="16"[^>]*height="16"/u)

  const recallIconHtml = renderToStaticMarkup(React.createElement(ComposerRecallMenuIcon))
  assert.match(recallIconHtml, /class="cxr-ui-icon cx-composer-menu-icon"/u)
  assert.match(recallIconHtml, /data-host-icon="host:reset"/u)

  const attachIconHtml = renderToStaticMarkup(React.createElement(ComposerAttachMenuIcon))
  assert.match(attachIconHtml, /<svg[^>]*class="cx-composer-menu-icon"[^>]*width="16"[^>]*height="16"/u)

  // 4. Static source invariants for both session ChatToolbar and New Chat CreateComposer
  const [chatToolbarSrc, createComposerSrc] = await Promise.all([
    readFile(path.join(PROJECT_ROOT, 'src/chat-toolbar.tsx'), 'utf8'),
    readFile(path.join(PROJECT_ROOT, 'src/create-composer.tsx'), 'utf8'),
  ])
  for (
    const [name, src] of [['src/chat-toolbar.tsx', chatToolbarSrc], ['src/create-composer.tsx', createComposerSrc]]
  ) {
    assert.doesNotMatch(src, /cx-composer-menu-item-stacked/u, `${name} must not stack enabled menu items`)
    assert.match(src, /<ComposerNoteMenuIcon\s*\/>/u, `${name} must render note icon`)
    assert.match(src, /<ComposerAttachMenuIcon\s*\/>/u, `${name} must render attach icon`)
  }
  assert.match(chatToolbarSrc, /<ComposerRecallMenuIcon\s*\/>/u, 'chat-toolbar.tsx must render recall icon')
})

async function buildChromeHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const uiShimPath = path.join(workDir, 'ui-shim.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  await writeFile(
    uiShimPath,
    `
import React, { useLayoutEffect, useRef } from 'react'
import { HOST_ICON_16PX_CSS, renderHostSurfaceIconSvg } from ${p('node_modules/cordisx/dist/src/renderer/icons.js')}

export const HOST_ICON_STYLES = HOST_ICON_16PX_CSS

export function Button({ children, presentation, variant, className, ...rest }) {
  const cls = [presentation === 'icon' ? 'cxr-ui-icon-action' : 'cxr-ui-button', className].filter(Boolean).join(' ')
  return React.createElement('button', { type: 'button', ...rest, className: cls, 'data-variant': variant }, children)
}

export function Icon({ name, className, ...rest }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const themeRoot = el.closest('[data-cordisx-app-theme]')
    const theme = themeRoot?.getAttribute('data-cordisx-app-theme') === 'dark' ? 'dark' : 'light'
    const surfaceToken = name.startsWith('host:') ? name : name === 'reset' ? 'host:reset' : 'host:more'
    const rendered = renderHostSurfaceIconSvg(el.ownerDocument, surfaceToken, { theme })
    el.replaceChildren(rendered.svg)
  }, [name])
  return React.createElement(
    'span',
    { ...rest, className: ['cxr-ui-icon', className].filter(Boolean).join(' '), 'aria-hidden': 'true' },
    React.createElement('span', { ref, className: 'cordisx-host-icon', 'data-host-icon': name, 'aria-hidden': 'true' }),
  )
}

export const MarkdownEditor = React.forwardRef((props, ref) =>
  React.createElement('textarea', {
    ref,
    className: props.className,
    value: props.value,
    placeholder: props.placeholder,
    readOnly: true,
  })
)
`,
    'utf8',
  )

  await writeFile(
    entryPath,
    `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/message-history.css')}
import { HOST_ICON_STYLES } from ${JSON.stringify(uiShimPath)}
import { ChatToolbar } from ${p('src/chat-toolbar.tsx')}
import { CreateComposer } from ${p('src/create-composer.tsx')}
import { messages } from ${p('src/locales.ts')}
import { SendArrow } from ${p('src/brand-icons.tsx')}

const styleTag = document.createElement('style')
styleTag.textContent = HOST_ICON_STYLES + \`
.cxr-ui-icon { display: inline-flex; align-items: center; justify-content: center; line-height: 0; }
.cxr-ui-icon > .cordisx-host-icon, .cxr-ui-icon > svg { width: 100%; height: 100%; display: block; }
.cxr-ui-icon-action { display: inline-grid; place-items: center; border: 0; background: transparent; cursor: pointer; color: var(--cx-muted); }
.cxr-ui-icon-action:hover:not(:disabled) { background: var(--cx-hover); color: var(--cx-text); }
.cxr-ui-icon-action[data-variant="primary"] { background: var(--cx-primary); color: #fff; }
\`
document.head.appendChild(styleTag)

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

const sampleModel = {
  hostId: 'local',
  ref: { providerId: 'openai', modelId: 'gpt-5.4' },
  label: 'GPT-5.4',
  features: ['creation-settings/v1'],
}

const mockFilesController = {
  files: [],
  readyStagedAttachments: [],
  rejections: [],
  disabledPasteNames: [],
  pasteRejectionBlocked: false,
  reading: false,
  stagedUploading: false,
  stagingMode: 'path-based',
  capability: { canSelectText: true, acceptAttr: undefined, unavailableReason: undefined },
  sendEvaluation: { allowed: true, blockers: [] },
  inputRef: { current: null },
  openFilePicker: () => {},
  removeFile: () => {},
  dismissNotices: () => {},
  handleFileInputChange: () => {},
  handlePaste: () => {},
}

function Harness() {
  const [theme, setTheme] = useState('dark')
  const [mode, setMode] = useState('session')
  const [note, setNote] = useState(false)
  const [draft, setDraft] = useState({ text: '', note: '' })
  window.__SET_THEME__ = setTheme
  window.__SET_MODE__ = setMode

  return (
    <div className='harness-shell' data-cordisx-app-theme={theme}>
      <div className='harness-stage'>
        {mode === 'session'
          ? (
            <div className='cx-composer-stack'>
              <div className='cx-composer-box'>
                <textarea
                  className='cx-composer-textarea'
                  aria-label={tZh('message')}
                  placeholder={tZh('message.placeholder')}
                  value=''
                  readOnly
                />
                <ChatToolbar
                  t={tZh}
                  models={[sampleModel]}
                  chat={{
                    ref: { providerId: 'openai', remoteSessionId: 'sess-1' },
                    hostId: 'local',
                    model: { providerId: 'openai', modelId: 'gpt-5.4' },
                    state: 'active',
                    cwd: '/workspace/cordisx',
                    turns: [],
                  }}
                  book={{ data: {} }}
                  selection={{ hostId: 'local', providerId: 'openai', modelId: 'gpt-5.4' }}
                  onSelectionChange={() => {}}
                  busy={false}
                  showNote={note}
                  onToggleNote={() => setNote(v => !v)}
                  canRecallPrevious
                  onRecallPrevious={() => {}}
                  canAttachFiles
                  attachHint={tZh('attach.hint.path.files')}
                  onAttachFiles={() => {}}
                  canReferenceWorkspace
                  onOpenWorkspaceMentions={() => {}}
                  read={async () => ({})}
                  work={async () => {}}
                >
                  <button
                    type='button'
                    className='cxr-ui-icon-action cx-composer-send'
                    data-variant='primary'
                    aria-label={tZh('send')}
                  >
                    <SendArrow />
                  </button>
                </ChatToolbar>
              </div>
            </div>
          )
          : (
            <CreateComposer
              t={tZh}
              models={[sampleModel]}
              providerFilter='openai'
              setProviderFilter={() => {}}
              chosen={JSON.stringify(['local', 'openai', 'gpt-5.4'])}
              setChosen={() => {}}
              selectedModel={sampleModel}
              choices={{ effort: '', mcp: 'default', names: '' }}
              setChoices={() => {}}
              cwd='/workspace/cordisx'
              setCwd={() => {}}
              draft={draft}
              onDraftChange={setDraft}
              filesController={mockFilesController}
              busy={false}
              pending={false}
              canCreateAndSend
              onSend={() => {}}
            />
          )}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Harness />)
`,
    'utf8',
  )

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
html,body{margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB",sans-serif}
.harness-shell[data-cordisx-app-theme="dark"]{
  --cx-surface:#16191f;--cx-surface-raised:#1f242d;--cx-hover:rgba(255,255,255,.08);
  --cx-text:#edf0f4;--cx-muted:#9ca5b5;--cx-border:#2e3440;--cx-primary:#4582e6;
  --cx-focus:#699ef5;--cx-shadow:rgba(0,0,0,.42);
  background:#111419;color:var(--cx-text);color-scheme:dark;
}
.harness-shell[data-cordisx-app-theme="light"]{
  --cx-surface:#ffffff;--cx-surface-raised:#ffffff;--cx-hover:rgba(0,0,0,.06);
  --cx-text:#1b1f24;--cx-muted:#57606a;--cx-border:#d8dee4;--cx-primary:#2667d4;
  --cx-focus:#2667d4;--cx-shadow:rgba(15,23,42,.14);
  background:#f4f6f8;color:var(--cx-text);color-scheme:light;
}
.harness-shell{min-height:100vh;display:flex;flex-direction:column;justify-content:flex-end;padding:24px 28px 32px;box-sizing:border-box}
.harness-stage{width:100%;max-width:620px;margin:0 auto}
.cx-create-stage{padding:0}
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
      '--window-size=720,420',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      url,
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
  ws.addEventListener('message', event => {
    const msg = JSON.parse(String(event.data))
    if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(
        msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text ?? 'exception',
      )
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    }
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
    width: 720,
    height: 420,
    deviceScaleFactor: 2,
    mobile: false,
  })

  const evalJs = async expression => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) throw new Error(`CDP eval error: ${res.exceptionDetails.text}`)
    return res.result?.value
  }

  const waitFor = async (expression, timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const val = await evalJs(expression)
      if (val) return val
      await new Promise(r => setTimeout(r, 50))
    }
    throw new Error(`Timed out waiting for: ${expression} (exceptions: ${JSON.stringify(exceptions)})`)
  }

  const close = async () => {
    try {
      ws.close()
    } catch {
      // ignore
    }
    if (proc.exitCode === null) {
      const exited = new Promise(resolve => proc.once('exit', resolve))
      try {
        proc.kill('SIGTERM')
      } catch {
        // ignore
      }
      await Promise.race([
        exited,
        new Promise(resolve =>
          setTimeout(() => {
            try {
              proc.kill('SIGKILL')
            } catch {
              // ignore
            }
            resolve()
          }, 1500)
        ),
      ])
    }
  }

  return { send, evalJs, waitFor, close }
}

test('Headless Chrome verifies aligned 16px icons, single-line rows, hover highlight, and zero subtitle clutter in composer + More menu', async t => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    t.skip('Headless Chrome binary not available in this environment')
    return
  }

  const workDir = await mkdtemp(path.join(os.tmpdir(), 'cx-more-menu-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  const screenshotDir = process.env.CX_CAPTURE_SCREENSHOT_DIR
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true })

  let server
  let cdp
  try {
    const outDir = await buildChromeHarness(workDir)
    const started = await startStaticServer(outDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, userDataDir, started.url)

    await cdp.waitFor('Boolean(document.querySelector("button.cx-composer-plus"))')

    // Click + to open existing session More menu
    await cdp.evalJs('document.querySelector("button.cx-composer-plus").click()')
    await cdp.waitFor('Boolean(document.querySelector(\'div[aria-label="更多操作"]\'))')

    const measureMenu = () =>
      cdp.evalJs(`(() => {
        const menu = document.querySelector('div[aria-label="更多操作"]')
        if (!menu) return null
        const items = [...menu.querySelectorAll('[role="menuitem"]')].map(btn => {
          const icon = btn.querySelector('.cx-composer-menu-icon')
          const svg = icon ? (icon.tagName.toLowerCase() === 'svg' ? icon : icon.querySelector('svg')) : null
          const label = btn.querySelector('.cx-composer-menu-label, .cx-menu-item-title')
          const note = btn.querySelector('.cx-menu-item-note')
          const btnRect = btn.getBoundingClientRect()
          const iconRect = icon ? icon.getBoundingClientRect() : null
          const svgRect = svg ? svg.getBoundingClientRect() : null
          const labelRect = label ? label.getBoundingClientRect() : null
          return {
            text: (label?.textContent || '').trim(),
            title: btn.getAttribute('title'),
            hasNote: Boolean(note),
            disabled: btn.disabled,
            height: btnRect.height,
            btnLeft: btnRect.left,
            iconLeft: iconRect?.left ?? null,
            iconRight: iconRect?.right ?? null,
            iconWidth: iconRect?.width ?? null,
            iconHeight: iconRect?.height ?? null,
            iconCenterY: iconRect ? iconRect.top + iconRect.height / 2 : null,
            svgWidth: svgRect?.width ?? null,
            svgHeight: svgRect?.height ?? null,
            labelLeft: labelRect?.left ?? null,
            labelCenterY: labelRect ? labelRect.top + labelRect.height / 2 : null,
            bg: getComputedStyle(btn).backgroundColor,
          }
        })
        return { count: items.length, items }
      })()`)

    const sessionMenu = await measureMenu()
    assert.equal(sessionMenu.count, 4, 'Session + More menu should have all 4 items')
    assert.deepEqual(
      sessionMenu.items.map(i => i.text),
      ['附加批注', '取回上一条用户消息', '引用文件 / 文件夹', '添加文件'],
    )

    const baseHeight = sessionMenu.items[0].height
    const baseIconLeft = sessionMenu.items[0].iconLeft
    const baseLabelLeft = sessionMenu.items[0].labelLeft
    for (const item of sessionMenu.items) {
      assert.equal(item.hasNote, false, `${item.text} must not show verbose inline note when enabled`)
      assert.ok(item.iconWidth >= 15.5 && item.iconWidth <= 16.5, `${item.text} icon width must be 16px`)
      assert.ok(item.iconHeight >= 15.5 && item.iconHeight <= 16.5, `${item.text} icon height must be 16px`)
      assert.ok(item.svgWidth >= 15 && item.svgHeight >= 15, `${item.text} must render a real visible SVG glyph`)
      assert.ok(item.height >= 31.5 && item.height <= 36, `${item.text} must be compact single-line (${item.height}px)`)
      assert.ok(Math.abs(item.height - baseHeight) <= 1, `${item.text} height must match siblings`)
      assert.ok(Math.abs(item.iconLeft - baseIconLeft) <= 0.5, `${item.text} icon left X must align across rows`)
      assert.ok(Math.abs(item.labelLeft - baseLabelLeft) <= 0.5, `${item.text} label left X must align across rows`)
      assert.ok(
        Math.abs(item.labelLeft - item.iconRight - 8) <= 0.75,
        `${item.text} icon-to-label gap must be 8px (got ${item.labelLeft - item.iconRight})`,
      )
      assert.ok(
        Math.abs(item.iconCenterY - item.labelCenterY) <= 1.5,
        `${item.text} icon must vertically align with label`,
      )
    }

    assert.equal(sessionMenu.items[2].title, '输入 @ 或搜索工作区路径', 'mentions hint preserved in tooltip')
    assert.equal(sessionMenu.items[3].title, '图片与任意文件（按路径引用）', 'attach hint preserved in tooltip')

    // Move mouse over item #3 ("引用文件 / 文件夹") to verify hover highlight and capture crisp Dark screenshot
    const hoverTarget = await cdp.evalJs(`(() => {
      const btn = document.querySelectorAll('div[aria-label="更多操作"] [role="menuitem"]')[2]
      const r = btn.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, beforeBg: getComputedStyle(btn).backgroundColor }
    })()`)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverTarget.x, y: hoverTarget.y })
    await new Promise(r => setTimeout(r, 180))
    const hoveredBg = await cdp.evalJs(
      `getComputedStyle(document.querySelectorAll('div[aria-label="更多操作"] [role="menuitem"]')[2]).backgroundColor`,
    )
    assert.notEqual(hoveredBg, hoverTarget.beforeBg, 'Hovered menu item must show crisp highlight background')

    if (screenshotDir) {
      const darkShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(screenshotDir, 'composer-more-menu-dark-2x.png'), Buffer.from(darkShot.data, 'base64'))
    }

    // Switch to Light theme and capture 2x Retina screenshot
    await cdp.evalJs('window.__SET_THEME__("light")')
    await new Promise(r => setTimeout(r, 180))
    const lightMenu = await measureMenu()
    assert.equal(lightMenu.count, 4)
    if (screenshotDir) {
      const lightShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(
        path.join(screenshotDir, 'composer-more-menu-light-2x.png'),
        Buffer.from(lightShot.data, 'base64'),
      )
    }

    // Switch to New Chat mode (CreateComposer) and verify its + More menu items too
    await cdp.evalJs('window.__SET_MODE__("create")')
    await cdp.waitFor('Boolean(document.querySelector(".cx-create-stage button.cx-composer-plus"))')
    await cdp.evalJs('document.querySelector(".cx-create-stage button.cx-composer-plus").click()')
    await cdp.waitFor('Boolean(document.querySelector(\'div[aria-label="更多操作"]\'))')
    const createMenu = await measureMenu()
    assert.equal(createMenu.count, 3, 'New Chat + More menu should have 3 items')
    assert.deepEqual(createMenu.items.map(i => i.text), ['附加批注', '引用文件 / 文件夹', '添加文件'])
    for (const item of createMenu.items) {
      assert.equal(item.hasNote, false)
      assert.ok(item.svgWidth >= 15 && item.svgHeight >= 15)
    }
  } finally {
    if (cdp) await cdp.close()
    if (server) server.close()
    try {
      await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch {
      // ignore temp cleanup races
    }
  }
})
