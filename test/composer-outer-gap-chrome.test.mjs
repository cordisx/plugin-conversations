import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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

async function buildOuterGapHarness(workDir) {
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
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
    <svg viewBox='0 0 24 24' fill='currentColor' focusable='false'><path d='M5 5h14v14H5V5Z' /></svg>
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
  <input {...rest} type='text' role='searchbox' className={className} value={value} onChange={e => onChange?.(e.currentTarget.value)} />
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
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/composer-top-status-bar.css')}
import ${p('src/composer-workspace-badge.css')}
import ${p('src/workspace-picker.css')}
import { OverviewCreatePane } from ${p('src/overview-create-pane.tsx')}
import { modelSelectionKey } from ${p('src/create-composer.tsx')}
import { ChatComposerDock, ChatComposerSubcard } from ${p('src/composer-subcard.tsx')}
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
  features: ['creation-settings/v1', 'reasoning-effort/medium'],
}

const RUNTIME_TARGET = {
  runtimeId: 'codex',
  runtimeLabel: 'Codex',
  serviceId: 'openai',
  serviceLabel: 'OpenAI',
  model: SAMPLE_MODEL,
}

const SAMPLE_CHAT = {
  ref: { providerId: 'openai', remoteSessionId: 's-1' },
  hostId: 'codex-local',
  cwd: '/Users/dev/cordisxmono',
  model: { providerId: 'openai', modelId: 'gpt-5.4' },
  turns: [],
}

const DUMMY_FILES = {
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
  const [view, setView] = useState('session')
  const [paneWidth, setPaneWidth] = useState(300)
  const [narrowAttr, setNarrowAttr] = useState(false)
  const [showSubcard, setShowSubcard] = useState(true)
  const [cwd, setCwd] = useState('/Users/dev/cordisxmono')
  const [draft, setDraft] = useState({ text: '', note: '' })
  const [choices, setChoices] = useState({ effort: '', mcp: 'default', names: '' })

  useEffect(() => {
    window.__outerGapHarness = {
      setState(next) {
        if (next.view !== undefined) setView(next.view)
        if (next.paneWidth !== undefined) setPaneWidth(next.paneWidth)
        if (next.narrowAttr !== undefined) setNarrowAttr(next.narrowAttr)
        if (next.showSubcard !== undefined) setShowSubcard(next.showSubcard)
      },
    }
  }, [])

  return (
    <div
      id='pane-host'
      style={{ width: paneWidth, height: 860, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
    >
      <div
        className='cx-conversations'
        data-embedded='true'
        data-narrow={narrowAttr ? 'true' : undefined}
      >
        {view === 'create'
          ? (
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
              filesController={DUMMY_FILES}
              busy={false}
              pending={false}
              canCreateAndSend={true}
              onExpandList={() => {}}
              onReturnToList={() => {}}
              onSend={() => {}}
            />
          )
          : (
            <section className='cx-chat-pane'>
              <header className='cx-pane-header'>
                <div className='cx-header-main'>
                  <h2 className='cx-pane-title'>Active Session</h2>
                </div>
              </header>
              <div className='cx-chat-log'>
                <div className='cx-log-inner' />
              </div>
              <div className='cx-composer-dock'>
                <div className='cx-composer-inner'>
                  <ChatComposerDock
                    t={t}
                    chat={SAMPLE_CHAT}
                    displayedChat={SAMPLE_CHAT}
                    target={SAMPLE_CHAT.ref}
                    runtimeTargets={[RUNTIME_TARGET]}
                    selection={{ providerId: 'openai', modelId: 'gpt-5.4', hostId: 'codex-local' }}
                    busy={false}
                    buildTargetSelection={m => ({ providerId: m.ref.providerId, modelId: m.ref.modelId })}
                    onSelectionChange={() => {}}
                  >
                    <div className='cx-composer-stack'>
                      <div className='cx-composer-box'>
                        <textarea className='cx-composer-textarea' aria-label='message' defaultValue='' />
                        <div className='cx-composer-bar'>
                          <div className='cx-composer-left' />
                          <div className='cx-composer-actions'>
                            <button type='button' className='cx-composer-send' aria-label='send' />
                          </div>
                        </div>
                      </div>
                      {showSubcard && <ChatComposerSubcard t={t} />}
                    </div>
                  </ChatComposerDock>
                </div>
              </div>
            </section>
          )}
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
    `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
      :root { --cx-surface: #111318; --cx-surface-raised: #1a1e26; --cx-border: rgba(255,255,255,0.12); --cx-text: #f3f4f6; --cx-muted: #9ca3af; }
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
        const data = await readFile(path.join(dir, rel))
        const ct = rel.endsWith('.html')
          ? 'text/html; charset=utf-8'
          : rel.endsWith('.js')
          ? 'application/javascript; charset=utf-8'
          : 'text/css; charset=utf-8'
        res.writeHead(200, { 'content-type': ct })
        res.end(data)
      } catch {
        res.writeHead(404)
        res.end('Not found')
      }
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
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
      '--window-size=1500,900',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )

  let stderr = ''
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      proc.kill('SIGKILL')
      reject(new Error(`Chrome launch timeout: ${stderr}`))
    }, 15_000)
    const onChunk = chunk => {
      stderr += chunk.toString('utf8')
      const match = /DevTools listening on (ws:\/\/[^\s]+)/u.exec(stderr)
      if (match) {
        clearTimeout(timer)
        resolve(match[1])
      }
    }
    proc.stderr.on('data', onChunk)
    proc.stdout.on('data', onChunk)
    proc.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`Chrome exited (${code}): ${stderr}`))
    })
  })

  const port = new URL(wsUrl).port
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const pageTarget = targets.find(item => item.type === 'page') ?? targets[0]
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  ws.addEventListener('message', event => {
    const msg = JSON.parse(String(event.data))
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)))
      else resolve(msg.result)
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
    width: 1500,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  })

  return { send, evalJson, close }
}

test('Real Headless Chrome: composer outer left, right, and bottom gaps are identical at 300px, 450px, 700px, and 1440px in create and session views (expanded, collapsed, and without subcard)', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome/Chromium binary not available in this environment')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-composer-outer-gap-'))
  const profileDir = path.join(workDir, 'chrome-profile')
  let server
  let cdp

  try {
    const distDir = await buildOuterGapHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, profileDir)

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${started.port}/` })
    await cdp.evalJson(`async () => {
      for (let i = 0; i < 60; i++) {
        if (window.__outerGapHarness && document.querySelector('.cx-composer-stack')) return true
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error('Outer gap harness did not mount in time')
    }`)

    const measure = () =>
      cdp.evalJson(`async () => {
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const pane = document.querySelector('.cx-chat-pane, .cx-create-pane')
        const container = document.querySelector('.cx-composer-dock, .cx-create-stage')
        const stack = document.querySelector('.cx-composer-stack')
        const box = document.querySelector('.cx-composer-box')
        const subcardShell = document.querySelector('.cx-composer-subcard-shell')
        const collapsed = subcardShell?.getAttribute('data-composer-subcard-collapsed') === 'true'
        const subcard = !collapsed ? document.querySelector('.cx-composer-subcard') : null
        const collapseBtn = !collapsed ? document.querySelector('.cx-composer-collapse-btn-bottom') : null
        const handleLine = collapsed ? document.querySelector('.cx-composer-collapsed-slot-bottom .cx-composer-handle-line') : null

        const paneRect = pane.getBoundingClientRect()
        const stackRect = stack.getBoundingClientRect()
        const bottomTargetRect = (subcard ?? box).getBoundingClientRect()
        const cs = getComputedStyle(container)
        return {
          leftGap: stackRect.left - paneRect.left,
          rightGap: paneRect.right - stackRect.right,
          bottomGap: paneRect.bottom - bottomTargetRect.bottom,
          paddingLeft: parseFloat(cs.paddingLeft),
          paddingRight: parseFloat(cs.paddingRight),
          paddingBottom: parseFloat(cs.paddingBottom),
          collapseBtnBottom: collapseBtn ? collapseBtn.getBoundingClientRect().bottom : null,
          handleLineTop: handleLine ? handleLine.getBoundingClientRect().top : null,
          handleLineBottom: handleLine ? handleLine.getBoundingClientRect().bottom : null,
          boxBottom: box.getBoundingClientRect().bottom,
          paneBottom: paneRect.bottom,
          createStageOverflowsY: container.classList.contains('cx-create-stage')
            ? container.scrollHeight > container.clientHeight + 1
            : false,
        }
      }`)

    const widthCases = [
      { paneWidth: 300, expectedInset: 12, fillsWidth: true },
      { paneWidth: 370, expectedInset: 17, fillsWidth: true },
      { paneWidth: 450, expectedInset: 22, fillsWidth: true },
      { paneWidth: 700, expectedInset: 22, fillsWidth: true },
      { paneWidth: 1440, expectedInset: 22, fillsWidth: false },
    ]

    for (const view of ['session', 'create']) {
      for (const { paneWidth, expectedInset, fillsWidth } of widthCases) {
        // 1. Expanded subcard (default)
        await cdp.evalJson(`async () => {
          localStorage.removeItem('cordisx.conversations.composer-status-layout/v2')
          window.__outerGapHarness.setState({ view: ${
          JSON.stringify(view)
        }, paneWidth: ${paneWidth}, narrowAttr: false, showSubcard: true })
          return true
        }`)
        const expanded = await measure()
        const ctx = `${view} expanded @ ${paneWidth}px`
        assert.ok(Math.abs(expanded.paddingLeft - expectedInset) <= 0.5, `${ctx}: paddingLeft=${expanded.paddingLeft}`)
        assert.ok(
          Math.abs(expanded.paddingRight - expectedInset) <= 0.5,
          `${ctx}: paddingRight=${expanded.paddingRight}`,
        )
        assert.ok(
          Math.abs(expanded.paddingBottom - expectedInset) <= 0.5,
          `${ctx}: paddingBottom=${expanded.paddingBottom}`,
        )
        assert.ok(Math.abs(expanded.bottomGap - expectedInset) <= 0.5, `${ctx}: bottomGap=${expanded.bottomGap}`)
        if (fillsWidth) {
          assert.ok(
            Math.abs(expanded.leftGap - expanded.bottomGap) <= 0.5,
            `${ctx}: leftGap=${expanded.leftGap} bottomGap=${expanded.bottomGap}`,
          )
          assert.ok(
            Math.abs(expanded.rightGap - expanded.bottomGap) <= 0.5,
            `${ctx}: rightGap=${expanded.rightGap} bottomGap=${expanded.bottomGap}`,
          )
        } else {
          assert.ok(
            Math.abs(expanded.leftGap - expanded.rightGap) <= 0.5,
            `${ctx}: leftGap=${expanded.leftGap} rightGap=${expanded.rightGap}`,
          )
        }
        assert.ok(
          expanded.collapseBtnBottom !== null && expanded.collapseBtnBottom <= expanded.paneBottom + 0.5,
          `${ctx}: bottom collapse button clipped (${expanded.collapseBtnBottom} > ${expanded.paneBottom})`,
        )
        assert.equal(expanded.createStageOverflowsY, false, `${ctx}: create stage must not trigger vertical scrollbar`)

        // 2. Collapsed subcard
        await cdp.evalJson(`async () => {
          document.querySelector('[data-composer-bottom-toggle="true"]')?.click()
          await new Promise(r => setTimeout(r, 260))
          return true
        }`)
        const collapsed = await measure()
        const cCtx = `${view} collapsed @ ${paneWidth}px`
        assert.ok(Math.abs(collapsed.bottomGap - expectedInset) <= 0.5, `${cCtx}: bottomGap=${collapsed.bottomGap}`)
        if (fillsWidth) {
          assert.ok(
            Math.abs(collapsed.leftGap - collapsed.bottomGap) <= 0.5,
            `${cCtx}: leftGap=${collapsed.leftGap} bottomGap=${collapsed.bottomGap}`,
          )
          assert.ok(
            Math.abs(collapsed.rightGap - collapsed.bottomGap) <= 0.5,
            `${cCtx}: rightGap=${collapsed.rightGap} bottomGap=${collapsed.bottomGap}`,
          )
        }
        assert.ok(
          collapsed.handleLineTop !== null && collapsed.handleLineTop >= collapsed.boxBottom - 2
            && collapsed.handleLineBottom <= collapsed.paneBottom + 0.5,
          `${cCtx}: collapsed handle line out of bounds (top=${collapsed.handleLineTop}, bottom=${collapsed.handleLineBottom}, boxBottom=${collapsed.boxBottom}, paneBottom=${collapsed.paneBottom})`,
        )
        // Re-expand for next iteration
        await cdp.evalJson(`async () => {
          document.querySelector('[data-composer-bottom-toggle="true"]')?.click()
          await new Promise(r => setTimeout(r, 260))
          return true
        }`)
      }
    }

    // 3. No subcard (bare composer box, e.g. optimistic create) + narrow viewport & data-narrow="true"
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 370,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await cdp.evalJson(`async () => {
      window.__outerGapHarness.setState({ view: 'session', paneWidth: 370, narrowAttr: true, showSubcard: false })
      return true
    }`)
    const noSubcardNarrow = await measure()
    assert.ok(Math.abs(noSubcardNarrow.leftGap - 17) <= 0.5, `no-subcard narrow leftGap=${noSubcardNarrow.leftGap}`)
    assert.ok(Math.abs(noSubcardNarrow.rightGap - 17) <= 0.5, `no-subcard narrow rightGap=${noSubcardNarrow.rightGap}`)
    assert.ok(
      Math.abs(noSubcardNarrow.bottomGap - 17) <= 0.5,
      `no-subcard narrow bottomGap=${noSubcardNarrow.bottomGap}`,
    )
  } finally {
    await cdp?.close()
    if (server) await new Promise(resolve => server.close(resolve))
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
})
