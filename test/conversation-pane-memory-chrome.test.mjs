import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildRightPaneDockHarness } from './helpers/right-pane-dock-harness.mjs'

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)

const findChromeBinary = () => CHROME_CANDIDATES.find(candidate => existsSync(candidate))

test('Headless Chrome E2E: per-conversation dock memory across switches, close/reopen, page.reload(), delayed plugin registration, and draft handoff', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-pane-memory-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildRightPaneDockHarness(workDir)

  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url || '/', 'http://127.0.0.1')
    const reqPath = parsed.pathname === '/' ? '/index.html' : parsed.pathname
    const target = path.join(outDir, path.basename(reqPath))
    try {
      const data = await readFile(target)
      const mime = target.endsWith('.js') || target.endsWith('.mjs')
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
  const baseUrl = `http://127.0.0.1:${port}`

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

    const waitForReady = async () => {
      for (let i = 0; i < 200; i += 1) {
        const ready = await evalJson(`Boolean(window.__RIGHT_DOCK_DEMO__)`)
        if (ready) return
        await new Promise(resolve => setTimeout(resolve, 60))
      }
      throw new Error('Timed out waiting for __RIGHT_DOCK_DEMO__')
    }

    const setBrowserUrl = async url => {
      await evalJson(`(() => {
        const input = document.querySelector('[data-pane-active="true"] [data-browser-url-input="true"]')
        if (!input) throw new Error('Missing active browser URL input')
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(input, ${JSON.stringify(url)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
      await new Promise(resolve => setTimeout(resolve, 80))
    }

    await cdp('Page.enable')
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    })

    // 1. Conversation A (`codex:conv-main`): open Side Chat (conv-side-review) + CDP Browser (custom URL + annotate mode), resize width to 504px
    await cdp('Page.navigate', { url: `${baseUrl}/` })
    await waitForReady()
    await evalJson(`document.querySelector('[data-header-action="right-dock"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await evalJson(`document.querySelector('[data-quick-launch="side-conversation-browse"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await evalJson(`document.querySelector('[data-side-pick-session="conv-side-review"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 150))

    await evalJson(`document.querySelector('[data-right-dock-action="add"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await evalJson(`document.querySelector('[data-provider-type="browser-cdp"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 120))
    await setBrowserUrl('https://app.example.com/conv-a-page?tab=metrics')
    await evalJson(`document.querySelector('[data-pane-active="true"] [data-browser-mode-toggle="true"]').click()`)
    await evalJson(`(() => {
      const resizer = document.querySelector('.cx-right-dock-resizer')
      resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }))
    })()`)
    await new Promise(resolve => setTimeout(resolve, 120))

    const convABeforeSwitch = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(convABeforeSwitch.dockOpen, true)
    assert.equal(convABeforeSwitch.dockWidth, 504)
    assert.deepEqual(convABeforeSwitch.visiblePanes.map(p => p.type), ['side-conversation', 'browser-cdp'])
    const convABrowserId = convABeforeSwitch.visiblePanes[1].paneId
    assert.equal(convABeforeSwitch.activePaneId, convABrowserId)
    assert.equal(convABeforeSwitch.visiblePanes[0].params.threadId, JSON.stringify(['codex', 'conv-side-review']))
    assert.deepEqual(convABeforeSwitch.visiblePanes[0].params.sessionRef, {
      providerId: 'codex',
      remoteSessionId: 'conv-side-review',
    })
    assert.equal(convABeforeSwitch.visiblePanes[1].params.url, 'https://app.example.com/conv-a-page?tab=metrics')
    assert.equal(convABeforeSwitch.visiblePanes[1].params.mode, 'annotate')

    // 2. Switch to Conversation B (`claude:conv-cdp-notes`): dock starts closed; open CDP Browser (URL B) + Side Chat (conv-main), keep Side Chat active, then COLLAPSE dock on Conv B
    await evalJson(`window.__RIGHT_DOCK_DEMO__.switchConversation('claude:conv-cdp-notes')`)
    await new Promise(resolve => setTimeout(resolve, 120))
    const convBInitial = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(convBInitial.dockOpen, false)
    assert.equal(convBInitial.visiblePanes.length, 0)

    await evalJson(`document.querySelector('[data-header-action="right-dock"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await evalJson(`document.querySelector('[data-launcher-type="browser-cdp"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 120))
    await setBrowserUrl('https://app.example.com/conv-b-docs')
    await evalJson(`document.querySelector('[data-right-dock-action="add"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await evalJson(`document.querySelector('[data-quick-launch="side-conversation-browse"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 120))
    await evalJson(`document.querySelector('[data-side-pick-session="conv-main"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 150))
    // Collapse Conv B's dock
    await evalJson(`document.querySelector('[data-right-dock-action="collapse"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    const convBCollapsed = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(convBCollapsed.dockOpen, false)
    const convBSideId = convBCollapsed.visiblePanes[1].paneId
    assert.equal(convBCollapsed.activePaneId, convBSideId)

    // 3. Switch back to Conv A -> automatically restores open dock, exact cards, URL/mode, and active CDP Browser!
    await evalJson(`window.__RIGHT_DOCK_DEMO__.switchConversation('codex:conv-main')`)
    await new Promise(resolve => setTimeout(resolve, 120))
    const convARestored = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(convARestored.dockOpen, true)
    assert.equal(convARestored.activePaneId, convABrowserId)
    assert.equal(convARestored.visiblePanes[1].params.url, 'https://app.example.com/conv-a-page?tab=metrics')

    // 4. Close and reopen Conv A dock -> preserves all cards, URLs/params, and exact activePaneId!
    await evalJson(`document.querySelector('[data-right-dock-action="collapse"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(await evalJson(`window.__RIGHT_DOCK_DEMO__.getState().dockOpen`), false)
    await evalJson(`document.querySelector('[data-header-action="right-dock"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 120))
    const convAReopened = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(convAReopened.dockOpen, true)
    assert.equal(convAReopened.activePaneId, convABrowserId)
    assert.equal(convAReopened.visiblePanes.length, 2)
    assert.equal(
      await evalJson(`document.querySelector('[data-pane-active="true"] [data-browser-url-input="true"]').value`),
      'https://app.example.com/conv-a-page?tab=metrics',
    )

    // 5. Full page reload (`Page.reload`) restores Conv A's exact cards, URLs/params, active tab, and dock width!
    await cdp('Page.reload', { ignoreCache: false })
    await new Promise(resolve => setTimeout(resolve, 300))
    await waitForReady()
    await new Promise(resolve => setTimeout(resolve, 150))

    const afterReloadA = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(afterReloadA.dockOpen, true)
    assert.equal(afterReloadA.dockWidth, 504)
    assert.equal(afterReloadA.activePaneId, convABrowserId)
    assert.deepEqual(afterReloadA.visiblePanes.map(p => p.type), ['side-conversation', 'browser-cdp'])
    assert.equal(
      await evalJson(`document.querySelector('[data-pane-active="true"] [data-browser-url-input="true"]').value`),
      'https://app.example.com/conv-a-page?tab=metrics',
    )
    assert.equal(
      await evalJson(
        `document.querySelector('[data-pane-active="true"] [data-demo-browser-pane="true"]').dataset.browserMode`,
      ),
      'annotate',
    )

    // Switch to Conv B after reload -> stays collapsed with its saved tabs, and reopening restores Side Chat active + Browser URL B!
    await evalJson(`window.__RIGHT_DOCK_DEMO__.switchConversation('claude:conv-cdp-notes')`)
    await new Promise(resolve => setTimeout(resolve, 120))
    const afterReloadBCollapsed = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(afterReloadBCollapsed.dockOpen, false)
    assert.equal(afterReloadBCollapsed.visiblePanes.length, 2)
    assert.equal(afterReloadBCollapsed.activePaneId, convBSideId)
    await evalJson(`document.querySelector('[data-header-action="right-dock"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 150))
    const restoredSideB = await evalJson(`({
      hasEmbeddedChat: Boolean(document.querySelector('[data-pane-active="true"] [data-side-conversation-pane="true"] .cx-chat-pane[data-embedded-right-dock="true"]')),
      sessionKey: document.querySelector('[data-pane-active="true"] [data-side-conversation-pane="true"]')?.dataset.sideSessionKey ?? '',
    })`)
    assert.equal(restoredSideB.hasEmbeddedChat, true)
    assert.equal(restoredSideB.sessionKey, JSON.stringify(['codex', 'conv-main']))
    await evalJson(
      `document.querySelector('.cx-right-dock-tab[data-pane-type="browser-cdp"] .cx-right-dock-tab-main').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 120))
    assert.equal(
      await evalJson(`document.querySelector('[data-pane-active="true"] [data-browser-url-input="true"]').value`),
      'https://app.example.com/conv-b-docs',
    )

    // 6. Delayed external plugin registration (`browser-cdp` registers 350ms AFTER reload):
    // Persisted browser-cdp card stays active with loading placeholder, then seamlessly hydrates with its exact saved URL!
    await cdp('Page.navigate', { url: `${baseUrl}/?delayBrowserMs=350&graceMs=2000` })
    await waitForReady()
    const whileWaiting = await evalJson(`({
      state: window.__RIGHT_DOCK_DEMO__.getState(),
      paneState: document.querySelector('[data-pane-active="true"]')?.getAttribute('data-pane-state'),
      text: document.querySelector('[data-pane-active="true"]')?.textContent ?? '',
    })`)
    assert.equal(whileWaiting.state.dockOpen, true)
    assert.equal(whileWaiting.state.activePaneId, convABrowserId)
    assert.equal(whileWaiting.paneState, 'loading')
    assert.ok(whileWaiting.text.includes('正在等待插件加载'))

    // Wait for delayed browser-cdp plugin to register -> hydrates in place with saved URL & mode!
    await new Promise(resolve => setTimeout(resolve, 500))
    const afterDelayedHydrate = await evalJson(`({
      state: window.__RIGHT_DOCK_DEMO__.getState(),
      paneState: document.querySelector('[data-pane-active="true"]')?.getAttribute('data-pane-state'),
      url: document.querySelector('[data-pane-active="true"] [data-browser-url-input="true"]')?.value,
      mode: document.querySelector('[data-pane-active="true"] [data-demo-browser-pane="true"]')?.dataset?.browserMode,
    })`)
    assert.equal(afterDelayedHydrate.state.activePaneId, convABrowserId)
    assert.equal(afterDelayedHydrate.paneState, 'ready')
    assert.equal(afterDelayedHydrate.url, 'https://app.example.com/conv-a-page?tab=metrics')
    assert.equal(afterDelayedHydrate.mode, 'annotate')

    // 7. Missing/uninstalled plugin transitions calmly from `loading` -> `missing` with close button, and STILL hydrates if registered later!
    await cdp('Page.navigate', { url: `${baseUrl}/?omitBrowser=1&graceMs=150` })
    await waitForReady()
    await new Promise(resolve => setTimeout(resolve, 260))
    const missingState = await evalJson(`({
      paneState: document.querySelector('[data-pane-active="true"]')?.getAttribute('data-pane-state'),
      hasCloseBtn: Boolean(document.querySelector('[data-pane-missing-close="true"]')),
      text: document.querySelector('[data-pane-active="true"]')?.textContent ?? '',
    })`)
    assert.equal(missingState.paneState, 'missing')
    assert.equal(missingState.hasCloseBtn, true)
    assert.ok(missingState.text.includes('未安装对应插件'))

    // Late registration STILL hydrates cleanly without having deleted the persisted pane!
    await evalJson(`window.__RIGHT_DOCK_DEMO__.registerBrowserCdpNow()`)
    await new Promise(resolve => setTimeout(resolve, 120))
    assert.equal(
      await evalJson(`document.querySelector('[data-pane-active="true"] [data-browser-url-input="true"]')?.value`),
      'https://app.example.com/conv-a-page?tab=metrics',
    )

    // 8. Draft (`null`) -> newly created `conversationId` handoff migrates open panes seamlessly and persists across reload!
    await cdp('Page.navigate', { url: `${baseUrl}/?conv=draft` })
    await waitForReady()
    await evalJson(`document.querySelector('[data-header-action="right-dock"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    await evalJson(`document.querySelector('[data-launcher-type="browser-cdp"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 120))
    await setBrowserUrl('https://app.example.com/draft-preview')
    await evalJson(`window.__RIGHT_DOCK_DEMO__.submitDraftAsConversation('codex:conv-newly-created')`)
    await new Promise(resolve => setTimeout(resolve, 150))

    const migratedState = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(migratedState.activeConvKey, 'codex:conv-newly-created')
    assert.equal(migratedState.dockOpen, true)
    assert.equal(migratedState.visiblePanes.length, 1)
    assert.equal(migratedState.visiblePanes[0].params.url, 'https://app.example.com/draft-preview')

    // Reloading onto the newly created conversation preserves the migrated pane!
    await cdp('Page.navigate', { url: `${baseUrl}/?conv=codex:conv-newly-created` })
    await waitForReady()
    await new Promise(resolve => setTimeout(resolve, 120))
    const reloadedMigrated = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(reloadedMigrated.dockOpen, true)
    assert.equal(reloadedMigrated.visiblePanes.length, 1)
    assert.equal(reloadedMigrated.visiblePanes[0].params.url, 'https://app.example.com/draft-preview')

    ws.close()
  } finally {
    chrome.kill('SIGKILL')
    server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
})
