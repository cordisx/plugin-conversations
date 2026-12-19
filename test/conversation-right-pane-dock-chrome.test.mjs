import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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

test('Headless Chrome 2x E2E: right multi-window dock tabs, provider menu, split resize persistence, keepAlive, pinning, and review comment injection in Light & Dark', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-right-dock-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildRightPaneDockHarness(workDir)

  const server = http.createServer(async (req, res) => {
    const reqPath = req.url === '/' ? '/index.html' : req.url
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

    const shotDir = process.env.RIGHT_DOCK_SHOT_DIR
    const saveShot = async name => {
      if (!shotDir) return
      await mkdir(shotDir, { recursive: true })
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(shotDir, name), Buffer.from(data, 'base64'))
    }

    await cdp('Page.enable')
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
    {
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline) {
        const ready = await evalJson(`Boolean(document.querySelector('[data-header-action="right-dock"]'))`)
        if (ready) break
        await new Promise(resolve => setTimeout(resolve, 80))
      }
    }

    // 1. Open right dock via ChatHeader toggle button
    await evalJson(`(() => {
      const btn = document.querySelector('[data-header-action="right-dock"]')
      if (!btn) throw new Error('Missing ChatHeader right-dock toggle button')
      btn.click()
      return true
    })()`)
    await new Promise(resolve => setTimeout(resolve, 150))

    // Verify empty-dock placeholder title ("多窗口工作区") text starts on exact 16px left axis
    const emptyAxis = await evalJson(`(() => {
      const dockInner = document.querySelector('.cx-right-dock-inner')
      const placeholder = document.querySelector('.cx-right-dock-bar-placeholder')
      const dockInnerRect = dockInner.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(placeholder)
      const textRect = range.getBoundingClientRect()
      return {
        placeholderTextOffset: textRect.left - dockInnerRect.left,
      }
    })()`)
    assert.ok(
      Math.abs(emptyAxis.placeholderTextOffset - 16) <= 0.5,
      `Expected empty dock placeholder text at 16px from dock inner left, got ${emptyAxis.placeholderTextOffset}px`,
    )

    // 2. Open built-in Side Conversation browse picker from empty launcher & pick a thread
    await evalJson(`(() => {
      const item = document.querySelector('[data-quick-launch="side-conversation-browse"]')
      if (!item) throw new Error('Missing side-conversation browse launcher')
      item.click()
      return true
    })()`)
    await new Promise(resolve => setTimeout(resolve, 150))

    await evalJson(`(() => {
      const quick = document.querySelector('[data-side-pick-session="conv-side-review"]')
      if (!quick) throw new Error('Missing side-conversation session in browse picker')
      quick.click()
      return true
    })()`)
    await new Promise(resolve => setTimeout(resolve, 250))

    // Verify header hairline alignment between ChatHeader and Right Dock Tab Bar (both 53px)
    // and exact 16px left icon axis on first tab leading icon
    const alignment = await evalJson(`(() => {
      const leftHeader = document.querySelector('.cx-pane-header').getBoundingClientRect()
      const rightBar = document.querySelector('.cx-right-dock-bar').getBoundingClientRect()
      const dockInner = document.querySelector('.cx-right-dock-inner').getBoundingClientRect()
      const firstTabIcon = document.querySelector('.cx-right-dock-tab .cx-right-dock-tab-icon').getBoundingClientRect()
      return {
        leftHeight: Math.round(leftHeader.height),
        rightHeight: Math.round(rightBar.height),
        bottomDelta: Math.abs(leftHeader.bottom - rightBar.bottom),
        firstTabIconOffset: firstTabIcon.left - dockInner.left,
      }
    })()`)
    assert.equal(alignment.leftHeight, 53)
    assert.equal(alignment.rightHeight, 53)
    assert.ok(alignment.bottomDelta <= 1, `Header hairline mismatch: ${alignment.bottomDelta}`)
    assert.ok(
      Math.abs(alignment.firstTabIconOffset - 16) <= 0.5,
      `Expected first single-icon tab icon at 16px from dock inner left, got ${alignment.firstTabIconOffset}px`,
    )

    // 3. Click [+] -> enters in-pane New Page with active [+] state (zero popover menu) and capture screenshot
    await evalJson(`document.querySelector('[data-right-dock-action="add"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 150))
    const newPageState = await evalJson(`({
      hasNewPage: Boolean(document.querySelector('[data-right-dock-new-page="true"]') && document.querySelector('[data-provider-type="browser-cdp"]')),
      addActive: document.querySelector('[data-right-dock-action="add"]')?.dataset.active || '',
      hasPopover: Boolean(document.querySelector('[data-right-dock-provider-menu="true"]')),
      activeTabCount: document.querySelectorAll('.cx-right-dock-tab[data-active="true"]').length,
    })`)
    assert.equal(newPageState.hasNewPage, true)
    assert.equal(newPageState.addActive, 'true')
    assert.equal(newPageState.hasPopover, false)
    assert.equal(newPageState.activeTabCount, 0)
    await saveShot('right-dock-light-provider-menu.png')

    // 4. Open external mock CDP Browser pane, increment its state counter, switch tabs, and verify keepAlive preserves counter!
    await evalJson(`document.querySelector('[data-provider-type="browser-cdp"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 150))
    await evalJson(`document.querySelector('[data-browser-counter="true"]').click()`)
    await evalJson(`document.querySelector('[data-browser-counter="true"]').click()`)

    // Switch back to Side Conversation tab -> verify real embedded ChatPane (no bespoke toolbar or sticky banner!)
    await evalJson(
      `document.querySelector('.cx-right-dock-tab[data-pane-type="side-conversation"] .cx-right-dock-tab-main').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 150))
    const embeddedSideCheck = await evalJson(`({
      hasEmbeddedChat: Boolean(document.querySelector('[data-side-conversation-pane="true"] .cx-chat-pane[data-embedded-right-dock="true"]')),
      hasOldToolbar: Boolean(document.querySelector('.cx-side-conv-toolbar')),
      hasOldBanner: Boolean(document.querySelector('.cx-side-conv-context-bar')),
    })`)
    assert.equal(embeddedSideCheck.hasEmbeddedChat, true)
    assert.equal(embeddedSideCheck.hasOldToolbar, false)
    assert.equal(embeddedSideCheck.hasOldBanner, false)

    // Switch back to CDP Browser tab -> verify keepAlive kept counter at 2, then send browser review comment + PNG screenshot!
    await evalJson(
      `document.querySelector('.cx-right-dock-tab[data-pane-type="browser-cdp"] .cx-right-dock-tab-main').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 150))
    const counterText = await evalJson(`document.querySelector('[data-browser-counter="true"]').textContent`)
    assert.ok(counterText.includes('2'), `Expected keepAlive counter 2, got: ${counterText}`)

    await evalJson(`document.querySelector('[data-browser-send-review="true"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 250))

    // Verify review comment went into the unified pending store WITHOUT polluting composer draft, quotes, or files!
    const composerState = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(composerState.quoteCount, 0)
    assert.equal(composerState.fileCount, 0)
    assert.equal(composerState.draftText, '')
    assert.equal(composerState.pendingReviewComments.length, 1)
    assert.equal(composerState.pendingReviewComments[0].hasScreenshot, true)
    assert.ok(composerState.pendingReviewComments[0].comment.includes('请把工具栏操作按钮统一为 8px 圆角'))

    // Verify NO inline pin button is rendered on tab chips, and pin/unpin works via tab right-click context menu
    const inlinePinCount = await evalJson(`document.querySelectorAll('.cx-right-dock-tab-pin').length`)
    assert.equal(inlinePinCount, 0, 'Tab chips must not render an inline pin button')

    const openBrowserTabContextMenu = async () => {
      await evalJson(`(() => {
        const tab = document.querySelector('.cx-right-dock-tab[data-pane-type="browser-cdp"]')
        const rect = tab.getBoundingClientRect()
        tab.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: Math.round(rect.left + rect.width / 2),
          clientY: Math.round(rect.top + rect.height / 2),
        }))
      })()`)
      await new Promise(resolve => setTimeout(resolve, 100))
    }

    await openBrowserTabContextMenu()
    const pinLabel = await evalJson(
      `document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="toggle-pin"]')?.textContent ?? ''`,
    )
    assert.equal(pinLabel, '固定到全部对话')

    // Verify single 1px vertical split divider with zero horizontal gap and zero double border on desktop split mode
    const dividerGeometry = await evalJson(`(() => {
      const primary = document.querySelector('.cx-chat-split-primary').getBoundingClientRect()
      const resizer = document.querySelector('.cx-right-dock-resizer').getBoundingClientRect()
      const dock = document.querySelector('.cx-right-dock')
      const dockRect = dock.getBoundingClientRect()
      const dockBorderLeft = getComputedStyle(dock).borderLeftWidth
      return {
        resizerWidth: Math.round(resizer.width),
        leftGap: Math.round(Math.abs(primary.right - resizer.left)),
        rightGap: Math.round(Math.abs(dockRect.left - resizer.right)),
        dockBorderLeft,
      }
    })()`)
    assert.equal(dividerGeometry.resizerWidth, 1)
    assert.equal(dividerGeometry.leftGap, 0)
    assert.equal(dividerGeometry.rightGap, 0)
    assert.equal(dividerGeometry.dockBorderLeft, '0px')

    // Verify every primary item and cascading batch-close submenu item has a semantic icon
    const menuIconsOk = await evalJson(`(() => {
      const topItems = Array.from(document.querySelectorAll('[data-right-dock-tab-menu="true"] > [role="menuitem"], [data-right-dock-tab-menu="true"] > .cx-right-dock-context-submenu-wrap > [role="menuitem"]'))
      return topItems.length === 4 && topItems.every(item => Boolean(item.querySelector('svg')))
    })()`)
    assert.equal(menuIconsOk, true)
    await evalJson(`document.querySelector('[data-tab-menu-action="close-batch"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    const submenuIconsOk = await evalJson(`(() => {
      const subItems = Array.from(document.querySelectorAll('[data-right-dock-tab-submenu="true"] [role="menuitem"]'))
      return subItems.length === 3 && subItems.every(item => Boolean(item.querySelector('svg')))
    })()`)
    assert.equal(submenuIconsOk, true)
    await saveShot('right-dock-light-tab-context-menu.png')
    await evalJson(
      `document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="toggle-pin"]').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(
      await evalJson(`document.querySelector('.cx-right-dock-tab[data-pane-type="browser-cdp"]').dataset.scope`),
      'global',
    )

    // Re-open context menu to verify unpin label toggles cleanly, unpin, then pin again for cross-conversation check
    await openBrowserTabContextMenu()
    const unpinLabel = await evalJson(
      `document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="toggle-pin"]')?.textContent ?? ''`,
    )
    assert.equal(unpinLabel, '取消固定（仅当前对话）')
    await evalJson(
      `document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="toggle-pin"]').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(
      await evalJson(`document.querySelector('.cx-right-dock-tab[data-pane-type="browser-cdp"]').dataset.scope`),
      'conversation',
    )

    await openBrowserTabContextMenu()
    await evalJson(
      `document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="toggle-pin"]').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(
      await evalJson(`document.querySelector('.cx-right-dock-tab[data-pane-type="browser-cdp"]').dataset.scope`),
      'global',
    )

    // Verify keyboard split-pane resize persists width
    await evalJson(`(() => {
      const resizer = document.querySelector('.cx-right-dock-resizer')
      resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }))
    })()`)
    await new Promise(resolve => setTimeout(resolve, 150))

    const afterResize = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(afterResize.dockWidth, 504) // 440 + 64

    // Capture Light 2x Retina screenshot showing tabs + browser pane + injected review quotes & screenshot in left composer
    await saveShot('right-dock-light-review-injected.png')

    // Switch to Dark theme and capture Dark 2x Retina screenshot
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(resolve => setTimeout(resolve, 150))
    await saveShot('right-dock-dark-review-injected.png')

    // Switch back to Side Conversation tab in Dark theme and capture Dark tabs screenshot
    await evalJson(
      `document.querySelector('.cx-right-dock-tab[data-pane-type="side-conversation"] .cx-right-dock-tab-main').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 150))

    // Verify unified 53px top bar height, 32px dock controls, 16px icons, <= 0.5px center-axis alignment, AND zero bespoke inner side toolbar!
    const barMetrics = await evalJson(`(() => {
      const centerY = el => {
        const r = el.getBoundingClientRect()
        return r.top + r.height / 2
      }
      const chatHeader = document.querySelector('.cx-pane-header')
      const dockBar = document.querySelector('.cx-right-dock-bar')
      const dockBarRect = dockBar.getBoundingClientRect()
      const dockBarCenter = dockBarRect.top + dockBarRect.height / 2
      const dockControls = Array.from(dockBar.querySelectorAll('.cx-right-dock-tab, .cx-right-dock-icon-btn'))
      const dockToolbarSvgs = Array.from(dockBar.querySelectorAll('.cx-right-dock-icon-btn svg, .cx-right-dock-tab-icon'))
      const closeSvgs = Array.from(dockBar.querySelectorAll('.cx-right-dock-tab-close svg'))

      return {
        chatHeaderHeight: Math.round(chatHeader.getBoundingClientRect().height),
        dockBarHeight: Math.round(dockBarRect.height),
        dockControlHeights: dockControls.map(el => Math.round(el.getBoundingClientRect().height)),
        dockMaxControlDeltaY: Math.max(...dockControls.map(el => Math.abs(centerY(el) - dockBarCenter))),
        dockIconSizes: dockToolbarSvgs.map(el => {
          const r = el.getBoundingClientRect()
          return [Math.round(r.width), Math.round(r.height)]
        }),
        dockMaxIconDeltaY: Math.max(...dockToolbarSvgs.map(el => Math.abs(centerY(el) - dockBarCenter))),
        closeIconSizes: closeSvgs.map(el => {
          const r = el.getBoundingClientRect()
          return [Math.round(r.width), Math.round(r.height)]
        }),
        hasOldSideToolbar: Boolean(document.querySelector('.cx-side-conv-toolbar')),
        hasOldContextBar: Boolean(document.querySelector('.cx-side-conv-context-bar')),
        hasEmbeddedChatPane: Boolean(document.querySelector('[data-side-conversation-pane="true"] .cx-chat-pane[data-embedded-right-dock="true"]')),
      }
    })()`)
    assert.equal(barMetrics.chatHeaderHeight, 53)
    assert.equal(barMetrics.dockBarHeight, 53)
    assert.ok(barMetrics.dockControlHeights.every(h => h === 32), JSON.stringify(barMetrics))
    assert.ok(barMetrics.dockMaxControlDeltaY <= 0.5, JSON.stringify(barMetrics))
    assert.ok(barMetrics.dockIconSizes.every(([w, h]) => w === 16 && h === 16), JSON.stringify(barMetrics))
    assert.ok(barMetrics.dockMaxIconDeltaY <= 0.5, JSON.stringify(barMetrics))
    assert.ok(barMetrics.closeIconSizes.every(([w, h]) => w === 14 && h === 14), JSON.stringify(barMetrics))
    assert.equal(barMetrics.hasOldSideToolbar, false)
    assert.equal(barMetrics.hasOldContextBar, false)
    assert.equal(barMetrics.hasEmbeddedChatPane, true)

    await saveShot('right-dock-dark-side-conversation.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
    await new Promise(resolve => setTimeout(resolve, 120))
    await saveShot('right-dock-light-side-conversation.png')

    // Switch active conversation -> verify global pinned CDP Browser stays visible while conversation-bound Side Conversation scopes cleanly!
    await evalJson(`window.__RIGHT_DOCK_DEMO__.switchConversation('claude:conv-cdp-notes')`)
    await new Promise(resolve => setTimeout(resolve, 150))
    const switchedState = await evalJson(`window.__RIGHT_DOCK_DEMO__.getState()`)
    assert.equal(switchedState.visiblePaneIds.length, 1)

    // Verify zero TDesign #0052d9 blue leakage anywhere in computed styles
    const blueLeakCount = await evalJson(`(() => {
      let leaks = 0
      for (const el of document.querySelectorAll('.cx-right-dock, .cx-right-dock *, .cx-header-dock-btn')) {
        const st = getComputedStyle(el)
        if (st.color === 'rgb(0, 82, 217)' || st.backgroundColor === 'rgb(0, 82, 217)' || st.borderColor === 'rgb(0, 82, 217)') {
          leaks += 1
        }
      }
      return leaks
    })()`)
    assert.equal(blueLeakCount, 0)

    ws.close()
  } finally {
    chrome.kill('SIGKILL')
    server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
})
