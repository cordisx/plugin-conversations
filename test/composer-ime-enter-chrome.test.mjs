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

async function buildImeHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  // Deliberately mirrors an older Host MarkdownEditor (no Host-level IME guard),
  // proving plugin-conversations itself is immune on both old and new Hosts.
  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React, { useImperativeHandle, useRef } from 'react'
export const Button = ({ children, variant, presentation, ...rest }) => (
  <button type='button' data-variant={variant} data-presentation={presentation} {...rest}>{children}</button>
)
export const Icon = ({ name, className, ...rest }) => (
  <span className={className} data-icon-name={name} {...rest} />
)
export const BrandIcon = ({ brand, className, ...rest }) => (
  <span className={className} data-brand={brand} {...rest} />
)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => (
  <div>{trigger}{open ? <div className={className} role={role} aria-label={ariaLabel}>{content}</div> : null}</div>
)
export const SearchableMenu = ({ trigger }) => trigger
export const SessionExecutionPolicyControl = () => <button type='button'>Ask</button>
export const MarkdownEditor = React.forwardRef(function MarkdownEditorShim(
  { value, onValueChange, onSelectionChange, onKeyDown, onCompositionStart, onCompositionEnd, className, placeholder, disabled, 'aria-label': ariaLabel, maxLength },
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
      onKeyDownCapture={onKeyDown}
      onCompositionStart={onCompositionStart}
      onCompositionEnd={onCompositionEnd}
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
import { createChatComposerSubmitHandler } from ${p('src/chat-composer-controls.tsx')}
import { ComposerMarkdownEditor } from ${p('src/composer-markdown-editor.ts')}
import { useConversationsComposerShortcuts } from ${p('src/host-shortcuts.ts')}
import { useImeCompositionGuard } from ${p('src/ime-composition.ts')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const MOCK_MODEL = {
  hostId: 'local',
  ref: { providerId: 'codex', modelId: 'gpt-5.4' },
  label: 'GPT-5.4',
  features: [],
}

function SessionComposerHarness({ mode, testId, runningSubmitDefault = 'steer' }) {
  const [draft, setDraft] = useState({ text: '已有文本', note: '' })
  const draftRef = useRef(draft)
  draftRef.current = draft
  const editorRef = useRef(null)
  const textareaRef = useRef(null)
  const noteRef = useRef(null)
  const { bindings } = useConversationsComposerShortcuts({ runningSubmitDefault })
  const composerIme = useImeCompositionGuard()
  const running = mode !== 'idle'
  const log = (window.__sessionLogs[testId] ??= [])

  const handleSubmitKey = createChatComposerSubmitHandler({
    running,
    bindings,
    canSteerTurn: mode !== 'running-queue',
    steerDisabled: !draft.text.trim(),
    submitDisabled: !draft.text.trim(),
    canSubmitTurn: true,
    canContinue: false,
    runningSubmitDefault,
    draftRef,
    editorRef,
    textareaRef,
    noteRef,
    useEditor: true,
    onEditDraft: setDraft,
    onSteer: () => {
      log.push({ action: 'steer', text: draftRef.current.text })
      setDraft({ text: '', note: '' })
    },
    onQueue: () => {
      log.push({ action: 'queue', text: draftRef.current.text })
      setDraft({ text: '', note: '' })
    },
    onSend: () => {
      log.push({ action: 'send', text: draftRef.current.text })
      setDraft({ text: '', note: '' })
    },
    onContinue: () => {},
  })

  return (
    <div className='cx-composer-box' data-test-box={testId} {...composerIme.boxProps}>
      <ComposerMarkdownEditor
        ref={editorRef}
        embedded
        aria-label={testId}
        value={draft.text}
        onValueChange={text => setDraft({ ...draft, text })}
        {...composerIme.editorProps}
        onKeyDown={e => {
          if (composerIme.isComposingKeyDown(e)) return
          handleSubmitKey(e, true, () => editorRef.current?.getSelection() ?? { start: 0, end: 0 })
        }}
      />
    </div>
  )
}

function Harness() {
  const [createDraft, setCreateDraft] = useState({ text: '已有新建草稿', note: '' })
  const createDraftRef = useRef(createDraft)
  createDraftRef.current = createDraft
  const [providerFilter, setProviderFilter] = useState('codex')
  const [chosen, setChosen] = useState('local:codex:gpt-5.4')
  const [choices, setChoices] = useState({ effort: '', fastMode: false, mcp: 'default', names: '' })
  const [cwd, setCwd] = useState('/tmp')

  window.__sessionLogs ??= {}
  window.__createSends ??= []

  const filesController = {
    files: [],
    readyStagedAttachments: [],
    rejections: [],
    disabledPasteNames: [],
    pasteRejectionBlocked: false,
    reading: false,
    stagedUploading: false,
    sendEvaluation: { allowed: true },
    steerEvaluation: { allowed: true },
    stagingMode: 'memory',
    capability: { canSelectText: true, acceptAttr: '*/*' },
    inputRef: { current: null },
    handlePaste: () => {},
    handleFileInputChange: () => {},
    openFilePicker: () => {},
    removeFile: () => {},
    dismissNotices: () => {},
  }

  return (
    <div id='ime-harness'>
      <SessionComposerHarness mode='idle' testId='idle-chat' />
      <SessionComposerHarness mode='running-steer' testId='running-steer' />
      <SessionComposerHarness mode='running-queue' testId='running-queue' runningSubmitDefault='queue' />
      <div data-test-box='create-composer'>
        <CreateComposer
          t={t}
          models={[MOCK_MODEL]}
          providerFilter={providerFilter}
          setProviderFilter={setProviderFilter}
          chosen={chosen}
          setChosen={setChosen}
          selectedModel={MOCK_MODEL}
          choices={choices}
          setChoices={setChoices}
          cwd={cwd}
          setCwd={setCwd}
          draft={createDraft}
          onDraftChange={setCreateDraft}
          filesController={filesController}
          busy={false}
          pending={false}
          canCreateAndSend
          onSend={() => {
            window.__createSends.push(createDraftRef.current.text)
            setCreateDraft({ text: '', note: '' })
          }}
        />
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Harness />)
window.__imeHarnessReady = true
`
  await writeFile(entryPath, harnessSource, 'utf8')

  await viteBuild({
    root: workDir,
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
    '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>',
    'utf8',
  )
  return outDir
}

test('Headless Chrome verifies IME Enter confirmation never submits existing text in idle chat, running steer/queue, or CreateComposer', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-ime-enter-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildImeHarness(workDir)

  const server = http.createServer(async (req, res) => {
    const reqPath = req.url === '/' ? '/index.html' : req.url
    const target = path.join(outDir, path.basename(reqPath))
    try {
      const data = await readFile(target)
      const mime = target.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8'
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

    try {
      await cdp('Page.enable')
      await cdp('Runtime.enable')
      await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
      await evalJson(`new Promise((resolve, reject) => {
        const start = Date.now()
        const tick = () => {
          if (window.__imeHarnessReady && document.querySelector('[data-test-box="create-composer"] textarea')) return resolve(true)
          if (Date.now() - start > 10000) return reject(new Error('harness not ready'))
          setTimeout(tick, 25)
        }
        tick()
      })`)

      const runImeMatrix = async (selector, readSubmits) =>
        evalJson(`(async () => {
          const ta = document.querySelector(${JSON.stringify(selector)})
          ta.focus()
          const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
          const commitText = text => {
            nativeSetter.call(ta, ta.value + text)
            ta.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', data: text }))
          }

          // 1. isComposing: true
          const evIsComp = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, bubbles: true, cancelable: true })
          ta.dispatchEvent(evIsComp)

          // 2. keyCode: 229
          const ev229 = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
          Object.defineProperty(ev229, 'keyCode', { value: 229 })
          ta.dispatchEvent(ev229)

          // 3. key: 'Process'
          const evProcess = new KeyboardEvent('keydown', { key: 'Process', code: 'Enter', bubbles: true, cancelable: true })
          ta.dispatchEvent(evProcess)

          // 4. Active composition with isComposing: false -> commit '你好'
          ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
          const evActive = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: false, bubbles: true, cancelable: true })
          ta.dispatchEvent(evActive)
          ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '你好' }))
          commitText('你好')
          await new Promise(r => setTimeout(r, 20))

          // 5. macOS WebKit/Chromium: compositionstart -> compositionupdate -> compositionend -> immediate keydown(Enter, isComposing: false) -> commit '世界'
          ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
          ta.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: 'shijie' }))
          ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '世界' }))
          const evMacPost = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: false, bubbles: true, cancelable: true })
          ta.dispatchEvent(evMacPost)
          commitText('世界')
          await new Promise(r => setTimeout(r, 20))

          const submitsBeforeRealEnter = ${readSubmits}
          const valueBeforeRealEnter = ta.value

          // 6. Subsequent normal Enter submits the complete combined text!
          const evSubmit = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: false, bubbles: true, cancelable: true })
          ta.dispatchEvent(evSubmit)
          await new Promise(r => setTimeout(r, 20))

          return {
            prevented: [
              evIsComp.defaultPrevented,
              ev229.defaultPrevented,
              evProcess.defaultPrevented,
              evActive.defaultPrevented,
              evMacPost.defaultPrevented,
            ],
            submitPrevented: evSubmit.defaultPrevented,
            submitsBeforeRealEnter,
            valueBeforeRealEnter,
            submitsAfterRealEnter: ${readSubmits},
            valueAfterRealEnter: ta.value,
          }
        })()`)

      // 1. Idle ChatComposer (Send)
      const idle = await runImeMatrix(
        '[data-test-box="idle-chat"] textarea',
        '[...window.__sessionLogs["idle-chat"]]',
      )
      assert.deepEqual(idle.prevented, [false, false, false, false, false])
      assert.deepEqual(idle.submitsBeforeRealEnter, [])
      assert.equal(idle.valueBeforeRealEnter, '已有文本你好世界')
      assert.equal(idle.submitPrevented, true)
      assert.deepEqual(idle.submitsAfterRealEnter, [{ action: 'send', text: '已有文本你好世界' }])
      assert.equal(idle.valueAfterRealEnter, '')

      // 2. Running ChatComposer (Steer)
      const steer = await runImeMatrix(
        '[data-test-box="running-steer"] textarea',
        '[...window.__sessionLogs["running-steer"]]',
      )
      assert.deepEqual(steer.prevented, [false, false, false, false, false])
      assert.deepEqual(steer.submitsBeforeRealEnter, [])
      assert.equal(steer.valueBeforeRealEnter, '已有文本你好世界')
      assert.equal(steer.submitPrevented, true)
      assert.deepEqual(steer.submitsAfterRealEnter, [{ action: 'steer', text: '已有文本你好世界' }])
      assert.equal(steer.valueAfterRealEnter, '')

      // 3. Running ChatComposer (Queue)
      const queue = await runImeMatrix(
        '[data-test-box="running-queue"] textarea',
        '[...window.__sessionLogs["running-queue"]]',
      )
      assert.deepEqual(queue.prevented, [false, false, false, false, false])
      assert.deepEqual(queue.submitsBeforeRealEnter, [])
      assert.equal(queue.valueBeforeRealEnter, '已有文本你好世界')
      assert.equal(queue.submitPrevented, true)
      assert.deepEqual(queue.submitsAfterRealEnter, [{ action: 'queue', text: '已有文本你好世界' }])
      assert.equal(queue.valueAfterRealEnter, '')

      // 4. CreateComposer (New Chat)
      const created = await runImeMatrix(
        '[data-test-box="create-composer"] textarea',
        '[...window.__createSends]',
      )
      assert.deepEqual(created.prevented, [false, false, false, false, false])
      assert.deepEqual(created.submitsBeforeRealEnter, [])
      assert.equal(created.valueBeforeRealEnter, '已有新建草稿你好世界')
      assert.equal(created.submitPrevented, true)
      assert.deepEqual(created.submitsAfterRealEnter, ['已有新建草稿你好世界'])
      assert.equal(created.valueAfterRealEnter, '')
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
