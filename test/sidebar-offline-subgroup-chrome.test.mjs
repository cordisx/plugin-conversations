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

async function buildOfflineSubgroupHarness(workDir) {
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
  'host:clock': 'M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm1 9.41 3.3 1.9-.75 1.3L11.5 13V7h1.5v5.41Z',
  'host:folder': 'M3 5h7l2 2h9v12H3V5Zm2 2v10h14V9h-7.83l-2-2H5Z',
  'host:folder-open': 'M3 5h7l2 2h9v12H3V5Zm2 4v8h14V9H5Z',
  'host:search': 'M10.5 4a6.5 6.5 0 1 0 4.02 11.61l4.43 4.44 1.06-1.06-4.44-4.43A6.5 6.5 0 0 0 10.5 4Zm0 1.5a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z',
  'host:filter': 'M4 5h16l-6.2 7.3V19l-3.6-1.8v-4.9L4 5Z',
  'host:eye': 'M12 5C7 5 2.7 8.1 1 12c1.7 3.9 6 7 11 7s9.3-3.1 11-7c-1.7-3.9-6-7-11-7Zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8Z',
  'host:eye-off': 'M3 4.3 4.3 3l16.7 16.7-1.3 1.3-3.1-3.1A11.7 11.7 0 0 1 12 19C7 19 2.7 15.9 1 12c.9-2 2.4-3.8 4.4-5.1L3 4.3Z',
  'host:nodes': 'M12 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM5.5 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm13 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM11.2 7.8 6.4 15.6l1.3.8 4.8-7.8-1.3-.8Zm1.6 0-1.3.8 4.8 7.8 1.3-.8-4.8-7.8Z',
  'host:network': 'M12 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM5.5 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm13 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
  'host:close': 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4 6.4 5Z',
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
import React, { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/conversation-list.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/list-toolbar.css')}
import ${p('src/mesh-peer.css')}
import ${p('src/sidebar-hidden.css')}
import ${p('src/sidebar-offline.css')}
import { ConversationList } from ${p('src/conversation-list.tsx')}
import { createConversationSidebarFilterRegistry } from ${p('src/conversation-sidebar-filter-contract.ts')}
import { formatMeshProviderId } from ${p('src/mesh-peer-meta.ts')}
import {
  createGroup,
  emptyOrganizationState,
  setSessionGroup,
  toggleSessionPin,
} from ${p('src/organization.ts')}
import { setSessionHidden } from ${p('src/organization-hidden-rules.ts')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const LOCAL_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'openai', modelId: 'gpt-5.4' },
  hostId: 'codex-local',
  label: 'gpt-5.4',
  isDefault: true,
  features: [],
}

const RUNTIME_TARGETS = [
  {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'openai',
    serviceLabel: 'OpenAI',
    model: LOCAL_MODEL,
  },
]

const YIJIE_PROVIDER = formatMeshProviderId('node_yijie', 'codex-local')
const MBP14_PROVIDER = formatMeshProviderId('node_mbp14', 'codex-local')
const STUDIO_PROVIDER = formatMeshProviderId('node_studio', 'codex-local')

const nowIso = offsetMin => new Date(Date.now() - offsetMin * 60_000).toISOString()

const SESSIONS = [
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'pin-local-1' },
    hostId: 'codex-local',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/Users/dev/cordisxmono',
    title: '主控台布局与会话侧栏体验优化',
    state: 'active',
    updatedAt: nowIso(3),
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: YIJIE_PROVIDER, remoteSessionId: 'pin-yijie-off' },
    hostId: 'node_yijie',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: YIJIE_PROVIDER, modelId: 'gpt-5.4' },
    cwd: '/Users/yijie/work',
    title: '远端节点构建缓存与镜像诊断',
    state: 'active',
    updatedAt: nowIso(8),
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'pin-local-2' },
    hostId: 'codex-local',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/Users/dev/cordisxmono',
    title: '跨节点 MCP 能力路由联调',
    state: 'active',
    updatedAt: nowIso(14),
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: STUDIO_PROVIDER, remoteSessionId: 'grp-studio-on' },
    hostId: 'node_studio',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: STUDIO_PROVIDER, modelId: 'gpt-5.4' },
    cwd: '/Users/studio/repo',
    title: 'Studio 节点 GPU 推理压测报告',
    state: 'active',
    updatedAt: nowIso(20),
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: MBP14_PROVIDER, remoteSessionId: 'grp-mbp14-off' },
    hostId: 'node_mbp14',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: MBP14_PROVIDER, modelId: 'gpt-5.4' },
    cwd: '/Users/dev/mbp14',
    title: 'MBP14 移动端调试记录',
    state: 'active',
    updatedAt: nowIso(35),
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'rec-local-1' },
    hostId: 'codex-local',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/Users/dev/cordisxmono',
    title: '自动折叠离线节点子分组实现',
    state: 'active',
    updatedAt: nowIso(45),
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: YIJIE_PROVIDER, remoteSessionId: 'rec-yijie-off' },
    hostId: 'node_yijie',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: YIJIE_PROVIDER, modelId: 'gpt-5.4' },
    cwd: '/Users/yijie/work',
    title: '清理旧版构建脚本与依赖',
    state: 'active',
    updatedAt: nowIso(60),
  },
  {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'rec-hidden-1' },
    hostId: 'codex-local',
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/Users/dev/cordisxmono',
    title: '已手动隐藏的历史草稿会话',
    state: 'active',
    updatedAt: nowIso(90),
  },
]

function buildInitialOrg() {
  let org = emptyOrganizationState()
  const created = createGroup(org, 'Mesh 集群', () => 'grp-mesh')
  org = created.state
  org = toggleSessionPin(org, SESSIONS[2].ref, false)
  org = toggleSessionPin(org, SESSIONS[1].ref, false)
  org = toggleSessionPin(org, SESSIONS[0].ref, false)
  org = setSessionGroup(org, SESSIONS[3].ref, 'grp-mesh')
  org = setSessionGroup(org, SESSIONS[4].ref, 'grp-mesh')
  org = setSessionHidden(org, SESSIONS[7].ref, true)
  return org
}

const listeners = new Set()
let peerStatuses = {
  node_yijie: { displayName: 'yijie-mac', statusTone: 'offline' },
  node_mbp14: { displayName: 'mbp14', statusTone: 'offline' },
  node_studio: { displayName: 'mac-studio', statusTone: 'online' },
}

const filterRegistry = createConversationSidebarFilterRegistry()
filterRegistry.register({
  id: 'mesh:device',
  label: '设备',
  icon: 'host:network',
  order: 10,
  control: { kind: 'multi-select', placeholder: '全部设备', allLabel: '全部设备' },
  defaultValue: [],
  visible: () => true,
  subscribe: fn => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  getOptions: () => [
    { value: 'local', label: '本机', statusTone: 'online' },
    ...Object.entries(peerStatuses).map(([nodeId, meta]) => ({
      value: 'node:' + nodeId,
      label: meta.displayName,
      statusTone: meta.statusTone,
    })),
  ],
  matches: () => true,
})

function App() {
  const [org] = useState(buildInitialOrg)
  const [selected, setSelected] = useState(SESSIONS[0].ref)
  const [filter, setFilter] = useState('')
  const [autoCollapseOffline, setAutoCollapseOffline] = useState(true)

  useMemo(() => {
    window.__offlineHarness = {
      setTheme: theme => {
        document.documentElement.dataset.theme = theme
      },
      setPeerStatus: (nodeId, statusTone) => {
        peerStatuses = {
          ...peerStatuses,
          [nodeId]: { ...peerStatuses[nodeId], statusTone },
        }
        for (const fn of [...listeners]) fn()
      },
      setSelected: ref => setSelected(ref),
      setFilter: next => setFilter(next),
      setAutoCollapseOffline: next => setAutoCollapseOffline(next),
    }
  }, [])

  return (
    <div className='cx-harness-shell'>
      <div className='cx-harness-sidebar'>
        <ConversationList
          t={t}
          sessions={SESSIONS}
          models={[LOCAL_MODEL]}
          runtimeTargets={RUNTIME_TARGETS}
          org={org}
          selected={selected}
          creating={false}
          filter={filter}
          autoCollapseOffline={autoCollapseOffline}
          sidebarFilterRegistry={filterRegistry}
          busy={false}
          unavailable={false}
          hasMore={false}
          canCreate
          canTaskControl
          archivedOpen={false}
          onArchivedOpenChange={() => {}}
          onFilterChange={setFilter}
          onSearchSubmit={() => {}}
          onLoadMore={() => {}}
          onOpenCreate={() => {}}
          onSelectSession={setSelected}
          onArchiveOrRestore={() => {}}
          onGroupModeChange={() => {}}
          onCreateGroupAndMove={() => {}}
          onRenameGroup={() => {}}
          onDeleteGroup={() => {}}
          onToggleSectionCollapsed={() => {}}
          onTogglePin={() => {}}
          onSetSessionGroup={() => {}}
          onSetSessionTags={() => {}}
          onMoveSession={() => {}}
          onMoveSessionByDelta={() => {}}
        />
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
      sourcemap: false,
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
    `<!doctype html><html data-theme="light"><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
      :root {
        --cx-column-inset: 14px;
        --cx-sidebar-row-inset: 8px;
        --cx-sidebar-axis-start: 20px;
        --cx-sidebar-icon-gap: 8px;
        --cx-sidebar-row-height: 34px;
      }
      :root[data-theme="dark"] {
        color-scheme: dark;
        --cx-surface: #17191d;
        --cx-surface-raised: #20242b;
        --cx-surface-hover: rgba(199, 204, 212, 0.12);
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-text: #eef0f3;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(199, 204, 212, 0.12);
        --cx-success: #22c55e;
        --cx-warning: #fbbf24;
        --cx-focus: #60a5fa;
        background: #111317;
        color: #eef0f3;
      }
      :root[data-theme="light"] {
        color-scheme: light;
        --cx-surface: #f8fafc;
        --cx-surface-raised: #ffffff;
        --cx-surface-hover: rgba(61, 71, 85, 0.08);
        --cx-border: rgba(24, 33, 47, 0.14);
        --cx-text: #18212f;
        --cx-muted: #526071;
        --cx-hover: rgba(61, 71, 85, 0.08);
        --cx-success: #16a34a;
        --cx-warning: #d97706;
        --cx-focus: #2563eb;
        background: #eef2f6;
        color: #18212f;
      }
      .cxr-ui-icon { display: inline-flex; align-items: center; justify-content: center; line-height: 0; width: 1em; height: 1em; }
      .cxr-ui-icon > svg { width: 100%; height: 100%; display: block; }
      .cx-harness-shell { width: 100vw; height: 100vh; display: flex; align-items: stretch; justify-content: center; padding: 16px; box-sizing: border-box; }
      .cx-harness-sidebar { width: 320px; height: 100%; display: flex; border: 1px solid var(--cx-border); border-radius: 12px; background: var(--cx-surface); overflow: hidden; box-shadow: 0 8px 24px rgba(0,0,0,0.12); }
      .cx-chat-list { width: 100%; height: 100%; display: flex; flex-direction: column; min-height: 0; }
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
      '--window-size=400,760',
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
      exceptions.push(
        msg.params?.exceptionDetails?.exception?.description
          || msg.params?.exceptionDetails?.text
          || 'Runtime exception',
      )
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      exceptions.push(msg.params.args?.map(a => a.value ?? a.description ?? '').join(' ') || 'console.error')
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
    width: 400,
    height: 760,
    deviceScaleFactor: 2,
    mobile: false,
  })

  return { send, evalJson, close, exceptions }
}

test('Real Headless Chrome 2x Retina: collapsed vs expanded 已离线 subgroups in light & dark themes plus live peer reconnect restore', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome/Chromium binary not available in this environment')
    return
  }

  const screenshotDir = process.env.CX_OFFLINE_SCREENSHOT_DIR
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true })
  const saveShot = async (cdp, name) => {
    if (!screenshotDir) return
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(screenshotDir, name), Buffer.from(data, 'base64'))
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-offline-subgroup-chrome-'))
  const profileDir = path.join(workDir, 'chrome-profile')
  let server
  let cdp

  try {
    const distDir = await buildOfflineSubgroupHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, profileDir)

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${started.port}/` })
    await cdp.evalJson(`async () => {
      for (let i = 0; i < 60; i++) {
        if (window.__offlineHarness && document.querySelector('[data-offline-subgroup]')) return true
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error('Offline subgroup harness did not mount in time; html=' + document.getElementById('root')?.innerHTML?.slice(0, 400))
    }`).catch(err => {
      throw new Error(err.message + ' | exceptions=' + JSON.stringify(cdp.exceptions))
    })

    // 1. Light theme — collapsed default state
    const collapsedMetrics = await cdp.evalJson(`async () => {
      const subgroups = Array.from(document.querySelectorAll('[data-offline-subgroup]')).map(el => {
        const btn = el.querySelector('[data-offline-subgroup-toggle]')
        const icon = el.querySelector('.cx-offline-subgroup-icon svg')
        const title = el.querySelector('.cx-offline-subgroup-title')
        const rect = btn.getBoundingClientRect()
        const iconRect = icon ? icon.getBoundingClientRect() : null
        return {
          id: el.dataset.offlineSubgroup,
          collapsed: el.dataset.offlineCollapsed,
          text: title?.textContent?.trim() ?? '',
          btnWidth: Math.round(rect.width),
          btnHeight: Math.round(rect.height),
          iconWidth: iconRect ? Math.round(iconRect.width) : 0,
          iconHeight: iconRect ? Math.round(iconRect.height) : 0,
          hasItems: Boolean(el.querySelector('.cx-offline-subgroup-items')),
        }
      })
      const sidebar = document.querySelector('.cx-list-scroll')
      return {
        subgroups,
        overflowX: sidebar.scrollWidth - sidebar.clientWidth,
        hiddenSubgroupPresent: Boolean(document.querySelector('[data-hidden-subgroup]')),
      }
    }`)

    assert.equal(
      collapsedMetrics.subgroups.length,
      3,
      'expected 3 per-section 已离线 subgroups (置顶, Mesh 集群, 最近)',
    )
    for (const sg of collapsedMetrics.subgroups) {
      assert.equal(sg.collapsed, 'true')
      assert.equal(sg.text, '已离线', 'label must be clean 已离线 with zero numeric count')
      assert.equal(sg.hasItems, false)
      assert.ok(sg.btnHeight >= 30 && sg.btnHeight <= 38, `unexpected toggle height: ${sg.btnHeight}`)
      assert.ok(sg.iconWidth >= 12 && sg.iconHeight >= 12, 'host:nodes SVG icon must render cleanly')
    }
    assert.ok(collapsedMetrics.overflowX <= 1, `unexpected horizontal overflow: ${collapsedMetrics.overflowX}`)
    assert.equal(collapsedMetrics.hiddenSubgroupPresent, true)
    await saveShot(cdp, 'offline-subgroup-light-collapsed.png')

    // 2. Expand all 3 已离线 subgroups in Light theme and verify cards + dashed badges render cleanly
    await cdp.evalJson(`async () => {
      for (const btn of document.querySelectorAll('[data-offline-subgroup-toggle]')) {
        btn.click()
      }
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    }`)

    const expandedMetrics = await cdp.evalJson(`async () => {
      const subgroups = Array.from(document.querySelectorAll('[data-offline-subgroup]')).map(el => ({
        id: el.dataset.offlineSubgroup,
        collapsed: el.dataset.offlineCollapsed,
        cards: Array.from(el.querySelectorAll('.cx-conversation-item')).map(card => ({
          title: card.querySelector('.cx-row-title')?.textContent?.trim() ?? '',
          offline: card.dataset.meshOffline ?? '',
          badgeBorderStyle: getComputedStyle(card.querySelector('.cx-mesh-node-badge')).borderStyle,
          rowOpacity: Number(getComputedStyle(card.querySelector('.cx-conversation-row')).opacity),
        })),
      }))
      const sidebar = document.querySelector('.cx-list-scroll')
      return { subgroups, overflowX: sidebar.scrollWidth - sidebar.clientWidth }
    }`)

    assert.equal(expandedMetrics.subgroups.length, 3)
    assert.equal(expandedMetrics.subgroups[0].collapsed, 'false')
    assert.equal(expandedMetrics.subgroups[0].cards[0].title, '远端节点构建缓存与镜像诊断')
    assert.equal(expandedMetrics.subgroups[0].cards[0].offline, 'true')
    assert.equal(expandedMetrics.subgroups[0].cards[0].badgeBorderStyle, 'dashed')
    assert.ok(
      expandedMetrics.subgroups[0].cards[0].rowOpacity >= 0.55
        && expandedMetrics.subgroups[0].cards[0].rowOpacity <= 0.7,
    )
    assert.ok(expandedMetrics.overflowX <= 1)
    await saveShot(cdp, 'offline-subgroup-light-expanded.png')

    // 3. Dark theme — expanded & collapsed shots
    await cdp.evalJson(`async () => {
      window.__offlineHarness.setTheme('dark')
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    }`)
    await saveShot(cdp, 'offline-subgroup-dark-expanded.png')

    // Collapse back in Dark theme
    await cdp.evalJson(`async () => {
      for (const btn of document.querySelectorAll('[data-offline-subgroup-toggle]')) {
        btn.click()
      }
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    }`)
    await saveShot(cdp, 'offline-subgroup-dark-collapsed.png')

    // 4. Live peer reconnect: yijie-mac transitions offline -> online -> restores exact original order in 置顶!
    const reconnectMetrics = await cdp.evalJson(`async () => {
      window.__offlineHarness.setPeerStatus('node_yijie', 'online')
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      const pinnedSection = document.querySelector('section[data-section-kind="pinned"]')
      const pinnedTitles = Array.from(pinnedSection.querySelectorAll('.cx-conversation-item .cx-row-title')).map(el => el.textContent.trim())
      const pinnedHasOfflineSubgroup = Boolean(pinnedSection.querySelector('[data-offline-subgroup]'))
      const remainingSubgroups = Array.from(document.querySelectorAll('[data-offline-subgroup]')).map(el => el.dataset.offlineSubgroup)
      return { pinnedTitles, pinnedHasOfflineSubgroup, remainingSubgroups }
    }`)

    assert.equal(reconnectMetrics.pinnedHasOfflineSubgroup, false)
    assert.deepEqual(reconnectMetrics.pinnedTitles, [
      '主控台布局与会话侧栏体验优化',
      '远端节点构建缓存与镜像诊断',
      '跨节点 MCP 能力路由联调',
    ])
    assert.deepEqual(reconnectMetrics.remainingSubgroups, ['custom:grp-mesh::__offline__'])
    await saveShot(cdp, 'offline-subgroup-dark-reconnected.png')

    assert.deepEqual(cdp.exceptions, [], `unexpected runtime exceptions: ${cdp.exceptions.join('; ')}`)
  } finally {
    if (cdp) await cdp.close()
    if (server) await new Promise(resolve => server.close(resolve))
    await rm(workDir, { recursive: true, force: true })
  }
})
