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

async function buildChatHistoryErrorsHarness(workDir) {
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
export const MarkdownEditor = React.forwardRef(({ value, onValueChange, ...rest }, ref) => (
  <textarea ref={ref} value={value} onChange={e => onValueChange?.(e.currentTarget.value)} {...rest} />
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
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/conversation-list.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/composer.css')}
import ${p('src/message-history.css')}
import ${p('src/message-interactions.css')}
import ${p('src/chat-history-error.css')}
import ${p('src/toast-notifications.css')}
import { buildChatHistoryNotices } from ${p('src/chat-history-error.tsx')}
import { ChatHeader } from ${p('src/chat-header.tsx')}
import { ChatTurnList } from ${p('src/chat-turn-list.tsx')}
import { ChatStatusTray } from ${p('src/chat-status-tray.tsx')}
import { ComposerFileTray } from ${p('src/composer-file-tray.tsx')}
import { CreationNotices } from ${p('src/creation-notices.tsx')}
import { OverviewCreatePane } from ${p('src/overview-create-pane.tsx')}
import { ToastViewport, clearAllToasts } from ${p('src/toast-notifications.tsx')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const SESSION_REF = { providerId: 'openai', remoteSessionId: 'sess-history-err-01' }
const SAMPLE_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', modelId: 'gpt-5.4' },
  hostId: 'codex-local',
  label: 'gpt-5.4',
  isDefault: true,
  features: ['creation-settings/v1'],
}
const CHAT = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: SESSION_REF,
  title: 'CordisX 对话历史错误展示验证',
  state: 'active',
  model: { providerId: 'openai', modelId: 'gpt-5.4' },
  hostId: 'codex-local',
  cwd: '/workspace/cordisx',
  turns: [
    {
      id: 'turn-1',
      state: 'completed',
      items: [
        {
          id: 'item-u1',
          kind: 'user-message',
          text: '请帮我核对当前工作区的发布清单并确认构建产物是否已同步。',
        },
        {
          id: 'item-a1',
          kind: 'assistant-message',
          text: '已完成本地依赖检查，当前仅剩最后一步需要写入权限确认。',
        },
      ],
    },
    {
      id: 'turn-2',
      state: 'failed',
      items: [
        {
          id: 'item-u2',
          kind: 'user-message',
          text: '继续执行受限写入并提交版本标签。',
        },
      ],
    },
  ],
}

function HarnessApp() {
  const [mode, setMode] = useState('chat')
  const [sidebarError, setSidebarError] = useState('')
  const [sessionError, setSessionError] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [rejections, setRejections] = useState([])
  const [createError, setCreateError] = useState('')
  const [createPending, setCreatePending] = useState(false)
  const [failedAttempt, setFailedAttempt] = useState(undefined)
  const [refreshCount, setRefreshCount] = useState(0)
  const [releaseCount, setReleaseCount] = useState(0)
  const [dismissNoticeCount, setDismissNoticeCount] = useState(0)
  const logRef = useRef(null)

  const fakeBook = {
    data: {
      draft: { text: '', note: '' },
      receipt,
      queue: [],
      continuation: null,
    },
  }
  const fakePlatform = {
    tasks: { control: async () => ({ ok: true, value: { action: 'restore', session: CHAT } }) },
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

  const historyNotices = buildChatHistoryNotices({
    t,
    error: sessionError,
    receipt,
    busy: false,
    onRefresh: () => setRefreshCount(c => c + 1),
    onReleaseReceipt: () => {
      setReleaseCount(c => c + 1)
      setReceipt(null)
    },
    onDismissError: () => setSessionError(''),
  })

  window.__historyErrorHarness = {
    triggerChatHistoryErrors() {
      setMode('chat')
      setSessionError('本次操作未获授权。')
      setReceipt({
        id: 'rcpt-unconfirmed-1',
        action: 'send',
        state: 'dispatching',
        draft: { text: '继续执行受限写入并提交版本标签。', note: '' },
      })
    },
    triggerPreSendFileRejection() {
      setRejections([{ name: 'oversized-archive.png', reason: 'file-too-large' }])
    },
    triggerCreatePaneError() {
      setMode('create')
      setCreatePending(true)
      setCreateError('本次操作未获授权。')
      setFailedAttempt({
        messageText: '帮我新建一个跨运行时排查会话',
        note: '',
        attachmentNames: ['diagnostic.log'],
      })
    },
    clearAll() {
      setMode('chat')
      setSidebarError('')
      setSessionError('')
      setReceipt(null)
      setRejections([])
      setCreateError('')
      setCreatePending(false)
      setFailedAttempt(undefined)
      clearAllToasts()
    },
    getCounts() {
      return { refreshCount, releaseCount, dismissNoticeCount }
    },
    setTheme(theme) {
      document.documentElement.dataset.theme = theme
    },
  }

  return (
    <div className='cx-conversations' data-embedded='true'>
      <div className='cx-workspace'>
        <aside className='cx-chat-list'>
          <CreationNotices t={t} error={sidebarError} />
          <div className='cx-list-scroll' style={{ padding: '10px 10px' }}>
            <div className='cx-group-header' data-testid='pinned-heading'>
              <span className='cx-group-title'>置顶</span>
            </div>
            <div
              className='cx-session-card'
              data-testid='sidebar-first-card'
              style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--cx-hover)', marginTop: 6 }}
            >
              <div style={{ fontWeight: 600, fontSize: 13 }}>CordisX 对话历史错误展示验证</div>
              <div style={{ fontSize: 12, opacity: 0.65, marginTop: 2 }}>GPT-5.4 · 刚刚</div>
            </div>
            <div className='cx-session-card' style={{ padding: '10px 12px', borderRadius: 10, marginTop: 4 }}>
              <div style={{ fontWeight: 500, fontSize: 13 }}>多运行时插件回归验证</div>
              <div style={{ fontSize: 12, opacity: 0.65, marginTop: 2 }}>Claude Code · 3 分钟前</div>
            </div>
          </div>
        </aside>
        <div className='cx-chat-main'>
          {mode === 'create'
            ? (
              <OverviewCreatePane
                t={t}
                showExpandListButton={false}
                models={[SAMPLE_MODEL]}
                sessions={[]}
                runtimeTargets={[]}
                providerFilter='openai'
                setProviderFilter={() => {}}
                chosen={JSON.stringify(['codex-local', 'openai', 'gpt-5.4'])}
                setChosen={() => {}}
                selectedModel={SAMPLE_MODEL}
                choices={{ effort: '', mcp: 'default', names: '' }}
                setChoices={() => {}}
                cwd='/workspace/cordisx'
                setCwd={() => {}}
                draft={{ text: '帮我新建一个跨运行时排查会话', note: '' }}
                onDraftChange={() => {}}
                filesController={dummyFilesController}
                busy={false}
                pending={createPending}
                canCreateAndSend={true}
                createError={createError}
                failedAttempt={failedAttempt}
                onDismissCreateError={() => {
                  setCreateError('')
                  setFailedAttempt(undefined)
                }}
                onRefreshPendingCreation={() => setRefreshCount(c => c + 1)}
                onAckPendingCreation={() => setCreatePending(false)}
                onExpandList={() => {}}
                onReturnToList={() => {}}
                onCancel={() => setMode('chat')}
                onSend={() => {}}
              />
            )
            : (
              <section className='cx-chat-pane'>
                <ChatHeader
                  t={t}
                  platform={fakePlatform}
                  target={SESSION_REF}
                  chat={CHAT}
                  supportedCapabilities={[]}
                  creationUnverified={false}
                  hasOutstanding={Boolean(receipt)}
                  busy={false}
                  error={sessionError}
                  feedback=''
                  unsupportedQuestion={false}
                  work={async fn => { await fn() }}
                  read={async () => CHAT}
                  live={() => true}
                  onFeedback={() => {}}
                  onError={() => {}}
                />
                <div className='cx-chat-stage'>
                  <ChatTurnList
                    t={t}
                    chat={CHAT}
                    error={sessionError}
                    historyNotices={historyNotices}
                    logRef={logRef}
                    busy={false}
                    onScrollStickChange={() => {}}
                    onCopyMessage={() => {}}
                    onQuoteMessage={() => {}}
                    onCommentMessage={() => {}}
                  />
                </div>
                <div className='cx-composer-dock' data-testid='composer-dock'>
                  <div className='cx-composer-inner'>
                    <ChatStatusTray
                      t={t}
                      platform={fakePlatform}
                      documents={{}}
                      book={fakeBook}
                      runtimeTargets={[]}
                      running={false}
                      busy={false}
                      canRestoreStashedDraft={false}
                      work={async fn => { await fn() }}
                      read={async () => CHAT}
                      live={() => true}
                      onResetPendingSelection={() => {}}
                      onDraftSync={() => {}}
                      onRestoreStashedDraft={() => {}}
                      onError={() => {}}
                    />
                    <ComposerFileTray
                      t={t}
                      files={[]}
                      sendEvaluation={{ allowed: true, incompatibleFileIds: [] }}
                      rejections={rejections}
                      busy={false}
                      onRemoveFile={() => {}}
                      onDismissNotices={() => {
                        setDismissNoticeCount(c => c + 1)
                        setRejections([])
                      }}
                    />
                    <div
                      className='cx-composer-box'
                      style={{
                        padding: '12px 14px',
                        minHeight: 74,
                        border: '1px solid var(--cx-border)',
                        borderRadius: 16,
                      }}
                    >
                      <div style={{ opacity: 0.55, fontSize: 14 }}>输入消息，按 ⌘/Ctrl + Enter 发送…</div>
                    </div>
                  </div>
                </div>
              </section>
            )}
        </div>
      </div>
      <ToastViewport dismissLabel={t('attach.staged.dismiss')} />
    </div>
  )
}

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
        --cx-surface-raised: #ffffff;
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
      .cx-conversations { width: 100vw; height: 100vh; background: var(--cx-surface); color: var(--cx-text); }
      .cx-group-title { font-size: 12px; font-weight: 600; color: var(--cx-muted); padding: 4px 6px; }
      .cx-header-quick-btn, .cx-pane-header button { background: transparent; border: 0; color: inherit; width: 30px; height: 30px; display: inline-flex; align-items: center; justify-content: center; border-radius: 6px; cursor: pointer; }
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
  const pageTarget = targets.find(t => t.type === 'page') ?? targets[0]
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

test('Real Headless Chrome 2x Retina: chat/turn errors render cleanly inside .cx-log-inner with zero Toasts, while pre-send file rejection uses floating Toast with 0.0px shift', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome/Chromium binary not available in this environment')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-history-errors-chrome-'))
  const profileDir = path.join(workDir, 'chrome-profile')
  let server
  let cdp

  try {
    const distDir = await buildChatHistoryErrorsHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, profileDir)

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${started.port}/` })
    await cdp.evalJson(`async () => {
      for (let i = 0; i < 60; i++) {
        if (window.__historyErrorHarness && document.querySelector('[data-testid="pinned-heading"]')) return true
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error('Harness did not mount in time')
    }`)

    const measure = `async () => {
      const rect = sel => {
        const el = document.querySelector(sel)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { top: r.top, left: r.left, width: r.width, height: r.height, bottom: r.bottom, right: r.right }
      }
      const userBubbles = [...document.querySelectorAll('.cx-log-inner .cx-chat-message[data-role="user-message"]')]
      const lastUser = userBubbles.at(-1)?.getBoundingClientRect() ?? null
      const historyErrors = [...document.querySelectorAll('.cx-chat-log .cx-log-inner .cx-history-error')].map(el => {
        const r = el.getBoundingClientRect()
        return {
          id: el.dataset.historyErrorId,
          tone: el.dataset.tone,
          role: el.getAttribute('role'),
          message: el.querySelector('.cx-history-error-message')?.textContent ?? '',
          actions: [...el.querySelectorAll('.cx-history-error-btn')].map(b => b.textContent),
          hasDismiss: !!el.querySelector('.cx-history-error-dismiss'),
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          width: r.width,
        }
      })
      const toasts = [...document.querySelectorAll('.cx-toast-card')].map(card => ({
        tone: card.dataset.toastTone,
        message: card.querySelector('.cx-toast-message')?.textContent ?? '',
      }))
      return {
        pinned: rect('[data-testid="pinned-heading"]'),
        firstCard: rect('[data-testid="sidebar-first-card"]'),
        header: rect('header.cx-pane-header'),
        log: rect('.cx-chat-log'),
        composer: rect('[data-testid="composer-dock"]'),
        lastUser: lastUser ? { top: lastUser.top, bottom: lastUser.bottom, left: lastUser.left, right: lastUser.right } : null,
        historyErrors,
        toasts,
        inlineNoticeCount: document.querySelectorAll('.cx-notice').length,
      }
    }`

    const baseline = await cdp.evalJson(measure)
    assert.equal(baseline.historyErrors.length, 0)
    assert.equal(baseline.toasts.length, 0)
    assert.equal(baseline.inlineNoticeCount, 0)

    // 1. Trigger session permission error + unconfirmed turn receipt inside ChatPane.
    await cdp.evalJson(`async () => {
      window.__historyErrorHarness.triggerChatHistoryErrors()
      await new Promise(r => setTimeout(r, 220))
      return true
    }`)
    const withHistoryErrors = await cdp.evalJson(measure)

    assert.equal(withHistoryErrors.inlineNoticeCount, 0, 'Must have ZERO inline .cx-notice banners')
    assert.equal(withHistoryErrors.toasts.length, 0, 'Chat/turn errors must NOT push duplicate floating Toasts')
    assert.equal(
      withHistoryErrors.historyErrors.length,
      2,
      'Expected receipt + permission error entries in .cx-log-inner',
    )
    assert.equal(withHistoryErrors.historyErrors[0].tone, 'warning')
    assert.match(withHistoryErrors.historyErrors[0].message, /上次请求结果待核对/u)
    assert.deepEqual(withHistoryErrors.historyErrors[0].actions, ['刷新核对', '已核对记录，解除暂停'])
    assert.equal(withHistoryErrors.historyErrors[1].tone, 'error')
    assert.equal(withHistoryErrors.historyErrors[1].role, 'alert')
    assert.match(withHistoryErrors.historyErrors[1].message, /本次操作未获授权/u)
    assert.equal(withHistoryErrors.historyErrors[1].hasDismiss, true)

    // Both error entries sit directly below the user's latest message bubble inside .cx-chat-log .cx-log-inner!
    assert.ok(withHistoryErrors.lastUser, 'Expected user message bubble in history')
    for (const entry of withHistoryErrors.historyErrors) {
      assert.ok(
        entry.top >= withHistoryErrors.lastUser.bottom,
        `History error (${entry.top}) must sit below the latest user bubble (${withHistoryErrors.lastUser.bottom})`,
      )
      assert.ok(
        entry.bottom <= withHistoryErrors.composer.top,
        `History error (${entry.bottom}) must sit above composer (${withHistoryErrors.composer.top})`,
      )
    }

    // Sidebar, header, and composer suffer 0.0px layout shift!
    for (const key of ['pinned', 'firstCard', 'header', 'composer']) {
      assert.equal(withHistoryErrors[key].top, baseline[key].top, `${key}.top must not shift`)
      assert.equal(withHistoryErrors[key].height, baseline[key].height, `${key}.height must not shift`)
    }

    // Save crisp 2x Retina Dark & Light screenshots showing errors inside conversation history below user bubble.
    const saveDir = process.env.SAVE_HISTORY_ERROR_SCREENSHOTS_DIR
    if (saveDir) {
      await mkdir(saveDir, { recursive: true })
      const darkShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(
        path.join(saveDir, 'chat-history-errors-dark-2x.png'),
        Buffer.from(darkShot.data, 'base64'),
      )

      await cdp.evalJson(`async () => {
        window.__historyErrorHarness.setTheme('light')
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        return true
      }`)
      const lightShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(
        path.join(saveDir, 'chat-history-errors-light-2x.png'),
        Buffer.from(lightShot.data, 'base64'),
      )

      await cdp.evalJson(`async () => {
        window.__historyErrorHarness.setTheme('dark')
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        return true
      }`)
    }

    // 2. Interactive recovery & dismiss inside .cx-log-inner.
    await cdp.evalJson(`async () => {
      document.querySelector('.cx-history-error[data-tone="error"] .cx-history-error-dismiss')?.click()
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      const unlockBtn = [...document.querySelectorAll('.cx-history-error-btn')]
        .find(btn => btn.textContent?.includes('已核对记录，解除暂停'))
      unlockBtn?.click()
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    }`)
    const afterResolve = await cdp.evalJson(measure)
    const countsAfterResolve = await cdp.evalJson(`async () => window.__historyErrorHarness.getCounts()`)
    assert.equal(afterResolve.historyErrors.length, 0, 'Dismiss + unlock must clear history error entries')
    assert.equal(countsAfterResolve.releaseCount, 1)

    // 3. Tier 2: pre-send file validation rejection triggers floating Toast with exact 0.0px layout shift.
    const beforeToast = await cdp.evalJson(measure)
    await cdp.evalJson(`async () => {
      window.__historyErrorHarness.triggerPreSendFileRejection()
      await new Promise(r => setTimeout(r, 200))
      return true
    }`)
    const afterToast = await cdp.evalJson(measure)
    assert.equal(afterToast.inlineNoticeCount, 0)
    assert.equal(afterToast.toasts.length, 1, 'Pre-send file validation rejection must surface via floating Toast')
    assert.equal(afterToast.toasts[0].tone, 'error')
    assert.match(afterToast.toasts[0].message, /oversized-archive\.png/u)
    for (const key of ['pinned', 'firstCard', 'header', 'log', 'composer']) {
      assert.equal(afterToast[key].top, beforeToast[key].top, `Toast caused ${key}.top layout shift`)
      assert.equal(afterToast[key].height, beforeToast[key].height, `Toast caused ${key}.height layout shift`)
    }
    await cdp.evalJson(`async () => {
      document.querySelector('.cx-toast-dismiss')?.click()
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    }`)
    const countsAfterToastDismiss = await cdp.evalJson(`async () => window.__historyErrorHarness.getCounts()`)
    assert.equal(countsAfterToastDismiss.dismissNoticeCount, 1)

    // 4. New Chat creation error + pending check renders inside .cx-create-pane .cx-chat-log .cx-log-inner with zero Toasts!
    await cdp.evalJson(`async () => {
      window.__historyErrorHarness.triggerCreatePaneError()
      await new Promise(r => setTimeout(r, 200))
      return true
    }`)
    const createPaneMeasure = await cdp.evalJson(measure)
    assert.equal(createPaneMeasure.inlineNoticeCount, 0)
    assert.equal(createPaneMeasure.toasts.length, 0, 'New Chat creation errors must NOT push Toast spam')
    assert.equal(createPaneMeasure.historyErrors.length, 2)
    assert.ok(createPaneMeasure.lastUser, 'Attempted user message bubble must appear in create history canvas')
    assert.ok(
      createPaneMeasure.historyErrors[0].top >= createPaneMeasure.lastUser.bottom,
      'Create pane error must render directly below user attempted message bubble',
    )

    assert.deepEqual(cdp.exceptions, [], 'Zero runtime exceptions allowed in Chrome')
  } finally {
    if (cdp) await cdp.close()
    if (server) await new Promise(resolve => server.close(() => resolve()))
    await rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {})
  }
})
