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

async function buildToolPresentationHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
const ICON_PATHS = {
  file: 'M6 2h8l5 5v15H6V2Zm2 2v16h9V8h-4V4H8Z',
  'host:clock': 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8Zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67V7Z',
  'host:info': 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8Zm-1-9h2v6h-2v-6Zm0-4h2v2h-2V7Z',
  'host:warning': 'M12 3 2 20h20L12 3Zm0 4 6.53 11H5.47L12 7Zm-1 4v4h2v-4h-2Zm0 5v2h2v-2h-2Z',
  'host:chat': 'M4 4h16v12H7l-3 3V4Zm2 2v8.17L6.17 14H18V6H6Z',
  'host:copy': 'M8 4h11v13h-2V6H8V4ZM5 8h10v13H5V8Zm2 2v9h6v-9H7Z',
  'host:history': 'M13 3a9 9 0 1 0 9 9h-2a7 7 0 1 1-2.05-4.95L15 10h7V3l-2.64 2.64A8.96 8.96 0 0 0 13 3Zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12Z',
  'host:tags': 'M3 12V4h8l9 9-8 8-9-9Zm4-6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z',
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
export const MarkdownViewer = ({ source }) => {
  const parts = String(source ?? '').split(/(\\*\\*[^*]+\\*\\*)/gu)
  return (
    <div className='cx-md-view'>
      {parts.map((part, idx) =>
        part.startsWith('**') && part.endsWith('**')
          ? <strong key={idx}>{part.slice(2, -2)}</strong>
          : <React.Fragment key={idx}>{part}</React.Fragment>
      )}
    </div>
  )
}
export const Dialog = ({ open, children }) => (open ? <div role='dialog'>{children}</div> : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className, align }) => (
  <div className='cx-menu-anchor' data-popover-align={align}>
    {trigger}
    {open ? (
      <div className={['cx-shim-popover-float', className].filter(Boolean).join(' ')} role={role} aria-label={ariaLabel}>
        {content}
      </div>
    ) : null}
  </div>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ChatTurnList } from ${p('src/chat-turn-list.tsx')}
import { createToolRendererRegistry } from ${p('src/tool-renderers.ts')}
import { HISTORY_ACTIVITY_CONTRACT_V1 } from ${p('src/history-activity.ts')}
import { TOOL_PRESENTATION_CONTRACT_V1, TOOL_PRESENTATION_SENTINEL_V1 } from ${p('src/tool-presentation.ts')}
import ${p('src/conversation.css')}
import ${p('src/message-history.css')}
import ${p('src/message-interactions.css')}
import ${p('src/activity-run.css')}
import ${p('src/tool-presentation.css')}
import ${p('src/tool-presentation-batch.css')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const registry = createToolRendererRegistry({ includeBuiltIns: true })

function CustomMetricsCard({ data, theme, locale, renderRawToolCall }) {
  const [showRaw, setShowRaw] = useState(false)
  return (
    <section
      className='cx-tool-inline-card'
      data-custom-plugin-card='true'
      data-custom-theme={theme}
      data-custom-locale={locale}
    >
      <header className='cx-tool-card-head'>
        <div className='cx-tool-card-title-group'>
          <span className='cx-tool-card-badge'>Plugin Renderer</span>
          <span className='cx-tool-card-title'>{data.heading}</span>
        </div>
        <div className='cx-tool-promoted-actions'>
          <span className='cx-tool-status-badge' data-tone='ok'>
            <span className='cx-tool-status-dot' aria-hidden='true' />
            <span>{data.score}</span>
          </span>
          <button
            type='button'
            className='cx-tool-step-raw-btn'
            data-custom-raw-toggle='true'
            onClick={() => setShowRaw(cur => !cur)}
          >
            {showRaw ? '收起原始调用' : '原始调用'}
          </button>
        </div>
      </header>
      <div className='cx-tool-card-body'>
        <p className='cx-tool-plain-text'>{data.summary}</p>
      </div>
      {showRaw && <div className='cx-tool-raw-drawer'>{renderRawToolCall()}</div>}
    </section>
  )
}

function CrashingRenderer() {
  throw new Error('simulated plugin renderer crash')
}

registry.register({
  id: 'demo:custom-metrics',
  priority: 50,
  match(ctx) {
    if (ctx.toolName === 'custom_metrics_report') {
      return {
        placement: 'inline-card',
        title: 'Build Latency Report',
        data: {
          heading: '构建与测试性能摘要（自定义插件渲染器）',
          summary: '增量编译耗时 1.42s（-38%），单测通过 542/542，零内存回归。',
          score: 'P95 1.42s',
        },
      }
    }
    return null
  },
  render: CustomMetricsCard,
})

registry.register({
  id: 'demo:crashing-renderer',
  priority: 60,
  match(ctx) {
    if (ctx.toolName === 'broken_plugin_tool') {
      return { placement: 'inline-card', data: { broken: true }, title: 'Broken tool' }
    }
    return null
  },
  render: CrashingRenderer,
})

const makeTool = (id, name, text, state = 'completed') => ({
  id,
  kind: 'tool',
  text,
  activity: {
    contract: HISTORY_ACTIVITY_CONTRACT_V1,
    schemaVersion: 1,
    kind: 'tool',
    state,
    name,
  },
})

const SCENE_CHANNEL = {
  ref: { providerId: 'codex', remoteSessionId: 'sess-tool-channel' },
  title: '飞书出站消息渲染验证',
  model: { providerId: 'codex', modelId: 'gpt-5.4' },
  cwd: '/workspace/cordisx',
  state: 'active',
  turns: [
    {
      id: 'turn-sent',
      state: 'completed',
      items: [
        { id: 'u-1', kind: 'user-message', text: '把当前发布检查结果通过飞书同步给奉自利，顺便点个赞。' },
        makeTool('t-check', 'exec_command', JSON.stringify({ cmd: 'npm run check' }) + '\\n\\noutput:\\nAll checks green.'),
        makeTool(
          't-react',
          'exec_command',
          JSON.stringify({
            cmd: "node /app/cli.js channel reaction --profile default --input '{\\"action\\":\\"add\\",\\"emojiType\\":\\"THUMBSUP\\",\\"conversationId\\":\\"oc_dm_1\\"}'",
          }) + '\\n\\noutput:\\n' + JSON.stringify({ ok: true, reactionId: 'rx-01' }),
        ),
        makeTool(
          't-feishu-sent',
          'exec_command',
          JSON.stringify({
            cmd: "env CORDISX_HOME='/Users/demo/.cordisx' '/usr/local/bin/node' '/app/cli.js' channel send --profile 'default' --context 'redacted-ctx' --input '{\\"target\\":{\\"label\\":\\"奉自利\\",\\"conversationId\\":\\"oc_dm_1\\"},\\"text\\":\\"你好，发布检查已全部通过（格式、Lint、Typecheck、542 项单测全绿），随时可以上线。\\"}'",
          }) + '\\n\\noutput:\\n' + JSON.stringify({
            ok: true,
            operationId: 'op-send-20261212-01',
            externalMessageId: 'om_99887766',
            deliveryState: 'delivered',
            $cordisx: {
              contract: TOOL_PRESENTATION_CONTRACT_V1,
              placement: 'promoted-message',
              type: 'channel.send',
              channel: { adapterId: 'feishu', platform: '飞书' },
              target: { id: 'oc_dm_1', label: '奉自利', kind: 'direct', replyMode: 'conversation' },
              body: '你好，发布检查已全部通过（格式、Lint、Typecheck、542 项单测全绿），随时可以上线。',
              status: 'delivered',
              meta: {
                operationId: 'op-send-20261212-01',
                externalMessageId: 'om_99887766',
                deliveryState: 'delivered',
              },
            },
          }),
        ),
        { id: 'a-1', kind: 'assistant-message', text: '已向奉自利发送飞书通知并添加点赞回应。' },
      ],
    },
    {
      id: 'turn-live',
      state: 'in-progress',
      items: [
        { id: 'u-2', kind: 'user-message', text: '再追发一条说明：灰度包已就绪。' },
        makeTool(
          't-feishu-sending',
          'exec_command',
          JSON.stringify({
            cmd: "env CORDISX_HOME='/Users/demo/.cordisx' '/usr/local/bin/node' '/app/cli.js' channel send --profile 'default' --context 'redacted-ctx' --input '{\\"target\\":{\\"label\\":\\"奉自利\\",\\"conversationId\\":\\"oc_dm_1\\"},\\"text\\":\\"补充同步：灰度安装包已构建完成并校验通过。\\"}'",
          }),
          'in-progress',
        ),
      ],
    },
  ],
}

const SCENE_ZERO_MCP = {
  ref: { providerId: 'codex', remoteSessionId: 'sess-tool-zero-mcp' },
  title: '零 MCP 脚本卡片与自定义插件渲染',
  model: { providerId: 'codex', modelId: 'gpt-5.4' },
  cwd: '/workspace/cordisx',
  state: 'active',
  turns: [
    {
      id: 'turn-zero-mcp',
      state: 'completed',
      items: [
        { id: 'u-z1', kind: 'user-message', text: '运行部署脚本并生成巡检与性能报告。' },
        makeTool(
          't-script-card',
          'exec_command',
          JSON.stringify({ cmd: 'python3 scripts/deploy_staging.py --env staging-us-east' })
            + '\\n\\noutput:\\n'
            + [
              '[deploy] packaging 14 static assets...',
              '[deploy] verifying canary endpoints...',
              TOOL_PRESENTATION_SENTINEL_V1 + ' ' + JSON.stringify({
                placement: 'inline-card',
                badge: 'Zero-MCP Script',
                title: 'Staging 部署巡检完成',
                target: 'staging-us-east',
                body: '脚本直接通过标准输出声明卡片结构，**无需 MCP、无需编写插件代码**即可在全运行时渲染。',
                blocks: [
                  {
                    kind: 'kv',
                    entries: [
                      { key: 'Release', value: 'v2.4.1-rc3', mono: true },
                      { key: 'Canary', value: '4 / 4 healthy' },
                      { key: 'Commit', value: '8f3c91a', mono: true },
                    ],
                  },
                  { kind: 'notice', tone: 'success', text: '所有健康探针 200 OK，延迟 P99 42ms。' },
                ],
                status: 'completed',
                meta: { duration: '14.8s', exitCode: 0 },
              }),
            ].join('\\n'),
        ),
        makeTool(
          't-custom-plugin',
          'custom_metrics_report',
          JSON.stringify({ suite: 'conversations-core' }) + '\\n\\noutput:\\n{"p95Ms":1420,"passed":542}',
        ),
        makeTool(
          't-broken-plugin',
          'broken_plugin_tool',
          JSON.stringify({ cmd: 'broken --check' }) + '\\n\\noutput:\\nfallback-raw-output-preserved',
        ),
        { id: 'a-z1', kind: 'assistant-message', text: '巡检与性能摘要已生成；异常插件渲染器已自动降级为原始工具视图。' },
      ],
    },
  ],
}

const SCENE_OUTBOUND_V2 = {
  ref: { providerId: 'codex', remoteSessionId: 'sess-outbound-v2' },
  title: '出站卡片 v2：单发、批量同质（部分送达）与批量异质',
  model: { providerId: 'codex', modelId: 'gpt-5.4' },
  cwd: '/workspace/cordisx',
  state: 'active',
  turns: [
    {
      id: 'turn-outbound-v2',
      state: 'completed',
      items: [
        { id: 'u-v2', kind: 'user-message', text: '把最新灰度进度分别同步给奉自利、核心研发群和发布群。' },
        makeTool(
          't-single-rich',
          'exec_command',
          JSON.stringify({
            cmd: "node /app/cli.js channel send --profile default --input '{}'",
          }) + '\\n\\noutput:\\n' + JSON.stringify({
            ok: true,
            operationId: 'op-single-v2',
            externalMessageId: 'om_single_v2',
            deliveryState: 'delivered',
            $cordisx: {
              contract: TOOL_PRESENTATION_CONTRACT_V1,
              placement: 'promoted-message',
              type: 'channel.send',
              channel: { adapterId: 'feishu', platform: 'feishu', accountLabel: 'miniapp gear[dev]' },
              target: { id: 'oc_dm_1', label: '奉自利', kind: 'direct', replyMode: 'conversation' },
              sentAt: '2026-12-12T02:46:48.000Z',
              body: '你好！我是 miniapp gear[dev]，最新灰度包已通过全部检查，可以开始验证。',
              status: 'delivered',
              meta: { operationId: 'op-single-v2', externalMessageId: 'om_single_v2' },
            },
          }),
        ),
        makeTool(
          't-batch-homo',
          'exec_command',
          JSON.stringify({ cmd: "node /app/cli.js channel send-many --profile default --input '{}'" })
            + '\\n\\noutput:\\n' + JSON.stringify({
              ok: false,
              $cordisx: {
                contract: TOOL_PRESENTATION_CONTRACT_V1,
                placement: 'promoted-message',
                type: 'channel.send-many',
                channel: { adapterId: 'feishu', platform: 'feishu', accountLabel: 'miniapp gear[dev]' },
                sentAt: '2026-12-12T02:48:12.000Z',
                body: '灰度发布窗口将于 15:00 开始，预计耗时 10 分钟，请留意群内播报。',
                status: 'partial',
                batch: { totalCount: 3, sentCount: 2, queuedCount: 0, pendingCount: 0, failedCount: 1 },
                items: [
                  { target: { id: 'oc_1', label: '奉自利', kind: 'direct' }, status: 'delivered' },
                  { target: { id: 'oc_2', label: '核心研发群', kind: 'group' }, status: 'delivered' },
                  { target: { id: 'oc_3', label: '运维值班群', kind: 'group' }, status: 'failed', error: '机器人已被移出该群' },
                ],
              },
            }),
        ),
        makeTool(
          't-batch-hetero',
          'exec_command',
          JSON.stringify({ cmd: "node /app/cli.js channel send-many --profile default --input '{}'" })
            + '\\n\\noutput:\\n' + JSON.stringify({
              ok: true,
              $cordisx: {
                contract: TOOL_PRESENTATION_CONTRACT_V1,
                placement: 'promoted-message',
                type: 'channel.send-many',
                channel: { adapterId: 'feishu', platform: 'feishu', accountLabel: 'miniapp gear[dev]' },
                sentAt: '2026-12-12T02:51:30.000Z',
                status: 'delivered',
                batch: { totalCount: 2, sentCount: 2, queuedCount: 0, pendingCount: 0, failedCount: 0 },
                items: [
                  {
                    target: { id: 'oc_1', label: '奉自利', kind: 'direct' },
                    body: '你的 PR #809 已通过全部 CI 门禁，可随时合并。',
                    status: 'delivered',
                  },
                  {
                    target: { id: 'oc_2', label: '发布协同群', kind: 'group' },
                    body: 'v1.1.3 候选包已上传，请 QA 同学核对变更单。',
                    status: 'delivered',
                  },
                ],
              },
            }),
        ),
        { id: 'a-v2', kind: 'assistant-message', text: '已完成单发与批量同步，其中运维值班群因权限不足发送失败。' },
      ],
    },
  ],
}

function App() {
  const logRef = useRef(null)
  const [scene, setScene] = useState('channel')
  window.__setScene = next => setScene(next)
  const chat = scene === 'channel'
    ? SCENE_CHANNEL
    : scene === 'outbound-v2'
    ? SCENE_OUTBOUND_V2
    : SCENE_ZERO_MCP
  return (
    <div className='cx-conversations' style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <div className='cx-chat-main' style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <ChatTurnList
          t={t}
          chat={chat}
          toolRenderers={registry}
          error=''
          logRef={logRef}
          busy={false}
          onScrollStickChange={() => {}}
          onCopyMessage={() => {}}
          onQuoteMessage={() => {}}
          onCommentMessage={() => {}}
        />
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
window.__toolPresentReady = true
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
      :root[data-theme="dark"] {
        color-scheme: dark;
        --cx-surface: #111318;
        --cx-surface-raised: #1a1e26;
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-text: #f3f4f6;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(255, 255, 255, 0.08);
        --cx-focus: #60a5fa;
        --cx-primary: #60a5fa;
        --cx-success: #34d399;
        --cx-warning: #fbbf24;
        --cx-danger: #f87171;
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
        --cx-hover: rgba(15, 23, 42, 0.06);
        --cx-focus: #2563eb;
        --cx-primary: #2563eb;
        --cx-success: #059669;
        --cx-warning: #d97706;
        --cx-danger: #dc2626;
        background: #ffffff;
        color: #0f172a;
      }
      body { background: var(--cx-surface); color: var(--cx-text); }
      .cxr-ui-icon { display: inline-flex; align-items: center; justify-content: center; width: 1em; height: 1em; line-height: 0; }
      .cxr-ui-icon > svg { display: block; width: 100%; height: 100%; }
      .cx-chat-log { flex: 1; overflow-y: auto; padding: 22px 28px; box-sizing: border-box; }
      .cx-log-inner { max-width: 780px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )

  return outDir
}

test('Headless Chrome renders promoted Feishu channel messages (running + sent + raw toggle), zero-MCP script card, custom plugin renderer, and ErrorBoundary fallback in dark & light', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-tool-presentation-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildToolPresentationHarness(workDir)

  const server = http.createServer(async (req, res) => {
    const reqPath = req.url === '/' ? '/index.html' : req.url
    const target = path.join(outDir, path.basename(reqPath))
    try {
      const data = await readFile(target)
      const mime = target.endsWith('.js')
        ? 'text/javascript; charset=utf-8'
        : target.endsWith('.css')
        ? 'text/css; charset=utf-8'
        : 'text/html; charset=utf-8'
      res.writeHead(200, { 'content-type': mime })
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end('not found')
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-sandbox',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )

  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let stderr = ''
      const timer = setTimeout(() => reject(new Error(`Chrome startup timeout: ${stderr}`)), 30_000)
      chrome.stderr.on('data', chunk => {
        stderr += String(chunk)
        const match = /DevTools listening on (ws:\/\/[^\s]+)/u.exec(stderr)
        if (match) {
          clearTimeout(timer)
          resolve(match[1])
        }
      })
      chrome.once('exit', code => {
        clearTimeout(timer)
        reject(new Error(`Chrome exited early (${code}): ${stderr}`))
      })
    })

    const debugPort = new URL(wsUrl).port
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
    const pageTarget = targets.find(item => item.type === 'page' && item.webSocketDebuggerUrl)
    assert.ok(pageTarget)

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true })
      ws.addEventListener('error', reject, { once: true })
    })

    let nextId = 1
    const cdp = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++
        const onMsg = event => {
          const msg = JSON.parse(String(event.data))
          if (msg.id !== id) return
          ws.removeEventListener('message', onMsg)
          if (msg.error) reject(new Error(msg.error.message))
          else resolve(msg.result)
        }
        ws.addEventListener('message', onMsg)
        ws.send(JSON.stringify({ id, method, params }))
      })

    const evalJson = async expression => {
      const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails))
      return res.result.value
    }

    const shotDir = process.env.TOOL_PRESENTATION_SHOT_DIR
    const saveShot = async name => {
      if (!shotDir) return
      await mkdir(shotDir, { recursive: true })
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(shotDir, name), Buffer.from(data, 'base64'))
    }

    try {
      await cdp('Page.enable')
      await cdp('Runtime.enable')
      await cdp('Emulation.setDeviceMetricsOverride', {
        width: 920,
        height: 920,
        deviceScaleFactor: 2,
        mobile: false,
      })

      await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
      await evalJson(`new Promise((resolve, reject) => {
        const start = Date.now()
        const tick = () => {
          if (window.__toolPresentReady && document.querySelector('[data-step-id="t-feishu-sent"]')) return resolve(true)
          if (Date.now() - start > 10000) return reject(new Error('harness not ready'))
          setTimeout(tick, 30)
        }
        tick()
      })`)

      // (a) Verify promoted channel send messages (both delivered + live sending) & step-summary inside ActivityRunGroup
      const channelState = await evalJson(`(() => {
        const sent = document.querySelector('[data-step-id="t-feishu-sent"]')
        const live = document.querySelector('[data-step-id="t-feishu-sending"]')
        const toggleBtn = sent?.querySelector('[data-tool-raw-toggle="true"]')
        const runToggle = document.querySelector('.cx-activity-run-toggle')
        return {
          sentPlacement: sent?.dataset.toolPresentation ?? '',
          sentStatus: sent?.dataset.status ?? '',
          sentText: sent?.innerText ?? '',
          sentHasOfficialSvg: (sent?.querySelectorAll('.cx-tool-brand-svg path')?.length ?? 0) === 3,
          sentRawOpenBefore: Boolean(sent?.querySelector('[data-tool-raw-drawer="true"]')),
          toggleHasNativeTitle: toggleBtn?.hasAttribute('title') ?? false,
          livePlacement: live?.dataset.toolPresentation ?? '',
          liveStatus: live?.dataset.status ?? '',
          liveText: live?.innerText ?? '',
          hasActivityRun: Boolean(runToggle),
        }
      })()`)

      assert.equal(channelState.sentPlacement, 'promoted-message')
      assert.equal(channelState.sentStatus, 'delivered')
      assert.equal(channelState.sentHasOfficialSvg, true)
      assert.equal(channelState.sentRawOpenBefore, false)
      assert.equal(channelState.toggleHasNativeTitle, false)
      assert.ok(channelState.sentText.includes('奉自利'))
      assert.ok(channelState.sentText.includes('已送达'))
      assert.ok(channelState.sentText.includes('发布检查已全部通过'))
      assert.equal(channelState.livePlacement, 'promoted-message')
      assert.equal(channelState.liveStatus, 'sending')
      assert.ok(channelState.liveText.includes('发送中…'))
      assert.ok(channelState.liveText.includes('灰度安装包已构建完成'))
      assert.equal(channelState.hasActivityRun, true)

      // Save clean default promoted timeline (both delivered + live sending visible) before expanding raw drawer
      await saveShot('channel-promoted-default-dark.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
      await new Promise(r => setTimeout(r, 80))
      await saveShot('channel-promoted-default-light.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
      await new Promise(r => setTimeout(r, 80))

      // Toggle raw tool call inspection on the delivered Feishu promoted message
      await evalJson(`document.querySelector('[data-step-id="t-feishu-sent"] [data-tool-raw-toggle="true"]')?.click()`)
      await new Promise(r => setTimeout(r, 80))

      const rawExpanded = await evalJson(`(() => {
        const drawer = document.querySelector('[data-step-id="t-feishu-sent"] [data-tool-raw-drawer="true"]')
        return {
          open: Boolean(drawer),
          text: drawer?.innerText ?? '',
        }
      })()`)
      assert.equal(rawExpanded.open, true)
      assert.ok(rawExpanded.text.includes('op-send-20261212-01'))
      assert.ok(rawExpanded.text.includes('channel send'))

      await saveShot('channel-promoted-raw-dark.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
      await new Promise(r => setTimeout(r, 80))
      await saveShot('channel-promoted-raw-light.png')

      // (b) & (c) Switch to Zero-MCP script inline-card + custom plugin renderer + ErrorBoundary fallback scene
      await evalJson(`(() => {
        document.documentElement.setAttribute('data-theme', 'dark')
        window.__setScene('zero-mcp')
      })()`)
      await evalJson(`new Promise((resolve, reject) => {
        const start = Date.now()
        const tick = () => {
          if (document.querySelector('[data-step-id="t-script-card"]')) return resolve(true)
          if (Date.now() - start > 10000) return reject(new Error('zero-mcp scene not ready'))
          setTimeout(tick, 30)
        }
        tick()
      })`)

      const zeroMcpState = await evalJson(`(() => {
        const card = document.querySelector('[data-step-id="t-script-card"]')
        const custom = document.querySelector('[data-custom-plugin-card="true"]')
        const brokenFallback = document.querySelector('[data-step-id="t-broken-plugin"]')
        return {
          cardPlacement: card?.dataset.toolPresentation ?? '',
          cardText: card?.innerText ?? '',
          customPresent: Boolean(custom),
          customTheme: custom?.dataset.customTheme ?? '',
          customLocale: custom?.dataset.customLocale ?? '',
          customText: custom?.innerText ?? '',
          fallbackIsProjectedActivity: Boolean(brokenFallback?.classList.contains('cx-chat-activity')),
          fallbackText: brokenFallback?.innerText ?? '',
        }
      })()`)

      assert.equal(zeroMcpState.cardPlacement, 'inline-card')
      assert.ok(zeroMcpState.cardText.includes('Zero-MCP Script'))
      assert.ok(zeroMcpState.cardText.includes('Staging 部署巡检完成'))
      assert.ok(zeroMcpState.cardText.includes('v2.4.1-rc3'))
      assert.equal(zeroMcpState.customPresent, true)
      assert.equal(zeroMcpState.customTheme, 'dark')
      assert.equal(zeroMcpState.customLocale, 'zh-CN')
      assert.ok(zeroMcpState.customText.includes('P95 1.42s'))
      assert.equal(zeroMcpState.fallbackIsProjectedActivity, true)
      assert.ok(zeroMcpState.fallbackText.includes('broken_plugin_tool'))

      await saveShot('zero-mcp-and-plugin-dark.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
      await new Promise(r => setTimeout(r, 80))
      const lightThemeProp = await evalJson(
        `document.querySelector('[data-custom-plugin-card="true"]')?.dataset.customTheme ?? ''`,
      )
      assert.equal(lightThemeProp, 'light')
      await saveShot('zero-mcp-and-plugin-light.png')

      // (d) Outbound v2 scene: single send (platform + account + target + timestamp + body),
      // homogeneous batch (partial 2/3), and heterogeneous batch (per-target rows) in dark & light
      await evalJson(`(() => {
        document.documentElement.setAttribute('data-theme', 'dark')
        window.__setScene('outbound-v2')
      })()`)
      await evalJson(`new Promise((resolve, reject) => {
        const start = Date.now()
        const tick = () => {
          if (document.querySelector('[data-step-id="t-batch-hetero"]')) return resolve(true)
          if (Date.now() - start > 10000) return reject(new Error('outbound-v2 scene not ready'))
          setTimeout(tick, 30)
        }
        tick()
      })`)

      const outboundV2 = await evalJson(`(() => {
        const single = document.querySelector('[data-step-id="t-single-rich"]')
        const homo = document.querySelector('[data-step-id="t-batch-homo"]')
        const hetero = document.querySelector('[data-step-id="t-batch-hetero"]')
        return {
          singleText: single?.innerText ?? '',
          singleTimestamp: single?.querySelector('[data-tool-timestamp]')?.getAttribute('data-tool-timestamp') ?? '',
          singleHasSvg: (single?.querySelectorAll('.cx-tool-brand-svg path')?.length ?? 0) === 3,
          homoText: homo?.innerText ?? '',
          homoLayout: homo?.querySelector('[data-batch-layout]')?.getAttribute('data-batch-layout') ?? '',
          homoStatus: homo?.dataset.status ?? '',
          homoChipCount: homo?.querySelectorAll('.cx-tool-batch-chip')?.length ?? 0,
          heteroText: hetero?.innerText ?? '',
          heteroLayout: hetero?.querySelector('[data-batch-layout]')?.getAttribute('data-batch-layout') ?? '',
          heteroRowCount: hetero?.querySelectorAll('.cx-tool-batch-row')?.length ?? 0,
        }
      })()`)

      assert.equal(outboundV2.singleHasSvg, true)
      assert.equal(outboundV2.singleTimestamp, '2026-12-12T02:46:48.000Z')
      assert.ok(outboundV2.singleText.includes('miniapp gear[dev]'))
      assert.ok(outboundV2.singleText.includes('奉自利'))
      assert.ok(outboundV2.singleText.includes('最新灰度包已通过全部检查'))
      assert.equal(outboundV2.homoLayout, 'homogeneous')
      assert.equal(outboundV2.homoStatus, 'partial')
      assert.equal(outboundV2.homoChipCount, 3)
      assert.ok(outboundV2.homoText.includes('2/3 部分送达'))
      assert.ok(outboundV2.homoText.includes('核心研发群'))
      assert.equal(outboundV2.heteroLayout, 'heterogeneous')
      assert.equal(outboundV2.heteroRowCount, 2)
      assert.ok(outboundV2.heteroText.includes('2/2 已送达'))
      assert.ok(outboundV2.heteroText.includes('PR #809 已通过全部 CI 门禁'))
      assert.ok(outboundV2.heteroText.includes('发布协同群'))

      await saveShot('outbound-v2-dark.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
      await new Promise(r => setTimeout(r, 80))
      await saveShot('outbound-v2-light.png')
    } finally {
      ws.close()
    }
  } finally {
    try {
      chrome.kill('SIGKILL')
    } catch { /* ignore */ }
    server.close()
    await rm(workDir, { recursive: true, force: true }).catch(() => {})
  }
})
