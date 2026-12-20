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
import './source-imports.mjs'

const { messages } = await import('../src/locales.ts')
const { mcpAppStrings } = await import('../src/locales-mcp-apps.ts')
const { buildSandboxedMcpAppSrcDoc } = await import('../src/mcp-app-theme.ts')
const {
  buildMcpAppContextOrigin,
  createMcpAppChatHandlers,
  formatMcpAppModelContextExcerpt,
} = await import('../src/mcp-app-composer.ts')
const { replaceQuoteChipByOrigin } = await import('../src/quote-attachment.ts')
const { foldFinishedTurnSegments } = await import('../src/turn-process-folding.ts')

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
const makeCopy = (lang = 0) => {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

test('MCP App locale keys are strictly lowercase kebab-case', () => {
  const kebabRe = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/u
  const keys = Object.keys(mcpAppStrings)
  assert.ok(keys.length >= 10)
  for (const key of keys) assert.match(key, kebabRe, `invalid key: ${key}`)
})

test('buildSandboxedMcpAppSrcDoc prepends strict escaped CSP meta before executable tags', () => {
  const csp = "default-src 'none'; script-src 'unsafe-inline'; connect-src https://api.example.com\r\n"
  const normalOut = buildSandboxedMcpAppSrcDoc(
    '<!doctype html><html><head><title>Demo</title><script>1</script></head><body>ok</body></html>',
    csp,
  )
  const metaIdx = normalOut.indexOf('<meta http-equiv="Content-Security-Policy"')
  assert.ok(metaIdx > 0 && metaIdx < normalOut.indexOf('<script>'))
  assert.ok(!normalOut.includes('\r') && !normalOut.includes('\n'))

  const hostileOut = buildSandboxedMcpAppSrcDoc('<script>evil()</script><head><title>Late</title></head>', csp)
  assert.ok(
    hostileOut.indexOf('<meta http-equiv="Content-Security-Policy"') < hostileOut.indexOf('<script>evil()'),
  )
  assert.ok(buildSandboxedMcpAppSrcDoc('<div>bare</div>', '').includes("default-src 'none'"))
})

test('foldFinishedTurnSegments keeps live MCP App tool calls unfolded inside completed turns', () => {
  const tool = (id, name, text) => ({
    id,
    kind: 'tool',
    text,
    activity: {
      contract: 'cordisx.platform-history-activity/v1',
      schemaVersion: 1,
      kind: 'tool',
      state: 'completed',
      name,
    },
  })
  const items = [
    { id: 'u1', kind: 'user-message', text: 'Open task dashboard' },
    tool('t-ordinary-1', 'bash', 'ls -la'),
    tool('t-mcp-app', 'mcp__tasks__open_board', 'tasks / open_board'),
    tool('t-ordinary-2', 'read_file', 'git status'),
    { id: 'a1', kind: 'assistant-message', text: 'Here is your interactive task board.' },
  ]

  const segments = foldFinishedTurnSegments(items, 'completed', [], new Set(['t-mcp-app']))
  assert.deepEqual(segments.map(s => s.kind), ['message', 'activity-run', 'mcp-app', 'activity-run', 'message'])
  assert.equal(segments[2].item.id, 't-mcp-app')

  const withoutMcp = foldFinishedTurnSegments(items, 'completed', [], new Set())
  assert.deepEqual(withoutMcp.map(s => s.kind), ['message', 'activity-run', 'message'])
  assert.equal(withoutMcp[1].entries.length, 3)
})

test('createMcpAppChatHandlers wires ui/message and ui/update-model-context into immutable composer chips', async () => {
  const t = makeCopy(1)
  let quotes = []
  let draft = { text: '', note: '' }
  const sentDirect = []
  const feedback = []
  let focused = 0

  const replaceAppContextChip = input => {
    const res = replaceQuoteChipByOrigin(
      quotes,
      input.originSummary,
      input.excerpt ? { excerpt: input.excerpt, roleLabel: input.roleLabel, turnId: input.turnId } : undefined,
    )
    if (!res.ok) return { ok: false }
    quotes = [...res.quotes]
    return { ok: true, cleared: 'cleared' in res }
  }

  const handlers = createMcpAppChatHandlers({
    t,
    draft,
    canSendDirect: true,
    sendDirect: async text => void sentDirect.push(text),
    editDraft: next => {
      draft = next
    },
    focusComposer: () => {
      focused += 1
    },
    replaceAppContextChip,
    onFeedback: msg => feedback.push(msg),
  })

  const excerpt = formatMcpAppModelContextExcerpt({
    text: 'Selected sprint: Q4 Release',
    resourceLinks: [{ uri: 'ui://tasks/sprint/q4', title: 'Sprint Q4' }],
    content: [],
    cleared: false,
  })
  assert.ok(excerpt.includes('Selected sprint: Q4 Release') && excerpt.includes('[Sprint Q4](ui://tasks/sprint/q4)'))

  handlers.onMcpAppModelContext({
    serverName: 'tasks',
    toolName: 'open_board',
    title: 'Task Board',
    turnId: 'turn-1',
    payload: {
      text: 'Selected sprint: Q4 Release',
      resourceLinks: [{ uri: 'ui://tasks/sprint/q4', title: 'Sprint Q4' }],
      content: [],
      cleared: false,
    },
  })
  assert.equal(quotes.length, 1)
  assert.equal(quotes[0].originSummary, buildMcpAppContextOrigin('tasks', 'open_board'))

  // Replace existing chip from same app rather than duplicating
  handlers.onMcpAppModelContext({
    serverName: 'tasks',
    toolName: 'open_board',
    title: 'Task Board',
    turnId: 'turn-1',
    payload: { text: 'Selected sprint: Q1 Next', resourceLinks: [], content: [], cleared: false },
  })
  assert.equal(quotes.length, 1)
  assert.equal(quotes[0].fullText, 'Selected sprint: Q1 Next')

  // Clear chip
  handlers.onMcpAppModelContext({
    serverName: 'tasks',
    toolName: 'open_board',
    title: 'Task Board',
    payload: { resourceLinks: [], content: [], cleared: true },
  })
  assert.equal(quotes.length, 0)

  // ui/message sends directly when idle & empty draft
  await handlers.onMcpAppMessage({
    serverName: 'tasks',
    toolName: 'open_board',
    payload: {
      role: 'user',
      text: 'Summarize overdue tasks',
      content: [{ type: 'text', text: 'Summarize overdue tasks' }],
    },
  })
  assert.deepEqual(sentDirect, ['Summarize overdue tasks'])
  assert.equal(focused, 0)

  // When user already has a draft, ui/message drafts safely without clobbering
  const draftHandlers = createMcpAppChatHandlers({
    t,
    draft: { text: 'Existing note:', note: '' },
    canSendDirect: false,
    sendDirect: async () => {},
    editDraft: next => {
      draft = next
    },
    focusComposer: () => {
      focused += 1
    },
    replaceAppContextChip,
    onFeedback: msg => feedback.push(msg),
  })
  await draftHandlers.onMcpAppMessage({
    serverName: 'tasks',
    toolName: 'open_board',
    payload: { role: 'user', text: 'Append follow-up', content: [{ type: 'text', text: 'Append follow-up' }] },
  })
  assert.equal(draft.text, 'Existing note:\n\nAppend follow-up')
  assert.equal(focused, 1)
  assert.ok(feedback.length >= 4)
})

const DEMO_BOARD_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}html,body{margin:0;padding:0;background:var(--color-background-primary,#16191f);color:var(--color-text-primary,#edf0f4);font:13px/1.45 var(--font-sans,system-ui,sans-serif)}
.wrap{padding:14px 16px;display:flex;flex-direction:column;gap:10px}.top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.h{font-size:14px;font-weight:600;margin:0}.pill{font-size:11px;padding:2px 8px;border-radius:999px;background:var(--color-background-info,rgba(69,130,230,.16));color:var(--color-text-info,#4582e6);border:1px solid var(--color-border-primary,#303642)}
.rows{display:flex;flex-direction:column;gap:6px}.row{display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-radius:8px;background:var(--color-background-secondary,#1e222a);border:1px solid var(--color-border-primary,#303642)}
.meta{font-size:11.5px;color:var(--color-text-secondary,#9ca5b5)}.actions{display:flex;flex-wrap:wrap;gap:8px;padding-top:2px}
button{appearance:none;border-radius:7px;padding:6px 11px;font:500 12px/1.2 var(--font-sans,system-ui,sans-serif);cursor:pointer;border:1px solid var(--color-border-primary,#303642);background:var(--color-background-secondary,#1e222a);color:var(--color-text-primary,#edf0f4)}
button.primary{background:var(--color-text-info,#4582e6);border-color:transparent;color:#fff}
.expanded-note{padding:10px 12px;border-radius:8px;background:var(--color-background-success,rgba(70,191,150,.16));color:var(--color-text-success,#46bf96);font-size:12px}
</style></head><body><div class="wrap" id="app">
<div class="top"><h2 class="h">Sprint Board</h2><span class="pill" id="theme-pill">theme: pending</span></div>
<div class="meta" id="meta-line">Waiting…</div><div class="rows" id="rows"></div>
<div class="actions"><button type="button" class="primary" id="btn-call-tool">Toggle T-102</button><button type="button" id="btn-attach-ctx">Attach Context</button><button type="button" id="btn-send-msg">Send Follow-up</button></div>
<div class="expanded-note" id="extra" style="display:none"></div></div><script>(function(){
let rpcId=1;const pending=new Map();const st={theme:'unknown',mode:'inline',origin:window.origin,parentBlocked:false,input:null,tasks:[]};
try{void window.parent.document.title;st.parentBlocked=false}catch(_e){st.parentBlocked=true}
const applyVars=v=>{if(!v)return;for(const[k,val]of Object.entries(v))document.documentElement.style.setProperty(k,val)};
const render=()=>{document.getElementById('theme-pill').textContent='theme: '+st.theme+' · '+st.mode;
document.getElementById('meta-line').textContent='Project: '+(st.input?.project||'unknown')+' · Origin: '+st.origin+' · Isolated: '+st.parentBlocked;
const rows=document.getElementById('rows');rows.innerHTML='';for(const tk of st.tasks){const el=document.createElement('div');el.className='row';el.innerHTML='<span><strong>'+tk.id+'</strong> · '+tk.title+'</span><span class="meta">'+tk.status+'</span>';rows.appendChild(el)}};
const req=(method,params)=>{const id=rpcId++;return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});window.parent.postMessage({jsonrpc:'2.0',id,method,params},'*')})};
const notify=(method,params)=>window.parent.postMessage({jsonrpc:'2.0',method,params},'*');
window.addEventListener('message',e=>{const m=e.data;if(!m||m.jsonrpc!=='2.0')return;
if(m.id!==undefined&&pending.has(m.id)){const h=pending.get(m.id);pending.delete(m.id);if(m.error)h.reject(m.error);else h.resolve(m.result);return}
if(m.method==='ui/notifications/tool-input'){st.input=m.params?.arguments||{};render()}
else if(m.method==='ui/notifications/tool-result'){if(Array.isArray(m.params?.structuredContent?.tasks))st.tasks=m.params.structuredContent.tasks;render();notify('ui/size-change',{height:252})}
else if(m.method==='ui/notifications/host-context-changed'){if(m.params?.theme)st.theme=m.params.theme;if(m.params?.displayMode)st.mode=m.params.displayMode;applyVars(m.params?.styles?.variables);render()}});
document.getElementById('btn-call-tool').addEventListener('click',async()=>{const res=await req('tools/call',{name:'toggle_task',arguments:{id:'T-102'}});
if(Array.isArray(res?.structuredContent?.tasks))st.tasks=res.structuredContent.tasks;
const ex=document.getElementById('extra');ex.style.display='block';ex.textContent='Updated via tools/call: T-102 Done (origin='+st.origin+', isolated='+st.parentBlocked+')';render();notify('ui/size-change',{height:340})});
document.getElementById('btn-attach-ctx').addEventListener('click',()=>req('ui/update-model-context',{content:[{type:'text',text:'Task T-102 marked Done in Q4 Board'},{type:'resource_link',uri:'ui://tasks/board/q4',title:'Q4 Board'}]}));
document.getElementById('btn-send-msg').addEventListener('click',()=>req('ui/message',{role:'user',content:[{type:'text',text:'Please draft the release summary for Q4 Board.'}]}));
req('ui/initialize',{protocolVersion:'2026-01-26',appInfo:{name:'SprintBoardApp',version:'1.0.0'},appCapabilities:{}}).then(init=>{
st.theme=init?.hostContext?.theme||'light';st.mode=init?.hostContext?.displayMode||'inline';applyVars(init?.hostContext?.styles?.variables);render();notify('ui/notifications/initialized',{})});
})();</script></body></html>`

const DEMO_SPARK_HTML = `<!doctype html><html><head><style>
body{margin:0;padding:10px 14px;background:var(--color-background-secondary,#1e222a);color:var(--color-text-primary,#edf0f4);font:12.5px/1.4 var(--font-sans,system-ui,sans-serif);border-radius:10px}
.b{display:flex;justify-content:space-between;align-items:center}
</style></head><body><div class="b"><span><strong>Borderless Telemetry Spark</strong> · 99.98% uptime</span><span id="t"></span></div><script>
window.addEventListener('message',e=>{const m=e.data;if(!m||m.jsonrpc!=='2.0')return;
if(m.id===1&&m.result){const hc=m.result.hostContext||{};for(const[k,v]of Object.entries(hc.styles?.variables||{}))document.documentElement.style.setProperty(k,v);
document.getElementById('t').textContent=hc.theme||'light';window.parent.postMessage({jsonrpc:'2.0',method:'ui/notifications/initialized',params:{}},'*');window.parent.postMessage({jsonrpc:'2.0',method:'ui/size-change',params:{height:84}},'*')}
if(m.method==='ui/notifications/host-context-changed'&&m.params){if(m.params.theme)document.getElementById('t').textContent=m.params.theme;
for(const[k,v]of Object.entries(m.params.styles?.variables||{}))document.documentElement.style.setProperty(k,v)}});
window.parent.postMessage({jsonrpc:'2.0',id:1,method:'ui/initialize',params:{protocolVersion:'2026-01-26',appInfo:{name:'Spark',version:'1.0.0'}}},'*');
</script></body></html>`

async function buildChromeHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const harnessSource = `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { McpAppCard } from ${p('src/mcp-app-card.tsx')}
import { ComposerQuoteChips } from ${p('src/composer-quote-chips.tsx')}
import { buildMcpAppContextOrigin, formatMcpAppModelContextExcerpt } from ${p('src/mcp-app-composer.ts')}
import { messages } from ${p('src/locales.ts')}
import { replaceQuoteChipByOrigin } from ${p('src/quote-attachment.ts')}

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"
const dict = messages(0)
const t = key => dict[key] ?? key
const telemetry = { resolveCalls: 0, toolCalls: [], sentMessages: [], contextUpdates: [] }
window.__TEST_STATE__ = telemetry

const mcpApps = {
  contract: 'cordisx.platform-mcp-apps/v1',
  schemaVersion: 1,
  async resolveToolUi(input) {
    telemetry.resolveCalls += 1
    if (input.toolName === 'unsupported_tool') return { supported: false, reason: 'no-ui-resource' }
    if (input.toolName === 'spark_widget') {
      return {
        supported: true, serverName: 'metrics', toolName: 'spark_widget', resourceUri: 'ui://metrics/spark.html',
        html: ${JSON.stringify(DEMO_SPARK_HTML)}, mimeType: 'text/html;profile=mcp-app',
        csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] },
        cspHeader: CSP, prefersBorder: false, visibility: ['model', 'app'], title: 'Live Uptime Spark',
      }
    }
    return {
      supported: true, serverName: 'tasks', toolName: 'open_board', resourceUri: 'ui://tasks/board.html',
      html: ${JSON.stringify(DEMO_BOARD_HTML)}, mimeType: 'text/html;profile=mcp-app',
      csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] },
      cspHeader: CSP, prefersBorder: true, visibility: ['model', 'app'], title: 'Q4 Sprint Task Board',
    }
  },
  async callTool(input) {
    telemetry.toolCalls.push(input)
    return {
      ok: true,
      result: {
        content: [{ type: 'text', text: 'Toggled T-102' }],
        structuredContent: {
          tasks: [
            { id: 'T-101', title: 'Ship SEP-1865 Host CSP', status: 'Done' },
            { id: 'T-102', title: 'Wire Sandboxed Iframe Card', status: 'Done' },
          ],
        },
      },
    }
  },
}

function Harness() {
  const [theme, setTheme] = useState('dark')
  const [quotes, setQuotes] = useState([])
  window.__SET_THEME__ = next => setTheme(next)
  const initialTasks = [
    { id: 'T-101', title: 'Ship SEP-1865 Host CSP', status: 'Done' },
    { id: 'T-102', title: 'Wire Sandboxed Iframe Card', status: 'In Progress' },
  ]
  return (
    <div className="harness-shell" data-cordisx-app-theme={theme}>
      <div className="harness-chat">
        <div className="harness-user-msg">帮我打开 Q4 Sprint 看板并展示实时可用性指标</div>
        <McpAppCard
          t={t}
          item={{ id: 'step-board', kind: 'tool', text: 'tasks / open_board\\noutput:\\n{"project":"Q4-Launch"}' }}
          detected={{
            serverName: 'tasks', toolName: 'open_board', rawName: 'mcp__tasks__open_board', source: 'prefixed-mcp',
            toolInput: { project: 'Q4-Launch' },
            toolResult: { content: [{ type: 'text', text: 'Loaded 2 tasks' }], structuredContent: { tasks: initialTasks } },
            resourceUri: 'ui://tasks/board.html',
          }}
          mcpApps={mcpApps}
          turnId="turn-demo-1"
          onSendMessage={req => { telemetry.sentMessages.push(req); return {} }}
          onUpdateModelContext={req => {
            telemetry.contextUpdates.push(req)
            const excerpt = formatMcpAppModelContextExcerpt(req.payload)
            setQuotes(current => {
              const res = replaceQuoteChipByOrigin(
                current,
                buildMcpAppContextOrigin(req.serverName, req.toolName),
                excerpt ? { excerpt, roleLabel: t('mcp.app.badge') + ' · ' + (req.title || req.toolName), turnId: req.turnId } : undefined,
              )
              return res.ok ? [...res.quotes] : current
            })
          }}
        />
        <McpAppCard
          t={t}
          item={{ id: 'step-spark', kind: 'tool', text: 'metrics / spark_widget' }}
          detected={{ serverName: 'metrics', toolName: 'spark_widget', rawName: 'metrics / spark_widget', source: 'slash-scoped', toolInput: {}, resourceUri: 'ui://metrics/spark.html' }}
          mcpApps={mcpApps}
        />
        <McpAppCard
          t={t}
          item={{ id: 'step-fallback', kind: 'tool', text: 'plain / unsupported_tool' }}
          detected={{ serverName: 'plain', toolName: 'unsupported_tool', rawName: 'plain / unsupported_tool', source: 'slash-scoped', toolInput: {} }}
          mcpApps={mcpApps}
          fallback={<div className="fallback-row" data-fallback-tool="true">Standard tool activity: unsupported_tool</div>}
        />
        <div className="harness-composer">
          <ComposerQuoteChips t={t} quotes={quotes} onRemove={id => setQuotes(cur => cur.filter(q => q.id !== id))} />
          <div className="harness-composer-hint">输入消息或继续与 MCP 应用交互…</div>
        </div>
      </div>
    </div>
  )
}
createRoot(document.getElementById('root')).render(<Harness />)
`

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'\nexport const Icon = ({ className }) => <span className={className} aria-hidden='true'>×</span>\n`,
    'utf8',
  )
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
html,body{margin:0;padding:0;font-family:system-ui,-apple-system,sans-serif}
.harness-shell[data-cordisx-app-theme="dark"]{--cx-surface:#14171c;--cx-surface-raised:#1c2028;--cx-hover:rgba(255,255,255,.08);--cx-text:#edf0f4;--cx-muted:#9ca5b5;--cx-border:#2e3440;--cx-primary:#4582e6;--cx-focus:#699ef5;--cx-danger:#de6670;--cx-success:#46bf96;--cx-warning:#e8935c;background:#101318;color:var(--cx-text);color-scheme:dark}
.harness-shell[data-cordisx-app-theme="light"]{--cx-surface:#fff;--cx-surface-raised:#f6f8fa;--cx-hover:rgba(0,0,0,.06);--cx-text:#1b1f24;--cx-muted:#57606a;--cx-border:#d0d7de;--cx-primary:#2667d4;--cx-focus:#2667d4;--cx-danger:#cf222e;--cx-success:#1a7f37;--cx-warning:#9a6700;background:#f3f5f8;color:var(--cx-text);color-scheme:light}
.harness-shell{min-height:100vh;padding:24px;box-sizing:border-box}.harness-chat{max-width:820px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
.harness-user-msg{align-self:flex-end;padding:9px 14px;border-radius:14px;background:color-mix(in srgb,var(--cx-primary) 16%,var(--cx-surface-raised));font-size:13.5px}
.fallback-row{font-size:12.5px;color:var(--cx-muted);padding:4px 6px}
.harness-composer{margin-top:4px;padding:10px 12px;border-radius:12px;border:1px solid var(--cx-border);background:var(--cx-surface-raised);display:flex;flex-direction:column;gap:6px}
.harness-composer-hint{font-size:13px;color:var(--cx-muted)}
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
      '--window-size=980,860',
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
        // ignore if already exited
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
    if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    }
  })

  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })

  await send('Runtime.enable')
  await send('Page.enable')
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })

  const evalJs = async (expression, opts = {}) => {
    const res = await send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true, ...(opts.contextId ? { contextId: opts.contextId } : {}) },
      opts.sessionId,
    )
    if (res.exceptionDetails) throw new Error(`CDP eval error: ${res.exceptionDetails.text}`)
    return res.result?.value
  }

  const waitFor = async (expression, timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const val = await evalJs(expression)
      if (val) return val
      await new Promise(r => setTimeout(r, 60))
    }
    const diag = await evalJs(
      `({ state: window.__TEST_STATE__, chips: document.querySelectorAll('.cx-quote-chip').length })`,
    ).catch(() => null)
    throw new Error(
      `Timed out waiting for: ${expression} | diag=${JSON.stringify(diag)} | exceptions=${JSON.stringify(exceptions)}`,
    )
  }

  return {
    send,
    evalJs,
    waitFor,
    exceptions,
    close: async () => {
      try {
        ws.close()
      } catch { /* ignore */ }
      proc.kill('SIGTERM')
      await new Promise(r => setTimeout(r, 150))
    },
  }
}

test('Real headless Chrome CDP: sandboxed MCP App handshake, tools/call, auto-height, ui/message, context chip, Dark/Light sync, and fallback', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome binary not available in this environment')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-mcp-app-cdp-'))
  let server
  let cdp

  try {
    const distDir = await buildChromeHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, path.join(workDir, 'chrome-profile'), started.url)

    // 1. Wait for both MCP App cards to complete ui/initialize + auto-height layout settle + fallback render
    await cdp.waitFor(`(() => {
      const board = document.querySelector('[data-step-id="step-board"]');
      const spark = document.querySelector('[data-step-id="step-spark"]');
      const fb = document.querySelector('[data-fallback-tool="true"]');
      const iframe = board?.querySelector('iframe.cx-mcp-app-iframe');
      return Boolean(
        board?.dataset.initialized === 'true' && spark?.dataset.initialized === 'true' && fb
        && iframe && iframe.getBoundingClientRect().height >= 248
      );
    })()`)

    // 2. Verify strict sandbox (NO allow-same-origin), CSP meta injection, prefersBorder, heights, and progressive fallback
    const initialState = await cdp.evalJs(`(() => {
      const board = document.querySelector('[data-step-id="step-board"]');
      const spark = document.querySelector('[data-step-id="step-spark"]');
      const iframe = board.querySelector('iframe.cx-mcp-app-iframe');
      const srcdoc = iframe.getAttribute('srcdoc') || '';
      return {
        sandbox: iframe.getAttribute('sandbox'),
        hasCspMeta: srcdoc.includes('<meta http-equiv="Content-Security-Policy"'),
        cspBeforeScript: srcdoc.indexOf('<meta http-equiv="Content-Security-Policy"') < srcdoc.indexOf('<script>'),
        boardBorder: board.dataset.prefersBorder,
        sparkBorder: spark.dataset.prefersBorder,
        boardHeight: iframe.style.height,
        sparkHeight: spark.querySelector('iframe.cx-mcp-app-iframe').style.height,
        fallbackCards: document.querySelectorAll('[data-step-id="step-fallback"]').length,
        fallbackText: document.querySelector('[data-fallback-tool="true"]').textContent,
      };
    })()`)

    assert.equal(initialState.sandbox, 'allow-scripts allow-forms')
    assert.ok(!initialState.sandbox.includes('allow-same-origin'))
    assert.equal(initialState.hasCspMeta, true)
    assert.equal(initialState.cspBeforeScript, true)
    assert.equal(initialState.boardBorder, 'true')
    assert.equal(initialState.sparkBorder, 'false')
    assert.equal(initialState.boardHeight, '252px')
    assert.equal(initialState.sparkHeight, '84px')
    assert.equal(initialState.fallbackCards, 0)
    assert.match(initialState.fallbackText, /Standard tool activity/)

    // 3. Locate the sandboxed iframe's isolated execution context (OOPIF target or in-process frame)
    const resolveBoardFrameEval = async () => {
      const frameTree = await cdp.send('Page.getFrameTree')
      for (const child of frameTree.frameTree.childFrames || []) {
        const world = await cdp.send('Page.createIsolatedWorld', { frameId: child.frame.id, worldName: 'probe' })
        if (
          await cdp.evalJs(`Boolean(document.getElementById('btn-call-tool'))`, { contextId: world.executionContextId })
        ) {
          return expr => cdp.evalJs(expr, { contextId: world.executionContextId })
        }
      }
      const { targetInfos } = await cdp.send('Target.getTargets')
      for (const target of targetInfos) {
        if (target.type !== 'iframe') continue
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })
        if (await cdp.evalJs(`Boolean(document.getElementById('btn-call-tool'))`, { sessionId })) {
          return expr => cdp.evalJs(expr, { sessionId })
        }
      }
      throw new Error('Could not locate sandboxed board iframe execution context')
    }
    const evalBoardFrame = await resolveBoardFrameEval()

    const iframeProbe = await evalBoardFrame(`({
      origin: window.origin,
      themePill: document.getElementById('theme-pill')?.textContent,
      metaLine: document.getElementById('meta-line')?.textContent,
      rowCount: document.querySelectorAll('#rows .row').length,
      btnCallRect: document.getElementById('btn-call-tool')?.getBoundingClientRect()?.toJSON(),
      btnCtxRect: document.getElementById('btn-attach-ctx')?.getBoundingClientRect()?.toJSON(),
      btnMsgRect: document.getElementById('btn-send-msg')?.getBoundingClientRect()?.toJSON(),
    })`)
    assert.equal(iframeProbe.origin, 'null')
    assert.equal(iframeProbe.themePill, 'theme: dark · inline')
    assert.match(iframeProbe.metaLine, /Project: Q4-Launch/)
    assert.match(iframeProbe.metaLine, /Isolated: true/)
    assert.equal(iframeProbe.rowCount, 2)

    // 4. Real interactive button clicks inside sandboxed iframe -> tools/call + ui/size-change (340px), context chip, ui/message
    const iframeBox = await cdp.evalJs(
      `document.querySelector('[data-step-id="step-board"] iframe').getBoundingClientRect().toJSON()`,
    )
    const clickInIframe = async (rect, buttonId) => {
      const x = Math.round(iframeBox.left + rect.left + rect.width / 2)
      const y = Math.round(iframeBox.top + rect.top + rect.height / 2)
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
      // Verify click landed; if Chrome headless OOPIF dropped top-target synthetic coordinates, trigger click directly in iframe context
      const clicked = await evalBoardFrame(
        `Boolean(document.activeElement && document.activeElement.id === ${JSON.stringify(buttonId)})`,
      )
      if (!clicked) {
        await evalBoardFrame(`document.getElementById(${JSON.stringify(buttonId)}).click()`)
      }
    }

    await clickInIframe(iframeProbe.btnCallRect, 'btn-call-tool')
    await cdp.waitFor(
      `document.querySelector('[data-step-id="step-board"] iframe').getBoundingClientRect().height >= 336`,
    )
    await clickInIframe(iframeProbe.btnCtxRect, 'btn-attach-ctx')
    await cdp.waitFor(`document.querySelectorAll('.cx-quote-chip').length === 1`)
    await clickInIframe(iframeProbe.btnMsgRect, 'btn-send-msg')
    await cdp.waitFor(`window.__TEST_STATE__.sentMessages.length === 1`)

    const afterInteractions = await cdp.evalJs(`({
      toolCalls: window.__TEST_STATE__.toolCalls,
      sentMessages: window.__TEST_STATE__.sentMessages,
      heightStyle: document.querySelector('[data-step-id="step-board"] iframe').style.height,
      chipText: document.querySelector('.cx-quote-chip-text')?.textContent,
      chipEditable: document.querySelector('.cx-quote-chip')?.getAttribute('contenteditable'),
    })`)
    assert.equal(afterInteractions.heightStyle, '340px')
    assert.deepEqual(afterInteractions.toolCalls, [
      { serverName: 'tasks', toolName: 'toggle_task', arguments: { id: 'T-102' } },
    ])
    assert.equal(afterInteractions.sentMessages[0].payload.text, 'Please draft the release summary for Q4 Board.')
    assert.match(afterInteractions.chipText, /Task T-102 marked Done/)
    assert.equal(afterInteractions.chipEditable, 'false')

    const screenshotDir = process.env.MCP_APP_SCREENSHOT_DIR
    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true })
      const darkShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(screenshotDir, 'mcp-app-card-dark.png'), Buffer.from(darkShot.data, 'base64'))
    }

    // 5. Header controls: wide toggle + displayMode push, raw output drawer
    await cdp.evalJs(`document.querySelector('[data-step-id="step-board"] [data-mcp-action="wide"]').click()`)
    await cdp.waitFor(`document.querySelector('[data-step-id="step-board"]').dataset.wide === 'true'`)
    assert.equal(await evalBoardFrame(`document.getElementById('theme-pill')?.textContent`), 'theme: dark · fullscreen')
    await cdp.evalJs(`document.querySelector('[data-step-id="step-board"] [data-mcp-action="wide"]').click()`)

    await cdp.evalJs(`document.querySelector('[data-step-id="step-board"] [data-mcp-action="raw"]').click()`)
    await cdp.waitFor(`Boolean(document.querySelector('[data-step-id="step-board"] [data-mcp-raw="true"]'))`)
    await cdp.evalJs(`document.querySelector('[data-step-id="step-board"] [data-mcp-action="raw"]').click()`)

    // 6. Live Dark -> Light theme sync via MutationObserver (without reloading iframe!)
    await cdp.evalJs(`window.__SET_THEME__('light')`)
    await cdp.waitFor(`document.querySelector('.harness-shell').dataset.cordisxAppTheme === 'light'`)
    const lightThemePill = await new Promise((resolve, reject) => {
      const deadline = Date.now() + 4000
      const poll = async () => {
        const text = await evalBoardFrame(`document.getElementById('theme-pill')?.textContent`)
        if (text && text.startsWith('theme: light')) return resolve(text)
        if (Date.now() > deadline) return reject(new Error(`Expected light theme sync, got: ${text}`))
        setTimeout(poll, 50)
      }
      void poll()
    })
    assert.equal(lightThemePill, 'theme: light · inline')

    if (screenshotDir) {
      await new Promise(r => setTimeout(r, 120))
      const lightShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(screenshotDir, 'mcp-app-card-light.png'), Buffer.from(lightShot.data, 'base64'))
    }

    // 7. Collapse/expand & Reload re-handshake
    await cdp.evalJs(`document.querySelector('[data-step-id="step-board"] [data-mcp-action="collapse"]').click()`)
    await cdp.waitFor(`document.querySelector('[data-step-id="step-board"]').dataset.collapsed === 'true'`)
    await cdp.evalJs(`document.querySelector('[data-step-id="step-board"] [data-mcp-action="collapse"]').click()`)
    await cdp.waitFor(`document.querySelector('[data-step-id="step-board"]').dataset.initialized === 'true'`)

    const resolveBefore = await cdp.evalJs(`window.__TEST_STATE__.resolveCalls`)
    await cdp.evalJs(`document.querySelector('[data-step-id="step-board"] [data-mcp-action="reload"]').click()`)
    await cdp.waitFor(`window.__TEST_STATE__.resolveCalls > ${resolveBefore}`)
    await cdp.waitFor(`document.querySelector('[data-step-id="step-board"]').dataset.initialized === 'true'`)

    assert.equal(cdp.exceptions.length, 0, `Unexpected exceptions: ${JSON.stringify(cdp.exceptions)}`)
  } finally {
    if (cdp) await cdp.close()
    if (server) server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {})
  }
})
