import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildComposerTopBarHarness } from './helpers/composer-status-bar-harness.mjs'

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)

const findChromeBinary = () => CHROME_CANDIDATES.find(candidate => existsSync(candidate))

test('Headless Chrome 2x E2E: top composer status bar symmetry, drag-and-drop reorder & cross-zone moves, right-click hide/restore menu, plugin widget & ErrorBoundary in dark & light', async t => {
  const chromePath = findChromeBinary()
  if (!chromePath) {
    t.skip('No Chrome/Chromium binary available')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cordisx-composer-topbar-chrome-'))
  const userDataDir = path.join(workDir, 'chrome-profile')
  await mkdir(userDataDir, { recursive: true })
  const outDir = await buildComposerTopBarHarness(workDir)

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

    const shotDir = process.env.COMPOSER_TOPBAR_SHOT_DIR
    const saveShot = async name => {
      if (!shotDir) return
      await mkdir(shotDir, { recursive: true })
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      await writeFile(path.join(shotDir, name), Buffer.from(data, 'base64'))
    }

    const waitFrame = () =>
      evalJson(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`)

    const dragItem = async (sourceId, targetSelector, edge = 'center') => {
      await evalJson(`(() => {
        const src = document.querySelector('[data-status-item-id="${sourceId}"]')
        const dst = document.querySelector(${JSON.stringify(targetSelector)})
        if (!src || !dst) throw new Error('missing drag source or target')
        const rect = dst.getBoundingClientRect()
        const clientX = ${JSON.stringify(edge)} === 'left'
          ? rect.left + 2
          : ${JSON.stringify(edge)} === 'right'
          ? rect.right - 2
          : rect.left + rect.width / 2
        const clientY = rect.top + rect.height / 2
        const dt = new DataTransfer()
        src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }))
        dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX, clientY, dataTransfer: dt }))
        dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX, clientY, dataTransfer: dt }))
        src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }))
        return true
      })()`)
      await waitFrame()
    }

    const openContextMenuOn = async selector => {
      await evalJson(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) throw new Error('missing context menu target')
        const rect = el.getBoundingClientRect()
        el.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: Math.round(rect.left + rect.width / 2),
          clientY: Math.round(rect.top + rect.height / 2),
        }))
        return true
      })()`)
      await waitFrame()
    }

    try {
      await cdp('Page.enable')
      await cdp('Runtime.enable')
      await cdp('Emulation.setDeviceMetricsOverride', {
        width: 880,
        height: 460,
        deviceScaleFactor: 2,
        mobile: false,
      })

      await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
      await evalJson(`new Promise((resolve, reject) => {
        const start = Date.now()
        const tick = () => {
          if (window.__composerTopBarReady && document.querySelector('[data-composer-top-status="true"]')) return resolve(true)
          if (Date.now() - start > 10000) return reject(new Error('harness not ready'))
          setTimeout(tick, 30)
        }
        tick()
      })`)
      await waitFrame()

      // 1. Verify visual symmetry with bottom .cx-composer-subcard + default real metrics
      const geom = await evalJson(`(() => {
        const topBar = document.querySelector('.cx-composer-top-status')
        const box = document.querySelector('.cx-composer-box')
        const subcard = document.querySelector('.cx-composer-subcard')
        const topRect = topBar.getBoundingClientRect()
        const boxRect = box.getBoundingClientRect()
        const subRect = subcard.getBoundingClientRect()
        const leftIds = [...document.querySelectorAll('[data-status-zone="top-left"] [data-status-item-id]')].map(e => e.dataset.statusItemId)
        const rightIds = [...document.querySelectorAll('[data-status-zone="top-right"] [data-status-item-id]')].map(e => e.dataset.statusItemId)
        const bottomLeftIds = [...document.querySelectorAll('[data-status-zone="bottom-left"] [data-status-item-id]')].map(e => e.dataset.statusItemId)
        const bottomRightIds = [...document.querySelectorAll('[data-status-zone="bottom-right"] [data-status-item-id]')].map(e => e.dataset.statusItemId)
        const topStyle = getComputedStyle(topBar)
        const subStyle = getComputedStyle(subcard)
        return {
          leftIds,
          rightIds,
          bottomLeftIds,
          bottomRightIds,
          topLeft: topRect.left,
          topRight: topRect.right,
          topWidth: topRect.width,
          boxTop: boxRect.top,
          topTop: topRect.top,
          topBottom: topRect.bottom,
          subLeft: subRect.left,
          subRight: subRect.right,
          subWidth: subRect.width,
          subBottom: subRect.bottom,
          boxBottom: boxRect.bottom,
          sameBg: topStyle.backgroundColor === subStyle.backgroundColor,
          sameBorderColor: topStyle.borderLeftColor === subStyle.borderLeftColor,
          topRadius: topStyle.borderTopLeftRadius,
          subRadius: subStyle.borderBottomLeftRadius,
          topText: topBar.innerText,
        }
      })()`)

      assert.deepEqual(geom.leftIds, ['token-rate', 'turn-duration'])
      assert.deepEqual(geom.rightIds, ['token-usage', 'turn-activity'])
      assert.deepEqual(geom.bottomLeftIds, ['workspace'])
      assert.deepEqual(geom.bottomRightIds, ['runtime'])
      assert.ok(Math.abs(geom.topLeft - geom.subLeft) <= 0.5, 'top bar left edge aligns with bottom subcard')
      assert.ok(Math.abs(geom.topRight - geom.subRight) <= 0.5, 'top bar right edge aligns with bottom subcard')
      assert.ok(Math.abs(geom.topWidth - geom.subWidth) <= 0.5, 'top bar width matches bottom subcard')
      assert.ok(geom.topTop < geom.boxTop && geom.topBottom > geom.boxTop, 'top bar tucks cleanly behind composer box')
      assert.ok(geom.subBottom > geom.boxBottom, 'bottom subcard extends below composer box')
      assert.equal(geom.sameBg, true, 'top bar surface matches bottom subcard')
      assert.equal(geom.sameBorderColor, true, 'top bar border matches bottom subcard')
      assert.equal(geom.topRadius, geom.subRadius, 'top bar corner radius mirrors bottom subcard')
      assert.match(geom.topText, /45\.2 tok\/s/u)
      assert.match(geom.topText, /14\.2s/u)
      assert.match(geom.topText, /12%/u)
      assert.match(geom.topText, /3 轮 · 2 工具/u)

      // Register custom plugin metric so screenshots and checks showcase plugin extensibility
      await evalJson(`window.__registerCustomPlugin()`)
      await waitFrame()
      const pluginCheck = await evalJson(`(() => {
        const w = document.querySelector('[data-custom-plugin-widget="cache"]')
        return {
          exists: Boolean(w),
          text: w?.textContent?.trim() ?? '',
          theme: w?.dataset.widgetTheme ?? '',
          locale: w?.dataset.widgetLocale ?? '',
        }
      })()`)
      assert.equal(pluginCheck.exists, true)
      assert.equal(pluginCheck.text, 'Cache 88% · 3T')
      assert.equal(pluginCheck.theme, 'dark')
      assert.equal(pluginCheck.locale, 'zh-CN')

      // Capture dark default screenshot
      await saveShot('dark-default.png')

      // Capture light default screenshot
      await evalJson(`document.documentElement.dataset.theme = 'light'`)
      await waitFrame()
      const lightTheme = await evalJson(
        `document.querySelector('[data-custom-plugin-widget="cache"]')?.dataset.widgetTheme`,
      )
      assert.equal(lightTheme, 'light')
      await saveShot('light-default.png')

      // Switch back to dark for interactive context menu & DnD verification
      await evalJson(`document.documentElement.dataset.theme = 'dark'`)
      await waitFrame()

      // 2. Open right-click context menu on token-rate and verify compact primary menu + Portal on document.body + 显示项目 submenu
      await openContextMenuOn('[data-status-item-id="token-rate"]')
      const menuInfo = await evalJson(`(() => {
        const menu = document.querySelector('[data-composer-status-menu="true"]')
        if (!menu) return null
        const rect = menu.getBoundingClientRect()
        const style = getComputedStyle(menu)
        const trigger = menu.querySelector('[data-status-menu-action="items-submenu"]')
        return {
          visible: style.visibility === 'visible',
          zIndex: Number(style.zIndex),
          portaledToBody: menu.closest('[data-overlay-portal="true"]')?.parentElement === document.body,
          inViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight,
          hideText: menu.querySelector('[data-status-menu-action="hide-target"]')?.textContent?.trim() ?? '',
          moveText: menu.querySelector('[data-status-menu-action="move-top-right"]')?.textContent?.trim() ?? '',
          moveBottomRightText: menu.querySelector('[data-status-menu-action="move-bottom-right"]')?.textContent?.trim() ?? '',
          inlineToggleCount: menu.querySelectorAll('[data-status-menu-toggle]').length,
          submenuOpenInitially: Boolean(document.querySelector('[data-composer-status-submenu="items"]')),
          submenuTriggerText: trigger?.textContent?.trim() ?? '',
          submenuTriggerExpanded: trigger?.getAttribute('aria-expanded'),
          submenuTriggerHasChevron: Boolean(trigger?.querySelector('.cx-top-status-menu-chevron svg')),
          hasReset: Boolean(menu.querySelector('[data-status-menu-action="reset"]')),
        }
      })()`)
      assert.ok(menuInfo)
      assert.equal(menuInfo.visible, true)
      assert.ok(menuInfo.zIndex > 1000)
      assert.equal(menuInfo.portaledToBody, true, 'status context menu must portal to document.body')
      assert.equal(menuInfo.inViewport, true)
      assert.match(menuInfo.hideText, /隐藏「Token 输出速率」/u)
      assert.equal(menuInfo.moveText, '移到上方右侧')
      assert.equal(menuInfo.moveBottomRightText, '移到下方右侧')
      assert.equal(menuInfo.inlineToggleCount, 0, 'primary menu must NOT flatten status items inline')
      assert.equal(menuInfo.submenuOpenInitially, false)
      assert.equal(menuInfo.submenuTriggerText, '显示项目')
      assert.equal(menuInfo.submenuTriggerExpanded, 'false')
      assert.equal(menuInfo.submenuTriggerHasChevron, true)
      assert.equal(menuInfo.hasReset, true)

      // 2a. Hover 显示项目 › trigger -> opens submenu smoothly on the right; diagonal sweep across reset row within grace window keeps it open!
      const submenuTriggerPt = await evalJson(`(() => {
        const el = document.querySelector('[data-status-menu-action="items-submenu"]')
        const r = el.getBoundingClientRect()
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
      })()`)
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: submenuTriggerPt.x, y: submenuTriggerPt.y })
      await waitFrame()

      const submenuRightInfo = await evalJson(`(() => {
        const menu = document.querySelector('[data-composer-status-menu="true"]')
        const sub = document.querySelector('[data-composer-status-submenu="items"]')
        const trigger = menu?.querySelector('[data-status-menu-action="items-submenu"]')
        if (!menu || !sub) return null
        const mRect = menu.getBoundingClientRect()
        const sRect = sub.getBoundingClientRect()
        const mStyle = getComputedStyle(menu)
        const sStyle = getComputedStyle(sub)
        return {
          visible: sStyle.visibility === 'visible',
          side: sub.dataset.side,
          expanded: trigger?.getAttribute('aria-expanded'),
          portaledToBody: sub.closest('[data-overlay-portal="true"]')?.parentElement === document.body,
          inViewport: sRect.left >= 0 && sRect.top >= 0 && sRect.right <= window.innerWidth && sRect.bottom <= window.innerHeight,
          placedRightOfMenu: sRect.left >= mRect.right,
          sameSurface: sStyle.backgroundColor === mStyle.backgroundColor && sStyle.borderTopLeftRadius === mStyle.borderTopLeftRadius,
          toggleItems: [...sub.querySelectorAll('[data-status-menu-toggle]')].map(e => ({
            id: e.dataset.statusMenuToggle,
            checked: e.getAttribute('aria-checked'),
            zoneTag: e.querySelector('.cx-top-status-menu-zone-tag')?.textContent?.trim() ?? '',
          })),
        }
      })()`)
      assert.ok(submenuRightInfo, 'hovering 显示项目 must open secondary submenu')
      assert.equal(submenuRightInfo.visible, true)
      assert.equal(submenuRightInfo.side, 'right')
      assert.equal(submenuRightInfo.expanded, 'true')
      assert.equal(submenuRightInfo.portaledToBody, true)
      assert.equal(submenuRightInfo.inViewport, true)
      assert.equal(submenuRightInfo.placedRightOfMenu, true)
      assert.equal(submenuRightInfo.sameSurface, true, 'submenu styling matches primary menu')
      assert.equal(submenuRightInfo.toggleItems.length, 7)
      assert.ok(submenuRightInfo.toggleItems.every(item => item.checked === 'true'))
      assert.equal(submenuRightInfo.toggleItems.find(i => i.id === 'token-rate')?.zoneTag, '上左')
      assert.equal(submenuRightInfo.toggleItems.find(i => i.id === 'turn-activity')?.zoneTag, '上右')
      assert.equal(submenuRightInfo.toggleItems.find(i => i.id === 'workspace')?.zoneTag, '下左')
      assert.equal(submenuRightInfo.toggleItems.find(i => i.id === 'runtime')?.zoneTag, '下右')

      // Simulate diagonal cursor movement across 恢复默认布局 (reset row) for 45ms (< ~140ms grace) into the submenu
      const diagonalPts = await evalJson(`(() => {
        const reset = document.querySelector('[data-status-menu-action="reset"]').getBoundingClientRect()
        const sub = document.querySelector('[data-composer-status-submenu="items"]').getBoundingClientRect()
        return {
          midX: Math.round(reset.right - 8),
          midY: Math.round(reset.top + reset.height / 2),
          subX: Math.round(sub.left + 32),
          subY: Math.round(sub.top + Math.min(80, sub.height / 2)),
        }
      })()`)
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: diagonalPts.midX, y: diagonalPts.midY })
      await evalJson(`new Promise(r => setTimeout(r, 45))`)
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: diagonalPts.subX, y: diagonalPts.subY })
      await evalJson(`new Promise(r => setTimeout(r, 170))`)
      assert.equal(
        await evalJson(`Boolean(document.querySelector('[data-composer-status-submenu="items"]'))`),
        true,
        'diagonal cursor movement into submenu within grace window must never close submenu',
      )

      await saveShot('dark-context-menu.png')
      await evalJson(`document.documentElement.dataset.theme = 'light'`)
      await waitFrame()
      const lightMenuSurface = await evalJson(`(() => {
        const m = document.querySelector('[data-composer-status-menu="true"]')
        const s = document.querySelector('[data-composer-status-submenu="items"]')
        return {
          menuBg: m ? getComputedStyle(m).backgroundColor : '',
          subBg: s ? getComputedStyle(s).backgroundColor : '',
        }
      })()`)
      assert.equal(lightMenuSurface.menuBg, lightMenuSurface.subBg)
      await saveShot('light-context-menu.png')
      await evalJson(`document.documentElement.dataset.theme = 'dark'`)
      await waitFrame()
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 })

      // Hide token-rate via primary menu action
      await evalJson(`document.querySelector('[data-status-menu-action="hide-target"]').click()`)
      await waitFrame()
      const afterHide = await evalJson(`({
        menuStillOpen: Boolean(document.querySelector('[data-composer-status-menu="true"]')),
        tokenRateVisible: Boolean(document.querySelector('[data-status-item-id="token-rate"]')),
        stored: JSON.parse(localStorage.getItem('cordisx.conversations.composer-status-layout/v2') || '{}'),
      })`)
      assert.equal(afterHide.menuStillOpen, false)
      assert.equal(afterHide.tokenRateVisible, false)
      assert.deepEqual(afterHide.stored.hiddenIds, ['token-rate'])

      // 2b. Right-click right-side item (turn-activity / 会话统计), click 显示项目 to open submenu -> flips LEFT, multi-toggles without closing, keyboard nav & scrollable overflow!
      await evalJson(`window.__registerManyPlugins(14)`)
      await waitFrame()
      await openContextMenuOn('[data-status-item-id="turn-activity"]')
      // Open submenu via keyboard: ArrowDown onto 显示项目, then ArrowRight to open & focus first item
      await evalJson(`(() => {
        const menu = document.querySelector('[data-composer-status-menu="true"]')
        const trigger = menu.querySelector('[data-status-menu-action="items-submenu"]')
        trigger.focus()
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
        return true
      })()`)
      await waitFrame()

      const flippedAndScrollable = await evalJson(`(() => {
        const menu = document.querySelector('[data-composer-status-menu="true"]')
        const sub = document.querySelector('[data-composer-status-submenu="items"]')
        const scrollEl = sub?.querySelector('[data-status-submenu-scroll="true"]')
        if (!menu || !sub || !scrollEl) return null
        const mRect = menu.getBoundingClientRect()
        const sRect = sub.getBoundingClientRect()
        return {
          side: sub.dataset.side,
          flippedLeft: sRect.right <= mRect.left + 1,
          inViewport: sRect.left >= 0 && sRect.top >= 0 && sRect.right <= window.innerWidth && sRect.bottom <= window.innerHeight,
          scrollable: scrollEl.scrollHeight > scrollEl.clientHeight && getComputedStyle(scrollEl).overflowY === 'auto',
          activeToggleId: document.activeElement?.getAttribute('data-status-menu-toggle') ?? null,
        }
      })()`)
      assert.ok(flippedAndScrollable)
      assert.equal(flippedAndScrollable.side, 'left', 'right-side dock item submenu must flip to the left')
      assert.equal(flippedAndScrollable.flippedLeft, true)
      assert.equal(flippedAndScrollable.inViewport, true, 'tall submenu must clamp vertically inside viewport')
      assert.equal(flippedAndScrollable.scrollable, true, 'many plugin items must scroll smoothly inside max-height')
      assert.equal(flippedAndScrollable.activeToggleId, 'token-rate', 'ArrowRight focuses first submenu checkbox item')

      // Scrolling inside the submenu must NOT dismiss the menu!
      await evalJson(`(() => {
        const scrollEl = document.querySelector('[data-status-submenu-scroll="true"]')
        scrollEl.scrollTop = 90
        scrollEl.dispatchEvent(new Event('scroll', { bubbles: false }))
        return true
      })()`)
      await waitFrame()
      assert.equal(
        await evalJson(`Boolean(document.querySelector('[data-composer-status-submenu="items"]'))`),
        true,
        'scrolling inside 显示项目 submenu must not dismiss menu',
      )

      // Toggle multiple items in one go WITHOUT closing submenu (restore token-rate + toggle turn-duration off & back on)
      await evalJson(`document.querySelector('[data-status-menu-toggle="token-rate"]').click()`)
      await waitFrame()
      await evalJson(`document.querySelector('[data-status-menu-toggle="turn-duration"]').click()`)
      await waitFrame()
      const midMultiToggle = await evalJson(`({
        submenuStillOpen: Boolean(document.querySelector('[data-composer-status-submenu="items"]')),
        tokenRateChecked: document.querySelector('[data-status-menu-toggle="token-rate"]')?.getAttribute('aria-checked'),
        turnDurationChecked: document.querySelector('[data-status-menu-toggle="turn-duration"]')?.getAttribute('aria-checked'),
        tokenRateVisible: Boolean(document.querySelector('[data-status-item-id="token-rate"]')),
        turnDurationVisible: Boolean(document.querySelector('[data-status-item-id="turn-duration"]')),
      })`)
      assert.equal(
        midMultiToggle.submenuStillOpen,
        true,
        'clicking items in 显示项目 must keep submenu open for multi-toggle',
      )
      assert.equal(midMultiToggle.tokenRateChecked, 'true')
      assert.equal(midMultiToggle.turnDurationChecked, 'false')
      assert.equal(midMultiToggle.tokenRateVisible, true)
      assert.equal(midMultiToggle.turnDurationVisible, false)

      // Toggle turn-duration back on, then use ArrowDown + ArrowLeft to close submenu and return focus to trigger!
      await evalJson(`document.querySelector('[data-status-menu-toggle="turn-duration"]').click()`)
      await waitFrame()
      const afterArrowLeft = await evalJson(`(async () => {
        const sub = document.querySelector('[data-composer-status-submenu="items"]')
        sub.querySelector('[data-status-menu-toggle="token-rate"]').focus()
        sub.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
        const secondFocused = document.activeElement?.getAttribute('data-status-menu-toggle')
        sub.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
        await new Promise(r => setTimeout(r, 20))
        return {
          secondFocused,
          submenuOpen: Boolean(document.querySelector('[data-composer-status-submenu="items"]')),
          primaryMenuOpen: Boolean(document.querySelector('[data-composer-status-menu="true"]')),
          triggerFocused: document.activeElement?.getAttribute('data-status-menu-action') === 'items-submenu',
        }
      })()`)
      assert.equal(afterArrowLeft.secondFocused, 'turn-duration')
      assert.equal(afterArrowLeft.submenuOpen, false, 'ArrowLeft closes secondary submenu')
      assert.equal(afterArrowLeft.primaryMenuOpen, true, 'ArrowLeft keeps primary menu open')
      assert.equal(afterArrowLeft.triggerFocused, true, 'ArrowLeft restores focus to 显示项目 trigger')

      // Click 显示项目 trigger to reopen submenu, then press Escape once (closes submenu) and Escape again (closes primary menu)
      await evalJson(`document.querySelector('[data-status-menu-action="items-submenu"]').click()`)
      await waitFrame()
      assert.equal(await evalJson(`Boolean(document.querySelector('[data-composer-status-submenu="items"]'))`), true)
      await evalJson(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await waitFrame()
      assert.equal(await evalJson(`Boolean(document.querySelector('[data-composer-status-submenu="items"]'))`), false)
      assert.equal(await evalJson(`Boolean(document.querySelector('[data-composer-status-menu="true"]'))`), true)
      await evalJson(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await waitFrame()
      assert.equal(await evalJson(`Boolean(document.querySelector('[data-composer-status-menu="true"]'))`), false)
      await evalJson(`window.__unregisterManyPlugins()`)
      await waitFrame()

      // 2c. Sidebar header 更多操作 (...) dropdown + 分组模式 › submenu Portal layering verification (unclipped above overflow:hidden + transform sidebar & right pane!)
      await evalJson(`document.querySelector('[data-sidebar-more-trigger="true"]').click()`)
      await waitFrame()
      const sidebarMoreCheck = await evalJson(`(async () => {
        const menu = document.querySelector('div[aria-label="更多操作"][data-more-menu="true"]')
        if (!menu) return null
        const groupTrigger = menu.querySelector('[data-submenu-trigger="group-mode"]')
        groupTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const sub = document.querySelector('[data-more-submenu="group-mode"]')
        const sidebarRect = document.querySelector('.cx-workspace-sidebar-shell').getBoundingClientRect()
        const mRect = menu.getBoundingClientRect()
        const sRect = sub?.getBoundingClientRect()
        const topHit = document.elementFromPoint(mRect.left + mRect.width / 2, mRect.top + 6)
        const rightHit = sRect ? document.elementFromPoint(sRect.right - 8, sRect.top + 16) : null
        return {
          menuPortaledToBody: menu.closest('[data-overlay-portal="true"]')?.parentElement === document.body,
          subPortaledToBody: sub?.closest('[data-overlay-portal="true"]')?.parentElement === document.body,
          menuVisible: getComputedStyle(menu).visibility === 'visible',
          subVisible: sub ? getComputedStyle(sub).visibility === 'visible' : false,
          submenuCrossesSidebarRightEdge: Boolean(sRect && sRect.right > sidebarRect.right),
          topUnoccluded: Boolean(topHit && menu.contains(topHit)),
          rightSubmenuUnoccluded: Boolean(rightHit && sub?.contains(rightHit)),
        }
      })()`)
      assert.ok(sidebarMoreCheck, 'sidebar 更多操作 menu must render')
      assert.equal(sidebarMoreCheck.menuPortaledToBody, true, '更多操作 menu must portal to document.body')
      assert.equal(sidebarMoreCheck.subPortaledToBody, true, '分组模式 submenu must portal to document.body')
      assert.equal(sidebarMoreCheck.menuVisible, true)
      assert.equal(sidebarMoreCheck.subVisible, true)
      assert.equal(
        sidebarMoreCheck.submenuCrossesSidebarRightEdge,
        true,
        '分组模式 submenu extends past sidebar right boundary without clipping',
      )
      assert.equal(sidebarMoreCheck.topUnoccluded, true, '更多操作 top edge must never be occluded')
      assert.equal(
        sidebarMoreCheck.rightSubmenuUnoccluded,
        true,
        '分组模式 right edge must never be occluded by main pane',
      )
      await evalJson(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await waitFrame()
      await evalJson(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await waitFrame()

      // 3. Rich structured hover detail popovers (token-rate & token-usage, dark & light, zero native title)
      const hoverAndCheckPopover = async (itemId) => {
        const pt = await evalJson(`(() => {
          const el = document.querySelector('[data-status-item-id="${itemId}"]')
          const r = el.getBoundingClientRect()
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
        })()`)
        await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y })
        await evalJson(`new Promise(resolve => {
          const start = Date.now()
          const tick = () => {
            const pop = document.querySelector('[data-composer-status-popover="true"][data-popover-item-id="${itemId}"]')
            const style = pop ? getComputedStyle(pop) : null
            if ((style && style.visibility === 'visible' && Number(style.opacity) >= 0.95) || Date.now() - start > 1500) {
              return resolve(true)
            }
            setTimeout(tick, 30)
          }
          tick()
        })`)
        await waitFrame()
        return evalJson(`(() => {
          const item = document.querySelector('[data-status-item-id="${itemId}"]')
          const pop = document.querySelector('[data-composer-status-popover="true"][data-popover-item-id="${itemId}"]')
          const rect = pop?.getBoundingClientRect()
          const style = pop ? getComputedStyle(pop) : null
          const hasNativeTitle = Boolean(item?.hasAttribute('title') || item?.querySelector('[title]'))
          return {
            exists: Boolean(pop),
            visible: style?.visibility === 'visible' && Number(style?.opacity ?? 0) > 0.5,
            zIndex: Number(style?.zIndex ?? 0),
            inViewport: Boolean(rect && rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight),
            hasNativeTitle,
            text: pop?.innerText ?? '',
            hasSparkline: Boolean(pop?.querySelector('[data-status-sparkline="true"]')),
            hasProgressBar: Boolean(pop?.querySelector('[role="progressbar"]')),
          }
        })()`)
      }

      const ratePop = await hoverAndCheckPopover('token-rate')
      assert.equal(ratePop.exists, true, 'token-rate hover popover must open')
      assert.equal(ratePop.visible, true)
      assert.ok(ratePop.zIndex > 1000)
      assert.equal(ratePop.inViewport, true, 'token-rate popover must be unclipped inside viewport')
      assert.equal(ratePop.hasNativeTitle, false, 'token-rate must not have duplicate native title')
      assert.match(ratePop.text, /最近 1 分钟速率/u)
      assert.match(ratePop.text, /本会话平均速率/u)
      assert.equal(ratePop.hasSparkline, true, 'token-rate popover renders sparkline for 3+ samples')
      await saveShot('dark-popover-rate.png')
      await evalJson(`document.documentElement.dataset.theme = 'light'`)
      await waitFrame()
      await saveShot('light-popover-rate.png')
      await evalJson(`document.documentElement.dataset.theme = 'dark'`)
      await waitFrame()

      const usagePop = await hoverAndCheckPopover('token-usage')
      assert.equal(usagePop.exists, true, 'token-usage hover popover must open')
      assert.equal(usagePop.visible, true)
      assert.equal(usagePop.inViewport, true)
      assert.equal(usagePop.hasNativeTitle, false, 'token-usage must not have duplicate native title')
      assert.equal(usagePop.hasProgressBar, true, 'token-usage popover renders context progress bar')
      assert.match(usagePop.text, /缓存命中/u)
      await saveShot('dark-popover-usage.png')
      await evalJson(`document.documentElement.dataset.theme = 'light'`)
      await waitFrame()
      await saveShot('light-popover-usage.png')
      await evalJson(`document.documentElement.dataset.theme = 'dark'`)
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 10 })
      await evalJson(`new Promise(r => setTimeout(r, 180))`)
      await waitFrame()

      // 4. Unified 4-zone cross-bar DnD:
      //    - Drag workspace from bottom-left UP into top-left (before token-rate)
      //    - Drag token-rate from top-left DOWN into bottom-right (after runtime)
      //    - Verify clicking workspace still works cleanly!
      await evalJson(`document.querySelector('[data-workspace-click-target="true"]').click()`)
      assert.equal(await evalJson(`window.__workspaceClicks`), 1, 'workspace click works before drag')

      await dragItem('workspace', '[data-status-item-id="token-rate"]', 'left')
      await dragItem('token-rate', '[data-status-item-id="runtime"]', 'right')
      const afterCrossBar = await evalJson(`({
        topLeft: [...document.querySelectorAll('[data-status-zone="top-left"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        topRight: [...document.querySelectorAll('[data-status-zone="top-right"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        bottomLeft: [...document.querySelectorAll('[data-status-zone="bottom-left"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        bottomRight: [...document.querySelectorAll('[data-status-zone="bottom-right"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
      })`)
      assert.deepEqual(afterCrossBar.topLeft, ['workspace', 'turn-duration'])
      assert.deepEqual(afterCrossBar.bottomLeft, [])
      assert.deepEqual(afterCrossBar.bottomRight, ['runtime', 'token-rate'])

      await saveShot('dark-after-drag.png')
      await evalJson(`document.documentElement.dataset.theme = 'light'`)
      await waitFrame()
      await saveShot('light-after-drag.png')
      await evalJson(`document.documentElement.dataset.theme = 'dark'`)
      await waitFrame()

      // Verify cross-bar layout persists across full page reload!
      await cdp('Page.reload', {})
      await evalJson(`new Promise((resolve, reject) => {
        const start = Date.now()
        const tick = () => {
          if (window.__composerTopBarReady && document.querySelector('[data-composer-top-status="true"]')) return resolve(true)
          if (Date.now() - start > 10000) return reject(new Error('harness not ready after reload'))
          setTimeout(tick, 30)
        }
        tick()
      })`)
      await waitFrame()
      await evalJson(`window.__registerCustomPlugin()`)
      await waitFrame()
      const afterReload = await evalJson(`({
        topLeft: [...document.querySelectorAll('[data-status-zone="top-left"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        bottomLeft: [...document.querySelectorAll('[data-status-zone="bottom-left"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        bottomRight: [...document.querySelectorAll('[data-status-zone="bottom-right"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
      })`)
      assert.deepEqual(afterReload.topLeft, ['workspace', 'turn-duration'])
      assert.deepEqual(afterReload.bottomLeft, [])
      assert.deepEqual(afterReload.bottomRight, ['runtime', 'token-rate'])

      // 5. Drag an item back into completely empty bottom-left zone
      await dragItem('turn-duration', '[data-status-zone="bottom-left"]', 'center')
      const restoredBottomLeft = await evalJson(
        `[...document.querySelectorAll('[data-status-zone="bottom-left"] [data-status-item-id]')].map(e => e.dataset.statusItemId)`,
      )
      assert.deepEqual(restoredBottomLeft, ['turn-duration'])

      // 6. Reset layout via context menu -> verify all 4 zones restored to defaults
      await openContextMenuOn('.cx-composer-top-status')
      await evalJson(`document.querySelector('[data-status-menu-action="reset"]').click()`)
      await waitFrame()
      const afterReset = await evalJson(`({
        left: [...document.querySelectorAll('[data-status-zone="top-left"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        right: [...document.querySelectorAll('[data-status-zone="top-right"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        bottomLeft: [...document.querySelectorAll('[data-status-zone="bottom-left"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
        bottomRight: [...document.querySelectorAll('[data-status-zone="bottom-right"] [data-status-item-id]')].map(e => e.dataset.statusItemId),
      })`)
      assert.deepEqual(afterReset.left, ['token-rate', 'turn-duration'])
      assert.deepEqual(afterReset.right, ['token-usage', 'turn-activity', 'plugin:cache-hit'])
      assert.deepEqual(afterReset.bottomLeft, ['workspace'])
      assert.deepEqual(afterReset.bottomRight, ['runtime'])

      // 7. Collapse BOTH top status bar and bottom sub-card into centered horizontal handle lines, then expand back!
      const toggleGeometryBefore = await evalJson(`(() => {
        const dockRect = document.querySelector('.cx-composer-dock').getBoundingClientRect()
        const boxRect = document.querySelector('.cx-composer-box').getBoundingClientRect()
        const topBtn = document.querySelector('[data-composer-top-toggle="true"]')
        const bottomBtn = document.querySelector('[data-composer-bottom-toggle="true"]')
        const topTrack = document.querySelector('.cx-composer-collapsible-track-top')
        const bottomTrack = document.querySelector('.cx-composer-collapsible-track-bottom')
        const topBtnRect = topBtn.getBoundingClientRect()
        const bottomBtnRect = bottomBtn.getBoundingClientRect()
        const boxCenterX = boxRect.left + boxRect.width / 2
        return {
          topExpanded: topBtn.getAttribute('aria-expanded'),
          topLabel: topBtn.getAttribute('aria-label'),
          topCenterDelta: Math.abs((topBtnRect.left + topBtnRect.width / 2) - boxCenterX),
          topBtnNotClipped: topBtnRect.top >= dockRect.top - 0.5 && topBtnRect.top >= 0,
          bottomExpanded: bottomBtn.getAttribute('aria-expanded'),
          bottomLabel: bottomBtn.getAttribute('aria-label'),
          bottomCenterDelta: Math.abs((bottomBtnRect.left + bottomBtnRect.width / 2) - boxCenterX),
          bottomBtnNotClipped: bottomBtnRect.bottom <= dockRect.bottom + 0.5 && bottomBtnRect.bottom <= window.innerHeight,
          topTransitionDuration: getComputedStyle(topTrack).transitionDuration,
          bottomTransitionDuration: getComputedStyle(bottomTrack).transitionDuration,
          topHeightBefore: topTrack.getBoundingClientRect().height,
          bottomHeightBefore: bottomTrack.getBoundingClientRect().height,
        }
      })()`)
      assert.equal(toggleGeometryBefore.topExpanded, 'true')
      assert.equal(toggleGeometryBefore.topLabel, '折叠状态栏')
      assert.ok(toggleGeometryBefore.topCenterDelta <= 1.5, 'top collapse button horizontally centered')
      assert.equal(toggleGeometryBefore.topBtnNotClipped, true, 'top collapse button must not be clipped at top edge')
      assert.equal(toggleGeometryBefore.bottomExpanded, 'true')
      assert.equal(toggleGeometryBefore.bottomLabel, '折叠工作区与运行时栏')
      assert.ok(toggleGeometryBefore.bottomCenterDelta <= 1.5, 'bottom collapse button horizontally centered')
      assert.equal(
        toggleGeometryBefore.bottomBtnNotClipped,
        true,
        'bottom collapse button must not be clipped at bottom edge',
      )
      assert.notEqual(toggleGeometryBefore.topTransitionDuration, '0s')
      assert.notEqual(toggleGeometryBefore.bottomTransitionDuration, '0s')

      // Hover top status bar to verify floating collapse icon pill reveals cleanly
      const topCenter = await evalJson(`(() => {
        const r = document.querySelector('.cx-composer-top-status').getBoundingClientRect()
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 12) }
      })()`)
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: topCenter.x, y: topCenter.y })
      await waitFrame()
      await saveShot('dark-hover-collapse.png')

      // Collapse top status bar & bottom subcard and verify smooth CSS transition + settled geometry
      const midHeights = await evalJson(`(async () => {
        const topTrack = document.querySelector('.cx-composer-collapsible-track-top')
        const bottomTrack = document.querySelector('.cx-composer-collapsible-track-bottom')
        document.querySelector('[data-composer-top-toggle="true"]').click()
        document.querySelector('[data-composer-bottom-toggle="true"]').click()
        const samples = []
        for (let i = 0; i < 6; i++) {
          await new Promise(r => setTimeout(r, 25))
          samples.push({
            topH: topTrack.getBoundingClientRect().height,
            bottomH: bottomTrack.getBoundingClientRect().height,
          })
        }
        await new Promise(r => setTimeout(r, 150))
        return samples
      })()`)
      assert.ok(
        midHeights.some(s => s.topH > 0.5 && s.topH < toggleGeometryBefore.topHeightBefore - 1),
        `expected intermediate animated top height, got ${JSON.stringify(midHeights)}`,
      )
      assert.ok(
        midHeights.some(s => s.bottomH > 0.5 && s.bottomH < toggleGeometryBefore.bottomHeightBefore - 1),
        `expected intermediate animated bottom height, got ${JSON.stringify(midHeights)}`,
      )

      const collapsedState = await evalJson(`(() => {
        const boxRect = document.querySelector('.cx-composer-box').getBoundingClientRect()
        const topSlot = document.querySelector('[data-composer-top-collapsed="true"]')
        const bottomSlot = document.querySelector('[data-composer-subcard-collapsed="true"]')
        const topInner = document.querySelector('.cx-composer-collapsible-track-top .cx-composer-collapsible-inner')
        const bottomInner = document.querySelector('.cx-composer-collapsible-track-bottom .cx-composer-collapsible-inner')
        const topHandle = document.querySelector('[data-composer-top-toggle="true"]')
        const bottomHandle = document.querySelector('[data-composer-bottom-toggle="true"]')
        const topLine = topHandle?.querySelector('.cx-composer-handle-line')?.getBoundingClientRect()
        const bottomLine = bottomHandle?.querySelector('.cx-composer-handle-line')?.getBoundingClientRect()
        const boxCenterX = boxRect.left + boxRect.width / 2
        return {
          topCollapsed: Boolean(topSlot),
          bottomCollapsed: Boolean(bottomSlot),
          topInert: Boolean(topInner?.inert),
          bottomInert: Boolean(bottomInner?.inert),
          topExpanded: topHandle?.getAttribute('aria-expanded'),
          topLabel: topHandle?.getAttribute('aria-label'),
          bottomExpanded: bottomHandle?.getAttribute('aria-expanded'),
          bottomLabel: bottomHandle?.getAttribute('aria-label'),
          topLineWidth: topLine?.width ?? 0,
          topLineHeight: topLine?.height ?? 0,
          topLineAboveBox: (topLine?.bottom ?? 9999) <= boxRect.top + 2,
          topLineCenterDelta: topLine ? Math.abs((topLine.left + topLine.width / 2) - boxCenterX) : 999,
          bottomLineWidth: bottomLine?.width ?? 0,
          bottomLineHeight: bottomLine?.height ?? 0,
          bottomLineBelowBox: (bottomLine?.top ?? 0) >= boxRect.bottom - 2,
          bottomLineCenterDelta: bottomLine ? Math.abs((bottomLine.left + bottomLine.width / 2) - boxCenterX) : 999,
          stored: JSON.parse(localStorage.getItem('cordisx.conversations.composer-status-layout/v2') || '{}'),
        }
      })()`)
      assert.equal(collapsedState.topCollapsed, true)
      assert.equal(collapsedState.bottomCollapsed, true)
      assert.equal(collapsedState.topInert, true)
      assert.equal(collapsedState.bottomInert, true)
      assert.equal(collapsedState.topExpanded, 'false')
      assert.equal(collapsedState.topLabel, '展开状态栏')
      assert.equal(collapsedState.bottomExpanded, 'false')
      assert.equal(collapsedState.bottomLabel, '展开工作区与运行时栏')
      assert.ok(collapsedState.topLineWidth >= 30 && collapsedState.topLineWidth <= 48)
      assert.ok(collapsedState.topLineHeight >= 2.5 && collapsedState.topLineHeight <= 5)
      assert.equal(collapsedState.topLineAboveBox, true)
      assert.ok(collapsedState.topLineCenterDelta <= 1.5)
      assert.ok(collapsedState.bottomLineWidth >= 30 && collapsedState.bottomLineWidth <= 48)
      assert.ok(collapsedState.bottomLineHeight >= 2.5 && collapsedState.bottomLineHeight <= 5)
      assert.equal(collapsedState.bottomLineBelowBox, true)
      assert.ok(collapsedState.bottomLineCenterDelta <= 1.5)
      assert.equal(collapsedState.stored.topCollapsed, true)
      assert.equal(collapsedState.stored.bottomCollapsed, true)

      // Capture dark & light collapsed-state screenshots showing centered horizontal handle lines!
      await saveShot('dark-collapsed.png')
      await evalJson(`document.documentElement.dataset.theme = 'light'`)
      await waitFrame()
      await saveShot('light-collapsed.png')
      await evalJson(`document.documentElement.dataset.theme = 'dark'`)
      await waitFrame()

      // Expand both back open by clicking their centered horizontal handle lines
      await evalJson(`document.querySelector('[data-composer-top-toggle="true"]').click()`)
      await evalJson(`document.querySelector('[data-composer-bottom-toggle="true"]').click()`)
      await evalJson(`new Promise(r => setTimeout(r, 260))`)
      const expandedAgain = await evalJson(`({
        topBarRestored: document.querySelector('.cx-composer-collapsible-track-top').getBoundingClientRect().height > 20,
        bottomSubcardRestored: document.querySelector('.cx-composer-collapsible-track-bottom').getBoundingClientRect().height > 20,
        stored: JSON.parse(localStorage.getItem('cordisx.conversations.composer-status-layout/v2') || '{}'),
      })`)
      assert.equal(expandedAgain.topBarRestored, true)
      assert.equal(expandedAgain.bottomSubcardRestored, true)
      assert.equal(expandedAgain.stored.topCollapsed, false)
      assert.equal(expandedAgain.stored.bottomCollapsed, false)

      // 7b. Verify empty metrics omit ugly dashes cleanly (acp-no-timing hides rate/duration; empty hides top bar)
      await evalJson(`window.__unregisterCustomPlugin(); window.__setChatMode('acp-no-timing')`)
      await waitFrame()
      const noTimingBar = await evalJson(`({
        ids: [...document.querySelectorAll('.cx-composer-top-status [data-status-item-id]')].map(e => e.dataset.statusItemId),
        text: document.querySelector('.cx-composer-top-status')?.textContent ?? '',
      })`)
      assert.deepEqual(noTimingBar.ids, ['token-usage', 'turn-activity'])
      assert.doesNotMatch(noTimingBar.text, /—/u)
      await saveShot('dark-acp-no-dashes.png')

      await evalJson(`window.__setChatMode('empty')`)
      await waitFrame()
      const emptyBarPresent = await evalJson(`Boolean(document.querySelector('[data-composer-top-status="true"]'))`)
      assert.equal(emptyBarPresent, false, 'brand-new empty chat hides empty status bar strip')
      await evalJson(`window.__setChatMode('measured')`)
      await waitFrame()

      // 7c. Verify smooth desktop conversation sidebar collapse/expand animation (收起会话列表)
      const sidebarMotion = await evalJson(`(async () => {
        const shell = document.querySelector('.cx-workspace-sidebar-shell')
        const inner = document.querySelector('.cx-workspace-sidebar-inner')
        const initialWidth = shell.getBoundingClientRect().width
        const initialInnerWidth = inner.getBoundingClientRect().width
        const transitionDuration = getComputedStyle(shell).transitionDuration
        document.querySelector('button[aria-label="收起会话列表"]').click()
        const samples = []
        for (let i = 0; i < 6; i++) {
          await new Promise(r => setTimeout(r, 28))
          samples.push({
            shellW: shell.getBoundingClientRect().width,
            innerW: inner.getBoundingClientRect().width,
          })
        }
        await new Promise(r => setTimeout(r, 150))
        return {
          initialWidth,
          initialInnerWidth,
          transitionDuration,
          samples,
          settledWidth: shell.getBoundingClientRect().width,
          inert: Boolean(shell.inert),
          ariaHidden: shell.getAttribute('aria-hidden'),
        }
      })()`)
      assert.notEqual(sidebarMotion.transitionDuration, '0s')
      assert.ok(sidebarMotion.initialWidth >= 220)
      assert.ok(
        sidebarMotion.samples.some(s => s.shellW > 2 && s.shellW < sidebarMotion.initialWidth - 2),
        `expected intermediate animated sidebar width, got ${JSON.stringify(sidebarMotion.samples)}`,
      )
      assert.ok(
        sidebarMotion.samples.every(s => Math.abs(s.innerW - sidebarMotion.initialInnerWidth) <= 1.5),
        'sidebar inner width stays stable during slide animation to avoid text re-wrapping',
      )
      assert.ok(sidebarMotion.settledWidth <= 1)
      assert.equal(sidebarMotion.inert, true)
      assert.equal(sidebarMotion.ariaHidden, 'true')
      await saveShot('dark-sidebar-collapsed.png')

      // Expand sidebar back
      await evalJson(`document.querySelector('button[aria-label="展开会话列表"]').click()`)
      await evalJson(`new Promise(r => setTimeout(r, 280))`)
      const sidebarRestored = await evalJson(`({
        width: document.querySelector('.cx-workspace-sidebar-shell').getBoundingClientRect().width,
        inert: Boolean(document.querySelector('.cx-workspace-sidebar-shell').inert),
      })`)
      assert.ok(sidebarRestored.width >= 220)
      assert.equal(sidebarRestored.inert, false)

      // 8. Crashing plugin widget is isolated by ErrorBoundary without breaking composer
      await evalJson(`window.__registerCrashingPlugin()`)
      await waitFrame()
      const crashIsolation = await evalJson(`({
        errorPill: Boolean(document.querySelector('[data-status-item-error="plugin:broken-widget"]')),
        tokenRateAlive: Boolean(document.querySelector('[data-status-item-id="token-rate"]')),
        textareaAlive: Boolean(document.querySelector('.cx-composer-textarea')),
      })`)
      assert.equal(crashIsolation.errorPill, true)
      assert.equal(crashIsolation.tokenRateAlive, true)
      assert.equal(crashIsolation.textareaAlive, true)
      await evalJson(`window.__unregisterCrashingPlugin()`)
    } finally {
      ws.close()
    }
  } finally {
    chrome.kill('SIGKILL')
    server.close()
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => undefined)
  }
})
