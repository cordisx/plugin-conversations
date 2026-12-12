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

async function buildSkillMentionsHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React, { useImperativeHandle, useRef } from 'react'
export const Button = ({ children, variant, presentation, ...rest }) => (
  <button type='button' data-variant={variant} data-presentation={presentation} {...rest}>{children}</button>
)
export const Icon = ({ name, className, ...rest }) => (
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
    <svg viewBox='0 0 16 16' fill='none' stroke='currentColor' strokeWidth='1.4'>
      <circle cx='8' cy='8' r='5' />
    </svg>
  </span>
)
export const BrandIcon = ({ brand, className, ...rest }) => (
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-brand={brand} {...rest}>
    <svg viewBox='0 0 16 16' fill='currentColor'><circle cx='8' cy='8' r='5' /></svg>
  </span>
)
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
export const SearchableMenu = ({ trigger }) => trigger
export const SessionExecutionPolicyControl = () => (
  <button type='button' className='cx-composer-pill cx-perm-pill'>Ask</button>
)
export const MarkdownEditor = React.forwardRef(function MarkdownEditorShim(
  { value, onValueChange, onSelectionChange, onKeyDown, className, placeholder, disabled, 'aria-label': ariaLabel, maxLength },
  ref,
) {
  const textareaRef = useRef(null)
  useImperativeHandle(ref, () => ({
    focus: opts => textareaRef.current?.focus(opts),
    getSelection: () => ({
      start: textareaRef.current?.selectionStart ?? value.length,
      end: textareaRef.current?.selectionEnd ?? value.length,
    }),
    setSelection: (start, end) => {
      if (textareaRef.current) textareaRef.current.setSelectionRange(start, end)
    },
  }))
  return (
    <textarea
      ref={textareaRef}
      data-test-composer-input='true'
      className={['cx-composer-textarea', className].filter(Boolean).join(' ')}
      aria-label={ariaLabel}
      placeholder={placeholder}
      disabled={disabled}
      maxLength={maxLength}
      value={value}
      onChange={e => onValueChange(e.currentTarget.value)}
      onSelect={e =>
        onSelectionChange?.({
          start: e.currentTarget.selectionStart ?? 0,
          end: e.currentTarget.selectionEnd ?? 0,
        })}
      onKeyDown={onKeyDown}
    />
  )
})
`,
    'utf8',
  )

  const harnessSource = `
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CreateComposer } from ${p('src/create-composer.tsx')}
import { messages } from ${p('src/locales.ts')}
import ${p('src/conversation.css')}
import ${p('src/message-history.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/composer-workspace-badge.css')}
import ${p('src/workspace-mention-picker.css')}
import ${p('src/composer-skill-menu.css')}

const MOCK_SKILLS = [
  {
    name: 'cordisx-plugin-development',
    description: 'Assess feasibility and build, debug, or verify CordisX plugins safely.',
    scope: 'workspace',
    sourceDir: '.agents',
    relativePath: '.agents/skills/cordisx-plugin-development/SKILL.md',
  },
  {
    name: 'codex-release-check',
    description: 'Verify submodule pinning, changelog notes, and CI checks before release.',
    scope: 'workspace',
    sourceDir: '.codex',
    relativePath: '.codex/skills/codex-release-check/SKILL.md',
  },
  {
    name: 'claude-architecture-review',
    description: 'Audit module boundaries, type safety, and error recovery invariants.',
    scope: 'user',
    sourceDir: '.claude',
    relativePath: '~/.claude/skills/claude-architecture-review/SKILL.md',
  },
  {
    name: 'lark-doc',
    description: '读取、创建、编辑飞书云文档（Docx / Wiki）与思维笔记。',
    scope: 'user',
    sourceDir: '.claude-code',
    relativePath: '~/.claude-code/skills/lark-doc/SKILL.md',
  },
  {
    name: 'cordisx',
    description: 'Route and complete CordisX user requests from one unified entry point.',
    scope: 'user',
    sourceDir: '.agents',
    relativePath: '~/.agents/skills/cordisx/SKILL.md',
  },
]

window.__cordisxPlatformWorkspaceSkillsV1 = async req => {
  window.__skillBridgeCalls = (window.__skillBridgeCalls || 0) + 1
  window.__lastSkillBridgeReq = req
  return { ok: true, skills: MOCK_SKILLS }
}

const dict = messages(0)
const t = key => dict[key] ?? key

const SAMPLE_MODEL = {
  hostId: 'host-local',
  ref: { providerId: 'codex', modelId: 'gpt-5.4' },
  displayName: 'GPT-5.4',
  features: [],
}

function Harness() {
  const [draft, setDraft] = useState({ text: '', note: '' })
  const [cwd, setCwd] = useState('/Users/dev/cordisxmono')
  const [choices, setChoices] = useState({ effort: '', fastMode: false, mcp: 'default', names: '' })
  const [chosen, setChosen] = useState(JSON.stringify(['host-local', 'codex', 'gpt-5.4']))
  const [providerFilter, setProviderFilter] = useState('codex')
  const [sendCount, setSendCount] = useState(0)
  const fileInputRef = useRef(null)

  const filesController = {
    inputRef: fileInputRef,
    files: [],
    stagedAttachments: [],
    readyStagedAttachments: [],
    reading: false,
    stagedUploading: false,
    pasteRejectionBlocked: false,
    rejections: [],
    disabledPasteNames: [],
    stagingMode: 'memory',
    capability: { canSelectText: true, acceptAttr: '*/*' },
    sendEvaluation: { allowed: true, issues: [] },
    steerEvaluation: { allowed: true, issues: [] },
    openFilePicker: () => undefined,
    handleFileInputChange: () => undefined,
    handlePaste: () => undefined,
    removeFile: () => undefined,
    dismissNotices: () => undefined,
  }

  window.__setDraftForTest = (text, caret = text.length) => {
    const input = document.querySelector('[data-test-composer-input="true"]')
    if (!input) return
    input.focus()
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(input, text)
    input.setSelectionRange(caret, caret)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('select', { bubbles: true }))
  }
  window.__getSendCount = () => sendCount

  return (
    <div className='cx-harness-shell'>
      <div className='cx-harness-chat-preview'>
        <div className='cx-harness-eyebrow'>CordisX Web Chat · Skill Autocomplete</div>
        <div className='cx-harness-bubble'>支持通过「/」「$」提示 .agents、.codex、.claude、.claude-code 技能文件</div>
      </div>
      <CreateComposer
        t={t}
        models={[SAMPLE_MODEL]}
        selectedModel={SAMPLE_MODEL}
        providerFilter={providerFilter}
        setProviderFilter={setProviderFilter}
        chosen={chosen}
        setChosen={setChosen}
        choices={choices}
        setChoices={setChoices}
        cwd={cwd}
        setCwd={setCwd}
        draft={draft}
        onDraftChange={setDraft}
        filesController={filesController}
        busy={false}
        pending={false}
        canCreateAndSend={true}
        docked={true}
        onSend={() => setSendCount(n => n + 1)}
      />
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Harness />)
window.__skillHarnessReady = true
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
        --cx-shadow: #000000;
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
        --cx-shadow: #0f172a;
        background: #ffffff;
        color: #0f172a;
      }
      body { background: var(--cx-surface); color: var(--cx-text); }
      .cx-harness-shell { display: flex; flex-direction: column; justify-content: flex-end; height: 100%; padding: 24px 16px 20px; box-sizing: border-box; }
      .cx-harness-chat-preview { max-width: 50rem; width: 100%; margin: 0 auto auto; padding: 12px 6px 0; display: flex; flex-direction: column; gap: 6px; }
      .cx-harness-eyebrow { font-size: 11px; font-weight: 600; letter-spacing: 0.02em; color: var(--cx-muted); text-transform: uppercase; }
      .cx-harness-bubble { font-size: 13px; color: var(--cx-muted); }
      .cxr-ui-icon { display: inline-flex; align-items: center; justify-content: center; width: 1em; height: 1em; line-height: 0; }
      .cxr-ui-icon > svg { display: block; width: 100%; height: 100%; }
      .cx-composer-send { width: 28px; height: 28px; border-radius: 999px; border: 0; background: var(--cx-primary); color: #fff; display: inline-flex; align-items: center; justify-content: center; }
      .cx-composer-send:disabled { opacity: 0.4; }
      .cx-composer-plus { border: 0; background: transparent; display: inline-flex; align-items: center; justify-content: center; }
      .cx-perm-pill { height: 26px; padding: 0 9px; border-radius: 8px; border: 1px solid var(--cx-border); background: transparent; color: var(--cx-muted); font-size: 12px; }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )

  return outDir
}

test('Headless Chrome verifies / and $ skill autocomplete menus, keyboard insertion, cursor placement, and dark/light rendering', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-skill-mentions-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildSkillMentionsHarness(workDir)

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

    const shotDir = process.env.SKILL_MENTIONS_SHOT_DIR
    const saveShot = async name => {
      if (!shotDir) return
      await mkdir(shotDir, { recursive: true })
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(shotDir, name), Buffer.from(data, 'base64'))
    }

    const waitForSelector = selector =>
      evalJson(`new Promise((resolve, reject) => {
        const start = Date.now()
        const tick = () => {
          if (document.querySelector(${JSON.stringify(selector)})) return resolve(true)
          if (Date.now() - start > 5000) return reject(new Error('timeout waiting for ' + ${JSON.stringify(selector)}))
          setTimeout(tick, 25)
        }
        tick()
      })`)

    try {
      await cdp('Page.enable')
      await cdp('Runtime.enable')
      await cdp('Emulation.setDeviceMetricsOverride', {
        width: 820,
        height: 600,
        deviceScaleFactor: 2,
        mobile: false,
      })

      await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
      await evalJson(`new Promise((resolve, reject) => {
        const start = Date.now()
        const tick = () => {
          if (window.__skillHarnessReady && document.querySelector('[data-test-composer-input="true"]')) return resolve(true)
          if (Date.now() - start > 10000) return reject(new Error('harness not ready'))
          setTimeout(tick, 25)
        }
        tick()
      })`)

      // 1. Trigger `/` skill menu -> verify all 4 source dirs & workspace badge, capture dark + light 2x screenshots
      await evalJson(`window.__setDraftForTest('/', 1)`)
      await waitForSelector('.cx-skill-popover[data-skill-trigger="/"] .cx-skill-option')
      await new Promise(r => setTimeout(r, 80))

      const slashMenu = await evalJson(`(() => {
        const pop = document.querySelector('.cx-skill-popover')
        const options = [...document.querySelectorAll('.cx-skill-option')]
        return {
          trigger: pop?.dataset.skillTrigger ?? '',
          count: options.length,
          sources: options.map(o => o.dataset.skillSource),
          scopes: options.map(o => o.dataset.skillScope),
          workspaceBadges: document.querySelectorAll('.cx-skill-scope-pill[data-scope="workspace"]').length,
          globalBadges: document.querySelectorAll('.cx-skill-scope-pill[data-scope="user"]').length,
          lastRuntimeId: window.__lastSkillBridgeReq?.runtimeId ?? '',
          highlightedName: document.querySelector('.cx-skill-option[data-highlighted="true"] .cx-skill-option-name')?.textContent ?? '',
        }
      })()`)
      assert.equal(slashMenu.trigger, '/')
      assert.equal(slashMenu.count, 5)
      assert.ok(slashMenu.sources.includes('.agents'))
      assert.ok(slashMenu.sources.includes('.codex'))
      assert.ok(slashMenu.sources.includes('.claude'))
      assert.ok(slashMenu.sources.includes('.claude-code'))
      assert.equal(slashMenu.workspaceBadges, 2)
      assert.equal(slashMenu.globalBadges, 3)
      assert.equal(slashMenu.lastRuntimeId, 'codex')

      await saveShot('slash-skill-menu-dark.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
      await new Promise(r => setTimeout(r, 80))
      await saveShot('slash-skill-menu-light.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
      await new Promise(r => setTimeout(r, 60))

      // 2. ArrowDown + Enter selects second skill and positions cursor right after trailing space without sending
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown' })
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown' })
      await new Promise(r => setTimeout(r, 40))
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter' })
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' })
      await new Promise(r => setTimeout(r, 80))

      const afterSlashEnter = await evalJson(`(() => {
        const input = document.querySelector('[data-test-composer-input="true"]')
        return {
          value: input.value,
          selectionStart: input.selectionStart,
          selectionEnd: input.selectionEnd,
          menuOpen: Boolean(document.querySelector('.cx-skill-popover')),
          sendCount: window.__getSendCount(),
        }
      })()`)
      assert.equal(afterSlashEnter.value, '/cordisx-plugin-development ')
      assert.equal(afterSlashEnter.selectionStart, afterSlashEnter.value.length)
      assert.equal(afterSlashEnter.selectionEnd, afterSlashEnter.value.length)
      assert.equal(afterSlashEnter.menuOpen, false)
      assert.equal(afterSlashEnter.sendCount, 0)

      // 3. Trigger `$` skill menu mid-sentence -> capture dark + light 2x screenshots, then Tab-insert
      await evalJson(`window.__setDraftForTest('请结合 $', 5)`)
      await waitForSelector('.cx-skill-popover[data-skill-trigger="$"] .cx-skill-option')
      await new Promise(r => setTimeout(r, 80))

      await saveShot('dollar-skill-menu-dark.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
      await new Promise(r => setTimeout(r, 80))
      await saveShot('dollar-skill-menu-light.png')
      await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
      await new Promise(r => setTimeout(r, 60))

      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab' })
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab' })
      await new Promise(r => setTimeout(r, 80))

      const afterDollarTab = await evalJson(`(() => {
        const input = document.querySelector('[data-test-composer-input="true"]')
        return {
          value: input.value,
          selectionStart: input.selectionStart,
          selectionEnd: input.selectionEnd,
          menuOpen: Boolean(document.querySelector('.cx-skill-popover')),
        }
      })()`)
      assert.equal(afterDollarTab.value, '请结合 $codex-release-check ')
      assert.equal(afterDollarTab.selectionStart, afterDollarTab.value.length)
      assert.equal(afterDollarTab.selectionEnd, afterDollarTab.value.length)
      assert.equal(afterDollarTab.menuOpen, false)

      // 4. Escape dismisses cleanly & false triggers (`https://foo/bar`, `src/app.ts`, `100$`) stay closed
      await evalJson(`window.__setDraftForTest('/cor', 4)`)
      await waitForSelector('.cx-skill-popover[data-skill-trigger="/"]')
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
      await new Promise(r => setTimeout(r, 60))
      assert.equal(await evalJson(`Boolean(document.querySelector('.cx-skill-popover'))`), false)

      for (const sample of ['https://foo/bar', 'src/app.ts', '100$', 'foo$bar']) {
        await evalJson(`window.__setDraftForTest(${JSON.stringify(sample)}, ${sample.length})`)
        await new Promise(r => setTimeout(r, 40))
        assert.equal(
          await evalJson(`Boolean(document.querySelector('.cx-skill-popover'))`),
          false,
          `menu must not open for ${sample}`,
        )
      }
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
