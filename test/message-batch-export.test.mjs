import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { build as viteBuild } from 'vite'
import './source-imports.mjs'

const {
  buildBatchQuoteDrafts,
  buildExportFilename,
  cleanDelegatedMessageText,
  copySelectedMessagesToClipboard,
  escapeHtml,
  formatSelectedMessagesHtml,
  formatSelectedMessagesJson,
  formatSelectedMessagesMarkdown,
  triggerBlobDownload,
} = await import('../src/message-batch-export.ts')

const {
  copyPngBlobToClipboard,
  generateQrCode,
  layoutMessageCard,
  parseMarkdownBlocksForCard,
  renderMessagesShareImage,
  wrapCanvasTextLines,
} = await import('../src/message-share-image.ts')

const SAMPLE_SESSION_URL =
  'http://127.0.0.1:57870/manager/app/conversations%3Aopen-web/web-chat-session?provider=codex&session=019d6cd6-93c6-7733-b7c2-91eb0427f2be'

const SAMPLE_META = {
  sessionTitle: 'CordisX 多选导出与 Canvas 分享图架构讨论',
  runtimeLabel: 'Codex',
  modelLabel: 'gpt-5.4',
  sessionUrl: SAMPLE_SESSION_URL,
}

const SAMPLE_MESSAGES = [
  {
    id: 'msg-u1',
    turnId: 'turn-1',
    turnIndex: 1,
    role: 'user',
    timestamp: '20:30',
    text:
      '[CordisX delegated input {"source":"lark","sender":"alice","nested":{"tags":["ui","export"],"note":"contains ] and } safely"}}]\n\n请帮我设计一个 100% 本地执行的 Canvas 2D 对话分享长图渲染器，要求支持中英文混排换行、暗色/亮色主题，以及 fenced 代码块高亮。',
  },
  {
    id: 'msg-a1',
    turnId: 'turn-1',
    turnIndex: 1,
    role: 'assistant',
    timestamp: '20:31',
    modelLabel: 'gpt-5.4',
    text: [
      '### 实现方案要点',
      '',
      '推荐使用双阶段（**Measure → Paint**）纯本地 `HTML5 Canvas 2D` 管线，零外部字体与网络依赖：',
      '- 使用 `Intl.Segmenter` 与 CJK 避头点规则，确保中文标点（如 `，。！？`）不会孤立出现在行首。',
      '- 支持 `2x Retina` 缩放与 `maxHeight` 安全高度截断，避免超长对话突破浏览器 Canvas 像素上限。',
      '',
      '> 提示：复制 PNG 时优先尝试 `navigator.clipboard.write`，不支持时优雅降级返回 `unsupported`。',
      '',
      '```typescript',
      'export async function shareConversation(messages: readonly SelectableChatMessage[]) {',
      '  // 100% client-side 2x Retina PNG export',
      '  const result = await renderMessagesShareImage(messages, meta, { theme: "dark", scale: 2 })',
      '  return copyPngBlobToClipboard(result.blob)',
      '}',
      '```',
    ].join('\n'),
  },
  {
    id: 'msg-u2',
    turnId: 'turn-2',
    turnIndex: 2,
    role: 'user',
    timestamp: '20:33',
    text: '很清晰！顺便确认一下导出 HTML 时如何防止 `<script>` 注入？',
  },
  {
    id: 'msg-a2',
    turnId: 'turn-2',
    turnIndex: 2,
    role: 'assistant',
    timestamp: '20:34',
    text: '所有标题、元数据、正文与代码块都先经过 `escapeHtml` 转义再拼装模板，绝不渲染原始 HTML 标签。',
  },
]

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  return candidates.find(candidate => existsSync(candidate))
}

async function bundleShareImageBrowserScript() {
  const entry = path.resolve(process.cwd(), 'src/message-share-image.ts')
  const output = await viteBuild({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      target: 'es2022',
      lib: {
        entry,
        formats: ['es'],
        fileName: () => 'share-image.js',
      },
    },
  })
  const outputs = Array.isArray(output) ? output : [output]
  const chunk = outputs.flatMap(item => item.output).find(entryItem => entryItem.type === 'chunk')
  assert.ok(chunk && 'code' in chunk, 'expected Vite in-memory ESM bundle chunk')
  return chunk.code
}

async function runChromeCanvasEval(chromePath, bundleCode, payload) {
  const server = http.createServer((req, res) => {
    if (req.url === '/share-image.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
      res.end(bundleCode)
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html><head><meta charset="utf-8"></head><body>
<script type="module">
import { renderMessagesShareImage } from '/share-image.js'
window.__runShareCardTest = async (input) => {
  const dark = await renderMessagesShareImage(input.messages, input.meta, {
    theme: 'dark',
    scale: 2,
    now: new Date(input.nowIso),
  })
  const light = await renderMessagesShareImage(input.messages, input.meta, {
    theme: 'light',
    scale: 2,
    now: new Date(input.nowIso),
  })
  const truncated = await renderMessagesShareImage(input.messages, input.meta, {
    theme: 'dark',
    scale: 2,
    maxHeight: 520,
    now: new Date(input.nowIso),
  })
  return {
    dark: { width: dark.width, height: dark.height, truncatedCount: dark.truncatedCount, blobSize: dark.blob.size, blobType: dark.blob.type, dataUrl: dark.dataUrl },
    light: { width: light.width, height: light.height, truncatedCount: light.truncatedCount, blobSize: light.blob.size, blobType: light.blob.type, dataUrl: light.dataUrl },
    truncated: { width: truncated.width, height: truncated.height, truncatedCount: truncated.truncatedCount, blobSize: truncated.blob.size },
  }
}
window.__ready = true
</script></body></html>`)
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const userDataDir = path.join(os.tmpdir(), `cordisx-share-card-chrome-${Date.now()}-${process.pid}`)
  mkdirSync(userDataDir, { recursive: true })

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
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for Chrome WS: ${stderr}`)), 30_000)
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
    const targetsResp = await fetch(`http://127.0.0.1:${debugPort}/json/list`)
    const targets = await targetsResp.json()
    const pageTarget = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl)
    assert.ok(pageTarget, 'expected Chrome page CDP target')

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true })
      ws.addEventListener('error', reject, { once: true })
    })

    let nextId = 1
    const sendCdp = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++
        const onMessage = event => {
          const msg = JSON.parse(String(event.data))
          if (msg.id !== id) return
          ws.removeEventListener('message', onMessage)
          if (msg.error) reject(new Error(msg.error.message))
          else resolve(msg.result)
        }
        ws.addEventListener('message', onMessage)
        ws.send(JSON.stringify({ id, method, params }))
      })

    try {
      await sendCdp('Runtime.enable')
      await sendCdp('Page.enable')
      const loaded = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for page load')), 10_000)
        const onEvent = event => {
          const msg = JSON.parse(String(event.data))
          if (msg.method === 'Page.loadEventFired') {
            clearTimeout(timer)
            ws.removeEventListener('message', onEvent)
            resolve(true)
          }
        }
        ws.addEventListener('message', onEvent)
      })
      await sendCdp('Page.navigate', { url: `http://127.0.0.1:${port}/` })
      await loaded

      const waitReady = await sendCdp('Runtime.evaluate', {
        expression: `new Promise((resolve, reject) => {
          const start = Date.now()
          const tick = () => {
            if (window.__ready && typeof window.__runShareCardTest === 'function') return resolve(true)
            if (Date.now() - start > 10000) return reject(new Error('page module not ready'))
            setTimeout(tick, 30)
          }
          tick()
        })`,
        awaitPromise: true,
        returnByValue: true,
      })
      assert.equal(waitReady.result?.value, true)

      const evaluated = await sendCdp('Runtime.evaluate', {
        expression: `window.__runShareCardTest(${JSON.stringify(payload)})`,
        awaitPromise: true,
        returnByValue: true,
      })
      if (evaluated.exceptionDetails) {
        throw new Error(`Browser render failed: ${JSON.stringify(evaluated.exceptionDetails)}`)
      }
      return evaluated.result.value
    } finally {
      ws.close()
    }
  } finally {
    const exited = new Promise(resolve => {
      if (chrome.exitCode !== null || chrome.signalCode !== null) return resolve()
      chrome.once('exit', () => resolve())
      setTimeout(resolve, 1500)
    })
    try {
      chrome.kill('SIGKILL')
    } catch {
      // ignore if already exited
    }
    await exited
    server.close()
    try {
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    } catch {
      // ignore transient macOS Chrome cache cleanup race
    }
  }
}

test('cleanDelegatedMessageText strips nested CordisX delegated JSON envelopes and preserves normal text', () => {
  const nested =
    '[CordisX delegated input {"source":"channel","nested":{"hint":"with ] and } chars","ok":true}}]\n\n请排查构建失败原因\n```bash\nnpm test\n```'
  const cleaned = cleanDelegatedMessageText(nested)
  assert.equal(cleaned.isDelegated, true)
  assert.equal(cleaned.delegatedBadge, '委派输入')
  assert.equal(cleaned.text, '请排查构建失败原因\n```bash\nnpm test\n```')

  const bare = cleanDelegatedMessageText('[CordisX delegated input] 快速摘要')
  assert.equal(bare.isDelegated, true)
  assert.equal(bare.text, '快速摘要')

  const flagged = cleanDelegatedMessageText('直接文本', true)
  assert.equal(flagged.isDelegated, true)
  assert.equal(flagged.delegatedBadge, '委派输入')
  assert.equal(flagged.text, '直接文本')

  const malformed = cleanDelegatedMessageText('[CordisX delegated input {"unclosed": true\n正文')
  assert.equal(malformed.isDelegated, false)
  assert.equal(malformed.text, '[CordisX delegated input {"unclosed": true\n正文')
})

test('formatSelectedMessagesMarkdown produces clean title, metadata, role headers, delegated badge, and code blocks', () => {
  const md = formatSelectedMessagesMarkdown(SAMPLE_MESSAGES, SAMPLE_META)
  assert.ok(md.startsWith(`# ${SAMPLE_META.sessionTitle}\n\n> Codex · gpt-5.4 · 4 条消息 · `))
  assert.ok(md.includes('### 用户 · `委派输入` · 20:30'))
  assert.ok(md.includes('### 助手 · 20:31'))
  assert.ok(!md.includes('[CordisX delegated input'))
  assert.ok(md.includes('```typescript\nexport async function shareConversation'))

  const emptyMd = formatSelectedMessagesMarkdown([], { sessionTitle: '   ' })
  assert.ok(emptyMd.startsWith('# 未命名对话\n'))
  assert.ok(emptyMd.includes('_未选择任何消息_'))
})

test('formatSelectedMessagesJson exports schemaVersion 1 with cleaned delegated messages', () => {
  const raw = formatSelectedMessagesJson(SAMPLE_MESSAGES, SAMPLE_META)
  const parsed = JSON.parse(raw)
  assert.equal(parsed.schemaVersion, 1)
  assert.ok(!Number.isNaN(Date.parse(parsed.exportedAt)))
  assert.deepEqual(parsed.session, {
    title: SAMPLE_META.sessionTitle,
    runtimeLabel: 'Codex',
    modelLabel: 'gpt-5.4',
  })
  assert.equal(parsed.messageCount, 4)
  assert.equal(parsed.messages[0].isDelegated, true)
  assert.ok(!parsed.messages[0].text.includes('[CordisX delegated input'))
  assert.equal(parsed.messages[1].modelLabel, 'gpt-5.4')
})

test('formatSelectedMessagesHtml escapes XSS across title, meta, prose, inline code, and fenced code blocks', () => {
  const maliciousMeta = {
    sessionTitle: '"><script>alert("title")</script>',
    runtimeLabel: '<img src=x onerror=alert(1)>',
    modelLabel: 'gpt"5\'<svg/onload=alert(2)>',
  }
  const maliciousMessages = [
    {
      id: 'x1',
      turnId: 't1',
      turnIndex: 1,
      role: 'user',
      timestamp: '<script>evil()</script>',
      text: 'Test <script>alert(1)</script> and `<img src=x onerror=alert(2)>` and **<b>bold</b>**',
    },
    {
      id: 'x2',
      turnId: 't1',
      turnIndex: 1,
      role: 'assistant',
      text: '```html\n<script>window.__pwned = true</script>\n<div onclick="x()">hi</div>\n```',
    },
  ]

  const darkHtml = formatSelectedMessagesHtml(maliciousMessages, maliciousMeta, 'dark')
  const lightHtml = formatSelectedMessagesHtml(maliciousMessages, maliciousMeta, 'light')

  assert.ok(darkHtml.includes('<!DOCTYPE html>'))
  assert.ok(darkHtml.includes('data-theme="dark"'))
  assert.ok(lightHtml.includes('data-theme="light"'))
  assert.ok(darkHtml.includes('@media print'))
  assert.ok(!darkHtml.includes('<script>'))
  assert.ok(!darkHtml.includes('<img src=x'))
  assert.ok(!darkHtml.includes('<svg/onload='))
  assert.ok(darkHtml.includes('&lt;img src=x onerror=alert(1)&gt;'))
  assert.ok(darkHtml.includes('&lt;script&gt;alert(&quot;title&quot;)&lt;/script&gt;'))
  assert.ok(darkHtml.includes('&lt;script&gt;window.__pwned = true&lt;/script&gt;'))
  assert.equal(escapeHtml(`<&>"'`), '&lt;&amp;&gt;&quot;&#39;')
})

test('buildExportFilename sanitizes unsafe paths, preserves CJK, and handles surrogate pairs cleanly', () => {
  const fixedNow = new Date(2026, 11, 9, 20, 35)
  assert.equal(
    buildExportFilename('多选消息导出 / 测试: v2', 3, 'png', fixedNow),
    '多选消息导出-测试-v2-3msgs-20261209-2035.png',
  )
  assert.equal(
    buildExportFilename('../../etc/passwd*?"<>|', 12, 'md', fixedNow),
    'etc-passwd-12msgs-20261209-2035.md',
  )
  assert.equal(buildExportFilename('...///:::***', 1, 'json', fixedNow), 'cordisx-chat-1msgs-20261209-2035.json')

  const longEmojiTitle = `${'🚀'.repeat(30)}title`
  const longName = buildExportFilename(longEmojiTitle, 5, 'html', fixedNow)
  assert.ok(longName.endsWith('-5msgs-20261209-2035.html'))
  assert.ok(longName.length <= 80)
})

test('buildBatchQuoteDrafts cleans delegated prefixes, filters blank entries, and normalizes roles', () => {
  const drafts = buildBatchQuoteDrafts([
    SAMPLE_MESSAGES[0],
    { id: 'blank', turnId: 't-empty', turnIndex: 1, role: 'assistant', text: '   \n  ' },
    { id: 'sys-1', turnId: 't-sys', turnIndex: 2, role: 'system', text: 'System notice context' },
  ])
  assert.equal(drafts.length, 2)
  assert.equal(drafts[0].role, 'user')
  assert.equal(drafts[0].messageId, 'msg-u1')
  assert.equal(drafts[0].turnId, 'turn-1')
  assert.ok(!drafts[0].text.includes('[CordisX delegated input'))
  assert.deepEqual(drafts[1], {
    role: 'assistant',
    text: 'System notice context',
    turnId: 't-sys',
    messageId: 'sys-1',
  })
})

test('clipboard and download helpers fail safely without throwing and remain strictly write-only', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originalClipboardItem = Object.getOwnPropertyDescriptor(globalThis, 'ClipboardItem')

  let writtenText = ''
  let readCalled = false
  let writtenItems = null

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async text => {
          writtenText = text
        },
        readText: async () => {
          readCalled = true
          return ''
        },
        write: async items => {
          writtenItems = items
        },
      },
    },
  })
  Object.defineProperty(globalThis, 'ClipboardItem', {
    configurable: true,
    value: class FakeClipboardItem {
      constructor(map) {
        this.map = map
      }
    },
  })

  try {
    const copiedText = await copySelectedMessagesToClipboard(SAMPLE_MESSAGES.slice(0, 2), SAMPLE_META)
    assert.equal(copiedText, true)
    assert.equal(readCalled, false)
    assert.ok(writtenText.includes('# CordisX 多选导出'))

    const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
    const copiedPng = await copyPngBlobToClipboard(pngBlob)
    assert.equal(copiedPng, 'copied')
    assert.equal(writtenItems.length, 1)
    assert.equal(writtenItems[0].map['image/png'], pngBlob)

    // Throwing clipboard returns false / 'unsupported' without throwing
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: async () => {
            throw new Error('denied')
          },
          write: async () => {
            throw new Error('denied')
          },
        },
      },
    })
    assert.equal(await copySelectedMessagesToClipboard(SAMPLE_MESSAGES, SAMPLE_META), false)
    assert.equal(await copyPngBlobToClipboard(pngBlob), 'unsupported')

    // Headless triggerBlobDownload no-ops safely when document is absent
    assert.doesNotThrow(() => triggerBlobDownload(pngBlob, 'test.png'))
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
    else delete globalThis.navigator
    if (originalClipboardItem) Object.defineProperty(globalThis, 'ClipboardItem', originalClipboardItem)
    else delete globalThis.ClipboardItem
  }
})

test('wrapCanvasTextLines handles mixed CJK + Latin wrapping, kinsoku punctuation, and long tokens', () => {
  // Deterministic monospace-like width: CJK = 14px, ASCII = 8px
  const measure = sample => {
    let width = 0
    for (const ch of sample) width += /[\u3000-\u9fff\uff00-\uffef]/u.test(ch) ? 14 : 8
    return width
  }

  const lines = wrapCanvasTextLines(
    '这是一段中英文 mixed language 测试文本，包含超长标识符SuperLongUnbreakableIdentifierToken1234567890。',
    140,
    measure,
  )
  assert.ok(lines.length >= 4)
  for (const line of lines) {
    assert.ok(measure(line) <= 140, `line exceeded 140px (${measure(line)}px): "${line}"`)
    assert.ok(!/^[，。！？；：]/u.test(line), `orphan CJK closing punctuation at line start: "${line}"`)
  }

  const blocks = parseMarkdownBlocksForCard(SAMPLE_MESSAGES[1].text)
  assert.ok(blocks.some(b => b.kind === 'heading'))
  assert.ok(blocks.some(b => b.kind === 'list-item'))
  assert.ok(blocks.some(b => b.kind === 'blockquote'))
  const codeBlock = blocks.find(b => b.kind === 'code')
  assert.ok(codeBlock && codeBlock.lang === 'typescript' && codeBlock.code.includes('renderMessagesShareImage'))
})

test('generateQrCode builds standards-compliant matrices with finder, timing, and quiet zone for CordisX URLs', () => {
  const urls = [
    SAMPLE_SESSION_URL,
    'https://cordisx.example.com/manager/app/conversations%3Aopen-web/web-chat-session?provider=claude-code&session=abc-123',
  ]
  for (const url of urls) {
    const qr = generateQrCode(url)
    assert.ok(qr.version >= 1 && qr.version <= 14)
    assert.equal(qr.size, qr.version * 4 + 17)
    assert.equal(qr.modules.length, qr.size * qr.size)
    assert.ok(qr.quietZone >= 2 && qr.quietZone <= 4)

    const at = (x, y) => qr.modules[y * qr.size + x]
    // Verify 7×7 finder pattern centers (3×3 dark cores) at top-left, top-right, bottom-left
    for (const [ox, oy] of [[0, 0], [qr.size - 7, 0], [0, qr.size - 7]]) {
      assert.equal(at(ox, oy), true)
      assert.equal(at(ox + 1, oy + 1), false)
      assert.equal(at(ox + 3, oy + 3), true)
      assert.equal(at(ox + 6, oy + 6), true)
    }
    // Verify timing patterns & fixed dark module
    for (let i = 8; i < qr.size - 8; i += 1) {
      assert.equal(at(i, 6), i % 2 === 0)
      assert.equal(at(6, i), i % 2 === 0)
    }
    assert.equal(at(8, qr.size - 8), true)
  }

  assert.throws(() => generateQrCode('x'.repeat(600)), /Version 14 capacity/u)
})

test('share-card real-UI parity omits role/model/delegated badges and places timestamps outside below bubbles', async () => {
  const drawnTexts = []
  const fillRectCalls = []
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: tag => {
        assert.equal(tag, 'canvas')
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            font: '',
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            lineCap: 'butt',
            textBaseline: 'alphabetic',
            shadowColor: '',
            shadowBlur: 0,
            shadowOffsetY: 0,
            scale: () => {},
            translate: () => {},
            setTransform: () => {},
            save: () => {},
            restore: () => {},
            clip: () => {},
            beginPath: () => {},
            closePath: () => {},
            moveTo: () => {},
            lineTo: () => {},
            arcTo: () => {},
            arc: () => {},
            fill: () => {},
            stroke: () => {},
            fillRect: (x, y, w, h) => fillRectCalls.push({ x, y, w, h }),
            fillText: (text, x, y) => drawnTexts.push({ text: String(text), x, y }),
            createLinearGradient: () => ({ addColorStop: () => {} }),
            measureText: text => ({ width: text.length * 8 }),
          }),
          toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
          toBlob: cb => cb(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' })),
        }
      },
    },
  })

  try {
    const messagesWithExternal = [
      ...SAMPLE_MESSAGES,
      {
        id: 'msg-ext',
        turnId: 'turn-3',
        turnIndex: 3,
        role: 'user',
        timestamp: '20:36',
        externalSource: 'Lark · Alice',
        text: '来自外部平台的一条消息',
      },
    ]
    await renderMessagesShareImage(messagesWithExternal, SAMPLE_META, {
      theme: 'dark',
      scale: 2,
      now: new Date(2026, 11, 9, 20, 35),
    })

    const texts = drawnTexts.map(item => item.text)
    assert.ok(texts.includes('CordisX'), 'expected clean CordisX wordmark')
    assert.ok(!texts.includes('CORDISX'), 'should not draw legacy uppercase CORDISX badge')
    assert.ok(!texts.includes('用户'), 'should not draw 用户 role pill inside bubbles')
    assert.ok(!texts.includes('助手'), 'should not draw 助手 role pill inside bubbles')
    assert.ok(!texts.includes('委派输入'), 'should not draw 委派输入 badge on own-platform messages')
    assert.ok(!texts.some(t => t.includes('gpt-5.4')), 'should not expose model name in header or bubbles')
    assert.ok(texts.includes('Lark · Alice'), 'explicit external third-party source should appear above bubble')
    assert.ok(texts.includes('20:30') && texts.includes('20:31') && texts.includes('20:36'))

    // Verify externalSource renders strictly ABOVE bubble and timestamp renders strictly BELOW bubble
    const extSourceDraw = drawnTexts.find(item => item.text === 'Lark · Alice')
    const extBodyDraw = drawnTexts.find(item => item.text.includes('来'))
    const extTsDraw = drawnTexts.find(item => item.text === '20:36')
    assert.ok(extSourceDraw.y < extBodyDraw.y, 'externalSource should sit above bubble text')
    assert.ok(extTsDraw.y > extBodyDraw.y, 'timestamp should sit outside below bubble text')

    // Verify QR code modules were painted (> 400 crisp module rects)
    assert.ok(fillRectCalls.length > 400, 'expected QR code module rectangles to be painted in header')

    // Verify layoutMessageCard computes separate source/bubble/timestamp heights cleanly
    const mockCtx = document.createElement('canvas').getContext('2d')
    const plainLayout = layoutMessageCard(mockCtx, { role: 'user', text: '短消息', timestamp: '20:30' }, 640)
    assert.equal(plainLayout.sourceHeight, 0)
    assert.ok(plainLayout.timestampHeight > 0)
    assert.equal(plainLayout.totalHeight, plainLayout.bubbleHeight + plainLayout.timestampHeight)
    assert.ok(plainLayout.bubbleWidth < 200, 'short user bubble should shrink naturally without bloated header width')
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else delete globalThis.document
  }
})

test('renderMessagesShareImage produces crisp 2x Retina Dark & Light PNGs with truncation cap', async () => {
  const chromePath = findChromeBinary()
  if (chromePath) {
    const bundleCode = await bundleShareImageBrowserScript()
    const rendered = await runChromeCanvasEval(chromePath, bundleCode, {
      messages: SAMPLE_MESSAGES,
      meta: SAMPLE_META,
      nowIso: '2026-12-09T12:35:00.000Z',
    })

    for (
      const [label, result] of [
        ['dark', rendered.dark],
        ['light', rendered.light],
      ]
    ) {
      assert.equal(result.width, 1520, `${label} width should be 760 * 2x`)
      assert.ok(result.height >= 800, `${label} height should fit rendered cards`)
      assert.equal(result.truncatedCount, 0)
      assert.equal(result.blobType, 'image/png')
      assert.ok(result.blobSize > 15_000, `${label} PNG blob should contain rich rendered pixels`)
      assert.ok(result.dataUrl.startsWith('data:image/png;base64,'))

      const pngBytes = Buffer.from(result.dataUrl.slice('data:image/png;base64,'.length), 'base64')
      // Verify standard 8-byte PNG signature
      assert.deepEqual(Array.from(pngBytes.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10])

      if (process.env.CORDISX_SHARE_IMAGE_OUT_DIR) {
        mkdirSync(process.env.CORDISX_SHARE_IMAGE_OUT_DIR, { recursive: true })
        writeFileSync(path.join(process.env.CORDISX_SHARE_IMAGE_OUT_DIR, `share-card-${label}.png`), pngBytes)
      }
    }

    assert.ok(rendered.truncated.truncatedCount >= 1, 'maxHeight cap should cleanly truncate remaining messages')
    assert.ok(rendered.truncated.height <= 520 * 2)
    return
  }

  // Fallback for minimal CI environments without a Chrome binary: verify layout + truncation with Canvas mock
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const createdCanvases = []
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: tag => {
        assert.equal(tag, 'canvas')
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            font: '',
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            lineCap: 'butt',
            textBaseline: 'alphabetic',
            shadowColor: '',
            shadowBlur: 0,
            shadowOffsetY: 0,
            scale: () => {},
            translate: () => {},
            setTransform: () => {},
            save: () => {},
            restore: () => {},
            clip: () => {},
            beginPath: () => {},
            closePath: () => {},
            moveTo: () => {},
            lineTo: () => {},
            arcTo: () => {},
            arc: () => {},
            fill: () => {},
            stroke: () => {},
            fillRect: () => {},
            fillText: () => {},
            createLinearGradient: () => ({ addColorStop: () => {} }),
            measureText: text => ({ width: text.length * 10 }),
          }),
          toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
          toBlob: cb => cb(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' })),
        }
        createdCanvases.push(canvas)
        return canvas
      },
    },
  })

  try {
    const dark = await renderMessagesShareImage(SAMPLE_MESSAGES, SAMPLE_META, { theme: 'dark', scale: 2 })
    assert.equal(dark.width, 1520)
    assert.equal(dark.truncatedCount, 0)
    assert.equal(dark.blob.type, 'image/png')

    const capped = await renderMessagesShareImage(SAMPLE_MESSAGES, SAMPLE_META, {
      theme: 'light',
      scale: 2,
      maxHeight: 500,
    })
    assert.ok(capped.truncatedCount >= 1)
    assert.ok(createdCanvases.length >= 4)
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else delete globalThis.document
  }
})
