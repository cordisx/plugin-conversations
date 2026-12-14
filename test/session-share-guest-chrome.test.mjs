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

async function buildShareGuestHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
export const Button = ({ children, variant, presentation, ...rest }) => (
  <button type='button' data-variant={variant} data-presentation={presentation} {...rest}>{children}</button>
)
export const Icon = ({ name, className, ...rest }) => (
  <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' {...rest}>
    {name === 'host:link'
      ? <path d='M6.5 9.5l3-3M5 11a2.5 2.5 0 010-3.5l1.5-1.5a2.5 2.5 0 013.5 0M11 5a2.5 2.5 0 010 3.5L9.5 10a2.5 2.5 0 01-3.5 0' stroke='currentColor' strokeWidth='1.4' strokeLinecap='round' />
      : <circle cx='8' cy='8' r='5' stroke='currentColor' strokeWidth='1.4' />}
  </svg>
)
export const StatusBadge = ({ children, className }) => <span className={className}>{children}</span>
export const BrandIcon = ({ className }) => <span className={className} />
export const SearchableMenu = ({ children }) => <div>{children}</div>
export const ReasoningSlider = () => <div />
export const SessionExecutionPolicyControl = () => <div />
export const WorkspaceColumns = undefined
export const MarkdownEditor = React.forwardRef((props, ref) => <textarea ref={ref} {...props} />)
export const MarkdownViewer = ({ source }) => (
  <div className='cx-md-viewer'>
    {String(source ?? '').split('\\n\\n').map((block, idx) =>
      block.startsWith('\`\`\`')
        ? <pre key={idx} style={{ padding: '10px 12px', borderRadius: 8, background: 'rgba(128,128,128,0.12)', overflowX: 'auto' }}><code>{block.replace(/^\`\`\`[a-z]*\\n?/u, '').replace(/\\n?\`\`\`$/u, '')}</code></pre>
        : <p key={idx} style={{ margin: '0 0 8px' }}>{block}</p>
    )}
  </div>
)
export const SearchField = ({ className, value, onChange, ...rest }) => (
  <input {...rest} type='text' role='searchbox' className={className} value={value} onChange={e => onChange(e.currentTarget.value)} />
)
export const Dialog = ({ open, children }) => (open ? <div role='dialog'>{children}</div> : null)
export const Popover = ({ open, onOpenChange, trigger, content, placement = 'bottom', align = 'end', role = 'dialog', 'aria-label': ariaLabel, className }) => {
  const anchorRef = useRef(null)
  const panelRef = useRef(null)
  const [pos, setPos] = useState({ top: 48, left: 16 })

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) return
    const rect = anchorRef.current.getBoundingClientRect()
    const panelW = panelRef.current?.offsetWidth || 352
    const vw = window.innerWidth
    const rawLeft = align === 'end' ? rect.right - panelW : rect.left
    const left = Math.max(8, Math.min(rawLeft, vw - panelW - 8))
    const top = placement === 'bottom' ? rect.bottom + 6 : Math.max(8, rect.top - 260)
    setPos({ top, left })
  }, [open, placement, align])

  useEffect(() => {
    if (!open) return
    const onKey = e => { if (e.key === 'Escape') onOpenChange(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])

  return (
    <span ref={anchorRef} style={{ display: 'inline-flex', position: 'relative' }}>
      {trigger}
      {open && (
        <div
          ref={panelRef}
          className={className}
          role={role}
          aria-label={ariaLabel}
          style={{ position: 'fixed', top: pos.top, left: pos.left, zIndex: 9999 }}
        >
          {content}
        </div>
      )}
    </span>
  )
}
`,
    'utf8',
  )

  const harnessSource = `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/conversation-list.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/message-history.css')}
import ${p('src/session-timeline.css')}
import ${p('src/message-interactions.css')}
import ${p('src/session-share-popover.css')}
import ${p('src/trace-analytics.css')}
import ${p('src/trace-waterfall.css')}
import ${p('src/trace-overview.css')}
import ${p('src/trace-timing-breakdown.css')}
import { ChatHeader } from ${p('src/chat-header.tsx')}
import { OverviewPage } from ${p('src/overview-page.tsx')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const SESSION_REF = { providerId: 'openai', remoteSessionId: 'sess-e2e-1' }
const NOW_ISO = new Date(Date.now() - 3 * 3600_000).toISOString()
const EXP_7D = new Date(Date.now() + 7 * 86400_000).toISOString()

const SAMPLE_CHAT = {
  ref: SESSION_REF,
  title: 'CordisX 匿名只读分享与权限隔离评审',
  state: 'active',
  model: { providerId: 'openai', modelId: 'gpt-5.4' },
  hostId: 'codex-local',
  runtimeId: 'codex',
  timelineIndex: {
    totalTurns: 2,
    turns: [
      { index: 1, turnId: 'turn-1', userPreview: '梳理只读分享模式需要隐藏哪些写操作入口？', state: 'completed' },
      { index: 2, turnId: 'turn-2', userPreview: '验证 Trace 瀑布流与时间线在访客模式下仍完整可用。', state: 'completed' },
    ],
  },
  turns: [
    {
      id: 'turn-1',
      state: 'completed',
      startedAt: '2026-12-13T10:00:00.000Z',
      completedAt: '2026-12-13T10:00:04.200Z',
      items: [
        { id: 'u-1', kind: 'user-message', text: '梳理只读分享模式需要隐藏哪些写操作入口？' },
        {
          id: 'tool-1',
          kind: 'tool-call',
          name: 'grep_search',
          status: 'completed',
          startedAt: '2026-12-13T10:00:00.400Z',
          completedAt: '2026-12-13T10:00:01.300Z',
          input: { query: '__cordisxSessionPrincipalV1' },
          output: { matches: 3 },
        },
        {
          id: 'a-1',
          kind: 'assistant-message',
          text: '访客只读模式会自动隐藏左侧会话列表、底部输入框、置顶/分享/更多菜单，以及消息的引用/批注/编辑/多选入口，同时完整保留复制、时间线与 Trace 分析。\\n\\n\`\`\`ts\\nexport const isGuest = window.__cordisxSessionPrincipalV1?.mode === "guest-readonly"\\n\`\`\`',
        },
      ],
    },
    {
      id: 'turn-2',
      state: 'completed',
      startedAt: '2026-12-13T10:01:00.000Z',
      completedAt: '2026-12-13T10:01:02.800Z',
      items: [
        { id: 'u-2', kind: 'user-message', text: '验证 Trace 瀑布流与时间线在访客模式下仍完整可用。' },
        {
          id: 'a-2',
          kind: 'assistant-message',
          text: '已确认：点击顶部 Trace 按钮或消息操作栏中的「在 Trace 分析中查看此轮」，可直接打开完整的 Trace 瀑布流与耗时分布视图，且零 403 网络请求。',
        },
      ],
    },
  ],
}

const initialShares = [
  {
    shareId: 'sh-existing-01',
    providerId: 'openai',
    remoteSessionId: 'sess-e2e-1',
    title: SAMPLE_CHAT.title,
    createdAt: NOW_ISO,
    expiresAt: EXP_7D,
    revokedAt: null,
    allowLiveStream: true,
    url: 'https://share.cordisx.dev/s/sh-existing-01',
  },
  {
    shareId: 'sh-legacy-cached',
    providerId: 'openai',
    remoteSessionId: 'sess-e2e-1',
    title: SAMPLE_CHAT.title,
    createdAt: NOW_ISO,
    expiresAt: EXP_7D,
    revokedAt: null,
    allowLiveStream: false,
  },
  {
    shareId: 'sh-legacy-missing',
    providerId: 'openai',
    remoteSessionId: 'sess-e2e-1',
    title: SAMPLE_CHAT.title,
    createdAt: NOW_ISO,
    expiresAt: null,
    revokedAt: null,
    allowLiveStream: false,
  },
]
localStorage.setItem(
  'cordisx.conversations.shareUrls.v1',
  JSON.stringify({
    'sh-legacy-cached': {
      url: 'https://share.cordisx.dev/s/sh-legacy-cached-from-local',
      sessionKey: 'openai\\u0000sess-e2e-1',
      updatedAt: Date.now(),
    },
  }),
)

const state = {
  shares: [...initialShares],
  apiCalls: [],
  clipboardWrites: [],
  forbiddenCalls: [],
  subscribeCalls: [],
}

const mockShareFetch = async (url, init) => {
  const method = init?.method ?? 'GET'
  const body = init?.body ? JSON.parse(String(init.body)) : undefined
  state.apiCalls.push({ url: String(url), method, body })
  if (method === 'GET' && String(url).startsWith('/api/shares')) {
    return new Response(
      JSON.stringify({ shares: state.shares, publicOrigin: 'http://127.0.0.1:4310' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }
  if (method === 'POST' && String(url) === '/api/shares') {
    const id = 'sh-new-' + (state.shares.length + 1)
    const expiresAt = typeof body?.ttlSeconds === 'number'
      ? new Date(Date.now() + body.ttlSeconds * 1000).toISOString()
      : null
    const record = {
      shareId: id,
      providerId: body.providerId,
      remoteSessionId: body.remoteSessionId,
      title: body.title,
      createdAt: new Date().toISOString(),
      expiresAt,
      revokedAt: null,
      allowLiveStream: body.allowLiveStream === true,
    }
    state.shares = [record, ...state.shares]
    return new Response(
      JSON.stringify({ share: record, url: 'https://share.cordisx.dev/s/' + id }),
      { status: 201, headers: { 'Content-Type': 'application/json' } },
    )
  }
  if (method === 'DELETE' && String(url).startsWith('/api/shares/')) {
    const id = decodeURIComponent(String(url).slice('/api/shares/'.length))
    state.shares = state.shares.filter(s => s.shareId !== id)
    return new Response(
      JSON.stringify({ revoked: true, shareId: id }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }
  return new Response('Not Found', { status: 404 })
}

const mockWriteClipboard = async text => {
  state.clipboardWrites.push(text)
}

const fakeGuestPlatform = {
  status: () => ({ mode: 'ready', hostId: 'guest-e2e-host', supportedCapabilities: ['tasks.content.read'] }),
  models: {
    list: async () => {
      state.forbiddenCalls.push('models.list')
      return { ok: false, error: { code: 'permission-denied' } }
    },
  },
  tasks: {
    list: async () => {
      state.forbiddenCalls.push('tasks.list')
      return { ok: false, error: { code: 'permission-denied' } }
    },
    read: async () => ({ ok: true, value: SAMPLE_CHAT }),
    control: async () => {
      state.forbiddenCalls.push('tasks.control')
      return { ok: false, error: { code: 'permission-denied' } }
    },
    create: async () => {
      state.forbiddenCalls.push('tasks.create')
      return { ok: false, error: { code: 'permission-denied' } }
    },
    subscribe: async req => {
      state.subscribeCalls.push(req)
      return { ok: true, value: { unsubscribe: () => {} } }
    },
  },
  turns: {
    submit: async () => {
      state.forbiddenCalls.push('turns.submit')
      return { ok: false, error: { code: 'permission-denied' } }
    },
  },
}

const fakeDocuments = {
  open: async () => {
    state.forbiddenCalls.push('documents.open')
    throw new Error('forbidden')
  },
}

function HarnessApp() {
  const [mode, setMode] = useState('owner')
  const [feedback, setFeedback] = useState('')

  window.__shareGuestHarness = {
    setMode(nextMode, options = {}) {
      if (nextMode === 'guest') {
        window.__cordisxSessionPrincipalV1 = {
          mode: 'guest-readonly',
          canManageShares: false,
          shareId: 'sh-existing-01',
          scope: {
            providerId: SESSION_REF.providerId,
            remoteSessionId: SESSION_REF.remoteSessionId,
            allowLiveStream: options.allowLiveStream === true,
          },
        }
      } else {
        window.__cordisxSessionPrincipalV1 = {
          mode: 'owner',
          canManageShares: true,
        }
      }
      setMode(nextMode)
    },
    setTheme(theme) {
      document.documentElement.dataset.theme = theme
    },
    getState() {
      return state
    },
  }

  if (mode === 'guest') {
    return (
      <div style={{ width: '100vw', height: '100vh', display: 'flex' }}>
        <OverviewPage
          t={t}
          platform={fakeGuestPlatform}
          documents={fakeDocuments}
          embedded
        />
      </div>
    )
  }

  return (
    <div className='cx-conversations' data-embedded='true' style={{ width: '100vw', height: '100vh' }}>
      <main className='cx-chat-main'>
        <section className='cx-chat-pane'>
          <ChatHeader
            t={t}
            platform={fakeGuestPlatform}
            target={SESSION_REF}
            chat={SAMPLE_CHAT}
            supportedCapabilities={[]}
            creationUnverified={false}
            hasOutstanding={false}
            busy={false}
            feedback={feedback}
            resolveSessionLink={async () => 'http://127.0.0.1:4310/manager/extensions/conversations/chat/sessions/openai/sess-e2e-1'}
            onTogglePin={() => {}}
            work={async fn => { await fn() }}
            read={async () => SAMPLE_CHAT}
            live={() => true}
            onFeedback={setFeedback}
            onError={() => {}}
            onToggleTrace={() => {}}
            canManageShares
            shareFetchFn={mockShareFetch}
            shareWriteClipboard={mockWriteClipboard}
          />
          <div className='cx-chat-log' style={{ flex: 1, padding: '24px 32px' }}>
            <div className='cx-log-inner' style={{ maxWidth: 760, margin: '0 auto' }}>
              <div className='cx-chat-message' data-role='user-message'>
                <div className='cx-chat-bubble'>梳理只读分享模式需要隐藏哪些写操作入口？</div>
              </div>
              <div className='cx-chat-message' data-role='assistant-message'>
                <div className='cx-chat-bubble'>点击右上角分享链接按钮，即可生成带有效期与实时同步开关的匿名只读链接，并随时一键撤销。</div>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}

window.__cordisxSessionPrincipalV1 = { mode: 'owner', canManageShares: true }
createRoot(document.getElementById('root')).render(<HarnessApp />)
`
  await writeFile(entryPath, harnessSource, 'utf8')

  await viteBuild({
    root: PROJECT_ROOT,
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: {
      alias: {
        'cordisx/react/jsx-runtime': path.join(PROJECT_ROOT, 'node_modules/react/jsx-runtime'),
        'cordisx/react/jsx-dev-runtime': path.join(PROJECT_ROOT, 'node_modules/react/jsx-dev-runtime'),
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
    `<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/bundle.css"><style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
      body { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif; }
      :root[data-theme="dark"] {
        color-scheme: dark;
        --cx-surface: #111318;
        --cx-surface-raised: #1a1e26;
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-text: #f3f4f6;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(255, 255, 255, 0.06);
        --cx-danger: #f87171;
        --cx-accent: #3b82f6;
        --cx-accent-contrast: #ffffff;
        --cx-focus: #60a5fa;
        --cx-shadow: rgba(0, 0, 0, 0.45);
        background: #111318;
        color: #f3f4f6;
      }
      :root[data-theme="light"] {
        color-scheme: light;
        --cx-surface: #ffffff;
        --cx-surface-raised: #ffffff;
        --cx-border: rgba(15, 23, 42, 0.12);
        --cx-text: #0f172a;
        --cx-muted: #64748b;
        --cx-hover: rgba(15, 23, 42, 0.05);
        --cx-danger: #dc2626;
        --cx-accent: #2563eb;
        --cx-accent-contrast: #ffffff;
        --cx-focus: #2563eb;
        --cx-shadow: rgba(15, 23, 42, 0.16);
        background: #f8fafc;
        color: #0f172a;
      }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )

  return outDir
}

async function startStaticServer(dir) {
  const server = http.createServer(async (req, res) => {
    const reqPath = (req.url || '/').split('?')[0]
    const filePath = path.join(dir, reqPath === '/' ? 'index.html' : reqPath.slice(1))
    try {
      const content = await readFile(filePath)
      const ext = path.extname(filePath)
      const contentType = ext === '.js' ? 'application/javascript' : ext === '.css' ? 'text/css' : 'text/html'
      res.writeHead(200, { 'Content-Type': contentType })
      res.end(content)
    } catch {
      res.writeHead(404)
      res.end('Not Found')
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  return { server, url: `http://127.0.0.1:${addr.port}/` }
}

async function launchChromeCdp(chromeBin, userDataDir) {
  const child = spawn(chromeBin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })

  const wsUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Chrome CDP startup timed out')), 15000)
    let buf = ''
    const onData = chunk => {
      buf += chunk.toString()
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/u)
      if (m) {
        clearTimeout(timeout)
        resolve(m[1])
      }
    }
    child.stderr.on('data', onData)
    child.stdout.on('data', onData)
    child.once('exit', code => {
      clearTimeout(timeout)
      reject(new Error(`Chrome exited early with code ${code}`))
    })
  })

  const pageTarget = await new Promise((resolve, reject) => {
    const port = new URL(wsUrl).port
    http.get(`http://127.0.0.1:${port}/json/list`, res => {
      let body = ''
      res.on('data', d => {
        body += d
      })
      res.on('end', () => {
        try {
          const list = JSON.parse(body)
          const page = list.find(t => t.type === 'page')
          if (!page) reject(new Error('No page target'))
          else resolve(page.webSocketDebuggerUrl)
        } catch (e) {
          reject(e)
        }
      })
    }).on('error', reject)
  })

  const ws = new WebSocket(pageTarget)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(String(ev.data))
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

  const evalJs = async expression => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    }
    return result.result?.value
  }

  const close = async () => {
    try {
      ws.close()
    } catch { /* ignore */ }
    child.kill('SIGTERM')
    await new Promise(resolve => child.once('exit', resolve))
  }

  return { send, evalJs, close }
}

const chromeBin = findChromeBinary()

test('Headless Chrome 2x Retina E2E: Owner Share Popover & Guest Read-Only Viewer (dark + light)', {
  skip: !chromeBin,
  timeout: 60_000,
}, async () => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-share-guest-e2e-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  const screenshotDir = process.env.SAVE_SCREENSHOT_DIR || path.join(workDir, 'screenshots')
  await mkdir(screenshotDir, { recursive: true })

  let server
  let cdp
  try {
    const outDir = await buildShareGuestHarness(workDir)
    const started = await startStaticServer(outDir)
    server = started.server

    cdp = await launchChromeCdp(chromeBin, userDataDir)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1120,
      height: 760,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await cdp.send('Page.navigate', { url: started.url })
    await cdp.evalJs(`new Promise(resolve => {
      const check = () => document.querySelector('[data-header-action="copy-link"]') ? resolve(true) : setTimeout(check, 40)
      check()
    })`)

    const saveShot = async name => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(screenshotDir, name), Buffer.from(data, 'base64'))
    }

    // 1. Owner Share Popover flow (Dark & Light)
    await cdp.evalJs(`document.querySelector('[data-header-action="copy-link"]').click()`)
    await cdp.evalJs(`new Promise(resolve => {
      const check = () => document.querySelector('[data-share-list="true"]') ? resolve(true) : setTimeout(check, 30)
      check()
    })`)

    // Select 30 days TTL, toggle live stream off, create & copy share link
    await cdp.evalJs(`document.querySelector('[data-ttl="2592000"]').click()`)
    await cdp.evalJs(`document.querySelector('[data-share-toggle="live-stream"]').click()`)
    await cdp.evalJs(`document.querySelector('[data-share-action="create-share"]').click()`)
    await cdp.evalJs(`new Promise(resolve => {
      const check = () => document.querySelector('[data-share-generated="true"]') ? resolve(true) : setTimeout(check, 30)
      check()
    })`)

    const ownerCheck = await cdp.evalJs(`(() => {
      const popover = document.querySelector('.cx-share-popover')
      const rect = popover.getBoundingClientRect()
      const state = window.__shareGuestHarness.getState()
      return {
        inViewport: rect.left >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight,
        hasInternalBtn: Boolean(document.querySelector('[data-share-action="copy-internal-link"]')),
        hasCopiedBadge: Boolean(document.querySelector('[data-share-copied-badge="true"]')),
        hasLoopbackHint: Boolean(document.querySelector('[data-loopback-hint="true"]')),
        activeItemCount: document.querySelectorAll('.cx-share-item').length,
        lastClipboard: state.clipboardWrites.at(-1),
        postCall: state.apiCalls.find(c => c.method === 'POST'),
      }
    })()`)

    assert.equal(ownerCheck.inViewport, true)
    assert.equal(ownerCheck.hasInternalBtn, true)
    assert.equal(ownerCheck.hasCopiedBadge, true)
    assert.equal(ownerCheck.hasLoopbackHint, true)
    assert.equal(ownerCheck.activeItemCount, 4)
    assert.match(ownerCheck.lastClipboard, /^https:\/\/share\.cordisx\.dev\/s\/sh-new-/u)
    assert.equal(ownerCheck.postCall.body.ttlSeconds, 2592000)
    assert.equal(ownerCheck.postCall.body.allowLiveStream, false)

    // Verify icon buttons on active share rows: server url, localStorage fallback, disabled legacy, JSON copy, and icon revoke
    const rowIconCheck = await cdp.evalJs(`(() => {
      const copyExisting = document.querySelector('[data-share-action="copy-row"][data-share-id="sh-existing-01"]')
      const copyJsonExisting = document.querySelector('[data-share-action="copy-row-json"][data-share-id="sh-existing-01"]')
      const copyCached = document.querySelector('[data-share-action="copy-row"][data-share-id="sh-legacy-cached"]')
      const copyJsonCached = document.querySelector('[data-share-action="copy-row-json"][data-share-id="sh-legacy-cached"]')
      const copyMissing = document.querySelector('[data-share-action="copy-row"][data-share-id="sh-legacy-missing"]')
      const copyJsonMissing = document.querySelector('[data-share-action="copy-row-json"][data-share-id="sh-legacy-missing"]')
      const copyGenJson = document.querySelector('[data-share-action="recopy-generated-json"]')
      const revokeExisting = document.querySelector('[data-share-action="revoke"][data-share-id="sh-existing-01"]')
      const copyRect = copyExisting?.getBoundingClientRect()
      const copyJsonRect = copyJsonExisting?.getBoundingClientRect()
      const revokeRect = revokeExisting?.getBoundingClientRect()
      return {
        copyAria: copyExisting?.getAttribute('aria-label'),
        copyTitle: copyExisting?.getAttribute('title'),
        copyDisabled: copyExisting?.disabled,
        copyJsonAria: copyJsonExisting?.getAttribute('aria-label'),
        copyJsonTitle: copyJsonExisting?.getAttribute('title'),
        copyJsonDisabled: copyJsonExisting?.disabled,
        copyCachedDisabled: copyCached?.disabled,
        copyJsonCachedDisabled: copyJsonCached?.disabled,
        copyMissingDisabled: copyMissing?.disabled,
        copyMissingTitle: copyMissing?.getAttribute('title'),
        copyJsonMissingDisabled: copyJsonMissing?.disabled,
        copyJsonMissingTitle: copyJsonMissing?.getAttribute('title'),
        hasGenJsonBtn: Boolean(copyGenJson),
        genJsonAria: copyGenJson?.getAttribute('aria-label'),
        revokeAria: revokeExisting?.getAttribute('aria-label'),
        revokeTitle: revokeExisting?.getAttribute('title'),
        revokeText: revokeExisting?.textContent?.trim() ?? '',
        copySize: copyRect ? [Math.round(copyRect.width), Math.round(copyRect.height)] : null,
        copyJsonSize: copyJsonRect ? [Math.round(copyJsonRect.width), Math.round(copyJsonRect.height)] : null,
        revokeSize: revokeRect ? [Math.round(revokeRect.width), Math.round(revokeRect.height)] : null,
      }
    })()`)
    assert.equal(rowIconCheck.copyAria, '复制分享链接')
    assert.equal(rowIconCheck.copyTitle, '复制链接')
    assert.equal(rowIconCheck.copyDisabled, false)
    assert.equal(rowIconCheck.copyJsonAria, '复制 JSON 链接')
    assert.equal(rowIconCheck.copyJsonTitle, '复制 JSON 链接')
    assert.equal(rowIconCheck.copyJsonDisabled, false)
    assert.equal(rowIconCheck.copyCachedDisabled, false)
    assert.equal(rowIconCheck.copyJsonCachedDisabled, false)
    assert.equal(rowIconCheck.copyMissingDisabled, true)
    assert.equal(rowIconCheck.copyMissingTitle, '旧链接未保存原文，请重新生成')
    assert.equal(rowIconCheck.copyJsonMissingDisabled, true)
    assert.equal(rowIconCheck.copyJsonMissingTitle, '旧链接未保存原文，请重新生成')
    assert.equal(rowIconCheck.hasGenJsonBtn, true)
    assert.equal(rowIconCheck.genJsonAria, '复制 JSON 链接')
    assert.equal(rowIconCheck.revokeAria, '撤销分享链接')
    assert.equal(rowIconCheck.revokeTitle, '撤销链接')
    assert.equal(rowIconCheck.revokeText, '')
    assert.deepEqual(rowIconCheck.copySize, [28, 28])
    assert.deepEqual(rowIconCheck.copyJsonSize, [28, 28])
    assert.deepEqual(rowIconCheck.revokeSize, [28, 28])

    // Click JSON copy on freshly generated box and verify `.json` URL is copied
    await cdp.evalJs(`document.querySelector('[data-share-action="recopy-generated-json"]').click()`)
    await cdp.evalJs(`new Promise(resolve => {
      const check = () => document.querySelector('[data-share-action="recopy-generated-json"][data-share-json-copied="true"]') ? resolve(true) : setTimeout(check, 20)
      check()
    })`)
    assert.match(
      await cdp.evalJs(`window.__shareGuestHarness.getState().clipboardWrites.at(-1)`),
      /^https:\/\/share\.cordisx\.dev\/s\/sh-new-.*\.json$/u,
    )

    // Click copy on server-url row and verify clipboard + checkmark state
    await cdp.evalJs(`document.querySelector('[data-share-action="copy-row"][data-share-id="sh-existing-01"]').click()`)
    await cdp.evalJs(`new Promise(resolve => {
      const check = () => document.querySelector('[data-share-action="copy-row"][data-share-id="sh-existing-01"][data-share-row-copied="true"]') ? resolve(true) : setTimeout(check, 20)
      check()
    })`)
    assert.equal(
      await cdp.evalJs(`window.__shareGuestHarness.getState().clipboardWrites.at(-1)`),
      'https://share.cordisx.dev/s/sh-existing-01',
    )

    // Click JSON copy on localStorage-cached row and verify derived `.json` URL
    await cdp.evalJs(
      `document.querySelector('[data-share-action="copy-row-json"][data-share-id="sh-legacy-cached"]').click()`,
    )
    await cdp.evalJs(`new Promise(resolve => {
      const check = () => document.querySelector('[data-share-action="copy-row-json"][data-share-id="sh-legacy-cached"][data-share-json-copied="true"]') ? resolve(true) : setTimeout(check, 20)
      check()
    })`)
    assert.equal(
      await cdp.evalJs(`window.__shareGuestHarness.getState().clipboardWrites.at(-1)`),
      'https://share.cordisx.dev/s/sh-legacy-cached-from-local.json',
    )

    // Click copy on localStorage-cached row (no server item.url) and verify fallback works
    await cdp.evalJs(
      `document.querySelector('[data-share-action="copy-row"][data-share-id="sh-legacy-cached"]').click()`,
    )
    await cdp.evalJs(`new Promise(resolve => {
      const check = () => document.querySelector('[data-share-action="copy-row"][data-share-id="sh-legacy-cached"][data-share-row-copied="true"]') ? resolve(true) : setTimeout(check, 20)
      check()
    })`)
    assert.equal(
      await cdp.evalJs(`window.__shareGuestHarness.getState().clipboardWrites.at(-1)`),
      'https://share.cordisx.dev/s/sh-legacy-cached-from-local',
    )

    await saveShot('owner-share-popover-dark.png')
    await cdp.evalJs(`window.__shareGuestHarness.setTheme('light')`)
    await cdp.evalJs(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`)
    await saveShot('owner-share-popover-light.png')

    // Revoke one share and confirm immediate removal
    await cdp.evalJs(`document.querySelector('[data-share-action="revoke"][data-share-id="sh-existing-01"]').click()`)
    await cdp.evalJs(`new Promise(resolve => {
      const check = () => document.querySelectorAll('.cx-share-item').length === 3 ? resolve(true) : setTimeout(check, 30)
      check()
    })`)
    const deleteCall = await cdp.evalJs(
      `window.__shareGuestHarness.getState().apiCalls.find(c => c.method === 'DELETE')`,
    )
    assert.equal(deleteCall.url, '/api/shares/sh-existing-01')

    // Dispatch cordisx:reconnected while popover is open and confirm silent GET /api/shares refresh
    const getCountBeforeReconnect = await cdp.evalJs(
      `window.__shareGuestHarness.getState().apiCalls.filter(c => c.method === 'GET').length`,
    )
    await cdp.evalJs(`window.dispatchEvent(new Event('cordisx:reconnected'))`)
    await cdp.evalJs(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 3000
      const check = () => {
        const count = window.__shareGuestHarness.getState().apiCalls.filter(c => c.method === 'GET').length
        if (count > ${getCountBeforeReconnect}) return resolve(true)
        if (Date.now() > deadline) return reject(new Error('Timed out waiting for cordisx:reconnected share reload'))
        setTimeout(check, 25)
      }
      check()
    })`)
    assert.equal(await cdp.evalJs(`Boolean(document.querySelector('.cx-share-error'))`), false)

    // 2. Guest Read-Only Viewer Mode (Dark & Light + Trace waterfall)
    const initialDocumentTitle = await cdp.evalJs(`document.title`)
    await cdp.evalJs(`window.__shareGuestHarness.setTheme('dark')`)
    await cdp.evalJs(`window.__shareGuestHarness.setMode('guest', { allowLiveStream: false })`)
    await cdp.evalJs(`new Promise(resolve => {
      const check = () => document.querySelector('[data-guest-readonly-badge="true"]') && document.querySelectorAll('.cx-turn').length === 2 ? resolve(true) : setTimeout(check, 30)
      check()
    })`)

    const guestCheck = await cdp.evalJs(`(() => {
      const state = window.__shareGuestHarness.getState()
      return {
        hasReadOnlyBadge: Boolean(document.querySelector('[data-guest-readonly-badge="true"]')),
        badgeText: document.querySelector('[data-guest-readonly-badge="true"]')?.textContent?.trim(),
        hasTitleSkeleton: Boolean(document.querySelector('[data-guest-title-skeleton="true"]')),
        hasMarkdownPreloader: Boolean(document.querySelector('.cx-guest-markdown-preloader')),
        documentTitle: document.title,
        hasTraceBtn: Boolean(document.querySelector('[data-header-action="trace"]')),
        hasOpenChatBtn: Boolean(document.querySelector('[data-header-action="open-interactive-chat"]')),
        openChatBtnLabel: document.querySelector('[data-header-action="open-interactive-chat"]')?.getAttribute('aria-label'),
        openChatBtnText: document.querySelector('[data-header-action="open-interactive-chat"]')?.textContent?.trim(),
        turnCount: document.querySelectorAll('.cx-turn').length,
        hasTimeline: Boolean(document.querySelector('.cx-timeline-rail, .cx-session-timeline')),
        hasSidebar: Boolean(document.querySelector('.cx-chat-list')),
        hasComposer: Boolean(document.querySelector('.cx-composer-dock, .cx-composer-box')),
        hasPinBtn: Boolean(document.querySelector('[data-header-action="pin"]')),
        hasShareBtn: Boolean(document.querySelector('[data-header-action="copy-link"]')),
        hasHeaderMenu: Boolean(document.querySelector('[data-header-action="more"]')),
        forbiddenCalls: state.forbiddenCalls,
        subscribeCalls: state.subscribeCalls,
      }
    })()`)

    assert.equal(guestCheck.hasReadOnlyBadge, true)
    assert.equal(guestCheck.badgeText, '只读分享')
    assert.equal(guestCheck.hasTitleSkeleton, false)
    assert.equal(guestCheck.hasMarkdownPreloader, false)
    assert.equal(guestCheck.documentTitle, 'CordisX 匿名只读分享与权限隔离评审 · CordisX')
    assert.equal(guestCheck.hasTraceBtn, true)
    assert.equal(guestCheck.hasOpenChatBtn, true)
    assert.equal(guestCheck.openChatBtnLabel, '进入对话')
    assert.equal(guestCheck.openChatBtnText, '')
    assert.equal(guestCheck.turnCount, 2)
    assert.equal(guestCheck.hasSidebar, false)
    assert.equal(guestCheck.hasComposer, false)
    assert.equal(guestCheck.hasPinBtn, false)
    assert.equal(guestCheck.hasShareBtn, false)
    assert.equal(guestCheck.hasHeaderMenu, false)
    assert.deepEqual(guestCheck.forbiddenCalls, [])
    assert.deepEqual(guestCheck.subscribeCalls, [])

    await saveShot('guest-readonly-chat-dark.png')
    await cdp.evalJs(`window.__shareGuestHarness.setTheme('light')`)
    await cdp.evalJs(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`)
    await saveShot('guest-readonly-chat-light.png')

    // Click Trace toggle button and verify Trace waterfall opens cleanly
    await cdp.evalJs(`window.__shareGuestHarness.setTheme('dark')`)
    await cdp.evalJs(`document.querySelector('[data-header-action="trace"]').click()`)
    await cdp.evalJs(`new Promise(resolve => {
      const check = () => document.querySelector('[data-trace-open="true"]') ? resolve(true) : setTimeout(check, 30)
      check()
    })`)
    const traceOpen = await cdp.evalJs(`Boolean(document.querySelector('[data-trace-open="true"]'))`)
    assert.equal(traceOpen, true)
    await saveShot('guest-readonly-trace-dark.png')

    // Unmount GuestChatPane by switching back to owner mode and verify document.title restores cleanly
    await cdp.evalJs(`window.__shareGuestHarness.setMode('owner')`)
    await cdp.evalJs(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`)
    const restoredTitle = await cdp.evalJs(`document.title`)
    assert.equal(restoredTitle, initialDocumentTitle)
  } finally {
    if (cdp) await cdp.close()
    if (server) await new Promise(resolve => server.close(resolve))
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
