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

async function buildHeaderSidebarUxHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
const ICON_PATHS = {
  create: 'M5 3h10l4 4v14H5V3Zm2 2v14h10V8h-3V5H7Zm4 5h2v2h2v2h-2v2h-2v-2H9v-2h2v-2Z',
  'host:pin': 'M16 4v5l2 2v2h-5v7l-1 1-1-1v-7H6v-2l2-2V4h8Z',
  'host:pinned': 'M16 4v5l2 2v2h-5v7l-1 1-1-1v-7H6v-2l2-2V4h8Z',
  'host:archive': 'M4 5h16v4H4V5Zm1 6h14v8H5v-8Zm4 2v2h6v-2H9Z',
  'host:restore': 'M12 5a7 7 0 1 1-6.32 4H3.5l3.25-3.25L10 9H7.8A5 5 0 1 0 12 7V5Z',
  'host:more': 'M6 12a1.75 1.75 0 1 1-3.5 0A1.75 1.75 0 0 1 6 12Zm7.75 0a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Zm7.75 0a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Z',
  'host:link': 'M10.5 13.5 13.5 10.5M8.4 15.6a3.5 3.5 0 0 1 0-4.95l2.25-2.25a3.5 3.5 0 0 1 4.95 4.95l-1.1 1.1m-5.2-5.2-1.1 1.1',
  'host:clock': 'M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm1 9.41 3.3 1.9-.75 1.3L11.5 13V7h1.5v5.41Z',
  'host:folder': 'M3 5h7l2 2h9v12H3V5Zm2 2v10h14V9h-7.83l-2-2H5Z',
  'host:folder-open': 'M3 5h7l2 2h9v12H3V5Zm2 4v8h14V9H5Z',
  'host:search': 'M10.5 4a6.5 6.5 0 1 0 4.02 11.61l4.43 4.44 1.06-1.06-4.44-4.43A6.5 6.5 0 0 0 10.5 4Zm0 1.5a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z',
  'host:sidebar-collapse': 'M4 5h16v14H4V5Zm2 2v10h4V7H6Zm6 0v10h6V7h-6Z',
  'host:sidebar-expand': 'M4 5h16v14H4V5Zm2 2v10h3V7H6Zm5 0v10h7V7h-7Z',
  'host:back': 'M15.4 5.4 8.8 12l6.6 6.6-1.4 1.4L6 12l8-8 1.4 1.4Z',
  reset: 'M12 5a7 7 0 1 1-6.32 4H3.5l3.25-3.25L10 9H7.8A5 5 0 1 0 12 7V5Z',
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
export const StatusBadge = ({ children, tone, ...rest }) => (
  <span data-tone={tone} {...rest}>{children}</span>
)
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
export const Select = ({ value, ...rest }) => <div data-select={value} {...rest} />
export const SelectionRail = ({ value, ...rest }) => <div data-rail={value} {...rest} />
export const Text = ({ as: Tag = 'span', children, ...rest }) => <Tag {...rest}>{children}</Tag>
export const Dialog = ({ open, children }) => (open ? <div role='dialog'>{children}</div> : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => (
  <div className='cx-menu-anchor'>
    {trigger}
    {open ? <div className={className} role={role} aria-label={ariaLabel}>{content}</div> : null}
  </div>
)
export const MarkdownEditor = React.forwardRef(({ value, onValueChange, ...rest }, ref) => (
  <textarea ref={ref} value={value ?? ''} onChange={e => onValueChange?.(e.currentTarget.value)} {...rest} />
))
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
import ${p('src/list-toolbar.css')}
import ${p('src/message-history.css')}
import ${p('src/message-interactions.css')}
import { ChatHeader } from ${p('src/chat-header.tsx')}
import { ConversationList } from ${p('src/conversation-list.tsx')}
import { emptyOrganizationState } from ${p('src/organization.ts')}
import { patchSessionSummaryList, projectionToSummary } from ${p('src/archived-sessions.ts')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const MODEL_TERRA = {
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
    model: MODEL_TERRA,
  },
]

const ACTIVE_REF = { providerId: 'aiden', remoteSessionId: 'sess-active-running' }
const SECOND_REF = { providerId: 'aiden', remoteSessionId: 'sess-second-idle' }
const THIRD_REF = { providerId: 'aiden', remoteSessionId: 'sess-third-idle' }
const FOURTH_REF = { providerId: 'aiden', remoteSessionId: 'sess-fourth-idle' }

const nowIso = offsetMin => new Date(Date.now() - offsetMin * 60_000).toISOString()

// Initial list snapshot simulates stale tasks.list response (no activeTurn / runState flags!).
const INITIAL_SESSIONS = [
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: ACTIVE_REF,
    hostId: 'codex-local',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
    cwd: '/Users/dev/cordisxmono',
    title: '统一顶部与侧边栏会话状态点',
    state: 'active',
    supportedControlActions: ['archive', 'rename-v1', 'fork'],
    updatedAt: nowIso(1),
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: SECOND_REF,
    hostId: 'codex-local',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
    cwd: '/Users/dev/cordisxmono',
    title: '排查侧边栏浮层层级遮挡问题与交互体验验证',
    state: 'active',
    supportedControlActions: ['archive', 'rename-v1', 'fork'],
    updatedAt: nowIso(22),
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: THIRD_REF,
    hostId: 'codex-local',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
    cwd: '/Users/dev/cordisxmono',
    title: '优化长对话滚动与目录定位',
    state: 'active',
    supportedControlActions: ['archive', 'rename-v1'],
    updatedAt: nowIso(45),
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: FOURTH_REF,
    hostId: 'codex-local',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
    cwd: '/Users/dev/cordisxmono',
    title: '检查多运行时工具输出折叠逻辑',
    state: 'active',
    supportedControlActions: ['archive'],
    updatedAt: nowIso(90),
  },
  ...Array.from({ length: 14 }, (_, idx) => ({
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'aiden', remoteSessionId: 'sess-extra-' + idx },
    hostId: 'codex-local',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
    cwd: '/Users/dev/cordisxmono',
    title: '历史任务记录 #' + (idx + 5),
    state: 'active',
    supportedControlActions: ['archive'],
    updatedAt: nowIso(120 + idx * 15),
  })),
]

function makeProjection(running) {
  return {
    ...INITIAL_SESSIONS[0],
    turns: [
      {
        id: 't-1',
        state: 'completed',
        items: [
          { id: 'u-1', kind: 'user-message', text: '去掉顶部进行中标签，并统一侧边栏和顶部的右下角状态点。' },
          { id: 'a-1', kind: 'assistant-message', text: '正在排查顶部状态标签、活跃会话同步链路以及侧边栏 hover 浮层层级问题。' },
        ],
      },
      {
        id: 't-2',
        state: running ? 'in-progress' : 'completed',
        items: [
          { id: 'u-2', kind: 'user-message', text: '请继续验证暗色和亮色模式下的渲染效果。' },
          ...(running ? [] : [{ id: 'a-2', kind: 'assistant-message', text: '验证通过，顶部与侧边栏状态点已完全同步。' }]),
        ],
      },
    ],
  }
}

const fakePlatform = {
  tasks: {
    control: async () => ({ ok: true, value: { action: 'restore', session: INITIAL_SESSIONS[0] } }),
  },
}

function HarnessApp() {
  const [sessions, setSessions] = useState(INITIAL_SESSIONS)
  const [running, setRunning] = useState(true)
  const [liveProjection, setLiveProjection] = useState(() => makeProjection(true))
  const [org] = useState(() => emptyOrganizationState())

  const updateRunningState = nextRunning => {
    const nextProj = makeProjection(nextRunning)
    setRunning(nextRunning)
    setLiveProjection(nextProj)
    setSessions(prev => patchSessionSummaryList(prev, projectionToSummary(nextProj), false))
  }

  window.__headerSidebarUx = {
    setTheme(theme) {
      document.documentElement.dataset.theme = theme
    },
    setRunning(nextRunning) {
      updateRunningState(nextRunning)
    },
    resetStaleList() {
      // Simulate a stale tasks.list response arriving while activeSessionProjection is still live.
      setSessions(INITIAL_SESSIONS)
    },
    getRunning() {
      return running
    },
  }

  const noop = () => {}
  const activeRun = running ? liveProjection.turns[1] : undefined

  return (
    <div className='cx-conversations' data-embedded='true'>
      <div className='cx-workspace'>
        <ConversationList
          t={t}
          sessions={sessions}
          activeSessionProjection={liveProjection}
          models={[MODEL_TERRA]}
          runtimeTargets={RUNTIME_TARGETS}
          org={org}
          selected={ACTIVE_REF}
          creating={false}
          filter=''
          busy={false}
          unavailable={false}
          hasMore={false}
          canCreate={true}
          canTaskControl={true}
          archivedOpen={false}
          onArchivedOpenChange={noop}
          headerActionsHosted={true}
          onFilterChange={noop}
          onSearchSubmit={noop}
          onLoadMore={noop}
          onOpenCreate={noop}
          onSelectSession={noop}
          onArchiveOrRestore={noop}
          onGroupModeChange={noop}
          onCreateGroupAndMove={noop}
          onRenameGroup={noop}
          onDeleteGroup={noop}
          onToggleSectionCollapsed={noop}
          onTogglePin={noop}
          onSetSessionGroup={noop}
          onSetSessionTags={noop}
          onMoveSession={noop}
          onMoveSessionByDelta={noop}
        />
        <main className='cx-chat-main'>
          <section className='cx-chat-pane'>
            <ChatHeader
              t={t}
              platform={fakePlatform}
              target={ACTIVE_REF}
              chat={liveProjection}
              runtime={{ runtimeId: 'codex', runtimeLabel: 'Codex' }}
              run={activeRun}
              supportedCapabilities={['tasks.control']}
              creationUnverified={false}
              hasOutstanding={false}
              busy={false}
              feedback=''
              org={org}
              onTogglePin={noop}
              resolveSessionLink={async () => 'http://127.0.0.1/sessions/aiden/sess-active-running'}
              work={async () => {}}
              read={async () => liveProjection}
              live={() => true}
              onFeedback={noop}
              onError={noop}
              onToggleTrace={noop}
            />
            <div className='cx-chat-log'>
              <div className='cx-log-inner'>
                <section className='cx-turn'>
                  <article className='cx-chat-message' data-role='user-message'>
                    <div className='cx-chat-bubble'>去掉顶部进行中标签，并统一侧边栏和顶部的右下角状态点。</div>
                  </article>
                  <article className='cx-chat-message' data-role='assistant-message'>
                    <div className='cx-chat-bubble'>
                      {running
                        ? '正在实时执行任务：顶部标题栏已移除冗余状态胶囊，左侧边栏与顶部运行图标右下角状态点同步为蓝点运行中状态。'
                        : '任务已完成：左侧边栏与顶部运行图标右下角状态点已同步切换为空闲就绪绿点。'}
                    </div>
                  </article>
                </section>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<HarnessApp />)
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
        --cx-surface: #17191d;
        --cx-surface-raised: #20242b;
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-text: #eef0f3;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(199, 204, 212, 0.12);
        --cx-danger: #f87171;
        --cx-warning: #fbbf24;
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
        --cx-danger: #dc2626;
        --cx-warning: #d97706;
        --cx-primary: #2563eb;
        --cx-focus: #2563eb;
        --cx-shadow: rgba(15, 23, 42, 0.2);
        background: #f8fafc;
        color: #18212f;
      }
      .cxr-ui-icon { display: inline-flex; align-items: center; justify-content: center; line-height: 0; width: 1em; height: 1em; }
      .cxr-ui-icon > svg { width: 100%; height: 100%; display: block; }
      .cx-conversations { width: 100vw; height: 100vh; background: var(--cx-surface); color: var(--cx-text); }
      .cx-header-quick-btn, .cx-header-menu-btn { border: 0; background: transparent; color: var(--cx-muted); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
      .cx-header-quick-btn:hover, .cx-header-menu-btn:hover { background: var(--cx-hover); color: var(--cx-text); }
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
          : (rel.endsWith('.js') || rel.endsWith('.mjs'))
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
      '--window-size=1180,720',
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
    width: 1180,
    height: 720,
    deviceScaleFactor: 2,
    mobile: false,
  })

  return { send, evalJson, close, exceptions }
}

test('Real Headless Chrome 2x Retina: header omits status pill, header & sidebar status dots unify, and portaled hover tooltip paints above row actions and adjacent rows', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome/Chromium binary not available in this environment')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-header-sidebar-ux-chrome-'))
  const profileDir = path.join(workDir, 'chrome-profile')
  let server
  let cdp

  try {
    const distDir = await buildHeaderSidebarUxHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, profileDir)

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${started.port}/` })
    await cdp.evalJson(`async () => {
      for (let i = 0; i < 60; i++) {
        if (window.__headerSidebarUx && document.querySelector('header.cx-pane-header') && document.querySelector('.cx-conversation-item')) {
          return true
        }
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error('Header/sidebar UX harness did not mount in time')
    }`)

    // 1 & 2: Inspect header (no status pill) and unified running status dot across header & active sidebar row
    // even when initial `sessions` list held a stale idle summary.
    const runningInspection = await cdp.evalJson(`async () => {
      const header = document.querySelector('header.cx-pane-header')
      const headerIcon = header?.querySelector('.cx-row-runtime-icon')
      const headerDot = headerIcon?.querySelector('.cx-row-status-dot')
      const activeSidebarRow = document.querySelector('.cx-conversation-row[aria-current="page"]')
      const sidebarIcon = activeSidebarRow?.querySelector('.cx-row-runtime-icon')
      const sidebarDot = sidebarIcon?.querySelector('.cx-row-status-dot')

      const dotStyle = el => {
        if (!el) return null
        const cs = getComputedStyle(el)
        return {
          width: cs.width,
          height: cs.height,
          right: cs.right,
          bottom: cs.bottom,
          backgroundImage: cs.backgroundImage,
          borderRadius: cs.borderRadius,
        }
      }

      return {
        hasHeaderStatus: Boolean(header?.querySelector('.cx-header-status')),
        hasHeaderBadge: Boolean(header?.querySelector('.cx-badge')),
        hasHeaderCopyLink: Boolean(header?.querySelector('[data-header-action="copy-link"]')),
        hasHeaderOpenNewTab: Boolean(header?.querySelector('[data-header-action="open-new-tab"], a[aria-label="在新标签页打开"]')),
        headerText: header?.textContent ?? '',
        headerTone: headerIcon?.getAttribute('data-status-tone') ?? null,
        headerAria: headerIcon?.getAttribute('aria-label') ?? null,
        headerTitle: headerIcon?.getAttribute('title') ?? null,
        headerAncestorTitle: headerIcon?.closest('[title]')?.getAttribute('title') ?? null,
        sidebarTone: sidebarIcon?.getAttribute('data-status-tone') ?? null,
        sidebarAria: sidebarIcon?.getAttribute('aria-label') ?? null,
        sidebarTitle: sidebarIcon?.getAttribute('title') ?? null,
        sidebarAncestorTitle: sidebarIcon?.closest('[title]')?.getAttribute('title') ?? null,
        headerDotStyle: dotStyle(headerDot),
        sidebarDotStyle: dotStyle(sidebarDot),
      }
    }`)

    assert.equal(runningInspection.hasHeaderStatus, false, 'ChatHeader must not render .cx-header-status')
    assert.equal(runningInspection.hasHeaderBadge, false, 'ChatHeader must not render .cx-badge pill')
    assert.equal(runningInspection.hasHeaderCopyLink, true, 'ChatHeader must keep copy-link quick action')
    assert.equal(runningInspection.hasHeaderOpenNewTab, false, 'ChatHeader must not render redundant open-new-tab link')
    assert.doesNotMatch(runningInspection.headerText, /进行中/u, 'ChatHeader must not show 进行中 pill text')
    assert.equal(runningInspection.headerTone, 'running')
    assert.equal(runningInspection.sidebarTone, 'running')
    assert.equal(runningInspection.headerAria, '运行时: Codex · 运行中')
    assert.equal(runningInspection.sidebarAria, '运行时: Codex · 运行中')
    assert.equal(runningInspection.headerTitle, null, 'header status icon must not set native title')
    assert.equal(runningInspection.headerAncestorTitle, null, 'header status icon must not inherit native title')
    assert.equal(runningInspection.sidebarTitle, null, 'sidebar status icon must not set native title')
    assert.equal(runningInspection.sidebarAncestorTitle, null, 'sidebar status icon must not inherit native title')
    assert.deepEqual(
      runningInspection.sidebarDotStyle,
      runningInspection.headerDotStyle,
      'Header and sidebar status dots must share identical geometry, position, and gradient styling',
    )

    // Verify stale tasks.list refresh while active session is running does NOT revert sidebar dot to idle.
    const afterStaleList = await cdp.evalJson(`async () => {
      window.__headerSidebarUx.resetStaleList()
      await new Promise(r => setTimeout(r, 80))
      const headerIcon = document.querySelector('header.cx-pane-header .cx-row-runtime-icon')
      const sidebarIcon = document.querySelector('.cx-conversation-row[aria-current="page"] .cx-row-runtime-icon')
      return {
        headerTone: headerIcon?.getAttribute('data-status-tone') ?? null,
        sidebarTone: sidebarIcon?.getAttribute('data-status-tone') ?? null,
      }
    }`)
    assert.equal(afterStaleList.headerTone, 'running')
    assert.equal(afterStaleList.sidebarTone, 'running')

    // Capture Dark + Light screenshots for (a) header without status pill + matching running status dots.
    const saveDir = process.env.SAVE_HEADER_SIDEBAR_UX_SCREENSHOTS_DIR
    if (saveDir) {
      await mkdir(saveDir, { recursive: true })
      await new Promise(r => setTimeout(r, 120))
      const darkUnified = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(
        path.join(saveDir, 'header-sidebar-unified-running-dark-2x.png'),
        Buffer.from(darkUnified.data, 'base64'),
      )

      await cdp.evalJson(`async () => {
        window.__headerSidebarUx.setTheme('light')
        await new Promise(r => setTimeout(r, 120))
        return true
      }`)
      const lightUnified = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(
        path.join(saveDir, 'header-sidebar-unified-running-light-2x.png'),
        Buffer.from(lightUnified.data, 'base64'),
      )

      await cdp.evalJson(`async () => {
        window.__headerSidebarUx.setTheme('dark')
        await new Promise(r => setTimeout(r, 80))
        return true
      }`)
    }

    // Verify transition running -> idle updates both header and sidebar dots in lockstep.
    const idleInspection = await cdp.evalJson(`async () => {
      window.__headerSidebarUx.setRunning(false)
      await new Promise(r => setTimeout(r, 80))
      const headerIcon = document.querySelector('header.cx-pane-header .cx-row-runtime-icon')
      const sidebarIcon = document.querySelector('.cx-conversation-row[aria-current="page"] .cx-row-runtime-icon')
      return {
        headerTone: headerIcon?.getAttribute('data-status-tone') ?? null,
        sidebarTone: sidebarIcon?.getAttribute('data-status-tone') ?? null,
        headerAria: headerIcon?.getAttribute('aria-label') ?? null,
        sidebarAria: sidebarIcon?.getAttribute('aria-label') ?? null,
      }
    }`)
    assert.equal(idleInspection.headerTone, 'idle')
    assert.equal(idleInspection.sidebarTone, 'idle')
    assert.equal(idleInspection.headerAria, '运行时: Codex · 空闲就绪')
    assert.equal(idleInspection.sidebarAria, '运行时: Codex · 空闲就绪')

    // Restore running state on row 1, then hover over row 2's runtime status icon so its tooltip overlaps
    // row 2's pin/archive/more action buttons AND row 3's title text below it!
    await cdp.evalJson(`async () => {
      window.__headerSidebarUx.setRunning(true)
      await new Promise(r => setTimeout(r, 80))
      return true
    }`)

    const targetCoords = await cdp.evalJson(`async () => {
      const items = [...document.querySelectorAll('.cx-conversation-item')]
      const icon = items[1]?.querySelector('.cx-row-runtime-icon')
      const r = icon?.getBoundingClientRect()
      return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null
    }`)
    assert.ok(targetCoords, 'expected second sidebar row runtime icon coordinates')

    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: targetCoords.x, y: targetCoords.y })
    await new Promise(r => setTimeout(r, 150))

    // Inspect stacking, portal parent, overlaps with row actions & next row, and pointer-event non-trapping!
    const tooltipInspection = await cdp.evalJson(`async () => {
      const tooltips = [...document.querySelectorAll('.cx-status-hover-tooltip')]
      const tip = tooltips[0] ?? null
      const items = [...document.querySelectorAll('.cx-conversation-item')]
      const hoveredActions = items[1]?.querySelector('.cx-row-actions')
      const nextRowTitle = items[2]?.querySelector('.cx-row-title')
      const tipRect = tip?.getBoundingClientRect() ?? null
      const actionsRect = hoveredActions?.getBoundingClientRect() ?? null
      const nextRowRect = nextRowTitle?.getBoundingClientRect() ?? null
      const cs = tip ? getComputedStyle(tip) : null

      const overlapCenter = (a, b) => {
        if (!a || !b) return null
        const left = Math.max(a.left, b.left)
        const right = Math.min(a.right, b.right)
        const top = Math.max(a.top, b.top)
        const bottom = Math.min(a.bottom, b.bottom)
        if (right <= left + 1 || bottom <= top + 1) return null
        return { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) }
      }

      const ptOverActions = overlapCenter(tipRect, actionsRect)
      const ptOverNextRow = overlapCenter(tipRect, nextRowRect)

      // 1. Confirm pointer-events: none allows hit-testing to pass through to underlying row controls.
      const passThroughActionsEl = ptOverActions ? document.elementFromPoint(ptOverActions.x, ptOverActions.y) : null
      const passThroughHitTooltip = Boolean(passThroughActionsEl && tip && tip.contains(passThroughActionsEl))

      // 2. Temporarily enable pointerEvents='auto' on tooltip to prove compositor paints tooltip STRICTLY ABOVE
      //    both .cx-row-actions (z-index: 2) AND the next .cx-conversation-item below!
      let topOverActions = null
      let topOverNextRow = null
      if (tip) {
        tip.style.pointerEvents = 'auto'
        if (ptOverActions) {
          const hit = document.elementFromPoint(ptOverActions.x, ptOverActions.y)
          topOverActions = Boolean(hit && tip.contains(hit))
        }
        if (ptOverNextRow) {
          const hit = document.elementFromPoint(ptOverNextRow.x, ptOverNextRow.y)
          topOverNextRow = Boolean(hit && tip.contains(hit))
        }
        tip.style.pointerEvents = ''
      }

      return {
        tooltipCount: tooltips.length,
        isBodyDirectChild: tip?.parentElement === document.body,
        portalAttr: tip?.getAttribute('data-status-tooltip-portal') ?? null,
        position: cs?.position ?? null,
        zIndex: cs?.zIndex ?? null,
        visibility: cs?.visibility ?? null,
        pointerEvents: cs?.pointerEvents ?? null,
        text: tip?.textContent ?? '',
        inViewport: Boolean(
          tipRect && tipRect.left >= 8 && tipRect.top >= 8
            && tipRect.right <= window.innerWidth - 8 && tipRect.bottom <= window.innerHeight - 8,
        ),
        hasOverlapWithActions: Boolean(ptOverActions),
        hasOverlapWithNextRow: Boolean(ptOverNextRow),
        passThroughHitTooltip,
        topOverActions,
        topOverNextRow,
      }
    }`)

    assert.equal(tooltipInspection.tooltipCount, 1, 'Exactly one status tooltip should be mounted')
    assert.equal(tooltipInspection.isBodyDirectChild, true, 'Status tooltip must portal directly into document.body')
    assert.equal(tooltipInspection.portalAttr, 'true')
    assert.equal(tooltipInspection.position, 'fixed')
    assert.equal(tooltipInspection.zIndex, '2147483614')
    assert.equal(tooltipInspection.visibility, 'visible')
    assert.equal(tooltipInspection.pointerEvents, 'none')
    assert.equal(tooltipInspection.inViewport, true, 'Tooltip must stay clamped inside viewport')
    assert.match(tooltipInspection.text, /空闲就绪/u)
    assert.match(tooltipInspection.text, /Codex/u)
    assert.equal(tooltipInspection.hasOverlapWithActions, true, 'Test setup must overlap row action buttons')
    assert.equal(tooltipInspection.hasOverlapWithNextRow, true, 'Test setup must overlap next sidebar row title')
    assert.equal(
      tooltipInspection.passThroughHitTooltip,
      false,
      'Tooltip must not trap pointer events with pointer-events: none',
    )
    assert.equal(
      tooltipInspection.topOverActions,
      true,
      'Portaled tooltip must stack strictly ABOVE row pin/archive/more action buttons',
    )
    assert.equal(
      tooltipInspection.topOverNextRow,
      true,
      'Portaled tooltip must stack strictly ABOVE the next sidebar row',
    )

    // Capture Dark + Light screenshots for (b) hovered sidebar tooltip cleanly floating above row actions & next row!
    if (saveDir) {
      const darkTip = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(
        path.join(saveDir, 'sidebar-tooltip-stacking-dark-2x.png'),
        Buffer.from(darkTip.data, 'base64'),
      )

      await cdp.evalJson(`async () => {
        window.__headerSidebarUx.setTheme('light')
        await new Promise(r => setTimeout(r, 80))
        return true
      }`)
      // Re-hover after theme switch so portal projects fresh light theme tokens.
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 300 })
      await new Promise(r => setTimeout(r, 60))
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: targetCoords.x, y: targetCoords.y })
      await new Promise(r => setTimeout(r, 150))
      const lightTip = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(
        path.join(saveDir, 'sidebar-tooltip-stacking-light-2x.png'),
        Buffer.from(lightTip.data, 'base64'),
      )
    }

    // Verify scrolling .cx-list-scroll dismisses the portal cleanly with zero leaked nodes!
    const afterScrollCount = await cdp.evalJson(`async () => {
      const scroller = document.querySelector('.cx-list-scroll')
      if (scroller) {
        scroller.scrollTop = 60
        scroller.dispatchEvent(new Event('scroll'))
      }
      await new Promise(r => setTimeout(r, 80))
      return document.querySelectorAll('.cx-status-hover-tooltip').length
    }`)
    assert.equal(afterScrollCount, 0, 'Scrolling sidebar list must dismiss tooltip cleanly')

    // Re-hover then move mouse away => zero leaked tooltip nodes!
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: targetCoords.x, y: targetCoords.y })
    await new Promise(r => setTimeout(r, 120))
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 360 })
    await new Promise(r => setTimeout(r, 120))
    const afterLeaveCount = await cdp.evalJson(
      `async () => document.querySelectorAll('.cx-status-hover-tooltip').length`,
    )
    assert.equal(afterLeaveCount, 0, 'Mouseleave must remove portaled tooltip with zero leaked DOM nodes')

    assert.deepEqual(cdp.exceptions, [], 'Headless Chrome must have zero uncaught runtime exceptions')
  } finally {
    await cdp?.close()
    if (server) {
      await new Promise(resolve => server.close(resolve))
    }
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
