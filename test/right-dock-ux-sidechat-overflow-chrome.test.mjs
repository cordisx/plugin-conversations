import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildRightDockUxHarness } from './helpers/right-dock-ux-harness.mjs'

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)

const findChromeBinary = () => CHROME_CANDIDATES.find(candidate => existsSync(candidate))

test('Headless Chrome 2x E2E: inherited side chat + live composer, 12+ tabs overflow + dropdown + context menu + reorder + narrow slide-over + AI pane commands', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-dock-ux-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildRightDockUxHarness(workDir)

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

    const shotDir = process.env.RIGHT_DOCK_UX_SHOT_DIR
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
    for (let i = 0; i < 40; i += 1) {
      if (await evalJson(`Boolean(window.__UX_DEMO__)`)) break
      await new Promise(resolve => setTimeout(resolve, 50))
    }

    // 1. Click "在侧边继续讨论" on assistant message in left ChatPane -> opens context-inherited Side Conversation
    await evalJson(`(() => {
      const btn = document.querySelector('[data-item-id="m-a1"] [data-msg-action="discuss-in-side"]')
      if (!btn) throw new Error('Missing discuss-in-side button on assistant message')
      btn.click()
      return true
    })()`)
    await new Promise(resolve => setTimeout(resolve, 180))

    const inheritedUi = await evalJson(`(() => {
      const pane = document.querySelector('[data-side-conversation-pane="true"]')
      return {
        hasCreatePane: Boolean(pane?.querySelector('.cx-create-pane[data-embedded-right-dock="true"]')),
        hasComposerBox: Boolean(pane?.querySelector('.cx-composer-box')),
        hasOldToolbar: Boolean(pane?.querySelector('.cx-side-conv-toolbar')),
        hasOldBanner: Boolean(pane?.querySelector('.cx-side-conv-context-bar')),
        hasOuterHeader: Boolean(pane?.querySelector('.cx-pane-header')),
      }
    })()`)
    assert.equal(inheritedUi.hasCreatePane, true)
    assert.equal(inheritedUi.hasComposerBox, true)
    assert.equal(inheritedUi.hasOldToolbar, false)
    assert.equal(inheritedUi.hasOldBanner, false)
    assert.equal(inheritedUi.hasOuterHeader, false)

    // 2. Type & send follow-up question in unified real CreateComposer
    await evalJson(`(() => {
      const textarea = document.querySelector('[data-side-conversation-pane="true"] textarea')
      if (!textarea) throw new Error('Missing side composer input')
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(textarea, '窄屏下右侧工作区应该用什么断点切换为滑出抽屉？')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
    await new Promise(resolve => setTimeout(resolve, 80))
    await evalJson(`document.querySelector('[data-side-conversation-pane="true"] .cx-composer-send').click()`)
    await new Promise(resolve => setTimeout(resolve, 400))

    const afterSideSend = await evalJson(`(() => {
      const telemetry = window.__UX_DEMO__.getTelemetry()
      const pane = document.querySelector('[data-side-conversation-pane="true"]')
      const msgs = Array.from(pane?.querySelectorAll('.cx-chat-message .cx-message-selectable') ?? []).map(el => el.textContent)
      const state = window.__UX_DEMO__.getState()
      return {
        createCall: telemetry.createCalls[0] || null,
        submitCall: telemetry.submitCalls[0] || null,
        hasEmbeddedChatPane: Boolean(pane?.querySelector('.cx-chat-pane[data-embedded-right-dock="true"]')),
        hasFoldPill: Boolean(pane?.querySelector('[data-side-inherited-fold="true"]')),
        msgCount: msgs.length,
        hasReply: msgs.some(m => m.includes('960px')),
        paneParams: state.visiblePanes[0]?.params || {},
      }
    })()`)
    assert.equal(afterSideSend.createCall?.cwd, '/workspace/cordisx-app')
    assert.equal(afterSideSend.createCall?.model?.modelId, 'gpt-5.4')
    assert.ok(afterSideSend.createCall?.initialMessage?.includes('[侧边对话继承上下文'))
    assert.ok(afterSideSend.submitCall?.message.includes('窄屏下右侧工作区应该用什么断点'))
    assert.equal(afterSideSend.hasEmbeddedChatPane, true)
    assert.equal(afterSideSend.hasFoldPill, true)
    assert.equal(afterSideSend.hasReply, true)
    assert.equal(afterSideSend.paneParams.mode, 'chat')
    assert.equal(afterSideSend.paneParams.contextApplied, true)

    // Capture 2x Retina Light & Dark screenshots of unified Side Conversation with real ChatPane & composer
    await saveShot('sidechat-inherited-light.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(resolve => setTimeout(resolve, 120))
    await saveShot('sidechat-inherited-dark.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
    await new Promise(resolve => setTimeout(resolve, 100))

    // 4. Open 12 more tabs (13 total!) -> verify overflow scroll + All-Tabs dropdown + search + Light/Dark screenshots
    await evalJson(`window.__UX_DEMO__.openManyTabs(12)`)
    await new Promise(resolve => setTimeout(resolve, 250))

    const overflowCheck = await evalJson(`(() => {
      const strip = document.querySelector('.cx-right-dock-tabs')
      const allBtn = document.querySelector('[data-right-dock-action="all-tabs"]')
      const rect = allBtn?.getBoundingClientRect()
      return {
        tabCount: document.querySelectorAll('.cx-right-dock-tab').length,
        overflowing: Boolean(strip && strip.scrollWidth > strip.clientWidth),
        allBtnText: allBtn?.textContent?.trim() || '',
        allBtnWidth: rect ? Math.round(rect.width) : 0,
        allBtnHeight: rect ? Math.round(rect.height) : 0,
      }
    })()`)
    assert.equal(overflowCheck.tabCount, 13)
    assert.equal(overflowCheck.overflowing, true)
    assert.equal(overflowCheck.allBtnText, '', 'All-tabs switcher must be icon-only with zero numeric count')
    assert.equal(overflowCheck.allBtnWidth, 32)
    assert.equal(overflowCheck.allBtnHeight, 32)

    // Open All-Tabs dropdown & capture Light & Dark screenshots
    await evalJson(`document.querySelector('[data-right-dock-action="all-tabs"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 150))

    await saveShot('dock-overflow-tabs-light.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await new Promise(resolve => setTimeout(resolve, 120))
    await saveShot('dock-overflow-tabs-dark.png')
    await evalJson(`document.documentElement.setAttribute('data-theme', 'light')`)
    await new Promise(resolve => setTimeout(resolve, 100))

    // Search inside All-Tabs dropdown & click a matching tab
    await evalJson(`(() => {
      const input = document.querySelector('[data-right-dock-all-tabs-menu="true"] input[type="search"]')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, 'Pixel')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    const filteredCount = await evalJson(
      `document.querySelectorAll('[data-right-dock-all-tabs-menu="true"] [data-all-tabs-item]').length`,
    )
    assert.equal(filteredCount, 1)
    await evalJson(
      `document.querySelector('[data-right-dock-all-tabs-menu="true"] [data-all-tabs-item] button').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 150))

    // 5. Right-click tab context menu: no inline pin button on tab chips; toggle pin, close-right; middle-click close; Alt+Shift+ArrowLeft reorder
    assert.equal(
      await evalJson(`document.querySelectorAll('.cx-right-dock-tab-pin').length`),
      0,
      'Tab chips must not render an inline pin button',
    )
    const rightClickTargetId = await evalJson(`window.__UX_DEMO__.getState().visiblePanes[2].paneId`)
    await evalJson(`(() => {
      const tab = document.querySelector('.cx-right-dock-tab[data-pane-id="' + ${
      JSON.stringify(rightClickTargetId)
    } + '"]')
      tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 980, clientY: 26 }))
      return true
    })()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    const hasCtxMenu = await evalJson(`Boolean(document.querySelector('[data-right-dock-tab-menu="true"]'))`)
    assert.equal(hasCtxMenu, true)
    assert.equal(
      await evalJson(
        `document.querySelector('[data-right-dock-tab-menu="true"] [data-tab-menu-action="toggle-pin"]')?.textContent ?? ''`,
      ),
      '固定到全部对话',
    )
    // Every top-level item has a semantic icon and batch close opens cascading submenu with icons
    const topItemsHaveIcons = await evalJson(`(() => {
      const items = Array.from(document.querySelectorAll('[data-right-dock-tab-menu="true"] > [role="menuitem"], [data-right-dock-tab-menu="true"] > .cx-right-dock-context-submenu-wrap > [role="menuitem"]'))
      return items.length === 4 && items.every(item => Boolean(item.querySelector('svg')))
    })()`)
    assert.equal(topItemsHaveIcons, true)

    await evalJson(`document.querySelector('[data-tab-menu-action="close-batch"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    const subItemsHaveIcons = await evalJson(`(() => {
      const items = Array.from(document.querySelectorAll('[data-right-dock-tab-submenu="true"] [role="menuitem"]'))
      return items.length === 3 && items.every(item => Boolean(item.querySelector('svg')))
    })()`)
    assert.equal(subItemsHaveIcons, true)

    // Close tabs to the right of index 2 -> leaves 3 tabs (indices 0, 1, 2)
    await evalJson(
      `document.querySelector('[data-right-dock-tab-submenu="true"] [data-tab-menu-action="close-right"]').click()`,
    )
    await new Promise(resolve => setTimeout(resolve, 120))
    assert.equal(await evalJson(`window.__UX_DEMO__.getState().visiblePanes.length`), 3)

    // Keyboard reorder: Alt+Shift+ArrowLeft on tab index 2 -> moves it to index 1
    const orderBefore = await evalJson(`window.__UX_DEMO__.getState().visiblePanes.map(p => p.paneId)`)
    await evalJson(`(() => {
      const tabBtn = document.querySelector('.cx-right-dock-tab[data-pane-id="' + ${
      JSON.stringify(orderBefore[2])
    } + '"] .cx-right-dock-tab-main')
      tabBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, shiftKey: true, bubbles: true, cancelable: true }))
      return true
    })()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    const orderAfter = await evalJson(`window.__UX_DEMO__.getState().visiblePanes.map(p => p.paneId)`)
    assert.deepEqual(orderAfter, [orderBefore[0], orderBefore[2], orderBefore[1]])

    // Middle-click closes tab index 2
    await evalJson(`(() => {
      const tab = document.querySelector('.cx-right-dock-tab[data-pane-id="' + ${JSON.stringify(orderAfter[2])} + '"]')
      tab.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }))
      return true
    })()`)
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(await evalJson(`window.__UX_DEMO__.getState().visiblePanes.length`), 2)

    // Double-click resizer resets width to 440px
    await evalJson(`window.__UX_DEMO__.setDockWidthRaw(620)`)
    await new Promise(resolve => setTimeout(resolve, 80))
    assert.equal(await evalJson(`window.__UX_DEMO__.getState().dockWidth`), 620)
    await evalJson(
      `document.querySelector('.cx-right-dock-resizer').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
    )
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(await evalJson(`window.__UX_DEMO__.getState().dockWidth`), 440)

    // 6. Responsive clamping: at 1024px desktop width left ChatPane can narrow down to 300px without composer overflow
    await evalJson(`window.__UX_DEMO__.setDockWidthRaw(780)`)
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: 1024,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await new Promise(resolve => setTimeout(resolve, 200))
    const desktopClamp = await evalJson(`(() => {
      const primary = document.querySelector('.cx-chat-split-primary')
      const primaryRect = primary.getBoundingClientRect()
      const composerRect = primary.querySelector('.cx-composer-box')?.getBoundingClientRect()
      return {
        primaryWidth: Math.round(primaryRect.width),
        composerOverflows: Boolean(composerRect && composerRect.right > primaryRect.right + 0.5),
        slideOver: document.querySelector('.cx-right-dock')?.getAttribute('data-slide-over') || '',
      }
    })()`)
    assert.ok(
      desktopClamp.primaryWidth >= 295 && desktopClamp.primaryWidth <= 305,
      `Expected left ChatPane clamped around 300px, got ${desktopClamp.primaryWidth}`,
    )
    assert.equal(desktopClamp.composerOverflows, false, 'Composer must not overflow at 300px split width')
    assert.equal(desktopClamp.slideOver, '')

    // 7. Narrow viewport (<960px -> 820px) seamlessly enters slide-over panel with backdrop; clicking backdrop closes dock
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: 820,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await new Promise(resolve => setTimeout(resolve, 200))
    const narrowState = await evalJson(`({
      slideOver: document.querySelector('.cx-right-dock')?.getAttribute('data-slide-over') || '',
      hasBackdrop: Boolean(document.querySelector('[data-right-dock-backdrop="true"]')),
    })`)
    assert.equal(narrowState.slideOver, 'true')
    assert.equal(narrowState.hasBackdrop, true)
    await evalJson(`document.querySelector('[data-right-dock-backdrop="true"]').click()`)
    await new Promise(resolve => setTimeout(resolve, 120))
    assert.equal(await evalJson(`window.__UX_DEMO__.getState().dockOpen`), false)

    // 8. Live AI Pane Command Bus (__CORDISX_PANE_COMMAND_BUS_V1__ + CustomEvent('cordisx:pane-command'))
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await new Promise(resolve => setTimeout(resolve, 120))
    const aiResult = await evalJson(`(() => {
      const bus = window.__CORDISX_PANE_COMMAND_BUS_V1__
      if (!bus) throw new Error('Missing __CORDISX_PANE_COMMAND_BUS_V1__')
      const opened = bus.dispatch({
        commandId: 'ai-cmd-1',
        action: 'open',
        type: 'mobile-adb',
        title: 'AI · Pixel 9',
        targetNodeId: 'mac-mini',
        params: { serial: 'emulator-5554' },
      })
      window.dispatchEvent(new CustomEvent('cordisx:pane-command', {
        detail: {
          commandId: 'ai-cmd-2',
          action: 'update',
          paneId: opened.paneId,
          title: 'AI · Pixel 9 (已连接)',
          params: { serial: 'emulator-5554', connected: true },
        },
      }))
      return opened
    })()`)
    await new Promise(resolve => setTimeout(resolve, 150))
    const aiSnapshot = await evalJson(`window.__CORDISX_PANE_COMMAND_BUS_V1__.getSnapshot()`)
    assert.equal(aiResult.ok, true)
    assert.equal(aiSnapshot.dockOpen, true)
    assert.equal(aiSnapshot.activePaneId, aiResult.paneId)
    const aiPane = aiSnapshot.panes.find(p => p.paneId === aiResult.paneId)
    assert.equal(aiPane?.title, 'AI · Pixel 9 (已连接)')
    assert.equal(aiPane?.params?.connected, true)

    await evalJson(
      `window.__CORDISX_PANE_COMMAND_BUS_V1__.dispatch({ commandId: 'ai-cmd-3', action: 'close', paneId: ${
        JSON.stringify(aiResult.paneId)
      } })`,
    )
    await new Promise(resolve => setTimeout(resolve, 120))
    const afterCloseSnap = await evalJson(`window.__CORDISX_PANE_COMMAND_BUS_V1__.getSnapshot()`)
    assert.equal(afterCloseSnap.panes.some(p => p.paneId === aiResult.paneId), false)

    // 9. Singleton management tab reuse ("设备与账号管理") + auto-scroll into view when off-screen
    const manageReuseResult = await evalJson(`(async () => {
      const bus = window.__CORDISX_PANE_COMMAND_BUS_V1__
      const first = bus.dispatch({
        commandId: 'manage-open-1',
        action: 'open',
        type: 'browser-cdp',
        title: '设备与账号管理',
        params: { view: 'manage', supportsDetachHide: false },
      })
      for (let i = 0; i < 8; i += 1) {
        bus.dispatch({
          commandId: 'filler-tab-' + i,
          action: 'open',
          type: 'browser-cdp',
          title: 'Browser Tab ' + i,
          params: { profileId: 'p1', createNewTarget: true, index: i },
        })
      }
      await new Promise(resolve => setTimeout(resolve, 180))
      const strip = document.querySelector('.cx-right-dock-tabs')
      strip.scrollLeft = strip.scrollWidth
      await new Promise(resolve => setTimeout(resolve, 80))
      const countBefore = bus.getSnapshot().panes.length
      const manageTabBefore = strip.querySelector('[data-pane-id="' + first.paneId + '"]')
      const stripRectBefore = strip.getBoundingClientRect()
      const tabRectBefore = manageTabBefore.getBoundingClientRect()
      const wasOffscreenBefore = tabRectBefore.left < stripRectBefore.left - 1 || tabRectBefore.right > stripRectBefore.right + 1

      const waitUntilTabInView = async (paneId, timeoutMs = 1200) => {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          const sRect = strip.getBoundingClientRect()
          const tEl = strip.querySelector('[data-pane-id="' + paneId + '"]')
          if (tEl) {
            const tRect = tEl.getBoundingClientRect()
            if (tRect.left >= sRect.left - 2 && tRect.right <= sRect.right + 2) return true
          }
          await new Promise(resolve => setTimeout(resolve, 40))
        }
        return false
      }

      // Re-open 设备与账号管理 while scrolled far right -> must reuse tab & scroll it into view
      const second = bus.dispatch({
        commandId: 'manage-open-2',
        action: 'open',
        type: 'browser-cdp',
        title: '设备与账号管理',
        params: { view: 'manage', supportsDetachHide: false },
      })
      const inViewAfter = await waitUntilTabInView(first.paneId)
      const snapAfter = bus.getSnapshot()

      // Manually scroll away while manage tab is ALREADY active, then re-open -> focusRequestSeq must scroll it back!
      strip.scrollLeft = strip.scrollWidth
      await new Promise(resolve => setTimeout(resolve, 80))
      const third = bus.dispatch({
        commandId: 'manage-open-3',
        action: 'open',
        type: 'browser-cdp',
        title: '设备与账号管理',
        dedupeKey: 'browser-cdp:manage',
        params: { view: 'manage', supportsDetachHide: false },
      })
      const inViewAfterReselect = await waitUntilTabInView(first.paneId)

      return {
        firstPaneId: first.paneId,
        secondPaneId: second.paneId,
        thirdPaneId: third.paneId,
        countBefore,
        countAfter: snapAfter.panes.length,
        activePaneId: snapAfter.activePaneId,
        wasOffscreenBefore,
        inViewAfter,
        inViewAfterReselect,
      }
    })()`)
    assert.equal(manageReuseResult.secondPaneId, manageReuseResult.firstPaneId)
    assert.equal(manageReuseResult.thirdPaneId, manageReuseResult.firstPaneId)
    assert.equal(manageReuseResult.countAfter, manageReuseResult.countBefore)
    assert.equal(manageReuseResult.activePaneId, manageReuseResult.firstPaneId)
    assert.equal(manageReuseResult.wasOffscreenBefore, true)
    assert.equal(manageReuseResult.inViewAfter, true)
    assert.equal(manageReuseResult.inViewAfterReselect, true)

    ws.close()
  } finally {
    chrome.kill('SIGKILL')
    server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }).catch(() => {})
  }
})
