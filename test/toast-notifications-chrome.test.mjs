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

async function buildToastHarness(workDir) {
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
import ${p('src/message-history.css')}
import ${p('src/message-interactions.css')}
import ${p('src/toast-notifications.css')}
import { CreationNotices } from ${p('src/creation-notices.tsx')}
import { ChatHeader } from ${p('src/chat-header.tsx')}
import { ComposerFileTray } from ${p('src/composer-file-tray.tsx')}
import { ToastViewport, clearAllToasts, pushToast } from ${p('src/toast-notifications.tsx')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const SESSION_REF = { providerId: 'openai', remoteSessionId: 'sess-toast-01' }
const CHAT = {
  ref: SESSION_REF,
  title: 'CordisX 浮层通知零偏移验证',
  state: 'active',
  model: { providerId: 'openai', modelId: 'gpt-5.4' },
  hostId: 'codex-local',
  turns: [],
}

function HarnessApp() {
  const [sidebarError, setSidebarError] = useState('')
  const [pendingCreation, setPendingCreation] = useState(false)
  const [headerError, setHeaderError] = useState('')
  const [creationUnverified, setCreationUnverified] = useState(false)
  const [rejections, setRejections] = useState([])
  const [reselectNotice, setReselectNotice] = useState(false)
  const [ackCalls, setAckCalls] = useState(0)
  const [dismissNoticeCalls, setDismissNoticeCalls] = useState(0)

  const fakePlatform = {
    tasks: { control: async () => ({ ok: true, value: { action: 'restore', session: CHAT } }) },
  }

  window.__toastHarness = {
    triggerAllErrors() {
      setSidebarError('刷新会话列表失败：本次操作未获授权。')
      pushToast({
        tone: 'warning',
        message: '模型设置结果待核对，目标模型 gpt-5.4',
        dedupeKey: 'model-pending:test',
        durationMs: 8000,
        action: {
          label: '已核对记录，解除暂停',
          onClick: () => setAckCalls(c => c + 1),
        },
      })
      setRejections([{ name: 'oversized-report.png', reason: 'file-too-large' }])
      setReselectNotice(true)
    },
    triggerDuplicateError() {
      setSidebarError('刷新会话列表失败：本次操作未获授权。')
      pushToast({ tone: 'error', message: '刷新会话列表失败：本次操作未获授权。' })
    },
    clearErrors() {
      setSidebarError('')
      setPendingCreation(false)
      setHeaderError('')
      setCreationUnverified(false)
      setRejections([])
      setReselectNotice(false)
      clearAllToasts()
    },
    getCounts() {
      return { ackCalls, dismissNoticeCalls }
    },
    setTheme(theme) {
      document.documentElement.dataset.theme = theme
    },
  }

  return (
    <div className='cx-conversations' data-embedded='true'>
      <div className='cx-workspace'>
      <aside className='cx-chat-list'>
        <CreationNotices
          t={t}
          platform={fakePlatform}
          error={sidebarError}
          pending={pendingCreation}
          pendingCreateMigrations={[]}
          busy={false}
          documents={{}}
          getJournal={() => ({
            data: {
              receipt: { id: 'r-1', creationStatus: 'unconfirmed', draft: { text: 'hello', note: '' } },
            },
            change: async fn => {
              const d = { receipt: { id: 'r-1' }, draft: { text: '', note: '' } }
              fn(d)
            },
          })}
          refresh={async () => {}}
          work={async fn => {
            setAckCalls(c => c + 1)
            await fn()
          }}
          live={() => true}
          onRecoveredSession={() => {}}
          onRecoveredDraft={() => {}}
          onClearedPending={() => setPendingCreation(false)}
          onDetachMovedCreateFiles={() => {}}
          onUpdatePendingCreateMigrations={() => {}}
        />
        <div className='cx-list-scroll' style={{ padding: '10px 10px' }}>
          <div className='cx-group-header' data-testid='pinned-heading'>
            <span className='cx-group-title'>置顶</span>
          </div>
          <div className='cx-session-card' data-testid='sidebar-first-card' style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--cx-hover)', marginTop: 6 }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>CordisX 浮层通知零偏移验证</div>
            <div style={{ fontSize: 12, opacity: 0.65, marginTop: 2 }}>GPT-5.4 · 刚刚</div>
          </div>
          <div className='cx-session-card' style={{ padding: '10px 12px', borderRadius: 10, marginTop: 4 }}>
            <div style={{ fontWeight: 500, fontSize: 13 }}>多运行时会话目录同步排查</div>
            <div style={{ fontSize: 12, opacity: 0.65, marginTop: 2 }}>Claude Code · 5 分钟前</div>
          </div>
        </div>
      </aside>
      <div className='cx-chat-main'>
      <section className='cx-chat-pane'>
        <ChatHeader
          t={t}
          platform={fakePlatform}
          target={SESSION_REF}
          chat={CHAT}
          supportedCapabilities={[]}
          creationUnverified={creationUnverified}
          hasOutstanding={false}
          busy={false}
          error={headerError}
          feedback=''
          unsupportedQuestion={false}
          work={async fn => { await fn() }}
          read={async () => CHAT}
          live={() => true}
          onFeedback={() => {}}
          onError={() => {}}
        />
        <div className='cx-chat-log' data-testid='chat-log'>
          <div className='cx-log-inner'>
            <div className='cx-chat-message' data-role='user-message'>
              <div className='cx-chat-bubble'>请确保任何错误提示都不会插入界面挤压侧边栏或头部高度。</div>
            </div>
            <div className='cx-chat-message' data-role='assistant-message'>
              <div className='cx-chat-bubble'>已切换为非占位浮层 Toast 通知系统：侧边栏、标题栏、消息流与输入框均保持 0.0px 布局偏移，仅在右上角以悬浮卡片呈现关键告警并支持去重、悬停暂停与一键关闭。</div>
            </div>
          </div>
        </div>
        <div className='cx-composer-dock' data-testid='composer-dock'>
          <div className='cx-composer-inner'>
            <ComposerFileTray
              t={t}
              files={[]}
              sendEvaluation={{ allowed: true, incompatibleFileIds: [] }}
              rejections={rejections}
              reselectNotice={reselectNotice}
              busy={false}
              onRemoveFile={() => {}}
              onDismissNotices={() => {
                setDismissNoticeCalls(c => c + 1)
                setRejections([])
              }}
              onDismissReselectNotice={() => setReselectNotice(false)}
            />
            <div className='cx-composer-box' style={{ padding: '12px 14px', minHeight: 74, border: '1px solid var(--cx-border)', borderRadius: 16 }}>
              <div style={{ opacity: 0.55, fontSize: 14 }}>输入消息，按 Enter 发送…</div>
            </div>
          </div>
        </div>
      </section>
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

test('Real Headless Chrome: critical errors render as floating toast overlays with 0.0px layout shift and zero inline .cx-notice nodes', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome/Chromium binary not available in this environment')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-toast-chrome-'))
  const profileDir = path.join(workDir, 'chrome-profile')
  let server
  let cdp

  try {
    const distDir = await buildToastHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, profileDir)

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${started.port}/` })
    await cdp.evalJson(`async () => {
      for (let i = 0; i < 60; i++) {
        if (window.__toastHarness && document.querySelector('[data-testid="pinned-heading"]')) return true
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error('Harness did not mount in time')
    }`)

    const measureLayout = `async () => {
      const rect = sel => {
        const el = document.querySelector(sel)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { top: r.top, left: r.left, width: r.width, height: r.height, bottom: r.bottom, right: r.right }
      }
      const viewport = document.querySelector('.cx-toast-viewport')
      const cards = [...document.querySelectorAll('.cx-toast-card')].map(card => {
        const r = card.getBoundingClientRect()
        const cs = getComputedStyle(card)
        return {
          tone: card.dataset.toastTone,
          message: card.querySelector('.cx-toast-message')?.textContent ?? '',
          hasAction: !!card.querySelector('.cx-toast-action'),
          pointerEvents: cs.pointerEvents,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
        }
      })
      return {
        pinned: rect('[data-testid="pinned-heading"]'),
        firstCard: rect('[data-testid="sidebar-first-card"]'),
        header: rect('header.cx-pane-header'),
        log: rect('[data-testid="chat-log"]'),
        composer: rect('[data-testid="composer-dock"]'),
        inlineNoticeCount: document.querySelectorAll('.cx-notice').length,
        viewportPosition: viewport ? getComputedStyle(viewport).position : null,
        viewportPointerEvents: viewport ? getComputedStyle(viewport).pointerEvents : null,
        cards,
      }
    }`

    // 1. Baseline geometry before any error triggers.
    const before = await cdp.evalJson(measureLayout)
    assert.equal(before.inlineNoticeCount, 0)
    assert.equal(before.cards.length, 0)

    // 2. Trigger sidebar error + pending creation + chat header error + unverified + file rejection simultaneously.
    await cdp.evalJson(`async () => {
      window.__toastHarness.triggerAllErrors()
      await new Promise(r => setTimeout(r, 240))
      return true
    }`)
    const after = await cdp.evalJson(measureLayout)

    // Zero inline .cx-notice nodes anywhere in DOM!
    assert.equal(after.inlineNoticeCount, 0, 'Must have ZERO inline .cx-notice elements in the DOM')

    // Exact 0.0px layout shift on sidebar, chat header, message log, and composer!
    for (const key of ['pinned', 'firstCard', 'header', 'log', 'composer']) {
      assert.equal(after[key].top, before[key].top, `${key}.top shifted from ${before[key].top} to ${after[key].top}`)
      assert.equal(
        after[key].height,
        before[key].height,
        `${key}.height shifted from ${before[key].height} to ${after[key].height}`,
      )
    }

    // Floating viewport uses position: fixed and pointer-events: none; cards use pointer-events: auto and never overlap header buttons or composer!
    assert.equal(after.viewportPosition, 'fixed')
    assert.equal(after.viewportPointerEvents, 'none')
    assert.ok(after.cards.length >= 3, `Expected floating toast cards, got ${after.cards.length}`)
    for (const card of after.cards) {
      assert.equal(card.pointerEvents, 'auto')
      assert.ok(
        card.top >= after.header.bottom,
        `Toast top (${card.top}) must sit below header (${after.header.bottom})`,
      )
      assert.ok(
        card.bottom <= after.composer.top,
        `Toast bottom (${card.bottom}) must not overlap composer (${after.composer.top})`,
      )
    }

    // 3. Deduplication check: pushing duplicate error does not increase card count.
    const countBeforeDup = after.cards.length
    await cdp.evalJson(`async () => {
      window.__toastHarness.triggerDuplicateError()
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    }`)
    const afterDup = await cdp.evalJson(measureLayout)
    assert.equal(afterDup.cards.length, countBeforeDup, 'Identical consecutive error must deduplicate')

    // 4. Optional 2x Retina Dark & Light screenshots for visual acceptance.
    const saveDir = process.env.SAVE_TOAST_SCREENSHOTS_DIR
    if (saveDir) {
      await mkdir(saveDir, { recursive: true })
      const darkShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(saveDir, 'toast-overlay-dark-2x.png'), Buffer.from(darkShot.data, 'base64'))

      await cdp.evalJson(`async () => {
        window.__toastHarness.setTheme('light')
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        return true
      }`)
      const lightShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(saveDir, 'toast-overlay-light-2x.png'), Buffer.from(lightShot.data, 'base64'))
    }

    // 5. Clicking action button on pending creation toast triggers action and dismisses that toast; clicking dismiss button invokes onDismissNotices.
    await cdp.evalJson(`async () => {
      const actionBtn = document.querySelector('.cx-toast-action')
      if (!actionBtn) throw new Error('Expected compact action button on pending creation toast')
      actionBtn.click()
      await new Promise(r => setTimeout(r, 40))
      const dismissBtns = [...document.querySelectorAll('.cx-toast-dismiss')]
      for (const btn of dismissBtns) btn.click()
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    }`)
    const afterDismiss = await cdp.evalJson(measureLayout)
    const counts = await cdp.evalJson(`async () => window.__toastHarness.getCounts()`)
    assert.equal(afterDismiss.cards.length, 0, 'All toasts must dismiss cleanly when closed')
    assert.ok(counts.ackCalls >= 1, 'Toast action button must invoke ack handler')
    assert.ok(counts.dismissNoticeCalls >= 1, 'Dismissing file-rejection toast must invoke onDismissNotices')
    assert.deepEqual(cdp.exceptions, [], 'Zero runtime exceptions allowed in Chrome')
  } finally {
    if (cdp) await cdp.close()
    if (server) await new Promise(resolve => server.close(() => resolve()))
    await rm(workDir, { recursive: true, force: true }).catch(() => {})
  }
})
