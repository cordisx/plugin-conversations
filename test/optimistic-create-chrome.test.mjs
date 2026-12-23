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
export const Icon = ({ name, className, ...rest }) => (
  <svg className={className} data-icon={name} viewBox='0 0 16 16' fill='none' {...rest}>
    <circle cx='8' cy='8' r='5' stroke='currentColor' strokeWidth='1.4' />
  </svg>
)
export const StatusBadge = ({ children, ...rest }) => (
  <span className='cx-badge' {...rest}>{children}</span>
)
export const EmptyState = ({ title, description, action, children }) => (
  <div className='cx-empty-state'><div>{title}</div><div>{description}</div>{action}{children}</div>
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
export const MarkdownViewer = ({ source }) => (
  <div className='cx-markdown-shim'>{String(source ?? '')}</div>
)
export const MarkdownEditor = React.forwardRef(({ value = '', onValueChange, onChange, ...rest }, ref) => {
  React.useImperativeHandle(ref, () => ({
    focus: () => {},
    getSelection: () => ({ start: 0, end: 0 }),
    setSelection: () => {},
  }))
  return (
    <textarea
      value={value}
      onChange={e => {
        onValueChange?.(e.currentTarget.value)
        onChange?.(e.currentTarget.value)
      }}
      {...rest}
    />
  )
})
`,
    'utf8',
  )

  const harnessSource = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { OverviewPage } from ${p('src/overview-page.tsx')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const ARK_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'ark', modelId: 'ark-deepseek-v4.1-flash-1017' },
  hostId: 'codex-local',
  label: 'ark-deepseek-v4.1-flash-1017',
  isDefault: true,
  features: ['creation-settings/v1', 'configure-idle-model/v1'],
}

const GPT_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', modelId: 'gpt-6.1-sol' },
  hostId: 'codex-local',
  label: 'gpt-6.1-sol',
  features: ['creation-settings/v1', 'configure-idle-model/v1', 'reasoning-effort/high', 'reasoning-effort/medium'],
}

const EXISTING_SESSION = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', remoteSessionId: 'sess-existing-1' },
  hostId: 'codex-local',
  runtimeId: 'codex',
  runtimeLabel: 'Codex',
  model: { providerId: 'openai', modelId: 'gpt-6.1-sol' },
  cwd: '/workspace/cordisx',
  title: '历史参考会话',
  state: 'active',
  createdAt: '2026-12-09T09:00:00.000Z',
  updatedAt: '2026-12-09T09:10:00.000Z',
}

const rows = new Map()
const documents = {
  async load(id) {
    return rows.has(id)
      ? { status: 'loaded', snapshot: structuredClone(rows.get(id)) }
      : { status: 'missing' }
  },
  async replace({ documentId, expectedRevision, schemaVersion, value }) {
    if ((rows.get(documentId)?.revision ?? 0) !== expectedRevision) return { status: 'conflict' }
    const snapshot = { revision: expectedRevision + 1, schemaVersion, value: structuredClone(value) }
    rows.set(documentId, snapshot)
    return { status: 'accepted', snapshot }
  },
}

let createGateResolve = null
let failNextCreateWith = null
let createCount = 0
let submitCount = 0
const createdSessions = []
const callbackErrors = []
const createdTurnsById = new Map()

const platform = {
  status: () => ({
    mode: 'ready',
    hostId: 'codex-local',
    supportedCapabilities: [
      'models.read',
      'tasks.catalog.read',
      'tasks.read',
      'tasks.create',
      'turns.submit',
      'tasks.control',
    ],
  }),
  models: {
    async list() {
      return { ok: true, value: { models: [ARK_MODEL, GPT_MODEL] } }
    },
    async listRuntimeTargets() {
      return {
        ok: true,
        value: {
          contract: 'cordisx.platform-runtime-catalog/v1',
          schemaVersion: 1,
          targets: [
            { runtimeId: 'codex', runtimeLabel: 'Codex', serviceId: 'ark', serviceLabel: '火山方舟', model: ARK_MODEL },
            { runtimeId: 'codex', runtimeLabel: 'Codex', serviceId: 'openai', serviceLabel: 'Codex 官方', model: GPT_MODEL },
          ],
        },
      }
    },
  },
  tasks: {
    async list() {
      return { ok: true, value: { sessions: [...createdSessions, EXISTING_SESSION] } }
    },
    async create(input) {
      createCount += 1
      if (failNextCreateWith) {
        const code = failNextCreateWith
        failNextCreateWith = null
        return { ok: false, error: { code } }
      }
      await new Promise(resolve => {
        createGateResolve = resolve
      })
      const session = {
        contract: 'cordisx.platform-session/v1',
        schemaVersion: 1,
        ref: { providerId: input.model.providerId, remoteSessionId: 'sess-created-' + createCount },
        hostId: 'codex-local',
        runtimeId: 'codex',
        runtimeLabel: 'Codex',
        model: input.model,
        cwd: input.cwd ?? '/workspace/cordisx',
        title: '验证乐观创建与模型同步',
        state: 'active',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      createdSessions.unshift(session)
      return { ok: true, value: { status: 'created', session, settingsStatus: 'applied' } }
    },
    async read({ session }) {
      const turns = createdTurnsById.get(session.remoteSessionId) ?? []
      // Deliberately return modelId: 'unknown' on newly created session to prove exact creation model is preserved!
      const isCreated = session.remoteSessionId.startsWith('sess-created-')
      return {
        ok: true,
        value: {
          contract: 'cordisx.platform-session/v1',
          schemaVersion: 1,
          ref: session,
          hostId: 'codex-local',
          runtimeId: 'codex',
          runtimeLabel: 'Codex',
          model: isCreated
            ? { providerId: session.providerId, modelId: 'unknown' }
            : { providerId: 'openai', modelId: 'gpt-6.1-sol' },
          cwd: '/workspace/cordisx',
          title: isCreated ? '验证乐观创建与模型同步' : '历史参考会话',
          state: 'active',
          turns,
        },
      }
    },
    async readIfAuthorized(input) {
      return platform.tasks.read(input)
    },
  },
  turns: {
    async submit({ session, message }) {
      submitCount += 1
      const turn = {
        id: 'turn-' + submitCount,
        state: 'in-progress',
        items: [{ id: 'u-' + submitCount, kind: 'user-message', text: message }],
      }
      createdTurnsById.set(session.remoteSessionId, [turn])
      return { ok: true, value: { session, turnId: turn.id } }
    },
  },
}

window.__TEST_API__ = {
  resolveCreate: () => {
    const fn = createGateResolve
    createGateResolve = null
    if (fn) fn()
  },
  failNextCreate: code => {
    failNextCreateWith = code
  },
  getCounts: () => ({ createCount, submitCount }),
  getCallbackErrors: () => [...callbackErrors],
}

createRoot(document.getElementById('root')).render(
  <div className='cx-conversations' data-embedded='true'>
    <OverviewPage
      t={t}
      platform={platform}
      documents={documents}
      embedded
      onCreateError={msg => callbackErrors.push(msg)}
    />
  </div>,
)
`

  await writeFile(entryPath, harnessSource, 'utf8')
  await viteBuild({
    root: workDir,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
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
html,body,#root{margin:0;padding:0;width:100%;height:100vh;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",system-ui,sans-serif}
.cx-conversations{
  --cx-surface:#17191d;--cx-surface-raised:#1f2329;--cx-hover:rgba(255,255,255,.07);
  --cx-text:#e6edf3;--cx-muted:#8b949e;--cx-border:rgba(240,246,252,.12);
  --cx-primary:#4f8ff7;--cx-focus:#4f8ff7;
  background:var(--cx-surface);color:var(--cx-text);height:100vh;
}
.cx-markdown-shim{white-space:pre-line;line-height:1.65;font-size:14px}
button{font:inherit}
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
        const ct = rel.endsWith('.js') || rel.endsWith('.mjs')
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
      '--window-size=1280,800',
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
    width: 1280,
    height: 800,
    deviceScaleFactor: 2,
    mobile: false,
  })
  const loaded = waitForEvent('Page.loadEventFired')
  await send('Page.navigate', { url })
  await loaded

  const evalJson = async expression => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? 'Eval failed')
    }
    return res.result.value
  }

  const capturePng = async filePath => {
    const res = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(filePath, Buffer.from(res.data, 'base64'))
  }

  const close = async () => {
    try {
      ws.close()
    } catch {
      // ignore
    }
    try {
      proc.kill('SIGTERM')
    } catch {
      // ignore
    }
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL')
        } catch {
          // ignore
        }
        resolve()
      }, 3_000)
      proc.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  return { evalJson, capturePng, exceptions, close }
}

test(
  'Real headless Chrome (2x Retina): optimistic New Chat creation with gpt-6.1-sol and zero PendingTargetBar / index-0 fallback',
  { timeout: 60_000 },
  async t => {
    const chromeBin = findChromeBinary()
    if (!chromeBin) {
      t.skip('No Chrome/Chromium binary available on this host')
      return
    }
    const workDir = await mkdtemp(path.join(tmpdir(), 'cx-optimistic-create-chrome-'))
    const userDataDir = path.join(workDir, 'profile')
    let server
    let cdp
    try {
      const distDir = await buildChromeHarness(workDir)
      const started = await startStaticServer(distDir)
      server = started.server
      cdp = await launchChromeCdp(chromeBin, userDataDir, started.url)

      // 1. Open New Chat, select provider OpenAI + model gpt-6.1-sol, enter prompt, and click Send while tasks.create is pending.
      const optimisticSnapshot = await cdp.evalJson(`(async () => {
        const waitFor = async (fn, label, timeout = 8000) => {
          const deadline = Date.now() + timeout
          while (Date.now() < deadline) {
            const val = fn()
            if (val) return val
            await new Promise(r => setTimeout(r, 25))
          }
          throw new Error('Timed out waiting for: ' + label + ' | url=' + location.href + ' | html=' + document.documentElement.innerHTML.slice(0, 300))
        }
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))

        await waitFor(
          () => Array.from(document.querySelectorAll('.cx-chat-list .cx-row-title'))
            .some(el => (el.textContent || '').includes('历史参考会话')),
          'Initial catalog sessions loaded',
        )
        const newChatBtn = await waitFor(
          () => document.querySelector('button[aria-label="新建对话"]'),
          'New Chat button',
        )
        newChatBtn.click()
        await waitFrames()

        // Wait until catalog has loaded and provider button is enabled, then switch ark -> Codex 官方 (gpt-6.1-sol)
        const providerBtn = await waitFor(
          () => {
            const btn = document.querySelector('button.cx-trigger-icon-only[aria-label^="提供方"]')
            return btn && !btn.disabled ? btn : null
          },
          'Enabled Provider button',
        )
        providerBtn.click()
        await waitFrames()
        const openaiOpt = await waitFor(
          () => Array.from(document.querySelectorAll('[role="menuitem"], [role="option"], button'))
            .find(el => (el.textContent || '').includes('Codex 官方') || (el.textContent || '').includes('openai')),
          'Codex 官方 option',
        )
        openaiOpt.click()
        await waitFrames()

        const modelBeforeSend = await waitFor(
          () => {
            const label = document.querySelector('.cx-model-trigger-label')
            return label && (label.textContent || '').includes('gpt-6.1-sol') ? label.textContent.trim() : null
          },
          'gpt-6.1-sol model label in create composer',
        )

        const textarea = await waitFor(() => document.querySelector('textarea[aria-label="消息"]'), 'Create textarea')
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
        setter.call(textarea, '验证乐观创建与模型同步\\n请直接给出确认结果')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
        await waitFrames()

        const sendBtn = await waitFor(
          () => {
            const btn = document.querySelector('button.cx-composer-send')
            return btn && !btn.disabled ? btn : null
          },
          'Enabled Send button',
        )
        sendBtn.click()
        await waitFrames()

        const optimisticPane = await waitFor(
          () => document.querySelector('[data-optimistic-create-pane="true"]'),
          'Optimistic active chat pane',
        )
        const fullText = document.body.innerText
        return {
          modelBeforeSend,
          hasOptimisticPane: Boolean(optimisticPane),
          headerTitle: optimisticPane.querySelector('.cx-pane-title')?.textContent?.trim() ?? '',
          userBubbleText: optimisticPane.querySelector('.cx-chat-bubble')?.textContent?.trim() ?? '',
          thinkingText: optimisticPane.querySelector('.cx-optimistic-thinking')?.textContent?.trim() ?? '',
          composerModelLabel: optimisticPane.querySelector('.cx-model-trigger-label')?.textContent?.trim() ?? '',
          workspaceBadgeText: optimisticPane.querySelector('.cx-composer-subcard')?.textContent?.trim() ?? '',
          sidebarHasOptimisticCard: Array.from(document.querySelectorAll('.cx-chat-list .cx-row-title'))
            .some(el => (el.textContent || '').includes('验证乐观创建与模型同步')),
          hasCheckCreationBox: fullText.includes('创建结果待核对'),
          hasPendingTargetBar: Boolean(document.querySelector('.cx-pending-target-bar'))
            || fullText.includes('下次发送将应用设置')
            || fullText.includes('恢复当前会话'),
          hasArkFallback: (optimisticPane.querySelector('.cx-model-trigger-label')?.textContent ?? '')
            .includes('ark-deepseek-v4.1-flash-1017'),
        }
      })()`)

      assert.equal(optimisticSnapshot.hasOptimisticPane, true)
      assert.equal(optimisticSnapshot.headerTitle, '验证乐观创建与模型同步')
      assert.match(optimisticSnapshot.userBubbleText, /验证乐观创建与模型同步/)
      assert.equal(optimisticSnapshot.thinkingText, '思考中')
      assert.match(optimisticSnapshot.composerModelLabel, /gpt-6\.1-sol/)
      assert.match(optimisticSnapshot.workspaceBadgeText, /cordisx/)
      assert.equal(optimisticSnapshot.sidebarHasOptimisticCard, true)
      assert.equal(optimisticSnapshot.hasCheckCreationBox, false)
      assert.equal(optimisticSnapshot.hasPendingTargetBar, false)
      assert.equal(optimisticSnapshot.hasArkFallback, false)

      if (process.env.CAPTURE_DIR) {
        await mkdir(process.env.CAPTURE_DIR, { recursive: true })
        await cdp.capturePng(path.join(process.env.CAPTURE_DIR, '01-optimistic-create-stage.png'))
      }

      // 2. Resolve tasks.create -> ChatPane mounts & receives tasks.read with modelId: 'unknown' -> must keep gpt-6.1-sol cleanly!
      const resolvedSnapshot = await cdp.evalJson(`(async () => {
        const waitFor = async (fn, label, timeout = 8000) => {
          const deadline = Date.now() + timeout
          while (Date.now() < deadline) {
            const val = fn()
            if (val) return val
            await new Promise(r => setTimeout(r, 25))
          }
          throw new Error('Timed out waiting for: ' + label + ' | url=' + location.href + ' | html=' + document.documentElement.innerHTML.slice(0, 300))
        }
        window.__TEST_API__.resolveCreate()
        const realPane = await waitFor(
          () => {
            const pane = document.querySelector('.cx-chat-pane:not([data-optimistic-create-pane="true"])')
            const label = pane?.querySelector('.cx-model-trigger-label')?.textContent?.trim() ?? ''
            return pane && label ? { pane, label } : null
          },
          'Real ChatPane with hydrated composer model pill',
        )
        // Wait an extra tick to ensure ChatPane mount tasks.read (returning modelId: 'unknown') has settled.
        await new Promise(r => setTimeout(r, 150))
        const pane = document.querySelector('.cx-chat-pane:not([data-optimistic-create-pane="true"])')
        const fullText = document.body.innerText
        return {
          modelLabel: pane.querySelector('.cx-model-trigger-label')?.textContent?.trim() ?? '',
          userBubbleCount: pane.querySelectorAll('.cx-chat-message[data-role="user-message"]').length,
          userBubbleText: pane.querySelector('.cx-chat-message[data-role="user-message"] .cx-chat-bubble')?.textContent?.trim() ?? '',
          hasPendingTargetBar: Boolean(document.querySelector('.cx-pending-target-bar'))
            || fullText.includes('下次发送将应用设置')
            || fullText.includes('恢复当前会话'),
          hasCheckCreationBox: fullText.includes('创建结果待核对'),
          counts: window.__TEST_API__.getCounts(),
        }
      })()`)

      assert.match(resolvedSnapshot.modelLabel, /gpt-6\.1-sol/)
      assert.doesNotMatch(resolvedSnapshot.modelLabel, /ark-deepseek-v4\.1-flash-1017/)
      assert.equal(resolvedSnapshot.userBubbleCount, 1)
      assert.match(resolvedSnapshot.userBubbleText, /验证乐观创建与模型同步/)
      assert.equal(resolvedSnapshot.hasPendingTargetBar, false)
      assert.equal(resolvedSnapshot.hasCheckCreationBox, false)
      assert.deepEqual(resolvedSnapshot.counts, { createCount: 1, submitCount: 1 })

      if (process.env.CAPTURE_DIR) {
        await cdp.capturePng(path.join(process.env.CAPTURE_DIR, '02-resolved-chat-pane-model-preserved.png'))
      }

      // 3. Definite failure stays as a standalone retryable conversation instance and leaves New Chat completely unblocked!
      const failedInstanceSnapshot = await cdp.evalJson(`(async () => {
        const waitFor = async (fn, label, timeout = 8000) => {
          const deadline = Date.now() + timeout
          while (Date.now() < deadline) {
            const val = fn()
            if (val) return val
            await new Promise(r => setTimeout(r, 25))
          }
          throw new Error('Timed out waiting for: ' + label + ' | url=' + location.href + ' | html=' + document.documentElement.innerHTML.slice(0, 300))
        }
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))

        document.querySelector('button[aria-label="新建对话"]').click()
        await waitFrames()
        const textarea = await waitFor(() => document.querySelector('textarea[aria-label="消息"]'), 'Create textarea')
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
        setter.call(textarea, '失败回滚测试草稿')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
        await waitFrames()

        window.__TEST_API__.failNextCreate('permission-denied')
        document.querySelector('button.cx-composer-send').click()
        await waitFor(
          () => document.querySelector('[data-optimistic-create-pane="true"][data-optimistic-status="failed"]'),
          'Failed standalone optimistic conversation pane',
        )
        await waitFrames()
        const historyErrorCount = document.querySelectorAll('[data-optimistic-create-pane="true"] .cx-history-error').length
        const retryText = document.querySelector('[data-optimistic-create-pane="true"]')?.innerText ?? ''

        // Clicking New Chat opens a clean, unblocked New Chat composer immediately.
        document.querySelector('button[aria-label="新建对话"]').click()
        await waitFor(() => document.querySelector('.cx-create-pane'), 'Clean New Chat pane after failure')
        await waitFrames()
        return {
          historyErrorCount,
          hasRetryButton: retryText.includes('重试创建'),
          hasDeleteButton: retryText.includes('删除'),
          newChatDraft: document.querySelector('.cx-create-pane textarea[aria-label="消息"]')?.value ?? '',
          newChatHasPendingBanner: document.body.innerText.includes('创建结果待核对'),
          sidebarInlineNoticeCount: document.querySelectorAll('.cx-chat-list .cx-notice').length,
        }
      })()`)

      assert.equal(failedInstanceSnapshot.historyErrorCount, 1)
      assert.equal(failedInstanceSnapshot.hasRetryButton, true)
      assert.equal(failedInstanceSnapshot.hasDeleteButton, true)
      assert.equal(failedInstanceSnapshot.newChatDraft, '')
      assert.equal(failedInstanceSnapshot.newChatHasPendingBanner, false)
      assert.equal(failedInstanceSnapshot.sidebarInlineNoticeCount, 0)
      assert.deepEqual(cdp.exceptions, [])
    } catch (err) {
      if (cdp?.exceptions?.length) {
        console.error('CDP exceptions:', JSON.stringify(cdp.exceptions, null, 2))
      }
      throw err
    } finally {
      if (cdp) await cdp.close()
      if (server) await new Promise(resolve => server.close(() => resolve()))
      await rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => undefined)
    }
  },
)
