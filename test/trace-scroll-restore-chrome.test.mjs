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
  <svg className={className} viewBox='0 0 16 16' fill='none' {...rest}>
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
export const MarkdownViewer = ({ source }) => (
  <div className='cx-markdown-shim'>{String(source ?? '')}</div>
)
export const MarkdownEditor = React.forwardRef(({ value = '', onChange, ...rest }, ref) => {
  React.useImperativeHandle(ref, () => ({
    focus: () => {},
    getSelection: () => ({ start: 0, end: 0 }),
    setSelection: () => {},
  }))
  return <textarea value={value} onChange={e => onChange?.(e.currentTarget.value)} {...rest} />
})
`,
    'utf8',
  )

  const harnessSource = `
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/message-history.css')}
import ${p('src/session-timeline.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/trace-analytics.css')}
import ${p('src/trace-waterfall.css')}
import ${p('src/trace-overview.css')}
import ${p('src/trace-overview-dashboard.css')}
import ${p('src/trace-timing-breakdown.css')}
import ${p('src/trace-waterfall-gaps.css')}
import { ChatPane } from ${p('src/chat-pane.tsx')}
import { HISTORY_ACTIVITY_CONTRACT_V1 } from ${p('src/history-activity.ts')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const MODELS = [
  {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', modelId: 'gpt-5.4' },
    hostId: 'codex-local',
    label: 'GPT-5.4',
    features: ['configure-idle-model/v1', 'creation-settings/v1'],
  },
]

function makeTurn(index) {
  const start = Date.UTC(2026, 11, 9, 10, index, 0)
  return {
    id: 'turn-' + index,
    state: 'completed',
    createdAt: new Date(start).toISOString(),
    completedAt: new Date(start + 12_000).toISOString(),
    items: [
      {
        id: 'user-' + index,
        kind: 'user-message',
        createdAt: new Date(start).toISOString(),
        text: '第 ' + index + ' 轮用户提问：请分析日志滚动定位并在关闭 Trace 后保持准确位置。',
      },
      {
        id: 'tool-' + index,
        kind: 'tool',
        createdAt: new Date(start + 2_000).toISOString(),
        text: 'command: git log -n ' + index + '\\nOutput:\\ncommit ' + index + ' ok',
        activity: {
          contract: HISTORY_ACTIVITY_CONTRACT_V1,
          schemaVersion: 1,
          kind: 'tool',
          state: 'completed',
          name: 'functions / exec',
          exitCode: 0,
        },
      },
      {
        id: 'assistant-' + index,
        kind: 'assistant-message',
        createdAt: new Date(start + 8_000).toISOString(),
        text: [
          '第 ' + index + ' 轮回复：已完成详细排查与状态确认。',
          '这里包含多行上下文说明以确保消息列表拥有充足的真实滚动高度。',
          '检查项 A：打开 Trace 前记录当前 scrollTop、scrollHeight、clientHeight 与 atBottom。',
          '检查项 B：关闭 Trace 时在 useLayoutEffect 中同步恢复滚动位置并防止误触发历史分页。',
        ].join('\\n\\n'),
      },
    ],
  }
}

const TARGET = { providerId: 'openai', remoteSessionId: 'sess-trace-scroll-1' }

function buildSession(turns) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: TARGET,
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/workspace/cordisx',
    title: 'Trace Scroll Restore Verification',
    state: 'active',
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:20:00.000Z',
    hasOlderTurns: true,
    nextBeforeCursor: 'cursor-older-1',
    totalTurnCount: turns.length + 10,
    turns,
  }
}

function Harness() {
  const [syncSeq, setSyncSeq] = useState(0)
  const turnsRef = useRef(Array.from({ length: 16 }, (_, idx) => makeTurn(idx + 1)))
  const olderRequestsRef = useRef(0)

  const platformRef = useRef(null)
  if (!platformRef.current) {
    platformRef.current = {
      status: () => ({
        hostId: 'codex-local',
        mode: 'local',
        supportedCapabilities: ['tasks.read', 'tasks.control', 'turns.submit', 'turns.control'],
      }),
      tasks: {
        read: async req => {
          if (req && req.beforeCursor) {
            olderRequestsRef.current += 1
            if (req.beforeCursor === 'cursor-older-1') {
              const backfillTurns = Array.from({ length: 84 }, (_, idx) => makeTurn(idx - 83))
              return {
                ok: true,
                value: {
                  ...buildSession(backfillTurns),
                  hasOlderTurns: true,
                  nextBeforeCursor: 'cursor-older-2',
                  totalTurnCount: 140,
                },
              }
            }
            return {
              ok: true,
              value: {
                ...buildSession([makeTurn(-84)]),
                hasOlderTurns: false,
                nextBeforeCursor: undefined,
                totalTurnCount: 140,
              },
            }
          }
          return {
            ok: true,
            value: buildSession(turnsRef.current),
          }
        },
        control: async () => ({ ok: false, error: { code: 'unsupported' } }),
      },
    }
  }

  const docsRef = useRef(null)
  if (!docsRef.current) {
    const store = new Map()
    docsRef.current = {
      load: async id => {
        const snap = store.get(id)
        return snap ? { status: 'loaded', snapshot: snap } : { status: 'missing' }
      },
      save: async (id, value, revision) => {
        const next = { schemaVersion: 1, revision: (revision ?? 0) + 1, value }
        store.set(id, next)
        return { status: 'saved', snapshot: next }
      },
    }
  }

  window.__TEST_API__ = {
    getOlderRequests: () => olderRequestsRef.current,
    appendTurnAndRefresh: () => {
      const nextIndex = turnsRef.current.length + 1
      turnsRef.current = [...turnsRef.current, makeTurn(nextIndex)]
      setSyncSeq(n => n + 1)
      return nextIndex
    },
  }

  return (
    <div className='cx-conversations' data-embedded='true' data-cordisx-app-theme='light'>
      <div className='cx-chat-main'>
        <ChatPane
          t={t}
          platform={platformRef.current}
          documents={docsRef.current}
          target={TARGET}
          models={MODELS}
          externalSyncSeq={syncSeq}
          updateSummary={() => {}}
        />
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
html,body,#root{margin:0;padding:0;width:100%;height:100vh;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",system-ui,sans-serif}
.cx-conversations{
  --cx-surface:#ffffff;--cx-surface-raised:#f7f8fa;--cx-hover:rgba(15,23,42,.06);
  --cx-text:#1b1f24;--cx-muted:#57606a;--cx-border:rgba(15,23,42,.13);
  --cx-primary:#2667d4;--cx-focus:#2667d4;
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
      '--window-size=1024,680',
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
    width: 1024,
    height: 680,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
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

  return { evalJson, close, exceptions }
}

const chromeBin = findChromeBinary()

test(
  'Headless Chrome: Trace panel toggle preserves at-bottom, mid-page scrollTop=420, and does not fight locate-step jumps',
  { skip: !chromeBin },
  async t => {
    const workDir = await mkdtemp(path.join(tmpdir(), 'cx-trace-scroll-restore-'))
    const userDataDir = path.join(workDir, 'chrome-profile')
    let server
    let cdp
    try {
      const distDir = await buildChromeHarness(workDir)
      const started = await startStaticServer(distDir)
      server = started.server
      cdp = await launchChromeCdp(chromeBin, userDataDir, started.url)

      // Wait for ChatPane to finish initial read (latest window, zero eager backfill) pinned at bottom with older sentinel active.
      const initial = await cdp.evalJson(`new Promise((resolve, reject) => {
        const deadline = Date.now() + 8000
        const check = () => {
          const log = document.querySelector('.cx-chat-log')
          const traceBtn = document.querySelector('button[aria-label="Trace 分析"]')
          const turns = document.querySelectorAll('.cx-turn')
          const sentinel = document.querySelector('.cx-older-turns-sentinel')
          if (log && traceBtn && sentinel && turns.length >= 16 && log.scrollHeight > log.clientHeight + 800) {
            resolve({
              scrollTop: log.scrollTop,
              scrollHeight: log.scrollHeight,
              clientHeight: log.clientHeight,
              distFromBottom: log.scrollHeight - log.clientHeight - log.scrollTop,
              turnCount: turns.length,
              olderRequests: window.__TEST_API__.getOlderRequests(),
            })
            return
          }
          if (Date.now() > deadline) return reject(new Error('Timed out waiting for chat log'))
          setTimeout(check, 25)
        }
        check()
      })`)

      assert.ok(initial.distFromBottom <= 1, `expected initial scroll at bottom, got ${initial.distFromBottom}px`)
      assert.equal(initial.olderRequests, 0)

      // 1. At-bottom case: open Trace -> close via Trace button -> still at exact bottom & no spurious older-turn load.
      const afterBottomToggle = await cdp.evalJson(`(async () => {
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const btn = document.querySelector('button[aria-label="Trace 分析"]')
        btn.click()
        await waitFrames()
        const traceOpen = Boolean(document.querySelector('.cx-trace-stage[data-trace-open="true"]'))
        const logWhileOpen = Boolean(document.querySelector('.cx-chat-log'))
        document.querySelector('button[aria-label="Trace 分析"]').click()
        await waitFrames()
        await new Promise(r => setTimeout(r, 40))
        const log = document.querySelector('.cx-chat-log')
        const distAfterBtn = log.scrollHeight - log.clientHeight - log.scrollTop
        const scrollTopAfterBtn = log.scrollTop

        // Also verify closing via header breadcrumb link preserves bottom.
        document.querySelector('button[aria-label="Trace 分析"]').click()
        await waitFrames()
        document.querySelector('.cx-header-breadcrumb-link').click()
        await waitFrames()
        await new Promise(r => setTimeout(r, 40))
        const log2 = document.querySelector('.cx-chat-log')
        const distAfterBreadcrumb = log2.scrollHeight - log2.clientHeight - log2.scrollTop

        // Append a new turn to prove stickBottom stayed true.
        window.__TEST_API__.appendTurnAndRefresh()
        await new Promise(r => setTimeout(r, 80))
        await waitFrames()
        const distAfterAppend = log2.scrollHeight - log2.clientHeight - log2.scrollTop
        return {
          traceOpen,
          logWhileOpen,
          scrollTopAfterBtn,
          distAfterBtn,
          distAfterBreadcrumb,
          distAfterAppend,
          turnCount: document.querySelectorAll('.cx-turn').length,
          olderRequests: window.__TEST_API__.getOlderRequests(),
        }
      })()`)

      assert.equal(afterBottomToggle.traceOpen, true)
      assert.equal(afterBottomToggle.logWhileOpen, false)
      assert.ok(
        afterBottomToggle.distAfterBtn <= 1,
        `at-bottom case must stay <= 1px from bottom after button close, got ${afterBottomToggle.distAfterBtn}`,
      )
      assert.ok(
        afterBottomToggle.distAfterBreadcrumb <= 1,
        `at-bottom case must stay <= 1px from bottom after breadcrumb close, got ${afterBottomToggle.distAfterBreadcrumb}`,
      )
      assert.ok(
        afterBottomToggle.distAfterAppend <= 1,
        `stickBottom must remain true after closing Trace (appended turn dist=${afterBottomToggle.distAfterAppend})`,
      )
      assert.equal(afterBottomToggle.turnCount, initial.turnCount + 1)
      assert.equal(
        afterBottomToggle.olderRequests,
        initial.olderRequests,
        'closing Trace from bottom must not trigger older-turn load',
      )

      // 2. Mid-page case: scroll to scrollTop=420 -> open Trace -> close Trace -> scrollTop===420 (<= 1px) & stickBottom=false.
      const afterMidPageToggle = await cdp.evalJson(`(async () => {
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const log = document.querySelector('.cx-chat-log')
        log.scrollTop = 420
        log.dispatchEvent(new Event('scroll'))
        await waitFrames()
        const beforeOpenTop = log.scrollTop

        document.querySelector('button[aria-label="Trace 分析"]').click()
        await waitFrames()
        document.querySelector('button[aria-label="Trace 分析"]').click()
        await waitFrames()
        await new Promise(r => setTimeout(r, 40))

        const restoredLog = document.querySelector('.cx-chat-log')
        const afterCloseTop = restoredLog.scrollTop

        // Append another turn to prove stickBottom stayed false (does not yank reader to bottom).
        window.__TEST_API__.appendTurnAndRefresh()
        await new Promise(r => setTimeout(r, 80))
        await waitFrames()
        const afterAppendTop = restoredLog.scrollTop

        return {
          beforeOpenTop,
          afterCloseTop,
          afterAppendTop,
          olderRequests: window.__TEST_API__.getOlderRequests(),
        }
      })()`)

      assert.ok(Math.abs(afterMidPageToggle.beforeOpenTop - 420) <= 1)
      assert.ok(
        Math.abs(afterMidPageToggle.afterCloseTop - 420) <= 1,
        `mid-page scrollTop must restore to 420 (<= 1px), got ${afterMidPageToggle.afterCloseTop}`,
      )
      assert.ok(
        Math.abs(afterMidPageToggle.afterAppendTop - 420) <= 1,
        `stickBottom must stay false after mid-page restore, got ${afterMidPageToggle.afterAppendTop}`,
      )
      assert.equal(afterMidPageToggle.olderRequests, initial.olderRequests)

      // 3. Locate-step case: from bottom, open Trace -> Timeline -> select Turn #2 tool step -> click 在对话中定位 -> scrolls to Turn #2.
      const afterLocateStep = await cdp.evalJson(`(async () => {
        const waitFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const log = document.querySelector('.cx-chat-log')
        log.scrollTop = log.scrollHeight
        log.dispatchEvent(new Event('scroll'))
        await waitFrames()
        const bottomBeforeLocate = log.scrollTop

        document.querySelector('button[aria-label="Trace 分析"]').click()
        await waitFrames()

        const timelineTab = Array.from(document.querySelectorAll('button[role="tab"]'))
          .find(el => (el.textContent ?? '').includes('时间线'))
        if (!timelineTab) throw new Error('Timeline tab not found')
        timelineTab.click()
        await waitFrames()

        const stepRow = document.querySelector('[data-wf-step-id="tool-2"]')
        if (!stepRow) throw new Error('Waterfall row for tool-2 not found')
        stepRow.click()
        await waitFrames()

        const locateBtn = document.querySelector('button[data-wf-locate="true"]')
        if (!locateBtn) throw new Error('Locate button not found')
        const locateLabel = (locateBtn.textContent ?? '').trim()
        locateBtn.click()
        await waitFrames()
        await waitFrames()
        await new Promise(r => setTimeout(r, 80))

        const traceStillOpen = Boolean(document.querySelector('.cx-trace-stage[data-trace-open="true"]'))
        const afterLog = document.querySelector('.cx-chat-log')
        const turn2 = afterLog.querySelector('[data-turn-id="turn-2"]')
        const logRect = afterLog.getBoundingClientRect()
        const turn2Rect = turn2.getBoundingClientRect()
        const turn2Visible = turn2Rect.bottom > logRect.top && turn2Rect.top < logRect.bottom

        return {
          locateLabel,
          traceStillOpen,
          bottomBeforeLocate,
          scrollTopAfterLocate: afterLog.scrollTop,
          turn2Visible,
          turn2TopRelative: Math.round(turn2Rect.top - logRect.top),
          highlightedTurn: turn2.getAttribute('data-highlighted'),
        }
      })()`)

      assert.equal(afterLocateStep.locateLabel, '在对话中定位')
      assert.equal(afterLocateStep.traceStillOpen, false, 'locate-step must close Trace')
      assert.equal(afterLocateStep.turn2Visible, true, 'targeted turn-2 must be scrolled into viewport')
      assert.ok(
        afterLocateStep.scrollTopAfterLocate < afterLocateStep.bottomBeforeLocate - 600,
        `locate-step must jump to turn-2 (scrollTop=${afterLocateStep.scrollTopAfterLocate}) instead of restoring old bottom (${afterLocateStep.bottomBeforeLocate})`,
      )
      assert.deepEqual(cdp.exceptions, [])

      t.diagnostic(
        `Chrome scroll measurements: initialDist=${initial.distFromBottom}px, `
          + `afterBottomToggleDist=${afterBottomToggle.distAfterBtn}px, `
          + `afterBreadcrumbDist=${afterBottomToggle.distAfterBreadcrumb}px, `
          + `afterAppendBottomDist=${afterBottomToggle.distAfterAppend}px, `
          + `midPageBefore=${afterMidPageToggle.beforeOpenTop}px -> after=${afterMidPageToggle.afterCloseTop}px, `
          + `locateStep: bottom=${afterLocateStep.bottomBeforeLocate}px -> turn2ScrollTop=${afterLocateStep.scrollTopAfterLocate}px (turn2Visible=${afterLocateStep.turn2Visible})`,
      )
    } finally {
      if (cdp) await cdp.close()
      if (server) await new Promise(resolve => server.close(() => resolve()))
      await rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => undefined)
    }
  },
)
